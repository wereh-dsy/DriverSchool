import type { CityProject, Junction, Marking, Point, RoadPath } from './types';
import type { ServiceJunctionGroup } from './InterchangeTypes';
import { isExpresswayMainline, roadWidth } from './presets';
import { tangentAt, planarRoadSample, nearestT, pointOnRoadAt, heightAt } from './geometry';

function isServiceTyped(road: RoadPath): boolean {
  return Boolean(road.serviceRoad) || road.presetId === 'service';
}

function isMainlineTyped(road: RoadPath): boolean {
  return isExpresswayMainline(road);
}

function sideRelativeToTangent(origin: Point, tan: { x: number; z: number }, pt: Point): 'left' | 'right' {
  const cross = tan.x * (pt.z - origin.z) - tan.z * (pt.x - origin.x);
  return cross < 0 ? 'left' : 'right';
}

function pointInsideJunctionFootprint(j: Junction, p: Point, pad = 1.5): boolean {
  return Math.hypot(p.x - j.point.x, p.z - j.point.z) < j.radius + pad;
}

/**
 * Keeps outer-only stop lines and collision-free markings/signals on paired
 * double-service-road at-grade intersections.
 */
export function enforceServiceJunctionMarkings(project: CityProject, onlyJunctionId?: string): void {
  for (const group of project.serviceJunctionGroups ?? []) {
    if (onlyJunctionId && !group.junctionIds.includes(onlyJunctionId)) continue;
    const nodes = project.junctions.filter(j => group.junctionIds.includes(j.id));
    if (nodes.length < 2) continue;
    const a = nodes[0]!.point;
    const b = nodes[1]!.point;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = Math.max(1, dx * dx + dz * dz);
    const dist = Math.hypot(dx, dz);
    const interiorClearGap = dist - (nodes[0]!.radius + nodes[1]!.radius);

    // Each real node keeps its own stop line and turn arrows. Only an overlapping
    // pedestrian crossing may be removed when there is no physical refuge.
    project.markings = project.markings.filter((m: Marking) => {
      if (m.source !== 'auto' || m.locked || m.kind !== 'crosswalk' || m.roadId !== group.crossingRoadId || !m.junctionId || !group.junctionIds.includes(m.junctionId)) return true;
      const t=((m.position.x-a.x)*dx+(m.position.z-a.z)*dz)/l2;
      return !(t>.02&&t<.98&&interiorClearGap<6);
    });

    // Prevent auto traffic signals from standing directly inside the opposite carriageway junction polygon
    if (dist < 46) {
      project.signals = project.signals.filter(sig => {
        if (sig.source !== 'auto' || sig.locked || sig.roadId !== group.crossingRoadId || !group.junctionIds.includes(sig.junctionId)) {
          return true;
        }
        const other = sig.junctionId === nodes[0]!.id ? nodes[1]! : nodes[0]!;
        return !pointInsideJunctionFootprint(other, sig.position, 2.0);
      });
    }
  }
}

export function rebuildServiceJunctionGroups(project: CityProject): void {
  const roadById = new Map(project.roads.map(r => [r.id, r]));
  const existingGroups = project.serviceJunctionGroups ?? [];
  for(const j of project.junctions){if(j.compoundBasePolygon&&j.layout!=='roundabout'&&!project.roundabouts?.some(r=>r.linkedJunctionId===j.id))j.polygon=j.compoundBasePolygon;j.compoundBasePolygon=undefined;j.compoundJunctionId=undefined;}

  // Build service-corridor clusters from expresswayCorridors, road.serviceRoad metadata, and mainline proximity
  interface CorridorCluster {
    id: string;
    serviceRoads: RoadPath[];
    mainIds: Set<string>;
    corridorSet: Set<string>;
  }
  const clusters = new Map<string, CorridorCluster>();
  const ensureCluster = (id: string): CorridorCluster => {
    let c = clusters.get(id);
    if (!c) {
      c = { id, serviceRoads: [], mainIds: new Set<string>(), corridorSet: new Set<string>() };
      clusters.set(id, c);
    }
    return c;
  };

  for (const corridor of project.expresswayCorridors ?? []) {
    const c = ensureCluster(corridor.id);
    for (const id of corridor.roadIds) c.corridorSet.add(id);
    for (const rt of corridor.routes) {
      if (rt.kind === 'main') {
        for (const id of rt.roadIds) c.mainIds.add(id);
      } else if (rt.kind === 'service') {
        for (const id of rt.roadIds) {
          const r = roadById.get(id);
          if (r && !c.serviceRoads.some(s => s.id === r.id)) c.serviceRoads.push(r);
        }
      }
    }
    for (const r of project.roads) {
      if (r.serviceRoad?.corridorId === corridor.id && !c.serviceRoads.some(s => s.id === r.id)) {
        c.serviceRoads.push(r);
      }
    }
  }

  for (const r of project.roads) {
    if (!r.serviceRoad) continue;
    const cid = r.serviceRoad.corridorId || `corridor:${r.serviceRoad.mainRoadId}`;
    const c = ensureCluster(cid);
    if (!c.serviceRoads.some(s => s.id === r.id)) c.serviceRoads.push(r);
    if (r.serviceRoad.mainRoadId) {
      c.mainIds.add(r.serviceRoad.mainRoadId);
      c.corridorSet.add(r.serviceRoad.mainRoadId);
    }
    c.corridorSet.add(r.id);
  }

  if (!clusters.size) {
    if (project.serviceJunctionGroups?.length) project.serviceJunctionGroups = [];
    return;
  }

  const junctionsByRoad = new Map<string, Junction[]>();
  for (const j of project.junctions) {
    if (j.mainServiceGroupId || j.layout==='roundabout' || project.roundabouts?.some(r=>r.linkedJunctionId===j.id)) continue;
    for (const id of j.roadIds) {
      const list = junctionsByRoad.get(id) ?? [];
      list.push(j);
      junctionsByRoad.set(id, list);
    }
  }

  const groups: ServiceJunctionGroup[] = [];
  for (const cluster of clusters.values()) {
    const services = cluster.serviceRoads;
    if (services.length < 2) continue;
    const serviceIds = new Set(services.map(s => s.id));

    for (const cross of project.roads) {
      if (isServiceTyped(cross) || isMainlineTyped(cross) || cluster.corridorSet.has(cross.id)) continue;
      const nodes = (junctionsByRoad.get(cross.id) ?? []).filter(j => j.roadIds.some(id => serviceIds.has(id)));
      if (nodes.length < 2) continue;
      const candidates = nodes.filter(j => !j.roadIds.some(id => {
        if (cluster.mainIds.has(id)) return true;
        const r = roadById.get(id);
        return Boolean(r && isMainlineTyped(r));
      }));
      if (candidates.length < 2) continue;

      for (const a of candidates) {
        if (groups.some(g => g.junctionIds.includes(a.id))) continue;
        const serviceA = services.find(s => a.roadIds.includes(s.id));
        if (!serviceA) continue;
        const tanCross = tangentAt(cross, a.approaches.find(ap => ap.roadId === cross.id)?.t ?? 0.5);

        const b = candidates
          .filter(cand => {
            if (cand.id === a.id || groups.some(g => g.junctionIds.includes(cand.id))) return false;
            const d = Math.hypot(a.point.x - cand.point.x, a.point.z - cand.point.z);
            if (d >= 250 || d < 4) return false;
            const serviceB = services.find(s => cand.roadIds.includes(s.id) && s.id !== serviceA.id);
            if (!serviceB || serviceA.travelDirection==='two-way' || !serviceA.travelDirection || serviceB.travelDirection==='two-way' || !serviceB.travelDirection) return false;
            const ta=tangentAt(serviceA,a.approaches.find(ap=>ap.roadId===serviceA.id)?.t??.5),tb=tangentAt(serviceB,cand.approaches.find(ap=>ap.roadId===serviceB.id)?.t??.5);
            const sign=(serviceA.travelDirection==='reverse'?-1:1)*(serviceB.travelDirection==='reverse'?-1:1);
            if((ta.x*tb.x+ta.z*tb.z)*sign>-.7)return false;
            if (serviceA.serviceRoad?.side && serviceB.serviceRoad?.side) {
              return serviceA.serviceRoad.side !== serviceB.serviceRoad.side;
            }
            // Fallback: opposing geometric sides relative to cross road midpoint tangent
            const mid = { x: (a.point.x + cand.point.x) / 2, y: 0, z: (a.point.z + cand.point.z) / 2 };
            return sideRelativeToTangent(mid, tanCross, a.point) !== sideRelativeToTangent(mid, tanCross, cand.point);
          })
          .sort((u, v) => Math.hypot(u.point.x - a.point.x, u.point.z - a.point.z) - Math.hypot(v.point.x - a.point.x, v.point.z - a.point.z))[0];

        if (!b) continue;
        const matchedServices = services.filter(s => a.roadIds.includes(s.id) || b.roadIds.includes(s.id));
        const ids = matchedServices.map(s => s.id);
        const d = Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z);
        const pairIds = [a.id, b.id].sort();
        const prevGroup = existingGroups.find(g => g.junctionIds.includes(a.id) && g.junctionIds.includes(b.id));
        const manualNode = [a, b].find(n => n.source === 'manual');
        const signalLeaderId = manualNode?.id
          ?? (prevGroup && pairIds.includes(prevGroup.signalLeaderId) ? prevGroup.signalLeaderId : pairIds[0]!);

        groups.push({
          id: `service-junction:${cluster.id}:${cross.id}:${pairIds.join(':')}`,
          corridorId: cluster.id,
          junctionIds: [a.id, b.id],
          serviceRoadIds: ids,
          crossingRoadId: cross.id,
          wideMedian: Math.max(0, d - matchedServices.reduce((sum, s) => sum + roadWidth(s) / 2, 0)),
          signalLeaderId, schemaVersion:2, syncKey:prevGroup?.syncKey, laneContinuities:prevGroup?.laneContinuities??[], issues:prevGroup?.issues??[],
        });
      }
    }
  }

  project.serviceJunctionGroups = groups;
  for (const group of groups) {
    const nodes = project.junctions.filter(j => group.junctionIds.includes(j.id));
    if (nodes.length < 2) continue;
    // Partition pavement at the median along the connecting road. The road itself
    // remains the sole owner of the continuous middle surface.
    for(const node of nodes){const other=nodes.find(n=>n!==node)!;node.compoundBasePolygon=node.polygon;node.compoundJunctionId=group.id;node.polygon=clipCompoundPavement(node.polygon,node.point,other.point);}
    const leader = nodes.find(j => j.id === group.signalLeaderId) ?? nodes[0]!;
    const manualLeader = nodes.find(n => n.source === 'manual');
    const groupSignalized = manualLeader ? manualLeader.signalized : nodes.some(n => n.signalized);
    for (const j of nodes) {
      j.signalized = groupSignalized;
      j.signalConfig = structuredClone(leader.signalConfig);
    }
  }
  enforceServiceJunctionMarkings(project);
}

function clipCompoundPavement(poly:Point[],own:Point,other:Point):Point[]{
  const dx=other.x-own.x,dz=other.z-own.z,length=Math.hypot(dx,dz)||1;
  const limit=(dx*dx+dz*dz)/2-Math.min(2,length*.08)*length;
  const signed=(p:Point)=>(p.x-own.x)*dx+(p.z-own.z)*dz-limit;
  const result:Point[]=[];
  for(let i=0;i<poly.length;i++){const a=poly[i]!,b=poly[(i+1)%poly.length]!,da=signed(a),db=signed(b);if(da<=0)result.push(a);if((da<=0)!==(db<=0)){const t=da/(da-db);result.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});}}
  return result;
}

/** Connect physical lane identities, never the differing local turn tokens. */
export function syncCompoundLaneContinuities(project:CityProject, changedGroups?:ReadonlySet<string>):void{
  for(const group of project.serviceJunctionGroups??[]){
    if(changedGroups&&!changedGroups.has(group.id))continue;
    group.laneContinuities=[];group.issues=[];
    const road=project.roads.find(r=>r.id===group.crossingRoadId);if(!road)continue;
    const nodes=project.junctions.filter(j=>group.junctionIds.includes(j.id)).sort((a,b)=>(a.approaches.find(p=>p.roadId===road.id)?.t??0)-(b.approaches.find(p=>p.roadId===road.id)?.t??0));
    if(nodes.length!==2)continue;
    for(const direction of ['forward','reverse'] as const){const from=nodes[direction==='forward'?0:1]!,to=nodes[direction==='forward'?1:0]!;
      const tan=tangentAt(road,to.approaches.find(a=>a.roadId===road.id)?.t??.5);
      const target=to.approaches.find(a=>a.roadId===road.id&&Math.cos(a.heading-tan.angle)*(direction==='forward'?1:-1)>.5);if(!target)continue;
      for(let lane=0;lane<target.laneCount;lane++){
        const incoming=from.laneConnections.filter(c=>c.toRoadId===road.id&&c.toDirection===direction&&c.toLane===lane);
        const outgoing=to.laneConnections.filter(c=>c.fromRoadId===road.id&&c.fromDirection===direction&&c.fromLane===lane);
        if(!incoming.length||!outgoing.length){group.issues.push(`中间道路 ${road.name} ${direction} 第 ${lane+1} 车道缺少${!incoming.length?'来源':'出口'}，请调整车道用途。`);continue;}
        const start=incoming[0]!.points.at(-1)!,end=outgoing[0]!.points[0]!,a=nearestT(road,start).t,b=nearestT(road,end).t;
        const stations=planarRoadSample(road).t.filter(t=>t>Math.min(a,b)&&t<Math.max(a,b));if(direction==='reverse')stations.reverse();
        const offset=(p:Point,t:number)=>{const c=pointOnRoadAt(road,t),v=tangentAt(road,t),sign=direction==='forward'?1:-1;return (p.x-c.x)*(-v.z*sign)+(p.z-c.z)*(v.x*sign);};
        const oa=offset(start,a),ob=offset(end,b),sign=direction==='forward'?1:-1;
        const points=[start,...stations.map(t=>{const c=pointOnRoadAt(road,t),v=tangentAt(road,t),f=(t-a)/(b-a||1),o=oa+(ob-oa)*f;return{x:c.x-v.z*sign*o,y:c.y+heightAt(project,road,t),z:c.z+v.x*sign*o};}),end];
        group.laneContinuities.push({id:`${group.id}:${direction}:${lane}`,roadId:road.id,direction,lane,fromJunctionId:from.id,toJunctionId:to.id,fromMovementIds:incoming.map(c=>c.id),toMovementIds:outgoing.map(c=>c.id),points});
      }
    }
  }
}
