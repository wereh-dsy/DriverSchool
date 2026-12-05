import { heightAt, maxGrade, nearestT, planarRoadSample, pointOnRoadAt, roadStationAt, tangentAt } from './geometry';
import { planId } from './PlanningGeometry';
import { isExpresswayMainline, laneCountOf, laneWidthOf, ROAD_PRESETS, roadWidth } from './presets';
import { rebuildLocalEngineering, retainRoadParts, ensurePlanningCollections, roadGeometrySignature } from './RoadEditing';
import { terrainHeightAt } from './RoadElevation';
import { findExplicitDividedCounterparts } from './RoadGradeTransitions';
import { ensureRoadNames } from './RoadNaming';
import { roadSpecAt } from './RoadSpecifications';
import type {
  CityProject, ControlPoint, ExpresswayCorridor, MainServiceConnectionForm,
  MainServiceConnectionGroup, MainServiceRampSpec, MainServiceSharedSideSpec, Point,
  RoadConnection, RoadPath, RoadStructure,
} from './types';

export interface MainServiceRampStandards {
  designSpeedKmh: number;
  preferredGradePct: number;
  maxGradePct: number;
  hardMaxGradePct: number;
  minVerticalCurveMeters: number;
  minHorizRadiusMeters: number;
  minGapBetweenRampsMeters: number;
  sharedLengthMeters: number;
  sharedTransitionMeters: number;
}

export interface MainServiceResolvedTarget {
  corridor?: ExpresswayCorridor;
  clickedRoad: RoadPath;
  anchorT: number;
  anchorPoint: Point;
  divided: boolean;
  forwardMain: RoadPath;
  reverseMain: RoadPath;
  leftService: RoadPath;
  rightService: RoadPath;
  standards: MainServiceRampStandards;
}

export interface MainServiceGenerationOutcome {
  ok: boolean;
  form: MainServiceConnectionForm;
  group?: MainServiceConnectionGroup;
  previewProject?: CityProject;
  target?: MainServiceResolvedTarget;
  roadIds: string[];
  notices: string[];
  error?: string;
  canDelegateAgent?: boolean;
}

const cp = (p: Point): ControlPoint => ({ ...p, mode: 'corner', strength: 0.65 });
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Computes centralized longitudinal slope, vertical curve, curvature, and spacing rules
 * from the mainline/service design speed and road preset.
 */
export function rampDesignStandards(mainRoad: RoadPath, serviceRoad?: RoadPath): MainServiceRampStandards {
  const mainSpeed = mainRoad.speedLimit || ROAD_PRESETS[mainRoad.presetId]?.speed || 80;
  const designSpeedKmh = Math.max(30, Math.min(60, Math.round(mainSpeed * 0.55)));
  const isHighway = mainRoad.presetId === 'highway' || mainSpeed >= 100;
  const isExpressway = mainRoad.presetId === 'expressway' || mainSpeed >= 75;
  const svcSpeed = serviceRoad?.speedLimit || 40;

  const preferredGradePct = isHighway ? 4.5 : isExpressway ? 5.5 : 6.0;
  const maxGradePct = isHighway ? 6.0 : isExpressway ? 7.5 : 8.0;
  const hardMaxGradePct = isHighway ? 7.5 : isExpressway ? 9.0 : 9.5;
  const minVerticalCurveMeters = Math.max(40, Math.round(designSpeedKmh * 1.15));
  const minHorizRadiusMeters = Math.max(45, Math.round((designSpeedKmh * designSpeedKmh) / (127 * 0.16)));
  const minGapBetweenRampsMeters = Math.max(24, Math.round(Math.max(designSpeedKmh, svcSpeed) * 0.65));
  return {
    designSpeedKmh,
    preferredGradePct,
    maxGradePct,
    hardMaxGradePct,
    minVerticalCurveMeters,
    minHorizRadiusMeters,
    minGapBetweenRampsMeters,
    sharedLengthMeters: Math.max(80, Math.min(150, Math.round(mainSpeed * 1.25))),
    sharedTransitionMeters: Math.max(45, Math.min(90, Math.round(designSpeedKmh * 1.4))),
  };
}

/** C2-continuous quintic Hermite vertical transition matching RoadElevation.relativeRoadHeight (zero angle/jerk break at ends). */
export function evaluateVerticalCurve(u: number): number {
  const t = clamp(u, 0, 1);
  return t * t * t * (10 + t * (-15 + 6 * t));
}

export function peakVerticalCurveGradePct(deltaHeightM: number, lengthMeters: number): number {
  if (lengthMeters <= 0.1) return Math.abs(deltaHeightM) > 0.05 ? 99.9 : 0;
  return Number((((1.875 * Math.abs(deltaHeightM)) / lengthMeters) * 100).toFixed(2));
}

function atWorld(project: CityProject, road: RoadPath, t: number): Point {
  const pt = pointOnRoadAt(road, t);
  return { x: pt.x, y: pt.y + heightAt(project, road, t), z: pt.z };
}

function flowSignOf(road: RoadPath): 1 | -1 {
  return road.travelDirection === 'reverse' ? -1 : 1;
}

function flowUnitTangent(road: RoadPath, t: number): Point {
  const tan = tangentAt(road, t);
  const s = flowSignOf(road);
  const len = Math.hypot(tan.x, tan.z) || 1;
  return { x: (tan.x * s) / len, y: 0, z: (tan.z * s) / len };
}

function stationFromSignedOffset(
  road: RoadPath,
  baseT: number,
  signedMetersAlongFlow: number,
  dir: 1 | -1 = flowSignOf(road),
): { t: number; point: Point; clamped: boolean; rawDist: number; length: number } {
  const sample = planarRoadSample(road);
  const len = Math.max(1, sample.length);
  const rawDist = baseT * len + signedMetersAlongFlow * dir;
  const clamped = rawDist < 0 || rawDist > len;
  const targetDist = clamp(rawDist, 0, len);
  const st = roadStationAt(sample, targetDist);
  return { t: clamp(targetDist / len, 0, 1), point: st.point, clamped, rawDist, length: len };
}

function effectiveFlowSign(road: RoadPath, refTan: Point, probeT: number): 1 | -1 {
  if (!road.travelDirection || road.travelDirection === 'two-way') {
    const tan = tangentAt(road, probeT);
    return tan.x * refTan.x + tan.z * refTan.z >= 0 ? 1 : -1;
  }
  return flowSignOf(road);
}

function findRelatedMainSiblings(project: CityProject, clicked: RoadPath, anchorPoint: Point): RoadPath[] {
  const corridor = project.expresswayCorridors?.find(c => c.roadIds.includes(clicked.id));
  const rootId = clicked.parentRoadId ?? clicked.id;
  const candidates = new Map<string, RoadPath>();
  for (const r of project.roads) {
    if (r.serviceRoad || r.presetId === 'ramp') continue;
    if (r.id === clicked.id) { candidates.set(r.id, r); continue; }
    const sameCorridorMain = Boolean(corridor?.routes.some(rt => rt.kind === 'main' && rt.roadIds.includes(r.id)));
    const explicitCounterpart = findExplicitDividedCounterparts(project, clicked.id).some(c => c.road.id === r.id);
    const sameFamily = (r.parentRoadId ?? r.id) === rootId && (r.presetId === 'expressway' || r.presetId === 'highway' || r.presetId === clicked.presetId);
    if (sameCorridorMain || explicitCounterpart || sameFamily) {
      const near = nearestT(r, anchorPoint);
      if (near.distance <= 95) candidates.set(r.id, r);
    }
  }
  return [...candidates.values()];
}

function classifySideRelToForward(forwardMain: RoadPath, mainPt: Point, mainT: number, probePt: Point): 'left' | 'right' {
  const tan = flowUnitTangent(forwardMain, mainT);
  // In (+X right, -Z forward), cross(fwd, vec) > 0 points right (+X when heading -Z)
  const cross = tan.x * (probePt.z - mainPt.z) - tan.z * (probePt.x - mainPt.x);
  return cross < 0 ? 'left' : 'right';
}

/** Automatically identifies mainline, divided counterpart, and left/right service roads around (mainRoadId, clickT). */
export function resolveMainServiceCorridorTarget(
  project: CityProject,
  mainRoadId: string,
  clickT: number,
): { ok: true; target: MainServiceResolvedTarget } | { ok: false; error: string } {
  const clickedRoad = project.roads.find(r => r.id === mainRoadId);
  if (!clickedRoad) return { ok: false, error: '未找到所点击的道路。' };
  if (clickedRoad.locked) return { ok: false, error: `道路「${clickedRoad.name}」已锁定，请先解锁或将其解冻后操作。` };
  if (clickedRoad.serviceRoad) return { ok: false, error: `「${clickedRoad.name}」属于辅路，请直接点击快速路主线位置。` };
  if (clickedRoad.presetId === 'ramp') return { ok: false, error: `「${clickedRoad.name}」为匝道，请点击快速路主线位置。` };
  const tClamped = clamp(clickT, 0.02, 0.98);
  const specAtClick = roadSpecAt(clickedRoad, tClamped);
  const hasChildService = project.roads.some(r => r.id !== clickedRoad.id && r.serviceRoad?.mainRoadId === clickedRoad.id);
  if (
    !isExpresswayMainline(clickedRoad)
    && !isExpresswayMainline({ presetId: specAtClick.presetId, serviceRoad: clickedRoad.serviceRoad })
    && !project.expresswayCorridors?.some(c => c.routes.some(rt => rt.kind === 'main' && rt.roadIds.includes(clickedRoad.id)))
    && !hasChildService
  ) {
    return { ok: false, error: `「${clickedRoad.name}」当前不是快速路/高速主线，请先升级为快速路后再进行主辅路连接。` };
  }

  const anchorPoint = atWorld(project, clickedRoad, tClamped);
  const corridor = project.expresswayCorridors?.find(c => c.roadIds.includes(clickedRoad.id));
  const siblings = findRelatedMainSiblings(project, clickedRoad, anchorPoint);

  const clickedTan = flowUnitTangent(clickedRoad, tClamped);
  let oppositeMain: RoadPath | undefined;
  let bestOppDist = Infinity;
  for (const sib of siblings) {
    if (sib.id === clickedRoad.id) continue;
    const near = nearestT(sib, anchorPoint);
    const sibTan = flowUnitTangent(sib, near.t);
    const dot = clickedTan.x * sibTan.x + clickedTan.z * sibTan.z;
    if (dot < -0.5 && near.distance < bestOppDist) {
      bestOppDist = near.distance;
      oppositeMain = sib;
    }
  }

  let forwardMain: RoadPath;
  let reverseMain: RoadPath;
  let divided = false;
  if (oppositeMain) {
    divided = true;
    if (clickedRoad.travelDirection === 'reverse') {
      reverseMain = clickedRoad;
      forwardMain = oppositeMain;
    } else if (oppositeMain.travelDirection === 'reverse') {
      forwardMain = clickedRoad;
      reverseMain = oppositeMain;
    } else {
      const oppNear = nearestT(oppositeMain, anchorPoint);
      const sideOfOpp = classifySideRelToForward(clickedRoad, anchorPoint, tClamped, oppNear.point);
      if (sideOfOpp === 'left') {
        forwardMain = clickedRoad;
        reverseMain = oppositeMain;
      } else {
        forwardMain = oppositeMain;
        reverseMain = clickedRoad;
      }
    }
  } else {
    forwardMain = clickedRoad;
    reverseMain = clickedRoad;
  }

  const familyName = clickedRoad.name && clickedRoad.name !== '未命名道路' ? clickedRoad.name : '';
  const nameSiblings = project.roads.filter(r =>
    !r.serviceRoad
    && r.presetId !== 'ramp'
    && (
      (clickedRoad.roadNameId && r.roadNameId === clickedRoad.roadNameId)
      || (familyName && r.name === familyName)
    ),
  );

  const mainIds = new Set<string>([
    clickedRoad.id,
    forwardMain.id,
    reverseMain.id,
    ...(clickedRoad.parentRoadId ? [clickedRoad.parentRoadId] : []),
    ...(forwardMain.parentRoadId ? [forwardMain.parentRoadId] : []),
    ...(reverseMain.parentRoadId ? [reverseMain.parentRoadId] : []),
    ...nameSiblings.map(r => r.id),
    ...(corridor?.routes.filter(rt => rt.kind === 'main').flatMap(rt => rt.roadIds) ?? []),
  ]);
  const baseMainName = clickedRoad.name.replace(/(?:上行|下行|主线|快速路|高速|高架)$/u, '').trim();

  const serviceCandidates = new Map<string, RoadPath>();
  for (const r of project.roads) {
    if (mainIds.has(r.id) || r.presetId === 'ramp') continue;
    const byServiceMeta = Boolean(r.serviceRoad && (mainIds.has(r.serviceRoad.mainRoadId) || (corridor && r.serviceRoad.corridorId === corridor.id)));
    const byAssoc = Boolean(project.roadAssociations?.some(a => a.kind === 'service' && mainIds.has(a.sourceRoadId) && a.targetRoadId === r.id));
    const byCorridor = Boolean(corridor?.routes.some(rt => rt.kind === 'service' && rt.roadIds.includes(r.id)));
    const near = nearestT(r, anchorPoint);
    if (near.distance > 140) continue;
    let matched = byServiceMeta || byAssoc || byCorridor;
    if (!matched && (r.presetId === 'service' || Boolean(r.serviceRoad))) {
      const svcTan = tangentAt(r, near.t);
      const parallel = Math.abs(svcTan.x * clickedTan.x + svcTan.z * clickedTan.z) >= 0.65;
      const nameMatch = Boolean(baseMainName && baseMainName.length >= 2 && r.name.includes(baseMainName));
      const sameFamily = !r.serviceRoad || mainIds.has(r.serviceRoad.mainRoadId) || nameMatch;
      if (parallel && sameFamily) matched = true;
    }
    if (matched) serviceCandidates.set(r.id, r);
  }

  if (!serviceCandidates.size) {
    return {
      ok: false,
      error: `无法识别「${clickedRoad.name}」两侧对应的独立辅路（请先生成双侧辅路关联，再执行主辅路连接）。`,
    };
  }

  const fNear = nearestT(forwardMain, anchorPoint);
  const fTan = flowUnitTangent(forwardMain, fNear.t);

  let leftService: RoadPath | undefined;
  let rightService: RoadPath | undefined;
  let bestLeftDist = Infinity;
  let bestRightDist = Infinity;

  for (const svc of serviceCandidates.values()) {
    const svcNear = nearestT(svc, anchorPoint);
    const geomSide = classifySideRelToForward(forwardMain, fNear.point, fNear.t, svcNear.point);
    const side: 'left' | 'right' = svc.serviceRoad?.side === 'left' || svc.serviceRoad?.side === 'right'
      ? (svc.serviceRoad.side === geomSide ? geomSide : geomSide)
      : geomSide;

    // Verify lateral spacing isn't inside mainline median
    if (svcNear.distance < Math.max(6, roadWidth(forwardMain) / 2)) continue;

    if (side === 'left' && svcNear.distance < bestLeftDist) {
      bestLeftDist = svcNear.distance;
      leftService = svc;
    } else if (side === 'right' && svcNear.distance < bestRightDist) {
      bestRightDist = svcNear.distance;
      rightService = svc;
    }
  }

  if (!leftService || !rightService) {
    const found = leftService ? '仅左侧辅路' : rightService ? '仅右侧辅路' : '均未识别到辅路';
    return {
      ok: false,
      error: `无法可靠识别双侧对应辅路（${found}）；按本工具规则必须同时识别两侧辅路，不支持单侧猜测生成。`,
    };
  }
  if (leftService.id === rightService.id) {
    return { ok: false, error: '两侧识别到同一条道路，主辅路拓扑关系不完整，无法生成连接工程。' };
  }

  // Validate travel directions for both sides (unless road is explicit two-way)
  if (rightService.travelDirection && rightService.travelDirection !== 'two-way') {
    const rSvcTan = flowUnitTangent(rightService, nearestT(rightService, anchorPoint).t);
    if (rSvcTan.x * fTan.x + rSvcTan.z * fTan.z < -0.4) {
      return { ok: false, error: `右侧辅路「${rightService.name}」行驶方向与对应主线相反，请先纠正辅路方向或交由 Agent 处理。` };
    }
  }
  const rMainNear = nearestT(reverseMain, anchorPoint);
  const revFlowTan = divided
    ? flowUnitTangent(reverseMain, rMainNear.t)
    : { x: -fTan.x, y: 0, z: -fTan.z };
  if (leftService.travelDirection && leftService.travelDirection !== 'two-way') {
    const lSvcTan = flowUnitTangent(leftService, nearestT(leftService, anchorPoint).t);
    if (lSvcTan.x * revFlowTan.x + lSvcTan.z * revFlowTan.z < -0.4) {
      return { ok: false, error: `左侧辅路「${leftService.name}」行驶方向与对应主线反向不一致，请先纠正辅路方向或交由 Agent 处理。` };
    }
  }

  return {
    ok: true,
    target: {
      corridor,
      clickedRoad,
      anchorT: tClamped,
      anchorPoint,
      divided,
      forwardMain,
      reverseMain,
      leftService,
      rightService,
      standards: rampDesignStandards(forwardMain, rightService),
    },
  };
}

/**
 * Lightweight scoped clone for fast preview computation without copying unrelated distant city objects.
 */
export function cloneProjectForMainServiceOperation(project: CityProject, seedRoadIds: ReadonlySet<string>): CityProject {
  const related = new Set<string>(seedRoadIds);
  for (const c of project.expresswayCorridors ?? []) {
    if (c.roadIds.some(id => related.has(id))) {
      for (const id of c.roadIds) related.add(id);
    }
  }
  for (const a of project.roadAssociations ?? []) {
    if (related.has(a.sourceRoadId) || related.has(a.targetRoadId)) {
      related.add(a.sourceRoadId);
      related.add(a.targetRoadId);
    }
  }
  for (const cr of project.crossings) {
    if (related.has(cr.roadA) || related.has(cr.roadB)) {
      related.add(cr.roadA);
      related.add(cr.roadB);
    }
  }
  for (const j of project.junctions) {
    if (j.roadIds.some(id => related.has(id))) {
      for (const id of j.roadIds) related.add(id);
    }
  }
  return {
    ...project,
    roads: project.roads.map(r => (related.has(r.id) ? structuredClone(r) : r)),
    connections: structuredClone(project.connections),
    crossings: project.crossings.map(c => (related.has(c.roadA) || related.has(c.roadB) ? { ...c, point: { ...c.point } } : c)),
    junctions: project.junctions.map(j => (j.roadIds.some(id => related.has(id)) ? structuredClone(j) : j)),
    markings: project.markings.map(m => (m.roadId && related.has(m.roadId) ? structuredClone(m) : m)),
    signals: project.signals.map(s => (related.has(s.roadId) ? structuredClone(s) : s)),
    streetlights: project.streetlights.map(l => (l.roadId && related.has(l.roadId) ? structuredClone(l) : l)),
    engineering: project.engineering.map(e => (related.has(e.roadId) ? structuredClone(e) : e)),
    waterCrossings: project.waterCrossings.map(w => (related.has(w.roadId) ? structuredClone(w) : w)),
    roadStructures: project.roadStructures?.map(u => (related.has(u.roadId) ? structuredClone(u) : u)),
    roadSections: project.roadSections?.map(s => (related.has(s.roadId) ? { ...s } : s)),
    roadAssociations: project.roadAssociations ? structuredClone(project.roadAssociations) : [],
    expresswayCorridors: project.expresswayCorridors ? structuredClone(project.expresswayCorridors) : [],
    mainServiceConnections: project.mainServiceConnections ? structuredClone(project.mainServiceConnections) : [],
    roadNames: project.roadNames ? structuredClone(project.roadNames) : undefined,
    namingPaths: project.namingPaths ? structuredClone(project.namingPaths) : [],
    orphanFacilities: project.orphanFacilities ? [...project.orphanFacilities] : [],
  };
}

function buildRampCurvePoints(
  project: CityProject,
  fromRoad: RoadPath,
  fromT: number,
  fromTravelSign: 1 | -1,
  toRoad: RoadPath,
  toT: number,
  toTravelSign: 1 | -1,
): { controls: ControlPoint[]; anchors: Array<{ id: string; t: number; height: number }>; structure: RoadStructure; lengthMeters: number; maxGradePct: number; deltaHeightM: number } {
  const ptFrom = pointOnRoadAt(fromRoad, fromT);
  const ptTo = pointOnRoadAt(toRoad, toT);
  const worldFrom = atWorld(project, fromRoad, fromT);
  const worldTo = atWorld(project, toRoad, toT);

  const tanA = tangentAt(fromRoad, fromT);
  const da = { x: tanA.x * fromTravelSign, z: tanA.z * fromTravelSign };
  const tanB = tangentAt(toRoad, toT);
  const db = { x: tanB.x * toTravelSign, z: tanB.z * toTravelSign };

  const chord = Math.hypot(worldTo.x - worldFrom.x, worldTo.z - worldFrom.z);
  const handle = chord * 0.42;
  const c1 = { x: worldFrom.x + da.x * handle, z: worldFrom.z + da.z * handle };
  const c2 = { x: worldTo.x - db.x * handle, z: worldTo.z - db.z * handle };

  const steps = 28;
  const rawPts: Point[] = [];
  let lengthMeters = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u ** 3 * worldFrom.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t ** 3 * worldTo.x;
    const z = u ** 3 * worldFrom.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t ** 3 * worldTo.z;
    const pt: Point = { x, y: 0, z };
    if (i > 0) {
      const prev = rawPts[i - 1]!;
      lengthMeters += Math.hypot(pt.x - prev.x, pt.z - prev.z);
    }
    rawPts.push(pt);
  }

  const cumDist = [0];
  for (let i = 1; i < rawPts.length; i++) {
    cumDist.push(cumDist[i - 1]! + Math.hypot(rawPts[i]!.x - rawPts[i - 1]!.x, rawPts[i]!.z - rawPts[i - 1]!.z));
  }
  const totalLen = Math.max(1, cumDist.at(-1)!);

  const useElevationModel = Boolean(
    fromRoad.elevationModel || toRoad.elevationModel || Math.abs(project.terrainBaseElevation ?? 0) > 0.05,
  );
  const deltaHeightM = worldTo.y - worldFrom.y;
  const controls: ControlPoint[] = rawPts.map((p, i) => {
    const frac = cumDist[i]! / totalLen;
    const v = evaluateVerticalCurve(frac);
    const ctrlY = useElevationModel ? mix(ptFrom.y, ptTo.y, v) : mix(worldFrom.y, worldTo.y, v);
    return cp({ x: p.x, y: Number(ctrlY.toFixed(3)), z: p.z });
  });

  // Two endpoint anchors let RoadElevation.relativeRoadHeight interpolate a single ripple-free quintic C2 curve.
  const anchors = useElevationModel
    ? [
      { id: planId('anchor'), t: 0, height: Number((worldFrom.y - terrainHeightAt(project, rawPts[0]!)).toFixed(3)) },
      { id: planId('anchor'), t: 1, height: Number((worldTo.y - terrainHeightAt(project, rawPts.at(-1)!)).toFixed(3)) },
    ]
    : [];

  const relA = worldFrom.y - terrainHeightAt(project, worldFrom);
  const relB = worldTo.y - terrainHeightAt(project, worldTo);
  const structure: RoadStructure = Math.max(relA, relB) > 1.2 ? 'elevated' : Math.min(relA, relB) < -1.2 ? 'tunnel' : 'ground';
  const gradePct = peakVerticalCurveGradePct(deltaHeightM, totalLen);
  return { controls, anchors, structure, lengthMeters: totalLen, maxGradePct: gradePct, deltaHeightM };
}

function deduplicateSplitTs(sortedTs: number[], snapTol = 1e-3): number[] {
  return [...sortedTs]
    .filter(t => t > 1e-4 && t < 1 - 1e-4)
    .sort((a, b) => a - b)
    .filter((t, i, arr) => !i || t - arr[i - 1]! > snapTol);
}

function splitMultiPreservingAssociations(
  project: CityProject,
  source: RoadPath,
  sortedSplits: number[],
  snapTol = 1e-3,
): RoadPath[] {
  const cleaned = deduplicateSplitTs(sortedSplits, snapTol);
  if (!cleaned.length) return [source];

  const oldAssociations = (project.roadAssociations ?? []).filter(a => a.sourceRoadId === source.id || a.targetRoadId === source.id);
  const intervals: Array<[number, number]> = [];
  let prev = 0;
  for (const t of cleaned) {
    intervals.push([prev, t]);
    prev = t;
  }
  intervals.push([prev, 1]);

  const parts = retainRoadParts(project, source, intervals, false);
  for (let i = 0; i < parts.length - 1; i++) {
    const a = parts[i]!;
    const b = parts[i + 1]!;
    const dir = flowSignOf(source);
    const conn: RoadConnection = dir > 0
      ? { id: planId('connection'), fromRoadId: a.id, fromEnd: 'end', toRoadId: b.id, toEnd: 'start', explicit: true, kind: 'connect' }
      : { id: planId('connection'), fromRoadId: b.id, fromEnd: 'start', toRoadId: a.id, toEnd: 'end', explicit: true, kind: 'connect' };
    project.connections.push(conn);
  }

  // Re-attach preserved associations (such as service association) onto surviving segments so future corridor recognition remains intact
  if (oldAssociations.length) {
    project.roadAssociations ??= [];
    for (const assoc of oldAssociations) {
      if (assoc.sourceRoadId === source.id) {
        const rep = parts.find(p => p.id === source.id) ?? parts[0]!;
        project.roadAssociations.push({ ...assoc, id: planId('association'), sourceRoadId: rep.id, follow: false });
      } else if (assoc.targetRoadId === source.id) {
        for (const p of parts) {
          project.roadAssociations.push({
            ...assoc,
            id: planId('association'),
            targetRoadId: p.id,
            follow: false,
            targetGeometry: roadGeometrySignature(p),
          });
        }
      }
    }
  }
  return parts;
}

function buildContinuityBetweenParts(
  parts: RoadPath[],
  targetT: number,
  intervals: Array<[number, number]>,
  arrivingAtSplit: boolean,
  flowSign: 1 | -1,
): { road: RoadPath; end: 'start' | 'end' } {
  // Intervals are sorted increasing in parameter t: [0..t1], [t1..t2], ...
  const dirIsPositive = flowSign > 0;
  const pickLeftPart = dirIsPositive === arrivingAtSplit;
  let idx = intervals.findIndex(([lo, hi]) => (pickLeftPart ? Math.abs(hi - targetT) < 2e-3 : Math.abs(lo - targetT) < 2e-3));
  if (idx < 0) {
    let bestErr = Infinity;
    intervals.forEach(([lo, hi], i) => {
      const err = Math.abs((pickLeftPart ? hi : lo) - targetT);
      if (err < bestErr) { bestErr = err; idx = i; }
    });
  }
  const safeIdx = Math.max(0, Math.min(parts.length - 1, idx));
  const chosen = parts[safeIdx]!;
  const chosenEnd: 'start' | 'end' = pickLeftPart ? 'end' : 'start';
  return { road: chosen, end: chosenEnd };
}

function corridorForMain(project: CityProject, main: RoadPath): ExpresswayCorridor {
  project.expresswayCorridors ??= [];
  let corridor = project.expresswayCorridors.find(c => c.roadIds.includes(main.id));
  if (!corridor) {
    corridor = {
      id: planId('expressway'),
      name: main.name,
      roadIds: [main.id],
      routes: [{ id: planId('route'), kind: 'main', roadIds: [main.id] }],
      sharedSections: [],
    };
    project.expresswayCorridors.push(corridor);
  }
  return corridor;
}

function makeRampRoad(
  baseMain: RoadPath,
  name: string,
  designSpeedKmh: number,
  geom: ReturnType<typeof buildRampCurvePoints>,
  groupId: string,
  frozen: boolean,
): RoadPath {
  const hasElevModel = geom.anchors.length > 0;
  return {
    id: planId('road'),
    parentRoadId: baseMain.parentRoadId ?? baseMain.id,
    name,
    presetId: 'ramp',
    speedLimit: designSpeedKmh,
    controls: geom.controls,
    travelDirection: 'forward',
    lanes: 1,
    laneWidth: 3.75,
    medianType: 'none',
    medianWidth: 0,
    bikeWidth: 0,
    sidewalkWidth: 0,
    nameRanges: [],
    speedRanges: [],
    elevationKeys: [],
    status: frozen ? 'confirmed' : 'draft',
    accessControlled: true,
    mainServiceGroupId: groupId,
    locked: frozen,
    ...(hasElevModel
      ? {
        elevationModel: {
          schemaVersion: 1 as const,
          structure: geom.structure === 'tunnel' ? 'tunnel' : geom.structure === 'elevated' ? 'elevated' : 'ground',
          referenceHeight: 0,
          anchors: geom.anchors,
        },
      }
      : {}),
    structureRanges: [{
      id: planId('structure'),
      start: 0,
      end: 1,
      structure: geom.structure,
      relativeHeight: Number(Math.max(...geom.anchors.map(a => a.height), geom.deltaHeightM, 0).toFixed(2)),
      locked: frozen,
    }],
  };
}

function checkRampSpaceObstacles(
  project: CityProject,
  fromPt: Point,
  toPt: Point,
  _mainId: string,
  _svcId: string,
  ignoreGroupId?: string,
): string | undefined {
  for (const j of project.junctions) {
    if (j.mainServiceGroupId && j.mainServiceGroupId === ignoreGroupId) continue;
    const nearStart = Math.hypot(j.point.x - fromPt.x, j.point.z - fromPt.z) < j.radius + 5;
    const nearEnd = Math.hypot(j.point.x - toPt.x, j.point.z - toPt.z) < j.radius + 5;
    if (nearStart || nearEnd) {
      return `连接点紧邻已有路口（${j.id}）`;
    }
  }
  return undefined;
}

interface PlannedSideRamps {
  side: 'left' | 'right';
  mainRoad: RoadPath;
  serviceRoad: RoadPath;
  mainFlowDir: 1 | -1;
  svcFlowDir: 1 | -1;
  offMainT: number;
  offSvcT: number;
  onSvcT: number;
  onMainT: number;
  offGeom: ReturnType<typeof buildRampCurvePoints>;
  onGeom: ReturnType<typeof buildRampCurvePoints>;
  shiftUsedMeters: number;
}

function planCompactSideRamps(
  project: CityProject,
  side: 'left' | 'right',
  mainRoad: RoadPath,
  serviceRoad: RoadPath,
  mainFlowDir: 1 | -1,
  svcFlowDir: 1 | -1,
  anchorPoint: Point,
  std: MainServiceRampStandards,
): { ok: true; plan: PlannedSideRamps } | { ok: false; reason: string } {
  const mainNear = nearestT(mainRoad, anchorPoint);
  const svcNear = nearestT(serviceRoad, anchorPoint);
  const mainSampleLen = planarRoadSample(mainRoad).length;
  const svcSampleLen = planarRoadSample(serviceRoad).length;

  const lateralW = Math.max(8, Math.hypot(mainNear.point.x - svcNear.point.x, mainNear.point.z - svcNear.point.z));
  const yMain0 = atWorld(project, mainRoad, mainNear.t).y;
  const ySvc0 = atWorld(project, serviceRoad, svcNear.t).y;
  const deltaH = Math.abs(yMain0 - ySvc0);

  const lHoriz = Math.max(48, Math.sqrt(lateralW * 5.0 * std.minHorizRadiusMeters));
  const lVertIdeal = deltaH <= 0.15 ? 0 : (1.875 * deltaH) / (std.maxGradePct / 100);
  const lVertCompact = deltaH <= 0.15 ? 0 : (1.875 * deltaH) / (std.hardMaxGradePct / 100);
  const lStart = Math.ceil(Math.max(lHoriz, lVertIdeal) / 5) * 5;
  const lCompact = Math.ceil(Math.max(lHoriz, lVertCompact) / 5) * 5;
  const lengthCandidates = [...new Set([lStart, lCompact, Math.ceil(lStart * 1.15 / 5) * 5])];
  const gapCandidates = [...new Set([std.minGapBetweenRampsMeters, Math.min(std.minGapBetweenRampsMeters, 14)])];
  const shifts = [0, 25, -25, 55, -55, 90, -90, 130, -130, 180, -180];
  const endMargin = 8;

  let lastFailure = '';
  for (const lenTry of lengthCandidates) {
    for (const gap of gapCandidates) {
      for (const shift of shifts) {
        const sOffMain = stationFromSignedOffset(mainRoad, mainNear.t, shift - gap / 2 - lenTry, mainFlowDir);
        const sOffSvc = stationFromSignedOffset(serviceRoad, svcNear.t, shift - gap / 2, svcFlowDir);
        const sOnSvc = stationFromSignedOffset(serviceRoad, svcNear.t, shift + gap / 2, svcFlowDir);
        const sOnMain = stationFromSignedOffset(mainRoad, mainNear.t, shift + gap / 2 + lenTry, mainFlowDir);

        const inBounds = [
          [sOffMain, mainSampleLen],
          [sOnMain, mainSampleLen],
          [sOffSvc, svcSampleLen],
          [sOnSvc, svcSampleLen],
        ] as const;
        if (inBounds.some(([st, L]) => st.clamped || st.rawDist < endMargin || st.rawDist > L - endMargin)) {
          lastFailure = `${side === 'left' ? '左侧' : '右侧'}可用道路长度不足（需 ${Math.round(lenTry * 2 + gap + endMargin * 2)} m 纵距，当前主线/辅路局部可用范围不足）`;
          continue;
        }

        const offGeom = buildRampCurvePoints(project, mainRoad, sOffMain.t, mainFlowDir, serviceRoad, sOffSvc.t, svcFlowDir);
        const onGeom = buildRampCurvePoints(project, serviceRoad, sOnSvc.t, svcFlowDir, mainRoad, sOnMain.t, mainFlowDir);

        if (offGeom.maxGradePct > std.hardMaxGradePct || onGeom.maxGradePct > std.hardMaxGradePct) {
          const peak = Math.max(offGeom.maxGradePct, onGeom.maxGradePct);
          lastFailure = `${side === 'left' ? '左侧' : '右侧'}纵坡计算值 ${peak.toFixed(1)}% 超过极限允许纵坡 ${std.hardMaxGradePct.toFixed(1)}%（高差 ${deltaH.toFixed(1)} m）`;
          continue;
        }

        const offConflict = checkRampSpaceObstacles(project, offGeom.controls[0]!, offGeom.controls.at(-1)!, mainRoad.id, serviceRoad.id);
        const onConflict = checkRampSpaceObstacles(project, onGeom.controls[0]!, onGeom.controls.at(-1)!, mainRoad.id, serviceRoad.id);
        if (offConflict || onConflict) {
          lastFailure = `${side === 'left' ? '左侧' : '右侧'}空间受限：${offConflict ?? onConflict}`;
          continue;
        }

        return {
          ok: true,
          plan: {
            side,
            mainRoad,
            serviceRoad,
            mainFlowDir,
            svcFlowDir,
            offMainT: sOffMain.t,
            offSvcT: sOffSvc.t,
            onSvcT: sOnSvc.t,
            onMainT: sOnMain.t,
            offGeom,
            onGeom,
            shiftUsedMeters: shift,
          },
        };
      }
    }
  }

  return { ok: false, reason: lastFailure || `${side === 'left' ? '左侧' : '右侧'}无法同时满足空间与纵坡约束，请调整连接位置或转交 Agent 设计。` };
}

function tuneMergeDivergeJunctions(project: CityProject, touchedIds: ReadonlySet<string>, groupId: string, freeze: boolean): string[] {
  const jIds: string[] = [];
  for (const j of project.junctions) {
    const belongs = j.roadIds.some(id => touchedIds.has(id))
      && project.connections.some(c =>
        c.mainServiceGroupId === groupId
        && (j.roadIds.includes(c.fromRoadId) || j.roadIds.includes(c.toRoadId)),
      );
    if (!belongs) continue;
    j.signalized = false;
    j.note = '主辅路分合流节点：受主辅路连接工程约束，取消人行横道和停止线。';
    j.source = 'manual';
    j.mainServiceGroupId = groupId;
    if (freeze) j.locked = true;
    project.signals = project.signals.filter(s => s.junctionId !== j.id);
    project.markings = project.markings.filter(m => m.junctionId !== j.id || !['stop-line', 'crosswalk'].includes(m.kind));
    jIds.push(j.id);
  }
  return jIds;
}

function executeRampBuildOnCandidate(
  candidate: CityProject,
  target: MainServiceResolvedTarget,
  freeze: boolean,
): { group: MainServiceConnectionGroup; roadIds: string[]; notices: string[] } {
  const { forwardMain, reverseMain, leftService, rightService, standards, anchorPoint, clickedRoad, anchorT } = target;
  const fNear = nearestT(forwardMain, anchorPoint);
  const fTan = flowUnitTangent(forwardMain, fNear.t);
  const revMainTan = target.divided
    ? flowUnitTangent(reverseMain, nearestT(reverseMain, anchorPoint).t)
    : { x: -fTan.x, y: 0, z: -fTan.z };
  const rightMainFlowDir: 1 | -1 = target.divided ? flowSignOf(forwardMain) : 1;
  const leftMainFlowDir: 1 | -1 = target.divided ? flowSignOf(reverseMain) : -1;
  const rightSvcFlowDir = effectiveFlowSign(rightService, fTan, nearestT(rightService, anchorPoint).t);
  const leftSvcFlowDir = effectiveFlowSign(leftService, revMainTan, nearestT(leftService, anchorPoint).t);

  const rightPlanRes = planCompactSideRamps(candidate, 'right', forwardMain, rightService, rightMainFlowDir, rightSvcFlowDir, anchorPoint, standards);
  if (!rightPlanRes.ok) throw new Error(rightPlanRes.reason);
  const leftPlanRes = planCompactSideRamps(candidate, 'left', reverseMain, leftService, leftMainFlowDir, leftSvcFlowDir, anchorPoint, standards);
  if (!leftPlanRes.ok) throw new Error(leftPlanRes.reason);

  const rightPlan = rightPlanRes.plan;
  const leftPlan = leftPlanRes.plan;
  const groupId = planId('msc');
  const corridor = corridorForMain(candidate, forwardMain);

  const rampSpecs: MainServiceRampSpec[] = [];
  const generatedRoadIds: string[] = [];
  const connectionIds: string[] = [];
  const touchedForSync = new Set<string>([forwardMain.id, reverseMain.id, rightService.id, leftService.id]);

  // Split mainlines & service roads cleanly, then attach all 4 ramps
  const sameUndividedMain = forwardMain.id === reverseMain.id;
  const splitMainMap = new Map<string, { parts: RoadPath[]; intervals: Array<[number, number]>; flowSign: 1 | -1 }>();
  if (sameUndividedMain) {
    const mainLen = Math.max(1, planarRoadSample(forwardMain).length);
    const snapTol = Math.max(1e-3, 3 / mainLen);
    const cleanedMainTs = deduplicateSplitTs([rightPlan.offMainT, rightPlan.onMainT, leftPlan.offMainT, leftPlan.onMainT], snapTol);
    const snapToClean = (v: number) => cleanedMainTs.reduce((best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best), v);
    rightPlan.offMainT = snapToClean(rightPlan.offMainT);
    rightPlan.onMainT = snapToClean(rightPlan.onMainT);
    leftPlan.offMainT = snapToClean(leftPlan.offMainT);
    leftPlan.onMainT = snapToClean(leftPlan.onMainT);

    const intervals: Array<[number, number]> = [];
    let p = 0;
    for (const t of cleanedMainTs) { intervals.push([p, t]); p = t; }
    intervals.push([p, 1]);
    const parts = splitMultiPreservingAssociations(candidate, forwardMain, cleanedMainTs, snapTol);
    splitMainMap.set(forwardMain.id, { parts, intervals, flowSign: 1 });
    for (const pt of parts) touchedForSync.add(pt.id);
  } else {
    for (const [m, plan] of [[forwardMain, rightPlan], [reverseMain, leftPlan]] as const) {
      const mLen = Math.max(1, planarRoadSample(m).length);
      const snapTol = Math.max(1e-3, 3 / mLen);
      const cleanedTs = deduplicateSplitTs([plan.offMainT, plan.onMainT], snapTol);
      const intervals: Array<[number, number]> = [];
      let p = 0;
      for (const t of cleanedTs) { intervals.push([p, t]); p = t; }
      intervals.push([p, 1]);
      const parts = splitMultiPreservingAssociations(candidate, m, cleanedTs, snapTol);
      splitMainMap.set(m.id, { parts, intervals, flowSign: flowSignOf(m) });
      for (const pt of parts) touchedForSync.add(pt.id);
    }
  }

  const splitSvcMap = new Map<string, { parts: RoadPath[]; intervals: Array<[number, number]>; flowSign: 1 | -1 }>();
  for (const [s, plan] of [[rightService, rightPlan], [leftService, leftPlan]] as const) {
    const sLen = Math.max(1, planarRoadSample(s).length);
    const snapTol = Math.max(1e-3, 3 / sLen);
    const cleanedTs = deduplicateSplitTs([plan.offSvcT, plan.onSvcT], snapTol);
    const intervals: Array<[number, number]> = [];
    let p = 0;
    for (const t of cleanedTs) { intervals.push([p, t]); p = t; }
    intervals.push([p, 1]);
    const parts = splitMultiPreservingAssociations(candidate, s, cleanedTs, snapTol);
    splitSvcMap.set(s.id, { parts, intervals, flowSign: plan.svcFlowDir });
    for (const pt of parts) touchedForSync.add(pt.id);
  }

  for (const plan of [rightPlan, leftPlan]) {
    const sideLabel = plan.side === 'right' ? '右侧' : '左侧';
    const mainSplit = splitMainMap.get(plan.mainRoad.id)!;
    const svcSplit = splitSvcMap.get(plan.serviceRoad.id)!;
    const mainDir: 1 | -1 = plan.mainFlowDir;
    const svcDir = plan.svcFlowDir;
    const mainOuterLane = Math.max(0, laneCountOf(plan.mainRoad) - 1);
    const svcInnerLane = 0;

    // 1) Exit ramp: Main -> Service
    const offRamp = makeRampRoad(
      plan.mainRoad,
      `${plan.mainRoad.name} ${sideLabel}驶出匝道`,
      standards.designSpeedKmh,
      plan.offGeom,
      groupId,
      freeze,
    );
    candidate.roads.push(offRamp);
    generatedRoadIds.push(offRamp.id);
    touchedForSync.add(offRamp.id);

    const offMainPort = buildContinuityBetweenParts(mainSplit.parts, plan.offMainT, mainSplit.intervals, true, mainDir);
    const offSvcPort = buildContinuityBetweenParts(svcSplit.parts, plan.offSvcT, svcSplit.intervals, false, svcDir);
    const connOffA: RoadConnection = {
      id: planId('connection'),
      fromRoadId: offMainPort.road.id,
      fromEnd: offMainPort.end,
      toRoadId: offRamp.id,
      toEnd: 'start',
      explicit: true,
      kind: 'diverge',
      laneMap: [{ fromLane: mainOuterLane, toLane: 0 }],
      mainServiceGroupId: groupId,
      locked: freeze,
    };
    const connOffB: RoadConnection = {
      id: planId('connection'),
      fromRoadId: offRamp.id,
      fromEnd: 'end',
      toRoadId: offSvcPort.road.id,
      toEnd: offSvcPort.end,
      explicit: true,
      kind: 'merge',
      laneMap: [{ fromLane: 0, toLane: svcInnerLane }],
      mainServiceGroupId: groupId,
      locked: freeze,
    };
    candidate.connections.push(connOffA, connOffB);
    connectionIds.push(connOffA.id, connOffB.id);
    rampSpecs.push({
      id: planId('msramp'),
      side: plan.side,
      directionRole: 'main-to-service',
      rampRoadId: offRamp.id,
      mainRoadId: offMainPort.road.id,
      serviceRoadId: offSvcPort.road.id,
      mainT: plan.offMainT,
      serviceT: plan.offSvcT,
      mainPoint: { ...plan.offGeom.controls[0]! },
      servicePoint: { ...plan.offGeom.controls.at(-1)! },
      lengthMeters: Number(plan.offGeom.lengthMeters.toFixed(1)),
      maxGradePct: plan.offGeom.maxGradePct,
      deltaHeightMeters: Number(plan.offGeom.deltaHeightM.toFixed(2)),
      lanes: 1,
      structure: plan.offGeom.structure,
    });

    // 2) Entry ramp: Service -> Main
    const onRamp = makeRampRoad(
      plan.mainRoad,
      `${plan.mainRoad.name} ${sideLabel}驶入匝道`,
      standards.designSpeedKmh,
      plan.onGeom,
      groupId,
      freeze,
    );
    candidate.roads.push(onRamp);
    generatedRoadIds.push(onRamp.id);
    touchedForSync.add(onRamp.id);

    const onSvcPort = buildContinuityBetweenParts(svcSplit.parts, plan.onSvcT, svcSplit.intervals, true, svcDir);
    const onMainPort = buildContinuityBetweenParts(mainSplit.parts, plan.onMainT, mainSplit.intervals, false, mainDir);
    const connOnA: RoadConnection = {
      id: planId('connection'),
      fromRoadId: onSvcPort.road.id,
      fromEnd: onSvcPort.end,
      toRoadId: onRamp.id,
      toEnd: 'start',
      explicit: true,
      kind: 'diverge',
      laneMap: [{ fromLane: svcInnerLane, toLane: 0 }],
      mainServiceGroupId: groupId,
      locked: freeze,
    };
    const connOnB: RoadConnection = {
      id: planId('connection'),
      fromRoadId: onRamp.id,
      fromEnd: 'end',
      toRoadId: onMainPort.road.id,
      toEnd: onMainPort.end,
      explicit: true,
      kind: 'merge',
      laneMap: [{ fromLane: 0, toLane: mainOuterLane }],
      mainServiceGroupId: groupId,
      locked: freeze,
    };
    candidate.connections.push(connOnA, connOnB);
    connectionIds.push(connOnA.id, connOnB.id);
    rampSpecs.push({
      id: planId('msramp'),
      side: plan.side,
      directionRole: 'service-to-main',
      rampRoadId: onRamp.id,
      mainRoadId: onMainPort.road.id,
      serviceRoadId: onSvcPort.road.id,
      mainT: plan.onMainT,
      serviceT: plan.onSvcT,
      mainPoint: { ...plan.onGeom.controls.at(-1)! },
      servicePoint: { ...plan.onGeom.controls[0]! },
      lengthMeters: Number(plan.onGeom.lengthMeters.toFixed(1)),
      maxGradePct: plan.onGeom.maxGradePct,
      deltaHeightMeters: Number(plan.onGeom.deltaHeightM.toFixed(2)),
      lanes: 1,
      structure: plan.onGeom.structure,
    });
  }

  corridor.roadIds = [...new Set([...corridor.roadIds, ...touchedForSync])];
  corridor.routes.push({ id: planId('route'), kind: 'ramp', roadIds: [...generatedRoadIds] });

  rebuildLocalEngineering(candidate, touchedForSync, true);
  // Keep vertical crossings between elevated ramps & ground roads resolved
  for (const cr of candidate.crossings) {
    if (!touchedForSync.has(cr.roadA) && !touchedForSync.has(cr.roadB)) continue;
    const ra = candidate.roads.find(r => r.id === cr.roadA);
    const rb = candidate.roads.find(r => r.id === cr.roadB);
    if (!ra || !rb) continue;
    const ya = atWorld(candidate, ra, cr.tA).y;
    const yb = atWorld(candidate, rb, cr.tB).y;
    const diff = ya - yb;
    if (Math.abs(diff) >= 1.2) {
      cr.elevationResolved = true;
      cr.decision = 'separate';
      cr.clearance = Math.abs(diff);
      cr.relation = diff > 0 ? 'a-over' : 'b-over';
      cr.kind = 'overpass';
    }
  }
  const junctionIds = tuneMergeDivergeJunctions(candidate, touchedForSync, groupId, freeze);
  ensureRoadNames(candidate);

  const structureIds = (candidate.roadStructures ?? [])
    .filter(u => generatedRoadIds.includes(u.roadId))
    .map(u => { if (freeze) u.locked = true; return u.id; });
  const maxRampGrade = Math.max(...rampSpecs.map(r => r.maxGradePct), 0);
  const deltaLeft = Math.max(...rampSpecs.filter(r => r.side === 'left').map(r => Math.abs(r.deltaHeightMeters)), 0);
  const deltaRight = Math.max(...rampSpecs.filter(r => r.side === 'right').map(r => Math.abs(r.deltaHeightMeters)), 0);
  const footprintLen = Math.round(Math.max(rightPlan.offGeom.lengthMeters + rightPlan.onGeom.lengthMeters, leftPlan.offGeom.lengthMeters + leftPlan.onGeom.lengthMeters) + standards.minGapBetweenRampsMeters);

  const effectiveLimitPct = maxRampGrade > standards.maxGradePct ? standards.hardMaxGradePct : standards.maxGradePct;
  const group: MainServiceConnectionGroup = {
    id: groupId,
    corridorId: corridor.id,
    name: `${clickedRoad.name} 主辅路匝道连接`,
    form: 'ramp',
    status: freeze ? 'frozen' : 'preview',
    frozen: freeze,
    anchorMainRoadId: clickedRoad.id,
    anchorT,
    anchorPoint: { ...anchorPoint },
    primaryMainRoadId: forwardMain.id,
    counterpartMainRoadId: reverseMain.id !== forwardMain.id ? reverseMain.id : undefined,
    leftServiceRoadId: leftService.id,
    rightServiceRoadId: rightService.id,
    generatedRoadIds,
    involvedRoadIds: [...touchedForSync],
    connectionIds,
    junctionIds,
    structureIds,
    associationIds: (candidate.roadAssociations ?? [])
      .filter(a => a.kind === 'service' && (touchedForSync.has(a.sourceRoadId) || touchedForSync.has(a.targetRoadId)))
      .map(a => a.id),
    ramps: rampSpecs,
    designMetrics: {
      maxGradePct: Number(maxRampGrade.toFixed(2)),
      maxSlopeLimitPct: effectiveLimitPct,
      minVerticalCurveMeters: standards.minVerticalCurveMeters,
      totalFootprintLengthMeters: footprintLen,
      elevationDeltaLeftM: Number(deltaLeft.toFixed(2)),
      elevationDeltaRightM: Number(deltaRight.toFixed(2)),
      compactnessNotes: [
        `先出后进不交叉布设 · 四条匝道间距 ${standards.minGapBetweenRampsMeters}m`,
        `设计时速 ${standards.designSpeedKmh} km/h · 最大纵坡 ${maxRampGrade.toFixed(1)}% / 限制 ${effectiveLimitPct.toFixed(1)}%`,
      ],
    },
    planningIntent: { mode: freeze ? 'fixed' : 'agent_design', source: 'user' },
    createdAt: new Date().toISOString(),
    ...(freeze ? { frozenAt: new Date().toISOString() } : {}),
  };

  candidate.mainServiceConnections ??= [];
  candidate.mainServiceConnections.push(group);
  return {
    group,
    roadIds: [...touchedForSync],
    notices: [
      `已自动生成完整 4 条主辅路连接匝道（左右双侧各 1 条驶出 + 1 条驶入），最大纵坡 ${maxRampGrade.toFixed(1)}%。`,
    ],
  };
}

function applySegmentVerticalProfile(
  project: CityProject,
  seg: RoadPath,
  sourceRef: RoadPath,
  worldY0: number,
  worldY1: number,
  ctrlY0: number,
  ctrlY1: number,
  freeze: boolean,
): number {
  const sample = planarRoadSample(seg);
  const segLen = Math.max(1, sample.length);
  const p0 = pointOnRoadAt(seg, 0);
  const p1 = pointOnRoadAt(seg, 1);
  const ter0 = terrainHeightAt(project, p0);
  const ter1 = terrainHeightAt(project, p1);
  const rel0 = worldY0 - ter0;
  const rel1 = worldY1 - ter1;
  const deltaY = worldY1 - worldY0;
  const useControlYDirectly = !sourceRef.elevationModel
    && !seg.elevationModel
    && Math.abs(project.terrainBaseElevation ?? 0) <= 0.05
    && Math.abs(atWorld(project, sourceRef, 0).y - sourceRef.controls[0]!.y) <= 0.1;

  const cumDist = [0];
  for (let i = 1; i < seg.controls.length; i++) {
    cumDist.push(cumDist[i - 1]! + Math.hypot(seg.controls[i]!.x - seg.controls[i - 1]!.x, seg.controls[i]!.z - seg.controls[i - 1]!.z));
  }
  const cTotal = Math.max(1e-6, cumDist.at(-1)!);
  seg.controls = seg.controls.map((pt, i) => {
    const v = evaluateVerticalCurve(cumDist[i]! / cTotal);
    const y = useControlYDirectly ? mix(worldY0, worldY1, v) : mix(ctrlY0, ctrlY1, v);
    return { ...pt, y: Number(y.toFixed(3)) };
  });

  seg.elevationKeys = [];
  if (project.roadStructures) {
    project.roadStructures = project.roadStructures.filter(u => u.roadId !== seg.id);
  }
  const structure: RoadStructure = Math.max(rel0, rel1) > 1.2 ? 'elevated' : Math.min(rel0, rel1) < -1.2 ? 'tunnel' : 'ground';
  if (useControlYDirectly) {
    delete seg.elevationModel;
  } else {
    seg.elevationModel = {
      schemaVersion: 1,
      structure: structure === 'tunnel' ? 'tunnel' : structure === 'elevated' ? 'elevated' : 'ground',
      referenceHeight: 0,
      anchors: [
        { id: planId('anchor'), t: 0, height: Number(rel0.toFixed(3)) },
        { id: planId('anchor'), t: 1, height: Number(rel1.toFixed(3)) },
      ],
    };
  }
  seg.structureRanges = [{
    id: planId('structure'),
    start: 0,
    end: 1,
    structure,
    relativeHeight: Number((structure === 'tunnel' ? Math.min(rel0, rel1) : Math.max(rel0, rel1, 0)).toFixed(2)),
    locked: freeze,
  }];
  return peakVerticalCurveGradePct(deltaY, segLen);
}

function makeFlatOrSlopedTransitionRoad(
  _project: CityProject,
  baseMain: RoadPath,
  name: string,
  presetId: RoadPath['presetId'],
  lanes: number,
  laneW: number,
  speedLimit: number,
  geom: ReturnType<typeof buildRampCurvePoints>,
  groupId: string,
  freeze: boolean,
  intent: string,
): RoadPath {
  return {
    id: planId('road'),
    parentRoadId: baseMain.parentRoadId ?? baseMain.id,
    roadNameId: baseMain.roadNameId,
    name,
    presetId,
    speedLimit,
    controls: geom.controls,
    travelDirection: 'forward',
    lanes,
    laneWidth: laneW,
    medianType: 'none',
    medianWidth: 0,
    bikeWidth: 0,
    sidewalkWidth: 0,
    nameRanges: [],
    speedRanges: [],
    elevationKeys: [],
    accessControlled: true,
    mainServiceGroupId: groupId,
    intent,
    status: freeze ? 'confirmed' : 'draft',
    locked: freeze,
    ...(geom.anchors.length
      ? { elevationModel: { schemaVersion: 1, structure: geom.structure === 'tunnel' ? 'tunnel' : geom.structure === 'elevated' ? 'elevated' : 'ground', referenceHeight: 0, anchors: geom.anchors } }
      : {}),
    structureRanges: [{ id: planId('structure'), start: 0, end: 1, structure: geom.structure, relativeHeight: 0, locked: freeze }],
  };
}

function splitServicePartsPreservingAssociations(
  candidate: CityProject,
  svc: RoadPath,
  ts: [number, number],
): RoadPath[] {
  const sorted = [...ts].sort((a, b) => a - b);
  const savedSvcAssocs = (candidate.roadAssociations ?? []).filter(a => a.sourceRoadId === svc.id || a.targetRoadId === svc.id);
  const svcParts = retainRoadParts(candidate, svc, [[0, sorted[0]!], [sorted[1]!, 1]], false);
  if (savedSvcAssocs.length && svcParts.length) {
    candidate.roadAssociations ??= [];
    for (const assoc of savedSvcAssocs) {
      if (assoc.targetRoadId === svc.id) {
        for (const part of svcParts) {
          candidate.roadAssociations.push({
            ...assoc,
            id: planId('association'),
            targetRoadId: part.id,
            follow: false,
            targetGeometry: roadGeometrySignature(part),
          });
        }
      }
    }
  }
  return svcParts;
}

function executeUndividedSharedBuildOnCandidate(
  candidate: CityProject,
  target: MainServiceResolvedTarget,
  freeze: boolean,
): { group: MainServiceConnectionGroup; roadIds: string[]; notices: string[] } {
  const { forwardMain: main, leftService, rightService, standards, anchorPoint, clickedRoad, anchorT } = target;
  const corridor = corridorForMain(candidate, main);
  const groupId = planId('msc');

  const mainNear = nearestT(main, anchorPoint);
  const fTan = flowUnitTangent(main, mainNear.t);
  const revTan = { x: -fTan.x, y: 0, z: -fTan.z };
  const rightSvcNear = nearestT(rightService, anchorPoint);
  const leftSvcNear = nearestT(leftService, anchorPoint);
  const rightSvcDir = effectiveFlowSign(rightService, fTan, rightSvcNear.t);
  const leftSvcDir = effectiveFlowSign(leftService, revTan, leftSvcNear.t);

  const yMain = atWorld(candidate, main, mainNear.t).y;
  const yRightSvc = atWorld(candidate, rightService, rightSvcNear.t).y;
  const yLeftSvc = atWorld(candidate, leftService, leftSvcNear.t).y;
  const sideDiff = Math.abs(yRightSvc - yLeftSvc);
  if (sideDiff > 1.2) {
    throw new Error(`左右两侧辅路自身高差 ${sideDiff.toFixed(1)} m，无法在同一平面构成主辅路同高汇合段。`);
  }
  const ySvcTarget = (yRightSvc + yLeftSvc) / 2;
  const deltaH = Math.abs(yMain - ySvcTarget);

  const vertPreferred = deltaH <= 0.25 ? 0 : Math.max(45, Math.ceil(((1.875 * deltaH) / (Math.min(standards.maxGradePct, 7.0) / 100)) / 5) * 5);
  const vertCompact = deltaH <= 0.25 ? 0 : Math.max(40, Math.ceil(((1.875 * deltaH) / (standards.hardMaxGradePct / 100)) / 5) * 5);
  const sizeOptions = [
    { shared: standards.sharedLengthMeters, taper: standards.sharedTransitionMeters, lVert: vertPreferred },
    { shared: Math.min(standards.sharedLengthMeters, 80), taper: Math.min(standards.sharedTransitionMeters, 45), lVert: vertCompact },
  ];
  const shifts = [0, 25, -25, 55, -55, 90, -90, 130, -130];

  type Layout = {
    sharedLen: number;
    taperLen: number;
    lVert: number;
    mDropStart?: ReturnType<typeof stationFromSignedOffset>;
    mSharedStart: ReturnType<typeof stationFromSignedOffset>;
    mSharedEnd: ReturnType<typeof stationFromSignedOffset>;
    mClimbEnd?: ReturnType<typeof stationFromSignedOffset>;
    rMergeStart: ReturnType<typeof stationFromSignedOffset>;
    rDivergeEnd: ReturnType<typeof stationFromSignedOffset>;
    lMergeStart: ReturnType<typeof stationFromSignedOffset>;
    lDivergeEnd: ReturnType<typeof stationFromSignedOffset>;
  };

  let chosen: Layout | undefined;
  let lastErr = '';
  for (const opt of sizeOptions) {
    for (const shift of shifts) {
      const halfShared = opt.shared / 2;
      const mSharedStart = stationFromSignedOffset(main, mainNear.t, shift - halfShared, 1);
      const mSharedEnd = stationFromSignedOffset(main, mainNear.t, shift + halfShared, 1);
      const mDropStart = opt.lVert > 0 ? stationFromSignedOffset(main, mainNear.t, shift - halfShared - opt.lVert, 1) : undefined;
      const mClimbEnd = opt.lVert > 0 ? stationFromSignedOffset(main, mainNear.t, shift + halfShared + opt.lVert, 1) : undefined;

      // Project shared endpoints onto left/right service roads so merge/diverge align cleanly alongside mainline
      const rMidNear = nearestT(rightService, mSharedStart.point);
      const rEndNear = nearestT(rightService, mSharedEnd.point);
      const rMergeStart = stationFromSignedOffset(rightService, rMidNear.t, -opt.taper, rightSvcDir);
      const rDivergeEnd = stationFromSignedOffset(rightService, rEndNear.t, opt.taper, rightSvcDir);

      // Left service flows opposite mainline (+1) -> upstream is near mSharedEnd, downstream is near mSharedStart
      const lUpNear = nearestT(leftService, mSharedEnd.point);
      const lDownNear = nearestT(leftService, mSharedStart.point);
      const lMergeStart = stationFromSignedOffset(leftService, lUpNear.t, -opt.taper, leftSvcDir);
      const lDivergeEnd = stationFromSignedOffset(leftService, lDownNear.t, opt.taper, leftSvcDir);

      const requiredStations = [
        mSharedStart, mSharedEnd,
        ...(mDropStart && mClimbEnd ? [mDropStart, mClimbEnd] : []),
        rMergeStart, rDivergeEnd, lMergeStart, lDivergeEnd,
      ];
      if (requiredStations.some(st => st.clamped || st.rawDist < 8 || st.rawDist > st.length - 8)) {
        lastErr = `可用连续路段不足（主线升降+汇合共用共需约 ${Math.round(opt.shared + opt.lVert * 2 + 16)} m）`;
        continue;
      }

      const endPts = requiredStations.map(st => st.point);
      const hitJunc = candidate.junctions.find(j => endPts.some(p => Math.hypot(j.point.x - p.x, j.point.z - p.z) < j.radius + 5));
      if (hitJunc) {
        lastErr = `同高过渡段端头紧邻已有路口（${hitJunc.id}）`;
        continue;
      }

      chosen = {
        sharedLen: opt.shared,
        taperLen: opt.taper,
        lVert: opt.lVert,
        mDropStart,
        mSharedStart,
        mSharedEnd,
        mClimbEnd,
        rMergeStart,
        rDivergeEnd,
        lMergeStart,
        lDivergeEnd,
      };
      break;
    }
    if (chosen) break;
  }

  if (!chosen) {
    throw new Error(lastErr || '无法找到足够连续空间完成主线回落至辅路同高汇合-共用-回升原高度工程，请更换连接位置。');
  }

  const hasVert = chosen.lVert > 0 && Boolean(chosen.mDropStart && chosen.mClimbEnd);
  const yDropStart = hasVert ? atWorld(candidate, main, chosen.mDropStart!.t).y : yMain;
  const yClimbEnd = hasVert ? atWorld(candidate, main, chosen.mClimbEnd!.t).y : yMain;
  const svcCtrlY = (rightService.controls[0]!.y + leftService.controls[0]!.y) / 2;

  const mainRanges: Array<[number, number]> = hasVert
    ? [
      [0, chosen.mDropStart!.t],
      [chosen.mDropStart!.t, chosen.mSharedStart.t],
      [chosen.mSharedStart.t, chosen.mSharedEnd.t],
      [chosen.mSharedEnd.t, chosen.mClimbEnd!.t],
      [chosen.mClimbEnd!.t, 1],
    ]
    : [
      [0, chosen.mSharedStart.t],
      [chosen.mSharedStart.t, chosen.mSharedEnd.t],
      [chosen.mSharedEnd.t, 1],
    ];
  const mainParts = retainRoadParts(candidate, main, mainRanges, false);
  if (mainParts.length !== mainRanges.length) {
    throw new Error('单幅主线拆分同高过渡区段失败。');
  }

  const beforeMain = mainParts[0]!;
  const mainDrop = hasVert ? mainParts[1]! : undefined;
  const sharedCenter = hasVert ? mainParts[2]! : mainParts[1]!;
  const mainClimb = hasVert ? mainParts[3]! : undefined;
  const afterMain = mainParts.at(-1)!;

  let peakVertGrade = 0.5;
  if (mainDrop) {
    const g = applySegmentVerticalProfile(
      candidate, mainDrop, main, yDropStart, ySvcTarget, mainDrop.controls[0]!.y, svcCtrlY, freeze,
    );
    peakVertGrade = Math.max(peakVertGrade, g);
    mainDrop.mainServiceGroupId = groupId;
    mainDrop.status = freeze ? 'confirmed' : 'draft';
    if (freeze) mainDrop.locked = true;
    mainDrop.intent = '主线降坡过渡段（回落至辅路同高）';
  }
  if (mainClimb) {
    const g = applySegmentVerticalProfile(
      candidate, mainClimb, main, ySvcTarget, yClimbEnd, svcCtrlY, mainClimb.controls.at(-1)!.y, freeze,
    );
    peakVertGrade = Math.max(peakVertGrade, g);
    mainClimb.mainServiceGroupId = groupId;
    mainClimb.status = freeze ? 'confirmed' : 'draft';
    if (freeze) mainClimb.locked = true;
    mainClimb.intent = '主线升坡过渡段（回升至原高度）';
  }

  const mainLanes = laneCountOf(main);
  const rightSvcLanes = laneCountOf(rightService);
  const leftSvcLanes = laneCountOf(leftService);
  const sharedLanes = mainLanes + rightSvcLanes + leftSvcLanes;

  applySegmentVerticalProfile(candidate, sharedCenter, main, ySvcTarget, ySvcTarget, svcCtrlY, svcCtrlY, freeze);
  sharedCenter.lanes = sharedLanes;
  sharedCenter.travelDirection = 'two-way';
  sharedCenter.speedLimit = Math.max(50, Math.min(main.speedLimit || 80, (rightService.speedLimit || 40) + 20));
  sharedCenter.sectionSpecs = [];
  sharedCenter.mainServiceGroupId = groupId;
  sharedCenter.status = freeze ? 'confirmed' : 'draft';
  if (freeze) sharedCenter.locked = true;
  sharedCenter.intent = '主线-双侧辅路同高汇合共用区段（回落同高后共用再回升）';

  const rParts = splitServicePartsPreservingAssociations(candidate, rightService, [chosen.rMergeStart.t, chosen.rDivergeEnd.t]);
  const lParts = splitServicePartsPreservingAssociations(candidate, leftService, [chosen.lMergeStart.t, chosen.lDivergeEnd.t]);
  if (rParts.length !== 2 || lParts.length !== 2) {
    throw new Error('双侧辅路拆分页头尾汇合/分离段失败。');
  }

  const rUpstream = rightSvcDir > 0 ? rParts[0]! : rParts[1]!;
  const rDownstream = rightSvcDir > 0 ? rParts[1]! : rParts[0]!;
  const rUpEnd: 'start' | 'end' = rightSvcDir > 0 ? 'end' : 'start';
  const rDownEnd: 'start' | 'end' = rightSvcDir > 0 ? 'start' : 'end';

  const lUpstream = leftSvcDir > 0 ? lParts[0]! : lParts[1]!;
  const lDownstream = leftSvcDir > 0 ? lParts[1]! : lParts[0]!;
  const lUpEnd: 'start' | 'end' = leftSvcDir > 0 ? 'end' : 'start';
  const lDownEnd: 'start' | 'end' = leftSvcDir > 0 ? 'start' : 'end';

  // Smooth lane width tapers on all 4 service approaches
  const addApproachTaper = (svcSeg: RoadPath, dirSign: 1 | -1, atArrivalEnd: boolean) => {
    const len = Math.max(10, planarRoadSample(svcSeg).length);
    svcSeg.sectionSpecs ??= [];
    const nearEnd = (dirSign > 0) === atArrivalEnd;
    svcSeg.sectionSpecs.push({
      id: planId('lane-transition'),
      start: nearEnd ? 0.7 : 0,
      end: nearEnd ? 1 : 0.3,
      presetId: svcSeg.presetId,
      lanes: Math.max(laneCountOf(svcSeg), Math.ceil(sharedLanes / 2)),
      transitionLength: Math.min(45, len * 0.25),
    });
  };
  addApproachTaper(rUpstream, rightSvcDir, true);
  addApproachTaper(rDownstream, rightSvcDir, false);
  addApproachTaper(lUpstream, leftSvcDir, true);
  addApproachTaper(lDownstream, leftSvcDir, false);

  const rightMergeGeom = buildRampCurvePoints(candidate, rUpstream, rUpEnd === 'start' ? 0 : 1, rightSvcDir, sharedCenter, 0, 1);
  const rightDivergeGeom = buildRampCurvePoints(candidate, sharedCenter, 1, 1, rDownstream, rDownEnd === 'start' ? 0 : 1, rightSvcDir);
  const leftMergeGeom = buildRampCurvePoints(candidate, lUpstream, lUpEnd === 'start' ? 0 : 1, leftSvcDir, sharedCenter, 1, -1);
  const leftDivergeGeom = buildRampCurvePoints(candidate, sharedCenter, 0, -1, lDownstream, lDownEnd === 'start' ? 0 : 1, leftSvcDir);

  const rightMergeRoad = makeFlatOrSlopedTransitionRoad(
    candidate, main, `${rightService.name} 右侧同高汇合段`, rightService.presetId,
    rightSvcLanes, laneWidthOf(rightService), Math.max(40, rightService.speedLimit || 40),
    rightMergeGeom, groupId, freeze, '主辅路同高汇合段（右侧辅路汇入）',
  );
  const rightDivergeRoad = makeFlatOrSlopedTransitionRoad(
    candidate, main, `${rightService.name} 右侧同高分离段`, rightService.presetId,
    rightSvcLanes, laneWidthOf(rightService), Math.max(40, rightService.speedLimit || 40),
    rightDivergeGeom, groupId, freeze, '主辅路同高分离段（右侧辅路分出）',
  );
  const leftMergeRoad = makeFlatOrSlopedTransitionRoad(
    candidate, main, `${leftService.name} 左侧同高汇合段`, leftService.presetId,
    leftSvcLanes, laneWidthOf(leftService), Math.max(40, leftService.speedLimit || 40),
    leftMergeGeom, groupId, freeze, '主辅路同高汇合段（左侧辅路汇入）',
  );
  const leftDivergeRoad = makeFlatOrSlopedTransitionRoad(
    candidate, main, `${leftService.name} 左侧同高分离段`, leftService.presetId,
    leftSvcLanes, laneWidthOf(leftService), Math.max(40, leftService.speedLimit || 40),
    leftDivergeGeom, groupId, freeze, '主辅路同高分离段（左侧辅路分出）',
  );
  candidate.roads.push(rightMergeRoad, rightDivergeRoad, leftMergeRoad, leftDivergeRoad);

  const mainInLanes = Array.from({ length: mainLanes }, (_, i) => ({ fromLane: i, toLane: i }));
  const rSvcLaneMapIn = Array.from({ length: rightSvcLanes }, (_, i) => ({ fromLane: i, toLane: mainLanes + i }));
  const rSvcLaneMapOut = Array.from({ length: rightSvcLanes }, (_, i) => ({ fromLane: mainLanes + i, toLane: i }));
  const lSvcLaneMapIn = Array.from({ length: leftSvcLanes }, (_, i) => ({ fromLane: i, toLane: mainLanes + rightSvcLanes + i }));
  const lSvcLaneMapOut = Array.from({ length: leftSvcLanes }, (_, i) => ({ fromLane: mainLanes + rightSvcLanes + i, toLane: i }));

  const conns: RoadConnection[] = [
    ...(mainDrop && mainClimb
      ? [
        { id: planId('connection'), fromRoadId: beforeMain.id, fromEnd: 'end' as const, toRoadId: mainDrop.id, toEnd: 'start' as const, explicit: true, kind: 'connect' as const, laneMap: mainInLanes, mainServiceGroupId: groupId, locked: freeze },
        { id: planId('connection'), fromRoadId: mainDrop.id, fromEnd: 'end' as const, toRoadId: sharedCenter.id, toEnd: 'start' as const, explicit: true, kind: 'connect' as const, laneMap: mainInLanes, mainServiceGroupId: groupId, locked: freeze },
        { id: planId('connection'), fromRoadId: sharedCenter.id, fromEnd: 'end' as const, toRoadId: mainClimb.id, toEnd: 'start' as const, explicit: true, kind: 'connect' as const, laneMap: mainInLanes, mainServiceGroupId: groupId, locked: freeze },
        { id: planId('connection'), fromRoadId: mainClimb.id, fromEnd: 'end' as const, toRoadId: afterMain.id, toEnd: 'start' as const, explicit: true, kind: 'connect' as const, laneMap: mainInLanes, mainServiceGroupId: groupId, locked: freeze },
      ]
      : [
        { id: planId('connection'), fromRoadId: beforeMain.id, fromEnd: 'end' as const, toRoadId: sharedCenter.id, toEnd: 'start' as const, explicit: true, kind: 'connect' as const, laneMap: mainInLanes, mainServiceGroupId: groupId, locked: freeze },
        { id: planId('connection'), fromRoadId: sharedCenter.id, fromEnd: 'end' as const, toRoadId: afterMain.id, toEnd: 'start' as const, explicit: true, kind: 'connect' as const, laneMap: mainInLanes, mainServiceGroupId: groupId, locked: freeze },
      ]),
    // Right side merge -> shared -> diverge
    { id: planId('connection'), fromRoadId: rUpstream.id, fromEnd: rUpEnd, toRoadId: rightMergeRoad.id, toEnd: 'start', explicit: true, kind: 'shared-entry', laneMap: rSvcLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
    { id: planId('connection'), fromRoadId: rightMergeRoad.id, fromEnd: 'end', toRoadId: sharedCenter.id, toEnd: 'start', explicit: true, kind: 'shared-entry', laneMap: rSvcLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
    { id: planId('connection'), fromRoadId: sharedCenter.id, fromEnd: 'end', toRoadId: rightDivergeRoad.id, toEnd: 'start', explicit: true, kind: 'shared-exit', laneMap: rSvcLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
    { id: planId('connection'), fromRoadId: rightDivergeRoad.id, fromEnd: 'end', toRoadId: rDownstream.id, toEnd: rDownEnd, explicit: true, kind: 'shared-exit', laneMap: rSvcLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
    // Left side merge -> shared (reverse lane side) -> diverge
    { id: planId('connection'), fromRoadId: lUpstream.id, fromEnd: lUpEnd, toRoadId: leftMergeRoad.id, toEnd: 'start', explicit: true, kind: 'shared-entry', laneMap: lSvcLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
    { id: planId('connection'), fromRoadId: leftMergeRoad.id, fromEnd: 'end', toRoadId: sharedCenter.id, toEnd: 'end', explicit: true, kind: 'shared-entry', laneMap: lSvcLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
    { id: planId('connection'), fromRoadId: sharedCenter.id, fromEnd: 'start', toRoadId: leftDivergeRoad.id, toEnd: 'start', explicit: true, kind: 'shared-exit', laneMap: lSvcLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
    { id: planId('connection'), fromRoadId: leftDivergeRoad.id, fromEnd: 'end', toRoadId: lDownstream.id, toEnd: lDownEnd, explicit: true, kind: 'shared-exit', laneMap: lSvcLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
  ];
  candidate.connections.push(...conns);
  const connectionIds = conns.map(c => c.id);

  let mainRoute = corridor.routes.find(r => r.kind === 'main' && r.roadIds.includes(main.id));
  const newMainRouteIds = mainParts.map(p => p.id);
  if (!mainRoute) {
    mainRoute = { id: planId('route'), kind: 'main', roadIds: newMainRouteIds };
    corridor.routes.push(mainRoute);
  } else {
    mainRoute.roadIds = newMainRouteIds;
  }
  let rSvcRoute = corridor.routes.find(r => r.kind === 'service' && r.roadIds.includes(rightService.id));
  const rSvcIds = [rUpstream.id, rightMergeRoad.id, sharedCenter.id, rightDivergeRoad.id, rDownstream.id];
  if (!rSvcRoute) {
    rSvcRoute = { id: planId('route'), kind: 'service', roadIds: rSvcIds };
    corridor.routes.push(rSvcRoute);
  } else {
    rSvcRoute.roadIds = rSvcIds;
  }
  let lSvcRoute = corridor.routes.find(r => r.kind === 'service' && r.roadIds.includes(leftService.id));
  const lSvcIds = [lUpstream.id, leftMergeRoad.id, sharedCenter.id, leftDivergeRoad.id, lDownstream.id];
  if (!lSvcRoute) {
    lSvcRoute = { id: planId('route'), kind: 'service', roadIds: lSvcIds };
    corridor.routes.push(lSvcRoute);
  } else {
    lSvcRoute.roadIds = lSvcIds;
  }
  corridor.sharedSections.push({
    id: planId('shared'),
    roadId: sharedCenter.id,
    routeIds: [mainRoute.id, rSvcRoute.id, lSvcRoute.id],
  });

  const generatedRoadIds = [
    ...(mainDrop ? [mainDrop.id] : []),
    sharedCenter.id,
    ...(mainClimb ? [mainClimb.id] : []),
    rightMergeRoad.id,
    rightDivergeRoad.id,
    leftMergeRoad.id,
    leftDivergeRoad.id,
  ];
  const touchedForSync = new Set<string>([
    main.id, rightService.id, leftService.id,
    ...mainParts.map(p => p.id),
    ...rParts.map(p => p.id),
    ...lParts.map(p => p.id),
    ...generatedRoadIds,
  ]);
  corridor.roadIds = [...new Set([...corridor.roadIds, ...touchedForSync])];

  rebuildLocalEngineering(candidate, touchedForSync, true);
  const junctionIds = tuneMergeDivergeJunctions(candidate, touchedForSync, groupId, freeze);
  ensureRoadNames(candidate);

  const structureIds = (candidate.roadStructures ?? [])
    .filter(u => generatedRoadIds.includes(u.roadId))
    .map(u => { if (freeze) u.locked = true; return u.id; });

  const sharedSides: MainServiceSharedSideSpec[] = [
    {
      side: 'right',
      mainRoadId: sharedCenter.id,
      serviceRoadId: rightService.id,
      sharedRoadId: sharedCenter.id,
      entryTransitionRoadId: rightMergeRoad.id,
      exitTransitionRoadId: rightDivergeRoad.id,
      mergePoint: { ...atWorld(candidate, sharedCenter, 0) },
      divergePoint: { ...atWorld(candidate, sharedCenter, 1) },
      sharedLengthMeters: Number(planarRoadSample(sharedCenter).length.toFixed(1)),
      transitionLengthMeters: chosen.taperLen,
      sharedLanes,
    },
    {
      side: 'left',
      mainRoadId: sharedCenter.id,
      serviceRoadId: leftService.id,
      sharedRoadId: sharedCenter.id,
      entryTransitionRoadId: leftMergeRoad.id,
      exitTransitionRoadId: leftDivergeRoad.id,
      mergePoint: { ...atWorld(candidate, sharedCenter, 1) },
      divergePoint: { ...atWorld(candidate, sharedCenter, 0) },
      sharedLengthMeters: Number(planarRoadSample(sharedCenter).length.toFixed(1)),
      transitionLengthMeters: chosen.taperLen,
      sharedLanes,
    },
  ];

  const footprintLen = Math.round(chosen.sharedLen + chosen.lVert * 2);
  const maxLimit = peakVertGrade > standards.maxGradePct ? standards.hardMaxGradePct : standards.maxGradePct;
  const group: MainServiceConnectionGroup = {
    id: groupId,
    corridorId: corridor.id,
    name: `${clickedRoad.name} 主辅路同高汇合连接`,
    form: 'shared',
    status: freeze ? 'frozen' : 'preview',
    frozen: freeze,
    anchorMainRoadId: clickedRoad.id,
    anchorT,
    anchorPoint: { ...anchorPoint },
    primaryMainRoadId: main.id,
    leftServiceRoadId: leftService.id,
    rightServiceRoadId: rightService.id,
    generatedRoadIds,
    involvedRoadIds: [...touchedForSync],
    connectionIds,
    junctionIds,
    structureIds,
    associationIds: (candidate.roadAssociations ?? [])
      .filter(a => a.kind === 'service' && (touchedForSync.has(a.sourceRoadId) || touchedForSync.has(a.targetRoadId)))
      .map(a => a.id),
    ramps: [],
    sharedSides,
    designMetrics: {
      maxGradePct: Number(peakVertGrade.toFixed(2)),
      maxSlopeLimitPct: maxLimit,
      minVerticalCurveMeters: standards.minVerticalCurveMeters,
      totalFootprintLengthMeters: footprintLen,
      elevationDeltaLeftM: Number(Math.abs(yMain - yLeftSvc).toFixed(2)),
      elevationDeltaRightM: Number(Math.abs(yMain - yRightSvc).toFixed(2)),
      compactnessNotes: [
        deltaH > 0.25
          ? `主线由 ${yMain.toFixed(1)}m 回落至辅路同高 ${ySvcTarget.toFixed(1)}m（渐变 ${chosen.lVert}m，纵坡 ${peakVertGrade.toFixed(1)}%）汇合共用 ${Math.round(chosen.sharedLen)}m 后回升原高度`
          : `同平面主线与双侧辅路汇合共用 ${Math.round(chosen.sharedLen)}m 后分离`,
        '双侧辅路保留独立道路身份，双向通行方向与车道数自动过渡',
      ],
    },
    planningIntent: { mode: freeze ? 'fixed' : 'agent_design', source: 'user' },
    createdAt: new Date().toISOString(),
    ...(freeze ? { frozenAt: new Date().toISOString() } : {}),
  };
  candidate.mainServiceConnections ??= [];
  candidate.mainServiceConnections.push(group);

  return {
    group,
    roadIds: [...touchedForSync],
    notices: [
      deltaH > 0.25
        ? `已生成单幅主线回落至辅路同高（${yMain.toFixed(1)}m → ${ySvcTarget.toFixed(1)}m）并与左右双侧辅路汇合-共用-分离-主线回升结构。`
        : '已生成单幅主线与左右双侧辅路同高汇合-共用-分离结构，辅路保留独立身份。',
    ],
  };
}

function executeSharedBuildOnCandidate(
  candidate: CityProject,
  target: MainServiceResolvedTarget,
  freeze: boolean,
): { group: MainServiceConnectionGroup; roadIds: string[]; notices: string[] } {
  if (!target.divided || target.forwardMain.id === target.reverseMain.id) {
    return executeUndividedSharedBuildOnCandidate(candidate, target, freeze);
  }
  const { forwardMain, reverseMain, leftService, rightService, standards, anchorPoint, clickedRoad, anchorT } = target;
  const corridor = corridorForMain(candidate, forwardMain);
  const groupId = planId('msc');

  const fTan = flowUnitTangent(forwardMain, nearestT(forwardMain, anchorPoint).t);
  const revMainTan = flowUnitTangent(reverseMain, nearestT(reverseMain, anchorPoint).t);

  const sidePlans: Array<{
    side: 'left' | 'right';
    main: RoadPath;
    svc: RoadPath;
    mainDir: 1 | -1;
    svcDir: 1 | -1;
    lVert: number;
    mDropStart?: ReturnType<typeof stationFromSignedOffset>;
    mTransA: ReturnType<typeof stationFromSignedOffset>;
    mTransB: ReturnType<typeof stationFromSignedOffset>;
    mClimbEnd?: ReturnType<typeof stationFromSignedOffset>;
    sMerge: ReturnType<typeof stationFromSignedOffset>;
    sDiverge: ReturnType<typeof stationFromSignedOffset>;
    yMain: number;
    ySvc: number;
  }> = [];

  for (const [side, main, svc, refTan] of [
    ['right', forwardMain, rightService, fTan],
    ['left', reverseMain, leftService, revMainTan],
  ] as const) {
    const mainNear = nearestT(main, anchorPoint);
    const svcNear = nearestT(svc, anchorPoint);
    const mainDir = flowSignOf(main);
    const svcDir = effectiveFlowSign(svc, refTan, svcNear.t);

    const yMain = atWorld(candidate, main, mainNear.t).y;
    const ySvc = atWorld(candidate, svc, svcNear.t).y;
    const diff = Math.abs(yMain - ySvc);
    const lVert = diff <= 0.6 ? 0 : Math.max(40, Math.ceil(((1.875 * diff) / (standards.maxGradePct / 100)) / 5) * 5);

    const halfShared = standards.sharedLengthMeters / 2;
    const transLen = standards.sharedTransitionMeters;
    const mDropStart = lVert > 0 ? stationFromSignedOffset(main, mainNear.t, -(halfShared + transLen + lVert), mainDir) : undefined;
    const mTransA = stationFromSignedOffset(main, mainNear.t, -(halfShared + transLen), mainDir);
    const mTransB = stationFromSignedOffset(main, mainNear.t, halfShared + transLen, mainDir);
    const mClimbEnd = lVert > 0 ? stationFromSignedOffset(main, mainNear.t, halfShared + transLen + lVert, mainDir) : undefined;
    const sMerge = stationFromSignedOffset(svc, svcNear.t, -halfShared, svcDir);
    const sDiverge = stationFromSignedOffset(svc, svcNear.t, halfShared, svcDir);

    const checks = [
      ...(mDropStart && mClimbEnd ? [mDropStart, mClimbEnd] : []),
      mTransA, mTransB, sMerge, sDiverge,
    ];
    if (checks.some(st => st.clamped || st.rawDist < 8 || st.rawDist > st.length - 8)) {
      throw new Error(`${side === 'left' ? '左侧' : '右侧'}可用连续路段不足（同高合流-共用-分离${lVert > 0 ? '含主线升降段' : ''}需要约 ${Math.round(standards.sharedLengthMeters + (transLen + lVert) * 2 + 16)} m 连续空间）。`);
    }
    sidePlans.push({ side, main, svc, mainDir, svcDir, lVert, mDropStart, mTransA, mTransB, mClimbEnd, sMerge, sDiverge, yMain, ySvc });
  }

  const generatedRoadIds: string[] = [];
  const connectionIds: string[] = [];
  const sharedSides: MainServiceSharedSideSpec[] = [];
  const touchedForSync = new Set<string>([forwardMain.id, reverseMain.id, leftService.id, rightService.id]);
  let maxGradeSeen = 0.5;

  for (const sp of sidePlans) {
    const sideLabel = sp.side === 'right' ? '右侧' : '左侧';
    const mainDir = sp.mainDir;
    const svcDir = sp.svcDir;

    const svcTs = [sp.sMerge.t, sp.sDiverge.t].sort((a, b) => a - b);
    const savedSvcAssocs = (candidate.roadAssociations ?? []).filter(a => a.sourceRoadId === sp.svc.id || a.targetRoadId === sp.svc.id);
    const svcParts = retainRoadParts(candidate, sp.svc, [[0, svcTs[0]!], [svcTs[0]!, svcTs[1]!], [svcTs[1]!, 1]], false);
    if (svcParts.length !== 3) throw new Error(`${sideLabel}辅路拆分共用区段失败。`);
    if (savedSvcAssocs.length) {
      candidate.roadAssociations ??= [];
      for (const assoc of savedSvcAssocs) {
        if (assoc.targetRoadId === sp.svc.id) {
          for (const part of svcParts) {
            candidate.roadAssociations.push({
              ...assoc,
              id: planId('association'),
              targetRoadId: part.id,
              follow: false,
              targetGeometry: roadGeometrySignature(part),
            });
          }
        }
      }
    }

    const shared = svcParts[1]!;
    const upstreamSvc = svcDir > 0 ? svcParts[0]! : svcParts[2]!;
    const downstreamSvc = svcDir > 0 ? svcParts[2]! : svcParts[0]!;
    const upstreamSvcEnd: 'start' | 'end' = svcDir > 0 ? 'end' : 'start';
    const downstreamSvcEnd: 'start' | 'end' = svcDir > 0 ? 'start' : 'end';
    const sharedEntryEnd: 'start' | 'end' = svcDir > 0 ? 'start' : 'end';
    const sharedExitEnd: 'start' | 'end' = svcDir > 0 ? 'end' : 'start';

    const svcCtrlY = sp.svc.controls[0]!.y;
    const hasVert = sp.lVert > 0 && Boolean(sp.mDropStart && sp.mClimbEnd);
    let beforeMain: RoadPath;
    let mainDrop: RoadPath | undefined;
    let mainClimb: RoadPath | undefined;
    let afterMain: RoadPath;
    let mainParts: RoadPath[];

    if (hasVert) {
      const dropTs = mainDir > 0
        ? [sp.mDropStart!.t, sp.mTransA.t, sp.mTransB.t, sp.mClimbEnd!.t]
        : [sp.mClimbEnd!.t, sp.mTransB.t, sp.mTransA.t, sp.mDropStart!.t];
      mainParts = retainRoadParts(candidate, sp.main, [[0, dropTs[0]!], [dropTs[0]!, dropTs[1]!], [dropTs[2]!, dropTs[3]!], [dropTs[3]!, 1]], false);
      if (mainParts.length !== 4) throw new Error(`${sideLabel}主线拆分页头尾升降段失败。`);
      beforeMain = mainDir > 0 ? mainParts[0]! : mainParts[3]!;
      mainDrop = mainDir > 0 ? mainParts[1]! : mainParts[2]!;
      mainClimb = mainDir > 0 ? mainParts[2]! : mainParts[1]!;
      afterMain = mainDir > 0 ? mainParts[3]! : mainParts[0]!;

      const y0Drop = mainDir > 0 ? sp.yMain : sp.ySvc;
      const y1Drop = mainDir > 0 ? sp.ySvc : sp.yMain;
      const c0Drop = mainDir > 0 ? mainDrop.controls[0]!.y : svcCtrlY;
      const c1Drop = mainDir > 0 ? svcCtrlY : mainDrop.controls.at(-1)!.y;
      maxGradeSeen = Math.max(maxGradeSeen, applySegmentVerticalProfile(candidate, mainDrop, sp.main, y0Drop, y1Drop, c0Drop, c1Drop, freeze));
      mainDrop.mainServiceGroupId = groupId;
      mainDrop.intent = `主线${sideLabel}降坡段（回落至辅路同高）`;

      const y0Climb = mainDir > 0 ? sp.ySvc : sp.yMain;
      const y1Climb = mainDir > 0 ? sp.yMain : sp.ySvc;
      const c0Climb = mainDir > 0 ? svcCtrlY : mainClimb.controls[0]!.y;
      const c1Climb = mainDir > 0 ? mainClimb.controls.at(-1)!.y : svcCtrlY;
      maxGradeSeen = Math.max(maxGradeSeen, applySegmentVerticalProfile(candidate, mainClimb, sp.main, y0Climb, y1Climb, c0Climb, c1Climb, freeze));
      mainClimb.mainServiceGroupId = groupId;
      mainClimb.intent = `主线${sideLabel}升坡段（回升至原高度）`;
    } else {
      const mainTs = [sp.mTransA.t, sp.mTransB.t].sort((a, b) => a - b);
      mainParts = retainRoadParts(candidate, sp.main, [[0, mainTs[0]!], [mainTs[1]!, 1]], false);
      if (mainParts.length !== 2) throw new Error(`${sideLabel}主线拆分页头尾段失败。`);
      beforeMain = mainDir > 0 ? mainParts[0]! : mainParts[1]!;
      afterMain = mainDir > 0 ? mainParts[1]! : mainParts[0]!;
    }
    const beforeMainEnd: 'start' | 'end' = mainDir > 0 ? 'end' : 'start';
    const afterMainEnd: 'start' | 'end' = mainDir > 0 ? 'start' : 'end';

    const mainLanes = laneCountOf(sp.main);
    const svcLanes = laneCountOf(sp.svc);
    const sharedLanes = mainLanes + svcLanes;

    shared.lanes = sharedLanes;
    shared.speedLimit = Math.max(40, Math.min(60, sp.svc.speedLimit || 40));
    shared.sectionSpecs = [];
    shared.intent = '主辅路同高共用区段：保留辅路独立身份，由主线与辅路共同通行后再分离。';
    shared.mainServiceGroupId = groupId;
    shared.status = freeze ? 'confirmed' : 'draft';
    if (freeze) shared.locked = true;

    const upstreamLen = Math.max(10, planarRoadSample(upstreamSvc).length);
    const downstreamLen = Math.max(10, planarRoadSample(downstreamSvc).length);
    upstreamSvc.sectionSpecs ??= [];
    upstreamSvc.sectionSpecs.push({
      id: planId('lane-transition'),
      start: svcDir > 0 ? 0.72 : 0,
      end: svcDir > 0 ? 1 : 0.28,
      presetId: upstreamSvc.presetId,
      lanes: sharedLanes,
      transitionLength: Math.min(45, upstreamLen * 0.25),
    });
    downstreamSvc.sectionSpecs ??= [];
    downstreamSvc.sectionSpecs.push({
      id: planId('lane-transition'),
      start: svcDir > 0 ? 0 : 0.72,
      end: svcDir > 0 ? 0.28 : 1,
      presetId: downstreamSvc.presetId,
      lanes: sharedLanes,
      transitionLength: Math.min(45, downstreamLen * 0.25),
    });

    const feedRoad = mainDrop ?? beforeMain;
    const feedEnd = beforeMainEnd;
    const receiveRoad = mainClimb ?? afterMain;
    const receiveEnd = afterMainEnd;

    const entryGeom = buildRampCurvePoints(candidate, feedRoad, feedEnd === 'start' ? 0 : 1, mainDir, shared, sharedEntryEnd === 'start' ? 0 : 1, svcDir);
    const exitGeom = buildRampCurvePoints(candidate, shared, sharedExitEnd === 'start' ? 0 : 1, svcDir, receiveRoad, receiveEnd === 'start' ? 0 : 1, mainDir);

    const entryRoad = makeFlatOrSlopedTransitionRoad(
      candidate, sp.main, `${sp.main.name} ${sideLabel}同高汇合段`, sp.main.presetId,
      mainLanes, laneWidthOf(sp.main), Math.max(50, sp.main.speedLimit - 10),
      entryGeom, groupId, freeze, '主辅路同高汇合段',
    );
    const exitRoad = makeFlatOrSlopedTransitionRoad(
      candidate, sp.main, `${sp.main.name} ${sideLabel}同高分离段`, sp.main.presetId,
      mainLanes, laneWidthOf(sp.main), Math.max(50, sp.main.speedLimit - 10),
      exitGeom, groupId, freeze, '主辅路同高分离段',
    );
    candidate.roads.push(entryRoad, exitRoad);

    const mainLaneMapIn = Array.from({ length: mainLanes }, (_, i) => ({ fromLane: i, toLane: i }));
    const svcLaneMapIn = Array.from({ length: svcLanes }, (_, i) => ({ fromLane: i, toLane: mainLanes + i }));
    const mainLaneMapOut = Array.from({ length: mainLanes }, (_, i) => ({ fromLane: i, toLane: i }));
    const svcLaneMapOut = Array.from({ length: svcLanes }, (_, i) => ({ fromLane: mainLanes + i, toLane: i }));

    const conns: RoadConnection[] = [
      ...(mainDrop && mainClimb
        ? [
          { id: planId('connection'), fromRoadId: beforeMain.id, fromEnd: beforeMainEnd, toRoadId: mainDrop.id, toEnd: afterMainEnd, explicit: true, kind: 'connect' as const, laneMap: mainLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
          { id: planId('connection'), fromRoadId: mainClimb.id, fromEnd: beforeMainEnd, toRoadId: afterMain.id, toEnd: afterMainEnd, explicit: true, kind: 'connect' as const, laneMap: mainLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
        ]
        : []),
      { id: planId('connection'), fromRoadId: feedRoad.id, fromEnd: feedEnd, toRoadId: entryRoad.id, toEnd: 'start', explicit: true, kind: 'connect', laneMap: mainLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
      { id: planId('connection'), fromRoadId: entryRoad.id, fromEnd: 'end', toRoadId: shared.id, toEnd: sharedEntryEnd, explicit: true, kind: 'shared-entry', laneMap: mainLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
      { id: planId('connection'), fromRoadId: upstreamSvc.id, fromEnd: upstreamSvcEnd, toRoadId: shared.id, toEnd: sharedEntryEnd, explicit: true, kind: 'shared-entry', laneMap: svcLaneMapIn, mainServiceGroupId: groupId, locked: freeze },
      { id: planId('connection'), fromRoadId: shared.id, fromEnd: sharedExitEnd, toRoadId: downstreamSvc.id, toEnd: downstreamSvcEnd, explicit: true, kind: 'shared-exit', laneMap: svcLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
      { id: planId('connection'), fromRoadId: shared.id, fromEnd: sharedExitEnd, toRoadId: exitRoad.id, toEnd: 'start', explicit: true, kind: 'shared-exit', laneMap: mainLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
      { id: planId('connection'), fromRoadId: exitRoad.id, fromEnd: 'end', toRoadId: receiveRoad.id, toEnd: receiveEnd, explicit: true, kind: 'connect', laneMap: mainLaneMapOut, mainServiceGroupId: groupId, locked: freeze },
    ];
    candidate.connections.push(...conns);
    connectionIds.push(...conns.map(c => c.id));

    const mainRoute = corridor.routes.find(r => r.kind === 'main' && r.roadIds.includes(sp.main.id));
    if (mainRoute) {
      mainRoute.roadIds = mainDrop && mainClimb
        ? [beforeMain.id, mainDrop.id, entryRoad.id, shared.id, exitRoad.id, mainClimb.id, afterMain.id]
        : [beforeMain.id, entryRoad.id, shared.id, exitRoad.id, afterMain.id];
    }
    let svcRoute = corridor.routes.find(r => r.kind === 'service' && r.roadIds.includes(sp.svc.id));
    if (!svcRoute) {
      svcRoute = { id: planId('route'), kind: 'service', roadIds: svcParts.map(r => r.id) };
      corridor.routes.push(svcRoute);
    } else {
      svcRoute.roadIds = svcParts.map(r => r.id);
    }
    if (mainRoute) {
      corridor.sharedSections.push({ id: planId('shared'), roadId: shared.id, routeIds: [mainRoute.id, svcRoute.id] });
    }

    generatedRoadIds.push(shared.id, entryRoad.id, exitRoad.id, ...(mainDrop && mainClimb ? [mainDrop.id, mainClimb.id] : []));
    for (const r of [...mainParts, ...svcParts, entryRoad, exitRoad]) touchedForSync.add(r.id);

    sharedSides.push({
      side: sp.side,
      mainRoadId: sp.main.id,
      serviceRoadId: sp.svc.id,
      sharedRoadId: shared.id,
      entryTransitionRoadId: entryRoad.id,
      exitTransitionRoadId: exitRoad.id,
      mergePoint: { ...atWorld(candidate, shared, sharedEntryEnd === 'start' ? 0 : 1) },
      divergePoint: { ...atWorld(candidate, shared, sharedExitEnd === 'start' ? 0 : 1) },
      sharedLengthMeters: Number(planarRoadSample(shared).length.toFixed(1)),
      transitionLengthMeters: standards.sharedTransitionMeters,
      sharedLanes,
    });
  }

  corridor.roadIds = [...new Set([...corridor.roadIds, ...touchedForSync])];
  rebuildLocalEngineering(candidate, touchedForSync, true);
  const junctionIds = tuneMergeDivergeJunctions(candidate, touchedForSync, groupId, freeze);
  ensureRoadNames(candidate);

  const structureIds = (candidate.roadStructures ?? [])
    .filter(u => generatedRoadIds.includes(u.roadId))
    .map(u => { if (freeze) u.locked = true; return u.id; });

  const footprintVert = Math.max(...sidePlans.map(s => s.lVert), 0);
  const group: MainServiceConnectionGroup = {
    id: groupId,
    corridorId: corridor.id,
    name: `${clickedRoad.name} 双侧同高连接`,
    form: 'shared',
    status: freeze ? 'frozen' : 'preview',
    frozen: freeze,
    anchorMainRoadId: clickedRoad.id,
    anchorT,
    anchorPoint: { ...anchorPoint },
    primaryMainRoadId: forwardMain.id,
    counterpartMainRoadId: reverseMain.id,
    leftServiceRoadId: leftService.id,
    rightServiceRoadId: rightService.id,
    generatedRoadIds,
    involvedRoadIds: [...touchedForSync],
    connectionIds,
    junctionIds,
    structureIds,
    associationIds: (candidate.roadAssociations ?? [])
      .filter(a => a.kind === 'service' && (touchedForSync.has(a.sourceRoadId) || touchedForSync.has(a.targetRoadId)))
      .map(a => a.id),
    ramps: [],
    sharedSides,
    designMetrics: {
      maxGradePct: Number(maxGradeSeen.toFixed(2)),
      maxSlopeLimitPct: standards.maxGradePct,
      minVerticalCurveMeters: standards.minVerticalCurveMeters,
      totalFootprintLengthMeters: Math.round(standards.sharedLengthMeters + (standards.sharedTransitionMeters + footprintVert) * 2),
      elevationDeltaLeftM: Number(Math.abs(sidePlans[1]!.yMain - sidePlans[1]!.ySvc).toFixed(2)),
      elevationDeltaRightM: Number(Math.abs(sidePlans[0]!.yMain - sidePlans[0]!.ySvc).toFixed(2)),
      compactnessNotes: [
        `双侧同高汇合-共用-分离 · 共用段约 ${standards.sharedLengthMeters}m / 渐变引道 ${standards.sharedTransitionMeters}m`,
        `辅路保留独立道路身份，双向通行方向与车道数自动过渡`,
      ],
    },
    planningIntent: { mode: freeze ? 'fixed' : 'agent_design', source: 'user' },
    createdAt: new Date().toISOString(),
    ...(freeze ? { frozenAt: new Date().toISOString() } : {}),
  };
  candidate.mainServiceConnections ??= [];
  candidate.mainServiceConnections.push(group);

  return {
    group,
    roadIds: [...touchedForSync],
    notices: ['已自动生成左右双侧同高汇合、共用区段与重新分离结构，辅路保留独立身份与正确行驶方向。'],
  };
}

/** Generates a full isolated preview of a main-service connection without modifying `project`. */
export function previewMainServiceConnection(
  project: CityProject,
  mainRoadId: string,
  clickT: number,
  form: MainServiceConnectionForm,
): MainServiceGenerationOutcome {
  const resolved = resolveMainServiceCorridorTarget(project, mainRoadId, clickT);
  if (!resolved.ok) {
    return { ok: false, form, roadIds: [], notices: [], error: resolved.error, canDelegateAgent: true };
  }
  const t = resolved.target;
  const seedIds = new Set<string>([t.clickedRoad.id, t.forwardMain.id, t.reverseMain.id, t.leftService.id, t.rightService.id]);
  const candidate = cloneProjectForMainServiceOperation(project, seedIds);
  ensurePlanningCollections(candidate);

  try {
    const built = form === 'shared'
      ? executeSharedBuildOnCandidate(candidate, t, false)
      : executeRampBuildOnCandidate(candidate, t, false);
    return {
      ok: true,
      form,
      group: built.group,
      previewProject: candidate,
      target: t,
      roadIds: built.roadIds,
      notices: built.notices,
    };
  } catch (err) {
    return {
      ok: false,
      form,
      target: t,
      roadIds: [],
      notices: [],
      error: err instanceof Error ? err.message : String(err),
      canDelegateAgent: true,
    };
  }
}

/** Generates and optionally freezes a unified main-service connection engineering group atomically on `project`. */
export function buildMainServiceConnection(
  project: CityProject,
  mainRoadId: string,
  clickT: number,
  form: MainServiceConnectionForm,
  options: { freeze?: boolean } = {},
): MainServiceGenerationOutcome {
  const freeze = options.freeze !== false;
  const resolved = resolveMainServiceCorridorTarget(project, mainRoadId, clickT);
  if (!resolved.ok) {
    throw new Error(resolved.error);
  }
  const t = resolved.target;
  const seedIds = new Set<string>([t.clickedRoad.id, t.forwardMain.id, t.reverseMain.id, t.leftService.id, t.rightService.id]);
  const candidate = cloneProjectForMainServiceOperation(project, seedIds);
  ensurePlanningCollections(candidate);

  const built = form === 'shared'
    ? executeSharedBuildOnCandidate(candidate, t, freeze)
    : executeRampBuildOnCandidate(candidate, t, freeze);

  candidate.revision = project.revision + 1;
  candidate.updatedAt = new Date().toISOString();
  Object.assign(project, candidate);

  return {
    ok: true,
    form,
    group: built.group,
    target: t,
    roadIds: built.roadIds,
    notices: built.notices,
  };
}

/** Commits and immediately freezes a previously generated preview cleanly. */
export function commitAndFreezeMainServicePreview(
  project: CityProject,
  preview: MainServiceGenerationOutcome,
): MainServiceConnectionGroup {
  if (!preview.ok || !preview.previewProject || !preview.group) {
    throw new Error(preview.error || '当前预览无效，无法确认冻结。');
  }
  const committed = cloneProjectForMainServiceOperation(preview.previewProject, new Set(preview.group.involvedRoadIds));
  const grp = committed.mainServiceConnections?.find(g => g.id === preview.group!.id);
  if (!grp) throw new Error('预览连接工程组丢失。');
  freezeGroupEntities(committed, grp);
  committed.revision = project.revision + 1;
  committed.updatedAt = new Date().toISOString();
  Object.assign(project, committed);
  return grp;
}

function freezeGroupEntities(project: CityProject, grp: MainServiceConnectionGroup): void {
  grp.frozen = true;
  grp.status = 'frozen';
  grp.frozenAt ??= new Date().toISOString();
  grp.planningIntent = { mode: 'fixed', source: 'user' };
  const genSet = new Set(grp.generatedRoadIds);
  const connSet = new Set(grp.connectionIds);
  const jSet = new Set(grp.junctionIds);

  for (const r of project.roads) {
    if (genSet.has(r.id)) {
      r.locked = true;
      r.status = 'confirmed';
      r.mainServiceGroupId = grp.id;
      for (const sr of r.structureRanges ?? []) sr.locked = true;
    }
  }
  for (const c of project.connections) {
    if (connSet.has(c.id)) {
      c.locked = true;
      c.mainServiceGroupId = grp.id;
    }
  }
  for (const j of project.junctions) {
    if (jSet.has(j.id)) j.locked = true;
  }
  for (const u of project.roadStructures ?? []) {
    if (genSet.has(u.roadId)) u.locked = true;
  }
}

export function unfreezeMainServiceConnection(project: CityProject, groupId: string): MainServiceConnectionGroup {
  const grp = project.mainServiceConnections?.find(g => g.id === groupId);
  if (!grp) throw new Error('主辅路连接工程组不存在。');
  grp.frozen = false;
  if (grp.status === 'frozen') grp.status = 'preview';
  const genSet = new Set(grp.generatedRoadIds);
  const connSet = new Set(grp.connectionIds);
  const jSet = new Set(grp.junctionIds);
  for (const r of project.roads) {
    if (genSet.has(r.id)) {
      r.locked = false;
      for (const sr of r.structureRanges ?? []) sr.locked = false;
    }
  }
  for (const c of project.connections) {
    if (connSet.has(c.id)) c.locked = false;
  }
  for (const j of project.junctions) {
    if (jSet.has(j.id)) j.locked = false;
  }
  for (const u of project.roadStructures ?? []) {
    if (genSet.has(u.roadId)) u.locked = false;
  }
  return grp;
}

export function freezeMainServiceConnection(project: CityProject, groupId: string): MainServiceConnectionGroup {
  const grp = project.mainServiceConnections?.find(g => g.id === groupId);
  if (!grp) throw new Error('主辅路连接工程组不存在。');
  freezeGroupEntities(project, grp);
  reconcileMainServiceConnectionStates(project, new Set(grp.involvedRoadIds));
  return grp;
}

export function delegateMainServiceIntentToAgent(
  project: CityProject,
  mainRoadId: string,
  clickT: number,
  form: MainServiceConnectionForm,
  reason: string,
): MainServiceConnectionGroup {
  ensurePlanningCollections(project);
  const road = project.roads.find(r => r.id === mainRoadId);
  const pt = road ? atWorld(project, road, clickT) : { x: 0, y: 0, z: 0 };
  const grp: MainServiceConnectionGroup = {
    id: planId('msc'),
    corridorId: project.expresswayCorridors?.find(c => c.roadIds.includes(mainRoadId))?.id,
    name: `${road?.name ?? '快速路'} 待完善主辅路连接（Agent）`,
    form,
    status: 'agent-delegated',
    frozen: false,
    anchorMainRoadId: mainRoadId,
    anchorT: clickT,
    anchorPoint: pt,
    primaryMainRoadId: mainRoadId,
    generatedRoadIds: [],
    involvedRoadIds: road ? [road.id] : [],
    connectionIds: [],
    junctionIds: [],
    structureIds: [],
    associationIds: [],
    ramps: [],
    designMetrics: {
      maxGradePct: 0,
      maxSlopeLimitPct: road ? rampDesignStandards(road).maxGradePct : 5.5,
      minVerticalCurveMeters: road ? rampDesignStandards(road).minVerticalCurveMeters : 50,
      totalFootprintLengthMeters: 0,
      elevationDeltaLeftM: 0,
      elevationDeltaRightM: 0,
      compactnessNotes: [reason],
    },
    conflictReason: reason,
    agentDelegated: true,
    planningIntent: { mode: 'agent_design', source: 'user', note: reason },
    createdAt: new Date().toISOString(),
  };
  project.mainServiceConnections!.push(grp);
  return grp;
}

export function deleteMainServiceConnection(project: CityProject, groupId: string): boolean {
  const grp = project.mainServiceConnections?.find(g => g.id === groupId);
  if (!grp) return false;
  const genSet = new Set(grp.generatedRoadIds);
  const connSet = new Set(grp.connectionIds);
  const jSet = new Set(grp.junctionIds);
  const touched = new Set(grp.involvedRoadIds);

  project.mainServiceConnections = project.mainServiceConnections!.filter(g => g.id !== groupId);
  project.connections = project.connections.filter(c => !connSet.has(c.id) && !genSet.has(c.fromRoadId) && !genSet.has(c.toRoadId));
  project.roads = project.roads.filter(r => {
    if (!genSet.has(r.id)) return true;
    if (r.presetId === 'ramp') return false;
    if (grp.form === 'shared' && r.mainServiceGroupId === groupId && r.intent?.startsWith('主辅路同高') && !r.serviceRoad) return false;
    return true;
  });
  // If any generated road remains (e.g. upgraded shared section of service road), unlock & restore intent cleanly
  for (const r of project.roads) {
    if (genSet.has(r.id)) {
      r.locked = false;
      delete r.mainServiceGroupId;
      for (const sr of r.structureRanges ?? []) sr.locked = false;
    }
  }
  for (const c of project.expresswayCorridors ?? []) {
    c.roadIds = c.roadIds.filter(id => project.roads.some(r => r.id === id));
    c.routes = c.routes
      .map(rt => ({ ...rt, roadIds: rt.roadIds.filter(id => project.roads.some(r => r.id === id)) }))
      .filter(rt => rt.roadIds.length > 0);
    c.sharedSections = c.sharedSections.filter(ss => project.roads.some(r => r.id === ss.roadId));
  }
  project.junctions = project.junctions.filter(j => !jSet.has(j.id));
  project.markings = project.markings.filter(m => !m.roadId || project.roads.some(r => r.id === m.roadId));
  project.signals = project.signals.filter(s => project.roads.some(r => r.id === s.roadId));
  if (project.roadStructures) {
    project.roadStructures = project.roadStructures.filter(u => project.roads.some(r => r.id === u.roadId));
  }
  const liveTouched = new Set([...touched].filter(id => project.roads.some(r => r.id === id)));
  if (liveTouched.size) {
    rebuildLocalEngineering(project, liveTouched, true);
  }
  return true;
}

/**
 * Non-destructively checks all frozen main-service connection groups after ordinary road edits.
 * Never mutates, rebuilds, or deletes frozen geometry; sets `status = 'conflict'` with diagnostic details if invalidated.
 */
export function reconcileMainServiceConnectionStates(project: CityProject, affectedRoadIds?: ReadonlySet<string>): void {
  if (!project.mainServiceConnections?.length) return;
  const roadById = new Map(project.roads.map(r => [r.id, r]));
  const connById = new Map(project.connections.map(c => [c.id, c]));

  for (const grp of project.mainServiceConnections) {
    if (grp.agentDelegated || !grp.frozen) continue;
    if (affectedRoadIds && !grp.involvedRoadIds.some(id => affectedRoadIds.has(id)) && !grp.generatedRoadIds.some(id => affectedRoadIds.has(id))) {
      continue;
    }

    const issues: string[] = [];
    for (const rid of grp.generatedRoadIds) {
      if (!roadById.has(rid)) issues.push(`生成道路 ${rid} 已缺失`);
    }
    for (const cid of grp.connectionIds) {
      const conn = connById.get(cid);
      if (!conn) {
        issues.push(`拓扑连接 ${cid} 已缺失`);
        continue;
      }
      const a = roadById.get(conn.fromRoadId);
      const b = roadById.get(conn.toRoadId);
      if (!a || !b) {
        issues.push(`连接端点道路缺失`);
        continue;
      }
      const pa = atWorld(project, a, conn.fromEnd === 'start' ? 0 : 1);
      const pb = atWorld(project, b, conn.toEnd === 'start' ? 0 : 1);
      const gap = Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
      if (gap > 0.35) {
        issues.push(`「${a.name}」与「${b.name}」端点脱开 ${gap.toFixed(1)}m（可能因后续移动/调整高程导致）`);
      }
    }
    for (const rSpec of grp.ramps) {
      const rampRoad = roadById.get(rSpec.rampRoadId);
      if (rampRoad) {
        const g = maxGrade(project, rampRoad);
        if (g > grp.designMetrics.maxSlopeLimitPct + 1.5) {
          issues.push(`匝道「${rampRoad.name}」纵坡升至 ${g.toFixed(1)}%`);
        }
      }
    }

    if (issues.length) {
      grp.status = 'conflict';
      grp.conflictReason = issues.slice(0, 3).join('；');
    } else {
      grp.status = 'frozen';
      delete grp.conflictReason;
    }
  }
}

export function findFrozenMainServiceJunctionIds(project: CityProject): Set<string> {
  const out = new Set<string>();
  for (const grp of project.mainServiceConnections ?? []) {
    if (!grp.frozen) continue;
    for (const jid of grp.junctionIds) out.add(jid);
  }
  return out;
}

export function findFrozenMainServiceRoadIds(project: CityProject): Set<string> {
  const out = new Set<string>();
  for (const grp of project.mainServiceConnections ?? []) {
    if (!grp.frozen) continue;
    for (const rid of grp.generatedRoadIds) out.add(rid);
  }
  return out;
}
