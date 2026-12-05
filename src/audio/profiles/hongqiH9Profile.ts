import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';
import { MERCEDES_E300L_ACOUSTIC_PROFILE } from './iceExecutiveLuxuryProfiles';

const baseline = MERCEDES_E300L_ACOUSTIC_PROFILE;

/** Estimated CA4GC20TD-38 timbre over the existing turbo-four / 48 V / AT synthesis model. */
export const HONGQI_H9_ACOUSTIC_PROFILE: VehicleAcousticProfile = Object.freeze({
  ...baseline,
  vehicleId: 'hongqi-h9-qixiang-2025', displayName: '2025 Hongqi H9 Qixiang Luxury Business',
  calibrationNote: 'CA4GC20TD-38 1.989 L turbo inline-four, 48 V and 8AT. Synthesized only. Firing texture, resonances, isolation and starter sound are estimates.',
  engine: Object.freeze({ ...baseline.engine!, displacementL: 1.989, idleRPM: 730,
    pulseHarmonics: [0, 1, .31, .12, .044, .017], roughnessCents: .59, upperGain: .56,
    exhaustBaseCutoffHz: 345, exhaustResonanceHz: 103, exhaustCharacterHz: 415,
    loadCutoffBoostHz: 330, pulseNoiseGain: .020, intakeGain: .020 }),
  transmission: Object.freeze({ ...baseline.transmission, shiftDurationSec: .26, shiftClunkHz: 104 }),
  events: Object.freeze({ ...baseline.events, starterFreqStartHz: 126, starterFreqEndHz: 203,
    starterGain: .015, catchGain: .016, catchFreqPeakHz: 62 }),
  cabin: Object.freeze({ ...baseline.cabin, interiorIdleScale: .19, interiorLoadScale: .59,
    interiorLowpassHz: 2090, interiorRoadScale: .47, interiorWindScale: .42 }),
});
