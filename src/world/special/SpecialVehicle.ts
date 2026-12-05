import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor } from '../../vehicle/VehicleCatalog';
import { VehicleDynamics } from '../../vehicle/physics/VehicleDynamics';
import { VehicleContactSystem } from '../../vehicle/physics/VehicleContactSystem';
import type { Powertrain } from '../../vehicle/powertrain/Powertrain';
import type { CollisionDimensions, StaticCollider } from '../../vehicle/physics/CollisionSystem';
import type { DrivingGround } from '../DrivingGround';
import type { ParticipantConfig } from './SpecialTypes';

/** Authored local delivery truck; the existing catalog has no truck asset/topology.
 * Its suspension, tyres, engine, converter and collision response use the existing vehicle platform. */
export const DELIVERY_TRUCK = {length:7.0,width:2.35,height:3.15,wheelBase:3.8,track:1.85,wheelRadius:.43,mass:5200,groundClearance:.24};
export class SpecialVehicle {
  readonly dynamics:VehicleDynamics<Powertrain>;
  readonly contacts:VehicleContactSystem;
  readonly dimensions:CollisionDimensions;
  readonly controls=createNeutralVehicleInputState('normal',0);
  private readonly parked:boolean;
  private parkedRest=0;
  private parkedX=0;
  private parkedZ=0;
  constructor(config:ParticipantConfig,ground:DrivingGround,solids:()=>readonly StaticCollider[]) {
    this.parked=config.phases.every(p=>p.speed===0);
    const id=config.vehicleId??'test-6at-sedan',physics=createVehiclePhysicsConfig(id);
    this.dimensions=config.truck?DELIVERY_TRUCK:getVehicleDescriptor(id).visualConfig.collisionDimensions;
    if(config.truck) {
      const scale=DELIVERY_TRUCK.mass/physics.mass;
      physics.mass=DELIVERY_TRUCK.mass;physics.wheelBase=DELIVERY_TRUCK.wheelBase;
      physics.frontTrackWidth=physics.rearTrackWidth=physics.trackWidth=DELIVERY_TRUCK.track;
      physics.wheelRadius=DELIVERY_TRUCK.wheelRadius;physics.wheelWidth=.24;physics.yawInertia=24000;physics.centerOfMassHeight=1;
      physics.suspension.springRateFront*=scale;physics.suspension.springRateRear*=scale;
      physics.suspension.damperCompressionFront*=scale;physics.suspension.damperCompressionRear*=scale;
      physics.suspension.damperReboundFront*=scale;physics.suspension.damperReboundRear*=scale;
      if(physics.tires.verticalCompliance){physics.tires.verticalCompliance.stiffness*=scale;physics.tires.verticalCompliance.damping*=scale;}
    }
    this.dynamics=new VehicleDynamics<Powertrain>(physics,{x:config.position.x,z:config.position.z,yaw:config.yaw,
      speed:config.initialSpeed??0,vehicleOperational:true,engineRunning:true,driveSelector:'D',gear:1,controlMode:'normal',clutchEngagement:1});
    this.dynamics.setAutoHoldEnabled(false);this.dynamics.setStartStopEnabled(false);
    this.contacts=new VehicleContactSystem(ground,this.dimensions);this.contacts.extraColliderQuery=solids;
    this.contacts.synchronize(this.dynamics);
    this.parkedX=this.dynamics.x;this.parkedZ=this.dynamics.z;
  }
  drive(dt:number,targetSpeed:number,steer:number,reverse:boolean):void {
    const d=this.dynamics,c=this.controls,speed=reverse?-d.speed:d.speed;
    // Settled, permanently parked bodies sleep on immutable support. Any collision
    // translation/velocity wakes their ordinary 120Hz vehicle solver immediately.
    if(this.parked&&targetSpeed<.01&&Math.hypot(d.speed,d.lateralVelocity,d.verticalVelocity)<.025&&
      Math.abs(d.chassisMotion.pitchAngularVelocity)+Math.abs(d.chassisMotion.rollAngularVelocity)<.02&&
      Math.abs(d.yawRate)<.005&&Math.hypot(d.x-this.parkedX,d.z-this.parkedZ)<.001){
      this.parkedRest+=dt;if(this.parkedRest>1)return;
    }else this.parkedRest=0;
    const mode=reverse?'R':'D',transmission=d.transmission.getSnapshot();
    const selected=transmission.type==='MANUAL'?(transmission.currentPhysicalGear==='R'?'R':typeof transmission.currentPhysicalGear==='number'?'D':'N'):transmission.selectedMode;
    c.steering=steer;c.brake=0;c.throttle=0;
    if(selected!==mode) {
      c.brake=1;
      if(Math.abs(d.speed)<.15){if(transmission.type==='MANUAL')d.requestGear(reverse?'R':1,'normal');else d.requestDriveSelector(mode,1);}
    } else if(targetSpeed<.05)c.brake=.9;
    else {
      const error=targetSpeed-speed;
      c.throttle=Math.max(0,Math.min(.65,error*.3+.08));
      c.brake=Math.max(0,Math.min(1,-error*.32));
    }
    this.contacts.step(dt,c,d);
    this.parkedX=d.x;this.parkedZ=d.z;
  }
}
