import { engineeringExcluded } from './EngineeringRangeOverrides';
import { clipPolyline } from './PlanningGeometry';
import { cumulativeT, nearestT, pointOnRoadAt, roadSample, sampleControls } from './geometry';
import type {
  CityObject, CityObjectType, CityProject, EngineeringWork, Point, WaterCrossing, WidthPoint,
} from './types';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const uid = (prefix: string) => `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`;

export function cityObjectTypeLabel(type: CityObjectType): string {
  return type === 'river' ? '河流' : type === 'lake' ? '湖泊' : type === 'railway' ? '铁路' : type === 'terrain' ? '山体/地形'
    : type === 'building' ? '建筑' : type === 'landmark' ? '地标' : type === 'public' ? '公共空间' : '自定义对象';
}

export function objectWidth(object: CityObject): number {
  return object.type==='railway'?Math.max(object.width??10.5,(object.trackCount??2)===2?(object.trackSpacing??4.5)+3.5:3.5):object.width??18;
}

export function objectBounds(object: CityObject): CityObject['region'] {
  if (!object.geometry.points.length) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of object.geometry.points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
  }
  const pad = object.type === 'river' || object.type === 'railway' ? objectWidth(object) / 2 : 0;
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
  const base = objectWidth(object);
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

interface ObjectShapeCache { signature: string; line?: Point[]; polygon?: Point[]; tracks?: Point[][] }
const shapeCache = new WeakMap<CityObject, ObjectShapeCache>();
function objectShape(object: CityObject): ObjectShapeCache {
  const signature = JSON.stringify([object.type, object.geometry.points, object.smooth, object.width, object.widthProfile, object.trackCount, object.trackSpacing]);
  const cached = shapeCache.get(object); if (cached?.signature === signature) return cached;
  const entry = { signature }; shapeCache.set(object, entry); return entry;
}

/** Derived polylines and polygons are shared read-only, never stored in CityPlan. */
export function objectPolyline(object: CityObject): Point[] {
  const cached = objectShape(object);
  if (cached.line) return cached.line;
  return cached.line = buildObjectPolyline(object);
}

export function railwayTracks(object: CityObject): Point[][] {
  const cached=objectShape(object);if(cached.tracks)return cached.tracks;
  const center=objectPolyline(object),offsets=(object.trackCount??2)===1?[0]:[-(object.trackSpacing??4.5)/2,(object.trackSpacing??4.5)/2];
  return cached.tracks=offsets.map(offset=>center.map((p,i)=>{const a=center[Math.max(0,i-1)]!,b=center[Math.min(center.length-1,i+1)]!,length=Math.hypot(b.x-a.x,b.z-a.z)||1;return{x:p.x-(b.z-a.z)/length*offset,y:p.y,z:p.z+(b.x-a.x)/length*offset};}));
}
function buildObjectPolyline(object: CityObject): Point[] {
  if (object.geometry.points.length < 2) return object.geometry.points.map(point => ({ ...point }));
  if (!object.smooth) return object.geometry.points.map(point => ({ ...point }));
  return sampleControls(object.geometry.points.map(point => ({ ...point, mode: 'smooth' as const, strength: 0.7 })));
}

export function riverPolygon(object: CityObject): Point[] {
  const cached = objectShape(object);
  if (cached.polygon) return cached.polygon;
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
  return cached.polygon = [...left, ...right.reverse()];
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
    if (object.type === 'river' || object.type === 'railway' || object.geometry.kind === 'polyline') {
      distance = distanceToPolyline(world, objectPolyline(object)) - objectWidth(object) / 2;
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

export function detectWaterCrossings(project: CityProject, river: CityObject, affectedRoadIds?: ReadonlySet<string>): WaterCrossing[] {
  if (!['river','lake','railway'].includes(river.type) || river.geometry.points.length < 2) return [];
  if(river.type==='lake'){
   const result:WaterCrossing[]=[];
   for(const road of project.roads)for(const part of clipPolyline(roadSample(project,road).points,river.geometry.points)){
    if(part.length<2)continue;const start=nearestT(road,part[0]!).t,end=nearestT(road,part.at(-1)!).t,tRoad=(start+end)/2,point=pointOnRoadAt(road,tRoad);
    const configured=project.engineering.find(w=>w.roadId===road.id&&(w.obstacleId===river.id||w.obstacleIds?.includes(river.id))&&tRoad>=w.startT&&tRoad<=w.endT);
    const authoredTunnel=road.elevationModel?.structure==='tunnel'
      || (road.structureRanges??[]).some(r=>tRoad>=r.start-1e-4&&tRoad<=r.end+1e-4&&(r.structure==='tunnel'||r.structure==='sunken'))
      || (project.roadStructures??[]).some(u=>u.roadId===road.id&&u.kind==='underpass'&&u.decision!=='auto'&&tRoad>=u.startT-1e-4&&tRoad<=u.endT+1e-4);
    const need=configured?.kind==='tunnel'||!configured&&authoredTunnel?'tunnel':'bridge';
    const existing=project.waterCrossings.find(c=>c.roadId===road.id&&c.riverId===river.id&&Math.abs(c.tRoad-tRoad)<.02);
    result.push({id:existing?.id??uid('water'),riverId:river.id,roadId:road.id,point,tRiver:.5,tRoad,startT:Math.max(0,start-.02),endT:Math.min(1,end+.02),obstacleType:'lake',need,clearance:need==='bridge'?6:3.5,source:'auto'});
   }return result;
  }
  const center = objectPolyline(river);
  const { ts } = cumulativeT(center);
  const result: WaterCrossing[] = [];
  for (const road of project.roads) {
    if (affectedRoadIds && !affectedRoadIds.has(road.id)) continue;
    const sample = roadSample(project, road);
    for (let i = 1; i < center.length; i++) {
      for (let j = 1; j < sample.points.length; j++) {
        const hit = segmentIntersection(center[i - 1]!, center[i]!, sample.points[j - 1]!, sample.points[j]!);
        if (!hit) continue;
        if (result.some(item => item.roadId === road.id && Math.hypot(item.point.x - hit.point.x, item.point.z - hit.point.z) < 8)) continue;
        const tRiver = ts[i - 1]! + (ts[i]! - ts[i - 1]!) * hit.t;
        const tRoad = sample.t[j - 1]! + (sample.t[j]! - sample.t[j - 1]!) * hit.u;
        const configured=project.engineering.find(w=>w.roadId===road.id&&(w.obstacleId===river.id||w.obstacleIds?.includes(river.id))&&tRoad>=w.startT&&tRoad<=w.endT);
        const authoredTunnel=road.elevationModel?.structure==='tunnel'
          || (road.structureRanges??[]).some(r=>tRoad>=r.start-1e-4&&tRoad<=r.end+1e-4&&(r.structure==='tunnel'||r.structure==='sunken'))
          || (project.roadStructures??[]).some(u=>u.roadId===road.id&&u.kind==='underpass'&&u.decision!=='auto'&&tRoad>=u.startT-1e-4&&tRoad<=u.endT+1e-4);
        const need = configured?.kind==='tunnel'||!configured&&authoredTunnel?'tunnel':configured?.kind==='culvert'?'culvert':'bridge';
        const existing = project.waterCrossings.find(item => item.riverId === river.id && item.roadId === road.id && Math.hypot(item.point.x - hit.point.x, item.point.z - hit.point.z) < 45);
        result.push({
          id: existing?.id ?? uid('water'), riverId: river.id, roadId: road.id, point: hit.point,
          tRiver, tRoad, obstacleType: river.type as 'river'|'railway', need, clearance: need === 'bridge' ? 6 : 3.5, source: 'auto',
        });
      }
    }
  }
  return result;
}

export function rebuildWaterCrossings(project: CityProject, affectedRiverIds?: ReadonlySet<string>, affectedRoadIds?: ReadonlySet<string>): void {
  const obstacles = project.cityObjects.filter(object => object.type === 'river' || object.type === 'lake' || object.type === 'railway');
  if (!obstacles.length && !project.waterCrossings.length) return;
  const affected = affectedRiverIds ?? new Set([...obstacles.map(object => object.id), ...project.waterCrossings.map(c => c.riverId)]);
  const inScope = (crossing: WaterCrossing) => affected.has(crossing.riverId) && (!affectedRoadIds || affectedRoadIds.has(crossing.roadId));
  const old = project.waterCrossings.filter(inScope);
  const oldCrossingIds = new Set(old.map(crossing => `water:${crossing.id}`)),claimed=new Set<string>();
  project.waterCrossings = project.waterCrossings.filter(crossing => !inScope(crossing));
  project.engineering = project.engineering.filter(work => !(work.source==='auto' && !work.locked && (!affectedRoadIds || affectedRoadIds.has(work.roadId)) && (oldCrossingIds.has(work.crossingId) || !!work.obstacleId && affected.has(work.obstacleId))));
  for (const object of project.cityObjects) {
    if (!['river','lake','railway'].includes(object.type) || !affected.has(object.id)) continue;
    for (const crossing of detectWaterCrossings(project, object, affectedRoadIds)) {
      const previous=old.filter(c=>!claimed.has(c.id)&&c.riverId===crossing.riverId&&c.roadId===crossing.roadId).sort((a,b)=>Math.hypot(a.point.x-crossing.point.x,a.point.z-crossing.point.z)-Math.hypot(b.point.x-crossing.point.x,b.point.z-crossing.point.z))[0];
      if(previous&&Math.hypot(previous.point.x-crossing.point.x,previous.point.z-crossing.point.z)<45){crossing.id=previous.id;claimed.add(previous.id);}
      project.waterCrossings.push(crossing);
      if(engineeringExcluded(project,crossing.roadId,crossing.tRoad,object.id))continue;
      if(project.engineering.some(w=>(w.obstacleId===object.id||w.obstacleIds?.includes(object.id))&&w.roadId===crossing.roadId&&crossing.tRoad>=w.startT&&crossing.tRoad<=w.endT))continue;
      const work: EngineeringWork = {
        id: `waterwork:${crossing.id}`, roadId: crossing.roadId, crossingId: `water:${crossing.id}`,
        obstacleId:object.id, kind: crossing.need, startT: crossing.startT??clamp(crossing.tRoad-0.06,0,1),endT:crossing.endT??clamp(crossing.tRoad+0.06,0,1),
        clearance: crossing.clearance, source: 'auto', locked: false, agentTask: true,
      };
      project.engineering = project.engineering.filter(item => item.id !== work.id);
      project.engineering.push(work);
    }
  }
}

export function createCityObject(type: CityObject['type'], points: Point[], name?: string): CityObject {
  const now = new Date().toISOString();
  const polygon = ['terrain', 'lake', 'public', 'custom'].includes(type);
  const object: CityObject = {
    id: uid(type), type, name: name ?? defaultName(type),
    geometry: { kind: type === 'building' || type === 'landmark' ? 'point' : polygon ? 'polygon' : 'polyline', points: points.map(point => ({ ...point })) },
    region: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    note: '', status: 'confirmed', source: 'user', locked: false, constraints: [], agentTaskIds: [],
    createdAt: now, updatedAt: now,
  };
  if (type === 'river') { object.width = 18; object.smooth = true; object.widthProfile = []; }
  if (type === 'railway') { object.width = 10.5; object.smooth = true; object.trackCount=2;object.trackSpacing=4.5; }
  if (type === 'building') { object.buildingMode = 'point'; object.buildingType = '住宅'; object.heightHint = 'medium'; object.scaleHint = 'medium'; }
  object.region = objectBounds(object);
  return object;
}

function defaultName(type: CityObject['type']): string {
  return type === 'river' ? '新河流' : type === 'lake' ? '新湖泊' : type === 'railway' ? '新铁路' : type === 'terrain' ? '新地形区域'
    : type === 'building' ? '新建筑' : type === 'landmark' ? '新地标' : type === 'public' ? '新公共空间' : '新自定义对象';
}

export function widthProfileAdd(object: CityObject, t: number, width: number): void {
  const profile: WidthPoint[] = object.widthProfile ?? [];
  object.widthProfile = profile.filter(point => Math.abs(point.t - t) > 0.01);
  object.widthProfile.push({ t: clamp(t, 0, 1), width: Math.max(2, Math.min(2000, width)) });
}
