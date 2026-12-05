import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { VEHICLE_CATALOG } from '../../src/vehicle/VehicleCatalog';
import { isElectricConfig } from '../../src/vehicle/config/ElectricVehiclePhysicsConfig';
import { GENERATOR_VERSION, SAMPLE_RATE, GUARD_FRAMES, RPM_ANCHORS, TORQUE_ANCHORS, operatingMode, torqueCapacity,
  type Clip, type Confidence, type ElectricDriveSoundBank, type FamilyId, type OperatingMode, type SoundLayer, type UnitParameters } from './bank';
import { BAND_LIMIT_HZ, renderLoop, wave } from './render';
import { analyze, analyzePreview, measurePcm } from './analyze';
import { renderFixture } from './fixtures';
import { ACOUSTIC_MODEL } from './acoustics';

const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const output = resolve('assets/audio/electric-drive/v1.1');
interface Preview extends ReturnType<typeof analyzePreview> {
  vehicle: string; bytes: number; sha256: string;
  files: Array<{ file: string; sha256: string; bytes: number }>;
}
const confidence: Record<string, Confidence> = {
  motorType: 'Actual', effectiveOrder: 'Actual', effectiveOrderPhysicalInterpretation: 'Estimated',
  maxRPM: 'Actual', maxDriveTorque: 'Actual', maxDrivePower: 'Actual', maxRegenTorque: 'Actual', maxRegenPower: 'Actual',
  gearRatio: 'Actual', referenceRPM: 'Derived', referenceTorqueNm: 'Derived',
  acousticOrders: 'Estimated', radiationEnvelope: 'Estimated', modulationSidebands: 'Estimated',
  ratioOrderQuantization: 'Estimated', realPolePairs: 'Unknown', pwmCarrierFrequency: 'Unknown',
  mechanicalMicrotexture: 'Estimated', dynamicResonance: 'Estimated', axleContribution: 'Estimated',
  inductionSlip: 'Unknown', statorSlots: 'Unknown', rotorSlots: 'Unknown', gearTeeth: 'Unknown', housingModes: 'Unknown',
};

function readUnits(): UnitParameters[] {
  return VEHICLE_CATALOG.filter(car => isElectricConfig(car.physicsConfig)).flatMap(car => {
    const config = car.physicsConfig;
    if (!isElectricConfig(config) || car.acousticProfile.powertrainKind !== 'EV' || !config.driveUnits?.length) {
      throw new Error(`EV topology unavailable: ${car.id}`);
    }
    return config.driveUnits.map(unit => {
      const role = unit.axle === 'front' ? 'TRACTION_FRONT' : 'TRACTION_REAR';
      const sig = [car.acousticProfile.motor?.primary, car.acousticProfile.motor?.secondary].find(value => value?.role === role);
      if (!sig) throw new Error(`Motor acoustic signature unavailable: ${car.id}/${unit.axle}`);
      const family = `${sig.motorType}_EFFECTIVE_ORDER_${sig.polePairs}`;
      if (!['PMSM_EFFECTIVE_ORDER_3', 'PMSM_EFFECTIVE_ORDER_4', 'INDUCTION_EFFECTIVE_ORDER_2'].includes(family)) {
        throw new Error(`Unsupported declared acoustic family ${family}`);
      }
      if (sig.maxRPM !== unit.motor.maxRPM || sig.maxTorque !== unit.motor.maxDriveTorque) {
        throw new Error(`Physics/acoustic configuration mismatch: ${car.id}/${unit.axle}`);
      }
      const tx = unit.transmission;
      return { id: `${car.id}/${unit.axle}`, vehicleId: car.id, axle: unit.axle,
        familyId: family as FamilyId, motorType: sig.motorType as UnitParameters['motorType'], effectiveOrder: sig.polePairs,
        maxRPM: unit.motor.maxRPM, maxDriveTorque: unit.motor.maxDriveTorque, maxDrivePower: unit.motor.maxDrivePower,
        maxRegenTorque: unit.motor.maxRegenTorque, maxRegenPower: unit.motor.maxRegenPower,
        nominalVoltage: unit.motor.nominalVoltage, continuousPower: unit.motor.continuousPower,
        baseSpeedRPM: unit.motor.baseSpeedRPM, highSpeedRollOffRPM: unit.motor.highSpeedRollOffRPM,
        rotationalInertia: unit.motor.rotationalInertia, driveResponseRate: unit.motor.driveResponseRate,
        motoringEfficiency: unit.motor.motoringEfficiency, regenEfficiency: unit.motor.regenEfficiency,
        inverterMaxPower: unit.inverter.maxPower, transmissionEfficiency: tx.efficiency,
        ratios: 'secondRatio' in tx ? [tx.ratio, tx.secondRatio] : [tx.ratio],
        source: `VehicleCatalog[${car.id}].physicsConfig.driveUnits[${unit.axle}] + acousticProfile.motor[${role}]` };
    });
  });
}

export async function generate(args: string[]): Promise<void> {
  if (args.some(arg => arg !== '--check')) throw new Error('Usage: node scripts/electric-drive/generate.mjs [--check]');
  const check = args.includes('--check'), started = performance.now();
  const units = readUnits();
  const baselineFolder = resolve('assets/audio/electric-drive');
  const baselineManifest = await readFile(join(baselineFolder, 'manifest.json'));
  const baseline: ElectricDriveSoundBank = JSON.parse(baselineManifest.toString('utf8'));
  if (JSON.stringify(baseline.units) !== JSON.stringify(units)) throw new Error('V1 baseline unit inputs differ');
  const sources = ['bank.ts', 'generator.ts', 'render.ts', 'analyze.ts', 'fixtures.ts', 'generate.mjs', 'acoustics.ts'];
  const sourceTexts = await Promise.all(sources.map(file => readFile(resolve('scripts/electric-drive', file))));
  const sourceFingerprint = sha(Buffer.concat([...sourceTexts, baselineManifest, Buffer.from(JSON.stringify(units))]));
  const manifestPath = join(output, 'manifest.json');
  const previous: ElectricDriveSoundBank | undefined = await readFile(manifestPath, 'utf8').then(text => JSON.parse(text)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!check) await mkdir(output, { recursive: true });
  let written = 0;
  async function ensure(file: string, data: Buffer): Promise<void> {
    const path = join(output, file);
    const old = await readFile(path).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
    if (old?.equals(data)) return;
    if (check) throw new Error(`Generated file differs: ${file}`);
    await mkdir(resolve(path, '..'), { recursive: true });
    await writeFile(path + '.tmp', data); await rename(path + '.tmp', path); written++;
  }
  const bank: ElectricDriveSoundBank = { version: 1, generatorVersion: GENERATOR_VERSION, sourceFingerprint,
    sampleRate: SAMPLE_RATE, rpmAnchors: RPM_ANCHORS, torqueAnchors: TORQUE_ANCHORS, units, clips: [],
    parameterConfidence: confidence, assumptions: [
      'motorType and effectiveOrder are declared acoustic classifications, not measured electromagnetic geometry',
      'Analytic band-limited shaft-order synthesis and radiation envelopes are engineering estimates',
      'Closed deterministic random-phase mechanical texture and broad resonances are estimated acoustic detail',
      'Electrical texture sidebands are not physical PWM carrier or measured induction slip',
      'Gear output-shaft acoustic order 12/ratio is quantized to 1/8 order; 12 is not a tooth count',
      'Coast has zero torque and is shared across all torque anchors',
      'Representative units are selected by sorted maxRPM and stable ID within each acoustic family',
      'Per-unit torque references respect that unit mechanical torque/power envelope; shared pack concurrency is not assumed',
    ] };
  const pcm = new Map<string, Int16Array>();
  let rendered = 0, reused = 0;
  for (const family of [...new Set(units.map(unit => unit.familyId))].sort()) {
    const members = units.filter(unit => unit.familyId === family).sort((a, b) => a.maxRPM - b.maxRPM || a.id.localeCompare(b.id, 'en'));
    const reference = members[Math.floor((members.length - 1) / 2)]!;
    const ratios = [...new Set(members.flatMap(unit => unit.ratios))].sort((a, b) => a - b);
    for (const rpmAnchor of RPM_ANCHORS) for (const mode of ['Drive', 'Coast', 'Regen'] as OperatingMode[]) {
      for (const torqueAnchor of mode === 'Coast' ? [0] : TORQUE_ANCHORS) {
        for (const layer of ['motor-body', 'electrical-texture', 'reduction-gear'] as SoundLayer[]) {
          for (const ratio of layer === 'reduction-gear' ? ratios : [reference.ratios[0]!]) {
            const cached = previous?.sourceFingerprint === sourceFingerprint && previous.clips.find(clip =>
              clip.familyId === family && clip.rpmAnchor === rpmAnchor && clip.operatingMode === mode &&
              clip.torqueAnchor === torqueAnchor && clip.soundLayer === layer &&
              (layer !== 'reduction-gear' || clip.gearRatio === ratio));
            if (!check && cached) {
              const data = await readFile(join(output, cached.file)).catch(() => undefined);
              if (data && data.length === cached.bytes && sha(data) === cached.sha256) {
                const samples = new Int16Array(cached.frames);
                for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(44 + 2 * (GUARD_FRAMES + i));
                analyze(samples); bank.clips.push(cached); pcm.set(cached.file, samples); reused++; continue;
              }
            }
            const rpm = reference.maxRPM * rpmAnchor;
            const result = renderLoop(reference, rpm, torqueAnchor, mode, layer, ratio);
            const metrics = analyze(result.samples), data = wave(result.samples), digest = sha(data);
            const file = `loops/${family}/${layer}-${digest.slice(0, 20)}.wav`;
            await ensure(file, data);
            const clip: Clip = { file, sha256: digest, bytes: data.length, familyId: family, motorType: reference.motorType,
              effectiveOrder: reference.effectiveOrder, rpmAnchor, torqueAnchor, operatingMode: mode, soundLayer: layer,
              gearRatio: layer === 'reduction-gear' ? ratio : undefined, sampleRate: SAMPLE_RATE, channelCount: 1,
              loopStart: GUARD_FRAMES / SAMPLE_RATE, loopEnd: (GUARD_FRAMES + result.frames) / SAMPLE_RATE,
              referenceRPM: result.referenceRPM, referenceTorqueNm: torqueCapacity(reference, result.referenceRPM, mode) * torqueAnchor,
              phaseReference: 'rotor revolution zero, shared across RPM/load/mode; principal electromagnetic partial sine phase zero',
              cycleCount: result.cycles, frames: result.frames, ...metrics, maxPartialHz: result.maxPartialHz,
              sourceParameters: { referenceUnitId: reference.id, referenceUnit: reference,
                acousticModel: ACOUSTIC_MODEL,
                gearRatioSourceUnits: layer === 'reduction-gear' ? members.filter(unit => unit.ratios.includes(ratio)).map(unit => unit.id) : undefined,
                estimatedAcoustics: { bandLimitHz: BAND_LIMIT_HZ, fractionalOrderDenominator: 8,
                  electricalTexture: 'shaft-order sidebands', gearAcousticOrder: layer === 'reduction-gear' ? 12 / ratio : undefined } },
              parameterConfidence: confidence, generatorVersion: GENERATOR_VERSION };
            bank.clips.push(clip); pcm.set(file, result.samples); rendered++;
          }
        }
      }
    }
  }
  // Verify energy-flow conventions, including reverse travel and counter-motion braking.
  for (const [omega, torque, recovering, expected] of [
    [100, 20, undefined, 'Drive'], [-100, -20, undefined, 'Drive'], [100, -20, true, 'Regen'],
    [-100, 20, true, 'Regen'], [100, 0, false, 'Coast'], [0, 20, false, 'Coast'],
  ] as const) if (operatingMode(omega, torque, recovering) !== expected) throw new Error('Energy-flow convention failed');
  let counterMotionRejected = false;
  try { operatingMode(100, -20, false); } catch { counterMotionRejected = true; }
  if (!counterMotionRejected) throw new Error('Counter-motion was mislabeled as coast or regeneration');
  const previousQuality: { sourceFingerprint?: string; previews?: Preview[] } = await readFile(join(output, 'quality.json'), 'utf8')
    .then(text => JSON.parse(text)).catch(() => ({}));
  const previews: Preview[] = [];
  const baselinePCM = new Map<string, Int16Array>();
  async function loadBaselinePCM() {
    if (baselinePCM.size) return;
    for (const clip of baseline.clips) {
      if (baselinePCM.has(clip.file)) continue;
      const data = await readFile(join(baselineFolder, clip.file));
      if (sha(data) !== clip.sha256) throw new Error(`V1 baseline asset corrupt: ${clip.file}`);
      const samples = new Int16Array(clip.frames);
      for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(44 + 2 * (GUARD_FRAMES + i));
      baselinePCM.set(clip.file, samples);
    }
  }
  let reusedPreviews = 0;
  for (const vehicle of ['tesla-model-3-rwd', 'xiaomi-su7-max-2026', 'porsche-taycan-4s']) {
    const selected = units.filter(unit => unit.vehicleId === vehicle);
    if (!selected.length) throw new Error(`Audition vehicle not registered: ${vehicle}`);
    const cached = previousQuality.sourceFingerprint === sourceFingerprint && previousQuality.previews?.find(preview => preview.vehicle === vehicle);
    if (!check && cached && cached.files?.length) {
      const matches = await Promise.all(cached.files.map(async file => {
        const data = await readFile(join(output, file.file)).catch(() => undefined);
        return data !== undefined && data.length === file.bytes && sha(data) === file.sha256;
      }));
      if (matches.every(Boolean)) { previews.push(cached); reusedPreviews++; continue; }
    }
    const fixture = renderFixture(selected, bank.clips, pcm), data = wave(fixture.samples, 0);
    const files: Preview['files'] = [];
    async function audition(file: string, bytes: Buffer) {
      await ensure(file, bytes); files.push({ file, sha256: sha(bytes), bytes: bytes.length });
    }
    await audition(`auditions/${vehicle}.wav`, data);
    await audition(`auditions/${vehicle}.json`, Buffer.from(JSON.stringify(fixture.trajectory, null, 2) + '\n'));
    for (const [layer, samples] of Object.entries(fixture.stems)) await audition(`auditions/${vehicle}-${layer}.wav`, wave(samples, 0));
    const fixedReport: Array<Record<string, unknown>> = [];
    const cases = [
      { name: 'fixed-light', options: { fixed: { rpm: 0.35, torque: 0.1 }, seconds: 4 } },
      { name: 'fixed-heavy', options: { fixed: { rpm: 0.35, torque: 0.85 }, seconds: 4 } },
      ...(selected.length > 1 ? [
        { name: 'front-light', options: { fixed: { rpm: 0.35, torque: 0.8 }, seconds: 4, axisLoadScale: { front: 0.1, rear: 1 } } },
        { name: 'rear-light', options: { fixed: { rpm: 0.35, torque: 0.8 }, seconds: 4, axisLoadScale: { front: 1, rear: 0.1 } } },
      ] : []),
    ];
    for (const test of cases) {
      const rendered = renderFixture(selected, bank.clips, pcm, test.options);
      await loadBaselinePCM();
      // Hold the V1.1 mixer and controls fixed to isolate the acoustic-model
      // difference. Original V1 full auditions remain untouched in the parent.
      const baselineRendered = renderFixture(selected, baseline.clips, baselinePCM, test.options);
      await audition(`comparisons/${vehicle}-${test.name}.wav`, wave(rendered.samples, 0));
      await audition(`comparisons/${vehicle}-${test.name}-v1-same-mix.wav`, wave(baselineRendered.samples, 0));
      fixedReport.push({ name: test.name, options: test.options, mixed: measurePcm(rendered.samples, SAMPLE_RATE),
        baselineV1SameMix: measurePcm(baselineRendered.samples, SAMPLE_RATE),
        axes: Object.fromEntries(Object.entries(rendered.axes).map(([axis, samples]) => [axis, measurePcm(samples, SAMPLE_RATE)])) });
    }
    await audition(`comparisons/${vehicle}-fixed.json`, Buffer.from(JSON.stringify(fixedReport, null, 2) + '\n'));
    previews.push({ vehicle, bytes: data.length, sha256: sha(data), files, ...analyzePreview(fixture.samples, SAMPLE_RATE) });
  }
  await ensure('manifest.json', Buffer.from(JSON.stringify(bank, null, 2) + '\n'));
  const unique = new Map(bank.clips.map(clip => [clip.file, clip]));
  const report = { generatorVersion: GENERATOR_VERSION, sourceFingerprint, registeredVehicles: VEHICLE_CATALOG.length,
    electricVehicles: new Set(units.map(unit => unit.vehicleId)).size, driveUnits: units.length,
    uniqueLoopFiles: unique.size, logicalClips: bank.clips.length, loopBytes: [...unique.values()].reduce((n, clip) => n + clip.bytes, 0),
    families: [...new Set(units.map(unit => unit.familyId))].map(familyId => ({ familyId,
      units: units.filter(unit => unit.familyId === familyId).length,
      bytes: [...unique.values()].filter(clip => clip.familyId === familyId).reduce((n, clip) => n + clip.bytes, 0) })),
    maxPeak: Math.max(...bank.clips.map(clip => clip.peak)), maxAbsDC: Math.max(...bank.clips.map(clip => Math.abs(clip.dc))),
    maxSeamStepRatio: Math.max(...bank.clips.map(clip => clip.seamStepRatio)),
    maxPartialHz: Math.max(...bank.clips.map(clip => clip.maxPartialHz)), previews };
  await ensure('quality.json', Buffer.from(JSON.stringify(report, null, 2) + '\n'));
  const { previews: auditionMetrics, ...loopMetrics } = report;
  await ensure('loop-quality.json', Buffer.from(JSON.stringify(loopMetrics, null, 2) + '\n'));
  await ensure('audition-quality.json', Buffer.from(JSON.stringify({ generatorVersion: GENERATOR_VERSION, sourceFingerprint,
    previews: auditionMetrics }, null, 2) + '\n'));
  if (!check && previous) {
    const live = new Set(bank.clips.map(clip => clip.file));
    for (const file of new Set(previous.clips.map(clip => clip.file))) {
      if (!live.has(file) && /^loops\/(?:PMSM_EFFECTIVE_ORDER_[34]|INDUCTION_EFFECTIVE_ORDER_2)\/(?:motor-body|electrical-texture|reduction-gear)-[a-f0-9]{20}\.wav$/.test(file)) {
        await rm(join(output, file), { force: true });
      }
    }
  }
  console.log(JSON.stringify({ ...report, check, rendered, reused, reusedPreviews, written, elapsedSeconds: (performance.now() - started) / 1000 }, null, 2));
}
