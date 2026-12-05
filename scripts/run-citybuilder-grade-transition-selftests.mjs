import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

process.on('uncaughtException', error => { console.error(`${error.name}: ${error.message}`); process.exitCode = 1; });

const filesToProtect = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const hashes = async () => Promise.all(filesToProtect.map(async path => createHash('sha256').update(await readFile(path)).digest('hex')));
const originalHashes = await hashes();

const modules = [
  'types', 'presets', 'geometry', 'CityBuilder', 'ProjectStore', 'RoadEditing', 'RoadElevation', 'RoadSections',
  'RoadSpecifications', 'RoadGradeTransitions', 'RoadDirections', 'RoadNaming', 'ExpresswayBuilder',
  'PlanningGeometry', 'BuilderMapDraft', 'EngineeringTasks', 'EngineeringProtocolAdapter',
  'InterchangePlanning', 'AgentTasks', 'JunctionBuilder',
];
const bundle = await build({
  stdin: { contents: modules.map(name => `export * from './src/citybuilder/${name}';`).join('\n'), resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent', loader: { '.css': 'empty' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const {
  createProject, CityBuilder, CityProjectStore, rebuildLocalEngineering, validatePlanningProject,
  placeGradeTransition, moveGradeTransition, flipGradeTransitionSide, removeGradeTransition,
  unifyWholeRoad, migrateExpresswayCrossSectionRules,
  updateRoadSectionSpec, applyExpresswaySectionPreset, convertSectionToDivided, addSectionServiceRoads,
  buildGradeTransitionIntents, reconcileRoadGradeTransitions, roadSpecAt, speedAt, nameAt,
  roadSectionsFor, builderMapDraft, createEngineeringTask, buildTaskFiles, bindBuilderTask,
  applyRoadEdit, writeNamingPath, renameRoadBase, rectangleRegion, setRoadStructure, detectCrossings, rebuildEngineering,
  roadWidth, effectiveSidewalkWidth, effectiveBikeWidth, isExpresswayMainline, buildExpressway, heightAt, pointOnRoadAt,
  compassBearingFromVector, roadCompassBearingAt, roadDirectionSummary, roadDisplayName, resolveCrossingLayers,
  createInterchange, createInterchangeTask, refreshInterchange, portAt, addReference,
} = api;

globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
const memory = new Map();
globalThis.localStorage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };

const cp = (x, z, y = 0) => ({ x, y, z, mode: 'corner', strength: 0.65 });
const makeRoad = (id, points, extra = {}) => ({
  id, name: id === 'main' ? '滨河大道' : id, presetId: 'arterial', speedLimit: 60, lanes: 4, laneWidth: 3.5,
  medianType: 'double-yellow', medianWidth: 1.2, bikeWidth: 1.5, sidewalkWidth: 2,
  controls: points.map(([x, z, y = 0]) => cp(x, z, y)),
  nameRanges: [], speedRanges: [], elevationKeys: [], ...extra,
});
function projectWith(roads) {
  const p = createProject();
  p.roads = roads;
  rebuildLocalEngineering(p, new Set(roads.map(r => r.id)));
  return p;
}
function harness(project) {
  const element = { classList: { remove() {}, toggle() {} }, hidden: true };
  return Object.assign(Object.create(CityBuilder.prototype), {
    project, changeVersion: 0, dirty: false, history: [], future: [], tool: 'select', drawMode: 'corner',
    selectedRoadIds: new Set(), selectedObjectIds: new Set(), selectedNodeKeys: [],
    draft: { controls: [], snaps: [], cursorMode: 'corner' },
    q: () => element, updateAll() {}, updateRender() {}, renderInspector() {}, updateSaveState() {}, toast() {},
    store: { async save() {} },
  });
}

const checks = [];
async function check(name, fn) {
  try { await fn(); checks.push(name); }
  catch (error) { console.error(`FAILED: ${name}`); throw error; }
}

await check('01 普通主干道中间设置转换点，后半段变为快速路，前半段保持原样', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [0, 0], [500, 0]])]);
  const { transition } = placeGradeTransition(p, { roadId: 'main', t: 0.4, upgradedSide: 'after' });
  assert.equal(p.roads.length, 1);
  assert.equal(roadSpecAt(p.roads[0], 0.2).presetId, 'arterial');
  assert.equal(roadSpecAt(p.roads[0], 0.7).presetId, 'expressway');
  assert.equal(transition.beforePresetId, 'arterial');
  assert.equal(transition.afterPresetId, 'expressway');
  assert.deepEqual(validatePlanningProject(p), []);
});

await check('02 保持原始 Road ID、中心线连续性及 Corridor 关系，不产生 Junction 与 RoadConnection', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]])]);
  p.expresswayCorridors = [{ id: 'corridor:main', name: '滨河走廊', roadIds: ['main'], routes: [{ id: 'r1', kind: 'main', roadIds: ['main'] }], sharedSections: [] }];
  const controlsBefore = structuredClone(p.roads[0].controls);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after' });
  assert.equal(p.roads.length, 1);
  assert.equal(p.roads[0].id, 'main');
  assert.deepEqual(p.roads[0].controls, controlsBefore);
  assert.equal(p.junctions.length, 0);
  assert.equal(p.connections.length, 0);
  assert.equal(p.expresswayCorridors[0].roadIds.length, 1);
  assert.equal(p.expresswayCorridors[0].roadIds[0], 'main');
  const sections = roadSectionsFor(p, p.roads[0]);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].presetId, 'arterial');
  assert.equal(sections[1].presetId, 'expressway');
});

await check('03 支持绑定已有控制节点作为转换点，不重复创建控制点', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [-100, 0], [500, 0]])]);
  const countBefore = p.roads[0].controls.length;
  const { transition } = placeGradeTransition(p, { roadId: 'main', t: 0.4, nodeIndex: 1, upgradedSide: 'after' });
  assert.equal(p.roads[0].controls.length, countBefore);
  assert.equal(transition.nodeIndex, 1);
  assert.ok(Math.abs(transition.t - 0.4) < 1e-6);
});

await check('04 拖动转换点实时调整位置，切换升级方向正确更新两侧', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]])]);
  const { transition } = placeGradeTransition(p, { roadId: 'main', t: 0.35, upgradedSide: 'after' });
  moveGradeTransition(p, 'main', transition.id, 0.65);
  assert.ok(Math.abs(p.roads[0].gradeTransitions[0].t - 0.65) < 1e-6);
  assert.equal(roadSpecAt(p.roads[0], 0.5).presetId, 'arterial');
  assert.equal(roadSpecAt(p.roads[0], 0.8).presetId, 'expressway');
  flipGradeTransitionSide(p, 'main', transition.id);
  assert.equal(roadSpecAt(p.roads[0], 0.5).presetId, 'expressway');
  assert.equal(roadSpecAt(p.roads[0], 0.8).presetId, 'arterial');
});

await check('05 删除转换点后恢复原道路属性，并支持撤销与重做', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]])]);
  const editor = harness(p);
  const initial = structuredClone(p);
  const { transition } = placeGradeTransition(p, { roadId: 'main', t: 0.4, upgradedSide: 'after' });
  editor.record(initial, true);
  assert.equal(roadSpecAt(editor.project.roads[0], 0.8).presetId, 'expressway');

  const afterPlace = structuredClone(editor.project);
  removeGradeTransition(editor.project, 'main', transition.id);
  editor.record(afterPlace, true);
  assert.equal(editor.project.roads[0].gradeTransitions, undefined);
  assert.equal(editor.project.roads[0].sectionSpecs.length, 0);
  assert.equal(roadSpecAt(editor.project.roads[0], 0.8).presetId, 'arterial');

  editor.undo();
  assert.equal(roadSpecAt(editor.project.roads[0], 0.8).presetId, 'expressway');
  editor.undo();
  assert.equal(editor.project.roads[0].gradeTransitions, undefined);
  editor.redo();
  assert.equal(roadSpecAt(editor.project.roads[0], 0.8).presetId, 'expressway');
});

await check('06 同一条道路设置多个转换点，正确表达 普通道路 → 快速路 → 普通道路', () => {
  const p = projectWith([makeRoad('main', [[-600, 0], [600, 0]])]);
  placeGradeTransition(p, { roadId: 'main', t: 0.3, upgradedSide: 'after' });
  placeGradeTransition(p, { roadId: 'main', t: 0.75, upgradedSide: 'before' });
  const r = p.roads[0];
  assert.equal(r.gradeTransitions.length, 2);
  assert.equal(r.sectionSpecs.length, 3);
  assert.equal(roadSpecAt(r, 0.15).presetId, 'arterial');
  assert.equal(roadSpecAt(r, 0.5).presetId, 'expressway');
  assert.equal(roadSpecAt(r, 0.9).presetId, 'arterial');
  const draft = builderMapDraft(p);
  assert.equal(draft.roads.length, 3);
  assert.deepEqual(draft.roads.map(seg => seg.roadClass), ['arterial', 'expressway', 'arterial']);
});

await check('07 默认保留名称、限速、车道数与隔离带，且快速路主线区段固定取消人行道及非机动车道', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]], { lanes: 6, laneWidth: 3.75, speedLimit: 55, medianType: 'barrier', medianWidth: 2.5, bikeWidth: 2, sidewalkWidth: 2.5 })]);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after' });
  const r = p.roads[0];
  const before = roadSpecAt(r, 0.2);
  const after = roadSpecAt(r, 0.8);
  assert.equal(p.roads.length, 1);
  assert.equal(before.presetId, 'arterial');
  assert.equal(before.bikeWidth, 2);
  assert.equal(before.sidewalkWidth, 2.5);
  assert.equal(after.presetId, 'expressway');
  assert.equal(nameAt(r, 0.8, p), '滨河大道');
  assert.equal(speedAt(r, 0.8), 55);
  assert.equal(after.lanes, 6);
  assert.equal(after.laneWidth, 3.75);
  assert.equal(after.medianType, 'barrier');
  assert.equal(after.medianWidth, 2.5);
  assert.equal(after.bikeWidth, 0);
  assert.equal(after.sidewalkWidth, 0);
  assert.equal((p.roadAssociations ?? []).length, 0);
});

await check('08 转换后快速路区段可独立调整断面预设、限速、高程、双幅及辅路，不影响前半段', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]])]);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after' });
  const expSpec = p.roads[0].sectionSpecs[1];
  applyExpresswaySectionPreset(p, 'main', expSpec.id, true);
  assert.equal(speedAt(p.roads[0], 0.8), 100);
  assert.equal(speedAt(p.roads[0], 0.2), 60);
  updateRoadSectionSpec(p, 'main', expSpec.id, { lanes: 6, structure: 'elevated', relativeHeight: 8, name: '滨河快速路' });
  const r = p.roads[0];
  assert.equal(roadSpecAt(r, 0.2).lanes, 4);
  assert.equal(roadSpecAt(r, 0.8).lanes, 6);
  assert.equal(nameAt(r, 0.2, p), '滨河大道');
  assert.equal(nameAt(r, 0.8, p), '滨河快速路');
  assert.equal(r.structureRanges.some(s => s.structure === 'elevated' && s.start >= 0.5), true);

  // Add service road on expressway section only, then convert expressway section to divided
  const serviceIds = addSectionServiceRoads(p, 'main', expSpec.id, 'right', 32, 'secondary');
  assert.ok(serviceIds.length >= 1);
  const { counterpartId } = convertSectionToDivided(p, 'main', expSpec.id, 24);
  assert.ok(p.roads.some(item => item.id === counterpartId));
  assert.equal(p.roads.find(item => item.id === 'main')?.id, 'main');
  assert.deepEqual(validatePlanningProject(p), []);
});

await check('09 既有路口、Junction ID、信号配置及交汇决策在等级转换后保持不变', () => {
  const p = projectWith([
    makeRoad('main', [[-500, 0], [500, 0]]),
    makeRoad('cross1', [[-200, -200], [-200, 200]]),
    makeRoad('cross2', [[250, -200], [250, 200]]),
  ]);
  assert.equal(p.junctions.length, 2);
  const jBefore = structuredClone(p.junctions);
  const cBefore = structuredClone(p.crossings);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after' });
  assert.deepEqual(p.junctions.map(j => j.id), jBefore.map(j => j.id));
  assert.deepEqual(p.junctions.map(j => j.signalized), jBefore.map(j => j.signalized));
  assert.deepEqual(p.crossings.map(c => c.decision), cBefore.map(c => c.decision));
});

await check('10 Agent 工程包完整导出转换点、两侧断面、软过渡范围及附近既有路口提示', async () => {
  const p = projectWith([
    makeRoad('main', [[-500, 0], [500, 0]]),
    makeRoad('crossNear', [[40, -200], [40, 200]]),
  ]);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after', note: '主干道渐变接入高架快速路' });
  const intents = buildGradeTransitionIntents(p, p.roads[0]);
  assert.equal(intents.length, 1);
  assert.equal(intents[0].beforeSection.presetId, 'arterial');
  assert.equal(intents[0].afterSection.presetId, 'expressway');
  assert.ok(intents[0].softTransitionRange.lengthMeters >= 40 && intents[0].softTransitionRange.soft === true);
  assert.equal(intents[0].hardConstraints.keepRoadId, 'main');
  assert.equal(intents[0].hardConstraints.noAutoJunctionAtTransition, true);
  assert.equal(intents[0].nearbyJunctions.length, 1);
  assert.equal(intents[0].note, '主干道渐变接入高架快速路');

  const task = createEngineeringTask(p, rectangleRegion({ x: -250, y: 0, z: -250 }, { x: 250, y: 0, z: 250 }), 'connection', 'modify-local', '处理快速路过渡段', ['main']);
  const files = await buildTaskFiles(p, task);
  const engCtx = JSON.parse(files['engineering-context.json']);
  assert.equal(engCtx.roadGradeTransitions.length, 1);
  const binding = await bindBuilderTask(p, task);
  assert.ok(binding.task.constraints.some(c => c.id.startsWith('grade-transition-hard:')));
  assert.ok(binding.task.constraints.some(c => c.id.startsWith('grade-transition-soft:')));
});

await check('11 明确的双幅关联允许同步转换；仅距离接近的独立道路不会误认为双幅', () => {
  const p = projectWith([
    makeRoad('northbound', [[-400, 10], [400, 10]]),
    makeRoad('nearby_other', [[-400, -10], [400, -10]]),
  ]);
  placeGradeTransition(p, { roadId: 'northbound', t: 0.5, upgradedSide: 'after', syncDivided: true });
  assert.equal(p.roads.find(r => r.id === 'nearby_other').gradeTransitions, undefined);

  const q = projectWith([makeRoad('dual', [[-400, 0], [400, 0]])]);
  applyRoadEdit(q, { kind: 'parallel', roadId: 'dual', mode: 'divided', side: 'both', offset: 22 });
  const other = q.roads.find(r => r.id !== 'dual');
  placeGradeTransition(q, { roadId: 'dual', t: 0.5, upgradedSide: 'after', syncDivided: true });
  assert.equal(q.roads.find(r => r.id === 'dual').gradeTransitions.length, 1);
  assert.equal(q.roads.find(r => r.id === other.id).gradeTransitions.length, 1);
});

await check('12 道路几何修改与命名工具协同：延伸/移点后合理迁移，命名工具保留自由边界', () => {
  const p = projectWith([makeRoad('main', [[0, 0], [500, 0]])]);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after' }); // x = 250
  p.roads[0].controls.push(cp(1000, 0)); // extend road to x=1000
  const warnings = reconcileRoadGradeTransitions(p, p.roads[0]);
  assert.equal(warnings.length, 0);
  assert.ok(Math.abs(p.roads[0].gradeTransitions[0].t - 0.25) < 1e-6);

  writeNamingPath(p, '中轴路', [{ roadId: 'main', t: 0 }, { roadId: 'main', t: 0.25 }]);
  assert.equal(nameAt(p.roads[0], 0.1, p), '中轴路');
});

await check('13 保存、刷新、重新读取与 JSON 导出导入后状态完全一致，正式地图未修改', async () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]])]);
  placeGradeTransition(p, { roadId: 'main', t: 0.4, upgradedSide: 'after', note: '持久化测试' });
  const store = new CityProjectStore();
  await store.save(p);
  const loaded = await store.get(p.id);
  const jsonRoundtrip = JSON.parse(JSON.stringify(loaded));
  assert.equal(loaded.roads[0].gradeTransitions.length, 1);
  assert.equal(jsonRoundtrip.roads[0].gradeTransitions[0].note, '持久化测试');
  assert.equal(roadSpecAt(jsonRoundtrip.roads[0], 0.2).presetId, 'arterial');
  assert.equal(roadSpecAt(jsonRoundtrip.roads[0], 0.8).presetId, 'expressway');
  assert.deepEqual(await hashes(), originalHashes);
});

await check('14 整体修改道路基础等级保留已有转换点与分段配置，只有显式统一整条道路才清除分段', () => {
  const p = projectWith([makeRoad('main', [[-500, 0], [500, 0]], { corridorId: 'cor:main' })]);
  placeGradeTransition(p, { roadId: 'main', t: 0.5, upgradedSide: 'after' });
  const expSpec = p.roads[0].sectionSpecs.find(s => s.presetId === 'expressway');
  updateRoadSectionSpec(p, 'main', expSpec.id, { speedLimit: 100, name: '滨河快速段', lanes: 6, structure: 'elevated', relativeHeight: 8 });
  const snapshotBeforeBaseChange = structuredClone(p);

  // Change whole-road base preset from arterial -> secondary (non-destructive!)
  applyRoadEdit(p, { kind: 'replace-preset', roadIds: ['main'], presetId: 'secondary' });
  const r = p.roads[0];
  assert.equal(r.id, 'main');
  assert.equal(r.corridorId, 'cor:main');
  assert.equal(r.presetId, 'secondary');
  assert.equal(r.gradeTransitions.length, 1);
  assert.equal(r.sectionSpecs.length, 2);
  assert.equal(roadSpecAt(r, 0.2).presetId, 'secondary');
  assert.equal(roadSpecAt(r, 0.8).presetId, 'expressway');
  assert.equal(speedAt(r, 0.8), 100);
  assert.equal(nameAt(r, 0.8, p), '滨河快速段');
  assert.equal(roadSpecAt(r, 0.8).lanes, 6);
  assert.equal(r.structureRanges.some(sr => sr.structure === 'elevated' && sr.start >= 0.5), true);

  // Explicit unifyWholeRoad removes transitions and sectionSpecs
  const beforeUnify = structuredClone(p);
  unifyWholeRoad(p, 'main', 'arterial', true);
  const unified = p.roads[0];
  assert.equal(unified.presetId, 'arterial');
  assert.equal(unified.gradeTransitions, undefined);
  assert.equal(unified.sectionSpecs.length, 0);
  assert.equal(speedAt(unified, 0.8), 60);
  assert.equal(nameAt(unified, 0.8, p), '滨河大道');
  // Undo simulation restores transitions
  assert.equal(beforeUnify.roads[0].gradeTransitions.length, 1);
  assert.equal(snapshotBeforeBaseChange.roads[0].id, 'main');
});

await check('15 快速路主线（地面/高架/隧道）无侧向慢行，旧方案迁移生效，但辅路与普通路保留人行/非机动车', () => {
  const p = projectWith([
    makeRoad('exp_ground', [[-300, 0], [300, 0]], { presetId: 'expressway', lanes: 6, medianWidth: 3, bikeWidth: 2, sidewalkWidth: 2.5 }),
    makeRoad('svc_road', [[-300, 40], [300, 40]], { presetId: 'secondary', lanes: 2, serviceRoad: { mainlineId: 'exp_ground', side: 'right', offset: 40 }, bikeWidth: 2, sidewalkWidth: 3 }),
    makeRoad('ordinary', [[-300, -100], [300, -100]], { presetId: 'arterial', lanes: 4, bikeWidth: 2.5, sidewalkWidth: 3 }),
  ]);
  // Legacy migration
  migrateExpresswayCrossSectionRules(p);
  const exp = p.roads.find(r => r.id === 'exp_ground');
  const svc = p.roads.find(r => r.id === 'svc_road');
  const ord = p.roads.find(r => r.id === 'ordinary');
  assert.equal(isExpresswayMainline(exp), true);
  assert.equal(isExpresswayMainline(svc), false);
  assert.equal(isExpresswayMainline(ord), false);
  assert.equal(roadSpecAt(exp, 0.5).bikeWidth, 0);
  assert.equal(roadSpecAt(exp, 0.5).sidewalkWidth, 0);
  const expNoShoulder = { ...exp, shoulderWidth: 0 };
  assert.equal(roadWidth(expNoShoulder), 6 * exp.laneWidth + 3); // no bike/sidewalk added
  // Service road & ordinary road must remain intact
  assert.equal(roadSpecAt(svc, 0.5).bikeWidth, 2);
  assert.equal(roadSpecAt(svc, 0.5).sidewalkWidth, 3);
  assert.equal(roadSpecAt(ord, 0.5).bikeWidth, 2.5);
  assert.equal(roadSpecAt(ord, 0.5).sidewalkWidth, 3);

  // Divided mainline + service roads via ExpresswayBuilder enforces 0 bike/sidewalk on mainline only
  buildExpressway(p, { kind: 'mainline', roadId: 'exp_ground', structure: 'elevated', height: 8, divided: true, gap: 16 });
  buildExpressway(p, { kind: 'service', roadId: 'exp_ground', side: 'right', offset: 36, presetId: 'secondary', width: 7, height: 0, start: 0, end: 1, gaps: [], connections: [] });
  const expAfter = p.roads.find(r => r.id === 'exp_ground');
  const newSvc = p.roads.find(r => r.serviceRoad?.mainRoadId === 'exp_ground' && r.id !== 'svc_road');
  assert.equal(effectiveBikeWidth(expAfter), 0);
  assert.equal(effectiveSidewalkWidth(expAfter), 0);
  assert.ok(effectiveSidewalkWidth(newSvc) > 0);
});

await check('16 立体交叉可视化上下层解析展示真实名称与高程，且重名道路可通过短 ID 区分', () => {
  const p = projectWith([
    makeRoad('road_alpha_1', [[-300, 0], [300, 0]], { name: '滨河大道', elevationModel: { structure: 'elevated', referenceHeight: 8.5, anchors: [], terrainBase: 'local' } }),
    makeRoad('road_beta_2', [[0, -300], [0, 300]], { name: '青年大街' }),
    makeRoad('road_alpha_dup', [[-300, 120], [300, 120]], { name: '滨河大道' }),
  ]);
  const c = p.crossings[0];
  c.relation = 'a-over'; c.clearance = 6;
  const layers = resolveCrossingLayers(p, c);
  assert.equal(layers.separated, true);
  assert.equal(layers.upperRoad.id, 'road_alpha_1');
  assert.ok(layers.upperName.includes('滨河大道'));
  assert.ok(layers.upperName.includes('lpha_1')); // duplicate name disambiguated by short ID
  assert.equal(layers.lowerRoad.id, 'road_beta_2');
  assert.equal(layers.lowerName, '青年大街'); // unique name stays clean
  assert.ok(layers.upperY > layers.lowerY);
});

await check('17 全局 8 方位地理识别（南北/东西/斜向/弯曲/双向/单向/重名/未命名）替代正向反向，并同步道路更名与 Agent 任务', async () => {
  assert.equal(compassBearingFromVector(0, -1), '北向');
  assert.equal(compassBearingFromVector(0, 1), '南向');
  assert.equal(compassBearingFromVector(1, 0), '东向');
  assert.equal(compassBearingFromVector(-1, 0), '西向');
  assert.equal(compassBearingFromVector(1, -1), '东北向');
  assert.equal(compassBearingFromVector(-1, 1), '西南向');

  const p = projectWith([
    makeRoad('r_ew', [[-200, 0], [200, 0]], { name: '长安街', travelDirection: 'two-way' }),
    makeRoad('r_ns', [[0, 200], [0, -200]], { name: '中轴路', travelDirection: 'forward' }),
    makeRoad('r_unnamed', [[-100, -100], [100, 100]], { name: '', travelDirection: 'two-way' }),
  ]);
  assert.equal(roadCompassBearingAt(p.roads[0], 0.5, 'forward').bearing, '东向');
  assert.equal(roadCompassBearingAt(p.roads[0], 0.5, 'reverse').bearing, '西向');
  assert.equal(roadCompassBearingAt(p.roads[1], 0.5, 'forward').bearing, '北向');
  assert.equal(roadCompassBearingAt(p.roads[2], 0.5, 'forward').bearing, '东南向');
  assert.ok(roadDisplayName(p, 'r_unnamed').startsWith('未命名道路'));
  assert.equal(roadDirectionSummary(p.roads[0]), '双向 (东向 / 西向)');
  assert.equal(roadDirectionSummary(p.roads[1]), '单向 · 北向');

  // Create interchange & check movement labels & Agent task package
  const plan = createInterchange(p, rectangleRegion({ x: -220, y: 0, z: -220 }, { x: 220, y: 0, z: 220 }));
  plan.presetId = 'cloverleaf';
  plan.completion = 'preset';
  refreshInterchange(p, plan);
  const task = createInterchangeTask(p, plan);
  const binding = await bindBuilderTask(p, task);
  const icConstraint = binding.task.constraints.find(c => c.id.startsWith('interchange:'));
  assert.ok(icConstraint);
  assert.ok(!binding.task.description.includes('正向'));
  assert.ok(!binding.task.description.includes('反向'));
  assert.ok(binding.task.description.includes('长安街'));
  assert.ok(icConstraint.data.fromLabel.includes('东向') || icConstraint.data.fromLabel.includes('北向') || icConstraint.data.fromLabel.includes('西向') || icConstraint.data.fromLabel.includes('南向'));

  // Rename road and check updated task/label reflects new name immediately
  renameRoadBase(p, p.roads[0], '复兴大道');
  assert.equal(roadDisplayName(p, 'r_ew'), '复兴大道');
  const task2 = createInterchangeTask(p, plan);
  const binding2 = await bindBuilderTask(p, task2);
  assert.ok(binding2.task.description.includes('复兴大道'));
});

await check('18 下层道路为隧道时，上层不交汇的道路保持地面通行（不强制设为高架或生成 overpass）', () => {
  const p = createProject('隧道与地面道路立体分离测试');
  const surface = makeRoad('surface_road', [[-300, 0], [300, 0]], { name: '地上大街' });
  const tunnel = makeRoad('tunnel_road', [[0, -300], [0, 300]], { name: '地下隧道' });
  setRoadStructure(surface, 'ground', 0);
  setRoadStructure(tunnel, 'tunnel', -7);
  p.roads = [surface, tunnel];
  p.crossings = detectCrossings(p, surface, [tunnel]);
  assert.equal(p.crossings.length, 1);
  const c = p.crossings[0];
  assert.equal(c.relation, 'b-under');
  assert.equal(c.kind, 'underpass');
  assert.equal(c.elevationResolved, true);
  assert.equal(pointOnRoadAt(surface, 0.5).y + heightAt(p, surface, 0.5), 0);
  assert.equal(pointOnRoadAt(tunnel, 0.5).y + heightAt(p, tunnel, 0.5), -7);

  rebuildEngineering(p);
  assert.equal(p.engineering.some(w => w.roadId === 'surface_road' && w.kind === 'overpass'), false);
  assert.equal(p.engineering.some(w => w.roadId === 'tunnel_road' && w.kind === 'tunnel'), true);

  // Also test CityBuilder.setCrossingUpperRoad picking surface_road over subterranean tunnel_road keeps surface_road on ground
  const builder = Object.assign(Object.create(CityBuilder.prototype), {
    project: p,
    record() {},
    updateAll() {},
    toast() {},
    refreshInfrastructure() { rebuildEngineering(p); },
    crossingById(id) { return p.crossings.find(v => v.id === id); },
  });
  builder.setCrossingUpperRoad(c.id, 'surface_road');
  assert.equal(p.crossings[0].relation, 'b-under');
  assert.equal(p.crossings[0].elevationResolved, true);
  assert.equal(pointOnRoadAt(surface, 0.5).y + heightAt(p, surface, 0.5), 0);
  assert.equal(p.engineering.some(w => w.roadId === 'surface_road' && w.kind === 'overpass'), false);
});

await check('19 道路后半段已从快速路转回普通道路时，南端大幅延长与弯曲仍保持普通道路属性而不被快速路污染', () => {
  const p = createProject();
  p.roads.push(makeRoad('victory_st', [[0, 0], [0, 1000]], { name: '胜利大街', presetId: 'arterial', speedLimit: 60 }));
  placeGradeTransition(p, { roadId: 'victory_st', t: 0.35, upgradedSide: 'after', targetPresetId: 'expressway' });
  placeGradeTransition(p, { roadId: 'victory_st', t: 0.70, upgradedSide: 'before', targetPresetId: 'expressway' });

  let road = p.roads.find(r => r.id === 'victory_st');
  // Customize middle expressway section to 100 km/h expressway preset (lanes=6, barrier, 0 sidewalk)
  const midSpec = road.sectionSpecs[1];
  assert.equal(midSpec.presetId, 'expressway');
  applyExpresswaySectionPreset(p, road.id, midSpec.id, true);
  updateRoadSectionSpec(p, road.id, midSpec.id, { lanes: 6, medianType: 'barrier' });
  road = p.roads.find(r => r.id === 'victory_st');
  assert.equal(road.sectionSpecs[2].presetId, 'arterial');
  assert.equal(road.sectionSpecs[2].lanes, 4);
  assert.equal(road.sectionSpecs[2].medianType, 'double-yellow');

  // Extend the south end much longer (from 1000m to ~3500m) with a large curve/bend via finishDraft extend flow
  const editor = Object.assign(harness(p), { record() {}, ensureSnapCrossings() {}, refreshCrossings() {}, refreshInfrastructure() {} });
  editor.extend = { roadId: 'victory_st', end: 'end', base: road.controls.map(c => ({ ...c })) };
  editor.draft.controls = [cp(0, 1000), { ...cp(0, 1400), mode: 'smooth' }, { ...cp(600, 2100), mode: 'smooth' }, { ...cp(200, 2800), mode: 'smooth' }, cp(-400, 3200)];
  editor.draft.snaps = editor.draft.controls.map(() => undefined);
  editor.finishDraft();

  road = p.roads.find(r => r.id === 'victory_st');
  assert.equal(road.gradeTransitions.length, 2);
  assert.ok(road.gradeTransitions[0].t < road.gradeTransitions[1].t);

  // Extended southern rear section must retain arterial preset, 4 lanes, double-yellow median, 60 km/h & sidewalk (NOT expressway!)
  assert.equal(road.sectionSpecs.length, 3);
  assert.equal(road.sectionSpecs[0].presetId, 'arterial');
  assert.equal(road.sectionSpecs[1].presetId, 'expressway');
  assert.equal(road.sectionSpecs[1].speedLimit, 100);
  assert.equal(road.sectionSpecs[1].lanes, 6);
  assert.equal(road.sectionSpecs[2].presetId, 'arterial');
  assert.equal(road.sectionSpecs[2].lanes, 4);
  assert.equal(road.sectionSpecs[2].medianType, 'double-yellow');
  assert.equal(roadSpecAt(road, 0.85).presetId, 'arterial');
  assert.equal(speedAt(road, 0.85), 60);
  assert.ok(effectiveSidewalkWidth(roadSpecAt(road, 0.85)) > 0, 'Southern ordinary section must preserve sidewalk');

  // Also test expressway-base road downgraded to arterial near south end, then extended long with a bend near T
  const p2 = createProject();
  p2.roads.push(makeRoad('victory_exp', [[0, 0], [0, 1000]], { name: '胜利大街B', presetId: 'expressway', speedLimit: 100, medianType: 'barrier', sidewalkWidth: 0, bikeWidth: 0 }));
  placeGradeTransition(p2, { roadId: 'victory_exp', t: 0.70, upgradedSide: 'before', targetPresetId: 'expressway' });
  let r2 = p2.roads.find(r => r.id === 'victory_exp');
  assert.equal(r2.sectionSpecs[0].presetId, 'expressway');
  assert.equal(r2.sectionSpecs[1].presetId, 'arterial');
  r2.controls.push({ ...cp(400, 1400), mode: 'smooth' }, { ...cp(60, 720), mode: 'smooth' }, cp(-300, 3500));
  reconcileRoadGradeTransitions(p2, r2);
  assert.equal(r2.sectionSpecs[0].presetId, 'expressway');
  assert.equal(r2.sectionSpecs[1].presetId, 'arterial');
  assert.equal(roadSpecAt(r2, 0.90).presetId, 'arterial');
  assert.ok(r2.gradeTransitions[0].t < 0.25, 'Transition should stay near original x=0,z=700 station');
});

await check('20 支持快速路转换为高速，并可独立切换编辑转换点前后两个区段且刷新检查器签名', () => {
  const p = projectWith([makeRoad('exp_to_hw', [[0, 0], [0, 1200]], {
    name: '机场连接线', presetId: 'expressway', speedLimit: 80, medianType: 'barrier', lanes: 6, sidewalkWidth: 0, bikeWidth: 0,
  })]);
  const { transition } = placeGradeTransition(p, { roadId: 'exp_to_hw', t: 0.5, upgradedSide: 'after', targetPresetId: 'highway' });
  let road = p.roads[0];
  assert.equal(road.gradeTransitions.length, 1);
  assert.equal(transition.beforePresetId, 'expressway');
  assert.equal(transition.afterPresetId, 'highway');
  assert.equal(road.sectionSpecs.length, 2);
  assert.equal(road.sectionSpecs[0].presetId, 'expressway');
  assert.equal(road.sectionSpecs[1].presetId, 'highway');
  assert.equal(roadSpecAt(road, 0.2).presetId, 'expressway');
  assert.equal(roadSpecAt(road, 0.8).presetId, 'highway');

  // Independently edit both before & after sections
  updateRoadSectionSpec(p, 'exp_to_hw', road.sectionSpecs[0].id, { speedLimit: 80, lanes: 4, name: '机场快速路北段' });
  updateRoadSectionSpec(p, 'exp_to_hw', road.sectionSpecs[1].id, { speedLimit: 120, lanes: 6, name: '机场高速南段' });
  road = p.roads[0];
  assert.equal(speedAt(road, 0.2), 80);
  assert.equal(speedAt(road, 0.8), 120);
  assert.equal(roadSpecAt(road, 0.2).lanes, 4);
  assert.equal(roadSpecAt(road, 0.8).lanes, 6);
  assert.equal(nameAt(road, 0.2, p), '机场快速路北段');
  assert.equal(nameAt(road, 0.8, p), '机场高速南段');

  // Verify inspector structural signature invalidates when switching selectedSectionSpecId between both sections
  const editor = harness(p);
  editor.selectedRoadId = 'exp_to_hw';
  editor.selectedSectionSpecId = road.sectionSpecs[0].id;
  const sig0 = editor.roadPanelStructSig(road);
  editor.selectedSectionSpecId = road.sectionSpecs[1].id;
  const sig1 = editor.roadPanelStructSig(road);
  editor.selectedSectionSpecId = undefined;
  const sigNone = editor.roadPanelStructSig(road);
  assert.notEqual(sig0, sig1, 'switching between before and after section must invalidate inspector signature');
  assert.notEqual(sig1, sigNone, 'collapsing section editor must invalidate inspector signature');
  assert.deepEqual(validatePlanningProject(p), []);
});

console.log(JSON.stringify({ passed: true, checks: checks.length, cases: checks }, null, 2));
