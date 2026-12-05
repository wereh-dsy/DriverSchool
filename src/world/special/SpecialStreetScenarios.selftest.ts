import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor } from '../../vehicle/VehicleCatalog';
import { VehicleDynamics } from '../../vehicle/physics/VehicleDynamics';
import type { Powertrain } from '../../vehicle/powertrain/Powertrain';
import { VehicleContactSystem } from '../../vehicle/physics/VehicleContactSystem';
import { createSpecialScenario } from './SpecialScenarios';
import { SpecialDrivingGround } from './SpecialDrivingGround';
import { SpecialTrafficManager } from './SpecialTrafficManager';

export function runSpecialStreetScenarioSelfTests() {
  let assertions=0;const check=(ok:unknown,message:string)=>{assertions++;if(!ok)throw Error(`Special street traffic: ${message}`);};
  const ground=new SpecialDrivingGround(false),manager=new SpecialTrafficManager(ground),dt=1/120;
  const complex=createSpecialScenario('S13','Hard',71),definitions=[...complex.actors,...complex.waves!.flatMap(w=>w.actors)];
  check(complex.waves!.length===5,'five separate encounter districts');
  check(definitions.filter(a=>a.type==='pedestrian').length>=8,'repeated pedestrian conflicts across the street');
  check(definitions.filter(a=>a.type==='bicycle'||a.type==='ebike').length>=6,'repeated mixed two-wheel traffic');
  check(definitions.filter(a=>a.phases.some(p=>p.priority==='assertive')&&a.type==='vehicle').length>=4,'vehicle priority conflicts repeat at both unsignalized junctions');
  check(complex.actors.some(a=>a.position.x>0)&&complex.actors.some(a=>a.position.x<0),'illegal parking on both sides');
  check(complex.actors.filter(a=>a.truck).length===2,'two independent truck occlusions');
  check(definitions.filter(a=>a.type==='vehicle'&&a.phases.every(p=>p.speed===0)).length===30,'dense parking repeated along both sides');
  check(definitions.filter(a=>a.id.includes('curb-pullout')).length===4,'four separate parked-to-moving merge encounters');
  check(definitions.filter(a=>a.id.endsWith('oncoming')).length===3,'three longitudinal opposing vehicles');
  check(new Set(definitions.map(a=>a.id)).size===definitions.length,'all persistent/wave participant IDs unique');
  manager.start(complex);
  const ego={id:'ego',x:1.4,z:84,yaw:0,speed:4,vx:0,vz:-4,width:1.85,length:4.6};
  const seen=new Set<string>(),waveStarts=new Map<string,number>(),crossingDistances=new Map<string,number>(),merges=new Set<string>(),oncoming=new Set<string>();let peakParticipants=0,peakWaveGroups=0,runningObserved=false;
  for(let i=0;i<Math.ceil(82/dt);i++) {
    ego.z=84-4*i*dt;manager.step(dt,ego,i*dt);
    peakParticipants=Math.max(peakParticipants,manager.participants.length);
    const groups=new Set<string>();
    for(const a of manager.participants){seen.add(a.config.id);if(a.waveId){groups.add(a.waveId);if(!waveStarts.has(a.waveId))waveStarts.set(a.waveId,ego.z);}
      runningObserved ||= a.config.type==='pedestrian'&&Math.hypot(a.snapshot.vx,a.snapshot.vz)>2.2;
      if(a.vehicle&&a.waveId&&Math.abs(a.snapshot.x)<2&&Math.abs(a.snapshot.vx)>.5)
        crossingDistances.set(a.config.id,Math.min(crossingDistances.get(a.config.id)??Infinity,Math.abs(a.snapshot.z-ego.z)));
      if(a.config.id.includes('curb-pullout')&&Math.abs(a.snapshot.x-a.config.position.x)>1&&a.config.position.z-a.snapshot.z>5)merges.add(a.config.id);
      if(a.config.id.endsWith('oncoming')&&a.snapshot.vz>.8)oncoming.add(a.config.id);
    }
    peakWaveGroups=Math.max(peakWaveGroups,groups.size);
    if(i%120===0){check(manager.participants.length<=manager.maxParticipants,'bounded active population');
      check(manager.participants.every(a=>Number.isFinite(a.snapshot.x+a.snapshot.y+a.snapshot.z+a.snapshot.vx+a.snapshot.vz)),'finite physical state through repeated encounters');}
  }
  check(waveStarts.size===5,'all five wave districts actually activate');
  check(seen.size===definitions.length,'every configured conflict participant physically appears');
  check(peakWaveGroups>=2,'encounters overlap instead of acting as isolated timer presets');
  check(runningObserved,'running pedestrian reaches an actual running speed');
  check(merges.size===4,`all four curbside cars physically pull out and merge, observed ${[...merges]}`);
  check(oncoming.size===3,'all three opposing cars physically drive toward the ego');
  check([...crossingDistances].filter(([,distance])=>distance<20).length>=2,'physical priority crossings encounter the approaching ego at both junctions');
  const starts=[...waveStarts.values()];check(Math.max(...starts)-Math.min(...starts)>200,'conflicts repeat along more than 200m of street');
  const old=manager.participants.find(a=>a.body)?.body;manager.reset();
  check(manager.participants.length===complex.actors.length,'reset releases all wave actors and restores only persistent actors');
  check(!old||old.nodes.length===0,'reset destroys the old articulated nodes');
  manager.clear();check(manager.participants.length===0&&manager.waveProgress==='','clear releases wave lifecycle and physical registry');

  const curbResults:{id:string;speed:number;direction:string;maxY:number;maxV:number}[]=[];
  for(const id of ['test-6at-sedan','road-suv-v6-8at','tesla-model-3-rwd'] as const)for(const speed of [1.5,3,5,30/3.6])for(const angle of [0,.25]) {
    const dynamics=new VehicleDynamics<Powertrain>(createVehiclePhysicsConfig(id),{x:1.4,z:55,yaw:-Math.PI/2+angle,speed,
      vehicleOperational:true,engineRunning:true,driveSelector:'D',gear:1,engineRPM:1400});
    const contacts=new VehicleContactSystem(ground,getVehicleDescriptor(id).visualConfig.collisionDimensions);contacts.synchronize(dynamics);
    const input=createNeutralVehicleInputState('normal',0);let maxY=dynamics.chassisY,maxV=0;
    for(let i=0;i<240;i++){
      contacts.step(dt,input,dynamics);maxY=Math.max(maxY,dynamics.chassisY);maxV=Math.max(maxV,dynamics.verticalVelocity);
      if(dynamics.x>6.8)break;
    }
    check(Number.isFinite(maxY+maxV)&&maxY<.5,`${id}: curb must not launch chassis ${maxY}m`);
    check(maxV<2.5,`${id}: bounded curb vertical impulse ${maxV}m/s`);
    check(dynamics.chassisMotion.safetyInterventions===0,`${id}: no hidden numerical recovery/clamp`);
    curbResults.push({id,speed,direction:angle?'oblique':'perpendicular',maxY,maxV});
  }
  manager.dispose();ground.dispose();
  return{passed:true,assertions,potentialStreetParticipants:definitions.length,peakParticipants,peakOverlappingDistricts:peakWaveGroups,activatedDistricts:waveStarts.size,physicalPullouts:merges.size,physicalOncomingCars:oncoming.size,crossingDistances:Object.fromEntries(crossingDistances),curbResults};
}
