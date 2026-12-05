import * as T from 'three';
import { surfaceGrid } from './SurfaceVehicleGeometry';
import { vehicleGlass } from './VehicleMaterials';
import type { VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

const mix = T.MathUtils.lerp;
const smooth = T.MathUtils.smoothstep;
const FRONT_HEADER = 4 / 13;
const REAR_HEADER = 9 / 13;
const GLASS_END = .899;
export const H9_REAR_GLASS_Z = 2.023;

export function h9BeltHeight(config: VehicleVisualConfig, z: number): number {
  const front = config.cabin.windshieldBottomZ, end = config.dimensions.length / 2;
  if (z <= front) return mix(.868, .927, smooth(z, -end + .205, front));
  if (z >= H9_REAR_GLASS_Z) return mix(.944, .899, smooth(z, H9_REAR_GLASS_Z, end - .185));
  return mix(.927, .944, smooth(z, front, H9_REAR_GLASS_Z));
}

export function h9BeltHalfWidth(config: VehicleVisualConfig, z: number): number {
  const { length, wheelBase, width } = config.dimensions;
  return width / 2 - .047
    - .090 * (1 - smooth(z, -length / 2 + .205, -wheelBase / 2))
    - .089 * smooth(z, wheelBase / 2, length / 2 - .185);
}

/** One longitudinal spline supplies the windscreen, roof, rail and backlight sections. */
export function createH9Canopy(config: VehicleVisualConfig) {
  const { windshieldBottomZ: front, windshieldTopZ, windshieldTopY } = config.cabin;
  const rear = H9_REAR_GLASS_Z;
  // [section width, side-edge elevation, longitudinal position, centre crown, windscreen sweep]
  const stations = [
    [h9BeltHalfWidth(config, front) - .004, h9BeltHeight(config, front) + .007, front + .022, .040, .022],
    [.853, 1.050, -.833, .045, .033], [.804, 1.200, -.647, .050, .037],
    [.746, 1.334, -.487, .049, .031], [.703, windshieldTopY - .041, windshieldTopZ, .041, .019],
    [.689, 1.440, -.125, .047, .008], [.683, 1.464, .183, .033, .001],
    [.673, 1.454, .493, .035, 0], [.655, 1.420, .773, .040, -.004],
    [.644, 1.359, 1.004, .048, -.012], [.666, 1.253, 1.279, .042, -.017],
    [.719, 1.142, 1.545, .037, -.020], [.774, 1.039, 1.785, .024, -.012],
    [h9BeltHalfWidth(config, rear) - .008, h9BeltHeight(config, rear) + .003, rear - .024, .018, 0],
  ] as const;
  const rail = new T.CatmullRomCurve3(stations.map(([x, y, z]) => new T.Vector3(x, y, z)));
  const section = new T.CatmullRomCurve3(stations.map(([, , z, crown, sweep]) => new T.Vector3(crown, sweep, z)));
  const edge = new T.Vector3(), camber = new T.Vector3();

  const span = (t: number, a: number): P => {
    rail.getPoint(t, edge); section.getPoint(t, camber);
    const across = 1 - a * a;
    return [edge.x * a, Math.min(config.dimensions.height - .001, edge.y + camber.x * across),
      edge.z - camber.y * across];
  };
  const side = (sign: number, t: number, v: number, inset = 0): P => {
    rail.getPoint(t, edge);
    const lowZ = edge.z - .017 * Math.sin(Math.PI * t), lowY = h9BeltHeight(config, lowZ);
    const lowX = h9BeltHalfWidth(config, lowZ) - .008;
    const x = mix(lowX, edge.x, v) + .010 * Math.sin(Math.PI * v) * Math.sin(Math.PI * t);
    return [sign * (x - inset), mix(lowY, edge.y, v), mix(lowZ, edge.z, v)];
  };
  const aperture = (t: number, v: number): number => {
    // Round the two pointed ends in section. The rear quarter closes into the C-pillar.
    const taper = Math.sqrt(Math.max(0, 1 - smooth(t, .817, GLASS_END)));
    const top = mix(.070, .890 - .14 * (1 - smooth(t, .020, .192)), taper);
    return mix(.056, top, v);
  };
  return { span, side, aperture };
}

export function buildH9ExteriorCanopy(root: T.Group, config: VehicleVisualConfig,
  paint: T.Material, chrome: T.Material, dark: T.Material, bonnetEnd: (a: number) => P, deckEnd: (a: number) => P): void {
  const { span, side, aperture } = createH9Canopy(config);
  const profile = config.windowGlass!;
  const clear = vehicleGlass(profile.color, profile.windshieldOpacity);
  const light = vehicleGlass(profile.color, profile.windowOpacity);
  const privacy = vehicleGlass(0x27323a, .57);
  const roofGlass = vehicleGlass(0x17242d, .69, { roughness: .17 });
  const satin = new T.MeshStandardMaterial({ color: 0x686d76, metalness: .69, roughness: .36, side: T.DoubleSide });
  const windowBrightwork = new T.MeshStandardMaterial({ color: 0xa3a9ad, metalness: .75, roughness: .32, side: T.DoubleSide });
  const panel = (name: string, start: number, end: number, left: number, right: number,
    material: T.Material, rows: number, columns: number, glass = false) => {
    const mesh = surfaceGrid(name, rows, columns, (u, v) => span(mix(start, end, u), mix(left, right, v)), material);
    if (glass) { mesh.castShadow = false; mesh.userData.vehicleBodyPart = name.includes('windscreen') ? 'windshield' : 'window'; }
    root.add(mesh);
  };
  const panelFront = .362, panelRear = .646, panelWidth = .79, maskStart = FRONT_HEADER - .011;
  const rimSections = [
    [0, maskStart, 18], [maskStart, FRONT_HEADER, 3], [FRONT_HEADER, panelFront, 6],
    [panelFront, panelRear, 18], [panelRear, REAR_HEADER, 7], [REAR_HEADER, 1, 18],
  ] as const;
  const rimStations = [0];
  for (const [from, to, steps] of rimSections) {
    for (let i = 1; i <= steps; i++) rimStations.push(mix(from, to, i / steps));
  }
  panel('H9 curved windscreen', 0, maskStart, -.955, .955, clear, 18, 22, true);
  panel('H9 windscreen transverse ceramic mask', maskStart, FRONT_HEADER, -.955, .955, dark, 3, 22);
  panel('H9 front pressed roof header', FRONT_HEADER, panelFront, -1, 1, paint, 6, 22);
  panel('H9 tinted panoramic glass', panelFront, panelRear, -panelWidth, panelWidth, roofGlass, 18, 20, true);
  panel('H9 rear pressed roof header', panelRear, REAR_HEADER, -1, 1, paint, 7, 22);
  panel('H9 raked rear window', REAR_HEADER, 1, -.866, .866, privacy, 18, 22, true);
  for (const sign of [-1, 1]) {
    const [low, high] = sign < 0 ? [-1, -panelWidth] : [panelWidth, 1];
    panel('H9 longitudinal painted roof rail', panelFront, panelRear, low, high, paint, 18, 4);
    panel('H9 formed A-pillar windscreen flange', 0, maskStart, sign < 0 ? -1 : .955, sign < 0 ? -.955 : 1, paint, 18, 4);
    panel('H9 A-pillar to header blend', maskStart, FRONT_HEADER, sign < 0 ? -1 : .955, sign < 0 ? -.955 : 1, paint, 3, 4);
    panel('H9 formed C-pillar backlight flange', REAR_HEADER, 1, sign < 0 ? -1 : .866, sign < 0 ? -.866 : 1, paint, 18, 5);

    const ribbon = (name: string, start: number, end: number, low: (t: number) => number,
      high: (t: number) => number, mat: T.Material, rows: number, inset = 0) => {
      root.add(surfaceGrid(name, rows, 3, (u, v) => {
        const t = mix(start, end, u);
        return side(sign, t, mix(low(t), high(t), v), inset);
      }, mat));
    };
    // Pressed upper quarter: its inboard edge is the same spline as the roof skin.
    const rimRows = rimStations.length - 1;
    root.add(surfaceGrid('H9 continuous A/roof/C side pressing', rimRows, 3, (u, v) => {
      const t = rimStations[Math.round(u * rimRows)]!;
      return side(sign, t, mix(aperture(t, 1), 1, v));
    }, paint));
    ribbon('H9 window lower gasket and belt closure', 0, 1, () => 0, () => .071, dark, 44);
    ribbon('H9 shaped upper chrome surround', .006, GLASS_END, t => aperture(t, .987), t => aperture(t, 1.030), windowBrightwork, 38, -.0014);
    ribbon('H9 thin lower chrome belt', .006, GLASS_END, () => .059, () => .077, windowBrightwork, 33, -.0014);
    ribbon('H9 rear quarter sail infill', GLASS_END, 1, () => 0, t => aperture(t, 1), paint, 8);
    // The B-pillar and quarter divider use the adjoining glass edges for both their outline and bevel.
    const bounds = [
      (v: number) => mix(.091, .015, v),
      (v: number) => mix(.495, .467, v), (v: number) => mix(.517, .483, v),
      (v: number) => mix(.738, .691, v), (v: number) => mix(.765, .705, v),
      () => GLASS_END,
    ];
    root.add(surfaceGrid('H9 mirror sail under A-pillar', 10, 6, (u, v) => {
      const t = u * bounds[0]!(v);
      return side(sign, t, aperture(t, v));
    }, dark));
    for (const [i, name, material, glass] of [
      [0, 'H9 front side glass', light, true], [1, 'H9 sculpted B-pillar', satin, false],
      [2, 'H9 privacy rear door glass', privacy, true], [3, 'H9 quarter window divider', chrome, false],
      [4, 'H9 tapered fixed quarter glass', privacy, true],
    ] as const) {
      const pane = surfaceGrid(name, glass ? 22 : 5, glass ? 7 : 10, (u, v) => {
        const t = mix(bounds[i]!(v), bounds[i + 1]!(v), u);
        const bevel = glass ? .0027 : -.0025 * Math.sin(Math.PI * u);
        return side(sign, t, aperture(t, v), bevel);
      }, material);
      if (glass) { pane.castShadow = false; pane.userData.vehicleBodyPart = 'window'; }
      root.add(pane);
    }
  }
  for (const [end, t] of [[bonnetEnd, 0], [deckEnd, 1]] as const) {
    root.add(surfaceGrid('H9 curved glass-to-deck joint', 5, 24, (u, v) => {
      const a = v * 2 - 1, [x, y, z] = end(a), [gx, gy, gz] = span(t, a);
      return [mix(x, gx, u), mix(y, gy, u), mix(z, gz, u)];
    }, dark));
  }
}

export function buildH9CanopyLining(root: T.Group, config: VehicleVisualConfig, material: T.Material, seal: T.Material): void {
  const { span, side, aperture } = createH9Canopy(config);
  for (const sign of [-1, 1]) {
    root.add(surfaceGrid('H9 continuous shaped A-pillar and headlining rail', 45, 6, (u, v) => {
      const t = mix(.018, .838, u);
      const [x, y, z] = side(sign, t, mix(aperture(t, .905), .989, v), .022 + .013 * Math.sin(Math.PI * v));
      return [x, y - .010 * Math.sin(Math.PI * v), z];
    }, material), surfaceGrid('H9 flush inner B-pillar shell', 6, 9, (u, v) => {
      const t = mix(.517 - .034 * v, .495 - .028 * v, u);
      const [x, y, z] = side(sign, t, aperture(t, v), .029 + .006 * Math.sin(Math.PI * u));
      return [x, y, z];
    }, seal));
  }
  for (const [start, end] of [[FRONT_HEADER - .011, .351], [.503, .520], [.654, REAR_HEADER + .023]] as const) {
    root.add(surfaceGrid('H9 rolled transverse roof lining', 8, 22, (u, v) => {
      const [x, y, z] = span(mix(start, end, u), (2 * v - 1) * .967);
      return [x, y - .016 - .011 * Math.sin(Math.PI * u), z];
    }, material));
  }
}
