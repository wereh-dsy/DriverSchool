import { BottleneckCoordinator } from './BottleneckCoordinator';
import { createEmptyLocalTrajectoryState, clampADAS, type ADASConfig, type ADASDriverInputSnapshot,
  type ADASDriverOverrideState, type ADASPlanSnapshot, type ADASTrafficRuleDecision,
  type ADASVehicleState, type ADASWorldContext, type DrivingStrategy, type DrivingStrategyDecision,
  type LaneChangePlanState, type LocalTrajectoryState, type TrafficActorSnapshot, type ADASState } from './ADASTypes';

export interface LaneStrategyCandidate {
  direction: 'left' | 'right';
  reason: LaneChangePlanState['reason'];
  targetLane: number;
  priority: number;
  feasible: boolean;
  rejection: string;
}
interface TrajectoryCandidate {
  strategy: DrivingStrategy;
  curve: LocalTrajectoryState;
  score: number;
  clearance: number;
  speed: number;
}

/** Owns candidate organization, hard-feasibility admission, ranking and hold.
 * Geometry stays in LocalTrajectoryPlanner; actuators stay in the existing
 * adapter. selectTrajectory's returned curve is the one LTP must publish. */
export class DrivingStrategyCoordinator {
  public readonly decision: DrivingStrategyDecision = {
    selectedStrategy: 'NORMAL_FOLLOW', maneuverId: 0, maneuverPhase: 'SEARCHING', targetLane: 0,
    targetLateralOffset: 0, targetSpeedMinMps: 0, targetSpeedMaxMps: Infinity, speedConstraint: Infinity,
    stopDistanceM: Infinity, waitingReason: '', blockedReason: '', expectedClearance: Infinity,
    replanCondition: '感知或驾驶员意图变化', lateralAuthority: 'SYSTEM', longitudinalAuthority: 'SYSTEM',
    strategyConfidence: 0, timestamp: 0, candidateCount: 0, feasibleCount: 0, reverseRequestedM: 0, conflictActorId: '',
  };
  public readonly bottleneck = new BottleneckCoordinator();
  public readonly speeds = new Float64Array(4);
  public preferredOffset = NaN;
  private readonly trajectories: TrajectoryCandidate[] = Array.from({ length: 128 }, () =>
    ({ strategy: 'NORMAL_FOLLOW', curve: createEmptyLocalTrajectoryState(), score: Infinity, clearance: 0, speed: 0 }));
  private count = 0;
  private readonly rejectedLanes = Array.from({ length: 8 }, () => ({ road: '', lane: -1, until: 0 }));
  private selectedAt = 0;
  private steering = false;
  private accelerator = false;
  private brake = false;
  private manualSide = 0;
  private recoveryMode: 'NONE' | 'REVERSE_ESCAPE' | 'YIELD_AND_WAIT' = 'NONE';
  private requestedStrategy: DrivingStrategy = 'NORMAL_FOLLOW';
  private lastRawThrottle = false;

  public reset(): void {
    this.count = 0; this.selectedAt = 0; this.lastRawThrottle = false;
    for (const rejected of this.rejectedLanes) rejected.until = 0;
    this.recoveryMode = 'NONE'; this.requestedStrategy = 'NORMAL_FOLLOW';
    this.bottleneck.reset(); this.decision.selectedStrategy = 'NORMAL_FOLLOW';
    this.decision.speedConstraint = Infinity; this.decision.stopDistanceM = Infinity;
    this.decision.waitingReason = ''; this.decision.blockedReason = ''; this.decision.reverseRequestedM = 0;
    this.decision.maneuverPhase = 'SEARCHING';
  }

  /** Physics-rate edge detection only; a throttle edge forces a fresh search,
   * even while AEB owns longitudinal output. It never cancels collision/AEB. */
  public observeDriver(input: Readonly<ADASDriverInputSnapshot>, config: Readonly<ADASConfig>): boolean {
    const throttle = input.throttle >= config.driverThrottleOverrideThreshold;
    const edge = throttle && !this.lastRawThrottle;
    this.lastRawThrottle = throttle;
    return edge;
  }

  public beginCycle(vehicle: Readonly<ADASVehicleState>, plan: ADASPlanSnapshot,
    actors: readonly TrafficActorSnapshot[], count: number, world: ADASWorldContext,
    rules: Readonly<ADASTrafficRuleDecision>, driver: Readonly<ADASDriverInputSnapshot>,
    override: Readonly<ADASDriverOverrideState>, config: Readonly<ADASConfig>): void {
    this.count = 0;
    void rules; // Current-cycle rules are committed after corridor evaluation.
    this.steering = override.steeringOverride; this.accelerator = driver.throttle >= config.driverThrottleOverrideThreshold;
    this.brake = driver.brake >= config.driverBrakeOverrideThreshold;
    this.manualSide = override.manualSignalIntent === 'left' ? -1 : override.manualSignalIntent === 'right' ? 1 : 0;
    this.decision.timestamp = world.simulationTime;
    this.decision.candidateCount = 0; this.decision.feasibleCount = 0;
    this.decision.lateralAuthority = this.steering ? 'DRIVER_INTERVENING' : override.lateralAuthority ?? 'SYSTEM';
    this.decision.longitudinalAuthority = this.accelerator || this.brake ? 'DRIVER_INTERVENING' : 'SYSTEM';
    this.decision.targetLane = plan.currentApproachLaneIndex;
    this.bottleneck.update(vehicle, plan, actors, count, world);
    this.decision.conflictActorId = this.bottleneck.decision.actorId;
    this.preferredOffset = this.bottleneck.decision.active ? this.bottleneck.decision.offsetM : NaN;
    const laneChangeSpeed = plan.localTrajectory?.mode === 'lane_change' ? plan.localTrajectory.planningSpeedMps ?? 0 : 0;
    const cruise = plan.overtaking.active ? Math.max(vehicle.speed, plan.currentSpeedLimitMps, plan.overtaking.overtakeTargetSpeedMps) :
      plan.laneChange.active ? Math.max(.65, vehicle.speed, laneChangeSpeed) : Math.max(.65, vehicle.speed, plan.currentSpeedLimitMps);
    this.speeds[0] = cruise;
    // Keep a moderate launch-speed shape as well as the two crawl tiers. A
    // stopped car must not lose the longer, less sharply curved passing option.
    this.speeds[1] = Math.min(cruise, Math.max(3.5, Math.max(vehicle.speed, Math.min(8, cruise)) * .55));
    this.speeds[2] = Math.min(cruise, 1.8); this.speeds[3] = Math.min(cruise, .65);
    plan.strategy = this.decision;
  }

  public selectLane(candidates: readonly LaneStrategyCandidate[], count: number, road = '', now = 0): LaneStrategyCandidate | null {
    let best: LaneStrategyCandidate | null = null;
    for (let i = 0; i < count; i++) {
      const c = candidates[i]!;
      if (!c.feasible || this.rejectedLanes.some(r => r.road === road && r.lane === c.targetLane && r.until > now)) continue;
      if (!best || c.priority < best.priority) best = c;
    }
    return best;
  }
  public rejectLaneTarget(road: string, lane: number, now: number): void {
    let entry = this.rejectedLanes[0]!;
    for (const r of this.rejectedLanes) {
      if (r.road === road && r.lane === lane) { entry = r; break; }
      if (r.until < entry.until) entry = r;
    }
    entry.road = road; entry.lane = lane; entry.until = now + .6;
  }
  public static selectFeasibleLane(candidates: readonly LaneStrategyCandidate[], count: number): LaneStrategyCandidate | null {
    let best: LaneStrategyCandidate | null = null;
    for (let i = 0; i < count; i++) {
      const candidate = candidates[i]!;
      if (!candidate.feasible) continue;
      if (!best || candidate.priority < best.priority) best = candidate;
    }
    return best;
  }

  public beginTrajectories(): void { this.count = 0; this.decision.candidateCount = 0; this.decision.feasibleCount = 0; }

  /** Called for every evaluated geometry/speed pair, including rejected ones.
   * A score can never compensate a failed hard swept-body/rule check. */
  public offerTrajectory(curve: Readonly<LocalTrajectoryState>, feasible: boolean, clearance: number,
    baseCost: number, speed: number, plan: Readonly<ADASPlanSnapshot>, vehicle: Readonly<ADASVehicleState>, stopping = false): void {
    this.decision.candidateCount++;
    if (!feasible || !Number.isFinite(baseCost) || this.count >= this.trajectories.length) return;
    const out = this.trajectories[this.count++]!;
    const offset = curve.targetOffsetM, halfLane = plan.currentLaneWidth * .5;
    let strategy: DrivingStrategy = Math.abs(offset) < .14 ? 'NORMAL_FOLLOW' :
      Math.abs(offset) + vehicle.vehicleWidth * .5 > halfLane ? 'PARTIAL_ENCROACH' :
      Math.abs(offset) + vehicle.vehicleWidth * .5 > halfLane - .35 ? 'EDGE_PASS' : 'IN_LANE_OFFSET';
    if (plan.laneChange.active && (plan.laneChange.phase !== 'signaling' || Math.abs(offset - plan.laneChange.lateralDeltaM) < .15)) {
      strategy = plan.overtaking.active ? 'OVERTAKE' : 'FULL_LANE_CHANGE';
    } else if (plan.overtaking.active && plan.overtaking.phase === 'passing') {
      strategy = 'OVERTAKE';
    } else if (speed < 2.1 && this.speeds[0]! > speed + .4) strategy = 'LOW_SPEED_CREEP';
    if (this.steering || this.accelerator) strategy = 'DRIVER_GUIDED';
    if (stopping) strategy = 'SAFE_STOP';
    let score = baseCost + Math.max(0, this.speeds[0]! - speed) * (this.accelerator ? .85 : .55);
    const hold = curve.remainingTailClearM > .1 || plan.laneChange.active || this.decision.timestamp - this.selectedAt < 1;
    // References rebase on receiving a lane. Compare with the live continuation,
    // not yesterday's signed offset (3.75m becomes 0m in the receiving lane).
    const heldOffset = plan.localTrajectory?.targetOffsetM ?? this.decision.targetLateralOffset;
    if (hold && strategy === this.decision.selectedStrategy && Math.abs(offset - heldOffset) < .2) {
      score -= this.decision.timestamp - this.selectedAt < 1 ? 2 : 1.5;
    }
    if (this.manualSide && Math.sign(offset) === this.manualSide) score -= 2;
    if (Number.isFinite(this.preferredOffset)) score += Math.abs(offset - this.preferredOffset) * 3;
    Object.assign(out.curve, curve); out.curve.collisionFree = !stopping; out.curve.blocked = stopping;
    out.strategy = strategy; out.score = score; out.speed = speed; out.clearance = clearance;
    this.decision.feasibleCount++;
  }

  public selectTrajectory(plan: Readonly<ADASPlanSnapshot>): Readonly<LocalTrajectoryState> | null {
    let best: TrajectoryCandidate | null = null;
    for (let i = 0; i < this.count; i++) {
      const candidate = this.trajectories[i]!;
      if (!best || candidate.score < best.score) best = candidate;
    }
    const out = this.decision, neck = this.bottleneck.decision;
    out.waitingReason = ''; out.blockedReason = ''; out.stopDistanceM = Infinity; out.reverseRequestedM = 0;
    if (!best) {
      // The caller still evaluates a stopping prefix. Commit the fallback only
      // after that search, so a failed through-candidate does not churn IDs.
      if (this.steering || this.accelerator) this.setStrategy('DRIVER_GUIDED');
      else if (out.selectedStrategy !== 'SAFE_STOP' && out.selectedStrategy !== 'BOTTLENECK_COORDINATION') this.setStrategy('YIELD_AND_WAIT');
      out.maneuverPhase = this.steering || this.accelerator ? 'DRIVER_GUIDED' : 'WAITING'; out.speedConstraint = 0;
      out.waitingReason = '当前轨迹与速度候选均不可行 · 等待空间变化后重评估';
      out.blockedReason = 'NO_EXECUTABLE_CANDIDATE'; out.strategyConfidence = plan.confidence;
    } else {
      this.setStrategy(neck.active ? 'BOTTLENECK_COORDINATION' : best.strategy);
      out.maneuverPhase = this.steering || this.accelerator ? 'DRIVER_GUIDED' : 'EXECUTING';
      if (plan.laneChange.phase === 'signaling' && (best.strategy === 'FULL_LANE_CHANGE' || best.strategy === 'OVERTAKE')) out.maneuverPhase = 'SIGNALING';
      out.targetLateralOffset = best.curve.targetOffsetM; out.targetLane =
        best.strategy === 'FULL_LANE_CHANGE' || best.strategy === 'OVERTAKE' ? plan.laneChange.toLaneIndex : plan.currentApproachLaneIndex;
      out.speedConstraint = best.speed < this.speeds[0]! - .1 ? best.speed : Infinity;
      if (best.curve.stoppingOnly) {
        out.maneuverPhase = this.steering || this.accelerator ? 'DRIVER_GUIDED' : 'SEARCHING'; out.stopDistanceM = best.curve.validatedDistanceM ?? 0;
        out.waitingReason = '沿已验证轨迹减速停车 · 持续搜索通行方案';
      }
      out.expectedClearance = best.clearance; out.strategyConfidence = clampADAS(plan.confidence, .1, 1);
    }
    if (neck.active) {
      out.speedConstraint = Math.min(out.speedConstraint, 3);
      if (neck.waiting) {
        out.stopDistanceM = neck.stopDistanceM; out.maneuverPhase = 'WAITING'; out.waitingReason = neck.reason;
        out.speedConstraint = Math.min(out.speedConstraint, Math.sqrt(2 * 2.4 * Math.max(0, neck.stopDistanceM)));
      }
      out.reverseRequestedM = neck.retreatM;
    }
    out.targetSpeedMinMps = 0; out.targetSpeedMaxMps = Math.min(best?.speed ?? 0, out.speedConstraint);
    out.replanCondition = neck.active ? '对向车尾离开冲突区、预测失效或等待位置变化' : '目标运动、可行空间、规则或驾驶员意图变化';
    return best?.curve ?? null;
  }

  public finishNormal(plan: Readonly<ADASPlanSnapshot>): void {
    this.setStrategy(this.steering || this.accelerator ? 'DRIVER_GUIDED' : plan.overtaking.active ? 'OVERTAKE' : 'NORMAL_FOLLOW');
    Object.assign(this.decision, { maneuverPhase: this.steering || this.accelerator ? 'DRIVER_GUIDED' : 'EXECUTING',
      targetLane: plan.currentApproachLaneIndex, targetLateralOffset: 0, targetSpeedMinMps: 0,
      targetSpeedMaxMps: plan.currentSpeedLimitMps, speedConstraint: Infinity, stopDistanceM: Infinity, waitingReason: '', blockedReason: '',
      reverseRequestedM: 0, expectedClearance: Infinity, strategyConfidence: plan.confidence });
  }

  public commitRules(rules: Readonly<ADASTrafficRuleDecision>): void {
    const d = this.decision;
    if (rules.mustStop) {
      d.speedConstraint = Math.min(d.speedConstraint, rules.targetSpeedMps);
      d.stopDistanceM = Math.min(d.stopDistanceM, rules.stopDistanceM);
      d.waitingReason = rules.reason;
    }
    d.speedConstraint = Math.min(d.speedConstraint, rules.rampSpeedCapMps ?? Infinity,
      rules.arrivalSpeedCapMps, rules.curveAndTurnSpeedCapMps < rules.speedLimitMps - .01 ? rules.curveAndTurnSpeedCapMps : Infinity);
    d.targetSpeedMaxMps = Math.min(d.targetSpeedMaxMps, d.speedConstraint);
  }

  public markBlockedContinuation(contactDistance: number, config: Readonly<ADASConfig>): void {
    // The checked clear prefix remains usable for a controlled stop. A failed
    // full maneuver must not impose an instantaneous zero-speed target 40m away.
    const distance = Number.isFinite(contactDistance) ? Math.max(0, contactDistance - config.minStandstillGapM) : 0;
    if (this.bottleneck.decision.active && this.bottleneck.decision.waiting) {
      this.decision.stopDistanceM = Math.min(distance, this.bottleneck.decision.stopDistanceM);
      this.decision.speedConstraint = Math.sqrt(2 * config.comfortDecelMps2 * this.decision.stopDistanceM);
      this.decision.targetSpeedMaxMps = this.decision.speedConstraint;
      this.setStrategy('BOTTLENECK_COORDINATION'); this.decision.maneuverPhase = 'WAITING';
      this.decision.waitingReason = this.bottleneck.decision.reason;
      return;
    }
    this.decision.stopDistanceM = distance;
    this.decision.speedConstraint = Math.sqrt(2 * config.comfortDecelMps2 * distance);
    this.decision.targetSpeedMaxMps = this.decision.speedConstraint;
    this.setStrategy(this.accelerator || this.steering ? 'DRIVER_GUIDED' : 'SAFE_STOP');
    this.decision.maneuverPhase = this.accelerator || this.steering ? 'DRIVER_GUIDED' : distance > .5 ? 'SEARCHING' : 'WAITING';
  }

  public markRecovery(phase: ADASState | 'NONE', reason: string): void {
    const waiting = phase === 'TEMPORARILY_BLOCKED' || phase === 'WAITING_FOR_GAP' || phase === 'REPLAN_REQUIRED' ||
      phase === 'RECOVERY_FAILED' || phase === 'DRIVER_HANDOVER' || phase === 'BLOCKED_RECOVERY_FAILED';
    this.recoveryMode = waiting ? 'YIELD_AND_WAIT' : phase === 'BLOCKED_RECOVERY_CHECK' || phase === 'BLOCKED_REVERSE' ||
      phase === 'BLOCKED_REVERSE_STOP' ? 'REVERSE_ESCAPE' : 'NONE';
    const requested = this.requestedStrategy;
    this.setStrategy(requested);
    if (this.recoveryMode === 'NONE') return;
    this.decision.maneuverPhase = waiting ? 'WAITING' : 'EXECUTING';
    this.decision.waitingReason = waiting ? reason : ''; this.decision.blockedReason = reason;
  }

  private setStrategy(strategy: DrivingStrategy): void {
    this.requestedStrategy = strategy;
    if (this.recoveryMode !== 'NONE') strategy = this.recoveryMode;
    if (strategy !== this.decision.selectedStrategy) {
      this.decision.maneuverId++; this.selectedAt = this.decision.timestamp;
    }
    this.decision.selectedStrategy = strategy;
  }
}
