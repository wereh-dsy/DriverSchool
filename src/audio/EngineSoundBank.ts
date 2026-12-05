import type { EngineAcousticSignature, VehicleAcousticProfile } from './VehicleAcousticProfile';

export const BANK_VERSION = 1;
export const BANK_REVISION = '1.1';
export const BANK_RATE = 32_000;
export const BANK_CYCLES = 12;
export const LOOP_GUARD_FRAMES = 64;
export const RPM_ANCHORS = [0, 0.16, 0.37, 0.65, 1] as const;
// An extra column is the overrun layer. Row zero has a separate idle clip.
export const LOAD_ANCHORS = [0.1, 0.5, 0.95] as const;
export const OVERRUN_COLUMN = LOAD_ANCHORS.length;
export const IDLE_COLUMN = OVERRUN_COLUMN + 1;

export type EngineFamily = 'na-i4' | 'turbo-i4' | 'i6' | 'v6' | 'cross-v8' | 'flat-v8' | 'v10' | 'v12';
export interface BankAsset { file: string; bytes: number; checksum: string }
export interface BankRow extends BankAsset { frames: number; columns: number; guardFrames?: number }
export interface FamilyBank {
  sourceSignature: string;
  rows: BankRow[];
  events: { catch: BankAsset; shutdown: BankAsset };
  referenceLitres: number;
  referenceRpm: number[];
  firingOrder: number[];
  firingAngles: number[];
  cylinderBanks: number[];
  assumptions: string[];
}
export interface EngineSoundBank {
  version: number;
  revision: string;
  sampleRate: number;
  cycles: number;
  families: Partial<Record<EngineFamily, FamilyBank>>;
  vehicles: Record<string, { family: EngineFamily; signature: string }>;
}

export function identifyFamily(engine: EngineAcousticSignature): EngineFamily | undefined {
  const { cylinderCount, layout } = engine;
  if (cylinderCount === 4 && layout === 'INLINE') return engine.turbo ? 'turbo-i4' : 'na-i4';
  if (cylinderCount === 6) return layout === 'INLINE' ? 'i6' : layout === 'V' ? 'v6' : undefined;
  if (cylinderCount === 8) return layout === 'FLAT_PLANE_V' ? 'flat-v8' : layout === 'V' ? 'cross-v8' : undefined;
  if (cylinderCount === 10 && layout === 'V') return 'v10';
  if (cylinderCount === 12 && layout === 'V') return 'v12';
  return undefined;
}

// Compatibility fingerprint. The generator separately uses SHA-256 for content names.
function hashStep(hash: number, value: number): number { return Math.imul(hash ^ value, 16777619); }
const hex = (hash: number): string => (hash >>> 0).toString(16).padStart(8, '0');
export function bankChecksum(bytes: Uint8Array): string {
  let hash = 2166136261;
  for (const byte of bytes) hash = hashStep(hash, byte);
  return hex(hash);
}
export function acousticSignature(profile: VehicleAcousticProfile): string {
  const engine = profile.engine;
  if (!engine) return '';
  const input = JSON.stringify([engine, profile.events.starterType]);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = hashStep(hash, input.charCodeAt(i));
  return hex(hash);
}

export function rpmAnchor(engine: EngineAcousticSignature, index: number): number {
  return engine.idleRPM + (engine.redlineRPM - engine.idleRPM) * RPM_ANCHORS[index]!;
}

/** Wrapped PCM guards keep native decode resampling inside the same clip at the loop edges. */
export function clipOffset(row: BankRow, column: number, stem: number): number {
  const guard = row.guardFrames ?? 0;
  return ((column * 2 + stem) * (row.frames + 2 * guard) + guard) / BANK_RATE;
}

export function bankRowDuration(row: BankRow): number {
  return (row.frames + 2 * (row.guardFrames ?? 0)) * row.columns * 2 / BANK_RATE;
}
