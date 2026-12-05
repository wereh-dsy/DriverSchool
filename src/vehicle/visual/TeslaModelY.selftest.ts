import * as THREE from 'three';
import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor } from '../VehicleCatalog';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../VehicleDimensions';
import { VehicleLightingController } from '../control/VehicleLightingController';
import { VehicleDynamics } from '../physics/VehicleDynamics';
import { ElectricPowertrain } from '../powertrain/ElectricPowertrain';
import { VehicleLighting } from './VehicleLighting';
import { VehicleVisual } from './VehicleVisual';
import { buildVehicleStaticExterior } from './VehicleStaticAssets';
import { DEFAULT_DRIVER_FOV_DEGREES } from '../../camera/DriverCamera';

export function runTeslaModelYSelfTest() {
  let assertions = 0;
  const assert = (condition: boolean, message: string): void => {
    assertions++;
    if (!condition) throw new Error(`2027 Model Y: ${message}`);
  };
  const id = 'tesla-model-y-long-range-awd-2027';
  const descriptor = getVehicleDescriptor(id);
  const config = createVehiclePhysicsConfig(id);
  const createCar = (speed = 0, stateOfCharge = .8) =>
    new VehicleDynamics<ElectricPowertrain>(config, { speed, stateOfCharge, driveSelector: 'D' }, new ElectricPowertrain(config));
  const car = createCar();
  const dt = 1 / 120;
  const input = createNeutralVehicleInputState();
  assert(descriptor.capabilities.awd && !descriptor.capabilities.manualSelection, 'catalog declares dual-motor AWD and fixed reductions');
  assert(descriptor.acousticProfile.motor?.secondary?.motorType === 'INDUCTION', 'front drive unit has its own induction voice');
  let zeroTo60 = Infinity;
  let bothAxlesDrive = false;
  let peakPackKW = 0;
  for (let step = 1; step <= 1200; step++) {
    const snapshot = car.stepFixed(dt, { ...input, throttle: 1 });
    const ev = snapshot.powertrain.ev!;
    bothAxlesDrive ||= (ev.frontMotorTorque ?? 0) > 50 && (ev.rearMotorTorque ?? 0) > 50;
    peakPackKW = Math.max(peakPackKW, ev.batteryPowerKw);
    if (snapshot.speedKmh >= 60 * 1.609344) { zeroTo60 = step * dt; break; }
  }
  assert(bothAxlesDrive, 'high throttle sends physical drive torque to both axles');
  assert(peakPackKW <= config.battery.maxDischargePower / 1000 + .1, 'both axles respect the shared discharge cap');
  assert(zeroTo60 > 3.9 && zeroTo60 < 4.8, `0–60 mph time near the 4.3 s reference (actual ${zeroTo60.toFixed(2)} s)`);
  const topSpeedCar = createCar(52);
  for (let step = 0; step < 2400; step++) topSpeedCar.stepFixed(dt, { ...input, throttle: 1 });
  const topSpeedKmh = topSpeedCar.speed * 3.6;
  assert(topSpeedKmh > 197 && topSpeedKmh < 205, `terminal speed near 201 km/h (actual ${topSpeedKmh.toFixed(1)})`);
  const full = createCar(20, 1);
  const partial = createCar(20);
  for (let step = 0; step < 120; step++) {
    full.stepFixed(dt, input);
    partial.stepFixed(dt, input);
  }
  assert(full.getSnapshot().powertrain.ev!.regenPowerKw === 0 && partial.getSnapshot().powertrain.ev!.regenPowerKw > 0
    && partial.speed < full.speed, 'shared pack SOC limits physical lift-off recovery');

  const needsDocument = typeof document === 'undefined';
  if (needsDocument) Object.defineProperty(globalThis, 'document', {
    configurable: true, value: { createElement: () => ({ width: 1, height: 1, getContext: () => null }) },
  });
  const exterior = new THREE.Group();
  buildVehicleStaticExterior(exterior, descriptor.visualConfig);
  const visual = new VehicleVisual(descriptor.visualConfig);
  const lights = new VehicleLighting(visual);
  try {
    const box = new THREE.Box3().setFromObject(exterior);
    const dimensions = descriptor.visualConfig.collisionDimensions;
    assert(Math.abs(box.min.z + 2.334) < .015 && Math.abs(box.max.z - 2.456) < .015,
      'body extents preserve the asymmetric front and rear overhangs');
    assert(Math.abs(box.max.y - dimensions.height) < .008
      && Math.abs(box.max.x - box.min.x - dimensions.width) < .015, 'roof and shoulder preserve the collision envelope');
    const positions = localWheelPositions(config);
    for (const id of VEHICLE_WHEEL_IDS) {
      const { x, y, z } = positions[id];
      assert(visual.wheelPivots[id].position.distanceTo(new THREE.Vector3(x, y, z)) < 1e-8, `${id} wheel matches the contact datum`);
    }
    assert(visual.cockpitRoot.getParkingCameraTarget()?.splitBirdEye === false,
      'landscape touchscreen uses the existing rear camera surface');
    const eye = new THREE.Vector3(...descriptor.visualConfig.driverEyePosition);
    const camera = new THREE.PerspectiveCamera(DEFAULT_DRIVER_FOV_DEGREES, 16 / 9, .025, 100);
    camera.position.copy(eye);
    camera.updateMatrixWorld();
    visual.root.updateMatrixWorld(true);
    for (const side of ['left', 'right'] as const) {
      const surface = visual.getMirrorSurface(side);
      const housing = visual.exteriorRoot.getObjectByName(`${side} mirror assembly`)!;
      const glassInHousing = housing.worldToLocal(surface.getWorldPosition(new THREE.Vector3()));
      assert(glassInHousing.distanceTo(new THREE.Vector3(0, 0, .0025)) < 1e-7,
        `${side} rounded glass fits its own housing`);
      visual.updateInstruments({ rpm: 0, speedKmh: 0, gear: 'P', ignitionOn: false }, 2);
      visual.root.updateMatrixWorld(true);
      assert(housing.worldToLocal(surface.getWorldPosition(new THREE.Vector3())).distanceTo(glassInHousing) < 1e-7,
        `${side} folding keeps glass and mirror cap aligned`);
      visual.updateInstruments({ rpm: 0, speedKmh: 0, gear: 'D', ignitionOn: true }, 2);
    }
    const innerMirror = visual.cockpitRoot.getObjectByName('Model Y interior mirror housing');
    assert(innerMirror !== undefined && visual.cockpitRoot.getObjectByName('Model Y windshield mirror stem') !== undefined,
      'interior mirror has a connected housing and windscreen support');
    visual.setSteeringWheelAngle(.7);
    assert(visual.cockpitRoot.steeringWheelRotationGroup.rotation.z === .7,
      'reshaped steering wheel retains normal steering animation');
    visual.setSteeringWheelAngle(0);
    const display = visual.cockpitRoot.getParkingCameraTarget()!.mesh;
    const displayCentre = display.getWorldPosition(new THREE.Vector3()).project(camera);
    assert(Math.abs(displayCentre.x) < .85 && Math.abs(displayCentre.y) < .85,
      'adjusted eye keeps the center display in the default driver field of view');
    const viewAhead = new THREE.Raycaster(eye, new THREE.Vector3(0, -.17, -1).normalize(), 0, 2);
    assert(viewAhead.intersectObject(visual.cockpitRoot, true).length === 0,
      'dashboard, wheel and bonded glass trim leave a downward sightline towards the road');
    let triangles = 0;
    let meshes = 0;
    visual.root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      meshes++;
      triangles += (object.geometry.index?.count ?? object.geometry.getAttribute('position').count) / 3;
    });
    assert(meshes < 120 && triangles < 42000, 'the authored Model Y fits the display mesh and triangle budget');
    const controller = new VehicleLightingController();
    lights.applyState(controller.setMainLightMode('low'), true);
    for (const name of ['Model Y front light bar centre', 'Left Model Y split headlamp projector', 'Model Y cross-car reflected tail lamp']) {
      const lens = visual.exteriorRoot.getObjectByName(name);
      assert(lens instanceof THREE.Mesh && lens.material.emissiveIntensity > 0, `${name} is controlled by headlight state`);
    }
  } finally {
    lights.dispose();
    visual.dispose();
    exterior.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    });
    if (needsDocument) Reflect.deleteProperty(globalThis, 'document');
  }
  return { assertions, zeroTo60MphSeconds: zeroTo60, topSpeedKmh };
}
