import * as T from 'three';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../VehicleDimensions';
import { createVehicleOBB } from '../physics/CollisionSystem';
import { BMW_M4_FRONT_OVERHANG, BMW_M4_REAR_OVERHANG } from './BMWM42026VisualConfig';
import { VehicleAssetRegistry } from './VehicleAssetRegistry';
import { VehicleLighting } from './VehicleLighting';
import { VehicleVisual } from './VehicleVisual';
import type { VehicleVisualConfig } from './VehicleVisualConfig';

/** Geometry, live display visibility and runtime light routing for the G82 cabin. */
export function runBMWM42026VisualSelfTest(config: VehicleVisualConfig) {
  const mock = typeof document === 'undefined';
  if (mock) {
    const context = new Proxy({}, { get: (_target, name: string) => name === 'measureText'
      ? (value: string) => ({ width: value.length * 12 }) : name.startsWith('create')
        ? () => ({ addColorStop() {} }) : () => {}, set: () => true });
    Object.defineProperty(globalThis, 'document', { configurable: true,
      value: { createElement: () => ({ width: 1, height: 1, getContext: () => context }) } });
  }
  const require = (ok: unknown, issue: string): void => { if (!ok) throw new Error(`M4 visual: ${issue}`); };
  const assets = new VehicleAssetRegistry();
  const visual = new VehicleVisual(config, assets);
  const lamps = new VehicleLighting(visual);
  try {
    require(config.instrumentCluster.displayStyle === 'bmw-m-digital', 'dedicated M instrument artwork');
    const eye = new T.Vector3(...config.driverEyePosition);
    const ray = new T.Raycaster(); ray.layers.enableAll();
    visual.root.updateMatrixWorld(true);
    const surfaces: T.Mesh[] = [];
    let triangles = 0;
    let meshes = 0;
    visual.root.traverse(object => {
      if (!(object instanceof T.Mesh)) return;
      meshes++;
      const pos = object.geometry.getAttribute('position');
      require(pos !== undefined && pos.array.every(Number.isFinite), `${object.name} positions`);
      triangles += (object.geometry.index?.count ?? pos.count) / 3;
      if ((Array.isArray(object.material) ? object.material : [object.material]).every(m => !m.transparent)) surfaces.push(object);
    });
    const bounds = visual.getVisualBodyBounds();
    require(bounds.max.y >= config.dimensions.height - .010 && bounds.max.y <= config.dimensions.height + .010, 'roof crown agrees with vehicle height');
    require(Math.abs(bounds.max.z - bounds.min.z - config.dimensions.length) < .085, 'bumper geometry agrees with length');
    const axle = config.dimensions.wheelBase / 2;
    require(Math.abs(bounds.min.z + axle + BMW_M4_FRONT_OVERHANG) < .050, 'front overhang agrees with drawing');
    require(Math.abs(bounds.max.z - axle - BMW_M4_REAR_OVERHANG) < .050, 'rear overhang agrees with drawing');
    const offset = (BMW_M4_REAR_OVERHANG - BMW_M4_FRONT_OVERHANG) / 2;
    const collider = createVehicleOBB({ x: 4, z: -1, yaw: Math.PI / 2 }, config.collisionDimensions);
    require(Math.abs(collider.center.x - 4 - offset) < 1e-9 && Math.abs(collider.center.z + 1) < 1e-9,
      'longitudinal body offset rotates with the vehicle');
    require(meshes < 205 && triangles < 52000, `mesh and triangle budget (${meshes}, ${triangles})`);
    for (const side of ['driver', 'passenger']) {
      const assembly = visual.root.getObjectByName(`M4 ${side} door switch assembly`)!;
      const controls = assembly.getObjectByName('M4 window and mirror controls') as T.Mesh;
      const cradle = assembly.getObjectByName('M4 recessed door switch cradle') as T.Mesh;
      require(controls && cradle, `${side} window switches have their own armrest pocket`);
      const points = controls.geometry.getAttribute('position');
      for (let index = 0; index < points.count; index++) {
        const point = controls.localToWorld(new T.Vector3().fromBufferAttribute(points, index));
        ray.set(point.clone().add(new T.Vector3(0, .01, 0)), new T.Vector3(0, -1, 0));
        ray.far = .03;
        const hit = ray.intersectObject(cradle, false)[0];
        require(hit && hit.distance > .011 && hit.distance < .018,
          `${side} window switch vertex ${index} clears the pocket without intersecting`);
      }
    }
    const anchors = localWheelPositions(config.dimensions);
    for (const id of VEHICLE_WHEEL_IDS) {
      const { x, y, z } = anchors[id];
      require(visual.wheelPivots[id].position.distanceTo(new T.Vector3(x, y - (config.staticBodyOffsetY ?? 0), z)) < 1e-8, `${id} visual pivot`);
      ray.set(new T.Vector3(Math.sign(x) * 1.04, y + .241, z + .257), new T.Vector3(-Math.sign(x), 0, 0));
      ray.far = .47;
      require(ray.intersectObjects(surfaces.filter(mesh => mesh.name === 'M4 intake and wheelhouse lining'), false).length > 0,
        `${id} has an opaque inner wheelhouse behind the arch`);
    }
    for (const name of ['M4 live instrument face', 'M4 live center display']) {
      const screen = visual.root.getObjectByName(name);
      require(screen instanceof T.Mesh, `${name} is installed`);
      for (const x of [-.08, 0, .08]) for (const y of [-.021, .021]) {
        const target = screen!.localToWorld(new T.Vector3(x, y, .0005));
        ray.set(eye, target.clone().sub(eye).normalize());
        ray.far = eye.distanceTo(target) - .001;
        const hit = ray.intersectObjects(surfaces.filter(o => o !== screen), false)[0];
        require(!hit, `${name} readout unobstructed at ${x}, ${y}${hit ? ` (hit ${hit.object.name})` : ''}`);
      }
    }
    const cockpit = visual.cockpitRoot;
    const roundel = visual.root.getObjectByName('M4 ambient-lit enamel steering roundel') as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>;
    require(roundel?.material instanceof T.MeshPhysicalMaterial && roundel.material.toneMapped &&
      roundel.material.emissive.getHex() === 0 && roundel.material.emissiveIntensity === 0,
      'steering roundel uses ambient-lit enamel with zero emissive colour');
    const wheel = cockpit.steeringWheelRotationGroup;
    const downshift = wheel.getObjectByName('M4 wheel-mounted downshift paddle');
    const upshift = wheel.getObjectByName('M4 wheel-mounted upshift paddle');
    require(downshift?.parent === wheel && upshift?.parent === wheel, 'both shift paddles are mounted on the rotating wheel');
    require(downshift!.position.x < -.10 && upshift!.position.x > .10 &&
      downshift!.position.z < -.04 && upshift!.position.z < -.04, 'left and right paddle backs are behind the horizontal spokes');
    const centredPaddle = downshift!.getWorldPosition(new T.Vector3());
    cockpit.setSteeringWheelAngle(Math.PI / 4);
    require(downshift!.getWorldPosition(new T.Vector3()).distanceTo(centredPaddle) > .05, 'paddles turn with the wheel');
    cockpit.setSteeringWheelAngle(0);
    for (const [preset, mode] of [['M1', 'SPORT'], ['M2', 'SPORT_PLUS']] as const) {
      const button = wheel.getObjectByName(`M4 red ${preset} preset key`);
      require(button instanceof T.Mesh, `${preset} is mounted on the wheel`);
      const target = button!.getWorldPosition(new T.Vector3());
      ray.set(eye, target.clone().sub(eye).normalize());
      ray.far = eye.distanceTo(target) + .02;
      require(cockpit.handleDisplayClickAction(ray).driveMode === mode, `${preset} selects the matching drive calibration`);
    }
    const head = surfaces.find(m => m.userData.lightingOutput === 'head') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    const tail = surfaces.find(m => m.userData.lightingOutput === 'tail') as typeof head;
    require(head && tail && head.material.emissiveIntensity === 0 && tail.material.emissiveIntensity === 0, 'unpowered lamps are dark');
    lamps.setMode('low');
    require(head.material.emissiveIntensity > 0 && tail.material.emissiveIntensity > 0, 'beam and fibre optics follow the lamp controller');
    const telemetry = { speedKmh: 0, rpm: 750, gear: 'P', ignitionOn: true, ambientDaylight: 0, indicators: { headlights: true } };
    visual.cockpitRoot.updateInstruments(telemetry, 1);
    const centerScreen = visual.root.getObjectByName('M4 live center display') as T.Mesh<T.PlaneGeometry>;
    const clickScreen = (x: number, y: number) => {
      const { width, height } = centerScreen.geometry.parameters;
      const target = centerScreen.localToWorld(new T.Vector3((x - .5) * width, (y - .5) * height, 0));
      ray.set(eye, target.clone().sub(eye).normalize());
      ray.far = eye.distanceTo(target) + .002;
      return cockpit.handleDisplayClickAction(ray);
    };
    require(clickScreen(.615, .055).consumed, 'M Setup tab can be opened');
    require(clickScreen(.74, .67).driveMode === 'SPORT_PLUS', 'M Setup M2 preset selects SPORT PLUS');
    require(clickScreen(.35, .67).driveMode === 'NORMAL', 'M Setup ROAD preset restores normal driving');
    const ribbon = visual.root.getObjectByName('M4 ambient vent and door ribbons') as typeof head;
    require(ribbon.material.emissiveIntensity > .3, 'night door lighting responds to lamps');
    require(visual.cockpitRoot.cycleCenterDisplayPage(), 'center display can change pages');
    visual.cockpitRoot.updateInstruments({ ...telemetry, gear: 'R' }, 1);
    require(visual.cockpitRoot.isParkingViewActive() && visual.cockpitRoot.getParkingCameraTarget()?.splitBirdEye === false,
      'reverse uses the existing rear camera');
    visual.cockpitRoot.updateInstruments({ ...telemetry, ignitionOn: false }, 1);
    require(ribbon.material.emissiveIntensity < .005 && !visual.cockpitRoot.cycleCenterDisplayPage(), 'lighting and display power down');
    return { meshes, triangles };
  } finally {
    lamps.dispose();
    visual.dispose();
    assets.dispose();
    if (mock) Reflect.deleteProperty(globalThis, 'document');
  }
}
