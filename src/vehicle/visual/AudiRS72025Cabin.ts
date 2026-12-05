import * as T from 'three';
import { beam, mesh, path } from './BMW530Geometry';
import { rs7Grain, rs7ControlAtlas, rs7ClimateArtwork, rs7AmbientFalloff } from './AudiRS72025CabinMaterials';
import { surfaceGrid, surfaceLoft, surfaceRounded } from './SurfaceVehicleGeometry';
import { batchRS7Parts, rs7Rings } from './AudiRS72025Exterior';
import { rs7CanopyPoint, rs7InnerPillar, rs7WindshieldBase, rs7SideWindowPoint, rs7InteriorRail } from './AudiRS72025Canopy';
import type { VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

function rs7Upholstered(name: string, size: P, position: P, material: T.Material): T.Mesh {
  const g = new T.SphereGeometry(1, 18, 10), p = g.getAttribute('position'), n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const unit = [p.getX(i), p.getY(i), p.getZ(i)], normal = new T.Vector3();
    p.setXYZ(i, ...unit.map((v, a) => Math.sign(v) * Math.abs(v) ** .55 * size[a]! / 2) as [number, number, number]);
    normal.set(...unit.map((v, a) => Math.sign(v) * Math.abs(v) ** 1.45 / size[a]!) as [number, number, number]).normalize();
    n.setXYZ(i, normal.x, normal.y, normal.z);
  }
  const m = mesh(name, g, material); m.position.set(...position); return m;
}

/** Authored C8 twin-touchscreen RS 7 performance cabin. Screens borrow the existing shared display services. */
export function buildAudiRS72025Cabin(root: T.Group, c: VehicleVisualConfig,
  steeringBase: T.Group, steeringWheel: T.Group, selector: T.Group) {
  const leather = new T.MeshPhysicalMaterial({ sheen: .20, sheenColor: 0x45474e, sheenRoughness: .78, specularIntensity: .32, color: c.body.interiorColor, bumpMap: rs7Grain(), bumpScale: .00065, roughness: .68, side: T.DoubleSide });
  const suede = new T.MeshPhysicalMaterial({ sheen: .68, sheenColor: 0x52504c, sheenRoughness: .86, specularIntensity: .18, color: 0x161617, bumpMap: rs7Grain(true), bumpScale: .0010, roughness: .93, side: T.DoubleSide });
  leather.map = leather.roughnessMap = leather.bumpMap;
  suede.map = suede.roughnessMap = suede.bumpMap;
  const soft = new T.MeshStandardMaterial({ color: 0x0b0d10, roughness: .92, side: T.DoubleSide });
  const satin = new T.MeshStandardMaterial({ color: 0x8a9097, metalness: .90, roughness: .26, side: T.DoubleSide });
  const piano = new T.MeshPhysicalMaterial({ color: 0x060709, metalness: .08, roughness: .13, clearcoat: .88, envMapIntensity: .68, specularIntensity: .88, side: T.DoubleSide });
  const stitch = new T.MeshStandardMaterial({ color: 0x62676f, roughness: .88 });
  const ambient = new T.MeshStandardMaterial({ color: 0x293247, emissive: c.interiorAmbientLighting!.color,
    emissiveIntensity: 0, roughness: .55, toneMapped: false, side: T.DoubleSide });
  const controls = rs7ControlAtlas(), backlight = controls.backlight;

  // Authentic Audi Carbon Twill Structure weave texture.
  const carbonCanvas = document.createElement('canvas'); carbonCanvas.width = carbonCanvas.height = 512;
  const cc = carbonCanvas.getContext('2d')!; cc.fillStyle = '#0e1318'; cc.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 16) for (let x = 0; x < 512; x += 16) {
    const vertical = (Math.floor(x / 16) + Math.floor(y / 16)) % 4 < 2;
    const g = cc.createLinearGradient(x, y, vertical ? x + 15 : x, vertical ? y : y + 15);
    g.addColorStop(0, '#0e1318'); g.addColorStop(.4, vertical ? '#323c46' : '#24313d');
    g.addColorStop(.65, vertical ? '#242d36' : '#192530'); g.addColorStop(1, '#0a0f14');
    cc.fillStyle = g; cc.fillRect(x, y, 15, 15); cc.strokeStyle = vertical ? '#3e4a56' : '#2d3e4f'; cc.lineWidth = .7;
    for (let i = 3; i < 15; i += 3) { cc.beginPath(); cc.moveTo(x + (vertical ? i : 0), y + (vertical ? 0 : i)); cc.lineTo(x + (vertical ? i : 15), y + (vertical ? 15 : i)); cc.stroke(); }
  }
  const carbonTexture = new T.CanvasTexture(carbonCanvas); carbonTexture.colorSpace = T.SRGBColorSpace;
  carbonTexture.wrapS = carbonTexture.wrapT = T.RepeatWrapping; carbonTexture.repeat.set(6, 2);
  const carbon = new T.MeshPhysicalMaterial({ color: 0x7a8088, map: carbonTexture, metalness: .32, roughness: .32, clearcoat: .45, side: T.DoubleSide });

  const box = (name: string, size: P, at: P, material: T.Material, parent = root, radius = .012) => {
    const part = surfaceRounded(name, size, at, material, radius, 3); parent.add(part); return part;
  };
  const line = (name: string, points: P[], radius: number, material: T.Material, parent = root) => {
    const part = path(name, points, radius, material); parent.add(part); return part;
  };
  const label = (name: string, text: string, size: readonly [number, number], at: P, parent = root) => controls.label(name, text, size, at, parent);

  // Floor carpet, firewall & rear cargo cover.
  box('RS7 fitted black carpet', [1.69, .035, 2.72], [0, .235, .36], soft);
  box('RS7 closed firewall', [1.69, .58, .035], [0, .52, -.95], soft);
  box('RS7 rear luggage cover', [1.56, .045, .44], [0, .81, 1.82], soft);

  // Sculpted continuous upper stitched leather dashboard & low-profile instrument cowl hood.
  root.add(surfaceLoft('RS7 continuous dashboard and sculpted instrument hood', Array.from({ length: 25 }, (_, i) => {
    const x = -.84 + i * 1.68 / 24, hump = Math.exp(-(((x + .405) / .228) ** 4)), top = .888 + .130 * hump;
    return { at: x, ring: [[.62, -.95], [.900, -.95], [top, -.682], [top - .007, -.636], [.846 + .018 * hump, -.602], [.798, -.502], [.58, -.55], [.57, -.88]] };
  }), leather, 'x'));
  // Fine contrast stitching tracing the upper dashboard brow & instrument hood edge.
  line('RS7 upper dashboard contrast stitching', Array.from({ length: 28 }, (_, i) => {
    const x = -.81 + i * 1.62 / 27, hump = Math.exp(-(((x + .405) / .228) ** 4));
    return [x, .886 + .126 * hump, -.630] as P;
  }), .0009, stitch);

  root.add(surfaceLoft('RS7 sealed inner windshield cowl', Array.from({ length: 19 }, (_, i) => {
    const [x, y, z] = rs7WindshieldBase(i / 9 - 1);
    return { at: x, ring: [[y - .007, z - .005], [y - .009, z + .019], [.85, -.72], [.80, -.83]] };
  }), soft, 'x'));

  // Continuous horizontal multi-slat Audi C8 air vents (neatly above the upper MMI screen).
  for (const [x, w] of [[-.742, .165], [.335, .965]] as const) {
    box('RS7 continuous horizontal air vent aperture', [w, .036, .022], [x, .876, -.514], soft, root, .005);
    for (let i = 0; i < 4; i++) box('RS7 fine horizontal vent louver', [w - .014, .0022, .014], [x, .866 + i * .0066, -.502], soft, root, .001);
  }
  for (const x of [-.73, -.06, .08, .58]) box('RS7 vent airflow thumb adjuster', [.007, .020, .012], [x, .876, -.496], satin, root, .002);

  // Carbon Twill Structure inlay strip sitting neatly ABOVE the gloss-black MMI/passenger wing.
  box('RS7 driver left carbon inlay', [.172, .034, .014], [-.742, .826, -.498], carbon, root, .004);
  box('RS7 passenger carbon inlay', [.86, .030, .014], [.38, .838, -.496], carbon, root, .004);

  // Driver far-left Audi touch-sensitive headlight control module in satin surround.
  box('RS7 headlight touch module housing', [.168, .050, .018], [-.735, .754, -.488], piano, root, .008);
  line('RS7 headlight touch module satin bezel', [
    [-.820, .778, -.477], [-.652, .779, -.477], [-.650, .729, -.477], [-.814, .729, -.477], [-.820, .778, -.477],
  ], .0022, satin);
  label('RS7 headlight touch panel icons', '__LIGHT_PANEL__', [.146, .032], [-.735, .754, -.476]);

  // Passenger gloss-black black-panel fascia seamlessly continuing from the upper 10.1" MMI display.
  box('RS7 passenger gloss-black horizontal fascia', [.67, .106, .022], [.475, .762, -.490], piano, root, .008);
  label('RS7 passenger quattro emblem', '__QUATTRO__', [.105, .024], [.48, .762, -.476]);
  // Precision-fitted satin-silver perimeter molding hugging the MMI upper display & passenger wing cleanly.
  line('RS7 flowing satin MMI and passenger fascia boundary', [
    [-.162, .856, -.476], [-.162, .706, -.464], [-.135, .696, -.462], [.126, .702, -.470],
    [.150, .708, -.476], [.798, .710, -.476], [.812, .722, -.477], [.812, .808, -.477],
    [.798, .816, -.477], [.150, .816, -.477],
  ], .0024, satin);

  box('RS7 glovebox', [.64, .155, .054], [.47, .585, -.51], leather);
  box('RS7 glovebox latch', [.078, .014, .010], [.45, .638, -.474], satin, root, .003);
  line('RS7 dashboard ambient contour', [[-.81, .714, -.475], [-.18, .708, -.465], [.18, .702, -.468], [.80, .704, -.470]], .0026, ambient);

  // Recessed octagonal/hexagonal Virtual Cockpit Plus binnacle + tight satin inner bezel frame.
  const bezel = new T.MeshPhysicalMaterial({ color: 0x030406, roughness: .28, clearcoat: .35, side: T.DoubleSide });
  box('RS7 virtual cockpit recessed binnacle', [.334, .136, .072], [-.405, .942, -.646], bezel, root, .024);
  box('RS7 instrument lower upholstered return', [.35, .016, .068], [-.405, .875, -.618], leather);
  // Seated directly at the screen plane tilt so it frames the 12.3" Virtual Cockpit cleanly without floating.
  const binnacleFrame = new T.Group();
  binnacleFrame.position.set(...c.instrumentClusterTransform.position);
  binnacleFrame.rotation.set(...c.instrumentClusterTransform.rotation);
  const frameOutline: P[] = [
    [-.154, -.044, .002], [-.157, .018, .002], [-.142, .051, .002], [-.114, .060, .002],
    [.114, .060, .002], [.142, .051, .002], [.157, .018, .002], [.154, -.044, .002],
    [.138, -.059, .002], [-.138, -.059, .002],
  ];
  binnacleFrame.add(path('RS7 dark satin instrument aperture', frameOutline, .0020, satin, true));
  root.add(binnacleFrame);

  // Upper 10.1-inch MMI touch response display angled cleanly toward the driver.
  const stack = new T.Group(); stack.name = 'RS7 asymmetric MMI upper display console';
  stack.position.set(-.012, .786, -.49); stack.rotation.set(-.20, -.07, 0); root.add(stack);
  box('RS7 10.1-inch MMI surround', [.282, .162, .036], [0, 0, 0], piano, stack, .010);
  const upper = mesh('RS7 MMI upper navigation glass', new T.BoxGeometry(.242, .134, .006), piano);
  upper.position.set(0, .002, .020); stack.add(upper);
  label('RS7 MMI lower bezel lettering', 'MMI touch response', [.116, .009], [0, -.073, .022], stack);

  // Sloping center console bridge sealing the gap between upper MMI, lower 8.6" climate screen, and tunnel.
  const lower = new T.Group(); lower.name = 'RS7 8.6-inch lower climate touchscreen';
  lower.position.set(-.006, .646, -.360); lower.rotation.set(-.58, -.035, 0); root.add(lower);
  box('RS7 lower console structural backing', [.284, .225, .042], [0, -.026, -.016], piano, lower, .010);
  box('RS7 lower touch glass bezel', [.264, .138, .024], [0, .018, .004], piano, lower, .008);
  const climateTexture = rs7ClimateArtwork();
  const climateMaterial = new T.MeshStandardMaterial({ map: climateTexture, emissiveMap: climateTexture, emissive: 0xffffff, emissiveIntensity: .80, color: 0x080808, roughness: .10, metalness: 0, toneMapped: false });
  const climate = mesh('RS7 high-resolution four-zone climate touch artwork', new T.PlaneGeometry(.240, .122), climateMaterial);
  climate.position.set(0, .018, .017); lower.add(climate);
  // Real physical black-glass switch bar immediately under the climate display.
  box('RS7 lower hazard and defrost switch bar', [.260, .024, .016], [0, -.068, .008], piano, lower, .004);
  label('RS7 physical hazard and defrost strip', '__HAZARD_STRIP__', [.238, .021], [0, -.068, .018], lower);
  // Brushed aluminum horizontal control terrace cleanly above the piano-black tunnel: red-ringed START/STOP + volume knob.
  box('RS7 brushed control terrace trim', [.272, .034, .024], [0, -.102, .012], satin, lower, .005);
  box('RS7 start-stop button plinth', [.030, .030, .010], [-.095, -.102, .022], piano, lower, .006);
  label('RS7 start stop engine button', '__START_STOP__', [.032, .032], [-.095, -.102, .028], lower);
  const volKnob = mesh('RS7 knurled audio volume knob', new T.CylinderGeometry(.012, .013, .014, 18).rotateX(Math.PI / 2), satin);
  volKnob.position.set(.096, -.102, .028); lower.add(volKnob);
  // Flanking vertical ambient strips on the lower climate stack.
  for (const s of [-1, 1]) {
    line('RS7 lower stack ambient edge', [[s * .136, .082, .014], [s * .136, -.092, .014]], .0022, ambient, lower);
  }

  // Center tunnel, piano-black console top, continuous satin side rails, dual cupholders & armrest.
  box('RS7 centre console padded tunnel', [.33, .26, 1.24], [0, .385, .17], suede, root, .018);
  box('RS7 piano console top', [.296, .034, .82], [0, .520, .12], piano, root, .010);
  for (const sign of [-1, 1]) {
    line('RS7 console satin rail', [
      [sign * .148, .558, -.260], [sign * .156, .540, -.205],
      [sign * .158, .534, .17], [sign * .154, .512, .61],
    ], .0050, satin);
    line('RS7 console tunnel contrast stitch', [[sign * .172, .498, -.16], [sign * .172, .498, .55]], .0009, stitch);
  }
  box('RS7 leather centre armrest', [.286, .078, .36], [0, .565, .57], suede, root, .018);
  box('RS7 armrest satin clasp', [.068, .012, .016], [0, .578, .392], satin, root, .003);

  // Dual recessed cupholders on the right side of the tunnel (matching rs7-2025-cockpit.jpg).
  for (const cz of [.02, .125]) {
    const well = mesh('RS7 recessed cupholder well', new T.CylinderGeometry(.038, .034, .032, 20), soft);
    well.position.set(.088, .526, cz); root.add(well);
    const ring = mesh('RS7 cupholder satin rim', new T.TorusGeometry(.039, .0024, 6, 24).rotateX(Math.PI / 2), satin);
    ring.position.set(.088, .538, cz); root.add(ring);
  }
  const socket12v = mesh('RS7 12V console socket cap', new T.CylinderGeometry(.014, .014, .010, 16), satin);
  socket12v.position.set(.092, .540, .205); root.add(socket12v);

  // Sculpted C8 RS Tiptronic shift-by-wire selector + stitched Alcantara gaiter + shift gate + EPB/Auto Hold.
  selector.name = 'RS7 tiptronic leather selector'; selector.position.set(...c.gearLeverPosition);
  selector.rotation.set(...c.gearLeverRotation); root.add(selector);
  box('RS7 selector stitched gaiter boot', [.062, .042, .086], [0, -.016, .002], suede, selector, .012);
  box('RS7 compact selector lower stem', [.036, .044, .042], [0, .008, 0], soft, selector, .006);
  const palm = [[-.034, .008], [-.050, .026], [-.048, .064], [-.032, .078], [.032, .078], [.050, .064], [.052, .026], [.034, .008]] as const;
  selector.add(surfaceLoft('RS7 sculpted tiptronic palm grip', [
    { at: -.064, ring: palm.map(([x, y]) => [x * .76, y * .90] as const) },
    { at: -.028, ring: palm }, { at: .048, ring: palm }, { at: .070, ring: palm.map(([x, y]) => [x * .82, y * .92] as const) },
  ], suede));
  selector.add(path('RS7 satin selector grip perimeter', palm.map(([x, y]) => [x, y, .072] as P), .0026, satin, true));
  box('RS7 selector P key', [.024, .020, .005], [-.014, .044, .074], piano, selector, .004);
  label('RS7 selector P key legend', 'P', [.016, .015], [-.014, .044, .078], selector);

  // Shift gate & EPB / Auto Hold row directly behind the shifter (left lane, matching rs7-2025-cockpit.jpg).
  const gate = box('RS7 tiptronic selector legend plate', [.064, .118, .006], [-.04, .540, .148], piano, root, .005);
  gate.rotation.x = -Math.PI / 2;
  for (const [i, text] of ['R', 'N', 'D/S', '+   −'].entries()) {
    label('RS7 horizontal gate legend', text, [.042, .014], [-.04, .545, .105 + i * .028]).rotation.x = -Math.PI / 2;
  }
  box('RS7 satin EPB pull switch', [.054, .012, .036], [-.04, .543, .258], satin, root, .004);
  label('RS7 EPB and Auto Hold keys', 'Ⓟ     Ⓐ', [.068, .020], [-.04, .551, .265]).rotation.x = -Math.PI / 2;

  // Flat-bottom RS Alcantara Sport Steering Wheel (matching rs7-2025-cockpit.jpg & audi-interior.jpg).
  steeringBase.position.set(...c.steeringWheelPosition); steeringBase.rotation.set(...c.steeringWheelRotation);
  root.add(steeringBase); steeringBase.add(steeringWheel);
  root.add(beam('RS7 tilted steering column', c.steeringColumnMountPosition!, c.steeringWheelPosition, .034, soft));
  const radius = c.steeringWheelRadius, rimPoints: P[] = [];
  for (let i = 0; i <= 64; i++) {
    const angle = i / 64 * Math.PI * 2;
    rimPoints.push([Math.sin(angle) * radius, Math.max(-radius * .78, Math.cos(angle) * radius), 0]);
  }
  const rimCurve = new T.CurvePath<T.Vector3>();
  for (let i = 0; i < 64; i++) rimCurve.add(new T.LineCurve3(new T.Vector3(...rimPoints[i]!), new T.Vector3(...rimPoints[i + 1]!)));
  steeringWheel.add(mesh('RS7 flat-bottom Alcantara steering rim', new T.TubeGeometry(rimCurve, 88, .0185, 10, true), suede));
  // Subtle 10-and-2 ergonomic thumb grip bolsters on the rim.
  for (const side of [-1, 1]) {
    const grip = box('RS7 steering rim thumb bolster', [.026, .036, .024], [side * radius * .86, radius * .36, -.002], suede, steeringWheel, .010);
    grip.rotation.z = -side * .38;
  }
  const seam = mesh('RS7 fine rim seam', new T.TubeGeometry(rimCurve, 88, .0009, 3, true), stitch);
  seam.position.z = .018; steeringWheel.add(seam);

  // Octagonal leather airbag cover with stitched perimeter, recessed satin ring border & four Audi rings.
  const hubOutline: readonly (readonly [number, number])[] = [
    [-.078, .028], [-.068, .048], [-.044, .055], [.044, .055], [.068, .048], [.078, .028],
    [.062, -.042], [.042, -.062], [-.042, -.062], [-.062, -.042],
  ];
  steeringWheel.add(surfaceLoft('RS7 sculpted leather airbag with polygon perimeter', [
    { at: -.015, ring: hubOutline }, { at: .021, ring: hubOutline.map(([x, y]) => [x * .96, y * .96] as const) },
    { at: .028, ring: hubOutline.map(([x, y]) => [x * .86, y * .86] as const) },
  ], leather));
  steeringWheel.add(path('RS7 airbag perimeter stitching', hubOutline.map(([x, y]) => [x * .92, y * .92, .0275] as P), .00075, stitch, true));

  // Multifunction thumb wings (keeping exact rs7Control meshes for VIEW & RS MODE clicks!) + knurled rollers + RS aluminum paddles.
  let rsModeKey!: T.Mesh, viewKey!: T.Mesh;
  for (const side of [-1, 1]) {
    const wing = [[-.041, .024], [-.010, .020], [.038, .005], [.041, -.024], [-.040, -.022]] as const;
    const key = surfaceLoft('RS7 tapered multifunction thumb wing', [
      { at: -.009, ring: wing.map(([x, y]) => [side * x, y] as const) },
      { at: .008, ring: wing.map(([x, y]) => [side * x, y] as const) },
    ], piano);
    key.position.set(side * .104, .006, 0); steeringWheel.add(key);
    line('RS7 satin thumb wing edge', wing.map(([x, y]) => [side * (.104 + x), .006 + y, .009] as P).concat([[side * .063, .030, .009]]), .0018, satin, steeringWheel);
    // Tactile chrome scroll wheel thumbroller tucked neatly on the outer wing (clear of VIEW / RS labels).
    const roller = mesh('RS7 steering thumb scroll roller', new T.CylinderGeometry(.0042, .0042, .014, 12), satin);
    roller.position.set(side * .132, .002, .010); steeringWheel.add(roller);
    key.userData.rs7Control = true; if (side < 0) viewKey = key; else rsModeKey = key;
    label('RS7 wheel upper multifunction icons', side < 0 ? '◁   ▷' : '☎   🎙', [.044, .009], [side * .096, .013, .013], steeringWheel);
    label('RS7 wheel lower multifunction icons', side < 0 ? 'OK   ↩   VIEW' : 'RS   ◀◀   ▶▶', [.054, .0095], [side * .096, -.009, .013], steeringWheel);
    // Sculpted larger RS aluminum shift paddles behind the upper spokes.
    const paddle = box('RS7 alloy paddle shifter', [.024, .064, .007], [side * .118, .030, -.036], satin, steeringWheel, .005);
    paddle.rotation.z = -side * .12;
    label('RS7 paddle symbol', side < 0 ? '−' : '+', [.014, .018], [side * .118, .048, -.031], steeringWheel);
  }

  // Sculpted satin-silver V-shaped lower 6-o'clock spoke + gloss-black pocket + red-rhombus RS emblem.
  for (const sign of [-1, 1]) {
    const spoke = box('RS7 split lower steering spoke', [.008, .078, .013], [sign * .042, -.098, -.004], satin, steeringWheel, .003);
    spoke.rotation.z = -sign * .19;
  }
  box('RS7 lower satin spoke bottom bridge', [.072, .008, .013], [0, -.136, -.002], satin, steeringWheel, .003);
  box('RS7 gloss-black lower spoke insert', [.072, .054, .009], [0, -.104, -.007], piano, steeringWheel, .005);
  box('RS7 lower RS badge insert', [.068, .020, .009], [0, -.126, .002], piano, steeringWheel, .004);
  label('RS7 lower spoke emblem', '__RS_BADGE__', [.046, .016], [0, -.126, .009], steeringWheel);

  box('RS7 inset four-ring hub badge surround', [.102, .044, .003], [0, .008, .031], leather, steeringWheel, .014);
  line('RS7 fine satin badge inset', [
    [-.050, .014, .033], [-.042, .028, .033], [.042, .028, .033], [.050, .014, .033],
    [.042, -.012, .033], [-.042, -.012, .033], [-.050, .014, .033],
  ], .0016, satin, steeringWheel);
  rs7Rings(steeringWheel, [0, .008, .035], .010, satin);
  label('RS7 airbag embossed lettering', 'AIRBAG', [.042, .006], [0, -.031, .030], steeringWheel);

  // Steering column stalks (left signal + lower cruise stalk; right wiper stalk).
  for (const side of [-1, 1]) {
    box('RS7 steering column control stalk', [.095, .016, .022], [side * .102, -.006, -.082], soft, steeringBase, .005);
  }
  const cruiseStalk = box('RS7 cruise control stalk', [.078, .014, .018], [-.095, -.042, -.074], soft, steeringBase, .004);
  cruiseStalk.rotation.z = .12;

  // Sculpted front/rear door cards, C8 triangular satin door pulls, Bang & Olufsen speaker trim & Valcona RS sport seats.
  for (const side of [-1, 1]) {
    for (const [start, end, rear] of [[-.84, .36, false], [.40, 1.38, true]] as const) {
      root.add(surfaceGrid(rear ? 'RS7 shaped rear door card' : 'RS7 shaped front door card', 16, 8, (u, v): P => {
        const z = start + (end - start) * u, y = .28 + .59 * v, arm = .045 * Math.exp(-(((v - .47) / .19) ** 2)) * Math.sin(Math.PI * u);
        return [side * (.856 - .040 * Math.sin(Math.PI * v) - arm), y, z];
      }, leather));
    }
    root.add(surfaceGrid('RS7 sculpted upper door shoulder', 16, 4, (u, v): P => [side * (.895 - .077 * v), .891 - .050 * Math.sin(v * Math.PI / 2), -.83 + 1.19 * u], soft));
    root.add(surfaceGrid('RS7 swept carbon door inlay', 16, 3, (u, v): P => [side * (.805 + .010 * Math.sin(u * Math.PI)), .728 + .072 * v, -.72 + u * 1.05], carbon));
    box('RS7 padded cantilever door armrest', [.090, .046, .54], [side * .761, .548, -.02], suede, root, .014);
    box('RS7 recessed lower door pocket', [.016, .107, .72], [side * .795, .351, -.02], soft);
    // Bang & Olufsen style metallic lower door speaker accent trim seated flush on the contoured door panel.
    box('RS7 B&O door speaker grille', [.008, .112, .172], [side * .824, .412, -.42], soft, root, .006);
    line('RS7 B&O speaker satin trim', [
      [side * .819, .464, -.50], [side * .819, .464, -.34], [side * .819, .360, -.34], [side * .819, .360, -.50], [side * .819, .464, -.50],
    ], .0016, satin);
    box('RS7 recessed window switch bank', [.057, .014, .177], [side * .752, .579, -.16], piano, root, .004);
    for (let i = 0; i < (side < 0 ? 4 : 2); i++) box('RS7 window rocker switch', [.028, .006, .024], [side * .752, .590, -.218 + i * .035], satin, root, .002);
    // Crisp triangular C8 Audi satin door release handle.
    const trimPoints: P[] = [[side * .802, .752, -.42], [side * .780, .774, -.34], [side * .778, .768, -.22], [side * .800, .744, -.20]];
    line('RS7 shaped satin door release', trimPoints, .0055, satin);
    box('RS7 door handle shadow recess', [.016, .048, .22], [side * .802, .756, -.31], soft, root, .006);
    label('RS7 door lock symbols', '▣  ▢', [.056, .013], [side * .787, .718, -.32]).rotation.y = -side * Math.PI / 2;
    line('RS7 door ambient light strip', [[side * .800, .736, -.52], [side * .802, .732, .02], [side * .807, .730, .54]], .0028, ambient);
    for (let z = -.22; z <= .43; z += .07) line('RS7 door contrast stitching', [[side * .807, .687, z], [side * .807, .687, z + .022]], .0008, stitch);

    // Interior A-pillar, B-pillar & inner roof rail linings sharing exact canopy geometry.
    root.add(surfaceGrid('RS7 fitted straight A-pillar lining', 18, 5, (u, v) => rs7InnerPillar(u, v, side), soft));
    root.add(surfaceGrid('RS7 fitted interior B pillar', 8, 3, (u, v): P => {
      const p = rs7SideWindowPoint(.464 + .018 * u, v, side); return [p[0] - side * .011, p[1] - .013, p[2] + .011];
    }, soft));
    root.add(surfaceGrid('RS7 continuous formed inner roof rail', 28, 4, (u, v): P => {
      const station = .30 + .38 * u, inside = rs7CanopyPoint(station, side * .955), edge = rs7InteriorRail(station, 1, side);
      return [T.MathUtils.lerp(inside[0], edge[0], v), T.MathUtils.lerp(inside[1] - .014, edge[1], v), T.MathUtils.lerp(inside[2], edge[2], v)];
    }, soft));

    // Valcona leather RS sport seats with honeycomb contrast quilting & embossed RS badge.
    for (const [seatX, z, front] of [[side * .405, .46, true], [side * .43, 1.35, false]] as const) {
      root.add(rs7Upholstered('RS7 Valcona sport seat cushion', [.47, .14, front ? .50 : .43], [seatX, .40, z], leather));
      const back = rs7Upholstered('RS7 integrated sport seat backrest', [.47, front ? .65 : .52, .155], [seatX, front ? .77 : .73, z + .22], leather);
      back.rotation.x = -.10; root.add(back);
      root.add(rs7Upholstered('RS7 integrated head restraint', [.245, .18, .12], [seatX, front ? 1.10 : .95, z + .253], leather));
      for (const sign of [-1, 1]) root.add(rs7Upholstered('RS7 seat shoulder bolster', [.075, .37, .12], [seatX + sign * .19, .77, z + .125], leather));
      const stitches: number[] = [];
      for (let row = 0; row < 5; row++) for (let col = 0; col < 5; col++) {
        const cx = seatX + (col - 2) * .048 + row % 2 * .024, cy = .62 + row * .055;
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3, b = (k + 1) * Math.PI / 3;
          stitches.push(cx + Math.cos(a) * .025, cy + Math.sin(a) * .028, z + .133,
            cx + Math.cos(b) * .025, cy + Math.sin(b) * .028, z + .133);
        }
      }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(stitches, 3));
      const quilting = new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x4b4f56 }));
      quilting.name = 'RS7 seat honeycomb contrast quilting'; root.add(quilting);
      label('RS7 embossed seat emblem', 'RS', [.072, .028], [seatX, .985, z + .13]);
    }
  }

  // Folded sun visors tucked flush against the front roof headliner so windshield sightline stays open.
  for (const x of [-.38, .38]) {
    const visor = box('RS7 folded dark sun visor', [.29, .014, .125], [x, 1.384, -.16], soft, root, .006);
    visor.rotation.x = -.12;
  }

  root.add(rs7Upholstered('RS7 rear middle seat cushion', [.37, .14, .43], [0, .40, 1.35], leather));
  root.add(rs7Upholstered('RS7 rear middle seat backrest', [.37, .50, .15], [0, .73, 1.57], leather));
  root.add(rs7Upholstered('RS7 rear middle head restraint', [.20, .15, .11], [0, .94, 1.60], leather));

  // Frameless Audi auto-dimming interior mirror + rain/camera sensor housing strictly INSIDE the windshield!
  const mirror = c.centerMirrorTransform!;
  const mirrorHousing = box('RS7 interior mirror housing', [.236, .068, .020], mirror.position, soft, root, .007);
  mirrorHousing.rotation.set(...mirror.rotation);
  box('RS7 windshield sensor shroud', [.082, .052, .078], [0, 1.346, -.355], soft, root, .012);
  root.add(beam('RS7 interior mirror stem', [0, 1.334, -.365], [mirror.position[0], mirror.position[1], mirror.position[2] - .012], .009, soft));

  // Authentic Audi RS stainless-steel pedal set: wide dead pedal footrest + wide brake + tall accelerator with rubber ribs!
  const deadPedal = box('RS7 stainless dead pedal footrest', [.088, .210, .016], [-.625, .365, -.755], satin, root, .005);
  deadPedal.rotation.x = -.38;
  for (let i = 0; i < 5; i++) {
    const rib = box('RS7 footrest rubber rib', [.062, .012, .008], [-.625, .300 + i * .032, -.720 - i * .013], soft, root, .002);
    rib.rotation.x = -.38;
  }
  const brakePedal = box('RS7 stainless brake pedal', [.086, .064, .016], [-.478, .335, -.775], satin, root, .005);
  brakePedal.rotation.x = -.22;
  for (let i = 0; i < 3; i++) box('RS7 brake pedal rubber grip', [.068, .009, .008], [-.478, .318 + i * .017, -.764], soft, root, .002);
  const gasPedal = box('RS7 stainless accelerator pedal', [.048, .128, .016], [-.372, .330, -.785], satin, root, .005);
  gasPedal.rotation.x = -.28;
  for (let i = 0; i < 4; i++) box('RS7 gas pedal rubber grip', [.032, .009, .008], [-.372, .295 + i * .024, -.772], soft, root, .002);

  for (const [material, name] of [
    [leather, 'RS7 upholstered cabin surfaces'], [suede, 'RS7 Alcantara cabin surfaces'],
    [soft, 'RS7 dark cabin lining'], [satin, 'RS7 satin cabin trim'],
    [piano, 'RS7 gloss-black cabin panels'], [carbon, 'RS7 carbon cabin inlays'],
    [stitch, 'RS7 grey cabin contrast stitches'], [backlight, 'RS7 fixed backlit controls'],
    [controls.embossed, 'RS7 seat and airbag embossing'],
  ] as const) batchRS7Parts(root, material, name);
  for (const material of [satin, piano, leather, suede, backlight, controls.embossed]) {
    batchRS7Parts(steeringWheel, material, 'RS7 steering controls and trim');
  }
  for (const material of [piano, satin, ambient, backlight]) {
    batchRS7Parts(lower, material, 'RS7 lower console static trim');
  }
  for (const material of [soft]) {
    batchRS7Parts(steeringBase, material, 'RS7 steering column stalks');
  }

  const falloff = new T.MeshStandardMaterial({ color: 0x000000, emissive: c.interiorAmbientLighting!.color, emissiveIntensity: 0, map: rs7AmbientFalloff(), transparent: true, depthWrite: false, roughness: 1, side: T.DoubleSide, toneMapped: false });
  const falloffUV = (m: T.Mesh) => { const uv = m.geometry.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, Math.floor(i / 5) / 12, (i % 5) / 4); };
  const wash = surfaceGrid('RS7 soft ambient dashboard falloff', 12, 4, (u, v): P => [-.80 + 1.60 * u, .710 - .045 * v, -.450 + .014 * v], falloff); wash.castShadow = false; falloffUV(wash); root.add(wash);
  for (const side of [-1, 1]) {
    const panel = surfaceGrid('RS7 soft door ambient falloff', 12, 4, (u, v): P => [side * .803, .732 - .055 * v, -.46 + u], falloff);
    panel.castShadow = false; falloffUV(panel); root.add(panel);
  }
  const spill = new T.PointLight(c.interiorAmbientLighting!.color, 0, .95, 2); spill.position.set(-.14, .54, .05); spill.userData.nightIntensity = .034; spill.userData.dayIntensity = 0; root.add(spill);
  return { ambient, backlight, upperDisplay: upper, falloff, climateMaterial, spill, rsModeKey, viewKey };
}
