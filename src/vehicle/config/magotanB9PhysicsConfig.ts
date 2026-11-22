import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { MAGOTAN_B9_DIMENSIONS } from '../VehicleDimensions';
import { VehicleControlPresets } from '../control/VehicleControlPresets';
import { createLateralAssistConfig } from '../control/LateralAssistController';
import { createRoadAutoHoldConfig, createRoadParkingBrakeConfig } from './VehiclePlatformConfig';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import { calibrateTyres } from './TyreCalibration';
import type { AutomaticShiftConfig, VehiclePhysicsConfig } from './VehiclePhysicsConfig';

const rad = (n: number) => n * Math.PI / 180;
const schedule = (up: number[], down: number[], kickdown: number, target: number): AutomaticShiftConfig => ({
  map: [0, .2, .45, .7, .9, 1].map((throttle, i) => ({ throttle, upshiftRPM: up[i]!, downshiftRPM: down[i]! })),
  minimumUpshiftSpeeds: [2.5, 4.4, 6.7, 9.4, 12.7, 16.5], minimumTimeInGear: 1.15,
  hysteresisRPM: 190, kickdownThrottle: kickdown, kickdownTargetRPM: target,
  kickdownMaximumRPM: 6200, maximumAutomaticRPM: 6650, minimumPostShiftRPM: 1000,
  economicalShiftFactor: .96, liftHoldTime: .25,
});

/** Published specification vs engineering estimates documented in docs/MAGOTAN_B9_2024.md.
 * Independent transverse EA888 DTJ / wet DSG / FWD calibration, using platform units.
 */
export function createMagotanB9PhysicsConfig(): VehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig();
  // The platform adds actual fuel mass. Anchor the published 1684 kg at the
  // default 48 L state; this reference fuel condition is a simulation estimate.
  Object.assign(c, MAGOTAN_B9_DIMENSIONS, { mass: 1684 - 48 * .745, trackWidth: 1.579,
    frontWeightBias: .60, centerOfMassHeight: .515, yawInertia: 3270, enginePlacement: 'FRONT',
    drivetrainType: 'FWD', drivetrainLayout: 'FWD', frontTorqueSplit: 1, rearTorqueSplit: 0 });
  c.controlCalibration = VehicleControlPresets.family;
  c.fuel = { tankCapacityL: 69, defaultFuelL: 48, fuelDensity: .745,
    peakThermalEfficiency: .34, referenceConsumptionLPer100km: 6.71 };
  c.engine = { ...c.engine, layout: 'INLINE', cylinderCount: 4, displacementL: 1.984,
    idleRPM: 780, stallRPM: 450, engineInertia: .36, torqueRipple: .012, soundProfile: 'balanced',
    throttleResponse: 3.25, throttleResponseRate: 3.25, throttleReleaseResponse: 7.5, partThrottleExponent: .82,
    engineFrictionTorque: 14, engineBrakingStrength: 54, engineBraking: 68,
    idleControlStrength: 78, idleControlMaxTorque: 78, idleControlBandRPM: 260,
    ratedNetPowerW: 162000, redlineWarningRPM: 6400, redlineRPM: 6700, revLimiterRPM: 6700, maxRPM: 6900,
    revHang: { ...c.engine.revHang!, enabled: false },
    ignitionSequence: { crankingDuration: .56, crankingRPM: 260, flareRPM: 1160, settlingDuration: .95, shutdownFriction: 28 },
    // 350 Nm 1600–4300; constant 162 kW 4900–6700, with interpolated shoulders.
    torqueCurve: [{ rpm: 780, torque: 102 }, { rpm: 1100, torque: 175 }, { rpm: 1400, torque: 280 },
      { rpm: 1600, torque: 350 }, { rpm: 4300, torque: 350 },
      ...[4900, 5500, 6100, 6700].map(rpm => ({ rpm, torque: 162000 / (rpm * Math.PI / 30) })),
      { rpm: 6900, torque: 190 }],
    turbo: { enabled: true, inertia: .40, pressureGain: 1.24, maxPressureRatio: 2.10,
      turbineDriveStrength: 1.85, compressorLoadStrength: .18, friction: .16, wastegateGain: 5,
      baseTorqueCurve: [{ rpm: 780, torque: 92 }, { rpm: 1100, torque: 122 }, { rpm: 1400, torque: 148 },
        { rpm: 1600, torque: 168 }, { rpm: 4300, torque: 172 }, { rpm: 4900, torque: 155 },
        { rpm: 5500, torque: 139 }, { rpm: 6100, torque: 126 }, { rpm: 6700, torque: 115 }, { rpm: 6900, torque: 96 }] } };
  const normal = schedule([1650, 1980, 2650, 3700, 5150, 6500], [900, 1000, 1230, 1600, 2100, 2550], .92, 4500);
  c.transmission = { ...c.transmission, type: 'DCT', supportsManualSelection: true,
    manualAutoUpshiftAtRedline: true, manualSelectionTimeout: 8,
    // Effective single-final-drive wet-DSG road gearing, not certified OEM tooth counts.
    gearRatios: { 1: 3.19, 2: 2.19, 3: 1.52, 4: 1.06, 5: .74, 6: .60, 7: .49 },
    reverseRatio: -2.75, finalDrive: 4.17, finalDriveRatio: 4.17,
    efficiency: .94, drivetrainEfficiency: .94, shiftTime: .24, reverseLockoutSpeed: 1,
    dct: { shiftStrategy: normal, clutchCapacity: 440, couplingStiffness: 10.5,
      clutchApplyRate: 1.85, clutchReleaseRate: 8.5, creepEngagement: .10,
      launchFullyEngagedSpeed: 4.5, unexpectedShiftDelay: .12, parkMaximumSpeed: .35,
      revMatching: { response: 4.5, maximumThrottle: .32 } } };
  c.steering = { ...c.steering, maxRoadWheelAngle: rad(34), maxSteeringAngle: rad(34),
    steeringRatio: 15.2, steeringWheelLock: rad(34 * 15.2 * 2), steeringResponse: 3.25,
    steeringDamping: 10.4, steeringReturnRate: 5,
    returnProfile: { lowSpeedRate: .55, highSpeedRate: 5, speedReference: 13 },
    highSpeedReferenceSpeed: 20, highSpeedMinimumAuthority: .22, ackermannFactor: .91 };
  c.suspension = { ...c.suspension, rideHeight: .14, restLength: .36, suspensionTravel: .16,
    springRateFront: 33700, springRateRear: 29500, damperCompressionFront: 2350, damperCompressionRear: 2150,
    damperReboundFront: 3550, damperReboundRear: 3250,
    antiRollStiffnessFront: 12600, antiRollStiffnessRear: 8800, antiRollStiffness: 21400,
    unsprungMass: { front: 45, rear: 42 },
    kinematics: {
      front: { topology: 'MACPHERSON', staticCamber: rad(-.6), camberGainPerMeter: -.20,
        staticToe: 0, bumpToeGainPerMeter: .010, antiDiveRatio: .11, antiSquatRatio: .05 },
      rear: { topology: 'MULTI_LINK', staticCamber: rad(-1), camberGainPerMeter: -.28,
        staticToe: .0007, bumpToeGainPerMeter: .017, antiDiveRatio: 0, antiSquatRatio: .05 } } };
  c.tires = { ...calibrateTyres(c.tires, 'PREMIUM_TOURING'), wheelInertia: 1.52,
    rollingResistance: .0115, corneringStiffnessFront: 90000, corneringStiffnessRear: 87500,
    longitudinalGrip: 1.01, lateralGrip: 1.02, gripCoefficient: 1.01,
    peakSlipRatio: .11, peakSlipAngle: rad(7.4), gripFalloff: .33,
    verticalCompliance: { stiffness: 220000, damping: 2400, maximumCompression: .045 },
    thermalPressureFront: createTyreThermalPressureConfig(250), thermalPressureRear: createTyreThermalPressureConfig(250) };
  const force = 17400, bias = .67;
  c.brakes = { ...c.brakes, maxBrakeForce: force, frontBrakeBias: bias,
    maxBrakeTorqueFront: force * c.wheelRadius * bias, maxBrakeTorqueRear: force * c.wheelRadius * (1 - bias),
    pedalCurveExponent: 1.12, applyResponse: 11, response: 11, releaseResponse: 18,
    handbrakeTorque: 7400 * c.wheelRadius, maxHandbrakeForce: 7400 };
  c.aero = { ...c.aero, dragCoefficient: .28, frontalArea: 2.24, liftCoefficientFront: .025, liftCoefficientRear: .035 };
  c.frontDiff = { type: 'open' }; c.rearDiff = { type: 'open' };
  c.driverAids = { ...c.driverAids, absEnabled: true, ebdEnabled: true, tractionControlEnabled: true, stabilityControlEnabled: true,
    tcs: { slipThresholdMultiplier: 1.22, maximumTorqueReduction: .91, response: 7.5, recoveryResponse: 2.5 },
    esc: { yawErrorThreshold: .17, sideslipThreshold: .08, response: 9.5 } };
  c.driveModes = {
    ECO: { throttleExponent: 1.25, throttleResponse: 2.7, dctShiftTime: .28,
      shiftStrategy: schedule([1450, 1700, 2150, 3000, 4500, 6200], [850, 950, 1100, 1400, 1850, 2350], .96, 4200),
      steeringResponse: 3.1, steeringDamping: 10 },
    NORMAL: { throttleExponent: 1, throttleResponse: 3.25, shiftStrategy: normal, dctShiftTime: .24, steeringResponse: 3.25, steeringDamping: 10.4 },
    SPORT: { throttleExponent: .94, throttleResponse: 4.1, dctShiftTime: .19,
      shiftStrategy: { ...schedule([2300, 2800, 3800, 5000, 6000, 6650], [1250, 1450, 1850, 2300, 2750, 3100], .87, 4900), liftHoldTime: 1.1 },
      steeringResponse: 3.6, steeringDamping: 11.2 } };
  c.driveModeOrder = ['ECO', 'NORMAL', 'SPORT']; c.defaultDriveMode = 'NORMAL';
  c.parkingBrake = createRoadParkingBrakeConfig(c.brakes.handbrakeTorque); c.autoHold = createRoadAutoHoldConfig();
  c.startStop = { enabledByDefault: false, minimumStopDelay: 1.8, stopSpeedThreshold: .06,
    brakeThreshold: .25, restartThrottleThreshold: .1, restartBrakeReleaseThreshold: .08, restartDelay: .12 };
  c.lateralAssist = createLateralAssistConfig();
  c.capabilities = { ...c.capabilities, cruiseControl: true, tpms: true };
  return c;
}
