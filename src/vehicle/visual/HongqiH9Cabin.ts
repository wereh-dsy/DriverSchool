import * as T from 'three';
import { beam, mesh, path, upholstered } from './BMW530Geometry';
import { surfaceGrid, surfaceLoft, surfaceRounded } from './SurfaceVehicleGeometry';
import { buildH9CanopyLining, createH9Canopy, h9BeltHeight } from './HongqiH9Canopy';
import { h9CabinTrimTexture, h9TrimUV } from './HongqiH9CabinTrim';
import { HongqiH9CenterDisplay } from './HongqiH9CenterDisplay';
import type { Vector3Tuple as P, VehicleVisualConfig } from './VehicleVisualConfig';

export function buildHongqiH9Cabin(root: T.Group, config: VehicleVisualConfig,
  steeringBase: T.Group, steeringWheel: T.Group, selector: T.Group) {
  const leather = new T.MeshStandardMaterial({ color: config.body.interiorColor, roughness: .78, side: T.DoubleSide });
  const dash = new T.MeshStandardMaterial({ color: 0x17181b, roughness: .83, side: T.DoubleSide });
  const carpet = new T.MeshStandardMaterial({ color: 0x151518, roughness: .98 });
  const lining = new T.MeshStandardMaterial({ color: 0x999491, roughness: .91, side: T.DoubleSide });
  const metal = new T.MeshStandardMaterial({ color: 0x969da3, metalness: .77, roughness: .38, side: T.DoubleSide });
  const bright = new T.MeshStandardMaterial({ color: 0xafacaa, roughness: .72, side: T.DoubleSide });
  const ambient = new T.MeshStandardMaterial({ color: 0x382c48, emissive: config.interiorAmbientLighting!.color,
    emissiveIntensity: 0, roughness: .51, toneMapped: false, side: T.DoubleSide });
  const piano = new T.MeshPhysicalMaterial({ color: 0x121319, metalness: .33, roughness: .21, clearcoat: .65, side: T.DoubleSide });
  const crimson = new T.MeshStandardMaterial({ color: 0x9d172c, metalness: .26, roughness: .35 });
  const atlas = h9CabinTrimTexture();
  const brushed = new T.MeshStandardMaterial({ color: 0xb2b4ba, map: atlas, roughness: .48, metalness: .55, side: T.DoubleSide });
  const perforation = new T.MeshStandardMaterial({ color: 0x57595f, map: atlas, roughness: .78, side: T.DoubleSide });
  const keys = new T.MeshStandardMaterial({ color: 0xc6c9cd, map: atlas, emissive: 0xe3efff,
    emissiveMap: atlas, emissiveIntensity: 0, roughness: .35, side: T.DoubleSide });
  const mix = T.MathUtils.lerp;

  const box = (name: string, size: P, at: P, material: T.Material, parent = root) => {
    const part = mesh(name, new T.BoxGeometry(...size), material);
    part.position.set(...at); parent.add(part); return part;
  };
  const rounded = (name: string, size: P, at: P, material: T.Material, radius = .023, parent = root) => {
    const part = surfaceRounded(name, size, at, material, radius, 4);
    parent.add(part); return part;
  };
  const floorY = .247, driverX = config.driverEyePosition[0];
  box('H9 fitted black carpet', [1.686, .047, 2.74], [0, floorY, .410], carpet);
  box('H9 closed footwell firewall', [1.67, .58, .035], [0, .515, -.917], carpet);
  box('H9 closed rear parcel shelf', [1.57, .171, .43], [0, .811, 1.675], carpet);

  const dashSection = (width: number, top: number, lower: number) => [
    [-width, lower + .034], [-width, top - .052], [-width * .89, top - .021],
    [-width * .51, top + .013], [0, top], [width * .57, top - .018], [width, top - .052],
    [width, lower + .037], [width * .76, lower], [-width * .77, lower],
  ] as const;
  root.add(surfaceLoft('H9 curved soft-touch dashboard', [
    { at: -.98, ring: dashSection(.824, .918, .695) }, { at: -.835, ring: dashSection(.840, .925, .683) },
    { at: -.687, ring: dashSection(.842, .911, .675) }, { at: -.610, ring: dashSection(.827, .881, .675) },
  ], dash));
  root.add(surfaceGrid('H9 sealed instrument cowl', 7, 22, (u, v) => {
    const a = v * 2 - 1;
    return [a * T.MathUtils.lerp(.897, .824, u),
      T.MathUtils.lerp(.955 - .030 * a * a, .913 - .042 * a * a, u),
      T.MathUtils.lerp(-.983 + .026 * a * a, -.833, u)];
  }, dash));
  const panel = (u: number, v: number): P => {
    const y = mix(.851, 1.014, u) - .010 * (2 * v - 1) ** 2;
    const x = mix(mix(-.768, -.712, u), mix(.320, .266, u), v);
    return [x, y, -.628 - .196 * (y - .941) - .007 * (2 * v - 1) ** 4];
  };
  root.add(surfaceGrid('H9 curved shared black display fascia', 9, 24, panel, piano));
  for (const at of [0, 1]) root.add(surfaceGrid('H9 polished display end chamfer', 12, 4, (u, v) => {
    const [x, y, z] = panel(u, at === 0 ? v * .012 : 1 - v * .012);
    return [x, y, z + .003 + .002 * Math.sin(Math.PI * v)];
  }, metal));
  const cap = surfaceGrid('H9 fine vertically brushed passenger trim', 9, 24, (u, v) => {
    const x = mix(mix(.320, .266, u), .834, v);
    const top = mix(.997, .920, T.MathUtils.smoothstep(v, .28, 1));
    return [x, mix(.842, top, u), mix(-.606, -.664, u) + .009 * Math.sin(v * Math.PI)];
  }, brushed);
  h9TrimUV(cap.geometry, 'brush'); root.add(cap);
  rounded('H9 fitted passenger glovebox lid', [.537, .133, .018], [.482, .715, -.595], dash, .041);
  rounded('H9 recessed glovebox latch', [.094, .018, .013], [.482, .751, -.581], metal, .007);

  const centerDisplay = new HongqiH9CenterDisplay();
  centerDisplay.screen.position.set(.083, .939, -.612); centerDisplay.screen.rotation.x = -.197;
  root.add(centerDisplay.screen);

  const ledge = (x: number, v: number) => {
    const wave = .023 * T.MathUtils.smoothstep(x, .23, .41) + .019 * (1 - T.MathUtils.smoothstep(x, -.65, -.46));
    const y = .771 + wave + .059 * v;
    return [x, y, -.579 - .031 * v + .009 * (1 - (x / .84) ** 2)] as P;
  };
  root.add(surfaceGrid('H9 full-width sculpted vent ledge', 34, 5, (u, v) => ledge(mix(-.83, .83, u), v), piano),
    surfaceGrid('H9 bright edge over the recessed vent slot', 34, 2, (u, v) => {
      const [x, y, z] = ledge(mix(-.83, .83, u), mix(.79, .85, v)); return [x, y, z + .0035];
    }, metal), surfaceGrid('H9 indirect blue cabin light under vent edge', 34, 2, (u, v) => {
      const [x, y, z] = ledge(mix(-.827, .827, u), mix(.23, .30, v)); return [x, y, z + .003];
    }, ambient));
  for (const [left, right] of [[-.79, -.569], [-.203, .230], [.430, .800]] as const) {
    const vent = surfaceGrid('H9 flush horizontal vent blades', 18, 3, (u, v) => {
      const [x, y, z] = ledge(mix(left, right, u), mix(.49, .62, v)); return [x, y, z + .005];
    }, metal);
    root.add(vent);
    const [x, y, z] = ledge((left + right) / 2, .58);
    rounded('H9 vent control tab', [.036, .009, .014], [x, y, z + .009], piano, .004);
  }

  const consoleSection = (w: number, y: number) => [[-w, .29], [-w, y - .034], [-w + .027, y],
    [w - .027, y], [w, y - .034], [w, .29]] as const;
  root.add(surfaceLoft('H9 rising full-length center tunnel', [
    { at: -.665, ring: consoleSection(.195, .755) }, { at: -.459, ring: consoleSection(.175, .701) },
    { at: -.166, ring: consoleSection(.171, .594) }, { at: .358, ring: consoleSection(.161, .581) },
    { at: .810, ring: consoleSection(.133, .569) },
  ], leather));
  const climateFrame = rounded('H9 metallic surround for slim climate keys', [.501, .027, .015], [.033, .835, -.599], metal, .012);
  climateFrame.rotation.x = -.39;
  const climate = mesh('H9 labeled climate and hazard keys', new T.PlaneGeometry(.483, .022), keys);
  climate.position.set(.033, .835, -.589); climate.rotation.x = -.39;
  h9TrimUV(climate.geometry, 'climate'); root.add(climate);
  const storage = rounded('H9 satin center console switch surround', [.273, .014, .450], [0, .598, .083], metal, .006);
  storage.rotation.x = .024;
  rounded('H9 gloss center console inset', [.250, .013, .421], [0, .605, .087], piano, .006);
  rounded('H9 console armrest', [.266, .093, .443], [0, .619, .552], leather, .043);
  rounded('H9 red hairline on stitched armrest', [.003, .0016, .290], [0, .666, .550], crimson, .001);
  for (const x of [-.103, .103]) root.add(path('H9 armrest contrast stitching', [[x, .658, .365], [x, .666, .428],
    [x, .666, .680], [x, .658, .753]], .0008, bright));
  for (const sign of [-1, 1]) {
    root.add(path('H9 center tunnel indirect lighting', [[sign * .169, .684, -.452], [sign * .168, .606, -.174],
      [sign * .157, .584, .150], [sign * .143, .575, .603]], .0019, ambient));
  }
  const puck = mesh('H9 rotary drive-mode dial', new T.CylinderGeometry(.027, .027, .020, 28), metal);
  puck.position.set(.064, .625, .124); root.add(puck);
  for (const z of [.185, .220]) rounded('H9 console function key', [.043, .005, .022], [.064, .618, z], dash, .002);
  selector.name = 'H9 electronic gear selector'; selector.position.set(...config.gearLeverPosition);
  selector.rotation.set(...config.gearLeverRotation); root.add(selector);
  rounded('H9 shifter satin plinth', [.091, .011, .139], [0, .004, 0], metal, .005, selector);
  rounded('H9 short electronic shifter body', [.058, .063, .053], [0, .042, .003], piano, .013, selector);
  rounded('H9 brushed outline of flattened gear grip', [.077, .025, .065], [0, .072, .003], metal, .012, selector);
  rounded('H9 soft dark cap of flattened gear grip', [.065, .014, .057], [0, .086, .002], leather, .009, selector);
  box('H9 P button in selector', [.021, .004, .019], [0, .094, .005], piano, selector);

  steeringBase.name = 'H9 steering column assembly';
  steeringBase.position.set(...config.steeringWheelPosition); steeringBase.rotation.set(...config.steeringWheelRotation);
  steeringWheel.name = 'H9 multifunction three-spoke wheel'; root.add(steeringBase);
  steeringBase.add(steeringWheel);
  root.add(beam('H9 steering column', config.steeringWheelPosition, config.steeringColumnMountPosition!, .032, dash));
  const rim = new T.TorusGeometry(config.steeringWheelRadius, config.steeringWheelRimTubeRadius, 10, 64);
  const rimPositions = rim.getAttribute('position');
  for (let i = 0; i < rimPositions.count; i++) {
    const x = rimPositions.getX(i), y = rimPositions.getY(i);
    rimPositions.setXYZ(i, x * 1.015, y + .009 * T.MathUtils.smoothstep(-y, .107, .184), rimPositions.getZ(i));
  }
  rim.computeVertexNormals(); h9TrimUV(rim, 'perforation');
  steeringWheel.add(mesh('H9 subtly flattened leather rim with perforated grip', rim, perforation));
  const hub = mesh('H9 circular padded airbag hub', new T.CylinderGeometry(.074, .082, .038, 40).rotateX(Math.PI / 2), leather);
  hub.position.z = .018; steeringWheel.add(hub);
  const hubRing = mesh('H9 satin circular hub border', new T.TorusGeometry(.0655, .0024, 6, 44), metal);
  hubRing.position.z = .038; steeringWheel.add(hubRing);
  const shield = new T.Shape();
  shield.moveTo(-.013, .030); shield.quadraticCurveTo(0, .035, .013, .030);
  shield.lineTo(.010, -.007); shield.quadraticCurveTo(.008, -.023, 0, -.027);
  shield.quadraticCurveTo(-.009, -.023, -.010, -.007); shield.closePath();
  const surround = mesh('H9 shield emblem satin frame', new T.ShapeGeometry(shield, 7), metal);
  surround.position.z = .039; steeringWheel.add(surround);
  const enamel = mesh('H9 shield emblem red enamel', new T.ShapeGeometry(shield, 7), crimson);
  enamel.position.set(0, .001, .040); enamel.scale.set(.72, .81, 1); steeringWheel.add(enamel);
  box('H9 center line within shield emblem', [.0014, .044, .001], [0, .002, .041], metal, steeringWheel);

  for (const sign of [-1, 1]) {
    const wing = surfaceGrid('H9 flowing satin multifunction spoke', 12, 6, (u, v) => {
      const x = sign * mix(.049, .158, u), width = .025 + .005 * Math.sin(Math.PI * u);
      const y = -.002 - .013 * u + (2 * v - 1) * width;
      return [x, y, .018 - .012 * u + .011 * Math.sin(Math.PI * v)];
    }, metal);
    steeringWheel.add(wing);
    const pad = mesh('H9 multifunction key legends', new T.PlaneGeometry(.079, .046), keys);
    pad.position.set(sign * .110, -.008, .024); pad.rotation.z = sign * -.11;
    h9TrimUV(pad.geometry, sign < 0 ? 'leftKeys' : 'rightKeys'); steeringWheel.add(pad);
    const roller = mesh('H9 satin multifunction knurled roller', new T.CylinderGeometry(.0062, .0062, .017, 12).rotateZ(Math.PI / 2), metal);
    roller.position.set(sign * .111, -.021, .026); steeringWheel.add(roller);
  }
  const lowerSpoke = new T.Shape();
  lowerSpoke.moveTo(-.092, -.024); lowerSpoke.quadraticCurveTo(-.065, -.098, -.036, -.156);
  lowerSpoke.quadraticCurveTo(0, -.174, .036, -.156); lowerSpoke.quadraticCurveTo(.065, -.098, .092, -.024);
  lowerSpoke.lineTo(.077, -.021); lowerSpoke.quadraticCurveTo(.046, -.101, .028, -.141);
  lowerSpoke.quadraticCurveTo(0, -.154, -.028, -.141); lowerSpoke.quadraticCurveTo(-.046, -.101, -.077, -.021); lowerSpoke.closePath();
  const lower = mesh('H9 formed open U lower satin spoke', new T.ExtrudeGeometry(lowerSpoke,
    { depth: .012, bevelEnabled: true, bevelSegments: 1, bevelSize: .002, bevelThickness: .002, curveSegments: 9 }), metal);
  steeringWheel.add(lower);
  rounded('H9 set-back dark lower spoke insert', [.059, .065, .013], [0, -.102, -.010], piano, .023, steeringWheel);

  for (const sign of [-1, 1]) {
    const x = sign * .407;
    root.add(surfaceGrid('H9 closed tapered inner rocker and carpet return', 22, 6, (u, v) => {
      const z = mix(-.957, 1.777, u);
      const taper = Math.sin(Math.PI * u) ** .6;
      return [sign * mix(.806 - .011 * (1 - taper), .879 - .020 * (1 - taper), v),
        mix(floorY + .005, .313 + .013 * taper, v) + .011 * Math.sin(Math.PI * v), z];
    }, dash));
    root.add(upholstered('H9 front seat leather cushion', [.534, .141, .562], [x, .450, .317], leather),
      upholstered('H9 rear outboard leather cushion', [.555, .151, .485], [x, .444, 1.199], leather));
    const back = upholstered('H9 upholstered front seatback', [.501, .546, .187], [x, .750, .568], leather, .59);
    back.rotation.x = .16; root.add(back);
    const rearBack = upholstered('H9 rear outboard backrest', [.526, .526, .172], [x, .722, 1.448], leather, .56);
    rearBack.rotation.x = .23; root.add(rearBack);
    root.add(upholstered('H9 front winged headrest', [.256, .178, .128], [x, 1.102, .633], leather),
      upholstered('H9 rear outboard headrest', [.223, .155, .121], [x, 1.038, 1.539], leather));
    for (const offset of [-.170, .170]) root.add(path('H9 contrast seatback stitching',
      [[x + offset, .545, .475], [x + offset, .733, .473], [x + offset, .910, .510]], .0012, bright));
    for (const [start, end, front] of [[-.922, .296, true], [.304, 1.462, false]] as const) {
      const door = (along: number, level: number, inset = 0): P => {
        const z = mix(start, end, along) + .033 * Math.sin(Math.PI * level) * (along - .5);
        const y = mix(.288 + .042 * (along - .51) ** 2, h9BeltHeight(config, z) - .020, level);
        const sculpt = Math.sin(Math.PI * along) ** .7;
        const pull = .065 * Math.exp(-((level - .56) ** 2) / .014) * sculpt;
        const lower = .028 * Math.exp(-((level - .19) ** 2) / .024) * sculpt;
        return [sign * (.864 - pull - lower - .025 * level - inset), y, z];
      };
      root.add(surfaceGrid(front ? 'H9 shaped front door trim shell' : 'H9 shaped rear door trim shell', 29, 12,
        (u, v) => door(u, v), leather));
      const insert = surfaceGrid('H9 fluted door inlay with tapered edges', 9, 25, (u, v) => {
        const along = mix(.035, .962, v), taper = Math.sin(Math.PI * v) ** .44;
        return door(along, mix(.858 - .172 * taper, .901 + .028 * taper, u), .008);
      }, brushed);
      h9TrimUV(insert.geometry, 'brush'); root.add(insert);
      root.add(surfaceGrid('H9 sweeping door satin divide', 26, 2, (u, v) => {
        return door(mix(.022, .973, u), .838 - .163 * Math.sin(Math.PI * u) ** .6 + .010 * v, .010);
      }, metal), surfaceGrid('H9 recessed illuminant strip in door', 26, 2, (u, v) => {
        return door(mix(.029, .962, u), .825 - .164 * Math.sin(Math.PI * u) ** .6 + .0035 * v, .012);
      }, ambient));
      const rest = surfaceGrid('H9 integrated curved armrest and pocket lip', 22, 8, (u, v) => {
        const [x, y, z] = door(mix(.155, .894, u), .522 + .170 * v, .016 + .057 * Math.sin(Math.PI * u) ** .73 * Math.sin(Math.PI * v));
        return [x, y - .019 * Math.sin(Math.PI * u), z];
      }, dash);
      root.add(rest);
      const at = door(.22, .839, .017);
      const handle = rounded('H9 satin trapezoid door-release frame', [.113, .049, .019], at, metal, .018);
      handle.rotation.y = -sign * Math.PI / 2;
      const pocket = rounded('H9 dark recessed door-release pocket', [.083, .032, .011],
        [at[0] - sign * .012, at[1], at[2]], piano, .013);
      pocket.rotation.y = handle.rotation.y;
      const controls = mesh('H9 door window and mirror switchbank', new T.PlaneGeometry(front ? .126 : .048, .048), keys);
      const p = door(front ? .354 : .48, .613, .067);
      controls.position.set(p[0], p[1] + .010, p[2]); controls.rotation.set(-Math.PI / 2, 0, Math.PI / 2 * sign);
      h9TrimUV(controls.geometry, 'doorKeys'); root.add(controls);
      const speaker = mesh('H9 perforated lower door speaker', new T.CircleGeometry(.062, 22), perforation);
      speaker.position.set(...door(.19, .352, .010)); speaker.rotation.y = -sign * Math.PI / 2;
      h9TrimUV(speaker.geometry, 'perforation'); root.add(speaker);
    }
  }
  root.add(upholstered('H9 five-seat center cushion', [.365, .135, .464], [0, .451, 1.199], leather),
    upholstered('H9 five-seat center backrest', [.373, .500, .148], [0, .724, 1.450], leather),
    upholstered('H9 center headrest', [.180, .121, .093], [0, .998, 1.534], leather));
  buildH9CanopyLining(root, config, lining, dash);
  const [cx, cy, cz] = createH9Canopy(config).span(.336, 0);
  rounded('H9 blended overhead light and roof control', [.198, .025, .090], [cx, cy - .043, cz - .017], dash, .014);
  const mirror = config.centerMirrorTransform!;
  const housing = rounded('H9 center mirror housing', [mirror.size[0] + .012, mirror.size[1] + .010, mirror.housingDepth], mirror.position, dash);
  housing.rotation.set(...mirror.rotation);
  root.add(beam('H9 inset center mirror mount', [0, cy - .043, cz - .039],
    [mirror.position[0], mirror.position[1] + .015, mirror.position[2] - .019], .009, dash));
  for (const [name, width, height, x, y] of [
    ['footrest', .064, .142, driverX - .179, .367], ['brake', .093, .048, driverX - .019, .380],
    ['accelerator', .038, .120, driverX + .101, .345],
  ] as const) {
    const pedal = rounded(`H9 ${name} pedal`, [width, height, .011], [x, y, -.862], name === 'footrest' ? dash : metal, .005);
    pedal.rotation.x = -.48;
  }
  return { ambient, keys, centerDisplay };
}
