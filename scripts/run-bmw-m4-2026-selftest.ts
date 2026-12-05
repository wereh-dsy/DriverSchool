import assert from 'node:assert/strict';
import { createVehicleAcousticTelemetry } from '../src/audio/AcousticTelemetry';
import { createAcousticMixState, evaluateVehicleAcoustics } from '../src/audio/VehicleAcousticModel';
import { createNeutralVehicleInputState } from '../src/input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor, VEHICLE_CATALOG } from '../src/vehicle/VehicleCatalog';
import { VehicleDynamics } from '../src/vehicle/physics/VehicleDynamics';
import { runBMWM42026VisualSelfTest } from '../src/vehicle/visual/BMWM42026.selftest';

const id = 'bmw-m4-competition-xdrive-2026';
const vehicle = getVehicleDescriptor(id);
const config = createVehiclePhysicsConfig(id);
const dt = 1 / 120;
const neutral = createNeutralVehicleInputState();
assert.equal(VEHICLE_CATALOG.filter(entry => entry.id === id).length, 1);
assert.equal(config.engine.cylinderCount, 6);
assert.equal(config.engine.displacementL, 2.993);
assert.equal(config.engine.ratedNetPowerW, 390_000);
assert.equal(config.engine.torqueCurve.find(p => p.rpm === 2750)?.torque, 650);
assert.equal(config.engine.torqueCurve.find(p => p.rpm === 5730)?.torque, 650);
const powerPoint = config.engine.torqueCurve.find(p => p.rpm === 6250)!;
assert(Math.abs(powerPoint.torque * powerPoint.rpm * Math.PI / 30 - 390_000) < 1);
assert.deepEqual(Object.values(config.transmission.gearRatios), [5, 3.2, 2.143, 1.72, 1.313, 1, .823, .64]);
assert.equal(config.transmission.finalDriveRatio, 3.154);
assert.equal(config.transmission.reverseRatio, -3.478);
assert.equal(config.drivetrainType, 'AWD');
assert.equal(config.rearDiff?.type, 'lsd');
assert.equal(vehicle.visualConfig.dimensions.wheelBase, config.wheelBase);
assert.equal(vehicle.visualConfig.dimensions.frontTrackWidth, config.frontTrackWidth);
assert.equal(vehicle.visualConfig.dimensions.rearTrackWidth, config.rearTrackWidth);
assert.equal(vehicle.visualConfig.instrumentCluster.redlineRPM, config.engine.redlineRPM);
assert.equal(vehicle.acousticProfile.vehicleId, id);
assert.equal(vehicle.acousticProfile.engine?.cylinderCount, 6);
assert.equal(config.transmission.type, 'TORQUE_CONVERTER_AT');
assert.equal(vehicle.acousticProfile.transmission?.type, 'AT');
assert(vehicle.capabilities.adaptiveDamping && vehicle.capabilities.electronicParkingBrake && vehicle.capabilities.tpms);

const car = new VehicleDynamics(config, { engineRunning: false, driveSelector: 'P' });
assert(car.requestEngineStart());
for (let i = 0; i < 360; i++) car.stepFixed(dt, neutral);
let state = car.getSnapshot();
assert(state.engineRunning && Math.abs(state.rpm - 750) < 130);
assert(Math.abs(state.effectiveVehicleMass - 1775) < 1);
assert(car.requestDriveSelector('D', .5));
car.setDriveMode('SPORT_PLUS');
const gears = new Set(state.gear === 'P' ? [] : [state.gear]);
let zeroTo100 = 0;
let frontDriveSeen = false;
let rearDriveSeen = false;
for (let i = 1; i <= 1440; i++) {
  state = car.stepFixed(dt, { ...neutral, throttle: 1 });
  assert(Number.isFinite(state.rpm) && Number.isFinite(state.speed) && !state.recoveredFromInvalidState);
  frontDriveSeen ||= state.differential.leftTorque + state.differential.rightTorque > 100;
  rearDriveSeen ||= (state.rearDifferential?.leftTorque ?? 0) + (state.rearDifferential?.rightTorque ?? 0) > 100;
  if (typeof state.gear === 'number') gears.add(state.gear);
  if (!zeroTo100 && state.speedKmh >= 100) zeroTo100 = i * dt;
}
assert(frontDriveSeen && rearDriveSeen && state.awd && state.awd.rearTorqueSplit > .5);
assert.equal(state.transmission.selectedMode, 'D');
assert(gears.has(1) && gears.has(2) && gears.has(3), `Automatic shifts missing: ${[...gears].join(', ')}`);
assert(zeroTo100 > 0 && zeroTo100 < 7, `100 km/h not reached in expected smoke-test window: ${zeroTo100} s`);
assert(Math.abs(state.yaw) < .01);
assert(!car.requestDriveSelector('R', 1));

const paddle = new VehicleDynamics(createVehiclePhysicsConfig(id), { speed: 20, driveSelector: 'D', gear: 3 });
for (let i = 0; i < 14; i++) paddle.stepFixed(dt, neutral);
const beforePaddle = paddle.getSnapshot().gear;
paddle.stepFixed(dt, { ...neutral, shiftUp: true });
for (let i = 0; i < 55; i++) paddle.stepFixed(dt, { ...neutral, throttle: .2 });
assert.equal(paddle.getSnapshot().gear, Number(beforePaddle) + 1);

const modes = new VehicleDynamics(createVehiclePhysicsConfig(id), { engineRunning: true, driveSelector: 'P' });
for (const expected of ['SPORT', 'SPORT_PLUS', 'NORMAL']) {
  assert.equal(modes.stepFixed(dt, { ...neutral, cycleDriveMode: true }).driveMode, expected);
}
const exhaustByMode = ['NORMAL', 'SPORT', 'SPORT_PLUS'].map(driveMode => {
  const sound = createAcousticMixState();
  evaluateVehicleAcoustics(sound, vehicle.acousticProfile, { ...createVehicleAcousticTelemetry(), driveMode,
    hasCombustion: true, vehicleOperational: true, driveAvailable: true, driving: true,
    engineRunning: true, ignitionPhase: 'RUNNING', rpm: 4250, throttle: .65, engineLoad: .62,
    gearNumber: 3, selectedMode: 'D', vehicleSpeed: 29 }, .04, true);
  return sound;
});
assert(exhaustByMode[2]!.exhaustCutoffHz > 1.10 * exhaustByMode[1]!.exhaustCutoffHz);
assert(exhaustByMode[2]!.exhaustCharacterGainDb > exhaustByMode[1]!.exhaustCharacterGainDb);
assert(exhaustByMode[2]!.exhaustPrimaryGain > exhaustByMode[1]!.exhaustPrimaryGain * 1.08);
assert(exhaustByMode[1]!.exhaustPrimaryGain > exhaustByMode[0]!.exhaustPrimaryGain);

const visualBudget = runBMWM42026VisualSelfTest(vehicle.visualConfig);
console.log(JSON.stringify({ vehicle: id, gears: [...gears], zeroTo100Seconds: +zeroTo100.toFixed(2),
  paddleShift: true, mPresets: true, visualBudget }));
