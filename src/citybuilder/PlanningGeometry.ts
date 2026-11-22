import { pointSegmentDistance } from '../citymap/SpatialIndex';
import type { Point, RegionSelection } from './types';

let sequence = 0;
export const planId = (prefix: string): string => `${prefix}:${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}`}`;
export const lerpPoint = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
export function geometrySignature(value: unknown): string {
  let hash = 2166136261;
  for (const char of JSON.stringify(value)) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16);
}
export function boundsOf(points: readonly Point[]) {
  return { minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)), minZ: Math.min(...points.map(p => p.z)), maxZ: Math.max(...points.map(p => p.z)) };
}
export function pointInRegion(point: Point, polygon: readonly Point[], epsilon = 0.02): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j]!, b = polygon[i]!;
    if (pointSegmentDistance(point.x, point.z, a.x, a.z, b.x, b.z) <= epsilon) return true;
    if ((a.z > point.z) !== (b.z > point.z) && point.x < (b.x - a.x) * (point.z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
export function segmentCut(a: Point, b: Point, c: Point, d: Point): number | undefined {
  const rx = b.x - a.x, rz = b.z - a.z, sx = d.x - c.x, sz = d.z - c.z, denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-10) return undefined;
  const x = c.x - a.x, z = c.z - a.z, t = (x * sz - z * sx) / denominator, u = (x * rz - z * rx) / denominator;
  return t >= -1e-8 && t <= 1 + 1e-8 && u >= -1e-8 && u <= 1 + 1e-8 ? Math.max(0, Math.min(1, t)) : undefined;
}
export function regionSelection(kind: RegionSelection['kind'], boundary: Point[]): RegionSelection {
  const points = boundary.filter((p, i) => !i || Math.hypot(p.x - boundary[i - 1]!.x, p.z - boundary[i - 1]!.z) > 0.05).map(p => ({ ...p, y: p.y ?? 0 }));
  if (points.length > 2 && Math.hypot(points[0]!.x - points.at(-1)!.x, points[0]!.z - points.at(-1)!.z) < 0.05) points.pop();
  if (points.length < 3 || points.some(p => !Number.isFinite(p.x + p.y + p.z))) throw new Error('区域至少需要三个有效边界点。');
  const area = Math.abs(points.reduce((sum, p, i) => { const n = points[(i + 1) % points.length]!; return sum + p.x * n.z - n.x * p.z; }, 0)) / 2;
  if (area < 1) throw new Error('所选区域面积过小。');
  for (let i = 0; i < points.length; i++) for (let j = i + 2; j < points.length; j++) {
    if (i === 0 && j === points.length - 1) continue;
    if (segmentCut(points[i]!, points[(i + 1) % points.length]!, points[j]!, points[(j + 1) % points.length]!) !== undefined) throw new Error('区域边界不能自相交，请重新圈选。');
  }
  return { id: planId('region'), kind, boundary: points };
}
export function clipPolyline(points: readonly Point[], polygon: readonly Point[], keepInside = true): Point[][] {
  const pieces: Point[][] = []; let current: Point[] = [];
  const finish = () => { if (current.length >= 2) pieces.push(current); current = []; };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const cuts = [0, 1, ...polygon.flatMap((c, j) => { const t = segmentCut(a, b, c, polygon[(j + 1) % polygon.length]!); return t === undefined ? [] : [t]; })].sort((x, y) => x - y)
      .filter((t, j, list) => !j || t - list[j - 1]! > 1e-8);
    for (let j = 1; j < cuts.length; j++) {
      const lo = cuts[j - 1]!, hi = cuts[j]!;
      if (pointInRegion(lerpPoint(a, b, (lo + hi) / 2), polygon) !== keepInside) { finish(); continue; }
      const p = lerpPoint(a, b, lo), q = lerpPoint(a, b, hi);
      if (current.length && Math.hypot(current.at(-1)!.x - p.x, current.at(-1)!.z - p.z) > 0.05) finish();
      if (!current.length) current.push(p); current.push(q);
    }
  }
  finish(); return pieces;
}
export function polylineInRegion(points: readonly Point[], polygon: readonly Point[]): boolean {
  return points.length > 0 && points.every(p => pointInRegion(p, polygon)) && clipPolyline(points, polygon, false).length === 0;
}
export function rectangleRegion(a: Point, b: Point): RegionSelection {
  return regionSelection('rectangle', [a, { x: b.x, y: 0, z: a.z }, b, { x: a.x, y: 0, z: b.z }]);
}
