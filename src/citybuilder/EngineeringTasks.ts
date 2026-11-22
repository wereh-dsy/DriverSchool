import { detectCrossings, heightAt, nearestT, pointOnRoadAt, sampleControls, tangentAt } from './geometry';
import { boundsOf, clipPolyline, geometrySignature, lerpPoint, planId, pointInRegion, segmentCut } from './PlanningGeometry';
import { ensurePlanningCollections, planningTransaction, rebuildLocalEngineering, validatePlanningProject } from './RoadEditing';
import { roadRangePoints } from './RoadSections';
import { roadSpecAt } from './RoadSpecifications';
import { ROAD_PRESETS, roadWidth } from './presets';
import { rebuildWaterCrossings } from './CityObjects';
import { buildGradeTransitionIntents } from './RoadGradeTransitions';
import type { AgentEngineeringScope, AgentResult, AgentTask, CityObject, CityProject, ConnectionPort, DesignEntity, DesignEntityValue, DesignPatch, DesignPatchChange, Point, RegionSelection, RoadPath } from './types';

const collectionNames: Record<DesignEntity, keyof CityProject> = { road: 'roads', junction: 'junctions', connection: 'connections', crossing: 'crossings', engineering: 'engineering', marking: 'markings', signal: 'signals', streetlight: 'streetlights', cityObject: 'cityObjects', sign: 'guideSigns', port: 'connectionPorts' };
const entities = Object.keys(collectionNames) as DesignEntity[];
function collection(project: CityProject, entity: DesignEntity): DesignEntityValue[] { return (project[collectionNames[entity]] ?? []) as DesignEntityValue[]; }
function byId(project: CityProject, entity: DesignEntity, id: string): DesignEntityValue | undefined { return collection(project, entity).find(item => item.id === id); }

export function projectDesignDigest(project: CityProject): string {
  return geometrySignature([project.id, project.roads, project.connections, project.crossings, project.cityObjects, project.connectionPorts, project.guideSigns,
    project.junctions, project.markings, project.signals, project.streetlights, project.engineering, project.roadAssociations, project.detachedApproaches, project.roadNames, project.namingPaths, project.expresswayCorridors]);
}
export function createConnectionPort(project: CityProject, roadId: string, t: number, regionId?: string, preserveRoad = true): ConnectionPort {
  const road = project.roads.find(item => item.id === roadId);
  if (!road || !Number.isFinite(t) || t < 0 || t > 1) throw new Error('接入道路或位置无效。');
  const point = pointOnRoadAt(road, t), spec = roadSpecAt(road, t);
  const port: ConnectionPort = { id: planId('port'), regionId, roadId, t, position: { ...point, y: point.y + heightAt(project, road, t) },
    heading: tangentAt(road, t).angle, width: roadWidth(spec), presetId: spec.presetId, preserveRoad, adjustmentRadius: 12 };
  ensurePlanningCollections(project); project.connectionPorts!.push(port); return port;
}

export function createEngineeringTask(project: CityProject, region: RegionSelection, purpose: AgentEngineeringScope['purpose'], permission: AgentEngineeringScope['permission'], note: string, authorizedIds?: string[], portIds?: string[]): AgentTask {
  ensurePlanningCollections(project);
  const included = entities.flatMap(entity => collection(project, entity).filter(value => {
    const points = entityPoints(project, entity, value);
    return points.some(point => pointInRegion(point, region.boundary)) || clipPolyline(points, region.boundary).length > 0;
  }).map(value => value.id));
  const ports = project.connectionPorts!.filter(port => portIds ? portIds.includes(port.id) : port.regionId === region.id);
  const authorized = [...new Set([...(authorizedIds ?? included), ...included.filter(id => {
    const item = entities.flatMap(entity => collection(project, entity)).find(value => value.id === id);
    return item && (('roadId' in item && typeof item.roadId === 'string' && authorizedIds?.includes(item.roadId))
      || ('roadIds' in item && item.roadIds.some(roadId => authorizedIds?.includes(roadId)))
      || ('roadA' in item && (authorizedIds?.includes(item.roadA) || authorizedIds?.includes(item.roadB)))
      || ('fromRoadId' in item && (authorizedIds?.includes(item.fromRoadId) || authorizedIds?.includes(item.toRoadId))));
  }), ...(permission === 'modify-local' ? ports.filter(port => !port.preserveRoad).map(port => port.roadId) : [])])];
  const now = new Date().toISOString(), title = { interchange: '立交工程', junction: '复杂路口', bridge: '桥梁与水系交叉', tunnel: '隧道工程', 'road-network': '区域路网完善', environment: '道路沿线环境', buildings: '建筑群设计', terrain: '地形协调', connection: '特殊道路连接' }[purpose];
  const task: AgentTask = { id: planId('task'), title: `${title} · ${region.kind === 'rectangle' ? '框选区域' : '圈定区域'}`, type: 'custom',
    targetIds: authorized, targetKinds: ['road', 'cityObject'], region: boundsOf(region.boundary), status: 'draft', createdAt: now, updatedAt: now,
    planRevision: project.revision, note, includeContext: true,
    scope: { region: structuredClone(region), purpose, permission, authorizedIds: authorized,
      ports: structuredClone(ports), baseDigest: projectDesignDigest(project) } };
  project.agentTasks.push(task); return task;
}

export function engineeringTaskFiles(project: CityProject, task: AgentTask): Record<string, string> {
  if (!task.scope) return {};
  const scope = task.scope, bounds = task.region, margin = 120;
  const nearby = (point: Point) => point.x >= bounds.minX - margin && point.x <= bounds.maxX + margin && point.z >= bounds.minZ - margin && point.z <= bounds.maxZ + margin;
  const roads = project.roads.filter(road => sampleControls(road.controls).some(nearby) || clipPolyline(sampleControls(road.controls), scope.region.boundary).length);
  const ids = new Set(roads.map(road => road.id));
  const context = { projectId: project.id, revision: project.revision, scope, roads: roads.map(road => ({ ...road, width: roadWidth(road), roadSections: project.roadSections?.filter(section => section.roadId === road.id) })),
    roadGradeTransitions: roads.flatMap(road => buildGradeTransitionIntents(project, road)),
    endpoints: roads.flatMap(road => (['start', 'end'] as const).map(end => ({ roadId: road.id, end, position: end === 'start' ? road.controls[0] : road.controls.at(-1), heading: tangentAt(road, end === 'start' ? 0 : 1).angle }))),
    junctions: project.junctions.filter(j => j.roadIds.some(id => ids.has(id))), connections: project.connections.filter(c => ids.has(c.fromRoadId) || ids.has(c.toRoadId)),
    crossings: project.crossings.filter(c => ids.has(c.roadA) || ids.has(c.roadB)), engineering: project.engineering.filter(e => ids.has(e.roadId)),
    cityObjects: project.cityObjects.filter(object => object.geometry.points.some(nearby)),
    facilities: { markings: project.markings.filter(m => !!m.roadId && ids.has(m.roadId)), signals: project.signals.filter(s => ids.has(s.roadId)), streetlights: project.streetlights.filter(s => !!s.roadId && ids.has(s.roadId)), signs: project.guideSigns?.filter(s => ids.has(s.roadId)) },
    locked: entities.flatMap(entity => collection(project, entity).filter(item => ('locked' in item && item.locked) || !scope.authorizedIds.includes(item.id)).map(item => ({ entity, id: item.id }))) };
  const instructions = `# City Builder 区域工程任务\n\n${task.title}\n\n## 用户设计意图\n${task.note}\n\n## 任务契约\n- schema: DesignPatch，taskId=${task.id}，baseRevision=${task.planRevision}。\n- 区域边界、权限、锁定对象和 Connection Ports 以 engineering-context.json 为准。区域外默认未授权。\n- 允许的修改权限：${scope.permission}。接口只允许在 adjustmentRadius 范围内接入；preserveRoad=true 的现有道路不得修改。\n- 自主设计工程层数、匝道、桥隧、曲线、纵坡、接入与设施，不要求用户指定每条匝道。不要直接修改正式地图。\n- 每条生成道路必须是完整、独立可编辑的 RoadPath，新增内容作为草案。角色与 environmentStyle 描述沿线环境设计意图。\n- road/connection/crossing/junction/engineering/marking/signal/streetlight/cityObject/sign/port 均可通过增改删补丁交付。\n- value 必须是完整实体，id 必须与 objectId 一致，使用有限 XYZ 米制坐标；道路预设：${Object.keys(ROAD_PRESETS).join(', ')}。\n- 对存在先后依赖的修改，用 dependencies 引用修改项 id；部分接受时缺少依赖会拒绝应用。\n- 所有接口必须核对位置、方向、高程、宽度与道路身份；未解决的问题放入 issues。\n- 所有输出必须先经过导入、权限校验和用户差异审查，不能直接覆盖 CityPlan。\n`;
  const example: DesignPatch = { id: 'patch:example', taskId: task.id, baseRevision: task.planRevision, summary: '完整工程设计说明', issues: [], changes: [] };
  const p = { x: 0, y: 0, z: 0 }, facility = { source: 'agent', locked: false };
  const valueExamples = {
    road: { id: 'road:unique', name: '匝道 A', presetId: 'ramp', speedLimit: 40, travelDirection: 'forward', controls: [{ ...p, mode: 'smooth', strength: .65 }, { x: 100, y: 6, z: -100, mode: 'smooth', strength: .65 }], nameRanges: [], speedRanges: [], elevationKeys: [], status: 'draft', role: 'transport' },
    connection: { id: 'connection:unique', fromRoadId: 'road:unique', fromEnd: 'end', toRoadId: 'road:other', toEnd: 'start', explicit: true },
    crossing: { id: 'cross:unique', roadA: 'road:unique', roadB: 'road:other', tA: .5, tB: .5, point: p, relation: 'a-over', clearance: 6, kind: 'overpass' },
    engineering: { id: 'work:unique', roadId: 'road:unique', crossingId: 'cross:unique', kind: 'overpass', startT: .2, endT: .8, clearance: 6, ...facility, agentTask: false },
    marking: { id: 'mark:unique', roadId: 'road:unique', kind: 'stop-line', position: p, heading: 0, length: 7, width: .35, ...facility },
    streetlight: { id: 'lamp:unique', roadId: 'road:unique', position: p, heading: 0, side: 'right', ...facility },
    sign: { id: 'sign:unique', roadId: 'road:unique', targetRoadId: 'road:other', position: p, source: 'agent' },
    cityObject: { id: 'object:unique', type: 'building', name: '沿街建筑', geometry: { kind: 'point', points: [p] }, region: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, note: '建筑设计意图', status: 'draft', source: 'agent', locked: false, constraints: [], agentTaskIds: [task.id], createdAt: task.createdAt, updatedAt: task.updatedAt },
  };
  return { 'engineering-context.json': JSON.stringify(context, null, 2), 'engineering-contract.json': JSON.stringify({ schemaVersion: 1, entities, actions: ['add', 'update', 'delete'], required: ['id', 'taskId', 'baseRevision', 'summary', 'changes', 'issues'], changeRequired: ['id', 'entity', 'action', 'objectId', 'note'], region: scope.region, permission: scope.permission, ports: scope.ports }, null, 2),
    'engineering-instructions.md': instructions + '\n## 实体写法\nengineering-values.example.json 提供完整实体写法，示例坐标不是设计结果，请根据实际区域替换。heading 是弧度，0 朝 -Z。道路 controls.y 是基础高程，elevationKeys.y 是附加高程；人工多层工程可直接使用连续 controls.y，避免与 crossing 的自动抬升重复。连接端点需 XYZ 重合；中途道路接入可由工具生成同层 Junction；既有道路端点接入必须增加 explicit connection。只需提供手工工程和特殊设施，常规路口、标线和路灯可由工具派生。\n',
    'engineering-values.example.json': JSON.stringify(valueExamples, null, 2), 'design-patch.example.json': JSON.stringify(example, null, 2) };
}

function entityPoints(project: CityProject, entity: DesignEntity, value: DesignEntityValue): Point[] {
  if (entity === 'road') return sampleControls((value as RoadPath).controls ?? []);
  if (entity === 'cityObject') return (value as CityObject).geometry?.points ?? [];
  if (entity === 'junction') return [...('polygon' in value ? value.polygon : []), ...('point' in value ? [value.point] : [])];
  if (entity === 'marking' && 'length' in value && 'width' in value && 'heading' in value && 'position' in value) {
    const p = value.position, c = Math.cos(value.heading), s = Math.sin(value.heading);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, b]) => ({ x: p.x + a! * value.length / 2 * c + b! * value.width / 2 * s, y: p.y, z: p.z + a! * value.length / 2 * s - b! * value.width / 2 * c }));
  }
  if (entity === 'engineering' && 'startT' in value) { const road = project.roads.find(road => road.id === value.roadId); return road ? roadRangePoints(road, value.startT, value.endT) : []; }
  if (entity === 'connection' && 'fromRoadId' in value) return [value.fromRoadId, value.toRoadId].flatMap((id, index) => {
    const road = project.roads.find(road => road.id === id), end = index ? value.toEnd : value.fromEnd;
    return road ? [pointOnRoadAt(road, end === 'start' ? 0 : 1)] : [];
  });
  return 'position' in value ? [value.position] : 'point' in value ? [value.point] : [];
}

function allowedPolyline(points: Point[], scope: AgentEngineeringScope, allowPorts: boolean): boolean {
  const ports = allowPorts ? scope.ports : [];
  const allowed = (point: Point) => pointInRegion(point, scope.region.boundary) || ports.some(port => Math.hypot(point.x - port.position.x, point.z - port.position.z) <= port.adjustmentRadius + 1e-6);
  if (!points.length || !points.every(allowed)) return false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, dx = b.x - a.x, dz = b.z - a.z;
    const cuts = [0, 1, ...scope.region.boundary.flatMap((c, j) => { const t = segmentCut(a, b, c, scope.region.boundary[(j + 1) % scope.region.boundary.length]!); return t === undefined ? [] : [t]; })];
    for (const port of ports) {
      const x = a.x - port.position.x, z = a.z - port.position.z, aa = dx * dx + dz * dz, bb = 2 * (x * dx + z * dz), cc = x * x + z * z - port.adjustmentRadius ** 2, discriminant = bb * bb - 4 * aa * cc;
      if (aa > 1e-9 && discriminant >= 0) for (const t of [(-bb - Math.sqrt(discriminant)) / (2 * aa), (-bb + Math.sqrt(discriminant)) / (2 * aa)]) if (t > 0 && t < 1) cuts.push(t);
    }
    cuts.sort((x, y) => x - y);
    for (let j = 1; j < cuts.length; j++) if (!allowed(lerpPoint(a, b, (cuts[j - 1]! + cuts[j]!) / 2))) return false;
  }
  return true;
}

function valueShapeErrors(change: DesignPatchChange): string[] {
  const value = change.value;
  if (change.action === 'delete') return [];
  if (!value || typeof value !== 'object' || value.id !== change.objectId) return ['value 必须包含与 objectId 相同的 id。'];
  if (change.entity === 'road') {
    const road = value as RoadPath;
    if (typeof road.name !== 'string' || !ROAD_PRESETS[road.presetId] || !Array.isArray(road.controls) || road.controls.length < 2
      || road.controls.some(point => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z) || !['corner', 'smooth'].includes(point.mode))
      || !Number.isFinite(road.speedLimit) || !Array.isArray(road.nameRanges) || !Array.isArray(road.speedRanges) || !Array.isArray(road.elevationKeys)) return ['道路必须提供完整名称、预设、有限 XYZ 控制点、名称/限速区间及高程数组。'];
  }
  if (change.entity === 'cityObject') {
    const object = value as CityObject;
    if (!object.geometry || !Array.isArray(object.geometry.points) || !object.geometry.points.length || object.geometry.points.some(point => !point || !Number.isFinite(point.x + point.y + point.z)) || typeof object.name !== 'string' || !Array.isArray(object.constraints) || !Array.isArray(object.agentTaskIds)) return ['城市对象定义不完整。'];
  }
  const required: Partial<Record<DesignEntity, string[]>> = { junction: ['point', 'polygon', 'approaches', 'laneConnections', 'roadIds', 'crossingIds'],
    connection: ['fromRoadId', 'fromEnd', 'toRoadId', 'toEnd'], crossing: ['roadA', 'roadB', 'tA', 'tB', 'point', 'relation'], engineering: ['roadId', 'crossingId', 'startT', 'endT', 'kind'],
    marking: ['position', 'heading', 'length', 'width', 'kind'], signal: ['position', 'heading', 'group', 'roadId', 'junctionId'], streetlight: ['position', 'heading'], sign: ['position', 'roadId', 'targetRoadId'], port: ['position', 'roadId', 't', 'heading', 'width'] };
  return (required[change.entity] ?? []).filter(key => !(key in value)).map(key => `实体缺少 ${key}。`);
}

function applyChangesRaw(candidate: CityProject, changes: DesignPatchChange[]): void {
  for (const change of changes) {
    const list = collection(candidate, change.entity), index = list.findIndex(item => item.id === change.objectId);
    if (change.action === 'delete') { if (index >= 0) list.splice(index, 1); continue; }
    const value = structuredClone(change.value!);
    if ('source' in value) value.source = 'agent';
    if ('status' in value) value.status = 'agent-result';
    if ('locked' in value && change.action === 'add') value.locked = false;
    if (change.entity === 'road') (value as RoadPath).status = 'draft';
    if (index >= 0) list[index] = value; else list.push(value);
  }
}

export function engineeringPortIssues(project: CityProject, task: AgentTask): string[] {
  return (task.scope?.ports ?? []).flatMap(port => {
    const owner = project.roads.find(road => road.id === port.roadId);
    if (!owner) return [`接口 ${port.id} 的原道路已丢失。`];
    const t = (task.engineeringIntent || task.engineeringMergeIntent) ? nearestT(owner,port.position).t : port.t;
    const point = pointOnRoadAt(owner, t);
    if (Math.hypot(point.x - port.position.x, point.z - port.position.z, point.y + heightAt(project, owner, t) - port.position.y) > 0.25) return [`接口 ${port.id} 与原道路位置或高程不再一致。`];
    if(owner.id===(task.engineeringIntent?.roadId ?? task.engineeringMergeIntent?.roadId))return [];
    const joins = project.roads.filter(road => road.id !== owner.id).some(road => [road.controls[0]!, road.controls.at(-1)!].some(point => Math.hypot(point.x - port.position.x, point.y + heightAt(project, road, point === road.controls[0] ? 0 : 1) - port.position.y, point.z - port.position.z) <= 0.25)
      && (project.connections.some(c => [c.fromRoadId, c.toRoadId].includes(owner.id) && [c.fromRoadId, c.toRoadId].includes(road.id)) || project.crossings.some(c => [c.roadA, c.roadB].includes(owner.id) && [c.roadA, c.roadB].includes(road.id))));
    return joins ? [] : [`接口 ${port.id} 尚未通过同高程道路端点接入。`];
  });
}

export function validateEngineeringPatch(project: CityProject, task: AgentTask, patch: DesignPatch, selectedIds?: ReadonlySet<string>): { passed: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [], scope = task.scope;
  if (!scope) return { passed: false, errors: ['任务没有区域工程授权。'], warnings };
  if (!patch || !patch.id || typeof patch.summary !== 'string' || patch.taskId !== task.id || !Array.isArray(patch.changes) || patch.changes.some(change => !change || typeof change !== 'object') || !Array.isArray(patch.issues)) return { passed: false, errors: ['工程补丁格式或任务 ID 无效。'], warnings };
  if (patch.baseRevision !== task.planRevision || project.revision !== (task.reviewRevision ?? task.planRevision)
    || (task.reviewDigest ?? scope.baseDigest) !== projectDesignDigest(project)) errors.push('设计已经变化，补丁已过期；请重新导出任务。');
  const already = new Set(task.appliedChangeIds ?? []), selected = selectedIds ?? new Set(patch.changes.filter(change => !already.has(change.id)).map(change => change.id));
  const allIds = new Set(entities.flatMap(entity => collection(project, entity).map(item => item.id))), seen = new Set<string>(), targets = new Set<string>();
  const chosen = patch.changes.filter(change => selected.has(change.id) && !already.has(change.id));
  for (const change of patch.changes) {
    if (!change || typeof change.id !== 'string' || seen.has(change.id)) { errors.push('修改项 ID 缺失或重复。'); continue; } seen.add(change.id);
    if (!entities.includes(change.entity) || !['add', 'update', 'delete'].includes(change.action) || typeof change.objectId !== 'string') { errors.push(`修改项 ${change.id} 类型无效。`); continue; }
    if (!selected.has(change.id) || already.has(change.id)) continue;
    if (targets.has(change.objectId)) errors.push(`同一对象存在多个同时应用的修改：${change.objectId}`); targets.add(change.objectId);
    errors.push(...valueShapeErrors(change).map(message => `${change.id}：${message}`));
    if (change.dependencies && !Array.isArray(change.dependencies)) errors.push(`${change.id} 依赖格式无效。`);
    else for (const dependency of change.dependencies ?? []) if (dependency === change.id || !patch.changes.some(c => c.id === dependency) || !already.has(dependency) && !selected.has(dependency)) errors.push(`${change.id} 依赖未勾选或不存在的修改 ${dependency}。`);
    const existing = byId(project, change.entity, change.objectId);
    if (change.action === 'add' && allIds.has(change.objectId)) errors.push(`新增 ID 冲突：${change.objectId}`);
    if (change.action !== 'add' && !existing) errors.push(`修改目标不存在：${change.objectId}`);
    if (existing && 'locked' in existing && existing.locked) errors.push(`禁止修改锁定对象：${change.objectId}`);
    if (existing && 'constraints' in existing && existing.constraints?.some(c => c.kind === 'must-keep')) errors.push(`禁止修改要求保留的对象：${change.objectId}`);
    if (existing && (scope.permission === 'add-only' || scope.permission === 'connect-only' && change.entity === 'road')) errors.push(`当前权限不允许改写现有对象：${change.objectId}`);
    if (existing && !scope.authorizedIds.includes(change.objectId)) errors.push(`对象未被明确授权：${change.objectId}`);
    if (existing && change.entity === 'road' && scope.ports.some(port => port.roadId === existing.id && port.preserveRoad)) errors.push(`接口要求保持道路不变：${existing.id}`);
  }
  if (errors.length) return { passed: false, errors, warnings };
  const candidate = structuredClone(project); ensurePlanningCollections(candidate);
  try { applyChangesRaw(candidate, chosen); } catch (error) { errors.push(String(error)); }
  for (const change of chosen) {
    const existing = byId(project, change.entity, change.objectId), value = change.action === 'delete' ? existing : change.value;
    if (!value) continue;
    let points: Point[];
    try { points = entityPoints(change.action === 'delete' ? project : candidate, change.entity, value); }
    catch { errors.push(`实体几何格式无效：${change.id}`); continue; }
    if (points.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z))) { errors.push(`非法 XYZ 坐标：${change.id}`); continue; }
    const allowPorts = ['road', 'connection', 'crossing', 'engineering', 'port'].includes(change.entity);
    if (!allowedPolyline(points, scope, allowPorts)) {
      if (change.entity === 'road' && change.action === 'update' && existing && scope.permission === 'modify-local') {
        const oldRoad = existing as RoadPath, nextRoad = value as RoadPath;
        const outsideOld = sampleControls(oldRoad.controls).filter(point => !allowedPolyline([point], scope, true));
        const outsideNew = points.filter(point => !allowedPolyline([point], scope, true));
        if (outsideOld.some(point => { const near = nearestT(nextRoad, point); return near.distance > 0.02 || Math.abs(near.point.y - point.y) > 0.02; })
          || outsideNew.some(point => { const near = nearestT(oldRoad, point); return near.distance > 0.02 || Math.abs(near.point.y - point.y) > 0.02; })
          || outsideOld.some(point => {
            const a = nearestT(oldRoad, point).t, b = nearestT(nextRoad, point).t;
            const spec = (road: RoadPath, t: number) => { const s = roadSpecAt(road, t); return [s.presetId, s.lanes, s.laneWidth, s.medianType, s.medianWidth, s.bikeWidth, s.sidewalkWidth, s.shoulderWidth]; };
            return JSON.stringify(spec(oldRoad, a)) !== JSON.stringify(spec(nextRoad, b)) || Math.abs(heightAt(project, oldRoad, a) - heightAt(candidate, nextRoad, b)) > 0.02;
          })
          || ['name', 'presetId', 'speedLimit', 'travelDirection', 'lanes', 'laneWidth', 'medianType', 'medianWidth', 'bikeWidth', 'sidewalkWidth', 'shoulderWidth', 'role', 'nameRanges', 'speedRanges'].some(key => JSON.stringify(oldRoad[key as keyof RoadPath]) !== JSON.stringify(nextRoad[key as keyof RoadPath]))) errors.push(`修改越过授权区域：${change.id}`);
      } else errors.push(`几何超出区域/接口授权范围：${change.id}`);
    }
    if (scope.permission === 'add-only' && change.action === 'add' && change.entity === 'road') for (const road of project.roads) {
      if (points.some(point => nearestT(road, point).distance < roadWidth(road) / 2 && !scope.ports.some(port => port.roadId === road.id && Math.hypot(point.x - port.position.x, point.z - port.position.z) <= port.adjustmentRadius))) errors.push(`新增道路侵入已有道路，需明确接口授权：${road.id}`);
    }
    if (change.action !== 'delete') for (const obstacle of project.cityObjects.filter(object => object.locked || object.constraints.some(c => c.kind === 'no-intrusion' || c.kind === 'must-keep'))) {
      if (obstacle.id !== value.id && obstacle.geometry.kind === 'polygon' && (points.some(point => pointInRegion(point, obstacle.geometry.points)) || clipPolyline(points, obstacle.geometry.points).length)) errors.push(`几何侵入已锁定或要求保留的区域：${obstacle.id}`);
    }
    if (change.entity === 'road' && change.action !== 'delete') {
      const road = value as RoadPath;
      for (const crossing of detectCrossings(candidate, road, project.roads.filter(old => old.id !== road.id && (old.locked || scope.permission === 'add-only')))) {
        const otherId = crossing.roadA === road.id ? crossing.roadB : crossing.roadA;
        const other = project.roads.find(r => r.id === otherId)!, a = crossing.roadA === road.id ? crossing.tA : crossing.tB, b = crossing.roadA === road.id ? crossing.tB : crossing.tA;
        const heightDelta = Math.abs(pointOnRoadAt(road, a).y + heightAt(candidate, road, a) - pointOnRoadAt(other, b).y - heightAt(project, other, b));
        if (heightDelta < 3 && !scope.ports.some(port => port.roadId === otherId && Math.hypot(crossing.point.x - port.position.x, crossing.point.z - port.position.z) <= port.adjustmentRadius)) errors.push(`与受保护道路交汇但没有授权接口：${otherId}`);
      }
    }
  }
  if (!errors.length) try {
    const changed = new Set(chosen.filter(change => change.entity === 'road').map(change => change.objectId));
    if (changed.size) rebuildLocalEngineering(candidate, changed);
    else if (chosen.some(change => change.entity === 'cityObject')) rebuildWaterCrossings(candidate);
    applyChangesRaw(candidate, chosen.filter(change => !['road', 'cityObject', 'connection'].includes(change.entity)));
    errors.push(...validatePlanningProject(candidate)); warnings.push(...engineeringPortIssues(candidate, task));
  } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
  return { passed: errors.length === 0, errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

export function applyEngineeringPatch(project: CityProject, taskId: string, patch: DesignPatch, selectedIds: ReadonlySet<string>, options?: { partial: boolean }): void {
  const task = project.agentTasks.find(item => item.id === taskId);
  if (!task) throw new Error('工程任务不存在。');
  const report = validateEngineeringPatch(project, task, patch, selectedIds);
  if (!report.passed) throw new Error(report.errors.join('\n'));
  const already = new Set(task.appliedChangeIds ?? []), changes = patch.changes.filter(change => selectedIds.has(change.id) && !already.has(change.id));
  if (!changes.length) throw new Error('请勾选尚未接受的修改。');
  planningTransaction(project, candidate => {
    applyChangesRaw(candidate, changes);
    const changed = new Set(changes.filter(change => change.entity === 'road').map(change => change.objectId));
    if (changed.size) rebuildLocalEngineering(candidate, changed);
    else if (changes.some(change => change.entity === 'cityObject')) rebuildWaterCrossings(candidate);
    applyChangesRaw(candidate, changes.filter(change => !['road', 'cityObject', 'connection'].includes(change.entity)));
    const nextTask = candidate.agentTasks.find(item => item.id === taskId)!;
    nextTask.appliedChangeIds = [...new Set([...(nextTask.appliedChangeIds ?? []), ...changes.map(change => change.id)])];
    const complete = !options?.partial && patch.changes.every(change => nextTask.appliedChangeIds!.includes(change.id));
    if (complete && engineeringPortIssues(candidate, nextTask).length) throw new Error(engineeringPortIssues(candidate, nextTask).join('\n'));
    nextTask.status = complete ? 'accepted' : 'review'; nextTask.updatedAt = new Date().toISOString();
    const result: AgentResult = { id: patch.id, taskId, planRevision: patch.baseRevision, createdAt: new Date().toISOString(), summary: patch.summary,
      changes: [], resources: [], issues: patch.issues, designPatch: structuredClone(patch) };
    candidate.agentResults = [...candidate.agentResults.filter(item => item.id !== result.id), result];
  });
  const current = project.agentTasks.find(item => item.id === taskId)!;
  current.reviewRevision = project.revision; current.reviewDigest = projectDesignDigest(project);
}
