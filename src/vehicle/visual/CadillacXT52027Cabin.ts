import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { beam, mesh, path } from './BMW530Geometry';
import { buildXT5InteriorAPillars, xt5WindshieldBase } from './CadillacXT52027Canopy';
import { XT5_GLASS_HEIGHT, XT5_GLASS_WIDTH, xt5DisplayMount } from './CadillacXT52027DashboardGeometry';
import { buildXT5SteeringWheel } from './CadillacXT52027SteeringWheel';
import { xt5AmbientFalloff, xt5BrushedAluminium, xt5ControlArtwork, xt5LeatherGrain, xt5Legend, xt5SpeakerFace } from './CadillacXT52027CabinMaterials';
import { surfaceGrid, surfaceLoft, surfaceRounded } from './SurfaceVehicleGeometry';
import type { Cockpit } from './Cockpit';
import type { Vector3Tuple as Point } from './VehicleVisualConfig';

const sides = [-1, 1] as const;

function upholstery(name: string, size: Point, p: Point, material: T.Material, roundness = .52): T.Mesh {
  const geometry = new T.SphereGeometry(1, 22, 13);
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const reshape = (value: number, dimension: number) => Math.sign(value) * Math.abs(value) ** roundness * dimension * .5;
    positions.setXYZ(i, reshape(positions.getX(i), size[0]), reshape(positions.getY(i), size[1]), reshape(positions.getZ(i), size[2]));
  }
  geometry.computeVertexNormals();
  const result = mesh(name, geometry, material); result.position.set(...p);
  return result;
}

/** Batch only opaque static trim. Displays, backlight layers and articulated groups retain their owners. */
function batchXT5Trim(root: T.Group, materials: readonly T.Material[]): void {
  for (const material of materials) {
    const parts = root.children.filter((part): part is T.Mesh => part instanceof T.Mesh && part.material === material &&
      part.geometry.hasAttribute('uv') && !part.name.includes('lower dashboard'));
    if (parts.length < 3) continue;
    const geometries = parts.map(part => {
      part.updateMatrix();
      const geometry = part.geometry.clone().applyMatrix4(part.matrix);
      if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, index) => index));
      return geometry;
    });
    const merged = mergeGeometries(geometries);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) continue;
    const assembly = mesh(`XT5 ${material.name} interior surfaces`, merged, material);
    assembly.userData.sourceSurfaces = parts.map(part => part.name);
    root.add(assembly);
    for (const part of parts) root.remove(part);
    new Set(parts.map(part => part.geometry)).forEach(geometry => geometry.dispose());
  }
}

export function buildCadillacXT52027Cabin(root: Cockpit): { ambient: T.MeshStandardMaterial; backlight: T.MeshStandardMaterial } {
  const c = root.config;
  const grain = xt5LeatherGrain(), legends = xt5ControlArtwork(), falloff = xt5AmbientFalloff();
  const trim = new T.MeshStandardMaterial({ color: 0x24252a, roughness: .80, side: T.DoubleSide });
  const soft = new T.MeshStandardMaterial({ color: 0x16171a, bumpMap: grain, bumpScale: .00035, roughness: .72, side: T.DoubleSide });
  const suede = new T.MeshStandardMaterial({ color: 0x48454b, roughness: .98, side: T.DoubleSide });
  const leather = new T.MeshStandardMaterial({ color: c.body.interiorColor, bumpMap: grain, bumpScale: .00030,
    roughness: .59, side: T.DoubleSide });
  const stitch = new T.MeshStandardMaterial({ color: 0xa57c82, roughness: .82 });
  const silver = new T.MeshStandardMaterial({ color: 0x85878a, roughness: .35, metalness: .69, side: T.DoubleSide });
  const brushedFascia = new T.MeshStandardMaterial({ map: xt5BrushedAluminium(), color: 0x6a6c70,
    roughness: .39, metalness: .65, side: T.DoubleSide });
  const gloss = new T.MeshPhysicalMaterial({ color: 0x161923, roughness: .27, metalness: .22, clearcoat: .42, side: T.DoubleSide });
  const vent = new T.MeshStandardMaterial({ color: 0x111316, roughness: .70 });
  const speakerFace = new T.MeshStandardMaterial({ map: xt5SpeakerFace(), metalness: .48, roughness: .44 });
  const ambient = new T.MeshStandardMaterial({ color: 0x08030c, emissive: c.interiorAmbientLighting!.color,
    emissiveIntensity: 0, alphaMap: falloff, transparent: true, depthWrite: false, roughness: .56, side: T.DoubleSide });
  const backlight = new T.MeshStandardMaterial({ color: 0xadb0b5, map: legends, emissiveMap: legends, emissive: 0xe0e8ff,
    emissiveIntensity: 0, transparent: true, depthWrite: false, roughness: .66 });
  trim.name = 'moulded graphite'; soft.name = 'soft-touch leather'; suede.name = 'pillar fabric';
  leather.name = 'Renaissance Red Nappa'; silver.name = 'brushed satin'; gloss.name = 'piano black'; vent.name = 'vent and pocket';
  const box = (name: string, size: Point, p: Point, material: T.Material, radius = .015) =>
    surfaceRounded(name, size, p, material, radius);
  const glow = (name: string, rows: number, geometry: (u: number, v: number) => Point) => {
    const strip = surfaceGrid(name, rows, 6, geometry, ambient);
    strip.castShadow = strip.receiveShadow = false; strip.renderOrder = 2;
    return strip;
  };
  root.add(glow('XT5 diffuse driver footwell illumination', 8, (u, v) =>
    [-.691 + .48 * u, .351, -.65 + .50 * v]));
  const dashCurve = (x: number) => -.565 - .138 * Math.abs(x / .87) ** 2.7;
  const dashRise = (x: number) => .021 * Math.abs(x / .87) ** 2;
  const dashSections = [-.867, -.795, -.59, -.29, 0, .30, .59, .795, .867];
  const screen = c.instrumentClusterTransform;
  const maxGlassX = XT5_GLASS_WIDTH * .5;
  const mountInfluence = (x: number) => 1 - T.MathUtils.smoothstep(Math.abs(x - screen.position[0]), maxGlassX - .011, maxGlassX + .131);
  const glassEdge = (x: number, y: number, depth: number) => xt5DisplayMount(screen,
    T.MathUtils.clamp(x - screen.position[0], -maxGlassX + .007, maxGlassX - .007), y, depth);
  const sill = (x: number): Point => {
    const mount = glassEdge(x, -XT5_GLASS_HEIGHT * .5, .007);
    const influence = mountInfluence(x);
    return [x, T.MathUtils.lerp(1.011 + dashRise(x), mount[1] - .009, influence),
      T.MathUtils.lerp(dashCurve(x) - .053, mount[2] + .006, influence)];
  };
  root.add(surfaceGrid('XT5 padded dashboard top wrapping behind the curved glass', 46, 13, (u, v) => {
    const x = (u * 2 - 1) * .871;
    const ledge = sill(x), behind = glassEdge(x, XT5_GLASS_HEIGHT * .5 - .009, -.062);
    const influence = mountInfluence(x);
    const ridgeY = T.MathUtils.lerp(1.044 + dashRise(x), behind[1], influence);
    const ridgeZ = T.MathUtils.lerp(dashCurve(x) - .184, behind[2], influence);
    const windshield = xt5WindshieldBase(x / .902);
    if (v <= .38) {
      const a = T.MathUtils.smoothstep(v, 0, .38);
      return [x, T.MathUtils.lerp(ledge[1], ridgeY, a), T.MathUtils.lerp(ledge[2], ridgeZ, v / .38)];
    }
    const a = (v - .38) / .62;
    return [x, T.MathUtils.lerp(ridgeY, windshield[1] - .018, T.MathUtils.smoothstep(a, 0, 1)),
      T.MathUtils.lerp(ridgeZ, windshield[2] + .023, a)];
  }, soft), surfaceLoft('XT5 Renaissance Red lower dashboard', dashSections.map(x => {
    const z = dashCurve(x), dy = dashRise(x);
    return { at: x, ring: [[.745 + dy, z - .077], [.786 + dy, z - .019], [.843 + dy, z + .019],
      [.887 + dy, z + .008], [.914 + dy, z - .011], [.883 + dy, z - .147], [.770 + dy, z - .173]] };
  }), leather, 'x'), box('XT5 concealed cabin floor', [1.71, .045, 2.78], [0, .320, .365], trim),
    box('XT5 glove box release recess', [.207, .022, .013], [.544, .793, -.584], soft, .008));
  for (const [name, low, high, depth, material] of [
    ['Black air outlet channel', .915, .956, .004, vent], ['Satin aluminium upper vent edge', .956, .965, .009, silver],
    ['Piano black horizontal vent vane', .932, .938, .011, gloss], ['Satin lower dashboard brightwork', .907, .914, .014, silver],
  ] as const) {
    root.add(surfaceGrid(`XT5 ${name}`, 26, 2, (u, v) => {
      const x = (u * 2 - 1) * .823;
      return [x, T.MathUtils.lerp(low, high, v) + dashRise(x), dashCurve(x) + depth];
    }, material));
  }
  root.add(glow('XT5 indirect dashboard light on the red leather', 26, (u, v) => {
    const x = (u * 2 - 1) * .818;
    return [x, .907 + dashRise(x) - .044 * v, dashCurve(x) + .016 + .009 * v];
  }));
  root.add(surfaceGrid('XT5 continuous satin screen seating ledge', 46, 5, (u, v) => {
    const x = (2 * u - 1) * .871, ledge = sill(x);
    return [x, T.MathUtils.lerp(.966 + dashRise(x), ledge[1], v), T.MathUtils.lerp(dashCurve(x) + .011, ledge[2], v)];
  }, brushedFascia));
  root.add(surfaceGrid('XT5 satin fascia finely rolled leading lip', 40, 3, (u, v) => {
    const x = (u * 2 - 1) * .86;
    return [x, .964 + dashRise(x) - .009 * v, dashCurve(x) + .011 + .005 * Math.sin(Math.PI * v)];
  }, silver));
  for (const offset of [0, -.004]) {
    root.add(path('XT5 tailored dash double stitch', Array.from({ length: 19 }, (_, i): Point => {
      const x = -.81 + i / 18 * 1.62;
      return [x, .884 + dashRise(x) + offset, dashCurve(x) + .014];
    }), .00065, stitch));
  }
  for (const side of sides) {
    root.add(glow('XT5 subtle light wash across door leather', 16, (u, v) =>
      [side * (.744 - .018 * v), .933 - .120 * v, -.68 + .80 * u]));
  }
  root.add(surfaceLoft('XT5 closed footwell firewall', [-.835, -.405, 0, .434, .835].map(x => ({
    at: x, ring: [[.319, -.832], [.334, -.747], [.529, -.696], [.823, -.662], [.858, -.743], [.805, -.865]],
  })), trim, 'x'));
  const floorMat = box('XT5 carpet inset in driver footwell', [.506, .010, .613], [-.428, .349, -.449], vent, .015);
  root.add(floorMat);
  for (const [name, x, y, w, h] of [['service brake', -.487, .478, .075, .048], ['accelerator', -.338, .443, .038, .110]] as const) {
    const pedal = box(`XT5 satin ${name} pedal`, [w, h, .022], [x, y, -.690], silver, .006);
    pedal.rotation.x = -.21; root.add(pedal);
  }
  for (const x of [-.691, -.206, .235, .718]) root.add(box('XT5 knurled vent adjuster', [.037, .015, .020],
    [x, .935 + dashRise(x), dashCurve(x) + .018], silver, .004));
  const controlBar = new T.Group();
  controlBar.name = 'XT5 physical climate and shortcut panel';
  controlBar.position.set(.089, .867, -.545); controlBar.rotation.x = -.16;
  controlBar.add(box('XT5 satin recessed climate perimeter', [.462, .065, .024], [0, -.002, -.003], silver, .018),
    box('XT5 gloss climate switch bezel', [.444, .058, .032], [0, 0, 0], gloss, .013),
    xt5Legend(0, 'XT5 backlit climate inscriptions', .426, .017, [0, .014, .019], backlight));
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * .047;
    const toggle = box('XT5 sculpted satin climate toggle', [.036, .008, .015], [x, -.013, .018], silver, .004);
    toggle.rotation.x = .20;
    controlBar.add(toggle);
  }
  root.add(controlBar);

  const console = new T.Group(); console.name = 'XT5 floating centre tunnel';
  console.add(surfaceLoft('XT5 tall leather console side shell', [
    { at: -.51, ring: [[-.134, .34], [.134, .34], [.170, .725], [.149, .757], [-.149, .757], [-.170, .725]] },
    { at: -.27, ring: [[-.110, .34], [.110, .34], [.180, .725], [.154, .760], [-.154, .760], [-.180, .725]] },
    { at: .40, ring: [[-.106, .34], [.106, .34], [.174, .693], [.155, .736], [-.155, .736], [-.174, .693]] },
    { at: .69, ring: [[-.100, .34], [.100, .34], [.150, .664], [.140, .704], [-.140, .704], [-.150, .664]] },
  ], leather), box('XT5 satin console rail', [.329, .025, .833], [0, .740, -.039], silver, .021),
    box('XT5 gloss console insert', [.311, .020, .810], [0, .752, -.039], gloss, .016),
    box('XT5 dual wireless charging tray', [.257, .014, .235], [0, .767, -.284], trim, .015),
    upholstery('XT5 leather-covered centre armrest', [.307, .087, .390], [0, .756, .457], leather, .43));
  for (const x of [-.058, .058]) console.add(box('XT5 rubberised individual phone pocket', [.107, .005, .197], [x, .777, -.284], vent, .009));
  const ring = new T.TorusGeometry(.041, .0056, 8, 30); ring.rotateX(-Math.PI / 2);
  for (const x of [-.058, .058]) {
    const cup = mesh('XT5 cupholder satin ring', ring, silver); cup.position.set(x, .770, .119);
    const bottom = mesh('XT5 cupholder liner', new T.CircleGeometry(.038, 26), vent);
    bottom.rotateX(-Math.PI / 2); bottom.position.set(x, .767, .119);
    console.add(cup, bottom);
  }
  const knob = mesh('XT5 knurled shield rotary controller', new T.CylinderGeometry(.030, .034, .021, 30), silver);
  knob.position.set(0, .774, -.069); console.add(knob);
  for (const x of [-.092, .092]) console.add(box('XT5 console shortcut rocker', [.051, .014, .034], [x, .772, -.063], gloss));
  const consoleLegend = xt5Legend(4, 'XT5 console shortcut legends', .225, .034, [0, .781, -.026], backlight);
  consoleLegend.rotation.x = -Math.PI / 2; console.add(consoleLegend);
  root.add(console);

  buildXT5InteriorAPillars(root, suede, trim);
  for (const side of sides) {
    const x = side * .829;
    root.add(surfaceGrid('XT5 wraparound B-pillar inner garnish', 12, 5, (u, v) => {
      const cross = 2 * v - 1;
      return [side * (.834 - .139 * u - .029 * (1 - cross * cross)), .798 + .746 * u, .201 + .055 * u + .056 * cross];
    }, suede));
    for (const z of [-.307, .733]) {
      const rail = (u: number) => 1.031 + .024 * u - .024 * Math.sin(Math.PI * u);
      const shoulder = (u: number) => x - side * (.027 + .056 * Math.sin(Math.PI * u));
      root.add(surfaceGrid('XT5 swept padded door cap', 20, 5, (u, v) => [
        shoulder(u) + side * .065 * v, rail(u) + .021 * Math.sin(Math.PI * v), z + (u * 2 - 1) * .499,
      ], trim), surfaceGrid('XT5 sculpted Nappa door card', 20, 12, (u, v) => [
        shoulder(u) - side * .047 * Math.sin(Math.PI * v) - side * .019 * (1 - v),
        T.MathUtils.lerp(.566 + .055 * (1 - u), rail(u), v), z + (u * 2 - 1) * .499,
      ], leather), upholstery('XT5 recessed armrest and pull', [.125, .081, .615], [x - side * .116, .821, z + .051], soft, .46),
      box('XT5 black interior release recess', [.022, .062, .224], [x - side * .088, .956, z - .183], vent, .016),
      box('XT5 shaped satin door release', [.025, .032, .162], [x - side * .106, .954, z - .183], silver, .012),
      box('XT5 deep door storage pocket', [.053, .113, .642], [x - side * .030, .517, z + .077], vent, .022),
      glow('XT5 reflected door ambient ribbon', 22, (u, v) => [
        shoulder(u) - side * (.030 + .011 * v), rail(u) - .072 - .049 * v, z + (2 * u - 1) * .434,
      ]));
      root.add(surfaceGrid('XT5 sculpted satin AKG speaker grille', 15, 5, (u, v) => {
        const s = side < 0 ? u : 1 - u;
        return [x - side * (.108 + .009 * Math.sin(Math.PI * s)),
          .944 - .077 * s + v * (.082 - .036 * s), z - .452 + .287 * s];
      }, speakerFace));
      if (z < 0) {
        root.add(box('XT5 satin door seat adjustment escutcheon', [.018, .081, .192], [x - side * .102, .906, z + .147], silver, .012),
          box('XT5 sculpted seat base adjustment', [.025, .014, .062], [x - side * .116, .894, z + .151], silver, .005),
          box('XT5 sculpted seat back adjustment', [.025, .041, .015], [x - side * .116, .914, z + .179], silver, .005));
        root.add(box('XT5 front door seat memory control plinth', [.022, .032, .151], [x - side * .110, .968, z + .068], gloss, .008));
        const seatKeys = xt5Legend(3, 'XT5 door seat and mirror legends', .145, .019, [x - side * .125, .969, z + .068], backlight);
        seatKeys.rotation.y = -side * Math.PI / 2; root.add(seatKeys);
        for (const dz of [.032, .074, .116, .158]) root.add(box('XT5 recessed window rocker', [.040, .009, .030],
          [x - side * .142, .864, z + dz], gloss, .006));
      }
    }

    const seatX = side * .426;
    const seatBack = upholstery('XT5 platinum Nappa front seat back', [.522, .555, .168], [seatX, .926, .535], leather, .54);
    seatBack.rotation.x = .16;
    root.add(upholstery('XT5 platinum Nappa front seat cushion', [.546, .166, .531], [seatX, .596, .291], leather, .48),
      seatBack, upholstery('XT5 leather front head restraint', [.253, .179, .096], [seatX, 1.260, .638], leather, .53));
    for (const dx of [-.141, .141]) {
      root.add(path('XT5 stitched front seat seam', [[seatX + dx, .684, .065], [seatX + dx * .88, .680, .303],
        [seatX + dx, .672, .484]], .0020, stitch));
    }
  }
  root.add(upholstery('XT5 three-place rear Nappa bench', [1.43, .173, .516], [0, .596, 1.435], leather, .40),
    upholstery('XT5 split rear seatback', [1.43, .478, .164], [0, .904, 1.654], leather, .37));
  for (const x of [-.482, 0, .482]) root.add(upholstery('XT5 rear head restraint', [.245, .150, .110], [x, 1.186, 1.713], leather));
  // Keep the glass-roof aperture open. The solid headliner is two edge rails and two headers.
  for (const side of sides) root.add(box('XT5 panoramic headliner rail', [.094, .024, 1.838], [side * .646, 1.590, .654], suede));
  root.add(box('XT5 overhead controls and sunvisor header', [1.236, .031, .273], [0, 1.567, -.321], suede),
    box('XT5 rear headliner header', [1.201, .029, .278], [0, 1.541, 1.761], suede));

  buildXT5SteeringWheel(root, grain, backlight);
  root.add(beam('XT5 concealed steering column', c.steeringColumnMountPosition!, c.steeringWheelPosition, .044, trim));
  const selector = root.gearLever;
  selector.name = 'XT5 right-hand electronic column gear selector';
  selector.position.set(...c.gearLeverPosition); selector.rotation.set(...c.gearLeverRotation);
  selector.add(box('XT5 selector neck', [.120, .022, .024], [.016, 0, 0], gloss, .009),
    box('XT5 selector thumb grip', [.067, .033, .032], [.086, .005, .003], trim, .012),
    box('XT5 Park button', [.013, .019, .015], [.121, .005, .004], silver, .004));
  root.add(selector);
  batchXT5Trim(root, [trim, soft, suede, leather, silver, gloss, vent, speakerFace]);
  batchXT5Trim(console, [trim, soft, leather, silver, gloss, vent]);
  batchXT5Trim(controlBar, [silver]);
  return { ambient, backlight };
}
