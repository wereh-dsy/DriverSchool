import type { CityPoint } from '../world/city/CityMapData';
import type { BaseMapModel, CorridorBreak, Projection, RoadView } from './types';

export type CorridorContinuity = 'continuous' | 'kink' | 'gap' | 'offset' | 'grade-separated' | 'unknown';
export type CorridorIssueKind = 'kink' | 'gap' | 'offset' | 'grade-separated' | 'candidate' | 'ambiguous-junction' | 'same-name-disconnected';
export type CorridorIssueSeverity = 'info' | 'warning' | 'error';
export type CorridorConfidence = 'high' | 'medium' | 'low';

export interface CorridorStep {
  roadId: string;
  direction: 'forward' | 'reverse';
}

export interface CorridorSeam {
  id: string;
  fromRoadId: string;
  fromEnd: 'start' | 'end';
  toRoadId: string;
  toEnd: 'start' | 'end';
  point: CityPoint;
  kind: 'seam' | 'junction' | 'link';
  status: CorridorContinuity;
  confidence: number;
  angle: number;
  distance: number;
  dy: number;
  explicit: boolean;
  junctionId?: string;
}

export interface CorridorIssue {
  id: string;
  kind: CorridorIssueKind;
  severity: CorridorIssueSeverity;
  point: CityPoint;
  roadIds: string[];
  message: string;
  distance?: number;
  angle?: number;
  dy?: number;
  confidence?: number;
}

export interface CorridorNode {
  id: string;
  point: CityPoint;
  kind: 'seam' | 'junction' | 'candidate' | 'grade-separated';
  roadIds: string[];
  junctionId?: string;
  connectionCount: number;
}

export interface RoadCorridor {
  id: string;
  name: string;
  names: string[];
  roadIds: string[];
  steps: CorridorStep[];
  length: number;
  segmentCount: number;
  confidence: number;
  confidenceBand: CorridorConfidence;
  status: CorridorContinuity;
  seams: CorridorSeam[];
  issues: CorridorIssue[];
  roadClass?: string;
  oneway: boolean;
  start: CityPoint;
  end: CityPoint;
  junctionIds: string[];
}

export interface CorridorModel {
  corridors: RoadCorridor[];
  byRoadId: Map<string, RoadCorridor>;
  seams: CorridorSeam[];
  issues: CorridorIssue[];
  nodes: CorridorNode[];
  stats: {
    segments: number;
    corridors: number;
    multiSegmentCorridors: number;
    maxSegments: number;
    averageSegments: number;
    internalSeams: number;
    junctions: number;
    continuous: number;
    kinks: number;
    gaps: number;
    offsets: number;
    gradeSeparated: number;
    unresolved: number;
    nearMisses: number;
    sameNameDisconnected: number;
    highConfidence: number;
    mediumConfidence: number;
    lowConfidence: number;
  };
}

interface EndpointRef {
  roadId: string;
  end: 'start' | 'end';
  point: CityPoint;
  tangent: CityPoint;
  road: RoadView;
}

interface Candidate {
  a: EndpointRef;
  b: EndpointRef;
  distance: number;
  angle: number;
  dy: number;
  score: number;
  explicit: boolean;
  junctionId?: string;
  status: CorridorContinuity;
  point: CityPoint;
}

const NEAR = 15;

const keyOf = (roadId: string, end: 'start' | 'end') => `${roadId}:${end}`;
const pairKey = (a: EndpointRef, b: EndpointRef) => [keyOf(a.roadId, a.end), keyOf(b.roadId, b.end)].sort().join('|');
const angleBetween = (a: CityPoint, b: CityPoint) => Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.z * b.z)));

function tangent(road: RoadView, end: 'start' | 'end'): CityPoint {
  const points = road.points;
  if (points.length < 2) return { x: 1, y: 0, z: 0 };
  const a = end === 'start' ? points[0]! : points[points.length - 2]!;
  const b = end === 'start' ? points[1]! : points[points.length - 1]!;
  const dx = end === 'start' ? a.x - b.x : b.x - a.x;
  const dz = end === 'start' ? a.z - b.z : b.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, y: 0, z: dz / length };
}

function midpoint(a: CityPoint, b: CityPoint): CityPoint {
  return { x: (a.x + b.x) / 2, y: ((a.y ?? 0) + (b.y ?? 0)) / 2, z: (a.z + b.z) / 2 };
}

function unionFind() {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    const current = parent.get(key);
    if (!current) { parent.set(key, key); return key; }
    if (current === key) return key;
    const root = find(current);
    parent.set(key, root);
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  return { find, union };
}

function breakKeys(breaks: readonly CorridorBreak[] | undefined): Set<string> {
  const set = new Set<string>();
  for (const item of breaks ?? []) {
    set.add([keyOf(item.roadId, item.end), keyOf(item.otherRoadId, item.otherEnd)].sort().join('|'));
  }
  return set;
}

function scoreCandidate(base: BaseMapModel, a: EndpointRef, b: EndpointRef, explicit: boolean, junctionId: string | undefined, distance: number): { score: number; angle: number; dy: number } {
  // Outward tangents point away from each road. A continuous seam needs the
  // incoming direction of A to align with the outgoing direction of B.
  const incomingA = { x: -a.tangent.x, z: -a.tangent.z };
  const outgoingB = b.tangent;
  let angle = angleBetween(incomingA, outgoingB) * 180 / Math.PI;
  // Centerline start/end orientation is arbitrary for two-way roads. For those,
  // a 180° authored reversal is still a straight seam.
  const directed = a.road.road.travelDirection !== 'two-way' && b.road.road.travelDirection !== 'two-way';
  if (!directed) angle = Math.min(angle, 180 - angle);
  const dy = Math.abs((a.point.y ?? 0) - (b.point.y ?? 0));
  const sameName = !!a.road.road.roadNameId && a.road.road.roadNameId === b.road.road.roadNameId;
  const sameNameText = !!a.road.name && a.road.name === b.road.name;
  const sameClass = a.road.road.roadClass === b.road.road.roadClass;
  const widthDiff = Math.abs(a.road.width - b.road.width);
  const baseA = base.roadById.get(a.roadId)?.structureLabel ?? '';
  const baseB = base.roadById.get(b.roadId)?.structureLabel ?? '';
  const structureMismatch = !!baseA && !!baseB && baseA !== baseB && (baseA.includes('桥') || baseA.includes('隧') || baseB.includes('桥') || baseB.includes('隧'));
  // Junction endpoints are intentionally offset by their intersection ports;
  // that geometric offset is not a road gap.
  const effectiveDistance = junctionId ? 0 : distance;
  let score = 0.12;
  if (explicit) score += 0.42;
  if (junctionId) score += 0.04;
  if (effectiveDistance < 0.15) score += 0.18;
  else if (effectiveDistance < 1) score += 0.12;
  else if (effectiveDistance < 3) score += 0.05;
  else if (effectiveDistance > 10) score -= 0.25;
  if (dy < 0.5) score += 0.13;
  else if (dy < 2) score += 0.05;
  else if (dy > 4) score -= 0.45;
  else if (dy > 2) score -= 0.2;
  if (angle < 10) score += 0.28;
  else if (angle < 22) score += 0.18;
  else if (angle < 40) score += 0.06;
  else if (angle > 65) score -= 0.38;
  else if (angle > 50) score -= 0.2;
  if (sameName) score += 0.08;
  else if (sameNameText) score += 0.04;
  if (sameClass) score += 0.04;
  if (widthDiff < 2) score += 0.03;
  if (structureMismatch) score -= 0.3;
  if (dy > 2 || structureMismatch) score = Math.min(score, 0.45);
  return { score: Math.max(0, Math.min(1, score)), angle, dy };
}

function continuityOf(score: number, angle: number, distance: number, dy: number, explicit: boolean): CorridorContinuity {
  if (dy > 2) return 'grade-separated';
  if (distance > 1.5) return 'gap';
  if (angle > 45) return 'offset';
  if (angle > 18) return 'kink';
  if (score >= 0.62 || explicit) return 'continuous';
  return 'unknown';
}

function band(score: number): CorridorConfidence {
  return score >= 0.78 ? 'high' : score >= 0.58 ? 'medium' : 'low';
}

export function buildCorridorModel(base: BaseMapModel, projection: Projection): CorridorModel {
  const endpoints: EndpointRef[] = [];
  for (const road of projection.roads) {
    if (road.status === 'deleted' || road.points.length < 2) continue;
    for (const end of ['start', 'end'] as const) {
      endpoints.push({
        roadId: road.id, end,
        point: end === 'start' ? { ...road.points[0]! } : { ...road.points[road.points.length - 1]! },
        tangent: tangent(road, end), road,
      });
    }
  }
  const byKey = new Map(endpoints.map(endpoint => [keyOf(endpoint.roadId, endpoint.end), endpoint]));
  const { find, union } = unionFind();
  const linkKeys = new Set<string>();
  for (const link of [...base.links, ...projection.scenario.edits.links]) {
    const a = byKey.get(keyOf(link.from.roadId, link.from.end));
    const b = byKey.get(keyOf(link.to.roadId, link.to.end));
    if (!a || !b) continue;
    union(keyOf(a.roadId, a.end), keyOf(b.roadId, b.end));
    linkKeys.add(pairKey(a, b));
  }
  // Junction endpoints are one node, but they may have several roads.
  for (const junction of base.junctions) {
    if (projection.scenario.edits.deletedJunctions.includes(junction.junction.id)) continue;
    const keys = junction.connections.map(connection => keyOf(connection.roadId, connection.end)).filter(key => byKey.has(key));
    for (let index = 1; index < keys.length; index++) union(keys[0]!, keys[index]!);
  }
  // Exact shared endpoints are seams even when no link/junction exists.
  const coordinateGroups = new Map<string, string[]>();
  for (const endpoint of endpoints) {
    const key = `${Math.round(endpoint.point.x * 2) / 2}:${Math.round((endpoint.point.y ?? 0) * 2) / 2}:${Math.round(endpoint.point.z * 2) / 2}`;
    const list = coordinateGroups.get(key) ?? [];
    list.push(keyOf(endpoint.roadId, endpoint.end));
    coordinateGroups.set(key, list);
  }
  for (const list of coordinateGroups.values()) for (let index = 1; index < list.length; index++) union(list[0]!, list[index]!);

  const groups = new Map<string, EndpointRef[]>();
  for (const endpoint of endpoints) {
    const root = find(keyOf(endpoint.roadId, endpoint.end));
    const list = groups.get(root) ?? [];
    list.push(endpoint);
    groups.set(root, list);
  }

  const breaks = breakKeys(projection.scenario.edits.corridorBreaks);
  const candidates: Candidate[] = [];
  const candidateByPair = new Map<string, Candidate>();
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i]!, b = group[j]!;
        if (a.roadId === b.roadId) continue;
        const pair = pairKey(a, b);
        if (breaks.has(pair)) continue;
        const explicit = linkKeys.has(pair);
        const junctionId = base.junctionByEndpoint.get(keyOf(a.roadId, a.end)) ?? base.junctionByEndpoint.get(keyOf(b.roadId, b.end));
        const distance = Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z);
        const scored = scoreCandidate(base, a, b, explicit, junctionId, distance);
        const candidate: Candidate = {
          a, b, distance, angle: scored.angle, dy: scored.dy, score: scored.score, explicit, junctionId,
          status: continuityOf(scored.score, scored.angle, junctionId ? 0 : distance, scored.dy, explicit),
          point: midpoint(a.point, b.point),
        };
        candidates.push(candidate);
        candidateByPair.set(pair, candidate);
      }
    }
  }

  // Each endpoint may continue into at most one other endpoint. Prefer explicit
  // links, then mutual best geometry. This prevents a 4-way junction from merging
  // every incoming road into one corridor.
  const bestFor = new Map<string, Candidate>();
  for (const candidate of candidates) {
    for (const endpoint of [candidate.a, candidate.b]) {
      const key = keyOf(endpoint.roadId, endpoint.end);
      const previous = bestFor.get(key);
      if (!previous || (candidate.explicit && !previous.explicit) || (candidate.explicit === previous.explicit && candidate.score > previous.score)) bestFor.set(key, candidate);
    }
  }
  const accepted: Candidate[] = [];
  const acceptedPair = new Set<string>();
  const usedEndpoint = new Set<string>();
  const ranked = [...candidates].sort((a, b) => Number(b.explicit) - Number(a.explicit) || b.score - a.score);
  for (const candidate of ranked) {
    const keyA = keyOf(candidate.a.roadId, candidate.a.end);
    const keyB = keyOf(candidate.b.roadId, candidate.b.end);
    if (usedEndpoint.has(keyA) || usedEndpoint.has(keyB)) continue;
    const mutual = bestFor.get(keyA) === candidate && bestFor.get(keyB) === candidate;
    if (!candidate.explicit && !mutual && candidate.score < 0.84) continue;
    if (candidate.dy > 4) continue;
    const pair = pairKey(candidate.a, candidate.b);
    if (acceptedPair.has(pair)) continue;
    acceptedPair.add(pair);
    usedEndpoint.add(keyA);
    usedEndpoint.add(keyB);
    accepted.push(candidate);
  }

  const adjacency = new Map<string, Candidate[]>();
  for (const candidate of accepted) {
    const a = adjacency.get(candidate.a.roadId) ?? [];
    a.push(candidate); adjacency.set(candidate.a.roadId, a);
    const b = adjacency.get(candidate.b.roadId) ?? [];
    b.push(candidate); adjacency.set(candidate.b.roadId, b);
  }
  const roadIds = new Set(endpoints.map(endpoint => endpoint.roadId));
  const visited = new Set<string>();
  const corridors: RoadCorridor[] = [];
  const issues: CorridorIssue[] = [];
  const seams: CorridorSeam[] = [];
  const nodes: CorridorNode[] = [];

  for (const roadId of roadIds) {
    if (visited.has(roadId)) continue;
    const component: string[] = [];
    const queue = [roadId];
    while (queue.length) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      component.push(current);
      for (const candidate of adjacency.get(current) ?? []) {
        const other = candidate.a.roadId === current ? candidate.b.roadId : candidate.a.roadId;
        if (!visited.has(other)) queue.push(other);
      }
    }
    const componentSet = new Set(component);
    const componentEdges = accepted.filter(candidate => componentSet.has(candidate.a.roadId) && componentSet.has(candidate.b.roadId));
    const degree = new Map<string, number>();
    for (const candidate of componentEdges) {
      degree.set(candidate.a.roadId, (degree.get(candidate.a.roadId) ?? 0) + 1);
      degree.set(candidate.b.roadId, (degree.get(candidate.b.roadId) ?? 0) + 1);
    }
    const start = component.find(id => (degree.get(id) ?? 0) <= 1) ?? component[0]!;
    const steps: CorridorStep[] = [];
    const corridorSeams: CorridorSeam[] = [];
    let current = start;
    let entryEnd: 'start' | 'end' | undefined;
    const used = new Set<string>();
    for (;;) {
      if (used.has(current)) break;
      used.add(current);
      let startEnd: 'start' | 'end';
      if (!entryEnd) {
        const atStart = componentEdges.some(candidate => (candidate.a.roadId === current && candidate.a.end === 'start') || (candidate.b.roadId === current && candidate.b.end === 'start'));
        const atEnd = componentEdges.some(candidate => (candidate.a.roadId === current && candidate.a.end === 'end') || (candidate.b.roadId === current && candidate.b.end === 'end'));
        // Start at the free end so the corridor is traversed end-to-end.
        startEnd = atStart && !atEnd ? 'end' : atEnd && !atStart ? 'start' : 'start';
      } else {
        startEnd = entryEnd;
      }
      steps.push({ roadId: current, direction: startEnd === 'start' ? 'forward' : 'reverse' });
      const exitEnd = startEnd === 'start' ? 'end' : 'start';
      const next = componentEdges.find(candidate => {
        const a = candidate.a.roadId === current && candidate.a.end === exitEnd;
        const b = candidate.b.roadId === current && candidate.b.end === exitEnd;
        return a || b;
      });
      if (!next) break;
      const other = next.a.roadId === current ? next.b : next.a;
      const kind: CorridorSeam['kind'] = next.junctionId ? 'junction' : next.explicit ? 'link' : 'seam';
      const seam: CorridorSeam = {
        id: `seam:${pairKey(next.a, next.b)}`,
        fromRoadId: current, fromEnd: exitEnd, toRoadId: other.roadId, toEnd: other.end,
        point: next.point, kind, status: next.status, confidence: next.score,
        angle: next.angle, distance: next.distance, dy: next.dy, explicit: next.explicit, junctionId: next.junctionId,
      };
      corridorSeams.push(seam);
      seams.push(seam);
      const junction = next.junctionId ? base.junctionById.get(next.junctionId) : undefined;
      nodes.push({
        id: seam.id, point: seam.point,
        kind: next.junctionId ? 'junction' : 'seam',
        roadIds: [next.a.roadId, next.b.roadId],
        junctionId: next.junctionId,
        connectionCount: junction?.connections.length ?? 2,
      });
      entryEnd = other.end;
      current = other.roadId;
    }
    const corridorRoads = steps.map(step => projection.roadById.get(step.roadId)!).filter(Boolean);
    const names = [...new Set(corridorRoads.map(road => road.name).filter(Boolean))];
    const nameCounts = new Map<string, number>();
    for (const road of corridorRoads) if (road.name) nameCounts.set(road.name, (nameCounts.get(road.name) ?? 0) + 1);
    const name = [...nameCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? corridorRoads[0]?.name ?? '';
    const confidence = corridorSeams.length ? Math.min(...corridorSeams.map(seam => seam.confidence)) : 0.95;
    const status: CorridorContinuity = corridorSeams.some(seam => seam.status === 'grade-separated') ? 'grade-separated'
      : corridorSeams.some(seam => seam.status === 'gap') ? 'gap'
        : corridorSeams.some(seam => seam.status === 'offset') ? 'offset'
          : corridorSeams.some(seam => seam.status === 'kink') ? 'kink' : 'continuous';
    const corridorIssues: CorridorIssue[] = [];
    for (const seam of corridorSeams) {
      if (seam.status === 'kink') corridorIssues.push({ id: `issue:${seam.id}:kink`, kind: 'kink', severity: 'warning', point: seam.point, roadIds: [seam.fromRoadId, seam.toRoadId], message: `内部接缝折角 ${seam.angle.toFixed(0)}°`, angle: seam.angle, confidence: seam.confidence });
      if (seam.status === 'gap') corridorIssues.push({ id: `issue:${seam.id}:gap`, kind: 'gap', severity: 'warning', point: seam.point, roadIds: [seam.fromRoadId, seam.toRoadId], message: `内部接缝断口 ${seam.distance.toFixed(1)} m`, distance: seam.distance, confidence: seam.confidence });
      if (seam.status === 'offset') corridorIssues.push({ id: `issue:${seam.id}:offset`, kind: 'offset', severity: 'error', point: seam.point, roadIds: [seam.fromRoadId, seam.toRoadId], message: `接缝方向/错位 ${seam.angle.toFixed(0)}°`, angle: seam.angle, distance: seam.distance, confidence: seam.confidence });
      if (seam.status === 'grade-separated') corridorIssues.push({ id: `issue:${seam.id}:grade`, kind: 'grade-separated', severity: 'error', point: seam.point, roadIds: [seam.fromRoadId, seam.toRoadId], message: `接缝高差 ${seam.dy.toFixed(1)} m，未合并`, dy: seam.dy, confidence: seam.confidence });
    }
    issues.push(...corridorIssues);
    const junctionIds = [...new Set(corridorSeams.map(seam => seam.junctionId).filter((id): id is string => !!id))];
    corridors.push({
      id: `corridor:${[...used].sort()[0]}`,
      name, names, roadIds: steps.map(step => step.roadId), steps,
      length: corridorRoads.reduce((sum, road) => sum + road.length, 0),
      segmentCount: steps.length, confidence, confidenceBand: band(confidence), status,
      seams: corridorSeams, issues: corridorIssues,
      roadClass: corridorRoads[0]?.road.roadClass, oneway: corridorRoads.every(road => road.road.travelDirection !== 'two-way'),
      start: steps[0] ? (steps[0].direction === 'forward' ? projection.roadById.get(steps[0].roadId)!.points[0]! : projection.roadById.get(steps[0].roadId)!.points.at(-1)!) : { x: 0, y: 0, z: 0 },
      end: steps.length ? (steps.at(-1)!.direction === 'forward' ? projection.roadById.get(steps.at(-1)!.roadId)!.points.at(-1)! : projection.roadById.get(steps.at(-1)!.roadId)!.points[0]!) : { x: 0, y: 0, z: 0 },
      junctionIds,
    });
  }

  // Near endpoint pairs that were not connected by topology are candidates only;
  // they are never merged automatically.
  const grid = new Map<string, EndpointRef[]>();
  const gridKey = (point: CityPoint) => `${Math.floor(point.x / 20)}:${Math.floor(point.z / 20)}`;
  for (const endpoint of endpoints) {
    const key = gridKey(endpoint.point);
    const list = grid.get(key) ?? [];
    list.push(endpoint);
    grid.set(key, list);
  }
  const nearSeen = new Set<string>();
  let nearMisses = 0;
  for (const endpoint of endpoints) {
    const gx = Math.floor(endpoint.point.x / 20), gz = Math.floor(endpoint.point.z / 20);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const other of grid.get(`${gx + dx}:${gz + dz}`) ?? []) {
        if (other.roadId === endpoint.roadId) continue;
        const pair = pairKey(endpoint, other);
        if (nearSeen.has(pair) || acceptedPair.has(pair) || breaks.has(pair)) continue;
        nearSeen.add(pair);
        const distance = Math.hypot(endpoint.point.x - other.point.x, endpoint.point.z - other.point.z);
        if (distance > NEAR || distance < 0.2) continue;
        const junctionId = base.junctionByEndpoint.get(keyOf(endpoint.roadId, endpoint.end)) ?? base.junctionByEndpoint.get(keyOf(other.roadId, other.end));
        const scored = scoreCandidate(base, endpoint, other, false, junctionId, distance);
        if (scored.score < 0.45) continue;
        nearMisses++;
        if (scored.dy > 2) {
          issues.push({ id: `issue:near:${pair}:grade`, kind: 'grade-separated', severity: 'info', point: midpoint(endpoint.point, other.point), roadIds: [endpoint.roadId, other.roadId], message: `端点接近但高差 ${scored.dy.toFixed(1)} m，不同层`, dy: scored.dy, distance, angle: scored.angle, confidence: scored.score });
        } else if (scored.angle > 18) {
          issues.push({ id: `issue:near:${pair}:kink`, kind: 'kink', severity: 'warning', point: midpoint(endpoint.point, other.point), roadIds: [endpoint.roadId, other.roadId], message: `端点接近但方向差 ${scored.angle.toFixed(0)}°`, angle: scored.angle, distance, confidence: scored.score });
        } else {
          issues.push({ id: `issue:near:${pair}:gap`, kind: 'gap', severity: 'info', point: midpoint(endpoint.point, other.point), roadIds: [endpoint.roadId, other.roadId], message: `端点断口 ${distance.toFixed(1)} m`, distance, angle: scored.angle, confidence: scored.score });
        }
        if (issues.length > 4000) break;
      }
    }
  }

  // Report same-name corridors that are not physically connected. Names are
  // evidence, never a grouping rule.
  const byName = new Map<string, RoadCorridor[]>();
  for (const corridor of corridors) if (corridor.name) {
    const list = byName.get(corridor.name) ?? [];
    list.push(corridor);
    byName.set(corridor.name, list);
  }
  let sameNameDisconnected = 0;
  for (const [name, list] of byName) {
    if (list.length <= 1) continue;
    sameNameDisconnected += list.length - 1;
    const sample = list.slice(1, 4);
    for (const corridor of sample) {
      const point = corridor.start;
      const issue: CorridorIssue = { id: `issue:name:${corridor.id}`, kind: 'same-name-disconnected', severity: 'info', point, roadIds: corridor.roadIds.slice(0, 6), message: `同名“${name}”但不连续的逻辑道路（示例 ${sample.length} 条）`, confidence: corridor.confidence };
      issues.push(issue);
    }
  }

  const byRoadId = new Map<string, RoadCorridor>();
  for (const corridor of corridors) for (const roadId of corridor.roadIds) byRoadId.set(roadId, corridor);
  const stats = {
    segments: roadIds.size,
    corridors: corridors.length,
    multiSegmentCorridors: corridors.filter(corridor => corridor.segmentCount > 1).length,
    maxSegments: corridors.reduce((max, corridor) => Math.max(max, corridor.segmentCount), 0),
    averageSegments: corridors.length ? corridors.reduce((sum, corridor) => sum + corridor.segmentCount, 0) / corridors.length : 0,
    internalSeams: seams.length,
    junctions: nodes.filter(node => node.kind === 'junction').length,
    continuous: seams.filter(seam => seam.status === 'continuous').length,
    kinks: seams.filter(seam => seam.status === 'kink').length,
    gaps: seams.filter(seam => seam.status === 'gap').length,
    offsets: seams.filter(seam => seam.status === 'offset').length,
    gradeSeparated: seams.filter(seam => seam.status === 'grade-separated').length,
    unresolved: issues.filter(issue => issue.severity !== 'info').length,
    nearMisses,
    sameNameDisconnected,
    highConfidence: corridors.filter(corridor => corridor.confidenceBand === 'high').length,
    mediumConfidence: corridors.filter(corridor => corridor.confidenceBand === 'medium').length,
    lowConfidence: corridors.filter(corridor => corridor.confidenceBand === 'low').length,
  };
  return { corridors, byRoadId, seams, issues, nodes, stats };
}
