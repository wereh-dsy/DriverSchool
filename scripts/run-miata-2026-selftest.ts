import { DrivingTestTrack } from '../src/world/DrivingTestTrack';
import { VehicleContactSystem } from '../src/vehicle/physics/VehicleContactSystem';
import { WiperController } from '../src/vehicle/control/WiperController';
import { WindshieldRain } from '../src/camera/WindshieldRain';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as T from 'three';
import { getVehicleDescriptor, createVehiclePhysicsConfig, VEHICLE_CATALOG } from '../src/vehicle/VehicleCatalog';
import { VehicleDynamics } from '../src/vehicle/physics/VehicleDynamics';
import { ManualSoftTop } from '../src/vehicle/control/ManualSoftTop';
import { VehicleAerodynamics } from '../src/vehicle/physics/VehicleAerodynamics';
import { LimitedSlipDifferential } from '../src/vehicle/physics/LimitedSlipDifferential';
import { VehicleVisual } from '../src/vehicle/visual/VehicleVisual';
import { VehicleAssetRegistry } from '../src/vehicle/visual/VehicleAssetRegistry';
import { createNeutralVehicleInputState } from '../src/input/VehicleInputState';
import { DEFAULT_KEYBOARD_BINDINGS } from '../src/input/KeyboardBindings';
import { createVehicleAcousticTelemetry } from '../src/audio/AcousticTelemetry';
import { createAcousticMixState, evaluateVehicleAcoustics } from '../src/audio/VehicleAcousticModel';
import { updateSoftTopAcoustics } from '../src/audio/Miata2026AudioProfile';
import { WeatherSystem } from '../src/world/environment/WeatherSystem';
import { renderTelemetry, RenderTelemetryView } from '../src/game/render/RenderTelemetry';
import { Miata2026Instruments, miataInstrumentReadings } from '../src/vehicle/visual/Miata2026Instruments';
import { Miata2026CenterDisplay } from '../src/vehicle/visual/Miata2026CenterDisplay';
import { miataClosedRoofPoint } from '../src/vehicle/visual/Miata2026Canopy';
import { TripComputer } from '../src/vehicle/control/TripComputer';

const id='mazda-mx5-club-softtop-2026', dt=1/120;
const c=createVehiclePhysicsConfig(id), d=getVehicleDescriptor(id), neutral=createNeutralVehicleInputState();
let assertions=0;
function check(ok:unknown,message:string):asserts ok { assertions++;if(!ok)throw Error('Miata: '+message); }
check(VEHICLE_CATALOG.filter(v=>v.id===id).length===1,'unique selectable stable ID');
check(Object.keys(c.transmission.gearRatios).length===6 && c.drivetrainType==='RWD','6MT RWD');
check(!c.engine.turbo && !c.aero.activeAero,'NA roadster without artificial active downforce');
check(Math.max(...c.engine.torqueCurve.map(p=>p.torque))===205,'205 Nm peak');
const peakPower=Math.max(...c.engine.torqueCurve.map(p=>p.torque*p.rpm*Math.PI/30));
check(Math.abs(peakPower-181*745.699872)<.01,'181 SAE hp peak at 7000');
check(Math.abs(new VehicleDynamics(c).effectiveVehicleMass-2366*.45359237)<1e-6,'2026 fueled curb mass');
check(c.frontWeightBias===.53 && c.suspension.kinematics?.front.topology==='DOUBLE_WISHBONE' && c.suspension.kinematics?.rear.topology==='MULTI_LINK','weight split/suspension');
check(d.capabilities.abs && d.capabilities.tcs && d.capabilities.esc,'ABS/TCS/ESC preserved');
const isolated=createVehiclePhysicsConfig(id);isolated.aero.manualSoftTop!.openDragDelta=9;
check(createVehiclePhysicsConfig(id).aero.manualSoftTop!.openDragDelta===.035,'detached soft top config');
check(Object.values(DEFAULT_KEYBOARD_BINDINGS).filter(k=>k==='Semicolon').length===1,'dedicated nonconflicting binding');

const top=new ManualSoftTop(c.aero.manualSoftTop!);
check(top.toggle(5,0)==='speed' && top.latched,'moving interlock');
check(top.toggle(0,.8)==='rain' && top.latched,'heavy rain opening interlock');
check(top.toggle(0,0)==='accepted','manual unlock');
for(let i=0;i<180;i++)top.update(dt,0);
const halfway=top.fraction;top.update(1,2);check(top.fraction===halfway && top.paused,'pause if vehicle starts moving');
top.toggle(0,1);for(let i=0;i<700;i++)top.update(dt,0);check(top.latched,'rain never blocks emergency closing');
for(let n=0;n<30;n++){
  top.toggle(0,0);for(let i=0;i<700;i++)top.update(dt,0);
  check(top.fraction===1,'complete open');top.toggle(0,1);for(let i=0;i<700;i++)top.update(dt,0);
  check(top.latched,'repeat close/latch');
}
const aero=new VehicleAerodynamics(c.aero);aero.update(dt,100/3.6);const closedDrag=-aero.dragForce;
aero.softTop!.toggle(0,0);for(let i=0;i<700;i++)aero.update(dt,0);
aero.update(dt,100/3.6);const openDrag=-aero.dragForce;
check(openDrag>closedDrag && openDrag/closedDrag<1.15,'modest physical drag increase');
const diff=new LimitedSlipDifferential('rear',c.rearDiff as Extract<NonNullable<typeof c.rearDiff>,{type:'lsd'}>);
diff.updateSpeeds(50,30);for(let i=0;i<120;i++)diff.distributeTorque(600,dt);
const lsd=diff.getSnapshot();check(lsd.leftTorque<lsd.rightTorque && Math.abs(lsd.leftTorque+lsd.rightTorque-600)<1e-8,'dissipative LSD conserves axle torque');

const cold=new VehicleDynamics(createVehiclePhysicsConfig(id),{engineRunning:false,gear:'N'});
check(cold.requestEngineStart(),'cold start accepted');for(let i=0;i<600;i++)cold.stepFixed(dt,neutral);
check(cold.getSnapshot().engineRunning && Math.abs(cold.getSnapshot().rpm-800)<180,'starter flare settles');
const manual=new VehicleDynamics(createVehiclePhysicsConfig(id),{gear:1,clutchEngagement:1,controlMode:'manual-clutch'});
let s=manual.stepFixed(dt,{...neutral,controlMode:'manual-clutch',directGear:2});
check(s.shiftRejected && s.gear===1,'clutch required for manual shift');
for(let i=0;i<120;i++)s=manual.stepFixed(dt,{...neutral,controlMode:'manual-clutch',clutchPedal:1});
for(let gear=2;gear<=6;gear++){
  manual.stepFixed(dt,{...neutral,controlMode:'manual-clutch',clutchPedal:1,directGear:gear as 2});
  for(let i=0;i<60;i++)s=manual.stepFixed(dt,{...neutral,controlMode:'manual-clutch',clutchPedal:1});
  check(s.gear===gear && Math.abs(s.forces.clutchTorque)<.1,'six manual ratios and torque interruption');
}
const geared=new VehicleDynamics(createVehiclePhysicsConfig(id),{speed:22,gear:3,clutchEngagement:1,engineRPM:4100});
const coast=new VehicleDynamics(createVehiclePhysicsConfig(id),{speed:22,gear:'N'});
for(let i=0;i<360;i++){geared.stepFixed(dt,neutral);coast.stepFixed(dt,neutral);}
check(geared.speed<coast.speed,'physical engine braking');

function acceleration(open:boolean){
  const car=new VehicleDynamics(createVehiclePhysicsConfig(id));
  if(open){car.aerodynamics.softTop!.toggle(0,0);for(let i=0;i<700;i++)car.stepFixed(dt,neutral);}
  car.requestGear(1);let state=car.getSnapshot(),t100:number|null=null,previous=0,shiftCount=0,maxYaw=0;
  for(let n=0;n<2400;n++){
    if(!state.transmission.shiftInProgress && state.rpm>7150 && typeof state.gear==='number' && state.gear<6){car.requestGear((state.gear+1) as 2);shiftCount++;}
    state=car.stepFixed(dt,{...neutral,throttle:1});
    check(Number.isFinite(state.speed) && !state.recoveredFromInvalidState,'finite launch/shift');
    if(t100===null && state.speedKmh>=100)t100=(n+(100-previous)/(state.speedKmh-previous))*dt;
    previous=state.speedKmh;maxYaw=Math.max(maxYaw,Math.abs(state.yaw));
  }
  check(t100!==null && shiftCount>=2 && state.differential.axle==='rear','rear axle acceleration and MT shifts');
  check(maxYaw<.01,'straight line stability');
  return {zeroTo100Seconds:t100,speedAt20SecondsKmh:state.speedKmh,shiftCount};
}
const closedPerformance=acceleration(false),openPerformance=acceleration(true);
const wetCar=new VehicleDynamics(createVehiclePhysicsConfig(id),{gear:1});
let tcsSeen=false,absSeen=false;
for(let i=0;i<960;i++){
  const state=wetCar.stepFixed(dt,{...neutral,throttle:1},{surfaceGripMultiplier:.25});
  tcsSeen ||= state.driverAssists.tcsActive;
}
const brakingCar=new VehicleDynamics(createVehiclePhysicsConfig(id),{speed:25,gear:'N'});
for(let i=0;i<900;i++){
  const state=brakingCar.stepFixed(dt,{...neutral,brake:1},{surfaceGripMultiplier:.4});
  absSeen ||= state.driverAssists.absActive;
}
check(tcsSeen && absSeen,'wet surface TCS and ABS actually intervene');
const endurance=new VehicleDynamics(createVehiclePhysicsConfig(id));
for(let i=0;i<120*120;i++){
  const state=endurance.stepFixed(dt,neutral);
  check(!state.recoveredFromInvalidState && Number.isFinite(state.rpm),'two simulation minutes stable idle');
}
check(Math.abs(endurance.getSnapshot().rpm-800)<180,'long idle remains stable');
const dynamicsCases=[];
for(const speed of [8,20,36]){
  const car=new VehicleDynamics(createVehiclePhysicsConfig(id),{speed,gear:'N'});let yaw=0,roll=0;
  for(let i=0;i<960;i++){
    const state=car.stepFixed(dt,{...neutral,steering:Math.sin(i*dt*2.3)*(speed>30?.08:.18)});
    check(Number.isFinite(state.yaw) && !state.recoveredFromInvalidState,'finite slalom/lane change');
    yaw=Math.max(yaw,Math.abs(state.yawRate));roll=Math.max(roll,Math.abs(state.chassis.roll));
  }dynamicsCases.push({initialSpeedKmh:speed*3.6,maxYawRate:yaw,maxRollRadians:roll});
}
const cabin={windowPosition:0,doorOpenAmount:0,openness:0,isolation:0,windScale:1,roadScale:1,engineScale:1,ambienceScale:1,lowpassHz:0};
const audio=createVehicleAcousticTelemetry(),mix=createAcousticMixState();
audio.hasCombustion=true;audio.engineRunning=true;audio.rpm=6500;audio.throttle=.8;audio.engineLoad=.8;audio.cockpit=true;audio.vehicleSpeed=30;
updateSoftTopAcoustics(cabin,0,30,.4,0,1);audio.cabinAcoustics=cabin;
evaluateVehicleAcoustics(mix,d.acousticProfile,audio,dt,true);const closedAudio={wind:mix.windGain,filter:mix.cabinEngineLowpassHz};
updateSoftTopAcoustics(cabin,1,30,.4,0,1);evaluateVehicleAcoustics(mix,d.acousticProfile,audio,dt,true);
check(mix.cabinEngineLowpassHz>closedAudio.filter,'open engine sound less filtered');
check(cabin.windScale>2 && cabin.isolation===0,'open wind/rain exposure');
const weather=new WeatherSystem();weather.setWeather('HEAVY_RAIN',0);weather.update(dt);
check(weather.rainIntensity>.7,'live weather rain feeds roof policy');

// Canvas calls are verified here without installing a DOM library; real GPU captures use the browser preview runner.
const drawnText:string[]=[];
Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>{
  const ctx=new Proxy<Record<string,unknown>>({}, { get(target,key:string){
    if(key in target)return target[key];
    if(key==='measureText')return ()=>({width:50});
    if(key==='fillText')return (s:string)=>drawnText.push(s);
    if(key==='createLinearGradient'||key==='createRadialGradient')return ()=>({addColorStop:()=>undefined});
    return (...args:unknown[])=>{if(args.some(v=>typeof v==='number'&&!Number.isFinite(v)))throw Error('Nonfinite canvas '+key);};
  },set(target,key:string,value){target[key]=value;return true;}});
  return {width:0,height:0,getContext:()=>ctx};
}}});
const ground=new DrivingTestTrack();
const contactCar=new VehicleDynamics(createVehiclePhysicsConfig(id),{x:ground.spawnPose.position.x,z:ground.spawnPose.position.z,yaw:ground.spawnPose.yawRadians});
const contact=new VehicleContactSystem(ground,d.visualConfig.collisionDimensions);
contact.step(dt,neutral,contactCar);
const activeDimensions=(contact as unknown as {collisionDimensions:{height:number}}).collisionDimensions;
check(activeDimensions.height===1.235,'closed collision envelope');
contactCar.aerodynamics.softTop!.fraction=1;contactCar.aerodynamics.softTop!.targetOpen=true;
contact.step(dt,neutral,contactCar);check(Math.abs(activeDimensions.height-1.11)<1e-6,'open contact envelope follows physical state');
check(d.visualConfig.collisionDimensions.height===1.235,'contact adapter never mutates shared visual dimensions');ground.dispose();
const assets=new VehicleAssetRegistry();VehicleVisual.prepareAssets(d.visualConfig,assets);
const visual=new VehicleVisual(d.visualConfig,assets),other=new VehicleVisual(d.visualConfig,assets);
// Closed spans meet at identical datums and share longitudinal tangents.
for(let panel=0;panel<2;panel++)for(const q of [-1,0,1]){
  const a=miataClosedRoofPoint(panel,q,1),b=miataClosedRoofPoint(panel+1,q,0);
  check(a.distanceTo(b)<1e-8,'closed roof has no gap at folding bows');
  const da=a.clone().sub(miataClosedRoofPoint(panel,q,.9999));
  const db=miataClosedRoofPoint(panel+1,q,.0001).sub(b);
  check(Math.abs(da.y/-da.z-db.y/-db.z)<.002,'continuous roof profile slope');
}
const surround=visual.root.getObjectByName('ND tapered continuous windshield surround') as T.Mesh;
check(surround?.geometry.getAttribute('position').count===328,'one moderately tessellated continuous windshield surround');
check(visual.root.getObjectsByProperty('name','ND interior A pillar trim').length===0,'obsolete separate pillar rods removed');
const unknown=miataInstrumentReadings({rpm:0,speedKmh:0,gear:'N'});
check(unknown.fuel===null&&unknown.temperatureC===null&&unknown.range==='--- mi'&&unknown.outside==='-- °F','unavailable readings stay blank');
const tripComputer=new TripComputer();tripComputer.update(3600,10,.8);
const measured={rpm:4350,speedKmh:96,gear:3,ignitionOn:true,fuelLevel:.08,fuelRangeKm:100,
  coolantTemperatureC:90,outsideTemperatureC:20,trip:tripComputer.getSnapshot(),
  indicators:{parkingBrake:true,absWarning:true,highBeam:true,tcsOff:true,escOff:true}};
const readings=miataInstrumentReadings(measured);
check(readings.range==='62 mi'&&readings.outside==='68 °F'&&readings.odometer==='22 mi'&&readings.tripA==='22.4 mi','US readings convert shared SI telemetry');
const face=visual.root.getObjectByName('ND three pod center tachometer') as Miata2026Instruments;
drawnText.length=0;face.update(measured,1);
for(const label of ['mph','km/h','BRAKE','ABS','HIGH','TCS OFF','ESC OFF','3','62 mi'])check(drawnText.includes(label),'visible instrument status '+label);
const faceMaterial=(face.getObjectByName('ND independent analogue instrument face') as T.Mesh).material as T.MeshBasicMaterial;
const dayBrightness=faceMaterial.color.r;face.update({...measured,ambientDaylight:0},1);
check(faceMaterial.color.r<dayBrightness,'night instrument lighting dims without an additional render pass');
drawnText.length=0;face.update({...measured,ignitionOn:false,engineRunning:false},1);
check(!drawnText.includes('BRAKE')&&!drawnText.includes('62 mi')&&drawnText.includes('mph'),'ignition off retains printed markings and turns illuminated data off');
const centerDisplay=new Miata2026CenterDisplay();
drawnText.length=0;centerDisplay.update(measured,1);check(drawnText.includes('62 mi'),'center borrows existing fuel range');
centerDisplay.cyclePage();drawnText.length=0;centerDisplay.update(measured,1);
check(drawnText.includes('36.0 km')&&drawnText.includes('TRIP B'),'center trip page uses TripComputer');
centerDisplay.cyclePage();drawnText.length=0;centerDisplay.update(measured,1);
check(drawnText.includes('PRESSURE DATA UNAVAILABLE'),'center never invents unsupported tyre values');
centerDisplay.texture.dispose();centerDisplay.material.dispose();
visual.root.updateMatrixWorld(true);
// Regression checks for exposed interior intersections, rather than generic AABB
// overlap (mounting joints are intentionally embedded behind their visible skins).
const firstVisible=(origin:T.Vector3,direction:T.Vector3,root:T.Object3D=visual.root)=>{
  const r=new T.Raycaster(origin,direction);r.layers.enableAll();
  // Line picking has a one-metre default threshold, so weather streaks are not
  // a measurement of surface occlusion. Check triangle meshes only.
  return r.intersectObject(root,true).find(h=>h.object instanceof T.Mesh&&h.object.visible);
};
for(const vent of visual.root.getObjectsByProperty('name','ND round air vent'))for(let n=0;n<16;n++){
  const a=n/16*Math.PI*2,p=vent.localToWorld(new T.Vector3(Math.cos(a)*.042,Math.sin(a)*.042,.15));
  const hit=firstVisible(p,new T.Vector3(0,0,-1));
  check(hit?.object===vent,`entire vent bezel stays in front of dashboard and door trim: x=${vent.position.x} sample=${n} hit=${hit?.object.name}`);
}
for(const bezel of visual.root.getObjectsByProperty('name','ND satin instrument bezel')){
  const radius=(bezel as T.Mesh<T.TorusGeometry>).geometry.parameters.radius;
  for(let n=0;n<16;n++){
    const a=n/16*Math.PI*2,p=bezel.localToWorld(new T.Vector3(Math.cos(a)*radius,Math.sin(a)*radius,0));
    const direction=new T.Vector3(0,0,-1).transformDirection(bezel.matrixWorld);
    const hit=firstVisible(p.addScaledVector(direction,-.12),direction);
    check(hit?.object===bezel,`dashboard recess does not cut through instrument bezels: x=${bezel.position.x} sample=${n} hit=${hit?.object.name}`);
  }
}
for(const x of [-.55,-.35,.35,.55])check(firstVisible(new T.Vector3(x,.25,-.629),new T.Vector3(0,-1,0))?.object.name==='ND cabin floor','footwell seam cannot leak through to the ground');
let minimumRoofClearance=Infinity;
for(const o of [...visual.root.getObjectsByProperty('name','ND fixed rollover hoop'),visual.root.getObjectByName('ND wind blocker')!]){
  const mesh=o as T.Mesh,p=mesh.geometry.getAttribute('position');
  for(let n=0;n<p.count;n++){
    const point=mesh.localToWorld(new T.Vector3().fromBufferAttribute(p,n));if(point.y<.78)continue;
    const hit=firstVisible(point,new T.Vector3(0,1,0),visual.softTop!.root);
    check(hit&&hit.distance>.002,'rollover structure and wind blocker stay below closed roof/rear glass');
    minimumRoofClearance=Math.min(minimumRoofClearance,hit.distance);
  }
}
check(visual.root.getObjectsByProperty('name','ND fixed rollover hoop').every(o=>new T.Box3().setFromObject(o).max.y<=1.11),'rollover structure fits open physical collision height');
for(const name of ['ND sculpted continuous seat back','ND shaped seat cushion'])for(const o of visual.root.getObjectsByProperty('name',name)){
  const mesh=o as T.Mesh,index=mesh.geometry.index!,groups=mesh.geometry.groups;
  check(Array.isArray(mesh.material)&&groups.length===2,'seat trim is one skin with two material regions');
  const a=new Set<number>(),b=new Set<number>();
  for(let g=0;g<2;g++)for(let n=groups[g]!.start;n<groups[g]!.start+groups[g]!.count;n++)(g?b:a).add(index.getX(n));
  check([...a].some(v=>b.has(v)),'cloth/leather boundaries share actual vertices');
  const faces=new Set<string>();for(let n=0;n<index.count;n+=3){
    const face=[index.getX(n),index.getX(n+1),index.getX(n+2)].sort((a,b)=>a-b).join(',');
    check(!faces.has(face),'no duplicated seat faces');faces.add(face);
  }
}
check(visual.root.getObjectsByProperty('name','ND cloth cushion insert').length===0&&visual.root.getObjectsByProperty('name','ND shaped cloth backrest insert').length===0,'old intersecting cloth overlays removed');
const gaiter=visual.root.getObjectByName('ND leather shifter gaiter')!;
const bootBounds=new T.Box3().setFromObject(gaiter),hinge=visual.root.getObjectByName('ND handbrake hinge')!;
visual.updateInstruments({...measured,handbrake:0},1);visual.root.updateMatrixWorld(true);
const brakeRest=hinge.localToWorld(new T.Vector3(0,.035,-.205));
visual.updateInstruments({...measured,handbrake:1},1);visual.root.updateMatrixWorld(true);
check(hinge.localToWorld(new T.Vector3(0,.035,-.205)).y>brakeRest.y+.04,'handbrake rotates around its mounting hinge without resetting shaft alignment');
for(const gear of [1,2,3,4,5,6,'R','N'] as const){
  visual.updateInstruments({...measured,gear},1);visual.root.updateMatrixWorld(true);
  check(new T.Box3().setFromObject(gaiter).equals(bootBounds),'shifter gaiter stays seated while the lever moves');
  const knob=new T.Box3().setFromObject(visual.root.getObjectByName('ND six speed shift knob')!);
  check(!knob.intersectsBox(new T.Box3().setFromObject(hinge)),'gear knob clears handbrake through every gate');
}
for(const patch of visual.root.getObjectsByProperty('name','Cabin rain on driver seat').concat(visual.root.getObjectsByProperty('name','Cabin rain on passenger seat'))){
  const p=(patch as T.Mesh).geometry.getAttribute('position');
  const seat=visual.root.getObjectsByProperty('name','ND shaped seat cushion').find(o=>Math.sign((o as T.Mesh).geometry.getAttribute('position').getX(0))===Math.sign(p.getX(0))) as T.Mesh;
  const base=seat.geometry.getAttribute('position');check(base.count===p.count,'wet sheen follows cushion topology');
  for(let n=0;n<p.count;n++)check(Math.abs(p.getY(n)-base.getY(n)-.0008)<1e-7&&p.getX(n)===base.getX(n)&&p.getZ(n)===base.getZ(n),'wet sheen cannot float or cut through the cushion');
}
const contourBounds=new T.Box3();
visual.exteriorRoot.traverse(o=>{
  if(!(o instanceof T.Mesh)||!o.userData.miataContour)return;
  const p=o.geometry.getAttribute('position'),uv=o.geometry.getAttribute('uv');
  for(let i=0;i<p.count;i++)check(Number.isFinite(p.getX(i)+p.getY(i)+p.getZ(i)),'finite exterior contour');
  check(uv?.count===p.count,'complete exterior UVs');contourBounds.union(new T.Box3().setFromObject(o));
});
check(contourBounds.min.z>=-c.length/2-1e-5 && contourBounds.max.z<=c.length/2+1e-5 &&
  Math.max(Math.abs(contourBounds.min.x),Math.abs(contourBounds.max.x))<=c.width/2+1e-5,'painted contour within shared physical dimensions');
const ray=new T.Raycaster(new T.Vector3(0,.4,-4),new T.Vector3(0,0,1));ray.layers.enableAll();
check(ray.intersectObject(visual.exteriorRoot,true)[0]?.object.name==='ND recessed textured honeycomb grille','grille detail lies in front of curved nose');
const findAtlas=(v:VehicleVisual)=>{
  let texture:T.Texture|undefined;v.exteriorRoot.traverse(o=>{
    if(o instanceof T.Mesh)for(const m of Array.isArray(o.material)?o.material:[o.material]){
      const map=(m as T.MeshStandardMaterial).map;if(map?.name==='ND static grille optics and badging atlas')texture=map;
    }
  });return texture;
};
const detailAtlas=findAtlas(visual);check(detailAtlas && detailAtlas===findAtlas(other),'one immutable detail atlas shared by cached instances');
let atlasDisposals=0;detailAtlas.addEventListener('dispose',()=>atlasDisposals++);
const glassRain=new WindshieldRain(visual),wipers=new WiperController();wipers.setMode('LOW');
for(let i=0;i<120;i++){wipers.update(1/60,.8);glassRain.update(1/60,.8,wipers,20);}
check(wipers.sweeping && glassRain.root.children.length>0,'bonded windshield rain/wipers remain active');
glassRain.dispose();
check(visual.softTop && visual.root.getObjectsByProperty('name','ND fixed rollover hoop').length===2,'roof plus two rollover hoops');
const geometryIds=new Set<string>();let meshCount=0;
visual.root.traverse(o=>{if(o instanceof T.Mesh){geometryIds.add(o.geometry.uuid);meshCount++;}});
let triangleCount=0;visual.root.traverse(o=>{if(o instanceof T.Mesh)triangleCount+=(o.geometry.index?.count??o.geometry.getAttribute('position').count)/3;});
check(triangleCount<100000,'moderate whole vehicle geometry budget');
check(visual.cockpitRoot.cycleCenterDisplayPage(),'existing center display command reaches Miata pages');
const roofMaterials:T.Material[]=[];visual.softTop.root.traverse(o=>{if(o instanceof T.Mesh)roofMaterials.push(...(Array.isArray(o.material)?o.material:[o.material]));});
let releases=0;for(const material of new Set(roofMaterials))material.addEventListener('dispose',()=>releases++);
for(let n=0;n<1200;n++){
  visual.softTop.setFraction((Math.sin(n*.03)+1)/2);visual.root.updateMatrixWorld(true);
}
let after=0;visual.root.traverse(o=>{if(o instanceof T.Mesh){check(geometryIds.has(o.geometry.uuid),'roof reuses geometry');after++;}});
check(after===meshCount,'roof reuses meshes');
visual.softTop.setFraction(1);visual.root.updateMatrixWorld(true);
const roofBounds=new T.Box3().setFromObject(visual.softTop.root);
check(roofBounds.max.y<.95 && roofBounds.min.z>.79,'fully stowed behind seats below roll structure');
const wellFloor=new T.Box3().setFromObject(visual.root.getObjectByName('Soft top storage well')!);
const wellRear=new T.Box3().setFromObject(visual.root.getObjectByName('ND soft top well rear wall')!);
const wellSides=visual.root.getObjectsByProperty('name','ND soft top well side wall').map(o=>new T.Box3().setFromObject(o));
check(roofBounds.min.y>wellFloor.max.y+.002&&roofBounds.max.z<wellRear.min.z-.002&&
  wellSides.every(b=>b.getCenter(new T.Vector3()).x>0?roofBounds.max.x<b.min.x-.002:roofBounds.min.x>b.max.x+.002),'stowed roof clears actual well floor and walls');
const packet=renderTelemetry({speedKmh:10,rpm:1000,gear:1,fuelRangeKm:123,softTop:{fraction:.5,rain:.8,wind:.4,windYaw:0}}) as Record<string,unknown>;
const view=new RenderTelemetryView();const hydrated=view.hydrate(packet);
check(hydrated.softTop?.fraction===.5&&hydrated.fuelRangeKm===123,'Runtime V2 roof and fuel range telemetry bridge');view.dispose();
visual.dispose();visual.dispose();check(releases===new Set(roofMaterials).size,'instance roof materials disposed once');
check(other.softTop!.root.parent!==null,'other vehicle instance survives disposal');other.dispose();check(atlasDisposals===0,'instance disposal retains shared atlas');assets.dispose();check(atlasDisposals===1,'registry disposes detail atlas exactly once');
check(new VehicleDynamics(createVehiclePhysicsConfig('family-sedan')).aerodynamics.softTop===undefined,'legacy vehicle no roof system');
const result={assertions,peakPowerW:peakPower,curbMassKg:2366*.45359237,closedDragAt100N:closedDrag,openDragAt100N:openDrag,
  closedPerformance,openPerformance,tcsSeen,absSeen,enduranceSimulationSeconds:120,dynamicsCases,meshCount,triangleCount,minimumRoofClearance,uniqueGeometries:geometryIds.size,roofStorageBounds:{min:roofBounds.min.toArray(),max:roofBounds.max.toArray()},
  scope:'Dedicated Miata checks only; no full core/platform suite. Subjective handling/audio and visual fidelity require human acceptance.'};
mkdirSync('artifacts/miata-2026',{recursive:true});writeFileSync('artifacts/miata-2026/selftest.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
