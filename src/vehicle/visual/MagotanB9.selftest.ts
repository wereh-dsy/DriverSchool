import * as T from 'three';
import { createVehiclePhysicsConfig, getVehicleDescriptor, getNextVehicleId, isVehicleId } from '../VehicleCatalog';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../VehicleDimensions';
import { validateVehiclePlatformConfig } from '../config/validateVehiclePlatformConfig';
import { VehicleDynamics } from '../physics/VehicleDynamics';
import { VehicleVisual } from './VehicleVisual';
import { VehicleAssetRegistry } from './VehicleAssetRegistry';
import { VehicleLighting } from './VehicleLighting';
import { VehicleLightingController } from '../control/VehicleLightingController';
import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createDefaultDynamicsProfile, resolveADASVehicleDynamicsProfile } from '../adas/ADASVehicleDynamics';
import { createLaneObservation } from '../../world/navigation/LaneObservation';
import { LateralAssistController } from '../control/LateralAssistController';
import { LaneAssistMode, LaneAssistStateController } from '../control/LaneAssistState';
import { resolveVehicleHUDProfile } from '../hud/VehicleHUDProfile';
import { createVehicleAcousticTelemetry } from '../../audio/AcousticTelemetry';
import { createAcousticMixState, evaluateVehicleAcoustics } from '../../audio/VehicleAcousticModel';
import { SharedVehicleData } from '../SharedVehicleData';
import { createTPMSState } from '../TPMSState';
import type { InstrumentTelemetry } from './InstrumentCluster';

/** Local CLI check only: no renderer, game startup, build, maps or artifact baselines. */
export function runMagotanB9SelfTest() {
  let assertions=0;
  const assert=(ok:boolean,message:string)=>{assertions++;if(!ok)throw new Error('Magotan B9: '+message);};
  const id='volkswagen-magotan-b9-2024',d=getVehicleDescriptor(id),c=createVehiclePhysicsConfig(id),v=d.visualConfig;
  assert(isVehicleId(id)&&getNextVehicleId('byd-qin-plus-dmi-210-2026')===id&&getNextVehicleId(id)==='family-sedan','stable selectable/save ID appended without reordering');
  validateVehiclePlatformConfig(c,v);
  const massProbe=new VehicleDynamics(createVehiclePhysicsConfig(id));
  assert(Math.abs(massProbe.effectiveVehicleMass-1684)<1e-6&&c.wheelBase===2.871&&c.width===1.854&&c.length===4.99,'published China B9 dimensions and default fueled mass');
  assert(c.transmission.type==='DCT'&&Object.keys(c.transmission.gearRatios).length===7&&c.frontTorqueSplit===1&&!c.awd&&!c.mildHybrid,'independent wet seven-speed front-drive powertrain');
  const peak=Math.max(...c.engine.torqueCurve.map(p=>p.rpm*Math.PI/30*p.torque));
  assert(Math.abs(peak-162000)<1e-6&&Math.max(...c.engine.torqueCurve.map(p=>p.torque))===350,'published peak power and torque envelope');
  assert(c.suspension.kinematics?.front.topology==='MACPHERSON'&&c.suspension.kinematics.rear.topology==='MULTI_LINK','axle suspension topology');
  assert(d.capabilities.lka&&d.capabilities.lcc&&d.capabilities.autoHold&&d.capabilities.electronicParkingBrake&&d.capabilities.tpms&&!d.capabilities.acc&&!d.capabilities.bsd,'installed platform capabilities');
  c.engine.torqueCurve[0]!.torque=1;c.transmission.dct!.shiftStrategy.map[0]!.upshiftRPM=1;
  assert(createVehiclePhysicsConfig(id).engine.torqueCurve[0]!.torque!==1&&createVehiclePhysicsConfig(id).transmission.dct!.shiftStrategy.map[0]!.upshiftRPM!==1,'spawn config does not contaminate descriptor');
  const neutral=createNeutralVehicleInputState();
  const cold=new VehicleDynamics(createVehiclePhysicsConfig(id),{engineRunning:false,driveSelector:'P'});
  assert(cold.requestEngineStart(),'normal ignition command starts cold engine');
  for(let n=0;n<360;n++)cold.stepFixed(1/120,neutral);
  assert(cold.getSnapshot().engineRunning&&cold.getSnapshot().rpm>650&&cold.getSnapshot().rpm<1000,'crank/flare settles to warm idle');
  const creep=new VehicleDynamics(createVehiclePhysicsConfig(id),{driveSelector:'D',gear:1});
  for(let n=0;n<600;n++)creep.stepFixed(1/120,neutral);
  assert(creep.getSnapshot().speed>.1&&creep.getSnapshot().speed<3,'physical DCT clutch creep');
  const held=new VehicleDynamics(createVehiclePhysicsConfig(id),{driveSelector:'D',gear:1});held.autoHold!.setEnabled(true);
  for(let n=0;n<120;n++)held.stepFixed(1/120,{...neutral,brake:.7});
  for(let n=0;n<240;n++)held.stepFixed(1/120,neutral);
  assert(held.getSnapshot().autoHold.holding&&Math.abs(held.getSnapshot().speed)<.1,'hydraulic Auto Hold counters clutch creep');
  for(let n=0;n<360;n++)held.stepFixed(1/120,{...neutral,throttle:.4});
  assert(!held.getSnapshot().autoHold.holding&&held.getSnapshot().speed>.5,'Auto Hold releases only through normal propulsion request');
  const car=new VehicleDynamics(createVehiclePhysicsConfig(id),{driveSelector:'D',gear:1});
  let s=car.getSnapshot(),shifts=0,lastGear=s.transmission.currentPhysicalGear;
  for(let step=0;step<12*120;step++){
    s=car.stepFixed(1/120,{...neutral,throttle:.75});
    assert([s.speed,s.rpm,s.x,s.z,s.yaw,s.chassis.pitch,s.chassis.roll].every(Number.isFinite)&&!s.recoveredFromInvalidState,'finite ordinary acceleration');
    if(s.transmission.currentPhysicalGear!==lastGear){shifts++;lastGear=s.transmission.currentPhysicalGear;}
  }
  const forwardSpeedKmh=s.speedKmh;
  assert(s.engineRunning&&s.speedKmh>65&&s.speedKmh<180&&shifts>=2&&shifts<12,'usable acceleration and bounded automatic shifts '+s.speedKmh+'/'+shifts);
  assert(s.differential.axle==='front'&&!s.rearDifferential&&!s.awd,'runtime propulsion only at front axle');
  assert(!car.requestDriveSelector('R',1),'moving reverse interlock');
  for(let step=0;step<120;step++)s=car.stepFixed(1/120,neutral);
  assert(s.speedKmh<forwardSpeedKmh,'coasting/engine braking slows vehicle');
  for(let step=0;step<8*120;step++)s=car.stepFixed(1/120,{...neutral,brake:1});
  assert(Math.abs(s.speed)<.3,'physical service braking stops vehicle');
  assert(car.requestDriveSelector('R',1),'stationary brake-gated reverse selector');
  for(let step=0;step<3*120;step++)s=car.stepFixed(1/120,{...neutral,throttle:.35});
  assert(s.speed<-.5&&s.transmission.currentPhysicalGear==='R','reverse torque path');
  assert(s.tpmsState.available&&s.tpmsState.frontLeft.valid,'TPMS from physical tyres');
  const steeringCar=new VehicleDynamics(createVehiclePhysicsConfig(id),{driveSelector:'D',gear:2,speed:10,engineRPM:2500});
  for(let n=0;n<120;n++)steeringCar.stepFixed(1/120,{...neutral,throttle:.25,steering:.18});
  assert(Math.abs(steeringCar.getSnapshot().yaw)>.005&&Number.isFinite(steeringCar.getSnapshot().yaw),'normal steering path rotates chassis');
  const dynamics=resolveADASVehicleDynamicsProfile(createVehiclePhysicsConfig(id),v.dimensions,car.getSnapshot(),createDefaultDynamicsProfile());
  assert(dynamics.powertrainKind==='ice'&&Math.abs(dynamics.ratedPowerW-162000)<1e-4&&dynamics.hasSteppedGearbox,'existing ADAS adapter derives this powertrain');
  const lateral=new LateralAssistController();lateral.configure(d.physicsConfig.lateralAssist,d.physicsConfig.steering,d.physicsConfig.wheelBase);
  const selection=new LaneAssistStateController();selection.setAvailability(true,true,true);
  const lane={...createLaneObservation(),valid:true,laneId:'magotan-local',laneWidth:3.5,confidence:1,
    distanceToLeftBoundary:2.35,distanceToRightBoundary:1.15,lateralOffset:.6,lookAheadLateralOffset:.6,lookAheadDistance:32};
  const context={speed:30,lateralVelocity:0,yawRate:0,driverSteering:0,operational:true,forwardGear:true,suspended:false,leftSignal:false,rightSignal:false};
  selection.setMode(LaneAssistMode.WARNING_ONLY);selection.applyTo(lateral);
  for(let n=0;n<120;n++)lateral.update(1/120,lane,context);
  assert(lateral.output.steeringAssist===0,'LDW does not steer');
  selection.setMode(LaneAssistMode.CENTERING_ASSIST);selection.applyTo(lateral);
  for(let n=0;n<360;n++)lateral.update(1/120,lane,context);
  assert(lateral.output.controller==='LCC'&&lateral.output.steeringAssist<0,'existing LCC provides bounded steering request');
  lateral.update(1/120,lane,{...context,driverSteering:.9});assert(lateral.output.authority===0,'driver override retains priority');
  const hud=resolveVehicleHUDProfile(id);assert(hud.vehicleId===id&&Number.isFinite(hud.defaultCenterYM)&&hud.minCenterYM<hud.maxCenterYM,'HUD uses vehicle optical anchors');
  // Brief reference-car probes ensure registration did not alter their topology.
  for(const [ref,layout,type] of [['executive-lwb-2t','AWD','DCT'],['mercedes-e300l-v214','RWD','TORQUE_CONVERTER_AT'],['bmw-530li-g38','RWD','TORQUE_CONVERTER_AT']] as const){
    const cfg=createVehiclePhysicsConfig(ref),probe=new VehicleDynamics(cfg);const snap=probe.stepFixed(1/120,neutral);
    assert(cfg.drivetrainType===layout&&cfg.transmission.type===type&&!snap.recoveredFromInvalidState,'reference platform preserved '+ref);
  }
  const telemetry=createVehicleAcousticTelemetry();Object.assign(telemetry,{hasCombustion:true,engineRunning:true,vehicleOperational:true,driveAvailable:true,driving:true,ignitionPhase:'RUNNING',rpm:2500,throttle:.2,engineLoad:.2});
  const mix=createAcousticMixState();evaluateVehicleAcoustics(mix,d.acousticProfile,telemetry,.1,true);const low=mix.exhaustCutoffHz;
  telemetry.engineLoad=telemetry.throttle=.9;evaluateVehicleAcoustics(mix,d.acousticProfile,telemetry,.1,true);
  assert(mix.exhaustCutoffHz>low&&d.acousticProfile.engine!.overrun.popIntensity===0&&d.acousticProfile.transmission.shiftEventStyle==='DCT_CRISP','load-dependent EA888 tone and non-sport DSG events');
  const interior=createAcousticMixState(),exterior=createAcousticMixState();
  for(let n=0;n<40;n++){telemetry.cockpit=true;evaluateVehicleAcoustics(interior,d.acousticProfile,telemetry,.04,true);telemetry.cockpit=false;evaluateVehicleAcoustics(exterior,d.acousticProfile,telemetry,.04,true);}
  assert(interior.cabinEngineLowpassHz<exterior.cabinEngineLowpassHz&&interior.exhaustPrimaryGain<exterior.exhaustPrimaryGain,'independent interior/exterior insulation');

  const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),texts:string[]=[];
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>{
    const cv={width:0,height:0,getContext:()=>ctx};
    const ctx=new Proxy<Record<string,unknown>>({}, {get(target,key:string){
      if(key in target)return target[key];if(key==='fillText')return(s:string)=>texts.push(s);
      if(key==='createLinearGradient'||key==='createRadialGradient')return()=>({addColorStop:()=>undefined});
      return(...args:unknown[])=>{if(args.some(v=>typeof v==='number'&&!Number.isFinite(v)))throw new Error('nonfinite display '+key);};
    },set(target,key:string,value){target[key]=value;return true;}});return cv;
  }}});
  const assets=new VehicleAssetRegistry();let a:VehicleVisual|undefined,b:VehicleVisual|undefined,lights:VehicleLighting|undefined;
  const shared=new SharedVehicleData({lanes:true,navigation:true,proximity:true,tpms:true});
  let meshes=0,vertices=0,screenRays=0;
  try{
    VehicleVisual.prepareAssets(v,assets);a=new VehicleVisual(v,assets);b=new VehicleVisual(v,assets);a.root.updateMatrixWorld(true);
    assert(!a.root.getObjectByName('Simplified cabin seats'),'dedicated complete cabin');
    for(const wheel of VEHICLE_WHEEL_IDS){const p=localWheelPositions(v.dimensions)[wheel];assert(a.wheelPivots[wheel].position.distanceTo(new T.Vector3(p.x,p.y-(v.staticBodyOffsetY??0),p.z))<1e-8,'physical wheel datum '+wheel);}
    a.root.traverse(o=>{if(!(o instanceof T.Mesh))return;meshes++;const p=o.geometry.getAttribute('position');vertices+=p.count;
      for(let n=0;n<p.count;n++)if(![p.getX(n),p.getY(n),p.getZ(n)].every(Number.isFinite))throw new Error('nonfinite mesh '+o.name);});
    assert(meshes<180&&vertices<150000,'bounded procedural resource count '+meshes+'/'+vertices);
    const body=a.getVisualBodyBounds(),size=body.getSize(new T.Vector3());
    const depthParts:{name:string;min:number;max:number}[]=[];
    a.exteriorRoot.traverse(o=>{if(o instanceof T.Mesh){const b=new T.Box3().setFromObject(o);depthParts.push({name:o.name,min:b.min.z,max:b.max.z});}});
    assert(size.x<=v.vehicleWidth+.03&&size.z<=v.vehicleLength+.08&&body.max.y<=v.dimensions.height+.006,
      'collision/body envelope '+size.toArray()+'/'+body.max.y+' '+JSON.stringify([depthParts.sort((a,b)=>a.min-b.min)[0],depthParts.sort((a,b)=>b.max-a.max)[0]]));
    const screens=['B9 independent digital instrument face','B9 15 inch floating center screen live display','B9 11.6 inch passenger screen live display'];
    const eye=new T.Vector3(...v.driverEyePosition),ray=new T.Raycaster();ray.layers.enableAll();
    for(const name of screens){
      const first=a.root.getObjectByName(name) as T.Mesh<T.PlaneGeometry,T.MeshPhysicalMaterial>,second=b.root.getObjectByName(name) as T.Mesh<T.PlaneGeometry,T.MeshPhysicalMaterial>;
      assert(!!first&&first.material!==second.material&&first.material.emissiveMap!==second.material.emissiveMap,'screen isolation '+name);
      const params=first.geometry.parameters;
      for(const x of [-.42,0,.42])for(const y of [-.4,0,.4]){
        const target=first.localToWorld(new T.Vector3(params.width*x,params.height*y,0));ray.set(eye,target.clone().sub(eye).normalize());ray.far=eye.distanceTo(target)-.002;
        const hits=ray.intersectObject(a.root,true);assert(hits.length===0,'clear screen sightline '+name+' '+x+'/'+y+' '+hits.map(h=>h.object.name).join(','));screenRays++;
      }
    }
    const rim=a.root.getObjectByName('B9 flat-bottom leather steering wheel')!;
    for(const angle of [0,Math.PI/2,Math.PI,-Math.PI/2]){
      a.setSteeringWheelAngle(angle);a.root.updateMatrixWorld(true);
      for(let n=0;n<16;n++){const theta=n/16*Math.PI*2,y=Math.sin(theta)*v.steeringWheelRadius;
        const target=rim.localToWorld(new T.Vector3(Math.cos(theta)*v.steeringWheelRadius,y<-.132?-.132+(y+.132)*.40:y,0));
        ray.set(eye,target.clone().sub(eye).normalize());ray.far=eye.distanceTo(target)-.022;
        const hits=ray.intersectObject(a.root,true).filter(h=>!a!.cockpitRoot.steeringWheelBase.getObjectById(h.object.id));
        assert(hits.length===0,'wheel has cabin clearance '+angle+'/'+n+' '+hits.map(h=>h.object.name).join(','));
      }
    }
    a.setSteeringWheelAngle(0);
    shared.publishTPMS(s.tpmsState);
    const t:InstrumentTelemetry={ignitionOn:true,engineRunning:true,speedKmh:88,rpm:2600,gear:'D5',driveMode:'NORMAL',fuelLevel:.6,
      sharedVehicle:shared,tpmsState:s.tpmsState,laneAssist:selection.state,ambientDaylight:.02,indicators:{headlights:true}};
    a.updateInstruments(t,1);
    assert(texts.includes('88')&&texts.includes('D5')&&texts.includes('副驾娱乐'),'three live displays');
    for(let n=0;n<3;n++)assert(a.cockpitRoot.cycleCenterDisplayPage(),'existing display cycle control');
    a.updateInstruments(t,1);assert(texts.includes('泊车感知'),'center page selection');
    a.updateInstruments({...t,gear:'R'},1);assert(texts.includes('倒车辅助'),'reverse page override');
    a.updateInstruments({...t,tpmsState:createTPMSState(true)},1);
    const face=a.root.getObjectByName(screens[1]!) as T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
    const other=b.root.getObjectByName(screens[1]!) as T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
    const otherLevel=other.material.emissiveIntensity;a.updateInstruments({...t,ignitionOn:false,engineRunning:false},1);
    assert(face.material.emissiveIntensity===0&&other.material.emissiveIntensity===otherLevel,'shutdown and mutable screen isolation');
    lights=new VehicleLighting(a);const lc=new VehicleLightingController();lc.setMainLightMode('high');
    const state=lc.update(0,{...neutral,hazard:true,brake:.5},{ignitionOn:true,actualGear:'R',steeringWheelAngle:0});lights.applyState(state,true);
    for(const key of ['head','position','tail','brake','reverse','left','right']){
      const lamps:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[]=[];a.exteriorRoot.traverse(o=>{if(o instanceof T.Mesh&&o.userData.lightingOutput===key)lamps.push(o);});
      assert(lamps.length>0&&lamps.every(l=>l.material.emissiveIntensity>0),'shared controller drives '+key);
    }
    const geo=(a.root.getObjectByName('B9 continuous body panels') as T.Mesh).geometry;
    assert(geo===(b.root.getObjectByName('B9 continuous body panels') as T.Mesh).geometry,'registry shares immutable geometry');
    let disposed=0;geo.addEventListener('dispose',()=>disposed++);lights.dispose();lights=undefined;a.dispose();a=undefined;
    assert(disposed===0,'instance destruction retains borrowed geometry');b.dispose();b=undefined;assets.dispose();assert(disposed===1,'registry releases geometry after instances');
  }finally{lights?.dispose();a?.dispose();b?.dispose();assets.dispose();shared.dispose();if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
  return {assertions,forwardSpeedKmh,automaticShifts:shifts,meshes,vertices,screenRays};
}
