import { EngineAudio } from '../../src/audio/EngineAudio';
import { createVehicleAcousticTelemetry, populateAcousticTelemetry, type VehicleAcousticTelemetry } from '../../src/audio/AcousticTelemetry';
import { electricMode, electricTargets } from '../../src/audio/SampledElectricVoice';
import { SoundBankResources } from '../../src/audio/SoundBankResources';
import { VEHICLE_SOUND_MAPPINGS, ELECTRIC_RUNTIME_BANK, getVehicleSoundMapping } from '../../src/audio/VehicleSoundMapping';
import { VEHICLE_CATALOG, createVehiclePhysicsConfig, type VehicleId } from '../../src/vehicle/VehicleCatalog';
import { VehicleDynamics } from '../../src/vehicle/physics/VehicleDynamics';
import { ElectricPowertrain } from '../../src/vehicle/powertrain/ElectricPowertrain';
import type { Powertrain } from '../../src/vehicle/powertrain/Powertrain';
import { checkGameAudioIntegration } from '../engine-sound/integration';
import captureUrl from '../engine-sound/capture-processor.js?url';

const base = new URL('/engine-sound/v1/', location.href).href;
const evBase = new URL('/electric-drive/v1.1/', location.href).href;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
let assertions = 0;
function check(value: unknown, message: string): asserts value { assertions++; if (!value) throw new Error(message); }
let context: AudioContext, audio: EngineAudio, bridge: GainNode, analyser: AnalyserNode;
let telemetry = createVehicleAcousticTelemetry();
const playerTimes: number[] = [], aiTimes: number[] = [];
const requested = new Set<string>();
const sources = new Set<AudioScheduledSourceNode>();
let createdSources = 0, maxLiveSources = 0;
let observedPcmPeak = 0, legacyPcmPeak = 0;
const fetchOriginal = window.fetch.bind(window);
window.fetch = async (input, init) => { requested.add(String(input)); return fetchOriginal(input, init); };
const frame = { roadRoughness: 0, cockpit: false, hasDriverAccess: false, doorOpen: 0, windowOpen: 0,
  cruiseActive: false, parkingDistance: null, drivetrainLashIntensity: 0 } as const;

function tick(t = telemetry) {
  const before = performance.now(); audio.updateAcoustic(t, .04); playerTimes.push(performance.now() - before);
  const d = audio.getDiagnostics();
  legacyPcmPeak = Math.max(legacyPcmPeak, d.legacyPcmBytes);
  observedPcmPeak = Math.max(observedPcmPeak, d.legacyPcmBytes + (d.soundBankResources?.residentBytes ?? 0) + (d.soundBankResources?.decodingReservedBytes ?? 0));
}
async function pump(predicate: () => boolean, message: string, t = telemetry) {
  for (let i = 0; i < 240; i++) { tick(t); if (predicate()) return; await pause(15); }
  throw new Error(message + ': ' + JSON.stringify(audio.getDiagnostics()));
}
function stateFor(id: string, running: boolean): VehicleAcousticTelemetry {
  const car = VEHICLE_CATALOG.find(car => car.id === id)!, mapping = getVehicleSoundMapping(id)!;
  const t = createVehicleAcousticTelemetry();
  Object.assign(t, { vehicleOperational: true, driveAvailable: true, driving: true, cockpit: false, hasCombustion: Boolean(car.acousticProfile.engine),
    engineRunning: running, ignitionPhase: running ? 'RUNNING' : 'OFF', sequencedIgnition: true,
    rpm: running ? car.acousticProfile.engine?.idleRPM ?? 0 : 0, engineLoad: .5, throttle: .3,
    p2Active: car.acousticProfile.powertrainKind === 'P2_PHEV', ehsActive: car.acousticProfile.powertrainKind === 'EHS_PHEV',
    evActive: mapping.powertrainType === 'EV', p2EnginePhase: running ? 'RUNNING' : 'OFF', ehsEnginePhase: running ? 'RUNNING' : 'OFF' });
  for (const motor of mapping.motors) {
    const unit = t.electricUnits.find(unit => unit.slot === motor.slot)!;
    const rpm = motor.config.maxRPM * .35, torque = Math.min(motor.config.maxDriveTorque, motor.config.maxDrivePower / (rpm * Math.PI / 30)) * .5;
    Object.assign(unit, { present: true, rpm, torque, mechanicalPower: torque * rpm * Math.PI / 30, ratio: motor.ratios[0] ?? 1,
      gear: 1, connection: 'connected', recovering: false });
  }
  return t;
}
async function setup(rate = 48000) {
  assertions = 0; playerTimes.length = aiTimes.length = 0; createdSources = maxLiveSources = observedPcmPeak = legacyPcmPeak = 0; sources.clear();
  context = new AudioContext({ sampleRate: rate }); bridge = context.createGain();
  analyser = context.createAnalyser(); analyser.fftSize = 2048; bridge.connect(analyser).connect(context.destination);
  const proxy = new Proxy(context, { get(target, key) {
    if (key === 'destination') return bridge;
    if (key === 'createOscillator' || key === 'createBufferSource') return () => {
      const source = key === 'createOscillator' ? target.createOscillator() : target.createBufferSource();
      const start = source.start.bind(source);
      source.start = (...args: [number?, number?, number?]) => {
        createdSources++; sources.add(source); maxLiveSources = Math.max(maxLiveSources, sources.size);
        source.addEventListener('ended', () => sources.delete(source), { once: true }); start(...args);
      };
      return source;
    };
    const value: unknown = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  audio = new EngineAudio(() => proxy, base); await audio.start();
  check(context.sampleRate === rate, 'Unexpected AudioContext sample rate');
}
function level() {
  const data = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(data);
  return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
}

async function vehicle(id: VehicleId) {
  const car = VEHICLE_CATALOG.find(car => car.id === id)!, mapping = getVehicleSoundMapping(id)!;
  const beforeRequests = new Set(requested);
  audio.configure(car.audioProfile, car.acousticProfile);
  telemetry = stateFor(id, false);
  // READY is not combustion start; no motor rotation at rest.
  for (const unit of telemetry.electricUnits) unit.rpm = unit.torque = unit.mechanicalPower = 0;
  tick(); await pause(30);
  check(!audio.getDiagnostics().sampledEngine?.active && !audio.getDiagnostics().sampledElectric?.sources, id + ': READY emitted engine/motor loops');
  telemetry = stateFor(id, mapping.powertrainType !== 'EV');
  await pump(() => {
    const d = audio.getDiagnostics();
    return (mapping.powertrainType === 'EV' || Boolean(d.sampledEngine?.active)) && mapping.motors.filter(m => m.status === 'mapped')
      .every(m => Boolean(d.sampledElectric?.units.find(unit => unit.slot === m.slot)?.active));
  }, id + ': player banks failed to activate');
  const d = audio.getDiagnostics();
  check(d.soundBankResources!.residentBytes + d.soundBankResources!.decodingReservedBytes <= d.soundBankResources!.budget, id + ': actual PCM budget exceeded');
  if (mapping.powertrainType === 'EV') {
    check(!d.sampledEngine?.available, id + ': combustion bank installed on EV');
    check(![...requested].filter(url => !beforeRequests.has(url)).some(url => url.includes('/engine-sound/')), id + ': ICE fetch from EV');
    check(d.continuousSourceCount === 12, id + ': unused ICE sources still running');
    for (const mode of ['Drive', 'Coast', 'Regen'] as const) {
      for (const motor of mapping.motors) {
        const unit = telemetry.electricUnits.find(unit => unit.slot === motor.slot)!;
        unit.torque = mode === 'Coast' ? 0 : (mode === 'Regen' ? -.4 * motor.config.maxRegenTorque : .4 * motor.config.maxDriveTorque);
        unit.mechanicalPower = unit.torque * unit.rpm * Math.PI / 30; unit.recovering = mode === 'Regen';
        check(electricMode(unit) === mode, id + ': wrong per-unit mode');
        const targets = electricTargets(motor, unit);
        check(targets.length && new Set(targets.map(item => item.clip.soundLayer)).size === 3, id + ': missing layer');
        for (const layer of ['motor-body', 'electrical-texture', 'reduction-gear']) check(Math.abs(targets.filter(v => v.clip.soundLayer === layer).reduce((sum, v) => sum + v.gain, 0) - 1) < 1e-8, id + ': crossfade amplitude hole');
      }
      await pump(() => audio.getDiagnostics().sampledElectric!.units.every(unit => unit.active), id + ': mode loading failed');
    }
    check(level() > 1e-6, id + ': sampled EV output silent');
  } else if (mapping.powertrainType === 'ICE') {
    check(!audio.getDiagnostics().sampledElectric?.units.length, id + ': pure ICE installed electric voice');
    check(![...requested].filter(url => !beforeRequests.has(url)).some(url => url.includes('/electric-drive/')), id + ': EV fetch from ICE');
  } else {
    for (const mode of ['EV-only', 'ICE-only', 'combined', 'regen', 'READY', 'combined'] as const) {
      const engineOn = mode === 'ICE-only' || mode === 'combined';
      Object.assign(telemetry, { engineRunning: engineOn, ignitionPhase: engineOn ? 'RUNNING' : 'OFF',
        p2EnginePhase: engineOn ? 'RUNNING' : 'OFF', ehsEnginePhase: engineOn ? 'RUNNING' : 'OFF', rpm: engineOn ? car.acousticProfile.engine!.idleRPM : 0 });
      for (const unit of telemetry.electricUnits.filter(unit => unit.present)) {
        unit.rpm = mode === 'READY' || mode === 'ICE-only' ? 0 : 3000;
        unit.torque = mode === 'regen' ? -30 : 50; unit.mechanicalPower = unit.torque * unit.rpm * Math.PI / 30; unit.recovering = mode === 'regen';
      }
      for (let i = 0; i < 50; i++) tick();
      check(engineOn || !audio.getDiagnostics().mixState.engineActive, id + ': hybrid retained combustion');
    }
    const triggered = audio.getDiagnostics().transientStats.totalTriggered;
    await context.suspend(); await context.resume(); tick();
    check(audio.getDiagnostics().transientStats.totalTriggered === triggered, id + ': resume replayed events');
  }
  return { vehicleId: id, status: mapping.audioStatus, player: audio.getDiagnostics().sampledElectric, pcm: audio.getDiagnostics().soundBankResources };
}

function physicalTelemetry() {
  const results = [];
  for (const car of VEHICLE_CATALOG.filter(car => getVehicleSoundMapping(car.id)!.powertrainType === 'EV')) {
    const d = new VehicleDynamics<ElectricPowertrain>(createVehiclePhysicsConfig(car.id), { driveSelector: 'D', vehicleOperational: true });
    for (const unit of [d.powertrain.frontDriveUnit, d.powertrain.rearDriveUnit]) if (unit) {
      unit.motor.setShaftSpeed(-300); unit.motor.deliveredDriveTorque = -100; unit.mechanicalPower = 30000;
    }
    const t = createVehicleAcousticTelemetry(); populateAcousticTelemetry(t, d.getSnapshot(), undefined, frame);
    for (const unit of t.electricUnits.filter(unit => unit.present)) {
      check(unit.mechanicalPower === 30000 && unit.torque === -100 && electricMode(unit) === 'Drive', car.id + ': reverse propulsion treated as regen');
      check(unit.ratio > 0 && unit.connection === 'connected' && unit.recovering === false, car.id + ': incomplete drive-unit snapshot');
    }
    for (const unit of [d.powertrain.frontDriveUnit, d.powertrain.rearDriveUnit]) if (unit) {
      unit.motor.deliveredDriveTorque = 80; unit.mechanicalPower = -24000;
    }
    populateAcousticTelemetry(t, d.getSnapshot(), undefined, frame);
    for (const unit of t.electricUnits.filter(unit => unit.present)) check(unit.recovering === true && electricMode(unit) === 'Regen', car.id + ': reverse regen lost');
    results.push({ id: car.id, units: t.electricUnits.filter(unit => unit.present).map(unit => ({ ...unit })) });
  }
  return results;
}

async function traffic() {
  audio.configure(); await pause(150);
  const actors = VEHICLE_CATALOG.map(car => {
    const d = new VehicleDynamics<Powertrain>(createVehiclePhysicsConfig(car.id), { engineRunning: true, vehicleOperational: true, driveSelector: 'D' });
    const snapshot = d.getSnapshot(), t = stateFor(car.id, false);
    // Fixtures supply real powertrain snapshots; only prescribed acoustic operating points are replaced.
    if (snapshot.powertrain.ev) {
      for (const [axle, state] of [['front', snapshot.powertrain.ev.frontDriveUnit], ['rear', snapshot.powertrain.ev.rearDriveUnit]] as const) if (state) {
        const acoustic = t.electricUnits.find(unit => unit.slot === axle)!;
        state.motorRpm = acoustic.rpm; state.deliveredTorque = acoustic.torque; state.mechanicalPower = acoustic.mechanicalPower;
        if (axle === 'front') { snapshot.powertrain.ev.frontMotorRPM = acoustic.rpm; snapshot.powertrain.ev.frontMotorTorque = acoustic.torque; }
        else { snapshot.powertrain.ev.rearMotorRPM = acoustic.rpm; snapshot.powertrain.ev.rearMotorTorque = acoustic.torque; }
      }
    }
    return { config: { vehicleId: car.id }, snapshot: { x: 5, z: 1, speed: 15 },
      vehicle: { dynamics: { engine: d.engine, powertrain: d.powertrain, getSnapshot: () => snapshot } } };
  });
  let evAudible = 0;
  for (const actor of actors) {
    for (let i = 0; i < 100; i++) {
      audio.updateTrafficAudio(.1, [actor], 0, 0, 0, false);
      if (getVehicleSoundMapping(actor.config.vehicleId)!.powertrainType !== 'EV' || audio.getDiagnostics().traffic?.sampledElectricActors) break;
      await pause(15);
    }
    if (getVehicleSoundMapping(actor.config.vehicleId)!.powertrainType === 'EV') {
      check(audio.getDiagnostics().traffic?.sampledElectricActors, actor.config.vehicleId + ': near EV AI remained silent'); evAudible++;
      await pause(80); check(level() > 1e-6, actor.config.vehicleId + ': active AI sampler has no output');
    }
  }
  let hybridModes = 0;
  for (const car of VEHICLE_CATALOG.filter(car => car.acousticProfile.powertrainKind === 'P2_PHEV' || car.acousticProfile.powertrainKind === 'EHS_PHEV')) {
    const d = new VehicleDynamics<Powertrain>(createVehiclePhysicsConfig(car.id), { vehicleOperational: true, driveSelector: 'D' });
    const snapshot = d.getSnapshot(); let engineOn = false;
    const engine = new Proxy(d.engine!, { get(target, key) {
      if (key === 'isRunning') return engineOn;
      if (key === 'currentRPM') return engineOn ? car.acousticProfile.engine!.idleRPM : 0;
      if (key === 'ignitionPhase') return engineOn ? 'RUNNING' : 'OFF';
      const value: unknown = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
    } });
    const actor = { config: { vehicleId: car.id }, snapshot: { x: 5, z: 0, speed: 12 },
      vehicle: { dynamics: { engine, powertrain: d.powertrain, getSnapshot: () => snapshot } } };
    for (const mode of ['READY', 'EV-only', 'ICE-only', 'combined', 'regen'] as const) {
      engineOn = mode === 'ICE-only' || mode === 'combined';
      snapshot.engineRunning = engineOn; snapshot.rpm = engineOn ? car.acousticProfile.engine!.idleRPM : 0;
      const motorOn = mode === 'EV-only' || mode === 'combined' || mode === 'regen';
      const rpm = motorOn ? 3000 : 0, torque = mode === 'regen' ? -50 : 60, power = torque * rpm * Math.PI / 30;
      const ev = snapshot.powertrain.ev!;
      ev.motorRPM = ev.frontMotorRPM = rpm; ev.motorTorque = ev.frontMotorTorque = torque;
      if (ev.rearMotorRPM !== undefined) { ev.rearMotorRPM = rpm; ev.rearMotorTorque = torque; }
      if (snapshot.powertrain.hybrid) snapshot.powertrain.hybrid.motorPowerW = power;
      if (snapshot.powertrain.ehs) {
        snapshot.powertrain.ehs.p3RPM = rpm; snapshot.powertrain.ehs.p3MechanicalPowerW = power;
        snapshot.powertrain.ehs.p4MechanicalPowerW = power; snapshot.powertrain.ehs.p1RPM = 0; snapshot.powertrain.ehs.p1MechanicalPowerW = 0;
      }
      audio.updateTrafficAudio(.1, [actor], 0, 0, 0, false);
      check(audio.getDiagnostics().traffic!.nearbyCombustion === Number(engineOn), car.id + ': AI hybrid ICE gate incorrect in ' + mode);
      check(audio.getDiagnostics().traffic!.nearbyElectric === Number(motorOn), car.id + ': AI hybrid motor gate incorrect in ' + mode);
      hybridModes++;
    }
  }
  for (let i = 0; i < 300; i++) {
    const actor = actors[i % actors.length]!; actor.snapshot.x = i % 3 ? 5 : 80;
    const before = performance.now(); audio.updateTrafficAudio(.1, actors, 0, 0, 0, false); aiTimes.push(performance.now() - before);
    check(audio.getDiagnostics().traffic!.sampledSources <= 4, 'AI buffer voice pool grew');
    if (i % 10 === 0) await pause(5);
  }
  audio.updateTrafficAudio(.1, []); await pause(60);
  check(audio.getDiagnostics().traffic!.sampledSources === 0 && audio.getDiagnostics().traffic!.persistentSources === 5, 'AI pool not released/reused');
  return { actors: actors.length, evAudible, hybridModes, lifecycleIterations: 300, diagnostics: audio.getDiagnostics().traffic };
}

async function faults() {
  const first = ELECTRIC_RUNTIME_BANK.clips[0]!, signal = new AbortController();
  const corrupt = new SoundBankResources(context, 8 * 1024 * 1024, async () => new Response(new Uint8Array(first.bytes)));
  corrupt.load(evBase, first, (first.frames + 128) / first.sampleRate, signal.signal);
  for (let i = 0; i < 100 && corrupt.diagnostics.pending; i++) await pause(10);
  check(corrupt.diagnostics.failed === 1 && corrupt.diagnostics.residentBytes === 0, 'Corrupt EV asset accepted'); corrupt.dispose();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const late = new SoundBankResources(context, 8 * 1024 * 1024, async (input, init) => { await gate; return fetchOriginal(input, init); });
  const old = new AbortController(); late.load(evBase, first, (first.frames + 128) / first.sampleRate, old.signal);
  old.abort(); release(); await pause(50);
  check(late.diagnostics.residentBytes === 0 && late.diagnostics.pending === 0, 'Late bank result escaped cancellation'); late.dispose();
  const car = VEHICLE_CATALOG.find(car => getVehicleSoundMapping(car.id)!.powertrainType === 'EV')!;
  audio.configure(); await pause(30);
  const faultContext = new AudioContext(), faultAnalyser = faultContext.createAnalyser();
  faultAnalyser.connect(faultContext.destination);
  const faultProxy = new Proxy(faultContext, { get(target, key) {
    if (key === 'destination') return faultAnalyser;
    const value: unknown = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  window.fetch = async () => new Response(new Uint8Array(44));
  const faultAudio = new EngineAudio(() => faultProxy, base);
  let fallbackRms = 0;
  try {
    faultAudio.configure(car.audioProfile, car.acousticProfile); await faultAudio.start();
    const t = stateFor(car.id, false);
    for (let i = 0; i < 40; i++) { faultAudio.updateAcoustic(t, .04); await pause(10); }
    check(faultAudio.getDiagnostics().sampledElectric!.units.every(unit => !unit.active && unit.status === 'fallback') &&
      faultAudio.getDiagnostics().soundBankResources!.failed > 0, 'Corrupt bank did not select procedural EV fallback');
    const data = new Float32Array(faultAnalyser.fftSize); faultAnalyser.getFloatTimeDomainData(data);
    fallbackRms = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
    check(fallbackRms > 1e-6, 'Corrupt EV fallback output silent');
  } finally {
    faultAudio.dispose(); window.fetch = async (input, init) => { requested.add(String(input)); return fetchOriginal(input, init); };
  }
  return { corrupt: true, lateCancelled: true, fallbackRms };
}

async function stress() {
  const memory = [];
  for (let pass = 0; pass < 3; pass++) {
    for (const car of VEHICLE_CATALOG) {
      audio.configure(car.audioProfile, car.acousticProfile); telemetry = stateFor(car.id, Boolean(car.acousticProfile.engine));
      for (let i = 0; i < 3; i++) { tick(); await pause(3); }
      const d = audio.getDiagnostics();
      check(d.activeVehicleId === car.id && d.transientStats.activeVoices <= 8, 'Rapid switch retained old state');
      check(d.soundBankResources!.residentBytes + d.soundBankResources!.decodingReservedBytes <= 8 * 1024 * 1024, 'Rapid switch PCM budget exceeded');
    }
    memory.push({ pass, ...audio.getDiagnostics().soundBankResources });
  }
  return { switches: VEHICLE_CATALOG.length * 3, memory };
}

function percentile(values: number[], p: number) { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor((sorted.length - 1) * p)] ?? 0; }
async function finish() {
  audio.configure(); await pause(80);
  const released = audio.getDiagnostics();
  check(released.soundBankResources!.activeBytes === 0, 'Disposed vehicle retains active bank PCM');
  const result = { assertions, resources: released.soundBankResources, legacyPcmBytes: released.legacyPcmBytes,
    observedPcmPeak, legacyPcmPeak, conservativePcmPeakUpperBound: released.soundBankResources!.peakWithDecodeReservation + legacyPcmPeak,
    totalKnownPcmPlusReservation: released.soundBankResources!.residentBytes + released.soundBankResources!.decodingReservedBytes + released.legacyPcmBytes,
    player: { calls: playerTimes.length, p50ms: percentile(playerTimes, .5), p95ms: percentile(playerTimes, .95) },
    ai: { calls: aiTimes.length, p50ms: percentile(aiTimes, .5), p95ms: percentile(aiTimes, .95) },
    createdSources, maxLiveSources, liveBeforeContextClose: sources.size };
  audio.dispose(); await pause(30); check(context.state === 'closed', 'Context not released');
  return { ...result, disposed: true };
}

function encodeWave(pcm: Float32Array, rate: number): string {
  const bytes = new Uint8Array(44 + pcm.length * 2), view = new DataView(bytes.buffer);
  for (const [at, tag] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) bytes.set(new TextEncoder().encode(tag), at);
  view.setUint32(4, bytes.length - 8, true); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((sample, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true));
  let raw = ''; for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(raw);
}
async function capture(id: VehicleId, rate: number, fixed = false, ai = false) {
  await setup(rate);
  const car = VEHICLE_CATALOG.find(car => car.id === id)!, mapping = getVehicleSoundMapping(id)!;
  audio.configure(ai ? undefined : car.audioProfile, ai ? undefined : car.acousticProfile); telemetry = stateFor(id, false);
  const aiDynamics = ai ? new VehicleDynamics<ElectricPowertrain>(createVehiclePhysicsConfig(id), { vehicleOperational: true, driveSelector: 'D' }) : undefined;
  const aiSnapshot = aiDynamics?.getSnapshot();
  const actor = aiDynamics && aiSnapshot ? { config: { vehicleId: id }, snapshot: { x: 5, z: 1, speed: 15 },
    vehicle: { dynamics: { engine: undefined, powertrain: aiDynamics.powertrain, getSnapshot: () => aiSnapshot } } } : undefined;
  const setState = (seconds: number) => {
    for (const motor of mapping.motors) {
      const unit = telemetry.electricUnits.find(unit => unit.slot === motor.slot)!;
      const shifted = motor.ratios.length === 2 && motor.slot === 'rear';
      const shift = shifted ? Math.max(0, Math.min(1, (seconds - 2.5) / .3)) : 0;
      unit.ratio = motor.ratios[0]! + ((motor.ratios[1] ?? motor.ratios[0]!) - motor.ratios[0]!) * shift;
      unit.rpm = motor.config.maxRPM * (fixed ? .35 : .15 + .5 * Math.max(0, Math.min(1, (seconds - .8) / 1.7))) * (shifted ? unit.ratio / motor.ratios[0]! : 1);
      const load = fixed ? .5 : seconds < 3.2 ? .1 + .6 * Math.max(0, Math.min(1, seconds / 2)) :
        seconds < 3.6 ? .7 * (3.6 - seconds) / .4 : seconds < 3.8 ? 0 : -.4 * Math.min(1, (seconds - 3.8) / .4);
      const capacity = Math.min(load < 0 ? motor.config.maxRegenTorque : motor.config.maxDriveTorque,
        (load < 0 ? motor.config.maxRegenPower : motor.config.maxDrivePower) / (unit.rpm * Math.PI / 30));
      unit.torque = load * capacity; unit.mechanicalPower = unit.rpm * Math.PI / 30 * unit.torque; unit.recovering = load < 0;
      if (aiDynamics && aiSnapshot) {
        const source = motor.slot === 'front' ? aiDynamics.powertrain.frontDriveUnit : aiDynamics.powertrain.rearDriveUnit;
        if (source) { source.motor.setShaftSpeed(unit.rpm * Math.PI / 30); source.motor.deliveredDriveTorque = unit.torque; source.mechanicalPower = unit.mechanicalPower; }
        // getSnapshot borrows the drive-unit states, refreshed above before projection.
        Object.assign(aiSnapshot, aiDynamics.getSnapshot());
      }
    }
  };
  let recorder: AudioWorkletNode | undefined, reference: AudioBufferSourceNode | undefined;
  try {
    setState(0);
    if (actor) {
      for (let i = 0; i < 200 && !audio.getDiagnostics().traffic?.sampledElectricActors; i++) {
        audio.updateTrafficAudio(.1, [actor], 0, 0, 0, false); await pause(15);
      }
      check(audio.getDiagnostics().traffic?.sampledElectricActors, 'AI recording did not activate bank');
    } else await pump(() => audio.getDiagnostics().sampledElectric!.units.every(unit => unit.active), id + ': recording warmup failed');
    await context.audioWorklet.addModule(captureUrl);
    const duration = 5, frames = duration * rate, scale = 2 ** 20;
    recorder = new AudioWorkletNode(context, 'engine-sound-capture', { numberOfInputs: 2, channelCount: 1,
      channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: { frames, referenceScale: scale } });
    bridge.connect(recorder).connect(context.destination);
    reference = context.createBufferSource(); reference.buffer = context.createBuffer(1, frames, rate);
    const counter = reference.buffer.getChannelData(0); for (let i = 0; i < frames; i++) counter[i] = (i + 1) / scale;
    reference.connect(recorder, 0, 1);
    const captured = new Promise<{ frames?: Float32Array; error?: string; clockMismatches?: number }>(resolve => { recorder!.port.onmessage = event => resolve(event.data); });
    const start = context.currentTime + .1; reference.start(start);
    const deadline = performance.now() + 10000;
    while (context.currentTime < start + duration + .05 && performance.now() < deadline) {
      setState(Math.max(0, context.currentTime - start));
      if (actor) audio.updateTrafficAudio(.015, [actor], 0, 0, 0, false); else tick();
      await pause(15);
    }
    const result = await Promise.race([captured, pause(1000).then(() => ({ error: 'Recorder timeout' }))]);
    check('frames' in result && result.frames && !result.error, id + ': PCM recorder failed');
    const pcm = result.frames; let peak = 0, sum = 0, dc = 0, step = 0, run = 0, longestZeroRun = 0;
    pcm.forEach((value, index) => { peak = Math.max(peak, Math.abs(value)); sum += value * value; dc += value;
      if (index) step = Math.max(step, Math.abs(value - pcm[index - 1]!)); run = value === 0 ? run + 1 : 0; longestZeroRun = Math.max(longestZeroRun, run); });
    check(peak < .99 && peak > 1e-5 && longestZeroRun < 128, id + ': clipping/silent quantum in captured output');
    const stages = Array.from({ length: 10 }, (_, stage) => {
      const chunk = pcm.subarray(stage * rate / 2, (stage + 1) * rate / 2);
      return Math.sqrt(chunk.reduce((sum, sample) => sum + sample * sample, 0) / chunk.length);
    });
    return { wav: encodeWave(pcm, rate), vehicleId: id, sampleRate: rate, fixed, ai, duration, peak, rms: Math.sqrt(sum / pcm.length),
      dc: dc / pcm.length, maxAdjacentStep: step, longestZeroRun, stagesRms: stages,
      clockMismatches: result.clockMismatches, resources: audio.getDiagnostics().soundBankResources };
  } finally { reference?.disconnect(); recorder?.disconnect(); audio.dispose(); }
}

Object.assign(window, { setupVehicleAudio: setup, checkVehicleAudio: vehicle, checkPhysicalAudioTelemetry: physicalTelemetry,
  checkVehicleAudioTraffic: traffic, checkVehicleAudioFaults: faults, checkVehicleAudioStress: stress,
  finishVehicleAudio: finish, checkGameAudioIntegration, captureVehicleAudio: capture,
  vehicleAudioIds: VEHICLE_SOUND_MAPPINGS.map(mapping => mapping.vehicleId) });
