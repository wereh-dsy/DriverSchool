import type { RoadFunction } from '../world/city/CityMapData';

export interface RoadStyle {
  color: string;
  casing: string;
  widthScale: number;
  minPixels: number;
  label: string;
}

/** Professional GIS palette: each traffic function keeps a stable hue so the
 * same road reads identically in the canvas, the SVG preview and the legend. */
export const ROAD_STYLES: Record<RoadFunction, RoadStyle> = {
  expressway: { color: '#f2833c', casing: '#7d3a14', widthScale: 1, minPixels: 1.4, label: '快速路' },
  arterial: { color: '#f2c14e', casing: '#7a5a12', widthScale: 1, minPixels: 1.2, label: '主干路' },
  collector: { color: '#a8cf6a', casing: '#4c6427', widthScale: 1, minPixels: 1, label: '次干路' },
  local: { color: '#9db0c2', casing: '#475563', widthScale: 1, minPixels: 0.9, label: '支路' },
  frontage: { color: '#79b6c8', casing: '#35525b', widthScale: 1, minPixels: 0.9, label: '辅路' },
  connector: { color: '#c79bdc', casing: '#5b3d69', widthScale: 1, minPixels: 1, label: '连接线' },
  ramp: { color: '#5fc9b4', casing: '#245f55', widthScale: 1, minPixels: 1, label: '匝道' },
};

export const CLASS_ORDER: RoadFunction[] = ['local', 'frontage', 'collector', 'arterial', 'expressway', 'connector', 'ramp'];

export const COLORS = {
  background: '#0d141a',
  grid: '#16222b',
  gridMajor: '#1d2d38',
  junction: '#3d4d59',
  junctionOutline: '#6a8092',
  name: '#dbe7ef',
  nameHalo: '#0b1116',
  sign: '#86c5e8',
  signal: '#f5b84a',
  signalOff: '#5c6873',
  landmark: '#8fa6b6',
  water: '#1c3a4a',
  rail: '#3a4149',
  plannedAdd: '#4ade80',
  plannedModify: '#fbbf24',
  plannedDelete: '#ef4444',
  annotation: '#68a9ff',
  selection: '#7dd3fc',
  hover: '#bae6fd',
};

export function roadStyle(fn: RoadFunction): RoadStyle {
  return ROAD_STYLES[fn] ?? ROAD_STYLES.local;
}
