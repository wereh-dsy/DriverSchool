import { createVehiclePhysicsConfig } from '../VehicleCatalog';
import { LocalTrajectoryPlanner } from './LocalTrajectoryPlanner';
import { RouteLanePlanner } from './RouteLanePlanner';
import { createSimRig, makeActor, makeNetwork, makeRoad } from './ADASSystem.selftest';
import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { DrivingStrategyCoordinator } from './DrivingStrategyCoordinator';
import { DriverOverrideController } from './DriverOverrideController';
import { ExceptionRecoveryController } from './ExceptionRecoveryController';
import { TrafficRuleController } from './TrafficRuleController';
import { ObstacleAvoidanceController } from './ObstacleAvoidanceController';
import { SpeedController } from './SpeedController';
import { ADASTravelTimeProfile, physicalPathSlope, physicalPathSecondDerivative } from './ADASPathMath';
import { BrakeSystem } from '../physics/BrakeSystem';
import { recordADASPhysicalExecution } from './ADASExecutionDiagnostics';
import { ADASVisualizationExtractor } from './visualization/ADASVisualizationExtractor';
import { makeBaseInput } from './visualization/ADASVisualization.selftest';
import { DEFAULT_ADAS_CONFIG as config, createADASExecutionDiagnostics, createEmptyAdjacentClearance, createEmptyLocalTrajectoryState,
  evaluateLocalTrajectoryOffsetAtDs, evaluateLocalTrajectoryJerkAtDs, type ADASVehicleState, type ADASWorldContext } from './ADASTypes';

function driver() {
  return { steering: 0, throttle: 0, brake: 0, handbrake: 0, leftIndicatorEdge: false, rightIndicatorEdge: false,
    hazardEdge: false, leftSignalActive: false, rightSignalActive: false, hazardActive: false, adasToggleEdge: false };
}
function setTestRoadWidth(p: ReturnType<typeof strategyPlan>, width: number): void {
  p.currentApproachLaneCount = 1; p.currentApproachLaneIndex = 0; p.currentLaneWidth = width;
  for (let i = 0; i < p.sampleCount; i++) Object.assign(p.samples[i]!,
    { approachLaneCount: 1, approachLaneIndex: 0, laneWidth: width });
}
function recoveryFixture() {
  const v = strategyVehicle(); v.speed = 0;
  const p = strategyPlan(), w = strategyWorld(), recovery = new ExceptionRecoveryController();
  const rules = new TrafficRuleController().decision, obstacle = new ObstacleAvoidanceController().assessment;
  const blocker = makeActor({ id: 'fixed', kind: 'road-block', x: 0, z: -8, length: 2, width: 1 });
  Object.assign(obstacle, { hasLeadActor: true, leadActorId: blocker.id, leadActorKind: blocker.kind,
    leadIsStatic: true, leadGapM: 4.7, leadX: 0, leadY: 0, leadZ: -8, leadYaw: 0,
    leadLength: 2, leadWidth: 1, leadHeight: 1.5, canEvadeWithoutStopping: false });
  Object.assign(obstacle.leftLane, { exists: true, safe: true, boundaryCrossable: true, routeCompatible: true });
  Object.assign(obstacle.rightLane, { exists: true, safe: true, boundaryCrossable: true, routeCompatible: true });
  return { v, p, w, recovery, rules, obstacle, blocker };
}

export function strategyVehicle(): ADASVehicleState {
  const c = createVehiclePhysicsConfig('bmw-530li-g38');
  return { x: 0, y: 0, z: 0, yaw: 0, speed: 8, lateralVelocity: 0, yawRate: 0, acceleration: 0,
    steeringAngle: 0, steeringWheelAngle: 0, throttle: 0, brake: 0, wheelBase: c.wheelBase,
    vehicleWidth: 1.8, vehicleLength: 4.6, vehicleHeight: 1.5, steeringConfig: c.steering,
    vehicleOperational: true, driveAvailable: true, forwardGear: true, parkingBrakeActive: false,
    autoHoldHolding: false, suspended: false };
}
export function strategyPlan() {
  const p = new RouteLanePlanner().snapshot;
  Object.assign(p, { valid: true, sampleCount: 110, egoSampleIndex: 0, egoS: 0,
    currentLaneWidth: 4, currentApproachLaneIndex: 1, currentApproachLaneCount: 3,
    currentSpeedLimitMps: 15, leftBoundary: 'dashed', rightBoundary: 'dashed', remainingRouteDistanceM: 500 });
  for (let i = 0; i < p.sampleCount; i++) Object.assign(p.samples[i]!,
    { s: i * 2, x: 0, y: 0, z: -i * 2, yaw: 0, curvature: 0, laneWidth: 4,
      approachLaneIndex: 1, approachLaneCount: 3, leftBoundary: 'dashed', rightBoundary: 'dashed' });
  return p;
}
export function strategyWorld(): ADASWorldContext {
  return { navigationState: null, roadNetwork: undefined, nearbyNetwork: undefined,
    trafficSignals: undefined, simulationTime: 10 };
}
export function strategyAssert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(`Driving strategy: ${message}`);
}

export function runDrivingStrategySelfTests() {
  const tests: string[] = [];
  const failures: string[] = [];
  const run = (name: string, fn: () => void) => {
    try { fn(); tests.push(name); } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
  };
  run('C01-centre-fixture-retains-both-road-sides', () => {
    for (const side of [-1, 1]) {
      const p = strategyPlan(), v = strategyVehicle(), planner = new LocalTrajectoryPlanner();
      const centre = makeActor({ id: 'centre:pier:', kind: 'static-obstacle', isInfrastructure: true,
        x: 0, z: -32, width: 0.5, length: 1 });
      const blockOther = makeActor({ id: 'side', kind: 'static-obstacle', x: -side * 3, z: -32, width: 3, length: 5 });
      const state = planner.update(.05, v, p, [centre, blockOther], 2, strategyWorld(), config, false, null);
      strategyAssert(state.corridorLeftHardM < -4 && state.corridorRightHardM > 4, 'Finite pier changed the global road bounds');
      strategyAssert(!state.blocked && state.collisionFree && Math.sign(state.targetOffsetM) === side,
        'A clear side of the centre pier was discarded');
    }
  });
  run('C01-staggered-fixtures-publish-a-continuous-weave', () => {
    const p = strategyPlan(), v = strategyVehicle(); v.speed = 0;
    const actors = [
      makeActor({ id: 'first:pier:', kind: 'static-obstacle', isInfrastructure: true, x: .7, z: -15, width: 3, length: 1 }),
      makeActor({ id: 'second:pier:', kind: 'static-obstacle', isInfrastructure: true, x: -1, z: -43, width: 4, length: 1 }),
      makeActor({ id: 'left:wall:', kind: 'static-obstacle', isInfrastructure: true, x: -4.5, z: -25, width: 1, length: 100 }),
      makeActor({ id: 'right:wall:', kind: 'static-obstacle', isInfrastructure: true, x: 4.5, z: -25, width: 1, length: 100 }),
    ];
    const state = new LocalTrajectoryPlanner().update(.05, v, p, actors, actors.length, strategyWorld(), config, false, null);
    strategyAssert(state.collisionFree && !state.blocked && state.returnStartDistM !== undefined &&
      state.targetOffsetM < 0 && state.returnTargetOffsetM! > 0, `Staggered finite fixtures were merged into a wall: ${JSON.stringify(state)}`);
    strategyAssert(evaluateLocalTrajectoryOffsetAtDs(state, 40) > 0, 'Second segment does not actually execute');
    const coordinatedPlan = strategyPlan(), coordinator = new DrivingStrategyCoordinator();
    coordinator.beginCycle(v, coordinatedPlan, actors, actors.length, strategyWorld(), new TrafficRuleController().decision,
      driver(), new DriverOverrideController().state, config);
    const selected = new LocalTrajectoryPlanner().update(.05, v, coordinatedPlan, actors, actors.length,
      strategyWorld(), config, false, null, undefined, undefined, coordinator);
    strategyAssert(selected.collisionFree && selected.returnStartDistM !== undefined && coordinator.decision.feasibleCount > 0,
      'The staggered solution did not enter the real coordinator candidate selection');
  });
  run('C04-partial-borrow-independent-of-full-lane-gap', () => {
    const p = strategyPlan(), v = strategyVehicle(); v.speed = 3;
    const left = { ...createEmptyAdjacentClearance(), exists: true, safe: false, boundaryCrossable: true };
    const actors = [makeActor({ id: 'blocker', kind: 'static-obstacle', x: .4, z: -24, width: 1.3, length: 2 }),
      makeActor({ id: 'far-side-neighbor', kind: 'vehicle', x: -5.1, z: -18, speed: 3, width: 1.6, length: 4 }),
      makeActor({ id: 'right', kind: 'static-obstacle', x: 2.8, z: -24, width: 2.5, length: 12 })];
    const state = new LocalTrajectoryPlanner().update(.05, v, p, actors, actors.length, strategyWorld(), config, false, null, left);
    strategyAssert(!state.blocked && state.collisionFree && state.targetOffsetM < -1, 'Partial strip inherited the full-lane rejection');
  });
  run('C05-infeasible-navigation-does-not-occupy-the-candidate-slot', () => {
    const c = new DrivingStrategyCoordinator();
    const chosen = c.selectLane([
      { direction: 'right', targetLane: 2, reason: 'navigation', priority: 1, feasible: false, rejection: 'rear traffic' },
      { direction: 'left', targetLane: 0, reason: 'obstacle', priority: 3, feasible: true, rejection: '' },
    ], 2);
    strategyAssert(chosen?.direction === 'left', 'Failed navigation blocked the safe fallback');
    const candidates = [
      { direction: 'right' as const, targetLane: 2, reason: 'navigation' as const, priority: 1, feasible: true, rejection: '' },
      { direction: 'left' as const, targetLane: 0, reason: 'obstacle' as const, priority: 3, feasible: true, rejection: '' },
    ];
    c.rejectLaneTarget('road', 2, 10);
    strategyAssert(c.selectLane(candidates, 2, 'road', 10.1)?.targetLane === 0 &&
      c.selectLane(candidates, 2, 'road', 10.7)?.targetLane === 2,
      'Downstream trajectory rejection did not allow fallback and bounded retry');
  });
  run('C06-arrival-uses-actual-speed-and-acceleration', () => {
    const normal = new ADASTravelTimeProfile(), slow = new ADASTravelTimeProfile();
    normal.build(8, 1, 8); slow.build(8, 1, .65);
    strategyAssert(slow.at(2) > .15 && slow.at(2) < .5, 'Slow candidate teleported to its target speed');
    strategyAssert(slow.at(30) > normal.at(30) + 5, 'Different speed candidates share a fictitious minimum-speed clock');
    const rest = new ADASTravelTimeProfile(); rest.build(0, 0, 0);
    strategyAssert(!Number.isFinite(rest.at(1)), 'Stopped vehicle was artificially advanced');
    const stop = new ADASTravelTimeProfile(); stop.build(8, -.4, 0);
    strategyAssert(Number.isFinite(stop.at(stop.distanceReachedM)) &&
      Number.isFinite(stop.halfWindow(stop.distanceReachedM, .75)) &&
      !Number.isFinite(stop.at(stop.distanceReachedM + .01)), 'The fractional stopping cell was not fully bounded');
  });
  run('C06-joint-search-finds-slower-dynamic-window', () => {
    const p = strategyPlan(), v = strategyVehicle(), w = strategyWorld(); v.speed = 6;
    const actors = [makeActor({ id: 'centre', kind: 'static-obstacle', x: 0, z: -29, width: 1, length: 2 }),
      makeActor({ id: 'right', kind: 'static-obstacle', x: 3.5, z: -26, width: 4, length: 18 }),
      makeActor({ id: 'crossing', kind: 'vehicle', x: -5, z: -20, yaw: -Math.PI / 2, speed: 1,
        predictedTrajectory: [{ x: -2, y: 0, z: -20, timestamp: 12 },
          { x: 6, y: 0, z: -20, timestamp: 16 }] })];
    const c = new DrivingStrategyCoordinator();
    c.beginCycle(v, p, actors, actors.length, w, new TrafficRuleController().decision, driver(), new DriverOverrideController().state, config);
    const state = new LocalTrajectoryPlanner().update(.05, v, p, actors, actors.length, w, config, false, null, undefined, undefined, c);
    strategyAssert(!state.blocked && c.decision.feasibleCount > 0 && c.decision.speedConstraint < v.speed,
      `Joint search did not choose a slower checked path: ${JSON.stringify(c.decision)}`);
    strategyAssert(state.executionSpeedMps === c.decision.speedConstraint, 'Coordinator decision is not the published trajectory');
  });
  run('C02-temporary-rear-risk-waits-without-parking-and-recovers', () => {
    const f = recoveryFixture();
    const rear = makeActor({ id: 'rear', kind: 'vehicle', x: 0, z: 7, speed: 12 });
    for (let i = 0; i < 30; i++) f.recovery.stepBlockedRecovery(.05, f.v, f.w, f.p, f.obstacle, f.rules, [f.blocker, rear], 2, false, config);
    const wait = f.recovery.directives;
    strategyAssert(wait.state === 'WAITING_FOR_GAP' && !wait.requestHandbrake && !wait.requestHazard, 'Temporary rear occupancy became permanent parking');
    f.obstacle.hasLeadActor = false;
    f.recovery.stepBlockedRecovery(.05, f.v, f.w, f.p, f.obstacle, f.rules, [], 0, false, config);
    strategyAssert(f.recovery.currentBlockedPhase === 'NONE', 'Removed blocker did not release waiting');
  });
  run('C03-pedal-and-steering-cancel-maneuver-without-disarming', () => {
    const road = makeRoad({ id: 'wait', points: [{ x: 0, z: 0 }, { x: 0, z: -180 }],
      laneCountPerDirection: 1, travelDirection: 'forward', speedLimit: 35 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 0, startZ: -10, startSpeed: 0,
      actors: [makeActor({ id: 'wide-block', kind: 'road-block', x: 0, z: -18, width: 5, length: 2 })] });
    for (let i = 0; i < 260; i++) rig.step();
    strategyAssert(rig.adas.exceptionRecovery.currentBlockedPhase !== 'NONE', 'Fixture did not reach an actual blocked state');
    const { out } = rig.step(input => { input.throttle = .25; });
    strategyAssert(rig.adas.isEnabled && out.throttle === .25 && out.cruiseBrake === 0, 'Pedal canceled the entire ADAS or retained an ordinary brake');
    strategyAssert(rig.adas.strategyCoordinator.decision.maneuverPhase === 'DRIVER_GUIDED', 'Pedal intent did not enter replanning');
    const next = rig.step(input => { input.steering = .3; input.brake = .2; });
    strategyAssert(rig.adas.isEnabled && next.out.steering === .3 && next.out.brake === .2 && next.out.cruiseThrottle === 0,
      'Independent steering/brake authority was lost');
  });
  run('C07-handoff-inherits-live-slope-and-curvature-even-at-low-speed', () => {
    const p = strategyPlan(), v = strategyVehicle(), planner = new LocalTrajectoryPlanner();
    v.x = .45; v.speed = 1; v.lateralVelocity = .16; v.yawRate = -.025;
    planner.notifyDriverSteeringReleased(v, p);
    strategyAssert(Math.abs(planner.state.startSlope! - physicalPathSlope(v, 0)) < 1e-9, 'Lateral motion was discarded');
    strategyAssert(Math.abs(planner.state.startSecondDerivative! - physicalPathSecondDerivative(v, 0)) < 1e-9, 'Live curvature was discarded');
    strategyAssert(evaluateLocalTrajectoryJerkAtDs(planner.state, planner.state.transitionLengthM + 1) === 0,
      'The constant tail still reported the polynomial endpoint jerk');
  });
  run('C06-moving-zero-distance-stop-is-not-a-standstill-hold', () => {
    const controller = new SpeedController(), v = strategyVehicle(); v.speed = 12;
    for (let i = 0; i < 60; i++) {
      const command = controller.update(1 / 120, v, 0, true, 0, false, 0, false, false, true, config);
      strategyAssert(!command.holdingStandstill && command.desiredAccelMps2 < 0,
        'A moving car bypassed normal deceleration and entered parking hold');
    }
    v.speed = .2;
    strategyAssert(controller.update(1 / 120, v, 0, true, 0, false, 0, false, false, true, config).holdingStandstill,
      'A real standstill lost its physical creep hold');
  });
  run('C07-physical-handoff-stays-inside-the-authored-road', () => {
    const road = makeRoad({ id: 'physical-handoff', points: [{ x: 0, z: 0 }, { x: 0, z: -340 }],
      laneCountPerDirection: 2, laneWidth: 3.6, speedLimit: 60 });
    const obstacle = makeActor({ id: 'handoff-box', kind: 'static-obstacle', x: 1.8, z: -85, length: 4, width: 1.8 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 1.8, startZ: -20, startSpeed: 12,
      destination: { roadId: road.id, along: 320, x: 0, z: -320, direction: 'forward' }, actors: [obstacle] });
    for (let i = 0; i < 240; i++) rig.step();
    let passed = false;
    for (let i = 0; i < 720; i++) {
      const result = rig.step((input, _time, current) => {
        if (i / 120 < 1.3) input.steering = Math.max(-.22, Math.min(.22, (2.75 - current.x) * .28 + current.yaw * 1.1));
      });
      const s = result.snap;
      const halfExtent = Math.abs(Math.cos(s.yaw)) * rig.dims.width * .5 + Math.abs(Math.sin(s.yaw)) * rig.dims.length * .5;
      strategyAssert(s.x + halfExtent <= road.width * .5 + .01 && s.x - halfExtent >= -.01,
        `The controlled physical body left the forward pavement: x=${s.x}, extent=${halfExtent}`);
      strategyAssert(rig.adas.isEnabled, 'Manual handoff disabled assistance');
      if (s.z < obstacle.z - obstacle.length * .5 - rig.dims.length) passed = true;
    }
    strategyAssert(passed, 'The safe braking prefix did not reopen a forward passing strategy');
  });
  run('C08-reverse-no-progress-never-prompts-D-as-completed', () => {
    const f = recoveryFixture();
    for (let i = 0; i < 30; i++) f.recovery.stepBlockedRecovery(.05, f.v, f.w, f.p, f.obstacle, f.rules, [f.blocker], 1, false, config);
    strategyAssert(f.recovery.directives.awaitingDriverGearShift === 'R', `No valid reverse fixture: ${f.recovery.directives.reason}`);
    f.v.forwardGear = false; f.v.reverseGear = true; f.v.driveSelector = 'R';
    let sawExecutionFailure = false;
    for (let i = 0; i < 100; i++) {
      f.recovery.stepBlockedRecovery(.05, f.v, f.w, f.p, f.obstacle, f.rules, [f.blocker], 1, false, config);
      sawExecutionFailure ||= f.recovery.currentBlockedPhase === 'RECOVERY_FAILED';
      strategyAssert(String(f.recovery.directives.awaitingDriverGearShift) !== 'D', 'Reverse without displacement was reported completed');
    }
    strategyAssert(sawExecutionFailure && f.recovery.currentBlockedPhase === 'DRIVER_HANDOVER', 'No-progress execution has no explicit failure and handover result');
    f.recovery.stepBlockedRecovery(.05, f.v, f.w, f.p, f.obstacle, f.rules, [f.blocker], 1, true, config);
    strategyAssert(f.recovery.directives.abortedByDriver && String(f.recovery.currentBlockedPhase) === 'NONE', 'Manual cancel did not clear reverse execution');
  });
  run('C09-bottleneck-order-holds-and-releases-after-tail-clear', () => {
    const p = strategyPlan(), v = strategyVehicle(), w = strategyWorld(), c = new DrivingStrategyCoordinator();
    setTestRoadWidth(p, 3.2);
    v.speed = 2;
    const other = makeActor({ id: 'oncoming', kind: 'vehicle', x: .2, z: -12, yaw: Math.PI, speed: 3, width: 1.9 });
    c.bottleneck.update(v, p, [other], 1, w);
    strategyAssert(c.bottleneck.decision.active && c.bottleneck.decision.waiting, 'Narrow conflict did not establish an order');
    w.simulationTime += .2; other.z -= .5;
    c.bottleneck.update(v, p, [other], 1, w);
    strategyAssert(c.bottleneck.decision.waiting, 'Right of way oscillated after small motion');
    other.z = 8;
    c.bottleneck.update(v, p, [other], 1, w);
    strategyAssert(!c.bottleneck.decision.active, 'Oncoming tail clear did not release the bottleneck');
  });
  run('C09-safe-first-pass-reaches-a-checked-trajectory', () => {
    const p = strategyPlan(), v = strategyVehicle(), w = strategyWorld(), c = new DrivingStrategyCoordinator();
    setTestRoadWidth(p, 7);
    p.leftBoundary = 'road-edge'; p.rightBoundary = 'road-edge'; v.speed = 4;
    const actors = [makeActor({ id: 'narrowing', kind: 'static-obstacle', x: -2.8, z: -25, width: 4, length: 15 }),
      makeActor({ id: 'far-oncoming', kind: 'vehicle', x: 1.4, z: -100, yaw: Math.PI, speed: 3, width: 1.9 })];
    c.beginCycle(v, p, actors, actors.length, w, new TrafficRuleController().decision, driver(), new DriverOverrideController().state, config);
    strategyAssert(c.bottleneck.decision.active && !c.bottleneck.decision.waiting, 'Safe temporal window was reduced to unconditional oncoming wait');
    const state = new LocalTrajectoryPlanner().update(.05, v, p, actors, actors.length, w, config, false, null, undefined, undefined, c);
    strategyAssert(state.collisionFree && !state.blocked && c.decision.selectedStrategy === 'BOTTLENECK_COORDINATION' && c.decision.speedConstraint > 0,
      'First-pass decision did not reach the executable geometry and speed constraints');
  });
  run('C09-unrelated-road-does-not-block-and-rear-pocket-is-identified', () => {
    const p = strategyPlan(), v = strategyVehicle(), w = strategyWorld(), c = new DrivingStrategyCoordinator();
    setTestRoadWidth(p, 7);
    const outside = makeActor({ id: 'parallel-road', kind: 'vehicle', x: 20, z: -10, yaw: Math.PI, speed: 4 });
    c.bottleneck.update(v, p, [outside], 1, w);
    strategyAssert(!c.bottleneck.decision.active, 'An oncoming car on another road prohibited movement');
    v.x = 1.4; v.speed = 0;
    const constriction = makeActor({ id: 'constriction', kind: 'static-obstacle', x: -2.8, z: -4, width: 4, length: 12 });
    const oncoming = makeActor({ id: 'near-oncoming', kind: 'vehicle', x: 1.4, z: -6, yaw: Math.PI, speed: 2 });
    c.bottleneck.update(v, p, [constriction, oncoming], 2, w);
    strategyAssert(c.bottleneck.decision.waiting && c.bottleneck.decision.retreatM > 0,
      'A trapped meeting did not identify the clear rear holding pocket');
    oncoming.vx = 0; oncoming.vz = 0; oncoming.speed = 0;
    c.bottleneck.update(v, p, [constriction, oncoming], 2, w);
    strategyAssert(c.bottleneck.decision.active && c.bottleneck.decision.waiting && c.bottleneck.decision.retreatM > 0,
      'A stopped oncoming participant disappeared before the conflict and rear retreat were resolved');
  });
  run('C09-authored-narrowing-selects-the-nearest-wide-holding-pocket', () => {
    const p = strategyPlan(), v = strategyVehicle(), c = new DrivingStrategyCoordinator();
    setTestRoadWidth(p, 7); v.speed = 2;
    for (let i = 0; i < p.sampleCount; i++) if (p.samples[i]!.s >= 20 && p.samples[i]!.s <= 40) p.samples[i]!.laneWidth = 3.2;
    const other = makeActor({ id: 'inside-authored-neck', kind: 'vehicle', x: .1, z: -30, yaw: Math.PI, speed: 3, width: 1.9 });
    c.bottleneck.update(v, p, [other], 1, strategyWorld());
    strategyAssert(c.bottleneck.decision.active && c.bottleneck.decision.waiting &&
      c.bottleneck.decision.entryM >= 18 && c.bottleneck.decision.stopDistanceM > 8 &&
      c.bottleneck.decision.stopDistanceM < c.bottleneck.decision.entryM,
    'Width changes without static actors were ignored or the wide holding position was lost');
    other.z = -60; other.vz = 3; other.speed = 3;
    c.bottleneck.reset();
    c.bottleneck.update(v, p, [other], 1, strategyWorld());
    strategyAssert(c.bottleneck.decision.waiting, 'Approaching opponent did not require initial yielding');
    other.vz = 0; other.speed = 0;
    const reopened = strategyWorld(); reopened.simulationTime += 1.1;
    c.bottleneck.update(v, p, [other], 1, reopened);
    strategyAssert(c.bottleneck.decision.active && !c.bottleneck.decision.waiting,
      'An obsolete wait lock persisted after the opponent stopped outside the conflict');
    other.z = -55; other.vz = 20; other.speed = 20; reopened.simulationTime += .1;
    c.bottleneck.update(v, p, [other], 1, reopened);
    strategyAssert(c.bottleneck.decision.waiting, 'Strategy hysteresis overruled a newly unsafe arrival window');
  });
  run('C10-zero-request-keeps-physical-residual-attribution', () => {
    const road = makeRoad({ id: 'diag', points: [{ x: 0, z: 0 }, { x: 0, z: -100 }], laneCountPerDirection: 1 });
    const rig = createSimRig({ network: makeNetwork([road]), startSpeed: 0, startX: 1.75, startZ: -10 });
    const brakes = new BrakeSystem(rig.dynamics.config.brakes), diag = createADASExecutionDiagnostics();
    brakes.setCruiseRequest(.4, 1); brakes.setCruiseRequest(1 / 120, 0);
    recordADASPhysicalExecution(diag, brakes, rig.dynamics.getSnapshot(), 11);
    strategyAssert(diag.finalBrake === 0 && diag.residualPressure > 0 && diag.physicalSource === 'RESIDUAL_HYDRAULIC',
      'Zero request hid the physical hydraulic tail');
  });
  run('C11-ribbon-samples-the-published-curve-not-the-lane-change-clock', () => {
    const input = makeBaseInput(), extractor = new ADASVisualizationExtractor();
    Object.assign(input.plan.laneChange, { active: true, phase: 'executing', toLaneIndex: 1,
      lateralDeltaM: 3.5, elapsedSeconds: 2.8, durationSeconds: 3 });
    const curve = { ...createEmptyLocalTrajectoryState(), active: true, mode: 'lane_change' as const,
      startOffsetM: .4, targetOffsetM: 1.3, startSlope: .03, transitionLengthM: 26, elapsedDistM: 6 };
    Object.assign(input.plan, { localTrajectory: curve });
    const packet = extractor.buildWorldPacket(input);
    strategyAssert(packet.ribbonActive && packet.sampleCount > 4, 'No execution ribbon was produced');
    for (let i = 0; i < packet.sampleCount; i++) {
      const ds = -packet.points[i * 3 + 2]! - input.plan.egoS;
      strategyAssert(Math.abs(packet.points[i * 3]! - evaluateLocalTrajectoryOffsetAtDs(curve, ds)) < 1e-5,
        'HUD used a timer-generated curve instead of the published C2 curve');
    }
    Object.assign(input.plan, { localTrajectory: undefined });
    const intent = extractor.buildWorldPacket(input);
    for (let i = 0; i < intent.sampleCount; i++) strategyAssert(intent.points[i * 3] === 0, 'Unpublished intent was shown as an execution path');
  });
  run('C02-road-opens-and-the-physical-vehicle-resumes-without-a-toggle', () => {
    const road = makeRoad({ id: 'opening', points: [{ x: 0, z: 0 }, { x: 0, z: -180 }],
      laneCountPerDirection: 1, travelDirection: 'forward', speedLimit: 35 });
    const rig = createSimRig({ network: makeNetwork([road]), startX: 0, startZ: -10, startSpeed: 0,
      actors: [makeActor({ id: 'temporary-block', kind: 'road-block', x: 0, z: -18, width: 5, length: 2 })] });
    for (let i = 0; i < 260; i++) rig.step();
    strategyAssert(rig.adas.exceptionRecovery.currentBlockedPhase !== 'NONE', 'Fixture did not enter waiting');
    for (let i = 0; i < 600; i++) rig.step(undefined, w => { w.trafficActors = []; });
    strategyAssert(rig.adas.isEnabled && String(rig.adas.exceptionRecovery.currentBlockedPhase) === 'NONE' && rig.dynamics.speed > 3,
      'An opened road did not restore physical forward driving');
    strategyAssert(!rig.lights.state.hazard && !rig.dynamics.getSnapshot().parkingBrake.engaged, 'Ordinary waiting retained hazard or parking');
  });
  run('collision-lock-is-not-cleared-by-normal-driver-intent', () => {
    const f = recoveryFixture();
    f.v.speed = 3; f.v.collision = { collided: true, deltaSpeedMps: 2,
      contacts: [{ colliderId: 'wall', colliderType: 'wall', inwardSpeed: 2, penetration: .15, maxHeight: 2 }] };
    const collision = f.recovery.stepCollision(.05, true, f.v);
    strategyAssert(collision.state === 'COLLISION_STOPPING' && collision.brake === 1, 'Real collision lost priority');
    f.recovery.stepBlockedRecovery(.05, f.v, f.w, f.p, f.obstacle, f.rules, [], 0, true, config);
    strategyAssert(f.recovery.isCollisionLocked && f.recovery.isCollisionStopHoldInProgress, 'Ordinary cancel unlocked collision');
    const input = createNeutralVehicleInputState(); input.throttle = 1;
    strategyAssert(input.throttle === 1 && f.recovery.stepCollision(.05, true, f.v).throttle === 0, 'Collision allowed driver acceleration');
  });
  if (failures.length) throw new Error(JSON.stringify({ passed: tests.length, tests, failures }));
  return { passed: tests.length, tests };
}
