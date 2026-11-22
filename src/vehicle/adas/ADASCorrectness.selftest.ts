import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor } from '../VehicleCatalog';
import { VehicleLightingController } from '../control/VehicleLightingController';
import { ElectronicParkingBrake } from '../control/ElectronicParkingBrake';
import { CruiseControlController } from '../control/CruiseControlController';
import { createStaticOBBCollider, createVehicleOBB } from '../physics/CollisionSystem';
import { ADASController } from './ADASController';
import { ADASPerceptionAdapter } from './ADASDataAdapters';
import { allowOrdinaryAssistanceForStep, retainADASOutputForStep } from './ADASExecutionBoundary';
import { actorOverlapsDeck, createPredictedActorPose, fitLocalTrajectoryLimits, frenetBoxAngle,
  obbOverlap, predictADASActor } from './ADASPathMath';
import { createSimRig, makeActor, makeNetwork, makeRoad } from './ADASSystem.selftest';
import { resolveADASVehicleDynamicsProfile, createDefaultDynamicsProfile, syncADASLiveVehicleTelemetry } from './ADASVehicleDynamics';
import { ExceptionRecoveryController } from './ExceptionRecoveryController';
import { LaneFollowingController } from './LaneFollowingController';
import { LocalTrajectoryPlanner } from './LocalTrajectoryPlanner';
import { ObstacleAvoidanceController } from './ObstacleAvoidanceController';
import { RouteLanePlanner } from './RouteLanePlanner';
import { SpeedController } from './SpeedController';
import { VehicleControlAdapter } from './VehicleControlAdapter';
import { DEFAULT_ADAS_CONFIG as config, createEmptyLocalTrajectoryState, evaluateLocalTrajectoryOffsetAtDs,
  evaluateLocalTrajectorySlopeAtDs, evaluateLocalTrajectoryCurvatureAtDs, evaluateLocalTrajectoryJerkAtDs,
  wrapADASAngle, type ADASPlanSnapshot, type ADASVehicleState, type ADASWorldContext } from './ADASTypes';

const dt = 1 / 120;
const lamps = { leftSignalActive: false, rightSignalActive: false, hazardActive: false };
const world = (): ADASWorldContext => ({ navigationState: null, roadNetwork: undefined,
  nearbyNetwork: undefined, trafficSignals: undefined, simulationTime: 10 });
function vehicle(): ADASVehicleState {
  const c = createVehiclePhysicsConfig('bmw-530li-g38');
  return { x: 0, y: 0, z: 0, yaw: 0, speed: 10, lateralVelocity: 0, yawRate: 0, acceleration: 0,
    steeringAngle: 0, steeringWheelAngle: 0, throttle: 0, brake: 0,
    wheelBase: c.wheelBase, vehicleWidth: 1.8, vehicleLength: 4.6, vehicleHeight: 1.5,
    steeringConfig: c.steering, vehicleOperational: true, driveAvailable: true, forwardGear: true,
    parkingBrakeActive: false, autoHoldHolding: false, suspended: false };
}
function plan(): ADASPlanSnapshot {
  const p = new RouteLanePlanner().snapshot;
  Object.assign(p, { valid: true, sampleCount: 100, egoSampleIndex: 0, egoS: 0,
    currentLaneWidth: 4, currentApproachLaneIndex: 1, currentApproachLaneCount: 3,
    currentSpeedLimitMps: 30, leftBoundary: 'dashed', rightBoundary: 'dashed', remainingRouteDistanceM: 500 });
  for (let i = 0; i < p.sampleCount; i++) Object.assign(p.samples[i]!, { s: i * 2, x: 0, y: 0, z: -i * 2, yaw: 0, curvature: 0 });
  return p;
}
function assert(v: unknown, message: string): asserts v { if (!v) throw new Error(`ADAS correctness: ${message}`); }
function near(a: number, b: number, eps = 1e-7): void { assert(Math.abs(a - b) <= eps, `${a} != ${b}`); }

/** Read-only source-independent geometry reference using actual physics OBB corners. */
function worldOverlap(a: ReturnType<typeof createVehicleOBB>, b: ReturnType<typeof createVehicleOBB>): boolean {
  for (const polygon of [a.corners, b.corners]) for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]!, q = polygon[(i + 1) % polygon.length]!;
    const nx = -(q.z - p.z), nz = q.x - p.x;
    let al = Infinity, ah = -Infinity, bl = Infinity, bh = -Infinity;
    for (const v of a.corners) { const t = v.x * nx + v.z * nz; al = Math.min(al, t); ah = Math.max(ah, t); }
    for (const v of b.corners) { const t = v.x * nx + v.z * nz; bl = Math.min(bl, t); bh = Math.max(bh, t); }
    if (ah < bl - 1e-9 || bh < al - 1e-9) return false;
  }
  return true;
}

export function runADASCorrectnessSelfTests(): { passed: number; tests: string[]; metrics: Record<string, number> } {
  const tests: string[] = [], metrics: Record<string, number> = {};
  const run = (id: string, fn: () => void) => { fn(); tests.push(id); };

  run('local-trajectory-braking-attribution-remains-specific', runADASBrakeAttributionSelfTest);

  run('A1-world-Frenet-SAT-invariance', () => {
    let comparisons = 0;
    for (const roadYaw of [0, 0.35, -1.2, 2.8]) for (const actorYaw of [-1.5, -0.6, 0.3, 0.785398, 1.8]) {
      for (const d of [-3.1, -1, 1.7, 3]) {
        const x = Math.cos(roadYaw) * d - Math.sin(roadYaw) * 1.4;
        const z = -Math.sin(roadYaw) * d - Math.cos(roadYaw) * 1.4;
        const a = createVehicleOBB({ x: 0, z: 0, yaw: roadYaw }, { length: 4.6, width: 1.8 });
        const b = createVehicleOBB({ x, z, yaw: actorYaw }, { length: 4.6, width: 1.8 });
        assert(obbOverlap(0, 0, 0, a.halfLength, a.halfWidth, 1.4, d, frenetBoxAngle(actorYaw, roadYaw), b.halfLength, b.halfWidth) === worldOverlap(a, b), 'SAT disagrees with physical corners');
        comparisons++;
      }
    }
    metrics.obbComparisons = comparisons;
  });

  run('A2-long-envelope-to-AEB-to-brake', () => {
    const v = vehicle(), p = plan(), w = world(), o = new ObstacleAvoidanceController();
    w.trafficActors = [makeActor({ id: 'long', x: 0, z: -25, length: 40, width: 1.8, kind: 'static-obstacle' })];
    o.updatePerception(v, w, p, config);
    assert(o.assessment.hasLeadActor && o.assessment.leadGapM <= 2.7, 'Long target distance truncated');
    assert(o.assessment.emergencyBraking, 'Long target did not trigger AEB');
    const cmd = new SpeedController().update(dt, v, 0, true, 0, true, o.assessment.emergencyBrakeDemand, false, false, true, config);
    assert(cmd.throttle === 0 && cmd.brake >= 0.8, 'AEB lost before actuator request');
    metrics.longObstacleGapM = o.assessment.leadGapM;
  });

  run('A3-C2-Hermite-and-actual-jerk-bound', () => {
    const c = { ...createEmptyLocalTrajectoryState(), active: true, startOffsetM: 0.4, targetOffsetM: 2,
      startSlope: 0.025, startSecondDerivative: 0.0003, transitionLengthM: 35 };
    near(evaluateLocalTrajectoryOffsetAtDs(c, 0), 0.4);
    near(evaluateLocalTrajectorySlopeAtDs(c, 0), 0.025);
    near(evaluateLocalTrajectoryCurvatureAtDs(c, 0), 0.0003);
    assert(fitLocalTrajectoryLimits(c, 15, 1.8, 2.5, 5.5), 'No bounded C2 curve');
    let peak = 0;
    for (let i = 0; i <= 1000; i++) {
      const s = c.transitionLengthM * i / 1000;
      peak = Math.max(peak, Math.abs(evaluateLocalTrajectoryJerkAtDs(c, s)) * 15 ** 3);
      assert(Math.abs(evaluateLocalTrajectoryCurvatureAtDs(c, s)) * 225 <= 1.8 + 1e-6, 'Published acceleration exceeds bound');
    }
    assert(peak <= 2.5 + 1e-6, 'Published Jerk exceeds bound');
    metrics.hermitePeakJerkMps3 = peak;
    const progress = c.transitionLengthM * 0.4;
    const next = { ...c, elapsedDistM: 0, startOffsetM: evaluateLocalTrajectoryOffsetAtDs(c, progress),
      startSlope: evaluateLocalTrajectorySlopeAtDs(c, progress), startSecondDerivative: evaluateLocalTrajectoryCurvatureAtDs(c, progress), targetOffsetM: -0.5 };
    near(evaluateLocalTrajectoryCurvatureAtDs(next, 0), evaluateLocalTrajectoryCurvatureAtDs(c, progress));
  });

  run('A3-publication-through-120Hz-tracking', () => {
    const v = vehicle(), p = plan(), lp = new LocalTrajectoryPlanner(), w = world();
    v.x = 0.5; v.yaw = -0.04;
    lp.notifyDriverSteeringReleased(v, p);
    lp.update(0.05, v, p, [], 0, w, config, false, null);
    assert(lp.state.active && lp.state.collisionFree && !lp.state.blocked, 'Driver continuation not published');
    const published = { ...lp.state };
    const follower = new LaneFollowingController();
    let maxError = 0;
    for (let i = 0; i < 240; i++) {
      lp.stepClock(dt, v, p);
      const alongSpeed = v.speed * Math.cos(v.yaw) + v.lateralVelocity * Math.sin(v.yaw);
      const expected = evaluateLocalTrajectoryOffsetAtDs(published, alongSpeed * dt * (i + 1));
      maxError = Math.max(maxError, Math.abs(expected - lp.state.currentOffsetM));
      const cmd = follower.update(dt, v, p, 0, 0, 1, true);
      assert(Number.isFinite(cmd.steering) && Math.abs(cmd.steering) <= 1, 'Invalid tracking output');
    }
    assert(maxError < 1e-7, '120Hz execution differs from publication');
    metrics.publicationExecutionErrorM = maxError;
  });

  run('A4-signaling-preserves-bypass-and-tail', () => {
    const v = vehicle(), p = plan(), lp = new LocalTrajectoryPlanner(); v.x = 1.5;
    const actors = [makeActor({ id: 'block', x: 0, z: -8, width: 0.4, length: 2, kind: 'static-obstacle' })];
    lp.notifyDriverSteeringReleased(v, p, actors, 1);
    const tail = lp.state.remainingTailClearM;
    Object.assign(p.laneChange, { active: true, phase: 'signaling', direction: 'left', fromLaneIndex: 1, toLaneIndex: 0, lateralDeltaM: -4 });
    lp.update(0.05, v, p, actors, 1, world(), config, false, null);
    assert(lp.state.active && lp.state.mode !== 'lane_change', 'Signaling stole current trajectory');
    near(lp.state.currentOffsetM, 1.5, 0.05);
    assert(lp.state.remainingTailClearM >= tail - 0.01, 'Tail lock cleared by intention');
  });

  run('navigation-reroute-preserves-executing-maneuver', () => {
    const road = makeRoad({ id: 'reroute-maneuver', points: [{ x: 0, z: 0 }, { x: 0, z: -800 }], laneCountPerDirection: 2, travelDirection: 'forward', speedLimit: 60 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: -1.75, startZ: -20, startSpeed: 13,
      destination: { roadId: road.id, along: 750, x: 1.75, z: -750, direction: 'forward' } });
    let rerouted = false, checked = false, completed = false, rerouteFrame = -1;
    for (let i = 0; i < 1320; i++) {
      let changedThisStep = false;
      const result = rig.step(input => { if (i === 12) input.rightIndicator = true; }, w => {
        const local = rig.adas.localPlanner.state;
        if (!rerouted && local.active && local.mode === 'lane_change' && local.elapsedDistM / local.transitionLengthM > 0.25 && w.navigationState?.route) {
          const prior = w.navigationState.route;
          w.navigationState.route = { ...prior, sections: prior.sections.map(section => ({ ...section })) };
          w.navigationState.version++;
          rerouted = true; changedThisStep = true; rerouteFrame = i;
        }
      });
      if (changedThisStep || rerouted && i - rerouteFrame <= 30) {
        assert(rig.adas.planner.snapshot.laneChange.active && rig.adas.planner.snapshot.laneChange.phase === 'executing', 'Navigation replacement cancelled an executing lane change');
        assert(rig.adas.localPlanner.state.active && rig.adas.localPlanner.state.targetOffsetM > 3, 'Navigation replacement redirected the checked local curve');
        if (i - rerouteFrame >= 24) checked = true;
      }
      if (rerouted && rig.adas.planner.snapshot.currentApproachLaneIndex === 1 && Math.abs(result.snap.x - 1.75) < 0.7) completed = true;
    }
    assert(rerouted && checked && completed, 'Rerouted maneuver did not complete in the intended lane');
  });

  run('A5-absolute-prediction-and-zero-longitudinal-motion', () => {
    const a = makeActor({ id: 'cross', x: -3, z: -15, speed: 2, vx: 2, vz: 0, timestamp: 10 });
    const q = createPredictedActorPose(); predictADASActor(a, 10, 2, q); near(q.x, 1);
    a.predictedTrajectory = [{ x: -2, y: 0, z: -15, timestamp: 11 }, { x: 3, y: 0, z: -15, timestamp: 12 }];
    predictADASActor(a, 10, 2, q); near(q.x, 3);
    predictADASActor(a, 10, 1.5, q); near(q.x, 0.5);
    metrics.crossingXAfter2sM = q.x;
  });

  run('A6-current-projection-at-perception-rate', () => {
    const v = vehicle(), p = plan(), w = world(), o = new ObstacleAvoidanceController();
    w.trafficActors = [makeActor({ id: 'lead', x: 0, z: -30, kind: 'static-obstacle' })];
    o.updatePerception(v, w, p, config); const before = o.assessment.leadGapM;
    v.z -= 1.5; w.simulationTime += 0.05;
    o.updatePerception(v, w, p, config);
    near(before - o.assessment.leadGapM, 1.5, 0.02);
    metrics.projectionDistanceChangeM = before - o.assessment.leadGapM;
  });

  run('A7-overtake-ramp-final-safety-cap', () => {
    const adas = new ADASController();
    const rules = { ...adas.trafficRules.decision, speedLimitMps: 30, targetSpeedMps: 12,
      curveAndTurnSpeedCapMps: 30, rampSpeedCapMps: 12, arrivalSpeedCapMps: Infinity };
    const compute = adas as unknown as { computeOvertakeTargetSpeedMps: (v: ADASVehicleState, p: ADASPlanSnapshot,
      r: typeof rules, o: typeof adas.obstacleAvoidance.assessment, w: ADASWorldContext) => number };
    const speed = compute.computeOvertakeTargetSpeedMps(vehicle(), plan(), rules,
      { ...adas.obstacleAvoidance.assessment, dataReliable: true, leadSpeedMps: 15 }, world());
    assert(speed <= 12, 'Overtake bypassed ramp cap'); metrics.rampOvertakeTargetMps = speed;
  });

  run('A7-released-pedal-intent-yields-to-ramp-braking', () => {
    const main = makeRoad({ id: 'cap-main', points: [{ x: 0, z: 0 }, { x: 0, z: -160 }], laneCountPerDirection: 1, travelDirection: 'forward', roadType: 'highway', speedLimit: 90 });
    const ramp = makeRoad({ id: 'cap-ramp', points: [{ x: 0, z: -160 }, { x: 0, z: -360 }], laneCountPerDirection: 1, travelDirection: 'forward', roadType: 'ramp', speedLimit: 30 });
    const rig = createSimRig({ network: makeNetwork([main, ramp], [{ fromRoadId: main.id, fromEnd: 'end', toRoadId: ramp.id, toEnd: 'start' }]),
      startX: 0, startZ: -20, startSpeed: 20, destination: { roadId: ramp.id, along: 180, x: 0, z: -340, direction: 'forward' } });
    let constrained = false, braked = false;
    for (let i = 0; i < 1080; i++) {
      const r = rig.step(input => { if (i < 144) input.throttle = 0.7; });
      const rules = rig.adas.trafficRules.decision;
      if (i >= 160 && Number.isFinite(rules.rampSpeedCapMps) && rules.rampSpeedCapMps! < 20) {
        constrained = true;
        assert(rig.adas.status.targetSpeedKmh / 3.6 <= rules.rampSpeedCapMps! + 1e-6, 'Stored acceleration intent overrode ramp safety');
        braked ||= (r.out.cruiseBrake ?? 0) > 0.08;
      }
    }
    assert(constrained && braked, 'Ramp limit did not reach final braking output');
  });

  run('A8-real-start-stop-lifecycle', () => {
    const road = makeRoad({ id: 'stop-start', points: [{ x: 0, z: 0 }, { x: 0, z: -300 }], laneCountPerDirection: 1, travelDirection: 'forward' });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 0, startZ: -20, startSpeed: 0 });
    rig.dynamics.setStartStopEnabled(true);
    let sawAutoStop = false;
    // BMW restart includes .2 s delay, .55 s crank and .9 s catch settling.
    for (let i = 0; i < 780; i++) {
      const r = rig.step(input => { if (i < 420) input.brake = 0.65; else input.throttle = 0.3; });
      if (r.snap.powertrain.ice?.automaticEngineStop) {
        sawAutoStop = true; assert(r.state !== 'UNAVAILABLE', 'Automatic stop treated as fault');
      }
    }
    assert(sawAutoStop, 'Fixture did not enter physical Auto Stop');
    const final = rig.dynamics.getSnapshot();
    assert(final.driveAvailable, `Normal request did not restart propulsion: ${JSON.stringify({ stop: final.powertrain.ice?.startStop,
      running: final.engineRunning, throttle: final.throttle, state: rig.adas.currentState, reason: rig.adas.status.reason })}`);
  });

  run('A9-game-boundary-parking-and-lamp-handoff', () => {
    const adapter = new VehicleControlAdapter(), driver = createNeutralVehicleInputState();
    const steer = new LaneFollowingController().command, speed = new SpeedController().command;
    const adas = new ADASController(), exception = new ExceptionRecoveryController();
    const d = exception.directives; Object.assign(d, { active: true, shouldLockDisableAdas: true,
      keepHandbrakeAfterDisarm: true, requestHazard: true });
    const cfg = createVehiclePhysicsConfig('bmw-530li-g38'); assert(cfg.parkingBrake, 'No EPB fixture');
    const epb = new ElectronicParkingBrake(cfg.parkingBrake), lights = new VehicleLightingController(), cruise = new CruiseControlController();
    epb.reset(true, false);
    for (let i = 0; i < 240; i++) {
      const wasEnabled = i === 0;
      assert(retainADASOutputForStep(false, wasEnabled, adapter.requiresDisarmedUpdate), 'Main loop discarded parking output');
      const current = lights.state;
      let out = adapter.apply(driver, false, steer, speed, adas.driverOverride.state, null,
        { ...lamps, hazardActive: current.hazard }, false, i === 0 ? d : undefined);
      assert(allowOrdinaryAssistanceForStep(false, wasEnabled) === !wasEnabled, 'Ordinary assistance overwrote the disarm step');
      if (allowOrdinaryAssistanceForStep(false, wasEnabled)) out = cruise.update(dt, out, {
        available: true, speedMetersPerSecond: 0, engineRunning: true, currentThrottle: 0, gear: 1 });
      epb.update(dt, out.handbrake, 0, true, false, true, 0, 0, true);
      lights.update(dt, out, { ignitionOn: true, actualGear: 1, steeringWheelAngle: 0 });
    }
    assert(epb.getSnapshot().engaged && lights.state.hazard, 'Parking/hazard did not reach actuators');
    driver.handbrake = 1;
    const out = adapter.apply(driver, false, steer, speed, adas.driverOverride.state, null, lamps, false);
    epb.update(dt, out.handbrake, 0, true, false, true, 0, 0, true);
    assert(epb.state === 'RELEASING', 'Driver handbrake action did not take ownership');
    assert(allowOrdinaryAssistanceForStep(false, false), 'Retained EPB input inversion permanently disabled ordinary assistance');
    assert(!retainADASOutputForStep(false, false, false), 'Ordinary assistance never resumes');
  });

  run('A10-navigation-arrived-keeps-physical-braking', () => {
    const road = makeRoad({ id: 'arrival', points: [{ x: 0, z: 0 }, { x: 0, z: -220 }], laneCountPerDirection: 1, travelDirection: 'forward', speedLimit: 40 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 0, startZ: -20, startSpeed: 6,
      destination: { roadId: 'arrival', along: 180, x: 0, z: -180, direction: 'forward' } });
    for (let i = 0; i < 12; i++) rig.step();
    let sawBrake = false;
    for (let i = 0; i < 1200; i++) {
      const r = rig.step(undefined, w => { if (w.navigationState) w.navigationState.status = 'arrived'; });
      assert(r.state !== 'UNAVAILABLE', 'Arrival cleared moving trajectory');
      sawBrake ||= (r.out.cruiseBrake ?? 0) > 0.1;
    }
    assert(sawBrake && Math.abs(rig.dynamics.speed) < 0.1 && rig.adas.speedController.command.holdingStandstill, 'Arrival did not finish braking/hold');
    metrics.arrivalFinalSpeedMps = rig.dynamics.speed;
  });

  run('A11-failed-build-retains-whole-last-path', () => {
    const v = vehicle(), planner = new RouteLanePlanner();
    const road = makeRoad({ id: 'cache', points: [{ x: 0, z: 0 }, { x: 0, z: -300 }], laneCountPerDirection: 1, travelDirection: 'forward' });
    const w = { ...world(), roadNetwork: makeNetwork([road]) }; planner.update(0.1, v, w, config, null, false);
    const before = planner.snapshot.samples.slice(0, planner.snapshot.sampleCount).map(p => ({ ...p }));
    // A failed candidate must not write to the published buffer.
    const builder = planner as unknown as { buildLocalPath: (...args: unknown[]) => number };
    const short = makeRoad({ id: 'short', points: [{ x: 1, z: 0 }, { x: 1, z: -0.1 }], laneCountPerDirection: 1, travelDirection: 'forward' });
    builder.buildLocalPath({ sections: [{ road: short, forward: true, points: short.centerline }] }, 0, 0, 0, undefined, config);
    for (let i = 0; i < before.length; i++) { near(planner.snapshot.samples[i]!.x, before[i]!.x); near(planner.snapshot.samples[i]!.z, before[i]!.z); }
    planner.update(0.1, v, { ...w, roadNetwork: undefined }, config, null, false);
    assert(planner.snapshot.valid && planner.snapshot.drivingMode === 'MAP_DEGRADED', 'Complete cache not usable in degradation');
  });

  run('A12-deck-filtering-in-forward-and-reverse', () => {
    const v = vehicle(), p = plan(); v.y = 10; for (let i = 0; i < p.sampleCount; i++) p.samples[i]!.y = 10;
    const lower = makeActor({ id: 'lower', x: 0, z: 10, y: 0, minHeight: 0, maxHeight: 1.5 });
    assert(!actorOverlapsDeck(lower, 10, v.vehicleHeight), 'Deck overlap wrong');
    const recovery = new ExceptionRecoveryController() as unknown as {
      evaluateRearCorridorSafety: (n: number, v: ADASVehicleState, w: ADASWorldContext, p: ADASPlanSnapshot,
        a: typeof lower[], count: number, strict: boolean) => { safe: boolean } };
    assert(recovery.evaluateRearCorridorSafety(3, v, world(), p, [lower], 1, false).safe, 'Lower deck blocked reverse');
    const same = { ...lower, y: 10, minHeight: 10, maxHeight: 11.5 };
    assert(!recovery.evaluateRearCorridorSafety(3, v, world(), p, [same], 1, false).safe, 'Same-deck danger ignored');
    const crossing = makeActor({ id: 'reverse-crossing', kind: 'pedestrian', x: 4, y: 10, z: 6, width: 0.6, length: 0.6, timestamp: 10,
      predictedTrajectory: [{ x: 0, y: 10, z: 6, timestamp: 12 }, { x: -2, y: 10, z: 6, timestamp: 13 }] });
    assert(!recovery.evaluateRearCorridorSafety(5, v, world(), p, [crossing], 1, false).safe, 'Position-only forecast ignored during reverse safety check');
    assert(!recovery.evaluateRearCorridorSafety(3, v, { ...world(), trafficActorProvider: { queryNearbyActors() { return Infinity; } } }, p, [], 0, true).safe,
      'Invalid extended rear provider count allowed reverse');
  });

  run('A13-single-final-steering-blend', () => {
    const v = vehicle(), p = plan(); for (let i = 0; i < p.sampleCount; i++) p.samples[i]!.curvature = 0.02;
    const full = new LaneFollowingController().update(dt, v, p, 0, 0, 1, true);
    const half = new LaneFollowingController().update(dt, v, p, 0, 0, 0.5, true);
    near(half.steering, full.steering);
    const adas = new ADASController(); adas.driverOverride.state.steeringBlend = 0.5;
    const out = new VehicleControlAdapter().apply(createNeutralVehicleInputState(), true, half, new SpeedController().command,
      adas.driverOverride.state, null, lamps, false);
    near(out.steering / full.steering, 0.5); metrics.recoverySteeringRatio = out.steering / full.steering;
  });

  run('A14-published-lane-change-jerk', () => {
    const road = makeRoad({ id: 'jerk', points: [{ x: 0, z: 0 }, { x: 0, z: -500 }], laneCountPerDirection: 2, travelDirection: 'forward', speedLimit: 80 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: -1.75, startZ: -20, startSpeed: 15 });
    let checked = false, peak = 0;
    for (let i = 0; i < 720; i++) {
      rig.step(input => { if (i === 12) input.rightIndicator = true; });
      const c = rig.adas.localPlanner.state;
      if (c.active && c.mode === 'lane_change') {
        checked = true;
        for (let k = 0; k <= 100; k++) peak = Math.max(peak,
          Math.abs(evaluateLocalTrajectoryJerkAtDs({ ...c, elapsedDistM: 0 }, c.transitionLengthM * k / 100)) * (c.planningSpeedMps ?? 15) ** 3);
      }
    }
    assert(checked && peak <= config.jerkComfortLimitMps3 + 1e-5, 'Lane-change publication violates comfort Jerk');
    metrics.laneChangePeakJerkMps3 = peak;
  });

  run('A15-early-exit-releases-system-light', () => {
    const road = makeRoad({ id: 'night', points: [{ x: 0, z: 0 }, { x: 0, z: -500 }], laneCountPerDirection: 1, travelDirection: 'forward' });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 0, startZ: -20, startSpeed: 12 });
    for (let i = 0; i < 120; i++) rig.step(undefined, w => { w.environmentTime = 'NIGHT'; });
    assert(rig.adas.requestedMainLightMode === 'high', 'Night fixture did not request high beam');
    const v = vehicle(); v.suspended = true;
    rig.adas.step(dt, createNeutralVehicleInputState(), v, world(), lamps);
    assert(rig.adas.requestedMainLightMode === null, 'Unavailable retained high beam');
  });

  run('provider-invalid-input-and-time-contract', () => {
    const adapter = new ADASPerceptionAdapter(), v = vehicle(), w = world();
    w.trafficActorProvider = { queryNearbyActors(_x, _y, _z, _r, out) {
      Object.assign(out[0]!, makeActor({ id: 'bad', x: 0, z: -5, yaw: Infinity }));
      Object.assign(out[1]!, makeActor({ id: 'good', x: 0, z: -10, timestamp: 10 }));
      return 2;
    } };
    assert(adapter.sample(v, w, 100, 1) === 1 && !adapter.dataReliable, 'Invalid provider actor entered planning');
    near(wrapADASAngle(Infinity), 0);
    w.trafficActorProvider = { queryNearbyActors() { return Infinity; } };
    assert(adapter.sample(v, w, 100, 1) === 0 && !adapter.dataReliable, 'Invalid provider count accepted');
    w.trafficActorProvider = undefined;
    w.trafficActors = [makeActor({ id: 'direct-infinite', x: 0, z: -10, width: Infinity })];
    assert(adapter.sample(v, w, 100, 1) === 0 && !adapter.dataReliable, 'Direct invalid geometry silently became a valid actor');
  });

  run('all-64-actors-enter-risk-ordered-validation', () => {
    const v = vehicle(), p = plan(), lp = new LocalTrajectoryPlanner(), w = world();
    const actors = Array.from({ length: 64 }, (_, i) => makeActor({ id: `actor-${i}`, x: i === 63 ? 0 : 6,
      z: i === 63 ? -8 : -20 - i * 0.5, width: 0.4, length: 1, kind: 'static-obstacle' }));
    lp.update(0.05, v, p, actors, actors.length, w, config, false, null);
    const debug = lp as unknown as { obsCount: number; obsPool: Array<{ id: string }> };
    assert(debug.obsCount === 64 && debug.obsPool[0]!.id === 'actor-63', 'Input ordering hid near corridor danger');
    const reversed = [...actors].reverse(), lp2 = new LocalTrajectoryPlanner();
    lp2.update(0.05, v, plan(), reversed, reversed.length, w, config, false, null);
    near(lp.state.targetOffsetM, lp2.state.targetOffsetM); assert(lp.state.blocked === lp2.state.blocked, 'Target order changed safety decision');
  });

  run('predicted-crossing-to-local-planning-and-AEB', () => {
    const v = vehicle(), p = plan(), w = world(), lp = new LocalTrajectoryPlanner(), o = new ObstacleAvoidanceController();
    p.currentApproachLaneIndex = 0; p.currentApproachLaneCount = 1;
    p.leftBoundary = 'median'; p.rightBoundary = 'road-edge';
    const pedestrian = makeActor({ id: 'forecast-only-crossing', kind: 'pedestrian', x: 5, z: -12,
      width: 0.6, length: 0.6, speed: 0, vx: 0, vz: 0, timestamp: 10,
      predictedTrajectory: [{ x: 0, y: 0, z: -12, timestamp: 11.2 }, { x: -3, y: 0, z: -12, timestamp: 12.2 }] });
    w.trafficActors = [pedestrian];
    o.collectPerceptionAndAdjacent(v, w, p, config);
    lp.update(0.05, v, p, o.perception.actors, o.perception.count, w, config, false, null);
    o.evaluateCorridorAndAEB(v, w, p, config);
    assert(lp.state.blocked && o.assessment.hasLeadActor && o.assessment.emergencyBraking,
      `A position forecast with zero current velocity failed to reach planning/AEB: ${JSON.stringify({ blocked: lp.state.blocked, lead: o.assessment.hasLeadActor, aeb: o.assessment.emergencyBraking, reason: o.assessment.reason, gap: o.assessment.leadGapM })}`);
    const cmd = new SpeedController().update(dt, v, 0, true, 0, o.assessment.emergencyBraking,
      o.assessment.emergencyBrakeDemand, false, false, true, config);
    assert(cmd.throttle === 0 && cmd.brake >= 0.8, 'Forecast conflict lost before physical brake request');
  });

  run('published-swept-body-independent-dense-reference', () => {
    const v = vehicle(), p = plan(), w = world(), lp = new LocalTrajectoryPlanner();
    v.x = 0.5; v.yaw = -0.06;
    const actor = makeActor({ id: 'diagonal-publication', x: -3.2, z: -28, yaw: 0.6, length: 6, width: 1.2, kind: 'static-obstacle' });
    lp.notifyDriverSteeringReleased(v, p, [actor], 1);
    lp.update(0.05, v, p, [actor], 1, w, config, false, null);
    assert(lp.state.active && lp.state.collisionFree && !lp.state.blocked, 'Expected a feasible checked publication');
    let checked = 0;
    for (let ds = 0; ds < 65; ds += 0.05) {
      const x = evaluateLocalTrajectoryOffsetAtDs(lp.state, ds), yaw = -Math.atan(evaluateLocalTrajectorySlopeAtDs(lp.state, ds));
      assert(!worldOverlap(createVehicleOBB({ x, z: -ds, yaw }, { length: v.vehicleLength, width: v.vehicleWidth }), createVehicleOBB(actor, actor)), 'Dense physical OBB reference found a publication collision');
      checked++;
    }
    metrics.independentPublicationBodySamples = checked;
  });

  run('recovery-opposing-borrow-respects-physical-divider', () => {
    const v = vehicle(), p = plan(), w = world(), lp = new LocalTrajectoryPlanner(); v.speed = 0;
    p.currentApproachLaneIndex = 0; p.currentApproachLaneCount = 1; p.leftBoundary = 'solid'; p.rightBoundary = 'road-edge';
    p.recoveryBypassDirection = 'left'; p.recoveryBorrowOpposing = true;
    const block = makeActor({ id: 'borrow-block', x: 0, z: -16, length: 2, width: 2, kind: 'road-block' });
    lp.update(0.05, v, p, [block], 1, w, config, false, null);
    assert(lp.state.active && lp.state.collisionFree && !lp.state.blocked && lp.state.targetOffsetM < -2, 'Approved undivided-road recovery never entered execution');
    const divider = makeActor({ id: 'physical-divider', x: -2, z: -12, length: 30, width: 0.3, kind: 'static-obstacle', isInfrastructure: true });
    lp.reset(); lp.update(0.05, v, p, [block, divider], 2, w, config, false, null);
    assert(lp.state.blocked && !lp.state.collisionFree, 'Recovery permission crossed a physical divider');
  });

  run('hybrid-source-state-reaches-speed-control', () => {
    for (const id of ['tank-500-hi4-t', 'byd-qin-plus-dmi-210-2026'] as const) {
      const road = makeRoad({ id: 'hybrid', points: [{ x: 0, z: 0 }, { x: 0, z: -400 }], laneCountPerDirection: 1, travelDirection: 'forward' });
      const rig = createSimRig({ vehicleId: id, network: makeNetwork([road]), startX: 0, startZ: -20, startSpeed: 0 });
      for (let i = 0; i < 120; i++) rig.step();
      const c = createVehiclePhysicsConfig(id), snap = rig.dynamics.getSnapshot(), av = vehicle();
      syncADASLiveVehicleTelemetry(av, c, getVehicleDescriptor(id).visualConfig.dimensions, snap, 1);
      assert(av.hybridPath !== null && av.hybridState !== undefined, 'Hybrid telemetry not connected');
      const profile = resolveADASVehicleDynamicsProfile(c, getVehicleDescriptor(id).visualConfig.dimensions, snap, createDefaultDynamicsProfile());
      assert(Number.isFinite(profile.ratedPowerW) && profile.ratedPowerW > 0, 'Live capability invalid');
      const cmd = new SpeedController().update(dt, av, 15, false, Infinity, false, 0, false, false, true, config);
      assert(Number.isFinite(cmd.throttle) && cmd.throttle <= 0.84, 'Hybrid request invalid');
      const heldKickdown = new SpeedController(); av.kickdownActive = true; av.shiftInProgress = false;
      for (let i = 0; i < 360; i++) heldKickdown.update(dt, av, 20, false, Infinity, false, 0, false, false, true, config);
      assert(heldKickdown.command.throttle > 0.15 && heldKickdown.command.throttle <= 0.84, 'Held kickdown froze throttle indefinitely');
    }
  });

  run('actual-physical-collision-handover-keeps-D', () => {
    const road = makeRoad({ id: 'hit', points: [{ x: 0, z: 0 }, { x: 0, z: -250 }], laneCountPerDirection: 1, travelDirection: 'forward' });
    const wall = createStaticOBBCollider({ id: 'wall', type: 'wall', x: 0, z: -40, width: 8, length: 1, minHeight: 0, maxHeight: 2 });
    const rig = createSimRig({ network: makeNetwork([road]), colliders: [wall], startX: 0, startZ: -30, startSpeed: 15 });
    let handover = false;
    for (let i = 0; i < 960; i++) {
      const r = rig.step(input => { if (i < 120 && !rig.adas.status.collisionLocked) input.throttle = 1; });
      if (r.state === 'COLLISION_HANDOVER') { handover = true; break; }
    }
    assert(handover && rig.lights.state.hazard && rig.dynamics.getSnapshot().transmission.selectedMode === 'D', 'Collision handover lost real actuator state');
  });

  run('R-D-confirmation-to-validated-bypass-completion', () => {
    const road = makeRoad({ id: 'recovery-loop', points: [{ x: 0, z: 0 }, { x: 0, z: -260 }], laneCountPerDirection: 2, laneWidth: 3.5, roadType: 'urban', speedLimit: 50 });
    const first = makeActor({ id: 'recovery-first', kind: 'road-block', x: 5.25, z: -20, length: 2.2, width: 2.5 });
    const second = makeActor({ id: 'recovery-second', kind: 'static-obstacle', x: 1.75, z: -42, length: 3, width: 2.2 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 5.25, startZ: -12, startSpeed: 4, actors: [first, second],
      destination: { roadId: road.id, along: 240, x: 5.25, z: -240, direction: 'forward' } });
    let reversed = false, forward = false, completed = false, sawReturn = false;
    for (let i = 0; i < 7200; i++) {
      let requested: 'R' | 'D' | undefined;
      const r = rig.step(input => {
        const prompt = rig.adas.status.awaitingDriverGearShift;
        if (prompt) { requested = prompt; input.brake = 1; input.driveSelector = prompt; }
      });
      assert(r.out.driveSelector === requested && r.out.directGear === undefined, 'Recovery emitted an automatic gear command');
      for (const actor of [first, second]) assert(!worldOverlap(createVehicleOBB(r.snap, rig.dims), createVehicleOBB(actor, actor)), 'Physical body collided during recovery');
      reversed ||= r.state === 'BLOCKED_REVERSE'; forward ||= r.state === 'BLOCKED_FORWARD_AVOIDANCE';
      sawReturn ||= rig.adas.localPlanner.state.returnStartDistM !== undefined;
      if (reversed && forward && r.snap.z < -34 && rig.adas.exceptionRecovery.currentBlockedPhase === 'NONE' && Math.abs(r.snap.x - 5.25) < 0.9) {
        completed = true; metrics.reverseRecoveryCompletionS = rig.simTime; break;
      }
    }
    assert(reversed && forward && sawReturn && completed, `Recovery did not complete the physical bypass: ${JSON.stringify({ reversed, forward, sawReturn, x: rig.dynamics.x, z: rig.dynamics.z, state: rig.adas.currentState, reason: rig.adas.status.reason })}`);
  });

  return { passed: tests.length, tests, metrics };
}

export function runADASBrakeAttributionSelfTest(): { assertions: number } {
  const adas = new ADASController(), v = vehicle(), p = plan();
  const rules = adas.trafficRules.decision, obstacle = adas.obstacleAvoidance.assessment;
  Object.assign(rules, { speedLimitMps: 30, targetSpeedMps: 30, curveAndTurnSpeedCapMps: 30,
    rampSpeedCapMps: Infinity, arrivalSpeedCapMps: Infinity, mustStop: false });
  obstacle.dataReliable = true;
  const local = createEmptyLocalTrajectoryState(); p.localTrajectory = local;
  const controller = adas as unknown as { updateBrakeAttribution: (vehicle: ADASVehicleState, plan: ADASPlanSnapshot,
    ruleDecision: typeof rules, obstacleDecision: typeof obstacle, target: number, obstacleSpeed: number, accel: number, brake: number) => void };
  Object.assign(local, { blocked: true, collisionFree: false, reason: '局部走廊受阻', firstCollisionDistanceM: 7 });
  controller.updateBrakeAttribution(v, p, rules, obstacle, 0, 0, -2, 0.2);
  assert(adas.status.brakeAttribution?.source === 'PLAN_INVALID' && adas.status.brakeAttribution.distanceM === 7,
    'A real local planning failure lost its braking cause');
  Object.assign(local, { active: true, blocked: false, collisionFree: true, speedCapMps: 8, reason: '局部轨迹安全限速' });
  controller.updateBrakeAttribution(v, p, rules, obstacle, 8, 8, -2, 0.2);
  assert(String(adas.status.brakeAttribution?.source) === 'CURVE_SPEED_CAP', 'Checked local speed cap lost its braking cause');
  Object.assign(local, { active: false, speedCapMps: Infinity });
  controller.updateBrakeAttribution(v, p, rules, obstacle, 5, Infinity, -2, 0.2);
  assert(String(adas.status.brakeAttribution?.source) === 'UNATTRIBUTED_BRAKE', 'Unknown brake cause was blanket relabeled');
  return { assertions: 3 };
}
