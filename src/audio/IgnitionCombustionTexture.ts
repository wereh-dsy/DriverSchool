/**
 * Compiles procedural, sample-accurate startup acoustic buffers during vehicle
 * loading (never allocated at ignition time).
 */

/**
 * Natural 12V planetary-gear starter + cylinder compression-stroke cranking texture:
 * - Brief dry mechanical solenoid/pinion engagement thud (0..18 ms, no ringing sine bells)
 * - Rhythmic TDC compression resistance ("chug-chug-chug"): driven by crank amplitude sag,
 *   muffled low-frequency cylinder compression thump, and post-TDC airflow puffs
 * - Warm integer-harmonic DC starter motor & reduction gear texture (gentle 6% TDC speed
 *   droop only — no exaggerated FM siren sweeps or inharmonic metallic clangor).
 */
export function synthesizeStarterCrank(
  sampleRate: number,
  duration: number,
  startHz: number,
  endHz: number,
  pulseHz: number,
  electricSpin: boolean,
): Float32Array {
  const safeRate = Math.max(8_000, sampleRate);
  const safeDuration = Math.max(0.18, duration);
  const samples = new Float32Array(Math.ceil(safeRate * safeDuration));
  let seed = 0x9e3779b1;
  let compPhase = 0.22;
  let motorPhase = 0;

  // Simple 1-pole / 2-stage lowpass & bandpass noise state (zero ringing)
  let lpNoise = 0;
  let hpNoise = 0;
  let prevRawNoise = 0;
  let puffLp = 0;

  const alphaBrush = Math.min(0.65, (2 * Math.PI * 520) / (safeRate + 2 * Math.PI * 520));
  const alphaPuff = Math.min(0.65, (2 * Math.PI * 260) / (safeRate + 2 * Math.PI * 260));
  const alphaClack = Math.min(0.65, (2 * Math.PI * 340) / (safeRate + 2 * Math.PI * 340));
  let clackLp = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const t = i / safeRate;
    const u = t / safeDuration;

    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const white = (seed >>> 0) / 2147483648 - 1;

    // Band-limited mechanical noise textures
    hpNoise = 0.92 * (hpNoise + white - prevRawNoise);
    prevRawNoise = white;
    lpNoise += alphaBrush * (hpNoise - lpNoise);
    puffLp += alphaPuff * (white - puffLp);
    clackLp += alphaClack * (white - clackLp);

    // 1. Dry mechanical Bendix solenoid/gear engagement thud (0..22 ms)
    let engage = 0;
    if (!electricSpin && t < 0.026) {
      const thud = Math.exp(-t * 175) * Math.sin(t * 2 * Math.PI * 118) * 0.42;
      const latch = Math.exp(-t * 280) * clackLp * 0.85;
      engage = thud + latch;
    }

    // 2. Smooth compression-stroke cadence (continuous phase — zero abrupt phase-reset clicks)
    const spinUp = 1 - Math.exp(-t * 6.5);
    const strokeRate = Math.max(2.5, pulseHz) * (0.78 + 0.25 * spinUp);
    // Gaussian compression peak around 0.55 and expansion release around 0.78
    const dTdc = compPhase - 0.55;
    const tdcPeak = Math.exp(-(dTdc * dTdc) / 0.024);
    const dExp = compPhase - 0.78;
    const expRelease = Math.exp(-(dExp * dExp) / 0.022);

    // Gentle physical crank speed droop (only 6% -> natural cadence, zero alien warble)
    const speedDrop = electricSpin ? 0.02 : 0.065;
    const speedMod = 1 - speedDrop * tdcPeak + speedDrop * 0.45 * expRelease;
    compPhase = (compPhase + (strokeRate * speedMod) / safeRate) % 1;

    // 3. Warm integer-harmonic starter motor + planetary gear hum
    // Use endHz * ~1.45 so the starter sits comfortably in the 140-190 Hz chest/gear band
    const motorFreq = (startHz * 1.15 + (endHz * 1.45 - startHz * 1.15) * Math.min(1, spinUp * 0.88 + u * 0.14)) * speedMod;
    motorPhase = (motorPhase + motorFreq / safeRate) % 1;
    const p2 = motorPhase * Math.PI * 2;
    const motorTone =
      0.56 * Math.sin(p2) +
      0.28 * Math.sin(p2 * 2) +
      (electricSpin ? 0.05 : 0.12) * Math.sin(p2 * 3);

    // 4. Compression "顿感": clear amplitude envelope modulation + low-end TDC piston thump + air puff
    const ampMod = electricSpin ? (0.82 + 0.18 * tdcPeak) : (0.38 + 0.62 * tdcPeak);
    const pistonThump = electricSpin
      ? 0.08 * tdcPeak
      : 0.36 * tdcPeak * (0.75 + 0.25 * Math.sin(p2 * 0.5));
    const airPuff = puffLp * (electricSpin ? 0.06 : 0.42) * (0.18 + 0.82 * expRelease);
    const gearBrush = lpNoise * (electricSpin ? 0.08 : 0.34) * (0.45 + 0.55 * tdcPeak);

    const attackEnv = Math.min(1, t / 0.005);
    const releaseEnv = Math.min(1, (safeDuration - t) / 0.040);
    const body = (motorTone * 0.44 * ampMod + pistonThump + airPuff + gearBrush) * attackEnv;
    const raw = (engage + body) * releaseEnv;
    samples[i] = Math.max(-0.92, Math.min(0.92, raw));
  }
  return samples;
}

/**
 * Firing-pressure ignition catch texture:
 * smooth uneven first-fire exhaust "whoomph" + filtered cylinder pressure pulses
 * without sharp resetting sinusoid discontinuities.
 * Signature preserved for existing ADAS/loading preparation tests.
 */
export function synthesizeIgnitionCombustion(
  sampleRate: number,
  duration: number,
  startHz: number,
  peakHz: number,
  idleHz: number,
): Float32Array {
  const safeRate = Math.max(8_000, sampleRate);
  const safeDuration = Math.max(0.12, duration);
  const samples = new Float32Array(Math.ceil(safeRate * safeDuration));
  let seed = 0x51a7;
  let pulsePhase = 0.45;
  let thumpLp = 0;
  let gasLp = 0;
  const alphaThump = Math.min(0.65, (2 * Math.PI * 155) / (safeRate + 2 * Math.PI * 155));
  const alphaGas = Math.min(0.65, (2 * Math.PI * 360) / (safeRate + 2 * Math.PI * 360));

  for (let i = 0; i < samples.length; i += 1) {
    const t = i / safeRate;
    const u = t / safeDuration;
    const frequency = u < 0.28
      ? startHz + (peakHz - startHz) * (u / 0.28)
      : idleHz + (peakHz - idleHz) * Math.exp(-(u - 0.28) * 5.8);

    pulsePhase = (pulsePhase + Math.max(12, frequency) / safeRate) % 1;

    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const white = (seed >>> 0) / 2147483648 - 1;
    thumpLp += alphaThump * (white - thumpLp);
    gasLp += alphaGas * (white - gasLp);

    // Smooth continuous periodic pressure wave (never resets abruptly!)
    const dPulse = pulsePhase - 0.5;
    const combPulse = Math.exp(-(dPulse * dPulse) / 0.045);
    const lowBoom = Math.sin(pulsePhase * Math.PI * 2) * 0.44 + Math.sin(pulsePhase * Math.PI * 4) * 0.16;

    // Warm flare swell peaking smoothly early in catch then tapering cleanly into idle
    const flare = Math.exp(-Math.pow((u - 0.22) / 0.26, 2));
    const attack = Math.min(1, t / 0.014);
    const fadeOut = Math.min(1, (safeDuration - t) / 0.055);
    const val = (lowBoom * 0.48 + thumpLp * 0.85 * (0.35 + 0.65 * combPulse) + gasLp * 0.45 * combPulse) *
      (0.35 + 0.75 * flare) * attack * fadeOut;
    samples[i] = Math.max(-0.95, Math.min(0.95, val));
  }
  return samples;
}
