import type { MotionSample } from './SpecialBehavior';
import type { Point3 } from './SpecialTypes';

/** A latched local route around a slow vehicle; ordinary steering and braking still apply. */
export class SpecialCycleBypass {
  private route?:Point3[];
  private direction=0;
  private retry=0;
  passedWaypoint(self:MotionSample,goal:{z:number}):boolean {
    return !!this.route&&(goal.z-this.route[0]!.z)*this.direction>=0&&(self.z-goal.z)*this.direction>0;
  }
  travelClear(self:MotionSample,target:Point3,other:MotionSample):boolean {
    return !this.intersects(self,target,other,this.halfWidth(self)+.15,this.halfLength(self)+.15);
  }
  update(dt:number,self:MotionSample,goal:Point3,corridor:{minX:number;maxX:number},ego:MotionSample,others:readonly MotionSample[]):Point3[]|undefined {
    if(this.route){
      const end=this.route[this.route.length-1]!;
      if((self.z-end.z)*this.direction>-.4)this.route=undefined;
      else return this.route;
    }
    this.retry-=dt;if(this.retry>0)return;
    this.retry=.3;
    const direction=Math.sign(goal.z-self.z);if(Math.abs(goal.z-self.z)<4)return;
    let blocked:MotionSample|undefined,nearest=18;
    for(const other of others){
      if(other.id===self.id||other.length<3||Math.hypot(other.vx,other.vz)>.4)continue;
      const along=(other.z-self.z)*direction,hw=this.halfWidth(other),hl=this.halfLength(other);
      if(along<-hl||along-hl>nearest||Math.abs(other.x-self.x)>hw+self.width/2+.3)continue;
      blocked=other;nearest=along-hl;
    }
    if(!blocked)return;
    const width=self.width/2+.25,halfLength=this.halfLength(blocked);
    const entryZ=self.z+direction*Math.max(0,Math.min(5,(nearest-self.length/2-1)*.5));
    const exitZ=blocked.z+direction*(halfLength+self.length/2+2);
    let best:Point3[]|undefined,score=Infinity;
    for(const side of [-1,1]){
      // Leave turning clearance too: a long truck projects wider while the rider
      // is still straightening after a low-speed lateral departure.
      const x=blocked.x+side*(this.halfWidth(blocked)+width+.5);
      if(x-width<corridor.minX||x+width>corridor.maxX)continue;
      const path=[{x:self.x,y:0,z:self.z},{x,y:0,z:entryZ},{x,y:0,z:exitZ}];
      let clear=true;
      for(let i=-1;i<others.length&&clear;i++){
        const other=i<0?ego:others[i]!;if(other.id===self.id||other.length<3)continue;
        for(let j=1;j<path.length;j++)if(this.intersects(path[j-1]!,path[j]!,other,width,self.length/2+.25)){clear=false;break;}
      }
      const cost=Math.abs(x-self.x)+Math.abs(x-goal.x)*.25;
      if(clear&&cost<score){best=path;score=cost;}
    }
    if(best){this.direction=direction;this.route=best;}
    return this.route;
  }
  private halfWidth(a:MotionSample):number{return(Math.abs(Math.cos(a.yaw))*a.width+Math.abs(Math.sin(a.yaw))*a.length)/2;}
  private halfLength(a:MotionSample):number{return(Math.abs(Math.cos(a.yaw))*a.length+Math.abs(Math.sin(a.yaw))*a.width)/2;}
  private intersects(a:{x:number;z:number},b:Point3,other:MotionSample,marginX:number,marginZ:number):boolean {
    let enter=0,exit=1;
    for(let axis=0;axis<2;axis++){
      const start=axis?a.z:a.x,delta=axis?b.z-a.z:b.x-a.x,center=axis?other.z:other.x,
        half=axis?this.halfLength(other)+marginZ:this.halfWidth(other)+marginX;
      if(Math.abs(delta)<1e-7){if(Math.abs(start-center)>half)return false;continue;}
      const t0=(center-half-start)/delta,t1=(center+half-start)/delta;
      enter=Math.max(enter,Math.min(t0,t1));exit=Math.min(exit,Math.max(t0,t1));if(enter>exit)return false;
    }
    return true;
  }
}
