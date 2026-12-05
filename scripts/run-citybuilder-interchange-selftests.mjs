import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
const bundle=await build({stdin:{contents:`export * from './src/cityengineering/PackageFiles'; export * from './src/citybuilder/CityBuilder'; export * from './src/citybuilder/AgentTaskManagement'; export * from './src/citybuilder/types'; export * from './src/citybuilder/geometry'; export * from './src/citybuilder/RoadElevation'; export * from './src/citybuilder/RoadEditing'; export * from './src/citybuilder/InterchangePlanning'; export * from './src/citybuilder/ServiceJunctions'; export * from './src/citybuilder/JunctionBuilder'; export * from './src/citybuilder/SignalTiming'; export * from './src/citybuilder/AgentTasks'; export * from './src/citybuilder/EngineeringProtocolAdapter'; export * from './src/citybuilder/PlanningGeometry'; export * from './src/cityengineering/Protocol'; export * from './src/citybuilder/CrossingEngineering'; export { syncRoadStructures, recalculateRoadElevations, setRoadStructureElevation, resizeRoadStructure, detectStructureConflicts, auditRoadElevationAndStructures } from './src/citybuilder/RoadStructures'; export { resolveCrossingLayers, crossingLocationLabel, planMatchesCrossing, findInterchangePlanForCrossing } from './src/citybuilder/RoadDirections'; export { InterchangeWorkbench } from './src/citybuilder/InterchangeWorkbench';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,loader:{'.css':'empty'},logLevel:'silent'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const p=(x,z,y=0)=>({x,y,z});
const road=(id,a,b,presetId='expressway')=>({id,name:id,presetId,speedLimit:80,controls:[a,b].map(v=>({...v,mode:'corner',strength:.65})),nameRanges:[],speedRanges:[],elevationKeys:[]});
const actual=(project,road,t=.5)=>api.pointOnRoadAt(road,t).y+api.heightAt(project,road,t);
function fixture(){const project=api.createProject('立交规划验收草案');project.terrainBaseElevation=25;project.roads=[road('main',p(-600,0),p(600,0)),road('cross',p(0,-600),p(0,600),'secondary')];api.setRoadStructure(project.roads[0],'elevated',8);api.setRoadStructure(project.roads[1],'ground');return project;}
function recalc(project){project.crossings=[];for(let i=0;i<project.roads.length;i++)project.crossings.push(...api.detectCrossings(project,project.roads[i],project.roads.slice(i+1)));api.rebuildJunctions(project);}
const region=api.rectangleRegion(p(-200,-200),p(200,200));
let checks=0;async function check(name,work){try{await work();checks++;console.log('PASS '+name);}catch(e){console.error('FAIL '+name+'\n'+String(e?.message??e).slice(0,1200));process.exitCode=1;}}
await check('terrain-relative ground/elevated/tunnel and smooth anchors',()=>{const x=fixture(),r=x.roads[0];assert.equal(actual(x,x.roads[1]),25);assert.equal(actual(x,r),33);api.setRoadStructure(r,'tunnel',-7);assert.equal(actual(x,r),18);api.setRoadStructure(r,'elevated',8);r.elevationModel.anchors.push({id:'a',t:.5,height:16});assert.equal(actual(x,r),41);assert.ok(actual(x,r,.25)>33&&actual(x,r,.25)<41);});
await check('unequal elevations separate in either drawing order and across multiple layers',()=>{const x=fixture();recalc(x);assert.equal(x.junctions.length,0);assert.equal(x.crossings[0].elevationResolved,true);x.roads.reverse();recalc(x);assert.equal(x.junctions.length,0);api.setRoadStructure(x.roads[0],'elevated',16);recalc(x);assert.equal(x.junctions.length,0);assert.equal(Math.abs(actual(x,x.roads[0])-actual(x,x.roads[1])),8);});
await check('same level supports ordinary junction, pending decision, and a simple separation',()=>{const x=fixture();api.setRoadStructure(x.roads[0],'ground');recalc(x);assert.equal(x.junctions.length,1);x.crossings[0].decision='pending';api.rebuildJunctions(x);assert.equal(x.junctions.length,0);Object.assign(x.crossings[0],{decision:'separate',relation:'a-over',elevationResolved:false});api.rebuildJunctions(x);assert.equal(x.junctions.length,0);assert.equal(actual(x,x.roads[0])-actual(x,x.roads[1]),6);assert.ok(api.maxGrade(x,x.roads[0])<12);});
await check('two service roads use opposite one-way directions and independent terrain profiles',()=>{const x=fixture();api.applyRoadEdit(x,{kind:'parallel',roadId:'main',mode:'service',side:'both',offset:32,presetId:'secondary'});const services=x.roads.filter(r=>r.serviceRoad);assert.equal(services.length,2);assert.deepEqual(new Set(services.map(r=>r.travelDirection)),new Set(['forward','reverse']));assert.ok(services.every(r=>actual(x,r)===25));assert.ok(x.roadAssociations.every(a=>!a.follow));const before=JSON.stringify(services.map(r=>r.controls));x.roads[0].controls[1].z+=100;api.syncAssociatedRoads(x,new Set(['main']));assert.equal(JSON.stringify(services.map(r=>r.controls)),before);});
await check('paired service crossings form one managed wide junction with coordinated phases',()=>{const x=fixture();api.applyRoadEdit(x,{kind:'parallel',roadId:'main',mode:'service',side:'both',offset:40,presetId:'secondary'});recalc(x);assert.equal(x.junctions.length,2);assert.equal(x.serviceJunctionGroups.length,1);const g=x.serviceJunctionGroups[0];assert.equal(g.junctionIds.length,2);assert.ok(g.wideMedian>40);assert.deepEqual(api.buildJunctionSignalPlan(x,x.junctions[0]),api.buildJunctionSignalPlan(x,x.junctions[1]));});
await check('Movement list derives actual directed roads and recognizes continuous mainlines',()=>{const x=fixture(),plan=api.createInterchange(x,region);assert.equal(plan.ports.length,8);assert.equal(plan.movements.filter(m=>m.status==='existing').length,4);assert.equal(plan.movements.filter(m=>m.status==='undecided').length,8);x.roads.push({...road('oneway',p(-300,-200),p(300,200),'arterial'),travelDirection:'forward'});plan.roadIds.push('oneway');api.refreshInterchange(x,plan);assert.ok(plan.movements.length>12);assert.equal(plan.ports.filter(p=>p.roadId==='oneway'&&p.direction==='reverse').length,0);});
function planned(){const x=fixture(),plan=api.createInterchange(x,region);const source=api.portAt(x,'main',.4,'forward','entry'),target=api.portAt(x,'cross',.6,'forward','exit');const ref=api.addReference(x,plan,source,target,[p(-120,0),p(-80,40),p(-30,80),p(0,120)]);return{x,plan,ref};}
await check('reference paths do not become roads, junctions or midpoint connections',()=>{const{x,plan,ref}=planned();assert.equal(x.roads.length,2);assert.equal(x.connections.length,0);assert.equal(x.junctions.length,0);assert.ok(plan.references.some(r=>r.id===ref.id));assert.ok(plan.edges.every(e=>e.points.every(p=>p.y===0)));assert.equal(plan.movements.filter(m=>m.status==='reference').length,1);});
await check('preset completion preserves hand drawn and forbidden directions',()=>{const{x,plan,ref}=planned(),disabled=plan.movements.find(m=>m.status==='undecided');disabled.disabled=true;plan.presetId='cloverleaf';plan.completion='preset';api.refreshInterchange(x,plan);assert.equal(plan.movements.find(m=>m.id===disabled.id).status,'disabled');assert.equal(plan.references[0].id,ref.id);assert.ok(plan.movements.some(m=>m.status==='preset'));plan.presetId='diamond';api.refreshInterchange(x,plan);assert.equal(plan.references.length,1);assert.equal(plan.movements.find(m=>m.id===disabled.id).disabled,true);});
await check('explicit branch and merge share directed ReferenceEdges; crossing alone never joins',()=>{const{x,plan,ref}=planned();const split=api.splitReferenceEdge(plan,ref.edgeIds[0],.5),prefix=[split.before],suffix=[split.after];const branch=api.addReference(x,plan,ref.source,api.portAt(x,'cross',.35,'reverse','exit'),[p(-80,30),p(-20,-70)],prefix);assert.equal(branch.edgeIds[0],ref.edgeIds[0]);api.addReference(x,plan,api.portAt(x,'main',.7,'reverse','entry'),ref.target,[p(200,0),p(50,70)],[],suffix);assert.equal(plan.references.length,3);assert.ok(plan.references.filter(r=>r.edgeIds.includes(split.after)).length===2);assert.deepEqual(api.validateInterchanges(x),[]);assert.equal(x.connections.length,0);});
await check('deleting a reference restores undecided without disabling, including after refresh',()=>{const{x,plan,ref}=planned();plan.completion='preset';plan.presetId='cloverleaf';api.deleteReference(plan,ref.id);api.refreshInterchange(x,plan);assert.equal(plan.references.length,0);assert.ok(plan.movements.some(m=>m.unplanned&&m.status==='undecided'&&!m.disabled));});
await check('deleted roads retain invalid references; rebinding retains the authored shape',()=>{const{x,plan,ref}=planned(),points=JSON.stringify(api.referencePoints(plan,ref));x.roads=x.roads.filter(r=>r.id!=='main');api.refreshInterchange(x,plan);assert.ok(ref.invalid);assert.equal(JSON.stringify(api.referencePoints(plan,ref)),points);const replacement=road('main-new',p(-600,20),p(600,20));x.roads.push(replacement);plan.roadIds.push(replacement.id);api.rebindReference(x,plan,ref.id,api.portAt(x,replacement.id,.4,'forward','entry'),ref.target);assert.equal(plan.references.find(r=>r.id===ref.id).source.roadId,replacement.id);assert.ok(api.referencePoints(plan,plan.references.find(r=>r.id===ref.id)).some(p=>p.x===-80&&p.z===40));});
await check('JSON round trip preserves all planning IDs, edges and versions',()=>{const{x,plan}=planned();const copy=JSON.parse(JSON.stringify(x));assert.equal(JSON.stringify(copy.interchangePlans[0]),JSON.stringify(plan));assert.deepEqual(api.validatePlanningProject(copy),[]);});
await check('uniform Agent package includes exact ports, forbidden movements and graph, with valid integrity',async()=>{const{x,plan}=planned();plan.presetId='cloverleaf';plan.completion='preset';plan.movements.find(m=>m.status==='undecided').disabled=true;api.refreshInterchange(x,plan);const task=api.createInterchangeTask(x,plan),files=await api.buildTaskFiles(x,task);const validation=await api.validatePackage({files},'task');assert.equal(validation.passed,true,validation.errors.join('\n'));const body=JSON.parse(files['task.json']),op=body.operations.find(o=>o.parameters?.interchangePlan);assert.equal(op.parameters.interchangePlan.references.length,1);assert.ok(body.constraints.some(c=>c.kind==='no-connect'));assert.match(files['instructions.md'],/禁用/);assert.match(files['preview.svg'],/#65efc1/);if(process.argv.includes('--artifacts')){await mkdir('artifacts/citybuilder-interchange/task',{recursive:true});for(const[name,content]of Object.entries(files))await writeFile('artifacts/citybuilder-interchange/task/'+name,api.packageFileBytes(name,content));await writeFile('artifacts/citybuilder-interchange/project.json',JSON.stringify(x,null,2));await writeFile('artifacts/citybuilder-interchange/task.zip',api.makeZip(files));}});
await check('same-level ordinary crossings default flat with junctions (highways stay pending), no modal, and each sidebar choice remains reversible',()=>{
 const x=api.createProject(),before=structuredClone(x);x.roads=[road('drawn',p(-500,0),p(500,0),'arterial'),...[-200,0,200].map((z,i)=>road('street'+i,p(z,-400),p(z,400),'secondary'))];recalc(x);
 let modalCalls=0;const builder=Object.assign(Object.create(api.CityBuilder.prototype),{project:x,showModal(){modalCalls++;},record(){},updateAll(){},toast(){}});
 builder.promptCrossingDecision(before);assert.equal(modalCalls,0);assert.equal(x.crossings.length,3);assert.ok(x.crossings.every(c=>c.decision==='flat'));assert.equal(x.junctions.length,3);
 const id=x.crossings[1].id;builder.leaveCrossingUnconnected(id);assert.equal(x.junctions.length,2);assert.equal(x.crossings.filter(c=>c.decision==='pending').length,1);
 builder.setCrossingRelation('same',id);assert.equal(x.crossings.find(c=>c.id===id).decision,'flat');assert.equal(x.junctions.length,3);
 builder.setCrossingRelation('a-over',id);assert.equal(x.crossings.find(c=>c.id===id).decision,'separate');assert.equal(x.junctions.length,2);
 builder.leaveCrossingUnconnected(id);assert.equal(x.crossings.find(c=>c.id===id).decision,'pending');assert.equal(x.junctions.length,2);
 const hwBefore=structuredClone(x);x.roads.push(road('hw',p(-500,250),p(500,250),'highway'));recalc(x);builder.promptCrossingDecision(hwBefore);
 assert.ok(x.crossings.filter(c=>c.roadA==='hw'||c.roadB==='hw').every(c=>c.decision==='pending'));assert.equal(x.junctions.length,2);
});
await check('task deletion removes all active lists and bindings but retains accepted geometry and receipts',async()=>{
 const{x,plan,ref}=planned(),task=api.createInterchangeTask(x,plan),binding=await api.bindBuilderTask(x,task);x.engineeringWorkspace={bindings:[binding],results:[],receipts:[{taskId:task.id,id:'audit-retained'}]};
 const before=structuredClone(x),roads=JSON.stringify(x.roads),graph=JSON.stringify(plan.references);assert.equal(api.removeBuilderTask(x,task.id),true);assert.equal(x.agentTasks.length,0);assert.equal(x.engineeringWorkspace.bindings.length,0);assert.equal(plan.taskIds.length,0);assert.equal(x.engineeringWorkspace.receipts.length,1);assert.equal(JSON.stringify(x.roads),roads);assert.equal(JSON.stringify(plan.references),graph);
 Object.assign(x,before);assert.equal(x.agentTasks[0].id,task.id);assert.equal(x.interchangePlans[0].references[0].id,ref.id);assert.equal(x.engineeringWorkspace.bindings.length,1);
});
await check('interchange supports naming, clearing/modifying configured movements, deleting plans and pruning empty plans',()=>{
 const{x,plan,ref}=planned();
 assert.equal(api.renameInterchange(plan,'人民路立交',x),'人民路立交');
 assert.equal(plan.name,'人民路立交');
 const task=api.createInterchangeTask(x,plan);assert.equal(task.title,'人民路立交');
 api.renameInterchange(plan,'中山互通',x);assert.equal(task.title,'中山互通');
 const m=plan.movements.find(v=>v.referencePathId===ref.id);assert.ok(m);
 m.disabled=true;api.refreshInterchange(x,plan);
 assert.equal(api.clearInterchangeMovement(x,plan,m.id),true);
 assert.equal(plan.references.length,0);
 assert.equal(plan.movements.find(v=>v.id===m.id).status,'undecided');
 assert.equal(plan.movements.find(v=>v.id===m.id).disabled,false);
 const emptyPlan=api.createInterchange(x,region);
 assert.equal(api.isEmptyInterchangePlan(emptyPlan,x),true);
 const pruned=api.pruneEmptyInterchangePlans(x);
 assert.ok(pruned.includes(emptyPlan.id));
 assert.equal(x.interchangePlans.some(p=>p.id===emptyPlan.id),false);
 recalc(x);x.crossings[0].relation='agent';x.crossings[0].decision='agent';
 assert.equal(api.deleteInterchangePlan(x,plan.id),true);
 assert.equal(x.interchangePlans.some(p=>p.id===plan.id),false);
 assert.equal(x.crossings[0].relation,'same');assert.equal(x.crossings[0].decision,'pending');
 assert.equal(x.agentTasks[0].interchangePlanId,undefined);
});
await check('co-planar +8m expressway southern interchange separates smoothly as editable RoadStructureUnit without breaking other segments or agent mode',async()=>{
 const x=api.createProject('同高高架南侧立交验收草案');
 x.terrainBaseElevation=25;
 const linjiang=road('linjiang',p(0,-900),p(0,100),'expressway');linjiang.name='临江快速路';
 const erhuan=road('erhuan',p(-600,40),p(600,40),'expressway');erhuan.name='二环线';
 api.setRoadStructure(linjiang,'elevated',8);
 api.setRoadStructure(erhuan,'elevated',8);
 x.roads=[linjiang,erhuan];
 recalc(x);
 assert.equal(x.crossings.length,1);
 assert.ok(x.crossings[0].tA>=0.90,'Expected southern crossing near road end');
 x.crossings[0].relation='agent';x.crossings[0].decision='agent';x.crossings[0].kind='agent';
 const region=api.rectangleRegion(p(-160,-120),p(160,200));
 const plan=api.createInterchange(x,region,[linjiang.id,erhuan.id]);plan.name='南侧枢纽立交';
 const sep=api.applyLocalCrossingSeparation(x,x.crossings[0],{strategy:'lift-A',clearance:6.5,preserveAgentMode:true});
 assert.ok(sep.delta>=6.4,'Separated clearance should satisfy 6.5m');
 assert.equal(sep.upperRoadId,linjiang.id);
 assert.equal(linjiang.elevationModel.anchors.length,0,'Should create smooth RoadStructureUnit instead of elevationModel anchors');
 assert.equal(x.crossings[0].relation,'agent','Preserve agent interchange relation');
 assert.equal(plan.preferredUpperRoadId,linjiang.id);
 const localUnit=(x.roadStructures??[]).find(u=>u.roadId===linjiang.id&&!api.isFullSpanBaseUnit(u));
 assert.ok(localUnit,'Expected localized RoadStructureUnit on 临江快速路');
 assert.equal(localUnit.manualRelativeHeight,14.5);
 assert.equal(api.detectStructureConflicts(x,linjiang.id).length,0,'Full-span +8m base must not conflict with localized overpass unit');
 // Unrelated north section must remain cleanly at terrain 25 + 8 = 33m
 assert.ok(Math.abs(actual(x,linjiang,0.1)-33)<0.05);
 assert.ok(Math.abs(actual(x,erhuan,0.5)-33)<0.05);
 // Ramp points along [transitionStartT, startT] must rise smoothly and monotonically from +8m to +14.5m
 const r0=actual(x,linjiang,localUnit.transitionStartT);
 const r1=actual(x,linjiang,localUnit.transitionStartT+(localUnit.startT-localUnit.transitionStartT)*0.25);
 const r2=actual(x,linjiang,localUnit.transitionStartT+(localUnit.startT-localUnit.transitionStartT)*0.50);
 const r3=actual(x,linjiang,localUnit.transitionStartT+(localUnit.startT-localUnit.transitionStartT)*0.75);
 const r4=actual(x,linjiang,localUnit.startT);
 assert.ok(r0>=32.99&&r0<r1&&r1<r2&&r2<r3&&r3<r4&&Math.abs(r4-39.5)<0.05,`Ramp must smoothly Hermite-rise: ${[r0,r1,r2,r3,r4].join(',')}`);
 // Rebuilding infrastructure keeps agent mode, preferredUpperRoadId, and structure unit intact
 api.rebuildLocalEngineering(x,new Set([linjiang.id,erhuan.id]));
 assert.equal(x.crossings[0].relation,'agent');
 assert.equal(api.resolveCrossingLayers(x,x.crossings[0]).upperRoad?.id,linjiang.id);
 // User fine-tunes RoadStructure elevation & transition length directly in Road Structures
 api.setRoadStructureElevation(x,linjiang.id,localUnit.id,{relativeHeight:16.0,transitionLengthMeters:220});
 assert.ok(Math.abs(actual(x,linjiang,x.crossings[0].tA)-41.0)<0.05);
 assert.ok((localUnit.startT-localUnit.transitionStartT)*1000>=200,'Custom 220m transition should apply');
 assert.ok(Math.abs(actual(x,linjiang,0.1)-33)<0.05);
 // Switching to local underpass on co-planar +8m elevated road lowers smoothly from +8m down to +1.5m
 const dip=api.applyLocalCrossingSeparation(x,x.crossings[0],{strategy:'lower-A',clearance:6.5,preserveAgentMode:true});
 assert.ok(dip.yA<=26.6&&dip.delta>=6.4,`Expected smooth underpass dip below +8m erhuan, got yA=${dip.yA}`);
 assert.ok(Math.abs(actual(x,linjiang,0.1)-33)<0.05);
});
await check('two crossings between the same two roads create independent north and south interchange plans and elevations',async()=>{
 const x=api.createProject('南北双立交验收草案');
 x.terrainBaseElevation=25;
 const linjiang=road('linjiang',p(0,-900),p(0,900),'expressway');linjiang.name='临江快速路';
 const erhuan={
  id:'erhuan',name:'二环线',presetId:'expressway',speedLimit:80,nameRanges:[],speedRanges:[],elevationKeys:[],
  controls:[p(-500,-600),p(500,-600),p(500,600),p(-500,600)].map(v=>({...v,mode:'corner',strength:.65})),
 };
 api.setRoadStructure(linjiang,'elevated',8);
 api.setRoadStructure(erhuan,'elevated',8);
 x.roads=[linjiang,erhuan];
 recalc(x);
 assert.equal(x.crossings.length,2,'Expected two distinct crossings between 临江快速路 and 二环线');
 const crossNorth=x.crossings.find(c=>c.point.z<0),crossSouth=x.crossings.find(c=>c.point.z>0);
 assert.ok(crossNorth&&crossSouth&&crossNorth.id!==crossSouth.id);
 assert.equal(api.crossingLocationLabel(x,crossNorth),'北侧');
 assert.equal(api.crossingLocationLabel(x,crossSouth),'南侧');
 crossNorth.relation='agent';crossNorth.decision='agent';crossNorth.kind='agent';
 crossSouth.relation='agent';crossSouth.decision='agent';crossSouth.kind='agent';
 const wb=Object.assign(Object.create(api.InterchangeWorkbench.prototype),{
  host:{project:()=>x},
 });
 const planNorth=wb.ensurePlanForCrossing(crossNorth);planNorth.note='北立交独立设计';
 const planSouth=wb.ensurePlanForCrossing(crossSouth);planSouth.note='南立交独立设计';
 assert.notEqual(planNorth.id,planSouth.id,'Two crossings between the same roads must not share one InterchangePlan');
 assert.equal(planNorth.crossingId,crossNorth.id);
 assert.equal(planSouth.crossingId,crossSouth.id);
 assert.ok(planNorth.name.includes('北侧')&&planSouth.name.includes('南侧'));
 assert.equal(api.findInterchangePlanForCrossing(x,crossNorth)?.id,planNorth.id);
 assert.equal(api.findInterchangePlanForCrossing(x,crossSouth)?.id,planSouth.id);
 api.applyLocalCrossingSeparation(x,crossNorth,{strategy:'lift-B',clearance:6.5,preserveAgentMode:true});
 api.applyLocalCrossingSeparation(x,crossSouth,{strategy:'lift-A',clearance:6.5,preserveAgentMode:true});
 assert.equal(planNorth.preferredUpperRoadId,erhuan.id);
 assert.equal(planSouth.preferredUpperRoadId,linjiang.id);
 assert.equal(api.resolveCrossingLayers(x,crossNorth).upperRoad?.id,erhuan.id);
 assert.equal(api.resolveCrossingLayers(x,crossSouth).upperRoad?.id,linjiang.id);
 assert.ok(Math.abs(actual(x,linjiang,crossNorth.tA)-33)<0.05,'North crossing leaves 临江快速路 at +8m');
 assert.ok(Math.abs(actual(x,linjiang,crossSouth.tA)-39.5)<0.05,'South crossing lifts 临江快速路 to +14.5m');
 assert.ok(Math.abs(actual(x,erhuan,crossNorth.tB)-39.5)<0.05,'North crossing lifts 二环线 to +14.5m');
 assert.ok(Math.abs(actual(x,erhuan,crossSouth.tB)-33)<0.05,'South crossing leaves 二环线 at +8m');
 // Deleting North interchange plan only affects North crossing, keeping South agent plan intact
 assert.equal(api.deleteInterchangePlan(x,planNorth.id),true);
 assert.equal(crossNorth.relation,'same');
 assert.equal(crossSouth.relation,'agent');
 assert.equal(api.findInterchangePlanForCrossing(x,crossSouth)?.id,planSouth.id);
});
await check('narrow (<35m) and corridor-less dual service roads stay distinct junctions with clean outer-only stop lines and lane arrows',()=>{
 // 1) Narrow dual service roads (offset 14m -> 28m < 35m apart) crossing an urban road must NOT merge into 1 junction
 const xNarrow=fixture();
 api.applyRoadEdit(xNarrow,{kind:'parallel',roadId:'main',mode:'service',side:'both',offset:14,presetId:'service'});
 recalc(xNarrow);
 assert.equal(xNarrow.junctions.length,2,'28m apart service junctions must stay separate');
 assert.equal(xNarrow.serviceJunctionGroups.length,1);
 const grp=xNarrow.serviceJunctionGroups[0];
 const j0=xNarrow.junctions.find(j=>j.id===grp.junctionIds[0]),j1=xNarrow.junctions.find(j=>j.id===grp.junctionIds[1]);
 const dx=j1.point.x-j0.point.x,dz=j1.point.z-j0.point.z,l2=Math.max(1,dx*dx+dz*dz);
 const interiorCrossStopsOrArrows=xNarrow.markings.filter(m=>{
  if(m.roadId!=='cross'||!['stop-line','arrow'].includes(m.kind))return false;
  const t=((m.position.x-j0.point.x)*dx+(m.position.z-j0.point.z)*dz)/l2;
  return t>0.02&&t<0.98;
 });
 assert.equal(interiorCrossStopsOrArrows.length,0,'no interior stop lines or overlapping arrows inside narrow central gap');
 // Editing lane plan on one junction preserves interior marking suppression
 api.applyJunctionLanePlans(xNarrow,j0,j0.approaches.map(a=>a.laneMovements));
 const afterLaneEdit=xNarrow.markings.filter(m=>{
  if(m.roadId!=='cross'||!['stop-line','arrow'].includes(m.kind))return false;
  const t=((m.position.x-j0.point.x)*dx+(m.position.z-j0.point.z)*dz)/l2;
  return t>0.02&&t<0.98;
 });
 assert.equal(afterLaneEdit.length,0);
 assert.deepEqual(api.validatePlanningProject(xNarrow),[]);

 // 2) Corridor-less serviceRoad tags (like migrated 临江辅路 without expresswayCorridors) still form ServiceJunctionGroup cleanly
 const xLj=api.createProject('临江辅路平交');
 const mainLj={...road('lj-main',p(-600,0),p(600,0),'expressway')};api.setRoadStructure(mainLj,'elevated',8);
 const svcL={...road('lj-l',p(-600,-24),p(600,-24),'service'),travelDirection:'reverse',serviceRoad:{corridorId:'corridor:lj-main',mainRoadId:'lj-main',side:'left'}};
 const svcR={...road('lj-r',p(-600,24),p(600,24),'service'),travelDirection:'forward',serviceRoad:{corridorId:'corridor:lj-main',mainRoadId:'lj-main',side:'right'}};
 const crossCity=road('city-street',p(0,-300),p(0,300),'secondary');
 xLj.roads=[mainLj,svcL,svcR,crossCity];
 recalc(xLj);
 assert.equal(xLj.junctions.length,2,'both service roads form flat junctions with ordinary city road while elevated mainline stays separated');
 assert.equal(xLj.serviceJunctionGroups.length,1,'must link paired service junctions even without expresswayCorridors');
 assert.deepEqual(api.buildJunctionSignalPlan(xLj,xLj.junctions[0]),api.buildJunctionSignalPlan(xLj,xLj.junctions[1]));
 assert.deepEqual(api.validatePlanningProject(xLj),[]);
});
if(process.argv.includes('--artifacts')){const x=api.createProject('多交汇侧栏验收草案');x.roads=[-200,0,200].map((z,i)=>road('street'+i,p(z,-300),p(z,300),'secondary'));await writeFile('artifacts/citybuilder-interchange/multi-crossing-project.json',JSON.stringify(x,null,2));}
console.log(JSON.stringify({passed:!process.exitCode,checks},null,2));
