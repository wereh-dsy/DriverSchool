import { GUARD_FRAMES, SAMPLE_RATE, type OperatingMode, type SoundLayer, type UnitParameters } from './bank';
import { acousticResponse, mechanicalTexture } from './acoustics';

const TAU = Math.PI * 2;
export const BAND_LIMIT_HZ = 12000;
export interface Partial { order: number; amplitude: number; phase: number }

/** Analytic additive synthesis, including explicit modulation sidebands.
 * No nonlinear stage follows band limitation. All acoustic envelopes are estimates. */
export function partials(unit: UnitParameters, rpm: number, torque: number, mode: OperatingMode,
  layer: SoundLayer, ratio: number): Partial[] {
  const rotation = rpm / unit.maxRPM, regen = mode === 'Regen';
  const load = mode === 'Coast' ? 0 : torque;
  const effective = unit.effectiveOrder, induction = unit.motorType === 'INDUCTION';
  const result: Partial[] = [];
  function add(order: number, amplitude: number, phase: number): void {
    const frequency = order * rpm / 60;
    const taper = Math.max(0, Math.min(1, (BAND_LIMIT_HZ - frequency) / 1800));
    const band = taper * taper * (3 - 2 * taper);
    if (frequency > 18 && band > 0) {
      const response = acousticResponse(unit, frequency, rotation, load, mode, layer, ratio);
      result.push({ order, amplitude: amplitude * band * response, phase });
    }
  }
  if (layer === 'motor-body') {
    const energy = (mode === 'Coast' ? 0.024 : 0.052 + 0.125 * load ** 0.8) * (regen ? 0.9 : 1);
    for (let harmonic = 1; harmonic <= 12; harmonic++) {
      const order = effective * harmonic, frequency = order * rpm / 60;
      const radiation = 0.30 + 0.70 * Math.exp(-(((frequency - 650 - 280 * load) / 1500) ** 2));
      const amplitude = energy * radiation / harmonic ** (1.75 - 0.22 * load + (regen ? 0.10 : 0));
      const phase = harmonic === 1 ? 0 : 0.46 * Math.sin(harmonic * 1.73);
      add(order, amplitude, phase);
      const modulation = induction ? 0.12 : 0.045;
      add(order - 0.25, amplitude * modulation, phase - 0.6);
      add(order + 0.25, amplitude * modulation, phase + 0.6);
    }
    add(1, energy * 0.17, 0.24);
  } else if (layer === 'electrical-texture') {
    const energy = (0.003 + 0.012 * load) * (regen ? 1.18 : 1);
    // Shaft-order bands, not a claim about the physical PWM carrier or slip.
    for (let band = 0; band < 4; band++) {
      const center = effective * (5 + band * 2) + (induction ? 0.5 : 0);
      const amplitude = energy / (1 + band * 0.8);
      add(center, amplitude, 0.7 + band * 1.9);
      add(center - 0.5, amplitude * (0.26 + load * 0.18), -0.4 + band);
      add(center + 0.5, amplitude * (0.24 + rotation * 0.13), 1.2 + band);
    }
  } else {
    const energy = 0.012 + 0.019 * load * (regen ? 0.85 : 1);
    // 12 is an estimated acoustic order, not a tooth count. Quantize to 1/8
    // shaft order for an exact periodic output-shaft band at the actual ratio.
    const outputOrder = Math.round((12 / ratio) * 8) / 8;
    for (let harmonic = 1; harmonic <= 8; harmonic++) {
      const amplitude = energy / harmonic ** (1.5 - load * 0.15);
      add(outputOrder * harmonic, amplitude * 0.68, harmonic * 0.27);
      add((7 + (regen ? 0.25 : 0)) * harmonic, amplitude * 0.32, harmonic * 0.73);
      add(outputOrder * harmonic - 0.125, amplitude * (0.025 + 0.055 * load), harmonic * 0.27 - 0.7);
      add(outputOrder * harmonic + 0.125, amplitude * (0.025 + 0.055 * load), harmonic * 0.27 + 0.7);
    }
  }
  for (const texture of mechanicalTexture(unit, rpm, torque, mode, layer, ratio)) {
    const frequency = texture.order * rpm / 60;
    const taper = Math.max(0, Math.min(1, (BAND_LIMIT_HZ - frequency) / 1800));
    if (frequency > 18 && taper > 0) result.push({ ...texture, amplitude: texture.amplitude * taper * taper * (3 - 2 * taper) });
  }
  return result;
}

export function renderLoop(unit: UnitParameters, rpm: number, torque: number,
  mode: OperatingMode, layer: SoundLayer, ratio: number) {
  const cycles = Math.max(8, Math.round(rpm * 0.24 / 60 / 8) * 8);
  const frames = Math.round(SAMPLE_RATE * cycles * 60 / rpm);
  const referenceRPM = SAMPLE_RATE * cycles * 60 / frames;
  const components = partials(unit, referenceRPM, torque, mode, layer, ratio);
  const pcm = new Float64Array(frames);
  for (const p of components) {
    const bin = p.order * cycles;
    if (Math.abs(bin - Math.round(bin)) > 1e-8) throw new Error('Non-periodic acoustic order');
    for (let i = 0; i < frames; i++) pcm[i] = pcm[i]! + p.amplitude * Math.sin(TAU * bin * i / frames + p.phase);
  }
  const samples = Int16Array.from(pcm, sample => {
    if (Math.abs(sample) >= 0.95) throw new Error('Synthesis exceeded headroom');
    return Math.round(sample * 32767);
  });
  return { samples, frames, cycles, referenceRPM, maxPartialHz: Math.max(...components.map(p => p.order * referenceRPM / 60)) };
}

export function wave(samples: Int16Array, guard = GUARD_FRAMES): Buffer {
  const frames = samples.length + 2 * guard, result = Buffer.alloc(44 + frames * 2);
  result.write('RIFF', 0); result.writeUInt32LE(result.length - 8, 4); result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16); result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22);
  result.writeUInt32LE(SAMPLE_RATE, 24); result.writeUInt32LE(SAMPLE_RATE * 2, 28);
  result.writeUInt16LE(2, 32); result.writeUInt16LE(16, 34); result.write('data', 36); result.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) result.writeInt16LE(samples[(i - guard + samples.length) % samples.length]!, 44 + i * 2);
  return result;
}
