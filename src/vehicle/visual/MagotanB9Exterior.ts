import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceGrid, surfaceMesh } from './SurfaceVehicleGeometry';
import { vehiclePaint } from './VehicleMaterials';
import {
  createMagotanExteriorAtlas,
  createMagotanTailMask,
  setMagotanUVRegion,
} from './MagotanB9Details';
import type { MirrorSurfaceMesh } from './VehicleVisual';
import type {
  MirrorVisualConfig,
  VehicleVisualConfig,
  Vector3Tuple as P,
} from './VehicleVisualConfig';

export interface MagotanExteriorLights {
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
  mesh.name = name; mesh.castShadow = shadow; mesh.receiveShadow = shadow;
  return mesh;
}

function makeBox(size: P, at: P, material: T.Material, rot?: P): T.Mesh {
  const m = new T.Mesh(new T.BoxGeometry(...size), material);
  m.position.set(...at);
  if (rot) m.rotation.set(...rot);
  return m;
}

/** Ribbon whose FrontSide normal points toward `facingZ` (-1 for front, +1 for rear). */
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

function makeQuadStrip(name: string, a: readonly P[], b: readonly P[], material: T.Material, flip = false): T.Mesh {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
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

/**
 * Hard-creased panel strip between rail `a` and rail `b`.
 * Because each strip computes its own normals in isolation before merging,
 * every boundary between adjacent strips forms a razor-sharp automotive crease
 * while sharing 100% identical vertex coordinates (zero cracks or gaps).
 */
function makeCreasedStrip(
  name: string,
  a: readonly P[],
  b: readonly P[],
  material: T.Material,
  flip = false,
  skipRange?: (i: number) => boolean,
): T.Mesh {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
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
 * 2024 China-market FAW-VW Magotan B9 (380TSI 至尊版)
 * Chiseled multi-plane executive saloon exterior (4990 x 1854 x 1487 mm, WB 2871 mm).
 * Continuous longitudinal sheet-metal curves retain selected shoulder, rocker
 * and bumper creases to describe the B9 silhouette with a bounded mesh.
 */
export function buildMagotanB9Exterior(root: T.Group, c: VehicleVisualConfig): MagotanExteriorLights {
  const lights: MagotanExteriorLights = {
    headlights: [], drls: [], taillights: [],
    brakeLights: [], reverseLights: [], turnLeft: [], turnRight: [],
  };

  const paint = vehiclePaint(c.body.color, { side: T.DoubleSide });
  const black = new T.MeshStandardMaterial({ color: 0x11161c, roughness: .46, metalness: .12, side: T.DoubleSide });
  const glossBlack = new T.MeshPhysicalMaterial({
    color: 0x090d12, roughness: .14, metalness: .24, clearcoat: .82, clearcoatRoughness: .08, side: T.DoubleSide,
  });
  const satin = new T.MeshStandardMaterial({ color: 0xd0d9e0, metalness: .88, roughness: .20, side: T.DoubleSide });
  const darkChrome = new T.MeshStandardMaterial({ color: 0x7b8690, metalness: .84, roughness: .24, side: T.DoubleSide });
  const glass = new T.MeshPhysicalMaterial({
    color: c.windowGlass?.color ?? 0x26323c, roughness: .07, metalness: .14,
    clearcoat: .80, clearcoatRoughness: .06, transparent: true,
    opacity: c.windowGlass?.windowOpacity ?? .38, side: T.DoubleSide, depthWrite: false,
  });
  const windshieldGlass = new T.MeshPhysicalMaterial({
    color: c.windowGlass?.color ?? 0x26323c, roughness: .06, metalness: .12,
    clearcoat: .85, clearcoatRoughness: .05, transparent: true,
    opacity: c.windowGlass?.windshieldOpacity ?? .16, side: T.DoubleSide, depthWrite: false,
  });
  const lampCover = new T.MeshPhysicalMaterial({
    color: 0xe6eff6, roughness: .06, metalness: .08, clearcoat: .92,
    transparent: true, opacity: .20, side: T.DoubleSide, depthWrite: false,
  });
  const smokedCover = new T.MeshPhysicalMaterial({
    color: 0x2a080d, roughness: .10, metalness: .14, clearcoat: .88,
    transparent: true, opacity: .34, side: T.DoubleSide, depthWrite: false,
  });
  const opticHousing = new T.MeshStandardMaterial({ color: 0x0b0f14, roughness: .22, metalness: .24, side: T.DoubleSide });
  const reflectorRed = new T.MeshStandardMaterial({ color: 0x9e121b, roughness: .26, metalness: .16, side: T.DoubleSide });

  const drlMat = new T.MeshStandardMaterial({
    color: 0xf4f8ff, emissive: 0xd8ecff, emissiveIntensity: .55, roughness: .16, metalness: .08, side: T.DoubleSide,
  });
  const headMat = new T.MeshStandardMaterial({
    color: 0xf5f9ff, emissive: 0xbad6ff, emissiveIntensity: .18, roughness: .14, metalness: .14, side: T.DoubleSide,
  });
  const turnLMat = new T.MeshStandardMaterial({
    color: 0x8d5814, emissive: 0x241300, emissiveIntensity: .08, roughness: .22, side: T.DoubleSide,
  });
  const turnRMat = new T.MeshStandardMaterial({
    color: 0x8d5814, emissive: 0x241300, emissiveIntensity: .08, roughness: .22, side: T.DoubleSide,
  });
  const brakeMat = new T.MeshStandardMaterial({
    color: 0xb01520, emissive: 0x450509, emissiveIntensity: .20, roughness: .20, side: T.DoubleSide,
  });
  const revMat = new T.MeshStandardMaterial({
    color: 0xe2eaf2, emissive: 0x161b20, emissiveIntensity: .08, roughness: .18, side: T.DoubleSide,
  });

  const atlas = createMagotanExteriorAtlas();
  const tailMask = createMagotanTailMask();
  const atlasMat = new T.MeshStandardMaterial({
    color: 0xffffff, map: atlas ?? undefined, roughness: .30, metalness: .30, side: T.DoubleSide,
  });
  const tailOpticMat = new T.MeshStandardMaterial({
    color: 0x2a060a, alphaMap: tailMask ?? undefined, emissive: 0xd81628,
    emissiveMap: tailMask ?? undefined, emissiveIntensity: .65,
    alphaTest: .08, roughness: .18, side: T.DoubleSide,
  });

  // ── 1. CHISELED MULTI-PLANE BODY ARCHITECTURE (4990 x 1854 x 1487 mm, WB 2871 mm) ──
  // Authentic B9 executive saloon stance:
  // - Wide clamshell hood shutline (beltRatio = 0.955 on hood -> 0.896 along cabin DLO -> 0.952 on trunk deck)
  //   so the hood & trunk sit full-width and the Tornado shoulder is a crisp 30-45 mm bevel rather than a wide ramp.
  // - Low-slung forward-leaning nose (beltY = 0.708 at front) and taut upturned ducktail rear deck (beltY = 0.942)
  //   with upward-sweeping lower rear valance (sillY = 0.332 at rear) for an athletic executive profile.
  // [z, halfWidth, sillY, lowerCreaseY, waistY, beltY, hoodCenterLift, beltRatio]
  const stations: readonly [number, number, number, number, number, number, number, number][] = [
    [-2.485, .765, .228, .380, .682, .708, .016, .958],
    [-2.350, .848, .216, .376, .714, .744, .022, .954],
    [-2.120, .896, .206, .374, .756, .794, .028, .946],
    [-1.780, .920, .205, .374, .802, .848, .030, .932],
    [-1.4355, .927, .205, .375, .834, .888, .026, .916],
    [-1.000, .922, .205, .378, .866, .930, .022, .896],
    [-.420, .916, .205, .388, .882, .948, .014, .896],
    [.240, .916, .205, .400, .898, .962, .012, .896],
    [.940, .922, .208, .414, .914, .976, .012, .896],
    [1.4355, .927, .212, .426, .926, .988, .014, .902],
    [1.860, .910, .234, .440, .934, .992, .016, .912],
    [2.160, .876, .268, .456, .924, .972, .016, .934],
    [2.360, .834, .302, .470, .910, .954, .014, .948],
    [2.485, .780, .332, .482, .898, .940, .012, .956],
  ];

  const sampleStation = (z: number): [number, number, number, number, number, number, number] => {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i]!, b = stations[i + 1]!;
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

  // Analytical plan-view & zoned 3D stepped side-view profile at front and rear fascias.
  // Because each functional zone (chin splitter, lower intake, mid-bumper beam, upper grille/headlamp visor,
  // hood brow; rear diffuser, rear bumper face, recessed taillight visor, upturned ducktail lip) has a
  // well-defined Z plane, the side silhouette shows authentic 50-65 mm 3D steps with zero mesh clipping!
  const frontProfileZ = (y: number): number => {
    if (y <= .242) return .014; // Forward-jutting lower chin splitter
    if (y <= .495) return .036; // Recessed lower trapezoidal intake plane
    if (y <= .512) return T.MathUtils.lerp(.036, .000, (y - .495) / .017);
    if (y <= .596) return .000; // Most-forward protruding mid-bumper beam & plate nose peak
    if (y <= .608) return T.MathUtils.lerp(.000, .052, (y - .596) / .012);
    if (y <= .704) return .052; // Deeply recessed IQ.Light upper grille & Matrix headlamp cavity
    return .028;                // Overhanging sharp hood leading brow (24 mm proud of upper grille!)
  };

  const rearProfileZ = (y: number): number => {
    if (y <= .434) return -.064; // Tucked-in lower rear diffuser valance
    if (y <= .456) return T.MathUtils.lerp(-.064, .000, (y - .434) / .022);
    if (y <= .756) return .000;  // Protruding rear bumper face & upper shelf
    if (y <= .788) return T.MathUtils.lerp(.000, -.056, (y - .756) / .032);
    if (y <= .912) return -.056; // Recessed through-taillight & upper tailgate cavity
    return -.018;                // Kicked-out upturned ducktail trunk spoiler lip (38 mm proud of taillight!)
  };

  const endSweepZ = (z: number, xAbs: number, y: number): number => {
    const u = T.MathUtils.clamp(xAbs / .765, 0, 1);
    const plan = u < .50 ? (u / .50) * .20 : .20 + ((u - .50) / .50) * .80;
    const cornerTaper = 1 - .55 * (u * u);
    if (z < -1.96) {
      const s = T.MathUtils.clamp((-1.96 - z) / (2.485 - 1.96), 0, 1);
      return z + (.165 * plan + frontProfileZ(y) * cornerTaper) * (s * s);
    }
    if (z > 1.96) {
      const s = T.MathUtils.clamp((z - 1.96) / (2.485 - 1.96), 0, 1);
      return z + (-.145 * plan + rearProfileZ(y) * cornerTaper) * (s * s);
    }
    return z;
  };

  const frontZ = (x: number, y: number, offset = 0): number => endSweepZ(-2.485, Math.abs(x), y) + offset;
  const rearZ = (x: number, y: number, offset = 0): number => endSweepZ(2.485, Math.abs(x), y) + offset;

  const archR = c.wheelRadius + c.body.wheelArchClearance;
  const axleHalf = c.wheelBase / 2;
  const archY = (z: number) => {
    const d = Math.min(Math.abs(z + axleHalf), Math.abs(z - axleHalf));
    return d < archR ? c.wheelRadius + Math.sqrt(archR * archR - d * d) : 0;
  };

  const zSet = new Set<number>([
    -2.485, -2.42, -2.30, -2.12, -1.96,
    -1.00, -.42, .0, .24, .75,
    1.86, 2.04, 2.20, 2.36, 2.485,
  ]);
  // Static section sampling only; no additional work in the physics loop.
  for (let i = 0; i < stations.length - 1; i++) {
    for (let n = 0; n < 4; n++) zSet.add(T.MathUtils.lerp(stations[i]![0], stations[i + 1]![0], n / 4));
  }
  for (const center of [-axleHalf, axleHalf]) {
    zSet.add(Number((center - archR - .006).toFixed(4)));
    zSet.add(Number((center + archR + .006).toFixed(4)));
    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6) * (Math.PI / 2);
      zSet.add(Number((center + Math.sin(angle) * archR).toFixed(4)));
    }
  }
  const zSlices = [...zSet].filter(z => z >= -2.485 && z <= 2.485).sort((a, b) => a - b);

  // Build 9 longitudinal rails per side (0..8) so each adjacent pair forms a
  // distinct, hard-creased sheet-metal plane on the body side and hood/trunk deck:
  // 0: Sill bottom edge
  // 1: Rocker skirt outer crease
  // 2: Rocker top step / lower door undercut scoop bottom
  // 3: Lower door rising character crease
  // 4: Tornado waist line sharp undercut step
  // 5: Tornado waist line razor peak
  // 6: Beltline / hood & trunk outer shutline crease
  // 7: Hood / trunk inner power-dome rib crease
  // 8: Centerline spine
  const buildSideRails = (side: -1 | 1): P[][] => {
    const rails: P[][] = Array.from({ length: 9 }, () => []);
    for (let sIdx = 0; sIdx < zSlices.length; sIdx++) {
      const z = zSlices[sIdx]!;
      const [w, sill, lowCrease, waist, belt, lift, beltRatio] = sampleStation(z);
      const aY = archY(z);
      const inArch = aY > sill + .008;
      const bot = Math.max(sill, aY);

      const sillW = inArch ? w * .972 : w * .895;
      const rockerOuterW = inArch ? w * .986 : w * .970;
      const undercutW = inArch ? w * .988 : w * .942;
      const lowCreaseW = inArch ? w * .996 : w * .988;
      const waistUnderW = w * .978;
      const waistPeakW = w * 1.000;
      const beltW = w * beltRatio;
      const ribW = beltW * .48;

      const rockerY = Math.max(bot, sill + .042);
      const undercutY = Math.max(rockerY + .006, sill + .082);
      const lowY = Math.max(undercutY + .016, lowCrease);
      const waistUnderY = z < -2.10 ? Math.max(lowY + .016, .602) : z > 2.10 ? Math.max(lowY + .018, .775) : Math.max(lowY + .018, waist - .022);
      const waistPeakY = Math.max(waistUnderY + .008, waist);
      const beltY = Math.max(waistPeakY + .016, belt);

      // Crisp stamped power-dome rib on hood (z < -1.00) and chiseled trunk deck (z > 1.86)
      const hoodT = z < -1.00 ? Math.sin(T.MathUtils.clamp((-z - 1.00) / 1.485, 0, 1) * Math.PI) : 0;
      const ribY = beltY + lift * .76 + .012 * hoodT;
      const centerY = beltY + lift + .014 * hoodT;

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
    return zMid > -1.00 && zMid < 1.86;
  };

  const bodyParts: T.Mesh[] = [];
  for (let r = 0; r < 8; r++) {
    const skip = r >= 6 ? isCabinSlice : undefined;
    bodyParts.push(makeCreasedStrip(`B9_L_panel_${r}`, leftRails[r]!, leftRails[r + 1]!, paint, false, skip));
    bodyParts.push(makeCreasedStrip(`B9_R_panel_${r}`, rightRails[r]!, rightRails[r + 1]!, paint, true, skip));
  }

  // ── 2. WATERTIGHT CHISELED FRONT & REAR END FASCIAS ──
  const END_COLS: readonly number[] = [-1, -.90, -.76, -.56, -.36, -.18, 0, .18, .36, .56, .76, .90, 1];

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
      if (absS <= .48) {
        y = T.MathUtils.lerp(c8[1], c7[1], absS / .48);
      } else {
        y = T.MathUtils.lerp(c7[1], rp[1], (absS - .48) / .52);
      }
    }
    const baseZ = isFront ? -2.485 : 2.485;
    const z = endSweepZ(baseZ, Math.abs(x), y);
    return [x, y, s < -.999 ? lp[2] : s > .999 ? rp[2] : z];
  };

  const buildWatertightEndFascia = (isFront: boolean): T.Mesh[] => {
    const rows: P[][] = [];
    for (let r = 0; r <= 6; r++) {
      rows.push(END_COLS.map(s => endPointOnRail(r, s, isFront)));
    }
    return makePanelLoft(isFront ? 'B9_front_fascia' : 'B9_rear_fascia', rows, paint, isFront);
  };
  bodyParts.push(...buildWatertightEndFascia(true), ...buildWatertightEndFascia(false));

  // ── 3. STAMPED 3D WHEEL-ARCH EYEBROW FLARES & 3D FRONT/REAR BUMPER SHELVES ──
  for (const side of [-1, 1] as const) {
    for (const wz of [-axleHalf, axleHalf]) {
      const flareOuter: P[] = [], flareInner: P[] = [], flareUpper: P[] = [];
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const ang = -.05 + (i / steps) * (Math.PI + .10);
        const cos = Math.cos(ang), sin = Math.sin(ang);
        const zInner = wz - cos * (archR - .002);
        const yInner = Math.max(.206, c.wheelRadius + sin * (archR - .002));
        const zMid = wz - cos * (archR + .022);
        const yMid = Math.max(.208, c.wheelRadius + sin * (archR + .022));
        const zOuter = wz - cos * (archR + .046);
        const yOuter = Math.max(.212, c.wheelRadius + sin * (archR + .046));
        const [wMid] = sampleStation(zMid);
        const [wOut] = sampleStation(zOuter);
        flareInner.push([side * (wMid * .976), yInner, zInner]);
        flareOuter.push([side * (wMid * 1.000), yMid, zMid]);
        flareUpper.push([side * (wOut * .988), yOuter, zOuter]);
      }
      bodyParts.push(makeCreasedStrip('B9 wheel arch flat flare face', flareInner, flareOuter, paint, side > 0));
      bodyParts.push(makeCreasedStrip('B9 wheel arch upper bevel', flareOuter, flareUpper, paint, side > 0));
    }
  }

  // ── 4. EXECUTIVE SALOON ROOF & GREENHOUSE (Sleek B9 Coupé-Inspired Arch, Zero Gaps) ──
  // Notice roofEdgeY at rear header (1.30) stays at 1.384 m so the interior off-white
  // headliner (y <= 1.35 m) never peeks through the top of the side/rear windows.
  const roofZ0 = -.42, roofZ1 = 1.30;
  const roofHalfW = (t: number) => .622 + .034 * Math.sin(t * Math.PI) - .020 * (t ** 2);
  const roofEdgeY = (t: number) => {
    const arch = Math.sin(Math.pow(t, .82) * Math.PI);
    return T.MathUtils.lerp(1.444, 1.384, t) + .028 * arch;
  };
  const roofPoint = (u: number, v: number): P => {
    const s = u * 2 - 1;
    const hw = roofHalfW(v);
    const yEdge = roofEdgeY(v);
    const crown = .032 * (1 - s * s);
    return [s * hw, yEdge + crown, T.MathUtils.lerp(roofZ0, roofZ1, v)];
  };
  const beltPoint = (side: number, z: number, inset = 0): P => {
    const [w, , , , belt, , beltRatio] = sampleStation(z);
    return [side * (w * beltRatio - inset), belt, z];
  };

  // One continuous crown supplies smooth highlights while the shoulder,
  // rocker and bumper strips retain the B9's intentional stamped creases.
  bodyParts.push(surfaceGrid('B9 smooth crowned roof', 16, 12, (u, v) => roofPoint(1 - u, v), paint));

  const bodyMesh = joinMeshes('B9 continuous body panels', bodyParts, paint);
  bodyMesh.userData.vehicleBodyPart = 'body';
  root.add(bodyMesh);

  // Dark panoramic sunroof glass panel inset cleanly into the roof
  const sunroof = surfaceGrid('B9 panoramic glass roof', 4, 6, (u, v) => {
    const p = roofPoint(.16 + u * .68, .08 + v * .64);
    return [p[0], p[1] + .003, p[2]];
  }, glossBlack);
  sunroof.userData.vehicleBodyPart = 'roof';
  root.add(sunroof);

  // Front & rear windshields matching exact roof headers and cowl/rear deck lines
  const cowlPoint = (u: number): P => {
    const s = u * 2 - 1;
    const [w, , , , belt, lift, beltRatio] = sampleStation(-1.00);
    return [s * (w * (beltRatio - .004)), belt + lift * (1 - s * s), -1.00 - .024 * (1 - s * s)];
  };
  const rearDeckPoint = (u: number): P => {
    const s = u * 2 - 1;
    const [w, , , , belt, lift, beltRatio] = sampleStation(1.86);
    return [s * (w * (beltRatio - .006)), belt + lift * (1 - s * s), 1.86 + .020 * (1 - s * s)];
  };
  root.add(surfaceGrid('B9 front windshield', 5, 8, (u, v) => {
    const a = cowlPoint(u), b = roofPoint(u, 0);
    return [
      T.MathUtils.lerp(a[0], b[0], v),
      T.MathUtils.lerp(a[1], b[1], v) + .008 * Math.sin(v * Math.PI),
      T.MathUtils.lerp(a[2], b[2], v),
    ];
  }, windshieldGlass));
  root.add(surfaceGrid('B9 rear windshield', 5, 8, (u, v) => {
    const a = roofPoint(u, 1), b = rearDeckPoint(u);
    return [
      T.MathUtils.lerp(a[0], b[0], v),
      T.MathUtils.lerp(a[1], b[1], v) + .007 * Math.sin(v * Math.PI),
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

  // Exterior rear parcel-shelf bulkhead under the rear windshield so looking through
  // the rear glass never exposes a hollow trunk cavity behind the rear seats.
  blackTrimParts.push(surfaceGrid('B9 rear deck interior closeout shelf', 2, 6, (u, v) => {
    const s = v * 2 - 1;
    const z = T.MathUtils.lerp(1.18, 1.86, u);
    const [w, , , , belt] = sampleStation(z);
    return [s * (w * .875), belt - .012, z];
  }, black));

  for (const side of [-1, 1] as const) {
    // Side DLO glazing: follows roof cant rail and beltline with a crisp Hofmeister quarter window
    const sideGlaze = surfaceGrid('B9 side window glass', 3, 12, (u, v) => {
      const zBot = T.MathUtils.lerp(-.94, 1.56, v);
      const zTop = T.MathUtils.lerp(-.40, 1.24, v);
      const tTop = T.MathUtils.clamp((zTop - roofZ0) / (roofZ1 - roofZ0), 0, 1);
      const bp = beltPoint(side, zBot, .010);
      const rp = roofPoint(side < 0 ? 0 : 1, tTop);
      const bow = .014 * Math.sin(u * Math.PI);
      return [
        T.MathUtils.lerp(bp[0], rp[0], u) + side * bow,
        T.MathUtils.lerp(bp[1], rp[1] - .014, u),
        T.MathUtils.lerp(zBot, zTop, u),
      ];
    }, glass);
    sideGlassParts.push(sideGlaze);

    // Chiseled painted A-pillar
    const aOuter: P[] = [], aInner: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const b0 = beltPoint(side, -1.00, .002), r0 = roofPoint(side < 0 ? 0 : 1, 0);
      const x = T.MathUtils.lerp(b0[0], r0[0], t);
      const y = T.MathUtils.lerp(b0[1], r0[1], t) + .005 * Math.sin(t * Math.PI);
      const z = T.MathUtils.lerp(b0[2], r0[2], t);
      aOuter.push([x + side * .006, y + .004, z - .022]);
      aInner.push([x + side * .002, y - .012, z + .044]);
    }
    paintedTrimParts.push(makeCreasedStrip('B9 A-pillar', aOuter, aInner, paint, side > 0));

    // Chiseled painted roof cant rail + inner black upper window seal (hides interior headliner edge)
    const cantTop: P[] = [], cantBot: P[] = [], sealBot: P[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const rp = roofPoint(side < 0 ? 0 : 1, t);
      cantTop.push([rp[0], rp[1], rp[2]]);
      cantBot.push([rp[0] + side * .022, rp[1] - .030, rp[2]]);
      sealBot.push([rp[0] + side * .010, rp[1] - .054, rp[2]]);
    }
    paintedTrimParts.push(makeCreasedStrip('B9 roof cant rail', cantTop, cantBot, paint, side > 0));
    blackTrimParts.push(makeCreasedStrip('B9 upper window header seal', cantBot, sealBot, black, side > 0));

    // Wide sculpted B9 painted C-pillar sail panel bridging smoothly from roof header (1.30)
    // to rear deck (1.86) and overlapping the rear quarter window trailing edge (1.54)
    const cFront: P[] = [], cRear: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const r1 = roofPoint(side < 0 ? 0 : 1, 1);
      const bRear = beltPoint(side, 1.86, .002);
      const bFront = beltPoint(side, 1.54, .004);
      const xRear = T.MathUtils.lerp(r1[0], bRear[0], t);
      const yRear = T.MathUtils.lerp(r1[1], bRear[1], t) + .006 * Math.sin(t * Math.PI);
      const zRear = T.MathUtils.lerp(r1[2], bRear[2], t);
      const xFront = T.MathUtils.lerp(r1[0] + side * .018, bFront[0] + side * .004, t);
      const yFront = T.MathUtils.lerp(r1[1] - .024, bFront[1] + .004, t) + .005 * Math.sin(t * Math.PI);
      const zFront = T.MathUtils.lerp(roofZ1 - .08, 1.54, t);
      cFront.push([xFront, yFront, zFront]);
      cRear.push([xRear + side * .004, yRear + .002, zRear + .018]);
    }
    paintedTrimParts.push(makeCreasedStrip('B9 C-pillar sail panel', cFront, cRear, paint, side > 0));
    blackTrimParts.push(makeCreasedStrip(
      'B9 C-pillar inner blackout liner',
      cFront.map(([x, y, z]) => [x - side * .016, y - .010, z - .020] as P),
      cRear.map(([x, y, z]) => [x - side * .016, y - .006, z + .010] as P),
      black,
      side > 0,
    ));

    // Gloss-black flush B-pillar & C-quarter Opera window divider
    const bFront: P[] = [], bRear: P[] = [];
    for (let i = 0; i <= 3; i++) {
      const u = i / 3;
      const bp = beltPoint(side, .24, .006);
      const rp = roofPoint(side < 0 ? 0 : 1, (.24 - roofZ0) / (roofZ1 - roofZ0));
      const x = T.MathUtils.lerp(bp[0], rp[0] + side * .014, u) + side * (.014 * Math.sin(u * Math.PI) + .004);
      const y = T.MathUtils.lerp(bp[1], rp[1] - .024, u);
      bFront.push([x, y, .185 + .010 * u]);
      bRear.push([x, y, .295 + .010 * u]);
    }
    glossBlackParts.push(makeQuadStrip('B9 B-pillar trim', bFront, bRear, glossBlack));

    const qFront: P[] = [], qRear: P[] = [];
    for (let i = 0; i <= 3; i++) {
      const u = i / 3;
      const zB = 1.20, zT = 1.02;
      const bp = beltPoint(side, zB, .008);
      const rp = roofPoint(side < 0 ? 0 : 1, (zT - roofZ0) / (roofZ1 - roofZ0));
      const x = T.MathUtils.lerp(bp[0], rp[0] + side * .016, u) + side * (.014 * Math.sin(u * Math.PI) + .004);
      const y = T.MathUtils.lerp(bp[1], rp[1] - .026, u);
      const z = T.MathUtils.lerp(zB, zT, u);
      qFront.push([x, y, z - .026]);
      qRear.push([x, y, z + .026]);
    }
    glossBlackParts.push(makeQuadStrip('B9 C-pillar quarter divider', qFront, qRear, glossBlack));

    // Full-perimeter satin-chrome DLO upper arch & beltline moulding
    const dloUpper: P[] = [];
    for (let i = 0; i <= 14; i++) {
      const f = i / 14;
      if (f < .22) {
        const t = f / .22;
        const b0 = beltPoint(side, -.95, .004), r0 = roofPoint(side < 0 ? 0 : 1, 0);
        dloUpper.push([
          T.MathUtils.lerp(b0[0], r0[0] + side * .018, t) + side * .005,
          T.MathUtils.lerp(b0[1], r0[1] - .024, t),
          T.MathUtils.lerp(-.95, roofZ0, t),
        ]);
      } else if (f <= .80) {
        const t = (f - .22) / .58;
        const rp = roofPoint(side < 0 ? 0 : 1, t);
        dloUpper.push([rp[0] + side * .022, rp[1] - .026, rp[2]]);
      } else {
        const t = (f - .80) / .20;
        const r1 = roofPoint(side < 0 ? 0 : 1, 1), b1 = beltPoint(side, 1.56, .004);
        dloUpper.push([
          T.MathUtils.lerp(r1[0] + side * .018, b1[0], t) + side * .005,
          T.MathUtils.lerp(r1[1] - .024, b1[1], t),
          T.MathUtils.lerp(roofZ1, 1.56, t),
        ]);
      }
    }
    satinTrimParts.push(makeRibbon('B9 DLO upper chrome', dloUpper, .0085, satin));

    const beltPts: P[] = [];
    for (let i = 0; i <= 9; i++) {
      const z = T.MathUtils.lerp(-.95, 1.57, i / 9);
      const bp = beltPoint(side, z, -.004);
      beltPts.push([bp[0], bp[1] + .004, z]);
    }
    satinTrimParts.push(makeRibbon('B9 beltline chrome', beltPts, .008, satin));

    // Lower door satin-chrome executive trim blade & dark rocker aero sill skirt
    const rockerChromePts: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const z = T.MathUtils.lerp(-.94, .96, i / 6);
      const [w] = sampleStation(z);
      rockerChromePts.push([side * (w * .974), .262, z]);
    }
    satinTrimParts.push(makeRibbon('B9 lower door chrome blade', rockerChromePts, .0075, satin));
    blackTrimParts.push(makeBox([.036, .042, 1.94], [side * .842, .204, .01], black));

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
    for (const seamZ of [-0.96, 0.24, 1.22]) {
      const a: P[] = [], b: P[] = [];
      const [, sill, , , belt] = sampleStation(seamZ);
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const z = seamZ > 1 ? seamZ - 0.32 * (1 - t) ** 2 : seamZ;
        const y = T.MathUtils.lerp(sill + 0.045, belt - 0.008, t);
        a.push(sidePoint(z - 0.0008, y)); b.push(sidePoint(z + 0.0008, y));
      }
      blackTrimParts.push(makeCreasedStrip('B9 fitted door shut line', a, b, black, side > 0));
    }
    // Flush-mounted 2024 Magotan B9 body-color door handles with illuminated recess & chrome strip
    for (const hz of [-.02, .94]) {
      const [hw, , , hWaist] = sampleStation(hz);
      const hx = side * (hw * .996);
      const hy = hWaist - .046;
      blackTrimParts.push(makeBox([.012, .030, .156], [hx - side * .002, hy, hz], black));
      paintedTrimParts.push(makeBox([.020, .024, .164], [hx + side * .008, hy, hz], paint));
      satinTrimParts.push(makeBox([.008, .005, .138], [hx + side * .017, hy + .006, hz], satin));
    }

    // Dark matte wheel-arch inner liners (strictly upper semicircle [0..PI] so nothing pokes below sill)
    for (const wz of [-axleHalf, axleHalf]) {
      const linerGeo = new T.CylinderGeometry(archR - .006, archR - .006, .30, 14, 1, true, 0, Math.PI);
      linerGeo.rotateZ(Math.PI / 2);
      const liner = new T.Mesh(linerGeo, black);
      liner.position.set(side * .755, c.wheelRadius, wz);
      blackTrimParts.push(liner);
      const wall = new T.Mesh(new T.CircleGeometry(archR - .006, 14, 0, Math.PI), black);
      wall.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
      wall.position.set(side * .635, c.wheelRadius, wz);
      blackTrimParts.push(wall);
    }
  }

  // Chiseled shark-fin roof antenna
  paintedTrimParts.push(makeBox([.028, .038, .135], [0, 1.448, 1.06], paint, [.18, 0, 0]));

  // Flat underfloor aero tray
  const underfloor = makeBox([1.40, .086, 2.18], [0, .183, .04], black);
  underfloor.name = 'B9 underfloor chassis tray';
  underfloor.userData.vehicleBodyPart = 'underfloor';
  root.add(underfloor);

  // ── 5. 2024 MAGOTAN B9 CHISELED FRONT FASCIA (IQ.Light Matrix Visor + Full-Width Lower Intake) ──
  // 5.1 Upper dark-glass IQ.Light grille visor band bridging the Matrix headlamps (y = 0.606..0.706)
  // Uses Atlas Region A (u: 0.02..0.48, v: 0.72..0.98)
  const upperGrille = surfaceGrid('B9 upper IQ.Light grille visor', 3, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(.606, .706, u);
    const x = s * .44;
    return [x, y, frontZ(x, y, -.005)];
  }, atlasMat);
  setMagotanUVRegion(upperGrille, .02, .72, .48, .98, true);
  upperGrille.userData.vehicleBodyPart = 'body';
  root.add(upperGrille);

  // Sharp overhanging upper chrome brow across full front width (x = -0.76..+0.76)
  const upperBrowPts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * .76;
    const y = .709 + .005 * (s * s);
    upperBrowPts.push([x, y, frontZ(x, y, -.016)]);
  }
  satinTrimParts.push(makeRibbon('B9 upper grille chrome brow', upperBrowPts, .007, satin, -1));

  // Lower dark-chrome trim shelf under the upper grille & headlamps (y = 0.602)
  const midShelfPts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * .765;
    const y = .602 + .005 * (s * s);
    midShelfPts.push([x, y, frontZ(x, y, -.012)]);
  }
  darkChromeParts.push(makeRibbon('B9 headlamp lower chrome shelf', midShelfPts, .0055, darkChrome, -1));

  // Continuous horizontal LED DRL light bar (left & right of central VW emblem)
  for (const side of [-1, 1] as const) {
    const barPts: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const x = side * T.MathUtils.lerp(.062, .435, i / 6);
      const y = .658;
      barPts.push([x, y, frontZ(x, y, -.011)]);
    }
    const bar = tagLight(makeRibbon('B9 front through-DRL light bar', barPts, .008, drlMat, -1), 'position');
    root.add(bar);
    lights.drls.push(bar);
  }

  // Central illuminated 3D VW roundel (Atlas Region B: u: 0.52..0.73, v: 0.52..0.98)
  const frontBadge = surfaceGrid('B9 front VW emblem', 4, 6, (u, v) => {
    const x = (v - .5) * .102;
    const y = .658 + (u - .5) * .102;
    return [x, y, frontZ(x, y, -.014)];
  }, atlasMat);
  setMagotanUVRegion(frontBadge, .52, .52, .73, .98, true);
  root.add(frontBadge);

  const badgeGlowPts: P[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const x = Math.cos(a) * .051;
    const y = .658 + Math.sin(a) * .051;
    badgeGlowPts.push([x, y, frontZ(x, y, -.015)]);
  }
  const frontBadgeGlow = tagLight(makeRibbon('B9 front VW emblem glow ring', badgeGlowPts, .0035, drlMat, -1), 'position');
  root.add(frontBadgeGlow);
  lights.drls.push(frontBadgeGlow);

  // 5.2 Wide Lower Trapezoidal Sport-Executive Bumper Intake (x = -0.58..+0.58, y = 0.245..0.500)
  // Uses Atlas Region A (u: 0.02..0.48, v: 0.52..0.98)
  const lowerIntake = surfaceGrid('B9 lower trapezoidal intake mesh', 4, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(.245, .500, u);
    const halfW = T.MathUtils.lerp(.58, .52, u);
    const x = s * halfW;
    return [x, y, frontZ(x, y, -.005)];
  }, atlasMat);
  setMagotanUVRegion(lowerIntake, .02, .52, .48, .98, true);
  lowerIntake.userData.vehicleBodyPart = 'body';
  root.add(lowerIntake);

  // Gloss-black intake perimeter surround + 3 bold horizontal satin-chrome & dark-chrome slats
  const intakeTopPts: P[] = [], splitterPts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    intakeTopPts.push([s * .53, .502, frontZ(s * .53, .502, -.012)]);
    splitterPts.push([s * .76, .232, frontZ(s * .76, .232, -.014)]);
  }
  glossBlackParts.push(makeRibbon('B9 lower intake top frame', intakeTopPts, .010, glossBlack, -1));
  blackTrimParts.push(makeRibbon('B9 front lower aero splitter', splitterPts, .015, black, -1));
  satinTrimParts.push(makeRibbon('B9 front lower chrome splitter blade', splitterPts.map(([x, y, z]) => [x, y + .013, z - .003] as P), .0055, satin, -1));

  for (let row = 0; row < 3; row++) {
    const ry = .295 + row * .064;
    const hw = T.MathUtils.lerp(.55, .51, row / 2);
    const barPts: P[] = [];
    for (let i = 0; i <= 10; i++) {
      const s = (i / 10) * 2 - 1;
      const x = s * hw;
      barPts.push([x, ry, frontZ(x, ry, -.009)]);
    }
    satinTrimParts.push(makeRibbon(`B9 lower intake chrome slat ${row}`, barPts, .0055, row === 1 ? satin : darkChrome, -1));
  }

  // Central ADAS millimeter-wave radar module in lower grille
  glossBlackParts.push(surfaceGrid('B9 front ADAS radar sensor', 2, 2, (u, v) => {
    const x = (v - .5) * .120;
    const y = .352 + (u - .5) * .078;
    return [x, y, frontZ(x, y, -.011)];
  }, glossBlack));

  // Front showroom plate "MAGOTAN" mounted on the protruding 3D mid-bumper beam (y = 0.505..0.592)
  // Uses Atlas Region D (u: 0.02..0.48, v: 0.02..0.48)
  const frontPlateBack = surfaceGrid('B9 front plate plinth', 2, 6, (u, v) => {
    const x = (v - .5) * .445;
    const y = .550 + (u - .5) * .084;
    return [x, y, frontZ(x, y, -.007)];
  }, black);
  root.add(frontPlateBack);
  const frontPlate = surfaceGrid('B9 front showroom plate', 2, 6, (u, v) => {
    const x = (v - .5) * .415;
    const y = .550 + (u - .5) * .072;
    return [x, y, frontZ(x, y, -.011)];
  }, atlasMat);
  setMagotanUVRegion(frontPlate, .02, .02, .48, .48, true);
  root.add(frontPlate);

  // 5.3 Sculpted Outer C-Blade Air Curtains & Matrix LED Headlamps (Left & Right)
  for (const side of [-1, 1] as const) {
    const turnMat = side < 0 ? turnLMat : turnRMat;
    const turnKey = side < 0 ? 'left' : 'right';
    const turnBucket = side < 0 ? lights.turnLeft : lights.turnRight;

    // Deep dark outer air-curtain intake cavity (|x| = 0.55..0.75, y = 0.252..0.500)
    const airPocket = surfaceGrid('B9 outer air curtain cavity', 3, 4, (u, v) => {
      const y = T.MathUtils.lerp(.252, .500, u);
      const xIn = T.MathUtils.lerp(.56, .53, u);
      const xOut = T.MathUtils.lerp(.74, .755, u);
      const x = side * T.MathUtils.lerp(xIn, xOut, v);
      return [x, y, frontZ(x, y, -.006)];
    }, glossBlack);
    glossBlackParts.push(airPocket);

    // Horizontal aero splitter fin inside each outer air curtain
    const finPts: P[] = [
      [side * .548, .382, frontZ(side * .548, .382, -.010)],
      [side * .745, .388, frontZ(side * .745, .388, -.010)],
    ];
    satinTrimParts.push(makeRibbon('B9 air curtain horizontal fin', finPts, .0055, satin, -1));

    // Sharp angular C-shaped satin-chrome fang framing the outer air curtain
    const cFangPts: P[] = [
      [side * .53, .504, frontZ(side * .53, .504, -.013)],
      [side * .758, .510, frontZ(side * .758, .510, -.013)],
      [side * .752, .382, frontZ(side * .752, .382, -.013)],
      [side * .738, .250, frontZ(side * .738, .250, -.013)],
      [side * .55, .248, frontZ(side * .55, .248, -.013)],
    ];
    satinTrimParts.push(makeRibbon('B9 C-blade air curtain chrome surround', cFangPts, .0085, satin, -1));

    // IQ.Light Matrix LED headlamp dark housing (|x| = 0.43..0.76, y = 0.606..0.708)
    const lampBack = surfaceGrid('B9 Matrix headlamp housing', 3, 6, (u, v) => {
      const x = side * T.MathUtils.lerp(.43, .76, v);
      const y = T.MathUtils.lerp(.606, .706, u) + .005 * v;
      return [x, y, frontZ(x, y, -.006)];
    }, opticHousing);
    blackTrimParts.push(lampBack);

    // Twin 3D rectangular IQ.Light crystal projector modules (built via makeRibbon(..., -1)
    // so both left and right projectors always have outward -Z FrontSide normals!)
    for (const [x0, x1] of [[.465, .585], [.610, .730]] as const) {
      const bezelPts: P[] = [
        [side * x0, .656, frontZ(side * x0, .656, -.009)],
        [side * x1, .659, frontZ(side * x1, .659, -.009)],
      ];
      satinTrimParts.push(makeRibbon('B9 projector chrome bezel', bezelPts, .021, darkChrome, -1));

      const projPts: P[] = [
        [side * (x0 + .008), .656, frontZ(side * (x0 + .008), .656, -.011)],
        [side * (x1 - .008), .659, frontZ(side * (x1 - .008), .659, -.011)],
      ];
      const proj = tagLight(makeRibbon('B9 Matrix LED projector lens', projPts, .016, headMat, -1), 'head');
      root.add(proj);
      lights.headlights.push(proj);
    }

    // Upper L-hook DRL signature brow inside headlamp
    const drlPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const x = side * T.MathUtils.lerp(.435, .752, f);
      const y = .694 + .005 * f;
      drlPts.push([x, y, frontZ(x, y, -.011)]);
    }
    const drl = tagLight(makeRibbon('B9 headlamp upper DRL signature', drlPts, .007, drlMat, -1), 'position');
    root.add(drl);
    lights.drls.push(drl);

    // Lower sequential amber turn-signal bar inside headlamp
    const turnPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const x = side * T.MathUtils.lerp(.45, .74, f);
      const y = .618 + .004 * f;
      turnPts.push([x, y, frontZ(x, y, -.011)]);
    }
    const turn = tagLight(makeRibbon('B9 front sequential turn signal', turnPts, .006, turnMat, -1), turnKey);
    root.add(turn);
    turnBucket.push(turn);

    // Flush clear polycarbonate headlamp outer lens cover
    coverGlassParts.push(surfaceGrid('B9 headlamp clear lens', 3, 6, (u, v) => {
      const x = side * T.MathUtils.lerp(.43, .762, v);
      const y = T.MathUtils.lerp(.604, .708, u) + .005 * v;
      return [x, y, frontZ(x, y, -.013)];
    }, lampCover));

    // Continuous wraparound headlamp side wing connecting directly from outer headlamp edge (|x|=0.762) onto front fender
    const wingTop: P[] = [[side * .762, .712, frontZ(side * .762, .712, -.007)]];
    const wingBot: P[] = [[side * .762, .608, frontZ(side * .762, .608, -.007)]];
    for (let i = 1; i <= 4; i++) {
      const f = i / 4;
      const z = T.MathUtils.lerp(-2.34, -2.16, f);
      const [w] = sampleStation(z);
      const x = side * (w * 1.000 + .003);
      const yT = T.MathUtils.lerp(.714, .736, f);
      const yB = T.MathUtils.lerp(.616, .696, f);
      wingTop.push([x, yT, endSweepZ(z, w, yT)]);
      wingBot.push([x, yB, endSweepZ(z, w, yB)]);
    }
    blackTrimParts.push(makeCreasedStrip('B9 headlamp fender wraparound wing', wingBot, wingTop, opticHousing, side > 0));
    coverGlassParts.push(makeCreasedStrip('B9 headlamp fender wraparound lens', wingBot.map(([x, y, z]) => [x + side * .002, y, z] as P), wingTop.map(([x, y, z]) => [x + side * .002, y, z] as P), lampCover, side > 0));
  }

  // ── 6. 2024 MAGOTAN B9 CHISELED REAR FASCIA (Full-Width 3D Taillight + Recessed Alcove + Full Diffuser) ──
  // 6.1 Full-width dark ruby 3D taillight housing cavity (x = -0.77..+0.77, y = 0.810..0.910)
  // Uses Atlas Region E (u: 0.52..0.98, v: 0.02..0.48)
  const tailHousing = surfaceGrid('B9 full-width taillight housing', 3, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * .772;
    const y = T.MathUtils.lerp(.810, .910, u);
    return [x, y, rearZ(x, y, .005)];
  }, atlasMat);
  setMagotanUVRegion(tailHousing, .52, .02, .98, .48);
  tailHousing.userData.vehicleBodyPart = 'body';
  root.add(tailHousing);

  // Dark gloss perimeter trim framing the full-width taillight visor
  const tailTopFramePts: P[] = [], tailBotFramePts: P[] = [];
  for (let i = 0; i <= 16; i++) {
    const s = (i / 16) * 2 - 1;
    const x = s * .774;
    tailTopFramePts.push([x, .912, rearZ(x, .912, .008)]);
    tailBotFramePts.push([x, .808, rearZ(x, .808, .008)]);
  }
  glossBlackParts.push(makeRibbon('B9 taillight upper gloss frame', tailTopFramePts, .0045, glossBlack, 1));
  glossBlackParts.push(makeRibbon('B9 taillight lower gloss frame', tailBotFramePts, .0045, glossBlack, 1));

  // Full-width illuminated 3D chevron/X-wing LED taillight optic layer (with textureMaskedLight = true
  // so VehicleLighting preserves the chevron alphaMap and emissiveMap when illuminated!)
  const tailOptic = tagLight(surfaceGrid('B9 full-width LED taillight optics', 3, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * .765;
    const y = T.MathUtils.lerp(.815, .905, u);
    return [x, y, rearZ(x, y, .011)];
  }, tailOpticMat), 'tail', true);
  root.add(tailOptic);
  lights.taillights.push(tailOptic);

  // Flush smoked ruby acrylic outer lens cover over the through-taillight bar
  smokedCoverParts.push(surfaceGrid('B9 taillight smoked outer lens', 3, 16, (u, v) => {
    const s = v * 2 - 1;
    const x = s * .773;
    const y = T.MathUtils.lerp(.810, .910, u);
    return [x, y, rearZ(x, y, .013)];
  }, smokedCover));

  // Rear central VW emblem (Atlas Region B: u: 0.52..0.73, v: 0.52..0.98)
  const rearBadge = surfaceGrid('B9 rear VW emblem', 3, 4, (u, v) => {
    const x = (v - .5) * .088;
    const y = .860 + (u - .5) * .088;
    return [x, y, rearZ(x, y, .015)];
  }, atlasMat);
  setMagotanUVRegion(rearBadge, .52, .52, .73, .98);
  root.add(rearBadge);

  // Spaced "M A G O T A N" rear tailgate script below the through-taillight bar (Atlas Region C top)
  const rearScript = surfaceGrid('B9 rear MAGOTAN lettering', 2, 6, (u, v) => {
    const x = (v - .5) * .28;
    const y = .786 + (u - .5) * .026;
    return [x, y, rearZ(x, y, .008)];
  }, atlasMat);
  setMagotanUVRegion(rearScript, .76, .83, .99, .95);
  root.add(rearScript);

  // High-mount third brake light at top of rear windshield
  const chmslPts: P[] = [];
  for (let i = 0; i <= 6; i++) {
    const s = (i / 6) * 2 - 1;
    chmslPts.push([s * .19, 1.370, 1.315]);
  }
  const chmsl = tagLight(makeRibbon('B9 high-mount brake light', chmslPts, .009, brakeMat, 1), 'brake');
  root.add(chmsl);
  lights.brakeLights.push(chmsl);

  // Left & right rear brake light segments, amber turn signals, and white reverse lamps
  // Recessed slightly behind tailOptic (0.0085 vs 0.011) so the X-wing tail mask stays crisp in front!
  for (const side of [-1, 1] as const) {
    const turnMat = side < 0 ? turnLMat : turnRMat;
    const turnKey = side < 0 ? 'left' : 'right';
    const turnBucket = side < 0 ? lights.turnLeft : lights.turnRight;

    const brakePts: P[] = [];
    const turnPts: P[] = [];
    const revPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const x = side * T.MathUtils.lerp(.26, .75, f);
      brakePts.push([x, .872, rearZ(x, .872, .0085)]);
      turnPts.push([x, .830, rearZ(x, .830, .0095)]);
      const xr = side * T.MathUtils.lerp(.30, .60, f);
      revPts.push([xr, .816, rearZ(xr, .816, .0095)]);
    }
    const brk = tagLight(makeRibbon('B9 rear brake lamp segment', brakePts, .009, brakeMat, 1), 'brake');
    const trn = tagLight(makeRibbon('B9 rear turn signal segment', turnPts, .0055, turnMat, 1), turnKey);
    const rev = tagLight(makeRibbon('B9 rear reverse lamp segment', revPts, .005, revMat, 1), 'reverse');
    root.add(brk, trn, rev);
    lights.brakeLights.push(brk);
    turnBucket.push(trn);
    lights.reverseLights.push(rev);

    // Continuous wraparound taillight side spear connecting directly from outer taillight edge (|x|=0.773) onto rear quarter
    const tailWingTop: P[] = [[side * .773, .910, rearZ(side * .773, .910, .009)]];
    const tailWingBot: P[] = [[side * .773, .810, rearZ(side * .773, .810, .009)]];
    for (let i = 1; i <= 4; i++) {
      const f = i / 4;
      const z = T.MathUtils.lerp(2.35, 2.16, f);
      const [w] = sampleStation(z);
      const x = side * (w * 1.000 + .003);
      const yT = T.MathUtils.lerp(.910, .918, f);
      const yB = T.MathUtils.lerp(.816, .876, f);
      tailWingTop.push([x, yT, endSweepZ(z, w, yT)]);
      tailWingBot.push([x, yB, endSweepZ(z, w, yB)]);
    }
    smokedCoverParts.push(makeCreasedStrip('B9 taillight quarter wraparound wing', tailWingBot, tailWingTop, reflectorRed, side < 0));
  }

  // 6.2 Sculpted 3D Recessed Trapezoidal Rear License Plate Alcove (y = 0.515..0.680, x = -0.36..+0.36)
  const alcoveOuter: P[] = [
    [-.38, .685, rearZ(-.38, .685, .009)],
    [.38, .685, rearZ(.38, .685, .009)],
    [.34, .512, rearZ(.34, .512, .009)],
    [-.34, .512, rearZ(-.34, .512, .009)],
    [-.38, .685, rearZ(-.38, .685, .009)],
  ];
  const alcoveInner: P[] = [
    [-.32, .658, rearZ(-.32, .658, .003)],
    [.32, .658, rearZ(.32, .658, .003)],
    [.29, .530, rearZ(.29, .530, .003)],
    [-.29, .530, rearZ(-.29, .530, .003)],
    [-.32, .658, rearZ(-.32, .658, .003)],
  ];
  paintedTrimParts.push(makeCreasedStrip('B9 rear plate alcove bevel surround', alcoveOuter, alcoveInner, paint, true));

  const rearPlateBack = surfaceGrid('B9 rear plate alcove backing', 2, 6, (u, v) => {
    const x = (v - .5) * .445;
    const y = .595 + (u - .5) * .104;
    return [x, y, rearZ(x, y, .007)];
  }, black);
  root.add(rearPlateBack);
  const rearPlate = surfaceGrid('B9 rear showroom plate', 2, 6, (u, v) => {
    const x = (v - .5) * .415;
    const y = .595 + (u - .5) * .086;
    return [x, y, rearZ(x, y, .011)];
  }, atlasMat);
  setMagotanUVRegion(rearPlate, .02, .02, .48, .48);
  root.add(rearPlate);

  // 6.3 Full-Width Gloss-Black Rear Lower Valance, Red Reflex Strip & Dual Chrome Diffuser (y = 0.332..0.432)
  const diffuserMesh = surfaceGrid('B9 rear lower gloss diffuser', 3, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(.332, .432, u);
    const halfW = T.MathUtils.lerp(.74, .765, u);
    const x = s * halfW;
    return [x, y, rearZ(x, y, .006)];
  }, glossBlack);
  glossBlackParts.push(diffuserMesh);

  // Full-width satin-chrome diffuser upper accent blade (y = 0.432, x = -0.765..+0.765)
  const diffChromePts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * .765;
    diffChromePts.push([x, .432, rearZ(x, .432, .010)]);
  }
  satinTrimParts.push(makeRibbon('B9 rear diffuser chrome blade', diffChromePts, .0055, satin, 1));

  // Full-width slim red reflex reflector strip above the diffuser blade (y = 0.462)
  for (const side of [-1, 1] as const) {
    const reflPts: P[] = [];
    for (let i = 0; i <= 5; i++) {
      const x = side * T.MathUtils.lerp(.38, .755, i / 5);
      reflPts.push([x, .462, rearZ(x, .462, .009)]);
    }
    root.add(makeRibbon('B9 rear bumper red reflector', reflPts, .006, reflectorRed, 1));

    // Left & right trapezoidal satin-chrome exhaust finishers integrated into lower diffuser
    const exTop: P[] = [], exBot: P[] = [];
    for (let i = 0; i <= 4; i++) {
      const f = i / 4;
      const x = side * T.MathUtils.lerp(.46, .65, f);
      exTop.push([x, .382, rearZ(x, .382, .011)]);
      exBot.push([x, .348, rearZ(x, .348, .011)]);
    }
    satinTrimParts.push(makeRibbon('B9 exhaust chrome upper frame', exTop, .0045, satin, 1));
    satinTrimParts.push(makeRibbon('B9 exhaust chrome lower frame', exBot, .0045, satin, 1));
  }

  root.add(joinMeshes('B9 side window glass', sideGlassParts, glass, false));
  root.add(joinMeshes('B9 painted pillars and door handles', paintedTrimParts, paint));
  root.add(joinMeshes('B9 dark exterior trim and liners', blackTrimParts, black));
  root.add(joinMeshes('B9 gloss black exterior accents', glossBlackParts, glossBlack));
  root.add(joinMeshes('B9 satin chrome exterior brightwork', satinTrimParts, satin));
  root.add(joinMeshes('B9 dark chrome exterior accents', darkChromeParts, darkChrome));
  root.add(joinMeshes('B9 clear headlamp covers', coverGlassParts, lampCover, false));
  root.add(joinMeshes('B9 smoked taillight covers', smokedCoverParts, smokedCover, false));

  return lights;
}

/** Aerodynamic door-shoulder mounted 2024 Magotan B9 side mirror assembly with LED turn repeater. */
export function buildMagotanB9SideMirror(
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
  const black = new T.MeshStandardMaterial({ color: 0x11161c, roughness: .42, metalness: .14, side: T.DoubleSide });
  const repeaterMat = new T.MeshStandardMaterial({
    color: 0xf6ebd2, emissive: 0x3b2400, emissiveIntensity: .18, roughness: .20, side: T.DoubleSide,
  });

  const [w, h] = mirrorConfig.size;
  const depth = mirrorConfig.housingDepth;

  // Chiseled B9 upper painted cap + dark lower aerodynamic base + LED turn signal strip
  const cap = makeBox([w + .024, h * .64, depth], [0, h * .18, -depth * .52], paint);
  cap.name = `${side} mirror painted cap`;
  const lower = makeBox([w + .018, h * .42, depth * .92], [0, -h * .28, -depth * .48], black);
  lower.name = `${side} mirror lower base`;
  const bezel = makeBox([w + .014, h + .014, .016], [0, 0, -.009], black);
  bezel.name = `${side} mirror bezel`;
  const led = tagLight(makeBox([w * .78, .009, .018], [sign * .014, h * .08, -depth - .002], repeaterMat), side);
  led.name = `${side} mirror LED repeater`;

  group.add(cap, lower, bezel, led);
  group.traverse(o => { o.userData.vehicleBodyPart = 'mirror-housing'; });
  exteriorRoot.add(group);

  // Door-shoulder aerodynamic stalk pedestal mounted below beltline
  const mountPos = mirrorConfig.mountPosition ?? [
    mirrorConfig.position[0] - sign * .11,
    mirrorConfig.position[1] - .05,
    mirrorConfig.position[2] - .02,
  ];
  const start = new T.Vector3(...mountPos);
  const end = new T.Vector3(...mirrorConfig.position);
  const mid = start.clone().lerp(end, .52);
  const stalk = makeBox([.125, .030, .048], [mid.x, mid.y - .014, mid.z], black, [0, 0, sign * .30]);
  stalk.name = `${side} mirror door-shoulder stalk`;
  stalk.userData.vehicleBodyPart = 'mirror-housing';
  const foot = makeBox([.032, .046, .088], [start.x, start.y - .012, start.z], black);
  foot.name = `${side} mirror door mount foot`;
  foot.userData.vehicleBodyPart = 'mirror-housing';
  exteriorRoot.add(stalk, foot);

  const surface: MirrorSurfaceMesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshStandardMaterial({ color: 0xaabac8, metalness: .95, roughness: .03 }),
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
