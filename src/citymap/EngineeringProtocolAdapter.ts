import { OPERATION_KINDS, applyObjectChanges, canonical, createTaskBinding, emptyWorkspace, exactPoints, hashValue, objectsTouching, resolveSnapshot, validateResult } from '../cityengineering/Protocol';
import type { EngineeringBinding, EngineeringGeometry, EngineeringObject, EngineeringOperation, EngineeringPackage, EngineeringResult, EngineeringScope, EngineeringSnapshot, EntityKind, XYZ } from '../cityengineering/types';
import type { CityIntersection, CityMapData, CityObject, CityRoad } from '../world/city/CityMapData';
import { INTERSECTION_LANES, PREFAB_IDS } from '../world/city/CityMapData';
import { roadEdges, roadPoints } from '../world/city/geometry';
import { buildBaseModel, projectedJunction } from './MapDataAdapter';
import { buildProjection, computeChanges, validateProjection } from './PlanningLayer';
import { boundsOf } from './SpatialIndex';
import type { BaseMapModel, PlannedRoad, PlannedSign, PlannedSignal, Projection, Scenario } from './types';

export function studioProtocolObject(kind: EntityKind, native: Record<string, unknown>, roads: readonly CityRoad[]): EngineeringObject {
  const geometry: EngineeringGeometry[] = [], relations: EngineeringObject['relations'] = [];
  const relate = (key: string, value: unknown, required = true) => { if (typeof value === 'string' && value) relations.push({ kind: key, objectId: value, required }); };
  if (kind === 'road') {
    const road = native as unknown as CityRoad;
    if (!Array.isArray(road.centerline) || road.centerline.length < 2 || !Number.isInteger(road.laneCount) || road.laneCount < 1 || !Number.isFinite(road.laneWidth) || road.laneWidth <= 0 || !Number.isFinite(road.speedLimit) || road.speedLimit < 0 || !['two-way', 'forward', 'reverse'].includes(road.travelDirection)) throw new Error(`原生道路定义无效：${native.id}`);
    const points = exactPoints(roadPoints(road)), edges = roadEdges(road);
    geometry.push({ kind: 'centerline', points, controls: exactPoints(road.centerline).map(p => ({ ...p, mode: road.curve === 'smooth' ? 'smooth' : 'corner', strength: 1 })) });
    for (const offset of [edges.left, edges.right]) geometry.push({ kind: 'boundary', points: points.map((p, i) => {
      const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!, length = Math.hypot(b.x - a.x, b.z - a.z);
      return { x: p.x - (b.z - a.z) / Math.max(length, 1e-12) * offset, y: p.y, z: p.z + (b.x - a.x) / Math.max(length, 1e-12) * offset };
    }) });
    if (road.roadNameId) relate('roadName', `roadName:${road.roadNameId}`);
  } else if (kind === 'junction') {
    const junction = native as unknown as CityIntersection;
    if (!(junction.type in INTERSECTION_LANES) || !Array.isArray(junction.connections) || !Number.isFinite(junction.rotation) || typeof junction.signalized !== 'boolean') throw new Error(`原生路口定义无效：${native.id}`);
    geometry.push({ kind: 'polygon', points: exactPoints(projectedJunction(junction, id => id).outline) });
    junction.connections.forEach(c => relate(c.port, c.roadId));
  } else if (kind === 'connection') {
    const points = ['from', 'to'].flatMap(key => {
      const endpoint = native[key] as { roadId: string; end: string }, road = roads.find(r => r.id === endpoint.roadId);
      relate(key, endpoint.roadId); if (!road) return [];
      const points = roadPoints(road); return exactPoints([points[endpoint.end === 'start' ? 0 : points.length - 1]!]);
    });
    if (points.length) geometry.push({ kind: points.length === 1 ? 'point' : 'polyline', points });
  } else if (kind === 'port') {
    const endpoint = native.endpoint as { roadId: string; end: string }; relate('road', endpoint.roadId);
    const road = roads.find(r => r.id === endpoint.roadId), points = road ? roadPoints(road) : [];
    const point = native.position ?? points[endpoint.end === 'start' ? 0 : points.length - 1];
    if (point) geometry.push({ kind: 'point', points: exactPoints([point as XYZ]) });
  } else if (kind === 'annotation') {
    const points = native.points as XYZ[]; if (points?.length) geometry.push({ kind: native.kind === 'region' ? 'polygon' : 'point', points: exactPoints(points) });
  } else if (kind !== 'roadName') {
    const point = native.position ?? native.point; if (point) geometry.push({ kind: 'point', points: exactPoints([point as XYZ]) });
    if (kind === 'object' || kind === 'streetlight' && native.prefabId) if (!PREFAB_IDS.includes(native.prefabId as typeof PREFAB_IDS[number]) || !Number.isFinite(native.rotation)) throw new Error(`原生城市对象定义无效：${native.id}`);
    if (['signal', 'sign', 'marking', 'streetlight'].includes(kind) && !native.prefabId && !Number.isFinite(native.heading)) throw new Error(`设施方向无效：${native.id}`);
  }
  for (const key of ['roadId', 'otherRoadId', 'junctionId']) relate(key, native[key]);
  return { id: String(native.id), kind, label: String(native.displayName ?? native.label ?? native.name ?? native.id), nativeFormat: 'citymap.v1', native: structuredClone(native), geometry, relations, locked: false,
    sourceTaskId: typeof native.sourceTaskId === 'string' ? native.sourceTaskId : undefined, originalObjectId: typeof native.originalObjectId === 'string' ? native.originalObjectId : undefined };
}
export async function studioSnapshot(base: BaseMapModel, scenario: Scenario): Promise<EngineeringSnapshot> {
  const objects: EngineeringObject[] = [], add = (kind: EntityKind, value: unknown) => objects.push(studioProtocolObject(kind, value as Record<string, unknown>, base.map.roads));
  base.map.roads.forEach(value => add('road', value)); base.map.intersections.forEach(value => add('junction', value));
  base.map.objects.forEach(value => add(value.prefabId.startsWith('streetlight') ? 'streetlight' : 'object', value));
  base.signals.forEach(value => add('signal', value)); base.map.signs?.forEach(value => add('sign', value));
  base.map.roadLinks?.forEach(value => add('connection', value)); base.map.connectionPorts?.forEach(value => add('port', value));
  for (const [key, value] of Object.entries(base.map.roadNames ?? {})) add('roadName', { ...value, id: `roadName:${key}`, key });
  const locked = new Set(base.map.editing?.groups.filter(g => g.locked).flatMap(g => g.memberIds));
  objects.forEach(o => { o.locked = locked.has(o.id); });
  let current = objects;
  for (const receipt of scenario.engineering?.receipts ?? []) current = applyObjectChanges(current, receipt.changes, receipt.taskId);
  const snapshot = await resolveSnapshot('studio', { mapId: base.map.id, mapVersion: scenario.engineering?.receipts.at(-1)?.after.mapVersion ?? String(base.meta.version), baseMapVersion: String(base.meta.version), baseMapHash: base.meta.sha256, projectId: scenario.id }, current,
    { roadTypes: ['urban_2lane', 'urban_4lane', 'urban_6lane', 'highway', 'ramp_1'], prefabIds: PREFAB_IDS, nativeExamples: {
      road: { id: 'road:replace-with-stable-id', displayName: '示例道路', type: 'urban_4lane', roadClass: 'arterial', laneCount: 4, laneWidth: 3.5, speedLimit: 60, travelDirection: 'two-way', elevationMode: 'custom', centerline: [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }] },
      junction: { id: 'junction:stable-id', type: 'cross_4lane', position: { x: 0, y: 0, z: 0 }, rotation: 0, signalized: true, connections: [{ roadId: 'road:a', end: 'end', port: 'west' }, { roadId: 'road:b', end: 'start', port: 'east' }] },
      object: { id: 'object:stable-id', prefabId: 'residential_low', position: { x: 0, y: 0, z: 0 }, rotation: 0 },
      connection: { id: 'link:stable-id', from: { roadId: 'road:a', end: 'end' }, to: { roadId: 'road:b', end: 'start' } },
    }, readOnlyMapBounds: base.map.bounds, readOnlyMapHeader: Object.fromEntries(Object.entries(base.map).filter(([key]) => !['roads', 'intersections', 'objects', 'signs', 'roadLinks', 'connectionPorts', 'roadNames', 'version', 'bounds'].includes(key))) }, ['真实地图底图只读。规划意图见 operations.parameters；已接受成果仅保存在当前方案，未写正式地图。']);
  snapshot.base.designHash = await hashValue([current, scenario.edits, scenario.annotations]);
  return snapshot;
}
export async function bindStudioTask(base: BaseMapModel, projection: Projection, options?: { name?: string; description?: string; boundary?: XYZ[]; targetIds?: string[]; taskId?: string }): Promise<EngineeringBinding> {
  const scenario = projection.scenario;
  if (scenario.base.sha256 !== base.meta.sha256 || scenario.base.version !== base.meta.version) throw new Error('方案底图版本不匹配，请先重新绑定底图，保留原规划意图。');
  const snapshot = await studioSnapshot(base, scenario), changes = computeChanges(base, projection);
  const nativeChanges = [...changes.roads, ...changes.junctions, ...changes.signals, ...changes.signs, ...changes.links, ...changes.markings, ...changes.streetlights, ...changes.crossings, ...changes.roadNames];
  const targetIds = options?.targetIds ?? (options?.boundary ? objectsTouching(snapshot.objects, options.boundary) : [...new Set(nativeChanges.map(c => c.id))]);
  const pointList = nativeChanges.flatMap(c => {
    const value = snapshot.objects.find(o => o.id === c.id);
    if (value) return value.geometry.flatMap(g => g.points);
    const projected = projection.roadById.get(c.id); return projected ? exactPoints(projected.points) : [];
  });
  const b = pointList.length ? boundsOf(pointList) : base.bounds;
  const boundary = options?.boundary ?? [{ x: b.minX - 30, y: 0, z: b.minZ - 30 }, { x: b.maxX + 30, y: 0, z: b.minZ - 30 }, { x: b.maxX + 30, y: 0, z: b.maxZ + 30 }, { x: b.minX - 30, y: 0, z: b.maxZ + 30 }];
  const kinds = ['road', 'junction', 'connection', 'port', 'signal', 'sign', 'streetlight', 'marking', 'crossing', 'object', 'annotation', 'roadName'] as EntityKind[];
  const taskId = options?.taskId ?? `studio:${scenario.id}:${crypto.randomUUID()}`;
  const operations: EngineeringOperation[] = nativeChanges.filter(c => !options?.targetIds || targetIds.includes(c.id)).map(c => ({ id: `op:${c.kind}:${c.id}`, kind: c.op === 'modify' ? 'update' : c.op, targetIds: [c.id], scope: { boundary }, expectedResult: c.intent || `${c.op} ${c.label}`, objectKinds: [c.kind === 'link' ? 'connection' : c.kind], parameters: { original: c.original, planned: c.planned, geometry: c.geometry } }));
  operations.push({ id: 'op:regional-engineering', kind: 'generate', targetIds, scope: { boundary }, expectedResult: options?.description || scenario.description || '按规划意图完成区域工程，保持未授权对象与底图不变。', objectKinds: kinds, parameters: { edits: structuredClone(scenario.edits), annotations: structuredClone(scenario.annotations) } });
  for (const kind of OPERATION_KINDS.filter(kind => kind !== 'generate')) operations.push({ id: `op:region:${kind}`, kind, targetIds, scope: { boundary }, expectedResult: `${kind}：${options?.description || scenario.description || '按已授权对象和规划意图执行，保留其他对象。'}`, objectKinds: kind === 'annotate' ? ['annotation'] : kinds });
  const ports: EngineeringScope['ports'] = (base.map.connectionPorts ?? []).flatMap(port => {
    if (!targetIds.includes(port.endpoint.roadId)) return [];
    const object = snapshot.objects.find(o => o.id === port.endpoint.roadId), road = base.roadById.get(port.endpoint.roadId);
    const point = object?.geometry[0]?.points[port.endpoint.end === 'start' ? 0 : object.geometry[0].points.length - 1];
    return point && road ? [{ id: port.id, roadId: road.road.id, position: point, heading: port.heading ?? 0, width: road.width, roadClass: road.fn, elevation: point.y, preserveRoad: !targetIds.includes(road.road.id), adjustmentRadius: 12, native: port as unknown as Record<string, unknown> }] : [];
  });
  return createTaskBinding({ taskId, taskType: 'map-engineering', sourceTool: 'studio', createdAt: new Date().toISOString(), taskName: options?.name ?? scenario.name, description: options?.description ?? scenario.description,
    scope: { boundary, region: boundsOf(boundary), targetObjectIds: targetIds, relatedObjectIds: snapshot.objects.filter(o => !targetIds.includes(o.id)).map(o => o.id), ports },
    operations, permissions: { objectIds: targetIds.filter(id => snapshot.objects.some(o => o.id === id && !o.locked)), operations: ['add', 'update', 'delete', 'split', 'merge', 'connect', 'disconnect', 'replace', 'generate', 'preserve', 'annotate'], allowNew: true },
    constraints: [...snapshot.objects.filter(o => o.locked).map(o => ({ id: `lock:${o.id}`, kind: 'no-modify' as const, objectIds: [o.id], note: '地图编辑分组已锁定。' })), ...scenario.annotations.map(a => ({ id: `annotation:${a.id}`, kind: 'note' as const, objectIds: a.target?.id ? [a.target.id] : [], boundary: a.kind === 'region' ? exactPoints(a.points) : undefined, note: `${a.text}\n${a.intent}` }))],
    references: [{ id: 'base', kind: 'map', source: { tool: 'studio', path: base.meta.path, description: `真实底图 ${base.meta.name}；${base.meta.sha256}` } }, { id: 'preview', kind: 'svg', source: { tool: 'studio', taskId, description: '原始与规划精确数据的示意图' }, file: 'preview.svg' }] }, snapshot);
}
function upsert<T extends { id: string }>(items: T[], value: T): void { const i = items.findIndex(v => v.id === value.id); if (i < 0) items.push(value); else items[i] = value; }
export async function stageStudioResult(base: BaseMapModel, scenario: Scenario, binding: EngineeringBinding, result: EngineeringResult, selected: ReadonlySet<string>): Promise<Scenario> {
  const current = await studioSnapshot(base, scenario), report = await validateResult(binding, current, result, selected);
  if (!report.passed) throw new Error([...report.errors, ...report.conflicts.map(c => c.message)].join('\n'));
  const changes = result.changes.filter(c => selected.has(c.id) && !binding.appliedChangeIds.includes(c.id)), next = structuredClone(scenario), edits = next.edits;
  const future = applyObjectChanges(current.objects, changes, binding.task.taskId), roads = future.filter(o => o.kind === 'road').map(o => o.native as unknown as CityRoad);
  for (const change of changes) {
    if (change.after) {
      const derived = studioProtocolObject(change.kind, change.after.native, roads);
      if (canonical(derived.geometry) !== canonical(change.after.geometry) || canonical(derived.relations) !== canonical(change.after.relations)) throw new Error(`原生几何/关联与协议数据不符：${change.id}`);
    }
    const value = change.after ? Object.assign(structuredClone(change.after.native), { sourceTaskId: binding.task.taskId, originalObjectId: change.action === 'update' ? change.objectId : undefined }) : undefined;
    if (change.kind === 'road') {
      if (change.action === 'delete') { edits.addedRoads = edits.addedRoads.filter(r => r.id !== change.objectId); delete edits.roads[change.objectId]; if (base.roadById.has(change.objectId)) edits.deletedRoads = [...new Set([...edits.deletedRoads, change.objectId])]; }
      else {
        const road = value as unknown as CityRoad; edits.deletedRoads = edits.deletedRoads.filter(id => id !== road.id);
        if (base.roadById.has(road.id)) edits.roads[road.id] = { native: road, intent: change.note };
        else { const planned: PlannedRoad = { native: road, id: road.id, displayName: road.displayName ?? road.id, roadNameId: road.roadNameId, type: road.type ?? 'urban_2lane', roadClass: road.roadClass ?? 'local', centerline: roadPoints(road), laneCount: road.laneCount, laneWidth: road.laneWidth, travelDirection: road.travelDirection, speedLimit: road.speedLimit, elevationMode: 'custom', geometryStatus: 'authored', intent: change.note }; upsert(edits.addedRoads, planned); }
      }
    } else if (change.kind === 'junction') {
      edits.junctions ??= {}; if (value) { edits.junctions[change.objectId] = value as unknown as CityIntersection; edits.deletedJunctions = edits.deletedJunctions.filter(id => id !== change.objectId); } else { delete edits.junctions[change.objectId]; edits.deletedJunctions = [...new Set([...edits.deletedJunctions, change.objectId])]; }
    } else if (change.kind === 'connection') {
      edits.links = edits.links.filter(l => l.id !== change.objectId); edits.deletedLinks ??= [];
      if (base.links.some(l => l.id === change.objectId)) edits.deletedLinks.push(change.objectId);
      if (value) edits.links.push(value as unknown as Scenario['edits']['links'][number]);
    } else if (change.kind === 'object' || change.kind === 'streetlight' && (value?.prefabId || base.map.objects.some(o => o.id === change.objectId))) {
      edits.objects ??= {}; edits.deletedObjects ??= [];
      if (value) { edits.objects[change.objectId] = value as unknown as CityObject; edits.deletedObjects = edits.deletedObjects.filter(id => id !== change.objectId); } else { delete edits.objects[change.objectId]; edits.deletedObjects.push(change.objectId); }
    } else if (change.kind === 'port') {
      edits.ports ??= {}; edits.deletedPorts ??= [];
      if (value) { edits.ports[change.objectId] = value as unknown as NonNullable<typeof edits.ports>[string]; edits.deletedPorts = edits.deletedPorts.filter(id => id !== change.objectId); } else { delete edits.ports[change.objectId]; edits.deletedPorts.push(change.objectId); }
    } else if (change.kind === 'roadName') {
      edits.roadNames ??= {}; edits.deletedRoadNames ??= [];
      const key = String(value?.key ?? current.objects.find(o => o.id === change.objectId)?.native.key);
      if (value) { const { id: _id, key: _key, ...entry } = value; edits.roadNames[key] = entry as unknown as NonNullable<typeof edits.roadNames>[string]; edits.deletedRoadNames = edits.deletedRoadNames.filter(id => id !== key); }
      else { delete edits.roadNames[key]; edits.deletedRoadNames.push(key); }
    } else if (change.kind === 'signal' || change.kind === 'sign') {
      const signal = change.kind === 'signal', added = signal ? edits.addedSignals : edits.addedSigns, baseExists = signal ? base.signalById.has(change.objectId) : base.signById.has(change.objectId);
      const deletedKey = signal ? 'deletedSignals' : 'deletedSigns'; edits[deletedKey] = edits[deletedKey].filter(id => id !== change.objectId);
      if (!value) { if (baseExists) edits[deletedKey].push(change.objectId); if (signal) edits.addedSignals = edits.addedSignals.filter(o => o.id !== change.objectId); else edits.addedSigns = edits.addedSigns.filter(o => o.id !== change.objectId); }
      else if (baseExists) { if (signal) edits.signals[change.objectId] = { ...value, native: value } as unknown as Scenario['edits']['signals'][string]; else edits.signs[change.objectId] = { ...value, native: value } as unknown as Scenario['edits']['signs'][string]; }
      else upsert(added as Array<PlannedSignal | PlannedSign>, { ...value, native: value } as unknown as PlannedSignal | PlannedSign);
    } else if (['marking', 'streetlight', 'crossing', 'annotation'].includes(change.kind)) {
      const key = ({ marking: 'markings', streetlight: 'streetlights', crossing: 'crossings' } as const)[change.kind as 'marking' | 'streetlight' | 'crossing'];
      if (change.kind === 'annotation') { next.annotations = next.annotations.filter(a => a.id !== change.objectId); if (value) next.annotations.push(value as unknown as Scenario['annotations'][number]); }
      else { const items = edits[key] as Array<{ id: string }>; const index = items.findIndex(o => o.id === change.objectId); if (index >= 0) items.splice(index, 1); if (value) items.push(value as unknown as { id: string }); }
    } else throw new Error(`Studio 不支持此原生实体：${change.kind}`);
  }
  const validation = validateProjection(base, buildProjection(base, next));
  if (validation.errorCount) throw new Error(validation.issues.filter(i => i.severity === 'error').map(i => i.message).join('\n'));
  next.engineering ??= emptyWorkspace();
  const nextBinding = structuredClone(binding); nextBinding.appliedChangeIds.push(...changes.map(c => c.id));
  const receipt = { resultId: result.resultId, taskId: binding.task.taskId, taskRevision: binding.task.taskRevision, at: new Date().toISOString(), before: current.base, after: { ...current.base, mapVersion: result.output.mapVersion }, changes: structuredClone(changes) };
  next.engineering.receipts.push(receipt); nextBinding.reviewBase = (await studioSnapshot(base, next)).base; receipt.after = nextBinding.reviewBase;
  next.engineering.bindings = [...next.engineering.bindings.filter(b => b.task.taskId !== binding.task.taskId), nextBinding]; next.engineering.results = [...next.engineering.results.filter(r => r.resultId !== result.resultId), structuredClone(result)];
  return next;
}
export function projectedNativeMap(base: BaseMapModel, scenario: Scenario): CityMapData {
  const p = buildProjection(base, scenario), edits = scenario.edits, objects = new Map(base.map.objects.filter(o => !edits.deletedObjects?.includes(o.id)).map(o => [o.id, o]));
  Object.values(edits.objects ?? {}).forEach(o => objects.set(o.id, o));
  const ports = new Map((base.map.connectionPorts ?? []).filter(o => !edits.deletedPorts?.includes(o.id)).map(o => [o.id, o])); Object.values(edits.ports ?? {}).forEach(o => ports.set(o.id, o));
  return { ...structuredClone(base.map), roads: p.roads.map(r => structuredClone(r.road)), intersections: p.junctions.map(j => structuredClone(j.junction)), objects: [...objects.values()].map(o => structuredClone(o)),
    roadLinks: [...(base.map.roadLinks ?? []).filter(l => !edits.deletedLinks?.includes(l.id)), ...edits.links], connectionPorts: [...ports.values()], roadNames: Object.fromEntries(Object.entries({ ...base.map.roadNames, ...edits.roadNames }).filter(([id]) => !edits.deletedRoadNames?.includes(id))), signs: p.signs.filter(s => s.status !== 'deleted').map(s => ({ ...s.sign, position: s.position, heading: s.heading })) };
}

/** An actual map attachment must realize the explicit result, including unchanged objects. */
export async function verifyStudioMapArtifact(binding: EngineeringBinding, result: EngineeringResult, pkg: EngineeringPackage): Promise<void> {
  if (!result.output.mapFile) return;
  const text = pkg.files[result.output.mapFile]; if (!text) throw new Error('真实地图成果文件缺失。');
  const map = JSON.parse(text) as CityMapData, expected = applyObjectChanges(binding.context.objects, result.changes, result.taskId);
  if (map.id !== result.output.mapId || String(map.version) !== result.output.mapVersion) throw new Error('真实地图成果的 ID 或版本与结果声明不符。');
  const derived = buildBaseModel(map, { key: map.id, path: result.output.mapFile, name: map.name, version: map.version, schemaVersion: map.schemaVersion ?? 1, sha256: await hashValue(map), sizeBytes: new TextEncoder().encode(text).length });
  const expectedSignals = expected.filter(o => o.kind === 'signal');
  if (derived.signals.length !== expectedSignals.length) throw new Error('真实地图派生的信号灯与显式成果数量不符。');
  for (const signal of expectedSignals) {
    const actual = derived.signalById.get(signal.id), { sourceTaskId: _task, originalObjectId: _original, ...native } = signal.native;
    if (!actual || canonical(actual) !== canonical(native)) throw new Error(`真实地图信号灯与显式成果不符：${signal.id}`);
  }
  const groups: Array<[EntityKind[], unknown[]]> = [[['road'], map.roads], [['junction'], map.intersections], [['object', 'streetlight'], map.objects], [['sign'], map.signs ?? []], [['connection'], map.roadLinks ?? []], [['port'], map.connectionPorts ?? []]];
  for (const [kinds, values] of groups) {
    if (!Array.isArray(values)) throw new Error('真实地图成果缺少必要对象集合。');
    const wanted = expected.filter(o => kinds.includes(o.kind) && (o.kind !== 'streetlight' || o.native.prefabId));
    const index = new Map(values.map(value => [String((value as { id: string }).id), value as Record<string, unknown>]));
    if (index.size !== values.length || index.size !== wanted.length) throw new Error(`真实地图存在未列出的新增/删除或重复 ID：${kinds.join('/')}`);
    for (const object of wanted) {
      const actual = index.get(object.id); if (!actual) throw new Error(`真实地图缺少声明对象：${object.id}`);
      const native = structuredClone(object.native);
      for (const key of ['sourceTaskId', 'originalObjectId'] as const) if (actual[key] !== undefined && native[key] === undefined) {
        if (actual[key] !== object[key]) throw new Error(`真实地图来源关系不符：${object.id}`); native[key] = actual[key];
      }
      if (canonical(actual) !== canonical(native)) throw new Error(`真实地图对象与显式成果不符：${object.id}`);
    }
  }
  const names = Object.fromEntries(expected.filter(o => o.kind === 'roadName').map(o => { const { id: _id, key, ...native } = o.native; return [String(key), native]; }));
  if (canonical(map.roadNames ?? {}) !== canonical(names)) throw new Error('真实地图名称注册表与显式成果不符。');
  const header = Object.fromEntries(Object.entries(map).filter(([key]) => !['roads', 'intersections', 'objects', 'signs', 'roadLinks', 'connectionPorts', 'roadNames', 'version', 'bounds'].includes(key)));
  if (canonical(header) !== canonical(binding.context.presets.readOnlyMapHeader)) throw new Error('真实地图改写了未授权的地图级元数据。');
  const original = binding.context.presets.readOnlyMapBounds as CityMapData['bounds'], allowed = binding.task.scope.region;
  if (!map.bounds || Object.values(map.bounds).some(v => !Number.isFinite(v)) || map.bounds.minX > original.minX || map.bounds.maxX < original.maxX || map.bounds.minZ > original.minZ || map.bounds.maxZ < original.maxZ
    || map.bounds.minX < Math.min(original.minX, allowed.minX) || map.bounds.maxX > Math.max(original.maxX, allowed.maxX) || map.bounds.minZ < Math.min(original.minZ, allowed.minZ) || map.bounds.maxZ > Math.max(original.maxZ, allowed.maxZ)) throw new Error('真实地图的范围修改越过任务授权或缩掉原有地图。');
}
