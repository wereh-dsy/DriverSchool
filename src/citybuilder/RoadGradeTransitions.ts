import { buildExpressway } from './ExpresswayBuilder';
import { relativeRoadHeight } from './RoadElevation';
import { ensurePlanningCollections, offsetControls, planningTransaction, rebuildLocalEngineering, roadGeometrySignature, syncAssociatedRoads } from './RoadEditing';
import { ensureRoadNames } from './RoadNaming';
import { rebuildRoadSections } from './RoadSections';
import { lastSpec, roadSpecAt } from './RoadSpecifications';
import { syncRoadStructures } from './RoadStructures';
import { heightAt, nameAt, nearestT, planarRoadSample, pointOnRoadAt, speedAt, tangentAt } from './geometry';
import { planId } from './PlanningGeometry';
import { isExpresswayMainline, laneCountOf, laneWidthOf, medianTypeOf, medianWidthOf, ROAD_PRESETS, roadWidth } from './presets';
import type {
  CityProject, ExpresswayCorridor, Point, RoadAssociation, RoadGradeTransition, RoadPath,
  RoadPresetId, RoadSectionSpec, RoadStructure,
} from './types';

export interface GradeTransitionPlacement {
  roadId: string;
  t: number;
  nodeIndex?: number;
  upgradedSide: 'after' | 'before';
  targetPresetId?: RoadPresetId;
  note?: string;
  syncDivided?: boolean;
}

export interface GradeTransitionSectionSnapshot {
  presetId: RoadPresetId;
  presetLabel: string;
  lanes: number;
  laneWidth: number;
  medianType: RoadPath['medianType'];
  medianWidth: number;
  bikeWidth: number;
  sidewalkWidth: number;
  shoulderWidth: number;
  width: number;
  speedLimit: number;
  name: string;
  structure: RoadStructure;
  relativeHeight: number;
}

export interface GradeTransitionIntent {
  transitionId: string;
  roadId: string;
  roadName: string;
  t: number;
  distanceMeters: number;
  position: Point;
  heading: number;
  nodeIndex?: number;
  upgradedSide: 'after' | 'before';
  beforePresetId: RoadPresetId;
  afterPresetId: RoadPresetId;
  beforeSection: GradeTransitionSectionSnapshot;
  afterSection: GradeTransitionSectionSnapshot;
  elevation: {
    transitionY: number;
    beforeStructure: RoadStructure;
    afterStructure: RoadStructure;
    beforeRelativeHeight: number;
    afterRelativeHeight: number;
  };
  softTransitionRange: {
    startT: number;
    endT: number;
    lengthMeters: number;
    hardTransitionT: number;
    soft: true;
  };
  hardConstraints: {
    keepRoadId: string;
    maintainCenterlineContinuity: boolean;
    noAutoJunctionAtTransition: boolean;
    transitionStationT: number;
    preservedJunctionIds: string[];
  };
  nearbyJunctions: Array<{
    junctionId: string;
    t?: number;
    distanceMeters: number;
    signalized: boolean;
    type: string;
    note: string;
  }>;
  nearbyCrossings: Array<{
    crossingId: string;
    otherRoadId: string;
    t: number;
    relation: string;
    kind: string;
    decision?: string;
    distanceMeters: number;
  }>;
  corridorContext: {
    corridorId?: string;
    hasDividedCarriageway: boolean;
    dividedRoadIds: string[];
    hasServiceRoads: boolean;
    serviceRoadIds: string[];
  };
  note: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const isExpresswayGrade = (presetId: RoadPresetId) => presetId === 'expressway' || presetId === 'highway';

export function roadSectionStructureAt(road: RoadPath, t: number): { structure: RoadStructure; relativeHeight: number } {
  const spec = lastSpec(road, t);
  if (spec?.structure) return { structure: spec.structure, relativeHeight: spec.relativeHeight ?? 0 };
  const range = road.structureRanges?.find(r => t >= r.start - 1e-7 && t <= r.end + 1e-7);
  if (range) return { structure: range.structure, relativeHeight: range.relativeHeight };
  if (road.elevationModel) {
    return {
      structure: road.elevationModel.structure === 'tunnel' ? 'tunnel' : road.elevationModel.structure === 'elevated' ? 'elevated' : 'ground',
      relativeHeight: relativeRoadHeight(road, t),
    };
  }
  return { structure: 'ground', relativeHeight: 0 };
}

export function sectionSnapshotAt(project: CityProject, road: RoadPath, t: number): GradeTransitionSectionSnapshot {
  const effective = roadSpecAt(road, t);
  const preset = ROAD_PRESETS[effective.presetId] ?? ROAD_PRESETS.local;
  const { structure, relativeHeight } = roadSectionStructureAt(road, t);
  const expMainline = isExpresswayMainline({ presetId: effective.presetId, serviceRoad: road.serviceRoad });
  return {
    presetId: effective.presetId,
    presetLabel: preset.label,
    lanes: laneCountOf(effective),
    laneWidth: laneWidthOf(effective),
    medianType: medianTypeOf(effective),
    medianWidth: medianWidthOf(effective),
    bikeWidth: expMainline ? 0 : (effective.bikeWidth ?? preset.bike),
    sidewalkWidth: expMainline ? 0 : (effective.sidewalkWidth ?? preset.sidewalk),
    shoulderWidth: effective.shoulderWidth ?? preset.shoulder,
    width: roadWidth(effective),
    speedLimit: speedAt(road, t),
    name: nameAt(road, t, project),
    structure,
    relativeHeight,
  };
}

function specFromAttributes(road: RoadPath, start: number, end: number, presetId: RoadPresetId, source?: RoadSectionSpec): RoadSectionSpec {
  const base = source ? { ...road, ...source } : road;
  const targetPreset = ROAD_PRESETS[presetId] ?? ROAD_PRESETS.local;
  const basePreset = ROAD_PRESETS[base.presetId] ?? ROAD_PRESETS.local;
  const expMainline = isExpresswayMainline({ presetId, serviceRoad: road.serviceRoad });
  const sourceWasExpMainline = source ? isExpresswayMainline({ presetId: source.presetId, serviceRoad: road.serviceRoad }) : isExpresswayMainline(road);
  const downgradedFromExpressway = sourceWasExpMainline && !expMainline;
  const ordinaryFallbackRoad = !isExpresswayMainline(road) ? road : undefined;
  const { structure, relativeHeight } = source?.structure
    ? { structure: source.structure, relativeHeight: source.relativeHeight ?? 0 }
    : roadSectionStructureAt(road, (start + end) / 2);
  return {
    id: planId('spec'),
    start,
    end,
    presetId,
    lanes: source?.lanes ?? laneCountOf(base),
    laneWidth: source?.laneWidth ?? laneWidthOf(base),
    medianType: downgradedFromExpressway && base.medianType === 'barrier'
      ? (ordinaryFallbackRoad?.medianType ?? targetPreset.medianType)
      : (source?.medianType ?? medianTypeOf(base)),
    medianWidth: downgradedFromExpressway && source?.medianType === 'barrier'
      ? (ordinaryFallbackRoad?.medianWidth ?? targetPreset.median)
      : (source?.medianWidth ?? medianWidthOf(base)),
    bikeWidth: expMainline ? 0
      : downgradedFromExpressway ? (ordinaryFallbackRoad?.bikeWidth ?? targetPreset.bike)
        : (source?.bikeWidth ?? base.bikeWidth ?? basePreset.bike),
    sidewalkWidth: expMainline ? 0
      : downgradedFromExpressway ? (ordinaryFallbackRoad?.sidewalkWidth ?? targetPreset.sidewalk)
        : (source?.sidewalkWidth ?? base.sidewalkWidth ?? basePreset.sidewalk),
    shoulderWidth: downgradedFromExpressway
      ? (ordinaryFallbackRoad?.shoulderWidth ?? targetPreset.shoulder)
      : (source?.shoulderWidth ?? base.shoulderWidth ?? basePreset.shoulder),
    speedLimit: downgradedFromExpressway && (source?.speedLimit ?? 0) > targetPreset.speed
      ? (ordinaryFallbackRoad?.speedLimit ?? targetPreset.speed)
      : (source?.speedLimit ?? base.speedLimit),
    name: source?.name,
    nameId: source?.nameId,
    structure,
    relativeHeight,
    travelDirection: source?.travelDirection ?? road.travelDirection,
    accessControlled: isExpresswayGrade(presetId) || presetId === 'ramp',
    transitionLength: source?.transitionLength ?? 12,
  };
}

export function estimateTransitionLength(before: RoadPath, after: RoadPath): number {
  const laneDiff = Math.abs(laneCountOf(after) - laneCountOf(before));
  const widthDiff = Math.abs(roadWidth(after) - roadWidth(before));
  const maxLanes = Math.max(laneCountOf(before), laneCountOf(after));
  const maxSpeed = Math.max(before.speedLimit, after.speedLimit);
  return Math.round(clamp(40 + maxLanes * 8 + laneDiff * 15 + widthDiff * 4 + (maxSpeed >= 80 ? 25 : 0), 40, 180));
}

export function findExplicitDividedCounterparts(project: CityProject, roadId: string): Array<{ road: RoadPath; association: RoadAssociation }> {
  const results: Array<{ road: RoadPath; association: RoadAssociation }> = [];
  for (const association of project.roadAssociations ?? []) {
    if (association.kind !== 'divided') continue;
    const otherId = association.sourceRoadId === roadId ? association.targetRoadId : association.targetRoadId === roadId ? association.sourceRoadId : undefined;
    if (!otherId) continue;
    const other = project.roads.find(r => r.id === otherId);
    if (other && !results.some(item => item.road.id === other.id)) results.push({ road: other, association });
  }
  return results;
}

export function reconcileSectionSpecsFromTransitions(road: RoadPath): void {
  const transitions = [...(road.gradeTransitions ?? [])].sort((a, b) => a.t - b.t);
  if (!transitions.length) {
    road.gradeTransitions = undefined;
    road.sectionSpecs = [];
    return;
  }
  road.gradeTransitions = transitions;
  const previousSpecs = [...(road.sectionSpecs ?? [])];
  const intervals: Array<{ start: number; end: number; presetId: RoadPresetId }> = [];
  for (let i = 0; i <= transitions.length; i++) {
    const start = i === 0 ? 0 : transitions[i - 1]!.t;
    const end = i === transitions.length ? 1 : transitions[i]!.t;
    const presetId = i === 0 ? transitions[0]!.beforePresetId : transitions[i - 1]!.afterPresetId;
    if (i > 0 && i < transitions.length) transitions[i]!.beforePresetId = transitions[i - 1]!.afterPresetId;
    if (end - start > 1e-6) intervals.push({ start, end, presetId });
  }
  const usedIds = new Set<string>();
  const directByIndex = previousSpecs.length === intervals.length;
  const nextSpecs: RoadSectionSpec[] = intervals.map((interval, index) => {
    const mid = (interval.start + interval.end) / 2;
    const matched = directByIndex
      ? previousSpecs[index]
      : (previousSpecs.find(s => !usedIds.has(s.id) && mid >= s.start - 1e-6 && mid <= s.end + 1e-6)
        ?? previousSpecs.map(s => ({ s, overlap: Math.min(interval.end, s.end) - Math.max(interval.start, s.start) }))
          .filter(item => item.overlap > 1e-6)
          .sort((a, b) => b.overlap - a.overlap)[0]?.s);
    if (matched) usedIds.add(matched.id);
    const built = specFromAttributes(road, interval.start, interval.end, interval.presetId, matched);
    if (matched && !usedIds.has(matched.id + ':reused')) {
      usedIds.add(matched.id + ':reused');
      built.id = matched.id;
    }
    if (matched?.locked) {
      built.locked = true;
      built.lockedStartPoint = matched.lockedStartPoint;
      built.lockedEndPoint = matched.lockedEndPoint;
    }
    return built;
  });
  road.sectionSpecs = nextSpecs;
  for (const gt of transitions) {
    const before = roadSpecAt(road, Math.max(0, gt.t - 1e-4));
    const after = roadSpecAt(road, Math.min(1, gt.t + 1e-4));
    gt.autoTransitionLength = estimateTransitionLength(before, after);
  }
}

function resolveTransitionSidePresets(
  road: RoadPath,
  t: number,
  upgradedSide: 'after' | 'before',
  requestedTarget?: RoadPresetId,
): { beforePresetId: RoadPresetId; afterPresetId: RoadPresetId } {
  const currentPreset = roadSpecAt(road, t).presetId;
  const ordinaryFallback: RoadPresetId = isExpresswayGrade(road.presetId) ? 'arterial' : road.presetId;
  const isAlreadyExpressway = isExpresswayGrade(currentPreset);

  if (requestedTarget && ROAD_PRESETS[requestedTarget] && requestedTarget !== currentPreset) {
    return upgradedSide === 'before'
      ? { beforePresetId: requestedTarget, afterPresetId: currentPreset }
      : { beforePresetId: currentPreset, afterPresetId: requestedTarget };
  }

  const targetPreset = requestedTarget ?? 'expressway';
  const beforePresetId = isAlreadyExpressway
    ? (upgradedSide === 'before' ? currentPreset : ordinaryFallback)
    : (upgradedSide === 'before' ? targetPreset : currentPreset);
  const afterPresetId = isAlreadyExpressway
    ? (upgradedSide === 'after' ? currentPreset : ordinaryFallback)
    : (upgradedSide === 'after' ? targetPreset : currentPreset);
  return { beforePresetId, afterPresetId };
}

export function previewGradeTransitionSpecs(road: RoadPath, placement: Pick<GradeTransitionPlacement, 't' | 'upgradedSide' | 'targetPresetId'>): RoadSectionSpec[] {
  const clone = structuredClone(road);
  const t = clamp(placement.t, 0.005, 0.995);
  const { beforePresetId, afterPresetId } = resolveTransitionSidePresets(clone, t, placement.upgradedSide, placement.targetPresetId);
  clone.gradeTransitions = [
    ...(clone.gradeTransitions ?? []),
    {
      id: 'preview',
      t,
      anchorPoint: pointOnRoadAt(clone, t),
      beforePresetId,
      afterPresetId,
      upgradedSide: placement.upgradedSide,
    },
  ];
  reconcileSectionSpecsFromTransitions(clone);
  return clone.sectionSpecs ?? [];
}

function addTransitionOnRoad(road: RoadPath, options: GradeTransitionPlacement): RoadGradeTransition {
  const t = options.nodeIndex !== undefined && road.controls[options.nodeIndex]
    ? nearestT(road, road.controls[options.nodeIndex]!).t
    : options.t;
  if (!Number.isFinite(t) || t <= 0.005 || t >= 0.995) {
    throw new Error('首尾端点不能作为分段转换点，请选择道路内部位置或内部节点。');
  }
  if ((road.gradeTransitions ?? []).some(gt => Math.abs(gt.t - t) < 0.005)) {
    throw new Error('该位置附近已存在等级转换点，请直接拖动调整或选择其他位置。');
  }
  const { beforePresetId, afterPresetId } = resolveTransitionSidePresets(road, t, options.upgradedSide, options.targetPresetId);

  const anchorPoint = options.nodeIndex !== undefined && road.controls[options.nodeIndex]
    ? { ...road.controls[options.nodeIndex]! }
    : pointOnRoadAt(road, t);
  const transition: RoadGradeTransition = {
    id: planId('transition'),
    t,
    anchorPoint,
    nodeIndex: options.nodeIndex,
    beforePresetId,
    afterPresetId,
    upgradedSide: options.upgradedSide,
    note: options.note?.trim() || undefined,
  };

  // If inserting inside an existing transition pair, keep the surrounding transitions consistent.
  const existing = [...(road.gradeTransitions ?? [])].sort((a, b) => a.t - b.t);
  const nextIndex = existing.findIndex(gt => gt.t > t);
  if (nextIndex > 0) existing[nextIndex - 1]!.afterPresetId = beforePresetId;
  if (nextIndex >= 0) existing[nextIndex]!.beforePresetId = afterPresetId;

  road.gradeTransitions = [...existing, transition].sort((a, b) => a.t - b.t);
  reconcileSectionSpecsFromTransitions(road);
  return transition;
}

export function placeGradeTransition(project: CityProject, options: GradeTransitionPlacement): { transition: RoadGradeTransition; syncedRoadIds: string[] } {
  let created!: RoadGradeTransition;
  const syncedRoadIds: string[] = [];
  planningTransaction(project, candidate => {
    const road = candidate.roads.find(r => r.id === options.roadId);
    if (!road || road.locked) throw new Error('请选择一条未锁定的有效道路。');
    created = addTransitionOnRoad(road, options);
    syncedRoadIds.push(road.id);

    if (options.syncDivided) {
      const anchorTangent = tangentAt(road, created.t);
      for (const { road: counterpart } of findExplicitDividedCounterparts(candidate, road.id)) {
        if (counterpart.locked) continue;
        const near = nearestT(counterpart, created.anchorPoint);
        if (near.t <= 0.005 || near.t >= 0.995) continue;
        const otherTangent = tangentAt(counterpart, near.t);
        const sameDirection = anchorTangent.x * otherTangent.x + anchorTangent.z * otherTangent.z >= 0;
        const side: 'after' | 'before' = sameDirection ? options.upgradedSide : (options.upgradedSide === 'after' ? 'before' : 'after');
        addTransitionOnRoad(counterpart, {
          roadId: counterpart.id,
          t: near.t,
          upgradedSide: side,
          targetPresetId: options.targetPresetId,
          note: options.note,
        });
        syncedRoadIds.push(counterpart.id);
      }
    }
    rebuildRoadSections(candidate, new Set(syncedRoadIds));
  });
  return { transition: created, syncedRoadIds };
}

export function moveGradeTransition(project: CityProject, roadId: string, transitionId: string, newT: number, nodeIndex?: number): RoadGradeTransition | undefined {
  const road = project.roads.find(r => r.id === roadId);
  if (!road || road.locked || !road.gradeTransitions?.length) return undefined;
  const sorted = [...road.gradeTransitions].sort((a, b) => a.t - b.t);
  const index = sorted.findIndex(gt => gt.id === transitionId);
  if (index < 0) return undefined;
  const minT = index > 0 ? sorted[index - 1]!.t + 0.005 : 0.005;
  const maxT = index < sorted.length - 1 ? sorted[index + 1]!.t - 0.005 : 0.995;
  const gt = sorted[index]!;
  const resolvedT = nodeIndex !== undefined && road.controls[nodeIndex]
    ? nearestT(road, road.controls[nodeIndex]!).t
    : newT;
  gt.t = clamp(resolvedT, minT, maxT);
  gt.nodeIndex = gt.t === resolvedT ? nodeIndex : undefined;
  gt.anchorPoint = gt.nodeIndex !== undefined && road.controls[gt.nodeIndex]
    ? { ...road.controls[gt.nodeIndex]! }
    : pointOnRoadAt(road, gt.t);
  gt.needsRelocation = false;
  reconcileSectionSpecsFromTransitions(road);
  rebuildRoadSections(project, new Set([roadId]));
  return gt;
}

export function flipGradeTransitionSide(project: CityProject, roadId: string, transitionId: string): void {
  planningTransaction(project, candidate => {
    const road = candidate.roads.find(r => r.id === roadId);
    if (!road || road.locked) throw new Error('道路不存在或已锁定。');
    const sorted = [...(road.gradeTransitions ?? [])].sort((a, b) => a.t - b.t);
    const index = sorted.findIndex(gt => gt.id === transitionId);
    if (index < 0) throw new Error('等级转换点不存在。');
    const gt = sorted[index]!;
    const prevBefore = gt.beforePresetId;
    const prevAfter = gt.afterPresetId;
    gt.beforePresetId = prevAfter;
    gt.afterPresetId = prevBefore;
    gt.upgradedSide = gt.upgradedSide === 'after' ? 'before' : 'after';
    if (index > 0) sorted[index - 1]!.afterPresetId = gt.beforePresetId;
    if (index < sorted.length - 1) sorted[index + 1]!.beforePresetId = gt.afterPresetId;
    road.gradeTransitions = sorted;
    reconcileSectionSpecsFromTransitions(road);
    rebuildRoadSections(candidate, new Set([roadId]));
  });
}

export function removeGradeTransition(project: CityProject, roadId: string, transitionId: string): void {
  planningTransaction(project, candidate => {
    const road = candidate.roads.find(r => r.id === roadId);
    if (!road || road.locked) throw new Error('道路不存在或已锁定。');
    const sorted = [...(road.gradeTransitions ?? [])].sort((a, b) => a.t - b.t);
    const index = sorted.findIndex(gt => gt.id === transitionId);
    if (index < 0) return;
    const removed = sorted[index]!;
    sorted.splice(index, 1);
    if (!sorted.length) {
      road.gradeTransitions = undefined;
      road.sectionSpecs = [];
    } else {
      if (index > 0 && index < sorted.length) {
        sorted[index]!.beforePresetId = sorted[index - 1]!.afterPresetId;
      } else if (index === 0) {
        sorted[0]!.beforePresetId = removed.beforePresetId;
      }
      road.gradeTransitions = sorted;
      reconcileSectionSpecsFromTransitions(road);
    }
    rebuildRoadSections(candidate, new Set([roadId]));
  });
}

export function updateGradeTransitionNote(project: CityProject, roadId: string, transitionId: string, note: string): void {
  planningTransaction(project, candidate => {
    const road = candidate.roads.find(r => r.id === roadId);
    const gt = road?.gradeTransitions?.find(item => item.id === transitionId);
    if (!road || !gt) throw new Error('等级转换点不存在。');
    gt.note = note.trim() || undefined;
  });
}

function nearestTInRange(road: RoadPath, anchor: Point, minT: number, maxT: number): { t: number; point: Point; distance: number } {
  const { points, t: ts } = planarRoadSample(road);
  let best = { t: clamp(0.5, minT, maxT), point: pointOnRoadAt(road, clamp(0.5, minT, maxT)), distance: Infinity };
  for (let i = 1; i < points.length; i++) {
    const t0 = ts[i - 1] ?? 0, t1 = ts[i] ?? 1;
    if (t1 < minT - 1e-6 || t0 > maxT + 1e-6) continue;
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-9) continue;
    const rawRatio = Math.max(0, Math.min(1, ((anchor.x - a.x) * dx + (anchor.z - a.z) * dz) / lenSq));
    const localT = clamp(t0 + (t1 - t0) * rawRatio, minT, maxT);
    const ratio = t1 > t0 ? (localT - t0) / (t1 - t0) : 0;
    const pt = { x: a.x + dx * ratio, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * ratio, z: a.z + dz * ratio };
    const dist = Math.hypot(anchor.x - pt.x, anchor.z - pt.z);
    if (dist < best.distance) best = { t: localT, point: pt, distance: dist };
  }
  return best;
}

export function reconcileRoadGradeTransitions(project: CityProject, road: RoadPath, wholeRoadDelta?: { dx: number; dz: number }): string[] {
  if (!road.gradeTransitions?.length) return [];
  const warnings: string[] = [];
  const maxDrift = Math.max(120, roadWidth(road) * 5);
  const ordered = [...road.gradeTransitions].sort((a, b) => a.t - b.t);
  let minAllowedT = 1e-4;
  for (let idx = 0; idx < ordered.length; idx++) {
    const gt = ordered[idx]!;
    const maxAllowedT = 1 - 1e-4 - (ordered.length - 1 - idx) * 1e-3;
    if (wholeRoadDelta) {
      gt.anchorPoint = { x: gt.anchorPoint.x + wholeRoadDelta.dx, y: gt.anchorPoint.y, z: gt.anchorPoint.z + wholeRoadDelta.dz };
      gt.needsRelocation = false;
      minAllowedT = gt.t + 1e-3;
      continue;
    }
    if (gt.nodeIndex !== undefined && road.controls[gt.nodeIndex]) {
      const t = nearestT(road, road.controls[gt.nodeIndex]!).t;
      if (t >= minAllowedT && t <= maxAllowedT) {
        gt.t = t;
        gt.anchorPoint = { ...road.controls[gt.nodeIndex]! };
        gt.needsRelocation = false;
        minAllowedT = gt.t + 1e-3;
        continue;
      }
      gt.nodeIndex = undefined;
    }
    const near = nearestTInRange(road, gt.anchorPoint, minAllowedT, maxAllowedT);
    if (near.distance <= maxDrift) {
      gt.t = near.t;
      gt.anchorPoint = { ...near.point };
      gt.needsRelocation = false;
    } else {
      gt.t = clamp(near.t, minAllowedT, maxAllowedT);
      gt.needsRelocation = true;
      warnings.push(`道路「${road.name}」的转换点因几何大改无法精确定位，请拖动调整位置。`);
    }
    minAllowedT = gt.t + 1e-3;
  }
  road.gradeTransitions = ordered;
  reconcileSectionSpecsFromTransitions(road);
  rebuildRoadSections(project, new Set([road.id]));
  return warnings;
}

export function updateRoadSectionSpec(
  project: CityProject,
  roadId: string,
  specId: string,
  patch: Partial<Pick<RoadSectionSpec, 'presetId' | 'lanes' | 'laneWidth' | 'medianType' | 'medianWidth' | 'bikeWidth' | 'sidewalkWidth' | 'shoulderWidth' | 'speedLimit' | 'name' | 'structure' | 'relativeHeight'>>,
): void {
  planningTransaction(project, candidate => {
    const road = candidate.roads.find(r => r.id === roadId);
    if (!road || road.locked) throw new Error('道路不存在或已锁定。');
    const spec = road.sectionSpecs?.find(s => s.id === specId);
    if (!spec) throw new Error('道路区段不存在。');
    const presetChanged = patch.presetId !== undefined && patch.presetId !== spec.presetId;
    const geometryChanged = (patch.lanes !== undefined && patch.lanes !== spec.lanes)
      || (patch.laneWidth !== undefined && patch.laneWidth !== spec.laneWidth)
      || (patch.medianWidth !== undefined && patch.medianWidth !== spec.medianWidth)
      || (patch.bikeWidth !== undefined && patch.bikeWidth !== spec.bikeWidth)
      || (patch.sidewalkWidth !== undefined && patch.sidewalkWidth !== spec.sidewalkWidth)
      || (patch.shoulderWidth !== undefined && patch.shoulderWidth !== spec.shoulderWidth);

    if (patch.presetId !== undefined) {
      if (!ROAD_PRESETS[patch.presetId]) throw new Error('道路预设不存在。');
      spec.presetId = patch.presetId;
      spec.accessControlled = isExpresswayGrade(patch.presetId) || patch.presetId === 'ramp';
      if (isExpresswayMainline({ presetId: spec.presetId, serviceRoad: road.serviceRoad })) {
        spec.bikeWidth = 0;
        spec.sidewalkWidth = 0;
      }
      syncTransitionGradesFromSpecs(road);
    }
    const expMainline = isExpresswayMainline({ presetId: spec.presetId, serviceRoad: road.serviceRoad });
    if (patch.lanes !== undefined) spec.lanes = Math.max(1, Math.min(12, Math.round(patch.lanes)));
    if (patch.laneWidth !== undefined) spec.laneWidth = Math.max(2.4, Math.min(5, patch.laneWidth));
    if (patch.medianType !== undefined) spec.medianType = patch.medianType;
    if (patch.medianWidth !== undefined) spec.medianWidth = Math.max(0, Math.min(12, patch.medianWidth));
    if (expMainline) {
      spec.bikeWidth = 0;
      spec.sidewalkWidth = 0;
    } else {
      if (patch.bikeWidth !== undefined) spec.bikeWidth = Math.max(0, Math.min(5, patch.bikeWidth));
      if (patch.sidewalkWidth !== undefined) spec.sidewalkWidth = Math.max(0, Math.min(8, patch.sidewalkWidth));
    }
    if (patch.shoulderWidth !== undefined) spec.shoulderWidth = Math.max(0, Math.min(5, patch.shoulderWidth));
    if (patch.speedLimit !== undefined) spec.speedLimit = Math.max(5, Math.min(160, patch.speedLimit));
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (trimmed) {
        ensureRoadNames(candidate);
        spec.name = trimmed;
        spec.nameId ??= `name:${spec.id}`;
        candidate.roadNames![spec.nameId] = {
          primaryText: trimmed,
          kind: isExpresswayGrade(spec.presetId) ? 'expressway' : 'urban',
        };
      } else {
        spec.name = undefined;
        spec.nameId = undefined;
      }
    }
    if (patch.structure !== undefined || patch.relativeHeight !== undefined) {
      const structure = patch.structure ?? spec.structure ?? 'ground';
      const height = patch.relativeHeight ?? (structure === 'ground' ? 0 : spec.relativeHeight ?? (structure === 'elevated' ? 8 : -6));
      applyStructureAndElevationToRange(candidate, road, spec.start, spec.end, structure, height);
      spec.structure = structure;
      spec.relativeHeight = height;
      const allGround = (road.structureRanges ?? []).every(r => r.structure === 'ground' && Math.abs(r.relativeHeight) < 1e-4);
      if (allGround) {
        candidate.roadStructures = (candidate.roadStructures ?? []).filter(
          u => !(u.roadId === roadId && u.startT <= 0.005 && u.endT >= 0.995 && !u.locked),
        );
      }
    }
    if (geometryChanged || presetChanged) rebuildLocalEngineering(candidate, new Set([roadId]));
    else {
      if (patch.structure !== undefined || patch.relativeHeight !== undefined) {
        syncRoadStructures(candidate, new Set([roadId]));
      }
      rebuildRoadSections(candidate, new Set([roadId]));
    }
  });
}

function syncTransitionGradesFromSpecs(road: RoadPath): void {
  if (!road.gradeTransitions?.length || !road.sectionSpecs?.length) return;
  for (const gt of road.gradeTransitions) {
    gt.beforePresetId = roadSpecAt(road, Math.max(0, gt.t - 1e-4)).presetId;
    gt.afterPresetId = roadSpecAt(road, Math.min(1, gt.t + 1e-4)).presetId;
    if (isExpresswayGrade(gt.afterPresetId) && !isExpresswayGrade(gt.beforePresetId)) gt.upgradedSide = 'after';
    else if (isExpresswayGrade(gt.beforePresetId) && !isExpresswayGrade(gt.afterPresetId)) gt.upgradedSide = 'before';
  }
}

function applyStructureAndElevationToRange(_project: CityProject, road: RoadPath, start: number, end: number, structure: RoadStructure, height: number): void {
  const previousRanges = road.structureRanges?.length
    ? road.structureRanges
    : [{ id: planId('structure'), start: 0, end: 1, structure: roadSectionStructureAt(road, 0.5).structure, relativeHeight: roadSectionStructureAt(road, 0.5).relativeHeight }];
  road.structureRanges = previousRanges.flatMap(r => {
    if (r.end <= start || r.start >= end) return [r];
    return [
      { ...r, end: Math.min(start, r.end) },
      { ...r, id: planId('structure'), start: Math.max(end, r.start) },
    ].filter(part => part.end - part.start > 1e-6);
  });
  road.structureRanges.push({ id: planId('structure'), start, end, structure, relativeHeight: height });
  road.structureRanges.sort((a, b) => a.start - b.start);

  const sampleLength = planarRoadSample(road).length;
  const rampRatio = Math.min((end - start) * 0.25, Math.max(0.03, Math.min(0.15, Math.abs(height) * 12 / Math.max(1, sampleLength))));
  if (!road.elevationModel) {
    road.elevationModel = {
      schemaVersion: 1,
      structure: structure === 'sunken' ? 'tunnel' : structure === 'ground' ? 'ground' : structure,
      referenceHeight: 0,
      anchors: [
        { id: planId('anchor'), t: 0, height: road.controls[0]?.y ?? 0 },
        { id: planId('anchor'), t: 1, height: road.controls.at(-1)?.y ?? 0 },
      ],
    };
  }
  const existingHeightAtStart = relativeRoadHeight(road, Math.max(0, start - 1e-4));
  const existingHeightAtEnd = relativeRoadHeight(road, Math.min(1, end + 1e-4));
  const filtered = road.elevationModel.anchors.filter(a => a.t < start - 1e-5 || a.t > end + 1e-5);
  if (start > 1e-5) {
    filtered.push({ id: planId('anchor'), t: start, height: existingHeightAtStart });
    filtered.push({ id: planId('anchor'), t: Math.min(end, start + rampRatio), height });
  } else {
    filtered.push({ id: planId('anchor'), t: 0, height });
  }
  if (end < 1 - 1e-5) {
    filtered.push({ id: planId('anchor'), t: Math.max(start, end - rampRatio), height });
    filtered.push({ id: planId('anchor'), t: end, height: existingHeightAtEnd });
  } else {
    filtered.push({ id: planId('anchor'), t: 1, height });
  }
  road.elevationModel.anchors = filtered.sort((a, b) => a.t - b.t).filter((a, i, list) => !i || Math.abs(a.t - list[i - 1]!.t) > 1e-5);
  const allGround = road.structureRanges.every(r => r.structure === 'ground' && Math.abs(r.relativeHeight) < 1e-4);
  if (allGround) {
    road.elevationModel.structure = 'ground';
    road.elevationModel.referenceHeight = 0;
    road.elevationModel.anchors = road.elevationModel.anchors.filter(a => Boolean(a.locked) && Math.abs(a.height) > 1e-4);
  }
}

export function applyExpresswaySectionPreset(project: CityProject, roadId: string, specId: string, updateSpeed = false): void {
  const road = project.roads.find(r => r.id === roadId);
  const spec = road?.sectionSpecs?.find(s => s.id === specId);
  if (!road || !spec) throw new Error('道路区段不存在。');
  const preset = ROAD_PRESETS[spec.presetId] ?? ROAD_PRESETS.expressway;
  updateRoadSectionSpec(project, roadId, specId, {
    lanes: preset.lanes,
    laneWidth: preset.laneWidth,
    medianType: preset.medianType,
    medianWidth: preset.median,
    bikeWidth: preset.bike,
    sidewalkWidth: preset.sidewalk,
    shoulderWidth: preset.shoulder,
    ...(updateSpeed ? { speedLimit: preset.speed } : {}),
  });
}

export function convertSectionToDivided(project: CityProject, roadId: string, specId: string, gap = 22): { counterpartId: string } {
  let counterpartId = '';
  planningTransaction(project, candidate => {
    ensurePlanningCollections(candidate);
    const road = candidate.roads.find(r => r.id === roadId);
    if (!road || road.locked) throw new Error('道路不存在或已锁定。');
    const spec = road.sectionSpecs?.find(s => s.id === specId);
    if (!spec) throw new Error('道路区段不存在。');
    const effective = roadSpecAt(road, (spec.start + spec.end) / 2);
    const spacing = Math.max(roadWidth(effective) / 2 + 3, gap);
    const halfLanes = Math.max(1, Math.floor(laneCountOf(effective) / 2));

    candidate.expresswayCorridors ??= [];
    let corridor: ExpresswayCorridor | undefined = candidate.expresswayCorridors.find(c => c.roadIds.includes(road.id));
    if (!corridor) {
      corridor = { id: planId('expressway'), name: road.name, roadIds: [road.id], routes: [{ id: planId('route'), kind: 'main', roadIds: [road.id] }], sharedSections: [] };
      candidate.expresswayCorridors.push(corridor);
    }

    const taper = spec.start > 1e-5 || spec.end < 1 - 1e-5;
    const otherControls = offsetControls(road, -spacing, spec.start, spec.end, taper).map((p, idx, arr) => {
      const localT = spec.start + (spec.end - spec.start) * (idx / Math.max(1, arr.length - 1));
      return { ...p, y: pointOnRoadAt(road, localT).y + heightAt(candidate, road, localT) };
    });
    const other: RoadPath = {
      id: planId('road'),
      parentRoadId: road.parentRoadId ?? road.id,
      name: `${road.name} 对向`,
      roadNameId: road.roadNameId,
      presetId: spec.presetId,
      speedLimit: spec.speedLimit ?? road.speedLimit,
      controls: otherControls,
      travelDirection: 'reverse',
      lanes: halfLanes,
      laneWidth: spec.laneWidth ?? effective.laneWidth,
      medianType: 'none',
      medianWidth: 0,
      bikeWidth: isExpresswayMainline({ presetId: spec.presetId }) ? 0 : spec.bikeWidth,
      sidewalkWidth: isExpresswayMainline({ presetId: spec.presetId }) ? 0 : spec.sidewalkWidth,
      shoulderWidth: spec.shoulderWidth,
      accessControlled: true,
      structureRanges: [{ id: planId('structure'), start: 0, end: 1, structure: spec.structure ?? 'ground', relativeHeight: spec.relativeHeight ?? 0 }],
      nameRanges: [],
      speedRanges: [],
      elevationKeys: [],
      status: 'draft',
    };
    spec.travelDirection = 'forward';
    spec.lanes = halfLanes;
    spec.medianType = 'none';
    spec.medianWidth = 0;

    candidate.roads.push(other);
    corridor.roadIds = [...new Set([...corridor.roadIds, other.id])];
    corridor.routes.push({ id: planId('route'), kind: 'main', roadIds: [other.id] });
    candidate.roadAssociations!.push({
      id: planId('association'),
      kind: 'divided',
      sourceRoadId: road.id,
      targetRoadId: other.id,
      offset: -spacing,
      start: spec.start,
      end: spec.end,
      follow: true,
      taperEnds: taper,
      targetGeometry: roadGeometrySignature(other),
      presetId: spec.presetId,
    });
    counterpartId = other.id;
    const synced = syncAssociatedRoads(candidate, new Set([road.id, other.id]));
    rebuildLocalEngineering(candidate, synced);
    ensureRoadNames(candidate);
  });
  return { counterpartId };
}

export function addSectionServiceRoads(
  project: CityProject,
  roadId: string,
  specId: string,
  side: 'left' | 'right' | 'both',
  offset = 32,
  presetId: RoadPresetId = 'service',
): string[] {
  const road = project.roads.find(r => r.id === roadId);
  const spec = road?.sectionSpecs?.find(s => s.id === specId);
  if (!road || !spec) throw new Error('道路区段不存在。');
  const receipt = buildExpressway(project, {
    kind: 'service',
    roadId,
    side,
    offset: Math.max(8, offset),
    presetId,
    width: 7,
    height: 0,
    start: spec.start,
    end: spec.end,
    gaps: [],
    connections: [],
  });
  return receipt.roadIds;
}

export function unifyWholeRoad(project: CityProject, roadId: string, presetId: RoadPresetId, resetCrossSection = true): void {
  planningTransaction(project, candidate => {
    const road = candidate.roads.find(r => r.id === roadId);
    if (!road || road.locked) throw new Error('道路不存在或已锁定。');
    const preset = ROAD_PRESETS[presetId];
    if (!preset) throw new Error('道路预设不存在。');
    const expMainline = isExpresswayMainline({ presetId, serviceRoad: road.serviceRoad });
    road.gradeTransitions = undefined;
    road.sectionSpecs = [];
    road.presetId = presetId;
    road.accessControlled = isExpresswayGrade(presetId) || presetId === 'ramp';
    if (resetCrossSection) {
      road.lanes = undefined;
      road.laneWidth = undefined;
      road.medianType = undefined;
      road.medianWidth = undefined;
      road.shoulderWidth = undefined;
      road.speedLimit = preset.speed;
      road.bikeWidth = expMainline ? 0 : undefined;
      road.sidewalkWidth = expMainline ? 0 : undefined;
    } else if (expMainline) {
      road.bikeWidth = 0;
      road.sidewalkWidth = 0;
    }
    rebuildLocalEngineering(candidate, new Set([roadId]));
  });
}

export function migrateExpresswayCrossSectionRules(project: CityProject): boolean {
  let changed = false;
  for (const road of project.roads) {
    if (isExpresswayMainline(road)) {
      if (road.sidewalkWidth !== 0 || road.bikeWidth !== 0) {
        road.sidewalkWidth = 0;
        road.bikeWidth = 0;
        changed = true;
      }
    }
    for (const spec of road.sectionSpecs ?? []) {
      if (isExpresswayMainline({ presetId: spec.presetId, serviceRoad: road.serviceRoad })) {
        if (spec.sidewalkWidth !== 0 || spec.bikeWidth !== 0) {
          spec.sidewalkWidth = 0;
          spec.bikeWidth = 0;
          changed = true;
        }
      }
    }
  }
  return changed;
}

export function buildGradeTransitionIntents(project: CityProject, road: RoadPath): GradeTransitionIntent[] {
  if (!road.gradeTransitions?.length) return [];
  const sample = planarRoadSample(road);
  const corridor = project.expresswayCorridors?.find(c => c.roadIds.includes(road.id));
  const dividedLinks = findExplicitDividedCounterparts(project, road.id);
  const serviceRoads = project.roads.filter(r => r.serviceRoad?.mainRoadId === road.id || (corridor && r.serviceRoad?.corridorId === corridor.id));

  return [...road.gradeTransitions].sort((a, b) => a.t - b.t).map(gt => {
    const basePoint = pointOnRoadAt(road, gt.t);
    const transitionY = basePoint.y + heightAt(project, road, gt.t);
    const position: Point = { x: basePoint.x, y: transitionY, z: basePoint.z };
    const heading = tangentAt(road, gt.t).angle;
    const beforeSection = sectionSnapshotAt(project, road, Math.max(0, gt.t - 1e-4));
    const afterSection = sectionSnapshotAt(project, road, Math.min(1, gt.t + 1e-4));
    const lengthMeters = gt.autoTransitionLength ?? estimateTransitionLength(roadSpecAt(road, Math.max(0, gt.t - 1e-4)), roadSpecAt(road, Math.min(1, gt.t + 1e-4)));
    const halfRatio = lengthMeters / 2 / Math.max(1, sample.length);
    const startT = clamp(gt.t - halfRatio, 0, 1);
    const endT = clamp(gt.t + halfRatio, 0, 1);
    const proximityRadius = Math.max(120, lengthMeters * 1.2);

    const nearbyJunctions = project.junctions
      .map(j => ({ j, dist: Math.hypot(j.point.x - position.x, j.point.z - position.z) }))
      .filter(({ j, dist }) => dist <= proximityRadius || (j.roadIds.includes(road.id) && dist <= proximityRadius * 1.25))
      .map(({ j, dist }) => ({
        junctionId: j.id,
        t: j.approaches.find(a => a.roadId === road.id)?.t,
        distanceMeters: Number(dist.toFixed(1)),
        signalized: j.signalized,
        type: j.type,
        note: '转换点附近既有路口，保留现有连接与 Junction ID，请重点处理快速路起始段交通组织与出入口控制。',
      }));

    const nearbyCrossings = project.crossings
      .filter(c => c.roadA === road.id || c.roadB === road.id)
      .map(c => ({ c, t: c.roadA === road.id ? c.tA : c.tB, otherRoadId: c.roadA === road.id ? c.roadB : c.roadA, dist: Math.hypot(c.point.x - position.x, c.point.z - position.z) }))
      .filter(({ dist }) => dist <= proximityRadius)
      .map(({ c, t, otherRoadId, dist }) => ({
        crossingId: c.id,
        otherRoadId,
        t,
        relation: c.relation,
        kind: c.kind,
        decision: c.decision,
        distanceMeters: Number(dist.toFixed(1)),
      }));

    return {
      transitionId: gt.id,
      roadId: road.id,
      roadName: nameAt(road, gt.t, project),
      t: gt.t,
      distanceMeters: Number((gt.t * sample.length).toFixed(1)),
      position,
      heading,
      nodeIndex: gt.nodeIndex,
      upgradedSide: gt.upgradedSide,
      beforePresetId: gt.beforePresetId,
      afterPresetId: gt.afterPresetId,
      beforeSection,
      afterSection,
      elevation: {
        transitionY,
        beforeStructure: beforeSection.structure,
        afterStructure: afterSection.structure,
        beforeRelativeHeight: beforeSection.relativeHeight,
        afterRelativeHeight: afterSection.relativeHeight,
      },
      softTransitionRange: {
        startT,
        endT,
        lengthMeters,
        hardTransitionT: gt.t,
        soft: true,
      },
      hardConstraints: {
        keepRoadId: road.id,
        maintainCenterlineContinuity: true,
        noAutoJunctionAtTransition: true,
        transitionStationT: gt.t,
        preservedJunctionIds: project.junctions.filter(j => j.roadIds.includes(road.id)).map(j => j.id),
      },
      nearbyJunctions,
      nearbyCrossings,
      corridorContext: {
        corridorId: corridor?.id,
        hasDividedCarriageway: dividedLinks.length > 0,
        dividedRoadIds: dividedLinks.map(item => item.road.id),
        hasServiceRoads: serviceRoads.length > 0,
        serviceRoadIds: serviceRoads.map(r => r.id),
      },
      note: gt.note ?? '',
    };
  });
}
