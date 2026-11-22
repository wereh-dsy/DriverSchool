import { interchangeImageReferences } from './InterchangeReferences';
import { hasMovementConnection, interchangeInstructions, INTERCHANGE_PRESETS } from './InterchangePlanning';
import { applyObjectChanges, canonical, constraintFromNative, createTaskBinding, emptyWorkspace, exactPoints, hashValue, resolveSnapshot, validateResult } from '../cityengineering/Protocol';
import type { DesignConstraint, EngineeringBinding, EngineeringChange, EngineeringGeometry, EngineeringObject, EngineeringResult, EngineeringSnapshot, EntityKind, OperationKind, XYZ } from '../cityengineering/types';
import { applyEngineeringPatch, createEngineeringTask, projectDesignDigest } from './EngineeringTasks';
import { pointOnRoadAt, roadSample, tangentOnSample } from './geometry';
import { roadRangePoints } from './RoadSections';
import { ROAD_PRESETS } from './presets';
import { roadWidthAt } from './RoadSpecifications';
import { rectangleRegion } from './PlanningGeometry';
import { roadsideIntent } from './RoadsideIntent';
import { railwayTracks } from './CityObjects';
import { ensureRoadNames } from './RoadNaming';
import { buildGradeTransitionIntents } from './RoadGradeTransitions';
import { effectiveDesignPrinciples } from './PlanningIntent';
import { compassBearingFromVector, formatPortLabel } from './RoadDirections';
import type { AgentTask, CityProject, DesignEntity, DesignEntityValue, DesignPatch, RoadPath } from './types';

const names: Record<string, keyof CityProject> = { road: 'roads', section: 'roadSections', junction: 'junctions', connection: 'connections', port: 'connectionPorts', crossing: 'crossings', engineering: 'engineering', marking: 'markings', signal: 'signals', streetlight: 'streetlights', sign: 'guideSigns', object: 'cityObjects' };
export function builderProtocolObject(project: CityProject, kind: EntityKind, value: Record<string, unknown>): EngineeringObject {
  const geometry: EngineeringGeometry[] = [], relations: EngineeringObject['relations'] = [];
  const relate = (key: string, id: unknown, required = true) => { if (typeof id === 'string' && id) relations.push({ kind: key, objectId: id, required: required && kind !== 'section' && value.source !== 'auto' }); };
  if (kind === 'road') {
    const road = value as unknown as RoadPath, sample = roadSample(project, road);
    const points = sample.points.map((p, i) => ({ ...p, y: sample.ys[i]! }));
    geometry.push({ kind: 'centerline', points, controls: structuredClone(road.controls), elevation: structuredClone(road.elevationKeys) });
    for (const side of [-1, 1]) geometry.push({ kind: 'boundary', points: points.map((p, i) => {
      const angle = tangentOnSample(sample, sample.t[i]!).angle, width = roadWidthAt(road, sample.t[i]!, sample.length) / 2;
      return { x: p.x + Math.cos(angle) * width * side, y: p.y, z: p.z + Math.sin(angle) * width * side };
    }) });
  } else if (kind === 'object') {
    const object = value as unknown as CityProject['cityObjects'][number]; geometry.push({ kind: object.geometry.kind, points: exactPoints(object.geometry.points) });
    if(object.type==='railway')for(const track of railwayTracks(object))geometry.push({kind:'polyline',points:exactPoints(track)});
  } else if (kind === 'junction') {
    const junction = value as unknown as CityProject['junctions'][number]; geometry.push({ kind: 'polygon', points: exactPoints(junction.polygon) });
    for (const id of junction.roadIds) relate('road', id); for (const id of junction.crossingIds) relate('crossing', id);
  } else if (kind === 'engineering' || kind === 'section') {
    const road = project.roads.find(r => r.id === value.roadId); if (road) geometry.push({ kind: 'section', roadId: road.id, start: Number(value.startT ?? value.start), end: Number(value.endT ?? value.end), points: roadRangePoints(road, Number(value.startT ?? value.start), Number(value.endT ?? value.end)) });
  } else if (kind === 'connection') {
    const points = [value.fromRoadId, value.toRoadId].flatMap((id, i) => { const road = project.roads.find(r => r.id === id); return road ? [pointOnRoadAt(road, (i ? value.toEnd : value.fromEnd) === 'start' ? 0 : 1)] : []; });
    if (points.length) geometry.push({ kind: points.length === 1 ? 'point' : 'polyline', points });
  } else {
    const point = value.position ?? value.point;
    if (point) geometry.push({ kind: 'point', points: exactPoints([point as XYZ]) });
    if (kind === 'marking') {
      const p = value.position as XYZ, heading = Number(value.heading), length = Number(value.length), width = Number(value.width);
      geometry.push({ kind: 'polygon', points: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: p.x + a! * length / 2 * Math.cos(heading) + b! * width / 2 * Math.sin(heading), y: p.y, z: p.z + a! * length / 2 * Math.sin(heading) - b! * width / 2 * Math.cos(heading) })) });
    }
  }
  if(Array.isArray(value.obstacleIds))for(const id of value.obstacleIds)relate('obstacle',id);
  for (const key of ['roadId', 'roadA', 'roadB', 'fromRoadId', 'toRoadId', 'targetRoadId', 'junctionId', 'obstacleId', 'crossingId']) relate(key, value[key], key !== 'crossingId' || kind !== 'engineering');
  return { id: String(value.id), kind, label: String(value.name ?? value.id), geometry, relations, nativeFormat: 'citybuilder.v1', native: structuredClone(value), locked: !!value.locked,
    sourceTaskId: typeof value.sourceTaskId === 'string' ? value.sourceTaskId : undefined, originalObjectId: typeof value.originalObjectId === 'string' ? value.originalObjectId : undefined };
}
export async function builderSnapshot(project: CityProject): Promise<EngineeringSnapshot> {
  const objects = Object.entries(names).flatMap(([kind, key]) => ((project[key] ?? []) as unknown as Record<string, unknown>[]).map(value => builderProtocolObject(project, kind as EntityKind, value)));
  const gradeTransitionsByRoad = Object.fromEntries(project.roads.filter(r => r.gradeTransitions?.length).map(r => [r.id, buildGradeTransitionIntents(project, r)]));
  const baseHash = await hashValue({ id: project.id, bounds: project.bounds, objects, roadNames: project.roadNames, namingPaths: project.namingPaths, expresswayCorridors: project.expresswayCorridors, interchangePlans:project.interchangePlans, terrainBaseElevation:project.terrainBaseElevation,engineeringExclusions:project.engineeringExclusions?.length?project.engineeringExclusions:undefined, gradeTransitionsByRoad: Object.keys(gradeTransitionsByRoad).length ? gradeTransitionsByRoad : undefined });
  return resolveSnapshot('builder', { mapId: project.id, mapVersion: String(project.revision), baseMapVersion: String(project.revision), baseMapHash: baseHash, projectId: project.id }, objects,
    { ...ROAD_PRESETS, expresswayMainlineRules: { sidewalkWidth: 0, bikeWidth: 0, note: '所有快速路/高速公路主线不设置人行道及非机动车道；辅路作为独立道路不受此限制。' }, designPrinciples: effectiveDesignPrinciples(project), delegatedRegions: structuredClone(project.delegatedRegions ?? []), roadsideDefaults: {lighting:{enabled:true,side:'both',spacing:45},trees:{enabled:false,side:'both',spacing:12},greenBelt:{enabled:false,side:'both',width:2}}, roadsideByRoad:Object.fromEntries(project.roads.map(r=>[r.id,roadsideIntent(r)])), gradeTransitionsByRoad, roadNames: structuredClone(project.roadNames ?? {}), namingPaths: structuredClone(project.namingPaths ?? []), expresswayCorridors: structuredClone(project.expresswayCorridors ?? []), engineeringExclusions:structuredClone(project.engineeringExclusions??[]),terrainBaseElevation:project.terrainBaseElevation??0,interchangePlans:structuredClone(project.interchangePlans??[]), serviceJunctionGroups:structuredClone(project.serviceJunctionGroups??[]), nativeExamples: {
      road: { id: 'road:replace-with-stable-id', name: '示例道路', presetId: 'arterial', speedLimit: 60, controls: [{ x: 0, y: 0, z: 0, mode: 'corner', strength: .65 }, { x: 100, y: 0, z: 0, mode: 'corner', strength: .65 }], nameRanges: [], speedRanges: [], elevationKeys: [] },
      connection: { id: 'connection:stable-id', fromRoadId: 'road:a', fromEnd: 'end', toRoadId: 'road:b', toEnd: 'start', explicit: true },
      object: { id: 'object:stable-id', type: 'building', name: '建筑区域', geometry: { kind: 'point', points: [{ x: 0, y: 0, z: 0 }] }, region: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, note: '', status: 'draft', source: 'agent', locked: false, constraints: [], agentTaskIds: [], createdAt: '填写 ISO 日期', updatedAt: '填写 ISO 日期' },
    } }, ['City Builder 规划数据；不写入正式地图。', '路灯默认双侧，行道树和绿化带默认不配；精确逐路配置见 roadsideByRoad，设施由 Agent 实施，二维不生成或显示逐盏路灯。', 'nativeExamples 仅为写法模板，坐标与 ID 必须按任务边界设计。普通路口/标线由 Builder 派生，复杂几何由 Agent 决定。']);
}
export async function bindBuilderTask(project: CityProject, task: AgentTask): Promise<EngineeringBinding> {
  const snapshot = await builderSnapshot(project), boundary = task.scope?.region.boundary ?? rectangleRegion({ x: task.region.minX, y: 0, z: task.region.minZ }, { x: task.region.maxX, y: 0, z: task.region.maxZ }).boundary;
  const authorized = task.scope?.authorizedIds ?? task.targetIds, permissions = task.scope?.permission ?? 'replace-selection';
  const allowed = permissions === 'add-only' || permissions === 'connect-only' ? authorized.filter(id => snapshot.objects.find(o => o.id === id)?.kind !== 'road') : authorized;
  const constraints: DesignConstraint[] = snapshot.objects.flatMap(object => [
    ...constraintFromNative(object, (object.native.constraints ?? []) as Array<{ id: string; kind: string; targetId?: string; note: string }>),
    ...(object.locked ? [{ id: `lock:${object.id}`, kind: 'no-modify' as const, objectIds: [object.id], note: '用户已锁定。' }] : []),
  ]);
  const interchange=project.interchangePlans?.find(p=>p.id===task.interchangePlanId);
  if(interchange)for(const movement of interchange.movements){
    const from=interchange.ports.find(p=>p.id===movement.fromPortId),to=interchange.ports.find(p=>p.id===movement.toPortId);
    if(!from||!to)continue;
    constraints.push({id:`interchange:${movement.id}`,kind:movement.continuous?'note':movement.disabled?'no-connect':movement.status==='existing'?'must-preserve':movement.status==='reference'||movement.status==='preset'?'must-connect':'note',objectIds:[...new Set([from.roadId,to.roadId])],note:movement.disabled?'明确禁用，不允许 Agent 补回':movement.status==='existing'?'已有连接，不重复建设':movement.status==='undecided'?'完全自定义下未指定，不得补充': '实现指定的有向交通需求',data:{domain:'citybuilder.interchange',movement:structuredClone(movement),from:structuredClone(from),to:structuredClone(to),fromLabel:formatPortLabel(project,from),toLabel:formatPortLabel(project,to),fromBearing:compassBearingFromVector(from.tangent.x,from.tangent.z),toBearing:compassBearingFromVector(to.tangent.x,to.tangent.z),fromVector:from.tangent,toVector:to.tangent,hard:true}});
  }
  const ports = (task.scope?.ports ?? []).map(port => ({ ...structuredClone(port), roadClass: port.presetId, elevation: port.position.y, native: structuredClone(port) as unknown as Record<string, unknown> }));
  if(task.engineeringIntent)constraints.push({id:`preserve-obstacle:${task.engineeringIntent.obstacleId}`,kind:'must-preserve',objectIds:[task.engineeringIntent.obstacleId],note:'保留被跨越的河流/铁路对象，完善桥隧结构和纵向过渡；起终点由工程接口限定。'});
  for (const id of task.engineeringMergeIntent?.obstacleIds ?? []) constraints.push({id:`preserve-obstacle:${id}`,kind:'must-preserve',objectIds:[id],note:'桥隧合并评估必须保留被跨越的河流与铁路。'});
  for (const port of ports) constraints.push({ id: `connect:${port.id}`, kind: 'must-connect', objectIds: [port.roadId], note: `必须接入接口 ${port.id}`, data: { portId: port.id, position: port.position, ...((task.engineeringIntent || task.engineeringMergeIntent)?{allowSameRoad:true}:{}) } });
  const relevantRoadIds = new Set([...authorized, ...task.targetIds, ...ports.map(p => p.roadId)]);
  for (const road of project.roads) {
    if (!road.gradeTransitions?.length || (!relevantRoadIds.has(road.id) && relevantRoadIds.size > 0)) continue;
    for (const intent of buildGradeTransitionIntents(project, road)) {
      constraints.push({
        id: `grade-transition-hard:${intent.transitionId}`,
        kind: 'must-preserve',
        objectIds: [road.id, ...intent.hardConstraints.preservedJunctionIds],
        note: `道路「${road.name}」等级转换点（${(intent.t * 100).toFixed(1)}%，${intent.beforeSection.presetLabel} → ${intent.afterSection.presetLabel}）为硬约束：保持道路 ID、中心线连续及既有路口关系，转换点不自动生成路口。`,
        data: { domain: 'citybuilder.grade-transition', hard: true, transition: intent as unknown as Record<string, unknown> },
      });
      constraints.push({
        id: `grade-transition-soft:${intent.transitionId}`,
        kind: 'agent-discretion',
        objectIds: [road.id],
        note: `建议过渡工程范围约 ${intent.softTransitionRange.lengthMeters} m（${(intent.softTransitionRange.startT * 100).toFixed(1)}%–${(intent.softTransitionRange.endT * 100).toFixed(1)}%）为软约束，由 Agent 负责车道渐变、道路拓宽、中央隔离、出入口控制、高程/桥隧衔接、标线及限速标志。${intent.nearbyJunctions.length ? ` 附近既有路口：${intent.nearbyJunctions.map(j => j.junctionId).join('、')}，请重点处理快速路起始段交通组织。` : ''}${intent.note ? ` 用户备注：${intent.note}` : ''}`,
        data: { domain: 'citybuilder.grade-transition-range', soft: true, softTransitionRange: intent.softTransitionRange, nearbyJunctions: intent.nearbyJunctions, note: intent.note },
      });
    }
  }
  const operations: OperationKind[] = ['generate', ...(permissions === 'add-only' || permissions === 'connect-only' ? [] : ['update', 'delete', 'split', 'merge', 'replace'] as const), 'add', 'connect', 'disconnect', 'annotate', 'preserve'];
  return createTaskBinding({ taskId: task.id, taskType: task.scope?.purpose ?? task.type, sourceTool: 'builder', createdAt: task.createdAt, taskName: task.title, description: interchange ? interchangeInstructions(interchange, project) : task.note,
    scope: { boundary: exactPoints(boundary), region: task.region, targetObjectIds: [...task.targetIds], relatedObjectIds: snapshot.objects.filter(o => !task.targetIds.includes(o.id)).map(o => o.id), ports },
    permissions: { objectIds: allowed, operations: [...operations], allowNew: true }, constraints,
    operations: operations.map(kind => ({ id: `op:${task.id}:${kind}`, kind, targetIds: allowed, scope: { boundary: exactPoints(boundary) }, objectKinds: Object.keys(names).filter(k => k !== 'section') as EntityKind[], expectedResult: `${task.title}：${kind}，${task.note || '遵守任务几何、权限及连接约束。'}`, parameters: interchange ? {interchangePlan:structuredClone(interchange),presetDefinition:interchange.presetId?{id:interchange.presetId,...INTERCHANGE_PRESETS[interchange.presetId],defaultMovementIds:interchange.movements.filter(m=>!m.continuous).map(m=>m.id)}:undefined,hardConstraints:['boundary','endpointRoads','directions','disabledMovements','explicitBranchMerge','existingConnections'],softConstraints:['referenceShape','presetGeometry','estimatedElevation']} : task.engineeringIntent ? {engineeringIntent:structuredClone(task.engineeringIntent)} : task.engineeringMergeIntent ? {engineeringMergeIntent:structuredClone(task.engineeringMergeIntent)} : undefined })),
    references: [...(interchange||task.scope?.purpose==='interchange'?interchangeImageReferences():[]),{ id: 'project', kind: 'map', source: { tool: 'builder', path: `${project.id}.citybuilder.json`, description: '当前规划项目精确对象快照' } }, { id: 'preview', kind: 'svg', source: { tool: 'builder', taskId: task.id, description: '由结构化几何生成的参考预览' }, file: 'preview.svg' }] }, snapshot);
}
export async function stageBuilderResult(project: CityProject, binding: EngineeringBinding, result: EngineeringResult, selected: ReadonlySet<string>): Promise<CityProject> {
  const snapshot = await builderSnapshot(project), report = await validateResult(binding, snapshot, result, selected);
  if (!report.passed) throw new Error([...report.errors, ...report.conflicts.map(c => c.message)].join('\n'));
  const chosen = result.changes.filter(c => selected.has(c.id) && !binding.appliedChangeIds.includes(c.id));
  for (const change of chosen) if (change.kind === 'road' && change.action === 'update') {
    const original = project.roads.find(r => r.id === change.objectId), after = change.after?.native;
    const permitsNames = binding.task.operations.find(op=>op.id===change.operationId)?.parameters?.allowNameChange === true;
    const identity = (r: Record<string,unknown>) => ({ name:r.name,roadNameId:r.roadNameId,nameRanges:r.nameRanges });
    if(original && after && !permitsNames && canonical(identity(original as unknown as Record<string,unknown>)) !== canonical(identity(after))) throw new Error('Agent 修改道路必须保留名称和命名范围；请在任务操作 parameters.allowNameChange 中显式授权命名修改。');
  }
  const candidate = structuredClone(project), nativeChanges = chosen.map(change => ({ ...change, after: change.after ? structuredClone(change.after.native) : undefined }));
  const candidateRoads = candidate.roads;
  for (const change of nativeChanges.filter(c => c.kind === 'road')) if (change.action !== 'delete') { const index = candidateRoads.findIndex(r => r.id === change.objectId); if (index < 0) candidateRoads.push(change.after as unknown as RoadPath); else candidateRoads[index] = change.after as unknown as RoadPath; }
  for (const change of chosen) if (change.after) {
    const rebuilt = builderProtocolObject(candidate, change.kind, change.after.native);
    if (canonical(rebuilt.geometry) !== canonical(change.after.geometry) || canonical(rebuilt.relations) !== canonical(change.after.relations)) throw new Error(`原生几何或关联与协议几何不一致：${change.id}`);
  }
  const task = project.agentTasks.find(t => t.id === binding.task.taskId);
  if (!task) throw new Error('原始 Builder 任务不存在。');
  // Reuse the established atomic road/section/facility executor and its safety checks.
  const working = structuredClone(project);
  let nativeTask = working.agentTasks.find(t => t.id === task.id)!;
  if (!nativeTask.scope) {
    const boundary = binding.task.scope.boundary;
    const generated = createEngineeringTask(working, { id: `region:${task.id}`, kind: 'polygon', boundary }, 'connection', 'replace-selection', task.note, binding.task.permissions.objectIds);
    working.agentTasks = working.agentTasks.filter(t => t.id !== generated.id); nativeTask.scope = generated.scope;
  }
  nativeTask.planRevision = working.revision; nativeTask.appliedChangeIds = []; nativeTask.reviewRevision = undefined; nativeTask.reviewDigest = undefined;
  nativeTask.scope!.baseDigest = projectDesignDigest(working);
  nativeTask.scope!.authorizedIds = binding.task.permissions.objectIds;
  nativeTask.scope!.region.boundary = structuredClone(binding.task.scope.boundary);
  const mapping = (kind: EntityKind): DesignEntity => kind === 'object' ? 'cityObject' : kind as DesignEntity;
  const patch: DesignPatch = { id: result.resultId, taskId: task.id, baseRevision: working.revision, summary: result.summary, issues: result.unmetRequirements,
    changes: chosen.map(c => ({ id: c.id, entity: mapping(c.kind), action: c.action, objectId: c.objectId, note: c.note, value: c.after ? Object.assign(structuredClone(c.after.native), { sourceTaskId: task.id, originalObjectId: c.action === 'update' ? c.objectId : undefined }) as unknown as DesignEntityValue : undefined })) };
  // Completion is checked against all protocol changes; a partial receipt stays reviewable.
  applyEngineeringPatch(working, task.id, patch, new Set(chosen.map(c => c.id)), { partial: chosen.length < result.changes.filter(c => !binding.appliedChangeIds.includes(c.id)).length });
  working.engineeringWorkspace ??= emptyWorkspace();
  if (chosen.some(c=>c.kind==='road' && binding.task.operations.find(op=>op.id===c.operationId)?.parameters?.allowNameChange===true)) {
    ensureRoadNames(working);
    for(const c of chosen) if(c.kind==='road'&&c.after&&binding.task.operations.find(op=>op.id===c.operationId)?.parameters?.allowNameChange===true) {
      const road=working.roads.find(r=>r.id===c.objectId)!;
      working.roadNames![road.roadNameId!] = { ...working.roadNames![road.roadNameId!]!, primaryText:road.name };
      for(const range of road.nameRanges)if(range.nameId)working.roadNames![range.nameId]={...(working.roadNames![range.nameId]??{kind:'urban'}),primaryText:range.name};
    }
  }
  const nextBinding = structuredClone(binding); nextBinding.appliedChangeIds.push(...chosen.map(c => c.id)); nextBinding.reviewBase = (await builderSnapshot(working)).base;
  working.engineeringWorkspace.bindings = [...working.engineeringWorkspace.bindings.filter(b => b.task.taskId !== task.id), nextBinding];
  working.engineeringWorkspace.results = [...working.engineeringWorkspace.results.filter(r => r.resultId !== result.resultId), structuredClone(result)];
  working.engineeringWorkspace.receipts.push({ resultId: result.resultId, taskId: task.id, taskRevision: binding.task.taskRevision, at: new Date().toISOString(), before: snapshot.base, after: nextBinding.reviewBase, changes: structuredClone(chosen) });
  const intent=binding.task.operations.find(op=>op.parameters?.interchangePlan)?.parameters?.interchangePlan as import('./InterchangeTypes').InterchangePlan|undefined;
  if(intent){const final=chosen.length===result.changes.filter(c=>!binding.appliedChangeIds.includes(c.id)).length;
    for(const movement of intent.movements){const from=intent.ports.find(p=>p.id===movement.fromPortId),to=intent.ports.find(p=>p.id===movement.toPortId);if(!from||!to)continue;
      const connected=hasMovementConnection(working,from,to,intent.region);
      if((movement.disabled||intent.completion==='custom'&&movement.status==='undecided')&&connected&&!hasMovementConnection(project,from,to,intent.region))throw new Error(`Agent 结果补回了禁用方向：${movement.id}`);
      if(final&&['existing','reference','preset'].includes(movement.status)&&!connected)throw new Error(`Agent 结果遗漏了所需有向连接：${movement.id}`);
    }
  }
  return working;
}
export function builderResultDiff(binding: EngineeringBinding, result: EngineeringResult): EngineeringObject[] { return applyObjectChanges(binding.context.objects, result.changes as EngineeringChange[], binding.task.taskId); }

export function adoptBuilderBinding(project: CityProject, binding: EngineeringBinding): void {
  if (project.agentTasks.some(t => t.id === binding.task.taskId)) return;
  const task = binding.task;
  const native = createEngineeringTask(project, { id: `region:${task.taskId}`, kind: 'polygon', boundary: task.scope.boundary }, 'connection', task.permissions.objectIds.length ? 'modify-local' : 'add-only', task.description, task.permissions.objectIds, []);
  native.id = task.taskId; native.title = task.taskName; native.createdAt = task.createdAt;
  native.scope!.ports = task.scope.ports.map(port => structuredClone(port.native) as unknown as NonNullable<AgentTask['scope']>['ports'][number]);
}
