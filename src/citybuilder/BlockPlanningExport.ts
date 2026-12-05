import { buildTaskPackage, createTaskBinding, exactPoints, hashValue, resolveSnapshot, sealPackage, validateResult, geometryIntersects, pointInside, inspectTask } from '../cityengineering/Protocol';
import type { DesignConstraint, EngineeringBinding, EngineeringObject, EngineeringPackage, EngineeringResult, EngineeringSnapshot } from '../cityengineering/types';
import { boundsOf, clipPolyline, planId } from './PlanningGeometry';
import { objectPolyline, objectWidth } from './CityObjects';
import { nearestT, planarRoadSample } from './geometry';
import { roadWidthAt } from './RoadSpecifications';
import { roadWidth } from './presets';
import { BLOCK_CIRCULATION_INTENT, blockNeighbors, blockPlanning, effectiveFillIntent, expanded, facilityConstraints, fillableSpace, FILL_INTENTS, intrudesCorridor, overlaps } from './BlockPlanning';
import type { BlockFillTask, FacilityConstraintRef } from './BlockPlanningTypes';
import type { CityBlock, CityProject } from './types';

const j=(v:unknown)=>JSON.stringify(v,null,2);
function contextObject(id:string,label:string,geometry:EngineeringObject['geometry'],native:Record<string,unknown>,kind:EngineeringObject['kind']='object'):EngineeringObject {
  return {id,label,kind,geometry,relations:[],nativeFormat:'citybuilder.v1',native,locked:true};
}
/** Local context hashes bind exact participating geometry; no full-city snapshot/hash allocation. */
export async function blockTaskContext(project:CityProject,ids:string[],taskId?:string):Promise<{snapshot:EngineeringSnapshot;blocks:CityBlock[];facilities:FacilityConstraintRef[];sourceHash:string}> {
  const selected=new Set(ids),blocks=(project.cityBlocks??[]).filter(b=>selected.has(b.id));
  if(blocks.length!==selected.size||!blocks.length)throw new Error('任务街区已缺失，请重新选择或恢复街区。');
  const region=expanded(boundsOf(blocks.flatMap(b=>b.boundary)),180);
  const neighbors=(project.cityBlocks??[]).filter(b=>!selected.has(b.id)&&overlaps(b.region,region));
  // Include adjacent facilities as complete objects so a cross-block facility is planned once.
  const facilities=facilityConstraints(project,[...blocks,...neighbors]);
  const objects:EngineeringObject[]=[];
  for(const road of project.roads) {
    if(!road.controls.length||!overlaps(boundsOf(road.controls),region))continue;
    const sample=planarRoadSample(road),boundary=[{x:region.minX,y:0,z:region.minZ},{x:region.maxX,y:0,z:region.minZ},{x:region.maxX,y:0,z:region.maxZ},{x:region.minX,y:0,z:region.maxZ}];
    const parts=clipPolyline(sample.points,boundary);
    if(!parts.length)continue;
    objects.push(contextObject(road.id,road.name,parts.map(points=>({kind:'centerline',points:exactPoints(points)})),{
      id:road.id,name:road.name,presetId:road.presetId,speedLimit:road.speedLimit,width:roadWidth(road),travelDirection:road.travelDirection,
      role:road.role,environmentStyle:road.environmentStyle,intent:road.intent,planningIntent:road.planningIntent,
      elevationModel:road.elevationModel,elevationKeys:road.elevationKeys,structureRanges:road.structureRanges,sectionSpecs:road.sectionSpecs,
      geometryScope:'local-centerline-excerpt',sourceRoadId:road.id,publicRoad:true,
      localHalfWidths:parts.map(points=>points.map(p=>roadWidthAt(road,nearestT(road,p).t,sample.length)/2)),
    },'road'));
  }
  for(const f of facilities) {
    const original=f.source==='cityFacilities'?project.cityFacilities!.find(o=>o.id===f.facilityId)!:project.cityObjects.find(o=>o.id===f.facilityId)!;
    objects.push(contextObject(f.facilityId,f.name,[{kind:f.geometryMode==='point'?'point':'polygon',points:exactPoints(original.geometry.points)}],{...original}));
  }
  for(const object of project.cityObjects)if(!objects.some(o=>o.id===object.id)&&overlaps(expanded(object.region,objectWidth(object)/2),region)&&(['river','lake','railway','terrain'].includes(object.type)||object.constraints.some(c=>c.kind==='no-intrusion'))) {
    objects.push(contextObject(object.id,object.name,[{kind:object.geometry.kind,points:exactPoints(object.geometry.kind==='polyline'?objectPolyline(object):object.geometry.points)}],{...object}));
  }
  for(const b of [...blocks,...neighbors])objects.push(contextObject(b.id,b.name,[{kind:'polygon',points:exactPoints(b.boundary)}],{...b,planningOnly:true},'annotation'));
  const publicIds=new Set(objects.filter(o=>o.kind==='road').map(o=>o.id));
  for(const junction of project.junctions)if(junction.roadIds.some(id=>publicIds.has(id))&&overlaps({minX:junction.point.x-junction.radius,maxX:junction.point.x+junction.radius,minZ:junction.point.z-junction.radius,maxZ:junction.point.z+junction.radius},region)) {
    objects.push(contextObject(junction.id,junction.id,[{kind:'point',points:exactPoints([junction.point])}],{id:junction.id,roadIds:junction.roadIds,point:junction.point,polygon:junction.polygon},'junction'));
  }
  // Accepted neighboring reservations/assets are read-only, preventing duplicate facility construction.
  for(const asset of blockPlanning(project).assets)if(asset.sourceTaskId!==taskId&&asset.geometry.some(g=>g.points.length&&overlaps(boundsOf(g.points),region)))objects.push({...asset,locked:true});
  const state=blockPlanning(project),districts=state.districts.filter(d=>d.blockIds.some(id=>selected.has(id)));
  const payload={objects,intents:Object.fromEntries(ids.map(id=>[id,effectiveFillIntent(project,id)])),districts,designPrinciples:project.designPrinciples};
  const sourceHash=await hashValue(payload);
  const snapshot=await resolveSnapshot('builder',{mapId:project.id,mapVersion:String(project.revision),baseMapVersion:String(project.revision),baseMapHash:sourceHash,projectId:project.id},objects,
    {blockPlanningVersion:1,contextScope:'district-with-neighbors',sourceMapRevision:project.revision,designPrinciples:project.designPrinciples,blockCirculationIntent:BLOCK_CIRCULATION_INTENT},['公共道路与所有现有设施只读。设施占地优先，普通建筑后填充。精确几何见本地 context，不能从 SVG 反推。']);
  return {snapshot,blocks,facilities,sourceHash};
}
export async function createBlockFillPackage(project:CityProject,ids:string[],districtId?:string):Promise<{pkg:EngineeringPackage;task:BlockFillTask;binding:EngineeringBinding}> {
  const state=blockPlanning(project),id=planId('block-task'),createdAt=new Date().toISOString();
  const {snapshot,blocks,facilities,sourceHash}=await blockTaskContext(project,ids);
  const bounds=boundsOf(blocks.flatMap(b=>b.boundary));
  const boundary=[{x:bounds.minX,y:0,z:bounds.minZ},{x:bounds.maxX,y:0,z:bounds.minZ},{x:bounds.maxX,y:0,z:bounds.maxZ},{x:bounds.minX,y:0,z:bounds.maxZ}];
  const district=state.districts.find(d=>d.id===districtId),neighbors=blockNeighbors(project.cityBlocks??[]);
  const spaces=blocks.map(b=>fillableSpace(project,b,facilities));
  const constraints:DesignConstraint[]=snapshot.objects.map(o=>({id:`preserve:${o.id}`,kind:'no-modify',objectIds:[o.id],note:'用户已规划的公共道路、设施及上下文不可修改。'}));
  for(const f of facilities)constraints.push({id:`facility:${f.facilityId}`,kind:f.geometryMode==='area'?'no-intrusion':'must-preserve',objectIds:[f.facilityId],
    ...(f.geometryMode==='area'?{boundary:snapshot.objects.find(o=>o.id===f.facilityId)!.geometry[0]!.points}:{}),note:f.geometryMode==='area'?'完整设施区域排除普通填充；设施保持一个 ID，不拆成多个施工任务。':'位置不可移动；先由 Agent 按设施类型协调合理占地，再填充其余空间；不使用统一半径。',data:{...f}});
  for(const object of snapshot.objects)if(['river','lake','railway'].includes(String(object.native.type))&&object.geometry[0]?.kind==='polygon')constraints.push({id:`exclude:${object.id}`,kind:'no-intrusion',objectIds:[object.id],boundary:object.geometry[0].points,note:'不可建设空间。'});
  constraints.push({id:'public-network-readonly',kind:'note',objectIds:[],note:'禁止新增城市公共道路、Junction 或信号拓扑；内部交通只允许独立 block-circulation 运行时对象。'});
  const binding=await createTaskBinding({taskId:id,taskType:'block-district-fill',sourceTool:'builder',createdAt,taskName:district?.name??`${blocks.length} 个街区填充`,description:district?.intent.note??'先处理已有设施，再自主填充剩余城市空间。',
    scope:{boundary,region:bounds,targetObjectIds:ids,relatedObjectIds:snapshot.objects.filter(o=>!ids.includes(o.id)).map(o=>o.id),ports:[]},
    operations:[{id:'reserve-facilities',kind:'generate',targetIds:facilities.filter(f=>f.rule==='reserve-before-fill').map(f=>f.facilityId),scope:{boundary},expectedResult:'在普通建筑之前统一处理点状设施占地；可跨多个选中 Block，保持设施 ID 和锚点不变。',objectKinds:['object'],parameters:{phase:'facility-reservation',blockIds:ids}},
      ...blocks.map(b=>({id:`fill:${b.id}`,kind:'generate' as const,targetIds:[b.id],scope:{boundary:exactPoints(b.boundary)},expectedResult:'设施完整保留与占地预留；普通建筑、庭院、停车及必要的独立内部交通。',objectKinds:['object' as const],parameters:{blockId:b.id,intent:district?.intent??effectiveFillIntent(project,b.id),fillableSpace:spaces.find(s=>s.blockId===b.id),facilityIds:facilities.filter(f=>f.blockIds.includes(b.id)).map(f=>f.facilityId),blockCirculationIntent:BLOCK_CIRCULATION_INTENT}}))],
    constraints,references:[{id:'source-project',kind:'map',source:{tool:'builder',path:`${project.id}.citybuilder.json`,description:'当前城市项目的局部只读精确几何；未导出全城道路。'}}],permissions:{objectIds:[],operations:['generate','add'],allowNew:true}},snapshot);
  const first=await buildTaskPackage(binding,{
    'blocks.json':j(blocks.map(b=>({...b,neighborIds:neighbors.get(b.id)??[],status:state.tasks.some(t=>t.blockIds.includes(b.id))?'exported':'draft',districtId:district?.id}))),
    'districts.json':j(district?[district]:[]),'facility-constraints.json':j(facilities),'fillable-spaces.json':j(spaces),'block-circulation-intent.json':j(BLOCK_CIRCULATION_INTENT),
  });
  const instructions=`${first.files['instructions.md']}\n## 街区施工顺序与权限\n1. 核验底图、Block 与设施 ID；区域外及公共道路始终只读。\n2. 统一读取 facility-constraints.json。区域设施使用原始完整多边形排除；点状设施固定点位，不设置统一排除半径。大型设施先协调 Facility Reservation，允许跨街区，保持单一设施 ID。普通地标仅作锚点，不自动扩大成大型设施。\n3. 同一设施只能统一处理一次，已存在的设施与 accepted 预留不得重复建设。冲突不得移动点位，报告人工判断。\n4. 根据 fillable-spaces.json 的减法表达式，精确扣除道路实际宽度、区域设施、水域、铁路及其他禁止侵入空间；面积数值仅为估算，不是可直接施工的边界。\n5. 按各 Block/District 意图自主安排普通建筑。禁止重建城市支路网；仅确需时生成 block-circulation。不得增加公共路口或改变公共道路几何。必要的可驾驶出入口以 roadId、精确 position、direction 单列 native.accessPorts，交 Agent 最终实现。\n6. 返回统一成果协议；本模式只接受 kind=object、action=add。native.blockId 指明街区；native.fillKind 只能是 building、courtyard、parking、green-space、facility-reservation 或 block-circulation。设施预留另写 native.facilityId；区域设施不重建，点状设施范围需包含原锚点。跨街区预留先提交统一占地后再提交建筑，并用 dependencies 关联，禁止多个任务重复施工。\n7. 本模式审查只保存规划成果，不写正式地图，不创建 RoadPath/Junction。\n\n## 当前填充方向\n${blocks.map(b=>`- ${b.name}：${FILL_INTENTS[(district?.intent??effectiveFillIntent(project,b.id)).type]}；${(district?.intent??effectiveFillIntent(project,b.id)).note}`).join('\n')}\n`;
  const pkg=await sealPackage('task',binding.task,{...first.files,'instructions.md':instructions});
  return {pkg,binding,task:{id,blockIds:ids,districtId,status:'exported',createdAt,sourceHash,task:binding.task,acceptedChangeIds:[]}};
}
export async function inspectBlockFillResult(project:CityProject,record:BlockFillTask,result:EngineeringResult):Promise<{binding:EngineeringBinding;snapshot:EngineeringSnapshot;errors:string[]}> {
  const current=await blockTaskContext(project,record.blockIds,record.id);
  const binding:EngineeringBinding={task:record.task,context:current.snapshot,appliedChangeIds:record.acceptedChangeIds};
  if(current.sourceHash!==record.sourceHash)return {binding,snapshot:current.snapshot,errors:['道路、设施或填充意图已改变：保留原任务和用户意图，请重新导出当前任务，不能静默应用旧成果。']};
  // A metadata-only save/revision does not invalidate unchanged local source geometry.
  current.snapshot.base={...record.task.base};
  const report=await validateResult(binding,current.snapshot,result);
  const errors=[...report.errors,...report.conflicts.map(c=>c.message)];
  const blocks=current.blocks,facilities=current.facilities;
  const reserved=new Set(project.blockPlanning?.assets.filter(a=>a.native.fillKind==='facility-reservation').map(a=>String(a.native.facilityId))??[]);
  for(const change of result.changes) {
    if(record.acceptedChangeIds.includes(change.id))continue;
    const after=change.after,n=after?.native,block=blocks.find(b=>b.id===n?.blockId);
    if(change.action!=='add'||change.kind!=='object'||!after||!block||!['building','courtyard','parking','green-space','facility-reservation','block-circulation'].includes(String(n?.fillKind))){errors.push(`街区结果类型或目标无效：${change.id}`);continue;}
    if(project.blockPlanning?.assets.some(a=>a.id===after.id)&&!record.acceptedChangeIds.includes(change.id))errors.push(`对象 ID 已存在：${after.id}`);
    if(n!.publicRoad===true||n!.junctions||n!.roadPaths)errors.push(`结果试图创建公共交通拓扑：${change.id}`);
    const allowedBlocks=n!.fillKind==='facility-reservation'?blocks:[block];
    if(!after.geometry.every(g=>g.points.every(p=>allowedBlocks.some(b=>pointInside(p,b.boundary)))))errors.push(`超出所属街区：${change.id}`);
    if(n!.fillKind==='facility-reservation') {
      const f=facilities.find(f=>f.facilityId===n!.facilityId);
      if(!f||f.geometryMode!=='point'||f.rule==='preserve-anchor')errors.push(`预留必须引用需要占地的点状设施：${change.id}`);
      else if(reserved.has(f.facilityId))errors.push(`设施已由其他任务预留，不能重复施工：${f.name}`);
      else if(!after.geometry.some(g=>g.kind==='polygon'&&f.position&&pointInside(f.position,g.points)))errors.push(`预留未包含原设施锚点：${f.name}`);
      if(change.operationId!=='reserve-facilities')errors.push(`设施预留应使用统一预留操作：${change.id}`);
    }else{
      for(const object of current.snapshot.objects)if(object.kind==='road'||['river','railway'].includes(String(object.native.type))) {
        const widths=object.native.localHalfWidths as number[][]|undefined;
        if(after.geometry.some(g=>object.geometry.some((line,i)=>intrudesCorridor(g,line.points,widths?.[i]??Number(object.native.width??12)/2))))errors.push(`填充侵入公共道路或水系/铁路走廊：${change.id} / ${object.label}`);
      }
      if(change.operationId!==`fill:${block.id}`)errors.push(`普通填充操作与街区不一致：${change.id}`);
      for(const f of facilities.filter(f=>f.rule==='reserve-before-fill'&&f.blockIds.includes(block.id))) {
        const reservation=result.changes.find(c=>c.after?.native.fillKind==='facility-reservation'&&c.after.native.facilityId===f.facilityId);
        if(!reserved.has(f.facilityId)&&!reservation)errors.push(`请先为点状设施统一预留占地：${f.name}`);
        if(reservation&&!record.acceptedChangeIds.includes(reservation.id)&&!change.dependencies.includes(reservation.id))errors.push(`普通填充必须依赖设施预留：${change.id} → ${reservation.id}`);
      }
    }
  }
  // Accepted reservations are also kept as read-only context. New ordinary objects must avoid them.
  const reservations=[...(project.blockPlanning?.assets??[]),...result.changes.map(c=>c.after).filter((a):a is EngineeringObject=>!!a)].filter(a=>a.native.fillKind==='facility-reservation');
  for(const c of result.changes)if(c.after&&c.after.native.fillKind!=='facility-reservation')for(const r of reservations)if(c.after.geometry.some(g=>r.geometry.some(area=>area.kind==='polygon'&&geometryIntersects(g,area.points))))errors.push(`普通填充侵入设施预留：${c.id} / ${r.id}`);
  return {binding,snapshot:current.snapshot,errors:[...new Set(errors)]};
}
export async function checkBlockTaskVersion(project:CityProject,record:BlockFillTask):Promise<boolean>{
  const context=await blockTaskContext(project,record.blockIds,record.id);
  if(context.sourceHash!==record.sourceHash)return false;
  context.snapshot.base={...record.task.base};
  return (await inspectTask({task:record.task,context:context.snapshot,appliedChangeIds:record.acceptedChangeIds},context.snapshot)).passed;
}
