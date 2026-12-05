import { CADILLAC_XT5_2027_DIMENSIONS as dimensions } from '../VehicleDimensions';
import { createLateralAssistConfig } from '../control/LateralAssistController';
import { calibrateTyres } from './TyreCalibration';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import { createRoadAutoHoldConfig, createRoadParkingBrakeConfig } from './VehiclePlatformConfig';
import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { FAMILY_CONVERTER_CONFIG } from './transmissionTestVehicleConfigs';
import type { AutomaticShiftConfig, VehiclePhysicsConfig } from './VehiclePhysicsConfig';

const radians = Math.PI / 180;

function shiftStrategy(sport: boolean): AutomaticShiftConfig {
  const up = sport ? [1850, 2250, 3150, 4250, 5150, 5620] : [1420, 1690, 2270, 3200, 4580, 5440];
  const down = sport ? [1020, 1220, 1630, 2110, 2720, 3080] : [820, 910, 1090, 1480, 1900, 2400];
  return {
    map: [0, .2, .45, .7, .9, 1].map((throttle, i) => ({ throttle, upshiftRPM: up[i]!, downshiftRPM: down[i]! })),
    minimumUpshiftSpeeds: [2.4, 4.1, 5, 7, 9.5, 12.5, 17, 22], hysteresisRPM: 145,
    minimumTimeInGear: .82, minimumPostShiftRPM: 850, kickdownThrottle: .91,
    kickdownTargetRPM: sport ? 4500 : 4070, kickdownMaximumRPM: 5300,
    maximumAutomaticRPM: 5700, liftHoldTime: sport ? 1.1 : 0, economicalShiftFactor: 1,
  };
}

/** Public trim figures and estimates are identified in docs/CADILLAC_XT5_2027.md. */
export function createCadillacXT52027PhysicsConfig(): VehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig();
  const tankCapacityL = 82, defaultFuelL = .9 * tankCapacityL, fuelDensity = .745;
  Object.assign(c, dimensions, {
    mass: 1930 - defaultFuelL * fuelDensity, trackWidth: dimensions.frontTrackWidth,
    frontWeightBias: .59, centerOfMassHeight: .65, yawInertia: 4140, enginePlacement: 'FRONT',
    drivetrainType: 'AWD', drivetrainLayout: 'AWD', frontTorqueSplit: 1, rearTorqueSplit: 0,
  });
  c.awd = { mode: 'on-demand', accelerationRearTorqueSplit: .38, maximumRearTorqueSplit: .50, response: 5.4 };
  c.frontDiff = { type: 'open' };
  c.rearDiff = { type: 'lsd', preload: 12, lockStrength: .14, torqueBiasRatio: 1.9,
    speedDifferenceSensitivity: .17, response: 8, coastLockStrength: .12 };
  c.controlCalibration = {
    throttle: { torqueSmoothingSeconds: .043 },
    drivetrain: { rateLimit: .56, corneringBias: .035 },
    modes: {
      NORMAL: { drivetrain: { maximumRearRatio: 0 } },
      AWD: { drivetrain: { nominalRearRatio: .16, minimumRearRatio: .08 } },
      SPORT: { drivetrain: { nominalRearRatio: .21, minimumRearRatio: .12, accelerationRearRatio: .44 } },
      OFF_ROAD: { drivetrain: { nominalRearRatio: .34, minimumRearRatio: .26, accelerationRearRatio: .49 },
        tcs: { slipMultiplier: 1.13, torqueDelay: .09, response: 11, recoveryResponse: 2.3 } },
    },
  };
  c.fuel = { tankCapacityL, defaultFuelL, fuelDensity, peakThermalEfficiency: .35, referenceConsumptionLPer100km: 8.7 };
  c.engine = {
    ...c.engine, layout: 'INLINE', cylinderCount: 4, displacementL: 1.998,
    idleRPM: 730, stallRPM: 410, engineInertia: .39, torqueRipple: .009,
    ratedNetPowerW: 169_000, torqueCurveIsNet: true, redlineWarningRPM: 5500,
    redlineRPM: 6000, revLimiterRPM: 6000, maxRPM: 6240,
    throttleResponse: 3.35, throttleResponseRate: 3.35, throttleReleaseResponse: 7,
    partThrottleExponent: .87, engineFrictionTorque: 14, engineBrakingStrength: 51, engineBraking: 67,
    idleControlStrength: 86, idleControlMaxTorque: 86, idleControlBandRPM: 235,
    revHang: { enabled: false, holdTime: 0, decayTime: .1, strength: 0 },
    ignitionSequence: { crankingDuration: .43, crankingRPM: 285, flareRPM: 1040, settlingDuration: .75, shutdownFriction: 29 },
    torqueCurve: [{ rpm: 730, torque: 122 }, { rpm: 1100, torque: 217 }, { rpm: 1500, torque: 350 },
      { rpm: 4000, torque: 350 }, { rpm: 4700, torque: 337 }, { rpm: 5000, torque: 169000 / (5000 * Math.PI / 30) },
      { rpm: 5500, torque: 286 }, { rpm: 6000, torque: 245 }, { rpm: 6240, torque: 209 }],
    turbo: { enabled: true, inertia: .30, pressureGain: 1.21, maxPressureRatio: 2.12,
      turbineDriveStrength: 2.3, compressorLoadStrength: .17, friction: .15, wastegateGain: 5.4,
      baseTorqueCurve: [{ rpm: 730, torque: 104 }, { rpm: 1100, torque: 144 }, { rpm: 1500, torque: 188 },
        { rpm: 4000, torque: 218 }, { rpm: 4700, torque: 207 }, { rpm: 5000, torque: 198 },
        { rpm: 5500, torque: 173 }, { rpm: 6000, torque: 154 }, { rpm: 6240, torque: 131 }] },
  };
  const normalShift = shiftStrategy(false);
  c.transmission = { ...c.transmission, type: 'TORQUE_CONVERTER_AT', supportsManualSelection: true,
    manualAutoUpshiftAtRedline: true, manualSelectionTimeout: 8,
    gearRatios: { 1: 4.689, 2: 3.306, 3: 3.012, 4: 2.446, 5: 1.923, 6: 1.446, 7: 1, 8: .747, 9: .617 },
    reverseRatio: -2.96, finalDrive: 3.49, finalDriveRatio: 3.49, efficiency: .91, drivetrainEfficiency: .91,
    shiftTime: .25, reverseLockoutSpeed: 1,
    automatic: { parkMaximumSpeed: .35, shiftTorqueFactor: .86, smoothRatioShift: true, shiftStrategy: normalShift,
      converter: { ...FAMILY_CONVERTER_CONFIG, pumpTorqueCoefficient: .010, maximumPumpTorque: 600,
        lockupCapacity: 610, lockupStiffness: 11, lockupMinimumSpeed: 7, lockupMinimumSpeedRatio: .74,
        lockupMaximumThrottle: 1, lockupApplyRate: 1.24, backdriveCoupling: .40,
        torqueRatioCurve: [{ speedRatio: 0, torqueRatio: 1.96 }, { speedRatio: .5, torqueRatio: 1.43 },
          { speedRatio: .79, torqueRatio: 1.13 }, { speedRatio: 1, torqueRatio: 1 }] } },
  };
  c.steering = { ...c.steering, maxRoadWheelAngle: 35 * radians, maxSteeringAngle: 35 * radians,
    steeringRatio: 15.3, steeringWheelLock: 35 * 15.3 * 2 * radians, steeringResponse: 3.35,
    steeringDamping: 10.6, steeringReturnRate: 4.8, ackermannFactor: .92, highSpeedMinimumAuthority: .20 };
  c.suspension = { ...c.suspension, rideHeight: .158, restLength: .388, suspensionTravel: .17,
    springRateFront: 40500, springRateRear: 34200, damperCompressionFront: 2460, damperCompressionRear: 2190,
    damperReboundFront: 3650, damperReboundRear: 3290, antiRollStiffnessFront: 16300,
    antiRollStiffnessRear: 13200, antiRollStiffness: 29500, bumpStopStiffness: 220000,
    unsprungMass: { front: 54, rear: 52 },
    adaptiveDamping: { responseRate: 4, modeMultipliers: { NORMAL: 1, AWD: 1.06, SPORT: 1.27, OFF_ROAD: .90 } },
    kinematics: {
      front: { topology: 'MACPHERSON', staticCamber: -.009, camberGainPerMeter: -.21,
        staticToe: .0002, bumpToeGainPerMeter: .012, antiDiveRatio: .17, antiSquatRatio: .04 },
      rear: { topology: 'MULTI_LINK', staticCamber: -.016, camberGainPerMeter: -.33,
        staticToe: .0011, bumpToeGainPerMeter: .011, antiDiveRatio: 0, antiSquatRatio: .18 },
    },
  };
  c.tires = { ...calibrateTyres(c.tires, 'PREMIUM_TOURING'), wheelInertia: 2.20, rollingResistance: .0118,
    corneringStiffnessFront: 106000, corneringStiffnessRear: 104000,
    verticalCompliance: { stiffness: 276000, damping: 2620, maximumCompression: .052 },
    thermalPressureFront: createTyreThermalPressureConfig(250), thermalPressureRear: createTyreThermalPressureConfig(250),
  };
  const maxBrakeForce = 22300, frontBrakeBias = .66;
  c.brakes = { ...c.brakes, maxBrakeForce, frontBrakeBias, applyResponse: 13, response: 13, releaseResponse: 17,
    pedalCurveExponent: 1.11, maxBrakeTorqueFront: maxBrakeForce * dimensions.wheelRadius * frontBrakeBias,
    maxBrakeTorqueRear: maxBrakeForce * dimensions.wheelRadius * (1 - frontBrakeBias),
    handbrakeTorque: 3300, maxHandbrakeForce: 3300 / dimensions.wheelRadius };
  c.parkingBrake = createRoadParkingBrakeConfig(c.brakes.handbrakeTorque);
  c.autoHold = createRoadAutoHoldConfig();
  c.aero = { ...c.aero, dragCoefficient: .35, frontalArea: 2.66, liftCoefficientFront: .023, liftCoefficientRear: .016 };
  c.driverAids = { ...c.driverAids, absEnabled: true, ebdEnabled: true, tractionControlEnabled: true, stabilityControlEnabled: true };
  c.lateralAssist = createLateralAssistConfig();
  c.capabilities = { ...c.capabilities, tpms: true };
  c.defaultDriveMode = 'NORMAL';
  c.driveModeOrder = ['NORMAL', 'AWD', 'SPORT', 'OFF_ROAD'];
  c.driveModes = {
    NORMAL: { throttleExponent: 1.09, throttleResponse: 3.05, steeringResponse: 3.2, steeringDamping: 10.6, shiftStrategy: normalShift },
    AWD: { throttleExponent: 1.11, throttleResponse: 3.10, steeringResponse: 3.3, steeringDamping: 10.6, shiftStrategy: normalShift },
    SPORT: { throttleExponent: .88, throttleResponse: 4.18, steeringResponse: 3.8, steeringDamping: 11.6, shiftStrategy: shiftStrategy(true) },
    OFF_ROAD: { throttleExponent: 1.48, throttleResponse: 2.3, steeringResponse: 3, steeringDamping: 10.8, shiftStrategy: normalShift },
  };
  c.mildHybrid = {
    battery: { usableCapacityKWh: .44, defaultSOC: .65, nominalVoltage: 48, internalResistance: .012,
      maxDischargeCurrent: 335, maxChargeCurrent: 215, maxAssistPower: 12000, maxRegenPower: 8500 },
    motor: { maxDriveTorque: 50, maxDrivePower: 12000, continuousPower: 4350, maxRPM: 6300,
      rotationalInertia: .010, driveResponseRate: 22, motoringEfficiency: .88,
      maxRegenTorque: 33, maxRegenPower: 8500, regenEfficiency: .84,
      efficiencyMap: { lightLoadPenalty: .04, highLoadPenalty: .05, highSpeedPenalty: .025 } },
    restartTorque: 50, burstDuration: 4, recoveryTime: 8, liftOffTorque: 6, brakeRegenTorque: 22,
    modeAssist: { NORMAL: .84, AWD: .86, SPORT: 1, OFF_ROAD: .58 },
  };
  c.startStop = { enabledByDefault: true, minimumStopDelay: 1.7, stopSpeedThreshold: .06,
    brakeThreshold: .25, restartThrottleThreshold: .08, restartBrakeReleaseThreshold: .08, restartDelay: .18 };
  return c;
}
