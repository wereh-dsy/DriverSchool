import { heightAt, planarRoadSample, pointOnRoadAt } from './geometry';
import { planId } from './PlanningGeometry';
import { roadDisplayName } from './RoadDirections';
import { terrainHeightAt } from './RoadElevation';
import type {
  CityProject, RoadCrossing, RoadPath, RoadStructureCause, RoadStructureUnit,
  UnifiedStructureKind, WaterCrossing,
} from './types';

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

  // If the crossing was resolved by existing road elevation (e.g. ground road above subterranean tunnel),
  // never force the ground upper road into an overpass!
  if (crossing.elevationResolved && desiredKind === 'overpass' && road.elevationModel?.structure !== 'elevated') {
    const terrainY = terrainHeightAt(project, crossing.point);
    const roadY = pointOnRoadAt(road, t).y;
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
    minClearance: Math.max(4.5, crossing.clearance || 6),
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
  const targetRoadIds = affectedRoadIds ?? new Set(project.roads.map(r => r.id));

  const untouched = project.roadStructures.filter(u => !targetRoadIds.has(u.roadId));
  const updated: RoadStructureUnit[] = [];

  for (const roadId of targetRoadIds) {
    const road = project.roads.find(r => r.id === roadId);
    if (!road) continue;
    const sample = planarRoadSample(road);
    const roadLen = Math.max(10, sample.length);
    const existingUnits = project.roadStructures
      .filter(u => u.roadId === roadId)
      .map(u => structuredClone(u));

    // Collect current dynamic causes from crossings + waterCrossings
    const crossingCauses: Array<{ causeKey: string; t: number; cause: RoadStructureCause; defaultSpan: [number, number] }> = [];
    for (const c of project.crossings) {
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
    for (const wc of project.waterCrossings) {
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

    const activeCrossingKeys = new Set(crossingCauses.map(c => c.causeKey));
    const currentByUnit: RoadStructureUnit[] = [];
    const takenIds = new Set(existingUnits.map(u => u.id));

    // Step 1: Retain user-edited / user-merged / user-independent units cleanly, refreshing still-valid dynamic causes
    for (const unit of existingUnits) {
      const staticCauses = unit.causes.filter(c => c.source !== 'road-crossing' && c.source !== 'railway-crossing' && c.source !== 'river-crossing');
      const liveCrossings = unit.causes
        .filter(c => c.source === 'road-crossing' || c.source === 'railway-crossing' || c.source === 'river-crossing')
        .filter(c => activeCrossingKeys.has(c.id))
        .map(c => crossingCauses.find(cc => cc.causeKey === c.id)!.cause);
      const nextCauses = [...staticCauses, ...liveCrossings];
      if (!nextCauses.length && unit.decision === 'auto') continue;
      unit.causes = nextCauses.length ? nextCauses : unit.causes;
      unit.requiredClearance = Math.max(5.5, ...unit.causes.map(c => c.minClearance || 6));
      currentByUnit.push(unit);
    }

    const coveredDynamicKeys = new Set(currentByUnit.flatMap(u => u.causes.map(c => c.id)));

    // Step 2: Ensure explicit road/expressway ranges exist as authored units (absorbing enclosed matching causes if unowned)
    for (const { startT, endT, cause } of explicitRoadRangeCauses(road)) {
      if (coveredDynamicKeys.has(cause.id)) continue;
      if (isExcludedCause(project, road.id, cause.id, (startT + endT) / 2)) continue;
      // Check if an existing unit already owns this range cause ID or same explicit expressway span
      const owner = currentByUnit.find(u => u.causes.some(c => c.id === cause.id));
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
    //  - If enclosed by an active authored continuous unit of matching kind (Scene B: expressway tunnel enclosing river+rail), attach cause to that unit!
    //  - Otherwise create an independent 'auto' unit (NEVER auto-merging with another crossing unit!).
    for (const item of crossingCauses) {
      if (coveredDynamicKeys.has(item.causeKey)) continue;
      const enclosingAuthored = currentByUnit.find(u =>
        (u.decision === 'user-edited' || u.decision === 'user-merged' || u.causes.some(c => c.source === 'expressway' || c.source === 'section-spec'))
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
  const structures = project.roadStructures ?? [];
  const targets = roadIds ? project.roads.filter(r => roadIds.has(r.id)) : project.roads;

  for (const road of targets) {
    const units = structures
      .filter(s => s.roadId === road.id)
      .sort((a, b) => ((a.startT + a.endT) / 2) - ((b.startT + b.endT) / 2));
    if (!units.length) continue;

    const sample = planarRoadSample(road);
    const L = Math.max(10, sample.length);
    const { preferredPct } = roadSlopeLimits(road);
    const preferredSlope = preferredPct / 100;

    // 1. Compute target height/depth per unit from its causes and obstacle clearance
    for (const s of units) {
      const midT = clamp((s.startT + s.endT) / 2, 0, 1);
      const localTerrain = terrainHeightAt(project, pointOnRoadAt(road, midT));
      let neededClearance = Math.max(5.5, s.requiredClearance || 6, ...s.causes.map(c => c.minClearance || 6));

      // Account for crossed obstacle elevation when crossing a road
      let obstacleRelativeY = 0;
      for (const cause of s.causes) {
        if (cause.source === 'road-crossing' && cause.obstacleId) {
          const other = project.roads.find(r => r.id === cause.obstacleId);
          const crossing = project.crossings.find(c => c.id === cause.sourceId);
          if (other && crossing) {
            const otherT = crossing.roadA === other.id ? crossing.tA : crossing.tB;
            const otherY = pointOnRoadAt(other, otherT).y + (other.elevationModel ? terrainHeightAt(project, pointOnRoadAt(other, otherT)) - pointOnRoadAt(other, otherT).y : 0);
            obstacleRelativeY = s.kind === 'overpass'
              ? Math.max(obstacleRelativeY, otherY - localTerrain)
              : Math.min(obstacleRelativeY, otherY - localTerrain);
          }
        }
        if (cause.source === 'railway-crossing') neededClearance = Math.max(neededClearance, 7.0);
        if (cause.source === 'river-crossing' && s.kind === 'underpass') neededClearance = Math.max(neededClearance, 7.5);
      }

      if (s.kind === 'overpass') {
        s.computedRelativeHeight = Number(Math.max(neededClearance, obstacleRelativeY + neededClearance).toFixed(2));
      } else {
        s.computedRelativeHeight = Number((-Math.max(neededClearance, Math.abs(obstacleRelativeY) + neededClearance)).toFixed(2));
      }
      s.computedAbsoluteY = Number((localTerrain + s.computedRelativeHeight).toFixed(2));
      s.actualClearance = Number(Math.abs(s.computedRelativeHeight - obstacleRelativeY).toFixed(2));
    }

    // 2. Coordinate continuous longitudinal transitions without eliminating intermediate ground sections or merging units
    for (let i = 0; i < units.length; i++) {
      const s = units[i]!;
      const prev = i > 0 ? units[i - 1]! : undefined;
      const next = i + 1 < units.length ? units[i + 1]! : undefined;
      const desiredLeadT = clamp(Math.max(35, Math.abs(s.computedRelativeHeight) / preferredSlope) / L, 0.015, 0.35);

      // Left transition (towards ground before startT)
      let tStart = Math.max(0, s.startT - desiredLeadT);
      if (prev) {
        const gap = Math.max(0, s.startT - prev.endT);
        if (gap > 1e-5) {
          // Reserve midpoint (or proportional share) so intermediate ground / transition stays coordinated
          const prevDesiredT = clamp(Math.max(35, Math.abs(prev.computedRelativeHeight) / preferredSlope) / L, 0.015, 0.35);
          const ratio = desiredLeadT / Math.max(1e-6, prevDesiredT + desiredLeadT);
          const allowedStart = prev.endT + gap * (1 - ratio);
          tStart = Math.max(tStart, allowedStart);
        } else {
          tStart = s.startT;
        }
      }
      s.transitionStartT = Number(clamp(tStart, 0, s.startT).toFixed(5));

      // Right transition (towards ground after endT)
      let tEnd = Math.min(1, s.endT + desiredLeadT);
      if (next) {
        const gap = Math.max(0, next.startT - s.endT);
        if (gap > 1e-5) {
          const nextDesiredT = clamp(Math.max(35, Math.abs(next.computedRelativeHeight) / preferredSlope) / L, 0.015, 0.35);
          const ratio = desiredLeadT / Math.max(1e-6, desiredLeadT + nextDesiredT);
          const allowedEnd = s.endT + gap * ratio;
          tEnd = Math.min(tEnd, allowedEnd);
        } else {
          tEnd = s.endT;
        }
      }
      s.transitionEndT = Number(clamp(tEnd, s.endT, 1).toFixed(5));

      const entryMeters = (s.startT - s.transitionStartT) * L;
      const exitMeters = (s.transitionEndT - s.endT) * L;
      // Max Hermite cubic slope is 1.5 * |Δh| / Δx
      s.entrySlopePct = entryMeters > 1
        ? Number(((1.5 * Math.abs(s.computedRelativeHeight) / entryMeters) * 100).toFixed(1))
        : (s.startT > 0.005 ? 99.9 : 0);
      s.exitSlopePct = exitMeters > 1
        ? Number(((1.5 * Math.abs(s.computedRelativeHeight) / exitMeters) * 100).toFixed(1))
        : (s.endT < 0.995 ? 99.9 : 0);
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
export function detectStructureConflicts(project: CityProject, roadId?: string): StructureOverlapOrAdjacent[] {
  const structures = project.roadStructures ?? [];
  const roads = roadId ? project.roads.filter(r => r.id === roadId) : project.roads;
  const results: StructureOverlapOrAdjacent[] = [];

  for (const road of roads) {
    const units = structures.filter(s => s.roadId === road.id).sort((a, b) => a.startT - b.startT || a.endT - b.endT);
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
export function auditRoadElevationAndStructures(project: CityProject, roadId?: string): RoadElevationWarning[] {
  const warnings: RoadElevationWarning[] = [];
  const conflicts = detectStructureConflicts(project, roadId);
  const roads = roadId ? project.roads.filter(r => r.id === roadId) : project.roads;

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

      if (s.actualClearance !== undefined && s.actualClearance < s.requiredClearance - 0.3) {
        warnings.push({
          id: `clearance:${s.id}`,
          severity: 'critical-conflict',
          roadId: road.id,
          roadName,
          structureId: s.id,
          structureName: sName,
          stationT: (s.startT + s.endT) / 2,
          causes: causeNotes,
          computedResult: `实际高差 ${s.actualClearance.toFixed(1)} m < 要求净空 ${s.requiredClearance.toFixed(1)} m`,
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
    if (c.relation === 'same' || c.relation === 'agent') continue;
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
  for (const cause of target.causes) {
    if (cause.source === 'road-crossing' || cause.source === 'railway-crossing' || cause.source === 'river-crossing') {
      project.roadStructureExclusions.push({
        id: planId('struct-excl'),
        roadId,
        causeKey: cause.id,
        startT: target.startT,
        endT: target.endT,
      });
    }
  }
  project.roadStructures = project.roadStructures.filter(u => u.id !== unitId);
  // Clean dangling independentFromIds references
  for (const u of project.roadStructures) {
    if (u.independentFromIds?.includes(unitId)) {
      u.independentFromIds = u.independentFromIds.filter(id => id !== unitId);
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
