import type { CityPoint } from '../world/city/CityMapData';
import { probePolyline } from './SpatialIndex';
import type { BaseMapModel, NodeMode, Projection, RoadView, SnapRef } from './types';

export function clonePoint(point: CityPoint): CityPoint {
  return { x: point.x, y: point.y ?? 0, z: point.z };
}

export function normalizeModes(controls: readonly CityPoint[], modes?: readonly NodeMode[]): NodeMode[] {
  return controls.map((_, index) => modes?.[index] ?? 'corner');
}

export function normalizeStrength(controls: readonly CityPoint[], strength?: readonly number[]): number[] {
  return controls.map((_, index) => Math.max(0, Math.min(1, strength?.[index] ?? 0.65)));
}

/** Piecewise cubic through user control points. A smooth node uses a
 * Catmull-Rom-style tangent; a corner node keeps its adjacent segments straight.
 * This makes click = sharp bend, drag = natural curve without Bezier parameters. */
export function sampleControls(controls: readonly CityPoint[], modes?: readonly NodeMode[], strength?: readonly number[]): CityPoint[] {
  if (controls.length < 2) return controls.map(clonePoint);
  const nodeModes = normalizeModes(controls, modes);
  const nodeStrength = normalizeStrength(controls, strength);
  if (!nodeModes.some(mode => mode === 'smooth')) return controls.map(clonePoint);
  const result: CityPoint[] = [];
  for (let index = 0; index < controls.length - 1; index++) {
    const p1 = controls[index]!, p2 = controls[index + 1]!;
    const p0 = controls[index - 1] ?? p1, p3 = controls[index + 2] ?? p2;
    const smooth1 = nodeModes[index] === 'smooth', smooth2 = nodeModes[index + 1] === 'smooth';
    const tangent1 = smooth1
      ? { x: (p2.x - p0.x) / 2 * nodeStrength[index]!, z: (p2.z - p0.z) / 2 * nodeStrength[index]!, y: ((p2.y ?? 0) - (p0.y ?? 0)) / 2 * nodeStrength[index]! }
      : { x: (p2.x - p1.x) / 3, z: (p2.z - p1.z) / 3, y: ((p2.y ?? 0) - (p1.y ?? 0)) / 3 };
    const tangent2 = smooth2
      ? { x: (p3.x - p1.x) / 2 * nodeStrength[index + 1]!, z: (p3.z - p1.z) / 2 * nodeStrength[index + 1]!, y: ((p3.y ?? 0) - (p1.y ?? 0)) / 2 * nodeStrength[index + 1]! }
      : { x: (p2.x - p1.x) / 3, z: (p2.z - p1.z) / 3, y: ((p2.y ?? 0) - (p1.y ?? 0)) / 3 };
    const c1 = { x: p1.x + tangent1.x / 3, y: (p1.y ?? 0) + tangent1.y / 3, z: p1.z + tangent1.z / 3 };
    const c2 = { x: p2.x - tangent2.x / 3, y: (p2.y ?? 0) - tangent2.y / 3, z: p2.z - tangent2.z / 3 };
    const horizontal = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const steps = Math.max(2, Math.min(32, Math.ceil(horizontal / 4)));
    for (let step = 0; step < steps; step++) {
      const t = step / steps, u = 1 - t;
      const x = u * u * u * p1.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p2.x;
      const z = u * u * u * p1.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * p2.z;
      const y = u * u * u * (p1.y ?? 0) + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * (p2.y ?? 0);
      result.push({ x, y, z });
    }
  }
  result.push(clonePoint(controls.at(-1)!));
  return result;
}

export interface NearestControl {
  index: number;
  t: number;
  distance: number;
  point: CityPoint;
}

export function nearestControlSegment(controls: readonly CityPoint[], x: number, z: number): NearestControl | undefined {
  let best: NearestControl | undefined;
  for (let index = 1; index < controls.length; index++) {
    const a = controls[index - 1]!, b = controls[index]!;
    const dx = b.x - a.x, dz = b.z - a.z, lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
    const px = a.x + dx * t, pz = a.z + dz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (best && distance >= best.distance) continue;
    best = {
      index, t, distance,
      point: { x: px, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: pz },
    };
  }
  return best;
}

export function insertControl(controls: readonly CityPoint[], modes: readonly NodeMode[], strength: readonly number[], index: number, point: CityPoint): { controls: CityPoint[]; modes: NodeMode[]; strength: number[] } {
  const nextControls = controls.map(clonePoint);
  nextControls.splice(index, 0, clonePoint(point));
  const nextModes = normalizeModes(controls, modes);
  nextModes.splice(index, 0, index === 0 || index >= nextControls.length - 1 ? 'corner' : 'smooth');
  const nextStrength = normalizeStrength(controls, strength);
  nextStrength.splice(index, 0, 0.65);
  return { controls: nextControls, modes: nextModes, strength: nextStrength };
}

export function removeControl(controls: readonly CityPoint[], modes: readonly NodeMode[], strength: readonly number[], index: number): { controls: CityPoint[]; modes: NodeMode[]; strength: number[] } | undefined {
  if (controls.length <= 2) return undefined;
  const nextControls = controls.map(clonePoint);
  nextControls.splice(index, 1);
  const nextModes = normalizeModes(controls, modes);
  nextModes.splice(index, 1);
  const nextStrength = normalizeStrength(controls, strength);
  nextStrength.splice(index, 1);
  return { controls: nextControls, modes: nextModes, strength: nextStrength };
}

export function applyElevationGradient(controls: readonly CityPoint[], startY: number, endY: number): CityPoint[] {
  if (!controls.length) return [];
  if (controls.length === 1) return [{ ...clonePoint(controls[0]!), y: startY }];
  const stations: number[] = [0];
  for (let index = 1; index < controls.length; index++) {
    stations.push(stations[index - 1]! + Math.hypot(controls[index]!.x - controls[index - 1]!.x, controls[index]!.z - controls[index - 1]!.z));
  }
  const total = stations.at(-1) || 1;
  return controls.map((point, index) => ({ ...clonePoint(point), y: startY + (endY - startY) * (stations[index]! / total) }));
}

export function maxGrade(controls: readonly CityPoint[]): { grade: number; index: number } {
  let grade = 0, index = 0;
  for (let i = 1; i < controls.length; i++) {
    const horizontal = Math.hypot(controls[i]!.x - controls[i - 1]!.x, controls[i]!.z - controls[i - 1]!.z);
    if (horizontal < 0.5) continue;
    const current = Math.abs((controls[i]!.y ?? 0) - (controls[i - 1]!.y ?? 0)) / horizontal * 100;
    if (current > grade) { grade = current; index = i; }
  }
  return { grade, index };
}

export interface SnapResult extends SnapRef {
  label: string;
  roadName: string;
  priority: number;
  distance: number;
}

function pointDistance(a: CityPoint, x: number, z: number): number {
  return Math.hypot(a.x - x, a.z - z);
}

/** Endpoint and node snaps win over centreline snaps. The caller supplies a
 * screen-space tolerance converted to world metres. */
export function nearestSnap(base: BaseMapModel, projection: Projection, x: number, z: number, tolerance: number, excludeRoadId?: string): SnapResult | undefined {
  const candidates = new Map<string, RoadView>();
  for (const ordinal of base.index.candidates(x, z, tolerance + 20)) {
    const baseRoad = base.roads[ordinal];
    if (!baseRoad) continue;
    const view = projection.roadById.get(baseRoad.road.id);
    if (view && view.status !== 'deleted') candidates.set(view.id, view);
  }
  for (const road of projection.roads) if (road.status === 'added' || road.geometryChanged) candidates.set(road.id, road);
  if (excludeRoadId) candidates.delete(excludeRoadId);
  let best: SnapResult | undefined;
  const consider = (result: SnapResult) => {
    const score = result.priority * 10000 + result.distance;
    const bestScore = best ? best.priority * 10000 + best.distance : Infinity;
    if (score < bestScore) best = result;
  };
  for (const view of candidates.values()) {
    const name = view.name || view.id;
    const controls = view.controls;
    for (const [index, point] of controls.entries()) {
      const distance = pointDistance(point, x, z);
      if (distance > tolerance) continue;
      const isStart = index === 0, isEnd = index === controls.length - 1;
      consider({
        nodeIndex: -1, kind: isStart || isEnd ? 'endpoint' : 'node', point: clonePoint(point), y: point.y ?? 0,
        roadId: view.id, end: isStart ? 'start' : isEnd ? 'end' : undefined, node: index,
        label: isStart ? '起点' : isEnd ? '终点' : `节点 ${index}`, roadName: name,
        priority: isStart || isEnd ? 0 : 1, distance,
      });
    }
    const probe = probePolyline(view.points, x, z);
    if (probe && probe.distance <= tolerance) {
      const projected = nearestControlSegment(view.points, x, z);
      if (projected) consider({
        nodeIndex: -1, kind: 'centerline', point: projected.point, y: projected.point.y ?? probe.y,
        roadId: view.id, label: '道路中心线', roadName: name, priority: 3, distance: probe.distance,
      });
    }
  }
  if (!excludeRoadId) for (const junction of base.junctions) {
    const distance = pointDistance(junction.junction.position, x, z);
    if (distance > tolerance) continue;
    consider({
      nodeIndex: -1, kind: 'junction', point: clonePoint(junction.junction.position), y: junction.junction.position.y ?? 0,
      roadId: undefined, label: `路口 ${junction.junction.id}`, roadName: junction.junction.id, priority: 2, distance,
    });
  }
  return best;
}

export interface CrossingHit {
  point: CityPoint;
  newY: number;
  otherY: number;
  otherRoadId: string;
  otherRoadName: string;
  sameElevation: boolean;
}

function segmentIntersection(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): { t: number; u: number } | undefined {
  const rX = bx - ax, rZ = bz - az, sX = dx - cx, sZ = dz - cz;
  const denominator = rX * sZ - rZ * sX;
  if (Math.abs(denominator) < 1e-9) return undefined;
  const qpx = cx - ax, qpz = cz - az;
  const t = (qpx * sZ - qpz * sX) / denominator;
  const u = (qpx * rZ - qpz * rX) / denominator;
  if (t < 0.02 || t > 0.98 || u < 0.02 || u > 0.98) return undefined;
  return { t, u };
}

export function detectCrossings(roadId: string, points: readonly CityPoint[], base: BaseMapModel, projection: Projection): CrossingHit[] {
  if (points.length < 2) return [];
  const candidateIds = new Set<string>();
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.min(24, Math.ceil(length / 20)));
    for (let step = 0; step < steps; step++) {
      const t = (step + 0.5) / steps;
      const midX = a.x + (b.x - a.x) * t, midZ = a.z + (b.z - a.z) * t;
      for (const ordinal of base.index.candidates(midX, midZ, 30)) {
        const road = base.roads[ordinal];
        if (road) candidateIds.add(road.road.id);
      }
    }
  }
  for (const road of projection.roads) if (road.status === 'added' || road.geometryChanged) candidateIds.add(road.id);
  candidateIds.delete(roadId);
  const hits = new Map<string, CrossingHit>();
  for (const otherId of candidateIds) {
    const other = projection.roadById.get(otherId);
    if (!other || other.status === 'deleted') continue;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      for (let j = 1; j < other.points.length; j++) {
        const c = other.points[j - 1]!, d = other.points[j]!;
        const hit = segmentIntersection(a.x, a.z, b.x, b.z, c.x, c.z, d.x, d.z);
        if (!hit) continue;
        const x = a.x + (b.x - a.x) * hit.t, z = a.z + (b.z - a.z) * hit.t;
        const newY = (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * hit.t;
        const otherY = (c.y ?? 0) + ((d.y ?? 0) - (c.y ?? 0)) * hit.u;
        const key = `${otherId}:${Math.round(x / 2)}:${Math.round(z / 2)}`;
        if (hits.has(key)) continue;
        hits.set(key, {
          point: { x, y: (newY + otherY) / 2, z }, newY, otherY,
          otherRoadId: otherId, otherRoadName: other.name || otherId,
          sameElevation: Math.abs(newY - otherY) <= 1.2,
        });
      }
    }
  }
  return [...hits.values()].sort((a, b) => Math.hypot(a.point.x - points[0]!.x, a.point.z - points[0]!.z) - Math.hypot(b.point.x - points[0]!.x, b.point.z - points[0]!.z));
}

export function crossingDefaultMode(hit: CrossingHit): 'at-grade' | 'grade-separated' | 'agent' {
  return hit.sameElevation ? 'at-grade' : 'grade-separated';
}

export function roadPointLabel(point: CityPoint): string {
  return `X ${point.x.toFixed(1)} · Z ${point.z.toFixed(1)} · Y ${(point.y ?? 0).toFixed(2)} m`;
}

export function isNearRoad(point: CityPoint, road: RoadView, tolerance: number): boolean {
  const probe = probePolyline(road.points, point.x, point.z);
  return !!probe && probe.distance <= tolerance;
}
