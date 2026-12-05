import { Box3, Euler, Group, Mesh, Raycaster, Vector3 } from 'three';
import { DriverCamera } from '../../camera/DriverCamera';
import { VEHICLE_CATALOG } from '../VehicleCatalog';
import { VehicleVisual } from './VehicleVisual';

/** Actual opaque geometry, including independent cabins, bonnets and displays. */
export function runDriverSightlineSelfTest() {
  let rays = 0;
  const assert = (ok: boolean, message: string) => {
    if (!ok) throw new Error(`Driver sightline: ${message}`);
  };
  const needsDocument = typeof document === 'undefined';
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get: (_, key: string) => key === 'measureText' ? (s: string) => ({ width: s.length * 12 }) :
      key.startsWith('create') ? () => ({ addColorStop() {} }) : () => {}, set: () => true,
  });
  if (needsDocument) Object.defineProperty(globalThis, 'document', {
    configurable: true, value: { createElement: () => ({ width: 1, height: 1, getContext: () => context }) },
  });
  try {
    for (const car of VEHICLE_CATALOG) {
      const config = car.visualConfig, visual = new VehicleVisual(config);
      try {
        assert(config.cabin.roofY - config.driverEyePosition[1] >= .13, `${car.id}: eye/head must fit under roof`);
        const opaque: Mesh[] = [];
        visual.root.traverse(object => {
          if (object instanceof Mesh && (Array.isArray(object.material) ? object.material : [object.material])
            .some(material => !material.transparent || material.opacity >= .98)) opaque.push(object);
        });
        const driver = new DriverCamera({ driverEyePosition: config.driverEyePosition });
        visual.root.updateMatrixWorld(true);
        const centerScreen = visual.cockpitRoot.getParkingCameraTarget()?.mesh;
        if (centerScreen) assert(new Box3().setFromObject(centerScreen).max.y <= config.driverEyePosition[1] - .09,
          `${car.id}: center display rises too close to the eye horizon`);
        const ray = new Raycaster(); ray.layers.enableAll();
        for (const yaw of [0, 1.2]) for (const grade of [0, -.16, .16]) for (const squat of [0, -.05, .05]) {
          visual.setWorldPose(0, 0, 0, yaw, grade + squat);
          visual.root.updateMatrixWorld(true);
          const camera = driver.update(visual.root, 0, grade);
          const eye = driver.getWorldEyePosition();
          for (const distance of [20, 35, 65]) for (const lateral of [-.65, 0, .65]) {
            const target = new Vector3(config.driverEyePosition[0] + lateral, distance * Math.tan(grade), -distance)
              .applyAxisAngle(new Vector3(0, 1, 0), yaw);
            ray.set(eye, target.clone().sub(eye).normalize());
            ray.far = eye.distanceTo(target) - .01;
            const hit = ray.intersectObjects(opaque, false)[0];
            assert(!hit, `${car.id}: grade=${grade}, squat=${squat}, road=${distance}m blocked by ${hit?.object.name}`);
            const projected = target.project(camera);
            assert(Math.abs(projected.y) < .8 && Math.abs(projected.x) < .9,
              `${car.id}: road outside neutral camera frame`);
            rays++;
          }
        }
      } finally { visual.dispose(); }
    }
  } finally { if (needsDocument) Reflect.deleteProperty(globalThis, 'document'); }

  // Road-relative neck compensation: do not flatten hills or change the eye,
  // yaw, roll, head-look range, or exact-pose users that omit the road reference.
  const root = new Group();
  const setPitch = (pitch: number) => root.rotation.set(pitch, .7, .04, 'YXZ');
  const sample = (hz: number) => {
    const camera = new DriverCamera({ driverEyePosition: [0, 1.2, .2] });
    camera.update(root, 0, .18);
    setPitch(.24);
    for (let i = 0; i < hz; i++) camera.update(root, 1 / hz, .18);
    return new Euler().setFromQuaternion(camera.camera.quaternion, 'YXZ').x;
  };
  setPitch(.18); const at60 = sample(60);
  setPitch(.18); const at120 = sample(120);
  assert(Math.abs(at60 - (.18 + .06 * .35)) < 1e-8 && Math.abs(at60 - at120) < 1e-8,
    'compensation must preserve grade and converge independently of frame rate');
  const driver = new DriverCamera({ driverEyePosition: [0, 1.2, .2] });
  driver.update(root, 0);
  assert(driver.camera.quaternion.angleTo(root.quaternion) < 1e-7, 'omitted reference retains exact body pose');
  driver.update(root, 0, .18);
  const expectedEye = new Vector3(0, 1.2, .2).applyQuaternion(root.quaternion);
  assert(driver.getWorldEyePosition().distanceTo(expectedEye) < 1e-10, 'neck compensation cannot move the physical eye');
  for (const pitch of [-.06, 0, .5]) {
    setPitch(pitch); driver.update(root, 0, 0);
    const attitude = new Euler().setFromQuaternion(driver.camera.quaternion, 'YXZ');
    assert(Math.abs(attitude.x - (pitch - Math.max(-Math.PI / 30, Math.min(Math.PI / 30, pitch * .65)))) < 1e-8,
      'braking/acceleration compensation must remain bounded');
    assert(Math.abs(attitude.y - .7) < 1e-8 && Math.abs(attitude.z - .04) < 1e-8, 'compensation preserves yaw and roll');
  }
  return { vehicles: VEHICLE_CATALOG.length, rays, compensatedPitch: at60 };
}
