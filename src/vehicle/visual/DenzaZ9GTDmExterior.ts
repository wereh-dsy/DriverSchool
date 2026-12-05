import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceGrid, surfaceMesh } from './SurfaceVehicleGeometry';
import { vehiclePaint, vehicleGlass } from './VehicleMaterials';
import type { InstrumentTelemetry } from './InstrumentCluster';
import type { VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

// ── UNIFIED PARAMETRIC DATUM TABLES (5195 x 1990 x 1490 mm, WB 3125 mm) ───────
// Origin at axle midpoint; front axle = -1.5625, rear axle = +1.5625, halfL = 2.5975.
// BODY: [z, maxHalfW (at crease), beltY, beltHalfW, creaseY, sillY]
const BODY: readonly (readonly number[])[] = [
  [-2.5975, 0.790, 0.625, 0.720, 0.440, 0.215],
  [-2.4200, 0.905, 0.715, 0.825, 0.540, 0.195],
  [-2.1400, 0.968, 0.790, 0.880, 0.630, 0.190],
  [-1.8200, 0.988, 0.848, 0.900, 0.695, 0.190],
  [-1.5625, 0.994, 0.880, 0.906, 0.730, 0.192],
  [-1.1200, 0.980, 0.935, 0.908, 0.765, 0.190],
  [-0.5000, 0.968, 0.952, 0.905, 0.778, 0.188],
  [ 0.2800, 0.972, 0.968, 0.908, 0.792, 0.190],
  [ 1.0400, 0.988, 0.988, 0.916, 0.810, 0.196],
  [ 1.5625, 0.995, 1.002, 0.918, 0.822, 0.204],
  [ 1.9800, 0.976, 0.994, 0.892, 0.798, 0.222],
  [ 2.3000, 0.922, 0.968, 0.838, 0.742, 0.258],
  [ 2.5000, 0.858, 0.935, 0.785, 0.680, 0.300],
  [ 2.5975, 0.795, 0.895, 0.745, 0.615, 0.340],
];

// CANOPY: [z, roofCenterY, roofHalfW, transverseCrown]
// Single continuous shooting-brake greenhouse spine from cowl (-1.08) through
// steeply raked A-pillar, panoramic roof arch, sleek tapering D-pillar to tailgate (2.34).
const CANOPY: readonly (readonly number[])[] = [
  [-1.08, 0.938, 0.880, 0.014],
  [-0.76, 1.158, 0.785, 0.028],
  [-0.38, 1.386, 0.692, 0.038],
  [ 0.08, 1.452, 0.684, 0.042],
  [ 0.62, 1.454, 0.676, 0.040],
  [ 1.18, 1.422, 0.658, 0.036],
  [ 1.66, 1.352, 0.630, 0.030],
  [ 2.04, 1.192, 0.695, 0.022],
  [ 2.34, 0.982, 0.818, 0.014],
];

/** Shared exterior body & canopy datum helpers so interior trim never pokes through glass/skin. */
export function denzaBodySample(z: number): number[] {
  return sampleSpline(BODY, z);
}

export function denzaCanopyPoint(a: number, z: number): P {
  const s = sampleSpline(CANOPY, z);
  const frontWrap = T.MathUtils.clamp((z + 1.08) / 0.70, 0, 1);
  const rearWrap = T.MathUtils.clamp((2.34 - z) / 0.68, 0, 1);
  const zCurve = 0.036 * a * a * Math.sin(frontWrap * Math.PI) - 0.026 * a * a * Math.sin(rearWrap * Math.PI);
  return [a * s[2]!, s[1]! - s[3]! * a * a, z + zCurve];
}

export function denzaWindshieldBase(a: number): P {
  return denzaCanopyPoint(T.MathUtils.clamp(a, -1, 1), -1.08);
}

/** Monotone cubic Hermite spline sampling — smooth curves without overshoot. */
function sampleSpline(stations: readonly (readonly number[])[], z: number): number[] {
  let i = 0;
  while (i < stations.length - 2 && stations[i + 1]![0]! < z) i++;
  const a = stations[i]!, b = stations[i + 1]!;
  const h = Math.max(1e-6, b[0]! - a[0]!);
  const t = T.MathUtils.clamp((z - a[0]!) / h, 0, 1);
  const t2 = t * t, t3 = t2 * t;
  return a.map((v, k) => {
    if (k === 0) return z;
    const tangent = (j: number) => {
      if (j === 0) return (stations[1]![k]! - stations[0]![k]!) / (stations[1]![0]! - stations[0]![0]!);
      if (j === stations.length - 1) return (stations[j]![k]! - stations[j - 1]![k]!) / (stations[j]![0]! - stations[j - 1]![0]!);
      const p = stations[j - 1]!, q = stations[j]!, r = stations[j + 1]!;
      const l = (q[k]! - p[k]!) / (q[0]! - p[0]!), u = (r[k]! - q[k]!) / (r[0]! - q[0]!);
      return l * u <= 0 ? 0 : (2 * l * u) / (l + u);
    };
    const m0 = tangent(i), m1 = tangent(i + 1);
    return (2 * t3 - 3 * t2 + 1) * v + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * b[k]! + (t3 - t2) * h * m1;
  });
}

function ensureOutwardWinding(mesh: T.Mesh): T.Mesh {
  const p = mesh.geometry.getAttribute('position');
  const n = mesh.geometry.getAttribute('normal');
  let outward = 0;
  for (let i = 0; i < p.count; i++) {
    outward += p.getX(i) * n.getX(i) + (p.getY(i) - 0.65) * n.getY(i) + p.getZ(i) * n.getZ(i);
  }
  if (outward < 0 && mesh.geometry.index) {
    const idx = mesh.geometry.index;
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, b);
    }
    mesh.geometry.computeVertexNormals();
  }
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

function setUVRegion(mesh: T.Mesh, u0: number, v0: number, u1: number, v1: number, flipX = false): T.Mesh {
  const uv = mesh.geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = flipX ? 1 - uv.getX(i) : uv.getX(i);
    const v = 1 - uv.getY(i);
    uv.setXY(i, T.MathUtils.lerp(u0, u1, u), T.MathUtils.lerp(v0, v1, v));
  }
  uv.needsUpdate = true;
  return mesh;
}

function createDenzaExteriorAtlas(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 512;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.fillStyle = '#090e12'; ctx.fillRect(0, 0, 1024, 512);

  // Region A (0..512, 0..256): DM active lower grille louver & honeycomb mesh
  const gGrad = ctx.createLinearGradient(0, 0, 0, 256);
  gGrad.addColorStop(0, '#05080b'); gGrad.addColorStop(0.5, '#111920'); gGrad.addColorStop(1, '#060a0d');
  ctx.fillStyle = gGrad; ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = 'rgba(185,208,218,0.16)'; ctx.lineWidth = 3;
  for (let y = 24; y < 240; y += 26) {
    ctx.beginPath(); ctx.moveTo(14, y); ctx.lineTo(498, y); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 2;
  for (let x = 20; x < 498; x += 20) {
    ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x + 10, 246); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 10, 10); ctx.lineTo(x, 246); ctx.stroke();
  }

  // Region B (512..768, 0..256): Crisp DENZA lotus-drop chrome emblem
  ctx.fillStyle = '#0d1519'; ctx.fillRect(512, 0, 256, 256);
  ctx.strokeStyle = '#e4edf2'; ctx.lineWidth = 10;
  ctx.beginPath(); ctx.arc(640, 128, 76, Math.PI * 0.14, Math.PI * 0.86); ctx.stroke();
  ctx.beginPath(); ctx.arc(640, 128, 76, Math.PI * 1.14, Math.PI * 1.86); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(640, 54); ctx.quadraticCurveTo(678, 128, 640, 202);
  ctx.quadraticCurveTo(602, 128, 640, 54);
  ctx.stroke();
  ctx.fillStyle = '#edf5f9';
  ctx.beginPath(); ctx.arc(640, 128, 11, 0, Math.PI * 2); ctx.fill();

  // Region C (768..1024, 0..256): Rear DENZA Z9GT e³ wordmark
  ctx.fillStyle = '#10181c'; ctx.fillRect(768, 0, 256, 256);
  ctx.fillStyle = '#eaf2f6'; ctx.font = '600 44px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('DENZA', 896, 100);
  ctx.fillStyle = '#b4c5cc'; ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Z9GT · e³', 896, 162);

  // Region D (0..512, 256..512): NEV Showroom Plate "腾势 Z9GT DM"
  const pGrad = ctx.createLinearGradient(0, 256, 0, 512);
  pGrad.addColorStop(0, '#eef7f3'); pGrad.addColorStop(0.55, '#bce2d0'); pGrad.addColorStop(1, '#6eb898');
  ctx.fillStyle = pGrad; ctx.fillRect(14, 272, 484, 224);
  ctx.strokeStyle = '#0e1e24'; ctx.lineWidth = 10; ctx.strokeRect(18, 276, 476, 216);
  ctx.fillStyle = '#0c1920'; ctx.font = 'bold 54px "Microsoft YaHei", "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('腾势 Z9GT DM', 256, 386);

  // Region E (512..1024, 256..512): Smoked deep-ruby Hourglass tail lamp housing
  const tGrad = ctx.createLinearGradient(512, 256, 512, 512);
  tGrad.addColorStop(0, '#120406'); tGrad.addColorStop(0.5, '#340810'); tGrad.addColorStop(1, '#0e0305');
  ctx.fillStyle = tGrad; ctx.fillRect(512, 256, 512, 256);
  ctx.strokeStyle = 'rgba(240, 48, 60, 0.36)'; ctx.lineWidth = 3;
  for (let i = 0; i < 18; i++) {
    const sx = 528 + i * 27;
    ctx.beginPath(); ctx.moveTo(sx, 270); ctx.lineTo(sx, 496); ctx.stroke();
  }

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

/** Signature Denza Z9GT "时光沙漏" (Time Hourglass) symmetrical crystal LED tail mask. */
function createDenzaTailMask(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 1024, 256);

  // Razor-sharp full-width upper & lower crystal LED light blades
  ctx.fillStyle = '#f4f4f4'; ctx.fillRect(18, 34, 988, 16);
  ctx.fillStyle = '#d6d6d6'; ctx.fillRect(18, 202, 988, 14);
  ctx.fillStyle = '#a8a8a8'; ctx.fillRect(360, 118, 304, 14);

  // Symmetrical "时光沙漏" (Time Hourglass) crystal segments flanking the emblem
  const drawHourglassWing = (xStart: number, xEnd: number, dir: 1 | -1) => {
    const count = 5;
    const span = Math.abs(xEnd - xStart);
    for (let i = 0; i < count; i++) {
      const f = i / (count - 1);
      const cx = xStart + dir * (span * f);
      const halfH = 30 + 38 * (1 - f * 0.58);
      const w = 24 - f * 5.5;
      ctx.fillStyle = i < 3 ? '#ffffff' : '#dddddd';
      ctx.beginPath();
      ctx.moveTo(cx - w, 128 - halfH);
      ctx.lineTo(cx + w, 128 - halfH);
      ctx.lineTo(cx + w * 0.30, 128);
      ctx.lineTo(cx + w, 128 + halfH);
      ctx.lineTo(cx - w, 128 + halfH);
      ctx.lineTo(cx - w * 0.30, 128);
      ctx.closePath();
      ctx.fill();
    }
  };
  drawHourglassWing(52, 326, 1);
  drawHourglassWing(972, 698, -1);

  const tex = new T.CanvasTexture(cv);
  tex.anisotropy = 4;
  return tex;
}

/**
 * 2026 Denza Z9GT DM 易三方闪充尊荣型 exterior.
 * Built from unified Monotone Hermite BODY + CANOPY spline surfaces so the
 * hood, A-pillars, arched shooting-brake roofline, flush B-pillar, C/D-pillar
 * haunches, roof LiDAR fairing, crane-wing spoiler and Z-crease flanks join
 * seamlessly with crisp OEM sculptural tension and moderate geometry count.
 */
export function buildDenzaZ9GTDmExterior(root: T.Group, c: VehicleVisualConfig): void {
  const paint = vehiclePaint(c.body.color, {
    side: T.DoubleSide, metalness: 0.54, roughness: 0.20,
    clearcoat: 0.90, clearcoatRoughness: 0.11, envMapIntensity: 1.12, shadowSide: T.FrontSide,
  });
  paint.name = 'Denza Z9GT Fjord Green metallic clearcoat';

  const matteBlack = new T.MeshStandardMaterial({ color: 0x0f1419, roughness: 0.52, metalness: 0.08, side: T.DoubleSide });
  const glossBlack = new T.MeshPhysicalMaterial({ color: 0x090d12, roughness: 0.14, metalness: 0.18, clearcoat: 0.72, side: T.DoubleSide });
  const satin = new T.MeshStandardMaterial({ color: 0xc8d2d8, metalness: 0.86, roughness: 0.20, side: T.DoubleSide });
  const glass = vehicleGlass(c.windowGlass?.color ?? 0x203236, c.windowGlass?.windowOpacity ?? 0.30);
  const frontGlass = glass.clone();
  frontGlass.opacity = c.windowGlass?.windshieldOpacity ?? 0.14;
  frontGlass.roughness = 0.06; frontGlass.clearcoat = 0.75;
  const rearGlass = glass.clone();
  rearGlass.opacity = 0.84; rearGlass.color.setHex(0x162426);
  const roofGlass = glass.clone();
  roofGlass.opacity = 0.94; roofGlass.color.setHex(0x0b1518);

  const lampCover = new T.MeshPhysicalMaterial({
    color: 0xdcebf2, roughness: 0.06, metalness: 0.12, clearcoat: 0.85,
    transparent: true, opacity: 0.22, side: T.DoubleSide, depthWrite: false,
  });
  const optic = new T.MeshStandardMaterial({ color: 0x131a21, roughness: 0.18, metalness: 0.15, side: T.DoubleSide });
  const adasBlue = new T.MeshStandardMaterial({
    color: 0x1aa8ff, emissive: 0x16bcff, emissiveIntensity: 1.75, roughness: 0.18, toneMapped: false,
  });
  const reflectorRed = new T.MeshStandardMaterial({ color: 0xa21620, roughness: 0.25, metalness: 0.16 });

  const atlas = createDenzaExteriorAtlas();
  const tailMask = createDenzaTailMask();
  const atlasMat = new T.MeshStandardMaterial({
    color: 0xffffff, map: atlas ?? undefined, roughness: 0.30, metalness: 0.28, side: T.DoubleSide,
  });
  const tailOpticMat = new T.MeshStandardMaterial({
    color: 0x1b070a, alphaMap: tailMask ?? undefined, emissiveMap: tailMask ?? undefined,
    alphaTest: 0.08, roughness: 0.18, side: T.DoubleSide,
  });

  const halfL = c.dimensions.length * 0.5; // 2.5975
  const frontAxleZ = -c.wheelBase * 0.5;   // -1.5625
  const rearAxleZ = c.wheelBase * 0.5;     // +1.5625
  const archR = c.wheelRadius + c.body.wheelArchClearance;

  const add = (mesh: T.Mesh, part: string, key?: string, masked = false): T.Mesh => {
    mesh.userData.vehicleBodyPart = part;
    if (part === 'glass') mesh.castShadow = false;
    if (key) {
      mesh.userData.refinedOptics = true;
      mesh.userData.lightingKey = key;
      if (masked) mesh.userData.textureMaskedLight = true;
      mesh.castShadow = false;
    }
    root.add(mesh);
    return mesh;
  };

  // Smooth corner wrap at front & rear bumper edges
  const cornerZ = (x: number, z: number): number =>
    z + (z < 0 ? 0.14 : -0.12) * Math.pow(Math.abs(x) / 0.995, 2.8) * T.MathUtils.smoothstep(Math.abs(z), 2.12, halfL);

  const archCut = (z: number): number => {
    const dist = Math.min(Math.abs(z - frontAxleZ), Math.abs(z - rearAxleZ));
    if (dist < archR) return Math.max(0.20, c.wheelRadius + Math.sqrt(Math.max(0, archR * archR - dist * dist)));
    return sampleSpline(BODY, z)[5]!;
  };

  // Shared flank surface evaluator with sharp Denza Z9GT "Z" diagonal crease & muscular shoulder haunch
  const flankPoint = (sign: number, z: number, height: number): P => {
    const s = sampleSpline(BODY, z);
    const maxW = s[1]!, beltY = s[2]!, beltW = s[3]!, creaseY = s[4]!, sillY = s[5]!;
    const top = Math.max(beltY, archCut(z) + 0.016);
    let half: number;
    if (height <= creaseY) {
      const u = T.MathUtils.clamp((height - sillY) / Math.max(0.05, creaseY - sillY), 0, 1);
      // Lower rocker tuck-in rising cleanly to a crisp character crease
      half = maxW * (0.915 + 0.085 * Math.pow(u, 0.58));
      // Signature Z9GT diagonal "Z" wind-carved bodyside scoop between axles
      if (z > -1.08 && z < 1.15) {
        const zt = (z + 1.08) / 2.23;
        const zCreaseH = 0.34 + 0.30 * Math.pow(zt, 1.35);
        const distToZ = height - zCreaseH;
        const scoop = Math.exp(-Math.pow((distToZ + 0.05) / 0.11, 2)) * Math.sin(zt * Math.PI);
        const ridge = Math.exp(-Math.pow((distToZ - 0.04) / 0.055, 2)) * Math.sin(zt * Math.PI);
        half += -0.022 * scoop + 0.012 * ridge;
      }
    } else {
      const u = T.MathUtils.clamp((height - creaseY) / Math.max(0.05, top - creaseY), 0, 1);
      // Sharp faceted upper shoulder bevel into beltline (authentic GT tension!)
      half = T.MathUtils.lerp(maxW, beltW, Math.pow(u, 1.45));
    }
    // Muscular rear fender haunch flare over rear wheel
    const rearFlare = 0.018 * Math.exp(-Math.pow((z - rearAxleZ) / 0.52, 2)) *
      Math.exp(-Math.pow((height - creaseY) / 0.18, 2));
    return [sign * (half + rearFlare), height, cornerZ(half, z)];
  };

  // Single unified greenhouse canopy surface evaluator (a in [-1, 1], z in [-1.08, 2.34])
  const canopyPoint = denzaCanopyPoint;

  // Exact watertight boundary helpers: front/rear fascias stitch vertex-for-vertex onto flankPoint(±1, ±halfL, y)!
  const frontEdge = (y: number): P => flankPoint(1, -halfL, T.MathUtils.clamp(y, 0.215, 0.625));
  const rearEdge = (y: number): P => flankPoint(1, halfL, T.MathUtils.clamp(y, 0.340, 0.895));
  const frontZ = (x: number, y: number, offset = 0): number => {
    const [ex, , ez] = frontEdge(y);
    const t = T.MathUtils.clamp(Math.abs(x) / Math.max(0.1, ex), 0, 1);
    const centerZ = -halfL - 0.022 * Math.exp(-Math.pow((y - 0.52) / 0.16, 2));
    return T.MathUtils.lerp(centerZ, ez, Math.pow(t, 2.4)) + offset;
  };
  const rearZ = (x: number, y: number, offset = 0): number => {
    const [ex, , ez] = rearEdge(y);
    const t = T.MathUtils.clamp(Math.abs(x) / Math.max(0.1, ex), 0, 1);
    const centerZ = halfL + 0.016 * Math.exp(-Math.pow((y - 0.72) / 0.22, 2));
    return T.MathUtils.lerp(centerZ, ez, Math.pow(t, 2.4)) + offset;
  };

  const glossParts: T.Mesh[] = [];
  const matteParts: T.Mesh[] = [];
  const satinParts: T.Mesh[] = [];
  const paintedParts: T.Mesh[] = [];

  // ── 1. SCULPTED FLANKS, ROLLED WHEEL ARCHES & LOWER ROCKER SILLS ──────────
  for (const sign of [-1, 1]) {
    const label = sign < 0 ? 'Left' : 'Right';
    const flankMesh = ensureOutwardWinding(surfaceGrid(`${label} Denza Z9GT sculpted flank`, 36, 12, (u, v) => {
      const z = T.MathUtils.lerp(-halfL, halfL, u);
      const low = archCut(z);
      const top = Math.max(low + 0.018, sampleSpline(BODY, z)[2]!);
      return flankPoint(sign, z, T.MathUtils.lerp(low, top, v));
    }, paint));
    add(flankMesh, 'body');

    // Crisp gloss-black Z-blade aero trim integrated flush into the lower door Z-crease
    const zBlade = surfaceGrid('Z aero blade', 16, 2, (u, v) => {
      const z = T.MathUtils.lerp(-1.06, 1.12, u);
      const hBase = 0.255 + 0.055 * u + (u > 0.72 ? (u - 0.72) * 0.42 : 0);
      const p = flankPoint(sign, z, hBase + v * 0.036);
      return [p[0] + sign * 0.005, p[1], p[2]];
    }, glossBlack);
    glossParts.push(zBlade);

    // Sculpted rolled wheel arches & 100%-sealed dark wheel-well acoustic liners (zero cabin peek-through!)
    for (const axle of [frontAxleZ, rearAxleZ]) {
      add(surfaceGrid(`${label} wheelhouse back`, 20, 3, (u, v) => {
        const a = T.MathUtils.lerp(-0.22, Math.PI + 0.22, u);
        const r = T.MathUtils.lerp(0.02, archR + 0.02, v);
        return [sign * 0.68, Math.max(0.20, c.wheelRadius + Math.sin(a) * r), axle + Math.cos(a) * r];
      }, matteBlack), 'wheel-liner');
      add(surfaceGrid(`${label} wheelhouse arch`, 22, 3, (u, v) => {
        const a = T.MathUtils.lerp(-0.22, Math.PI + 0.22, u);
        const r = archR - 0.002;
        return [sign * T.MathUtils.lerp(0.68, 0.965, v), Math.max(0.20, c.wheelRadius + Math.sin(a) * r), axle + Math.cos(a) * r];
      }, matteBlack), 'wheel-liner');
      const archLip = surfaceGrid(`${label} rolled arch lip`, 20, 2, (u, v) => {
        const a = u * Math.PI;
        const r = archR + v * 0.012;
        const p = flankPoint(sign, axle + Math.cos(a) * r, c.wheelRadius + Math.sin(a) * r);
        return [p[0] + sign * 0.003, p[1], p[2]];
      }, paint);
      paintedParts.push(archLip);
    }

    // Flush body-colored door handles + slim satin accent bar
    for (const hz of [-0.26, 0.72]) {
      const p = flankPoint(sign, hz, 0.865);
      const hMesh = surfaceGrid('Flush handle', 2, 2, (u, v) => [
        p[0] + sign * 0.004, p[1] + (v - 0.5) * 0.024, hz + (u - 0.5) * 0.165,
      ], paint);
      paintedParts.push(hMesh);
      const hTrim = surfaceGrid('Handle satin', 2, 2, (u, v) => [
        p[0] + sign * 0.006, p[1] + 0.011 + (v - 0.5) * 0.005, hz + (u - 0.5) * 0.145,
      ], satin);
      satinParts.push(hTrim);
    }

    // Flush tapered gloss-black GT rocker skirt (smoothly bounded inside wheel arches, zero boxy ends!)
    const rocker = surfaceGrid('Rocker aero sill', 16, 2, (u, v) => {
      const z = T.MathUtils.lerp(-1.12, 1.12, u);
      const s = sampleSpline(BODY, z);
      const low = Math.max(s[5]!, archCut(z));
      const p = flankPoint(sign, z, low + v * 0.044);
      return [p[0] + sign * 0.004, p[1] + 0.006, p[2]];
    }, glossBlack);
    glossParts.push(rocker);
  }

  // ── 2. CLAMSHELL GT HOOD (With Sharp Twin Fender Creases & Shark-Nose Seam) ──
  const hood = ensureOutwardWinding(surfaceGrid('Denza Z9GT clamshell hood', 16, 14, (u, v) => {
    const a = v * 2 - 1;
    const z = T.MathUtils.lerp(-halfL + 0.012, -1.08, u);
    const s = sampleSpline(BODY, z);
    const cEdge = canopyPoint(a, -1.08);
    const halfW = T.MathUtils.lerp(s[3]!, Math.abs(cEdge[0] / (Math.abs(a) || 1)), Math.pow(u, 4) * 0.45);
    const x = a * halfW;
    // Authentic Z9GT clamshell power-dome ridges flanking a taut central hood plane
    const powerRidge = 0.018 * Math.exp(-Math.pow((Math.abs(a) - 0.58) / 0.15, 2)) * Math.sin(u * Math.PI);
    const crown = 0.026 * (1 - a * a) * Math.sin(u * Math.PI * 0.88);
    const yBase = T.MathUtils.lerp(s[2]!, cEdge[1], Math.pow(u, 5));
    return [x, yBase + crown + powerRidge, cornerZ(x, z)];
  }, paint));
  add(hood, 'body');

  // ── 3. SEAMLESS GREENHOUSE: WINDSHIELD, PANORAMIC ROOF, A/B/C/D PILLARS & REAR GLASS ──
  // Windshield: strictly bounded by canopyPoint(a, z) for z in [-1.08, -0.38]
  add(surfaceGrid('Denza Z9GT windshield', 12, 10, (u, v) => {
    const z = T.MathUtils.lerp(-1.08, -0.38, u);
    const a = (v * 2 - 1) * 0.96;
    return canopyPoint(a, z);
  }, frontGlass), 'glass');

  // Full panoramic smoked-glass roof spanning z = -0.38 .. 1.66 (framed by painted cantrails)
  add(surfaceGrid('Denza Z9GT panoramic roof glass', 16, 10, (u, v) => {
    const z = T.MathUtils.lerp(-0.38, 1.66, u);
    const a = (v * 2 - 1) * 0.89;
    const p = canopyPoint(a, z);
    return [p[0], p[1] + 0.002, p[2]];
  }, roofGlass), 'body');

  // Shooting-brake steep hatchback rear glass strictly on canopyPoint(a, z) for z in [1.66, 2.34]
  add(surfaceGrid('Denza Z9GT tailgate rear glass', 10, 10, (u, v) => {
    const z = T.MathUtils.lerp(1.66, 2.34, u);
    const a = (v * 2 - 1) * 0.86;
    return canopyPoint(a, z);
  }, rearGlass), 'glass');

  // Seamless rear tailgate deck bridging rear glass bottom (z = 2.34) to rear fascia top (z = halfL)
  add(ensureOutwardWinding(surfaceGrid('Denza Z9GT rear tailgate deck', 6, 12, (u, v) => {
    const a = v * 2 - 1;
    const z = T.MathUtils.lerp(2.34, halfL - 0.01, u);
    const topEdge = canopyPoint(a, 2.34);
    const sEnd = sampleSpline(BODY, halfL);
    const x = T.MathUtils.lerp(topEdge[0], a * sEnd[3]!, u);
    const y = T.MathUtils.lerp(topEdge[1], sEnd[2]! + 0.018 * (1 - a * a), u);
    return [x, y, cornerZ(x, z)];
  }, paint)), 'body');

  // Continuous left & right greenhouse framing (ZERO boxy sticks — all shared canopy/BODY edges!)
  for (const sign of [-1, 1]) {
    const label = sign < 0 ? 'Left' : 'Right';

    // Continuous painted roof cantrail from A-pillar base (-1.08) smoothly into D-pillar & tailgate (2.34)
    const cantrail = ensureOutwardWinding(surfaceGrid(`${label} continuous roof cantrail`, 34, 3, (u, v) => {
      const z = T.MathUtils.lerp(-1.08, 2.34, u);
      const innerA = z < -0.38 ? 0.94 : z > 1.66 ? 0.85 : 0.89;
      const a = sign * T.MathUtils.lerp(innerA, 1.0, v);
      const p = canopyPoint(a, z);
      return [p[0], p[1] + 0.003 * (1 - v), p[2]];
    }, paint));
    add(cantrail, 'roof-rail');

    // Structural 4-sided swept A-pillar strictly flush inside canopyPoint(sign, z) (ZERO protruding top nub!)
    const aCorners = [[0.002, 0.002, 0.0], [-0.036, 0.002, 0.0], [-0.032, -0.026, 0.026], [0.002, -0.022, 0.024]] as const;
    const aPos: number[] = [], aUV: number[] = [], aIdx: number[] = [];
    const aSegs = 16;
    for (let i = 0; i <= aSegs; i++) {
      const p = canopyPoint(sign, T.MathUtils.lerp(-1.08, -0.38, i / aSegs));
      for (let j = 0; j < 4; j++) {
        const q = aCorners[j]!;
        aPos.push(p[0] + sign * q[0], p[1] + q[1], p[2] + q[2]);
        aUV.push(i / aSegs, j / 3);
      }
    }
    for (let i = 0; i < aSegs; i++) {
      for (let j = 0; j < 4; j++) {
        const a = i * 4 + j, b = i * 4 + (j + 1) % 4;
        aIdx.push(a, b, a + 4, b, b + 4, a + 4);
      }
    }
    add(surfaceMesh(`${label} Denza Z9GT swept A pillar`, aPos, aIdx, aUV, paint), 'pillar');

    // Frameless flush curved side glass spanning BODY beltline exactly to canopyPoint(sign, z)
    const addSideGlass = (name: string, z0: number, z1: number, segs: number) => add(surfaceGrid(name, segs, 5, (u, v) => {
      const z = T.MathUtils.lerp(z0, z1, u);
      const b = sampleSpline(BODY, z);
      const top = canopyPoint(sign, z);
      return [
        T.MathUtils.lerp(sign * (b[3]! - 0.006), top[0], v),
        T.MathUtils.lerp(b[2]! + 0.004, top[1], v),
        T.MathUtils.lerp(z, top[2], v),
      ];
    }, glass), 'glass');

    addSideGlass(`${label} front side glass`, -1.00, 0.24, 14);
    addSideGlass(`${label} rear side glass`, 0.34, 1.32, 12);
    addSideGlass(`${label} quarter shooting-brake glass`, 1.38, 1.88, 8);

    // Flush gloss-black B-pillar (curved to exact glass contour — ZERO protruding rectangle!)
    const bPillar = surfaceGrid(`${label} flush gloss B pillar`, 4, 5, (u, v) => {
      const z = T.MathUtils.lerp(0.235, 0.345, u);
      const b = sampleSpline(BODY, z);
      const top = canopyPoint(sign, z);
      return [
        T.MathUtils.lerp(sign * (b[3]! - 0.002), top[0] + sign * 0.002, v),
        T.MathUtils.lerp(b[2]! + 0.003, top[1], v),
        T.MathUtils.lerp(z, top[2], v),
      ];
    }, glossBlack);
    glossParts.push(bPillar);

    // Flush gloss-black C-pillar divider between rear door glass & quarter glass
    const cPillar = surfaceGrid(`${label} flush gloss C pillar`, 3, 5, (u, v) => {
      const z = T.MathUtils.lerp(1.315, 1.385, u);
      const b = sampleSpline(BODY, z);
      const top = canopyPoint(sign, z);
      return [
        T.MathUtils.lerp(sign * (b[3]! - 0.002), top[0] + sign * 0.002, v),
        T.MathUtils.lerp(b[2]! + 0.003, top[1], v),
        T.MathUtils.lerp(z, top[2], v),
      ];
    }, glossBlack);
    glossParts.push(cPillar);

    // Sculpted painted Shooting-Brake D-pillar haunch seamlessly linking roof cantrail to rear shoulder!
    const dPillar = ensureOutwardWinding(surfaceGrid(`${label} shooting-brake D pillar`, 10, 6, (u, v) => {
      const z = T.MathUtils.lerp(1.86, 2.34, u);
      const b = sampleSpline(BODY, z);
      const top = canopyPoint(sign, z);
      // Slight convex muscular shoulder curvature into the roof cantrail
      const archBulge = 0.014 * Math.sin(v * Math.PI) * Math.sin(u * Math.PI);
      return [
        T.MathUtils.lerp(sign * b[3]!, top[0], v) + sign * archBulge,
        T.MathUtils.lerp(b[2]!, top[1], v),
        T.MathUtils.lerp(cornerZ(b[3]!, z), top[2], v),
      ];
    }, paint));
    add(dPillar, 'pillar');

    // Continuous satin-titanium upper DLO window molding + matte lower belt seal
    const dloUpper = surfaceGrid('DLO upper satin trim', 24, 2, (u, v) => {
      const z = T.MathUtils.lerp(-0.96, 1.88, u);
      const top = canopyPoint(sign, z);
      return [top[0] + sign * 0.003, top[1] - v * 0.014, top[2]];
    }, satin);
    satinParts.push(dloUpper);

    const dloLower = surfaceGrid('DLO lower belt trim', 24, 2, (u, v) => {
      const z = T.MathUtils.lerp(-1.02, 1.90, u);
      const b = sampleSpline(BODY, z);
      return [sign * (b[3]! + 0.002), b[2]! + v * 0.011, z];
    }, satin);
    satinParts.push(dloLower);
  }

  // ── 4. 2026 ROOF-TOP LIDAR TEARDROP NACELLE + CRANE-WING ROOF SPOILER + ACTIVE REAR WING ──
  // Seated strictly on the roof header behind the windshield top seam (z = -0.36 .. -0.02, strictly <= 1.488 m)
  const lidarFairing = surfaceGrid('2026 roof LiDAR teardrop fairing', 8, 10, (u, v) => {
    const s = v * 2 - 1;
    const z = T.MathUtils.lerp(-0.36, -0.02, u);
    const cTop = canopyPoint(0, z);
    const env = Math.sin(u * Math.PI);
    const halfW = 0.125 * Math.pow(Math.max(0, env), 0.45);
    const liftY = 0.034 * Math.sin(Math.pow(u, 0.68) * Math.PI) * (1 - s * s);
    return [s * halfW, Math.min(1.488, cTop[1] + liftY), z];
  }, glossBlack);
  glossParts.push(lidarFairing);

  const adasBlueLamp = surfaceGrid('2026 ADAS turquoise-blue status bar', 2, 4, (u, v) => {
    const s = v * 2 - 1;
    const cTop = canopyPoint(0, -0.34);
    return [s * 0.030, cTop[1] + 0.008 + u * 0.008, -0.352 + s * s * 0.004];
  }, adasBlue);
  add(adasBlueLamp, 'body');

  // Sculpted "鹤式悬浮尾翼" (Crane-Wing Roof Spoiler) hugging the shooting-brake roofline cleanly
  const roofSpoiler = ensureOutwardWinding(surfaceGrid('Denza Z9GT crane-wing roof spoiler', 6, 14, (u, v) => {
    const a = v * 2 - 1;
    const z = T.MathUtils.lerp(1.56, 1.78, u);
    const cPt = canopyPoint(a * 0.94, z);
    const centerDip = -0.012 * Math.exp(-Math.pow(a / 0.28, 2)) * u;
    const lift = 0.012 * Math.sin(u * Math.PI * 0.85) + 0.008 * u;
    return [cPt[0], cPt[1] + lift + centerDip, cPt[2]];
  }, paint));
  add(roofSpoiler, 'body');

  // Flush Active Electric Rear Spoiler cleanly seated +14 mm above rear tailgate deck (zero Z-fighting!)
  const activeSpoiler = new T.Group();
  activeSpoiler.name = 'Denza Z9GT electric spoiler';
  activeSpoiler.position.set(0, 0.978, 2.405);
  const wingGeo = surfaceGrid('Active wing blade', 4, 14, (u, v) => {
    const a = v * 2 - 1;
    const x = a * 0.70;
    const z = T.MathUtils.lerp(-0.068, 0.068, u) - 0.020 * a * a;
    const y = 0.014 * (1 - a * a) + 0.007 * Math.sin(u * Math.PI);
    return [x, y, z];
  }, paint);
  const wingLip = surfaceGrid('Active wing trailing lip', 2, 14, (u, v) => {
    const a = v * 2 - 1;
    const x = a * 0.69;
    const z = 0.052 + u * 0.024 - 0.020 * a * a;
    const y = 0.014 * (1 - a * a) + 0.005 * u;
    return [x, y, z];
  }, glossBlack);
  for (const sx of [-0.40, 0.40]) {
    const strut = new T.Mesh(new T.BoxGeometry(0.026, 0.082, 0.042), glossBlack);
    strut.position.set(sx, -0.044, -0.008);
    activeSpoiler.add(strut);
  }
  activeSpoiler.add(wingGeo, wingLip);
  activeSpoiler.userData.vehicleBodyPart = 'body';
  root.add(activeSpoiler);

  // Underfloor 63.8 kWh Blade 2.0 flat pack (tucked cleanly above rocker line!)
  const underfloor = new T.Mesh(new T.BoxGeometry(1.48, 0.054, 2.24), matteBlack);
  underfloor.name = 'Denza Z9GT 63.8 kWh Blade 2.0 pack';
  underfloor.position.set(0, 0.218, 0.02);
  add(underfloor, 'underfloor');

  // ── 5. WATERTIGHT FRONT SHARK-NOSE FASCIA ("日冕 Corona" Split LED Headlamps + DM Intake) ──
  add(ensureOutwardWinding(surfaceGrid('Denza Z9GT sculpted front nose', 12, 18, (u, v) => {
    const a = v * 2 - 1;
    const s0 = sampleSpline(BODY, -halfL);
    const y = T.MathUtils.lerp(s0[5]!, s0[2]! + 0.012 * (1 - a * a), u);
    const [ex] = frontEdge(y);
    const x = a * ex;
    return [x, y, frontZ(x, y)];
  }, paint)), 'body');

  const lowerIntake = surfaceGrid('Denza Z9GT DM lower grille', 3, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(0.235, 0.440, u);
    const halfW = T.MathUtils.lerp(0.56, 0.50, u);
    const x = s * halfW;
    return [x, y, frontZ(x, y, -0.006)];
  }, atlasMat);
  setUVRegion(lowerIntake, 0.01, 0.51, 0.49, 0.99, true);
  add(lowerIntake, 'body');

  const splitterPts: P[] = [];
  for (let i = 0; i <= 14; i++) {
    const s = (i / 14) * 2 - 1;
    const x = s * 0.71;
    splitterPts.push([x, 0.220, frontZ(x, 0.220, -0.012)]);
  }
  glossParts.push(makeRibbon('Front aero splitter', splitterPts, 0.014, glossBlack, -1));

  const frontBadge = surfaceGrid('Denza front emblem', 2, 4, (u, v) => {
    const x = (v - 0.5) * 0.088;
    const y = 0.575 + (u - 0.5) * 0.054;
    return [x, y, frontZ(x, y, -0.010)];
  }, atlasMat);
  setUVRegion(frontBadge, 0.51, 0.51, 0.74, 0.99, true);
  add(frontBadge, 'badge');

  const frontPlate = surfaceGrid('Denza front plate', 2, 4, (u, v) => {
    const x = (v - 0.5) * 0.42;
    const y = 0.345 + (u - 0.5) * 0.108;
    return [x, y, frontZ(x, y, -0.012)];
  }, atlasMat);
  setUVRegion(frontPlate, 0.01, 0.02, 0.49, 0.48, true);
  add(frontPlate, 'body');

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    const signalKey = side < 0 ? 'left' : 'right';

    // Front side air curtains strictly flush inside front bumper corners
    glossParts.push(surfaceGrid('Front air curtain', 2, 4, (u, v) => {
      const y = T.MathUtils.lerp(0.245, 0.445, u);
      const [ex] = frontEdge(y);
      const x = side * T.MathUtils.lerp(0.55, ex - 0.025, v);
      return [x, y, frontZ(x, y, -0.005)];
    }, glossBlack));

    // Sleek swept "日冕 Corona" split headlamp housings strictly flush on front shark-nose (ZERO floating corners!)
    glossParts.push(surfaceGrid('Corona headlamp housing', 2, 6, (u, v) => {
      const y = T.MathUtils.lerp(0.562 + 0.020 * v, 0.608 + 0.022 * v, u);
      const [ex] = frontEdge(y);
      const x = side * T.MathUtils.lerp(0.35, ex - 0.015, v);
      return [x, y, frontZ(x, y, -0.006)];
    }, glossBlack));

    add(surfaceGrid('Corona headlamp cover', 2, 5, (u, v) => {
      const y = T.MathUtils.lerp(0.558 + 0.020 * v, 0.612 + 0.022 * v, u);
      const [ex] = frontEdge(y);
      const x = side * T.MathUtils.lerp(0.345, ex - 0.012, v);
      return [x, y, frontZ(x, y, -0.012)];
    }, lampCover), 'glass');

    // Signature split double-blade "日冕" LED DRLs strictly hugging front fascia curvature
    const upperDrl: P[] = [], lowerDrl: P[] = [];
    for (let i = 0; i <= 6; i++) {
      const v = i / 6;
      const uy = 0.600 + 0.020 * v;
      const [exU] = frontEdge(uy);
      const ux = side * T.MathUtils.lerp(0.36, exU - 0.022, v);
      upperDrl.push([ux, uy, frontZ(ux, uy, -0.010)]);

      const ly = 0.495 + 0.016 * v;
      const [exL] = frontEdge(ly);
      const lx = side * T.MathUtils.lerp(0.42, exL - 0.028, v);
      lowerDrl.push([lx, ly, frontZ(lx, ly, -0.010)]);
    }
    add(makeRibbon(`${label} Denza upper Corona DRL`, upperDrl, 0.006, optic, -1), 'headlamp', 'position');
    add(makeRibbon(`${label} Denza lower Corona DRL`, lowerDrl, 0.005, optic, -1), 'headlamp', 'position');

    const projParts = [0, 1].map(idx => {
      const v = idx === 0 ? 0.30 : 0.68;
      const y = 0.580 + 0.018 * v;
      const [ex] = frontEdge(y);
      const x = side * T.MathUtils.lerp(0.38, ex - 0.035, v);
      const m = new T.Mesh(new T.BoxGeometry(0.056, 0.022, 0.010), optic);
      m.position.set(x, y, frontZ(x, y, -0.009));
      m.rotation.set(0, side * -0.18, 0);
      return m;
    });
    add(joinMeshes(`${label} Denza matrix LED projectors`, projParts, optic, false), 'headlamp', 'head');

    const turnPts: P[] = [];
    for (let i = 0; i <= 4; i++) {
      const v = i / 4;
      const y = 0.566 + 0.016 * v;
      const [ex] = frontEdge(y);
      const x = side * T.MathUtils.lerp(0.37, ex - 0.035, v);
      turnPts.push([x, y, frontZ(x, y, -0.011)]);
    }
    add(makeRibbon(`${label} Denza front turn`, turnPts, 0.005, optic, -1), 'headlamp', signalKey);
  }

  // ── 6. WATERTIGHT REAR FASCIA ("时光沙漏" Taillights + Sculpted GT Diffuser) ─────────
  add(ensureOutwardWinding(surfaceGrid('Denza Z9GT rear fascia', 12, 18, (u, v) => {
    const a = v * 2 - 1;
    const sR = sampleSpline(BODY, halfL);
    const y = T.MathUtils.lerp(sR[5]!, sR[2]! + 0.018 * (1 - a * a), u);
    const [ex] = rearEdge(y);
    const x = a * ex;
    return [x, y, rearZ(x, y)];
  }, paint)), 'body');

  const tailBacking = surfaceGrid('Denza Z9GT tail housing', 2, 18, (u, v) => {
    const s = v * 2 - 1;
    const wing = Math.max(0, (Math.abs(s) - 0.34) / 0.66);
    const halfH = 0.024 + 0.032 * wing;
    const y = 0.855 + (u * 2 - 1) * halfH;
    const [ex] = rearEdge(y);
    const x = s * (ex - 0.012);
    return [x, y, rearZ(x, y, 0.005)];
  }, atlasMat);
  setUVRegion(tailBacking, 0.51, 0.02, 0.99, 0.48, false);
  add(tailBacking, 'tail-lamp');

  const tailHourglass = surfaceGrid('Denza Z9GT hourglass LED tail lamp', 2, 18, (u, v) => {
    const s = v * 2 - 1;
    const wing = Math.max(0, (Math.abs(s) - 0.34) / 0.66);
    const halfH = 0.022 + 0.030 * wing;
    const y = 0.855 + (u * 2 - 1) * halfH;
    const [ex] = rearEdge(y);
    const x = s * (ex - 0.018);
    return [x, y, rearZ(x, y, 0.010)];
  }, tailOpticMat);
  add(tailHourglass, 'tail-lamp', 'tail', true);

  const brakeParts: T.Mesh[] = [];
  for (const side of [-1, 1]) {
    const bPts: P[] = [];
    for (let i = 0; i <= 4; i++) {
      const [ex] = rearEdge(0.865);
      const x = side * T.MathUtils.lerp(0.42, ex - 0.028, i / 4);
      bPts.push([x, 0.865, rearZ(x, 0.865, 0.012)]);
    }
    brakeParts.push(makeRibbon('Outer brake', bPts, 0.011, optic, 1));
  }
  const chmsl = new T.Mesh(new T.BoxGeometry(0.34, 0.014, 0.012), optic);
  chmsl.position.set(0, 1.325, 1.76);
  brakeParts.push(chmsl);
  add(joinMeshes('Denza Z9GT brake lamps', brakeParts, optic, false), 'tail-lamp', 'brake');

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    const signalKey = side < 0 ? 'left' : 'right';
    const rtPts: P[] = [];
    for (let i = 0; i <= 4; i++) {
      const [ex] = rearEdge(0.825);
      const x = side * T.MathUtils.lerp(0.44, ex - 0.032, i / 4);
      rtPts.push([x, 0.825, rearZ(x, 0.825, 0.012)]);
    }
    add(makeRibbon(`${label} Denza rear turn`, rtPts, 0.006, optic, 1), 'tail-lamp', signalKey);
  }

  const revParts = [-1, 1].map(side => {
    const x = side * 0.54;
    const m = new T.Mesh(new T.BoxGeometry(0.12, 0.018, 0.008), optic);
    m.position.set(x, 0.430, rearZ(x, 0.430, 0.010));
    return m;
  });
  add(joinMeshes('Denza Z9GT reverse lamps', revParts, optic, false), 'tail-lamp', 'reverse');

  const rearFog = new T.Mesh(new T.BoxGeometry(0.12, 0.022, 0.008), optic);
  rearFog.name = 'Denza Z9GT rear fog lamp';
  rearFog.position.set(-0.32, 0.390, rearZ(-0.32, 0.390, 0.011));
  add(rearFog, 'tail-lamp', 'fogRear');

  const rearBadge = surfaceGrid('Denza rear emblem', 2, 4, (u, v) => {
    const x = (v - 0.5) * 0.16;
    const y = 0.778 + (u - 0.5) * 0.044;
    return [x, y, rearZ(x, y, 0.009)];
  }, atlasMat);
  setUVRegion(rearBadge, 0.76, 0.52, 0.99, 0.98, false);
  add(rearBadge, 'badge');

  const rearPlate = surfaceGrid('Denza rear plate', 2, 4, (u, v) => {
    const x = (v - 0.5) * 0.43;
    const y = 0.585 + (u - 0.5) * 0.112;
    return [x, y, rearZ(x, y, 0.011)];
  }, atlasMat);
  setUVRegion(rearPlate, 0.01, 0.02, 0.49, 0.48, false);
  add(rearPlate, 'body');

  glossParts.push(surfaceGrid('Rear GT diffuser', 2, 14, (u, v) => {
    const s = v * 2 - 1;
    const y = T.MathUtils.lerp(0.340, 0.455 - 0.014 * s * s, u);
    const [ex] = rearEdge(y);
    const x = s * (ex - 0.015);
    return [x, y, rearZ(x, y, 0.007)];
  }, glossBlack));
  for (const fx of [-0.36, -0.18, 0.18, 0.36]) {
    const fin = new T.Mesh(new T.BoxGeometry(0.016, 0.095, 0.042), glossBlack);
    fin.position.set(fx, 0.388, rearZ(fx, 0.388, 0.014));
    glossParts.push(fin);
  }
  const diffTrimPts: P[] = [];
  for (let i = 0; i <= 10; i++) {
    const s = (i / 10) * 2 - 1;
    const [ex] = rearEdge(0.450);
    const x = s * (ex - 0.032);
    diffTrimPts.push([x, 0.450, rearZ(x, 0.450, 0.011)]);
  }
  satinParts.push(makeRibbon('Rear diffuser accent', diffTrimPts, 0.0055, satin, 1));

  const reflParts = [-1, 1].map(side => {
    const x = side * 0.60;
    const m = new T.Mesh(new T.BoxGeometry(0.130, 0.016, 0.008), reflectorRed);
    m.position.set(x, 0.468, rearZ(x, 0.468, 0.010));
    return m;
  });
  add(joinMeshes('Denza Z9GT rear reflectors', reflParts, reflectorRed, false), 'body');

  if (paintedParts.length) add(joinMeshes('Denza painted arch lips and flush handles', paintedParts, paint), 'body');
  if (glossParts.length) add(joinMeshes('Denza gloss black flush pillars, Z-blade, LiDAR and diffuser', glossParts, glossBlack), 'body');
  if (matteParts.length) add(joinMeshes('Denza matte trim', matteParts, matteBlack), 'body');
  if (satinParts.length) add(joinMeshes('Denza satin titanium DLO and fascia trim', satinParts, satin), 'body');
}

/** Smoothly deploys and tilts the standard active electric rear spoiler from physics telemetry. */
export class DenzaZ9GTSpoiler {
  private readonly baseY: number;
  public constructor(private readonly mesh: T.Object3D) {
    this.baseY = mesh.position.y;
  }
  public update(t: InstrumentTelemetry): void {
    const d = t.activeSpoilerDeployment ?? 0;
    this.mesh.position.y = this.baseY + 0.092 * d;
    this.mesh.rotation.x = -0.14 * d;
  }
}
