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
  inspectRoadElevationDiagnostics, syncRoadBaselineFromElevationModel, resetRoadBaselineToGround,
  reconcileRoadElevationAndSectionsAfterExtend, roadElevationAtT, setRoadStructureElevation,
  adjustRoadStructureHandle, insertElevationInterventionAnchor, structureBaseBreakdown,
  structureRampMarkers, setRoadStructure,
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

await check('10-west-residual-elevation-extend-remap-and-reset', () => {
  const project = createProject('丰城大道西段异常高程回归测试');
  const ave = makeRoad('fengcheng', [[0, 0, 8], [1000, 0, 0]], {
    name: '丰城大道',
    elevationModel: {
      schemaVersion: 1,
      structure: 'ground',
      referenceHeight: 0,
      anchors: [{ id: 'stale-west', t: 0, height: 8 }],
    },
  });
  const cross = makeRoad('cross', [[700, -400], [700, 400]], { name: '立交横路' });
  project.roads.push(ave, cross);
  project.crossings.push({
    id: 'x-fengcheng',
    roadA: 'fengcheng',
    roadB: 'cross',
    tA: 0.7,
    tB: 0.5,
    point: cp(700, 0),
    relation: 'a-over',
    kind: 'overpass',
    clearance: 6.5,
    decision: 'separate',
    elevationResolved: true,
  });
  syncRoadStructures(project);

  // 1) Diagnose residual west height caused by stale t=0 anchor & control.y
  const diagBefore = inspectRoadElevationDiagnostics(project, ave);
  assert.ok(diagBefore.hasResidualEndpointHeight);
  assert.ok(Math.abs(diagBefore.endpointStartRelY - 8) < 0.05);
  assert.ok(diagBefore.reasons.length >= 1);

  // 2) Extending west must remap old anchors inward & keep new far-west tip at ground 0m
  const oldAve = structuredClone(ave);
  ave.controls.unshift(cp(-800, 0));
  reconcileRoadElevationAndSectionsAfterExtend(project, ave, oldAve, 'start');
  assert.ok(Math.abs(heightAt(project, ave, 0)) < 0.05, 'Extending west must keep far-west start at 0m');

  // 3) Resetting baseline to ground clears stale anchors/controls.y while keeping crossing overpass intact
  resetRoadBaselineToGround(project, ave.id, { clearLocalStructures: false, clearAllAnchors: true });
  syncRoadStructures(project);
  const diagAfter = inspectRoadElevationDiagnostics(project, ave);
  assert.equal(diagAfter.hasResidualEndpointHeight, false);
  assert.ok(Math.abs(diagAfter.endpointStartRelY) < 0.05);
  assert.ok(Math.abs(diagAfter.endpointEndRelY) < 0.05);
  const crossingT = project.crossings[0].tA;
  assert.ok(heightAt(project, ave, crossingT) >= 6.0, 'Local overpass at interchange must remain >= 6m');
  assert.ok(Math.abs(heightAt(project, ave, 0.05)) < 0.05, 'West section must return cleanly to 0m');

  // 4) Switching structure UI model back to ground clears full-span elevated units
  setRoadStructure(ave, 'elevated', 8);
  ave.elevationModel.anchors.push({ id: 'extra', t: 0, height: 8 });
  setRoadStructure(ave, 'ground', 0, true);
  syncRoadBaselineFromElevationModel(project, ave.id, { resetUnlockedAnchorsWhenGround: true });
  assert.ok(Math.abs(heightAt(project, ave, 0)) < 0.05);
});

await check('11-ramp-milestones-and-midramp-intersection-height', () => {
  const project = createProject('桥隧缓和关键点与坡道相交数值测试');
  const main = makeRoad('main', [[0, 0], [1000, 0]], { name: '高架主线' });
  const branch = makeRoad('branch', [[400, -250], [400, 250]], { name: '斜交支路' });
  project.roads.push(main, branch);

  const unit = addManualRoadStructure(project, main.id, 'overpass', 0.48, 0.62, '测试缓和起点与达高点');
  setRoadStructureElevation(project, main.id, unit.id, { relativeHeight: 8, transitionLengthMeters: 200 });
  const markers = structureRampMarkers(project, main, unit);
  assert.equal(markers.length, 4);
  const [m0, m1, m2, m3] = markers;
  assert.equal(m0.label, '起坡点');
  assert.equal(m1.label, '达高起点');
  assert.equal(m2.label, '降坡起点');
  assert.equal(m3.label, '落平终点');
  assert.ok(Math.abs(m0.relativeY) < 0.05, '起坡点必须为 0m');
  assert.ok(Math.abs(m1.relativeY - 8) < 0.05, '达高起点必须达到 +8m');
  assert.ok(Math.abs(m2.relativeY - 8) < 0.05, '降坡起点必须保持 +8m');
  assert.ok(Math.abs(m3.relativeY) < 0.05, '落平终点必须回归 0m');
  assert.ok(m0.distanceM < m1.distanceM && m1.distanceM < m2.distanceM && m2.distanceM < m3.distanceM);

  // Midpoint of entry ramp: (0.28 + 0.48) / 2 = 0.38 -> x=380m (and branch at x=400m -> t=0.40)
  const midRamp = roadElevationAtT(project, main, 0.40);
  assert.equal(midRamp.zone, 'entry-ramp');
  assert.ok(midRamp.zoneLabel.includes('缓和中段'));
  assert.ok(midRamp.relativeY > 1.5 && midRamp.relativeY < 6.5, `Expected intermediate ramp height, got ${midRamp.relativeY}`);
  assert.ok(midRamp.gradePct > 1.0, `Expected positive ramp grade %, got ${midRamp.gradePct}`);
});

await check('12-base-stacking-6m-to-12m-detection-and-interactive-4-handle-drag-adjustment', () => {
  const project = createProject('过江相对6m叠加12m与4点拖动调整模式测试');
  const ave = makeRoad('fc-ave', [[0, 0, 0], [1000, 0, 6]], { name: '丰城大道' });
  const river = createCityObject('river', [cp(500, -300), cp(500, 300)], '丰水江');
  river.width = 80;
  project.roads.push(ave);
  project.cityObjects.push(river);
  rebuildLocalEngineering(project, new Set([ave.id]));

  const riverUnit = (project.roadStructures ?? []).find(u => u.roadId === ave.id && !u.causes.every(c => c.source === 'expressway'));
  assert.ok(riverUnit, 'River bridge unit must exist');
  setRoadStructureElevation(project, ave.id, riverUnit.id, { relativeHeight: 6 });

  const bdBefore = structureBaseBreakdown(project, ave, riverUnit);
  assert.ok(bdBefore.hasBaseStacking, 'Should detect underlying control.y baseline stacking');
  assert.ok(bdBefore.underlyingBaseY > 2.5);
  assert.ok(bdBefore.absoluteY > 8.5, 'Stacked bridge + base should exceed 6m');
  const diag = inspectRoadElevationDiagnostics(project, ave);
  assert.ok(diag.reasons.some(r => r.includes('叠加了底层基准')));

  // Reset baseline while preserving local river bridge
  resetRoadBaselineToGround(project, ave.id, { clearLocalStructures: false, clearAllAnchors: true });
  const bdAfter = structureBaseBreakdown(project, ave, (project.roadStructures ?? []).find(u => u.id === riverUnit.id));
  assert.equal(bdAfter.hasBaseStacking, false);
  assert.ok(Math.abs(bdAfter.absoluteY - 6) < 0.1, 'Absolute height must equal 6m once baseline stacking removed');

  // Independently drag all 4 handles in Structure Adjust Mode without recalculation overwriting them
  adjustRoadStructureHandle(project, ave.id, riverUnit.id, 'transitionStart', 0.22, true);
  adjustRoadStructureHandle(project, ave.id, riverUnit.id, 'coreStart', 0.42, true);
  adjustRoadStructureHandle(project, ave.id, riverUnit.id, 'coreEnd', 0.58, true);
  adjustRoadStructureHandle(project, ave.id, riverUnit.id, 'transitionEnd', 0.78, true);

  recalculateRoadElevations(project, new Set([ave.id]));
  const updated = (project.roadStructures ?? []).find(u => u.id === riverUnit.id);
  assert.ok(Math.abs(updated.transitionStartT - 0.22) < 1e-4, 'Manual transitionStartT must persist');
  assert.ok(Math.abs(updated.startT - 0.42) < 1e-4, 'Manual coreStart must persist');
  assert.ok(Math.abs(updated.endT - 0.58) < 1e-4, 'Manual coreEnd must persist');
  assert.ok(Math.abs(updated.transitionEndT - 0.78) < 1e-4, 'Manual transitionEndT must persist');
  assert.ok(Math.abs(heightAt(project, ave, 0.20)) < 0.05, 'Before 起坡点 0.22 must stay 0m');
  assert.ok(Math.abs(heightAt(project, ave, 0.50) - 6) < 0.05, 'Bridge deck must stay +6m');
  assert.ok(Math.abs(heightAt(project, ave, 0.80)) < 0.05, 'After 落坡点 0.78 must return to 0m');

  // Target absolute elevation adjustment (6m <-> 12m <-> 0m) & clean full-road ground reset without phantom smoothBump
  setRoadStructureElevation(project, ave.id, riverUnit.id, { absoluteY: 12 });
  assert.ok(Math.abs(heightAt(project, ave, 0.50) - 12) < 0.05, 'Absolute Y setter must allow setting 12m cleanly');
  setRoadStructureElevation(project, ave.id, riverUnit.id, { absoluteY: 6 });
  assert.ok(Math.abs(heightAt(project, ave, 0.50) - 6) < 0.05, 'Absolute Y setter must allow lowering back to 6m');

  const crossRoad = makeRoad('cross-elev', [[100, -300], [100, 300]], { name: '交叉支路' });
  project.roads.push(crossRoad);
  project.crossings.push({
    id: 'cx-phantom-check', roadA: ave.id, roadB: crossRoad.id, tA: 0.1, tB: 0.5,
    point: cp(100, 0), relation: 'a-over', kind: 'overpass', clearance: 6, decision: 'separate', elevationResolved: false,
  });
  syncRoadStructures(project, new Set([ave.id]));
  const cxUnit = (project.roadStructures ?? []).find(u => u.roadId === ave.id && u.causes.some(c => c.sourceId === 'cx-phantom-check'));
  assert.ok(cxUnit, 'Crossing structure unit should exist before deletion');
  deleteRoadStructure(project, ave.id, cxUnit.id);
  assert.ok(Math.abs(heightAt(project, ave, 0.1)) < 0.05, 'Deleted crossing structure must not leave phantom smoothBump');

  resetRoadBaselineToGround(project, ave.id, { clearLocalStructures: true, clearAllAnchors: true });
  assert.ok(Math.abs(heightAt(project, ave, 0.50)) < 0.05, 'Full ground reset must genuinely zero river/crossing bridges');

  // Intervention anchor insertion
  const anchorId = insertElevationInterventionAnchor(project, ave.id, 0.12, 0);
  assert.ok(ave.elevationModel?.anchors.some(a => a.id === anchorId && Math.abs(a.height) < 0.01));
});

const finalHashes = await mapHashes();
assert.deepEqual(finalHashes, originalHashes, 'Protected official map files were modified!');

console.log(`CityBuilder unified structure selftests passed (${cases.length} scenarios): ${cases.join(', ')}`);
