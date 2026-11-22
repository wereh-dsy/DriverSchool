import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceGrid, surfaceMesh } from './SurfaceVehicleGeometry';
import { magotanBadgeMaterial } from './MagotanB9Geometry';
import {
  createMagotanExteriorAtlas,
  createMagotanTailMask,
  setMagotanUVRegion,
} from './MagotanB9Details';
import type { MirrorSurfaceMesh } from './VehicleVisual';
import type { MirrorVisualConfig, VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

function joinMeshes(name: string, parts: T.Mesh[], material: T.Material, shadow = true): T.Mesh {
  const geometries = parts.map(part => {
    part.updateMatrix();
    let g = part.geometry.clone().applyMatrix4(part.matrix);
    if (g.index) { const idx = g; g = g.toNonIndexed(); idx.dispose(); }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    part.geometry.dispose();
    return g;
  });
  const merged = mergeGeometries(geometries, false)!;
  geometries.forEach(g => g.dispose());
  const mesh = new T.Mesh(merged, material);
  mesh.name = name;
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  return mesh;
}

function makeBox(size: P, at: P, material: T.Material, rot?: P): T.Mesh {
  const m = new T.Mesh(new T.BoxGeometry(...size), material);
  m.position.set(...at);
  if (rot) m.rotation.set(...rot);
  return m;
}

/** Ribbon whose FrontSide normal points toward `facingZ` (-1 front, +1 rear). */
function makeRibbon(name: string, pts: readonly P[], halfHeight: number, material: T.Material, facingZ: -1 | 1 = 1): T.Mesh {
  const ordered = pts.length >= 2 && (facingZ > 0 ? pts[0]![0] > pts[pts.length - 1]![0] : pts[0]![0] < pts[pts.length - 1]![0])
    ? [...pts].reverse()
    : pts;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const [x, y, z] = ordered[i]!;
    pos.push(x, y - halfHeight, z, x, y + halfHeight, z);
    const u = i / Math.max(1, ordered.length - 1);
    uv.push(u, 0, u, 1);
    if (i > 0) {
      const n = i * 2;
      idx.push(n - 2, n, n - 1, n - 1, n, n + 1);
    }
  }
  return surfaceMesh(name, pos, idx, uv, material);
}

function makeQuadStrip(name: string, a: readonly P[], b: readonly P[], material: T.Material): T.Mesh {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const count = Math.min(a.length, b.length);
  for (let i = 0; i < count; i++) {
    pos.push(...a[i]!, ...b[i]!);
    const v = i / Math.max(1, count - 1);
    uv.push(0, v, 1, v);
    if (i > 0) { const n = i * 2; idx.push(n - 2, n - 1, n, n - 1, n + 1, n); }
  }
  return surfaceMesh(name, pos, idx, uv, material);
}

/** Authored China 2024 Magotan B9 three-box executive saloon exterior. */
export function buildMagotanB9Exterior(root: T.Group, c: VehicleVisualConfig): void {
  const paint = new T.MeshPhysicalMaterial({
    color: c.body.color, roughness: .27, metalness: .42,
    clearcoat: .52, clearcoatRoughness: .16, side: T.DoubleSide,
  });
  const black = new T.MeshStandardMaterial({ color: 0x11171d, roughness: .48, metalness: .10, side: T.DoubleSide });
  const glossBlack = new T.MeshStandardMaterial({ color: 0x0a0e13, roughness: .18, metalness: .18, side: T.DoubleSide });
  const satin = new T.MeshStandardMaterial({ color: 0xc2ccd2, metalness: .85, roughness: .22, side: T.DoubleSide });
  const glass = new T.MeshPhysicalMaterial({
    color: c.windowGlass?.color ?? 0x26323c, roughness: .08, metalness: .15,
    clearcoat: .65, clearcoatRoughness: .08, transparent: true, opacity: c.windowGlass?.windowOpacity ?? .40,
    side: T.DoubleSide, depthWrite: false,
  });
  const sunroofGlass = new T.MeshPhysicalMaterial({
    color: 0x10161c, roughness: .07, metalness: .18,
    clearcoat: .75, clearcoatRoughness: .06, transparent: true, opacity: .78,
    side: T.DoubleSide, depthWrite: false,
  });
  const lampCover = new T.MeshPhysicalMaterial({
    color: 0xdde9f2, roughness: .07, metalness: .10, clearcoat: .82,
    transparent: true, opacity: .20, side: T.DoubleSide, depthWrite: false,
  });
  const optic = new T.MeshStandardMaterial({ color: 0x161d24, roughness: .22, metalness: .12, side: T.DoubleSide });
  const reflectorRed = new T.MeshStandardMaterial({ color: 0x9e1520, roughness: .28, metalness: .15 });

  const atlas = createMagotanExteriorAtlas();
  const tailMask = createMagotanTailMask();
  const atlasMat = new T.MeshStandardMaterial({
    color: 0xffffff, map: atlas ?? undefined, roughness: .32, metalness: .28, side: T.DoubleSide,
  });
  const badgeTextMat = new T.MeshStandardMaterial({
    color: 0xffffff, map: atlas ?? undefined, transparent: true, alphaTest: .25,
    roughness: .30, metalness: .55, side: T.DoubleSide,
  });
  const tailOpticMat = new T.MeshStandardMaterial({
    color: 0x1c080b, alphaMap: tailMask ?? undefined, emissiveMap: tailMask ?? undefined,
    alphaTest: .08, roughness: .22, side: T.DoubleSide,
  });

  // 2024 China Magotan B9 4990 x 1854 x 1487 mm crisp German three-box saloon stations:
  // Taut upright nose & crisp formal notchback tail; corners bevel cleanly over last 25 cm only.
  // [z, halfWidth, sillY, beltY, crownAdd]
  const stations: readonly [number, number, number, number, number][] = [
    [-2.495, .745, .240, .716, .014],
    [-2.400, .825, .222, .746, .018],
    [-2.220, .882, .212, .790, .022],
    [-1.980, .908, .208, .842, .022],
    [-1.780, .918, .208, .872, .020],
    [-1.4355, .926, .210, .906, .018],
    [-1.020, .918, .208, .942, .016],
    [-.340, .912, .208, .954, .014],
    [.300, .914, .208, .960, .014],
    [.980, .918, .212, .964, .014],
    [1.4355, .926, .218, .966, .015],
    [1.840, .908, .224, .960, .015],
    [2.160, .874, .240, .946, .014],
    [2.380, .818, .266, .928, .012],
    [2.495, .735, .295, .914, .010],
  ];

  const sampleStation = (z: number): [number, number, number, number] => {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i]!, b = stations[i + 1]!;
      if (z >= a[0] && z <= b[0]) {
        const lin = (z - a[0]) / Math.max(1e-6, b[0] - a[0]);
        // Smoothstep interpolation blends stations without angular shading kinks ahead/behind wheels.
        const f = lin * lin * (3 - 2 * lin);
        return [
          T.MathUtils.lerp(a[1], b[1], f),
          T.MathUtils.lerp(a[2], b[2], f),
          T.MathUtils.lerp(a[3], b[3], f),
          T.MathUtils.lerp(a[4], b[4], f),
        ];
      }
    }
    const last = z < 0 ? stations[0]! : stations[stations.length - 1]!;
    return [last[1], last[2], last[3], last[4]];
  };

  // Controlled taut German bumper corner bevels starting ONLY near bumper wrap (|z| > 2.22).
  const smooth01 = (x: number) => {
    const t = T.MathUtils.clamp(x, 0, 1);
    return t * t * (3 - 2 * t);
  };
  const endSweepZ = (z: number, uAbs: number, yFrac: number): number => {
    if (z < -1.96) {
      const s = smooth01((-1.96 - z) / (2.495 - 1.96));
      const plan = .110 * s * Math.pow(uAbs, 2.35);
      const vert = .018 * s * ((yFrac - .54) ** 2);
      const chin = .026 * s * Math.pow(Math.max(0, 1 - yFrac * 1.85), 1.6);
      return z + plan + vert + chin;
    }
    if (z > 1.96) {
      const s = smooth01((z - 1.96) / (2.495 - 1.96));
      const plan = -.102 * s * Math.pow(uAbs, 2.35);
      const vert = -.016 * s * ((yFrac - .54) ** 2);
      const chin = -.042 * s * Math.pow(Math.max(0, 1 - yFrac * 1.70), 1.6);
      return z + plan + vert + chin;
    }
    return z;
  };

  const frontZ = (x: number, y: number, offset = 0): number => {
    const u = Math.min(1, Math.abs(x) / .745);
    const yFrac = T.MathUtils.clamp((y - .240) / .476, 0, 1);
    return endSweepZ(-2.495, u, yFrac) + offset;
  };
  const rearZ = (x: number, y: number, offset = 0): number => {
    const u = Math.min(1, Math.abs(x) / .735);
    const yFrac = T.MathUtils.clamp((y - .295) / .619, 0, 1);
    return endSweepZ(2.495, u, yFrac) + offset;
  };

  const archR = c.wheelRadius + c.body.wheelArchClearance;
  const axleHalf = c.wheelBase / 2;
  const archDist = (z: number) => Math.min(Math.abs(z + axleHalf), Math.abs(z - axleHalf));
  const archY = (z: number) => {
    const d = archDist(z);
    return d < archR ? c.wheelRadius + Math.sqrt(archR * archR - d * d) : 0;
  };

  const zSet = new Set<number>([
    -2.495, -2.47, -2.44, -2.38, -2.30, -2.22, -2.06, -1.78, -1.55, -1.02, -.50, 0, .30, .82,
    1.55, 1.84, 2.04, 2.22, 2.30, 2.38, 2.44, 2.47, 2.495,
  ]);
  for (const center of [-axleHalf, axleHalf]) {
    zSet.add(Number((center - archR - .03).toFixed(4)));
    zSet.add(Number((center + archR + .03).toFixed(4)));
    for (let i = -12; i <= 12; i++) {
      const angle = (i / 12) * (Math.PI / 2);
      zSet.add(Number((center + Math.sin(angle) * archR).toFixed(4)));
    }
  }
  const zSlices = [...zSet].filter(z => z >= -2.495 && z <= 2.495).sort((a, b) => a - b);

  // 13-point continuous cross-section loft (retains name 'B9 continuous body panels' for AssetRegistry check).
  const ringCount = 13;
  const bodyPos: number[] = [], bodyUv: number[] = [], bodyIdx: number[] = [];
  const slicePoints: P[][] = [];

  for (let sIdx = 0; sIdx < zSlices.length; sIdx++) {
    const z = zSlices[sIdx]!;
    const [w, sill, belt, crown] = sampleStation(z);
    const aY = archY(z);
    const archBump = smooth01(1 - archDist(z) / (archR + .14));
    const bot = Math.max(sill, aY);
    const fullSpan = Math.max(.08, belt - sill);
    // Taut German side flank planes (flat-cambered doors with crisp VW tornado shoulder, zero bubble belly).
    const rockerW = w * T.MathUtils.lerp(.890, .935, archBump);
    const flareW = w * T.MathUtils.lerp(.980, .996, archBump);
    const bellyW = w;
    const endShoulderT = z < -1.02 ? smooth01((-1.02 - z) / 1.475) : z > 1.44 ? smooth01((z - 1.44) / 1.055) : 0;
    const creaseW = w * T.MathUtils.lerp(.978, .986, endShoulderT);
    const beltW = w * T.MathUtils.lerp(.895, .932, endShoulderT);
    const hoodCrease = z < -1.02 ? .011 * Math.sin(T.MathUtils.clamp((-z - 1.02) / 1.44, 0, 1) * Math.PI) : 0;

    const rawRing: [number, number, number][] = [
      [-rockerW, bot, 0],
      [-flareW, Math.max(bot + .01, sill + fullSpan * .14), .14],
      [-bellyW, Math.max(bot + .02, sill + fullSpan * .52), .52],
      [-creaseW, belt - Math.min(.065, fullSpan * .18), .84],
      [-beltW, belt, 1],
      [-beltW * .42, belt + crown * .74 + hoodCrease, 1],
      [0, belt + crown, 1],
      [beltW * .42, belt + crown * .74 + hoodCrease, 1],
      [beltW, belt, 1],
      [creaseW, belt - Math.min(.065, fullSpan * .18), .84],
      [bellyW, Math.max(bot + .02, sill + fullSpan * .52), .52],
      [flareW, Math.max(bot + .01, sill + fullSpan * .14), .14],
      [rockerW, bot, 0],
    ];
    const pts: P[] = [];
    for (let i = 0; i < ringCount; i++) {
      const [rx, ry, yFrac] = rawRing[i]!;
      const uAbs = Math.min(1, Math.abs(rx) / Math.max(.1, w));
      const rz = endSweepZ(z, uAbs, yFrac);
      pts.push([rx, ry, rz]);
      bodyPos.push(rx, ry, rz);
      bodyUv.push((z + 2.495) / 4.990, i / (ringCount - 1));
    }
    slicePoints.push(pts);
  }

  for (let row = 0; row < zSlices.length - 1; row++) {
    const zMid = (zSlices[row]! + zSlices[row + 1]!) / 2;
    const isCabin = zMid > -1.02 && zMid < 1.84;
    for (let edge = 0; edge < ringCount; edge++) {
      if (isCabin && (edge === 4 || edge === 5 || edge === 6 || edge === 7 || edge === 12)) continue;
      const a = row * ringCount + edge;
      const b = row * ringCount + (edge + 1) % ringCount;
      const c0 = (row + 1) * ringCount + edge;
      const d0 = (row + 1) * ringCount + (edge + 1) % ringCount;
      bodyIdx.push(a, c0, b, b, c0, d0);
    }
  }
  // Smooth radial dome caps at nose and tail prevent diagonal chords from cutting across curved Z bumpers.
  const fRing = slicePoints[0]!;
  const fCenterIdx = bodyPos.length / 3;
  bodyPos.push(0, (fRing[0]![1] + fRing[4]![1]) * .5, -2.495);
  bodyUv.push(0, .5);
  for (let i = 0; i < ringCount; i++) {
    bodyIdx.push(fCenterIdx, i, (i + 1) % ringCount);
  }
  const lRing = slicePoints[slicePoints.length - 1]!;
  const lBase = (zSlices.length - 1) * ringCount;
  const rCenterIdx = bodyPos.length / 3;
  bodyPos.push(0, (lRing[0]![1] + lRing[4]![1]) * .5, 2.495);
  bodyUv.push(1, .5);
  for (let i = 0; i < ringCount; i++) {
    bodyIdx.push(rCenterIdx, lBase + (i + 1) % ringCount, lBase + i);
  }

  const bodyMesh = surfaceMesh('B9 continuous body panels', bodyPos, bodyIdx, bodyUv, paint);
  bodyMesh.userData.vehicleBodyPart = 'body';
  root.add(bodyMesh);

  // Analytical sweeping fastback-sedan B9 greenhouse shared by roof, glass, pillars & chrome DLO.
  const roofZ0 = -.46, roofZ1 = 1.24;
  const roofHalfW = (t: number) => .656 + .034 * Math.sin(t * Math.PI) - .030 * t * t;
  const roofEdgeY = (t: number) => 1.440 - .058 * (t * 1.18 - .34) ** 2;
  const roofPoint = (u: number, v: number): P => {
    const s = u * 2 - 1;
    const hw = roofHalfW(v);
    const yEdge = roofEdgeY(v);
    return [s * hw, yEdge + .042 * (1 - s * s), T.MathUtils.lerp(roofZ0, roofZ1, v)];
  };
  const beltPoint = (side: number, z: number, inset = 0): P => {
    const [w, , belt] = sampleStation(z);
    return [side * (w * .895 - inset), belt, z];
  };

  const roof = surfaceGrid('B9 subtly crowned roof', 8, 12, roofPoint, paint);
  roof.userData.vehicleBodyPart = 'body';
  root.add(roof);

  // Panoramic glass sunroof (380TSI 至尊版 signature).
  root.add(surfaceGrid('B9 panoramic glass sunroof', 6, 8, (u, v) => {
    const p = roofPoint(.12 + u * .76, .12 + v * .66);
    return [p[0], p[1] + .002, p[2]];
  }, sunroofGlass));

  const cowlPoint = (u: number): P => {
    const s = u * 2 - 1;
    const [w, , belt, crown] = sampleStation(-1.02);
    return [s * (w * .890), belt + crown * (1 - s * s), -1.02 - .025 * (1 - s * s)];
  };
  const rearDeckPoint = (u: number): P => {
    const s = u * 2 - 1;
    const [w, , belt, crown] = sampleStation(1.84);
    return [s * (w * .890), belt + crown * (1 - s * s), 1.84 + .020 * (1 - s * s)];
  };
  root.add(surfaceGrid('B9 curved windshield', 5, 8, (u, v) => {
    const a = cowlPoint(u), b = roofPoint(u, 0);
    return [T.MathUtils.lerp(a[0], b[0], v), T.MathUtils.lerp(a[1], b[1], v) + .010 * Math.sin(v * Math.PI), T.MathUtils.lerp(a[2], b[2], v)];
  }, glass));
  root.add(surfaceGrid('B9 rear windscreen', 5, 8, (u, v) => {
    const a = roofPoint(u, 1), b = rearDeckPoint(u);
    return [T.MathUtils.lerp(a[0], b[0], v), T.MathUtils.lerp(a[1], b[1], v) + .008 * Math.sin(v * Math.PI), T.MathUtils.lerp(a[2], b[2], v)];
  }, glass));

  const sideGlassParts: T.Mesh[] = [];
  const paintedTrimParts: T.Mesh[] = [];
  const blackTrimParts: T.Mesh[] = [];
  const glossBlackParts: T.Mesh[] = [];
  const satinTrimParts: T.Mesh[] = [];
  const coverGlassParts: T.Mesh[] = [];

  for (const side of [-1, 1]) {
    const sideGlaze = surfaceGrid('B9 side glass', 3, 10, (u, v) => {
      const zBot = T.MathUtils.lerp(-.94, 1.66, v);
      const zTop = T.MathUtils.lerp(-.44, 1.22, v);
      const tTop = T.MathUtils.clamp((zTop - roofZ0) / (roofZ1 - roofZ0), 0, 1);
      const bp = beltPoint(side, zBot, .012);
      const rp = roofPoint(side < 0 ? 0 : 1, tTop);
      const bow = .018 * Math.sin(u * Math.PI);
      return [
        T.MathUtils.lerp(bp[0], rp[0], u) + side * bow,
        T.MathUtils.lerp(bp[1], rp[1] - .015, u),
        T.MathUtils.lerp(zBot, zTop, u),
      ];
    }, glass);
    sideGlassParts.push(sideGlaze);

    // Flush painted A-pillar, roof cant rail & sweeping formal C-pillar sail.
    const aOuter: P[] = [], aInner: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const b0 = beltPoint(side, -1.02, .002), r0 = roofPoint(side < 0 ? 0 : 1, 0);
      const x = T.MathUtils.lerp(b0[0], r0[0], t);
      const y = T.MathUtils.lerp(b0[1], r0[1], t) + .008 * Math.sin(t * Math.PI);
      const z = T.MathUtils.lerp(b0[2], r0[2], t);
      aOuter.push([x + side * .006, y + .004, z - .022]);
      aInner.push([x + side * .002, y - .012, z + .040]);
    }
    paintedTrimParts.push(makeQuadStrip('B9 A-pillar', aOuter, aInner, paint));

    const cantTop: P[] = [], cantBot: P[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const rp = roofPoint(side < 0 ? 0 : 1, t);
      cantTop.push([rp[0], rp[1], rp[2]]);
      cantBot.push([rp[0] + side * .022, rp[1] - .030, rp[2]]);
    }
    paintedTrimParts.push(makeQuadStrip('B9 Roof cant rail', cantTop, cantBot, paint));

    const cFront: P[] = [], cRear: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const r1 = roofPoint(side < 0 ? 0 : 1, 1), b1 = beltPoint(side, 1.84, .002);
      const x = T.MathUtils.lerp(r1[0], b1[0], t);
      const y = T.MathUtils.lerp(r1[1], b1[1], t) + .014 * Math.sin(t * Math.PI);
      const z = T.MathUtils.lerp(r1[2], b1[2], t);
      cFront.push([x + side * .008, y - .010, z - .185 + .040 * t]);
      cRear.push([x + side * .004, y + .002, z + .022]);
    }
    paintedTrimParts.push(makeQuadStrip('B9 C-pillar', cFront, cRear, paint));

    // Flush gloss-black B-pillar applique & C-quarter divider.
    const bFront: P[] = [], bRear: P[] = [];
    for (let i = 0; i <= 3; i++) {
      const u = i / 3;
      const bp = beltPoint(side, .28, .006);
      const rp = roofPoint(side < 0 ? 0 : 1, (.28 - roofZ0) / (roofZ1 - roofZ0));
      const x = T.MathUtils.lerp(bp[0], rp[0] + side * .014, u) + side * (.018 * Math.sin(u * Math.PI) + .004);
      const y = T.MathUtils.lerp(bp[1], rp[1] - .026, u);
      bFront.push([x, y, .235 + .010 * u]);
      bRear.push([x, y, .330 + .010 * u]);
    }
    glossBlackParts.push(makeQuadStrip('B9 B-pillar', bFront, bRear, glossBlack));

    const qFront: P[] = [], qRear: P[] = [];
    for (let i = 0; i <= 2; i++) {
      const u = i / 2;
      const bp = beltPoint(side, 1.32, .008);
      const rp = roofPoint(side < 0 ? 0 : 1, (1.10 - roofZ0) / (roofZ1 - roofZ0));
      const x = T.MathUtils.lerp(bp[0], rp[0] + side * .016, u) + side * (.016 * Math.sin(u * Math.PI) + .004);
      const y = T.MathUtils.lerp(bp[1], rp[1] - .028, u);
      qFront.push([x, y, 1.30 - .10 * u]);
      qRear.push([x, y, 1.35 - .10 * u]);
    }
    glossBlackParts.push(makeQuadStrip('B9 C-quarter divider', qFront, qRear, glossBlack));

    // Continuous satin-chrome upper window DLO arch & beltline chrome trim.
    const dloUpper: P[] = [];
    for (let i = 0; i <= 12; i++) {
      const f = i / 12;
      if (f < .22) {
        const t = f / .22;
        const b0 = beltPoint(side, -.92, .005), r0 = roofPoint(side < 0 ? 0 : 1, 0);
        dloUpper.push([
          T.MathUtils.lerp(b0[0], r0[0] + side * .018, t) + side * .005,
          T.MathUtils.lerp(b0[1], r0[1] - .026, t),
          T.MathUtils.lerp(-.92, roofZ0, t),
        ]);
      } else if (f <= .80) {
        const t = (f - .22) / .58;
        const rp = roofPoint(side < 0 ? 0 : 1, t);
        dloUpper.push([rp[0] + side * .022, rp[1] - .028, rp[2]]);
      } else {
        const t = (f - .80) / .20;
        const r1 = roofPoint(side < 0 ? 0 : 1, 1), b1 = beltPoint(side, 1.62, .005);
        dloUpper.push([
          T.MathUtils.lerp(r1[0] + side * .018, b1[0], t) + side * .005,
          T.MathUtils.lerp(r1[1] - .026, b1[1], t),
          T.MathUtils.lerp(roofZ1, 1.62, t),
        ]);
      }
    }
    satinTrimParts.push(makeRibbon('B9 DLO upper chrome', dloUpper, .007, satin));

    const beltPts: P[] = [];
    for (let i = 0; i <= 8; i++) {
      const z = T.MathUtils.lerp(-.93, 1.63, i / 8);
      const bp = beltPoint(side, z, -.004);
      beltPts.push([bp[0], bp[1] + .004, z]);
    }
    satinTrimParts.push(makeRibbon('B9 Beltline chrome', beltPts, .007, satin));

    // Lower dark rocker sill skirt & thin chrome rocker accent.
    blackTrimParts.push(makeBox([.036, .048, 1.98], [side * .840, .195, 0], black));
    satinTrimParts.push(makeBox([.010, .008, 1.90], [side * .856, .216, 0], satin));

    // Sculpted pull door handles with satin upper edge highlight.
    for (const hz of [-.02, 1.04]) {
      const [hw, , hBelt] = sampleStation(hz);
      const hx = side * (hw * .980);
      const hy = hBelt - .112;
      blackTrimParts.push(makeBox([.014, .032, .150], [hx - side * .002, hy, hz], black));
      paintedTrimParts.push(makeBox([.026, .024, .160], [hx + side * .010, hy, hz], paint));
      satinTrimParts.push(makeBox([.010, .006, .132], [hx + side * .020, hy + .007, hz], satin));
    }

    // Matte wheelhouse inner cylinders & outer-aligned backing walls completely isolating wheel wells from cabin.
    for (const wz of [-axleHalf, axleHalf]) {
      const linerGeo = new T.CylinderGeometry(archR - .002, archR - .002, .28, 18, 1, true, 0, Math.PI);
      linerGeo.rotateZ(Math.PI / 2);
      const liner = new T.Mesh(linerGeo, black);
      liner.position.set(side * .775, c.wheelRadius, wz);
      blackTrimParts.push(liner);
      const wall = new T.Mesh(new T.CircleGeometry(archR - .002, 16, 0, Math.PI), black);
      wall.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      wall.position.set(side * .635, c.wheelRadius, wz);
      blackTrimParts.push(wall);
    }
  }

  // Parked front wipers & shark-fin roof antenna (<= 1.487 m).
  for (const side of [-1, 1]) {
    blackTrimParts.push(makeBox([.48, .012, .014], [side * .30, .966, -.985], black, [0, side * -.04, side * -.02]));
  }
  paintedTrimParts.push(makeBox([.028, .036, .130], [0, 1.448, 1.02], paint, [.18, 0, 0]));

  // Closed dark underbody floor.
  const underfloor = makeBox([1.36, .090, 2.10], [0, .185, .04], black);
  underfloor.name = 'B9 underfloor';
  underfloor.userData.vehicleBodyPart = 'underfloor';
  root.add(underfloor);

  // ---- 2024 China B9 Front Fascia (Crisp German horizon upper grille, IQ.Light wings & multi-bar intake) ----
  const upperGrille = surfaceGrid('B9 slim upper grille', 2, 12, (u, v) => {
    const x = (v * 2 - 1) * .430;
    const y = T.MathUtils.lerp(.628, .708, u);
    return [x, y, frontZ(x, y, -.004)];
  }, glossBlack);
  upperGrille.userData.vehicleBodyPart = 'body';
  root.add(upperGrille);

  const upperBarPts: P[] = [];
  for (let i = 0; i <= 16; i++) {
    const x = ((i / 16) * 2 - 1) * .708;
    const wingLift = Math.max(0, (Math.abs(x) - .430) / .278);
    const y = .628 + .018 * wingLift;
    upperBarPts.push([x, y, frontZ(x, y, -.010)]);
  }
  satinTrimParts.push(makeRibbon('B9 full-width upper chrome bar', upperBarPts, .0058, satin, -1));

  const browBarPts: P[] = [];
  for (let i = 0; i <= 12; i++) {
    const x = ((i / 12) * 2 - 1) * .430;
    browBarPts.push([x, .708, frontZ(x, .708, -.009)]);
  }
  satinTrimParts.push(makeRibbon('B9 upper grille hood chrome edge', browBarPts, .0040, satin, -1));

  const lowerGrille = surfaceGrid('B9 full-width lower intake', 3, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(.252, .486, u);
    const halfW = T.MathUtils.lerp(.505, .460, u);
    const x = s * halfW;
    return [x, y, frontZ(x, y, -.004)];
  }, atlasMat);
  setMagotanUVRegion(lowerGrille, .01, .51, .49, .99, true);
  lowerGrille.userData.vehicleBodyPart = 'body';
  root.add(lowerGrille);

  for (const slatY of [.290, .342, .394, .446]) {
    const slatPts: P[] = [];
    const halfW = T.MathUtils.lerp(.500, .462, (slatY - .252) / .234);
    for (let i = 0; i <= 12; i++) {
      const x = ((i / 12) * 2 - 1) * halfW;
      slatPts.push([x, slatY, frontZ(x, slatY, -.008)]);
    }
    satinTrimParts.push(makeRibbon('B9 lower grille chrome slat', slatPts, .0050, satin, -1));
  }

  glossBlackParts.push(surfaceGrid('B9 ACC radar sensor', 2, 2, (u, v) => {
    const x = (v - .5) * .094;
    const y = .368 + (u - .5) * .080;
    return [x, y, frontZ(x, y, -.011)];
  }, glossBlack));

  const splitterPts: P[] = [];
  for (let i = 0; i <= 16; i++) {
    const x = ((i / 16) * 2 - 1) * .700;
    splitterPts.push([x, .240, frontZ(x, .240, -.008)]);
  }
  blackTrimParts.push(makeRibbon('B9 front splitter lip', splitterPts, .015, black, -1));

  glossBlackParts.push(surfaceGrid('B9 front plate plinth', 2, 4, (u, v) => {
    const x = (v - .5) * .43;
    const y = .562 + (u - .5) * .100;
    return [x, y, frontZ(x, y, -.006)];
  }, glossBlack));
  const frontPlate = surfaceGrid('B9 front MAGOTAN plate', 2, 4, (u, v) => {
    const x = (v - .5) * .40;
    const y = .562 + (u - .5) * .088;
    return [x, y, frontZ(x, y, -.011)];
  }, atlasMat);
  setMagotanUVRegion(frontPlate, .01, .02, .49, .48, true);
  frontPlate.userData.vehicleBodyPart = 'body';
  root.add(frontPlate);

  const markOptic = (mesh: T.Mesh, key: string, masked = false) => {
    mesh.userData.refinedOptics = true;
    mesh.userData.lightingKey = key;
    if (masked) mesh.userData.textureMaskedLight = true;
    mesh.castShadow = false;
    root.add(mesh);
  };

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    const signalKey = side < 0 ? 'left' : 'right';

    const curtain = surfaceGrid('B9 front air curtain', 3, 5, (u, v) => {
      const xIn = T.MathUtils.lerp(.475, .512, u);
      const xOut = T.MathUtils.lerp(.635, .712, u);
      const x = side * T.MathUtils.lerp(xIn, xOut, v);
      const y = T.MathUtils.lerp(.254, .490, u);
      return [x, y, frontZ(x, y, -.005)];
    }, glossBlack);
    glossBlackParts.push(curtain);

    const cBladePts: P[] = [
      [side * .482, .488, frontZ(side * .482, .488, -.010)],
      [side * .702, .478, frontZ(side * .702, .478, -.010)],
      [side * .632, .264, frontZ(side * .632, .264, -.010)],
    ];
    satinTrimParts.push(makeRibbon('B9 air curtain C-blade', cBladePts, .0058, satin, -1));

    const housing = surfaceGrid('B9 IQ.Light headlamp housing', 3, 8, (u, v) => {
      const x = side * T.MathUtils.lerp(.430, .712, v);
      const yBot = .630 + .018 * v;
      const yTop = .708 + .012 * v;
      const y = T.MathUtils.lerp(yBot, yTop, u);
      return [x, y, frontZ(x, y, -.005)];
    }, glossBlack);
    glossBlackParts.push(housing);

    const cover = surfaceGrid('B9 headlamp cover', 2, 6, (u, v) => {
      const x = side * T.MathUtils.lerp(.425, .716, v);
      const yBot = .626 + .018 * v;
      const yTop = .712 + .012 * v;
      const y = T.MathUtils.lerp(yBot, yTop, u);
      return [x, y, frontZ(x, y, -.013)];
    }, lampCover);
    coverGlassParts.push(cover);

    for (const vLens of [.32, .68]) {
      const lx = side * T.MathUtils.lerp(.445, .692, vLens);
      const ly = .670 + .014 * vLens;
      satinTrimParts.push(makeBox([.070, .038, .006], [lx, ly, frontZ(lx, ly, -.007)], satin, [0, side * -.14, 0]));
    }

    const drlPts: P[] = [];
    for (let i = 0; i <= 7; i++) {
      const v = i / 7;
      const x = side * T.MathUtils.lerp(.432, .704, v);
      const y = .700 + .012 * v;
      drlPts.push([x, y, frontZ(x, y, -.010)]);
    }
    drlPts.push([side * .706, .662, frontZ(side * .706, .662, -.010)]);
    markOptic(makeRibbon(`${label} B9 LED DRL`, drlPts, .0055, optic, -1), 'position');

    const bridgePts: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const x = side * T.MathUtils.lerp(.052, .432, i / 6);
      bridgePts.push([x, .692, frontZ(x, .692, -.009)]);
    }
    markOptic(makeRibbon(`${label} B9 grille light bridge`, bridgePts, .0048, optic, -1), 'position');

    const projParts = [0, 1].map(idx => {
      const v = idx === 0 ? .32 : .68;
      const x = side * T.MathUtils.lerp(.445, .692, v);
      const y = .670 + .014 * v;
      return makeBox([.054, .025, .010], [x, y, frontZ(x, y, -.010)], optic, [0, side * -.14, 0]);
    });
    const projectors = joinMeshes(`${label} B9 LED projectors`, projParts, optic, false);
    projectors.userData.vehicleBodyPart = 'headlamp';
    markOptic(projectors, 'head');

    const turnPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const v = i / 5;
      const x = side * T.MathUtils.lerp(.436, .688, v);
      const y = .638 + .014 * v;
      turnPts.push([x, y, frontZ(x, y, -.011)]);
    }
    markOptic(makeRibbon(`${label} B9 front turn`, turnPts, .0048, optic, -1), signalKey);
  }

  // ---- 2024 China B9 Rear Fascia (Crisp German notchback deck, full-width smoked bar & tucked diffuser) ----
  const tailBacking = surfaceGrid('B9 full-width tail housing', 2, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * .635;
    const wing = Math.max(0, (Math.abs(s) - .42) / .58);
    const halfH = .028 + .018 * wing;
    const y = .888 + (u * 2 - 1) * halfH;
    return [x, y, rearZ(x, y, .003)];
  }, atlasMat);
  setMagotanUVRegion(tailBacking, .51, .02, .99, .48, false);
  tailBacking.userData.vehicleBodyPart = 'tail-lamp';
  root.add(tailBacking);

  const tailLight = surfaceGrid('B9 continuous rear light signature', 2, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * .630;
    const wing = Math.max(0, (Math.abs(s) - .42) / .58);
    const halfH = .026 + .016 * wing;
    const y = .888 + (u * 2 - 1) * halfH;
    return [x, y, rearZ(x, y, .008)];
  }, tailOpticMat);
  markOptic(tailLight, 'tail', true);

  const brakeParts: T.Mesh[] = [];
  for (const side of [-1, 1]) {
    const bPts: P[] = [];
    for (let i = 0; i <= 4; i++) {
      const x = side * T.MathUtils.lerp(.36, .615, i / 4);
      bPts.push([x, .894, rearZ(x, .894, .011)]);
    }
    brakeParts.push(makeRibbon('B9 outer brake', bPts, .011, optic, 1));
  }
  brakeParts.push(makeBox([.26, .014, .010], [0, 1.380, 1.28], optic));
  markOptic(joinMeshes('B9 brake lamps', brakeParts, optic, false), 'brake');

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    const signalKey = side < 0 ? 'left' : 'right';
    const rtPts: P[] = [];
    for (let i = 0; i <= 4; i++) {
      const x = side * T.MathUtils.lerp(.36, .610, i / 4);
      rtPts.push([x, .856, rearZ(x, .856, .011)]);
    }
    markOptic(makeRibbon(`${label} B9 rear turn`, rtPts, .0055, optic, 1), signalKey);
  }
  const revParts = [-1, 1].map(side => {
    const x = side * .24;
    return makeBox([.10, .014, .008], [x, .868, rearZ(x, .868, .010)], optic);
  });
  markOptic(joinMeshes('B9 reverse lamps', revParts, optic, false), 'reverse');

  const rearFog = makeBox([.13, .016, .008], [0, .348, rearZ(0, .348, .009)], optic);
  rearFog.name = 'B9 rear fog lamp';
  markOptic(rearFog, 'fogRear');

  // Illuminated Front & Rear VW Emblems.
  const vwBadgeMat = magotanBadgeMaterial(true);
  for (const [name, y, z, rot, r] of [
    ['Front', .668, frontZ(0, .668, -.013), Math.PI, .048],
    ['Rear', .888, rearZ(0, .888, .011), 0, .046],
  ] as const) {
    const m = new T.Mesh(new T.CircleGeometry(r, 28), vwBadgeMat);
    m.name = 'B9 ' + name + ' VW emblem';
    m.position.set(0, y, z);
    m.rotation.y = rot;
    m.userData.vehicleBodyPart = 'badge';
    root.add(m);
  }
  const frontRing = new T.Mesh(new T.TorusGeometry(.049, .0022, 5, 28), optic);
  frontRing.position.set(0, .668, frontZ(0, .668, -.014));
  markOptic(frontRing, 'position');
  const rearRing = new T.Mesh(new T.TorusGeometry(.047, .002, 5, 28), optic);
  rearRing.position.set(0, .888, rearZ(0, .888, .012));
  markOptic(rearRing, 'tail');

  const makeBootLabel = (name: string, x: number, y: number, w: number, h: number, v0: number, v1: number) => {
    const m = surfaceGrid(name, 1, 4, (u, v) => {
      const lx = x + (v - .5) * w, ly = y + (u - .5) * h;
      return [lx, ly, rearZ(lx, ly, .008)];
    }, badgeTextMat);
    setMagotanUVRegion(m, .76, v0, .99, v1, false);
    m.userData.vehicleBodyPart = 'body';
    root.add(m);
  };
  makeBootLabel('B9 boot MAGOTAN lettering', 0, .825, .26, .034, .82, .96);
  makeBootLabel('B9 380TSI rear badge', .53, .820, .11, .026, .66, .79);
  makeBootLabel('B9 FAW Volkswagen rear badge', -.53, .820, .13, .026, .52, .65);

  const plateCove = surfaceGrid('B9 rear plate cove', 2, 4, (u, v) => {
    const s = v * 2 - 1;
    const halfW = T.MathUtils.lerp(.24, .27, u);
    const x = s * halfW;
    const y = T.MathUtils.lerp(.550, .695, u);
    return [x, y, rearZ(x, y, .005)];
  }, glossBlack);
  glossBlackParts.push(plateCove);

  const rearPlate = surfaceGrid('B9 rear MAGOTAN plate', 2, 4, (u, v) => {
    const x = (v - .5) * .42;
    const y = .622 + (u - .5) * .106;
    return [x, y, rearZ(x, y, .010)];
  }, atlasMat);
  setMagotanUVRegion(rearPlate, .01, .02, .49, .48, false);
  rearPlate.userData.vehicleBodyPart = 'body';
  root.add(rearPlate);

  const diffuser = surfaceGrid('B9 hidden-exhaust rear valance', 2, 12, (u, v) => {
    const s = v * 2 - 1;
    const x = s * .59;
    const y = T.MathUtils.lerp(.295, .410 - .012 * s * s, u);
    return [x, y, rearZ(x, y, .003)];
  }, black);
  blackTrimParts.push(diffuser);

  const diffTrimPts: P[] = [];
  for (let i = 0; i <= 10; i++) {
    const s = (i / 10) * 2 - 1;
    diffTrimPts.push([s * .55, .404, rearZ(s * .55, .404, .007)]);
  }
  satinTrimParts.push(makeRibbon('B9 rear diffuser chrome', diffTrimPts, .0052, satin, 1));

  const reflParts = [-1, 1].map(side => {
    const x = side * .52;
    return makeBox([.12, .014, .008], [x, .416, rearZ(x, .416, .007)], reflectorRed);
  });
  const reflectors = joinMeshes('B9 rear passive reflectors', reflParts, reflectorRed, false);
  reflectors.userData.vehicleBodyPart = 'body';
  root.add(reflectors);

  const addMerged = (name: string, parts: T.Mesh[], mat: T.Material, partTag = 'body', shadow = true) => {
    if (!parts.length) return;
    const mesh = joinMeshes(name, parts, mat, shadow);
    mesh.userData.vehicleBodyPart = partTag;
    root.add(mesh);
  };
  addMerged('B9 painted greenhouse pillars and handles', paintedTrimParts, paint);
  addMerged('B9 dark seals grille and valance', blackTrimParts, black);
  addMerged('B9 gloss black B-pillars and lamp housings', glossBlackParts, glossBlack);
  addMerged('B9 satin window and bumper trim', satinTrimParts, satin);
  addMerged('B9 curved side glazing', sideGlassParts, glass, 'glass', false);
  addMerged('B9 headlamp polycarbonate covers', coverGlassParts, lampCover, 'glass', false);
}

/** Authored aerodynamic door-mounted side mirror around the unchanged optical reflection plane. */
export function buildMagotanB9SideMirror(
  root: T.Group,
  mirrorRoot: T.Group,
  side: 'left' | 'right',
  c: MirrorVisualConfig,
  paintColor: number,
): MirrorSurfaceMesh {
  const g = new T.Group();
  g.name = side + ' mirror assembly';
  g.position.set(...c.position);
  g.rotation.set(...c.rotation);

  const paint = new T.MeshPhysicalMaterial({
    color: paintColor, roughness: .27, metalness: .42,
    clearcoat: .52, clearcoatRoughness: .16, side: T.DoubleSide,
  });
  const black = new T.MeshStandardMaterial({ color: 0x0f1419, roughness: .52, side: T.DoubleSide });

  const cap = surfaceGrid(side + ' B9 curved mirror housing', 24, 6, (u, v) => {
    const a = u * Math.PI * 2, t = Math.cos(v * Math.PI / 2), z = -c.housingDepth * Math.sin(v * Math.PI / 2);
    return [
      Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** .36 * (c.size[0] / 2 + .011) * t,
      Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** .46 * (c.size[1] / 2 + .010) * t,
      z,
    ];
  }, paint);
  g.add(cap);
  g.add(makeBox([c.size[0] + .012, c.size[1] + .010, .008], [0, 0, -.004], black));

  const start = c.mountPosition!;
  const delta = new T.Vector3(...c.position).sub(new T.Vector3(...start));
  const stalk = new T.Mesh(new T.CylinderGeometry(.016, .022, delta.length() * .65, 10), black);
  stalk.name = side + ' mirror stalk';
  stalk.position.copy(new T.Vector3(...start).lerp(new T.Vector3(...c.position), .45));
  stalk.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.clone().normalize());
  root.add(stalk);

  const sail = makeBox([.038, .076, .096], start, black);
  sail.name = side + ' door sail mirror base';
  root.add(sail);

  const repeater = makeBox([.135, .009, .012], [0, -.026, -c.housingDepth * .72], black);
  repeater.name = side + ' mirror amber repeater';
  repeater.userData.lightingKey = side;
  g.add(repeater);
  root.add(g);

  const surface: MirrorSurfaceMesh = new T.Mesh(
    new T.PlaneGeometry(...c.size),
    new T.MeshStandardMaterial({ color: 0xaabac8, metalness: .95, roughness: .03 }),
  );
  surface.name = side + ' mirror surface';
  surface.position.set(...c.position);
  surface.rotation.set(...c.rotation);
  surface.userData.mirrorSide = side;
  surface.userData.mirrorShape = 'rectangular';
  surface.userData.localNormal = new T.Vector3(0, 0, 1);
  surface.renderOrder = 3;
  mirrorRoot.add(surface);

  root.traverse(o => {
    if (o.name.startsWith(side + ' mirror') || o.name === side + ' door sail mirror base') {
      o.userData.vehicleBodyPart = 'mirror-housing';
    }
  });
  g.traverse(o => { o.userData.vehicleBodyPart = 'mirror-housing'; });
  surface.userData.mountDirection = delta.normalize();
  return surface;
}
