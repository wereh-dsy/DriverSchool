import { isBinaryPackageFile, packageFileBytes } from './PackageFiles';
import { RESULT_PROTOCOL, TASK_PROTOCOL, type DesignConstraint, type EngineeringBinding, type EngineeringChange, type EngineeringContext, type EngineeringGeometry, type EngineeringObject, type EngineeringPackage, type EngineeringReport, type EngineeringResult, type EngineeringSnapshot, type EngineeringTask, type MapIdentity, type OperationKind, type PackageManifest, type XYZ } from './types';

export const OPERATION_KINDS: OperationKind[] = ['add', 'update', 'delete', 'split', 'merge', 'connect', 'disconnect', 'replace', 'generate', 'preserve', 'annotate'];
export function canonical(value: unknown): string {
  const visit = (item: unknown): unknown => {
    if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('协议数据包含非有限数值。');
    if (Array.isArray(item)) return item.map(v => v === undefined ? null : visit(v));
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, visit(v)]));
    return item;
  };
  return JSON.stringify(visit(value));
}
export async function sha256(text: string | Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('此环境没有 SHA-256 支持，不能生成可信工程包。');
  const input=typeof text==='string'?new TextEncoder().encode(text):Uint8Array.from(text);
  const bytes = await crypto.subtle.digest('SHA-256', input.buffer as ArrayBuffer);
  return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');
}
export const hashValue = (value: unknown) => sha256(canonical(value));
export const exactPoints = (points: readonly { x: number; y?: number; z: number }[]): XYZ[] => points.map(p => {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y ?? 0) || !Number.isFinite(p.z)) throw new Error('无效 XYZ 几何。');
  return { x: p.x, y: p.y ?? 0, z: p.z };
});
export async function resolveSnapshot(sourceTool: EngineeringSnapshot['sourceTool'], identity: Omit<MapIdentity, 'coordinateSystem' | 'coordinateUnits' | 'designHash'>, objects: EngineeringObject[], presets: Record<string, unknown> = {}, notes: string[] = []): Promise<EngineeringSnapshot> {
  const designHash = await hashValue([...objects].sort((a, b) => a.id < b.id ? -1 : 1));
  return { schemaVersion: 1, sourceTool, base: { ...identity, coordinateSystem: 'right-handed:+X-right,+Y-up,-Z-forward', coordinateUnits: 'metres', designHash }, objects, presets, notes };
}
export function geometryErrors(geometry: EngineeringGeometry): string[] {
  if (!geometry || !['point', 'polyline', 'curve', 'polygon', 'centerline', 'section', 'boundary', 'elevation'].includes(geometry.kind) || !Array.isArray(geometry.points)) return ['几何类型或点数组无效。'];
  try { exactPoints(geometry.points); if (geometry.controls) exactPoints(geometry.controls); } catch { return ['几何坐标必须是有限 XYZ 米制坐标。']; }
  if (geometry.controls?.some(c => !['corner', 'smooth'].includes(c.mode) || !Number.isFinite(c.strength))) return ['曲线控制点模式或强度无效。'];
  if (!geometry.points.length || geometry.kind === 'polygon' && geometry.points.length < 3 || ['curve', 'polyline', 'centerline', 'boundary', 'section'].includes(geometry.kind) && geometry.points.length < 2) return ['几何点数量不足。'];
  if (geometry.elevation?.some(k => !Number.isFinite(k.t + k.y) || k.t < 0 || k.t > 1)) return ['高程曲线无效。'];
  return [];
}
export function objectErrors(object: EngineeringObject): string[] {
  if (!object || typeof object.id !== 'string' || !object.id || !Array.isArray(object.geometry) || !Array.isArray(object.relations) || !object.native || object.native.id !== object.id) return ['实体必须有稳定 ID、完整原生数据、几何与关联数组。'];
  if (!['citybuilder.v1', 'citymap.v1'].includes(object.nativeFormat) || !['road', 'section', 'junction', 'connection', 'port', 'crossing', 'engineering', 'marking', 'signal', 'streetlight', 'sign', 'object', 'annotation', 'roadName'].includes(object.kind)) return ['原生格式或实体类型无效。'];
  if (object.relations.some(r => !r || !r.objectId || typeof r.required !== 'boolean')) return ['对象关联无效。'];
  return object.geometry.flatMap(geometryErrors);
}
export function pointInside(point: XYZ, boundary: readonly XYZ[]): boolean {
  let inside = false;
  for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i++) {
    const a = boundary[j]!, b = boundary[i]!, dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / Math.max(1e-20, dx * dx + dz * dz)));
    if (Math.hypot(point.x - a.x - t * dx, point.z - a.z - t * dz) < 1e-7) return true;
    if ((a.z > point.z) !== (b.z > point.z) && point.x < (b.x - a.x) * (point.z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
function segmentCut(a: XYZ, b: XYZ, c: XYZ, d: XYZ): number | undefined {
  const dx = b.x - a.x, dz = b.z - a.z, sx = d.x - c.x, sz = d.z - c.z, denominator = dx * sz - dz * sx;
  if (Math.abs(denominator) < 1e-12) return undefined;
  const x = c.x - a.x, z = c.z - a.z, t = (x * sz - z * sx) / denominator, u = (x * dz - z * dx) / denominator;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : undefined;
}
const mix = (a: XYZ, b: XYZ, t: number): XYZ => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
function geometryHasPoint(g: EngineeringGeometry, p: XYZ): boolean {
  return g.points.some((b,i)=>{const a=g.points[Math.max(0,i-1)]!,dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy+(p.z-a.z)*dz)/Math.max(1e-12,dx*dx+dy*dy+dz*dz))),q=mix(a,b,t);return Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)<.25;});
}
export function geometryWithin(geometry: EngineeringGeometry, boundary: XYZ[], ports: EngineeringTask['scope']['ports'] = []): boolean {
  const inside = (p: XYZ) => pointInside(p, boundary) || ports.some(port => Math.hypot(p.x - port.position.x, p.z - port.position.z) <= port.adjustmentRadius + 1e-7);
  const points = geometry.kind === 'polygon' ? [...geometry.points, geometry.points[0]!] : geometry.points;
  if (!points.every(inside) || geometry.controls?.some(p => !inside(p))) return false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, cuts = [0, 1];
    boundary.forEach((c, j) => { const t = segmentCut(a, b, c, boundary[(j + 1) % boundary.length]!); if (t !== undefined) cuts.push(t); });
    for (const port of ports) {
      const dx = b.x - a.x, dz = b.z - a.z, x = a.x - port.position.x, z = a.z - port.position.z;
      const aa = dx * dx + dz * dz, bb = 2 * (x * dx + z * dz), cc = x * x + z * z - port.adjustmentRadius ** 2, dd = bb * bb - 4 * aa * cc;
      if (aa > 1e-12 && dd >= 0) for (const t of [(-bb - Math.sqrt(dd)) / (2 * aa), (-bb + Math.sqrt(dd)) / (2 * aa)]) if (t > 0 && t < 1) cuts.push(t);
    }
    cuts.sort((x, y) => x - y);
    for (let j = 1; j < cuts.length; j++) if (!inside(mix(a, b, (cuts[j - 1]! + cuts[j]!) / 2))) return false;
  }
  return true;
}
export function geometryIntersects(geometry: EngineeringGeometry, boundary: XYZ[]): boolean {
  const points = geometry.kind === 'polygon' ? [...geometry.points, geometry.points[0]!] : geometry.points;
  if (points.some(p => pointInside(p, boundary))) return true;
  if (geometry.kind === 'polygon' && boundary.some(p => pointInside(p, geometry.points))) return true;
  for (let i = 1; i < points.length; i++) if (boundary.some((p, j) => segmentCut(points[i - 1]!, points[i]!, p, boundary[(j + 1) % boundary.length]!) !== undefined)) return true;
  return false;
}
export function objectsTouching(objects: EngineeringObject[], boundary: XYZ[]): string[] { return objects.filter(o => o.geometry.some(g => geometryIntersects(g, boundary))).map(o => o.id); }

function localRoadUpdate(before: EngineeringObject, after: EngineeringObject, boundary: XYZ[], ports: EngineeringTask['scope']['ports']): boolean {
  if (before.kind !== 'road' || after.kind !== 'road' || before.geometry.length !== after.geometry.length) return false;
  const metadata = (o: EngineeringObject) => Object.fromEntries(Object.entries(o.native).filter(([key]) => !['centerline', 'controls', 'elevationKeys', 'sectionSpecs', 'sourceTaskId', 'originalObjectId', 'source', 'status', 'agentTaskIds'].includes(key)));
  if (canonical(metadata(before)) !== canonical(metadata(after))) return false;
  const inside = (p: XYZ) => geometryWithin({ kind: 'point', points: [p] }, boundary, ports);
  const onPath = (p: XYZ, points: XYZ[]) => points.some((b, i) => {
    const a = points[Math.max(0, i - 1)]!, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / Math.max(1e-20, dx * dx + dz * dz)));
    const q = mix(a, b, t); return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= 1e-5;
  });
  const unchangedOutside = (a: XYZ[], b: XYZ[]) => {
    for (let i = 0; i < a.length; i++) {
      if (!inside(a[i]!) && !onPath(a[i]!, b)) return false;
      if (!i) continue;
      const p = a[i - 1]!, q = a[i]!, cuts = [0, 1, ...boundary.flatMap((r, j) => { const t = segmentCut(p, q, r, boundary[(j + 1) % boundary.length]!); return t === undefined ? [] : [t]; })].sort((x, y) => x - y);
      for (let j = 1; j < cuts.length; j++) { const middle = mix(p, q, (cuts[j - 1]! + cuts[j]!) / 2); if (!inside(middle) && !onPath(middle, b)) return false; }
    }
    return true;
  };
  return before.geometry.every((g, i) => { const next = after.geometry[i]!; return g.kind === next.kind && unchangedOutside(g.points, next.points) && unchangedOutside(next.points, g.points); });
}
export function taskShapeErrors(task: EngineeringTask): string[] {
  if (!task || task.protocol !== TASK_PROTOCOL || task.schemaVersion !== 1 || !task.taskId || !Number.isInteger(task.taskRevision) || task.taskRevision < 1 || !['builder', 'studio'].includes(task.sourceTool)) return ['任务协议或版本无效。'];
  const errors: string[] = [];
  if (!task.taskName || typeof task.description !== 'string' || !task.createdAt || !task.taskType) errors.push('任务基本信息不完整。');
  if (!task.base || !/^[a-f0-9]{64}$/.test(task.base.baseMapHash) || !/^[a-f0-9]{64}$/.test(task.base.designHash) || !task.base.mapId || !task.base.mapVersion || !task.base.baseMapVersion || !task.base.projectId || task.base.coordinateUnits !== 'metres' || task.base.coordinateSystem !== 'right-handed:+X-right,+Y-up,-Z-forward') errors.push('底图身份、版本、SHA-256 或坐标约定不完整。');
  if (!task.scope || !Array.isArray(task.scope.boundary) || task.scope.boundary.length < 3) return [...errors, '任务必须有精确空间边界。'];
  try { exactPoints(task.scope.boundary); } catch { errors.push('任务边界无效。'); }
  if (!Array.isArray(task.operations) || !task.operations.length || !Array.isArray(task.constraints) || !Array.isArray(task.references) || !task.permissions || !task.baseline) return [...errors, '任务缺少操作、约束、参考资料或授权。'];
  const ids = new Set<string>();
  for (const op of task.operations) {
    if (!op?.id || ids.has(op.id) || !OPERATION_KINDS.includes(op.kind) || !op.expectedResult || !Array.isArray(op.targetIds) || !Array.isArray(op.objectKinds) || !op.scope?.boundary?.length) errors.push('操作必须有唯一 ID、目标、范围和预期结果。');
    ids.add(op?.id);
    if (op?.scope?.boundary && !geometryWithin({ kind: 'polygon', points: op.scope.boundary }, task.scope.boundary, task.scope.ports)) errors.push(`操作超出任务范围：${op.id}`);
  }
  for (const reference of task.references) {
    if (!reference.source?.description || !reference.source.tool && !reference.source.path && !reference.source.objectId && !reference.source.taskId) errors.push(`参考资料缺少来源：${reference.id}`);
    if (reference.embedded && (!['image/png', 'image/jpeg', 'image/webp'].includes(reference.embedded.mimeType) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(reference.embedded.base64) || !reference.embedded.base64)) errors.push(`参考图片编码无效：${reference.id}`);
  }
  const constraintIds = new Set<string>();
  for (const c of task.constraints) {
    if (!c.id || constraintIds.has(c.id) || !['must-preserve', 'no-modify', 'no-intrusion', 'allow-modify', 'avoid', 'must-connect', 'no-connect', 'elevation', 'note', 'agent-discretion'].includes(c.kind) || !Array.isArray(c.objectIds) || typeof c.note !== 'string') errors.push('设计约束类型、ID 或关联无效。');
    constraintIds.add(c.id);
    if (c.boundary) errors.push(...geometryErrors({ kind: 'polygon', points: c.boundary }));
    if (['must-connect', 'no-connect'].includes(c.kind) && c.objectIds.length < 2 && !c.data?.portId) errors.push(`连接约束必须指定两个对象或明确的工程接口：${c.id}`);
  }
  return errors;
}
export async function createTaskBinding(task: Omit<EngineeringTask, 'protocol' | 'schemaVersion' | 'taskRevision' | 'base' | 'baseline' | 'rebindings'>, snapshot: EngineeringSnapshot): Promise<EngineeringBinding> {
  const objects: Record<string, string> = {};
  for (const object of snapshot.objects) objects[object.id] = await hashValue(object);
  const full: EngineeringTask = { ...task, protocol: TASK_PROTOCOL, schemaVersion: 1, taskRevision: 1, base: structuredClone(snapshot.base), baseline: { objects, constraintsHash: await hashValue(task.constraints) }, rebindings: [] };
  const errors = taskShapeErrors(full); if (errors.length) throw new Error(errors.join('\n'));
  return { task: full, context: structuredClone(snapshot), appliedChangeIds: [] };
}
export async function inspectTask(binding: EngineeringBinding, current: EngineeringSnapshot): Promise<EngineeringReport> {
  const task = binding.task, expected = binding.reviewBase ?? task.base, conflicts: EngineeringReport['conflicts'] = [], errors = taskShapeErrors(task);
  const conflict = (code: string, message: string, objectId?: string) => conflicts.push({ code, message, objectId, rebindable: true });
  if (current.sourceTool !== task.sourceTool || current.base.projectId !== expected.projectId || current.base.mapId !== expected.mapId) conflict('source', '任务不属于当前工具、地图或项目。');
  if (current.base.baseMapHash !== expected.baseMapHash || current.base.baseMapVersion !== expected.baseMapVersion || current.base.mapVersion !== expected.mapVersion) conflict('base-version', '底图版本或哈希已变化，必须审查冲突并重新绑定。');
  if (current.base.designHash !== expected.designHash) conflict('design-version', '目标或周边设计已被其他编辑/任务修改。');
  if (await hashValue(task.constraints) !== task.baseline.constraintsHash) errors.push('任务约束已变化，请显式重新绑定。');
  const index = new Map(current.objects.map(o => [o.id, o]));
  for (const id of task.scope.targetObjectIds) {
    if (!index.has(id) && task.baseline.objects[id] && !binding.appliedChangeIds.length) conflict('missing-target', `任务目标已不存在：${id}`, id);
    else if (!binding.appliedChangeIds.length && index.has(id) && task.baseline.objects[id] && await hashValue(index.get(id)) !== task.baseline.objects[id]) conflict('object-version', `任务目标已被修改：${id}`, id);
  }
  return { passed: !errors.length && !conflicts.length, errors, warnings: [], conflicts };
}
export async function rebindTask(binding: EngineeringBinding, current: EngineeringSnapshot, note: string, targetMap: Record<string, string> = {}): Promise<EngineeringBinding> {
  if (!note.trim()) throw new Error('重新绑定必须记录人工确认说明。');
  if (binding.task.sourceTool !== current.sourceTool || binding.task.base.projectId !== current.base.projectId) throw new Error('不能把任务绑定到另一个工具或项目。');
  const next = structuredClone(binding), original = structuredClone(next.task), mapId = (id: string) => targetMap[id] ?? id;
  next.task.scope.targetObjectIds = next.task.scope.targetObjectIds.map(mapId);
  next.task.permissions.objectIds = next.task.permissions.objectIds.map(mapId);
  next.task.operations.forEach(op => { op.targetIds = op.targetIds.map(mapId); if (op.scope.roadId) op.scope.roadId = mapId(op.scope.roadId); });
  next.task.constraints.forEach(c => { c.objectIds = c.objectIds.map(mapId); });
  next.task.scope.ports.forEach(port => { port.roadId = mapId(port.roadId); });
  for (const id of next.task.scope.targetObjectIds) if (original.baseline.objects[id] || Object.values(targetMap).includes(id)) if (!current.objects.some(o => o.id === id)) throw new Error(`目标 ${id} 仍不存在，请指定替代目标；设计意图已保留。`);
  next.task.rebindings.push({ at: new Date().toISOString(), previousBase: original.base, previousTaskRevision: original.taskRevision, note, targetMap });
  next.task.taskRevision++; next.task.base = structuredClone(current.base); next.task.baseline = { objects: {}, constraintsHash: await hashValue(next.task.constraints) };
  for (const object of current.objects) next.task.baseline.objects[object.id] = await hashValue(object);
  next.context = structuredClone(current); next.appliedChangeIds = []; next.reviewBase = undefined; return next;
}
export function applyObjectChanges(objects: EngineeringObject[], changes: EngineeringChange[], taskId: string): EngineeringObject[] {
  const index = new Map(objects.map(object => [object.id, structuredClone(object)]));
  for (const change of changes) {
    if (change.action === 'delete') index.delete(change.objectId);
    else { const object = structuredClone(change.after!); object.sourceTaskId = taskId; if (change.action === 'update') object.originalObjectId = change.objectId; index.set(change.objectId, object); }
  }
  return [...index.values()];
}
export async function validateResult(binding: EngineeringBinding, current: EngineeringSnapshot, result: EngineeringResult, selected?: ReadonlySet<string>): Promise<EngineeringReport> {
  try { return await validateResultUnchecked(binding, current, result, selected); }
  catch (error) { return { passed: false, errors: [`协议数据无效：${error instanceof Error ? error.message : String(error)}`], warnings: [], conflicts: [] }; }
}
async function validateResultUnchecked(binding: EngineeringBinding, current: EngineeringSnapshot, result: EngineeringResult, selected?: ReadonlySet<string>): Promise<EngineeringReport> {
  const report = await inspectTask(binding, current), { errors, warnings } = report, task = binding.task;
  if (!result || result.protocol !== RESULT_PROTOCOL || result.schemaVersion !== 1 || !Array.isArray(result.changes) || !Array.isArray(result.preservedIds) || !Array.isArray(result.unmetRequirements) || !Array.isArray(result.questions) || !result.validation || !result.output) return { ...report, passed: false, errors: [...errors, '成果协议或必要字段无效。'] };
  if (result.taskId !== task.taskId || result.taskRevision !== task.taskRevision || result.taskHash !== await hashValue(task) || result.sourceTool !== task.sourceTool || canonical(result.base) !== canonical(task.base)) errors.push('成果绑定的任务、版本或底图不匹配。');
  if (!result.resultId || !result.output.mapVersion || !/^[a-f0-9]{64}$/.test(result.output.mapHash) || !/^[a-f0-9]{64}$/.test(result.output.designHash)) errors.push('成果缺少修改后版本或完整性信息。');
  if (result.changes.length && result.output.mapVersion === result.base.mapVersion) errors.push('有工程修改时必须给出不同的成果版本。');
  if (task.sourceTool === 'studio' && result.output.mapId !== task.base.mapId) errors.push('Studio 成果不能伪装成另一张地图。');
  if (!result.validation.passed || result.validation.errors.length) errors.push(...result.validation.errors, 'Agent 自检未通过。');
  warnings.push(...result.unmetRequirements, ...result.questions, ...result.validation.warnings);
  const index = new Map(current.objects.map(o => [o.id, o])), seen = new Set<string>(), targets = new Set<string>(), applied = new Set(binding.appliedChangeIds);
  const chosen = result.changes.filter(c => c && !applied.has(c.id) && (!selected || selected.has(c.id)));
  const allChanged = new Set(result.changes.map(c => c?.objectId)), preserved = new Set(result.preservedIds);
  if (preserved.size !== result.preservedIds.length || binding.context.objects.some(o => !allChanged.has(o.id) && !preserved.has(o.id)) || result.preservedIds.some(id => !binding.task.baseline.objects[id] || allChanged.has(id))) errors.push('保持对象清单与实际增改删不一致或不完整。');
  if (result.output.designHash !== await hashValue(applyObjectChanges(binding.context.objects, result.changes.filter(c => c && ['add', 'update', 'delete'].includes(c.action)), task.taskId))) errors.push('成果设计快照与显式变更清单不一致。');
  for (const change of result.changes) { if (!change?.id || seen.has(change.id)) errors.push('成果修改 ID 缺失或重复。'); else seen.add(change.id); }
  for (const change of chosen) {
    if (!change.objectId || !['add', 'update', 'delete'].includes(change.action) || !Array.isArray(change.dependencies) || !Array.isArray(change.originObjectIds)) { errors.push('修改格式无效。'); continue; }
    if (targets.has(change.objectId)) errors.push(`同一事务重复修改对象：${change.objectId}`); targets.add(change.objectId);
    const op = task.operations.find(o => o.id === change.operationId), before = index.get(change.objectId);
    if (task.sourceTool === 'builder' && change.kind === 'road' && change.action === 'update' && before && change.after && op?.parameters?.allowNameChange !== true) {
      const nameData = (o: EngineeringObject) => ({ name: o.native.name, roadNameId: o.native.roadNameId, nameRanges: o.native.nameRanges });
      if (canonical(nameData(before)) !== canonical(nameData(change.after))) errors.push(`Agent 未获授权修改道路名称关系：${change.objectId}`);
    }
    if (!op || !task.permissions.operations.includes(op.kind) || op.kind === 'preserve' || !op.objectKinds.includes(change.kind)) { errors.push(`操作未经授权：${change.id}`); continue; }
    const permittedActions: Record<OperationKind, string[]> = { add: ['add'], update: ['update'], delete: ['delete'], split: ['add', 'update', 'delete'], merge: ['add', 'update', 'delete'], connect: ['add', 'update'], disconnect: ['delete', 'update'], replace: ['add', 'update', 'delete'], generate: ['add', 'update', 'delete'], preserve: [], annotate: ['add', 'update'] };
    if (!permittedActions[op.kind].includes(change.action)) errors.push(`修改与声明的操作不一致：${change.id}`);
    if (['split', 'merge'].includes(op.kind) && (!change.originObjectIds.length || change.originObjectIds.some(id => !op.targetIds.includes(id) || !task.baseline.objects[id]))) errors.push(`拆分/合并必须明确来源对象：${change.id}`);
    if (change.dependencies.some(id => !applied.has(id) && !chosen.some(c => c.id === id) || id === change.id)) errors.push(`缺少修改依赖：${change.id}`);
    if (change.action === 'add') {
      if (!task.permissions.allowNew || before) errors.push(`不允许新增或 ID 已存在：${change.objectId}`);
    } else {
      if (!before || !task.permissions.objectIds.includes(change.objectId) || !op.targetIds.includes(change.objectId)) errors.push(`目标不存在或不在授权对象内：${change.objectId}`);
      if (before && before.kind !== change.kind) errors.push(`不能通过变更对象类别绕过原生执行范围：${change.objectId}`);
      if (before?.locked || task.constraints.some(c => ['no-modify', 'must-preserve'].includes(c.kind) && c.objectIds.includes(change.objectId)) || task.scope.ports.some(p => p.preserveRoad && p.roadId === change.objectId)) errors.push(`禁止修改需保留对象：${change.objectId}`);
      if (before && change.beforeHash !== await hashValue(before)) errors.push(`对象修改前哈希冲突：${change.objectId}`);
    }
    if (change.action !== 'delete') {
      if (!change.after || change.after.id !== change.objectId || change.after.kind !== change.kind) { errors.push(`修改后实体不匹配：${change.id}`); continue; }
      errors.push(...objectErrors(change.after).map(e => `${change.id}：${e}`));
      if (change.after.nativeFormat !== (task.sourceTool === 'builder' ? 'citybuilder.v1' : 'citymap.v1')) errors.push(`成果原生格式与来源工具不一致：${change.id}`);
      if (change.after.sourceTaskId !== task.taskId || change.action === 'update' && change.after.originalObjectId !== change.objectId) errors.push(`成果缺少来源任务/原始对象关系：${change.id}`);
    }
    const geometry = (change.action === 'delete' ? before : change.after)?.geometry ?? [];
    if (!geometry.length && !['roadName', 'annotation'].includes(change.kind)) errors.push(`缺少可校验的工程几何：${change.id}`);
    const outside = geometry.some(g => !geometryErrors(g).length && (!geometryWithin(g, task.scope.boundary, task.scope.ports) || !geometryWithin(g, op.scope.boundary, task.scope.ports)));
    if (outside && !(change.action === 'update' && before && change.after && localRoadUpdate(before, change.after, task.scope.boundary, task.scope.ports) && localRoadUpdate(before, change.after, op.scope.boundary, task.scope.ports))) errors.push(`超出空间授权：${change.id}`);
    for (const constraint of task.constraints.filter(c => c.boundary)) {
      if (['no-modify', 'must-preserve'].includes(constraint.kind) && [...before?.geometry ?? [], ...geometry].some(g => geometryIntersects(g, constraint.boundary!))) errors.push(`修改触及保留区域：${constraint.id}`);
      if (change.action !== 'delete' && geometry.some(g => geometryIntersects(g, constraint.boundary!))) {
        if (constraint.kind === 'no-intrusion' && !constraint.objectIds.includes(change.objectId)) errors.push(`侵入约束区域：${constraint.id}`);
        if (constraint.kind === 'avoid') warnings.push(`设计进入建议避让区域，请人工审查：${constraint.id}`);
      }
    }
  }
  if (!errors.length && !report.conflicts.length) {
    const next = applyObjectChanges(current.objects, chosen, task.taskId), ids = new Set(next.map(o => o.id));
    for (const object of next) for (const relation of object.relations) if (relation.required && !ids.has(relation.objectId)) errors.push(`关联对象缺失：${object.id} → ${relation.objectId}`);
    for (const constraint of task.constraints) {
      const targets = next.filter(o => constraint.objectIds.includes(o.id));
      if ((constraint.kind === 'must-connect' || constraint.kind === 'no-connect') && constraint.data?.domain !== 'citybuilder.interchange') {
        const port = task.scope.ports.find(p => p.id === constraint.data?.portId);
        const connected = port ? next.filter(o => o.kind === 'road' && (o.id !== port.roadId || constraint.data?.allowSameRoad === true)).some(o => o.geometry.filter(g => g.kind === 'centerline').some(g => o.id===port.roadId ? geometryHasPoint(g,port.position) : [g.points[0], g.points.at(-1)].some(p => p && Math.hypot(p.x - port.position.x, p.y - port.position.y, p.z - port.position.z) < .25)))
          : next.some(o => constraint.objectIds.every(id => o.relations.some(r => r.objectId === id)) || constraint.objectIds.every(id => id === o.id || o.relations.some(r => r.objectId === id)));
        if (constraint.kind === 'no-connect' && connected || constraint.kind === 'must-connect' && !connected && chosen.length === result.changes.filter(c => !applied.has(c.id)).length) errors.push(`连接约束未满足：${constraint.id}`);
      }
      if (constraint.kind === 'elevation') for (const target of targets) for (const g of target.geometry) for (const p of g.points) if (typeof constraint.data?.minY === 'number' && p.y < constraint.data.minY || typeof constraint.data?.maxY === 'number' && p.y > constraint.data.maxY) errors.push(`高程约束未满足：${constraint.id}`);
    }
    for (const id of result.preservedIds) if (chosen.some(c => c.objectId === id)) errors.push(`宣称保持的对象实际上被修改：${id}`);
  }
  report.passed = !errors.length && !report.conflicts.length; return report;
}
export function exportPreview(objects: EngineeringObject[], boundary: XYZ[], changes: EngineeringChange[] = [], referenceEdges: Array<{points:XYZ[]}> = []): string {
  const xs = boundary.map(p => p.x), zs = boundary.map(p => p.z), minX = Math.min(...xs), minZ = Math.min(...zs);
  const scale = Math.min(900 / Math.max(1, Math.max(...xs) - minX), 600 / Math.max(1, Math.max(...zs) - minZ));
  const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const path = (g: EngineeringGeometry, color: string) => g.points.length === 1 ? `<circle cx="${20 + (g.points[0]!.x - minX) * scale}" cy="${20 + (g.points[0]!.z - minZ) * scale}" r="4" fill="${color}"/>` : `<polyline points="${g.points.map(p => `${20 + (p.x - minX) * scale},${20 + (p.z - minZ) * scale}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2"/>`;
  const colors = new Map(changes.map(c => [c.objectId, c.action === 'add' ? '#34d399' : c.action === 'delete' ? '#fb7185' : '#fbbf24']));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="940" height="640" viewBox="0 0 940 640"><rect width="940" height="640" fill="#101b25"/><title>${esc('City Engineering · 示意预览，精确几何见 JSON')}</title>${objects.flatMap(o => o.geometry.map(g => path(g, colors.get(o.id) ?? '#7da6bb'))).join('')}${path({ kind: 'polygon', points: [...boundary, boundary[0]!] }, '#a78bfa')}${referenceEdges.map(edge=>path({kind:'polyline',points:edge.points},'#65efc1').replace('stroke-width="2"','stroke-width="1.5" stroke-dasharray="6 4"')).join('')}</svg>`;
}
export async function sealPackage(kind: PackageManifest['kind'], task: EngineeringTask, files: Record<string, string>): Promise<EngineeringPackage> {
  const entries: PackageManifest['files'] = {};
  for (const [name,value] of Object.entries(files)) if(name!=='manifest.json'){const bytes=packageFileBytes(name,value);entries[name]={sha256:await sha256(bytes),bytes:bytes.length,...(isBinaryPackageFile(name)?{encoding:'base64' as const}:{})};}
  const manifest: PackageManifest = { protocol: 'driverschool.city-engineering.package', schemaVersion: 1, kind, taskId: task.taskId, sourceTool: task.sourceTool, base: task.base, files: entries };
  return { files: { ...files, 'manifest.json': JSON.stringify(manifest, null, 2) } };
}
export async function buildTaskPackage(binding: EngineeringBinding, extras: Record<string, string> = {}): Promise<EngineeringPackage> {
  if (binding.appliedChangeIds.length) throw new Error('任务已部分执行；原成果可继续审查，重新导出前请显式重新绑定当前版本。');
  const task = binding.task, errors = taskShapeErrors(task); if (errors.length) throw new Error(errors.join('\n'));
  const files:Record<string,string> = { ...extras, 'references.json': JSON.stringify(task.references, null, 2), 'task.json': JSON.stringify(task, null, 2), 'context.json': JSON.stringify(binding.context, null, 2), 'constraints.json': JSON.stringify(task.constraints, null, 2), 'operations.json': JSON.stringify(task.operations, null, 2),
    'preview.svg': exportPreview(binding.context.objects, task.scope.boundary, [], ((task.operations.find(op=>op.parameters?.interchangePlan)?.parameters?.interchangePlan as {edges?:Array<{points:XYZ[]}>}|undefined)?.edges??[])),
    'instructions.md': `# ${task.taskName}\n\n${task.description}\n\n来源：${task.sourceTool}；协议 v1；任务 ${task.taskId} r${task.taskRevision}。\n底图 ${task.base.mapId} v${task.base.mapVersion}；SHA-256 ${task.base.baseMapHash}。\n\n所有精确 XYZ、曲线控制点、断面、高程及对象关系以 task/context/operations/constraints JSON 为准，不能从 SVG 反推。区域外对象默认只读。先校验任务版本和当前对象哈希；过期必须重新绑定，不能静默执行。\n\n支持 ${OPERATION_KINDS.join(', ')}。split/merge 等工程操作须在 changes.json 中展开为明确 add/update/delete，标明 operationId、来源对象和依赖；不得整体覆盖地图。新增对象稳定 ID 并记录 sourceTaskId；修改对象必须有 originalObjectId 和 beforeHash。native 保存完整原生数据，geometry 必须与之匹配。\n\n返回 result.json、changes.json、preview.svg、validation.json、manifest.json，并提供 result-snapshot.json；若交付真实地图，再提供 mapFile 指向的地图文件及 SHA-256。可用共享 buildResultPackage 生成 ZIP，或把文件内容封装为 {files:{...}} 单个 JSON。所有结果必须导入并审查，两个工具都不会直接写正式地图。\n` };
  for(const reference of task.references)if(reference.file&&!files[reference.file])throw new Error(`缺少参考资料文件，无法导出：${reference.file}`);
  return sealPackage('task', task, files);
}
export async function validatePackage(pkg: EngineeringPackage, kind: PackageManifest['kind']): Promise<EngineeringReport> {
  const errors: string[] = [], warnings: string[] = [];
  try {
    const manifest = JSON.parse(pkg.files['manifest.json'] ?? '') as PackageManifest;
    if (manifest.protocol !== 'driverschool.city-engineering.package' || manifest.schemaVersion !== 1 || manifest.kind !== kind || !manifest.files) throw new Error('包版本或类型不匹配。');
    const required = kind === 'task' ? ['task.json', 'context.json', 'constraints.json', 'operations.json', 'preview.svg', 'instructions.md'] : ['result.json', 'changes.json', 'preview.svg', 'validation.json'];
    for (const name of required) if (!(name in manifest.files) || !pkg.files[name]) errors.push(`缺少必要文件：${name}`);
    for (const [name, entry] of Object.entries(manifest.files)) {
      if (/[/\\]|^\./.test(name) || name === 'manifest.json' || !Object.hasOwn(pkg.files, name) || typeof pkg.files[name] !== 'string' || entry.bytes !== packageFileBytes(name,pkg.files[name]!).length || entry.sha256 !== await sha256(packageFileBytes(name,pkg.files[name]!)) || (isBinaryPackageFile(name) && entry.encoding!=='base64')) errors.push(`文件完整性失败：${name}`);
    }
    for (const name of Object.keys(pkg.files)) if (name !== 'manifest.json' && !manifest.files[name]) errors.push(`存在未签入清单的文件：${name}`);
    if (kind === 'task') {
      const task = JSON.parse(pkg.files['task.json']!) as EngineeringTask;
      errors.push(...taskShapeErrors(task));
      if (task.taskId !== manifest.taskId || task.sourceTool !== manifest.sourceTool || canonical(task.base) !== canonical(manifest.base) || canonical(task.constraints) !== canonical(JSON.parse(pkg.files['constraints.json']!)) || canonical(task.operations) !== canonical(JSON.parse(pkg.files['operations.json']!))) errors.push('任务包冗余字段不一致。');
      const context = JSON.parse(pkg.files['context.json']!) as EngineeringContext;
      if (canonical(context.base) !== canonical(task.base) || context.sourceTool !== task.sourceTool) errors.push('上下文底图不一致。');
      if (new Set(context.objects.map(o => o.id)).size !== context.objects.length || context.objects.length !== Object.keys(task.baseline.objects).length) errors.push('上下文存在重复或缺失的基线对象。');
      for (const object of context.objects) { errors.push(...objectErrors(object)); if (task.baseline.objects[object.id] !== await hashValue(object)) errors.push(`上下文对象哈希不符：${object.id}`); }
      if (task.baseline.constraintsHash !== await hashValue(task.constraints)) errors.push('约束基线哈希不符。');
      if (pkg.files['references.json'] && canonical(task.references) !== canonical(JSON.parse(pkg.files['references.json']))) errors.push('参考资料文件与任务不一致。');
      for(const reference of task.references)if(reference.file){const entry=manifest.files[reference.file];if(!entry)errors.push(`缺少参考资料文件：${reference.file}`);else if(reference.sha256&&reference.sha256!==entry.sha256||reference.bytes!==undefined&&reference.bytes!==entry.bytes)errors.push(`参考资料与原图指纹不一致：${reference.file}`);}
    } else {
      const result = JSON.parse(pkg.files['result.json']!) as EngineeringResult;
      if (result.protocol !== RESULT_PROTOCOL || result.schemaVersion !== 1 || result.taskId !== manifest.taskId || result.sourceTool !== manifest.sourceTool || canonical(result.base) !== canonical(manifest.base) || canonical(result.changes) !== canonical(JSON.parse(pkg.files['changes.json']!)) || canonical(result.validation) !== canonical(JSON.parse(pkg.files['validation.json']!))) errors.push('成果包冗余字段不一致。');
      const snapshot = pkg.files[result.output.snapshotFile];
      if (!snapshot || !manifest.files[result.output.snapshotFile] || await hashValue(JSON.parse(snapshot).objects) !== result.output.designHash) errors.push('成果完整设计快照缺失或哈希不符。');
      const outputMap = result.output.mapFile ? pkg.files[result.output.mapFile] : snapshot;
      if (!outputMap || await sha256(outputMap) !== result.output.mapHash) errors.push('修改后地图文件完整性失败。');
    }
  } catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
  return { passed: !errors.length, errors, warnings, conflicts: [] };
}
export async function buildResultPackage(binding: EngineeringBinding, changes: EngineeringChange[], options: { resultId: string; summary: string; mapVersion: string; preservedIds?: string[]; unmetRequirements?: string[]; questions?: string[]; mapFile?: { name: string; content: string }; validation?: EngineeringResult['validation'] }): Promise<EngineeringPackage> {
  const objects = applyObjectChanges(binding.context.objects, changes, binding.task.taskId), designHash = await hashValue(objects), snapshotFile = 'result-snapshot.json';
  const snapshot = JSON.stringify({ schemaVersion: 1, sourceTool: binding.task.sourceTool, objects }, null, 2);
  const result: EngineeringResult = { protocol: RESULT_PROTOCOL, schemaVersion: 1, resultId: options.resultId, taskId: binding.task.taskId, taskRevision: binding.task.taskRevision, sourceTool: binding.task.sourceTool, createdAt: new Date().toISOString(), taskHash: await hashValue(binding.task), base: binding.task.base,
    output: { mapId: binding.task.base.mapId, mapVersion: options.mapVersion, mapHash: await sha256(options.mapFile?.content ?? snapshot), mapFile: options.mapFile?.name, snapshotFile, designHash }, summary: options.summary, changes,
    preservedIds: options.preservedIds ?? binding.context.objects.filter(o => !changes.some(c => c.objectId === o.id)).map(o => o.id), unmetRequirements: options.unmetRequirements ?? [], questions: options.questions ?? [], validation: options.validation ?? { passed: true, errors: [], warnings: [] } };
  const files: Record<string, string> = { 'result.json': JSON.stringify(result, null, 2), 'changes.json': JSON.stringify(changes, null, 2), 'preview.svg': exportPreview([...objects, ...binding.context.objects.filter(o => changes.some(c => c.objectId === o.id && c.action === 'delete'))], binding.task.scope.boundary, changes), 'validation.json': JSON.stringify(result.validation, null, 2), [snapshotFile]: snapshot };
  if (options.mapFile) files[options.mapFile.name] = options.mapFile.content;
  return sealPackage('result', binding.task, files);
}
export async function importResultPackage(pkg: EngineeringPackage): Promise<EngineeringResult> {
  const report = await validatePackage(pkg, 'result'); if (!report.passed) throw new Error(report.errors.join('\n'));
  return JSON.parse(pkg.files['result.json']!) as EngineeringResult;
}
export function emptyWorkspace() { return { bindings: [], results: [], receipts: [] }; }

export function bindingFromTaskFiles(files: Record<string, string>): EngineeringBinding {
  return { task: JSON.parse(files['task.json']!), context: JSON.parse(files['context.json']!), appliedChangeIds: [] };
}
export function constraintFromNative(owner: EngineeringObject, constraints: Array<{ id: string; kind: string; targetId?: string; note: string }>): DesignConstraint[] {
  return constraints.map(c => ({ id: c.id, kind: ({ 'must-keep': 'must-preserve', 'no-intrusion': 'no-intrusion', avoid: 'avoid', adjustable: 'allow-modify' } as Record<string, DesignConstraint['kind']>)[c.kind] ?? 'note', objectIds: [owner.id, ...(c.targetId ? [c.targetId] : [])], boundary: c.kind === 'no-intrusion' ? owner.geometry.find(g => g.kind === 'polygon')?.points : undefined, note: c.note }));
}
