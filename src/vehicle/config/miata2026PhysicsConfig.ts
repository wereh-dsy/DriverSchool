import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { MIATA_2026_DIMENSIONS as d } from '../VehicleDimensions';
import { calibrateTyres } from './TyreCalibration';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import type { VehiclePhysicsConfig } from './VehiclePhysicsConfig';

/** US 2026 ND Club soft top, standard 17-inch wheels, no Brembo/BBS/Recaro pack.
 * OEM anchors and explicit estimates are documented in docs/MIATA_2026.md.
 * 53:47 follows the current 2026 US specification (not older ND data).
 * Rates, CG/inertia, curve shoulders, LSD and Cd are engineering estimates. */
export function createMiata2026PhysicsConfig(): VehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig(), rad = Math.PI / 180;
  Object.assign(c, d, { mass: 2366 * .45359237 - 34 * .745, trackWidth: d.frontTrackWidth,
    frontWeightBias: .53, centerOfMassHeight: .435, yawInertia: 1120,
    enginePlacement: 'FRONT', drivetrainType: 'RWD', drivetrainLayout: 'RWD',
    frontTorqueSplit: 0, rearTorqueSplit: 1, differentialType: 'lsd' });
  c.fuel = { tankCapacityL: 45, defaultFuelL: 34, fuelDensity: .745,
    peakThermalEfficiency: .34, referenceConsumptionLPer100km: 8.1 };
  c.engine = { ...c.engine, layout: 'INLINE', cylinderCount: 4, displacementL: 1.998,
    turbo: undefined, torqueCurveIsNet: true, ratedNetPowerW: 181 * 745.699872,
    idleRPM: 800, stallRPM: 450, engineInertia: .19, torqueRipple: .018,
    idleControlStrength: 48, idleControlMaxTorque: 48, idleControlBandRPM: 240,
    engineFrictionTorque: 12, engineBrakingStrength: 43, engineBraking: 55,
    throttleResponse: 5.5, throttleResponseRate: 5.5, throttleReleaseResponse: 10,
    partThrottleExponent: 1.05, redlineWarningRPM: 7000, redlineRPM: 7500,
    revLimiterRPM: 7500, maxRPM: 7750, revLimiterType: 'hard',
    revHang: { enabled: true, holdTime: .035, decayTime: .11, strength: .25 },
    ignitionSequence: { crankingDuration: .55, crankingRPM: 260, flareRPM: 1450,
      settlingDuration: 1.2, shutdownFriction: 24 },
    shiftRecommendation: { ...c.engine.shiftRecommendation, lightLoadRPM: 2400, highLoadRPM: 6900 },
    torqueCurve: [ { rpm: 800, torque: 85 }, { rpm: 1500, torque: 127 },
      { rpm: 2500, torque: 171 }, { rpm: 3200, torque: 190 }, { rpm: 4000, torque: 205 },
      { rpm: 5000, torque: 201 }, { rpm: 6000, torque: 196 },
      { rpm: 7000, torque: 181 * 745.699872 / (7000 * Math.PI / 30) },
      { rpm: 7500, torque: 169 }, { rpm: 7750, torque: 140 } ] };
  c.transmission = { ...c.transmission, type: 'MANUAL',
    gearRatios: { 1: 5.087, 2: 2.991, 3: 2.035, 4: 1.594, 5: 1.286, 6: 1 },
    reverseRatio: -4.696, finalDrive: 2.866, finalDriveRatio: 2.866,
    efficiency: .92, drivetrainEfficiency: .92, shiftTime: .13,
    drivetrainLash: { reversalTime: .055, torqueDeadzone: 3 } };
  c.clutch = { ...c.clutch, maxClutchTorque: 290, maxTorque: 290,
    bitePointStart: .86, bitePointEnd: .14, engagementCurveExponent: 1.35,
    torqueCapacityExponent: 1.4, couplingStiffness: 12, engagementRate: 3.0, disengagementRate: 12 };
  c.autoClutch = { ...c.autoClutch, gearChangeDelay: .15, launchFullyEngagedSpeed: 4.5 };
  c.frontDiff = { type: 'open' };
  c.rearDiff = { type: 'lsd', preload: 24, lockStrength: .16, torqueBiasRatio: 2.3,
    speedDifferenceSensitivity: .22, response: 12, coastLockStrength: .24 };
  c.steering = { ...c.steering, maxRoadWheelAngle: 31 * rad, maxSteeringAngle: 31 * rad,
    steeringRatio: 14.5, steeringWheelLock: 31 * 14.5 * 2 * rad,
    steeringResponse: 5, steeringDamping: 12, steeringReturnRate: 5.5,
    highSpeedReferenceSpeed: 22, highSpeedMinimumAuthority: .24, ackermannFactor: .9 };
  c.suspension = { ...c.suspension, rideHeight: .135, restLength: .29, suspensionTravel: .145,
    springRateFront: 24000, springRateRear: 21000, damperCompressionFront: 1800,
    damperCompressionRear: 1600, damperReboundFront: 2800, damperReboundRear: 2500,
    antiRollStiffnessFront: 10500, antiRollStiffnessRear: 6500, antiRollStiffness: 17000,
    unsprungMass: { front: 31, rear: 30 }, kinematics: {
      front: { topology: 'DOUBLE_WISHBONE', staticCamber: -.7 * rad, camberGainPerMeter: -.65,
        staticToe: 0, bumpToeGainPerMeter: .003, antiDiveRatio: .14, antiSquatRatio: 0 },
      rear: { topology: 'MULTI_LINK', staticCamber: -1.1 * rad, camberGainPerMeter: -.55,
        staticToe: .0015, bumpToeGainPerMeter: .005, antiDiveRatio: 0, antiSquatRatio: .14 } } };
  c.tires = { ...calibrateTyres(c.tires, 'SPORT_TOURING'), wheelInertia: .92,
    corneringStiffnessFront: 61000, corneringStiffnessRear: 64000, loadSensitivity: .07,
    thermalPressureFront: createTyreThermalPressureConfig(200),
    thermalPressureRear: createTyreThermalPressureConfig(200) };
  c.brakes = { ...c.brakes, maxBrakeForce: 12200, frontBrakeBias: .64,
    maxBrakeTorqueFront: 12200 * .64 * d.wheelRadius, maxBrakeTorqueRear: 12200 * .36 * d.wheelRadius,
    pedalCurveExponent: 1.15, applyResponse: 14, response: 14,
    handbrakeTorque: 1550, maxHandbrakeForce: 1550 / d.wheelRadius };
  c.aero = { ...c.aero, dragCoefficient: .34, frontalArea: 1.84,
    liftCoefficientFront: .035, liftCoefficientRear: .045,
    manualSoftTop: { cycleSeconds: 5.5, maximumOperatingSpeed: .25, maximumOpeningRain: .35, openDragDelta: .035, closedHeight: 1.235, stowedHeight: 1.11, raisedClearanceHeight: 2.10 } };
  c.driverAids = { ...c.driverAids, absEnabled: true, tractionControlEnabled: true, stabilityControlEnabled: true };
  c.driveModes = undefined; c.driveModeOrder = undefined; c.defaultDriveMode = undefined;
  c.parkingBrake = undefined; c.autoHold = undefined; c.startStop = undefined;
  c.capabilities = { cruiseControl: true, tpms: true };
  return c;
}
