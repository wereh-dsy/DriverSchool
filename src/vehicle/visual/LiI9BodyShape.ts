import { MathUtils, Vector3 } from 'three';
import type { Vector3Tuple } from './VehicleVisualConfig';

type BodyStation = readonly [z: number, beltY: number, beltHalfWidth: number, shoulderHalfWidth: number];
type CanopyStation = readonly [z: number, edgeY: number, halfWidth: number, crown: number];
const { clamp, lerp } = MathUtils;

// Silhouette traced to the axle and ground datums in the side reference. The
// A-pillar and roof share one run of control points. The tail spoiler has its
// own break in slope, and the shoulders retain their visible cross-section crease.
export const LI_I9_COWL_Z = -1.435;
export const LI_I9_HEADER_Z = -.348;
export const LI_I9_REAR_HEADER_Z = 2.155;
export const LI_I9_HATCH_GLASS_Z = 2.430;
export const LI_I9_B_PILLAR_Z = .082;

const FLANK: readonly BodyStation[] = [
  [-2.6045, .759, .767, .834], [-2.35, .896, .845, .923], [-2.02, 1.002, .899, .961],
  [-1.61, 1.071, .920, .985], [LI_I9_COWL_Z, 1.100, .919, .976], [-.94, 1.112, .912, .963],
  [LI_I9_B_PILLAR_Z, 1.145, .912, .958], [1.24, 1.167, .918, .971], [1.58, 1.175, .921, .985],
  [2.07, 1.177, .905, .977], [LI_I9_HATCH_GLASS_Z, 1.167, .865, .930], [2.6055, 1.115, .818, .893],
];

const ROOF: readonly CanopyStation[] = [
  [LI_I9_COWL_Z, 1.100, .919, .020], [-1.18, 1.218, .884, .033], [-.78, 1.396, .824, .047],
  [LI_I9_HEADER_Z, 1.552, .778, .061], [LI_I9_B_PILLAR_Z, 1.656, .769, .066],
  [.52, 1.686, .772, .066], [.97, 1.678, .779, .062], [1.54, 1.632, .776, .057],
  [LI_I9_REAR_HEADER_Z, 1.533, .751, .052],
];

const HATCH: readonly CanopyStation[] = [
  ROOF[ROOF.length - 1]!, [2.235, 1.412, .780, .048], [LI_I9_HATCH_GLASS_Z, 1.167, .865, .027],
];

/** Monotone cubic along each station column. Zero tangent at a local extremum
 * keeps the authored height and width envelope while avoiding faceted joins. */
function profile(sections: readonly BodyStation[], z: number): readonly [number, number, number] {
  const end = sections.findIndex(section => section[0] >= z);
  const index = end < 0 ? sections.length - 2 : Math.max(0, end - 1);
  const left = sections[index]!, right = sections[index + 1]!;
  const previous = sections[index - 1], next = sections[index + 2];
  const span = right[0] - left[0], t = clamp((z - left[0]) / span, 0, 1);
  const t2 = t * t, t3 = t * t2;
  const tangent = (a: number, b: number): number => a * b > 0 ? 2 * a * b / (a + b) : 0;
  const component = (i: 1 | 2 | 3): number => {
    const slope = (right[i] - left[i]) / span;
    const m0 = previous ? tangent((left[i] - previous[i]) / (left[0] - previous[0]), slope) : slope;
    const m1 = next ? tangent(slope, (next[i] - right[i]) / (next[0] - right[0])) : slope;
    return (2 * t3 - 3 * t2 + 1) * left[i] + (t3 - 2 * t2 + t) * span * m0
      + (3 * t2 - 2 * t3) * right[i] + (t3 - t2) * span * m1;
  };
  return [component(1), component(2), component(3)];
}

export const liI9Belt = (z: number) => profile(FLANK, z);

export function liI9Top(z: number, across: number): Vector3Tuple {
  const [edgeY, halfWidth, crown] = profile(z <= LI_I9_REAR_HEADER_Z ? ROOF : HATCH, z);
  const cross = across * across;
  return [halfWidth * across, edgeY + crown * (1 - .52 * cross - .48 * cross * cross), z];
}

export function liI9Side(side: number, z: number, height: number, offset = 0): Vector3Tuple {
  const [beltY, beltHalf] = liI9Belt(z);
  const [edgeHalf, edgeY] = liI9Top(z, 1);
  return [side * (lerp(beltHalf, edgeHalf, height) + .018 * Math.sin(Math.PI * height) + offset),
    lerp(beltY, edgeY, height), z];
}

export function liI9RailLowerEdge(z: number): number {
  const glazingHeight = liI9Top(z, 1)[1] - liI9Belt(z)[0];
  const depth = lerp(.071, .042, MathUtils.smoothstep(z, -.93, -.06));
  return clamp(1 - depth / Math.max(.001, glazingHeight), 0, 1);
}

export function liI9DoorSkinAnchor(z: number): Vector3 {
  const [y, width] = liI9Belt(z);
  return new Vector3(width, y, z);
}
