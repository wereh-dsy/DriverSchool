import {
  clampADAS,
  createEmptyLocalTrajectoryState,
  evaluateLocalTrajectoryCurvatureAtDs,
  evaluateLocalTrajectoryOffsetAtDs,
  evaluateLocalTrajectorySlopeAtDs,
  wrapADASAngle,
  type ADASConfig,
  type ADASPlanSnapshot,
  type ADASVehicleState,
  type ADASWorldContext,
  type AdjacentLaneClearance,
  type LocalTrajectoryState,
  type TrafficActorSnapshot,
  type TurnSignalRequest,
} from './ADASTypes';
import { actorOverlapsDeck, actorPredictionSpeedBound, actorPredictionTurnPad, createPathProjection, createPredictedActorPose, frenetBoxAngle,
  ADASTravelTimeProfile, fitLocalTrajectoryLimits, fitTimedLocalTrajectoryLimits, obbSeparation, physicalPathSlope, physicalPathSecondDerivative,
  predictADASActor, projectOnADASPath, sampleADASPath, timedLocalTrajectoryFeasible, trajectoryBodyYaw } from './ADASPathMath';
import type { DrivingStrategyCoordinator } from './DrivingStrategyCoordinator';
import { ADASRoadSurfaceBounds } from './ADASRoadSurfaceBounds';

interface ProjectedCorridorObstacle {
  id: string;
  sRel: number;
  dRel: number;
  relYaw: number;
  halfL: number;
  halfW: number;
  projHalfLat: number;
  projHalfLong: number;
  vLong: number;
  vLat: number;
  accel: number;
  isStatic: boolean;
  isInfrastructure: boolean;
  isOncoming: boolean;
  timestamp: number;
  hasTraj: boolean;
  risk: number;
  sweepSpeed: number;
  actor: TrafficActorSnapshot | null;
}

const MAX_CORRIDOR_OBSTACLES = 64;
const MAX_CANDIDATES = 16;

function createEmptyProjectedObs(): ProjectedCorridorObstacle {
  return {
    id: '',
    sRel: 0,
    dRel: 0,
    relYaw: 0,
    halfL: 0,
    halfW: 0,
    projHalfLat: 0,
    projHalfLong: 0,
    vLong: 0,
    vLat: 0,
    accel: 0,
    isStatic: true,
    isInfrastructure: false,
    isOncoming: false,
    timestamp: 0,
    hasTraj: false,
    risk: Infinity,
    sweepSpeed: 0,
    actor: null,
  };
}

/**
 * Continuous drivable-corridor & multi-candidate quintic local trajectory planner.
 *
 * Replaces rigid lane-centerline tracking with a flexible drivable space `[hardLeft, hardRight]`
 * supporting:
 * - In-lane lateral offsets & edge hugging around partial/narrow hazards
 * - Conditional solid-line straddling / partial encroachment when avoiding unavoidable static blocks
 * - Full swept-volume 2D OBB + overhang + turning-radius verification along candidate quintic S-curves
 * - Dynamic actor trajectory prediction & tail-clearance lock before returning to nominal reference
 * - Smooth initialization from actual vehicle `(offset, heading)` after driver steering intervention
 *
 * Zero per-tick heap allocations.
 */
export class LocalTrajectoryPlanner {
  public readonly state: LocalTrajectoryState = createEmptyLocalTrajectoryState();

  private readonly obsPool: ProjectedCorridorObstacle[] = Array.from(
    { length: MAX_CORRIDOR_OBSTACLES },
    createEmptyProjectedObs,
  );
  private obsCount = 0;

  private readonly candidates = new Float64Array(MAX_CANDIDATES);
  private candidateCount = 0;

  private lockedTargetOffsetM = 0;
  private lockCooldownS = 0;
  private driverHoldOffsetM = 0;
  private driverHoldActive = false;
  private driverHoldElapsedS = 0;
  private remainingTailClearM = 0;
  private encroachmentElapsedS = 0;
  private bypassActorId = '';
  private readonly projection = createPathProjection();
  private readonly pose = createPathProjection();
  private readonly predicted = createPredictedActorPose();
  private readonly candidateCurve = createEmptyLocalTrajectoryState();
  private readonly bestCurve = createEmptyLocalTrajectoryState();
  private readonly lockedCurve = createEmptyLocalTrajectoryState();
  private readonly pendingLaneChange = createEmptyLocalTrajectoryState();
  private readonly returnCurve = createEmptyLocalTrajectoryState();
  private readonly evalResult = { ok: true, minClear: Infinity };
  private firstCollisionM = Infinity;
  private readonly arrivalProfiles = Array.from({ length: 4 }, () => new ADASTravelTimeProfile());
  private readonly speedCandidates = new Float64Array(4);
  private readonly roadSurface = new ADASRoadSurfaceBounds();
  private readonly stoppingArrival = new ADASTravelTimeProfile();
  private readonly stoppingCurve = createEmptyLocalTrajectoryState();

  public reset(): void {
    Object.assign(this.state, createEmptyLocalTrajectoryState());
    this.obsCount = 0;
    this.candidateCount = 0;
    this.lockedTargetOffsetM = 0;
    this.lockCooldownS = 0;
    this.driverHoldOffsetM = 0;
    this.driverHoldActive = false;
    this.driverHoldElapsedS = 0;
    this.remainingTailClearM = 0;
    this.encroachmentElapsedS = 0;
    this.bypassActorId = '';
  }

  /**
   * Called synchronously on the exact frame driver steering override finishes so ADAS
   * resumes from the vehicle's actual `(offset, heading, lateral motion, tail clearance)`
   * without yanking back to an old reference.
   */
  public notifyDriverSteeringReleased(
    vehicle: ADASVehicleState,
    plan: Readonly<ADASPlanSnapshot>,
    actors?: readonly TrafficActorSnapshot[],
    actorCount = 0,
  ): void {
    this.state.returnStartDistM = undefined;
    this.state.returnLengthM = undefined;
    this.state.returnTargetOffsetM = undefined;
    if (!plan.valid || plan.sampleCount < 2) {
      this.reset();
      return;
    }
    if (!projectOnADASPath(vehicle.x, vehicle.z, plan, this.projection)) { this.reset(); return; }
    const sp = this.projection;
    const cosY = Math.cos(sp.yaw);
    const sinY = Math.sin(sp.yaw);
    const rawLat = (vehicle.x - sp.x) * cosY - (vehicle.z - sp.z) * sinY;
    const halfW = vehicle.vehicleWidth * 0.5;
    const halfL = vehicle.vehicleLength * 0.5;

    // Allow retaining full safe displacement even when partially straddling after manual dodge
    const clampedLat = rawLat;

    // Match initial longitudinal path slope d(lat)/ds from vehicle's live yaw + lateral velocity so heading error starts at 0
    const actualSlope = physicalPathSlope(vehicle, sp.yaw);
    const actualSecond = physicalPathSecondDerivative(vehicle, sp.yaw, plan.samples[sp.index]!.curvature);

    this.driverHoldOffsetM = Math.abs(clampedLat) > 0.12 ? clampedLat : 0;
    this.driverHoldActive = Math.abs(this.driverHoldOffsetM) > 0.12 || Math.abs(actualSlope) > 0.035;
    this.driverHoldElapsedS = 0;
    this.encroachmentElapsedS = 0;

    // Preserve tail clearance if driver just steered past / alongside a center-blocking obstacle
    let tailClearM = 0;
    this.bypassActorId = '';
    if (actors && actorCount > 0 && Math.abs(clampedLat) > 0.25) {
      const fx = -sinY, fz = -cosY;
      const rx = cosY, rz = -sinY;
      for (let i = 0; i < Math.min(actors.length, actorCount); i++) {
        const a = actors[i]!;
        const dx = a.x - sp.x;
        const dz = a.z - sp.z;
        const sRel = dx * fx + dz * fz;
        const dRel = dx * rx + dz * rz;
        const aHalfL = Math.max(0.25, a.length * 0.5);
        const aHalfW = Math.max(0.25, a.width * 0.5);
        if (
          sRel + aHalfL > -halfL - 1.5 &&
          sRel - aHalfL < 22.0 &&
          Math.abs(dRel) < halfW + aHalfW + 0.4 &&
          Math.abs(dRel - clampedLat) > halfW + aHalfW * 0.35
        ) {
          const needM = (sRel + aHalfL) + halfL * 1.4 + 2.4;
          if (needM > tailClearM) {
            tailClearM = needM;
            this.bypassActorId = a.id;
          }
        }
      }
    }
    this.remainingTailClearM = tailClearM;

    if (this.driverHoldActive) {
      const targetHold = this.driverHoldOffsetM;
      this.lockedTargetOffsetM = targetHold;
      this.state.active = true;
      this.state.mode = 'driver_offset_hold';
      this.state.avoidancePhase = tailClearM > 0.2 ? 'HOLD' : 'NONE';
      this.state.startOffsetM = clampedLat;
      this.state.targetOffsetM = targetHold;
      this.state.startSlope = actualSlope;
      this.state.startSecondDerivative = actualSecond;
      this.state.planningSpeedMps = undefined;
      this.state.currentOffsetM = clampedLat;
      this.state.currentHeadingShiftRad = Math.atan(actualSlope);
      this.state.currentCurvature = actualSecond / (1 + actualSlope * actualSlope) ** 1.5;
      this.state.elapsedDistM = 0;
      this.state.transitionLengthM = clampADAS(Math.max(16, Math.abs(vehicle.speed) * 1.9), 16, 40);
      this.state.remainingTailClearM = tailClearM;
      this.state.encroachmentElapsedS = 0;
      this.state.bypassActorId = this.bypassActorId;
      this.state.reason = tailClearM > 0.2 ? '延续驾驶员绕障轨迹' : '沿驾驶员调整位置平稳继续';
    } else {
      this.lockedTargetOffsetM = 0;
      this.state.active = false;
      this.state.mode = 'center';
      this.state.avoidancePhase = 'NONE';
      this.state.startOffsetM = 0;
      this.state.targetOffsetM = 0;
      this.state.startSlope = 0;
      this.state.currentOffsetM = 0;
      this.state.currentHeadingShiftRad = 0;
      this.state.currentCurvature = 0;
      this.state.elapsedDistM = 0;
      this.state.remainingTailClearM = 0;
      this.state.encroachmentElapsedS = 0;
      this.state.bypassActorId = '';
    }
    this.lockCooldownS = 0.75;
  }

  /**
   * High-rate 120 Hz evaluation of the active continuous quintic Hermite offset trajectory.
   */
  public stepClock(
    dt: number,
    vehicle: ADASVehicleState,
    plan: Readonly<ADASPlanSnapshot>,
  ): void {
    const st = this.state;
    const referenceYaw = plan.samples[plan.egoSampleIndex]?.yaw ?? vehicle.yaw;
    const relativeHeading = wrapADASAngle(referenceYaw - vehicle.yaw);
    const dsStep = Math.max(0, vehicle.speed * Math.cos(relativeHeading) - vehicle.lateralVelocity * Math.sin(relativeHeading)) * Math.max(0, dt);
    if (this.lockCooldownS > 0) this.lockCooldownS = Math.max(0, this.lockCooldownS - dt);
    if (this.driverHoldActive) this.driverHoldElapsedS += dt;
    if (st.active && st.boundaryEncroachment !== 'none' && this.remainingTailClearM <= 0) {
      // Only accumulate post-clearance straddle time once obstacle tail is cleared (never force timer return mid-bypass!)
      this.encroachmentElapsedS += dt;
    } else if (!st.active || st.boundaryEncroachment === 'none') {
      this.encroachmentElapsedS = Math.max(0, this.encroachmentElapsedS - dt * 2.0);
    }
    st.encroachmentElapsedS = this.encroachmentElapsedS;

    if (this.remainingTailClearM > 0) {
      this.remainingTailClearM = Math.max(0, this.remainingTailClearM - dsStep);
    }
    st.remainingTailClearM = this.remainingTailClearM;

    if (!plan.valid || !st.active) return;
    if (st.blocked && !st.stoppingOnly) return;

    st.elapsedDistM += dsStep;
    if (st.stoppingOnly) st.elapsedDistM = Math.min(st.elapsedDistM, st.validatedDistanceM ?? 0);
    const offset = evaluateLocalTrajectoryOffsetAtDs(st, 0);
    const slope = evaluateLocalTrajectorySlopeAtDs(st, 0);
    const curvPreviewDs = clampADAS(0.9 + Math.max(0, vehicle.speed) * 0.10, 0.9, 2.4);
    const curv = evaluateLocalTrajectoryCurvatureAtDs(st, curvPreviewDs);
    st.currentOffsetM = offset;
    st.currentHeadingShiftRad = Math.atan(slope);
    const previewSlope = evaluateLocalTrajectorySlopeAtDs(st, curvPreviewDs);
    st.currentCurvature = curv / (1 + previewSlope * previewSlope) ** 1.5;
    if (st.returnStartDistM !== undefined && st.elapsedDistM >= st.returnStartDistM) st.avoidancePhase = 'RETURN';

    if (
      st.avoidancePhase === 'INITIATE' &&
      Math.abs(st.targetOffsetM) > 0.14 &&
      (Math.abs(offset - st.targetOffsetM) <= Math.max(0.18, Math.abs(st.targetOffsetM) * 0.18) ||
        st.elapsedDistM >= st.transitionLengthM * 0.82)
    ) {
      st.avoidancePhase = 'HOLD';
    }

    // Deactivate cleanly once smoothly settled back to centerline past obstacle tail
    if (
      Math.abs(st.returnTargetOffsetM ?? st.targetOffsetM) < 0.06 &&
      Math.abs(offset) < 0.06 &&
      st.elapsedDistM >= (st.returnStartDistM === undefined ? st.transitionLengthM : st.returnStartDistM + (st.returnLengthM ?? 16)) - 0.5 &&
      this.remainingTailClearM <= 0
    ) {
      st.active = false;
      st.mode = 'center';
      st.avoidancePhase = 'NONE';
      st.startOffsetM = 0;
      st.targetOffsetM = 0;
      st.startSlope = 0;
      st.startSecondDerivative = 0;
      st.currentOffsetM = 0;
      st.currentHeadingShiftRad = 0;
      st.currentCurvature = 0;
      st.elapsedDistM = 0;
      st.remainingTailClearM = 0;
      st.boundaryEncroachment = 'none';
      st.encroachmentElapsedS = 0;
      st.bypassActorId = '';
      st.speedCapMps = Infinity;
      st.reason = '';
      this.lockedTargetOffsetM = 0;
      this.remainingTailClearM = 0;
      this.encroachmentElapsedS = 0;
      this.bypassActorId = '';
    }
  }

  /**
   * 20 Hz drivable-corridor construction + multi-candidate local trajectory evaluation.
   */
  public update(
    _dt: number,
    vehicle: ADASVehicleState,
    plan: ADASPlanSnapshot,
    actors: readonly TrafficActorSnapshot[],
    actorCount: number,
    world: ADASWorldContext,
    config: Readonly<ADASConfig>,
    driverSteeringOverride: boolean,
    manualSignalIntent: TurnSignalRequest,
    leftLane?: Readonly<AdjacentLaneClearance>,
    rightLane?: Readonly<AdjacentLaneClearance>,
    coordinator?: DrivingStrategyCoordinator,
  ): LocalTrajectoryState {
    const st = this.state;
    plan.localTrajectory = st;
    plan.pendingLaneChangeTrajectory = undefined;
    coordinator?.beginTrajectories();
    if (!st.active) {
      st.returnStartDistM = undefined; st.returnLengthM = undefined; st.returnTargetOffsetM = undefined;
    }
    // Route publication can translate the Frenet origin while a maneuver lives on.
    // Rebase the private hold/lock together with the published curve.
    if (st.active) {
      const referenceShift = st.targetOffsetM - this.lockedTargetOffsetM;
      this.driverHoldOffsetM += referenceShift;
      this.lockedTargetOffsetM = st.targetOffsetM;
    }

    if (!plan.valid || plan.sampleCount < 2 || driverSteeringOverride) {
      coordinator?.finishNormal(plan);
      if (driverSteeringOverride) {
        this.driverHoldActive = false;
        this.remainingTailClearM = 0;
        // Manual motion is evaluated afresh by OAC. An inactive rejected
        // autonomous curve must not keep commanding an old road-block stop.
        st.blocked = false; st.collisionFree = true; st.firstCollisionDistanceM = Infinity;
        st.blockingActorId = ''; st.stoppingOnly = false; st.validatedDistanceM = undefined;
      }
      st.active = false;
      st.mode = 'center';
      st.targetOffsetM = 0;
      st.currentOffsetM = 0;
      st.currentHeadingShiftRad = 0;
      st.currentCurvature = 0;
      st.elapsedDistM = 0;
      st.remainingTailClearM = 0;
      st.speedCapMps = Infinity;
      st.boundaryEncroachment = 'none';
      return st;
    }

    const laneChangeExecuting = plan.laneChange.active && plan.laneChange.phase === 'executing';
    // Signaling is an intent only. The validated local continuation remains the lateral owner.
    // Keep the validated receiving-lane continuation through settling. Dropping
    // it here makes ordinary tracking error look like a new lane departure and
    // discards the curve's terminal conditions while the vehicle is centering.

    const laneW = Math.max(2.6, plan.currentLaneWidth || 3.5);
    const k = plan.currentApproachLaneIndex;
    const N = Math.max(1, plan.currentApproachLaneCount);
    const leftB = plan.leftBoundary;
    const rightB = plan.rightBoundary;
    const recoveryOpposing = plan.recoveryBorrowOpposing === true && plan.recoveryBypassDirection === 'left';
    const recovery = plan.recoveryBypassDirection === 'left' || plan.recoveryBypassDirection === 'right';
    const egoHalfW = vehicle.vehicleWidth * 0.5;
    const egoHalfL = vehicle.vehicleLength * 0.5;
    const wheelBase = Math.max(2.0, vehicle.wheelBase);
    const egoSpeed = Math.max(0, vehicle.speed);
    const grip = clampADAS(world.roadGripMultiplier ?? vehicle.roadGripMultiplier ?? 1.0, 0.38, 1.05);
    const safetyLatPad = egoSpeed > 18 ? 0.14 : 0.10;
    const egoEffHalfW = egoHalfW + safetyLatPad;

    // 1. Construct base road & boundary drivable bounds relative to current lane centerline
    let hardLeft = -laneW * 0.5 + 0.06;
    if (recoveryOpposing) hardLeft -= laneW;
    if (k > 0 && leftB !== 'median' && leftB !== 'road-edge') {
      hardLeft = -k * laneW - laneW * 0.5 + 0.10;
    } else if (k === 0 && leftB === 'solid' && !recoveryOpposing) {
      // Edge lane bordered by solid divider (two-way or shoulder): never hard-cross into oncoming
      hardLeft = -laneW * 0.5 + 0.06;
    }

    let hardRight = laneW * 0.5 - 0.06;
    if (k < N - 1 && rightB !== 'median' && rightB !== 'road-edge') {
      hardRight = (N - 1 - k + 0.5) * laneW - 0.10;
    }

    const leftDashLegal = leftB === 'dashed' && !plan.inJunction && !plan.nearJunctionSolidZone;
    const rightDashLegal = rightB === 'dashed' && !plan.inJunction && !plan.nearJunctionSolidZone;
    const softLeft = leftDashLegal ? hardLeft : -laneW * 0.5 + 0.06;
    const softRight = rightDashLegal ? hardRight : laneW * 0.5 - 0.06;

    // 2. Project relevant obstacles into corridor frame & tighten hard barrier bounds
    const maxLookAheadM = Math.max(46, egoSpeed * 3.8 + 20);
    this.obsCount = 0;
    let nearestNominalBlockerIdx = -1;
    let nearestBlockerS = Infinity;

    const samples = plan.samples;
    const sampleCount = plan.sampleCount;
    this.roadSurface.prepare(plan, world, vehicle);
    const nActors = Math.min(actors.length, actorCount);

    for (let i = 0; i < nActors && this.obsCount < MAX_CORRIDOR_OBSTACLES; i++) {
      const a = actors[i]!;
      const pObs = this.obsPool[this.obsCount]!;
      if (!this.projectActorIntoLocalFrame(a, vehicle, plan, samples, sampleCount, pObs)) continue;
      pObs.sweepSpeed = actorPredictionSpeedBound(a, world.simulationTime);

      // Keep actors within lateral reach & ahead horizon (including side-by-side and just-passed tail overlap)
      if (pObs.sRel + pObs.projHalfLong < -egoHalfL - 4.5 || pObs.sRel - pObs.projHalfLong > maxLookAheadM) {
        continue;
      }
      if (Math.abs(pObs.dRel) > Math.max(laneW * 1.85, 6.5) + pObs.projHalfLat) {
        continue;
      }

      // Skip harmless roadside posts/boards outside road surface
      const isInfra = pObs.isInfrastructure;
      if (isInfra && pObs.dRel + pObs.projHalfLat < hardLeft - 0.05 && pObs.dRel < 0) continue;
      if (isInfra && pObs.dRel - pObs.projHalfLat > hardRight + 0.05 && pObs.dRel > 0) continue;


      // A finite fixture occupies its own longitudinal interval, not the whole
      // road. Keep it in obsPool for the full swept OBB check below. Only the
      // authored road boundaries define hardLeft/hardRight; even a centre pier
      // must leave the left and right passing alternatives available to search.

      // Track whether any static/stopped/very-slow obstacle overlaps nominal lane center corridor
      const slowOrStatic = pObs.isStatic || pObs.vLong < Math.max(2.0, plan.currentSpeedLimitMps * 0.45);
      const overlapsCenter = Math.abs(pObs.dRel) <= egoEffHalfW + pObs.projHalfLat + 0.16;
      if (slowOrStatic && overlapsCenter && pObs.sRel + pObs.projHalfLong > -egoHalfL - 0.4) {
        if (pObs.sRel < nearestBlockerS) {
          nearestBlockerS = pObs.sRel;
          nearestNominalBlockerIdx = this.obsCount;
        }
      }

      this.obsCount++;
    }

    // Bounded stable risk ordering; every accepted actor still participates in collision checks.
    for (let i = 0; i < this.obsCount; i++) {
      const o = this.obsPool[i]!;
      const futureD = o.dRel + o.vLat * 3;
      const crossRisk = Math.min(Math.abs(o.dRel), Math.abs(futureD), o.dRel * futureD <= 0 ? 0 : Infinity);
      o.risk = Math.max(0, o.sRel - o.projHalfLong - egoHalfL) / Math.max(1, egoSpeed - o.vLong) +
        Math.max(0, crossRisk - egoEffHalfW - o.projHalfLat) * 3;
    }
    for (let i = 1; i < this.obsCount; i++) {
      const value = this.obsPool[i]!;
      let j = i;
      while (j > 0 && this.obsPool[j - 1]!.risk > value.risk) { this.obsPool[j] = this.obsPool[j - 1]!; j--; }
      this.obsPool[j] = value;
    }
    nearestNominalBlockerIdx = -1; nearestBlockerS = Infinity;
    for (let i = 0; i < this.obsCount; i++) {
      const o = this.obsPool[i]!;
      if ((o.isStatic || o.vLong < Math.max(2, plan.currentSpeedLimitMps * 0.45)) &&
          Math.abs(o.dRel) <= egoEffHalfW + o.projHalfLat + 0.16 && o.sRel + o.projHalfLong > -egoHalfL - 0.4 && o.sRel < nearestBlockerS) {
        nearestBlockerS = o.sRel; nearestNominalBlockerIdx = i;
      }
    }

    // Clamp driver-offset hold cleanly once tail cleared & blocker passed, or if encroaching boundaries too long
    const encroachingLine =
      Math.abs(this.driverHoldOffsetM) + egoEffHalfW > laneW * 0.5 + 0.04;
    if (this.driverHoldActive) {
      if (
        this.driverHoldOffsetM - egoEffHalfW < hardLeft ||
        this.driverHoldOffsetM + egoEffHalfW > hardRight ||
        (this.remainingTailClearM <= 0 &&
          nearestNominalBlockerIdx < 0 &&
          ((encroachingLine && this.encroachmentElapsedS > 4.5) ||
            (this.driverHoldElapsedS > 4.2 && egoSpeed > 6.0)))
      ) {
        this.driverHoldActive = false;
      }
    }

    st.corridorLeftHardM = hardLeft;
    st.corridorRightHardM = hardRight;
    st.corridorLeftSoftM = Math.max(hardLeft, softLeft);
    st.corridorRightSoftM = Math.min(hardRight, softRight);

    // Early clean center path when no obstacles threaten drivable corridor, no driver hold, and no active bypass return
    let hasCorridorThreat = false;
    for (let i = 0; i < this.obsCount; i++) {
      const o = this.obsPool[i]!;
      const dFuture = o.dRel + o.vLat * 3;
      const nearestD = Math.min(Math.abs(o.dRel), Math.abs(dFuture), o.dRel * dFuture <= 0 ? 0 : Infinity);
      if (nearestD <= egoEffHalfW + o.projHalfLat + 0.16 && o.sRel + o.projHalfLong > -egoHalfL) { hasCorridorThreat = true; break; }
      const forecast = o.actor?.predictedTrajectory;
      let priorD = o.dRel;
      if (forecast) for (let j = 0; j < forecast.length; j++) {
        const point = forecast[j]!;
        if (point.timestamp < world.simulationTime || point.timestamp > world.simulationTime + Math.max(4, maxLookAheadM / Math.max(3.5, egoSpeed))) continue;
        if (!projectOnADASPath(point.x, point.z, plan, this.projection)) continue;
        const futureS = this.projection.s - plan.egoS, futureD = this.projection.d;
        if (futureS + o.projHalfLong > -egoHalfL && futureS - o.projHalfLong < maxLookAheadM &&
            (Math.abs(futureD) <= egoEffHalfW + o.projHalfLat + 0.16 || priorD * futureD <= 0)) hasCorridorThreat = true;
        priorD = futureD;
      }
      if (hasCorridorThreat) break;
    }
    const hasObstacleOrReturnNeed =
      hasCorridorThreat || this.driverHoldActive || this.remainingTailClearM > 0 || st.active ||
      (plan.laneChange.active && plan.laneChange.phase !== 'settling') || recoveryOpposing || coordinator?.bottleneck.decision.active;
    if (!hasObstacleOrReturnNeed) {
      coordinator?.finishNormal(plan);
      st.active = false;
      st.blocked = false; st.collisionFree = true;
      st.mode = 'center';
      st.avoidancePhase = 'NONE';
      st.startOffsetM = 0;
      st.targetOffsetM = 0;
      st.currentOffsetM = 0;
      st.currentHeadingShiftRad = 0;
      st.currentCurvature = 0;
      st.elapsedDistM = 0;
      st.remainingTailClearM = 0;
      st.boundaryEncroachment = 'none';
      st.speedCapMps = Infinity;
      st.reason = '';
      this.lockedTargetOffsetM = 0;
      return st;
    }

    // If vehicle cannot physically fit inside hard bounds anywhere, abort offset planning cleanly
    if (hardRight - hardLeft < egoEffHalfW * 2.0) {
      st.active = false;
      st.mode = 'center';
      st.avoidancePhase = 'NONE';
      st.targetOffsetM = 0;
      st.speedCapMps = 0;
      st.blocked = true;
      st.collisionFree = false;
      st.firstCollisionDistanceM = Math.max(0, nearestBlockerS - egoHalfL);
      st.reason = '物理可行驶走廊不足';
      return st;
    }

    // Current offset state from where the next smooth candidate S-curve starts
    const physicalProjectionValid = projectOnADASPath(vehicle.x, vehicle.z, plan, this.projection);
    const currentActualLat = physicalProjectionValid ? this.projection.d : 0;
    const currentReferenceYaw = physicalProjectionValid ? this.projection.yaw : vehicle.yaw;
    const trackingLostThresholdM = Math.max(0.45, laneW * 0.14);
    const physicalTrackingLost = st.active && !plan.laneChange.active && nearestBlockerS < Math.max(25, egoSpeed * 2) &&
      Math.abs(currentActualLat - st.currentOffsetM) > trackingLostThresholdM;
    if (st.active && (st.blocked || physicalTrackingLost)) {
      // An invalid, braking continuation is not a live trajectory lock. The
      // physical car may have moved back inside the road while it was rejected.
      // Never keep testing its frozen old pose and manufacture a permanent stop.
      st.startOffsetM = currentActualLat; st.currentOffsetM = currentActualLat;
      st.startSlope = physicalPathSlope(vehicle, currentReferenceYaw);
      st.startSecondDerivative = physicalPathSecondDerivative(vehicle, currentReferenceYaw, samples[plan.egoSampleIndex]!.curvature);
      st.elapsedDistM = 0; st.planningSpeedMps = undefined;
      st.currentHeadingShiftRad = Math.atan(st.startSlope);
      st.currentCurvature = st.startSecondDerivative / (1 + st.startSlope * st.startSlope) ** 1.5;
    }
    const dNow = st.active ? st.currentOffsetM : currentActualLat;

    // Update bypassed tail clearance gate across INITIATE -> HOLD -> CLEAR:
    // Lock full vehicle length + rear overhang + speed-scaled tail safety margin as soon as avoidance starts (not only after |dNow| > 0.24!)
    const rearOverhangEst = vehicle.dynamicsProfile?.rearOverhangM ?? Math.max(0.5, (vehicle.vehicleLength - wheelBase) * 0.5);
    const activeBypassRefD =
      st.active && Math.abs(st.targetOffsetM) > Math.abs(dNow) ? st.targetOffsetM : dNow;
    const clearMarginM = clampADAS(2.4 + egoSpeed * 0.18, 2.4, 4.8);
    for (let i = 0; i < this.obsCount; i++) {
      const o = this.obsPool[i]!;
      const slowOrStatic = o.isStatic || o.vLong < Math.max(2.0, plan.currentSpeedLimitMps * 0.45);
      const obsCenterConflict = slowOrStatic && Math.abs(o.dRel) <= egoEffHalfW + o.projHalfLat + 0.24;
      if (
        obsCenterConflict &&
        o.sRel < 28.0 &&
        Math.abs(activeBypassRefD) > 0.18 &&
        Math.abs(o.dRel - activeBypassRefD) > egoEffHalfW + o.projHalfLat * 0.30
      ) {
        const tailClearDistM = (o.sRel + o.projHalfLong) + egoHalfL + rearOverhangEst + clearMarginM;
        if (tailClearDistM > this.remainingTailClearM) {
          this.remainingTailClearM = tailClearDistM;
          this.bypassActorId = o.id;
        }
      }
    }
    st.remainingTailClearM = this.remainingTailClearM;
    st.bypassActorId = this.bypassActorId;

    // 3. Build discrete candidate continuous lateral offsets (zero heap allocations)
    this.candidateCount = 0;
    const pushCandidate = (d: number) => {
      if (!Number.isFinite(d) || this.candidateCount >= MAX_CANDIDATES) return;
      if (d - egoEffHalfW < hardLeft || d + egoEffHalfW > hardRight) return;
      // A still-live tail lock is a safety constraint, not just a small score
      // bonus. Do not choose a closer-to-centre edge candidate through that tail.
      if (this.remainingTailClearM > .1 && st.active && Math.abs(this.lockedTargetOffsetM) > .16 &&
          Math.abs(d) < Math.abs(this.lockedTargetOffsetM) - .08) return;
      for (let j = 0; j < this.candidateCount; j++) {
        if (Math.abs(this.candidates[j]! - d) < 0.08) return;
      }
      this.candidates[this.candidateCount++] = d;
    };

    const inCommittedAvoidPhase =
      st.active &&
      (st.avoidancePhase === 'INITIATE' || st.avoidancePhase === 'HOLD' || st.avoidancePhase === 'CLEAR') &&
      Math.abs(this.lockedTargetOffsetM) > 0.16 &&
      (nearestNominalBlockerIdx >= 0 || this.remainingTailClearM > 0.1);
    const tailLocked = this.remainingTailClearM > 0.1 || inCommittedAvoidPhase;
    if (!tailLocked) {
      pushCandidate(0);
    } else {
      // A completed lane change rebases the held world trajectory to offset 0
      // in the receiving lane. Keep that exact target while the old-lane tail
      // lock lives on; zero here no longer means returning to the old lane.
      pushCandidate(this.lockedTargetOffsetM);
    }
    if (st.active && Math.abs(this.lockedTargetOffsetM) > 0.12) {
      pushCandidate(this.lockedTargetOffsetM);
    }
    if (this.driverHoldActive && Math.abs(this.driverHoldOffsetM) > 0.14) {
      pushCandidate(this.driverHoldOffsetM);
    }
    if (coordinator && Number.isFinite(coordinator.preferredOffset)) pushCandidate(coordinator.preferredOffset);

    // In-lane left/right edge-hug offsets (stay inside lane boundaries completely)
    const inLaneMaxLeft = Math.max(hardLeft + egoEffHalfW, -(laneW * 0.5 - egoHalfW - 0.12));
    const inLaneMaxRight = Math.min(hardRight - egoEffHalfW, +(laneW * 0.5 - egoHalfW - 0.12));
    if (inLaneMaxLeft < -0.15) pushCandidate(inLaneMaxLeft);
    if (inLaneMaxRight > 0.15) pushCandidate(inLaneMaxRight);
    if (inLaneMaxLeft * 0.55 < -0.15) pushCandidate(inLaneMaxLeft * 0.55);
    if (inLaneMaxRight * 0.55 > 0.15) pushCandidate(inLaneMaxRight * 0.55);

    // Partial straddle / encroachment candidates (both dashed or conditional solid when avoiding blocker)
    // Borrow only the occupied strip. Full-lane gap flags are not a substitute
    // for the per-candidate, timed, complete-body sweep below.
    const allowPartialLeft =
      ((k > 0 && leftB !== 'median' && leftB !== 'road-edge') || recoveryOpposing) && !plan.inJunction;
    const allowPartialRight =
      k < N - 1 && rightB !== 'median' && rightB !== 'road-edge' && !plan.inJunction;
    const inGore =
      plan.upcomingJunction.valid &&
      plan.upcomingJunction.isRampTransition &&
      plan.upcomingJunction.distanceToJunctionEntryM < 42;
    const hasStaticOrStoppedBlocker =
      !inGore &&
      ((nearestNominalBlockerIdx >= 0 &&
        (this.obsPool[nearestNominalBlockerIdx]!.isStatic || this.obsPool[nearestNominalBlockerIdx]!.vLong < 1.2)) ||
        (this.remainingTailClearM > 0 && st.active && st.boundaryEncroachment !== 'none'));
    const antiStraddleExpired =
      !laneChangeExecuting && nearestNominalBlockerIdx < 0 && this.remainingTailClearM <= 0 && this.encroachmentElapsedS > 5.0;
    const allowEmergencySolidLeft =
      allowPartialLeft &&
      !plan.derivedLaneGeometry &&
      hasStaticOrStoppedBlocker &&
      !antiStraddleExpired &&
      (leftB === 'solid' || plan.nearJunctionSolidZone || recoveryOpposing);
    const allowEmergencySolidRight =
      allowPartialRight &&
      !plan.derivedLaneGeometry &&
      hasStaticOrStoppedBlocker &&
      !antiStraddleExpired &&
      (rightB === 'solid' || plan.nearJunctionSolidZone);

    if (allowPartialLeft && (leftDashLegal || allowEmergencySolidLeft)) {
      pushCandidate(-laneW * 0.36);
      pushCandidate(-laneW * 0.56);
      pushCandidate(-laneW * 0.78);
    }
    if (allowPartialRight && (rightDashLegal || allowEmergencySolidRight)) {
      pushCandidate(+laneW * 0.36);
      pushCandidate(+laneW * 0.56);
      pushCandidate(+laneW * 0.78);
    }

    // Exact tangent-clearance candidates around nearest blocking obstacle in nominal lane
    if (nearestNominalBlockerIdx >= 0) {
      const blk = this.obsPool[nearestNominalBlockerIdx]!;
      const passPad = clampADAS(config.obstacleBypassLateralMarginM * 0.55, 0.25, 0.55);
      const passL = blk.dRel - (blk.projHalfLat + egoEffHalfW + passPad);
      const passR = blk.dRel + (blk.projHalfLat + egoEffHalfW + passPad);
      if (passL >= hardLeft + egoEffHalfW && (passL >= softLeft + egoEffHalfW || (allowPartialLeft && (leftDashLegal || allowEmergencySolidLeft)))) {
        pushCandidate(passL);
      }
      if (passR <= hardRight - egoEffHalfW && (passR <= softRight - egoEffHalfW || (allowPartialRight && (rightDashLegal || allowEmergencySolidRight)))) {
        pushCandidate(passR);
      }
    }

    if (laneChangeExecuting) {
      this.candidateCount = 0;
      pushCandidate((plan.laneChange.toLaneIndex - plan.currentApproachLaneIndex) * laneW);
    }
    if (recovery) {
      this.candidateCount = 0;
      if (st.active && st.returnStartDistM !== undefined) pushCandidate(st.targetOffsetM);
      else {
        const blocker = nearestNominalBlockerIdx >= 0 ? this.obsPool[nearestNominalBlockerIdx]! : null;
        const sign = plan.recoveryBypassDirection === 'left' ? -1 : 1;
        if (blocker) pushCandidate(blocker.dRel + sign * (blocker.projHalfLat + egoEffHalfW + clampADAS(config.obstacleBypassLateralMarginM * 0.55, 0.25, 0.55)));
        pushCandidate(sign * laneW);
      }
    }

    // 4. Score every candidate trajectory by swept-body OBB collision + safety + rules + comfort + continuity
    // Validate comfort at the allowed cruise/overtake speed, so acceleration during
    // a maneuver never invalidates a curve checked only at its starting speed.
    let vPlan = Math.max(.65, egoSpeed || Math.min(8, plan.currentSpeedLimitMps));
    let comfortSpeed = plan.overtaking.active
      ? Math.max(vPlan, plan.currentSpeedLimitMps, plan.overtaking.overtakeTargetSpeedMps) : vPlan;
    const cruiseSpeed = vPlan;
    this.speedCandidates[0] = coordinator?.speeds[0] ?? vPlan;
    this.speedCandidates[1] = coordinator?.speeds[1] ?? Math.min(vPlan, Math.max(1.8, (egoSpeed || vPlan) * .55));
    this.speedCandidates[2] = coordinator?.speeds[2] ?? Math.min(vPlan, 1.8);
    this.speedCandidates[3] = coordinator?.speeds[3] ?? Math.min(vPlan, .65);
    this.arrivalProfiles[0]!.build(egoSpeed, vehicle.acceleration, this.speedCandidates[0]!,
      Math.min(1.4, vehicle.dynamicsProfile?.peakAccelMps2 ?? 1.4), config.maxNormalDecelMps2 * Math.max(.65, grip), config.jerkComfortLimitMps3);
    let arrival = this.arrivalProfiles[0]!;
    const frontOverhang = vehicle.dynamicsProfile?.frontOverhangM ?? Math.max(0.5, (vehicle.vehicleLength - wheelBase) * 0.5);
    const rearOverhang = vehicle.dynamicsProfile?.rearOverhangM ?? frontOverhang;
    const minTurnRadius = vehicle.dynamicsProfile?.minTurningRadiusM ?? 5.5;
    const laneChangeLatAccel = plan.laneChange.maxLatAccelMps2 ?? config.laneChangeMaxLatAccelMps2 * grip;
    const maxLatAccel = Math.max(0.65, laneChangeExecuting ? laneChangeLatAccel : config.laneChangeMaxLatAccelMps2 * grip);
    const maxLatJerk = laneChangeExecuting
      ? plan.laneChange.maxLatJerkMps3 ?? (plan.laneChange.reason === 'obstacle' ? config.jerkNormalLimitMps3 * 0.85 : config.jerkComfortLimitMps3) * grip
      : this.driverHoldActive ? config.jerkNormalLimitMps3 * grip
        : clampADAS(config.jerkNormalLimitMps3 * 0.65 * grip, 1.35, 3.6);
    const egoLongPad = egoSpeed < 5.0 ? 0.55 : 0.85;
    const obsLongPad = egoSpeed < 5.0 ? 0.25 : 0.35;

    let bestOffset = NaN;
    let bestCost = Infinity;
    let bestMinClearance = Infinity;
    let bestTouchesSolid = false;
    let bestSolidSide: 'none' | 'left_solid' | 'right_solid' | 'dashed_neighbor' = 'none';
    let currentLockedStillFeasible = false;
    let lockedBestCost = Infinity;
    let anyFeasible = false;

    let evaluatingPending = false;
    const pendingDelayM = plan.laneChange.phase === 'signaling' ? this.arrivalProfiles[0]!.distanceAt(
      Math.max(0, plan.laneChange.signalLeadSeconds - plan.laneChange.elapsedSeconds)) : 0;
    const initialSlope = st.active ? evaluateLocalTrajectorySlopeAtDs(st, 0) :
      physicalPathSlope(vehicle, currentReferenceYaw);
    const initialSecond = st.active ? evaluateLocalTrajectoryCurvatureAtDs(st, 0) :
      physicalPathSecondDerivative(vehicle, currentReferenceYaw, samples[plan.egoSampleIndex]!.curvature);
    const initialBodyDelta = wrapADASAngle(vehicle.yaw - (currentReferenceYaw - Math.atan(initialSlope)));
    // Driver motion can already exceed the comfort envelope at handoff. C2
    // cannot erase that initial acceleration instantaneously. Permit no higher
    // peak than that measured initial value, and never use a higher target speed
    // to enlarge it. Collision, physical radius and jerk checks remain intact.
    const inheritedLatLimit = Math.max(maxLatAccel, Math.abs(initialSecond) * egoSpeed * egoSpeed);
    const prepareCandidate = (target: number, compact = true, stopping = false): boolean => {
      const curve = this.candidateCurve;
      Object.assign(curve, st);
      const slowingManeuver = !plan.overtaking.active &&
        vPlan < (st.planningSpeedMps ?? vPlan) * 0.80;
      if (!laneChangeExecuting && st.active && !st.blocked && !st.stoppingOnly && Math.abs(target - st.targetOffsetM) < .08 &&
          timedLocalTrajectoryFeasible(st, arrival, inheritedLatLimit, maxLatJerk, minTurnRadius)) {
        curve.timedSpeedValidated = true;
        return true;
      }
      if (st.active && Math.abs(target - st.targetOffsetM) < 0.08 && !slowingManeuver &&
          comfortSpeed <= (st.planningSpeedMps ?? 0) + .05) return true;
      curve.active = true;
      curve.timedSpeedValidated = !laneChangeExecuting;
      curve.stoppingOnly = false; curve.validatedDistanceM = undefined;
      curve.startOffsetM = dNow; curve.currentOffsetM = dNow; curve.targetOffsetM = target;
      curve.startSlope = initialSlope; curve.startSecondDerivative = initialSecond;
      curve.elapsedDistM = 0;
      curve.returnStartDistM = undefined; curve.returnLengthM = undefined; curve.returnTargetOffsetM = undefined;
      curve.planningSpeedMps = comfortSpeed;
      curve.predictionTimestamp = world.simulationTime; curve.predictionInitialSpeedMps = egoSpeed;
      curve.predictionInitialAccelMps2 = vehicle.acceleration;
      curve.predictionAccelLimitMps2 = Math.min(1.4, vehicle.dynamicsProfile?.peakAccelMps2 ?? 1.4);
      const delta = Math.abs(target - dNow);
      const duration = Math.max(Math.sqrt(5.773503 * delta / maxLatAccel), Math.cbrt(60 * delta / maxLatJerk));
      const tightObstacleAvoidance = !laneChangeExecuting && !recovery && nearestBlockerS < 18;
      const minTransition = compact && tightObstacleAvoidance && vPlan < 3.5 && egoSpeed < 3.5 ? 8 : 16;
      curve.transitionLengthM = Math.max(minTransition, vPlan * duration, Math.sqrt(delta * minTurnRadius * 5.8));
      if (Math.abs(target) < 0.08 && Math.abs(dNow) > 0.18) curve.transitionLengthM *= 1.22;
      // A braking-only curve need not complete a comfortable lane change. Use
      // the existing road-turn comfort envelope and normal braking jerk to
      // arrest inherited lateral motion before the physical road edge.
      const accelLimit = stopping ? Math.max(inheritedLatLimit, config.maxComfortLateralAccelMps2 * grip) : inheritedLatLimit;
      const jerkLimit = stopping ? config.jerkNormalLimitMps3 * 1.8 * grip : maxLatJerk;
      if (!stopping && laneChangeExecuting ? !fitLocalTrajectoryLimits(curve, comfortSpeed, accelLimit, jerkLimit, minTurnRadius) :
          !fitTimedLocalTrajectoryLimits(curve, arrival, vPlan, egoSpeed, accelLimit, jerkLimit, minTurnRadius)) return false;
      if (vPlan < egoSpeed * .8) curve.planningSpeedMps = vPlan;
      if (recovery && nearestNominalBlockerIdx >= 0) {
        const blocker = this.obsPool[nearestNominalBlockerIdx]!;
        const ret = this.returnCurve;
        ret.active = true; ret.startOffsetM = target; ret.targetOffsetM = 0;
        ret.startSlope = 0; ret.startSecondDerivative = 0; ret.elapsedDistM = 0; ret.transitionLengthM = 16;
        if (!fitLocalTrajectoryLimits(ret, comfortSpeed, maxLatAccel, maxLatJerk, minTurnRadius)) return false;
        curve.returnStartDistM = Math.max(curve.transitionLengthM, blocker.sRel + blocker.projHalfLong + egoHalfL + rearOverhangEst + clearMarginM);
        curve.returnLengthM = ret.transitionLengthM; curve.returnTargetOffsetM = 0;
      }
      return true;
    };
    // Midpoint cells cover the space between samples: translation plus corner swing
    // is included in the box pad, rather than assuming a handful of poses is a sweep.
    const sweptStepM = 0.75;
    const evalCandidateAtS = (sSample: number): { ok: boolean; minClear: number } => {
      const result = this.evalResult;
      result.ok = true; result.minClear = Infinity;
      const tSample = arrival.at(sSample);
      if (!Number.isFinite(tSample)) { result.ok = false; return result; }
      const curve = this.candidateCurve;
      const beforePending = evaluatingPending && sSample < pendingDelayM;
      const evaluatedCurve = beforePending ? st : curve;
      const curveDs = evaluatingPending && !beforePending ? sSample - pendingDelayM : sSample;
      const dSample = evaluatedCurve.active ? evaluateLocalTrajectoryOffsetAtDs(evaluatedCurve, curveDs) : dNow;
      const slope = evaluatedCurve.active ? evaluateLocalTrajectorySlopeAtDs(evaluatedCurve, curveDs) : initialSlope;
      sampleADASPath(plan, plan.egoS + sSample, this.pose);
      const pathK = Math.abs(samples[this.pose.index]!.curvature);
      const relYaw = Math.atan(slope);
      const worldYaw = sSample === 0 ? vehicle.yaw : trajectoryBodyYaw(this.pose.yaw, slope, sSample, initialBodyDelta, wheelBase);
      const egoX = sSample === 0 ? vehicle.x : this.pose.x + Math.cos(this.pose.yaw) * dSample;
      const egoZ = sSample === 0 ? vehicle.z : this.pose.z - Math.sin(this.pose.yaw) * dSample;
      const sameRoadReference = samples[this.pose.index]!.sectionIndex === samples[plan.egoSampleIndex]!.sectionIndex;
      // A completed lane change republishes the receiving-lane reference before
      // the next section. Its present-frame offset is not an extra lane on that
      // future reference. Current-section physical edges remain mandatory.
      if (this.obsCount > 0 && (sameRoadReference || !plan.laneChange.active) &&
          !this.roadSurface.contains(egoX, egoZ, worldYaw, egoHalfL, egoEffHalfW, this.pose.index)) {
        result.ok = false; result.minClear = -1;
        this.firstCollisionM = Math.min(this.firstCollisionM, Math.max(0, sSample - .75));
        return result;
      }
      const swingPad = Math.min(0.28, (wheelBase * 0.25 + frontOverhang * 0.35 + rearOverhang * 0.25) * (Math.abs(relYaw) + pathK * 1.8));
      const curvature = Math.abs(evaluateLocalTrajectoryCurvatureAtDs(curve, sSample)) + pathK;
      const sweepPad = sweptStepM * 0.5 * (1 + Math.abs(slope)) +
        Math.hypot(egoHalfL, egoEffHalfW) * Math.min(1, curvature * sweptStepM * 0.5);
      const initialSwing = Math.min(0.28, (wheelBase * 0.25 + frontOverhang * 0.35 + rearOverhang * 0.25) * Math.abs(Math.atan(initialSlope)));
      // An already displaced driver release may rejoin the road without an
      // impossible instantaneous translation. It may never widen that excursion.
      const recoveryLeft = Math.min(hardLeft, dNow - egoEffHalfW - initialSwing * 0.5);
      const recoveryRight = Math.max(hardRight, dNow + egoEffHalfW + initialSwing * 0.5);
      if (dSample - egoEffHalfW - swingPad * 0.5 < recoveryLeft - 1e-5 || dSample + egoEffHalfW + swingPad * 0.5 > recoveryRight + 1e-5) {
        result.ok = false; result.minClear = -1;
        this.firstCollisionM = Math.min(this.firstCollisionM, sSample);
        return result;
      }
      for (let oi = 0; oi < this.obsCount; oi++) {
        const o = this.obsPool[oi]!, actor = o.actor!;
        predictADASActor(actor, world.simulationTime, tSample, this.predicted);
        const heightShift = this.predicted.y - actor.y;
        if ((actor.minHeight ?? actor.y) + heightShift > this.pose.y + (vehicle.vehicleHeight ?? 1.9) ||
            (actor.maxHeight ?? actor.y + actor.height) + heightShift < this.pose.y + 0.12) continue;
        const distance = Math.hypot(this.predicted.x - egoX, this.predicted.z - egoZ);
        const halfWindow = arrival.halfWindow(sSample, sweptStepM);
        const actorSweep = o.sweepSpeed * halfWindow + actorPredictionTurnPad(actor, world.simulationTime, tSample, halfWindow);
        if (distance > egoHalfL + egoEffHalfW + o.halfL + o.halfW + sweepPad + actorSweep + 3) continue;
        const clearance = obbSeparation(-egoZ, egoX, frenetBoxAngle(worldYaw, 0),
          egoHalfL + egoLongPad + sweepPad, egoEffHalfW + swingPad,
          -this.predicted.z, this.predicted.x, frenetBoxAngle(this.predicted.yaw, 0),
          o.halfL + obsLongPad + actorSweep, o.halfW + 0.08 + actorSweep);
        result.minClear = Math.min(result.minClear, clearance);
        if (clearance <= 0) {
          result.ok = false; result.minClear = -1;
          this.firstCollisionM = Math.min(this.firstCollisionM, Math.max(0, sSample - sweptStepM));
          return result;
        }
      }
      return result;
    };
    this.firstCollisionM = Infinity;
    let pendingSafe = false;
    plan.pendingLaneChangeTrajectory = undefined;
    if (plan.laneChange.active && plan.laneChange.phase === 'signaling') {
      const curve = this.candidateCurve;
      Object.assign(curve, st);
      curve.active = true; curve.mode = 'lane_change'; curve.elapsedDistM = 0;
      curve.returnStartDistM = undefined; curve.returnLengthM = undefined; curve.returnTargetOffsetM = undefined;
      curve.startOffsetM = st.active ? evaluateLocalTrajectoryOffsetAtDs(st, pendingDelayM) : dNow;
      curve.currentOffsetM = curve.startOffsetM;
      curve.startSlope = st.active ? evaluateLocalTrajectorySlopeAtDs(st, pendingDelayM) : initialSlope;
      curve.startSecondDerivative = st.active ? evaluateLocalTrajectoryCurvatureAtDs(st, pendingDelayM) : 0;
      curve.targetOffsetM = (plan.laneChange.toLaneIndex - plan.currentApproachLaneIndex) * laneW;
      curve.transitionLengthM = Math.max(16, vPlan * plan.laneChange.durationSeconds);
      curve.planningSpeedMps = comfortSpeed;
      pendingSafe = fitTimedLocalTrajectoryLimits(curve, arrival, vPlan, egoSpeed, laneChangeLatAccel,
        plan.laneChange.maxLatJerkMps3 ?? (plan.laneChange.reason === 'obstacle' ? config.jerkNormalLimitMps3 * 0.85 : config.jerkComfortLimitMps3) * grip,
        minTurnRadius, pendingDelayM);
      evaluatingPending = true;
      if (pendingSafe) {
        for (let q = 0; q <= Math.min(210, pendingDelayM + curve.transitionLengthM + 8); q += sweptStepM) {
          if (!evalCandidateAtS(q).ok) { pendingSafe = false; break; }
        }
      }
      evaluatingPending = false;
      if (pendingSafe) {
        Object.assign(this.pendingLaneChange, curve);
        this.pendingLaneChange.collisionFree = true;
        plan.pendingLaneChangeTrajectory = this.pendingLaneChange;
      }
    }
    if (pendingSafe && !st.active) {
      // A checked signaled full change is already a feasible candidate. Do not
      // start a competing unsignaled partial maneuver during its signal lead.
      // Its complete delayed sweep was checked above; retain the current lane
      // until the route clock authorizes execution of the future publication.
      st.blocked = false; st.collisionFree = true; st.speedCapMps = Infinity;
      coordinator?.offerTrajectory(this.pendingLaneChange, true, Infinity, 0, this.speedCandidates[0]!, plan, vehicle);
      coordinator?.selectTrajectory(plan);
      return st;
    }
    this.firstCollisionM = Infinity;
    Object.assign(this.candidateCurve, st);
    if (!st.active) {
      this.candidateCurve.active = true;
      this.candidateCurve.startOffsetM = dNow; this.candidateCurve.targetOffsetM = dNow;
      this.candidateCurve.startSlope = initialSlope; this.candidateCurve.startSecondDerivative = initialSecond;
      this.candidateCurve.elapsedDistM = 0; this.candidateCurve.transitionLengthM = Math.max(16, vPlan * 3);
    }
    for (let sCheck = 0; sCheck <= Math.min(195, maxLookAheadM); sCheck += sweptStepM) {
      if (!evalCandidateAtS(sCheck).ok) break;
    }
    const continuationCollisionM = this.firstCollisionM;
    this.firstCollisionM = Infinity;
    st.blocked = false; st.collisionFree = true; st.firstCollisionDistanceM = Infinity; st.blockingActorId = '';

    for (let speedIndex = 0; speedIndex < 4; speedIndex++) {
      if (speedIndex > 0 && anyFeasible) break;
      if (speedIndex > 0 && Math.abs(this.speedCandidates[speedIndex]! - this.speedCandidates[speedIndex - 1]!) < .05) continue;
      // Lower speed tables are costly at crawl speed. Build them only when the
      // preceding tier actually failed; normal cruising never uses those clocks.
      if (speedIndex > 0) this.arrivalProfiles[speedIndex]!.build(egoSpeed, vehicle.acceleration,
        this.speedCandidates[speedIndex]!, Math.min(1.4, vehicle.dynamicsProfile?.peakAccelMps2 ?? 1.4),
        config.maxNormalDecelMps2 * Math.max(.65, grip), config.jerkComfortLimitMps3);
      vPlan = this.speedCandidates[speedIndex]!; arrival = this.arrivalProfiles[speedIndex]!;
      comfortSpeed = Math.max(vPlan, egoSpeed);
      if (plan.overtaking.active && speedIndex === 0) comfortSpeed = Math.max(comfortSpeed, plan.currentSpeedLimitMps, plan.overtaking.overtakeTargetSpeedMps);
      for (let c = 0; c < this.candidateCount; c++) {
        const dCand = this.candidates[c]!;
        const deltaD = Math.abs(dCand - dNow);
        // A second C2 segment may pass a longitudinally staggered obstacle on the
        // other side. It starts only after the full body clears the first one.
        // Both segments are admitted as one swept publication, never spliced later.
        const shapeCount = recovery || laneChangeExecuting ? 1 : vPlan < 3.5 && egoSpeed < 3.5 ? 6 : 3;
        for (let shape = 0; shape < shapeCount; shape++) {
          const weave = shape % 3;
          if (!prepareCandidate(dCand, shape < 3)) continue;
          if (weave) {
            if (nearestNominalBlockerIdx < 0) continue;
            const first = this.obsPool[nearestNominalBlockerIdx]!;
            let second: ProjectedCorridorObstacle | null = null;
            for (let oi = 0; oi < this.obsCount; oi++) {
              const o = this.obsPool[oi]!;
              if (!o.isStatic || o.sRel < first.sRel + first.projHalfLong + o.projHalfLong + 8 ||
                  Math.abs(o.dRel - dCand) > egoEffHalfW + o.projHalfLat + .3) continue;
              if (!second || o.sRel < second.sRel) second = o;
            }
            if (!second) continue;
            const sign = weave === 1 ? -1 : 1;
            const target = second.dRel + sign * (second.projHalfLat + egoEffHalfW + .35);
            if (target - egoEffHalfW < hardLeft || target + egoEffHalfW > hardRight) continue;
            const leftCross = target - egoEffHalfW < -laneW * .5 + .02;
            const rightCross = target + egoEffHalfW > laneW * .5 - .02;
            if ((leftCross && (!allowPartialLeft || !leftDashLegal && !allowEmergencySolidLeft)) ||
                (rightCross && (!allowPartialRight || !rightDashLegal && !allowEmergencySolidRight))) continue;
            const ret = this.returnCurve;
            ret.active = true; ret.startOffsetM = dCand; ret.targetOffsetM = target;
            ret.startSlope = 0; ret.startSecondDerivative = 0; ret.elapsedDistM = 0;
            ret.returnStartDistM = undefined; ret.returnLengthM = undefined; ret.returnTargetOffsetM = undefined;
            ret.transitionLengthM = Math.max(shape >= 3 ? 16 : 6, vPlan * 2, Math.sqrt(Math.abs(target - dCand) * minTurnRadius * 5.8));
            if (!fitLocalTrajectoryLimits(ret, comfortSpeed, maxLatAccel, maxLatJerk, minTurnRadius)) continue;
            this.candidateCurve.returnStartDistM = Math.max(this.candidateCurve.transitionLengthM,
              first.sRel + first.projHalfLong + egoHalfL + rearOverhangEst + clearMarginM);
            this.candidateCurve.returnLengthM = ret.transitionLengthM;
            this.candidateCurve.returnTargetOffsetM = target;
          }
          const transLen = Math.max(0, (this.candidateCurve.returnStartDistM === undefined ? this.candidateCurve.transitionLengthM :
            this.candidateCurve.returnStartDistM + (this.candidateCurve.returnLengthM ?? 16)) - this.candidateCurve.elapsedDistM);
          const evalHorizon = Math.min(210, Math.max(transLen + 8, maxLookAheadM));

          // Enforce legal rule: crossing a solid boundary ONLY permitted conditionally for emergency static bypass (never long-term straddling!)
          const crossesLeftEdge = dCand - egoEffHalfW < -laneW * 0.5 + 0.02;
          const crossesRightEdge = dCand + egoEffHalfW > laneW * 0.5 - 0.02;
          const touchesLeftSolid = crossesLeftEdge && !leftDashLegal;
          const touchesRightSolid = crossesRightEdge && !rightDashLegal;
          if (touchesLeftSolid && !allowEmergencySolidLeft && !recovery) {
            continue;
          }
          if (touchesRightSolid && !allowEmergencySolidRight && !recovery) {
            continue;
          }
          if (antiStraddleExpired && (crossesLeftEdge || crossesRightEdge)) {
            continue;
          }

          if (!recovery && !laneChangeExecuting && crossesLeftEdge && !allowPartialLeft) {
            continue;
          }
          if (!recovery && !laneChangeExecuting && crossesRightEdge && !allowPartialRight) {
            continue;
          }

          // Swept-volume 2D OBB + overhang/curvature check across uniform steps AND obstacle-aligned longitudinal spans
          let feasible = true;
          let minClearance = Infinity;

          for (let sCheck = 0; sCheck <= evalHorizon + sweptStepM; sCheck += sweptStepM) {
            const res = evalCandidateAtS(Math.min(sCheck, evalHorizon));
            if (!res.ok) { feasible = false; break; }
            minClearance = Math.min(minClearance, res.minClear);
          }

          if (!feasible) { coordinator?.offerTrajectory(this.candidateCurve, false, minClearance, Infinity, vPlan, plan, vehicle); continue; }
          anyFeasible = true;
          if (st.active && Math.abs(dCand - this.lockedTargetOffsetM) < 0.18) {
            currentLockedStillFeasible = true;
          }

          // Multi-objective cost function
          let cost = weave ? .8 : 0;

          // (a) Preference for nominal lane center (or driver hold) when no obstacle demands offset
          const wantOffsetBias = this.driverHoldActive ? this.driverHoldOffsetM : 0;
          const refDiff = dCand - wantOffsetBias;
          cost += 2.2 * refDiff * refDiff;
          cost += 0.25 * dCand * dCand;

          // (b) Boundary encroachment cost (prefer inside own lane -> dashed neighbor -> conditional solid line)
          if (touchesLeftSolid || touchesRightSolid) {
            cost += 6.0 + Math.abs(dCand) * 1.6;
          } else if (crossesLeftEdge || crossesRightEdge) {
            cost += 2.1 + Math.abs(dCand) * 0.45;
          }

          // (c) Safety clearance reward / proximity penalty
          if (minClearance < 0.8) {
            cost += (0.8 - minClearance) * 3.5;
          }

          // (d) Continuity hysteresis: stick strongly to already-locked bypass offset across INITIATE -> HOLD -> CLEAR!
          if ((nearestNominalBlockerIdx >= 0 || this.remainingTailClearM > 0) && st.active && Math.abs(dCand - this.lockedTargetOffsetM) < 0.26) {
            cost -= 3.2;
          } else if (st.active && Math.abs(dCand - this.lockedTargetOffsetM) > 0.30 && this.lockCooldownS > 0) {
            cost += 1.25;
          }

          // (e) Comfort curvature/lateral excursion penalty scaled inversely with grip (bounded below ref weight)
          cost += (deltaD * deltaD * 0.14) / grip;

          // (f) Slight alignment bonus with manual turn signal direction if active
          if (manualSignalIntent === 'left' && dCand < -0.2) cost -= 0.45;
          if (manualSignalIntent === 'right' && dCand > 0.2) cost -= 0.45;

          this.candidateCurve.boundaryEncroachment = touchesLeftSolid ? 'left_solid' : touchesRightSolid ? 'right_solid' : crossesLeftEdge || crossesRightEdge ? 'dashed_neighbor' : 'none';
          this.candidateCurve.executionSpeedMps = vPlan;
          this.candidateCurve.predictionTimestamp = world.simulationTime;
          this.candidateCurve.predictionInitialSpeedMps = egoSpeed;
          this.candidateCurve.predictionInitialAccelMps2 = vehicle.acceleration;
          coordinator?.offerTrajectory(this.candidateCurve, true, minClearance, cost, vPlan, plan, vehicle);
          cost += Math.max(0, cruiseSpeed - vPlan) * .55;
          if (st.active && Math.abs(dCand - this.lockedTargetOffsetM) < .18 && cost < lockedBestCost) {
            lockedBestCost = cost; Object.assign(this.lockedCurve, this.candidateCurve);
          }
          if (cost < bestCost) {
            bestCost = cost;
            bestOffset = dCand;
            Object.assign(this.bestCurve, this.candidateCurve);
            bestMinClearance = minClearance;
            bestTouchesSolid = touchesLeftSolid || touchesRightSolid;
            bestSolidSide = touchesLeftSolid
              ? 'left_solid'
              : touchesRightSolid
                ? 'right_solid'
                : crossesLeftEdge || crossesRightEdge
                  ? 'dashed_neighbor'
                  : 'none';
          }
        }
      }
    }
    if (coordinator) {
      const chosen = coordinator.selectTrajectory(plan);
      anyFeasible = chosen !== null;
      if (chosen) {
        Object.assign(this.bestCurve, chosen); bestOffset = chosen.targetOffsetM;
        bestMinClearance = coordinator.decision.expectedClearance;
        bestSolidSide = chosen.boundaryEncroachment;
        bestTouchesSolid = bestSolidSide === 'left_solid' || bestSolidSide === 'right_solid';
      }
    }
    void leftLane; void rightLane;

    if (!anyFeasible || !Number.isFinite(bestOffset)) {
      if (pendingSafe) {
        st.blocked = false; st.collisionFree = true; st.speedCapMps = Infinity;
        return st;
      }
      // A failed through-maneuver does not authorize steering on its invalid
      // continuation. Search the same physical candidates for a complete safe
      // braking prefix, including real initial v/a and the normal stop jerk.
      this.stoppingArrival.build(egoSpeed, vehicle.acceleration, 0, 1.4,
        config.maxNormalDecelMps2 * grip, config.jerkNormalLimitMps3 * 1.8);
      arrival = this.stoppingArrival; vPlan = 0; comfortSpeed = egoSpeed;
      const stopDistance = Math.min(195, this.stoppingArrival.distanceReachedM);
      let stopCost = Infinity;
      for (let c = 0; c < this.candidateCount &&
          (this.driverHoldActive || Math.abs(initialSlope) > .08) &&
          (!Number.isFinite(continuationCollisionM) || continuationCollisionM <= stopDistance + config.minStandstillGapM); c++) {
        const target = this.candidates[c]!;
        const crossesLeft = target - egoEffHalfW < -laneW * .5 + .02;
        const crossesRight = target + egoEffHalfW > laneW * .5 - .02;
        if ((!recovery && !laneChangeExecuting && ((crossesLeft && !allowPartialLeft) || (crossesRight && !allowPartialRight))) ||
            (!recovery && ((crossesLeft && !leftDashLegal && !allowEmergencySolidLeft) ||
              (crossesRight && !rightDashLegal && !allowEmergencySolidRight))) ||
            (antiStraddleExpired && (crossesLeft || crossesRight))) continue;
        if (!prepareCandidate(target, true, true)) continue;
        let safe = true, clearance = Infinity;
        for (let q = 0; q <= stopDistance + .75; q += .75) {
          const result = evalCandidateAtS(Math.min(q, stopDistance));
          if (!result.ok) { safe = false; break; }
          clearance = Math.min(clearance, result.minClear);
        }
        if (!safe) continue;
        const cost = Math.abs(target - (this.driverHoldActive ? this.driverHoldOffsetM : 0)) +
          Math.max(0, .5 - clearance) * 3;
        this.candidateCurve.stoppingOnly = true; this.candidateCurve.validatedDistanceM = stopDistance;
        this.candidateCurve.executionSpeedMps = 0; this.candidateCurve.speedCapMps = 0;
        this.candidateCurve.blocked = true; this.candidateCurve.collisionFree = false;
        coordinator?.offerTrajectory(this.candidateCurve, true, clearance, cost, 0, plan, vehicle, true);
        if (cost < stopCost) { stopCost = cost; Object.assign(this.stoppingCurve, this.candidateCurve); }
      }
      if (Number.isFinite(stopCost)) {
        const chosenStop = coordinator ? coordinator.selectTrajectory(plan) : this.stoppingCurve;
        if (chosenStop) {
          Object.assign(st, chosenStop); st.stoppingOnly = true; st.collisionFree = false; st.blocked = true;
          st.firstCollisionDistanceM = Infinity;
          st.blockingActorId = nearestNominalBlockerIdx >= 0 ? this.obsPool[nearestNominalBlockerIdx]!.id : '';
          st.reason = '无完整通行解 · 执行已验证的停车轨迹';
          return st;
        }
      }
      st.blocked = true; st.collisionFree = false;
      st.firstCollisionDistanceM = continuationCollisionM;
      st.speedCapMps = 0;
      st.blockingActorId = nearestNominalBlockerIdx >= 0 ? this.obsPool[nearestNominalBlockerIdx]!.id : '';
      coordinator?.markBlockedContinuation(continuationCollisionM, config);
      st.reason = '无安全可执行轨迹 · 制动停车';
      // Keep the current reference for steering continuity while braking. It is
      // explicitly invalid for a non-stopping bypass, not assumed collision-free.
      return st;
    }

    // Activate continuous trajectory only when an intentional offset / return-from-offset is needed;
    // normal lane keeping (no obstacle, no driver hold, target=0, not already active) uses LaneFollowingController directly.
    const offsetSignificant = laneChangeExecuting || Math.abs(bestOffset) > 0.14 ||
      (st.active && (Math.abs(dNow) > 0.14 || tailLocked || plan.laneChange.phase === 'settling'));
    if (!offsetSignificant) {
      st.active = false;
      st.mode = 'center';
      st.avoidancePhase = 'NONE';
      st.startOffsetM = 0;
      st.targetOffsetM = 0;
      st.startSlope = 0;
      st.startSecondDerivative = 0;
      st.currentOffsetM = 0;
      st.currentHeadingShiftRad = 0;
      st.currentCurvature = 0;
      st.elapsedDistM = 0;
      st.boundaryEncroachment = 'none';
      st.speedCapMps = Infinity;
      st.reason = '';
      this.lockedTargetOffsetM = 0;
      return st;
    }

    // Lock or smoothly re-target C2 Hermite quintic local trajectory with hysteresis (zero 20 Hz slope snaps!)
    const targetShift = Math.abs(bestOffset - st.targetOffsetM);
    const minHysteresisDelta =
      currentLockedStillFeasible && (this.lockCooldownS > 0 || nearestNominalBlockerIdx >= 0 || this.remainingTailClearM > 0)
        ? 0.36
        : 0.24;
    const allowReturnToZero =
      Math.abs(bestOffset) < 0.06 &&
      Math.abs(st.targetOffsetM) > 0.12 &&
      this.remainingTailClearM <= 0 &&
      nearestNominalBlockerIdx < 0;
    const targetChanged =
      !st.active ||
      !currentLockedStillFeasible ||
      allowReturnToZero ||
      targetShift > minHysteresisDelta;

    if (!coordinator && !targetChanged && currentLockedStillFeasible) Object.assign(this.bestCurve, this.lockedCurve);
    const publishedSpeed = this.bestCurve.executionSpeedMps ?? this.speedCandidates[0]!;
    let profileIndex = 0;
    for (let i = 1; i < 4; i++) if (Math.abs(this.speedCandidates[i]! - publishedSpeed) < Math.abs(this.speedCandidates[profileIndex]! - publishedSpeed)) profileIndex = i;
    arrival = this.arrivalProfiles[profileIndex]!;
    // Revalidate the EXACT publication, including inherited slope/second derivative,
    // remaining distance, and hysteresis-selected continuation.
    Object.assign(this.candidateCurve, this.bestCurve);
    let publicationSafe = true;
    const publicationHorizon = Math.min(210, Math.max(maxLookAheadM, (this.bestCurve.returnStartDistM === undefined ? this.bestCurve.transitionLengthM :
      this.bestCurve.returnStartDistM + (this.bestCurve.returnLengthM ?? 16)) - this.bestCurve.elapsedDistM + 8));
    for (let sCheck = 0; sCheck <= publicationHorizon + sweptStepM; sCheck += sweptStepM) {
      if (!evalCandidateAtS(Math.min(sCheck, publicationHorizon)).ok) { publicationSafe = false; break; }
    }
    if (!publicationSafe) {
      st.blocked = true; st.collisionFree = false; st.speedCapMps = 0;
      st.firstCollisionDistanceM = continuationCollisionM;
      st.reason = '发布轨迹校验失败 · 制动停车';
      st.blockingActorId = nearestNominalBlockerIdx >= 0 ? this.obsPool[nearestNominalBlockerIdx]!.id : '';
      coordinator?.markBlockedContinuation(continuationCollisionM, config);
      return st;
    }
    Object.assign(st, this.bestCurve);
    st.blocked = false; st.collisionFree = true; st.firstCollisionDistanceM = Infinity;
    if (targetChanged) {
      this.lockedTargetOffsetM = st.targetOffsetM;
      this.lockCooldownS = 0.85;
    }

    // Update explicit 4-stage spatial avoidance lifecycle: INITIATE -> HOLD -> CLEAR -> RETURN
    if ((st.returnStartDistM !== undefined && st.elapsedDistM >= st.returnStartDistM) || Math.abs(st.targetOffsetM) < 0.08) {
      st.avoidancePhase = 'RETURN';
    } else if (nearestNominalBlockerIdx < 0 && this.remainingTailClearM > 0) {
      st.avoidancePhase = 'CLEAR';
    } else if (
      Math.abs(dNow - st.targetOffsetM) <= Math.max(0.20, Math.abs(st.targetOffsetM) * 0.20) ||
      st.elapsedDistM >= st.transitionLengthM * 0.80
    ) {
      st.avoidancePhase = 'HOLD';
    } else {
      st.avoidancePhase = 'INITIATE';
    }

    st.boundaryEncroachment = bestSolidSide;
    // The 120 Hz phase clock may enter settling before the 10 Hz path rebases.
    // This is still the same full maneuver, not a new partial borrow with a
    // crawl cap in the old coordinate frame.
    const retainingLaneChange = laneChangeExecuting || plan.laneChange.active && plan.laneChange.phase === 'settling' && st.mode === 'lane_change';
    st.mode = retainingLaneChange ? 'lane_change' : this.driverHoldActive && Math.abs(bestOffset - this.driverHoldOffsetM) < 0.25
      ? 'driver_offset_hold'
      : bestTouchesSolid
        ? 'partial_encroach'
        : Math.abs(bestOffset) > laneW * 0.5 - egoHalfW
          ? 'partial_encroach'
          : 'in_lane_offset';

    if (bestTouchesSolid) {
      st.speedCapMps = Math.min(config.obstacleBypassSpeedCapMps, Math.max(5.5, 9.5 * grip));
      st.reason = '借道实线局部绕行';
    } else if (st.mode === 'in_lane_offset') {
      st.speedCapMps = bestMinClearance < 0.55 ? Math.min(plan.currentSpeedLimitMps, 11.5 * grip) : Infinity;
      st.reason = nearestNominalBlockerIdx >= 0 ? '车道内连续偏移避障' : '车道内安全偏移';
    } else if (st.mode === 'partial_encroach') {
      st.speedCapMps = Math.min(plan.currentSpeedLimitMps, Math.max(7.5, config.obstacleBypassSpeedCapMps * 1.15 * grip));
      st.reason = '连续可行驶走廊绕行';
    } else {
      st.speedCapMps = Infinity;
      st.reason = '沿驾驶员调整位置平稳行驶';
    }
    const maneuverEnd = st.returnStartDistM === undefined ? st.transitionLengthM : st.returnStartDistM + (st.returnLengthM ?? 16);
    if (!st.timedSpeedValidated && st.elapsedDistM < maneuverEnd - 0.1) st.speedCapMps = Math.min(st.speedCapMps, st.planningSpeedMps ?? Infinity);
    if (st.executionSpeedMps !== undefined) {
      st.speedCapMps = Math.min(st.speedCapMps, st.executionSpeedMps!);
    }

    return st;
  }

  private projectActorIntoLocalFrame(
    actor: TrafficActorSnapshot,
    vehicle: ADASVehicleState,
    plan: ADASPlanSnapshot,
    samples: ADASPlanSnapshot['samples'],
    sampleCount: number,
    out: ProjectedCorridorObstacle,
  ): boolean {
    if (!projectOnADASPath(actor.x, actor.z, plan, this.projection)) return false;
    const sp = this.projection;
    if (Math.hypot(actor.x - sp.x, actor.z - sp.z) > 18 + actor.length * 0.5) return false;
    if (!actorOverlapsDeck(actor, sp.y, vehicle.vehicleHeight)) return false;

    const cosY = Math.cos(sp.yaw);
    const sinY = Math.sin(sp.yaw);
    const fx = -sinY, fz = -cosY;
    const rx = cosY, rz = -sinY;
    const dx = actor.x - sp.x;
    const dz = actor.z - sp.z;
    const alongDelta = dx * fx + dz * fz;

    out.id = actor.id;
    out.sRel = sp.s + alongDelta - plan.egoS;
    out.dRel = dx * rx + dz * rz;
    out.vLong = actor.vx * fx + actor.vz * fz;
    out.vLat = actor.vx * rx + actor.vz * rz;
    out.accel = actor.accel ?? 0;
    out.relYaw = frenetBoxAngle(actor.yaw, sp.yaw);
    out.halfL = Math.max(0.2, actor.length * 0.5);
    out.halfW = Math.max(0.2, actor.width * 0.5);
    const absCos = Math.abs(Math.cos(out.relYaw));
    const absSin = Math.abs(Math.sin(out.relYaw));
    out.projHalfLat = out.halfW * absCos + out.halfL * absSin;
    out.projHalfLong = out.halfL * absCos + out.halfW * absSin;
    out.isStatic = (actor.kind === 'static-obstacle' || actor.kind === 'road-block') &&
      Math.hypot(actor.vx, actor.vz) < 0.01 && !actor.predictedTrajectory?.length;
    out.isInfrastructure =
      actor.isInfrastructure === true ||
      (actor.kind === 'static-obstacle' &&
        (actor.id.includes(':post:') ||
          actor.id.includes(':board:') ||
          actor.id.includes(':pier:') ||
          actor.id.includes(':wall:') ||
          actor.id.includes(':barrier:') ||
          actor.id.includes(':median:')));
    out.isOncoming = !out.isStatic && out.vLong < -1.5;
    out.timestamp = Number.isFinite(actor.timestamp) ? actor.timestamp : 0;
    out.hasTraj = Boolean(actor.predictedTrajectory && actor.predictedTrajectory.length > 0);
    out.actor = actor;
    void samples; void sampleCount;
    return true;
  }

}
