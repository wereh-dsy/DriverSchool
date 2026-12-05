import * as THREE from 'three';
import { LI_I9_B_PILLAR_Z, LI_I9_COWL_Z, LI_I9_HEADER_Z, LI_I9_REAR_HEADER_Z, liI9Belt,
  liI9RailLowerEdge, liI9Side, liI9Top } from './LiI9BodyShape';
import { LI_I9_SCREEN } from './LiI9PanoramicDisplay';
import { surfaceGrid, surfaceLoft, surfaceRounded } from './SurfaceVehicleGeometry';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';
import type { VehicleVisualConfig, Vector3Tuple } from './VehicleVisualConfig';

const { lerp, smoothstep } = THREE.MathUtils;

function drawQuilt(context: CanvasRenderingContext2D): void {
  const extent = 512;
  context.fillStyle = '#faf9f6'; context.fillRect(0, 0, extent, extent);
  context.strokeStyle = '#c2bdb4'; context.lineWidth = 2;
  context.beginPath();
  for (let i = -512; i <= 1024; i += 104) {
    context.moveTo(i, 0); context.lineTo(i + 512, 512);
    context.moveTo(i, 0); context.lineTo(i - 512, 512);
  }
  context.stroke();
  context.fillStyle = '#858077';
  for (let y = 6; y < extent; y += 8) for (let x = 6; x < extent; x += 8)
    context.fillRect(x + (y % 16 === 6 ? 4 : 0), y, 1.9, 1.8);
}

function drawLiBadge(context: CanvasRenderingContext2D): void {
  if (typeof Path2D === 'undefined') return;
  // Li Auto's original mark, sourced from the public SVG held by Wikimedia Commons.
  const mark = new Path2D('M38.3666 .7364L43.2286 9.5741H28.2074L23.3684 .7364Z ' +
    'M24.1257 11.0241C22.4057 11.0241 20.617 10.8629 19.5162 9.9194C18.5987 9.206 18.0941 8.3774 17.5667 7.434' +
    'L13.9204 .8055H0C1.7223 3.96 3.9468 8.0679 5.1828 10.2876C6.6963 13.0494 8.141 15.6273 10.7783 17.5144' +
    'C13.357 19.44 16.4659 19.885 19.6076 19.885H31.9917L27.1299 11.0241Z ' +
    'M29.0105 11.0011L33.8725 19.8849H48.8707L43.9857 11.0011Z');
  context.save(); context.translate(8, 14); context.scale(4.9, 4.9);
  const face = context.createLinearGradient(0, 1, 0, 20);
  face.addColorStop(0, '#a4a6a3'); face.addColorStop(.62, '#838885'); face.addColorStop(1, '#616664');
  context.fillStyle = face; context.fill(mark);
  context.lineWidth = .38; context.strokeStyle = '#3b4141'; context.stroke(mark);
  context.restore();
}

/** The cabin borrows the exterior canopy datums and the cockpit's steering pivot. */
export function buildLiI9Cabin(root: THREE.Group, wheelBase: THREE.Group, wheelRotation: THREE.Group,
  config: VehicleVisualConfig, assets?: VehicleAssetRegistry): THREE.MeshStandardMaterial {
  const trim = (color: number, roughness = .84, metalness = .02) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
  const ivory = trim(config.body.interiorColor), upper = trim(0x535355, .87), leather = trim(0x393c3b),
    black = trim(0x171a1a, .63), floor = trim(0x252627, 1), headliner = trim(0x333638, .94),
    satin = trim(0xa4a39d, .34, .56);
  const ambient = trim(0x523e31, .55);
  ambient.emissive.set(config.interiorAmbientLighting?.color ?? 0xffd2a7);
  ambient.emissiveIntensity = 0;
  const quiltCanvas = assets?.canvas('li-i9/upholstery', 512, 512, drawQuilt) ?? document.createElement('canvas');
  if (!assets) {
    quiltCanvas.width = 512; quiltCanvas.height = 512;
    const context = quiltCanvas.getContext('2d');
    if (context) drawQuilt(context);
  }
  const quiltTexture = new THREE.CanvasTexture(quiltCanvas);
  quiltTexture.colorSpace = THREE.SRGBColorSpace;
  quiltTexture.anisotropy = 4;
  const quilt = trim(config.body.interiorColor, .94);
  quilt.map = quiltTexture;
  const grilleTileSize = 64, grilleBytes = new Uint8Array(grilleTileSize * grilleTileSize * 4);
  for (let y = 0; y < grilleTileSize; y++) for (let x = 0; x < grilleTileSize; x++) {
    const index = (y * grilleTileSize + x) * 4;
    const hole = Math.hypot(x % 8 - (y % 16 < 8 ? 2 : 5), y % 8 - 3) < 1.8;
    grilleBytes.set(hole ? [55, 55, 55, 255] : [181, 181, 181, 255], index);
  }
  const grilleTexture = new THREE.DataTexture(grilleBytes, grilleTileSize, grilleTileSize);
  grilleTexture.colorSpace = THREE.SRGBColorSpace;
  grilleTexture.wrapS = grilleTexture.wrapT = THREE.RepeatWrapping;
  grilleTexture.repeat.set(7, 5);
  grilleTexture.generateMipmaps = true;
  grilleTexture.minFilter = THREE.LinearMipmapLinearFilter;
  grilleTexture.magFilter = THREE.LinearFilter;
  grilleTexture.needsUpdate = true;
  const sound = trim(0x656767, .9);
  sound.map = grilleTexture;

  const panel = (name: string, size: Vector3Tuple, position: Vector3Tuple, material: THREE.Material, radius = .012) =>
    surfaceRounded('Li i9 ' + name, size, position, material, radius);
  const dash = surfaceLoft('Li i9 padded dashboard', [-.875, -.79, -.56, -.25, .10, .45, .73, .875].map(x => {
    const end = (Math.abs(x) / .875) ** 4;
    return { at: x, ring: [[1.075 - .037 * end, -1.32 + .24 * end], [1.071 - .014 * end, -.81 - .094 * end],
      [1.018 - .028 * end, -.586 - .135 * end], [.918, -.572 - .144 * end],
      [.878, -.729 - .094 * end], [.906, -1.135 + .16 * end]] as const };
  }), upper, 'x');
  const lowerDash = surfaceLoft('Li i9 glovebox and lower crash pad', [-.853, -.62, 0, .60, .853].map(x => {
    const end = (Math.abs(x) / .853) ** 4;
    return { at: x, ring: [[.927, -.578 - .14 * end], [.867, -.564 - .15 * end], [.760 + .028 * end, -.682 - .099 * end],
      [.740 + .028 * end, -.930 + .065 * end], [.877, -1.04 + .12 * end]] as const };
  }), leather, 'x');
  const [screenX, screenY, screenZ] = config.instrumentClusterTransform.position;
  const screenBottom = screenY - LI_I9_SCREEN.height / 2;
  const plinth = surfaceLoft('Li i9 flush panoramic screen saddle', [-.331, -.305, 0, .305, .331].map(x => ({
    at: screenX + x,
    ring: [[screenBottom + .055, screenZ - .103], [screenBottom + .019, screenZ - .008],
      [screenBottom - .022, screenZ + .006], [screenBottom - .052, screenZ - .031], [screenBottom - .053, screenZ - .091]] as const,
  })), upper, 'x');
  root.add(dash, lowerDash, plinth,
    panel('glovebox catch', [.102, .021, .010], [.557, .834, -.620], black, .009),
    panel('HUD projector recess', [.232, .063, .008], [-.423, 1.069, -.918], black, .024),
    panel('carpet and flat floor', [1.63, .050, 3.19], [0, .455, .586], floor, .023));
  const hudRecess = root.getObjectByName('Li i9 HUD projector recess')!;
  hudRecess.rotation.x = -Math.PI / 2;
  root.add(surfaceLoft('Li i9 carpeted footwell bulkhead', [-.832, -.62, 0, .62, .832].map(x => {
    const end = (Math.abs(x) / .832) ** 4;
    return { at: x, ring: [[.475, -.948 + .08 * end], [.547, -1.185 + .12 * end], [.770, -1.113 + .09 * end],
      [.835, -.916 + .09 * end], [.791, -.879 + .09 * end], [.512, -1.103 + .11 * end]] as const };
  }), floor, 'x'));
  const brake = panel('rubber brake pedal', [.078, .051, .013], [-.494, .583, -.965], black, .011);
  brake.rotation.x = -.37;
  const throttle = panel('rubber accelerator pedal', [.037, .094, .013], [-.346, .553, -.929], black, .009);
  throttle.rotation.x = -.56;
  root.add(brake, throttle);
  for (const [x, y, depth, width] of [[-.679, .969, -.645, .209], [.117, .912, -.525, .388], [.753, .968, -.660, .159]] as const) {
    root.add(panel('satin vent surround', [width, .036, .012], [x, y, depth], satin, .017),
      panel('inset air outlet', [width - .012, .026, .012], [x, y, depth + .005], black, .012),
      panel('horizontal vent vane', [width - .029, .004, .013], [x, y, depth + .011], upper, .002));
  }

  const cabinRoof = surfaceGrid('Li i9 bonded windshield header and headliner', 10, 26, (u, v) => {
    const [x, y, z] = liI9Top(lerp(LI_I9_HEADER_Z - .028, -.117, u), 2 * v - 1);
    return [x * .985, y - .032 - .009 * Math.sin(u * Math.PI), z];
  }, headliner);
  const divider = surfaceGrid('Li i9 panoramic crossmember', 3, 20, (u, v) => {
    const [x, y, z] = liI9Top(lerp(.755, .862, u), 2 * v - 1);
    return [x * .981, y - .027 - .010 * Math.sin(u * Math.PI), z];
  }, headliner);
  root.add(cabinRoof, divider);
  const mirror = config.centerMirrorTransform!;
  const [mx, my, mz] = mirror.position;
  const mirrorShell = panel('rear view mirror shell', [mirror.size[0] + .013, mirror.size[1] + .011, mirror.housingDepth],
    mirror.position, black, .019);
  root.add(mirrorShell,
    panel('overhead console', [.228, .029, .144], [0, 1.571, -.332], upper, .013),
    panel('mirror mount shroud', [.094, .103, .055], [mx, my + .054, mz - .025], black, .022));

  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left ' : 'right ';
    const lining = surfaceGrid(`Li i9 ${label}formed A-pillar to cant rail`, 53, 6, (u, v) => {
      const z = lerp(LI_I9_COWL_Z + .013, LI_I9_REAR_HEADER_Z, u);
      const lower = liI9RailLowerEdge(z);
      const [x, y] = liI9Side(side, z, lerp(lower, 1, v), -.009 - .026 * Math.sin(Math.PI * v));
      return [x, y - .013 * v, z];
    }, headliner);
    root.add(lining);
    for (const [near, far, width] of [[-.997, -1.042, .023], [LI_I9_B_PILLAR_Z, .148, .116], [1.277, 1.192, .059]] as const) {
      root.add(surfaceGrid(`Li i9 ${label}interior pillar return`, 10, 6, (u, v) => {
        const z = lerp(near, far, u) + width * (v - .5);
        return liI9Side(side, z, u * liI9RailLowerEdge(z), -.012 - .017 * Math.sin(Math.PI * v));
      }, headliner));
    }

    // The belt molding, light upper panel and lower pocket are swept across
    // each door's own shutlines. The door card's face rolls into the armrest.
    for (const [row, from, to] of [[1, -1.27, LI_I9_B_PILLAR_Z - .026], [2, LI_I9_B_PILLAR_Z + .018, 1.262],
      [3, 1.306, 2.26]] as const) {
      const depths = [from, lerp(from, to, .12), lerp(from, to, .45), lerp(from, to, .78), to];
      const card = (name: string, material: THREE.Material, ring: (sill: number, width: number, taper: number) => readonly (readonly [number, number])[]) =>
        surfaceLoft(`Li i9 ${label}row ${row} ${name}`, depths.map((z, i) => {
          const [sill, width] = liI9Belt(z);
          return { at: z, ring: ring(sill, width, i === 0 || i === depths.length - 1 ? .026 : 0).map(([x, y]) => [x * side, y] as const) };
        }), material);
      root.add(
        card('swept upper door rail', leather, (sill, width, taper) => [[width - .021, sill - .006], [width - .080, sill - .026],
          [width - .111 + taper, sill - .068], [width - .105 + taper, sill - .117], [width - .025, sill - .115]]),
        card('upholstered door insert', ivory, (sill, width, taper) => [[width - .028, sill - .108], [width - .109 + taper, sill - .113],
          [width - .141 + taper, sill - .189], [width - .086, sill - .293], [width - .026, sill - .303]]),
        card('lower door and pocket shell', floor, (sill, width, taper) => [[width - .029, sill - .29], [width - .087, sill - .286],
          [width - .155 + taper, sill - .367], [width - .121 + taper, .500], [width - .036, .484]]));
      root.add(surfaceGrid(`Li i9 ${label}row ${row} ambient door seam`, 10, 1, (u, v) => {
        const z = lerp(from + .064, to - .052, u), [sill, width] = liI9Belt(z);
        return [side * (width - .108), sill - .112 + .0025 * v, z];
      }, ambient));
      if (row === 3) continue;
      const armFront = from + .24, armRear = to - .065;
      root.add(surfaceLoft(`Li i9 ${label}row ${row} rising door armrest`, [armFront, lerp(armFront, armRear, .16),
        lerp(armFront, armRear, .58), armRear].map((z, index) => {
        const [, wx] = liI9Belt(z);
        const y = [.777, .766, .734, .719][index]!;
        const reach = index === 0 ? .135 : .207;
        return { at: z, ring: [[side * (wx - .097), y + .004], [side * (wx - reach + .019), y + .011],
          [side * (wx - reach), y - .012], [side * (wx - reach + .017), y - .063],
          [side * (wx - .077), y - .066]] as const };
      }), ivory));
      const speaker = panel(label + 'door lower speaker', [.180, .114, .008],
        [side * .797, .647, from + .316], sound, .027);
      speaker.rotation.y = -side * Math.PI / 2;
      const controls = panel(label + 'door pull and switch bezel', [.067, .186, .012],
        [side * .766, .764, armFront + .159], black, .016);
      controls.rotation.x = -Math.PI / 2 + .052;
      const windowKey = panel(label + 'window rocker', [.026, .027, .008], [side * .758, .773, armFront + .194], satin, .005);
      windowKey.rotation.x = -Math.PI / 2 + .05;
      const release = panel(label + 'electronic door release', [.047, .029, .008], [side * .716, .729, armFront + .288], black, .008);
      release.rotation.y = -side * Math.PI / 2;
      root.add(speaker, controls, windowKey, release);
    }
  }

  root.add(surfaceLoft('Li i9 tapered floating centre island', [
    [-.537, .135, .704], [-.42, .160, .764], [-.14, .180, .773], [.32, .182, .748], [.63, .166, .737], [.80, .137, .692],
  ].map(([z, w, y]) => ({ at: z!, ring: [[-w!, y! - .04], [-w! + .015, y!], [w! - .015, y!],
    [w!, y! - .04], [w! * .78, .607], [w! * .68, .563], [-w! * .68, .563], [-w! * .78, .607]] as const })), ivory));
  const islandPanel = (name: string, w: number, length: number, y: number, z: number, material: THREE.Material) => {
    const mesh = panel(name, [w, length, .008], [0, y, z], material, .021);
    mesh.rotation.x = -Math.PI / 2;
    root.add(mesh);
    return mesh;
  };
  islandPanel('sliding console cover', .268, .109, .767, -.370, black);
  const chargeTray = islandPanel('dual wireless charging well', .291, .217, .775, -.151, black);
  chargeTray.add(surfaceRounded('Twin pad divider', [.003, .173, .002], [0, 0, .0045], satin, .0015));
  islandPanel('double-opening armrest seam', .292, .297, .772, .156, leather);
  for (const side of [-1, 1]) {
    const lid = islandPanel('padded armrest lid', .137, .279, .780, .156, ivory);
    lid.position.x = side * .072;
  }
  islandPanel('twin cup holder recess', .278, .135, .749, .405, black);
  for (const side of [-1, 1]) {
    const cup = new THREE.Mesh(new THREE.TorusGeometry(.048, .004, 6, 28), satin);
    cup.name = 'Li i9 inset cup holder rim'; cup.rotation.x = -Math.PI / 2;
    cup.position.set(side * .066, .752, .405); root.add(cup);
  }

  wheelBase.name = 'Steering assembly';
  wheelBase.position.set(...config.steeringWheelPosition);
  wheelBase.rotation.set(...config.steeringWheelRotation);
  wheelRotation.name = 'Li i9 animated two-spoke steering wheel';
  const steeringColumn = panel('steering column cover', [.111, .088, .212], [0, -.033, -.099], black, .026);
  wheelBase.add(steeringColumn, wheelRotation);
  root.add(wheelBase);
  const rim = (u: number, v: number): Vector3Tuple => {
    const angle = u * Math.PI * 2, cross = v * Math.PI * 2;
    const x = .158 * Math.cos(angle), y = .154 * Math.sin(angle);
    const lower = smoothstep(-y, .099, .151);
    return [x + Math.cos(angle) * .016 * Math.cos(cross), lerp(y, -.132, lower) +
      Math.sin(angle) * .017 * Math.cos(cross), .0168 * Math.sin(cross)];
  };
  wheelRotation.add(surfaceGrid('Li i9 ivory front leather rim', 52, 5, (u, v) => rim(u, v / 2), ivory),
    surfaceGrid('Li i9 dark back leather rim', 52, 5, (u, v) => rim(u, .5 + v / 2), leather),
    panel('wheel hub dark surround', [.157, .137, .036], [0, .000, .007], black, .037),
    panel('wheel padded square hub', [.145, .125, .020], [0, .004, .027], ivory, .031));
  for (const side of [-1, 1]) {
    const spoke = surfaceLoft('Li i9 sculpted wheel spoke', [
      { at: side * .063, ring: [[.023, -.012], [.021, .014], [-.044, .019], [-.056, -.011]] },
      { at: side * .119, ring: [[.015, -.009], [.017, .016], [-.035, .019], [-.046, -.010]] },
      { at: side * .153, ring: [[.000, -.010], [.012, .008], [-.025, .012], [-.032, -.009]] },
    ], ivory, 'x');
    wheelRotation.add(spoke,
      panel('wheel switch satin surround', [.051, .040, .010], [side * .110, -.010, .018], satin, .011),
      panel('wheel switch pod', [.044, .033, .007], [side * .110, -.010, .024], ivory, .009));
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(.007, .007, .018, 10), black);
    roller.name = 'Li i9 steering roller'; roller.rotation.z = Math.PI / 2;
    roller.position.set(side * .110, -.010, .031); wheelRotation.add(roller);
  }
  const badgeCanvas = assets?.canvas('li-i9/steering-badge', 256, 128, drawLiBadge) ?? document.createElement('canvas');
  if (!assets) {
    badgeCanvas.width = 256; badgeCanvas.height = 128;
    const context = badgeCanvas.getContext('2d');
    if (context) drawLiBadge(context);
  }
  const badgeTexture = new THREE.CanvasTexture(badgeCanvas);
  badgeTexture.colorSpace = THREE.SRGBColorSpace;
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(.038, .019),
    new THREE.MeshStandardMaterial({ map: badgeTexture, roughness: .44, metalness: .16, alphaTest: .22 }));
  badge.name = 'Li i9 steering hub Li emblem'; badge.position.set(0, .010, .0382);
  wheelRotation.add(badge);
  const selector = panel('right column gear selector', [.094, .023, .025], [.125, -.019, -.095], black, .008);
  selector.rotation.z = -.12;
  wheelBase.add(selector);

  const seats = new THREE.Group(); seats.name = 'Li i9 2+2+2 seating';
  for (const [row, centreZ, cushionY] of [[1, .365, .715], [2, 1.187, .688], [3, 1.901, .665]] as const) {
    for (const side of [-1, 1]) {
      const x = side * Math.abs(config.driverEyePosition[0]);
      const radius = row === 3 ? .196 : .222;
      const cushionWidth = radius * 2;
      const group = new THREE.Group();
      group.name = `Li i9 ${side < 0 ? 'left' : 'right'} row ${row} seat`;
      const cushion = panel('seat cushion', [cushionWidth, .125, row === 1 ? .48 : .42], [x, cushionY, centreZ], ivory, .048);
      const seatBack = panel('seat back', [cushionWidth - .01, row === 3 ? .44 : .50, .115],
        [x, cushionY + .285, centreZ + .196], ivory, .046);
      seatBack.rotation.x = .15;
      group.add(cushion, seatBack, panel('seat headrest', [.243, .147, .102],
        [x, cushionY + (row === 3 ? .565 : .619), centreZ + .245], ivory, .047));
      group.add(surfaceGrid('Li i9 quilted cushion insert', 7, 8, (u, v) => {
        const across = 2 * v - 1, length = 2 * u - 1;
        return [x + across * radius * (.71 - .09 * length ** 4), cushionY + .064 + .016 * (1 - across ** 4) * (1 - length ** 4),
          centreZ + length * (row === 1 ? .205 : .179)];
      }, quilt));
      const backInsert = surfaceGrid('Li i9 quilted back insert', 8, 8, (u, v) => {
        const across = 2 * v - 1;
        return [radius * (.69 + .07 * Math.sin(u * Math.PI)) * across,
          lerp(-.195, row === 3 ? .171 : .21, u), -.059 - .013 * (1 - across ** 4) * Math.sin(u * Math.PI)];
      }, quilt);
      seatBack.add(backInsert);
      if (row === 2) group.add(panel('second row inner armrest', [.063, .052, .267],
        [x - side * .226, cushionY + .196, centreZ + .041], ivory, .019));
      seats.add(group);
    }
  }
  root.add(seats);
  return ambient;
}
