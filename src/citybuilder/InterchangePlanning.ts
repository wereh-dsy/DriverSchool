import referenceCatalog from './InterchangeReferenceCatalog.json';
import type { CityProject, Point, RegionSelection } from './types';
import type { InterchangePlan, InterchangePresetId, PlanningPort, RampReference, TravelDirection } from './InterchangeTypes';
import { clipPolyline, planId } from './PlanningGeometry';
import { heightAt, nearestT, planarRoadSample, pointOnRoadAt, tangentAt } from './geometry';
import { createConnectionPort, createEngineeringTask, projectDesignDigest } from './EngineeringTasks';
import { compassBearingFromVector, formatPortLabel, planMatchesCrossing } from './RoadDirections';

export interface InterchangePreset {
 name:string;scene:string;organization:string;hint:string;referenceId?:string;legacy?:boolean;
}
// User supplied references are the visual source of truth; legacy IDs remain readable in saved plans.
export const INTERCHANGE_PRESETS: Record<InterchangePresetId,InterchangePreset> = {
 'asymmetric-cloverleaf':{name:'异性苜蓿叶',scene:'参考图 1 · 斜交道路、非对称回环',organization:'按原图组织非对称回环和直接转向，结合实际交角和方向调整',hint:'以用户提供的图 1 为布局参考，保留非对称回环组织；不得替换成四象限完全对称苜蓿叶。',referenceId:'interchange-reference:asymmetric-cloverleaf'},
 turbine:{name:'涡轮',scene:'参考图 2 · 四向旋转式转向组织',organization:'参考涡轮式连续旋转的半定向转向，核查方向和分层',hint:'以图 2 的涡轮式转向为参考，读取图中箭头和上下跨关系，避免画成苜蓿叶回环。',referenceId:'interchange-reference:turbine'},
 'trumpet':{name:'喇叭',scene:'参考图 3 · 三臂接入及两种镜像布置',organization:'三臂汇入分出、回环与直接转向，图中两个镜像方案择优',hint:'图 3 同时给出两种镜像喇叭方案；根据真实道路进口和出口选取镜像，不要把两套图同时叠加施工。',referenceId:'interchange-reference:trumpet'},
 'single-trumpet-t':{name:'单喇叭 + 地方 T 字交汇',scene:'高速出入口方案 A · 高速侧喇叭互通经收费站接入地方道路 T 字口',organization:'高速侧喇叭集散交通，经连接线及集中收费站，在地方道路端采用 T 字平交/信号衔接',hint:'高速主线严禁直接平交；普通 T 字连接只允许设在地方道路连接端，收费广场和渐变段由 Agent 细化。',referenceId:'interchange-reference:trumpet'},
 'double-trumpet':{name:'双喇叭互通（自选高速/地方喇叭位置）',scene:'高速出入口方案 · 高速侧与普通/快速路侧双喇叭全立体衔接',organization:'用户在高速与普通/快速路上分别指定两处喇叭位置，中间通过连接线与集中收费站实现全立体转换',hint:'高速与地方侧分别在用户指定站位设喇叭立交，两侧均保持主线连续通行，中间连接线设独立集中收费站。',referenceId:'interchange-reference:trumpet'},
 'trumpet-to-branch-end':{name:'高速喇叭 + 接入城市支路末端',scene:'高速出入口方案 · 高速喇叭匝道/连接线接入用户自建支路末端',organization:'高速侧在用户指定位置设喇叭互通，经收费广场将全部进出匝道统一接入用户指定的城市支路末端（兼容用户自建的 T 字口、环岛或自由支路）',hint:'地方端由用户自行建设支路及上游平交/T字口/环岛；Agent 从高速侧指定喇叭位置引出连接线与收费广场，严格衔接至用户指定的支路末端。',referenceId:'interchange-reference:trumpet'},
 'single-trumpet-roundabout':{name:'单喇叭 + 地方道路环岛（兼容旧版）',scene:'高速出入口旧版方案 · 兼容接入支路末端/环岛',organization:'高速侧喇叭 + 连接线 + 集中收费站 + 地方道路端独立环形交叉口（环岛对象与立交通过 ID 关联）',hint:'地方端环岛为独立复合路口对象（逆时针通行），不得直接接入封闭高速主线，由 Agent 统筹喇叭匝道、收费广场与环岛工程。',referenceId:'interchange-reference:trumpet'},
 diamond:{name:'菱形',scene:'参考图 4 · 快速路与横向城市道路',organization:'上下匝道接横向道路，保持图示菱形组织并设计受控连接',hint:'以图 4 为菱形立交参考；核查匝道末端是否需要平交与信号控制，不得把所有转向强行做成全定向互通。',referenceId:'interchange-reference:diamond'},
 cloverleaf:{name:'苜蓿叶',scene:'参考图 5 · 四象限回环与外侧匝道',organization:'四象限回环承担相应转向，外侧直接转向，关注交织',hint:'以图 5 的四象限回环和外侧匝道为参考，读取转向箭头，核查交织及集散道需求。',referenceId:'interchange-reference:cloverleaf'},
 x:{name:'x型',scene:'参考图 6 · 交叉的半定向转向',organization:'按图示交叉曲线组织转向与上下跨，避免中心同层相交',hint:'以图 6 的 X 型转向组织为参考，明确匝道交叉的层位；二维线相交不代表建立交通连接。',referenceId:'interchange-reference:x'},
 'four-point-star':{name:'四芒星',scene:'参考图 7 · 四星式定向匝道',organization:'按四星式图示组织定向或半定向转向，保持合理切线与分层',hint:'用户将图 7 命名为四芒星，图内标题为四星式立交示意；两者指本附件。以原图组织转向，不用此前简笔示意替代。',referenceId:'interchange-reference:four-point-star'},
 'partial-cloverleaf':{name:'部分苜蓿叶（旧预设）',scene:'旧项目兼容',organization:'按已有方向需求与工程备注设计',hint:'这是旧项目预设；本轮七图没有与该旧 ID 强制一一映射。可参考图 1 比较，但不得擅自覆盖用户原方向需求。',legacy:true},
 directional:{name:'定向互通（旧预设）',scene:'旧项目兼容',organization:'按已有有向交通需求设计',hint:'按既有方向需求设计；所附七图用于比较，未经用户选择不要擅自改为某一新类型。',legacy:true},
 multilevel:{name:'多层复杂互通（旧预设）',scene:'旧项目兼容',organization:'层数和转向由工程约束确定',hint:'按原任务的空间与方向需求统筹多层互通，附图作为软参考。',legacy:true},
 y:{name:'Y 形互通（旧预设）',scene:'旧项目兼容',organization:'按原三臂道路实际方向设计',hint:'保留旧 Y 形互通意图；不要将其自动改名为喇叭形。',legacy:true},
};
export const MOVEMENT_LABELS={existing:'已有连接',reference:'已指定参考线',preset:'由预设补全',disabled:'明确禁用',undecided:'尚未决定'};
export function presetDiagram(id:InterchangePresetId):string {
 const reference=referenceCatalog.references.find(r=>r.id===id);
 return reference?`<img src="${reference.asset}" alt="${reference.name}用户原始参考图" loading="lazy" width="${reference.width}" height="${reference.height}">`:'<span>旧预设保留，暂无对应用户原图</span>';
}
const directions=(direction?:string):TravelDirection[]=>direction==='forward'?['forward']:direction==='reverse'?['reverse']:['forward','reverse'];
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.z-b.z);
export function portAt(project:CityProject,roadId:string,t:number,direction:TravelDirection,role:'entry'|'exit'):PlanningPort {
 const road=project.roads.find(r=>r.id===roadId);if(!road||!directions(road.travelDirection).includes(direction))throw new Error('道路或行驶方向无效。');
 const p=pointOnRoadAt(road,t),v=tangentAt(road,t),sign=direction==='forward'?1:-1;
 return {id:`${roadId}:${direction}:${role}:${Math.round(t*100000)}`,roadId,t,direction,role,position:{...p,y:p.y+heightAt(project,road,t)},tangent:{x:v.x*sign,z:v.z*sign},valid:true};
}
interface MovementGraph {
  roadsById: Map<string, CityProject['roads'][number]>;
  roadsByParent: Map<string, CityProject['roads'][number][]>;
  arcs: Map<string, string[]>;
}
function buildMovementGraph(project: CityProject, region?: RegionSelection): MovementGraph {
  const roadsById = new Map<string, CityProject['roads'][number]>();
  const roadsByParent = new Map<string, CityProject['roads'][number][]>();
  for (const r of project.roads) {
    roadsById.set(r.id, r);
    const key = r.parentRoadId ?? r.id;
    const list = roadsByParent.get(key) ?? [];
    list.push(r);
    roadsByParent.set(key, list);
  }
  const allowed = region ? new Set(project.roads.filter(r => clipPolyline(planarRoadSample(r).points, region.boundary).length).map(r => r.id)) : undefined;
  const arcs = new Map<string, string[]>();
  const add = (a: string, b: string) => { const list = arcs.get(a) ?? []; list.push(b); arcs.set(a, list); };
  for (const c of project.connections) {
    if (!c.explicit) continue;
    for (const [a, b, ae, be] of [[c.fromRoadId, c.toRoadId, c.fromEnd, c.toEnd], [c.toRoadId, c.fromRoadId, c.toEnd, c.fromEnd]] as const) {
      const ra = roadsById.get(a), rb = roadsById.get(b);
      if (!ra || !rb || (allowed && (!allowed.has(ra.id) || !allowed.has(rb.id)))) continue;
      const da = ae === 'end' ? 'forward' : 'reverse', db = be === 'start' ? 'forward' : 'reverse';
      if (directions(ra.travelDirection).includes(da) && directions(rb.travelDirection).includes(db)) add(`${a}:${da}`, `${b}:${db}`);
    }
  }
  for (const j of project.junctions) {
    for (const lane of j.laneConnections) {
      if (lane.unresolved || lane.points.length < 2) continue;
      const ra = roadsById.get(lane.fromRoadId), rb = roadsById.get(lane.toRoadId);
      if (!ra || !rb || (allowed && (!allowed.has(ra.id) || !allowed.has(rb.id)))) continue;
      const a = tangentAt(ra, lane.fromT), b = tangentAt(rb, lane.toT), p = lane.points;
      const da = a.x * (p[1]!.x - p[0]!.x) + a.z * (p[1]!.z - p[0]!.z) >= 0 ? 'forward' : 'reverse';
      const db = b.x * (p.at(-1)!.x - p.at(-2)!.x) + b.z * (p.at(-1)!.z - p.at(-2)!.z) >= 0 ? 'forward' : 'reverse';
      add(`${ra.id}:${da}`, `${rb.id}:${db}`);
    }
  }
  return { roadsById, roadsByParent, arcs };
}
function resolvePortInGraph(project: CityProject, graph: MovementGraph, port: PlanningPort): PlanningPort | undefined {
  const candidates = graph.roadsByParent.get(port.roadId) ?? [];
  const exact = graph.roadsById.get(port.roadId);
  const pool = exact && !candidates.includes(exact) ? [exact, ...candidates] : candidates;
  for (const road of pool) {
    if (!directions(road.travelDirection).includes(port.direction)) continue;
    const near = nearestT(road, port.position), v = tangentAt(road, near.t), sign = port.direction === 'forward' ? 1 : -1;
    if (near.distance < 1 && Math.abs(near.point.y + heightAt(project, road, near.t) - port.position.y) < 1.2 && v.x * sign * port.tangent.x + v.z * sign * port.tangent.z > .5) {
      return { ...port, roadId: road.id, t: near.t };
    }
  }
  return undefined;
}
function hasMovementConnectionInGraph(graph: MovementGraph, from: PlanningPort, to: PlanningPort): boolean {
  if (from.roadId === to.roadId && from.direction === to.direction) return from.direction === 'forward' ? from.t < to.t : from.t > to.t;
  const target = `${to.roadId}:${to.direction}`, seen = new Set<string>(), queue = [`${from.roadId}:${from.direction}`];
  for (let head = 0; head < queue.length; head++) {
    const key = queue[head]!;
    if (key === target) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const next of graph.arcs.get(key) ?? []) if (!seen.has(next)) queue.push(next);
  }
  return false;
}
export function hasMovementConnection(project:CityProject,from:PlanningPort,to:PlanningPort,region?:RegionSelection):boolean {
 const graph = buildMovementGraph(project, region);
 const a = resolvePortInGraph(project, graph, from), b = resolvePortInGraph(project, graph, to);
 if (!a || !b) return false;
 return hasMovementConnectionInGraph(graph, a, b);
}
export function refreshInterchange(project:CityProject,plan:InterchangePlan):void {
 if(plan.roadIds.length>12)throw new Error('请将局部方向规划控制在 12 条逻辑道路内；更大范围使用区域 Agent 任务。');
 const oldPorts=new Map(plan.ports.map(p=>[p.id,p])),old=new Map(plan.movements.map(m=>[m.id,m])), ports:PlanningPort[]=[];
 const graph=buildMovementGraph(project,plan.region);
 for(const road of project.roads.filter(r=>plan.roadIds.includes(r.id))) {
  const parts=clipPolyline(planarRoadSample(road).points,plan.region.boundary);
  for(const part of parts){if(part.length<2)continue;const a=nearestT(road,part[0]!).t,b=nearestT(road,part.at(-1)!).t;
   for(const direction of directions(road.travelDirection)){ports.push(portAt(project,road.id,direction==='forward'?a:b,direction,'entry'),portAt(project,road.id,direction==='forward'?b:a,direction,'exit'));}
  }
 }
 plan.ports=ports;
 const resolvedPorts = new Map<string, PlanningPort | undefined>();
 for (const p of ports) resolvedPorts.set(p.id, resolvePortInGraph(project, graph, p));
 // Preserve orphan movements and user references so a removed/changed interface can be repaired.
 const movements=[];
 for(const from of ports.filter(p=>p.role==='entry'))for(const to of ports.filter(p=>p.role==='exit')){
  if(from.roadId===to.roadId&&(from.direction!==to.direction||(from.direction==='forward'?from.t>=to.t:from.t<=to.t)))continue;
  const resolvedFrom = resolvedPorts.get(from.id), resolvedTo = resolvedPorts.get(to.id);
  const id=`movement:${from.id}>${to.id}`,existing=Boolean(resolvedFrom&&resolvedTo&&hasMovementConnectionInGraph(graph,resolvedFrom,resolvedTo)),previous=old.get(id);
  const reference=plan.references.find(r=>r.movementId===id&&!r.invalid);
  const disabled=previous?.disabled??false;
  movements.push({id,fromPortId:reference?.source.id??from.id,toPortId:reference?.target.id??to.id,continuous:from.roadId===to.roadId,disabled,referencePathId:reference?.id,
   unplanned:previous?.unplanned,status:disabled?'disabled' as const:existing?'existing' as const:reference?'reference' as const:!previous?.unplanned&&plan.completion==='preset'&&plan.presetId?'preset' as const:'undecided' as const});
 }
 for(const m of old.values())if(!movements.some(n=>n.id===m.id)&&(m.disabled||plan.references.some(r=>r.movementId===m.id)))movements.push(m);
 for(const reference of plan.references)for(const port of [reference.source,reference.target])if(!plan.ports.some(p=>p.id===port.id))plan.ports.push(structuredClone(port));
 for(const movement of movements)for(const id of [movement.fromPortId,movement.toPortId])if(!plan.ports.some(p=>p.id===id)&&oldPorts.has(id))plan.ports.push({...structuredClone(oldPorts.get(id)!),valid:false});
 plan.movements=movements;
 for(const reference of plan.references){reference.invalid=undefined;
  for(const port of [reference.source,reference.target]){
   const road=project.roads.find(r=>r.id===port.roadId);port.valid=true;
   if(!road||!directions(road.travelDirection).includes(port.direction)||distance(pointOnRoadAt(road,port.t),port.position)>3||Math.abs(pointOnRoadAt(road,port.t).y+heightAt(project,road,port.t)-port.position.y)>1.2){port.valid=false;reference.invalid='接口已变化，请重新绑定；原参考线保留。';break;}
  }
 }
 for(const m of plan.movements)if(m.status==='reference'&&plan.references.find(r=>r.id===m.referencePathId)?.invalid)m.status='undecided';
}
export function createInterchange(project:CityProject,region:RegionSelection,roadIds?:string[]):InterchangePlan {
 project.interchangePlans??=[];project.planningVersion=1;
 const selected=project.roads.filter(r=>(!roadIds?.length||roadIds.includes(r.id))&&clipPolyline(planarRoadSample(r).points,region.boundary).length);
 if(selected.length>12)throw new Error('当前区域超过 12 条逻辑道路，请缩小局部规划区域，或使用区域 Agent 任务。');
 const plan:InterchangePlan={schemaVersion:1,id:planId('interchange'),name:'立交方向规划',region:structuredClone(region),roadIds:selected.map(r=>r.id),ports:[],movements:[],nodes:[],edges:[],references:[],completion:'custom',note:'',taskIds:[]};
 refreshInterchange(project,plan);project.interchangePlans.push(plan);return plan;
}
export function simplifyReference(points:Point[],epsilon=2):Point[]{
 if(points.length<=2)return points.map(p=>({...p,y:0}));
 const a=points[0]!,b=points.at(-1)!,dx=b.x-a.x,dz=b.z-a.z,length=dx*dx+dz*dz;
 let index=0,max=epsilon;
 for(let i=1;i<points.length-1;i++){const p=points[i]!,t=length?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/length)):0,d=Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz);if(d>max){max=d;index=i;}}
 return index?[...simplifyReference(points.slice(0,index+1),epsilon).slice(0,-1),...simplifyReference(points.slice(index),epsilon)]:[{...a,y:0},{...b,y:0}];
}
function node(plan:InterchangePlan,point:Point):string{const id=planId('ref-node');plan.nodes.push({id,point:{...point,y:0}});return id;}
function edge(plan:InterchangePlan,points:Point[],from?:string,to?:string):string{const id=planId('ref-edge');plan.edges.push({id,from:from??node(plan,points[0]!),to:to??node(plan,points.at(-1)!),points:simplifyReference(points)});return id;}
export function referencePoints(plan:InterchangePlan,reference:RampReference):Point[]{return reference.edgeIds.flatMap((id,i)=>{const e=plan.edges.find(e=>e.id===id);return e?(i?e.points.slice(1):e.points):[];});}
export function addReference(project:CityProject,plan:InterchangePlan,source:PlanningPort,target:PlanningPort,points:Point[],sharedPrefix:string[]=[],sharedSuffix:string[]=[]):RampReference {
 if(source.role!=='entry'||target.role!=='exit'||!points.length)throw new Error('请指定进口、出口与参考轨迹。');
 const from=portAt(project,source.roadId,source.t,source.direction,'entry'),to=portAt(project,target.roadId,target.t,target.direction,'exit');
 let movement=plan.movements.find(m=>plan.ports.find(p=>p.id===m.fromPortId)?.roadId===source.roadId&&plan.ports.find(p=>p.id===m.fromPortId)?.direction===source.direction&&plan.ports.find(p=>p.id===m.toPortId)?.roadId===target.roadId&&plan.ports.find(p=>p.id===m.toPortId)?.direction===target.direction);
 if(!movement){plan.ports.push(from,to);movement={id:planId('movement'),fromPortId:from.id,toPortId:to.id,status:'undecided',continuous:false,disabled:false};plan.movements.push(movement);}
 if(movement.disabled)throw new Error('该交通方向已禁用，请先启用。');
 if(movement.status==='existing')throw new Error('此方向已有实际连接，不应重复规划匝道。');
 const previous=plan.references.find(r=>r.movementId===movement!.id);if(previous)deleteReference(plan,previous.id);
 const prefix=sharedPrefix.at(-1),suffix=sharedSuffix[0],p=prefix?plan.edges.find(e=>e.id===prefix):undefined,q=suffix?plan.edges.find(e=>e.id===suffix):undefined;
 const path=[p?.points.at(-1)??from.position,...points,q?.points[0]??to.position];
 const id=planId('reference'),middle=edge(plan,path,p?.to,q?.from);
 const result:RampReference={id,movementId:movement.id,source:structuredClone(from),target:structuredClone(to),edgeIds:[...sharedPrefix,middle,...sharedSuffix]};
 plan.references.push(result);for(const port of [from,to])if(!plan.ports.some(p=>p.id===port.id))plan.ports.push(structuredClone(port));movement.fromPortId=from.id;movement.toPortId=to.id;movement.status='reference';movement.unplanned=false;movement.referencePathId=id;return result;
}
export function splitReferenceEdge(plan:InterchangePlan,edgeId:string,t:number):{before:string;after:string}{
 const source=plan.edges.find(e=>e.id===edgeId);if(!source)throw new Error('参考线不存在。');
 const sample={controls:source.points.map(p=>({...p,mode:'corner' as const,strength:.65}))},p=pointOnRoadAt(sample as import('./types').RoadPath,t);
 let total=0;const lengths=[0];for(let i=1;i<source.points.length;i++){total+=distance(source.points[i-1]!,source.points[i]!);lengths.push(total);}
 const index=Math.max(1,lengths.findIndex(v=>v>=t*total)),join=node(plan,p);
 const before=edge(plan,[...source.points.slice(0,index),p],source.from,join),after=edge(plan,[p,...source.points.slice(index)],join,source.to);
 for(const ref of plan.references)ref.edgeIds=ref.edgeIds.flatMap(id=>id===edgeId?[before,after]:[id]);
 plan.edges=plan.edges.filter(e=>e.id!==edgeId);return{before,after};
}
export function renameInterchange(plan:InterchangePlan,name:string,project?:CityProject):string {
 const next=name.trim()||'未命名立交';
 plan.name=next;
 if(project){for(const t of project.agentTasks)if(t.interchangePlanId===plan.id||plan.taskIds.includes(t.id))t.title=next;}
 return next;
}
export function isEmptyInterchangePlan(plan:InterchangePlan,project?:CityProject):boolean {
 const hasReferences=(plan.references?.length??0)>0;
 const hasPreset=Boolean(plan.presetId)||plan.completion==='preset';
 const hasDisabled=(plan.movements??[]).some(m=>m.disabled);
 const hasNote=Boolean(plan.note?.trim());
 const hasTasks=project?(plan.taskIds??[]).some(id=>project.agentTasks.some(t=>t.id===id)):(plan.taskIds?.length??0)>0;
 const hasUserIntent=plan.planningIntent?.source==='user'&&plan.planningIntent.mode==='agent_design';
 const hasConnector=Boolean(plan.highwayConnector);
 return !hasReferences&&!hasPreset&&!hasDisabled&&!hasNote&&!hasTasks&&!hasUserIntent&&!hasConnector;
}
export function deleteInterchangePlan(project:CityProject,planIdToRemove:string):boolean {
 const list=project.interchangePlans??[];
 const plan=list.find(p=>p.id===planIdToRemove);
 if(!plan)return false;
 project.interchangePlans=list.filter(p=>p.id!==planIdToRemove);
 for(const task of project.agentTasks){
  if(task.interchangePlanId===planIdToRemove)task.interchangePlanId=undefined;
 }
 const remaining=project.interchangePlans;
 for(const c of project.crossings){
  if(c.relation==='agent'&&planMatchesCrossing(plan,c)){
   const coveredByOther=remaining.some(p=>planMatchesCrossing(p,c));
   if(!coveredByOther){c.decision='pending';c.relation='same';c.kind='same-level';c.elevationResolved=false;}
  }
 }
 return true;
}
export function pruneEmptyInterchangePlans(project:CityProject,preserveIds?:ReadonlySet<string>):string[] {
 const list=project.interchangePlans??[];
 const removed:string[]=[];
 for(const plan of [...list]){
  if(preserveIds?.has(plan.id))continue;
  if(isEmptyInterchangePlan(plan,project)){
   if(deleteInterchangePlan(project,plan.id))removed.push(plan.id);
  }
 }
 return removed;
}
export function clearInterchangeMovement(project:CityProject,plan:InterchangePlan,movementId:string):boolean {
 const movement=plan.movements.find(m=>m.id===movementId);
 if(!movement)return false;
 if(movement.referencePathId)deleteReference(plan,movement.referencePathId);
 movement.disabled=false;
 movement.referencePathId=undefined;
 movement.unplanned=true;
 movement.status='undecided';
 refreshInterchange(project,plan);
 return true;
}
export function deleteReference(plan:InterchangePlan,id:string):void{
 const reference=plan.references.find(r=>r.id===id);if(!reference)return;plan.references=plan.references.filter(r=>r.id!==id);
 const movement=plan.movements.find(m=>m.id===reference.movementId);if(movement){movement.referencePathId=undefined;movement.unplanned=true;movement.status=movement.disabled?'disabled':'undecided';}
 const used=new Set(plan.references.flatMap(r=>r.edgeIds));plan.edges=plan.edges.filter(e=>used.has(e.id));const nodes=new Set(plan.edges.flatMap(e=>[e.from,e.to]));plan.nodes=plan.nodes.filter(n=>nodes.has(n.id));
}
export function rebindReference(project:CityProject,plan:InterchangePlan,id:string,source:PlanningPort,target:PlanningPort):void {
 const ref=plan.references.find(r=>r.id===id);if(!ref)throw new Error('参考线不存在。');
 // Detach only this route when endpoints change; retain its original interior trace.
 const points=referencePoints(plan,ref).map(p=>({...p}));
 if(points.length<2)throw new Error('参考轨迹不完整。');points[0]={...source.position,y:0};points[points.length-1]={...target.position,y:0};
 const result=addReference(project,plan,source,target,points.slice(1,-1).length?points.slice(1,-1):[points[0]!]);
 if(result.id!==id){const old=plan.references.find(r=>r.id===id);if(old)deleteReference(plan,id);result.id=id;const movement=plan.movements.find(m=>m.id===result.movementId);if(movement)movement.referencePathId=id;}
}
export function interchangeInstructions(plan:InterchangePlan,project?:CityProject):string {
 const portDesc=(id:string)=>{
  const port=plan.ports.find(p=>p.id===id);
  if(!port)return id;
  const bearing=compassBearingFromVector(port.tangent.x,port.tangent.z);
  const label=project?formatPortLabel(project,port):`${port.roadId} · ${bearing}`;
  return `${label} [id=${port.id}, vec=(${port.tangent.x.toFixed(3)},${port.tangent.z.toFixed(3)})]`;
 };
 const sections=Object.keys(MOVEMENT_LABELS).map(status=>`## ${MOVEMENT_LABELS[status as keyof typeof MOVEMENT_LABELS]}\n`+plan.movements.filter(m=>m.status===status).map(m=>`- ${m.id}：${portDesc(m.fromPortId)} → ${portDesc(m.toPortId)}`).join('\n'));
 const connectorSection=plan.highwayConnector?(()=>{
  const hc=plan.highwayConnector;
  const hwAnchor=hc.highwayAnchor?`；高速侧喇叭位置：${hc.highwayAnchor.roadId} @ ${(hc.highwayAnchor.t*100).toFixed(1)}% (${hc.highwayAnchor.point.x.toFixed(1)}, ${hc.highwayAnchor.point.z.toFixed(1)})`:'';
  const locAnchor=hc.localAnchor?`；地方侧喇叭位置：${hc.localAnchor.roadId} @ ${(hc.localAnchor.t*100).toFixed(1)}% (${hc.localAnchor.point.x.toFixed(1)}, ${hc.localAnchor.point.z.toFixed(1)})`:'';
  const brAnchor=hc.branchEndpoint?`；接入支路末端：${hc.branchEndpoint.roadId} (${hc.branchEndpoint.end}) (${hc.branchEndpoint.point.x.toFixed(1)}, ${hc.branchEndpoint.point.z.toFixed(1)})${hc.branchEndpoint.connectedKind?` [支路连接类型:${hc.branchEndpoint.connectedKind}]`:''}`:'';
  return `\n## 高速出入口组合互通\n方案类型：${hc.kind}；高速主线：${hc.highwayRoadIds.join(', ')}；地方道路：${hc.localRoadIds.join(', ')}${hwAnchor}${locAnchor}${brAnchor}；地方端接入形式：${hc.localEndpointKind??'无'}；关联收费站 ID：${hc.tollPlazaId??'无'}；关联环岛 ID：${hc.roundaboutId??'无'}。${hc.connectorNotes??''}\n`;
 })():'';
 const tollPlaza=project&&plan.highwayConnector?.tollPlazaId?project.tollPlazas?.find(t=>t.id===plan.highwayConnector?.tollPlazaId):undefined;
 const tollSection=tollPlaza?`\n## 关联收费站规划（${tollPlaza.name} [${tollPlaza.id}]）\n模式：${tollPlaza.tollMode==='free'?'免费放行':'收费站'}；位置：(${tollPlaza.position.x.toFixed(1)}, ${tollPlaza.position.z.toFixed(1)})；入口收费车道：${tollPlaza.entryLanes.totalLanes} 条${tollPlaza.entryLanes.advancedEnabled?`（ETC专用 ${tollPlaza.entryLanes.etcOnlyLanes??0} / 混合 ${tollPlaza.entryLanes.etcMtcMixedLanes??0}）`:''}；出口收费车道：${tollPlaza.exitLanes.totalLanes} 条${tollPlaza.exitLanes.advancedEnabled?`（ETC专用 ${tollPlaza.exitLanes.etcOnlyLanes??0} / 混合 ${tollPlaza.exitLanes.etcMtcMixedLanes??0}）`:''}。由 Agent 建设收费广场展开与收束、收费岛与 ETC 门架，保持连接线原有普通车道数。\n`:'';
 return `# 立交设计意图\n${plan.name}\n预设：${plan.presetId?INTERCHANGE_PRESETS[plan.presetId].name:'无'}；完成模式：${plan.completion==='custom'?'完全自定义，仅实现参考线明确指定方向':'按预设补全剩余方向'}。\n${plan.presetId?INTERCHANGE_PRESETS[plan.presetId].hint:''}${connectorSection}${tollSection}\n\n## 用户原始参考图\n本任务随附用户提供的全部七张原始 PNG，名称、顺序、来源及文件指纹见 interchange-reference-catalog.json。所选类型：${plan.presetId?INTERCHANGE_PRESETS[plan.presetId].name:'完全自定义，未指定预设'}。${plan.presetId&&INTERCHANGE_PRESETS[plan.presetId].referenceId?'优先参考 '+INTERCHANGE_PRESETS[plan.presetId].referenceId+'。':'未明确选择的图只用于辅助比较，不得自动套用。'} 图片为布局软参考，不是精确尺寸、车道或标高；不得替代实际有向接口、禁用方向及手绘参考线。\n${sections.join('\n\n')}\n## 硬约束\n工程范围、起终点道路及实际行驶方向、显式分叉汇入、禁用方向及已有连接不得更改。不得补回禁用方向，不得重复生成已有或参考线覆盖的连接。共享 ReferenceEdge 表示共用有向路径；二维相交不表示连通。\n## 软约束\n曲线形状、长度、预设几何和 Builder 估算高程可以为工程合理性调整；遇到硬约束冲突必须报告。实际匝道、高程过渡、桥隧、车道和设施由 Agent 设计，以变更补丁返回供用户审查。\n${plan.note}`;
}
export function createInterchangeTask(project:CityProject,plan:InterchangePlan):import('./types').AgentTask{
 refreshInterchange(project,plan);if(plan.references.some(r=>r.invalid))throw new Error('参考线含失效接口，请重新绑定后再导出。');
 const relevant=plan.movements.filter(m=>m.status==='reference'||m.status==='preset');
 if(!relevant.length)throw new Error('请先绘制参考线或选择预设补全所需方向。');
 const ids=[...new Set(relevant.flatMap(m=>[m.fromPortId,m.toPortId]))],ports=ids.flatMap(id=>{const port=plan.ports.find(p=>p.id===id);return port?[createConnectionPort(project,port.roadId,port.t,plan.region.id,false)]:[];});
 const task=createEngineeringTask(project,plan.region,'interchange','modify-local',interchangeInstructions(plan,project),plan.roadIds,ports.map(p=>p.id));
 task.title=plan.name;task.interchangePlanId=plan.id;plan.taskIds.push(task.id);task.scope!.baseDigest=projectDesignDigest(project);return task;
}
export function validateInterchanges(project:CityProject):string[]{
 const errors:string[]=[];
 for(const p of project.interchangePlans??[]){const ids=new Set<string>();if(p.schemaVersion!==1)errors.push('立交规划版本不支持。');for(const value of [p,...p.ports,...p.movements,...p.nodes,...p.edges,...p.references]){if(ids.has(value.id))errors.push(`重复规划 ID：${value.id}`);ids.add(value.id);}
  const edges=new Set(p.edges.map(e=>e.id)),nodes=new Set(p.nodes.map(n=>n.id));for(const e of p.edges)if(!nodes.has(e.from)||!nodes.has(e.to)||e.points.length<2||e.points.some(n=>!Number.isFinite(n.x+n.z)))errors.push(`参考边无效：${e.id}`);
  for(const r of p.references){if(r.edgeIds.some(id=>!edges.has(id)))errors.push(`参考路径缺边：${r.id}`);for(let i=1;i<r.edgeIds.length;i++)if(p.edges.find(e=>e.id===r.edgeIds[i-1])?.to!==p.edges.find(e=>e.id===r.edgeIds[i])?.from)errors.push(`参考路径不连续：${r.id}`);}
 }return errors;
}
