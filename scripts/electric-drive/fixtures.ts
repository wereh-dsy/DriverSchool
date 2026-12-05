import { SAMPLE_RATE, operatingMode, torqueCapacity, type Clip, type OperatingMode, type SoundLayer, type UnitParameters } from './bank';

const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
export const STAGES = ['READY stationary', 'Low-speed launch', 'Medium acceleration', 'High-speed acceleration',
  'Steady cruise', 'Lift-off coast', 'Light regeneration', 'Strong regeneration'] as const;
// Relative rotor speed refers to the primary unit in its initial ratio. These
// audition controls are fixtures, not a simulated vehicle or an OEM drive cycle.
const keys = [
  { time: 0, rpm: 0, torque: 0 }, { time: 4, rpm: 0, torque: 0 },
  { time: 8, rpm: 0.12, torque: 0.5 }, { time: 12, rpm: 0.35, torque: 0.8 },
  { time: 16, rpm: 0.85, torque: 0.9 }, { time: 17, rpm: 0.70, torque: 0.18 },
  { time: 20, rpm: 0.70, torque: 0.18 }, { time: 21, rpm: 0.66, torque: 0 },
  { time: 24, rpm: 0.63, torque: 0 }, { time: 25, rpm: 0.58, torque: -0.25 },
  { time: 28, rpm: 0.46, torque: -0.25 }, { time: 29, rpm: 0.40, torque: -0.85 },
  { time: 32, rpm: 0.14, torque: -0.85 },
];

interface WeightedClip { clip: Clip; samples: Int16Array; gain: number }
// Offline polyphase windowed-sinc resampling. Pitching up filters BEFORE
// decimation. Quantized rate buckets choose the more conservative cutoff.
const filters = new Map<number, Float64Array[]>();
function resamplingFilter(rate: number): Float64Array[] {
  const bucket = Math.ceil(Math.max(1, rate) * 8);
  const cached = filters.get(bucket);
  if (cached) return cached;
  const cutoff = 0.42 / (bucket / 8);
  const table = Array.from({ length: 257 }, (_, phase) => {
    const taps = Float64Array.from({ length: 64 }, (_, index) => {
      const x = index - 31 - phase / 256;
      const sinc = Math.abs(x) < 1e-10 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
      const window = 0.42 + 0.5 * Math.cos(Math.PI * x / 33) + 0.08 * Math.cos(2 * Math.PI * x / 33);
      return sinc * window;
    });
    const sum = taps.reduce((total, value) => total + value, 0);
    return taps.map(value => value / sum);
  });
  filters.set(bucket, table);
  return table;
}
function resample(samples: Int16Array, position: number, table: Float64Array[]): number {
  const index = Math.floor(position), taps = table[Math.round((position - index) * 256)]!;
  let value = 0;
  for (let i = 0; i < taps.length; i++) {
    const sample = (index - 31 + i + samples.length) % samples.length;
    value += samples[sample]! * taps[i]!;
  }
  return value / 32768;
}
export interface FixtureOptions {
  axisLoadScale?: Partial<Record<'front' | 'rear', number>>;
  fixed?: { rpm: number; torque: number };
  seconds?: number;
}
export function renderFixture(units: UnitParameters[], clips: Clip[], pcm: Map<string, Int16Array>, options: FixtureOptions = {}) {
  const primary = units.find(unit => unit.axle === 'rear') ?? units[0]!;
  const seconds = options.seconds ?? 32, output = new Float64Array(seconds * SAMPLE_RATE);
  const stems: Record<SoundLayer, Float64Array> = {
    'motor-body': new Float64Array(output.length), 'electrical-texture': new Float64Array(output.length),
    'reduction-gear': new Float64Array(output.length),
  };
  const phases = units.map(() => 0);
  const axisOutputs = Object.fromEntries(units.map(unit => [unit.axle, new Float64Array(output.length)]));
  let segment = 0;
  const trace: Array<Record<string, unknown>> = [];
  function controls(time: number) {
    if (options.fixed) return options.fixed;
    while (segment + 1 < keys.length - 1 && time > keys[segment + 1]!.time) segment++;
    const a = keys[segment]!, b = keys[segment + 1]!;
    const alpha = smooth((time - a.time) / (b.time - a.time));
    return { rpm: a.rpm + (b.rpm - a.rpm) * alpha, torque: a.torque + (b.torque - a.torque) * alpha };
  }
  function unitState(unit: UnitParameters, wheelRPM: number, demand: number, shift: number) {
    const ratio = unit.ratios.length > 1 ? unit.ratios[0]! * (1 - shift) + unit.ratios[1]! * shift : unit.ratios[0]!;
    const rpm = Math.min(unit.maxRPM, wheelRPM * ratio);
    const torque = demand * (options.axisLoadScale?.[unit.axle] ?? 1);
    const capacity = torqueCapacity(unit, rpm, operatingMode(rpm * Math.PI / 30, torque));
    const actualTorque = torque * capacity;
    return { ratio, rpm, torque, actualTorque, mechanicalPower: actualTorque * rpm * Math.PI / 30 };
  }
  function contribution(index: number, states: ReturnType<typeof unitState>[]) {
    // This allocates contribution by each axis' mechanical effort with a small
    // rated-capability floor for coast. It never measures or normalizes PCM RMS.
    const weights = states.map((state, i) => 0.10 * units[i]!.maxDrivePower + Math.abs(state.mechanicalPower));
    return Math.sqrt(weights[index]! / weights.reduce((sum, value) => sum + value, 0));
  }
  function voices(unit: UnitParameters, rpm: number, torque: number, gearRatio: number): WeightedClip[] {
    const result: WeightedClip[] = [];
    const energyFlow = operatingMode(rpm * Math.PI / 30, torque);
    const mode: OperatingMode = energyFlow === 'Regen' ? 'Regen' : 'Drive';
    const poweredWeight = smooth(Math.abs(torque) / 0.1);
    for (const operating of [mode, 'Coast'] as const) {
      const modeGain = operating === 'Coast' ? 1 - poweredWeight : poweredWeight;
      if (!modeGain) continue;
      for (const layer of Object.keys(stems) as SoundLayer[]) {
        const candidates = clips.filter(clip => clip.familyId === unit.familyId && clip.soundLayer === layer &&
          clip.operatingMode === operating && (layer !== 'reduction-gear' || clip.gearRatio === gearRatio));
        const rpms = [...new Set(candidates.map(clip => clip.rpmAnchor))].sort((a, b) => a - b);
        const normalized = Math.max(rpms[0]!, Math.min(rpms[rpms.length - 1]!, rpm / unit.maxRPM));
        const high = Math.max(1, rpms.findIndex(value => value >= normalized));
        const low = high - 1, alpha = (normalized - rpms[low]!) / (rpms[high]! - rpms[low]!);
        for (const [anchor, rpmGain] of [[rpms[low]!, 1 - alpha], [rpms[high]!, alpha]]) {
          const row = candidates.filter(clip => clip.rpmAnchor === anchor).sort((a, b) => a.torqueAnchor - b.torqueAnchor);
          if (operating === 'Coast') {
            result.push({ clip: row[0]!, samples: pcm.get(row[0]!.file)!, gain: modeGain * rpmGain! });
            continue;
          }
          const load = Math.max(0.1, Math.min(0.95, Math.abs(torque)));
          const upper = load <= 0.5 ? 1 : 2, lower = upper - 1;
          const blend = (load - row[lower]!.torqueAnchor) / (row[upper]!.torqueAnchor - row[lower]!.torqueAnchor);
          for (const [clip, weight] of [[row[lower]!, 1 - blend], [row[upper]!, blend]] as const) {
            result.push({ clip, samples: pcm.get(clip.file)!, gain: modeGain * rpmGain! * weight });
          }
        }
      }
    }
    return result;
  }
  for (let block = 0; block < output.length; block += 160) {
    const time = block / SAMPLE_RATE, state = controls(time);
    const nextTime = Math.min(seconds, (block + 160) / SAMPLE_RATE), nextState = controls(nextTime);
    const shift = smooth((time - 10.8) / 0.20);
    const nextShift = smooth((nextTime - 10.8) / 0.20);
    const wheelRPM = state.rpm * primary.maxRPM / primary.ratios[0]!;
    const nextWheelRPM = nextState.rpm * primary.maxRPM / primary.ratios[0]!;
    const states = units.map(unit => unitState(unit, wheelRPM, state.torque, shift));
    const nextStates = units.map(unit => unitState(unit, nextWheelRPM, nextState.torque, nextShift));
    units.forEach((unit, unitIndex) => {
      const { ratio, rpm, torque, actualTorque, mechanicalPower } = states[unitIndex]!;
      const { rpm: nextRPM, torque: nextTorque, ratio: nextRatio } = nextStates[unitIndex]!;
      const mix = contribution(unitIndex, states), nextMix = contribution(unitIndex, nextStates);
      const mode = operatingMode(rpm * Math.PI / 30, actualTorque);
      if (block % (SAMPLE_RATE / 2) === 0) trace.push({ time, unit: unit.id, rpm, torqueNm: actualTorque,
        mechanicalPowerW: mechanicalPower, recovering: mode === 'Regen', mode, ratio, contribution: mix });
      const list = unit.ratios.length > 1 ? [
        ...voices(unit, rpm, torque, unit.ratios[0]!).map(v => ({ ...v, gain: v.gain * (1 - shift) })),
        ...voices(unit, rpm, torque, unit.ratios[1]!).map(v => ({ ...v, gain: v.gain * shift })),
      ] : voices(unit, rpm, torque, ratio);
      const nextList = unit.ratios.length > 1 ? [
        ...voices(unit, nextRPM, nextTorque, unit.ratios[0]!).map(v => ({ ...v, gain: v.gain * (1 - nextShift) })),
        ...voices(unit, nextRPM, nextTorque, unit.ratios[1]!).map(v => ({ ...v, gain: v.gain * nextShift })),
      ] : voices(unit, nextRPM, nextTorque, nextRatio);
      const blendVoices = new Map<string, WeightedClip & { nextGain: number }>();
      for (const voice of list) {
        const existing = blendVoices.get(voice.clip.file);
        if (existing) existing.gain += voice.gain;
        else blendVoices.set(voice.clip.file, { ...voice, nextGain: 0 });
      }
      for (const voice of nextList) {
        const existing = blendVoices.get(voice.clip.file);
        if (existing) existing.nextGain += voice.gain;
        else blendVoices.set(voice.clip.file, { ...voice, gain: 0, nextGain: voice.gain });
      }
      const prepared = [...blendVoices.values()].filter(voice => voice.gain > 1e-10 || voice.nextGain > 1e-10)
        .map(voice => ({ ...voice, filter: resamplingFilter(Math.max(rpm, nextRPM) / voice.clip.referenceRPM) }));
      for (let i = block; i < Math.min(output.length, block + 160); i++) {
        const localTime = i / SAMPLE_RATE;
        const alpha = (i - block) / 160;
        const currentRPM = rpm + (nextRPM - rpm) * alpha;
        const motion = smooth(currentRPM / 110);
        const release = smooth((seconds - localTime) / 0.12);
        const onset = options.fixed ? smooth(localTime / 0.03) : 1;
        for (const voice of prepared) {
          const position = (phases[unitIndex]! % voice.clip.cycleCount) / voice.clip.cycleCount * voice.samples.length;
          const sample = resample(voice.samples, position, voice.filter);
          // Fixed headroom shared by all previews. Stem levels were rendered
          // independently and are not loudness-normalized per condition.
          const gain = voice.gain + (voice.nextGain - voice.gain) * alpha;
          const axisMix = mix + (nextMix - mix) * alpha;
          const value = sample * gain * motion * release * onset * 0.72 * axisMix;
          output[i] = output[i]! + value;
          axisOutputs[unit.axle]![i] = axisOutputs[unit.axle]![i]! + value;
          stems[voice.clip.soundLayer][i] = stems[voice.clip.soundLayer][i]! + value;
        }
        phases[unitIndex] = phases[unitIndex]! + currentRPM / (60 * SAMPLE_RATE);
      }
    });
  }
  const encode = (samples: Float64Array) => Int16Array.from(samples, value => {
    if (Math.abs(value) >= 0.98) throw new Error('Preview exceeded headroom');
    return Math.round(value * 32767);
  });
  return { samples: encode(output), stems: Object.fromEntries(Object.entries(stems).map(([key, value]) => [key, encode(value)])),
    axes: Object.fromEntries(Object.entries(axisOutputs).map(([key, value]) => [key, encode(value)])),
    trajectory: { version: 1, durationSeconds: seconds, stages: STAGES.map((name, i) => ({ name, start: i * 4, end: (i + 1) * 4 })),
      keys: options.fixed ? [{ time: 0, ...options.fixed }, { time: seconds, ...options.fixed }] : keys,
      shift: !options.fixed && primary.ratios.length > 1 ? { start: 10.8, duration: 0.20, from: primary.ratios[0], to: primary.ratios[1] } : undefined,
      axisLoadScale: options.axisLoadScale, mixingModel: 'estimated mechanical-power contribution, no PCM loudness normalization',
      estimatedIndependentUnitDemands: true, trace } };
}
