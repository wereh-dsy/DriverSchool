import type { CityPoint } from '../world/city/CityMapData';
import { roadChain } from './PlanningLayer';
import type { BaseMapModel, NamingPath, NamingPathStep, NamingRangePoint, Projection, RoadView } from './types';

export interface NamingGraph {
  base: BaseMapModel;
  projection: Projection;
  allowed: Set<string>;
  nodes: Map<string, string>;
  adjacency: Map<string, NamingEdge[]>;
  roadById: Map<string, RoadView>;
  lengths: Map<string, number>;
}

export interface NamingEdge {
  roadId: string;
  from: 'start' | 'end';
  to: 'start' | 'end';
  other: string;
  weight: number;
}

export interface NamingBranch {
  junctionId?: string;
  roadId: string;
  options: string[];
}

const endpointKey = (roadId: string, end: 'start' | 'end') => `${roadId}:${end}`;

function roadEndpoints(road: RoadView): [string, string] {
  return [endpointKey(road.id, 'start'), endpointKey(road.id, 'end')];
}

function makeUnion() {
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

function pointAt(road: RoadView, offset: number): CityPoint {
  const points = road.points;
  if (!points.length) return { x: 0, y: 0, z: 0 };
  if (points.length === 1) return { ...points[0]! };
  const clamped = Math.max(0, Math.min(1, offset));
  const target = clamped * road.length;
  let travelled = 0;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!, b = points[index]!;
    const segment = Math.hypot(b.x - a.x, b.z - a.z);
    if (travelled + segment >= target || index === points.length - 1) {
      const t = segment > 1e-9 ? (target - travelled) / segment : 0;
      return {
        x: a.x + (b.x - a.x) * t,
        y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t,
        z: a.z + (b.z - a.z) * t,
      };
    }
    travelled += segment;
  }
  return { ...points[points.length - 1]! };
}

/** Polyline for only the covered part of a naming path. */
export function namingPathPolyline(path: NamingPath, projection: Projection): CityPoint[] {
  const out: CityPoint[] = [];
  const push = (point: CityPoint) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last.x - point.x, last.z - point.z) > 0.02) out.push({ ...point });
  };
  for (const step of path.steps) {
    const road = projection.roadById.get(step.roadId);
    if (!road || !road.points.length) continue;
    const from = Math.max(0, Math.min(1, step.startOffset));
    const to = Math.max(0, Math.min(1, step.endOffset));
    const entries: Array<{ offset: number; point: CityPoint }> = [];
    let travelled = 0;
    entries.push({ offset: 0, point: road.points[0]! });
    for (let index = 1; index < road.points.length; index++) {
      const a = road.points[index - 1]!, b = road.points[index]!;
      travelled += Math.hypot(b.x - a.x, b.z - a.z);
      entries.push({ offset: road.length > 0 ? travelled / road.length : 0, point: b });
    }
    push(pointAt(road, from));
    if (to >= from) {
      for (const entry of entries) if (entry.offset > from + 1e-6 && entry.offset < to - 1e-6) push(entry.point);
    } else {
      for (let index = entries.length - 1; index >= 0; index--) {
        const entry = entries[index]!;
        if (entry.offset < from - 1e-6 && entry.offset > to + 1e-6) push(entry.point);
      }
    }
    push(pointAt(road, to));
  }
  return out;
}

export function buildNamingGraph(base: BaseMapModel, projection: Projection, allowed?: Set<string>): NamingGraph {
  const { find, union } = makeUnion();
  for (const junction of base.junctions) {
    const keys = junction.connections.map(connection => endpointKey(connection.roadId, connection.end));
    for (let index = 0; index < keys.length; index++) union(keys[0]!, keys[index]!);
  }
  for (const link of [...base.links, ...projection.scenario.edits.links]) {
    union(endpointKey(link.from.roadId, link.from.end), endpointKey(link.to.roadId, link.to.end));
  }
  // Shared endpoint coordinates are also topological endpoint nodes. Include Y
  // so grade-separated crossings at the same XZ are not accidentally joined.
  const coordinateGroups = new Map<string, string[]>();
  for (const road of projection.roads) {
    if (road.status === 'deleted' || road.points.length < 2) continue;
    const start = road.points[0]!, end = road.points[road.points.length - 1]!;
    for (const [name, point] of [['start', start], ['end', end]] as const) {
      const key = `${Math.round(point.x * 2) / 2}:${Math.round((point.y ?? 0) * 2) / 2}:${Math.round(point.z * 2) / 2}`;
      const list = coordinateGroups.get(key) ?? [];
      list.push(endpointKey(road.id, name));
      coordinateGroups.set(key, list);
    }
  }
  for (const list of coordinateGroups.values()) for (let index = 1; index < list.length; index++) union(list[0]!, list[index]!);
  const nodes = new Map<string, string>();
  const adjacency = new Map<string, NamingEdge[]>();
  const roadById = new Map<string, RoadView>();
  const lengths = new Map<string, number>();
  for (const road of projection.roads) {
    if (road.status === 'deleted' || !road.points.length) continue;
    if (allowed && !allowed.has(road.id)) continue;
    roadById.set(road.id, road);
    lengths.set(road.id, road.length);
    const [start, end] = roadEndpoints(road);
    const startNode = find(start), endNode = find(end);
    nodes.set(start, startNode); nodes.set(end, endNode);
    if (startNode === endNode) continue;
    const push = (from: 'start' | 'end', to: 'start' | 'end', other: string) => {
      const list = adjacency.get(from === 'start' ? startNode : endNode) ?? [];
      list.push({ roadId: road.id, from, to, other, weight: road.length });
      adjacency.set(from === 'start' ? startNode : endNode, list);
    };
    push('start', 'end', endNode);
    push('end', 'start', startNode);
  }
  return { base, projection, allowed: allowed ?? new Set(roadById.keys()), nodes, adjacency, roadById, lengths };
}

export function endpointNode(graph: NamingGraph, roadId: string, end: 'start' | 'end'): string {
  return graph.nodes.get(endpointKey(roadId, end)) ?? endpointKey(roadId, end);
}

interface QueueItem { node: string; distance: number }

class MinHeap {
  private items: QueueItem[] = [];
  get size(): number { return this.items.length; }
  push(item: QueueItem): void {
    const items = this.items;
    items.push(item);
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (items[parent]!.distance <= items[index]!.distance) break;
      [items[parent], items[index]] = [items[index]!, items[parent]!];
      index = parent;
    }
  }
  pop(): QueueItem | undefined {
    const items = this.items;
    if (!items.length) return undefined;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1, right = left + 1;
        let smallest = index;
        if (left < items.length && items[left]!.distance < items[smallest]!.distance) smallest = left;
        if (right < items.length && items[right]!.distance < items[smallest]!.distance) smallest = right;
        if (smallest === index) break;
        [items[index], items[smallest]] = [items[smallest]!, items[index]!];
        index = smallest;
      }
    }
    return top;
  }
}

function mergeStep(steps: NamingPathStep[], step: NamingPathStep): void {
  if (Math.abs(step.startOffset - step.endOffset) < 1e-7) return;
  const last = steps[steps.length - 1];
  if (last && last.roadId === step.roadId && last.direction === step.direction && Math.abs(last.endOffset - step.startOffset) < 1e-6) {
    last.endOffset = step.endOffset;
    return;
  }
  if (last && last.roadId === step.roadId && last.direction !== step.direction) return;
  steps.push({ ...step });
}

export function pathBetween(graph: NamingGraph, a: NamingRangePoint, b: NamingRangePoint): NamingPath | undefined {
  const startRoad = graph.roadById.get(a.roadId);
  const endRoad = graph.roadById.get(b.roadId);
  if (!startRoad || !endRoad) return undefined;
  if (a.roadId === b.roadId) {
    const direction = b.offset >= a.offset ? 'forward' : 'reverse';
    const step: NamingPathStep = { roadId: a.roadId, direction, startOffset: a.offset, endOffset: b.offset };
    return { steps: [step], start: { ...a }, end: { ...b }, anchors: [] };
  }
  const startOptions: Array<{ node: string; distance: number; step: NamingPathStep }> = [];
  for (const end of ['start', 'end'] as const) {
    const node = endpointNode(graph, a.roadId, end);
    const step: NamingPathStep = end === 'start'
      ? { roadId: a.roadId, direction: 'reverse', startOffset: a.offset, endOffset: 0 }
      : { roadId: a.roadId, direction: 'forward', startOffset: a.offset, endOffset: 1 };
    const distance = end === 'start' ? a.offset * startRoad.length : (1 - a.offset) * startRoad.length;
    startOptions.push({ node, distance, step });
  }
  const target = new Map<string, { distance: number; step: NamingPathStep }>();
  for (const end of ['start', 'end'] as const) {
    const node = endpointNode(graph, b.roadId, end);
    const step: NamingPathStep = end === 'start'
      ? { roadId: b.roadId, direction: 'forward', startOffset: 0, endOffset: b.offset }
      : { roadId: b.roadId, direction: 'reverse', startOffset: 1, endOffset: b.offset };
    const distance = end === 'start' ? b.offset * endRoad.length : (1 - b.offset) * endRoad.length;
    const existing = target.get(node);
    if (!existing || existing.distance > distance) target.set(node, { distance, step });
  }
  interface Entry { distance: number; prev?: string; via?: NamingPathStep; source: string; closed: boolean }
  const entries = new Map<string, Entry>();
  const heap = new MinHeap();
  for (const option of startOptions) {
    const existing = entries.get(option.node);
    if (existing && existing.distance <= option.distance) continue;
    entries.set(option.node, { distance: option.distance, source: option.node, closed: false });
    heap.push({ node: option.node, distance: option.distance });
  }
  let best: { distance: number; node: string; finalStep: NamingPathStep } | undefined;
  while (heap.size) {
    const item = heap.pop()!;
    const entry = entries.get(item.node);
    if (!entry || entry.closed || item.distance > entry.distance + 1e-9) continue;
    entry.closed = true;
    const goal = target.get(item.node);
    if (goal) {
      const candidate = entry.distance + goal.distance;
      if (!best || candidate < best.distance) best = { distance: candidate, node: item.node, finalStep: goal.step };
    }
    if (best && item.distance > best.distance) break;
    for (const edge of graph.adjacency.get(item.node) ?? []) {
      const nextEntry = entries.get(edge.other);
      const nextDistance = entry.distance + edge.weight;
      if (nextEntry && nextEntry.distance <= nextDistance + 1e-9) continue;
      const step: NamingPathStep = edge.from === 'start'
        ? { roadId: edge.roadId, direction: 'forward', startOffset: 0, endOffset: 1 }
        : { roadId: edge.roadId, direction: 'reverse', startOffset: 1, endOffset: 0 };
      entries.set(edge.other, { distance: nextDistance, prev: item.node, via: step, source: entry.source, closed: false });
      heap.push({ node: edge.other, distance: nextDistance });
    }
  }
  if (!best) return undefined;
  const steps: NamingPathStep[] = [];
  let cursor: string | undefined = best.node;
  const chain: NamingPathStep[] = [];
  while (cursor) {
    const entry = entries.get(cursor);
    if (!entry) break;
    if (entry.via) chain.push(entry.via);
    cursor = entry.prev;
  }
  chain.reverse();
  const source = entries.get(best.node)?.source;
  const sourceOption = startOptions.find(option => option.node === source);
  if (sourceOption) mergeStep(steps, sourceOption.step);
  for (const step of chain) mergeStep(steps, step);
  mergeStep(steps, best.finalStep);
  if (!steps.length) return undefined;
  return {
    steps,
    start: { ...a, point: pointAt(startRoad, a.offset) },
    end: { ...b, point: pointAt(endRoad, b.offset) },
    anchors: [],
  };
}

export function pathThrough(graph: NamingGraph, start: NamingRangePoint, anchors: NamingRangePoint[], end: NamingRangePoint): NamingPath | undefined {
  const points = [start, ...anchors, end];
  const steps: NamingPathStep[] = [];
  for (let index = 1; index < points.length; index++) {
    const leg = pathBetween(graph, points[index - 1]!, points[index]!);
    if (!leg) return undefined;
    for (const step of leg.steps) mergeStep(steps, step);
  }
  if (!steps.length) return undefined;
  return { steps, start: { ...start }, end: { ...end }, anchors: anchors.map(anchor => ({ ...anchor })) };
}

export function pathLength(path: NamingPath, projection: Projection): number {
  let total = 0;
  for (const step of path.steps) {
    const road = projection.roadById.get(step.roadId);
    if (!road) continue;
    total += Math.abs(step.endOffset - step.startOffset) * road.length;
  }
  return total;
}

export function pathRoadIds(path: NamingPath): string[] {
  const ids: string[] = [];
  for (const step of path.steps) if (ids[ids.length - 1] !== step.roadId) ids.push(step.roadId);
  return ids;
}

export function pathBranches(graph: NamingGraph, path: NamingPath): NamingBranch[] {
  const branches: NamingBranch[] = [];
  for (let index = 1; index < path.steps.length; index++) {
    const previous = path.steps[index - 1]!, current = path.steps[index]!;
    if (previous.roadId === current.roadId) continue;
    const junctionId = graph.base.junctionByEndpoint.get(endpointKey(previous.roadId, previous.endOffset > 0.5 ? 'end' : 'start'));
    const choices = new Set<string>();
    if (junctionId) {
      const junction = graph.base.junctionById.get(junctionId);
      for (const connection of junction?.connections ?? []) {
        if (connection.roadId !== previous.roadId && connection.roadId !== current.roadId) choices.add(connection.roadId);
      }
    }
    if (choices.size > 0) branches.push({ junctionId, roadId: current.roadId, options: [...choices] });
  }
  return branches;
}

export function rangeAtPoint(graph: NamingGraph, point: CityPoint, maxDistance: number): NamingRangePoint | undefined {
  let best: { roadId: string; offset: number; distance: number; point: CityPoint } | undefined;
  for (const road of graph.roadById.values()) {
    if (point.x < road.bounds.minX - maxDistance || point.x > road.bounds.maxX + maxDistance || point.z < road.bounds.minZ - maxDistance || point.z > road.bounds.maxZ + maxDistance) continue;
    const points = road.points;
    let travelled = 0;
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1]!, b = points[index]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-9) continue;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq));
      const px = a.x + dx * t, pz = a.z + dz * t;
      const distance = Math.hypot(point.x - px, point.z - pz);
      if (distance <= maxDistance && (!best || distance < best.distance)) {
        const offset = Math.max(0, Math.min(1, (travelled + Math.sqrt(lengthSq) * t) / road.length));
        best = { roadId: road.id, offset, distance, point: { x: px, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: pz } };
      }
      travelled += Math.sqrt(lengthSq);
    }
  }
  return best ? { roadId: best.roadId, offset: best.offset, point: best.point } : undefined;
}

export function initialNamingPath(base: BaseMapModel, projection: Projection, roadId: string, groupPath?: NamingPath): NamingPath | undefined {
  const selected = projection.roadById.get(roadId);
  if (!selected) return undefined;
  if (groupPath && groupPath.steps.length) return structuredClone(groupPath);
  const group = (projection.scenario.edits.nameGroups ?? []).find(item => item.roadIds.includes(roadId));
  let candidates: string[];
  if (group) candidates = group.roadIds;
  else {
    const sameName = projection.roads.filter(road => road.road.roadNameId && selected.road.roadNameId && road.road.roadNameId === selected.road.roadNameId && road.status !== 'deleted');
    candidates = sameName.length ? sameName.map(road => road.id) : (roadChain(base, projection, roadId)?.roadIds ?? []);
    if (!candidates.includes(roadId)) candidates = [roadId, ...candidates];
    if (!sameName.length) {
      // Planned roads are not part of base.roadGroups; include explicit links so
      // an extension of a new road can be named together with its neighbour.
      const linked = new Map<string, Set<string>>();
      for (const link of [...base.links, ...projection.scenario.edits.links]) {
        if (!link.from.roadId || !link.to.roadId) continue;
        if (!linked.has(link.from.roadId)) linked.set(link.from.roadId, new Set());
        if (!linked.has(link.to.roadId)) linked.set(link.to.roadId, new Set());
        linked.get(link.from.roadId)!.add(link.to.roadId);
        linked.get(link.to.roadId)!.add(link.from.roadId);
      }
      const queue = [...candidates];
      const seen = new Set(candidates);
      while (queue.length) {
        const current = queue.shift()!;
        for (const next of linked.get(current) ?? []) {
          if (seen.has(next) || !projection.roadById.has(next)) continue;
          seen.add(next); queue.push(next); candidates.push(next);
        }
      }
    }
  }
  if (!candidates.includes(roadId)) candidates.push(roadId);
  const allowed = new Set(candidates.filter(id => projection.roadById.has(id)));
  if (allowed.size <= 1) return pathBetween(buildNamingGraph(base, projection, allowed), { roadId, offset: 0, point: pointAt(selected, 0) }, { roadId, offset: 1, point: pointAt(selected, 1) });
  const graph = buildNamingGraph(base, projection, allowed);
  const leaves: NamingRangePoint[] = [];
  for (const road of graph.roadById.values()) {
    for (const end of ['start', 'end'] as const) {
      const node = endpointNode(graph, road.id, end);
      const neighbors = (graph.adjacency.get(node) ?? []).filter(edge => edge.roadId !== road.id);
      if (neighbors.length === 0) leaves.push({ roadId: road.id, offset: end === 'start' ? 0 : 1, point: pointAt(road, end === 'start' ? 0 : 1) });
    }
  }
  let best: NamingPath | undefined;
  let bestLength = -1;
  for (let a = 0; a < leaves.length; a++) {
    for (let b = a + 1; b < leaves.length; b++) {
      const path = pathBetween(graph, leaves[a]!, leaves[b]!);
      if (!path || !path.steps.some(step => step.roadId === roadId)) continue;
      const length = pathLength(path, projection);
      if (length > bestLength) { best = path; bestLength = length; }
    }
  }
  if (best) return best;
  // A cycle/ambiguous group: use the selected road itself rather than jumping branches.
  return pathBetween(graph, { roadId, offset: 0, point: pointAt(selected, 0) }, { roadId, offset: 1, point: pointAt(selected, 1) });
}
