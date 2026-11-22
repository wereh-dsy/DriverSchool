import type { RoadPoint } from '../../world/navigation/RoadNetwork';

/** Immutable polyline compilation, shared by loading Worker and synchronous test fallback.
 * Three doubles per vertex: cumulative distance, incoming edge length and yaw. */
export const ADAS_GEOMETRY_PROTOCOL = 1;
export function compileADASRoadGeometry(xz: Float64Array): Float64Array {
  const data = new Float64Array(xz.length / 2 * 3);
  let distance = 0;
  for (let i = 1; i < xz.length / 2; i++) {
    const dx = xz[i * 2]! - xz[(i - 1) * 2]!;
    const dz = xz[i * 2 + 1]! - xz[(i - 1) * 2 + 1]!;
    const length = Math.hypot(dx, dz);
    distance += length;
    data[i * 3] = distance;
    data[i * 3 + 1] = length;
    data[i * 3 + 2] = Math.atan2(-dx, -dz);
  }
  return data;
}

export function packADASRoadPoints(points: readonly RoadPoint[]): Float64Array {
  const xz = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) { xz[i * 2] = points[i]!.x; xz[i * 2 + 1] = points[i]!.z; }
  return xz;
}
