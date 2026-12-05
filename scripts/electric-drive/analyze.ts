export function analyze(samples: Int16Array) {
  let peak = 0, sum = 0, square = 0, step = 0, clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i]! / 32768;
    peak = Math.max(peak, Math.abs(value)); sum += value; square += value * value;
    if (Math.abs(samples[i]!) >= 32767) clipped++;
    if (i) step = Math.max(step, Math.abs(samples[i]! - samples[i - 1]!) / 32768);
  }
  const dc = sum / samples.length, RMS = Math.sqrt(square / samples.length);
  const seam = Math.abs(samples[0]! - samples[samples.length - 1]!) / 32768;
  const seamStepRatio = seam / Math.max(1 / 32768, step);
  if (clipped || Math.abs(dc) > 2e-6 || peak >= 0.9 || RMS <= 1e-5 || seamStepRatio > 1.02) {
    throw new Error(`Invalid loop ${JSON.stringify({ peak, dc, RMS, clipped, seamStepRatio })}`);
  }
  return { peak, RMS, dc, seamStepRatio };
}
export function analyzePreview(samples: Int16Array, rate: number) {
  let zeroStart = -1, longestUnexpectedZero = 0, peak = 0;
  // READY is deliberately silent. Ignore its transition and the final fade.
  for (let i = rate * 5; i < samples.length - rate * 0.15; i++) {
    peak = Math.max(peak, Math.abs(samples[i]!) / 32768);
    if (samples[i] === 0) { if (zeroStart < 0) zeroStart = i; }
    else if (zeroStart >= 0) { longestUnexpectedZero = Math.max(longestUnexpectedZero, i - zeroStart); zeroStart = -1; }
  }
  if (peak >= 0.98 || longestUnexpectedZero >= 32) throw new Error('Preview clipped or interrupted');
  return { ...measurePcm(samples, rate), longestUnexpectedZero };
}

/** PCM metrics, kept separate from cyclic-asset seam validation. */
export function measurePcm(samples: Int16Array, rate: number) {
  let peak = 0, square = 0, sum = 0, maxAdjacentStep = 0, maxStepFrame = 0, clippedSamples = 0;
  const isolatedSteps: Array<{ frame: number; step: number }> = [];
  const shortTimeRMS: number[] = [];
  let windowSquare = 0;
  const window = Math.round(rate * 0.05);
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i]! / 32768;
    peak = Math.max(peak, Math.abs(value)); square += value * value; sum += value;
    windowSquare += value * value;
    if (Math.abs(samples[i]!) >= 32767) clippedSamples++;
    if ((i + 1) % window === 0) { shortTimeRMS.push(Math.sqrt(windowSquare / window)); windowSquare = 0; }
    if (!i) continue;
    const step = Math.abs(samples[i]! - samples[i - 1]!) / 32768;
    if (step > maxAdjacentStep) { maxAdjacentStep = step; maxStepFrame = i; }
    if (step < 0.012 || i <= 12 || i + 12 >= samples.length) continue;
    let neighbour = 0;
    for (let j = i - 12; j <= i + 12; j++) {
      if (j !== i) neighbour = Math.max(neighbour, Math.abs(samples[j]! - samples[j - 1]!) / 32768);
    }
    if (step > 3 * neighbour) isolatedSteps.push({ frame: i, step });
  }
  let maxShortTimeChangeDb = 0;
  for (let i = 1; i < shortTimeRMS.length; i++) {
    if (shortTimeRMS[i]! > 0.001 && shortTimeRMS[i - 1]! > 0.001) {
      maxShortTimeChangeDb = Math.max(maxShortTimeChangeDb, Math.abs(20 * Math.log10(shortTimeRMS[i]! / shortTimeRMS[i - 1]!)));
    }
  }
  const stageRMS = [];
  for (let start = 0; start < samples.length; start += 4 * rate) {
    const end = Math.min(samples.length, start + 4 * rate);
    let energy = 0;
    for (let i = start; i < end; i++) energy += (samples[i]! / 32768) ** 2;
    stageRMS.push(Math.sqrt(energy / (end - start)));
  }
  const RMS = Math.sqrt(square / samples.length);
  if (clippedSamples || peak >= 0.98) throw new Error('Mixed PCM exceeded headroom');
  return { peak, RMS, dc: sum / samples.length, crestDb: RMS ? 20 * Math.log10(peak / RMS) : 0,
    maxAdjacentStep, maxStepTime: maxStepFrame / rate, clippedSamples, isolatedSteps,
    maxShortTimeChangeDb, shortTimeRMS, shortTimeWindowSeconds: window / rate, stageRMS };
}
