import type { EngineeringPackage, EngineeringResult } from '../cityengineering/types';
import { validatePackage } from '../cityengineering/Protocol';
import { blockPlanning, blockSourceHash, createDistrict, detectionContext, effectiveFillIntent, expanded, facilityConstraints, facilityPlanningConflicts, fillableSpace, FILL_INTENTS, manualBlock, overlaps, sourceStamps, staleBlockIds } from './BlockPlanning';
import { simplifyBlockPolyline, syncDetectedBlocks } from './BlockDetection';
import { createBlockFillPackage, inspectBlockFillResult } from './BlockPlanningExport';
import { boundsOf, rectangleRegion } from './PlanningGeometry';
import { objectPolyline, pointInPolygon } from './CityObjects';
import { planarRoadSample } from './geometry';
import { roadWidth } from './presets';
import type { CityBuilderRenderer } from './CityBuilderRenderer';
import type { BlockBounds, BlockFillTask, BlockPlanningState, FillIntent } from './BlockPlanningTypes';
import type { CityBlock, CityProject, Point } from './types';

interface BlockHost { project():CityProject; camera:CityBuilderRenderer; changed():void; save():Promise<boolean>; close():void; toast(text:string,error?:boolean):void }
interface Snapshot { state:BlockPlanningState; blocks:CityProject['cityBlocks']; cache:CityProject['blockDetectionCache'] }
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

/** Lazy workspace. Owns its listeners, canvas, worker and small planning-only undo stack. */
export class BlockWorkspace {
  private element:HTMLElement;
  private canvas:HTMLCanvasElement;
  private sidebar:HTMLElement;
  private status:HTMLElement;
  private ctx:CanvasRenderingContext2D;
  private abort=new AbortController();
  private observer:ResizeObserver;
  private frame=0;
  private worker?:Worker;
  private workerReject?: (error:Error)=>void;
  private closed=false;
  private busy=false;
  private selected=new Set<string>();
  private stale:Set<string>;
  private history:Snapshot[]=[];
  private future:Snapshot[]=[];
  private draft:Point[]=[];
  private mode:'select'|'polygon'|'lasso'|'edit'='select';
  private pointer?:{x:number;y:number;point:Point;lastX:number;lastY:number;moved:boolean;pan:boolean;box:boolean;vertex?:number};
  private box?:Point[];
  private review?:{record:BlockFillTask;result:EngineeringResult;errors:string[];selected:Set<string>};
  private spaceCache=new Map<string,ReturnType<typeof fillableSpace>>();
  private originalBoundary?:Point[];
  private previewBoundary?:Point[];
  private roadBounds=new Map<string,BlockBounds>();
  private roadLines=new Map<string,Point[]>();
  private refsCache?:{blocks:CityProject['cityBlocks'];value:ReturnType<typeof facilityConstraints>};
  private message='单击选择，Shift 多选/框选；拖动平移，滚轮缩放。';

  constructor(root:HTMLElement,private host:BlockHost){
    blockPlanning(host.project());this.stale=staleBlockIds(host.project());
    this.element=document.createElement('section');this.element.className='cb-block-workspace';
    this.element.innerHTML=`<header><strong>街区填充</strong><button data-block-action="back">返回道路规划</button><button data-block-action="detect">识别/刷新当前区域</button><button data-block-action="polygon">圈选补充区域</button><button data-block-action="lasso">自由套索</button><button data-block-action="finish">完成边界</button><button data-block-action="undo">撤销</button><button data-block-action="redo">重做</button><button data-block-action="save" class="primary">保存</button></header><div class="cb-block-map"><canvas tabindex="0" aria-label="街区填充地图"></canvas><span class="cb-block-legend">绿色：普通填充候选　紫色：设施区域　◆：设施锚点　橙色：失效/待确认</span></div><aside class="cb-block-sidebar"></aside><footer></footer><input type="file" accept=".zip,.json,application/json,application/zip" hidden>`;
    root.append(this.element);root.classList.add('cb-block-mode');
    this.canvas=this.element.querySelector('canvas')!;this.ctx=this.canvas.getContext('2d')!;
    this.sidebar=this.element.querySelector('aside')!;this.status=this.element.querySelector('footer')!;
    const signal=this.abort.signal;
    this.element.addEventListener('click',e=>{e.stopPropagation();const t=(e.target as HTMLElement).closest<HTMLElement>('[data-block-action]');if(t)void this.action(t.dataset.blockAction!,t);},{signal});
    this.element.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();this.applyForm(e.target as HTMLFormElement);},{signal});
    this.element.addEventListener('change',e=>{const t=e.target as HTMLInputElement;if(t.dataset.changeId&&this.review){if(t.checked)this.review.selected.add(t.dataset.changeId);else this.review.selected.delete(t.dataset.changeId);this.repaint();}},{signal});
    this.element.querySelector('input[type=file]')!.addEventListener('change',e=>{const input=e.target as HTMLInputElement;const f=input.files?.[0];if(f)void this.importResult(f);input.value='';},{signal});
    this.canvas.addEventListener('pointerdown',e=>this.down(e),{signal});
    this.canvas.addEventListener('pointermove',e=>this.move(e),{signal});
    this.canvas.addEventListener('pointerup',e=>this.up(e),{signal});
    this.canvas.addEventListener('pointercancel',()=>{this.pointer=undefined;this.box=undefined;this.previewBoundary=undefined;this.repaint();},{signal});
    this.canvas.addEventListener('wheel',e=>{e.preventDefault();const p=this.screen(e);this.host.camera.zoomAt(p.x,p.y,Math.exp(-e.deltaY*.001));this.repaint();},{signal,passive:false});
    this.canvas.addEventListener('contextmenu',e=>{e.preventDefault();this.mode='select';this.draft=[];this.repaint();},{signal});
    window.addEventListener('keydown',e=>this.key(e),{signal});
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(this.canvas);
    for(const r of host.project().roads)if(r.controls.length)this.roadBounds.set(r.id,boundsOf(r.controls));
    this.resize();this.panel();
    if(!(host.project().cityBlocks?.length))void this.detect();
  }
  private get project(){return this.host.project();}
  private get state(){return blockPlanning(this.project);}
  private capture():Snapshot{return {state:this.state,blocks:this.project.cityBlocks,cache:this.project.blockDetectionCache};}
  private edit(fn:()=>void){
    const before=this.capture();
    this.project.blockPlanning={...this.state,intents:{...this.state.intents},districts:this.state.districts.map(d=>({...d,blockIds:[...d.blockIds]})),tasks:[...this.state.tasks],assets:[...this.state.assets]};
    try{fn();}catch(error){this.restore(before,false);throw error;}
    this.history.push(before);if(this.history.length>30)this.history.shift();this.future=[];
    this.host.changed();this.spaceCache.clear();this.panel();this.repaint();
  }
  private restore(s:Snapshot,notify=true){this.project.blockPlanning=s.state;this.project.cityBlocks=s.blocks;this.project.blockDetectionCache=s.cache;this.spaceCache.clear();this.stale=staleBlockIds(this.project);if(notify){this.host.changed();this.panel();this.repaint();}}
  private undo(redo=false){const from=redo?this.future:this.history,to=redo?this.history:this.future,s=from.pop();if(s){to.push(this.capture());this.restore(s);}}
  private screen(e:MouseEvent){const r=this.canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
  private world(e:MouseEvent){const p=this.screen(e);return this.host.camera.screenToWorld(p.x,p.y);}
  private key(e:KeyboardEvent){
    if(e.ctrlKey||e.metaKey){const key=e.key.toLowerCase();if(key==='s'){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat){(e.target as HTMLElement)?.blur();void this.host.save();}return;}if(key==='z'&&!/INPUT|TEXTAREA/.test((e.target as HTMLElement)?.tagName)){e.preventDefault();this.undo(e.shiftKey);return;}}
    if(/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName))return;
    if(e.key==='Escape'){this.mode='select';this.draft=[];this.review=undefined;this.panel();this.repaint();}
    if(e.key==='Enter'&&this.draft.length)void this.action('finish');
    if(e.key==='Delete'&&this.selected.size)void this.action('delete-block');
  }
  private down(e:PointerEvent){
    if(this.busy||e.button>1)return;this.canvas.setPointerCapture(e.pointerId);
    const p=this.screen(e),point=this.world(e);
    if(this.mode==='polygon'&&e.button===0){this.draft.push(point);this.repaint();return;}
    const selected=this.blocks().find(b=>this.selected.has(b.id));
    let vertex:number|undefined;
    if(this.mode==='edit'&&selected){vertex=selected.boundary.findIndex(v=>{const s=this.host.camera.worldToScreen(v.x,v.z);return Math.hypot(s.x-p.x,s.y-p.y)<10;});if(vertex<0)vertex=undefined;else this.originalBoundary=selected.boundary;}
    this.pointer={...p,lastX:p.x,lastY:p.y,point,moved:false,pan:e.button===1||this.mode==='select'&&!e.shiftKey,box:e.shiftKey&&this.mode==='select',vertex};
    if(this.mode==='lasso')this.draft=[point];
  }
  private move(e:PointerEvent){
    const pointer=this.pointer;if(!pointer)return;const p=this.screen(e),world=this.world(e);
    if(Math.hypot(p.x-pointer.x,p.y-pointer.y)>4)pointer.moved=true;
    if(pointer.vertex!==undefined&&this.originalBoundary){this.previewBoundary=this.originalBoundary.map((v,i)=>i===pointer.vertex?world:v);}
    else if(this.mode==='lasso'){if(!this.draft.length||Math.hypot(world.x-this.draft.at(-1)!.x,world.z-this.draft.at(-1)!.z)>5/this.host.camera.scale)this.draft.push(world);}
    else if(pointer.box)this.box=rectangleRegion(pointer.point,world).boundary;
    else if(pointer.pan&&pointer.moved)this.host.camera.panBy(p.x-pointer.lastX,p.y-pointer.lastY);
    pointer.lastX=p.x;pointer.lastY=p.y;this.repaint();
  }
  private up(e:PointerEvent){
    const pointer=this.pointer;this.pointer=undefined;if(!pointer)return;
    try{
      if(pointer.vertex!==undefined&&this.previewBoundary){const id=[...this.selected][0]!,changed=manualBlock(this.previewBoundary,id);this.edit(()=>{this.project.cityBlocks=this.blocks().map(b=>b.id===id?{...changed,name:b.name}:b);});this.previewBoundary=undefined;this.originalBoundary=undefined;}
      else if(this.box){for(const b of this.blocks())if(pointInPolygon(b.centroid,this.box))this.selected.add(b.id);this.box=undefined;this.panel();}
      else if(this.mode==='lasso'){this.message='按 Enter 或“完成边界”保存补充区域；Esc 取消。';}
      else if(!pointer.moved&&this.mode==='select'){
        const p=this.world(e),b=[...this.blocks()].reverse().find(b=>pointInPolygon(p,b.boundary));
        if(!e.shiftKey)this.selected.clear();if(b){if(e.shiftKey&&this.selected.has(b.id))this.selected.delete(b.id);else this.selected.add(b.id);}this.panel();
      }
    }catch(error){this.host.toast(String(error),true);this.previewBoundary=undefined;}
    this.repaint();
  }
  private blocks(){return this.project.cityBlocks??[];}
  private facilityRefs(){if(!this.refsCache||this.refsCache.blocks!==this.project.cityBlocks)this.refsCache={blocks:this.project.cityBlocks,value:facilityConstraints(this.project,this.blocks(),true)};return this.refsCache.value;}
  private resize(){const r=this.canvas.getBoundingClientRect(),dpr=Math.min(2,window.devicePixelRatio||1);this.canvas.width=Math.max(1,Math.round(r.width*dpr));this.canvas.height=Math.max(1,Math.round(r.height*dpr));this.ctx.setTransform(dpr,0,0,dpr,0,0);this.repaint();}
  private repaint(){if(!this.frame&&!this.closed)this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw();});}
  private path(points:readonly Point[],close=false){this.ctx.beginPath();points.forEach((p,i)=>{const s=this.host.camera.worldToScreen(p.x,p.z);if(i)this.ctx.lineTo(s.x,s.y);else this.ctx.moveTo(s.x,s.y);});if(close)this.ctx.closePath();}
  private draw(){
    const ctx=this.ctx,rect=this.canvas.getBoundingClientRect(),view=this.host.camera.viewBounds();ctx.clearRect(0,0,rect.width,rect.height);ctx.fillStyle='#0b141b';ctx.fillRect(0,0,rect.width,rect.height);
    for(const b of this.blocks())if(overlaps(b.region,view)){
      const district=this.state.districts.find(d=>d.blockIds.includes(b.id));
      this.path(this.previewBoundary&&this.selected.has(b.id)?this.previewBoundary:b.boundary,true);ctx.fillStyle=this.selected.has(b.id)?'#37634e':district?'#294e58':'#193b32';ctx.fill();ctx.strokeStyle=this.stale.has(b.id)||b.conflictWithAuto?'#efaa54':this.selected.has(b.id)?'#b9f5b3':district?'#7ac3db':'#548a70';ctx.lineWidth=this.selected.has(b.id)?2.5:1;ctx.stroke();
      if((b.region.maxX-b.region.minX)*this.host.camera.scale>45){const s=this.host.camera.worldToScreen(b.centroid.x,b.centroid.z);ctx.fillStyle='#d3e4db';ctx.font='11px sans-serif';ctx.fillText(`${b.name}${this.state.tasks.some(t=>t.blockIds.includes(b.id))?' · 已委托':''}`,s.x-20,s.y);}
    }
    for(const o of this.project.cityObjects)if(['river','lake','railway'].includes(o.type)&&overlaps(o.region,view)){
      this.path(o.geometry.kind==='polyline'?objectPolyline(o):o.geometry.points,o.geometry.kind==='polygon');ctx.strokeStyle=o.type==='railway'?'#9f94b7':'#417ba0';ctx.lineWidth=Math.max(2,(o.width??12)*this.host.camera.scale);ctx.stroke();if(o.geometry.kind==='polygon'){ctx.fillStyle='#163448';ctx.fill();}
    }
    for(const r of this.project.roads)if(this.roadBounds.has(r.id)&&overlaps(this.roadBounds.get(r.id)!,expanded(view,40))){let line=this.roadLines.get(r.id);if(!line){line=simplifyBlockPolyline(planarRoadSample(r).points,2);this.roadLines.set(r.id,line);}this.path(line);ctx.strokeStyle=r.elevationModel?.structure==='tunnel'?'#454456':'#53616c';ctx.lineWidth=Math.max(1,roadWidth(r)*this.host.camera.scale);ctx.stroke();}
    const facilities=this.facilityRefs().filter(f=>{const original=f.source==='cityFacilities'?this.project.cityFacilities!.find(o=>o.id===f.facilityId):this.project.cityObjects.find(o=>o.id===f.facilityId);return original&&overlaps(original.region,view);});
    for(const f of facilities){const source=f.source==='cityFacilities'?this.project.cityFacilities!.find(o=>o.id===f.facilityId)!:this.project.cityObjects.find(o=>o.id===f.facilityId)!;
      const p=source.geometry.points[0];if(!p)continue;ctx.strokeStyle='#c09ce6';ctx.fillStyle='#77528d66';ctx.lineWidth=1.5;
      if(f.geometryMode==='area'){this.path(source.geometry.points,true);ctx.fill();ctx.stroke();}else{const s=this.host.camera.worldToScreen(p.x,p.z);ctx.fillStyle='#dfbef5';ctx.font='15px sans-serif';ctx.fillText('◆',s.x-6,s.y+5);ctx.font='11px sans-serif';ctx.fillText(f.name,s.x+10,s.y);}
    }
    for(const asset of this.state.assets){ctx.strokeStyle='#79c4ec';ctx.lineWidth=1;for(const g of asset.geometry)if(g.points.length&&overlaps(boundsOf(g.points),view)){this.path(g.points,g.kind==='polygon');ctx.stroke();}}
    if(this.review)for(const change of this.review.result.changes)if(change.after&&this.review.selected.has(change.id)){ctx.strokeStyle='#d6ee79';ctx.lineWidth=2;for(const g of change.after.geometry){this.path(g.points,g.kind==='polygon');ctx.stroke();}}
    if(this.mode==='edit'&&this.selected.size===1){const b=this.blocks().find(b=>this.selected.has(b.id));for(const p of this.previewBoundary??b?.boundary??[]){const s=this.host.camera.worldToScreen(p.x,p.z);ctx.fillStyle='#ffda83';ctx.fillRect(s.x-4,s.y-4,8,8);}}
    if(this.draft.length){this.path(this.draft);ctx.strokeStyle='#edd29a';ctx.lineWidth=2;ctx.stroke();}
    if(this.box){this.path(this.box,true);ctx.strokeStyle='#a8d8f4';ctx.lineWidth=1;ctx.stroke();}
    this.status.textContent=`${this.busy?'正在后台分区识别…':this.message}　街区 ${this.blocks().length} · 片区 ${this.state.districts.length} · 待更新 ${this.stale.size} · ${this.project.name}`;
  }
  private panel(){
    const selected=this.blocks().filter(b=>this.selected.has(b.id)),district=this.state.districts.find(d=>selected.length&&selected.every(b=>d.blockIds.includes(b.id)));
    const refs=this.facilityRefs().filter(f=>f.blockIds.some(id=>this.selected.has(id))),intent=district&&district.blockIds.length===selected.length?district.intent:selected[0]?effectiveFillIntent(this.project,selected[0].id):undefined;
    const conflicts=facilityPlanningConflicts(this.project,refs);
    this.sidebar.innerHTML=`<h2>街区与片区</h2><p>公共道路只读。设施先预留，普通建筑后填充；只在必要时安排内部通道。</p>${this.stale.size?`<p class="cb-block-warning">${this.stale.size} 个街区的来源发生变化，请局部刷新；原备注、分组和任务均保留。</p>`:''}
      <p>已选 ${selected.length} 个街区 ${district?`· ${esc(district.name)}`:''}</p>
      ${conflicts.map(c=>`<p class="cb-block-warning">${esc(c)}</p>`).join('')}
      ${selected.length?`<form data-block-form="intent"><label>填充方向<select name="type">${Object.entries(FILL_INTENTS).map(([id,label])=>`<option value="${id}" ${intent?.type===id?'selected':''}>${label}</option>`).join('')}</select></label><label>备注<textarea name="note" rows="3">${esc(intent?.note)}</textarea></label><button type="submit" class="primary">应用意图</button></form><form data-block-form="district"><label>片区名称<input name="name" value="${esc(district?.name??'新填充片区')}"></label><button type="submit">${district?'重新组合选中街区':'相邻街区组成片区'}</button></form>
      <div class="cb-actions-row"><button data-block-action="export" class="accent">导出 Agent 工程包</button><button data-block-action="remove-district">移出片区</button><button data-block-action="split-district">拆散片区</button>${selected.length===1?'<button data-block-action="edit">拖动边界</button>':''}<button data-block-action="delete-block" class="danger">删除规划区域</button></div>`:''}
      ${selected.slice(0,12).map(b=>{let space=this.spaceCache.get(b.id);if(!space){space=fillableSpace(this.project,b,refs);this.spaceCache.set(b.id,space);}const fs=refs.filter(f=>f.blockIds.includes(b.id));return `<section class="cb-card"><h3>${esc(b.name)}</h3><small>${esc(b.id)}</small><p>面积 ${(b.areaSqm/1e4).toFixed(2)} ha<br>区域设施占用约 ${(space.areaFacilitySqm/1e4).toFixed(2)} ha<br>剩余候选约 ${(space.estimatedAreaSqm/1e4).toFixed(2)} ha<br>点状设施 ${fs.filter(f=>f.geometryMode==='point').length} 个（不扣固定面积）</p><p>周边道路：${esc(b.boundarySources.roadIds.map(id=>this.project.roads.find(r=>r.id===id)?.name??id).join('、')||'手动边界')}</p><p>设施：${esc(fs.map(f=>`${f.name}（${f.geometryMode==='point'?'位置锚点':'区域排除'}）`).join('、')||'无')}</p>${b.conflictDetail?`<p class="cb-block-warning">${esc(b.conflictDetail)}</p>`:''}${b.conflictWithAuto?`<button data-block-action="keep" data-id="${esc(b.id)}">保留原边界</button><button data-block-action="redetect" data-id="${esc(b.id)}">按路网更新</button>`:''}</section>`;}).join('')}
      ${this.review?`<section class="cb-card"><h3>成果差异审查</h3><p>新增 ${this.review.result.changes.filter(c=>c.action==='add').length} · 修改 ${this.review.result.changes.filter(c=>c.action==='update').length} · 删除 ${this.review.result.changes.filter(c=>c.action==='delete').length}</p>${this.review.errors.map(e=>`<p class="cb-block-warning">${esc(e)}</p>`).join('')}${[...this.review.result.unmetRequirements,...this.review.result.questions].map(e=>`<p>${esc(e)}</p>`).join('')}${this.review.result.changes.slice(0,300).map(c=>`<label class="cb-block-check"><input type="checkbox" data-change-id="${esc(c.id)}" ${this.review!.selected.has(c.id)?'checked':''} ${this.review!.record.acceptedChangeIds.includes(c.id)?'disabled':''}>${esc(c.action)} ${esc(c.after?.label??c.objectId)}</label>`).join('')}<button data-block-action="accept-result" ${this.review.errors.length?'disabled':''}>接受选中项</button><button data-block-action="reject-result">拒绝本次成果</button></section>`:''}
      <h3>片区</h3>${this.state.districts.map(d=>`<button class="cb-block-row" data-block-action="select-district" data-id="${esc(d.id)}">${esc(d.name)} · ${d.blockIds.length} 街区</button>`).join('')}
      <h3>工程任务</h3><button data-block-action="import">导入成果 ZIP / JSON</button>${this.state.tasks.map(t=>`<section class="cb-card"><strong>${esc(t.task.taskName)}</strong><p>${esc(t.status)} · ${esc(t.id)}</p><button data-block-action="select-task" data-id="${esc(t.id)}">定位</button><button data-block-action="delete-task" data-id="${esc(t.id)}">删除任务</button></section>`).join('')}
      <p class="cb-hint">识别按当前视野的局部分区执行；大街区、开放边界或复杂立交区域可手动圈选。黄色控制点可拖动；右键/Esc 退出绘制。保存使用顶部按钮或 Ctrl+S。</p>`;
  }
  private applyForm(form:HTMLFormElement){try{const data=new FormData(form);if(form.dataset.blockForm==='intent')this.edit(()=>{const intent={type:String(data.get('type')) as FillIntent,note:String(data.get('note')??''),updatedAt:new Date().toISOString()};for(const id of this.selected)this.state.intents[id]=intent;this.state.districts=this.state.districts.map(d=>d.blockIds.every(id=>this.selected.has(id))?{...d,intent}:d);});else this.edit(()=>{createDistrict(this.project,[...this.selected],String(data.get('name')??''));});}catch(error){this.host.toast(String(error),true);}}
  private async action(action:string,target?:HTMLElement){
    try{
      if(action==='back'){this.host.close();return;}
      if(action==='save'){await this.host.save();return;}
      if(action==='undo'||action==='redo'){this.undo(action==='redo');return;}
      if(this.busy){this.host.toast('请等待当前分区识别完成，或返回道路模式取消。');return;}
      if(action==='detect'){await this.detect();return;}
      if(action==='polygon'||action==='lasso'){this.mode=action;this.draft=[];this.message=action==='polygon'?'点击圈定边界，Enter 完成，Esc 取消。':'按住鼠标绘制边界，松开后 Enter 完成。';this.repaint();return;}
      if(action==='finish'){let points=this.draft;if(points.length>200){const step=Math.ceil(points.length/200);points=points.filter((_,i)=>i%step===0);}const b=manualBlock(points);this.edit(()=>{this.project.cityBlocks=[...this.blocks(),b];});this.selected=new Set([b.id]);this.draft=[];this.mode='select';this.panel();this.repaint();return;}
      if(action==='edit'){this.mode=this.mode==='edit'?'select':'edit';this.message='拖动选中边界的黄色控制点；Esc 退出。';this.repaint();return;}
      if(action==='keep'){this.edit(()=>{this.project.cityBlocks=this.blocks().map(b=>b.id===target?.dataset.id?{...b,source:'manual',userEdited:true,conflictWithAuto:false,conflictDetail:undefined}:b);});return;}
      if(action==='redetect'){const b=this.blocks().find(b=>b.id===target?.dataset.id);if(b)await this.detect(b.region,b.id);return;}
      if(action==='delete-block'){this.edit(()=>{const ids=this.selected;this.project.cityBlocks=this.blocks().filter(b=>!ids.has(b.id));this.state.districts=this.state.districts.map(d=>({...d,blockIds:d.blockIds.filter(id=>!ids.has(id))})).filter(d=>d.blockIds.length);for(const id of ids)delete this.state.intents[id];});this.selected.clear();this.panel();return;}
      if(action==='remove-district'||action==='split-district'){this.edit(()=>{const affected=this.state.districts.filter(d=>d.blockIds.some(id=>this.selected.has(id)));for(const d of affected)for(const id of d.blockIds)this.state.intents[id]??=d.intent;this.state.districts=this.state.districts.map(d=>({...d,blockIds:action==='split-district'&&affected.includes(d)?[]:d.blockIds.filter(id=>!this.selected.has(id))})).filter(d=>d.blockIds.length);});return;}
      if(action==='select-district'||action==='select-task'){const entry=action==='select-district'?this.state.districts.find(d=>d.id===target?.dataset.id):this.state.tasks.find(t=>t.id===target?.dataset.id);if(entry){this.selected=new Set(entry.blockIds);const bs=this.blocks().filter(b=>this.selected.has(b.id));if(bs.length)this.host.camera.fit(boundsOf(bs.flatMap(b=>b.boundary)));this.panel();this.repaint();}return;}
      if(action==='delete-task'){this.edit(()=>{this.state.tasks=this.state.tasks.filter(t=>t.id!==target?.dataset.id);});if(this.review?.record.id===target?.dataset.id)this.review=undefined;this.panel();return;}
      if(action==='export'){
        const blocks=this.blocks().filter(b=>this.selected.has(b.id));if(!blocks.length)throw new Error('请先选择街区或片区。');if(blocks.some(b=>this.stale.has(b.id)||b.conflictWithAuto))throw new Error('选中街区边界已失效，请先局部刷新或明确保留人工边界。');
        const district=this.state.districts.find(d=>d.blockIds.length===blocks.length&&d.blockIds.every(id=>this.selected.has(id)));
        const {pkg,task}=await createBlockFillPackage(this.project,blocks.map(b=>b.id),district?.id);
        const {makeZip}=await import('../cityengineering/Archive');const bytes=makeZip(pkg.files);this.download(new Blob([new Uint8Array(bytes)],{type:'application/zip'}),`${task.id.replace(/:/g,'-')}.city-engineering.zip`);
        // Also offer a plain envelope, directly usable by protocol CLIs and result workflow.
        this.edit(()=>{this.state.tasks.push(task);});this.host.toast('已导出统一工程 ZIP；设施约束和内部交通限制均已包含。');return;
      }
      if(action==='import'){this.element.querySelector<HTMLInputElement>('input[type=file]')!.click();return;}
      if(action==='reject-result'){this.review=undefined;this.panel();this.repaint();return;}
      if(action==='accept-result'){await this.acceptResult();return;}
    }catch(error){this.host.toast(error instanceof Error?error.message:String(error),true);}
  }
  private download(blob:Blob,name:string){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  private async importResult(file:File){try{
    if(file.size>32*1024*1024)throw new Error('成果包过大，请按片区拆分至 32 MB 以下。');
    const {readEngineeringFiles}=await import('../cityengineering/Archive');
    const pkg:EngineeringPackage=await readEngineeringFiles([file]),report=await validatePackage(pkg,'result');if(!report.passed)throw new Error([...report.errors,...report.conflicts.map(c=>c.message)].join('\n'));
    const result=JSON.parse(pkg.files['result.json']!) as EngineeringResult,record=this.state.tasks.find(t=>t.id===result.taskId);if(!record)throw new Error('原街区任务不存在，请恢复原项目或重新导出。');
    const inspected=await inspectBlockFillResult(this.project,record,result);this.review={record,result,errors:inspected.errors,selected:new Set(result.changes.filter(c=>!record.acceptedChangeIds.includes(c.id)).map(c=>c.id))};this.panel();this.repaint();
  }catch(error){this.host.toast(String(error),true);}}
  private async acceptResult(){const review=this.review;if(!review)return;const record=this.state.tasks.find(t=>t.id===review.record.id);if(!record)throw new Error('原任务已删除。');const report=await inspectBlockFillResult(this.project,record,review.result);if(report.errors.length)throw new Error(report.errors.join('\n'));
    const selected=review.result.changes.filter(c=>review.selected.has(c.id)&&!record.acceptedChangeIds.includes(c.id));if(!selected.length)throw new Error('请选择尚未接受的变更。');
    const accepted=new Set([...record.acceptedChangeIds,...selected.map(c=>c.id)]);
    for(const c of selected)if(c.dependencies.some(id=>!accepted.has(id)))throw new Error(`请一并接受依赖项：${c.id}`);
    this.edit(()=>{this.state.assets=[...this.state.assets,...selected.map(c=>c.after!)];this.state.tasks=this.state.tasks.map(t=>t.id===record.id?{...t,status:accepted.size===review.result.changes.length?'accepted':'partial',acceptedChangeIds:[...accepted],receipts:[...(t.receipts??[]),{at:new Date().toISOString(),resultId:review.result.resultId,changeIds:selected.map(c=>c.id),outputVersion:review.result.output.mapVersion,outputHash:review.result.output.mapHash}]}:t);});
    this.review=undefined;this.panel();this.repaint();this.host.toast('选中成果已保存到独立街区规划层，可撤销。');
  }
  private async detect(region?:BlockBounds,acceptChanged?:string){
    if(this.busy)return;this.busy=true;this.repaint();const project=this.project;
    const view=region??this.host.camera.viewBounds(),cx=(view.minX+view.maxX)/2,cz=(view.minZ+view.maxZ)/2;
    // Bound each user request; the rest of the city is never silently scanned.
    const area={minX:Math.max(view.minX,cx-2000),maxX:Math.min(view.maxX,cx+2000),minZ:Math.max(view.minZ,cz-2000),maxZ:Math.min(view.maxZ,cz+2000)};
    try{
      const stamps=sourceStamps(project),before=this.capture();let blocks=[...this.blocks()];
      const oldCache=project.blockDetectionCache,blockSources={...oldCache?.blockSources};
      const scans=[...(oldCache?.scans??[])];
      for(let x=area.minX;x<area.maxX;x+=2000)for(let z=area.minZ;z<area.maxZ;z+=2000){
        if(this.closed)return;const tile={minX:x,maxX:Math.min(area.maxX,x+2000),minZ:z,maxZ:Math.min(area.maxZ,z+2000)};
        const context=detectionContext(project,tile),result=await this.workerDetect(context,tile);
        if(this.closed)return;
        // Reconcile on the small detached arrays; never mutate the live city until commit.
        const scope={...context,cityBlocks:blocks,blockAssignments:project.blockAssignments,blockPlanning:project.blockPlanning};
        if(acceptChanged)scope.cityBlocks=blocks.map(b=>b.id===acceptChanged?{...b,userEdited:false,locked:false,source:'auto' as const}:b);
        // Reuse stable-ID and user intent reconciliation with worker-produced geometry.
        const reconciled=this.reconcile(scope,result,tile);blocks=reconciled;
        for(const b of blocks)if(b.centroid.x>=tile.minX&&b.centroid.x<=tile.maxX&&b.centroid.z>=tile.minZ&&b.centroid.z<=tile.maxZ&&!b.conflictWithAuto)blockSources[b.id]=blockSourceHash(b,stamps);
        scans.push({region:tile,at:new Date().toISOString()});
      }
      this.edit(()=>{this.project.cityBlocks=blocks;this.project.blockDetectionCache={schemaVersion:1,sources:stamps,blockSources,scans:scans.slice(-256)};});
      // The atomic edit captured exactly the same state; keep only one small undo entry.
      this.history[this.history.length-1]=before;this.stale=staleBlockIds(project,stamps);
      this.message='当前区域识别完成。未闭合区域不会补路；可圈选补充。';this.panel();
    }catch(error){if(!this.closed)this.host.toast(String(error),true);}finally{this.busy=false;this.repaint();}
  }
  private reconcile(project:CityProject,detected:CityBlock[],region:BlockBounds):CityBlock[]{
    // Supply the result via a shallow projection: detector supports precomputed faces.
    syncDetectedBlocks(project,{region,detected});return project.cityBlocks??[];
  }
  private workerDetect(project:CityProject,region:BlockBounds):Promise<CityBlock[]>{
    return new Promise((resolve,reject)=>{
      this.workerReject=reject;this.worker=new Worker(new URL('./BlockDetection.worker.ts',import.meta.url),{type:'module'});
      this.worker.onmessage=(event:MessageEvent<{blocks?:CityBlock[];error?:string}>)=>{this.worker?.terminate();this.worker=undefined;this.workerReject=undefined;if(event.data.error)reject(new Error(event.data.error));else resolve(event.data.blocks??[]);};
      this.worker.onerror=event=>{this.worker?.terminate();this.worker=undefined;this.workerReject=undefined;reject(new Error(event.message||'后台识别失败，请缩小范围重试。'));};
      this.worker.postMessage({project,region});
    });
  }
  dispose(){this.closed=true;this.abort.abort();this.observer.disconnect();this.worker?.terminate();this.workerReject?.(new Error('已退出街区模式。'));if(this.frame)cancelAnimationFrame(this.frame);this.canvas.width=1;this.canvas.height=1;this.spaceCache.clear();this.roadBounds.clear();this.roadLines.clear();this.refsCache=undefined;this.history=[];this.future=[];this.element.parentElement?.classList.remove('cb-block-mode');this.element.remove();}
}
