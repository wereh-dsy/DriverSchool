import type { VehicleAudioProfile } from './VehicleAudioProfile';
import type { CabinAcousticState } from './VehicleCabinAcoustics';
/** Engineering synthesis, not a recording or an OEM acoustic measurement. */
export const MIATA_2026_AUDIO_PROFILE: VehicleAudioProfile = Object.freeze({
  loadSource:'combustion-and-transmission', physicalTurbo:false,
  pulseHarmonics:[0,1,.39,.22,.12,.06,.025], exhaustCutoff:490,
  cabinIdle:.36,cabinLoad:.86,cabinRoad:.8,cabinWind:.78,sportPresence:1,
  starterLevel:.032,chimeLevel:.01,closedCabinCutoffHz:3200,
  cabinEngineFilterScale:.8,gearPresence:.055,accelerationPresence:.07,
  weatherIsolation:.48,rainCabinAttenuation:.5,windCabinAttenuation:.45,
});
/** Mutates one reusable state; driver/passenger exposure has no physical force. */
export function updateSoftTopAcoustics(out: {-readonly [K in keyof CabinAcousticState]:CabinAcousticState[K]},
  fraction:number,speed:number,wind:number,windYaw:number,time:number):void {
  const open=Math.max(0,Math.min(1,fraction)), v=Math.min(1,Math.abs(speed)/45);
  const cross=Math.abs(Math.cos(windYaw))*wind;
  const buffeting=1+open*v*(.08+.08*cross)*Math.sin(time*(5+v*3));
  out.windowPosition=0;out.doorOpenAmount=0;out.openness=open;out.isolation=.48*(1-open);
  out.windScale=(1+open*(1.65+v*.8+cross*.35))*buffeting;
  out.roadScale=1+open*.35;out.engineScale=1+open*.32;
  out.ambienceScale=1+open*.85;out.lowpassHz=3200+open*11000;
}
