import * as T from 'three';
import { createVehiclePhysicsConfig, getVehicleDescriptor, getNextVehicleId, isVehicleId } from '../../src/vehicle/VehicleCatalog';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../../src/vehicle/VehicleDimensions';
import { validateVehiclePlatformConfig } from '../../src/vehicle/config/validateVehiclePlatformConfig';
import { VehicleDynamics } from '../../src/vehicle/physics/VehicleDynamics';
import { VehicleVisual } from '../../src/vehicle/visual/VehicleVisual';
import { VehicleAssetRegistry } from '../../src/vehicle/visual/VehicleAssetRegistry';
import { VehicleLighting } from '../../src/vehicle/visual/VehicleLighting';
import { VehicleLightingController } from '../../src/vehicle/control/VehicleLightingController';
import { createNeutralVehicleInputState } from '../../src/input/VehicleInputState';
import { createDefaultDynamicsProfile, resolveADASVehicleDynamicsProfile } from '../../src/vehicle/adas/ADASVehicleDynamics';
import { createLaneObservation } from '../../src/vehicle/../world/navigation/LaneObservation';
import { LateralAssistController } from '../../src/vehicle/control/LateralAssistController';
import { LaneAssistMode, LaneAssistStateController } from '../../src/vehicle/control/LaneAssistState';
import { resolveVehicleHUDProfile } from '../../src/vehicle/hud/VehicleHUDProfile';
import { createVehicleAcousticTelemetry } from '../../src/vehicle/../audio/AcousticTelemetry';
import { createAcousticMixState, evaluateVehicleAcoustics } from '../../src/vehicle/../audio/VehicleAcousticModel';
import { SharedVehicleData } from '../../src/vehicle/SharedVehicleData';
import { createTPMSState } from '../../src/vehicle/TPMSState';
import type { InstrumentTelemetry } from '../../src/vehicle/visual/InstrumentCluster';

// Focused visual checks only; the existing full model runner's catalog failure
// is recorded separately in existing-selftest.log and is not marked as passed.
const assert=(ok:boolean,message:string)=>{assertions++;if(!ok)throw new Error(message);};
let assertions=0;
const canvasColors: string[] = [];
const v=getVehicleDescriptor('volkswagen-magotan-b9-2024').visualConfig;
const neutral=createNeutralVehicleInputState();
const s={tpmsState:createTPMSState(true)};
const selection=new LaneAssistStateController();
  const previous=Object.getOwnPropertyDescriptor(globalThis,'document'),texts:string[]=[];
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>{
    const cv={width:0,height:0,getContext:()=>ctx};
    const ctx=new Proxy<Record<string,unknown>>({}, {get(target,key:string){
      if(key in target)return target[key];if(key==='fillText')return(s:string)=>texts.push(s);
      if(key==='createLinearGradient'||key==='createRadialGradient')return()=>({addColorStop:(_offset:number,color:string)=>canvasColors.push(color)});
      return(...args:unknown[])=>{if(args.some(v=>typeof v==='number'&&!Number.isFinite(v)))throw new Error('nonfinite display '+key);};
    },set(target,key:string,value){if(typeof value==='string')canvasColors.push(value);target[key]=value;return true;}});return cv;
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

    const hood = a.root.getObjectByName('B9 integrated instrument sun hood') as T.Mesh;
    assert(hood instanceof T.Mesh, 'integrated volumetric instrument hood exists');
    const hoodBounds = new T.Box3().setFromObject(hood), hoodSize = hoodBounds.getSize(new T.Vector3());
    assert(hoodSize.z > .35 && hoodSize.y > .17 && hoodSize.x > .35, 'hood has crown depth, sidewalls and dashboard returns');
    const shadeRay = new T.Raycaster(new T.Vector3(v.driverEyePosition[0],1.3,-.50),new T.Vector3(0,-1,0));
    shadeRay.layers.enableAll();
    assert(shadeRay.intersectObject(hood).length > 0, 'hood intercepts overhead light above the LCD');
    assert(canvasColors.includes('#f0ba47') && canvasColors.includes('#ffdc87'), 'yellow-gold dial palette restored');

    const pods: T.Mesh[] = [];
    a.root.traverse(o => { if (o instanceof T.Mesh && o.name === 'B9 multifunction wheel control pod') pods.push(o); });
    assert(pods.length === 2, 'two distinct multifunction pods');
    const left = pods.find(p => p.position.x < 0)!, right = pods.find(p => p.position.x > 0)!;
    const luv = left.geometry.getAttribute('uv'), ruv = right.geometry.getAttribute('uv');
    for (let i = 0; i < luv.count; i++) assert(luv.getX(i) <= .5 && ruv.getX(i) >= .5, 'separate left/right reference artwork');
    const cluster = a.root.getObjectByName('B9 independent digital instrument face') as T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
    a.updateInstruments({...t,ambientDaylight:0},1); const night = cluster.material.emissiveIntensity;
    a.updateInstruments({...t,ambientDaylight:1},1);
    assert(cluster.material.emissiveIntensity > night && night > 0, 'LCD day/night backlight');
    const geo=(a.root.getObjectByName('B9 continuous body panels') as T.Mesh).geometry;
    assert(geo===(b.root.getObjectByName('B9 continuous body panels') as T.Mesh).geometry,'registry shares immutable geometry');
    let disposed=0;geo.addEventListener('dispose',()=>disposed++);lights.dispose();lights=undefined;a.dispose();a=undefined;
    assert(disposed===0,'instance destruction retains borrowed geometry');b.dispose();b=undefined;assets.dispose();assert(disposed===1,'registry releases geometry after instances');
  }finally{lights?.dispose();a?.dispose();b?.dispose();assets.dispose();shared.dispose();if(previous)Object.defineProperty(globalThis,'document',previous);else Reflect.deleteProperty(globalThis,'document');}
console.log(JSON.stringify({passed:true,assertions,meshes,vertices,screenRays},null,2));
