import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

process.on('uncaughtException', error => {
  console.error(`${error.name}: ${error.message}`);
  process.exitCode = 1;
});

const protectedMaps = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const mapHashes = async () => Promise.all(protectedMaps.map(async p => createHash('sha256').update(await readFile(p)).digest('hex')));
const originalHashes = await mapHashes();

const modules = [
  'types', 'presets', 'geometry', 'CityBuilder', 'ProjectStore', 'RoadEditing',
  'ExpresswayBuilder', 'InterchangePlanning', 'PlanningIntent', 'PlanningGeometry',
  'CityObjects', 'CityPlanningAudit', 'CityPackageExport', 'CityPackageReading',
  'SpatialPlanning', 'BlockDetection',
];
const bundle = await build({
  stdin: { contents: modules.map(m => `export * from './src/citybuilder/${m}';`).join('\n'), resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent', loader: { '.css': 'empty' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
const memory = new Map();
globalThis.localStorage = { getItem: k => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };

const {
  createProject, rebuildLocalEngineering, createInterchange, createCityObject, objectBounds,
  createCityFacility, convertFacilityGeometryMode, createDevelopmentArea, analyzeSpatialRelations,
  migrateLegacyBuildingObjects, confirmLegacyObjectAsFacility, confirmLegacyObjectAsDevelopmentArea,
  rollbackSpatialPlanningMigration, effectiveRoadNamingStatus, syncDetectedBlocks,
  findContiguousBlockIds, selectBlocksInPolygon, applyBatchBlockAssignment, clearBlockAssignments,
  auditCityPlanning, buildCityExportPackage, validateCityExportPackage, CITY_PACKAGE_SCHEMA_VERSION,
} = api;

const pt = (x, z, y = 0) => ({ x, y, z });
const cp = (x, z, y = 0) => ({ x, y, z, mode: 'corner', strength: 0.65 });
const road = (id, pts, extra = {}) => ({
  id,
  name: extra.name ?? id,
  presetId: extra.presetId ?? 'arterial',
  speedLimit: extra.speedLimit ?? 60,
  controls: pts.map(([x, z, y]) => cp(x, z, y ?? 0)),
  nameRanges: [],
  speedRanges: [],
  elevationKeys: [],
  ...extra,
});

const checks = [];
async function check(name, fn) {
  try {
    await fn();
    checks.push(name);
  } catch (err) {
    console.error(`FAILED: ${name}`);
    console.error(err?.stack ?? err);
    process.exitCode = 1;
  }
}

await check('01 城市设施统一模型：8类关键设施、点位/区域双模式及无损互转', () => {
  const trainPt = createCityFacility({ name: '丰城东站（概略点）', category: 'transport', facilityType: '火车站', geometryMode: 'point', points: [pt(100, 100)] });
  const trainArea = createCityFacility({
    name: '丰城站区', category: 'transport', facilityType: '火车站', geometryMode: 'area',
    points: [pt(200, 100), pt(380, 100), pt(380, 240), pt(200, 240)],
  });
  const airport = createCityFacility({
    name: '星海国际机场', category: 'transport', facilityType: '机场', geometryMode: 'area',
    points: [pt(-800, -600), pt(-300, -600), pt(-300, -200), pt(-800, -200)],
  });
  const university = createCityFacility({
    name: '丰城大学主校区', category: 'education', facilityType: '大学', geometryMode: 'area',
    points: [pt(-400, 200), pt(-100, 200), pt(-100, 480), pt(-400, 480)],
  });
  const gymPt = createCityFacility({ name: '市体育馆', category: 'sports', facilityType: '体育馆', geometryMode: 'point', points: [pt(50, -80)] });
  const sportsCenter = createCityFacility({
    name: '奥体体育中心', category: 'sports', facilityType: '体育中心', geometryMode: 'area',
    points: [pt(400, -400), pt(650, -400), pt(650, -180), pt(400, -180)],
  });
  const govPt = createCityFacility({ name: '市政府', category: 'civic-culture', facilityType: '市政府', geometryMode: 'point', points: [pt(0, 0)] });
  const customFac = createCityFacility({
    name: '江畔天文科普馆', category: 'custom', facilityType: '天文台与科普馆', geometryMode: 'point', points: [pt(-60, -180)],
    requirements: '保持观星视野开阔',
  });

  const all = [trainPt, trainArea, airport, university, gymPt, sportsCenter, govPt, customFac];
  assert.equal(all.length, 8);
  assert.equal(trainPt.geometryMode, 'point');
  assert.equal(trainArea.geometryMode, 'area');
  assert.equal(customFac.facilityType, '天文台与科普馆');

  // Lossless point -> area -> point retains original point AND expanded polygon
  convertFacilityGeometryMode(trainPt, 'area', 80);
  assert.equal(trainPt.geometryMode, 'area');
  assert.equal(trainPt.geometry.points.length, 4);
  assert.deepEqual(trainPt.savedPoint, pt(100, 100));
  convertFacilityGeometryMode(trainPt, 'point');
  assert.equal(trainPt.geometryMode, 'point');
  assert.deepEqual(trainPt.geometry.points[0], pt(100, 100));
  assert.equal(trainPt.savedPolygon.length, 4);

  // Lossless area -> point -> area retains original authored polygon
  const origPoly = structuredClone(university.geometry.points);
  convertFacilityGeometryMode(university, 'point');
  assert.equal(university.geometryMode, 'point');
  convertFacilityGeometryMode(university, 'area');
  assert.deepEqual(university.geometry.points, origPoly);
});

await check('02 城市开发区：5类用地、相邻过渡及与设施区域包含/重叠优先级', () => {
  const p = createProject('开发区空间关系城');
  const resNormal = createDevelopmentArea({
    name: '城西普通居住区', landUseCategory: 'residential', landUseType: '普通居住区',
    boundary: [pt(-500, -200), pt(-200, -200), pt(-200, 100), pt(-500, 100)],
    density: 'medium', buildingForm: 'mixed', buildingStyle: 'modern', internalRoadPolicy: 'agent', namingTheme: 'natural_geography',
  });
  const resHigh = createDevelopmentArea({
    name: '滨水高密度居住区', landUseCategory: 'residential', landUseType: '高密度居住区',
    boundary: [pt(-190, -200), pt(100, -200), pt(100, 100), pt(-190, 100)],
    density: 'high', buildingForm: 'high-rise', buildingStyle: 'modern', internalRoadPolicy: 'allow',
  });
  const commercial = createDevelopmentArea({
    name: '中心商业区', landUseCategory: 'commercial-office', landUseType: '商业区',
    boundary: [pt(120, -200), pt(420, -200), pt(420, 100), pt(120, 100)],
    density: 'high', buildingForm: 'high-rise', buildingStyle: 'mixed', internalRoadPolicy: 'agent', namingTheme: 'history_culture',
  });
  const industrial = createDevelopmentArea({
    name: '东郊工业区', landUseCategory: 'industrial', landUseType: '工业区',
    boundary: [pt(500, -200), pt(850, -200), pt(850, 150), pt(500, 150)],
    density: 'low', buildingForm: 'low-rise', buildingStyle: 'agent', internalRoadPolicy: 'allow',
  });
  const mixed = createDevelopmentArea({
    name: '科教混合功能区', landUseCategory: 'public-mixed', landUseType: '混合功能区',
    boundary: [pt(-500, 150), pt(100, 150), pt(100, 500), pt(-500, 500)],
    density: 'medium', buildingForm: 'mixed', buildingStyle: 'traditional', internalRoadPolicy: 'none', namingTheme: 'science_education',
  });
  // University campus INSIDE mixed development area, and metro overlapping edge
  const campus = createCityFacility({
    name: '星海大学城主校', category: 'education', facilityType: '大学', geometryMode: 'area',
    points: [pt(-420, 220), pt(-180, 220), pt(-180, 420), pt(-420, 420)],
  });
  const park = createCityObject('public', [pt(200, -100), pt(320, -100), pt(320, 20), pt(200, 20), pt(200, -100)], '中心广场公园');
  park.geometry.kind = 'polygon';
  park.region = objectBounds(park);

  p.developmentAreas = [resNormal, resHigh, commercial, industrial, mixed];
  p.cityFacilities = [campus];
  p.cityObjects.push(park);

  const relations = analyzeSpatialRelations(p);
  const resRel = relations.developmentAreaRelations.find(r => r.areaId === resNormal.id);
  const mixedRel = relations.developmentAreaRelations.find(r => r.areaId === mixed.id);
  const commRel = relations.developmentAreaRelations.find(r => r.areaId === commercial.id);
  assert.ok(resRel.adjacentAreaIds.includes(resHigh.id));
  assert.ok(mixedRel.containedFacilityIds.includes(campus.id));
  assert.ok(commRel.overlappingPublicSpaceIds.includes(park.id));
  // Neither campus nor mixed is deleted when overlapping/contained
  assert.equal(p.cityFacilities.length, 1);
  assert.equal(p.developmentAreas.length, 5);
  // Facility inside development area is NOT treated as an audit data error
  const audit = auditCityPlanning(p);
  assert.equal(audit.summary.dataErrors, 0);
});

await check('03 自动识别街区：规则/不规则/未闭合道路/河流铁路边界/不误认立交重叠', () => {
  const p = createProject('大型路网街区城');
  // Grid 3x3 -> 4 regular quadrants around expressways + arterials
  // Plus diagonal irregular cut in bottom-right, river cutting top-left, unclosed dead-end stub, tunnel road, and interchange ramps
  p.roads = [
    road('ew_top', [[-600, -300], [600, -300]], { name: '北环主干路' }),
    road('ew_mid', [[-600, 0], [600, 0]], { name: '中轴快速路', presetId: 'expressway', speedLimit: 80 }),
    road('ew_bot', [[-600, 300], [600, 300]], { name: '南环主干路' }),
    road('ns_left', [[-400, -400], [-400, 400]], { name: '西纵干道' }),
    road('ns_mid', [[0, -400], [0, 400]], { name: '人民大道' }),
    road('ns_right', [[400, -400], [400, 400]], { name: '东纵干道' }),
    // Diagonal road creating two irregular triangular/trapezoid blocks in NE quadrant
    road('diag_ne', [[0, -300], [400, 0]], { name: '斜街' }),
    // Unclosed dead-end stub sticking out north of (-200, -300) to (-200, -520): MUST NOT form a fake block!
    road('stub_unclosed', [[-200, -300], [-200, -520]], { name: '未闭合断头路' }),
    // Pure tunnel passing underneath SW block: MUST NOT split surface SW block
    road('deep_tunnel', [[-400, 150, -8], [0, 150, -8]], {
      name: '地下隧道线',
      elevationModel: { schemaVersion: 1, structure: 'tunnel', referenceHeight: -8, anchors: [] },
    }),
    // Interchange loop ramps at center (0, 0): MUST NOT split into bogus ramp sliver blocks
    road('ic_ramp_1', [[-70, 0], [-45, -45], [0, -70]], { name: '立交匝道A', presetId: 'ramp' }),
    road('ic_ramp_2', [[0, -70], [45, -45], [70, 0]], { name: '立交匝道B', presetId: 'ramp' }),
  ];
  // River cutting through NW quadrant (-400..0, -300..0) -> splits NW into 2 riverside blocks!
  const river = createCityObject('river', [cp(-450, -150), cp(50, -150)], '清江');
  // Railway cutting across SE quadrant (0..400, 0..300) -> splits SE into 2 railside blocks!
  const rail = createCityObject('railway', [cp(-50, 160), cp(450, 160)], '京九铁路');
  p.cityObjects.push(river, rail);
  const ic = createInterchange(p, { id: 'reg:center', kind: 'rectangle', boundary: [pt(-80, -80), pt(80, -80), pt(80, 80), pt(-80, 80)] });
  assert.ok(ic);

  const summary = syncDetectedBlocks(p);
  // NW split into 2 by river; SW stays 1 (tunnel ignored); NE split into 2 irregular triangles by diag_ne; SE split into 2 by rail -> total 7 blocks!
  assert.equal(summary.blocks.length, 7, `Expected 7 blocks (2 NW + 2 NE + 1 SW + 2 SE), got ${summary.blocks.length}`);
  assert.ok(summary.blocks.every(b => b.areaSqm >= 1200));
  assert.ok(summary.blocks.some(b => b.boundarySources.riverIds.includes(river.id)));
  assert.ok(summary.blocks.some(b => b.boundarySources.railwayIds.includes(rail.id)));
  assert.ok(!summary.blocks.some(b => b.boundarySources.roadIds.includes('stub_unclosed')));
  assert.ok(!summary.blocks.some(b => b.boundarySources.roadIds.includes('deep_tunnel')));
  assert.ok(!summary.blocks.some(b => b.boundarySources.roadIds.includes('ic_ramp_1')));
  // Auto-detection leaves blocks unplanned!
  assert.equal(p.blockAssignments.length, 0);

  // Batch select via marquee polygon + contiguous flood fill + batch assign + 1-step undo
  const swBlock = summary.blocks.find(b => b.centroid.x < 0 && b.centroid.z > 0);
  const seBlocks = selectBlocksInPolygon(p, [pt(10, 10), pt(390, 10), pt(390, 290), pt(10, 290)]);
  assert.equal(seBlocks.length, 2);
  const contiguousFromSw = findContiguousBlockIds(p, [swBlock.id], { onlyUnplanned: true });
  assert.equal(contiguousFromSw.length, 7);

  const assigned = applyBatchBlockAssignment(p, seBlocks.map(b => b.id), {
    districtName: '站南商住片区',
    landUseCategory: 'commercial-office',
    landUseType: '商住混合区',
    density: 'high',
    buildingForm: 'high-rise',
    buildingStyle: 'modern',
    internalRoadPolicy: 'agent',
    namingTheme: 'directional_place',
    note: '靠近铁路做好隔声绿带退界',
  });
  assert.equal(assigned.assignments.length, 2);
  assert.equal(p.blockAssignments.length, 2);
  assert.equal(p.developmentAreas.length, 1);

  // Conflict check: manually move road boundary splitting SE slightly without clearing user-confirmed block
  p.roads.find(r => r.id === 'ew_bot').controls[1].z = 420;
  const resync = syncDetectedBlocks(p);
  assert.ok(resync.conflicts >= 1, 'Edited road border should flag conflict instead of silently deleting planned block');
  assert.ok(p.cityBlocks.some(b => b.conflictWithAuto));
});

await check('04 丰城风格大网格一键批量规划 + 道路命名协作 + 全城包 Schema v3 导出与 query-plan 查询', async () => {
  const p = createProject('丰城空间规划测试');
  // 4x4 grid => 9 regular blocks (300m-400m spacing)
  const xs = [-600, -200, 200, 600];
  const zs = [-450, -150, 150, 450];
  xs.forEach((x, i) => p.roads.push(road(`ns_${i}`, [[x, -500], [x, 500]], {
    name: i === 1 ? '胜利大街' : i === 2 ? '临江路' : `未命名道路 ${i}`,
    namingStatus: i === 1 || i === 2 ? 'user_confirmed' : 'unnamed',
    presetId: i === 1 ? 'expressway' : 'arterial',
  })));
  zs.forEach((z, i) => p.roads.push(road(`ew_${i}`, [[-650, z], [650, z]], {
    name: i === 1 ? '和平大道' : `未命名道路 H${i}`,
    namingStatus: i === 1 ? 'user_confirmed' : 'unnamed',
  })));

  const det = syncDetectedBlocks(p);
  assert.equal(det.blocks.length, 9);
  const westBlocks = det.blocks.filter(b => b.centroid.x < 0); // 3 blocks (-600..-200)
  const eastBlocks = det.blocks.filter(b => b.centroid.x >= 0); // 6 blocks (-200..600)
  assert.equal(westBlocks.length, 3);
  assert.equal(eastBlocks.length, 6);

  applyBatchBlockAssignment(p, westBlocks.map(b => b.id), {
    districtName: '城西老城居住片区', landUseCategory: 'residential', landUseType: '普通居住区',
    density: 'medium', buildingForm: 'mixed', buildingStyle: 'traditional', internalRoadPolicy: 'agent',
    namingTheme: 'history_culture',
  });
  applyBatchBlockAssignment(p, eastBlocks.slice(0, 3).map(b => b.id), {
    districtName: '临江中央商务区', landUseCategory: 'commercial-office', landUseType: '商务办公区',
    density: 'high', buildingForm: 'high-rise', buildingStyle: 'modern', internalRoadPolicy: 'allow',
    namingTheme: 'natural_geography',
  });

  const fStation = createCityFacility({ name: '丰城高铁站', category: 'transport', facilityType: '高铁站', geometryMode: 'area', points: [pt(240, 180), pt(560, 180), pt(560, 400), pt(240, 400)] });
  p.cityFacilities.push(fStation);

  assert.equal(effectiveRoadNamingStatus(p.roads.find(r => r.name === '胜利大街')), 'user_confirmed');
  assert.equal(effectiveRoadNamingStatus(p.roads.find(r => r.name.startsWith('未命名道路'))), 'unnamed');

  const pkg = await buildCityExportPackage(p);
  assert.equal(pkg.manifest.schemaVersion, CITY_PACKAGE_SCHEMA_VERSION);
  const checkPkg = await validateCityExportPackage(pkg);
  assert.equal(checkPkg.passed, true, checkPkg.errors.join('\n'));

  const facJson = JSON.parse(pkg.files['spatial/facilities.json']);
  const areaJson = JSON.parse(pkg.files['spatial/development-areas.json']);
  const blockJson = JSON.parse(pkg.files['spatial/blocks.json']);
  const namingJson = JSON.parse(pkg.files['planning/road-naming-policy.json']);

  assert.equal(facJson.facilities.length, 1);
  assert.equal(areaJson.developmentAreas.length, 2);
  assert.equal(blockJson.blocks.length, 9);
  assert.equal(blockJson.blockAssignments.length, 6);
  // Zero duplicate road geometry in spatial files
  assert.equal(pkg.files['spatial/blocks.json'].includes('"controls"'), false);
  assert.equal(pkg.files['spatial/development-areas.json'].includes('"controls"'), false);
  assert.ok(namingJson.confirmedUserRoadNames.some(r => r.name === '胜利大街' && r.namingStatus === 'user_confirmed'));
  assert.ok(namingJson.unnamedRoads.length >= 4);
  assert.equal(namingJson.internalRoadRule.rule, 'functional-id-only');
  assert.equal(namingJson.districtNamingThemes.some(d => d.namingTheme === 'history_culture'), true);

  // Verify on-disk query-plan.mjs resolves facilities, areas, blocks & spatial context!
  const tmpDir = await mkdtemp(join(tmpdir(), 'cb-spatial-pkg-'));
  try {
    for (const [rel, content] of Object.entries(pkg.files)) {
      const target = join(tmpDir, rel);
      await import('node:fs/promises').then(fs => fs.mkdir(join(target, '..'), { recursive: true }));
      await writeFile(target, content, 'utf8');
    }
    const facOut = JSON.parse(execFileSync(process.execPath, [join(tmpDir, 'query-plan.mjs'), 'facility', fStation.id], { encoding: 'utf8' }));
    assert.equal(facOut.id, fStation.id);
    const areaOut = JSON.parse(execFileSync(process.execPath, [join(tmpDir, 'query-plan.mjs'), 'area', areaJson.developmentAreas[0].id], { encoding: 'utf8' }));
    assert.equal(areaOut.landUseType, '普通居住区');
    const spatialOut = JSON.parse(execFileSync(process.execPath, [join(tmpDir, 'query-plan.mjs'), 'spatial'], { encoding: 'utf8' }));
    assert.equal(spatialOut.facilitiesCount, 1);
    assert.equal(spatialOut.blocksCount, 9);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

await check('05 旧项目数据迁移、用途不明不猜测保留、显式确认及完整回退', () => {
  const p = createProject('旧版兼容性验证城');
  const bPt = createCityObject('building', [cp(10, 10)], '人民街配建点');
  const lm = createCityObject('landmark', [cp(120, 40)], '解放广场纪念碑');
  const airportLegacy = createCityObject('building', [cp(-300, -300), cp(-100, -300), cp(-100, -100), cp(-300, -100)], '南郊民用机场');
  airportLegacy.geometry.kind = 'polygon'; airportLegacy.buildingMode = 'area'; airportLegacy.region = objectBounds(airportLegacy);
  const resLegacy = createCityObject('building', [cp(200, 200), cp(400, 200), cp(400, 400), cp(200, 400)], '城东一号片区');
  resLegacy.geometry.kind = 'polygon'; resLegacy.buildingMode = 'area'; resLegacy.buildingType = '高密度居住区'; resLegacy.region = objectBounds(resLegacy);
  const ambiguousLegacy = createCityObject('building', [cp(-50, 200), cp(50, 200), cp(50, 300), cp(-50, 300)], 'A3号未明地块');
  ambiguousLegacy.geometry.kind = 'polygon'; ambiguousLegacy.buildingMode = 'area'; ambiguousLegacy.region = objectBounds(ambiguousLegacy);
  const river = createCityObject('river', [cp(-400, 0), cp(400, 0)], '母亲河');

  p.cityObjects.push(bPt, lm, airportLegacy, resLegacy, ambiguousLegacy, river);

  const migrated = migrateLegacyBuildingObjects(p);
  assert.equal(migrated, true);
  assert.equal(p.spatialMigrationVersion, 1);

  // point building + landmark + unambiguous airport polygon -> cityFacilities
  assert.ok(p.cityFacilities.some(f => f.id === bPt.id && f.geometryMode === 'point'));
  assert.ok(p.cityFacilities.some(f => f.id === lm.id && f.geometryMode === 'point'));
  assert.ok(p.cityFacilities.some(f => f.id === airportLegacy.id && f.geometryMode === 'area' && f.facilityType === '机场'));
  // unambiguous landuse polygon -> developmentAreas
  assert.ok(p.developmentAreas.some(a => a.id === resLegacy.id && a.landUseType === '高密度居住区'));
  // natural river remains untouched
  assert.ok(p.cityObjects.some(o => o.id === river.id));
  // ambiguous area MUST NOT be guessed! It stays in cityObjects and is enqueued for confirmation
  assert.ok(p.cityObjects.some(o => o.id === ambiguousLegacy.id));
  assert.deepEqual(p.pendingLegacyObjectIds, [ambiguousLegacy.id]);
  assert.equal(auditCityPlanning(p).summary.missingIntents, 1);

  // Explicit user confirmation of ambiguous area
  const confirmedArea = confirmLegacyObjectAsDevelopmentArea(p, ambiguousLegacy.id, 'public-mixed', '混合功能区');
  assert.equal(confirmedArea.id, ambiguousLegacy.id);
  assert.equal(p.pendingLegacyObjectIds.length, 0);

  // Full rollback restores ALL legacy building/landmark objects identically!
  const restored = rollbackSpatialPlanningMigration(p);
  assert.equal(restored, 5);
  assert.equal(p.cityObjects.length, 6);
  assert.equal(p.cityFacilities.length, 0);
  assert.equal(p.developmentAreas.length, 0);
});

assert.deepEqual(await mapHashes(), originalHashes);
console.log(JSON.stringify({ passed: !process.exitCode, checks: checks.length, cases: checks }, null, 2));
