import { heightAt, pointOnRoadAt, sampleControls, tangentAt } from './geometry';
import { roadWidth, laneCountOf, laneWidthOf, medianWidthOf } from './presets';
import type {
  CityProject, EngineeringWork, Junction, JunctionApproach, JunctionType, LaneConnection, LaneMovement, Marking,
  Movement, Point, RoadCrossing, RoadPath, Streetlight, TrafficSignal,
} from './types';

const TAU = Math.PI * 2;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const norm = (angle: number) => { let a = angle % TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
function uid(prefix: string): string { return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`; }
function rightOf(heading: number): Point { return { x: Math.cos(heading), y: 0, z: Math.sin(heading) }; }
function forwardOf(heading: number): Point { return { x: Math.sin(heading), y: 0, z: -Math.cos(heading) }; }

function convexHull(points: Point[]): Point[] {
  if (points.length <= 3) return points.map(point => ({ ...point }));
  const sorted = [...points].sort((a, b) => a.x === b.x ? a.z - b.z : a.x - b.x);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: Point[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const point = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop(); upper.pop();
  return [...lower, ...upper];
}

function approachDirections(road: RoadPath, t: number): JunctionApproach[] {
  const point = pointOnRoadAt(road, t);
  const heading = tangentAt(road, t).angle;
  const width = roadWidth(road);
  const direction = road.travelDirection ?? 'two-way';
  const total = laneCountOf(road);
  const split = { forward: Math.floor(total / 2) || 1, reverse: Math.ceil(total / 2) };
  const atStart = t < 0.03, atEnd = t > 0.97;
  const list: JunctionApproach[] = [];
  if (direction !== 'reverse' && !atEnd) list.push({ roadId: road.id, t, incoming: true, point, heading, width, laneCount: direction === 'two-way' ? split.forward : total });
  if (direction !== 'forward' && !atStart) list.push({ roadId: road.id, t, incoming: true, point, heading: norm(heading + Math.PI), width, laneCount: direction === 'two-way' ? split.reverse : total });
  return list;
}

function defaultLaneMovements(count: number): LaneMovement[] {
  const n = Math.max(1, Math.round(count));
  if (n === 1) return ['all'];
  if (n === 2) return ['left-straight', 'straight-right'];
  if (n === 3) return ['left', 'straight', 'straight-right'];
  if (n === 4) return ['left', 'straight', 'straight', 'right'];
  return Array.from({ length: n }, (_, index) => index === 0 ? 'left' : index === n - 1 ? 'right' : 'straight');
}

function junctionPolygon(project: CityProject, roads: Array<{ road: RoadPath; t: number }>, radius: number): Point[] {
  const points: Point[] = [];
  for (const { road, t } of roads) {
    const heading = tangentAt(road, t).angle;
    const fwd = forwardOf(heading);
    const right = rightOf(heading);
    const half = roadWidth(road) / 2;
    const alongs = t < 0.03 ? [radius * 1.35] : t > 0.97 ? [-radius * 1.35] : [-radius * 1.35, radius * 1.35];
    for (const along of alongs) for (const side of [-half, half]) {
      points.push({
        x: pointOnRoadAt(road, t).x + fwd.x * along + right.x * side,
        y: heightAt(project, road, t),
        z: pointOnRoadAt(road, t).z + fwd.z * along + right.z * side,
      });
    }
  }
  return convexHull(points);
}

function movementOf(inHeading: number, outHeading: number): Movement {
  const delta = norm(outHeading - inHeading);
  if (Math.abs(delta) < Math.PI / 6 || Math.abs(delta) > Math.PI * 5 / 6) return Math.abs(delta) > Math.PI * 5 / 6 ? 'uturn' : 'straight';
  return delta > 0 ? 'left' : 'right';
}

function lanePath(start: Point, center: Point, end: Point): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const mt = 1 - t;
    out.push({
      x: mt * mt * start.x + 2 * mt * t * center.x + t * t * end.x,
      y: mt * mt * start.y + 2 * mt * t * center.y + t * t * end.y,
      z: mt * mt * start.z + 2 * mt * t * center.z + t * t * end.z,
    });
  }
  return out;
}

function allowedMovements(movement: LaneMovement): Movement[] {
  if (movement === 'left-straight') return ['left', 'straight'];
  if (movement === 'straight-right') return ['straight', 'right'];
  if (movement === 'all') return ['left', 'straight', 'right'];
  return [movement];
}

function laneConnections(junction: Junction, roads: Array<{ road: RoadPath; t: number }>): LaneConnection[] {
  const connections: LaneConnection[] = [];
  for (const road of roads) {
    for (const approach of approachDirections(road.road, road.t)) {
      const movements = approach.laneMovements?.length ? approach.laneMovements : defaultLaneMovements(approach.laneCount);
      const inRight = rightOf(approach.heading);
      const median = medianWidthOf(road.road);
      const laneWidth = laneWidthOf(road.road);
      for (let laneIndex = 0; laneIndex < approach.laneCount; laneIndex++) {
        const desired = allowedMovements(movements[Math.min(laneIndex, movements.length - 1)] ?? 'all');
        const candidates: Array<{ roadId: string; t: number; outHeading: number; movement: Movement; delta: number; toLane: number }> = [];
        for (const other of roads) {
          if (other.road.id === road.road.id && (other.t < 0.03 || other.t > 0.97)) continue;
          const tangent = tangentAt(other.road, other.t).angle;
          const targetLanes = Math.max(1, Math.floor(laneCountOf(other.road) / 2) || laneCountOf(other.road));
          for (const outHeading of [tangent, norm(tangent + Math.PI)]) {
            const delta = norm(outHeading - approach.heading);
            const movement = Math.abs(delta) > Math.PI * 0.92 ? 'uturn' : movementOf(approach.heading, outHeading);
            if (!desired.includes(movement)) continue;
            const toLane = movement === 'left' ? 0 : movement === 'right' ? targetLanes - 1 : Math.floor((targetLanes - 1) / 2);
            const existingIndex = candidates.findIndex(item => item.movement === movement);
            if (existingIndex < 0) candidates.push({ roadId: other.road.id, t: other.t, outHeading, movement, delta, toLane });
            else if (Math.abs(delta) < Math.abs(candidates[existingIndex]!.delta)) candidates[existingIndex] = { roadId: other.road.id, t: other.t, outHeading, movement, delta, toLane };
          }
        }
        for (const candidate of candidates) {
          const targetRoad = roads.find(item => item.road.id === candidate.roadId)?.road;
          if (!targetRoad) continue;
          const otherPoint = pointOnRoadAt(targetRoad, candidate.t);
          const outRight = rightOf(candidate.outHeading);
          const laneOffset = median / 2 + laneWidth * (laneIndex + 0.5);
          const targetLaneWidth = laneWidthOf(targetRoad);
          const targetMedian = medianWidthOf(targetRoad);
          const targetOffset = targetMedian / 2 + targetLaneWidth * (candidate.toLane + 0.5);
          const start = {
            x: approach.point.x - forwardOf(approach.heading).x * (junction.radius + 1.2) + inRight.x * laneOffset,
            y: approach.point.y,
            z: approach.point.z - forwardOf(approach.heading).z * (junction.radius + 1.2) + inRight.z * laneOffset,
          };
          const end = {
            x: otherPoint.x + forwardOf(candidate.outHeading).x * (junction.radius + 1.2) + outRight.x * targetOffset,
            y: otherPoint.y,
            z: otherPoint.z + forwardOf(candidate.outHeading).z * (junction.radius + 1.2) + outRight.z * targetOffset,
          };
          connections.push({
            id: uid('lane'), fromRoadId: road.road.id, toRoadId: targetRoad.id,
            fromT: road.t, toT: candidate.t, movement: candidate.movement, fromLane: laneIndex, toLane: candidate.toLane,
            points: lanePath(start, { x: junction.point.x, y: junction.point.y, z: junction.point.z }, end),
            source: 'auto',
          });
        }
      }
    }
  }
  return connections;
}

function junctionType(roads: Array<{ road: RoadPath; t: number }>): JunctionType {
  const angles = roads.map(({ road, t }) => ((tangentAt(road, t).angle % Math.PI) + Math.PI) % Math.PI);
  const hasEnd = roads.some(({ t }) => t < 0.03 || t > 0.97);
  if (roads.length >= 4) return 'multi';
  if (roads.length === 3) return hasEnd ? 't-junction' : 'y-junction';
  if (roads.length === 2) {
    if (hasEnd) return 't-junction';
    const delta = Math.abs(angles[0]! - angles[1]!);
    const acute = Math.min(delta, Math.PI - delta);
    return acute > Math.PI / 3 ? 'cross' : 'oblique';
  }
  return 'complex';
}

function makeJunction(project: CityProject, crossings: RoadCrossing[], roads: Array<{ road: RoadPath; t: number }>): Junction {
  const point = {
    x: crossings.reduce((sum, crossing) => sum + crossing.point.x, 0) / crossings.length,
    y: crossings.reduce((sum, crossing) => sum + crossing.point.y, 0) / crossings.length,
    z: crossings.reduce((sum, crossing) => sum + crossing.point.z, 0) / crossings.length,
  };
  const width = Math.max(...roads.map(({ road }) => roadWidth(road)));
  const radius = Math.max(9, width * 0.65 + 3);
  const approaches = roads.flatMap(({ road, t }) => approachDirections(road, t));
  for (const approach of approaches) if (!approach.laneMovements?.length) approach.laneMovements = defaultLaneMovements(approach.laneCount);
  const id = `junction:${crossings.map(crossing => crossing.id).sort().join('|')}`;
  const signalized = roads.length >= 3 || (roads.length === 2 && width >= 14 && Math.max(...roads.map(({ road }) => road.speedLimit)) >= 45);
  const base: Junction = {
    id, crossingIds: crossings.map(crossing => crossing.id).sort(), point, type: junctionType(roads),
    roadIds: roads.map(({ road }) => road.id), radius, polygon: junctionPolygon(project, roads, radius),
    approaches, laneConnections: [], signalized, source: 'auto', locked: false, agentTask: false,
  };
  base.laneConnections = laneConnections(base, roads);
  return base;
}

function autoMarkings(junction: Junction, project: CityProject): Marking[] {
  const markings: Marking[] = [];
  for (const approach of junction.approaches) {
    const road = project.roads.find(item => item.id === approach.roadId);
    if (!road) continue;
    const heading = approach.heading;
    const forward = forwardOf(heading);
    const right = rightOf(heading);
    const laneWidth = laneWidthOf(road);
    const median = medianWidthOf(road);
    const twoWay = (road.travelDirection ?? 'two-way') === 'two-way';
    const stop = {
      x: approach.point.x - forward.x * (junction.radius + 2.2),
      y: approach.point.y,
      z: approach.point.z - forward.z * (junction.radius + 2.2),
    };
    const stopLength = Math.max(3, approach.laneCount * laneWidth);
    const stopOffset = twoWay ? median / 2 + stopLength / 2 : 0;
    markings.push({
      id: uid('mark'), junctionId: junction.id, roadId: approach.roadId, kind: 'stop-line',
      position: { x: stop.x + right.x * stopOffset, y: stop.y, z: stop.z + right.z * stopOffset },
      heading: heading + Math.PI / 2, length: stopLength, width: 0.45, source: 'auto', locked: false,
    });
    const crosswalk = {
      x: stop.x - forward.x * 2.4, y: stop.y, z: stop.z - forward.z * 2.4,
    };
    markings.push({
      id: uid('mark'), junctionId: junction.id, roadId: approach.roadId, kind: 'crosswalk',
      position: crosswalk, heading: heading + Math.PI / 2, length: roadWidth(road), width: 3.2, source: 'auto', locked: false,
    });
    const movements = approach.laneMovements ?? defaultLaneMovements(approach.laneCount);
    for (let laneIndex = 0; laneIndex < approach.laneCount; laneIndex++) {
      const token = movements[Math.min(laneIndex, movements.length - 1)] ?? 'all';
      const movement: Movement = token === 'left-straight' ? 'left' : token === 'straight-right' ? 'right' : token === 'all' ? 'straight' : token;
      const laneOffset = median / 2 + laneWidth * (laneIndex + 0.5);
      const arrowPosition = { x: stop.x - forward.x * 9 + right.x * laneOffset, y: stop.y, z: stop.z - forward.z * 9 + right.z * laneOffset };
      const arrowHeading = Math.atan2(junction.point.x - arrowPosition.x, -(junction.point.z - arrowPosition.z));
      markings.push({
        id: uid('mark'), junctionId: junction.id, roadId: approach.roadId, kind: 'arrow', laneIndex,
        position: arrowPosition,
        heading: arrowHeading, length: 4.5, width: 1.1, source: 'auto', locked: false, movement, laneMovement: token,
      });
    }
  }
  if (junction.type === 'oblique' || junction.type === 'multi') {
    markings.push({
      id: uid('mark'), junctionId: junction.id, kind: 'hatch', position: { ...junction.point },
      heading: junction.approaches[0]?.heading ?? 0, length: Math.max(4, junction.radius * 0.55), width: Math.max(1.5, junction.radius * 0.2),
      source: 'auto', locked: false,
    });
  }
  return markings;
}

function autoSignals(junction: Junction): TrafficSignal[] {
  if (!junction.signalized) return [];
  const signals: TrafficSignal[] = [];
  junction.approaches.forEach((approach, index) => {
    const forward = forwardOf(approach.heading);
    const right = rightOf(approach.heading);
    signals.push({
      id: uid('signal'), junctionId: junction.id, roadId: approach.roadId, approachT: approach.t,
      position: {
        x: approach.point.x - forward.x * (junction.radius + 2.2) + right.x * (approach.width / 2 + 1.2),
        y: approach.point.y,
        z: approach.point.z - forward.z * (junction.radius + 2.2) + right.z * (approach.width / 2 + 1.2),
      },
      heading: norm(approach.heading + Math.PI), group: index % 2 === 0 ? 'A' : 'B',
      source: 'auto', locked: false,
    });
  });
  return signals;
}

function autoJunctionLights(junction: Junction): Streetlight[] {
  return junction.approaches.slice(0, 4).map(approach => {
    const forward = forwardOf(approach.heading);
    const right = rightOf(approach.heading);
    return {
      id: uid('light'), junctionId: junction.id, roadId: approach.roadId,
      position: {
        x: approach.point.x - forward.x * (junction.radius + 2) + right.x * (approach.width / 2 + 1.8),
        y: approach.point.y,
        z: approach.point.z - forward.z * (junction.radius + 2) + right.z * (approach.width / 2 + 1.8),
      },
      heading: norm(approach.heading + Math.PI / 2), side: 'right' as const, source: 'auto' as const, locked: false,
    };
  });
}

function removeAutoForJunction(project: CityProject, junctionId: string): void {
  project.markings = project.markings.filter(item => !(item.junctionId === junctionId && item.source === 'auto'));
  project.signals = project.signals.filter(item => !(item.junctionId === junctionId && item.source === 'auto'));
  project.streetlights = project.streetlights.filter(item => !(item.junctionId === junctionId && item.source === 'auto'));
}

function sameLevel(project: CityProject, crossing: RoadCrossing): boolean {
  if (crossing.relation !== 'same') return false;
  const a = project.roads.find(road => road.id === crossing.roadA);
  const b = project.roads.find(road => road.id === crossing.roadB);
  if (!a || !b) return false;
  return Math.abs(heightAt(project, a, crossing.tA) - heightAt(project, b, crossing.tB)) < 1.2;
}

export function rebuildJunctions(project: CityProject, affectedRoadIds?: ReadonlySet<string>, force = false, forceJunctionId?: string): void {
  const active = project.crossings.filter(crossing => sameLevel(project, crossing));
  const activeIds = new Set(active.map(crossing => crossing.id));
  project.junctions = project.junctions.filter(junction => {
    if (junction.crossingIds.some(id => activeIds.has(id))) return true;
    project.markings = project.markings.filter(marking => marking.junctionId !== junction.id);
    project.signals = project.signals.filter(signal => signal.junctionId !== junction.id);
    project.streetlights = project.streetlights.filter(light => light.junctionId !== junction.id);
    return false;
  });
  const groups: RoadCrossing[][] = [];
  for (const crossing of active) {
    let group = groups.find(items => items.some(item => (item.roadA === crossing.roadA || item.roadB === crossing.roadA || item.roadA === crossing.roadB || item.roadB === crossing.roadB) && Math.hypot(item.point.x - crossing.point.x, item.point.z - crossing.point.z) < 35));
    if (!group) { group = []; groups.push(group); }
    group.push(crossing);
  }
  const affectedGroups = groups.filter(group => !affectedRoadIds || group.some(crossing => affectedRoadIds.has(crossing.roadA) || affectedRoadIds.has(crossing.roadB)));
  const newJunctions: Junction[] = [];
  const preservedIds = new Set<string>();
  for (const group of affectedGroups) {
    const roads: Array<{ road: RoadPath; t: number }> = [];
    for (const crossing of group) {
      const a = project.roads.find(road => road.id === crossing.roadA);
      const b = project.roads.find(road => road.id === crossing.roadB);
      if (a && !roads.some(item => item.road.id === a.id)) roads.push({ road: a, t: crossing.tA });
      if (b && !roads.some(item => item.road.id === b.id)) roads.push({ road: b, t: crossing.tB });
    }
    if (roads.length < 2) continue;
    const existing = project.junctions.find(junction => junction.crossingIds.some(id => group.some(crossing => crossing.id === id)) || (junction.roadIds.length === roads.length && junction.roadIds.every(id => roads.some(item => item.road.id === id)) && Math.hypot(junction.point.x - group[0]!.point.x, junction.point.z - group[0]!.point.z) < 35));
    if (existing && forceJunctionId && existing.id !== forceJunctionId) {
      preservedIds.add(existing.id); newJunctions.push(existing); continue;
    }
    if (existing && !force && (existing.locked || existing.agentTask)) {
      preservedIds.add(existing.id); newJunctions.push(existing); continue;
    }
    if (existing) removeAutoForJunction(project, existing.id);
    const junction = makeJunction(project, group, roads);
    // Keep a manually chosen radius while recomputing the junction geometry.
    if (existing && existing.source === 'manual' && !force) {
      junction.radius = existing.radius;
      junction.polygon = junctionPolygon(project, roads, junction.radius);
      junction.source = 'manual';
    }
    if (existing && existing.id !== junction.id) {
      for (const marking of project.markings) if (marking.junctionId === existing.id) marking.junctionId = junction.id;
      for (const signal of project.signals) if (signal.junctionId === existing.id) signal.junctionId = junction.id;
      for (const light of project.streetlights) if (light.junctionId === existing.id) light.junctionId = junction.id;
    }
    if (existing) {
      for (const approach of junction.approaches) {
        const old = existing.approaches.find(item => item.roadId === approach.roadId
          && Math.cos(approach.heading) * Math.cos(item.heading) + Math.sin(approach.heading) * Math.sin(item.heading) > 0.5);
        if (old?.laneMovements?.length === approach.laneCount) approach.laneMovements = [...old.laneMovements];
        else approach.laneMovements = defaultLaneMovements(approach.laneCount);
      }
      junction.laneConnections = laneConnections(junction, roads);
    }
    junction.polygon = junctionPolygon(project, roads, junction.radius);
    newJunctions.push(junction);
    project.markings.push(...autoMarkings(junction, project));
    project.signals.push(...autoSignals(junction));
    project.streetlights.push(...autoJunctionLights(junction));
  }
  const affectedRoadSet = affectedRoadIds;
  project.junctions = project.junctions.filter(junction => {
    if (preservedIds.has(junction.id)) return true;
    if (!newJunctions.some(item => item.id === junction.id)) {
      if (junction.source === 'auto' && (!affectedRoadSet || junction.roadIds.some(id => affectedRoadSet.has(id)))) {
        removeAutoForJunction(project, junction.id);
        return false;
      }
    }
    return true;
  });
  // Drop duplicate IDs if a preserved junction is also regenerated.
  const seen = new Set<string>();
  project.junctions = [...project.junctions.filter(item => !newJunctions.some(next => next.id === item.id)), ...newJunctions].filter(junction => {
    if (seen.has(junction.id)) return false;
    seen.add(junction.id); return true;
  });
}

export function refreshJunctionFacilities(project: CityProject, junction: Junction): void {
  project.markings = project.markings.filter(marking => !(marking.junctionId === junction.id && marking.source === 'auto'));
  project.signals = project.signals.filter(signal => !(signal.junctionId === junction.id && signal.source === 'auto'));
  project.streetlights = project.streetlights.filter(light => !(light.junctionId === junction.id && light.source === 'auto'));
  project.markings.push(...autoMarkings(junction, project));
  project.signals.push(...autoSignals(junction));
  project.streetlights.push(...autoJunctionLights(junction));
}

export function syncJunctionSignals(project: CityProject, junction: Junction): void {
  project.signals = project.signals.filter(signal => !(signal.junctionId === junction.id && signal.source === 'auto'));
  project.signals.push(...autoSignals(junction));
}

export function resizeJunction(project: CityProject, junction: Junction, radius: number): void {
  const crossings = project.crossings.filter(crossing => junction.crossingIds.includes(crossing.id));
  const roads: Array<{ road: RoadPath; t: number }> = [];
  for (const crossing of crossings) {
    const a = project.roads.find(road => road.id === crossing.roadA);
    const b = project.roads.find(road => road.id === crossing.roadB);
    if (a && !roads.some(item => item.road.id === a.id)) roads.push({ road: a, t: crossing.tA });
    if (b && !roads.some(item => item.road.id === b.id)) roads.push({ road: b, t: crossing.tB });
  }
  if (roads.length < 2) return;
  junction.radius = clamp(radius, 8, 70);
  junction.polygon = junctionPolygon(project, roads, junction.radius);
  junction.approaches = roads.flatMap(({ road, t }) => approachDirections(road, t));
  junction.laneConnections = laneConnections(junction, roads);
  junction.source = 'manual';
}

export function applyJunctionLanePlans(project: CityProject, junction: Junction, plans: LaneMovement[][]): void {  junction.approaches.forEach((approach, index) => {
    const laneCount = Math.max(1, approach.laneCount);
    const source = plans[index] ?? approach.laneMovements ?? defaultLaneMovements(laneCount);
    approach.laneMovements = Array.from({ length: laneCount }, (_, lane) => source[lane] ?? 'all');
  });
  const roads = junction.roadIds.map(id => project.roads.find(road => road.id === id)).filter((road): road is RoadPath => !!road)
    .map(road => {
      const crossing = project.crossings.find(item => junction.crossingIds.includes(item.id) && (item.roadA === road.id || item.roadB === road.id));
      return { road, t: crossing ? (crossing.roadA === road.id ? crossing.tA : crossing.tB) : 0.5 };
    });
  junction.laneConnections = laneConnections(junction, roads);
  junction.source = 'manual';
  project.markings = project.markings.filter(marking => !(marking.junctionId === junction.id && marking.source === 'auto'));
  project.markings.push(...autoMarkings(junction, project));
}

export function resetJunctionLanePlans(project: CityProject, junction: Junction): void {
  applyJunctionLanePlans(project, junction, junction.approaches.map(approach => defaultLaneMovements(approach.laneCount)));
}

export function regenerateRoadLights(project: CityProject, road: RoadPath, spacing = 45, side: RoadPath['lightSide'] = 'right'): void {
  project.streetlights = project.streetlights.filter(light => !(light.roadId === road.id && light.source === 'auto' && !light.junctionId));
  road.lightSpacing = spacing; road.lightSide = side;
  const sample = sampleControls(road.controls);
  let length = 0;
  const cumulative = [0];
  for (let i = 1; i < sample.length; i++) { length += Math.hypot(sample[i]!.x - sample[i - 1]!.x, sample[i]!.z - sample[i - 1]!.z); cumulative.push(length); }
  const sides = side === 'both' ? [-1, 1] : [side === 'left' ? -1 : 1];
  for (let distance = spacing / 2; distance < length; distance += spacing) {
    let index = 1;
    while (index < cumulative.length - 1 && cumulative[index]! < distance) index++;
    const a = sample[index - 1]!, b = sample[index]!;
    const span = Math.max(0.001, cumulative[index]! - cumulative[index - 1]!);
    const t = clamp((distance - cumulative[index - 1]!) / span, 0, 1);
    const heading = Math.atan2(b.x - a.x, -(b.z - a.z));
    const right = rightOf(heading);
    const point = { x: a.x + (b.x - a.x) * t, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: a.z + (b.z - a.z) * t };
    for (const sign of sides) {
      const lightPoint = { x: point.x + right.x * sign * (roadWidth(road) / 2 + 1.2), y: point.y, z: point.z + right.z * sign * (roadWidth(road) / 2 + 1.2) };
      if (project.junctions.some(junction => Math.hypot(lightPoint.x - junction.point.x, lightPoint.z - junction.point.z) < junction.radius + 4)) continue;
      project.streetlights.push({
        id: uid('light'), roadId: road.id,
        position: lightPoint,
        heading: Math.atan2(right.x * sign, -(right.z * sign)), side: sign > 0 ? 'right' : 'left', source: 'auto', locked: false,
      });
    }
  }
}

export function rebuildEngineering(project: CityProject, affectedRoadIds?: ReadonlySet<string>): void {
  const oldAuto = project.engineering.filter(work => work.crossingId.startsWith('water:') || work.source !== 'auto' || (!!affectedRoadIds && !affectedRoadIds.has(work.roadId)));
  const next: EngineeringWork[] = [...oldAuto];
  for (const crossing of project.crossings) {
    if (affectedRoadIds && !affectedRoadIds.has(crossing.roadA) && !affectedRoadIds.has(crossing.roadB)) continue;
    const relation = crossing.relation;
    if (relation === 'same' || relation === 'agent') continue;
    const overRoad = relation === 'a-over' ? crossing.roadA : relation === 'b-over' ? crossing.roadB : undefined;
    const underRoad = relation === 'a-under' ? crossing.roadA : relation === 'b-under' ? crossing.roadB : undefined;
    if (overRoad) {
      if (!next.some(work => work.crossingId === crossing.id && work.roadId === overRoad)) next.push({
        id: uid('work'), roadId: overRoad, crossingId: crossing.id,
        kind: crossing.kind === 'bridge' ? 'bridge' : 'overpass',
        startT: clamp((overRoad === crossing.roadA ? crossing.tA : crossing.tB) - 0.08, 0.02, 0.98),
        endT: clamp((overRoad === crossing.roadA ? crossing.tA : crossing.tB) + 0.08, 0.02, 0.98),
        clearance: crossing.clearance, source: 'auto', locked: false, agentTask: false,
      });
    }
    if (underRoad) {
      if (!next.some(work => work.crossingId === crossing.id && work.roadId === underRoad)) next.push({
        id: uid('work'), roadId: underRoad, crossingId: crossing.id,
        kind: crossing.kind === 'culvert' ? 'culvert' : 'tunnel',
        startT: clamp((underRoad === crossing.roadA ? crossing.tA : crossing.tB) - 0.07, 0.02, 0.98),
        endT: clamp((underRoad === crossing.roadA ? crossing.tA : crossing.tB) + 0.07, 0.02, 0.98),
        clearance: crossing.clearance, source: 'auto', locked: false, agentTask: false,
      });
    }
  }
  project.engineering = next;
}

export function removeRoadAutoFeatures(project: CityProject, roadId: string): void {
  project.junctions = project.junctions.filter(junction => !(junction.roadIds.includes(roadId) && junction.source === 'auto'));
  project.markings = project.markings.filter(marking => marking.roadId !== roadId || marking.source !== 'auto');
  project.signals = project.signals.filter(signal => signal.roadId !== roadId || signal.source !== 'auto');
  project.streetlights = project.streetlights.filter(light => light.roadId !== roadId || light.source !== 'auto');
  project.engineering = project.engineering.filter(work => work.roadId !== roadId || work.source !== 'auto');
}
