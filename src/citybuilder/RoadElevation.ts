import type { CityProject, Point, RoadCrossing, RoadPath, RoadStructureUnit, Roundabout } from './types';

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
const terrainObjectsIndex = new WeakMap<CityProject, {
  source: CityProject['cityObjects']; length: number; revision: number; objects: CityProject['cityObjects'];
}>();

/** Terrain planning surfaces use authored XYZ / optional constant elevation, never qualitative height hints. */
export function terrainHeightAt(project: CityProject, point: Point): number {
  let index = terrainObjectsIndex.get(project);
  if (!index || index.source !== project.cityObjects || index.length !== project.cityObjects.length || index.revision !== project.revision) {
    index = { source: project.cityObjects, length: project.cityObjects.length, revision: project.revision,
      objects: project.cityObjects.filter(object => object.type === 'terrain') };
    terrainObjectsIndex.set(project, index);
  }
  let result=project.terrainBaseElevation ?? 0;
  // Keep live object references: dragging terrain vertices or changing its elevation
  // is visible immediately, including before the edit's revision is committed.
  for(const object of index.objects) {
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
  for(let i=1;i<anchors.length;i++)if(t<=anchors[i]!.t){const a=anchors[i-1]!,b=anchors[i]!,x=Math.max(0,Math.min(1,(t-a.t)/Math.max(1e-9,b.t-a.t))),s=hermiteSmooth(x);return a.height+(b.height-a.height)*s;}
  return anchors.at(-1)!.height;
}
export function setRoadStructure(road: RoadPath, structure: RoadElevationModel['structure'], height?: number, clearAnchors = false): void {
  const referenceHeight = structure === 'ground' ? 0 : height ?? (structure === 'elevated' ? 8 : -7);
  road.elevationModel = {
    schemaVersion: 1,
    structure,
    referenceHeight,
    anchors: clearAnchors ? [] : structuredClone(road.elevationModel?.anchors ?? []),
  };
  road.structureRanges = [{ id: `structure:${road.id}`, start: 0, end: 1, structure, relativeHeight: road.elevationModel.referenceHeight }];
  // Keep legacy controls/keys for round-trip provenance; the new model is authoritative.
}

function hermiteSmooth(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  // Quintic C2 smoothstep: zero slope AND zero vertical curvature jerk at entry/exit.
  return c * c * c * (10 + c * (-15 + 6 * c));
}

export function isFullSpanBaseUnit(s: RoadStructureUnit): boolean {
  return s.startT <= 0.005 && s.endT >= 0.995
    && s.causes.some(c => c.source === 'expressway' || c.source === 'section-spec' || c.source === 'legacy-migrated')
    && !s.causes.some(c => c.source === 'road-crossing' || c.source === 'elevation-manual' || c.source === 'railway-crossing' || c.source === 'river-crossing');
}

/** Evaluates smooth continuous relative elevation across all independent or merged RoadStructureUnits on a road. */
export function unifiedStructureHeightAt(structures: readonly RoadStructureUnit[], t: number, defaultBaseHeight = 0): number {
  if (!structures.length) return defaultBaseHeight;
  const clamped = Math.max(0, Math.min(1, t));
  const baseUnit = structures.find(isFullSpanBaseUnit);
  const baseH = baseUnit ? baseUnit.computedRelativeHeight : defaultBaseHeight;
  let posDelta = 0;
  let negDelta = 0;
  for (const s of structures) {
    if (s === baseUnit) continue;
    const targetDelta = s.computedRelativeHeight - baseH;
    if (Math.abs(targetDelta) < 1e-6) continue;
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
    const delta = targetDelta * weight;
    if (delta > 0) posDelta = Math.max(posDelta, delta);
    else negDelta = Math.min(negDelta, delta);
  }
  return baseH + posDelta + negDelta;
}

/** Finds the active Roundabout owning a pairwise crossing (by explicit link or roundabout footprint). */
export function findRoundaboutForCrossing(
  project: CityProject,
  crossing: Pick<RoadCrossing, 'roadA' | 'roadB' | 'point'> & { id?: string },
): Roundabout | undefined {
  for (const rb of project.roundabouts ?? []) {
    if (!rb.roadIds.includes(crossing.roadA) || !rb.roadIds.includes(crossing.roadB)) continue;
    const radiusCap = Math.max(42, rb.outerRadius * 1.45);
    const dist = Math.hypot(crossing.point.x - rb.center.x, crossing.point.z - rb.center.z);
    if (dist <= radiusCap) return rb;
    if (crossing.id && rb.crossingIds.includes(crossing.id) && dist <= Math.max(60, rb.outerRadius * 1.8)) return rb;
  }
  return undefined;
}

/** Returns true if a crossing is subsumed by an active roundabout or roundabout-layout junction. */
export function isRoundaboutControlledCrossing(
  project: CityProject,
  crossing: Pick<RoadCrossing, 'roadA' | 'roadB' | 'point'> & { id?: string },
): boolean {
  if (findRoundaboutForCrossing(project, crossing)) return true;
  if (!crossing.id) return false;
  return project.junctions.some(j => j.layout === 'roundabout' && j.crossingIds.includes(crossing.id!));
}
