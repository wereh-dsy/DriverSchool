import { refreshInterchange, validateInterchanges } from './InterchangePlanning';
import { cloneProject } from './ProjectStore';
import { relativeRoadHeight, setRoadStructure } from './RoadElevation';
import { applyElevationGradient } from '../citymap/PlanningGeometry';
import { detectCrossings, heightAt, nearestT, planarRoadSample, pointOnRoadAt, roadStationAt, tangentAt } from './geometry';
import { rebuildEngineering, rebuildJunctions, regenerateRoadLights } from './JunctionBuilder';
import { rebuildWaterCrossings } from './CityObjects';
import { clipPolyline, geometrySignature, planId } from './PlanningGeometry';
import { isExpresswayMainline, ROAD_PRESETS, roadWidth } from './presets';
import { rebuildRoadSections, roadRangePoints } from './RoadSections';
import { roadSpecAt } from './RoadSpecifications';
import { remapRoutesOnRoadSplit, validateTollLaneProfile } from './HighwayAndTollSystem';
import { refreshNamingPaths, remapRoadIdentity, renameRoadBase } from './RoadNaming';
import { syncRoadStructures } from './RoadStructures';
import type { CityProject, ControlPoint, RegionSelection, RoadAssociation, RoadPath, RoadPresetId, RoadRole, RoadSectionSpec } from './types';

export interface RoadEditReceipt { roadIds: string[]; notices: string[]; createdIds: string[] }
export type RoadEdit =
  | { kind: 'delete-range' | 'split' | 'truncate'; roadId: string; start: number; end?: number }
  | { kind: 'replace-preset'; roadIds: string[]; presetId: RoadPresetId; start?: number; end?: number; spec?: Partial<RoadSectionSpec>; preserveSections?: boolean }
  | { kind: 'parallel'; roadId: string; mode: RoadAssociation['kind']; side: 'left' | 'right' | 'both'; offset: number; length?: number; presetId?: RoadPresetId }
  | { kind: 'smooth' | 'tangent' | 'elevation'; roadId: string; start?: number; end?: number; startY?: number; endY?: number }
  | { kind: 'disconnect'; roadId: string; junctionId: string; side?: 'before' | 'after' }
  | { kind: 'section-cuts'; roadId: string; start: number; end: number }
  | { kind: 'regenerate'; roadIds: string[] }
  | { kind: 'metadata'; roadIds: string[]; role?: RoadRole; environmentStyle?: string; name?: string };

export function ensurePlanningCollections(project: CityProject): void {
  project.engineeringExclusions ??= [];project.interchangePlans ??= []; project.serviceJunctionGroups ??= []; project.planningVersion ??= 1; project.roadSections ??= []; project.roadAssociations ??= []; project.connectionPorts ??= []; project.guideSigns ??= [];
  project.detachedApproaches ??= []; project.orphanFacilities ??= []; project.dismissedIssues ??= [];
  project.roadStructures ??= []; project.roadStructureExclusions ??= [];
  project.routeRegistries ??= []; project.tollPlazas ??= []; project.roundabouts ??= [];
  project.mainServiceConnections ??= [];
}
export const roadGeometrySignature = (road: RoadPath) => geometrySignature({ controls: road.controls, elevationKeys: road.elevationKeys });

function assertRange(start: number, end: number): void {
  if (!Number.isFinite(start + end) || start < 0 || end > 1 || end - start < 1e-6) throw new Error('道路区段范围无效。');
}
function editableRoad(project: CityProject, id: string): RoadPath {
  const road = project.roads.find(item => item.id === id);
  if (!road) throw new Error(`道路不存在：${id}`);
  if (road.locked) throw new Error(`道路已锁定：${road.name}`);
  return road;
}
function remapRanges<T extends { start: number; end: number }>(ranges: readonly T[], start: number, end: number): T[] {
  return ranges.flatMap(range => {
    const lo = Math.max(start, range.start), hi = Math.min(end, range.end);
    return hi - lo < 1e-7 ? [] : [{ ...range, id: planId('range'), start: (lo - start) / (end - start), end: (hi - start) / (end - start) }];
  });
}

export function slicedRoad(source: RoadPath, start: number, end: number, id: string): RoadPath {
  const controls = roadRangePoints(source, start, end).map(point => ({ ...point, mode: 'corner' as const, strength: 0.65 }));
  const keys = source.elevationKeys.filter(key => key.t > start && key.t < end).map(key => ({ ...key, id: planId('elevation'), t: (key.t - start) / (end - start) }));
  const manualHeight = (t: number) => {
    const blank = { crossings: [], cityObjects: [] } as unknown as CityProject;
    return heightAt(blank, source, t);
  };
  if (source.elevationKeys.length&&!source.elevationModel) keys.push({ id: planId('elevation'), t: 0, y: manualHeight(start) }, { id: planId('elevation'), t: 1, y: manualHeight(end) });
  const elevationModel=source.elevationModel?{...structuredClone(source.elevationModel),anchors:[{id:planId('anchor'),t:0,height:relativeRoadHeight(source,start)},...source.elevationModel.anchors.filter(a=>a.t>start&&a.t<end).map(a=>({...a,id:planId('anchor'),t:(a.t-start)/(end-start)})),{id:planId('anchor'),t:1,height:relativeRoadHeight(source,end)}]}:undefined;
  return { ...structuredClone(source), elevationModel, id, parentRoadId: source.parentRoadId ?? source.id, controls,
    nameRanges: remapRanges(source.nameRanges, start, end), speedRanges: remapRanges(source.speedRanges, start, end), elevationKeys: keys,
    sectionCuts: (source.sectionCuts ?? []).filter(t => t > start && t < end).map(t => (t - start) / (end - start)),
    sectionSpecs: remapRanges(source.sectionSpecs ?? [], start, end),
    gradeTransitions: (source.gradeTransitions ?? []).filter(gt => gt.t > start + 1e-6 && gt.t < end - 1e-6).map(gt => ({ ...structuredClone(gt), id: planId('transition'), t: (gt.t - start) / (end - start), nodeIndex: undefined })),
    structureRanges: remapRanges(source.structureRanges ?? [], start, end) };
}

export function retainRoadParts(project: CityProject, source: RoadPath, ranges: Array<[number, number]>, linkSplit: boolean): RoadPath[] {
  const parts = ranges.filter(([a, b]) => b - a > 1e-6).map(([a, b], index) => ({ start: a, end: b, road: slicedRoad(source, a, b, index === 0 ? source.id : planId('road')) }));
  const byT = (t: number) => parts.find(part => t >= part.start - 1e-7 && t <= part.end + 1e-7);
  const endpoint = (end: 'start' | 'end') => parts.find(part => end === 'start' ? part.start === 0 : part.end === 1)?.road;
  project.roads = [...project.roads.filter(road => road.id !== source.id), ...parts.map(part => part.road)];
  project.engineeringExclusions=(project.engineeringExclusions??[]).flatMap(e=>e.roadId!==source.id?[e]:parts.flatMap(part=>{const a=Math.max(e.start,part.start),b=Math.min(e.end,part.end);return b-a>1e-7?[{...e,id:planId('engineering-exclusion'),roadId:part.road.id,start:(a-part.start)/(part.end-part.start),end:(b-part.start)/(part.end-part.start)}]:[];}));

  project.connections = project.connections.flatMap(connection => {
    const next = { ...connection };
    if (next.fromRoadId === source.id) { const part = endpoint(next.fromEnd); if (!part) return []; next.fromRoadId = part.id; }
    if (next.toRoadId === source.id) { const part = endpoint(next.toEnd); if (!part) return []; next.toRoadId = part.id; }
    return [next];
  });
  project.crossings = project.crossings.flatMap(crossing => {
    const next = { ...crossing };
    for (const side of ['A', 'B'] as const) if (next[`road${side}`] === source.id) {
      const part = byT(next[`t${side}`]); if (!part) return [];
      next[`road${side}`] = part.road.id; next[`t${side}`] = (next[`t${side}`] - part.start) / (part.end - part.start);
    }
    return [next];
  });
  project.connectionPorts = (project.connectionPorts ?? []).flatMap(port => {
    if (port.roadId !== source.id) return [port];
    const part = byT(port.t);
    return part ? [{ ...port, roadId: part.road.id, t: (port.t - part.start) / (part.end - part.start) }] : [];
  });
  for (const work of project.engineering.filter(item => item.roadId === source.id && (item.source !== 'auto' || item.locked))) {
    const part = parts.find(p => work.startT >= p.start && work.endT <= p.end);
    if (part) { work.roadId = part.road.id; work.startT = (work.startT - part.start) / (part.end - part.start); work.endT = (work.endT - part.start) / (part.end - part.start); }
    else project.orphanFacilities!.push({ id: work.id, kind: 'engineering', previousRoadId: source.id, reason: '手动工程覆盖已移除区段，保留待重新关联。' });
  }
  for (const signal of project.signals) if (signal.roadId === source.id) {
    const part = byT(nearestT(source, signal.position).t);
    if (part) signal.roadId = part.road.id;
    else if (signal.source !== 'auto') { signal.roadId = ''; project.orphanFacilities!.push({ id: signal.id, kind: 'signal', previousRoadId: source.id, reason: '信号灯所属区段已移除，请重新关联。' }); }
  }
  const orphan = (item: { id: string; roadId?: string; position?: { x: number; y: number; z: number }; source: string }, kind: string) => {
    if (item.roadId !== source.id) return;
    const t = item.position ? nearestT(source, item.position).t : 0.5, part = byT(t);
    if (part) item.roadId = part.road.id;
    else if (item.source !== 'auto') {
      project.orphanFacilities!.push({ id: item.id, kind, previousRoadId: source.id, reason: '所属道路区段已移除，请重新关联或手动删除。' }); item.roadId = undefined;
    }
  };
  for (const item of project.markings) orphan(item, 'marking');
  for (const item of project.streetlights) orphan(item, 'streetlight');
  for (const sign of project.guideSigns ?? []) if (sign.roadId === source.id || sign.targetRoadId === source.id) {
    if (sign.roadId === source.id) sign.roadId = (byT(nearestT(source, sign.position).t)?.road ?? parts[0]?.road)?.id ?? '';
    if (sign.targetRoadId === source.id) sign.targetRoadId = parts[0]?.road.id ?? '';
    if (!sign.roadId || !sign.targetRoadId) project.orphanFacilities!.push({ id: sign.id, kind: 'sign', previousRoadId: source.id, reason: '标志关联道路已移除，请重新指定目的地。' });
  }
  project.roadAssociations = (project.roadAssociations ?? []).filter(link => link.sourceRoadId !== source.id && link.targetRoadId !== source.id);
  remapRoadIdentity(project, source.id, parts);
  remapRoutesOnRoadSplit(project, source.id, parts.map(p => p.road.id));
  for (const plaza of project.tollPlazas ?? []) {
    if (plaza.roadId === source.id) {
      const part = byT(nearestT(source, plaza.position).t);
      if (part) plaza.roadId = part.road.id;
    }
  }
  for (const rb of project.roundabouts ?? []) {
    if (rb.roadIds.includes(source.id)) {
      const matched = rb.approaches.filter(a => a.roadId === source.id).map(a => byT(a.t)?.road.id).filter((v): v is string => Boolean(v));
      rb.roadIds = [...new Set([...rb.roadIds.filter(id => id !== source.id), ...(matched.length ? matched : parts.map(p => p.road.id))])];
    }
  }
  if (linkSplit && parts.length === 2) project.connections.push({ id: planId('connection'), fromRoadId: parts[0]!.road.id, fromEnd: 'end', toRoadId: parts[1]!.road.id, toEnd: 'start', explicit: true });
  return parts.map(part => part.road);
}

export function offsetControls(source: RoadPath, offset: number, start: number, end: number, taper = false): ControlPoint[] {
  const sample = planarRoadSample(source), points = roadRangePoints(source, start, end);
  return points.map(point => {
    const t = nearestT(source, point).t, angle = tangentAt(source, t).angle;
    const distance = t * sample.length, factor = taper ? Math.max(0, Math.min(1, distance / 30, (sample.length - distance) / 30)) : 1;
    return { x: point.x + Math.cos(angle) * offset * factor, y: point.y, z: point.z + Math.sin(angle) * offset * factor, mode: 'corner', strength: 0.65 };
  });
}

export function syncAssociatedRoads(project: CityProject, changed: ReadonlySet<string>): Set<string> {
  const frozenRoads = new Set<string>();
  for (const grp of project.mainServiceConnections ?? []) {
    if (grp.frozen) for (const rid of grp.generatedRoadIds) frozenRoads.add(rid);
  }
  const affected = new Set(changed);
  for (let pass = 0; pass < (project.roadAssociations?.length ?? 0); pass++) {
    let progressed = false;
    for (const link of project.roadAssociations ?? []) {
      const source = project.roads.find(road => road.id === link.sourceRoadId), target = project.roads.find(road => road.id === link.targetRoadId);
      if (!source || !target || !link.follow) continue;
      if (frozenRoads.has(target.id) || frozenRoads.has(source.id)) { link.follow = false; continue; }
      if (roadGeometrySignature(target) !== link.targetGeometry) { link.follow = false; continue; }
      if (!affected.has(source.id) || affected.has(target.id) || target.locked) continue;
      target.controls = offsetControls(source, link.offset, link.start, link.end, link.taperEnds);
      for (const point of target.controls) point.y += link.elevationOffset ?? 0;
      target.elevationKeys = slicedRoad(source, link.start, link.end, target.id).elevationKeys;
      if (link.fixedHeight !== undefined) { target.controls.forEach(p => { p.y = link.fixedHeight!; }); target.elevationKeys = []; }
      link.targetGeometry = roadGeometrySignature(target); affected.add(target.id); progressed = true;
    }
    if (!progressed) break;
  }
  return affected;
}

function expandAffectedJunctionRoads(project: CityProject, seeds: ReadonlySet<string>): Set<string> {
  const expanded = new Set(seeds);
  for (const c of project.crossings) {
    if (seeds.has(c.roadA) || seeds.has(c.roadB)) { expanded.add(c.roadA); expanded.add(c.roadB); }
  }
  for (const conn of project.connections) {
    if (seeds.has(conn.fromRoadId) || seeds.has(conn.toRoadId)) { expanded.add(conn.fromRoadId); expanded.add(conn.toRoadId); }
  }
  for (const j of project.junctions) {
    if (j.roadIds.some(id => seeds.has(id))) for (const id of j.roadIds) expanded.add(id);
  }
  return expanded;
}

export function rebuildLocalEngineering(project: CityProject, changed: ReadonlySet<string>, redetectCrossings = true): void {
  ensurePlanningCollections(project);
  const affected = expandAffectedJunctionRoads(project, changed), previous = project.crossings.map(crossing => ({ ...crossing }));
  const manual = { markings: project.markings.filter(item => item.source !== 'auto' || item.locked), signals: project.signals.filter(item => item.source !== 'auto' || item.locked),
    streetlights: project.streetlights.filter(item => item.source !== 'auto' || item.locked), engineering: project.engineering.filter(item => item.source !== 'auto' || item.locked) };
  // Deletion only removes geometry: retainRoadParts already remaps the remaining
  // crossing stations. It cannot create intersections on unchanged neighbours.
  if (redetectCrossings) project.crossings = previous.filter(crossing => !affected.has(crossing.roadA) && !affected.has(crossing.roadB));
  const used = new Set<string>(project.crossings.map(crossing => crossing.id));
  const parent = (id: string) => project.roads.find(road => road.id === id)?.parentRoadId ?? id;
  for (const road of project.roads.filter(item => redetectCrossings && affected.has(item.id))) {
    const others = project.roads.filter(other => other.id !== road.id && (!affected.has(other.id) || other.id > road.id));
    for (const crossing of detectCrossings(project, road, others)) {
      const match = previous.filter(old => !used.has(old.id) && ((parent(old.roadA) === parent(crossing.roadA) && parent(old.roadB) === parent(crossing.roadB)) || (parent(old.roadB) === parent(crossing.roadA) && parent(old.roadA) === parent(crossing.roadB))))
        .sort((a, b) => Math.hypot(a.point.x - crossing.point.x, a.point.z - crossing.point.z) - Math.hypot(b.point.x - crossing.point.x, b.point.z - crossing.point.z))[0];
      if (match) {
        if (parent(match.roadA) !== parent(crossing.roadA)) { [crossing.roadA, crossing.roadB] = [crossing.roadB, crossing.roadA]; [crossing.tA, crossing.tB] = [crossing.tB, crossing.tA]; }
        crossing.id=match.id;
        if(match.preferredUpperRoadId) crossing.preferredUpperRoadId=match.preferredUpperRoadId;
        if(match.relation==='agent'){crossing.relation='agent';crossing.kind='agent';crossing.decision='agent';crossing.clearance=Math.max(crossing.clearance,match.clearance);crossing.elevationResolved=crossing.elevationResolved||match.elevationResolved;}
        else if(!match.elevationResolved){crossing.elevationResolved=match.elevationResolved;crossing.relation=match.relation;crossing.kind=match.kind;crossing.clearance=match.clearance;crossing.decision=match.decision;}
        used.add(match.id);
      }
      project.crossings.push(crossing);
    }
  }
  const liveRoadIds = new Set(project.roads.map(item => item.id));
  project.connections = project.connections.filter(connection => liveRoadIds.has(connection.fromRoadId) && liveRoadIds.has(connection.toRoadId));
  project.markings = project.markings.filter(item => item.source !== 'auto' || !item.roadId || liveRoadIds.has(item.roadId));
  project.signals = project.signals.filter(item => item.source !== 'auto' || liveRoadIds.has(item.roadId));
  project.streetlights = project.streetlights.filter(item => item.source !== 'auto' || !item.roadId || liveRoadIds.has(item.roadId));
  rebuildJunctions(project, affected); rebuildEngineering(project, affected); rebuildWaterCrossings(project, undefined, affected);
  syncRoadStructures(project, affected);
  for (const road of project.roads.filter(item => affected.has(item.id))) regenerateRoadLights(project, road, road.lightSpacing ?? 45, road.lightSide ?? 'both');
  const roadIds = new Set(project.roads.map(road => road.id)), junctionIds = new Set(project.junctions.map(junction => junction.id)), crossingIds = new Set(project.crossings.map(crossing => crossing.id));
  const orphanIds = new Set(project.orphanFacilities!.map(item => item.id));
  for (const key of ['markings', 'signals', 'streetlights', 'engineering'] as const) {
    const current = project[key] as Array<(typeof manual)[typeof key][number]>;
    const currentById = new Map(current.map(item => [item.id, item]));
    for (const original of manual[key]) {
      const present = currentById.get(original.id);
      const item = (present ?? structuredClone(original)) as typeof original & { junctionId?: string; crossingId?: string };
      if (item.roadId && !roadIds.has(item.roadId) || item.junctionId && !junctionIds.has(item.junctionId) || item.crossingId && !crossingIds.has(item.crossingId)) {
        if (!orphanIds.has(item.id)) { project.orphanFacilities!.push({ id: item.id, kind: key, previousRoadId: item.roadId ?? '', reason: '失去道路或路口关联，请处理。' }); orphanIds.add(item.id); }
        if (item.junctionId && !junctionIds.has(item.junctionId)) item.junctionId = '';
      }
      if (!present) { current.push(item); currentById.set(item.id, item); }
    }
  }
  project.connections = project.connections.filter(connection => roadIds.has(connection.fromRoadId) && roadIds.has(connection.toRoadId));
  rebuildRoadSections(project, affected);
  refreshPlanningAnchors(project, affected);
  refreshNamingPaths(project);
}

export function refreshPlanningAnchors(project: CityProject, affectedRoadIds?: ReadonlySet<string>): void {
  for (const plan of project.interchangePlans ?? []) {
    if (!affectedRoadIds || plan.roadIds.some(id => affectedRoadIds.has(id))) refreshInterchange(project, plan);
  }
  for (const port of project.connectionPorts ?? []) {
    if (affectedRoadIds && !affectedRoadIds.has(port.roadId)) continue;
    const road = project.roads.find(item => item.id === port.roadId); if (!road) continue;
    const point = pointOnRoadAt(road, port.t), spec = roadSpecAt(road, port.t);
    port.position = { ...point, y: point.y + heightAt(project, road, port.t) };
    port.heading = tangentAt(road, port.t).angle; port.width = roadWidth(spec); port.presetId = spec.presetId;
  }
}

/** Remove only portions inside the selection, in one history transaction. */
export function deleteRoadsInRegion(project: CityProject, region: RegionSelection): void {
  planningTransaction(project, candidate => {
    const changed = new Set<string>();
    for (const source of [...candidate.roads]) {
      const sample = planarRoadSample(source);
      if (!clipPolyline(sample.points, region.boundary).length) continue;
      editableRoad(candidate, source.id);
      const ranges = clipPolyline(sample.points, region.boundary, false).map(points => [nearestT(source, points[0]!).t, nearestT(source, points.at(-1)!).t] as [number, number]);
      changed.add(source.id);
      for (const part of retainRoadParts(candidate, source, ranges, false)) changed.add(part.id);
    }
    if (!changed.size) throw new Error('区域内没有可删除的道路。');
    rebuildLocalEngineering(candidate, changed, false);
  });
}

export function deleteRoadPaths(project: CityProject, ids: ReadonlySet<string>): void {
  planningTransaction(project, candidate => {
    for (const id of ids) retainRoadParts(candidate, editableRoad(candidate, id), [], false);
    rebuildLocalEngineering(candidate, ids, false);
  });
}

export function validatePlanningProject(project: CityProject): string[] {
  const errors: string[] = validateInterchanges(project), ids = new Set<string>();
  const collections = [project.roads, project.crossings, project.connections, project.junctions, project.markings, project.signals, project.streetlights, project.engineering, project.cityObjects, project.connectionPorts ?? [], project.guideSigns ?? [], project.roadAssociations ?? [], project.roadSections ?? []];
  for (const list of collections) for (const item of list) { if (!item.id || ids.has(item.id)) errors.push(`对象 ID 缺失或重复：${item.id}`); ids.add(item.id); }
  const roads = new Set(project.roads.map(road => road.id)), junctions = new Set(project.junctions.map(junction => junction.id)), orphans = new Set(project.orphanFacilities?.map(item => item.id));
  const fraction = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;
  const positionValid = (p: { x: number; y: number; z: number }) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
  for (const road of project.roads) {
    if (!ROAD_PRESETS[road.presetId] || road.controls.length < 2 || road.controls.some(point => !positionValid(point)) || planarRoadSample(road).length < 0.05 || !Number.isFinite(road.speedLimit) || road.speedLimit < 0) errors.push(`道路几何或预设无效：${road.id}`);
    for (const spec of road.sectionSpecs ?? []) if (!ROAD_PRESETS[spec.presetId] || !fraction(spec.start) || !fraction(spec.end) || spec.start >= spec.end || [spec.lanes, spec.laneWidth, spec.medianWidth, spec.bikeWidth, spec.sidewalkWidth, spec.shoulderWidth, spec.speedLimit, spec.transitionLength].some(n => n !== undefined && (!Number.isFinite(n) || n < 0))) errors.push(`道路局部断面无效：${road.id}`);
    for (const gt of road.gradeTransitions ?? []) if (!gt.id || !ROAD_PRESETS[gt.beforePresetId] || !ROAD_PRESETS[gt.afterPresetId] || !fraction(gt.t) || gt.t <= 0 || gt.t >= 1 || !['before', 'after'].includes(gt.upgradedSide) || !positionValid(gt.anchorPoint)) errors.push(`道路等级转换点无效：${road.id}`);
    if(road.elevationModel&&(!Number.isFinite(road.elevationModel.referenceHeight)||road.elevationModel.anchors.some(a=>!fraction(a.t)||!Number.isFinite(a.height))))errors.push(`道路相对高程无效：${road.id}`);
    for (const key of road.elevationKeys) if (!fraction(key.t) || !Number.isFinite(key.y)) errors.push(`道路高程无效：${road.id}`);
  }
  for (const c of project.crossings) if (!roads.has(c.roadA) || !roads.has(c.roadB) || !fraction(c.tA) || !fraction(c.tB) || !positionValid(c.point)) errors.push(`交叉关系失效：${c.id}`);
  for (const c of project.connections) {
    const a = project.roads.find(r => r.id === c.fromRoadId), b = project.roads.find(r => r.id === c.toRoadId);
    if (!a || !b || !['start', 'end'].includes(c.fromEnd) || !['start', 'end'].includes(c.toEnd)) { errors.push(`端点连接失效：${c.id}`); continue; }
    const p = a.controls[c.fromEnd === 'start' ? 0 : a.controls.length - 1]!, q = b.controls[c.toEnd === 'start' ? 0 : b.controls.length - 1]!;
    if (Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > .25) errors.push(`连接端点位置或高程不吻合：${c.id}`);
  }
  for (const j of project.junctions) if (j.roadIds.some(id => !roads.has(id))) errors.push(`路口道路失效：${j.id}`);
  for (const signal of project.signals) if ((!roads.has(signal.roadId) || !junctions.has(signal.junctionId)) && !orphans.has(signal.id)) errors.push(`信号灯关联失效：${signal.id}`);
  for (const sign of project.guideSigns ?? []) if ((!roads.has(sign.roadId) || !roads.has(sign.targetRoadId)) && !orphans.has(sign.id)) errors.push(`指路标志指向不存在道路：${sign.id}`);
  for (const port of project.connectionPorts ?? []) if (!roads.has(port.roadId) || !Number.isFinite(port.t) || port.t < 0 || port.t > 1) errors.push(`工程接口失效：${port.id}`);
  for (const key of ['markings', 'signals', 'streetlights'] as const) for (const item of project[key]) {
    if (!positionValid(item.position) || !Number.isFinite(item.heading)) errors.push(`设施坐标或方向无效：${item.id}`);
    if (!orphans.has(item.id) && (item.roadId && !roads.has(item.roadId) || item.junctionId && !junctions.has(item.junctionId))) errors.push(`设施关联失效：${item.id}`);
  }
  for(const e of project.engineeringExclusions??[])if(!roads.has(e.roadId)||!fraction(e.start)||!fraction(e.end)||e.end<=e.start)errors.push(`桥隧删除范围失效：${e.id}`);
  for (const work of project.engineering) if (!orphans.has(work.id) && (!roads.has(work.roadId) || !fraction(work.startT) || !fraction(work.endT) || work.startT >= work.endT)) errors.push(`工程区段失效：${work.id}`);
  for (const link of project.roadAssociations ?? []) if (!roads.has(link.sourceRoadId) || !roads.has(link.targetRoadId) || link.sourceRoadId === link.targetRoadId || !Number.isFinite(link.offset) || !fraction(link.start) || !fraction(link.end) || link.start >= link.end) errors.push(`关联道路失效：${link.id}`);
  for (const section of project.roadSections ?? []) if (!roads.has(section.roadId) || !fraction(section.start) || !fraction(section.end) || section.start >= section.end) errors.push(`道路区段失效：${section.id}`);
  for (const plaza of project.tollPlazas ?? []) {
    if (!plaza.id || ids.has(plaza.id)) errors.push(`收费站 ID 缺失或重复：${plaza.id}`);
    ids.add(plaza.id);
    if (!positionValid(plaza.position)) errors.push(`收费站坐标无效：${plaza.id}`);
    errors.push(...validateTollLaneProfile(plaza.entryLanes, `${plaza.name} 入口`));
    errors.push(...validateTollLaneProfile(plaza.exitLanes, `${plaza.name} 出口`));
  }
  for (const rb of project.roundabouts ?? []) {
    if (!rb.id || ids.has(rb.id)) errors.push(`环岛 ID 缺失或重复：${rb.id}`);
    ids.add(rb.id);
    if (!positionValid(rb.center) || !Number.isFinite(rb.outerRadius) || rb.outerRadius <= rb.innerRadius) errors.push(`环岛几何参数无效：${rb.id}`);
    if (rb.roadIds.some(id => !roads.has(id))) errors.push(`环岛关联道路失效：${rb.id}`);
  }
  for (const grp of project.mainServiceConnections ?? []) {
    if (!grp.id || ids.has(grp.id)) errors.push(`主辅路连接工程组 ID 缺失或重复：${grp.id}`);
    ids.add(grp.id);
    if (grp.status !== 'conflict' && !grp.agentDelegated && grp.generatedRoadIds.some(id => !roads.has(id))) {
      errors.push(`主辅路连接工程组引用失效道路：${grp.id}`);
    }
  }
  return errors;
}

export function planningTransaction(project: CityProject, work: (candidate: CityProject) => void): void {
  const candidate = cloneProject(project); ensurePlanningCollections(candidate); work(candidate);
  const errors = validatePlanningProject(candidate); if (errors.length) throw new Error(errors.slice(0, 8).join('\n'));
  candidate.revision = project.revision + 1; candidate.updatedAt = new Date().toISOString();
  Object.assign(project, candidate);
}

export function replaceRoadPresetInPlace(
  project: CityProject,
  roadIds: readonly string[],
  presetId: RoadPresetId,
  start = 0,
  end = 1,
  spec?: Partial<RoadSectionSpec>,
  preserveSections = true,
): Set<string> {
  if (!ROAD_PRESETS[presetId]) throw new Error('道路预设不存在。');
  const changed = new Set<string>();
  for (const id of roadIds) {
    const road = editableRoad(project, id);
    assertRange(start, end);
    const expresswayMainline = isExpresswayMainline({ presetId, serviceRoad: road.serviceRoad });
    if (start <= 1e-7 && end >= 1 - 1e-7) {
      const oldPreset = road.presetId;
      const hasSegmented = !!(road.gradeTransitions?.length || road.sectionSpecs?.length);
      if (hasSegmented && preserveSections !== false) {
        road.presetId = presetId;
        road.accessControlled = ['highway', 'expressway', 'ramp'].includes(presetId);
        if (expresswayMainline) { road.bikeWidth = 0; road.sidewalkWidth = 0; }
        for (const item of road.sectionSpecs ?? []) {
          if (item.presetId === oldPreset) {
            item.presetId = presetId;
            item.accessControlled = ['highway', 'expressway', 'ramp'].includes(presetId);
            if (expresswayMainline) { item.bikeWidth = 0; item.sidewalkWidth = 0; }
          }
        }
        for (const gt of road.gradeTransitions ?? []) {
          if (gt.beforePresetId === oldPreset) gt.beforePresetId = presetId;
          if (gt.afterPresetId === oldPreset) gt.afterPresetId = presetId;
        }
      } else {
        road.presetId = presetId; road.lanes = undefined; road.laneWidth = undefined; road.medianType = undefined; road.medianWidth = undefined;
        road.accessControlled = ['highway', 'expressway', 'ramp'].includes(presetId);
        road.bikeWidth = expresswayMainline ? 0 : undefined; road.sidewalkWidth = expresswayMainline ? 0 : undefined; road.shoulderWidth = undefined; road.sectionSpecs = []; road.gradeTransitions = undefined;
        if (spec) Object.assign(road, Object.fromEntries(Object.entries(spec).filter(([key]) => !['id', 'start', 'end'].includes(key))));
        if (expresswayMainline) { road.bikeWidth = 0; road.sidewalkWidth = 0; }
      }
    } else {
      road.sectionSpecs ??= [];
      road.sectionSpecs = road.sectionSpecs.flatMap(item => {
        if (item.end <= start || item.start >= end) return [item];
        return [{ ...item, end: Math.min(start, item.end) }, { ...item, id: planId('spec'), start: Math.max(end, item.start) }].filter(part => part.end - part.start > 1e-7);
      });
      const nextSpec: RoadSectionSpec = { id: planId('spec'), start, end, presetId, transitionLength: 12, ...spec };
      if (expresswayMainline) { nextSpec.bikeWidth = 0; nextSpec.sidewalkWidth = 0; }
      road.sectionSpecs.push(nextSpec);
    }
    changed.add(id);
  }
  return changed;
}

export function applyRoadEdit(project: CityProject, edit: RoadEdit): RoadEditReceipt {
  const receipt: RoadEditReceipt = { roadIds: [], notices: [], createdIds: [] };
  planningTransaction(project, candidate => {
    const changed = new Set<string>();
    if (edit.kind === 'delete-range' || edit.kind === 'split' || edit.kind === 'truncate') {
      const road = editableRoad(candidate, edit.roadId), start = edit.start, end = edit.kind === 'truncate' ? 1 : edit.end ?? edit.start;
      if (edit.kind === 'split') { if (start <= 1e-6 || start >= 1 - 1e-6) throw new Error('请选择道路内部的分割位置。'); }
      else assertRange(start, end);
      const ranges: Array<[number, number]> = edit.kind === 'split' ? [[0, start], [start, 1]] : [[0, start], [end, 1]];
      changed.add(road.id);
      const parts = retainRoadParts(candidate, road, ranges, edit.kind === 'split');
      for (const part of parts) changed.add(part.id);
      receipt.createdIds.push(...parts.filter(part => part.id !== road.id).map(part => part.id));
    } else if (edit.kind === 'replace-preset') {
      for (const id of replaceRoadPresetInPlace(candidate, edit.roadIds, edit.presetId, edit.start ?? 0, edit.end ?? 1, edit.spec, edit.preserveSections ?? true)) {
        changed.add(id);
      }
    } else if (edit.kind === 'parallel') {
      const source = editableRoad(candidate, edit.roadId), original = structuredClone(source), length = planarRoadSample(source).length;
      if (!Number.isFinite(edit.offset) || edit.offset < 2 || edit.offset > 500) throw new Error('道路间距需为 2–500 米。');
      const end = Math.max(0.02, Math.min(1, (edit.length ?? length) / length));
      const offsets = edit.mode === 'divided' ? [-edit.offset] : edit.side === 'both' ? [-edit.offset, edit.offset] : [edit.side === 'left' ? -edit.offset : edit.offset];
      if (edit.mode === 'divided') { source.controls = offsetControls(original, edit.offset / 2, 0, 1, true); source.travelDirection = 'forward'; source.lanes = Math.max(1, Math.floor((original.lanes ?? ROAD_PRESETS[original.presetId].lanes) / 2)); source.medianType = 'none'; source.medianWidth = 0; }
      for (const offset of offsets) {
        const target = structuredClone(edit.mode === 'divided' ? source : original);
        target.id = planId('road'); target.parentRoadId = original.parentRoadId ?? original.id; target.status = 'draft'; target.locked = false;
        // A new independent parallel road must not inherit its source's service identity.
        target.serviceRoad = undefined;
        target.name = `${original.name} ${edit.mode === 'service' ? '辅路' : edit.mode === 'cycle' ? '慢行道' : edit.mode === 'divided' ? '对向幅' : '平行路'}`;
        target.nameRanges = []; target.speedRanges = [];
        target.roadNameId = undefined; target.lightingEnabled=true;target.lightSide='both';target.lightingCustomized=false;target.roadsideTrees=undefined;target.greenBelt=undefined;
        target.controls = offsetControls(edit.mode === 'divided' ? source : original, offset, 0, end, edit.mode === 'divided');
        target.elevationKeys = slicedRoad(original, 0, end, target.id).elevationKeys;
        target.sectionSpecs = slicedRoad(original, 0, end, target.id).sectionSpecs;
        if (edit.mode === 'divided') target.travelDirection = 'reverse';
        if (edit.mode === 'service') {
          const corridorId=source.serviceRoad?.corridorId ?? candidate.expresswayCorridors?.find(c=>c.roadIds.includes(source.id))?.id ?? `corridor:${source.id}`;
          candidate.expresswayCorridors??=[];let corridor=candidate.expresswayCorridors.find(c=>c.id===corridorId);
          if(!corridor){corridor={id:corridorId,name:source.name,roadIds:[source.id],routes:[{id:planId('route'),kind:'main',roadIds:[source.id]}],sharedSections:[]};candidate.expresswayCorridors.push(corridor);}
          target.serviceRoad={corridorId,mainRoadId:source.serviceRoad?.mainRoadId??source.id,side:offset<0?'left':'right'}; target.travelDirection=offset<0?'reverse':'forward';
          setRoadStructure(target,'ground');corridor.roadIds.push(target.id);corridor.routes.push({id:planId('route'),kind:'service',roadIds:[target.id]});
        }
        if (edit.mode === 'service' || edit.mode === 'cycle') {
          target.presetId = edit.presetId ?? (edit.mode === 'cycle' ? 'special' : 'service');
          target.sectionSpecs = []; target.lanes = edit.mode === 'cycle' ? 1 : 2; target.laneWidth = edit.mode === 'cycle' ? 2.5 : undefined;
          target.medianWidth = 0; target.medianType = 'none';
          target.speedLimit = edit.mode === 'cycle' ? 20 : ROAD_PRESETS[target.presetId]?.speed ?? 40;
        }
        if (edit.mode === 'cycle') target.carriagewayUse = 'cycle';
        if (edit.presetId) target.presetId = edit.presetId;
        candidate.roads.push(target);
        candidate.roadAssociations!.push({ id: planId('association'), sourceRoadId: source.id, targetRoadId: target.id, kind: edit.mode,
          offset, start: 0, end, follow: edit.mode!=='service', taperEnds: edit.mode === 'divided', targetGeometry: roadGeometrySignature(target) });
        if (edit.mode === 'divided' && end === 1) for (const roadEnd of ['start', 'end'] as const) candidate.connections.push({ id: planId('connection'), fromRoadId: source.id, fromEnd: roadEnd, toRoadId: target.id, toEnd: roadEnd, explicit: true });
        changed.add(target.id); receipt.createdIds.push(target.id);
      }
      changed.add(source.id);
    } else if (edit.kind === 'section-cuts') {
      const road = editableRoad(candidate, edit.roadId); assertRange(edit.start, edit.end);
      road.sectionCuts = [...new Set([...(road.sectionCuts ?? []), edit.start, edit.end])].filter(t => t > 0 && t < 1).sort((a, b) => a - b);
    } else if (edit.kind === 'disconnect') {
      const road = editableRoad(candidate, edit.roadId), junction = candidate.junctions.find(item => item.id === edit.junctionId);
      if (!junction) throw new Error('路口不存在。');
      if (edit.side) {
        const crossing = candidate.crossings.find(item => junction.crossingIds.includes(item.id) && (item.roadA === road.id || item.roadB === road.id));
        if (!crossing) throw new Error('道路没有连接此路口。');
        const t = crossing.roadA === road.id ? crossing.tA : crossing.tB, inset = (junction.radius * 1.4 + 1) / planarRoadSample(road).length;
        const a = edit.side === 'before' ? Math.max(0, t - inset) : t, b = edit.side === 'after' ? Math.min(1, t + inset) : t;
        changed.add(road.id);
        for (const part of retainRoadParts(candidate, road, [[0, a], [b, 1]], false)) changed.add(part.id);
      } else {
      for (const crossing of candidate.crossings.filter(item => junction.crossingIds.includes(item.id) && (item.roadA === road.id || item.roadB === road.id))) {
        candidate.detachedApproaches!.push({ roadId: road.id, otherRoadId: crossing.roadA === road.id ? crossing.roadB : crossing.roadA, t: crossing.roadA === road.id ? crossing.tA : crossing.tB });
      }
      changed.add(road.id);
      }
    } else if (edit.kind === 'metadata') {
      for (const id of edit.roadIds) { const road = editableRoad(candidate, id); road.role = edit.role; road.environmentStyle = edit.environmentStyle; if (edit.name?.trim()) renameRoadBase(candidate,road,edit.name); }
    } else if (edit.kind === 'regenerate') {
      for (const id of edit.roadIds) { editableRoad(candidate, id); changed.add(id); }
      for (const junction of candidate.junctions) if (!junction.locked && !junction.agentTask && junction.roadIds.some(id => changed.has(id))) junction.geometryKey = undefined;
    } else {
      const road = editableRoad(candidate, edit.roadId), start = edit.start ?? 0, end = edit.end ?? 1; assertRange(start, end);
      if (edit.kind === 'elevation') {
        const a = edit.startY ?? road.controls[0]!.y, b = edit.endY ?? road.controls.at(-1)!.y;
        if (!Number.isFinite(a + b)) throw new Error('高度必须为有限数值。');
        if(road.elevationModel){road.elevationModel.anchors=road.elevationModel.anchors.filter(key=>key.t<start||key.t>end);road.elevationModel.anchors.push({id:planId('anchor'),t:start,height:a},{id:planId('anchor'),t:end,height:b});}
        else {
        const points = roadRangePoints(road, start, end), graded = applyElevationGradient(points, a, b);
        const before = start > 0 ? roadRangePoints(road, 0, start).slice(0, -1) : [], after = end < 1 ? roadRangePoints(road, end, 1).slice(1) : [];
        const manual = { crossings: [] } as unknown as CityProject;
        for (const point of [...before, ...after]) point.y += heightAt(manual, road, nearestT(road, point).t);
        road.controls = [...before, ...graded, ...after].map(point => ({ ...point, y: point.y ?? 0, mode: 'smooth', strength: 0.65 }));
        road.elevationKeys = [];
        for (const connection of candidate.connections.filter(item => item.fromRoadId === road.id || item.toRoadId === road.id)) {
          const otherId = connection.fromRoadId === road.id ? connection.toRoadId : connection.fromRoadId, otherEnd = connection.fromRoadId === road.id ? connection.toEnd : connection.fromEnd;
          const other = candidate.roads.find(item => item.id === otherId); if (!other || other.locked) continue;
          const ownEnd = connection.fromRoadId === road.id ? connection.fromEnd : connection.toEnd;
          other.controls[otherEnd === 'start' ? 0 : other.controls.length - 1]!.y = road.controls[ownEnd === 'start' ? 0 : road.controls.length - 1]!.y - heightAt(candidate, other, otherEnd === 'start' ? 0 : 1);
          changed.add(other.id);
        }
        }
      } else {
        for (let i = 1; i < road.controls.length - 1; i++) { const t = nearestT(road, road.controls[i]!).t; if (t >= start && t <= end) { road.controls[i]!.mode = 'smooth'; road.controls[i]!.strength = 0.65; } }
        if (edit.kind === 'tangent') for (const connection of candidate.connections.filter(item => item.fromRoadId === road.id || item.toRoadId === road.id)) {
          const ownEnd = connection.fromRoadId === road.id ? connection.fromEnd : connection.toEnd, otherId = connection.fromRoadId === road.id ? connection.toRoadId : connection.fromRoadId;
          const otherEnd = connection.fromRoadId === road.id ? connection.toEnd : connection.fromEnd, other = candidate.roads.find(item => item.id === otherId);
          if (!other || other.locked || other.controls.length < 2 || road.controls.length < 2) continue;
          const index = ownEnd === 'start' ? 0 : road.controls.length - 1, near = ownEnd === 'start' ? 1 : road.controls.length - 2;
          const oi = otherEnd === 'start' ? 0 : other.controls.length - 1, on = otherEnd === 'start' ? 1 : other.controls.length - 2;
          const anchor = road.controls[index]!, p = road.controls[near]!, q = other.controls[on]!;
          const length = Math.hypot(q.x - anchor.x, q.z - anchor.z), dx = anchor.x - p.x, dz = anchor.z - p.z, distance = Math.hypot(dx, dz) || 1;
          other.controls[oi] = { ...anchor, mode: 'smooth' }; other.controls[on] = { ...q, x: anchor.x + dx / distance * length, z: anchor.z + dz / distance * length, mode: 'smooth' }; changed.add(other.id);
        }
      }
      changed.add(road.id);
    }
    const synced = syncAssociatedRoads(candidate, changed);
    if (edit.kind === 'replace-preset' && synced.size) {
      const affected = expandAffectedJunctionRoads(candidate, synced);
      rebuildJunctions(candidate, affected);
      rebuildRoadSections(candidate, affected);
      refreshPlanningAnchors(candidate, affected);
    } else if (edit.kind === 'metadata' && synced.size) {
      refreshNamingPaths(candidate);
    } else if (synced.size) {
      rebuildLocalEngineering(candidate, synced, !['delete-range', 'truncate'].includes(edit.kind));
    } else {
      rebuildRoadSections(candidate);
    }
    receipt.roadIds = [...synced]; receipt.notices = candidate.orphanFacilities!.map(item => item.reason);
  });
  return receipt;
}

export function addGuideSign(project: CityProject, roadId: string, targetRoadId: string, t = 0.5): string {
  const road = editableRoad(project, roadId); if (!project.roads.some(item => item.id === targetRoadId)) throw new Error('标志目的道路不存在。');
  const sample = planarRoadSample(road), station = roadStationAt(sample, t * sample.length), right = { x: Math.cos(station.heading), z: Math.sin(station.heading) };
  const id = planId('sign'); project.guideSigns ??= [];
  project.guideSigns.push({ id, roadId, targetRoadId, position: { x: station.point.x + right.x * (roadWidth(roadSpecAt(road, t)) / 2 + 2), y: station.point.y, z: station.point.z + right.z * (roadWidth(roadSpecAt(road, t)) / 2 + 2) }, source: 'manual' }); return id;
}
