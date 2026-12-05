import { BANK_CYCLES, BANK_RATE } from '../../src/audio/EngineSoundBank';
import type { EngineAcousticSignature } from '../../src/audio/VehicleAcousticProfile';

const TAU = Math.PI * 2;
const OVERSAMPLE = 4;
export const COMBUSTION_RATE = BANK_RATE * OVERSAMPLE;
type Condition = 'power' | 'idle' | 'overrun';
type Transient = 'catch' | 'shutdown';
interface FiringGeometry {
  order: readonly number[];
  angles: readonly number[];
  banks: readonly number[];
}

function lowpass(input: Float64Array, hz: number, periodic: boolean): Float64Array {
  const output = new Float64Array(input.length);
  const alpha = 1 - Math.exp(-TAU * hz / COMBUSTION_RATE);
  let value = 0;
  for (let pass = periodic ? -1 : 0; pass <= 0; pass++) {
    for (let i = 0; i < input.length; i++) {
      value += alpha * (input[i]! - value);
      if (pass === 0) output[i] = value;
    }
  }
  return output;
}

/** Damped pressure mode with a DC zero and a phase response set by its poles. */
function mode(input: Float64Array, hz: number, seconds: number, periodic: boolean): Float64Array {
  const output = new Float64Array(input.length);
  const radius = Math.exp(-1 / (seconds * COMBUSTION_RATE));
  const a = 2 * radius * Math.cos(TAU * hz / COMBUSTION_RATE);
  const b = -radius * radius, gain = (1 - radius * radius) * 0.5;
  let y1 = 0, y2 = 0, x1 = 0, x2 = 0;
  for (let pass = periodic ? -4 : 0; pass <= 0; pass++) {
    for (let i = 0; i < input.length; i++) {
      const x = input[i]!;
      const value = (x - x2) * gain + a * y1 + b * y2;
      y2 = y1; y1 = value; x2 = x1; x1 = x;
      if (pass === 0) output[i] = value;
    }
  }
  return output;
}

function sample(input: Float64Array, position: number, periodic: boolean): number {
  const n = input.length;
  const index = Math.floor(position), fraction = position - index;
  if (periodic) {
    const i = (index % n + n) % n;
    return input[i]! * (1 - fraction) + input[(i + 1) % n]! * fraction;
  }
  return (input[index] ?? 0) * (1 - fraction) + (input[index + 1] ?? 0) * fraction;
}

const easing = (t: number): number => t * t * t * (10 + t * (-15 + t * 6));
const msFrames = (milliseconds: number): number => milliseconds * COMBUSTION_RATE / 1000;

/**
 * Exhaust valve blow-down. The attack and peak join with zero slope.
 * Pressure relaxes toward ambient through a short release and a longer gas tail.
 */
function blowDown(t: number, rise: number, decay: number): number {
  if (t <= 0) return 0;
  if (t < rise) return easing(t / rise);
  const d = (t - rise) / decay;
  const smooth = d + 0.24 * Math.expm1(-d / 0.24);
  return 0.8 * Math.exp(-smooth * 1.75) + 0.2 * Math.exp(-smooth * 0.62);
}

const halfFilter = 112;
const decimator = Float64Array.from({ length: 2 * halfFilter + 1 }, (_, i) => {
  const k = i - halfFilter, cutoff = 13_600 / COMBUSTION_RATE;
  const sinc = k ? Math.sin(TAU * cutoff * k) / (Math.PI * k) : 2 * cutoff;
  return sinc * (0.42 + 0.5 * Math.cos(Math.PI * k / halfFilter) + 0.08 * Math.cos(TAU * k / halfFilter));
});
const filterDC = decimator.reduce((sum, tap) => sum + tap, 0);
for (let i = 0; i < decimator.length; i++) decimator[i] = decimator[i]! / filterDC;

export function decimatorGain(hz: number): number {
  return Math.abs(decimator.reduce((sum, tap, i) =>
    sum + tap * Math.cos(TAU * hz * (i - halfFilter) / COMBUSTION_RATE), 0));
}

function downsample(input: Float64Array, periodic: boolean): Float64Array {
  return Float64Array.from({ length: input.length / OVERSAMPLE }, (_, i) => {
    let value = 0;
    const start = i * OVERSAMPLE - halfFilter;
    for (let j = 0; j < decimator.length; j++) {
      let index = start + j;
      if (periodic) {
        if (index < 0) index += input.length;
        else if (index >= input.length) index -= input.length;
      }
      value += (input[index] ?? 0) * decimator[j]!;
    }
    return value;
  });
}

function pressureAtCollectors(e: EngineAcousticSignature, g: FiringGeometry, size: number, rpm: number,
  load: number, condition: Condition, intake: boolean, event?: Transient): Float64Array[] {
  const periodic = event === undefined;
  const signals = Array.from({ length: Math.max(...g.banks) + 1 }, () => new Float64Array(size));
  const cycleFrames = periodic ? size / BANK_CYCLES : COMBUSTION_RATE * 120 / rpm;
  const chamberScale = Math.cbrt((e.displacementL / e.cylinderCount) / 0.5);
  const flowMach = Math.min(1, rpm / e.redlineRPM);
  const airSpeed = intake ? 350 : 385 + 65 * load + 34 * flowMach;
  const openFlow = intake ? 0 : Math.min(1, e.exhaustCharacterHz / 1500) ** 3 * flowMach * load;
  const rise = msFrames((intake ? 1.36 : 1.04) * chamberScale * (1 - 0.33 * load) * (1 - 0.15 * flowMach - 0.27 * openFlow));
  const decay = msFrames((condition === 'overrun' ? 3.5 : intake ? 2.35 : 2.05) * chamberScale * (1 - 0.20 * load - 0.18 * openFlow));
  const count = Math.ceil(rise + decay * 11);
  const kernel = Float64Array.from({ length: count + 1 }, (_, j) => {
    const pressure = blowDown(j, rise, decay);
    const refill = blowDown(j - decay * 0.72, rise * 1.15, decay * 1.32);
    const end = Math.min(1, (count - j) / (decay * 2));
    return (pressure - (intake ? 0.29 : 0.38) * refill) * easing(end);
  });
  function hit(at: number, index: number, cycle: number, transientGain = 1): void {
    const cylinder = g.order[index]!, bank = g.banks[index]!, signal = signals[bank]!;
    // Small runner length differences retain cylinder identity. Flat-plane
    // layouts use more symmetric headers with less bank-to-bank delay.
    const runnerM = (intake ? 0.27 : 0.39) * chamberScale + (cylinder % 4) * 0.019 +
      bank * (e.layout === 'FLAT_PLANE_V' ? 0.018 : 0.067);
    const start = at + runnerM / airSpeed * COMBUSTION_RATE + (intake ? cycleFrames * 0.095 : 0);
    const whole = Math.floor(start), fraction = start - whole;
    const variation = condition === 'idle' ? 0.035 : 0.017;
    const amplitude = transientGain * (0.52 + 0.63 * load) * (0.96 + 0.075 * Math.sin(cylinder * 2.3)) *
      (1 + variation * Math.sin(TAU * cycle / (condition === 'idle' ? 6 : 4) + cylinder)) * (bank ? 0.95 : 1);
    for (let j = 1; j <= count; j++) {
      let k = whole + j;
      if (k >= size) {
        if (!periodic) break;
        k %= size;
      }
      const value = kernel[j]! * (1 - fraction) + kernel[j - 1]! * fraction;
      signal[k] = signal[k]! + amplitude * value;
    }
  }
  if (periodic) {
    for (let cycle = 0; cycle < BANK_CYCLES; cycle++) {
      for (let j = 0; j < g.angles.length; j++) hit((cycle + g.angles[j]! / 720) * cycleFrames, j, cycle);
    }
  } else {
    let phase = 0, index = 0;
    for (let i = 0; i < size; i++) {
      const t = i / size;
      const speed = rpm * (event === 'catch' ? 0.55 + 4.4 * t * Math.exp(-3 * t) : (1 - t) ** 1.6);
      phase += speed / (120 * COMBUSTION_RATE);
      const cycle = Math.floor(index / g.angles.length), cylinder = index % g.angles.length;
      if (phase >= cycle + g.angles[cylinder]! / 720) {
        const energy = event === 'catch' ? Math.min(1, t * 11 + 0.12) : (1 - t) ** 1.35;
        hit(i, cylinder, cycle, energy);
        index++;
      }
    }
  }
  return signals;
}

export function renderCombustion(e: EngineAcousticSignature, g: FiringGeometry, rpm: number, load: number,
  condition: Condition, intake: boolean, event?: Transient): Int16Array {
  const periodic = event === undefined;
  const frames = Math.round(BANK_RATE * (periodic ? 120 * BANK_CYCLES / rpm : event === 'catch' ? 0.48 : 0.65));
  const size = frames * OVERSAMPLE;
  const rev = Math.max(0, (rpm - e.idleRPM) / (e.redlineRPM - e.idleRPM));
  const openness = Math.min(1, e.exhaustCharacterHz / 1500);
  const thermal = Math.sqrt((385 + 75 * load + 25 * rev) / 440);
  const collector = new Float64Array(size);
  const banks = pressureAtCollectors(e, g, size, rpm, load, condition, intake, event);
  for (const [bank, pressure] of banks.entries()) {
    const conducted = lowpass(pressure, (intake ? 2650 : 1380 + 1070 * openness) * (0.82 + 0.31 * load), periodic);
    const path = msFrames((intake ? 1.15 : 2.05 + (1 - openness) * 1.4) / thermal);
    const asymmetry = msFrames(bank * (e.layout === 'FLAT_PLANE_V' ? 0.11 : 0.43));
    for (let i = 0; i < size; i++) {
      const t = i - path - asymmetry;
      // Direct *propagated* wave and band-damped reflection from the junction.
      const forward = sample(conducted, t, periodic);
      const reflected = sample(conducted, t - path * 1.52, periodic);
      collector[i] = collector[i]! + 0.82 * forward - 0.32 * reflected;
    }
  }
  const fundamental = (intake ? e.intakeBaseHz * 0.73 : e.exhaustResonanceHz) * thermal;
  const character = (intake ? e.intakeBaseHz * 1.65 : e.exhaustCharacterHz) * (0.93 + 0.12 * rev) * thermal;
  const body = mode(collector, fundamental, intake ? 0.009 : 0.013 + (1 - openness) * 0.007, periodic);
  const mid = mode(collector, character, 0.005 + 0.002 * openness, periodic);
  const transmission = intake ? 0 : openness ** 3 * (0.26 + 0.74 * load) * (0.28 + 0.72 * rev);
  const presence = transmission > 0 ? mode(collector, character * 1.43, 0.0038, periodic) : undefined;
  const upper = mode(collector, Math.min(4800, character * 2.25), 0.0033, periodic);
  const damped = lowpass(collector, intake ? 1580 : 730 + 790 * openness, periodic);
  const broadened = lowpass(damped, intake ? 480 : 220 + 210 * openness, periodic);
  const result = new Float64Array(size);
  const detail = intake ? 0.31 + 0.29 * load : 0.10 + openness * (0.20 + 0.42 * load + 0.30 * rev);
  for (let i = 0; i < size; i++) {
    const main = (damped[i]! - broadened[i]!) * (intake ? 0.28 : 0.34) + body[i]! * (intake ? 0.58 : 0.83);
    const harmonics = (mid[i]! + upper[i]! * (0.24 + 0.41 * rev)) * detail +
      ((presence?.[i] ?? 0) + upper[i]! * 0.65) * transmission;
    // A separate, weak transmitted upper band gives open pipes bite. Luxury and
    // turbo layouts get more attenuation without lowering the whole output.
    const leakage = (collector[i]! - damped[i]!) * (0.022 + 0.095 * openness * openness) * (0.36 + 0.64 * load);
    result[i] = main + harmonics + leakage;
  }
  const filtered = downsample(result, periodic);
  const mean = filtered.reduce((sum, value) => sum + value, 0) / frames;
  let square = 0, peak = 0;
  for (let i = 0; i < frames; i++) {
    const value = filtered[i]! - mean;
    filtered[i] = value;
    peak = Math.max(peak, Math.abs(value)); square += value * value;
  }
  const target = intake ? 0.23 + load * 0.04 : 0.355 + load * 0.055;
  const scale = Math.min(target / Math.max(1e-9, Math.sqrt(square / frames)), 0.86 / Math.max(1e-9, peak));
  if (!periodic) {
    const envelope = (i: number) => easing(Math.min(1, i / 320, (frames - i - 1) / 1280));
    // Remove the envelope-weighted mean so the tapered endpoints stay exactly zero.
    let weighted = 0, weight = 0;
    for (let i = 0; i < frames; i++) {
      const w = envelope(i);
      weighted += filtered[i]! * w; weight += w;
    }
    const residual = weighted / weight;
    const eventScale = Math.min(scale, 0.86 / Math.max(1e-9, peak + Math.abs(residual)));
    return Int16Array.from(filtered, (value, i) => Math.round((value - residual) * envelope(i) * eventScale * 32767));
  }
  const step = TAU * BANK_CYCLES * e.cylinderCount / frames;
  let real = 0, imaginary = 0;
  for (let i = 0; i < frames; i++) {
    real += filtered[i]! * Math.cos(i * step);
    imaginary -= filtered[i]! * Math.sin(i * step);
  }
  const origin = intake ? -0.095 * TAU * e.cylinderCount : 0;
  const delta = Math.atan2(imaginary, real) - origin;
  const shift = Math.round(-Math.atan2(Math.sin(delta), Math.cos(delta)) / step);
  return Int16Array.from(filtered, (_, i) => Math.round(filtered[(i + frames + shift) % frames]! * scale * 32767));
}
