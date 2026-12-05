import { findRoundaboutForCrossing, isFullSpanBaseUnit, relativeRoadHeight, terrainHeightAt, unifiedStructureHeightAt } from './RoadElevation';
import { roadWidth } from './presets';
import { roadSpecAt, roadWidthAt } from './RoadSpecifications';
import type { CityProject, ControlPoint, Point, RoadCrossing, RoadPath, RoadSample, RoadStructureUnit, SnapTarget } from './types';

export function sampleControls(controls: readonly ControlPoint[]): Point[] {
  if (controls.length === 0) return [];
  if (controls.length === 1) return [{ ...controls[0]! }];
  const out: Point[] = [];
  const closed=controls.length>3&&Math.hypot(controls[0]!.x-controls.at(-1)!.x,controls[0]!.z-controls.at(-1)!.z)<.01;
  const push = (p: Point) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.01) out.push({ x: p.x, y: p.y ?? 0, z: p.z });
  };
  for (let i = 0; i < controls.length - 1; i++) {
    const p0 = controls[i===0&&closed?controls.length-2:Math.max(0,i-1)]!, p1 = controls[i]!, p2 = controls[i + 1]!, p3 = controls[i+2===controls.length&&closed?1:Math.min(controls.length-1,i+2)]!;
    const distance = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    // A sampled straight span must not triple its control count after every split/edit.
    const straight = p1.mode === 'corner' && p2.mode === 'corner';
    const steps = Math.max(straight ? 1 : 3, Math.min(42, Math.ceil(distance / (straight ? 12 : 3))));
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      if (i > 0 && step === 0) continue;
      if (p1.mode === 'corner' && p2.mode === 'corner') {
        push({ x: p1.x + (p2.x - p1.x) * t, y: (p1.y ?? 0) + ((p2.y ?? 0) - (p1.y ?? 0)) * t, z: p1.z + (p2.z - p1.z) * t });
      } else {
        const tangent = (_a: ControlPoint, _b: ControlPoint, prev: ControlPoint, next: ControlPoint, strength: number) => {
          const dx = (next.x - prev.x) * 0.5 * strength;
          const dz = (next.z - prev.z) * 0.5 * strength;
          return { x: dx, z: dz };
        };
        const s1 = p1.strength || 0.65, s2 = p2.strength || 0.65;
        const m1 = tangent(p1, p2, p0, p2, s1);
        const m2 = tangent(p2, p1, p1, p3, s2);
        const t2 = t * t, t3 = t2 * t;
        const x = (2 * t3 - 3 * t2 + 1) * p1.x + (t3 - 2 * t2 + t) * m1.x + (-2 * t3 + 3 * t2) * p2.x + (t3 - t2) * m2.x;
        const z = (2 * t3 - 3 * t2 + 1) * p1.z + (t3 - 2 * t2 + t) * m1.z + (-2 * t3 + 3 * t2) * p2.z + (t3 - t2) * m2.z;
        const y = (p1.y ?? 0) + ((p2.y ?? 0) - (p1.y ?? 0)) * t;
        push({ x, y, z });
      }
    }
  }
  return out;
}

export function polylineLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
  return length;
}

export function cumulativeT(points: readonly Point[]): { ts: number[]; length: number } {
  const ts = [0];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
    ts.push(length);
  }
  if (length > 0) for (let i = 0; i < ts.length; i++) ts[i] = ts[i]! / length;
  return { ts, length };
}

export type PlanarRoadSample = Pick<RoadSample, 'points' | 't' | 'length'>;
export interface RoadGuideStation { point: Point; heading: number; t: number; distance: number; midpoint: boolean }

interface CachedGeometry extends PlanarRoadSample {
  values: Array<number | string>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}
const geometryCache = new WeakMap<readonly ControlPoint[], CachedGeometry>();
const heightCache = new WeakMap<RoadPath, { geometry: PlanarRoadSample; profile: string; sample: RoadSample }>();

/** A structured clone has identical controls. Share only immutable sampled geometry;
 * controlGeometry still checks every coordinate before reusing it after an edit. */
export function reuseClonedRoadGeometry(source: readonly RoadPath[], target: readonly RoadPath[]): void {
  for (let i = 0; i < source.length; i++) {
    const original = source[i]!, copy = target[i];
    if (!copy || copy.id !== original.id) continue;
    const cached = geometryCache.get(original.controls);
    if (cached) geometryCache.set(copy.controls, cached);
  }
}

function controlGeometry(controls: readonly ControlPoint[]): CachedGeometry {
  const cached = geometryCache.get(controls);
  let unchanged = cached?.values.length === controls.length * 5;
  if (unchanged) for (let i = 0; i < controls.length; i++) {
    const p = controls[i]!, values = cached!.values, k = i * 5;
    if (values[k] !== p.x || values[k + 1] !== (p.y ?? 0) || values[k + 2] !== p.z || values[k + 3] !== p.mode || values[k + 4] !== p.strength) { unchanged = false; break; }
  }
  if (cached && unchanged) return cached;
  const points = sampleControls(controls), cumulative = cumulativeT(points);
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const point of points) { bounds.minX = Math.min(bounds.minX, point.x); bounds.maxX = Math.max(bounds.maxX, point.x); bounds.minZ = Math.min(bounds.minZ, point.z); bounds.maxZ = Math.max(bounds.maxZ, point.z); }
  const result: CachedGeometry = { points, t: cumulative.ts, length: cumulative.length, bounds,
    values: controls.flatMap(p => [p.x, p.y ?? 0, p.z, p.mode, p.strength]) };
  geometryCache.set(controls, result); return result;
}

/** Cached samples are shared read-only; scalar checks also detect in-place edits. */
export function planarRoadSample(road: RoadPath): PlanarRoadSample {
  return controlGeometry(road.controls);
}

export function roadBounds(road: RoadPath) { return controlGeometry(road.controls).bounds; }

export function nearRoadBounds(road: RoadPath, point: Point, padding: number): boolean {
  const bounds = roadBounds(road);
  return point.x + padding >= bounds.minX && point.x - padding <= bounds.maxX && point.z + padding >= bounds.minZ && point.z - padding <= bounds.maxZ;
}

export function roadStationAt(sample: PlanarRoadSample, distance: number): RoadGuideStation {
  const clamped = Math.max(0, Math.min(sample.length, distance)), t = sample.length > 0 ? clamped / sample.length : 0;
  let low = 1, high = Math.max(1, sample.points.length - 1);
  while (low < high) { const mid = (low + high) >>> 1; if (sample.t[mid]! < t) low = mid + 1; else high = mid; }
  const a = sample.points[low - 1] ?? sample.points[0] ?? { x: 0, y: 0, z: 0 }, b = sample.points[low] ?? a;
  const ratio = Math.max(0, Math.min(1, (t - (sample.t[low - 1] ?? 0)) / Math.max(1e-9, (sample.t[low] ?? 1) - (sample.t[low - 1] ?? 0))));
  return { point: { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio, z: a.z + (b.z - a.z) * ratio },
    heading: Math.atan2(b.x - a.x, -(b.z - a.z)), t, distance: clamped, midpoint: Math.abs(clamped - sample.length / 2) < 1e-5 };
}

export function roadGuideInterval(sample: PlanarRoadSample, scale: number): number {
  const target = 32 / Math.max(0.01, scale);
  const interval = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000].find(value => value >= target) ?? 10000;
  return interval * Math.max(1, Math.ceil(sample.length / interval / 1000));
}

export function roadGuideStations(sample: PlanarRoadSample, scale: number): RoadGuideStation[] {
  if (sample.length < 1e-6) return [];
  const interval = roadGuideInterval(sample, scale), distances = [0, sample.length, sample.length / 2];
  for (let distance = interval; distance < sample.length; distance += interval) distances.push(distance);
  return distances.sort((a, b) => a - b).filter((distance, index, list) => !index || distance - list[index - 1]! > 1e-5).map(distance => roadStationAt(sample, distance));
}

export function roadGuideCandidates(sample: PlanarRoadSample, t: number, scale: number): RoadGuideStation[] {
  const interval = roadGuideInterval(sample, scale), nearest = Math.round(t * sample.length / interval) * interval;
  return [nearest - interval, nearest, nearest + interval, sample.length / 2]
    .filter((distance, index, list) => distance > 1e-5 && distance < sample.length - 1e-5 && list.indexOf(distance) === index)
    .map(distance => roadStationAt(sample, distance));
}

export function pointAt(road: RoadPath, t: number): Point {
  const sample = planarRoadSample(road); return roadStationAt(sample, t * sample.length).point;
}

export function pointOnPolyline(points: readonly Point[], t: number): Point {
  if (!points.length) return { x: 0, y: 0, z: 0 };
  if (points.length === 1) return { ...points[0]! };
  const clamped = Math.max(0, Math.min(1, t));
  let total = 0;
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i++) { total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z); lengths.push(total); }
  const target = clamped * total;
  for (let i = 0; i < lengths.length; i++) {
    if (target <= lengths[i]! || i === lengths.length - 1) {
      const start = i === 0 ? 0 : lengths[i - 1]!;
      const span = Math.max(0.001, lengths[i]! - start);
      const ratio = Math.max(0, Math.min(1, (target - start) / span));
      const a = points[i]!, b = points[i + 1]!;
      return { x: a.x + (b.x - a.x) * ratio, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * ratio, z: a.z + (b.z - a.z) * ratio };
    }
  }
  return { ...points[points.length - 1]! };
}

export function tangentAt(road: RoadPath, t: number): { x: number; z: number; angle: number } {
  return tangentOnSample(planarRoadSample(road), t);
}

export function tangentOnSample(sample: PlanarRoadSample, t: number): { x: number; z: number; angle: number } {
  if (sample.points.length < 2) return { x: 0, z: -1, angle: 0 };
  const near = roadStationAt(sample, Math.max(0, t - 0.005) * sample.length).point;
  const far = roadStationAt(sample, Math.min(1, t + 0.005) * sample.length).point;
  const dx = far.x - near.x, dz = far.z - near.z;
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, z: dz / length, angle: Math.atan2(dx, -dz) };
}

function smoothBump(t: number, center: number, half = 0.06, transition = 0.12): number {
  const distance = Math.abs(t - center);
  if (distance <= half) return 1;
  if (distance >= half + transition) return 0;
  const x = (distance - half) / transition;
  return 0.5 * (1 + Math.cos(Math.PI * x));
}

export function heightAt(project: CityProject, road: RoadPath, t: number): number {
  const keys = road.elevationModel || road.elevationKeys.length < 2 ? road.elevationKeys : [...road.elevationKeys].sort((a, b) => a.t - b.t);
  const base=pointOnRoadAt(road,t);
  const structures = structuresFor(project, road.id);
  const hasAnchors = Boolean(road.elevationModel?.anchors?.length);
  const localOverrides = hasAnchors
    ? structures.filter(s => !isFullSpanBaseUnit(s) && (s.manualRelativeHeight !== undefined || s.causes.some(c => c.source === 'road-crossing' || c.source === 'elevation-manual' || c.source === 'railway-crossing' || c.source === 'river-crossing')))
    : [];
  const terrainOffset = hasAnchors || road.elevationModel
    ? (structures.length && !hasAnchors
      ? terrainHeightAt(project, base) + unifiedStructureHeightAt(structures, t, road.elevationModel!.referenceHeight) - base.y
      : localOverrides.length
        ? terrainHeightAt(project, base) + unifiedStructureHeightAt(localOverrides, t, relativeRoadHeight(road, t)) - base.y
        : terrainHeightAt(project, base) + relativeRoadHeight(road, t) - base.y)
    : (structures.length ? unifiedStructureHeightAt(structures, t) : 0);
  return terrainOffset + heightFromProfile(road.elevationModel ? [] : keys, crossingsFor(project, road.id), road.id, t, structures, project.roadStructureExclusions ?? []);
}

function heightFromProfile(
  keys: RoadPath['elevationKeys'],
  crossings: RoadCrossing[],
  roadId: string,
  t: number,
  structures: readonly RoadStructureUnit[] = [],
  exclusions: CityProject['roadStructureExclusions'] = [],
): number {
  let manual = 0;
  if (keys.length) {
    if (t <= keys[0]!.t) manual = keys[0]!.y;
    else if (t >= keys[keys.length - 1]!.t) manual = keys[keys.length - 1]!.y;
    else {
      for (let i = 1; i < keys.length; i++) {
        if (t <= keys[i]!.t) {
          const prev = keys[i - 1]!, next = keys[i]!;
          const ratio = (t - prev.t) / Math.max(1e-6, next.t - prev.t);
          const eased = ratio * ratio * (3 - 2 * ratio);
          manual = prev.y + (next.y - prev.y) * eased;
          break;
        }
      }
    }
  }
  let over = 0, under = 0;
  for (const crossing of crossings) {
    if (crossing.elevationResolved) continue;
    if (crossing.roadA !== roadId && crossing.roadB !== roadId) continue;
    if (structures.some(s => s.causes.some(c => c.source === 'road-crossing' && c.sourceId === crossing.id))) continue;
    if (exclusions?.some(e => e.roadId === roadId && e.causeKey === `crossing:${crossing.id}`)) continue;
    const sideB = crossing.relation==='b-over'||crossing.relation==='b-under';
    const localT = sideB && crossing.roadB===roadId ? crossing.tB : crossing.roadA === roadId ? crossing.tA : crossing.tB;
    const bump = smoothBump(t, localT);
    if (crossing.relation === 'a-over') {
      if (crossing.roadA === roadId) over = Math.max(over, crossing.clearance * bump);
    } else if (crossing.relation === 'b-over') {
      if (crossing.roadB === roadId) over = Math.max(over, crossing.clearance * bump);
    } else if (crossing.relation === 'a-under') {
      if (crossing.roadA === roadId) under = Math.max(under, crossing.clearance * bump);
    } else if (crossing.relation === 'b-under') {
      if (crossing.roadB === roadId) under = Math.max(under, crossing.clearance * bump);
    }
  }
  const edge = Math.min(1, t / 0.025, (1 - t) / 0.025);
  return manual + (over - under) * Math.max(0, Math.min(1, edge));
}

const crossingIndex = new WeakMap<CityProject, { source: RoadCrossing[]; length: number; revision: number; byRoad: Map<string, RoadCrossing[]> }>();
function crossingsFor(project: CityProject, roadId: string): RoadCrossing[] {
  let index = crossingIndex.get(project);
  if (!index || index.source !== project.crossings || index.length !== project.crossings.length || index.revision !== project.revision) {
    const byRoad = new Map<string, RoadCrossing[]>();
    for (const c of project.crossings) for (const id of [c.roadA,c.roadB]) { const values=byRoad.get(id)??[];values.push(c);byRoad.set(id,values); }
    index={source:project.crossings,length:project.crossings.length,revision:project.revision,byRoad};crossingIndex.set(project,index);
  }
  return index.byRoad.get(roadId)??[];
}
const structureIndex = new WeakMap<CityProject, { source: unknown; length: number; revision: number; byRoad: Map<string, NonNullable<CityProject['roadStructures']>> }>();
function structuresFor(project: CityProject, roadId: string): NonNullable<CityProject['roadStructures']> {
  const source = project.roadStructures ?? [];
  if (!source.length) return [];
  let index = structureIndex.get(project);
  if (!index || index.source !== project.roadStructures || index.length !== source.length || index.revision !== project.revision) {
    const byRoad = new Map<string, NonNullable<CityProject['roadStructures']>>();
    for (const s of source) { const values = byRoad.get(s.roadId) ?? []; values.push(s); byRoad.set(s.roadId, values); }
    index = { source: project.roadStructures, length: source.length, revision: project.revision, byRoad };
    structureIndex.set(project, index);
  }
  return index.byRoad.get(roadId) ?? [];
}
export function roadSample(project: CityProject, road: RoadPath): RoadSample {
  const geometry = planarRoadSample(road), crossings = crossingsFor(project, road.id);
  const structures = structuresFor(project, road.id);
  const profile = (!road.elevationKeys.length && !road.elevationModel && !crossings.length && !structures.length)
    ? road.id
    : JSON.stringify([road.id, road.elevationKeys, road.elevationModel, road.elevationModel ? [project.revision, project.terrainBaseElevation] : null, crossings.map(c => [c.roadA, c.roadB, c.tA, c.tB, c.relation, c.clearance, c.elevationResolved]), structures.map(s => [s.id, s.kind, s.startT, s.endT, s.transitionStartT, s.transitionEndT, s.computedRelativeHeight])]);
  const cached = heightCache.get(road);
  if (cached?.geometry === geometry && cached.profile === profile) return cached.sample;
  const keys=[...road.elevationKeys].sort((a,b)=>a.t-b.t);
  let samplePoints = geometry.points;
  let sampleTs = geometry.t;
  const localStructures = structures.filter(s => !isFullSpanBaseUnit(s));
  if ((localStructures.length || road.elevationModel?.anchors?.length) && geometry.length > 10) {
    const mergedTs = [...geometry.t];
    for (const s of localStructures) {
      const spans: Array<[number, number]> = [];
      if (s.startT - s.transitionStartT > 1e-4) spans.push([s.transitionStartT, s.startT]);
      if (s.transitionEndT - s.endT > 1e-4) spans.push([s.endT, s.transitionEndT]);
      if (s.endT - s.startT > 1e-4) spans.push([s.startT, s.endT]);
      for (const [a, b] of spans) {
        const spanMeters = (b - a) * geometry.length;
        const n = Math.min(28, Math.max(4, Math.ceil(spanMeters / 10)));
        for (let k = 0; k <= n; k++) mergedTs.push(a + ((b - a) * k) / n);
      }
    }
    if (road.elevationModel?.anchors?.length) {
      const anchors = [...road.elevationModel.anchors].sort((a, b) => a.t - b.t);
      for (let i = 1; i < anchors.length; i++) {
        const a = anchors[i - 1]!.t, b = anchors[i]!.t;
        if (Math.abs(anchors[i]!.height - anchors[i - 1]!.height) > 0.2 && b - a > 1e-4) {
          const n = Math.min(24, Math.max(4, Math.ceil(((b - a) * geometry.length) / 10)));
          for (let k = 0; k <= n; k++) mergedTs.push(a + ((b - a) * k) / n);
        }
      }
    }
    mergedTs.sort((a, b) => a - b);
    const dedupTs: number[] = [];
    for (const tv of mergedTs) {
      const clamped = Math.max(0, Math.min(1, tv));
      if (!dedupTs.length || clamped - dedupTs[dedupTs.length - 1]! > 2e-4) dedupTs.push(clamped);
    }
    if (dedupTs.at(-1)! < 0.9998) dedupTs.push(1);
    if (dedupTs.length > geometry.t.length) {
      sampleTs = dedupTs;
      samplePoints = dedupTs.map(tv => roadStationAt(geometry, tv * geometry.length).point);
    }
  }
  const sample: RoadSample = { points: samplePoints, t: sampleTs, length: geometry.length,
    ys: samplePoints.map((point, index) => (road.elevationModel || structures.length ? heightAt(project, road, sampleTs[index] ?? 0) : heightFromProfile(keys, crossings, road.id, sampleTs[index] ?? 0)) + (point.y ?? 0)) };
  heightCache.set(road, { geometry, profile, sample }); return sample;
}

export function nameAt(road: RoadPath, t: number, project?: CityProject): string {
  const range = road.nameRanges.find(item => t >= Math.min(item.start, item.end) && t <= Math.max(item.start, item.end));
  if (range) return project?.roadNames?.[range.nameId ?? '']?.primaryText || range.name || road.name;
  const spec = roadSpecAt(road, t);
  return project?.roadNames?.[spec.roadNameId ?? road.roadNameId ?? '']?.primaryText || spec.name || road.name;
}

export function speedAt(road: RoadPath, t: number): number {
  const range = road.speedRanges.find(item => t >= Math.min(item.start, item.end) && t <= Math.max(item.start, item.end));
  if (range) return range.speed;
  return roadSpecAt(road, t).speedLimit ?? road.speedLimit;
}

export function maxGrade(project: CityProject, road: RoadPath): number {
  const sample = roadSample(project, road);
  let grade = 0;
  for (let i = 1; i < sample.points.length; i++) {
    const horizontal = Math.hypot(sample.points[i]!.x - sample.points[i - 1]!.x, sample.points[i]!.z - sample.points[i - 1]!.z);
    if (horizontal > 0.5) grade = Math.max(grade, Math.abs(sample.ys[i]! - sample.ys[i - 1]!) / horizontal * 100);
  }
  return grade;
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point, tolAStart = 0, tolAEnd = 0, tolBStart = 0, tolBEnd = 0): { point: Point; t: number; u: number } | undefined {
  const rX = b.x - a.x, rZ = b.z - a.z, sX = d.x - c.x, sZ = d.z - c.z;
  const denominator = rX * sZ - rZ * sX;
  if (Math.abs(denominator) < 1e-9) return undefined;
  const qX = c.x - a.x, qZ = c.z - a.z;
  const rawT = (qX * sZ - qZ * sX) / denominator;
  const rawU = (qX * rZ - qZ * rX) / denominator;
  if (rawT < -tolAStart || rawT > 1 + tolAEnd || rawU < -tolBStart || rawU > 1 + tolBEnd) return undefined;
  const t = Math.max(0, Math.min(1, rawT));
  const u = Math.max(0, Math.min(1, rawU));
  return { point: { x: a.x + rX * t, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: a.z + rZ * t }, t, u };
}

function endSnapTolerance(p: Point, q: Point): number {
  const len = Math.hypot(q.x - p.x, q.z - p.z);
  return len > 1e-4 ? Math.min(0.02, 0.08 / len) : 0;
}

export function detectCrossings(project: CityProject, road: RoadPath, roads = project.roads): RoadCrossing[] {
  const { points: a, t: aT } = planarRoadSample(road), aBounds = roadBounds(road);
  const results: RoadCrossing[] = [];
  const nearbyJunctions = project.junctions.filter(j =>
    j.point.x >= aBounds.minX - j.radius - 5 && j.point.x <= aBounds.maxX + j.radius + 5
    && j.point.z >= aBounds.minZ - j.radius - 5 && j.point.z <= aBounds.maxZ + j.radius + 5,
  );
  const detachedForRoad = (project.detachedApproaches ?? []).filter(item => item.roadId === road.id || item.otherRoadId === road.id);
  const connectionsWithRoad = new Map<string, typeof project.connections>();
  for (const c of project.connections) {
    if (!c.explicit) continue;
    if (c.fromRoadId === road.id || c.toRoadId === road.id) {
      const otherId = c.fromRoadId === road.id ? c.toRoadId : c.fromRoadId;
      const list = connectionsWithRoad.get(otherId) ?? [];
      list.push(c);
      connectionsWithRoad.set(otherId, list);
    }
  }
  for (const other of [road,...roads.filter(r=>r.id!==road.id)]) {
    const self=other.id===road.id;
    const bBounds = roadBounds(other);
    if (aBounds.maxX + .2 < bBounds.minX || aBounds.minX - .2 > bBounds.maxX || aBounds.maxZ + .2 < bBounds.minZ || aBounds.minZ - .2 > bBounds.maxZ) continue;
    const { points: b, t: bT } = planarRoadSample(other);
    const pairConnections = connectionsWithRoad.get(other.id) ?? [];
    for (let i = 1; i < a.length; i++) {
      const ap = a[i - 1]!, aq = a[i]!, minX = Math.min(ap.x, aq.x), maxX = Math.max(ap.x, aq.x), minZ = Math.min(ap.z, aq.z), maxZ = Math.max(ap.z, aq.z);
      const tolA = endSnapTolerance(ap, aq);
      const tolAStart = i === 1 ? tolA : 0;
      const tolAEnd = i === a.length - 1 ? tolA : 0;
      for (let j = self?i+2:1; j < b.length; j++) {
        const bp = b[j - 1]!, bq = b[j]!;
        if (maxX + 0.1 < Math.min(bp.x, bq.x) || minX - 0.1 > Math.max(bp.x, bq.x) || maxZ + 0.1 < Math.min(bp.z, bq.z) || minZ - 0.1 > Math.max(bp.z, bq.z)) continue;
        const tolB = endSnapTolerance(bp, bq);
        const hit = segmentIntersection(ap, aq, bp, bq, tolAStart, tolAEnd, j === 1 ? tolB : 0, j === b.length - 1 ? tolB : 0);
        if (!hit) continue;
        const tA = (aT[i - 1]! + (aT[i]! - aT[i - 1]!) * hit.t);
        const tB = (bT[j - 1]! + (bT[j]! - bT[j - 1]!) * hit.u);
        if (detachedForRoad.some(item => (item.roadId === road.id && item.otherRoadId === other.id && Math.abs(item.t - tA) < 0.002)
          || (item.roadId === other.id && item.otherRoadId === road.id && Math.abs(item.t - tB) < 0.002))) continue;
        const endA = tA < 1e-6 ? 'start' : tA > 1 - 1e-6 ? 'end' : undefined;
        const endB = tB < 1e-6 ? 'start' : tB > 1 - 1e-6 ? 'end' : undefined;
        if(self&&endA&&endB)continue; // Closed-road seam is continuous pavement, not a junction.
        const junctionIntent=!self&&nearbyJunctions.some(j=>Math.hypot(j.point.x-hit.point.x,j.point.z-hit.point.z)<Math.max(1.5,j.radius*0.2)&&((!!endA&&!j.roadIds.includes(road.id)&&j.roadIds.includes(other.id))||(!!endB&&!j.roadIds.includes(other.id)&&j.roadIds.includes(road.id))));
        if (endA && endB && !junctionIntent && pairConnections.some(connection =>
          (connection.fromRoadId === road.id && connection.fromEnd === endA && connection.toRoadId === other.id && connection.toEnd === endB)
          || (connection.toRoadId === road.id && connection.toEnd === endA && connection.fromRoadId === other.id && connection.fromEnd === endB)
        )) continue;
        if (results.some(item => item.roadB === other.id && Math.hypot(item.point.x - hit.point.x, item.point.z - hit.point.z) < 5)) continue;
        const inRoundabout = Boolean(findRoundaboutForCrossing(project, { roadA: road.id, roadB: other.id, point: hit.point }));
        const yA = pointAt(road, tA).y + heightAt(project, road, tA);
        const yB = pointAt(other, tB).y + heightAt(project, other, tB);
        const delta = yA - yB;
        const separated = !inRoundabout && Math.abs(delta) >= 1.2;
        const groundY = project.terrainBaseElevation ?? 0;
        const lowerIsTunnel = separated && (delta > 0
          ? (other.elevationModel?.structure === 'tunnel' || yB <= groundY - 1.2) && yA <= groundY + 1.2
          : (road.elevationModel?.structure === 'tunnel' || yA <= groundY - 1.2) && yB <= groundY + 1.2);
        const relation = !separated ? 'same'
          : lowerIsTunnel ? (delta > 0 ? 'b-under' : 'a-under')
            : (delta > 0 ? 'a-over' : 'b-over');
        const kind = !separated ? 'same-level' : lowerIsTunnel ? 'underpass' : 'overpass';
        results.push({
          connectionIntent: junctionIntent && !separated ? 'junction-endpoint' : undefined,
          elevationResolved: separated, decision: separated ? 'separate' : 'flat',
          id: `cross:${road.id}:${other.id}:${Math.round(tA * 1000)}:${Math.round(tB * 1000)}`,
          roadA: road.id, roadB: other.id, point: { ...hit.point, y: hit.point.y + heightAt(project, road, tA) }, tA, tB,
          relation, clearance: separated ? Math.abs(delta) : 6, kind,
        });
      }
    }
    if(self)continue;
    for (const connection of pairConnections) {
      const direct = connection.fromRoadId === road.id && connection.toRoadId === other.id;
      const reverse = connection.toRoadId === road.id && connection.fromRoadId === other.id;
      if (!direct && !reverse) continue;
      const tA = (direct ? connection.fromEnd : connection.toEnd) === 'start' ? 0 : 1;
      const tB = (direct ? connection.toEnd : connection.fromEnd) === 'start' ? 0 : 1;
      const p = a[tA === 0 ? 0 : a.length - 1], q = b[tB === 0 ? 0 : b.length - 1];
      if (!p || !q || Math.hypot(p.x-q.x,p.y+heightAt(project,road,tA)-q.y-heightAt(project,other,tB),p.z-q.z)>.2)continue;
      if (results.some(item => item.roadB === other.id && Math.hypot(item.point.x - p.x, item.point.z - p.z) < 5)) continue;
      results.push({ id: `cross:connection:${connection.id}`, roadA: road.id, roadB: other.id, point: { ...p,y:p.y+heightAt(project,road,tA) }, tA, tB, relation: 'same', clearance: 6, kind: 'same-level' });
    }
  }
  return results;
}

export function nearestSnap(project: CityProject, world: Point, tolerance: number, excludeRoadId?: string, guideScale?: number): SnapTarget | undefined {
  let best: SnapTarget | undefined;
  let guide: SnapTarget | undefined;
  for(const junction of project.junctions){
    const distance=Math.hypot(world.x-junction.point.x,world.z-junction.point.z);
    if(distance>Math.min(tolerance*.75,junction.radius+6)||best&&distance>=best.distance)continue;
    const approach=junction.approaches.find(a=>a.roadId!==excludeRoadId);
    const fallbackRoadId=approach?.roadId??junction.roadIds.find(id=>id!==excludeRoadId);
    const road=project.roads.find(r=>r.id===fallbackRoadId);
    const t=approach?.t??(road?nearestT(road,junction.point).t:0);
    if(road)best={roadId:road.id,roadName:road.name,kind:'junction',junctionId:junction.id,t,point:{...junction.point},distance};
  }
  if(best?.kind==='junction')return best;
  for (const road of project.roads) {
    if (road.id === excludeRoadId) continue;
    if (!nearRoadBounds(road, world, tolerance)) continue;
    const { points, t: ts, length } = planarRoadSample(road);
    if (!points.length) continue;
    const start = points[0]!, end = points[points.length - 1]!;
    for (const [endKey, point] of [['start', start], ['end', end]] as const) {
      const distance = Math.hypot(world.x - point.x, world.z - point.z);
      if (distance <= tolerance && (!best || distance < best.distance)) {
        best = { roadId: road.id, kind: 'endpoint', end: endKey, point: { ...point }, t: endKey === 'start' ? 0 : 1, roadName: road.name, distance };
      }
    }
    if (best?.kind === 'endpoint' && best.distance < tolerance * 0.4) continue;
    let localT = 0, localDistance = Infinity;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-9) continue;
      const ratio = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.z - a.z) * dz) / lengthSq));
      const point = { x: a.x + dx * ratio, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * ratio, z: a.z + dz * ratio };
      const distance = Math.hypot(world.x - point.x, world.z - point.z);
      const t = (ts[i - 1] ?? 0) + ((ts[i] ?? 1) - (ts[i - 1] ?? 0)) * ratio;
      if (distance < localDistance) { localDistance = distance; localT = t; }
      if (distance <= tolerance && (!best || distance < best.distance)) {
        best = { roadId: road.id, kind: 'centerline', point, t, roadName: road.name, distance };
      }
    }
    if (guideScale !== undefined && localDistance <= tolerance) for (const station of roadGuideCandidates({ points, t: ts, length }, localT, guideScale)) {
      const distance = Math.hypot(world.x - station.point.x, world.z - station.point.z);
      if (distance <= tolerance * 0.6 && (!guide || distance < guide.distance)) {
        guide = { roadId: road.id, kind: 'station', point: station.point, t: station.t, roadName: road.name, distance,
          stationDistance: station.distance, midpoint: station.midpoint };
      }
    }
  }
  return best?.kind === 'endpoint' && best.distance <= tolerance * 0.65 ? best : guide ?? best;
}

export function hitRoad(project: CityProject, world: Point, extraTolerance = 6, preferredRoadId?: string): { road: RoadPath; t: number; distance: number } | undefined {
  let best: { road: RoadPath; t: number; distance: number } | undefined;
  let bestScore = Infinity;
  for (const road of project.roads) {
    let maxWidth = roadWidth(road);
    for (const spec of road.sectionSpecs ?? []) maxWidth = Math.max(maxWidth, roadWidth(roadSpecAt(road, (spec.start + spec.end) / 2)));
    if (!nearRoadBounds(road, world, maxWidth / 2 + extraTolerance)) continue;
    const { points, t: ts, length } = planarRoadSample(road);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-9) continue;
      const ratio = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.z - a.z) * dz) / lengthSq));
      const px = a.x + dx * ratio, pz = a.z + dz * ratio;
      const distance = Math.hypot(world.x - px, world.z - pz);
      const localT = (ts[i - 1] ?? 0) + ((ts[i] ?? 1) - (ts[i - 1] ?? 0)) * ratio;
      const width = road.sectionSpecs?.length ? roadWidthAt(road, localT, length) : roadWidth(road);
      const score = distance - (road.id === preferredRoadId ? Math.min(1, extraTolerance * .2) : 0);
      if (distance <= width / 2 + extraTolerance && score < bestScore) {
        const t = (ts[i - 1] ?? 0) + ((ts[i] ?? 1) - (ts[i - 1] ?? 0)) * ratio;
        best = { road, t, distance };
        bestScore = score;
      }
    }
  }
  return best;
}

export function pointOnRoadAt(road: RoadPath, t: number): Point {
  return pointAt(road, t);
}

export function nearestT(road: RoadPath, world: Point): { t: number; distance: number; point: Point } {
  const { points, t: ts } = planarRoadSample(road);
  let best = { t: 0, distance: Infinity, point: points[0] ?? { x: 0, y: 0, z: 0 } };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-9) continue;
    const ratio = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.z - a.z) * dz) / lengthSq));
    const point = { x: a.x + dx * ratio, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * ratio, z: a.z + dz * ratio };
    const distance = Math.hypot(world.x - point.x, world.z - point.z);
    if (distance < best.distance) best = { t: (ts[i - 1] ?? 0) + ((ts[i] ?? 1) - (ts[i - 1] ?? 0)) * ratio, distance, point };
  }
  return best;
}

export function roadTotalWidth(road: RoadPath): number {
  return roadWidth(road);
}

export function crossingKindLabel(kind: RoadCrossing['kind']): string {
  return kind === 'bridge' ? '桥梁上跨' : kind === 'tunnel' ? '隧道下穿' : kind === 'culvert' ? '涵洞下穿' : kind === 'overpass' ? '上跨' : kind === 'underpass' ? '下穿' : kind === 'agent' ? '交给 Agent' : '同层';
}
