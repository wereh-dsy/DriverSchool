import { heightAt, nearestT, planarRoadSample, pointOnRoadAt } from './geometry';
import { planId } from './PlanningGeometry';
import { roadDisplayName } from './RoadDirections';
import { isFullSpanBaseUnit, isRoundaboutControlledCrossing, relativeRoadHeight, terrainHeightAt } from './RoadElevation';
import type {
  CityProject, Point, RoadCrossing, RoadPath, RoadStructureCause, RoadStructureUnit,
  UnifiedStructureKind, WaterCrossing,
} from './types';

export { isFullSpanBaseUnit };

export const UNIFIED_STRUCTURE_LABELS: Record<UnifiedStructureKind, string> = {
  ground: '地面',
  overpass: '上跨',
  underpass: '下穿',
};

export const STRUCTURE_CAUSE_LABELS: Record<RoadStructureCause['source'], string> = {
  expressway: '道路主动设置',
  'road-crossing': '道路交叉',
  'railway-crossing': '跨越/下穿铁路',
  'river-crossing': '跨越/下穿水系',
  'section-spec': '路段断面配置',
  'elevation-manual': '手动结构区间',
  'legacy-migrated': '旧版方案迁移',
};

export interface StructureOverlapOrAdjacent {
  id: string;
  roadId: string;
  roadName: string;
  relation: 'overlap' | 'adjacent';
  unitA: RoadStructureUnit;
  unitB: RoadStructureUnit;
  overlapStartT?: number;
  overlapEndT?: number;
  gapMeters: number;
  kindConflict: boolean;
  message: string;
}

export type ElevationAuditSeverity = 'info' | 'decision-needed' | 'elevation-warning' | 'critical-conflict';

export interface RoadElevationWarning {
  id: string;
  severity: ElevationAuditSeverity;
  roadId: string;
  roadName: string;
  structureId?: string;
  structureName?: string;
  stationT?: number;
  distanceMeters?: number;
  causes: string[];
  computedResult: string;
  title: string;
  detail: string;
  suggestion: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function stableStructId(roadId: string, key: string, taken: Set<string>): string {
  const base = `struct:${roadId}:${key}`;
  if (!taken.has(base)) { taken.add(base); return base; }
  let i = 2;
  while (taken.has(`${base}#${i}`)) i++;
  const id = `${base}#${i}`;
  taken.add(id);
  return id;
}

function roadSlopeLimits(road: RoadPath): { preferredPct: number; warnPct: number; hardPct: number } {
  if (road.presetId === 'highway' || road.presetId === 'expressway' || road.speedLimit >= 80) {
    return { preferredPct: 4.5, warnPct: 6.0, hardPct: 8.5 };
  }
  if (road.presetId === 'arterial' || road.speedLimit >= 55) {
    return { preferredPct: 5.5, warnPct: 8.0, hardPct: 10.5 };
  }
  return { preferredPct: 6.5, warnPct: 10.0, hardPct: 12.0 };
}

function defaultCauseHalfSpanT(roadLength: number, source: RoadStructureCause['source']): number {
  const halfMeters = source === 'railway-crossing' ? 42 : source === 'river-crossing' ? 38 : 35;
  return clamp(halfMeters / Math.max(80, roadLength), 0.025, 0.14);
}

function isExcludedCause(project: CityProject, roadId: string, causeKey: string, t: number): boolean {
  if (project.roadStructureExclusions?.some(e => e.roadId === roadId && e.causeKey === causeKey)) return true;
  if (project.engineeringExclusions?.some(e => e.roadId === roadId && t >= e.start - 1e-6 && t <= e.end + 1e-6
    && (e.obstacleIds?.includes(causeKey.replace(/^water:/, '')) || e.crossingIds?.includes(causeKey.replace(/^crossing:/, ''))))) {
    return true;
  }
  return false;
}

function crossingCauseForRoad(project: CityProject, road: RoadPath, crossing: RoadCrossing): RoadStructureCause | undefined {
  if (crossing.relation === 'same' || crossing.relation === 'agent') return undefined;
  if (isRoundaboutControlledCrossing(project, crossing)) return undefined;
  const isA = crossing.roadA === road.id;
  if (!isA && crossing.roadB !== road.id) return undefined;
  const otherId = isA ? crossing.roadB : crossing.roadA;
  const otherRoad = project.roads.find(r => r.id === otherId);
  const t = isA ? crossing.tA : crossing.tB;

  let desiredKind: 'overpass' | 'underpass' | undefined;
  if (crossing.relation === 'a-over') desiredKind = isA ? 'overpass' : undefined;
  else if (crossing.relation === 'b-over') desiredKind = !isA ? 'overpass' : undefined;
  else if (crossing.relation === 'a-under') desiredKind = isA ? 'underpass' : undefined;
  else if (crossing.relation === 'b-under') desiredKind = !isA ? 'underpass' : undefined;
  if (!desiredKind) return undefined;

  // If the crossing was resolved by existing road elevation (e.g. ground road above subterranean tunnel,
  // or elevated expressway already >= minClearance above ground cross street), avoid spurious local bumps.
  const minClearance = Math.max(4.5, crossing.clearance || 6);
  if (crossing.elevationResolved && desiredKind === 'overpass') {
    const terrainY = terrainHeightAt(project, crossing.point);
    const roadY = pointOnRoadAt(road, t).y + heightAt(project, road, t);
    const otherT = isA ? crossing.tB : crossing.tA;
    const otherY = otherRoad ? pointOnRoadAt(otherRoad, otherT).y + heightAt(project, otherRoad, otherT) : terrainY;
    if (roadY - otherY >= minClearance - 0.3) {
      return undefined;
    }
    const otherTunnel = otherRoad?.elevationModel?.structure === 'tunnel';
    if (otherTunnel && Math.abs(roadY - terrainY) <= 1.2) return undefined;
  }

  return {
    id: `crossing:${crossing.id}`,
    source: 'road-crossing',
    sourceId: crossing.id,
    stationT: t,
    obstacleId: otherId,
    obstacleType: 'road',
    obstacleName: otherRoad ? roadDisplayName(project, otherRoad) : otherId,
    desiredKind,
    minClearance,
    note: `${desiredKind === 'overpass' ? '上跨' : '下穿'}${otherRoad ? roadDisplayName(project, otherRoad) : otherId}`,
  };
}

function waterCauseForRoad(project: CityProject, road: RoadPath, wc: WaterCrossing): RoadStructureCause | undefined {
  if (wc.roadId !== road.id) return undefined;
  const obstacle = project.cityObjects.find(o => o.id === wc.riverId);
  const desiredKind: 'overpass' | 'underpass' = wc.need === 'tunnel' ? 'underpass' : 'overpass';
  const source: RoadStructureCause['source'] = obstacle?.type === 'railway' ? 'railway-crossing' : 'river-crossing';
  const minClearance = source === 'railway-crossing' ? Math.max(6.8, wc.clearance) : Math.max(5.5, wc.clearance);
  return {
    id: `water:${wc.id}`,
    source,
    sourceId: wc.id,
    stationT: wc.tRoad,
    obstacleId: wc.riverId,
    obstacleType: obstacle?.type === 'railway' ? 'railway' : obstacle?.type === 'lake' ? 'lake' : 'river',
    obstacleName: obstacle?.name ?? wc.riverId,
    desiredKind,
    minClearance,
    note: `${desiredKind === 'overpass' ? '上跨' : '下穿'}${obstacle?.name ?? '水系/铁路'}`,
  };
}

function explicitRoadRangeCauses(road: RoadPath): Array<{ startT: number; endT: number; cause: RoadStructureCause }> {
  const out: Array<{ startT: number; endT: number; cause: RoadStructureCause }> = [];
  for (const r of road.structureRanges ?? []) {
    if (r.structure === 'ground') continue;
    const desiredKind: 'overpass' | 'underpass' = r.structure === 'tunnel' || r.structure === 'sunken' ? 'underpass' : 'overpass';
    out.push({
      startT: clamp(r.start, 0, 1),
      endT: clamp(r.end, 0, 1),
      cause: {
        id: `range:${r.id}`,
        source: road.presetId === 'expressway' || road.presetId === 'highway' ? 'expressway' : 'section-spec',
        sourceId: r.id,
        stationT: (r.start + r.end) / 2,
        desiredKind,
        minClearance: Math.max(5.5, Math.abs(r.relativeHeight || (desiredKind === 'underpass' ? 7 : 8))),
        note: `${UNIFIED_STRUCTURE_LABELS[desiredKind]}区间`,
      },
    });
  }
  return out;
}

export function formatStructureTitle(unit: RoadStructureUnit): string {
  const kindLabel = UNIFIED_STRUCTURE_LABELS[unit.kind];
  const reasons = unit.causes.map(c => c.obstacleName || STRUCTURE_CAUSE_LABELS[c.source]).filter(Boolean);
  const suffix = reasons.length ? `（${[...new Set(reasons)].slice(0, 2).join('、')}）` : '';
  return `${kindLabel}结构${suffix}`;
}

/**
 * Synchronizes unified RoadStructureUnit entries from all planning sources
 * (expressway settings, road crossings, railway/river crossings, section specs)
 * WITHOUT ever auto-merging or silently deleting distinct user or conflict structures.
 */
export function syncRoadStructures(project: CityProject, affectedRoadIds?: ReadonlySet<string>): void {
  project.roadStructureVersion = 1;
  project.roadStructures ??= [];
  const frozenMainServiceRoads = new Set<string>();
  for (const grp of project.mainServiceConnections ?? []) {
    if (grp.frozen) for (const rid of grp.generatedRoadIds) frozenMainServiceRoads.add(rid);
  }
  const baseTargets = affectedRoadIds ?? new Set(project.roads.map(r => r.id));
  const targetRoadIds = new Set([...baseTargets].filter(id => !frozenMainServiceRoads.has(id)));
  if (!targetRoadIds.size) return;

  const untouched = project.roadStructures.filter(u => !targetRoadIds.has(u.roadId));
  const roadById = new Map(project.roads.map(r => [r.id, r]));
  const unitsByRoad = new Map<string, RoadStructureUnit[]>();
  for (const u of project.roadStructures) {
    if (!targetRoadIds.has(u.roadId)) continue;
    const list = unitsByRoad.get(u.roadId) ?? [];
    list.push(structuredClone(u));
    unitsByRoad.set(u.roadId, list);
  }
  const crossingsByRoad = new Map<string, RoadCrossing[]>();
  for (const c of project.crossings) {
    if (targetRoadIds.has(c.roadA)) {
      const list = crossingsByRoad.get(c.roadA) ?? [];
      list.push(c);
      crossingsByRoad.set(c.roadA, list);
    }
    if (c.roadB !== c.roadA && targetRoadIds.has(c.roadB)) {
      const list = crossingsByRoad.get(c.roadB) ?? [];
      list.push(c);
      crossingsByRoad.set(c.roadB, list);
    }
  }
  const waterByRoad = new Map<string, WaterCrossing[]>();
  for (const wc of project.waterCrossings) {
    if (!targetRoadIds.has(wc.roadId)) continue;
    const list = waterByRoad.get(wc.roadId) ?? [];
    list.push(wc);
    waterByRoad.set(wc.roadId, list);
  }
  const updated: RoadStructureUnit[] = [];

  for (const roadId of targetRoadIds) {
    const road = roadById.get(roadId);
    if (!road) continue;
    const sample = planarRoadSample(road);
    const roadLen = Math.max(10, sample.length);
    const existingUnits = unitsByRoad.get(roadId) ?? [];

    // Collect current dynamic causes from crossings + waterCrossings
    const crossingCauses: Array<{ causeKey: string; t: number; cause: RoadStructureCause; defaultSpan: [number, number] }> = [];
    for (const c of crossingsByRoad.get(roadId) ?? []) {
      const cause = crossingCauseForRoad(project, road, c);
      if (!cause) continue;
      const t = c.roadA === road.id ? c.tA : c.tB;
      if (isExcludedCause(project, road.id, cause.id, t)) continue;
      const half = defaultCauseHalfSpanT(roadLen, cause.source);
      crossingCauses.push({
        causeKey: cause.id,
        t,
        cause,
        defaultSpan: [clamp(t - half, 0.01, 0.99), clamp(t + half, 0.01, 0.99)],
      });
    }
    for (const wc of waterByRoad.get(roadId) ?? []) {
      const cause = waterCauseForRoad(project, road, wc);
      if (!cause) continue;
      const t = wc.tRoad;
      if (isExcludedCause(project, road.id, cause.id, t)) continue;
      const half = defaultCauseHalfSpanT(roadLen, cause.source);
      crossingCauses.push({
        causeKey: cause.id,
        t,
        cause,
        defaultSpan: [clamp(t - half, 0.01, 0.99), clamp(t + half, 0.01, 0.99)],
      });
    }

    const currentByUnit: RoadStructureUnit[] = [];
    const takenIds = new Set(existingUnits.map(u => u.id));

    // Step 1: Retain user-edited / user-merged / user-independent units cleanly, refreshing still-valid dynamic causes
    for (const unit of existingUnits) {
      const staticCauses = unit.causes.filter(c => c.source !== 'road-crossing' && c.source !== 'railway-crossing' && c.source !== 'river-crossing');
      const liveCrossings: RoadStructureCause[] = [];
      for (const c of unit.causes) {
        if (c.source !== 'road-crossing' && c.source !== 'railway-crossing' && c.source !== 'river-crossing') continue;
        const active = crossingCauses.find(cc => cc.causeKey === c.id);
        if (active) {
          liveCrossings.push(active.cause);
          continue;
        }
        // Keep user-authored Agent Interchange crossing structures linked while crossing stays in 'agent' mode.
        if (c.source === 'road-crossing' && c.sourceId && unit.decision !== 'auto') {
          const crossing = project.crossings.find(x => x.id === c.sourceId);
          if (crossing && crossing.relation === 'agent') {
            const isA = crossing.roadA === road.id;
            const otherId = isA ? crossing.roadB : crossing.roadA;
            const otherRoad = project.roads.find(r => r.id === otherId);
            liveCrossings.push({
              ...c,
              stationT: isA ? crossing.tA : crossing.tB,
              obstacleId: otherId,
              obstacleName: otherRoad ? roadDisplayName(project, otherRoad) : c.obstacleName,
              minClearance: Math.max(4.5, crossing.clearance || c.minClearance || 6),
            });
          }
        }
      }
      const nextCauses = [...staticCauses, ...liveCrossings];
      if (!nextCauses.length && (unit.decision === 'auto' || unit.causes.every(c => c.source === 'road-crossing'))) continue;
      unit.causes = nextCauses.length ? nextCauses : unit.causes;
      unit.requiredClearance = Math.max(4.5, ...unit.causes.map(c => c.minClearance || 6));
      currentByUnit.push(unit);
    }

    const coveredDynamicKeys = new Set(currentByUnit.flatMap(u => u.causes.map(c => c.id)));

    // Step 2: Ensure explicit road/expressway ranges exist as authored units (absorbing enclosed matching causes if unowned)
    for (const { startT, endT, cause } of explicitRoadRangeCauses(road)) {
      if (coveredDynamicKeys.has(cause.id)) continue;
      if (isExcludedCause(project, road.id, cause.id, (startT + endT) / 2)) continue;
      // Check if an existing unit already owns this range cause ID or same explicit expressway span
      const owner = currentByUnit.find(u => u.id === cause.sourceId || u.causes.some(c => c.id === cause.id));
      if (!owner && !currentByUnit.some(u => u.decision !== 'auto' && u.kind === cause.desiredKind && Math.abs(u.startT - startT) < 0.01 && Math.abs(u.endT - endT) < 0.01)) {
        const unit: RoadStructureUnit = {
          id: stableStructId(road.id, cause.id, takenIds),
          roadId: road.id,
          kind: cause.desiredKind,
          startT,
          endT,
          causes: [cause],
          decision: 'user-edited',
          computedRelativeHeight: cause.desiredKind === 'overpass' ? 8 : -7,
          transitionStartT: startT,
          transitionEndT: endT,
          entrySlopePct: 0,
          exitSlopePct: 0,
          requiredClearance: cause.minClearance,
        };
        currentByUnit.push(unit);
        coveredDynamicKeys.add(cause.id);
      }
    }

    // Step 3: Attach unowned crossing/waterCrossing causes:
    //  - If enclosed by an active FINITE authored continuous unit of matching kind (Scene B: expressway tunnel enclosing river+rail), attach cause to that unit!
    //  - Never swallow localized crossing units into a full-span [0, 1] elevated road carrier.
    //  - Otherwise create an independent 'auto' unit (NEVER auto-merging with another crossing unit!).
    for (const item of crossingCauses) {
      if (coveredDynamicKeys.has(item.causeKey)) continue;
      const enclosingAuthored = currentByUnit.find(u =>
        (u.decision === 'user-edited' || u.decision === 'user-merged' || u.causes.some(c => c.source === 'expressway' || c.source === 'section-spec'))
        && (!isFullSpanBaseUnit(u) || item.cause.source !== 'road-crossing')
        && u.kind === item.cause.desiredKind
        && item.t >= u.startT - 1e-4 && item.t <= u.endT + 1e-4,
      );
      if (enclosingAuthored) {
        enclosingAuthored.causes.push(item.cause);
        enclosingAuthored.requiredClearance = Math.max(enclosingAuthored.requiredClearance, item.cause.minClearance);
        coveredDynamicKeys.add(item.causeKey);
        continue;
      }
      currentByUnit.push({
        id: stableStructId(road.id, item.causeKey, takenIds),
        roadId: road.id,
        kind: item.cause.desiredKind,
        startT: item.defaultSpan[0],
        endT: item.defaultSpan[1],
        causes: [item.cause],
        decision: 'auto',
        computedRelativeHeight: item.cause.desiredKind === 'overpass' ? item.cause.minClearance : -item.cause.minClearance,
        transitionStartT: item.defaultSpan[0],
        transitionEndT: item.defaultSpan[1],
        entrySlopePct: 0,
        exitSlopePct: 0,
        requiredClearance: item.cause.minClearance,
      });
      coveredDynamicKeys.add(item.causeKey);
    }

    currentByUnit.sort((a, b) => a.startT - b.startT || a.endT - b.endT);
    updated.push(...currentByUnit);
  }

  project.roadStructures = [...untouched, ...updated];
  recalculateRoadElevations(project, targetRoadIds);
  syncLegacyViewsFromUnifiedStructures(project, targetRoadIds);
}

/** Whole-road coordinated automatic longitudinal elevation & transition planner (Phase 4). */
export function recalculateRoadElevations(project: CityProject, roadIds?: ReadonlySet<string>): void {
  const frozenMainServiceRoads = new Set<string>();
  for (const grp of project.mainServiceConnections ?? []) {
    if (grp.frozen) for (const rid of grp.generatedRoadIds) frozenMainServiceRoads.add(rid);
  }
  const structures = project.roadStructures ?? [];
  const targets = (roadIds ? project.roads.filter(r => roadIds.has(r.id)) : project.roads)
    .filter(r => !frozenMainServiceRoads.has(r.id));

  for (const road of targets) {
    const units = structures
      .filter(s => s.roadId === road.id)
      .sort((a, b) => ((a.startT + a.endT) / 2) - ((b.startT + b.endT) / 2));
    if (!units.length) continue;

    const sample = planarRoadSample(road);
    const L = Math.max(10, sample.length);
    const { preferredPct } = roadSlopeLimits(road);
    const preferredSlope = preferredPct / 100;

    // Preserve any whole-road [0, 1] carrier baseline without inflating it for single crossings
    const baseUnit = units.find(isFullSpanBaseUnit);
    if (baseUnit) {
      const midTerrain = terrainHeightAt(project, pointOnRoadAt(road, 0.5));
      const baseTarget = baseUnit.manualRelativeHeight
        ?? (road.elevationModel?.structure === 'ground' ? 0 : baseUnit.computedRelativeHeight);
      baseUnit.computedRelativeHeight = Number(baseTarget.toFixed(2));
      baseUnit.computedAbsoluteY = Number((midTerrain + baseUnit.computedRelativeHeight).toFixed(2));
      baseUnit.transitionStartT = 0;
      baseUnit.transitionEndT = 1;
      baseUnit.entrySlopePct = 0;
      baseUnit.exitSlopePct = 0;
    }

    const baseHeightConst = baseUnit
      ? baseUnit.computedRelativeHeight
      : (road.elevationModel?.referenceHeight ?? 0);
    const hasAnchors = Boolean(road.elevationModel?.anchors?.length);
    const localUnits = units.filter(u => u !== baseUnit);

    // 1. Compute target height/depth per localized unit from its causes and obstacle clearance (or manualRelativeHeight)
    for (const s of localUnits) {
      const midT = clamp((s.startT + s.endT) / 2, 0, 1);
      const localTerrain = terrainHeightAt(project, pointOnRoadAt(road, midT));
      let neededClearance = Math.max(4.5, s.requiredClearance || 6, ...s.causes.map(c => c.minClearance || 6));

      // Account for crossed obstacle elevation when crossing a road
      let obstacleRelativeY = 0;
      let hasRoadObstacle = false;
      for (const cause of s.causes) {
        if (cause.source === 'road-crossing' && cause.obstacleId) {
          const other = project.roads.find(r => r.id === cause.obstacleId);
          const crossing = project.crossings.find(c => c.id === cause.sourceId);
          if (other && crossing) {
            hasRoadObstacle = true;
            const otherT = crossing.roadA === other.id ? crossing.tA : crossing.tB;
            const otherPt = pointOnRoadAt(other, otherT);
            const otherY = otherPt.y + heightAt(project, other, otherT);
            obstacleRelativeY = s.kind === 'overpass'
              ? Math.max(obstacleRelativeY, otherY - localTerrain)
              : Math.min(obstacleRelativeY, otherY - localTerrain);
          }
        }
        if (cause.source === 'railway-crossing') neededClearance = Math.max(neededClearance, 7.0);
        if (cause.source === 'river-crossing' && s.kind === 'underpass') neededClearance = Math.max(neededClearance, 7.5);
      }

      if (s.manualRelativeHeight !== undefined && Number.isFinite(s.manualRelativeHeight)) {
        s.computedRelativeHeight = Number(s.manualRelativeHeight.toFixed(2));
      } else if (s.kind === 'overpass') {
        s.computedRelativeHeight = Number(Math.max(neededClearance, obstacleRelativeY + neededClearance, baseHeightConst).toFixed(2));
      } else {
        const onlyRoadUnderpassAndOtherElevated = hasRoadObstacle
          && s.causes.every(c => c.source === 'road-crossing')
          && obstacleRelativeY >= neededClearance;
        const underRel = onlyRoadUnderpassAndOtherElevated ? 0 : Math.min(-neededClearance, obstacleRelativeY - neededClearance);
        s.computedRelativeHeight = Number(underRel.toFixed(2));
      }
      const midPt = pointOnRoadAt(road, midT);
      s.computedAbsoluteY = Number((road.elevationModel ? (localTerrain + s.computedRelativeHeight) : (midPt.y + s.computedRelativeHeight)).toFixed(2));
      const hasWaterOrRail = s.causes.some(c => c.source === 'railway-crossing' || c.source === 'river-crossing');
      s.actualClearance = (hasRoadObstacle || hasWaterOrRail)
        ? Number(Math.abs(s.computedRelativeHeight - obstacleRelativeY).toFixed(2))
        : undefined;
    }

    // 2. Coordinate continuous longitudinal transitions smoothly from the road's baseline height (e.g. 0m or +8m)
    const isRoadCrossing = (s: RoadStructureUnit) => s.causes.some(c => c.source === 'road-crossing');
    const minDefaultRamp = (s: RoadStructureUnit) => (isRoadCrossing(s) ? 140 : 35);
    const desiredSlopeFor = (s: RoadStructureUnit) => (isRoadCrossing(s) ? Math.min(preferredSlope, 0.032) : preferredSlope);
    const rbZones = (project.roundabouts ?? [])
      .filter(rb => rb.roadIds.includes(road.id))
      .map(rb => {
        const t = nearestT(road, rb.center).t;
        const padT = clamp((rb.outerRadius + 6) / L, 0.005, 0.25);
        return { t, startSafeT: clamp(t - padT, 0, 1), endSafeT: clamp(t + padT, 0, 1) };
      });

    for (let i = 0; i < localUnits.length; i++) {
      const s = localUnits[i]!;
      const prev = i > 0 ? localUnits[i - 1]! : undefined;
      const next = i + 1 < localUnits.length ? localUnits[i + 1]! : undefined;

      const baseAtStart = hasAnchors ? relativeRoadHeight(road, s.startT) : baseHeightConst;
      const baseAtEnd = hasAnchors ? relativeRoadHeight(road, s.endT) : baseHeightConst;
      const deltaEntry = Math.abs(s.computedRelativeHeight - baseAtStart);
      const deltaExit = Math.abs(s.computedRelativeHeight - baseAtEnd);
      const unitSlope = desiredSlopeFor(s);

      const entryMetersWanted = s.transitionLengthMeters !== undefined
        ? Math.max(20, s.transitionLengthMeters)
        : Math.max(minDefaultRamp(s), deltaEntry / unitSlope);
      const exitMetersWanted = s.transitionLengthMeters !== undefined
        ? Math.max(20, s.transitionLengthMeters)
        : Math.max(minDefaultRamp(s), deltaExit / unitSlope);

      const desiredEntryT = clamp(entryMetersWanted / L, 0.015, 0.48);
      const desiredExitT = clamp(exitMetersWanted / L, 0.015, 0.48);

      // Left transition (towards baseline before startT)
      let tStart = s.manualTransitionStartT !== undefined && Number.isFinite(s.manualTransitionStartT)
        ? clamp(s.manualTransitionStartT, prev ? Math.max(0, prev.endT) : 0, s.startT)
        : Math.max(0, s.startT - desiredEntryT);
      if (prev && s.manualTransitionStartT === undefined) {
        const gap = Math.max(0, s.startT - prev.endT);
        if (gap > 1e-5) {
          const prevBaseEnd = hasAnchors ? relativeRoadHeight(road, prev.endT) : baseHeightConst;
          const prevDelta = Math.abs(prev.computedRelativeHeight - prevBaseEnd);
          const prevWanted = prev.transitionLengthMeters !== undefined
            ? Math.max(20, prev.transitionLengthMeters)
            : Math.max(minDefaultRamp(prev), prevDelta / desiredSlopeFor(prev));
          const prevDesiredT = clamp(prevWanted / L, 0.015, 0.48);
          const ratio = desiredEntryT / Math.max(1e-6, prevDesiredT + desiredEntryT);
          const allowedStart = prev.endT + gap * (1 - ratio);
          tStart = Math.max(tStart, allowedStart);
        } else {
          tStart = s.startT;
        }
      }
      if (s.manualTransitionStartT === undefined) {
        for (const rb of rbZones) {
          if (rb.t < s.startT - 1e-4) {
            tStart = Math.max(tStart, Math.min(s.startT, rb.endSafeT));
          }
        }
      }
      s.transitionStartT = Number(clamp(tStart, 0, s.startT).toFixed(5));

      // Right transition (towards baseline after endT)
      let tEnd = s.manualTransitionEndT !== undefined && Number.isFinite(s.manualTransitionEndT)
        ? clamp(s.manualTransitionEndT, s.endT, next ? Math.min(1, next.startT) : 1)
        : Math.min(1, s.endT + desiredExitT);
      if (next && s.manualTransitionEndT === undefined) {
        const gap = Math.max(0, next.startT - s.endT);
        if (gap > 1e-5) {
          const nextBaseStart = hasAnchors ? relativeRoadHeight(road, next.startT) : baseHeightConst;
          const nextDelta = Math.abs(next.computedRelativeHeight - nextBaseStart);
          const nextWanted = next.transitionLengthMeters !== undefined
            ? Math.max(20, next.transitionLengthMeters)
            : Math.max(minDefaultRamp(next), nextDelta / desiredSlopeFor(next));
          const nextDesiredT = clamp(nextWanted / L, 0.015, 0.48);
          const ratio = desiredExitT / Math.max(1e-6, desiredExitT + nextDesiredT);
          const allowedEnd = s.endT + gap * ratio;
          tEnd = Math.min(tEnd, allowedEnd);
        } else {
          tEnd = s.endT;
        }
      }
      if (s.manualTransitionEndT === undefined) {
        for (const rb of rbZones) {
          if (rb.t > s.endT + 1e-4) {
            tEnd = Math.min(tEnd, Math.max(s.endT, rb.startSafeT));
          }
        }
      }
      s.transitionEndT = Number(clamp(tEnd, s.endT, 1).toFixed(5));

      const entryMeters = (s.startT - s.transitionStartT) * L;
      const exitMeters = (s.transitionEndT - s.endT) * L;
      // Max quintic C2 curve slope is 1.875 * |Δh| / Δx
      s.entrySlopePct = entryMeters > 1
        ? Number(((1.875 * deltaEntry / entryMeters) * 100).toFixed(1))
        : (s.startT > 0.005 && deltaEntry > 0.1 ? 99.9 : 0);
      s.exitSlopePct = exitMeters > 1
        ? Number(((1.875 * deltaExit / exitMeters) * 100).toFixed(1))
        : (s.endT < 0.995 && deltaExit > 0.1 ? 99.9 : 0);
    }
  }
}

/** Keeps project.engineering & road.structureRanges cleanly synchronized from authoritative roadStructures (one source of truth). */
export function syncLegacyViewsFromUnifiedStructures(project: CityProject, roadIds?: ReadonlySet<string>): void {
  const structures = project.roadStructures ?? [];
  const targets = roadIds ? project.roads.filter(r => roadIds.has(r.id)) : project.roads;
  const targetSet = new Set(targets.map(r => r.id));

  for (const road of targets) {
    const prevRanges = road.structureRanges ?? [];
    const units = structures.filter(s => s.roadId === road.id).sort((a, b) => a.startT - b.startT);
    if (!units.length && prevRanges.some(r => r.structure === 'ground')) {
      road.structureRanges = prevRanges.filter(r => r.structure === 'ground');
      continue;
    }
    road.structureRanges = units.map(u => {
      const legacySunken = u.kind === 'underpass' && prevRanges.some(
        r => r.structure === 'sunken' && Math.abs(r.start - u.startT) < 0.02 && Math.abs(r.end - u.endT) < 0.02,
      );
      return {
        id: u.id,
        start: u.startT,
        end: u.endT,
        structure: u.kind === 'overpass' ? 'elevated' : legacySunken ? 'sunken' : 'tunnel',
        relativeHeight: u.computedRelativeHeight,
        ...(u.locked ? { locked: true } : {}),
        ...(u.lockedStartPoint ? { lockedStartPoint: { ...u.lockedStartPoint } } : {}),
        ...(u.lockedEndPoint ? { lockedEndPoint: { ...u.lockedEndPoint } } : {}),
      };
    });
  }

  // Keep engineering synchronized with unified structure units so zero conflicting duplicates exist
  const preservedOther = project.engineering.filter(w => !targetSet.has(w.roadId));
  const syncedWorks = structures
    .filter(s => targetSet.has(s.roadId))
    .map(s => {
      const crossingCause = s.causes.find(c => c.source === 'road-crossing');
      const waterCause = s.causes.find(c => c.source === 'river-crossing' || c.source === 'railway-crossing');
      const kind = s.kind === 'underpass' ? 'tunnel' as const
        : waterCause?.source === 'river-crossing' ? 'bridge' as const
          : 'overpass' as const;
      return {
        id: s.id,
        roadId: s.roadId,
        crossingId: crossingCause?.sourceId ?? (waterCause ? `water:${waterCause.sourceId}` : `struct:${s.id}`),
        crossingIds: s.causes.filter(c => c.source === 'road-crossing' && c.sourceId).map(c => c.sourceId!),
        obstacleId: waterCause?.obstacleId,
        obstacleIds: s.causes.filter(c => c.obstacleId).map(c => c.obstacleId!),
        kind,
        startT: s.startT,
        endT: s.endT,
        clearance: s.requiredClearance,
        source: s.decision === 'auto' ? 'auto' as const : 'manual' as const,
        locked: Boolean(s.locked),
        agentTask: false,
      };
    });
  project.engineering = [...preservedOther, ...syncedWorks];
}

/** Detects overlapping and near-adjacent structures for explicit user decision (NEVER auto-merges). */
export function detectStructureConflicts(project: CityProject, roadId?: string, roadIds?: ReadonlySet<string>): StructureOverlapOrAdjacent[] {
  const structures = project.roadStructures ?? [];
  const roads = roadId ? project.roads.filter(r => r.id === roadId) : roadIds ? project.roads.filter(r => roadIds.has(r.id)) : project.roads;
  const results: StructureOverlapOrAdjacent[] = [];

  for (const road of roads) {
    const units = structures.filter(s => s.roadId === road.id && !isFullSpanBaseUnit(s)).sort((a, b) => a.startT - b.startT || a.endT - b.endT);
    const L = Math.max(1, planarRoadSample(road).length);
    const name = roadDisplayName(project, road);

    for (let i = 0; i < units.length; i++) {
      for (let j = i + 1; j < units.length; j++) {
        const a = units[i]!, b = units[j]!;
        const overlapStart = Math.max(a.startT, b.startT);
        const overlapEnd = Math.min(a.endT, b.endT);
        if (overlapEnd - overlapStart > 1e-4) {
          results.push({
            id: `overlap:${a.id}:${b.id}`,
            roadId: road.id,
            roadName: name,
            relation: 'overlap',
            unitA: a,
            unitB: b,
            overlapStartT: overlapStart,
            overlapEndT: overlapEnd,
            gapMeters: 0,
            kindConflict: a.kind !== b.kind,
            message: `${formatStructureTitle(a)}（${(a.startT * 100).toFixed(1)}%–${(a.endT * 100).toFixed(1)}%）与 ${formatStructureTitle(b)}（${(b.startT * 100).toFixed(1)}%–${(b.endT * 100).toFixed(1)}%）在 ${(overlapStart * 100).toFixed(1)}%–${(overlapEnd * 100).toFixed(1)}% 范围发生重叠。`,
          });
          continue;
        }
        // Only check direct consecutive neighbor for near-adjacency if user hasn't marked them independent
        if (j === i + 1) {
          const gapMeters = Math.max(0, (b.startT - a.endT) * L);
          const alreadyIndependent = a.independentFromIds?.includes(b.id) || b.independentFromIds?.includes(a.id);
          if (gapMeters <= 45 && !alreadyIndependent) {
            results.push({
              id: `adjacent:${a.id}:${b.id}`,
              roadId: road.id,
              roadName: name,
              relation: 'adjacent',
              unitA: a,
              unitB: b,
              gapMeters: Number(gapMeters.toFixed(1)),
              kindConflict: a.kind !== b.kind,
              message: `发现两个相邻道路结构（间距 ${gapMeters.toFixed(1)} m）：${formatStructureTitle(a)} 与 ${formatStructureTitle(b)}，是否需要合并为连续结构或保持独立？`,
            });
          }
        }
      }
    }
  }
  return results;
}

/** Generates multi-tier structural and longitudinal elevation audit diagnostics without ever mutating user choices. */
export function auditRoadElevationAndStructures(
  project: CityProject,
  roadId?: string,
  precomputedConflicts?: StructureOverlapOrAdjacent[],
  roadIds?: ReadonlySet<string>,
): RoadElevationWarning[] {
  const warnings: RoadElevationWarning[] = [];
  const conflicts = precomputedConflicts ?? detectStructureConflicts(project, roadId, roadIds);
  const roads = roadId ? project.roads.filter(r => r.id === roadId) : roadIds ? project.roads.filter(r => roadIds.has(r.id)) : project.roads;

  for (const c of conflicts) {
    warnings.push({
      id: c.id,
      severity: c.relation === 'overlap' ? 'decision-needed' : 'info',
      roadId: c.roadId,
      roadName: c.roadName,
      structureId: c.unitA.id,
      structureName: `${formatStructureTitle(c.unitA)} / ${formatStructureTitle(c.unitB)}`,
      stationT: c.overlapStartT ?? c.unitA.endT,
      causes: [...c.unitA.causes.map(x => x.note ?? x.id), ...c.unitB.causes.map(x => x.note ?? x.id)],
      computedResult: c.relation === 'overlap'
        ? `重叠范围 ${((c.overlapStartT ?? 0) * 100).toFixed(1)}%–${((c.overlapEndT ?? 0) * 100).toFixed(1)}%`
        : `结构间距 ${c.gapMeters} m`,
      title: c.relation === 'overlap' ? (c.kindConflict ? '结构重叠且类型冲突（需用户决策）' : '道路结构范围重叠（需用户决策）') : '发现两个相邻道路结构',
      detail: c.message,
      suggestion: c.relation === 'overlap'
        ? '请在「道路结构」面板明确选择合并两个结构、或删除其中之一，系统不会自动合并。'
        : '可选择合并为连续结构，或点击「保持独立」保留中间地面/过渡区段。',
    });
  }

  const structures = project.roadStructures ?? [];
  const roadsById = new Map(project.roads.map(road => [road.id, road]));
  const crossingsById = new Map(project.crossings.map(crossing => [crossing.id, crossing]));
  for (const road of roads) {
    const roadName = roadDisplayName(project, road);
    const L = Math.max(10, planarRoadSample(road).length);
    const { warnPct, hardPct } = roadSlopeLimits(road);
    const units = structures.filter(s => s.roadId === road.id).sort((a, b) => a.startT - b.startT);

    for (const s of units) {
      const sName = formatStructureTitle(s);
      const causeNotes = s.causes.map(c => c.note ?? STRUCTURE_CAUSE_LABELS[c.source]);
      const peakSlope = Math.max(s.entrySlopePct, s.exitSlopePct);

      if (peakSlope > hardPct) {
        warnings.push({
          id: `slope-critical:${s.id}`,
          severity: 'elevation-warning',
          roadId: road.id,
          roadName,
          structureId: s.id,
          structureName: sName,
          stationT: s.entrySlopePct >= s.exitSlopePct ? s.startT : s.endT,
          distanceMeters: Number(((s.startT * L)).toFixed(1)),
          causes: causeNotes,
          computedResult: `入坡 ${s.entrySlopePct.toFixed(1)}% / 出坡 ${s.exitSlopePct.toFixed(1)}%（建议上限 ${warnPct.toFixed(1)}%，极限 ${hardPct.toFixed(1)}%）`,
          title: '结构过渡纵坡过陡',
          detail: `${roadName}「${sName}」纵向过渡距离不足，计算纵坡达 ${peakSlope.toFixed(1)}%。`,
          suggestion: '可缩短/移动结构范围或增加道路引道长度；也可保留约束交由 Agent 优化工程衔接。',
        });
      } else if (peakSlope > warnPct) {
        warnings.push({
          id: `slope-warn:${s.id}`,
          severity: 'elevation-warning',
          roadId: road.id,
          roadName,
          structureId: s.id,
          structureName: sName,
          stationT: s.startT,
          distanceMeters: Number((s.startT * L).toFixed(1)),
          causes: causeNotes,
          computedResult: `计算纵坡 ${peakSlope.toFixed(1)}%（舒适建议 ≤ ${warnPct.toFixed(1)}%）`,
          title: '结构过渡纵坡偏大',
          detail: `${roadName}「${sName}」纵向过渡偏紧。`,
          suggestion: '建议适当加宽前后过渡段，或在导出后交由 Agent 精细顺坡。',
        });
      }

      const roadCauses = s.causes.filter(cause => cause.source === 'road-crossing');
      let checkedRoadCrossings = 0;
      let roadClearanceFailed = false;
      for (const cause of roadCauses) {
        const crossing = cause.sourceId ? crossingsById.get(cause.sourceId) : undefined;
        if (!crossing || (crossing.roadA !== road.id && crossing.roadB !== road.id)) continue;
        // An old structure cause must not turn an intentional flat crossing into
        // a clearance conflict. Agent crossings leave the choice of upper road open.
        if (crossing.relation === 'same' || crossing.decision === 'pending' || isRoundaboutControlledCrossing(project, crossing)) { checkedRoadCrossings++; continue; }
        const sameRoad = crossing.roadA === crossing.roadB;
        const ownIsA = crossing.roadA === road.id && (!sameRoad || Math.abs((cause.stationT ?? s.startT) - crossing.tA) <= Math.abs((cause.stationT ?? s.startT) - crossing.tB));
        const ownT = ownIsA ? crossing.tA : crossing.tB;
        const otherT = ownIsA ? crossing.tB : crossing.tA;
        const other = roadsById.get(ownIsA ? crossing.roadB : crossing.roadA);
        if (!other) continue;
        const point = pointOnRoadAt(road, ownT), otherPoint = pointOnRoadAt(other, otherT);
        const ownY = point.y + heightAt(project, road, ownT), otherY = otherPoint.y + heightAt(project, other, otherT);
        const aIsUpper = crossing.relation === 'a-over' || crossing.relation === 'b-under';
        const gap = crossing.relation === 'agent' ? Math.abs(ownY - otherY) : ownIsA === aIsUpper ? ownY - otherY : otherY - ownY;
        // Compare the requirement and measured elevations of this SAME crossing.
        // A section's reference height is not a minimum gap to every obstacle;
        // neither is the maximum requirement across other crossings in the unit.
        const required = Math.max(4.5, Number.isFinite(cause.minClearance) ? cause.minClearance : crossing.clearance || 6);
        if (!Number.isFinite(gap)) continue;
        checkedRoadCrossings++;
        if (gap >= required - 0.3) continue;
        roadClearanceFailed = true;
        const otherName = roadDisplayName(project, other);
        const reversed = gap < -0.3;
        warnings.push({
          id: `clearance:${s.id}:${cause.id}`, severity: 'critical-conflict', roadId: road.id, roadName,
          structureId: s.id, structureName: sName, stationT: ownT, distanceMeters: Number((ownT * L).toFixed(1)),
          causes: [cause.note ?? cause.id],
          computedResult: `${roadName} ${ownY.toFixed(1)} m / ${otherName} ${otherY.toFixed(1)} m；${reversed ? '指定上层实际低于下层' : `实际标高差 ${gap.toFixed(1)} m < 本交点要求 ${required.toFixed(1)} m`}`,
          title: reversed ? '交叉上下层关系与实际高程不一致' : '立体交叉净空或空间冲突',
          detail: `${roadName}与${otherName}在道路 ${(ownT * 100).toFixed(2)}%（距起点 ${(ownT * L).toFixed(0)}m）处${reversed ? '的实际高程不符合指定上下层关系' : '的标高差不满足该交点要求'}。`,
          suggestion: '请核对该交点两条道路的实际高程、上下层关系及所需净空；不需要因为其他交点的要求而整体抬升本路。',
        });
      }
      // Retain the legacy obstacle check for water/rail and unresolved old imports.
      // Authored span heights (section-spec/expressway/elevation-manual) must not
      // be mixed into water/rail clearance requirements either.
      const environmentCauses = s.causes.filter(cause => cause.source === 'river-crossing' || cause.source === 'railway-crossing');
      const fallbackRequired = environmentCauses.length ? Math.max(4.5, ...environmentCauses.map(cause => cause.minClearance || 6)) : s.requiredClearance;
      const needsFallback = environmentCauses.length > 0 || checkedRoadCrossings === 0;
      if (!roadClearanceFailed && needsFallback && s.actualClearance !== undefined && s.actualClearance < fallbackRequired - 0.3) {
        warnings.push({
          id: `clearance:${s.id}`,
          severity: 'critical-conflict',
          roadId: road.id,
          roadName,
          structureId: s.id,
          structureName: sName,
          stationT: (s.startT + s.endT) / 2,
          causes: causeNotes,
          computedResult: `实际高差 ${s.actualClearance.toFixed(1)} m < 要求净空 ${fallbackRequired.toFixed(1)} m`,
          title: '立体交叉净空或空间冲突',
          detail: `${roadName}「${sName}」净空不满足空间要求。`,
          suggestion: '请检查两路上下层关系，或将其标为 Agent 复杂立交重点处理区域。',
        });
      }
    }
  }

  // Check geometric collisions on crossings that are marked separated yet remain nearly co-planar
  for (const c of project.crossings) {
    if (roadId && c.roadA !== roadId && c.roadB !== roadId) continue;
    if (roadIds && !roadIds.has(c.roadA) && !roadIds.has(c.roadB)) continue;
    if (c.relation === 'same' || c.relation === 'agent') continue;
    if (isRoundaboutControlledCrossing(project, c)) continue;
    const ra = project.roads.find(r => r.id === c.roadA);
    const rb = project.roads.find(r => r.id === c.roadB);
    if (!ra || !rb) continue;
    const ya = pointOnRoadAt(ra, c.tA).y + heightAt(project, ra, c.tA);
    const yb = pointOnRoadAt(rb, c.tB).y + heightAt(project, rb, c.tB);
    if (Math.abs(ya - yb) < 3.5) {
      warnings.push({
        id: `spatial-conflict:${c.id}`,
        severity: 'critical-conflict',
        roadId: ra.id,
        roadName: `${roadDisplayName(project, ra)} × ${roadDisplayName(project, rb)}`,
        stationT: c.tA,
        causes: [`交叉关系 ${c.relation}`],
        computedResult: `两路实际高程差仅 ${Math.abs(ya - yb).toFixed(1)} m`,
        title: '严重空间冲突：交叉高差不足',
        detail: `${roadDisplayName(project, ra)} 与 ${roadDisplayName(project, rb)} 设为立体分离，但两路当前高程曲线几乎重合。`,
        suggestion: '请确认上跨/下穿结构范围或改用不同层高程；Builder 保留原决定，不会静默删改。',
      });
    }
  }

  // Roundabout coplanarity diagnostic: check participating arms' elevations cleanly as one junction node
  for (const rb of project.roundabouts ?? []) {
    if (roadId && !rb.roadIds.includes(roadId)) continue;
    if (roadIds && !rb.roadIds.some(id => roadIds.has(id))) continue;
    const samples: Array<{ road: RoadPath; t: number; y: number }> = [];
    for (const rId of new Set(rb.roadIds)) {
      const r = project.roads.find(item => item.id === rId);
      if (!r) continue;
      const near = nearestT(r, rb.center);
      const y = pointOnRoadAt(r, near.t).y + heightAt(project, r, near.t);
      samples.push({ road: r, t: near.t, y });
    }
    if (samples.length < 2) continue;
    const minY = Math.min(...samples.map(s => s.y));
    const maxY = Math.max(...samples.map(s => s.y));
    if (maxY - minY >= 1.2) {
      const targetSample = roadId ? samples.find(s => s.road.id === roadId) ?? samples[0]! : roadIds ? samples.find(s => roadIds.has(s.road.id)) ?? samples[0]! : samples[0]!;
      const summary = samples.map(s => `${roadDisplayName(project, s.road)} ${s.y >= 0 ? '+' : ''}${s.y.toFixed(1)}m`).join(' / ');
      warnings.push({
        id: `roundabout-elevation:${rb.id}`,
        severity: 'elevation-warning',
        roadId: targetSample.road.id,
        roadName: rb.name,
        stationT: targetSample.t,
        causes: ['环形交叉口统一平面衔接'],
        computedResult: `各接入路高差 ${(maxY - minY).toFixed(1)} m（${summary}）`,
        title: '环岛各接入道路高程尚未统一',
        detail: `${rb.name} 参与道路在环岛处高程不一致，应处于同一环岛衔接平面。`,
        suggestion: '请在环岛面板点击「统一环岛各路衔接高程」，将三条及以上参与道路平滑对齐到同一标高。',
      });
    }
  }

  return warnings;
}

export function addManualRoadStructure(
  project: CityProject,
  roadId: string,
  kind: 'overpass' | 'underpass',
  startT: number,
  endT: number,
  note = '',
): RoadStructureUnit {
  const road = project.roads.find(r => r.id === roadId);
  if (!road || road.locked) throw new Error('道路不存在或已锁定。');
  const s = clamp(Math.min(startT, endT), 0, 0.99);
  const e = clamp(Math.max(startT, endT), 0.01, 1);
  if (e - s < 0.005) throw new Error('结构覆盖范围过短。');

  project.roadStructureVersion = 1;
  project.roadStructures ??= [];
  const unit: RoadStructureUnit = {
    id: planId('struct'),
    roadId,
    kind,
    startT: Number(s.toFixed(5)),
    endT: Number(e.toFixed(5)),
    causes: [{
      id: planId('cause'),
      source: 'elevation-manual',
      stationT: (s + e) / 2,
      desiredKind: kind,
      minClearance: kind === 'overpass' ? 6.5 : 7.0,
      note: note.trim() || `手动设置${UNIFIED_STRUCTURE_LABELS[kind]}`,
    }],
    decision: 'user-edited',
    computedRelativeHeight: kind === 'overpass' ? 6.5 : -7.0,
    transitionStartT: s,
    transitionEndT: e,
    entrySlopePct: 0,
    exitSlopePct: 0,
    requiredClearance: kind === 'overpass' ? 6.5 : 7.0,
    agentNote: note.trim() || undefined,
  };
  project.roadStructures.push(unit);
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return unit;
}

export function mergeRoadStructures(
  project: CityProject,
  roadId: string,
  unitIdA: string,
  unitIdB: string,
  resolvedKind?: 'overpass' | 'underpass',
): RoadStructureUnit {
  project.roadStructures ??= [];
  const a = project.roadStructures.find(u => u.id === unitIdA && u.roadId === roadId);
  const b = project.roadStructures.find(u => u.id === unitIdB && u.roadId === roadId);
  if (!a || !b) throw new Error('待合并的道路结构不存在或已被删除。');
  if (a === b) throw new Error('请选择两个不同的道路结构。');
  if (a.locked || b.locked) throw new Error('待合并范围包含锁定结构，请先解锁。');
  if (a.kind !== b.kind && !resolvedKind) {
    throw new Error('两个结构类型不一致（上跨与下穿冲突），请明确选择合并后的统一结构类型。');
  }
  const kind = resolvedKind ?? a.kind;
  const mergedCauses: RoadStructureCause[] = [];
  const seenCause = new Set<string>();
  for (const c of [...a.causes, ...b.causes]) {
    if (seenCause.has(c.id)) continue;
    seenCause.add(c.id);
    mergedCauses.push({ ...structuredClone(c), desiredKind: kind });
  }
  const merged: RoadStructureUnit = {
    id: a.id,
    roadId,
    kind,
    startT: Number(Math.min(a.startT, b.startT).toFixed(5)),
    endT: Number(Math.max(a.endT, b.endT).toFixed(5)),
    causes: mergedCauses,
    decision: 'user-merged',
    mergeHistory: [
      // Keep the chronological index, but store restore snapshots only on the
      // latest record. Earlier snapshots already live inside previousUnits
      // below; copying them here as well doubles the tree after every merge.
      ...[...(a.mergeHistory ?? []), ...(b.mergeHistory ?? [])].map(h => ({
        mergedAtRevision: h.mergedAtRevision,
        previousUnitIds: [...h.previousUnitIds],
        note: h.note,
      })),
      {
        mergedAtRevision: project.revision,
        previousUnitIds: [a.id, b.id],
        previousUnits: [structuredClone(a), structuredClone(b)],
        note: `合并为${UNIFIED_STRUCTURE_LABELS[kind]}`,
      },
    ],
    computedRelativeHeight: kind === 'overpass'
      ? Math.max(a.computedRelativeHeight, b.computedRelativeHeight, 6)
      : Math.min(a.computedRelativeHeight, b.computedRelativeHeight, -6),
    transitionStartT: Math.min(a.transitionStartT, b.transitionStartT),
    transitionEndT: Math.max(a.transitionEndT, b.transitionEndT),
    entrySlopePct: 0,
    exitSlopePct: 0,
    requiredClearance: Math.max(a.requiredClearance, b.requiredClearance),
    agentNote: [a.agentNote, b.agentNote].filter(Boolean).join('；') || undefined,
  };
  project.roadStructures = project.roadStructures.filter(u => u.id !== a.id && u.id !== b.id);
  project.roadStructures.push(merged);
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return merged;
}

export function restoreMergedRoadStructure(project: CityProject, roadId: string, mergedUnitId: string): RoadStructureUnit[] {
  project.roadStructures ??= [];
  const target = project.roadStructures.find(u => u.id === mergedUnitId && u.roadId === roadId);
  const lastMerge = target?.mergeHistory?.at(-1);
  if (!target || !lastMerge?.previousUnits?.length) {
    throw new Error('该结构没有可恢复的合并前记录。');
  }
  const restored = structuredClone(lastMerge.previousUnits);
  project.roadStructures = project.roadStructures.filter(u => u.id !== mergedUnitId);
  project.roadStructures.push(...restored);
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return restored;
}

export function keepRoadStructuresIndependent(project: CityProject, roadId: string, unitIdA: string, unitIdB: string): void {
  project.roadStructures ??= [];
  const a = project.roadStructures.find(u => u.id === unitIdA && u.roadId === roadId);
  const b = project.roadStructures.find(u => u.id === unitIdB && u.roadId === roadId);
  if (!a || !b) throw new Error('指定道路结构不存在。');
  a.decision = 'user-independent';
  b.decision = 'user-independent';
  a.independentFromIds = [...new Set([...(a.independentFromIds ?? []), b.id])];
  b.independentFromIds = [...new Set([...(b.independentFromIds ?? []), a.id])];
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
}

export function deleteRoadStructure(project: CityProject, roadId: string, unitId: string): void {
  project.roadStructures ??= [];
  const target = project.roadStructures.find(u => u.id === unitId && u.roadId === roadId);
  if (!target) throw new Error('道路结构不存在。');
  if (target.locked) throw new Error('结构已锁定，请先解锁。');
  project.roadStructureExclusions ??= [];
  project.engineeringExclusions ??= [];
  for (const cause of target.causes) {
    if (
      cause.source === 'road-crossing'
      || cause.source === 'railway-crossing'
      || cause.source === 'river-crossing'
      || cause.source === 'section-spec'
      || cause.source === 'expressway'
      || cause.source === 'legacy-migrated'
    ) {
      project.roadStructureExclusions.push({
        id: planId('struct-excl'),
        roadId,
        causeKey: cause.id,
        startT: target.startT,
        endT: target.endT,
      });
    }
    if (cause.source === 'road-crossing' && cause.sourceId) {
      const c = project.crossings.find(x => x.id === cause.sourceId);
      if (c) c.elevationResolved = true;
      project.engineeringExclusions.push({
        id: planId('engineering-exclusion'),
        roadId,
        start: target.startT,
        end: target.endT,
        obstacleIds: cause.obstacleId ? [cause.obstacleId] : [],
        crossingIds: [cause.sourceId],
      });
    } else if ((cause.source === 'river-crossing' || cause.source === 'railway-crossing') && cause.obstacleId) {
      project.engineeringExclusions.push({
        id: planId('engineering-exclusion'),
        roadId,
        start: target.startT,
        end: target.endT,
        obstacleIds: [cause.obstacleId],
        crossingIds: [],
      });
    }
  }
  project.roadStructures = project.roadStructures.filter(u => u.id !== unitId);
  project.engineering = project.engineering.filter(
    w => !(w.id === unitId || (w.roadId === roadId && !w.locked && w.startT < target.endT + 0.01 && w.endT > target.startT - 0.01)),
  );
  // Also trim any overlapping range/spec so syncRoadStructures will not recreate the deleted elevated span
  const roadRef = project.roads.find(r => r.id === roadId);
  if (roadRef && !isFullSpanBaseUnit(target)) {
    roadRef.structureRanges = (roadRef.structureRanges ?? []).flatMap(r => {
      if (r.structure === 'ground' || r.end <= target.startT + 1e-4 || r.start >= target.endT - 1e-4) return [r];
      return [
        { ...r, end: Math.min(r.end, target.startT) },
        { ...r, id: planId('structure'), start: Math.max(r.start, target.endT) },
      ].filter(part => part.end - part.start > 1e-4);
    });
    for (const spec of roadRef.sectionSpecs ?? []) {
      if (spec.structure && spec.structure !== 'ground' && spec.end > target.startT + 1e-4 && spec.start < target.endT - 1e-4) {
        spec.structure = 'ground';
        spec.relativeHeight = 0;
      }
    }
  }
  // Clean dangling independentFromIds references
  for (const u of project.roadStructures) {
    if (u.independentFromIds?.includes(unitId)) {
      u.independentFromIds = u.independentFromIds.filter(id => id !== unitId);
    }
  }
  if (isFullSpanBaseUnit(target)) {
    const road = project.roads.find(r => r.id === roadId);
    if (road) {
      road.elevationModel = {
        schemaVersion: 1,
        structure: 'ground',
        referenceHeight: 0,
        anchors: (road.elevationModel?.anchors ?? []).filter(a => Boolean(a.locked) && Math.abs(a.height) > 1e-4),
      };
      for (const c of road.controls) c.y = 0;
      road.elevationKeys = [];
      for (const spec of road.sectionSpecs ?? []) {
        spec.structure = 'ground';
        spec.relativeHeight = 0;
      }
    }
  }
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
}

export function splitRoadStructure(project: CityProject, roadId: string, unitId: string, splitT?: number): RoadStructureUnit[] {
  project.roadStructures ??= [];
  const target = project.roadStructures.find(u => u.id === unitId && u.roadId === roadId);
  if (!target) throw new Error('道路结构不存在。');
  const cut = splitT ?? (target.startT + target.endT) / 2;
  if (!(cut > target.startT + 0.005 && cut < target.endT - 0.005)) {
    throw new Error('拆分位置必须落在结构内部。');
  }
  const partA: RoadStructureUnit = {
    ...structuredClone(target),
    id: target.id,
    endT: Number(cut.toFixed(5)),
    decision: 'user-independent',
  };
  const partB: RoadStructureUnit = {
    ...structuredClone(target),
    id: planId('struct'),
    startT: Number(cut.toFixed(5)),
    decision: 'user-independent',
  };
  partA.independentFromIds = [...new Set([...(partA.independentFromIds ?? []), partB.id])];
  partB.independentFromIds = [...new Set([...(partB.independentFromIds ?? []), partA.id])];
  project.roadStructures = project.roadStructures.filter(u => u.id !== unitId);
  project.roadStructures.push(partA, partB);
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return [partA, partB];
}

export function resizeRoadStructure(project: CityProject, roadId: string, unitId: string, startT: number, endT: number): void {
  project.roadStructures ??= [];
  const target = project.roadStructures.find(u => u.id === unitId && u.roadId === roadId);
  if (!target || target.locked) throw new Error('道路结构不存在或已锁定。');
  const s = clamp(Math.min(startT, endT), 0, 0.99);
  const e = clamp(Math.max(startT, endT), 0.01, 1);
  if (e - s < 0.005) throw new Error('结构长度过短。');
  target.startT = Number(s.toFixed(5));
  target.endT = Number(e.toFixed(5));
  target.decision = 'user-edited';
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
}

export function setRoadStructureElevation(
  project: CityProject,
  roadId: string,
  unitId: string,
  options: {
    relativeHeight?: number | null;
    absoluteY?: number;
    transitionLengthMeters?: number | null;
    transitionStartT?: number | null;
    transitionEndT?: number | null;
    startT?: number;
    endT?: number;
  },
): void {
  project.roadStructures ??= [];
  const road = project.roads.find(r => r.id === roadId);
  const target = project.roadStructures.find(u => u.id === unitId && u.roadId === roadId);
  if (!road || !target) throw new Error('道路或道路结构不存在。');
  if (road.locked) throw new Error('道路已锁定，无法调整结构高程。');
  if (options.absoluteY !== undefined && Number.isFinite(options.absoluteY)) {
    const midT = clamp((target.startT + target.endT) / 2, 0, 1);
    const ptMid = pointOnRoadAt(road, midT);
    const terrainY = terrainHeightAt(project, ptMid);
    const underlyingShift = road.elevationModel ? terrainY : ptMid.y;
    const neededRel = Number(clamp(options.absoluteY - underlyingShift, -60, 80).toFixed(2));
    target.manualRelativeHeight = neededRel;
    if (isFullSpanBaseUnit(target) && road.elevationModel) {
      road.elevationModel.referenceHeight = neededRel;
    }
  }
  if (options.relativeHeight !== undefined) {
    if (options.relativeHeight === null) {
      delete target.manualRelativeHeight;
    } else if (Number.isFinite(options.relativeHeight)) {
      const clampedH = clamp(options.relativeHeight, -60, 80);
      target.manualRelativeHeight = Number(clampedH.toFixed(2));
      if (isFullSpanBaseUnit(target) && road.elevationModel) {
        road.elevationModel.referenceHeight = target.manualRelativeHeight;
      }
    }
  }
  if (options.transitionLengthMeters !== undefined) {
    if (options.transitionLengthMeters === null) {
      delete target.transitionLengthMeters;
    } else if (Number.isFinite(options.transitionLengthMeters)) {
      target.transitionLengthMeters = Number(clamp(options.transitionLengthMeters, 20, 800).toFixed(0));
    }
  }
  if (options.startT !== undefined && Number.isFinite(options.startT) && !target.locked) {
    const s = clamp(options.startT, 0, target.endT - 0.005);
    target.startT = Number(s.toFixed(5));
    if (target.manualTransitionStartT !== undefined) {
      target.manualTransitionStartT = Math.min(target.manualTransitionStartT, target.startT);
    }
  }
  if (options.endT !== undefined && Number.isFinite(options.endT) && !target.locked) {
    const e = clamp(options.endT, target.startT + 0.005, 1);
    target.endT = Number(e.toFixed(5));
    if (target.manualTransitionEndT !== undefined) {
      target.manualTransitionEndT = Math.max(target.manualTransitionEndT, target.endT);
    }
  }
  if (options.transitionStartT !== undefined && !target.locked) {
    if (options.transitionStartT === null) {
      delete target.manualTransitionStartT;
    } else if (Number.isFinite(options.transitionStartT)) {
      target.manualTransitionStartT = Number(clamp(options.transitionStartT, 0, target.startT).toFixed(5));
    }
  }
  if (options.transitionEndT !== undefined && !target.locked) {
    if (options.transitionEndT === null) {
      delete target.manualTransitionEndT;
    } else if (Number.isFinite(options.transitionEndT)) {
      target.manualTransitionEndT = Number(clamp(options.transitionEndT, target.endT, 1).toFixed(5));
    }
  }
  if (target.decision === 'auto') target.decision = 'user-edited';
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
}

export function updateRoadStructureNote(project: CityProject, roadId: string, unitId: string, agentNote: string): void {
  const target = project.roadStructures?.find(u => u.id === unitId && u.roadId === roadId);
  if (!target) throw new Error('道路结构不存在。');
  target.agentNote = agentNote.trim() || undefined;
}

/** Migrates legacy structureRanges / engineering / elevationModel non-ground data without auto-merging overlapping items. */
export function migrateRoadStructures(project: CityProject): number {
  if (project.roadStructureVersion === 1 && project.roadStructures) return 0;
  project.roadStructureVersion = 1;
  project.roadStructures ??= [];

  let migratedCount = 0;
  for (const w of project.engineering) {
    if (project.roadStructures.some(s => s.id === w.id)) continue;
    const kind: 'overpass' | 'underpass' = w.kind === 'tunnel' ? 'underpass' : 'overpass';
    const causes: RoadStructureCause[] = [];
    if (w.obstacleIds?.length || w.obstacleId) {
      for (const obsId of new Set([...(w.obstacleIds ?? []), ...(w.obstacleId ? [w.obstacleId] : [])])) {
        const obj = project.cityObjects.find(o => o.id === obsId);
        const src: RoadStructureCause['source'] = obj?.type === 'railway' ? 'railway-crossing' : 'river-crossing';
        causes.push({
          id: `water:${w.crossingId.replace(/^water:/, '')}:${obsId}`,
          source: src,
          sourceId: w.crossingId.replace(/^water:/, ''),
          stationT: (w.startT + w.endT) / 2,
          obstacleId: obsId,
          obstacleType: obj?.type === 'railway' ? 'railway' : obj?.type === 'lake' ? 'lake' : 'river',
          obstacleName: obj?.name ?? obsId,
          desiredKind: kind,
          minClearance: Math.max(5, w.clearance || 6),
          note: `迁移自历史工程 (${w.kind})`,
        });
      }
    } else if (w.crossingId && !w.crossingId.startsWith('water:')) {
      causes.push({
        id: `crossing:${w.crossingId}`,
        source: 'road-crossing',
        sourceId: w.crossingId,
        stationT: (w.startT + w.endT) / 2,
        desiredKind: kind,
        minClearance: Math.max(4.5, w.clearance || 6),
        note: `迁移自历史交叉工程 (${w.kind})`,
      });
    } else {
      causes.push({
        id: `legacy:${w.id}`,
        source: 'legacy-migrated',
        sourceId: w.id,
        stationT: (w.startT + w.endT) / 2,
        desiredKind: kind,
        minClearance: Math.max(5, w.clearance || 6),
        note: `迁移自历史结构 (${w.kind})`,
      });
    }
    project.roadStructures.push({
      id: w.id,
      roadId: w.roadId,
      kind,
      startT: clamp(w.startT, 0, 1),
      endT: clamp(w.endT, 0, 1),
      causes,
      decision: w.mergedParts?.length ? 'user-merged' : w.source === 'manual' ? 'user-edited' : 'auto',
      computedRelativeHeight: kind === 'overpass' ? Math.max(6, w.clearance || 6) : -Math.max(6, w.clearance || 7),
      transitionStartT: w.startT,
      transitionEndT: w.endT,
      entrySlopePct: 0,
      exitSlopePct: 0,
      requiredClearance: Math.max(5, w.clearance || 6),
      locked: Boolean(w.locked),
    });
    migratedCount++;
  }

  for (const road of project.roads) {
    for (const r of road.structureRanges ?? []) {
      if (r.structure === 'ground') continue;
      const kind: 'overpass' | 'underpass' = r.structure === 'tunnel' || r.structure === 'sunken' ? 'underpass' : 'overpass';
      const alreadyCovered = project.roadStructures.some(s =>
        s.roadId === road.id && (s.id === r.id || (Math.abs(s.startT - r.start) < 0.01 && Math.abs(s.endT - r.end) < 0.01 && s.kind === kind)),
      );
      if (alreadyCovered) continue;
      const takenIds = new Set(project.roadStructures.map(s => s.id));
      project.roadStructures.push({
        id: r.id || stableStructId(road.id, `legacy-range:${r.structure}:${r.start}:${r.end}`, takenIds),
        roadId: road.id,
        kind,
        startT: clamp(r.start, 0, 1),
        endT: clamp(r.end, 0, 1),
        causes: [{
          id: `range:${r.id}`,
          source: road.presetId === 'expressway' || road.presetId === 'highway' ? 'expressway' : 'section-spec',
          sourceId: r.id,
          stationT: (r.start + r.end) / 2,
          desiredKind: kind,
          minClearance: Math.max(5.5, Math.abs(r.relativeHeight || 7)),
          note: `迁移自历史路段结构 (${r.structure})`,
        }],
        decision: 'user-edited',
        computedRelativeHeight: kind === 'overpass' ? Math.max(6, Math.abs(r.relativeHeight || 8)) : -Math.max(6, Math.abs(r.relativeHeight || 7)),
        transitionStartT: r.start,
        transitionEndT: r.end,
        entrySlopePct: 0,
        exitSlopePct: 0,
        requiredClearance: Math.max(5.5, Math.abs(r.relativeHeight || 7)),
      });
      migratedCount++;
    }
  }

  recalculateRoadElevations(project);
  return migratedCount;
}

export interface RoadElevationDiagnostic {
  endpointStartRelY: number;
  endpointEndRelY: number;
  endpointStartAbsY: number;
  endpointEndAbsY: number;
  minRelY: number;
  maxRelY: number;
  minAbsY: number;
  maxAbsY: number;
  minTerrainY: number;
  maxTerrainY: number;
  baselineStructure: 'ground' | 'elevated' | 'tunnel';
  referenceHeight: number;
  nonZeroControlIndices: number[];
  nonZeroAnchors: NonNullable<RoadPath['elevationModel']>['anchors'];
  nonZeroElevationKeys: RoadPath['elevationKeys'];
  fullSpanUnits: RoadStructureUnit[];
  edgeReachingLocalUnits: RoadStructureUnit[];
  hasResidualEndpointHeight: boolean;
  reasons: string[];
}

/** Inspects all elevation sources on a road and identifies why endpoints or sections fail to return to terrain 0m. */
export function inspectRoadElevationDiagnostics(project: CityProject, road: RoadPath): RoadElevationDiagnostic {
  let minRelY = Infinity;
  let maxRelY = -Infinity;
  let minAbsY = Infinity;
  let maxAbsY = -Infinity;
  let minTerrainY = Infinity;
  let maxTerrainY = -Infinity;
  const sampleAt = (t: number) => {
    const p = pointOnRoadAt(road, t);
    const ty = terrainHeightAt(project, p);
    const absY = p.y + heightAt(project, road, t);
    return { relY: absY - ty, absY, ty };
  };
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const s = sampleAt(i / steps);
    if (s.relY < minRelY) minRelY = s.relY;
    if (s.relY > maxRelY) maxRelY = s.relY;
    if (s.absY < minAbsY) minAbsY = s.absY;
    if (s.absY > maxAbsY) maxAbsY = s.absY;
    if (s.ty < minTerrainY) minTerrainY = s.ty;
    if (s.ty > maxTerrainY) maxTerrainY = s.ty;
  }
  const s0 = sampleAt(0);
  const s1 = sampleAt(1);
  const endpointStartRelY = s0.relY;
  const endpointEndRelY = s1.relY;
  const endpointStartAbsY = s0.absY;
  const endpointEndAbsY = s1.absY;
  const baselineStructure = road.elevationModel?.structure ?? 'ground';
  const referenceHeight = road.elevationModel?.referenceHeight ?? 0;
  const nonZeroControlIndices = road.controls
    .map((c, idx) => (Math.abs(c.y) > 0.05 ? idx : -1))
    .filter(idx => idx >= 0);
  const nonZeroAnchors = (road.elevationModel?.anchors ?? []).filter(a => Math.abs(a.height) > 0.05);
  const nonZeroElevationKeys = road.elevationKeys.filter(k => Math.abs(k.y) > 0.05);
  const units = (project.roadStructures ?? []).filter(s => s.roadId === road.id);
  const fullSpanUnits = units.filter(isFullSpanBaseUnit);
  const edgeReachingLocalUnits = units.filter(
    u => !isFullSpanBaseUnit(u)
      && Math.abs(u.computedRelativeHeight) > 0.2
      && (u.startT <= 0.005 || u.endT >= 0.995 || u.transitionStartT <= 0.001 || u.transitionEndT >= 0.999),
  );

  const reasons: string[] = [];
  if (baselineStructure !== 'ground' || Math.abs(referenceHeight) > 0.05) {
    reasons.push(`整路基准为「${baselineStructure === 'elevated' ? '高架' : baselineStructure === 'tunnel' ? '隧道' : '地面'}」(${referenceHeight >= 0 ? '+' : ''}${referenceHeight.toFixed(1)}m)`);
  }
  if (fullSpanUnits.some(u => Math.abs(u.computedRelativeHeight) > 0.05)) {
    const u = fullSpanUnits.find(x => Math.abs(x.computedRelativeHeight) > 0.05)!;
    reasons.push(`全线结构基段仍保持 ${u.computedRelativeHeight >= 0 ? '+' : ''}${u.computedRelativeHeight.toFixed(1)}m`);
  }
  if (nonZeroAnchors.length) {
    const sample = nonZeroAnchors[0]!;
    reasons.push(`存在 ${nonZeroAnchors.length} 个高程锚点（如 ${(sample.t * 100).toFixed(1)}%: ${sample.height >= 0 ? '+' : ''}${sample.height.toFixed(1)}m）`);
  }
  if (nonZeroControlIndices.length && (!road.elevationModel || nonZeroControlIndices.length > 0)) {
    const idx = nonZeroControlIndices[0]!;
    reasons.push(`${nonZeroControlIndices.length} 个控制点带有残留 Y 值（如 #${idx + 1}: ${road.controls[idx]!.y.toFixed(1)}m）`);
  }
  if (nonZeroElevationKeys.length) {
    reasons.push(`存在 ${nonZeroElevationKeys.length} 个旧版高程关键点`);
  }
  for (const u of edgeReachingLocalUnits) {
    const touchesStart = u.startT <= 0.005 || u.transitionStartT <= 0.001;
    const touchesEnd = u.endT >= 0.995 || u.transitionEndT >= 0.999;
    const side = touchesStart && touchesEnd ? '首尾两端' : touchesStart ? '起点侧' : '终点侧';
    reasons.push(`结构区间「${formatStructureTitle(u)}」(${(u.startT * 100).toFixed(1)}%-${(u.endT * 100).toFixed(1)}%) 过渡延展至${side}`);
  }
  for (const u of units.filter(x => !isFullSpanBaseUnit(x))) {
    const bd = structureBaseBreakdown(project, road, u);
    if (bd.hasBaseStacking) {
      reasons.push(`「${formatStructureTitle(u)}」叠加了底层基准 ${bd.underlyingBaseY >= 0 ? '+' : ''}${bd.underlyingBaseY.toFixed(1)}m（控制点Y/锚点/地形），导致绝对高程 ${bd.absoluteY.toFixed(1)}m、起落坡回到 ${bd.baselineEntryRelY.toFixed(1)}m`);
    }
  }

  if (Math.abs(maxTerrainY) > 0.1 || Math.abs(minTerrainY) > 0.1) {
    reasons.push(`地图地形基准标高为 ${minTerrainY.toFixed(1)}~${maxTerrainY.toFixed(1)}m（绝对标高 = 地形 + 道路高程）`);
  }

  return {
    endpointStartRelY,
    endpointEndRelY,
    endpointStartAbsY,
    endpointEndAbsY,
    minRelY,
    maxRelY,
    minAbsY,
    maxAbsY,
    minTerrainY,
    maxTerrainY,
    baselineStructure,
    referenceHeight,
    nonZeroControlIndices,
    nonZeroAnchors,
    nonZeroElevationKeys,
    fullSpanUnits,
    edgeReachingLocalUnits,
    hasResidualEndpointHeight: Math.abs(endpointStartRelY) > 0.1 || Math.abs(endpointEndRelY) > 0.1,
    reasons,
  };
}

/** Keeps project.roadStructures baseUnit & controls aligned when road.elevationModel baseline changes in UI. */
export function syncRoadBaselineFromElevationModel(
  project: CityProject,
  roadId: string,
  options: { resetUnlockedAnchorsWhenGround?: boolean } = {},
): void {
  const road = project.roads.find(r => r.id === roadId);
  if (!road) return;
  const structure = road.elevationModel?.structure ?? 'ground';
  const refHeight = structure === 'ground' ? 0 : (road.elevationModel?.referenceHeight ?? 0);

  if (road.elevationModel) {
    for (const c of road.controls) c.y = 0;
    road.elevationKeys = [];
    if (options.resetUnlockedAnchorsWhenGround && structure === 'ground' && Math.abs(refHeight) < 0.05) {
      road.elevationModel.anchors = road.elevationModel.anchors.filter(a => Boolean(a.locked) && Math.abs(a.height) > 0.05);
    }
  }

  project.roadStructures ??= [];
  const fullUnits = project.roadStructures.filter(u => u.roadId === roadId && isFullSpanBaseUnit(u));
  if (structure === 'ground' && Math.abs(refHeight) < 0.05) {
    project.roadStructures = project.roadStructures.filter(u => !(u.roadId === roadId && isFullSpanBaseUnit(u) && !u.locked));
    for (const r of road.structureRanges ?? []) {
      if (r.start <= 0.005 && r.end >= 0.995) {
        r.structure = 'ground';
        r.relativeHeight = 0;
      }
    }
  } else {
    for (const u of fullUnits) {
      if (u.locked) continue;
      u.kind = structure === 'tunnel' ? 'underpass' : 'overpass';
      u.manualRelativeHeight = refHeight;
    }
  }
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
}

/** Resets whole-road baseline elevation, residual control point Y, and anchors back to terrain 0m. */
export function resetRoadBaselineToGround(
  project: CityProject,
  roadId: string,
  options: { clearLocalStructures?: boolean; clearAllAnchors?: boolean } = {},
): void {
  const road = project.roads.find(r => r.id === roadId);
  if (!road || road.locked) throw new Error('道路不存在或已锁定。');

  for (const c of road.controls) c.y = 0;
  road.elevationKeys = [];
  const prevAnchors = road.elevationModel?.anchors ?? [];
  road.elevationModel = {
    schemaVersion: 1,
    structure: 'ground',
    referenceHeight: 0,
    anchors: options.clearAllAnchors ?? true ? [] : prevAnchors.filter(a => Boolean(a.locked)),
  };
  for (const spec of road.sectionSpecs ?? []) {
    spec.structure = 'ground';
    spec.relativeHeight = 0;
  }

  project.roadStructures ??= [];
  if (options.clearLocalStructures) {
    project.roadStructureExclusions ??= [];
    project.engineeringExclusions ??= [];
    for (const u of project.roadStructures) {
      if (u.roadId !== roadId || u.locked) continue;
      for (const cause of u.causes) {
        if (
          cause.source === 'road-crossing'
          || cause.source === 'railway-crossing'
          || cause.source === 'river-crossing'
          || cause.source === 'section-spec'
          || cause.source === 'expressway'
          || cause.source === 'legacy-migrated'
        ) {
          project.roadStructureExclusions.push({
            id: planId('struct-excl'),
            roadId,
            causeKey: cause.id,
            startT: u.startT,
            endT: u.endT,
          });
        }
        if (cause.source === 'road-crossing' && cause.sourceId) {
          const c = project.crossings.find(x => x.id === cause.sourceId);
          if (c) c.elevationResolved = true;
          project.engineeringExclusions.push({
            id: planId('engineering-exclusion'),
            roadId,
            start: u.startT,
            end: u.endT,
            obstacleIds: cause.obstacleId ? [cause.obstacleId] : [],
            crossingIds: [cause.sourceId],
          });
        } else if ((cause.source === 'river-crossing' || cause.source === 'railway-crossing') && cause.obstacleId) {
          project.engineeringExclusions.push({
            id: planId('engineering-exclusion'),
            roadId,
            start: u.startT,
            end: u.endT,
            obstacleIds: [cause.obstacleId],
            crossingIds: [],
          });
        }
      }
    }
    for (const c of project.crossings) {
      if (c.roadA === roadId || c.roadB === roadId) {
        c.elevationResolved = true;
      }
    }
    project.roadStructures = project.roadStructures.filter(u => u.roadId !== roadId || Boolean(u.locked));
    project.engineering = project.engineering.filter(w => w.roadId !== roadId || Boolean(w.locked));
    road.structureRanges = [{ id: `structure:${road.id}`, start: 0, end: 1, structure: 'ground', relativeHeight: 0 }];
  } else {
    project.roadStructures = project.roadStructures.filter(u => !(u.roadId === roadId && isFullSpanBaseUnit(u) && !u.locked));
    syncRoadStructures(project, new Set([roadId]));
  }
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
}

/**
 * Remaps unlocked ratio-based elevation anchors/keys, section/structure ranges, and non-dynamic local units
 * from `oldRoad` onto `road` after extending `start` or `end`, preventing boundary anchors or ranges from
 * stretching onto the newly drawn extension.
 */
export function reconcileRoadElevationAndSectionsAfterExtend(
  project: CityProject,
  road: RoadPath,
  oldRoad: RoadPath,
  end: 'start' | 'end',
): void {
  const remapT = (oldT: number) => clamp(nearestT(road, pointOnRoadAt(oldRoad, clamp(oldT, 0, 1))).t, 0, 1);
  const newLength = Math.max(10, planarRoadSample(road).length);
  const oldStartInNew = remapT(0);
  const oldEndInNew = remapT(1);

  if (road.elevationModel) {
    for (const c of road.controls) c.y = 0;
    const refH = road.elevationModel.referenceHeight;
    const extraBoundaryAnchors: NonNullable<RoadPath['elevationModel']>['anchors'] = [];
    const remapped = road.elevationModel.anchors.map(a => {
      if (a.locked) return a;
      const newT = remapT(a.t);
      if (end === 'start' && a.t <= 1e-4 && oldStartInNew > 0.02 && Math.abs(a.height - refH) > 0.1) {
        const rampT = Math.min(oldStartInNew * 0.85, 220 / newLength);
        extraBoundaryAnchors.push({ id: planId('anchor'), t: Number(Math.max(0, oldStartInNew - rampT).toFixed(5)), height: refH });
      }
      if (end === 'end' && a.t >= 1 - 1e-4 && oldEndInNew < 0.98 && Math.abs(a.height - refH) > 0.1) {
        const rampT = Math.min((1 - oldEndInNew) * 0.85, 220 / newLength);
        extraBoundaryAnchors.push({ id: planId('anchor'), t: Number(Math.min(1, oldEndInNew + rampT).toFixed(5)), height: refH });
      }
      return { ...a, t: newT };
    });
    road.elevationModel.anchors = [...remapped, ...extraBoundaryAnchors]
      .sort((a, b) => a.t - b.t)
      .filter((a, i, list) => !i || Math.abs(a.t - list[i - 1]!.t) > 1e-5 || Boolean(a.locked));
  }

  for (const key of road.elevationKeys) {
    if (!key.locked) key.t = remapT(key.t);
  }
  for (const range of [...road.nameRanges, ...road.speedRanges]) {
    if (range.locked) continue;
    const a = remapT(range.start);
    const b = remapT(range.end);
    range.start = Math.min(a, b);
    range.end = Math.max(a, b);
  }
  if (road.sectionCuts?.length) {
    road.sectionCuts = road.sectionCuts.map(remapT).filter(t => t > 1e-4 && t < 1 - 1e-4);
  }
  if (road.structureRanges?.length) {
    const baseStruct = road.elevationModel?.structure === 'tunnel' ? 'tunnel' : road.elevationModel?.structure === 'elevated' ? 'elevated' : 'ground';
    const baseHeight = road.elevationModel?.referenceHeight ?? 0;
    const updatedRanges = road.structureRanges
      .map(r => {
        if (r.locked) return r;
        const a = r.start <= 1e-4 && oldStartInNew > 0.01 && r.structure === baseStruct && Math.abs(r.relativeHeight - baseHeight) < 0.05 ? 0 : remapT(r.start);
        const b = r.end >= 1 - 1e-4 && oldEndInNew < 0.99 && r.structure === baseStruct && Math.abs(r.relativeHeight - baseHeight) < 0.05 ? 1 : remapT(r.end);
        return { ...r, start: Math.min(a, b), end: Math.max(a, b) };
      })
      .filter(r => r.end - r.start > 1e-5);
    if (end === 'start' && oldStartInNew > 0.01 && updatedRanges.every(r => r.start > 0.005)) {
      updatedRanges.unshift({ id: planId('structure'), start: 0, end: oldStartInNew, structure: baseStruct, relativeHeight: baseHeight });
    }
    if (end === 'end' && oldEndInNew < 0.99 && updatedRanges.every(r => r.end < 0.995)) {
      updatedRanges.push({ id: planId('structure'), start: oldEndInNew, end: 1, structure: baseStruct, relativeHeight: baseHeight });
    }
    road.structureRanges = updatedRanges.sort((a, b) => a.start - b.start);
  }
  if (road.sectionSpecs?.length) {
    for (let i = 0; i < road.sectionSpecs.length; i++) {
      const spec = road.sectionSpecs[i]!;
      if (spec.locked) continue;
      const specElevated = spec.structure && spec.structure !== 'ground' && Math.abs(spec.relativeHeight ?? 0) > 0.1;
      if (end === 'start' && i === 0 && spec.start <= 1e-4 && !specElevated) {
        spec.start = 0;
        spec.end = remapT(spec.end);
      } else if (end === 'end' && i === road.sectionSpecs.length - 1 && spec.end >= 1 - 1e-4 && !specElevated) {
        spec.start = remapT(spec.start);
        spec.end = 1;
      } else {
        const a = remapT(spec.start);
        const b = remapT(spec.end);
        spec.start = Math.min(a, b);
        spec.end = Math.max(a, b);
      }
    }
  }
  for (const unit of project.roadStructures ?? []) {
    if (unit.roadId !== road.id || unit.locked || isFullSpanBaseUnit(unit)) continue;
    // Dynamic crossing/water units are refreshed by syncRoadStructures; manual/section units must remap geometrically.
    if (unit.causes.every(c => c.source === 'elevation-manual' || c.source === 'section-spec' || c.source === 'legacy-migrated')) {
      const a = remapT(unit.startT);
      const b = remapT(unit.endT);
      unit.startT = Math.min(a, b);
      unit.endT = Math.max(a, b);
      for (const c of unit.causes) if (c.stationT !== undefined) c.stationT = remapT(c.stationT);
    }
  }
}

export type RoadElevationZone = 'baseline' | 'entry-ramp' | 'core' | 'exit-ramp';

export interface RoadElevationSampleInfo {
  t: number;
  distanceM: number;
  roadLengthM: number;
  point: Point;
  terrainY: number;
  absoluteY: number;
  relativeY: number;
  gradePct: number;
  zone: RoadElevationZone;
  zoneLabel: string;
  unit?: RoadStructureUnit;
}

export interface StructureRampMarker {
  kind: 'transitionStart' | 'coreStart' | 'coreEnd' | 'transitionEnd';
  label: string;
  t: number;
  distanceM: number;
  point: Point;
  relativeY: number;
  absoluteY: number;
}

/** Samples exact height, instantaneous longitudinal grade, and transition ramp status at station `t` on `road`. */
export function roadElevationAtT(project: CityProject, road: RoadPath, t: number): RoadElevationSampleInfo {
  const ct = clamp(t, 0, 1);
  const roadLengthM = Math.max(10, planarRoadSample(road).length);
  const point = pointOnRoadAt(road, ct);
  const terrainY = terrainHeightAt(project, point);
  const absoluteY = point.y + heightAt(project, road, ct);
  const relativeY = absoluteY - terrainY;

  const dt = Math.min(0.005, 1.5 / roadLengthM);
  const t0 = Math.max(0, ct - dt);
  const t1 = Math.min(1, ct + dt);
  const spanM = Math.max(0.5, (t1 - t0) * roadLengthM);
  const y0 = pointOnRoadAt(road, t0).y + heightAt(project, road, t0);
  const y1 = pointOnRoadAt(road, t1).y + heightAt(project, road, t1);
  const gradePct = Number((((y1 - y0) / spanM) * 100).toFixed(1));

  const localUnits = (project.roadStructures ?? []).filter(u => u.roadId === road.id && !isFullSpanBaseUnit(u));
  let matchedUnit: RoadStructureUnit | undefined;
  let zone: RoadElevationZone = 'baseline';
  let zoneLabel = Math.abs(relativeY) > 0.25 ? (relativeY > 0 ? '高架段' : '隧道/下沉段') : '地面段';

  for (const u of localUnits) {
    const hasEntry = u.startT - u.transitionStartT > 1e-4;
    const hasExit = u.transitionEndT - u.endT > 1e-4;
    if (ct >= u.startT - 1e-4 && ct <= u.endT + 1e-4) {
      matchedUnit = u;
      zone = 'core';
      zoneLabel = u.kind === 'overpass' ? '上跨满高段' : '下穿满深段';
      break;
    }
    if (hasEntry && ct >= u.transitionStartT - 1e-4 && ct < u.startT - 1e-4) {
      matchedUnit = u;
      zone = 'entry-ramp';
      zoneLabel = u.kind === 'overpass' ? '上跨入口缓和中段' : '下穿入口缓和中段';
      break;
    }
    if (hasExit && ct > u.endT + 1e-4 && ct <= u.transitionEndT + 1e-4) {
      matchedUnit = u;
      zone = 'exit-ramp';
      zoneLabel = u.kind === 'overpass' ? '上跨出口缓和中段' : '下穿出口缓和中段';
      break;
    }
  }

  return {
    t: ct,
    distanceM: ct * roadLengthM,
    roadLengthM,
    point,
    terrainY,
    absoluteY,
    relativeY,
    gradePct,
    zone,
    zoneLabel,
    unit: matchedUnit,
  };
}

/** Returns the 4 longitudinal transition milestones (起坡起点、达高起点、降坡起点、落平终点) for a bridge/tunnel structure unit. */
export function structureRampMarkers(project: CityProject, road: RoadPath, u: RoadStructureUnit): StructureRampMarker[] {
  const L = Math.max(10, planarRoadSample(road).length);
  const make = (kind: StructureRampMarker['kind'], label: string, t: number): StructureRampMarker => {
    const ct = clamp(t, 0, 1);
    const point = pointOnRoadAt(road, ct);
    const terrainY = terrainHeightAt(project, point);
    const absoluteY = point.y + heightAt(project, road, ct);
    return {
      kind,
      label,
      t: ct,
      distanceM: ct * L,
      point,
      relativeY: absoluteY - terrainY,
      absoluteY,
    };
  };
  return [
    make('transitionStart', u.kind === 'overpass' ? '起坡点' : '入坡点', u.transitionStartT),
    make('coreStart', u.kind === 'overpass' ? '达高起点' : '达深起点', u.startT),
    make('coreEnd', u.kind === 'overpass' ? '降坡起点' : '回升起点', u.endT),
    make('transitionEnd', u.kind === 'overpass' ? '落平终点' : '出坡终点', u.transitionEndT),
  ];
}

export type RoadStructureHandleKind = 'transitionStart' | 'coreStart' | 'coreEnd' | 'transitionEnd';

/** Inspects whether a local structure sits on top of a drifted underlying road baseline (controls.y or anchors). */
export function structureBaseBreakdown(project: CityProject, road: RoadPath, u: RoadStructureUnit) {
  const midT = clamp((u.startT + u.endT) / 2, 0, 1);
  const ptMid = pointOnRoadAt(road, midT);
  const terrainY = terrainHeightAt(project, ptMid);
  const absoluteY = ptMid.y + heightAt(project, road, midT);
  const underlyingBaseY = road.elevationModel
    ? relativeRoadHeight(road, midT)
    : (ptMid.y - terrainY);
  const netStructureHeight = u.computedRelativeHeight;
  const ptEntry = pointOnRoadAt(road, clamp(u.transitionStartT, 0, 1));
  const baselineEntryRelY = ptEntry.y + heightAt(project, road, u.transitionStartT) - terrainHeightAt(project, ptEntry);
  const ptExit = pointOnRoadAt(road, clamp(u.transitionEndT, 0, 1));
  const baselineExitRelY = ptExit.y + heightAt(project, road, u.transitionEndT) - terrainHeightAt(project, ptExit);
  const hasBaseStacking = Math.abs(underlyingBaseY) > 0.25
    || (u.startT - u.transitionStartT > 1e-4 && Math.abs(baselineEntryRelY) > 0.25)
    || (u.transitionEndT - u.endT > 1e-4 && Math.abs(baselineExitRelY) > 0.25);
  return {
    terrainY,
    absoluteY,
    underlyingBaseY,
    netStructureHeight,
    baselineEntryRelY,
    baselineExitRelY,
    hasBaseStacking,
  };
}

/**
 * Interactive drag adjustment for a single bridge/tunnel longitudinal handle:
 * `transitionStart` (起坡点), `coreStart` (达高起点), `coreEnd` (降坡起点), or `transitionEnd` (落平终点).
 */
export function adjustRoadStructureHandle(
  project: CityProject,
  roadId: string,
  unitId: string,
  handleKind: RoadStructureHandleKind,
  targetT: number,
  commit = true,
): RoadStructureUnit {
  project.roadStructures ??= [];
  const road = project.roads.find(r => r.id === roadId);
  const target = project.roadStructures.find(u => u.id === unitId && u.roadId === roadId);
  if (!road || !target) throw new Error('道路或道路结构不存在。');
  if (road.locked || target.locked) throw new Error('道路或结构已锁定，请先解锁后再拖动。');
  if (isFullSpanBaseUnit(target)) throw new Error('全线基准结构不支持局部拖拽，请先添加局部结构或切换整路结构。');

  const L = Math.max(20, planarRoadSample(road).length);
  const minGapT = clamp(8 / L, 0.004, 0.025);
  const localUnits = project.roadStructures
    .filter(u => u.roadId === roadId && !isFullSpanBaseUnit(u))
    .sort((a, b) => a.startT - b.startT || a.endT - b.endT);
  const idx = localUnits.findIndex(u => u.id === unitId);
  const prev = idx > 0 ? localUnits[idx - 1] : undefined;
  const next = idx >= 0 && idx + 1 < localUnits.length ? localUnits[idx + 1] : undefined;

  const minBound = prev ? Math.max(0, prev.endT + minGapT) : 0;
  const maxBound = next ? Math.min(1, next.startT - minGapT) : 1;
  const clampedTarget = clamp(targetT, minBound, maxBound);

  if (handleKind === 'transitionStart') {
    const hi = Math.max(minBound, target.startT - minGapT);
    target.manualTransitionStartT = Number(clamp(clampedTarget, minBound, hi).toFixed(5));
  } else if (handleKind === 'coreStart') {
    const lo = target.manualTransitionStartT !== undefined
      ? Math.max(minBound, target.manualTransitionStartT + minGapT)
      : minBound + minGapT;
    const hi = Math.max(lo, target.endT - minGapT);
    target.startT = Number(clamp(clampedTarget, lo, hi).toFixed(5));
  } else if (handleKind === 'coreEnd') {
    const lo = Math.min(maxBound - minGapT, target.startT + minGapT);
    const hi = target.manualTransitionEndT !== undefined
      ? Math.min(maxBound, target.manualTransitionEndT - minGapT)
      : maxBound - minGapT;
    target.endT = Number(clamp(clampedTarget, lo, Math.max(lo, hi)).toFixed(5));
  } else {
    const lo = Math.min(maxBound, target.endT + minGapT);
    target.manualTransitionEndT = Number(clamp(clampedTarget, lo, maxBound).toFixed(5));
  }

  target.decision = 'user-edited';
  recalculateRoadElevations(project, new Set([roadId]));
  if (commit) syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return target;
}

/** Inserts or updates a baseline elevation intervention anchor at station `t` on `roadId`. */
export function insertElevationInterventionAnchor(
  project: CityProject,
  roadId: string,
  t: number,
  height: number,
): string {
  const road = project.roads.find(r => r.id === roadId);
  if (!road || road.locked) throw new Error('道路不存在或已锁定。');
  if (!road.elevationModel) {
    for (const c of road.controls) c.y = 0;
    road.elevationKeys = [];
    road.elevationModel = { schemaVersion: 1, structure: 'ground', referenceHeight: 0, anchors: [] };
  }
  const ct = Number(clamp(t, 0, 1).toFixed(5));
  const h = Number(clamp(height, -60, 80).toFixed(2));
  const existing = road.elevationModel.anchors.find(a => Math.abs(a.t - ct) < 0.008 && !a.locked);
  if (existing) {
    existing.t = ct;
    existing.height = h;
    recalculateRoadElevations(project, new Set([roadId]));
    syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
    return existing.id;
  }
  const id = planId('anchor');
  road.elevationModel.anchors.push({ id, t: ct, height: h });
  road.elevationModel.anchors.sort((a, b) => a.t - b.t);
  recalculateRoadElevations(project, new Set([roadId]));
  syncLegacyViewsFromUnifiedStructures(project, new Set([roadId]));
  return id;
}
