export const GENERATOR_VERSION = 'electric-drive-1.1.0';
export const SAMPLE_RATE = 32000;
export const RPM_ANCHORS = [0.04, 0.15, 0.35, 0.65, 1] as const;
export const TORQUE_ANCHORS = [0.1, 0.5, 0.95] as const;
export const GUARD_FRAMES = 64;
export type FamilyId = 'PMSM_EFFECTIVE_ORDER_3' | 'PMSM_EFFECTIVE_ORDER_4' | 'INDUCTION_EFFECTIVE_ORDER_2';
export type OperatingMode = 'Drive' | 'Coast' | 'Regen';
export type SoundLayer = 'motor-body' | 'electrical-texture' | 'reduction-gear';
export type Confidence = 'Actual' | 'Derived' | 'Estimated' | 'Unknown';
export interface UnitParameters {
  id: string; vehicleId: string; axle: 'front' | 'rear'; familyId: FamilyId;
  motorType: 'PMSM' | 'INDUCTION'; effectiveOrder: number;
  maxRPM: number; maxDriveTorque: number; maxDrivePower: number;
  maxRegenTorque: number; maxRegenPower: number; ratios: number[];
  nominalVoltage?: number; continuousPower?: number; baseSpeedRPM?: number;
  highSpeedRollOffRPM?: number; rotationalInertia: number; driveResponseRate: number;
  motoringEfficiency: number; regenEfficiency: number; inverterMaxPower: number;
  transmissionEfficiency: number; source: string;
}
export interface Clip {
  file: string; sha256: string; bytes: number;
  familyId: FamilyId; motorType: UnitParameters['motorType']; effectiveOrder: number;
  rpmAnchor: number; torqueAnchor: number; operatingMode: OperatingMode; soundLayer: SoundLayer;
  gearRatio?: number; sampleRate: number; channelCount: 1; loopStart: number; loopEnd: number;
  referenceRPM: number; referenceTorqueNm: number; phaseReference: string; cycleCount: number; frames: number;
  peak: number; RMS: number; dc: number; seamStepRatio: number; maxPartialHz: number;
  sourceParameters: Record<string, unknown>; parameterConfidence: Record<string, Confidence>; generatorVersion: string;
}
export interface ElectricDriveSoundBank {
  version: 1; generatorVersion: string; sourceFingerprint: string; sampleRate: number;
  rpmAnchors: readonly number[]; torqueAnchors: readonly number[]; units: UnitParameters[]; clips: Clip[];
  parameterConfidence: Record<string, Confidence>; assumptions: string[];
}
/** Direction-independent energy flow. An explicit physical recovering state wins. */
export function operatingMode(omega: number, torque: number, recovering?: boolean): OperatingMode {
  if (Math.abs(omega) < 0.01 || Math.abs(torque) < 0.01) return 'Coast';
  if (recovering === true) return 'Regen';
  if (recovering === false && omega * torque < 0) {
    throw new Error('Counter-motion absorption is outside the Drive/Coast/Regen bank; retain the existing voice');
  }
  return omega * torque < 0 ? 'Regen' : 'Drive';
}
export function torqueCapacity(unit: UnitParameters, rpm: number, mode: OperatingMode): number {
  if (mode === 'Coast') return 0;
  const torque = mode === 'Drive' ? unit.maxDriveTorque : unit.maxRegenTorque;
  const power = mode === 'Drive' ? unit.maxDrivePower : unit.maxRegenPower;
  return Math.min(torque, power / Math.max(1, rpm * Math.PI / 30));
}
