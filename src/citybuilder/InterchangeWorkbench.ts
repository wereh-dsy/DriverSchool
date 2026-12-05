import referenceCatalog from './InterchangeReferenceCatalog.json';
import {
 addReference, clearInterchangeMovement, createInterchange, createInterchangeTask, deleteInterchangePlan,
 deleteReference, INTERCHANGE_PRESETS, isEmptyInterchangePlan, MOVEMENT_LABELS, portAt, presetDiagram,
 pruneEmptyInterchangePlans, rebindReference, referencePoints, refreshInterchange, renameInterchange,
 splitReferenceEdge,
} from './InterchangePlanning';
import type { InterchangePlan, InterchangePresetId, PlanningPort, TravelDirection } from './InterchangeTypes';
import type { CityProject, PlanningIntentMode, Point, RegionSelection, RoadCrossing } from './types';
import { interchangePlanningIntent, PLANNING_INTENT_LABELS } from './PlanningIntent';
import { hitRoad, nearestT, planarRoadSample } from './geometry';
import { pointInRegion, rectangleRegion } from './PlanningGeometry';
import { bindBuilderTask } from './EngineeringProtocolAdapter';
import { applyLocalCrossingSeparation, type LocalCrossingSeparationStrategy } from './CrossingEngineering';
import { rebuildLocalEngineering } from './RoadEditing';
import { crossingLocationLabel, findInterchangePlanForCrossing, formatPortLabel, resolveCrossingLayers, roadCompassBearingAt, roadDisplayName } from './RoadDirections';
interface Host {
 removeTask(id:string):void;project():CityProject;region():RegionSelection|undefined;roadIds():string[];clearSelection():void;
 changed(before:CityProject,revised?:boolean):void;repaint():void;toast(text:string,error?:boolean):void;
 world(event:MouseEvent):Point;scale():number;focus(point:Point):void;bounds():{minX:number;maxX:number;minZ:number;maxZ:number};
}
export interface InterchangeOverlay {plan:InterchangePlan;selectedMovement?:string;selectedReference?:string;draft?:Point[];editing:boolean}
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
export class InterchangeWorkbench {
 private galleryOpen=false;
 private previewImageId?:string;
 private planId?:string; private embeddedPlanId?:string; private opened=false;private mode?:'source'|'trace'|'target'|'branch'|'merge';
 private source?:PlanningPort;private points:Point[]=[];private prefix:string[]=[];
 private rebindId?:string;private selectedMovement?:string;private selectedReference?:string;private direction:TravelDirection='forward';
 private held=false;private pen=false;private shortcut='f';private before?:CityProject;
 private drag?:{edgeId:string;index:number};
 private refreshedKey=new WeakMap<InterchangePlan,string>();
 constructor(root:HTMLElement,private canvas:HTMLCanvasElement,private host:Host){
  const toolbar=document.createElement('div');toolbar.className='cb-interchange-toolbar';toolbar.innerHTML='<button data-interchange="open">交汇与立交</button><button data-interchange="draw">匝道参考线</button>';root.querySelector('#cb-viewport')!.append(toolbar);
  root.addEventListener('toggle',event=>{const target=event.target as HTMLDetailsElement;if(target.isConnected&&target.dataset.interchangeGallery!==undefined)this.galleryOpen=target.open;},true);
  root.addEventListener('click',e=>this.click(e),true);
  root.addEventListener('change',e=>this.change(e),true);
  canvas.addEventListener('pointerdown',e=>this.down(e),true);canvas.addEventListener('pointermove',e=>this.move(e),true);canvas.addEventListener('pointerup',e=>this.up(e),true);
  canvas.addEventListener('pointercancel',()=>this.cancel());
  window.addEventListener('keydown',e=>{if(!this.canvasActive||/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement)?.tagName??''))return;
   if(e.key==='Escape'&&this.previewImageId){e.preventDefault();e.stopImmediatePropagation();this.previewImageId=undefined;this.host.repaint();}
   else if(e.key.toLowerCase()===this.shortcut&&this.mode==='trace'){e.preventDefault();e.stopImmediatePropagation();this.held=true;}
   else if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();this.cancel();}
   else if((e.key==='Delete'||e.key==='Backspace')&&this.selectedReference){e.preventDefault();e.stopImmediatePropagation();this.remove();}
  },true);
  window.addEventListener('keyup',e=>{if(e.key.toLowerCase()===this.shortcut&&this.held){e.preventDefault();e.stopImmediatePropagation();this.held=false;this.mode='target';this.host.repaint();}},true);
  window.addEventListener('blur',()=>{if(this.held){this.held=false;this.mode='target';this.host.repaint();}});
 }
 get active():boolean{return this.opened;}
 private get canvasActive():boolean{return this.opened||Boolean(this.embeddedPlanId);}
 private get plan():InterchangePlan|undefined{const id=this.opened?this.planId:(this.embeddedPlanId??this.planId);return this.host.project().interchangePlans?.find(p=>p.id===id);}
 setEmbeddedPlan(id?:string):void{
  if(this.embeddedPlanId!==id){
   const previousId=this.embeddedPlanId;
   this.embeddedPlanId=id;
   if(previousId){
    const keep=id?new Set([id]):undefined;
    pruneEmptyInterchangePlans(this.host.project(),keep);
   }
   if(!id&&!this.opened)this.cancel(false);
  }
 }
 ensurePlanForCrossing(crossing:RoadCrossing):InterchangePlan{
  const p=this.host.project();p.interchangePlans??=[];
  const existing=findInterchangePlanForCrossing(p,crossing);
  if(existing){
   if(!existing.crossingId){
    const siblingsInRegion=p.crossings.filter(c=>
     ((c.roadA===crossing.roadA&&c.roadB===crossing.roadB)||(c.roadA===crossing.roadB&&c.roadB===crossing.roadA))
     &&existing.roadIds.includes(c.roadA)&&existing.roadIds.includes(c.roadB)
     &&(!existing.region?.boundary?.length||pointInRegion(c.point,existing.region.boundary,2)),
    );
    if(siblingsInRegion.length<=1)existing.crossingId=crossing.id;
   }
   const refreshKey=`${p.revision}:${existing.roadIds.join(',')}:${existing.completion}:${existing.presetId??''}:${existing.references.length}:${existing.movements.length}`;
   if(this.refreshedKey.get(existing)!==refreshKey){refreshInterchange(p,existing);this.refreshedKey.set(existing,refreshKey);}
   this.setEmbeddedPlan(existing.id);this.planId=existing.id;return existing;
  }
  const region=rectangleRegion({x:crossing.point.x-160,y:0,z:crossing.point.z-160},{x:crossing.point.x+160,y:0,z:crossing.point.z+160});
  const plan=createInterchange(p,region);
  const aName=roadDisplayName(p,crossing.roadA,crossing.tA),bName=roadDisplayName(p,crossing.roadB,crossing.tB);
  const side=crossingLocationLabel(p,crossing);
  plan.crossingId=crossing.id;
  plan.name=side?`${aName} × ${bName} 立交（${side}）`:`${aName} × ${bName} 立交`;
  if(!plan.roadIds.includes(crossing.roadA))plan.roadIds.push(crossing.roadA);
  if(!plan.roadIds.includes(crossing.roadB))plan.roadIds.push(crossing.roadB);
  refreshInterchange(p,plan);
  this.setEmbeddedPlan(plan.id);this.planId=plan.id;
  return plan;
 }
 suspendCanvas():void{this.opened=false;this.embeddedPlanId=undefined;this.cancel(false);}
 close():void{
  this.opened=false;this.cancel(false);
  const removed=pruneEmptyInterchangePlans(this.host.project());
  if(removed.length){
   if(this.planId&&removed.includes(this.planId))this.planId=this.host.project().interchangePlans?.at(-1)?.id;
   this.host.toast(`已自动清理 ${removed.length} 个空的立交方向规划。`);
   this.host.repaint();
  }
 }
 open(draw=false,regionOverride?:RegionSelection,forceNew=false):void{
  pruneEmptyInterchangePlans(this.host.project(),this.planId&&!forceNew?new Set([this.planId]):undefined);
  const selectionRegion=regionOverride??this.host.region();this.host.clearSelection();this.opened=true;
  if(forceNew||selectionRegion)this.planId=undefined;else if(!this.plan)this.planId=this.host.project().interchangePlans?.at(-1)?.id;
  if(!this.plan){const p=this.host.project(),b=this.host.bounds(),region=selectionRegion??rectangleRegion({x:b.minX,y:0,z:b.minZ},{x:b.maxX,y:0,z:b.maxZ});
   const before=structuredClone(p);let plan:InterchangePlan;try{plan=createInterchange(p,region);}catch(error){this.host.toast(String(error),true);this.opened=false;return;}if(plan.roadIds.length>12){p.interchangePlans=p.interchangePlans!.filter(v=>v.id!==plan.id);this.host.toast('请缩小到当前立交区域，或先框选参与道路。',true);this.opened=false;return;}
   this.planId=plan.id;this.host.changed(before);
  }
  if(draw){this.mode='source';this.host.toast('点击起点道路，确认行驶方位，再按住 F 自由画线；也可直接按住鼠标拖画。');}this.host.repaint();
 }
 private mutate(work:(plan:InterchangePlan)=>void):void{const plan=this.plan;if(!plan)return;const before=structuredClone(this.host.project());try{work(plan);this.host.changed(before);}catch(error){Object.assign(this.host.project(),before);this.host.toast(String(error),true);}}
 private cancel(repaint=true):void{if(this.before)Object.assign(this.host.project(),this.before);this.before=undefined;this.drag=undefined;this.mode=undefined;this.points=[];this.prefix=[];this.source=undefined;this.rebindId=undefined;this.held=false;this.pen=false;if(repaint)this.host.repaint();}
 private remove(id=this.selectedReference):void{if(!id)return;this.mutate(plan=>deleteReference(plan,id));if(this.selectedReference===id)this.selectedReference=undefined;this.selectedMovement=undefined;this.host.repaint();}
 private hitEdge(point:Point){const plan=this.plan;if(!plan)return;
  let best:{edgeId:string;t:number;distance:number;referenceId:string}|undefined;
  for(const reference of plan.references)for(const id of reference.edgeIds){const edge=plan.edges.find(e=>e.id===id);if(!edge)continue;
   const road={controls:edge.points.map(p=>({...p,mode:'corner' as const,strength:.65}))};const near=nearestT(road as import('./types').RoadPath,point);
   if(near.distance<12/this.host.scale()&&(!best||near.distance<best.distance))best={edgeId:id,t:near.t,distance:near.distance,referenceId:reference.id};
  }return best;
 }
 private down(event:PointerEvent):void{if(!this.canvasActive||event.button!==0||event.altKey)return;const plan=this.plan;if(!plan)return;
  const point=this.host.world(event);const edgeHit=this.hitEdge(point);
  if(this.mode||edgeHit){event.preventDefault();event.stopImmediatePropagation();this.canvas.setPointerCapture(event.pointerId);}
  if(this.mode==='branch'&&edgeHit){this.mutate(plan=>{const ref=plan.references.find(r=>r.id===edgeHit.referenceId)!,split=splitReferenceEdge(plan,edgeHit.edgeId,edgeHit.t);const i=ref.edgeIds.indexOf(split.before);this.prefix=ref.edgeIds.slice(0,i+1);this.source=structuredClone(ref.source);this.points=[{...plan.edges.find(e=>e.id===split.before)!.points.at(-1)!}];});this.mode='trace';this.host.repaint();return;}
  if(this.mode==='merge'&&edgeHit&&this.source){this.mutate(plan=>{const ref=plan.references.find(r=>r.id===edgeHit.referenceId)!,split=splitReferenceEdge(plan,edgeHit.edgeId,edgeHit.t),i=ref.edgeIds.indexOf(split.after);addReference(this.host.project(),plan,this.source!,ref.target,this.points,this.prefix,ref.edgeIds.slice(i));});this.cancel();return;}
  if(this.mode==='source'||this.mode==='target'){
   const hit=hitRoad(this.host.project(),point,14/this.host.scale());if(!hit){this.host.toast('请明确点击道路上的接入位置。',true);return;}
   const direction=hit.road.travelDirection==='forward'?'forward':hit.road.travelDirection==='reverse'?'reverse':this.direction;
   try{const port=portAt(this.host.project(),hit.road.id,hit.t,direction,this.mode==='source'?'entry':'exit');
    if(this.mode==='source'){this.source=port;this.points=[{...point,y:0}];this.prefix=[];this.mode='trace';if(this.rebindId){const ref=plan.references.find(r=>r.id===this.rebindId);this.points=ref?referencePoints(plan,ref).map(p=>({...p})):this.points;this.mode='target';}}
    else{let created='';this.mutate(plan=>{if(this.rebindId){rebindReference(this.host.project(),plan,this.rebindId,this.source!,port);created=this.rebindId;this.rebindId=undefined;}else created=addReference(this.host.project(),plan,this.source!,port,this.points,this.prefix).id;});if(created){this.selectedReference=created;this.mode=undefined;this.source=undefined;this.points=[];}}
   }catch(error){this.host.toast(String(error),true);}this.host.repaint();return;
  }
  if(this.mode==='trace'){this.pen=true;this.points.push({...point,y:0});return;}
  if(edgeHit){this.selectedReference=edgeHit.referenceId;const edge=plan.edges.find(e=>e.id===edgeHit.edgeId)!;
   let nearest=-1,distance=12/this.host.scale();for(let i=1;i<edge.points.length-1;i++){const p=edge.points[i]!,d=Math.hypot(p.x-point.x,p.z-point.z);if(d<distance){distance=d;nearest=i;}}
   this.before=structuredClone(this.host.project());
   if(nearest<0){const road={controls:edge.points.map(p=>({...p,mode:'corner' as const,strength:.65}))};const sample=planarRoadSample(road as import('./types').RoadPath),index=Math.max(1,sample.t.findIndex(t=>t>=edgeHit.t));nearest=Math.min(edge.points.length-1,index);edge.points.splice(nearest,0,{...point,y:0});}
   this.drag={edgeId:edge.id,index:nearest};this.host.repaint();
  }
 }
 private move(event:PointerEvent):void{if(!this.canvasActive)return;const point=this.host.world(event),plan=this.plan;
  if(this.drag&&plan){event.preventDefault();event.stopImmediatePropagation();const edge=plan.edges.find(e=>e.id===this.drag!.edgeId);if(edge)edge.points[this.drag.index]={...point,y:0};this.host.repaint();}
  else if(this.mode==='trace'&&(this.held||this.pen)){event.preventDefault();event.stopImmediatePropagation();const last=this.points.at(-1);if(!last||Math.hypot(point.x-last.x,point.z-last.z)*this.host.scale()>3)this.points.push({...point,y:0});this.host.repaint();}
 }
 private up(event:PointerEvent):void{if(!this.canvasActive)return;if(this.drag){event.preventDefault();event.stopImmediatePropagation();const before=this.before;this.drag=undefined;this.before=undefined;if(before)this.host.changed(before);}
  if(this.pen){event.preventDefault();event.stopImmediatePropagation();this.pen=false;this.mode='target';this.host.repaint();}
 }
 private click(event:MouseEvent):void{const button=(event.target as HTMLElement).closest<HTMLElement>('[data-interchange]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();const action=button.dataset.interchange;
  if(action==='view-image'){this.previewImageId=button.dataset.id;this.host.repaint();return;}
  if(action==='close-image'){this.previewImageId=undefined;this.host.repaint();return;}
  if(action==='open'||action==='draw'){this.open(action==='draw');return;}if(action==='close'){this.close();this.host.repaint();return;}
  if(action==='new'){this.planId=undefined;this.open(false,undefined,true);return;}if(action==='trace'){this.mode='source';this.points=[];this.prefix=[];this.host.repaint();return;}
  if(action==='finish-trace'){this.mode='target';this.held=false;this.host.repaint();return;}
  if(action==='branch'){this.mode='branch';this.host.toast('点击已有参考线上的分叉位置，再继续画线并选择新出口。');return;}
  if(action==='merge'){this.mode='merge';this.host.toast('点击要汇入的已有参考线位置。');return;}
  if(action==='delete'){this.remove(button.dataset.id??this.selectedReference);return;}
  if(action==='delete-plan'){
   const plan=this.plan;if(!plan)return;
   const before=structuredClone(this.host.project());
   for(const tid of [...plan.taskIds])this.host.removeTask(tid);
   deleteInterchangePlan(this.host.project(),plan.id);
   this.selectedMovement=undefined;this.selectedReference=undefined;
   if(this.embeddedPlanId===plan.id)this.embeddedPlanId=undefined;
   this.planId=this.host.project().interchangePlans?.at(-1)?.id;
   if(this.opened&&!this.planId)this.opened=false;
   this.host.changed(before,true);
   this.host.toast('已删除该立交方向规划，可撤销。');
   return;
  }
  if(action==='prune-empty'){
   const p=this.host.project(),before=structuredClone(p);
   const removed=pruneEmptyInterchangePlans(p);
   if(!removed.length){this.host.toast('当前没有空的立交规划需要清理。');return;}
   if(this.embeddedPlanId&&removed.includes(this.embeddedPlanId))this.embeddedPlanId=undefined;
   if(this.planId&&removed.includes(this.planId))this.planId=p.interchangePlans?.at(-1)?.id;
   this.host.changed(before,true);
   this.host.toast(`已直接删除 ${removed.length} 个空的立交方向规划。`);
   return;
  }
  if(action==='clear-preset'){
   this.mutate(plan=>{plan.presetId=undefined;plan.completion='custom';refreshInterchange(this.host.project(),plan);});
   this.host.toast('已清除立交预设，可自由修改或删除剩余方向。');
   return;
  }
  if(action==='edit-movement'){
   const m=this.plan?.movements.find(x=>x.id===button.dataset.id);
   if(m?.referencePathId){
    this.selectedMovement=m.id;this.selectedReference=m.referencePathId;
    const ref=this.plan!.references.find(r=>r.id===m.referencePathId);
    if(ref)this.host.focus(ref.source.position);
    this.host.toast('已选中该方向参考线：可在画布直接拖动调整轨迹，或点击“重新绑定接口 / 重画”。');
    this.host.repaint();
   }
   return;
  }
  if(action==='clear-movement'){
   const id=button.dataset.id;if(!id)return;
   const prevRefId=this.plan?.movements.find(m=>m.id===id)?.referencePathId;
   this.mutate(plan=>{clearInterchangeMovement(this.host.project(),plan,id);});
   if(prevRefId&&this.selectedReference===prevRefId)this.selectedReference=undefined;
   this.host.toast('已删除该方向的规划并恢复为“尚未决定”。');
   return;
  }
  if(action==='delete-task'){if(button.dataset.id)this.host.removeTask(button.dataset.id);return;}if(action==='cancel'){this.cancel();return;}
  if(action==='select-reference'){this.selectedReference=button.dataset.id;this.host.repaint();return;}
  if(action==='focus'){const m=this.plan?.movements.find(m=>m.id===button.dataset.id);if(m){this.selectedMovement=m.id;const p=this.plan!.ports.find(p=>p.id===m.fromPortId);if(p)this.host.focus(p.position);this.host.repaint();}return;}
  if(action==='toggle'){this.mutate(plan=>{const m=plan.movements.find(m=>m.id===button.dataset.id)!;m.disabled=!m.disabled;refreshInterchange(this.host.project(),plan);});return;}
  if(action==='preset'){this.mutate(plan=>{plan.presetId=button.dataset.id as InterchangePresetId;plan.completion='preset';for(const m of plan.movements)m.unplanned=false;refreshInterchange(this.host.project(),plan);});return;}
  if(action==='flip-source-dir'&&this.source){const p=this.host.project();const nextDir:TravelDirection=this.source.direction==='forward'?'reverse':'forward';this.direction=nextDir;this.source=portAt(p,this.source.roadId,this.source.t,nextDir,'entry');this.host.repaint();return;}
  if(action==='start-movement'){const m=this.plan?.movements.find(m=>m.id===button.dataset.id);const fromPort=m?this.plan!.ports.find(p=>p.id===m.fromPortId):undefined;if(m&&fromPort){this.selectedMovement=m.id;this.source=structuredClone(fromPort);this.points=[{...fromPort.position,y:0}];this.prefix=[];this.mode='trace';this.host.focus(fromPort.position);this.host.toast(`已锁定起点 ${formatPortLabel(this.host.project(),fromPort)}，按住 F 或拖动绘制参考线。`);this.host.repaint();}return;}
  if(action==='rebind'){if(this.selectedReference){this.rebindId=this.selectedReference;this.mode='source';this.host.toast('重新点击起点、终点与行驶去向，原参考线形状会保留。');this.host.repaint();}return;}
  if(action==='separate-local'){
   const crossingId=button.dataset.crossingId,strategy=button.dataset.strategy as LocalCrossingSeparationStrategy|undefined;
   if(!crossingId||!strategy)return;
   const p=this.host.project(),before=structuredClone(p),c=p.crossings.find(v=>v.id===crossingId);
   if(!c)return;
   try{
    const res=applyLocalCrossingSeparation(p,c,{strategy,clearance:Math.max(6,c.clearance||6.5),preserveAgentMode:true});
    rebuildLocalEngineering(p,new Set([c.roadA,c.roadB]));
    this.host.changed(before,true);
    this.host.toast(`已在立交处局部错层（净高差 ΔH ${res.delta.toFixed(1)} m，其余路段高程不变）。`);
   }catch(error){Object.assign(p,before);this.host.toast(String(error),true);}
   return;
  }
  if(action==='task'){if(this.mode&&this.source){this.host.toast('请先完成或取消当前参考线。',true);return;}const plan=this.plan;if(!plan)return;const original=this.host.project(),revision=original.revision,before=structuredClone(original),candidate=structuredClone(original),copy=candidate.interchangePlans!.find(p=>p.id===plan.id)!;
   try{candidate.revision=revision+1;const task=createInterchangeTask(candidate,copy);void bindBuilderTask(candidate,task).then(binding=>{if(this.host.project()!==original||original.revision!==revision)throw new Error('设计已变化，请重新创建任务。');candidate.engineeringWorkspace??={bindings:[],results:[],receipts:[]};candidate.engineeringWorkspace.bindings.push(binding);Object.assign(original,candidate);this.host.changed(before,true);this.host.toast('已创建统一立交工程任务，可从任务工作台导出并交给 Agent。');}).catch(error=>this.host.toast(String(error),true));}catch(error){this.host.toast(String(error),true);}return;
  }
 }
 private change(event:Event):void{const target=event.target as HTMLInputElement;if(target.dataset.interchangeDirection!==undefined)this.direction=target.value as TravelDirection;
  if(target.dataset.interchangeName!==undefined){this.mutate(plan=>{renameInterchange(plan,target.value,this.host.project());});}
  if(target.dataset.interchangeCompletion!==undefined)this.mutate(plan=>{plan.completion=target.value as 'preset'|'custom';refreshInterchange(this.host.project(),plan);});
  if(target.dataset.interchangePlan!==undefined){this.planId=target.value;this.cancel();}
  if(target.dataset.interchangeNote!==undefined)this.mutate(plan=>{plan.note=target.value;});
  if(target.dataset.interchangeRoad!==undefined)this.mutate(plan=>{plan.roadIds=target.checked?[...new Set([...plan.roadIds,target.dataset.interchangeRoad!])]:plan.roadIds.filter(id=>id!==target.dataset.interchangeRoad);refreshInterchange(this.host.project(),plan);});
  if(target.dataset.interchangeShortcut!==undefined)this.shortcut=target.value;
  if(target.dataset.interchangeIntent!==undefined){const mode=target.value as PlanningIntentMode;this.mutate(plan=>{plan.planningIntent={...(plan.planningIntent??{}),mode,source:'user'};});}
  if(target.dataset.interchangeRefNote!==undefined){const refId=target.dataset.interchangeRefNote;this.mutate(plan=>{const ref=plan.references.find(r=>r.id===refId);if(ref){ref.note=target.value;ref.association={interchangePlanId:plan.id,roadId:ref.source.roadId,regionId:plan.region.id,engineeringNote:target.value};}});}
 }
 overlay():InterchangeOverlay|undefined{const plan=this.plan;return this.canvasActive&&plan?{plan,selectedMovement:this.selectedMovement,selectedReference:this.selectedReference,draft:this.points.length?this.points:undefined,editing:!this.mode}:undefined;}
 renderPlanContent(plan:InterchangePlan,options?:{embedded?:boolean}):string{
  const p=this.host.project();
  const label=(id:string)=>{const port=plan.ports.find(v=>v.id===id);return port?formatPortLabel(p,port):'失效接口';};
  const dirLabel=(dir:TravelDirection)=>{
   if(this.source){const road=p.roads.find(r=>r.id===this.source!.roadId);if(road){const info=roadCompassBearingAt(road,this.source.t,dir);return `${roadDisplayName(p,road)} · ${info.bearing}`;}}
   return dir==='forward'?'行驶方向 1（点击道路后确认具体方位）':'行驶方向 2（点击道路对向车道方位）';
  };
  const sourceBanner=this.source?`<p class="cb-hint hot">已选起点：<strong>${esc(formatPortLabel(p,this.source))}</strong>${p.roads.find(r=>r.id===this.source!.roadId)?.travelDirection==='two-way'?' <button type="button" data-interchange="flip-source-dir">切换对向方位</button>':''}</p>`:'';
  const refLabel=(refId:string,index:number)=>{const ref=plan.references.find(r=>r.id===refId);if(!ref)return `参考线 ${index+1}`;return `${formatPortLabel(p,ref.source)} → ${formatPortLabel(p,ref.target)}`;};
  const planIntent=interchangePlanningIntent(plan);
  const otherEmptyCount=(p.interchangePlans??[]).filter(v=>v.id!==plan.id&&isEmptyInterchangePlan(v,p)).length;
  const nameCard=`<section class="cb-card"><div class="cb-form"><label>立交名称</label><input type="text" data-interchange-name value="${esc(plan.name)}" placeholder="输入立交名称（如：人民路互通立交）"></div><div class="cb-actions-row"><button type="button" class="danger" data-interchange="delete-plan">删除当前立交规划</button>${otherEmptyCount?`<button type="button" data-interchange="prune-empty">清理空规划 (${otherEmptyCount})</button>`:''}</div></section>`;
  const crossingsInPlan=!options?.embedded?(p.crossings??[]).filter(c=>plan.roadIds.includes(c.roadA)&&plan.roadIds.includes(c.roadB)):[];
  const elevationCard=crossingsInPlan.length?`<section class="cb-card"><h3>主线交叉与同高错层 (${crossingsInPlan.length})</h3>${crossingsInPlan.map(c=>{
   const l=resolveCrossingLayers(p,c),coplanar=l.actualDelta<Math.max(4.5,c.clearance-.5);
   return `<div class="cb-row" style="flex-direction:column;align-items:stretch;gap:6px"><div><strong>${esc(l.nameA)} (${l.yA.toFixed(1)}m) × ${esc(l.nameB)} (${l.yB.toFixed(1)}m)</strong> <span class="cb-chip ${coplanar?'hot':'green'}">${coplanar?`同高 ΔH ${l.actualDelta.toFixed(1)}m`:`净空 ${l.actualDelta.toFixed(1)}m`}</span></div><div class="cb-actions-row" style="margin:0"><button type="button" class="${coplanar?'primary':''}" data-interchange="separate-local" data-crossing-id="${esc(c.id)}" data-strategy="lift-A">局部抬升 ${esc(l.nameA)}</button><button type="button" class="${coplanar?'primary':''}" data-interchange="separate-local" data-crossing-id="${esc(c.id)}" data-strategy="lift-B">局部抬升 ${esc(l.nameB)}</button><button type="button" data-interchange="separate-local" data-crossing-id="${esc(c.id)}" data-strategy="split">对向错层</button></div></div>`;
  }).join('')}<p class="cb-hint">仅调整此立交范围内的局部高程，不会破坏道路其余路段，也不会丢失已画匝道。</p></section>`:'';
  return `${options?.embedded?nameCard:`<h1>交汇与立交规划</h1><div class="cb-actions-row"><button data-interchange="new">从当前选区新建</button><button data-interchange="close">返回道路</button></div><select data-interchange-plan aria-label="立交方案">${(p.interchangePlans??[]).map(v=>`<option value="${esc(v.id)}" ${v.id===plan.id?'selected':''}>${esc(v.name)} · ${v.id.slice(-5)}${isEmptyInterchangePlan(v,p)?' [空]':''}</option>`).join('')}</select>${nameCard}${elevationCard}`}
  <section class="cb-card"><label>立交规划意图 <select data-interchange-intent aria-label="立交规划意图">${(['fixed','reference','agent_design'] as const).map(m=>`<option value="${m}" ${planIntent.mode===m?'selected':''}>${PLANNING_INTENT_LABELS[m]}</option>`).join('')}</select></label><p class="cb-hint">参与道路与禁用方向始终遵守用户设定；参考线作主要参考，匝道结构与标高由 Agent 统一细化。</p></section>
  <details class="cb-card"><summary>参与道路 · ${plan.roadIds.length}</summary>${p.roads.filter(r=>plan.roadIds.includes(r.id)||p.crossings.some(c=>(c.roadA===r.id||c.roadB===r.id)&&plan.roadIds.some(id=>id===c.roadA||id===c.roadB))).map(r=>`<label class="cb-check"><input type="checkbox" data-interchange-road="${esc(r.id)}" ${plan.roadIds.includes(r.id)?'checked':''}>${esc(roadDisplayName(p,r.id))}</label>`).join('')}</details>
  <section class="cb-card"><h3>画参考线</h3><label>双向道路默认去向 <select data-interchange-direction aria-label="双向道路行驶去向"><option value="forward" ${this.direction==='forward'?'selected':''}>${esc(dirLabel('forward'))}</option><option value="reverse" ${this.direction==='reverse'?'selected':''}>${esc(dirLabel('reverse'))}</option></select></label>${sourceBanner}<div class="cb-actions-row"><button data-interchange="trace">选起点画线</button><button data-interchange="finish-trace">结束轨迹，选出口</button><button data-interchange="branch">从参考线分叉</button>${this.source?'<button data-interchange="merge">汇入现有参考线</button>':''}<button data-interchange="cancel">取消绘制</button></div><p>${this.mode==='source'?'点击起点道路（将按地图方位自动识别行驶方向）':this.mode==='trace'?`按住 ${this.shortcut.toUpperCase()} 移动鼠标，或按住鼠标拖画；松开后选择出口`:this.mode==='target'?'点击目标道路的汇入位置':this.mode==='branch'?'点击已有参考线上的分叉点':this.mode==='merge'?'点击已有参考线上的汇入点':'点击参考线选择，拖动少量控制点调整形状；也可从下方交通方向一键开始画线。'}</p><details><summary>快捷键</summary><select data-interchange-shortcut>${['f','b','q'].map(key=>`<option value="${key}" ${this.shortcut===key?'selected':''}>${key.toUpperCase()}</option>`).join('')}</select></details><p class="cb-hint">参考线为二维意图，不生成道路，不连接中途相交道路。</p>${this.selectedReference?'<button data-interchange="rebind">重新绑定所选参考线接口</button><button class="danger" data-interchange="delete">删除所选参考线（不禁用方向）</button>':''}</section>
  <section class="cb-card"><h3>参考线 · ${plan.references.length}</h3>${plan.references.map((r,i)=>`<div class="cb-reference-row"><button data-interchange="select-reference" data-id="${esc(r.id)}">参考线 ${i+1}：${esc(refLabel(r.id,i))}${r.invalid?' · 接口失效':''}</button><button class="danger" data-interchange="delete" data-id="${esc(r.id)}" aria-label="删除参考线 ${i+1}">删除</button></div>${r.id===this.selectedReference?`<input data-interchange-ref-note="${esc(r.id)}" value="${esc(r.note??r.association?.engineeringNote??'')}" placeholder="填写此参考线的工程意图与关联说明" style="margin:4px 0 8px">`:''}`).join('')||'<p class="cb-hint">尚未绘制参考线。</p>'}</section>
  <details class="cb-card" data-interchange-gallery ${this.galleryOpen?'open':''}><summary>立交预设图库 · 用户提供的七张原图</summary><p class="cb-hint">按用户给定名称与顺序展示。全部七张原始 PNG 随立交任务一并导出；所选类型另行标明。</p>${plan.presetId&&INTERCHANGE_PRESETS[plan.presetId].legacy?'<p class="cb-hint">旧方案预设已保留，可在下方改选新参考类型。</p>':''}<div class="cb-interchange-presets">${Object.entries(INTERCHANGE_PRESETS).filter(([,v])=>!v.legacy).map(([id,v])=>`<div class="cb-preset-reference"><button data-interchange="preset" data-id="${id}" class="${plan.presetId===id?'active':''}" title="${esc(v.organization)}">${presetDiagram(id as InterchangePresetId)}<strong>${v.name}</strong><small>${v.scene}</small></button><button class="cb-preset-view" data-interchange="view-image" data-id="${id}">放大${v.name}原图</button></div>`).join('')}</div></details>
  ${this.previewImageId?(()=>{const image=referenceCatalog.references.find(r=>r.id===this.previewImageId);return image?`<div class="cb-reference-lightbox" role="dialog" aria-modal="true" aria-label="${image.name}参考原图"><header><strong>图 ${image.order} · ${image.name}</strong><button data-interchange="close-image">关闭原图</button></header><img src="${image.asset}" alt="${image.name}用户提供的完整原图"><p>用户提供的原始参考图；保持原内容、比例和署名。全部七图随 Agent 立交任务打包。</p></div>`:'';})():''}

  <section class="cb-card"><label>完成模式 <select data-interchange-completion><option value="custom" ${plan.completion==='custom'?'selected':''}>完全自定义</option><option value="preset" ${plan.completion==='preset'?'selected':''}>按预设补全剩余方向</option></select></label>${plan.presetId?`<div class="cb-actions-row"><button type="button" data-interchange="clear-preset">清除当前预设（${esc(INTERCHANGE_PRESETS[plan.presetId]?.name??plan.presetId)}）</button></div>`:''}<p class="cb-hint">禁用方向优先，其次已有连接、手绘参考线，最后由预设补全。</p></section>
  <section class="cb-card"><h3>交通方向 · ${plan.movements.length}</h3><div class="cb-movement-list">${plan.movements.map(m=>{const canClear=m.status==='reference'||m.disabled||m.status==='preset';return `<div class="cb-movement ${m.id===this.selectedMovement?'selected':''}"><button data-interchange="focus" data-id="${esc(m.id)}">${esc(label(m.fromPortId))} → ${esc(label(m.toPortId))}</button><small>${MOVEMENT_LABELS[m.status]}${m.continuous?' · 主线连续':''}</small><div class="cb-actions-row" style="margin:0">${m.status==='reference'?`<button type="button" data-interchange="edit-movement" data-id="${esc(m.id)}">修改参考线</button>`:''}<button type="button" data-interchange="start-movement" data-id="${esc(m.id)}" title="以此交通方向为起点画参考线">${m.status==='reference'?'重画':'画参考线'}</button><button data-interchange="toggle" data-id="${esc(m.id)}">${m.disabled?'启用':'禁用'}</button>${canClear?`<button type="button" class="danger" data-interchange="clear-movement" data-id="${esc(m.id)}">删除规划</button>`:''}</div></div>`;}).join('')}</div>${plan.references.filter(r=>r.invalid).map(r=>`<p class="cb-hint hot"><button data-interchange="select-reference" data-id="${esc(r.id)}">${esc(r.id)}</button>：${esc(r.invalid)}</p>`).join('')}</section>
  <section class="cb-card"><h3>已委托工程 · ${plan.taskIds.filter(id=>p.agentTasks.some(t=>t.id===id)).length}</h3>${plan.taskIds.flatMap(id=>{const task=p.agentTasks.find(t=>t.id===id);return task?[`<div class="cb-task-removal-row"><span>${esc(task.title)} · ${esc(task.status)}</span><button class="danger" data-interchange="delete-task" data-id="${esc(id)}">删除任务</button></div>`]:[];}).join('')}</section>
  <section class="cb-card"><textarea data-interchange-note rows="3" placeholder="补充工程意图">${esc(plan.note)}</textarea><button class="primary" data-interchange="task">确认并创建 Agent 工程任务</button><p class="cb-hint">实际匝道、高程和桥隧由 Agent 完成，返回后通过现有工程协作审查。</p></section>`;
 }
 renderInspector(element:HTMLElement):boolean{if(!this.active)return false;const plan=this.plan;if(!plan){this.opened=false;return false;}
  element.innerHTML=this.renderPlanContent(plan);return true;
 }
}
