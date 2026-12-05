import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Bounded fixtures only. No game build, full-city export or map diagnosis.
const bundled=await build({stdin:{contents:`export * from './src/citybuilder/types';export * from './src/citybuilder/BlockDetection';export * from './src/citybuilder/BlockPlanning';export * from './src/citybuilder/BlockPlanningExport';export * from './src/citybuilder/BlockWorkspace';export * from './src/citybuilder/BlockPlanningStorage';export * from './src/citybuilder/SpatialPlanning';export * from './src/cityengineering/Protocol';export * from './src/cityengineering/Archive';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api=await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const point=(x,z)=>({x,y:0,z});
const rect=(x,z,w,h)=>[point(x,z),point(x+w,z),point(x+w,z+h),point(x,z+h)];
const project=api.createProject('街区专项样例');project.bounds={minX:-2000,maxX:4000,minZ:-2000,maxZ:4000};
const road=(id,points,structure='ground',height=0)=>({id,name:id,presetId:'secondary',speedLimit:50,controls:points.map(p=>({...p,mode:'corner',strength:.65})),nameRanges:[],speedRanges:[],elevationKeys:[],elevationModel:{schemaVersion:1,structure,referenceHeight:height,anchors:[]}});
project.roads=[road('south',[point(0,0),point(800,0)]),road('north',[point(0,400),point(800,400)]),...['west','middle','east'].map((id,i)=>road(id,[point(i*400,0),point(i*400,400)]))];
for(const x of [0,400,800])for(const z of [0,400])project.junctions.push({id:`j:${x}:${z}`,point:point(x,z),roadIds:[z===0?'south':'north',['west','middle','east'][x/400]],radius:12,polygon:[],approaches:[],laneConnections:[],signalized:false,type:'t-junction',source:'auto',locked:false});
let blocks=api.extractPlanarBlocks(project);assert.equal(blocks.length,2,'connected surface grid yields two blocks');
project.cityBlocks=blocks;
const open={...project,roads:project.roads.filter(r=>r.id!=='north'),junctions:project.junctions.filter(j=>j.point.z===0)};
assert.equal(api.extractPlanarBlocks(open).length,0,'an open network is never force-closed');
const gradeSeparated={...project,roads:project.roads.map(r=>r.id==='middle'?road(r.id,r.controls,'elevated',12):r)};
assert.equal(api.extractPlanarBlocks(gradeSeparated).length,1,'elevated crossing does not divide surface blocks');
const unconnected={...project,junctions:project.junctions.filter(j=>!j.roadIds.includes('middle'))};
assert.equal(api.extractPlanarBlocks(unconnected).length,1,'projection-only crossing cannot form junctions');
const obstacle=(id,type,points,width=12)=>({id,type,name:id,geometry:{kind:'polyline',points},region:api.boundsOf?api.boundsOf(points):{minX:Math.min(...points.map(p=>p.x)),maxX:Math.max(...points.map(p=>p.x)),minZ:Math.min(...points.map(p=>p.z)),maxZ:Math.max(...points.map(p=>p.z))},note:'',status:'draft',source:'manual',locked:true,constraints:[],agentTaskIds:[],createdAt:'2026-11-24T00:00:00Z',updatedAt:'2026-11-24T00:00:00Z',width,smooth:false});
for(const type of ['river','railway']){
  const spatial={...project,roads:project.roads.filter(r=>r.id!=='middle'),junctions:project.junctions.filter(j=>!j.roadIds.includes('middle')),cityObjects:[obstacle(`boundary:${type}`,type,[point(400,0),point(400,400)])]};
  assert.equal(api.extractPlanarBlocks(spatial).length,2,`${type} participates as a spatial boundary`);
}
console.log('PASS A: closed/open networks, actual connections, elevated roads, river and railway');

const area=api.createCityFacility({name:'跨街区校园',category:'education',facilityType:'大学',geometryMode:'area',points:rect(300,50,200,150)});
const anchor=api.createCityFacility({name:'市政府',category:'civic-culture',facilityType:'市政府',geometryMode:'point',points:[point(200,220)]});
project.cityFacilities=[area,anchor];
project.cityObjects=[{...obstacle('small-landmark','landmark',[point(700,200)]),geometry:{kind:'point',points:[point(700,200)]}}];
const original=JSON.stringify(project.cityFacilities),refs=api.facilityConstraints(project,blocks);
assert.equal(refs.filter(f=>f.facilityId===area.id).length,1);assert.equal(refs.find(f=>f.facilityId===area.id).blockIds.length,2);
assert.equal(refs.find(f=>f.facilityId===anchor.id).rule,'reserve-before-fill');assert.equal(refs.find(f=>f.facilityId==='small-landmark').rule,'preserve-anchor');
const pointLandmark=api.createCityFacility({name:'文化雕塑',category:'custom',facilityType:'文化地标',geometryMode:'point',points:[point(650,200)]});
assert.equal(api.facilityConstraints({...project,cityFacilities:[pointLandmark]},blocks).find(f=>f.facilityId===pointLandmark.id).rule,'preserve-anchor');
const left=blocks.find(b=>b.centroid.x<400),space=api.fillableSpace(project,left,refs);
assert(space.estimatedAreaSqm>50000&&space.estimatedAreaSqm<left.areaSqm);assert(space.areaFacilitySqm>10000&&space.areaFacilitySqm<20000);
const noAnchor=api.fillableSpace({...project,cityFacilities:[area]},left,api.facilityConstraints({...project,cityFacilities:[area]},blocks));
assert.equal(space.estimatedAreaSqm,noAnchor.estimatedAreaSqm,'point facilities never subtract fixed-radius land');
assert.equal(JSON.stringify(project.cityFacilities),original);
console.log('PASS B/C: complete cross-block area facility, point anchors, no fixed exclusion radius');

const state=api.blockPlanning(project);state.intents[left.id]={type:'residential',note:'保留中央绿地',updatedAt:'2026-11-24T00:00:00Z'};
const district=api.createDistrict(project,blocks.map(b=>b.id),'示例住宅片区');assert.equal(district.blockIds.length,2);
api.syncDetectedBlocks(project);assert(project.cityBlocks.some(b=>b.id===left.id));assert.equal(state.intents[left.id].note,'保留中央绿地');assert.equal(state.districts[0].blockIds.length,2);
assert.throws(()=>api.manualBlock([point(0,0),point(400,400),point(400,0),point(0,400)]));
const hand=api.manualBlock(rect(1200,0,300,400));assert.equal(hand.source,'manual');
const stamps=api.sourceStamps(project);project.blockDetectionCache={schemaVersion:1,sources:stamps,scans:[],blockSources:Object.fromEntries(project.cityBlocks.map(b=>[b.id,api.blockSourceHash(b,stamps)]))};
assert.equal(api.staleBlockIds(project).size,0);
const changed={...project,roads:project.roads.map(r=>r.id==='middle'?{...r,controls:r.controls.map(p=>({...p,x:p.x+20}))}:r)};
assert(api.staleBlockIds(changed).size>0);
const projection=api.detectionContext(project,{minX:0,maxX:800,minZ:0,maxZ:400});assert.equal(projection.roads[0].controls,project.roads[0].controls);assert.equal(projection.agentTasks.length,0);assert.equal(projection.blockPlanning,undefined);
console.log('PASS D/E: stable IDs and intent, district grouping, manual boundary, lazy source invalidation, bounded context');

const {pkg,task,binding}=await api.createBlockFillPackage(project,project.cityBlocks.map(b=>b.id),district.id);
const valid=await api.validatePackage(pkg,'task');assert.equal(valid.passed,true,JSON.stringify(valid));
assert.equal(binding.task.sourceTool,'builder');assert.equal(binding.task.taskType,'block-district-fill');assert.deepEqual(binding.task.permissions.objectIds,[]);
const context=JSON.parse(pkg.files['context.json']);assert.equal(context.objects.filter(o=>o.id===area.id).length,1);
assert.equal(JSON.parse(pkg.files['block-circulation-intent.json']).publicRoad,false);
assert(pkg.files['instructions.md'].includes('点状设施'));assert.equal(JSON.stringify(project.cityFacilities),original);
project.blockPlanning.tasks.push(task);assert.equal(await api.checkBlockTaskVersion(project,task),true);
const nextVersion={...project,cityFacilities:project.cityFacilities.map(f=>f.id===anchor.id?{...f,note:'新的设施要求'}:f)};
assert.equal(await api.checkBlockTaskVersion(nextVersion,task),false,'old tasks detect changed facilities');
const persisted=JSON.parse(JSON.stringify(project));assert.equal(persisted.blockPlanning.districts[0].name,'示例住宅片区');assert.equal(persisted.cityFacilities[0].id,area.id);

const right=project.cityBlocks.find(b=>b.centroid.x>400);
const object=(id,block,points,kind='building',facilityId)=>({id,kind:'object',label:id,geometry:[{kind:'polygon',points}],relations:[],nativeFormat:'citybuilder.v1',native:{id,blockId:block.id,fillKind:kind,...(facilityId?{facilityId}:{}),publicRoad:false},sourceTaskId:task.id,locked:false});
const change=(id,after,operationId,dependencies=[])=>({id,operationId,action:'add',objectId:after.id,kind:'object',after,originObjectIds:[],dependencies,note:'专项模拟成果'});
const additions=[change('reserve',object('reservation:civic',left,rect(170,190,60,60),'facility-reservation',anchor.id),'reserve-facilities'),change('build',object('building:right',right,rect(600,260,30,30)),`fill:${right.id}`)];
const resultPkg=await api.buildResultPackage(binding,additions,{resultId:'result:block-fill-example',summary:'设施预留及普通填充样例',mapVersion:'block-result-1'});
const result=JSON.parse(resultPkg.files['result.json']);
const review=await api.inspectBlockFillResult(project,task,result);assert.deepEqual(review.errors,[],JSON.stringify(review.errors));
const bad=structuredClone(result);bad.changes[1].kind='road';bad.changes[1].after.kind='road';
assert((await api.inspectBlockFillResult(project,task,bad)).errors.length>0,'public road mutation is rejected');
const invasion=structuredClone(result);invasion.changes[1].after.geometry[0].points=rect(405,260,20,30);
assert((await api.inspectBlockFillResult(project,task,invasion)).errors.some(e=>e.includes('走廊')),'physical road width is protected, not just the centerline');
const stale=await api.inspectBlockFillResult(nextVersion,task,result);assert(stale.errors.some(e=>e.includes('已改变')));
const main=await readFile('src/citybuilder/CityBuilder.ts','utf8'),renderer=await readFile('src/citybuilder/CityBuilderRenderer.ts','utf8');
assert(!/from ['"]\.\/Block(?:Detection|Planning|Workspace)['"]/.test(main));assert(main.includes("await import('./BlockWorkspace')"));assert(!renderer.includes('drawCityBlocks'));
console.log('PASS F: unified export/result validation, readonly public network, stale tasks, persistence, road-mode isolation');

// Minimal DOM lifecycle harness: no browser/game or user project required.
class Element {
  constructor(tag='DIV'){this.tagName=tag;this.children=new Map();this.classList={add(){},remove(){}};this.parentElement=null;}
  querySelector(selector){if(!this.children.has(selector))this.children.set(selector,new Element(selector==='canvas'?'CANVAS':'DIV'));return this.children.get(selector);}
  append(el){el.parentElement=this;}
  addEventListener(){} remove(){this.removed=true;}getBoundingClientRect(){return {left:0,top:0,width:800,height:600};}
  getContext(){return {setTransform(){}};}
}
globalThis.document={createElement:tag=>new Element(tag)};globalThis.window={devicePixelRatio:1,addEventListener(){}};
globalThis.ResizeObserver=class{observe(){}disconnect(){this.disconnected=true;}};
globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
const roadIdentity=project.roads,facilityIdentity=project.cityFacilities;let notifications=0;
const workspace=new api.BlockWorkspace(new Element(),{project:()=>project,camera:{viewBounds:()=>project.bounds},changed:()=>{notifications++;},save:async()=>true,close(){},toast(message,error){if(error)throw new Error(message);}});
assert.equal(project.roads,roadIdentity);assert.equal(project.cityFacilities,facilityIdentity);
workspace.selected=new Set(project.cityBlocks.map(b=>b.id));
await workspace.action('split-district');assert.equal(project.blockPlanning.districts.length,0);
workspace.undo();assert.equal(project.blockPlanning.districts.length,1,'one undo restores district grouping');
workspace.review={record:task,result,errors:[],selected:new Set(['reserve'])};
await workspace.acceptResult();assert.equal(project.blockPlanning.assets.length,1);assert.equal(project.blockPlanning.tasks.find(t=>t.id===task.id).status,'partial');
workspace.undo();assert.equal(project.blockPlanning.assets.length,0,'one undo restores partial result, receipt, task status');assert.equal(project.blockPlanning.tasks.find(t=>t.id===task.id).status,'exported');
await workspace.action('delete-task',{dataset:{id:task.id}});assert.equal(project.blockPlanning.tasks.length,0);workspace.undo();assert.equal(project.blockPlanning.tasks.length,1);
assert.equal(project.roads,roadIdentity);assert.equal(project.cityFacilities,facilityIdentity);assert(notifications>0);
workspace.dispose();assert.equal(workspace.abort.signal.aborted,true);assert.equal(workspace.canvas.width,1);assert.equal(workspace.observer.disconnected,true);
console.log('PASS lifecycle: enter/exit, district split/undo, partial result/undo, task delete/undo; road/facility references unchanged');
const packed=api.packBlockPlanning(project);assert.equal(packed.roads,project.roads);assert.equal(packed.cityBlocks,undefined);assert.equal(packed.blockPlanning,undefined);assert.equal(typeof packed.blockPlanningArchive,'string');
const restored=api.unpackBlockPlanning(packed);assert.equal(restored.cityBlocks.length,project.cityBlocks.length);assert.equal(restored.blockPlanning.districts[0].name,project.blockPlanning.districts[0].name);
const roadModeDefaults={...packed,cityBlocks:[],blockAssignments:[]};assert.equal(api.packBlockPlanning(roadModeDefaults).blockPlanningArchive,packed.blockPlanningArchive,'road-mode defaults cannot erase archived user intent');
const injected=JSON.parse(packed.blockPlanningArchive);injected.roads=[];assert.equal(api.unpackBlockPlanning({...packed,blockPlanningArchive:JSON.stringify(injected)}).roads,project.roads,'archive cannot replace public roads');
console.log('PASS storage: deferred block parsing, archive restoration, no duplicate city, public-road isolation');

await mkdir('artifacts/citybuilder-block-planning',{recursive:true});
await writeFile('artifacts/citybuilder-block-planning/task-example.json',JSON.stringify(pkg,null,2));
await writeFile('artifacts/citybuilder-block-planning/result-example.json',JSON.stringify(resultPkg,null,2));
await writeFile('artifacts/citybuilder-block-planning/task-example.zip',api.makeZip(pkg.files));
await writeFile('artifacts/citybuilder-block-planning/validation.json',JSON.stringify({passed:true,groups:['A','B/C','D/E','F','workspace lifecycle','lazy storage'],scope:'bounded fixtures and minimal DOM only; no real browser verification, full-city export or game build'},null,2));
