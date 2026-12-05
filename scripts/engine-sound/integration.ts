import { EngineAudio } from '../../src/audio/EngineAudio';
import { PowertrainEventController } from '../../src/audio/PowertrainEventController';
import { createVehicleAcousticTelemetry } from '../../src/audio/AcousticTelemetry';
import { VEHICLE_CATALOG } from '../../src/vehicle/VehicleCatalog';
import { TrafficEngineAudio } from '../../src/audio/TrafficEngineAudio';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };

export async function checkGameAudioIntegration() {
  let assertions = 0, vehicles = 0, sampledStarts = 0, readyOnly = 0;
  const check = (value: unknown, message: string) => { assertions++; assert(value, message); };
  const base = new URL('/engine-sound/v1/', location.href).href;
  for (const car of VEHICLE_CATALOG) {
    const context = new AudioContext();
    const started: AudioBuffer[] = [];
    const audio = new EngineAudio(() => new Proxy(context, { get(target, key) {
      if (key === 'createBufferSource') return () => {
        const source = target.createBufferSource(), start = source.start.bind(source);
        source.start = (...args: Parameters<AudioBufferSourceNode['start']>) => {
          if (source.buffer && !source.loop) started.push(source.buffer);
          start(...args);
        };
        return source;
      };
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } }), base);
    try {
      audio.configure(car.audioProfile, car.acousticProfile);
      await audio.start();
      const engine = car.acousticProfile.engine;
      for (let i = 0; engine && i < 120 && audio.getDiagnostics().sampledEngine?.pending; i++) await pause(15);
      if (engine) check(!audio.getDiagnostics().sampledEngine?.failed, `${car.id}: event preload failed`);
      const t = createVehicleAcousticTelemetry();
      t.hasCombustion = Boolean(engine); t.sequencedIgnition = true;
      const hybrid = car.acousticProfile.powertrainKind;
      t.p2Active = hybrid === 'P2_PHEV'; t.ehsActive = hybrid === 'EHS_PHEV';
      const phase = (value: typeof t.ignitionPhase) => {
        t.ignitionPhase = value; t.p2EnginePhase = value; t.ehsEnginePhase = value;
        t.engineRunning = value === 'RUNNING' || value === 'CATCH';
        t.rpm = value === 'OFF' ? 0 : engine?.idleRPM ?? 0;
        audio.updateAcoustic(t, 0.02);
      };
      phase('OFF');
      t.vehicleOperational = true;
      phase('OFF');
      if (t.p2Active || t.ehsActive || !engine) {
        check(!started.some(buffer => Math.abs(buffer.duration - 0.48) < 1e-5), `${car.id}: READY started ICE`);
        readyOnly++;
      }
      if (engine) {
        for (let repeat = 0; repeat < 2; repeat++) {
          started.length = 0;
          phase('CRANKING');
          check(started.length === 0, `${car.id}: old starter stacked with sampled startup`);
          if (repeat === 0) phase('CATCH');
          phase('RUNNING'); phase('RUNNING');
          const catches = started.filter(buffer => Math.abs(buffer.duration - 0.48) < 1e-5);
          check(catches.length === 1, `${car.id}: expected exactly one sampled catch, got ${catches.length}`);
          sampledStarts++;
          const before = started.length;
          phase('STOPPING'); phase('OFF'); phase('OFF');
          check(started.slice(before).filter(buffer => Math.abs(buffer.duration - 0.65) < 1e-5).length === 1,
            `${car.id}: expected one sampled shutdown`);
        }
        phase('CRANKING'); phase('OFF'); phase('CRANKING'); phase('CATCH'); phase('RUNNING');
        // A vehicle switch cancels all previous transients and pending requests.
        audio.configure(car.audioProfile, car.acousticProfile);
        check(audio.getDiagnostics().transientStats.activeVoices === 0, `${car.id}: stale transient after configure`);
        phase('RUNNING');
        const before = started.length;
        for (let i = 0; i < 40; i++) { phase('RUNNING'); await pause(10); }
        check(started.length === before, `${car.id}: late asset replayed startup`);
        check(audio.getDiagnostics().sampledEngine?.active, `${car.id}: player bank did not activate`);
        check(audio.getDiagnostics().sampledEngine!.cacheBytes <= 8 * 1024 * 1024 &&
          audio.getDiagnostics().sampledEngine!.sources <= 32, `${car.id}: player resource limit exceeded`);
        await context.suspend();
        await context.resume();
        phase('RUNNING');
        check(started.length === before, `${car.id}: resume replayed startup`);
      } else {
        check(!audio.getDiagnostics().sampledEngine?.available && !audio.getDiagnostics().sampledEngine?.pending,
          `${car.id}: EV requested combustion bank`);
      }
      vehicles++;
    } finally { audio.dispose(); }
  }

  // Legacy public hooks must be idempotent beyond the old cooldown window.
  const car = VEHICLE_CATALOG.find(car => car.acousticProfile.engine)!;
  const controller = new PowertrainEventController();
  check(controller.notifyLegacyIgnitionStart(car.acousticProfile) === 1, 'legacy start missing');
  check(controller.notifyLegacyIgnitionStart(car.acousticProfile) === 0, 'legacy start repeated');
  controller.notifyLegacyEngineCatch(car.acousticProfile);
  check(controller.notifyLegacyEngineCatch(car.acousticProfile) === 0, 'legacy catch repeated');
  controller.notifyLegacyEngineStop(car.acousticProfile, 1000);
  check(controller.notifyLegacyEngineStop(car.acousticProfile, 1000) === 0, 'legacy stop repeated');

  const fetchOriginal = window.fetch;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  window.fetch = async (input, init) => {
    if (String(input).startsWith(base)) await gate;
    return fetchOriginal(input, init);
  };
  const fallback = new EngineAudio(undefined, base);
  try {
    fallback.configure(car.audioProfile, car.acousticProfile);
    await fallback.start();
    const t = createVehicleAcousticTelemetry();
    t.hasCombustion = true; t.sequencedIgnition = true;
    fallback.updateAcoustic(t, 0.02);
    t.ignitionPhase = 'CRANKING'; t.rpm = 250;
    fallback.updateAcoustic(t, 0.02);
    const cranked = fallback.getDiagnostics().transientStats.totalTriggered;
    check(cranked > 0, 'pending bank did not play V2 starter fallback');
    release();
    for (let i = 0; i < 120 && fallback.getDiagnostics().sampledEngine?.pending; i++) await pause(15);
    t.ignitionPhase = 'CATCH'; t.engineRunning = true; t.rpm = car.acousticProfile.engine!.idleRPM;
    fallback.updateAcoustic(t, 0.02);
    check(fallback.getDiagnostics().transientStats.totalTriggered > cranked, 'fallback catch missing after late load');
    t.ignitionPhase = 'RUNNING'; fallback.updateAcoustic(t, 0.02);
    const triggered = fallback.getDiagnostics().transientStats.totalTriggered;
    for (let i = 0; i < 10; i++) fallback.updateAcoustic(t, 0.02);
    check(fallback.getDiagnostics().transientStats.totalTriggered === triggered, 'late bank replayed ignition');
    // Queued legacy callbacks must not execute against a newly configured car.
    fallback.onEngineStop();
    fallback.configure(car.audioProfile, car.acousticProfile);
    const before = fallback.getDiagnostics().transientStats.totalTriggered;
    await pause(0);
    check(fallback.getDiagnostics().transientStats.totalTriggered === before, 'stale legacy callback survived configure');
  } finally { release(); fallback.dispose(); window.fetch = fetchOriginal; }

  const context = new AudioContext();
  const gains: GainNode[] = [];
  let oscillators = 0;
  const trafficContext = new Proxy(context, { get(target, key) {
    if (key === 'createGain') return () => { const gain = target.createGain(); gains.push(gain); return gain; };
    if (key === 'createOscillator') return () => { oscillators++; return target.createOscillator(); };
    const value: unknown = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const traffic = new TrafficEngineAudio(trafficContext, context.destination);
  const poolOscillators = oscillators, poolGains = gains.length;
  const actor = { snapshot: { x: 5, z: 0, speed: 12 }, vehicle: { dynamics: { engine: {
    isRunning: true, currentRPM: 2400, throttle: 0.4, config: { cylinderCount: 4 },
  } } } };
  try {
    for (let i = 0; i < 100; i++) {
      actor.snapshot.x = i % 2 ? 5 : 80;
      traffic.update(0.1, context.currentTime, [actor], 0, 0, 0, 1);
      traffic.update(0.1, context.currentTime, [], 0, 0, 0, 1);
    }
    traffic.mute(context.currentTime);
    check(oscillators === poolOscillators && gains.length === poolGains && traffic.diagnostics.nearCapacity === 2,
      'traffic source count grew during near/far/remove cycles');
  } finally { traffic.dispose(); await context.close(); }
  return { assertions, vehicles, sampledStarts, readyOnly, trafficCycles: 100 };
}
