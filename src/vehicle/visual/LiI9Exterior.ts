import * as THREE from 'three';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import { surfaceGrid, surfaceMesh } from './SurfaceVehicleGeometry';
import { vehicleGlass, vehiclePaint } from './VehicleMaterials';
import {
  LI_I9_B_PILLAR_Z, LI_I9_COWL_Z, LI_I9_HATCH_GLASS_Z, LI_I9_HEADER_Z, LI_I9_REAR_HEADER_Z,
  liI9Belt, liI9RailLowerEdge, liI9Side, liI9Top,
} from './LiI9BodyShape';
import type { VehicleVisualConfig, Vector3Tuple } from './VehicleVisualConfig';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/** Model-year 2026 Home body. Side and front views traced relative to the wheels. */
export function buildLiI9Exterior(root: THREE.Group, config: VehicleVisualConfig): void {
  const front = -config.vehicleLength / 2 + .008, rear = config.vehicleLength / 2 - .007;
  const halfWidth = config.vehicleWidth / 2;
  const cowl = LI_I9_COWL_Z, header = LI_I9_HEADER_Z, rearHeader = LI_I9_REAR_HEADER_Z, hatch = LI_I9_HATCH_GLASS_Z;
  const rocker = .285, axleZ = config.wheelBase / 2;
  const archHalf = config.wheelRadius + .076;
  const archPeak = (config.body.wheelArchCenterY ?? config.wheelRadius) + config.wheelRadius + config.body.wheelArchClearance;
  const paint = vehiclePaint(config.body.color, { side: THREE.DoubleSide, roughness: .28 });
  const roofPaint = vehiclePaint(0x181d22, { side: THREE.DoubleSide, roughness: .24, metalness: .22 });
  const material = (color: number, roughness: number, metalness = .2) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
  const graphite = material(0x242629, .52), black = material(0x0b0d10, .43);
  const chrome = material(0x9d9e98, .31, .69), lens = material(0x22262a, .22), red = material(0x650c16, .27);
  const windscreen = vehicleGlass(0x485f73, config.windowGlass?.windshieldOpacity ?? .14);
  const frontGlass = vehicleGlass(0x465965, config.windowGlass?.windowOpacity ?? .26);
  const rearGlass = vehicleGlass(0x27333e, .66);
  const roofGlass = vehicleGlass(0x202b32, .79, { depthWrite: true });
  const liftgateGlass = vehicleGlass(0x27343e, .73);
  for (const pane of [windscreen, frontGlass, rearGlass, roofGlass, liftgateGlass]) pane.forceSinglePass = true;

  const endZ = (z: number, x: number, y: number): number => {
    const wrap = (Math.abs(x) / halfWidth) ** 3;
    const nose = .295 * wrap + .079 * clamp((.46 - y) / .175, 0, 1) + .053 * smoothstep(y, .60, .78);
    const tail = .221 * wrap + .071 * clamp((.46 - y) / .175, 0, 1);
    return z + nose * (1 - smoothstep(z, front, -2.02)) - tail * smoothstep(z, hatch, rear);
  };
  const archY = (z: number): number => {
    const distance = Math.abs(Math.abs(z) - axleZ) / archHalf;
    const arch = Math.sqrt(Math.max(0, 1 - distance * distance));
    return rocker + (archPeak - rocker) * arch;
  };
  const sideWidth = (z: number, y: number): number => {
    const [belt, beltHalf, shoulder] = liI9Belt(z);
    const crease = belt - .170, lower = rocker + .184;
    if (y >= crease) return lerp(shoulder, beltHalf, clamp((y - crease) / (belt - crease), 0, 1) ** 1.18);
    if (y >= lower) return lerp(shoulder - .028, shoulder, ((y - lower) / (crease - lower)) ** .66);
    return lerp(shoulder - .077, shoulder - .028, clamp((y - rocker) / (lower - rocker), 0, 1));
  };
  const flank = (side: number, z: number, y: number, offset = 0): Vector3Tuple => {
    const x = side * (sideWidth(z, y) + offset);
    return [x, y, endZ(z, x, y)];
  };
  const add = (name: string, rows: number, columns: number, point: (u: number, v: number) => Vector3Tuple,
    skin: THREE.Material, lightingKey?: string): THREE.Mesh => {
    const mesh = surfaceGrid('Li i9 ' + name, rows, columns, point, skin);
    if (skin.transparent || lightingKey) mesh.castShadow = false;
    if (lightingKey) mesh.userData.lightingKey = lightingKey;
    root.add(mesh);
    return mesh;
  };
  const deck = (z: number, across: number, crown: number, offset = 0): Vector3Tuple => {
    const [belt, width] = liI9Belt(z);
    const cross = across * across;
    const x = width * across, y = belt + crown * (1 - .52 * cross - .48 * cross * cross);
    return [x, y + offset, endZ(z, x, y)];
  };
  const hoodCrown = (z: number): number => .020 * smoothstep(z, front, cowl);
  add('hood', 32, 22, (u, v) => {
    const z = lerp(front, cowl, u);
    return deck(z, 2 * v - 1, hoodCrown(z));
  }, paint);
  add('hood shutline', 1, 38, (u, v) => {
    const across = 2 * v - 1;
    const z = -2.487 + .24 * across ** 4 + .0045 * u;
    return deck(z, across * .984, hoodCrown(z), .0031);
  }, graphite);
  add('liftgate shoulder', 9, 20, (u, v) => deck(lerp(hatch, rear, u), 2 * v - 1, .027 * (1 - u)), paint);

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left ' : 'right ';
    add(label + 'door and fender skin', 112, 8, (u, v) => {
      const z = lerp(front, rear, u);
      return flank(side, z, lerp(archY(z) + .014, liI9Belt(z)[0], side < 0 ? v : 1 - v));
    }, paint);
    add(label + 'black arch return and rocker', 112, 2, (u, v) => {
      const z = lerp(front, rear, u);
      const y = archY(z);
      return flank(side, z, y + v * lerp(.049, .016, smoothstep(y, rocker, rocker + .13)), .001);
    }, graphite);
    for (const axle of [-axleZ, axleZ]) {
      add(label + 'recessed wheelhouse', 28, 1, (u, v) => {
        const z = axle + archHalf * (2 * u - 1);
        const [x, y, depth] = flank(side, z, archY(z));
        return [x - side * .188 * v, y - .010 * v, depth];
      }, black);
      add(label + 'wheelhouse liner', 26, 1, (u, v) => {
        const z = axle + (archHalf + .039) * (2 * u - 1);
        return [side * .635, lerp(.220, archY(z) + .036, v), z];
      }, black);
    }
    for (const [top, bottom] of [[-1.084, -1.147], [LI_I9_B_PILLAR_Z, .040], [1.278, 1.214]]) {
      add(label + 'door shutline', 18, 1, (u, v) => {
        const z = lerp(top!, bottom!, u) + .057 * Math.sin(u * Math.PI) + .0035 * v;
        return flank(side, z, lerp(liI9Belt(z)[0] - .006, archY(z) + .041, u), .0038);
      }, graphite);
    }
    for (const handle of [-.159, 1.069]) {
      add(label + 'semi-recessed door pull', 3, 10, (u, v) => {
        const across = 2 * v - 1;
        const z = handle + .097 * across;
        return flank(side, z, liI9Belt(z)[0] - .128 + .022 * (2 * u - 1) * Math.sqrt(1 - .80 * across ** 8), .004);
      }, black);
      add(label + 'painted pull cap', 2, 9, (u, v) => {
        const z = handle + .088 * (2 * v - 1);
        return flank(side, z, liI9Belt(z)[0] - .124 + .020 * u, .007);
      }, paint);
    }
    const sidePatch = (name: string, a: number, b: number, rows: number, skin: THREE.Material): void => {
      add(label + name, rows, 5, (u, v) => {
        const z = lerp(a, b, u);
        return liI9Side(side, z, lerp(.017, liI9RailLowerEdge(z), v), -.001);
      }, skin);
    };
    sidePatch('front side glass', cowl + .079, LI_I9_B_PILLAR_Z, 33, frontGlass);
    sidePatch('rear side and quarter glass', LI_I9_B_PILLAR_Z, hatch, 45, rearGlass);
    add(label + 'continuous A-pillar and roof cant rail', 68, 5, (u, v) => {
      const z = lerp(cowl, rearHeader, u);
      return liI9Side(side, z, lerp(liI9RailLowerEdge(z), 1, v));
    }, roofPaint);
    add(label + 'rear sail', 12, 5, (u, v) => {
      const z = lerp(rearHeader, hatch, u);
      return liI9Side(side, z, lerp(lerp(.85, .015, u), 1, v), .0012);
    }, roofPaint);
    for (const [base, top, width] of [[-1.062, -1.091, .025], [LI_I9_B_PILLAR_Z, .148, .100], [1.277, 1.192, .037]]) {
      add(label + 'flush window pillar', 11, 3, (u, v) => {
        const z = lerp(base!, top!, u) + (v - .5) * width!;
        return liI9Side(side, z, lerp(.017, liI9RailLowerEdge(z), u), .001);
      }, roofPaint);
    }
    add(label + 'black belt weatherstrip', 54, 2, (u, v) =>
      liI9Side(side, lerp(cowl, hatch, u), .036 * v, .0018), roofPaint);
    add(label + 'bonded windshield side frit', 22, 2, (u, v) => {
      const [x, y, z] = liI9Top(lerp(cowl, header, u), side * lerp(.937, 1, v));
      return [x, y + .0012, z];
    }, roofPaint);
  }

  // Optical material boundaries retain the same tangent field, including the
  // change of glass at the header. The side rail ends at the same crease.
  const surfaceNormal = (z: number, across: number): THREE.Vector3 => {
    const sample = (depth: number, lateral: number) => new THREE.Vector3(...liI9Top(depth, lateral));
    const tangent = sample(Math.min(rearHeader, z + .001), across).sub(sample(Math.max(cowl, z - .001), across));
    return tangent.cross(sample(z, across + .001).sub(sample(z, across - .001))).normalize();
  };
  for (const [name, start, end, skin, rows] of [
    ['windshield', cowl, header, windscreen, 24], ['black windshield header', header, -.160, roofPaint, 7],
    ['front panoramic glass', -.160, .772, roofGlass, 18], ['panoramic roof divider', .772, .831, roofPaint, 3],
    ['rear panoramic glass', .831, 1.725, roofGlass, 16], ['roof trailing panel', 1.725, rearHeader, roofPaint, 11],
    ['liftgate glass', rearHeader, hatch, liftgateGlass, 16],
  ] as const) {
    const columns = 24;
    const mesh = add(name, rows, columns, (u, v) => liI9Top(lerp(start, end, u), 2 * v - 1), skin);
    if (start === rearHeader) continue;
    const normals = mesh.geometry.getAttribute('normal');
    for (let row = 0; row <= rows; row++) {
      const z = lerp(start, end, row / rows);
      for (let column = 0; column <= columns; column++) {
        const n = surfaceNormal(z, 2 * column / columns - 1);
        normals.setXYZ(row * (columns + 1) + column, n.x, n.y, n.z);
      }
    }
  }
  const cowlBand = (u: number, v: number, start: number, end: number, offset: number): Vector3Tuple => {
    const across = 2 * v - 1;
    const z = cowl + lerp(start, end, u) + .051 * across ** 4;
    if (z < cowl) return deck(z, across * .993, hoodCrown(z), offset);
    const [x, y, depth] = liI9Top(z, across * .993);
    return [x, y + offset, depth];
  };
  add('windshield star-ring lens surround', 5, 38, (u, v) => cowlBand(u, v, -.046, .043, .004), roofPaint);
  add('windshield star-ring running light', 2, 38, (u, v) => cowlBand(u, v, -.040, -.027, .011), lens, 'position');
  add('roof lidar pod', 8, 12, (u, v) => {
    const across = 2 * v - 1;
    const [x, y, z] = liI9Top(lerp(header - .095, header + .074, u), .133 * across);
    return [x, y + .029 * Math.sin(Math.PI * u) ** .43 * (1 - across ** 6), z];
  }, black);
  add('integrated rear spoiler lip', 7, 23, (u, v) => {
    const across = 2 * v - 1;
    const [x, y] = liI9Top(rearHeader - .080, across);
    return [x * (1 - .045 * u), y - .024 * u + .019 * Math.sin(Math.PI * u), rearHeader - .080 + .184 * u - .062 * across ** 4 * u];
  }, roofPaint);
  add('upper stop lamp', 1, 20, (u, v) => {
    const [x, y] = liI9Top(rearHeader - .080, .45 * (2 * v - 1));
    return [x, y - .031 + .010 * u, rearHeader + .105];
  }, red, 'brake');

  const fascia = (facing: number, x: number, y: number, offset = 0): Vector3Tuple =>
    [x, y, endZ(facing < 0 ? front : rear, x, y) + facing * offset];
  for (const facing of [-1, 1]) {
    const z = facing < 0 ? front : rear;
    add(facing < 0 ? 'closed front bumper' : 'painted liftgate and bumper', 18, 25, (u, v) => {
      const y = lerp(rocker, liI9Belt(z)[0], u);
      return fascia(facing, (2 * v - 1) * sideWidth(z, y), y);
    }, paint);
  }
  const strip = (name: string, facing: number, left: number, right: number, y: number, height: number,
    skin: THREE.Material, key?: string, bend = 0, offset = .004, taper = 0): void => {
    add(name, 4, 18, (u, v) => {
      const x = lerp(left, right, v);
      return fascia(facing, x, y + (u - .5) * height * (1 - taper * (2 * v - 1) ** 8) + bend * x * x, offset);
    }, skin, key);
  };
  strip('front lower splitter', -1, -.797, .797, .306, .043, graphite, undefined, .016);
  strip('satin inlet surround', -1, -.485, .485, .449, .201, chrome, undefined, .040, .004, .12);
  strip('lower front air intake', -1, -.437, .437, .443, .157, black, undefined, .040, .008, .10);
  for (const y of [.400, .431, .462, .493])
    strip('front intake vane', -1, -.419, .419, y, .010, graphite, undefined, .040, .010);
  strip('rear dark light bar surround', 1, -.818, .818, 1.079, .071, lens, undefined, -.013);
  strip('full-width rear position lamp', 1, -.802, .802, 1.096, .011, red, 'tail', -.013, .006);
  strip('lower rear position lamp', 1, -.781, .781, 1.074, .010, red, 'tail', -.013, .007);
  strip('rear lower valance', 1, -.808, .808, .389, .168, graphite, undefined, .060);
  strip('rear license recess', 1, -.211, .211, .854, .127, graphite, undefined, 0, .005, .17);
  strip('rear license insert', 1, -.172, .172, .855, .082, black, undefined, 0, .008, .10);
  strip('rear brightwork', 1, -.703, .703, .608, .010, chrome, undefined, .053);
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left ' : 'right ';
    const lamp = (name: string, facing: number, inner: number, outer: number, y: number, height: number,
      skin: THREE.Material, key?: string, bend = 0, offset = .007): void =>
      strip(label + name, facing, Math.min(side * inner, side * outer), Math.max(side * inner, side * outer),
        y, height, skin, key, bend, offset, .13);
    add(label + 'vertical split headlamp housing', 9, 8, (u, v) => {
      const y = lerp(.341, .719, u), edge = 2 * v - 1;
      const x = side * (.743 + .033 * (u - .5) + .064 * edge * (.86 + .14 * Math.sin(Math.PI * u)));
      return fascia(-1, x, y, .006);
    }, black);
    lamp('headlamp projector', -1, .712, .791, .665, .049, lens, 'head', 0, .010);
    lamp('front indicator', -1, .698, .781, .610, .014, lens, label, 0, .010);
    lamp('rear brake lamp', 1, .445, .790, 1.086, .014, red, 'brake', -.013, .009);
    lamp('rear indicator', 1, .582, .780, 1.053, .017, lens, label, -.013, .010);
    lamp('rear reverse lamp', 1, .487, .654, .643, .017, lens, 'reverse');
    lamp('rear bumper reflector', 1, .602, .786, .527, .019, red);
  }
  const tray = new THREE.Mesh(new THREE.BoxGeometry(1.69, .048, 2.74), black);
  tray.name = 'Li i9 flat battery undertray';
  tray.userData.vehicleBodyPart = 'underfloor';
  tray.position.y = config.body.groundClearance + .024;
  tray.castShadow = tray.receiveShadow = true;
  root.add(tray);
}

export function buildLiI9Wheels(root: THREE.Group, config: VehicleVisualConfig):
  { pivots: Record<VehicleWheelId, THREE.Group>; wheels: THREE.Mesh[] } {
  const radius = config.wheelRadius, width = config.dimensions.wheelWidth;
  const rim = 21 * .0254 / 2;
  const tyreGeometry = new THREE.LatheGeometry([
    new THREE.Vector2(rim, -.48 * width), new THREE.Vector2(.89 * radius, -.5 * width),
    new THREE.Vector2(.978 * radius, -.44 * width), new THREE.Vector2(radius, -.29 * width),
    new THREE.Vector2(radius, .29 * width), new THREE.Vector2(.978 * radius, .44 * width),
    new THREE.Vector2(.89 * radius, .5 * width), new THREE.Vector2(rim, .48 * width),
  ], 40).rotateZ(Math.PI / 2);
  const barrel = new THREE.CylinderGeometry(rim, rim, .89 * width, 36, 1, true).rotateZ(Math.PI / 2);
  const lip = new THREE.TorusGeometry(rim * .979, .006, 6, 36).rotateY(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(.069, .069, .020, 20).rotateZ(Math.PI / 2);
  const rotor = new THREE.CylinderGeometry(.174, .174, .027, 26).rotateZ(Math.PI / 2);
  const aeroBacking = new THREE.CylinderGeometry(rim * .966, rim * .966, .009, 32).rotateZ(Math.PI / 2);
  const rubber = new THREE.MeshStandardMaterial({ color: 0x121315, roughness: .91 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xa3aaad, roughness: .31, metalness: .77 });
  const gray = new THREE.MeshStandardMaterial({ color: 0x363a3d, roughness: .46, metalness: .58, side: THREE.DoubleSide });
  const faces = (out: number): THREE.BufferGeometry => {
    const points: number[] = [], uv: number[] = [], indices: number[] = [];
    for (let i = 0; i < 10; i++) {
      const angle = i * Math.PI / 5;
      for (const [distance, sweep, depth] of [
        [.048, -.105, .404], [.244, -.247, .411], [.263, -.023, .429], [.117, .105, .451],
      ] as const) {
        points.push(out * depth * width, distance * Math.cos(angle + sweep), out * distance * Math.sin(angle + sweep));
        uv.push(distance / rim, sweep + .5);
      }
      const n = i * 4;
      indices.push(n, n + 1, n + 3, n + 1, n + 2, n + 3);
    }
    return surfaceMesh('21-inch aero facets', points, indices, uv, metal).geometry;
  };
  const leftFace = faces(-1), rightFace = faces(1);
  metal.side = THREE.DoubleSide;
  const positions = localWheelPositions(config.dimensions);
  const wheels: THREE.Mesh[] = [], pivots = {} as Record<VehicleWheelId, THREE.Group>;
  for (const id of VEHICLE_WHEEL_IDS) {
    const { x, y, z } = positions[id];
    const out = Math.sign(x);
    const pivot = new THREE.Group();
    pivot.name = `${id} Li i9 wheel mount`;
    pivot.userData.wheelId = id;
    pivot.position.set(x, y - (config.staticBodyOffsetY ?? 0), z);
    const tyre = new THREE.Mesh(tyreGeometry, rubber);
    tyre.name = 'Li i9 265/45 R21 tyre';
    const barrelMesh = new THREE.Mesh(barrel, gray);
    const lipMesh = new THREE.Mesh(lip, metal);
    const hubMesh = new THREE.Mesh(hub, gray);
    const disc = new THREE.Mesh(rotor, gray);
    const backing = new THREE.Mesh(aeroBacking, gray);
    backing.name = 'Li i9 sculpted aero backing'; backing.position.x = out * width * .373;
    lipMesh.position.x = hubMesh.position.x = out * .426 * width;
    const wheelFace = new THREE.Mesh(out < 0 ? leftFace : rightFace, metal);
    wheelFace.name = 'Li i9 21-inch aero wheel face';
    tyre.add(barrelMesh, lipMesh, hubMesh, disc, backing, wheelFace);
    tyre.traverse(object => { if (object instanceof THREE.Mesh) object.castShadow = object.receiveShadow = true; });
    pivot.add(tyre);
    root.add(pivot);
    pivots[id] = pivot;
    wheels.push(tyre);
  }
  return { pivots, wheels };
}
