import assert from 'node:assert/strict';
import * as T from 'three';
import { createNeutralVehicleInputState } from '../src/input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor, VEHICLE_CATALOG } from '../src/vehicle/VehicleCatalog';
import { VehicleDynamics } from '../src/vehicle/physics/VehicleDynamics';
import { SuspensionSystem } from '../src/vehicle/physics/SuspensionSystem';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../src/vehicle/VehicleDimensions';
import { VehicleVisual } from '../src/vehicle/visual/VehicleVisual';
import { VehicleAssetRegistry } from '../src/vehicle/visual/VehicleAssetRegistry';
import { VehicleLighting } from '../src/vehicle/visual/VehicleLighting';
import { AudiRS72025MMI } from '../src/vehicle/visual/AudiRS72025MMI';
import { resolveEngineSoundBank } from '../src/audio/SampledEngineVoice';
import { getVehicleSoundMapping } from '../src/audio/VehicleSoundMapping';

const id = 'audi-rs7-performance-2025';
const descriptor = getVehicleDescriptor(id), config = createVehiclePhysicsConfig(id), dt = 1 / 120;
const neutral = createNeutralVehicleInputState();
assert.equal(VEHICLE_CATALOG.filter(v => v.id === id).length, 1);
assert.equal(config.engine.cylinderCount, 8); assert.equal(config.engine.displacementL, 3.996);
assert.equal(config.engine.ratedNetPowerW, 463000);
assert.equal(config.engine.torqueCurve.find(p => p.rpm === 2300)?.torque, 850);
assert.equal(config.engine.torqueCurve.find(p => p.rpm === 4500)?.torque, 850);
assert(Math.abs(config.engine.torqueCurve.find(p => p.rpm === 6000)!.torque * Math.PI * 6000 / 30 - 463000) < .01);
assert.equal(config.transmission.type, 'TORQUE_CONVERTER_AT');
assert.equal(Object.keys(config.transmission.gearRatios).length, 8);
assert.equal(config.transmission.finalDriveRatio, 3.204);
assert.equal(config.awd?.mode, 'full-time'); assert.equal(config.frontTorqueSplit, .4);
assert(descriptor.capabilities.airSuspension && descriptor.capabilities.adaptiveDamping && descriptor.capabilities.tpms);
assert.equal(descriptor.acousticProfile.vehicleId, id); assert.equal(descriptor.acousticProfile.engine?.cylinderCount, 8);
assert.equal(descriptor.acousticProfile.engine?.layout, 'V');
assert(resolveEngineSoundBank(descriptor.acousticProfile), 'RS7 mapped to V1.1 cross-v8 sampled engine sound bank');
const soundMap = getVehicleSoundMapping(id);
assert.equal(soundMap?.engineFamily, 'cross-v8'); assert.equal(soundMap?.audioStatus, 'mapped');
const car = new VehicleDynamics(config, { engineRunning: false, driveSelector: 'P' });
assert(car.requestEngineStart());
for (let i = 0; i < 360; i++) car.stepFixed(dt, neutral);
let s = car.getSnapshot(); assert(s.engineRunning && Math.abs(s.rpm - 700) < 130);
assert(Math.abs(s.effectiveVehicleMass - 2185) < 1);
assert(car.requestDriveSelector('D', .5)); car.setDriveMode('SPORT');
let front = false, rear = false, zeroTo100: number | undefined;
const gears = new Set<number>();
for (let i = 1; i <= 1200; i++) {
  s = car.stepFixed(dt, { ...neutral, throttle: 1 });
  assert(Number.isFinite(s.speed) && Number.isFinite(s.rpm) && !s.recoveredFromInvalidState);
  assert(s.powertrain.ice?.performance && Number.isFinite(s.powertrain.ice.performance.shaftPowerW));
  front ||= s.differential.leftTorque + s.differential.rightTorque > 100;
  rear ||= (s.rearDifferential?.leftTorque ?? 0) + (s.rearDifferential?.rightTorque ?? 0) > 100;
  if (typeof s.gear === 'number') gears.add(s.gear);
  if (zeroTo100 === undefined && s.speedKmh >= 100) zeroTo100 = i * dt;
}
assert(front && rear && s.awd && s.awd.rearTorqueSplit >= .30 && s.awd.rearTorqueSplit <= .85);
assert(gears.has(1) && gears.has(2) && gears.has(3));
assert(zeroTo100 !== undefined && zeroTo100 >= 3.25 && zeroTo100 <= 3.55, `Dry full-pedal 0–100 km/h target: ${zeroTo100}`);
assert(!car.requestDriveSelector('R', 1));
const initialSpeed = s.speed;
for (let i = 0; i < 720; i++) s = car.stepFixed(dt, { ...neutral, brake: 1 });
assert(Math.abs(s.speed) < .5 && initialSpeed > 20, `Service braking: ${s.speed}`);
const paddle = new VehicleDynamics(createVehiclePhysicsConfig(id), { speed: 20, driveSelector: 'D', gear: 3 });
for (let i = 0; i < 14; i++) paddle.stepFixed(dt, neutral);
const before = paddle.getSnapshot().gear;
paddle.stepFixed(dt, { ...neutral, shiftUp: true });
for (let i = 0; i < 55; i++) paddle.stepFixed(dt, { ...neutral, throttle: .2 });
assert.equal(paddle.getSnapshot().gear, Number(before) + 1);
const suspension = new SuspensionSystem(createVehiclePhysicsConfig(id));
const flat = { longitudinalAcceleration: 0, lateralAcceleration: 0 };
suspension.setDriveMode('SPORT');
const first = suspension.update(dt, flat);
assert(first.rideHeightOffset < 0 && Math.abs(first.rideHeightOffset) <= .005 * dt + 1e-9);
for (let i = 0; i < 480; i++) suspension.update(dt, flat);
assert(Math.abs(suspension.getSnapshot().rideHeightOffset + .010) < 1e-6);
assert(suspension.getSnapshot().dampingMultiplier > 1.20);
suspension.reset(); suspension.setDriveMode('NORMAL');
for (let i = 0; i < 720; i++) suspension.update(dt, { ...flat, speed: 35 });
assert(Math.abs(suspension.getSnapshot().rideHeightOffset + .010) < 1e-6);
for (let i = 0; i < 360; i++) suspension.update(dt, { ...flat, speed: 20 });
assert(Math.abs(suspension.getSnapshot().rideHeightOffset) < 1e-6);

// Exercise the complete visual/lamp/asset path in Node without inventing sensor data.
const context = new Proxy({}, { get: (_, name: string) => name === 'measureText'
  ? (s: string) => ({ width: s.length * 12 }) : name.startsWith('create') ? () => ({ addColorStop() {} }) : () => {}, set: () => true });
Object.defineProperty(globalThis, 'document', { configurable: true,
  value: { createElement: (tag:string) => { assert.equal(tag,'canvas','Worker rendering cannot require DOM images');return { width: 1, height: 1, getContext: () => context }; } } });
const assets = new VehicleAssetRegistry(), visual = new VehicleVisual(descriptor.visualConfig, assets);
await visual.prepareDisplayAssets();
const lamps = new VehicleLighting(visual);
let meshes = 0, triangles = 0;
try {
  const opaque: T.Mesh[] = [];
  visual.root.updateMatrixWorld(true);
  visual.root.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    meshes++; const p = o.geometry.getAttribute('position'); assert(p && p.array.every(Number.isFinite), o.name);
    triangles += (o.geometry.index?.count ?? p.count) / 3;
    if ((Array.isArray(o.material) ? o.material : [o.material]).every(m => !m.transparent)) opaque.push(o);
  });
  const bounds = visual.getVisualBodyBounds();
  assert(meshes <= 200 && triangles <= 90000, `RS7 static visual budget: ${meshes} meshes / ${triangles} triangles`);
  assert(Math.abs(bounds.max.y - 1.424) < .025, `Roof envelope: ${bounds.max.y}`);
  assert(Math.abs(bounds.max.z - bounds.min.z - 5.008) < .13);
  const anchors = localWheelPositions(descriptor.visualConfig.dimensions);
  for (const id of VEHICLE_WHEEL_IDS) {
    const a = anchors[id]; assert(visual.wheelPivots[id].position.distanceTo(new T.Vector3(a.x, a.y, a.z)) < 1e-7);
    assert(visual.wheelPivots[id].children[0] instanceof T.Mesh);
  }
  // Centre and readout corners must be visible from the declared driver eye.
  const eye = new T.Vector3(...descriptor.visualConfig.driverEyePosition), ray = new T.Raycaster(); ray.layers.enableAll();
  for (const name of ['RS7 12.3-inch RS virtual cockpit plus', 'RS7 live MMI display']) {
    const screen = visual.root.getObjectByName(name); assert(screen, `Missing ${name}`);
    for (const x of [-.08, 0, .08]) for (const y of [-.025, .025]) {
      const target = screen.localToWorld(new T.Vector3(x, y, .001));
      ray.set(eye, target.clone().sub(eye).normalize()); ray.far = eye.distanceTo(target) - .002;
      const hit = ray.intersectObjects(opaque.filter(o => o !== screen), false)[0];
      assert(!hit, `${name} readout occluded at ${x},${y} by ${hit?.object.name}`);
    }
  }
  lamps.setMode('low');
  const optic = visual.root.getObjectByName('RS7 HD Matrix low beam optic') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  assert(optic.material.emissiveIntensity > 0);
  lamps.setMode('off'); assert.equal(optic.material.emissiveIntensity, 0);
  const mmi = new AudiRS72025MMI();
  mmi.update({ rpm: 700, speedKmh: 0, gear: 'P', ignitionOn: true }, 1);
  assert(mmi.cyclePage());
  assert(mmi.click(new T.Vector2(.05, .25)).consumed);
  assert.equal(mmi.click(new T.Vector2(.20, .45)).driveMode, 'SPORT');
  mmi.update({ rpm: 700, speedKmh: 0, gear: 'R', ignitionOn: true }, 1);
  assert(mmi.effectiveParking && !mmi.cyclePage()); mmi.texture.dispose();
  visual.updateInstruments({ rpm: 700, speedKmh: 0, gear: 'P', ignitionOn: true, driveMode: 'NORMAL' }, 1);
  assert(visual.cockpitRoot.cycleCenterDisplayPage());
  const keys: T.Mesh[] = [];
  visual.root.traverse(o => { if (o instanceof T.Mesh && o.userData.rs7Control) keys.push(o); });
  assert.equal(keys.length, 2);
  visual.root.updateMatrixWorld(true);
  for (const key of keys) {
    const target = key.localToWorld(new T.Vector3(0, 0, .009));
    ray.set(eye, target.clone().sub(eye).normalize()); ray.far = eye.distanceTo(target) + .1;
    const result = visual.cockpitRoot.handleDisplayClickAction(ray);
    assert(result.consumed, 'RS MODE / VIEW steering control responds');
    if (target.x > eye.x) assert.equal(result.driveMode, 'SPORT');
  }
  const spoiler = visual.root.getObjectByName('RS7 retractable tailgate spoiler')!;
  for (let i = 0; i < 240; i++) visual.updateInstruments({ rpm: 3000, speedKmh: 110, gear: 4, ignitionOn: true }, dt);
  assert(spoiler.position.y > .96);
  for (let i = 0; i < 240; i++) visual.updateInstruments({ rpm: 1000, speedKmh: 50, gear: 3, ignitionOn: true }, dt);
  assert(spoiler.position.y < .89);
} finally { lamps.dispose(); visual.dispose(); assets.dispose(); Reflect.deleteProperty(globalThis, 'document'); }
console.log(JSON.stringify({ vehicle: id, checks: 'catalog, published specs, ignition, AWD, 8AT shifts, paddle, braking, geometry, screen sightlines, lamps, spoiler, disposal',
  accelerationSmokeSeconds: zeroTo100, gears: [...gears], meshes, triangles }));


