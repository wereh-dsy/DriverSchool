import { heightAt, nameAt, pointOnRoadAt, tangentAt } from './geometry';
import type { PlanningPort, TravelDirection } from './InterchangeTypes';
import type { CityProject, RoadCrossing, RoadPath } from './types';

export type CompassBearing = '北向' | '东北向' | '东向' | '东南向' | '南向' | '西南向' | '西向' | '西北向';

const BEARINGS: readonly CompassBearing[] = ['北向', '东北向', '东向', '东南向', '南向', '西南向', '西向', '西北向'];

export function compassBearingFromVector(vx: number, vz: number): CompassBearing {
  const length = Math.hypot(vx, vz);
  if (length < 1e-9) return '北向';
  const angle = Math.atan2(vx, -vz);
  const degrees = ((angle * 180 / Math.PI) % 360 + 360) % 360;
  return BEARINGS[Math.round(degrees / 45) % 8]!;
}

export function roadCompassBearingAt(road: RoadPath, t: number, direction: TravelDirection = 'forward'): { bearing: CompassBearing; vector: { x: number; z: number } } {
  const v = tangentAt(road, t);
  const sign = direction === 'reverse' ? -1 : 1;
  const vector = { x: v.x * sign, z: v.z * sign };
  return { bearing: compassBearingFromVector(vector.x, vector.z), vector };
}

export function shortRoadId(roadId: string): string {
  const tail = roadId.includes(':') ? roadId.slice(roadId.lastIndexOf(':') + 1) : roadId;
  return tail.length <= 6 ? tail : tail.slice(-6);
}

export function roadDisplayName(project: CityProject, roadOrId: RoadPath | string, t = 0.5): string {
  const road = typeof roadOrId === 'string' ? project.roads.find(r => r.id === roadOrId) : roadOrId;
  if (!road) return `已移除道路 (${shortRoadId(String(roadOrId))})`;
  const raw = nameAt(road, t, project).trim();
  const base = raw || '未命名道路';
  const duplicate = project.roads.filter(r => (nameAt(r, 0.5, project).trim() || '未命名道路') === base).length > 1;
  const unnamed = !raw || raw === '未命名道路';
  return unnamed || duplicate ? `${base} (${shortRoadId(road.id)})` : base;
}

export function formatRoadDirectionLabel(project: CityProject, roadOrId: RoadPath | string, t: number, direction: TravelDirection = 'forward'): string {
  const road = typeof roadOrId === 'string' ? project.roads.find(r => r.id === roadOrId) : roadOrId;
  if (!road) return `已移除道路 (${shortRoadId(String(roadOrId))})`;
  const { bearing } = roadCompassBearingAt(road, t, direction);
  return `${roadDisplayName(project, road, t)} · ${bearing}`;
}

export function formatPortLabel(project: CityProject, port: PlanningPort): string {
  const road = project.roads.find(r => r.id === port.roadId);
  if (!road) {
    const bearing = compassBearingFromVector(port.tangent.x, port.tangent.z);
    return `已移除道路 (${shortRoadId(port.roadId)}) · ${bearing}`;
  }
  return formatRoadDirectionLabel(project, road, port.t, port.direction);
}

export function roadDirectionSummary(road: RoadPath): string {
  const dir = road.travelDirection ?? 'two-way';
  if (dir === 'two-way') {
    const a = roadCompassBearingAt(road, 0.5, 'forward').bearing;
    const b = roadCompassBearingAt(road, 0.5, 'reverse').bearing;
    return `双向 (${a} / ${b})`;
  }
  return `单向 · ${roadCompassBearingAt(road, 0.5, dir).bearing}`;
}

export interface CrossingLayerInfo {
  roadA?: RoadPath;
  roadB?: RoadPath;
  nameA: string;
  nameB: string;
  yA: number;
  yB: number;
  upperSide: 'A' | 'B' | 'same';
  upperRoad?: RoadPath;
  lowerRoad?: RoadPath;
  upperName: string;
  lowerName: string;
  upperY: number;
  lowerY: number;
  actualDelta: number;
  clearance: number;
  separated: boolean;
}

export function resolveCrossingLayers(project: CityProject, crossing: RoadCrossing): CrossingLayerInfo {
  const roadA = project.roads.find(r => r.id === crossing.roadA);
  const roadB = project.roads.find(r => r.id === crossing.roadB);
  const nameA = roadDisplayName(project, roadA ?? crossing.roadA, crossing.tA);
  const nameB = roadDisplayName(project, roadB ?? crossing.roadB, crossing.tB);
  const yA = roadA ? pointOnRoadAt(roadA, crossing.tA).y + heightAt(project, roadA, crossing.tA) : 0;
  const yB = roadB ? pointOnRoadAt(roadB, crossing.tB).y + heightAt(project, roadB, crossing.tB) : 0;
  const actualDelta = Math.abs(yA - yB);

  let upperSide: 'A' | 'B' | 'same' = 'same';
  if (crossing.relation === 'a-over' || crossing.relation === 'b-under') upperSide = 'A';
  else if (crossing.relation === 'b-over' || crossing.relation === 'a-under') upperSide = 'B';
  else if (crossing.elevationResolved && actualDelta >= 1.2) upperSide = yA >= yB ? 'A' : 'B';

  const upperRoad = upperSide === 'A' ? roadA : upperSide === 'B' ? roadB : undefined;
  const lowerRoad = upperSide === 'A' ? roadB : upperSide === 'B' ? roadA : undefined;
  const upperName = upperSide === 'A' ? nameA : upperSide === 'B' ? nameB : nameA;
  const lowerName = upperSide === 'A' ? nameB : upperSide === 'B' ? nameA : nameB;
  const upperY = upperSide === 'A' ? yA : upperSide === 'B' ? yB : yA;
  const lowerY = upperSide === 'A' ? yB : upperSide === 'B' ? yA : yB;
  const clearance = actualDelta >= 0.5 ? actualDelta : crossing.clearance;

  return {
    roadA, roadB, nameA, nameB, yA, yB, upperSide, upperRoad, lowerRoad, upperName, lowerName,
    upperY, lowerY, actualDelta, clearance, separated: upperSide !== 'same',
  };
}
