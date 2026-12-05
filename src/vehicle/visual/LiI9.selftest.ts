import * as THREE from 'three';
import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createVehiclePhysicsConfig, getVehicleDescriptor } from '../VehicleCatalog';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../VehicleDimensions';
import { VehicleLightingController } from '../control/VehicleLightingController';
import { VehicleDynamics } from '../physics/VehicleDynamics';
import { ElectricPowertrain } from '../powertrain/ElectricPowertrain';
import { VehicleLighting } from './VehicleLighting';
import { buildVehicleStaticExterior } from './VehicleStaticAssets';
import { VehicleVisual } from './VehicleVisual';
import { LI_I9_B_PILLAR_Z, liI9Top } from './LiI9BodyShape';
import { LI_I9_SCREEN } from './LiI9PanoramicDisplay';

export function runLiI9SelfTest() {
  let assertions = 0;
  const assert = (ok: boolean, message: string): void => {
    assertions++;
    if (!ok) throw new Error(`Li i9 Home: ${message}`);
  };
  const id = 'li-i9-home-2026';
  const { capabilities, visualConfig, acousticProfile } = getVehicleDescriptor(id);
  const config = createVehiclePhysicsConfig(id);
  assert(capabilities.multiMotor && capabilities.awd && !capabilities.manualSelection &&
    capabilities.adaptiveDamping && capabilities.airSuspension, 'catalog resolves the installed EV and chassis systems');
  assert(acousticProfile.motor?.secondary?.motorType === 'INDUCTION', 'front drive has an induction motor voice');
  const createCar = (speed: number) => new VehicleDynamics<ElectricPowertrain>(config,
    { speed, stateOfCharge: .8, driveSelector: 'D' }, new ElectricPowertrain(config));
  const neutral = createNeutralVehicleInputState(), fullPower = { ...neutral, throttle: 1 }, dt = 1 / 120;
  const car = createCar(0);
  let bothAxlesDrive = false, zeroTo100 = Infinity, peakPackKW = 0;
  for (let step = 1; step <= 960; step++) {
    const state = car.stepFixed(dt, fullPower);
    const ev = state.powertrain.ev!;
    bothAxlesDrive ||= (ev.frontMotorTorque ?? 0) > 50 && (ev.rearMotorTorque ?? 0) > 50;
    peakPackKW = Math.max(peakPackKW, ev.batteryPowerKw);
    if (state.speedKmh >= 100) { zeroTo100 = step * dt; break; }
  }
  assert(bothAxlesDrive && peakPackKW <= config.battery.maxDischargePower / 1000 + .1,
    'both active axles respect the shared pack limit');
  assert(zeroTo100 > 4.2 && zeroTo100 < 6.2, `0–100 km/h in ${zeroTo100.toFixed(2)} s is near the 4.9 s reference`);
  const topSpeed = createCar(52);
  for (let step = 0; step < 2400; step++) topSpeed.stepFixed(dt, fullPower);
  const topSpeedKmh = topSpeed.speed * 3.6;
  assert(topSpeedKmh > 195 && topSpeedKmh < 205, `flat-road equilibrium speed is ${topSpeedKmh.toFixed(1)} km/h`);

  const coast = createCar(18);
  for (let step = 0; step < 120; step++) coast.stepFixed(dt, neutral);
  const coastEV = coast.getSnapshot().powertrain.ev!;
  assert(coastEV.regenPowerKw > 0 && coastEV.regenPowerKw <= config.battery.maxChargePower / 1000 + .1 && coast.speed < 18,
    'lift-off recovery slows the vehicle through the pack-limited regen path');

  for (const speed of [2, 27]) {
    const steering = createCar(speed);
    for (let step = 0; step < 90; step++) steering.stepFixed(dt, { ...neutral, steering: .65 });
    const { wheels } = steering.getSnapshot();
    const front = wheels.frontLeft.steeringAngle + wheels.frontRight.steeringAngle;
    const rear = wheels.rearLeft.steeringAngle + wheels.rearRight.steeringAngle;
    assert(Math.abs(rear) > .002 && (front * rear < 0) === (speed < 10), 'actual rear wheel angle follows speed-dependent phase');
  }
  const suspension = createCar(0);
  suspension.setDriveMode('SPORT');
  for (let step = 0; step < 360; step++) suspension.stepFixed(dt, neutral);
  assert(Math.abs(suspension.suspension.getSnapshot().rideHeightOffset + .018) < .001, 'Sport lowers the chassis via the air spring');

  const needsDocument = typeof document === 'undefined';
  if (needsDocument) Object.defineProperty(globalThis, 'document', {
    configurable: true, value: { createElement: () => ({ width: 1, height: 1, getContext: () => null }) },
  });
  const exterior = new THREE.Group();
  buildVehicleStaticExterior(exterior, visualConfig);
  const visual = new VehicleVisual(visualConfig);
  const lights = new VehicleLighting(visual);
  try {
    const box = new THREE.Box3().setFromObject(exterior, true);
    const size = box.getSize(new THREE.Vector3());
    assert(Math.abs(size.x - config.width) < .015 && Math.abs(size.z - config.length) < .015 &&
      Math.abs(box.max.y - config.height) < .010,
    `body envelope ${size.x.toFixed(3)} × ${box.max.y.toFixed(3)} × ${size.z.toFixed(3)} m matches the collider`);
    const positions = localWheelPositions(config);
    for (const wheel of VEHICLE_WHEEL_IDS)
      assert(visual.wheelPivots[wheel].position.distanceTo(new THREE.Vector3().copy(positions[wheel])) < 1e-8,
        `${wheel} matches the contact centre`);
    const parkingTarget = visual.cockpitRoot.getParkingCameraTarget();
    assert(parkingTarget?.mesh.name === 'Li i9 active panoramic display' && parkingTarget.planeWidth === LI_I9_SCREEN.width &&
      parkingTarget.viewport.width < .5 && parkingTarget.viewport.x > 0, 'rear camera occupies the central map area of the i9 display');
    assert(visual.cockpitRoot.getObjectByName('Li i9 2+2+2 seating')?.children.length === 6, '2+2+2 seat layout');
    const windshield = exterior.getObjectByName('Li i9 windshield') as THREE.Mesh;
    const header = exterior.getObjectByName('Li i9 black windshield header') as THREE.Mesh;
    const windshieldVertices = windshield.geometry.getAttribute('position'), headerVertices = header.geometry.getAttribute('position');
    const windshieldNormal = windshield.geometry.getAttribute('normal'), headerNormal = header.geometry.getAttribute('normal');
    for (let column = 0; column < 25; column++) {
      const join = windshieldVertices.count - 25 + column;
      const a = new THREE.Vector3().fromBufferAttribute(windshieldVertices, join);
      const b = new THREE.Vector3().fromBufferAttribute(headerVertices, column);
      assert(a.distanceTo(b) < 1e-7 && new THREE.Vector3().fromBufferAttribute(windshieldNormal, join)
        .dot(new THREE.Vector3().fromBufferAttribute(headerNormal, column)) > .99999, 'windshield and roof share position and tangent at header');
    }
    assert(liI9Top(.52, 0)[1] > liI9Top(LI_I9_B_PILLAR_Z, 0)[1] + .015, 'roof crest sits behind B-pillar');
    const eye = new THREE.Vector3(...visualConfig.driverEyePosition);
    const forward = new THREE.Raycaster(eye, new THREE.Vector3(0, -.085, -1).normalize());
    forward.layers.enableAll();
    visual.root.updateMatrixWorld(true);
    exterior.updateMatrixWorld(true);
    assert(forward.intersectObject(windshield).length > 0 && forward.intersectObject(visual.cockpitRoot, true).length === 0,
      'driver eye clears dashboard, wheel rim and pillar through windshield');
    visual.setSteeringWheelAngle(.25);
    assert(visual.cockpitRoot.steeringWheelRotationGroup.rotation.z === .25 &&
      visual.cockpitRoot.steeringWheelRotationGroup.getObjectByName('Li i9 ivory front leather rim') !== undefined,
    'dedicated two-spoke steering wheel follows the game steering pivot');
    const emblem = visual.cockpitRoot.steeringWheelRotationGroup.getObjectByName('Li i9 steering hub Li emblem');
    assert(emblem instanceof THREE.Mesh && emblem.material.map instanceof THREE.CanvasTexture,
      'Li emblem is a texture on the rotating hub');
    const screen = parkingTarget!.mesh;
    const occupant = new THREE.Vector3(-.11, 1.422, .777);
    for (const x of [-.32, 0, .32]) {
      const pixel = screen.localToWorld(new THREE.Vector3(x, -.081, 0));
      const ray = new THREE.Raycaster(occupant, pixel.sub(occupant).normalize());
      ray.layers.enableAll();
      assert(ray.intersectObject(visual.cockpitRoot, true)[0]?.object === screen,
        'attached panoramic screen remains visible above the dash trim');
    }
    const controller = new VehicleLightingController();
    lights.applyState(controller.setMainLightMode('low'), true);
    for (const name of ['windshield star-ring running light', 'left headlamp projector', 'full-width rear position lamp']) {
      const lens = visual.exteriorRoot.getObjectByName(`Li i9 ${name}`);
      assert(lens instanceof THREE.Mesh && lens.material.emissiveIntensity > 0, `${name} follows the lighting controller`);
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
  return { assertions, zeroTo100, topSpeedKmh };
}
