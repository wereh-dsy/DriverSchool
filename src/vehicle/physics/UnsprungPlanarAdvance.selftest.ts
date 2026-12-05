import {Vector2,Vector3} from 'three';
import {createTeslaModel3PhysicsConfig} from '../config/teslaModel3PhysicsConfig';
import {createNeutralVehicleInputState} from '../../input/VehicleInputState';
import {VehicleDynamics} from './VehicleDynamics';
import {VehicleContactSystem} from './VehicleContactSystem';
import {SURFACE_MATERIALS,surfaceResponseAliases} from '../../world/SurfaceMaterial';
import type {DrivingGround} from '../../world/DrivingGround';
import type {Powertrain} from '../powertrain/Powertrain';

/** Constant incline isolates kinematic plane advance from crests, map seams,
 * collision and input devices. The real contact adapter still runs at 120 Hz. */
export function measureUnsprungPlanarAdvance(){
 const grade=.12,speed=28,config=createTeslaModel3PhysicsConfig(),normal=new Vector3(0,1,grade).normalize();
 const reference={surfaceId:'incline',roadId:'incline',segmentIndex:0,kind:'road' as const};
 const sample=(_x:number,z:number)=>({height:-z*grade,normal,gradient:new Vector2(0,-grade),grade,
  reference,...surfaceResponseAliases(SURFACE_MATERIALS.asphalt)});
 const ground={metadata:{id:'incline',version:1,displayName:'constant incline',description:''},colliders:[],
  spawnPose:{position:new Vector3(0,.04,0),yawRadians:0},worldBounds:{minX:-1000,maxX:1000,minZ:-1000,maxZ:1000},
  sampleRoadSurface:sample,sampleRoadSurfaceForSupport:(x:number,z:number)=>sample(x,z)} as unknown as DrivingGround;
 const car=new VehicleDynamics<Powertrain>(config,{speed,driveSelector:'D',vehicleOperational:true}),adapter=new VehicleContactSystem(ground,config);
 adapter.synchronize(car);car.verticalVelocity=grade*speed;
 const controls=createNeutralVehicleInputState();controls.throttle=.5;
 let run=0,longestRun=0,maxGap=0,rejected=0,loadSum=0,minGrounded=4,heaveErrorSquared=0,heaveErrorPeak=0;
 for(let tick=0;tick<360;tick++){
  adapter.step(1/120,controls,car);const frame=car.suspension.getVerticalSnapshot();
  if(tick<120)continue;
  minGrounded=Math.min(minGrounded,frame.groundedWheels);run=frame.groundedWheels===0?run+1:0;longestRun=Math.max(longestRun,run);
  const heaveError=car.verticalAcceleration-grade*car.acceleration;heaveErrorSquared+=heaveError*heaveError;heaveErrorPeak=Math.max(heaveErrorPeak,Math.abs(heaveError));
  for(const [id,c] of Object.entries(frame.wheels)){
   const p=c.wheelCenterWorld,n=c.surfaceNormal,q=c.surfacePoint;
   maxGap=Math.max(maxGap,(p.x-q.x)*n.x+(p.y-q.y)*n.y+(p.z-q.z)*n.z-c.freeTyreRadius);
   loadSum+=c.normalLoad;if(adapter.wheelContacts![id as keyof typeof frame.wheels].supportValid===false)rejected++;
  }
 }
 const before=car.getSnapshot();controls.throttle=0;controls.brake=.8;controls.steering=.2;
 for(let tick=0;tick<120;tick++)adapter.step(1/120,controls,car);
 const after=car.getSnapshot();
 return{longestZeroLoadSeconds:longestRun/120,minGrounded,maxTyreGapMetres:maxGap,rejected,
  meanNormalLoad:loadSum/240,speedBeforeBrake:before.speed,speedAfterBrake:after.speed,
  heaveErrorRMS:Math.sqrt(heaveErrorSquared/240),heaveErrorPeak,
  headingChange:Math.abs(Math.atan2(Math.sin(after.yaw-before.yaw),Math.cos(after.yaw-before.yaw))),safety:car.chassisMotion.safetyInterventions};
}

export function runUnsprungPlanarAdvanceSelfTest(){
 const result=measureUnsprungPlanarAdvance();
 const assert=(ok:boolean,message:string)=>{if(!ok)throw Error(message+': '+JSON.stringify(result));};
 assert(result.longestZeroLoadSeconds<.025,'constant uphill cannot sustain a four-wheel zero-load state');
 assert(result.maxTyreGapMetres<.001,'loaded tyre geometry cannot hover above the plane');
 assert(result.rejected===0&&result.safety===0,'incline remains a valid physical support without recovery');
 assert(result.meanNormalLoad>14000,'published normal loads support the vehicle');
 assert(result.heaveErrorRMS<.01&&result.heaveErrorPeak<.05,'constant grade has no spurious heave oscillation');
 assert(result.speedBeforeBrake-result.speedAfterBrake>3,'service braking remains effective');
 assert(result.headingChange>.01,'steering remains effective');
 return result;
}
