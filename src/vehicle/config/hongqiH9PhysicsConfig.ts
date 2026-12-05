import { HONGQI_H9_DIMENSIONS } from '../VehicleDimensions';
import { createLateralAssistConfig } from '../control/LateralAssistController';
import { VehicleControlPresets } from '../control/VehicleControlPresets';
import { calibrateTyres } from './TyreCalibration';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import { createRoadAutoHoldConfig, createRoadParkingBrakeConfig } from './VehiclePlatformConfig';
import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { FAMILY_CONVERTER_CONFIG } from './transmissionTestVehicleConfigs';
import type { AutomaticShiftConfig, VehiclePhysicsConfig } from './VehiclePhysicsConfig';

const radians = (degrees: number) => degrees * Math.PI / 180;
const shift = (up: number[], down: number[], kickdownThrottle: number, kickdownTargetRPM: number): AutomaticShiftConfig => ({
  map: [0, .2, .45, .7, .9, 1].map((throttle, i) => ({ throttle, upshiftRPM: up[i]!, downshiftRPM: down[i]! })),
  minimumUpshiftSpeeds: [2.5, 4.5, 7, 9.5, 12.5, 16, 19], hysteresisRPM: 160,
  minimumTimeInGear: 1.15, kickdownThrottle, kickdownTargetRPM, kickdownMaximumRPM: 5900,
  maximumAutomaticRPM: 6150, minimumPostShiftRPM: 850, liftHoldTime: 0, economicalShiftFactor: 1,
});

/** CA4GC20TD-38: 185 kW at 5500 rpm and 380 N·m at 1800–4000 rpm. */
export function createHongqiH9PhysicsConfig(): VehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig();
  const tankCapacityL = 62, defaultFuelL = tankCapacityL * .90, fuelDensity = .745;
  Object.assign(c, HONGQI_H9_DIMENSIONS, {
    mass: 1915 - defaultFuelL * fuelDensity, trackWidth: 1.631, frontWeightBias: .53, centerOfMassHeight: .53,
    enginePlacement: 'FRONT', yawInertia: 4240,
    drivetrainType: 'RWD', drivetrainLayout: 'RWD', frontTorqueSplit: 0, rearTorqueSplit: 1,
  });
  c.controlCalibration = VehicleControlPresets.luxuryExecutive;
  c.lateralAssist = createLateralAssistConfig();
  c.lateralAssist.lcc.enabled = false;
  c.fuel = { tankCapacityL, defaultFuelL, fuelDensity,
    peakThermalEfficiency: .34, referenceConsumptionLPer100km: 7.05 };
  c.engine = { ...c.engine, layout: 'INLINE', cylinderCount: 4, displacementL: 1.989,
    engineInertia: .42, idleRPM: 730, stallRPM: 410, torqueRipple: .010,
    soundProfile: 'full-bodied', partThrottleExponent: .78, throttleResponse: 2.95,
    throttleResponseRate: 2.95, throttleReleaseResponse: 6.5, engineFrictionTorque: 15,
    engineBrakingStrength: 57, engineBraking: 72, idleControlStrength: 83, idleControlMaxTorque: 83,
    idleControlBandRPM: 230, redlineWarningRPM: 5900, redlineRPM: 6250, revLimiterRPM: 6250, maxRPM: 6450,
    revHang: { ...c.engine.revHang!, enabled: false },
    ignitionSequence: { crankingDuration: .53, crankingRPM: 265, flareRPM: 1020, settlingDuration: .9, shutdownFriction: 28 },
    torqueCurve: [{ rpm: 730, torque: 120 }, { rpm: 1100, torque: 215 }, { rpm: 1450, torque: 310 },
      { rpm: 1800, torque: 380 }, { rpm: 4000, torque: 380 }, { rpm: 4800, torque: 356 },
      { rpm: 5500, torque: 321.2 }, { rpm: 5900, torque: 294 }, { rpm: 6250, torque: 265 }, { rpm: 6450, torque: 224 }],
    turbo: { enabled: true, inertia: .44, pressureGain: 1.24, maxPressureRatio: 2.08,
      turbineDriveStrength: 1.84, compressorLoadStrength: .17, friction: .16, wastegateGain: 5,
      baseTorqueCurve: [{ rpm: 730, torque: 103 }, { rpm: 1100, torque: 145 }, { rpm: 1450, torque: 188 },
        { rpm: 1800, torque: 218 }, { rpm: 4000, torque: 220 }, { rpm: 4800, torque: 207 },
        { rpm: 5500, torque: 194 }, { rpm: 5900, torque: 174 }, { rpm: 6250, torque: 154 }, { rpm: 6450, torque: 128 }] },
  };

  // ZF 8HP-family spread and representative axle ratio. Exact trim calibration is unpublished.
  const normal = shift([1550, 1800, 2450, 3500, 4900, 5850], [820, 900, 1120, 1580, 2150, 2580], .92, 4300);
  c.transmission = { ...c.transmission, type: 'TORQUE_CONVERTER_AT', supportsManualSelection: true,
    manualAutoUpshiftAtRedline: true, manualSelectionTimeout: 8,
    gearRatios: { 1: 5, 2: 3.2, 3: 2.143, 4: 1.72, 5: 1.314, 6: 1, 7: .822, 8: .64 },
    reverseRatio: -3.456, finalDrive: 3.15, finalDriveRatio: 3.15,
    efficiency: .91, drivetrainEfficiency: .91, shiftTime: .31, reverseLockoutSpeed: 1,
    automatic: { parkMaximumSpeed: .35, shiftTorqueFactor: .83, shiftStrategy: normal,
      converter: { ...FAMILY_CONVERTER_CONFIG, pumpTorqueCoefficient: .0085, maximumPumpTorque: 540,
        lockupCapacity: 550, lockupStiffness: 11.2, lockupApplyRate: .82, lockupReleaseRate: 4,
        lockupMinimumSpeed: 9, lockupMinimumSpeedRatio: .73, lockupMaximumThrottle: 1,
        backdriveCoupling: .43,
        torqueRatioCurve: [{ speedRatio: 0, torqueRatio: 2 }, { speedRatio: .5, torqueRatio: 1.45 },
          { speedRatio: .8, torqueRatio: 1.12 }, { speedRatio: 1, torqueRatio: 1 }] } },
  };
  const force = 19200, frontBrakeBias = .64;
  c.brakes = { ...c.brakes, pedalCurveExponent: 1.16, applyResponse: 10, response: 10,
    releaseResponse: 16, frontBrakeBias, maxBrakeForce: force,
    maxBrakeTorqueFront: force * c.wheelRadius * frontBrakeBias,
    maxBrakeTorqueRear: force * c.wheelRadius * (1 - frontBrakeBias),
    handbrakeTorque: 8050 * c.wheelRadius, maxHandbrakeForce: 8050 };
  c.steering = { ...c.steering, maxRoadWheelAngle: radians(34), maxSteeringAngle: radians(34),
    steeringRatio: 16.3, steeringWheelLock: radians(34 * 16.3 * 2), steeringResponse: 3.05,
    steeringDamping: 10.5, steeringReturnRate: 4.9, ackermannFactor: .92,
    returnProfile: { lowSpeedRate: .58, highSpeedRate: 4.9, speedReference: 13 },
    highSpeedReferenceSpeed: 20, highSpeedMinimumAuthority: .20 };
  // The rear trapezoidal-link axle uses the existing multi-link kinematics model.
  c.suspension = { ...c.suspension, rideHeight: .145, restLength: .366, bumpStopStiffness: 205000,
    springRateFront: 36500, springRateRear: 33900, unsprungMass: { front: 48, rear: 47 },
    damperCompressionFront: 2240, damperCompressionRear: 2100,
    damperReboundFront: 3350, damperReboundRear: 3175, suspensionTravel: .169,
    antiRollStiffnessFront: 14000, antiRollStiffnessRear: 11500, antiRollStiffness: 25500,
    kinematics: {
      front: { topology: 'DOUBLE_WISHBONE', staticCamber: -.010, camberGainPerMeter: -.37,
        staticToe: 0, bumpToeGainPerMeter: .008, antiDiveRatio: .16, antiSquatRatio: .05 },
      rear: { topology: 'MULTI_LINK', staticCamber: -.014, camberGainPerMeter: -.30,
        staticToe: .001, bumpToeGainPerMeter: .015, antiDiveRatio: 0, antiSquatRatio: .17 },
    } };
  c.tires = { ...calibrateTyres(c.tires, 'PREMIUM_TOURING'), wheelInertia: 1.87, rollingResistance: .0116,
    longitudinalGrip: 1.02, lateralGrip: 1.03, gripCoefficient: 1.02,
    corneringStiffnessFront: 100000, corneringStiffnessRear: 102000,
    verticalCompliance: { stiffness: 248000, damping: 2500, maximumCompression: .050 },
    thermalPressureFront: createTyreThermalPressureConfig(250, { thermalCapacity: 34000 }),
    thermalPressureRear: createTyreThermalPressureConfig(250, { thermalCapacity: 34000 }) };
  c.aero = { ...c.aero, dragCoefficient: .28, frontalArea: 2.32, liftCoefficientFront: .015, liftCoefficientRear: .012 };
  c.driverAids = { ...c.driverAids, absEnabled: true, ebdEnabled: true,
    tractionControlEnabled: true, stabilityControlEnabled: true };
  c.driveModes = {
    ECO: { throttleExponent: 1.28, throttleResponse: 2.3, steeringResponse: 2.9, steeringDamping: 10.3,
      shiftStrategy: shift([1320, 1520, 2030, 3000, 4200, 5700], [760, 850, 1000, 1270, 1770, 2200], .96, 4100) },
    NORMAL: { throttleExponent: 1, throttleResponse: 2.95, shiftStrategy: normal, steeringResponse: 3.05, steeringDamping: 10.5 },
    SPORT: { throttleExponent: .86, throttleResponse: 3.9, steeringResponse: 3.45, steeringDamping: 11.3,
      shiftStrategy: { ...shift([2150, 2660, 3750, 4850, 5650, 6100], [1100, 1300, 1690, 2220, 2730, 3020], .88, 4700), liftHoldTime: 1.25 } },
    SNOW: { throttleExponent: 1.55, throttleResponse: 1.85, steeringResponse: 2.75, steeringDamping: 11.1,
      shiftStrategy: shift([1300, 1450, 1800, 2350, 3400, 4900], [730, 820, 930, 1100, 1500, 1950], 1, 3400),
      tcs: { slipThresholdMultiplier: .84, maximumTorqueReduction: .98, response: 9, recoveryResponse: 1.8 } },
  };
  c.driveModeOrder = ['NORMAL', 'ECO', 'SPORT', 'SNOW'];
  c.frontDiff = { type: 'open' };
  c.rearDiff = { type: 'open' };
  c.parkingBrake = createRoadParkingBrakeConfig(c.brakes.handbrakeTorque);
  c.autoHold = createRoadAutoHoldConfig();
  // Crank-equivalent approximation of the 48 V starter-generator and battery.
  c.mildHybrid = {
    battery: { usableCapacityKWh: .45, defaultSOC: .65, nominalVoltage: 48, internalResistance: .013,
      maxDischargeCurrent: 290, maxChargeCurrent: 210, maxAssistPower: 10500, maxRegenPower: 8500 },
    motor: { maxDriveTorque: 63, maxDrivePower: 10500, continuousPower: 4500,
      maxRPM: 6600, rotationalInertia: .010, driveResponseRate: 20, motoringEfficiency: .88,
      maxRegenTorque: 36, maxRegenPower: 8500, regenEfficiency: .84,
      efficiencyMap: { lightLoadPenalty: .04, highLoadPenalty: .05, highSpeedPenalty: .026 } },
    restartTorque: 63, burstDuration: 4, recoveryTime: 8, liftOffTorque: 7, brakeRegenTorque: 24,
    modeAssist: { ECO: .7, NORMAL: .86, SPORT: 1, SNOW: .48 },
  };
  c.startStop = { enabledByDefault: false, minimumStopDelay: 1.9, stopSpeedThreshold: .06,
    brakeThreshold: .25, restartThrottleThreshold: .1, restartBrakeReleaseThreshold: .08, restartDelay: .19 };
  c.capabilities = { ...c.capabilities, tpms: true };
  return c;
}
