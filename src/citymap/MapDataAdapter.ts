import type {
  CityMapData, CityPoint, CityRoad, IntersectionPort, LaneMovement,
} from '../world/city/CityMapData';
import { INTERSECTION_LANES } from '../world/city/CityMapData';
import { loadCityMap } from '../world/city/CityMapLoader';
import { buildCityRoadNetwork, type CityRoadNetwork } from '../world/city/CityRoadNetwork';
import { portDirection, roadEdges, roadPoints, rotatePoint } from '../world/city/geometry';
import { roadFunction } from '../world/city/RoadClassification';
import { signalApproach } from '../world/city/SignalPlacement';
import { resolveSignContent } from '../world/city/RoadSignData';
import { boundsOf, pointSegmentDistance, probePolyline, RoadSpatialIndex, unionBounds } from './SpatialIndex';
import {
  roadStructureLabel, SIGN_TYPE_LABEL, type BaseJunction, type BaseMapModel, type BaseRoad, type BaseStreetlight, type Bounds,
  type MapSourceMeta, type SignalFeature, type SignFeature,
} from './types';

export interface MapCatalogEntry {
  key: string;
  path: string;
  name: string;
  version: number;
  schemaVersion: number;
  sha256: string;
  sizeBytes: number;
  kind: 'runtime' | 'raw';
}

export interface RuntimePayload { map: CityMapData; timing?: { loadMs: number; parseMs: number } }

export interface RuntimeLoadResult {
  map: CityMapData;
  meta: MapSourceMeta;
  network?: CityRoadNetwork;
  timing: { loadMs: number; parseMs: number };
}

function incomingApproach(road: CityRoad, end: 'start' | 'end'): boolean {
  return road.travelDirection === 'two-way' || (road.travelDirection === 'forward') === (end === 'end');
}

export function roadNameOf(road: CityRoad, map: CityMapData): { name: string; routeNumber?: string; named: boolean } {
  const entry = road.roadNameId ? map.roadNames?.[road.roadNameId] : undefined;
  const name = road.displayName ?? entry?.primaryText ?? '';
  return { name, routeNumber: entry?.routeNumber, named: name.length > 0 };
}

export function buildBaseModel(map: CityMapData, meta: MapSourceMeta, network?: CityRoadNetwork): BaseMapModel {
  const cityNetwork = network ?? buildCityRoadNetwork(map);
  const segmentById = new Map(cityNetwork.segments.map(s => [s.id, s]));
  const junctionByEndpoint = new Map<string, string>();
  for (const junction of map.intersections) for (const connection of junction.connections)
    junctionByEndpoint.set(`${connection.roadId}:${connection.end}`, junction.id);
  const endpointNodeByEndpoint = new Map<string, string>();
  for (const node of cityNetwork.endpointNodes) for (const end of node.ends)
    endpointNodeByEndpoint.set(`${end.roadId}:${end.end}`, node.id);

  const roads: BaseRoad[] = [];
  const roadById = new Map<string, BaseRoad>();
  for (const road of map.roads) {
    const segment = segmentById.get(road.id);
    const points = segment?.centerline ?? roadPoints(road);
    const edges = roadEdges(road);
    const naming = roadNameOf(road, map);
    const startJunctionId = junctionByEndpoint.get(`${road.id}:start`);
    const endJunctionId = junctionByEndpoint.get(`${road.id}:end`);
    const base: BaseRoad = {
      road, points, width: edges.width, half: Math.max(edges.left, edges.right, edges.width / 2), length: segment?.length ?? 0,
      name: naming.name, routeNumber: naming.routeNumber, nameId: road.roadNameId, named: naming.named,
      fn: roadFunction(road), bounds: boundsOf(points),
      groupKey: road.roadNameId ? `name:${road.roadNameId}` : `road:${road.id}`,
      startJunctionId, endJunctionId,
      endpointNodeStart: endpointNodeByEndpoint.get(`${road.id}:start`),
      endpointNodeEnd: endpointNodeByEndpoint.get(`${road.id}:end`),
      structureLabel: roadStructureLabel(road),
    };
    roads.push(base);
    roadById.set(road.id, base);
  }

  const roadOrdinal = new Map<string, number>();
  for (let i = 0; i < roads.length; i++) roadOrdinal.set(roads[i]!.road.id, i);
  const roadIndex = new RoadSpatialIndex(roads);

  const junctions: BaseJunction[] = [];
  const junctionById = new Map<string, BaseJunction>();
  for (const junction of map.intersections) {
    const outline = (junction.pavementFootprint ?? []).map(p => {
      const q = rotatePoint(p, junction.rotation);
      return { x: junction.position.x + q.x, y: (junction.position.y ?? 0) + (q.y ?? 0), z: junction.position.z + q.z };
    });
    if (outline.length < 3) {
      const extent = Math.max(INTERSECTION_LANES[junction.type] * 3.5 / 2 + 4, 8);
      for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        outline.push({ x: junction.position.x + dx * extent, y: junction.position.y ?? 0, z: junction.position.z + dz * extent });
    }
    const connections = junction.connections.map(connection => ({
      port: connection.port, roadId: connection.roadId, end: connection.end,
      name: roadById.get(connection.roadId)?.name || roadById.get(connection.roadId)?.road.id || connection.roadId,
    }));
    const base: BaseJunction = { junction, outline, bounds: boundsOf(outline), connections };
    junctions.push(base);
    junctionById.set(junction.id, base);
  }

  const signals: SignalFeature[] = [];
  const signalById = new Map<string, SignalFeature>();
  for (const junction of map.intersections) {
    if (!junction.signalized) continue;
    const junctionBase = junctionById.get(junction.id)!;
    for (const connection of junction.connections) {
      const road = roadById.get(connection.roadId);
      if (!road) continue;
      const id = signalId(junction.id, connection.port);
      const profile = junction.signals?.profile ?? 'standard';
      let position: CityPoint = { ...junction.position };
      let heading = 0;
      let derived = false;
      let headHeight = junction.signals?.headHeight;
      let stopLine: SignalFeature['stopLine'];
      if (junction.signals?.placements?.[connection.port]) {
        const override = junction.signals.placements[connection.port]!;
        position = { ...override.position };
        heading = override.heading;
        headHeight = override.headHeight ?? headHeight;
        derived = false;
      } else {
        try {
          const approach = signalApproach(map, junction, connection.port);
          position = { ...approach.position };
          heading = approach.heading;
          headHeight = approach.height;
          derived = approach.derived;
          stopLine = approach.stopLine ? { position: { ...approach.stopLine.position }, width: approach.stopLine.width, depth: approach.stopLine.depth, enabled: approach.stopLine.enabled } : undefined;
        } catch {
          const extent = Math.max(INTERSECTION_LANES[junction.type] * 3.5 / 2, 8);
          position = {
            x: junction.position.x + portDirection(junction, connection.port).x * extent,
            y: junction.position.y ?? 0,
            z: junction.position.z + portDirection(junction, connection.port).z * extent,
          };
        }
      }
      const incoming = incomingApproach(road.road, connection.end);
      const count = Math.max(1, Math.round(road.road.travelDirection === 'two-way' ? road.road.laneCount / 2 : road.road.laneCount));
      const movements: LaneMovement[] = junction.approaches?.[connection.port]?.lanes?.length
        ? [...junction.approaches[connection.port]!.lanes]
        : Array.from({ length: Math.max(1, count) }, (_, index) => defaultMovement(index, Math.max(1, count)));
      const bearing = portDirection(junction, connection.port);
      const feature: SignalFeature = {
        id, junctionId: junction.id, roadId: connection.roadId, port: connection.port,
        position, heading, headHeight, derived, profile,
        controlAxis: Math.abs(bearing.x) >= Math.abs(bearing.z) ? 'east-west' : 'north-south',
        laneCount: incoming ? Math.round(road.road.laneCount === 0 ? 1 : road.road.laneCount) : 0,
        movements: incoming ? movements : [],
        junctionName: junctionBase.connections.length ? junction.id : junction.id,
        roadName: road.name || road.road.id,
        stopLine,
      };
      signals.push(feature);
      signalById.set(id, feature);
    }
  }

  const signs: SignFeature[] = [];
  const signById = new Map<string, SignFeature>();
  for (const sign of map.signs ?? []) {
    const road = roadById.get(sign.roadId);
    let contentText = SIGN_TYPE_LABEL[sign.type];
    let contentError: string | undefined;
    try {
      const content = resolveSignContent(sign, map.roadNames ?? {});
      contentText = describeSignContent(content);
    } catch (error) {
      contentError = error instanceof Error ? error.message : String(error);
    }
    const feature: SignFeature = {
      id: sign.id, sign, position: { ...sign.position }, heading: sign.heading, roadId: sign.roadId,
      roadName: road?.name || sign.roadId, contentText, contentError,
    };
    signs.push(feature);
    signById.set(sign.id, feature);
  }

  const streetlights: BaseStreetlight[] = [];
  const streetlightById = new Map<string, BaseStreetlight>();
  for (const object of map.objects) {
    if (!object.prefabId.startsWith('streetlight')) continue;
    const light: BaseStreetlight = {
      id: object.id, prefabId: object.prefabId, position: { ...object.position }, rotation: object.rotation, label: object.label,
    };
    streetlights.push(light);
    streetlightById.set(light.id, light);
  }

  const roadGroups = new Map<string, BaseRoad[]>();
  for (const road of roads) {
    let group = roadGroups.get(road.groupKey);
    if (!group) { group = []; roadGroups.set(road.groupKey, group); }
    group.push(road);
  }

  const bounds = { ...map.bounds };
  return {
    meta, map, network: cityNetwork, roads, roadById, roadOrdinal, index: roadIndex,
    junctions, junctionById, signals, signalById, signs, signById,
    streetlights, streetlightById,
    links: map.roadLinks ?? [], junctionByEndpoint, endpointNodeByEndpoint, roadGroups, bounds,
  };
}

export function signalId(junctionId: string, port: IntersectionPort): string {
  return `signal:${junctionId}:${port}`;
}

export function parseSignalId(id: string): { junctionId: string; port: IntersectionPort } | undefined {
  if (!id.startsWith('signal:')) return undefined;
  const rest = id.slice('signal:'.length);
  const at = rest.lastIndexOf(':');
  if (at < 0) return undefined;
  return { junctionId: rest.slice(0, at), port: rest.slice(at + 1) as IntersectionPort };
}

function defaultMovement(index: number, count: number): LaneMovement {
  if (count === 1) return 'straight';
  if (index === 0) return 'straight-left';
  if (index === count - 1) return 'straight-right';
  return 'straight';
}

function arrowText(arrow: string): string {
  return ({ straight: '直行', left: '左转', right: '右转', 'exit-right': '右侧出口', 'exit-left': '左侧出口' } as Record<string, string>)[arrow] ?? arrow;
}

export function describeSignContent(content: ReturnType<typeof resolveSignContent>): string {
  const parts: string[] = [];
  if (content.type === 'SPEED_LIMIT') parts.push(`限速 ${content.speedLimitKmh ?? '?'} km/h`);
  else if (content.type === 'CHEVRON') parts.push(`线形诱导（${content.chevronDirection === 'left' ? '左弯' : '右弯'}）`);
  else {
    if (content.interchange) parts.push(content.interchange);
    if (content.exitNumber) parts.push(`出口 ${content.exitNumber}`);
    for (const destination of content.destinations) {
      parts.push(`${destination.name}${destination.secondaryText ? `（${destination.secondaryText}）` : ''} ${arrowText(destination.arrow)}${destination.distanceMetres !== undefined ? ` ${destination.distanceMetres} m` : ''}`);
    }
    if (!content.destinations.length && content.approachRoadName) parts.push(content.approachRoadName);
  }
  if (!parts.length) parts.push(content.type);
  return parts.join(' · ');
}

/** World-space rectangle for the current junction pavement, used by picking. */
export function junctionContains(junction: BaseJunction, x: number, z: number, margin = 0): boolean {
  return insidePolygon(junction.outline, x, z, margin);
}

export function insidePolygon(points: readonly CityPoint[], x: number, z: number, margin = 0): boolean {
  if (points.length < 3) return false;
  let inside = false;
  for (let i = 0, k = points.length - 1; i < points.length; k = i++) {
    const a = points[i]!, b = points[k]!;
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
    if (margin > 0 && pointSegmentDistance(x, z, a.x, a.z, b.x, b.z) <= margin) return true;
  }
  return inside;
}

export interface MapLoadResult { map: CityMapData; meta: MapSourceMeta; network?: CityRoadNetwork }

export async function loadRuntimeMap(url: string, meta: MapSourceMeta, onProgress?: (phase: string) => void): Promise<RuntimeLoadResult> {
  const started = performance.now();
  onProgress?.('下载清江市地图数据…');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`地图资源加载失败：HTTP ${response.status} ${url}`);
  const text = await response.text();
  const loaded = performance.now();
  onProgress?.('解析地图 JSON…');
  const runtime = JSON.parse(text) as { map: CityMapData; roadNetwork?: CityRoadNetwork };
  const parsed = performance.now();
  const map = runtime.map;
  if (!map || !Array.isArray(map.roads)) throw new Error('地图资源格式不正确：缺少 roads。');
  return { map, meta, network: runtime.roadNetwork, timing: { loadMs: Math.round(loaded - started), parseMs: Math.round(parsed - loaded) } };
}

export async function fetchMapCatalog(): Promise<{ available: boolean; entries: MapCatalogEntry[] }> {
  try {
    const response = await fetch('/__citymap/maps', { headers: { accept: 'application/json' } });
    if (!response.ok) return { available: false, entries: [] };
    const payload = await response.json() as { maps?: MapCatalogEntry[] };
    return { available: true, entries: payload.maps ?? [] };
  } catch {
    return { available: false, entries: [] };
  }
}

export async function loadRawMap(key: string, onProgress?: (phase: string) => void): Promise<MapLoadResult & { timing: { loadMs: number; parseMs: number } }> {
  const started = performance.now();
  onProgress?.('下载原始地图 JSON…');
  const response = await fetch(`/__citymap/map?key=${encodeURIComponent(key)}`);
  if (!response.ok) throw new Error(`地图加载失败：HTTP ${response.status}`);
  const payload = await response.json() as { meta: MapSourceMeta; map: unknown };
  const loaded = performance.now();
  onProgress?.('校验并规范化地图…');
  const map = loadCityMap(payload.map);
  const done = performance.now();
  return { map, meta: payload.meta, timing: { loadMs: Math.round(loaded - started), parseMs: Math.round(done - loaded) } };
}

/** Nearest point on any base road, used by picking and by planning tools. */
export function nearestRoad(hit: { roads: readonly BaseRoad[]; x: number; z: number }): { road: BaseRoad; distance: number; y: number } | undefined {
  let best: { road: BaseRoad; distance: number; y: number } | undefined;
  for (const road of hit.roads) {
    const probe = probePolyline(road.points, hit.x, hit.z);
    if (!probe) continue;
    if (!best || probe.distance < best.distance) best = { road, distance: probe.distance, y: probe.y };
  }
  return best;
}

export function modelBounds(roads: readonly { bounds: Bounds }[], fallback: Bounds): Bounds {
  let bounds: Bounds | undefined;
  for (const road of roads) bounds = unionBounds(bounds, road.bounds);
  return bounds ?? fallback;
}
