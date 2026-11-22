import { buildBuilderTaskPackage } from './InterchangeReferences';
import { bindBuilderTask } from './EngineeringProtocolAdapter';
import { objectBounds, objectCenter, objectPolyline, railwayTracks, riverPolygon } from './CityObjects';
import { engineeringTaskFiles } from './EngineeringTasks';
import { buildGradeTransitionIntents } from './RoadGradeTransitions';
import type {
  AgentPatchChange, AgentResult, AgentTask, AgentTaskType, CityObject, CityProject, Point, RoadPath,
} from './types';

const uid = (prefix: string) => `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`;
const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface TaskBounds { minX: number; maxX: number; minZ: number; maxZ: number }

export function taskBounds(project: CityProject, targetIds: string[], targetKinds: AgentTask['targetKinds']): TaskBounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const add = (bounds: TaskBounds) => {
    minX = Math.min(minX, bounds.minX); maxX = Math.max(maxX, bounds.maxX);
    minZ = Math.min(minZ, bounds.minZ); maxZ = Math.max(maxZ, bounds.maxZ);
  };
  if (targetKinds.includes('city')) add(project.bounds);
  for (const id of targetIds) {
    const object = project.cityObjects.find(item => item.id === id);
    if (object) { add(object.region); continue; }
    const road = project.roads.find(item => item.id === id);
    if (road) { add(controlsBounds(road)); continue; }
    const junction = project.junctions.find(item => item.id === id);
    if (junction) add({ minX: junction.point.x - junction.radius, maxX: junction.point.x + junction.radius, minZ: junction.point.z - junction.radius, maxZ: junction.point.z + junction.radius });
  }
  if (!Number.isFinite(minX)) return { ...project.bounds };
  return { minX, maxX, minZ, maxZ };
}

function controlsBounds(road: RoadPath): TaskBounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of road.controls) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
  }
  return { minX, maxX, minZ, maxZ };
}

export function createAgentTask(project: CityProject, type: AgentTaskType, targetIds: string[], targetKinds: AgentTask['targetKinds'], note = '', includeContext = true): AgentTask {
  const now = new Date().toISOString();
  const bounds = taskBounds(project, targetIds, targetKinds);
  const task: AgentTask = {
    id: uid('task'), title: defaultTaskTitle(project, type, targetIds), type, targetIds, targetKinds, region: bounds,
    status: 'draft', createdAt: now, updatedAt: now, planRevision: project.revision, note, includeContext,
  };
  project.agentTasks.push(task);
  for (const id of targetIds) {
    const object = project.cityObjects.find(item => item.id === id);
    if (object) {
      object.agentTaskIds = [...new Set([...(object.agentTaskIds ?? []), task.id])];
      if (object.status !== 'agent-result') object.status = 'agent-pending';
    }
  }
  return task;
}

function defaultTaskTitle(project: CityProject, type: AgentTaskType, targetIds: string[]): string {
  if (type === 'city') return '整个城市设计任务';
  const names = targetIds.map(id => project.cityObjects.find(item => item.id === id)?.name ?? project.roads.find(item => item.id === id)?.name ?? project.junctions.find(item => item.id === id)?.id ?? id);
  return `${agentTaskTypeLabel(type)}任务：${names.slice(0, 3).join(' / ') || '未命名区域'}`;
}

function agentTaskTypeLabel(type: AgentTaskType): string {
  return type === 'terrain' ? '地形' : type === 'river' ? '河流' : type === 'lake' ? '湖泊' : type === 'railway' ? '铁路'
    : type === 'building' ? '建筑' : type === 'landmark' ? '地标' : type === 'public-space' ? '公共空间'
      : type === 'road-corridor' ? '道路周边' : type === 'junction' ? '路口' : type === 'city' ? '整个城市' : '自定义';
}

function expand(bounds: TaskBounds, margin: number): TaskBounds {
  return { minX: bounds.minX - margin, maxX: bounds.maxX + margin, minZ: bounds.minZ - margin, maxZ: bounds.maxZ + margin };
}
function intersects(a: TaskBounds, b: TaskBounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}
function roadBounds(road: RoadPath): TaskBounds { return controlsBounds(road); }

function targetObjects(project: CityProject, task: AgentTask): CityObject[] {
  return task.targetIds.map(id => project.cityObjects.find(item => item.id === id)).filter((item): item is CityObject => !!item);
}
function contextObjects(project: CityProject, task: AgentTask): CityObject[] {
  const region = expand(task.region, Math.max(60, Math.min(240, (task.region.maxX - task.region.minX) * 0.4)));
  return project.cityObjects.filter(object => !task.targetIds.includes(object.id) && intersects(region, object.region));
}

function taskInstructions(project: CityProject, task: AgentTask, targets: CityObject[]): string {
  const locked = [
    ...project.roads.filter(road => road.locked && intersects(task.region, roadBounds(road))).map(road => `道路「${road.name}」`),
    ...project.junctions.filter(junction => junction.locked && intersects(task.region, { minX: junction.point.x - junction.radius, maxX: junction.point.x + junction.radius, minZ: junction.point.z - junction.radius, maxZ: junction.point.z + junction.radius })).map(junction => `路口 ${junction.id}`),
    ...project.cityObjects.filter(object => object.locked && intersects(task.region, object.region)).map(object => `城市对象「${object.name}」`),
  ];
  const constraints = [
    ...project.roads.flatMap(road => (road.constraints ?? []).map(constraint => `${road.name}：${constraint.note}`)),
    ...project.cityObjects.flatMap(object => object.constraints.map(constraint => `${object.name}：${constraint.note}`)),
  ];
  const issues = targets.flatMap(object => object.note ? [`${object.name}：${object.note}`] : []);
  return `# Agent 任务说明\n\n## 任务\n${task.title}\n\n## 用户设计意图\n${task.note || '按目标对象的几何、类型和备注完成设计。'}\n\n## 必须遵守\n${locked.length ? locked.map(item => `- 锁定：${item}`).join('\n') : '- 当前任务范围内无额外锁定对象。'}\n${constraints.length ? constraints.map(item => `- ${item}`).join('\n') : '- 遵守 CityPlan 中记录的空间约束。'}\n\n## 可自主判断\n- 建筑体量、轮廓、材质、模型细节。\n- 山体具体高度图、坡度和山谷形态。\n- 河床、河岸坡度和水文细节。\n- 桥隧结构断面、桥墩和护栏细节。\n\n## 待解决问题\n${issues.length ? issues.map(item => `- ${item}`).join('\n') : '- 无额外问题，按结构化 JSON 执行。'}\n\n## 交付\n返回 JSON 修改补丁，不得直接覆盖 CityPlan。每个修改必须关联对象 ID，并经过工具校验和用户审查。\n`;
}

function previewSvg(project: CityProject, task: AgentTask): string {
  const region = expand(task.region, 20);
  const width = 800, height = 560, pad = 30;
  const scale = Math.min((width - pad * 2) / Math.max(20, region.maxX - region.minX), (height - pad * 2) / Math.max(20, region.maxZ - region.minZ));
  const sx = (x: number) => pad + (x - region.minX) * scale;
  const sy = (z: number) => pad + (z - region.minZ) * scale;
  const poly = (points: Point[], fill: string, stroke: string, opacity = 1) => points.length < 2 ? '' : `<polygon points="${points.map(point => `${sx(point.x).toFixed(1)},${sy(point.z).toFixed(1)}`).join(' ')}" fill="${fill}" fill-opacity="${opacity}" stroke="${stroke}" stroke-width="1.2"/>`;
  const line = (points: Point[], color: string, width2: number, dash = '') => points.length < 2 ? '' : `<polyline points="${points.map(point => `${sx(point.x).toFixed(1)},${sy(point.z).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="${width2}" ${dash ? `stroke-dasharray="${dash}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`;
  const objects = project.cityObjects.map(object => {
    if (object.type === 'river') return poly(riverPolygon(object), '#3b82f6', '#7dd3fc', 0.3) + line(objectPolyline(object), '#7dd3fc', 1.2);
    if (object.type === 'lake') return poly(object.geometry.points, '#2563eb', '#7dd3fc', 0.32);
    if (object.type === 'railway') return railwayTracks(object).map(track=>line(track, '#cbd5e1', 2, '6 4')).join('');
    if (object.geometry.kind === 'polygon') return poly(object.geometry.points, object.type === 'terrain' ? '#4d7c0f' : object.type === 'public' ? '#16a34a' : '#a16207', '#d9f99d', 0.22);
    const center = objectCenter(object);
    return `<circle cx="${sx(center.x).toFixed(1)}" cy="${sy(center.z).toFixed(1)}" r="${object.type === 'landmark' ? 6 : 4}" fill="#fbbf24" stroke="#111827"/>`;
  }).join('');
  const roads = project.roads.filter(road => intersects(expand(task.region, 40), roadBounds(road))).map(road => line(road.controls, '#e5e7eb', Math.max(1.5, (project.roads.length > 20 ? 2 : 4)), '')).join('');
  const junctions = project.junctions.filter(junction => intersects(task.region, { minX: junction.point.x - junction.radius, maxX: junction.point.x + junction.radius, minZ: junction.point.z - junction.radius, maxZ: junction.point.z + junction.radius })).map(junction => `<circle cx="${sx(junction.point.x).toFixed(1)}" cy="${sy(junction.point.z).toFixed(1)}" r="${Math.max(4, junction.radius * scale)}" fill="#1f2937" fill-opacity="0.7" stroke="#5eead4"/>`).join('');
  const interchange=project.interchangePlans?.find(p=>p.id===task.interchangePlanId);
  const references=(interchange?.edges??[]).map(edge=>line(edge.points,'#65efc1',1.7,'6 4')).join('');
  const labels = project.cityObjects.filter(object => intersects(task.region, object.region)).map(object => { const center = objectCenter(object); return `<text x="${(sx(center.x) + 7).toFixed(1)}" y="${(sy(center.z) - 5).toFixed(1)}" fill="#e5e7eb" font-size="11" font-family="sans-serif">${esc(object.name)}</text>`; }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#0b1218"/><rect x="${pad}" y="${pad}" width="${width - pad * 2}" height="${height - pad * 2}" fill="none" stroke="#26404f"/>${roads}${objects}${junctions}${references}${labels}<text x="${pad}" y="20" fill="#8ba0b1" font-size="11" font-family="sans-serif">Agent Task Preview · ${esc(task.title)}</text></svg>`;
}

export async function buildTaskFiles(project: CityProject, task: AgentTask): Promise<Record<string, string>> {
  const targets = targetObjects(project, task);
  const nearbyObjects = contextObjects(project, task);
  const region = expand(task.region, 80);
  const nearbyRoads = project.roads.filter(road => intersects(region, roadBounds(road)));
  const nearbyJunctions = project.junctions.filter(junction => intersects(region, { minX: junction.point.x - junction.radius, maxX: junction.point.x + junction.radius, minZ: junction.point.z - junction.radius, maxZ: junction.point.z + junction.radius }));
  const nearbyWorks = project.engineering.filter(work => {
    const road = project.roads.find(item => item.id === work.roadId);
    return road ? intersects(region, roadBounds(road)) : false;
  });
  const taskJson = {
    taskId: task.id, title: task.title, type: task.type, planRevision: task.planRevision,
    cityPlan: { id: project.id, name: project.name, revision: project.revision, updatedAt: project.updatedAt },
    targets: {
      cityObjects: targets,
      roads: project.roads.filter(road => task.targetIds.includes(road.id)),
      junctions: project.junctions.filter(junction => task.targetIds.includes(junction.id)),
    },
    targetRange: task.region,
    geometry: targets.map(object => ({ id: object.id, type: object.type, geometry: object.geometry, width: object.width, widthProfile: object.widthProfile })),
    relations: {
      roads: nearbyRoads.map(road => ({ id: road.id, name: road.name, locked: !!road.locked, constraints: road.constraints ?? [], sectionSpecs: road.sectionSpecs ?? [], gradeTransitions: road.gradeTransitions ?? [] })),
      roadGradeTransitions: nearbyRoads.flatMap(road => buildGradeTransitionIntents(project, road)),
      junctions: nearbyJunctions,
      elevation: project.crossings.filter(crossing => nearbyRoads.some(road => road.id === crossing.roadA || road.id === crossing.roadB)),
      waterCrossings: project.waterCrossings.filter(crossing => intersects(region, { minX: crossing.point.x - 20, maxX: crossing.point.x + 20, minZ: crossing.point.z - 20, maxZ: crossing.point.z + 20 })),
    },
    notes: targets.map(object => ({ id: object.id, note: object.note })).concat([{ id: task.id, note: task.note }]),
    locked: [
      ...project.roads.filter(road => road.locked).map(road => ({ kind: 'road', id: road.id, name: road.name })),
      ...project.junctions.filter(junction => junction.locked).map(junction => ({ kind: 'junction', id: junction.id })),
      ...project.cityObjects.filter(object => object.locked).map(object => ({ kind: 'cityObject', id: object.id, name: object.name })),
    ],
    constraints: [
      ...project.roads.flatMap(road => (road.constraints ?? []).map(constraint => ({ ownerId: road.id, ...constraint }))),
      ...project.cityObjects.flatMap(object => object.constraints.map(constraint => ({ ownerId: object.id, ...constraint }))),
    ],
    dependencies: task.targetIds,
  };
  const contextJson = {
    taskId: task.id, planRevision: task.planRevision,
    region,
    roads: nearbyRoads,
    roadSections: (project.roadSections ?? []).filter(s => nearbyRoads.some(r => r.id === s.roadId)),
    roadGradeTransitions: nearbyRoads.flatMap(road => buildGradeTransitionIntents(project, road)),
    junctions: nearbyJunctions,
    cityObjects: nearbyObjects,
    engineering: nearbyWorks,
    waterCrossings: taskJson.relations.waterCrossings,
    locked: taskJson.locked,
    constraints: taskJson.constraints,
  };
  const svg = previewSvg(project, task);
  const instructions = taskInstructions(project, task, targets);
  const files: Record<string, string> = {
    'task.json': JSON.stringify(taskJson, null, 2),
    'context.json': JSON.stringify(contextJson, null, 2),
    'preview.svg': svg,
    'instructions.md': instructions,
    'result.example.json': JSON.stringify({
      taskId: task.id, planRevision: task.planRevision, summary: '设计说明', resources: [],
      issues: [], validation: { passed: true, errors: [], warnings: [] },
      changes: [{ id: 'change:example', action: 'update', objectId: task.targetIds[0] ?? 'new-object', note: '修改说明', geometry: { kind: 'polygon', points: [{ x: 0, y: 0, z: 0 }] } }],
    }, null, 2),
  };
  if (task.scope) {
    const engineering = engineeringTaskFiles(project, task); Object.assign(files, engineering);
    files['instructions.md'] = engineering['engineering-instructions.md']!;
    files['result.example.json'] = engineering['design-patch.example.json']!;
  }
  files['builder-task.legacy.json'] = files['task.json']!;
  files['builder-context.legacy.json'] = files['context.json']!;
  files['builder-instructions.legacy.md'] = files['instructions.md']!;
  const binding = await bindBuilderTask(project, task);
  return (await buildBuilderTaskPackage(binding, files)).files;
}

export function validateAgentResult(project: CityProject, task: AgentTask, result: AgentResult): { passed: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (result.taskId !== task.id) errors.push('结果中的 taskId 不匹配。');
  if (result.planRevision !== project.revision) errors.push(`CityPlan 版本已过期：任务基于 revision ${result.planRevision}，当前为 ${project.revision}。请重新生成任务包。`);
  const seen = new Set<string>();
  for (const change of result.changes) {
    if (seen.has(change.id)) errors.push(`修改项 ID 重复：${change.id}`);
    seen.add(change.id);
    if (!change.objectId) errors.push('修改项缺少 objectId。');
    if (change.action === 'add' && !change.object) errors.push(`新增对象 ${change.objectId} 缺少完整对象定义。`);
    const existing = project.cityObjects.find(object => object.id === change.objectId);
    if (change.action === 'add' && existing) errors.push(`新增对象 ID 冲突：${change.objectId}`);
    if ((change.action === 'update' || change.action === 'delete') && !existing) errors.push(`修改/删除目标不存在：${change.objectId}`);
    const object = change.object;
    const geometry = object?.geometry ?? change.geometry;
    if (change.action !== 'delete') {
      if (!geometry || !geometry.points.length) errors.push(`对象 ${change.objectId} 缺少几何。`);
      else {
        if (geometry.points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.z))) errors.push(`对象 ${change.objectId} 包含非法坐标。`);
        const bounds = boundsOfPoints(geometry.points);
        const allowed = expand(task.region, 40);
        if (!intersects(bounds, allowed)) errors.push(`对象 ${change.objectId} 超出任务授权范围。`);
      }
    }
    if (existing?.locked && change.action !== 'add') errors.push(`对象 ${change.objectId} 已锁定，禁止 Agent 修改。`);
    if (object?.locked && change.action === 'add') warnings.push(`Agent 新增对象 ${change.objectId} 自带锁定标记，接受后将取消锁定。`);
  }
  for (const change of result.changes) {
    const geometry = change.object?.geometry ?? change.geometry;
    if (!geometry) continue;
    const bounds = boundsOfPoints(geometry.points);
    const buildingLike = change.object?.type === 'building' || change.object?.type === 'landmark';
    for (const object of project.cityObjects) {
      if (!object.locked || object.constraints.every(constraint => constraint.kind !== 'no-intrusion')) continue;
      if (intersects(bounds, object.region)) errors.push(`修改 ${change.objectId} 侵入锁定对象「${object.name}」的禁止侵入范围。`);
    }
    if (buildingLike) {
      for (const road of project.roads) {
        if (!road.locked) continue;
        if (intersects(bounds, roadBounds(road))) errors.push(`建筑修改 ${change.objectId} 侵入锁定道路「${road.name}」。`);
      }
    }
  }
  if (result.resources.some(resource => typeof resource !== 'string' || !resource.trim())) warnings.push('存在空资源引用。');
  if (task.planRevision !== project.revision) warnings.push('任务包版本与当前 CityPlan 不一致。');
  return { passed: errors.length === 0, errors, warnings };
}

function boundsOfPoints(points: Point[]): TaskBounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of points) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z); }
  return { minX, maxX, minZ, maxZ };
}

export function applyAgentResult(project: CityProject, task: AgentTask, result: AgentResult, acceptedIds: Set<string>): Set<string> {
  const affectedRivers = new Set<string>();
  for (const change of result.changes) {
    if (!acceptedIds.has(change.id)) continue;
    if (change.action === 'add' && change.object) {
      const object = structuredClone(change.object);
      object.id = change.objectId;
      object.source = 'agent'; object.status = 'agent-result'; object.locked = false;
      object.agentTaskIds = [...new Set([...(object.agentTaskIds ?? []), task.id])];
      object.region = objectBounds(object);
      project.cityObjects.push(object);
      if (object.type === 'river') affectedRivers.add(object.id);
    } else if (change.action === 'update') {
      const index = project.cityObjects.findIndex(object => object.id === change.objectId);
      if (index < 0) continue;
      const existing = project.cityObjects[index]!;
      const merged = { ...existing, ...structuredClone(change.object ?? {}), id: existing.id, geometry: change.object?.geometry ?? change.geometry ?? existing.geometry };
      merged.source = 'agent'; merged.status = 'agent-result';
      merged.agentTaskIds = [...new Set([...(existing.agentTaskIds ?? []), task.id])];
      merged.region = objectBounds(merged);
      project.cityObjects[index] = merged;
      if (merged.type === 'river') affectedRivers.add(merged.id);
    } else if (change.action === 'delete') {
      const object = project.cityObjects.find(item => item.id === change.objectId);
      if (object?.type === 'river') affectedRivers.add(object.id);
      project.cityObjects = project.cityObjects.filter(item => item.id !== change.objectId);
    }
  }
  task.status = 'accepted'; task.updatedAt = new Date().toISOString();
  project.agentResults = project.agentResults.filter(item => item.id !== result.id);
  project.agentResults.push(result);
  return affectedRivers;
}

export function changeSummary(change: AgentPatchChange): string {
  const type = change.object?.type ?? '对象';
  if (change.action === 'add') return `新增${type}「${change.object?.name ?? change.objectId}」`;
  if (change.action === 'delete') return `删除「${change.object?.name ?? change.objectId}」`;
  return `修改${type}「${change.object?.name ?? change.objectId}」`;
}

export function taskTypeLabel(type: AgentTaskType): string {
  return agentTaskTypeLabel(type);
}

export function taskStatusLabel(status: AgentTask['status']): string {
  return status === 'draft' ? '待导出' : status === 'exported' ? '已导出' : status === 'result-imported' ? '已导入结果' : status === 'review' ? '待审查' : status === 'accepted' ? '已接受' : '已拒绝';
}

export { makeZip } from '../cityengineering/Archive';
