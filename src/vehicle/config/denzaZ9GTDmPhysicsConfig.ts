import type { VehicleDimensions } from '../VehicleDimensions';
import { createDefaultVehiclePhysicsConfig } from './defaultVehiclePhysicsConfig';
import { createExecutiveSedanPhysicsConfig } from './executiveSedanPhysicsConfig';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import { createLateralAssistConfig } from '../control/LateralAssistController';
import { VehicleControlPresets } from '../control/VehicleControlPresets';
import { createRoadParkingBrakeConfig, createRoadAutoHoldConfig } from './VehiclePlatformConfig';
import type { EhsHybridVehiclePhysicsConfig } from './EhsHybridConfig';

const rad = (degrees: number): number => degrees * Math.PI / 180;

/**
 * China MY2026 Denza Z9GT DM 2.0T 401km 易三方闪充尊荣型 (30.98万元).
 * Published OEM anchors:
 * - Dimensions: 5195 x 1990 x 1490 mm, wheelbase 3125 mm, track 1710 / 1715 mm
 * - Tyres (尊荣型): 255/45 R20 front & rear (loaded radius ~0.369 m)
 * - Curb mass: 2810 kg (incl. 50 L fuel tank)
 * - Engine: BYD479ZQA 2.0T Miller-cycle I4, 152 kW / 325 N·m
 * - e³ Tri-Motor: Front P3 200 kW / 315 N·m + Dual Rear P4 2×220 kW (440 kW) / 2×360 N·m (720 N·m)
 * - Battery: 63.8 kWh 2nd-gen Blade LFP, CLTC EV 401 km / combined 1301 km, Megawatt/Flash Charge
 * - Performance: 0-100 km/h 3.6 s, Vmax 230 km/h
 * - Chassis: DiSus-A dual-chamber air suspension + CDC, ±10° rear-wheel steering (4.62 m radius), active spoiler
 * Undisclosed gearing, thermal capacities and suspension damper maps are engineering estimates.
 */
export const DENZA_Z9GT_DM_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.195,
  width: 1.990,
  height: 1.490,
  wheelBase: 3.125,
  frontTrackWidth: 1.710,
  rearTrackWidth: 1.715,
  wheelRadius: 0.369,
  wheelWidth: 0.255,
});

export function createDenzaZ9GTDmPhysicsConfig(): EhsHybridVehiclePhysicsConfig {
  const c = createDefaultVehiclePhysicsConfig();
  const controls = createExecutiveSedanPhysicsConfig();
  delete c.hybrid;
  delete c.mildHybrid;
  delete c.startStop;

  const rideHeight = 0.145;
  const frontBrakeBias = 0.64;
  const maxBrakeForce = 33500;

  Object.assign(c, DENZA_Z9GT_DM_DIMENSIONS, {
    mass: 2810 - 50 * 0.745,
    trackWidth: (DENZA_Z9GT_DM_DIMENSIONS.frontTrackWidth + DENZA_Z9GT_DM_DIMENSIONS.rearTrackWidth) * 0.5,
    frontWeightBias: 0.495,
    centerOfMassHeight: 0.485,
    yawInertia: 5350,
    drivetrainType: 'AWD',
    drivetrainLayout: 'AWD',
    frontTorqueSplit: 0.36,
    rearTorqueSplit: 0.64,
    awd: { mode: 'full-time', accelerationRearTorqueSplit: 0.64, maximumRearTorqueSplit: 0.85, response: 9 },
    layoutCalibrationNote:
      'Denza e³ (易三方) tri-motor AWD PHEV: front 2.0T EHS P1/P3 + rear dual independent PMSM (P4 2×220 kW); 2810 kg curb mass (base excludes 50 L fuel).',
  });

  c.frontDiff = { type: 'open' };
  c.rearDiff = {
    type: 'lsd',
    preload: 65,
    lockStrength: 0.45,
    coastLockStrength: 0.25,
    torqueBiasRatio: 2.2,
    speedDifferenceSensitivity: 2.0,
    response: 12,
  };
  c.controlCalibration = VehicleControlPresets.performanceEV;
  c.lateralAssist = createLateralAssistConfig();
  c.capabilities = {
    cruiseControl: true,
    advancedInstrument: true,
    navigation: true,
    laneDisplay: true,
    parkingRadar: true,
    parking360: true,
    tpms: true,
    driveModes: true,
  };

  // OEM 2026 Z9GT DM drive modes: ECO / COMFORT (NORMAL) / SPORT / SNOW
  c.driveModes = {
    ECO: {
      throttleExponent: 1.35,
      throttleResponse: 8.0,
      steeringResponse: 4.3,
      steeringDamping: 12.2,
      tcs: { slipThresholdMultiplier: 1.12, maximumTorqueReduction: 0.95, response: 12, recoveryResponse: 2.5 },
    },
    NORMAL: {
      throttleExponent: 1.12,
      throttleResponse: 11.5,
      steeringResponse: 4.8,
      steeringDamping: 13.0,
      tcs: { slipThresholdMultiplier: 1.18, maximumTorqueReduction: 0.95, response: 14, recoveryResponse: 3.2 },
    },
    SPORT: {
      throttleExponent: 0.92,
      throttleResponse: 16.5,
      steeringResponse: 5.5,
      steeringDamping: 14.4,
      tcs: { slipThresholdMultiplier: 1.32, maximumTorqueReduction: 0.90, response: 16, recoveryResponse: 4.2 },
    },
    SNOW: {
      throttleExponent: 1.55,
      throttleResponse: 5.5,
      steeringResponse: 4.0,
      steeringDamping: 12.8,
      tcs: { slipThresholdMultiplier: 1.02, maximumTorqueReduction: 0.96, response: 18, recoveryResponse: 1.8 },
      esc: { yawErrorThreshold: 0.10, sideslipThreshold: 0.075, response: 12.0 },
    },
  };
  c.driveModeOrder = ['ECO', 'NORMAL', 'SPORT', 'SNOW'];
  c.defaultDriveMode = 'NORMAL';

  c.parkingBrake = createRoadParkingBrakeConfig(5200);
  c.autoHold = createRoadAutoHoldConfig();
  c.cruiseControl = { ...controls.cruiseControl! };
  c.driverAids = {
    ...c.driverAids,
    absEnabled: true,
    ebdEnabled: true,
    tractionControlEnabled: true,
    stabilityControlEnabled: true,
    tcs: { slipThresholdMultiplier: 1.18, maximumTorqueReduction: 0.95, response: 16, recoveryResponse: 3.5 },
    esc: { yawErrorThreshold: 0.12, sideslipThreshold: 0.08, response: 11.5, minimumSpeed: 4 },
  };
  c.safety = { ...c.safety, maxForwardSpeed: 235 / 3.6 };

  c.fuel = {
    tankCapacityL: 50,
    defaultFuelL: 50,
    fuelDensity: 0.745,
    peakThermalEfficiency: 0.415,
    referenceConsumptionLPer100km: 5.6,
  };

  // BYD479ZQA 2.0T Miller-cycle turbocharged inline-4: 152 kW @ 5200 rpm, 325 N·m @ 1800-4500 rpm
  c.engine = {
    ...c.engine,
    cylinderCount: 4,
    layout: 'INLINE',
    displacementL: 1.998,
    ratedNetPowerW: 152000,
    torqueCurveIsNet: true,
    idleRPM: 1000,
    stallRPM: 400,
    redlineRPM: 6200,
    redlineWarningRPM: 5900,
    revLimiterRPM: 6200,
    maxRPM: 6500,
    engineInertia: 0.25,
    engineFrictionTorque: 12,
    engineBrakingStrength: 22,
    engineBraking: 30,
    throttleResponse: 11,
    throttleResponseRate: 11,
    throttleReleaseResponse: 14,
    torqueRipple: 0.007,
    partThrottleExponent: 1,
    revHang: undefined,
    turbo: {
      enabled: true,
      inertia: 0.42,
      pressureGain: 1.05,
      maxPressureRatio: 2.15,
      turbineDriveStrength: 1.9,
      compressorLoadStrength: 0.85,
      friction: 0.55,
      wastegateGain: 3.5,
      baseTorqueCurve: [
        { rpm: 800, torque: 115 },
        { rpm: 1400, torque: 175 },
        { rpm: 1800, torque: 205 },
        { rpm: 3000, torque: 215 },
        { rpm: 4200, torque: 212 },
        { rpm: 5000, torque: 195 },
        { rpm: 5500, torque: 178 },
        { rpm: 6200, torque: 155 },
        { rpm: 6500, torque: 135 },
      ],
    },
    ignitionSequence: {
      crankingDuration: 0.42,
      crankingRPM: 880,
      flareRPM: 1320,
      settlingDuration: 0.32,
      shutdownFriction: 34,
    },
    thermal: {
      initialTemperatureC: 30,
      heatCapacityJPerK: 175000,
      heatFraction: 0.39,
      coolingWPerK: 520,
      airflowCoolingWPerKPerMps: 15,
      derateStartC: 112,
      derateEndC: 135,
      minimumTorqueFactor: 0.5,
    },
    torqueCurve: [
      { rpm: 800, torque: 165 },
      { rpm: 1400, torque: 265 },
      { rpm: 1800, torque: 325 },
      { rpm: 3000, torque: 325 },
      { rpm: 4200, torque: 325 },
      { rpm: 5000, torque: 290 },
      { rpm: 5500, torque: 264 },
      { rpm: 6200, torque: 228 },
      { rpm: 6500, torque: 195 },
    ],
  };

  // Legacy structural metadata only; EhsTransmission owns actual fixed paths.
  c.transmission = {
    ...c.transmission,
    type: 'CVT',
    supportsManualSelection: false,
    gearRatios: {},
    finalDrive: 1,
    finalDriveRatio: 1,
    reverseRatio: -1,
  };

  c.aero = {
    dragCoefficient: 0.228,
    frontalArea: 2.48,
    airDensity: 1.225,
    liftCoefficientFront: -0.006,
    liftCoefficientRear: -0.018,
    // Standard active electric rear spoiler (linked to speed & DiSus-A)
    activeSpoiler: {
      deploySpeed: 90 / 3.6,
      retractSpeed: 70 / 3.6,
      responseRate: 2.6,
      dragCoefficientDelta: 0.008,
      rearLiftCoefficientDelta: -0.055,
    },
  };

  c.brakes = {
    ...c.brakes,
    maxBrakeForce,
    frontBrakeBias,
    maxBrakeTorqueFront: maxBrakeForce * DENZA_Z9GT_DM_DIMENSIONS.wheelRadius * frontBrakeBias,
    maxBrakeTorqueRear: maxBrakeForce * DENZA_Z9GT_DM_DIMENSIONS.wheelRadius * (1 - frontBrakeBias),
    pedalCurveExponent: 1.18,
    response: 13.5,
    applyResponse: 13.5,
    releaseResponse: 20,
  };

  // e³ ±10° active rear-wheel steering -> 4.62 m low-speed turning radius + highway stability
  c.steering = {
    ...c.steering,
    maxRoadWheelAngle: rad(35),
    maxSteeringAngle: rad(35),
    steeringRatio: 12.6,
    steeringWheelLock: rad(880),
    steeringResponse: 4.8,
    steeringDamping: 13.0,
    steeringReturnRate: 5.5,
    returnProfile: { lowSpeedRate: 0.58, highSpeedRate: 1.5, speedReference: 15 },
    highSpeedReferenceSpeed: 20,
    highSpeedMinimumAuthority: 0.18,
    ackermannFactor: 0.90,
    rearAxle: {
      maximumAngle: rad(10),
      lowSpeedRatio: -0.32,
      highSpeedRatio: 0.14,
      transitionStartSpeed: 10,
      transitionEndSpeed: 22,
      response: 7.5,
    },
  };

  // 255/45 R20 GT touring/performance tyres (270/280 kPa nominal)
  c.tires = {
    ...c.tires,
    rollingResistance: 0.0098,
    longitudinalGrip: 1.09,
    lateralGrip: 1.07,
    gripCoefficient: 1.07,
    wheelInertia: 2.25,
    corneringStiffnessFront: 122000,
    corneringStiffnessRear: 134000,
    camberStiffness: 1180,
    peakSlipRatio: 0.105,
    peakSlipAngle: 0.125,
    gripFalloff: 0.27,
    loadSensitivity: 0.055,
    verticalCompliance: { stiffness: 278000, damping: 2700, maximumCompression: 0.056 },
    thermalPressureFront: createTyreThermalPressureConfig(270, { thermalCapacity: 38000, heatingEfficiency: 0.65 }),
    thermalPressureRear: createTyreThermalPressureConfig(280, { thermalCapacity: 39000, heatingEfficiency: 0.65 }),
  };

  // DiSus-A (云辇-A) dual-chamber air suspension + CDC adaptive damping
  c.suspension = {
    ...c.suspension,
    rideHeight,
    restLength: 0.375,
    suspensionTravel: 0.175,
    springRateFront: 49500,
    springRateRear: 53500,
    unsprungMass: { front: 56, rear: 60 },
    damperCompressionFront: 2750,
    damperCompressionRear: 2950,
    damperReboundFront: 4300,
    damperReboundRear: 4650,
    antiRollStiffnessFront: 32500,
    antiRollStiffnessRear: 27500,
    antiRollStiffness: 60000,
    bumpStopStiffness: 295000,
    adaptiveDamping: {
      responseRate: 3.0,
      modeMultipliers: { ECO: 0.92, NORMAL: 0.98, SPORT: 1.32, SNOW: 0.88 },
    },
    airSuspension: {
      nominalRideHeight: rideHeight,
      minimumOffset: -0.030,
      maximumOffset: 0.035,
      adjustmentRate: 0.010,
      modeOffsets: { ECO: -0.005, NORMAL: 0, SPORT: -0.020, SNOW: 0.020 },
      highSpeedLowering: { activateSpeed: 110 / 3.6, restoreSpeed: 85 / 3.6, delay: 4.5, offset: -0.015 },
    },
    kinematics: {
      front: {
        topology: 'DOUBLE_WISHBONE',
        staticCamber: -0.012,
        camberGainPerMeter: -0.38,
        staticToe: 0,
        bumpToeGainPerMeter: 0.006,
        antiDiveRatio: 0.22,
        antiSquatRatio: 0,
      },
      rear: {
        topology: 'MULTI_LINK',
        staticCamber: -0.018,
        camberGainPerMeter: -0.34,
        staticToe: 0.0012,
        bumpToeGainPerMeter: 0.012,
        antiDiveRatio: 0,
        antiSquatRatio: 0.22,
      },
    },
  };

  const frontMotorThermal = {
    thermalCapacity: 58000,
    coolingRate: 95,
    airflowCooling: 2.0,
    derateStartTemperature: 96,
    criticalTemperature: 145,
    minimumCapability: 0.15,
    initialTemperatureOffset: 3,
  };
  const rearMotorThermal = {
    thermalCapacity: 110000,
    coolingRate: 165,
    airflowCooling: 3.2,
    derateStartTemperature: 98,
    criticalTemperature: 148,
    minimumCapability: 0.15,
    initialTemperatureOffset: 3,
  };

  return {
    ...c,
    ehs: {
      defaultMode: 'HEV',
      energyModeOrder: ['EV', 'HEV', 'HOLD'],
      referenceConsumptionKWhPer100km: 15.9,
      inverterEfficiency: 0.982,
      busEfficiency: 0.992,
      auxiliaryPower: 750,
      driveModeStrategy: {
        ECO: {
          accelerationScale: 0.72,
          torqueResponse: 6.0,
          fullPowerPedalStart: 0.88,
          liftRegenScale: 1.25,
          engineStartPowerScale: 1.25,
          engineStopPowerScale: 1.15,
          evPowerThresholdScale: 1.15,
          seriesRpmScale: 0.92,
          parallelLoadMin: 0.30,
          rearTorqueShare: 0.56,
        },
        NORMAL: {
          accelerationScale: 0.94,
          torqueResponse: 9.5,
          fullPowerPedalStart: 0.82,
          liftRegenScale: 1.0,
          engineStartPowerScale: 1.0,
          engineStopPowerScale: 1.0,
          evPowerThresholdScale: 1.0,
          seriesRpmScale: 1.0,
          parallelLoadMin: 0.32,
          rearTorqueShare: 0.62,
        },
        SPORT: {
          accelerationScale: 1.18,
          torqueResponse: 15.5,
          fullPowerPedalStart: 0.68,
          liftRegenScale: 0.82,
          engineStartPowerScale: 0.62,
          engineStopPowerScale: 0.72,
          evPowerThresholdScale: 0.86,
          assistThrottleThreshold: 0.38,
          seriesRpmScale: 1.14,
          parallelLoadMin: 0.24,
          rearTorqueShare: 0.68,
        },
        SNOW: {
          accelerationScale: 0.60,
          torqueResponse: 4.0,
          fullPowerPedalStart: 0.95,
          maximumDemandScale: 0.68,
          liftRegenScale: 0.42,
          engineStartPowerScale: 1.08,
          engineStopPowerScale: 1.05,
          evPowerThresholdScale: 1.05,
          seriesRpmScale: 0.95,
          parallelLoadMin: 0.38,
          rearTorqueShare: 0.50,
        },
      },
      engineCooling: { thermostatStartC: 78, thermostatFullC: 94, bypassWPerK: 16 },
      // 63.8 kWh 2nd-gen Blade Battery (LFP) with 1000V-class Flash Charge (10-70% ~5 min, 10-97% ~9 min)
      battery: {
        usableCapacityKWh: 63.8,
        grossEnergyKWh: 63.8,
        defaultStateOfCharge: 0.85,
        nominalVoltage: 800,
        maxDischargePower: 680000,
        maxChargePower: 520000,
        dischargeEfficiency: 0.986,
        chargeEfficiency: 0.982,
        lowSOCStart: 0.12,
        lowSOCEnd: 0,
        highSOCRegenStart: 0.92,
        highSOCRegenEnd: 1,
        electrical: { internalResistance: 0.036, maxDischargeCurrent: 950, maxChargeCurrent: 720 },
        coldDischargeFullTemperature: 10,
        coldDischargeZeroTemperature: -30,
        coldChargeFullTemperature: 15,
        coldChargeZeroTemperature: -30,
        thermal: {
          thermalCapacity: 680000,
          coolingRate: 180,
          airflowCooling: 3.4,
          derateStartTemperature: 50,
          criticalTemperature: 68,
          minimumCapability: 0.20,
          initialTemperatureOffset: 2,
        },
      },
      charging: { acPower: 11000, dcPower: 520000, acEfficiency: 0.93, dcEfficiency: 0.96 },
      // P1 crank generator
      p1: {
        maxDriveTorque: 130,
        maxDrivePower: 25000,
        maxRegenTorque: 280,
        maxRegenPower: 145000,
        maxRPM: 10000,
        rotationalInertia: 0.032,
        driveResponseRate: 18,
        motoringEfficiency: 0.92,
        regenEfficiency: 0.95,
        continuousPower: 90000,
        copperLossAtMaxTorque: 520,
        thermal: { ...frontMotorThermal, thermalCapacity: 36000 },
        efficiencyMap: { lightLoadPenalty: 0.016, highLoadPenalty: 0.014, highSpeedPenalty: 0.011 },
      },
      // Front P3 PMSM: 200 kW / 315 N·m
      p3: {
        maxDriveTorque: 315,
        maxDrivePower: 200000,
        continuousPower: 110000,
        nominalVoltage: 800,
        maxRPM: 18500,
        baseSpeedRPM: (200000 / 315) * 30 / Math.PI,
        highSpeedRollOffRPM: 16200,
        rotationalInertia: 0.028,
        driveResponseRate: 16,
        motoringEfficiency: 0.968,
        regenEfficiency: 0.94,
        maxRegenTorque: 210,
        maxRegenPower: 120000,
        copperLossAtMaxTorque: 1950,
        thermal: frontMotorThermal,
        efficiencyMap: { lightLoadPenalty: 0.015, highLoadPenalty: 0.016, highSpeedPenalty: 0.011 },
      },
      reduction: {
        ratio: 9.6,
        efficiency: 0.975,
        reverseSpeedLimit: 9,
        parkMaximumSpeed: 0.4,
        directionLockoutSpeed: 1.2,
        creepEnabled: true,
        creepTorque: 14,
        creepSpeed: 1.6,
      },
      // Rear e³ Dual Independent PMSM (2 × 220 kW / 2 × 360 N·m = 440 kW / 720 N·m combined rear axle)
      rearDrive: {
        rearTorqueShare: 0.62,
        motor: {
          maxDriveTorque: 720,
          maxDrivePower: 440000,
          continuousPower: 240000,
          nominalVoltage: 800,
          maxRPM: 18500,
          baseSpeedRPM: (440000 / 720) * 30 / Math.PI,
          highSpeedRollOffRPM: 16200,
          rotationalInertia: 0.052,
          driveResponseRate: 20,
          motoringEfficiency: 0.972,
          regenEfficiency: 0.945,
          maxRegenTorque: 380,
          maxRegenPower: 240000,
          copperLossAtMaxTorque: 3200,
          thermal: rearMotorThermal,
          efficiencyMap: { lightLoadPenalty: 0.014, highLoadPenalty: 0.016, highSpeedPenalty: 0.010 },
        },
        reduction: {
          ratio: 9.6,
          efficiency: 0.976,
          reverseSpeedLimit: 9,
          parkMaximumSpeed: 0.4,
          directionLockoutSpeed: 1.2,
          creepEnabled: false,
          creepTorque: 0,
          creepSpeed: 1.6,
        },
      },
      directDrive: {
        ratio: 3.10,
        efficiency: 0.975,
        capacityNm: 340,
        referenceTorqueNm: 325,
        couplingStiffness: 260,
        engagementSeconds: 0.55,
        synchronizationRPM: 95,
        minimumRPM: 1550,
        maximumRPM: 5300,
      },
      control: {
        holdSOC: 0.55,
        minimumSOC: 0.20,
        restartSOC: 0.26,
        startPowerW: 165000,
        stopPowerW: 110000,
        minimumRunSeconds: 14,
        minimumOffSeconds: 5,
        pathDwellSeconds: 2,
        generationReserveW: 36000,
        efficientLoad: 0.80,
        acceleration: 8.6,
        torqueResponse: 10.5,
        liftRegenWheelNm: 260,
        regenMinimumSpeed: 0.25,
        regenFullSpeed: 2.8,
        efficientRPM: [
          { powerW: 0, rpm: 1600 },
          { powerW: 32000, rpm: 2100 },
          { powerW: 64000, rpm: 2800 },
          { powerW: 96000, rpm: 3700 },
          { powerW: 128000, rpm: 4700 },
          { powerW: 152000, rpm: 5500 },
        ],
      },
    },
  };
}
