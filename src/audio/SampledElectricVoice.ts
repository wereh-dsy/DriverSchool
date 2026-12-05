import type { VehicleAcousticProfile } from './VehicleAcousticProfile';
import type { VehicleAcousticTelemetry, ElectricUnitAcousticTelemetry } from './AcousticTelemetry';
import type { AcousticMixState } from './VehicleAcousticModel';
import { ELECTRIC_RUNTIME_BANK, getVehicleSoundMapping, type MotorSoundMapping } from './VehicleSoundMapping';
import { SoundBankResources } from './SoundBankResources';
import { ProceduralElectricUnit } from './ProceduralElectricUnit';

export type ElectricClip = typeof ELECTRIC_RUNTIME_BANK.clips[number];
const FADE = 0.035;
const MAX_SOURCES = 72;
function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }
const PHASE_PERIOD = ELECTRIC_RUNTIME_BANK.clips.reduce((period, clip) => period / gcd(period, clip.cycleCount) * clip.cycleCount, 1);
const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const smooth = (value: number) => { const x = clamp(value); return x * x * (3 - 2 * x); };
const clipIndex = new Map<string, ElectricClip[]>();
for (const clip of ELECTRIC_RUNTIME_BANK.clips) {
  const key = `${clip.familyId}/${clip.soundLayer}`, clips = clipIndex.get(key) ?? [];
  clips.push(clip); clipIndex.set(key, clips);
}

export function electricMode(state: ElectricUnitAcousticTelemetry): 'Drive' | 'Coast' | 'Regen' | 'unsupported' {
  if (Math.abs(state.torque) < 0.01 || state.rpm < 1 || Math.abs(state.mechanicalPower) < 1) return 'Coast';
  if (state.recovering === true) return 'Regen';
  if (state.mechanicalPower < 0) return state.recovering === false ? 'unsupported' : 'Regen';
  return 'Drive';
}

function bracket(values: readonly number[], value: number): Array<[number, number]> {
  const x = clamp(value, values[0]!, values[values.length - 1]!);
  let high = 1;
  while (high < values.length - 1 && values[high]! < x) high++;
  const low = high - 1, alpha = (x - values[low]!) / (values[high]! - values[low]!);
  return [[values[low]!, 1 - alpha], [values[high]!, alpha]];
}

export function electricTargets(mapping: MotorSoundMapping, state: ElectricUnitAcousticTelemetry): Array<{ clip: ElectricClip; gain: number }> {
  const mode = electricMode(state);
  if (!mapping.family || mode === 'unsupported') return [];
  const capacity = Math.min(mode === 'Regen' ? mapping.config.maxRegenTorque : mapping.config.maxDriveTorque,
    (mode === 'Regen' ? mapping.config.maxRegenPower : mapping.config.maxDrivePower) / Math.max(1, state.rpm * Math.PI / 30));
  const load = clamp(Math.abs(state.torque) / Math.max(1, capacity));
  const powered = mode === 'Coast' ? 0 : smooth(load / 0.1);
  const targets: Array<{ clip: ElectricClip; gain: number }> = [];
  for (const layer of ['motor-body', 'electrical-texture', 'reduction-gear']) {
    const available = clipIndex.get(`${mapping.family}/${layer}`) ?? [];
    const ratios = [...new Set(available.flatMap(clip => clip.gearRatio === undefined ? [] : [clip.gearRatio]))].sort((a, b) => a - b);
    const ratio = state.ratio || mapping.ratios[0] || 1;
    const gearWeights: Array<[number | undefined, number]> = layer === 'reduction-gear' ? bracket(ratios, ratio) : [[undefined, 1]];
    // A ratio outside the recorded range is an explicit procedural fallback.
    if (layer === 'reduction-gear' && (ratio < ratios[0]! || ratio > ratios[ratios.length - 1]!)) return [];
    for (const [rpm, rpmGain] of bracket(ELECTRIC_RUNTIME_BANK.rpmAnchors, state.rpm / mapping.config.maxRPM)) {
      for (const [operating, modeGain] of [[mode === 'Regen' ? 'Regen' : 'Drive', powered], ['Coast', 1 - powered]] as const) {
        const torques: Array<[number, number]> = operating === 'Coast' ? [[0, 1]] : bracket(ELECTRIC_RUNTIME_BANK.torqueAnchors, load);
        for (const [torque, torqueGain] of torques) for (const [gear, gearGain] of gearWeights) {
          const gain = rpmGain * modeGain * torqueGain * gearGain;
          if (gain < 0.00001) continue;
          const clip = available.find(candidate => candidate.rpmAnchor === rpm && candidate.torqueAnchor === torque &&
            candidate.operatingMode === operating && candidate.gearRatio === gear);
          if (!clip) return [];
          targets.push({ clip, gain });
        }
      }
    }
  }
  return targets;
}

interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
  clip: ElectricClip;
  release: () => void;
  releaseAt: number;
  target: number;
}
interface UnitVoice {
  mapping: MotorSoundMapping;
  output: GainNode;
  sampled: GainNode;
  fallback: GainNode;
  procedural: ProceduralElectricUnit;
  loops: Map<string, Loop>;
  phase: number;
  phaseTime: number;
  rampEnd: number;
  fromHz: number;
  toHz: number;
  active: boolean;
  reason: string | null;
}

/** Owns electric playback only. Resource ownership stays with EngineAudio. */
export class SampledElectricVoice {
  private units: UnitVoice[] = [];
  private request = new AbortController();
  private profile?: VehicleAcousticProfile;
  public constructor(private readonly context: AudioContext, private readonly output: AudioNode,
    private readonly base: string, private readonly resources: SoundBankResources) {}

  public configure(profile?: VehicleAcousticProfile): void {
    this.clear(); this.profile = profile;
    const mapping = profile ? getVehicleSoundMapping(profile.vehicleId) : undefined;
    this.units = (mapping?.motors ?? []).map(motor => {
      const output = this.context.createGain(), sampled = this.context.createGain(), fallback = this.context.createGain();
      output.gain.value = 0; sampled.gain.value = 0; fallback.gain.value = 0;
      sampled.connect(output).connect(this.output); fallback.connect(output);
      const procedural = new ProceduralElectricUnit(this.context, fallback, motor.signature);
      return { mapping: motor, output, sampled, fallback, procedural, loops: new Map(), phase: 0,
        phaseTime: this.context.currentTime, rampEnd: this.context.currentTime, fromHz: 0, toHz: 0,
        active: false, reason: motor.reason };
    });
  }

  public get diagnostics() {
    return { available: this.units.some(unit => unit.mapping.status === 'mapped'),
      sources: this.units.reduce((sum, unit) => sum + unit.loops.size, 0),
      units: this.units.map(unit => ({ slot: unit.mapping.slot, family: unit.mapping.family,
        active: unit.active, status: unit.active ? 'mapped' : 'fallback', reason: unit.reason })) };
  }

  public update(t: Readonly<VehicleAcousticTelemetry>, mix: Readonly<AcousticMixState>, now: number): boolean {
    if (!this.units.length || !this.profile) return false;
    const states = this.units.map(unit => t.electricUnits.find(state => state.slot === unit.mapping.slot));
    const weights = states.map((state, i) => 0.1 * this.units[i]!.mapping.config.maxDrivePower + Math.abs(state?.mechanicalPower ?? 0));
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);
    let sources = this.units.reduce((sum, unit) => sum + unit.loops.size, 0);
    this.units.forEach((unit, index) => {
      const state = states[index];
      const enabled = state?.present && t.vehicleOperational && state.connection !== 'disconnected' && state.rpm > 1;
      const rpm = enabled ? state.rpm : 0;
      const at = now + 0.008;
      const elapsed = Math.max(0, at - unit.phaseTime), ramp = unit.rampEnd - unit.phaseTime;
      const partial = Math.min(elapsed, ramp);
      const hz = ramp > 0 ? unit.fromHz + (unit.toHz - unit.fromHz) * partial / ramp : unit.toHz;
      unit.phase += (unit.fromHz + hz) * .5 * partial + unit.toHz * (elapsed - partial);
      unit.phase %= PHASE_PERIOD;
      unit.phaseTime = at; unit.rampEnd = at + FADE; unit.fromHz = hz || rpm / 60; unit.toHz = rpm / 60;
      for (const [key, loop] of unit.loops) {
        if (loop.releaseAt && loop.releaseAt <= now) { this.stop(loop); unit.loops.delete(key); sources--; }
      }
      const targets = enabled && state ? electricTargets(unit.mapping, state) : [];
      let ready = targets.length > 0;
      for (const target of targets) {
        const key = this.resources.key(this.base, target.clip);
        this.resources.load(this.base, target.clip, (target.clip.frames + 128) / target.clip.sampleRate, this.request.signal);
        ready &&= Boolean(this.resources.get(key));
      }
      const needed = targets.filter(target => !unit.loops.has(target.clip.file)).length;
      if (sources + needed > MAX_SOURCES) ready = false;
      const holding = Boolean(enabled && unit.active && targets.length && !targets.some(target =>
        this.resources.failed(this.resources.key(this.base, target.clip))));
      const mode = state ? electricMode(state) : 'Coast';
      unit.reason = unit.mapping.reason ?? (mode === 'unsupported' ? 'Counter-motion absorption uses procedural fallback' :
        ready ? null : targets.length ? 'Bank pending, memory budget or asset failure' : enabled ? 'Unrecorded gear ratio' : 'Not rotating');
      const targetMap = new Map(targets.map(target => [target.clip.file, target]));
      for (const target of ready ? targets : []) {
        if (unit.loops.has(target.clip.file)) continue;
        const buffer = this.resources.get(this.resources.key(this.base, target.clip))!;
        const source = this.context.createBufferSource(), gain = this.context.createGain();
        source.buffer = buffer; source.loop = true;
        source.loopStart = target.clip.loopStart; source.loopEnd = target.clip.loopEnd;
        gain.gain.value = 0; source.connect(gain).connect(unit.sampled);
        const secondsPerRevolution = (target.clip.loopEnd - target.clip.loopStart) / target.clip.cycleCount;
        source.playbackRate.setValueAtTime(unit.fromHz * secondsPerRevolution, at);
        source.start(at, source.loopStart + unit.phase % target.clip.cycleCount * secondsPerRevolution);
        unit.loops.set(target.clip.file, { source, gain, clip: target.clip,
          release: this.resources.retain(buffer), releaseAt: 0, target: 0 }); sources++;
      }
      const cabin = this.profile!.cabin;
      const motorPerspective = cabin.exteriorMotorScale + (cabin.interiorMotorScale - cabin.exteriorMotorScale) * mix.cabinBlend;
      const inverterPerspective = cabin.exteriorInverterScale + (cabin.interiorInverterScale - cabin.exteriorInverterScale) * mix.cabinBlend;
      for (const [key, loop] of unit.loops) {
        const secondsPerRevolution = (loop.clip.loopEnd - loop.clip.loopStart) / loop.clip.cycleCount;
        loop.source.playbackRate.cancelScheduledValues(at);
        loop.source.playbackRate.setValueAtTime(unit.fromHz * secondsPerRevolution, at);
        loop.source.playbackRate.linearRampToValueAtTime(unit.toHz * secondsPerRevolution, at + FADE);
        const perspective = loop.clip.soundLayer === 'electrical-texture' ? inverterPerspective : motorPerspective;
        const gain = ready ? (targetMap.get(key)?.gain ?? 0) * perspective : holding ? loop.target : 0;
        loop.gain.gain.setTargetAtTime(gain, at, FADE);
        loop.target = gain;
        loop.releaseAt = gain ? 0 : loop.releaseAt || at + FADE * 4;
      }
      unit.active = ready || holding;
      unit.sampled.gain.setTargetAtTime(unit.active ? 1 : 0, at, FADE);
      unit.procedural.update(rpm, state?.torque ?? 0, unit.mapping.config.maxDriveTorque, mode === 'Regen', motorPerspective, inverterPerspective, at);
      unit.fallback.gain.setTargetAtTime(enabled && !unit.active ? 1 : 0, at, FADE);
      unit.output.gain.setTargetAtTime(smooth(rpm / 110) * .72 * Math.sqrt(weights[index]! / totalWeight), at, FADE);
    });
    return true;
  }

  private stop(loop: Loop): void {
    loop.source.onended = () => { loop.source.buffer = null; loop.release(); };
    loop.source.stop(); loop.source.disconnect(); loop.gain.disconnect();
  }
  private clear(): void {
    this.request.abort(); this.request = new AbortController();
    for (const unit of this.units) {
      for (const loop of unit.loops.values()) this.stop(loop);
      unit.procedural.dispose(); unit.fallback.disconnect(); unit.sampled.disconnect(); unit.output.disconnect();
    }
    this.units = [];
  }
  public dispose(): void { this.clear(); }
}
