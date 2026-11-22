import type { CityMapData, CityRoad } from '../world/city/CityMapData';
import { roadsideIntent } from './RoadsideIntent';
import { ensureRoadNames } from './RoadNaming';
import { nearestT, roadSample, roadStationAt, speedAt } from './geometry';
import { laneCountOf, laneWidthOf } from './presets';
import { lastSpec, roadSpecAt } from './RoadSpecifications';
import type { CityProject } from './types';

/** Explicit review artifact only. Never publishes, mutates a plan or writes a game map. */
export function builderMapDraft(source: CityProject): CityMapData {
  const project = structuredClone(source); ensureRoadNames(project);
  const roads: CityRoad[] = [], bySource = new Map<string, Array<{ id: string; start: number; end: number }>>();
  for (const road of project.roads) {
    const raw = roadSample(project, road), sample = { ...raw, points: raw.points.map((p,i)=>({...p,y:raw.ys[i]!})) }, junctionCuts=project.junctions.filter(j=>j.roadIds.includes(road.id)).map(j=>nearestT(road,j.point).t), cuts = [0, 1, ...junctionCuts, ...(road.gradeTransitions?.map(gt => gt.t) ?? []), ...(road.nameRanges.flatMap(r => [r.start, r.end])), ...(road.structureRanges?.flatMap(r => [r.start, r.end]) ?? []), ...(road.sectionSpecs?.flatMap(r => [r.start, r.end]) ?? [])].sort((a,b) => a-b).filter((t,i,list) => !i || t-list[i-1]! > 1e-6);
    const parts: Array<{ id: string; start: number; end: number }> = [];
    for (let i=1;i<cuts.length;i++) {
      const start=cuts[i-1]!,end=cuts[i]!,t=(start+end)/2,rawSpec=lastSpec(road,t),spec=roadSpecAt(road,t),name=road.nameRanges.find(r=>t>=r.start&&t<=r.end),structure=road.structureRanges?.find(r=>t>=r.start&&t<=r.end);
      const id=cuts.length===2?road.id:`${road.id}:part:${i}`,points=[roadStationAt(sample,start*sample.length).point,...sample.points.filter((_,i)=>sample.t[i]!>start&&sample.t[i]!<end),roadStationAt(sample,end*sample.length).point];
      const centerline=points.map(p=>({...p}));
      const nameId=name?.nameId??spec.roadNameId??road.roadNameId,explicitRampName=spec.presetId==='ramp'&&!!project.namingPaths?.some(p=>p.nameId===nameId);
      const sectionStructure = rawSpec?.structure ?? structure?.structure;
      roads.push({id,type:spec.presetId==='ramp'?'ramp_1':['expressway','highway'].includes(spec.presetId)?'highway':laneCountOf(spec)>4?'urban_6lane':laneCountOf(spec)>2?'urban_4lane':'urban_2lane',roadClass:spec.presetId==='ramp'?'ramp':(spec.presetId==='service'||road.serviceRoad)?'frontage':['highway','expressway'].includes(spec.presetId)?'expressway':spec.presetId==='secondary'?'collector':spec.presetId==='local'?'local':'arterial',centerline,curve:'polyline',laneCount:laneCountOf(spec),laneWidth:laneWidthOf(spec),travelDirection:spec.travelDirection??road.travelDirection??'two-way',speedLimit:speedAt(road,t),roadNameId:nameId,displayName:explicitRampName?project.roadNames?.[nameId??'']?.primaryText:rawSpec?.name&&!name?rawSpec.name:undefined,elevationMode:'custom',structure:{piersEnabled:sectionStructure==='elevated',barrierEnabled:!!(spec.accessControlled??road.accessControlled),enclosure:sectionStructure==='tunnel'?{kind:'tunnel',clearance:6}:sectionStructure==='sunken'?{kind:'cutting',clearance:6}:undefined},groupId:project.expresswayCorridors?.find(c=>c.roadIds.includes(road.id))?.id,presetSource:`citybuilder:${project.id}`,markings:true,streetlights:roadsideIntent(road).lighting.enabled});
      parts.push({id,start,end});
    }
    bySource.set(road.id,parts);
  }
  const roadLinks: NonNullable<CityMapData['roadLinks']> = [];
  for(const parts of bySource.values())for(let i=1;i<parts.length;i++)roadLinks.push({id:`link:${parts[i-1]!.id}:${parts[i]!.id}`,from:{roadId:parts[i-1]!.id,end:'end'},to:{roadId:parts[i]!.id,end:'start'}});
  for(const c of project.connections){const a=bySource.get(c.fromRoadId),b=bySource.get(c.toRoadId);if(a?.length&&b?.length)roadLinks.push({id:c.id,from:{roadId:(c.fromEnd==='start'?a[0]:a.at(-1))!.id,end:c.fromEnd},to:{roadId:(c.toEnd==='start'?b[0]:b.at(-1))!.id,end:c.toEnd}});}
  const intersections: CityMapData['intersections'] = project.junctions.flatMap(j=>{
    const endpoints=j.roadIds.flatMap(id=>{
      const road=project.roads.find(r=>r.id===id);if(!road)return[];
      const t=nearestT(road,j.point).t;
      const matched=(bySource.get(id)??[]).flatMap(p=>{
        const part=roads.find(r=>r.id===p.id);
        const dStart=part?.centerline[0]?Math.hypot(part.centerline[0].x-j.point.x,part.centerline[0].z-j.point.z):Infinity;
        const dEnd=part?.centerline.at(-1)?Math.hypot(part.centerline.at(-1)!.x-j.point.x,part.centerline.at(-1)!.z-j.point.z):Infinity;
        return [...(Math.abs(p.start-t)<1e-3||dStart<0.8?[{roadId:p.id,end:'start' as const}]:[]),...(Math.abs(p.end-t)<1e-3||dEnd<0.8?[{roadId:p.id,end:'end' as const}]:[])];
      });
      return matched;
    });
    const ports=['north','east','south','west','extra','extra2'] as const;
    if(endpoints.length<2||endpoints.length>6)return[];
    return[{id:j.id,type:endpoints.length>4?'divided_cross' as const:endpoints.length===3?'t_4lane' as const:'cross_4lane' as const,position:j.point,rotation:0,signalized:j.signalized,pavementFootprint:j.polygon,connections:endpoints.map((e,i)=>({...e,port:ports[i]!})),portAngles:Object.fromEntries(endpoints.map((e,i)=>{const r=roads.find(r=>r.id===e.roadId)!,points=r.centerline,near=points[e.end==='start'?Math.min(1,points.length-1):Math.max(0,points.length-2)]!;return[ports[i]!,Math.atan2(near.x-j.point.x,-(near.z-j.point.z))];}))}];
  });
  return {schemaVersion:2,id:project.id,name:project.name,version:Math.max(1,project.revision),sectorSize:500,bounds:structuredClone(project.bounds),roads,intersections,objects:[],signs:(project.guideSigns??[]).flatMap(sign=>{const owner=bySource.get(sign.roadId)?.[0],target=project.roads.find(r=>r.id===sign.targetRoadId);if(!owner||!target?.roadNameId)return[];return[{id:sign.id,type:'URBAN_DIRECTION' as const,template:'urban-name' as const,size:'small' as const,roadId:owner.id,position:sign.position,heading:0,laneDirection:'forward' as const,destinations:[{roadNameId:target.roadNameId,arrow:'straight' as const}],language:'zh-CN' as const}];}),roadLinks,roadNames:project.roadNames,environment:{districts:[],spawnPoints:[],metadata:{'citybuilder.roadsideIntent':JSON.stringify(Object.fromEntries(project.roads.map(r=>[r.id,roadsideIntent(r)])))}},editing:{corridors:(project.expresswayCorridors??[]).map(c=>({id:c.id,name:c.name,roadIds:c.roadIds.flatMap(id=>bySource.get(id)?.map(p=>p.id)??[])})),groups:[],attachments:[],ramps:[]}};
}
