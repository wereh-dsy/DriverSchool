import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import engineBank from '../../src/audio/generatedEngineSoundBank.json';
import electricBank from '../../assets/audio/electric-drive/v1.1/manifest.json';
import { bankChecksum } from '../../src/audio/EngineSoundBank';
import { vehicleAudioReport } from '../../src/audio/VehicleSoundMapping';

export interface AudioReleaseAsset { source: Buffer; sha256: string; sourceFile: string | null }
/** Build/development only. Source bank assets are verified, never rewritten. */
export function vehicleAudioAssets(root: string): Map<string, AudioReleaseAsset> {
  const assets = new Map<string, AudioReleaseAsset>();
  function add(file: string, source: Buffer, sourceFile: string | null) {
    if (assets.has(file)) throw new Error(`Duplicate audio release path: ${file}`);
    assets.set(file, { source, sourceFile, sha256: createHash('sha256').update(source).digest('hex') });
  }
  for (const family of Object.values(engineBank.families)) for (const clip of [...family.rows, ...Object.values(family.events)]) {
    const file = `engine-sound/v${engineBank.version}/${clip.file}`, sourceFile = `public/${file}`;
    const source = readFileSync(resolve(root, sourceFile));
    if (source.length !== clip.bytes || bankChecksum(source) !== clip.checksum) throw new Error(`Corrupt ICE asset: ${file}`);
    add(file, source, sourceFile);
  }
  for (const clip of electricBank.clips) {
    const file = `electric-drive/v1.1/${clip.file}`, sourceFile = `assets/audio/${file}`;
    const source = readFileSync(resolve(root, sourceFile));
    if (source.length !== clip.bytes || createHash('sha256').update(source).digest('hex') !== clip.sha256) throw new Error(`Corrupt EV asset: ${file}`);
    add(file, source, sourceFile);
  }
  for (const [file, sourceFile] of [
    ['engine-sound/v1/manifest.json', 'src/audio/generatedEngineSoundBank.json'],
    ['electric-drive/v1.1/manifest.json', 'assets/audio/electric-drive/v1.1/manifest.json'],
  ]) add(file!, readFileSync(resolve(root, sourceFile!)), sourceFile!);
  add('audio/vehicle-audio-mapping.json', Buffer.from(JSON.stringify(vehicleAudioReport(), null, 2) + '\n'), null);
  const index = [...assets].map(([file, value]) => ({ file, sourceFile: value.sourceFile, bytes: value.source.length, sha256: value.sha256 }));
  add('audio/sound-bank-index.json', Buffer.from(JSON.stringify({ version: 1, assets: index }, null, 2) + '\n'), null);
  return assets;
}
