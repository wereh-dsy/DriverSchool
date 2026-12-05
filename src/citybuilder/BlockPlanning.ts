import { objectPolyline, objectWidth, pointInPolygon } from './CityObjects';
import { boundsOf, clipPolyline, geometrySignature, planId, segmentCut } from './PlanningGeometry';
import { polygonAreaSqm, polygonCentroid } from './SpatialPlanning';
import { planarRoadSample } from './geometry';
import { roadWidth } from './presets';
import type { BlockBounds, BlockPlanningState, FacilityConstraintRef, FillableSpace, FillIntent, FillDistrict } from './BlockPlanningTypes';
import type { CityBlock, CityProject, Point } from './types';
import type { EngineeringGeometry } from '../cityengineering/types';
import { createProject } from './types';

export const FILL_INTENTS: Record<FillIntent,string> = {
  urban:'普通城市填充（Agent 自行判断）', residential:'居住街区', 'commercial-office':'商业及办公混合',
  'industrial-logistics':'工业及物流', mixed:'其他混合开发',
};
export const BLOCK_CIRCULATION_INTENT = {
  namespace:'block-circulation', publicRoad:false, generatePublicRoadNetwork:false,
  ordinary:'建筑出入口、停车通道和必要的少量连接，不生成完整网格。',
  residential:'仅必要的小区、消防、停车通道。', commercial:'少量服务通道、停车及装卸连接。',
  industrial:'按厂房、仓储及货运需要安排内部网络。',
  accessRule:'少量必要出入口需返回精确公共道路 ID、道路位置与方向；不得修改道路或自行增加公共 Junction。',
  runtimeRule:'内部通行数据独立于 RoadPath、Corridor、Junction 和信号拓扑。',
};
export const overlaps=(a:BlockBounds,b:BlockBounds)=>a.minX<=b.maxX&&a.maxX>=b.minX&&a.minZ<=b.maxZ&&a.maxZ>=b.minZ;
export const expanded=(b:BlockBounds,p:number):BlockBounds=>({minX:b.minX-p,maxX:b.maxX+p,minZ:b.minZ-p,maxZ:b.maxZ+p});
const validatedStates=new WeakSet<BlockPlanningState>();
export function blockPlanning(project:CityProject):BlockPlanningState {
  if(project.blockPlanning){
    const state=project.blockPlanning;
    if(validatedStates.has(state))return state;
    if(state.schemaVersion!==1||!state.intents||typeof state.intents!=='object'||Array.isArray(state.intents)||![state.districts,state.tasks,state.assets].every(Array.isArray))throw new Error('街区规划版本或数据格式不受支持；原始道路与设施未修改。');
    if(Object.values(state.intents).some(i=>!i||!Object.hasOwn(FILL_INTENTS,i.type)||typeof i.note!=='string')||state.districts.some(d=>!d.id||!Array.isArray(d.blockIds)||!d.intent||!Object.hasOwn(FILL_INTENTS,d.intent.type)))throw new Error('街区填充意图或片区数据无效。');
    if(state.tasks.some(t=>!t?.id||!Array.isArray(t.blockIds)||!Array.isArray(t.acceptedChangeIds)||!t.task||t.task.taskId!==t.id||t.task.schemaVersion!==1)||state.assets.some(a=>!a?.id||!Array.isArray(a.geometry)))throw new Error('街区任务或成果记录无效，请恢复有效的项目文件。');
    validatedStates.add(state);return state;
  }
  const state:BlockPlanningState={schemaVersion:1,intents:{},districts:[],tasks:[],assets:[]};
  // Keep the previous planning system readable, without modifying facilities or roads.
  for(const a of project.blockAssignments??[])state.intents[a.blockId]={
    type:a.landUseCategory==='industrial'?'industrial-logistics':a.landUseCategory==='public-mixed'?'mixed':a.landUseCategory==='residential'?'residential':a.landUseCategory==='commercial-office'?'commercial-office':'urban',
    note:[a.landUseType,a.note].filter(Boolean).join('；'),updatedAt:a.updatedAt,
  };
  for(const area of project.developmentAreas??[])if(area.blockIds?.length)state.districts.push({id:area.id,name:area.name,blockIds:[...area.blockIds],intent:{type:state.intents[area.blockIds[0]!]?.type??'urban',note:area.note,updatedAt:area.updatedAt}});
  validatedStates.add(state);return project.blockPlanning=state;
}
export function effectiveFillIntent(project:CityProject,id:string){const state=blockPlanning(project);return state.intents[id]??state.districts.find(d=>d.blockIds.includes(id))?.intent??{type:'urban' as const,note:'',updatedAt:''};}
export function sourceStamps(project:CityProject):NonNullable<CityProject['blockDetectionCache']>['sources'] {
  const sources:NonNullable<CityProject['blockDetectionCache']>['sources']={};
  for(const road of project.roads)if(road.controls.length) sources[road.id]={region:boundsOf(road.controls),hash:geometrySignature({controls:road.controls,preset:road.presetId,lanes:road.lanes,laneWidth:road.laneWidth,elevationModel:road.elevationModel,elevationKeys:road.elevationKeys,structureRanges:road.structureRanges,sectionSpecs:road.sectionSpecs})};
  for(const object of project.cityObjects)sources[object.id]={region:object.region,hash:geometrySignature({geometry:object.geometry,width:object.width,widthProfile:object.widthProfile,terrainElevation:object.terrainElevation,type:object.type})};
  for(const j of project.junctions)sources[j.id]={region:{minX:j.point.x-j.radius,maxX:j.point.x+j.radius,minZ:j.point.z-j.radius,maxZ:j.point.z+j.radius},hash:geometrySignature({point:j.point,roads:j.roadIds,polygon:j.polygon})};
  for(const c of project.crossings)sources[c.id]={region:{minX:c.point.x-30,maxX:c.point.x+30,minZ:c.point.z-30,maxZ:c.point.z+30},hash:geometrySignature(c)};
  for(const c of project.connections){const r=project.roads.find(r=>r.id===c.fromRoadId);if(r)sources[c.id]={region:boundsOf(r.controls),hash:geometrySignature(c)};}
  for(const s of project.roadStructures??[]){const r=sources[s.roadId];if(r)sources[s.id]={region:r.region,hash:geometrySignature({start:s.startT,end:s.endT,kind:s.kind,height:s.computedRelativeHeight,manual:s.manualRelativeHeight,entry:s.transitionStartT,exit:s.transitionEndT})};}
  sources['terrain:base']={region:project.bounds,hash:String(project.terrainBaseElevation??0)};
  return sources;
}
/** Called only on entry/refresh. Road editing never imports or invokes this module. */
export function staleBlockIds(project:CityProject, now=sourceStamps(project)):Set<string> {
  if(project.blockDetectionCache?.blockSources)return new Set((project.cityBlocks??[]).filter(b=>b.source!=='manual'&&project.blockDetectionCache!.blockSources![b.id]!==blockSourceHash(b,now)).map(b=>b.id));
  const old=project.blockDetectionCache?.sources;
  if(!old)return new Set((project.cityBlocks??[]).filter(b=>b.source==='auto').map(b=>b.id));
  const changed=[...new Set([...Object.keys(now),...Object.keys(old)])].filter(id=>now[id]?.hash!==old[id]?.hash).flatMap(id=>[old[id]?.region,now[id]?.region].filter((r):r is BlockBounds=>!!r));
  return new Set((project.cityBlocks??[]).filter(b=>b.source!=='manual'&&changed.some(r=>overlaps(b.region,expanded(r,30)))).map(b=>b.id));
}
export function blockSourceHash(block:CityBlock,sources:ReturnType<typeof sourceStamps>):string {
  return geometrySignature(Object.entries(sources).filter(([,s])=>overlaps(expanded(block.region,30),s.region)).map(([id,s])=>[id,s.hash]).sort((a,b)=>a[0]!.localeCompare(b[0]!)));
}
/** A small readonly projection, not a clone of the city or its engineering backups. */
export function detectionContext(project:CityProject, region:BlockBounds):CityProject {
  const search=expanded(region,1000);
  const roads=project.roads.filter(r=>r.controls.length&&overlaps(boundsOf(r.controls),search));
  const ids=new Set(roads.map(r=>r.id));
  return {
    ...createProject(),id:project.id,revision:project.revision,bounds:project.bounds,terrainBaseElevation:project.terrainBaseElevation,
    roads:roads.map(r=>({id:r.id,name:r.name,presetId:r.presetId,speedLimit:r.speedLimit,controls:r.controls,nameRanges:[],speedRanges:[],elevationKeys:r.elevationKeys,elevationModel:r.elevationModel,structureRanges:r.structureRanges,sectionSpecs:r.sectionSpecs})),
    crossings:project.crossings.filter(c=>ids.has(c.roadA)&&ids.has(c.roadB)), junctions:project.junctions.filter(j=>j.roadIds.some(id=>ids.has(id))), connections:project.connections.filter(c=>ids.has(c.fromRoadId)&&ids.has(c.toRoadId)),
    cityObjects:project.cityObjects.filter(o=>['river','lake','railway','terrain'].includes(o.type)&&overlaps(o.region,search)),
    roadStructures:(project.roadStructures??[]).filter(s=>ids.has(s.roadId)).map(s=>({...s,mergeHistory:undefined})),
    cityBlocks:[],blockAssignments:[],blockPlanning:undefined,blockDetectionCache:undefined, engineeringWorkspace:undefined,
    agentTasks:[],agentResults:[],engineering:[],markings:[],signals:[],streetlights:[],waterCrossings:[],cityFacilities:[],developmentAreas:[],legacySpatialBackups:[],
    interchangePlans:project.interchangePlans?.filter(p=>overlaps(boundsOf(p.region.boundary),search)),
  };
}
export function polygonsTouch(a:readonly Point[],b:readonly Point[]):boolean {
  if(!a.length||!b.length||!overlaps(boundsOf(a),boundsOf(b)))return false;
  if(a.some(p=>pointInPolygon(p,[...b]))||b.some(p=>pointInPolygon(p,[...a])))return true;
  for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)if(segmentCut(a[i]!,a[(i+1)%a.length]!,b[j]!,b[(j+1)%b.length]!)!==undefined)return true;
  return false;
}
export function facilityConstraints(project:CityProject, blocks:readonly CityBlock[], includeUnassociated=false):FacilityConstraintRef[] {
  const refs:FacilityConstraintRef[]=[];
  const add=(id:string,name:string,type:string,mode:'point'|'area',points:Point[],source:FacilityConstraintRef['source'],scaleHint:string|undefined,requirements:string)=>{
    const related=blocks.filter(b=>mode==='area'?polygonsTouch(b.boundary,points):!!points[0]&&pointInPolygon(points[0],b.boundary));
    if(!related.length&&!includeUnassociated)return;
    refs.push({facilityId:id,name,facilityType:type,geometryMode:mode,source,geometryRef:`context.objects/${id}/geometry`,blockIds:related.map(b=>b.id),
      rule:mode==='area'?'exclude-area':(/地标|雕塑|纪念碑|^landmark$/i.test(type)||source==='cityObjects'&&project.cityObjects.find(o=>o.id===id)?.type==='landmark')?'preserve-anchor':'reserve-before-fill',
      ...(mode==='point'?{position:{...points[0]!}}:{}),scaleHint,requirements});
  };
  for(const f of project.cityFacilities??[])add(f.id,f.name,f.facilityType,f.geometryMode,f.geometry.points,'cityFacilities',f.scaleHint,[f.note,f.requirements].filter(Boolean).join('\n'));
  const migrated=new Set((project.cityFacilities??[]).map(f=>f.legacySource?.objectId));
  for(const o of project.cityObjects)if(!migrated.has(o.id)&&['building','landmark','public','custom'].includes(o.type))add(o.id,o.name,o.buildingType??o.type,o.geometry.kind==='polygon'?'area':'point',o.geometry.points,'cityObjects',o.scaleHint,[o.note,o.requirements].filter(Boolean).join('\n'));
  return refs;
}
function distanceToLine(p:Point,points:readonly Point[]):number {
  let distance=Infinity;
  for(let i=1;i<points.length;i++){const a=points[i-1]!,b=points[i]!,dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/Math.max(1e-9,dx*dx+dz*dz)));distance=Math.min(distance,Math.hypot(p.x-a.x-dx*t,p.z-a.z-dz*t));}
  return distance;
}
/** Physical width of an existing linear boundary, unrelated to facility anchor reservation. */
export function intrudesCorridor(geometry:EngineeringGeometry,line:readonly Point[],halfWidths:number|readonly number[]):boolean {
  for(let i=1;i<line.length;i++){
    const a=line[i-1]!,b=line[i]!,width=Math.max(0,(typeof halfWidths==='number'?halfWidths:Math.max(halfWidths[i-1]??0,halfWidths[i]??0))-.05);
    if(geometry.points.some(p=>distanceToLine(p,[a,b])<width))return true;
    if(geometry.kind==='polygon'&&(pointInPolygon(a,geometry.points)||pointInPolygon(b,geometry.points)))return true;
    const count=geometry.kind==='polygon'?geometry.points.length:geometry.points.length-1;
    for(let k=0;k<count;k++){const c=geometry.points[k]!,d=geometry.points[(k+1)%geometry.points.length]!;if(segmentCut(a,b,c,d)!==undefined||Math.min(distanceToLine(a,[c,d]),distanceToLine(b,[c,d]))<width)return true;}
  }
  return false;
}
export function fillableSpace(project:CityProject,block:CityBlock,refs:FacilityConstraintRef[]):FillableSpace {
  const facilities=refs.filter(r=>r.geometryMode==='area'&&r.blockIds.includes(block.id));
  const areas=facilities.map(r=>r.source==='cityFacilities'?project.cityFacilities!.find(f=>f.id===r.facilityId)!.geometry.points:project.cityObjects.find(o=>o.id===r.facilityId)!.geometry.points);
  const obstacles=project.cityObjects.filter(o=>['river','lake','railway'].includes(o.type)&&overlaps(expanded(o.region,objectWidth(o)/2),block.region));
  const exclusions=project.cityObjects.filter(o=>o.geometry.kind==='polygon'&&o.constraints.some(c=>c.kind==='no-intrusion')&&overlaps(o.region,block.region));
  const roads=project.roads.filter(r=>r.controls.length&&overlaps(expanded(boundsOf(r.controls),roadWidth(r)/2),block.region));
  const clipping=expanded(block.region,100),clipBoundary=[{x:clipping.minX,y:0,z:clipping.minZ},{x:clipping.maxX,y:0,z:clipping.minZ},{x:clipping.maxX,y:0,z:clipping.maxZ},{x:clipping.minX,y:0,z:clipping.maxZ}];
  const roadLines=roads.flatMap(r=>clipPolyline(planarRoadSample(r).points,clipBoundary).map(points=>({points,width:roadWidth(r)/2})));
  const obstacleLines=obstacles.map(o=>({object:o,points:o.geometry.kind==='polygon'?o.geometry.points:objectPolyline(o),width:objectWidth(o)/2}));
  const resolution=48, r=block.region;let inside=0,occupied=0,available=0;
  for(let x=0;x<resolution;x++)for(let z=0;z<resolution;z++){
    const p={x:r.minX+(x+.5)/resolution*(r.maxX-r.minX),y:0,z:r.minZ+(z+.5)/resolution*(r.maxZ-r.minZ)};
    if(!pointInPolygon(p,block.boundary))continue;inside++;
    if(areas.some(a=>pointInPolygon(p,a))){occupied++;continue;}
    if(exclusions.some(o=>pointInPolygon(p,o.geometry.points)))continue;
    if(obstacleLines.some(o=>o.object.geometry.kind==='polygon'?pointInPolygon(p,o.points):distanceToLine(p,o.points)<=o.width))continue;
    if(roadLines.some(l=>distanceToLine(p,l.points)<=l.width))continue;
    available++;
  }
  return {blockId:block.id,boundaryRef:`blocks/${block.id}/boundary`,excludedFacilityIds:facilities.map(r=>r.facilityId),excludedObjectIds:[...new Set([...obstacles,...exclusions].map(o=>o.id))],roadSetbacks:roads.map(r=>({roadId:r.id,halfWidth:roadWidth(r)/2})),areaFacilitySqm:Math.round(block.areaSqm*occupied/Math.max(1,inside)),estimatedAreaSqm:Math.round(block.areaSqm*available/Math.max(1,inside)),sampleResolution:resolution,expression:'block-minus-road-corridors-minus-area-facilities-minus-exclusions'};
}
export function facilityPlanningConflicts(project:CityProject,refs:FacilityConstraintRef[]):string[] {
  const geometry=(r:FacilityConstraintRef)=>r.source==='cityFacilities'?project.cityFacilities!.find(f=>f.id===r.facilityId)!.geometry.points:project.cityObjects.find(o=>o.id===r.facilityId)!.geometry.points;
  const issues:string[]=[];
  for(let i=0;i<refs.length;i++)for(let k=i+1;k<refs.length;k++){
    const a=refs[i]!,b=refs[k]!;
    if(!a.blockIds.some(id=>b.blockIds.includes(id)))continue;
    const pa=geometry(a),pb=geometry(b);
    if(a.geometryMode==='area'&&b.geometryMode==='area'&&polygonsTouch(pa,pb))issues.push(`设施区域可能重叠：${a.name} / ${b.name}。保留双方边界，交 Agent 协调或用户判断。`);
    else if(a.geometryMode==='point'&&b.geometryMode==='area'&&pa[0]&&pointInPolygon(pa[0],pb)||b.geometryMode==='point'&&a.geometryMode==='area'&&pb[0]&&pointInPolygon(pb[0],pa))issues.push(`设施锚点位于另一设施区域内：${a.name} / ${b.name}。不移动点位，需协调用途。`);
  }
  return issues;
}
export function manualBlock(points:Point[],id=planId('block:manual')):CityBlock {
  if(points.length<3||polygonAreaSqm(points)<20)throw new Error('请圈定至少三个点和有效面积。');
  for(let i=0;i<points.length;i++)for(let j=i+2;j<points.length;j++){if(i===0&&j===points.length-1)continue;if(segmentCut(points[i]!,points[(i+1)%points.length]!,points[j]!,points[(j+1)%points.length]!)!==undefined)throw new Error('边界自相交，请调整圈选。');}
  return {id,name:'手动补充区域',signature:geometrySignature(points),boundary:points.map(p=>({...p})),centroid:polygonCentroid(points),region:boundsOf(points),areaSqm:polygonAreaSqm(points),boundarySources:{roadIds:[],riverIds:[],lakeIds:[],railwayIds:[]},confidence:'needs_confirmation',confidenceReasons:['人工圈定；开放边界及道路退让交由 Agent 核实。'],source:'manual',userEdited:true};
}
export function blockNeighbors(blocks:readonly CityBlock[]):Map<string,string[]> {
  const map=new Map<string,string[]>(),cells=new Map<string,CityBlock[]>(),shared=new Map<string,number>();
  for(const b of blocks){map.set(b.id,[]);for(const p of b.boundary){const k=`${Math.round(p.x/5)}:${Math.round(p.z/5)}`;const list=cells.get(k)??[];if(!list.includes(b))list.push(b);cells.set(k,list);}}
  for(const list of cells.values())for(let i=0;i<list.length;i++)for(let k=i+1;k<list.length;k++){
    const a=list[i]!,b=list[k]!,key=a.id<b.id?`${a.id}|${b.id}`:`${b.id}|${a.id}`;shared.set(key,(shared.get(key)??0)+1);
    // Two distinct boundary locations distinguish an edge from a corner touch.
    if(shared.get(key)===2){map.get(a.id)!.push(b.id);map.get(b.id)!.push(a.id);}
  }
  return map;
}
export function createDistrict(project:CityProject,ids:string[],name:string):FillDistrict {
  const blocks=(project.cityBlocks??[]).filter(b=>ids.includes(b.id));if(!blocks.length)throw new Error('请先选择街区。');
  const adj=blockNeighbors(blocks),seen=new Set([blocks[0]!.id]),queue=[blocks[0]!.id];
  for(let i=0;i<queue.length;i++)for(const n of adj.get(queue[i]!)??[])if(!seen.has(n)){seen.add(n);queue.push(n);}
  if(seen.size!==blocks.length)throw new Error('请选择相邻街区组成片区；不相邻的区域可以分别导出。');
  const state=blockPlanning(project), selected=new Set(ids);
  state.districts=state.districts.map(d=>({...d,blockIds:d.blockIds.filter(id=>!selected.has(id))})).filter(d=>d.blockIds.length);
  const district:FillDistrict={id:planId('district'),name:name.trim()||'新填充片区',blockIds:blocks.map(b=>b.id),intent:state.intents[blocks[0]!.id]??{type:'urban',note:'',updatedAt:new Date().toISOString()}};
  state.districts.push(district);return district;
}
