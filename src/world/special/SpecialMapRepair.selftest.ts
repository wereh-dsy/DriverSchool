import { Mesh, Raycaster, Vector3 } from 'three';
import { SpecialDrivingGround } from './SpecialDrivingGround';
import { SPECIAL_ROADS } from './SpecialMapData';
import { VehicleCollisionSystem } from '../../vehicle/physics/CollisionSystem';
import { createVehiclePhysicsConfig } from '../../vehicle/VehicleCatalog';
import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { ADASController } from '../../vehicle/adas/ADASController';
import { clearADASCollisionSample } from '../../vehicle/adas/ADASCollisionSample';
import { DEFAULT_ADAS_CONFIG, type ADASCollisionContactInfo, type ADASVehicleState, type ADASWorldContext } from '../../vehicle/adas/ADASTypes';
import { RouteLanePlanner } from '../../vehicle/adas/RouteLanePlanner';

/** Regression for observed missing pavement, blocked through-roads and respawn collision latching. */
export function runSpecialMapRepairSelfTests() {
  let assertions=0,probes=0;const check=(ok:unknown,message:string)=>{assertions++;if(!ok)throw Error(`Special map repair: ${message}`);};
  const ground=new SpecialDrivingGround(),meshes:Mesh[]=[];
  ground.root.traverse(o=>{if(o instanceof Mesh&&(o.name==='Special connected pavement'||o.parent?.name==='Special corner pavement'))meshes.push(o);});
  ground.root.updateMatrixWorld(true);
  const ray=new Raycaster(),down=new Vector3(0,-1,0),origin=new Vector3();let maximumMismatch=0;
  for(const road of SPECIAL_ROADS)for(let i=1;i<road.points.length;i++) {
    const a=road.points[i-1]!,b=road.points[i]!,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    for(const t of [.2,.5,.8])for(const lateral of [-.35,0,.35]) {
      const x=a.x+dx*t-dz/length*road.width*lateral,z=a.z+dz*t+dx/length*road.width*lateral;
      const support=ground.getRoadHeightAt(x,z);ray.set(origin.set(x,support+10,z),down);
      const hits=ray.intersectObjects(meshes,false);check(hits.length>0,`${road.id}: missing visible pavement at ${x},${z}`);
      const error=Math.abs(hits[0]!.point.y-support);maximumMismatch=Math.max(maximumMismatch,error);
      check(error<.03,`${road.id}: visual/support mismatch ${error}m`);probes++;
    }
  }
  const contacts=new VehicleCollisionSystem(ground.colliders);
  for(const road of SPECIAL_ROADS)for(let i=1;i<road.points.length;i++) {
    const a=road.points[i-1]!,b=road.points[i]!,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    if(length<12)continue;
    const x=(a.x+b.x)/2,z=(a.z+b.z)/2,pose={x,z,y:ground.getRoadHeightAt(x,z),yaw:Math.atan2(-dx,-dz)};
    const collision=contacts.resolve({previousPose:pose,pose,velocity:{x:0,z:0},dimensions:{length:4.6,width:1.85,height:1.55,groundClearance:.14},dt:1/120});
    check(!collision.collided,`${road.id}: through road blocked by ${collision.contacts.map(c=>c.colliderId).join(',')}`);
  }
  check(ground.roadNetwork.segments.every(s=>s.speedLimit===30),'all roads carry 30 km/h limit');
  const config=createVehiclePhysicsConfig('test-6at-sedan');
  const collision={collided:true,deltaSpeedMps:3,contacts:[{colliderId:'impact',colliderType:'wall',inwardSpeed:3,penetration:.15} as ADASCollisionContactInfo]};
  const v:ADASVehicleState={x:1.65,y:0,z:79,yaw:0,speed:0,lateralVelocity:0,yawRate:0,acceleration:0,steeringAngle:0,steeringWheelAngle:0,
    throttle:0,brake:0,wheelBase:config.wheelBase,vehicleWidth:1.85,vehicleLength:4.6,vehicleHeight:1.55,steeringConfig:config.steering,
    vehicleOperational:true,driveAvailable:true,forwardGear:true,parkingBrakeActive:false,autoHoldHolding:false,suspended:false,collision};
  const world:ADASWorldContext={navigationState:null,roadNetwork:ground.roadNetwork,nearbyNetwork:undefined,trafficSignals:undefined,simulationTime:0};
  const controller=new ADASController(),input=createNeutralVehicleInputState('normal',0),lamps={leftSignalActive:false,rightSignalActive:false,hazardActive:false};
  controller.setEnabled(true);controller.step(1/120,input,v,world,lamps);
  check(controller.status.collisionLocked,'real fresh impact must still lock collision response');
  controller.reset();clearADASCollisionSample(collision);controller.setEnabled(true);
  for(let i=0;i<240;i++){world.simulationTime=i/120;controller.step(1/120,input,v,world,lamps);check(!controller.status.collisionLocked,'respawn re-latched old collision');}
  check(controller.planner.snapshot.valid,'ADAS can initialize on default map entry');
  check(controller.isControlling,'ADAS works from rest in forward gear; road limit is not an engagement threshold');
  const planner=new RouteLanePlanner(),road=ground.roadNetwork.segments.find(r=>r.id.startsWith('a-narrow')&&r.sharedCarriageway)!;
  const first=road.centerline[0]!,last=road.centerline[road.centerline.length-1]!;
  Object.assign(v,{x:(first.x+last.x)/2,y:ground.getRoadHeightAt((first.x+last.x)/2,(first.z+last.z)/2),z:(first.z+last.z)/2,yaw:Math.atan2(first.x-last.x,first.z-last.z)});
  const plan=planner.update(.1,v,world,DEFAULT_ADAS_CONFIG,null,false);
  check(plan.valid&&Math.abs(plan.currentLaneWidth-road.width)<.01,'narrow road uses its full shared physical width');
  ground.dispose();return{passed:true,assertions,pavementProbes:probes,maximumVisualSupportMismatch:maximumMismatch};
}
