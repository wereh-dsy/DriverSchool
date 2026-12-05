import { heightAt, nearestT, planarRoadSample, pointOnRoadAt } from './geometry';
import { terrainHeightAt } from './RoadElevation';
import { objectPolyline, pointInPolygon } from './CityObjects';
import { boundsOf, planId, pointInRegion, segmentCut } from './PlanningGeometry';
import { createDevelopmentArea, polygonCentroid } from './SpatialPlanning';
import type {
  BlockAssignment,
  BlockConfidence,
  BuildingFormIntent,
  BuildingStyleIntent,
  CityBlock,
  CityProject,
  DevelopmentDensity,
  InternalRoadPolicy,
  Point,
  RoadNamingTheme,
  UrbanDevelopmentArea,
  UrbanLandUseCategory,
} from './types';

interface BoundarySegment {
  a: Point;
  b: Point;
  kind: 'road' | 'river' | 'lake' | 'railway';
  sourceId: string;
}

export interface BlockDetectionOptions {
  detected?: CityBlock[];
  region?: { minX: number; maxX: number; minZ: number; maxZ: number };
  searchRegion?: { minX: number; maxX: number; minZ: number; maxZ: number };
  maxSegments?: number;
}

export function simplifyBlockPolyline(points: readonly Point[], epsilon = 1.5): Point[] {
  if (points.length <= 2) return points.map(p => ({ x: p.x, y: p.y ?? 0, z: p.z }));
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    const a = points[start]!;
    const b = points[end]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const p = points[i]!;
      const dist = len > 1e-6
        ? Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) / len
        : Math.hypot(p.x - a.x, p.z - a.z);
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }
    if (maxIdx >= 0 && maxDist > epsilon) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }
  const result: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) result.push({ x: points[i]!.x, y: points[i]!.y ?? 0, z: points[i]!.z });
  }
  return result;
}
const simplifyPolyline = simplifyBlockPolyline;

function blockSignature(points: readonly Point[]): string {
  const rounded = points.map(p => `${Math.round(p.x * 2)},${Math.round(p.z * 2)}`).sort();
  let hash = 2166136261;
  for (const token of rounded) {
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return (hash >>> 0).toString(36);
}

function projectPointToSegmentT(p: Point, a: Point, b: Point): { t: number; dist: number; point: Point } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq)) : 0;
  const x = a.x + dx * t;
  const z = a.z + dz * t;
  return { t, dist: Math.hypot(p.x - x, p.z - z), point: { x, y: 0, z } };
}

function signedAreaXZ(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

function polygonPerimeter(points: readonly Point[]): number {
  let len = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    len += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return len;
}

function convexHullXZ(points: readonly Point[]): Point[] {
  if (points.length <= 3) return points.map(p => ({ x: p.x, y: 0, z: p.z }));
  const sorted = [...points].sort((a, b) => a.x !== b.x ? a.x - b.x : a.z - b.z);
  const unique: Point[] = [];
  for (const p of sorted) {
    const prev = unique.at(-1);
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > 0.5) unique.push({ x: p.x, y: 0, z: p.z });
  }
  if (unique.length <= 3) return unique;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function collectBoundarySegments(project: CityProject, options: BlockDetectionOptions): BoundarySegment[] {
  const segments: BoundarySegment[] = [];
  const add = (segment: BoundarySegment) => {
    const r = options.searchRegion ?? options.region;
    if (r && (Math.max(segment.a.x, segment.b.x) < r.minX || Math.min(segment.a.x, segment.b.x) > r.maxX || Math.max(segment.a.z, segment.b.z) < r.minZ || Math.min(segment.a.z, segment.b.z) > r.maxZ)) return;
    // Bound index cell coverage even for multi-kilometre straight roads.
    const count = Math.max(1, Math.ceil(Math.hypot(segment.b.x-segment.a.x, segment.b.z-segment.a.z)/100));
    for(let i=0;i<count;i++) {
      const point=(t:number):Point=>({x:segment.a.x+(segment.b.x-segment.a.x)*t,y:0,z:segment.a.z+(segment.b.z-segment.a.z)*t});
      const a=point(i/count),b=point((i+1)/count);
      if(r && (Math.max(a.x,b.x)<r.minX || Math.min(a.x,b.x)>r.maxX || Math.max(a.z,b.z)<r.minZ || Math.min(a.z,b.z)>r.maxZ))continue;
      if(segments.length >= (options.maxSegments ?? 18000)) throw new Error('当前识别范围过密，请放大地图后分区识别；已有规划已保留。');
      segments.push({...segment,a,b});
    }
  };
  const junctionsByRoad = new Map<string, Array<{ point: Point; radius: number }>>();
  for (const j of project.junctions) {
    for (const rid of j.roadIds) {
      const list = junctionsByRoad.get(rid) ?? [];
      list.push({ point: j.point, radius: j.radius });
      junctionsByRoad.set(rid, list);
    }
  }

  for (const road of project.roads) {
    if (road.presetId === 'ramp') continue;
    const sample = planarRoadSample(road), runs: Point[][] = [];
    let run: Point[] = [];
    const search = options.searchRegion ?? options.region;
    for (let i=1;i<sample.points.length;i++) {
      const a=sample.points[i-1]!,b=sample.points[i]!,ta=sample.t[i-1]??0,tb=sample.t[i]??1;
      if(search && (Math.max(a.x,b.x)<search.minX || Math.min(a.x,b.x)>search.maxX || Math.max(a.z,b.z)<search.minZ || Math.min(a.z,b.z)>search.maxZ)) {
        if(run.length>1)runs.push(run);run=[];continue;
      }
      const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2};
      const atSurface=[[a,ta],[mid,(ta+tb)/2],[b,tb]].every(([p,t])=>{
        const point=p as Point,station=t as number;
        return Math.abs(point.y+heightAt(project,road,station)-terrainHeightAt(project,point))<=2;
      });
      if(!atSurface){if(run.length>1)runs.push(run);run=[];continue;}
      if(!run.length)run.push(a);run.push(b);
    }
    if(run.length>1)runs.push(run);
    for(const raw of runs) {
      const pts=simplifyPolyline(raw,1.5);
      // Only recorded junction membership may close a T-endpoint gap.
      const jList=junctionsByRoad.get(road.id)??[];
      for(const endIdx of [0,pts.length-1]) {
        const p=pts[endIdx]!;
        const nearJ=jList.find(j=>Math.hypot(j.point.x-p.x,j.point.z-p.z)<=Math.max(16,j.radius+6));
        if(nearJ)pts[endIdx]={x:nearJ.point.x,y:0,z:nearJ.point.z};
      }
      for(let i=1;i<pts.length;i++)if(Math.hypot(pts[i]!.x-pts[i-1]!.x,pts[i]!.z-pts[i-1]!.z)>.4)add({a:pts[i-1]!,b:pts[i]!,kind:'road',sourceId:road.id});
    }
  }

  for (const obj of project.cityObjects) {
    if (obj.type === 'river' || obj.type === 'railway') {
      const pts = simplifyPolyline(objectPolyline(obj), 2.0);
      for (let i = 1; i < pts.length; i++) {
        if (Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z) > 0.4) {
          add({ a: pts[i - 1]!, b: pts[i]!, kind: obj.type, sourceId: obj.id });
        }
      }
    } else if (obj.type === 'lake' && obj.geometry.points.length >= 3) {
      const pts = simplifyPolyline(obj.geometry.points, 2.0);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        if (Math.hypot(b.x - a.x, b.z - a.z) > 0.4) {
          add({ a, b, kind: 'lake', sourceId: obj.id });
        }
      }
    }
  }

  return segments;
}

/**
 * Extracts planar minimal enclosed faces from surface roads, rivers, lakes, and railways.
 * Unclosed dead-end stubs are iteratively pruned (never force-closed), and interchange
 * overlap interiors / micro median slivers are excluded.
 */
export function extractPlanarBlocks(project: CityProject, options: BlockDetectionOptions = {}): CityBlock[] {
  const rawSegments = collectBoundarySegments(project, options);
  if (rawSegments.length < 3) return [];

  const splits = rawSegments.map(() => [0, 1] as number[]);

  // Spatial bucket index over raw segments (100 m grid)
  const cellSize = 100;
  const grid = new Map<string, number[]>();
  const addToGrid = (idx: number, seg: BoundarySegment) => {
    const minX = Math.floor(Math.min(seg.a.x, seg.b.x) / cellSize);
    const maxX = Math.floor(Math.max(seg.a.x, seg.b.x) / cellSize);
    const minZ = Math.floor(Math.min(seg.a.z, seg.b.z) / cellSize);
    const maxZ = Math.floor(Math.max(seg.a.z, seg.b.z) / cellSize);
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const k = `${x}:${z}`;
        const list = grid.get(k);
        if (list) list.push(idx);
        else grid.set(k, [idx]);
      }
    }
  };
  rawSegments.forEach((seg, idx) => addToGrid(idx, seg));

  const seenPairs = new Set<string>();
  const icPlans = project.interchangePlans ?? [];
  const lakes = project.cityObjects.filter(o => o.type === 'lake' && o.geometry.points.length >= 3);
  const pendingCrossings = project.crossings.filter(c => c.decision === 'pending');
  const agentCrossings = project.crossings.filter(c => c.relation === 'agent');
  const roads = new Map(project.roads.map(r=>[r.id,r]));
  const pairKey = (a:string,b:string)=>a<b?`${a}|${b}`:`${b}|${a}`;
  const flat = new Map<string,Point[]>();
  const record=(a:string,b:string,p:Point)=>{const k=pairKey(a,b),list=flat.get(k)??[];list.push(p);flat.set(k,list);};
  for(const c of project.crossings)if(c.relation==='same'&&c.decision!=='pending')record(c.roadA,c.roadB,c.point);
  for(const j of project.junctions)for(let a=0;a<j.roadIds.length;a++)for(let b=a+1;b<j.roadIds.length;b++)record(j.roadIds[a]!,j.roadIds[b]!,j.point);
  for(const c of project.connections){const r=roads.get(c.fromRoadId);if(r)record(c.fromRoadId,c.toRoadId,pointOnRoadAt(r,c.fromEnd==='start'?0:1));}
  const canJoin=(a:BoundarySegment,b:BoundarySegment,p:Point):boolean=>{
    if(a.kind!=='road'||b.kind!=='road'||a.sourceId===b.sourceId)return true;
    if(!flat.get(pairKey(a.sourceId,b.sourceId))?.some(q=>Math.hypot(q.x-p.x,q.z-p.z)<18))return false;
    const ra=roads.get(a.sourceId)!,rb=roads.get(b.sourceId)!;
    const ta=nearestT(ra,p).t,tb=nearestT(rb,p).t,pa=pointOnRoadAt(ra,ta),pb=pointOnRoadAt(rb,tb);
    return Math.abs(pa.y+heightAt(project,ra,ta)-pb.y-heightAt(project,rb,tb))<=1.5;
  };

  // Split segments at intersections & snap T-endpoints within 4.5 m
  for (let i = 0; i < rawSegments.length; i++) {
    const segA = rawSegments[i]!;
    const minX = Math.floor((Math.min(segA.a.x, segA.b.x) - 5) / cellSize);
    const maxX = Math.floor((Math.max(segA.a.x, segA.b.x) + 5) / cellSize);
    const minZ = Math.floor((Math.min(segA.a.z, segA.b.z) - 5) / cellSize);
    const maxZ = Math.floor((Math.max(segA.a.z, segA.b.z) + 5) / cellSize);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const candidates = grid.get(`${cx}:${cz}`);
        if (!candidates) continue;
        for (const j of candidates) {
          if (j <= i) continue;
          const pairKey = `${i}:${j}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          const segB = rawSegments[j]!;
          if (segA.sourceId === segB.sourceId && segA.kind === segB.kind) continue;

          // Real intersection
          const tA = segmentCut(segA.a, segA.b, segB.a, segB.b);
          if (tA !== undefined) {
            const pt = {
              x: segA.a.x + (segA.b.x - segA.a.x) * tA,
              y: 0,
              z: segA.a.z + (segA.b.z - segA.a.z) * tA,
            };
            const tB = projectPointToSegmentT(pt, segB.a, segB.b).t;
            if(!canJoin(segA,segB,pt))continue;
            splits[i]!.push(tA);
            splits[j]!.push(tB);
            continue;
          }

          // T-endpoint snap within 4.5 m
          const snapTol = 4.5;
          for (const endPt of [segA.a, segA.b]) {
            const proj = projectPointToSegmentT(endPt, segB.a, segB.b);
            if (proj.dist <= snapTol && proj.t > 0.01 && proj.t < 0.99 && canJoin(segA,segB,proj.point)) {
              splits[j]!.push(proj.t);
            }
          }
          for (const endPt of [segB.a, segB.b]) {
            const proj = projectPointToSegmentT(endPt, segA.a, segA.b);
            if (proj.dist <= snapTol && proj.t > 0.01 && proj.t < 0.99 && canJoin(segA,segB,proj.point)) {
              splits[i]!.push(proj.t);
            }
          }
        }
      }
    }
  }

  // Vertex welding
  const weldTol = 1.6;
  const vertices: Point[] = [];
  const vertexSources: BoundarySegment[] = [];
  const vertexCells = new Map<string, number[]>();
  const getVertex = (p: Point, source:BoundarySegment): number => {
    const gx = Math.floor(p.x / 4);
    const gz = Math.floor(p.z / 4);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = vertexCells.get(`${gx + dx}:${gz + dz}`);
        if (!list) continue;
        for (const vid of list) {
          const vp = vertices[vid]!;
          if (Math.hypot(vp.x - p.x, vp.z - p.z) <= weldTol && canJoin(source,vertexSources[vid]!,p)) return vid;
        }
      }
    }
    const id = vertices.length;
    vertices.push({ x: p.x, y: 0, z: p.z });
    vertexSources.push(source);
    const k = `${gx}:${gz}`;
    const list = vertexCells.get(k);
    if (list) list.push(id);
    else vertexCells.set(k, [id]);
    return id;
  };

  interface UndirectedEdge {
    u: number;
    v: number;
    sources: Array<{ kind: BoundarySegment['kind']; id: string }>;
    alive: boolean;
  }

  const edges: UndirectedEdge[] = [];
  const edgeByPair = new Map<string, number>();

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i]!;
    const ts = splits[i]!.sort((x, y) => x - y).filter((t, idx, arr) => !idx || t - arr[idx - 1]! > 1e-4);
    for (let k = 1; k < ts.length; k++) {
      const a = {
        x: seg.a.x + (seg.b.x - seg.a.x) * ts[k - 1]!,
        y: 0,
        z: seg.a.z + (seg.b.z - seg.a.z) * ts[k - 1]!,
      };
      const b = {
        x: seg.a.x + (seg.b.x - seg.a.x) * ts[k]!,
        y: 0,
        z: seg.a.z + (seg.b.z - seg.a.z) * ts[k]!,
      };
      const u = getVertex(a,seg);
      const v = getVertex(b,seg);
      if (u === v) continue;
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      const existingIdx = edgeByPair.get(key);
      if (existingIdx !== undefined) {
        const existing = edges[existingIdx]!;
        if (!existing.sources.some(s => s.kind === seg.kind && s.id === seg.sourceId)) {
          existing.sources.push({ kind: seg.kind, id: seg.sourceId });
        }
      } else {
        edgeByPair.set(key, edges.length);
        edges.push({ u, v, sources: [{ kind: seg.kind, id: seg.sourceId }], alive: true });
      }
    }
  }

  // Build adjacency & peel degree <= 1 dead ends iteratively (never bridge open stubs!)
  const adj = Array.from({ length: vertices.length }, () => new Set<number>());
  edges.forEach((e, idx) => {
    adj[e.u]!.add(idx);
    adj[e.v]!.add(idx);
  });

  const pruneQueue: number[] = [];
  for (let v = 0; v < vertices.length; v++) {
    if (adj[v]!.size <= 1) pruneQueue.push(v);
  }
  while (pruneQueue.length) {
    const v = pruneQueue.pop()!;
    if (adj[v]!.size > 1) continue;
    for (const eIdx of [...adj[v]!]) {
      const e = edges[eIdx]!;
      if (!e.alive) continue;
      e.alive = false;
      const other = e.u === v ? e.v : e.u;
      adj[v]!.delete(eIdx);
      adj[other]!.delete(eIdx);
      if (adj[other]!.size === 1) pruneQueue.push(other);
    }
  }

  // Build sorted half-edges per vertex
  interface HalfEdge {
    id: number;
    edgeIdx: number;
    from: number;
    to: number;
    angle: number;
    twin: number;
    next: number;
  }

  const halfEdges: HalfEdge[] = [];
  const outgoing = Array.from({ length: vertices.length }, () => [] as number[]);

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]!;
    if (!e.alive) continue;
    const pu = vertices[e.u]!;
    const pv = vertices[e.v]!;
    const h0 = halfEdges.length;
    const h1 = h0 + 1;
    halfEdges.push({
      id: h0, edgeIdx: i, from: e.u, to: e.v,
      angle: Math.atan2(pv.z - pu.z, pv.x - pu.x), twin: h1, next: -1,
    });
    halfEdges.push({
      id: h1, edgeIdx: i, from: e.v, to: e.u,
      angle: Math.atan2(pu.z - pv.z, pu.x - pv.x), twin: h0, next: -1,
    });
    outgoing[e.u]!.push(h0);
    outgoing[e.v]!.push(h1);
  }

  for (const list of outgoing) {
    list.sort((a, b) => halfEdges[a]!.angle - halfEdges[b]!.angle);
  }

  const posInOutgoing = new Int32Array(halfEdges.length);
  for (const list of outgoing) {
    list.forEach((hId, idx) => { posInOutgoing[hId] = idx; });
  }
  for (const h of halfEdges) {
    const list = outgoing[h.to]!;
    if (!list.length) continue;
    const twinPos = posInOutgoing[h.twin]!;
    h.next = list[(twinPos - 1 + list.length) % list.length]!;
  }

  // Extract interior minimal faces
  const visited = new Uint8Array(halfEdges.length);
  const cityArea = Math.max(1e6, (project.bounds.maxX - project.bounds.minX) * (project.bounds.maxZ - project.bounds.minZ));
  const rawBlocks: CityBlock[] = [];
  let seq = 1;

  for (let hStart = 0; hStart < halfEdges.length; hStart++) {
    if (visited[hStart]) continue;
    const cycleVerts: number[] = [];
    const cycleEdges: number[] = [];
    let cur = hStart;
    let steps = 0;
    let closed = false;
    while (steps < 4000) {
      if (visited[cur]) {
        if (cur === hStart && cycleVerts.length >= 3) closed = true;
        break;
      }
      visited[cur] = 1;
      const he = halfEdges[cur]!;
      cycleVerts.push(he.from);
      cycleEdges.push(he.edgeIdx);
      if (he.next < 0) break;
      cur = he.next;
      steps++;
    }
    if (!closed || cycleVerts.length < 3) continue;

    const poly = cycleVerts.map(vid => ({ ...vertices[vid]! }));
    const sArea = signedAreaXZ(poly);
    if (sArea <= 1200) continue; // Discard negative outer infinite face & tiny micro-slivers
    if (sArea > cityArea * 0.72) continue;

    const perim = polygonPerimeter(poly);
    const effectiveWidth = perim > 0 ? (2 * sArea) / perim : 0;
    if (effectiveWidth < 12) continue; // Reject narrow medians / main-service strip slivers

    const centroid = polygonCentroid(poly);

    // Exclude lake water interiors & interchange interior overlap regions
    if (lakes.some(lake => pointInPolygon(centroid, lake.geometry.points))) continue;
    const insideIc = icPlans.find(ic => ic.region.boundary.length >= 3 && pointInRegion(centroid, ic.region.boundary, 0));
    if (insideIc && poly.filter(p => pointInRegion(p, insideIc.region.boundary, 5)).length >= Math.ceil(poly.length * 0.6)) {
      continue;
    }

    const roadIds = new Set<string>();
    const riverIds = new Set<string>();
    const lakeIds = new Set<string>();
    const railwayIds = new Set<string>();
    for (const eIdx of cycleEdges) {
      for (const s of edges[eIdx]!.sources) {
        if (s.kind === 'road') roadIds.add(s.id);
        else if (s.kind === 'river') riverIds.add(s.id);
        else if (s.kind === 'lake') lakeIds.add(s.id);
        else if (s.kind === 'railway') railwayIds.add(s.id);
      }
    }

    const reasons: string[] = [];
    if (sArea < 4000) reasons.push('街区面积较小（< 0.4 ha）');
    if (effectiveWidth < 22) reasons.push('街区较狭长（疑似夹带或主辅间带）');
    if (pendingCrossings.some(c => poly.some(p => Math.hypot(p.x - c.point.x, p.z - c.point.z) < 20))) {
      reasons.push('边界包含待确认道路交叉口');
    }
    if (agentCrossings.some(c => pointInRegion(c.point, poly, 5))) {
      reasons.push('范围内包含立交自主设计交叉节点');
    }
    if (icPlans.some(ic => ic.region.boundary.length >= 3 && poly.some(p => pointInRegion(p, ic.region.boundary, 5)))) {
      reasons.push('边界邻接或局部重叠互通立交范围');
    }

    const confidence: BlockConfidence = reasons.length >= 2 || (sArea < 2500) || reasons.some(r => r.includes('待确认') || r.includes('狭长'))
      ? 'needs_confirmation'
      : reasons.length === 1 ? 'medium' : 'high';

    const sig = blockSignature(poly);
    rawBlocks.push({
      id: `block:${sig}:${seq++}`,
      signature: sig,
      name: `街区 ${seq - 1}`,
      boundary: simplifyPolyline(poly, 1.0),
      centroid,
      region: boundsOf(poly),
      areaSqm: Math.round(sArea),
      boundarySources: {
        roadIds: [...roadIds],
        riverIds: [...riverIds],
        lakeIds: [...lakeIds],
        railwayIds: [...railwayIds],
      },
      confidence,
      confidenceReasons: reasons.length ? reasons : undefined,
      source: 'auto',
    });
  }

  return rawBlocks;
}

/**
 * Re-runs planar block extraction without destroying user-edited blocks or assignments.
 * Flags any confirmed/manual block whose geometry conflicts with the updated auto blocks.
 */
export function syncDetectedBlocks(project: CityProject, options: BlockDetectionOptions = {}): {
  blocks: CityBlock[];
  added: number;
  conflicts: number;
} {
  project.cityBlocks ??= [];
  project.blockAssignments ??= [];
  const inScope=(b:CityBlock)=>!options.region || (b.centroid.x>=options.region.minX&&b.centroid.x<=options.region.maxX&&b.centroid.z>=options.region.minZ&&b.centroid.z<=options.region.maxZ);
  const previous = project.cityBlocks.filter(inScope);
  const assignmentsByBlock = new Map(project.blockAssignments.map(a => [a.blockId, a]));

  const detected = (options.detected ?? extractPlanarBlocks(project,options)).filter(inScope);
  const matchedPrevIds = new Set<string>();
  const usedIds = new Set<string>();
  const result: CityBlock[] = [];
  let added = 0;

  for (const autoBlock of detected) {
    // Match exact signature first, else closest centroid inside auto polygon
    let prev = previous.find(b => !matchedPrevIds.has(b.id) && b.signature === autoBlock.signature);
    if (!prev) {
      prev = previous.find(b =>
        !matchedPrevIds.has(b.id)
        && pointInPolygon(b.centroid, autoBlock.boundary)
        && Math.abs(b.areaSqm - autoBlock.areaSqm) / Math.max(1, autoBlock.areaSqm) < 0.25,
      );
    }

    if (prev) {
      matchedPrevIds.add(prev.id);
      usedIds.add(prev.id);
      if (prev.locked || prev.userEdited || prev.source === 'manual') {
        const diffRatio = Math.abs(prev.areaSqm - autoBlock.areaSqm) / Math.max(1, autoBlock.areaSqm);
        const hasConflict = prev.signature !== autoBlock.signature && diffRatio > 0.12;
        result.push({
          ...prev,
          conflictWithAuto: hasConflict || undefined,
          conflictDetail: hasConflict
            ? `路网识别边界变化 ${Math.round(diffRatio * 100)}%，保留原确认边界；可选择保留人工边界或更新为新识别范围。`
            : undefined,
        });
      } else {
        result.push({
          ...autoBlock,
          id: prev.id,
          name: prev.name,
          conflictWithAuto: undefined,
          conflictDetail: undefined,
        });
      }
    } else {
      let candidateId = `block:${autoBlock.signature}`;
      let suffix = 2;
      while (usedIds.has(candidateId)) candidateId = `block:${autoBlock.signature}:${suffix++}`;
      usedIds.add(candidateId);
      result.push({ ...autoBlock, id: candidateId });
      added++;
    }
  }

  // Keep unmatched user-confirmed, manual, locked, or already-assigned blocks and flag conflict!
  let conflicts = result.filter(b => b.conflictWithAuto).length;
  for (const old of previous) {
    if (matchedPrevIds.has(old.id)) continue;
    const hasAssignment = assignmentsByBlock.has(old.id) || !!project.blockPlanning?.intents[old.id] || !!project.blockPlanning?.districts.some(d=>d.blockIds.includes(old.id));
    if (old.source === 'manual' || old.source === 'user-confirmed' || old.userEdited || old.locked || hasAssignment) {
      result.push({
        ...old,
        conflictWithAuto: true,
        conflictDetail: '当前路网不再围合该已规划/手工确认街区边界，请确认保留、调整边界或解除关联。',
      });
      conflicts++;
    }
  }

  project.cityBlocks = [...project.cityBlocks.filter(b=>!inScope(b)),...result];
  return { blocks: result, added, conflicts };
}

function blocksShareBoundary(a: CityBlock, b: CityBlock, gapTolerance = 45): boolean {
  if (
    a.region.maxX + gapTolerance < b.region.minX || a.region.minX - gapTolerance > b.region.maxX
    || a.region.maxZ + gapTolerance < b.region.minZ || a.region.minZ - gapTolerance > b.region.maxZ
  ) {
    return false;
  }
  const sharedRoad = a.boundarySources.roadIds.some(id => b.boundarySources.roadIds.includes(id));
  if (sharedRoad) {
    for (const pa of a.boundary) {
      for (const pb of b.boundary) {
        if (Math.hypot(pa.x - pb.x, pa.z - pb.z) <= gapTolerance) return true;
      }
    }
  }
  for (const pa of a.boundary) {
    for (const pb of b.boundary) {
      if (Math.hypot(pa.x - pb.x, pa.z - pb.z) <= 12) return true;
    }
  }
  return false;
}

export function findContiguousBlockIds(
  project: CityProject,
  seedIds: readonly string[],
  options: { onlyUnplanned?: boolean; sameLandUseOnly?: boolean } = {},
): string[] {
  const blocks = project.cityBlocks ?? [];
  const assignments = new Map((project.blockAssignments ?? []).map(a => [a.blockId, a]));
  const selected = new Set(seedIds);
  const queue = [...seedIds];
  const seedType = seedIds.length ? assignments.get(seedIds[0]!)?.landUseType : undefined;

  while (queue.length) {
    const id = queue.shift()!;
    const current = blocks.find(b => b.id === id);
    if (!current) continue;
    for (const other of blocks) {
      if (selected.has(other.id)) continue;
      if (options.onlyUnplanned && assignments.has(other.id)) continue;
      if (options.sameLandUseOnly && assignments.get(other.id)?.landUseType !== seedType) continue;
      if (blocksShareBoundary(current, other)) {
        selected.add(other.id);
        queue.push(other.id);
      }
    }
  }
  return [...selected];
}

export function selectBlocksInPolygon(project: CityProject, polygon: readonly Point[]): CityBlock[] {
  if (polygon.length < 3) return [];
  return (project.cityBlocks ?? []).filter(b => pointInRegion(b.centroid, polygon, 1));
}

export interface BatchBlockSpec {
  districtName?: string;
  landUseCategory: UrbanLandUseCategory | (string & {});
  landUseType: string;
  density: DevelopmentDensity;
  buildingForm: BuildingFormIntent;
  buildingStyle: BuildingStyleIntent;
  internalRoadPolicy: InternalRoadPolicy;
  namingTheme?: RoadNamingTheme;
  customNamingTheme?: string;
  note?: string;
  createOrLinkDevelopmentArea?: boolean;
}

export function applyBatchBlockAssignment(
  project: CityProject,
  blockIds: readonly string[],
  spec: BatchBlockSpec,
): { assignments: BlockAssignment[]; developmentArea?: UrbanDevelopmentArea } {
  const blocks = (project.cityBlocks ?? []).filter(b => blockIds.includes(b.id));
  if (!blocks.length) throw new Error('请先选择至少一个街区。');

  project.blockAssignments ??= [];
  project.developmentAreas ??= [];
  const now = new Date().toISOString();

  let developmentArea: UrbanDevelopmentArea | undefined;
  if (spec.createOrLinkDevelopmentArea !== false) {
    const allPts = blocks.flatMap(b => b.boundary);
    const boundary = blocks.length === 1 ? blocks[0]!.boundary.map(p => ({ ...p })) : convexHullXZ(allPts);
    const areaName = spec.districtName?.trim() || `${spec.landUseType}片区（${blocks.length}街区）`;
    developmentArea = createDevelopmentArea({
      name: areaName,
      landUseCategory: spec.landUseCategory,
      landUseType: spec.landUseType,
      boundary,
      density: spec.density,
      buildingForm: spec.buildingForm,
      buildingStyle: spec.buildingStyle,
      internalRoadPolicy: spec.internalRoadPolicy,
      namingTheme: spec.namingTheme ?? 'agent',
      customNamingTheme: spec.customNamingTheme,
      blockIds: blocks.map(b => b.id),
      note: spec.note ?? '',
    });
    project.developmentAreas.push(developmentArea);
  }

  const createdOrUpdated: BlockAssignment[] = [];
  for (const block of blocks) {
    block.source = block.source === 'manual' ? 'manual' : 'user-confirmed';
    const existing = project.blockAssignments.find(a => a.blockId === block.id);
    if (existing) {
      existing.developmentAreaId = developmentArea?.id;
      existing.landUseCategory = spec.landUseCategory;
      existing.landUseType = spec.landUseType;
      existing.density = spec.density;
      existing.buildingForm = spec.buildingForm;
      existing.buildingStyle = spec.buildingStyle;
      existing.internalRoadPolicy = spec.internalRoadPolicy;
      existing.namingTheme = spec.namingTheme ?? 'agent';
      existing.customNamingTheme = spec.customNamingTheme;
      existing.note = spec.note;
      existing.confirmed = true;
      existing.updatedAt = now;
      createdOrUpdated.push(existing);
    } else {
      const assignment: BlockAssignment = {
        id: planId('assign'),
        blockId: block.id,
        developmentAreaId: developmentArea?.id,
        landUseCategory: spec.landUseCategory,
        landUseType: spec.landUseType,
        density: spec.density,
        buildingForm: spec.buildingForm,
        buildingStyle: spec.buildingStyle,
        internalRoadPolicy: spec.internalRoadPolicy,
        namingTheme: spec.namingTheme ?? 'agent',
        customNamingTheme: spec.customNamingTheme,
        note: spec.note,
        confirmed: true,
        updatedAt: now,
      };
      project.blockAssignments.push(assignment);
      createdOrUpdated.push(assignment);
    }
  }

  return { assignments: createdOrUpdated, developmentArea };
}

export function clearBlockAssignments(project: CityProject, blockIds: readonly string[]): number {
  const idSet = new Set(blockIds);
  const before = project.blockAssignments?.length ?? 0;
  project.blockAssignments = (project.blockAssignments ?? []).filter(a => !idSet.has(a.blockId));
  for (const area of project.developmentAreas ?? []) {
    if (area.blockIds?.length) area.blockIds = area.blockIds.filter(id => !idSet.has(id));
  }
  return before - project.blockAssignments.length;
}
