import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {CityGround} from '../src/world/city/CityGround';
import {sampleAt} from '../src/world/city/geometry';
import {createVehiclePhysicsConfig,getVehicleDescriptor,type VehicleId} from '../src/vehicle/VehicleCatalog';
import {VehicleDynamics} from '../src/vehicle/physics/VehicleDynamics';
import {VehicleContactSystem} from '../src/vehicle/physics/VehicleContactSystem';
import {createNeutralVehicleInputState} from '../src/input/VehicleInputState';

// A bounded contact trace, not a lap driver or a vehicle tuning harness.
const map=JSON.parse(readFileSync('src/world/mountain-road/mountain-road.json','utf8'));
const ground=new CityGround(map,{deferred:true,runtimeRole:'simulation'});await ground.prepare();
const line=ground.data.roads.filter(r=>r.id.startsWith('regional:mountain-')).flatMap((r,i)=>i?r.centerline.slice(1):r.centerline);
const station=Number(process.env.MOUNTAIN_PROBE_STATION??4400),pose=sampleAt(line,station),offset=Number(process.env.MOUNTAIN_PROBE_OFFSET??1.5),id=(process.env.MOUNTAIN_PROBE_VEHICLE??'mazda-mx5-club-softtop-2026') as VehicleId;
const car=new VehicleDynamics(createVehiclePhysicsConfig(id),{x:pose.point.x-pose.tangent.z*offset,z:pose.point.z+pose.tangent.x*offset,yaw:Math.atan2(-pose.tangent.x,-pose.tangent.z),speed:Number(process.env.MOUNTAIN_PROBE_SPEED??3),gear:2,engineRunning:true,driveSelector:'D',clutchEngagement:1,vehicleOperational:true});
ground.setSurfaceReferenceHeight(pose.point.y!);
const contact=new VehicleContactSystem(ground,getVehicleDescriptor(id).visualConfig.collisionDimensions);contact.synchronize(car);
car.verticalVelocity=ground.sampleRoadSurface(car.x,car.z,{x:-Math.sin(car.yaw),y:-Math.cos(car.yaw)},pose.point.y!).grade*car.speed;
const input=createNeutralVehicleInputState();input.throttle=.25;if(car.getSnapshot().transmission.type==='MANUAL')input.directGear=2;input.handbrake=0;
const rows:unknown[]=[],reasons:Record<string,number>={};let minY=Infinity,maxY=-Infinity,collisions=0,maxPenetration=0,invalidRun=0,maxInvalidRun=0,zeroLoadRun=0,maxZeroLoadRun=0;
const seconds=Number(process.env.MOUNTAIN_PROBE_SECONDS??3);
try{
 for(let tick=0;tick<seconds*120;tick++){
  if(process.env.MOUNTAIN_PROBE_BRAKE==='1'&&tick>=120){input.throttle=0;input.brake=.8;input.steering=.15;}
  const state=contact.step(1/120,input,car),vertical=car.suspension.getVerticalSnapshot();
  minY=Math.min(minY,state.chassis.chassisY);maxY=Math.max(maxY,state.chassis.chassisY);if(contact.collision?.collided)collisions++;
  const wheels=Object.entries(contact.wheelContacts!).map(([id,c])=>{if(c.rejectionReason)reasons[c.rejectionReason]=(reasons[c.rejectionReason]??0)+1;maxPenetration=Math.max(maxPenetration,vertical.wheels[id as keyof typeof vertical.wheels].penetration);return{id,valid:c.supportValid,reason:c.rejectionReason,selected:c.reference?.surfaceId,height:c.height,predicted:c.predictedSurfaceHeight,normal:c.normal};});
  invalidRun=wheels.every(w=>!w.valid)?invalidRun+1:0;maxInvalidRun=Math.max(maxInvalidRun,invalidRun);
  zeroLoadRun=vertical.groundedWheels===0?zeroLoadRun+1:0;maxZeroLoadRun=Math.max(maxZeroLoadRun,zeroLoadRun);
  if(tick%30===0||wheels.some(w=>w.valid===false)&&rows.length<35)rows.push({tick,speed:state.speed,x:state.x,z:state.z,yaw:state.yaw,y:state.chassis.chassisY,vy:car.chassisMotion.velocity,pitch:car.chassisMotion.pitch,roll:car.chassisMotion.roll,grounded:vertical.groundedWheels,safety:car.chassisMotion.safetyInterventions,brake:state.brake,throttle:state.throttle,steering:state.steeringAngle,forces:state.forces,wheels,colliders:contact.collision?.contacts.map(c=>c.colliderId)});
 }
 mkdirSync('artifacts/mountain-road-contact-fix',{recursive:true});const result={vehicle:id,station,offset,reasons,collisions,minY,maxY,maxPenetration,maxInvalidRun,maxZeroLoadRun,finalSpeed:car.getSnapshot().speed,rows};writeFileSync(`artifacts/mountain-road-contact-fix/contact-trace-${id}-${station}-${offset}.json`,JSON.stringify(result,null,2));console.log(JSON.stringify({...result,rows:undefined}));
}finally{ground.dispose();await ground.whenDisposed;}
