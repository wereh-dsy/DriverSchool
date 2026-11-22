import { nearestT, pointOnRoadAt } from './geometry';
import { recalculateRoadElevations, syncLegacyViewsFromUnifiedStructures } from './RoadStructures';
import type { CityProject, Point, RoadPath, RoadStructureUnit } from './types';

interface LockableInterval {
  id: string;
  locked?: boolean;
  lockedStartPoint?: Point;
  lockedEndPoint?: Point;
}

interface LockableStationPoint {
  id: string;
  t: number;
  locked?: boolean;
  anchorPoint?: Point;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function shiftPoint(point: Point | undefined, delta?: { dx: number; dz: number }): Point | undefined {
  if (!point || !delta) return point;
  return { x: point.x + delta.dx, y: point.y, z: point.z + delta.dz };
}

function captureEndpointLock(
  road: RoadPath,
  startT: number,
  endT: number,
  item: LockableInterval,
  locked: boolean,
): void {
  item.locked = locked;
  if (locked) {
    item.lockedStartPoint = pointOnRoadAt(road, startT);
    item.lockedEndPoint = pointOnRoadAt(road, endT);
  } else {
    item.lockedStartPoint = undefined;
    item.lockedEndPoint = undefined;
  }
}

function reanchorSpan(
  road: RoadPath,
  item: LockableInterval,
  getSpan: () => [number, number],
  setSpan: (start: number, end: number) => void,
  wholeRoadDelta?: { dx: number; dz: number },
): boolean {
  if (!item.locked) return false;
  if (wholeRoadDelta) {
    item.lockedStartPoint = shiftPoint(item.lockedStartPoint, wholeRoadDelta);
    item.lockedEndPoint = shiftPoint(item.lockedEndPoint, wholeRoadDelta);
    return false;
  }
  const [curStart, curEnd] = getSpan();
  const startAnchor = item.lockedStartPoint ?? pointOnRoadAt(road, curStart);
  const endAnchor = item.lockedEndPoint ?? pointOnRoadAt(road, curEnd);
  let nextStart = clamp01(nearestT(road, startAnchor).t);
  let nextEnd = clamp01(nearestT(road, endAnchor).t);
  if (nextEnd < nextStart) [nextStart, nextEnd] = [nextEnd, nextStart];
  if (nextEnd - nextStart < 1e-4) {
    nextStart = clamp01(nextStart - 5e-4);
    nextEnd = clamp01(nextStart + 1e-3);
  }
  const roundedStart = Number(nextStart.toFixed(6));
  const roundedEnd = Number(nextEnd.toFixed(6));
  const changed = Math.abs(roundedStart - curStart) > 1e-6 || Math.abs(roundedEnd - curEnd) > 1e-6;
  setSpan(roundedStart, roundedEnd);
  item.lockedStartPoint = pointOnRoadAt(road, roundedStart);
  item.lockedEndPoint = pointOnRoadAt(road, roundedEnd);
  return changed;
}

function reanchorSingleStation(
  road: RoadPath,
  item: LockableStationPoint,
  wholeRoadDelta?: { dx: number; dz: number },
): boolean {
  if (!item.locked) return false;
  if (wholeRoadDelta) {
    item.anchorPoint = shiftPoint(item.anchorPoint, wholeRoadDelta);
    return false;
  }
  const anchor = item.anchorPoint ?? pointOnRoadAt(road, item.t);
  const nextT = Number(clamp01(nearestT(road, anchor).t).toFixed(6));
  const changed = Math.abs(nextT - item.t) > 1e-6;
  item.t = nextT;
  item.anchorPoint = pointOnRoadAt(road, nextT);
  return changed;
}

/** Toggles absolute world-position locking for a unified RoadStructureUnit (overpass / underpass). */
export function toggleStructureStationLock(
  project: CityProject,
  roadId: string,
  unitId: string,
  locked?: boolean,
): RoadStructureUnit {
  const road = project.roads.find(r => r.id === roadId);
  const unit = project.roadStructures?.find(u => u.id === unitId && u.roadId === roadId);
  if (!road || !unit) throw new Error('道路或结构区段不存在。');
  const nextLocked = locked ?? !unit.locked;
  captureEndpointLock(road, unit.startT, unit.endT, unit, nextLocked);
  if (nextLocked) {
    unit.decision = unit.decision === 'auto' ? 'user-edited' : unit.decision;
  }
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return unit;
}

/** Toggles absolute world-position locking for any ratio-based interval array on RoadPath. */
export function toggleRangeStationLock(
  project: CityProject,
  roadId: string,
  collection: 'nameRanges' | 'speedRanges' | 'sectionSpecs' | 'structureRanges',
  itemId: string,
  locked?: boolean,
): boolean {
  const road = project.roads.find(r => r.id === roadId);
  const list = road?.[collection] as Array<LockableInterval & { start: number; end: number }> | undefined;
  const item = list?.find(entry => entry.id === itemId);
  if (!road || !item) return false;
  const nextLocked = locked ?? !item.locked;
  captureEndpointLock(road, item.start, item.end, item, nextLocked);
  return nextLocked;
}

/** Toggles absolute world-position locking for an elevation anchor or elevation key on RoadPath. */
export function toggleElevationPointLock(
  project: CityProject,
  roadId: string,
  kind: 'anchor' | 'key',
  itemId: string,
  locked?: boolean,
): boolean {
  const road = project.roads.find(r => r.id === roadId);
  if (!road) return false;
  const list: LockableStationPoint[] | undefined =
    kind === 'anchor' ? road.elevationModel?.anchors : road.elevationKeys;
  const item = list?.find(entry => entry.id === itemId);
  if (!item) return false;
  const nextLocked = locked ?? !item.locked;
  item.locked = nextLocked;
  item.anchorPoint = nextLocked ? pointOnRoadAt(road, item.t) : undefined;
  return nextLocked;
}

/**
 * Re-anchors all locked ratio-based intervals and stations back to their locked real-world
 * coordinates on `road` after extending, endpoint-dragging, or editing the road geometry.
 */
export function reconcileLockedRoadStations(
  project: CityProject,
  road: RoadPath,
  wholeRoadDelta?: { dx: number; dz: number },
): number {
  let updated = 0;

  for (const unit of project.roadStructures ?? []) {
    if (unit.roadId !== road.id) continue;
    if (reanchorSpan(
      road,
      unit,
      () => [unit.startT, unit.endT],
      (start, end) => { unit.startT = start; unit.endT = end; },
      wholeRoadDelta,
    )) {
      updated++;
    }
  }

  for (const collection of ['structureRanges', 'sectionSpecs', 'nameRanges', 'speedRanges'] as const) {
    const list = road[collection] as Array<LockableInterval & { start: number; end: number }> | undefined;
    if (!list?.length) continue;
    for (const item of list) {
      if (reanchorSpan(
        road,
        item,
        () => [item.start, item.end],
        (start, end) => { item.start = start; item.end = end; },
        wholeRoadDelta,
      )) {
        updated++;
      }
    }
  }

  for (const anchor of road.elevationModel?.anchors ?? []) {
    if (reanchorSingleStation(road, anchor, wholeRoadDelta)) updated++;
  }
  for (const key of road.elevationKeys) {
    if (reanchorSingleStation(road, key, wholeRoadDelta)) updated++;
  }

  if (updated > 0) {
    recalculateRoadElevations(project, new Set([road.id]));
    syncLegacyViewsFromUnifiedStructures(project, new Set([road.id]));
  }
  return updated;
}
