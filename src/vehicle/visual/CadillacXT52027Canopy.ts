import * as T from 'three';
import { surfaceGrid } from './SurfaceVehicleGeometry';
import type { Vector3Tuple as Point } from './VehicleVisualConfig';

const mix = T.MathUtils.lerp;
const sides = [-1, 1] as const;
type Side = typeof sides[number];
type Section = readonly [z: number, value: number];

/** Monotonic section interpolation keeps the shoulder and roof highlights continuous. */
export function sampleXT5Section(sections: readonly Section[], z: number): number {
  const last = sections.length - 1;
  if (z <= sections[0]![0]) return sections[0]![1];
  if (z >= sections[last]![0]) return sections[last]![1];
  const right = sections.findIndex(section => z <= section[0]);
  const [a, y0] = sections[right - 1]!, [b, y1] = sections[right]!;
  const step = b - a, slope = (y1 - y0) / step;
  const [previousZ, previousY] = sections[Math.max(0, right - 2)]!;
  const [nextZ, nextY] = sections[Math.min(last, right + 1)]!;
  const tangent = (other: number) => slope * other > 0 ? 2 * slope * other / (slope + other) : 0;
  const start = right > 1 ? tangent((y0 - previousY) / (a - previousZ)) : slope;
  const end = right < last ? tangent((nextY - y1) / (nextZ - b)) : slope;
  const t = (z - a) / step, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * step * start
    + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * step * end;
}

const beltHeight: readonly Section[] = [[-2.43, 1.006], [-1.66, 1.064], [-1.073, 1.105],
  [-.33, 1.117], [.62, 1.137], [1.41, 1.168], [1.94, 1.180], [2.47, 1.115]];
const beltWidth: readonly Section[] = [[-2.43, .850], [-1.55, .917], [-1.073, .902],
  [-.50, .885], [.48, .879], [1.46, .915], [1.98, .895], [2.47, .821]];

export const xt5BeltY = (z: number): number => sampleXT5Section(beltHeight, z);
export const xt5BeltX = (z: number): number => sampleXT5Section(beltWidth, z);

const frontBase = -1.073, rearBase = 2.200, frontHeader = -.505, rearHeader = 1.895;
const roofWidth: readonly Section[] = [[frontHeader, .720], [-.21, .752], [.30, .765], [1.15, .759], [1.62, .734], [rearHeader, .680]];
const roofCrown: readonly Section[] = [[frontHeader, 1.596], [-.20, 1.646], [.25, 1.670], [.85, 1.668], [1.45, 1.637], [rearHeader, 1.583]];

function roofAt(z: number, across: number): Point {
  return [sampleXT5Section(roofWidth, z) * across,
    sampleXT5Section(roofCrown, z) - .047 * Math.abs(across) ** 2.7,
    z + .026 * across * across];
}

function pane(u: number, h: number, side: Side): Point {
  const lowerZ = mix(frontBase, rearBase, u), upperZ = mix(frontHeader, rearHeader, u);
  const [ex, ey, ez] = roofAt(upperZ, side);
  const rearInset = T.MathUtils.smoothstep(u, .78, 1);
  const x = xt5BeltX(lowerZ) - .078 * rearInset;
  const y = mix(xt5BeltY(lowerZ), 1.151, rearInset);
  const shoulder = Math.sin(Math.PI * h);
  return [mix(side * x, ex, h) + side * .013 * shoulder,
    mix(y, ey, h) + .015 * shoulder,
    mix(lowerZ, ez, h) - .036 * shoulder * (1 - u)];
}

/** Keep the dashboard and hood contiguous with the bowed lower windshield. */
export function xt5WindshieldBase(across: number): Point {
  const crown = 1 - across * across;
  return [xt5BeltX(frontBase) * across, xt5BeltY(frontBase) + .025 * crown, frontBase - .060 * crown];
}

export function xt5HatchGlassBase(across: number): Point {
  return [(xt5BeltX(rearBase) - .078) * across, 1.151, rearBase + .036 * (1 - across * across)];
}

export function buildXT5InteriorAPillars(root: T.Group, lining: T.Material, trim: T.Material): void {
  for (const side of sides) {
    root.add(surfaceGrid('XT5 swept fabric A-pillar liner', 16, 6, (u, v) => {
      const [x, y, z] = pane(.006 + v * mix(.038, .023, u), u, side);
      const round = .019 + .010 * Math.sin(Math.PI * v);
      return [x - side * round, y - .010 * v, z + .017 + .010 * v];
    }, lining));
    root.add(surfaceGrid('XT5 windshield interior rubber reveal', 16, 2, (u, v) => {
      const [x, y, z] = pane(.005, u, side);
      return [x - side * mix(.007, .022, v), y - .006 * v, z + .009 * v];
    }, trim));
  }
}

export function buildXT5Canopy(root: T.Group, m: {
  paint: T.Material; glass: T.Material; privacy: T.Material; windshield: T.Material; black: T.Material; roofGlass: T.Material;
}): void {
  for (const front of [true, false]) {
    root.add(surfaceGrid(front ? 'XT5 curved laminated windshield' : 'XT5 swept privacy hatch glass', 18, 24, (u, v) => {
      const a = v * 2 - 1, bow = 1 - a * a;
      const [x, y, z] = pane(front ? 0 : 1, u, 1);
      const startBowY = front ? .025 : .004;
      const startBowZ = front ? -.060 : .036;
      return [a * x, y + mix(startBowY, .047, u) * bow,
        z + mix(startBowZ, -.026, u) * bow];
    }, front ? m.windshield : m.privacy));
  }
  const roofSections = [
    ['XT5 painted leading roof header', frontHeader, -.255, m.paint],
    ['XT5 inset panoramic glass', -.255, 1.532, m.roofGlass],
    ['XT5 painted roof trailing header', 1.532, rearHeader, m.paint],
  ] as const;
  for (const [name, start, end, material] of roofSections) {
    root.add(surfaceGrid(name, 20, 14, (u, v) => roofAt(mix(start, end, u), (v * 2 - 1) * .87), material));
  }
  for (const side of sides) {
    root.add(surfaceGrid('XT5 continuous painted roof shoulder', 44, 6, (u, v) => {
      const z = mix(frontHeader, rearHeader, u);
      const [x, y, zw] = roofAt(z, side * mix(.87, 1, v));
      return [x, y, zw];
    }, m.paint));
    const aperture = (left: (h: number) => number, right: (h: number) => number, bottom: number, top: number,
      u: number, v: number): Point => {
      const h = mix(bottom, top, v);
      return pane(mix(left(h), right(h), u), h, side);
    };
    const a = (h: number) => mix(.037, .034, h), b = (h: number) => mix(.390, .356, h);
    const c = (h: number) => mix(.700, .702, h), d = (h: number) => mix(.906, .856, h);
    const pillars = [
      ['XT5 moulded A-pillar', () => 0, a, m.paint],
      ['XT5 black B-pillar applique', (h: number) => b(h) - .012, (h: number) => b(h) + .012, m.black],
      ['XT5 black C-pillar window divider', (h: number) => c(h) - .009, (h: number) => c(h) + .009, m.black],
      ['XT5 shaped rear quarter pillar', d, () => 1, m.paint],
    ] as const;
    for (const [name, low, high, material] of pillars) {
      root.add(surfaceGrid(name, 5, 16, (u, v) => {
        const [x, y, z] = aperture(low, high, 0, 1, u, v);
        const highlight = .009 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        return [x + side * highlight, y, z];
      }, material));
    }
    const windows = [
      ['XT5 front door side glass', a, (h: number) => b(h) - .012, m.glass],
      ['XT5 rear door side glass', (h: number) => b(h) + .012, (h: number) => c(h) - .009, m.privacy],
      ['XT5 tapered quarter light', (h: number) => c(h) + .009, d, m.privacy],
    ] as const;
    for (const [name, low, high, material] of windows) {
      root.add(surfaceGrid(name, 18, 7, (u, v) => aperture(low, high, .029, .938, u, v), material),
        surfaceGrid('XT5 bonded lower glazing seal', 18, 2, (u, v) => aperture(low, high, 0, .029, u, v), m.black),
        surfaceGrid('XT5 flush upper window reveal', 18, 2, (u, v) => aperture(low, high, .938, 1, u, v), m.black));
    }
    root.add(surfaceGrid('XT5 rear quarter shoulder return', 13, 4, (u, v) => {
      const s = mix(.775, 1, u);
      const [x, y, z] = pane(s, 0, side);
      return [mix(side * xt5BeltX(z), x, v), mix(xt5BeltY(z), y, v), z];
    }, m.paint));
    root.add(surfaceGrid('XT5 low-profile moulded luggage rail', 25, 6, (u, v) => {
      const z = mix(-.284, 1.743, u), a = (v * 2 - 1);
      const [x, y, railZ] = roofAt(z, side * (.88 + .018 * a));
      const cap = Math.sin(Math.PI * u) ** .62;
      return [x, y + .048 * cap * (1 - .62 * Math.abs(a) ** 2.7), railZ];
    }, m.black));
  }
}
