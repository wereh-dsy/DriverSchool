import * as T from 'three';
import { beam, label, steeringBadge } from './BMW530Geometry';
import { bmwM4InnerPillar, bmwM4WindshieldBase } from './BMWM42026Canopy';
import { bmwM4AmbientFalloff, bmwM4AmbientSurface, bmwM4CarbonColor, bmwM4ConsoleAtlas, bmwM4ControlAtlas, bmwM4ControlSurface, bmwM4TrimTile } from './BMWM42026CabinMaterials';
import { batchBMWM4Parts } from './BMWM42026Geometry';
import { surfaceGrid, surfaceLoft, surfaceMesh, surfaceRounded } from './SurfaceVehicleGeometry';
import type { Cockpit } from './Cockpit';
import type { Vector3Tuple as P } from './VehicleVisualConfig';

/** Fixed trim and visible controls; telemetry, steering and PRND belong to Cockpit. */
export function buildBMWM42026Cabin(root: Cockpit) {
  const c = root.config;
  const leatherGrain = bmwM4TrimTile(false);
  const carbonGrain = bmwM4TrimTile(true);
  const controlAtlas = bmwM4ControlAtlas();
  const soft = new T.MeshStandardMaterial({ color: 0x282a2f, roughness: .83, bumpMap: leatherGrain, bumpScale: .00023, side: T.DoubleSide });
  const carpet = new T.MeshStandardMaterial({ color: 0x131418, roughness: .99, side: T.DoubleSide });
  const leather = new T.MeshPhysicalMaterial({ color: c.body.interiorColor, roughness: .62, sheen: .16,
    bumpMap: leatherGrain, bumpScale: .00018, side: T.DoubleSide });
  const insert = new T.MeshStandardMaterial({ color: 0x351b19, roughness: .83, bumpMap: leatherGrain,
    bumpScale: .00030, side: T.DoubleSide });
  const graphite = new T.MeshPhysicalMaterial({ color: 0xa8b0ba, roughness: .37, metalness: .13,
    map: bmwM4CarbonColor(), bumpMap: carbonGrain, bumpScale: .00016,
    clearcoat: .24, clearcoatRoughness: .29, specularIntensity: .42, side: T.DoubleSide });
  const black = new T.MeshPhysicalMaterial({ color: 0x101216, roughness: .35, metalness: .12, clearcoat: .32 });
  const satin = new T.MeshStandardMaterial({ color: 0x747d87, roughness: .42, metalness: .54 });
  const red = new T.MeshStandardMaterial({ color: 0xc22328, roughness: .48 });
  const ambient = new T.MeshStandardMaterial({ color: 0x080b12, emissive: c.interiorAmbientLighting!.color,
    map: bmwM4AmbientFalloff(), emissiveIntensity: 0, transparent: true, depthWrite: false,
    roughness: .85, side: T.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const backlight = new T.MeshStandardMaterial({ color: 0xe6e8ed, map: controlAtlas, emissiveMap: controlAtlas,
    emissive: 0xb9c5d7, emissiveIntensity: 0, roughness: .72, side: T.DoubleSide });
  const fabric = new T.MeshStandardMaterial({ color: 0x292b30, roughness: 1, side: T.DoubleSide });
  const seam = new T.MeshStandardMaterial({ color: 0x656a72, roughness: .82, side: T.DoubleSide });
  const rimMaterial = new T.MeshPhysicalMaterial({ color: 0x171a1e, roughness: .81, bumpMap: leatherGrain,
    bumpScale: .00032, specularIntensity: .30 });
  const wheelCarbon = new T.MeshPhysicalMaterial({ color: 0x181c20, roughness: .52, metalness: .06,
    bumpMap: carbonGrain, bumpScale: .00024, specularIntensity: .19, clearcoat: .08, side: T.DoubleSide });
  const presetRed = new T.MeshPhysicalMaterial({ color: 0x8f101f, roughness: .54, specularIntensity: .22, side: T.DoubleSide });
  const shiftMark = new T.MeshBasicMaterial({ color: 0xbbc2c9, toneMapped: false, side: T.DoubleSide });
  const box = (parent: T.Object3D, name: string, size: P, position: P, material: T.Material, radius = .025): T.Mesh => {
    const mesh = surfaceRounded(name, size, position, material, radius, Math.max(...size) < .22 ? 3 : 5);
    parent.add(mesh);
    return mesh;
  };
  box(root, 'M4 carpet floor', [1.61, .04, 2.34], [0, .180, .17], carpet);
  root.add(surfaceGrid('M4 footwell firewall', 3, 7, (u, v) =>
    [(v * 2 - 1) * .802, .193 + u * .619, -.996 + u * .110], carpet));
  const dashSections = Array.from({ length: 17 }, (_, i) => {
    const x = -c.dashboard.dimensions[0] / 2 + i * c.dashboard.dimensions[0] / 16;
    const curl = .042 * (Math.abs(x) / .81) ** 2;
    return { at: x, ring: [[.817, -.968 + curl], [.853, -.903 + curl], [.856, -.745 + curl],
      [.827, -.593 + curl], [.778, -.552 + curl], [.682, -.575 + curl],
      [.585, -.632 + curl], [.59, -.90 + curl]] as Pair[] };
  });
  root.add(surfaceLoft('M4 continuous dashboard shell', dashSections, soft, 'x'));
  root.add(surfaceLoft('M4 sealed inner windshield base', Array.from({ length: 15 }, (_, i) => {
    const t = i / 7 - 1;
    const [x, y, z] = bmwM4WindshieldBase(t);
    return { at: x, ring: [[y - .012, z - .038], [y - .005, z + .012],
      [.833, -.74], [.777, -.77]] as Pair[] };
  }), soft, 'x'));
  root.add(surfaceGrid('M4 folded carbon dash fascia', 24, 5, (u, v) => {
    const x = (u - .5) * 1.54;
    const flare = .036 * (x / .77) ** 2;
    return [x, .720 + .092 * v + .017 * (x / .77) ** 2,
      -.548 + flare + .013 * Math.sin(Math.PI * v) - .017 * v];
  }, graphite));
  root.add(surfaceGrid('M4 contoured leather lower dash and glovebox', 24, 7, (u, v) => {
    const x = (u - .5) * 1.55;
    const central = 1 - T.MathUtils.smoothstep(Math.abs(x - .04), .20, .48);
    const rise = .040 * central;
    return [x, .603 + .115 * v - rise, -.543 + .019 * Math.sin(Math.PI * v) + .034 * (x / .775) ** 2 - .015 * central];
  }, leather));
  const ventBanks = [[.075, .402, .772], [-.707, .111, .792], [.699, .113, .792]] as const;
  for (const [x, span, y] of ventBanks) {
    const central = span > .2;
    box(root, 'M4 sculpted flush air vent housing', [span + .026, .057, .018], [x, y, -.541], satin, .015);
    box(root, 'M4 recessed gloss vent bezel', [span + .018, .050, .015], [x, y, -.533], black, .015);
    root.add(bmwM4ControlSurface('M4 textured vent vanes', [span, .036], [x, y, -.525], 'vent', backlight));
    if (central) box(root, 'M4 dividing air vent bridge', [.018, .033, .009], [x, y, -.520], graphite, .007);
  }
  root.add(surfaceGrid('M4 concealed dashboard cove shadow', 28, 2, (u, v) => {
    const x = (u - .5) * 1.52;
    return [x, .721 + .017 * (x / .77) ** 2 + .004 * v, -.535 + .034 * (x / .775) ** 2];
  }, black));
  root.add(bmwM4AmbientSurface('M4 indirect dashboard leather wash', 28, 4, (u, v) => {
    const x = (u - .5) * 1.52;
    const central = 1 - T.MathUtils.smoothstep(Math.abs(x - .04), .20, .48);
    const across = (x / 1.55) + .5;
    const h = .948 - .26 * v;
    return [x, .603 + .115 * h - .040 * central,
      -.541 + .019 * Math.sin(Math.PI * h) + .034 * ((across - .5) * 2) ** 2 - .015 * central];
  }, ambient));
  const switchRow = new T.Group();
  switchRow.name = 'M4 physical audio and hazard switch row';
  switchRow.position.set(.085, .694, -.532);
  root.add(switchRow);
  const rowOutline: Pair[] = [[-.172, -.007], [-.164, -.015], [.163, -.015], [.174, -.006],
    [.179, .006], [.174, .013], [.161, .016], [-.164, .016], [-.176, .010]];
  switchRow.add(surfaceLoft('M4 inset climate bezel', [
    { at: -.006, ring: rowOutline },
    { at: .004, ring: rowOutline.map(([x, y]) => [x * .989, y * .93] as Pair) },
  ], graphite));
  switchRow.add(surfaceLoft('M4 gently crowned physical switch face', [
    { at: .005, ring: rowOutline.map(([x, y]) => [x * .98, y * .83] as Pair) },
    { at: .007, ring: rowOutline.map(([x, y]) => [x * .96, y * .72] as Pair) },
  ], black));
  switchRow.add(bmwM4ControlSurface('M4 fine audio and defrost switch legends', [.277, .022], [.028, .001, .008], 'climate', backlight));
  const volume = new T.Mesh(new T.CylinderGeometry(.012, .0125, .010, 24), satin);
  volume.name = 'M4 knurled volume rotary control'; volume.rotation.x = Math.PI / 2;
  volume.position.set(-.149, .001, .010); switchRow.add(volume);
  const volumeFace = new T.Mesh(new T.CircleGeometry(.0105, 24), black);
  volumeFace.position.set(-.149, .001, .016); switchRow.add(volumeFace);
  switchRow.add(label('M4 volume control legend', 'VOL', .038, .013, [-.149, .001, .0165]));
  const dashPanel = c.instrumentClusterTransform.position;
  root.add(surfaceLoft('M4 continuous curved display backplane', Array.from({ length: 16 }, (_, i) => {
    const t = i / 15;
    const x = -.539 + t * .671;
    const z = dashPanel[2] - .026 + .010 * T.MathUtils.smoothstep(t, .42, 1);
    const y = dashPanel[1] + .009 * t;
    return { at: x, ring: [[y - .066, z - .006], [y + .063, z - .008], [y + .071, z + .004],
      [y + .065, z + .012], [y - .060, z + .011], [y - .067, z + .005]] as Pair[] };
  }), black, 'x'));
  box(root, 'M4 concealed screen support', [.575, .030, .043], [-.199, .857, -.611], black, .009);
  const monitor = new T.Group();
  monitor.name = 'M4 driver-oriented 14.9-inch control display';
  monitor.position.set(-.045, .934, -.583);
  monitor.rotation.set(-.12, -.076, 0);
  root.add(monitor);
  const display = new T.Mesh(new T.BoxGeometry(.350, .134, .003), black);
  display.name = 'M4 navigation display glass';
  display.position.z = .010;
  monitor.add(display);
  root.add(surfaceLoft('M4 upholstered center tunnel and knee bolsters', [
    { at: -.54, ring: [[-.161, .203], [-.177, .377], [-.151, .442], [.151, .442], [.177, .377], [.161, .203]] },
    { at: -.20, ring: [[-.148, .203], [-.171, .401], [-.151, .452], [.151, .452], [.171, .401], [.148, .203]] },
    { at: .22, ring: [[-.136, .203], [-.153, .387], [-.139, .448], [.139, .448], [.153, .387], [.136, .203]] },
    { at: .64, ring: [[-.131, .203], [-.147, .375], [-.132, .430], [.132, .430], [.147, .375], [.131, .203]] },
  ], soft));
  root.add(surfaceLoft('M4 sculpted carbon center console trim', [
    { at: -.479, ring: [[-.119, .450], [-.139, .468], [.133, .465], [.122, .443]] },
    { at: -.239, ring: [[-.131, .444], [-.155, .470], [.147, .470], [.126, .437]] },
    { at: .086, ring: [[-.127, .437], [-.151, .470], [.153, .469], [.129, .436]] },
    { at: .220, ring: [[-.115, .435], [-.139, .465], [.142, .465], [.119, .435]] },
  ], graphite));
  box(root, 'M4 console padded armrest', [.237, .092, .415], [0, .491, .427], leather, .044);
  const consoleAtlas = bmwM4ConsoleAtlas();
  const consoleMaterial = new T.MeshStandardMaterial({ color: 0x8f969f, map: consoleAtlas,
    emissive: 0xb9c5d7, emissiveMap: consoleAtlas, emissiveIntensity: 0, roughness: .40, metalness: .10 });
  // Backlit legends share the existing controller, with their own high-resolution texture.
  const consoleKeysMaterial = consoleMaterial;
  box(root, 'M4 satin inset console perimeter', [.278, .008, .332], [.003, .474, .005], satin, .022);
  box(root, 'M4 recessed black switch island', [.272, .009, .325], [.003, .478, .005], black, .020);
  const keys = new T.Mesh(new T.PlaneGeometry(.257, .309, 1, 1), consoleKeysMaterial);
  keys.name = 'M4 setup and console key legends';
  keys.position.set(.003, .483, .005);
  const consoleUV = keys.geometry.getAttribute('uv');
  for (let i = 0; i < consoleUV.count; i++) consoleUV.setY(i, .22 + consoleUV.getY(i) * .78);
  keys.rotation.x = -Math.PI / 2;
  const consoleInputs = new T.Group();
  consoleInputs.add(keys);
  root.add(consoleInputs);
  const parking = box(root, 'M4 electronic parking brake switch', [.073, .010, .034], [.065, .486, .117], black, .006);
  parking.add(label('M4 parking brake legend', 'Ⓟ', .067, .028, [0, .006, 0], [-Math.PI / 2, 0, 0]));
  const start = new T.Mesh(new T.CylinderGeometry(.014, .014, .006, 24), red);
  start.name = 'M4 recessed red engine start button'; start.position.set(-.103, .488, -.015); root.add(start);
  root.add(label('M4 start button legend', 'START', .026, .013, [-.103, .492, -.015], [-Math.PI / 2, 0, 0]));
  const dial = new T.Mesh(new T.CylinderGeometry(.035, .036, .019, 32), satin);
  dial.position.set(.073, .495, -.039);
  dial.name = 'M4 iDrive controller dial';
  root.add(dial);
  const dialTop = new T.Mesh(new T.CylinderGeometry(.0325, .0325, .003, 32), black);
  dialTop.position.set(.073, .506, -.039); dialTop.name = 'M4 circular touch controller face'; root.add(dialTop);
  for (let i = 0; i < 32; i++) {
    const angle = i * Math.PI / 16;
    const knurl = new T.Mesh(new T.BoxGeometry(.0013, .011, .0014), satin);
    knurl.position.set(.073 + .0358 * Math.cos(angle), .495, -.039 + .0358 * Math.sin(angle));
    knurl.rotation.y = -angle; root.add(knurl);
  }
  box(root, 'M4 covered forward storage tray', [.255, .010, .162], [0, .477, -.285], graphite, .014);
  box(root, 'M4 storage cover grip', [.092, .005, .008], [0, .485, -.215], satin, .003);
  box(root, 'M4 storage front shadow seam', [.233, .003, .003], [0, .484, -.361], black, .001);
  for (const side of [-1, 1]) root.add(surfaceGrid('M4 stitched tunnel knee bolster seam', 18, 1, (u, v) =>
    [side * (.158 - .020 * u), .443 + v * .0014 - .010 * u, -.40 + .94 * u], seam));
  root.gearLever.position.set(...c.gearLeverPosition);
  root.gearLever.rotation.set(...c.gearLeverRotation);
  box(root.gearLever, 'M4 selector gaiter and recessed swivel', [.080, .013, .088], [0, .003, 0], black, .016);
  const selectorProfile = new T.CatmullRomCurve3([
    [.011, .010, .017], [.013, .032, .021], [.019, .059, .029], [.027, .082, .040],
    [.029, .105, .043], [.025, .123, .034], [.013, .132, .020], [0, .135, 0],
  ].map(point => new T.Vector3(...point)), false, 'catmullrom', .32);
  const selectorPoint = (u: number, v: number): P => {
    const profile = selectorProfile.getPoint(u);
    const angle = v * Math.PI * 2;
    return [profile.x * Math.sign(Math.cos(angle)) * Math.abs(Math.cos(angle)) ** .72,
      profile.y, -.029 * T.MathUtils.smoothstep(profile.y, .035, .11) +
      profile.z * Math.sign(Math.sin(angle)) * Math.abs(Math.sin(angle)) ** .72];
  };
  const selector = surfaceGrid('M4 continuous sculpted selector shell', 12, 14, selectorPoint, rimMaterial);
  selector.material = [rimMaterial, satin];
  const selectorRow = 14 * 6;
  selector.geometry.addGroup(0, selectorRow * 5, 1);
  selector.geometry.addGroup(selectorRow * 5, selectorRow * 7, 0);
  root.gearLever.add(selector);
  root.gearLever.add(label('M4 selector embossed M', 'M', .036, .017, [0, .134, -.035], [-Math.PI / 2, 0, 0], '#3c424a'));
  const selectorFace = surfaceGrid('M4 fitted Drivelogic face', 4, 4, (u, v) => {
    const along = T.MathUtils.lerp(.49, .73, u);
    const [x, y, z] = selectorPoint(along, T.MathUtils.lerp(.16, .34, v));
    return [x, y, z + .0007];
  }, consoleMaterial);
  const selectorUV = selectorFace.geometry.getAttribute('uv');
  for (let i = 0; i < selectorUV.count; i++) selectorUV.setXY(i, .19 + selectorUV.getX(i) * .62, selectorUV.getY(i) * .219);
  root.gearLever.add(selectorFace);
  root.add(root.gearLever);

  for (const side of [-1, 1]) {
    const x = side * .397;
    const cushion = (u: number, v: number): P => {
      const a = 2 * v - 1;
      const sideBolster = T.MathUtils.smoothstep(Math.abs(a), .47, .79) * (1 - T.MathUtils.smoothstep(Math.abs(a), .84, 1));
      return [x + a * (.188 + .044 * Math.sin(Math.PI * u)), .351 + .07 * Math.sin(Math.PI * u) + .069 * sideBolster * Math.sin(Math.PI * u),
        .204 + u * .522 + .033 * a * a];
    };
    const back = (u: number, v: number): P => {
      const a = 2 * v - 1;
      const head = T.MathUtils.smoothstep(u, .67, .94);
      const width = .195 + .032 * Math.sin(Math.PI * Math.min(u, .73) / .75) - .099 * head;
      const bolster = Math.sin(Math.PI * u) * T.MathUtils.smoothstep(Math.abs(a), .42, .76) * (1 - T.MathUtils.smoothstep(Math.abs(a), .82, 1));
      const y = .415 + u * (.690 - .023 * a * a);
      return [x + a * width, y, .674 + u * .168 - .083 * bolster - .018 * Math.sin(Math.PI * v)];
    };
    root.add(surfaceGrid('M4 contoured sport seat cushion', 12, 12, cushion, leather));
    root.add(surfaceGrid('M4 contoured seat with integrated head restraint', 19, 12, back, leather));
    root.add(surfaceGrid('M4 perforated Merino backrest insert', 14, 7, (u, v) => {
      const [px, y, z] = back(.05 + .69 * u, .265 + .47 * v);
      return [px, y, z - .002];
    }, insert));
    root.add(surfaceGrid('M4 seat shell rear trim', 6, 6, (u, v) => {
      const [px, y, z] = back(u, v);
      return [px, y, z + .068 * (1 - Math.abs(v * 2 - 1) ** 2)];
    }, fabric));
    root.add(label('M4 seat-back badge', 'M4', .061, .020, [x, 1.007, .805], [0, Math.PI, 0]));
    box(root, 'M4 rear bucket seat cushion', [.407, .127, .389], [side * .386, .355, 1.159], leather, .045);
    const rearSeat = box(root, 'M4 rear seat back', [.424, .440, .095], [side * .386, .592, 1.349], leather, .042);
    rearSeat.rotation.x = .24;
    box(root, 'M4 rear head restraint', [.223, .137, .102], [side * .386, .841, 1.410], leather, .039);
    const door = (u: number, v: number): P => {
      const sculpt = Math.sin(Math.PI * u);
      const arm = Math.exp(-(((v - .55) / .125) ** 2)) * .063;
      const upperRail = Math.exp(-(((v - .91) / .10) ** 2)) * .023;
      return [side * (.802 + .025 * (u - .46) - (arm + upperRail) * sculpt),
        .233 + v * (.596 + .032 * u) - .014 * Math.sin(Math.PI * v) * u,
        -.868 + u * 1.763 - v * v * (.035 - .062 * u)];
    };
    root.add(surfaceGrid('M4 sculpted long inner door shell', 24, 12, door, soft));
    const doorFace = (u: number, v: number, depth: number): P => {
      const [dx, dy, dz] = door(u, v);
      return [dx - side * depth, dy, dz];
    };
    root.add(surfaceGrid('M4 Merino door relief inset', 18, 7, (u, v) =>
      doorFace(.12 + .79 * u, .43 + .278 * v + .034 * Math.sin(Math.PI * u) * v, .004), leather));
    root.add(surfaceGrid('M4 carbon sweep above door insert', 20, 3, (u, v) =>
      doorFace(.064 + .84 * u, .743 + .047 * v + .027 * Math.sin(Math.PI * u), .005), graphite));
    root.add(surfaceGrid('M4 recessed door cove shadow', 20, 2, (u, v) =>
      doorFace(.092 + .775 * u, .738 + .009 * v + .027 * Math.sin(Math.PI * u), .008), black));
    root.add(bmwM4AmbientSurface('M4 indirect door leather wash', 22, 4, (u, v) =>
      doorFace(.096 + .765 * u, .735 - .079 * v + .027 * Math.sin(Math.PI * u), .009), ambient));
    root.add(bmwM4AmbientSurface('M4 door pull pocket soft illumination', 10, 3, (u, v) =>
      doorFace(.25 + .23 * u, .544 - .060 * v, .010), ambient));
    root.add(surfaceGrid('M4 door stitched trim boundary', 19, 1, (u, v) =>
      doorFace(.15 + .74 * u, .455 + .0028 * v, .006), seam));
    root.add(surfaceGrid('M4 flush belt lining', 24, 3, (u, v) => door(.016 + .963 * u, .958 + .04 * v), black));
    const [releaseX, releaseY, releaseZ] = doorFace(.218, .789, .016);
    const latch = box(root, 'M4 angled satin door release', [.021, .028, .101], [releaseX, releaseY, releaseZ], satin, .009);
    latch.rotation.x = -.17;
    const switchPanel = new T.Group();
    switchPanel.name = side < 0 ? 'M4 driver door switch assembly' : 'M4 passenger door switch assembly';
    const armrestSection = (span: number): Pair[] => [[side * .790, .561], [side * .706, .562],
      [side * .695, .580], [side * .704, .609], [side * .718, .617], [side * .790, .617]]
      .map(([x, y]) => [side * .774 + (x! - side * .774) * span, .586 + (y! - .586) * span] as Pair);
    switchPanel.add(surfaceLoft('M4 molded armrest switch pocket support', [
      { at: -.369, ring: armrestSection(.08) }, { at: -.344, ring: armrestSection(.55) },
      { at: -.319, ring: armrestSection(1) }, { at: -.161, ring: armrestSection(1) },
      { at: -.136, ring: armrestSection(.55) }, { at: -.111, ring: armrestSection(.08) },
    ], soft));
    const switchPoint = (x: number, y: number, depth: number): P =>
      [side * (.741 + x), .612 + depth - .004 * (x / .030) ** 2, -.239 - y];
    switchPanel.add(surfaceGrid('M4 recessed door switch cradle', 8, 4, (u, v) =>
      switchPoint((v - .5) * .052, ((side > 0 ? 1 - u : u) - .5) * .132, .008), black));
    switchPanel.add(bmwM4ControlSurface('M4 window and mirror controls', [.045, .120], [0, 0, 0], 'window', backlight,
      (x, y) => switchPoint(x, y, .0105)));
    root.add(switchPanel);
    const [speakerX, speakerY, speakerZ] = doorFace(.177, .31, .012);
    const speaker = bmwM4ControlSurface('M4 perforated door speaker grille', [.178, .129],
      [speakerX, speakerY, speakerZ], 'speaker', backlight);
    speaker.rotation.y = -side * Math.PI * .5;
    root.add(speaker);
    box(root, 'M4 sill plate', [.057, .008, .559], [side * .814, .205, .132], satin, .004);
    root.add(surfaceGrid('M4 fitted interior A-pillar cover', 16, 4,
      (u, v) => bmwM4InnerPillar(u, v, side), fabric));
  }
  box(root, 'M4 rear parcel shelf', [1.36, .037, .263], [0, .842, 1.439], carpet);
  box(root, 'M4 overhead console', [.195, .037, .115], [0, 1.307, -.237], graphite, .016);
  const centerMirror = c.centerMirrorTransform!;
  const housing = box(root, 'M4 frameless center mirror housing', [.236, .075, .025], centerMirror.position, black, .013);
  housing.rotation.set(...centerMirror.rotation);
  root.add(beam('M4 rear view mirror mount', [0, 1.306, -.402], [0, 1.244, -.421], .011, black));
  for (const [name, x, width] of [['brake', -.414, .091], ['accelerator', -.280, .045]] as const) {
    const pedal = box(root, `M4 ${name} pedal`, [width, .097, .018], [x, .301, -.72], satin, .008);
    pedal.rotation.x = -.24;
    for (const y of [-.027, 0, .027]) box(pedal, 'M4 pedal rubber tread', [width * .77, .006, .003], [0, y, .010], black, .002);
  }

  const base = root.steeringWheelBase;
  const wheel = root.steeringWheelRotationGroup;
  base.position.set(...c.steeringWheelPosition);
  base.rotation.set(...c.steeringWheelRotation);
  base.name = 'M4 steering assembly';
  wheel.name = 'M4 rotating steering wheel';
  const radius = c.steeringWheelRadius;
  const rimPath = new T.CatmullRomCurve3([
    [0, 1], [.44, .906], [.795, .609], [.974, .246], [.984, -.205], [.840, -.573], [.625, -.785], [.334, -.838],
    [0, -.838], [-.334, -.838], [-.625, -.785], [-.840, -.573], [-.984, -.205], [-.974, .246], [-.795, .609], [-.44, .906],
  ].map(([x, y]) => new T.Vector3(x! * radius, y! * radius, 0)), true, 'catmullrom', .37);
  const rimPoint = (u: number, v: number): P => {
    const center = rimPath.getPoint(u);
    const tangent = rimPath.getTangent(u);
    const grip = (1 - T.MathUtils.smoothstep(Math.abs(center.y - .046), .016, .072)) * (Math.abs(center.x) / radius) ** 2.5;
    const cross = c.steeringWheelRimTubeRadius * (.95 + .24 * grip);
    const angle = v * 2 * Math.PI;
    return [center.x - tangent.y * Math.cos(angle) * cross, center.y + tangent.x * Math.cos(angle) * cross,
      Math.sin(angle) * cross * 1.12 + .006 * grip - .005 * (1 - Math.abs(center.x) / radius)];
  };
  const rimRows = 72, rimColumns = 10, stripeHalfWidth = .0067;
  const rim = surfaceGrid('M4 flat-bottom leather rim with red centre marker', rimRows, rimColumns, (u, v) => {
    const row = Math.round(rimRows * u);
    const position = row === 0 || row === rimRows ? u
      : T.MathUtils.lerp(stripeHalfWidth, 1 - stripeHalfWidth, (row - 1) / (rimRows - 2));
    return rimPoint(1 - position, v);
  }, rimMaterial);
  const marker = rimMaterial.clone();
  marker.color.set(0xb31323);
  const rowIndices = rimColumns * 6;
  rim.geometry.addGroup(0, rowIndices, 1);
  rim.geometry.addGroup(rowIndices, (rimRows - 2) * rowIndices, 0);
  rim.geometry.addGroup((rimRows - 1) * rowIndices, rowIndices, 1);
  rim.material = [rimMaterial, marker];
  wheel.add(rim);
  for (const [i, color] of [0x3b557d, 0x394271, 0x713741].entries()) {
    const thread = new T.MeshStandardMaterial({ color, roughness: .87, side: T.DoubleSide });
    const points: number[] = [], indices: number[] = [], uv: number[] = [];
    for (let stitch = 0; stitch < 72; stitch++) {
      const u = (stitch + .32 * i) / 72;
      const v = .37 + .050 * i;
      const first = points.length / 3;
      for (const [du, dv] of [[0, 0], [.001, .012], [.0062, .036], [.0052, .024]] as const) {
        const [x, y, z] = rimPoint(u + du, v + dv);
        points.push(x * .996, y * .996, z + .0012);
        uv.push(0, 0);
      }
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    wheel.add(surfaceMesh('M4 individual tri-color leather stitches', points, indices, uv, thread));
  }
  const presetKeys: T.Mesh[] = [];
  for (const side of [-1, 1]) {
    const spokeSections = [
      [.043, -.052, .027, -.016], [.078, -.037, .032, -.012], [.115, -.030, .030, -.008],
      [.145, -.023, .028, -.004], [.171, -.018, .023, -.002],
    ].map(([x, low, high, z]) => ({ at: side * x!, ring: [[low!, z! - .008], [high!, z! - .008],
      [high! - .007, z! + .013], [low! + .005, z! + .014]] as Pair[] }));
    if (side < 0) spokeSections.reverse();
    wheel.add(surfaceLoft('M4 tapered upper steering spoke', spokeSections, wheelCarbon, 'x'));
    const panelPoint = (x: number, y: number): P => {
      const outer = side * x / .069 + .5;
      const taper = .98 - .32 * outer ** 2 - .16 * (1 - outer) ** 3;
      return [x, y * taper + .009 * (outer - .5), .009 + .003 * Math.sin(Math.PI * outer)];
    };
    const panelCenter: P = [side * .111, -.005, .005];
    const carrier = surfaceGrid('M4 shallow molded multifunction switch carrier', 6, 5, (u, v) =>
      panelPoint((u - .5) * .075, (v - .5) * .047), wheelCarbon);
    carrier.position.set(...panelCenter);
    wheel.add(carrier);
    const controls = bmwM4ControlSurface(side < 0 ? 'M4 left steering controls' : 'M4 right steering controls',
      [.064, .035], [panelCenter[0], panelCenter[1], panelCenter[2] + .002],
      side < 0 ? 'wheel-left' : 'wheel-right', backlight, panelPoint);
    wheel.add(controls);
    const modeName = side < 0 ? 'M1' : 'M2';
    const keyOutline: Pair[] = [[-.014, -.004], [-.010, -.006], [.010, -.005], [.015, -.003], [.015, .001],
      [.012, .005], [.004, .006], [-.004, .006], [-.011, .003]];
    const keyRing = (scale: number): Pair[] => keyOutline.map(([x, y]) => [side * x * scale, y * scale]);
    const mode = surfaceLoft(`M4 red ${modeName} preset key`, [
      { at: -.005, ring: keyRing(.92) }, { at: .001, ring: keyRing(1) }, { at: .005, ring: keyRing(.89) },
    ], presetRed);
    mode.position.set(side * .106, .039, .020);
    wheel.add(mode);
    presetKeys.push(mode);
    mode.rotation.z = -side * .19;
    mode.add(label('M4 preset legend', modeName, .044, .014, [0, 0, .006]));

    const paddle = new T.Group();
    paddle.name = side < 0 ? 'M4 wheel-mounted downshift paddle' : 'M4 wheel-mounted upshift paddle';
    paddle.position.set(side * .127, .006, -.060);
    wheel.add(paddle);
    box(paddle, 'M4 shift paddle pivot housing', [.037, .026, .029], [-side * .010, -.002, .008], black, .006);
    // The blade is hooked inward at the tip so it remains reachable from the grip.
    const blade: Pair[] = [[-.010, -.038], [.005, -.041], [.018, -.029], [.021, -.009], [.018, .020],
      [.011, .039], [.004, .062], [-.005, .071], [-.016, .064], [-.021, .055], [-.011, .033], [-.008, .009], [-.013, -.019]];
    const bladeRing = (scale: number): Pair[] => blade.map(([x, y]) => [side * x * scale, y * scale]);
    paddle.add(surfaceLoft('M4 chamfered carbon shift blade', [
      { at: -.010, ring: bladeRing(.94) }, { at: -.004, ring: bladeRing(1) }, { at: .003, ring: bladeRing(.93) },
    ], wheelCarbon));
    const mark = (width: number, height: number): T.Mesh => surfaceGrid('M4 paddle shift marking', 1, 1,
      (u, v) => [-side * .005 + (u - .5) * width, .055 + (v - .5) * height, .0038], shiftMark);
    paddle.add(mark(.008, .0011));
    if (side > 0) paddle.add(mark(.0011, .008));

    const forkSections = [[-.145, .020, .025, .011], [-.109, .028, .025, .018], [-.068, .038, .030, .023], [-.039, .046, .031, .020]];
    wheel.add(surfaceGrid('M4 tapered carbon lower fork', 12, 6, (u, v) => {
      const row = u * (forkSections.length - 1);
      const j = Math.min(Math.floor(row), forkSections.length - 2);
      const [y, x, width, z] = forkSections[j]!.map((value, k) => T.MathUtils.lerp(value, forkSections[j + 1]![k]!, row - j));
      const angle = v * 2 * Math.PI;
      const cross = Math.cos(angle);
      return [side * (x! + Math.sign(cross) * Math.abs(cross) ** .65 * width! * .5), y!, z! + .005 * Math.sin(angle)];
    }, wheelCarbon));
  }
  const padPoint = (angle: number, scale: number): Pair => {
    const x = Math.cos(angle), y = Math.sin(angle);
    return [.075 * scale * Math.sign(x) * Math.abs(x) ** .86, .070 * scale * Math.sign(y) * Math.abs(y) ** .81 - .006];
  };
  const padRing = (scale: number): Pair[] => Array.from({ length: 32 }, (_, i) => padPoint(i * Math.PI / 16, scale));
  wheel.add(surfaceLoft('M4 wrapped leather airbag housing', [
    { at: -.013, ring: padRing(.85) }, { at: .011, ring: padRing(1) }, { at: .026, ring: padRing(.978) },
  ], soft));
  const padFace = (scale: number): number => .047 - .009 * scale ** 2 - .012 * T.MathUtils.smoothstep(scale, .83, .978);
  wheel.add(surfaceGrid('M4 domed leather airbag face', 7, 32, (u, v) => {
    const scale = .08 + u * .898;
    const [x, y] = padPoint(v * 2 * Math.PI, scale);
    return [x, y, padFace(scale)];
  }, rimMaterial));
  const welt = new T.MeshStandardMaterial({ color: 0x14171a, roughness: .80, side: T.DoubleSide });
  wheel.add(surfaceGrid('M4 airbag pad perimeter seam', 1, 32, (u, v) => {
    const scale = .886 + u * .013;
    const [x, y] = padPoint(v * 2 * Math.PI, scale);
    return [x, y, padFace(scale) + .001];
  }, welt));
  const badge = steeringBadge(.020);
  const badgeDecal = badge.material as T.MeshBasicMaterial;
  badge.material = new T.MeshPhysicalMaterial({ map: badgeDecal.map, color: 0xd2d5d8,
    roughness: .34, metalness: .14, clearcoat: .16, clearcoatRoughness: .30,
    specularIntensity: .40, envMapIntensity: .25, emissiveIntensity: 0, transparent: true, alphaTest: .04 });
  badgeDecal.dispose();
  badge.name = 'M4 ambient-lit enamel steering roundel';
  badge.position.set(0, -.003, .048);
  wheel.add(badge);
  box(wheel, 'M4 lower carbon spoke bridge', [.049, .017, .014], [0, -.143, .013], wheelCarbon, .007);
  wheel.add(bmwM4ControlSurface('M4 inlaid lower spoke emblem', [.023, .009], [0, -.143, .021], 'm-badge', backlight));
  base.add(wheel);
  batchBMWM4Parts(wheel, 'M4 carbon steering structure', wheelCarbon);
  root.add(base);
  if (c.steeringColumnMountPosition) root.add(beam('M4 collapsible steering column',
    c.steeringColumnMountPosition, c.steeringWheelPosition, .033, soft));
  const spill = new T.PointLight(0xe3e9f3, 0, .68, 2);
  spill.name = 'M4 vent and open footwell light spill';
  spill.position.set(.035, .565, -.25);
  spill.userData.nightIntensity = c.interiorAmbientLighting!.footwellIntensity;
  spill.userData.dayIntensity = .004;
  root.add(spill);
  for (const [name, material] of [
    ['M4 fitted upper, lower and door trim', soft], ['M4 upholstered panels', leather],
    ['M4 molded carbon trim', graphite], ['M4 inset controls', black],
    ['M4 satin hardware', satin], ['M4 fabric lining', fabric], ['M4 floor and parcel trim', carpet],
    ['M4 control legends', backlight], ['M4 ambient vent and door ribbons', ambient],
  ] as const) batchBMWM4Parts(root, name, material);
  return { display, ambient, backlight, spill, presetKeys, consoleKeys: keys };
}

type Pair = readonly [number, number];
