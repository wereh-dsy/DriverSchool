import { EngineAudio } from '../../src/audio/EngineAudio';
import { createVehicleAcousticTelemetry, type VehicleAcousticTelemetry } from '../../src/audio/AcousticTelemetry';
import { VEHICLE_CATALOG, getVehicleDescriptor, type VehicleId } from '../../src/vehicle/VehicleCatalog';
import { resolveEngineSoundBank } from '../../src/audio/SampledEngineVoice';
import { BANK_RATE, bankRowDuration, clipOffset } from '../../src/audio/EngineSoundBank';
import captureProcessorUrl from './capture-processor.js?url';
import { checkGameAudioIntegration } from './integration';

const base = new URL('/engine-sound/v1/', location.href).href;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };

function wave(pcm: Float32Array, rate: number): string {
  const bytes = new Uint8Array(44 + pcm.length * 2), header = new DataView(bytes.buffer);
  for (const [at, tag] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) bytes.set(new TextEncoder().encode(tag), at);
  header.setUint32(4, bytes.length - 8, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, rate, true); header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  header.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < pcm.length; i++) header.setInt16(44 + 2 * i, Math.round(Math.max(-1, Math.min(1, pcm[i]!)) * 32767), true);
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

function rpmTelemetry(rpm: number): VehicleAcousticTelemetry {
  return Object.assign(createVehicleAcousticTelemetry(), {
    hasCombustion: true, engineRunning: true, ignitionPhase: 'RUNNING' as const, rpm,
    engineLoad: 0.1, throttle: 0.1, clutchEngagement: 1, cockpit: false,
  });
}

function inspectContinuity(pcm: Float32Array) {
  const zeroRuns: Array<{ frame: number; frames: number }> = [];
  const isolatedSteps: Array<{ frame: number; step: number }> = [];
  let zeroStart = -1, longestZeroRun = 0, peakStep = 0;
  for (let i = 0; i <= pcm.length; i++) {
    const value = pcm[i];
    if (value !== undefined && Math.round(value * 32767) === 0) {
      if (zeroStart < 0) zeroStart = i;
    } else if (zeroStart >= 0) {
      const frames = i - zeroStart;
      if (frames >= 32) zeroRuns.push({ frame: zeroStart, frames });
      longestZeroRun = Math.max(longestZeroRun, frames);
      zeroStart = -1;
    }
    if (!i || value === undefined) continue;
    const step = Math.abs(value - pcm[i - 1]!);
    peakStep = Math.max(peakStep, step);
    if (step < 0.012 || i <= 12 || i + 12 >= pcm.length) continue;
    let neighbouringStep = 0;
    for (let j = i - 12; j <= i + 12; j++) {
      if (j !== i) neighbouringStep = Math.max(neighbouringStep, Math.abs(pcm[j]! - pcm[j - 1]!));
    }
    if (step > 3 * neighbouringStep) isolatedSteps.push({ frame: i, step });
  }
  return { frames: pcm.length, longestZeroRun, zeroRuns, peakStep, isolatedSteps };
}

interface LegacyGap {
  frame: number;
  frames: number;
  tail: Float32Array;
  head: Float32Array;
}

function compareLegacyGaps(gaps: LegacyGap[], pcm: Float32Array) {
  return gaps.map(({ frame, frames, tail, head }) => {
    // playbackTime names the legacy output, not the captured input. Search the
    // corresponding neighbourhood without assuming a fixed output latency.
    const from = Math.max(tail.length, frame - 8192);
    const end = Math.min(pcm.length - head.length, frame + 8192);
    for (let next = from; next < end; next++) {
      if (Math.abs(pcm[next]! - head[0]!) > 1e-6) continue;
      const matchesBefore = tail.every((sample, i) => Math.abs(pcm[next - tail.length + i]! - sample) < 1e-6);
      const matchesAfter = head.every((sample, i) => Math.abs(pcm[next + i]! - sample) < 1e-6);
      if (matchesBefore && matchesAfter) return { frame, frames, contiguousAt: next };
    }
    return { frame, frames, contiguousAt: null };
  });
}

async function capture(id: VehicleId, sampled: boolean, sampleRate: number, fixed = false, legacyProbe = false) {
  const car = getVehicleDescriptor(id);
  const engine = car.acousticProfile.engine!;
  const context = new AudioContext({ sampleRate });
  const duration = fixed ? 4 : 10.25;
  const frameCount = Math.round(duration * sampleRate);
  let recorder: AudioWorkletNode | undefined, legacy: ScriptProcessorNode | undefined;
  let reference: AudioBufferSourceNode | undefined;
  let closing: Promise<void> | undefined;
  const closeContext = () => closing ??= context.close();
  const bridge = context.createGain();
  bridge.connect(context.destination);
  const audio = new EngineAudio(() => new Proxy(context, { get(target, key) {
    if (key === 'destination') return bridge;
    if (key === 'close') return closeContext;
    const value: unknown = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } }), sampled ? base : undefined);
  let startFrame = Infinity, score = 0, active = 0, maxSources = 0, cacheBytes = 0;
  const legacyGaps: LegacyGap[] = [];
  const t = rpmTelemetry(3000);
  if (fixed) t.engineLoad = 0.5;
  const times: number[] = [];
  try {
    assert(context.sampleRate === sampleRate, `${id}: requested ${sampleRate} Hz, got ${context.sampleRate}`);
    await context.audioWorklet.addModule(captureProcessorUrl);
    const referenceScale = 2 ** 20;
    recorder = new AudioWorkletNode(context, 'engine-sound-capture', {
      numberOfInputs: 2, channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
      processorOptions: { frames: frameCount, referenceScale },
    });
    bridge.connect(recorder).connect(context.destination);
    // The private input carries an exact counter at the context sample rate.
    // It is never mixed into the engine signal or sent to the speakers.
    reference = context.createBufferSource();
    reference.buffer = context.createBuffer(1, frameCount, sampleRate);
    const counter = reference.buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i++) counter[i] = (i + 1) / referenceScale;
    reference.connect(recorder, 0, 1);
    const recording = new Promise<{ frames?: Float32Array; error?: string; clockMismatches?: number }>(resolve => {
      recorder!.port.onmessage = event => resolve(event.data);
      recorder!.onprocessorerror = () => resolve({ error: 'PCM recorder failed in the audio thread' });
    });
    if (legacyProbe) {
      // Observe the old placement rule in parallel on the same signal. The
      // ScriptProcessor branch outputs silence and only runs for this audit.
      legacy = context.createScriptProcessor(1024, 1, 1);
      bridge.connect(legacy).connect(context.destination);
      let previousEnd = -Infinity, tail = new Float32Array(0);
      legacy.onaudioprocess = event => {
        const offset = Math.round(event.playbackTime * sampleRate) - startFrame;
        const data = event.inputBuffer.getChannelData(0);
        if (previousEnd > 0 && offset > previousEnd && offset < frameCount) {
          legacyGaps.push({ frame: previousEnd, frames: offset - previousEnd, tail, head: data.slice(0, 16) });
        }
        previousEnd = offset + data.length;
        tail = data.slice(-16);
      };
    }

    audio.configure(car.audioProfile, car.acousticProfile);
    await audio.start();
    for (let wait = 0; wait < 100; wait++) {
      audio.updateAcoustic(t, 0.02);
      if (context.currentTime > 0 && (!sampled || audio.getDiagnostics().sampledEngine?.active)) break;
      await pause(20);
    }
    if (sampled) assert(Boolean(audio.getDiagnostics().sampledEngine?.active), `${id}: sampled voice never selected`);
    startFrame = Math.ceil((context.currentTime + 0.08) * sampleRate);
    const captureAt = startFrame / sampleRate;
    reference.start(captureAt);
    const end = captureAt + duration + 0.15;
    const deadline = performance.now() + 17_000;
    while (context.currentTime < end && performance.now() < deadline) {
      const elapsed = context.currentTime - captureAt;
      // Same controls for both backends: fixed RPM load step, sweep and lift.
      if (!fixed) {
        const sweep = Math.max(0, Math.min(1, (elapsed - 3.2) / 3));
        t.rpm = elapsed < 3.2 ? 3000 : 3000 + (engine.redlineRPM - 3000) * sweep;
        t.throttle = elapsed < 3.2 ? 0.1 : elapsed < 6.7 ? 0.66 : 0;
        t.engineLoad = elapsed < 1.45 ? 0.1 : elapsed < 6.7 ? 0.89 : 0.02;
        t.boostPressureBar = engine.turbo && elapsed >= 1.45 && elapsed < 6.7 ? engine.turbo.maxBoostBar * 0.8 : 0;
        if (elapsed > 7.8) {
          const coast = Math.min(1, (elapsed - 7.8) / 1.25);
          t.rpm = engine.redlineRPM + (engine.idleRPM - engine.redlineRPM) * coast;
          t.engineLoad = 0.02 + 0.05 * coast;
        }
      }
      const before = performance.now();
      audio.updateAcoustic(t, 0.02);
      times.push(performance.now() - before);
      if (sampled && elapsed >= 0) {
        const d = audio.getDiagnostics().sampledEngine!;
        score++; if (d.active) active++;
        maxSources = Math.max(maxSources, d.sources); cacheBytes = Math.max(cacheBytes, d.cacheBytes);
      }
      await pause(20);
    }
    const result = await Promise.race([recording, pause(1800).then(() => ({ error: 'PCM recorder timed out', frames: undefined, clockMismatches: undefined }))]);
    const pcm = result.frames;
    if (result.error || pcm?.length !== frameCount) throw new Error(`${id}: ${result.error ?? 'incomplete PCM capture'}`);
    const continuity = inspectContinuity(pcm);
    assert(!continuity.zeroRuns.length, `${id} ${sampleRate} Hz: silent PCM runs ${JSON.stringify(continuity.zeroRuns)}`);
    const gaps = legacyProbe ? compareLegacyGaps(legacyGaps, pcm) : undefined;
    assert(!sampled || active / score > 0.96, `${id}: sampled voice reverted often (${active}/${score})`);
    times.sort((a, b) => a - b);
    const common = { wav: wave(pcm, sampleRate), continuity, legacyGaps: gaps, clockMismatches: result.clockMismatches,
      activeFraction: sampled ? active / score : undefined, cacheBytes, maxSources, controlP95Ms: times[Math.floor(times.length * 0.95)] };
    const rms = (start: number, endTime: number) => {
      const samples = pcm.subarray(start * sampleRate, endTime * sampleRate);
      return Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
    };
    if (fixed) {
      const fixedRms = rms(0.5, 3.5);
      assert(fixedRms > 0.0002, `${id}: fixed-RPM output is silent`);
      return { ...common, fixedRms };
    }
    const lightRms = rms(0.55, 1.3), heavyRms = rms(2.5, 3.1), idleRms = rms(9.65, 10.2);
    let peak = 0;
    for (const sample of pcm) peak = Math.max(peak, Math.abs(sample));
    assert(lightRms > 0.0002 && heavyRms > lightRms * 1.35 && peak < 0.98, `${id}: invalid fixed-RPM load response/headroom ${lightRms}/${heavyRms}/${peak}`);
    assert(idleRms > 0.0002, `${id}: idle became silent`);
    let minSweepRms = Infinity, maxSweepLevelStepDb = 0, previous = 0;
    for (let i = 0; i < 19; i++) {
      const value = rms(3.35 + i * 0.14, 3.49 + i * 0.14);
      if (previous) maxSweepLevelStepDb = Math.max(maxSweepLevelStepDb, Math.abs(20 * Math.log10(value / previous)));
      previous = value; minSweepRms = Math.min(minSweepRms, value);
    }
    assert(minSweepRms > 0.001, `${id}: silent sweep segment`);
    return { ...common, lightRms, heavyRms, idleRms, peak, minSweepRms, maxSweepLevelStepDb };
  } finally {
    if (legacy) { legacy.onaudioprocess = null; legacy.disconnect(); }
    reference?.disconnect(); recorder?.port.close(); recorder?.disconnect(); bridge.disconnect();
    audio.dispose();
    await closeContext();
  }
}

async function checks() {
  let mapped = 0, ev = 0;
  const supported = VEHICLE_CATALOG.filter(car => {
    const profile = car.acousticProfile;
    const family = resolveEngineSoundBank(profile);
    if (profile.powertrainKind === 'EV') { assert(!family, `${car.id} mapped to combustion`); ev++; return false; }
    assert(Boolean(family), `${car.id}: missing bank`);
    mapped++;
    assert(!resolveEngineSoundBank({ ...profile, engine: { ...profile.engine!, redlineRPM: profile.engine!.redlineRPM + 1 } }),
      `${car.id}: outdated configuration did not fall back`);
    return true;
  });
  const audio = new EngineAudio(undefined, base);
  // Test the actual Chromium decode path at two rates. Compare the wrapped
  // neighbourhoods, which would disagree if they included adjacent clips.
  let decodedLoopEdges = 0, maxGuardMismatch = 0;
  const banks = new Set(supported.map(car => resolveEngineSoundBank(car.acousticProfile)!));
  for (const sampleRate of [44100, 48000]) {
    const decoder = new OfflineAudioContext(1, 1, sampleRate);
    for (const family of banks) for (const row of family.rows) {
      const bytes = await (await fetch(new URL(row.file, base))).arrayBuffer();
      const buffer = await decoder.decodeAudioData(bytes);
      const data = buffer.getChannelData(0);
      const sampleAt = (position: number) => {
        const i = Math.floor(position);
        return data[i]! + (data[i + 1]! - data[i]!) * (position - i);
      };
      assert(Math.abs(buffer.duration - bankRowDuration(row)) <= 2 / sampleRate, 'decoded row duration mismatch');
      for (let column = 0; column < row.columns; column++) for (let stem = 0; stem < 2; stem++) {
        const start = clipOffset(row, column, stem) * sampleRate;
        const end = start + row.frames * sampleRate / BANK_RATE;
        for (let offset = -12; offset <= 12; offset++) {
          maxGuardMismatch = Math.max(maxGuardMismatch, Math.abs(sampleAt(start + offset) - sampleAt(end + offset)));
        }
        decodedLoopEdges++;
      }
    }
  }
  assert(maxGuardMismatch < 0.008, `decoded loop guard diverged by ${maxGuardMismatch}`);
  await audio.start();
  let maximumCache = 0;
  try {
    // Start actual fetches in rapid succession, including active ICE → EV switches.
    for (let repeat = 0; repeat < 3; repeat++) {
      for (const car of VEHICLE_CATALOG) {
        audio.configure(car.audioProfile, car.acousticProfile);
        const reset = audio.getDiagnostics().sampledEngine!;
        assert(!reset.active && !reset.sources, 'new configuration inherited old loop sources');
        const t = rpmTelemetry(car.acousticProfile.engine?.idleRPM ?? 0);
        if (!car.acousticProfile.engine) { t.hasCombustion = false; t.engineRunning = false; t.ignitionPhase = 'OFF'; }
        audio.updateAcoustic(t, 0.05);
        const d = audio.getDiagnostics().sampledEngine!;
        if (!car.acousticProfile.engine) assert(!d.available && !d.pending, 'EV started combustion asset request');
        await pause(12);
      }
    }
    const families = new Set();
    for (const car of supported) {
      const family = resolveEngineSoundBank(car.acousticProfile);
      if (families.has(family)) continue;
      families.add(family);
      audio.configure(car.audioProfile, car.acousticProfile);
      for (const rpm of [car.acousticProfile.engine!.idleRPM, 3000, car.acousticProfile.engine!.redlineRPM]) {
        for (let i = 0; i < 18; i++) {
          audio.updateAcoustic(rpmTelemetry(rpm), 0.041);
          await pause(14);
          const d = audio.getDiagnostics().sampledEngine!;
          maximumCache = Math.max(maximumCache, d.cacheBytes);
          assert(d.cacheBytes <= 8 * 1024 * 1024 && d.sources <= 32 && d.pending <= 2, 'runtime resource limit exceeded');
          if (d.active) break;
        }
        assert(Boolean(audio.getDiagnostics().sampledEngine?.active), `${car.id}: family failed at RPM ${rpm}`);
      }
    }
    const electric = VEHICLE_CATALOG.find(car => !car.acousticProfile.engine)!;
    audio.configure(electric.audioProfile, electric.acousticProfile);
    await pause(140);
    const d = audio.getDiagnostics().sampledEngine!;
    assert(!d.available && !d.sources && !d.pending && !d.failed, 'stale async result reached EV voice');
  } finally { audio.dispose(); }

  // HTTP interceptor corrupts the actual WAV payload; the production version must keep V2 audible.
  const originalFetch = window.fetch;
  window.fetch = (input, init) => String(input).startsWith(base)
    ? Promise.resolve(new Response(new Uint8Array(44), { status: 200 }))
    : originalFetch(input, init);
  const fallback = new EngineAudio(undefined, base);
  try {
    const car = supported[0]!;
    fallback.configure(car.audioProfile, car.acousticProfile);
    await fallback.start();
    const t = rpmTelemetry(3000);
    for (let i = 0; i < 20; i++) { fallback.updateAcoustic(t, 0.04); await pause(10); }
    const d = fallback.getDiagnostics();
    assert(Boolean(d.sampledEngine?.failed) && !d.sampledEngine?.active && d.mixState.exhaustPrimaryGain > 0,
      'corrupt asset failed to preserve existing V2');
  } finally { fallback.dispose(); window.fetch = originalFetch; }
  return { mapped, ev, rapidSwitches: VEHICLE_CATALOG.length * 3, maximumCache,
    decodedLoopEdges, maxGuardMismatch, corruptAssetFallback: true };
}

Object.assign(window, { captureEngineSound: capture, checkEngineSoundBanks: checks, checkGameAudioIntegration });
