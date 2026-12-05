import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { VEHICLE_CATALOG } from '../../src/vehicle/VehicleCatalog';
import type { EngineAcousticSignature } from '../../src/audio/VehicleAcousticProfile';
import { acousticSignature, bankChecksum, BANK_CYCLES, BANK_RATE, BANK_REVISION, BANK_VERSION, LOOP_GUARD_FRAMES, identifyFamily, LOAD_ANCHORS,
  rpmAnchor, RPM_ANCHORS, type BankAsset, type EngineFamily, type EngineSoundBank } from '../../src/audio/EngineSoundBank';

import { COMBUSTION_RATE, decimatorGain, renderCombustion } from './combustion';

type Condition = 'power' | 'idle' | 'overrun';

function geometry(engine: EngineAcousticSignature, family: EngineFamily) {
  const count = engine.cylinderCount;
  let order = engine.firingOrder.split(/[-,\s]+/).map(Number);
  const assumptions = ['720° phase origin: first firing cylinder', 'Even firing angles assumed without crank-angle data',
    'Cylinder bank routes and acoustic runner geometry are estimated'];
  if (order.length !== count || new Set(order).size !== count || order.some(v => !Number.isInteger(v) || v < 1 || v > count)) {
    order = Array.from({ length: count }, (_, i) => i + 1);
    assumptions.push('Nominal firing order unavailable: cylinder-number order used');
  }
  const angles = order.map((_, i) => 720 * i / count);
  const banks = order.map((cylinder, i) => {
    if (engine.layout === 'INLINE') return 0;
    if (family === 'flat-v8') return i % 2;
    if (family === 'cross-v8') return [0, 1, 1, 0, 1, 0, 0, 1][i]!;
    return cylinder <= count / 2 ? 0 : 1;
  });
  if (family === 'cross-v8') assumptions.push('V8 without flat-plane designation: generic cross-plane bank grouping');
  return { order, angles, banks, assumptions };
}

function wave(clips: readonly Int16Array[], guard = 0): Buffer {
  const size = clips.reduce((sum, c) => sum + (c.length + 2 * guard) * 2, 0);
  const out = Buffer.alloc(44 + size);
  out.write('RIFF', 0); out.writeUInt32LE(36 + size, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(BANK_RATE, 24); out.writeUInt32LE(BANK_RATE * 2, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(size, 40);
  let offset = 44;
  for (const clip of clips) {
    for (let i = -guard; i < clip.length + guard; i++) {
      out.writeInt16LE(clip[(i + clip.length) % clip.length]!, offset);
      offset += 2;
    }
  }
  return out;
}

function validateLoop(samples: Int16Array, label: string): number {
  let sum = 0, energy = 0, peakStep = 0, peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!;
    sum += sample;
    energy += sample ** 2;
    peak = Math.max(peak, Math.abs(sample));
    if (i > 0) peakStep = Math.max(peakStep, Math.abs(sample - samples[i - 1]!));
  }
  const seam = Math.abs(samples[0]! - samples[samples.length - 1]!);
  if (Math.abs(sum / samples.length) > 0.6 || peak > 0.87 * 32767 ||
    energy / samples.length < (0.035 * 32767) ** 2 || seam > peakStep * 1.1 + 2) {
    throw new Error(`Invalid loop DC, headroom or seam: ${label}`);
  }
  return seam / Math.max(1, peakStep);
}

export async function generate(args: string[]): Promise<void> {
  if (args.some(arg => arg !== '--check')) throw new Error('Usage: node scripts/engine-sound/generate.mjs [--check]');
  const check = args.includes('--check'), folder = resolve('public/engine-sound/v1');
  const manifestPath = resolve('src/audio/generatedEngineSoundBank.json');
  const previous = await readFile(manifestPath, 'utf8')
    .then((value): EngineSoundBank | undefined => JSON.parse(value))
    .catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
  const generator = createHash('sha256').update(await readFile(resolve('scripts/engine-sound/generator.ts')))
    .update(await readFile(resolve('scripts/engine-sound/combustion.ts')))
    .update(await readFile(resolve('src/audio/EngineSoundBank.ts'))).digest('hex');
  const families = new Map<EngineFamily, typeof VEHICLE_CATALOG[number][]>();
  const bank: EngineSoundBank = { version: BANK_VERSION, revision: BANK_REVISION, sampleRate: BANK_RATE, cycles: BANK_CYCLES, families: {}, vehicles: {} };
  const aliasStopDb = 20 * Math.log10(Math.max(...Array.from({ length: 97 }, (_, i) => decimatorGain(16_000 + i * 500))));
  if (aliasStopDb > -65 || decimatorGain(10_000) < 0.995) throw new Error('Invalid offline antialias filter');
  for (const car of VEHICLE_CATALOG) {
    const engine = car.acousticProfile.engine;
    if (!engine || car.acousticProfile.powertrainKind === 'EV') continue;
    const family = identifyFamily(engine);
    if (!family) throw new Error(`Unknown engine family: ${car.id}`);
    if (!families.has(family)) families.set(family, []);
    families.get(family)!.push(car);
    bank.vehicles[car.id] = { family, signature: acousticSignature(car.acousticProfile) };
  }
  let files = 0, bytes = 0, rewritten = 0, reusedFamilies = 0, clipsChecked = 0, maxSeamRelativeToPeakStep = 0;
  const assetName = /^(?:na-i4|turbo-i4|i6|v6|cross-v8|flat-v8|v10|v12)-(?:r[0-4]|catch|shutdown)-[a-f0-9]{16}\.wav$/;
  const tracked = new Set<string>();
  async function ensure(path: string, data: Buffer): Promise<void> {
    const old = await readFile(path).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
    if (old?.equals(data)) return;
    if (check) throw new Error(`Stale or missing generated asset: ${path}`);
    const staged = path + '.tmp';
    await writeFile(staged, data);
    await rename(staged, path);
    rewritten++;
  }
  if (!check) await mkdir(folder, { recursive: true });
  async function asset(prefix: string, data: Buffer): Promise<BankAsset> {
    const digest = createHash('sha256').update(data).digest('hex').slice(0, 16);
    const file = `${prefix}-${digest}.wav`;
    await ensure(join(folder, file), data);
    tracked.add(file);
    files++; bytes += data.byteLength;
    return { file, bytes: data.byteLength, checksum: bankChecksum(data) };
  }
  for (const [family, cars] of families) {
    cars.sort((a, b) => a.acousticProfile.engine!.displacementL - b.acousticProfile.engine!.displacementL || a.id.localeCompare(b.id, 'en'));
    const reference = cars[Math.floor((cars.length - 1) / 2)]!;
    const e = reference.acousticProfile.engine!, g = geometry(e, family);
    const sourceSignature = createHash('sha256').update(JSON.stringify([generator, reference.id, e])).digest('hex');
    const cached = previous?.version === BANK_VERSION ? previous.families[family] : undefined;
    if (!check && cached?.sourceSignature === sourceSignature) {
      const assets = [...cached.rows, cached.events.catch, cached.events.shutdown];
      const matches = await Promise.all(assets.map(async item => {
        if (!assetName.test(item.file)) return false;
        const data = await readFile(join(folder, item.file)).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return undefined;
        });
        return data?.length === item.bytes && bankChecksum(data) === item.checksum;
      }));
      if (matches.every(Boolean)) {
        for (const item of assets) { files++; bytes += item.bytes; tracked.add(item.file); }
        bank.families[family] = cached;
        reusedFamilies++;
        continue;
      }
    }
    const rows = [], referenceRpm = [];
    for (let i = 0; i < RPM_ANCHORS.length; i++) {
      const rpm = rpmAnchor(e, i), clips: Int16Array[] = [];
      referenceRpm.push(rpm);
      const conditions: Array<readonly [number, Condition]> = [...LOAD_ANCHORS.map(l => [l, 'power'] as const), [0.05, 'overrun']];
      if (i === 0) conditions.push([0.14, 'idle']);
      for (const [load, condition] of conditions) {
        clips.push(renderCombustion(e, g, rpm, load, condition, false), renderCombustion(e, g, rpm, load, condition, true));
      }
      for (const [index, clip] of clips.entries()) {
        maxSeamRelativeToPeakStep = Math.max(maxSeamRelativeToPeakStep, validateLoop(clip, `${family}/${i}/${index}`));
        clipsChecked++;
      }
      rows.push({ ...await asset(`${family}-r${i}`, wave(clips, LOOP_GUARD_FRAMES)),
        frames: clips[0]!.length, columns: clips.length / 2, guardFrames: LOOP_GUARD_FRAMES });
    }
    const catchAsset = await asset(`${family}-catch`, wave([renderCombustion(e, g, e.idleRPM, 0.55, 'power', false, 'catch')]));
    const shutdown = await asset(`${family}-shutdown`, wave([renderCombustion(e, g, e.idleRPM, 0.08, 'overrun', false, 'shutdown')]));
    bank.families[family] = { sourceSignature, rows, referenceRpm, referenceLitres: e.displacementL, firingOrder: g.order,
      firingAngles: g.angles, cylinderBanks: g.banks, assumptions: [`Shared reference: ${reference.id}`, ...g.assumptions,
        'Loop phase corrected at dominant firing order within one half firing interval',
        'Bank runner delays, collector reflection, damped resonances and frequency-dependent muffler transmission'],
      events: { catch: catchAsset, shutdown } };
  }
  await ensure(manifestPath, Buffer.from(JSON.stringify(bank, null, 2) + '\n'));
  if (!check && previous?.version === BANK_VERSION) {
    for (const family of Object.values(previous.families)) {
      for (const item of [...family.rows, family.events.catch, family.events.shutdown]) {
        if (assetName.test(item.file) && !tracked.has(item.file)) await rm(join(folder, item.file), { force: true });
      }
    }
  }
  console.log(JSON.stringify({ revision: BANK_REVISION, renderHz: COMBUSTION_RATE, assetHz: BANK_RATE, aliasStopDb,
    vehicles: VEHICLE_CATALOG.length, combustion: Object.keys(bank.vehicles).length,
    families: [...families.keys()], files, bytes, rewritten, reusedFamilies, clipsChecked, maxSeamRelativeToPeakStep }, null, 2));
}
