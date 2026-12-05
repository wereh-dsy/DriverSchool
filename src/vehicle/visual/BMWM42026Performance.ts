import type { VehicleDriveMode } from '../config';

/** Ready-to-use M Setup presets using the simulation's existing drive calibrations. */
export const BMW_M4_PRESETS = [
  { mode: 'NORMAL', key: 'ROAD', engine: 'EFFICIENT', chassis: 'COMFORT', gearbox: '平顺', exhaust: '日常' },
  { mode: 'SPORT', key: 'M1', engine: 'SPORT', chassis: 'SPORT', gearbox: '积极', exhaust: '运动' },
  { mode: 'SPORT_PLUS', key: 'M2', engine: 'SPORT PLUS', chassis: 'SPORT PLUS', gearbox: '高转换挡', exhaust: '高性能' },
] as const;

export function bmwM4Preset(mode: VehicleDriveMode | undefined) {
  return mode === 'SPORT_PLUS' ? BMW_M4_PRESETS[2] : mode === 'SPORT' ? BMW_M4_PRESETS[1] : BMW_M4_PRESETS[0];
}
