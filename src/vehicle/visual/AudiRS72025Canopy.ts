import * as T from 'three';
import { surfaceGrid, surfaceRounded } from './SurfaceVehicleGeometry';
import type { Vector3Tuple as Point, VehicleVisualConfig } from './VehicleVisualConfig';

// The roof, front and rear glass, and the side apertures share these sections.
// Each row describes the centre crown (z, y, half-width) and edge sweep (drop, setback).
// Calibrated to the sweeping C8 RS 7 Sportback fastback silhouette (height 1.424 m).
const sections = [
  [-.980, .912, .838, .020, .030], [-.745, 1.074, .784, .024, .028],
  [-.510, 1.236, .732, .027, .027], [-.275, 1.394, .684, .029, .025],
  [ .055, 1.424, .674, .029, .018], [ .450, 1.410, .668, .029, .012],
  [ .840, 1.356, .666, .029, .018], [1.160, 1.280, .674, .029, .022],
  [1.510, 1.152, .720, .028, .026], [1.855, 1.022, .784, .025, .028],
  [2.185, .914, .856, .020, .026],
] as const;
const frontHeader = .30;
const rearHeader = .68;
const quarterTip = .915;
const outline = new T.CatmullRomCurve3(sections.map(([z, y, x]) => new T.Vector3(x, y, z)), false, 'catmullrom', .44);
const sweep = new T.CatmullRomCurve3(sections.map(([, , , drop, back], i) => new T.Vector3(i, drop, back)), false, 'catmullrom', .44);
const mix = T.MathUtils.lerp;
const smooth = T.MathUtils.smoothstep;

function curvedShellPoint(u: number, x: number): Point {
  const crown = outline.getPoint(u);
  const edge = sweep.getPoint(u);
  return [crown.x * x, crown.y - edge.y * Math.abs(x) ** 2.4, crown.z + edge.z * x * x];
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

export function rs7CanopyPoint(u: number, x: number): Point {
  return frontAlignedPoint(u, t => curvedShellPoint(t, x));
}

export function rs7WindshieldBase(across: number): Point { return rs7CanopyPoint(0, across); }

function curvedRailPoint(u: number, v: number, side: number): Point {
  const [x, y, z] = curvedShellPoint(u, side);
  // Gradual widening ahead of the mirror and sculpted C-pillar blending cleanly into the rear haunch.
  const a = 1 - smooth(u, .10, frontHeader + .04);
  const cMid = smooth(u, rearHeader - .05, .86) * (1 - .42 * smooth(u, .88, 1));
  const cTail = smooth(u, .84, 1);
  const roll = smooth(v, 0, 1);
  return [
    x + side * v * (.036 + a * .016 + cMid * .068 + cTail * .016),
    y - (.032 + a * .008 + cMid * .018 * (1 - .7 * cTail)) * (.28 * v + .72 * roll),
    z - a * .026 * v - cMid * .058 * v * (1 - .75 * cTail),
  ];
}

function railPoint(u: number, v: number, side: number): Point {
  return frontAlignedPoint(u, t => curvedRailPoint(t, v, side));
}

export function rs7InnerPillar(u: number, v: number, side: number): Point {
  const [x, y, z] = railPoint(u * frontHeader, v, side);
  return [x - side * (.011 + .007 * Math.sin(Math.PI * v)), y - .013, z + .011];
}

export function rs7InteriorRail(u: number, v: number, side: number): Point {
  const [x, y, z] = railPoint(u, v, side);
  return [x - side * (.011 + .007 * Math.sin(Math.PI * v)), y - .013, z + .011];
}

function beltPoint(u: number, side: number): Point {
  const [x, y, z] = railPoint(u, 1, side);
  const aperture = smooth(u, 0, .14) * (1 - smooth(u, .69, quarterTip));
  // Subtle Audi Sportback upward beltline kick toward the sharp rear quarter DLO tip.
  const beltY = .888 + .026 * smooth(u, .38, .84) + .018 * smooth(u, .74, quarterTip);
  const beltX = (.884 + .034 * smooth(u, .42, .80)) * side;
  return [mix(x, beltX, aperture), mix(y, beltY, aperture), z + .052 * aperture];
}

export function rs7SideWindowPoint(u: number, v: number, side: number): Point {
  const top = railPoint(u, 1, side);
  const bottom = beltPoint(u, side);
  return [mix(bottom[0], top[0], v) + side * .011 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u),
    mix(bottom[1], top[1], v), mix(bottom[2], top[2], v)];
}

export function buildAudiRS72025Canopy(root: T.Group, _config: VehicleVisualConfig, materials: {
  paint: T.Material; shadowline: T.Material; glass: T.Material; windshield: T.Material;
}, shoulder: (u: number, side: number) => Point): void {
  const fields = [
    { name: 'RS7 bowed laminated windshield', start: 0, end: frontHeader, rows: 12, material: materials.windshield },
    { name: 'RS7 continuous Sportback roof', start: frontHeader, end: rearHeader, rows: 22, material: materials.paint },
    { name: 'RS7 swept rear glass', start: rearHeader, end: 1, rows: 14, material: materials.glass },
  ];
  for (const field of fields) root.add(surfaceGrid(field.name, field.rows, 20,
    (u, v) => rs7CanopyPoint(mix(field.start, field.end, u), v * 2 - 1), field.material));
  const glossPillar = new T.MeshPhysicalMaterial({ color: 0x0d1014, roughness: .18, metalness: .22, clearcoat: .7, side: T.DoubleSide });
  for (const side of [-1, 1]) {
    root.add(surfaceGrid('RS7 continuous A-pillar, roof rail and C-pillar skin', 52, 4,
      (u, v) => railPoint(u, v, side), materials.paint));
    root.add(surfaceGrid('RS7 upper Shadowline glazing seal', 38, 2,
      (u, v) => rs7SideWindowPoint(quarterTip * u, mix(.978, 1, v), side), materials.shadowline));
    root.add(surfaceGrid('RS7 flush lower Shadowline glazing seal', 38, 2,
      (u, v) => rs7SideWindowPoint(quarterTip * u, mix(0, .016, v), side), materials.shadowline));
    for (const [start, end, name] of [[0, .464, 'front door'], [.482, .752, 'rear door'], [.765, quarterTip, 'rear quarter']] as const) {
      root.add(surfaceGrid(`RS7 flush ${name} glazing`, 22, 8,
        (u, v) => rs7SideWindowPoint(mix(start, end, side > 0 ? 1 - u : u), mix(.016, .978, v), side), materials.glass));
    }
    for (const [start, end, name] of [[.464, .482, 'B'], [.752, .765, 'rear division']] as const) {
      root.add(surfaceGrid(`RS7 flush ${name}-pillar applique`, 6, 3,
        (u, v) => rs7SideWindowPoint(mix(start, end, u), v, side), glossPillar));
    }
    root.add(surfaceGrid('RS7 rising side-window shoulder return', 46, 4, (u, v) => {
      const b = beltPoint(u, side);
      const a = shoulder(b[2], side);
      const crown = Math.sin(Math.PI * v) * Math.sin(Math.PI * u) * .010;
      return [mix(a[0], b[0], v), mix(a[1], b[1], v) + crown, mix(a[2], b[2], v)];
    }, materials.paint));
  }
  const panoramic = new T.MeshPhysicalMaterial({ color: 0x0d131a, roughness: .14, metalness: .22, clearcoat: .85, side: T.DoubleSide });
  root.add(surfaceGrid('RS7 flush panoramic roof panel', 14, 14, (u, v) => {
    const p = rs7CanopyPoint(mix(.32, .60, u), (v * 2 - 1) * .86);
    return [p[0], p[1] + .002, p[2]];
  }, panoramic));
  // Sleek body-colour shark-fin roof antenna perched just ahead of the rear glass header.
  const fin = surfaceRounded('RS7 roof shark-fin antenna', [.026, .042, .125], [0, 1.356, .89], materials.paint, .009, 3);
  fin.rotation.x = -.16;
  root.add(fin);
  // The inner headliner remains aligned with the lower surface of the actual cap.
  const headliner = new T.MeshStandardMaterial({ color: 0x101216, roughness: .96, side: T.DoubleSide });
  root.add(surfaceGrid('RS7 formed anthracite headliner', 12, 10, (u, v) => {
    const [x, y, z] = rs7CanopyPoint(mix(frontHeader, rearHeader, u), (v * 2 - 1) * .955);
    return [x, y - .014, z];
  }, headliner));
}
