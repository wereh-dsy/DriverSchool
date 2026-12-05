import type { SteeringConfig } from '../config';
import type { StaticCollider } from '../physics/CollisionSystem';
import type { NavigationState } from '../../world/navigation/NavigationController';
import type { RoadNetworkData } from '../../world/navigation/RoadNetwork';
import type { TrafficSignalProvider } from '../../world/navigation/TrafficSignalState';

/** Top-level ADAS V3 state machine states. */
export type ADASState =
  // Operational driving states (V3 persistent state machine)
  | 'CRUISE'
  | 'FOLLOW'
  | 'DECELERATING'
  | 'PREPARING_LANE_CHANGE'
  | 'LANE_CHANGING'
  | 'AVOIDANCE'
  | 'INTERSECTION'
  | 'RAMP_ENTRY'
  | 'RAMP_EXIT'
  | 'UNMARKED_ROAD'
  | 'ROAD_BLOCKED'
  | 'SAFE_STOP'
  // Exception handling & recovery states (V3.4)
  | 'COLLISION_STOPPING'
  | 'COLLISION_HOLD'
  | 'COLLISION_HANDOVER'
  | 'BLOCKED_RECOVERY_CHECK'
  | 'BLOCKED_REVERSE'
  | 'BLOCKED_REVERSE_STOP'
  | 'BLOCKED_FORWARD_AVOIDANCE'
  | 'BLOCKED_RECOVERY_FAILED'
  | 'TEMPORARILY_BLOCKED'
  | 'WAITING_FOR_GAP'
  | 'REPLAN_REQUIRED'
  | 'RECOVERY_FAILED'
  | 'DRIVER_HANDOVER'
  // System lifecycle & arbitration states
  | 'OFF'
  | 'INITIALIZING'
  | 'ACTIVE'
  | 'DRIVER_STEERING_OVERRIDE'
  | 'DRIVER_ACCELERATION_OVERRIDE'
  | 'LANE_CHANGE'
  | 'STOPPING_FOR_SIGNAL'
  | 'OBSTACLE_RESPONSE'
  | 'EMERGENCY_BRAKING'
  | 'DEGRADED'
  | 'UNAVAILABLE';

export type ADASManeuverType =
  | 'FOLLOW_LANE'
  | 'LANE_CHANGE_LEFT'
  | 'LANE_CHANGE_RIGHT'
  | 'TURN_LEFT'
  | 'TURN_RIGHT'
  | 'UTURN'
  | 'MERGE'
  | 'EXIT_RAMP'
  | 'APPROACH_STOP'
  | 'ARRIVING';

export type TurnSignalRequest = 'left' | 'right' | null;
export type LaneBoundaryKind = 'solid' | 'dashed' | 'median' | 'road-edge' | 'unavailable';
export type TurnDirection = 'straight' | 'left' | 'right' | 'uturn';
export type TrafficSignalDecisionKind = 'NONE' | 'PROCEED' | 'STOP_RED' | 'STOP_AMBER' | 'PROCEED_AMBER' | 'STOP_BLOCKED_JUNCTION';
export type OvertakingPhase = 'none' | 'preparing' | 'changing_out' | 'passing' | 'returning';
export type ADASDrivingMode = 'NAVIGATION' | 'FREE_DRIVING' | 'MAP_DEGRADED';
export type ADASControlAuthority = 'SYSTEM' | 'DRIVER_INTERVENING' | 'RECOVERING';
export type DrivingStrategy = 'NORMAL_FOLLOW' | 'IN_LANE_OFFSET' | 'EDGE_PASS' | 'PARTIAL_ENCROACH'
  | 'FULL_LANE_CHANGE' | 'OVERTAKE' | 'LOW_SPEED_CREEP' | 'YIELD_AND_WAIT'
  | 'BOTTLENECK_COORDINATION' | 'REVERSE_ESCAPE' | 'DRIVER_GUIDED' | 'SAFE_STOP';

/** Borrowed, preallocated decision. Safety validation precedes ranking. Never an actuator command. */
export interface DrivingStrategyDecision {
  selectedStrategy: DrivingStrategy;
  maneuverId: number;
  maneuverPhase: 'SEARCHING' | 'SIGNALING' | 'EXECUTING' | 'WAITING' | 'REPLAN_REQUIRED' | 'DRIVER_GUIDED';
  targetLane: number;
  targetLateralOffset: number;
  targetSpeedMinMps: number;
  targetSpeedMaxMps: number;
  speedConstraint: number;
  stopDistanceM: number;
  waitingReason: string;
  blockedReason: string;
  expectedClearance: number;
  replanCondition: string;
  lateralAuthority: ADASControlAuthority;
  longitudinalAuthority: ADASControlAuthority;
  strategyConfidence: number;
  timestamp: number;
  candidateCount: number;
  feasibleCount: number;
  reverseRequestedM: number;
  conflictActorId: string;
}
export type ADASDriverIntentKind =
  | 'NONE'
  | 'LANE_CHANGE_LEFT'
  | 'LANE_CHANGE_RIGHT'
  | 'TURN_LEFT'
  | 'TURN_RIGHT'
  | 'EXIT_RAMP'
  | 'RESUME_DRIVE';
export type ADASStopOrigin =
  | 'NONE'
  | 'TRAFFIC_SIGNAL'
  | 'OBSTACLE'
  | 'ROAD_BLOCKED'
  | 'ARRIVAL'
  | 'DEGRADED_SAFE_STOP'
  | 'DRIVER_STOP';

export type TrafficActorKind =
  | 'vehicle'
  | 'pedestrian'
  | 'cyclist'
  | 'static-obstacle'
  | 'road-block';

/**
 * Unified read-only traffic participant snapshot.
 * Designed so current static/dynamic obstacles and future AI traffic vehicles share one contract.
 */
export interface TrafficActorSnapshot {
  id: string;
  kind: TrafficActorKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Signed speed along actor heading (m/s). */
  speed: number;
  /** World-space velocity components (m/s). */
  vx: number;
  vz: number;
  length: number;
  width: number;
  height: number;
  minHeight?: number;
  maxHeight?: number;
  laneId?: string;
  roadId?: string;
  /** 0..1 confidence; values < 0.5 indicate occlusion/unreliable perception. */
  confidence: number;
  /** Simulation timestamp (s) when sampled, for staleness checks. */
  timestamp: number;
  isStatic?: boolean;
  isDynamic?: boolean;
  isInfrastructure?: boolean;
  corridorConflict?: boolean;
  accel?: number;
  motionDirection?: 'same' | 'oncoming' | 'crossing' | 'static';
  lateralVelocity?: number;
  /** World positions at ABSOLUTE simulation timestamps (seconds), strictly increasing. */
  predictedTrajectory?: Array<{ x: number; y: number; z: number; timestamp: number }>;
}

/** Decoupled high-level navigation intent consumed by ADAS V3. */
export interface HighLevelNavigationIntent {
  targetRoadId: string;
  nextRoadName: string;
  nextManeuver: ADASManeuverType;
  distanceToManeuverM: number;
  isHighwayExit: boolean;
  exitDirection: 'left' | 'right' | null;
  targetApproachLane: number;
  remainingRouteDistanceM: number;
  suppressReroute: boolean;
  valid: boolean;
}

/** Optional external provider interface for future AI traffic systems. */
export interface TrafficActorProvider {
  /**
   * Populate nearby actors into the caller-provided pre-allocated buffer.
   * Returns the number of populated entries (<= out.length).
   */
  queryNearbyActors(
    x: number,
    y: number,
    z: number,
    radiusM: number,
    out: TrafficActorSnapshot[],
  ): number;
}

export type ADASSteeringGeometry = Pick<
  SteeringConfig,
  'maxRoadWheelAngle' | 'steeringWheelLock' | 'steeringRatio' | 'highSpeedReferenceSpeed' | 'highSpeedMinimumAuthority'
>;

export interface ADASCollisionContactInfo {
  colliderId: string;
  colliderType?: 'guardrail' | 'wall' | 'building' | 'obstacle';
  maxHeight?: number;
  inwardSpeed: number;
  penetration: number;
}

export interface ADASCollisionSample {
  collided: boolean;
  deltaSpeedMps?: number;
  contacts: readonly ADASCollisionContactInfo[];
}

export type LocalTrajectoryMode =
  | 'center'
  | 'in_lane_offset'
  | 'partial_encroach'
  | 'lane_change'
  | 'driver_offset_hold';

export type LocalAvoidancePhase = 'NONE' | 'INITIATE' | 'HOLD' | 'CLEAR' | 'RETURN';

export interface LocalTrajectoryState {
  active: boolean;
  mode: LocalTrajectoryMode;
  /** Four-stage spatial obstacle avoidance lifecycle: INITIATE -> HOLD -> CLEAR -> RETURN. */
  avoidancePhase?: LocalAvoidancePhase;
  startOffsetM: number;
  targetOffsetM: number;
  /** Initial longitudinal lateral slope d(offset)/ds at trajectory start for C1/C2 continuous replanning. */
  startSlope?: number;
  /** Initial d²(offset)/ds², inherited when re-planning a moving trajectory. */
  startSecondDerivative?: number;
  /** False means the current continuation needs a safety stop, never a verified bypass. */
  collisionFree?: boolean;
  blocked?: boolean;
  firstCollisionDistanceM?: number;
  blockingActorId?: string;
  /** Only the braking prefix is checked; this never grants a non-stopping bypass. */
  stoppingOnly?: boolean;
  validatedDistanceM?: number;
  currentOffsetM: number;
  currentHeadingShiftRad: number;
  currentCurvature: number;
  elapsedDistM: number;
  transitionLengthM: number;
  /** Optional checked return after the complete body clears a recovery blocker. */
  returnStartDistM?: number;
  returnLengthM?: number;
  returnTargetOffsetM?: number;
  planningSpeedMps?: number;
  /** Longitudinal target used for timed occupancy; distinct from geometric speed validation. */
  executionSpeedMps?: number;
  /** Remaining curve checked against v(s)/a(s), rather than a constant peak speed. */
  timedSpeedValidated?: boolean;
  /** Timestamp and initial kinematics of the checked longitudinal arrival profile. */
  predictionTimestamp?: number;
  predictionInitialSpeedMps?: number;
  predictionInitialAccelMps2?: number;
  predictionAccelLimitMps2?: number;
  remainingTailClearM: number;
  corridorLeftHardM: number;
  corridorRightHardM: number;
  corridorLeftSoftM: number;
  corridorRightSoftM: number;
  boundaryEncroachment: 'none' | 'left_solid' | 'right_solid' | 'dashed_neighbor';
  encroachmentElapsedS?: number;
  bypassActorId?: string;
  speedCapMps: number;
  reason: string;
}

export type ADASPowertrainKind = 'ice' | 'ev' | 'hybrid' | 'ehs';
export type ADASSpeedProfile =
  | 'resume_after_avoidance'
  | 'start_from_stop'
  | 'normal_cruise'
  | 'overtaking'
  | 'highway_merge'
  | 'emergency_aeb';

export interface ADASVehicleDynamicsProfile {
  massKg: number;
  powertrainKind: ADASPowertrainKind;
  ratedPowerW: number;
  peakAccelMps2: number;
  throttleResponseRate: number;
  throttleExponent: number;
  hasSteppedGearbox: boolean;
  creepEnabled: boolean;
  maxRegenDecelMps2: number;
  understeerGradient: number;
  frontOverhangM: number;
  rearOverhangM: number;
  minTurningRadiusM: number;
}

export interface ADASVehicleState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  lateralVelocity: number;
  lateralAcceleration?: number;
  yawRate: number;
  acceleration: number;
  steeringAngle: number;
  steeringWheelAngle: number;
  throttle: number;
  brake: number;
  wheelBase: number;
  vehicleWidth: number;
  vehicleLength: number;
  vehicleHeight?: number;
  steeringConfig: ADASSteeringGeometry;
  vehicleOperational: boolean;
  driveAvailable: boolean;
  /** Source-owned lifecycle telemetry; a normal automatic combustion stop is not a fault. */
  automaticEngineStop?: boolean;
  engineStarting?: boolean;
  forwardGear: boolean;
  parkingBrakeActive: boolean;
  autoHoldHolding: boolean;
  suspended: boolean;
  /** Optional physical transmission, powertrain & collision telemetry (populated in runtime orchestration). */
  transmissionType?: string;
  driveSelector?: 'P' | 'R' | 'N' | 'D' | null;
  reverseGear?: boolean;
  neutralGear?: boolean;
  supportsPark?: boolean;
  hasElectronicParkingBrake?: boolean;
  parkingBrakeEngaged?: boolean;
  collision?: ADASCollisionSample | null;
  dynamicsProfile?: ADASVehicleDynamicsProfile;
  currentGear?: number | string | null;
  currentGearRatio?: number;
  shiftInProgress?: boolean;
  kickdownActive?: boolean;
  hybridPath?: 'EV' | 'SERIES' | 'PARALLEL' | 'HEV' | null;
  hybridEngineRunning?: boolean;
  hybridState?: string;
  hybridEngineRequested?: boolean;
  hybridEngineStarting?: boolean;
  driveMode?: string;
  roadGripMultiplier?: number;
  supportsHighBeam?: boolean;
}

export interface ADASDriverInputSnapshot {
  steering: number;
  throttle: number;
  brake: number;
  handbrake: number;
  leftIndicatorEdge: boolean;
  rightIndicatorEdge: boolean;
  hazardEdge: boolean;
  leftSignalActive: boolean;
  rightSignalActive: boolean;
  hazardActive: boolean;
  adasToggleEdge: boolean;
}

export interface ADASWorldContext {
  /** Borrow the game-owned navigation index; ADAS does not build a second road grid. */
  navigationPlanner?: import('../../world/navigation/RoutePlanner').RoutePlanner;
  navigationState: NavigationState | null;
  roadNetwork: RoadNetworkData | undefined;
  nearbyNetwork: RoadNetworkData | undefined;
  trafficSignals: TrafficSignalProvider | undefined;
  laneGraph?: import('../../world/navigation/lanegraph/LaneGraph').LaneGraph;
  /** Fallback signal snapshot getter for legacy grounds without TrafficSignalProvider. */
  getLegacyJunctionSignalColor?: (junctionId: string, controlKind: 'north-south' | 'east-west') => 'red' | 'amber' | 'green' | undefined;
  queryNearbyColliders?: (pose: { x: number; z: number }, radius: number) => readonly StaticCollider[];
  /** Optional direct actor list for tests or simple traffic injection (zero-copy read). */
  trafficActors?: readonly TrafficActorSnapshot[];
  /** Optional spatial provider for future AI traffic systems. */
  trafficActorProvider?: TrafficActorProvider;
  simulationTime: number;
  /** Timestamp of latest world/perception update; undefined means synchronized with simulationTime. */
  dataTimestamp?: number;
  /** Active intent requested by ADAS to prevent premature navigation reroute. */
  suppressNavigationReroute?: boolean;
  /** Surface friction/grip multiplier (1.0 = dry asphalt, < 0.9 = wet/slippery). */
  roadGripMultiplier?: number;
  /** Road surface wetness 0..1 (0 = dry, 1 = soaked). */
  wetness?: number;
  /** Visibility factor 0..1 (1 = clear, < 0.7 = fog/heavy rain). */
  visibilityFactor?: number;
  /** Time of day lighting context ('DAY' | 'DUSK' | 'NIGHT'). */
  environmentTime?: 'DAY' | 'DUSK' | 'NIGHT';
  /** Normalized ambient daylight 0..1 (< 0.35 triggers automatic low-beam). */
  ambientDaylight?: number;
  /** True when ego vehicle is inside a tunnel / enclosed underpass bore. */
  inTunnel?: boolean;
}

/** Pre-allocated sample along the smoothed local planned trajectory. */
export interface ADASPathSample {
  s: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  curvature: number;
  speedLimitMps: number;
  speedLimitEstimated: boolean;
  roadId: string;
  laneId: string;
  laneIndex: number;
  approachLaneIndex: number;
  approachLaneCount: number;
  laneWidth: number;
  leftBoundary: LaneBoundaryKind;
  rightBoundary: LaneBoundaryKind;
  isJunction: boolean;
  junctionId: string;
  sectionIndex: number;
}

export interface UpcomingJunctionInfo {
  valid: boolean;
  junctionId: string;
  roadId: string;
  laneId: string;
  approachLaneIndex: number;
  approachLaneCount: number;
  turnDirection: TurnDirection;
  /** Distance from ego center along path to stop line (m). */
  distanceToStopLineM: number;
  /** Distance from ego center along path to junction entry (m). */
  distanceToJunctionEntryM: number;
  /** Distance from ego center along path to junction exit (m). */
  distanceToJunctionExitM: number;
  /** World coordinates of junction center for blockage checks. */
  centerX: number;
  centerY: number;
  centerZ: number;
  halfExtentX: number;
  halfExtentZ: number;
  /** Exit heading and start point for exit-lane blockage checks. */
  exitX: number;
  exitZ: number;
  exitYaw: number;
  controlKind?: 'north-south' | 'east-west';
  isRampTransition?: boolean;
  rampTransitionKind?: 'deceleration' | 'acceleration' | 'exit' | 'merge' | 'none';
}

export interface LaneChangePlanState {
  /** Dynamics envelope selected by the route maneuver; consumed by LTP. */
  maxLatAccelMps2?: number;
  maxLatJerkMps3?: number;
  active: boolean;
  reason: 'none' | 'navigation' | 'obstacle' | 'lane-preference';
  direction: 'left' | 'right' | null;
  fromLaneIndex: number;
  toLaneIndex: number;
  phase: 'idle' | 'signaling' | 'executing' | 'settling';
  elapsedSeconds: number;
  durationSeconds: number;
  signalLeadSeconds: number;
  lateralDeltaM: number;
}

export interface OvertakingPlanState {
  active: boolean;
  phase: OvertakingPhase;
  targetActorId: string;
  originalLaneIndex: number;
  passingLaneIndex: number;
  elapsedSeconds: number;
  passedElapsedSeconds: number;
  leadSpeedSnapshotMps: number;
  overtakeTargetSpeedMps: number;
}

export interface ADASPlanSnapshot {
  valid: boolean;
  degraded: boolean;
  unavailableReason: string;
  derivedLaneGeometry: boolean;
  confidence: number;
  sampleCount: number;
  samples: ADASPathSample[];
  /** Index of sample closest to ego. */
  egoSampleIndex: number;
  egoS: number;
  lateralOffsetM: number;
  headingErrorRad: number;
  currentRoadId: string;
  currentRoadName: string;
  currentRoadType?: 'highway' | 'urban' | 'ramp' | 'circuit';
  currentRoadFunction?: string;
  currentIsHighwayTransition?: boolean;
  currentLaneId: string;
  currentLaneIndex: number;
  currentApproachLaneIndex: number;
  currentApproachLaneCount: number;
  currentLaneWidth: number;
  leftBoundary: LaneBoundaryKind;
  rightBoundary: LaneBoundaryKind;
  currentSpeedLimitMps: number;
  speedLimitEstimated: boolean;
  remainingRouteDistanceM: number;
  maneuver: ADASManeuverType;
  desiredTurnSignal: TurnSignalRequest;
  inJunction: boolean;
  nearJunctionSolidZone: boolean;
  upcomingJunction: UpcomingJunctionInfo;
  laneChange: LaneChangePlanState;
  overtaking: OvertakingPlanState;
  localTrajectory?: LocalTrajectoryState;
  /** Checked future continuation after signaling; never directly applied before execution. */
  pendingLaneChangeTrajectory?: LocalTrajectoryState;
  routeVersion: number;
  /** V3.5 free-driving, map degradation & driver-intent navigation coordination fields */
  drivingMode?: ADASDrivingMode;
  degradationLevel?: number;
  awaitingJunctionIntent?: boolean;
  driverPreferredTurn?: TurnSignalRequest;
  activeIntent?: ADASDriverIntentKind;
  requestNavReroute?: boolean;
  /** Explicit, safety-checked turnout selected by blocked recovery; never an automatic gear command. */
  recoveryBypassDirection?: TurnSignalRequest;
  recoveryBorrowOpposing?: boolean;
  driverSteeringOverride?: boolean;
  driverAccelerationOverride?: boolean;
  strategy?: DrivingStrategyDecision;
}

export interface AdjacentLaneClearance {
  exists: boolean;
  boundaryCrossable: boolean;
  safe: boolean;
  frontGapM: number;
  frontSpeedMps: number;
  rearGapM: number;
  minTTCSeconds: number;
  routeCompatible: boolean;
  blockReason: string;
}

export interface ADASObstacleAssessment {
  valid: boolean;
  dataReliable: boolean;
  actorCount: number;
  hasLeadActor: boolean;
  leadActorId: string;
  leadActorKind: TrafficActorSnapshot['kind'] | 'none';
  leadIsStatic: boolean;
  leadX: number;
  leadY: number;
  leadZ: number;
  leadYaw: number;
  leadWidth: number;
  leadLength: number;
  leadHeight: number;
  leadInCorridor: boolean;
  leadIsInfrastructure?: boolean;
  leadMotionDirection: 'same' | 'oncoming' | 'crossing' | 'static' | 'none';
  /** Net bumper-to-bumper longitudinal gap (m). */
  leadGapM: number;
  /** Lead longitudinal speed along path (m/s). */
  leadSpeedMps: number;
  /** Closing speed: egoSpeed - leadSpeed (m/s). Positive when closing. */
  closingSpeedMps: number;
  /** Time to collision (s); Infinity when not closing. */
  ttcSeconds: number;
  cutInDetected: boolean;
  junctionBlocked: boolean;
  roadBlocked: boolean;
  allowSolidBypass: boolean;
  /** Recommended safe speed due to lead/obstacle (m/s). */
  targetSpeedMps: number;
  /** Recommended speed while confirmed evasion/overtaking lane change is active (m/s). */
  avoidanceTargetSpeedMps: number;
  /** True when lateral lane change can safely clear obstacle without full stop braking. */
  canEvadeWithoutStopping: boolean;
  overtakeRecommended: boolean;
  overtakeDirection: 'left' | 'right' | null;
  overtakeActorId: string;
  overtakenActorFound: boolean;
  overtakenActorBehindGapM: number;
  overtakenActorX: number;
  overtakenActorY: number;
  overtakenActorZ: number;
  overtakenActorYaw: number;
  overtakenActorWidth: number;
  overtakenActorLength: number;
  overtakenActorHeight: number;
  overtakenActorKind: TrafficActorSnapshot['kind'] | 'none';
  /** If stopping behind static/stopped obstacle, distance to stop (m), else Infinity. */
  stopDistanceM: number;
  emergencyBraking: boolean;
  emergencyBrakeDemand: number;
  avoidanceRequest: 'none' | 'left' | 'right';
  leftLane: AdjacentLaneClearance;
  rightLane: AdjacentLaneClearance;
  reason: string;
}

export interface ADASTrafficRuleDecision {
  signalDecision: TrafficSignalDecisionKind;
  signalColor: 'red' | 'amber' | 'green' | 'none';
  mustStop: boolean;
  /** Distance from ego center to stop target (m); Infinity if no stop required. */
  stopDistanceM: number;
  /** Smoothed road speed limit (m/s). */
  speedLimitMps: number;
  speedLimitEstimated: boolean;
  /** Speed cap from upcoming lower ramp/zone speed limits (m/s). */
  rampSpeedCapMps?: number;
  /** Speed cap from upcoming curves and junction turns (m/s). */
  curveAndTurnSpeedCapMps: number;
  /** Speed cap from destination arrival (m/s). */
  arrivalSpeedCapMps: number;
  /** Combined legal & geometry target speed (m/s). */
  targetSpeedMps: number;
  reason: string;
}

export interface ADASDriverOverrideState {
  steeringOverride: boolean;
  accelerationOverride: boolean;
  brakeOverride: boolean;
  manualTurnSignalActive: boolean;
  /** Smooth 0..1 blend factor for ADAS lateral steering authority. */
  steeringBlend: number;
  /** Temporary elevated speed target during/after driver throttle override (m/s). */
  overrideTargetSpeedMps: number;
  /** True on the single step when driver steering override completes and ADAS should adopt current lane. */
  steeringJustReleased: boolean;
  /** V3.5 independent lateral/longitudinal collaboration & driver-stop hold */
  lateralAuthority?: ADASControlAuthority;
  longitudinalAuthority?: ADASControlAuthority;
  controlAuthority?: ADASControlAuthority;
  driverStandstillHold?: boolean;
  brakeReacquireRemainingS?: number;
  manualSignalIntent?: TurnSignalRequest;
  pendingTurnIntent?: ADASDriverIntentKind;
}

export interface ADASSteeringCommand {
  steering: number;
  lookAheadM: number;
  targetCurvature: number;
  active: boolean;
}

export interface ADASSpeedCommand {
  throttle: number;
  brake: number;
  targetSpeedMps: number;
  desiredAccelMps2: number;
  holdingStandstill: boolean;
}

export interface ADASPerformanceMetrics {
  lastStepMs: number;
  avgStepMs: number;
  lastPlannerMs: number;
  lastPerceptionMs: number;
  plannerUpdates: number;
  perceptionUpdates: number;
}

export type ADASBrakeSource =
  | 'NONE'
  | 'REAL_OBSTACLE'
  | 'INFRASTRUCTURE_COLLIDER'
  | 'TRAFFIC_SIGNAL'
  | 'JUNCTION_BLOCKED'
  | 'ROAD_SPEED_LIMIT'
  | 'CURVE_SPEED_CAP'
  | 'RAMP_DECELERATION'
  | 'ARRIVAL_STOP'
  | 'PLAN_INVALID'
  | 'UNATTRIBUTED_BRAKE';

export interface ADASBrakeAttribution {
  active: boolean;
  source: ADASBrakeSource;
  reason: string;
  targetId: string;
  targetKind: TrafficActorSnapshot['kind'] | 'none';
  targetX: number;
  targetY: number;
  targetZ: number;
  distanceM: number;
  ttcSeconds: number;
  corridorOverlap: boolean;
  targetSpeedMps: number;
  desiredAccelMps2: number;
  brakeCommand: number;
}

export interface ADASStatusSnapshot {
  enabled: boolean;
  state: ADASState;
  previousState: ADASState;
  maneuver: ADASManeuverType;
  targetSpeedKmh: number;
  speedLimitKmh: number;
  speedLimitEstimated: boolean;
  currentRoadName: string;
  currentLaneIndex: number;
  approachLaneIndex: number;
  approachLaneCount: number;
  desiredTurnSignal: TurnSignalRequest;
  signalDecision: TrafficSignalDecisionKind;
  signalColor: 'red' | 'amber' | 'green' | 'none';
  leadGapM: number | null;
  ttcSeconds: number | null;
  leadActorId?: string;
  leadActorKind?: TrafficActorSnapshot['kind'] | 'none';
  leadDistanceM?: number | null;
  leadClosingSpeedKmh?: number | null;
  leadInCorridor?: boolean;
  driverSteeringOverride: boolean;
  driverAccelerationOverride: boolean;
  driverBrakeOverride: boolean;
  degraded: boolean;
  overtakingPhase?: OvertakingPhase;
  brakeAttribution?: ADASBrakeAttribution;
  collisionLocked?: boolean;
  collisionTargetLabel?: string;
  hazardRequested?: boolean;
  blockedRecoveryPhase?: ADASState | 'NONE';
  awaitingDriverGearShift?: 'R' | 'D' | null;
  requestedMainLightMode?: 'low' | 'high' | null;
  reverseDistanceRemainingM?: number;
  drivingMode?: ADASDrivingMode;
  controlAuthority?: ADASControlAuthority;
  driverIntent?: ADASDriverIntentKind;
  stopOrigin?: ADASStopOrigin;
  requestNavReroute?: boolean;
  reason: string;
  performance: ADASPerformanceMetrics;
  strategy?: DrivingStrategyDecision;
  executionDiagnostics?: ADASExecutionDiagnostics;
}

/** Three layers kept separate so a zero request cannot hide a physical brake hold. */
export interface ADASExecutionDiagnostics {
  timestamp: number;
  physicalTimestamp: number;
  maneuverId: number;
  decisionSource: string;
  decisionReason: string;
  previousSource: string;
  sourceChangedAt: number;
  driverThrottle: number;
  driverBrake: number;
  adasThrottle: number;
  adasBrake: number;
  finalThrottle: number;
  finalBrake: number;
  finalHandbrake: number;
  exceptionBrake: number;
  hydraulicPressure: number;
  residualPressure: number;
  autoHoldPressure: number;
  epbFraction: number;
  powertrainStopPressure: number;
  regenerativeTorqueNm: number;
  wheelDriveTorqueNm: number;
  wheelBrakeTorqueNm: number;
  physicalSource: string;
}

export function createADASExecutionDiagnostics(): ADASExecutionDiagnostics {
  return { timestamp: 0, physicalTimestamp: 0, maneuverId: 0, decisionSource: 'NONE', decisionReason: '',
    previousSource: 'NONE', sourceChangedAt: 0, driverThrottle: 0, driverBrake: 0, adasThrottle: 0, adasBrake: 0,
    finalThrottle: 0, finalBrake: 0, finalHandbrake: 0, exceptionBrake: 0, hydraulicPressure: 0,
    residualPressure: 0, autoHoldPressure: 0, epbFraction: 0, powertrainStopPressure: 0,
    regenerativeTorqueNm: 0, wheelDriveTorqueNm: 0, wheelBrakeTorqueNm: 0, physicalSource: 'NONE' };
}

export interface ADASConfig {
  /** Planner update cadence (Hz). Requirement: 5-10 Hz. */
  plannerHz: number;
  /** Perception & traffic rules cadence (Hz). Requirement: 10-20 Hz. */
  perceptionHz: number;
  /** Maximum data age before treating world/perception data as stale (s). */
  maxDataAgeSeconds: number;
  /** Maximum permitted overspeed above road limit during driver throttle override (m/s). */
  driverOverrideMaxOverspeedMps: number;
  /** Decay rate back to road limit after releasing driver throttle override (m/s^2). */
  driverOverrideDecayMps2: number;
  /** Conservative fallback speed limits (km/h) when road.speedLimit is absent. */
  defaultSpeedLimitKmh: {
    highway: number;
    urban: number;
    ramp: number;
    circuit: number;
    unknown: number;
  };
  /** Comfortable lateral acceleration cap for corners (m/s^2). */
  maxComfortLateralAccelMps2: number;
  /** Maximum speed inside tight urban junction turns (m/s). */
  junctionTurnSpeedMps: number;
  /** Maximum speed for U-turns (m/s). */
  uturnSpeedMps: number;
  /** Desired following time headway (s). */
  followTimeHeadwayS: number;
  /** Minimum standstill bumper-to-bumper gap behind lead vehicle/obstacle (m). */
  minStandstillGapM: number;
  /** Stop buffer behind traffic light stop line from front bumper (m). */
  stopLineBufferM: number;
  /** Comfortable braking deceleration (m/s^2). */
  comfortDecelMps2: number;
  /** Maximum normal service braking deceleration (m/s^2). */
  maxNormalDecelMps2: number;
  /** Comfortable acceleration (m/s^2). */
  comfortAccelMps2: number;
  /** TTC threshold triggering immediate emergency braking (s). */
  aebTtcThresholdS: number;
  /** Minimum net gap triggering immediate AEB when closing (m). */
  aebCriticalGapM: number;
  /** Perception spatial query radius (m). */
  perceptionRadiusM: number;
  /** Pre-junction solid zone where automated lane changes are forbidden (m). */
  preJunctionSolidZoneM: number;
  /** Distance ahead to begin strategic lane change for upcoming turns (m). */
  strategicLaneChangeLeadM: number;
  /** Distance ahead to turn on pre-junction turn signal (m). */
  turnSignalLeadM: number;
  /** Turn signal pre-blink time before initiating lane change lateral motion (s). */
  laneChangeSignalLeadS: number;
  /** Target lane-change lateral acceleration cap (m/s^2). */
  laneChangeMaxLatAccelMps2: number;
  /** Driver steering override entry threshold (normalized steering). */
  driverSteerOverrideThreshold: number;
  /** Driver steering release threshold (normalized steering). */
  driverSteerReleaseThreshold: number;
  /** Time below release threshold before re-acquiring lateral control (s). */
  driverSteerReacquireSeconds: number;
  /** Driver throttle override threshold. */
  driverThrottleOverrideThreshold: number;
  /** Driver brake override threshold. */
  driverBrakeOverrideThreshold: number;
  /** Lookahead distance for highway exit planning (m). */
  rampExitLookAheadDistanceM: number;
  /** Distance allocated per required lane change to exit (m). */
  perLaneChangeLeadDistanceM: number;
  /** Distance to maintain previous curvature/heading on unmarked road (m). */
  unmarkedRoadHoldDistanceM: number;
  /** Lateral clearance margin for obstacle bypass (m). */
  obstacleBypassLateralMarginM: number;
  /** Speed cap during obstacle bypass across dashed/solid lane boundary (m/s). */
  obstacleBypassSpeedCapMps: number;
  /** Comfort jerk limit (m/s^3). */
  jerkComfortLimitMps3: number;
  /** Normal maximum jerk limit (m/s^3). */
  jerkNormalLimitMps3: number;
  /** Dynamic observation lookahead for high-speed highway cruising (m). */
  highwayObservationLookaheadM: number;
  /** Gentle acceleration limit when resuming cruise right after clearing an obstacle (m/s^2). */
  resumeAccelAfterAvoidanceMps2: number;
  /** Progressive launch acceleration limit when starting from standstill (m/s^2). */
  startFromStopMaxAccelMps2: number;
  /** Enable active overtaking & passing lane return strategy. */
  overtakingEnabled: boolean;
  /** Maximum ratio above road speed limit permitted during active highway overtaking (e.g. 1.20 = 120%). */
  aggressiveOvertakeMaxLimitRatio: number;
  /** Minimum speed deficit vs desired cruise speed (m/s) before initiating active overtake. */
  overtakingMinSpeedDiffMps: number;
  /** Minimum road speed limit (m/s) required to allow above-limit aggressive overtaking boost (urban < 50 km/h stays within limit). */
  overtakingMinRoadLimitMps: number;
  /** Minimum bumper-to-bumper lead ahead of overtaken vehicle (m) before signaling return to original lane. */
  overtakingPassClearanceM: number;
  /** Minimum dwell time after passing clearance threshold before returning to original lane (s). */
  overtakingReturnDelayS: number;
  /** V3.5 driver collaboration & map-degradation hold tuning */
  driverBrakeReacquireSeconds?: number;
  driverStandstillBrakeHoldSpeedMps?: number;
  degradedHoldMaxDistanceM?: number;
  degradedMinSpeedMps?: number;
}

export const DEFAULT_ADAS_CONFIG: Readonly<ADASConfig> = Object.freeze({
  plannerHz: 10,
  perceptionHz: 20,
  maxDataAgeSeconds: 1.0,
  driverOverrideMaxOverspeedMps: 25 / 3.6,
  driverOverrideDecayMps2: 1.4,
  defaultSpeedLimitKmh: {
    highway: 80,
    urban: 40,
    ramp: 35,
    circuit: 60,
    unknown: 35,
  },
  maxComfortLateralAccelMps2: 2.5,
  junctionTurnSpeedMps: 6.5,
  uturnSpeedMps: 4.5,
  followTimeHeadwayS: 1.6,
  minStandstillGapM: 5.2,
  stopLineBufferM: 1.0,
  comfortDecelMps2: 2.4,
  maxNormalDecelMps2: 4.2,
  comfortAccelMps2: 1.8,
  aebTtcThresholdS: 1.35,
  aebCriticalGapM: 2.8,
  perceptionRadiusM: 70,
  preJunctionSolidZoneM: 18,
  strategicLaneChangeLeadM: 110,
  turnSignalLeadM: 45,
  laneChangeSignalLeadS: 1.8,
  laneChangeMaxLatAccelMps2: 1.25,
  driverSteerOverrideThreshold: 0.14,
  driverSteerReleaseThreshold: 0.055,
  driverSteerReacquireSeconds: 0.45,
  driverThrottleOverrideThreshold: 0.05,
  driverBrakeOverrideThreshold: 0.04,
  rampExitLookAheadDistanceM: 600,
  perLaneChangeLeadDistanceM: 160,
  unmarkedRoadHoldDistanceM: 100,
  obstacleBypassLateralMarginM: 0.65,
  obstacleBypassSpeedCapMps: 30 / 3.6,
  jerkComfortLimitMps3: 2.5,
  jerkNormalLimitMps3: 5.0,
  highwayObservationLookaheadM: 185,
  resumeAccelAfterAvoidanceMps2: 1.0,
  startFromStopMaxAccelMps2: 1.2,
  overtakingEnabled: true,
  aggressiveOvertakeMaxLimitRatio: 1.20,
  overtakingMinSpeedDiffMps: 2.5,
  overtakingMinRoadLimitMps: 50 / 3.6,
  overtakingPassClearanceM: 18.0,
  overtakingReturnDelayS: 0.8,
  driverBrakeReacquireSeconds: 0.35,
  driverStandstillBrakeHoldSpeedMps: 0.28,
  degradedHoldMaxDistanceM: 55,
  degradedMinSpeedMps: 5.0,
});

export function createEmptyPathSample(): ADASPathSample {
  return {
    s: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    curvature: 0,
    speedLimitMps: 40 / 3.6,
    speedLimitEstimated: true,
    roadId: '',
    laneId: '',
    laneIndex: 0,
    approachLaneIndex: 0,
    approachLaneCount: 1,
    laneWidth: 3.5,
    leftBoundary: 'unavailable',
    rightBoundary: 'unavailable',
    isJunction: false,
    junctionId: '',
    sectionIndex: 0,
  };
}

export function createEmptyTrafficActor(): TrafficActorSnapshot {
  return {
    id: '',
    kind: 'static-obstacle',
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    vx: 0,
    vz: 0,
    length: 0,
    width: 0,
    height: 0,
    confidence: 1,
    timestamp: 0,
  };
}

export function createEmptyUpcomingJunction(): UpcomingJunctionInfo {
  return {
    valid: false,
    junctionId: '',
    roadId: '',
    laneId: '',
    approachLaneIndex: 0,
    approachLaneCount: 1,
    turnDirection: 'straight',
    distanceToStopLineM: Infinity,
    distanceToJunctionEntryM: Infinity,
    distanceToJunctionExitM: Infinity,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    halfExtentX: 0,
    halfExtentZ: 0,
    exitX: 0,
    exitZ: 0,
    exitYaw: 0,
    isRampTransition: false,
    rampTransitionKind: 'none',
  };
}

export function createEmptyBrakeAttribution(): ADASBrakeAttribution {
  return {
    active: false,
    source: 'NONE',
    reason: '',
    targetId: '',
    targetKind: 'none',
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    distanceM: Infinity,
    ttcSeconds: Infinity,
    corridorOverlap: false,
    targetSpeedMps: 0,
    desiredAccelMps2: 0,
    brakeCommand: 0,
  };
}

export function createEmptyLocalTrajectoryState(): LocalTrajectoryState {
  return {
    active: false,
    mode: 'center',
    avoidancePhase: 'NONE',
    startOffsetM: 0,
    targetOffsetM: 0,
    startSlope: 0,
    startSecondDerivative: 0,
    collisionFree: true,
    blocked: false,
    firstCollisionDistanceM: Infinity,
    currentOffsetM: 0,
    currentHeadingShiftRad: 0,
    currentCurvature: 0,
    elapsedDistM: 0,
    transitionLengthM: 18,
    returnStartDistM: undefined,
    returnLengthM: undefined,
    returnTargetOffsetM: undefined,
    remainingTailClearM: 0,
    corridorLeftHardM: -1.75,
    corridorRightHardM: 1.75,
    corridorLeftSoftM: -1.65,
    corridorRightSoftM: 1.65,
    boundaryEncroachment: 'none',
    encroachmentElapsedS: 0,
    bypassActorId: '',
    speedCapMps: Infinity,
    reason: '',
  };
}

/**
 * Evaluate the continuous C2 quintic Hermite local lateral offset (m, positive = right of lane centerline)
 * at longitudinal lookahead `ds` (m ahead of ego; ds=0 is ego's current progress). Zero allocations.
 */
export function evaluateLocalTrajectoryOffsetAtDs(
  lt: Readonly<LocalTrajectoryState> | undefined,
  ds: number,
): number {
  if (!lt || !lt.active) return 0;
  if (lt.returnStartDistM !== undefined && lt.elapsedDistM + ds >= lt.returnStartDistM) {
    const u = clampADAS((lt.elapsedDistM + ds - lt.returnStartDistM) / Math.max(2, lt.returnLengthM ?? 16), 0, 1);
    return lt.targetOffsetM + ((lt.returnTargetOffsetM ?? 0) - lt.targetOffsetM) * u ** 3 * (10 - 15 * u + 6 * u * u);
  }
  const span = Math.max(2.0, lt.transitionLengthM);
  const tau = clampADAS((lt.elapsedDistM + ds) / span, 0, 1);
  const t2 = tau * tau;
  const t3 = t2 * tau;
  const t4 = t3 * tau;
  const t5 = t4 * tau;
  const delta = lt.targetOffsetM - lt.startOffsetM;
  const v0 = (lt.startSlope ?? 0) * span;
  const a0 = (lt.startSecondDerivative ?? 0) * span * span;
  const h01 = 10 * t3 - 15 * t4 + 6 * t5;
  const h10 = tau - 6 * t3 + 8 * t4 - 3 * t5;
  const h20 = 0.5 * (t2 - 3 * t3 + 3 * t4 - t5);
  return lt.startOffsetM + delta * h01 + v0 * h10 + a0 * h20;
}

export function evaluateLocalTrajectorySlopeAtDs(
  lt: Readonly<LocalTrajectoryState> | undefined,
  ds: number,
): number {
  if (!lt || !lt.active) return 0;
  if (lt.returnStartDistM !== undefined && lt.elapsedDistM + ds >= lt.returnStartDistM) {
    const L = Math.max(2, lt.returnLengthM ?? 16), u = clampADAS((lt.elapsedDistM + ds - lt.returnStartDistM) / L, 0, 1);
    return ((lt.returnTargetOffsetM ?? 0) - lt.targetOffsetM) * 30 * u * u * (1 - u) ** 2 / L;
  }
  const span = Math.max(2.0, lt.transitionLengthM);
  const v0 = (lt.startSlope ?? 0) * span;
  const delta = lt.targetOffsetM - lt.startOffsetM;
  const a0 = (lt.startSecondDerivative ?? 0) * span * span;
  const tau = clampADAS((lt.elapsedDistM + ds) / span, 0, 1);
  if (tau <= 0) return lt.startSlope ?? 0;
  if (tau >= 1) return 0;
  const t2 = tau * tau;
  const t3 = t2 * tau;
  const t4 = t3 * tau;
  const dh01 = 30 * t2 - 60 * t3 + 30 * t4;
  const dh10 = 1 - 18 * t2 + 32 * t3 - 15 * t4;
  const dh20 = tau - 4.5 * t2 + 6 * t3 - 2.5 * t4;
  return (delta * dh01 + v0 * dh10 + a0 * dh20) / span;
}

export function evaluateLocalTrajectoryCurvatureAtDs(
  lt: Readonly<LocalTrajectoryState> | undefined,
  ds: number,
): number {
  if (!lt || !lt.active) return 0;
  if (lt.returnStartDistM !== undefined && lt.elapsedDistM + ds >= lt.returnStartDistM) {
    const L = Math.max(2, lt.returnLengthM ?? 16), u = clampADAS((lt.elapsedDistM + ds - lt.returnStartDistM) / L, 0, 1);
    return ((lt.returnTargetOffsetM ?? 0) - lt.targetOffsetM) * (60 * u - 180 * u * u + 120 * u ** 3) / (L * L);
  }
  const span = Math.max(2.0, lt.transitionLengthM);
  const v0 = (lt.startSlope ?? 0) * span;
  const delta = lt.targetOffsetM - lt.startOffsetM;
  const a0 = (lt.startSecondDerivative ?? 0) * span * span;
  const tau = clampADAS((lt.elapsedDistM + ds) / span, 0, 1);
  if (tau >= 1) return 0;
  const t2 = tau * tau;
  const t3 = t2 * tau;
  const d2h01 = 60 * tau - 180 * t2 + 120 * t3;
  const d2h10 = -36 * tau + 96 * t2 - 60 * t3;
  const d2h20 = 1 - 9 * tau + 18 * t2 - 10 * t3;
  return (delta * d2h01 + v0 * d2h10 + a0 * d2h20) / (span * span);
}

/** Spatial third derivative of the SAME polynomial used by tracking and collision checks. */
export function evaluateLocalTrajectoryJerkAtDs(lt: Readonly<LocalTrajectoryState>, ds: number): number {
  if (!lt.active) return 0;
  if (lt.returnStartDistM !== undefined && lt.elapsedDistM + ds >= lt.returnStartDistM) {
    const L = Math.max(2, lt.returnLengthM ?? 16), u = clampADAS((lt.elapsedDistM + ds - lt.returnStartDistM) / L, 0, 1);
    if (u >= 1) return 0;
    return ((lt.returnTargetOffsetM ?? 0) - lt.targetOffsetM) * (60 - 360 * u + 360 * u * u) / (L ** 3);
  }
  const L = Math.max(2, lt.transitionLengthM);
  if (lt.elapsedDistM + ds >= L) return 0;
  const u = clampADAS((lt.elapsedDistM + ds) / L, 0, 1);
  const delta = lt.targetOffsetM - lt.startOffsetM;
  return (delta * (60 - 360 * u + 360 * u * u) +
    (lt.startSlope ?? 0) * L * (-36 + 192 * u - 180 * u * u) +
    (lt.startSecondDerivative ?? 0) * L * L * (-9 + 36 * u - 30 * u * u)) / (L * L * L);
}

export function createEmptyAdjacentClearance(): AdjacentLaneClearance {
  return {
    exists: false,
    boundaryCrossable: false,
    safe: false,
    frontGapM: Infinity,
    frontSpeedMps: Infinity,
    rearGapM: Infinity,
    minTTCSeconds: Infinity,
    routeCompatible: false,
    blockReason: '',
  };
}

export function wrapADASAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  return Math.atan2(Math.sin(rad), Math.cos(rad));
}

export function clampADAS(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}
