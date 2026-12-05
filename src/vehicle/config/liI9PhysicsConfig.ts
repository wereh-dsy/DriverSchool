import { LI_I9_DIMENSIONS as dimensions } from '../VehicleDimensions';
import type { ElectricMotorConfig, ElectricVehiclePhysicsConfig } from './ElectricVehiclePhysicsConfig';
import { createTeslaModel3PhysicsConfig } from './teslaModel3PhysicsConfig';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';

const rad = (degrees: number): number => degrees * Math.PI / 180;

/**
 * China 2026 Home, 21-inch trim. Published dimensions, motor ratings, battery
 * energy and Cd anchor the configuration. Usable energy, voltages under load,
 * gearing, suspension and steering maps are simulator estimates.
 * https://ir.lixiang.com/zh-hans/news-releases/news-release-details/li-auto-inc-launches-li-i9-pioneering-flagship-family-suv/
 * https://manuals.lixiang.com/zh-cn/W1012026HOME/20260902090112/67b4931f3-004.html
 * https://www.autohome.com.cn/news/202609/1317209.html
 * https://www.ithome.com/0/975/220.htm
 * https://detail.zol.com.cn/2172/2171864/param.shtml
 */
export function createLiI9PhysicsConfig(): ElectricVehiclePhysicsConfig {
  const base = createTeslaModel3PhysicsConfig();
  const rear: ElectricMotorConfig = {
    ...base.motor, nominalVoltage: 800, maxDriveTorque: 425, maxDrivePower: 250000,
    baseSpeedRPM: 250000 / 425 * 30 / Math.PI, maxRPM: 14450, highSpeedRollOffRPM: 13220,
    driveResponseRate: 12, rotationalInertia: .035, continuousPower: 145000, maxRegenTorque: 235, maxRegenPower: 105000,
    thermal: { ...base.motor.thermal!, thermalCapacity: 52000, coolingRate: 59 },
  };
  const front: ElectricMotorConfig = {
    ...rear, maxDriveTorque: 235, maxDrivePower: 150000, baseSpeedRPM: 150000 / 235 * 30 / Math.PI,
    rotationalInertia: .027, continuousPower: 82000, maxRegenTorque: 130, maxRegenPower: 54000,
    motoringEfficiency: .94, regenEfficiency: .88, copperLossAtMaxTorque: 2750,
    efficiencyMap: { lightLoadPenalty: .044, highLoadPenalty: .023, highSpeedPenalty: .015 },
    thermal: { ...base.motor.thermal!, thermalCapacity: 37000, coolingRate: 44 },
  };
  const reduction = { ...base.fixedReduction, ratio: 10 };
  const inverter = base.driveUnits![0]!.inverter;
  const frontBrakeBias = .63, brakeForce = 30000;
  const rideHeight = .185;

  return {
    ...base, ...dimensions, mass: 2745, trackWidth: dimensions.frontTrackWidth,
    frontWeightBias: .49, centerOfMassHeight: .575, yawInertia: 5280,
    layoutCalibrationNote: 'Underfloor battery, front induction and rear permanent-magnet motors. Static axle mass distribution is estimated.',
    drivetrainType: 'AWD', drivetrainLayout: 'AWD', frontTorqueSplit: .36, rearTorqueSplit: .64,
    awd: { mode: 'full-time', accelerationRearTorqueSplit: .64, maximumRearTorqueSplit: .88, response: 7 },
    battery: {
      ...base.battery, grossEnergyKWh: 101, usableCapacityKWh: 98, nominalVoltage: 800,
      maxDischargePower: 456000, maxChargePower: 150000,
      electrical: { internalResistance: .06, maxDischargeCurrent: 650, maxChargeCurrent: 220 },
      thermal: { ...base.battery.thermal!, thermalCapacity: 795000, coolingRate: 104, airflowCooling: 2.2 },
    },
    motor: rear, fixedReduction: reduction, normalSystemPower: 400000, auxiliaryPower: 690,
    defaultDriveMode: 'NORMAL', driveModeOrder: ['NORMAL', 'SPORT'],
    driveModes: {
      NORMAL: { throttleExponent: 1.17, throttleResponse: 5, steeringResponse: 4.6, steeringDamping: 12.5 },
      SPORT: { throttleExponent: 1, throttleResponse: 6.1, steeringResponse: 5.1, steeringDamping: 13.4 },
    },
    driveUnits: [
      { axle: 'front', motor: front, transmission: { ...reduction }, inverter: { ...inverter, maxPower: 180000 } },
      { axle: 'rear', motor: rear, transmission: reduction, inverter: { ...inverter, maxPower: 288000 } },
    ],
    regen: { ...base.regen, maximumLiftOffDeceleration: 2.15, referenceConsumptionKWhPer100km: 15.1 },
    brakes: {
      ...base.brakes, maxBrakeForce: brakeForce, frontBrakeBias,
      maxBrakeTorqueFront: brakeForce * dimensions.wheelRadius * frontBrakeBias,
      maxBrakeTorqueRear: brakeForce * dimensions.wheelRadius * (1 - frontBrakeBias),
    },
    steering: {
      ...base.steering, maxRoadWheelAngle: rad(35), maxSteeringAngle: rad(35),
      steeringRatio: 540 / 70, steeringWheelLock: rad(540), steeringResponse: 4.6,
      highSpeedReferenceSpeed: 14.5, highSpeedMinimumAuthority: .16,
      rearAxle: { maximumAngle: rad(5), lowSpeedRatio: -.15, highSpeedRatio: .10,
        transitionStartSpeed: 7, transitionEndSpeed: 20, response: 5 },
    },
    aero: { ...base.aero, dragCoefficient: .215, frontalArea: 2.82, liftCoefficientFront: .023, liftCoefficientRear: .017 },
    tires: {
      ...base.tires, rollingResistance: .0097, wheelInertia: 2.55,
      corneringStiffnessFront: 117000, corneringStiffnessRear: 126000,
      verticalCompliance: { stiffness: 287000, damping: 2820, maximumCompression: .061 },
      thermalPressureFront: createTyreThermalPressureConfig(290, { thermalCapacity: 40200, heatingEfficiency: .54 }),
      thermalPressureRear: createTyreThermalPressureConfig(290, { thermalCapacity: 40200, heatingEfficiency: .54 }),
    },
    suspension: {
      ...base.suspension, rideHeight, restLength: .406, suspensionTravel: .206,
      springRateFront: 42400, springRateRear: 46300, unsprungMass: { front: 57, rear: 59 },
      damperCompressionFront: 2630, damperCompressionRear: 2800, damperReboundFront: 4320, damperReboundRear: 4580,
      antiRollStiffnessFront: 29400, antiRollStiffnessRear: 21800, antiRollStiffness: 51200,
      bumpStopStiffness: 265000,
      adaptiveDamping: { responseRate: 2.7, modeMultipliers: { NORMAL: 1, SPORT: 1.20 } },
      airSuspension: { nominalRideHeight: rideHeight, minimumOffset: -.035, maximumOffset: .03,
        adjustmentRate: .009, modeOffsets: { NORMAL: 0, SPORT: -.018 },
        highSpeedLowering: { activateSpeed: 30.56, restoreSpeed: 23.61, delay: 7, offset: -.018 } },
    },
  };
}
