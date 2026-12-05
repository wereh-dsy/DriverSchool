import { VEHICLE_CATALOG, type VehicleDescriptor } from '../vehicle/VehicleCatalog';
import { isElectricConfig, type ElectricMotorConfig } from '../vehicle/config/ElectricVehiclePhysicsConfig';
import { isP2HybridConfig } from '../vehicle/config/P2HybridConfig';
import { isEhsHybridConfig } from '../vehicle/config/EhsHybridConfig';
import { identifyFamily } from './EngineSoundBank';
import { resolveEngineSoundBank } from './SampledEngineVoice';
import type { ElectricMachineAcousticSignature } from './VehicleAcousticProfile';
import electricBank from '../../assets/audio/electric-drive/v1.1/manifest.json';

export type MotorSlot = 'front' | 'rear' | 'p2' | 'generator' | 'isg';
export interface MotorSoundMapping {
  slot: MotorSlot;
  family: string | null;
  status: 'mapped' | 'fallback';
  reason: string | null;
  config: ElectricMotorConfig;
  signature?: ElectricMachineAcousticSignature;
  ratios: number[];
  parameterConfidence: Record<string, string>;
}
export interface VehicleSoundMapping {
  vehicleId: string;
  powertrainType: 'ICE' | 'EV' | 'Hybrid';
  engineFamily: string | null;
  frontMotorFamily: string | null;
  rearMotorFamily: string | null;
  transmission: unknown;
  motors: MotorSoundMapping[];
  audioStatus: 'mapped' | 'fallback' | 'unsupported';
  reasons: string[];
  parameterConfidence: Record<string, string>;
}

const families = new Set(electricBank.clips.map(clip => clip.familyId));
export function mapVehicleSound(car: VehicleDescriptor): VehicleSoundMapping {
  const config = car.physicsConfig, profile = car.acousticProfile;
  const motors: MotorSoundMapping[] = [];
  function add(slot: MotorSlot, motor: ElectricMotorConfig, ratios: number[], signature?: ElectricMachineAcousticSignature) {
    const family = signature ? `${signature.motorType}_EFFECTIVE_ORDER_${signature.polePairs}` : null;
    const recordedRatios = electricBank.clips.filter(clip => clip.familyId === family && clip.gearRatio !== undefined).map(clip => clip.gearRatio!);
    const supported = family !== null && families.has(family) && ratios.every(ratio =>
      ratio >= Math.min(...recordedRatios) && ratio <= Math.max(...recordedRatios));
    const reason = supported ? null : family && families.has(family) ? 'Installed ratio outside V1.1 recorded range' :
      signature ? `No V1.1 bank for declared ${family}` : 'No declared motor acoustic type/effective order';
    motors.push({ slot, config: motor, ratios, signature, family: supported ? family : null,
      status: supported ? 'mapped' : 'fallback', reason,
      parameterConfidence: { motorLimits: 'Actual', transmission: 'Actual', motorType: signature ? 'Actual' : 'Unknown',
        effectiveOrder: signature ? 'Actual' : 'Unknown', physicalPolePairs: 'Unknown', bankFamilySharing: 'Estimated',
        gearRatioInterpolation: 'Estimated', fallbackTimbre: 'Estimated' } });
  }
  let powertrainType: VehicleSoundMapping['powertrainType'] = 'ICE';
  let transmission: unknown = 'transmission' in config ? config.transmission : null;
  if (isElectricConfig(config)) {
    powertrainType = 'EV';
    transmission = config.driveUnits?.map(unit => ({ axle: unit.axle, ...unit.transmission }));
    for (const unit of config.driveUnits ?? []) {
      const signature = [profile.motor?.primary, profile.motor?.secondary].find(sig => sig?.role ===
        (unit.axle === 'front' ? 'TRACTION_FRONT' : 'TRACTION_REAR'));
      add(unit.axle, unit.motor, 'secondRatio' in unit.transmission ? [unit.transmission.ratio, unit.transmission.secondRatio] : [unit.transmission.ratio], signature);
    }
  } else if (isP2HybridConfig(config)) {
    powertrainType = 'Hybrid'; add('p2', config.hybrid.motor, [], profile.motor?.primary);
  } else if (isEhsHybridConfig(config)) {
    powertrainType = 'Hybrid';
    add('front', config.ehs.p3, [config.ehs.reduction.ratio], profile.motor?.primary);
    add('generator', config.ehs.p1, [], profile.motor?.secondary);
    if (config.ehs.rearDrive) {
      // The installed physics unit is an aggregate rear drive. Its effective
      // order is undeclared, so do not infer it from the front PMSM signature.
      add('rear', config.ehs.rearDrive.motor, [config.ehs.rearDrive.reduction.ratio]);
    }
  } else if ('mildHybrid' in config && config.mildHybrid) {
    powertrainType = 'Hybrid'; add('isg', config.mildHybrid.motor, []);
  }
  const engineFamily = !isElectricConfig(config) && profile.engine ? identifyFamily(profile.engine) ?? null : null;
  const reasons = motors.flatMap(motor => motor.reason ? [`${motor.slot}: ${motor.reason}`] : []);
  if (powertrainType !== 'EV' && !resolveEngineSoundBank(profile)) reasons.push('ICE bank unavailable or configuration mismatch');
  if (powertrainType === 'EV' && !motors.length) reasons.push('No installed EV drive units');
  return { vehicleId: car.id, powertrainType, engineFamily,
    frontMotorFamily: motors.find(motor => motor.slot === 'front')?.family ?? null,
    rearMotorFamily: motors.find(motor => motor.slot === 'rear')?.family ?? null,
    transmission, motors, audioStatus: powertrainType === 'EV' && !motors.length ? 'unsupported' : reasons.length ? 'fallback' : 'mapped', reasons,
    parameterConfidence: { powertrainTopology: 'Actual', engineFamily: engineFamily ? 'Derived' : 'Unknown',
      engineFamilyAcoustics: engineFamily ? 'Estimated' : 'Unknown', transmission: 'Actual' } };
}

export const VEHICLE_SOUND_MAPPINGS = VEHICLE_CATALOG.map(mapVehicleSound);
export function getVehicleSoundMapping(id: string): VehicleSoundMapping | undefined {
  return VEHICLE_SOUND_MAPPINGS.find(mapping => mapping.vehicleId === id);
}

export const ELECTRIC_RUNTIME_BANK = electricBank;

export function vehicleAudioReport() {
  return { schemaVersion: 1, engineBankRevision: '1.1', electricGeneratorVersion: electricBank.generatorVersion,
    counts: Object.fromEntries(['ICE', 'EV', 'Hybrid', 'mapped', 'fallback', 'unsupported'].map(kind => [kind,
      VEHICLE_SOUND_MAPPINGS.filter(mapping => mapping.powertrainType === kind || mapping.audioStatus === kind).length])),
    total: VEHICLE_CATALOG.length, vehicles: VEHICLE_SOUND_MAPPINGS,
    unmapped: VEHICLE_CATALOG.filter(car => !getVehicleSoundMapping(car.id)).map(car => car.id),
    fallback: VEHICLE_SOUND_MAPPINGS.filter(mapping => mapping.audioStatus === 'fallback').map(mapping => mapping.vehicleId),
    unsupported: VEHICLE_SOUND_MAPPINGS.filter(mapping => mapping.audioStatus === 'unsupported').map(mapping => mapping.vehicleId),
    resourcePolicy: { sharedDecodedBudgetBytes: 8 * 1024 * 1024, maxFetches: 2, maxConcurrentDecodes: 1,
      player: 'Full three electric layers per installed rotating unit; ICE sampled V1.1',
      nearbyAI: 'Two pooled actors: simplified ICE + one dominant-unit motor-body stem, explicit procedural fallback',
      distantAI: 'One pooled low-bandwidth bed; no per-actor bank loads', loading: 'On demand; measured separately in runtime.json' } };
}
