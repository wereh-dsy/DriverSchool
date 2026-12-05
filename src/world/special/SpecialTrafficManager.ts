import type { DrivingGround } from '../DrivingGround';
import { chassisBodyPose } from '../../vehicle/physics/WheelPhysicsState';
import type { TrafficActorProvider, TrafficActorSnapshot } from '../../vehicle/adas/ADASTypes';
import { createStaticOBBCollider, type CollisionContact, type StaticCollider } from '../../vehicle/physics/CollisionSystem';
import type { PhysicalCar } from './SpecialContacts';
import { resolveBodies, resolveCarBody, resolveCarPair } from './SpecialContacts';
import { SpecialVehicle } from './SpecialVehicle';
import { ArticulatedBody } from './ArticulatedBody';
import { SpecialBehavior, angleDifference, specialTriggerMatches, type MotionSample } from './SpecialBehavior';
import { specialCollider } from './SpecialDrivingGround';
import { seededRandom, type ParticipantConfig, type ParticipantRenderState, type SpecialRenderPacket, type SpecialScenario } from './SpecialTypes';

export interface SpecialParticipant {
  readonly config:ParticipantConfig;readonly behavior:SpecialBehavior;readonly vehicle?:SpecialVehicle;readonly body?:ArticulatedBody;
  readonly scenarioId:SpecialScenario['id'];readonly physicalCar?:PhysicalCar;
  readonly snapshot:TrafficActorSnapshot;readonly motion:MotionSample;
  yaw:number;wheelAngle:number;waveId?:string;
}
/** One owner for behavior, physics and ADAS snapshots. The render worker borrows serializable poses only. */
export class SpecialTrafficManager implements TrafficActorProvider {
  readonly participants:SpecialParticipant[]=[];
  readonly collisionContacts:CollisionContact[]=[];
  readonly maxParticipants=40;
  private random=seededRandom(0);
  private waves:{definition:NonNullable<SpecialScenario['waves']>[number];spawned:boolean}[]=[];
  get waveProgress():string {return this.waves.length?`冲突路段 ${this.waves.filter(w=>w.spawned).length}/${this.waves.length}`:'';}
  private readonly motions:MotionSample[]=[];
  private staticSolids:StaticCollider[]=[];
  private allSolids:readonly StaticCollider[]=[];
  scenario?:SpecialScenario;
  status='自由驾驶';
  elapsed=0;
  revision=0;
  private timestamp=0;
  private collisions=0;
  private egoYaw=0;
  onReset?: (scenario:SpecialScenario)=>void;
  constructor(readonly ground:DrivingGround) {}
  get scenarioColliders():readonly StaticCollider[] {return this.staticSolids;}
  start(scenario:SpecialScenario):void {
    if(scenario.actors.length>this.maxParticipants)throw Error(`场景最多支持 ${this.maxParticipants} 个参与者`);
    this.clear();this.scenario=structuredClone(scenario);this.elapsed=0;this.collisions=0;this.status='运行中';
    this.staticSolids=scenario.obstacles.map(specialCollider);this.allSolids=[...this.ground.colliders,...this.staticSolids];
    this.random=seededRandom(scenario.seed);
    this.waves=(this.scenario.waves??[]).map(definition=>({definition,spawned:false}));
    const ids=[...this.scenario.actors,...this.waves.flatMap(w=>w.definition.actors)].map(a=>a.id);
    if(new Set(ids).size!==ids.length)throw Error('场景参与者 ID 必须唯一');
    try {
      for(const config of this.scenario.actors)this.spawn(config);
      this.refresh();
    } catch(error){this.clear();throw error;}
  }
  private spawn(config:ParticipantConfig,waveId?:string):void {
        const vehicle=config.type==='vehicle'?new SpecialVehicle(config,this.ground,()=>this.staticSolids):undefined;
        const position={...config.position,y:this.ground.getRoadHeightAt(config.position.x,config.position.z)};
        const body=vehicle?undefined:new ArticulatedBody(position,config.yaw,config.type!=='pedestrian');
        const snapshot:TrafficActorSnapshot={id:`special:${config.id}`,kind:config.type==='vehicle'?'vehicle':config.type==='pedestrian'?'pedestrian':'cyclist',
          x:config.position.x,y:position.y,z:config.position.z,yaw:config.yaw,speed:0,vx:0,vz:0,length:1,width:.6,height:1.8,
          confidence:1,timestamp:this.timestamp,isStatic:false,isDynamic:true,isInfrastructure:false,corridorConflict:false,
          laneId:undefined,roadId:undefined,accel:undefined,predictedTrajectory:undefined,motionDirection:undefined,lateralVelocity:0};
        const motion:MotionSample={id:config.id,x:snapshot.x,z:snapshot.z,yaw:config.yaw,speed:0,width:snapshot.width,length:snapshot.length,vx:0,vz:0};
        this.participants.push({config,scenarioId:this.scenario!.id,behavior:new SpecialBehavior(config,this.random),vehicle,body,snapshot,motion,
          physicalCar:vehicle?{id:snapshot.id,dynamics:vehicle.dynamics,dimensions:vehicle.dimensions}:undefined,yaw:config.yaw,wheelAngle:0,waveId});this.motions.push(motion);
      }

  reset():void {if(this.scenario){const s=this.scenario;this.start(s);this.onReset?.(s);}}
  clear():void {
    // All solvers/nodes/joints are owned here; no world registration or event listener survives.
    for(const a of this.participants) {if(a.body){a.body.joints.length=0;a.body.nodes.length=0;}a.vehicle?.contacts.reset();}
    this.participants.length=0;this.motions.length=0;this.staticSolids=[];this.allSolids=[];this.collisionContacts.length=0;
    this.scenario=undefined;this.waves=[];this.status='自由驾驶';this.elapsed=0;this.revision++;
  }
  step(dt:number,ego:MotionSample,timestamp:number,wetness=0,grip=1):void {
    this.timestamp=timestamp;this.egoYaw=ego.yaw;this.collisionContacts.length=0;
    if(!this.scenario)return;
    this.elapsed+=dt;
    // Only retire wave actors well behind the driver; nearby/impacted actors never disappear.
    for(let i=this.participants.length-1;i>=0;i--){
      const a=this.participants[i]!,dx=a.snapshot.x-ego.x,dz=a.snapshot.z-ego.z;
      if(a.waveId&&Math.hypot(dx,dz)>75&&(-Math.sin(ego.yaw)*dx-Math.cos(ego.yaw)*dz)<-60){
        if(a.body){a.body.nodes.length=0;a.body.joints.length=0;}a.vehicle?.contacts.reset();
        this.participants.splice(i,1);this.motions.splice(i,1);
      }
    }
    let waveAdded=false;
    for(const wave of this.waves)if(!wave.spawned&&specialTriggerMatches(wave.definition.trigger,ego,this.motions,this.elapsed)&&
      this.participants.length+wave.definition.actors.length<=this.maxParticipants){
      for(const config of wave.definition.actors)this.spawn(config,wave.definition.id);
      wave.spawned=true;waveAdded=true;
    }
    if(waveAdded)this.refresh();
    for(const a of this.participants) {
      if(a.body?.fallen)a.behavior.state=a.body.sleeping?'倒地静止':'失衡 / Ragdoll';
      const intent=a.behavior.step(dt,a.motion,ego,this.motions,this.elapsed);
      if(a.vehicle) {
        const d=a.vehicle.dynamics;
        const error=angleDifference(intent.yaw,d.yaw),look=Math.max(2.3,Math.abs(d.speed)*.7+2);
        const angle=Math.atan2(2*d.config.wheelBase*Math.sin(error),look);
        const steer=Math.max(-1,Math.min(1,-angle/(d.config.steering.steeringWheelLock*.5/d.config.steering.steeringRatio)*(intent.reverse?-1:1)));
        a.vehicle.contacts.setWetness(wetness);a.vehicle.contacts.setRoadGripMultiplier(grip);
        a.vehicle.drive(dt,intent.speed,steer,intent.reverse);
        a.yaw=d.yaw;a.wheelAngle+=d.speed/d.config.wheelRadius*dt;
      } else if(a.body) {
        if(!a.body.fallen)a.yaw+=Math.max(-intent.turnRate*dt,Math.min(intent.turnRate*dt,angleDifference(intent.yaw,a.yaw)));
        a.body.step(dt,this.ground,this.allSolids,-Math.sin(a.yaw)*intent.speed,-Math.cos(a.yaw)*intent.speed,a.yaw);
        a.wheelAngle+=a.motion.speed/.34*dt;
        if(a.body.fallen)a.behavior.state=a.body.sleeping?'倒地静止':'失衡 / Ragdoll';
      }
    }
    for(let i=0;i<this.participants.length;i++)for(let j=i+1;j<this.participants.length;j++) {
      const a=this.participants[i]!,b=this.participants[j]!;
      if(a.vehicle&&b.vehicle)resolveCarPair(this.car(a),this.car(b));
      else if(a.vehicle&&b.body)resolveCarBody(this.car(a),b.body,b.snapshot.id,dt);
      else if(b.vehicle&&a.body)resolveCarBody(this.car(b),a.body,a.snapshot.id,dt);
      else if(a.body&&b.body)resolveBodies(a.body,b.body);
    }
    this.refresh();
    const s=this.scenario,b=this.ground.worldBounds;
    if(this.elapsed>s.reset.timeoutSeconds||s.reset.outsideMap&&(ego.x<b.minX||ego.x>b.maxX||ego.z<b.minZ||ego.z>b.maxZ)) {
      this.reset();this.status='已按场景条件重置';return;
    }
    if(this.elapsed>s.completion.minimumSeconds&&Math.hypot(ego.x-s.completion.position.x,ego.z-s.completion.position.z)<s.completion.radius)
      this.status=this.collisions?'已到达终点 · 本次发生接触':'已完成';
  }
  resolveEgo(ego:PhysicalCar,dt:number):void {
    this.collisionContacts.length=0;
    for(const a of this.participants) {
      const contact=a.vehicle?resolveCarPair(ego,this.car(a)):a.body?resolveCarBody(ego,a.body,a.snapshot.id,dt):undefined;
      if(contact){this.collisionContacts.push(contact);this.collisions++;}
    }
    this.refresh();
  }
  private car(a:SpecialParticipant):PhysicalCar {return a.physicalCar!;}
  private refresh():void {
    for(const a of this.participants) {
      const s=a.snapshot;
      if(a.vehicle) {
        const d=a.vehicle.dynamics,dim=a.vehicle.dimensions;
        s.x=d.x;s.y=d.chassisY;s.z=d.z;s.yaw=d.yaw;s.speed=d.speed;
        s.vx=-Math.sin(d.yaw)*d.speed+Math.cos(d.yaw)*d.lateralVelocity;s.vz=-Math.cos(d.yaw)*d.speed-Math.sin(d.yaw)*d.lateralVelocity;
        s.width=dim.width;s.length=dim.length;s.height=dim.height??1.5;s.minHeight=s.y+(dim.groundClearance??.12);s.maxHeight=s.y+s.height;
      } else if(a.body) {
        let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
        const c=Math.cos(a.yaw),sn=Math.sin(a.yaw);
        for(const node of a.body.nodes) {
          const p=node.position,x=c*p.x-sn*p.z,z=sn*p.x+c*p.z;
          minX=Math.min(minX,x-node.radius);maxX=Math.max(maxX,x+node.radius);
          minZ=Math.min(minZ,z-node.radius);maxZ=Math.max(maxZ,z+node.radius);minY=Math.min(minY,p.y-node.radius);maxY=Math.max(maxY,p.y+node.radius);
        }
        const x=(minX+maxX)/2,z=(minZ+maxZ)/2;
        s.x=c*x+sn*z;s.z=-sn*x+c*z;s.y=minY;s.width=maxX-minX;s.length=maxZ-minZ;s.height=maxY-minY;s.yaw=a.yaw;
        s.minHeight=minY;s.maxHeight=maxY;s.vx=a.body.velocity.x;s.vz=a.body.velocity.z;s.speed=-sn*s.vx-c*s.vz;
      }
      s.timestamp=this.timestamp;const speed=Math.hypot(s.vx,s.vz);s.isStatic=speed<.05;
      const direction=(-Math.sin(this.egoYaw)*s.vx-Math.cos(this.egoYaw)*s.vz)/Math.max(.001,speed);
      s.motionDirection=s.isStatic?'static':direction>.65?'same':direction<-.65?'oncoming':'crossing';
      s.lateralVelocity=Math.cos(s.yaw)*s.vx-Math.sin(s.yaw)*s.vz;
      Object.assign(a.motion,{x:s.x,z:s.z,yaw:s.yaw,speed:s.speed,width:s.width,length:s.length,vx:s.vx,vz:s.vz});
    }
  }
  queryNearbyActors(x:number,y:number,z:number,radius:number,out:TrafficActorSnapshot[]):number {
    let count=0;
    for(const a of this.participants) {
      const s=a.snapshot;if(count>=out.length)break;
      if(Math.hypot(s.x-x,s.z-z)>radius+Math.hypot(s.width,s.length)/2||Math.abs(s.y-y)>8)continue;
      if(out[count])Object.assign(out[count]!,s);else out[count]={...s};count++;
    }
    return count;
  }
  /** Only display/perception queries use envelopes; physics uses finite-mass contacts above. */
  getNearbyColliders(position:{x:number;z:number},radius:number):StaticCollider[] {
    const out=this.staticSolids.filter(s=>Math.hypot(s.center.x-position.x,s.center.z-position.z)<=radius+Math.hypot(s.halfLength,s.halfWidth));
    for(const a of this.participants) {
      const s=a.snapshot;if(Math.hypot(s.x-position.x,s.z-position.z)>radius+Math.hypot(s.length,s.width)/2)continue;
      out.push(createStaticOBBCollider({id:s.id,x:s.x,z:s.z,yaw:s.yaw,length:s.length,width:s.width,minHeight:s.minHeight,maxHeight:s.maxHeight}));
    }
    return out;
  }
  renderPacket():SpecialRenderPacket {
    const actors:ParticipantRenderState[]=this.participants.map(a=>{
      const s=a.snapshot,snapshot=a.vehicle?.dynamics.getSnapshot();
      const pose=snapshot?chassisBodyPose(snapshot.chassis,a.vehicle?.dimensions.bodyOffsetY??0,s.yaw):undefined;
      const wheels:number[]=[];
      if(snapshot)for(const id of ['frontLeft','frontRight','rearLeft','rearRight'] as const) {
        const wheel=snapshot.wheels[id];wheels.push(wheel.worldPosition.x,wheel.worldPosition.y,wheel.worldPosition.z,wheel.steeringAngle,wheel.rotationAngle);
      }
      return{id:s.id,type:a.config.type,vehicleId:a.config.vehicleId,truck:a.config.truck,x:s.x+(pose?.offsetX??0),y:pose?.y??s.y,z:s.z+(pose?.offsetZ??0),yaw:s.yaw,
        pitch:pose?.pitch??0,roll:pose?.roll??0,wheelAngle:a.wheelAngle,steer:a.vehicle?.dynamics.steering.steeringAngle??0,joints:a.body?.packed(),wheels:snapshot?wheels:undefined};
    });
    return {revision:this.revision,obstacles:this.scenario?.obstacles??[],actors};
  }
  dispose():void {this.clear();this.onReset=undefined;}
}
