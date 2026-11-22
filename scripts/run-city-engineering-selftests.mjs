import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
const sourceFiles = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const originals = await Promise.all(sourceFiles.map(file => readFile(file, 'utf8')));
const bundle = await build({ stdin: { contents: `export * from './src/cityengineering/types'; export * from './src/cityengineering/Protocol'; export * from './src/cityengineering/Archive'; export * from './src/cityengineering/EngineeringReview'; export * from './src/citybuilder/EngineeringProtocolAdapter'; export * from './src/citybuilder/EngineeringTasks'; export * from './src/citybuilder/AgentTasks'; export * from './src/citybuilder/types'; export * from './src/citymap/EngineeringProtocolAdapter'; export * from './src/citymap/MapDataAdapter'; export * from './src/citymap/PlanningLayer'; export * from './src/citymap/PlanningEditor'; export * from './src/citymap/ScenarioManager';`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false, loader: { '.css': 'empty' }, logLevel: 'silent' });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const { canonical, sha256, hashValue, buildTaskPackage, buildResultPackage, importResultPackage, validatePackage, validateResult, inspectTask, rebindTask, makeZip, readZip,
  bindBuilderTask, builderProtocolObject, builderSnapshot, stageBuilderResult, createProject, createEngineeringTask, buildTaskFiles,
  buildBaseModel, createScenario, buildProjection, PlanningEditor, normalizeScenario, bindStudioTask, studioProtocolObject, studioSnapshot, stageStudioResult } = api;
const point = (x, z, y = 0) => ({ x, y, z });
const boundary = [point(-250, -250), point(250, -250), point(250, 250), point(-250, 250)];
function builder() {
  const project = createProject(); project.roads = [{ id: 'road:base', name: '原道路', presetId: 'arterial', speedLimit: 60, controls: [point(-100.1234567890123, 0), point(100.9876543210987, 0)].map(p => ({ ...p, mode: 'corner', strength: .65 })), nameRanges: [], speedRanges: [], elevationKeys: [] }];
  const task = createEngineeringTask(project, { id: 'region:one', kind: 'polygon', boundary }, 'connection', 'replace-selection', '保留设计意图，完成道路连接', ['road:base']);
  return { project, task };
}
async function studio() {
  const map = { schemaVersion: 2, id: 'synthetic-map', name: '真实地图协议验收底图', version: 7, sectorSize: 500, bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, roads: [{ id: 'road:base', type: 'urban_4lane', centerline: [point(-100.1234567890123, 0), point(100.9876543210987, 0)], laneCount: 4, laneWidth: 3.5, travelDirection: 'two-way', speedLimit: 60, roadClass: 'arterial', elevationMode: 'custom' }], intersections: [], objects: [], signs: [], roadLinks: [], connectionPorts: [], environment: { districts: [], spawnPoints: [] } };
  const sourceText = JSON.stringify(map);
  const base = buildBaseModel(map, { key: map.id, path: 'test/synthetic-map.json', name: map.name, version: 7, schemaVersion: 2, sha256: await sha256(sourceText), sizeBytes: 0 });
  const scenario = createScenario(base, '协议验收方案', '微调现有道路');
  return { map, base, scenario, sourceText };
}
function change(binding, object, action = 'update', id = 'change:1') {
  const after = structuredClone(object); after.sourceTaskId = binding.task.taskId; if (action === 'update') after.originalObjectId = object.id;
  return { id, operationId: binding.task.operations.find(op => op.objectKinds.includes(object.kind) && ['generate', action].includes(op.kind)).id, action, objectId: object.id, kind: object.kind,
    beforeHash: action === 'add' ? undefined : binding.task.baseline.objects[object.id], after: action === 'delete' ? undefined : after, originObjectIds: action === 'add' ? [] : [object.id], dependencies: [], note: '精确修改道路' };
}
async function result(binding, changes, id = 'result:one') { return importResultPackage(await buildResultPackage(binding, changes, { resultId: id, summary: '协议工程成果', mapVersion: '8' })); }
const checks = [];
async function check(name, fn) { try { await fn(); checks.push(name); } catch (error) { console.error('FAILED:', name, String(error).slice(0, 2200)); process.exit(1); } }
let builderBinding, studioBinding, fixtureBuilder, fixtureStudio;
await check('两个工具导出同一版本、同一结构的独立任务包', async () => {
  fixtureBuilder = builder(); fixtureStudio = await studio();
  builderBinding = await bindBuilderTask(fixtureBuilder.project, fixtureBuilder.task);
  fixtureStudio.scenario.edits.roads['road:base'] = { speedLimit: 45 };
  studioBinding = await bindStudioTask(fixtureStudio.base, buildProjection(fixtureStudio.base, fixtureStudio.scenario), { boundary, targetIds: ['road:base'] });
  for (const binding of [builderBinding, studioBinding]) {
    const pkg = await buildTaskPackage(binding), report = await validatePackage(pkg, 'task'); assert.equal(report.passed, true, report.errors.join('\n'));
    for (const file of ['manifest.json', 'task.json', 'context.json', 'constraints.json', 'operations.json', 'preview.svg', 'instructions.md']) assert.ok(pkg.files[file]);
    const task = JSON.parse(pkg.files['task.json']); assert.equal(task.schemaVersion, 1); assert.equal(task.base.coordinateUnits, 'metres'); assert.match(task.base.baseMapHash, /^[a-f0-9]{64}$/);
  }
  const a = JSON.parse((await buildTaskPackage(builderBinding)).files['task.json']), b = JSON.parse((await buildTaskPackage(studioBinding)).files['task.json']); assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
});
await check('几何保留完整小数精度、控制点、原生数据和对象关系', async () => {
  for (const binding of [builderBinding, studioBinding]) {
    const object = binding.context.objects.find(o => o.id === 'road:base'); assert.equal(object.geometry[0].controls[0].x, -100.1234567890123);
    const encoded = canonical(object); assert.ok(encoded.includes('-100.1234567890123')); assert.ok(object.native); assert.ok(Array.isArray(object.relations));
  }
});
await check('ZIP 导入导出验证 SHA-256、CRC、缺失文件和伪造数据', async () => {
  const pkg = await buildTaskPackage(studioBinding), roundtrip = await readZip(makeZip(pkg.files)); assert.deepEqual(roundtrip, pkg);
  roundtrip.files['context.json'] += ' '; assert.equal((await validatePackage(roundtrip, 'task')).passed, false);
  const missing = structuredClone(pkg); delete missing.files['operations.json']; assert.equal((await validatePackage(missing, 'task')).passed, false);
  const zip = makeZip(pkg.files); zip[80] ^= 1; await assert.rejects(() => readZip(zip));
});
await check('Builder 成果可导入并通过既有原子工程执行器应用', async () => {
  const { project } = fixtureBuilder, before = structuredClone(project), object = structuredClone(builderBinding.context.objects.find(o => o.kind === 'road'));
  object.native.speedLimit = 45; const change1 = change(builderBinding, object), pkg = await buildResultPackage(builderBinding, [change1], { resultId: 'result:builder', summary: '修改限速', mapVersion: '2' });
  assert.equal((await validatePackage(pkg, 'result')).passed, true); const imported = await importResultPackage(pkg);
  const staged = await stageBuilderResult(project, builderBinding, imported, new Set([change1.id])); assert.equal(staged.roads[0].speedLimit, 45); assert.equal(staged.engineeringWorkspace.receipts.length, 1); assert.deepEqual(project, before);
});
await check('Studio 成果应用到规划层，真实底图完全只读且支持一次撤销', async () => {
  const { base, scenario } = fixtureStudio, raw = canonical(base.map), object = structuredClone(studioBinding.context.objects.find(o => o.kind === 'road'));
  object.native.speedLimit = 45; const edit = change(studioBinding, object), response = await result(studioBinding, [edit], 'result:studio');
  const staged = await stageStudioResult(base, scenario, studioBinding, response, new Set([edit.id])); assert.equal(buildProjection(base, staged).roads[0].road.speedLimit, 45); assert.equal(canonical(base.map), raw);
  const editor = new PlanningEditor(scenario), old = structuredClone(scenario); editor.applyEngineeringScenario(staged, '应用工程成果'); assert.equal(scenario.engineering.receipts.length, 1); editor.undo(); assert.deepEqual(scenario.edits, old.edits); assert.equal(scenario.engineering, old.engineering); assert.equal(canonical(base.map), raw);
});
await check('过期底图、其他任务修改、丢失目标展示冲突并禁止静默应用', async () => {
  const current = await studioSnapshot(fixtureStudio.base, fixtureStudio.scenario), changed = structuredClone(current); changed.base.baseMapHash = 'a'.repeat(64);
  assert.ok((await inspectTask(studioBinding, changed)).conflicts.some(c => c.code === 'base-version'));
  const other = structuredClone(current); other.objects[0].native.speedLimit = 20; other.base.designHash = await hashValue(other.objects); assert.ok((await inspectTask(studioBinding, other)).conflicts.some(c => c.code === 'object-version'));
  const gone = structuredClone(current); gone.objects = []; assert.ok((await inspectTask(studioBinding, gone)).conflicts.some(c => c.code === 'missing-target'));
});
await check('人工重新绑定保留设计意图、操作和旧基线；旧成果不再适用', async () => {
  const current = await studioSnapshot(fixtureStudio.base, fixtureStudio.scenario), changed = structuredClone(current); changed.base.baseMapHash = 'b'.repeat(64); changed.base.baseMapVersion = '8';
  const rebound = await rebindTask(studioBinding, changed, '人工确认新底图，保留原设计'); assert.equal(rebound.task.description, studioBinding.task.description); assert.deepEqual(rebound.task.operations, studioBinding.task.operations); assert.equal(rebound.task.taskRevision, 2); assert.equal(rebound.task.rebindings.length, 1);
  const oldResult = await result(studioBinding, []); assert.equal((await validateResult(rebound, changed, oldResult)).passed, false);
  await assert.rejects(() => rebindTask(studioBinding, changed, ''));
});
await check('区域权限、锁定对象、原生几何伪装和引用错误均被拦截', async () => {
  const snapshot = await studioSnapshot(fixtureStudio.base, fixtureStudio.scenario), road = structuredClone(studioBinding.context.objects.find(o => o.kind === 'road'));
  road.native.centerline[0].x = -900; const actual = studioProtocolObject('road', road.native, [road.native]); const outside = change(studioBinding, actual); assert.equal((await validateResult(studioBinding, snapshot, await result(studioBinding, [outside]))).passed, false);
  const forged = change(studioBinding, road); const old = structuredClone(fixtureStudio.scenario); await assert.rejects(() => stageStudioResult(fixtureStudio.base, fixtureStudio.scenario, studioBinding, resultPlaceholder(), new Set()));
  function resultPlaceholder() { return {}; }
  const forgedResult = await result(studioBinding, [forged]); await assert.rejects(() => stageStudioResult(fixtureStudio.base, fixtureStudio.scenario, studioBinding, forgedResult, new Set([forged.id]))); assert.deepEqual(fixtureStudio.scenario, old);
  const lock = structuredClone(studioBinding); lock.task.constraints.push({ id: 'keep', kind: 'no-modify', objectIds: ['road:base'], note: '不得修改' }); lock.task.baseline.constraintsHash = await hashValue(lock.task.constraints);
  const lockedChange = change(lock, lock.context.objects[0]); assert.equal((await validateResult(lock, snapshot, await result(lock, [lockedChange]))).passed, false);
});
await check('结果必须完整列出保持对象、未完成要求、问题和实际版本', async () => {
  const pkg = await buildResultPackage(studioBinding, [], { resultId: 'result:unmet', summary: '待确认', mapVersion: '8', unmetRequirements: ['接入位置待确认'], questions: ['保留哪条辅路？'] });
  const parsed = await importResultPackage(pkg); assert.ok(parsed.preservedIds.includes('road:base')); assert.equal(parsed.unmetRequirements.length, 1); assert.equal(parsed.questions.length, 1); assert.equal(parsed.output.mapVersion, '8');
  pkg.files['result-snapshot.json'] = '{}'; assert.equal((await validatePackage(pkg, 'result')).passed, false);
});
await check('部分接受检查依赖，变更日志与协议数据保存后可恢复', async () => {
  const { project, task } = builder(), binding = await bindBuilderTask(project, task), source = binding.context.objects.find(o => o.kind === 'road');
  const roads = [50, 100].map((z, index) => { const native = structuredClone(source.native); native.id = `road:new-${index}`; native.controls.forEach(p => p.z = z); return builderProtocolObject(project, 'road', native); });
  const edits = roads.map((o, i) => change(binding, o, 'add', `new:${i}`)); edits[1].dependencies = [edits[0].id];
  const response = await result(binding, edits); assert.equal((await validateResult(binding, await builderSnapshot(project), response, new Set([edits[1].id]))).passed, false);
  const partial = await stageBuilderResult(project, binding, response, new Set([edits[0].id])); assert.equal(partial.roads.length, 2); const saved = JSON.parse(JSON.stringify(partial)); assert.equal(saved.engineeringWorkspace.bindings[0].appliedChangeIds.length, 1);
  const complete = await stageBuilderResult(partial, partial.engineeringWorkspace.bindings[0], response, new Set([edits[1].id])); assert.equal(complete.roads.length, 3); assert.equal(complete.engineeringWorkspace.receipts.length, 2);
});
await check('现有 Builder 导出入口已输出统一协议，Studio 方案持久化保留协议工作区', async () => {
  const files = await buildTaskFiles(fixtureBuilder.project, fixtureBuilder.task); assert.equal(JSON.parse(files['manifest.json']).protocol, 'driverschool.city-engineering.package'); assert.equal(JSON.parse(files['task.json']).sourceTool, 'builder');
  const scenario = structuredClone(fixtureStudio.scenario); scenario.engineering = { bindings: [studioBinding], results: [], receipts: [] }; const stored = normalizeScenario(JSON.parse(JSON.stringify(scenario))); assert.equal(canonical(stored.engineering), canonical(scenario.engineering));
});
await check('两个工具导出与执行过程均未误写正式地图', async () => { assert.deepEqual(await Promise.all(sourceFiles.map(file => readFile(file, 'utf8'))), originals); });
await check('真实地图附件必须与显式变更完全一致，不能夹带额外改动', async () => {
  const object = structuredClone(studioBinding.context.objects.find(o => o.kind === 'road')); object.native.speedLimit = 45;
  const edit = change(studioBinding, object), map = structuredClone(fixtureStudio.map); map.version = 8; map.roads[0].speedLimit = 45;
  const pkg = await buildResultPackage(studioBinding, [edit], { resultId: 'result:actual', summary: '真实地图附件', mapVersion: '8', mapFile: { name: 'map-result.json', content: JSON.stringify(map) } });
  await api.verifyStudioMapArtifact(studioBinding, await importResultPackage(pkg), pkg);
  map.roads[0].speedLimit = 10;
  const forged = await buildResultPackage(studioBinding, [edit], { resultId: 'result:forged', summary: '夹带未声明修改', mapVersion: '8', mapFile: { name: 'map-result.json', content: JSON.stringify(map) } });
  await assert.rejects(() => api.verifyStudioMapArtifact(studioBinding, JSON.parse(forged.files['result.json']), forged));
  const fixture = await studio(); fixture.map.intersections.push({ id: 'junction:signal', type: 'cross_4lane', position: point(0, 0), rotation: 0, signalized: true, connections: [{ roadId: 'road:base', end: 'end', port: 'west' }] });
  const base = buildBaseModel(fixture.map, { ...fixture.base.meta, sha256: await sha256(JSON.stringify(fixture.map)) }), scenario = createScenario(base, '信号灯附件核对', '精修信号位置');
  const binding = await bindStudioTask(base, buildProjection(base, scenario), { boundary, targetIds: ['road:base', 'junction:signal', ...base.signals.map(s => s.id)] });
  const actualMap = structuredClone(fixture.map); actualMap.version = 8;
  const unchanged = await buildResultPackage(binding, [], { resultId: 'result:signals-kept', summary: '保持信号灯', mapVersion: '8', mapFile: { name: 'map-result.json', content: JSON.stringify(actualMap) } });
  await api.verifyStudioMapArtifact(binding, await importResultPackage(unchanged), unchanged);
  const signal = structuredClone(binding.context.objects.find(o => o.kind === 'signal')); signal.native.position.x += 3;
  const signalEdit = change(binding, studioProtocolObject('signal', signal.native, base.map.roads));
  const missingImplementation = await buildResultPackage(binding, [signalEdit], { resultId: 'result:signal-not-implemented', summary: '信号灯未实际移动', mapVersion: '8', mapFile: { name: 'map-result.json', content: JSON.stringify(actualMap) } });
  await assert.rejects(async () => api.verifyStudioMapArtifact(binding, await importResultPackage(missingImplementation), missingImplementation));
});
await check('局部修改允许保留区域外几何，但不允许顺便修改整路属性', async () => {
  const { base, scenario } = await studio(), small = [point(-40, -40), point(40, -40), point(40, 40), point(-40, 40)];
  const binding = await bindStudioTask(base, buildProjection(base, scenario), { boundary: small, targetIds: ['road:base'] });
  const native = structuredClone(binding.context.objects[0].native); native.centerline = [native.centerline[0], point(-30, 0), point(0, 0, 4), point(30, 0), native.centerline.at(-1)];
  const object = studioProtocolObject('road', native, [native]), edit = change(binding, object), response = await result(binding, [edit]);
  const report = await validateResult(binding, await studioSnapshot(base, scenario), response); assert.equal(report.passed, true, report.errors.join('\n'));
  native.speedLimit = 20; const global = change(binding, studioProtocolObject('road', native, [native])); assert.equal((await validateResult(binding, await studioSnapshot(base, scenario), await result(binding, [global]))).passed, false);
});
await check('全部操作类型可由两种工具表达，参考图片包含明确来源和可独立读取的数据', async () => {
  for (const binding of [builderBinding, studioBinding]) for (const kind of api.OPERATION_KINDS) assert.ok(binding.task.operations.some(op => op.kind === kind), `${binding.task.sourceTool}:${kind}`);
  const binding = structuredClone(builderBinding); binding.task.references.push({ id: 'image:1', kind: 'image', source: { path: 'reference.png', description: '用户提供的立交参考图' }, file: 'references.json', embedded: { mimeType: 'image/png', base64: 'aW1hZ2U=' } });
  const pkg = await buildTaskPackage(binding); assert.equal((await validatePackage(pkg, 'task')).passed, true); assert.ok(JSON.parse(pkg.files['references.json']).some(r => r.embedded?.base64 === 'aW1hZ2U='));
});
await check('空间保留约束能够拦截触及区域的修改', async () => {
  const binding = structuredClone(builderBinding);
  binding.task.constraints.push({ id: 'keep:region', kind: 'no-modify', objectIds: [], boundary: [point(-5, -5), point(5, -5), point(5, 5), point(-5, 5)], note: '保留这片区域' });
  binding.task.baseline.constraintsHash = await hashValue(binding.task.constraints);
  const object = structuredClone(binding.context.objects.find(o => o.kind === 'road')); object.native.speedLimit = 30;
  const report = await validateResult(binding, await builderSnapshot(fixtureBuilder.project), await result(binding, [change(binding, object)]));
  assert.equal(report.passed, false); assert.ok(report.errors.some(e => e.includes('保留区域')));
});
await check('分批接受不能绕过禁止连接约束', async () => {
  const binding = structuredClone(builderBinding), source = binding.context.objects.find(o => o.kind === 'road');
  const added = [50, 100].map((z, i) => { const native = structuredClone(source.native); native.id = `road:partial-${i}`; native.controls.forEach(p => p.z = z); return builderProtocolObject(fixtureBuilder.project, 'road', native); });
  const edits = added.map((o, i) => change(binding, o, 'add', `partial:${i}`));
  const link = builderProtocolObject({ ...fixtureBuilder.project, roads: [...fixtureBuilder.project.roads, added[0].native] }, 'connection', { id: 'link:forbidden', fromRoadId: source.id, fromEnd: 'end', toRoadId: added[0].id, toEnd: 'start', explicit: true });
  edits.push(change(binding, link, 'add', 'partial:link'));
  binding.task.constraints.push({ id: 'forbidden:pair', kind: 'no-connect', objectIds: [source.id, added[0].id], note: '不允许连接' });
  binding.task.baseline.constraintsHash = await hashValue(binding.task.constraints);
  const report = await validateResult(binding, await builderSnapshot(fixtureBuilder.project), await result(binding, edits), new Set(['partial:0', 'partial:link']));
  assert.equal(report.passed, false); assert.ok(report.errors.some(e => e.includes('连接约束')));
});
if (process.argv.includes('--artifacts')) {
  await mkdir('artifacts/city-engineering-protocol', { recursive: true });
  for (const binding of [builderBinding, studioBinding]) {
    const tool = binding.task.sourceTool, pkg = await buildTaskPackage(binding); await writeFile(`artifacts/city-engineering-protocol/${tool}-task.zip`, makeZip(pkg.files)); await writeFile(`artifacts/city-engineering-protocol/${tool}-task-package.json`, JSON.stringify(pkg));
    await writeFile(`artifacts/city-engineering-protocol/${tool}-current-context.json`, JSON.stringify(binding.context));
    const object = structuredClone(binding.context.objects.find(o => o.kind === 'road')); object.native.speedLimit = 45;
    await writeFile(`artifacts/city-engineering-protocol/${tool}-changes.json`, JSON.stringify([change(binding, object)], null, 2));
    await writeFile(`artifacts/city-engineering-protocol/${tool}-result.zip`, makeZip((await buildResultPackage(binding, [change(binding, object)], { resultId: `result:${tool}:demo`, summary: '限速调整验收', mapVersion: '8' })).files));
  }
  await writeFile('artifacts/city-engineering-protocol/studio-source.json', fixtureStudio.sourceText);
}
console.log(JSON.stringify({ passed: true, checks: checks.length, cases: checks }, null, 2));
