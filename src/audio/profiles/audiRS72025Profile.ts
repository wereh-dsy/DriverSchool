import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';
import { BMW_M4_2026_ACOUSTIC_PROFILE as automaticSport } from './bmwM42026Profile';

/** Synthesized cross-plane EA825 4.0T V8 twin-turbo sound; integrated with the V1.1 cross-v8 sampled engine bank. */
export const AUDI_RS7_2025_ACOUSTIC_PROFILE: VehicleAcousticProfile = Object.freeze({
  ...automaticSport,
  vehicleId: 'audi-rs7-performance-2025',
  displayName: '2025 Audi RS 7 Sportback performance',
  calibrationNote: 'EA825 3.996L cross-plane V8 twin-turbo / tiptronic 8AT. Mapped to V1.1 cross-v8 sampled bank; harmonics, boost response and cabin filtering are engineering estimates.',
  modeExhaust: Object.freeze({
    SPORT: Object.freeze({ gain: 1.12, cutoffScale: 1.12, characterBoostDb: .80 }),
    SPORT_PLUS: Object.freeze({ gain: 1.28, cutoffScale: 1.30, characterBoostDb: 1.65 }),
  }),
  engine: Object.freeze({
    ...automaticSport.engine!,
    cylinderCount: 8,
    layout: 'V',
    firingOrder: '1-3-7-2-6-5-4-8',
    displacementL: 3.996,
    idleRPM: 700,
    redlineRPM: 6700,
    maxRPM: 7000,
    pulseHarmonics: [0, 1, .64, .42, .26, .15, .088, .044],
    bodyHarmonics: [0, 1, .55, .26, .12],
    bodyOrder: .5,
    upperOrder: 1.5,
    exhaustResonanceHz: 104,
    exhaustResonanceGainDb: 7.4,
    exhaustCharacterHz: 660,
    exhaustCharacterGainDb: 6.0,
    exhaustBaseCutoffHz: 580,
    intakeGain: .062,
    turbo: Object.freeze({ ...automaticSport.engine!.turbo!, maxBoostBar: 2.6, spoolGain: .044, whooshGain: .042 }),
    overrun: Object.freeze({ ...automaticSport.engine!.overrun!, rumbleGain: .48, popIntensity: .16 }),
  }),
  transmission: Object.freeze({ ...automaticSport.transmission!, shiftDurationSec: .12, shiftCutGain: .044, gearWhineGain: .008 }),
  events: Object.freeze({ ...automaticSport.events, starterDurationSec: .56, starterGain: .036 }),
  cabin: Object.freeze({
    ...automaticSport.cabin,
    interiorEngineScale: .76,
    interiorExhaustScale: .84,
    interiorIdleScale: .34,
    interiorLowpassHz: 3150,
    interiorWindScale: .70,
  }),
});
