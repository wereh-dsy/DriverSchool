import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';
import { GT_COUPE_ACOUSTIC_PROFILE as inlineSix } from './iceSportHypercarProfiles';
import { BMW_530LI_ACOUSTIC_PROFILE as automatic } from './iceExecutiveLuxuryProfiles';

export const BMW_M4_2026_ACOUSTIC_PROFILE: VehicleAcousticProfile = Object.freeze({
  ...inlineSix,
  vehicleId: 'bmw-m4-competition-xdrive-2026', displayName: '2026 BMW M4 Competition M xDrive',
  calibrationNote: 'S58 inline-six with physical boost telemetry and 8AT events. Harmonics and cabin attenuation are synthesized estimates.',
  modeExhaust: Object.freeze({
    SPORT: Object.freeze({ gain: 1.08, cutoffScale: 1.09, characterBoostDb: .55 }),
    SPORT_PLUS: Object.freeze({ gain: 1.25, cutoffScale: 1.26, characterBoostDb: 1.40 }),
  }),
  engine: Object.freeze({ ...inlineSix.engine!, displacementL: 2.993, idleRPM: 750, redlineRPM: 7200, maxRPM: 7450,
    pulseHarmonics: [0, 1, .52, .34, .18, .10, .055, .026],
    exhaustResonanceHz: 158, exhaustResonanceGainDb: 6, exhaustCharacterHz: 870,
    exhaustCharacterGainDb: 6.1, exhaustBaseCutoffHz: 625, intakeGain: .065,
    turbo: Object.freeze({ ...inlineSix.engine!.turbo!, maxBoostBar: 1.73, spoolGain: .048, whooshGain: .045 }),
    overrun: Object.freeze({ ...inlineSix.engine!.overrun!, rumbleGain: .38, popIntensity: .19 }),
  }),
  transmission: Object.freeze({ ...automatic.transmission!, shiftDurationSec: .19, shiftCutGain: .040,
    shiftClunkGain: .012, gearWhineGain: .011 }),
  mechanical: Object.freeze({ ...automatic.mechanical, drivetrainLashGain: .015 }),
  events: Object.freeze({ ...inlineSix.events, starterDurationSec: .54, starterGain: .034 }),
  cabin: Object.freeze({ ...inlineSix.cabin, interiorEngineScale: .76, interiorIdleScale: .33,
    interiorLowpassHz: 3100, interiorExhaustScale: .79, interiorWindScale: .73 }),
});
