import { junctionContains } from './MapDataAdapter';
import { probeAt } from './PlanningLayer';
import type { BaseMapModel, CityPoint, Projection, ProbeResult, Selection } from './types';

export interface PickResult { selection?: Selection; probe: ProbeResult; facilityDistance?: number }

function distance(a: CityPoint, x: number, z: number): number {
  return Math.hypot(a.x - x, a.z - z);
}

function distanceToMarking(marking: { position: CityPoint; heading: number; length: number }, x: number, z: number): number {
  const rx = Math.cos(marking.heading), rz = Math.sin(marking.heading);
  const half = Math.max(0.5, marking.length) / 2;
  const ax = marking.position.x - rx * half, az = marking.position.z - rz * half;
  const bx = marking.position.x + rx * half, bz = marking.position.z + rz * half;
  const dx = bx - ax, dz = bz - az, lengthSq = dx * dx + dz * dz;
  const t = lengthSq < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** Click resolution shared by road, junction and traffic-facility selection.
 * Facilities win within a small screen radius, then junctions, then the nearest
 * road centreline. Overlapping roads remain available through the probe result. */
export function pickAt(base: BaseMapModel, projection: Projection, x: number, z: number, scale: number, options: { facilities: boolean; junctions: boolean } = { facilities: true, junctions: true }): PickResult {
  const probe = probeAt(base, projection, x, z);
  const pixel = (pixels: number) => pixels / Math.max(scale, 1e-6);
  if (options.facilities) {
    let best: { id: string; kind: Selection['kind']; distance: number } | undefined;
    for (const signal of projection.signals) {
      if (signal.status === 'deleted') continue;
      const d = distance(signal.position, x, z);
      if (d <= pixel(11) && (!best || d < best.distance)) best = { id: signal.id, kind: 'signal', distance: d };
    }
    for (const sign of projection.signs) {
      if (sign.status === 'deleted') continue;
      const d = distance(sign.position, x, z);
      if (d <= pixel(9) && (!best || d < best.distance)) best = { id: sign.id, kind: 'sign', distance: d };
    }
    for (const light of projection.streetlights) {
      const d = distance(light.position, x, z);
      if (d <= pixel(10) && (!best || d < best.distance)) best = { id: light.id, kind: 'streetlight', distance: d };
    }
    for (const marking of projection.markings) {
      const d = distanceToMarking(marking, x, z);
      if (d <= pixel(8) && (!best || d < best.distance)) best = { id: marking.id, kind: 'marking', distance: d };
    }
    for (const crossing of projection.crossings) {
      const d = distance(crossing.point, x, z);
      if (d <= pixel(10) && (!best || d < best.distance)) best = { id: crossing.id, kind: 'crossing', distance: d };
    }
    if (best) return { selection: { kind: best.kind, id: best.id }, probe, facilityDistance: best.distance };
  }
  if (options.junctions) {
    for (const junction of projection.junctions) {
      if (junction.bounds.minX - 1 > x || junction.bounds.maxX + 1 < x || junction.bounds.minZ - 1 > z || junction.bounds.maxZ + 1 < z) continue;
      if (junctionContains(junction, x, z, pixel(2))) return { selection: { kind: 'junction', id: junction.junction.id }, probe };
    }
  }
  const topmost = probe.roads[0];
  if (topmost) return { selection: { kind: 'road', id: topmost.roadId }, probe };
  return { probe };
}

export function nearestRoadView(base: BaseMapModel, projection: Projection, x: number, z: number): { id: string; distance: number } | undefined {
  let best: { id: string; distance: number } | undefined;
  for (const ordinal of base.index.candidates(x, z)) {
    const baseRoad = base.roads[ordinal];
    if (!baseRoad) continue;
    const view = projection.roadById.get(baseRoad.road.id);
    if (!view || view.status === 'deleted') continue;
    let distance = Infinity;
    for (let i = 1; i < view.points.length; i++) {
      const a = view.points[i - 1]!, b = view.points[i]!;
      const dx = b.x - a.x, dz = b.z - a.z, lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-9) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
      distance = Math.min(distance, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
    }
    if (distance <= view.half + 2 && (!best || distance < best.distance)) best = { id: view.id, distance };
  }
  return best;
}
