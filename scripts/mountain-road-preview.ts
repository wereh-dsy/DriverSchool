import {Scene,Color,Fog,PerspectiveCamera,WebGLRenderer,HemisphereLight,DirectionalLight,Vector3,SRGBColorSpace,ACESFilmicToneMapping} from 'three';
import source from '../src/world/mountain-road/mountain-road.json';
import {CityGround} from '../src/world/city/CityGround';
import {SectorManager} from '../src/world/city/SectorManager';
import {polylineLength,sampleAt} from '../src/world/city/geometry';

const renderer=new WebGLRenderer({antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'});
renderer.setSize(1680,1050);renderer.setPixelRatio(1);renderer.outputColorSpace=SRGBColorSpace;renderer.toneMapping=ACESFilmicToneMapping;renderer.toneMappingExposure=1.1;document.body.append(renderer.domElement);
const scene=new Scene();scene.background=new Color('#b5cfdf');scene.fog=new Fog('#b5cfdf',1800,7500);
scene.add(new HemisphereLight('#e4f1ff','#52653c',2.1));const sun=new DirectionalLight('#fff3d4',2.5);sun.position.set(-700,1200,300);scene.add(sun);
const camera=new PerspectiveCamera(62,1680/1050,.12,13000);
const ground=new CityGround(source,{deferred:true,runtimeRole:'visual'});scene.add(ground.root);
const main=ground.data.roads.filter(r=>r.id.startsWith('regional:mountain-')),full=main.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline),length=polylineLength(full);
let viewing=full,viewLength=length;
let position=new Vector3().copy(ground.spawnPose.position),yaw=ground.spawnPose.yawRadians;
const errors:string[]=[];
ground.setVisualResourcePreparation(texture=>renderer.initTexture(texture),async root=>{await renderer.compileAsync(root,camera,scene);});
const started=performance.now();await ground.prepare();
function draw(){ground.updateVisualVisibility(camera.position,7500,[camera]);ground.prepareRenderView(camera);renderer.render(scene,camera);}
async function pump(milliseconds:number){const until=performance.now()+milliseconds;while(performance.now()<until){ground.updatePlayerPosition(position.x,position.z,yaw,15,16.7);ground.update(1/60);draw();if(ground.visualLoadingError)throw ground.visualLoadingError;await new Promise(r=>setTimeout(r,16));}}
async function settle(){const until=performance.now()+120000;let quiet=0;while(performance.now()<until){await pump(100);const state=ground.runtimeState() as {publishing:number;worker?:{pending?:number}};if(ground.visualReady&&state.publishing===0){if(++quiet>5)return;}else quiet=0;}throw Error('Visual streaming did not settle');}
function pose(station:number,overview=false){const q=sampleAt(viewing,station%viewLength);position.set(q.point.x,q.point.y!,q.point.z);yaw=Math.atan2(-q.tangent.x,-q.tangent.z);if(overview){scene.fog=new Fog('#b5cfdf',8000,18000);camera.fov=48;camera.position.set(2200,2400,2600);camera.lookAt(-850,250,-300);}else{scene.fog=new Fog('#b5cfdf',1800,7500);camera.fov=67;camera.position.set(q.point.x-q.tangent.z*1.35,q.point.y!+1.55,q.point.z+q.tangent.x*1.35);const target=sampleAt(viewing,Math.min(viewLength-.01,station+20));camera.lookAt(target.point.x-target.tangent.z*1.35,target.point.y!+1.1,target.point.z+target.tangent.x*1.35);}camera.updateProjectionMatrix();}
pose(30);await settle();
const startupMs=performance.now()-started;
Object.assign(window,{
 mountainReady:true,
 async captureMountain(name:string,station:number,overview=false,group?:string){viewing=group?ground.data.roads.filter(r=>r.groupId===group).flatMap((r,i)=>i?r.centerline.slice(1):r.centerline):full;viewLength=polylineLength(viewing);pose(station,overview);await settle();draw();document.querySelector('#caption')!.textContent=`岚岭山路 · ${name}　|　${(station/1000).toFixed(2)} km　|　海拔 ${position.y.toFixed(0)} m`;return{png:renderer.domElement.toDataURL('image/png'),name,station,startupMs,drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,geometryCount:renderer.info.memory.geometries,textureCount:renderer.info.memory.textures,sectors:ground.loadStatistics};},
 async measureMountain(seconds=30){
  pose(1600);await settle();const times:number[]=[],intervals:number[]=[],started=performance.now();let previous=started,station=1600;
  while(performance.now()-started<seconds*1000){const now=performance.now(),frameMs=now-previous,dt=Math.min(.1,frameMs/1000);previous=now;station+=dt*15;pose(station);const work=performance.now();ground.updatePlayerPosition(position.x,position.z,yaw,15,frameMs||16.7);ground.update(dt);draw();times.push(performance.now()-work);intervals.push(frameMs);if(ground.visualLoadingError)errors.push(ground.visualLoadingError.message);await new Promise(r=>setTimeout(r,16));}
  times.sort((a,b)=>a-b);intervals.sort((a,b)=>a-b);
  const percentiles=(a:number[])=>({p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],p99:a[Math.floor(a.length*.99)],max:a.at(-1)});
  const memory=(performance as unknown as {memory?:{usedJSHeapSize:number;totalJSHeapSize:number;jsHeapSizeLimit:number}}).memory;
  return{durationSeconds:seconds,distanceMetres:station-1600,speedMps:15,frames:times.length,renderWorkMs:percentiles(times),frameIntervalsMs:percentiles(intervals),heap:memory?{usedJSHeapSize:memory.usedJSHeapSize,totalJSHeapSize:memory.totalJSHeapSize,jsHeapSizeLimit:memory.jsHeapSizeLimit}:null,drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,resources:ground.sectors instanceof SectorManager?ground.sectors.visualStatistics:undefined,errors};
 },
 async disposeMountain(){ground.dispose();await ground.whenDisposed;renderer.dispose();return{disposed:true};},
});


