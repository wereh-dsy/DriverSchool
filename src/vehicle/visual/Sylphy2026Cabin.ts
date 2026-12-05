import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { InstrumentCluster, type InstrumentTelemetry } from './InstrumentCluster';
import { Sylphy2026CenterDisplay, sylphyScreenMaterial } from './Sylphy2026Displays';
import { createSylphyInteriorTextures } from './Sylphy2026Details';
import { surfaceLoft, surfaceMesh, surfaceQuad } from './SurfaceVehicleGeometry';
import { cabinAmbientTarget } from './CabinLightResponse';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';
import type { VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

interface Rig {
  steeringWheelBase: T.Group;
  steeringWheelRotationGroup: T.Group;
  gearLever: T.Group;
}

function joinParts(name: string, parts: T.Mesh[], material: T.Material): T.Mesh {
  const geometries = parts.map(m => {
    m.updateMatrix();
    const source = m.geometry;
    const g = (source.index ? source.toNonIndexed() : source.clone()).applyMatrix4(m.matrix);
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    }
    source.dispose();
    return g;
  });
  const g = mergeGeometries(geometries, false)!;
  geometries.forEach(p => p.dispose());
  const mesh = new T.Mesh(g, material);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function makePath(name: string, points: readonly P[], radius: number, material: T.Material, closed = false): T.Mesh {
  let curve: T.Curve<T.Vector3>;
  if (closed) {
    const line = new T.CurvePath<T.Vector3>();
    for (let i = 0; i < points.length; i++) {
      line.add(new T.LineCurve3(new T.Vector3(...points[i]!), new T.Vector3(...points[(i + 1) % points.length]!)));
    }
    curve = line;
  } else {
    curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)), false, 'catmullrom', 0.08);
  }
  const segs = closed ? Math.max(8, points.length * 2) : Math.max(4, points.length * 3);
  const m = new T.Mesh(new T.TubeGeometry(curve, segs, radius, 6, closed), material);
  m.name = name;
  m.castShadow = m.receiveShadow = true;
  return m;
}

function makeBeam(name: string, a: P, b: P, radius: number, material: T.Material): T.Mesh {
  const from = new T.Vector3(...a);
  const to = new T.Vector3(...b);
  const delta = to.clone().sub(from);
  const m = new T.Mesh(new T.CylinderGeometry(radius, radius, delta.length(), 14), material);
  m.name = name;
  m.position.copy(from).add(to).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  m.castShadow = m.receiveShadow = true;
  return m;
}

function makePolygon(name: string, points: readonly P[], material: T.Material): T.Mesh {
  const a = new T.Vector3(...points[0]!);
  const b = new T.Vector3(...points[1]!);
  const c = new T.Vector3(...points[2]!);
  const n = b.clone().sub(a).cross(c.clone().sub(a));
  const dominant = Math.abs(n.x) > Math.abs(n.y) && Math.abs(n.x) > Math.abs(n.z)
    ? 'x'
    : Math.abs(n.y) > Math.abs(n.z) ? 'y' : 'z';
  const outline = points.map(p => new T.Vector2(...(dominant === 'x'
    ? [p[2], p[1]] as const
    : dominant === 'y' ? [p[0], p[2]] as const : [p[0], p[1]] as const)));
  const tris = T.ShapeUtils.triangulateShape(outline, []);
  const uvs: number[] = [];
  for (const pt of outline) uvs.push(pt.x, pt.y);
  return surfaceMesh(name, points.flat(), tris.flat(), uvs, material);
}

function makeSweep(name: string, rings: readonly (readonly P[])[], material: T.Material): T.Mesh {
  const count = rings[0]!.length;
  const positions = rings.flatMap(ring => ring.flat());
  const uvs: number[] = rings.flatMap((_ring, idx) =>
    Array.from({ length: count }, (_u, around) => [around / count, 1 - idx / Math.max(1, rings.length - 1)]).flat());
  const indices: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const a = r * count + i;
      const b = r * count + (i + 1) % count;
      indices.push(a, a + count, b, b, a + count, b + count);
    }
  }
  for (const endIdx of [0, rings.length - 1]) {
    const ring = rings[endIdx]!;
    const p0 = new T.Vector3(...ring[0]!);
    const p1 = new T.Vector3(...ring[1]!);
    const p2 = new T.Vector3(...ring[2]!);
    const n = p1.sub(p0).cross(p2.sub(p0));
    const dom = Math.abs(n.x) > Math.abs(n.y) && Math.abs(n.x) > Math.abs(n.z)
      ? 'x' : Math.abs(n.y) > Math.abs(n.z) ? 'y' : 'z';
    const proj = ring.map(pt => new T.Vector2(...(dom === 'x' ? [pt[2], pt[1]] : dom === 'y' ? [pt[0], pt[2]] : [pt[0], pt[1]])));
    const tris = T.ShapeUtils.triangulateShape(proj, []);
    const base = endIdx * count;
    for (const [a, b, c] of tris) {
      if (endIdx === 0) indices.push(base + c!, base + b!, base + a!);
      else indices.push(base + a!, base + b!, base + c!);
    }
  }
  return surfaceMesh(name, positions, indices, uvs, material);
}

function makeUpholstered(name: string, size: P, position: P, material: T.Material, power = 0.52): T.Mesh {
  const geometry = new T.SphereGeometry(1, 14, 10);
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const normal = new T.Vector3();
  for (let i = 0; i < positions.count; i++) {
    const unit = [positions.getX(i), positions.getY(i), positions.getZ(i)];
    const p = unit.map((v, axis) => Math.sign(v) * Math.abs(v) ** power * size[axis]! / 2);
    positions.setXYZ(i, p[0]!, p[1]!, p[2]!);
    normal.set(...unit.map((v, axis) =>
      Math.sign(v) * Math.abs(v) ** (2 - power) / Math.max(1e-4, size[axis]!)) as [number, number, number]).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  const m = new T.Mesh(geometry, material);
  m.name = name;
  m.position.set(...position);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function makeBevel(name: string, size: P, position: P, material: T.Material, radius = 0.012): T.Mesh {
  const r = Math.min(radius, size[0] * 0.28, size[1] * 0.28, size[2] * 0.28);
  const w = Math.max(0.002, size[0] - 2 * r);
  const h = Math.max(0.002, size[1] - 2 * r);
  const x = -w / 2;
  const y = -h / 2;
  const s = new T.Shape();
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new T.ExtrudeGeometry(s, {
    depth: Math.max(0.002, size[2] - 2 * r),
    steps: 1,
    bevelEnabled: true,
    bevelSize: r,
    bevelThickness: r,
    bevelSegments: 1,
    curveSegments: 3,
  });
  g.translate(0, 0, -size[2] / 2 + r);
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / size[0] + 0.5, p.getY(i) / size[1] + 0.5);
  const m = new T.Mesh(g, material);
  m.name = name;
  m.position.set(...position);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function nissanBadgeMaterial(): T.MeshStandardMaterial {
  if (typeof document === 'undefined') return new T.MeshStandardMaterial({ color: 0xe5edf2, metalness: 0.72, roughness: 0.24 });
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const ctx = cv.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#121820';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#e8eff5';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(128, 128, 86, Math.PI * 1.14, Math.PI * 1.86); ctx.stroke();
    ctx.beginPath(); ctx.arc(128, 128, 86, Math.PI * 0.14, Math.PI * 0.86); ctx.stroke();
    ctx.fillStyle = '#121820';
    ctx.fillRect(28, 104, 200, 48);
    ctx.fillStyle = '#f2f7fb';
    ctx.font = '700 32px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N I S S A N', 128, 129);
  }
  const map = new T.CanvasTexture(cv);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({ map, color: 0xffffff, metalness: 0.72, roughness: 0.24 });
}

const sylphySideGlassX = (y: number) => 0.798 - 0.145 * T.MathUtils.clamp((y - 0.90) / 0.44, 0, 1);
const sylphyWindshieldPt = (t: number): [number, number] => [
  T.MathUtils.lerp(0.955, 1.388, t) + 0.007 * Math.sin(t * Math.PI),
  T.MathUtils.lerp(-0.94, -0.34, t),
];

function buildFlatBottomWheelRim(radius: number, tube: number, material: T.Material): T.Mesh {
  const pts: T.Vector3[] = [];
  const segs = 44;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    // Flat-bottom D-shape contour along bottom 20%
    const rawY = Math.sin(a) * radius;
    const y = Math.max(-radius * 0.88, rawY);
    pts.push(new T.Vector3(x, y, 0));
  }
  const curve = new T.CatmullRomCurve3(pts, true, 'catmullrom', 0.2);
  const geo = new T.TubeGeometry(curve, 80, tube, 12, true);
  const mesh = new T.Mesh(geo, material);
  mesh.name = 'Sylphy two-spoke flat-bottom steering rim';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/**
 * 2026 China-market 15th-Gen Nissan Sylphy Flagship 3D Cabin:
 * - Seamless dual 12.3" integrated screen monolith (digital cluster + center NissanConnect HMI)
 * - Two-spoke flat-bottom multifunction steering wheel with ProPILOT button pods & flat Nissan badge
 * - Layered two-tone charcoal & sand-ivory stitched dashboard, trim vents, and 3D physical A/C climate keys
 * - Compact electronic PRND shifter, Start/Stop, EPB, Auto Hold, ECO button & wireless charging pad
 * - Multi-Layer ergonomic perforated stitched seats, headrests & multi-tier door cards
 */
export function buildSylphy2026Cabin(
  root: T.Group,
  c: VehicleVisualConfig,
  rig: Rig,
  assets?: VehicleAssetRegistry,
) {
  const tex = createSylphyInteriorTextures(assets);
  const floorY = c.body.sillY - 0.095;
  const driverX = c.driverEyePosition[0];

  const softDash = new T.MeshStandardMaterial({ map: tex.dashSoft, color: 0xffffff, roughness: 0.88, side: T.DoubleSide });
  const softDark = new T.MeshStandardMaterial({ color: 0x171b21, roughness: 0.92, side: T.DoubleSide });
  const darkTrim = new T.MeshStandardMaterial({ color: 0x12161d, roughness: 0.68, side: T.DoubleSide });
  const sandLeather = new T.MeshStandardMaterial({ color: c.body.interiorColor, roughness: 0.78, side: T.DoubleSide });
  const seatMat = new T.MeshStandardMaterial({ map: tex.seatLeather, roughness: 0.80, side: T.DoubleSide });
  const doorSand = new T.MeshStandardMaterial({ map: tex.doorLeather, roughness: 0.82, side: T.DoubleSide });
  const climateMat = new T.MeshStandardMaterial({
    map: tex.climatePanel, emissive: 0xffffff, emissiveMap: tex.climatePanel, emissiveIntensity: 0.16,
    roughness: 0.36, metalness: 0.10, side: T.DoubleSide,
  });
  const switchConsoleMat = new T.MeshStandardMaterial({
    map: tex.consoleControls, emissive: 0xffffff, emissiveMap: tex.consoleControls, emissiveIntensity: 0.14,
    roughness: 0.38, metalness: 0.10, side: T.DoubleSide,
  });
  const lightPanelMat = new T.MeshStandardMaterial({
    map: tex.lightPanel, emissive: 0xffffff, emissiveMap: tex.lightPanel, emissiveIntensity: 0.14,
    roughness: 0.42, side: T.DoubleSide,
  });
  const speakerMat = new T.MeshStandardMaterial({ map: tex.speakerGrille, roughness: 0.44, metalness: 0.42, side: T.DoubleSide });
  const roofPanelMat = new T.MeshStandardMaterial({ map: tex.roofConsole, roughness: 0.32, metalness: 0.12, side: T.DoubleSide });
  const piano = new T.MeshPhysicalMaterial({
    color: 0x0b0f14, roughness: 0.18, metalness: 0.08, clearcoat: 0.64, clearcoatRoughness: 0.14, side: T.DoubleSide,
  });
  const satin = new T.MeshStandardMaterial({ color: 0xc5cfd8, roughness: 0.24, metalness: 0.88, side: T.DoubleSide });
  const hazardMat = new T.MeshStandardMaterial({ color: 0x5c1118, emissive: 0xe8323e, emissiveIntensity: 0.42, roughness: 0.35 });
  const rubber = new T.MeshStandardMaterial({ color: 0x111419, roughness: 0.94, side: T.DoubleSide });
  const carpet = new T.MeshStandardMaterial({ color: 0x14181e, roughness: 1, side: T.DoubleSide });
  const headliner = new T.MeshStandardMaterial({ color: 0xd0d2ce, roughness: 0.98, side: T.DoubleSide });

  const buildStatic = (target: T.Group) => {
    const buckets = new Map<T.Material, T.Mesh[]>();
    const push = (m: T.Mesh, mat: T.Material) => {
      const list = buckets.get(mat) ?? [];
      list.push(m);
      buckets.set(mat, list);
    };
    const bevel = (name: string, size: P, at: P, mat: T.Material, r = 0.012) => {
      const m = makeBevel(name, size, at, mat, r);
      push(m, mat);
      return m;
    };
    const cushion = (name: string, size: P, at: P, mat: T.Material, p = 0.52) => {
      const m = makeUpholstered(name, size, at, mat, p);
      push(m, mat);
      return m;
    };
    const drawVentSlats = (x0: number, x1: number, cy: number, cz: number, rows: number, stepY: number) => {
      bevel('Sylphy vent recess', [x1 - x0, rows * stepY + 0.020, 0.016], [(x0 + x1) / 2, cy, cz], darkTrim, 0.005);
      for (let i = 0; i < rows; i++) {
        const y = cy + (i - (rows - 1) / 2) * stepY;
        bevel('Sylphy chrome vent blade', [x1 - x0 - 0.012, 0.004, 0.018], [(x0 + x1) / 2, y, cz + 0.006], satin, 0.002);
      }
      const nVanes = Math.max(2, Math.round((x1 - x0) / 0.055));
      for (let v = 0; v < nVanes; v++) {
        const vx = T.MathUtils.lerp(x0 + 0.022, x1 - 0.022, v / (nVanes - 1));
        bevel('Sylphy vent vane', [0.004, rows * stepY + 0.006, 0.012], [vx, cy, cz + 0.003], darkTrim, 0.001);
      }
    };

    // ---- Floor, firewall, mats & 2-pedal CVT footwell ----
    push(surfaceLoft('Sylphy fitted cabin carpet', [
      { at: -0.94, ring: [[-0.81, floorY], [0.81, floorY], [0.81, floorY - 0.024], [-0.81, floorY - 0.024]] },
      { at: 0.45, ring: [[-0.81, floorY], [0.81, floorY], [0.81, floorY - 0.024], [-0.81, floorY - 0.024]] },
      { at: 1.66, ring: [[-0.78, floorY + 0.042], [0.78, floorY + 0.042], [0.78, floorY + 0.010], [-0.78, floorY + 0.010]] },
    ], carpet), carpet);
    push(surfaceQuad('Sylphy footwell firewall', [
      [-0.81, floorY, -0.94], [0.81, floorY, -0.94], [0.81, 0.82, -0.85], [-0.81, 0.82, -0.85],
    ], carpet), carpet);
    for (const [name, x] of [['Driver', driverX], ['Passenger', -driverX]] as const) {
      bevel(`${name} Sylphy carpet mat`, [0.42, 0.012, 0.58], [x, floorY + 0.007, -0.26], carpet, 0.006);
    }
    for (const sign of [-1, 1]) {
      push(makePolygon(`${sign < 0 ? 'Driver' : 'Passenger'} footwell side closure`, [
        [sign * 0.795, floorY, -0.94], [sign * 0.795, 0.60, -0.85], [sign * 0.790, 0.52, -0.44], [sign * 0.790, floorY, -0.44],
      ], softDark), softDark);
    }

    const deadPedal = bevel('Sylphy footrest pad', [0.078, 0.155, 0.015], [driverX - 0.225, floorY + 0.090, -0.73], rubber, 0.006);
    deadPedal.rotation.x = -0.55;
    const brakePedal = bevel('Sylphy brake pedal', [0.108, 0.066, 0.016], [driverX - 0.040, floorY + 0.120, -0.69], rubber, 0.007);
    brakePedal.rotation.x = -0.42;
    push(makeBeam('Sylphy brake pedal stalk', [driverX - 0.040, floorY + 0.125, -0.71], [driverX - 0.040, 0.45, -0.77], 0.007, darkTrim), darkTrim);
    const gasPedal = bevel('Sylphy accelerator pedal', [0.044, 0.142, 0.015], [driverX + 0.112, floorY + 0.085, -0.70], rubber, 0.006);
    gasPedal.rotation.x = -0.52;

    // ---- 15th-Gen Layered Dashboard & Integrated Dual-Screen Support ----
    const cowlRing = (_z: number, lip = 0): [number, number][] => [
      [-0.78, 0.918 + lip], [-0.52, 0.923 + lip], [-0.375, 0.925 + lip], [-0.20, 0.922 + lip],
      [0, 0.918 + lip], [0.38, 0.918 + lip], [0.78, 0.918 + lip],
      [0.78, 0.840], [0, 0.840], [-0.78, 0.840],
    ];
    push(surfaceLoft('Sylphy sculpted soft upper dashboard', [
      { at: -0.94, ring: cowlRing(-0.94, -0.004) },
      { at: -0.76, ring: cowlRing(-0.76, 0.010) },
      { at: -0.61, ring: cowlRing(-0.61, 0.005) },
      { at: -0.565, ring: cowlRing(-0.565, -0.004) },
    ], softDash), softDash);

    // Horizontal stitched sand-ivory mid-dash trim shelf + integrated flush vents & satin accent blade
    bevel('Sylphy dash lower black fascia band', [1.52, 0.068, 0.044], [0, 0.858, -0.522], piano, 0.010);
    cushion('Sylphy sand leather mid-dash bolster left', [0.22, 0.056, 0.080], [-0.65, 0.794, -0.502], doorSand, 0.36);
    cushion('Sylphy sand leather mid-dash bolster right', [0.64, 0.056, 0.080], [0.44, 0.794, -0.502], doorSand, 0.36);
    bevel('Sylphy dash satin divider line', [1.50, 0.004, 0.012], [0, 0.824, -0.498], satin, 0.002);

    // Flush outer & center slim horizontal air vents integrated inside the black fascia band
    drawVentSlats(-0.735, -0.575, 0.858, -0.504, 2, 0.017);
    drawVentSlats(0.575, 0.735, 0.858, -0.504, 2, 0.017);
    // Three individually framed polygonal vents, as on the Flagship front fascia.
    for (const vx of [-0.108, 0, 0.108]) {
      const outline: P[] = [[vx - 0.045, 0.842, -0.493], [vx - 0.048, 0.850, -0.493],
        [vx - 0.038, 0.878, -0.493], [vx + 0.038, 0.878, -0.493],
        [vx + 0.048, 0.850, -0.493], [vx + 0.040, 0.842, -0.493]];
      push(makePath('Sylphy center vent satin hexagonal surround', outline, 0.0022, satin, true), satin);
      drawVentSlats(vx - 0.038, vx + 0.038, 0.859, -0.490, 2, 0.016);
      bevel('Sylphy center vent adjustment tab', [0.020, 0.004, 0.007], [vx, 0.856, -0.484], satin, 0.001);
    }
    for (const side of [-1, 1] as const) {
      const stitches: P[] = [];
      for (let i = 0; i <= 16; i++) stitches.push([side * (0.20 + i * 0.033), 0.807, -0.460]);
      push(makePath('Sylphy front dashboard double stitch upper', stitches, 0.00055, doorSand), doorSand);
      push(makePath('Sylphy front dashboard double stitch lower', stitches.map(([x, y, z]) => [x, y - 0.004, z] as P), 0.00055, doorSand), doorSand);
    }

    // ---- Sleek Physical A/C Climate Control Strip directly below integrated vents ----
    const acPod = bevel('Sylphy physical A/C climate module housing', [0.304, 0.036, 0.032], [0.00, 0.792, -0.492], piano, 0.008);
    acPod.rotation.x = -0.16;
    const acFace = new T.Mesh(new T.PlaneGeometry(0.282, 0.028), climateMat);
    acFace.name = 'Sylphy physical A/C backlit panel';
    acFace.position.set(0.00, 0.793, -0.475);
    acFace.rotation.x = -0.16;
    root.add(acFace);

    // Tactile 3D physical climate toggle keys + compact satin temp thumbwheels
    for (let k = 0; k < 7; k++) {
      const kx = -0.072 + k * 0.024;
      const key = bevel(`Sylphy physical A/C button ${k}`, [0.018, 0.012, 0.007], [kx, 0.785, -0.473], darkTrim, 0.002);
      key.rotation.x = -0.16;
    }
    for (const side of [-1, 1] as const) {
      const dial = new T.Mesh(new T.CylinderGeometry(0.011, 0.011, 0.012, 16), satin);
      dial.name = `${side < 0 ? 'Driver' : 'Passenger'} A/C temp rotary dial`;
      dial.rotation.x = Math.PI / 2 - 0.16;
      dial.position.set(side * 0.122, 0.792, -0.472);
      push(dial, satin);
    }
    bevel('Sylphy hazard button bezel', [0.030, 0.016, 0.010], [0.00, 0.824, -0.486], darkTrim, 0.003);
    bevel('Sylphy illuminated hazard switch', [0.018, 0.009, 0.006], [0.00, 0.824, -0.481], hazardMat, 0.002);

    // Lower driver knee panel & switch pod + passenger glovebox
    bevel('Sylphy driver lower soft knee panel', [0.35, 0.160, 0.092], [-0.58, 0.672, -0.525], softDark, 0.016);
    const lightPad = new T.Mesh(new T.PlaneGeometry(0.100, 0.038), lightPanelMat);
    lightPad.name = 'Sylphy driver assist/ESC switch panel';
    lightPad.position.set(-0.625, 0.702, -0.476);
    lightPad.rotation.x = -0.10;
    root.add(lightPad);

    bevel('Sylphy passenger glovebox door', [0.54, 0.198, 0.100], [0.47, 0.658, -0.520], softDark, 0.016);
    bevel('Sylphy glovebox satin latch', [0.054, 0.013, 0.011], [0.275, 0.724, -0.468], satin, 0.004);

    // ---- Center Console, Wireless Tray, Electronic Shifter Surround & Cupholders ----
    for (const sign of [-1, 1]) {
      push(surfaceLoft(`${sign < 0 ? 'Left' : 'Right'} Sylphy console knee bolster`, [
        { at: -0.44, ring: [[sign * 0.128, 0.43], [sign * 0.162, 0.43], [sign * 0.162, 0.580], [sign * 0.128, 0.580]] },
        { at: -0.06, ring: [[sign * 0.130, 0.42], [sign * 0.162, 0.42], [sign * 0.162, 0.578], [sign * 0.130, 0.578]] },
        { at: 0.34, ring: [[sign * 0.130, 0.42], [sign * 0.162, 0.42], [sign * 0.162, 0.578], [sign * 0.130, 0.578]] },
      ], doorSand), doorSand);
      bevel(`${sign < 0 ? 'Left' : 'Right'} Sylphy console satin trim rail`, [0.008, 0.011, 0.72], [sign * 0.128, 0.574, -0.03], satin, 0.002);
    }
    bevel('Sylphy center console base', [0.256, 0.150, 0.82], [0, 0.492, -0.03], softDark, 0.014);
    bevel('Sylphy center console top piano deck', [0.244, 0.018, 0.46], [0, 0.574, -0.22], piano, 0.008);
    bevel('Sylphy front wireless charging pad', [0.205, 0.016, 0.115], [0, 0.580, -0.415], darkTrim, 0.006);

    // Left console tactile Start/Stop, EPB (P), Auto Hold & ECO switch pod
    bevel('Sylphy console control switch housing', [0.066, 0.014, 0.250], [-0.082, 0.582, -0.220], piano, 0.006);
    const switchPod = new T.Mesh(new T.PlaneGeometry(0.052, 0.215), switchConsoleMat);
    switchPod.name = 'Sylphy Start Stop EPB Auto Hold ECO switches';
    switchPod.rotation.x = -Math.PI / 2;
    switchPod.position.set(-0.082, 0.590, -0.220);
    root.add(switchPod);

    // Dual recessed cupholders behind shifter
    for (const cz of [-0.095, -0.015]) {
      const ring = new T.Mesh(new T.CylinderGeometry(0.036, 0.034, 0.016, 18, 1, true), satin);
      ring.position.set(0.042, 0.576, cz);
      push(ring, satin);
      const well = new T.Mesh(new T.CylinderGeometry(0.034, 0.032, 0.014, 18), darkTrim);
      well.position.set(0.042, 0.573, cz);
      push(well, darkTrim);
    }

    // Sand-ivory stitched center armrest + rear console vent
    cushion('Sylphy stitched center armrest cushion', [0.238, 0.072, 0.365], [0, 0.640, 0.165], sandLeather, 0.42);
    bevel('Sylphy rear console vent bezel', [0.236, 0.198, 0.032], [0, 0.508, 0.370], piano, 0.010);
    drawVentSlats(-0.090, 0.090, 0.532, 0.388, 2, 0.020);

    // ---- Multi-Layer Ergonomic Perforated Stitched Seats ----
    for (const [label, x] of [['Driver', driverX], ['Passenger', -driverX]] as const) {
      const seatBaseY = floorY + 0.180;
      cushion(`${label} Sylphy quilted seat pan`, [0.265, 0.098, 0.440], [x, seatBaseY + 0.004, 0.165], seatMat, 0.46);
      for (const side of [-1, 1]) {
        const bx = cushion(`${label} Sylphy thigh bolster`, [0.112, 0.124, 0.455], [x + side * 0.175, seatBaseY + 0.024, 0.160], sandLeather, 0.50);
        bx.rotation.z = -side * 0.18;
      }
      cushion(`${label} Sylphy lower seat shell`, [0.44, 0.082, 0.44], [x, seatBaseY - 0.014, 0.175], softDark, 0.35);
      const back = cushion(`${label} Sylphy quilted backrest`, [0.260, 0.535, 0.100], [x, seatBaseY + 0.325, 0.398], seatMat, 0.45);
      back.rotation.x = 0.20;
      for (const side of [-1, 1]) {
        const sb = cushion(`${label} Sylphy torso bolster`, [0.104, 0.510, 0.132], [x + side * 0.168, seatBaseY + 0.325, 0.378], sandLeather, 0.50);
        sb.rotation.x = 0.20;
        sb.rotation.y = -side * 0.22;
      }
      const shell = bevel(`${label} Sylphy dark seatback shell`, [0.42, 0.50, 0.046], [x, seatBaseY + 0.335, 0.448], softDark, 0.020);
      shell.rotation.x = 0.20;
      for (const side of [-1, 1]) {
        push(makeBeam(`${label} Sylphy headrest stem`, [x + side * 0.052, seatBaseY + 0.56, 0.442], [x + side * 0.052, 1.08, 0.452], 0.006, satin), satin);
      }
      const head = cushion(`${label} Sylphy ergonomic headrest`, [0.198, 0.140, 0.098], [x, 1.125, 0.448], sandLeather, 0.58);
      head.rotation.x = 0.12;
    }

    // Rear 3-seat Multi-Layer bench & headrests
    cushion('Sylphy rear bench cushion', [1.02, 0.135, 0.46], [0, floorY + 0.23, 1.24], seatMat, 0.42);
    const rearBack = cushion('Sylphy rear seat backrest', [1.02, 0.46, 0.135], [0, floorY + 0.47, 1.44], seatMat, 0.42);
    rearBack.rotation.x = 0.20;
    for (const rx of [-0.33, 0, 0.33]) {
      cushion('Sylphy rear headrest', [0.188, 0.120, 0.088], [rx, 1.045, 1.44], sandLeather, 0.55);
    }

    // ---- Multi-Tier Two-Tone Door Cards & Armrests ----
    for (const sign of [-1, 1]) {
      const doorX = (y: number) => sign * (sylphySideGlassX(y) + 0.008);
      const topZ0 = -0.84;
      const topZ1 = 1.44;
      push(surfaceLoft(`${sign < 0 ? 'Left' : 'Right'} Sylphy upper door shoulder`, [
        { at: topZ0, ring: [[doorX(0.89), 0.89], [doorX(0.84) - sign * 0.044, 0.84], [doorX(0.75) - sign * 0.040, 0.75]] },
        { at: 0.22, ring: [[doorX(0.91), 0.91], [doorX(0.86) - sign * 0.044, 0.86], [doorX(0.76) - sign * 0.040, 0.76]] },
        { at: topZ1, ring: [[doorX(0.93), 0.93], [doorX(0.88) - sign * 0.044, 0.88], [doorX(0.77) - sign * 0.040, 0.77]] },
      ], softDark), softDark);

      for (const [z0, z1, armY, pullZ] of [[-0.78, 0.20, 0.675, -0.34], [0.30, 1.18, 0.695, 0.78]] as const) {
        const panelX = sign * 0.758;
        bevel('Sylphy door lower card', [0.040, 0.44, z1 - z0], [sign * 0.776, floorY + 0.24, (z0 + z1) / 2], softDark, 0.012);
        cushion('Sylphy door stitched leather insert', [0.036, 0.118, z1 - z0 - 0.08], [panelX, armY + 0.070, (z0 + z1) / 2], doorSand, 0.36);
        cushion('Sylphy door stitched armrest', [0.072, 0.048, (z1 - z0) * 0.62], [sign * 0.736, armY, (z0 + z1) / 2], doorSand, 0.44);
        bevel('Sylphy door pull grip & switch bezel', [0.046, 0.022, 0.165], [sign * 0.738, armY + 0.026, pullZ + 0.06], piano, 0.005);
        bevel('Sylphy satin door latch handle', [0.012, 0.024, 0.084], [sign * 0.742, 0.818, pullZ - 0.11], satin, 0.003);
        const spk = new T.Mesh(new T.CylinderGeometry(0.068, 0.068, 0.012, 18), speakerMat);
        spk.rotation.z = Math.PI / 2;
        spk.position.set(sign * 0.754, floorY + 0.165, z0 + 0.21);
        push(spk, speakerMat);
      }

      // A / B / C pillars & roof rails
      const aRings = [0, 0.25, 0.55, 0.82, 1].map(t => {
        const [wy, wz] = sylphyWindshieldPt(t);
        const ax = sign * (sylphySideGlassX(wy) - 0.004);
        return [[ax, wy, wz], [ax - sign * 0.026, wy - 0.004, wz + 0.012], [ax - sign * 0.030, wy - 0.028, wz + 0.042], [ax - sign * 0.004, wy - 0.024, wz + 0.028]] as const;
      });
      push(makeSweep(`${sign < 0 ? 'Left' : 'Right'} Sylphy A-pillar`, aRings, headliner), headliner);

      bevel(`${sign < 0 ? 'Left' : 'Right'} Sylphy B-pillar inner trim`, [0.038, 0.44, 0.105], [sign * 0.728, 1.135, 0.225], darkTrim, 0.008);
      const cRings = [0, 0.33, 0.67, 1].map(t => {
        const cy = T.MathUtils.lerp(1.33, 0.94, t);
        const cz = T.MathUtils.lerp(1.16, 1.66, t);
        const cx = sign * (sylphySideGlassX(cy) - 0.006);
        return [[cx, cy, cz], [cx - sign * 0.030, cy - 0.008, cz - 0.02], [cx - sign * 0.032, cy - 0.034, cz - 0.04], [cx - sign * 0.006, cy - 0.026, cz - 0.02]] as const;
      });
      push(makeSweep(`${sign < 0 ? 'Left' : 'Right'} Sylphy C-pillar`, cRings, headliner), headliner);
    }

    // ---- Roof headliner, sunroof aperture, visors & overhead console ----
    push(surfaceLoft('Sylphy interior headliner', [
      { at: -0.34, ring: [[-0.60, 1.368], [-0.28, 1.384], [0, 1.388], [0.28, 1.384], [0.60, 1.368], [0.58, 1.348], [0, 1.368], [-0.58, 1.348]] },
      { at: 0.45, ring: [[-0.58, 1.362], [-0.26, 1.380], [0, 1.384], [0.26, 1.380], [0.58, 1.362], [0.56, 1.342], [0, 1.364], [-0.56, 1.342]] },
      { at: 1.18, ring: [[-0.54, 1.326], [-0.24, 1.344], [0, 1.348], [0.24, 1.344], [0.54, 1.326], [0.52, 1.306], [0, 1.328], [-0.52, 1.306]] },
    ], headliner), headliner);

    const roofPod = new T.Mesh(new T.BoxGeometry(0.24, 0.016, 0.13), roofPanelMat);
    roofPod.name = 'Sylphy overhead dome & SOS console';
    roofPod.position.set(0, 1.372, -0.22);
    roofPod.rotation.x = 0.08;
    root.add(roofPod);

    for (const side of [-1, 1]) {
      const visor = bevel(`${side < 0 ? 'Driver' : 'Passenger'} Sylphy sun visor`, [0.33, 0.014, 0.115], [side * 0.34, 1.366, -0.27], headliner, 0.005);
      visor.rotation.x = 0.22;
    }
    const mirrorStem = makeBeam('Sylphy interior mirror stalk', [0, 1.352, -0.365], c.centerMirrorTransform!.position, 0.008, darkTrim);
    push(mirrorStem, darkTrim);
    const cm = c.centerMirrorTransform!;
    const mirrorHousing = bevel('Sylphy interior mirror housing', [cm.size[0] + 0.014, cm.size[1] + 0.014, cm.housingDepth], cm.position, darkTrim, 0.007);
    mirrorHousing.rotation.set(...cm.rotation);

    // ---- Seamless Dual 12.3" Edge-to-Edge Piano-Black Glass Display Monolith ----
    // Spans continuously from driver cluster (x = -0.375) across to center infotainment (x = +0.15)
    const screenSpan = bevel('Sylphy dual 12.3 inch integrated monolith housing', [0.704, 0.144, 0.022], [-0.186, 0.974, -0.561], piano, 0.010);
    screenSpan.rotation.set(T.MathUtils.degToRad(-6), 0, 0);
    const screenLowerTrim = bevel('Sylphy dual screen slim satin accent strip', [0.690, 0.003, 0.006], [-0.186, 0.904, -0.548], satin, 0.001);
    screenLowerTrim.rotation.set(T.MathUtils.degToRad(-6), 0, 0);
    bevel('Sylphy instrument brow lip', [0.320, 0.012, 0.040], [driverX, 1.052, -0.564], softDash, 0.006);

    for (const [mat, list] of buckets) target.add(joinParts('Sylphy cabin static ' + (mat.name || 'trim'), list, mat));
  };

  if (assets) root.add(assets.section(c, 'sylphy-cabin-static', buildStatic));
  else buildStatic(root);

  // ---- Two-Spoke Flat-Bottom Nissan Steering Wheel & Enclosed Column ----
  const wheelLeather = new T.MeshStandardMaterial({ color: 0x161a21, roughness: 0.72, metalness: 0.04 });
  const wheelButtons = new T.MeshStandardMaterial({
    map: tex.wheelButtons, emissive: 0xffffff, emissiveMap: tex.wheelButtons, emissiveIntensity: 0.16,
    roughness: 0.34, metalness: 0.12, side: T.DoubleSide,
  });
  const badgeMat = nissanBadgeMaterial();

  const buildWheel = (target: T.Group) => {
    target.add(buildFlatBottomWheelRim(c.steeringWheelRadius, c.steeringWheelRimTubeRadius, wheelLeather));
    // Sculpted 10-and-2 ergonomic thumb bolsters
    for (const side of [-1, 1] as const) {
      const thumb = makeUpholstered(`Sylphy wheel thumb grip ${side}`, [0.024, 0.034, 0.026], [side * 0.128, 0.095, 0.002], wheelLeather, 0.6);
      thumb.rotation.z = side * 0.48;
      target.add(thumb);
    }

    // Sculpted Nissan trapezoidal-round airbag cover pad + thin satin U-collar
    const airbagPad = makeUpholstered('Sylphy steering wheel airbag pad', [0.128, 0.110, 0.050], [0, -0.004, 0.020], wheelLeather, 0.42);
    target.add(airbagPad);
    const satinCollar = makePath('Sylphy steering airbag satin U-collar', [[-0.068, 0.016, 0.022], [-0.064, -0.044, 0.026], [-0.040, -0.067, 0.026], [0.040, -0.067, 0.026], [0.064, -0.044, 0.026], [0.068, 0.016, 0.022]], 0.0022, satin);
    target.add(satinCollar);

    // Sleek two-spoke horizontal tapered arms + slim lower satin V-cradle
    const spokeParts: T.Mesh[] = [];
    const brightParts: T.Mesh[] = [];
    for (const side of [-1, 1] as const) {
      const spoke = makeBevel('Sylphy steering horizontal spoke', [0.110, 0.036, 0.020], [side * 0.102, 0.004, 0.004], darkTrim, 0.008);
      spoke.rotation.z = -side * 0.07;
      spokeParts.push(spoke);
      brightParts.push(makeBevel('Sylphy steering spoke satin bar', [0.100, 0.004, 0.022], [side * 0.102, -0.018, 0.005], satin, 0.001));

      const pad = new T.Mesh(new T.PlaneGeometry(0.044, 0.026), wheelButtons);
      pad.name = `${side < 0 ? 'Left' : 'Right'} Sylphy steering multifunction pod`;
      const uv = pad.geometry.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        uv.setX(i, side < 0 ? uv.getX(i) * 0.48 : 0.52 + uv.getX(i) * 0.48);
      }
      pad.position.set(side * 0.102, 0.005, 0.016);
      target.add(pad);
      const rocker = makeUpholstered('Sylphy steering tactile directional rocker', [0.010, 0.010, 0.006], [side * 0.102, 0.005, 0.019], wheelLeather, 0.8);
      target.add(rocker);
    }
    target.add(joinParts('Sylphy steering spokes', spokeParts, darkTrim));
    target.add(joinParts('Sylphy steering satin spoke edges', brightParts, satin));

    const seam: P[] = [];
    for (let i = 0; i <= 64; i++) {
      const a = i / 64 * Math.PI * 2, r = c.steeringWheelRadius - c.steeringWheelRimTubeRadius * 0.65;
      seam.push([Math.cos(a) * r, Math.max(-c.steeringWheelRadius * 0.88 + 0.010, Math.sin(a) * r), 0.011]);
    }
    target.add(makePath('Sylphy steering inner leather seam', seam, 0.00065, darkTrim));

    // Horizontal upright flat modern Nissan emblem on airbag pad face (+Z)
    const badge = new T.Mesh(new T.CircleGeometry(0.023, 24), badgeMat);
    badge.name = 'Sylphy steering wheel Nissan emblem';
    badge.position.set(0, 0.004, 0.046);
    target.add(badge);
  };

  rig.steeringWheelBase.position.set(...c.steeringWheelPosition);
  rig.steeringWheelBase.rotation.set(...c.steeringWheelRotation);
  root.add(rig.steeringWheelBase);
  rig.steeringWheelBase.add(rig.steeringWheelRotationGroup);
  if (assets) rig.steeringWheelRotationGroup.add(assets.section(c, 'sylphy-steering-static', buildWheel));
  else buildWheel(rig.steeringWheelRotationGroup);

  // Enclosed steering column connecting hub to dash mount
  const column = makeBeam(
    'Sylphy enclosed steering column',
    c.steeringWheelPosition,
    c.steeringColumnMountPosition!,
    0.036,
    darkTrim,
  );
  root.add(column);

  // Turn signal & wiper stalks behind steering wheel
  for (const side of [-1, 1] as const) {
    const stalk = makeBeam(`Sylphy ${side < 0 ? 'signal' : 'wiper'} stalk`, [driverX + side * 0.048, 0.785, -0.255], [driverX + side * 0.155, 0.805, -0.265], 0.008, darkTrim);
    root.add(stalk);
  }

  // ---- Compact Electronic PRND Shifter (Center Console) ----
  const selectorMat = new T.MeshStandardMaterial({ color: 0x161b22, roughness: 0.34, metalness: 0.16 });
  rig.gearLever.name = 'Sylphy compact electronic CVT shifter';
  rig.gearLever.position.set(...c.gearLeverPosition);
  root.add(rig.gearLever);
  rig.gearLever.add(makeBevel('Sylphy shifter console bezel', [0.088, 0.012, 0.130], [0, -0.042, 0], piano, 0.006));
  rig.gearLever.add(makeBeam('Sylphy shifter shaft', [0, -0.040, 0], [0, 0.012, 0], 0.012, selectorMat));
  const grip = makeBevel('Sylphy electronic shift palm grip', [0.056, 0.034, 0.072], [0, 0.022, 0.004], selectorMat, 0.010);
  rig.gearLever.add(grip);
  rig.gearLever.add(makeBevel('Sylphy shift knob satin top insert', [0.044, 0.008, 0.056], [0, 0.040, 0.004], satin, 0.003));

  // ---- Dual 12.3-inch Integrated Displays: Digital Cluster + Center Infotainment ----
  const instrument = new InstrumentCluster(c.instrumentCluster, assets);
  instrument.position.set(...c.instrumentClusterTransform.position);
  instrument.rotation.set(...c.instrumentClusterTransform.rotation);
  root.add(instrument);

  const center = new Sylphy2026CenterDisplay();
  const centerMat = sylphyScreenMaterial(center.texture);
  const centerGroup = new T.Group();
  centerGroup.name = 'Sylphy 12.3 inch center display';
  centerGroup.position.set(-0.005, 0.974, -0.544);
  centerGroup.rotation.set(T.MathUtils.degToRad(-6), 0, 0);
  centerGroup.add(makeBevel('Sylphy 12.3 inch center display housing', [0.310, 0.144, 0.008], [0, 0, -0.005], darkTrim, 0.008));
  const screen = new T.Mesh(new T.PlaneGeometry(0.296, 0.111), centerMat);
  screen.name = 'Sylphy 12.3 inch center display live face';
  screen.position.z = 0.002;
  centerGroup.add(screen);
  root.add(centerGroup);

  // ---- Subtle Ice-Blue Ambient Interior Accent Guides ----
  const profile = c.interiorAmbientLighting!;
  const ambient = new T.MeshStandardMaterial({
    color: 0x101c28, emissive: profile.color, emissiveIntensity: 0, roughness: 0.60, toneMapped: false,
  });
  const ribbons: T.Mesh[] = [
    makePath('Sylphy dash ambient ribbon', [[-0.72, 0.822, -0.494], [0, 0.822, -0.494], [0.72, 0.822, -0.494]], 0.0014, ambient),
    makePath('Sylphy console left ambient ribbon', [[-0.128, 0.572, -0.39], [-0.128, 0.572, 0.32]], 0.0013, ambient),
    makePath('Sylphy console right ambient ribbon', [[0.128, 0.572, -0.39], [0.128, 0.572, 0.32]], 0.0013, ambient),
  ];
  for (const side of [-1, 1]) {
    for (const [z0, z1] of [[-0.84, 0.20], [0.30, 1.18]]) {
      ribbons.push(makePath('Sylphy door ambient ribbon', [[side * 0.742, 0.790, z0!], [side * 0.742, 0.790, z1!]], 0.0014, ambient));
    }
  }
  root.add(joinParts('Sylphy cabin ambient guides', ribbons, ambient));

  const footwellDriver = new T.PointLight(profile.color, 0, 0.80, 2);
  footwellDriver.position.set(driverX, 0.42, -0.52);
  const footwellPass = new T.PointLight(profile.color, 0, 0.80, 2);
  footwellPass.position.set(-driverX, 0.42, -0.52);
  const consoleSpill = new T.PointLight(profile.color, 0, 1.05, 2);
  consoleSpill.position.set(0.02, 0.68, -0.25);
  root.add(footwellDriver, footwellPass, consoleSpill);

  let level = 0;
  return {
    instrument,
    center,
    screen,
    update(t: InstrumentTelemetry, dt: number) {
      center.update(t, dt);
      const on = t.ignitionOn ?? t.engineRunning ?? true;
      const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
      const lampsOn = !!(t.indicators?.positionLights || t.indicators?.headlights || t.indicators?.highBeam);
      const target = cabinAmbientTarget(profile, on, lampsOn, day);
      level = T.MathUtils.damp(level, target, profile.fadeResponse, dt);
      ambient.emissiveIntensity = level;
      const ratio = profile.nightIntensity > 0 ? level / profile.nightIntensity : 0;
      footwellDriver.intensity = profile.footwellIntensity * ratio;
      footwellPass.intensity = profile.footwellIntensity * ratio;
      consoleSpill.intensity = (profile.dashboardFillIntensity ?? 0.04) * ratio;
      climateMat.emissiveIntensity = on ? (lampsOn ? 0.42 : 0.18) : 0;
      switchConsoleMat.emissiveIntensity = on ? (lampsOn ? 0.40 : 0.16) : 0;
      lightPanelMat.emissiveIntensity = on ? (lampsOn ? 0.40 : 0.16) : 0;
      wheelButtons.emissiveIntensity = on ? (lampsOn ? 0.34 : 0.14) : 0;
      centerMat.emissiveIntensity = on ? 0.56 + 0.16 * day : 0;
    },
    click(raycaster: T.Raycaster) {
      const hit = raycaster.intersectObject(screen, false)[0];
      return hit?.uv ? center.click(hit.uv) : false;
    },
    cyclePage() {
      center.cyclePage();
    },
  };
}
