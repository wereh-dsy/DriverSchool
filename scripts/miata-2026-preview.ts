import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getVehicleDescriptor } from '../src/vehicle/VehicleCatalog';
import { VehicleVisual } from '../src/vehicle/visual/VehicleVisual';
import { VehicleLighting } from '../src/vehicle/visual/VehicleLighting';
import { VehicleLightingController } from '../src/vehicle/control/VehicleLightingController';
import { ManualSoftTop } from '../src/vehicle/control/ManualSoftTop';
import { EngineAudio } from '../src/audio/EngineAudio';
import { createVehicleAcousticTelemetry } from '../src/audio/AcousticTelemetry';
import { updateSoftTopAcoustics } from '../src/audio/Miata2026AudioProfile';
import { TripComputer } from '../src/vehicle/control/TripComputer';
import { createTPMSState } from '../src/vehicle/TPMSState';
import type { InstrumentTelemetry } from '../src/vehicle/visual/InstrumentCluster';

const d=getVehicleDescriptor('mazda-mx5-club-softtop-2026');
const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
renderer.setSize(1200,760);renderer.setPixelRatio(1);renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
document.body.append(renderer.domElement);
const scene=new T.Scene();scene.background=new T.Color(0xb6c1cd);
const env=new RoomEnvironment(),pmrem=new T.PMREMGenerator(renderer),map=pmrem.fromScene(env,.04);scene.environment=map.texture;env.dispose();pmrem.dispose();
const hemi=new T.HemisphereLight(0xf0f4ff,0x4c515a,2);scene.add(hemi);
const sun=new T.DirectionalLight(0xffffff,3.2);sun.position.set(-4,7,-4);scene.add(sun);
const fill=new T.DirectionalLight(0xd2e4ff,1.5);fill.position.set(4,3,4);scene.add(fill);
const floor=new T.Mesh(new T.PlaneGeometry(200,200),new T.MeshStandardMaterial({color:0x818c98,roughness:.8}));floor.rotation.x=-Math.PI/2;scene.add(floor);
const visual=new VehicleVisual(d.visualConfig);scene.add(visual.root);
const lighting=new VehicleLighting(visual),controller=new VehicleLightingController();controller.setMainLightMode('low');
const roof=new ManualSoftTop(d.physicsConfig.aero.manualSoftTop!);
const camera=new T.PerspectiveCamera(34,1200/760,.02,150);camera.layers.enableAll();
const views=['front','rear','side','cockpit','overhead','instruments','center'] as const;
let view:typeof views[number]='front',rain=0,elapsed=0,freeze=false,instrumentCase='idle';
interface InspectionPose {eye:[number,number,number];target:[number,number,number];fov?:number;
  roof?:number;gear?:number|'R'|'N';steering?:number;handbrake?:number;clutch?:number;brake?:number;rain?:number;}
let inspection:InspectionPose|undefined;
// Explicit screenshot fixtures, never installed in the driving runtime.
const tripFixture=new TripComputer();tripFixture.update(720,18,.78);
const tpmsFixture=createTPMSState(true);
for(const tyre of [tpmsFixture.frontLeft,tpmsFixture.frontRight,tpmsFixture.rearLeft,tpmsFixture.rearRight]){
  tyre.valid=true;tyre.pressureKPa=205;tyre.pressureState='NORMAL';
}
const audio=new EngineAudio(),telemetry=createVehicleAcousticTelemetry();
const cabin={windowPosition:0,doorOpenAmount:0,openness:0,isolation:.48,windScale:1,roadScale:1,engineScale:1,ambienceScale:1,lowpassHz:3200};
audio.configure(d.audioProfile,d.acousticProfile);
function render(dt:number){
  elapsed+=dt;if(!freeze)roof.update(dt,0);
  const night=instrumentCase==='night';scene.background=new T.Color(night?0x10151f:0xb6c1cd);
  scene.environmentIntensity=night?.12:1;hemi.intensity=night?.1:2;sun.intensity=night?.05:3.2;fill.intensity=night?.05:1.5;
  const sample:InstrumentTelemetry={speedKmh:instrumentCase==='idle'?0:96,rpm:instrumentCase==='idle'?800:4350,gear:instrumentCase==='idle'?'N':3,
    ignitionOn:instrumentCase!=='off',engineRunning:instrumentCase!=='off',fuelLevel:instrumentCase==='warning'?.07:.75,
    fuelRangeKm:instrumentCase==='warning'?35:370,coolantTemperatureC:90,trip:tripFixture.getSnapshot(),tpmsState:tpmsFixture,
    indicators:{headlights:instrumentCase==='night',highBeam:instrumentCase==='warning',leftTurn:instrumentCase==='warning',
      parkingBrake:instrumentCase==='warning',absWarning:instrumentCase==='warning',tcsOff:instrumentCase==='warning',
      escOff:instrumentCase==='warning',cruise:instrumentCase==='day'},cruiseTargetSpeedKmh:96,
    handbrake:inspection?.handbrake??0,clutchEngagement:inspection?.clutch??1,brake:inspection?.brake??0,
    softTop:{fraction:roof.fraction,rain,wind:.4,windYaw:0}};
  if(inspection?.gear!==undefined)(sample as {gear:InstrumentTelemetry['gear']}).gear=inspection.gear;
  visual.updateInstruments(sample,freeze?1:dt);
  visual.cockpitRoot.updateSteering(inspection?.steering??0);
  if(freeze)visual.softTop!.setFraction(roof.fraction);
  if(view==='front'){camera.fov=34;camera.position.set(-4.4,2.35,-5.8);camera.lookAt(0,.62,0);}
  if(view==='rear'){camera.fov=34;camera.position.set(-4.4,2.4,5.8);camera.lookAt(0,.66,0);}
  if(view==='side'){camera.fov=31;camera.position.set(-6.7,1.75,.1);camera.lookAt(0,.63,0);}
  if(view==='overhead'){camera.fov=38;camera.position.set(-2.4,4.5,2.8);camera.lookAt(0,.62,.15);}
  if(view==='cockpit'){camera.fov=72;camera.position.fromArray(d.visualConfig.driverEyePosition);camera.lookAt(-.27,.86,-3);}
  if(view==='instruments'){camera.fov=38;camera.position.fromArray(d.visualConfig.driverEyePosition);camera.lookAt(-.35,.829,-.425);}
  if(view==='center'){camera.fov=30;camera.position.set(.19,.95,.31);camera.lookAt(.19,.80,-.48);}
  if(inspection){camera.fov=inspection.fov??60;camera.position.set(...inspection.eye);camera.lookAt(...inspection.target);}
  camera.updateProjectionMatrix();lighting.applyState(controller.state,true,dt);
  renderer.render(scene,camera);
  document.querySelector('#caption')!.textContent=`${view} · 软顶 ${Math.round(roof.fraction*100)}% · ${roof.latched?'前端锁止':roof.fraction===1?'座后收纳':'手动折叠中'}`;
}
document.querySelector('#roof')!.addEventListener('click',()=>{freeze=false;roof.toggle(0,0);});
document.querySelector('#view')!.addEventListener('click',()=>{view=views[(views.indexOf(view)+1)%views.length]!;});
document.querySelector('#rain')!.addEventListener('click',()=>{rain=rain?0:.85;});
let last=performance.now();function frame(now:number){const dt=Math.min(.05,(now-last)/1000);last=now;render(dt);requestAnimationFrame(frame);}requestAnimationFrame(frame);
Object.assign(window,{
  captureMiata:(name:string,fraction:number,rainIntensity=0,scenario='idle')=>{
    inspection=undefined;
    rain=rainIntensity;instrumentCase=scenario;
    freeze=true;roof.fraction=fraction;view=name as typeof view;render(1/60);
    return {png:renderer.domElement.toDataURL('image/png'),calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures};
  },
  inspectMiata:(pose:InspectionPose)=>{
    inspection=pose;instrumentCase='day';rain=pose.rain??0;freeze=true;roof.fraction=pose.roof??0;view='cockpit';render(1);
    return {png:renderer.domElement.toDataURL('image/png'),calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,
      geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures};
  },
  cycleMiataDisplay:()=>visual.cockpitRoot.cycleCenterDisplayPage(),
  inspectMiataRay:(x:number,y:number)=>{
    const ray=new T.Raycaster();ray.layers.enableAll();ray.setFromCamera(new T.Vector2(x/600-1,1-y/380),camera);
    return ray.intersectObject(visual.root,true).filter(h=>h.object.visible).slice(0,8).map(h=>({name:h.object.name,
      point:h.point.toArray(),materialIndex:h.face?.materialIndex,distance:h.distance}));
  },
  recordMiata:async()=>{
    freeze=true;view='rear';roof.fraction=0;roof.targetOpen=true;
    const chunks:BlobPart[]=[],stream=renderer.domElement.captureStream(0);
    const track=stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp9',videoBitsPerSecond:2_500_000});
    recorder.ondataavailable=e=>chunks.push(e.data);recorder.start();
    // Explicit frame requests also work when the owned test window is occluded.
    for(let i=0;i<248;i++){
      if(i===124)roof.targetOpen=false;
      roof.update(.05,0);render(.05);track.requestFrame();
      await new Promise(r=>setTimeout(r,50));
    }
    const done=new Promise<string>(resolve=>{recorder.onstop=()=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.readAsDataURL(new Blob(chunks,{type:'video/webm'}));};});
    recorder.stop();for(const track of stream.getTracks())track.stop();return done;
  },
  audioMiata:async()=>{
    await audio.start();telemetry.hasCombustion=true;telemetry.engineRunning=true;telemetry.ignitionPhase='RUNNING';telemetry.vehicleOperational=true;telemetry.driveAvailable=true;
    telemetry.cockpit=true;telemetry.rpm=6500;telemetry.throttle=.8;telemetry.engineLoad=.8;telemetry.vehicleSpeed=30;
    for(let n=0;n<60;n++){
      updateSoftTopAcoustics(cabin,n/59,30,.4,0,n*.04);telemetry.cabinAcoustics=cabin;
      audio.updateAcoustic(telemetry,.04);audio.updateWeather(.04,.7,.4,0,true,30,cabin);
    }
    const state=(audio as unknown as {context:AudioContext}).context.state;audio.dispose();return {state,updates:60};
  },
  disposeMiata:()=>{lighting.dispose();visual.dispose();map.dispose();renderer.render(scene,camera);renderer.dispose();return true;}
});
