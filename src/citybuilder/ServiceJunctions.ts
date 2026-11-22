import type { CityProject } from './types';
import { roadWidth } from './presets';
export function rebuildServiceJunctionGroups(project:CityProject):void {
 const groups:NonNullable<CityProject['serviceJunctionGroups']>=[];
 for(const corridor of project.expresswayCorridors??[]){
  const services=project.roads.filter(r=>r.serviceRoad?.corridorId===corridor.id);
  for(const cross of project.roads.filter(r=>!r.serviceRoad&&!corridor.roadIds.includes(r.id))){
   const nodes=project.junctions.filter(j=>j.roadIds.includes(cross.id)&&j.roadIds.some(id=>services.some(s=>s.id===id)));
   const candidates=nodes.filter(j=>!j.roadIds.some(id=>corridor.routes.some(r=>r.kind==='main'&&r.roadIds.includes(id))));
   for(const a of candidates){const serviceA=services.find(s=>a.roadIds.includes(s.id));if(!serviceA)continue;
    const b=candidates.find(b=>b.id!==a.id&&services.some(s=>b.roadIds.includes(s.id)&&s.serviceRoad?.side!==serviceA.serviceRoad?.side)&&Math.hypot(a.point.x-b.point.x,a.point.z-b.point.z)<250);
    if(!b||groups.some(g=>g.junctionIds.includes(a.id)||g.junctionIds.includes(b.id)))continue;
    const ids=services.filter(s=>a.roadIds.includes(s.id)||b.roadIds.includes(s.id)).map(s=>s.id),d=Math.hypot(a.point.x-b.point.x,a.point.z-b.point.z);
    groups.push({id:`service-junction:${corridor.id}:${cross.id}:${[a.id,b.id].sort().join(':')}`,corridorId:corridor.id,junctionIds:[a.id,b.id],serviceRoadIds:ids,crossingRoadId:cross.id,wideMedian:Math.max(0,d-services.filter(s=>ids.includes(s.id)).reduce((sum,s)=>sum+roadWidth(s)/2,0)),signalLeaderId:[a.id,b.id].sort()[0]!});
   }
  }
 }
 project.serviceJunctionGroups=groups;
 for(const group of groups){const nodes=project.junctions.filter(j=>group.junctionIds.includes(j.id)),leader=nodes.find(j=>j.id===group.signalLeaderId)!;
  for(const j of nodes){j.signalized=nodes.some(n=>n.signalized);j.signalConfig=structuredClone(leader.signalConfig);}
  const a=nodes[0]!.point,b=nodes[1]!.point,dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz;
  // Only outer approaches stop: no additional stop line in the wide central crossing area.
  project.markings=project.markings.filter(m=>{
   if(m.source!=='auto'||m.locked||m.roadId!==group.crossingRoadId||!m.junctionId||!group.junctionIds.includes(m.junctionId)||!['stop-line','crosswalk'].includes(m.kind))return true;
   const t=((m.position.x-a.x)*dx+(m.position.z-a.z)*dz)/Math.max(1,l2);return t<=0||t>=1;
  });
 }
}
