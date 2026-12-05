import { engineeringExcluded } from './EngineeringRangeOverrides';
import { enforceServiceJunctionMarkings, rebuildServiceJunctionGroups, syncCompoundLaneContinuities } from './ServiceJunctions';
import { heightAt, nearestT, planarRoadSample, pointOnRoadAt, roadStationAt, tangentAt, type PlanarRoadSample } from './geometry';
import { isExpresswayMainline, roadWidth, laneCountOf, laneWidthOf, medianWidthOf, presetOf } from './presets';
import { JUNCTION_PRESETS, defaultSignalHeadStyle, signalConfigOf } from './JunctionPresets';
import { buildJunctionSignalPlan, signalGroupForApproach } from './SignalTiming';
import { geometrySignature } from './PlanningGeometry';
import { roadSpecAt } from './RoadSpecifications';
import { findRoundaboutForCrossing, isRoundaboutControlledCrossing } from './RoadElevation';
import { syncRoundaboutJunction } from './RoundaboutSystem';
import type {
  CityProject, EngineeringWork, Junction, JunctionApproach, JunctionType, LaneConnection, LaneMovement, Marking,
  JunctionPresetId, Movement, Point, RoadCrossing, RoadPath, TrafficSignal,
} from './types';

const TAU = Math.PI * 2;
export const CITYBUILDER_INFRASTRUCTURE_VERSION = 5;
const END_EPSILON = 1e-6;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const norm = (angle: number) => { let a = angle % TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU; return a; };
function uid(prefix: string): string { return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`; }
function rightOf(heading: number): Point { return { x: Math.cos(heading), y: 0, z: Math.sin(heading) }; }
function forwardOf(heading: number): Point { return { x: Math.sin(heading), y: 0, z: -Math.cos(heading) }; }

function boundaryExtent(junction: Junction, origin: Point, heading: number): number {
  const forward = forwardOf(heading);
  return Math.max(0, ...junction.polygon.map(point => (point.x - origin.x) * forward.x + (point.z - origin.z) * forward.z));
}

function approachSetback(junction: Junction, approach: JunctionApproach): number {
  // Use the actual pavement boundary; radius alone underestimates oblique/wide mouths.
  return boundaryExtent(junction, approach.point, approach.heading + Math.PI);
}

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

function roadEndFlags(road: RoadPath, t: number): { atStart: boolean; atEnd: boolean } {
  const len = planarRoadSample(road).length;
  return {
    atStart: t <= END_EPSILON || (t < 0.02 && t * len <= 0.35),
    atEnd: t >= 1 - END_EPSILON || (t > 0.98 && (1 - t) * len <= 0.35),
  };
}

function approachDirections(road: RoadPath, t: number, allArms = false): JunctionApproach[] {
  road = roadSpecAt(road, t);
  const point = pointOnRoadAt(road, t);
  const heading = tangentAt(road, t).angle;
  const width = roadWidth(road);
  const direction = allArms ? 'two-way' : road.travelDirection ?? 'two-way';
  const total = laneCountOf(road);
  const split = { forward: Math.floor(total / 2) || 1, reverse: Math.ceil(total / 2) };
  const { atStart, atEnd } = roadEndFlags(road, t);
  const list: JunctionApproach[] = [];
  if (direction !== 'reverse' && !atStart) list.push({ roadId: road.id, t, incoming: true, point, heading, width, laneCount: direction === 'two-way' ? split.forward : total });
  if (direction !== 'forward' && !atEnd) list.push({ roadId: road.id, t, incoming: true, point, heading: norm(heading + Math.PI), width, laneCount: direction === 'two-way' ? split.reverse : total });
  return list;
}

function defaultLaneMovements(count: number): LaneMovement[] {
  const n = Math.max(1, Math.round(count));
  if (n === 1) return ['all'];
  return Array.from({ length: n }, (_, index) => index === 0 ? 'left' : index === n - 1 ? 'straight-right' : 'straight');
}

function junctionPolygon(project: CityProject, roads: Array<{ road: RoadPath; t: number }>, radius: number): Point[] {
  const maxHalf = Math.max(4, ...roads.map(({ road }) => roadWidth(road) / 2));
  const armReach = Math.max(radius * 1.25, maxHalf + 5.5);
  const arms: Array<{
    angle: number;
    leftCorner: Point;
    rightCorner: Point;
    origin: Point;
    dir: Point;
    right: Point;
    half: number;
  }> = [];

  for (const { road, t } of roads) {
    const heading = tangentAt(road, t).angle;
    const { atStart, atEnd } = roadEndFlags(road, t);
    const origin = {
      x: pointOnRoadAt(road, t).x,
      y: pointOnRoadAt(road, t).y + heightAt(project, road, t),
      z: pointOnRoadAt(road, t).z,
    };
    const half = roadWidth(road) / 2;
    const armSigns = atStart ? [1] : atEnd ? [-1] : [-1, 1];
    for (const sign of armSigns) {
      const dir = forwardOf(sign > 0 ? heading : norm(heading + Math.PI));
      // Edge normals pointing to right/left when looking OUTWARD from junction center along dir
      const outRight = { x: -dir.z, y: 0, z: dir.x };
      const reach = armReach;
      const mouthCenter = { x: origin.x + dir.x * reach, y: origin.y, z: origin.z + dir.z * reach };
      const leftCorner = { x: mouthCenter.x - outRight.x * half, y: origin.y, z: mouthCenter.z - outRight.z * half };
      const rightCorner = { x: mouthCenter.x + outRight.x * half, y: origin.y, z: mouthCenter.z + outRight.z * half };
      arms.push({
        angle: Math.atan2(dir.z, dir.x),
        leftCorner,
        rightCorner,
        origin,
        dir,
        right: outRight,
        half,
      });
    }
  }

  if (arms.length < 3) {
    const pts: Point[] = [];
    for (const a of arms) pts.push(a.leftCorner, a.rightCorner);
    return convexHull(pts);
  }

  // Sort arms cyclically around center so adjacent road mouths connect in order without crossing center
  arms.sort((a, b) => a.angle - b.angle);
  const hasOpposite = arms.some((a, i) => arms.slice(i + 1).some(b => Math.abs(norm(a.angle - b.angle)) > Math.PI * 5 / 6));
  // Build clean T/Y shaped perimeter with smooth curb fillets between adjacent arms <= 145 degrees apart
  if (arms.length === 3 && hasOpposite) {
    const poly: Point[] = [];
    for (let i = 0; i < arms.length; i++) {
      const cur = arms[i]!;
      const next = arms[(i + 1) % arms.length]!;
      poly.push(cur.leftCorner, cur.rightCorner);
      let sweep = next.angle - cur.angle;
      if (sweep <= 0) sweep += TAU;
      if (sweep < Math.PI * 0.82) {
        // Intersect cur.rightEdge ray with next.leftEdge ray to compute smooth concave T-throat curb fillet
        const cStart = { x: cur.origin.x + cur.right.x * cur.half, y: cur.origin.y, z: cur.origin.z + cur.right.z * cur.half };
        const nStart = { x: next.origin.x - next.right.x * next.half, y: next.origin.y, z: next.origin.z - next.right.z * next.half };
        const denom = cur.dir.x * next.dir.z - cur.dir.z * next.dir.x;
        if (Math.abs(denom) > 0.12) {
          const dx = nStart.x - cStart.x, dz = nStart.z - cStart.z;
          const tc = (dx * next.dir.z - dz * next.dir.x) / denom;
          const corner = { x: cStart.x + cur.dir.x * tc, y: cur.origin.y, z: cStart.z + cur.dir.z * tc };
          const toCur = { x: cur.rightCorner.x - corner.x, z: cur.rightCorner.z - corner.z };
          const toNext = { x: next.leftCorner.x - corner.x, z: next.leftCorner.z - corner.z };
          const lenC = Math.hypot(toCur.x, toCur.z), lenN = Math.hypot(toNext.x, toNext.z);
          if (lenC > 1.5 && lenN > 1.5) {
            const filletDist = Math.min(lenC * 0.65, lenN * 0.65, Math.max(3, radius * 0.4));
            const p0 = { x: corner.x + (toCur.x / lenC) * filletDist, y: corner.y, z: corner.z + (toCur.z / lenC) * filletDist };
            const p2 = { x: corner.x + (toNext.x / lenN) * filletDist, y: corner.y, z: corner.z + (toNext.z / lenN) * filletDist };
            for (const f of [0.25, 0.5, 0.75]) {
              const mf = 1 - f;
              poly.push({
                x: mf * mf * p0.x + 2 * mf * f * corner.x + f * f * p2.x,
                y: corner.y,
                z: mf * mf * p0.z + 2 * mf * f * corner.z + f * f * p2.z,
              });
            }
          }
        }
      }
    }
    return poly;
  }

  return convexHull(arms.flatMap(a => [a.leftCorner, a.rightCorner]));
}

function movementOf(inHeading: number, outHeading: number): Movement {
  const delta = norm(outHeading - inHeading);
  // Continuation is determined by travel tangents, including differently named paths.
  if (Math.abs(delta) <= Math.PI / 4) return 'straight';
  if (Math.abs(delta) > Math.PI * 5 / 6) return 'uturn';
  return delta > 0 ? 'right' : 'left';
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

function roundaboutPath(junction: Junction, start: Point, end: Point): Point[] {
  const center = junction.point, radius = junction.radius * 0.65;
  const entry = Math.atan2(start.z - center.z, start.x - center.x) - 0.28;
  const exit = Math.atan2(end.z - center.z, end.x - center.x) + 0.28;
  let sweep = ((entry - exit) % TAU + TAU) % TAU;
  if (sweep < 0.05) sweep += TAU;
  const steps = Math.max(8, Math.ceil(sweep * radius / 3));
  const points: Point[] = [{ ...start }];
  for (let i = 0; i <= steps; i++) {
    const angle = entry - sweep * i / steps;
    points.push({ x: center.x + Math.cos(angle) * radius, y: start.y + (end.y - start.y) * i / steps, z: center.z + Math.sin(angle) * radius });
  }
  points.push({ ...end });
  return points;
}

function allowedMovements(movement: LaneMovement): Movement[] {
  if (movement === 'left-straight') return ['left', 'straight'];
  if (movement === 'straight-right') return ['straight', 'right'];
  if (movement === 'left-right') return ['left', 'right'];
  if (movement === 'all') return ['left', 'straight', 'right'];
  return [movement];
}

function exitDirections(road: RoadPath, t: number): Array<{ heading: number; laneCount: number }> {
  const heading = tangentAt(road, t).angle, total = laneCountOf(road);
  const direction = road.travelDirection ?? 'two-way';
  const { atStart, atEnd } = roadEndFlags(road, t);
  const exits: Array<{ heading: number; laneCount: number }> = [];
  if (direction !== 'reverse' && !atEnd) exits.push({ heading, laneCount: direction === 'two-way' ? Math.max(1, Math.floor(total / 2)) : total });
  if (direction !== 'forward' && !atStart) exits.push({ heading: norm(heading + Math.PI), laneCount: direction === 'two-way' ? Math.ceil(total / 2) : total });
  return exits;
}

function laneOffset(road: RoadPath, lane: number, count: number): number {
  return (road.travelDirection ?? 'two-way') === 'two-way'
    ? medianWidthOf(road) / 2 + laneWidthOf(road) * (lane + 0.5)
    : laneWidthOf(road) * (lane + 0.5 - count / 2);
}

function availableMovements(approach: JunctionApproach, roads: Array<{ road: RoadPath; t: number }>): Set<Movement> {
  return new Set(roads.flatMap(({ road, t }) => exitDirections(road, t).map(exit => movementOf(approach.heading, exit.heading))));
}

function movementsToken(movements: Movement[]): LaneMovement {
  if (movements.length >= 3) return 'all';
  if (movements.length === 2) return movements.includes('straight') ? movements.includes('left') ? 'left-straight' : 'straight-right' : 'left-right';
  return movements[0] ?? 'straight';
}

function autoLaneMovements(approach: JunctionApproach, roads: Array<{ road: RoadPath; t: number }>): LaneMovement[] {
  const available = availableMovements(approach, roads);
  return defaultLaneMovements(approach.laneCount).map(movement => {
    const valid = allowedMovements(movement).filter(item => available.has(item));
    if (valid.length) return movementsToken(valid);
    return movementsToken((['straight', 'left', 'right'] as Movement[]).filter(item => available.has(item)).slice(0, 1));
  });
}

function roadsForJunction(project: CityProject, junction: Junction): Array<{ road: RoadPath; t: number }> {
  const result:Array<{road:RoadPath;t:number}>=[];
  for(const approach of junction.approaches){const road=project.roads.find(r=>r.id===approach.roadId);if(road&&!result.some(r=>r.road.id===road.id&&Math.abs(r.t-approach.t)<1e-6))result.push({road:roadSpecAt(road,approach.t),t:approach.t});}
  return result;
}

export function junctionLaneIssues(project: CityProject, junction: Junction): Array<{ approachIndex: number; laneIndex: number; movements: Movement[] }> {
  const roads = roadsForJunction(project, junction);
  return junction.approaches.flatMap((approach, approachIndex) => {
    const available = availableMovements(approach, roads);
    return (approach.laneMovements ?? autoLaneMovements(approach, roads)).flatMap((movement, laneIndex) => {
      const missing = allowedMovements(movement).filter(item => !available.has(item));
      return missing.length ? [{ approachIndex, laneIndex, movements: missing }] : [];
    });
  });
}

function laneConnections(junction: Junction, roads: Array<{ road: RoadPath; t: number }>): LaneConnection[] {
  const connections: LaneConnection[] = [];
  for (const road of roads) {
    for (const approach of junction.approaches.filter(item => item.roadId === road.road.id && Math.abs(item.t-road.t)<1e-6)) {
      const movements = approach.laneMovements?.length ? approach.laneMovements : defaultLaneMovements(approach.laneCount);
      const inRight = rightOf(approach.heading);
      for (let laneIndex = 0; laneIndex < approach.laneCount; laneIndex++) {
        const desired = allowedMovements(movements[Math.min(laneIndex, movements.length - 1)] ?? 'all');
        const candidates: Array<{ roadId: string; t: number; outHeading: number; movement: Movement; score: number; toLane: number; laneCount: number }> = [];
        for (const other of roads) {
          for (const exit of exitDirections(other.road, other.t)) {
            const outHeading = exit.heading, targetLanes = exit.laneCount;
            const delta = norm(outHeading - approach.heading);
            const movement = movementOf(approach.heading, outHeading);
            if (!desired.includes(movement)) continue;
            const toLane = movement === 'left' || movement === 'uturn' ? 0 : movement === 'right' ? targetLanes - 1 : Math.min(laneIndex, targetLanes - 1);
            const score = Math.abs(Math.abs(delta) - (movement === 'straight' ? 0 : movement === 'uturn' ? Math.PI : Math.PI / 2));
            const candidate = { roadId: other.road.id, t: other.t, outHeading, movement, score, toLane, laneCount: targetLanes };
            const existingIndex = candidates.findIndex(item => item.movement === movement);
            if (existingIndex < 0) candidates.push(candidate);
            else if (score < candidates[existingIndex]!.score) candidates[existingIndex] = candidate;
          }
        }
        for (const candidate of candidates) {
          const targetRoad = roads.find(item => item.road.id === candidate.roadId && Math.abs(item.t-candidate.t)<1e-6)?.road;
          if (!targetRoad) continue;
          const otherPoint = pointOnRoadAt(targetRoad, candidate.t);
          const outRight = rightOf(candidate.outHeading);
          const offset = laneOffset(road.road, laneIndex, approach.laneCount);
          const targetOffset = laneOffset(targetRoad, candidate.toLane, candidate.laneCount);
          const start = {
            x: approach.point.x - forwardOf(approach.heading).x * approachSetback(junction, approach) + inRight.x * offset,
            y: approach.point.y,
            z: approach.point.z - forwardOf(approach.heading).z * approachSetback(junction, approach) + inRight.z * offset,
          };
          const extent=boundaryExtent(junction, otherPoint, candidate.outHeading);
          const exitExtent = junction.compoundJunctionId ? extent : Math.max(junction.radius * .65,extent);
          const end = {
            x: otherPoint.x + forwardOf(candidate.outHeading).x * (exitExtent + 1.2) + outRight.x * targetOffset,
            y: otherPoint.y,
            z: otherPoint.z + forwardOf(candidate.outHeading).z * (exitExtent + 1.2) + outRight.z * targetOffset,
          };
          connections.push({
            id: uid('lane'), fromRoadId: road.road.id, toRoadId: targetRoad.id,
            fromT: road.t, toT: candidate.t, movement: candidate.movement, fromLane: laneIndex, toLane: candidate.toLane,
            points: junction.layout === 'roundabout' ? roundaboutPath(junction, start, end)
              : lanePath(start, { x: junction.point.x, y: junction.point.y, z: junction.point.z }, end),
            source: 'auto',
            fromDirection: Math.cos(approach.heading-tangentAt(road.road,road.t).angle)>0?'forward':'reverse',
            toDirection: Math.cos(candidate.outHeading-tangentAt(targetRoad,candidate.t).angle)>0?'forward':'reverse',
          });
        }
      }
    }
  }
  return connections;
}

function junctionType(roads: Array<{ road: RoadPath; t: number }>): JunctionType {
  const arms: number[] = [];
  for (const { road, t } of roads) {
    const heading = tangentAt(road, t).angle;
    const { atStart, atEnd } = roadEndFlags(road, t);
    for (const angle of [ ...(!atEnd ? [heading] : []), ...(!atStart ? [norm(heading + Math.PI)] : []) ]) {
      if (!arms.some(existing => Math.abs(norm(angle - existing)) < Math.PI / 12)) arms.push(angle);
    }
  }
  if (arms.length > 4) return 'multi';
  const oppositePairs = arms.reduce((count, angle, index) => count + arms.slice(index + 1).filter(other => Math.abs(norm(angle - other)) > Math.PI * 5 / 6).length, 0);
  if (arms.length === 3) return oppositePairs ? 't-junction' : 'y-junction';
  if (arms.length === 4) {
    const acute = Math.abs(norm(arms[0]! - arms.find(angle => Math.abs(norm(angle - arms[0]!)) > Math.PI / 6 && Math.abs(norm(angle - arms[0]!)) < Math.PI * 5 / 6)!));
    return oppositePairs === 2 && acute > Math.PI / 3 && acute < Math.PI * 2 / 3 ? 'cross' : 'oblique';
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
  for (const approach of approaches) if (roads.filter(r=>r.road.id===approach.roadId).length>1) approach.stationKey=`station:${approach.t.toFixed(6)}`;
  for (const approach of approaches) {
    const road = roads.find(item => item.road.id === approach.roadId && Math.abs(item.t-approach.t)<1e-6)!.road;
    approach.point = { ...approach.point, y: pointOnRoadAt(road, approach.t).y + heightAt(project, road, approach.t) };
  }
  for (const approach of approaches) approach.laneMovements = autoLaneMovements(approach, roads);
  const id = `junction:${crossings.map(crossing => crossing.id).sort().join('|')}`;
  const signalized = roads.length >= 3 || (roads.length === 2 && width >= 14 && Math.max(...roads.map(({ road }) => road.speedLimit)) >= 45);
  const base: Junction = {
    id, crossingIds: crossings.map(crossing => crossing.id).sort(), point, type: junctionType(roads),
    roadIds: [...new Set(roads.map(({ road }) => road.id))], radius, polygon: junctionPolygon(project, roads, radius),
    approaches, laneConnections: [], signalized, source: 'auto', locked: false, agentTask: false,
  };
  configurePreset(base, roads, project.junctionPresetId ?? 'auto');
  updateJunctionGeometry(project, base, roads);
  base.geometryKey = junctionGeometryKey(project, crossings, roads);
  return base;
}

function junctionGeometryKey(project: CityProject, crossings: RoadCrossing[], roads: Array<{ road: RoadPath; t: number }>): string {
  return geometrySignature({ laneDefaults: 2, points: crossings.map(crossing => [crossing.id, crossing.point, crossing.relation, crossing.clearance]),
    roads: roads.map(({ road, t }) => {
      const sample = planarRoadSample(road), spec = roadSpecAt(road, t);
      const { atStart, atEnd } = roadEndFlags(road, t);
      return [road.id, roadWidth(spec), laneCountOf(spec), spec.travelDirection, atStart, atEnd, heightAt(project, road, t),
        [-25, 0, 25].map(offset => { const p = roadStationAt(sample, t * sample.length + offset).point; return [p.x.toFixed(3), p.y.toFixed(3), p.z.toFixed(3)]; })];
    }) });
}

function configurePreset(junction: Junction, roads: Array<{ road: RoadPath; t: number }>, presetId: JunctionPresetId): void {
  const preset = JUNCTION_PRESETS[presetId] ?? JUNCTION_PRESETS.auto;
  const width = Math.max(...roads.map(({ road }) => roadWidth(road)));
  junction.presetId = presetId;
  junction.layout = preset.layout;
  junction.radius = Math.max(preset.minRadius, (width * 0.65 + 3) * (preset.layout === 'compact' ? 0.75 : 1));
  if (preset.layout === 'roundabout') junction.radius = Math.max(junction.radius, width * 1.25);
  junction.signalized = preset.signalized ?? (roads.length >= 3 || (width >= 14 && Math.max(...roads.map(({ road }) => road.speedLimit)) >= 45));
  junction.signalConfig = signalConfigOf(preset.signalConfig);
  if (presetId==='auto'||presetId==='urban') junction.signalConfig.headStyle=defaultSignalHeadStyle(roads.map(r=>r.road.presetId));
  junction.signalStyleSource=presetId==='auto'||presetId==='urban'?'auto':'manual';
}

function updateJunctionGeometry(project: CityProject, junction: Junction, roads: Array<{ road: RoadPath; t: number }>): void {
  junction.compoundBasePolygon = undefined;
  junction.polygon = junctionPolygon(project, roads, junction.radius);
  junction.islands = [];
  if (junction.layout === 'roundabout') {
    const circle = (radius: number) => Array.from({ length: 40 }, (_, index) => {
      const angle = index / 40 * TAU;
      return { x: junction.point.x + Math.cos(angle) * radius, y: junction.point.y, z: junction.point.z + Math.sin(angle) * radius };
    });
    junction.polygon = convexHull([...junction.polygon, ...circle(junction.radius)]);
    junction.islands.push(circle(junction.radius * 0.34));
  } else if (junction.layout === 'channelized') {
    for (const { road, t } of roads) {
      if ((road.travelDirection ?? 'two-way') !== 'two-way' || medianWidthOf(road) <= 0) continue;
      const heading = tangentAt(road, t).angle, forward = forwardOf(heading), right = rightOf(heading);
      const half = Math.min(2, medianWidthOf(road) / 2), p = pointOnRoadAt(road, t);
      const { atStart, atEnd } = roadEndFlags(road, t);
      for (const sign of [...(!atStart ? [-1] : []), ...(!atEnd ? [1] : [])]) {
        const base = { x: p.x + forward.x * sign * junction.radius, y: p.y, z: p.z + forward.z * sign * junction.radius };
        junction.islands.push([
          { x: base.x + right.x * half, y: base.y, z: base.z + right.z * half },
          { x: base.x - right.x * half, y: base.y, z: base.z - right.z * half },
          { x: base.x - forward.x * sign * 5, y: base.y, z: base.z - forward.z * sign * 5 },
        ]);
      }
    }
  }
  junction.laneConnections = laneConnections(junction, roads);
}

export function applyJunctionPreset(project: CityProject, junction: Junction, presetId: JunctionPresetId): void {
  if (junction.locked || junction.agentTask) return;
  const roads = roadsForJunction(project, junction);
  if (roads.length < 2) return;
  configurePreset(junction, roads, presetId);
  updateJunctionGeometry(project, junction, roads);
  junction.source = 'manual';
  refreshJunctionFacilities(project, junction);
}

type MarkingPose = Pick<Marking, 'position' | 'heading' | 'length' | 'width'>;

export function markingIntersectsJunction(junction: Junction, marking: MarkingPose): boolean {
  const along = forwardOf(marking.heading), across = rightOf(marking.heading);
  const rectangle = [-1, 1].flatMap(a => [-1, 1].map(b => ({
    x: marking.position.x + along.x * marking.length / 2 * a + across.x * marking.width / 2 * b,
    y: marking.position.y,
    z: marking.position.z + along.z * marking.length / 2 * a + across.z * marking.width / 2 * b,
  })));
  const axes = [along, across, ...junction.polygon.map((point, index) => {
    const next = junction.polygon[(index + 1) % junction.polygon.length]!;
    return { x: -(next.z - point.z), z: next.x - point.x };
  })];
  return axes.every(axis => {
    const a = rectangle.map(point => point.x * axis.x + point.z * axis.z), b = junction.polygon.map(point => point.x * axis.x + point.z * axis.z);
    return Math.max(...a) >= Math.min(...b) - 1e-6 && Math.max(...b) >= Math.min(...a) - 1e-6;
  });
}

function roadMouthStation(junction: Junction, approach: JunctionApproach, sample: PlanarRoadSample, outward: number): number | undefined {
  const anchor = approach.t * sample.length;
  let nearest: number | undefined, best = Infinity;
  for (let i = 1; i < sample.points.length; i++) {
    const a = sample.points[i - 1]!, b = sample.points[i]!, rx = b.x - a.x, rz = b.z - a.z;
    for (let j = 0; j < junction.polygon.length; j++) {
      const c = junction.polygon[j]!, d = junction.polygon[(j + 1) % junction.polygon.length]!;
      const sx = d.x - c.x, sz = d.z - c.z, denominator = rx * sz - rz * sx;
      if (Math.abs(denominator) < 1e-9) continue;
      const ax = c.x - a.x, az = c.z - a.z;
      const t = (ax * sz - az * sx) / denominator, u = (ax * rz - az * rx) / denominator;
      if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) continue;
      const distance = (sample.t[i - 1]! + (sample.t[i]! - sample.t[i - 1]!) * Math.max(0, Math.min(1, t))) * sample.length;
      const away = (distance - anchor) * outward;
      if (away >= -1e-5 && away < best) { best = away; nearest = distance; }
    }
  }
  return nearest;
}

function approachMarkingPose(project: CityProject, road: RoadPath, sample: PlanarRoadSample, distance: number, travel: number, kind: 'crosswalk' | 'stop-line', length: number, width: number): MarkingPose & { distance: number } {
  const station = roadStationAt(sample, distance), heading = norm(station.heading + (travel < 0 ? Math.PI : 0));
  const offset = kind === 'stop-line' && (road.travelDirection ?? 'two-way') === 'two-way' ? medianWidthOf(road) / 2 + length / 2 : 0;
  const right = rightOf(heading);
  return {
    position: { x: station.point.x + right.x * offset, y: station.point.y + heightAt(project, road, station.t), z: station.point.z + right.z * offset },
    heading: heading + Math.PI / 2, length, width, distance,
  };
}

function placeApproachMarking(project: CityProject, junction: Junction, road: RoadPath, approach: JunctionApproach, sample: PlanarRoadSample, kind: 'crosswalk' | 'stop-line', crosswalkStation?: number, crosswalkWidth = 3.2): (MarkingPose & { distance: number }) | undefined {
  const travel = Math.cos(approach.heading - tangentAt(road, approach.t).angle) > 0 ? 1 : -1, outward = -travel;
  const width = kind === 'crosswalk' ? 3.2 : 0.45;
  const mouth = roadMouthStation(junction, approach, sample, outward);
  if (mouth === undefined) return undefined;
  const length = kind === 'crosswalk' ? roadWidth(road) - 2 * presetOf(road).sidewalk : approach.laneCount * laneWidthOf(road);
  if (kind === 'crosswalk') {
    // Crosswalks may lie inside the junction pavement, immediately past the lane end.
    const distance = mouth - outward * (width / 2 + 0.2);
    if (distance < 0 || distance > sample.length) return undefined;
    return approachMarkingPose(project, road, sample, distance, travel, kind, length, width);
  }
  // Stop lines stay at the approach lane end, just outside the junction pavement.
  let start = mouth + outward * (width / 2 + 0.2);
  if (crosswalkStation !== undefined) {
    const clear = crosswalkStation + outward * (crosswalkWidth / 2 + width / 2 + 0.05);
    start = outward > 0 ? Math.max(start, clear) : Math.min(start, clear);
  }
  for (let step = 0; step < 128; step++) {
    const distance = start + outward * step * 0.5;
    if (distance < 0 || distance > sample.length) return undefined;
    const pose = approachMarkingPose(project, road, sample, distance, travel, kind, length, width);
    if (!markingIntersectsJunction(junction, pose)) return pose;
  }
  return undefined;
}

function autoMarkings(junction: Junction, project: CityProject): Marking[] {
  const markings: Marking[] = [];
  for (const approach of junction.approaches) {
    const sourceRoad = project.roads.find(item => item.id === approach.roadId);
    if (!sourceRoad) continue;
    const road = roadSpecAt(sourceRoad, approach.t);
    const heading = approach.heading;
    const key = approachKey(approach, road);
    const sample = planarRoadSample(road);
    const crosswalk = placeApproachMarking(project, junction, road, approach, sample, 'crosswalk');
    if (!crosswalk) continue;
    markings.push({
      id: uid('mark'), autoKey: `${key}:crosswalk`, junctionId: junction.id, roadId: approach.roadId, kind: 'crosswalk',
      position: crosswalk.position, heading: crosswalk.heading, length: crosswalk.length, width: crosswalk.width, source: 'auto', locked: false,
    });
    const stop = placeApproachMarking(project, junction, road, approach, sample, 'stop-line', crosswalk.distance);
    if (!stop) continue;
    markings.push({ id: uid('mark'), autoKey: `${key}:stop-line`, junctionId: junction.id, roadId: approach.roadId, kind: 'stop-line',
      position: stop.position, heading: stop.heading, length: stop.length, width: stop.width, source: 'auto', locked: false });
    const movements = approach.laneMovements ?? defaultLaneMovements(approach.laneCount);
    for (let laneIndex = 0; laneIndex < approach.laneCount; laneIndex++) {
      const token = movements[Math.min(laneIndex, movements.length - 1)] ?? 'all';
      const movement: Movement = allowedMovements(token)[0]!;
      const offset = laneOffset(road, laneIndex, approach.laneCount);
      const outward = Math.cos(heading - tangentAt(road, approach.t).angle) > 0 ? -1 : 1;
      const distance = stop.distance + outward * 9;
      if (distance < 0 || distance > sample.length) continue;
      const station = roadStationAt(sample, distance), arrowHeading = norm(station.heading + (outward > 0 ? Math.PI : 0)), arrowRight = rightOf(arrowHeading);
      const arrowPosition = { x: station.point.x + arrowRight.x * offset, y: station.point.y, z: station.point.z + arrowRight.z * offset };
      markings.push({
        id: uid('mark'), autoKey: `${key}:arrow:${laneIndex}`, junctionId: junction.id, roadId: approach.roadId, kind: 'arrow', laneIndex,
        position: arrowPosition,
        heading: arrowHeading, length: 4.5, width: 1.1, source: 'auto', locked: false, movement, laneMovement: token,
      });
    }
  }
  // Exit-only arms still need a crossing; they do not receive an incoming stop line.
  for (const { road, t } of roadsForJunction(project, junction)) for (const arm of approachDirections(road, t, true)) {
    const key = `${approachKey(arm, road)}:crosswalk`;
    if (markings.some(marking => marking.autoKey === key)) continue;
    const crossing = placeApproachMarking(project, junction, road, arm, planarRoadSample(road), 'crosswalk');
    if (crossing) markings.push({ id: uid('mark'), autoKey: key, junctionId: junction.id, roadId: road.id, kind: 'crosswalk',
      position: crossing.position, heading: crossing.heading, length: crossing.length, width: crossing.width, source: 'auto', locked: false });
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

function approachKey(approach: JunctionApproach, road: RoadPath): string {
  const direction = Math.cos(approach.heading - tangentAt(road, approach.t).angle) > 0 ? 'forward' : 'reverse';
  return `${road.id}:${direction}${approach.stationKey?':'+approach.stationKey:''}`;
}

function autoSignals(junction: Junction, project: CityProject): TrafficSignal[] {
  if (!junction.signalized) return [];
  const signals: TrafficSignal[] = [];
  const config = signalConfigOf(junction.signalConfig);
  const plan = buildJunctionSignalPlan(project, junction);
  junction.approaches.forEach(approach => {
    const road = project.roads.find(item => item.id === approach.roadId);
    if (!road) return;
    const group = signalGroupForApproach(plan, approach);
    const forward = forwardOf(approach.heading);
    const right = rightOf(approach.heading);
    const farDistance = boundaryExtent(junction, approach.point, approach.heading) + 3;
    signals.push({
      id: uid('signal'), autoKey: `${approachKey(approach, road)}:signal`, junctionId: junction.id, roadId: approach.roadId, approachT: approach.t,
      position: {
        x: approach.point.x + forward.x * farDistance + right.x * (approach.width / 2 + 1.2),
        y: approach.point.y,
        z: approach.point.z + forward.z * farDistance + right.z * (approach.width / 2 + 1.2),
      },
      heading: norm(approach.heading + Math.PI), group,
      source: 'auto', locked: false,
      headStyle: config.headStyle, countdown: config.countdown,
    });
  });
  return signals;
}

function removeAutoForJunction(project: CityProject, junctionId: string): void {
  project.markings = project.markings.filter(item => !(item.junctionId === junctionId && item.source === 'auto' && !item.locked));
  project.signals = project.signals.filter(item => !(item.junctionId === junctionId && item.source === 'auto' && !item.locked));
  project.streetlights = project.streetlights.filter(item => !(item.junctionId === junctionId && item.source === 'auto' && !item.locked));
}

function detachJunctionFacilities(project: CityProject, junctionId: string): void {
  removeAutoForJunction(project, junctionId);
  for (const collection of [project.markings, project.signals, project.streetlights]) for (const item of collection) {
    if (item.junctionId !== junctionId) continue;
    project.orphanFacilities ??= [];
    if (!project.orphanFacilities.some(o => o.id === item.id)) project.orphanFacilities.push({ id:item.id,kind:'junction-facility',previousRoadId:item.roadId??'',reason:'原路口已改变或移除；手动设施保留，请重新关联或删除。' });
    item.junctionId = '';
  }
}

function withoutOverrides<T extends { junctionId?: string; roadId?: string; autoKey?: string; position: Point; kind?: string; laneIndex?: number; movement?: Movement; laneMovement?: LaneMovement; headStyle?: TrafficSignal['headStyle']; countdown?: boolean; group?: string }>(generated: T[], existing: T[], junctionId: string): T[] {
  const remaining = [...generated];
  for (const item of existing.filter(value => value.junctionId === junctionId)) {
    let index = item.autoKey ? remaining.findIndex(value => value.autoKey === item.autoKey) : -1;
    // Projects saved before autoKey existed still retain their manual adjustments.
    if (!item.autoKey) {
      let best = Infinity;
      remaining.forEach((value, candidate) => {
        if (value.roadId !== item.roadId || value.kind !== item.kind || value.laneIndex !== item.laneIndex) return;
        const distance = Math.hypot(value.position.x - item.position.x, value.position.z - item.position.z);
        if (distance < best) { best = distance; index = candidate; }
      });
    }
    if (index >= 0) {
      if (item.kind === 'arrow') {
        item.movement = remaining[index]!.movement; item.laneMovement = remaining[index]!.laneMovement;
      }
      if (remaining[index]!.headStyle !== undefined) {
        item.headStyle = remaining[index]!.headStyle; item.countdown = remaining[index]!.countdown;
        item.group = remaining[index]!.group;
      }
      remaining.splice(index, 1);
    }
  }
  return remaining;
}

function appendJunctionFacilities(project: CityProject, junction: Junction): void {
  project.markings.push(...withoutOverrides(autoMarkings(junction, project), project.markings, junction.id));
  if (!junction.signalized) project.signals = project.signals.filter(signal => signal.junctionId !== junction.id);
  project.signals.push(...withoutOverrides(autoSignals(junction, project), project.signals, junction.id));
  constrainJunctionMarkings(project, junction);
}

export function constrainJunctionMarkings(project: CityProject, junction: Junction): void {
  const markings = project.markings.filter(marking => marking.junctionId === junction.id && (marking.kind === 'stop-line' || marking.kind === 'crosswalk'))
    .sort((a, b) => Number(a.kind === 'stop-line') - Number(b.kind === 'stop-line'));
  const samples = new Map<string, PlanarRoadSample>();
  for (const marking of markings) {
    const road = project.roads.find(item => item.id === marking.roadId);
    if (!road) continue;
    const candidates = marking.kind === 'crosswalk'
      ? roadsForJunction(project, junction).filter(item => item.road.id === road.id).flatMap(item => approachDirections(item.road, item.t, true))
      : junction.approaches.filter(approach => approach.roadId === marking.roadId);
    const approach = candidates.find(item => marking.autoKey?.startsWith(approachKey(item, road)))
      ?? candidates.sort((a, b) => Math.abs(norm(marking.heading - a.heading - Math.PI / 2)) - Math.abs(norm(marking.heading - b.heading - Math.PI / 2)))[0];
    if (!approach) continue;
    let sample = samples.get(road.id);
    if (!sample) { sample = planarRoadSample(road); samples.set(road.id, sample); }
    const crosswalk = marking.kind === 'stop-line' ? markings.find(item => item.kind === 'crosswalk' && item.roadId === road.id
      && (item.autoKey === `${approachKey(approach, road)}:crosswalk` || (!item.autoKey && Math.cos(item.heading - marking.heading) > 0.5))) : undefined;
    const crosswalkDistance = crosswalk ? nearestT(road, crosswalk.position).t * sample.length : undefined;
    const outward = Math.cos(approach.heading - tangentAt(road, approach.t).angle) > 0 ? -1 : 1;
    const stopDistance = nearestT(road, marking.position).t * sample.length;
    const wrongOrder = marking.kind === 'stop-line' && crosswalk && crosswalkDistance !== undefined
      && (stopDistance - crosswalkDistance) * outward < crosswalk.width / 2 + marking.width / 2 + 0.05;
    if (marking.kind === 'stop-line' && (markingIntersectsJunction(junction, marking) || wrongOrder)) {
      const pose = placeApproachMarking(project, junction, road, approach, sample, 'stop-line', crosswalkDistance, crosswalk?.width);
      if (pose) { marking.position = pose.position; marking.heading = pose.heading; }
    }
  }
}

function areIncompatibleCorridorPair(a: RoadPath | undefined, b: RoadPath | undefined): boolean {
  if (!a || !b || a.id === b.id) return false;
  const aSvc = Boolean(a.serviceRoad) || a.presetId === 'service';
  const bSvc = Boolean(b.serviceRoad) || b.presetId === 'service';
  const aMain = isExpresswayMainline(a);
  const bMain = isExpresswayMainline(b);
  // Never merge an expressway/highway mainline with a parallel frontage/service road
  if ((aMain && bSvc) || (bMain && aSvc)) return true;
  // Never merge opposite-side or distinct parallel service roads into one giant cross-median junction
  if (aSvc && bSvc) {
    if (a.serviceRoad?.side && b.serviceRoad?.side && a.serviceRoad.side !== b.serviceRoad.side) return true;
    const sameParent = (a.parentRoadId ?? a.id) === (b.parentRoadId ?? b.id);
    if (!sameParent) return true;
  }
  return false;
}

function canClusterCrossings(
  item: RoadCrossing,
  crossing: RoadCrossing,
  roadById: ReadonlyMap<string, RoadPath>,
): boolean {
  const sharedId = item.roadA === crossing.roadA || item.roadA === crossing.roadB
    ? item.roadA
    : (item.roadB === crossing.roadA || item.roadB === crossing.roadB ? item.roadB : undefined);
  if (!sharedId) return false;
  if (Math.hypot(item.point.x - crossing.point.x, item.point.z - crossing.point.z) >= 35) return false;
  const otherItemId = item.roadA === sharedId ? item.roadB : item.roadA;
  const otherCrossId = crossing.roadA === sharedId ? crossing.roadB : crossing.roadA;
  return !areIncompatibleCorridorPair(roadById.get(otherItemId), roadById.get(otherCrossId));
}

function sameLevel(project: CityProject, crossing: RoadCrossing, roadMap?: ReadonlyMap<string, RoadPath>): boolean {
  if(crossing.decision==='pending')return false;
  if (crossing.relation !== 'same') return false;
  const a = roadMap ? roadMap.get(crossing.roadA) : project.roads.find(road => road.id === crossing.roadA);
  const b = roadMap ? roadMap.get(crossing.roadB) : project.roads.find(road => road.id === crossing.roadB);
  if (!a || !b) return false;
  const specA = roadSpecAt(a, crossing.tA), specB = roadSpecAt(b, crossing.tB);
  if ((!a.serviceRoad && specA.presetId === 'highway' && specA.accessControlled !== false)
    || (!b.serviceRoad && specB.presetId === 'highway' && specB.accessControlled !== false)) {
    return false;
  }
  return Math.abs(heightAt(project, a, crossing.tA) + pointOnRoadAt(a, crossing.tA).y
    - heightAt(project, b, crossing.tB) - pointOnRoadAt(b, crossing.tB).y) < 1.2;
}

export function rebuildJunctions(
  project: CityProject,
  affectedRoadIds?: ReadonlySet<string>,
  force = false,
  forceJunctionId?: string,
  focusRegion?: { point: { x: number; z: number }; radiusMeters?: number },
): void {
  const roadById = new Map(project.roads.map(r => [r.id, r]));
  const liveRoadIds = new Set(roadById.keys());
  const roundaboutJunctionIds = new Set((project.roundabouts ?? []).map(rb => rb.linkedJunctionId).filter((v): v is string => Boolean(v)));
  const frozenMainServiceJunctionIds = new Set<string>();
  for (const grp of project.mainServiceConnections ?? []) {
    if (grp.frozen) for (const jid of grp.junctionIds) frozenMainServiceJunctionIds.add(jid);
  }

  let candidateCrossings: RoadCrossing[];
  let localJunctionPool: Junction[];
  const focusR2 = focusRegion ? Math.pow(focusRegion.radiusMeters ?? 90, 2) : Infinity;
  const inFocus = (p: { x: number; z: number }) =>
    !focusRegion || ((p.x - focusRegion.point.x) ** 2 + (p.z - focusRegion.point.z) ** 2 <= focusR2);

  if (affectedRoadIds && affectedRoadIds.size > 0 && !force && !forceJunctionId && project.crossings.length > 0) {
    const crossingById = new Map(project.crossings.map(c => [c.id, c]));
    const localIds = new Set<string>();
    const seeds: RoadCrossing[] = [];
    for (const c of project.crossings) {
      if ((affectedRoadIds.has(c.roadA) || affectedRoadIds.has(c.roadB)) && inFocus(c.point)) {
        localIds.add(c.id);
        seeds.push(c);
      }
    }
    const localJunctionIds = new Set<string>();
    for (const j of project.junctions) {
      const hasDeletedRoad = j.roadIds.some(id => !liveRoadIds.has(id));
      const hasAffectedRoad = j.roadIds.some(id => affectedRoadIds.has(id)) && inFocus(j.point);
      const hasMissingCrossing = !roundaboutJunctionIds.has(j.id) && j.crossingIds.some(id => !crossingById.has(id));
      if (hasDeletedRoad || hasAffectedRoad || hasMissingCrossing || j.crossingIds.some(id => localIds.has(id))) {
        localJunctionIds.add(j.id);
        for (const id of j.crossingIds) {
          const c = crossingById.get(id);
          if (c && !localIds.has(c.id)) { localIds.add(c.id); seeds.push(c); }
        }
      }
    }
    // Expand spatially within 70m of seed crossings/junctions so multi-crossing junction clustering stays exact
    const anchors: Point[] = [
      ...seeds.map(s => s.point),
      ...project.junctions.filter(j => localJunctionIds.has(j.id)).map(j => j.point),
    ];
    if (anchors.length) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of anchors) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const pad = 70;
      for (const c of project.crossings) {
        if (localIds.has(c.id)) continue;
        if (c.point.x >= minX - pad && c.point.x <= maxX + pad && c.point.z >= minZ - pad && c.point.z <= maxZ + pad) {
          if (anchors.some(a => Math.hypot(a.x - c.point.x, a.z - c.point.z) < 70)) {
            localIds.add(c.id);
          }
        }
      }
      for (const j of project.junctions) {
        if (localJunctionIds.has(j.id)) continue;
        if (j.crossingIds.some(id => localIds.has(id))
          || (j.point.x >= minX - pad && j.point.x <= maxX + pad && j.point.z >= minZ - pad && j.point.z <= maxZ + pad
            && anchors.some(a => Math.hypot(a.x - j.point.x, a.z - j.point.z) < 70))) {
          localJunctionIds.add(j.id);
          for (const id of j.crossingIds) if (crossingById.has(id)) localIds.add(id);
        }
      }
    }
    candidateCrossings = project.crossings.filter(c => localIds.has(c.id));
    localJunctionPool = project.junctions.filter(j => localJunctionIds.has(j.id));
  } else {
    candidateCrossings = project.crossings;
    localJunctionPool = project.junctions;
  }

  const active = candidateCrossings.filter(crossing => sameLevel(project, crossing, roadById));
  const activeIds = new Set(active.map(crossing => crossing.id));
  const localPoolIds = new Set(localJunctionPool.map(j => j.id));
  const preservedRemote: Junction[] = [];
  const preservedRemoteIds = new Set<string>();
  const remainingLocal: Junction[] = [];
  for (const junction of project.junctions) {
    if (!localPoolIds.has(junction.id)) {
      preservedRemote.push(junction);
      preservedRemoteIds.add(junction.id);
      continue;
    }
    if (junction.crossingIds.some(id => activeIds.has(id)) || roundaboutJunctionIds.has(junction.id) || frozenMainServiceJunctionIds.has(junction.id)) {
      remainingLocal.push(junction);
    } else {
      detachJunctionFacilities(project, junction.id);
    }
  }
  project.junctions = [...preservedRemote, ...remainingLocal];
  const groups: RoadCrossing[][] = [];
  for (const crossing of active) {
    const rb = findRoundaboutForCrossing(project, crossing);
    if (rb?.linkedJunctionId && preservedRemoteIds.has(rb.linkedJunctionId)) continue;
    let group = groups.find(items => items.some(item =>
      (rb && findRoundaboutForCrossing(project, item)?.id === rb.id)
      || canClusterCrossings(item, crossing, roadById),
    ));
    if (!group) { group = []; groups.push(group); }
    group.push(crossing);
  }
  const affectedGroups = groups.filter(group => !affectedRoadIds
    || group.some(crossing => affectedRoadIds.has(crossing.roadA) || affectedRoadIds.has(crossing.roadB))
    || remainingLocal.some(j =>
      (j.crossingIds.some(id => group.some(c => c.id === id))
        || (j.roadIds.some(id => group.some(c => c.roadA === id || c.roadB === id)) && Math.hypot(j.point.x - group[0]!.point.x, j.point.z - group[0]!.point.z) < 35))
      && (j.roadIds.some(id => affectedRoadIds.has(id) || !liveRoadIds.has(id)) || group.length !== j.crossingIds.length)));
  const newJunctions: Junction[] = [];
  const preservedIds = new Set<string>();
  const matchedIds = new Set<string>();
  for (const group of affectedGroups) {
    const roads: Array<{ road: RoadPath; t: number }> = [];
    for (const crossing of group) {
      const a = roadById.get(crossing.roadA);
      const b = roadById.get(crossing.roadB);
      if (a && !roads.some(item => item.road.id === a.id && Math.abs(item.t-crossing.tA)<1e-6)) roads.push({ road: a, t: crossing.tA });
      if (b && !roads.some(item => item.road.id === b.id && Math.abs(item.t-crossing.tB)<1e-6)) roads.push({ road: b, t: crossing.tB });
    }
    if (roads.length < 2) continue;
    for (const entry of roads) entry.road = roadSpecAt(entry.road, entry.t);
    const existing = remainingLocal.find(junction => !matchedIds.has(junction.id) && (
      junction.crossingIds.some(id => group.some(crossing => crossing.id === id))
      || (junction.roadIds.some(id => roads.some(item => item.road.id === id))
        && Math.hypot(junction.point.x - group[0]!.point.x, junction.point.z - group[0]!.point.z) < 35
        && !junction.roadIds.some(jid => roads.some(r => areIncompatibleCorridorPair(roadById.get(jid), r.road))))
    ));
    if(existing)matchedIds.add(existing.id);
    if (existing && (roundaboutJunctionIds.has(existing.id) || frozenMainServiceJunctionIds.has(existing.id) || (forceJunctionId && existing.id !== forceJunctionId))) {
      preservedIds.add(existing.id); newJunctions.push(existing); continue;
    }
    const geometryKey = junctionGeometryKey(project, group, roads);
    if (existing && !force && existing.geometryKey === geometryKey && roads.length===existing.roadIds.length) {
      for (const approach of existing.approaches) { const entry = roads.find(item => item.road.id === approach.roadId); if (entry) approach.t = entry.t; }
      for (const signal of project.signals.filter(item => item.junctionId === existing.id)) signal.approachT = roads.find(item => item.road.id === signal.roadId)?.t ?? signal.approachT;
      for (const lane of existing.laneConnections) {
        lane.fromT = roads.find(item => item.road.id === lane.fromRoadId)?.t ?? lane.fromT;
        lane.toT = roads.find(item => item.road.id === lane.toRoadId)?.t ?? lane.toT;
      }
      preservedIds.add(existing.id); newJunctions.push(existing); continue;
    }
    if (existing) removeAutoForJunction(project, existing.id);
    const junction = makeJunction(project, group, roads);
    if(existing)junction.id=existing.id;
    // Keep manual layout/radius/notes while adapting approaches & radius cleanly when roads are added or removed.
    if (existing && !force) {
      const roadSetChanged = roads.length !== existing.roadIds.length || existing.roadIds.some(id => !roads.some(r => r.road.id === id));
      if (existing.source === 'manual' || !roadSetChanged) {
        junction.radius = existing.radius;
        junction.polygon = junctionPolygon(project, roads, junction.radius);
      }
      junction.source = existing.source;
      if (existing.source === 'manual' || !roadSetChanged) junction.signalized = existing.signalized;
      junction.locked = existing.locked; junction.agentTask = existing.agentTask;
      junction.lanePlanSource = existing.lanePlanSource ?? (existing.source !== 'auto' ? 'manual' : 'auto');
      junction.note = existing.note; junction.constraints = existing.constraints;
      junction.layout = existing.layout ?? 'standard'; junction.presetId = existing.presetId ?? 'auto';
      junction.signalConfig = signalConfigOf(existing.signalConfig);
      junction.signalStyleSource=existing.signalStyleSource??'auto';
      if(junction.signalStyleSource==='auto')junction.signalConfig.headStyle=defaultSignalHeadStyle(roads.map(r=>r.road.presetId));
      const delta = { x: junction.point.x - existing.point.x, y: junction.point.y - existing.point.y, z: junction.point.z - existing.point.z };
      for (const collection of [project.markings, project.signals, project.streetlights]) for (const item of collection) {
        if (item.junctionId !== existing.id) continue;
        item.position = { x: item.position.x + delta.x, y: item.position.y + delta.y, z: item.position.z + delta.z };
      }
    }
    if (existing && existing.id !== junction.id) {
      for (const marking of project.markings) if (marking.junctionId === existing.id) marking.junctionId = junction.id;
      for (const signal of project.signals) if (signal.junctionId === existing.id) signal.junctionId = junction.id;
      for (const light of project.streetlights) if (light.junctionId === existing.id) light.junctionId = junction.id;
    }
    if (existing && !force) {
      for (const approach of junction.approaches) {
        const old = existing.approaches.find(item => item.roadId === approach.roadId
          && Math.cos(approach.heading) * Math.cos(item.heading) + Math.sin(approach.heading) * Math.sin(item.heading) > 0.5);
        const autoMoves = autoLaneMovements(approach, roads);
        if (junction.lanePlanSource === 'manual' && old?.laneMovements?.length === approach.laneCount) {
          const available = availableMovements(approach, roads);
          approach.laneMovements = old.laneMovements.map((tok, laneIdx) => {
            const kept = allowedMovements(tok).filter(m => available.has(m));
            return kept.length ? movementsToken(kept) : (autoMoves[laneIdx] ?? 'straight');
          });
        } else {
          approach.laneMovements = autoMoves;
        }
      }
      junction.laneConnections = laneConnections(junction, roads);
    }
    updateJunctionGeometry(project, junction, roads);
    newJunctions.push(junction);
    appendJunctionFacilities(project, junction);
  }
  const affectedRoadSet = affectedRoadIds;
  project.junctions = project.junctions.filter(junction => {
    if (preservedIds.has(junction.id) || preservedRemoteIds.has(junction.id) || frozenMainServiceJunctionIds.has(junction.id)) return true;
    if (!newJunctions.some(item => item.id === junction.id)) {
      const hasDeletedRoad = junction.roadIds.some(id => !liveRoadIds.has(id));
      if (hasDeletedRoad || (junction.source === 'auto' && (!affectedRoadSet || junction.roadIds.some(id => affectedRoadSet.has(id))))) {
        if (hasDeletedRoad) detachJunctionFacilities(project, junction.id);
        else removeAutoForJunction(project, junction.id);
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
  refreshCompoundJunctions(project);
  enforceServiceJunctionMarkings(project);
  if (project.roundabouts?.length) {
    const existingJunctionIds = new Set(project.junctions.map(j => j.id));
    project.roundabouts = project.roundabouts.filter(rb => {
      rb.roadIds = rb.roadIds.filter(id => liveRoadIds.has(id));
      if (!rb.roadIds.length) {
        if (rb.linkedJunctionId) {
          project.junctions = project.junctions.filter(j => j.id !== rb.linkedJunctionId);
          detachJunctionFacilities(project, rb.linkedJunctionId);
        }
        return false;
      }
      if (!focusRegion || inFocus(rb.center) || !rb.linkedJunctionId || !existingJunctionIds.has(rb.linkedJunctionId)) {
        if (!affectedRoadSet || !rb.linkedJunctionId || !existingJunctionIds.has(rb.linkedJunctionId) || rb.roadIds.some(id => affectedRoadSet.has(id))) {
          syncRoundaboutJunction(project, rb);
        }
      }
      return true;
    });
  }

}

export function refreshJunctionFacilities(project: CityProject, junction: Junction): void {
  if(junction.compoundJunctionId){refreshCompoundJunctions(project);return;}
  removeAutoForJunction(project, junction.id);
  appendJunctionFacilities(project, junction);
  enforceServiceJunctionMarkings(project, junction.id);
}

export function syncJunctionSignals(project: CityProject, junction: Junction): void {
 const group=project.serviceJunctionGroups?.find(g=>g.junctionIds.includes(junction.id));
 const members=group?project.junctions.filter(j=>group.junctionIds.includes(j.id)):[junction];
 for(const member of members){member.signalConfig=structuredClone(junction.signalConfig);member.signalized=junction.signalized;}
 for(const member of members){project.signals=project.signals.filter(signal=>signal.junctionId!==member.id||(member.signalized&&(signal.source!=='auto'||signal.locked)));project.signals.push(...withoutOverrides(autoSignals(member,project),project.signals,member.id));}
 enforceServiceJunctionMarkings(project, junction.id);
}

export function resizeJunction(project: CityProject, junction: Junction, radius: number): void {
  if (!Number.isFinite(radius)) return;
  const linkedRb = project.roundabouts?.find(rb => rb.linkedJunctionId === junction.id);
  if (linkedRb) {
    linkedRb.outerRadius = clamp(radius, 22, 90);
    syncRoundaboutJunction(project, linkedRb);
    return;
  }
  const roads = roadsForJunction(project,junction);
  if (roads.length < 2) return;
  junction.radius = clamp(radius, junction.layout === 'roundabout' ? 24 : 8, 70);
  // A radius edit does not change the approaches or their lane permissions.
  updateJunctionGeometry(project, junction, roads);
  junction.source = 'manual';
  if(junction.compoundJunctionId)refreshCompoundJunctions(project);
}

export function applyJunctionLanePlans(project: CityProject, junction: Junction, plans: LaneMovement[][]): void {  junction.approaches.forEach((approach, index) => {
    const laneCount = Math.max(1, approach.laneCount);
    const source = plans[index] ?? approach.laneMovements ?? defaultLaneMovements(laneCount);
    approach.laneMovements = Array.from({ length: laneCount }, (_, lane) => source[lane] ?? 'all');
  });
  const roads = roadsForJunction(project, junction);
  junction.laneConnections = laneConnections(junction, roads);
  junction.source = 'manual';
  junction.lanePlanSource = 'manual';
  project.markings = project.markings.filter(marking => !(marking.junctionId === junction.id && marking.source === 'auto' && !marking.locked));
  project.markings.push(...withoutOverrides(autoMarkings(junction, project), project.markings, junction.id));
  enforceServiceJunctionMarkings(project, junction.id);
  if(junction.compoundJunctionId)refreshCompoundJunctions(project);
}

/** Existing service groups are the compound engineering owner; geometry stays per node. */
export function refreshCompoundJunctions(project:CityProject):void {
  const previous=new Set((project.serviceJunctionGroups??[]).flatMap(g=>g.junctionIds));
  rebuildServiceJunctionGroups(project);
  for(const node of project.junctions)if(previous.has(node.id)&&!node.compoundJunctionId&&node.layout!=='roundabout'&&!project.roundabouts?.some(r=>r.linkedJunctionId===node.id)){const roads=roadsForJunction(project,node);if(node.lanePlanSource!=='manual')for(const a of node.approaches)a.laneMovements=autoLaneMovements(a,roads);node.laneConnections=laneConnections(node,roads);removeAutoForJunction(project,node.id);appendJunctionFacilities(project,node);}
  const changedGroups=new Set<string>();
  for(const group of project.serviceJunctionGroups??[]){
    const nodes=project.junctions.filter(j=>group.junctionIds.includes(j.id));
    const signature=()=>geometrySignature(nodes.map(n=>({geometry:n.geometryKey,point:n.point,polygon:n.polygon,radius:n.radius,approaches:n.approaches,mode:n.lanePlanSource,signal:n.signalConfig,signalized:n.signalized})));
    if(group.syncKey===signature())continue;
    changedGroups.add(group.id);
    for(const node of nodes){
    const roads=roadsForJunction(project,node);
    const previousApproaches=node.approaches;
    node.approaches=roads.flatMap(({road,t})=>approachDirections(road,t));
    for(const a of node.approaches){
      const entry=roads.find(r=>r.road.id===a.roadId&&Math.abs(r.t-a.t)<1e-6)!;
      a.point={...a.point,y:a.point.y+heightAt(project,entry.road,entry.t)};
      const previous=previousApproaches.find(p=>p.roadId===a.roadId&&Math.abs(p.t-a.t)<1e-6&&Math.cos(p.heading-a.heading)>.9);
      if(previous?.laneMovements)a.laneMovements=Array.from({length:a.laneCount},(_,i)=>previous.laneMovements![i]??autoLaneMovements(a,roads)[i]??'straight');
    }
    for(const approach of node.approaches){
      const available=availableMovements(approach,roads),auto=autoLaneMovements(approach,roads);
      approach.laneMovements=(approach.laneMovements??auto).map((token,i)=>{
        const allowed=allowedMovements(token).filter(m=>available.has(m));
        if(node.lanePlanSource!=='manual'&&approach.roadId===group.crossingRoadId&&available.has('straight')&&!allowed.includes('straight'))allowed.push('straight');
        return allowed.length?movementsToken(allowed):auto[i]??'straight';
      });
    }
    node.laneConnections=laneConnections(node,roads);
    // A manual turn-only lane may require an explicit lane transition inside the
    // upstream node. Fan a legal straight source to uncovered outgoing lanes.
    const cross=roads.find(r=>r.road.id===group.crossingRoadId);
    if(cross)for(const exit of exitDirections(cross.road,cross.t))for(let lane=0;lane<exit.laneCount;lane++){
      const direction=Math.cos(exit.heading-tangentAt(cross.road,cross.t).angle)>0?'forward':'reverse';
      if(node.laneConnections.some(c=>c.toRoadId===cross.road.id&&c.toDirection===direction&&c.toLane===lane))continue;
      const source=node.laneConnections.filter(c=>c.toRoadId===cross.road.id&&c.toDirection===direction).sort((a,b)=>Number(b.movement==='straight')-Number(a.movement==='straight')||Math.abs((a.toLane??0)-lane)-Math.abs((b.toLane??0)-lane))[0];
      if(!source)continue;
      const end=source.points.at(-1)!,right=rightOf(exit.heading),offset=(lane-(source.toLane??0))*laneWidthOf(cross.road);
      node.laneConnections.push({...source,toLane:lane,points:lanePath(source.points[0]!,node.point,{x:end.x+right.x*offset,y:end.y,z:end.z+right.z*offset})});
    }
    for(const c of node.laneConnections)c.id=`${node.id}:lane:${c.fromRoadId}:${c.fromDirection}:${c.fromLane}:${c.toRoadId}:${c.toDirection}:${c.toLane}:${c.movement}`;
    removeAutoForJunction(project,node.id);appendJunctionFacilities(project,node);
  }
    group.syncKey=signature();
  }
  syncCompoundLaneContinuities(project,changedGroups);enforceServiceJunctionMarkings(project);
}

export function resetJunctionLanePlans(project: CityProject, junction: Junction): void {
  const roads = roadsForJunction(project, junction);
  applyJunctionLanePlans(project, junction, junction.approaches.map(approach => autoLaneMovements(approach, roads)));
  junction.lanePlanSource = 'auto';
  if(junction.compoundJunctionId)refreshCompoundJunctions(project);
}

/** Compatibility entry point: per-road intent only, never a population of lamp objects. */
export function regenerateRoadLights(project: CityProject, road: RoadPath, spacing = 45, side: RoadPath['lightSide'] = 'both'): void {
  road.lightSpacing=spacing;road.lightSide=side??'both';road.lightingEnabled??=true;
  if(project.streetlights.length)project.streetlights=project.streetlights.filter(light=>light.roadId!==road.id||light.source!=='auto'||light.locked);
}

export function rebuildEngineering(project: CityProject, affectedRoadIds?: ReadonlySet<string>): void {
  const oldAuto = project.engineering.filter(work => work.crossingId.startsWith('water:') || work.source !== 'auto' || (!!affectedRoadIds && !affectedRoadIds.has(work.roadId)));
  const next: EngineeringWork[] = [...oldAuto];
  for (const crossing of project.crossings) {
    if (affectedRoadIds && !affectedRoadIds.has(crossing.roadA) && !affectedRoadIds.has(crossing.roadB)) continue;
    const relation = crossing.relation;
    if (relation === 'same' || relation === 'agent') continue;
    if (isRoundaboutControlledCrossing(project, crossing)) continue;
    const overRoad = relation === 'a-over' ? crossing.roadA : relation === 'b-over' ? crossing.roadB : undefined;
    const underRoad = relation === 'a-under' ? crossing.roadA : relation === 'b-under' ? crossing.roadB : undefined;
    const overRoadObj = overRoad ? project.roads.find(r => r.id === overRoad) : undefined;
    const otherId = overRoad === crossing.roadA ? crossing.roadB : crossing.roadA;
    const otherRoadObj = project.roads.find(r => r.id === otherId);
    const groundBase = project.terrainBaseElevation ?? 0;
    const overIsGroundOverTunnel = Boolean(
      overRoadObj && otherRoadObj && crossing.elevationResolved
      && otherRoadObj.elevationModel?.structure === 'tunnel'
      && (overRoadObj.elevationModel?.structure !== 'elevated')
      && Math.abs((pointOnRoadAt(overRoadObj, overRoad === crossing.roadA ? crossing.tA : crossing.tB).y + heightAt(project, overRoadObj, overRoad === crossing.roadA ? crossing.tA : crossing.tB)) - groundBase) <= 1.2,
    );
    if (overRoad && !overIsGroundOverTunnel && !engineeringExcluded(project,overRoad,overRoad===crossing.roadA?crossing.tA:crossing.tB,undefined,crossing.id)) {
      if (!next.some(work => (work.crossingId===crossing.id||work.crossingIds?.includes(crossing.id)||work.mergedFromIds&&((overRoad===crossing.roadA?crossing.tA:crossing.tB)>=work.startT&&(overRoad===crossing.roadA?crossing.tA:crossing.tB)<=work.endT))&&work.roadId===overRoad)) next.push({
        id: uid('work'), roadId: overRoad, crossingId: crossing.id,
        kind: crossing.kind === 'bridge' ? 'bridge' : 'overpass',
        startT: clamp((overRoad === crossing.roadA ? crossing.tA : crossing.tB) - 0.08, 0.02, 0.98),
        endT: clamp((overRoad === crossing.roadA ? crossing.tA : crossing.tB) + 0.08, 0.02, 0.98),
        clearance: crossing.clearance, source: 'auto', locked: false, agentTask: false,
      });
    }
    const effectiveUnderRoad = underRoad ?? (overIsGroundOverTunnel ? otherId : undefined);
    if (effectiveUnderRoad&&!engineeringExcluded(project,effectiveUnderRoad,effectiveUnderRoad===crossing.roadA?crossing.tA:crossing.tB,undefined,crossing.id)) {
      if (!next.some(work => (work.crossingId===crossing.id||work.crossingIds?.includes(crossing.id)||work.mergedFromIds&&((effectiveUnderRoad===crossing.roadA?crossing.tA:crossing.tB)>=work.startT&&(effectiveUnderRoad===crossing.roadA?crossing.tA:crossing.tB)<=work.endT))&&work.roadId===effectiveUnderRoad)) next.push({
        id: uid('work'), roadId: effectiveUnderRoad, crossingId: crossing.id,
        kind: crossing.kind === 'culvert' ? 'culvert' : 'tunnel',
        startT: clamp((effectiveUnderRoad === crossing.roadA ? crossing.tA : crossing.tB) - 0.07, 0.02, 0.98),
        endT: clamp((effectiveUnderRoad === crossing.roadA ? crossing.tA : crossing.tB) + 0.07, 0.02, 0.98),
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
