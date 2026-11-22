import type { MedianType, RoadPreset, RoadPresetId, RoadPath } from './types';

export const ROAD_PRESETS: Record<RoadPresetId, RoadPreset> = {
  highway: { id: 'highway', label: '高速公路', short: '高速', lanes: 4, laneWidth: 3.75, median: 3, sidewalk: 0, bike: 0, shoulder: 1.5, speed: 120, color: '#d98b4a', marking: 'double-yellow', medianType: 'barrier' },
  expressway: { id: 'expressway', label: '城市快速路', short: '快速', lanes: 4, laneWidth: 3.5, median: 2, sidewalk: 0, bike: 0, shoulder: 1, speed: 100, color: '#e0a24f', marking: 'double-yellow', medianType: 'double-yellow' },
  arterial: { id: 'arterial', label: '城市主干路', short: '主干', lanes: 4, laneWidth: 3.5, median: 1.2, sidewalk: 2, bike: 1.5, shoulder: 0.3, speed: 60, color: '#4fb3a3', marking: 'center-dashed', medianType: 'double-yellow' },
  secondary: { id: 'secondary', label: '城市次干路', short: '次干', lanes: 2, laneWidth: 3.5, median: 0.5, sidewalk: 2, bike: 1.2, shoulder: 0.2, speed: 45, color: '#76b56a', marking: 'center-dashed', medianType: 'single-yellow' },
  service: { id: 'service', label: '辅路', short: '辅', lanes: 2, laneWidth: 3.25, median: 0, sidewalk: 2, bike: 1.5, shoulder: 0.2, speed: 40, color: '#60a5fa', marking: 'center-dashed', medianType: 'none' },
  local: { id: 'local', label: '城市支路', short: '支路', lanes: 2, laneWidth: 3.25, median: 0, sidewalk: 1.5, bike: 0, shoulder: 0.2, speed: 30, color: '#8b9fae', marking: 'center-dashed', medianType: 'none' },
  ramp: { id: 'ramp', label: '匝道', short: '匝道', lanes: 1, laneWidth: 3.5, median: 0, sidewalk: 0, bike: 0, shoulder: 0.5, speed: 40, color: '#c084fc', marking: 'ramp', medianType: 'none' },
  special: { id: 'special', label: '特殊道路', short: '特殊', lanes: 2, laneWidth: 3.5, median: 0, sidewalk: 1, bike: 0, shoulder: 0.3, speed: 30, color: '#94a3b8', marking: 'edge', medianType: 'none' },
};

export const PRESET_ORDER: RoadPresetId[] = ['highway', 'expressway', 'arterial', 'secondary', 'local', 'service', 'ramp', 'special'];

export const MEDIAN_LABELS: Record<MedianType, string> = {
  'double-yellow': '双黄实线',
  'single-yellow': '单黄实线',
  barrier: '中央隔离带',
  none: '无中央分隔',
};

export function presetOf(road: RoadPath): RoadPreset {
  return ROAD_PRESETS[road.presetId] ?? ROAD_PRESETS.local;
}

export function laneCountOf(road: RoadPath): number {
  const preset = presetOf(road);
  return Math.max(1, Math.min(12, Math.round(road.lanes ?? preset.lanes)));
}

export function laneWidthOf(road: RoadPath): number {
  const preset = presetOf(road);
  return Math.max(2.4, Math.min(5, road.laneWidth ?? preset.laneWidth));
}

export function medianWidthOf(road: RoadPath): number {
  const preset = presetOf(road);
  const medianType = road.medianType ?? preset.medianType;
  if (medianType === 'none' && road.medianWidth === undefined) return 0;
  return Math.max(0, Math.min(12, road.medianWidth ?? preset.median));
}

export function medianTypeOf(road: RoadPath): MedianType {
  return road.medianType ?? presetOf(road).medianType;
}

export function laneDirectionCounts(road: RoadPath): { left: number; right: number } {
  const lanes = laneCountOf(road);
  if ((road.travelDirection ?? 'two-way') !== 'two-way') return { left: 0, right: lanes };
  return { left: Math.ceil(lanes / 2), right: Math.floor(lanes / 2) };
}

export function isExpresswayMainline(road: Pick<RoadPath, 'presetId' | 'serviceRoad'>): boolean {
  return !road.serviceRoad && (road.presetId === 'expressway' || road.presetId === 'highway');
}

export function effectiveSidewalkWidth(road: RoadPath): number {
  if (isExpresswayMainline(road)) return 0;
  return road.sidewalkWidth ?? presetOf(road).sidewalk;
}

export function effectiveBikeWidth(road: RoadPath): number {
  if (isExpresswayMainline(road)) return 0;
  return road.bikeWidth ?? presetOf(road).bike;
}

export function roadWidth(road: RoadPath): number {
  const p = presetOf(road);
  return laneCountOf(road) * laneWidthOf(road) + medianWidthOf(road) + effectiveSidewalkWidth(road) * 2 + effectiveBikeWidth(road) * 2 + (road.shoulderWidth ?? p.shoulder) * 2;
}

export function presetSummary(preset: RoadPreset): string {
  return `${preset.lanes} 车道 · ${(preset.lanes * preset.laneWidth + preset.median).toFixed(1)} m 车行宽 · ${preset.speed} km/h`;
}
