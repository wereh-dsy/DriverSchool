import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const root = process.cwd(), out = resolve(root, 'artifacts/vehicle-audio-integration');
await mkdir(out, { recursive: true });
const bundle = await build({ stdin: { contents: `export { vehicleAudioReport } from './src/audio/VehicleSoundMapping'; export { vehicleAudioAssets } from './scripts/vehicle-audio/assets';`,
  loader: 'ts', resolveDir: root }, platform: 'node', bundle: true, write: false, format: 'esm', logLevel: 'silent' });
const { vehicleAudioReport, vehicleAudioAssets } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const mapping = vehicleAudioReport(), assets = vehicleAudioAssets(root);
if (mapping.total !== mapping.vehicles.length || new Set(mapping.vehicles.map(v => v.vehicleId)).size !== mapping.total || mapping.unmapped.length || mapping.unsupported.length) throw new Error('Vehicle mapping coverage failed');
await writeFile(resolve(out, 'vehicle-audio-mapping.json'), JSON.stringify(mapping, null, 2) + '\n');
await writeFile(resolve(out, 'vehicle-audio-mapping.md'), [
  '# Current vehicle audio mapping', '', `Registered: ${mapping.total}; ${JSON.stringify(mapping.counts)}.`, '',
  '| Vehicle | Type | ICE | Electric units | Status | Reason |', '|---|---|---|---|---|---|',
  ...mapping.vehicles.map(v => `| ${v.vehicleId} | ${v.powertrainType} | ${v.engineFamily ?? '—'} | ${v.motors.map(m => `${m.slot}: ${m.family ?? 'procedural fallback'}`).join('; ')} | ${v.audioStatus} | ${v.reasons.join('; ')} |`), '',
  'Actual means declared in source, not independently measured hardware. effectiveOrder is an acoustic order, not a verified pole-pair count.',
  'Family acoustics and gear-ratio interpolation are Estimated. Absent motor type/order is never invented.',
  'Player: full layers. Nearby AI: two actors, dominant rotating unit body stem plus simplified ICE. Far AI: one shared bed.', '',
].join('\n'));
const source = [...assets].map(([file, value]) => ({ file, sourceFile: value.sourceFile, bytes: value.source.length, sha256: value.sha256 }));
const manifest = { assets: source, wavCount: source.filter(a => a.file.endsWith('.wav')).length,
  wavBytes: source.filter(a => a.file.endsWith('.wav')).reduce((sum, a) => sum + a.bytes, 0) };
await writeFile(resolve(out, 'source-assets.json'), JSON.stringify(manifest, null, 2) + '\n');
if (process.argv.includes('--dist')) {
  const verified = [];
  for (const asset of source) {
    const data = await readFile(resolve(root, 'dist', asset.file));
    const sha256 = createHash('sha256').update(data).digest('hex');
    if (sha256 !== asset.sha256) throw new Error(`Release SHA-256 mismatch: ${asset.file}`);
    verified.push({ file: asset.file, bytes: data.length, sha256, matches: true });
  }
  await writeFile(resolve(out, 'dist-assets.json'), JSON.stringify({ status: 'PASS', wavCount: manifest.wavCount, assets: verified }, null, 2) + '\n');
}
console.log(JSON.stringify({ ...mapping.counts, total: mapping.total, wavCount: manifest.wavCount, wavBytes: manifest.wavBytes, distVerified: process.argv.includes('--dist') }));
export { assets, mapping };
