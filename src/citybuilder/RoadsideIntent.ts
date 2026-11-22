import type { CityProject, RoadPath } from './types';

export function roadsideIntent(road: RoadPath) {
  return { lighting: {enabled:road.lightingEnabled!==false,side:road.lightSide??'both',spacing:road.lightSpacing??45},
    trees:road.roadsideTrees??{enabled:false,side:'both' as const,spacing:12},greenBelt:road.greenBelt??{enabled:false,side:'both' as const,width:2} };
}
/** Migrate the previous automatic lamp population into one per-road authoring intent. */
export function migrateRoadsideIntent(project: CityProject): boolean {
  if(project.roadsideIntentVersion===2)return false;
  for(const road of project.roads){road.lightSide='both';road.lightingEnabled=true;road.lightSpacing=45;road.lightingCustomized=false;}
  project.streetlights=[];
  project.roadsideIntentVersion=2;return true;
}
