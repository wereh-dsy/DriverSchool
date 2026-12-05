import * as T from 'three';
import { surfaceGrid } from './SurfaceVehicleGeometry';
import type { Vector3Tuple as Point, VehicleVisualConfig } from './VehicleVisualConfig';

// The roof, front and rear glass, and the side apertures share these sections.
// Each row describes the centre crown and the tighter, swept shoulder at the edge.
const sections = [
  [-.970, .876, .748, .028, .068],
  [-.755, 1.027, .724, .039, .059],
  [-.523, 1.200, .676, .047, .042],
  [-.296, 1.342, .632, .049, .033],
  [-.102, 1.388, .621, .049, .022],
  [ .164, 1.398, .615, .048, .012],
  [ .414, 1.380, .607, .048, .014],
  [ .695, 1.334, .596, .047, .022],
  [ .956, 1.252, .603, .045, .034],
  [1.222, 1.142, .637, .047, .048],
  [1.515, 1.018, .674, .043, .044],
  [1.789, .943, .706, .024, .035],
] as const;
const frontHeader = 3.16 / 11;
const rearHeader = 7.18 / 11;
const quarterTip = .868;
const outline = new T.CatmullRomCurve3(sections.map(([z, y, x]) => new T.Vector3(x, y, z)), false, 'catmullrom', .43);
const sweep = new T.CatmullRomCurve3(sections.map(([, , , drop, back], i) => new T.Vector3(i, drop, back)), false, 'catmullrom', .43);
const mix = T.MathUtils.lerp;
const smooth = T.MathUtils.smoothstep;

function curvedShellPoint(u: number, x: number): Point {
  const crown = outline.getPoint(u);
  const edge = sweep.getPoint(u);
  return [crown.x * x, crown.y - edge.y * Math.abs(x) ** 2.5, crown.z + edge.z * x * x];
}

/** A structural A-pillar has a straight rake, with only its header end rolling into the roof.
 * Apply the same correction to the windscreen, rail and cabin cover, preserving their shared seams. */
function frontAlignedPoint(u: number, sample: (u: number) => Point): Point {
  if (u >= frontHeader) return sample(u);
  const a = sample(0), b = sample(frontHeader), t = u / frontHeader;
  const join = .80;
  if (t <= join) return a.map((value, i) => mix(value, b[i]!, t)) as unknown as Point;
  const s = (t - join) / (1 - join), span = frontHeader * (1 - join), epsilon = .0001;
  const after = sample(frontHeader + epsilon);
  const h00 = 2 * s ** 3 - 3 * s ** 2 + 1, h10 = s ** 3 - 2 * s ** 2 + s;
  const h01 = -2 * s ** 3 + 3 * s ** 2, h11 = s ** 3 - s ** 2;
  return a.map((value, i) => h00 * mix(value, b[i]!, join) + h10 * (b[i]! - value) * (1 - join) +
    h01 * b[i]! + h11 * (after[i]! - b[i]!) / epsilon * span) as unknown as Point;
}

function shellPoint(u: number, x: number): Point {
  return frontAlignedPoint(u, t => curvedShellPoint(t, x));
}

export function bmwM4WindshieldBase(across: number): Point { return shellPoint(0, across); }

function curvedRailPoint(u: number, v: number, side: number): Point {
  const [x, y, z] = curvedShellPoint(u, side);
  // Gradual widening ahead of the mirror and through the C-pillar haunch.
  const a = 1 - smooth(u, .10, frontHeader + .04);
  const c = smooth(u, rearHeader - .045, .96);
  const roll = smooth(v, 0, 1);
  return [x + side * v * (.034 + a * .027 + c * .120),
    y - (.041 + a * .016 + c * .018) * (.27 * v + .73 * roll),
    z - a * .028 * v - c * .079 * v];
}

function railPoint(u: number, v: number, side: number): Point {
  return frontAlignedPoint(u, t => curvedRailPoint(t, v, side));
}

export function bmwM4InnerPillar(u: number, v: number, side: number): Point {
  const [x, y, z] = railPoint(u * frontHeader, v, side);
  return [x - side * (.011 + .007 * Math.sin(Math.PI * v)), y - .013, z + .011];
}

function beltPoint(u: number, side: number): Point {
  const [x, y, z] = railPoint(u, 1, side);
  const aperture = smooth(u, 0, .155) * (1 - smooth(u, .73, quarterTip));
  const beltY = .846 + .049 * smooth(u, .44, .88);
  const beltX = (.790 + .038 * smooth(u, .43, .79)) * side;
  return [mix(x, beltX, aperture), mix(y, beltY, aperture), z + .061 * aperture];
}

function sidePoint(u: number, v: number, side: number): Point {
  const top = railPoint(u, 1, side);
  const bottom = beltPoint(u, side);
  return [mix(bottom[0], top[0], v) + side * .010 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u),
    mix(bottom[1], top[1], v), mix(bottom[2], top[2], v)];
}

export function buildBMWM42026Canopy(root: T.Group, config: VehicleVisualConfig, materials: {
  paint: T.Material; carbon: T.Material; shadowline: T.Material; glass: T.Material; windshield: T.Material;
}, shoulder: (u: number, side: number) => Point): void {
  const fields = [
    { name: 'M4 bowed laminated windshield', start: 0, end: frontHeader, rows: 12, material: materials.windshield },
    { name: 'M4 crowned CFRP roof', start: frontHeader, end: rearHeader, rows: 20, material: materials.carbon },
    { name: 'M4 swept rear glass', start: rearHeader, end: 1, rows: 12, material: materials.glass },
  ];
  for (const field of fields) root.add(surfaceGrid(field.name, field.rows, 20,
    (u, v) => shellPoint(mix(field.start, field.end, u), v * 2 - 1), field.material));
  for (const side of [-1, 1]) {
    root.add(surfaceGrid('M4 continuous A-pillar, roof rail and C-pillar skin', 49, 4,
      (u, v) => railPoint(u, v, side), materials.paint));
    root.add(surfaceGrid('M4 upper Shadowline glazing seal', 38, 2,
      (u, v) => sidePoint(quarterTip * u, mix(.958, 1, v), side), materials.shadowline));
    root.add(surfaceGrid('M4 flush lower Shadowline glazing seal', 38, 2,
      (u, v) => sidePoint(quarterTip * u, mix(0, .040, v), side), materials.shadowline));
    const bPillar = (v: number): number => .625 + .018 * v;
    const door = (u: number, v: number): Point => sidePoint(mix(0, bPillar(v) - .012, u), mix(.04, .958, v), side);
    const quarter = (u: number, v: number): Point => sidePoint(mix(bPillar(v) + .013, quarterTip, u), mix(.04, .958, v), side);
    root.add(surfaceGrid('M4 frameless coupe door glass', 24, 5,
      (u, v) => door(side > 0 ? 1 - u : u, v), materials.glass));
    root.add(surfaceGrid('M4 distinct rear quarter glass', 20, 5,
      (u, v) => quarter(side > 0 ? 1 - u : u, v), materials.glass));
    root.add(surfaceGrid('M4 flush B-pillar applique', 9, 2, (u, v) => {
      const height = mix(.027, .975, u);
      const [x, y, z] = sidePoint(bPillar(u) + mix(-.013, .014, v), height, side);
      return [x + side * .0019, y, z];
    }, materials.shadowline));
    root.add(surfaceGrid('M4 rising side-window shoulder return', 44, 4, (u, v) => {
      const a = shoulder(u, side);
      const b = beltPoint(u, side);
      const crown = Math.sin(Math.PI * v) * Math.sin(Math.PI * u) * .012;
      return [mix(a[0], b[0], v), mix(a[1], b[1], v) + crown, mix(a[2], b[2], v)];
    }, materials.paint));
  }
  // The inner headliner remains aligned with the lower surface of the actual cap.
  const headliner = new T.MeshStandardMaterial({ color: config.body.trimColor, roughness: .96, side: T.DoubleSide });
  root.add(surfaceGrid('M4 formed anthracite headliner', 12, 10, (u, v) => {
    const [x, y, z] = shellPoint(mix(frontHeader, rearHeader, u), (v * 2 - 1) * .955);
    return [x, y - .014, z];
  }, headliner));
}
