import { VEHICLE_CATALOG } from '../vehicle/VehicleCatalog';
import { SoundBankResources } from './SoundBankResources';
import bankData from './generatedEngineSoundBank.json';
import { acousticSignature, bankRowDuration, BANK_CYCLES, BANK_RATE, BANK_VERSION, clipOffset,
  IDLE_COLUMN, identifyFamily, LOAD_ANCHORS, OVERRUN_COLUMN, rpmAnchor, RPM_ANCHORS,
  type BankAsset, type EngineSoundBank, type FamilyBank } from './EngineSoundBank';
import type { VehicleAcousticProfile } from './VehicleAcousticProfile';
import type { AcousticMixState } from './VehicleAcousticModel';
import type { VehicleAcousticTelemetry } from './AcousticTelemetry';

const bank = bankData as EngineSoundBank;
const CACHE_LIMIT = 8 * 1024 * 1024;
const MAX_SOURCES = 32;
const FADE = 0.035;
const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

export function resolveEngineSoundBank(profile?: VehicleAcousticProfile): FamilyBank | undefined {
  if (!profile?.engine || profile.powertrainKind === 'EV') return undefined;
  const entry = Object.hasOwn(bank.vehicles, profile.vehicleId) ? bank.vehicles[profile.vehicleId] : undefined;
  if (bank.version !== BANK_VERSION || bank.cycles !== BANK_CYCLES || bank.sampleRate !== BANK_RATE ||
    (entry && (entry.family !== identifyFamily(profile.engine) || entry.signature !== acousticSignature(profile)))) return undefined;
  const registered = VEHICLE_CATALOG.find(car => car.id === profile.vehicleId);
  if (!entry && (!registered || acousticSignature(registered.acousticProfile) !== acousticSignature(profile))) return undefined;
  return bank.families[entry?.family ?? identifyFamily(profile.engine)!];
}

/** Linear amplitude weights for coherent signals. Outgoing stems retain the same cycle clock. */
export function bankWeights(load: number, overrun: number, idle: number, out: Float64Array): void {
  const regular = (1 - idle) * (1 - overrun);
  const lower = load <= LOAD_ANCHORS[1] ? 0 : 1;
  const alpha = clamp((load - LOAD_ANCHORS[lower]!) / (LOAD_ANCHORS[lower + 1]! - LOAD_ANCHORS[lower]!));
  out[0] = out[1] = out[2] = 0;
  out[lower] = regular * (1 - alpha);
  out[lower + 1] = regular * alpha;
  out[OVERRUN_COLUMN] = (1 - idle) * overrun;
  out[IDLE_COLUMN] = idle;
}

interface LoopVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  secondsPerCycle: number;
  target: number;
  releasedAt: number;
  releaseBuffer: () => void;
}

/** Owns only the sampled branch. All loading is optional and scoped to one EngineAudio context. */
export class SampledEngineVoice {
  private profile?: VehicleAcousticProfile;
  private family?: FamilyBank;
  private request = new AbortController();
  private readonly resources: SoundBankResources;
  private readonly ownsResources: boolean;
  private readonly voices = new Map<number, LoopVoice>();
  private readonly output: GainNode;
  private readonly exhaust: BiquadFilterNode;
  private readonly makeup: BiquadFilterNode;
  private readonly intake: GainNode;
  private readonly weights = new Float64Array(5);
  private readonly rowTargets = new Float64Array(5);
  private readonly targets = new Float64Array(50);
  private phase = 0;
  private phaseTime = 0;
  private rampEnd = 0;
  private fromHz = 0;
  private toHz = 0;
  private blendTarget = false;
  private disposed = false;

  public constructor(private readonly context: AudioContext, output: AudioNode, private readonly baseUrl: string,
    fetchAsset: typeof fetch = (input, init) => fetch(input, init), resources?: SoundBankResources) {
    this.ownsResources = !resources;
    this.resources = resources ?? new SoundBankResources(context, CACHE_LIMIT, fetchAsset);
    this.output = context.createGain();
    this.output.gain.value = 0;
    this.exhaust = context.createBiquadFilter();
    this.exhaust.type = 'lowpass'; this.exhaust.Q.value = 0.55;
    this.makeup = context.createBiquadFilter();
    this.makeup.type = 'peaking'; this.makeup.Q.value = 0.8;
    this.intake = context.createGain();
    this.exhaust.connect(this.makeup).connect(this.output);
    this.intake.connect(this.output);
    this.output.connect(output);
  }

  public configure(profile?: VehicleAcousticProfile): void {
    this.request.abort();
    this.request = new AbortController();
    this.stopVoices();
    this.phase = this.fromHz = this.toHz = 0;
    this.phaseTime = this.rampEnd = this.context.currentTime;
    this.blendTarget = false;
    this.output.gain.cancelScheduledValues(this.phaseTime);
    this.output.gain.setValueAtTime(0, this.phaseTime);
    this.profile = profile;
    this.family = resolveEngineSoundBank(profile);
    // Loading does not need running telemetry or an active AudioContext.
    // Reserve the initial two requests for the real start/stop edges.
    if (this.family) {
      this.load(this.family.events.catch, 0.48);
      this.load(this.family.events.shutdown, 0.65);
    }
  }

  public get diagnostics() {
    const failed = this.family ? [...this.family.rows, ...Object.values(this.family.events)].filter(asset =>
      this.resources.failed(this.resources.key(this.baseUrl, asset))).length : 0;
    return { available: Boolean(this.family), active: this.blendTarget, sources: this.voices.size,
      cacheBytes: this.resources.diagnostics.cacheBytes, pending: this.resources.pendingFor(this.request.signal), failed };
  }

  public eventBuffer(kind: 'catch' | 'shutdown'): AudioBuffer | undefined {
    const asset = this.family?.events[kind];
    return asset ? this.resources.get(this.resources.key(this.baseUrl, asset)) : undefined;
  }

  private load(asset: BankAsset, expectedSeconds: number): void {
    this.resources.load(this.baseUrl, asset, expectedSeconds, this.request.signal);
  }

  private rowBuffer(file: string): AudioBuffer | undefined {
    return this.resources.get(new URL(file, this.baseUrl).href);
  }

  private align(now: number, targetHz: number): number {
    const elapsed = Math.max(0, now - this.phaseTime);
    const ramp = this.rampEnd - this.phaseTime;
    const partial = Math.min(elapsed, ramp);
    const hz = ramp > 0 ? this.fromHz + (this.toHz - this.fromHz) * partial / ramp : this.toHz;
    this.phase = (this.phase + (this.fromHz + hz) * 0.5 * partial + this.toHz * (elapsed - partial)) % BANK_CYCLES;
    this.phaseTime = now;
    this.rampEnd = now + FADE;
    this.fromHz = hz || targetHz;
    this.toHz = targetHz;
    return this.fromHz;
  }

  public update(t: Readonly<VehicleAcousticTelemetry>, mix: Readonly<AcousticMixState>, now: number): boolean {
    const family = this.family, engine = this.profile?.engine;
    if (!family || !engine || this.disposed) return false;
    const rpm = clamp(t.rpm, engine.idleRPM * 0.55, engine.maxRPM);
    const normalized = clamp((rpm - engine.idleRPM) / (engine.redlineRPM - engine.idleRPM));
    let low = 0;
    while (low + 1 < RPM_ANCHORS.length - 1 && normalized > RPM_ANCHORS[low + 1]!) low++;
    const high = low + 1;
    const blend = clamp((rpm - rpmAnchor(engine, low)) / (rpmAnchor(engine, high) - rpmAnchor(engine, low)));
    const rowLow = family.rows[low]!, rowHigh = family.rows[high]!;
    const bufferLow = this.rowBuffer(rowLow.file), bufferHigh = this.rowBuffer(rowHigh.file);
    this.load(rowLow, bankRowDuration(rowLow));
    if (blend > 0.005 || bufferLow) this.load(rowHigh, bankRowDuration(rowHigh));
    // Prefetch the player's next upper region before it becomes audible. Events take the remaining slot.
    if (bufferLow && bufferHigh && high + 1 < family.rows.length) {
      const next = family.rows[high + 1]!;
      this.load(next, bankRowDuration(next));
    }
    if (bufferLow) {
      this.load(family.events.catch, 0.48);
      this.load(family.events.shutdown, 0.65);
    }

    const phase = t.p2Active ? t.p2EnginePhase : t.ehsActive ? t.ehsEnginePhase : t.ignitionPhase;
    const audible = t.hasCombustion && phase !== 'CRANKING' && mix.engineEnvelope > 0.004 &&
      t.rpm >= engine.idleRPM * 0.55;
    const available = audible && Boolean(bufferLow || blend >= 0.995) && Boolean(bufferHigh || blend <= 0.005);
    const at = now + 0.008;
    for (const [key, voice] of this.voices) {
      if (voice.releasedAt && voice.releasedAt <= now) {
        this.stopVoice(voice, now); this.voices.delete(key);
      }
    }
    if (!available && !this.voices.size) return this.setBlend(false, at);
    const fromHz = this.align(at, rpm / 120);
    this.targets.fill(0);
    if (available) {
      this.rowTargets.fill(0);
      this.rowTargets[low] = bufferLow ? 1 - blend : 0;
      this.rowTargets[high] = bufferHigh ? blend : 0;
      const idle = (1 - clamp(normalized / 0.12)) * (1 - clamp(mix.smoothedLoad / 0.28)) * (1 - clamp(mix.overrunFactor));
      // Keep idle on row zero and preserve a unit-sum blend at the first row boundary.
      const overrun = clamp(mix.overrunFactor) * (1 - clamp((mix.smoothedLoad - 0.12) / 0.38));
      bankWeights(mix.smoothedLoad, overrun, idle, this.weights);
      const exhaustLevel = Math.min(0.42, (mix.exhaustPrimaryGain + 0.72 * mix.exhaustBodyGain + 0.8 * mix.exhaustUpperGain) * 1.9);
      const intakeLevel = Math.min(0.16, mix.intakeGain * 1.6);
      for (let row = low; row <= high; row++) {
        for (let column = 0; column <= OVERRUN_COLUMN; column++) {
          const weight = this.rowTargets[row]! * this.weights[column]!;
          const key = row * 10 + column * 2;
          this.targets[key] = weight * exhaustLevel;
          this.targets[key + 1] = weight * intakeLevel;
        }
      }
      this.targets[IDLE_COLUMN * 2] = idle * exhaustLevel;
      this.targets[IDLE_COLUMN * 2 + 1] = idle * intakeLevel;
      this.exhaust.frequency.setTargetAtTime(clamp(mix.exhaustCutoffHz * 2.1, 450, 7800), at, 0.065);
      this.makeup.frequency.setTargetAtTime(mix.exhaustCharacterHz, at, 0.065);
      const litres = 3 * Math.log2(engine.displacementL / family.referenceLitres);
      this.makeup.gain.setTargetAtTime(clamp(0.45 * mix.exhaustCharacterGainDb - litres, -3, 5), at, 0.065);
    }
    for (let key = 0; key < this.targets.length; key++) {
      const target = this.targets[key]!;
      let voice = this.voices.get(key);
      if (!voice && target > 0.00008 && this.voices.size < MAX_SOURCES) {
        const row = family.rows[Math.floor(key / 10)]!, stem = key % 2;
        const buffer = this.rowBuffer(row.file);
        if (buffer) {
          const start = clipOffset(row, Math.floor((key % 10) / 2), stem);
          const duration = row.frames / BANK_RATE;
          const source = this.context.createBufferSource(), gain = this.context.createGain();
          gain.gain.value = 0;
          source.buffer = buffer; source.loop = true; source.loopStart = start; source.loopEnd = start + duration;
          source.connect(gain).connect(stem === 0 ? this.exhaust : this.intake);
          voice = { source, gain, secondsPerCycle: duration / BANK_CYCLES, target: 0, releasedAt: 0, releaseBuffer: this.resources.retain(buffer) };
          this.voices.set(key, voice);
          source.playbackRate.setValueAtTime(fromHz * voice.secondsPerCycle, at);
          source.start(at, start + this.phase * voice.secondsPerCycle);
        }
      }
      if (!voice) continue;
      voice.source.playbackRate.cancelScheduledValues(at);
      voice.source.playbackRate.setValueAtTime(fromHz * voice.secondsPerCycle, at);
      voice.source.playbackRate.linearRampToValueAtTime(this.toHz * voice.secondsPerCycle, at + FADE);
      if (Math.abs(voice.target - target) > 0.00001 || (target === 0 && !voice.releasedAt)) {
        voice.target = target;
        voice.gain.gain.setTargetAtTime(target, at, FADE);
        voice.releasedAt = target === 0 ? at + FADE * 4 : 0;
      }
    }
    return this.setBlend(available && this.voices.size > 0, at);
  }

  private setBlend(target: boolean, time: number): boolean {
    if (this.blendTarget !== target) {
      this.blendTarget = target;
      this.output.gain.setTargetAtTime(target ? 1 : 0, time, 0.055);
    }
    return target;
  }

  private stopVoice(voice: LoopVoice, when: number): void {
    voice.source.onended = () => { voice.source.buffer = null; voice.releaseBuffer(); };
    voice.source.stop(when);
    voice.source.disconnect(); voice.gain.disconnect();
  }

  private stopVoices(): void {
    for (const voice of this.voices.values()) this.stopVoice(voice, this.context.currentTime);
    this.voices.clear();
  }

  public dispose(): void {
    this.disposed = true;
    this.configure();
    if (this.ownsResources) this.resources.dispose();
    this.exhaust.disconnect(); this.makeup.disconnect(); this.intake.disconnect(); this.output.disconnect();
  }
}
