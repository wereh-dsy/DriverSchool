import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import { mesh, path } from './BMW530Geometry';
import { surfaceGrid, surfaceRounded } from './SurfaceVehicleGeometry';
import { tyreDetailTexture } from './TyreDetailTexture';
import { vehiclePaint } from './VehicleMaterials';
import { buildH9ExteriorCanopy, h9BeltHalfWidth, h9BeltHeight, H9_REAR_GLASS_Z } from './HongqiH9Canopy';
import type { Vector3Tuple as P, VehicleVisualConfig } from './VehicleVisualConfig';

const mix = T.MathUtils.lerp;
const sides = [-1, 1] as const;

// Shared by the bumper face and the last fender section at their common edge.
function bumperSection(front: boolean, height: number, across: number): readonly [number, number] {
  const low = 1 - height, crown = Math.sin(Math.PI * height);
  if (!front) return [-.043 * low ** 1.7 + .014 * crown, .101 * low ** 3 - .035 * crown];
  const corner = Math.abs(across) ** 6;
  return [-.036 * low ** 1.55 + (.021 + .028 * corner) * crown,
    .082 * low ** 3 - (.036 + .008 * corner) * crown - .015 * Math.exp(-((height - .15) ** 2) / .010) * low];
}

// Reduce lateral travel at the outer corner so the front surface turns into
// the longitudinal fender with the same tangent as well as the same edge.
function frontCornerAcross(a: number): number {
  return a + .5 * a * (1 - a * a) * T.MathUtils.smoothstep(Math.abs(a), .70, 1);
}

function light<TMesh extends T.Mesh>(mesh: TMesh, key: string): TMesh {
  mesh.userData.lightingKey = key;
  mesh.castShadow = false;
  return mesh;
}

function buildH9FrontDetails(root: T.Group, face: (across: number, height: number, proud?: number) => P,
  { dark, lens, chrome, brushed, red }: Readonly<Record<'dark' | 'lens' | 'chrome' | 'brushed' | 'red', T.Material>>): void {
  const bottomY = face(0, 0)[1];
  const faceAt = (a: number, y: number): P => face(a, (y - bottomY) / (face(a, 1)[1] - bottomY));
  // Model the visible outlines in front elevation. Only depth follows the compound bumper.
  // This projection runs while creating the static meshes, outside the driving loop.
  const onBumper = (x: number, y: number, proud: number): P => {
    let lo = 0, hi = 1;
    const lateral = Math.abs(x);
    for (let i = 0; i < 11; i++) {
      const a = (lo + hi) / 2;
      if (faceAt(a, y)[0] < lateral) lo = a;
      else hi = a;
    }
    return [x, y, faceAt((lo + hi) / 2, y)[2] - proud];
  };
  const grilleBottomWidth = .379, grilleTopWidth = .412, vaneCount = 24;
  const grilleWidth = (u: number) => mix(grilleBottomWidth, grilleTopWidth, 1 - (1 - u) ** 2.4);
  const grilleY = (u: number, a: number) => mix(.474 + .013 * a ** 10, .851 - .003 * a ** 8, u);
  const grillePoint = (u: number, a: number, proud: number): P => {
    return onBumper(a * grilleWidth(u), grilleY(u, a), proud);
  };
  const grilleStrip = (name: string, from: number, to: number, material: T.Material, offset: number) =>
    surfaceGrid(name, 3, 24, (u, v) => grillePoint(mix(from, to, u), 2 * v - 1, offset), material);
  root.add(surfaceGrid('H9 tapered dark waterfall aperture', 18, 24, (u, v) => grillePoint(u, 2 * v - 1, .006), dark),
    grilleStrip('H9 narrow bright lower grille sill', 0, .032, chrome, .014),
    grilleStrip('H9 black upper grille return', .976, 1, lens, .013));

  const vanes: T.BufferGeometry[] = [], inlays: T.BufferGeometry[] = [];
  for (let i = 0; i < vaneCount; i++) {
    const center = mix(-.394, .394, i / (vaneCount - 1));
    const edgeFraction = T.MathUtils.clamp((Math.abs(center) + .009 - grilleBottomWidth) /
      (grilleTopWidth - grilleBottomWidth), 0, 1);
    const start = 1 - (1 - edgeFraction) ** (1 / 2.4) + .019;
    vanes.push(surfaceGrid('H9 tapered waterfall rib', 12, 2, (u, v) => {
      const t = mix(start, .959, u), x = center + (v - .5) * .014;
      return onBumper(x, grilleY(t, 0), .013 + .006 * Math.sin(Math.PI * v));
    }, lens).geometry);
    for (const [from, to] of [[.037, .272], [.293, .563], [.583, .941]] as const) {
      if (to <= start + .028) continue;
      inlays.push(surfaceGrid('H9 segmented polished waterfall face', 4, 2, (u, v) => {
        const t = mix(Math.max(start + .010, from), to, u);
        const facet = u < .75 ? mix(.004, .006, u / .75) : mix(.006, .012, (u - .75) / .25);
        return onBumper(center + (v - .5) * facet, grilleY(t, 0), .020 + .003 * Math.sin(Math.PI * v));
      }, chrome).geometry);
    }
  }
  root.add(mesh('H9 waterfall ribs', mergeGeometries(vanes)!, lens),
    mesh('H9 waterfall segmented polished inserts', mergeGeometries(inlays)!, chrome));
  for (const geometry of [...vanes, ...inlays]) geometry.dispose();

  for (const sign of sides) {
    root.add(surfaceGrid('H9 formed grille-to-lamp chrome shoulder', 22, 5, (u, v) => {
      const extra = mix(.021, .097, 1 - (1 - u) ** 1.7);
      return onBumper(sign * (grilleWidth(u) + extra * v), grilleY(u, 1) + .011 * v * u ** 3,
        .009 + .008 * Math.sin(Math.PI * v) + .003 * v);
    }, chrome));

    const upperLamp = (name: string, start: number, end: number, low: number, high: number,
      offset: number, material: T.Material) => surfaceGrid(name, 2, 18, (u, v) => {
      const t = mix(start, end, sign > 0 ? v : 1 - v);
      const x = sign * mix(.501, .809, t);
      return onBumper(x, .813 + .013 * t + mix(low, high, u), offset);
    }, material);
    root.add(upperLamp('H9 straight smoked upper lamp lens', 0, 1, 0, .046, .012, lens),
      upperLamp('H9 straight upper lamp fine trim', 0, .992, .042, .046, .020, chrome),
      upperLamp('H9 straight lower lamp fine trim', .028, .968, .003, .006, .020, brushed),
      light(upperLamp('H9 upper white position blade', .057, .951, .028, .034, .023, lens), 'position'),
      light(upperLamp('H9 lower amber indicator blade', .09, .956, .013, .020, .023, lens), sign < 0 ? 'left' : 'right'));

    const pod = (t: number, u: number, proud: number): P => {
      const left = mix(.744, .749, u), right = mix(.830, .837, u);
      return onBumper(sign * mix(left, right, t), mix(.447 + .028 * t, .673, u), proud);
    };
    const podLayer = (name: string, left: number, right: number, bottom: number, top: number, offset: number, material: T.Material) =>
      surfaceGrid(name, 5, 5, (u, v) => pod(mix(left, right, sign > 0 ? v : 1 - v), mix(bottom, top, u), offset), material);
    const optic = (name: string, low: number, high: number, key: string) => light(surfaceGrid(name, 3, 5, (u, v) => {
      const x = mix(.773, .814, sign > 0 ? v : 1 - v);
      return onBumper(sign * x, mix(low, high, u), .023);
    }, lens), key);
    root.add(surfaceGrid('H9 sculpted lower corner intake', 12, 9, (u, v) => {
      const a = mix(.707 + .127 * u, .974 - .009 * u, v);
      return face(sign * a, mix(.185 + .13 * v, .705 - .024 * v, u), .006);
    }, dark), podLayer('H9 satin lower matrix-lamp surround', 0, 1, 0, 1, .015, brushed),
      podLayer('H9 smoked vertical projector bezel', .085, .915, .038, .970, .019, lens),
      optic('H9 upper matrix projector', .620, .644, 'head'),
      optic('H9 lower matrix projector', .572, .598, 'head'),
      optic('H9 amber-tinted lower fog optic', .513, .540, 'fogFront'));
  }

  root.add(surfaceGrid('H9 continuous lower bumper intake', 6, 24, (u, v) => {
    const a = 2 * v - 1, edge = a ** 4;
    return face(a * .951, mix(.090 + .018 * edge, .219 + .018 * edge, u), .012);
  }, dark));
  const louvers = [.142, .172, .200].map(y => surfaceGrid('H9 lower intake louver', 2, 18, (u, v) => {
    const a = mix(-.694, .694, v);
    return face(a, y + .009 * u, .016);
  }, lens).geometry);
  root.add(mesh('H9 formed lower intake louvers', mergeGeometries(louvers)!, lens));
  louvers.forEach(geometry => geometry.dispose());
  root.add(surfaceGrid('H9 full-width satin bumper lip', 3, 32, (u, v) => {
    const a = mix(-.98, .98, v), sweep = .050 * a ** 8;
    return face(a, mix(.108, .128, u) + sweep, .017 + .004 * Math.sin(Math.PI * u));
  }, brushed));

  const flagStem = (name: string, width: number, from: number, to: number, mat: T.Material, proud: number) =>
    surfaceGrid(name, 16, 4, (u, v) => {
      const bevel = .28 + .72 * T.MathUtils.smoothstep(u, 0, .16);
      const crest = T.MathUtils.smoothstep(u, .79, 1);
      return face((2 * v - 1) * width * bevel, mix(from, to, u), mix(proud, .011, crest) + .004 * Math.sin(Math.PI * v));
    }, mat);
  root.add(flagStem('H9 bonnet flag polished waterfall stem', .0128, .574, 1, chrome, .025),
    flagStem('H9 red bonnet flag face inlay', .006, .621, .998, red, .031));

  const plate = (name: string, halfWidth: number, low: number, high: number, material: T.Material, proud: number) =>
    surfaceGrid(name, 4, 12, (u, v) => face((2 * v - 1) * halfWidth,
      mix(low + .004 * (2 * v - 1) ** 8, high - .004 * (2 * v - 1) ** 8, u), proud), material);
  root.add(plate('H9 centered front plate mounting frame', .25, .343, .565, brushed, .030),
    plate('H9 dark front plate mounting insert', .242, .352, .555, dark, .034));
}

export function buildHongqiH9Exterior(root: T.Group, config: VehicleVisualConfig): void {
  const { dimensions: d, body, cabin } = config;
  const half = d.length / 2;
  const axle = d.wheelBase / 2, archRadius = d.wheelRadius + body.wheelArchClearance;
  const paint = vehiclePaint(body.color, { side: T.DoubleSide, roughness: .28 });
  const chrome = new T.MeshStandardMaterial({ color: 0xbac2c9, metalness: .82, roughness: .23, side: T.DoubleSide });
  const brushed = new T.MeshStandardMaterial({ color: 0x818a94, metalness: .72, roughness: .37, side: T.DoubleSide });
  const dark = new T.MeshStandardMaterial({ color: 0x101216, roughness: .64, side: T.DoubleSide });
  const lens = new T.MeshStandardMaterial({ color: 0x29303b, metalness: .30, roughness: .22, side: T.DoubleSide });
  const redLens = new T.MeshStandardMaterial({ color: 0x58131d, metalness: .18, roughness: .23, side: T.DoubleSide });
  const red = new T.MeshStandardMaterial({ color: 0xa90c22, metalness: .38, roughness: .25, side: T.DoubleSide });
  const frontEdge = -half + .205, rearEdge = half - .185;
  const windshieldZ = cabin.windshieldBottomZ, rearGlassZ = H9_REAR_GLASS_Z;
  const beltY = (z: number) => h9BeltHeight(config, z);
  const beltX = (z: number) => h9BeltHalfWidth(config, z);
  const cornerBlend = (z: number) => z < 0 ? 1 - T.MathUtils.smoothstep(z, frontEdge, frontEdge + .55)
    : T.MathUtils.smoothstep(z, rearEdge - .42, rearEdge);
  const rockerY = (z: number) => mix(body.sillY, z < 0 ? .268 : .300, cornerBlend(z));
  const sideX = (z: number, y: number) => {
    const shoulder = T.MathUtils.smoothstep(y, body.sillY, .71);
    const flare = Math.max(0, 1 - Math.abs(Math.abs(z) - axle) / .56);
    const upper = 1 - T.MathUtils.smoothstep(y, .737, beltY(z));
    const concavity = .023 * Math.exp(-((y - .49) ** 2) / .011) * (1 - flare);
    return beltX(z) - .032 * (1 - shoulder) + (.038 + .009 * flare) * Math.sin(Math.PI * shoulder / 2) * upper - concavity;
  };
  const archY = (z: number) => {
    const delta = Math.abs(z) - axle;
    return Math.abs(delta) < archRadius ? d.wheelRadius + Math.sqrt(archRadius ** 2 - delta ** 2) : rockerY(z);
  };
  // Include both vertical arch lips and sample the curved opening independently of the body grid.
  const stations = [frontEdge, frontEdge + .036, rearEdge, windshieldZ, rearGlassZ];
  for (let i = 1; i < 76; i++) stations.push(mix(frontEdge, rearEdge, i / 76));
  for (const center of [-axle, axle]) for (let i = 0; i <= 24; i++) {
    const z = center - Math.cos(i / 24 * Math.PI) * archRadius;
    stations.push(z + (i === 0 ? .0002 : i === 24 ? -.0002 : 0));
    if (i === 0 || i === 24) stations.push(z + (i === 0 ? -.0002 : .0002));
  }
  stations.sort((a, b) => a - b);
  const sidePoint = (sign: number, z: number, y: number, offset = 0): P => {
    const front = z < 0;
    const height = T.MathUtils.clamp((y - rockerY(z)) / (beltY(z) - rockerY(z)), 0, 1);
    const turn = cornerBlend(z), [widthOffset, depthOffset] = bumperSection(front, height, 1);
    const x = mix(sideX(z, y), beltX(z) + widthOffset, turn);
    return [sign * (x + offset), y, z + (front ? 1 : -1) * turn * depthOffset];
  };
  for (const sign of sides) {
    const side = surfaceGrid('H9 shoulder, sill and rolled wheel openings', stations.length - 1, 8, (u, v) => {
      const z = stations[Math.round(u * (stations.length - 1))]!;
      return sidePoint(sign, z, mix(archY(z), beltY(z), v));
    }, paint);
    side.userData.vehicleBodyPart = 'body'; root.add(side);
    const wheelhouse: T.BufferGeometry[] = [];
    for (const center of [-axle, axle]) {
      wheelhouse.push(surfaceGrid('H9 wheel arch returns', 26, 3, (u, v) => {
        const z = center - archRadius * Math.cos(Math.PI * u);
        const y = d.wheelRadius + archRadius * Math.sin(Math.PI * u);
        return sidePoint(sign, z, y, -.187 * v);
      }, dark).geometry);
      wheelhouse.push(surfaceGrid('H9 inset wheelhouse liner', 26, 3, (u, v) => {
        const z = center - archRadius * Math.cos(Math.PI * u);
        const y = mix(.220, d.wheelRadius + archRadius * Math.sin(Math.PI * u), v);
        return [sign * .713, y, z];
      }, dark).geometry);
      for (const side of [-1, 1]) wheelhouse.push(surfaceGrid('H9 wheelhouse lower end closure', 4, 3, (u, v) => {
        const z = center + side * archRadius, y = mix(rockerY(z), d.wheelRadius, u);
        return sidePoint(sign, z, y, -.183 * v);
      }, dark).geometry);
    }
    root.add(mesh('H9 paired formed wheelhouse liners', mergeGeometries(wheelhouse)!, dark));
    wheelhouse.forEach(geometry => geometry.dispose());
    for (const seam of [-.864, .278, 1.372]) {
      const lower = Math.min(beltY(seam) - .105, Math.max(body.sillY + .040, archY(seam) + .035));
      const seamPoints = [0, .38, .73, 1].map(v => {
        const z = seam + (1 - v) * (seam > 1 ? -.235 : -.027);
        return sidePoint(sign, z, mix(lower, beltY(z) - .006, v), .002);
      });
      root.add(path('H9 flush door cutline', seamPoints, .0018, dark));
    }
    for (const z of [.114, 1.188]) {
      root.add(surfaceGrid('H9 body-color flush door pull', 8, 4, (u, v) => {
        const at = z + mix(-.072, .072, u), height = .016 * Math.sin(Math.PI * u) ** .65;
        return sidePoint(sign, at, beltY(at) - .071 + (v - .5) * height,
          .0028 + .007 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u));
      }, brushed));
    }
    root.add(path('H9 chrome sill molding', [-1.065, -.55, .12, .77, 1.07].map(z => sidePoint(sign, z, .303, .004)), .006, chrome));
    root.add(surfaceGrid('H9 sculpted chrome fender spear', 14, 5, (u, v) => {
      const y = mix(.301, .602, u), width = .031 * Math.sin(Math.PI * (u * .75 + .12));
      const z = -.985 - .024 * u ** 2 + (v - .5) * 2 * width;
      return sidePoint(sign, z, y, .0029 + .0046 * Math.sin(Math.PI * v));
    }, chrome));
    root.add(path('H9 front fender flag insert', [[-1.153, .850], [-1.069, .847], [-.980, .854]].map(([z, y]) => sidePoint(sign, z!, y!, .006)), .010, chrome));
    root.add(path('H9 red fender flag lens', [[-1.131, .852], [-1.067, .850], [-1.004, .855]].map(([z, y]) => sidePoint(sign, z!, y!, .014)), .0045, red));
  }

  const frontNose = (a: number) => -half + .012 + .193 * (.37 * a ** 2 + .63 * a ** 4);
  const rearNose = (a: number) => half - .012 - .173 * Math.abs(a) ** 2.6;
  function deck(front: boolean, u: number, a: number): P {
    const endZ = front ? windshieldZ : rearGlassZ;
    const edgeZ = front ? frontEdge : rearEdge;
    const z = mix(front ? frontNose(a) : rearNose(a), endZ, u);
    const width = front ? mix(a, frontCornerAcross(a), (1 - u) ** 2) : a;
    const x = width * beltX(mix(edgeZ, endZ, u));
    const rise = front ? mix(.021, .048, T.MathUtils.smoothstep(u, 0, .70)) + .015 * Math.sin(Math.PI * u)
      : .031 + .017 * Math.sin(Math.PI * u);
    const shoulder = front ? .042 * Math.exp(-((Math.abs(a) - .79) ** 2) / .021) * (1 - a ** 6)
      * mix(1, .40, u) : 0;
    const taper = front ? 1 - (1 - u) ** 2 * T.MathUtils.smoothstep(Math.abs(a), .87, 1) : 1;
    const y = beltY(mix(edgeZ, endZ, u)) + taper * (rise * (1 - a * a) + shoulder);
    return [x, y, z];
  }
  root.add(surfaceGrid('H9 long sculpted bonnet', 24, 26, (u, v) => deck(true, u, v * 2 - 1), paint),
    surfaceGrid('H9 short fastback deck lid', 14, 24, (u, v) => deck(false, u, v * 2 - 1), paint));

  const fascia = (front: boolean, a: number, v: number, proud = 0): P => {
    const [topX, topY, topZ] = deck(front, 0, a);
    const bottomY = front ? .268 : .300;
    const across = front ? frontCornerAcross(a) : a;
    const [widthOffset, depthOffset] = bumperSection(front, v, across);
    const x = topX + across * widthOffset;
    const y = mix(bottomY, topY, v);
    const z = topZ + (front ? 1 : -1) * (depthOffset - proud);
    return [x, y, z];
  };
  const fasciaPatch = (name: string, front: boolean, left: number, right: number, low: number, high: number,
    material: T.Material, proud = .005) => {
    const min = Math.min(left, right), max = Math.max(left, right);
    return surfaceGrid(name, 5, 22, (u, v) => fascia(front, mix(min, max, front ? v : 1 - v), mix(low, high, u), proud), material);
  };
  const facePath = (name: string, front: boolean, points: readonly (readonly [number, number])[], radius: number,
    material: T.Material, proud = .013) => path(name, points.map(([a, v]) => fascia(front, a, v, proud)), radius, material);
  const frontFace = (a: number, v: number, proud = 0) => fascia(true, a, v, proud);
  root.add(surfaceGrid('H9 curved front bumper and fender shoulders', 8, 26, (u, v) => frontFace(2 * v - 1, u), paint),
    fasciaPatch('H9 rear bumper face', false, -1, 1, 0, 1, paint, 0));
  buildH9FrontDetails(root, frontFace, { dark, lens, chrome, brushed, red });
  for (const front of [true, false]) root.add(surfaceGrid('H9 curved lower bumper apron', 10, 24, (u, v) => {
    const a = 2 * v - 1, edge = Math.abs(a), tip = fascia(front, a, 0);
    return [mix(tip[0], a * .716, u), tip[1] - (.035 - edge * .015) * Math.sin(Math.PI * u / 2),
      mix(tip[2], front ? -2.017 : 2.017, u)];
  }, dark));
  for (const sign of sides) {
    const rearWing = [[.635, .812], [.826, .846], [.939, .916], [.962, .565], [.934, .487]] as const;
    root.add(facePath('H9 North Star tail upright lens', false, rearWing.map(([a, y]) => [sign * a, y]), .022, redLens),
      light(facePath('H9 North Star L-shaped tail signature', false, rearWing.map(([a, y]) => [sign * a, y]), .009, redLens, .034), 'tail'),
      light(facePath('H9 rear brake upright', false, [[sign * .903, .847], [sign * .920, .752], [sign * .921, .583]], .007, redLens, .035), 'brake'),
      light(fasciaPatch('H9 rear amber strip', false, sign * .732, sign * .872, .890, .925, lens, .015), sign < 0 ? 'left' : 'right'),
      light(fasciaPatch('H9 reversing optic', false, sign * .659, sign * .817, .696, .733, lens), 'reverse'),
      light(fasciaPatch('H9 rear fog optic', false, sign * .655, sign * .791, .240, .271, redLens, .013), 'fogRear'),
      fasciaPatch('H9 rear bumper outlet', false, sign * .588, sign * .912, .105, .208, dark),
      facePath('H9 lower rear chrome trim', false, [[sign * .569, .195], [sign * .761, .219], [sign * .912, .233]], .006, chrome));
  }
  root.add(facePath('H9 full-width red rear lightbar lens', false, [[-.887, .850], [-.48, .805], [0, .790], [.48, .805], [.887, .850]], .019, redLens),
    light(facePath('H9 through-width rear lightbar', false, [[-.887, .850], [-.48, .805], [0, .790], [.48, .805], [.887, .850]], .006, redLens, .034), 'tail'));
  root.add(fasciaPatch('H9 recessed rear plate mount', false, -.283, .283, .391, .606, dark),
    fasciaPatch('H9 rear plate surround', false, -.232, .232, .416, .579, brushed, .012),
    fasciaPatch('H9 rear dark display plate', false, -.223, .223, .429, .566, dark, .017));
  const stripe = surfaceGrid('H9 raised central red bonnet flag', 26, 2, (u, v) => {
    const a = (v - .5) * .042 * (1 - .75 * u);
    const [x, y, z] = deck(true, u * .72, a);
    return [x, y + .005 + .012 * (1 - u) ** 3, z];
  }, red);
  const flagBase = path('H9 bonnet flag polished base', [0, .12, .30, .53, .72].map(u => {
    const [x, y, z] = deck(true, u, 0);
    return [x, y + .003, z] as P;
  }), .013, chrome);
  root.add(stripe, flagBase, path('H9 bonnet flag red crest', [0, .08, .23, .43, .70].map(u => {
    const [x, y, z] = deck(true, u, 0); return [x, y + .014 + .016 * (1 - u) ** 3, z] as P;
  }), .007, red));

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 120;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#d9dbdb'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'italic bold 56px "STXingkai", "KaiTi", serif'; ctx.fillText('红 旗', 256, 30);
      ctx.font = 'bold 32px "Microsoft YaHei", sans-serif'; ctx.fillText('H9', 432, 91);
      const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace;
      const badge = mesh('H9 deck lid wordmark', new T.PlaneGeometry(.76, .183),
        new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      badge.position.set(0, .866, half - .002); badge.castShadow = false; root.add(badge);
    }
  }

  buildH9ExteriorCanopy(root, config, paint, chrome, dark, a => deck(true, 1, a), a => deck(false, 1, a));
  const aerial = surfaceRounded('H9 shark fin aerial', [.043, .032, .109], [0, 1.465, .776], paint, .014);
  aerial.rotation.x = -.20; root.add(aerial);
  const undertray = mesh('H9 undertray', new T.BoxGeometry(1.43, .082, 4.05), dark);
  undertray.position.set(0, body.groundClearance + .041, 0); root.add(undertray);
}

export function buildHongqiH9Wheels(root: T.Group, config: VehicleVisualConfig): {
  pivots: Record<VehicleWheelId, T.Group>; wheels: T.Mesh[];
} {
  const { wheelRadius: radius, wheelWidth: width } = config.dimensions;
  const rim = .254, face = width / 2 - .011;
  const alloy = new T.MeshStandardMaterial({ color: 0xb8bec6, metalness: .80, roughness: .27 });
  const barrel = new T.MeshStandardMaterial({ color: 0x292d33, metalness: .56, roughness: .42 });
  const steel = new T.MeshStandardMaterial({ color: 0x828890, metalness: .70, roughness: .38 });
  const rubber = new T.MeshStandardMaterial({ map: tyreDetailTexture(width, 0x15171a), roughness: .87 });
  const profile = [[rim, -width / 2], [.293, -width / 2], [radius - .012, -width * .41],
    [radius, -width * .27], [radius, width * .27], [radius - .012, width * .41],
    [.293, width / 2], [rim, width / 2], [rim, -width / 2]].map(([r, y]) => new T.Vector2(r, y));
  const tyre = new T.LatheGeometry(profile, 52).rotateZ(Math.PI / 2);
  const rimBarrel = new T.CylinderGeometry(rim, rim, width * .9, 44, 1, true).rotateZ(Math.PI / 2);
  const lip = new T.TorusGeometry(rim - .005, .006, 7, 48).rotateY(Math.PI / 2);
  const disc = new T.CylinderGeometry(.193, .193, .014, 38).rotateZ(Math.PI / 2);
  const hub = new T.CylinderGeometry(.060, .060, .024, 20).rotateZ(Math.PI / 2);
  const spokes = Array.from({ length: 20 }, (_, i) => {
    const angle = i * Math.PI / 10;
    const spoke = surfaceRounded('H9 alloy spoke', [.017, .210, .015], [0, 0, 0], alloy, .008, 3).geometry;
    return spoke.translate(0, .148, 0).rotateX(angle);
  });
  const wheelFace = mergeGeometries(spokes)!;
  spokes.forEach(g => g.dispose());
  const capFlag = new T.BoxGeometry(.004, .045, .008);
  const caliper = new T.BoxGeometry(.062, .088, .059);
  const emblem = new T.MeshStandardMaterial({ color: 0xa51a2a, roughness: .43 });
  const anchors = localWheelPositions(config.dimensions);
  const wheels: T.Mesh[] = [], pivots = {} as Record<VehicleWheelId, T.Group>;
  for (const id of VEHICLE_WHEEL_IDS) {
    const pivot = pivots[id] = new T.Group();
    const p = anchors[id], sign = id.endsWith('Left') ? -1 : 1;
    pivot.name = `${id} H9 wheel mount`; pivot.userData.wheelId = id;
    pivot.position.set(p.x, p.y - (config.staticBodyOffsetY ?? 0), p.z);
    const wheel = mesh('H9 245/40 R20 touring tyre', tyre, rubber);
    wheel.add(mesh('H9 inner alloy barrel', rimBarrel, barrel));
    for (const [name, geometry, material, x] of [
      ['H9 ventilated brake disc', disc, steel, .051], ['H9 machined alloy lip', lip, alloy, face],
      ['H9 business edition multi-spoke alloy', wheelFace, alloy, face - .002], ['H9 wheel center cap', hub, alloy, face + .010],
      ['H9 red wheel emblem', capFlag, emblem, face + .024],
    ] as const) {
      const part = mesh(name, geometry, material); part.position.x = sign * x; wheel.add(part);
    }
    const brake = mesh('H9 fixed brake caliper', caliper, barrel); brake.position.set(sign * .047, .052, .162);
    pivot.add(wheel, brake); root.add(pivot); wheels.push(wheel);
  }
  return { pivots, wheels };
}
