import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { FAMILY_CONVERTER_CONFIG } from './transmissionTestVehicleConfigs';
import { SYLPHY_2026_DIMENSIONS } from '../VehicleDimensions';
import { VehicleControlPresets } from '../control/VehicleControlPresets';
import { createLateralAssistConfig } from '../control/LateralAssistController';
import { createRoadAutoHoldConfig, createRoadParkingBrakeConfig } from './VehiclePlatformConfig';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import { calibrateTyres } from './TyreCalibration';
import type { VehiclePhysicsConfig } from './VehiclePhysicsConfig';

const rad = (n: number) => n * Math.PI / 180;

/**
 * 2026 China-market 15th-Gen Nissan Sylphy 1.6L CVT Flagship (第十五代轩逸 1.6L CVT 旗舰版).
 *
 * Published OEM baseline vs explicit engineering estimates:
 * - Published: 4656 × 1825 × 1448 mm, wheelbase 2712 mm, track 1588 / 1593 mm,
 *   205/60 R16 tyres, 1338 kg curb mass, 47 L tank, 5.96 L/100km WLTC,
 *   HR16 1.598 L NA I4 (99 kW @ 6300 rpm, 159 N·m @ 4000 rpm), XTRONIC CVT, FWD,
 *   MacPherson front / Torsion Beam rear, EPS, EPB + Auto Hold + ProPILOT L2 assist.
 * - Engineering estimates: loaded rolling radius 0.318 m (from 205/60 R16 ~0.326 m free),
 *   CG height 0.525 m, front weight bias 0.605, yaw inertia 2380 kg·m²,
 *   torque curve shoulders around published 4000/6300 rpm anchors, CVT spread 0.41..2.80
 *   with 5.20 final drive and 0.90 efficiency, comfort spring/damper/EPS rates, Cd 0.27.
 */
export function createSylphy2026PhysicsConfig(): VehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig();
  const converter = FAMILY_CONVERTER_CONFIG;
  // Platform adds fuel mass; anchor published 1338 kg curb mass at default 33 L fuel.
  Object.assign(c, SYLPHY_2026_DIMENSIONS, {
    mass: 1338 - 33 * 0.745,
    trackWidth: SYLPHY_2026_DIMENSIONS.frontTrackWidth,
    frontWeightBias: 0.605,
    centerOfMassHeight: 0.525,
    yawInertia: 2380,
    enginePlacement: 'FRONT',
    drivetrainType: 'FWD',
    drivetrainLayout: 'FWD',
    frontTorqueSplit: 1,
    rearTorqueSplit: 0,
  });

  c.controlCalibration = VehicleControlPresets.family;
  c.fuel = {
    tankCapacityL: 47,
    defaultFuelL: 33,
    fuelDensity: 0.745,
    peakThermalEfficiency: 0.35,
    referenceConsumptionLPer100km: 5.96,
  };

  // Third-gen HR16DE 1.6L NA I4: 99 kW @ 6300 rpm (150.064 N·m), 159 N·m @ 4000 rpm.
  c.engine = {
    ...c.engine,
    layout: 'INLINE',
    cylinderCount: 4,
    displacementL: 1.598,
    idleRPM: 700,
    stallRPM: 430,
    engineInertia: 0.24,
    torqueRipple: 0.014,
    soundProfile: 'balanced',
    throttleResponse: 2.55,
    throttleResponseRate: 2.55,
    throttleReleaseResponse: 6.2,
    partThrottleExponent: 0.74,
    engineFrictionTorque: 11.5,
    engineBrakingStrength: 42,
    engineBraking: 54,
    idleControlStrength: 68,
    idleControlMaxTorque: 68,
    idleControlBandRPM: 260,
    ratedNetPowerW: 99000,
    redlineWarningRPM: 6200,
    redlineRPM: 6500,
    revLimiterRPM: 6500,
    maxRPM: 6750,
    revHang: { ...c.engine.revHang!, enabled: false },
    ignitionSequence: {
      crankingDuration: 0.58,
      crankingRPM: 250,
      flareRPM: 1220,
      settlingDuration: 0.95,
      shutdownFriction: 22,
    },
    torqueCurve: [
      { rpm: 700, torque: 82 },
      { rpm: 1200, torque: 108 },
      { rpm: 1800, torque: 126 },
      { rpm: 2400, torque: 141 },
      { rpm: 3200, torque: 153 },
      { rpm: 4000, torque: 159 },
      { rpm: 4800, torque: 157 },
      { rpm: 5600, torque: 154 },
      { rpm: 6300, torque: 99000 / (6300 * Math.PI / 30) },
      { rpm: 6500, torque: 142 },
      { rpm: 6750, torque: 104 },
    ],
  };

  // Continuous XTRONIC CVT calibration (no stepped ratios).
  c.transmission = {
    ...c.transmission,
    type: 'CVT',
    supportsManualSelection: false,
    automatic: undefined,
    dct: undefined,
    gearRatios: {},
    reverseRatio: -2.45,
    finalDrive: 5.20,
    finalDriveRatio: 5.20,
    efficiency: 0.90,
    drivetrainEfficiency: 0.90,
    reverseLockoutSpeed: 1,
    cvt: {
      minimumRatio: 0.41,
      maximumRatio: 2.80,
      ratioChangeRate: 0.95,
      targetRPMResponse: 2.8,
      parkMaximumSpeed: 0.35,
      targetRPMCurve: [
        { throttle: 0, rpm: 1050 },
        { throttle: 0.20, rpm: 1520 },
        { throttle: 0.45, rpm: 2350 },
        { throttle: 0.70, rpm: 3750 },
        { throttle: 0.88, rpm: 5150 },
        { throttle: 1.0, rpm: 6050 },
      ],
      converter: {
        ...converter,
        torqueRatioCurve: converter.torqueRatioCurve.map(p => ({ ...p })),
        lockupStiffness: 1.25,
        lockupMinimumSpeed: 5.5,
        lockupMaximumThrottle: 1.05,
        lockupApplyRate: 1.6,
      },
    },
  };

  // Comfort-tuned EPS: light urban maneuvering, calm high-speed straight-line stability.
  const maxSteer = rad(35);
  c.steering = {
    ...c.steering,
    maxRoadWheelAngle: maxSteer,
    maxSteeringAngle: maxSteer,
    steeringRatio: 16.0,
    steeringWheelLock: rad(35 * 16.0 * 2),
    steeringResponse: 2.95,
    steeringDamping: 9.8,
    steeringReturnRate: 4.8,
    returnProfile: { lowSpeedRate: 0.45, highSpeedRate: 4.8, speedReference: 12.5 },
    highSpeedReferenceSpeed: 19,
    highSpeedMinimumAuthority: 0.24,
    ackermannFactor: 0.90,
  };

  // Front MacPherson strut, rear Torsion Beam — compliant family ride & progressive roll.
  c.suspension = {
    ...c.suspension,
    rideHeight: 0.145,
    restLength: 0.36,
    suspensionTravel: 0.17,
    springRateFront: 24500,
    springRateRear: 22500,
    damperCompressionFront: 1850,
    damperCompressionRear: 1650,
    damperReboundFront: 2950,
    damperReboundRear: 2600,
    antiRollStiffnessFront: 7800,
    antiRollStiffnessRear: 5200,
    antiRollStiffness: 13000,
    unsprungMass: { front: 38, rear: 35 },
    kinematics: {
      front: {
        topology: 'MACPHERSON',
        staticCamber: rad(-0.4),
        camberGainPerMeter: -0.16,
        staticToe: 0,
        bumpToeGainPerMeter: 0.008,
        antiDiveRatio: 0.09,
        antiSquatRatio: 0.04,
      },
      rear: {
        topology: 'TORSION_BEAM',
        staticCamber: rad(-0.8),
        camberGainPerMeter: -0.05,
        staticToe: 0.0010,
        bumpToeGainPerMeter: 0.011,
        antiDiveRatio: 0,
        antiSquatRatio: 0.02,
      },
    },
  };

  // 205/60 R16 family touring tyres: modest grip, compliant sidewall, 230 kPa cold placard.
  c.tires = {
    ...calibrateTyres(c.tires, 'ECO_TOURING'),
    wheelInertia: 1.15,
    rollingResistance: 0.0108,
    verticalCompliance: { stiffness: 195000, damping: 2150, maximumCompression: 0.045 },
    thermalPressureFront: createTyreThermalPressureConfig(230),
    thermalPressureRear: createTyreThermalPressureConfig(230),
  };

  const brakeForce = 13200;
  const brakeBias = 0.68;
  c.brakes = {
    ...c.brakes,
    maxBrakeForce: brakeForce,
    frontBrakeBias: brakeBias,
    maxBrakeTorqueFront: brakeForce * c.wheelRadius * brakeBias,
    maxBrakeTorqueRear: brakeForce * c.wheelRadius * (1 - brakeBias),
    pedalCurveExponent: 1.18,
    applyResponse: 10.5,
    response: 10.5,
    releaseResponse: 17,
    handbrakeTorque: 6400 * c.wheelRadius,
    maxHandbrakeForce: 6400,
  };

  c.aero = {
    ...c.aero,
    dragCoefficient: 0.27,
    frontalArea: 2.18,
    liftCoefficientFront: 0.025,
    liftCoefficientRear: 0.032,
  };

  c.frontDiff = { type: 'open' };
  c.rearDiff = { type: 'open' };

  c.driverAids = {
    ...c.driverAids,
    absEnabled: true,
    ebdEnabled: true,
    tractionControlEnabled: true,
    stabilityControlEnabled: true,
    tcs: { slipThresholdMultiplier: 1.24, maximumTorqueReduction: 0.90, response: 7.0, recoveryResponse: 2.4 },
    esc: { yawErrorThreshold: 0.18, sideslipThreshold: 0.085, response: 9.0 },
  };

  c.driveModes = {
    ECO: {
      throttleExponent: 1.28,
      throttleResponse: 2.15,
      steeringResponse: 2.75,
      steeringDamping: 9.6,
    },
    NORMAL: {
      throttleExponent: 1.0,
      throttleResponse: 2.55,
      steeringResponse: 2.95,
      steeringDamping: 9.8,
    },
  };
  c.driveModeOrder = ['ECO', 'NORMAL'];
  c.defaultDriveMode = 'NORMAL';

  c.parkingBrake = createRoadParkingBrakeConfig(c.brakes.handbrakeTorque);
  c.autoHold = createRoadAutoHoldConfig();
  c.lateralAssist = createLateralAssistConfig();
  c.capabilities = {
    ...c.capabilities,
    cruiseControl: true,
    advancedInstrument: true,
    navigation: true,
    laneDisplay: true,
    parkingRadar: true,
    parking360: true,
    tpms: true,
  };

  return c;
}
