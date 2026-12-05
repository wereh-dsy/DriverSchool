import { getVehicleDescriptor } from '../VehicleCatalog';
import { createStaticOBBCollider, type StaticCollider } from '../physics/CollisionSystem';
import { LocalVehicleProximity } from './LocalVehicleProximity';
import { SurroundViewController } from './SurroundViewController';
import { SharedVehicleData } from '../SharedVehicleData';
import { SU7CenterDisplay } from '../visual/SU7CenterDisplay';
import { QinPlusDisplay } from '../visual/QinPlusDisplays';
import { Tank500Display } from '../visual/Tank500Displays';
import { createTank500Hi4TPhysicsConfig } from '../config/tank500Hi4TPhysicsConfig';
import { VehicleDynamics } from '../physics/VehicleDynamics';
import * as THREE from 'three';

export function runSurroundViewControllerSelfTest() {
  let assertions = 0;
  const assert = (ok: boolean, message: string) => {
    assertions++;
    if (!ok) throw new Error(`SurroundView self-test: ${message}`);
  };

  // 1. Verify all EVs & Hybrids equip 360, while legacy/non-360 ICE cars remain unequipped.
  for (const id of [
    'xiaomi-su7-max-2026',
    'byd-qin-plus-dmi-210-2026',
    'tank-500-hi4-t',
    'porsche-taycan-4s',
    'tesla-model-3-rwd',
  ] as const) {
    const desc = getVehicleDescriptor(id);
    assert(desc.capabilities.parking360 && desc.capabilities.parkingCamera, `${id} has standard 360 capability and camera`);
  }
  for (const id of [
    'family-sedan',
    'sport-coupe',
    'test-6at-sedan',
    'test-7dct-sedan',
    'cvt-family-sedan',
    'road-suv-v6-8at',
    'ferrari-458-italia',
    'koenigsegg-jesko-attack',
    'volkswagen-golf-gti',
  ] as const) {
    const desc = getVehicleDescriptor(id);
    assert(!desc.capabilities.parking360 && !desc.capabilities.surroundView, `${id} ICE stays without 360`);
  }

  const pose = { x: 0, z: 0, y: 0, yaw: 0, width: 1.90, length: 4.80 };
  const proximity = new LocalVehicleProximity();
  const controller = new SurroundViewController(true);

  const step = (
    dt: number,
    selector: string,
    speed: number,
    colliders: readonly StaticCollider[],
    steeringAngle = 0,
    operational = true,
  ) => {
    const prox = proximity.update(pose, operational && (selector === 'R' || (selector !== 'P' && Math.abs(speed) <= 7)), colliders);
    return controller.update(dt, pose, selector, speed, operational, steeringAngle, prox, colliders);
  };

  // 2. Open road at low and normal speeds -> no trigger
  for (let i = 0; i < 10; i++) {
    const s = step(0.1, 'D', 3.0, []);
    assert(!s.active && s.reason === 'NONE', 'open road does not trigger 360');
  }

  // 3. Reverse gear activates immediately, holds briefly on R->D, exits on R->P
  let st = step(0.1, 'R', -1.2, []);
  assert(st.active && st.reason === 'REVERSE' && st.cameraAngle === 'REAR', 'R activates rear 360');
  st = step(0.2, 'D', 1.0, []);
  assert(st.active && st.reason === 'REVERSE', 'R->D preserves short maneuvering hold');
  for (let i = 0; i < 12; i++) st = step(0.1, 'D', 1.0, []);
  assert(!st.active, 'R->D hold expires cleanly');
  step(0.1, 'R', 0, []);
  st = step(0.1, 'P', 0, []);
  assert(!st.active, 'R->P exits reverse 360 immediately');

  // 4. Single-side wall/guardrail must NOT false-trigger narrow passage
  const leftWall = createStaticOBBCollider({ id: 'left-wall', x: -1.80, z: -1, width: 0.3, length: 12, type: 'wall' });
  for (let i = 0; i < 10; i++) {
    st = step(0.1, 'D', 3.0, [leftWall]);
    assert(!st.active, 'single-side wall never false-triggers narrow passage');
  }

  // 5. Stationary in P or stopped at red light near obstacle must NOT false-trigger
  const frontStopObstacle = createStaticOBBCollider({ id: 'front-stop', x: 0, z: -3.10, width: 1.5, length: 0.4, type: 'obstacle' });
  for (let i = 0; i < 10; i++) {
    st = step(0.1, 'D', 0, [frontStopObstacle]);
    assert(!st.active, 'stationary stop near obstacle never false-triggers');
  }

  // 6. Narrow passage requires both sides <= 1.10m AND debounce (>= 0.35s) AND low speed
  const rightWall = createStaticOBBCollider({ id: 'right-wall', x: 1.80, z: -1, width: 0.3, length: 12, type: 'wall' });
  // High speed through narrow walls (> 25 km/h) -> blocked
  for (let i = 0; i < 10; i++) {
    st = step(0.1, 'D', 8.5, [leftWall, rightWall]);
    assert(!st.active, 'high speed suppresses narrow-passage popup');
  }
  // Single brief glitch (< 0.35s) -> rejected by debounce
  st = step(0.1, 'D', 2.8, [leftWall, rightWall]);
  assert(!st.active, 'narrow passage waits for debounce');
  st = step(0.1, 'D', 2.8, []);
  assert(!st.active, 'cleared transient glitch resets debounce');

  // Sustained narrow passage at 2.8 m/s -> triggers 3D Surround by default
  for (let i = 0; i < 4; i++) st = step(0.1, 'D', 2.8, [leftWall, rightWall]);
  assert(st.active && st.reason === 'NARROW_PASSAGE' && st.cameraAngle === 'SURROUND_3D' && st.narrowPassage, 'sustained narrow passage activates 3D surround');

  // Cycling camera angle covers SURROUND_3D -> FRONT -> REAR -> SIDE_NARROW -> SURROUND_3D
  controller.toggleCameraAngle('D');
  assert(controller.state.cameraAngle === 'FRONT', 'cycles to FRONT');
  controller.toggleCameraAngle('D');
  assert(controller.state.cameraAngle === 'REAR', 'cycles to REAR');
  controller.toggleCameraAngle('D');
  assert(controller.state.cameraAngle === 'SIDE_NARROW', 'cycles to SIDE_NARROW');
  controller.toggleCameraAngle('D');
  assert(controller.state.cameraAngle === 'SURROUND_3D', 'cycles back to SURROUND_3D');
  controller.setCameraAngle('SIDE_NARROW');
  assert(controller.state.cameraAngle === 'SIDE_NARROW', 'sets explicit camera angle');

  // Hysteresis: slightly wider walls (1.35 m clearance) remain active while inside hysteresis band
  const leftWide = createStaticOBBCollider({ id: 'left-wide', x: -2.40, z: -1, width: 0.2, length: 12, type: 'wall' });
  const rightWide = createStaticOBBCollider({ id: 'right-wide', x: 2.40, z: -1, width: 0.2, length: 12, type: 'wall' });
  st = step(0.2, 'D', 2.8, [leftWide, rightWide]);
  assert(st.active, 'hysteresis prevents flicker inside exit band');

  // Clear walls + finish 2.5s min hold -> exits
  for (let i = 0; i < 28; i++) st = step(0.1, 'D', 2.8, []);
  assert(!st.active && !st.narrowPassage, 'exits after hold and clearance');

  // 7. Manual dismiss suppresses immediate re-trigger on narrow passage, but R still works
  for (let i = 0; i < 16; i++) step(0.1, 'D', 2.8, []);
  for (let i = 0; i < 5; i++) st = step(0.1, 'D', 2.8, [leftWall, rightWall]);
  assert(st.active, 're-enters after re-arm cooldown');
  controller.dismiss();
  for (let i = 0; i < 10; i++) {
    st = step(0.1, 'D', 2.8, [leftWall, rightWall]);
    assert(!st.active, 'dismiss cooldown suppresses rapid re-trigger');
  }
  st = step(0.1, 'R', -0.5, [leftWall, rightWall]);
  assert(st.active && st.reason === 'REVERSE', 'reverse overrides dismiss cooldown');
  step(0.1, 'P', 0, []);

  // 8. Surrounding danger trigger while moving slowly toward close obstacle
  controller.reset();
  const closeFront = createStaticOBBCollider({ id: 'close-front', x: 0, z: -3.05, width: 1.4, length: 0.3, type: 'obstacle' });
  for (let i = 0; i < 4; i++) st = step(0.1, 'D', 2.0, [closeFront]);
  assert(st.active && st.reason === 'OBSTACLE_DANGER' && st.dangerActive && st.cameraAngle === 'FRONT', 'closing obstacle triggers danger 360');

  // 9. Center displays react to SharedVehicleData surroundView
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const texts: string[] = [];
  const ctxProxy = new Proxy({ fillText: (s: string) => texts.push(s), measureText: (s: string) => ({ width: s.length * 10 }) }, {
    get: (target, key) => key in target ? Reflect.get(target, key)
      : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {},
    set: () => true,
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => ({ width: 0, height: 0, getContext: () => ctxProxy }) },
  });
  const shared = new SharedVehicleData({ lanes: false, navigation: true, proximity: true, tpms: true, surroundView: true });
  try {
    for (let i = 0; i < 5; i++) shared.update(0.1, pose, 'D', 2.5, true, undefined, () => [leftWall, rightWall], 0);
    assert(shared.surroundView.active && shared.surroundView.reason === 'NARROW_PASSAGE', 'SharedVehicleData propagates narrow-passage 360');

    const su7 = new SU7CenterDisplay();
    texts.length = 0;
    su7.update({ speedKmh: 9, rpm: 0, gear: 'D', ignitionOn: true, sharedVehicle: shared }, 0.2);
    assert(su7.isParkingView && texts.some(t => t.includes('窄路')) && texts.includes('3D环视') && texts.includes('窄路双侧'), 'SU7 auto-switches to 4-angle HyperOS 360 view');
    const su7Pick = su7.click(new THREE.Vector2(695 / 1024, 1 - 588 / 620));
    assert(su7Pick.consumed && su7Pick.setAngle === 'SIDE_NARROW', 'SU7 dock selects direct SIDE_NARROW angle');

    const qin = new QinPlusDisplay(true);
    texts.length = 0;
    qin.update({ speedKmh: 9, rpm: 0, gear: 'D', ignitionOn: true, sharedVehicle: shared }, 0.2);
    assert(qin.isParkingView && texts.some(t => t.includes('窄路')) && texts.includes('3D环视') && texts.includes('窄路双侧'), 'Qin Plus auto-switches to 4-angle DiLink 360 view');

    const tank = new Tank500Display(true);
    const tankSnap = new VehicleDynamics(createTank500Hi4TPhysicsConfig()).getSnapshot();
    texts.length = 0;
    tank.update({ speedKmh: 9, rpm: 1200, gear: 'D', ignitionOn: true, hybrid: tankSnap.powertrain.hybrid, sharedVehicle: shared }, 0.2);
    assert(tank.isParkingView && texts.some(t => t.includes('窄路')) && texts.includes('3D环视') && texts.includes('窄路双侧'), 'Tank 500 auto-switches to 4-angle 360 view');
    // Dispose Tank500Display resources cleanly
    tank.traverse(o => {
      if ('geometry' in o && o.geometry) (o.geometry as { dispose(): void }).dispose();
      if ('material' in o && o.material) (o.material as { dispose(): void }).dispose();
    });
    tank.texture.dispose();
    qin.traverse(o => {
      if ('geometry' in o && o.geometry) (o.geometry as { dispose(): void }).dispose();
      if ('material' in o && o.material) (o.material as { dispose(): void }).dispose();
    });
    qin.texture.dispose();
    su7.texture.dispose();
  } finally {
    shared.dispose();
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
  }

  return { assertions };
}
