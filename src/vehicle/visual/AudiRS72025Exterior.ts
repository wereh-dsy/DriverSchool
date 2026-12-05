import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import { mesh, path } from './BMW530Geometry';
import { surfaceGrid, surfaceRounded, surfaceMesh } from './SurfaceVehicleGeometry';
import { vehicleGlass, vehiclePaint } from './VehicleMaterials';
import { buildAudiRS72025Canopy, rs7WindshieldBase } from './AudiRS72025Canopy';
import { tyreDetailTexture } from './TyreDetailTexture';
import type { InstrumentTelemetry } from './InstrumentCluster';
import type { Vector3Tuple as P, VehicleVisualConfig } from './VehicleVisualConfig';

const mix = T.MathUtils.lerp;

class RS7GlazingMaterial extends T.MeshPhysicalMaterial {
  public override onBeforeCompile(shader: Parameters<T.Material['onBeforeCompile']>[0]): void {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>',
      'diffuseColor.a *= gl_FrontFacing ? 1.48 : 0.28;\n#include <alphatest_fragment>');
  }
}
function rs7Glazing(color: number, opacity: number): T.MeshPhysicalMaterial {
  const source = vehicleGlass(color, opacity), material = new RS7GlazingMaterial().copy(source); source.dispose(); return material;
}

/** Merge only static direct children; moving assemblies and light channels retain ownership. */
export function batchRS7Parts(parent: T.Group, material: T.Material, name: string): void {
  const parts = parent.children.filter((o): o is T.Mesh => o instanceof T.Mesh && o.material === material && !o.userData.lightingKey && !o.userData.rs7Control);
  if (parts.length < 2) return;
  const geometries = parts.map(p => {
    p.updateMatrix(); const copy = p.geometry.clone().applyMatrix4(p.matrix);
    if (!copy.index) copy.setIndex(Array.from({ length: copy.getAttribute('position').count }, (_, i) => i));
    if (!copy.getAttribute('uv')) copy.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(copy.getAttribute('position').count * 2), 2));
    return copy;
  });
  const merged = mergeGeometries(geometries);
  geometries.forEach(g => g.dispose());
  if (!merged) throw new Error(`RS7 material batch failed: ${name}`);
  const originals = new Set(parts.map(p => p.geometry)); parts.forEach(p => p.removeFromParent());
  originals.forEach(g => g.dispose()); parent.add(mesh(name, merged, material));
}

// Low predatory C8 RS 7 Sportback longitudinal profile: low diving hood nose, +40mm flared quattro blisters,
// taut waisted doors, rising rear haunch, and crisp short ducktail deck.
const sections = [
  [-2.504, .852, .692], [-2.28, .932, .768], [-1.86, .966, .834], [-1.465, .9755, .868],
  [-.98, .942, .896], [-.30, .922, .892], [.45, .928, .898], [1.05, .960, .916],
  [1.465, .975, .924], [1.96, .958, .912], [2.32, .918, .892], [2.504, .858, .862],
] as const;

export function rs7BodySample(z: number): { width: number; belt: number } {
  let i = 0;
  while (i < sections.length - 2 && z > sections[i + 1]![0]) i++;
  const a = sections[i]!, b = sections[i + 1]!, t = T.MathUtils.clamp((z - a[0]) / (b[0] - a[0]), 0, 1);
  const before = sections[Math.max(0, i - 1)]!, after = sections[Math.min(sections.length - 1, i + 2)]!;
  const field = (j: 1 | 2) => {
    const m0 = (b[j] - before[j]) / (b[0] - before[0]), m1 = (after[j] - a[j]) / (after[0] - a[0]);
    return (2 * t * t * t - 3 * t * t + 1) * a[j] + (t * t * t - 2 * t * t + t) * (b[0] - a[0]) * m0 +
      (-2 * t * t * t + 3 * t * t) * b[j] + (t * t * t - t * t) * (b[0] - a[0]) * m1;
  };
  return { width: field(1), belt: field(2) };
}

function rs7LowerSill(z: number, c: VehicleVisualConfig): number {
  if (z < -1.86) return mix(c.body.sillY, .166, T.MathUtils.smoothstep(-z, 1.86, 2.48));
  if (z > 1.86) return mix(c.body.sillY, .212, T.MathUtils.smoothstep(z, 1.86, 2.48));
  return c.body.sillY;
}

export function rs7ArchLower(z: number, c: VehicleVisualConfig): number {
  const distance = Math.min(Math.abs(z + c.wheelBase / 2), Math.abs(z - c.wheelBase / 2));
  const radius = c.wheelRadius + .041;
  const sill = rs7LowerSill(z, c);
  if (distance <= radius) return c.wheelRadius + Math.sqrt(Math.max(0, radius * radius - distance * distance));
  return mix(c.wheelRadius, sill, T.MathUtils.smoothstep(distance, radius, radius + .036));
}

/** Smooth compound corner/vertical sweep shared by bumpers, fenders and optical apertures (zero corner pinch). */
export function rs7EndDepth(x: number, y: number, front: boolean): number {
  const a = Math.min(1.06, Math.abs(x) / .915);
  const h = y - (front ? .44 : .55);
  const sweep = .056 * a * a + (front ? .115 : .092) * a ** 4 + (front ? .22 : .16) * h * h;
  const undercut = (1 - T.MathUtils.smoothstep(y, .165, .42)) * (front ? (.018 + .028 * a * a) : (.034 + .038 * a * a));
  return (front ? -1 : 1) * (2.504 - sweep - undercut);
}

function rs7SideX(z: number, y: number, sill: number): number {
  const s = rs7BodySample(z), h = T.MathUtils.clamp((y - sill) / Math.max(.05, s.belt - sill), 0, 1);
  const door = 1 - T.MathUtils.smoothstep(Math.abs(z), .86, 1.32);
  // Prominent RS quattro wheel-arch blisters over both axles + crisp tornado shoulder crease.
  const blisterFront = Math.exp(-(((z + 1.465) / .44) ** 2)) * Math.exp(-(((h - .74) / .18) ** 2));
  const blisterRear = Math.exp(-(((z - 1.465) / .48) ** 2)) * Math.exp(-(((h - .76) / .18) ** 2));
  const shoulderCrease = (.018 + .012 * (blisterFront + blisterRear)) * Math.exp(-(((h - .80) / .095) ** 2));
  const lowerScallop = .024 * door * Math.exp(-(((h - .46) / .18) ** 2));
  const rockerKick = .014 * door * Math.exp(-(((h - .14) / .09) ** 2));
  const raw = s.width
    - .046 * T.MathUtils.smoothstep(h, .80, 1.01)
    - (.058 + .026 * (1 - door)) * (1 - h) ** 2
    + shoulderCrease - lowerScallop + rockerKick
    - .020 * door * (1 - T.MathUtils.smoothstep(h, .16, .34));
  return raw <= .958 ? raw : .958 + .0175 * (1 - Math.exp(-(raw - .958) / .0175));
}

function rs7SweptZ(x: number, y: number, z: number): number {
  const end = Math.sign(z) * 2.504;
  return z + (rs7EndDepth(x, y, z < 0) - end) * T.MathUtils.smoothstep(Math.abs(z), 1.94, 2.504);
}

/** Tessellated projected aperture: every point follows the compound bumper, including its interior. */
function facePatch(name: string, outline: readonly P[], front: boolean, proud: number, material: T.Material): T.Mesh {
  const points = outline.map(([x, y]) => new T.Vector2(x, y)), faces = T.ShapeUtils.triangulateShape(points, []);
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const n = 6;
  for (const face of faces) {
    const a = points[face[0]!]!, b = points[face[1]!]!, c = points[face[2]!]!;
    const point = (i: number, j: number): P => {
      const x = a.x + (b.x - a.x) * i / n + (c.x - a.x) * j / n;
      const y = a.y + (b.y - a.y) * i / n + (c.y - a.y) * j / n;
      return [x, y, rs7EndDepth(x, y, front) + (front ? -proud : proud)];
    };
    const triangle = (p0: P, p1: P, p2: P) => {
      const base = positions.length / 3;
      for (const p of [p0, p1, p2]) { positions.push(...p); uv.push(p[0], p[1]); }
      indices.push(base, base + 1, base + 2);
    };
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
      triangle(point(i, j), point(i + 1, j), point(i, j + 1));
      if (i + j < n - 1) triangle(point(i + 1, j), point(i + 1, j + 1), point(i, j + 1));
    }
  }
  return surfaceMesh(name, positions, indices, uv, material);
}

export function rs7Rings(parent: T.Group, at: P, radius: number, material: T.Material, rear = false): void {
  const g = new T.TorusGeometry(radius, radius * .09, 6, 22);
  for (let i = 0; i < 4; i++) {
    const ring = mesh('Audi interlocking ring', g, material);
    ring.position.set(at[0] + (i - 1.5) * radius * 1.55, at[1], at[2]);
    if (rear) ring.rotation.y = Math.PI;
    parent.add(ring);
  }
}

function textBadge(label: string, width: number, height: number, color = '#dce1e6', rhombus = false): T.Material {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 128;
  const c = canvas.getContext('2d')!;
  if (rhombus) {
    c.fillStyle = '#c81d2e';
    c.beginPath(); c.moveTo(86, 26); c.lineTo(148, 26); c.lineTo(116, 102); c.lineTo(54, 102); c.closePath(); c.fill();
    c.fillStyle = color; c.font = 'italic 700 84px "Bahnschrift", Arial, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(label, 166, 66, 330);
  } else {
    c.fillStyle = color; c.font = 'italic 600 72px "Bahnschrift", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, 256, 64, 496);
  }
  const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace;
  texture.userData.rs7BadgeAspect = width / height;
  return new T.MeshStandardMaterial({ map: texture, transparent: true, alphaTest: .12, roughness: .35, metalness: .55, side: T.DoubleSide });
}

function brakeDiscTexture(): T.CanvasTexture {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const cx = 128, cy = 128;
  const grad = c.createRadialGradient(cx, cy, 46, cx, cy, 126);
  grad.addColorStop(0, '#2a2e33'); grad.addColorStop(.38, '#383d44'); grad.addColorStop(.40, '#8d949b');
  grad.addColorStop(.72, '#adb3ba'); grad.addColorStop(.96, '#7c838b'); grad.addColorStop(1, '#3b4046');
  c.fillStyle = grad; c.fillRect(0, 0, 256, 256);
  // Concentric brushed machining grooves.
  c.strokeStyle = 'rgba(40,44,48,0.28)'; c.lineWidth = 1;
  for (let r = 56; r < 122; r += 4) { c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); }
  // Cross-drilled RS ventilation pattern.
  c.fillStyle = '#1b1f23';
  for (let i = 0; i < 16; i++) {
    const base = i * Math.PI / 8;
    for (let j = 0; j < 4; j++) {
      const a = base + j * .065, r = 64 + j * 15;
      c.beginPath(); c.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2.4, 0, Math.PI * 2); c.fill();
    }
  }
  const tex = new T.CanvasTexture(canvas); tex.colorSpace = T.SRGBColorSpace; return tex;
}

export function buildAudiRS72025Exterior(root: T.Group, c: VehicleVisualConfig): void {
  // Authentic Audi Nardo Grey (LY7C) — deep solid-metallic gloss grey with high clearcoat.
  const paint = vehiclePaint(c.body.color, { metalness: .36, roughness: .22, clearcoat: 1.0, clearcoatRoughness: .10, envMapIntensity: 1.05, side: T.DoubleSide });
  const dark = new T.MeshStandardMaterial({ color: 0x0a0d11, roughness: .74, side: T.DoubleSide });
  const gloss = new T.MeshPhysicalMaterial({ color: 0x101317, roughness: .18, metalness: .30, clearcoat: .78, side: T.DoubleSide });
  const titanium = new T.MeshStandardMaterial({ color: c.body.trimColor, metalness: .74, roughness: .42, side: T.DoubleSide });
  const chrome = new T.MeshStandardMaterial({ color: 0xcfd5dc, metalness: .94, roughness: .18, side: T.DoubleSide });
  const seams = new T.MeshStandardMaterial({ color: 0x262a2f, roughness: .82 });
  const glass = rs7Glazing(c.windowGlass!.color, c.windowGlass!.windowOpacity);
  const windscreen = rs7Glazing(c.windowGlass!.color, c.windowGlass!.windshieldOpacity);
  const lens = new T.MeshPhysicalMaterial({ color: 0x121920, roughness: .15, clearcoat: .85, side: T.DoubleSide });
  const laserBlue = new T.MeshStandardMaterial({ color: 0x2f86e8, emissive: 0x1e6dd8, emissiveIntensity: .65, roughness: .25 });
  const rearLens = new T.MeshPhysicalMaterial({ color: 0x2a080d, roughness: .16, metalness: .18, clearcoat: .82, side: T.DoubleSide });
  const light = (part: T.Mesh, key: string) => { part.userData.lightingKey = key; part.castShadow = false; return part; };
  const box = (name: string, size: P, at: P, material: T.Material, parent = root) => {
    const part = surfaceRounded(name, size, at, material, .007, 3); parent.add(part); return part;
  };
  const line = (name: string, points: P[], radius: number, material: T.Material) => {
    const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)), false, 'centripetal');
    const part = mesh(name, new T.TubeGeometry(curve, Math.max(12, points.length * 2), radius, 4, false), material); root.add(part); return part;
  };

  box('RS7 recessed underbody', [1.36, .035, 4.18], [0, c.body.groundClearance + .018, 0], dark);

  for (const side of [-1, 1]) {
    const body = surfaceGrid('RS7 continuous widebody with open wheel arches', 120, 10, (u, v): P => {
      const z = mix(-2.504, 2.504, u), s = rs7BodySample(z), lower = rs7ArchLower(z, c);
      const sill = rs7LowerSill(z, c);
      const heights = [0, .12, .25, .40, .54, .65, .74, .81, .88, .94, 1] as const;
      const y = Math.max(lower, mix(sill, s.belt, heights[Math.round(v * 10)]!));
      const x = side * rs7SideX(z, y, sill);
      return [x, y, rs7SweptZ(x, y, z)];
    }, paint);
    // Analytic surface normals prevent wheel-arch row compression from rippling fender reflections.
    const normals = body.geometry.getAttribute('normal'), points = body.geometry.getAttribute('position');
    const field = (z: number, y: number) => {
      const sill = rs7LowerSill(z, c), sx = side * rs7SideX(z, y, sill);
      return new T.Vector3(sx, y, rs7SweptZ(sx, y, z));
    };
    for (let row = 0; row <= 120; row++) for (let col = 0; col <= 10; col++) {
      const i = row * 11 + col, z = mix(-2.504, 2.504, row / 120), y = points.getY(i), e = .0006;
      const dz = field(z + e, y).sub(field(z - e, y)), dy = field(z, y + e).sub(field(z, y - e));
      const n = dz.cross(dy).normalize(); if (n.x * side < 0) n.negate(); normals.setXYZ(i, n.x, n.y, n.z);
    }
    root.add(body);

    // Wheelhouse liners & crisp sculpted wheel arch lips.
    for (const axle of [-c.wheelBase / 2, c.wheelBase / 2]) {
      const radius = c.wheelRadius + .041;
      root.add(surfaceGrid('RS7 dark wheelhouse upper liner', 34, 3, (u, v): P => {
        const angle = mix(0, Math.PI, u), z = axle + Math.cos(angle) * (radius - .004);
        return [side * mix(rs7BodySample(z).width - .008, .66, v), c.wheelRadius + Math.sin(angle) * (radius - .004), z];
      }, dark));
      const archPts: P[] = Array.from({ length: 30 }, (_, i) => {
        const a = i / 29 * Math.PI, z = axle + Math.cos(a) * radius;
        const y = c.wheelRadius + Math.sin(a) * radius;
        return [side * (rs7SideX(z, y, rs7LowerSill(z, c)) + .003), y, z];
      });
      line('RS7 sculpted painted wheel arch lip', archPts, .007, paint);
    }

    // Matte-titanium RS side sill blade tucked along lower rocker between axles.
    const sillPts: P[] = Array.from({ length: 16 }, (_, i) => {
      const z = mix(-.98, .98, i / 15), y = .198 + .006 * (i / 15);
      return [side * (rs7SideX(z, y, c.body.sillY) + .006), y, z];
    });
    line('RS7 titanium side sill blade', sillPts, .012, titanium);

    // Subtle crisp four-door shut lines.
    for (const z of [-.89, .38, 1.18]) {
      const s = rs7BodySample(z);
      const seam: P[] = Array.from({ length: 18 }, (_, i) => {
        const y = mix(.225, s.belt - .008, i / 17), sz = z - .025 * (1 - i / 17);
        return [side * (rs7SideX(sz, y, c.body.sillY) + .0022), y, sz];
      });
      line('RS7 four-door shut line', seam, .0015, seams);
    }

    // Flush-pocket body-colour Audi pull door handles.
    for (const z of [.14, 1.00]) {
      const s = rs7BodySample(z), yH = s.belt - .062;
      const x = rs7SideX(z, yH, c.body.sillY);
      box('RS7 door pull shadow pocket', [.008, .024, .148], [side * (x + .001), yH - .003, z], dark);
      box('RS7 body-color pull handle', [.020, .017, .134], [side * (x + .010), yH + .002, z], paint);
    }
  }

  // Sculpted long RS 7 hood with four signature longitudinal powerdome character creases.
  root.add(surfaceGrid('RS7 crowned long hood', 38, 28, (u, v): P => {
    const z = mix(-2.504, -.98, u), s = rs7BodySample(z), a = v * 2 - 1, absA = Math.abs(a);
    const sill = rs7LowerSill(z, c);
    const x = a * rs7SideX(z, s.belt, sill);
    const crown = (.034 + .018 * T.MathUtils.smoothstep(u, .06, .82)) * (1 - a * a);
    const innerDome = .011 * Math.exp(-(((absA - .32) / .085) ** 2)) * Math.sin(Math.PI * Math.pow(u, .85));
    const outerCrease = .010 * Math.exp(-(((absA - .67) / .065) ** 2)) * Math.sin(Math.PI * u);
    const y = s.belt + crown + innerDome + outerCrease;
    return [x, y, rs7SweptZ(x, y, z)];
  }, paint));

  // Sealed windshield cowl tray.
  root.add(surfaceGrid('RS7 sealed windshield cowl', 6, 22, (u, v): P => {
    const a = v * 2 - 1, end = rs7WindshieldBase(a), s = rs7BodySample(-.98);
    return [
      mix(a * rs7SideX(-.98, s.belt, c.body.sillY), end[0], u),
      mix(s.belt + .050 * (1 - a * a), end[1], u),
      mix(-.98, end[2], u),
    ];
  }, dark));

  buildAudiRS72025Canopy(root, c, { paint, shadowline: gloss, glass, windshield: windscreen }, (z, side): P => {
    const s = rs7BodySample(z); return [side * rs7SideX(z, s.belt, rs7LowerSill(z, c)), s.belt, z];
  });

  // Short crisp Sportback ducktail deck behind the swept rear glass (z = 2.185 .. 2.504).
  root.add(surfaceGrid('RS7 short integral tailgate deck', 14, 24, (u, v): P => {
    const z = mix(2.185, 2.504, u), s = rs7BodySample(z), a = v * 2 - 1;
    const x = a * rs7SideX(z, s.belt, rs7LowerSill(z, c));
    const ducktail = .010 * T.MathUtils.smoothstep(u, .62, 1) * (1 - .45 * a * a);
    const y = s.belt + .022 * (1 - a * a) + ducktail;
    return [x, y, rs7SweptZ(x, y, z)];
  }, paint));

  // Sculpted front and rear bumper aprons + sealed lower returns (flush width match at lower fender corners).
  for (const front of [true, false]) {
    const lowY = front ? .166 : .212;
    root.add(surfaceGrid(front ? 'RS7 sculpted front bumper' : 'RS7 rear bumper', 16, 36, (u, v): P => {
      const a = v * 2 - 1, end = front ? -2.504 : 2.504, s = rs7BodySample(end);
      const y = mix(lowY, s.belt, u) + (front ? .034 : .026) * (1 - a * a) * u ** 7;
      const x = a * rs7SideX(end, y, lowY);
      return [x, y, rs7EndDepth(x, y, front)];
    }, paint));
    root.add(surfaceGrid('RS7 sealed lower bumper return', 4, 30, (u, v): P => {
      const end = front ? -2.504 : 2.504;
      const x = (v * 2 - 1) * mix(rs7SideX(end, lowY, lowY), .66, u), y = mix(lowY, c.body.groundClearance + .035, u);
      return [x, y, mix(rs7EndDepth(x, lowY, front), (front ? -1 : 1) * 2.02, u)];
    }, dark));
  }

  // Front fascia: wide low Singleframe honeycomb grille, Ur-quattro top slit, titanium front splitter & side flics.
  const frontPoint = (x: number, y: number, proud = .007): P => [x, y, rs7EndDepth(x, y, true) - proud];
  const rearPoint = (x: number, y: number, proud = .007): P => [x, y, rs7EndDepth(x, y, false) + proud];

  // Signature Ur-quattro horizontal nose slit directly above the Singleframe grille.
  root.add(facePatch('RS7 Ur-quattro upper nose slit', [[-.52, .690, 0], [.52, .690, 0], [.54, .676, 0], [-.54, .676, 0]], true, .011, dark));

  const grilleOutline: P[] = [[-.56, .662, 0], [.56, .662, 0], [.695, .495, 0], [.585, .232, 0], [-.585, .232, 0], [-.695, .495, 0]];
  root.add(facePatch('RS7 broad hexagonal Singleframe recess', grilleOutline, true, .010, dark));
  const grilleRim: P[] = [];
  grilleOutline.forEach((a, i) => {
    const b = grilleOutline[(i + 1) % grilleOutline.length]!;
    for (let j = 0; j < 7; j++) grilleRim.push(frontPoint(mix(a[0], b[0], j / 7), mix(a[1], b[1], j / 7), .017));
  });
  root.add(path('RS7 gloss-black Singleframe surround', grilleRim, .008, gloss, true));

  // Crisp 3D gloss-black honeycomb grille texture.
  const grilleCanvas = document.createElement('canvas'); grilleCanvas.width = grilleCanvas.height = 256;
  const gc = grilleCanvas.getContext('2d')!; gc.fillStyle = '#06080b'; gc.fillRect(0, 0, 256, 256);
  for (let row = -1; row < 6; row++) for (let col = -1; col < 6; col++) {
    const x = col * 64 + (row % 2) * 32, y = row * 55.425;
    const bevel = gc.createLinearGradient(x, y - 36, x, y + 36);
    bevel.addColorStop(0, '#464d52'); bevel.addColorStop(.42, '#20252a'); bevel.addColorStop(1, '#090c0e');
    gc.strokeStyle = bevel; gc.lineWidth = 6.5; gc.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3, px = x + Math.sin(a) * 35.5, py = y + Math.cos(a) * 35.5;
      i ? gc.lineTo(px, py) : gc.moveTo(px, py);
    }
    gc.closePath(); gc.stroke(); gc.strokeStyle = '#050709'; gc.lineWidth = 1.2; gc.stroke();
  }
  const grilleTexture = new T.CanvasTexture(grilleCanvas); grilleTexture.colorSpace = T.SRGBColorSpace;
  grilleTexture.wrapS = grilleTexture.wrapT = T.RepeatWrapping; grilleTexture.repeat.set(4.6, 3.6); grilleTexture.anisotropy = 4;
  const grilleMaterial = new T.MeshStandardMaterial({ map: grilleTexture, bumpMap: grilleTexture, bumpScale: .0035, roughness: .30, metalness: .55, side: T.DoubleSide });
  root.add(facePatch('RS7 three-dimensional honeycomb grille', grilleOutline, true, .013, grilleMaterial));

  rs7Rings(root, frontPoint(0, .592, .025), .040, chrome);
  const frontBadge = new T.Mesh(new T.PlaneGeometry(.155, .038), textBadge('RS 7', .155, .038, '#e3e7ec', true));
  frontBadge.name = 'RS7 front grille badge'; frontBadge.position.set(...frontPoint(-.36, .540, .024)); frontBadge.rotation.y = Math.PI; root.add(frontBadge);
  box('RS7 front registration plinth', [.395, .072, .016], frontPoint(0, .418, .014), dark);
  const frontPlate = new T.Mesh(new T.PlaneGeometry(.365, .052), textBadge('RS 7 performance', .365, .052));
  frontPlate.position.set(...frontPoint(0, .418, .024)); frontPlate.rotation.y = Math.PI; root.add(frontPlate);
  // Sweeping matte-titanium front chin splitter blade flush with the lower bumper corner width.
  const frontChinHalfW = rs7SideX(-2.504, .170, .166) - .008;
  root.add(surfaceGrid('RS7 fitted titanium front blade', 3, 34, (u, v): P =>
    frontPoint(mix(-frontChinHalfW, frontChinHalfW, v), mix(.168, .194, u), .018 + .006 * (1 - u)), titanium));

  for (const side of [-1, 1]) {
    const signal = side < 0 ? 'left' : 'right';
    // Deep triangular RS outboard side air intakes + matte-titanium vertical flics (flush inside bumper wrap).
    const intake: P[] = [[side * .820, .540, 0], [side * .862, .522, 0], [side * .868, .225, 0], [side * .675, .220, 0], [side * .634, .265, 0], [side * .772, .484, 0]];
    root.add(facePatch('RS7 outboard vertical air intake', intake, true, .011, grilleMaterial));
    root.add(facePatch('RS7 shaped titanium intake side blade', [
      [side * .820, .544, 0], [side * .865, .526, 0], [side * .872, .222, 0], [side * .832, .224, 0],
    ], true, .022, titanium));

    // Sleek low-slung C8 RS 7 HD Matrix LED headlamp with characteristic notched lower edge.
    const lampCorners: P[] = [
      [side * .468, .668, 0], [side * .828, .706, 0], [side * .876, .676, 0],
      [side * .834, .608, 0], [side * .668, .612, 0], [side * .635, .600, 0], [side * .532, .604, 0],
    ];
    const housing = facePatch('RS7 angular HD Matrix headlamp housing', lampCorners, true, .012, lens);
    housing.userData.vehicleBodyPart = 'headlamp'; root.add(housing);
    // Crisp lower angular DRL light guide + 10 fine slanted upper/vertical DRL blades + blue laser accent.
    const guide: P[] = [[side * .512, .654, 0], [side * .548, .614, 0], [side * .826, .626, 0], [side * .874, .670, 0]];
    light(line('RS7 lower angular LED light guide', guide.map(([x, y]) => frontPoint(x, y, .019)), .004, lens), 'position');
    for (let i = 0; i < 9; i++) {
      const x = side * (.552 + i * .036), y = .684 + i * .0016;
      const blade = light(box('RS7 narrow upper DRL blade', [.016, .013, .004], frontPoint(x, y, .018), lens), 'position');
      blade.rotation.z = side * .28;
      if (i % 2 === 0) light(box('RS7 front amber signal optic', [.028, .005, .004], frontPoint(x, y - .016, .019), lens), signal);
    }
    // Signature Audi laser-light blue optical accent inside dark headlamp housing.
    box('RS7 laser light blue accent', [.026, .009, .003], frontPoint(side * .685, .654, .017), laserBlue);
    for (const x of [.605, .745]) {
      const optic = light(box('RS7 HD Matrix low beam optic', [.064, .018, .004], frontPoint(side * x, .650, .018), lens), 'head');
      optic.rotation.y = -Math.atan((rs7EndDepth(side * x + .001, .650, true) - rs7EndDepth(side * x - .001, .650, true)) / .002);
    }

    // Smoked wedge rear tail lamps with 10 slanted vertical OLED/LED signature blades.
    const tailOutline: P[] = [
      [side * .465, .838, 0], [side * .875, .835, 0], [side * .902, .778, 0],
      [side * .610, .748, 0], [side * .472, .774, 0],
    ];
    root.add(facePatch('RS7 swept rear lamp housing', tailOutline, false, .011, rearLens));
    for (let i = 0; i < 10; i++) {
      const tx = side * (.505 + i * .038), ty = .796 + i * .0012;
      const fin = light(box('RS7 slanted rear LED signature blade', [.008, .034, .005], rearPoint(tx, ty, .015), rearLens), 'tail');
      fin.rotation.z = -side * .12;
      if (i % 2 === 0) light(box('RS7 rear turn segment', [.032, .007, .005], rearPoint(tx, .826, .016), rearLens), signal);
    }
    for (const [name, key, x, y, width, height, material] of [
      ['RS7 rear brake optic', 'brake', side * .695, .768, .38, .013, rearLens],
      ['RS7 reverse optic', 'reverse', side * .565, .756, .11, .011, lens],
      ['RS7 rear fog optic', 'fogRear', side * .685, .412, .125, .012, rearLens],
    ] as const) {
      const optic = surfaceGrid(name, 1, 10, (u, v): P => rearPoint(x + (v - .5) * width, y + (u - .5) * height, .017), material);
      root.add(light(optic, key));
    }

    // Massive trademark RS oval exhaust outlets tucked cleanly into the diffuser cutouts.
    const oval = new T.TorusGeometry(.062, .0095, 10, 36); oval.scale(1.88, .96, 1);
    const tip = mesh('RS7 large oval exhaust finisher', oval, chrome);
    tip.position.set(...rearPoint(side * .655, .286, .022)); tip.rotation.y = side * .26; root.add(tip);
    const hollow = mesh('RS7 exhaust dark inner bore', new T.CircleGeometry(.058, 32).scale(1.88, .96, 1), dark);
    hollow.position.set(...rearPoint(side * .655, .286, .020)); hollow.rotation.y = side * .26; root.add(hollow);
  }

  // Full-width smoked center rear light bar & continuous glowing LED tail strip.
  root.add(facePatch('RS7 center rear smoked light bar', [[-.47, .828, 0], [.47, .828, 0], [.47, .792, 0], [-.47, .792, 0]], false, .011, rearLens));
  light(line('RS7 full-width rear light strip', Array.from({ length: 33 }, (_, i) => rearPoint(mix(-.87, .87, i / 32), .810, .017)), .0055, rearLens), 'tail');

  // Fitted gloss-black rear diffuser with matte-titanium upper trim accent & flush aerodynamic strakes.
  root.add(surfaceGrid('RS7 fitted curved gloss-black rear diffuser', 8, 32, (u, v): P => {
    const x = (v * 2 - 1) * .84, y = mix(.210, .368, u);
    return rearPoint(x, y, .010);
  }, gloss));
  line('RS7 titanium diffuser upper trim bar', Array.from({ length: 24 }, (_, i) => rearPoint(mix(-.82, .82, i / 23), .368, .016)), .0065, titanium);
  for (const x of [-.34, -.17, 0, .17, .34]) {
    const p = rearPoint(x, .248, .016);
    box('RS7 diffuser vane', [.011, .062, .055], [p[0], p[1], p[2] - .015], gloss);
  }

  rs7Rings(root, rearPoint(0, .712, .020), .034, chrome, true);
  const rearBadge = new T.Mesh(new T.PlaneGeometry(.155, .038), textBadge('RS 7', .155, .038, '#e3e7ec', true));
  rearBadge.position.set(...rearPoint(-.65, .698, .018)); rearBadge.name = 'RS7 rear badge'; root.add(rearBadge);
  box('RS7 rear registration recess', [.45, .102, .012], rearPoint(0, .548, .011), dark);
  const rearPlate = new T.Mesh(new T.PlaneGeometry(.365, .052), textBadge('RS 7 performance', .365, .052));
  rearPlate.position.set(...rearPoint(0, .548, .019)); root.add(rearPlate);

  // Flush-retracted active tailgate spoiler (rises smoothly at 100+ km/h).
  const spoiler = new T.Group(); spoiler.name = 'RS7 retractable tailgate spoiler'; spoiler.position.set(0, .884, 2.31);
  box('RS7 painted spoiler airfoil', [1.28, .018, .155], [0, 0, 0], paint, spoiler);
  for (const x of [-.42, .42]) box('RS7 spoiler lift support', [.028, .085, .028], [x, -.045, 0], dark, spoiler);
  root.add(spoiler);

  for (const [material, name] of [
    [paint, 'RS7 continuous painted panels'], [dark, 'RS7 static intake and wheelhouse lining'],
    [gloss, 'RS7 gloss-black exterior trim'], [titanium, 'RS7 titanium exterior trim'],
    [chrome, 'RS7 exterior rings and exhaust trim'], [seams, 'RS7 panel shut lines'],
    [laserBlue, 'RS7 laser light blue accents'], [grilleMaterial, 'RS7 honeycomb grille meshes'],
    [rearLens, 'RS7 smoked rear lamp housings'],
  ] as const) batchRS7Parts(root, material, name);
}

export class AudiRS7Spoiler {
  private fraction = 0;
  private extended = false;
  public constructor(private readonly root: T.Object3D) {}
  public update(t: InstrumentTelemetry, dt: number): void {
    const speed = Math.abs(t.speedKmh);
    this.extended = this.extended ? speed > 80 : speed >= 100;
    this.fraction = T.MathUtils.damp(this.fraction, this.extended ? 1 : 0, 2.2, Math.max(0, dt));
    this.root.position.y = .884 + .095 * this.fraction;
    this.root.rotation.x = -.10 * this.fraction;
  }
}

export function buildAudiRS72025Wheels(root: T.Group, c: VehicleVisualConfig) {
  const radius = c.wheelRadius, width = c.dimensions.wheelWidth, rim = .268, face = width / 2 - .012;
  const alloy = new T.MeshStandardMaterial({ color: 0xc5ccd3, metalness: .90, roughness: .22 });
  const anthracite = new T.MeshStandardMaterial({ color: 0x2a2f36, metalness: .72, roughness: .36 });
  const discMat = new T.MeshStandardMaterial({ map: brakeDiscTexture(), metalness: .76, roughness: .34 });
  const redCaliper = new T.MeshPhysicalMaterial({ color: 0xc41c28, roughness: .26, metalness: .22, clearcoat: .75 });
  const rubber = new T.MeshStandardMaterial({ map: tyreDetailTexture(width, 0x15171a), roughness: .88 });

  const tyre = new T.LatheGeometry([
    [rim, -width / 2], [.298, -width / 2], [radius - .012, -width * .43],
    [radius, -width * .27], [radius, width * .27], [radius - .012, width * .43],
    [.298, width / 2], [rim, width / 2], [rim, -width / 2],
  ].map(([r, y]) => new T.Vector2(r, y)), 48).rotateZ(Math.PI / 2);
  const barrel = new T.CylinderGeometry(rim, rim, width * .90, 40, 1, true).rotateZ(Math.PI / 2);
  const lip = new T.TorusGeometry(rim - .004, .0055, 7, 48).rotateY(Math.PI / 2);
  const hub = new T.CylinderGeometry(.044, .048, .016, 20).rotateZ(Math.PI / 2);

  // Authentic sculpted 21" Audi RS 10-spoke star-blade / 5-twin-Y-spoke concave wheel face.
  const machinedSpokes: T.BufferGeometry[] = [];
  const darkSpokes: T.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const baseAngle = i * Math.PI * 2 / 5;
    for (const s of [-1, 1]) {
      // Sculpted V-star blade flaring from hub to rim with slight concave dish.
      const blade = new T.Shape();
      blade.moveTo(s * .005, .044);
      blade.lineTo(s * .018, .044);
      blade.lineTo(s * .058, .258);
      blade.lineTo(s * .036, .262);
      blade.lineTo(s * .014, .165);
      blade.closePath();
      const frontGeo = new T.ExtrudeGeometry(blade, { depth: .011, bevelEnabled: false, curveSegments: 1 });
      // Concave dish tilt toward hub.
      const pos = frontGeo.getAttribute('position');
      for (let k = 0; k < pos.count; k++) {
        const r = Math.hypot(pos.getX(k), pos.getY(k));
        pos.setZ(k, pos.getZ(k) - (1 - T.MathUtils.clamp((r - .044) / .218, 0, 1)) * .026);
      }
      frontGeo.computeVertexNormals();
      frontGeo.rotateY(Math.PI / 2).rotateX(baseAngle);
      machinedSpokes.push(frontGeo);

      const shadowGeo = new T.ExtrudeGeometry(blade, { depth: .018, bevelEnabled: false, curveSegments: 1 });
      const spos = shadowGeo.getAttribute('position');
      for (let k = 0; k < spos.count; k++) {
        const r = Math.hypot(spos.getX(k), spos.getY(k));
        spos.setX(k, spos.getX(k) * 1.18);
        spos.setZ(k, spos.getZ(k) - .016 - (1 - T.MathUtils.clamp((r - .044) / .218, 0, 1)) * .026);
      }
      shadowGeo.computeVertexNormals();
      shadowGeo.rotateY(Math.PI / 2).rotateX(baseAngle);
      darkSpokes.push(shadowGeo);
    }
  }
  const spokeFace = mergeGeometries(machinedSpokes)!; machinedSpokes.forEach(g => g.dispose());
  const spokeBacking = mergeGeometries(darkSpokes)!; darkSpokes.forEach(g => g.dispose());

  // Curved 10-piston RS brake caliper arc geometry.
  const caliperGeo = (rIn: number, rOut: number, arc: number, thick: number) => {
    const shape = new T.Shape();
    shape.absarc(0, 0, rOut, -arc / 2, arc / 2, false);
    shape.absarc(0, 0, rIn, arc / 2, -arc / 2, true);
    shape.closePath();
    const g = new T.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: .006, bevelSize: .005, bevelSegments: 2, curveSegments: 10 });
    g.translate(0, 0, -thick / 2);
    g.rotateY(Math.PI / 2);
    return g;
  };
  const frontCaliperGeo = caliperGeo(.158, .222, 1.05, .064);
  const rearCaliperGeo = caliperGeo(.142, .196, .82, .052);

  const wheels: T.Mesh[] = [], pivots = {} as Record<VehicleWheelId, T.Group>, anchors = localWheelPositions(c.dimensions);
  for (const id of VEHICLE_WHEEL_IDS) {
    const p = anchors[id], sign = id.endsWith('Left') ? -1 : 1, front = id.startsWith('front');
    const pivot = pivots[id] = new T.Group(); pivot.name = `${id} RS7 wheel mount`; pivot.userData.wheelId = id;
    pivot.position.set(p.x, p.y - (c.staticBodyOffsetY ?? 0), p.z);
    const wheel = mesh('RS7 275/35 R21 performance tyre', tyre, rubber);
    wheel.add(mesh('RS7 21-inch inner barrel', barrel, anthracite));
    const discGeo = new T.CylinderGeometry(front ? .210 : .185, front ? .210 : .185, .016, 36).rotateZ(Math.PI / 2);
    const spokeClone = spokeFace.clone();
    const backClone = spokeBacking.clone();
    if (sign < 0) { spokeClone.scale(-1, 1, 1); backClone.scale(-1, 1, 1); }
    for (const [name, geometry, material, x] of [
      ['RS7 420/370mm ventilated brake disc', discGeo, discMat, .042],
      ['RS7 machined rim edge', lip, alloy, face],
      ['RS7 ten-spoke star blade alloy', spokeClone, alloy, face - .004],
      ['RS7 anthracite spoke pocket backing', backClone, anthracite, face - .006],
      ['RS7 wheel centre cap', hub, anthracite, face - .014],
    ] as const) {
      const part = mesh(name, geometry, material); part.position.x = sign * x; wheel.add(part);
    }
    const capRings = new T.Group(); capRings.position.set(sign * (face - .003), 0, 0); capRings.rotation.y = sign * Math.PI / 2;
    rs7Rings(capRings, [0, 0, 0], .008, alloy); batchRS7Parts(capRings, alloy, 'RS7 four-ring wheel cap');
    const ringsMesh = capRings.children[0] as T.Mesh | undefined;
    if (ringsMesh) { ringsMesh.position.copy(capRings.position); ringsMesh.rotation.copy(capRings.rotation); wheel.add(ringsMesh); }
    batchRS7Parts(wheel as unknown as T.Group, alloy, 'RS7 ten-spoke star blade alloy');
    batchRS7Parts(wheel as unknown as T.Group, anthracite, 'RS7 wheel barrel and spoke pockets');
    const caliper = mesh('RS7 fixed red brake caliper', front ? frontCaliperGeo : rearCaliperGeo, redCaliper);
    caliper.position.set(sign * .042, 0, 0);
    // Front caliper sits on trailing edge (+Z, toward firewall); rear caliper sits on leading edge (-Z, toward cabin).
    caliper.rotation.x = front ? Math.PI + .18 : -.18;
    pivot.add(wheel, caliper); root.add(pivot); wheels.push(wheel);
  }
  return { pivots, wheels };
}
