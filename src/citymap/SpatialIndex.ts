import type { Bounds, CityPoint } from './types';

export const distance2D = (ax: number, az: number, bx: number, bz: number): number => Math.hypot(ax - bx, az - bz);

export function pointSegmentDistance(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-12) return Math.hypot(x - ax, z - az);
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

export interface PolylineProbe {
  distance: number;
  y: number;
  /** Signed lateral offset: negative left, positive right of the centerline order. */
  lateral: number;
  segment: number;
}

/** Nearest point on a polyline in the X/Z plane, with interpolated elevation. */
export function probePolyline(points: readonly CityPoint[], x: number, z: number): PolylineProbe | undefined {
  let best: PolylineProbe | undefined;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dz = b.z - a.z, lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
    const px = a.x + dx * t, pz = a.z + dz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (best && distance >= best.distance) continue;
    const length = Math.sqrt(lengthSq);
    const lateral = (-(x - a.x) * dz + (z - a.z) * dx) / length;
    const y = (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t;
    best = { distance, y, lateral, segment: i };
  }
  return best;
}

export function boundsOf(points: readonly CityPoint[]): Bounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return { minX, maxX, minZ, maxZ };
}

export function unionBounds(a: Bounds | undefined, b: Bounds): Bounds {
  if (!a) return { ...b };
  return { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minZ: Math.min(a.minZ, b.minZ), maxZ: Math.max(a.maxZ, b.maxZ) };
}

export function expandBounds(bounds: Bounds, margin: number): Bounds {
  return { minX: bounds.minX - margin, maxX: bounds.maxX + margin, minZ: bounds.minZ - margin, maxZ: bounds.maxZ + margin };
}

/**
 * Uniform-grid polygon index over road ribbons. Cells store road ordinals only;
 * exact ribbon membership is resolved against the polyline, which keeps memory
 * linear in covered cells and lets the inspector reuse the same test for overlap
 * probing and click picking.
 */
export class RoadSpatialIndex {
  private readonly buckets = new Map<string, number[]>();
  private readonly cellSize: number;
  private readonly points: CityPoint[][];
  private readonly halfWidths: number[];
  private readonly bounds: Bounds[];

  constructor(roads: readonly { points: CityPoint[]; half: number }[], cellSize = 100) {
    this.cellSize = cellSize;
    this.points = roads.map(r => r.points);
    this.halfWidths = roads.map(r => r.half);
    this.bounds = roads.map(r => boundsOf(r.points));
    for (let index = 0; index < roads.length; index++) {
      const road = roads[index]!;
      for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1]!, b = road.points[i]!;
        const pad = road.half + 1;
        const minX = Math.min(a.x, b.x) - pad, maxX = Math.max(a.x, b.x) + pad;
        const minZ = Math.min(a.z, b.z) - pad, maxZ = Math.max(a.z, b.z) + pad;
        for (let cx = Math.floor(minX / cellSize); cx <= Math.floor(maxX / cellSize); cx++)
          for (let cz = Math.floor(minZ / cellSize); cz <= Math.floor(maxZ / cellSize); cz++) {
            const key = `${cx},${cz}`;
            let bucket = this.buckets.get(key);
            if (!bucket) { bucket = []; this.buckets.set(key, bucket); }
            if (bucket[bucket.length - 1] !== index) bucket.push(index);
          }
      }
    }
  }

  /** Candidate road ordinals near a world point (not yet width-tested). */
  candidates(x: number, z: number, margin = 0): number[] {
    const cells = new Set<number>();
    const radius = Math.max(0, margin);
    for (let cx = Math.floor((x - radius) / this.cellSize); cx <= Math.floor((x + radius) / this.cellSize); cx++)
      for (let cz = Math.floor((z - radius) / this.cellSize); cz <= Math.floor((z + radius) / this.cellSize); cz++) {
        const bucket = this.buckets.get(`${cx},${cz}`);
        if (bucket) for (const ordinal of bucket) cells.add(ordinal);
      }
    return [...cells];
  }

  point(ordinal: number): CityPoint[] { return this.points[ordinal]!; }
  half(ordinal: number): number { return this.halfWidths[ordinal]!; }
  roadBounds(ordinal: number): Bounds { return this.bounds[ordinal]!; }

  /** Visible road ordinals for a world-space viewport. */
  inBounds(view: Bounds): number[] {
    const result = new Set<number>();
    for (let cx = Math.floor(view.minX / this.cellSize); cx <= Math.floor(view.maxX / this.cellSize); cx++)
      for (let cz = Math.floor(view.minZ / this.cellSize); cz <= Math.floor(view.maxZ / this.cellSize); cz++) {
        const bucket = this.buckets.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (const ordinal of bucket) {
          if (result.has(ordinal)) continue;
          const b = this.bounds[ordinal]!;
          if (b.maxX < view.minX || b.minX > view.maxX || b.maxZ < view.minZ || b.minZ > view.maxZ) continue;
          result.add(ordinal);
        }
      }
    return [...result];
  }
}
