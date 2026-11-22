/** A short firing-pressure texture: uneven first combustions, then a denser
 * cylinder pulse train settling into idle. Compiled during loading, never ignition. */
export function synthesizeIgnitionCombustion(sampleRate: number, duration: number, startHz: number, peakHz: number, idleHz: number): Float32Array {
  const samples = new Float32Array(Math.ceil(sampleRate * duration));
  let seed = 0x51a7, phase = 0, age = 1, pulse = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate, u = t / duration;
    const frequency = u < .28 ? startHz + (peakHz - startHz) * u / .28 : idleHz + (peakHz - idleHz) * Math.exp(-(u - .28) * 6);
    phase += Math.max(12, frequency) / sampleRate;
    if (phase >= 1 || i === 0) { phase %= 1; age = 0; pulse++; }
    // Compression irregularity decays after the engine catches. No tonal sweep:
    // each cylinder excites a short damped exhaust/body impulse and gas texture.
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const noise = (seed >>> 0) / 2147483648 - 1;
    const uneven = 1 - .38 * Math.exp(-u * 8) * (pulse % 3 === 0 ? 1 : .2);
    const pressure = Math.exp(-age * 95) * (Math.sin(age * 2 * Math.PI * 105) + .42 * Math.sin(age * 2 * Math.PI * 235));
    const gas = noise * Math.exp(-age * 185) * .32;
    samples[i] = (pressure * .68 + gas) * uneven * Math.min(1, (duration - t) / .035);
    age += 1 / sampleRate;
  }
  return samples;
}
