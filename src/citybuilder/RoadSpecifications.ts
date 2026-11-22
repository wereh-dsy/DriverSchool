import { isExpresswayMainline, ROAD_PRESETS, roadWidth } from './presets';
import type { RoadPath, RoadRole } from './types';

export const ROAD_ROLE_LABELS: Record<RoadRole, string> = {
  commercial: '商业性街道', residential: '居住生活街道', industrial: '产业物流道路', waterfront: '滨水景观道路', transport: '交通性干道',
};

export function roadSpecAt(road: RoadPath, t: number): RoadPath {
  const spec = lastSpec(road, t);
  if (!spec) return road;
  const preset = ROAD_PRESETS[spec.presetId];
  const expresswayMainline = isExpresswayMainline({ presetId: spec.presetId, serviceRoad: road.serviceRoad });
  return { ...road, presetId: spec.presetId, lanes: spec.lanes ?? preset.lanes, laneWidth: spec.laneWidth ?? preset.laneWidth,
    medianType: spec.medianType ?? preset.medianType, medianWidth: spec.medianWidth ?? preset.median,
    bikeWidth: expresswayMainline ? 0 : (spec.bikeWidth ?? preset.bike),
    sidewalkWidth: expresswayMainline ? 0 : (spec.sidewalkWidth ?? preset.sidewalk),
    shoulderWidth: spec.shoulderWidth ?? preset.shoulder,
    speedLimit: spec.speedLimit ?? road.speedLimit,
    travelDirection: spec.travelDirection ?? road.travelDirection,
    accessControlled: spec.accessControlled ?? road.accessControlled,
    name: spec.name ?? road.name,
    roadNameId: spec.nameId ?? road.roadNameId };
}

export function roadWidthAt(road: RoadPath, t: number, length: number): number {
  const spec = lastSpec(road, t);
  if (!spec) return roadWidth(road);
  const width = roadWidth(roadSpecAt(road, t)), blend = (spec.transitionLength ?? 10) / Math.max(1, length);
  if (blend <= 0) return width;
  const atStart = spec.start > 1e-6 && t - spec.start < blend;
  const atEnd = spec.end < 1 - 1e-6 && spec.end - t < blend;
  if (atStart) {
    const prev = lastSpec(road, Math.max(0, spec.start - 1e-5));
    const prevWidth = prev && prev !== spec ? roadWidth(roadSpecAt(road, Math.max(0, spec.start - 1e-5))) : roadWidth(road);
    const factor = Math.max(0, Math.min(1, (t - spec.start) / blend));
    return prevWidth + (width - prevWidth) * factor;
  }
  if (atEnd) {
    const next = lastSpec(road, Math.min(1, spec.end + 1e-5));
    const nextWidth = next && next !== spec ? roadWidth(roadSpecAt(road, Math.min(1, spec.end + 1e-5))) : roadWidth(road);
    const factor = Math.max(0, Math.min(1, (spec.end - t) / blend));
    return nextWidth + (width - nextWidth) * factor;
  }
  return width;
}

export function lastSpec(road: RoadPath, t: number) {
  for (let i = (road.sectionSpecs?.length ?? 0) - 1; i >= 0; i--) { const spec = road.sectionSpecs![i]!; if (t >= spec.start - 1e-8 && t <= spec.end + 1e-8) return spec; }
  return undefined;
}
