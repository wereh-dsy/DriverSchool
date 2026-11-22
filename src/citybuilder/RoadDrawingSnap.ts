import { nearRoadBounds, nearestSnap, planarRoadSample, roadGuideCandidates } from './geometry';
import type { CityProject, Point, SnapTarget } from './types';

export interface DrawingAngleGuide { anchor: Point; point: Point; angleDegrees: number; locked: boolean }
export interface DrawingSnapOptions {
  scale: number;
  angleStep: number;
  lockAngle?: boolean;
  free?: boolean;
  excludeRoadId?: string;
}

function snapOnRay(project: CityProject, origin: Point, direction: Point, cursor: Point, tolerance: number, scale: number, excludeRoadId?: string): SnapTarget | undefined {
  let best: SnapTarget | undefined;
  let guide: SnapTarget | undefined;
  for (const road of project.roads) {
    if (road.id === excludeRoadId) continue;
    if (!nearRoadBounds(road, cursor, tolerance)) continue;
    const { points, t: ts, length } = planarRoadSample(road);
    let localT = 0, localDistance = Infinity;
    for (const [end, index] of [['start', 0], ['end', points.length - 1]] as const) {
      const point = points[index]; if (!point) continue;
      const dx = point.x - origin.x, dz = point.z - origin.z;
      const distance = Math.hypot(point.x - cursor.x, point.z - cursor.z);
      if (dx * direction.x + dz * direction.z >= 0 && Math.abs(dx * direction.z - dz * direction.x) < 1e-6
        && distance <= tolerance && (!best || distance < best.distance)) {
        best = { roadId: road.id, roadName: road.name, kind: 'endpoint', end, point: { ...point }, t: end === 'start' ? 0 : 1, distance };
      }
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!, sx = b.x - a.x, sz = b.z - a.z;
      const squared = sx * sx + sz * sz;
      if (squared > 1e-9) {
        const u = Math.max(0, Math.min(1, ((cursor.x - a.x) * sx + (cursor.z - a.z) * sz) / squared));
        const distance = Math.hypot(a.x + sx * u - cursor.x, a.z + sz * u - cursor.z);
        if (distance < localDistance) { localDistance = distance; localT = ts[i - 1]! + (ts[i]! - ts[i - 1]!) * u; }
      }
      const denominator = direction.x * sz - direction.z * sx;
      if (Math.abs(denominator) < 1e-9) continue;
      const ax = a.x - origin.x, az = a.z - origin.z;
      const along = (ax * sz - az * sx) / denominator;
      const ratio = (ax * direction.z - az * direction.x) / denominator;
      if (along < 0 || ratio < -1e-6 || ratio > 1 + 1e-6) continue;
      const u = Math.max(0, Math.min(1, ratio));
      const point = { x: origin.x + direction.x * along, y: a.y + (b.y - a.y) * u, z: origin.z + direction.z * along };
      const distance = Math.hypot(point.x - cursor.x, point.z - cursor.z);
      if (distance <= tolerance && (!best || distance < best.distance - 1e-6)) {
        best = { roadId: road.id, roadName: road.name, kind: 'centerline', point, t: ts[i - 1]! + (ts[i]! - ts[i - 1]!) * u, distance };
      }
    }
    if (localDistance <= tolerance && !(best?.kind === 'endpoint' && best.distance <= tolerance * 0.65)) {
      for (const station of roadGuideCandidates({ points, t: ts, length }, localT, scale)) {
        const dx = station.point.x - origin.x, dz = station.point.z - origin.z;
        const distance = Math.hypot(station.point.x - cursor.x, station.point.z - cursor.z);
        if (distance <= tolerance * 0.6 && dx * direction.x + dz * direction.z >= 0
          && Math.abs(dx * direction.z - dz * direction.x) < 1e-6) {
          if (!guide || distance < guide.distance) guide = { roadId: road.id, roadName: road.name, kind: 'station', point: station.point, t: station.t, distance,
            stationDistance: station.distance, midpoint: station.midpoint };
        }
      }
    }
  }
  return best?.kind === 'endpoint' && best.distance <= tolerance * 0.65 ? best : guide ?? best;
}

export function resolveRoadDrawingSnap(project: CityProject, origin: Point | undefined, world: Point, options: DrawingSnapOptions): { point: Point; snap?: SnapTarget; guide?: DrawingAngleGuide } {
  if (options.free) return { point: { ...world } };
  const scale = Math.max(0.01, options.scale), tolerance = 14 / Math.max(0.2, scale);
  const roadSnap = nearestSnap(project, world, tolerance, options.excludeRoadId, scale);
  // Ordinary road snaps keep their existing priority; Shift explicitly locks the angle.
  if (!origin || (roadSnap && !options.lockAngle)) return { point: roadSnap?.point ?? world, snap: roadSnap };
  const dx = world.x - origin.x, dz = world.z - origin.z;
  const length = Math.hypot(dx, dz), step = options.angleStep * Math.PI / 180;
  if (!Number.isFinite(step) || step <= 0 || step > Math.PI / 2 || length < 1e-6) return { point: roadSnap?.point ?? world, snap: roadSnap };
  const angle = Math.atan2(-dz, dx), snappedAngle = Math.round(angle / step) * step;
  const direction = { x: Math.cos(snappedAngle), y: 0, z: -Math.sin(snappedAngle) };
  const along = dx * direction.x + dz * direction.z;
  const error = Math.abs(dx * direction.z - dz * direction.x);
  if (!options.lockAngle && (length * scale < 8 || Math.abs(angle - snappedAngle) > 4 * Math.PI / 180 || error * scale > 8)) return { point: world };
  const projected = { x: origin.x + direction.x * along, y: world.y, z: origin.z + direction.z * along };
  const snap = snapOnRay(project, origin, direction, projected, tolerance, scale, options.excludeRoadId);
  const point = snap?.point ?? projected;
  return { point, snap, guide: { anchor: { ...origin }, point, angleDegrees: ((snappedAngle * 180 / Math.PI) % 360 + 360) % 360, locked: options.lockAngle === true } };
}
