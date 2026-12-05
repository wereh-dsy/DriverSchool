import { planarRoadSample, roadStationAt, speedAt, nameAt } from './geometry';
import { laneCountOf, laneWidthOf } from './presets';
import { lastSpec, roadSpecAt } from './RoadSpecifications';
import type { CityProject, Point, RoadPath, RoadSection } from './types';

type JunctionStations = Map<string, Array<{ t: number; crossingId: string; junction?: CityProject['junctions'][number] }>>;
function junctionStations(project: CityProject): JunctionStations {
  const crossings = new Map(project.crossings.map(c => [c.id, c])), stations: JunctionStations = new Map();
  for (const junction of project.junctions) for (const id of junction.crossingIds) {
    const c = crossings.get(id); if (!c) continue;
    for (const [roadId, t] of [[c.roadA,c.tA],[c.roadB,c.tB]] as const) { const list=stations.get(roadId)??[]; if (!list.some(s=>s.junction?.id===junction.id&&Math.abs(s.t-t)<1e-6)) list.push({ t,junction,crossingId:c.id }); stations.set(roadId,list); }
  }
  // A deferred crossing is still a useful editing boundary, without a traffic connection.
  for (const c of project.crossings.filter(c => c.relation === 'same' && c.decision === 'pending')) {
    for (const [roadId,t] of [[c.roadA,c.tA],[c.roadB,c.tB]] as const) {
      const list=stations.get(roadId)??[];
      if (!list.some(s=>s.crossingId===c.id&&Math.abs(s.t-t)<1e-6)) list.push({t,crossingId:c.id});
      stations.set(roadId,list);
    }
  }
  return stations;
}
export function roadSectionsFor(project: CityProject, road: RoadPath, index?: JunctionStations): RoadSection[] {
  const length = planarRoadSample(road).length;
  const junctions = (index ?? junctionStations(project)).get(road.id) ?? [];
  const cuts = [0, 1, ...(road.sectionCuts ?? []), ...(road.gradeTransitions ?? []).map(gt => gt.t), ...junctions.map(item => item.t), ...(road.sectionSpecs ?? []).flatMap(spec => [spec.start, spec.end]), ...(road.structureRanges ?? []).flatMap(spec => [spec.start,spec.end])]
    .filter(t => Number.isFinite(t) && t >= 0 && t <= 1).sort((a, b) => a - b).filter((t, index, list) => !index || t - list[index - 1]! > 1e-6);
  return cuts.slice(1).map((end, index) => {
    const start = cuts[index]!, mid = (start + end) / 2, a = junctions.find(item => Math.abs(item.t - start) < 1e-5), b = junctions.find(item => Math.abs(item.t - end) < 1e-5);
    // Even very short junction-to-junction sections retain a visible, clickable span.
    const visibleStart = start + Math.min((end-start)*.4, a?.junction ? a.junction.radius * 1.35 / Math.max(1, length) : 0);
    const visibleEnd = end - Math.min((end-start)*.4, b?.junction ? b.junction.radius * 1.35 / Math.max(1, length) : 0);
    const spec = lastSpec(road, mid), effective = roadSpecAt(road, mid);
    const structureRange = road.structureRanges?.find(r => mid >= r.start - 1e-7 && mid <= r.end + 1e-7);
    const structure = spec?.structure ?? structureRange?.structure ?? (road.elevationModel?.structure === 'tunnel' ? 'tunnel' : road.elevationModel?.structure === 'elevated' ? 'elevated' : 'ground');
    const relativeHeight = spec?.relativeHeight ?? structureRange?.relativeHeight ?? road.elevationModel?.referenceHeight ?? 0;
    return { id: `section:${road.id}:${start.toFixed(6)}:${end.toFixed(6)}`, roadId: road.id, start, end, visibleStart, visibleEnd,
      startJunctionId: a?.junction?.id, endJunctionId: b?.junction?.id, startCrossingId:a?.crossingId,endCrossingId:b?.crossingId,
      presetId: effective.presetId, specId: spec?.id, name: nameAt(road, mid, project), speedLimit: speedAt(road, mid),
      lanes: laneCountOf(effective), laneWidth: laneWidthOf(effective), structure, relativeHeight };
  });
}
export function rebuildRoadSections(project: CityProject, roadIds?: ReadonlySet<string>): void {
  const live = new Set(project.roads.map(r=>r.id)), index = junctionStations(project);
  project.roadSections = [...(project.roadSections ?? []).filter(section => roadIds && !roadIds.has(section.roadId) && live.has(section.roadId)),
    ...project.roads.filter(road => !roadIds || roadIds.has(road.id)).flatMap(road => roadSectionsFor(project, road, index))];
}
export function syncRoadSectionsMetadata(project: CityProject, roadIds: ReadonlySet<string>): void {
  if (!roadIds.size || !project.roadSections?.length) return;
  const roadMap = new Map(project.roads.filter(r => roadIds.has(r.id)).map(r => [r.id, r]));
  if (!roadMap.size) return;
  for (const section of project.roadSections) {
    const road = roadMap.get(section.roadId);
    if (!road) continue;
    const mid = (section.start + section.end) / 2;
    section.name = nameAt(road, mid, project);
    section.speedLimit = speedAt(road, mid);
  }
}
export function roadRangePoints(road: RoadPath, start: number, end: number): Point[] {
  const sample = planarRoadSample(road), points = [roadStationAt(sample, start * sample.length).point];
  sample.points.forEach((point, index) => { if (sample.t[index]! > start + 1e-7 && sample.t[index]! < end - 1e-7) points.push({ ...point }); });
  points.push(roadStationAt(sample, end * sample.length).point); return points;
}
export function sectionAt(project: CityProject, road: RoadPath, t: number): RoadSection | undefined {
  const sections = roadSectionsFor(project, road);
  return sections.find((section,index) => t >= section.start - 1e-9 && (t < section.end - 1e-9 || index === sections.length-1 && t <= 1+1e-9));
}
