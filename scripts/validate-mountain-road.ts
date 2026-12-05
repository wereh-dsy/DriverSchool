import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {CityGround} from '../src/world/city/CityGround';
import {validateMap} from '../src/world/city/CityMapValidation';
import {newCityMap,type CityRoad,type CityMapData} from '../src/world/city/CityMapData';
import {roadEdgeChains} from '../src/world/city/RoadEdgeChain';
import {RoadGeometry} from '../src/world/city/RoadGeometry';
import {createSubject3Materials} from '../src/world/subject3/materials';
import {polylineLength,sampleAt} from '../src/world/city/geometry';
import {RoutePlanner,type RouteLocation} from '../src/world/navigation/RoutePlanner';
import {NavigationController} from '../src/world/navigation/NavigationController';
import {LaneGraph} from '../src/world/navigation/lanegraph/LaneGraph';
import {RegionalStreaming} from '../src/world/regional/RegionalStreaming';
import {RegionalTerrain,regionalTerrainSampler} from '../src/world/regional/RegionalTerrain';
import {createVehiclePhysicsConfig,getVehicleDescriptor,type VehicleId} from '../src/vehicle/VehicleCatalog';
import {VehicleDynamics} from '../src/vehicle/physics/VehicleDynamics';
import {VehicleContactSystem} from '../src/vehicle/physics/VehicleContactSystem';
import {createNeutralVehicleInputState} from '../src/input/VehicleInputState';
import type {Powertrain} from '../src/vehicle/powertrain/Powertrain';

const source=JSON.parse(readFileSync('src/world/mountain-road/mountain-road.json','utf8')) as CityMapData;
const result:{checks:string[];metrics:Record<string,unknown>;vehicles:unknown[]}={checks:[],metrics:{},vehicles:[]};
const check=(name:string,fn:()=>void)=>{fn();result.checks.push(name);};
const schema=validateMap(source);assert.equal(schema.errorCount,0,JSON.stringify(schema.errors));
const ground=new CityGround(source,{deferred:true,runtimeRole:'simulation'});await ground.prepare();
const map=ground.data,chain=roadEdgeChains(map),terrain=regionalTerrainSampler(map),network=ground.roadNetwork;
const main=map.roads.filter(r=>r.id.startsWith('regional:mountain-'));
const access=map.roads.filter(r=>r.id.startsWith('regional:layby-'));
const full=main.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline),length=polylineLength(full);
const stationIndex=[0];for(let i=1;i<full.length;i++)stationIndex.push(stationIndex[i-1]!+Math.hypot(full[i]!.x-full[i-1]!.x,full[i]!.z-full[i-1]!.z));
function at(s:number){s=(s%length+length)%length;let lo=1,hi=full.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(stationIndex[mid]!<s)lo=mid+1;else hi=mid;}const a=full[lo-1]!,b=full[lo]!,d=stationIndex[lo]!-stationIndex[lo-1]!,t=(s-stationIndex[lo-1]!)/d;return{point:{x:a.x+(b.x-a.x)*t,y:a.y!+(b.y!-a.y!)*t,z:a.z+(b.z-a.z)*t},tangent:{x:(b.x-a.x)/d,z:(b.z-a.z)/d}};}
const materials=createSubject3Materials(),geometry=new RoadGeometry(map,materials);
let surfaceSamples=0,maxSurfaceError=0,maxTerrainPenetration=-Infinity,maxRoadbedGap=0,maxBankDelta=0;
try{
 check('legacy elevation limits retained; authored limits and crossfall reject invalid data',()=>{
  const fixture=newCityMap(),road=structuredClone(map.roads[20]!);delete road.roadNameId;fixture.roads=[road];assert(!validateMap(fixture).valid);
  fixture.elevationRange=map.elevationRange;assert(validateMap(fixture).valid);
  road.crossfall![0]!.slope=.5;assert(!validateMap(fixture).valid);
  fixture.elevationRange={min:0,max:5000};assert(!validateMap(fixture).valid);
 });
 check('complete main ring and exactly three connected two-mouth parking loops; every endpoint accounted for',()=>{
  assert(length>12000&&length<16000);
  assert.equal(access.length,6);assert.equal(main.length+access.length,map.roads.length);
  assert.equal(network.endpointNodes.length,map.roads.length-3);
  assert.equal(network.endpointNodes.filter(n=>n.ends.length===3).length,6);
  assert.equal(network.endpointNodes.filter(n=>n.ends.length===2).length,network.endpointNodes.length-6);
  assert.equal(network.endpointNodes.reduce((s,n)=>s+n.ends.length,0),map.roads.length*2);
  for(const node of network.endpointNodes)for(const end of node.ends){const r=map.roads.find(r=>r.id===end.roadId)!;assert.deepEqual(end.end==='start'?r.centerline[0]:r.centerline.at(-1),node.position);}
  for(let i=0;i<main.length;i++){
   const a=main[i]!,b=main[(i+1)%main.length]!;
   assert.deepEqual(a.centerline.at(-1),b.centerline[0]);
   for(const offset of [-3.5,0,3.5]){const p=chain.edge(a,offset).at(-1)!,q=chain.edge(b,offset)[0]!;assert(Math.hypot(p.x-q.x,p.y!-q.y!,p.z-q.z)<.002,`${a.id} edge seam`);}
   maxBankDelta=Math.max(maxBankDelta,Math.abs(a.crossfall!.at(-1)!.slope-b.crossfall![0]!.slope));
  }
 });
 check('all lanes, including every parking connector, belong to the reachable directed graph in both directions',()=>{
  const graph=LaneGraph.fromMap(map);
  assert.equal(graph.getAllLanes().length,map.roads.length*2);
  for(const index of [0,1]){
   const root=`${main[0]!.id}:lane:${index}`,seen=new Set<string>(),queue=[root];
   while(queue.length){const id=queue.pop()!;if(seen.has(id))continue;seen.add(id);const successors=graph.getSuccessors(id);assert(successors.length===1||successors.length===2,id);assert(graph.getPredecessors(id).length>0,id);for(const lane of successors){assert.equal(lane.id.split(':').at(-1),String(index));queue.push(lane.id);}}
   assert.equal(seen.size,map.roads.length);
   for(const r of map.roads)assert(seen.has(`${r.id}:lane:${index}`),r.id);
   for(let i=0;i<main.length;i++){const next=(i+(index===1?1:-1)+main.length)%main.length;assert(graph.getSuccessors(`${main[i]!.id}:lane:${index}`).some(l=>l.id===`${main[next]!.id}:lane:${index}`));}
  }
 });
 check('navigation plans a full lap through ordered waypoints',()=>{
  const planner=new RoutePlanner(network);
  const location=(index:number,along:number):RouteLocation=>{const r=main[index]!;return{roadId:r.id,along,point:sampleAt(r.centerline,along).point,label:r.displayName!,direction:'forward'};};
  const start=location(0,40),destination=location(0,20),waypoints=[location(16,80),location(32,80),location(48,80)];
  const route=planner.planThrough(start,destination,waypoints);assert(route);assert(Math.abs(route.distance-(length-20))<5);assert(route.sections.every(s=>s.forward));result.metrics.navigationLapMetres=route.distance;
  for(const r of access)for(const direction of ['forward','reverse'] as const){const along=polylineLength(r.centerline)/2,stop:RouteLocation={roadId:r.id,along,point:sampleAt(r.centerline,along).point,label:r.displayName!,direction};assert(planner.plan(start,stop),r.id+' parking ingress');assert(planner.plan(stop,destination),r.id+' parking egress');}
  const navigation=new NavigationController();navigation.configure(network);const first=at(40);navigation.pose={...first.point,yaw:Math.atan2(-first.tangent.x,-first.tangent.z)};assert(navigation.start(destination,waypoints));
  for(let s=40;s<length+20;s+=2){const q=at(s);navigation.update(.2,{...q.point,yaw:Math.atan2(-q.tangent.x,-q.tangent.z)},10);assert.notEqual(navigation.state.status,'unreachable');}
  const end=at(20);navigation.update(.2,{...end.point,yaw:Math.atan2(-end.tangent.x,-end.tangent.z)},0);assert.equal(navigation.state.status,'arrived');assert.equal(navigation.state.waypointIndex,3);
 });
 check('main-road pavement has no unintended nonlocal crossing',()=>{
  const orient=(a:{x:number;z:number},b:{x:number;z:number},p:{x:number;z:number})=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
  const grid=new Map<string,number[]>();
  for(let i=1;i<full.length;i++){
   const a=full[i-1]!,b=full[i]!;
   for(let x=Math.floor(Math.min(a.x,b.x)/50);x<=Math.floor(Math.max(a.x,b.x)/50);x++)for(let z=Math.floor(Math.min(a.z,b.z)/50);z<=Math.floor(Math.max(a.z,b.z)/50);z++){
    const key=x+','+z,indices=grid.get(key)??[];
    for(const j of indices){const along=Math.abs(stationIndex[i]!-stationIndex[j]!);if(Math.min(along,length-along)<40)continue;const c=full[j-1]!,d=full[j]!;assert(!(orient(a,b,c)*orient(a,b,d)<0&&orient(c,d,a)*orient(c,d,b)<0),`crossing at ${stationIndex[i]} / ${stationIndex[j]}`);}
    indices.push(i);grid.set(key,indices);
   }
  }
 });
 check('rendered road triangles and physics agree; open earthworks stay below both lanes',()=>{
  for(const r of map.roads){
   const g=geometry.pavement(r),position=g.getAttribute('position'),idx=g.getIndex()!;
   for(let k=0;k<idx.count;k+=Math.max(3,Math.floor(idx.count/70/3)*3)){
    const ids=[idx.getX(k),idx.getX(k+1),idx.getX(k+2)],x=ids.reduce((s,i)=>s+position.getX(i),0)/3,z=ids.reduce((s,i)=>s+position.getZ(i),0)/3,y=ids.reduce((s,i)=>s+position.getY(i),0)/3;
    const sample=ground.sampleRoadSurface(x,z,undefined,y);assert.equal(sample.surfaceType,'asphalt');const error=Math.abs(sample.height+.024-y);maxSurfaceError=Math.max(maxSurfaceError,error);assert(error<.0002,`${r.id} contact mismatch ${error}`);surfaceSamples++;
   }
   const n=polylineLength(r.centerline);
   if(r.structure?.enclosure?.kind!=='tunnel')for(let s=0;s<n;s+=10)for(const offset of [-3.3,0,3.3]){
    const q=sampleAt(r.centerline,s),x=q.point.x-q.tangent.z*offset,z=q.point.z+q.tangent.x*offset,road=ground.sampleRoadSurface(x,z,undefined,q.point.y).height;
    const penetration=terrain.heightAt(x,z)-road;maxTerrainPenetration=Math.max(maxTerrainPenetration,penetration);assert(penetration<.03,`${r.id} terrain ${penetration}m at ${s}`);
    if(!r.structure?.piersEnabled){maxRoadbedGap=Math.max(maxRoadbedGap,-penetration);assert(-penetration<.4,`${r.id} unsupported roadbed ${-penetration}m at ${s}`);}
   }
   g.dispose();
  }
 });
 check('streaming uses bounded near sectors and directional route preparation',()=>{
  const streaming=new RegionalStreaming(map);let maxNear=0,maxRoads=0;
  for(let s=0;s<length;s+=200){const q=sampleAt(full,s),selection=streaming.select(q.point.x,q.point.z,Math.atan2(-q.tangent.x,-q.tangent.z),20,q.point.y);const near=[...selection.tiers.values()].filter(t=>t==='near').length;maxNear=Math.max(maxNear,near);maxRoads=Math.max(maxRoads,selection.roadIds?.size??0);assert(near<streaming.sectors.size/2);assert(selection.lookahead.length>0);}
  result.metrics.streaming={totalSectors:streaming.sectors.size,maxNear,maxPreparedRoads:maxRoads};
 });
 check('near, mid and far terrain have identical sector border heights',()=>{
  const tiles=new RegionalTerrain(map),borders:Map<string,number>[]=[];
  try{for(const [key,tier] of [['-7,-5','near'],['-6,-5','mid'],['-6,-5','far']] as const){const group=tiles.build(key,tier),border=new Map<string,number>();group.traverse(o=>{if('geometry' in o){const g=(o as import('three').Mesh).geometry,p=g.getAttribute('position');for(let i=0;i<p.count;i++)if(Math.abs(p.getX(i)+2400)<.001)border.set(p.getZ(i).toFixed(3),p.getY(i));g.dispose();}});borders.push(border);}
   assert.equal(borders[0]!.size,121);assert.equal(borders[1]!.size,121);assert.equal(borders[2]!.size,121);
   for(const [z,h] of borders[0]!)for(const other of borders.slice(1)){assert(other.has(z));assert(Math.abs(other.get(z)!-h)<.0001,`terrain border ${z}`);}
  }finally{tiles.dispose();}
 });
 result.metrics={...result.metrics,schema,roadCount:map.roads.length,objectCount:map.objects.length,treeCount:map.objects.filter(o=>o.prefabId==='tree').length,signCount:map.signs?.length,lengthMetres:length,totalRoadLengthMetres:map.roads.reduce((s,r)=>s+polylineLength(r.centerline),0),surfaceSamples,maxSurfaceError,maxTerrainPenetration,maxRoadbedGap,maxBankDelta,physics:ground.physicsStatistics};
 if(process.argv.includes('--drive')){
  // A test-only driver sends steering, accelerator, clutch/gears and brakes.
  // Vehicle motion comes exclusively from the normal 120 Hz contact/physics path.
  for(const vehicleId of ['nissan-sylphy-2026','mazda-mx5-club-softtop-2026','porsche-taycan-4s'] as VehicleId[]){
   const config=createVehiclePhysicsConfig(vehicleId),dims=getVehicleDescriptor(vehicleId).visualConfig.collisionDimensions;
   const first=at(40),offset=1.625,x=first.point.x-first.tangent.z*offset,z=first.point.z+first.tangent.x*offset,yaw=Math.atan2(-first.tangent.x,-first.tangent.z);
   const car=new VehicleDynamics<Powertrain>(config,{x,z,yaw,speed:0,gear:2,driveSelector:'D',engineRunning:true,clutchEngagement:1,vehicleOperational:true});
   ground.setSurfaceReferenceHeight(first.point.y!);const contacts=new VehicleContactSystem(ground,dims);contacts.synchronize(car);
   const input=createNeutralVehicleInputState();let progress=40,maxLateral=0,collisions=0,minSpeed=Infinity,lastProgress=40,stallTime=0,steps=0;
   const started=performance.now();
   for(;steps<120*2400&&progress<length+40;steps++){
    const snap=car.getSnapshot();
    // Project only a local station window around the last progress estimate.
    let best=Infinity,next=progress;
    for(let d=progress-8;d<=progress+20;d+=1){const q=at(d),px=q.point.x-q.tangent.z*offset,pz=q.point.z+q.tangent.x*offset,dist=Math.hypot(snap.x-px,snap.z-pz);if(dist<best){best=dist;next=d;}}
    progress=Math.max(progress-1,next);maxLateral=Math.max(maxLateral,best);
    const look=Math.max(7,Math.abs(snap.speed)*1.1),target=at(progress+look),tx=target.point.x-target.tangent.z*offset-snap.x,tz=target.point.z+target.tangent.x*offset-snap.z;
    const localRight=tx*Math.cos(snap.yaw)-tz*Math.sin(snap.yaw),curvature=2*localRight/(tx*tx+tz*tz),angle=Math.atan(config.wheelBase*curvature),steering=config.steering;
    const authority=(steering.highSpeedMinimumAuthority??.22)+(1-(steering.highSpeedMinimumAuthority??.22))/(1+(Math.abs(snap.speed)/(steering.highSpeedReferenceSpeed??18))**2);
    input.steering=Math.max(-1,Math.min(1,angle*steering.steeringRatio/(steering.steeringWheelLock*.5*authority)));
    let targetSpeed=11;
    for(let d=5;d<90;d+=10){const a=at(progress+d),b=at(progress+d+6),k=Math.abs(a.tangent.x*b.tangent.z-a.tangent.z*b.tangent.x)/6;targetSpeed=Math.min(targetSpeed,Math.sqrt(1.7/Math.max(k,.0001)));}
    const error=targetSpeed-snap.speed;input.throttle=Math.max(0,Math.min(.85,error*.24+.12));input.brake=Math.max(0,Math.min(.65,-error*.2));input.handbrake=0;input.clutchPedal=0;
    if(snap.transmission.type==='MANUAL'){input.directGear=snap.speed<7?2:3;}
    contacts.step(1/120,input,car);ground.update(1/120);
    if(contacts.collision?.collided)collisions++;
    if(steps>1200)minSpeed=Math.min(minSpeed,snap.speed);
    stallTime=progress>lastProgress+2?0:stallTime+1/120;if(progress>lastProgress+2)lastProgress=progress;
    if(best>3||stallTime>20)throw Error(`${vehicleId} driving failed at ${progress.toFixed(1)}m; deviation=${best.toFixed(2)}m, speed=${snap.speed.toFixed(2)}, gear=${snap.gear}`);
   }
   assert(progress>=length+38,vehicleId+' incomplete lap');assert.equal(collisions,0,vehicleId+' collisions');
   const lap={vehicleId,distanceMetres:progress-40,simulationSeconds:steps/120,maxLateralErrorMetres:maxLateral,collisions,minSpeedMps:minSpeed,wallSeconds:(performance.now()-started)/1000};result.vehicles.push(lap);writeFileSync('artifacts/mountain-road/validation.json',JSON.stringify(result,null,2));console.log(JSON.stringify(lap));
  }
 }
}finally{ground.dispose();await ground.whenDisposed;for(const m of Object.values(materials))m.dispose();}
const reloaded=new CityGround(source,{deferred:true,runtimeRole:'simulation'});await reloaded.prepare();check('map unload and fresh reload preserve spawn and surface support',()=>{assert(reloaded.spawnPose.position.distanceTo(ground.spawnPose.position)<.001);assert.equal(reloaded.sampleRoadSurface(reloaded.spawnPose.position.x,reloaded.spawnPose.position.z).surfaceType,'asphalt');});reloaded.dispose();await reloaded.whenDisposed;
writeFileSync('artifacts/mountain-road/validation.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({checks:result.checks,metrics:result.metrics,vehicles:result.vehicles},null,2));
