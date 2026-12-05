import * as T from 'three';
import { createVehiclePhysicsConfig, getVehicleDescriptor, getNextVehicleId, isVehicleId } from '../VehicleCatalog';
import { localWheelPositions, VEHICLE_WHEEL_IDS } from '../VehicleDimensions';
import { validateVehiclePlatformConfig } from '../config/validateVehiclePlatformConfig';
import { VehicleDynamics } from '../physics/VehicleDynamics';
import { VehicleVisual } from './VehicleVisual';
import { VehicleAssetRegistry } from './VehicleAssetRegistry';
import { VehicleLighting } from './VehicleLighting';
import { VehicleLightingController } from '../control/VehicleLightingController';
import { createNeutralVehicleInputState } from '../../input/VehicleInputState';
import { createDefaultDynamicsProfile, resolveADASVehicleDynamicsProfile } from '../adas/ADASVehicleDynamics';
import { createLaneObservation } from '../../world/navigation/LaneObservation';
import { LateralAssistController } from '../control/LateralAssistController';
import { LaneAssistMode, LaneAssistStateController } from '../control/LaneAssistState';
import { resolveVehicleHUDProfile } from '../hud/VehicleHUDProfile';
import { createVehicleAcousticTelemetry } from '../../audio/AcousticTelemetry';
import { createAcousticMixState, evaluateVehicleAcoustics } from '../../audio/VehicleAcousticModel';
import { SharedVehicleData } from '../SharedVehicleData';
import { createTPMSState } from '../TPMSState';
import type { InstrumentTelemetry } from './InstrumentCluster';

/** Dedicated 2026 15th-Gen Nissan Sylphy (1.6L CVT Flagship) physics, cabin, sightline, lighting & acoustic check. */
export function runSylphy2026SelfTest() {
  let assertions = 0;
  const assert = (ok: boolean, message: string) => {
    assertions++;
    if (!ok) throw new Error('Sylphy 2026: ' + message);
  };

  const id = 'nissan-sylphy-2026';
  const d = getVehicleDescriptor(id);
  const c = createVehiclePhysicsConfig(id);
  const v = d.visualConfig;

  assert(
    isVehicleId(id) && getNextVehicleId('volkswagen-magotan-b9-2024') === id && getNextVehicleId(id) === 'mazda-mx5-club-softtop-2026' && getNextVehicleId('mazda-mx5-club-softtop-2026') === 'family-sedan',
    'stable selectable/save ID appended without reordering',
  );
  validateVehiclePlatformConfig(c, v);

  const massProbe = new VehicleDynamics(createVehiclePhysicsConfig(id));
  assert(
    Math.abs(massProbe.effectiveVehicleMass - 1338) < 1e-6 &&
      c.wheelBase === 2.712 &&
      c.width === 1.825 &&
      c.length === 4.656 &&
      v.dimensions.height === 1.448,
    'published 15th-gen Sylphy dimensions and default fueled mass',
  );
  assert(
    c.transmission.type === 'CVT' &&
      Object.keys(c.transmission.gearRatios).length === 0 &&
      c.frontTorqueSplit === 1 &&
      !c.awd &&
      !c.mildHybrid &&
      !c.engine.turbo?.enabled,
    '1.6L NA front-drive continuous CVT powertrain',
  );

  const peakPower = Math.max(...c.engine.torqueCurve.map(p => p.rpm * Math.PI / 30 * p.torque));
  const peakTorque = Math.max(...c.engine.torqueCurve.map(p => p.torque));
  assert(Math.abs(peakPower - 99000) < 1e-4 && peakTorque === 159, 'published 99 kW / 159 N·m engine curve');
  assert(
    c.suspension.kinematics?.front.topology === 'MACPHERSON' &&
      c.suspension.kinematics.rear.topology === 'TORSION_BEAM',
    'MacPherson front / Torsion Beam rear suspension topology',
  );
  assert(
    d.capabilities.cruiseControl &&
      d.capabilities.lka &&
      d.capabilities.lcc &&
      d.capabilities.autoHold &&
      d.capabilities.electronicParkingBrake &&
      d.capabilities.tpms &&
      d.capabilities.navigation &&
      !d.capabilities.acc &&
      !d.capabilities.bsd,
    'installed Flagship capabilities',
  );

  // Spawn config isolation
  c.engine.torqueCurve[0]!.torque = 1;
  c.transmission.cvt!.targetRPMCurve[0]!.rpm = 1;
  assert(
    createVehiclePhysicsConfig(id).engine.torqueCurve[0]!.torque !== 1 &&
      createVehiclePhysicsConfig(id).transmission.cvt!.targetRPMCurve[0]!.rpm !== 1,
    'spawn config does not contaminate descriptor',
  );

  const neutral = createNeutralVehicleInputState();

  // Cold start crank/flare/idle settle
  const cold = new VehicleDynamics(createVehiclePhysicsConfig(id), { engineRunning: false, driveSelector: 'P' });
  assert(cold.requestEngineStart(), 'normal ignition command starts cold engine');
  for (let n = 0; n < 420; n++) cold.stepFixed(1 / 120, neutral);
  assert(
    cold.getSnapshot().engineRunning && cold.getSnapshot().rpm > 600 && cold.getSnapshot().rpm < 900,
    'crank/flare settles to ~700 rpm warm idle',
  );

  // CVT converter creep + Auto Hold
  const creep = new VehicleDynamics(createVehiclePhysicsConfig(id), { driveSelector: 'D' });
  for (let n = 0; n < 600; n++) creep.stepFixed(1 / 120, neutral);
  assert(creep.getSnapshot().speed > 0.1 && creep.getSnapshot().speed < 3, 'physical CVT converter creep');

  const held = new VehicleDynamics(createVehiclePhysicsConfig(id), { driveSelector: 'D' });
  held.autoHold!.setEnabled(true);
  for (let n = 0; n < 120; n++) held.stepFixed(1 / 120, { ...neutral, brake: 0.7 });
  for (let n = 0; n < 240; n++) held.stepFixed(1 / 120, neutral);
  assert(held.getSnapshot().autoHold.holding && Math.abs(held.getSnapshot().speed) < 0.1, 'Auto Hold counters CVT creep');
  for (let n = 0; n < 360; n++) held.stepFixed(1 / 120, { ...neutral, throttle: 0.35 });
  assert(!held.getSnapshot().autoHold.holding && held.getSnapshot().speed > 0.5, 'Auto Hold releases cleanly on throttle');

  // Light vs Heavy throttle CVT continuous ratio sweep (no stepped shifts)
  const runCVTPass = (throttle: number, seconds: number) => {
    const car = new VehicleDynamics(createVehiclePhysicsConfig(id), { driveSelector: 'D' });
    let s = car.getSnapshot();
    let prevRatio = s.transmission.cvt!.ratio;
    for (let step = 0; step < seconds * 120; step++) {
      s = car.stepFixed(1 / 120, { ...neutral, throttle });
      assert([s.speed, s.rpm, s.x, s.z, s.yaw, s.chassis.pitch, s.chassis.roll].every(Number.isFinite) && !s.recoveredFromInvalidState,
        'finite CVT dynamics');
      assert(s.transmission.currentPhysicalGear === null && !s.transmission.shiftInProgress, 'continuous CVT has no stepped shifts');
      const ratio = s.transmission.cvt!.ratio;
      assert(
        Math.abs(ratio - prevRatio) <= c.transmission.cvt!.ratioChangeRate / 120 + 1e-8,
        'continuous ratio slew rate',
      );
      prevRatio = ratio;
    }
    return s;
  };
  const lightPass = runCVTPass(0.20, 12);
  const wotPass = runCVTPass(1.00, 12);
  assert(lightPass.rpm < 2200 && lightPass.speed > 3, `light throttle keeps calm low RPM (${lightPass.rpm.toFixed(0)} rpm, ${lightPass.speedKmh.toFixed(1)} km/h)`);
  assert(
    wotPass.rpm > lightPass.rpm + 2800 && wotPass.rpm > 5200 && wotPass.speedKmh > 80 && wotPass.speedKmh < 145,
    `heavy throttle climbs to high RPM with 1.6L family acceleration (${wotPass.rpm.toFixed(0)} rpm, ${wotPass.speedKmh.toFixed(1)} km/h)`,
  );

  // Full acceleration -> coast -> brake -> reverse interlock & reverse
  const car = new VehicleDynamics(createVehiclePhysicsConfig(id), { driveSelector: 'D' });
  let s = car.getSnapshot();
  for (let step = 0; step < 12 * 120; step++) s = car.stepFixed(1 / 120, { ...neutral, throttle: 0.75 });
  const forwardSpeedKmh = s.speedKmh;
  assert(s.differential.axle === 'front' && !s.rearDifferential && !s.awd, 'runtime propulsion only at front axle');
  assert(!car.requestDriveSelector('R', 1), 'moving reverse interlock');
  for (let step = 0; step < 240; step++) s = car.stepFixed(1 / 120, neutral);
  assert(s.speedKmh < forwardSpeedKmh, `coasting slows vehicle (${forwardSpeedKmh.toFixed(2)} -> ${s.speedKmh.toFixed(2)})`);
  for (let step = 0; step < 8 * 120; step++) s = car.stepFixed(1 / 120, { ...neutral, brake: 1 });
  assert(Math.abs(s.speed) < 0.3, 'physical service braking stops vehicle');
  assert(car.requestDriveSelector('R', 1), 'stationary brake-gated reverse selector');
  for (let step = 0; step < 3 * 120; step++) s = car.stepFixed(1 / 120, { ...neutral, throttle: 0.35 });
  assert(s.speed < -0.5 && s.transmission.selectedMode === 'R', 'reverse torque path');
  assert(s.tpmsState.available && s.tpmsState.frontLeft.valid, 'TPMS from physical tyres');

  // Steering response & high-speed straight-line stability
  const steeringCar = new VehicleDynamics(createVehiclePhysicsConfig(id), { driveSelector: 'D', speed: 10, engineRPM: 1800 });
  for (let n = 0; n < 120; n++) steeringCar.stepFixed(1 / 120, { ...neutral, throttle: 0.25, steering: 0.22 });
  assert(Math.abs(steeringCar.getSnapshot().yaw) > 0.005 && Number.isFinite(steeringCar.getSnapshot().yaw), 'normal steering rotates chassis');

  const highSpeedCar = new VehicleDynamics(createVehiclePhysicsConfig(id), { driveSelector: 'D', speed: 33.3, engineRPM: 2200 });
  for (let n = 0; n < 240; n++) highSpeedCar.stepFixed(1 / 120, { ...neutral, throttle: 0.22 });
  const hs = highSpeedCar.getSnapshot();
  assert(Math.abs(hs.yaw) < 1e-5 && Math.abs(hs.chassis.roll) < 1e-4, 'high-speed straight-line stability');

  // ADAS / ProPILOT Lateral Assist & HUD
  const dynamics = resolveADASVehicleDynamicsProfile(createVehiclePhysicsConfig(id), v.dimensions, car.getSnapshot(), createDefaultDynamicsProfile());
  assert(dynamics.powertrainKind === 'ice' && Math.abs(dynamics.ratedPowerW - 99000) < 1e-4 && !dynamics.hasSteppedGearbox, 'ADAS profile matches 99 kW CVT');
  const lateral = new LateralAssistController();
  lateral.configure(d.physicsConfig.lateralAssist, d.physicsConfig.steering, d.physicsConfig.wheelBase);
  const selection = new LaneAssistStateController();
  selection.setAvailability(true, true, true);
  const lane = {
    ...createLaneObservation(),
    valid: true,
    laneId: 'sylphy-local',
    laneWidth: 3.5,
    confidence: 1,
    distanceToLeftBoundary: 2.35,
    distanceToRightBoundary: 1.15,
    lateralOffset: 0.6,
    lookAheadLateralOffset: 0.6,
    lookAheadDistance: 32,
  };
  const context = { speed: 28, lateralVelocity: 0, yawRate: 0, driverSteering: 0, operational: true, forwardGear: true, suspended: false, leftSignal: false, rightSignal: false };
  selection.setMode(LaneAssistMode.WARNING_ONLY);
  selection.applyTo(lateral);
  for (let n = 0; n < 120; n++) lateral.update(1 / 120, lane, context);
  assert(lateral.output.steeringAssist === 0, 'LDW does not steer');
  selection.setMode(LaneAssistMode.CENTERING_ASSIST);
  selection.applyTo(lateral);
  for (let n = 0; n < 360; n++) lateral.update(1 / 120, lane, context);
  assert(lateral.output.controller === 'LCC' && lateral.output.steeringAssist < 0, 'LCC produces bounded steering request');
  lateral.update(1 / 120, lane, { ...context, driverSteering: 0.9 });
  assert(lateral.output.authority === 0, 'driver override retains priority');

  const hud = resolveVehicleHUDProfile(id);
  assert(hud.vehicleId === id && Number.isFinite(hud.defaultCenterYM) && hud.minCenterYM < hud.maxCenterYM, 'HUD uses vehicle optical anchors');

  // Acoustic profile: load tracking, continuous CVT, interior vs exterior insulation
  const telemetry = createVehicleAcousticTelemetry();
  Object.assign(telemetry, {
    hasCombustion: true,
    engineRunning: true,
    vehicleOperational: true,
    driveAvailable: true,
    driving: true,
    ignitionPhase: 'RUNNING',
    rpm: 2400,
    throttle: 0.2,
    engineLoad: 0.2,
    transmissionRatio: 0.85,
  });
  const mix = createAcousticMixState();
  evaluateVehicleAcoustics(mix, d.acousticProfile, telemetry, 0.1, true);
  const lowCutoff = mix.exhaustCutoffHz;
  telemetry.engineLoad = telemetry.throttle = 0.9;
  telemetry.rpm = 5600;
  evaluateVehicleAcoustics(mix, d.acousticProfile, telemetry, 0.1, true);
  assert(
    mix.exhaustCutoffHz > lowCutoff &&
      d.acousticProfile.engine!.overrun.popIntensity === 0 &&
      d.acousticProfile.transmission.type === 'CVT' &&
      d.acousticProfile.transmission.shiftEventStyle === 'NONE',
    'load-dependent 1.6 NA tone and continuous CVT transmission',
  );
  const interior = createAcousticMixState();
  const exterior = createAcousticMixState();
  for (let n = 0; n < 40; n++) {
    telemetry.cockpit = true;
    evaluateVehicleAcoustics(interior, d.acousticProfile, telemetry, 0.04, true);
    telemetry.cockpit = false;
    evaluateVehicleAcoustics(exterior, d.acousticProfile, telemetry, 0.04, true);
  }
  assert(
    interior.cabinEngineLowpassHz < exterior.cabinEngineLowpassHz &&
      interior.exhaustPrimaryGain < exterior.exhaustPrimaryGain,
    'independent interior/exterior cabin insulation',
  );

  // 3D Exterior, Wheels, Dual-Screen Cabin, Sightlines & Lighting
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const texts: string[] = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => {
        const cv = { width: 0, height: 0, getContext: () => ctx };
        const ctx = new Proxy<Record<string, unknown>>({}, {
          get(target, key: string) {
            if (key in target) return target[key];
            if (key === 'fillText') return (txt: string) => texts.push(txt);
            if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => ({ addColorStop: () => undefined });
            return (...args: unknown[]) => {
              if (args.some(val => typeof val === 'number' && !Number.isFinite(val))) throw new Error('nonfinite display ' + key);
            };
          },
          set(target, key: string, value) { target[key] = value; return true; },
        });
        return cv;
      },
    },
  });

  const assets = new VehicleAssetRegistry();
  let a: VehicleVisual | undefined;
  let b: VehicleVisual | undefined;
  let lights: VehicleLighting | undefined;
  const shared = new SharedVehicleData({ lanes: true, navigation: true, proximity: true, tpms: true });
  let meshes = 0;
  let vertices = 0;
  let screenRays = 0;

  try {
    VehicleVisual.prepareAssets(v, assets);
    a = new VehicleVisual(v, assets);
    b = new VehicleVisual(v, assets);
    a.root.updateMatrixWorld(true);
    assert(!a.root.getObjectByName('Simplified cabin seats'), 'dedicated complete 3D cabin');

    for (const wheel of VEHICLE_WHEEL_IDS) {
      const p = localWheelPositions(v.dimensions)[wheel];
      assert(
        a.wheelPivots[wheel].position.distanceTo(new T.Vector3(p.x, p.y - (v.staticBodyOffsetY ?? 0), p.z)) < 1e-8,
        'physical wheel datum ' + wheel,
      );
    }

    a.root.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      meshes++;
      const p = o.geometry.getAttribute('position');
      vertices += p.count;
      for (let n = 0; n < p.count; n++) {
        if (![p.getX(n), p.getY(n), p.getZ(n)].every(Number.isFinite)) throw new Error('nonfinite mesh ' + o.name);
      }
    });
    assert(meshes < 180 && vertices < 150000, 'bounded procedural resource count ' + meshes + '/' + vertices);

    const body = a.getVisualBodyBounds();
    const size = body.getSize(new T.Vector3());
    assert(
      size.x <= v.vehicleWidth + 0.03 && size.z <= v.vehicleLength + 0.08 && body.max.y <= v.dimensions.height + 0.008,
      'collision/body envelope ' + size.toArray() + '/' + body.max.y,
    );

    const screens = ['Sylphy independent digital instrument face', 'Sylphy 12.3 inch center display live face'];
    const eye = new T.Vector3(...v.driverEyePosition);
    const ray = new T.Raycaster();
    ray.layers.enableAll();
    for (const name of screens) {
      const first = a.root.getObjectByName(name) as T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>;
      const second = b.root.getObjectByName(name) as T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>;
      assert(!!first && first.material !== second.material && first.material.emissiveMap !== second.material.emissiveMap, 'screen isolation ' + name);
      const params = first.geometry.parameters;
      for (const x of [-0.42, 0, 0.42]) {
        for (const y of [-0.40, 0, 0.40]) {
          const target = first.localToWorld(new T.Vector3(params.width * x, params.height * y, 0));
          ray.set(eye, target.clone().sub(eye).normalize());
          ray.far = eye.distanceTo(target) - 0.002;
          const hits = ray.intersectObject(a.root, true);
          assert(hits.length === 0, 'clear screen sightline ' + name + ' ' + x + '/' + y + ' ' + hits.map(h => h.object.name).join(','));
          screenRays++;
        }
      }
    }

    const rim = a.root.getObjectByName('Sylphy two-spoke flat-bottom steering rim')!;
    assert(!!rim, 'flat-bottom two-spoke steering rim exists');
    for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      a.setSteeringWheelAngle(angle);
      a.root.updateMatrixWorld(true);
      for (let n = 0; n < 16; n++) {
        const theta = (n / 16) * Math.PI * 2;
        const ry = Math.max(-v.steeringWheelRadius * 0.88, Math.sin(theta) * v.steeringWheelRadius);
        const target = rim.localToWorld(new T.Vector3(Math.cos(theta) * v.steeringWheelRadius, ry, 0));
        ray.set(eye, target.clone().sub(eye).normalize());
        ray.far = eye.distanceTo(target) - 0.022;
        const hits = ray.intersectObject(a.root, true).filter(h => !a!.cockpitRoot.steeringWheelBase.getObjectById(h.object.id));
        assert(hits.length === 0, 'wheel has cabin clearance ' + angle + '/' + n + ' ' + hits.map(h => h.object.name).join(','));
      }
    }
    a.setSteeringWheelAngle(0);

    shared.publishTPMS(s.tpmsState);
    const t: InstrumentTelemetry = {
      ignitionOn: true,
      engineRunning: true,
      speedKmh: 76,
      rpm: 2150,
      gear: 'D',
      driveMode: 'NORMAL',
      fuelLevel: 0.65,
      sharedVehicle: shared,
      tpmsState: s.tpmsState,
      laneAssist: selection.state,
      ambientDaylight: 0.02,
      indicators: { headlights: true },
    };
    a.updateInstruments(t, 1);
    assert(texts.includes('76') && texts.includes('D') && texts.some(txt => txt.includes('第十五代轩逸')), 'dual live displays active');
    for (let n = 0; n < 3; n++) assert(a.cockpitRoot.cycleCenterDisplayPage(), 'center display page cycle control');
    a.updateInstruments(t, 1);
    assert(texts.some(txt => txt.includes('全景影像')), 'center parking page selection');
    a.updateInstruments({ ...t, gear: 'R' }, 1);
    assert(texts.some(txt => txt.includes('倒车影像')), 'reverse page override');
    a.updateInstruments({ ...t, tpmsState: createTPMSState(true) }, 1);

    const face = a.root.getObjectByName(screens[1]!) as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    const other = b.root.getObjectByName(screens[1]!) as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    const otherLevel = other.material.emissiveIntensity;
    a.updateInstruments({ ...t, ignitionOn: false, engineRunning: false }, 1);
    assert(face.material.emissiveIntensity === 0 && other.material.emissiveIntensity === otherLevel, 'shutdown and mutable screen isolation');

    lights = new VehicleLighting(a);
    const lc = new VehicleLightingController();
    lc.setMainLightMode('high');
    const lightState = lc.update(0, { ...neutral, hazard: true, brake: 0.5 }, { ignitionOn: true, actualGear: 'R', steeringWheelAngle: 0 });
    lights.applyState(lightState, true);
    for (const key of ['head', 'position', 'tail', 'brake', 'reverse', 'left', 'right']) {
      const lamps: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[] = [];
      a.exteriorRoot.traverse(o => { if (o instanceof T.Mesh && o.userData.lightingOutput === key) lamps.push(o); });
      assert(lamps.length > 0 && lamps.every(l => l.material.emissiveIntensity > 0), 'shared controller drives ' + key);
    }

    const geo = (a.root.getObjectByName('Sylphy continuous body panels') as T.Mesh).geometry;
    assert(geo === (b.root.getObjectByName('Sylphy continuous body panels') as T.Mesh).geometry, 'registry shares immutable geometry');
    let disposed = 0;
    geo.addEventListener('dispose', () => disposed++);
    lights.dispose();
    lights = undefined;
    a.dispose();
    a = undefined;
    assert(disposed === 0, 'instance destruction retains borrowed geometry');
    b.dispose();
    b = undefined;
    assets.dispose();
    assert(disposed === 1, 'registry releases geometry after instances');
  } finally {
    lights?.dispose();
    a?.dispose();
    b?.dispose();
    assets.dispose();
    shared.dispose();
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  }

  return {
    assertions,
    lightPassRpm: lightPass.rpm,
    wotPassRpm: wotPass.rpm,
    forwardSpeedKmh,
    meshes,
    vertices,
    screenRays,
  };
}
