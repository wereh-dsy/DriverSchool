import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';

/** Synthesized EA888 DTJ saloon voice; acoustic frequencies are estimates, not recordings.
 * Restrained muffler formants, DI mechanical texture, physical turbo and quiet wet-DSG events.
 */
export const MAGOTAN_B9_ACOUSTIC_PROFILE: VehicleAcousticProfile = Object.freeze({
  vehicleId: 'volkswagen-magotan-b9-2024', displayName: '2024 Volkswagen Magotan B9 380TSI', powertrainKind: 'ICE',
  calibrationNote: 'China B9 DTJ 1.984L I4 / 780 idle / 6700 limiter / wet 7DSG aligned with physics. Synthesized harmonics, muffler, DI texture and cabin isolation are engineering estimates; no OEM recordings.',
  engine: Object.freeze({
    cylinderCount: 4, layout: 'INLINE', firingOrder: '1-3-4-2', displacementL: 1.984,
    idleRPM: 780, redlineRPM: 6700, maxRPM: 6900,
    pulseHarmonics: [0,1,.19,.075,.032,.014,.005], bodyHarmonics: [0,1,.24,.065,.018],
    bodyOrder: .501, upperOrder: 2.01, primaryGain: .93, bodyGain: .98, upperGain: .73,
    roughnessCents: 1.8, roughnessRateHz: 5.7, pulseNoiseGain: .026, pulseNoiseFreqHz: 510, pulseNoiseQ: .65,
    idlePresence: .84, lowPresence: .97, midPresence: 1.06, highPresence: .94, highRpmUpperBloom: .32,
    loadDepth: 1.13, loadCutoffBoostHz: 440, sportPresence: 1.12, ecoPresence: .86, sportBrightness: 1.09,
    exhaustGain: .91, exhaustBaseCutoffHz: 390, exhaustRpmSlope: .19,
    exhaustResonanceHz: 138, exhaustResonanceQ: 1.35, exhaustResonanceGainDb: 3.3,
    exhaustCharacterHz: 735, exhaustCharacterQ: 1.20, exhaustCharacterGainDb: 2.7, combustionDrive: .21,
    intakeGain: .031, intakeBaseHz: 360, intakeRpmSlope: .18, intakeLoadBoostHz: 380, intakeQ: .81, intakeLoadExponent: 1.32,
    mechanicalOrder: 5.9, mechanicalGain: .90, mechanicalWave: 'triangle',
    turbo: Object.freeze({spoolBaseHz: 1750, spoolSweepHz: 2250, spoolGain: .017, whooshGain: .020,
      whooshFreqHz: 1380, blowoffLevel: .012, blowoffFreqHz: 2100, maxBoostBar: 1.10, usePhysicalBoost: true}),
    overrun: Object.freeze({bodyRetention: .60, rumbleGain: .25, rumbleHz: 118, popIntensity: 0, popMinRPM: 4500, sportPopMultiplier: 1}),
    busLevel: .97,
  }),
  transmission: Object.freeze({type:'DCT', gearWhineGain:.0045, gearWhineBaseHz:425, gearWhineRpmSlope:.115, gearWhineQ:1.45,
    shiftEventStyle:'DCT_CRISP', shiftCutGain:.025, shiftDurationSec:.16, shiftClunkHz:128, shiftClunkGain:.012,
    downshiftBlipGain:.016, lowRangeWhineGain:0, gearPresence:.044, accelerationPresence:.076}),
  mechanical: Object.freeze({drivetrainLashGain:.013, drivetrainLashHz:112, clutchLockGain:.010, clutchLockHz:145,
    revLimiterStyle:'HARD', revLimiterPulseHz:21, revLimiterDepth:.30}),
  events: Object.freeze({
    startFadeSec:.17, stopFadeSec:.24, starterType:'CONVENTIONAL', starterFreqStartHz:82, starterFreqEndHz:121,
    starterPulseHz:8.7, starterGain:.027, starterDurationSec:.56,
    catchFreqStartHz:51, catchFreqPeakHz:83, catchFreqSettleHz:40, catchGain:.031, catchDurationSec:.32,
    flareNoiseGain:.021, flareNoiseHz:415, shutdownStartHz:50, shutdownEndHz:16, shutdownGain:.022,
    shutdownDurationSec:.43, shutdownShudderHz:25, shutdownShudderGain:.015,
    syncHumFreqHz:0,syncHumGain:0,k0EngageHz:0,k0EngageGain:0,directDriveEngageHz:0,directDriveEngageGain:0,
    modeTransitionGain:0,driveReadyNotes:[],driveReadyGain:0,inverterActivateHz:0,inverterActivateGain:0,
    driveShutdownHz:0,driveShutdownGain:0,regenTransitionGain:0,
  }),
  cabin: Object.freeze({
    interiorEngineScale:.64, exteriorEngineScale:1.20, interiorIdleScale:.30, interiorLoadScale:.87,
    interiorLowpassHz:3100, exteriorLowpassHz:15500, interiorShelfDb:-2.4, interiorShelfFreqHz:2300,
    interiorIntakeScale:.65, interiorExhaustScale:.61, interiorMechanicalScale:.60, interiorTurboScale:.55,
    interiorMotorScale:0,exteriorMotorScale:0,interiorInverterScale:0,exteriorInverterScale:0,
    interiorPedestrianScale:0,exteriorPedestrianScale:0,
    interiorRoadScale:.64,exteriorRoadScale:1.08,interiorWindScale:.56,exteriorWindScale:1.07,
    closedRoadLowpassHz:2800,perspectiveSmoothSec:.18,weatherIsolation:.69,rainCabinAttenuation:.34,windCabinAttenuation:.31,
  }),
  chimeLevel:.011,turnSignalFrequencies:[1220,910] as const,turnSignalLevel:.021,
});
