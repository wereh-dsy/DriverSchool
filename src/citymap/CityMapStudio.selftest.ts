import { readFileSync } from 'node:fs';
import { loadCityMap } from '../world/city/CityMapLoader';
import { validateMap } from '../world/city/CityMapValidation';
import { buildBaseModel } from './MapDataAdapter';
import {
  buildProjection, computeChanges, createScenario, geometryDiff, probeAt, roadChain, validateProjection,
} from './PlanningLayer';
import { PlanningEditor } from './PlanningEditor';
import { buildNamingGraph, initialNamingPath, pathBetween } from './NamingPath';
import { buildCorridorModel } from './CorridorBuilder';
import { addIntegrityHashes, buildExportPackage } from './ExportManager';
import type { CityMapData } from '../world/city/CityMapData';
import type { MapSourceMeta, Scenario } from './types';

let failures = 0, passes = 0;
function check(value: unknown, message: string): void {
  if (value) { passes++; return; }
  failures++;
  console.error('FAIL:', message);
}
function equal(actual: unknown, expected: unknown, message: string): void {
  check(actual === expected, `${message} (expected ${String(expected)}, got ${String(actual)})`);
}

function metaFor(map: CityMapData, key: string, sha256: string): MapSourceMeta {
  return { key, path: `test/${key}.json`, name: map.name, version: map.version, schemaVersion: map.schemaVersion ?? 2, sha256, sizeBytes: 0 };
}

function syntheticMap(): CityMapData {
  const ground = { elevationMode: 'custom' as const };
  return {
    schemaVersion: 2, id: 'citymap-synthetic', name: 'CityMap 合成测试图', version: 1, sectorSize: 500,
    bounds: { minX: -220, maxX: 220, minZ: -220, maxZ: 220 },
    roads: [
      { id: 'grade-a', type: 'urban_4lane', centerline: [{ x: -100, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }], laneCount: 4, laneWidth: 3.5, travelDirection: 'two-way', speedLimit: 50, roadClass: 'arterial', ...ground },
      { id: 'grade-b', type: 'highway', centerline: [{ x: 0, y: 8, z: -100 }, { x: 0, y: 8, z: 100 }], laneCount: 4, laneWidth: 3.75, travelDirection: 'two-way', speedLimit: 80, roadClass: 'expressway', elevationMode: 'elevated', elevation: 8 },
      { id: 'same-a', type: 'urban_2lane', centerline: [{ x: 0, y: 0, z: 150 }, { x: 60, y: 0, z: 150 }], laneCount: 2, laneWidth: 3.2, travelDirection: 'two-way', speedLimit: 40, roadClass: 'local', ...ground },
      { id: 'same-b', type: 'urban_2lane', centerline: [{ x: 0, y: 0, z: 150 }, { x: -60, y: 0, z: 150 }], laneCount: 2, laneWidth: 3.2, travelDirection: 'two-way', speedLimit: 40, roadClass: 'local', ...ground },
      { id: 'flat-a', type: 'urban_2lane', centerline: [{ x: 0, y: 0, z: -100 }, { x: 100, y: 0, z: -100 }], laneCount: 2, laneWidth: 3.2, travelDirection: 'two-way', speedLimit: 40, roadClass: 'collector', ...ground },
      { id: 'flat-b', type: 'urban_2lane', centerline: [{ x: 50, y: 0, z: -150 }, { x: 50, y: 0, z: -50 }], laneCount: 2, laneWidth: 3.2, travelDirection: 'two-way', speedLimit: 40, roadClass: 'collector', ...ground },
    ],
    intersections: [],
    objects: [],
    roadLinks: [{ id: 'link-same', from: { roadId: 'same-a', end: 'start' }, to: { roadId: 'same-b', end: 'start' } }],
    connectionPorts: [],
    environment: { districts: [{ id: 'test', name: '测试片区' }], spawnPoints: [{ id: 'spawn', position: { x: 0, y: 0, z: 0 }, rotation: 0 }] },
  };
}

function testSyntheticMap(): void {
  const map = loadCityMap(syntheticMap());
  const base = buildBaseModel(map, metaFor(map, 'synthetic', 'synthetic-hash'));
  equal(base.roads.length, 6, 'synthetic roads indexed');
  const grade = probeAt(base, buildProjection(base, createScenario(base, '测试', '')), 0, 0);
  equal(grade.roads.length, 2, 'two roads overlap at the grade-separated probe');
  equal(grade.roads[0]!.levelTag, '上层', 'higher road tagged as upper layer');
  check(grade.roads.every(road => road.relation === 'grade-separated'), 'crossing at different elevations is not a flat junction');
  check(grade.roads[0]!.y > grade.roads[1]!.y, 'probe sorted by actual elevation');

  const scenario = createScenario(base, '合成规划', '验证多层与编辑。');
  const projection = buildProjection(base, scenario);
  const linked = probeAt(base, projection, 0, 150);
  equal(linked.roads.length, 2, 'two linked roads overlap at shared endpoint');
  check(linked.roads.every(road => road.relation === 'linked-at-grade'), 'explicit road link is reported');

  const flat = probeAt(base, projection, 50, -100);
  equal(flat.roads.length, 2, 'same-level crossing has two roads');
  check(flat.roads.every(road => road.relation === 'same-level-unconfirmed'), 'unlinked same-level overlap is marked unconfirmed');

  const chain = roadChain(base, projection, 'same-a');
  check(chain && chain.roadIds.includes('same-b'), 'whole-road chain follows explicit links');
}

function testRealMap(): void {
  const text = readFileSync('src/world/regional/regional-main.json', 'utf8');
  const map = loadCityMap(JSON.parse(text));
  const base = buildBaseModel(map, metaFor(map, 'regional-main', 'real-hash'));
  equal(base.roads.length, 3292, 'Qingjiang roads indexed');
  equal(base.signs.length, 3399, 'Qingjiang signs indexed');
  check(base.signals.length > 900, `Qingjiang signals derived (${base.signals.length})`);
  check(base.junctions.length === 306, 'Qingjiang junctions indexed');
  check(base.signals.every(signal => Number.isFinite(signal.position.x) && Number.isFinite(signal.position.z)), 'signal positions are finite');
  check(base.roads.some(road => road.name === '东临高速'), 'real road names resolved through roadNames registry');
  const namedGroups = [...base.roadGroups.values()].filter(group => group.length > 1);
  check(namedGroups.length > 100, `whole-road groups available (${namedGroups.length})`);
  const biggest = namedGroups.sort((a, b) => b.length - a.length)[0]!;
  const scenario = createScenario(base, '真实地图检查', '验证道路链与设施关联。');
  const projection = buildProjection(base, scenario);
  const chain = roadChain(base, projection, biggest[0]!.road.id);
  check(chain && chain.roadIds.length >= 1 && chain.totalLength > 0, 'real whole-road chain computed');
  const junction = base.junctions.find(item => item.junction.signalized)!;
  const probe = probeAt(base, projection, junction.junction.position.x, junction.junction.position.z);
  check(probe.junctionId === junction.junction.id, 'junction hit test resolves the signalized junction');
  const roadSign = base.signs[0]!;
  check(projection.signById.get(roadSign.id)?.roadId === roadSign.roadId, 'sign associated with its road');

  // Base map must remain byte-identical after planning edits.
  const before = JSON.stringify(map.roads.find(road => road.id === biggest[0]!.road.id));
  const editor = new PlanningEditor(scenario);
  editor.setRoadEdit(biggest[0]!.road.id, { laneCount: 8, speedLimit: 30, displayName: '规划测试改名' });
  const after = JSON.stringify(map.roads.find(road => road.id === biggest[0]!.road.id));
  check(before === after, 'planning edits never mutate the authored road');
  const changed = buildProjection(base, scenario).roadById.get(biggest[0]!.road.id)!;
  equal(changed.status, 'modified', 'edited road marked modified in projection');
  equal(changed.road.laneCount, 8, 'planning property projected');
  editor.undo();
  check(!scenario.edits.roads[biggest[0]!.road.id], 'undo removes the planning override');
  editor.redo();
  check(!!scenario.edits.roads[biggest[0]!.road.id], 'redo restores the planning override');
}

function testPlanningAndExport(): void {
  const text = readFileSync('src/world/city/maps/city-alpha.json', 'utf8');
  const map = loadCityMap(JSON.parse(text));
  const base = buildBaseModel(map, metaFor(map, 'city-alpha', 'alpha-hash'));
  const scenario: Scenario = createScenario(base, '东原立交优化方案', '将东原立交主线与匝道接入重新组织，并调整一条道路名称。');
  const editor = new PlanningEditor(scenario);
  const firstRoad = base.roads.find(road => road.points[0])!;
  editor.setRoadEdit(firstRoad.road.id, { displayName: '规划改名路', speedLimit: 45 });
  editor.deleteRoad(base.roads[1]!.road.id);
  const start = firstRoad.points[0]!;
  const planned = editor.createRoad([
    { x: start.x, y: start.y ?? 0, z: start.z },
    { x: start.x + 120, y: start.y ?? 0, z: start.z + 40 },
  ], { displayName: '东原新增匝道', roadClass: 'ramp', type: 'ramp_1', laneCount: 1, laneWidth: 3.9, speedLimit: 40 });
  editor.addRoad(planned);
  const junction = base.junctions[0]!;
  const signal = editor.createSignal({ junctionId: junction.junction.id, roadId: junction.connections[0]?.roadId, port: junction.connections[0]?.port, position: { x: junction.junction.position.x + 10, y: 0, z: junction.junction.position.z }, heading: 1.2, laneCount: 2, movements: ['straight'] });
  editor.addSignal(signal);
  const sign = editor.createSign({ type: 'SPEED_LIMIT', template: 'speed-limit', size: 'small', roadId: firstRoad.road.id, position: { x: start.x + 5, y: 0, z: start.z }, heading: 1.1, speedLimitKmh: 40, text: '限速 40' });
  editor.addSign(sign);
  editor.addAnnotation(editor.createAnnotation('region', [
    { x: start.x, y: 0, z: start.z }, { x: start.x + 200, y: 0, z: start.z }, { x: start.x + 200, y: 0, z: start.z + 200 }, { x: start.x, y: 0, z: start.z + 200 },
  ], '东原立交改造范围', '新增匝道接入主线，保持视距。', { kind: 'road', id: firstRoad.road.id }));
  editor.updatePlannedRoad(planned.id, { nodeModes: ['corner', 'smooth'], curveStrength: [0.65, 0.7] }, '平滑新增道路');
  editor.addStreetlight({ position: { x: start.x + 12, y: 0, z: start.z + 8 }, heading: 0.4, height: 8, roadId: firstRoad.road.id });
  editor.addMarking({ kind: 'arrow', position: { x: start.x + 20, y: 0, z: start.z + 12 }, heading: 0.3, length: 4, width: 0.2, roadId: firstRoad.road.id });
  editor.addCrossing({ point: { x: start.x + 60, y: 0, z: start.z + 20 }, y: 0, roadId: planned.id, otherRoadId: base.roads[2]!.road.id, otherRoadName: base.roads[2]!.name, mode: 'agent' });

  const projection = buildProjection(base, scenario);
  equal(projection.stats.roadsModified, 1, 'one road modified');
  equal(projection.stats.roadsDeleted, 1, 'one road planned for deletion');
  equal(projection.stats.roadsAdded, 1, 'one draft road added');
  equal(projection.stats.signalsAdded, 1, 'one signal added');
  equal(projection.stats.signsAdded, 1, 'one sign added');
  const changes = computeChanges(base, projection);
  equal(changes.summary.roadsAdded, 1, 'changes counts added roads');
  equal(changes.summary.roadsDeleted, 1, 'changes counts deleted roads');
  equal(changes.summary.linksAdded, 0, 'no planned link added in this fixture');
  const modified = changes.roads.find(change => change.id === firstRoad.road.id)!;
  check(modified.fields.some(field => field.field === 'displayName' && field.to === '规划改名路'), 'name change recorded');
  check(modified.fields.some(field => field.field === 'speedLimit' && field.to === 45), 'attribute change recorded');

  const diff = geometryDiff([{ x: 0, z: 0 }, { x: 10, z: 0 }], [{ x: 0, z: 0 }, { x: 12, z: 2 }]);
  check(diff.changed && diff.movedNodes.length === 1, 'geometry diff detects moved control point');

  const validation = validateProjection(base, projection);
  equal(validation.errorCount, 0, `export validation has no errors (${validation.issues.filter(issue => issue.severity === 'error').map(issue => issue.message).join('; ')})`);

  const pkg = buildExportPackage(base, projection, changes, { validation, exportedAt: '2026-11-20T06:00:00.000Z', studioVersion: 'selftest' });
  for (const name of ['preview.svg', 'planned-map.json', 'changes.json', 'instructions.md', 'manifest.json']) check(!!pkg.files[name], `package contains ${name}`);
  check(pkg.files['preview.svg']!.startsWith('<?xml'), 'preview is an SVG document');
  check(pkg.files['preview.svg']!.includes('data-road-id'), 'preview carries road IDs for agents');
  check(pkg.files['preview.svg']!.includes('规划新增'), 'preview legend distinguishes planned additions');
  const plannedMap = JSON.parse(pkg.files['planned-map.json']!) as { roads: unknown[]; planning: { addedRoadIds: string[]; deletedRoadIds: string[] } };
  check(plannedMap.roads.length === base.roads.length - 1 + 1, 'planned map keeps original roads plus the draft');
  check(plannedMap.planning.addedRoadIds.includes(planned.id), 'planned map exposes the new plan ID');
  check(plannedMap.planning.deletedRoadIds.length === 1, 'planned map records the planned deletion');
  const changesJson = JSON.parse(pkg.files['changes.json']!) as { summary: { roadsModified: number }; strictness: { mayOptimize: string[] } };
  equal(changesJson.summary.roadsModified, 1, 'changes.json summary is structured');
  check(changesJson.strictness.mayOptimize.includes(planned.id), 'draft road marked as optimisable by an agent');
  check(pkg.files['instructions.md']!.includes('不要修改'), 'instructions warn against editing the authored map');
  check(pkg.files['instructions.md']!.includes('东原立交改造范围'), 'annotation intent exported into instructions');
  check(new Set(projection.crossings.map(crossing => crossing.id)).size === projection.crossings.length, 'crossing IDs are unique');
  check(changes.summary.crossingsAdded === 1 && changes.summary.markingsAdded === 1 && changes.summary.streetlightsAdded === 1, 'change summary includes crossings, markings and streetlights');
  const exportedPlanned = JSON.parse(pkg.files['planned-map.json']!) as Record<string, unknown>;
  const plannedReport = validateMap(exportedPlanned);
  check(plannedReport.valid, `exported planned map passes CityMap validation (${plannedReport.errors.map(error => `${error.code}:${error.message}`).join('; ')})`);
  const loadedPlanned = loadCityMap(exportedPlanned);
  check(loadedPlanned.roads.some(road => road.id === planned.id), 'exported planned map reloads the added road');
  check((loadedPlanned.roads.find(road => road.id === planned.id)?.centerline.length ?? 0) > planned.centerline.length, 'smooth added road exports a sampled centerline');
  const manifest = JSON.parse(pkg.files['manifest.json']!) as { baseMap: { sha256: string }; files: Record<string, { bytes: number | null }> };
  equal(manifest.baseMap.sha256, 'alpha-hash', 'manifest records the base map hashes');
  check(manifest.files['preview.svg']!.bytes! > 100, 'manifest records file sizes');

  const stale = structuredClone(scenario);
  stale.base.sha256 = 'different-hash';
  const staleReport = validateProjection(base, buildProjection(base, stale));
  check(staleReport.issues.some(issue => issue.code === 'base.stale'), 'stale base map is detected');

  // ID allocation must never reuse an existing authored ID.
  check(planned.id.startsWith('plan:road:'), 'added road uses a plan-prefixed temporary ID');
  check(!base.roadById.has(planned.id), 'added road ID does not collide with authored IDs');
}

function testNamingPaths(): void {
  const map = loadCityMap(syntheticMap());
  const base = buildBaseModel(map, metaFor(map, 'synthetic', 'synthetic-hash'));
  const scenario = createScenario(base, '命名路径测试', '验证连续路径和命名范围。');
  let projection = buildProjection(base, scenario);
  const graph = buildNamingGraph(base, projection);
  const path = initialNamingPath(base, projection, 'same-a');
  check(!!path, 'a naming path is derived from an existing linked name group');
  check(path!.steps.some(step => step.roadId === 'same-a') && path!.steps.some(step => step.roadId === 'same-b'), 'naming path includes both linked segments');
  const disconnected = pathBetween(graph,
    { roadId: 'grade-a', offset: 0, point: { x: -100, y: 0, z: 0 } },
    { roadId: 'same-a', offset: 0, point: { x: 0, y: 0, z: 150 } });
  check(!disconnected, 'naming path refuses disconnected roads');
  const editor = new PlanningEditor(scenario);
  editor.setRoadNamePath(undefined, '合成大道', path!);
  projection = buildProjection(base, scenario);
  equal(projection.roadById.get('same-a')?.name, '合成大道', 'naming path applies one macro name to the first segment');
  equal(projection.roadById.get('same-b')?.name, '合成大道', 'naming path applies one macro name to the second segment');
  const group = (scenario.edits.nameGroups ?? [])[0];
  check(!!group?.path && group.roadIds.length === 2, 'naming group stores the ordered path and segment assignment');
  const changes = computeChanges(base, projection);
  check(changes.roadNames.length === 1, 'naming path is recorded as one change');

  scenario.edits.nameGroups = [];
  editor.setRoadNameGroup(['same-a'], '甲路');
  editor.setRoadNameGroup(['same-b'], '乙路');
  equal((scenario.edits.nameGroups ?? []).length, 2, 'two initial name groups exist');  editor.setRoadNamePath(undefined, '合并路', path!);
  equal((scenario.edits.nameGroups ?? []).length, 1, 'naming one path merges the previous groups');
  const merged = buildProjection(base, scenario);
  equal(merged.roadById.get('same-a')?.name, '合并路', 'merged path names the first road');
  equal(merged.roadById.get('same-b')?.name, '合并路', 'merged path names the second road');
  const single = pathBetween(graph, { roadId: 'same-a', offset: 0, point: { x: 0, y: 0, z: 150 } }, { roadId: 'same-a', offset: 1, point: { x: 60, y: 0, z: 150 } })!;
  editor.setRoadNamePath((scenario.edits.nameGroups ?? [])[0]!.id, '甲路', single);
  equal((scenario.edits.nameGroups ?? [])[0]!.roadIds.join(','), 'same-a', 'shortening the path splits the naming range');
  const split = buildProjection(base, scenario);
  equal(split.roadById.get('same-a')?.name, '甲路', 'shortened range keeps the new name on the covered road');
  check(split.roadById.get('same-b')?.name !== '甲路', 'removed road no longer uses the shortened name');
  const splitChanges = computeChanges(base, split);
  const pkg = buildExportPackage(base, split, splitChanges, { validation: validateProjection(base, split) });
  const planned = JSON.parse(pkg.files['planned-map.json']!) as { planning?: { nameRanges?: Array<{ roadId: string }>; nameGroups?: Array<{ path?: unknown }> } };
  check((planned.planning?.nameRanges?.length ?? 0) === 1 && planned.planning?.nameRanges?.[0]?.roadId === 'same-a', 'export adapter writes the naming range');
  check(!!planned.planning?.nameGroups?.[0]?.path, 'export keeps the ordered naming path');
}

function testRoadNamesAndJunctionDeletion(): void {
  const text = readFileSync('src/world/regional/regional-main.json', 'utf8');
  const map = loadCityMap(JSON.parse(text));
  const base = buildBaseModel(map, metaFor(map, 'regional-main', 'real-hash'));
  const scenario = createScenario(base, '路名与路口测试', '验证宏观路名和路口规划删除。');
  const editor = new PlanningEditor(scenario);
  const junction = base.junctions[0]!;
  const road = base.roads[0]!;
  const originalSpeed = road.road.speedLimit;
  const originalLanes = road.road.laneCount;
  editor.deleteJunction(junction.junction.id);
  editor.setRoadNameGroup([road.road.id], '宏观测试路');
  const projection = buildProjection(base, scenario);
  check(!projection.junctionById.has(junction.junction.id), 'planned junction deletion removes it from the projection');
  check(projection.signals.every(signal => signal.junctionId !== junction.junction.id), 'signals of a deleted junction are hidden');
  equal(projection.roadById.get(road.road.id)?.name, '宏观测试路', 'name group overrides the macro road name');
  equal(projection.roadById.get(road.road.id)?.road.speedLimit, originalSpeed, 'macro naming keeps segment speed independent');
  equal(projection.roadById.get(road.road.id)?.road.laneCount, originalLanes, 'macro naming keeps segment lane count independent');
  const changes = computeChanges(base, projection);
  check(changes.junctions.some(change => change.id === junction.junction.id), 'junction deletion is recorded in changes');
  check(changes.roadNames.some(change => (change.planned as { name?: string }).name === '宏观测试路'), 'name group is recorded in changes');
  const pkg = buildExportPackage(base, projection, changes, { validation: validateProjection(base, projection) });
  const planned = JSON.parse(pkg.files['planned-map.json']!) as { intersections: Array<{ id: string }>; planning?: { nameGroups?: unknown[]; deletedJunctionIds?: string[] } };
  check(!planned.intersections.some(item => item.id === junction.junction.id), 'deleted junction is absent from planned-map.json');
  check((planned.planning?.nameGroups?.length ?? 0) === 1 && (planned.planning?.deletedJunctionIds?.length ?? 0) === 1, 'export planning metadata includes names and deleted junctions');
}

function testCorridorModel(): void {
  const map = loadCityMap(syntheticMap());
  const base = buildBaseModel(map, metaFor(map, 'synthetic', 'synthetic-hash'));
  const scenario = createScenario(base, '走廊测试', '验证逻辑道路识别与拆分。');
  const editor = new PlanningEditor(scenario);
  let projection = buildProjection(base, scenario);
  let model = buildCorridorModel(base, projection);
  const linked = model.byRoadId.get('same-a');
  check(!!linked && linked.roadIds.includes('same-b'), 'explicit link forms one logical corridor');
  equal(linked?.seams.length, 1, 'linked corridor records one internal seam');
  check(model.byRoadId.get('grade-a')?.id !== model.byRoadId.get('grade-b')?.id, 'different elevations are not merged');
  check(model.byRoadId.get('flat-a')?.id !== model.byRoadId.get('flat-b')?.id, 'same-level crossing without link is not merged');
  const covered = model.corridors.reduce((sum, corridor) => sum + corridor.roadIds.length, 0);
  equal(covered, base.roads.length, 'every segment is assigned to a corridor');
  editor.breakCorridor('same-a', 'start', 'same-b', 'start', '测试拆分');
  projection = buildProjection(base, scenario);
  model = buildCorridorModel(base, projection);
  check(model.byRoadId.get('same-a')?.id !== model.byRoadId.get('same-b')?.id, 'user break splits the logical corridor');

  const text = readFileSync('src/world/regional/regional-main.json', 'utf8');
  const realMap = loadCityMap(JSON.parse(text));
  const realBase = buildBaseModel(realMap, metaFor(realMap, 'regional-main', 'real-hash'));
  const realScenario = createScenario(realBase, '真实走廊测试', '验证整图路段覆盖。');
  const realProjection = buildProjection(realBase, realScenario);
  const realModel = buildCorridorModel(realBase, realProjection);
  check(realModel.corridors.length > 100, `real map forms logical corridors (${realModel.corridors.length})`);
  check(realModel.stats.maxSegments > 50, 'real map contains a long multi-segment corridor');
  equal(realModel.corridors.reduce((sum, corridor) => sum + corridor.roadIds.length, 0), realBase.roads.length, 'all real-map segments are covered exactly once');
  check(realModel.stats.highConfidence > 100, 'real map has high-confidence corridors');
  const pkg = buildExportPackage(realBase, realProjection, computeChanges(realBase, realProjection), { validation: validateProjection(realBase, realProjection) });
  const planned = JSON.parse(pkg.files['planned-map.json']!) as { planning?: { corridors?: unknown[]; corridorStats?: { corridors: number } } };
  check((planned.planning?.corridors?.length ?? 0) === realModel.corridors.length, 'export includes logical corridors');
  check(planned.planning?.corridorStats?.corridors === realModel.corridors.length, 'export includes corridor statistics');
}

async function testIntegrity(): Promise<void> {
  const text = readFileSync('src/world/city/maps/city-alpha.json', 'utf8');
  const map = loadCityMap(JSON.parse(text));
  const base = buildBaseModel(map, metaFor(map, 'city-alpha', 'alpha-hash'));
  const scenario = createScenario(base, '完整性测试', '验证导出清单哈希。');
  const projection = buildProjection(base, scenario);
  const validation = validateProjection(base, projection);
  const pkg = buildExportPackage(base, projection, computeChanges(base, projection), { validation });
  await addIntegrityHashes(pkg);
  const manifest = JSON.parse(pkg.files['manifest.json']!) as { integrity?: Record<string, string> };
  check(manifest.integrity?.['preview.svg']?.startsWith('sha256:'), 'manifest integrity hash generated');
}

const started = performance.now();
testSyntheticMap();
testRealMap();
testPlanningAndExport();
testNamingPaths();
testCorridorModel();
testRoadNamesAndJunctionDeletion();
await testIntegrity();
console.log(`CityMap Studio selftests: ${passes} passed, ${failures} failed, ${Math.round(performance.now() - started)} ms`);
if (failures) process.exitCode = 1;
