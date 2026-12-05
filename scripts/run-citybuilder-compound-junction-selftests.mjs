import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,writeFile} from 'node:fs/promises';
const bundle=await build({stdin:{contents:`export * from './src/citybuilder/types';export * from './src/citybuilder/JunctionBuilder';export * from './src/citybuilder/SignalTiming';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
function fixture(lanes,tShape=false,angle=0){
 const p=api.createProject(),pt=(x,z)=>({x:x*Math.cos(angle)-z*Math.sin(angle),y:0,z:x*Math.sin(angle)+z*Math.cos(angle)});
 const road=(id,points,presetId,direction,extra={})=>({id,name:id,presetId,lanes:id==='cross'?lanes:2,speedLimit:50,travelDirection:direction,controls:points.map(([x,z])=>({...pt(x,z),mode:'corner',strength:.65})),nameRanges:[],speedRanges:[],elevationKeys:[],...extra});
 p.roads=[road('main',[[0,-200],[0,200]],'expressway','two-way',{elevationModel:{schemaVersion:1,structure:'elevated',referenceHeight:12,anchors:[]}}),road('west',[[-25,-200],[-25,200]],'service','forward',{serviceRoad:{corridorId:'corridor',mainRoadId:'main',side:'left'}}),road('east',[[25,-200],[25,200]],'service','reverse',{serviceRoad:{corridorId:'corridor',mainRoadId:'main',side:'right'}}),road('cross',[[-200,0],[tShape?25:200,0]],'arterial','two-way')];
 p.crossings=[-25,25].map((x,i)=>({id:'cross:'+i,roadA:'cross',roadB:i?'east':'west',point:pt(x,0),tA:(x+200)/(tShape?225:400),tB:.5,relation:'same',decision:'flat',kind:'same-level',clearance:6}));
 p.crossings.push({id:'main-cross',roadA:'cross',roadB:'main',point:pt(0,0),tA:200/(tShape?225:400),tB:.5,relation:'b-over',decision:'separate',kind:'overpass',clearance:6});
 api.rebuildJunctions(p,undefined,true);return p;
}
function check(p,lanes,tShape){
 if(tShape)assert.equal(p.junctions.filter(j=>j.approaches.filter(a=>a.roadId==='cross').length===1).length,1);
 assert.equal(p.junctions.length,2);assert.equal(p.serviceJunctionGroups.length,1);
 const g=p.serviceJunctionGroups[0];assert.equal(g.schemaVersion,2);assert.deepEqual(g.issues,[]);
 assert.equal(g.laneContinuities.length,lanes);
 for(const n of p.junctions){
  const cross=(a,b,c)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
  for(let i=0;i<n.polygon.length;i++)for(let k=i+2;k<n.polygon.length;k++){if(i===0&&k===n.polygon.length-1)continue;const a=n.polygon[i],b=n.polygon[(i+1)%n.polygon.length],c=n.polygon[k],d=n.polygon[(k+1)%n.polygon.length];assert(!(cross(a,b,c)*cross(a,b,d)<-1e-6&&cross(c,d,a)*cross(c,d,b)<-1e-6),'child pavement must not self-intersect');}
  assert(!n.roadIds.includes('main'));assert.equal(n.compoundJunctionId,g.id);
  for(const a of n.approaches){const road=p.roads.find(r=>r.id===a.roadId);if(road.travelDirection==='forward'||road.travelDirection==='reverse'){const delta=Math.atan2(road.controls[1].x-road.controls[0].x,-(road.controls[1].z-road.controls[0].z));assert(Math.cos(a.heading-delta)*(road.travelDirection==='reverse'?-1:1)>.99);};assert.equal(a.laneMovements.length,a.laneCount);}
  for(const a of n.approaches)for(let lane=0;lane<a.laneCount;lane++)assert(n.laneConnections.some(c=>c.fromRoadId===a.roadId&&c.fromLane===lane&&c.fromDirection===(Math.cos(a.heading-Math.atan2(p.roads.find(r=>r.id===a.roadId).controls[1].x-p.roads.find(r=>r.id===a.roadId).controls[0].x,-(p.roads.find(r=>r.id===a.roadId).controls[1].z-p.roads.find(r=>r.id===a.roadId).controls[0].z)))>0?'forward':'reverse')));
  assert(p.signals.filter(s=>s.junctionId===n.id).length<=n.approaches.length);
 }
 for(const c of g.laneContinuities){assert(c.fromMovementIds.length&&c.toMovementIds.length);assert(c.points.length>=2);for(const id of [...c.fromMovementIds,...c.toMovementIds])assert(p.junctions.some(n=>n.laneConnections.some(m=>m.id===id)));}
 const first=p.junctions[0],second=p.junctions[1],dx=second.point.x-first.point.x,dz=second.point.z-first.point.z,mid={x:(first.point.x+second.point.x)/2,z:(first.point.z+second.point.z)/2};
 assert(first.polygon.every(v=>(v.x-mid.x)*dx+(v.z-mid.z)*dz<1e-6));assert(second.polygon.every(v=>(v.x-mid.x)*dx+(v.z-mid.z)*dz>-1e-6));
 assert.deepEqual(api.buildJunctionSignalPlan(p,first),api.buildJunctionSignalPlan(p,second));
 assert.equal(new Set(p.junctions.flatMap(j=>j.laneConnections.map(c=>c.id))).size,p.junctions.reduce((n,j)=>n+j.laneConnections.length,0));
 const ids=p.junctions.map(n=>n.id),signals=p.signals.map(s=>s.id);api.refreshCompoundJunctions(p);assert.deepEqual(p.junctions.map(n=>n.id),ids);assert.deepEqual(p.signals.map(s=>s.id),signals,'unchanged groups do not rebuild traffic facilities');
 return p;
}
for(const lanes of [2,4])for(const t of [false,true])check(fixture(lanes,t,t?.63:0),lanes,t);
const p=fixture(4);const n=p.junctions[0];api.applyJunctionLanePlans(p,n,n.approaches.map(a=>a.laneMovements));assert.equal(n.lanePlanSource,'manual');check(p,4,false);
p.roads.find(r=>r.id==='cross').lanes=2;api.rebuildJunctions(p,new Set(['cross']));check(p,2,false);
const saved=JSON.parse(JSON.stringify(p));check(saved,2,false);
const ordinary=fixture(4);ordinary.roads.find(r=>r.id==='east').serviceRoad=undefined;api.rebuildJunctions(ordinary,undefined,true);assert.equal(ordinary.serviceJunctionGroups.length,0);const untouched=JSON.stringify(ordinary.junctions);api.refreshCompoundJunctions(ordinary);assert.equal(JSON.stringify(ordinary.junctions),untouched,'unpaired junction geometry and lane defaults stay unchanged');
await mkdir('artifacts/citybuilder-compound-junction',{recursive:true});await writeFile('artifacts/citybuilder-compound-junction/fixture.json',JSON.stringify(p,null,2));
console.log('PASS: paired cross/T, 2/4 lanes, rotated geometry, elevated mainline exclusion, lane continuity, manual edit/rebuild, persistence and unpaired isolation');
