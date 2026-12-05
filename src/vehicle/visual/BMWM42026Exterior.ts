import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import { label, steeringBadge } from './BMW530Geometry';
import { bmwM4WindshieldBase, buildBMWM42026Canopy } from './BMWM42026Canopy';
import { batchBMWM4Parts } from './BMWM42026Geometry';
import { BMW_M4_FRONT_OVERHANG, BMW_M4_REAR_OVERHANG, BMW_M4_VISIBLE_ARCH_CLEARANCE } from './BMWM42026VisualConfig';
import { surfaceGrid, surfaceMesh, surfaceRounded } from './SurfaceVehicleGeometry';
import type { MirrorVisualConfig, VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';
import type { MirrorSurfaceMesh } from './VehicleVisual';

type Pair = readonly [number, number];
const lerp = T.MathUtils.lerp;

function joinPanelNormals(panels: T.Mesh[]): void {
  const vertices = new Map<string, Array<{ normals: T.BufferAttribute; index: number }>>();
  for (const { geometry } of panels) {
    const points = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal') as T.BufferAttribute;
    for (let i = 0; i < points.count; i++) {
      const key = [points.getX(i), points.getY(i), points.getZ(i)].map(value => Math.round(value * 10000)).join(',');
      const entries = vertices.get(key) ?? [];
      entries.push({ normals, index: i });
      vertices.set(key, entries);
    }
  }
  const normal = new T.Vector3(), component = new T.Vector3();
  for (const entries of vertices.values()) {
    if (entries.length < 2) continue;
    normal.set(0, 0, 0);
    for (const { normals, index } of entries) normal.add(component.fromBufferAttribute(normals, index));
    normal.normalize();
    for (const { normals, index } of entries) normals.setXYZ(index, normal.x, normal.y, normal.z);
  }
}

class BMWM4GlassMaterial extends T.MeshPhysicalMaterial {
  public override onBeforeCompile(shader: Parameters<T.Material['onBeforeCompile']>[0]): void {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>',
      'diffuseColor.a *= gl_FrontFacing ? 1.58 : 0.29;\n#include <alphatest_fragment>');
  }
}

function line(name: string, points: P[], radius: number, material: T.Material): T.Mesh {
  const path = new T.CatmullRomCurve3(points.map(point => new T.Vector3(...point)));
  const mesh = new T.Mesh(new T.TubeGeometry(path, points.length * 4, radius, 5), material);
  mesh.name = name;
  return mesh;
}

export function buildBMWM42026Exterior(root: T.Group, config: VehicleVisualConfig): void {
  const { dimensions: d, body } = config;
  const axleZ = d.wheelBase / 2;
  const front = -axleZ - BMW_M4_FRONT_OVERHANG;
  const rear = axleZ + BMW_M4_REAR_OVERHANG;
  // The painted lip follows the stationary silhouette. The tub below provides full travel clearance.
  const archRadius = d.wheelRadius + BMW_M4_VISIBLE_ARCH_CLEARANCE;
  const paint = new T.MeshPhysicalMaterial({ color: body.color, metalness: .36, roughness: .32,
    clearcoat: .48, clearcoatRoughness: .29, specularIntensity: .55, envMapIntensity: .49, side: T.DoubleSide });
  const dark = new T.MeshStandardMaterial({ color: 0x0d1012, roughness: .72, side: T.DoubleSide });
  const gloss = new T.MeshPhysicalMaterial({ color: 0x0a0d10, roughness: .35, metalness: .16,
    clearcoat: .20, specularIntensity: .38, envMapIntensity: .27, side: T.DoubleSide });
  const meshTile = new Uint8Array(64 * 48);
  for (let j = 0; j < 48; j++) for (let i = 0; i < 64; i++) {
    const distance = (x: number, y: number) => Math.max(x, Math.abs(y) * .74 + x * .5);
    const x = Math.abs(i - 32), y = Math.abs(j - 24);
    const cell = Math.min(distance(x, y), distance(32 - x, 24 - y));
    meshTile[j * 64 + i] = Math.round(93 * T.MathUtils.smoothstep(cell, 15.5, 18.3));
  }
  const meshPattern = new T.DataTexture(meshTile, 64, 48, T.RedFormat);
  meshPattern.wrapS = meshPattern.wrapT = T.RepeatWrapping;
  meshPattern.repeat.set(24, 26);
  meshPattern.magFilter = T.LinearFilter;
  meshPattern.minFilter = T.LinearMipmapLinearFilter;
  meshPattern.generateMipmaps = true;
  meshPattern.needsUpdate = true;
  const intakeMesh = new T.MeshStandardMaterial({ color: 0x20262c, roughness: .76,
    metalness: .12, bumpMap: meshPattern, bumpScale: .0018, side: T.DoubleSide });
  const carbonPattern = new T.DataTexture(new Uint8Array([
    38, 55, 45, 34, 55, 38, 34, 45, 45, 34, 38, 55, 34, 45, 55, 38,
  ]), 4, 4, T.RedFormat);
  carbonPattern.wrapS = carbonPattern.wrapT = T.RepeatWrapping;
  carbonPattern.repeat.set(108, 106);
  carbonPattern.magFilter = T.LinearFilter;
  carbonPattern.minFilter = T.LinearMipmapLinearFilter;
  carbonPattern.generateMipmaps = true;
  carbonPattern.needsUpdate = true;
  const carbon = new T.MeshPhysicalMaterial({ color: 0x20252a, bumpMap: carbonPattern, bumpScale: .00025,
    roughness: .37, metalness: .34, clearcoat: .35, envMapIntensity: .30, side: T.DoubleSide });
  const glass = new BMWM4GlassMaterial({ color: config.windowGlass!.color, roughness: .155,
    metalness: .04, envMapIntensity: .17, transparent: true, depthWrite: false, opacity: config.windowGlass!.windowOpacity,
    side: T.DoubleSide, forceSinglePass: true });
  const windshield = glass.clone();
  windshield.opacity = config.windowGlass!.windshieldOpacity;
  const optics = new T.MeshStandardMaterial({ color: 0x1d2832, metalness: .45, roughness: .24, side: T.DoubleSide });
  const tailLens = new T.MeshPhysicalMaterial({ color: 0x531524, metalness: .23, roughness: .23,
    clearcoat: .7, side: T.DoubleSide });
  const alloy = new T.MeshStandardMaterial({ color: 0x8b949d, metalness: .84, roughness: .22, side: T.DoubleSide });
  const led = new T.MeshStandardMaterial({ color: 0x262b31 });
  const crowned = (x: number): number => Math.max(0, 1 - x * x);
  const zCurve = new T.CatmullRomCurve3([
    [front, .877, .721], [-2.15, .909, .768], [-1.91, .930, .796], [-1.53, .944, .812],
    [-1.25, .934, .826], [-.95, .913, .837], [-.51, .902, .849], [.12, .903, .862],
    [.69, .929, .880], [1.19, d.width / 2, .907], [1.50, .953, .916],
    [1.95, .948, .907], [2.24, .929, .896], [rear, .913, .870],
  ].map(point => new T.Vector3(...point)), false, 'catmullrom', .42);
  const sillHeight = (z: number): number => body.sillY + (z < 0 ? .013 : .020) * T.MathUtils.smoothstep(Math.abs(z), 1.9, z < 0 ? -front : rear);
  const archBottom = (z: number): number => {
    const offset = Math.abs(Math.abs(z) - axleZ);
    const arch = d.wheelRadius + Math.sqrt(Math.max(0, archRadius ** 2 - offset ** 2));
    return lerp(sillHeight(z), arch, 1 - T.MathUtils.smoothstep(offset, archRadius * .97, archRadius + .014));
  };
  // One surface defines each bumper and its corner joins. Lamps and grilles
  // reference the same depth, so their edges stay on the bumper from oblique views.
  const endDepth = (x: number, y: number, isFront: boolean): number => {
    const lateral = Math.abs(x) / .87;
    const vertical = y - (isFront ? .46 : .52);
    const sweep = (isFront ? .048 : .037) * lateral * lateral + (isFront ? .152 : .128) * lateral ** 6;
    const roll = vertical * vertical * (isFront ? .29 : .27);
    const lower = 1 - T.MathUtils.smoothstep(y, .223, isFront ? .438 : .508);
    const undercut = lower * (isFront ? .024 + .029 * lateral ** 2 : .042 + .069 * lateral ** 2);
    return isFront ? front + sweep + roll + undercut : rear - sweep - roll - undercut;
  };
  const sweptZ = (x: number, y: number, z: number): number => {
    const isFront = z < 0;
    const end = isFront ? front : rear;
    return z + (endDepth(x, y, isFront) - end) * T.MathUtils.smoothstep(Math.abs(z), isFront ? 1.81 : 1.96, Math.abs(end));
  };
  const bodyAt = (s: number, v: number, side: number): P => {
    const station = zCurve.getPoint(s);
    const z = station.x;
    const sill = sillHeight(z);
    const y = lerp(archBottom(z), station.z, v);
    // Shaping is evaluated on the full section. The wheel opening only trims
    // that section, so the reflections remain continuous across the fender.
    const h = (y - sill) / (station.z - sill);
    const centerPanel = 1 - T.MathUtils.smoothstep(Math.abs(z), .87, 1.34);
    const shoulderInset = .051 * T.MathUtils.smoothstep(h, .81, 1.012);
    const doorScallop = .022 * centerPanel * (1 - T.MathUtils.smoothstep(h, .33, .72));
    const lowerTaper = (.051 + .032 * (1 - centerPanel)) * (1 - h) ** 2;
    const x = side * (station.y - shoulderInset - lowerTaper - doorScallop);
    return [x, y, sweptZ(x, y, z)];
  };
  const paintedPanels: T.Mesh[] = [];
  const longitudinalSections = [[0, .379, 37], [.379, .744, 32], [.744, 1, 28]] as const;
  for (const side of [-1, 1]) {
    for (const [start, end, rows] of longitudinalSections) {
      paintedPanels.push(surfaceGrid('M4 sculpted sill, door and flared fenders', rows, 10,
        (u, v) => bodyAt(lerp(start, end, side < 0 ? u : 1 - u), v, side), paint));
    }
    root.add(surfaceGrid('M4 dark wheelhouse returns and rocker underside', 96, 1, (s, v) => {
      const [x, y, z] = bodyAt(s, 0, side);
      return [lerp(x, side * .645, v), y - .028 * v, z];
    }, dark));
    for (const axle of [-1, 1]) {
      const z = axle * axleZ;
      root.add(surfaceGrid('M4 sealed inner wheelhouse', 13, 5, (u, v) => {
        const dz = (u - .50) * .86;
        const arch = Math.sqrt(Math.max(0, (.426 ** 2) - dz * dz));
        return [side * (.635 - .036 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v)),
          lerp(.147, Math.max(.40, d.wheelRadius + arch), v), z + dz];
      }, dark));
    }
    root.add(surfaceGrid('M4 gloss black rocker blade', 35, 3, (u, v) => {
      const s = lerp(.183, .738, u);
      const [x, y, z] = bodyAt(s, .022, side);
      const taper = Math.sin(Math.PI * u) ** .55;
      return [x + side * .036 * taper * v, y - .021 * taper * v, z];
    }, gloss));
    const frontShut = [.355, .343, .338, .337];
    const rearShut = [.626, .651, .670, .666];
    const shut = (stations: number[]): P[] => stations.map((s, i) => {
      const [x, y, z] = bodyAt(s, .09 + i * .30, side);
      return [x + side * .0025, y, z];
    });
    const leading = shut(frontShut);
    const trailing = shut(rearShut);
    const sill: P[] = Array.from({ length: 10 }, (_, j) => {
      const [x, y, z] = bodyAt(lerp(frontShut[0]!, rearShut[0]!, (j + 1) / 11), .09, side);
      return [x + side * .0025, y, z];
    });
    root.add(line('M4 single long door shutline', [...leading.reverse(), ...sill, ...trailing], .00155, dark));
    const [hx, hy, hz] = bodyAt(.619, .91, side);
    const handle = surfaceRounded('M4 painted pull handle', [.022, .025, .13], [hx + side * .009, hy, hz], paint, .007);
    root.add(handle);
    root.add(surfaceGrid('M4 recessed swept fender gill', 9, 5, (u, v) => {
      const s = .291 + .015 * u + (.020 - .010 * u) * (v - .5);
      const [x, y, z] = bodyAt(s, .813 - .385 * u, side);
      return [x + side * .0048, y, z];
    }, gloss));
  }
  const deckAt = (s: number, v: number): P => {
    const station = zCurve.getPoint(s);
    const side = 2 * v - 1;
    const x = bodyAt(s, 1, 1)[0] * side;
    const bonnet = 1 - T.MathUtils.smoothstep(s, .38, .43);
    const crease = T.MathUtils.smootherstep(Math.abs(side), .18, .32) * (1 - T.MathUtils.smootherstep(Math.abs(side), .48, .62));
    const crown = lerp(.032, .064, bonnet) * crowned(side);
    const powerDome = -.017 * crease * bonnet * T.MathUtils.smootherstep(s, .029, .14) * (1 - T.MathUtils.smootherstep(s, .22, .373));
    const y = station.z + crown + powerDome;
    return [x, y, sweptZ(x, y, station.x)];
  };
  paintedPanels.push(surfaceGrid('M4 long sculpted bonnet', 37, 24,
    (u, v) => deckAt(lerp(0, .379, u), v), paint));
  paintedPanels.push(surfaceGrid('M4 broad rear quarters and short deck', 28, 24,
    (u, v) => deckAt(lerp(.744, 1, u), v), paint));
  root.add(surfaceGrid('M4 sealed windshield cowl', 6, 24, (u, v) => {
    const [x, y, z] = deckAt(.379, v);
    const [bx, by, bz] = bmwM4WindshieldBase(2 * v - 1);
    return [lerp(x, bx, u), lerp(y, by, u) - .009 * Math.sin(Math.PI * u), lerp(z, bz, u)];
  }, dark));
  root.add(surfaceRounded('M4 underfloor tray', [1.50, .032, 2.22],
    [0, body.groundClearance + .016, .08], dark, .012));
  buildBMWM42026Canopy(root, config, { paint, carbon, shadowline: gloss, glass, windshield },
    (u, side) => bodyAt(lerp(.379, .746, u), 1, side));

  const frontAt = (x: number, y: number): P => [x, y, endDepth(x, y, true)];
  const rearAt = (x: number, y: number): P => [x, y, endDepth(x, y, false)];
  for (const [isFront, at] of [[true, frontAt], [false, rearAt]] as const) {
    paintedPanels.push(surfaceGrid(isFront ? 'M4 front fascia' : 'M4 rear bumper skin', 10, 24, (u, v) => {
      const across = isFront ? v : 1 - v;
      const unit = across * 2 - 1;
      const s = isFront ? 0 : 1;
      const [edgeX, edgeY] = bodyAt(s, u, 1);
      const [, edgeTop] = bodyAt(s, 1, 1);
      const [, topY] = deckAt(s, across);
      const x = edgeX * unit;
      const y = edgeY + u ** 3 * (topY - edgeTop);
      return at(x, y);
    }, paint));
  }
  joinPanelNormals(paintedPanels);
  root.add(...paintedPanels);
  const panel = (name: string, contour: Pair[], at: (x: number, y: number) => P,
    material: T.Material, offset: number): T.Mesh => {
    const outline = contour.map(([x, y]) => new T.Vector2(x, y));
    const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
    const corners = new Map<string, number>();
    const addVertex = ([x, y]: Pair): void => {
      const key = `${x},${y}`;
      const existing = corners.get(key);
      if (existing !== undefined) { indices.push(existing); return; }
      const p = at(x, y);
      const index = positions.length / 3;
      corners.set(key, index);
      indices.push(index);
      positions.push(p[0], p[1], p[2] + offset);
      uvs.push(x + 1, y);
    };
    const middle = (a: Pair, b: Pair): Pair => [(a[0] + b[0]) * .5, (a[1] + b[1]) * .5];
    // Project the triangle midpoints onto the curved fascia as well as the outline.
    for (const [ia, ib, ic] of T.ShapeUtils.triangulateShape(outline, [])) {
      const a = contour[ia!]!, b = contour[ib!]!, c = contour[ic!]!;
      const ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
      [a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca].forEach(addVertex);
    }
    const mesh = surfaceMesh(name, positions, indices, uvs, material);
    root.add(mesh);
    return mesh;
  };
  const pathOn = (name: string, contour: Pair[], at: (x: number, y: number) => P,
    radius: number, material: T.Material, offset: number, key?: string): T.Mesh => {
    const mesh = line(name, contour.map(([x, y]) => {
      const p = at(x, y);
      return [x, y, p[2] + offset];
    }), radius, material);
    if (key) mesh.userData.lightingKey = key;
    root.add(mesh);
    return mesh;
  };
  const symmetric = (side: number, points: Pair[]): Pair[] => points.map(([x, y]) => [x * side, y]);
  for (const side of [-1, 1]) {
    const signal = side === -1 ? 'left' : 'right';
    const kidney = symmetric(side, [[.029, .685], [.065, .722], [.252, .723], [.309, .705], [.345, .653],
      [.365, .572], [.357, .471], [.329, .368], [.281, .272], [.239, .235], [.074, .233], [.046, .263], [.037, .407]]);
    panel('M4 tall recessed kidney grille', kidney, frontAt, dark, -.012);
    pathOn('M4 high-gloss kidney surround', [...kidney, kidney[0]!], frontAt, .012, gloss, -.016);
    for (const [y, outer] of [[.273, .248], [.328, .290], [.384, .320], [.451, .341], [.509, .351], [.566, .353], [.623, .338], [.680, .308]]) {
      pathOn('M4 horizontal kidney crossbar', symmetric(side, [[.050, y!], [.18, y!], [outer!, y!]]),
        frontAt, .0075, gloss, -.021);
    }
    const intake = symmetric(side, [[.394, .391], [.608, .399], [.671, .360], [.704, .290], [.644, .241],
      [.526, .223], [.285, .230], [.325, .279], [.364, .354]]);
    panel('M4 outer cooling intake', intake, frontAt, intakeMesh, -.010);
    panel('M4 diagonal intake shoulder', symmetric(side, [[.610, .440], [.670, .445], [.720, .419], [.709, .341], [.693, .300], [.666, .376]]),
      frontAt, gloss, -.017);
    panel('M4 vertical wheel air curtain', symmetric(side, [[.761, .429], [.791, .409], [.790, .330], [.760, .246], [.740, .265]]),
      frontAt, dark, -.013);
    const opticsAt = (x: number, y: number): P => {
      const p = frontAt(x, y);
      return [x, y, p[2] - .004];
    };
    const housing = symmetric(side, [[.398, .644], [.445, .675], [.551, .708], [.730, .732], [.847, .715], [.835, .675],
      [.774, .646], [.678, .618], [.554, .606], [.460, .612], [.408, .624]]);
    const head = panel('M4 LCI dark headlamp housing', housing, opticsAt, optics, -.019);
    head.userData.vehicleBodyPart = 'headlamp';
    pathOn('M4 multi-element projector carrier', symmetric(side, [[.442, .639], [.492, .635], [.608, .652], [.726, .682]]),
      opticsAt, .004, gloss, -.026);
    pathOn('M4 LED headlamp projector', symmetric(side, [[.446, .643], [.474, .646], [.496, .654]]),
      opticsAt, .012, led, -.033, 'head');
    for (const [x, rise] of [[.555, 0], [.747, .031]] as const) {
      pathOn('M4 facelift arrowhead DRL', symmetric(side, [[x + .003, .619 + rise], [x + .012, .675 + rise], [x - .006, .692 + rise]]),
        opticsAt, .008, led, -.029, 'position');
      pathOn('M4 facelift arrowhead direction indicator', symmetric(side, [[x - .006, .622 + rise], [x + .002, .674 + rise], [x - .016, .690 + rise]]),
        opticsAt, .0044, led, -.031, signal);
    }
    const tail = symmetric(side, [[.302, .802], [.467, .824], [.623, .851], [.785, .874], [.858, .870], [.879, .836],
      [.869, .777], [.831, .741], [.702, .749], [.567, .769], [.409, .771]]);
    panel('M4 smoked rear lamp lens', tail, rearAt, tailLens, .018);
    for (const dy of [0, .012, .024]) pathOn('M4 laser-style fibre-optic tail graphic', symmetric(side,
      [[.362 + (dy * 2), .795 + dy * .35], [.566, .799 + dy * .62], [.729, .801 + dy], [.812, .820 + dy], [.848, .834 + dy]]), rearAt, .0038, led, .024, 'tail');
    pathOn('M4 active rear brake strip', symmetric(side, [[.473, .782], [.633, .777], [.772, .769], [.831, .787]]), rearAt, .005, led, .025, 'brake');
    pathOn('M4 rear direction indicator', symmetric(side, [[.554, .777], [.655, .774], [.751, .763]]), rearAt, .004, led, .028, signal);
    pathOn('M4 rear reversing light', symmetric(side, [[.419, .780], [.480, .781]]), rearAt, .004, led, .026, 'reverse');
    const onQuarter = (s: number, y: number, offset: number): P => {
      const bottom = archBottom(zCurve.getPoint(s).x);
      const v = (y - bottom) / (zCurve.getPoint(s).z - bottom);
      const [x, , z] = bodyAt(s, v, side);
      return [x + side * offset, y, z];
    };
    root.add(surfaceGrid('M4 front lamp wrap into wing', 10, 3, (u, v) => {
      const s = .119 * u;
      const y = lerp(lerp(.654, .737, u), lerp(.714, .741, u), v);
      const [x, , z] = onQuarter(s, y, .004);
      return [x, y, z - .021 * (1 - u) ** 3];
    }, optics));
    root.add(surfaceGrid('M4 rear lens wrap into quarter', 10, 3, (u, v) => {
      const s = 1 - .098 * u;
      const y = lerp(lerp(.769, .860, u), lerp(.866, .863, u), v);
      const [x, , z] = onQuarter(s, y, .0045);
      return [x, y, z + .020 * (1 - u) ** 3];
    }, tailLens));
    const diffuser = symmetric(side, [[0, .207], [.595, .211], [.692, .251], [.689, .337], [.618, .389], [.535, .399], [0, .400]]);
    panel('M4 gloss black rear diffuser', diffuser, rearAt, gloss, .018);
    panel('M4 diffuser strake', symmetric(side, [[.199, .398], [.221, .395], [.234, .214], [.186, .213]]), rearAt, dark, .028);
    panel('M4 diffuser outer fence', symmetric(side, [[.543, .390], [.565, .385], [.598, .221], [.560, .216]]), rearAt, dark, .027);
    pathOn('M4 vertical rear bumper reflector', symmetric(side, [[.815, .295], [.830, .448], [.829, .489]]), rearAt, .009, tailLens, .013);
    for (const x of [.314, .443]) {
      const end = rearAt(side * x, .245);
      const ring = new T.Mesh(new T.TorusGeometry(.044, .0055, 5, 20), alloy);
      ring.name = 'M4 round exhaust finisher';
      ring.position.set(end[0], end[1], end[2] + .054);
      const pipe = new T.Mesh(new T.CylinderGeometry(.045, .045, .11, 20, 1, true), gloss);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.copy(ring.position).z -= .055;
      const inside = new T.Mesh(new T.CircleGeometry(.040, 20), dark);
      inside.position.copy(ring.position).z -= .007;
      root.add(pipe, inside, ring);
    }
  }
  pathOn('M4 front splitter', [[-.771, .211], [-.650, .184], [-.42, .177], [0, .180], [.42, .177], [.650, .184], [.771, .211]], frontAt, .014, gloss, -.015);
  const frontPlateZ = frontAt(0, .456)[2] - .029;
  root.add(surfaceRounded('M4 front plate carrier bridge', [.513, .111, .018], [0, .454, frontPlateZ], dark, .007));
  root.add(label('M4 front plate', 'M4 COMPETITION', .477, .089, [0, .454, frontPlateZ - .010], [0, Math.PI, 0]));
  const bonnetShut = Array.from({ length: 17 }, (_, i): P => {
    const v = i / 16;
    const [x, y, z] = deckAt(.061 + .095 * Math.abs(v * 2 - 1) ** 2, v);
    return [x, y + .0012, z];
  });
  root.add(line('M4 front shutline across the fender tips', bonnetShut, .0016, dark));
  pathOn('M4 rear window upper stop light', [[-.185, 1.259], [0, 1.286], [.185, 1.259]],
    (x, y) => [x, y, .911], .005, led, 0, 'brake');
  pathOn('M4 rear fog light', [[-.39, .784], [-.345, .788]], rearAt, .005, led, .025, 'fogRear');
  const trunkShut: Pair[] = [[-.683, .868], [-.654, .781], [-.625, .692], [-.560, .622], [-.434, .594],
    [0, .589], [.434, .594], [.560, .622], [.625, .692], [.654, .781], [.683, .868]];
  pathOn('M4 rear deck and bumper shutline', trunkShut, rearAt, .0026, dark, .017);
  root.add(surfaceGrid('M4 integrated boot spoiler', 24, 3, (u, v) => {
    const x = (u * 2 - 1) * .744;
    const taper = Math.sin(Math.PI * u) ** .56;
    const y = deckAt(1, (x / .867 + 1) * .5)[1] + (.006 + .027 * v) * taper - .004;
    return [x, y, rearAt(x, y)[2] - (.142 - .100 * v) * taper];
  }, gloss));
  const rearPlateZ = rearAt(0, .744)[2] + .015;
  root.add(surfaceRounded('M4 rear plate surround', [.521, .124, .014], [0, .744, rearPlateZ], dark, .007));
  root.add(label('M4 rear plate legend', 'M4 COMPETITION', .488, .097, [0, .744, rearPlateZ + .008], [0, 0, 0]));
  const frontBadge = steeringBadge(.037);
  frontBadge.name = 'M4 bonnet BMW roundel';
  frontBadge.rotation.x = -1.18;
  const bonnet = deckAt(.022, .5);
  frontBadge.position.set(0, bonnet[1] + .007, bonnet[2]);
  const rearBadge = steeringBadge(.035);
  rearBadge.name = 'M4 boot BMW roundel';
  rearBadge.position.set(0, .868, rearAt(0, .868)[2] + .012);
  root.add(frontBadge, rearBadge);
  root.add(label('M4 boot model badge', 'M4', .095, .033, [.442, .854, rearAt(.442, .854)[2] + .015], [0, 0, 0]));
  batchBMWM4Parts(root, 'M4 Shadowline exterior trim', gloss);
  batchBMWM4Parts(root, 'M4 intake and wheelhouse lining', dark);
}

export function buildBMWM42026Wheels(root: T.Group, config: VehicleVisualConfig) {
  const rubber = new T.MeshStandardMaterial({ color: 0x131416, roughness: .91 });
  const rim = new T.MeshStandardMaterial({ color: 0x30343a, roughness: .27, metalness: .76 });
  const machined = new T.MeshStandardMaterial({ color: 0x747b83, roughness: .24, metalness: .88 });
  const steel = new T.MeshStandardMaterial({ color: 0x666b71, metalness: .77, roughness: .47 });
  const caliper = new T.MeshStandardMaterial({ color: 0x2152a6, metalness: .31, roughness: .34 });
  const pivots = {} as Record<VehicleWheelId, T.Group>;
  const wheels: T.Mesh[] = [];
  const positions = localWheelPositions(config.dimensions);
  const radius = config.dimensions.wheelRadius;
  for (const id of VEHICLE_WHEEL_IDS) {
    const front = id.startsWith('front');
    const at = positions[id];
    const side = Math.sign(at.x);
    const width = (front ? config.dimensions.frontWheelWidth : config.dimensions.rearWheelWidth)!;
    const rimRadius = (front ? 19 : 20) * .0254 / 2;
    const tyre = new T.LatheGeometry([
      [rimRadius, -.41], [rimRadius + .015, -.49], [radius - .026, -.5], [radius - .009, -.43],
      [radius, -.33], [radius, .33], [radius - .009, .43], [radius - .026, .5],
      [rimRadius + .015, .49], [rimRadius, .41], [rimRadius, -.41],
    ].map(([r, a]) => new T.Vector2(r!, a! * width)), 48);
    tyre.rotateZ(Math.PI / 2);
    const pivot = new T.Group();
    pivot.name = `${id} G82 wheel pivot`;
    pivot.userData.wheelId = id;
    pivot.position.set(at.x, at.y - (config.staticBodyOffsetY ?? 0), at.z);
    const wheel = new T.Mesh(tyre, rubber);
    wheel.name = front ? '275/35 ZR19 front tyre' : '285/30 ZR20 rear tyre';
    wheel.castShadow = wheel.receiveShadow = true;
    pivot.add(wheel);
    root.add(pivot);
    wheels.push(wheel);
    pivots[id] = pivot;
    const face = width * .415 * side;
    const lip = new T.Mesh(new T.TorusGeometry(rimRadius + .003, .008, 6, 44), machined);
    lip.rotation.y = Math.PI / 2;
    lip.position.x = face;
    lip.name = front ? '19-inch forged alloy rim' : '20-inch forged alloy rim';
    const disc = new T.Mesh(new T.CylinderGeometry(front ? .190 : .185, front ? .190 : .185, .014, 32), steel);
    disc.rotation.z = Math.PI / 2;
    disc.position.x = face - side * .036;
    disc.name = 'M compound brake rotor';
    const hub = new T.Mesh(new T.CylinderGeometry(.055, .055, .025, 24), rim);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = face;
    wheel.add(lip, disc, hub);
    const spokeGroups: [T.BufferGeometry[], T.BufferGeometry[]] = [[], []];
    const addSpoke = (a: number, from: Pair, to: Pair, w: number, index: 0 | 1) => {
      const angle = a - Math.atan2(to[0] - from[0], to[1] - from[1]);
      const spoke = new T.BoxGeometry(.022, w, Math.hypot(to[0] - from[0], to[1] - from[1]));
      spoke.rotateX(angle);
      const dy = (from[0] + to[0]) * .5;
      const dz = (from[1] + to[1]) * .5;
      spoke.translate(face, dy * Math.cos(a) - dz * Math.sin(a), dy * Math.sin(a) + dz * Math.cos(a));
      spokeGroups[index].push(spoke);
    };
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * .4;
      addSpoke(a, [0, .049], [0, .133], .024, 0);
      addSpoke(a, [0, .126], [-.034, rimRadius - .007], .014, 1);
      addSpoke(a, [0, .126], [.034, rimRadius - .007], .014, 1);
    }
    for (const [i, spokes] of spokeGroups.entries()) {
      const merged = mergeGeometries(spokes)!;
      spokes.forEach(spoke => spoke.dispose());
      const spokeMesh = new T.Mesh(merged, i ? machined : rim);
      spokeMesh.name = 'M forged double-spoke alloy';
      wheel.add(spokeMesh);
    }
    const brake = surfaceRounded(front ? 'Blue six-piston M front caliper' : 'Blue M rear caliper',
      [.052, .075, .139], [face - side * .026, .164, -.049], caliper, .022);
    brake.rotation.x = -.22;
    pivot.add(brake);
  }
  return { pivots, wheels };
}

export function buildBMWM42026SideMirror(root: T.Group, mirrorRoot: T.Group, side: 'left' | 'right',
  config: MirrorVisualConfig, trimColor: number): MirrorSurfaceMesh {
  const sign = side === 'left' ? -1 : 1;
  const housing = new T.Group();
  housing.name = `M4 ${side} twin-stalk mirror housing`;
  housing.position.set(...config.position);
  housing.rotation.set(...config.rotation);
  const [width, height] = config.size;
  const cap = new T.MeshPhysicalMaterial({ color: trimColor, metalness: .31, roughness: .24,
    clearcoat: .8, side: T.DoubleSide });
  const seal = new T.MeshStandardMaterial({ color: 0x0a0c0e, roughness: .68, side: T.DoubleSide });
  const outline = new T.SplineCurve([
    [-.47, -.28], [-.34, -.48], [.10, -.48], [.38, -.36], [.49, -.12], [.47, .24],
    [.30, .45], [-.05, .48], [-.41, .39], [-.48, .09], [-.47, -.28],
  ].map(([x, y]) => new T.Vector2(x! * width * sign, y! * height)));
  const mirrorPoint = (u: number) => outline.getPoint(u);
  housing.add(surfaceGrid('M4 aerodynamic door mirror cap', 32, 7, (u, v) => {
    const p = mirrorPoint(u);
    const bulge = 1.13 - .60 * v * v;
    return [p.x * bulge - sign * v * .013, p.y * bulge + .004 * v, -config.housingDepth * Math.sin(v * Math.PI * .5)];
  }, cap));
  housing.add(surfaceGrid('M4 mirror glass chamfer', 32, 2, (u, v) => {
    const p = mirrorPoint(u);
    return [p.x * (1 + .13 * v), p.y * (1 + .13 * v), -.002 * v];
  }, seal));
  const signal = line('M4 mirror amber repeater', [[-sign * .070, -.020, -.042], [0, -.029, -.045],
    [sign * .070, -.017, -.041]], .0032, seal);
  signal.userData.lightingKey = side;
  housing.add(signal);
  root.add(housing);

  const mount = config.mountPosition ?? config.position;
  const [x, y, z] = config.position;
  const stalk = surfaceGrid('M4 hollow-profile mirror support', 13, 8, (u, v) => {
    const phase = v * 2 * Math.PI;
    return [lerp(mount[0], x - sign * .063, u) + .015 * Math.cos(phase),
      lerp(mount[1], y - .019, u) - .019 * Math.sin(Math.PI * u) + .021 * Math.sin(phase),
      lerp(mount[2], z - .023, u) + .040 * Math.cos(phase) * (1 - .47 * u)];
  }, cap);
  root.add(stalk);
  const upperStalk = surfaceGrid('M4 swept upper mirror horn', 12, 4, (u, v) => [
    x - sign * (.079 + u * .078), y + .032 - .018 * u * u + .010 * (v - .5),
    z - .034 - .086 * u + .014 * Math.sin(Math.PI * v) * Math.sin(Math.PI * u),
  ], cap);
  root.add(upperStalk);
  housing.traverse(child => { child.userData.vehicleBodyPart = 'mirror-housing'; });
  stalk.userData.vehicleBodyPart = upperStalk.userData.vehicleBodyPart = 'mirror-housing';
  const vertices = Array.from({ length: 32 }, (_, i) => mirrorPoint(i / 32));
  const surface = surfaceMesh(`M4 ${side} mirror surface`, vertices.flatMap(p => [p.x, p.y, .001]),
    T.ShapeUtils.triangulateShape(vertices, []).flat(), vertices.flatMap(p => [p.x / width + .5, p.y / height + .5]),
    new T.MeshStandardMaterial({ color: 0xafbec9, roughness: .045, metalness: .93, side: T.DoubleSide })) as MirrorSurfaceMesh;
  surface.position.copy(housing.position);
  surface.rotation.copy(housing.rotation);
  surface.castShadow = surface.receiveShadow = false;
  surface.userData.mirrorSide = side;
  surface.renderOrder = 3;
  mirrorRoot.add(surface);
  return surface;
}
