import { nearestT, planarRoadSample, pointOnRoadAt } from './geometry';
import { planId } from './PlanningGeometry';
import type { BuilderNamingPath, CityProject, NamingStep, RoadPath } from './types';

/** The same RoadNameRegistry contract used by CityMap, signs and navigation. */
export function ensureRoadNames(project: CityProject): void {
  project.roadNames ??= {}; project.namingPaths ??= [];
  for (const road of project.roads) {
    road.roadNameId ??= `name:${road.id}`;
    project.roadNames[road.roadNameId] ??= { primaryText: road.name || '未命名道路', kind: road.presetId === 'expressway' || road.presetId === 'highway' ? 'expressway' : 'urban' };
    for (const range of road.nameRanges) {
      range.nameId ??= `name:${range.id}`;
      project.roadNames[range.nameId] ??= { primaryText: range.name, kind: 'urban' };
    }
  }
}
export function roadNameAt(project: CityProject, road: RoadPath, t = .5): string {
  const range = road.nameRanges.find(r => t >= r.start && t <= r.end);
  return project.roadNames?.[range?.nameId ?? road.roadNameId ?? '']?.primaryText ?? range?.name ?? road.name;
}
export function renameRoadBase(project: CityProject, road: RoadPath, text: string): void {
  if(road.locked)throw new Error('道路已锁定。');if(!text.trim())throw new Error('道路名称不能为空。');ensureRoadNames(project);
  const id=road.roadNameId!;project.roadNames![id]!.primaryText=text.trim();
  for(const r of project.roads){if(r.roadNameId===id)r.name=text.trim();for(const range of r.nameRanges)if(range.nameId===id)range.name=text.trim();}
}
export interface NameAnchor { roadId: string; t: number }
/** Route only through authored connections/junctions; a geometric crossing is never a name link. */
export function namingSteps(project: CityProject, anchors: NameAnchor[]): NamingStep[] {
  if (anchors.length < 2) return [];
  const stations = new Map(project.roads.map(r => [r.id, [0, 1]])), parent = new Map<string, string>();
  const key = (id: string, t: number) => `${id}@${t.toFixed(7)}`;
  const root = (id: string): string => { const p = parent.get(id); if (!p || p === id) return id; const r = root(p); parent.set(id, r); return r; };
  const join = (a: string, b: string) => parent.set(root(a), root(b));
  const add = (id: string, t: number) => { if (!stations.has(id)) throw new Error(`命名道路已不存在：${id}`); stations.get(id)!.push(t); return key(id, t); };
  anchors.forEach(a => add(a.roadId, a.t));
  for (const junction of project.junctions) {
    const at = junction.roadIds.map(id => {
      const road = project.roads.find(r => r.id === id)!;
      return add(id, nearestT(road, junction.point).t);
    });
    at.slice(1).forEach(id => join(at[0]!, id));
  }
  for (const c of project.connections) if (c.explicit && stations.has(c.fromRoadId) && stations.has(c.toRoadId)) join(add(c.fromRoadId, c.fromEnd === 'start' ? 0 : 1), add(c.toRoadId, c.toEnd === 'start' ? 0 : 1));
  const graph = new Map<string, Array<{ to: string; step: NamingStep; cost: number }>>();
  for (const road of project.roads) {
    const ts = [...new Set(stations.get(road.id)!)].sort((a, b) => a - b), length = planarRoadSample(road).length;
    for (let i = 1; i < ts.length; i++) {
      const a = ts[i - 1]!, b = ts[i]!, from = root(key(road.id, a)), to = root(key(road.id, b));
      for (const [x, y, start, end] of [[from, to, a, b], [to, from, b, a]] as const) { const list = graph.get(x) ?? []; list.push({ to: y, step: { roadId: road.id, start, end }, cost: (b - a) * length }); graph.set(x, list); }
    }
  }
  const steps: NamingStep[] = [];
  for (let i = 1; i < anchors.length; i++) {
    const from = root(key(anchors[i - 1]!.roadId, anchors[i - 1]!.t)), to = root(key(anchors[i]!.roadId, anchors[i]!.t));
    const distances = new Map([[from, 0]]), previous = new Map<string, { node: string; step: NamingStep }>(), pending = new Set([from]);
    while (pending.size) {
      let node = ''; for (const id of pending) if (!node || distances.get(id)! < distances.get(node)!) node = id;
      pending.delete(node); if (node === to) break;
      for (const edge of graph.get(node) ?? []) if ((distances.get(edge.to) ?? Infinity) > distances.get(node)! + edge.cost + 1e-8) { distances.set(edge.to, distances.get(node)! + edge.cost); previous.set(edge.to, { node, step: edge.step }); pending.add(edge.to); }
    }
    if (from !== to && !previous.has(to)) throw new Error('这些位置之间没有真实连续连接；请选择路口的延续分支或增加路径锚点。');
    const part: NamingStep[] = []; let node = to;
    while (node !== from) { const p = previous.get(node)!; part.unshift(p.step); node = p.node; }
    steps.push(...part);
  }
  return steps.filter(s => Math.abs(s.start - s.end) > 1e-7).reduce<NamingStep[]>((out, s) => { const last = out.at(-1); if (last?.roadId === s.roadId && Math.abs(last.end - s.start) < 1e-6 && (last.end - last.start) * (s.end - s.start) > 0) last.end = s.end; else out.push({ ...s }); return out; }, []);
}
export function writeNamingPath(project: CityProject, text: string, anchors: NameAnchor[], existingId?: string, nameId?: string): BuilderNamingPath {
  ensureRoadNames(project);
  if (!text.trim()) throw new Error('道路名称不能为空。');
  const steps = namingSteps(project, anchors); if (!steps.length) throw new Error('命名范围太短。');
  if (steps.some(s => project.roads.find(r => r.id === s.roadId)?.locked)) throw new Error('命名范围包含已锁定道路。');
  const id = existingId ?? planId('name-path'), registryId = nameId ?? planId('name');
  project.roadNames![registryId] = { ...project.roadNames![registryId], primaryText: text.trim(), kind: project.roadNames![registryId]?.kind ?? 'urban' };
  for (const road of project.roads) {
    if (existingId && road.roadNameId === registryId && road.nameRanges.some(r => r.pathId === id)) {
      road.roadNameId = `name:uncovered:${road.id}`; road.name = '未命名道路'; project.roadNames![road.roadNameId] = { primaryText: road.name, kind: 'urban' };
    }
    road.nameRanges = road.nameRanges.filter(r => r.pathId !== id);
    if (road.roadNameId === registryId) road.name = text.trim();
    for (const range of road.nameRanges) if (range.nameId === registryId) range.name = text.trim();
  }
  for (const step of steps) {
    const road = project.roads.find(r => r.id === step.roadId)!, start = Math.min(step.start, step.end), end = Math.max(step.start, step.end);
    road.nameRanges = road.nameRanges.flatMap(r => r.end <= start || r.start >= end ? [r] : [{ ...r, end: start }, { ...r, id: planId('range'), start: end }].filter(p => p.end - p.start > 1e-7));
    road.nameRanges.push({ id: planId('range'), start, end, name: text.trim(), nameId: registryId, pathId: id });
    if (start === 0 && end === 1) { road.name = text.trim(); road.roadNameId = registryId; }
  }
  const path: BuilderNamingPath = { id, nameId: registryId, steps, anchors: structuredClone(anchors) };
  project.namingPaths = [...project.namingPaths!.filter(p => p.id !== id), path]; refreshNamingPaths(project); return project.namingPaths.find(p=>p.id===id) ?? path;
}
/** Called by physical split/delete, keeping each surviving continuous range separately editable. */
export function remapRoadIdentity(project: CityProject, sourceId: string, parts: Array<{ road: RoadPath; start: number; end: number }>): void {
  for (const corridor of project.expresswayCorridors ?? []) {
    corridor.roadIds = corridor.roadIds.flatMap(id => id === sourceId ? parts.map(p => p.road.id) : [id]);
    corridor.routes.forEach(route => { route.roadIds = route.roadIds.flatMap(id => id === sourceId ? parts.map(p => p.road.id) : [id]); });
    corridor.sharedSections = corridor.sharedSections.flatMap(s => s.roadId === sourceId ? parts.map(p => ({ ...s, id: `${s.id}:${p.road.id}`, roadId: p.road.id })) : [s]);
  }
  project.namingPaths = (project.namingPaths ?? []).flatMap(path => {
    if (!path.steps.some(s => s.roadId === sourceId)) return [path];
    const steps = path.steps.flatMap(step => step.roadId !== sourceId ? [step] : (step.end >= step.start ? parts : [...parts].reverse()).flatMap(p => {
      const a = Math.max(Math.min(step.start, step.end), p.start), b = Math.min(Math.max(step.start, step.end), p.end);
      return b - a > 1e-7 ? [{ roadId: p.road.id, start: ((step.start < step.end ? a : b) - p.start) / (p.end - p.start), end: ((step.start < step.end ? b : a) - p.start) / (p.end - p.start) }] : [];
    }));
    return [{ ...path, steps }];
  });
  refreshNamingPaths(project);
}
export function namingAnchorPoint(project: CityProject, anchor: NameAnchor) { return pointOnRoadAt(project.roads.find(r => r.id === anchor.roadId)!, anchor.t); }

export function refreshNamingPaths(project: CityProject): void {
  const roads=new Map(project.roads.map(r=>[r.id,r]));
  project.namingPaths=(project.namingPaths??[]).flatMap(path=>{
    const steps=path.steps.flatMap(s=>{
      const road=roads.get(s.roadId);if(!road)return[];
      return road.nameRanges.filter(r=>r.pathId===path.id).flatMap(r=>{const lo=Math.max(r.start,Math.min(s.start,s.end)),hi=Math.min(r.end,Math.max(s.start,s.end));return hi-lo>1e-7?[{roadId:s.roadId,start:s.start<s.end?lo:hi,end:s.start<s.end?hi:lo}]:[];}).sort((a,b)=>(a.start-b.start)*Math.sign(s.end-s.start));
    });
    const groups:NamingStep[][]=[];
    for(const step of steps){const previous=groups.at(-1)?.at(-1),a=previous?pointOnRoadAt(roads.get(previous.roadId)!,previous.end):undefined,b=pointOnRoadAt(roads.get(step.roadId)!,step.start);if(!a||Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>.25)groups.push([]);groups.at(-1)!.push(step);}
    return groups.map((steps,i)=>{const id=i?`${path.id}:${i}:${steps[0]!.roadId}`:path.id;
      for(const step of steps)for(const r of roads.get(step.roadId)!.nameRanges)if(r.pathId===path.id&&r.start<Math.max(step.start,step.end)&&r.end>Math.min(step.start,step.end))r.pathId=id;
      return{...path,id,steps,anchors:[{roadId:steps[0]!.roadId,t:steps[0]!.start},...steps.map(s=>({roadId:s.roadId,t:s.end}))]};
    });
  });
  for(const c of project.expresswayCorridors??[]){c.roadIds=c.roadIds.filter(id=>roads.has(id));c.routes.forEach(r=>{r.roadIds=r.roadIds.filter(id=>roads.has(id));});c.sharedSections=c.sharedSections.filter(s=>roads.has(s.roadId));}
}

export function removeNamingPath(project: CityProject, pathId: string): void {
  const path = project.namingPaths?.find(p=>p.id===pathId); if (!path) return;
  if (path.steps.some(s=>project.roads.find(r=>r.id===s.roadId)?.locked)) throw new Error('命名范围包含锁定道路。');
  for (const road of project.roads) if (road.nameRanges.some(r=>r.pathId===pathId)) {
    road.nameRanges = road.nameRanges.filter(r=>r.pathId!==pathId);
    if (road.roadNameId===path.nameId) { road.roadNameId=`name:uncovered:${road.id}`;road.name='未命名道路';project.roadNames![road.roadNameId]={primaryText:road.name,kind:'urban'}; }
  }
  project.namingPaths=project.namingPaths!.filter(p=>p.id!==pathId);
}
export function splitNamingPath(project: CityProject, pathId: string, anchor: NameAnchor): void {
  const path=project.namingPaths?.find(p=>p.id===pathId);if(!path)throw new Error('请先应用命名范围。');
  const index=path.steps.findIndex(s=>s.roadId===anchor.roadId&&anchor.t>Math.min(s.start,s.end)&&anchor.t<Math.max(s.start,s.end));if(index<0)throw new Error('拆分位置应在命名范围内部。');
  const text=project.roadNames![path.nameId]!.primaryText, step=path.steps[index]!;
  const left=[...path.steps.slice(0,index),{...step,end:anchor.t}],right=[{...step,start:anchor.t},...path.steps.slice(index+1)];
  removeNamingPath(project,pathId);
  const anchors=(steps:NamingStep[])=>[{roadId:steps[0]!.roadId,t:steps[0]!.start},...steps.map(s=>({roadId:s.roadId,t:s.end}))];
  writeNamingPath(project,text,anchors(left),undefined,path.nameId);writeNamingPath(project,text,anchors(right),undefined,path.nameId);
}
export function mergeSameNamePaths(project: CityProject, pathId: string): void {
  const first=project.namingPaths?.find(p=>p.id===pathId);if(!first)throw new Error('请先应用命名范围。');
  const text=project.roadNames![first.nameId]!.primaryText;
  const candidate=project.namingPaths!.find(p=>p.id!==pathId&&project.roadNames![p.nameId]?.primaryText===text&&Math.hypot(namingAnchorPoint(project,first.anchors.at(-1)!).x-namingAnchorPoint(project,p.anchors[0]!).x,namingAnchorPoint(project,first.anchors.at(-1)!).z-namingAnchorPoint(project,p.anchors[0]!).z)<.25);
  if(!candidate)throw new Error('末端没有同名且连续的命名范围。');
  if(namingSteps(project,[first.anchors.at(-1)!,candidate.anchors[0]!]).length)throw new Error('两个命名范围之间有未覆盖道路，需先明确扩展范围。');
  const anchors=[...first.anchors,...candidate.anchors];removeNamingPath(project,candidate.id);writeNamingPath(project,text,anchors,first.id,first.nameId);
}
