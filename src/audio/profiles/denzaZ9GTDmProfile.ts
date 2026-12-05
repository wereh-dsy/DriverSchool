import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';
import { QIN_PLUS_DMI_ACOUSTIC_PROFILE, TANK500_HI4T_ACOUSTIC_PROFILE } from './hybridProfiles';

/**
 * 2026 Denza Z9GT DM 2.0T 401km 易三方闪充尊荣型 Acoustic Profile.
 * Flagship shooting brake NVH with laminated glass isolation, refined 2.0T turbo
 * Miller-cycle EHS engagement, and silky 800V tri-motor PMSM harmonic character.
 */
export const DENZA_Z9GT_DM_ACOUSTIC_PROFILE: VehicleAcousticProfile = Object.freeze({
  ...QIN_PLUS_DMI_ACOUSTIC_PROFILE,
  vehicleId: 'denza-z9gt-dm-2026',
  displayName: '腾势 Z9GT 2026款 DM 2.0T 易三方闪充尊荣型',
  calibrationNote:
    '2.0T BYD479ZQA (152 kW / 325 N·m, 1000-6200 rpm) + EHS P1/P3 (200 kW) + e³ dual rear P4 (440 kW); flagship GT laminated cabin NVH and harmonic balance are engineering estimates.',
  engine: Object.freeze({
    ...QIN_PLUS_DMI_ACOUSTIC_PROFILE.engine!,
    displacementL: 1.998,
    // Actual installed turbo topology; shared I4 acoustic calibration is Estimated.
    turbo: TANK500_HI4T_ACOUSTIC_PROFILE.engine!.turbo,
    maxRPM: 6_500,
    exhaustResonanceHz: 118,
    exhaustResonanceGainDb: 3.4,
    exhaustCharacterHz: 480,
    lowPresence: 0.90,
    midPresence: 0.94,
    highPresence: 0.78,
    sportPresence: 1.14,
    sportBrightness: 1.12,
    busLevel: 0.80,
  }),
  motor: Object.freeze({
    ...QIN_PLUS_DMI_ACOUSTIC_PROFILE.motor!,
    primary: Object.freeze({
      ...QIN_PLUS_DMI_ACOUSTIC_PROFILE.motor!.primary,
      maxRPM: 18_500,
      maxTorque: 720,
      baseHz: 118,
      sweepHz: 1_720,
      baseLevel: 0.0024,
      loadGain: 0.0175,
      inverterCarrierHz: 3_200,
      inverterSweepHz: 760,
      inverterGain: 0.0032,
      gearMeshBaseHz: 420,
      gearMeshSweepHz: 1_080,
      gearMeshGain: 0.0036,
    }),
    secondary: Object.freeze({
      ...QIN_PLUS_DMI_ACOUSTIC_PROFILE.motor!.secondary!,
      maxTorque: 280,
      baseHz: 72,
      sweepHz: 280,
      baseLevel: 0.0005,
      loadGain: 0.0032,
    }),
    sportHarmonicGain: 0.0055,
    sportBodyBaseHz: 96,
    sportBodySweepHz: 220,
    sportPresence: 1.16,
    busLevel: 0.94,
  }),
  cabin: Object.freeze({
    ...QIN_PLUS_DMI_ACOUSTIC_PROFILE.cabin,
    interiorEngineScale: 0.56,
    interiorIdleScale: 0.13,
    interiorLoadScale: 0.48,
    interiorLowpassHz: 2_150,
    interiorShelfDb: -5.2,
    interiorTurboScale: 0.22,
    interiorMotorScale: 0.36,
    interiorInverterScale: 0.24,
    interiorRoadScale: 0.46,
    interiorWindScale: 0.38,
    weatherIsolation: 0.76,
    rainCabinAttenuation: 0.28,
    windCabinAttenuation: 0.26,
  }),
  chimeLevel: 0.012,
  turnSignalFrequencies: [1080, 820] as const,
  turnSignalLevel: 0.016,
});
