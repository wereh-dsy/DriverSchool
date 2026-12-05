import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';
import { MERCEDES_E300L_ACOUSTIC_PROFILE as baseline } from './iceExecutiveLuxuryProfiles';

/** Synthesized turbo I4, converter 9AT and a quiet insulated cabin. */
export const CADILLAC_XT5_2027_ACOUSTIC_PROFILE: VehicleAcousticProfile = Object.freeze({
  ...baseline, vehicleId: 'cadillac-xt5-platinum-2027', displayName: '2027 Cadillac XT5 2.0T Platinum',
  calibrationNote: 'China MY27 2.0T 48 V and 9AT. Synthesized firing, starter and NVH calibration.',
  engine: Object.freeze({ ...baseline.engine!, displacementL: 1.998, idleRPM: 730, redlineRPM: 6000, maxRPM: 6240,
    pulseHarmonics: [0, 1, .35, .16, .060, .022], roughnessCents: .62, upperGain: .58,
    exhaustBaseCutoffHz: 390, exhaustResonanceHz: 111, exhaustCharacterHz: 448,
    loadCutoffBoostHz: 365, pulseNoiseGain: .023, intakeGain: .029 }),
  transmission: Object.freeze({ ...baseline.transmission, shiftDurationSec: .25, shiftClunkHz: 99 }),
  events: Object.freeze({ ...baseline.events, starterFreqStartHz: 133, starterFreqEndHz: 217,
    starterGain: .014, catchGain: .017 }),
  cabin: Object.freeze({ ...baseline.cabin, interiorIdleScale: .18, interiorLoadScale: .55,
    interiorLowpassHz: 2060, interiorRoadScale: .50, interiorWindScale: .47 }),
});
