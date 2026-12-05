import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceGrid } from './SurfaceVehicleGeometry';
import { vehicleGlass, vehiclePaint } from './VehicleMaterials';
import type { Vector3Tuple, VehicleVisualConfig } from './VehicleVisualConfig';

type Section = readonly [z: number, beltY: number, beltHalf: number, shoulderHalf: number];
type GlassSection = readonly [z: number, edgeY: number, edgeHalf: number, crownY: number];

// Axle-midpoint coordinates. The bumper extrema are 889 mm ahead of the
// front axle and 1011 mm behind the rear axle, per the US owner's manual.
const BODY: readonly Section[] = [
  [-2.334, .817, .788, .828], [-2.21, .850, .844, .887], [-2.02, .883, .888, .928],
  [-1.72, .910, .909, .950], [-1.445, .934, .912, .957], [-1.17, .973, .903, .954],
  [-.98, 1.005, .891, .946], [-.64, 1.013, .886, .943], [.04, 1.021, .883, .943],
  [.69, 1.034, .884, .950], [1.16, 1.052, .882, .959], [1.445, 1.060, .873, .960],
  [1.74, 1.063, .866, .954], [1.96, 1.062, .849, .939], [2.15, 1.055, .824, .915],
  [2.32, 1.025, .795, .884], [2.456, .970, .750, .851],
];
const GLASS: readonly GlassSection[] = [
  [-.98, 1.005, .891, 1.033], [-.76, 1.166, .818, 1.203],
  [-.51, 1.366, .764, 1.422], [-.27, 1.489, .722, 1.554],
  [.02, 1.549, .703, 1.613], [.35, 1.561, .696, 1.624],
  [.69, 1.549, .688, 1.613], [.99, 1.515, .678, 1.583],
  [1.22, 1.464, .664, 1.539], [1.51, 1.377, .651, 1.450],
  [1.80, 1.235, .667, 1.309], [2.08, 1.116, .724, 1.178],
  [2.24, 1.042, .810, 1.083],
];
const WINDSHIELD_END = -.27;
const ROOF_END = 1.22;
const CANOPY_LIP = .952;
const mix = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;

function sectionAt<T extends readonly number[]>(sections: readonly T[], z: number): T {
  const end = sections.findIndex(section => section[0]! >= z);
  if (end === -1) return sections[sections.length - 1]!;
  if (end === 0) return sections[0]!;
  const first = sections[end - 1]!;
  const last = sections[end]!;
  const earlier = sections[Math.max(0, end - 2)]!;
  const later = sections[Math.min(sections.length - 1, end + 1)]!;
  const length = last[0]! - first[0]!;
  const t = (z - first[0]!) / length;
  return first.map((a, index) => {
    if (index === 0) return z;
    const b = last[index]!;
    const outgoing = (b - earlier[index]!) * length / (last[0]! - earlier[0]!);
    const incoming = (later[index]! - a) * length / (later[0]! - first[0]!);
    const smooth = t * t * (3 - 2 * t);
    return clamp(mix(a, b, smooth) + t * (1 - t) * ((1 - t) * outgoing - t * incoming),
      Math.min(a, b), Math.max(a, b));
  }) as unknown as T;
}

export function teslaModelYDoorSkinAnchor(z: number): THREE.Vector3 {
  const [, beltY, beltHalf] = sectionAt(BODY, z);
  return new THREE.Vector3(beltHalf, beltY, z);
}

function canopyPoint(z: number, across: number, inset = 0): Vector3Tuple {
  const [, edge, half, crown] = sectionAt(GLASS, z);
  return [(half - inset * .36) * across, mix(crown, edge, Math.abs(across) ** 2.6) - inset, z];
}

export function teslaModelYWindshieldMirrorMount(): Vector3Tuple {
  return canopyPoint(-.478, 0, .006);
}

/** The side glass shares its upper edge with the roof. The start tangent
 * follows the crown into the painted rail before bending down to the belt. */
function greenhouseSide(side: number, z: number, height: number, inset = 0): Vector3Tuple {
  const [, edge, roofHalf, crown] = sectionAt(GLASS, z);
  const [, belt, beltHalf] = sectionAt(BODY, z);
  const t = 1 - height;
  const tangentY = Math.min(Math.max(0, edge - belt) * .90, (crown - edge) * 2.6 * .17);
  const half = mix(roofHalf, beltHalf, .22 * t + .78 * t * t);
  const y = mix(edge, belt, t * t * (3 - 2 * t)) - tangentY * t * (1 - t) ** 2;
  return [side * (half - inset), y, z];
}

export function addTeslaModelYCanopyTrim(root: THREE.Group, material: THREE.Material): void {
  const trim = [-1, 1].map(side => surfaceGrid('', 36, 4, (u, v) => {
    const z = mix(-.98, 2.23, u);
    return v < .5
      ? greenhouseSide(side, z, mix(.87, 1, 2 * v), .013)
      : canopyPoint(z, side * mix(1, .908, 2 * v - 1), .034);
  }, material));
  for (const [z, width] of [[-.958, .046], [WINDSHIELD_END, .072], [ROOF_END, .052]]) {
    trim.push(surfaceGrid('', 2, 18, (u, v) =>
      canopyPoint(z! + (u - .5) * width!, mix(-.94, .94, v), .017), material));
  }
  const lining = new THREE.Mesh(mergeGeometries(trim.map(part => part.geometry)), material);
  lining.name = 'Model Y contoured headliner and glazing seals';
  lining.receiveShadow = true;
  root.add(lining);
  trim.forEach(part => part.geometry.dispose());
}

function surfaceMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: .42, metalness: .19, side: THREE.DoubleSide });
}

export function buildTeslaModelYExterior(root: THREE.Group, config: VehicleVisualConfig): void {
  const front = BODY[0]![0];
  const rear = BODY[BODY.length - 1]![0];
  const noseCowl = GLASS[0]![0];
  const hatchGlassEnd = GLASS[GLASS.length - 1]![0];
  const paint = vehiclePaint(config.body.color, { side: THREE.DoubleSide });
  const graphite = surfaceMaterial(0x171a1e);
  const black = surfaceMaterial(0x080b0e);
  const lampLens = surfaceMaterial(0x24282e);
  const reflectedRed = surfaceMaterial(0x580d15);
  const windscreen = vehicleGlass(0x3b5160, config.windowGlass?.windshieldOpacity ?? .14);
  const roofGlass = vehicleGlass(0x18212b, .91, { depthWrite: true });
  const sideGlass = vehicleGlass(0x354852, config.windowGlass?.windowOpacity ?? .35);
  const rearGlass = vehicleGlass(0x23313c, .73);
  const wheelCenter = config.body.wheelArchCenterY ?? config.wheelRadius;
  const wheelOpeningHeight = config.wheelRadius + config.body.wheelArchClearance;
  const rockerY = .284;

  const endZ = (z: number, x: number, y: number): number => {
    const curve = (Math.abs(x) / .96) ** 3;
    const frontTurn = .38 * curve + .088 * clamp((y - .61) / .27, 0, 1) ** 2
      + .11 * clamp((.47 - y) / .22, 0, 1) ** 2;
    const rearTurn = .31 * curve + .12 * clamp((y - .68) / .38, 0, 1) ** 2
      + .095 * clamp((.48 - y) / .22, 0, 1) ** 2;
    return z + frontTurn * clamp((-1.94 - z) / .394, 0, 1) - rearTurn * clamp((z - 1.97) / .486, 0, 1);
  };
  const archAt = (z: number): number => {
    const distance = Math.abs(Math.abs(z) - config.wheelBase / 2);
    const opening = config.wheelRadius + .083;
    if (distance >= opening) return rockerY;
    // Blend the opening into the rocker without a vertical step at either end.
    return rockerY + (wheelCenter + wheelOpeningHeight - rockerY) * Math.sqrt(1 - (distance / opening) ** 2);
  };
  const flank = (side: number, z: number, y: number, offset = 0): Vector3Tuple => {
    const [, top, belt, shoulder] = sectionAt(BODY, z);
    const breakHeight = top - .126;
    const depth = clamp((y - rockerY) / (breakHeight - rockerY), 0, 1);
    const half = y < breakHeight
      ? mix(shoulder - .082, shoulder, depth ** .66) - .011 * Math.sin(Math.PI * depth) ** 2
      : mix(shoulder, belt, clamp((y - breakHeight) / (top - breakHeight), 0, 1) ** 1.35);
    const x = side * (half + offset);
    return [x, y, endZ(z, x, y)];
  };
  const add = (name: string, rows: number, columns: number, point: (a: number, b: number) => Vector3Tuple,
    material: THREE.Material, opticalKey?: string): void => {
    const mesh = surfaceGrid(name, rows, columns, point, material);
    if (material.transparent || opticalKey) mesh.castShadow = false;
    if (opticalKey) mesh.userData.lightingKey = opticalKey;
    root.add(mesh);
  };
  const deck = (name: string, z0: number, z1: number, rise0: number, rise1: number): void => {
    add(name, 26, 20, (u, v) => {
      const z = mix(z0, z1, u);
      const [, y, half] = sectionAt(BODY, z);
      const across = 2 * v - 1;
      const x = across * half;
      const crown = 1 - Math.abs(across) ** 2.6;
      const style = z1 === noseCowl ? .018 * Math.sin(Math.PI * u) * (1 - across ** 4) : 0;
      const surfaceY = y + mix(rise0, rise1, u) * crown + style;
      return [x, surfaceY, endZ(z, x, surfaceY)];
    }, paint);
  };
  deck('Model Y low clamshell hood', front, noseCowl, 0, .028);
  deck('Model Y liftgate upper painted panel', hatchGlassEnd, rear, .041, 0);

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    add(label + ' Model Y sculpted door and fender skin', 112, 8, (u, v) => {
      const z = mix(front, rear, u);
      const bottom = archAt(z);
      return flank(side, z, mix(bottom + .026, sectionAt(BODY, z)[1], side < 0 ? v : 1 - v));
    }, paint);
    add(label + ' Model Y black arch and rocker trim', 112, 2, (u, v) => {
      const z = mix(front, rear, u);
      return flank(side, z, archAt(z) + v * .026, .002);
    }, graphite);
    for (const axle of [-config.wheelBase / 2, config.wheelBase / 2]) {
      const halfOpening = config.wheelRadius + .083;
      add(label + ' Model Y recessed wheelhouse', 34, 2, (u, v) => {
        const z = axle + halfOpening * (2 * u - 1);
        const [x, y, zEnd] = flank(side, z, archAt(z));
        return [x - side * v * .242, y - v * .012, zEnd];
      }, black);
      add(label + ' Model Y wheelhouse inner closure', 24, 1, (u, v) => {
        const z = axle + halfOpening * (2 * u - 1);
        const top = archAt(z) - .010;
        return [side * .66, mix(rockerY - .096, top, v), z];
      }, black);
    }
    for (const shutZ of [-.83, .43, 1.49]) {
      add(label + ' Model Y door shut line', 10, 1, (u, v) => {
        const z = shutZ + .04 * u + .005 * v;
        const top = sectionAt(BODY, z)[1];
        return flank(side, z, mix(top - .020, archAt(z) + .037, u), .003);
      }, graphite);
    }
    for (const handleZ of [.20, 1.25]) {
      add(label + ' Model Y flush door pull', 2, 8, (u, v) => {
        const z = handleZ + (v - .5) * .138;
        return flank(side, z, sectionAt(BODY, z)[1] - .103 + (u - .5) * .018, .005);
      }, black);
    }
  }

  for (const [name, z0, z1, material] of [
    ['Model Y raked windshield', noseCowl, WINDSHIELD_END, windscreen],
    ['Model Y panoramic roof glass', WINDSHIELD_END, ROOF_END, roofGlass],
    ['Model Y sloping liftgate glass', ROOF_END, hatchGlassEnd, rearGlass],
  ] as const) {
    add(name, 24, 20, (u, v) => canopyPoint(mix(z0, z1, u), mix(-CANOPY_LIP, CANOPY_LIP, v)), material);
  }
  for (const [name, z] of [['Windshield', WINDSHIELD_END], ['Liftgate', ROOF_END]] as const) {
    add(`Model Y ${name} ceramic glass border`, 3, 20, (u, v) =>
      canopyPoint(z + mix(-.026, .022, u), mix(-CANOPY_LIP, CANOPY_LIP, v), -.0015), black);
  }
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    const boundaries = [
      [noseCowl, noseCowl], [-.83, -.79], [.403, .318], [.460, .377],
      [1.48, 1.25], [1.53, 1.32], [2.04, 1.94], [hatchGlassEnd, hatchGlassEnd],
    ] as const;
    const panels = [
      ['A-pillar sail', paint], ['front side window', sideGlass], ['B-pillar', black],
      ['rear side window', sideGlass], ['rear window divider', black],
      ['quarter window', rearGlass], ['rear sail', paint],
    ] as const;
    panels.forEach(([name, material], index) => {
      const [a, aTop] = boundaries[index]!;
      const [b, bTop] = boundaries[index + 1]!;
      const widthSteps = Math.max(2, Math.ceil((b - a) * 16));
      add(`${label} Model Y ${name}`, 10, widthSteps, (u, v) => {
        const h = mix(.065, .89, u);
        return greenhouseSide(side, mix(mix(a, aTop, h), mix(b, bTop, h), v), h);
      }, material);
    });
    add(label + ' Model Y black belt molding', 54, 2,
      (u, v) => greenhouseSide(side, mix(noseCowl, hatchGlassEnd, u), v * .067), black);
    add(label + ' Model Y continuous painted canopy rail', 64, 6, (u, v) => {
      const z = mix(noseCowl, hatchGlassEnd, u);
      return v <= .5 ? canopyPoint(z, side * mix(CANOPY_LIP, 1, v * 2))
        : greenhouseSide(side, z, mix(1, .889, v * 2 - 1));
    }, paint);
  }

  const fascia = (facing: number, x: number, y: number, offset = 0): Vector3Tuple =>
    [x, y, endZ(facing < 0 ? front : rear, x, y) + facing * offset];
  for (const facing of [-1, 1]) {
    const z = facing < 0 ? front : rear;
    const top = sectionAt(BODY, z)[1];
    add(facing < 0 ? 'Model Y closed front fascia' : 'Model Y tailgate and bumper', 14, 36, (u, v) => {
      const y = mix(rockerY, top, u);
      const half = Math.abs(flank(1, z, y)[0]);
      return fascia(facing, (2 * v - 1) * half, y);
    }, paint);
  }
  const faceStrip = (name: string, facing: number, x0: number, x1: number, y: number, height: number,
    material: THREE.Material, key?: string, slope = 0, offset = .004): void => {
    add(name, Math.max(1, Math.ceil(height * 55)), Math.max(6, Math.ceil((x1 - x0) * 22)), (u, v) => {
      const x = mix(facing > 0 ? x1 : x0, facing > 0 ? x0 : x1, v);
      return fascia(facing, x, y + height * (u - .5) + slope * Math.abs(x), offset);
    }, material, key);
  };
  faceStrip('Model Y front light bar smoked backing', -1, -.781, .781, .791, .025, lampLens, undefined, -.027);
  faceStrip('Model Y front light bar centre', -1, -.403, .403, .791, .009, lampLens, 'position', -.027, .006);
  faceStrip('Model Y lower air intake', -1, -.57, .57, .381, .098, graphite);
  for (const y of [.354, .379, .404]) {
    faceStrip('Model Y intake vane', -1, -.54, .54, y, .007, black, undefined, 0, .007);
  }
  faceStrip('Model Y rear indirect light applique', 1, -.755, .755, .905, .055, lampLens, undefined, -.025);
  faceStrip('Model Y cross-car reflected tail lamp', 1, -.735, .735, .901, .024, reflectedRed, 'tail', -.025, .007);
  faceStrip('Model Y rear diffuser', 1, -.773, .773, .341, .121, graphite);
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    const turn = side < 0 ? 'left' : 'right';
    const strip = (name: string, facing: number, inner: number, outer: number, y: number,
      height: number, key?: string, slope = 0, offset = .004): void =>
      faceStrip(label + ' Model Y ' + name, facing, Math.min(side * inner, side * outer),
        Math.max(side * inner, side * outer), y, height, lampLens, key, slope, offset);
    strip('front light bar wing', -1, .414, .77, .791, .011, 'position', -.027, .007);
    strip('front indicator', -1, .59, .76, .758, .014, turn, -.027);
    strip('lower headlamp housing', -1, .525, .792, .634, .060, undefined, -.060);
    strip('split headlamp projector', -1, .570, .742, .637, .026, 'head', -.060, .008);
    strip('front outer aero duct', -1, .687, .76, .446, .132);
    strip('brake segment', 1, .44, .74, .925, .013, 'brake', -.025, .009);
    strip('rear turn signal', 1, .565, .74, .843, .015, turn, -.025);
    strip('reverse lamp', 1, .40, .57, .784, .019, 'reverse', -.025);
    strip('rear bumper reflector', 1, .57, .74, .442, .014);
  }
  add('Model Y high mounted stop lamp', 1, 12, (u, v) =>
    [mix(-.205, .205, v), 1.501 + .015 * u, 1.314 - .030 * u], reflectedRed, 'brake');
  add('Model Y subtle integrated liftgate lip', 4, 24, (u, v) => {
    const x = mix(-.764, .764, v);
    const z = mix(2.252, 2.361, u);
    const [, deckY, half] = sectionAt(BODY, z);
    const rise = .041 * (rear - z) / (rear - hatchGlassEnd);
    const y = deckY + rise * (1 - Math.abs(x / half) ** 2.6);
    return [x, y + .004 + .015 * Math.sin(Math.PI * u), endZ(z, x, y)];
  }, graphite);

  for (const [name, material] of [
    ['Model Y black seals, pillars and wheelhouse trim', black],
    ['Model Y rocker, intake and liftgate trim', graphite],
    ['Model Y static optical housings', lampLens],
  ] as const) {
    const parts = root.children.filter((object): object is THREE.Mesh =>
      object instanceof THREE.Mesh && object.material === material && !object.userData.lightingKey);
    const trim = new THREE.Mesh(mergeGeometries(parts.map(part => part.geometry)), material);
    trim.name = name;
    trim.castShadow = trim.receiveShadow = true;
    root.remove(...parts);
    root.add(trim);
    parts.forEach(part => part.geometry.dispose());
  }

  const underfloor = new THREE.Mesh(new THREE.BoxGeometry(1.61, .050, 2.48), black);
  underfloor.name = 'Model Y flat battery undertray';
  underfloor.position.y = config.body.groundClearance + .025;
  underfloor.castShadow = underfloor.receiveShadow = true;
  root.add(underfloor);
}
