import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import { build } from 'esbuild';
const bundle=await build({stdin:{contents:`export * from './src/citybuilder/ProjectStore';export * from './src/editor/CityEditingKernel';export * from './src/world/city/CityMapData';export * from './src/citybuilder/RoadsideIntent';export * from './src/citybuilder/CrossingEngineering';export * from './src/citybuilder/CityObjects';export * from './src/cityengineering/Protocol';export * from './src/cityengineering/Archive';export * from './src/citybuilder/ExpresswayBuilder';export * from './src/citybuilder/MainServiceConnectionSystem';export * from './src/citybuilder/RoadElevation';export * from './src/citybuilder/CityPackageExport';export * from './src/citybuilder/CityPlanningAudit';export * from './src/citybuilder/RoadStructures';export * from './src/citybuilder/JunctionBuilder';export * from './src/citybuilder/RoadNaming';export * from './src/citybuilder/RoadEditing';export * from './src/citybuilder/BuilderMapDraft';export * from './src/citybuilder/geometry';export * from './src/citybuilder/types';export * from './src/world/city/CityRoadNetwork';export * from './src/world/city/RoadSignData';export * from './src/citybuilder/EngineeringProtocolAdapter';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const point=(x,z,y=0)=>({x,y,z,mode:'corner',strength:.65});
const road=(id,z=0,y=0)=>({id,name:id,presetId:'expressway',speedLimit:80,travelDirection:'forward',controls:[point(0,z,y),point(1500,z,y)],nameRanges:[],speedRanges:[],elevationKeys:[]});
const fixture=()=>{const p=api.createProject();p.roads=[road('main',0,8),{...road('service',40),presetId:'secondary',speedLimit:40}];return p;};
const checks=[];async function check(name,fn){try{await fn();checks.push(name);}catch(e){console.error('FAILED',name,(e&&e.stack?e.stack:String(e)).slice(0,2500));process.exit(1);}}
await check('四种主线结构明确记录，双向分离道路独立且无虚假端点连接',()=>{for(const structure of ['elevated','ground','sunken','tunnel']){const p=fixture();api.buildExpressway(p,{kind:'mainline',roadId:'main',structure,height:structure==='elevated'?8:structure==='ground'?0:-6,divided:true,gap:22});assert.equal(p.roads.length,3);assert.equal(p.expresswayCorridors[0].routes.length,2);assert.equal(p.connections.length,0);assert.equal(p.roads[0].structureRanges[0].structure,structure);assert.equal(p.roads[2].travelDirection,'reverse');assert.deepEqual(api.validatePlanningProject(p),[]);}});
await check('高架、下沉和隧道平顺转换到地面，过短引道原子拒绝',()=>{for(const y of [8,-6]){const p=fixture();p.roads[0].controls.forEach(c=>c.y=y);api.buildExpressway(p,{kind:'transition',roadId:'main',start:.2,end:.6,height:0,structure:'ground'});const r=p.roads.find(r=>r.id==='main');assert.equal(r.controls[0].y,y);assert.equal(r.controls.at(-1).y,0);assert.ok(r.controls.some(c=>c.y!==y&&c.y!==0));}const p=fixture(),before=JSON.stringify(p);assert.throws(()=>api.buildExpressway(p,{kind:'transition',roadId:'main',start:.2,end:.21,height:0,structure:'ground'}));assert.equal(JSON.stringify(p),before);});
await check('单侧双侧辅路、间断和独立命名，关联可跟随也可独立编辑',()=>{const p=fixture();api.buildExpressway(p,{kind:'service',roadId:'main',side:'both',offset:36,width:7,height:0,presetId:'secondary',start:0,end:1,gaps:[[.4,.5]],connections:[]});assert.equal(p.roads.length,6);assert.equal(p.roadAssociations.length,4);assert.ok(p.roads.slice(2).every(r=>r.controls.every(c=>c.y===0)&&r.roadNameId!==p.roads[0].roadNameId));const target=p.roads[2];target.controls[2].x+=4;api.syncAssociatedRoads(p,new Set(['main']));assert.equal(p.roadAssociations.find(a=>a.targetRoadId===target.id).follow,false);});
await check('独立上下桥匝道具有精确端点、方向、分合流拓扑与独立名称',()=>{for(const movement of ['on','off','pair']){const p=fixture();api.buildExpressway(p,{kind:'ramp',roadId:'main',targetRoadId:'service',mainT:movement==='on'?.75:.25,targetT:movement==='on'?.35:.65,direction:'forward',movement,side:'right'});assert.deepEqual(api.validatePlanningProject(p),[]);const ramps=p.roads.filter(r=>r.presetId==='ramp');assert.equal(ramps.length,movement==='pair'?2:1);assert.ok(ramps.every(r=>r.roadNameId!==p.roads.find(r=>r.id==='main').roadNameId));assert.ok(p.connections.some(c=>c.kind==='merge'));assert.ok(p.connections.some(c=>c.kind==='diverge'));}});
await check('真实共用区段只有一份几何，路线引用同一对象，删除不误删整条走廊',()=>{const p=fixture();api.buildExpressway(p,{kind:'shared',roadId:'main',targetRoadId:'service',start:.35,end:.65,targetStart:.35,targetEnd:.65,transitionLength:250});assert.deepEqual(api.validatePlanningProject(p),[]);const corridor=p.expresswayCorridors[0],shared=corridor.sharedSections[0];assert.equal(p.roads.filter(r=>r.id===shared.roadId).length,1);assert.ok(shared.routeIds.every(id=>corridor.routes.find(r=>r.id===id).roadIds.includes(shared.roadId)));const count=p.roads.length;api.applyRoadEdit(p,{kind:'delete-range',roadId:shared.roadId,start:.3,end:.7});assert.ok(p.roads.length>=count);assert.ok(p.roads.some(r=>r.presetId==='expressway'));assert.ok(!p.connections.some(c=>!p.roads.some(r=>r.id===c.fromRoadId)||!p.roads.some(r=>r.id===c.toRoadId)));});
await check('命名跨越显式连接，锚点明确选择分支，不纳入其他分支',()=>{const p=api.createProject();p.roads=[{...road('a'),controls:[point(0,0),point(100,0)]},{...road('b'),controls:[point(100,0),point(200,0)]},{...road('turn'),controls:[point(100,0),point(100,100)]}];p.connections=[{id:'ab',fromRoadId:'a',fromEnd:'end',toRoadId:'b',toEnd:'start',explicit:true},{id:'at',fromRoadId:'a',fromEnd:'end',toRoadId:'turn',toEnd:'start',explicit:true}];const path=api.writeNamingPath(p,'人民路',[{roadId:'a',t:0},{roadId:'b',t:1}]);assert.deepEqual(path.steps.map(s=>s.roadId),['a','b']);assert.notEqual(api.roadNameAt(p,p.roads[2]),'人民路');const turn=api.namingSteps(p,[{roadId:'a',t:0},{roadId:'turn',t:1}]);assert.deepEqual(turn.map(s=>s.roadId),['a','turn']);api.writeNamingPath(p,'人民路',[{roadId:'a',t:.3},{roadId:'b',t:.7}],path.id,path.nameId);assert.equal(p.namingPaths[0].steps[0].start,.3);api.applyRoadEdit(p,{kind:'split',roadId:'a',start:.5});assert.ok(p.roads.filter(r=>r.id==='a'||r.parentRoadId==='a').every(r=>r.nameRanges.length));});
await check('道路名称导出后由游戏路网和指路标志共用同一注册表',()=>{const p=fixture();api.writeNamingPath(p,'快速路甲',[{roadId:'main',t:0},{roadId:'main',t:1}]);api.addGuideSign(p,'service','main',.5);const map=api.builderMapDraft(p),network=api.buildCityRoadNetwork(map);assert.equal(network.segments.find(s=>s.id==='main').name,'快速路甲');assert.equal(api.resolveSignContent(map.signs[0],map.roadNames).destinations[0].name,'快速路甲');assert.equal(JSON.stringify(api.builderMapDraft(JSON.parse(JSON.stringify(p)))),JSON.stringify(map));});
await check('跨河和跨铁路桥隧范围、双端接口及统一 Agent 成果导入',async()=>{
  for(const type of ['river','railway'])for(const form of ['bridge','tunnel']){
    const p=fixture(),obstacle=api.createCityObject(type,[point(750,-100),point(750,100)]);p.cityObjects.push(obstacle);const geometry=JSON.stringify(p.roads[0].controls);
    const taskId=await api.createCrossingEngineering(p,{roadId:'main',obstacleId:obstacle.id,form,start:.25,end:.75,clearance:6,note:'保护被跨越对象，Agent 自行设计。'});
    assert.equal(JSON.stringify(p.roads.find(r=>r.id==='main').controls),geometry);
    const task=p.agentTasks.find(t=>t.id===taskId),binding=p.engineeringWorkspace.bindings.find(b=>b.task.taskId===taskId);assert.equal(task.engineeringIntent.form,form);assert.equal(task.engineeringIntent.startT,.25);assert.equal(task.scope.ports.length,2);
    const pkg=await api.buildTaskPackage(binding);assert.equal((await api.validatePackage(pkg,'task')).passed,true);assert.ok(binding.task.constraints.some(c=>c.objectIds.includes(obstacle.id)&&c.kind==='must-preserve'));
    const work=p.engineering.find(w=>w.taskId===taskId);assert.equal(work.kind,form);assert.equal(work.endT,.75);const native={...work,agentTask:false};
    const after=api.builderProtocolObject(p,'engineering',native);after.sourceTaskId=taskId;after.originalObjectId=work.id;
    const edit={id:'bridge:finish',operationId:binding.task.operations.find(o=>o.kind==='update').id,action:'update',objectId:work.id,kind:'engineering',beforeHash:binding.task.baseline.objects[work.id],after,originObjectIds:[work.id],dependencies:[],note:'Agent 返回工程成果'};
    const response=await api.importResultPackage(await api.buildResultPackage(binding,[edit],{resultId:'bridge:result',summary:'工程成果',mapVersion:'next'}));
    const staged=await api.stageBuilderResult(p,binding,response,new Set([edit.id]));assert.equal(staged.engineering.find(w=>w.id===work.id).agentTask,false);assert.deepEqual(staged.cityObjects,p.cityObjects);
    api.rebuildWaterCrossings(staged);assert.equal(staged.engineering.find(w=>w.id===work.id).startT,.25);
  }
});
await check('默认铁路双线只有一个逻辑对象，两条精确平行股道和可配置间距',()=>{
  const railway=api.createCityObject('railway',[point(0,0),point(200,0)]);assert.equal(railway.trackCount,2);const tracks=api.railwayTracks(railway);assert.equal(tracks.length,2);assert.ok(Math.abs(Math.hypot(tracks[0][0].x-tracks[1][0].x,tracks[0][0].z-tracks[1][0].z)-4.5)<1e-9);railway.trackSpacing=6;assert.ok(Math.abs(api.railwayTracks(railway)[1][0].z-api.railwayTracks(railway)[0][0].z)===6);railway.trackCount=1;assert.equal(api.railwayTracks(railway).length,1);
});
await check('拆分、合并与移除命名范围保留单一注册表和剩余名称',()=>{
  const p=fixture();const path=api.writeNamingPath(p,'滨江路',[{roadId:'main',t:0},{roadId:'main',t:1}]);api.splitNamingPath(p,path.id,{roadId:'main',t:.5});assert.equal(p.namingPaths.length,2);assert.ok(p.namingPaths.every(n=>n.nameId===path.nameId));api.mergeSameNamePaths(p,p.namingPaths[0].id);assert.equal(p.namingPaths.length,1);const named=p.namingPaths[0];api.writeNamingPath(p,'滨江路',[{roadId:'main',t:.25},{roadId:'main',t:.75}],named.id,named.nameId);assert.notEqual(api.roadNameAt(p,p.roads[0],.1),'滨江路');assert.equal(api.roadNameAt(p,p.roads[0],.5),'滨江路');api.applyRoadEdit(p,{kind:'delete-range',roadId:'main',start:.4,end:.6});assert.equal(p.namingPaths.length,2);assert.ok(p.roads.filter(r=>r.presetId==='expressway').every(r=>r.nameRanges.some(n=>n.name==='滨江路')));
});
await check('路侧只记录意图：默认双侧灯，树和绿带默认关闭，不生成灯对象',async()=>{
  const p=fixture();for(const road of p.roads){const intent=api.roadsideIntent(road);assert.equal(intent.lighting.enabled,true);assert.equal(intent.lighting.side,'both');assert.equal(intent.trees.enabled,false);assert.equal(intent.greenBelt.enabled,false);}
  p.streetlights=[{id:'old-auto',roadId:'main',position:point(0,0),heading:0,side:'right',source:'auto',locked:false},{id:'manual-keep',roadId:'main',position:point(0,0),heading:0,side:'right',source:'manual',locked:true}];p.roadsideIntentVersion=1;p.roads[0].lightSide='right';p.roads[0].lightingEnabled=false;p.roads[0].lightingCustomized=true;p.roads[0].lightSpacing=90;api.migrateRoadsideIntent(p);assert.equal(p.roads[0].lightSide,'both');assert.equal(p.roads[0].lightingEnabled,true);assert.equal(p.roads[0].lightSpacing,45);assert.deepEqual(p.streetlights,[]);assert.equal(api.migrateRoadsideIntent(p),false);
  api.buildExpressway(p,{kind:'mainline',roadId:'main',structure:'elevated',height:8,divided:true,gap:22});assert.equal(p.streetlights.length,0);
  const road=p.roads.find(r=>r.id==='main');road.lightingEnabled=false;road.lightingCustomized=true;road.roadsideTrees={enabled:true,side:'both',spacing:15};road.greenBelt={enabled:true,side:'left',width:3};
  const snapshot=await api.builderSnapshot(p);assert.equal(snapshot.presets.roadsideByRoad.main.lighting.enabled,false);assert.equal(snapshot.presets.roadsideByRoad.main.trees.enabled,true);assert.equal(snapshot.presets.roadsideByRoad.main.greenBelt.width,3);assert.equal(api.builderMapDraft(p).roads.find(r=>r.id==='main').streetlights,false);
});
await check('游戏 Editor 拦截不同名称道路的静默合并，明确统一名称后可合并',()=>{
  const editor=new api.CityEditingKernel(api.newCityMap());editor.apply([{op:'createRoad',id:'name-a',points:[point(0,0),point(100,0)],crossing:'none'},{op:'createRoad',id:'name-b',points:[point(100,0),point(200,0)],crossing:'none'},{op:'connectRoads',from:{roadId:'name-a',end:'end'},to:{roadId:'name-b',end:'start'}},{op:'setRoadName',id:'name-a',nameId:'first',entry:{primaryText:'甲路',kind:'urban'}},{op:'setRoadName',id:'name-b',nameId:'second',entry:{primaryText:'乙路',kind:'urban'}}]);
  const before=JSON.stringify(editor.data);assert.throws(()=>editor.apply({op:'mergeRoads',roadIds:['name-a','name-b']}));assert.equal(JSON.stringify(editor.data),before);editor.apply({op:'setRoadName',id:'name-b',nameId:'first',entry:{primaryText:'甲路',kind:'urban'}});editor.apply({op:'mergeRoads',roadIds:['name-a','name-b']});assert.equal(editor.data.roads.length,1);assert.equal(editor.data.roads[0].roadNameId,'first');
});
await check('全部旧项目一次迁移双侧路灯，之后的特殊设置不再被覆盖',async()=>{
  const a=fixture(),b=fixture();b.id='legacy-second';a.roads[0].lightSide='left';a.roads[0].lightingEnabled=false;delete a.roadsideIntentVersion;b.roadsideIntentVersion=1;b.roads[0].lightSide='right';a.streetlights=[{id:'old-locked',source:'manual',locked:true}];
  const memory=new Map([['drivergame.citybuilder.projects',JSON.stringify([a,b])]]),old=globalThis.localStorage;globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  try{const store=new api.CityProjectStore();await store.migrateRoadsideDefaults();const saved=JSON.parse(memory.get('drivergame.citybuilder.projects'));assert.ok(saved.every(p=>p.roadsideIntentVersion===2&&p.roads.every(r=>r.lightSide==='both'&&r.lightingEnabled&&r.lightSpacing===45)&&p.streetlights.length===0));assert.deepEqual(saved.map(p=>p.id),[a.id,b.id]);saved[0].roads[0].lightSide='left';saved[0].roads[0].lightingCustomized=true;memory.set('drivergame.citybuilder.projects',JSON.stringify(saved));await store.migrateRoadsideDefaults();assert.equal(JSON.parse(memory.get('drivergame.citybuilder.projects'))[0].roads[0].lightSide,'left');}
  finally{if(old===undefined)delete globalThis.localStorage;else globalThis.localStorage=old;}
});

await check('新主辅路连接系统：匝道模式一次生成完整四条匝道并冻结，刷新不覆盖且工程包完整可读', async () => {
  const p = api.createProject('主辅路四匝道测试');
  const main = { ...road('ms-main', 0, 0), lanes: 6 };
  api.setRoadStructure(main, 'elevated', 8);
  p.roads = [main];
  api.buildExpressway(p, { kind: 'mainline', roadId: 'ms-main', structure: 'elevated', height: 8, divided: true, gap: 22 });
  api.buildExpressway(p, { kind: 'service', roadId: 'ms-main', side: 'both', offset: 32, width: 7, height: 0, presetId: 'service', start: 0, end: 1, gaps: [], connections: [] });

  // Preview + commit & freeze via unified MainServiceConnectionSystem
  const preview = api.previewMainServiceConnection(p, main.id, 0.5, 'ramp');
  assert.equal(preview.ok, true, preview.error);
  assert.equal(preview.group.ramps.length, 4, 'must generate all 4 ramps (2 sides x exit/entry)');
  assert.equal(preview.group.ramps.filter(r => r.side === 'right').length, 2);
  assert.equal(preview.group.ramps.filter(r => r.side === 'left').length, 2);
  assert.equal(preview.group.ramps.filter(r => r.directionRole === 'main-to-service').length, 2);
  assert.equal(preview.group.ramps.filter(r => r.directionRole === 'service-to-main').length, 2);
  assert.ok(preview.group.ramps.every(r => r.maxGradePct <= preview.group.designMetrics.maxSlopeLimitPct), 'grade must obey design limits');

  const frozenGroup = api.commitAndFreezeMainServicePreview(p, preview);
  assert.equal(frozenGroup.frozen, true);
  assert.equal(frozenGroup.status, 'frozen');
  assert.deepEqual(api.validatePlanningProject(p), []);
  for (const rId of frozenGroup.generatedRoadIds) {
    assert.equal(p.roads.find(r => r.id === rId).locked, true);
  }
  for (const rSpec of frozenGroup.ramps) {
    const diverge = p.connections.find(c => c.toRoadId === rSpec.rampRoadId && c.kind === 'diverge');
    const merge = p.connections.find(c => c.fromRoadId === rSpec.rampRoadId && c.kind === 'merge');
    assert.ok(diverge && merge, 'each ramp needs explicit diverge and merge connections');
  }

  // Ordinary rebuilds / refreshes must preserve frozen group untouched
  const snapBefore = JSON.stringify(frozenGroup.generatedRoadIds.map(id => p.roads.find(r => r.id === id)));
  api.rebuildLocalEngineering(p, new Set([frozenGroup.primaryMainRoadId]), true);
  api.syncRoadStructures(p);
  assert.equal(JSON.stringify(frozenGroup.generatedRoadIds.map(id => p.roads.find(r => r.id === id))), snapBefore);
  assert.equal(frozenGroup.status, 'frozen');

  // Invalidating mainline alignment detects conflict without silently deleting/rebuilding frozen geometry
  const mainSeg = p.roads.find(r => r.id === frozenGroup.primaryMainRoadId);
  mainSeg.controls.forEach(c => { c.z += 25; });
  api.reconcileMainServiceConnectionStates(p, new Set([mainSeg.id]));
  assert.equal(frozenGroup.status, 'conflict');
  assert.equal(frozenGroup.generatedRoadIds.length, 4);

  // Clean unfreeze + restore + export package verification on reopened clone
  mainSeg.controls.forEach(c => { c.z -= 25; });
  api.reconcileMainServiceConnectionStates(p, new Set([mainSeg.id]));
  assert.equal(frozenGroup.status, 'frozen', frozenGroup.conflictReason);
  const reopened = JSON.parse(JSON.stringify(p));
  const audit = api.auditCityPlanning(reopened);
  assert.equal(audit.summary.dataErrors, 0, JSON.stringify(audit.findings));
  const pkg = await api.buildCityExportPackage(reopened, { includeDerivedSummary: true });
  const val = await api.validateCityExportPackage(pkg);
  assert.equal(val.passed, true, val.errors.join('\n'));
  const expSys = JSON.parse(pkg.files['roads/expressway-system.json']);
  assert.equal(expSys.mainServiceConnections.length, 1);
  assert.equal(expSys.mainServiceConnections[0].frozen, true);

  // Unfreeze & delete cleanly
  api.unfreezeMainServiceConnection(p, frozenGroup.id);
  assert.equal(frozenGroup.frozen, false);
  assert.equal(api.deleteMainServiceConnection(p, frozenGroup.id), true);
  assert.equal(p.mainServiceConnections.length, 0);
});

await check('新主辅路连接系统：临江快速路单幅双向主线+双侧辅路（匝道与主线回落同高汇合-回升）', async () => {
  // Simulate 临江快速路: single two-way +8m elevated mainline with elevated roadStructures unit [0.05, 0.95] + left/right 0m service roads
  const pLj = api.createProject('临江快速路主辅路测试');
  const mainLj = {
    id: 'linjiang-main',
    name: '临江快速路',
    presetId: 'expressway',
    speedLimit: 80,
    lanes: 4,
    travelDirection: 'two-way',
    controls: [point(0, 0, 0), point(1400, 0, 0)],
    nameRanges: [],
    speedRanges: [],
    elevationKeys: [],
    structureRanges: [{ id: 'sr-lj', start: 0.05, end: 0.95, structure: 'elevated', relativeHeight: 8 }],
  };
  api.setRoadStructure(mainLj, 'elevated', 8);
  const rightSvc = {
    id: 'linjiang-svc-r',
    name: '临江辅路（右侧）',
    presetId: 'service',
    speedLimit: 40,
    lanes: 2,
    travelDirection: 'forward',
    controls: [point(0, 26, 0), point(1400, 26, 0)],
    nameRanges: [],
    speedRanges: [],
    elevationKeys: [],
    serviceRoad: { corridorId: 'cor-lj', mainRoadId: 'linjiang-main', side: 'right' },
  };
  const leftSvc = {
    id: 'linjiang-svc-l',
    name: '临江辅路（左侧）',
    presetId: 'service',
    speedLimit: 40,
    lanes: 2,
    travelDirection: 'reverse',
    controls: [point(0, -26, 0), point(1400, -26, 0)],
    nameRanges: [],
    speedRanges: [],
    elevationKeys: [],
    serviceRoad: { corridorId: 'cor-lj', mainRoadId: 'linjiang-main', side: 'left' },
  };
  pLj.roads = [mainLj, rightSvc, leftSvc];
  api.rebuildLocalEngineering(pLj, new Set(pLj.roads.map(r => r.id)), true);

  // 1) Ramp mode works across elevated single two-way mainline & builds all 4 directional ramps
  const pLjRamp = api.cloneProject(pLj);
  for (const tTest of [0.35, 0.5, 0.65]) {
    const prev = api.previewMainServiceConnection(pLjRamp, mainLj.id, tTest, 'ramp');
    assert.equal(prev.ok, true, `临江快速路 t=${tTest} 预览失败: ${prev.error}`);
    assert.equal(prev.group.ramps.length, 4);
  }
  const ljRampRes = api.buildMainServiceConnection(pLjRamp, mainLj.id, 0.5, 'ramp', { freeze: true });
  assert.equal(ljRampRes.ok, true);
  assert.equal(ljRampRes.group.ramps.length, 4);
  assert.deepEqual(api.validatePlanningProject(pLjRamp), []);

  // 2) Shared mode on single two-way +8m mainline drops mainline to 0m, merges both service sides, climbs back to +8m
  const ljSharedRes = api.buildMainServiceConnection(pLj, mainLj.id, 0.5, 'shared', { freeze: true });
  assert.equal(ljSharedRes.ok, true, `单幅主线+8m同高连接失败: ${ljSharedRes.error}`);
  assert.equal(ljSharedRes.group.sharedSides.length, 2, 'must record left & right shared sides');
  assert.equal(pLj.expresswayCorridors[0].sharedSections.length, 1);
  assert.equal(pLj.expresswayCorridors[0].sharedSections[0].routeIds.length, 3, 'shared section links main + rightSvc + leftSvc');
  const dropSeg = pLj.roads.find(r => r.intent?.includes('回落至辅路同高'));
  const centerSeg = pLj.roads.find(r => r.intent?.includes('同高汇合共用区段'));
  const climbSeg = pLj.roads.find(r => r.intent?.includes('回升至原高度'));
  assert.ok(dropSeg && centerSeg && climbSeg, 'mainline must create drop -> ground shared -> climb back segments');
  assert.ok(Math.abs(api.heightAt(pLj, centerSeg, 0.5) - 0) < 0.3, 'shared section drops to service ground elevation');
  assert.ok(Math.abs(api.heightAt(pLj, dropSeg, 0.01) - 8) < 0.5, 'drop segment starts at elevated +8m mainline');
  assert.ok(Math.abs(api.heightAt(pLj, climbSeg, 0.99) - 8) < 0.5, 'climb segment returns to elevated +8m mainline');
  assert.ok(centerSeg.lanes >= 8, 'shared center combines two-way main + both service roads');
  assert.deepEqual(api.validatePlanningProject(pLj), []);
  const ljPkg = await api.buildCityExportPackage(pLj, { includeDerivedSummary: true });
  const ljVal = await api.validateCityExportPackage(ljPkg);
  assert.equal(ljVal.passed, true, ljVal.errors.join('\n'));
  const ljExp = JSON.parse(ljPkg.files['roads/expressway-system.json']);
  assert.equal(ljExp.mainServiceConnections.length, 1);

  // Coplanar ground divided mainline (0m) + dual ground service roads (0m) succeeds on BOTH sides
  const pGround = api.createProject('双侧同高测试');
  const mGround = { ...road('m-grd', 0, 0), lanes: 6 };
  api.setRoadStructure(mGround, 'ground', 0);
  pGround.roads = [mGround];
  api.buildExpressway(pGround, { kind: 'mainline', roadId: 'm-grd', structure: 'ground', height: 0, divided: true, gap: 22 });
  api.buildExpressway(pGround, { kind: 'service', roadId: 'm-grd', side: 'both', offset: 32, width: 7, height: 0, presetId: 'service', start: 0, end: 1, gaps: [], connections: [] });
  const sharedRes = api.buildMainServiceConnection(pGround, mGround.id, 0.5, 'shared', { freeze: true });
  assert.equal(sharedRes.ok, true);
  assert.equal(sharedRes.group.sharedSides.length, 2, 'must create merge-shared-diverge on both sides');
  assert.equal(pGround.expresswayCorridors[0].sharedSections.length, 2);
  for (const s of sharedRes.group.sharedSides) {
    const sharedRoad = pGround.roads.find(r => r.id === s.sharedRoadId);
    assert.ok(sharedRoad.serviceRoad, 'shared segment keeps independent service identity');
    assert.ok(sharedRoad.lanes >= 4, 'shared lanes combine main + service');
  }
  assert.deepEqual(api.validatePlanningProject(pGround), []);

  // Insufficient corridor length / steep grade cleanly rejects without partial roads
  const pShort = api.createProject('空间不足拒绝');
  const mShort = { id: 'm-short', name: '短高架', presetId: 'expressway', speedLimit: 80, travelDirection: 'forward', controls: [point(0, 0, 0), point(180, 0, 0)], nameRanges: [], speedRanges: [], elevationKeys: [] };
  api.setRoadStructure(mShort, 'elevated', 10);
  pShort.roads = [mShort];
  api.buildExpressway(pShort, { kind: 'mainline', roadId: 'm-short', structure: 'elevated', height: 10, divided: true, gap: 22 });
  api.buildExpressway(pShort, { kind: 'service', roadId: 'm-short', side: 'both', offset: 32, width: 7, height: 0, presetId: 'service', start: 0, end: 1, gaps: [], connections: [] });
  const roadCountBefore = pShort.roads.length;
  const failRes = api.previewMainServiceConnection(pShort, mShort.id, 0.5, 'ramp');
  assert.equal(failRes.ok, false);
  assert.equal(pShort.roads.length, roadCountBefore, 'failed preview must leave zero half-finished roads');
  const failSharedRes = api.previewMainServiceConnection(pShort, mShort.id, 0.5, 'shared');
  assert.equal(failSharedRes.ok, false);

  // Subterranean tunnel mainline (-6m) + ground service (0m) adapts ramp slope & length automatically
  const pTunnel = api.createProject('隧道主辅路坡度测试');
  const mTunnel = { ...road('m-tun', 0, 0), lanes: 6 };
  api.setRoadStructure(mTunnel, 'tunnel', -6);
  pTunnel.roads = [mTunnel];
  api.buildExpressway(pTunnel, { kind: 'mainline', roadId: 'm-tun', structure: 'tunnel', height: -6, divided: true, gap: 22 });
  api.buildExpressway(pTunnel, { kind: 'service', roadId: 'm-tun', side: 'both', offset: 32, width: 7, height: 0, presetId: 'service', start: 0, end: 1, gaps: [], connections: [] });
  const tunRes = api.buildMainServiceConnection(pTunnel, mTunnel.id, 0.5, 'ramp', { freeze: true });
  assert.equal(tunRes.ok, true);
  assert.equal(tunRes.group.ramps.length, 4);
  assert.ok(
    tunRes.group.ramps.every(r => Math.abs(r.deltaHeightMeters) >= 5.5 && Math.abs(r.deltaHeightMeters) <= 8 && r.maxGradePct <= tunRes.group.designMetrics.maxSlopeLimitPct),
    `ramps=${JSON.stringify(tunRes.group.ramps.map(r => ({ d: r.deltaHeightMeters, g: r.maxGradePct, len: r.lengthMeters })))}, limit=${tunRes.group.designMetrics.maxSlopeLimitPct}`,
  );
  assert.deepEqual(api.validatePlanningProject(pTunnel), []);
});
if(process.argv.includes('--artifacts')){
  const dir='artifacts/citybuilder-expressway';await mkdir(dir,{recursive:true});const p=fixture();
  api.buildExpressway(p,{kind:'mainline',roadId:'main',structure:'elevated',height:8,divided:true,gap:22});api.writeNamingPath(p,'滨江快速路',[{roadId:'main',t:0},{roadId:'main',t:1}]);
  const railway=api.createCityObject('railway',[point(750,-120),point(750,120)]);p.cityObjects.push(railway);
  const options={roadId:'main',obstacleId:railway.id,form:'tunnel',start:.3,end:.7,clearance:6,note:'双线铁路保持不变，Agent 自主完善隧道及过渡。'};
  await writeFile(dir+'/project-before-crossing.json',JSON.stringify(p,null,2));await writeFile(dir+'/crossing-options.json',JSON.stringify(options,null,2));
  const taskId=await api.createCrossingEngineering(p,options),binding=p.engineeringWorkspace.bindings.find(b=>b.task.taskId===taskId);await writeFile(dir+'/railway-tunnel-task.zip',api.makeZip((await api.buildTaskPackage(binding)).files));await writeFile(dir+'/project.json',JSON.stringify(p,null,2));await writeFile(dir+'/road-map-draft.json',JSON.stringify(api.builderMapDraft(p),null,2));await writeFile(dir+'/validation.json',JSON.stringify({passed:true,checks:checks.length,cases:checks},null,2));
}
console.log(JSON.stringify({passed:true,checks:checks.length,cases:checks},null,2));
