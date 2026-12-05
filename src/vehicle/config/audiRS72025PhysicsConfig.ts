import { AUDI_RS7_2025_DIMENSIONS as d } from '../VehicleDimensions';
import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { createRoadAutoHoldConfig, createRoadParkingBrakeConfig } from './VehiclePlatformConfig';
import { FAMILY_CONVERTER_CONFIG } from './transmissionTestVehicleConfigs';
import { calibrateTyres } from './TyreCalibration';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import type { AutomaticShiftConfig, VehiclePhysicsConfig } from './VehiclePhysicsConfig';

const rad = Math.PI / 180;
function shiftMap(sport: boolean, economy = false): AutomaticShiftConfig {
  const up = sport ? [2300, 2800, 3700, 4800, 5900, 6500] : economy
    ? [1500, 1750, 2250, 3200, 5000, 6400] : [1650, 2000, 2700, 3800, 5500, 6450];
  const down = sport ? [1200, 1450, 1900, 2400, 3000, 3500] : [850, 1000, 1250, 1650, 2200, 2800];
  return { map: [0, .2, .45, .7, .9, 1].map((throttle, i) => ({ throttle, upshiftRPM: up[i]!, downshiftRPM: down[i]! })),
    minimumUpshiftSpeeds: [2.5, 4.2, 6.5, 9, 12, 15, 18], hysteresisRPM: 180,
    minimumTimeInGear: .8, minimumPostShiftRPM: 900, kickdownThrottle: .90,
    kickdownTargetRPM: sport ? 5100 : 4600, kickdownMaximumRPM: 6500,
    maximumAutomaticRPM: 6600, liftHoldTime: sport ? 1.1 : 0, economicalShiftFactor: 1 };
}

/** China-market specification; unpublished curves/calibrations are estimates. See docs/AUDI_RS7_2025.md. */
export function createAudiRS72025PhysicsConfig(): VehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig();
  const fuelL = 73 * .9, density = .745;
  Object.assign(c, d, { mass: 2185 - fuelL * density, trackWidth: d.frontTrackWidth,
    frontWeightBias: .56, centerOfMassHeight: .51, yawInertia: 3950,
    enginePlacement: 'FRONT', drivetrainType: 'AWD', drivetrainLayout: 'AWD',
    frontTorqueSplit: .4, rearTorqueSplit: .6, differentialType: 'open' });
  c.awd = { mode: 'full-time', accelerationRearTorqueSplit: .6, maximumRearTorqueSplit: .85, response: 7 };
  c.frontDiff = { type: 'open' }; c.rearDiff = { type: 'open' };
  c.controlCalibration = {
    throttle: { pedalExponent: 1, torqueSmoothingSeconds: .015 },
    drivetrain: { minimumRearRatio: .30, maximumRearRatio: .85, accelerationRearRatio: .60,
      corneringBias: .025, stabilityGain: .17, response: 7, rateLimit: .8 },
    tcs: { slipMultiplier: 1.22, torqueDelay: .055, response: 14, recoveryResponse: 3.4, brakeFraction: .14 },
    esc: { yawErrorThreshold: .16, sideslipThreshold: .09, confirmationTime: .08 },
    modes: { SPORT: { tcs: { slipMultiplier: 1.10, torqueDelay: .04, response: 18, recoveryResponse: 4 } },
      SPORT_PLUS: { tcs: { slipMultiplier: 1.18, torqueDelay: .05, response: 18, recoveryResponse: 4 },
      esc: { yawErrorThreshold: .21, sideslipThreshold: .12 } } },
  };
  c.fuel = { tankCapacityL: 73, defaultFuelL: fuelL, fuelDensity: density,
    peakThermalEfficiency: .34, referenceConsumptionLPer100km: 12.4 };
  c.engine = { ...c.engine, layout: 'V', bankAngle: 90 * rad, cylinderCount: 8, displacementL: 3.996,
    ratedNetPowerW: 463000, torqueCurveIsNet: true, idleRPM: 700, stallRPM: 380,
    engineInertia: .24, torqueRipple: .008, soundProfile: 'full-bodied',
    throttleResponse: 4.8, throttleResponseRate: 4.8, throttleReleaseResponse: 8,
    partThrottleExponent: 1.06, engineFrictionTorque: 28, engineBrakingStrength: 88, engineBraking: 108,
    idleControlStrength: 130, idleControlMaxTorque: 130, idleControlBandRPM: 230,
    redlineWarningRPM: 6400, redlineRPM: 6700, revLimiterRPM: 6700, maxRPM: 7000,
    revHang: { enabled: false, holdTime: 0, decayTime: .1, strength: 0 },
    ignitionSequence: { crankingDuration: .56, crankingRPM: 240, flareRPM: 1240,
      settlingDuration: 1.1, shutdownFriction: 40 },
    torqueCurve: [ { rpm: 700, torque: 210 }, { rpm: 1200, torque: 420 }, { rpm: 1800, torque: 670 },
      { rpm: 2300, torque: 850 }, { rpm: 4500, torque: 850 }, { rpm: 5500, torque: 790 },
      { rpm: 6000, torque: 463000 / (6000 * Math.PI / 30) }, { rpm: 6500, torque: 665 },
      { rpm: 6700, torque: 620 }, { rpm: 7000, torque: 535 } ],
    // Equivalent twin-turbo shaft. Published 2.6 bar boost is gauge, not absolute pressure ratio.
    turbo: { enabled: true, inertia: .06, pressureGain: 2.6, maxPressureRatio: 3.6,
      turbineDriveStrength: 10, compressorLoadStrength: .16, friction: .14, wastegateGain: 5.8,
      // Calibrated unboosted 4L potential; Engine still caps every point at the original 850 Nm / 463 kW envelope.
      baseTorqueCurve: [ { rpm: 700, torque: 216.25 }, { rpm: 1200, torque: 256.25 }, { rpm: 1800, torque: 287.5 },
        { rpm: 2300, torque: 310 }, { rpm: 4500, torque: 310 }, { rpm: 5500, torque: 290 },
        { rpm: 6000, torque: 270 }, { rpm: 6500, torque: 243.75 }, { rpm: 6700, torque: 227.5 }, { rpm: 7000, torque: 197.5 } ] },
  };
  const normal = shiftMap(false);
  c.transmission = { ...c.transmission, type: 'TORQUE_CONVERTER_AT', supportsManualSelection: true,
    manualAutoUpshiftAtRedline: false, manualSelectionTimeout: 8,
    gearRatios: { 1: 4.714, 2: 3.143, 3: 2.106, 4: 1.667, 5: 1.285, 6: 1, 7: .839, 8: .667 },
    reverseRatio: -3.317, finalDrive: 3.204, finalDriveRatio: 3.204, efficiency: .91, drivetrainEfficiency: .91,
    shiftTime: .12, reverseLockoutSpeed: 1,
    automatic: { parkMaximumSpeed: .35, shiftTorqueFactor: .90, shiftThrottleFactor: .94,
      shiftStrategy: normal, smoothRatioShift: true,
      converter: { ...FAMILY_CONVERTER_CONFIG, hydraulicResponseRate: 6, pumpTorqueCoefficient: .018,
        maximumPumpTorque: 1150, lockupCapacity: 1150, lockupStiffness: 19, lockupApplyRate: 5, lockupReleaseRate: 1.5,
        lockupMinimumSpeed: 5, lockupMinimumSpeedRatio: .77, lockupMaximumThrottle: 1,
        torqueRatioCurve: [{ speedRatio: 0, torqueRatio: 1.95 }, { speedRatio: .45, torqueRatio: 1.48 },
          { speedRatio: .78, torqueRatio: 1.12 }, { speedRatio: 1, torqueRatio: 1 }] } } };
  // Fixed equivalent ratio; the shared steering model does not simulate variable rack teeth.
  c.steering = { ...c.steering, maxRoadWheelAngle: 32 * rad, maxSteeringAngle: 32 * rad,
    steeringRatio: 15.8, steeringWheelLock: 32 * 15.8 * 2 * rad, steeringResponse: 4.2,
    steeringDamping: 11.5, steeringReturnRate: 5.2, highSpeedReferenceSpeed: 22,
    highSpeedMinimumAuthority: .21, ackermannFactor: .9 };
  c.suspension = { ...c.suspension, rideHeight: .128, restLength: .34, suspensionTravel: .18,
    springRateFront: 56000, springRateRear: 53000,
    damperCompressionFront: 3100, damperCompressionRear: 2900, damperReboundFront: 4650, damperReboundRear: 4350,
    antiRollStiffnessFront: 23500, antiRollStiffnessRear: 16000, antiRollStiffness: 39500,
    bumpStopStiffness: 250000, unsprungMass: { front: 55, rear: 53 },
    adaptiveDamping: { responseRate: 3, modeMultipliers: { ECO: .90, NORMAL: 1, SPORT: 1.23, SPORT_PLUS: 1.35 } },
    airSuspension: { nominalRideHeight: .128, minimumOffset: -.010, maximumOffset: 0,
      adjustmentRate: .005, modeOffsets: { ECO: 0, NORMAL: 0, SPORT: -.010, SPORT_PLUS: -.010 },
      highSpeedLowering: { activateSpeed: 120 / 3.6, restoreSpeed: 100 / 3.6, delay: 3, offset: -.010 } },
    kinematics: {
      front: { topology: 'MULTI_LINK', staticCamber: -1.2 * rad, camberGainPerMeter: -.4,
        staticToe: .0003, bumpToeGainPerMeter: .007, antiDiveRatio: .23, antiSquatRatio: .06 },
      rear: { topology: 'MULTI_LINK', staticCamber: -1.5 * rad, camberGainPerMeter: -.45,
        staticToe: .0012, bumpToeGainPerMeter: .01, antiDiveRatio: 0, antiSquatRatio: .22 } } };
  c.tires = { ...calibrateTyres(c.tires, 'PERFORMANCE'), wheelInertia: 2.3,
    corneringStiffnessFront: 125000, corneringStiffnessRear: 130000, loadSensitivity: .085,
    thermalPressureFront: createTyreThermalPressureConfig(260), thermalPressureRear: createTyreThermalPressureConfig(260),
    verticalCompliance: { stiffness: 280000, damping: 2700, maximumCompression: .045 } };
  const brakeForce = 28000, bias = .65;
  c.brakes = { ...c.brakes, maxBrakeForce: brakeForce, frontBrakeBias: bias,
    maxBrakeTorqueFront: brakeForce * d.wheelRadius * bias, maxBrakeTorqueRear: brakeForce * d.wheelRadius * (1 - bias),
    applyResponse: 14, response: 14, releaseResponse: 18, pedalCurveExponent: 1.1,
    handbrakeTorque: 3300, maxHandbrakeForce: 3300 / d.wheelRadius };
  c.parkingBrake = createRoadParkingBrakeConfig(c.brakes.handbrakeTorque);
  c.autoHold = createRoadAutoHoldConfig();
  c.startStop = { enabledByDefault: true, minimumStopDelay: 2, stopSpeedThreshold: .05, brakeThreshold: .27,
    restartThrottleThreshold: .08, restartBrakeReleaseThreshold: .08, restartDelay: .22 };
  c.aero = { ...c.aero, dragCoefficient: .32, frontalArea: 2.35, liftCoefficientFront: .015, liftCoefficientRear: -.025 };
  c.driverAids = { ...c.driverAids, absEnabled: true, ebdEnabled: true, tractionControlEnabled: true, stabilityControlEnabled: true };
  c.defaultDriveMode = 'NORMAL'; c.driveModeOrder = ['ECO', 'NORMAL', 'SPORT', 'SPORT_PLUS'];
  c.driveModes = {
    ECO: { throttleExponent: 1.35, throttleResponse: 3.3, steeringResponse: 3.8, steeringDamping: 10, shiftStrategy: shiftMap(false, true) },
    NORMAL: { throttleExponent: 1.12, throttleResponse: 4.2, steeringResponse: 4.2, steeringDamping: 11.5, shiftStrategy: normal },
    SPORT: { throttleExponent: .95, throttleResponse: 15, steeringResponse: 4.7, steeringDamping: 12, shiftStrategy: shiftMap(true) },
    SPORT_PLUS: { throttleExponent: .88, throttleResponse: 16, steeringResponse: 5, steeringDamping: 12.5, shiftStrategy: shiftMap(true) },
  };
  c.capabilities = { cruiseControl: true, tpms: true };
  return c;
}
