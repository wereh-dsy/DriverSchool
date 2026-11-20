import { roadWidth } from './presets';
import type { CityProject, ControlPoint, Point, RoadCrossing, RoadPath, RoadSample, SnapTarget } from './types';

export function sampleControls(controls: readonly ControlPoint[]): Point[] {
  if (controls.length === 0) return [];
  if (controls.length === 1) return [{ ...controls[0]! }];
  const out: Point[] = [];
  const push = (p: Point) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.01) out.push({ x: p.x, y: p.y ?? 0, z: p.z });
  };
  for (let i = 0; i < controls.length - 1; i++) {
    const p0 = controls[Math.max(0, i - 1)]!, p1 = controls[i]!, p2 = controls[i + 1]!, p3 = controls[Math.min(controls.length - 1, i + 2)]!;
    const distance = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const steps = Math.max(3, Math.min(42, Math.ceil(distance / 3)));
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

export function pointAt(road: RoadPath, t: number): Point {
  const points = sampleControls(road.controls);
  return pointOnPolyline(points, t);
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
  const points = sampleControls(road.controls);
  if (points.length < 2) return { x: 0, z: -1, angle: 0 };
  const near = pointOnPolyline(points, Math.max(0, t - 0.005));
  const far = pointOnPolyline(points, Math.min(1, t + 0.005));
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
  let manual = 0;
  const keys = [...road.elevationKeys].sort((a, b) => a.t - b.t);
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
  for (const crossing of project.crossings) {
    if (crossing.roadA !== road.id && crossing.roadB !== road.id) continue;
    const localT = crossing.roadA === road.id ? crossing.tA : crossing.tB;
    const bump = smoothBump(t, localT);
    if (crossing.relation === 'a-over') {
      if (crossing.roadA === road.id) over = Math.max(over, crossing.clearance * bump);
    } else if (crossing.relation === 'b-over') {
      if (crossing.roadB === road.id) over = Math.max(over, crossing.clearance * bump);
    } else if (crossing.relation === 'a-under') {
      if (crossing.roadA === road.id) under = Math.max(under, crossing.clearance * bump);
    } else if (crossing.relation === 'b-under') {
      if (crossing.roadB === road.id) under = Math.max(under, crossing.clearance * bump);
    }
  }
  const edge = Math.min(1, t / 0.025, (1 - t) / 0.025);
  return (manual + over - under) * Math.max(0, Math.min(1, edge));
}

export function roadSample(project: CityProject, road: RoadPath): RoadSample {
  const points = sampleControls(road.controls);
  const { ts, length } = cumulativeT(points);
  return { points, ys: points.map((point, index) => heightAt(project, road, ts[index] ?? 0) + (point.y ?? 0)), t: ts, length };
}

export function nameAt(road: RoadPath, t: number): string {
  const range = road.nameRanges.find(item => t >= Math.min(item.start, item.end) && t <= Math.max(item.start, item.end));
  return range?.name || road.name;
}

export function speedAt(road: RoadPath, t: number): number {
  const range = road.speedRanges.find(item => t >= Math.min(item.start, item.end) && t <= Math.max(item.start, item.end));
  return range?.speed ?? road.speedLimit;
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

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): { point: Point; t: number; u: number } | undefined {
  const rX = b.x - a.x, rZ = b.z - a.z, sX = d.x - c.x, sZ = d.z - c.z;
  const denominator = rX * sZ - rZ * sX;
  if (Math.abs(denominator) < 1e-9) return undefined;
  const qX = c.x - a.x, qZ = c.z - a.z;
  const t = (qX * sZ - qZ * sX) / denominator;
  const u = (qX * rZ - qZ * rX) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return undefined;
  return { point: { x: a.x + rX * t, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: a.z + rZ * t }, t, u };
}

export function detectCrossings(project: CityProject, road: RoadPath, roads = project.roads): RoadCrossing[] {
  const a = sampleControls(road.controls);
  const aT = cumulativeT(a).ts;
  const results: RoadCrossing[] = [];
  for (const other of roads) {
    if (other.id === road.id) continue;
    const b = sampleControls(other.controls);
    const bT = cumulativeT(b).ts;
    for (let i = 1; i < a.length; i++) {
      for (let j = 1; j < b.length; j++) {
        const hit = segmentIntersection(a[i - 1]!, a[i]!, b[j - 1]!, b[j]!);
        if (!hit) continue;
        const tA = (aT[i - 1]! + (aT[i]! - aT[i - 1]!) * hit.t);
        const tB = (bT[j - 1]! + (bT[j]! - bT[j - 1]!) * hit.u);
        if (tA < 0.015 || tA > 0.985 || tB < 0.015 || tB > 0.985) continue;
        if (results.some(item => item.roadB === other.id && Math.hypot(item.point.x - hit.point.x, item.point.z - hit.point.z) < 5)) continue;
        results.push({
          id: `cross:${road.id}:${other.id}:${Math.round(tA * 1000)}:${Math.round(tB * 1000)}`,
          roadA: road.id, roadB: other.id, point: hit.point, tA, tB,
          relation: 'same', clearance: 6, kind: 'same-level',
        });
      }
    }
  }
  return results;
}

export function nearestSnap(project: CityProject, world: Point, tolerance: number, excludeRoadId?: string): SnapTarget | undefined {
  let best: SnapTarget | undefined;
  for (const road of project.roads) {
    if (road.id === excludeRoadId) continue;
    const points = sampleControls(road.controls);
    const { ts } = cumulativeT(points);
    const start = points[0]!, end = points[points.length - 1]!;
    for (const [endKey, point] of [['start', start], ['end', end]] as const) {
      const distance = Math.hypot(world.x - point.x, world.z - point.z);
      if (distance <= tolerance && (!best || distance < best.distance)) {
        best = { roadId: road.id, kind: 'endpoint', end: endKey, point: { ...point }, t: endKey === 'start' ? 0 : 1, roadName: road.name, distance };
      }
    }
    if (best?.kind === 'endpoint' && best.distance < tolerance * 0.4) continue;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-9) continue;
      const ratio = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.z - a.z) * dz) / lengthSq));
      const point = { x: a.x + dx * ratio, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * ratio, z: a.z + dz * ratio };
      const distance = Math.hypot(world.x - point.x, world.z - point.z);
      if (distance <= tolerance && (!best || distance < best.distance)) {
        const t = (ts[i - 1] ?? 0) + ((ts[i] ?? 1) - (ts[i - 1] ?? 0)) * ratio;
        best = { roadId: road.id, kind: 'centerline', point, t, roadName: road.name, distance };
      }
    }
  }
  return best;
}

export function hitRoad(project: CityProject, world: Point, extraTolerance = 6): { road: RoadPath; t: number; distance: number } | undefined {
  let best: { road: RoadPath; t: number; distance: number } | undefined;
  for (const road of project.roads) {
    const points = sampleControls(road.controls);
    const { ts } = cumulativeT(points);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-9) continue;
      const ratio = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.z - a.z) * dz) / lengthSq));
      const px = a.x + dx * ratio, pz = a.z + dz * ratio;
      const distance = Math.hypot(world.x - px, world.z - pz);
      const width = roadWidth(road);
      if (distance <= width / 2 + extraTolerance && (!best || distance < best.distance)) {
        const t = (ts[i - 1] ?? 0) + ((ts[i] ?? 1) - (ts[i - 1] ?? 0)) * ratio;
        best = { road, t, distance };
      }
    }
  }
  return best;
}

export function pointOnRoadAt(road: RoadPath, t: number): Point {
  return pointOnPolyline(sampleControls(road.controls), t);
}

export function nearestT(road: RoadPath, world: Point): { t: number; distance: number; point: Point } {
  const points = sampleControls(road.controls);
  const { ts } = cumulativeT(points);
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
