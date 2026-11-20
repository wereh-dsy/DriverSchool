import { cumulativeT, roadSample, sampleControls } from './geometry';
import type {
  CityObject, CityProject, EngineeringWork, Point, WaterCrossing, WidthPoint,
} from './types';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const uid = (prefix: string) => `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`;

export function objectBounds(object: CityObject): CityObject['region'] {
  if (!object.geometry.points.length) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of object.geometry.points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
  }
  const pad = object.type === 'river' ? (object.width ?? 18) / 2 : 0;
  return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad };
}

export function objectCenter(object: CityObject): Point {
  const points = object.geometry.points;
  if (!points.length) return { x: 0, y: 0, z: 0 };
  const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const z = points.reduce((sum, point) => sum + point.z, 0) / points.length;
  return { x, y, z };
}

export function riverWidthAt(object: CityObject, t: number): number {
  const base = object.width ?? 18;
  const profile = object.widthProfile ?? [];
  if (!profile.length) return base;
  const sorted = [...profile].sort((a, b) => a.t - b.t);
  if (t <= sorted[0]!.t) return sorted[0]!.width;
  if (t >= sorted[sorted.length - 1]!.t) return sorted[sorted.length - 1]!.width;
  for (let i = 1; i < sorted.length; i++) {
    if (t <= sorted[i]!.t) {
      const a = sorted[i - 1]!, b = sorted[i]!;
      const k = (t - a.t) / Math.max(0.0001, b.t - a.t);
      return a.width + (b.width - a.width) * k;
    }
  }
  return base;
}

export function objectPolyline(object: CityObject): Point[] {
  if (object.geometry.points.length < 2) return object.geometry.points.map(point => ({ ...point }));
  if (!object.smooth) return object.geometry.points.map(point => ({ ...point }));
  return sampleControls(object.geometry.points.map(point => ({ ...point, mode: 'smooth' as const, strength: 0.7 })));
}

export function riverPolygon(object: CityObject): Point[] {
  const points = objectPolyline(object);
  if (points.length < 2) return [];
  const { ts } = cumulativeT(points);
  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)]!, next = points[Math.min(points.length - 1, i + 1)]!;
    const dx = next.x - prev.x, dz = next.z - prev.z;
    const length = Math.max(0.001, Math.hypot(dx, dz));
    const nx = dz / length, nz = -dx / length;
    const width = riverWidthAt(object, ts[i] ?? i / Math.max(1, points.length - 1));
    left.push({ x: points[i]!.x + nx * width / 2, y: points[i]!.y, z: points[i]!.z + nz * width / 2 });
    right.push({ x: points[i]!.x - nx * width / 2, y: points[i]!.y, z: points[i]!.z - nz * width / 2 });
  }
  return [...left, ...right.reverse()];
}

export function pointInPolygon(world: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.z > world.z) !== (b.z > world.z) && world.x < (b.x - a.x) * (world.z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function distanceToPolyline(world: Point, points: Point[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = dx * dx + dz * dz;
    const t = length > 0 ? clamp(((world.x - a.x) * dx + (world.z - a.z) * dz) / length, 0, 1) : 0;
    best = Math.min(best, Math.hypot(world.x - (a.x + dx * t), world.z - (a.z + dz * t)));
  }
  return best;
}

export function hitCityObject(project: CityProject, world: Point, tolerance: number): CityObject | undefined {
  let best: { object: CityObject; distance: number } | undefined;
  for (const object of project.cityObjects) {
    let distance = Infinity;
    if (object.type === 'river' || object.geometry.kind === 'polyline') {
      distance = distanceToPolyline(world, objectPolyline(object)) - (object.width ?? 18) / 2;
    } else if (object.geometry.kind === 'polygon') {
      const polygon = object.geometry.points;
      if (pointInPolygon(world, polygon)) distance = 0;
      else distance = Math.min(...polygon.map(point => Math.hypot(point.x - world.x, point.z - world.z)));
    } else {
      const point = object.geometry.points[0];
      if (point) distance = Math.hypot(point.x - world.x, point.z - world.z);
    }
    if (distance <= tolerance && (!best || distance < best.distance)) best = { object, distance };
  }
  return best?.object;
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): { point: Point; t: number; u: number } | undefined {
  const rx = b.x - a.x, rz = b.z - a.z, sx = d.x - c.x, sz = d.z - c.z;
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-8) return undefined;
  const qx = c.x - a.x, qz = c.z - a.z;
  const t = (qx * sz - qz * sx) / denominator;
  const u = (qx * rz - qz * rx) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return undefined;
  return { point: { x: a.x + rx * t, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: a.z + rz * t }, t, u };
}

export function detectWaterCrossings(project: CityProject, river: CityObject): WaterCrossing[] {
  if (river.type !== 'river' || river.geometry.points.length < 2) return [];
  const center = objectPolyline(river);
  const { ts } = cumulativeT(center);
  const result: WaterCrossing[] = [];
  for (const road of project.roads) {
    const sample = roadSample(project, road);
    for (let i = 1; i < center.length; i++) {
      for (let j = 1; j < sample.points.length; j++) {
        const hit = segmentIntersection(center[i - 1]!, center[i]!, sample.points[j - 1]!, sample.points[j]!);
        if (!hit) continue;
        if (result.some(item => item.roadId === road.id && Math.hypot(item.point.x - hit.point.x, item.point.z - hit.point.z) < 8)) continue;
        const tRiver = ts[i - 1]! + (ts[i]! - ts[i - 1]!) * hit.t;
        const tRoad = sample.t[j - 1]! + (sample.t[j]! - sample.t[j - 1]!) * hit.u;
        const width = riverWidthAt(river, tRiver);
        const need = width >= 7 || ['highway', 'expressway', 'arterial'].includes(road.presetId) ? 'bridge' : 'culvert';
        const existing = project.waterCrossings.find(item => item.riverId === river.id && item.roadId === road.id && Math.hypot(item.point.x - hit.point.x, item.point.z - hit.point.z) < 45);
        result.push({
          id: existing?.id ?? uid('water'), riverId: river.id, roadId: road.id, point: hit.point,
          tRiver, tRoad, need, clearance: need === 'bridge' ? 6 : 3.5, source: 'auto',
        });
      }
    }
  }
  return result;
}

export function rebuildWaterCrossings(project: CityProject, affectedRiverIds?: ReadonlySet<string>): void {
  const affected = affectedRiverIds ?? new Set(project.cityObjects.filter(object => object.type === 'river').map(object => object.id));
  const old = project.waterCrossings.filter(crossing => affected.has(crossing.riverId));
  const oldRoadIds = new Set(old.map(crossing => crossing.roadId));
  project.waterCrossings = project.waterCrossings.filter(crossing => !affected.has(crossing.riverId));
  project.engineering = project.engineering.filter(work => !(work.crossingId.startsWith('water:') && oldRoadIds.has(work.roadId)));
  for (const object of project.cityObjects) {
    if (object.type !== 'river' || !affected.has(object.id)) continue;
    for (const crossing of detectWaterCrossings(project, object)) {
      project.waterCrossings.push(crossing);
      const work: EngineeringWork = {
        id: `waterwork:${crossing.id}`, roadId: crossing.roadId, crossingId: `water:${crossing.id}`,
        kind: crossing.need, startT: clamp(crossing.tRoad - 0.06, 0.02, 0.98), endT: clamp(crossing.tRoad + 0.06, 0.02, 0.98),
        clearance: crossing.clearance, source: 'auto', locked: false, agentTask: false,
      };
      project.engineering = project.engineering.filter(item => item.id !== work.id);
      project.engineering.push(work);
    }
  }
}

export function createCityObject(type: CityObject['type'], points: Point[], name?: string): CityObject {
  const now = new Date().toISOString();
  const polygon = ['terrain', 'public', 'custom'].includes(type);
  const object: CityObject = {
    id: uid(type), type, name: name ?? defaultName(type),
    geometry: { kind: type === 'building' || type === 'landmark' ? 'point' : polygon ? 'polygon' : 'polyline', points: points.map(point => ({ ...point })) },
    region: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    note: '', status: 'confirmed', source: 'user', locked: false, constraints: [], agentTaskIds: [],
    createdAt: now, updatedAt: now,
  };
  if (type === 'river') { object.width = 18; object.smooth = true; object.widthProfile = []; }
  if (type === 'building') { object.buildingMode = 'point'; object.buildingType = '住宅'; object.heightHint = 'medium'; object.scaleHint = 'medium'; }
  object.region = objectBounds(object);
  return object;
}

function defaultName(type: CityObject['type']): string {
  return type === 'river' ? '新河流' : type === 'terrain' ? '新地形区域' : type === 'building' ? '新建筑' : type === 'landmark' ? '新地标' : type === 'public' ? '新公共空间' : '新自定义对象';
}

export function widthProfileAdd(object: CityObject, t: number, width: number): void {
  const profile: WidthPoint[] = object.widthProfile ?? [];
  object.widthProfile = profile.filter(point => Math.abs(point.t - t) > 0.01);
  object.widthProfile.push({ t: clamp(t, 0, 1), width: Math.max(2, width) });
}
