import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceMesh } from './SurfaceVehicleGeometry';
import { VOLKSWAGEN_MARK_PATH } from './assets/volkswagenMark';
import type { Vector3Tuple as P } from './VehicleVisualConfig';

const mix = T.MathUtils.lerp;

/** Model-local static batching. Dynamic displays/lamps stay separate. */
export function magotanJoin(name: string, parts: T.Mesh[], material: T.Material): T.Mesh {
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

export function magotanPath(
  name: string,
  points: readonly P[],
  radius: number,
  material: T.Material,
  closed = false,
): T.Mesh {
  let curve: T.Curve<T.Vector3>;
  if (closed) {
    const line = new T.CurvePath<T.Vector3>();
    for (let i = 0; i < points.length; i++) {
      line.add(new T.LineCurve3(new T.Vector3(...points[i]!), new T.Vector3(...points[(i + 1) % points.length]!)));
    }
    curve = line;
  } else {
    curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)), false, 'catmullrom', .08);
  }
  const segs = closed ? Math.max(8, points.length * 2) : Math.max(4, points.length * 3);
  const m = new T.Mesh(new T.TubeGeometry(curve, segs, radius, 5, closed), material);
  m.name = name;
  m.castShadow = m.receiveShadow = true;
  return m;
}

export function magotanBeam(name: string, a: P, b: P, radius: number, material: T.Material): T.Mesh {
  const from = new T.Vector3(...a), to = new T.Vector3(...b), delta = to.clone().sub(from);
  const m = new T.Mesh(new T.CylinderGeometry(radius, radius, delta.length(), 12), material);
  m.name = name;
  m.position.copy(from).add(to).multiplyScalar(.5);
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
  m.castShadow = m.receiveShadow = true;
  return m;
}

export function magotanPolygon(name: string, points: readonly P[], material: T.Material): T.Mesh {
  const a = new T.Vector3(...points[0]!), b = new T.Vector3(...points[1]!), c = new T.Vector3(...points[2]!);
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

/** Capped world-space swept rings for sculpted pillars, steering spokes and dash fascia. */
export function magotanSweep(name: string, rings: readonly (readonly P[])[], material: T.Material): T.Mesh {
  const count = rings[0]!.length;
  const positions = rings.flatMap(ring => ring.flat());
  const uvs: number[] = rings.flatMap((_ring, idx) =>
    Array.from({ length: count }, (_u, around) => [around / count, 1 - idx / Math.max(1, rings.length - 1)]).flat());
  const indices: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const a = r * count + i, b = r * count + (i + 1) % count;
      indices.push(a, a + count, b, b, a + count, b + count);
    }
  }
  for (const endIdx of [0, rings.length - 1]) {
    const ring = rings[endIdx]!;
    const p0 = new T.Vector3(...ring[0]!), p1 = new T.Vector3(...ring[1]!), p2 = new T.Vector3(...ring[2]!);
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

/** Soft upholstered cushion/bolster/shroud volume via superellipsoid. */
export function magotanUpholstered(
  name: string,
  size: P,
  position: P,
  material: T.Material,
  power = .55,
): T.Mesh {
  const geometry = new T.SphereGeometry(1, 14, 10);
  const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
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

/** Beveled rounded slab for trim bezels, console plates and screen housings. */
export function magotanBevel(
  name: string,
  size: P,
  position: P,
  material: T.Material,
  radius = .012,
): T.Mesh {
  const r = Math.min(radius, size[0] * .28, size[1] * .28, size[2] * .28);
  const w = Math.max(.002, size[0] - 2 * r), h = Math.max(.002, size[1] - 2 * r);
  const x = -w / 2, y = -h / 2;
  const s = new T.Shape();
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new T.ExtrudeGeometry(s, {
    depth: Math.max(.002, size[2] - 2 * r),
    steps: 1,
    bevelEnabled: true,
    bevelSize: r,
    bevelThickness: r,
    bevelSegments: 1,
    curveSegments: 3,
  });
  g.translate(0, 0, -size[2] / 2 + r);
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / size[0] + .5, p.getY(i) / size[1] + .5);
  const m = new T.Mesh(g, material);
  m.name = name;
  m.position.set(...position);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Flat graphics on curved optical surfaces are avoided: shallow closed lenses. */
export function magotanLens(
  name: string,
  outline: readonly (readonly [number, number])[],
  z: (x: number) => number,
  material: T.Material,
  facing = 1,
): T.Mesh {
  const p: number[] = [], uv: number[] = [], idx: number[] = [], n = outline.length;
  const xs = outline.map(o => o[0]), ys = outline.map(o => o[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  for (const depth of [0, -.014 * facing]) {
    for (const [x, y] of outline) {
      p.push(x, y, z(x) + depth);
      uv.push((x - minX) / Math.max(1e-4, maxX - minX), (y - minY) / Math.max(1e-4, maxY - minY));
    }
  }
  const tris = T.ShapeUtils.triangulateShape(outline.map(pt => new T.Vector2(...pt)), []);
  for (const [a, b, c] of tris) idx.push(a!, b!, c!, n + c!, n + b!, n + a!);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(i, j, n + i, j, n + j, n + i); }
  return surfaceMesh(name, p, idx, uv, material);
}

/** Reuses the checked-in VW vector mark, with no remote assets or async texture fetch. */
export function magotanBadgeMaterial(darkBacking = true): T.MeshStandardMaterial {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const ctx = cv.getContext('2d');
  if (ctx) {
    ctx.fillStyle = darkBacking ? '#0b1118' : '#1b222a';
    ctx.fillRect(0, 0, 256, 256);
    ctx.save(); ctx.translate(12, 12); ctx.scale(232 / 24, 232 / 24);
    ctx.fillStyle = '#e5edf2';
    if (typeof Path2D !== 'undefined') ctx.fill(new Path2D(VOLKSWAGEN_MARK_PATH));
    ctx.restore();
  }
  const tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({ map: tex, roughness: .22, metalness: .42 });
}

/** Longitudinal China B9 stations: Z, body half-width, shoulder height, beltline glass X. */
export const MAGOTAN_STATIONS: readonly (readonly [number, number, number, number])[] = [
  [-2.495, .825, .840, .690],
  [-2.380, .876, .872, .752],
  [-2.140, .908, .900, .795],
  [-1.820, .922, .922, .818],
  [-1.4355, .927, .933, .830],
  [-1.020, .926, .942, .834],
  [-.320, .925, .947, .836],
  [.320, .925, .952, .835],
  [.950, .926, .958, .832],
  [1.4355, .927, .964, .826],
  [1.820, .916, .966, .808],
  [2.150, .898, .962, .778],
  [2.380, .870, .954, .736],
  [2.495, .825, .945, .690],
];

export function magotanSampleStation(z: number) {
  let i = 0;
  while (i < MAGOTAN_STATIONS.length - 2 && MAGOTAN_STATIONS[i + 1]![0]! < z) i++;
  const a = MAGOTAN_STATIONS[i]!, b = MAGOTAN_STATIONS[i + 1]!;
  const t = T.MathUtils.clamp((z - a[0]!) / (b[0]! - a[0]!), 0, 1);
  return {
    width: mix(a[1]!, b[1]!, t),
    y: mix(a[2]!, b[2]!, t),
    belt: mix(a[3]!, b[3]!, t),
  };
}

/** Smooth wraparound corner curve so nose/tail fascias join side panels seamlessly. */
export function magotanCornerZ(width: number, z: number): number {
  return z - Math.sign(z) * .155 * (Math.abs(width) / .927) ** 2.8 *
    T.MathUtils.clamp((Math.abs(z) - 1.98) / .515, 0, 1);
}

export function magotanFrontZ(x: number): number {
  return -2.495 + .155 * (Math.abs(x) / .927) ** 2.8;
}

export function magotanRearZ(x: number): number {
  return 2.495 - .155 * (Math.abs(x) / .927) ** 2.8;
}

export function magotanHalfWidth(z: number): number {
  return magotanSampleStation(z).width;
}

export function magotanSideX(z: number, y: number): number {
  const s = magotanSampleStation(z), rockerY = .235;
  const f = T.MathUtils.clamp((y - rockerY) / Math.max(.001, s.y - rockerY), 0, 1);
  // Crisp taut German shoulder bevel above a sculpted clean door surface.
  const crease = .008 * Math.exp(-(((f - .44) / .14) ** 2)) * Math.exp(-((z / 1.55) ** 6));
  const width = (f < .78
    ? s.width - .046 * (1 - Math.sin(f / .78 * Math.PI / 2))
    : mix(s.width, s.belt, ((f - .78) / .22) ** 1.45)) - crease;
  return width;
}

export function magotanArchBottom(z: number, centerY: number, radius: number): number {
  let bottom = .235;
  for (const axle of [-1.4355, 1.4355]) {
    const dz = z - axle;
    if (Math.abs(dz) < radius) bottom = Math.max(bottom, centerY + Math.sqrt(radius * radius - dz * dz));
  }
  return bottom;
}

export function magotanRoofHeight(z: number, x: number): number {
  const u = T.MathUtils.clamp((z - (-.34)) / (1.14 - (-.34)), 0, 1);
  const across = T.MathUtils.clamp(Math.abs(x) / .685, 0, 1);
  return 1.425 + .037 * Math.sin(u * Math.PI) - .028 * across * across;
}

export function magotanSideGlassX(y: number): number {
  const t = T.MathUtils.clamp((y - .945) / (1.425 - .945), 0, 1);
  return mix(.834, .685, t);
}

export function magotanWindshieldPoint(u: number, v: number): P {
  const across = v * 2 - 1;
  const bulge = .024 * (1 - across * across) * Math.sin(u * Math.PI);
  const z = mix(-1.00, -.34, u) - bulge;
  const y = mix(.960, 1.425, u) + .007 * (1 - across * across);
  return [across * mix(.834, .685, u), y, z];
}

export function magotanRearGlassPoint(u: number, v: number): P {
  const across = v * 2 - 1;
  const bulge = .020 * (1 - across * across) * Math.sin(u * Math.PI);
  const z = mix(1.80, 1.14, u) + bulge;
  const y = mix(.965, 1.425, u) + .006 * (1 - across * across);
  return [across * mix(.810, .685, u), y, z];
}

export function magotanFrontWindowCorners(sign: number): readonly P[] {
  return [
    [sign * magotanSideGlassX(.948), .948, -.94],
    [sign * magotanSideGlassX(1.418), 1.418, -.32],
    [sign * magotanSideGlassX(1.430), 1.430, .28],
    [sign * magotanSideGlassX(.952), .952, .28],
  ];
}

export function magotanRearWindowCorners(sign: number): readonly P[] {
  return [
    [sign * magotanSideGlassX(.952), .952, .35],
    [sign * magotanSideGlassX(1.430), 1.430, .35],
    [sign * magotanSideGlassX(1.415), 1.415, 1.07],
    [sign * magotanSideGlassX(1.110), 1.110, 1.48],
    [sign * magotanSideGlassX(.960), .960, 1.36],
  ];
}

export function magotanQuarterWindowCorners(sign: number): readonly P[] {
  return [
    [sign * magotanSideGlassX(.960), .960, 1.39],
    [sign * magotanSideGlassX(1.110), 1.110, 1.50],
    [sign * magotanSideGlassX(1.015), 1.015, 1.62],
  ];
}

/** Closed A-pillar ring bridging windshield edge and front side glass frame. */
export function magotanAPillarRing(sign: number, t: number, interior = false): P[] {
  const [wx, wy, wz] = magotanWindshieldPoint(t, sign < 0 ? 0 : 1);
  const fy = mix(.952, 1.418, t), fz = mix(-.945, -.320, t);
  const fx = sign * magotanSideGlassX(fy);
  const inset = interior ? -.012 : .004;
  return [
    [wx, wy + .004, wz - .004],
    [fx + sign * inset, fy + .004, fz],
    [fx + sign * (inset - .016), fy - .014, fz + .018],
    [wx - sign * .022, wy - .020, wz + .018],
  ];
}
