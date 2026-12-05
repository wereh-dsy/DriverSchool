import { BMW_M4_2026_DIMENSIONS as dimensions } from '../VehicleDimensions';
import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { createRoadParkingBrakeConfig } from './VehiclePlatformConfig';
import { FAMILY_CONVERTER_CONFIG } from './transmissionTestVehicleConfigs';
import { calibrateTyres } from './TyreCalibration';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import type { AutomaticShiftConfig, VehiclePhysicsConfig } from './VehiclePhysicsConfig';

const rad = Math.PI / 180;
const fuelCapacity = 59;
const defaultFuel = fuelCapacity * .9;
const fuelDensity = .745;
const powerRPM = 6250;
const ratedPower = 390_000;

function shiftMap(up: readonly number[], down: readonly number[], sport = false): AutomaticShiftConfig {
  return {
    map: [0, .2, .45, .7, .9, 1].map((throttle, i) => ({ throttle, upshiftRPM: up[i]!, downshiftRPM: down[i]! })),
    minimumUpshiftSpeeds: [2.5, 4.2, 6.5, 9, 12, 15, 18],
    hysteresisRPM: 190, minimumTimeInGear: .85, minimumPostShiftRPM: 900,
    kickdownThrottle: .90, kickdownTargetRPM: sport ? 5400 : 4900, kickdownMaximumRPM: 6950,
    maximumAutomaticRPM: 7100, liftHoldTime: sport ? 1.1 : 0, economicalShiftFactor: 1,
  };
}

/** 2026 German-market G82 LCI. BMW figures and estimated calibrations are listed in docs/BMW_M4_2026.md. */
export function createBMWM42026PhysicsConfig(): VehiclePhysicsConfig {
  const config = createDefaultVehiclePhysicsConfig();
  Object.assign(config, dimensions, {
    mass: 1775 - defaultFuel * fuelDensity, trackWidth: dimensions.frontTrackWidth,
    frontWeightBias: .53, centerOfMassHeight: .49, yawInertia: 3100,
    enginePlacement: 'FRONT', drivetrainType: 'AWD', drivetrainLayout: 'AWD',
    frontTorqueSplit: .32, rearTorqueSplit: .68, differentialType: 'lsd',
  });
  config.awd = { mode: 'on-demand', accelerationRearTorqueSplit: .65, maximumRearTorqueSplit: .93, response: 6 };
  config.frontDiff = { type: 'open' };
  config.rearDiff = { type: 'lsd', preload: 43, lockStrength: .2, torqueBiasRatio: 3,
    speedDifferenceSensitivity: .24, response: 12, coastLockStrength: .25 };
  config.controlCalibration = {
    throttle: { pedalExponent: 1, torqueSmoothingSeconds: .012 },
    tcs: { slipMultiplier: 1.22, torqueDelay: .06, response: 13, recoveryResponse: 3.5, brakeFraction: .13 },
    esc: { yawErrorThreshold: .17, sideslipThreshold: .095, confirmationTime: .09 },
    drivetrain: { minimumRearRatio: .49, maximumRearRatio: .93, accelerationRearRatio: .65,
      corneringBias: .04, stabilityGain: .14, response: 6, rateLimit: .65 },
    modes: {
      SPORT: { drivetrain: { accelerationRearRatio: .74 }, tcs: { slipMultiplier: 1.35 } },
      SPORT_PLUS: { drivetrain: { accelerationRearRatio: .80 }, tcs: { slipMultiplier: 1.43 },
        esc: { yawErrorThreshold: .23, sideslipThreshold: .135 } },
    },
  };
  config.fuel = { tankCapacityL: fuelCapacity, defaultFuelL: defaultFuel, fuelDensity,
    peakThermalEfficiency: .35, referenceConsumptionLPer100km: 10.3 };
  config.engine = { ...config.engine, layout: 'INLINE', cylinderCount: 6, displacementL: 2.993,
    idleRPM: 750, stallRPM: 420, engineInertia: .42, torqueRipple: .008,
    ratedNetPowerW: ratedPower, torqueCurveIsNet: true,
    throttleResponse: 5.2, throttleResponseRate: 5.2, throttleReleaseResponse: 9,
    partThrottleExponent: 1.05, engineFrictionTorque: 21, engineBrakingStrength: 74, engineBraking: 91,
    idleControlStrength: 100, idleControlMaxTorque: 100, idleControlBandRPM: 245,
    redlineWarningRPM: 6900, redlineRPM: 7200, revLimiterRPM: 7200, maxRPM: 7450,
    revHang: { enabled: false, holdTime: 0, decayTime: .1, strength: 0 },
    ignitionSequence: { crankingDuration: .54, crankingRPM: 260, flareRPM: 1360,
      settlingDuration: 1.05, shutdownFriction: 35 },
    torqueCurve: [
      { rpm: 750, torque: 145 }, { rpm: 1250, torque: 285 }, { rpm: 1750, torque: 445 },
      { rpm: 2250, torque: 575 }, { rpm: 2750, torque: 650 }, { rpm: 5730, torque: 650 },
      { rpm: powerRPM, torque: ratedPower / (powerRPM * Math.PI / 30) },
      { rpm: 6700, torque: 550 }, { rpm: 7200, torque: 492 }, { rpm: 7450, torque: 440 },
    ],
    // The existing turbo model represents both mono-scroll units as one equivalent shaft.
    turbo: { enabled: true, inertia: .15, pressureGain: 1.60, maxPressureRatio: 2.73,
      turbineDriveStrength: 5, compressorLoadStrength: .16, friction: .14, wastegateGain: 5.6,
      baseTorqueCurve: [
        { rpm: 750, torque: 127 }, { rpm: 1250, torque: 177 }, { rpm: 1750, torque: 218 },
        { rpm: 2250, torque: 256 }, { rpm: 2750, torque: 278 }, { rpm: 5730, torque: 288 },
        { rpm: 6250, torque: 273 }, { rpm: 6700, torque: 254 },
        { rpm: 7200, torque: 238 }, { rpm: 7450, torque: 214 },
      ] },
  };
  const normal = shiftMap([1580, 1900, 2640, 3900, 5600, 6920], [850, 1000, 1280, 1850, 2450, 3000]);
  config.transmission = { ...config.transmission, type: 'TORQUE_CONVERTER_AT', supportsManualSelection: true,
    manualAutoUpshiftAtRedline: false, manualSelectionTimeout: 8,
    gearRatios: { 1: 5, 2: 3.2, 3: 2.143, 4: 1.720, 5: 1.313, 6: 1, 7: .823, 8: .640 },
    reverseRatio: -3.478, finalDrive: 3.154, finalDriveRatio: 3.154,
    efficiency: .91, drivetrainEfficiency: .91, shiftTime: .19, reverseLockoutSpeed: 1,
    automatic: { parkMaximumSpeed: .35, shiftTorqueFactor: .84, shiftThrottleFactor: .88,
      shiftStrategy: normal, smoothRatioShift: true,
      converter: { ...FAMILY_CONVERTER_CONFIG, hydraulicResponseRate: 6,
        pumpTorqueCoefficient: .014, maximumPumpTorque: 920, lockupCapacity: 900,
        lockupStiffness: 17, lockupApplyRate: 1.65, lockupMinimumSpeed: 5,
        lockupMinimumSpeedRatio: .77, lockupMaximumThrottle: 1,
        torqueRatioCurve: [{ speedRatio: 0, torqueRatio: 1.9 }, { speedRatio: .45, torqueRatio: 1.48 },
          { speedRatio: .78, torqueRatio: 1.12 }, { speedRatio: 1, torqueRatio: 1 }] },
    },
  };
  config.steering = { ...config.steering, maxRoadWheelAngle: 31 * rad, maxSteeringAngle: 31 * rad,
    steeringRatio: 14.6, steeringWheelLock: 31 * 14.6 * 2 * rad, steeringResponse: 4.5,
    steeringDamping: 11, steeringReturnRate: 5.6, highSpeedReferenceSpeed: 21,
    highSpeedMinimumAuthority: .21, ackermannFactor: .90 };
  config.suspension = { ...config.suspension, rideHeight: .121, restLength: .325, suspensionTravel: .15,
    springRateFront: 49000, springRateRear: 52500, damperCompressionFront: 2900,
    damperCompressionRear: 3000, damperReboundFront: 4450, damperReboundRear: 4650,
    antiRollStiffnessFront: 21000, antiRollStiffnessRear: 14700, antiRollStiffness: 35700,
    bumpStopStiffness: 235000, unsprungMass: { front: 47, rear: 51 },
    adaptiveDamping: { responseRate: 3, modeMultipliers: { NORMAL: 1, SPORT: 1.20, SPORT_PLUS: 1.36 } },
    kinematics: {
      front: { topology: 'MACPHERSON', staticCamber: -1.45 * rad, camberGainPerMeter: -.43,
        staticToe: .0003, bumpToeGainPerMeter: .008, antiDiveRatio: .20, antiSquatRatio: .06 },
      rear: { topology: 'MULTI_LINK', staticCamber: -1.65 * rad, camberGainPerMeter: -.51,
        staticToe: .0012, bumpToeGainPerMeter: .009, antiDiveRatio: 0, antiSquatRatio: .24 },
    },
  };
  config.tires = { ...calibrateTyres(config.tires, 'PERFORMANCE'), wheelInertia: 1.9,
    corneringStiffnessFront: 112000, corneringStiffnessRear: 121000, loadSensitivity: .085,
    thermalPressureFront: createTyreThermalPressureConfig(240),
    thermalPressureRear: createTyreThermalPressureConfig(250),
    verticalCompliance: { stiffness: 260000, damping: 2550, maximumCompression: .045 },
  };
  const brakeForce = 23000;
  const frontBrakeBias = .64;
  config.brakes = { ...config.brakes, maxBrakeForce: brakeForce, frontBrakeBias,
    maxBrakeTorqueFront: brakeForce * dimensions.wheelRadius * frontBrakeBias,
    maxBrakeTorqueRear: brakeForce * dimensions.wheelRadius * (1 - frontBrakeBias),
    applyResponse: 14, response: 14, releaseResponse: 18, pedalCurveExponent: 1.10,
    handbrakeTorque: 2800, maxHandbrakeForce: 2800 / dimensions.wheelRadius };
  config.parkingBrake = createRoadParkingBrakeConfig(config.brakes.handbrakeTorque);
  config.startStop = { enabledByDefault: false, minimumStopDelay: 2, stopSpeedThreshold: .05,
    brakeThreshold: .27, restartThrottleThreshold: .08, restartBrakeReleaseThreshold: .08, restartDelay: .21 };
  config.aero = { ...config.aero, dragCoefficient: .34, frontalArea: 2.29,
    liftCoefficientFront: .025, liftCoefficientRear: .010 };
  config.driverAids = { ...config.driverAids, absEnabled: true, ebdEnabled: true,
    tractionControlEnabled: true, stabilityControlEnabled: true };
  config.defaultDriveMode = 'NORMAL';
  config.driveModeOrder = ['NORMAL', 'SPORT', 'SPORT_PLUS'];
  config.driveModes = {
    NORMAL: { throttleExponent: 1.08, throttleResponse: 4.1, steeringResponse: 4.5, steeringDamping: 11, shiftStrategy: normal },
    SPORT: { throttleExponent: .95, throttleResponse: 5.5, steeringResponse: 4.9, steeringDamping: 12,
      shiftStrategy: shiftMap([2070, 2450, 3550, 4850, 6400, 7010], [1180, 1400, 1800, 2300, 2900, 3500], true) },
    SPORT_PLUS: { throttleExponent: .85, throttleResponse: 6.5, steeringResponse: 5.4, steeringDamping: 13,
      shiftStrategy: shiftMap([2350, 2850, 3990, 5450, 6700, 7090], [1400, 1680, 2140, 2650, 3380, 3950], true) },
  };
  config.capabilities = { cruiseControl: true, tpms: true };
  return config;
}
