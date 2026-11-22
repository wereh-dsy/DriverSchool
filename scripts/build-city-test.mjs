/** Rebuild the playable map from the user's city-package, without editing Builder data. */
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
process.on('uncaughtException', error => { console.error(error.message); process.exitCode=1; });

const source = resolve(process.argv[2] ?? 'artifacts/city-test/source.city-package.zip');
const bytes = await readFile(source), digest = createHash('sha256').update(bytes).digest('hex');
// Python's standard ZIP reader handles nested UTF-8 member names and verifies CRC.
const files = JSON.parse(execFileSync('python', ['-c', `import sys,zipfile,json
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 print(json.dumps({n.split('/',1)[1]:z.read(n).decode('utf-8') for n in z.namelist() if '/' in n and n.endswith('.json')},ensure_ascii=True))`, source], { maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }));
const read = name => JSON.parse(files[name]);
const manifest = read('manifest.json');
assert.equal(manifest.protocol, 'driverschool.citybuilder.city-package');
for (const [name, entry] of Object.entries(manifest.files)) {
  if (files[name] === undefined) continue;
  assert.equal(createHash('sha256').update(files[name]).digest('hex'), entry.sha256, `Source integrity: ${name}`);
}
const bundle = await build({ stdin: { contents: `
export { roadSample, planarRoadSample, nearestT, nameAt, speedAt } from './src/citybuilder/geometry';
export { roadSpecAt } from './src/citybuilder/RoadSpecifications';
export { expandPreset } from './src/world/city/presets/InfrastructurePresets';
export { loadCityMap } from './src/world/city/CityMapLoader';
export { validateMap } from './src/world/city/CityMapValidation';
export { buildCityRoadNetwork } from './src/world/city/CityRoadNetwork';
`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const net = read('roads/road-network.json'), sections = read('roads/road-sections.json'), names = read('roads/road-names.json');
const junctionFile = read('intersections/junctions.json'), plans = read('intersections/interchanges.json').interchangePlans;
const environment = ['environment/rivers.json', 'environment/terrain-zones.json', 'environment/building-zones.json'].flatMap(n => Object.values(read(n)).filter(Array.isArray).flat()).filter(o => o.geometry);
const project = { id: manifest.projectId, revision: manifest.revision, terrainBaseElevation: read('environment/terrain-zones.json').terrainBaseElevation,
  roads: net.roads.map(r => ({ elevationKeys: [], nameRanges: [], speedRanges: [], structureRanges: [], sectionSpecs: [], ...r,
    ...sections.sectionsByRoad.find(s => s.roadId === r.id),
    nameRanges: names.roadNameRanges.find(n => n.roadId === r.id)?.nameRanges ?? [] })),
  crossings: junctionFile.crossings, junctions: junctionFile.junctions, cityObjects: environment,
  roadStructures: read('roads/road-structures.json').structures, roadNames: names.registry };
const map = { schemaVersion: 2, id: 'city-test', name: 'city-test', version: 1, sectorSize: 500,
  bounds: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 }, roads: [], intersections: [], objects: [], roadLinks: [], connectionPorts: [], roadNames: names.registry, signs: [],
  environment: { districts: [], spawnPoints: [], landforms: [], landmarks: [], metadata: { sourcePackageSha256: digest, sourceProjectId: manifest.projectId, sourceRevision: String(manifest.revision), author: 'scripts/build-city-test.mjs' } } };
const records = new Map(), dist = (a, b) => Math.hypot(a.x-b.x, a.z-b.z);
const lerp = (a,b,t) => ({ x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t, z:a.z+(b.z-a.z)*t });
const normalize = v => { const l=Math.hypot(v.x,v.z); return {x:v.x/l,z:v.z/l}; };
const smooth = t => { t=Math.max(0,Math.min(1,t));return t*t*(3-2*t); };
const interchangeRoads = new Set(plans.flatMap(p=>p.roadIds));
for (const road of project.roads) {
  const raw = api.roadSample(project, road), points = raw.points.map((p,i)=>({...p,y:raw.ys[i]}));
  const sample = { points, ts:raw.t, length:raw.length };
  const divided = road.lanes > 8 || interchangeRoads.has(road.id);
  records.set(road.id, { road, sample, divided, cuts: [0,1], holes: [], parts: [], corrections: [] });
}
function station(rec, t, side=0) {
  const s=rec.sample, clamped=Math.max(0,Math.min(1,t));let lo=1,hi=s.ts.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;if(s.ts[mid]<clamped)lo=mid+1;else hi=mid;}
  const i=lo,a=s.points[i-1],b=s.points[i],p=lerp(a,b,(clamped-s.ts[i-1])/Math.max(1e-12,s.ts[i]-s.ts[i-1]));
  // Use a local secant to avoid noisy normals at densely authored nodes.
  const tangent=normalize({x:b.x-a.x,z:b.z-a.z});
  for(const c of rec.corrections) p.y+=(c.y-c.baseY)*smooth(1-Math.abs(t-c.t)*s.length/100);
  const spec=api.roadSpecAt(rec.road,clamped),offset=side*((spec.lanes??rec.road.lanes)*spec.laneWidth/4+(spec.medianWidth??0)/2);
  p.x-=tangent.z*offset;p.z+=tangent.x*offset;
  return {point:p,tangent};
}
function nearest(rec, point, side=0) {
  const s=rec.sample;let result={t:0,d:Infinity};
  for(let i=1;i<s.points.length;i++) {
    const a=s.points[i-1],b=s.points[i],dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz;if(l2<1e-8)continue;
    const u=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.z-a.z)*dz)/l2)),t=s.ts[i-1]+(s.ts[i]-s.ts[i-1])*u;
    const d=dist(station(rec,t,side).point,point);if(d<result.d)result={t,d};
  }
  return result.t;
}
function extendedStation(rec,t){const s=station(rec,t),extra=(t-Math.max(0,Math.min(1,t)))*rec.sample.length;return {...s.point,x:s.point.x+s.tangent.x*extra,z:s.point.z+s.tangent.z*extra};}
// Junctions own a short approach footprint, leaving the remainder of each authored alignment intact.
const junctions=[];
for (const j of project.junctions) {
  const arms=[], width=Math.max(...j.roadIds.map(id=>{const r=records.get(id);return r.road.lanes*r.road.laneWidth;})), radius=width/2+9;
  for(const id of j.roadIds) {
    const rec=records.get(id),t=nearest(rec,j.point),delta=radius/rec.sample.length;
    const a=t<delta?0:t-delta,b=t>1-delta?1:t+delta;
    rec.holes.push({a,b,junctionId:j.id});rec.cuts.push(a,b);
    const baseY=station(rec,t).point.y;
    if(Math.abs(baseY-j.point.y)>.01)rec.corrections.push({t,baseY,y:j.point.y});
    for(const side of rec.divided?[-1,1]:[0]){
      if(a>1e-7)arms.push({rec,t:a,side,end:'end'});
      if(b<1-1e-7)arms.push({rec,t:b,side,end:'start'});
    }
  }
  assert(arms.length>=2&&arms.length<=8,`${j.id}: unsupported ${arms.length} arms`);
  junctions.push({source:j,arms});
}
// Ramp-only production recipes preserve the through alignments and each requested movement.
const recipeIds={cloverleaf:'system_compact_cloverleaf',turbine:'system_compact_turbine','asymmetric-cloverleaf':'system_compact_hybrid','four-point-star':'system_compact_star',x:'system_compact_x'};
const rampAttachments=[],interchangeReport=[];
for(const plan of plans) {
  const main=records.get(plan.roadIds[0]),cross=records.get(plan.roadIds[1]);
  const center={x:plan.region.boundary.reduce((s,p)=>s+p.x,0)/plan.region.boundary.length,y:0,z:plan.region.boundary.reduce((s,p)=>s+p.z,0)/plan.region.boundary.length};
  const mt=nearest(main,center),ct=nearest(cross,center),origin=station(main,mt).point;
  const mdir=station(main,mt).tangent,right={x:-mdir.z,z:mdir.x},cdir=station(cross,ct).tangent;
  const sign=cdir.x*right.x+cdir.z*right.z>=0?1:-1;
  const mainY=station(main,mt).point.y,crossY=station(cross,ct).point.y;
  const mpos=z=>extendedStation(main,mt-z/main.sample.length),cpos=x=>extendedStation(cross,ct+sign*x/cross.sample.length),cbase=cpos(0);
  const offset=r=>(r.road.lanes*r.road.laneWidth/4+(r.road.medianWidth??0)/2);
  const id=plan.presetId==='asymmetric-cloverleaf'&&Math.abs(mainY-crossY)>8?'system_cloverstack_lite':recipeIds[plan.presetId]??'system_compact_x';
  const compact=id.startsWith('system_compact_');
  const profile=fn=>Array.from({length:101},(_,i)=>({offset:(i-50)*20,height:fn((i-50)*20).y}));
  const stamp=api.expandPreset(id,{groupId:plan.id,mainRoadLanes:compact?(offset(main)-2.5)*4/3.75:6,crossRoadLanes:compact?(offset(cross)-2.5)*4/3.75:6,
    mainElevation:mainY,crossElevation:crossY,mainProfile:profile(mpos),crossProfile:profile(cpos),profileInterpolation:'linear'});
  const enabled=read('intersections/movements.json').movements.filter(m=>m.interchangePlanId===plan.id&&!m.continuous&&!m.disabled);
  // The custom Jiangxi node has no movement restrictions; provide all eight turns.
  assert(enabled.length===0||enabled.length===8,`${plan.name}: movement subset requires explicit recipe support`);
  const internalEnds=new Set(stamp.roadLinks.flatMap(l=>[l.from,l.to]).map(e=>`${e.roadId}:${e.end}`));
  map.roadLinks.push(...stamp.roadLinks);
  for(const ramp of stamp.roads) {
    const local=ramp.centerline;
    const attachments=[local[0],local.at(-1)].map((q,i)=>{
      if(internalEnds.has(`${ramp.id}:${i?'end':'start'}`))return null;
      const mainAxis=Math.abs(q.z)>Math.abs(q.x),rec=mainAxis?main:cross;
      const side=mainAxis?Math.sign(q.x):Math.sign(q.z)*sign;
      const approximate=mainAxis?mpos(q.z):cpos(q.x);let t=nearest(rec,approximate);
      for(const hole of rec.holes)if(t>=hole.a&&t<=hole.b){const before=hole.a-10/rec.sample.length,after=hole.b+10/rec.sample.length;t=before<=0?after:after>=1?before:t-hole.a<hole.b-t?before:after;}
      t=Math.max(10/rec.sample.length,Math.min(1-10/rec.sample.length,t));const p=station(rec,t,side).point;
      rec.cuts.push(t);return {rec,t,side,point:p};
    });
    const transformed=local.map(q=>{const a=mpos(q.z),b=cpos(q.x);return {x:a.x+b.x-cbase.x,y:q.y,z:a.z+b.z-cbase.z};});
    // Match exact carriageway positions/heights, blending displacement away from the junction core.
    const shifts=attachments.map((a,i)=>{const p=i?transformed.at(-1):transformed[0];return a?{x:a.point.x-p.x,y:a.point.y-p.y,z:a.point.z-p.z}:{x:0,y:0,z:0};});
    let total=0;const distances=[0];for(let i=1;i<transformed.length;i++){total+=dist(transformed[i-1],transformed[i]);distances.push(total);}
    const blend=Math.min(70,total*.3);
    ramp.centerline=transformed.map((p,i)=>{const a=1-smooth(distances[i]/blend),b=1-smooth((total-distances[i])/blend);return {x:p.x+shifts[0].x*a+shifts[1].x*b,y:p.y+shifts[0].y*a+shifts[1].y*b,z:p.z+shifts[0].z*a+shifts[1].z*b};});
    ramp.displayName=plan.name;ramp.structure.piersEnabled=true;
    map.roads.push(ramp);rampAttachments.push({ramp,attachments});
  }
  interchangeReport.push({id:plan.id,name:plan.name,requestedPreset:plan.presetId??'custom',implementedPreset:id,movements:stamp.roads.filter(r=>r.roadClass==='ramp').length});
}
for(const rec of records.values()) {
  const r=rec.road;
  for(const range of [...r.nameRanges,...r.speedRanges,...r.structureRanges,...r.sectionSpecs])rec.cuts.push(range.start,range.end);
  for(const transition of r.gradeTransitions??[])rec.cuts.push(transition.t);
  // Bounded physical/visual segments, also split loops into ordinary linked roads.
  for(let d=500;d<rec.sample.length;d+=500)rec.cuts.push(d/rec.sample.length);
  const cuts=rec.cuts.sort((a,b)=>a-b).filter((t,i,list)=>!i||(t-list[i-1])*rec.sample.length>.1);
  for(let i=1;i<cuts.length;i++) {
    const a=cuts[i-1],b=cuts[i],mid=(a+b)/2;if(rec.holes.some(h=>mid>h.a-1e-9&&mid<h.b+1e-9))continue;
    const spec=api.roadSpecAt(r,mid),express=['expressway','highway'].includes(spec.presetId),structure=r.structureRanges.find(s=>mid>=s.start&&mid<=s.end)?.structure??r.elevationModel?.structure;
    const ts=[a,b,...rec.sample.ts.filter(t=>t>a&&t<b)];for(let t=a+15/rec.sample.length;t<b;t+=15/rec.sample.length)ts.push(t);
    ts.sort((a,b)=>a-b);const samples=ts.filter((t,i)=>!i||(t-ts[i-1])*rec.sample.length>.08);
    for(const side of rec.divided?[-1,1]:[0]) {
      const centerline=samples.map(t=>station(rec,t,side).point);
      const lanes=(spec.lanes??r.lanes)/(rec.divided?2:1),direction=rec.divided?(side>0?'forward':'reverse'):spec.travelDirection??'two-way';
      const road={id:`${r.id}:${side===0?'both':side>0?'forward':'reverse'}:${i}`,groupId:r.id,roadNameId:spec.roadNameId??r.roadNameId,displayName:api.nameAt(r,mid,project),
        roadClass:express?'expressway':r.serviceRoad?'frontage':spec.presetId==='local'?'local':spec.presetId==='secondary'?'collector':'arterial',crossSection:express?'shouldered':'street',
        centerline,curve:'polyline',laneCount:lanes,laneWidth:spec.laneWidth,travelDirection:direction,speedLimit:api.speedAt(r,mid),elevationMode:'custom',pavementSurface:'ribbon',
        sidewalk:{enabled:!express&&(spec.sidewalkWidth??2)>0,width:Math.max(.5,spec.sidewalkWidth??2)},shoulders:{left:spec.shoulderWidth??.3,right:spec.shoulderWidth??.3},
        markings:true,curb:!express,streetlights:r.roadsideIntent?.lighting?.enabled??true,
        structure:{barrierEnabled:express,piersEnabled:structure==='elevated',pierSpacing:45,...(['tunnel','sunken'].includes(structure)?{enclosure:{kind:structure==='tunnel'?'tunnel':'cutting',clearance:6}}:{})}};
      assert(Number.isInteger(lanes)&&lanes<=8,`${road.id}: lanes`);
      map.roads.push(road);rec.parts.push({road,a,b,side});
    }
  }
}
const near=(a,b)=>Math.abs(a-b)<1e-6;
const partAt=(rec,t,side,end)=>rec.parts.find(p=>p.side===side&&near(end==='start'?p.a:p.b,t));
const endpoint=(p,end)=>({roadId:p.road.id,end});
const link=(a,b)=>map.roadLinks.push({id:`city-test:link:${map.roadLinks.length+1}`,from:a,to:b});
for(const rec of records.values()) {
  for(const p of rec.parts){const next=partAt(rec,p.b,p.side,'start');if(next)link(endpoint(p,'end'),endpoint(next,'start'));}
  if(dist(rec.sample.points[0],rec.sample.points.at(-1))<.1)for(const side of rec.divided?[-1,1]:[0]){
    const a=partAt(rec,0,side,'start'),b=partAt(rec,1,side,'end');if(a&&b)link(endpoint(a,'start'),endpoint(b,'end'));
  }
}
for(const {source:j,arms} of junctions) {
  // A divided four-leg crossing can expose seven/eight runtime mouths. Two
  // adjoining ordinary junctions share a short internal pavement, within the
  // original intersection footprint, instead of dropping a carriageway.
  const groups=arms.length<=6?[arms]:[arms.slice(0,4),arms.slice(4)];
  let internal;
  if(groups.length===2){
    internal={id:`${j.id}:internal`,groupId:j.id,roadClass:'connector',crossSection:'street',laneCount:8,laneWidth:3.5,travelDirection:'two-way',speedLimit:20,elevationMode:'custom',markings:false,curb:false,streetlights:false,
      centerline:[{x:j.point.x-6,y:j.point.y,z:j.point.z},{x:j.point.x+6,y:j.point.y,z:j.point.z}]};
    map.roads.push(internal);
  }
  for(let group=0;group<groups.length;group++){
  const groupArms=groups[group];
  const ports=['north','east','south','west','extra','extra2'],connections=[],approachOffsets={},portAngles={},pavementHeights={},approaches={};
  for(let i=0;i<groupArms.length;i++) {
    const a=groupArms[i],part=partAt(a.rec,a.t,a.side,a.end);assert(part,`${j.id}: missing approach`);
    const point=a.end==='start'?part.road.centerline[0]:part.road.centerline.at(-1),port=ports[i];
    connections.push({...endpoint(part,a.end),port});approachOffsets[port]={x:point.x-j.point.x,y:point.y-j.point.y,z:point.z-j.point.z};
    portAngles[port]=Math.atan2(point.x-j.point.x,-(point.z-j.point.z));pavementHeights[port]=point.y;
    const original=j.approaches.find(v=>v.roadId===a.rec.road.id&&Math.cos(v.heading-Math.atan2((a.end==='end'?1:-1)*station(a.rec,a.t).tangent.x,-(a.end==='end'?1:-1)*station(a.rec,a.t).tangent.z))>.5);
    if(original?.laneMovements?.length)approaches[port]={lanes:original.laneMovements.map(m=>m==='left-straight'?'straight-left':m)};
  }
  if(internal){const port=ports[connections.length],point=internal.centerline[group];connections.push({roadId:internal.id,end:group===0?'start':'end',port});approachOffsets[port]={x:point.x-j.point.x,y:0,z:0};portAngles[port]=group===0?-Math.PI/2:Math.PI/2;pavementHeights[port]=point.y;}
  const config=read('infrastructure/signals.json').junctionSignalPlans.find(s=>s.junctionId===j.id)?.config;
  map.intersections.push({id:group?`${j.id}:divided`:j.id,type:connections.length>4?'divided_cross':connections.length===3?'irregular':'cross_4lane',position:j.point,rotation:0,signalized:j.signalized,connections,approachOffsets,portAngles,pavementHeights,approaches,
    signals:{profile:'lane-countdown',throughGreenSeconds:config?.throughGreenSeconds??30,leftGreenSeconds:config?.leftGreenSeconds??12,amberSeconds:config?.yellowSeconds??3,allRedSeconds:config?.allRedSeconds??2},markingFootprint:{kind:'junction',margin:.4}});
  }
}
for(const {ramp,attachments} of rampAttachments)for(let i=0;i<2;i++) {
  const a=attachments[i];if(!a)continue;const end=i===0?(a.side>0?'end':'start'):(a.side>0?'start':'end');
  const part=partAt(a.rec,a.t,a.side,end);assert(part,`${ramp.id}: missing terminal ${JSON.stringify({road:a.rec.road.name,t:a.t,side:a.side,end,nearest:a.rec.parts.filter(p=>p.side===a.side).map(p=>({a:p.a,b:p.b})).sort((p,q)=>Math.min(Math.abs(p.a-a.t),Math.abs(p.b-a.t))-Math.min(Math.abs(q.a-a.t),Math.abs(q.b-a.t))).slice(0,2)})}`);
  link({roadId:ramp.id,end:i===0?'start':'end'},endpoint(part,end));
}
// Authored coincident end-to-end continuations are physical and logical continuations.
const outer=[];
for(const rec of records.values())for(const side of rec.divided?[-1,1]:[0])for(const end of ['start','end']){
  const part=partAt(rec,end==='start'?0:1,side,end);if(!part)continue;
  const p=part.road.centerline[end==='start'?0:part.road.centerline.length-1];
  for(const other of outer)if(other.rec!==rec&&dist(p,other.p)<.2&&Math.abs(p.y-other.p.y)<.2)link(endpoint(part,end),other.endpoint);
  outer.push({rec,p,endpoint:endpoint(part,end)});
}
let objectIndex=0;
function object(id,prefabId,position,width,depth,height=1,extra={}) {
  const size={waterway:[12,.04,20],water:[20,.04,20],railway_track:[10,.25,40],green_strip:[20,.04,8],hardscape:[40,.04,30],commercial:[42,9.4,30],residential_low:[20,9.4,16],residential_mid:[26,23.4,20],office:[26,38.4,22],school:[42,14.4,18],sports_field:[100,.05,60],stadium:[132,12.1,92],tree:[.5,6.8,.5],guide_sign:[5.8,5.4,.2]}[prefabId];
  assert(size,prefabId);
  const scale={x:width/size[0],y:height/size[1],z:depth/size[2]};assert(Object.values(scale).every(x=>x>0&&x<=20),`${id}: object scale`);
  map.objects.push({id:`${id}:visual:${++objectIndex}`,groupId:id,prefabId,position,rotation:0,scale,...extra});
}
const inside=(p,poly)=>{let yes=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a.z>p.z)!==(b.z>p.z)&&p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)yes=!yes;}return yes;};
const roadClear=(p,radius=30)=>!map.roads.some(r=>{
  if(r.roadClass==='ramp')return false;
  for(let i=1;i<r.centerline.length;i++){const a=r.centerline[i-1],b=r.centerline[i],dx=b.x-a.x,dz=b.z-a.z,u=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/Math.max(1e-8,dx*dx+dz*dz)));if(Math.hypot(p.x-a.x-dx*u,p.z-a.z-dz*u)<r.laneCount*r.laneWidth/2+radius)return true;}return false;
});
for(const o of environment) {
  const points=o.geometry.points,b=o.region,center={x:(b.minX+b.maxX)/2,y:0,z:(b.minZ+b.maxZ)/2};
  map.environment.districts.push({id:o.id,name:o.name,description:o.requirements||o.note||o.type});
  if(o.type==='river'||o.type==='railway') {
    const railway=o.type==='railway',width=railway?10:o.width??80,maxWidth=railway?10:200;
    for(let i=1;i<points.length;i++) {
      const a=points[i-1],b=points[i],length=dist(a,b),direction=normalize({x:b.x-a.x,z:b.z-a.z}),count=Math.ceil(length/(railway?160:260)),bands=Math.ceil(width/maxWidth);
      for(let k=0;k<count;k++)for(let band=0;band<bands;band++){
        const p=lerp(a,b,(k+.5)/count),shift=(band+.5)*width/bands-width/2;p.x-=direction.z*shift;p.z+=direction.x*shift;p.y=railway?(a.y??0):-.07;
        object(o.id,railway?'railway_track':'waterway',p,width/bands,length/count+.3,railway?.25:.04,{rotation:Math.atan2(direction.x,direction.z)});
      }
    }
  } else if(o.type==='lake') {
    const step=180;
    for(let x=b.minX;x<b.maxX;x+=step)for(let z=b.minZ;z<b.maxZ;z+=step){
      const w=Math.min(step,b.maxX-x),d=Math.min(step,b.maxZ-z),p={x:x+w/2,y:-.07,z:z+d/2};
      if(inside(p,points))object(o.id,'waterway',p,w,d,.04);
    }
  } else if(o.type==='terrain') {
    const height=Math.min(6,Math.max(...points.map(p=>Math.abs(p.y??0)),o.terrainElevation??0)||3);
    map.environment.landforms.push({id:o.id,center,radiusX:Math.max(30,(b.maxX-b.minX)/2),radiusZ:Math.max(30,(b.maxZ-b.minZ)/2),height});
  } else {
    const name=o.name;
    if(o.type==='public'&&!name.includes('古镇')) {
      for(let x=b.minX+25;x<b.maxX;x+=90)for(let z=b.minZ+25;z<b.maxZ;z+=90){const p={x,y:0,z};if(inside(p,points)&&roadClear(p,8)){object(o.id,'green_strip',p,70,70,.04);object(o.id,'tree',p,.7,.7,8);}}
    } else if(name.includes('机场')) {
      object(o.id,'commercial',{...center,x:center.x-1000},720,260,24,{landmarkModel:'exhibition',label:name});
      for(let z=center.z-1500;z<center.z+1500;z+=300)object(o.id,'hardscape',{x:center.x+900,y:.01,z},65,300,.04,{color:'#565b61'});
    } else if(o.geometry.kind==='polygon') {
      if(name.includes('体育馆'))object(o.id,'stadium',center,210,160,22,{label:name});
      else if(name.includes('大学')){object(o.id,'school',{...center,z:center.z-150},240,90,24,{landmarkModel:'university',label:name,facade:'campus'});object(o.id,'sports_field',{...center,z:center.z+150},150,90,.05);}
      else for(let x=b.minX+50;x<b.maxX-30;x+=110)for(let z=b.minZ+40;z<b.maxZ-30;z+=100){const p={x,y:0,z};if(inside(p,points)&&roadClear(p,40))object(o.id,'residential_low',p,48,38,12,{facade:'old-town',buildingShape:'courtyard'});}
    } else {
      const station=name.includes('站'),government=name.includes('政府'),tower=name.includes('阁');
      // Point annotations designate a place, not a building footprint: clear the carriageway before placing solid volumes.
      let p={...points[0]};p.y=0;for(let n=0;n<8&&!roadClear(p,90);n++)p.z-=45;
      object(o.id,station?'commercial':tower?'residential_low':'commercial',p,station?380:tower?28:130,station?170:tower?28:65,station?24:tower?24:20,
        {landmarkModel:station?'station':government?'government':tower?'government':name.includes('图书')?'museum':'exhibition',label:station&&name.includes('西')?'丰城西':name,facade:tower?'old-town':undefined});
      if(station)object(o.id,'hardscape',{...p,z:p.z+140},420,100,.04);
    }
  }
}
// Street frontage gives the road skeleton a city-scale context using the existing prefab kit.
for(const rec of records.values()) {
  if(rec.road.presetId==='expressway'||rec.road.serviceRoad)continue;
  for(let d=100;d<rec.sample.length-100;d+=160) {
    const t=d/rec.sample.length;if(rec.holes.some(h=>t>h.a-.003&&t<h.b+.003))continue;
    const {point:p,tangent:v}=station(rec,t),spec=api.roadSpecAt(rec.road,t);if(p.y>2||p.y<-.2||['expressway','highway'].includes(spec.presetId))continue;
    for(const side of [-1,1]){
      const offset=rec.road.lanes*rec.road.laneWidth/2+45,q={x:p.x-v.z*offset*side,y:0,z:p.z+v.x*offset*side};
      if(!roadClear(q,22)||environment.some(o=>['river','lake','building','public'].includes(o.type)&&o.geometry.kind==='polygon'&&inside(q,o.geometry.points)))continue;
      object(rec.road.id,rec.road.role==='commercial'?'commercial':'residential_mid',q,30,24,rec.road.role==='commercial'?16:20,{rotation:Math.atan2(v.x,v.z),facade:rec.road.environmentStyle==='old-town'?'old-town':'residential'});
    }
  }
}
// Put entry points on the actual right-hand driving lane, away from junction mouths.
for(const name of ['发展大道','滨江路','丰城大道','中山大道','二环线','临江快速路','胜利大街快速路']) {
  const rec=[...records.values()].find(r=>r.road.name===name);if(!rec)continue;
  const part=rec.parts.find(p=>(p.side>=0)&&((p.b-p.a)*rec.sample.length)>150&&p.a>.05&&p.road.centerline.every(p=>p.y>=-.1));if(!part)continue;
  const t=(part.a+part.b)/2,{point:p,tangent:v}=station(rec,t,part.side),offset=part.side?0:part.road.laneWidth/2;
  map.environment.spawnPoints.push({id:rec.road.id,position:{x:p.x-v.z*offset,y:p.y,z:p.z+v.x*offset},rotation:Math.atan2(-v.x,-v.z)});
}
assert(map.environment.spawnPoints.length>=6,'drivable spawn points');
const allPoints=[...map.roads.flatMap(r=>r.centerline),...map.objects.map(o=>o.position)];
for(const p of allPoints){map.bounds.minX=Math.min(map.bounds.minX,Math.floor((p.x-500)/500)*500);map.bounds.maxX=Math.max(map.bounds.maxX,Math.ceil((p.x+500)/500)*500);map.bounds.minZ=Math.min(map.bounds.minZ,Math.floor((p.z-500)/500)*500);map.bounds.maxZ=Math.max(map.bounds.maxZ,Math.ceil((p.z+500)/500)*500);}
map.regional={version:1,cityBounds:{...map.bounds},terrainBounds:{...map.bounds},routes:[],structures:[],exits:[]};
for(const r of map.roads){const points=[r.centerline[0]];for(const p of r.centerline.slice(1,-1))if(dist(points.at(-1),p)>=.06)points.push(p);const end=r.centerline.at(-1);while(points.length>1&&dist(points.at(-1),end)<.06)points.pop();points.push(end);r.centerline=points;}
const report=api.validateMap(map);
await mkdir('artifacts/city-test',{recursive:true});
await writeFile('artifacts/city-test/validation.json',JSON.stringify(report,null,2));
if(!report.valid){await writeFile('artifacts/city-test/invalid-candidate.json',JSON.stringify(map));console.error(JSON.stringify(report.errors.slice(0,25),null,2));throw Error(`${report.errorCount} map validation errors`);}
const normalized=api.loadCityMap(map),network=api.buildCityRoadNetwork(normalized);
await writeFile('src/world/city/maps/city-test.json',JSON.stringify(normalized));
const summary={sourceSha256:digest,sourceProjectId:manifest.projectId,sourceRevision:manifest.revision,sourceRoads:net.roads.length,roads:map.roads.length,junctions:map.intersections.length,objects:map.objects.length,spawns:map.environment.spawnPoints.length,bounds:map.bounds,interchanges:interchangeReport,logicalConnections:network.routing.connections.length,warnings:report.warnings};
await writeFile('artifacts/city-test/import-report.json',JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary,null,2));
