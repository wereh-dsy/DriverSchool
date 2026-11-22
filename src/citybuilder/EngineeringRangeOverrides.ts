import type { CityProject } from './types';

export function engineeringExcluded(project:CityProject,roadId:string,t:number,obstacleId?:string,crossingId?:string):boolean {
  return (project.engineeringExclusions??[]).some(e=>e.roadId===roadId&&t>=e.start-1e-7&&t<=e.end+1e-7
    && (e.obstacleIds?.length?!!obstacleId&&e.obstacleIds.includes(obstacleId):e.crossingIds?.length?!!crossingId&&e.crossingIds.includes(crossingId):true));
}
export function clearEngineeringExclusions(project:CityProject,roadId:string,start:number,end:number):void {
  project.engineeringExclusions=(project.engineeringExclusions??[]).flatMap(e=>e.roadId!==roadId||e.end<=start||e.start>=end?[e]:[
    {...e,end:Math.min(e.end,start)},{...e,id:`${e.id}:after:${end}`,start:Math.max(e.start,end)}].filter(e=>e.end-e.start>1e-7));
}

export function missingEngineeringCrossings(project:CityProject,roadId:string){
 return project.waterCrossings.filter(c=>c.roadId===roadId&&!project.engineering.some(w=>w.roadId===roadId&&c.tRoad>=w.startT-1e-7&&c.tRoad<=w.endT+1e-7));
}
