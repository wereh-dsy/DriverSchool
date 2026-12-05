import { createBarrierColliders, createStaticOBBCollider, type StaticCollider } from '../../vehicle/physics/CollisionSystem';
import type { CityMapData, CityPoint, CityRoad } from './CityMapData';
import { polylineLength, roadEdges, roadPoints, sampleAt } from './geometry';
import { roadCompileSampler } from './RoadCompileSampling';
import { barrierOffset, RoadClearance } from './RoadClearance';
import {roadEdgeChains} from './RoadEdgeChain';
import { regionalTerrainSampler } from '../regional/RegionalTerrain';
import {hasCentralBarrier,innerRoadSide,roadCarriageways} from './RoadCarriageway';
import { drain } from '../../loading/Loading';
export interface RoadPier { position: CityPoint; height: number; baseY:number; abutment?:{width:number;length:number;yaw:number} }
/** Final road-owned lamp footings, shared by the renderer and scoped audits.
 * Bridge fixtures occupy a paved shoulder/sidewalk rather than floating beyond
 * the deck. Roads without room for a footing do not emit that fixture. */
export function roadLampAnchors(road:CityRoad,map:CityMapData,clearance=new RoadClearance(map),permits?:(p:CityPoint,radius:number,height:number,roadId:string)=>boolean):CityPoint[]{
  if(!road.streetlights)return [];
  const path=roadPoints(road),length=polylineLength(path),edges=roadEdges(road),half=road.laneCount*road.laneWidth/2,result:CityPoint[]=[];
  for(let d=roadEdgeChains(map).firstStation(road,50);d<length-20;d+=50){
    const frame=sampleAt(path,d),base=map.regional&&road.id.startsWith('regional:')?regionalTerrainSampler(map).heightAt(frame.point.x,frame.point.z):0,raised=(frame.point.y??0)>base+2,walk=road.sidewalk?.enabled?road.sidewalk.width:0;
    if(raised&&walk<1&&(road.shoulders?.right??0)<1.2)continue;
    const onWalk=raised&&walk>=1,offset=raised?onWalk?half+walk/2:edges.right-.45:edges.right+walk+.8,p={x:frame.point.x-frame.tangent.z*offset,y:(frame.point.y??0)+(onWalk?.15:0),z:frame.point.z+frame.tangent.x*offset};
    if(clearance.roadAt(p,.4,(p.y??0)-2,(p.y??0)+8.15,road.id)||clearance.roadAt(p,.4,(p.y??0)-2,(p.y??0)+8.15,undefined,undefined,true)||clearance.junctionAt(p,.4,(p.y??0)-2,(p.y??0)+8.15))continue;
    if(permits&&!permits(p,.4,7.5,road.id))continue;
    if(map.objects.some(o=>Math.hypot(o.position.x-p.x,o.position.z-p.z)<2))continue;
    result.push(p);
  }return result;
}
export function retainingWallHeight(road:CityRoad,p:CityPoint,clearance?:RoadClearance):number {
  const y=p.y??0,top=Math.max(0.3,y+(road.structure?.enclosure?.wallHeight??(road.designProfile==='motorway'&&road.structure?.enclosure?.kind==='cutting'?road.structure.enclosure.clearance:1.1))),deck=clearance?.lowestDeckHeight(p,y+4.5,top+0.65,road.id);
  return (deck===undefined?top:Math.min(top,deck-0.65))-y;
}

/** World-space wall elevations relative to its toe. Both mesh and collider use
 * the same terrain samples, so buried foundations do not leave a collision gap. */
export function retainingWallProfile(map:CityMapData,road:CityRoad,p:CityPoint,backX:number,backZ:number,clearance?:RoadClearance):{bottom:number;top:number}{
  const topLimit=retainingWallHeight(road,p,clearance);
  if(map.regional?.terrainProfile?.roadCutWidth===undefined)return {bottom:0,top:topLimit};
  const terrain=regionalTerrainSampler(map),y=p.y??0;
  const front=terrain.surfaceAt(p.x,p.z).height;
  const back=terrain.surfaceAt(p.x+backX,p.z+backZ).height;
  return{bottom:Math.min(front,back,y)-y-.35,top:Math.min(topLimit,Math.max(.4,back-y+.18))};
}
/** Open barriers at explicit joins so merge lanes remain physically accessible. */
export function barrierPoints(road: CityRoad, _map?: CityMapData): CityPoint[] {
  const points = roadPoints(road), length = polylineLength(points);
  const start=0,end=length;
  const result: CityPoint[] = [];
  for (let d = start; d < end; d += 3) result.push(sampleAt(points, d).point);
  result.push(sampleAt(points, end).point); return result;
}
export function roadPiers(road: CityRoad, map?: CityMapData, clearance = map ? new RoadClearance(map) : undefined): RoadPier[] {
  return drain(roadPierSteps(road,map,clearance));
}
export function* roadPierSteps(road: CityRoad, map?: CityMapData, clearance = map ? new RoadClearance(map) : undefined): Generator<void,RoadPier[]> {
  if (road.structure?.piersEnabled === false) return [];
  let work=0;
  const points = roadPoints(road), length = polylineLength(points), spacing = road.structure?.pierSpacing ?? 30, piers: RoadPier[] = [];
  const terrain=map?.regional&&road.id.startsWith('regional:')?regionalTerrainSampler(map):undefined;
  const mountainBridge=terrain&&map?.regional?.terrainProfile?.roadCutWidth!==undefined&&road.corridorSection==='BRIDGE';
  if(mountainBridge){
    const edges=roadEdges(road),width=edges.width,depth=2;
    const bridgeIds=new Set(map!.regional!.structures.filter(s=>s.kind==='bridge').flatMap(s=>s.roadIds));
    const neighbours=(end:'start'|'end')=>(map!.roadLinks??[]).flatMap(link=>{
      if(link.from.roadId===road.id&&link.from.end===end)return [link.to.roadId];
      if(link.to.roadId===road.id&&link.to.end===end)return [link.from.roadId];
      return [];
    });
    for(const end of ['start','end'] as const){
      const joined=neighbours(end);
      if(joined.some(id=>bridgeIds.has(id)))continue;
      const {point:p,tangent:t}=sampleAt(points,end==='start'?depth/2+.2:length-depth/2-.2);
      let baseY=terrain.surfaceAt(p.x,p.z).height;
      for(const side of [-1,1])for(const along of [-1,1]){
        const x=p.x-t.z*side*width/2+t.x*along*depth/2,z=p.z+t.x*side*width/2+t.z*along*depth/2;
        baseY=Math.min(baseY,terrain.surfaceAt(x,z).height);
      }
      baseY-=.65;
      const top=(p.y??0)-.38;
      if(top<=baseY||clearance?.roadAt(p,width/2,baseY,top,road.id,id=>!joined.includes(id)))continue;
      piers.push({position:p,baseY,height:top-baseY,abutment:{width,length:depth,yaw:Math.atan2(t.x,t.z)}});
    }
  }
  for (let d = spacing / 2; d < length - 8; d += spacing) {
    if(++work%16===0) yield;
    const {point:p}=sampleAt(points,d);
    let baseY=terrain?.heightAt(p.x,p.z)??0;
    if(mountainBridge){
      for(const x of [-.6,0,.6])for(const z of [-.6,0,.6])baseY=Math.min(baseY,terrain.surfaceAt(p.x+x,p.z+z).height);
      baseY-=.55;
    }
    const height=(p.y??0)-(mountainBridge?.48:.65)-baseY;
    if (height < 2) continue;
    if (clearance?.junctionAt(p, 10, baseY, (p.y??0)-.65) || clearance?.roadAt(p, 2, baseY, (p.y??0)-.65, road.id)) continue;
    piers.push({ position: p, height, baseY });
  }
  return piers;
}
/** Split each edge wherever same-height pavement joins it, including long merge throats. */
export function barrierSections(road: CityRoad, map?: CityMapData, clearance = map ? new RoadClearance(map) : undefined,retainingWall=false): { side: number; points: CityPoint[];kind?:'shared-median' }[] {
  return drain(barrierSectionSteps(road,map,clearance,retainingWall));
}
export function* barrierSectionSteps(road: CityRoad, map?: CityMapData, clearance = map ? new RoadClearance(map) : undefined,retainingWall=false): Generator<void,{side:number;points:CityPoint[];kind?:'shared-median'}[]> {
  let work=0;
  const sections: { side: number; points: CityPoint[];kind?:'shared-median' }[] = [];
  const continuation=map?roadEdgeChains(map).continuations(road.id):new Set([road.id]);
  const carriageways=map?roadCarriageways(map):undefined;
  const branchOpenings=retainingWall&&road.structure?.enclosure?.kind!=='cutting'?road.structure?.enclosure?.branchOpenings:undefined;
  const mountain=map?.regional?.terrainProfile?.roadCutWidth!==undefined;
  const margin=retainingWall?.9:mountain?.7:.5;
  const blocked=(p:CityPoint)=>{const y=p.y??0,top=retainingWall?y+(branchOpenings?road.structure!.enclosure!.clearance:retainingWallHeight(road,p,clearance))+.3:y+1.3;return !!(clearance?.roadAt(p,margin,y-2.1,top,road.id,id=>branchOpenings?branchOpenings.includes(id):!continuation.has(id))||!branchOpenings&&clearance?.junctionAt(p,margin,y-2.1,top));};
  const boundary=(a:CityPoint,b:CityPoint)=>{let lo=0,hi=1;const state=blocked(a);for(let n=0;n<15;n++){const t=(lo+hi)/2,p={x:a.x+(b.x-a.x)*t,y:(a.y??0)+((b.y??0)-(a.y??0))*t,z:a.z+(b.z-a.z)*t};if(blocked(p)===state)lo=t;else hi=t;}const t=state?hi:lo;return{x:a.x+(b.x-a.x)*t,y:(a.y??0)+((b.y??0)-(a.y??0))*t,z:a.z+(b.z-a.z)*t};};
  for (const side of [-1, 1]) {
    if(!retainingWall&&(road.structure?.barrierSides==='left'&&side>0||road.structure?.barrierSides==='right'&&side<0))continue;
    if(retainingWall&&(road.structure?.enclosure?.wallSides==='left'&&side>0||road.structure?.enclosure?.wallSides==='right'&&side<0))continue;
    const edge=map?roadEdgeChains(map).barrierEdge(road,side,retainingWall):barrierPoints(road).map((p,i,a)=>{const b=a[Math.min(i+1,a.length-1)]!,c=a[Math.max(0,i-1)]!,l=Math.hypot(b.x-c.x,b.z-c.z)||1,offset=barrierOffset(road,side,retainingWall);return{x:p.x-(b.z-c.z)/l*offset,y:p.y,z:p.z+(b.x-c.x)/l*offset};});
    // A long straight edge can cross a short ramp between both endpoints and
    // its midpoint. Sample the physical edge before clipping its openings.
    const path:CityPoint[]=[];
    for(let i=1;i<edge.length;i++) {
      const a=edge[i-1]!,b=edge[i]!,steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/3));
      if(!path.length)path.push(a);
      for(let n=1;n<=steps;n++){if(++work%64===0)yield;const t=n/steps;path.push(n===steps?b:{x:a.x+(b.x-a.x)*t,y:(a.y??0)+((b.y??0)-(a.y??0))*t,z:a.z+(b.z-a.z)*t});}
    }
    // Overlapping shoulders are still separated traffic directions. Keep one
    // median in the actual gap between live lanes rather than clipping both
    // inner rails away against the opposite paved shoulder.
    if(!retainingWall&&carriageways&&road.travelDirection!=='two-way'&&side===innerRoadSide(road)){
      const centre=roadPoints(road),total=polylineLength(centre),sample=roadCompileSampler(centre);let run:CityPoint[]=[];
      const flushMedian=()=>{if(run.length>1)sections.push({side,points:run,kind:'shared-median'});run=[];};
      for(let d=0;d<=total;d=Math.min(total,d+3)){
        if(++work%16===0) yield;
        const f=sample(d),pair=carriageways.opposing(road,f.point,f.tangent);
        if(pair?.sharedPavement&&pair.laneGap>=.6){
          const p=pair.midpoint,own=carriageways.pavedHeight(road.id,p),opposite=carriageways.pavedHeight(pair.road.id,p),floor=own===undefined?opposite:opposite===undefined?own:Math.max(own,opposite),y=floor??p.y??0;
          if(floor!==undefined&&road.id.localeCompare(pair.road.id)<0&&!clearance?.roadAt(p,.2,y-2.1,y+1.3,road.id,id=>id!==pair.road.id&&!continuation.has(id),true)&&!clearance?.junctionAt(p,.5,y-2.1,y+1.3))run.push({...p,y});else flushMedian();
        }else flushMedian();
        if(d===total)break;
      }flushMedian();
    }
    let current: CityPoint[] = [];
    const flush = () => { if (current.length > 1) sections.push({ side, points: current }); current = []; };
    for (let i = 1; i < path.length; i++) {
      if(++work%16===0) yield;
      const a = path[i - 1]!, b = path[i]!, length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 0.01) continue;
      const p = { x: (a.x + b.x) / 2,
        y: ((a.y ?? 0) + (b.y ?? 0)) / 2, z: (a.z + b.z) / 2 };
      // A descending branch barrier must also clear the roof envelope of traffic
      // on the lower receiving road, before both pavement heights coincide.
      const ba=blocked(a),bb=blocked(b),bm=blocked(p);
      if(ba&&bb){flush();continue;}
      if(!ba&&!bb&&!bm){if(!current.length)current.push(a);current.push(b);continue;}
      if(!ba){if(!current.length)current.push(a);current.push(boundary(a,bm?p:b));flush();}
      else flush();
      if(!bb){current.push(boundary(bm?p:a,b),b);}
    }
    flush();
  }
  return sections;
}
/** A narrow centre separator occupies the existing double-line reserve. Both
 * rendering and collision consume exactly these clipped sections. */
export function centralBarrierSections(road:CityRoad,map?:CityMapData,clearance=map?new RoadClearance(map):undefined):CityPoint[][]{
  return drain(centralBarrierSectionSteps(road,map,clearance));
}
export function* centralBarrierSectionSteps(road:CityRoad,map?:CityMapData,clearance=map?new RoadClearance(map):undefined):Generator<void,CityPoint[][]>{
  if(!hasCentralBarrier(road))return [];
  // This predicate is queried for thousands of nearby segments. Resolve the
  // same explicit adjacency once, preserving the original collision decision.
  const linked=new Set<string>();for(const link of map?.roadLinks??[]){if(link.from.roadId===road.id)linked.add(link.to.roadId);if(link.to.roadId===road.id)linked.add(link.from.roadId);}
  let work=0;
  const points=roadPoints(road),length=polylineLength(points),sections:CityPoint[][]=[];let run:CityPoint[]=[];
  const sample=roadCompileSampler(points);
  const flush=()=>{if(run.length>1)sections.push(run);run=[];};
  for(let d=0;d<=length;d=Math.min(length,d+1.5)){
    if(++work%16===0) yield;
    const p=sample(d).point,y=p.y??0;
    if(clearance?.junctionAt(p,1,y-.2,y+.2)||clearance?.roadAt(p,.2,y-.2,y+1.3,road.id,id=>!linked.has(id),true))flush();else run.push(p);
    if(d===length)break;
  }flush();return sections;
}
export function roadStructureColliders(road: CityRoad, map: CityMapData, clearance = new RoadClearance(map)): StaticCollider[] {
  return [...roadStructureColliderSteps(road, map, clearance)].filter((collider):collider is StaticCollider=>collider!==undefined);
}
/** Rendering and collision share the same explicit tunnel branch openings. */
export function* enclosureWallSectionSteps(road:CityRoad,map?:CityMapData,clearance=map?new RoadClearance(map):undefined):Generator<void,{side:number;points:CityPoint[]}[]> {
  if(road.structure?.enclosure?.kind==='cutting'||road.structure?.enclosure?.branchOpenings?.length)return yield* barrierSectionSteps(road,map,clearance,true);
  return [-1,1].map(side=>({side,points:map?roadEdgeChains(map).barrierEdge(road,side,true):roadPoints(road)}));
}
/** Same primitives and IDs; callers may budget registration between primitives. */
export function* roadStructureColliderSteps(road: CityRoad, map: CityMapData, clearance = new RoadClearance(map)): Generator<StaticCollider|void> {
  let count = 0;
  for(const points of (yield* centralBarrierSectionSteps(road,map,clearance)))for(let i=1;i<points.length;i++){
    const a=points[i-1]!,b=points[i]!,length=Math.hypot(b.x-a.x,b.z-a.z);
    for(const collider of createBarrierColliders({id:`${road.id}:median:${count++}`,start:a,end:b,thickness:.24,minHeight:Math.min(a.y??0,b.y??0)+.024,maxHeight:Math.max(a.y??0,b.y??0)+1.1,type:'guardrail'},length))yield collider;
  }
  for (const [i,p] of (yield* roadPierSteps(road, map, clearance)).entries()) { count++; yield createStaticOBBCollider({ id: `${road.id}:pier:${i}`, x: p.position.x, z: p.position.z, width: p.abutment?.width??1.2, length: p.abutment?.length??1.2, yaw:p.abutment?.yaw, minHeight: p.baseY, maxHeight: p.baseY+p.height, type: 'obstacle' }); }
  for (const { side, points: originalPoints } of (yield* barrierSectionSteps(road, map, clearance))) {
    // Flat collinear rural guardrail boxes have exactly the same union when
    // joined. Curves, height changes and every opening retain their samples.
    const points=road.id.startsWith('regional:')?originalPoints.filter((b,i,p)=>{
      if(!i||i===p.length-1)return true;const a=p[i-1]!,c=p[i+1]!,dx=b.x-a.x,dz=b.z-a.z,ex=c.x-b.x,ez=c.z-b.z;
      return Math.abs(dx*ez-dz*ex)>1e-7||dx*ex+dz*ez<=0||Math.abs((a.y??0)-(b.y??0))>1e-7||Math.abs((b.y??0)-(c.y??0))>1e-7;
    }):originalPoints;
  const offset = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 0.01 || road.structure?.barrierEnabled === false || road.structure?.barrierEnabled !== true && Math.max(a.y ?? 0, b.y ?? 0) < 2) continue;
    // Preserve the exact rail endpoints: CollisionSystem uses these to suppress
    // internal end-cap contacts when a vehicle scrapes a continuous barrier.
    for(const collider of createBarrierColliders({ id: `${road.id}:barrier:${count++}:${side}`,
      start:{x:a.x-(b.z-a.z)/length*offset,z:a.z+(b.x-a.x)/length*offset},
      end:{x:b.x-(b.z-a.z)/length*offset,z:b.z+(b.x-a.x)/length*offset},thickness:.28,
      minHeight: Math.min(a.y ?? 0, b.y ?? 0) + (map.regional?.terrainProfile?.roadCutWidth!==undefined?-.18:.05), maxHeight: Math.max(a.y ?? 0, b.y ?? 0) + 1.1, type: 'guardrail' },length))yield collider;
  }
  }
  const enclosure=road.structure?.enclosure;
  if(enclosure) {
    const chain=roadEdgeChains(map),points=chain.edge(road,0),left=chain.barrierEdge(road,-1,true),right=chain.barrierEdge(road,1,true);
    const walls=yield* enclosureWallSectionSteps(road,map,clearance);
    for(const {side,points:wallPoints} of walls)for(let i=1;i<wallPoints.length;i++) {
      const a=wallPoints[i-1]!,b=wallPoints[i]!,length=Math.hypot(b.x-a.x,b.z-a.z);
        if(length<.01)continue;
        const offset=side*0.15;
        const p={x:(a.x+b.x)/2-(b.z-a.z)/length*offset,y:Math.max(a.y??0,b.y??0),z:(a.z+b.z)/2+(b.x-a.x)/length*offset};
        const backX=-(b.z-a.z)/length*side*.3,backZ=(b.x-a.x)/length*side*.3;
        const cutting=enclosure.kind==='cutting';
        const profiles=cutting&&map.regional?.terrainProfile?.roadCutWidth!==undefined?[a,b].map(q=>retainingWallProfile(map,road,q,backX,backZ,clearance)):undefined;
        for(const collider of createBarrierColliders({id:`${road.id}:wall:${count++}:${side}`,
          start:{x:a.x-(b.z-a.z)/length*offset,z:a.z+(b.x-a.x)/length*offset},
          end:{x:b.x-(b.z-a.z)/length*offset,z:b.z+(b.x-a.x)/length*offset},thickness:.3,
          minHeight:profiles?Math.min((a.y??0)+profiles[0]!.bottom,(b.y??0)+profiles[1]!.bottom):Math.min(a.y??0,b.y??0),
          maxHeight:profiles?Math.max((a.y??0)+profiles[0]!.top,(b.y??0)+profiles[1]!.top):p.y+(cutting?retainingWallHeight(road,p,clearance):enclosure.clearance),type:'obstacle'},length))yield collider;
    }
    if(enclosure.kind!=='cutting')for(let i=1;i<points.length;i++) {
      const a=points[i-1]!,b=points[i]!,length=Math.hypot(b.x-a.x,b.z-a.z);
      if(length<.01)continue;
      const nx=-(b.z-a.z)/length,nz=(b.x-a.x)/length,cx=(a.x+b.x)/2,cz=(a.z+b.z)/2;
      const offsets=[left[i-1]!,left[i]!,right[i-1]!,right[i]!].map(p=>(p.x-cx)*nx+(p.z-cz)*nz),lo=Math.min(...offsets)-.3,hi=Math.max(...offsets)+.3,offset=(lo+hi)/2;
      count++; yield createStaticOBBCollider({id:`${road.id}:ceiling:${i}`,x:cx+nx*offset,z:cz+nz*offset,width:hi-lo,length:length+0.04,
        yaw:Math.atan2(b.x-a.x,b.z-a.z),minHeight:Math.min(a.y??0,b.y??0)+enclosure.clearance,maxHeight:Math.max(a.y??0,b.y??0)+enclosure.clearance+0.65,type:'obstacle'});
    }
  }
}
