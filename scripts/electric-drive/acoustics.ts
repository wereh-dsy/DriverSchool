import type { OperatingMode, SoundLayer, UnitParameters } from './bank';

export interface SpectralComponent { order: number; amplitude: number; phase: number }
export const ACOUSTIC_MODEL = {
  texture: 'deterministic random-phase shaft-order spectrum, closed every eight rotor revolutions',
  resonance: 'estimated broad frequency responses, adjusted by family, load, speed and reduction ratio',
  randomPhaseSeed: 'electric-drive-texture-1.1',
  bodyTextureComponents: 96,
  gearTextureComponents: 64,
  electricalTextureComponents: 32,
};

function randomValue(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  return (hash >>> 0) / 4294967296;
}

function bell(frequency: number, center: number, width: number): number {
  return Math.exp(-(((frequency - center) / width) ** 2));
}

/** Magnitude response only, keeping the common rotor phase reference intact. */
export function acousticResponse(unit: UnitParameters, frequency: number, rotation: number, load: number,
  mode: OperatingMode, layer: SoundLayer, ratio: number): number {
  const induction = unit.motorType === 'INDUCTION';
  const orderScale = unit.effectiveOrder / 3;
  const recovery = mode === 'Regen';
  if (layer === 'motor-body') {
    const low = 290 + 125 * orderScale + 190 * rotation + 95 * load;
    const middle = 970 + (induction ? 150 : 0) + 260 * rotation - 100 * load;
    const response = 0.66 + (0.30 + 0.24 * load) * bell(frequency, low, 260 + load * 180) +
      (0.19 + 0.25 * load) * bell(frequency, middle, 470 + rotation * 190);
    const cutoff = 2300 + 700 * load + 350 * rotation;
    return response / Math.sqrt(1 + (frequency / cutoff) ** (3.2 + 0.6 * load));
  }
  if (layer === 'electrical-texture') {
    const center = 1050 + 380 * rotation + (induction ? -120 : 100);
    const presence = 0.40 + 0.38 * bell(frequency, center, 650 + 280 * load);
    const cutoff = 2000 + 450 * load + 150 * rotation;
    return presence / Math.sqrt(1 + (frequency / cutoff) ** 4);
  }
  const center = 260 + ratio * 24 + rotation * 170;
  const middle = 1080 + ratio * 12 + load * 220;
  const pressure = recovery ? 0.34 : 0.23;
  return (0.64 + (0.30 + load * pressure) * bell(frequency, center, 240 + ratio * 8) +
    (0.20 + load * 0.23) * bell(frequency, middle, 470)) / Math.sqrt(1 + (frequency / 3500) ** 3);
}

/** Dense off-order components are irregular within the loop. Deterministic
 * phases are shared between anchors, loads and modes, and close exactly. */
export function mechanicalTexture(unit: UnitParameters, rpm: number, torque: number, mode: OperatingMode,
  layer: SoundLayer, ratio: number): SpectralComponent[] {
  const load = mode === 'Coast' ? 0 : torque;
  const rotation = rpm / unit.maxRPM;
  const count = layer === 'motor-body' ? 96 : layer === 'reduction-gear' ? 64 : 32;
  const induction = unit.motorType === 'INDUCTION';
  const energy = layer === 'motor-body'
    ? (0.0012 + 0.011 * load ** 1.3) * (induction ? 1.24 : 1)
    : layer === 'reduction-gear' ? 0.0015 + 0.005 * load : 0.0005 + 0.0018 * load;
  return Array.from({ length: count }, (_, index) => {
    const key = `${ACOUSTIC_MODEL.randomPhaseSeed}/${unit.familyId}/${layer}/${index}`;
    // A stride of five gives distinct 1/8-order components, avoiding the strong
    // integer electromagnetic harmonics while covering a shaped broad band.
    const order = (3 + index * 5) / 8;
    const frequency = order * rpm / 60;
    const center = layer === 'reduction-gear' ? 400 + 16 * ratio : 680 + 450 * rotation;
    const shape = 0.18 + 0.82 * bell(frequency, center, 550 + 650 * load);
    const response = acousticResponse(unit, frequency, rotation, load, mode, layer, ratio);
    return { order, amplitude: energy / Math.sqrt(count) * shape * response *
      (0.55 + 0.9 * randomValue(key + '/level')), phase: 2 * Math.PI * randomValue(key + '/phase') };
  });
}
