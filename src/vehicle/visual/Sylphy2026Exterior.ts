import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceGrid, surfaceLoft, surfaceMesh } from './SurfaceVehicleGeometry';
import { vehiclePaint } from './VehicleMaterials';
import {
  createSylphyExteriorAtlas,
  createSylphyTailMask,
  setSylphyUVRegion,
} from './Sylphy2026Details';
import type { MirrorSurfaceMesh } from './VehicleVisual';
import type {
  MirrorVisualConfig,
  VehicleVisualConfig,
  Vector3Tuple as P,
} from './VehicleVisualConfig';

export interface SylphyExteriorLights {
  headlights: T.Mesh[];
  drls: T.Mesh[];
  taillights: T.Mesh[];
  brakeLights: T.Mesh[];
  reverseLights: T.Mesh[];
  turnLeft: T.Mesh[];
  turnRight: T.Mesh[];
}

function tagLight(
  mesh: T.Mesh,
  key: 'head' | 'position' | 'tail' | 'brake' | 'reverse' | 'left' | 'right',
  masked = false,
): T.Mesh {
  mesh.userData.lightingKey = key;
  mesh.userData.lightingOutput = key;
  if (masked) mesh.userData.textureMaskedLight = true;
  return mesh;
}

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

function makeRibbon(name: string, pts: readonly P[], halfHeight: number, material: T.Material, facingZ: -1 | 1 = 1): T.Mesh {
  const ordered = pts.length >= 2 && (facingZ > 0 ? pts[0]![0] > pts[pts.length - 1]![0] : pts[0]![0] < pts[pts.length - 1]![0])
    ? [...pts].reverse()
    : pts;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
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

function makeQuadStrip(name: string, a: readonly P[], b: readonly P[], material: T.Material, flip = false): T.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const count = Math.min(a.length, b.length);
  for (let i = 0; i < count; i++) {
    pos.push(...a[i]!, ...b[i]!);
    const v = i / Math.max(1, count - 1);
    uv.push(0, v, 1, v);
    if (i > 0) {
      const n = i * 2;
      if (flip) idx.push(n - 2, n, n - 1, n - 1, n, n + 1);
      else idx.push(n - 2, n - 1, n, n - 1, n + 1, n);
    }
  }
  return surfaceMesh(name, pos, idx, uv, material);
}

function makeCreasedStrip(
  name: string,
  a: readonly P[],
  b: readonly P[],
  material: T.Material,
  flip = false,
  skipRange?: (i: number) => boolean,
): T.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const count = Math.min(a.length, b.length);
  for (let i = 0; i < count; i++) {
    pos.push(...a[i]!, ...b[i]!);
    const u = i / Math.max(1, count - 1);
    uv.push(u, 0, u, 1);
    if (i > 0 && !(skipRange && skipRange(i - 1))) {
      const n = i * 2;
      if (flip) idx.push(n - 2, n, n - 1, n - 1, n, n + 1);
      else idx.push(n - 2, n - 1, n, n - 1, n + 1, n);
    }
  }
  return surfaceMesh(name, pos, idx, uv, material);
}

function makePanelLoft(
  name: string,
  rows: readonly (readonly P[])[],
  material: T.Material,
  flip = false,
): T.Mesh[] {
  const parts: T.Mesh[] = [];
  for (let r = 0; r < rows.length - 1; r++) {
    parts.push(makeCreasedStrip(`${name}_${r}`, rows[r]!, rows[r + 1]!, material, flip));
  }
  return parts;
}

/**
 * 2026 China-market 15th-Gen Nissan Sylphy (第十五代日产轩逸 1.6L CVT 旗舰版).
 * Body envelope: 4656 × 1825 × 1448 mm, wheelbase 2712 mm (half-length 2.328 m, axleHalf 1.356 m).
 * Features: V-Motion 3.0 digital front face with splayed V-wing grille & flat Nissan emblem,
 * swept LED headlamps & DRL wings, sculpted fastback-style greenhouse with floating C-pillar accent,
 * 16" 205/60 R16 arches, and full-width smoked through-type LED taillight bar.
 */
export function buildSylphy2026Exterior(root: T.Group, c: VehicleVisualConfig): SylphyExteriorLights {
  const lights: SylphyExteriorLights = {
    headlights: [], drls: [], taillights: [],
    brakeLights: [], reverseLights: [], turnLeft: [], turnRight: [],
  };

  const paint = vehiclePaint(c.body.color, { side: T.DoubleSide });
  const black = new T.MeshStandardMaterial({ color: 0x11151b, roughness: 0.46, metalness: 0.12, side: T.DoubleSide });
  const glossBlack = new T.MeshPhysicalMaterial({
    color: 0x0a0e13, roughness: 0.14, metalness: 0.24, clearcoat: 0.82, clearcoatRoughness: 0.08, side: T.DoubleSide,
  });
  const satin = new T.MeshStandardMaterial({ color: 0xd4dde5, metalness: 0.88, roughness: 0.20, side: T.DoubleSide });
  const darkChrome = new T.MeshStandardMaterial({ color: 0x737f8a, metalness: 0.84, roughness: 0.24, side: T.DoubleSide });
  const glass = new T.MeshPhysicalMaterial({
    color: c.windowGlass?.color ?? 0x26323c, roughness: 0.07, metalness: 0.14,
    clearcoat: 0.80, clearcoatRoughness: 0.06, transparent: true,
    opacity: c.windowGlass?.windowOpacity ?? 0.38, side: T.DoubleSide, depthWrite: false,
  });
  const windshieldGlass = new T.MeshPhysicalMaterial({
    color: c.windowGlass?.color ?? 0x26323c, roughness: 0.06, metalness: 0.12,
    clearcoat: 0.85, clearcoatRoughness: 0.05, transparent: true,
    opacity: c.windowGlass?.windshieldOpacity ?? 0.16, side: T.DoubleSide, depthWrite: false,
  });
  const lampCover = new T.MeshPhysicalMaterial({
    color: 0xe6eff6, roughness: 0.06, metalness: 0.08, clearcoat: 0.92,
    transparent: true, opacity: 0.20, side: T.DoubleSide, depthWrite: false,
  });
  const smokedCover = new T.MeshPhysicalMaterial({
    color: 0x2a080d, roughness: 0.10, metalness: 0.14, clearcoat: 0.88,
    transparent: true, opacity: 0.34, side: T.DoubleSide, depthWrite: false,
  });
  const opticHousing = new T.MeshStandardMaterial({ color: 0x0b0f14, roughness: 0.22, metalness: 0.24, side: T.DoubleSide });
  const reflectorRed = new T.MeshStandardMaterial({ color: 0xa2141e, roughness: 0.26, metalness: 0.16, side: T.DoubleSide });

  const drlMat = new T.MeshStandardMaterial({
    color: 0xf4f8ff, emissive: 0xd8ecff, emissiveIntensity: 0.55, roughness: 0.16, metalness: 0.08, side: T.DoubleSide,
  });
  const headMat = new T.MeshStandardMaterial({
    color: 0xf5f9ff, emissive: 0xbad6ff, emissiveIntensity: 0.18, roughness: 0.14, metalness: 0.14, side: T.DoubleSide,
  });
  const turnLMat = new T.MeshStandardMaterial({
    color: 0x8d5814, emissive: 0x241300, emissiveIntensity: 0.08, roughness: 0.22, side: T.DoubleSide,
  });
  const turnRMat = new T.MeshStandardMaterial({
    color: 0x8d5814, emissive: 0x241300, emissiveIntensity: 0.08, roughness: 0.22, side: T.DoubleSide,
  });
  const brakeMat = new T.MeshStandardMaterial({
    color: 0xb01520, emissive: 0x450509, emissiveIntensity: 0.20, roughness: 0.20, side: T.DoubleSide,
  });
  const revMat = new T.MeshStandardMaterial({
    color: 0xe2eaf2, emissive: 0x161b20, emissiveIntensity: 0.08, roughness: 0.18, side: T.DoubleSide,
  });

  const atlas = createSylphyExteriorAtlas();
  const tailMask = createSylphyTailMask();
  const atlasMat = new T.MeshStandardMaterial({
    color: 0xffffff, map: atlas ?? undefined, roughness: 0.30, metalness: 0.30, side: T.DoubleSide,
  });
  const tailOpticMat = new T.MeshStandardMaterial({
    color: 0x2a060a, alphaMap: tailMask ?? undefined, emissive: 0xdc182a,
    emissiveMap: tailMask ?? undefined, emissiveIntensity: 0.68,
    alphaTest: 0.08, roughness: 0.18, side: T.DoubleSide,
  });

  // ── 1. SCULPTED 15TH-GEN SYLPHY BODY ARCHITECTURE (4656 × 1825 × 1448 mm, WB 2712 mm) ──
  // [z, halfWidth, sillY, lowerCreaseY, waistY, beltY, hoodCenterLift, beltRatio]
  const stations: readonly [number, number, number, number, number, number, number, number][] = [
    [-2.320, 0.742, 0.220, 0.360, 0.640, 0.675, 0.015, 0.955],
    [-2.180, 0.828, 0.212, 0.358, 0.678, 0.714, 0.021, 0.948],
    [-1.960, 0.882, 0.205, 0.358, 0.725, 0.768, 0.025, 0.938],
    [-1.650, 0.905, 0.205, 0.362, 0.772, 0.822, 0.026, 0.924],
    [-1.356, 0.9125, 0.205, 0.365, 0.806, 0.862, 0.024, 0.908],
    [-0.950, 0.908, 0.205, 0.372, 0.836, 0.905, 0.020, 0.892],
    [-0.380, 0.902, 0.205, 0.382, 0.854, 0.922, 0.014, 0.892],
    [0.240, 0.902, 0.205, 0.394, 0.872, 0.938, 0.012, 0.892],
    [0.880, 0.908, 0.208, 0.408, 0.890, 0.954, 0.012, 0.892],
    [1.356, 0.9125, 0.214, 0.422, 0.906, 0.968, 0.014, 0.898],
    [1.760, 0.894, 0.236, 0.438, 0.916, 0.972, 0.015, 0.910],
    [2.050, 0.858, 0.268, 0.456, 0.904, 0.954, 0.015, 0.934],
    [2.220, 0.816, 0.300, 0.472, 0.890, 0.938, 0.013, 0.946],
    [2.320, 0.762, 0.326, 0.484, 0.878, 0.926, 0.012, 0.954],
  ];

  const sampleStation = (z: number): [number, number, number, number, number, number, number] => {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i]!;
      const b = stations[i + 1]!;
      if (z >= a[0] && z <= b[0]) {
        const f = (z - a[0]) / Math.max(1e-6, b[0] - a[0]);
        // Monotone Hermite sections keep the stamped silhouette flowing without
        // overshooting the calibrated body envelope at the fenders and bumpers.
        const tangent = (n: number, channel: number): number => {
          const lo = stations[Math.max(0, n - 1)]!;
          const at = stations[n]!;
          const hi = stations[Math.min(stations.length - 1, n + 1)]!;
          const left = n === 0 ? (hi[channel]! - at[channel]!) / (hi[0] - at[0])
            : (at[channel]! - lo[channel]!) / (at[0] - lo[0]);
          const right = n === stations.length - 1 ? left : (hi[channel]! - at[channel]!) / (hi[0] - at[0]);
          return left * right <= 0 ? 0 : 2 * left * right / (left + right);
        };
        return Array.from({ length: 7 }, (_, j) => {
          const k = j + 1, span = b[0] - a[0];
          return (2 * f ** 3 - 3 * f ** 2 + 1) * a[k]!
            + (f ** 3 - 2 * f ** 2 + f) * span * tangent(i, k)
            + (-2 * f ** 3 + 3 * f ** 2) * b[k]!
            + (f ** 3 - f ** 2) * span * tangent(i + 1, k);
        }) as [number, number, number, number, number, number, number];
      }
    }
    const last = z < 0 ? stations[0]! : stations[stations.length - 1]!;
    return [last[1], last[2], last[3], last[4], last[5], last[6], last[7]];
  };

  // Zoned front & rear side-view fascia profiles (aerodynamic forward-sloping Nissan hood & grille;
  // tucked lower rear valance, crisp bumper step, recessed through-taillight, subtle upturned ducktail).
  const frontProfileZ = (y: number): number => {
    if (y <= 0.238) return 0.012;
    if (y <= 0.455) return T.MathUtils.lerp(0.012, 0.002, (y - 0.238) / 0.217);
    if (y <= 0.575) return T.MathUtils.lerp(0.002, 0.026, (y - 0.455) / 0.120);
    if (y <= 0.680) return T.MathUtils.lerp(0.026, 0.072, (y - 0.575) / 0.105);
    return 0.072;
  };

  const rearProfileZ = (y: number): number => {
    if (y <= 0.430) return -0.056;
    if (y <= 0.452) return T.MathUtils.lerp(-0.056, 0.000, (y - 0.430) / 0.022);
    if (y <= 0.745) return 0.000;
    if (y <= 0.785) return T.MathUtils.lerp(0.000, -0.048, (y - 0.745) / 0.040);
    if (y <= 0.898) return -0.048;
    return -0.022;
  };

  const endSweepZ = (z: number, xAbs: number, y: number): number => {
    const u = T.MathUtils.clamp(xAbs / 0.748, 0, 1);
    const plan = u < 0.45 ? (u / 0.45) * 0.18 : 0.18 + ((u - 0.45) / 0.55) * 0.82;
    const cornerTaper = 1 - 0.54 * (u * u);
    if (z < -1.84) {
      const s = T.MathUtils.clamp((-1.84 - z) / (2.320 - 1.84), 0, 1);
      return z + (0.175 * plan + frontProfileZ(y) * cornerTaper) * (s * s);
    }
    if (z > 1.84) {
      const s = T.MathUtils.clamp((z - 1.84) / (2.320 - 1.84), 0, 1);
      return z + (-0.155 * plan + rearProfileZ(y) * cornerTaper) * (s * s);
    }
    return z;
  };

  const frontZ = (x: number, y: number, offset = 0): number => endSweepZ(-2.320, Math.abs(x), y) + offset;
  const rearZ = (x: number, y: number, offset = 0): number => endSweepZ(2.320, Math.abs(x), y) + offset;

  const archR = c.wheelRadius + c.body.wheelArchClearance;
  const axleHalf = c.wheelBase / 2;
  const archY = (z: number) => {
    const d = Math.min(Math.abs(z + axleHalf), Math.abs(z - axleHalf));
    return d < archR ? c.wheelRadius + Math.sqrt(archR * archR - d * d) : 0;
  };

  const zSet = new Set<number>([
    -2.320, -2.25, -2.12, -1.96, -1.84,
    -0.95, -0.38, 0.0, 0.24, 0.70,
    1.76, 1.94, 2.08, 2.22, 2.320,
  ]);
  for (let i = 0; i < stations.length - 1; i++) {
    for (let n = 0; n < 4; n++) zSet.add(T.MathUtils.lerp(stations[i]![0], stations[i + 1]![0], n / 4));
  }
  for (const center of [-axleHalf, axleHalf]) {
    zSet.add(Number((center - archR - 0.006).toFixed(4)));
    zSet.add(Number((center + archR + 0.006).toFixed(4)));
    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6) * (Math.PI / 2);
      zSet.add(Number((center + Math.sin(angle) * archR).toFixed(4)));
    }
  }
  const zSlices = [...zSet].filter(z => z >= -2.320 && z <= 2.320).sort((a, b) => a - b);

  const buildSideRails = (side: -1 | 1): P[][] => {
    const rails: P[][] = Array.from({ length: 9 }, () => []);
    for (let sIdx = 0; sIdx < zSlices.length; sIdx++) {
      const z = zSlices[sIdx]!;
      const [w, sill, lowCrease, waist, belt, lift, beltRatio] = sampleStation(z);
      const aY = archY(z);
      const inArch = aY > sill + 0.008;
      const bot = Math.max(sill, aY);

      const sillW = inArch ? w * 0.972 : w * 0.896;
      const rockerOuterW = inArch ? w * 0.986 : w * 0.970;
      const undercutW = inArch ? w * 0.988 : w * 0.946;
      const lowCreaseW = inArch ? w * 0.996 : w * 0.988;
      const waistUnderW = w * 0.980;
      const waistPeakW = w * 1.000;
      const beltW = w * beltRatio;
      const ribW = beltW * 0.46;

      const rockerY = Math.max(bot, sill + 0.040);
      const undercutY = Math.max(rockerY + 0.006, sill + 0.078);
      const lowY = Math.max(undercutY + 0.015, lowCrease);
      const waistUnderY = z < -1.94 ? Math.max(lowY + 0.015, 0.580)
        : z > 1.94 ? Math.max(lowY + 0.016, 0.755)
        : Math.max(lowY + 0.016, waist - 0.020);
      const waistPeakY = Math.max(waistUnderY + 0.008, waist);
      const beltY = Math.max(waistPeakY + 0.015, belt);

      const hoodT = z < -0.95 ? Math.sin(T.MathUtils.clamp((-z - 0.95) / 1.370, 0, 1) * Math.PI) : 0;
      const ribY = beltY + lift * 0.76 + 0.010 * hoodT;
      const centerY = beltY + lift + 0.012 * hoodT;

      const rawX = [sillW, rockerOuterW, undercutW, lowCreaseW, waistUnderW, waistPeakW, beltW, ribW, 0];
      const rawY = [bot, rockerY, undercutY, lowY, waistUnderY, waistPeakY, beltY, ribY, centerY];

      for (let r = 0; r < 9; r++) {
        const rx = rawX[r]!;
        const ry = rawY[r]!;
        const rz = endSweepZ(z, rx, ry);
        rails[r]!.push([side * rx, ry, rz]);
      }
    }
    return rails;
  };

  const leftRails = buildSideRails(-1);
  const rightRails = buildSideRails(1);

  const isCabinSlice = (i: number) => {
    const zMid = (zSlices[i]! + zSlices[i + 1]!) / 2;
    return zMid > -0.95 && zMid < 1.76;
  };

  const bodyParts: T.Mesh[] = [];
  for (let r = 0; r < 8; r++) {
    const skip = r >= 6 ? isCabinSlice : undefined;
    bodyParts.push(makeCreasedStrip(`Sylphy_L_panel_${r}`, leftRails[r]!, leftRails[r + 1]!, paint, false, skip));
    bodyParts.push(makeCreasedStrip(`Sylphy_R_panel_${r}`, rightRails[r]!, rightRails[r + 1]!, paint, true, skip));
  }

  // Watertight front & rear end fascias
  const END_COLS: readonly number[] = [-1, -0.90, -0.76, -0.56, -0.36, -0.18, 0, 0.18, 0.36, 0.56, 0.76, 0.90, 1];
  const endPointOnRail = (r: number, s: number, isFront: boolean): P => {
    const idx = isFront ? 0 : zSlices.length - 1;
    const lp = leftRails[r]![idx]!;
    const rp = rightRails[r]![idx]!;
    const absS = Math.abs(s);
    const x = s * rp[0];
    let y = rp[1];
    if (r === 6) {
      const c7 = rightRails[7]![idx]!;
      const c8 = rightRails[8]![idx]!;
      y = absS <= 0.46
        ? T.MathUtils.lerp(c8[1], c7[1], absS / 0.46)
        : T.MathUtils.lerp(c7[1], rp[1], (absS - 0.46) / 0.54);
    }
    const baseZ = isFront ? -2.320 : 2.320;
    const z = endSweepZ(baseZ, Math.abs(x), y);
    return [x, y, s < -0.999 ? lp[2] : s > 0.999 ? rp[2] : z];
  };

  const buildEndFascia = (isFront: boolean): T.Mesh[] => {
    const rows: P[][] = [];
    for (let r = 0; r <= 6; r++) rows.push(END_COLS.map(s => endPointOnRail(r, s, isFront)));
    return makePanelLoft(isFront ? 'Sylphy_front_fascia' : 'Sylphy_rear_fascia', rows, paint, isFront);
  };
  bodyParts.push(...buildEndFascia(true), ...buildEndFascia(false));

  // Stamped 3D wheel-arch eyebrow flares
  for (const side of [-1, 1] as const) {
    for (const wz of [-axleHalf, axleHalf]) {
      const flareOuter: P[] = [];
      const flareInner: P[] = [];
      const flareUpper: P[] = [];
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const ang = -0.05 + (i / steps) * (Math.PI + 0.10);
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const zInner = wz - cos * (archR - 0.002);
        const yInner = Math.max(0.206, c.wheelRadius + sin * (archR - 0.002));
        const zMid = wz - cos * (archR + 0.020);
        const yMid = Math.max(0.208, c.wheelRadius + sin * (archR + 0.020));
        const zOuter = wz - cos * (archR + 0.042);
        const yOuter = Math.max(0.212, c.wheelRadius + sin * (archR + 0.042));
        const [wMid] = sampleStation(zMid);
        const [wOut] = sampleStation(zOuter);
        flareInner.push([side * (wMid * 0.976), yInner, zInner]);
        flareOuter.push([side * (wMid * 1.000), yMid, zMid]);
        flareUpper.push([side * (wOut * 0.988), yOuter, zOuter]);
      }
      bodyParts.push(makeCreasedStrip('Sylphy wheel arch flare face', flareInner, flareOuter, paint, side > 0));
      bodyParts.push(makeCreasedStrip('Sylphy wheel arch upper bevel', flareOuter, flareUpper, paint, side > 0));
    }
  }

  // ── 2. FASTBACK-LEANING GREENHOUSE & CLEAN 15TH-GEN C-PILLAR (Peak 1.448 m) ──
  const roofZ0 = -0.34;
  const roofZ1 = 1.06;
  const roofHalfW = (t: number) => 0.608 + 0.030 * Math.sin(t * Math.PI) - 0.024 * (t ** 2);
  const roofEdgeY = (t: number) => {
    const arch = Math.sin(Math.pow(t, 0.72) * Math.PI);
    return T.MathUtils.lerp(1.398, 1.338, t) + 0.034 * arch;
  };
  const roofPoint = (u: number, v: number): P => {
    const s = u * 2 - 1;
    const hw = roofHalfW(v);
    const yEdge = roofEdgeY(v);
    const crown = 0.028 * (1 - s * s);
    return [s * hw, yEdge + crown, T.MathUtils.lerp(roofZ0, roofZ1, v)];
  };
  const beltPoint = (side: number, z: number, inset = 0): P => {
    const [w, , , , belt, , beltRatio] = sampleStation(z);
    return [side * (w * beltRatio - inset), belt, z];
  };

  // Shared vertices smooth the crown highlights; side rails retain deliberate
  // shoulder/rocker creases instead of smoothing away the body character.
  bodyParts.push(surfaceGrid('Sylphy smooth crowned roof', 16, 12, (u, v) => roofPoint(1 - u, v), paint));

  const bodyMesh = joinMeshes('Sylphy continuous body panels', bodyParts, paint);
  bodyMesh.userData.vehicleBodyPart = 'body';
  root.add(bodyMesh);

  // Electric glass sunroof panel inset into roof
  const sunroof = surfaceGrid('Sylphy power sunroof glass', 4, 6, (u, v) => {
    const p = roofPoint(0.20 + u * 0.60, 0.08 + v * 0.52);
    return [p[0], p[1] + 0.003, p[2]];
  }, glossBlack);
  sunroof.userData.vehicleBodyPart = 'roof';
  root.add(sunroof);

  const cowlPoint = (u: number): P => {
    const s = u * 2 - 1;
    const [w, , , , belt, lift, beltRatio] = sampleStation(-0.95);
    return [s * (w * (beltRatio - 0.004)), belt + lift * (1 - s * s), -0.95 - 0.022 * (1 - s * s)];
  };
  const rearDeckPoint = (u: number): P => {
    const s = u * 2 - 1;
    const [w, , , , belt, lift, beltRatio] = sampleStation(1.86);
    return [s * (w * (beltRatio - 0.006)), belt + lift * (1 - s * s), 1.86 + 0.018 * (1 - s * s)];
  };

  root.add(surfaceGrid('Sylphy front windshield', 5, 8, (u, v) => {
    const a = cowlPoint(u);
    const b = roofPoint(u, 0);
    return [
      T.MathUtils.lerp(a[0], b[0], v),
      T.MathUtils.lerp(a[1], b[1], v) + 0.008 * Math.sin(v * Math.PI),
      T.MathUtils.lerp(a[2], b[2], v),
    ];
  }, windshieldGlass));
  root.add(surfaceGrid('Sylphy rear fastback glass', 5, 8, (u, v) => {
    const a = roofPoint(u, 1);
    const b = rearDeckPoint(u);
    return [
      T.MathUtils.lerp(a[0], b[0], v),
      T.MathUtils.lerp(a[1], b[1], v) + 0.012 * Math.sin(v * Math.PI),
      T.MathUtils.lerp(a[2], b[2], v),
    ];
  }, glass));

  const sideGlassParts: T.Mesh[] = [];
  const paintedTrimParts: T.Mesh[] = [];
  const blackTrimParts: T.Mesh[] = [];
  const glossBlackParts: T.Mesh[] = [];
  const satinTrimParts: T.Mesh[] = [];
  const darkChromeParts: T.Mesh[] = [];
  const coverGlassParts: T.Mesh[] = [];
  const smokedCoverParts: T.Mesh[] = [];

  // Rear parcel shelf interior bulkhead
  blackTrimParts.push(surfaceGrid('Sylphy rear parcel shelf closeout', 2, 6, (u, v) => {
    const s = v * 2 - 1;
    const z = T.MathUtils.lerp(1.12, 1.86, u);
    const [w, , , , belt] = sampleStation(z);
    return [s * (w * 0.87), belt - 0.012, z];
  }, black));

  for (const side of [-1, 1] as const) {
    // Sleek coupe-inspired side DLO glazing
    const sideGlaze = surfaceGrid('Sylphy side window glass', 3, 12, (u, v) => {
      const zBot = T.MathUtils.lerp(-0.90, 1.50, v);
      const zTop = T.MathUtils.lerp(-0.32, 1.02, v);
      const tTop = T.MathUtils.clamp((zTop - roofZ0) / (roofZ1 - roofZ0), 0, 1);
      const bp = beltPoint(side, zBot, 0.010);
      const rp = roofPoint(side < 0 ? 0 : 1, tTop);
      const bow = 0.013 * Math.sin(u * Math.PI);
      return [
        T.MathUtils.lerp(bp[0], rp[0], u) + side * bow,
        T.MathUtils.lerp(bp[1], rp[1] - 0.014, u),
        T.MathUtils.lerp(zBot, zTop, u),
      ];
    }, glass);
    sideGlassParts.push(sideGlaze);

    // Painted A-pillar
    const aOuter: P[] = [];
    const aInner: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const b0 = beltPoint(side, -0.95, 0.002);
      const r0 = roofPoint(side < 0 ? 0 : 1, 0);
      const x = T.MathUtils.lerp(b0[0], r0[0], t);
      const y = T.MathUtils.lerp(b0[1], r0[1], t) + 0.005 * Math.sin(t * Math.PI);
      const z = T.MathUtils.lerp(b0[2], r0[2], t);
      aOuter.push([x + side * 0.006, y + 0.004, z - 0.020]);
      aInner.push([x + side * 0.002, y - 0.012, z + 0.042]);
    }
    paintedTrimParts.push(makeCreasedStrip('Sylphy A-pillar', aOuter, aInner, paint, side > 0));

    // Roof cant rail + upper window header seal
    const cantTop: P[] = [];
    const cantBot: P[] = [];
    const sealBot: P[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const rp = roofPoint(side < 0 ? 0 : 1, t);
      cantTop.push([rp[0], rp[1], rp[2]]);
      cantBot.push([rp[0] + side * 0.020, rp[1] - 0.028, rp[2]]);
      sealBot.push([rp[0] + side * 0.010, rp[1] - 0.052, rp[2]]);
    }
    paintedTrimParts.push(makeCreasedStrip('Sylphy roof cant rail', cantTop, cantBot, paint, side > 0));
    blackTrimParts.push(makeCreasedStrip('Sylphy upper window seal', cantBot, sealBot, black, side > 0));

    // Clean 15th-gen fastback painted C-pillar sail (no 14th-gen black C-pillar cut)
    const cFront: P[] = [];
    const cRear: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const r1 = roofPoint(side < 0 ? 0 : 1, 1);
      const bRear = beltPoint(side, 1.86, 0.002);
      const bFront = beltPoint(side, 1.50, 0.004);
      const xRear = T.MathUtils.lerp(r1[0], bRear[0], t);
      const yRear = T.MathUtils.lerp(r1[1], bRear[1], t) + 0.010 * Math.sin(t * Math.PI);
      const zRear = T.MathUtils.lerp(r1[2], bRear[2], t);
      const xFront = T.MathUtils.lerp(r1[0] + side * 0.016, bFront[0] + side * 0.004, t);
      const yFront = T.MathUtils.lerp(r1[1] - 0.024, bFront[1] + 0.004, t) + 0.008 * Math.sin(t * Math.PI);
      const zFront = T.MathUtils.lerp(roofZ1 - 0.06, 1.50, t);
      cFront.push([xFront, yFront, zFront]);
      cRear.push([xRear + side * 0.004, yRear + 0.002, zRear + 0.018]);
    }
    paintedTrimParts.push(makeCreasedStrip('Sylphy C-pillar sail panel', cFront, cRear, paint, side > 0));
    blackTrimParts.push(makeCreasedStrip(
      'Sylphy C-pillar inner blackout liner',
      cFront.map(([x, y, z]) => [x - side * 0.014, y - 0.010, z - 0.018] as P),
      cRear.map(([x, y, z]) => [x - side * 0.014, y - 0.006, z + 0.010] as P),
      black,
      side > 0,
    ));

    // Smooth upper chrome DLO arch framing the fastback side glass
    const dloUpper: P[] = [];
    for (let i = 0; i <= 14; i++) {
      const f = i / 14;
      if (f < 0.22) {
        const t = f / 0.22;
        const b0 = beltPoint(side, -0.90, 0.004);
        const r0 = roofPoint(side < 0 ? 0 : 1, 0);
        dloUpper.push([
          T.MathUtils.lerp(b0[0], r0[0] + side * 0.018, t) + side * 0.004,
          T.MathUtils.lerp(b0[1], r0[1] - 0.024, t),
          T.MathUtils.lerp(-0.90, roofZ0, t),
        ]);
      } else if (f <= 0.74) {
        const t = (f - 0.22) / 0.52;
        const rp = roofPoint(side < 0 ? 0 : 1, t);
        dloUpper.push([rp[0] + side * 0.021, rp[1] - 0.026, rp[2]]);
      } else {
        const t = (f - 0.74) / 0.26;
        const r1 = roofPoint(side < 0 ? 0 : 1, 1);
        const b1 = beltPoint(side, 1.50, 0.004);
        dloUpper.push([
          T.MathUtils.lerp(r1[0] + side * 0.018, b1[0], t) + side * 0.004,
          T.MathUtils.lerp(r1[1] - 0.024, b1[1], t),
          T.MathUtils.lerp(roofZ1, 1.50, t),
        ]);
      }
    }
    satinTrimParts.push(makeRibbon('Sylphy DLO upper chrome arch', dloUpper, 0.007, satin));

    // Gloss-black flush B-pillar
    const bFront: P[] = [];
    const bRear: P[] = [];
    for (let i = 0; i <= 3; i++) {
      const u = i / 3;
      const bp = beltPoint(side, 0.22, 0.006);
      const rp = roofPoint(side < 0 ? 0 : 1, (0.22 - roofZ0) / (roofZ1 - roofZ0));
      const x = T.MathUtils.lerp(bp[0], rp[0] + side * 0.014, u) + side * (0.013 * Math.sin(u * Math.PI) + 0.004);
      const y = T.MathUtils.lerp(bp[1], rp[1] - 0.022, u);
      bFront.push([x, y, 0.165 + 0.010 * u]);
      bRear.push([x, y, 0.270 + 0.010 * u]);
    }
    glossBlackParts.push(makeQuadStrip('Sylphy B-pillar trim', bFront, bRear, glossBlack));

    // Upper & beltline satin chrome DLO moulding
    const beltPts: P[] = [];
    for (let i = 0; i <= 9; i++) {
      const z = T.MathUtils.lerp(-0.90, 1.48, i / 9);
      const bp = beltPoint(side, z, -0.004);
      beltPts.push([bp[0], bp[1] + 0.004, z]);
    }
    satinTrimParts.push(makeRibbon('Sylphy beltline chrome', beltPts, 0.007, satin));

    // Lower rocker sill black aerodynamic trim
    blackTrimParts.push(makeBox([0.034, 0.040, 1.82], [side * 0.830, 0.202, 0.01], black));

    // Painted sculpted door handles with dark inner pull pockets
    // Narrow inset shut lines follow the existing shell cross-sections rather
    // than floating straight boxes outside the door skin.
    const sidePoint = (z: number, y: number): P => {
      const rails = side < 0 ? leftRails : rightRails;
      let i = 0;
      while (i < zSlices.length - 2 && zSlices[i + 1]! < z) i++;
      const f = T.MathUtils.clamp((z - zSlices[i]!) / (zSlices[i + 1]! - zSlices[i]!), 0, 1);
      const section = rails.slice(0, 7).map(rail => new T.Vector3(...rail[i]!).lerp(new T.Vector3(...rail[i + 1]!), f));
      let r = 0;
      while (r < section.length - 2 && section[r + 1]!.y < y) r++;
      const a = section[r]!, b = section[r + 1]!;
      const t = T.MathUtils.clamp((y - a.y) / Math.max(1e-6, b.y - a.y), 0, 1);
      return [T.MathUtils.lerp(a.x, b.x, t) + side * 0.0012, y, z];
    };
    for (const seamZ of [-0.86, 0.22, 1.12]) {
      const a: P[] = [], b: P[] = [];
      const [, sill, , , belt] = sampleStation(seamZ);
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const z = seamZ > 1 ? seamZ - 0.30 * (1 - t) ** 2 : seamZ;
        const y = T.MathUtils.lerp(sill + 0.045, belt - 0.008, t);
        a.push(sidePoint(z - 0.0008, y)); b.push(sidePoint(z + 0.0008, y));
      }
      blackTrimParts.push(makeCreasedStrip('Sylphy fitted door shut line', a, b, black, side > 0));
    }
    for (const hz of [-0.04, 0.88]) {
      const [hw, , , hWaist] = sampleStation(hz);
      const hx = side * (hw * 0.996);
      const hy = hWaist - 0.042;
      blackTrimParts.push(makeBox([0.012, 0.028, 0.150], [hx - side * 0.002, hy, hz], black));
      paintedTrimParts.push(makeBox([0.019, 0.024, 0.158], [hx + side * 0.008, hy, hz], paint));
    }

    // Wheel-arch liners
    for (const wz of [-axleHalf, axleHalf]) {
      const linerGeo = new T.CylinderGeometry(archR - 0.006, archR - 0.006, 0.28, 14, 1, true, 0, Math.PI);
      linerGeo.rotateZ(Math.PI / 2);
      const liner = new T.Mesh(linerGeo, black);
      liner.position.set(side * 0.745, c.wheelRadius, wz);
      blackTrimParts.push(liner);
      const wall = new T.Mesh(new T.CircleGeometry(archR - 0.006, 14, 0, Math.PI), black);
      wall.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      wall.position.set(side * 0.625, c.wheelRadius, wz);
      blackTrimParts.push(wall);
    }
  }

  // Shark-fin roof antenna
  paintedTrimParts.push(makeBox([0.026, 0.036, 0.125], [0, 1.388, 0.88], paint, [0.18, 0, 0]));

  // Flat underfloor aero tray
  const underfloor = makeBox([1.36, 0.082, 2.06], [0, 0.182, 0.04], black);
  underfloor.name = 'Sylphy underfloor chassis tray';
  underfloor.userData.vehicleBodyPart = 'underfloor';
  root.add(underfloor);

  // ── 3. 15TH-GEN SYLPHY V-MOTION 3.0 FRONT FASCIA ──
  // 3.1 Seamless wide V-Motion 3.0 digital grille (x = -0.49..+0.49, y = 0.270..0.678)
  const vMotionGrille = surfaceGrid('Sylphy V-Motion 3.0 digital grille', 5, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(0.270, 0.678, u);
    const halfW = T.MathUtils.lerp(0.39, 0.49, u);
    const x = s * halfW;
    return [x, y, frontZ(x, y, -0.005)];
  }, atlasMat);
  setSylphyUVRegion(vMotionGrille, 0.02, 0.52, 0.48, 0.98, true);
  vMotionGrille.userData.vehicleBodyPart = 'body';
  root.add(vMotionGrille);

  // Signature V-Motion 3.0 outer flared satin chrome/dark-chrome V-wings + top brow
  for (const side of [-1, 1] as const) {
    const vWingPts: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const f = i / 6;
      const y = T.MathUtils.lerp(0.272, 0.676, f);
      const x = side * T.MathUtils.lerp(0.395, 0.495, f);
      vWingPts.push([x, y, frontZ(x, y, -0.011)]);
    }
    satinTrimParts.push(makeRibbon('Sylphy V-Motion chrome outer wing', vWingPts, 0.0085, satin, -1));

    // Digital splayed V-slat fins inside the grille (4 tiered blades per side)
    for (let k = 0; k < 4; k++) {
      const y0 = 0.345 + k * 0.072;
      const y1 = y0 + 0.024;
      const x0 = side * (0.14 + k * 0.020);
      const x1 = side * (0.41 + k * 0.022);
      const slatPts: P[] = [
        [x0, y0, frontZ(x0, y0, -0.009)],
        [x1, y1, frontZ(x1, y1, -0.009)],
      ];
      darkChromeParts.push(makeRibbon(`Sylphy V-Motion digital slat ${k}`, slatPts, 0.006, k % 2 ? satin : darkChrome, -1));
    }
  }

  // Gloss-black upper grille bridge & hood lip accent
  const upperBridgePts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * 0.74;
    const y = 0.680 + 0.005 * (s * s);
    upperBridgePts.push([x, y, frontZ(x, y, -0.013)]);
  }
  glossBlackParts.push(makeRibbon('Sylphy upper grille gloss brow', upperBridgePts, 0.007, glossBlack, -1));

  // Modern flat Nissan roundel emblem centered at nose
  const frontBadge = surfaceGrid('Sylphy front Nissan emblem', 4, 6, (u, v) => {
    const x = (v - 0.5) * 0.112;
    const y = 0.605 + (u - 0.5) * 0.112;
    return [x, y, frontZ(x, y, -0.013)];
  }, atlasMat);
  setSylphyUVRegion(frontBadge, 0.52, 0.52, 0.73, 0.98, true);
  root.add(frontBadge);

  // Lower chin aero splitter
  const splitterPts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * 0.73;
    splitterPts.push([x, 0.224, frontZ(x, 0.224, -0.013)]);
  }
  blackTrimParts.push(makeRibbon('Sylphy front lower aero splitter', splitterPts, 0.014, black, -1));

  // Front showroom plate "SYLPHY" mounted on lower central bumper plinth
  const frontPlateBack = surfaceGrid('Sylphy front plate plinth', 2, 6, (u, v) => {
    const x = (v - 0.5) * 0.435;
    const y = 0.455 + (u - 0.5) * 0.082;
    return [x, y, frontZ(x, y, -0.009)];
  }, black);
  root.add(frontPlateBack);
  const frontPlate = surfaceGrid('Sylphy front showroom plate', 2, 6, (u, v) => {
    const x = (v - 0.5) * 0.405;
    const y = 0.455 + (u - 0.5) * 0.070;
    return [x, y, frontZ(x, y, -0.012)];
  }, atlasMat);
  setSylphyUVRegion(frontPlate, 0.02, 0.02, 0.48, 0.48, true);
  root.add(frontPlate);

  // 3.2 Outer vertical air-curtain slots & slim sharp LED headlamps (Left & Right)
  for (const side of [-1, 1] as const) {
    const turnMat = side < 0 ? turnLMat : turnRMat;
    const turnKey = side < 0 ? 'left' : 'right';
    const turnBucket = side < 0 ? lights.turnLeft : lights.turnRight;

    // Sleek tapered outer aerodynamic air-curtain vent pocket
    const airPocket = surfaceGrid('Sylphy outer air curtain cavity', 3, 4, (u, v) => {
      const y = T.MathUtils.lerp(0.280, 0.460, u);
      const xIn = T.MathUtils.lerp(0.57, 0.54, u);
      const xOut = T.MathUtils.lerp(0.65, 0.67, u);
      const x = side * T.MathUtils.lerp(xIn, xOut, v);
      return [x, y, frontZ(x, y, -0.006)];
    }, glossBlack);
    glossBlackParts.push(airPocket);

    const fangPts: P[] = [
      [side * 0.54, 0.462, frontZ(side * 0.54, 0.462, -0.010)],
      [side * 0.67, 0.468, frontZ(side * 0.67, 0.468, -0.010)],
      [side * 0.65, 0.280, frontZ(side * 0.65, 0.280, -0.010)],
    ];
    glossBlackParts.push(makeRibbon('Sylphy air curtain blade surround', fangPts, 0.0055, glossBlack, -1));

    // Slim, sharp swept LED headlamp housing (|x| = 0.47..0.745, y = 0.585..0.680)
    const lampBack = surfaceGrid('Sylphy LED headlamp housing', 3, 6, (u, v) => {
      const x = side * T.MathUtils.lerp(0.47, 0.745, v);
      const y = T.MathUtils.lerp(0.585, 0.678, u) + 0.018 * v;
      return [x, y, frontZ(x, y, -0.006)];
    }, opticHousing);
    blackTrimParts.push(lampBack);

    // Twin crystalline LED projector lenses
    for (const [x0, x1] of [[0.505, 0.605], [0.625, 0.720]] as const) {
      const yMid = 0.630 + ((x0 - 0.50) / 0.22) * 0.012;
      const bezelPts: P[] = [
        [side * x0, yMid, frontZ(side * x0, yMid, -0.009)],
        [side * x1, yMid + 0.005, frontZ(side * x1, yMid + 0.005, -0.009)],
      ];
      satinTrimParts.push(makeRibbon('Sylphy projector chrome bezel', bezelPts, 0.018, darkChrome, -1));

      const projPts: P[] = [
        [side * (x0 + 0.007), yMid, frontZ(side * (x0 + 0.007), yMid, -0.011)],
        [side * (x1 - 0.007), yMid + 0.005, frontZ(side * (x1 - 0.007), yMid + 0.005, -0.011)],
      ];
      const proj = tagLight(makeRibbon('Sylphy LED projector lens', projPts, 0.013, headMat, -1), 'head');
      root.add(proj);
      lights.headlights.push(proj);
    }

    // 15th-Gen Sylphy swept boomerang / L-wing DRL light blade
    const drlPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const x = side * T.MathUtils.lerp(0.475, 0.738, f);
      const y = 0.668 + 0.018 * f;
      drlPts.push([x, y, frontZ(x, y, -0.011)]);
    }
    const drl = tagLight(makeRibbon('Sylphy swept LED DRL blade', drlPts, 0.0065, drlMat, -1), 'position');
    root.add(drl);
    lights.drls.push(drl);

    // Lower amber LED turn-signal bar
    const turnPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const x = side * T.MathUtils.lerp(0.485, 0.725, f);
      const y = 0.596 + 0.014 * f;
      turnPts.push([x, y, frontZ(x, y, -0.011)]);
    }
    const turn = tagLight(makeRibbon('Sylphy front LED turn signal', turnPts, 0.0055, turnMat, -1), turnKey);
    root.add(turn);
    turnBucket.push(turn);

    // Clear outer polycarbonate cover
    coverGlassParts.push(surfaceGrid('Sylphy headlamp clear lens', 3, 6, (u, v) => {
      const x = side * T.MathUtils.lerp(0.47, 0.748, v);
      const y = T.MathUtils.lerp(0.583, 0.680, u) + 0.018 * v;
      return [x, y, frontZ(x, y, -0.013)];
    }, lampCover));

    // Fender wraparound headlamp spear
    const wingTop: P[] = [[side * 0.748, 0.696, frontZ(side * 0.748, 0.696, -0.007)]];
    const wingBot: P[] = [[side * 0.748, 0.602, frontZ(side * 0.748, 0.602, -0.007)]];
    for (let i = 1; i <= 4; i++) {
      const f = i / 4;
      const z = T.MathUtils.lerp(-2.18, -1.98, f);
      const [w] = sampleStation(z);
      const x = side * (w * 1.000 + 0.003);
      const yT = T.MathUtils.lerp(0.698, 0.722, f);
      const yB = T.MathUtils.lerp(0.610, 0.684, f);
      wingTop.push([x, yT, endSweepZ(z, w, yT)]);
      wingBot.push([x, yB, endSweepZ(z, w, yB)]);
    }
    blackTrimParts.push(makeCreasedStrip('Sylphy headlamp fender wrap', wingBot, wingTop, opticHousing, side > 0));
    coverGlassParts.push(makeCreasedStrip('Sylphy headlamp fender lens',
      wingBot.map(([x, y, z]) => [x + side * 0.002, y, z] as P),
      wingTop.map(([x, y, z]) => [x + side * 0.002, y, z] as P),
      lampCover, side > 0));
  }

  // ── 4. 15TH-GEN SYLPHY THROUGH-TYPE TAILLIGHT & REAR BUMPER ──
  const tailHousing = surfaceGrid('Sylphy full-width taillight housing', 3, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * 0.752;
    const y = T.MathUtils.lerp(0.796, 0.892, u);
    return [x, y, rearZ(x, y, 0.005)];
  }, atlasMat);
  setSylphyUVRegion(tailHousing, 0.52, 0.02, 0.98, 0.48);
  tailHousing.userData.vehicleBodyPart = 'body';
  root.add(tailHousing);

  const tailTopPts: P[] = [];
  const tailBotPts: P[] = [];
  for (let i = 0; i <= 16; i++) {
    const s = (i / 16) * 2 - 1;
    const x = s * 0.754;
    tailTopPts.push([x, 0.894, rearZ(x, 0.894, 0.008)]);
    tailBotPts.push([x, 0.794, rearZ(x, 0.794, 0.008)]);
  }
  glossBlackParts.push(makeRibbon('Sylphy taillight upper gloss bezel', tailTopPts, 0.0045, glossBlack, 1));
  glossBlackParts.push(makeRibbon('Sylphy taillight lower gloss bezel', tailBotPts, 0.0045, glossBlack, 1));

  // Through-type continuous illuminated LED tail blade
  const tailOptic = tagLight(surfaceGrid('Sylphy through-type LED taillight optics', 3, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * 0.746;
    const y = T.MathUtils.lerp(0.800, 0.888, u);
    return [x, y, rearZ(x, y, 0.011)];
  }, tailOpticMat), 'tail', true);
  root.add(tailOptic);
  lights.taillights.push(tailOptic);

  smokedCoverParts.push(surfaceGrid('Sylphy taillight smoked acrylic cover', 3, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * 0.753;
    const y = T.MathUtils.lerp(0.796, 0.892, u);
    return [x, y, rearZ(x, y, 0.013)];
  }, smokedCover));

  // Central flat Nissan badge in rear light bar bridge
  const rearBadge = surfaceGrid('Sylphy rear Nissan emblem', 3, 4, (u, v) => {
    const x = (v - 0.5) * 0.082;
    const y = 0.844 + (u - 0.5) * 0.082;
    return [x, y, rearZ(x, y, 0.015)];
  }, atlasMat);
  setSylphyUVRegion(rearBadge, 0.52, 0.52, 0.73, 0.98);
  root.add(rearBadge);

  // Rear tailgate lettering ("S Y L P H Y")
  const rearScript = surfaceGrid('Sylphy rear boot lettering', 2, 6, (u, v) => {
    const x = (v - 0.5) * 0.25;
    const y = 0.768 + (u - 0.5) * 0.024;
    return [x, y, rearZ(x, y, 0.008)];
  }, atlasMat);
  setSylphyUVRegion(rearScript, 0.76, 0.83, 0.99, 0.95);
  root.add(rearScript);

  // High-mount stop lamp
  const chmslPts: P[] = [];
  for (let i = 0; i <= 6; i++) {
    const s = (i / 6) * 2 - 1;
    chmslPts.push([s * 0.17, 1.348, 1.075]);
  }
  const chmsl = tagLight(makeRibbon('Sylphy high-mount brake light', chmslPts, 0.008, brakeMat, 1), 'brake');
  root.add(chmsl);
  lights.brakeLights.push(chmsl);

  // Left & right brake modules, turn signals, reverse lamps, and quarter wraparound wing
  for (const side of [-1, 1] as const) {
    const turnMat = side < 0 ? turnLMat : turnRMat;
    const turnKey = side < 0 ? 'left' : 'right';
    const turnBucket = side < 0 ? lights.turnLeft : lights.turnRight;

    const brakePts: P[] = [];
    const turnPts: P[] = [];
    const revPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const x = side * T.MathUtils.lerp(0.32, 0.73, f);
      brakePts.push([x, 0.858, rearZ(x, 0.858, 0.0085)]);
      turnPts.push([x, 0.818, rearZ(x, 0.818, 0.0095)]);
      const xr = side * T.MathUtils.lerp(0.34, 0.56, f);
      revPts.push([xr, 0.804, rearZ(xr, 0.804, 0.0095)]);
    }
    const brk = tagLight(makeRibbon('Sylphy rear brake lamp', brakePts, 0.009, brakeMat, 1), 'brake');
    const trn = tagLight(makeRibbon('Sylphy rear turn signal', turnPts, 0.005, turnMat, 1), turnKey);
    const rev = tagLight(makeRibbon('Sylphy rear reverse lamp', revPts, 0.005, revMat, 1), 'reverse');
    root.add(brk, trn, rev);
    lights.brakeLights.push(brk);
    turnBucket.push(trn);
    lights.reverseLights.push(rev);

    const tailWingTop: P[] = [[side * 0.753, 0.892, rearZ(side * 0.753, 0.892, 0.009)]];
    const tailWingBot: P[] = [[side * 0.753, 0.796, rearZ(side * 0.753, 0.796, 0.009)]];
    for (let i = 1; i <= 4; i++) {
      const f = i / 4;
      const z = T.MathUtils.lerp(2.22, 2.04, f);
      const [w] = sampleStation(z);
      const x = side * (w * 1.000 + 0.003);
      const yT = T.MathUtils.lerp(0.892, 0.900, f);
      const yB = T.MathUtils.lerp(0.802, 0.860, f);
      tailWingTop.push([x, yT, endSweepZ(z, w, yT)]);
      tailWingBot.push([x, yB, endSweepZ(z, w, yB)]);
    }
    smokedCoverParts.push(makeCreasedStrip('Sylphy taillight quarter wrap wing', tailWingBot, tailWingTop, reflectorRed, side < 0));
  }

  // Rear recessed license plate alcove + "SYLPHY" showroom plate
  const alcoveOuter: P[] = [
    [-0.36, 0.672, rearZ(-0.36, 0.672, 0.009)],
    [0.36, 0.672, rearZ(0.36, 0.672, 0.009)],
    [0.32, 0.506, rearZ(0.32, 0.506, 0.009)],
    [-0.32, 0.506, rearZ(-0.32, 0.506, 0.009)],
    [-0.36, 0.672, rearZ(-0.36, 0.672, 0.009)],
  ];
  const alcoveInner: P[] = [
    [-0.30, 0.646, rearZ(-0.30, 0.646, 0.003)],
    [0.30, 0.646, rearZ(0.30, 0.646, 0.003)],
    [0.27, 0.522, rearZ(0.27, 0.522, 0.003)],
    [-0.27, 0.522, rearZ(-0.27, 0.522, 0.003)],
    [-0.30, 0.646, rearZ(-0.30, 0.646, 0.003)],
  ];
  paintedTrimParts.push(makeCreasedStrip('Sylphy rear plate alcove surround', alcoveOuter, alcoveInner, paint, true));

  const rearPlateBack = surfaceGrid('Sylphy rear plate backing', 2, 6, (u, v) => {
    const x = (v - 0.5) * 0.435;
    const y = 0.584 + (u - 0.5) * 0.100;
    return [x, y, rearZ(x, y, 0.007)];
  }, black);
  root.add(rearPlateBack);
  const rearPlate = surfaceGrid('Sylphy rear showroom plate', 2, 6, (u, v) => {
    const x = (v - 0.5) * 0.405;
    const y = 0.584 + (u - 0.5) * 0.084;
    return [x, y, rearZ(x, y, 0.011)];
  }, atlasMat);
  setSylphyUVRegion(rearPlate, 0.02, 0.02, 0.48, 0.48);
  root.add(rearPlate);

  // Rear lower gloss-black family diffuser valance & red reflectors (clean hidden-exhaust bumper)
  const diffuserMesh = surfaceGrid('Sylphy rear lower valance', 3, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(0.326, 0.422, u);
    const halfW = T.MathUtils.lerp(0.72, 0.745, u);
    const x = s * halfW;
    return [x, y, rearZ(x, y, 0.006)];
  }, glossBlack);
  glossBlackParts.push(diffuserMesh);

  const diffTrimPts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * 0.745;
    diffTrimPts.push([x, 0.422, rearZ(x, 0.422, 0.009)]);
  }
  darkChromeParts.push(makeRibbon('Sylphy rear valance accent rib', diffTrimPts, 0.005, darkChrome, 1));

  for (const side of [-1, 1] as const) {
    const reflPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const x = side * T.MathUtils.lerp(0.42, 0.72, i / 5);
      reflPts.push([x, 0.448, rearZ(x, 0.448, 0.009)]);
    }
    root.add(makeRibbon('Sylphy rear bumper red reflector', reflPts, 0.0055, reflectorRed, 1));
  }

  root.add(joinMeshes('Sylphy side window glass', sideGlassParts, glass, false));
  root.add(joinMeshes('Sylphy painted pillars and handles', paintedTrimParts, paint));
  root.add(joinMeshes('Sylphy dark exterior trim', blackTrimParts, black));
  root.add(joinMeshes('Sylphy gloss black exterior accents', glossBlackParts, glossBlack));
  root.add(joinMeshes('Sylphy satin chrome brightwork', satinTrimParts, satin));
  root.add(joinMeshes('Sylphy dark chrome accents', darkChromeParts, darkChrome));
  root.add(joinMeshes('Sylphy clear headlamp covers', coverGlassParts, lampCover, false));
  root.add(joinMeshes('Sylphy smoked taillight covers', smokedCoverParts, smokedCover, false));

  return lights;
}

/** Sculpted aerodynamic 2026 Nissan Sylphy door-shoulder side mirror with lofted housing & LED turn repeater. */
export function buildSylphy2026SideMirror(
  exteriorRoot: T.Group,
  mirrorSurfaceRoot: T.Group,
  side: 'left' | 'right',
  mirrorConfig: MirrorVisualConfig,
  bodyColor: number,
): MirrorSurfaceMesh {
  const sign = side === 'left' ? -1 : 1;
  const group = new T.Group();
  group.name = `${side} mirror assembly`;
  group.position.set(...mirrorConfig.position);
  group.rotation.set(...mirrorConfig.rotation);

  const paint = vehiclePaint(bodyColor, { side: T.DoubleSide });
  const black = new T.MeshStandardMaterial({ color: 0x11151b, roughness: 0.42, metalness: 0.14, side: T.DoubleSide });
  const repeaterMat = new T.MeshStandardMaterial({
    color: 0xf6ebd2, emissive: 0x3b2400, emissiveIntensity: 0.18, roughness: 0.20, side: T.DoubleSide,
  });

  const [w, h] = mirrorConfig.size;
  const depth = mirrorConfig.housingDepth;

  // Multi-station lofted aerodynamic teardrop mirror shell (inboard -> dome -> tapered outboard wingtip)
  const capSection = (_rx: number, sy: number, sz: number, zOff: number, upper: boolean): [number, number][] => {
    const yMid = upper ? h * 0.04 : -h * 0.02;
    const yTop = h * 0.56 * sy;
    const yBot = -h * 0.54 * sy;
    return upper
      ? [
          [yMid, -depth * 0.08],
          [yTop, -depth * 0.25 + zOff],
          [yTop * 0.65, -depth * sz + zOff],
          [yMid, -depth * sz * 1.12 + zOff],
        ]
      : [
          [yMid, -depth * sz * 1.12 + zOff],
          [yBot * 0.72, -depth * sz * 0.92 + zOff],
          [yBot, -depth * 0.24 + zOff],
          [yMid, -depth * 0.08],
        ];
  };
  const mirrorStations = [-0.52, -0.18, 0.22, 0.52].map(u => {
    const rx = sign * u * w;
    const edge = Math.abs(u) > 0.4;
    const sy = edge ? 0.68 : 1.02;
    const sz = edge ? 0.72 : 1.04;
    const zOff = -Math.max(0, u * 0.012);
    return { rx, sy, sz, zOff };
  });
  const orderedStations = sign < 0 ? [...mirrorStations].reverse() : mirrorStations;

  const upperShell = surfaceLoft(`${side} mirror painted aero cap`, orderedStations.map(st => ({
    at: st.rx,
    ring: capSection(st.rx, st.sy, st.sz, st.zOff, true),
  })), paint, 'x');
  const lowerShell = surfaceLoft(`${side} mirror dark lower shell`, orderedStations.map(st => ({
    at: st.rx,
    ring: capSection(st.rx, st.sy, st.sz, st.zOff, false),
  })), black, 'x');

  // Slim recessed bezel frame around glass edge (stays outside optical aperture)
  const bezelTop = makeBox([w + 0.012, 0.008, 0.012], [0, h * 0.5 + 0.004, -0.005], black);
  const bezelBot = makeBox([w + 0.012, 0.008, 0.012], [0, -h * 0.5 - 0.004, -0.005], black);
  const bezelIn = makeBox([0.008, h + 0.012, 0.012], [-sign * (w * 0.5 + 0.004), 0, -0.005], black);
  const bezelOut = makeBox([0.008, h + 0.012, 0.012], [sign * (w * 0.5 + 0.004), 0, -0.005], black);

  // Sleek tapered LED turn repeater blade recessed along front-outer crest
  const led = tagLight(makeBox([w * 0.72, 0.007, 0.014], [sign * 0.014, 0.002, -depth * 1.08], repeaterMat, [0, sign * 0.16, 0]), side);
  led.name = `${side} mirror LED repeater`;

  group.add(upperShell, lowerShell, bezelTop, bezelBot, bezelIn, bezelOut, led);
  group.traverse(o => { o.userData.vehicleBodyPart = 'mirror-housing'; });
  exteriorRoot.add(group);

  // Sculpted door-shoulder aerodynamic stalk fairing (smoothly connecting door skin to mirror belly)
  const mountPos = mirrorConfig.mountPosition ?? [
    mirrorConfig.position[0] - sign * 0.11,
    mirrorConfig.position[1] - 0.05,
    mirrorConfig.position[2] - 0.02,
  ];
  const start = new T.Vector3(...mountPos);
  const end = new T.Vector3(...mirrorConfig.position);
  const stalkSections: { at: number; ring: readonly [number, number][] }[] = [
    { at: start.x, ring: [[start.y - 0.016, start.z + 0.032], [start.y + 0.018, start.z + 0.022], [start.y + 0.016, start.z - 0.042], [start.y - 0.016, start.z - 0.038]] },
    { at: T.MathUtils.lerp(start.x, end.x, 0.55), ring: [[start.y - 0.004, start.z + 0.016], [start.y + 0.020, start.z + 0.010], [start.y + 0.018, start.z - 0.036], [start.y - 0.004, start.z - 0.032]] },
    { at: end.x - sign * 0.018, ring: [[end.y - h * 0.45, end.z - 0.010], [end.y - h * 0.12, end.z - 0.008], [end.y - h * 0.14, end.z - depth * 0.65], [end.y - h * 0.45, end.z - depth * 0.55]] },
  ];
  const stalk = surfaceLoft(`${side} mirror sculpted door-shoulder stalk`, stalkSections.sort((a, b) => a.at - b.at), black, 'x');
  stalk.userData.vehicleBodyPart = 'mirror-housing';
  exteriorRoot.add(stalk);

  const surface: MirrorSurfaceMesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshStandardMaterial({ color: 0xaabac8, metalness: 0.95, roughness: 0.03 }),
  );
  surface.name = `${side} mirror surface`;
  surface.position.set(...mirrorConfig.position);
  surface.rotation.set(...mirrorConfig.rotation);
  surface.userData.mirrorSide = side;
  surface.userData.mountDirection = end.sub(start).normalize();
  surface.renderOrder = 3;
  mirrorSurfaceRoot.add(surface);
  return surface;
}
