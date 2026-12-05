import assert from 'node:assert/strict';
import { build } from 'esbuild';
process.on('uncaughtException', error => { console.error(`${error.name}: ${error.message}`); process.exitCode = 1; });
const bundled = await build({ stdin: { contents: `export * from './src/citybuilder/ProjectStore';export * from './src/citybuilder/RoadEditing';export * from './src/citybuilder/PlanningWorkbench'; export * from './src/citybuilder/CityBuilderRenderer'; export * from './src/citybuilder/CityBuilder'; export * from './src/citybuilder/geometry'; export * from './src/citybuilder/types';`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.css': 'empty' }, logLevel: 'silent' });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
globalThis.window = { devicePixelRatio: 1 };
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
function canvas() {
  const stats = { strokes: 0, labels: [] };
  const ctx = new Proxy({ measureText: text => ({ width: text.length * 7 }), stroke: () => stats.strokes++, fillText: text => stats.labels.push(text) }, { get: (target, key) => key in target ? target[key] : () => {} });
  return { stats, width: 1200, height: 800, getContext: () => ctx, getBoundingClientRect: () => ({ width: 1200, height: 800 }) };
}
const road = (id, x, z) => ({ id, name: id, presetId: 'arterial', speedLimit: 60, controls: Array.from({ length: 7 }, (_, i) => ({ x: x + i * 60, y: 0, z: z + Math.sin(i * .8) * 30, mode: 'smooth', strength: .65 })), nameRanges: [], speedRanges: [], elevationKeys: [] });
const state = { tool: 'select', presetId: 'arterial' };
function fixture() {
  const p = api.createProject();
  p.roads = Array.from({ length: 100 }, (_, i) => road(`road:${i}`, i < 20 ? -700 + (i % 4) * 350 : 10000 + i * 500, -500 + (i % 5) * 210));
  p.streetlights = p.roads.flatMap(r => r.controls.map((position, i) => ({ id: `light:${r.id}:${i}`, roadId: r.id, position: { ...position }, heading: 0, side: 'right', source: 'auto', locked: false })));
  return p;
}
const p = fixture(), surface = canvas(), renderer = new api.CityBuilderRenderer(surface); renderer.scale = .6;
renderer.render(p, state);
const times = [];
for (let i = 0; i < 3; i++) { const start = performance.now(); renderer.render(p, state); times.push(performance.now() - start); }
const measurement = { roads: p.roads.length, lights: p.streetlights.length, renderMedianMs: Number(times.sort((a, b) => a - b)[1].toFixed(2)) };
if (process.argv.includes('--measure-only')) { console.log(JSON.stringify(measurement)); process.exit(0); }
const checks = [];
function check(name, fn) { try { fn(); checks.push(name); } catch(e) { console.error('FAILED:',name,String(e));process.exit(1); } }
check('绘制时跳过画面外道路和设施，并能在平移后重新显示', () => {
  let calls = 0; const draw = renderer.drawRoad.bind(renderer); renderer.drawRoad = (...args) => { calls++; return draw(...args); };
  renderer.render(p, state); assert.ok(calls > 0 && calls < p.roads.length / 2); calls = 0;
  renderer.centerX = p.roads[90].controls[0].x; renderer.render(p, state); assert.ok(calls > 0 && calls < p.roads.length / 2);
});
check('标线按样式批量绘制，避免每个曲线采样段单独提交绘图', () => {
  renderer.centerX = 0; const before = surface.stats.strokes; renderer.render(p, state);
  const visiblePoints = p.roads.slice(0, 20).reduce((n, road) => n + api.planarRoadSample(road).points.length, 0);
  assert.ok(surface.stats.strokes - before < visiblePoints / 2);
});
check('曲线缓存响应控制点原位修改、模式变化及数组替换', () => {
  const r = p.roads[0], before = api.planarRoadSample(r);
  assert.equal(api.planarRoadSample(r), before);
  r.controls[2].x += 35; const moved = api.planarRoadSample(r); assert.notEqual(moved, before); assert.notEqual(moved.length, before.length);
  r.controls[2].mode = 'corner'; assert.notEqual(api.planarRoadSample(r), moved);
  r.controls = structuredClone(r.controls); assert.deepEqual(api.planarRoadSample(r).points, api.sampleControls(r.controls));
});
check('高程缓存响应交叉关系、高程键与撤销后的项目替换', () => {
  const r = p.roads[0], flat = api.roadSample(p, r);
  p.crossings.push({ id: 'cross', roadA: r.id, roadB: p.roads[1].id, point: { x: 0, y: 0, z: 0 }, tA: .5, tB: .5, relation: 'a-over', clearance: 6, kind: 'overpass' });
  const raised = api.roadSample(p, r); assert.ok(Math.max(...raised.ys) > Math.max(...flat.ys) + 5);
  p.crossings[0].clearance = 9; assert.ok(Math.max(...api.roadSample(p, r).ys) > 8);
  p.crossings = []; r.elevationKeys = [{ id: 'height', t: .5, y: 3 }]; assert.ok(api.roadSample(p, r).ys.every(y => y === 3));
  const restored = structuredClone(p); restored.roads[0].elevationKeys = []; assert.ok(api.roadSample(restored, restored.roads[0]).ys.every(y => y === 0));
});
check('连续重绘请求每帧只执行一次，使用最终项目状态', () => {
  const callbacks = []; window.requestAnimationFrame = fn => { callbacks.push(fn); return callbacks.length; };
  let draws = 0, latest;
  const host = Object.assign(Object.create(api.CityBuilder.prototype), { project: p, renderer: { render(project) { draws++; latest = project; } }, renderState: () => state, updateSignalPreview() {} });
  host.updateRender(); host.updateRender(); host.project = structuredClone(p); host.updateRender();
  assert.equal(callbacks.length, 1); assert.equal(draws, 0); callbacks.shift()(); assert.equal(draws, 1); assert.equal(latest, host.project);
  host.updateRender(); assert.equal(callbacks.length, 1); callbacks.shift()(); assert.equal(draws, 2);
});
check('静态底图复用，光标与倒计时不重复画路；移动、撤销和版本变化正确失效', () => {
  globalThis.document={createElement:()=>canvas()};
  const cached=new api.CityBuilderRenderer(canvas());let calls=0;const draw=cached.drawRoad.bind(cached);cached.drawRoad=(...args)=>{calls++;return draw(...args);};cached.scale=.6;
  cached.render(p,state);const first=calls;assert.ok(first>0);
  cached.render(p,{...state,angleGuide:{anchor:{x:0,y:0,z:0},point:{x:100,y:0,z:0},angleDegrees:90,locked:false}});cached.render(p,state);assert.equal(calls,first);
  p.revision++;cached.render(p,state);assert.ok(calls>first);const revised=calls;
  cached.render(p,{...state,liveEditing:true});assert.ok(calls>revised);const live=calls;
  cached.render(p,state);assert.ok(calls>live);const finished=calls;
  cached.render(p,state);assert.equal(calls,finished);cached.render(structuredClone(p),state);assert.ok(calls>finished);
  delete globalThis.document;
});
check('反复切割直线不会令控制点采样数量成倍膨胀',()=>{
  const r=road('straight',0,0);r.controls=r.controls.map(c=>({...c,mode:'corner'}));let length=api.planarRoadSample(r).points.length;
  for(let i=0;i<6;i++){r.controls=api.planarRoadSample(r).points.map(p=>({...p,mode:'corner',strength:.65}));const next=api.planarRoadSample(r).points.length;assert.ok(next<=length+6);length=next;}
});
check('未选择道路或未设置桥隧范围时，覆盖层保持有效且不会阻塞画布',()=>{
  const host={project:()=>p,roadIds:()=>[]},workbench=Object.assign(Object.create(api.PlanningWorkbench.prototype),{draft:[],host});assert.equal(workbench.overlay().range,undefined);
  host.roadIds=()=>[p.roads[0].id];workbench.crossingFormState={roadId:p.roads[0].id,values:[['start','30'],['end','70']]};assert.deepEqual(workbench.overlay().range,{roadId:p.roads[0].id,start:.3,end:.7});
});
check('项目复制复用未变化道路采样，副本坐标变化立即使缓存失效',()=>{
  const original=fixture(),samples=original.roads.map(r=>api.planarRoadSample(r)),copy=api.cloneProject(original);
  copy.roads.forEach((r,i)=>assert.equal(api.planarRoadSample(r),samples[i]));
  copy.roads[0].controls[1].x+=50;assert.notEqual(api.planarRoadSample(copy.roads[0]),samples[0]);assert.equal(api.planarRoadSample(original.roads[0]),samples[0]);
});
function historyHost(project){
  window.setTimeout=()=>1;window.clearTimeout=()=>{};
  return Object.assign(Object.create(api.CityBuilder.prototype),{project,history:[],future:[],changeVersion:0,selectedRoadIds:new Set(),selectedObjectIds:new Set(),selectedNodeKeys:[],
    normalizeProject(){throw new Error('Undo must not import or migrate trusted snapshots');},clearSpatialSelections(){},updatePendingBar(){},updateSaveState(){},updateAll(){this.refreshes=(this.refreshes??0)+1;},toast(){}});
}
check('撤销重做直接恢复隔离快照，保持数据、缓存和版本并同步刷新界面',()=>{
  const before=fixture(),sample=api.planarRoadSample(before.roads[0]),current=api.cloneProject(before);current.roads.shift();current.revision++;
  const host=historyHost(current);host.geometryPreview=current;host.geometryPreviewRoadIds=new Set(['stale']);host.history.push(before);host.undo();assert.equal(host.geometryPreview,undefined);assert.equal(host.geometryPreviewRoadIds.size,0);assert.equal(host.project,before);assert.equal(host.future[0],current);assert.equal(api.planarRoadSample(host.project.roads[0]),sample);const revision=host.project.revision;
  host.redo();assert.equal(host.project,current);assert.ok(host.project.revision>revision);assert.equal(host.project.roads.length,99);assert.equal(host.refreshes,2);assert.equal(host.dirty,true);
});
function connectedFixture(){
  const project=api.createProject(),line=(id,a,b)=>({...road(id,0,0),controls:[a,b].map(([x,z])=>({x,y:0,z,mode:'corner',strength:.65}))});
  project.roads=[line('main',[0,0],[1000,0]),line('a',[250,-150],[250,150]),line('b',[750,-150],[750,150])];api.rebuildLocalEngineering(project,new Set(project.roads.map(r=>r.id)));return project;
}
check('删除只刷新受影响路口，完整撤销且保留其他道路的几何缓存',()=>{
  const project=connectedFixture(),before=structuredClone(project),sample=api.planarRoadSample(project.roads[2]),host=historyHost(project);host.selectedRoadId='a';host.selectedRoadIds.add('a');
  const start=performance.now();host.deleteSelectedRoad();measurement.deleteRoadMs=Number((performance.now()-start).toFixed(2));assert.equal(host.project.roads.length,2);assert.equal(host.project.junctions.length,1);assert.equal(api.planarRoadSample(host.project.roads.find(r=>r.id==='b')),sample);assert.deepEqual(api.validatePlanningProject(host.project),[]);
  const undoStart=performance.now();host.undo();measurement.undoMs=Number((performance.now()-undoStart).toFixed(2));assert.deepEqual(host.project.roads,before.roads);assert.deepEqual(host.project.junctions,before.junctions);assert.deepEqual(host.project.signals,before.signals);host.redo();assert.equal(host.project.roads.length,2);
});
check('路口间区段删除及时更新进口、车道和设施，不重接缺口',()=>{
  const project=connectedFixture();project.junctions[0].locked=true;
  api.applyRoadEdit(project,{kind:'delete-range',roadId:'main',start:.25,end:.75});
  assert.equal(project.roads.length,4);assert.equal(project.junctions.length,2);assert.ok(project.junctions.every(j=>j.approaches.length===3));assert.equal(project.connections.length,0);assert.deepEqual(api.validatePlanningProject(project),[]);
});
check('局部设置单个交叉口时保留同道路其余平交路口，加载时自动补回缺失平交实体',()=>{
  const project=api.createProject(),line=(id,a,b)=>({...road(id,0,0),controls:[a,b].map(([x,z])=>({x,y:0,z,mode:'corner',strength:.65}))});
  project.roads=[
    line('renmin',[0,0],[1200,0]),
    line('cross1',[200,-200],[200,200]),
    line('cross2',[600,-200],[600,200]),
    line('cross3',[1000,-200],[1000,200]),
  ];
  api.rebuildLocalEngineering(project,new Set(project.roads.map(r=>r.id)));
  assert.equal(project.junctions.length,3);
  const host=historyHost(project);
  const c0=project.crossings[0];
  host.leaveCrossingUnconnected(c0.id);
  assert.equal(host.project.junctions.length,2,'other two junctions along the same road must survive');
  host.setCrossingRelation('same',c0.id);
  assert.equal(host.project.junctions.length,3,'re-enabling first crossing restores count to 3');
  // Simulate legacy lost flat junction on disk -> ensureInfrastructure recovers it automatically
  host.project.infrastructureVersion=5;
  host.project.junctions=host.project.junctions.slice(0,1);
  assert.equal(host.ensureInfrastructure(host.project),true);
  assert.equal(host.project.junctions.length,3);
});
console.log(JSON.stringify({ passed: true, checks: checks.length, cases: checks, measurement }, null, 2));
