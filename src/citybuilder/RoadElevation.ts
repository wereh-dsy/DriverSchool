import type { CityProject, Point, RoadPath, RoadStructureUnit } from './types';

export interface RoadElevationModel {
  schemaVersion: 1; structure: 'ground' | 'elevated' | 'tunnel'; referenceHeight: number;
  anchors: Array<{ id: string; t: number; height: number; locked?: boolean; anchorPoint?: Point }>;
}
function contains(p: Point, points: Point[]): boolean {
  let inside=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++) { const a=points[i]!,b=points[j]!;
    if((a.z>p.z)!==(b.z>p.z) && p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)inside=!inside;
  } return inside;
}
/** Terrain planning surfaces use authored XYZ / optional constant elevation, never qualitative height hints. */
export function terrainHeightAt(project: CityProject, point: Point): number {
  let result=project.terrainBaseElevation ?? 0;
  for(const object of project.cityObjects) {
    if(object.type!=='terrain'||object.geometry.kind!=='polygon'||!contains(point,object.geometry.points))continue;
    if(object.terrainElevation!==undefined) {result=object.terrainElevation;continue;}
    let weighted=0,total=0;
    for(const p of object.geometry.points){const weight=1/Math.max(.01,(p.x-point.x)**2+(p.z-point.z)**2);weighted+=p.y*weight;total+=weight;}
    if(total)result=weighted/total;
  }return result;
}
export function relativeRoadHeight(road: RoadPath, t: number): number {
  const model=road.elevationModel;if(!model)return 0;
  const anchors=[{t:0,height:model.referenceHeight},...model.anchors.filter(a=>a.t>0&&a.t<1),{t:1,height:model.referenceHeight}];
  for(const anchor of model.anchors)if(anchor.t===0||anchor.t===1)anchors[anchor.t===0?0:anchors.length-1]=anchor;
  anchors.sort((a,b)=>a.t-b.t);
  for(let i=1;i<anchors.length;i++)if(t<=anchors[i]!.t){const a=anchors[i-1]!,b=anchors[i]!,x=Math.max(0,Math.min(1,(t-a.t)/Math.max(1e-9,b.t-a.t))),s=x*x*(3-2*x);return a.height+(b.height-a.height)*s;}
  return anchors.at(-1)!.height;
}
export function setRoadStructure(road: RoadPath, structure: RoadElevationModel['structure'], height?: number): void {
  road.elevationModel={schemaVersion:1,structure,referenceHeight:structure==='ground'?0:height??(structure==='elevated'?8:-7),anchors:structuredClone(road.elevationModel?.anchors??[])};
  road.structureRanges=[{id:`structure:${road.id}`,start:0,end:1,structure,relativeHeight:road.elevationModel.referenceHeight}];
  // Keep legacy controls/keys for round-trip provenance; the new model is authoritative.
}

function hermiteSmooth(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

/** Evaluates smooth continuous relative elevation across all independent or merged RoadStructureUnits on a road. */
export function unifiedStructureHeightAt(structures: readonly RoadStructureUnit[], t: number): number {
  if (!structures.length) return 0;
  let pos = 0;
  let neg = 0;
  const clamped = Math.max(0, Math.min(1, t));
  for (const s of structures) {
    const h = s.computedRelativeHeight;
    if (Math.abs(h) < 1e-6) continue;
    let weight = 0;
    if (clamped >= s.startT && clamped <= s.endT) {
      weight = 1;
    } else if (clamped >= s.transitionStartT && clamped < s.startT) {
      const span = Math.max(1e-6, s.startT - s.transitionStartT);
      weight = hermiteSmooth((clamped - s.transitionStartT) / span);
    } else if (clamped > s.endT && clamped <= s.transitionEndT) {
      const span = Math.max(1e-6, s.transitionEndT - s.endT);
      weight = hermiteSmooth((s.transitionEndT - clamped) / span);
    }
    if (weight <= 0) continue;
    const contrib = h * weight;
    if (contrib > 0) pos = Math.max(pos, contrib);
    else neg = Math.min(neg, contrib);
  }
  if (pos > 0 && neg < 0) return pos + neg;
  return pos > 0 ? pos : neg;
}
