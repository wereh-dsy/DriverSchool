import type { VehicleId } from '../../vehicle/VehicleCatalog';

export interface Point3 { x: number; y: number; z: number }
export type SpecialScenarioId = 'S01' | 'S02' | 'S03' | 'S04' | 'S05' | 'S06' | 'S07' | 'S08' | 'S09' | 'S10' | 'S13';
export type Difficulty = 'Easy' | 'Normal' | 'Hard';
export type ParticipantType = 'vehicle' | 'pedestrian' | 'bicycle' | 'ebike';
export interface SpecialSolid extends Point3 {
  id: string; width: number; length: number; height: number; yaw?: number;
  appearance: 'stone' | 'building' | 'barrier' | 'cone' | 'gate';
}
export interface SpecialRoad {
  id: string; name: string; width: number; points: Point3[]; markings?: boolean;
}
export type BehaviorTrigger = { kind: 'immediate' } | { kind: 'time'; seconds: number }
  | { kind: 'ego-distance'; point: Point3; distance: number }
  | { kind: 'actor-distance'; actorId: string; point: Point3; distance: number };
export interface BehaviorPhase {
  route: Point3[]; speed: number; trigger?: BehaviorTrigger; waitSeconds?: number; reverse?: boolean;
  priority?: 'yield' | 'assertive';
}
export interface ParticipantConfig {
  id: string; type: ParticipantType; vehicleId?: VehicleId; truck?: boolean;
  position: Point3; yaw: number; phases: BehaviorPhase[];
  initialSpeed?: number;
  safetyGap: number; reactionSeconds: number; yieldOncoming?: boolean;
  passingBays?: Point3[]; lateralVariation?: number;
  /** Author-approved paved X corridor for local two-wheel bypasses on longitudinal streets. */
  bypassCorridor?: {minX:number;maxX:number};
}
export interface SpecialScenario {
  id: SpecialScenarioId; name: string; area: 'A' | 'B' | 'C' | 'D' | 'E';
  difficulty: Difficulty; description: string; seed: number;
  ego: { position: Point3; yaw: number; speed: number };
  roads: string[]; obstacles: SpecialSolid[]; actors: ParticipantConfig[];
  waves?: {id:string;trigger:BehaviorTrigger;actors:ParticipantConfig[]}[];
  completion: { position: Point3; radius: number; minimumSeconds: number };
  reset: { timeoutSeconds: number; outsideMap: boolean };
}
export interface ParticipantRenderState {
  id: string; type: ParticipantType; vehicleId?: VehicleId; truck?: boolean;
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  wheelAngle: number; steer: number; joints?: number[];
  /** Four physical wheel centers + steering + spin (five numbers per wheel). */
  wheels?: number[];
}
export interface SpecialRenderPacket {
  revision: number; obstacles: SpecialSolid[]; actors: ParticipantRenderState[];
}
export const DIFFICULTIES: readonly Difficulty[] = ['Easy', 'Normal', 'Hard'];
export function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
