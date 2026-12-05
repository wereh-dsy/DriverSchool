import { setRoadStructure } from './RoadElevation';
import { heightAt, nearestT, planarRoadSample, pointOnRoadAt, roadSample, tangentAt } from './geometry';
import { ensurePlanningCollections, offsetControls, planningTransaction, rebuildLocalEngineering, retainRoadParts, roadGeometrySignature, syncAssociatedRoads } from './RoadEditing';
import { ensureRoadNames } from './RoadNaming';
import { planId } from './PlanningGeometry';
import { laneCountOf, roadWidth } from './presets';
import type { CityProject, ControlPoint, ExpresswayCorridor, Point, RoadPath, RoadPresetId, RoadStructure } from './types';

export const STRUCTURE_LABELS: Record<RoadStructure, string> = { elevated: '高架', ground: '地面', sunken: '下沉', tunnel: '隧道' };
export type ExpresswayCommand =
  | { kind: 'mainline'; roadId: string; structure: RoadStructure; height: number; divided: boolean; gap: number }
  | { kind: 'transition'; roadId: string; start: number; end: number; structure: RoadStructure; height: number; targetRoadId?: string; targetT?: number }
  | { kind: 'ramp'; roadId: string; targetRoadId: string; mainT: number; targetT: number; direction: 'forward' | 'reverse'; movement: 'on' | 'off' | 'pair'; side: 'left' | 'right'; via?: Point[] }
  | { kind: 'service'; roadId: string; side: 'left' | 'right' | 'both'; offset: number; presetId: RoadPresetId; width: number; height: number; start: number; end: number; gaps: Array<[number, number]>; connections: number[] }
  | { kind: 'shared'; roadId: string; targetRoadId: string; start: number; end: number; targetStart: number; targetEnd: number; transitionLength: number }
  | { kind: 'detach'; associationId: string };
export interface ExpresswayReceipt { roadIds: string[]; notices: string[]; corridorId?: string }
const cp = (p: Point): ControlPoint => ({ ...p, mode: 'corner', strength: .65 });
const ease = (t: number) => t * t * t * (10 + t * (-15 + 6 * t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function roadOf(p: CityProject, id: string): RoadPath { const road = p.roads.find(r => r.id === id); if (!road || road.locked) throw new Error('请选择一条未锁定的有效道路。'); return road; }
function range(a: number, b: number): void { if (!Number.isFinite(a + b) || a < 0 || b > 1 || b - a < .001) throw new Error('工程范围必须在道路的 0–100% 内，并保留有效长度。'); }
function at(p: CityProject, r: RoadPath, t: number): Point { const point = pointOnRoadAt(r, t); return { ...point, y: point.y + heightAt(p, r, t) }; }
function corridorFor(p: CityProject, road: RoadPath): ExpresswayCorridor {
  p.expresswayCorridors ??= [];
  let corridor = p.expresswayCorridors.find(c => c.roadIds.includes(road.id));
  if (!corridor) { corridor = { id: planId('expressway'), name: road.name, roadIds: [road.id], routes: [{ id: planId('route'), kind: 'main', roadIds: [road.id] }], sharedSections: [] }; p.expresswayCorridors.push(corridor); }
  return corridor;
}
function organize(corridor: ExpresswayCorridor, roads: RoadPath[], kind: 'main' | 'service' | 'ramp'): string {
  const id = planId('route'); corridor.roadIds = [...new Set([...corridor.roadIds, ...roads.map(r => r.id)])]; corridor.routes.push({ id, kind, roadIds: roads.map(r => r.id) }); return id;
}
function newRoad(base: RoadPath, controls: ControlPoint[], name: string, presetId: RoadPresetId, direction: RoadPath['travelDirection'] = 'forward'): RoadPath {
  return { id: planId('road'), parentRoadId: base.parentRoadId ?? base.id, name, presetId, speedLimit: presetId === 'ramp' ? 40 : base.speedLimit, controls,
    travelDirection: direction, nameRanges: [], speedRanges: [], elevationKeys: [], status: 'draft', accessControlled: presetId === 'expressway' || presetId === 'highway' || presetId === 'ramp', structureRanges: [],
    ...(presetId === 'expressway' || presetId === 'highway' ? { sidewalkWidth: 0, bikeWidth: 0 } : {}) };
}
function setStructure(road: RoadPath, start: number, end: number, structure: RoadStructure, height: number): void {
  road.structureRanges = (road.structureRanges ?? []).flatMap(r => r.end <= start || r.start >= end ? [r] : [{ ...r, end: start }, { ...r, id: planId('structure'), start: end }].filter(r => r.end > r.start + 1e-7));
  road.structureRanges.push({ id: planId('structure'), start, end, structure, relativeHeight: height });
}
function checkGrade(controls: ControlPoint[]): void {
  for (let i = 1; i < controls.length; i++) { const a = controls[i - 1]!, b = controls[i]!, d = Math.hypot(b.x - a.x, b.z - a.z); if (d < .01 || Math.abs(b.y - a.y) / d > .105) throw new Error('高度过渡太短或路径折返；请加长引道、调整位置，或将空间受限工程交给 Agent。'); }
}
function changeHeight(p: CityProject, road: RoadPath, start: number, end: number, height: number, structure: RoadStructure): void {
  range(start, end); const original = structuredClone(road), sample = roadSample(p, road), y0 = at(p, road, start).y;
  if (Math.abs(height - y0) * 1.875 > (end - start) * sample.length * .10) throw new Error('引道长度不足。请扩大过渡范围；按当前高度差，最大纵坡应控制在约 10% 内。');
  const ts = [...sample.t, start, end, ...Array.from({ length: 31 }, (_, i) => mix(start, end, i / 30))].sort((a, b) => a - b).filter((t, i, list) => !i || t - list[i - 1]! > 1e-7);
  road.controls = ts.map(t => { const point = at(p, original, t); return cp({ ...point, y: t < start ? point.y : t >= end ? height : mix(y0, height, ease((t - start) / (end - start))) }); });
  road.elevationKeys = []; setStructure(road, start, 1, structure, height); checkGrade(road.controls);
}
function splitAt(p: CityProject, road: RoadPath, t: number): { before?: RoadPath; after?: RoadPath } {
  if (t <= 1e-5) return { after: road }; if (t >= 1 - 1e-5) return { before: road };
  const actual = roadSample(p, road); road.controls = actual.points.map((point, i) => cp({ ...point, y: actual.ys[i]! })); road.elevationKeys = [];
  const parts = retainRoadParts(p, road, [[0, t], [t, 1]], true); return { before: parts[0], after: parts[1] };
}
function port(p: CityProject, road: RoadPath, t: number, direction: 'forward' | 'reverse', arriving: boolean): { road: RoadPath; end: 'start' | 'end' } {
  const parts = splitAt(p, road, t), before = (direction === 'forward') === arriving;
  const selected = before ? parts.before : parts.after;
  if (!selected) throw new Error('连接位置没有对应行驶方向的道路区段；请把连接点向道路内部移动。');
  return { road: selected, end: before ? 'end' : 'start' };
}
function link(p: CityProject, a: { road: RoadPath; end: 'start' | 'end' }, b: { road: RoadPath; end: 'start' | 'end' }, kind: 'connect' | 'diverge' | 'merge' | 'shared-entry' | 'shared-exit'): void {
  p.connections.push({ id: planId('connection'), fromRoadId: a.road.id, fromEnd: a.end, toRoadId: b.road.id, toEnd: b.end, explicit: true, kind,
    laneMap: Array.from({ length: Math.max(1, Math.min(laneCountOf(a.road), laneCountOf(b.road))) }, (_, i) => ({ fromLane: i, toLane: i })) });
}
function curve(a: Point, b: Point, da: Point, db: Point, via: Point[] = []): ControlPoint[] {
  const nodes = [a, ...via, b], points: ControlPoint[] = [];
  let total = 0; const lengths = nodes.slice(1).map((n, i) => { total += Math.hypot(n.x - nodes[i]!.x, n.z - nodes[i]!.z); return total; });
  for (let n = 1; n < nodes.length; n++) {
    const from = nodes[n - 1]!, to = nodes[n]!, distance = Math.hypot(to.x - from.x, to.z - from.z), handle = distance * .40;
    if (distance < 15) throw new Error('接入位置太近，请扩大匝道走廊。');
    const previous = nodes[Math.max(0, n - 2)]!, next = nodes[Math.min(nodes.length - 1, n + 1)]!;
    const unit = (dx: number, dz: number): Point => { const l = Math.hypot(dx, dz) || 1; return { x: dx / l, y: 0, z: dz / l }; };
    const d1 = n === 1 ? da : unit(to.x - previous.x, to.z - previous.z), d2 = n === nodes.length - 1 ? db : unit(next.x - from.x, next.z - from.z);
    const c = { x: from.x + d1.x * handle, z: from.z + d1.z * handle }, d = { x: to.x - d2.x * handle, z: to.z - d2.z * handle };
    for (let i = n === 1 ? 0 : 1; i <= 32; i++) { const t = i / 32, u = 1 - t, station = ((lengths[n - 2] ?? 0) + distance * t) / total;
      points.push(cp({ x: u ** 3 * from.x + 3 * u * u * t * c.x + 3 * u * t * t * d.x + t ** 3 * to.x, z: u ** 3 * from.z + 3 * u * u * t * c.z + 3 * u * t * t * d.z + t ** 3 * to.z, y: mix(a.y, b.y, ease(station)) })); }
  }
  checkGrade(points); return points;
}
function makeRamp(p: CityProject, c: Extract<ExpresswayCommand, { kind: 'ramp' }>, changed: Set<string>): RoadPath {
  const main = roadOf(p, c.roadId), target = roadOf(p, c.targetRoadId); if (main.id === target.id) throw new Error('匝道需要两条独立道路。');
  if (main.travelDirection !== 'two-way' && main.travelDirection && main.travelDirection !== c.direction) throw new Error('所选方向与主线行驶方向不一致。');
  const mainHeading=tangentAt(main,c.mainT),targetHeading=tangentAt(target,c.targetT),sign=c.direction==='reverse'?-1:1;
  const targetDirection = target.travelDirection === 'reverse' ? 'reverse' : target.travelDirection==='forward'?'forward':(mainHeading.x*targetHeading.x+mainHeading.z*targetHeading.z)*sign<0?'reverse':'forward', on = c.movement === 'on';
  const a = at(p, on ? target : main, on ? c.targetT : c.mainT), b = at(p, on ? main : target, on ? c.mainT : c.targetT);
  const tangent = (r: RoadPath, t: number, dir: string) => { const v = tangentAt(r, t); return { x: v.x * (dir === 'reverse' ? -1 : 1), y: 0, z: v.z * (dir === 'reverse' ? -1 : 1) }; };
  const da = tangent(on ? target : main, on ? c.targetT : c.mainT, on ? targetDirection : c.direction), db = tangent(on ? main : target, on ? c.mainT : c.targetT, on ? c.direction : targetDirection);
  if(da.x*db.x+da.z*db.z>.8&&(b.x-a.x)*da.x+(b.z-a.z)*da.z<30)throw new Error('接入点位于行驶方向后方或距离太短，请沿行驶方向调整位置；需要回转匝道时交给 Agent。');
  let via = c.via ?? [];
  if (!via.length && Math.abs(da.x * db.z - da.z * db.x) < .25) { const sign = c.side === 'left' ? -1 : 1; const offset = Math.min(35, Math.hypot(a.x - b.x, a.z - b.z) * .12); via = [{ x: (a.x + b.x) / 2 - da.z * sign * offset, y: 0, z: (a.z + b.z) / 2 + da.x * sign * offset }]; }
  const ramp = newRoad(main, curve(a, b, da, db, via), on ? '未命名上桥匝道' : '未命名下桥匝道', 'ramp'); ramp.lanes = 1; ramp.medianType = 'none'; ramp.medianWidth = 0;
  setStructure(ramp, 0, 1, 'elevated', b.y - a.y);
  const corridor = corridorFor(p, main);
  const sourcePort = port(p, on ? target : main, on ? c.targetT : c.mainT, on ? targetDirection : c.direction, true);
  const targetPort = port(p, on ? main : target, on ? c.mainT : c.targetT, on ? c.direction : targetDirection, false);
  p.roads.push(ramp); link(p, sourcePort, { road: ramp, end: 'start' }, 'diverge'); link(p, { road: ramp, end: 'end' }, targetPort, 'merge'); organize(corridor, [ramp], 'ramp');
  for (const r of p.roads) if (r.id === main.id || r.parentRoadId === main.id || r.id === target.id || r.parentRoadId === target.id) changed.add(r.id);
  changed.add(ramp.id); return ramp;
}
/** Preview uses this exact command on a private copy; confirmation commits it once. */
export function buildExpressway(project: CityProject, command: ExpresswayCommand): ExpresswayReceipt {
  const receipt: ExpresswayReceipt = { roadIds: [], notices: [] };
  planningTransaction(project, p => {
    ensurePlanningCollections(p); const changed = new Set<string>();
    if (command.kind === 'detach') { const association = p.roadAssociations!.find(a => a.id === command.associationId); if (!association) throw new Error('关联不存在。'); association.follow = false; return; }
    const road = roadOf(p, command.roadId), corridor = corridorFor(p, road); receipt.corridorId = corridor.id;
    if (command.kind === 'mainline') {
      const original = structuredClone(road);
      const mainlinePreset = road.presetId === 'highway' ? 'highway' : 'expressway';
      road.presetId = mainlinePreset; road.accessControlled = true; road.elevationKeys = [];
      if (!road.serviceRoad) { road.sidewalkWidth = 0; road.bikeWidth = 0; }
      road.controls = road.controls.map(point => ({ ...point, y: command.height })); setStructure(road, 0, 1, command.structure, command.height); changed.add(road.id);
      if (command.divided) {
        const spacing = Math.max(roadWidth(road) / 2 + 3, command.gap); road.controls = offsetControls(road, spacing / 2, 0, 1); road.travelDirection = 'forward'; road.lanes = Math.max(2, Math.floor(laneCountOf(original) / 2)); road.medianType = 'none'; road.medianWidth = 0;
        const other = newRoad(road, offsetControls(road, -spacing, 0, 1), `${road.name} 对向`, mainlinePreset, 'reverse');
        other.lanes = road.lanes; other.medianType = 'none'; other.medianWidth = 0; other.sidewalkWidth = 0; other.bikeWidth = 0; other.roadNameId = road.roadNameId; other.structureRanges = structuredClone(road.structureRanges); other.elevationModel=structuredClone(road.elevationModel);
        if (road.routeCode) other.routeCode = road.routeCode;
        if (road.routeId) other.routeId = road.routeId;
        if (road.routeKind) other.routeKind = road.routeKind;
        if (road.tollMode) other.tollMode = road.tollMode;
        if (road.tollNetwork) other.tollNetwork = road.tollNetwork;
        p.roads.push(other); organize(corridor, [other], 'main'); changed.add(other.id);
      }
    } else if (command.kind === 'transition') {
      changeHeight(p, road, command.start, command.end, command.height, command.structure); changed.add(road.id);
      if (command.targetRoadId) {
        const target = roadOf(p, command.targetRoadId), t = command.targetT ?? .5, endPoint = at(p, road, 1), targetPoint = at(p, target, t);
        const a = tangentAt(road, 1), b = tangentAt(target, t);
        const continuation = newRoad(road, curve(endPoint, targetPoint, { ...a, y: 0 }, { ...b, y: 0 }), `${road.name} 接地延续`, 'expressway'); setStructure(continuation, 0, 1, command.structure, command.height);
        const targetPort = port(p, target, t, target.travelDirection === 'reverse' ? 'reverse' : 'forward', false);
        p.roads.push(continuation); link(p, { road, end: 'end' }, { road: continuation, end: 'start' }, 'connect'); link(p, { road: continuation, end: 'end' }, targetPort, 'merge'); organize(corridor, [continuation], 'main'); changed.add(continuation.id); changed.add(target.id); p.roads.filter(r => r.parentRoadId === target.id).forEach(r => changed.add(r.id));
      }
    } else if (command.kind === 'ramp') {
      range(command.mainT, Math.min(1, command.mainT + .01));
      const originalMain = structuredClone(road), target = structuredClone(roadOf(p, command.targetRoadId));
      makeRamp(p, { ...command, movement: command.movement === 'pair' ? 'off' : command.movement }, changed);
      if (command.movement === 'pair') {
        // Resolve the second station against split survivors, preserving the original direction.
        const progress=command.direction==='reverse'?-1:1;
        const ma = pointOnRoadAt(originalMain, Math.max(.05,Math.min(.95,command.mainT+progress*.55))), ta = pointOnRoadAt(target,Math.max(.05,Math.min(.95,command.targetT+progress*.05)));
        const closest = (source: RoadPath, point: Point) => p.roads.filter(r => r.presetId === source.presetId && (r.id === source.id || r.parentRoadId === (source.parentRoadId ?? source.id))).map(r => ({ r, hit: nearestT(r, point) })).sort((a, b) => a.hit.distance - b.hit.distance)[0]!;
        const m = closest(originalMain, ma), t = closest(target, ta);
        makeRamp(p, { ...command, roadId: m.r.id, targetRoadId: t.r.id, mainT: m.hit.t, targetT: t.hit.t, movement: 'on', via: undefined }, changed);
      }
    } else if (command.kind === 'service') {
      range(command.start, command.end); if (!Number.isFinite(command.offset + command.width + command.height) || command.offset < 8 || command.width < 3 || command.width > 50) throw new Error('请使用有效的辅路间距和宽度。');
      let intervals: Array<[number, number]> = [[command.start, command.end]];
      for (const [a, b] of command.gaps) { range(a, b); intervals = intervals.flatMap(([lo, hi]) => b <= lo || a >= hi ? [[lo, hi]] : [[lo, Math.min(a, hi)], [Math.max(b, lo), hi]].filter(([x, y]) => y! - x! > .005) as Array<[number, number]>); }
      const sides = command.side === 'both' ? [-1, 1] : [command.side === 'left' ? -1 : 1];
      for (const side of sides) { const serviceRoads: RoadPath[] = [];
        for (const [start, end] of intervals) {
          const service = newRoad(road, offsetControls(road, command.offset * side, start, end).map(p => ({ ...p, y: command.height })), `未命名${side < 0 ? '左' : '右'}侧辅路`, command.presetId, side<0?'reverse':'forward'); service.serviceRoad={corridorId:corridor.id,mainRoadId:road.id,side:side<0?'left':'right'};setRoadStructure(service,'ground'); service.accessControlled = false; service.lanes = 2; service.laneWidth = command.width / 2; service.speedLimit = 40; service.medianType = 'none'; service.medianWidth = 0; setStructure(service, 0, 1, 'ground', command.height);
          p.roads.push(service); serviceRoads.push(service); changed.add(service.id); p.roadAssociations!.push({ id: planId('association'), kind: 'service', sourceRoadId: road.id, targetRoadId: service.id, offset: command.offset * side, start, end, follow: false, targetGeometry: roadGeometrySignature(service), elevationOffset: command.height - at(p, road, .5).y, presetId: command.presetId, fixedHeight: command.height });
        }
        organize(corridor, serviceRoads, 'service');
      }
      for (const station of command.connections) { const mainPoint = pointOnRoadAt(road, station), currentMain = p.roads.filter(r => r.presetId === road.presetId && (r.id === road.id || r.parentRoadId === (road.parentRoadId ?? road.id))).map(r => ({ road: r, near: nearestT(r, mainPoint) })).sort((a,b) => a.near.distance-b.near.distance)[0]!, service = p.roads.filter(r => corridor.routes.some(route => route.kind === 'service' && route.roadIds.includes(r.id))).map(r => ({ road: r, near: nearestT(r, mainPoint) })).sort((a, b) => a.near.distance - b.near.distance)[0];
        if (service) makeRamp(p, { kind: 'ramp', roadId: currentMain.road.id, targetRoadId: service.road.id, mainT: currentMain.near.t, targetT: Math.min(.95, service.near.t + .25), direction: road.travelDirection === 'reverse' ? 'reverse' : 'forward', movement: 'off', side: command.side === 'left' ? 'left' : 'right' }, changed);
      }
    } else if (command.kind === 'shared') {
      const service = roadOf(p, command.targetRoadId); if (road.id === service.id) throw new Error('主路和辅路必须是独立道路。'); range(command.start, command.end); range(command.targetStart, command.targetEnd);
      if (road.travelDirection === 'reverse' || service.travelDirection === 'reverse') throw new Error('共用区段请选择同向主线；对向幅请单独规划或交给 Agent。');
      const mainSource = structuredClone(road), serviceSource = structuredClone(service), length = planarRoadSample(road).length, lead = command.transitionLength / length;
      if (command.start - lead <= 0 || command.end + lead >= 1) throw new Error('合流区段前后没有足够引道，请移动共用范围或缩短共用区段。');
      const serviceRouteId = corridor.routes.find(r => r.kind === 'service' && r.roadIds.includes(service.id))?.id ?? organize(corridor, [service], 'service');
      const mainRouteId = corridor.routes.find(r => r.kind === 'main' && r.roadIds.includes(road.id))!.id;
      const serviceParts = retainRoadParts(p, service, [[0, command.targetStart], [command.targetStart, command.targetEnd], [command.targetEnd, 1]], false);
      if (serviceParts.length !== 3) throw new Error('共用区段需保留辅路前后两部分。');
      const shared = serviceParts[1]!, mainParts = retainRoadParts(p, road, [[0, command.start - lead], [command.end + lead, 1]], false);
      if (mainParts.length !== 2) throw new Error('共用区段需保留主线前后两部分。');
      const first = mainParts[0]!, last = mainParts[1]!, firstPoint = at(p, first, 1), lastPoint = at(p, last, 0), sharedA = at(p, shared, 0), sharedB = at(p, shared, 1);
      const da = tangentAt(mainSource, command.start - lead), db = tangentAt(serviceSource, command.targetStart), dc = tangentAt(serviceSource, command.targetEnd), dd = tangentAt(mainSource, command.end + lead);
      const entry = newRoad(road, curve(firstPoint, sharedA, { ...da, y: 0 }, { ...db, y: 0 }), `${road.name} 接地过渡`, 'expressway'), exit = newRoad(road, curve(sharedB, lastPoint, { ...dc, y: 0 }, { ...dd, y: 0 }), `${road.name} 分离过渡`, 'expressway');
      entry.roadNameId = road.roadNameId; exit.roadNameId = road.roadNameId; setStructure(entry, 0, 1, 'ground', sharedA.y); setStructure(exit, 0, 1, mainSource.structureRanges?.at(-1)?.structure ?? 'elevated', lastPoint.y);
      shared.lanes = Math.max(laneCountOf(serviceSource), laneCountOf(mainSource)*((serviceSource.travelDirection??'two-way')==='two-way'&&mainSource.travelDirection!=='two-way'?2:1)); shared.sectionSpecs = []; shared.intent = '物理共用区段：一套道路几何，由主线和辅路路线共同引用。';
      for(const [part,start,end] of [[serviceParts[0]!, .8,1],[serviceParts[2]!,0,.2]] as const){part.sectionSpecs??=[];part.sectionSpecs.push({id:planId('lane-transition'),start,end,presetId:part.presetId,lanes:shared.lanes,transitionLength:Math.min(40,planarRoadSample(part).length*.15)});}
      p.roads.push(entry, exit);
      link(p, { road: first, end: 'end' }, { road: entry, end: 'start' }, 'connect'); link(p, { road: entry, end: 'end' }, { road: shared, end: 'start' }, 'shared-entry');
      link(p, { road: serviceParts[0]!, end: 'end' }, { road: shared, end: 'start' }, 'shared-entry'); link(p, { road: shared, end: 'end' }, { road: serviceParts[2]!, end: 'start' }, 'shared-exit'); link(p, { road: shared, end: 'end' }, { road: exit, end: 'start' }, 'shared-exit'); link(p, { road: exit, end: 'end' }, { road: last, end: 'start' }, 'connect');
      const mainRoute = corridor.routes.find(r => r.id === mainRouteId)!; mainRoute.roadIds = [first.id, entry.id, shared.id, exit.id, last.id];
      corridor.routes.find(r => r.id === serviceRouteId)!.roadIds = serviceParts.map(r => r.id); corridor.sharedSections.push({ id: planId('shared'), roadId: shared.id, routeIds: [mainRouteId, serviceRouteId] }); corridor.roadIds = [...new Set([...corridor.roadIds, entry.id, exit.id, ...serviceParts.map(r => r.id)])];
      for (const r of [...mainParts, ...serviceParts, entry, exit]) changed.add(r.id);
    }
    const synced = syncAssociatedRoads(p, changed); rebuildLocalEngineering(p, synced);
    // Authored vertical separation is explicit and never a traffic connection.
    for (const crossing of p.crossings) if (changed.has(crossing.roadA) || changed.has(crossing.roadB)) { const a = p.roads.find(r => r.id === crossing.roadA)!, b = p.roads.find(r => r.id === crossing.roadB)!, ya = at(p, a, crossing.tA).y, yb = at(p, b, crossing.tB).y, difference = ya - yb;
      if (Math.abs(difference) > 1.2) {
        const groundY = p.terrainBaseElevation ?? 0;
        const lowerIsTunnel = difference > 0 ? (b.elevationModel?.structure === 'tunnel' || yb <= groundY - 1.2) && ya <= groundY + 1.2 : (a.elevationModel?.structure === 'tunnel' || ya <= groundY - 1.2) && yb <= groundY + 1.2;
        crossing.elevationResolved = true;
        crossing.relation = lowerIsTunnel ? (difference > 0 ? 'b-under' : 'a-under') : (difference > 0 ? 'a-over' : 'b-over');
        crossing.clearance = Math.abs(difference);
        crossing.kind = lowerIsTunnel ? 'underpass' : 'overpass';
      }
    }
    for (const junction of p.junctions) if (junction.roadIds.some(id => synced.has(id)) && p.connections.some(c => c.kind && c.kind !== 'connect' && junction.roadIds.includes(c.fromRoadId) && junction.roadIds.includes(c.toRoadId))) {
      junction.signalized = false; junction.note = '快速路分合流节点：车道连接受道路方向约束，不设人行横道和停止线。';
      p.signals = p.signals.filter(s => s.junctionId !== junction.id); p.markings = p.markings.filter(m => m.junctionId !== junction.id || !['stop-line', 'crosswalk'].includes(m.kind));
    }
    ensureRoadNames(p); receipt.roadIds = [...synced]; receipt.notices.push('生成内容为可编辑草案；受限空间、多方向复杂互通请通过区域 Agent 工程完善。');
  });
  return receipt;
}
