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
  'RoadStructures', 'RoadStationLocks', 'ExpresswayBuilder', 'InterchangePlanning', 'PlanningIntent',
  'CityPlanningAudit', 'CityPackageExport', 'CityObjects', 'AgentTasks',
  'EngineeringTasks', 'EngineeringProtocolAdapter', 'ProjectStore', 'JunctionBuilder',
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
  createProject, cloneProject, heightAt, pointOnRoadAt,
  rebuildLocalEngineering, buildExpressway,
  createCityObject, migratePlanningIntents,
  syncRoadStructures, recalculateRoadElevations, detectStructureConflicts,
  auditRoadElevationAndStructures, addManualRoadStructure, mergeRoadStructures,
  restoreMergedRoadStructure, keepRoadStructuresIndependent, deleteRoadStructure,
  splitRoadStructure, resizeRoadStructure, updateRoadStructureNote, migrateRoadStructures,
  toggleStructureStationLock, toggleRangeStationLock, toggleElevationPointLock, reconcileLockedRoadStations,
  auditCityPlanning, buildCityExportPackage, validateCityExportPackage,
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

await check('A: active expressway tunnel setup unifies as single underpass with smooth elevation', () => {
  const project = createProject();
  const road = makeRoad('exp-tunnel', [[-300, 0], [300, 0]], { presetId: 'expressway', speedLimit: 80, travelDirection: 'forward' });
  project.roads.push(road);

  const res = buildExpressway(project, {
    kind: 'mainline',
    roadId: road.id,
    structure: 'tunnel',
    height: -7,
    divided: false,
    gap: 20,
  });
  assert.ok(res.corridorId);

  const units = (project.roadStructures ?? []).filter(u => u.roadId === road.id);
  assert.equal(units.length, 1, 'Expected one unified underpass structure');
  assert.equal(units[0].kind, 'underpass');
  assert.ok(units[0].computedRelativeHeight < 0, 'Underpass should compute negative depth');
  assert.equal(heightAt(project, road, 0.5) < -4, true, 'Mid-tunnel height should be underground');
  assert.equal(heightAt(project, road, 0.0) < -4 || Math.abs(heightAt(project, road, 0.0)) < 0.01, true);
});

await check('B: single tunnel crossing river + railway keeps one underpass with multiple causes', () => {
  const project = createProject();
  const road = makeRoad('corridor-b', [[-400, 0], [400, 0]], { presetId: 'expressway', speedLimit: 80, travelDirection: 'forward' });
  project.roads.push(road);

  const river = createCityObject('river', [
    { x: -120, y: 0, z: -260 },
    { x: -120, y: 0, z: 260 },
  ], '清水河');
  river.width = 48;
  const rail = createCityObject('railway', [
    { x: 120, y: 0, z: -250 },
    { x: 120, y: 0, z: 250 },
  ], '京沪铁路');
  project.cityObjects.push(river, rail);

  buildExpressway(project, {
    kind: 'mainline',
    roadId: road.id,
    structure: 'tunnel',
    height: -8,
    divided: false,
    gap: 20,
  });
  rebuildLocalEngineering(project, new Set([road.id]));

  const units = (project.roadStructures ?? []).filter(u => u.roadId === road.id);
  assert.equal(units.length, 1, 'Must not create three duplicate tunnels for authored + river + rail');
  assert.equal(units[0].kind, 'underpass');
  const sources = new Set(units[0].causes.map(c => c.source));
  assert.ok(sources.has('river-crossing'), 'Missing river-crossing cause');
  assert.ok(sources.has('railway-crossing'), 'Missing railway-crossing cause');
  assert.ok(units[0].computedRelativeHeight <= -6.5, 'Computed depth should satisfy obstacle clearances');
});

await check('C: overlapping structures never auto-merge; explicit merge/delete + undo work', () => {
  const project = createProject();
  const road = makeRoad('overlap-road', [[-400, 0], [400, 0]]);
  project.roads.push(road);

  const u1 = addManualRoadStructure(project, road.id, 'overpass', 0.20, 0.55, '高架A');
  const u2 = addManualRoadStructure(project, road.id, 'underpass', 0.45, 0.80, '地道B');

  const conflicts = detectStructureConflicts(project, road.id);
  const overlap = conflicts.find(c => c.relation === 'overlap');
  assert.ok(overlap, 'Expected overlap conflict between u1 and u2');
  assert.equal(overlap.kindConflict, true, 'Overpass + underpass overlap should flag kindConflict');
  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === road.id).length, 2, 'Overlapping structures must not be auto-merged');

  const beforeMerge = cloneProject(project);
  const merged = mergeRoadStructures(project, road.id, u1.id, u2.id, 'overpass');
  assert.equal(merged.kind, 'overpass');
  assert.equal(merged.mergeHistory?.length, 1);
  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === road.id).length, 1);

  // Explicit restore of pre-merge structures AND project snapshot undo both recover both units
  const restored = restoreMergedRoadStructure(project, road.id, merged.id);
  assert.equal(restored.length, 2, 'Restore merged should recover both pre-merge structures');
  assert.equal((beforeMerge.roadStructures ?? []).filter(u => u.roadId === road.id).length, 2);

  deleteRoadStructure(beforeMerge, road.id, u2.id);
  assert.equal((beforeMerge.roadStructures ?? []).filter(u => u.roadId === road.id).length, 1);
});

await check('D: near-adjacent structures never auto-merge; support merge/restore or keep independent', () => {
  const project = createProject();
  const road = makeRoad('adj-road', [[-450, 0], [450, 0]]);
  project.roads.push(road);

  const a = addManualRoadStructure(project, road.id, 'overpass', 0.12, 0.40);
  const b = addManualRoadStructure(project, road.id, 'overpass', 0.43, 0.72);
  syncRoadStructures(project, new Set([road.id]));

  const conflicts = detectStructureConflicts(project, road.id);
  assert.ok(conflicts.some(c => c.relation === 'adjacent'), 'Expected adjacent suggestion');
  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === road.id).length, 2, 'Must never auto-merge adjacent structures');

  keepRoadStructuresIndependent(project, road.id, a.id, b.id);
  assert.equal(detectStructureConflicts(project, road.id).filter(c => c.relation === 'adjacent').length, 0, 'Keeping independent should suppress adjacent prompt');
  assert.ok(Math.abs(heightAt(project, road, 0.415)) < 4.0, 'Intermediate ground transition should dip toward ground between independent overpasses');

  const merged = mergeRoadStructures(project, road.id, a.id, b.id);
  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === road.id).length, 1);
  const restored = restoreMergedRoadStructure(project, road.id, merged.id);
  assert.equal(restored.length, 2, 'Restore should recreate the two original structures');
});

await check('E: repeated ground->overpass->ground->underpass->ground->overpass elevations & non-destructive grade warnings', () => {
  const project = createProject();
  const road = makeRoad('multi-wave', [[0, 0], [1800, 0]]);
  project.roads.push(road);

  addManualRoadStructure(project, road.id, 'overpass', 0.10, 0.25);
  addManualRoadStructure(project, road.id, 'underpass', 0.38, 0.54);
  addManualRoadStructure(project, road.id, 'overpass', 0.70, 0.85);
  recalculateRoadElevations(project, new Set([road.id]));

  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === road.id).length, 3);
  assert.ok(heightAt(project, road, 0.02) < 0.2, 'Start ground near 0');
  assert.ok(heightAt(project, road, 0.175) > 4.5, 'First overpass elevated');
  assert.ok(Math.abs(heightAt(project, road, 0.315)) < 0.5, 'Middle ground returns to 0');
  assert.ok(heightAt(project, road, 0.46) < -4.5, 'Underpass below ground');
  assert.ok(Math.abs(heightAt(project, road, 0.62)) < 0.5, 'Second ground returns to 0');
  assert.ok(heightAt(project, road, 0.775) > 4.5, 'Final overpass elevated');

  // Deliberately tight overpass & underpass pair to trigger slope warnings without silent deletion.
  const tight = makeRoad('steep-road', [[0, 300], [160, 300]]);
  project.roads.push(tight);
  addManualRoadStructure(project, tight.id, 'overpass', 0.20, 0.45);
  addManualRoadStructure(project, tight.id, 'underpass', 0.52, 0.78);
  recalculateRoadElevations(project, new Set([tight.id]));

  const warnings = auditRoadElevationAndStructures(project, tight.id);
  assert.ok(warnings.some(w => w.severity === 'elevation-warning' || w.severity === 'critical-conflict'), 'Tight transitions should surface elevation/slope warnings');
  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === tight.id).length, 2, 'Warnings must never auto-delete or auto-flatten structures');
});

await check('F: multiple obstacle crossings (rail + arterial + river) coordinate dynamically per obstacle', () => {
  const project = createProject();
  const main = makeRoad('coord-main', [[-500, 0], [500, 0]], { presetId: 'expressway', speedLimit: 80 });
  const crossRoad = makeRoad('coord-road', [[-200, -250], [-200, 250]], { presetId: 'arterial', speedLimit: 60 });
  project.roads.push(main, crossRoad);
  const river = createCityObject('river', [{ x: 0, y: 0, z: -260 }, { x: 0, y: 0, z: 260 }], '永定河');
  river.width = 40;
  const rail = createCityObject('railway', [{ x: 180, y: 0, z: -250 }, { x: 180, y: 0, z: 250 }], '京广铁路');
  project.cityObjects.push(river, rail);

  rebuildLocalEngineering(project, new Set([main.id]));
  const mainUnits = (project.roadStructures ?? []).filter(u => u.roadId === main.id);
  assert.ok(mainUnits.length >= 1, 'Crossings should generate unified structures');
  const railUnit = mainUnits.find(u => u.causes.some(c => c.source === 'railway-crossing'));
  assert.ok(railUnit, 'Railway crossing must produce unified structure or cause');
  assert.ok(Math.abs(railUnit.computedRelativeHeight) >= 5.5, 'Railway crossing must reserve railway clearance');
});

await check('G: divided expressway twin carriageways + independent frontage roads keep separate structures', () => {
  const project = createProject();
  const main = makeRoad('div-main', [[-400, 0], [400, 0]], { presetId: 'expressway', speedLimit: 80, travelDirection: 'forward' });
  project.roads.push(main);

  const built = buildExpressway(project, {
    kind: 'mainline',
    roadId: main.id,
    divided: true,
    structure: 'elevated',
    height: 8,
    gap: 20,
  });
  const frontage = buildExpressway(project, {
    kind: 'service',
    roadId: main.id,
    side: 'right',
    offset: 32,
    presetId: 'secondary',
    width: 7,
    height: 0,
    start: 0,
    end: 1,
    gaps: [],
    connections: [],
  });
  const twinId = built.roadIds.find(id => id !== main.id);
  const frontageId = frontage.roadIds[0];
  assert.ok(twinId, 'Expected divided opposite carriageway road');
  assert.ok(frontageId, 'Expected frontage road');

  rebuildLocalEngineering(project, new Set([main.id, twinId, frontageId]));
  const mainStructs = (project.roadStructures ?? []).filter(u => u.roadId === main.id);
  const twinStructs = (project.roadStructures ?? []).filter(u => u.roadId === twinId);
  assert.equal(mainStructs.length, 1);
  assert.equal(twinStructs.length, 1);
  assert.notEqual(mainStructs[0].id, twinStructs[0].id, 'Divided carriageways maintain independent structure units');

  const frontageBefore = (project.roadStructures ?? []).filter(u => u.roadId === frontageId);
  assert.equal(frontageBefore.length, 0, 'Frontage roads remain on ground independently');

  deleteRoadStructure(project, main.id, mainStructs[0].id);
  assert.equal((project.roadStructures ?? []).filter(u => u.roadId === twinId).length, 1, 'Deleting main direction structure does not delete opposite carriageway structure');
  assert.ok(project.roads.some(r => r.id === frontageId), 'Frontage road must not be deleted');
});

await check('H: legacy migration preserves unmerged parts + full-city export includes road-structures.json + maps untouched', async () => {
  const project = createProject();
  const road = makeRoad('legacy-r', [[-400, 0], [400, 0]], { presetId: 'arterial', speedLimit: 60 });
  road.structureRanges = [
    { id: 'sr-1', start: 0.15, end: 0.42, structure: 'elevated', relativeHeight: 7.5 },
    { id: 'sr-2', start: 0.45, end: 0.70, structure: 'tunnel', relativeHeight: -6.5 },
  ];
  project.roads.push(road);

  const migrated = migrateRoadStructures(project);
  assert.ok(migrated >= 2, 'Should migrate legacy structureRanges into unified structures');
  const units = (project.roadStructures ?? []).filter(u => u.roadId === road.id);
  assert.equal(units.length, 2, 'Legacy adjacent elevated+tunnel must remain unmerged after migration');
  assert.equal(units[0].kind, 'overpass');
  assert.equal(units[1].kind, 'underpass');

  updateRoadStructureNote(project, road.id, units[0].id, 'Agent 按连续梁桥实现');
  const resized = splitRoadStructure(project, road.id, units[0].id, 0.28);
  assert.equal(resized.length, 2);
  resizeRoadStructure(project, road.id, resized[0].id, 0.12, 0.27);

  migratePlanningIntents(project);
  auditCityPlanning(project);
  const pkg1 = await buildCityExportPackage(project, { exportedAt: '2026-11-22T00:00:00Z' });
  const pkg2 = await buildCityExportPackage(project, { exportedAt: '2026-11-22T01:00:00Z' });
  const validation = await validateCityExportPackage(pkg1);
  assert.equal(validation.passed, true, `Package validation failed: ${validation.errors.join('; ')}`);
  assert.equal(pkg1.manifest.planDigest, pkg2.manifest.planDigest, 'Re-export must be deterministic');
  assert.ok(pkg1.files['roads/road-structures.json'], 'Missing roads/road-structures.json in full-city package');
  const structJson = JSON.parse(pkg1.files['roads/road-structures.json']);
  assert.ok(structJson.structures.length >= 3);
  assert.ok(structJson.structures.every(s => s.id && s.kind && Array.isArray(s.causes) && typeof s.computedRelativeHeight === 'number'));
});

await check('I: locking ratio-based station ranges pins absolute world position across road extensions', () => {
  const project = createProject();
  const road = makeRoad('extend-lock-road', [[0, 0], [400, 0]], {
    speedRanges: [{ id: 'spd-1', start: 0.25, end: 0.75, speed: 50 }],
    nameRanges: [{ id: 'name-1', start: 0.25, end: 0.75, name: '地道段' }],
    elevationModel: { schemaVersion: 1, structure: 'ground', referenceHeight: 0, anchors: [{ id: 'anc-1', t: 0.5, height: -6 }] },
  });
  project.roads.push(road);
  const under = addManualRoadStructure(project, road.id, 'underpass', 0.25, 0.75, '锁定下穿');
  const unlocked = addManualRoadStructure(project, road.id, 'overpass', 0.05, 0.15, '未锁定上跨');
  toggleStructureStationLock(project, road.id, under.id, true);
  toggleRangeStationLock(project, road.id, 'speedRanges', 'spd-1', true);
  toggleRangeStationLock(project, road.id, 'nameRanges', 'name-1', true);
  toggleElevationPointLock(project, road.id, 'anchor', 'anc-1', true);

  assert.equal(under.locked, true);
  assert.ok(Math.abs(under.lockedStartPoint.x - 100) < 0.01);
  assert.ok(Math.abs(under.lockedEndPoint.x - 300) < 0.01);

  // 1) Extend road end from 400m -> 800m
  road.controls.push(cp(800, 0));
  reconcileLockedRoadStations(project, road);
  assert.ok(Math.abs(pointOnRoadAt(road, under.startT).x - 100) < 0.05, 'Locked underpass start must stay at x=100m');
  assert.ok(Math.abs(pointOnRoadAt(road, under.endT).x - 300) < 0.05, 'Locked underpass end must stay at x=300m');
  assert.ok(Math.abs(under.startT - 0.125) < 1e-4);
  assert.ok(Math.abs(under.endT - 0.375) < 1e-4);
  assert.ok(Math.abs(pointOnRoadAt(road, road.speedRanges[0].start).x - 100) < 0.05);
  assert.ok(Math.abs(pointOnRoadAt(road, road.speedRanges[0].end).x - 300) < 0.05);
  assert.ok(Math.abs(pointOnRoadAt(road, road.nameRanges[0].start).x - 100) < 0.05);
  assert.ok(Math.abs(pointOnRoadAt(road, road.elevationModel.anchors[0].t).x - 200) < 0.05);
  // Unlocked overpass keeps its percentage ratio (scales with road extension)
  assert.equal(unlocked.startT, 0.05);
  assert.equal(unlocked.endT, 0.15);

  // 2) Extend road start from 0 -> -400m (total 1200m)
  road.controls.unshift(cp(-400, 0));
  reconcileLockedRoadStations(project, road);
  assert.ok(Math.abs(pointOnRoadAt(road, under.startT).x - 100) < 0.05, 'Prepending road must keep locked start at x=100m');
  assert.ok(Math.abs(pointOnRoadAt(road, under.endT).x - 300) < 0.05, 'Prepending road must keep locked end at x=300m');
  assert.ok(Math.abs(under.startT - 500 / 1200) < 1e-3);
  assert.ok(Math.abs(under.endT - 700 / 1200) < 1e-3);
  assert.throws(() => resizeRoadStructure(project, road.id, under.id, 0.1, 0.9), /锁定/);
});

const finalHashes = await mapHashes();
assert.deepEqual(finalHashes, originalHashes, 'Protected official map files were modified!');

console.log(`CityBuilder unified structure selftests passed (${cases.length} scenarios): ${cases.join(', ')}`);
