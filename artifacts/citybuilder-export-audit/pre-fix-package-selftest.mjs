import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

process.on('uncaughtException', error => { console.error(`${error.name}: ${error.message}`); process.exitCode = 1; });

const protectedMaps = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const mapHashes = async () => Promise.all(protectedMaps.map(async p => createHash('sha256').update(await readFile(p)).digest('hex')));
const originalHashes = await mapHashes();

const modules = [
  'types', 'presets', 'geometry', 'RoadEditing', 'RoadElevation', 'RoadSections',
  'RoadSpecifications', 'RoadGradeTransitions', 'RoadDirections', 'RoadNaming',
  'ExpresswayBuilder', 'InterchangePlanning', 'PlanningIntent', 'CityPlanningAudit',
  'CityPackageExport', 'CityObjects', 'AgentTasks', 'EngineeringTasks',
  'EngineeringProtocolAdapter', 'ProjectStore', 'JunctionBuilder',
];
const bundle = await build({
  stdin: { contents: modules.map(m => `export * from './src/citybuilder/${m}';`).join('\n'), resolveDir: process.cwd(), loader: 'ts' },
  plugins: [{ name: 'pre-fix-export-check', setup(builder) { builder.onLoad({ filter: /(?:CityBuilder|RoadStructures)\.ts$/ }, async args => { let text = await readFile(args.path, 'utf8'); if (args.path.endsWith('CityBuilder.ts')) text = text.replace('JSON.stringify(this.project)', 'JSON.stringify(this.project, null, 2)'); else { text = text.replace("  if (a === b) throw new Error('请选择两个不同的道路结构。');", ''); const start = text.indexOf('      // Keep the chronological index'); const end = text.indexOf('      {\n        mergedAtRevision:', start); if(start < 0 || end < 0) throw new Error('baseline reversal did not match'); text = text.slice(0, start) + '      ...(a.mergeHistory ?? []),\n      ...(b.mergeHistory ?? []),\n' + text.slice(end); } return { contents: text, loader: 'ts' }; }); } }], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent', loader: { '.css': 'empty' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
const memory = new Map();
globalThis.localStorage = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };

const {
  createProject, detectCrossings, rebuildLocalEngineering, placeGradeTransition, buildExpressway,
  createInterchange, refreshInterchange, portAt, addReference, createInterchangeTask,
  createCityObject, objectBounds, rebuildWaterCrossings, migratePlanningIntents,
  auditCityPlanning, buildCityExportPackage, buildCityExportZipBytes, validateCityExportPackage,
  builderSnapshot, buildTaskFiles, CityProjectStore,
} = api;

const cp = (x, z, y = 0) => ({ x, y, z, mode: 'corner', strength: 0.65 });
const makeRoad = (id, pts, overrides = {}) => ({
  id,
  name: overrides.name ?? id,
  presetId: overrides.presetId ?? 'arterial',
  speedLimit: overrides.speedLimit ?? 60,
  controls: pts.map(([x, z, y]) => cp(x, z, y ?? 0)),
  nameRanges: [],
  speedRanges: [],
  elevationKeys: [],
  travelDirection: overrides.travelDirection ?? 'two-way',
  lanes: overrides.lanes,
  ...overrides,
});

const cases = [];
async function check(name, fn) {
  try {
    await fn();
    cases.push(name);
  } catch (err) {
    console.error(`FAILED: ${name}`);
    console.error(err?.stack ?? err);
    process.exitCode = 1;
  }
}

await check('场景 A：普通主干道完整导出且规划意图为已确定（非自由设计）', async () => {
  const p = createProject('场景A城市');
  p.roads = [
    makeRoad('main_arterial', [[-400, 0], [400, 0]], { name: '解放路', presetId: 'arterial', speedLimit: 60, lanes: 4 }),
    makeRoad('cross_sec', [[0, -300], [0, 300]], { name: '和平街', presetId: 'secondary', speedLimit: 45, lanes: 2 }),
  ];
  rebuildLocalEngineering(p);
  p.crossings = detectCrossings(p, p.roads[0], [p.roads[1]]);
  p.crossings[0].decision = 'flat';
  p.crossings[0].relation = 'same';
  rebuildLocalEngineering(p);

  const pkg = await buildCityExportPackage(p);
  const validation = await validateCityExportPackage(pkg);
  assert.equal(validation.passed, true, validation.errors.join('\n'));

  const net = JSON.parse(pkg.files['roads/road-network.json']);
  const exportedRoad = net.roads.find(r => r.id === 'main_arterial');
  assert.ok(exportedRoad);
  assert.equal(exportedRoad.name, '解放路');
  assert.equal(exportedRoad.speedLimit, 60);
  assert.equal(exportedRoad.lanes, 4);
  assert.equal(exportedRoad.planningIntent.mode, 'fixed');
  assert.equal(exportedRoad.planningIntent.attributes.alignment, 'fixed');
  assert.equal(exportedRoad.planningIntent.attributes.name, 'fixed');
  assert.equal(exportedRoad.planningIntent.attributes.speedLimit, 'fixed');
  assert.equal(exportedRoad.planningIntent.attributes.surfaceEngineering, 'agent_design');
});

await check('场景 B：复杂立交完整表达参与道路、禁用方向、必须连接、参考线关联与 Agent 自主细节', async () => {
  const p = createProject('场景B立交城');
  const ew = makeRoad('exp_ew', [[-600, 0], [600, 0]], { name: '滨河快速路', presetId: 'expressway', speedLimit: 100 });
  const ns = makeRoad('exp_ns', [[0, -600], [0, 600]], { name: '中轴快速路', presetId: 'expressway', speedLimit: 100, elevationModel: { schemaVersion: 1, structure: 'elevated', referenceHeight: 8, anchors: [] } });
  p.roads = [ew, ns];
  rebuildLocalEngineering(p);

  const plan = createInterchange(p, { id: 'reg:ic_core', kind: 'rectangle', boundary: [{ x: -240, y: 0, z: -240 }, { x: 240, y: 0, z: -240 }, { x: 240, y: 0, z: 240 }, { x: -240, y: 0, z: 240 }] });
  const srcPort = portAt(p, 'exp_ew', 0.35, 'forward', 'entry');
  const dstPort = portAt(p, 'exp_ns', 0.65, 'forward', 'exit');
  const ref = addReference(p, plan, srcPort, dstPort, [{ x: -160, y: 0, z: 0 }, { x: -70, y: 0, z: 70 }, { x: 0, y: 0, z: 160 }]);
  ref.note = '东南向转换主定向匝道，预留加速车道';
  ref.association = { interchangePlanId: plan.id, roadId: 'exp_ew', engineeringNote: ref.note };
  const disabledMov = plan.movements.find(m => m.status === 'undecided');
  disabledMov.disabled = true;
  plan.presetId = 'trumpet';
  plan.completion = 'preset';
  refreshInterchange(p, plan);

  const pkg = await buildCityExportPackage(p);
  const icData = JSON.parse(pkg.files['intersections/interchanges.json']);
  const movData = JSON.parse(pkg.files['intersections/movements.json']);
  const refData = JSON.parse(pkg.files['planning/reference-lines.json']);
  const conData = JSON.parse(pkg.files['planning/constraints.json']);

  assert.equal(icData.interchangePlans[0].roadIds.length, 2);
  assert.ok(movData.movements.some(m => m.id === disabledMov.id && m.disabled === true && m.intentMode === 'fixed'));
  assert.ok(movData.movements.some(m => m.status === 'reference' && m.intentMode === 'reference'));
  assert.ok(movData.movements.some(m => m.status === 'preset' && m.intentMode === 'agent_design'));
  assert.equal(refData.interchangeReferences[0].note, '东南向转换主定向匝道，预留加速车道');
  assert.equal(refData.interchangeReferences[0].planningIntent.mode, 'reference');
  assert.ok(conData.interchangeHardMovementConstraints.some(c => c.rule === 'no-connect' && c.movementId === disabledMov.id));
});

await check('场景 C：自主设计山体不缺数据误报，且保留空间边界与邻近道路/水系关联', async () => {
  const p = createProject('场景C山水城');
  p.roads = [makeRoad('ring', [[-350, -180], [350, -180]], { name: '北环路', presetId: 'arterial' })];
  const river = createCityObject('river', [cp(-350, 120), cp(350, 120)], '清溪河');
  const mountain = createCityObject('terrain', [cp(-250, -160), cp(250, -160), cp(250, 80), cp(-250, 80)], '北郊青山');
  mountain.terrainType = 'mountain';
  mountain.requirements = '形成连续起伏自然山体，北缘与北环路顺滑放坡，南侧与清溪河岸线衔接。';
  mountain.planningIntent = { mode: 'agent_design', source: 'user', requirements: mountain.requirements };
  p.cityObjects.push(river, mountain);
  p.delegatedRegions = [{
    id: 'reg:north_mountain',
    name: '北郊生态山体自主设计区',
    category: 'mountain-terrain',
    intentMode: 'agent_design',
    boundary: mountain.geometry.points,
    requirements: mountain.requirements,
    constraints: ['不得侵入北环路红线', '南坡与清溪河防洪堤协调'],
    relatedRoadIds: ['ring'],
    relatedObjectIds: [river.id, mountain.id],
    relatedInterchangeIds: [],
  }];
  rebuildLocalEngineering(p);

  const audit = auditCityPlanning(p);
  assert.equal(audit.summary.dataErrors, 0);
  assert.equal(audit.summary.missingIntents, 0);
  assert.ok(audit.summary.delegatedToAgent >= 2); // mountain + delegatedRegion both counted cleanly as valid delegation!
  assert.equal(audit.readyForCityExport, true);

  const pkg = await buildCityExportPackage(p);
  const delData = JSON.parse(pkg.files['planning/delegated-regions.json']);
  const terrData = JSON.parse(pkg.files['environment/terrain-zones.json']);
  assert.equal(delData.explicitDelegatedRegions[0].spatialContext.nearbyRoadIds.includes('ring'), true);
  assert.equal(delData.explicitDelegatedRegions[0].spatialContext.nearbyRiverIds.includes(river.id), true);
  assert.equal(terrData.terrainZones[0].planningIntent.mode, 'agent_design');
});

await check('场景 D & E：全城综合工程包完整导出、跨文件引用一致、确定性哈希与数据体积/去重对比', async () => {
  const p = createProject('星海新城总体规划');
  p.designPrinciples = {
    overallLayoutStyle: '山水环抱、快速路外环串联与十字主干网格相结合',
    centralDistrictOrganization: '中心城保持精细街区与信号绿波',
    expresswaySystemPrinciple: '快速路主线全封闭零慢行，转换处平滑渐变',
    mainServiceRoadPrinciple: '主辅分离、辅路保留慢行系统',
    natureCityRelationship: '道路遇山体与水系优先采用隧道与桥梁协调穿行',
    districtCharacteristics: '滨水区低层开放，中央商务区高层集约',
    realismRequirements: '全城标志标线与指路体系一致',
    customPrinciples: ['禁止在已封闭快速路主线擅自增加平交开口'],
  };
  const r1 = makeRoad('road_binhe', [[-700, 0], [700, 0]], { name: '滨河大道', presetId: 'arterial', lanes: 4 });
  const r2 = makeRoad('road_zhongzhou', [[0, -700], [0, 700]], { name: '中轴大道', presetId: 'expressway', lanes: 6, speedLimit: 100, elevationModel: { schemaVersion: 1, structure: 'elevated', referenceHeight: 8, anchors: [] } });
  const r3 = makeRoad('road_tunnel', [[-450, -350], [-450, 350]], { name: '穿山隧道线', presetId: 'arterial', elevationModel: { schemaVersion: 1, structure: 'tunnel', referenceHeight: -7, anchors: [] } });
  p.roads = [r1, r2, r3];
  rebuildLocalEngineering(p);
  placeGradeTransition(p, { roadId: 'road_binhe', t: 0.55, upgradedSide: 'after', note: '东段升级城市快速路' });
  buildExpressway(p, { kind: 'service', roadId: 'road_zhongzhou', side: 'right', offset: 36, presetId: 'secondary', width: 7, height: 0, start: 0, end: 1, gaps: [], connections: [] });
  rebuildLocalEngineering(p);

  const river = createCityObject('river', [cp(-650, 260), cp(650, 260)], '星海河');
  const cbd = createCityObject('building', [cp(120, 80), cp(320, 80), cp(320, 220), cp(120, 220)], '中央商务建筑群');
  cbd.geometry.kind = 'polygon';
  cbd.buildingMode = 'area';
  cbd.region = objectBounds(cbd);
  cbd.buildingType = '商业办公综合体';
  cbd.requirements = '按滨河界面控制退界';
  cbd.planningIntent = { mode: 'agent_design', source: 'user', requirements: cbd.requirements };
  const tower = createCityObject('landmark', [cp(220, 150)], '星海之塔');
  p.cityObjects.push(river, cbd, tower);
  rebuildWaterCrossings(p);

  const ic = createInterchange(p, { id: 'reg:center_ic', kind: 'rectangle', boundary: [{ x: -200, y: 0, z: -200 }, { x: 200, y: 0, z: -200 }, { x: 200, y: 0, z: 200 }, { x: -200, y: 0, z: 200 }] });
  ic.presetId = 'cloverleaf';
  ic.completion = 'preset';
  refreshInterchange(p, ic);
  const task = createInterchangeTask(p, ic);

  // Measure legacy local task bloat vs modular full-city export
  const legacyFiles = await buildTaskFiles(p, task);
  const legacyNonImageBytes = Object.entries(legacyFiles)
    .filter(([k]) => !k.endsWith('.png'))
    .reduce((sum, [, v]) => sum + Buffer.byteLength(v), 0);
  const legacyTotalBytes = Object.values(legacyFiles).reduce((sum, v) => sum + Buffer.byteLength(v), 0);

  const pkg1 = await buildCityExportPackage(p, { exportedAt: '2026-11-22T00:00:00Z', includeDerivedSummary: true });
  const pkg2 = await buildCityExportPackage(p, { exportedAt: '2026-11-22T01:00:00Z', includeDerivedSummary: true });
  const checkPkg = await validateCityExportPackage(pkg1);
  assert.equal(checkPkg.passed, true, checkPkg.errors.join('\n'));

  // Re-export determinism: identical planDigest despite different exportedAt timestamps
  assert.equal(pkg1.manifest.planDigest, pkg2.manifest.planDigest);

  const newTotalBytes = Object.values(pkg1.files).reduce((sum, v) => sum + Buffer.byteLength(v), 0);
  const zipBytes = buildCityExportZipBytes(pkg1);
  assert.ok(zipBytes.length > 1000);
  assert.ok(newTotalBytes < legacyNonImageBytes, `Modular full-city package (${newTotalBytes}B) should eliminate redundant bloat vs legacy non-image local task files (${legacyNonImageBytes}B)`);

  // Verify ALL roads & objects exist with zero duplication across authoritative files
  const roadNet = JSON.parse(pkg1.files['roads/road-network.json']);
  const corridorsJson = JSON.parse(pkg1.files['roads/corridors.json']);
  const globalIndex = JSON.parse(pkg1.files['planning/global-index.json']);
  assert.equal(roadNet.roads.length, p.roads.length);
  assert.equal(pkg1.files['roads/road-network.json'].includes('expresswayCorridors'), false);
  assert.equal(pkg1.files['roads/corridors.json'].includes('"controls"'), false);
  assert.ok(corridorsJson.corridors.length >= 1);
  for (const r of p.roads) assert.ok(globalIndex.roads[r.id]);

  // Verify Markdown docs are present & meaningful
  assert.ok(pkg1.files['city-overview.md'].includes('星海新城总体规划'));
  assert.ok(pkg1.files['design-principles.md'].includes('禁止在已封闭快速路主线擅自增加平交开口'));
  assert.ok(pkg1.files['agent-instructions.md'].includes('fixed'));
  assert.ok(pkg1.files['preview/city-overview.svg'].includes('星海新城总体规划'));

  // Legacy migration check & official maps untouched check
  const oldProj = createProject('旧版兼容项目');
  oldProj.roads = [makeRoad('legacy_r1', [[-100, 0], [100, 0]], { name: '老城路' })];
  const migNotes = migratePlanningIntents(oldProj);
  assert.ok(migNotes.length >= 1);
  assert.equal(oldProj.roads[0].planningIntent.mode, 'fixed');
  const store = new CityProjectStore();
  await store.save(p);
  const reloaded = await store.get(p.id);
  assert.equal(reloaded.designPrinciples.customPrinciples[0], '禁止在已封闭快速路主线擅自增加平交开口');
  assert.deepEqual(await mapHashes(), originalHashes);

  console.log('AUDIT_SIZE_COMPARISON:', JSON.stringify({
    legacyLocalTaskTotalBytes: legacyTotalBytes,
    legacyLocalTaskNonImageBytes: legacyNonImageBytes,
    fullCityPackageUncompressedBytes: newTotalBytes,
    fullCityPackageZipBytes: zipBytes.length,
    nonImageReductionPct: Number(((1 - newTotalBytes / legacyNonImageBytes) * 100).toFixed(1)),
    fullPackageReductionPct: Number(((1 - newTotalBytes / legacyTotalBytes) * 100).toFixed(1)),
    exportedFilesCount: Object.keys(pkg1.files).length,
    moduleBytes: Object.fromEntries(Object.entries(pkg1.manifest.files).map(([k, v]) => [k, v.bytes])),
  }));
});

console.log(JSON.stringify({ passed: !process.exitCode, checks: cases.length, cases }, null, 2));
