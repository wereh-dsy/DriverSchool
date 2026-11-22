import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
process.on('uncaughtException', error => { console.error(`${error.name}: ${error.message}`); process.exitCode = 1; });

const filesToProtect = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const hashes = async () => Promise.all(filesToProtect.map(async path => createHash('sha256').update(await readFile(path)).digest('hex')));
const originalHashes = await hashes();
const modules = ['types', 'presets', 'geometry', 'CityBuilder', 'ProjectStore', 'RoadEditing', 'RoadSections', 'RoadSpecifications', 'RoadServiceSeparation', 'BuilderMapDraft', 'PlanningGeometry', 'NetworkPlanning', 'EngineeringTasks', 'AgentTasks', 'LocalDesignReview'];
const bundle = await build({ stdin: { contents: modules.map(name => `export * from './src/citybuilder/${name}';`).join('\n'), resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.css': 'empty' }, logLevel: 'silent' });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const { createProject, CityBuilder, CityProjectStore, applyRoadEdit, rebuildLocalEngineering, validatePlanningProject, planningTransaction, syncAssociatedRoads, roadGeometrySignature,
  roadSpecAt, roadWidthAt, planarRoadSample, sectionAt, roadSectionsFor, generateNetworkDraft, rectangleRegion, regionSelection, pointInRegion, deleteRoadsInRegion,
  createConnectionPort, createEngineeringTask, engineeringTaskFiles, validateEngineeringPatch, applyEngineeringPatch, addGuideSign, localDesignIssues, buildTaskFiles, makeZip,
  ROAD_PRESETS, builderMapDraft, migrateSecondaryAndServiceRoads, convertServiceRoadToIndependent } = api;
globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
const memory = new Map(); globalThis.localStorage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
const point = (x, z, y = 0) => ({ x, y, z });
const road = (id, points, extra = {}) => ({ id, name: id, presetId: 'arterial', speedLimit: 60, controls: points.map(p => ({ ...p, mode: 'corner', strength: .65 })), nameRanges: [], speedRanges: [], elevationKeys: [], ...extra });
function projectWith(roads) { const p = createProject(); p.roads = roads; rebuildLocalEngineering(p, new Set(roads.map(r => r.id))); return p; }
const longRoad = () => projectWith([road('main', [point(-500, 0), point(500, 0)])]);
const threeJunctions = () => projectWith([road('main', [point(-500, 0), point(500, 0)]), ...[-250, 0, 250].map((x, i) => road(`cross${i}`, [point(x, -200), point(x, 200)]))]);
const region = () => rectangleRegion(point(-200, -200), point(200, 200));
function harness(project) {
  const element = { classList: { remove() {}, toggle() {} }, hidden: true };
  return Object.assign(Object.create(CityBuilder.prototype), { project, changeVersion: 0, dirty: false, history: [], future: [], tool: 'select', drawMode: 'corner',
    selectedRoadIds: new Set(), selectedObjectIds: new Set(), selectedNodeKeys: [], draft: { controls: [], snaps: [], cursorMode: 'corner' },
    q: () => element, updateAll() {}, updateRender() {}, renderInspector() {}, updateSaveState() {}, toast() {}, store: { async save() {} } });
}
const geometry = project => { const copy = structuredClone(project); delete copy.updatedAt; delete copy.revision; return copy; };
function expectedTrimmedJunction(original, roadId, newT) {
  const expected = structuredClone(original);
  for (const approach of expected.approaches) if (approach.roadId === roadId) approach.t = newT;
  for (const lane of expected.laneConnections) {
    if (lane.fromRoadId === roadId) lane.fromT = newT;
    if (lane.toRoadId === roadId) lane.toT = newT;
  }
  return expected;
}
const rounded = value => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'number' ? Math.round(item * 1e9) / 1e9 : item));
const checks = [];
async function check(name, fn) { try { await fn(); checks.push(name); } catch (error) { console.error(`FAILED: ${name}`); throw error; } }
function patchFor(p, task, changes) { return { id: `patch:${task.id}`, taskId: task.id, baseRevision: p.revision, summary: '模拟 Agent 工程', issues: [], changes }; }
const add = (id, value, dependencies) => ({ id, entity: 'road', action: 'add', objectId: value.id, value, note: '道路草案', dependencies });
function emptyTask() { const p = createProject(), r = region(); return { p, r, task: createEngineeringTask(p, r, 'interchange', 'add-only', '建设合理的多层立交，注意纵坡与接入') }; }

await check('01 完整主干路与自动维护区段', () => { const p = longRoad(); assert.equal(p.roads.length, 1); assert.equal(planarRoadSample(p.roads[0]).length, 1000); assert.equal(p.roadSections.length, 1); assert.deepEqual(validatePlanningProject(p), []); });
await check('02 一键生成平行双幅与方向、端点连接', () => { const p = longRoad(); applyRoadEdit(p, { kind: 'parallel', roadId: 'main', mode: 'divided', side: 'both', offset: 30 }); assert.equal(p.roads.length, 2); assert.deepEqual(p.roads.map(r => r.travelDirection).sort(), ['forward', 'reverse']); assert.equal(p.connections.length, 2); assert.equal(p.roadAssociations[0].kind, 'divided'); assert.ok(p.roads[1].controls[10].z < p.roads[0].controls[10].z); });
await check('03 生成主辅路、双侧平行路与非机动车路', () => { const p = longRoad(); for (const mode of ['service', 'parallel', 'cycle']) applyRoadEdit(p, { kind: 'parallel', roadId: 'main', mode, side: 'both', offset: 35 }); assert.equal(p.roads.length, 7); assert.equal(p.roadAssociations.length, 6); assert.ok(p.roads.filter(r => r.carriagewayUse === 'cycle').length === 2); });
await check('04 普通平行路可同步，独立编辑后保留', () => { const p = longRoad(); applyRoadEdit(p, { kind: 'parallel', roadId: 'main', mode: 'parallel', side: 'right', offset: 30 }); const main = p.roads[0], target = p.roads[1], before = roadGeometrySignature(target); main.controls[1].z = 80; syncAssociatedRoads(p, new Set(['main'])); assert.notEqual(roadGeometrySignature(target), before); target.controls[2].z += 12; const manual = roadGeometrySignature(target); main.controls[1].z = 100; syncAssociatedRoads(p, new Set(['main'])); assert.equal(roadGeometrySignature(target), manual); assert.equal(p.roadAssociations[0].follow, false); });
await check('05 局部断面升级保留中心线、名称和限速，更新路口', () => { const p = threeJunctions(), before = structuredClone(p.roads[0]); applyRoadEdit(p, { kind: 'replace-preset', roadIds: ['main'], presetId: 'expressway', start: .4, end: .6, spec: { lanes: 6, medianWidth: 3, bikeWidth: 2 } }); const r = p.roads.find(r => r.id === 'main'); assert.deepEqual(r.controls, before.controls); assert.equal(r.name, before.name); assert.equal(r.speedLimit, before.speedLimit); assert.equal(roadSpecAt(r, .5).lanes, 6); assert.equal(roadSpecAt(r, .2).presetId, 'arterial'); assert.ok(roadWidthAt(r, .405, 1000) < roadWidthAt(r, .5, 1000)); assert.equal(p.junctions.find(j => Math.abs(j.point.x) < 1).approaches.find(a => a.roadId === 'main').laneCount, 3); });
await check('06 圈定区域生成四种独立路网草案', () => { for (const layout of ['grid', 'offset', 'free', 'mixed']) { const p = createProject(), r = region(), ids = generateNetworkDraft(p, r, { layout, spacing: 130, angleDegrees: 15 }); assert.ok(ids.length >= 4); assert.ok(p.roads.every(road => road.status === 'draft' && road.controls.every(point => pointInRegion(point, r.boundary)))); assert.ok(p.junctions.length > 0); assert.deepEqual(validatePlanningProject(p), []); } });
await check('07 局部曲线、纵坡与端点切线优化', () => { const p = projectWith([road('a', [point(0, 0), point(50, 10), point(100, 0)]), road('b', [point(100, 0), point(150, 40)])]); p.connections.push({ id: 'link', fromRoadId: 'a', fromEnd: 'end', toRoadId: 'b', toEnd: 'start', explicit: true }); applyRoadEdit(p, { kind: 'smooth', roadId: 'a' }); assert.equal(p.roads[0].controls[1].mode, 'smooth'); applyRoadEdit(p, { kind: 'elevation', roadId: 'a', startY: 0, endY: 5 }); assert.equal(p.roads.find(r => r.id === 'b').controls[0].y, 5); applyRoadEdit(p, { kind: 'tangent', roadId: 'a' }); assert.deepEqual(validatePlanningProject(p), []); });
await check('08 删除第二、第三路口之间的区段，第一路口不受影响', () => { const p = threeJunctions(), r = p.roads[0], first = structuredClone(p.junctions.find(j => j.point.x < -200)), facilities = p.signals.filter(s => s.junctionId === first.id).map(s => s.id); const section = sectionAt(p, r, .6); assert.equal(section.start, .5); assert.equal(section.end, .75); applyRoadEdit(p, { kind: 'delete-range', roadId: r.id, start: section.start, end: section.end }); assert.deepEqual(rounded(p.junctions.find(j => j.id === first.id)), rounded(expectedTrimmedJunction(first, 'main', .5))); assert.deepEqual(p.signals.filter(s => s.junctionId === first.id).map(s => s.id), facilities); assert.equal(p.roads.length, 5); assert.ok(!p.connections.some(c => c.fromRoadId === 'main' || c.toRoadId === 'main')); });
await check('09 只断开一个路口进口，其他进口保留', () => { const p = threeJunctions(), j = p.junctions.find(j => Math.abs(j.point.x) < 1); applyRoadEdit(p, { kind: 'disconnect', roadId: 'main', junctionId: j.id, side: 'before' }); const next = p.junctions.find(j => Math.abs(j.point.x) < 1); assert.ok(next); assert.equal(next.approaches.length, 3); assert.equal(p.roads.filter(r => r.id.startsWith('cross')).length, 3); });
await check('10 删除中间区段自动拆分并继承属性，保留右侧接口', () => { const p = longRoad(); p.roads[0].role = 'commercial'; createConnectionPort(p, 'main', .9); applyRoadEdit(p, { kind: 'delete-range', roadId: 'main', start: .3, end: .7 }); assert.equal(p.roads.length, 2); for (const r of p.roads) { assert.equal(r.parentRoadId, 'main'); assert.equal(r.role, 'commercial'); assert.equal(r.speedLimit, 60); } assert.equal(p.connections.length, 0); assert.equal(p.connectionPorts.length, 1); assert.equal(p.connectionPorts[0].roadId, p.roads[1].id); assert.ok(p.roads[0].controls.at(-1).x < p.roads[1].controls[0].x); });
await check('11 交叉道路几何与其他设施不受影响，手动孤立设施保留提示', () => { const p = threeJunctions(), others = structuredClone(p.roads.slice(1)); p.streetlights.push({ id: 'manual-lamp', roadId: 'main', position: point(100, 0), heading: 0, side: 'right', source: 'user', locked: false }); applyRoadEdit(p, { kind: 'delete-range', roadId: 'main', start: .5, end: .75 }); assert.deepEqual(p.roads.filter(r => r.id.startsWith('cross')), others); assert.ok(p.streetlights.some(l => l.id === 'manual-lamp')); assert.ok(p.orphanFacilities.some(l => l.id === 'manual-lamp')); });
await check('12 一次撤销完整恢复道路、拓扑、设施和关联', () => { const p = threeJunctions(), editor = harness(p), before = structuredClone(p); applyRoadEdit(p, { kind: 'delete-range', roadId: 'main', start: .5, end: .75 }); editor.record(before, true); editor.undo(); assert.deepEqual(geometry(editor.project), geometry(before)); editor.redo(); assert.equal(editor.project.roads.length, 5); });
await check('13 空白区域创建真实工程任务', () => { const { task } = emptyTask(); assert.equal(task.scope.purpose, 'interchange'); assert.equal(task.scope.permission, 'add-only'); assert.ok(task.scope.region.boundary.length === 4); });
await check('14 复杂立交区域与相对高程上下文', () => { const p = projectWith([road('n', [point(0, -500, 8), point(0, 500, 8)], { presetId: 'expressway' }), road('e', [point(-500, 0), point(500, 0)])]); const task = createEngineeringTask(p, region(), 'interchange', 'connect-only', '快速路上跨'); const context = JSON.parse(engineeringTaskFiles(p, task)['engineering-context.json']); assert.equal(context.roads.length, 2); assert.ok(context.roads.some(r => r.controls[0].y === 8)); assert.equal(context.junctions.length, 0); });
await check('15 多个 Connection Ports 提供道路身份、方向、宽度和高程', () => { const p = longRoad(), r = region(); createConnectionPort(p, 'main', .3, r.id); createConnectionPort(p, 'main', .7, r.id, false); const task = createEngineeringTask(p, r, 'interchange', 'modify-local', ''); assert.equal(task.scope.ports.length, 2); assert.ok(task.scope.ports.every(port => Number.isFinite(port.heading) && port.width > 10 && port.roadId === 'main')); assert.ok(task.scope.ports[0].preserveRoad); });
await check('16 自然语言意图进入可交付指令', () => { const { p, task } = emptyTask(); assert.ok(engineeringTaskFiles(p, task)['engineering-instructions.md'].includes('注意纵坡与接入')); });
await check('17 ZIP 任务包具有完整上下文、契约、哈希与结果示例', async () => { const { p, task } = emptyTask(); const files = await buildTaskFiles(p, task); for (const path of ['task.json', 'context.json', 'preview.svg', 'manifest.json', 'engineering-context.json', 'engineering-contract.json', 'instructions.md', 'result.example.json']) assert.ok(files[path], path); const zip = makeZip(files); assert.deepEqual([...zip.slice(0, 4)], [80, 75, 3, 4]); assert.ok(JSON.parse(files['result.example.json']).changes); });
await check('18 导入模拟 Agent 道路和多层工程结果', () => { const { p, task } = emptyTask(); const patch = patchFor(p, task, [add('a', road('new', [point(-150, 0, 8), point(150, 0, 8)]))]); assert.equal(validateEngineeringPatch(p, task, patch).passed, true); applyEngineeringPatch(p, task.id, patch, new Set(['a'])); assert.equal(p.roads[0].controls[0].y, 8); assert.equal(p.roads[0].status, 'draft'); assert.equal(p.agentTasks[0].status, 'accepted'); });
await check('19 差异审查拒绝越界、锁定、过期和不完整依赖', () => { const { p, task } = emptyTask(); const invalid = patchFor(p, task, [add('outside', road('out', [point(0, 0), point(500, 0)]))]); assert.equal(validateEngineeringPatch(p, task, invalid).passed, false); const valid = patchFor(p, task, [add('ok', road('ok-road', [point(0, 0), point(100, 0)]))]); p.revision++; assert.equal(validateEngineeringPatch(p, task, valid).passed, false); });
await check('20 部分接受、依赖校验与一次撤销恢复工程任务', () => { const { p, task } = emptyTask(), before = structuredClone(p); const patch = patchFor(p, task, [add('a', road('a-road', [point(-100, -100), point(100, -100)])), add('b', road('b-road', [point(-100, 100), point(100, 100)]), ['a'])]); assert.equal(validateEngineeringPatch(p, task, patch, new Set(['b'])).passed, false); applyEngineeringPatch(p, task.id, patch, new Set(['a'])); assert.equal(p.roads.length, 1); assert.equal(p.agentTasks[0].status, 'review'); applyEngineeringPatch(p, task.id, patch, new Set(['b'])); assert.equal(p.roads.length, 2); const editor = harness(p); editor.record(before, true); editor.undo(); assert.deepEqual(geometry(editor.project), geometry(before)); });
await check('21 正式地图文件内容未修改', async () => assert.deepEqual(await hashes(), originalHashes));
await check('22 拦截未授权区域、锁定对象与凹多边形越界', () => { const p = longRoad(); p.roads[0].locked = true; const task = createEngineeringTask(p, region(), 'connection', 'modify-local', ''); const patch = patchFor(p, task, [{ id: 'locked', entity: 'road', action: 'update', objectId: 'main', value: structuredClone(p.roads[0]) }]); assert.equal(validateEngineeringPatch(p, task, patch).passed, false); const q = createProject(), r = regionSelection('polygon', [point(0, 0), point(200, 0), point(200, 50), point(50, 50), point(50, 200), point(0, 200)]), t = createEngineeringTask(q, r, 'road-network', 'add-only', ''); assert.equal(validateEngineeringPatch(q, t, patchFor(q, t, [add('concave', road('concave', [point(20, 180), point(180, 20)]))])).passed, false); });
await check('23 保存并重新读取恢复全部设计集合', async () => { const p = longRoad(); applyRoadEdit(p, { kind: 'parallel', roadId: 'main', mode: 'service', side: 'right', offset: 30 }); createConnectionPort(p, 'main', .7); createEngineeringTask(p, region(), 'environment', 'add-only', '绿化'); const store = new CityProjectStore(); await store.save(p); const loaded = await store.get(p.id); assert.equal(JSON.stringify(geometry(loaded)), JSON.stringify(geometry(p))); });
await check('24 对象 ID、连接关系与版本一致性', () => { const p = threeJunctions(), revision = p.revision; applyRoadEdit(p, { kind: 'split', roadId: 'main', start: .4 }); assert.equal(p.revision, revision + 1); assert.deepEqual(validatePlanningProject(p), []); const ids = p.roadSections.map(s => s.id); assert.equal(new Set(ids).size, ids.length); assert.ok(p.connections.every(c => p.roads.some(r => r.id === c.fromRoadId) && p.roads.some(r => r.id === c.toRoadId))); });
await check('区域删除保留外部区段，手动分界不拆散逻辑道路', () => { const p = longRoad(); applyRoadEdit(p, { kind: 'section-cuts', roadId: 'main', start: .2, end: .4 }); assert.equal(p.roads.length, 1); assert.equal(roadSectionsFor(p, p.roads[0]).length, 3); deleteRoadsInRegion(p, rectangleRegion(point(-50, -50), point(50, 50))); assert.equal(p.roads.length, 2); assert.equal(p.connections.length, 0); assert.ok(Math.abs(p.roads[0].controls.at(-1).x + 50) < 1e-9); assert.ok(Math.abs(p.roads[1].controls[0].x - 50) < 1e-9); });
await check('指路标志按道路 ID 关联，角色与局部设计提示', () => { const p = projectWith([road('a', [point(0, 0), point(10, 0), point(10, 10)]), road('b', [point(100, 0), point(200, 0)])]); addGuideSign(p, 'a', 'b'); applyRoadEdit(p, { kind: 'metadata', roadIds: ['b'], name: '新道路名', role: 'waterfront', environmentStyle: '沿河绿化' }); assert.equal(p.guideSigns[0].targetRoadId, 'b'); assert.equal(p.roads.find(r => r.id === 'b').role, 'waterfront'); const before = JSON.stringify(p); assert.ok(localDesignIssues(p, region()).some(issue => issue.title.includes('曲线'))); assert.equal(JSON.stringify(p), before); assert.throws(() => addGuideSign(p, 'a', 'missing')); });
await check('截断后的接口保留与不合法补丁不会破坏原设计', () => { const p = longRoad(); createConnectionPort(p, 'main', .8); applyRoadEdit(p, { kind: 'delete-range', roadId: 'main', start: 0, end: .6 }); assert.equal(p.connectionPorts.length, 1); assert.ok(Math.abs(p.connectionPorts[0].t - .5) < 1e-6); const { p: q, task } = emptyTask(); const invalid = patchFor(q, task, [add('bad', { ...road('bad', [point(0, 0), point(10, 0)]), controls: [null, null] })]); assert.equal(validateEngineeringPatch(q, task, invalid).passed, false); const before = structuredClone(q); assert.throws(() => applyEngineeringPatch(q, task.id, invalid, new Set(['bad']))); assert.deepEqual(q, before); });
await check('接口必须实际连接并校验高程，完整接受前阻止悬空', () => { const p = projectWith([road('owner', [point(-300, 0), point(300, 0)])]), r = region(); createConnectionPort(p, 'owner', .5, r.id); const task = createEngineeringTask(p, r, 'connection', 'connect-only', '接入支路'); const disconnected = patchFor(p, task, [add('new', road('new', [point(30, 30), point(100, 100)]))]); const before = structuredClone(p); assert.throws(() => applyEngineeringPatch(p, task.id, disconnected, new Set(['new']))); assert.deepEqual(p, before); const valid = patchFor(p, task, [add('new', road('new', [point(0, 0), point(100, 100)]))]); applyEngineeringPatch(p, task.id, valid, new Set(['new'])); assert.ok(p.junctions.length); });
await check('普通整路删除同步清理接口关联，保留手动设施', () => {
  const p = longRoad(); createConnectionPort(p, 'main', .8);
  p.streetlights.push({ id: 'keep-lamp', roadId: 'main', position: point(100, 0), heading: 0, side: 'right', source: 'manual', locked: false });
  const editor = harness(p); editor.selectedRoadId = 'main'; editor.selectedRoadIds.add('main'); editor.deleteSelectedRoad();
  assert.equal(editor.project.roads.length, 0); assert.equal(editor.project.connectionPorts.length, 0); assert.equal(editor.project.roadSections.length, 0);
  assert.ok(editor.project.streetlights.some(l => l.id === 'keep-lamp')); assert.ok(editor.project.orphanFacilities.some(l => l.id === 'keep-lamp'));
  assert.deepEqual(validatePlanningProject(editor.project), []); editor.undo(); assert.equal(editor.project.roads.length, 1); assert.equal(editor.project.connectionPorts.length, 1);
});
await check('局部纵坡保留外部高程，区域内路口可随选中道路授权', () => {
  const p = longRoad(); p.roads[0].elevationKeys = [{ id: 'h0', t: 0, y: 7 }, { id: 'h1', t: 1, y: 7 }];
  applyRoadEdit(p, { kind: 'elevation', roadId: 'main', start: .3, end: .7, startY: 7, endY: 10 });
  assert.equal(p.roads[0].controls[0].y, 7); assert.equal(p.roads[0].controls.at(-1).y, 7);
  const q = threeJunctions(), task = createEngineeringTask(q, region(), 'junction', 'replace-selection', '更新路口设计备注', ['main']);
  const junction = structuredClone(q.junctions.find(j => Math.abs(j.point.x) < 1)); junction.note = '路口设计备注';
  assert.ok(task.scope.authorizedIds.includes(junction.id));
  const patch = patchFor(q, task, [{ id: 'junction-note', entity: 'junction', action: 'update', objectId: junction.id, value: junction }]);
  assert.equal(validateEngineeringPatch(q, task, patch).passed, true);
});
await check('锁定或已委托路口仍随显式道路区段删除更新拓扑', () => {
  for (const flag of ['locked','agentTask']) {
    const p=threeJunctions();p.junctions.forEach(j=>j[flag]=true);const others=structuredClone(p.roads.slice(1));
    applyRoadEdit(p,{kind:'delete-range',roadId:'main',start:.5,end:.75});
    assert.deepEqual(validatePlanningProject(p),[]);assert.deepEqual(p.roads.filter(r=>r.id.startsWith('cross')),others);
    assert.ok(p.junctions.every(j=>j.roadIds.every(id=>p.roads.some(r=>r.id===id))));
    assert.ok(p.junctions.every(j=>j.laneConnections.every(c=>p.roads.some(r=>r.id===c.fromRoadId)&&p.roads.some(r=>r.id===c.toRoadId))));
    assert.ok(p.junctions.filter(j=>Math.abs(j.point.x)<1||j.point.x>200).every(j=>j.approaches.length===3));
  }
});
await check('待处理交叉点可分段选择删除，短路口区段始终可高亮', () => {
  const p=threeJunctions();p.crossings.forEach(c=>c.decision='pending');rebuildLocalEngineering(p,new Set(['main']));
  assert.equal(p.junctions.length,0);const section=sectionAt(p,p.roads[0],.6);assert.equal(section.start,.5);assert.equal(section.end,.75);
  assert.equal(sectionAt(p,p.roads[0],.5).start,.5);
  applyRoadEdit(p,{kind:'delete-range',roadId:'main',start:section.start,end:section.end});assert.equal(p.roads.length,5);assert.equal(p.connections.length,0);
  const q=threeJunctions();q.junctions.forEach(j=>j.radius=700);assert.ok(roadSectionsFor(q,q.roads[0]).every(s=>s.visibleEnd>s.visibleStart));
});
await check('移动道路同步更新锁定路口及手动设施，撤销完整恢复', () => {
  const p=threeJunctions(),editor=harness(p),j=p.junctions[1];j.locked=true;
  const mark=p.markings.find(m=>m.junctionId===j.id);mark.source='manual';const old=structuredClone(mark.position),before=structuredClone(p);
  p.roads.find(r=>r.id==='main').controls.forEach(c=>c.z+=30);editor.refreshRoadGeometry(new Set(['main']));editor.record(before);
  assert.deepEqual(validatePlanningProject(p),[]);const moved=p.junctions.find(n=>n.id===j.id);assert.equal(moved.point.z,30);assert.equal(moved.locked,true);
  assert.equal(p.markings.find(m=>m.id===mark.id).position.z,old.z+30);editor.undo();assert.deepEqual(geometry(editor.project),geometry(before));
});
await check('次干路与辅路身份独立，普通平行路不继承来源辅路标记',()=>{
 const p=longRoad();p.roads[0].presetId='secondary';assert.equal(p.roads[0].serviceRoad,undefined);
 applyRoadEdit(p,{kind:'parallel',roadId:'main',mode:'service',side:'right',offset:30,presetId:'secondary'});const service=p.roads.find(r=>r.id!=='main');assert.ok(service.serviceRoad);assert.equal(service.presetId,'secondary');
 applyRoadEdit(p,{kind:'parallel',roadId:service.id,mode:'parallel',side:'right',offset:25,presetId:'secondary'});assert.equal(p.roads.at(-1).serviceRoad,undefined);assert.equal(p.roads[0].serviceRoad,undefined);
});
await check('城市次干路与辅路彻底分离，仅保留临江路两条辅路',()=>{
 assert.ok(ROAD_PRESETS.service);assert.equal(ROAD_PRESETS.service.label,'辅路');assert.equal(ROAD_PRESETS.secondary.label,'城市次干路');
 const p=projectWith([
   road('lj', [point(-300,0), point(300,0)], { name:'临江路', presetId:'expressway', speedLimit:80 }),
   road('lj_l', [point(-300,-24), point(300,-24)], { name:'临江路北辅路', presetId:'secondary', speedLimit:50, serviceRoad:{ corridorId:'corr:lj', mainRoadId:'lj', side:'left' } }),
   road('lj_r', [point(-300,24), point(300,24)], { name:'临江路南辅路', presetId:'secondary', speedLimit:40, serviceRoad:{ corridorId:'corr:lj', mainRoadId:'lj', side:'right' } }),
   road('exp2', [point(-300,200), point(300,200)], { name:'中环快速路', presetId:'expressway', speedLimit:80 }),
   road('other', [point(-300,120), point(300,120)], { name:'中环辅路', presetId:'secondary', speedLimit:50, serviceRoad:{ corridorId:'corr:exp2', mainRoadId:'exp2', side:'right' } }),
   road('plain_sec', [point(-300,-120), point(300,-120)], { name:'和平次干路', presetId:'secondary', speedLimit:50 }),
 ]);
 const changed=migrateSecondaryAndServiceRoads(p);assert.equal(changed,true);assert.equal(p.serviceRoadSeparationVersion,1);
 const ljL=p.roads.find(r=>r.id==='lj_l'),ljR=p.roads.find(r=>r.id==='lj_r'),other=p.roads.find(r=>r.id==='other'),plain=p.roads.find(r=>r.id==='plain_sec');
 assert.equal(ljL.presetId,'service');assert.ok(ljL.serviceRoad);assert.equal(ljR.presetId,'service');assert.ok(ljR.serviceRoad);
 assert.equal(other.presetId,'secondary');assert.equal(other.serviceRoad,undefined);
 assert.equal(plain.presetId,'secondary');assert.equal(plain.serviceRoad,undefined);
 const draft=builderMapDraft(p,'test-city','测试城市');
 assert.equal(draft.roads.find(r=>r.id==='lj_l').roadClass,'frontage');
 assert.equal(draft.roads.find(r=>r.id==='other').roadClass,'collector');
 assert.equal(draft.roads.find(r=>r.id==='plain_sec').roadClass,'collector');
 convertServiceRoadToIndependent(p,'lj_l','secondary');
 assert.equal(ljL.presetId,'secondary');assert.equal(ljL.serviceRoad,undefined);
 assert.equal(migrateSecondaryAndServiceRoads(p),false);
});
console.log(JSON.stringify({ passed: true, checks: checks.length, cases: checks }, null, 2));
