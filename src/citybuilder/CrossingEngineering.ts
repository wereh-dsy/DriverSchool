import { clearEngineeringExclusions } from './EngineeringRangeOverrides';
import { rebuildEngineering } from './JunctionBuilder';
import { removeBuilderTask } from './AgentTaskManagement';
import { objectBounds, rebuildWaterCrossings } from './CityObjects';
import { bindBuilderTask } from './EngineeringProtocolAdapter';
import { createConnectionPort, createEngineeringTask, projectDesignDigest } from './EngineeringTasks';
import { heightAt, planarRoadSample, pointOnRoadAt } from './geometry';
import { planningTransaction } from './RoadEditing';
import { boundsOf, planId, rectangleRegion } from './PlanningGeometry';
import { roadRangePoints } from './RoadSections';
import type { CityProject, EngineeringWork } from './types';

export interface EngineeringMergeSuggestion {
  workIds: string[];
  start: number;
  end: number;
  gap: number;
  form: 'bridge' | 'tunnel' | 'mixed';
}

/** Only inspect one road. Nearby structures remain separate until the user confirms a continuous Builder range. */
export function engineeringMergeSuggestions(project: CityProject, roadId: string): EngineeringMergeSuggestion[] {
  const road = project.roads.find(r => r.id === roadId); if (!road) return [];
  const length = planarRoadSample(road).length;
  const works = project.engineering.filter(w => w.roadId === roadId && ['bridge', 'overpass', 'tunnel'].includes(w.kind))
    .sort((a,b) => a.startT-b.startT || a.endT-b.endT);
  const groups: EngineeringMergeSuggestion[] = [];
  for (const work of works) {
    const form = work.kind === 'tunnel' ? 'tunnel' : 'bridge', last = groups.at(-1);
    if (last && (work.startT-last.end)*length <= 30) {
      last.gap = Math.max(last.gap, Math.max(0,(work.startT-last.end)*length));
      last.workIds.push(work.id); last.end = Math.max(last.end,work.endT);
      if (last.form !== form) last.form = 'mixed';
    } else groups.push({ workIds:[work.id],start:work.startT,end:work.endT,gap:0,form });
  }
  return groups.filter(group => group.workIds.length > 1);
}

/** Builder owns the continuous structure extent; actual bridge/tunnel construction stays an Agent task. */
export function mergeEngineeringRanges(project:CityProject,roadId:string,firstWorkId:string,form?:'bridge'|'tunnel'):string {
 let mergedId='';
 planningTransaction(project,p=>{
  const road=p.roads.find(r=>r.id===roadId),suggestion=engineeringMergeSuggestions(p,roadId).find(s=>s.workIds[0]===firstWorkId);
  if(!road||road.locked||!suggestion)throw new Error('道路或桥隧范围已变化，请重新选择合并范围。');
  const works=p.engineering.filter(w=>suggestion.workIds.includes(w.id));
  if(works.some(w=>w.locked))throw new Error('合并范围包含锁定工程，请先解除锁定。');
  const kind=form??(suggestion.form==='mixed'?undefined:suggestion.form);
  if(!kind)throw new Error('请明确选择整段作为桥梁还是隧道。');
  const start=Math.min(...works.map(w=>w.startT)),end=Math.max(...works.map(w=>w.endT));
  const obstacleIds=[...new Set(works.flatMap(w=>[...(w.obstacleIds??[]),...(w.obstacleId?[w.obstacleId]:[])]))];
  const crossingIds=[...new Set(works.flatMap(w=>[...(w.crossingIds??[]),...(w.crossingId?[w.crossingId]:[])]))];
  const taskIds=[...new Set([...works.flatMap(w=>w.taskId?[w.taskId]:[]),...p.agentTasks.filter(t=>t.engineeringMergeIntent?.workIds.some(id=>suggestion.workIds.includes(id))).map(t=>t.id)])];
  for(const taskId of taskIds)removeBuilderTask(p,taskId);
  mergedId=works[0]!.id;
  const merged={...structuredClone(works[0]!),id:mergedId,roadId,kind,startT:start,endT:end,source:'manual' as const,locked:false,agentTask:false,taskId:undefined,
   clearance:Math.max(...works.map(w=>w.clearance)),obstacleId:obstacleIds[0],obstacleIds,crossingId:crossingIds[0]??'',crossingIds,
   mergedFromIds:[...new Set(works.flatMap(w=>w.mergedFromIds??[w.id]))],
   mergedParts:works.flatMap(w=>w.mergedParts??[w]).map(w=>({...structuredClone(w),taskId:undefined,agentTask:false})),
   mergedStructureRanges:structuredClone((road.structureRanges??[]).filter(r=>r.end>start&&r.start<end).map(r=>({...r,start:Math.max(start,r.start),end:Math.min(end,r.end)})))};
  p.engineering=p.engineering.filter(w=>!suggestion.workIds.includes(w.id));p.engineering.push(merged);
  clearEngineeringExclusions(p,roadId,start,end);
  road.structureRanges=(road.structureRanges??[]).flatMap(range=>range.end<=start||range.start>=end?[range]:[
   {...range,end:Math.min(range.end,start)},{...range,id:planId('structure'),start:Math.max(range.start,end)}].filter(range=>range.end-range.start>1e-7));
  road.structureRanges.push({id:planId('structure'),start,end,structure:kind==='bridge'?'elevated':'tunnel',relativeHeight:kind==='bridge'?Math.max(8,road.elevationModel?.referenceHeight??8):Math.min(-7,road.elevationModel?.referenceHeight??-7)});
  rebuildWaterCrossings(p);
 });
 return mergedId;
}
function trimStructureRange(project:CityProject,work:EngineeringWork):void {
 const road=project.roads.find(r=>r.id===work.roadId);if(!road)return;
 road.structureRanges=(road.structureRanges??[]).flatMap(r=>r.end<=work.startT||r.start>=work.endT?[r]:[
  {...r,end:Math.min(r.end,work.startT)},{...r,id:planId('structure'),start:Math.max(r.start,work.endT)}].filter(r=>r.end-r.start>1e-7));
}
export function deleteEngineeringRange(project:CityProject,workId:string):void {
 planningTransaction(project,p=>{
  const work=p.engineering.find(w=>w.id===workId);if(!work)throw new Error('桥隧区段已不存在。');
  if(work.taskId)removeBuilderTask(p,work.taskId);
  const obstacleIds=[...new Set([...(work.obstacleIds??[]),...(work.obstacleId?[work.obstacleId]:[])])];
  const crossingIds=[...new Set([...(work.crossingIds??[]),...(work.crossingId&&!work.crossingId.startsWith('water:')?[work.crossingId]:[])])];
  p.engineeringExclusions??=[];p.engineeringExclusions.push({id:planId('engineering-exclusion'),roadId:work.roadId,start:work.startT,end:work.endT,obstacleIds,crossingIds});
  p.engineering=p.engineering.filter(w=>w.id!==workId);trimStructureRange(p,work);
 });
}
export function resizeEngineeringRange(project:CityProject,workId:string,start:number,end:number):void {
 planningTransaction(project,p=>{
  const work=p.engineering.find(w=>w.id===workId);if(!work||!Number.isFinite(start+end)||start<0||end>1||end-start<.001)throw new Error('桥隧起终点无效。');
  if(work.taskId)removeBuilderTask(p,work.taskId);
  p.engineeringExclusions??=[];p.engineeringExclusions.push({id:planId('engineering-exclusion'),roadId:work.roadId,start:work.startT,end:work.endT,obstacleIds:work.obstacleIds??(work.obstacleId?[work.obstacleId]:[]),crossingIds:work.crossingIds??(work.crossingId&&!work.crossingId.startsWith('water:')?[work.crossingId]:[])});
  clearEngineeringExclusions(p,work.roadId,start,end);trimStructureRange(p,work);
  work.startT=start;work.endT=end;work.source='manual';work.mergedParts=undefined;work.mergedStructureRanges=undefined;work.taskId=undefined;work.agentTask=false;
  const road=p.roads.find(r=>r.id===work.roadId);if(road)road.structureRanges!.push({id:planId('structure'),start,end,structure:work.kind==='tunnel'?'tunnel':'elevated',relativeHeight:work.kind==='tunnel'?-7:8});
 });
}
export function splitEngineeringRange(project:CityProject,workId:string,t?:number):string[] {
 let ids:string[]=[];
 planningTransaction(project,p=>{
  const work=p.engineering.find(w=>w.id===workId);if(!work)throw new Error('桥隧区段已不存在。');
  const cut=t??(work.startT+work.endT)/2;
  if(!Number.isFinite(cut)||cut<=work.startT+1e-5||cut>=work.endT-1e-5)throw new Error('请在本段桥隧内部选择拆分位置。');
  if(work.taskId)removeBuilderTask(p,work.taskId);
  const slices=[[work.startT,cut],[cut,work.endT]].map(([start,end],i)=>({...structuredClone(work),id:i?planId('work'):work.id,startT:start!,endT:end!,source:'manual' as const,taskId:undefined,agentTask:false,
   mergedParts:work.mergedParts?.flatMap(part=>{const a=Math.max(part.startT,start!),b=Math.min(part.endT,end!);return b-a>1e-7?[{...structuredClone(part),id:planId('work-part'),startT:a,endT:b,taskId:undefined,agentTask:false}]:[];})}));
  p.engineering=p.engineering.filter(w=>w.id!==workId);p.engineering.push(...slices);ids=slices.map(w=>w.id);
  const road=p.roads.find(r=>r.id===work.roadId);if(road)road.structureRanges=(road.structureRanges??[]).flatMap(r=>r.start<cut&&r.end>cut?[{...r,end:cut},{...r,id:planId('structure'),start:cut}]:[r]);
 });return ids;
}
export function restoreMergedEngineeringParts(project:CityProject,workId:string):void {
 planningTransaction(project,p=>{
  const work=p.engineering.find(w=>w.id===workId);if(!work?.mergedParts?.length)throw new Error('这段工程没有可恢复的合并前区段。');
  if(work.taskId)removeBuilderTask(p,work.taskId);
  p.engineering=p.engineering.filter(w=>w.id!==workId);
  for(const part of work.mergedParts){const restored={...structuredClone(part),taskId:undefined,agentTask:false,source:'manual' as const};if(p.engineering.some(w=>w.id===restored.id))restored.id=planId('work');p.engineering.push(restored);}
  trimStructureRange(p,work);const road=p.roads.find(r=>r.id===work.roadId);if(road)road.structureRanges!.push(...structuredClone(work.mergedStructureRanges??[]).map(r=>({...r,id:planId('structure')})));
 });
}
export function restoreAutomaticEngineering(project:CityProject,roadId:string):void {
 planningTransaction(project,p=>{p.engineeringExclusions=(p.engineeringExclusions??[]).filter(e=>e.roadId!==roadId);rebuildEngineering(p,new Set([roadId]));rebuildWaterCrossings(p);});
}

/** Compatibility entry point: merging no longer creates an Agent commission. */
export async function requestEngineeringMerge(project:CityProject,roadId:string,firstWorkId:string):Promise<string>{return mergeEngineeringRanges(project,roadId,firstWorkId);}

/** Stores design intent and exact ports only. Bridge/tunnel design remains the Agent's job. */
export async function createCrossingEngineering(project: CityProject, options: { roadId: string; obstacleId: string; form: 'bridge' | 'tunnel'; start: number; end: number; clearance: number; note: string }): Promise<string> {
  const candidate = structuredClone(project); let taskId='';
  planningTransaction(candidate,p=>{
    const road=p.roads.find(r=>r.id===options.roadId),obstacle=p.cityObjects.find(o=>o.id===options.obstacleId);
    if(!road||road.locked||!obstacle||!['river','lake','railway'].includes(obstacle.type))throw new Error('请选择未锁定道路和要跨越的河流、湖泊或铁路。');
    if(!['bridge','tunnel'].includes(options.form)||!Number.isFinite(options.start+options.end+options.clearance)||options.start<0||options.end>1||options.end-options.start<.001||options.clearance<=0)throw new Error('桥隧起终点、净空或覆土提示无效。');
    const points=roadRangePoints(road,options.start,options.end),bounds=boundsOf(points),margin=Math.max(35,options.clearance*4),region=rectangleRegion({x:bounds.minX-margin,y:0,z:bounds.minZ-margin},{x:bounds.maxX+margin,y:0,z:bounds.maxZ+margin});
    const obstacleBounds=objectBounds(obstacle);
    if(obstacleBounds.maxX<bounds.minX-margin||obstacleBounds.minX>bounds.maxX+margin||obstacleBounds.maxZ<bounds.minZ-margin||obstacleBounds.minZ>bounds.maxZ+margin)throw new Error('工程范围没有覆盖所选河流或铁路，请调整起终点。');
    if(p.engineering.some(w=>w.locked&&w.roadId===road.id&&w.startT<options.end&&w.endT>options.start))throw new Error('范围内已有锁定的桥隧工程，请先解除锁定或调整工程范围。');
    const start=pointOnRoadAt(road,options.start),end=pointOnRoadAt(road,options.end);start.y+=heightAt(p,road,options.start);end.y+=heightAt(p,road,options.end);
    const previous=p.engineering.find(w=>w.roadId===road.id&&w.obstacleId===obstacle.id&&w.source==='manual'&&w.agentTask),workId=previous?.id??planId('crossing-work');
    if(previous?.taskId){const previousTask=p.agentTasks.find(t=>t.id===previous.taskId),ports=new Set(previousTask?.scope?.ports.map(port=>port.id));p.connectionPorts=p.connectionPorts?.filter(port=>!ports.has(port.id));}
    p.engineering=p.engineering.filter(w=>w.id!==workId&&!(w.roadId===road.id&&w.source==='auto'&&!w.locked&&w.crossingId.startsWith('water:')&&w.startT<options.end&&w.endT>options.start));
    p.engineering.push({id:workId,roadId:road.id,crossingId:'',obstacleId:obstacle.id,kind:options.form,startT:options.start,endT:options.end,clearance:options.clearance,source:'manual',locked:false,agentTask:true});
    rebuildWaterCrossings(p);
    const ports=[options.start,options.end].map(t=>createConnectionPort(p,road.id,t,region.id,false));
    const span=((options.end-options.start)*planarRoadSample(road).length).toFixed(1),name=options.form==='bridge'?'桥梁':'隧道';
    const task=createEngineeringTask(p,region,options.form,'modify-local',`${road.name}以${name}形式跨越${obstacle.name}。工程范围为道路 ${(options.start*100).toFixed(2)}%–${(options.end*100).toFixed(2)}%，长约${span}m。起终点和高程以两个接口为准。请自行完善结构、引道、曲线、纵坡、净空/覆土、设施和必要的局部衔接，保留河流/铁路及区域外道路；不得凭中心线交叉创建平交。${options.note}`,[road.id],ports.map(port=>port.id));
    task.title=`${road.name} · 跨${obstacle.type==='railway'?'铁路':'水域'}${name}`;task.engineeringIntent={workId,roadId:road.id,obstacleId:obstacle.id,form:options.form,startT:options.start,endT:options.end,start,end,clearance:options.clearance};
    p.engineering.find(w=>w.id===workId)!.taskId=task.id;task.scope!.baseDigest=projectDesignDigest(p);taskId=task.id;
  });
  const task=candidate.agentTasks.find(t=>t.id===taskId)!;task.planRevision=candidate.revision;
  const binding=await bindBuilderTask(candidate,task);candidate.engineeringWorkspace??={bindings:[],results:[],receipts:[]};candidate.engineeringWorkspace.bindings.push(binding);
  // No mutation until native and shared protocol validation have both succeeded.
  if(project.revision!==candidate.revision-1||project.id!==candidate.id)throw new Error('设计已变化，请重新创建桥隧任务。');
  Object.assign(project,candidate);return taskId;
}
