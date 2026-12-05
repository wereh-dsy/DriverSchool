import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addTeslaModelYCanopyTrim, teslaModelYDoorSkinAnchor } from './TeslaModelYExterior';
import { addTeslaModelYInteriorMirror } from './TeslaModelYMirrors';
import { surfaceGrid, surfaceLoft, surfaceRounded } from './SurfaceVehicleGeometry';
import type { Vector3Tuple, VehicleVisualConfig } from './VehicleVisualConfig';

type Part = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
const mix = THREE.MathUtils.lerp;

function trimMaterial(color: number, roughness = .83, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
}

/** Batch fixed or jointly animated trim by finish. Screen, steering and body
 * keep their separate transforms and resource ownership. */
function addTrim(root: THREE.Group, name: string, parts: readonly Part[]): void {
  const finishes = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
  for (const part of parts) {
    part.updateMatrix();
    const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    geometry.applyMatrix4(part.matrix);
    const group = finishes.get(part.material) ?? [];
    group.push(geometry);
    finishes.set(part.material, group);
    part.geometry.dispose();
  }
  const assembly = new THREE.Group();
  assembly.name = name;
  for (const [material, geometries] of finishes) {
    const panel = new THREE.Mesh(mergeGeometries(geometries), material);
    panel.receiveShadow = true;
    assembly.add(panel);
    geometries.forEach(geometry => geometry.dispose());
  }
  root.add(assembly);
}

/** One subtle neutral bump tile for the woven dashboard and four door inserts. */
function textileMaterial(): THREE.MeshStandardMaterial {
  const size = 256;
  const pixels = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const warp = Math.cos(x * Math.PI / 2);
      const weft = Math.cos(y * Math.PI / 2);
      const alternating = ((x >> 2) + (y >> 2)) % 2;
      pixels[y * size + x] = Math.round(128 + 20 * (alternating ? warp : weft) + 7 * warp * weft);
    }
  }
  const tile = new THREE.DataTexture(pixels, size, size, THREE.RedFormat);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.repeat.set(4, 1);
  tile.generateMipmaps = true;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.magFilter = THREE.LinearFilter;
  tile.unpackAlignment = 1;
  tile.needsUpdate = true;
  const material = trimMaterial(0x454649, .91);
  material.bumpMap = tile;
  material.bumpScale = .00035;
  return material;
}

function rounded(name: string, size: Vector3Tuple, position: Vector3Tuple,
  material: THREE.MeshStandardMaterial, radius = .018): Part {
  return surfaceRounded(name, size, position, material, radius, 3) as Part;
}

export function buildTeslaModelYCabin(root: THREE.Group, config: VehicleVisualConfig,
  steering: THREE.Group, wheel: THREE.Group): THREE.MeshStandardMaterial {
  const shell = trimMaterial(0x2a2c2e);
  const padded = trimMaterial(0x343638, .77);
  const rubber = trimMaterial(0x151718, .95);
  const satin = trimMaterial(0x989da1, .38, .66);
  const glass = trimMaterial(0x141a21, .25);
  const textile = textileMaterial();
  const ambient = trimMaterial(0x18242a, .48, .10);
  ambient.emissive.set(config.interiorAmbientLighting!.color);
  ambient.emissiveIntensity = 0;
  ambient.toneMapped = false;

  // Dash narrows towards the windshield and curves into the front door caps.
  const stations = [-.849, -.797, -.65, -.34, 0, .34, .65, .797, .849];
  const dash = (x: number, v: number): Vector3Tuple => {
    const edge = Math.abs(x / .849) ** 4;
    return [x, 1.028 - .031 * edge - .024 * v * v, mix(-.945 + .043 * edge, -.459 + .038 * edge, v)];
  };
  const dashboard = surfaceLoft('', stations.map(x => {
    const [, y0, z0] = dash(x, 0);
    const [, y1, z1] = dash(x, 1);
    return { at: x, ring: [[y0 - .038, z0], [y0, z0], [y0 - .004, mix(z0, z1, .45)],
      [y1, z1 - .018], [y1 - .020, z1], [y1 - .112, z1 - .034], [y0 - .140, z0 + .020]] as const };
  }), shell, 'x') as Part;
  const dashStrip = (material: THREE.MeshStandardMaterial, top: number, bottom: number, zOffset: number): Part =>
    surfaceGrid('', 16, 1, (u, v) => {
      const [x, y, z] = dash(mix(-.835, .835, u), 1);
      const drop = mix(top, bottom, v);
      const slope = drop > .020 ? -.034 * (drop - .020) / .092 : drop - .020;
      return [x, y - drop, z + slope + zOffset];
    }, material) as Part;
  const controls: Part[] = [
    dashboard, dashStrip(textile, .029, .084, .004), dashStrip(rubber, .017, .027, .004),
    dashStrip(ambient, .010, .013, .001), dashStrip(satin, .086, .092, -.003),
    rounded('', [.605, .126, .018], [.445, .808, -.524], shell, .019),
    rounded('', [.386, .044, .016], [.025, 1.034, -.470], rubber, .019),
    rounded('', [1.63, .050, 2.70], [0, .366, .46], rubber),
    rounded('', [1.59, .62, .036], [0, .625, -.863], shell),
    rounded('', [.096, .065, .012], [-.471, .550, -.752], rubber, .012),
    rounded('', [.052, .128, .014], [-.319, .516, -.765], rubber, .013),
  ];
  const console = surfaceLoft('', [
    { at: -.306, ring: [[-.115,.386],[-.126,.597],[-.105,.644],[.105,.644],[.126,.597],[.115,.386]] },
    { at: .050, ring: [[-.134,.386],[-.143,.619],[-.119,.664],[.119,.664],[.143,.619],[.134,.386]] },
    { at: .742, ring: [[-.117,.386],[-.135,.629],[-.104,.665],[.104,.665],[.135,.629],[.117,.386]] },
  ], shell) as Part;
  const flatPad = (size: Vector3Tuple, position: Vector3Tuple, material: THREE.MeshStandardMaterial, radius: number): Part => {
    const pad = rounded('', size, position, material, radius);
    pad.rotation.x = -Math.PI / 2;
    return pad;
  };
  controls.push(console,
    flatPad([.238, .157, .011], [0, .649, -.194], rubber, .012),
    flatPad([.225, .267, .010], [0, .667, .115], satin, .023),
    flatPad([.245, .328, .048], [0, .678, .539], padded, .041),
    rounded('', [.198, .126, .017], [0, .602, .755], rubber, .017),
    rounded('', [.172, .101, .008], [0, .607, .767], glass, .012),
    rounded('', [.176, .018, .011], [0, .520, .756], rubber, .007),
  );
  controls.push(rounded('', [.187, .022, .084], [0, 1.529, -.234], shell, .025),
    rounded('', [.047, .009, .008], [0, 1.514, -.237], satin, .003));
  const columnStart = new THREE.Vector3(...config.steeringWheelPosition).add(new THREE.Vector3(0, 0, -.037));
  const columnEnd = new THREE.Vector3(...config.steeringColumnMountPosition!);
  const shaft = columnEnd.clone().sub(columnStart);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(.036, .048, shaft.length(), 12), rubber);
  column.position.copy(columnStart).addScaledVector(shaft, .5);
  column.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shaft.normalize());
  controls.push(column);
  addTrim(root, 'Model Y dashboard, console and overhead controls', controls);
  addTeslaModelYCanopyTrim(root, shell);
  addTeslaModelYInteriorMirror(root, config.centerMirrorTransform!);

  const doors: Part[] = [];
  for (const side of [-1, 1]) {
    for (const [start, end] of [[-.830, .402], [.458, 1.471]] as const) {
      const endFalloff = (u: number): number => Math.sin(Math.PI * u) ** .65;
      const panel = (z: number, t: number, rise = 0): Vector3Tuple => {
        const belt = teslaModelYDoorSkinAnchor(z);
        return [side * (belt.x - .044 - .067 * Math.sin(t * Math.PI / 2) ** 2 - rise),
          mix(belt.y - .023, .405, t), z];
      };
      doors.push(surfaceGrid('', 20, 8, (u, v) => panel(mix(start, end, u), v), shell) as Part,
        surfaceGrid('', 16, 3, (u, v) =>
          panel(mix(start, end, u), mix(.078, .20 + .079 * endFalloff(u), v), .005), textile) as Part,
        surfaceGrid('', 16, 1, (u, v) => panel(mix(start + .018, end - .018, u), .055 + .006 * v, .006), ambient) as Part,
        surfaceGrid('', 12, 5, (u, v) => {
          const [x, y, z] = panel(mix(start + .145, end - .10, u), .38 + .08 * v, .009);
          return [x - side * .082 * endFalloff(u) * Math.sin(v * Math.PI), y, z];
        }, padded) as Part);
      const armrestZ = mix(start, end, .48);
      const [armrestX, armrestY] = panel(armrestZ, .42, .049);
      const handle = rounded('', [.068, .021, .214], [armrestX, armrestY + .012, armrestZ], rubber, .010);
      doors.push(handle);
      for (const dz of [-.045, .009, .063]) {
        doors.push(rounded('', [.028, .010, .033], [armrestX, armrestY + .025, armrestZ + dz], satin, .005));
      }
      const pocket = rounded('', [.034, .090, .42], [side * .797, .519, mix(start, end, .52)], rubber, .040);
      doors.push(pocket);
    }
  }
  addTrim(root, 'Model Y four sculpted door cards and switches', doors);

  const seats: Part[] = [];
  const paddedPart = (size: Vector3Tuple, at: Vector3Tuple, radius: number, tilt = 0): Part => {
    const pad = rounded('', size, at, padded, radius);
    pad.rotation.x = tilt;
    seats.push(pad);
    return pad;
  };
  for (const x of [config.driverEyePosition[0], .405]) {
    paddedPart([.452, .480, .139], [x, .705, .413], .076, -1.50);
    paddedPart([.446, .548, .116], [x, 1.032, .658], .108, .18);
    paddedPart([.229, .192, .099], [x, 1.376, .742], .061, .13);
    for (const sign of [-1, 1]) {
      paddedPart([.075, .365, .078], [x + sign * .161, .989, .582], .036, .18);
    }
  }
  paddedPart([1.38, .352, .120], [0, .685, 1.205], .059, -1.52);
  paddedPart([1.34, .435, .098], [0, .961, 1.463], .076, .21);
  for (const x of [-.445, 0, .445]) paddedPart([.195, .144, .091], [x, 1.215, 1.531], .045, .19);
  addTrim(root, 'Model Y contoured seats and rear bench', seats);

  steering.name = 'Steering assembly';
  steering.position.set(...config.steeringWheelPosition);
  steering.rotation.set(...config.steeringWheelRotation);
  wheel.name = 'Animated steering wheel';
  const leather = trimMaterial(0x252629, .68);
  const darkSatin = trimMaterial(0x53575b, .42, .50);
  const rim = new THREE.TorusGeometry(config.steeringWheelRadius, config.steeringWheelRimTubeRadius, 10, 52);
  const vertices = rim.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), y = vertices.getY(i);
    const lowerArc = Math.max(0, -y - .133);
    vertices.setY(i, y + 4.3 * lowerArc ** 2);
    vertices.setZ(i, vertices.getZ(i) - .016 * (x / config.steeringWheelRadius) ** 2);
  }
  rim.computeVertexNormals();

  const airbag = new THREE.Shape();
  airbag.moveTo(-.070, .038);
  airbag.quadraticCurveTo(-.086, .029, -.078, .003);
  airbag.quadraticCurveTo(-.071, -.028, -.057, -.049);
  airbag.quadraticCurveTo(-.023, -.062, 0, -.061);
  airbag.quadraticCurveTo(.023, -.062, .057, -.049);
  airbag.quadraticCurveTo(.071, -.028, .078, .003);
  airbag.quadraticCurveTo(.086, .029, .070, .038);
  airbag.quadraticCurveTo(0, .050, -.070, .038);
  const airbagShell = new THREE.ExtrudeGeometry(airbag, { depth: .028, curveSegments: 5,
    bevelThickness: .005, bevelSize: .006, bevelSegments: 2 });
  airbagShell.translate(0, 0, -.010);

  const lower = new THREE.Shape();
  lower.moveTo(-.044, -.042);
  lower.quadraticCurveTo(-.032, -.080, -.020, -.155);
  lower.quadraticCurveTo(0, -.173, .020, -.155);
  lower.quadraticCurveTo(.032, -.080, .044, -.042);
  lower.lineTo(.024, -.048);
  lower.lineTo(.011, -.133);
  lower.quadraticCurveTo(0, -.140, -.011, -.133);
  lower.lineTo(-.024, -.048);
  lower.closePath();
  const lowerSpoke = new THREE.ExtrudeGeometry(lower, { depth: .022, curveSegments: 5, bevelEnabled: false });
  lowerSpoke.translate(0, 0, -.016);

  const steeringParts: Part[] = [
    new THREE.Mesh(rim, leather), new THREE.Mesh(airbagShell, leather), new THREE.Mesh(lowerSpoke, darkSatin),
  ];
  for (const sign of [-1, 1]) {
    steeringParts.push(surfaceLoft('', [
      { at: sign * .052, ring: [[-.047, -.016], [.020, -.021], [.022, .006], [-.033, .013]] },
      { at: sign * .112, ring: [[-.032, -.022], [.033, -.022], [.027, .009], [-.026, .010]] },
      { at: sign * .166, ring: [[-.013, -.028], [.034, -.025], [.025, .000], [-.012, .003]] },
    ], rubber, 'x') as Part);
    const scroll = new THREE.Mesh(new THREE.CylinderGeometry(.009, .009, .018, 12), darkSatin);
    scroll.rotation.z = Math.PI / 2;
    scroll.position.set(sign * .109, .004, .009);
    steeringParts.push(scroll);
    for (const y of [-.016, .020]) {
      steeringParts.push(rounded('', [.009, .003, .001], [sign * .130, y, .010], darkSatin, .0014));
    }
  }

  // A subdued wordmark is embossed onto the airbag cap.
  const lettering = trimMaterial(0x737679, .72);
  const letters = [
    [[0,1,1,1],[.5,1,.5,0]],
    [[0,1,1,1],[0,.5,.83,.5],[0,0,1,0]],
    [[0,1,1,1],[0,1,0,.5],[0,.5,1,.5],[1,.5,1,0],[1,0,0,0]],
    [[0,1,0,0],[0,0,1,0]],
    [[0,0,0,.82],[0,.82,.16,1],[.16,1,.84,1],[.84,1,1,.82],[1,.82,1,0],[0,.46,1,.46]],
  ] as const;
  letters.forEach((strokes, i) => {
    strokes.forEach(([x0, y0, x1, y1]) => {
      const dx = (x1 - x0) * .0064, dy = (y1 - y0) * .0050;
      const stroke = new THREE.Mesh(new THREE.PlaneGeometry(Math.hypot(dx, dy) + .00055, .00067), lettering);
      stroke.position.set(-.022 + i * .0092 + (x0 + x1) * .0032, -.009 + (y0 + y1) * .0025, .02315);
      stroke.rotation.z = Math.atan2(dy, dx);
      steeringParts.push(stroke);
    });
  });
  addTrim(wheel, 'Model Y rim, wheel spokes and dual scroll controls', steeringParts);
  steering.add(wheel);
  root.add(steering, rounded('Model Y turn signal stalk', [.154, .017, .027],
    [config.steeringWheelPosition[0] - .149, config.steeringWheelPosition[1] - .042, -.324], rubber, .008));
  return ambient;
}
