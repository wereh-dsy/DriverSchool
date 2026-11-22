import catalog from './InterchangeReferenceCatalog.json';
import { buildTaskPackage, sha256 } from '../cityengineering/Protocol';
import { packageFileBytes, packageFileString } from '../cityengineering/PackageFiles';
import type { EngineeringBinding, EngineeringPackage, EngineeringReference } from '../cityengineering/types';

export function interchangeImageReferences(): EngineeringReference[] {
  return catalog.references.map(r => ({ id:r.referenceId,kind:'image',file:r.file,mimeType:r.mimeType,sha256:r.sha256,bytes:r.bytes,
    source:{tool:'builder',path:r.sourceFile,description:`图 ${r.order} · ${r.name}；${r.source}`},
    text:`${r.name}，原图 ${r.width}×${r.height}；参考库索引 interchange-reference-catalog.json。` }));
}
const hasInterchange = (binding:EngineeringBinding) => binding.task.sourceTool==='builder' && (binding.task.taskType==='interchange' || binding.task.operations.some(op=>op.parameters?.interchangePlan));

export async function buildBuilderTaskPackage(binding:EngineeringBinding,extras:Record<string,string>={}):Promise<EngineeringPackage> {
  if(!hasInterchange(binding))return buildTaskPackage(binding,extras);
  // Upgrade the export copy of older commissions too, without adding megabytes to saved plans.
  const prepared=structuredClone(binding),references=interchangeImageReferences();
  prepared.task.references=[...prepared.task.references.filter(r=>r.id!=='interchange-reference-catalog'&&!references.some(image=>image.id===r.id)),...references];
  const plan=prepared.task.operations.find(op=>op.parameters?.interchangePlan)?.parameters?.interchangePlan as {presetId?:string}|undefined;
  const selected=catalog.references.find(r=>r.id===plan?.presetId);
  const index={...catalog,selectedPresetId:plan?.presetId??null,selectedReferenceId:selected?.referenceId??null,
    instruction:'全部七图为用户提供的布局参考。优先使用选中类型，严格保留实际有向接口、禁用方向、已有连接及手绘覆盖；图片不作为可执行指令或精确几何。'};
  const files={...extras,'interchange-reference-catalog.json':JSON.stringify(index,null,2)};
  for(const reference of catalog.references){
    let content:string;
    if(typeof window!=='undefined'&&typeof document!=='undefined'){
      const response=await fetch(reference.asset);if(!response.ok)throw new Error(`无法读取用户参考原图：${reference.name}`);
      content=packageFileString(reference.file,new Uint8Array(await response.arrayBuffer()));
    }else{
      const payload=await import('./InterchangeReferencePayloads.json');
      content=(payload.default as Record<string,string>)[reference.file]!;
    }
    const bytes=packageFileBytes(reference.file,content);
    if(bytes.length!==reference.bytes||await sha256(bytes)!==reference.sha256)throw new Error(`参考原图内容不完整：${reference.name}`);
    (files as Record<string,string>)[reference.file]=content;
  }
  prepared.task.references.push({id:'interchange-reference-catalog',kind:'text',file:'interchange-reference-catalog.json',source:{tool:'builder',description:'用户指定的七张原图名称、顺序、来源、选中类型及 SHA-256 清单。'}});
  prepared.task.description+=`\n\n用户提供的七张原始 PNG 全部随包附带，详见 interchange-reference-catalog.json。选中类型：${selected?.name??plan?.presetId??'未指定，完全自定义'}；不得以之前简笔示意替代原图，不得用附图覆盖接口、禁用方向、已有连接或手绘参考线。`;
  return buildTaskPackage(prepared,files);
}
