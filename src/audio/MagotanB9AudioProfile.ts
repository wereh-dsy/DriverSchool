import type { VehicleAudioProfile } from './VehicleAudioProfile';

/** Legacy/access/weather adapter; continuous engine/DSG synthesis uses the independent V2 voice. */
export const MAGOTAN_B9_AUDIO_PROFILE: VehicleAudioProfile = Object.freeze({
  loadSource:'combustion-and-transmission', physicalTurbo:true,
  pulseHarmonics:[0,1,.19,.075,.032,.014,.005],exhaustCutoff:390,
  cabinIdle:.30,cabinLoad:.87,cabinRoad:.64,cabinWind:.56,sportPresence:1.12,starterLevel:.027,chimeLevel:.011,
  closedCabinCutoffHz:2800,cabinEngineFilterScale:.68,
  idlePresence:.84,lowPresence:.97,midPresence:1.06,highPresence:.94,loadDepth:1.13,
  overrunPresence:.60,turboPresence:.55,exteriorPresence:1.20,ecoPresence:.86,engineBusLevel:.97,
  gearPresence:.044,accelerationPresence:.076,turnSignalFrequencies:[1220,910] as const,turnSignalLevel:.021,
  weatherIsolation:.69,rainCabinAttenuation:.34,windCabinAttenuation:.31,
  combustionTimbre:{bodyOrder:.501,upperOrder:2.01,roughnessCents:1.8,catchLevel:.031,shutdownLevel:.022,
    bodyGain:.98,upperGain:.73,mechanicalGain:.90,bodyHarmonics:[0,1,.24,.065,.018],pulseNoiseGain:.026,
    exhaustRpmSlope:.19,exhaustLoadCutoff:440},
});
