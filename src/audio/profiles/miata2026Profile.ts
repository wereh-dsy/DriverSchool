import type { VehicleAcousticProfile } from '../VehicleAcousticProfile';
import { FAMILY_SEDAN_ACOUSTIC_PROFILE as template } from './iceFamilyProfiles';
/** Reuses the V2 schema/graph; independently calibrated NA four-cylinder voice. */
export const MIATA_2026_ACOUSTIC_PROFILE: VehicleAcousticProfile=Object.freeze({
  ...template,vehicleId:'mazda-mx5-club-softtop-2026',displayName:'2026 Mazda MX-5 Miata Club 6MT',
  calibrationNote:'2.0 NA I4, 800 idle, 7500 redline, short throw 6MT. Harmonics, induction enhancer, cabin isolation and open-roof exposure are engineering estimates, not OEM recordings.',
  engine:Object.freeze({...template.engine!,displacementL:1.998,idleRPM:800,redlineRPM:7500,maxRPM:7750,
    pulseHarmonics:[0,1,.39,.22,.12,.06,.025],bodyHarmonics:[0,1,.24,.08],
    primaryGain:.95,bodyGain:.84,upperGain:1.10,roughnessCents:2.1,mechanicalGain:.8,
    idlePresence:.86,lowPresence:.90,midPresence:1.04,highPresence:1.21,highRpmUpperBloom:.68,
    exhaustGain:.91,exhaustBaseCutoffHz:490,exhaustRpmSlope:.22,
    intakeGain:.071,intakeBaseHz:390,intakeRpmSlope:.23,intakeLoadBoostHz:580,
    overrun:Object.freeze({...template.engine!.overrun,popIntensity:0}),busLevel:.95}),
  transmission:Object.freeze({...template.transmission!,type:'MANUAL',gearWhineGain:.009,
    shiftDurationSec:.13,shiftClunkGain:.024,shiftClunkHz:235,gearPresence:.055}),
  mechanical:Object.freeze({...template.mechanical,clutchLockGain:.012,drivetrainLashGain:.017}),
  events:Object.freeze({...template.events,starterGain:.032,starterDurationSec:.55,catchDurationSec:.3}),
  cabin:Object.freeze({...template.cabin,interiorEngineScale:.82,interiorIdleScale:.36,interiorLoadScale:.86,
    interiorLowpassHz:3200,interiorIntakeScale:1.05,interiorExhaustScale:.82,
    interiorRoadScale:.8,interiorWindScale:.78,weatherIsolation:.48,
    rainCabinAttenuation:.5,windCabinAttenuation:.45}),
});
