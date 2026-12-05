import * as THREE from 'three';
import {
  createVehiclePhysicsConfig,
  getVehicleDescriptor,
  isVehicleId,
} from '../src/vehicle/VehicleCatalog';
import { VehicleDynamics } from '../src/vehicle/physics/VehicleDynamics';
import { EhsHybridSystem } from '../src/vehicle/powertrain/EhsHybridSystem';
import { createNeutralVehicleInputState } from '../src/input/VehicleInputState';
import { VehicleVisual } from '../src/vehicle/visual/VehicleVisual';
import { VehicleAssetRegistry } from '../src/vehicle/visual/VehicleAssetRegistry';

const assert = (cond: unknown, msg: string): void => {
  if (!cond) throw new Error(`Denza Z9GT selftest failed: ${msg}`);
};

const id = 'denza-z9gt-dm-2026';
assert(isVehicleId(id), 'denza-z9gt-dm-2026 must be registered in VehicleCatalog');
const descriptor = getVehicleDescriptor(id);
assert(descriptor.displayName.includes('Z9GT'), 'displayName must identify Z9GT');
assert(descriptor.acousticProfile.vehicleId === id, 'acoustic profile must match denza-z9gt-dm-2026');
assert(descriptor.capabilities.awd, 'Z9GT DM must report AWD capability');
assert(descriptor.capabilities.airSuspension, 'Z9GT DM must report airSuspension (DiSus-A)');
assert(descriptor.capabilities.adaptiveDamping, 'Z9GT DM must report adaptiveDamping (CDC)');
assert(descriptor.physicsConfig.steering.rearAxle !== undefined, 'Z9GT DM must configure ±10 deg rear-axle steering');

// 1. Physics: e³ tri-motor AWD, 0-100 sprint, energy conservation, RWS & active spoiler
const config = createVehiclePhysicsConfig(id);
const car = new VehicleDynamics(config);
const ehs = car.powertrain as unknown as EhsHybridSystem;
assert(ehs instanceof EhsHybridSystem, 'powertrain must be EhsHybridSystem');
assert(ehs.p4 !== undefined, 'e³ rear dual-motor P4 must be installed');

car.setDriveMode('SPORT');
ehs.setHybridMode('HEV');
const dt = 1 / 120;
const input = createNeutralVehicleInputState();

// Shift into D
car.stepFixed(dt, { ...input, brake: 1, driveSelector: 'D' });
for (let i = 0; i < 15; i++) car.stepFixed(dt, { ...input, brake: 0 });

let timeTo100 = -1;
let maxFrontNm = 0;
let maxRearNm = 0;
let maxSpoiler = 0;
for (let step = 0; step < 120 * 8; step++) {
  const snap = car.stepFixed(dt, { ...input, throttle: 1 });
  const t = (step + 1) * dt;
  const ehsSnap = snap.powertrain.ehs!;
  maxFrontNm = Math.max(maxFrontNm, ehsSnap.frontWheelTorqueNm ?? 0);
  maxRearNm = Math.max(maxRearNm, ehsSnap.rearWheelTorqueNm ?? 0);
  maxSpoiler = Math.max(maxSpoiler, snap.activeSpoilerDeployment ?? 0);
  assert(!snap.recoveredFromInvalidState, `must stay numerically valid at t=${t.toFixed(2)}s`);
  if (timeTo100 < 0 && snap.speedKmh >= 100) timeTo100 = t;
}

assert(maxFrontNm > 1000, `front P3 + direct drive torque expected >1000 Nm, got ${maxFrontNm.toFixed(1)}`);
assert(maxRearNm > 2500, `rear dual P4 torque expected >2500 Nm, got ${maxRearNm.toFixed(1)}`);
assert(timeTo100 > 2.8 && timeTo100 < 4.5, `0-100 km/h sprint expected ~3.6 s (2.8..4.5 s), got ${timeTo100.toFixed(2)} s`);
assert(maxSpoiler > 0.5, `active rear spoiler must deploy above 90 km/h, got ${maxSpoiler.toFixed(2)}`);

// Check blended braking + regenerative recovery across both axles
let peakRegenNm = 0;
for (let step = 0; step < 120 * 3; step++) {
  const snap = car.stepFixed(dt, { ...input, brake: 0.45 });
  peakRegenNm = Math.max(peakRegenNm, snap.powertrain.ev?.regenerativeBrakeTorque ?? 0);
  assert(!snap.recoveredFromInvalidState, 'braking must stay numerically valid');
}
assert(peakRegenNm > 800, `blended dual-axle regen expected >800 Nm, got ${peakRegenNm.toFixed(1)}`);

// Energy balance check on EHS hybrid system
const finalEhs = ehs.getSnapshot().ehs;
const totalIn = Math.abs(finalEhs.energy.fuelJ) + Math.abs(finalEhs.energy.batteryJ) + Math.abs(finalEhs.energy.wheelJ) + 1;
const residualRatio = Math.abs(finalEhs.energy.residualJ) / totalIn;
assert(residualRatio < 0.02, `EHS tri-motor energy residual too large: ${(residualRatio * 100).toFixed(3)}%`);

// Check ±10° active rear-wheel steering (counter-phase at low speed, in-phase at high speed)
car.reset();
car.stepFixed(dt, { ...input, brake: 1, driveSelector: 'D' });
for (let step = 0; step < 120 * 1.5; step++) car.stepFixed(dt, { ...input, throttle: 0.25, steering: 1 });
const lowSpeedRearAngle = car.steering.rearRoadWheelAngle;
assert(lowSpeedRearAngle < -0.05, `low-speed RWS must counter-steer opposite to +front steer, got ${(lowSpeedRearAngle * 180 / Math.PI).toFixed(2)} deg`);

// 2. Visual & Cockpit instantiation and dimensional envelope check
if (typeof globalThis.document === 'undefined') {
  const noop = () => {};
  const ctxStub = new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop: noop });
      }
      if (prop === 'measureText') return () => ({ width: 20 });
      return noop;
    },
  });
  (globalThis as unknown as { document: unknown }).document = {
    createElement: () => ({ width: 512, height: 256, getContext: () => ctxStub }),
  };
}
const registry = new VehicleAssetRegistry();
const visual = new VehicleVisual(descriptor.visualConfig, registry);
const bounds = visual.getVisualBodyBounds(new THREE.Box3());
const size = bounds.getSize(new THREE.Vector3());
assert(Math.abs(size.z - 5.195) < 0.08, `visual length ${size.z.toFixed(3)} m should match 5.195 m`);
assert(Math.abs(size.x - 1.990) < 0.12, `visual width ${size.x.toFixed(3)} m should match 1.990 m`);
assert(size.y <= 1.54 && size.y >= 1.25, `visual body height ${size.y.toFixed(3)} m out of expected range`);
assert(visual.exteriorRoot.getObjectByName('Denza Z9GT electric spoiler') !== undefined, 'active spoiler mesh missing');
assert(visual.cockpitRoot.cycleCenterDisplayPage(), 'center display must support page cycling');
visual.updateInstruments({
  speedKmh: 120,
  rpm: 2400,
  gear: 'D',
  driveMode: 'SPORT',
  activeSpoilerDeployment: 1,
  ignitionOn: true,
}, 1 / 60);
visual.dispose();
registry.dispose();

console.log(
  `[PASS] 2026 Denza Z9GT DM 易三方闪充尊荣型 selftest passed: ` +
  `0-100=${timeTo100.toFixed(2)}s, frontMax=${maxFrontNm.toFixed(0)}Nm, rearMax=${maxRearNm.toFixed(0)}Nm, ` +
  `regenPeak=${peakRegenNm.toFixed(0)}Nm, residual=${(residualRatio * 100).toFixed(3)}%, ` +
  `lowSpeedRWS=${(lowSpeedRearAngle * 180 / Math.PI).toFixed(1)}deg, ` +
  `visualSize=${size.x.toFixed(3)}x${size.y.toFixed(3)}x${size.z.toFixed(3)}m`
);
