import type { BehaviorTrigger, ParticipantConfig, Point3 } from './SpecialTypes';
import { SpecialCycleBypass } from './SpecialCycleBypass';

export interface MotionSample {id:string;x:number;z:number;yaw:number;speed:number;width:number;length:number;vx:number;vz:number}
export interface MotionIntent { speed:number; yaw:number; reverse:boolean; state:string; turnRate:number }
export const angleDifference=(a:number,b:number):number=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
export function specialTriggerMatches(trigger:BehaviorTrigger|undefined,ego:MotionSample,others:readonly MotionSample[],elapsed:number):boolean {
  if(!trigger||trigger.kind==='immediate')return true;
  if(trigger.kind==='time')return elapsed>=trigger.seconds;
  const actor=trigger.kind==='ego-distance'?ego:others.find(a=>a.id===trigger.actorId);
  return !!actor&&Math.hypot(actor.x-trigger.point.x,actor.z-trigger.point.z)<=trigger.distance;
}

/** Event-driven route phases. Time alone cannot drag a stopped actor through occupied space. */
export class SpecialBehavior {
  phaseIndex=0;
  state='待触发';
  private elapsed=0;
  private dwell=0;
  private activated=false;
  private yielded=false;
  private bay?:Point3;
  private bayReached=false;
  private release=0;
  private readonly cycleBypass=new SpecialCycleBypass();
  private readonly intent:MotionIntent={speed:0,yaw:0,reverse:false,state:'待触发',turnRate:1.2};
  readonly variationPhase:number;
  readonly reaction:number;
  constructor(readonly config:ParticipantConfig,random:()=>number) {
    this.variationPhase=random()*Math.PI*2;this.reaction=config.reactionSeconds*(.85+random()*.3);
  }
  step(dt:number,self:MotionSample,ego:MotionSample,others:readonly MotionSample[],time:number):MotionIntent {
    this.elapsed+=dt;
    const out=this.intent;out.speed=0;out.yaw=self.yaw;out.reverse=false;out.turnRate=1.2;
    const phase=this.config.phases[this.phaseIndex];
    if(!phase){out.state=this.state='完成 / 停车';return out;}
    this.activated=this.activated||specialTriggerMatches(phase.trigger,ego,others,this.elapsed);
    if(!this.activated||this.elapsed<this.reaction){out.state=this.state='等待触发';return out;}
    let route=phase.route;
    const ex=ego.x-self.x,ez=ego.z-self.z,distance=Math.hypot(ex,ez);
    const forward=-Math.sin(self.yaw)*ex-Math.cos(self.yaw)*ez;
    const oncoming=Math.cos(ego.yaw-self.yaw)<-.55;
    if(this.config.yieldOncoming&&oncoming&&distance<35&&forward>-2&&!this.yielded) {
      const bays=this.config.passingBays??[];
      let nearest:Point3|undefined,ownDistance=Infinity,egoDistance=Infinity;
      for(const p of bays) {
        const own=Math.hypot(p.x-self.x,p.z-self.z);if(own<ownDistance){nearest=p;ownDistance=own;}
        egoDistance=Math.min(egoDistance,Math.hypot(p.x-ego.x,p.z-ego.z));
      }
      // Distance/position chooses priority; the ego is never required to always yield.
      if(nearest&&ownDistance<26&&(ownDistance+1<egoDistance||distance<12&&ownDistance<24)) {
        this.bay=nearest;this.yielded=true;
      }
    }
    if(this.bay) {
      const d=Math.hypot(self.x-this.bay.x,self.z-this.bay.z);
      if(d<1.4)this.bayReached=true;
      if(this.bayReached) {
        out.state=this.state='错车位等待';this.release=distance>18&&forward<-5?this.release+dt:0;
        if(this.release>1.5){this.bay=undefined;this.bayReached=false;}
        return out;
      }
      const along=-Math.sin(self.yaw)*(this.bay.x-self.x)-Math.cos(self.yaw)*(this.bay.z-self.z);
      out.reverse=along<0;
      // A two-stage pocket entry keeps long wheelbase vehicles from trying to move sideways.
      const entry={x:this.bay.x+(self.x-this.bay.x)*.65,y:this.bay.y,z:this.bay.z+(out.reverse?-7:7)*Math.cos(self.yaw)};
      route=d>9?[{x:self.x,y:0,z:self.z},entry,this.bay]:[{x:self.x,y:0,z:self.z},this.bay];
    } else out.reverse=phase.reverse??false;
    const pedestrian=this.config.type==='pedestrian',twoWheel=this.config.type==='bicycle'||this.config.type==='ebike';
    const goal=route[route.length-1]??self;
    const bypass=twoWheel&&this.config.bypassCorridor?this.cycleBypass.update(dt,self,goal as Point3,this.config.bypassCorridor,ego,others):undefined;
    if(bypass)route=bypass;
    const target=this.lookAhead(route,self,pedestrian?Math.max(.6,Math.abs(self.speed)*.3+.4):twoWheel?Math.max(1.2,Math.abs(self.speed)*.4+.6):Math.max(2.3,Math.abs(self.speed)*.7+2));
    const remaining=Math.hypot(self.x-goal.x,self.z-goal.z);
    out.yaw=Math.atan2(self.x-target.x,self.z-target.z)+(out.reverse?Math.PI:0);
    const stopDistance=pedestrian ? .14 : twoWheel ? .35 : 1,arrival=pedestrian ? .45 : twoWheel ? .75 : 1.8;
    out.speed=Math.min(phase.speed,Math.sqrt(Math.max(0,2*(pedestrian?3:1.2)*(remaining-stopDistance))));
    out.turnRate=pedestrian?(phase.speed>2.2?2.8:1.8):1.2;
    if(this.bay)out.speed=Math.min(1.3,out.speed);
    out.state=this.state=this.bay?(out.reverse?'倒车进入错车位':'进入错车位'):out.reverse?'按路线倒车':pedestrian&&phase.speed>2.2?'跑行 / 折返':phase.priority==='assertive'?'抢行 / 小间隙穿越':'沿路行驶';
    if(bypass){out.speed=Math.min(2,out.speed);out.state=this.state='绕行慢车 / 停车';}
    // A temporary waypoint may be inside the parked vehicle being bypassed.
    // Advance it only after physically passing its station, retaining the detour.
    if(bypass&&this.phaseIndex<this.config.phases.length-1&&this.cycleBypass.passedWaypoint(self,goal)) {
      this.phaseIndex++;this.elapsed=0;this.dwell=0;this.activated=false;
    } else if(!this.bay&&remaining<arrival&&Math.abs(self.speed)<.3) {
      out.speed=0;this.dwell+=dt;out.state=this.state='指定位置等待';
      if(this.dwell>=(phase.waitSeconds??0)){this.phaseIndex++;this.elapsed=0;this.dwell=0;this.activated=false;}
    }
    // Braking distance and projected envelope apply to vehicles, pedestrians and bikes alike.
    const heading=out.reverse?self.yaw+Math.PI:self.yaw;
    const fx=-Math.sin(heading),fz=-Math.cos(heading),rx=Math.cos(heading),rz=-Math.sin(heading);
    for(let i=-1;i<others.length;i++) {
      const other=i<0?ego:others[i]!;if(other.id===self.id)continue;
      // A latched bypass bends back parallel to the truck. Test the next actual
      // route segment rather than extending a transient steering angle forever.
      if(bypass&&other.length>=3&&this.cycleBypass.travelClear(self,target,other))continue;
      const dx=other.x-self.x,dz=other.z-self.z,along=dx*fx+dz*fz;
      const width=other.width*Math.abs(Math.cos(other.yaw-heading))+other.length*Math.abs(Math.sin(other.yaw-heading));
      if(along<0||Math.abs(dx*rx+dz*rz)>(self.width+width)*.5+.18)continue;
      const otherLength=other.length*Math.abs(Math.cos(other.yaw-heading))+other.width*Math.abs(Math.sin(other.yaw-heading));
      const clear=along-(self.length+otherLength)*.5-this.config.safetyGap;
      const closing=Math.max(0,(self.vx-other.vx)*fx+(self.vz-other.vz)*fz);
      const reaction=phase.priority==='assertive'?Math.min(.12,this.reaction):this.reaction;
      const safe=Math.sqrt(Math.max(0,2*(phase.priority==='assertive'?3.2:2)*(clear-closing*reaction)));
      if(safe<out.speed){out.speed=safe;out.state=this.state='冲突减速 / 让行';}
    }
    if(this.config.lateralVariation&&!bypass)out.yaw+=Math.sin(time*.8+this.variationPhase)*this.config.lateralVariation;
    return out;
  }
  private lookAhead(route:readonly Point3[],self:MotionSample,look:number):Point3 {
    if(route.length<2)return route[0]??{x:self.x,y:0,z:self.z};
    let best=Infinity,index=1,projection=0;
    for(let i=1;i<route.length;i++) {
      const a=route[i-1]!,b=route[i]!,dx=b.x-a.x,dz=b.z-a.z,len2=dx*dx+dz*dz;
      const t=Math.max(0,Math.min(1,((self.x-a.x)*dx+(self.z-a.z)*dz)/Math.max(.001,len2)));
      const d=(self.x-a.x-dx*t)**2+(self.z-a.z-dz*t)**2;
      if(d<best){best=d;index=i;projection=t;}
    }
    for(let i=index;i<route.length;i++) {
      const a=route[i-1]!,b=route[i]!,length=Math.hypot(b.x-a.x,b.z-a.z),start=i===index?projection:0;
      const available=length*(1-start);
      if(look<=available){const t=start+look/Math.max(.001,length);return{x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t};}
      look-=available;
    }
    return route[route.length-1]!;
  }
}
