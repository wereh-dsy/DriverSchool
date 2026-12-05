import { heightAt, nearestT, planarRoadSample, pointOnRoadAt, tangentAt } from './geometry';
import { isHighwayRoad } from './HighwayAndTollSystem';
import { refreshJunctionFacilities } from './JunctionBuilder';
import { planId } from './PlanningGeometry';
import { laneCountOf, laneWidthOf, medianWidthOf, roadWidth } from './presets';
import { compassBearingFromVector, roadDisplayName } from './RoadDirections';
import { isFullSpanBaseUnit, terrainHeightAt } from './RoadElevation';
import { roadSpecAt } from './RoadSpecifications';
import { recalculateRoadElevations, syncLegacyViewsFromUnifiedStructures } from './RoadStructures';
import type {
  CityProject, Junction, JunctionApproach, LaneConnection, LaneMovement, Movement, Point,
  RoadPath, Roundabout, RoundaboutApproach, RoundaboutCentralIslandPurpose,
  RoundaboutControlMode, RoundaboutMovement,
} from './types';

const TAU = Math.PI * 2;
const norm = (angle: number) => {
  let a = angle % TAU;
  if (a > Math.PI) a -= TAU;
  if (a <= -Math.PI) a += TAU;
  return a;
};
const forwardOf = (heading: number) => ({ x: Math.sin(heading), z: -Math.cos(heading) });
const rightOf = (heading: number) => ({ x: Math.cos(heading), z: Math.sin(heading) });

export const ROUNDABOUT_ISLAND_LABELS: Record<RoundaboutCentralIslandPurpose, string> = {
  standard: '普通中心岛',
  green: '绿化景观中心岛',
  landmark: '城市地标 / 雕塑',
  custom: '自定义设计意图',
};

export const ROUNDABOUT_CONTROL_LABELS: Record<RoundaboutControlMode, string> = {
  'unsignalized-yield': '无信号灯（进口让行 · 环内优先）',
  signalized: '信号灯控制环岛',
};

export function suggestedRingLanes(project: CityProject, roadIds: readonly string[]): number {
  const roads = project.roads.filter(r => roadIds.includes(r.id));
  if (!roads.length) return 1;
  const maxLanes = Math.max(...roads.map(r => laneCountOf(r)));
  const hasArterialOrHigher = roads.some(r => ['arterial', 'expressway'].includes(r.presetId));
  if (maxLanes >= 6) return 3;
  if (maxLanes >= 4 || hasArterialOrHigher) return 2;
  return 1;
}

function defaultRoundaboutEntryLaneMovements(count: number): LaneMovement[] {
  // Under RHT CCW roundabout rules, every entry lane enters the ring by turning right into the circulatory roadway.
  return Array.from({ length: Math.max(1, count) }, () => 'right');
}

export function isLegacyDefaultRoundaboutMovements(movements: readonly LaneMovement[] | undefined): boolean {
  if (!movements?.length) return false;
  if (movements.length === 1) return movements[0] === 'all';
  if (movements[0] !== 'left-straight' || movements[movements.length - 1] !== 'straight-right') return false;
  return movements.slice(1, -1).every(m => m === 'straight');
}

function allowedRoundaboutMovements(tok: LaneMovement): Movement[] {
  if (tok === 'left-straight') return ['left', 'straight'];
  if (tok === 'straight-right') return ['straight', 'right'];
  if (tok === 'left-right') return ['left', 'right'];
  if (tok === 'all') return ['left', 'straight', 'right'];
  return [tok];
}

/** Outward CCW-ordered arms around `center`. Each arm represents one road side entering/exiting the roundabout. */
function buildApproaches(
  project: CityProject,
  center: Point,
  outerRadius: number,
  roadIds: readonly string[],
  yieldControlled: boolean,
  previousApproaches: readonly RoundaboutApproach[] = [],
): { approaches: RoundaboutApproach[]; closedHighwayConflict?: string; armCount: number } {
  const rawArms: RoundaboutApproach[] = [];
  let closedHighwayConflict: string | undefined;

  for (const roadId of [...new Set(roadIds)]) {
    const road = project.roads.find(r => r.id === roadId);
    if (!road) continue;
    const near = nearestT(road, center);
    const t = near.t;
    const spec = roadSpecAt(road, t);
    if (isHighwayRoad(road, t)) {
      closedHighwayConflict = `道路「${roadDisplayName(project, road)}」为封闭高速公路主线，不得直接接入环形交叉口。`;
      continue;
    }

    const sampleLen = planarRoadSample(road).length;
    const pt = pointOnRoadAt(road, t);
    const y = pt.y + heightAt(project, road, t);
    const heading = tangentAt(road, t).angle;
    const endStubThreshold = Math.max(12, Math.min(outerRadius * 0.75, sampleLen * 0.18));
    const atStart = t * sampleLen <= endStubThreshold;
    const atEnd = !atStart && (1 - t) * sampleLen <= endStubThreshold;
    const dir = spec.travelDirection ?? road.travelDirection ?? 'two-way';
    const totalLanes = laneCountOf(spec);
    const lw = laneWidthOf(spec);
    const medHalf = dir === 'two-way' ? medianWidthOf(spec) / 2 : 0;
    const leftCount = dir === 'two-way' ? Math.max(1, Math.ceil(totalLanes / 2)) : totalLanes;
    const rightCount = dir === 'two-way' ? Math.max(1, Math.floor(totalLanes / 2)) : totalLanes;

    // A road passing through center produces two arms (forward-going side: +heading outward; reverse side: +heading+PI outward).
    // A road terminating near center produces one arm pointing away from center along the road body.
    const armCandidates: Array<{ outwardHeading: number; isStartArm: boolean }> = [];
    if (atStart) {
      armCandidates.push({ outwardHeading: heading, isStartArm: true });
    } else if (atEnd) {
      armCandidates.push({ outwardHeading: norm(heading + Math.PI), isStartArm: false });
    } else {
      armCandidates.push({ outwardHeading: norm(heading + Math.PI), isStartArm: false });
      armCandidates.push({ outwardHeading: heading, isStartArm: true });
    }

    for (const cand of armCandidates) {
      const f = forwardOf(cand.outwardHeading); // points from center OUTWARD along this arm
      const r = rightOf(cand.outwardHeading);   // right side looking outward (exit side under RHT!)
      const inHeading = norm(cand.outwardHeading + Math.PI); // inward heading toward roundabout
      const incoming = dir === 'two-way'
        ? true
        : cand.isStartArm ? dir === 'reverse' : dir === 'forward';
      const outgoing = dir === 'two-way'
        ? true
        : cand.isStartArm ? dir === 'forward' : dir === 'reverse';

      const armEntryLanes = cand.isStartArm ? leftCount : rightCount;
      const armExitLanes = cand.isStartArm ? rightCount : leftCount;

      const entryLanePts: Point[] = [];
      for (let l = 0; l < armEntryLanes; l++) {
        // Looking outward along arm: entry lanes sit on left (-r), inner lane (l=0) closest to median
        const off = dir === 'two-way'
          ? -(medHalf + lw * (l + 0.5))
          : lw * (l + 0.5 - armEntryLanes / 2);
        entryLanePts.push({
          x: center.x + f.x * outerRadius + r.x * off,
          y,
          z: center.z + f.z * outerRadius + r.z * off,
        });
      }
      const exitLanePts: Point[] = [];
      for (let l = 0; l < armExitLanes; l++) {
        // Looking outward along arm: exit lanes sit on right (+r), inner lane (l=0) closest to median
        const off = dir === 'two-way'
          ? (medHalf + lw * (l + 0.5))
          : lw * (l + 0.5 - armExitLanes / 2);
        exitLanePts.push({
          x: center.x + f.x * outerRadius + r.x * off,
          y,
          z: center.z + f.z * outerRadius + r.z * off,
        });
      }
      const midPoint = (pts: Point[]): Point => pts.length
        ? {
          x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
          y,
          z: pts.reduce((s, p) => s + p.z, 0) / pts.length,
        }
        : { x: center.x + f.x * outerRadius, y, z: center.z + f.z * outerRadius };

      const armAngle = Math.atan2(f.z, f.x);
      const id = `arm:${road.id}:${cand.isStartArm ? 'a' : 'b'}:${Math.round(t * 1000)}`;
      const prevArm = previousApproaches.find(a =>
        a.roadId === road.id && (a.id === id || Math.abs(norm(a.armAngle - armAngle)) < 0.45),
      );
      const prevMovements = prevArm?.entryLaneMovements;
      const entryLaneMovements = prevMovements && prevMovements.length === armEntryLanes && !isLegacyDefaultRoundaboutMovements(prevMovements)
        ? [...prevMovements]
        : defaultRoundaboutEntryLaneMovements(armEntryLanes);

      rawArms.push({
        id,
        roadId: road.id,
        t,
        roadName: roadDisplayName(project, road, t),
        armAngle,
        compassBearing: compassBearingFromVector(Math.sin(inHeading), -Math.cos(inHeading)),
        incoming,
        outgoing,
        entryPoint: midPoint(entryLanePts),
        exitPoint: midPoint(exitLanePts),
        entryLanes: armEntryLanes,
        exitLanes: armExitLanes,
        entryLaneMovements,
        entryLanePoints: entryLanePts,
        exitLanePoints: exitLanePts,
        yieldControlled,
      });
    }
  }

  // Sort arms around circle consistently
  rawArms.sort((a, b) => a.armAngle - b.armAngle);
  return { approaches: rawArms, closedHighwayConflict, armCount: rawArms.length };
}

function ccwRingPoints(
  center: Point,
  ringRadius: number,
  start: Point,
  end: Point,
): Point[] {
  const entry = Math.atan2(start.z - center.z, start.x - center.x);
  const exit = Math.atan2(end.z - center.z, end.x - center.x);
  // In (+X east, +Z south) coords, decreasing angle is counter-clockwise (CCW) from top-down.
  let sweep = ((entry - exit) % TAU + TAU) % TAU;
  if (sweep < 0.08) sweep += TAU;
  const steps = Math.max(10, Math.ceil((sweep * ringRadius) / 3));
  const points: Point[] = [{ ...start }];
  for (let i = 0; i <= steps; i++) {
    const angle = entry - (sweep * i) / steps;
    points.push({
      x: center.x + Math.cos(angle) * ringRadius,
      y: start.y + ((end.y - start.y) * i) / steps,
      z: center.z + Math.sin(angle) * ringRadius,
    });
  }
  points.push({ ...end });
  return points;
}

function classifyMovement(fromAngle: number, toAngle: number, isSameArm: boolean): Movement {
  if (isSameArm) return 'uturn';
  const sweep = ((fromAngle - toAngle) % TAU + TAU) % TAU;
  if (Math.abs(sweep - Math.PI) <= Math.PI / 4) return 'straight';
  if (sweep < Math.PI) return 'right';
  return 'left';
}

export function computeRoundaboutTopology(project: CityProject, roundabout: Roundabout): Roundabout {
  const prevApproaches = roundabout.approaches ?? [];
  const liveRoadIds = roundabout.roadIds.filter(id => project.roads.some(r => r.id === id));
  roundabout.roadIds = liveRoadIds;
  roundabout.circulationDirection = 'ccw';
  roundabout.ringLanes = Math.max(1, Math.min(6, Math.round(roundabout.ringLanes || 1)));
  const laneSpan = roundabout.ringLanes * 3.75 + 2.5;
  const minOuterForLanes = Math.ceil(8 + laneSpan);
  roundabout.outerRadius = Math.max(minOuterForLanes, Math.max(22, Math.min(95, roundabout.outerRadius || 32)));
  roundabout.innerRadius = Number(Math.max(8, roundabout.outerRadius - laneSpan).toFixed(2));

  const yieldControlled = roundabout.controlMode === 'unsignalized-yield';
  const { approaches, closedHighwayConflict } = buildApproaches(
    project, roundabout.center, roundabout.outerRadius, liveRoadIds, yieldControlled, prevApproaches,
  );
  roundabout.approaches = approaches;

  const disabledSet = new Set(roundabout.disabledMovementIds ?? []);
  const movements: RoundaboutMovement[] = [];
  for (const from of approaches) {
    if (!from.incoming) continue;
    for (const to of approaches) {
      if (!to.outgoing) continue;
      const isUturn = from.id === to.id;
      const id = `rbm:${from.id}->${to.id}`;
      // In (+X, +Z), CCW sweep is decreasing angle from `from.armAngle` to `to.armAngle`.
      let sweep = ((from.armAngle - to.armAngle) % TAU + TAU) % TAU;
      if (isUturn) sweep = TAU;
      const disabledByUser = disabledSet.has(id);
      movements.push({
        id,
        fromApproachId: from.id,
        toApproachId: to.id,
        fromRoadId: from.roadId,
        toRoadId: to.roadId,
        fromBearing: from.compassBearing,
        toBearing: to.compassBearing,
        ringSweepRad: Number(sweep.toFixed(4)),
        isUturn,
        disabledByUser,
        enabled: !disabledByUser,
      });
    }
  }
  roundabout.movements = movements;

  if (closedHighwayConflict) {
    roundabout.status = 'pending-confirm';
    roundabout.statusReason = closedHighwayConflict;
  } else if (approaches.length < 3) {
    roundabout.status = 'pending-confirm';
    roundabout.statusReason = '环形交叉口至少需要 3 个有效方向进口/出口臂，当前方向不足，待用户确认参与道路。';
  } else {
    roundabout.status = 'ready';
    roundabout.statusReason = undefined;
  }

  return roundabout;
}

export function roundaboutLaneConnections(roundabout: Roundabout): LaneConnection[] {
  if (roundabout.status !== 'ready' && roundabout.approaches.length < 2) return [];
  const ringLanes = Math.max(1, roundabout.ringLanes || 1);
  const ringBand = Math.max(3, roundabout.outerRadius - roundabout.innerRadius);
  const ringRadiusForLane = (ringIdx: number) => {
    const clamped = Math.max(0, Math.min(ringLanes - 1, ringIdx));
    return roundabout.innerRadius + ((clamped + 0.5) / ringLanes) * ringBand;
  };
  const connections: LaneConnection[] = [];

  for (const mov of roundabout.movements) {
    if (!mov.enabled || mov.disabledByUser) continue;
    const from = roundabout.approaches.find(a => a.id === mov.fromApproachId);
    const to = roundabout.approaches.find(a => a.id === mov.toApproachId);
    if (!from || !to) continue;

    const movementType = classifyMovement(from.armAngle, to.armAngle, Boolean(mov.isUturn));
    const entryCount = Math.max(1, from.entryLanes);
    const exitCount = Math.max(1, to.exitLanes);
    const laneMovements = from.entryLaneMovements?.length === entryCount
      ? from.entryLaneMovements
      : defaultRoundaboutEntryLaneMovements(entryCount);
    const allRightEntryMode = laneMovements.every(tok => tok === 'right');

    let matchedAny = false;
    for (let inLane = 0; inLane < entryCount; inLane++) {
      let allowsMove = false;
      if (allRightEntryMode) {
        // Every entry lane physically turns right to enter the CCW ring; lane index assigns concentric ring/exit roles.
        if (entryCount <= 1) {
          allowsMove = true;
        } else if (inLane === 0) {
          allowsMove = movementType === 'uturn' || movementType === 'left' || movementType === 'straight';
        } else if (inLane === entryCount - 1) {
          allowsMove = movementType === 'straight' || movementType === 'right';
        } else {
          const midCheck = inLane * 2 < entryCount - 1
            ? (movementType === 'left' || movementType === 'straight')
            : inLane * 2 > entryCount - 1
              ? (movementType === 'straight' || movementType === 'right')
              : movementType === 'straight';
          allowsMove = midCheck;
        }
      } else {
        const tok = laneMovements[inLane] ?? 'all';
        const allowed = allowedRoundaboutMovements(tok);
        allowsMove = movementType === 'uturn' ? (inLane === 0 || allowed.includes('left')) : allowed.includes(movementType);
      }
      if (!allowsMove) continue;
      matchedAny = true;
      const outLane = Math.min(exitCount - 1, Math.round((inLane / Math.max(1, entryCount - 1)) * Math.max(0, exitCount - 1)));
      // Inner entry lane uses inner ring lane (0); outer entry lane uses outer ring lane (ringLanes - 1)
      const ringIdx = entryCount === 1
        ? (movementType === 'right' ? ringLanes - 1 : movementType === 'left' || movementType === 'uturn' ? 0 : Math.floor((ringLanes - 1) / 2))
        : Math.round((inLane / Math.max(1, entryCount - 1)) * (ringLanes - 1));
      const startPt = from.entryLanePoints?.[inLane] ?? from.entryPoint;
      const endPt = to.exitLanePoints?.[outLane] ?? to.exitPoint;
      connections.push({
        id: `rb-conn:${mov.id}:L${inLane}->L${outLane}`,
        fromRoadId: from.roadId,
        toRoadId: to.roadId,
        fromT: from.t,
        toT: to.t,
        movement: movementType,
        fromLane: inLane,
        toLane: outLane,
        points: ccwRingPoints(roundabout.center, ringRadiusForLane(ringIdx), startPt, endPt),
        source: roundabout.source === 'manual' ? 'manual' : 'auto',
      });
    }
    if (!matchedAny) {
      // Fallback on inner-most lane only if user restricted all lanes away from this non-disabled movement
      connections.push({
        id: `rb-conn:${mov.id}:L0->L0`,
        fromRoadId: from.roadId,
        toRoadId: to.roadId,
        fromT: from.t,
        toT: to.t,
        movement: movementType,
        fromLane: 0,
        toLane: 0,
        points: ccwRingPoints(roundabout.center, ringRadiusForLane(0), from.entryLanePoints?.[0] ?? from.entryPoint, to.exitLanePoints?.[0] ?? to.exitPoint),
        source: roundabout.source === 'manual' ? 'manual' : 'auto',
        unresolved: '进口车道限制了该环岛出口方向',
      });
    }
  }
  return connections;
}

function buildJunctionApproachesFromRoundabout(project: CityProject, roundabout: Roundabout): JunctionApproach[] {
  const approaches: JunctionApproach[] = [];
  for (const arm of roundabout.approaches) {
    if (!arm.incoming) continue;
    const road = project.roads.find(r => r.id === arm.roadId);
    if (!road) continue;
    const spec = roadSpecAt(road, arm.t);
    // armAngle is outward (cos, sin). Inward direction points from arm toward center: (-cos, -sin).
    const inwardHeading = Math.atan2(-Math.cos(arm.armAngle), Math.sin(arm.armAngle));
    const pt = pointOnRoadAt(road, arm.t);
    const movements = arm.entryLaneMovements?.length === arm.entryLanes
      ? [...arm.entryLaneMovements]
      : defaultRoundaboutEntryLaneMovements(arm.entryLanes);
    approaches.push({
      roadId: arm.roadId,
      t: arm.t,
      incoming: true,
      point: { x: pt.x, y: pt.y + heightAt(project, road, arm.t), z: pt.z },
      heading: inwardHeading,
      width: roadWidth(spec),
      laneCount: arm.entryLanes,
      laneMovements: movements,
    });
  }
  return approaches;
}

export interface RoundaboutElevationReport {
  centerY: number;
  targetY: number;
  spreadM: number;
  hasMismatch: boolean;
  armElevations: Array<{ roadId: string; roadName: string; t: number; y: number; deltaFromTarget: number }>;
}

/** Computes unified roundabout surface elevation from participating roads (median) or terrain fallback. */
export function roundaboutReferenceElevationY(
  project: CityProject,
  center: Point,
  roadIds: readonly string[],
  outerRadius = 36,
): number {
  const ys: number[] = [];
  const maxReach = Math.max(55, outerRadius * 1.8);
  for (const rId of new Set(roadIds)) {
    const road = project.roads.find(r => r.id === rId);
    if (!road) continue;
    const near = nearestT(road, center);
    if (near.distance > maxReach || isHighwayRoad(road, near.t)) continue;
    ys.push(pointOnRoadAt(road, near.t).y + heightAt(project, road, near.t));
  }
  if (!ys.length) return Number(terrainHeightAt(project, center).toFixed(2));
  ys.sort((a, b) => a - b);
  const mid = Math.floor(ys.length / 2);
  const median = ys.length % 2 === 1 ? ys[mid]! : (ys[mid - 1]! + ys[mid]!) / 2;
  return Number(median.toFixed(2));
}

/** Ensures all pairwise crossings inside a roundabout remain coplanar same-level without spurious bridges/tunnels. */
export function reconcileRoundaboutCrossings(project: CityProject, roundabout: Roundabout): string[] {
  const roadSet = new Set(roundabout.roadIds);
  const radiusCap = Math.max(42, roundabout.outerRadius * 1.45);
  const liveCrossings = new Map(project.crossings.map(c => [c.id, c]));
  const claimedIds = new Set<string>();

  for (const cid of roundabout.crossingIds ?? []) {
    const c = liveCrossings.get(cid);
    if (!c || !roadSet.has(c.roadA) || !roadSet.has(c.roadB)) continue;
    if (Math.hypot(c.point.x - roundabout.center.x, c.point.z - roundabout.center.z) <= Math.max(60, roundabout.outerRadius * 1.8)) {
      claimedIds.add(c.id);
    }
  }

  for (const c of project.crossings) {
    if (!roadSet.has(c.roadA) || !roadSet.has(c.roadB)) continue;
    if (Math.hypot(c.point.x - roundabout.center.x, c.point.z - roundabout.center.z) <= radiusCap) {
      claimedIds.add(c.id);
    }
  }

  for (const cid of claimedIds) {
    const c = liveCrossings.get(cid);
    if (!c) continue;
    c.decision = 'flat';
    c.relation = 'same';
    c.kind = 'same-level';
    c.elevationResolved = false;
    c.clearance = 6;
  }

  roundabout.crossingIds = [...claimedIds];

  // Strip any unlocked local road-crossing structure causes owned solely by crossings now inside this roundabout.
  if (claimedIds.size && project.roadStructures?.length) {
    let stripped = false;
    const touchedRoads = new Set<string>();
    const keptUnits: typeof project.roadStructures = [];
    for (const u of project.roadStructures) {
      if (u.locked) {
        keptUnits.push(u);
        continue;
      }
      const hasClaimedCause = u.causes.some(c => c.source === 'road-crossing' && c.sourceId && claimedIds.has(c.sourceId));
      if (!hasClaimedCause) {
        keptUnits.push(u);
        continue;
      }
      const remaining = u.causes.filter(c => !(c.source === 'road-crossing' && c.sourceId && claimedIds.has(c.sourceId)));
      if (!remaining.length) {
        stripped = true;
        touchedRoads.add(u.roadId);
        continue;
      }
      u.causes = remaining;
      touchedRoads.add(u.roadId);
      stripped = true;
      keptUnits.push(u);
    }
    if (stripped) {
      project.roadStructures = keptUnits;
      recalculateRoadElevations(project, touchedRoads);
      syncLegacyViewsFromUnifiedStructures(project, touchedRoads);
    }
  }

  if (claimedIds.size && project.engineering.length) {
    project.engineering = project.engineering.filter(
      w => w.locked || !(w.crossingId && claimedIds.has(w.crossingId)),
    );
  }

  return roundabout.crossingIds;
}

/** Reports per-road elevation consistency at a roundabout intersection. */
export function roundaboutElevationAnalysis(project: CityProject, roundabout: Roundabout): RoundaboutElevationReport {
  const targetY = roundaboutReferenceElevationY(project, roundabout.center, roundabout.roadIds, roundabout.outerRadius);
  const armElevations: RoundaboutElevationReport['armElevations'] = [];
  for (const roadId of new Set(roundabout.roadIds)) {
    const road = project.roads.find(r => r.id === roadId);
    if (!road) continue;
    const near = nearestT(road, roundabout.center);
    if (isHighwayRoad(road, near.t)) continue;
    const y = Number((pointOnRoadAt(road, near.t).y + heightAt(project, road, near.t)).toFixed(2));
    armElevations.push({
      roadId: road.id,
      roadName: roadDisplayName(project, road, near.t),
      t: near.t,
      y,
      deltaFromTarget: Number((y - targetY).toFixed(2)),
    });
  }
  const minY = armElevations.length ? Math.min(...armElevations.map(a => a.y)) : targetY;
  const maxY = armElevations.length ? Math.max(...armElevations.map(a => a.y)) : targetY;
  const spreadM = Number((maxY - minY).toFixed(2));
  return {
    centerY: Number((roundabout.center.y ?? targetY).toFixed(2)),
    targetY,
    spreadM,
    hasMismatch: armElevations.length >= 2 && spreadM >= 1.2,
    armElevations,
  };
}

/** Smoothly aligns all participating roads' elevations at a roundabout to a unified target surface Y. */
export function harmonizeRoundaboutElevation(
  project: CityProject,
  roundaboutId: string,
  targetAbsY?: number,
): RoundaboutElevationReport {
  const rb = project.roundabouts?.find(item => item.id === roundaboutId);
  if (!rb) throw new Error('环形交叉口不存在。');
  if (rb.locked) throw new Error(`环岛「${rb.name}」已锁定。`);

  reconcileRoundaboutCrossings(project, rb);
  const targetY = Number((targetAbsY ?? roundaboutReferenceElevationY(project, rb.center, rb.roadIds, rb.outerRadius)).toFixed(2));
  rb.center.y = targetY;

  const touchedRoads = new Set<string>();
  const claimedCrossingSet = new Set(rb.crossingIds);
  for (const roadId of new Set(rb.roadIds)) {
    const road = project.roads.find(r => r.id === roadId);
    if (!road || road.locked) continue;
    const near = nearestT(road, rb.center);
    if (isHighwayRoad(road, near.t)) continue;
    const pt = pointOnRoadAt(road, near.t);
    const curY = pt.y + heightAt(project, road, near.t);
    if (Math.abs(curY - targetY) <= 0.1) continue;

    touchedRoads.add(road.id);
    if (!road.elevationModel) {
      const ys = road.controls.map(c => c.y ?? 0);
      const uniformControlY = ys.length && Math.max(...ys) - Math.min(...ys) < 0.1
        ? Number((ys[0]! - terrainHeightAt(project, pointOnRoadAt(road, 0.5))).toFixed(2))
        : 0;
      for (const c of road.controls) c.y = 0;
      road.elevationKeys = [];
      road.elevationModel = { schemaVersion: 1, structure: 'ground', referenceHeight: uniformControlY, anchors: [] };
    }

    // Drop unlocked local road-crossing/manual units directly conflicting at this roundabout station
    if (project.roadStructures?.length) {
      project.roadStructures = project.roadStructures.filter(u => {
        if (u.roadId !== road.id || u.locked || isFullSpanBaseUnit(u)) return true;
        const enclosesRb = near.t >= u.startT - 0.01 && near.t <= u.endT + 0.01;
        const fromRbCrossings = u.causes.some(c => c.source === 'road-crossing' && c.sourceId && claimedCrossingSet.has(c.sourceId));
        return !(enclosesRb && (fromRbCrossings || u.causes.every(c => c.source === 'road-crossing' || c.source === 'elevation-manual')));
      });
    }

    const terrainY = terrainHeightAt(project, pt);
    const neededRelH = Number((targetY - terrainY).toFixed(2));
    const ct = Number(Math.max(0, Math.min(1, near.t)).toFixed(5));
    const existingAnchor = road.elevationModel.anchors.find(a => Math.abs(a.t - ct) < 0.01 && !a.locked);
    if (Math.abs(neededRelH - road.elevationModel.referenceHeight) <= 0.1) {
      if (existingAnchor) {
        road.elevationModel.anchors = road.elevationModel.anchors.filter(a => a.id !== existingAnchor.id);
      }
    } else if (existingAnchor) {
      existingAnchor.t = ct;
      existingAnchor.height = neededRelH;
    } else {
      road.elevationModel.anchors.push({ id: planId('anchor'), t: ct, height: neededRelH });
      road.elevationModel.anchors.sort((a, b) => a.t - b.t);
    }
  }

  if (touchedRoads.size) {
    recalculateRoadElevations(project, touchedRoads);
    syncLegacyViewsFromUnifiedStructures(project, touchedRoads);
  }
  syncRoundaboutJunction(project, rb);
  return roundaboutElevationAnalysis(project, rb);
}

export function syncRoundaboutJunction(project: CityProject, roundabout: Roundabout): Junction {
  reconcileRoundaboutCrossings(project, roundabout);
  roundabout.center = {
    x: roundabout.center.x,
    y: roundaboutReferenceElevationY(project, roundabout.center, roundabout.roadIds, roundabout.outerRadius),
    z: roundabout.center.z,
  };
  computeRoundaboutTopology(project, roundabout);
  const circle = (radius: number) => Array.from({ length: 40 }, (_, i) => {
    const angle = (i / 40) * TAU;
    return {
      x: roundabout.center.x + Math.cos(angle) * radius,
      y: roundabout.center.y,
      z: roundabout.center.z + Math.sin(angle) * radius,
    };
  });

  let junction = roundabout.linkedJunctionId
    ? project.junctions.find(j => j.id === roundabout.linkedJunctionId)
    : undefined;
  if (!junction && roundabout.crossingIds.length) {
    junction = project.junctions.find(j => roundabout.crossingIds.some(cid => j.crossingIds.includes(cid)));
  }

  const connections = roundaboutLaneConnections(roundabout);
  const jApproaches = buildJunctionApproachesFromRoundabout(project, roundabout);
  const outerPoly = circle(roundabout.outerRadius);
  const innerIsland = circle(roundabout.innerRadius);

  if (!junction) {
    junction = {
      id: `junction:rb:${roundabout.id}`,
      crossingIds: [...roundabout.crossingIds],
      point: { ...roundabout.center },
      type: roundabout.approaches.length > 4 ? 'multi' : roundabout.approaches.length === 3 ? 't-junction' : 'cross',
      roadIds: [...roundabout.roadIds],
      radius: roundabout.outerRadius,
      polygon: outerPoly,
      islands: [innerIsland],
      approaches: jApproaches,
      laneConnections: connections,
      signalized: roundabout.controlMode === 'signalized',
      source: 'manual',
      locked: Boolean(roundabout.locked),
      agentTask: false,
      layout: 'roundabout',
      presetId: 'roundabout',
    };
    project.junctions.push(junction);
  } else {
    junction.crossingIds = [...roundabout.crossingIds];
    junction.point = { ...roundabout.center };
    junction.roadIds = [...roundabout.roadIds];
    junction.radius = roundabout.outerRadius;
    junction.polygon = outerPoly;
    junction.islands = [innerIsland];
    junction.approaches = jApproaches;
    junction.laneConnections = connections;
    junction.signalized = roundabout.controlMode === 'signalized';
    junction.layout = 'roundabout';
    junction.presetId = 'roundabout';
    junction.source = 'manual';
  }

  roundabout.linkedJunctionId = junction.id;
  if (roundabout.crossingIds.length) {
    const rbClaimed = new Set(roundabout.crossingIds);
    project.junctions = project.junctions.filter(
      j => j.id === junction!.id || j.source !== 'auto' || !j.crossingIds.some(cid => rbClaimed.has(cid)),
    );
  }
  refreshJunctionFacilities(project, junction);
  if (roundabout.controlMode === 'unsignalized-yield') {
    project.signals = project.signals.filter(s => s.junctionId !== junction!.id);
  }
  return junction;
}

export function convertJunctionToRoundabout(
  project: CityProject,
  junctionId: string,
  options: {
    name?: string;
    outerRadius?: number;
    ringLanes?: number;
    controlMode?: RoundaboutControlMode;
    centralIslandPurpose?: RoundaboutCentralIslandPurpose;
    linkedFacilityId?: string;
    note?: string;
  } = {},
): Roundabout {
  project.roundabouts ??= [];
  const junction = project.junctions.find(j => j.id === junctionId);
  if (!junction) throw new Error('指定路口不存在。');

  const existing = project.roundabouts.find(rb => rb.linkedJunctionId === junctionId);
  if (existing) return existing;

  const roads = junction.roadIds.map(id => project.roads.find(r => r.id === id)).filter((r): r is RoadPath => Boolean(r));
  for (const r of roads) {
    const t = nearestT(r, junction.point).t;
    if (isHighwayRoad(r, t)) {
      throw new Error(`道路「${roadDisplayName(project, r)}」为封闭高速公路主线，不可直接转换为环形交叉口。`);
    }
  }

  const maxRoadW = Math.max(12, ...roads.map(r => roadWidth(r)));
  const outerRadius = Math.max(28, options.outerRadius ?? Math.max(junction.radius, maxRoadW * 1.35));
  const ringLanes = options.ringLanes ?? suggestedRingLanes(project, junction.roadIds);
  const roadTitle = roads.slice(0, 2).map(r => roadDisplayName(project, r)).join(' × ');

  const roundabout: Roundabout = {
    id: planId('roundabout'),
    name: options.name?.trim() || `${roadTitle || '城市'}环岛`,
    center: { ...junction.point },
    outerRadius,
    innerRadius: Math.max(8, outerRadius - ringLanes * 3.75 - 2.5),
    ringLanes,
    circulationDirection: 'ccw',
    controlMode: options.controlMode ?? 'unsignalized-yield',
    centralIsland: {
      purpose: options.centralIslandPurpose ?? 'green',
      linkedFacilityId: options.linkedFacilityId,
    },
    status: 'ready',
    roadIds: [...junction.roadIds],
    crossingIds: [...junction.crossingIds],
    linkedJunctionId: junction.id,
    approaches: [],
    movements: [],
    disabledMovementIds: [],
    note: options.note?.trim() || undefined,
    source: 'manual',
    planningIntent: { mode: 'fixed', source: 'user' },
  };

  project.roundabouts.push(roundabout);
  syncRoundaboutJunction(project, roundabout);
  return roundabout;
}

export function createRoundaboutAtPosition(
  project: CityProject,
  center: Point,
  roadIds?: string[],
  options: {
    name?: string;
    outerRadius?: number;
    ringLanes?: number;
    controlMode?: RoundaboutControlMode;
    centralIslandPurpose?: RoundaboutCentralIslandPurpose;
    linkedFacilityId?: string;
    linkedInterchangePlanId?: string;
    note?: string;
  } = {},
): Roundabout {
  project.roundabouts ??= [];
  const outerRadius = Math.max(26, options.outerRadius ?? 34);
  const pickedIds = roadIds?.length
    ? [...new Set(roadIds)]
    : project.roads
      .filter(r => !isHighwayRoad(r) && nearestT(r, center).distance <= Math.max(outerRadius * 1.5, 52))
      .map(r => r.id);

  for (const id of pickedIds) {
    const r = project.roads.find(item => item.id === id);
    if (r && isHighwayRoad(r, nearestT(r, center).t)) {
      throw new Error(`道路「${roadDisplayName(project, r)}」为封闭高速公路主线，不可直接接入环岛。`);
    }
  }

  const refY = Math.abs(center.y ?? 0) > 0.05
    ? center.y
    : roundaboutReferenceElevationY(project, center, pickedIds, outerRadius);
  const ringLanes = options.ringLanes ?? suggestedRingLanes(project, pickedIds);
  const roadTitle = pickedIds.slice(0, 2).map(id => roadDisplayName(project, id)).join(' × ');
  const roundabout: Roundabout = {
    id: planId('roundabout'),
    name: options.name?.trim() || `${roadTitle || '新建'}环岛`,
    center: { x: center.x, y: refY, z: center.z },
    outerRadius,
    innerRadius: Math.max(8, outerRadius - ringLanes * 3.75 - 2.5),
    ringLanes,
    circulationDirection: 'ccw',
    controlMode: options.controlMode ?? 'unsignalized-yield',
    centralIsland: {
      purpose: options.centralIslandPurpose ?? 'green',
      linkedFacilityId: options.linkedFacilityId,
    },
    status: 'ready',
    roadIds: pickedIds,
    crossingIds: [],
    linkedInterchangePlanId: options.linkedInterchangePlanId,
    approaches: [],
    movements: [],
    disabledMovementIds: [],
    note: options.note?.trim() || undefined,
    source: 'manual',
    planningIntent: { mode: 'fixed', source: 'user' },
  };

  project.roundabouts.push(roundabout);
  syncRoundaboutJunction(project, roundabout);
  if (options.linkedInterchangePlanId) {
    const plan = project.interchangePlans?.find(p => p.id === options.linkedInterchangePlanId);
    if (plan?.highwayConnector) plan.highwayConnector.roundaboutId = roundabout.id;
  }
  return roundabout;
}

export function updateRoundabout(
  project: CityProject,
  roundaboutId: string,
  patch: {
    name?: string;
    center?: Point;
    outerRadius?: number;
    ringLanes?: number;
    controlMode?: RoundaboutControlMode;
    centralIsland?: Partial<Roundabout['centralIsland']>;
    roadIds?: string[];
    note?: string;
    locked?: boolean;
  },
): Roundabout {
  const rb = project.roundabouts?.find(item => item.id === roundaboutId);
  if (!rb) throw new Error('环形交叉口不存在。');
  if (rb.locked && patch.locked === undefined) throw new Error(`环岛「${rb.name}」已锁定。`);

  if (patch.name !== undefined) rb.name = patch.name.trim() || rb.name;
  if (patch.center) rb.center = { x: patch.center.x, y: patch.center.y ?? rb.center.y ?? 0, z: patch.center.z };
  if (patch.outerRadius !== undefined) rb.outerRadius = Math.max(22, Math.min(95, patch.outerRadius));
  if (patch.ringLanes !== undefined) rb.ringLanes = Math.max(1, Math.min(6, Math.round(patch.ringLanes)));
  if (patch.controlMode !== undefined) rb.controlMode = patch.controlMode;
  if (patch.centralIsland) rb.centralIsland = { ...rb.centralIsland, ...patch.centralIsland };
  if (patch.roadIds) {
    for (const id of patch.roadIds) {
      const road = project.roads.find(r => r.id === id);
      if (road && isHighwayRoad(road, nearestT(road, rb.center).t)) {
        throw new Error(`道路「${roadDisplayName(project, road)}」为封闭高速公路主线，不可加入环岛。`);
      }
    }
    rb.roadIds = [...new Set(patch.roadIds)];
  }
  if (patch.note !== undefined) rb.note = patch.note.trim() || undefined;
  if (patch.locked !== undefined) rb.locked = patch.locked;

  syncRoundaboutJunction(project, rb);
  return rb;
}

export function setRoundaboutApproachLaneMovement(
  project: CityProject,
  roundaboutId: string,
  approachId: string,
  laneIndex: number,
  movement: LaneMovement,
): Roundabout {
  const rb = project.roundabouts?.find(item => item.id === roundaboutId);
  if (!rb) throw new Error('环形交叉口不存在。');
  if (rb.locked) throw new Error(`环岛「${rb.name}」已锁定。`);
  const arm = rb.approaches.find(a => a.id === approachId);
  if (!arm || laneIndex < 0 || laneIndex >= arm.entryLanes) {
    throw new Error('进口车道序号超出范围。');
  }
  const next = arm.entryLaneMovements?.length === arm.entryLanes
    ? [...arm.entryLaneMovements]
    : defaultRoundaboutEntryLaneMovements(arm.entryLanes);
  next[laneIndex] = movement;
  arm.entryLaneMovements = next;
  syncRoundaboutJunction(project, rb);
  return rb;
}

export function toggleRoundaboutMovement(
  project: CityProject,
  roundaboutId: string,
  movementId: string,
  enabled?: boolean,
): Roundabout {
  const rb = project.roundabouts?.find(item => item.id === roundaboutId);
  if (!rb) throw new Error('环形交叉口不存在。');
  const mov = rb.movements.find(m => m.id === movementId);
  if (!mov) throw new Error('环岛交通方向不存在。');
  const nextEnabled = enabled ?? !mov.enabled;
  if (nextEnabled) {
    rb.disabledMovementIds = rb.disabledMovementIds.filter(id => id !== movementId);
  } else if (!rb.disabledMovementIds.includes(movementId)) {
    rb.disabledMovementIds.push(movementId);
  }
  syncRoundaboutJunction(project, rb);
  return rb;
}

export function deleteRoundabout(
  project: CityProject,
  roundaboutId: string,
  options: { restoreFlatJunction?: boolean } = {},
): boolean {
  const rb = project.roundabouts?.find(item => item.id === roundaboutId);
  if (!rb) return false;
  project.roundabouts = (project.roundabouts ?? []).filter(item => item.id !== roundaboutId);

  for (const plan of project.interchangePlans ?? []) {
    if (plan.highwayConnector?.roundaboutId === roundaboutId) {
      delete plan.highwayConnector.roundaboutId;
    }
  }

  const linked = rb.linkedJunctionId ? project.junctions.find(j => j.id === rb.linkedJunctionId) : undefined;
  if (linked) {
    if (options.restoreFlatJunction !== false && rb.crossingIds.length > 0) {
      linked.layout = 'standard';
      linked.presetId = 'auto';
      linked.source = 'auto';
      linked.radius = Math.max(9, linked.radius * 0.65);
    } else {
      project.junctions = project.junctions.filter(j => j.id !== linked.id);
      project.markings = project.markings.filter(m => m.junctionId !== linked.id);
      project.signals = project.signals.filter(s => s.junctionId !== linked.id);
      project.streetlights = project.streetlights.filter(l => l.junctionId !== linked.id);
    }
  }
  return true;
}

export function roundaboutForJunction(project: CityProject, junctionId?: string): Roundabout | undefined {
  if (!junctionId) return undefined;
  return project.roundabouts?.find(rb => rb.linkedJunctionId === junctionId);
}
