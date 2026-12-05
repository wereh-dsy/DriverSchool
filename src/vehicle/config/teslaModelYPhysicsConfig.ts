import type { ElectricMotorConfig, ElectricVehiclePhysicsConfig } from './ElectricVehiclePhysicsConfig';
import { createTeslaModel3PhysicsConfig } from './teslaModel3PhysicsConfig';
import { createTyreThermalPressureConfig } from './TyreThermalPressureConfig';
import { TESLA_MODEL_Y_DIMENSIONS as dimensions } from '../VehicleDimensions';

/**
 * US MY2027 Model Y Premium AWD. The Tesla manual anchors dimensions,
 * induction front / permanent-magnet rear topology and 9:1 fixed reduction.
 * EPA vehicle 51070 identifies the trim and its 327 mi rating. Pack energy,
 * torque envelopes, road loads and thermal/chassis rates are simulator estimates.
 * https://www.tesla.com/ownersmanual/modely/en_us/GUID-E414862C-CFA1-4A0B-9548-BE21C32CAA58.html
 * https://www.fueleconomy.gov/feg/noframes/51070.shtml
 */
export function createTeslaModelYPhysicsConfig(): ElectricVehiclePhysicsConfig {
  const base = createTeslaModel3PhysicsConfig();
  const power = 289000;
  const rear: ElectricMotorConfig = {
    ...base.motor, maxDriveTorque: 390, maxDrivePower: 200000, continuousPower: 120000,
    baseSpeedRPM: 200000 / 390 * 30 / Math.PI, maxRPM: 14200, highSpeedRollOffRPM: 13250,
    rotationalInertia: .028, maxRegenTorque: 210, maxRegenPower: 82000,
  };
  const front: ElectricMotorConfig = {
    ...rear, maxDriveTorque: 213, maxDrivePower: 91000, continuousPower: 52000,
    baseSpeedRPM: 91000 / 213 * 30 / Math.PI, driveResponseRate: 9, rotationalInertia: .021,
    motoringEfficiency: .935, copperLossAtMaxTorque: 2950, maxRegenTorque: 115,
    maxRegenPower: 36000, regenEfficiency: .86,
    efficiencyMap: { lightLoadPenalty: .047, highLoadPenalty: .024, highSpeedPenalty: .017 },
    thermal: { ...rear.thermal!, thermalCapacity: 32000, coolingRate: 37 },
  };
  const reduction = { ...base.fixedReduction, ratio: 9 };
  const inverter = base.driveUnits![0]!.inverter;
  const brakeForce = 22500;

  return {
    ...base, ...dimensions, mass: 2029, trackWidth: dimensions.frontTrackWidth,
    frontWeightBias: .48, centerOfMassHeight: .54, yawInertia: 3550,
    layoutCalibrationNote: 'Underfloor battery, front induction and rear permanent-magnet drive units; axle mass share is estimated.',
    drivetrainType: 'AWD', drivetrainLayout: 'AWD', frontTorqueSplit: .34, rearTorqueSplit: .66,
    awd: { mode: 'full-time', accelerationRearTorqueSplit: .66, maximumRearTorqueSplit: .88, response: 8 },
    battery: {
      ...base.battery, usableCapacityKWh: 78, grossEnergyKWh: 81, nominalVoltage: 355,
      electrical: { internalResistance: .036, maxDischargeCurrent: 1050, maxChargeCurrent: 290 },
      maxDischargePower: 334000, maxChargePower: 100000,
      thermal: { ...base.battery.thermal!, thermalCapacity: 650000, coolingRate: 84, airflowCooling: 2 },
    },
    motor: rear, fixedReduction: reduction, normalSystemPower: power, auxiliaryPower: 520,
    driveUnits: [
      { axle: 'front', motor: front, transmission: { ...reduction },
        inverter: { ...inverter, maxPower: 117000 } },
      { axle: 'rear', motor: rear, transmission: reduction, inverter: { ...inverter, maxPower: 236000 } },
    ],
    regen: { ...base.regen, maximumLiftOffDeceleration: 2.25, referenceConsumptionKWhPer100km: 16.5 },
    brakes: {
      ...base.brakes, maxBrakeForce: brakeForce, frontBrakeBias: .64,
      maxBrakeTorqueFront: brakeForce * dimensions.wheelRadius * .64,
      maxBrakeTorqueRear: brakeForce * dimensions.wheelRadius * .36,
    },
    steering: {
      ...base.steering, maxRoadWheelAngle: 32 * Math.PI / 180, maxSteeringAngle: 32 * Math.PI / 180,
      steeringRatio: 720 / 64, steeringResponse: 3.9, highSpeedReferenceSpeed: 18.5,
    },
    aero: { ...base.aero, dragCoefficient: .22, frontalArea: 2.59, liftCoefficientFront: .035, liftCoefficientRear: .018 },
    tires: {
      ...base.tires, rollingResistance: .0105, wheelInertia: 1.84,
      corneringStiffnessFront: 96000, corneringStiffnessRear: 105000,
      verticalCompliance: { stiffness: 252000, damping: 2600, maximumCompression: .057 },
      thermalPressureFront: createTyreThermalPressureConfig(290, { thermalCapacity: 34500, heatingEfficiency: .55 }),
      thermalPressureRear: createTyreThermalPressureConfig(290, { thermalCapacity: 34500, heatingEfficiency: .55 }),
    },
    suspension: {
      ...base.suspension, rideHeight: .167, suspensionTravel: .166, restLength: .38,
      springRateFront: 40500, springRateRear: 45500, unsprungMass: { front: 49, rear: 50 },
      damperCompressionFront: 2400, damperCompressionRear: 2580, damperReboundFront: 3740, damperReboundRear: 4010,
      antiRollStiffnessFront: 24500, antiRollStiffnessRear: 17300, antiRollStiffness: 41800,
      bumpStopStiffness: 250000,
    },
  };
}
