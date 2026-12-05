import type { CityProject } from './types';

/** Opaque JSON in road mode; no detector, polygon renderer or city clone involved. */
export function packBlockPlanning(project:CityProject):CityProject {
  const {blockPlanning,blockDetectionCache,cityBlocks,blockAssignments,...core}=project;
  if(!blockPlanning&&!blockDetectionCache&&!cityBlocks?.length&&!blockAssignments?.length)return project;
  return {...core,blockPlanningArchive:JSON.stringify({schemaVersion:1,blockPlanning,blockDetectionCache,cityBlocks,blockAssignments})};
}
/** Only the block workspace and explicit exports call this. Original data is never mutated. */
export function unpackBlockPlanning(project:CityProject):CityProject {
  if(!project.blockPlanningArchive||project.blockPlanning)return project;
  const data:unknown=JSON.parse(project.blockPlanningArchive);
  if(!data||typeof data!=='object'||(data as {schemaVersion?:number}).schemaVersion!==1)throw new Error('街区存档版本无效，原始规划已保留。');
  const layer=data as Pick<CityProject,'blockPlanning'|'blockDetectionCache'|'cityBlocks'|'blockAssignments'>;
  if(layer.cityBlocks&&!Array.isArray(layer.cityBlocks)||layer.blockAssignments&&!Array.isArray(layer.blockAssignments))throw new Error('街区存档格式无效。');
  const core={...project};delete core.blockPlanningArchive;
  return {...core,blockPlanning:layer.blockPlanning,blockDetectionCache:layer.blockDetectionCache,cityBlocks:layer.cityBlocks,blockAssignments:layer.blockAssignments};
}
