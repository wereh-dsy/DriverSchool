import { nearestT, tangentAt } from './geometry';
import { ROAD_PRESETS } from './presets';
import type { CityProject, RoadPath, RoadPresetId } from './types';

function fullRoadText(project: CityProject, road: RoadPath): string {
  const regName = road.roadNameId ? project.roadNames?.[road.roadNameId]?.primaryText : undefined;
  const rangeNames = road.nameRanges.map(r => r.name);
  return [road.name, regName, ...rangeNames].filter(Boolean).join(' ');
}

function isLinjiangMainRoad(project: CityProject, road: RoadPath): boolean {
  const text = fullRoadText(project, road);
  return text.includes('临江') && !text.includes('辅路') && !road.serviceRoad;
}

function isLinjiangFrontageRoad(project: CityProject, road: RoadPath, linjiangMainIds: Set<string>, linjiangCorridorIds: Set<string>): boolean {
  const text = fullRoadText(project, road);
  if (text.includes('次干')) return false;
  if (text.includes('临江') && text.includes('辅路')) return true;
  if (road.serviceRoad && (linjiangMainIds.has(road.serviceRoad.mainRoadId) || linjiangCorridorIds.has(road.serviceRoad.corridorId))) {
    return true;
  }
  return false;
}

function inferSideRelativeToMain(road: RoadPath, main: RoadPath): 'left' | 'right' {
  const mid = road.controls[Math.floor(road.controls.length / 2)] ?? road.controls[0]!;
  const near = nearestT(main, mid);
  const tan = tangentAt(main, near.t);
  const cross = tan.x * (mid.z - near.point.z) - tan.z * (mid.x - near.point.x);
  return cross < 0 ? 'left' : 'right';
}

/**
 * One-time separation of Urban Secondary (城市次干路) vs Frontage/Service Roads (辅路).
 * Keeps ONLY 临江路's two frontage roads as 辅路 ('service'), ensuring other roads
 * (such as 城市次干路 'secondary') are never misclassified as frontage roads.
 */
export function migrateSecondaryAndServiceRoads(project: CityProject): boolean {
  if (project.serviceRoadSeparationVersion === 1) return false;
  project.serviceRoadSeparationVersion = 1;

  const linjiangMains = project.roads.filter(r => isLinjiangMainRoad(project, r));
  const linjiangMainIds = new Set(linjiangMains.map(r => r.id));
  const linjiangCorridorIds = new Set<string>();
  for (const c of project.expresswayCorridors ?? []) {
    if (c.name.includes('临江') || c.roadIds.some(id => linjiangMainIds.has(id))) {
      linjiangCorridorIds.add(c.id);
    }
  }

  const primaryLinjiang = linjiangMains[0];
  const linjiangServiceIds = new Set<string>();
  let changed = false;

  for (const road of project.roads) {
    if (isLinjiangFrontageRoad(project, road, linjiangMainIds, linjiangCorridorIds)) {
      linjiangServiceIds.add(road.id);
      if (road.presetId === 'secondary' || road.presetId === 'local') {
        road.presetId = 'service';
        changed = true;
      }
      for (const spec of road.sectionSpecs ?? []) {
        if (spec.presetId === 'secondary') { spec.presetId = 'service'; changed = true; }
      }
      if (!road.serviceRoad && primaryLinjiang) {
        const text = fullRoadText(project, road);
        const side: 'left' | 'right' = text.includes('左') ? 'left'
          : text.includes('右') ? 'right' : inferSideRelativeToMain(road, primaryLinjiang);
        const corridorId = project.expresswayCorridors?.find(c => c.roadIds.includes(primaryLinjiang.id))?.id
          ?? `corridor:${primaryLinjiang.id}`;
        road.serviceRoad = { corridorId, mainRoadId: primaryLinjiang.id, side };
        changed = true;
      }
      continue;
    }

    if (road.serviceRoad) {
      road.serviceRoad = undefined;
      changed = true;
    }
    if (road.presetId === 'service') {
      road.presetId = 'secondary';
      changed = true;
    }
    for (const spec of road.sectionSpecs ?? []) {
      if (spec.presetId === 'service') { spec.presetId = 'secondary'; changed = true; }
    }
  }

  if (project.roadAssociations?.length) {
    const beforeLen = project.roadAssociations.length;
    project.roadAssociations = project.roadAssociations.filter(
      a => a.kind !== 'service' || linjiangServiceIds.has(a.targetRoadId),
    );
    if (project.roadAssociations.length !== beforeLen) changed = true;
  }

  return changed;
}

/** Explicitly converts/detaches a road from 辅路 into an independent road grade (default: 城市次干路). */
export function convertServiceRoadToIndependent(project: CityProject, roadId: string, presetId: RoadPresetId = 'secondary'): void {
  const road = project.roads.find(r => r.id === roadId);
  if (!road || road.locked) throw new Error('道路不存在或已锁定。');
  road.serviceRoad = undefined;
  road.presetId = presetId;
  if (road.speedLimit === ROAD_PRESETS.service.speed && ROAD_PRESETS[presetId]) {
    road.speedLimit = ROAD_PRESETS[presetId].speed;
  }
  if (project.roadAssociations?.length) {
    project.roadAssociations = project.roadAssociations.filter(a => !(a.kind === 'service' && a.targetRoadId === roadId));
  }
  for (const corridor of project.expresswayCorridors ?? []) {
    for (const route of corridor.routes) {
      if (route.kind === 'service') route.roadIds = route.roadIds.filter(id => id !== roadId);
    }
  }
}
