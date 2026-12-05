import * as T from 'three';
import { InstrumentCluster, type InstrumentTelemetry } from './InstrumentCluster';
import { MagotanB9CenterDisplay, MagotanB9PassengerDisplay, magotanScreenMaterial } from './MagotanB9Displays';
import {
  magotanAPillarRing,
  magotanBadgeMaterial,
  magotanBeam,
  magotanBevel,
  magotanJoin,
  magotanPath,
  magotanPolygon,
  magotanRoofHeight,
  magotanSideGlassX,
  magotanSweep,
  magotanUpholstered,
  magotanWindshieldPoint,
} from './MagotanB9Geometry';
import { createMagotanInteriorTextures } from './MagotanB9Details';
import { surfaceGrid, surfaceLoft, surfaceQuad } from './SurfaceVehicleGeometry';
import { cabinAmbientTarget } from './CabinLightResponse';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';
import type { VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

interface Rig {
  steeringWheelBase: T.Group;
  steeringWheelRotationGroup: T.Group;
  gearLever: T.Group;
}

/**
 * China-market 2024 Volkswagen Magotan B9 cabin (380TSI 至尊版):
 * cognac saddle-brown & charcoal two-tone upholstery with white contrast piping/stitching,
 * continuous gloss-black dash fascia with 3D chrome-slatted vents, sliding tambour console,
 * U-spoke perforated steering wheel, column rotary DSG selector & three independent displays.
 */
export function buildMagotanB9Cabin(
  root: T.Group,
  c: VehicleVisualConfig,
  rig: Rig,
  assets?: VehicleAssetRegistry,
) {
  const tex = createMagotanInteriorTextures(assets);
  const floorY = c.body.sillY - .095;
  const driverX = c.driverEyePosition[0];

  const softDash = new T.MeshStandardMaterial({ map: tex.dashLeather, color: 0xffffff, roughness: .88, side: T.DoubleSide });
  const softDark = new T.MeshStandardMaterial({ color: 0x171b21, roughness: .92, side: T.DoubleSide });
  const darkTrim = new T.MeshStandardMaterial({ color: 0x11151b, roughness: .68, side: T.DoubleSide });
  const cognac = new T.MeshStandardMaterial({ color: c.body.interiorColor, roughness: .78, side: T.DoubleSide });
  const seatMat = new T.MeshStandardMaterial({ map: tex.seatLeather, roughness: .80, side: T.DoubleSide });
  const doorCognac = new T.MeshStandardMaterial({ map: tex.doorLeather, roughness: .82, side: T.DoubleSide });
  const carbonMat = new T.MeshStandardMaterial({ map: tex.carbonAccent, roughness: .42, metalness: .16, side: T.DoubleSide });
  const switchConsoleMat = new T.MeshStandardMaterial({
    map: tex.consoleControls, emissive: 0xffffff, emissiveMap: tex.consoleControls, emissiveIntensity: .14,
    roughness: .38, metalness: .10, side: T.DoubleSide,
  });
  const lightPanelMat = new T.MeshStandardMaterial({
    map: tex.lightSwitch, emissive: 0xffffff, emissiveMap: tex.lightSwitch, emissiveIntensity: .14,
    roughness: .42, side: T.DoubleSide,
  });
  const speakerMat = new T.MeshStandardMaterial({ map: tex.speakerGrille, roughness: .44, metalness: .42, side: T.DoubleSide });
  const roofPanelMat = new T.MeshStandardMaterial({ map: tex.roofConsole, roughness: .32, metalness: .12, side: T.DoubleSide });
  const piano = new T.MeshPhysicalMaterial({
    color: 0x0b0f14, roughness: .18, metalness: .08, clearcoat: .62, clearcoatRoughness: .14, side: T.DoubleSide,
  });
  const satin = new T.MeshStandardMaterial({ color: 0xc2ccd4, roughness: .24, metalness: .88, side: T.DoubleSide });
  const graphite = new T.MeshStandardMaterial({ color: 0x313a44, roughness: .32, metalness: .62, side: T.DoubleSide });
  const hazardMat = new T.MeshStandardMaterial({ color: 0x5c1118, emissive: 0xe8323e, emissiveIntensity: .42, roughness: .35 });
  const rubber = new T.MeshStandardMaterial({ color: 0x111419, roughness: .94, side: T.DoubleSide });
  const carpet = new T.MeshStandardMaterial({ color: 0x12161b, roughness: 1, side: T.DoubleSide });
  const headliner = new T.MeshStandardMaterial({ color: 0xcdcfcb, roughness: .98, side: T.DoubleSide });

  const buildStatic = (target: T.Group) => {
    const buckets = new Map<T.Material, T.Mesh[]>();
    const push = (m: T.Mesh, mat: T.Material) => {
      const list = buckets.get(mat) ?? [];
      list.push(m);
      buckets.set(mat, list);
    };
    const bevel = (name: string, size: P, at: P, mat: T.Material, r = .012) => {
      const m = magotanBevel(name, size, at, mat, r);
      push(m, mat);
      return m;
    };
    const cushion = (name: string, size: P, at: P, mat: T.Material, p = .52) => {
      const m = magotanUpholstered(name, size, at, mat, p);
      push(m, mat);
      return m;
    };
    const drawVentSlats = (x0: number, x1: number, cy: number, cz: number, rows: number, stepY: number) => {
      bevel('B9 vent dark recess', [x1 - x0, rows * stepY + .022, .016], [(x0 + x1) / 2, cy, cz], darkTrim, .005);
      for (let i = 0; i < rows; i++) {
        const y = cy + (i - (rows - 1) / 2) * stepY;
        bevel('B9 chrome vent blade', [x1 - x0 - .014, .0045, .018], [(x0 + x1) / 2, y, cz + .006], satin, .002);
      }
      const nVanes = Math.max(2, Math.round((x1 - x0) / .06));
      for (let v = 0; v < nVanes; v++) {
        const vx = T.MathUtils.lerp(x0 + .026, x1 - .026, v / (nVanes - 1));
        bevel('B9 vent vane', [.004, rows * stepY + .006, .012], [vx, cy, cz + .003], darkTrim, .001);
      }
    };

    // ---- Sealed floor, firewall, floor mats & 3-piece B9 pedal box (Photo 3) ----
    push(surfaceLoft('B9 fitted cabin carpet', [
      { at: -.98, ring: [[-.84, floorY], [.84, floorY], [.84, floorY - .025], [-.84, floorY - .025]] },
      { at: .50, ring: [[-.84, floorY], [.84, floorY], [.84, floorY - .025], [-.84, floorY - .025]] },
      { at: 1.76, ring: [[-.80, floorY + .045], [.80, floorY + .045], [.80, floorY + .012], [-.80, floorY + .012]] },
    ], carpet), carpet);
    push(surfaceQuad('B9 footwell firewall', [
      [-.84, floorY, -.98], [.84, floorY, -.98], [.84, .84, -.89], [-.84, .84, -.89],
    ], carpet), carpet);
    for (const [name, x] of [['Driver', driverX], ['Passenger', -driverX]] as const) {
      bevel(name + ' B9 carpet mat', [.44, .012, .62], [x, floorY + .007, -.26], carpet, .006);
    }
    for (const sign of [-1, 1]) {
      push(magotanPolygon((sign < 0 ? 'Driver' : 'Passenger') + ' B9 footwell side closure', [
        [sign * .82, floorY, -.98], [sign * .82, .62, -.89], [sign * .815, .54, -.46], [sign * .815, floorY, -.46],
      ], softDark), softDark);
    }
    // Dead pedal footrest, ribbed brake pad & organ-style floor-hinged accelerator
    const deadPedal = bevel('B9 ribbed dead pedal', [.082, .165, .016], [driverX - .235, floorY + .095, -.76], rubber, .006);
    deadPedal.rotation.x = -.55;
    const brakePedal = bevel('B9 ribbed rubber brake pedal', [.110, .068, .016], [driverX - .042, floorY + .125, -.72], rubber, .007);
    brakePedal.rotation.x = -.42;
    push(magotanBeam('B9 brake pedal stalk', [driverX - .042, floorY + .13, -.74], [driverX - .042, .46, -.80], .008, darkTrim), darkTrim);
    const gasPedal = bevel('B9 organ accelerator pedal', [.046, .148, .016], [driverX + .118, floorY + .088, -.73], rubber, .006);
    gasPedal.rotation.x = -.52;

    // ---- 2024 China B9 Layered Two-Tone Dashboard (Photo 3 & 4) ----
    // Upper soft charcoal pad sits cleanly behind z = -.590 so cluster sightlines remain unobstructed.
    const cowlRing = (_z: number, lip = 0): [number, number][] => [
      [-.80, .936 + lip], [-.54, .942 + lip], [-.39, .944 + lip], [-.24, .942 + lip],
      [0, .936 + lip], [.40, .936 + lip], [.80, .936 + lip],
      [.80, .860], [0, .860], [-.80, .860],
    ];
    push(surfaceLoft('B9 sculpted soft upper dashboard', [
      { at: -.98, ring: cowlRing(-.98, -.004) },
      { at: -.80, ring: cowlRing(-.80, .012) },
      { at: -.64, ring: cowlRing(-.64, .006) },
      { at: -.585, ring: cowlRing(-.585, -.004) },
    ], softDash), softDash);

    // Continuous gloss-black digital cockpit & passenger screen fascia band (y = .842 .. .938)
    bevel('B9 gloss black continuous dash fascia', [1.56, .096, .052], [0, .890, -.546], piano, .014);
    // Satin chrome divider bar cleanly separating gloss fascia from cognac leather shelf
    bevel('B9 fascia lower satin chrome line', [1.54, .005, .014], [0, .834, -.522], satin, .002);

    // Recessed instrument binnacle: a closed, thick crown grows out of the
    // upper dashboard, projects over the LCD and returns into two side cheeks.
    // The front opening remains above the driver's sightline to the top scale.
    const hoodSections = [
      { z: -.815, w: .204, y: .960, base: .920 },
      { z: -.710, w: .196, y: 1.025, base: .920 },
      { z: -.610, w: .184, y: 1.066, base: .920 },
      { z: -.510, w: .168, y: 1.079, base: .920 },
      { z: -.435, w: .164, y: 1.077, base: .920 },
    ];
    const crownRing = (w: number, y: number): [number, number][] => {
      const upper: [number, number][] = [], lower: [number, number][] = [];
      for (let i = 0; i <= 8; i++) {
        const t = i / 4 - 1;
        const cy = y + .024 * (1 - t * t);
        upper.push([driverX + t * w, cy]);
        lower.unshift([driverX + t * w, cy - .014]);
      }
      return [...upper, ...lower];
    };
    const hoodParts = [surfaceLoft('B9 instrument hood thick crown', hoodSections.map(h => ({
      at: h.z, ring: crownRing(h.w, h.y),
    })), softDash)];
    for (const sign of [-1, 1]) {
      hoodParts.push(surfaceLoft('B9 instrument hood sculpted side cheek', hoodSections.map(h => ({
        at: h.z,
        ring: [[driverX + sign * (h.w + .010), h.base], [driverX + sign * (h.w - .003), h.base],
          [driverX + sign * (h.w - .013), h.y - .012], [driverX + sign * h.w, h.y]] as [number, number][],
      })), softDash));
    }
    target.add(magotanJoin('B9 integrated instrument sun hood', hoodParts, softDash));
    // A low sill seats the LCD inside the opening instead of on a floating slab.
    bevel('B9 instrument binnacle lower sill', [.332, .016, .155], [driverX, .923, -.516], softDark, .005);
    // Dark inner lining suppresses reflections inside the instrument recess.
    const liner = surfaceGrid('B9 instrument hood matte inner ceiling', 8, 4, (u, v) => {
      const t = u * 2 - 1, width = T.MathUtils.lerp(.168, .164, v);
      return [driverX + t * width, T.MathUtils.lerp(1.079, 1.077, v) + .024 * (1 - t * t) - .0145,
        T.MathUtils.lerp(-.510, -.435, v)];
    }, softDark);
    target.add(liner);

    // Flush outer chrome-slatted air vents recessed cleanly into the black fascia
    drawVentSlats(-.752, -.578, .890, -.528, 3, .020);
    drawVentSlats(.598, .752, .890, -.528, 3, .020);

    // Saddle-brown white-stitched horizontal leather mid-dash shelf (left & center-right wings)
    cushion('B9 cognac stitched dash shelf left', [.252, .062, .085], [-.655, .808, -.518], doorCognac, .36);
    cushion('B9 cognac stitched dash shelf right', [.965, .062, .088], [.288, .808, -.518], doorCognac, .36);
    // Central black trapezoid fascia directly below the 15" MIB4 center screen housing dual vents + hazard button
    bevel('B9 center vent trapezoidal surround', [.364, .088, .056], [.022, .744, -.498], piano, .012);
    drawVentSlats(-.145, .004, .748, -.474, 2, .024);
    drawVentSlats(.036, .185, .748, -.474, 2, .024);
    bevel('B9 satin hazard triangle bezel', [.040, .026, .016], [.020, .722, -.468], darkTrim, .004);
    bevel('B9 illuminated red hazard switch', [.024, .015, .008], [.020, .722, -.462], hazardMat, .002);

    // Fine stitched shelf and a thin vent lip give the front fascia depth.
    for (const y of [.803, .808]) {
      push(magotanPath('B9 front shelf contrast seam', [[-.76, y, -.474], [-.58, y, -.474], [-.22, y, -.474], [.18, y, -.474], [.76, y, -.474]], .00055, cognac), cognac);
    }
    push(magotanPath('B9 center vent satin perimeter', [[-.156, .774, -.462], [.194, .774, -.462], [.180, .707, -.462], [-.140, .707, -.462]], .0017, satin, true), satin);

    // Left lower soft knee panel + AUTO/FRONT/REAR lighting touch switch panel
    bevel('B9 driver lower soft knee panel', [.36, .165, .095], [-.59, .685, -.545], softDark, .016);
    const lightPad = new T.Mesh(new T.PlaneGeometry(.104, .040), lightPanelMat);
    lightPad.name = 'B9 driver light control panel';
    lightPad.position.set(-.645, .712, -.494);
    lightPad.rotation.x = -.10;
    root.add(lightPad);

    // Passenger lower matte glovebox door with satin pull handle
    bevel('B9 passenger lower soft dash & glovebox', [.56, .205, .105], [.485, .668, -.540], softDark, .016);
    bevel('B9 passenger glovebox pull handle', [.056, .014, .012], [.285, .736, -.486], satin, .004);

    // ---- Center Console & Sliding Tambour Deck (Photo 3 & 4) ----
    // Rounded low saddle-brown stitched knee bolsters smoothly hugging the console tunnel
    for (const sign of [-1, 1]) {
      push(surfaceLoft((sign < 0 ? 'Left' : 'Right') + ' B9 cognac console knee bolster', [
        { at: -.46, ring: [[sign * .134, .44], [sign * .168, .44], [sign * .168, .592], [sign * .134, .592]] },
        { at: -.08, ring: [[sign * .136, .43], [sign * .168, .43], [sign * .168, .590], [sign * .136, .590]] },
        { at: .36, ring: [[sign * .136, .43], [sign * .168, .43], [sign * .168, .590], [sign * .136, .590]] },
      ], doorCognac), doorCognac);
      bevel((sign < 0 ? 'Left' : 'Right') + ' B9 console satin trim rail', [.008, .012, .74], [sign * .134, .586, -.03], satin, .002);
    }
    bevel('B9 console tunnel dark base', [.268, .155, .84], [0, .502, -.03], softDark, .014);
    bevel('B9 front wireless phone bay tray', [.225, .018, .105], [0, .582, -.420], darkTrim, .006);

    // Ribbed sliding tambour cover deck (x = -.040 .. +.125) + paired brushed-silver finger pull tabs
    bevel('B9 sliding tambour deck recess', [.172, .014, .305], [.042, .582, -.220], darkTrim, .005);
    for (let s = 0; s < 10; s++) {
      const sz = -.352 + s * .028;
      bevel('B9 tambour slat rib', [.162, .006, .021], [.042, .590, sz], piano, .002);
    }
    bevel('B9 tambour satin pull left', [.032, .010, .018], [.018, .596, -.190], satin, .004);
    bevel('B9 tambour satin pull right', [.032, .010, .018], [.066, .596, -.190], satin, .004);

    // Left-edge tactile backlit Start/Stop, EPB (P) & Auto Hold switch pod
    bevel('B9 console switch housing', [.072, .014, .295], [-.088, .586, -.220], piano, .006);
    const switchPod = new T.Mesh(new T.PlaneGeometry(.056, .240), switchConsoleMat);
    switchPod.name = 'B9 Engine Start Stop EPB Auto Hold switches';
    switchPod.rotation.x = -Math.PI / 2;
    switchPod.position.set(-.088, .594, -.222);
    root.add(switchPod);

    // Split saddle-brown stitched center armrest cushions (Photo 4)
    for (const sign of [-1, 1]) {
      cushion((sign < 0 ? 'Left' : 'Right') + ' B9 split cognac armrest', [.126, .074, .385], [sign * .069, .654, .170], cognac, .42);
      bevel((sign < 0 ? 'Left' : 'Right') + ' B9 armrest white seam piping', [.008, .010, .360], [sign * .128, .684, .170], headliner, .003);
    }
    bevel('B9 rear console climate bezel', [.248, .210, .035], [0, .520, .385], piano, .010);
    drawVentSlats(-.095, .095, .545, .404, 2, .022);

    // ---- Quilted Perforated Cognac Leather Seats with White Piping (Photo 3 & 4) ----
    for (const [label, x] of [['Driver', driverX], ['Passenger', -driverX]] as const) {
      const seatBaseY = floorY + .185;
      cushion(label + ' B9 quilted seat pan center', [.275, .102, .455], [x, seatBaseY + .004, .185], seatMat, .46);
      for (const side of [-1, 1]) {
        const bx = cushion(label + ' B9 seat thigh bolster', [.116, .130, .470], [x + side * .182, seatBaseY + .026, .180], cognac, .50);
        bx.rotation.z = -side * .18;
      }
      cushion(label + ' B9 front seat shell', [.46, .085, .46], [x, seatBaseY - .015, .195], softDark, .35);
      const back = cushion(label + ' B9 quilted backrest center', [.270, .555, .105], [x, seatBaseY + .335, .425], seatMat, .45);
      back.rotation.x = .20;
      for (const side of [-1, 1]) {
        const sb = cushion(label + ' B9 side torso bolster', [.108, .530, .138], [x + side * .176, seatBaseY + .335, .404], cognac, .50);
        sb.rotation.x = .20;
        sb.rotation.y = -side * .22;
      }
      const shell = bevel(label + ' B9 dark seatback shell', [.44, .52, .048], [x, seatBaseY + .345, .475], softDark, .020);
      shell.rotation.x = .20;
      // Satin headrest twin stems + contoured cognac headrest tucked cleanly inside cabin silhouette
      for (const side of [-1, 1]) {
        push(magotanBeam(label + ' B9 headrest post', [x + side * .055, seatBaseY + .58, .47], [x + side * .055, 1.11, .48], .006, satin), satin);
      }
      const head = cushion(label + ' B9 headrest', [.205, .145, .102], [x, 1.155, .475], cognac, .58);
      head.rotation.x = .12;
    }

    // Rear 3-seat bench matching quilted cognac + white piping (clear of rear wheelhouse wells)
    cushion('B9 rear bench cushion quilted', [1.06, .140, .48], [0, floorY + .24, 1.32], seatMat, .42);
    const rearBack = cushion('B9 rear seat backrest quilted', [1.06, .48, .140], [0, floorY + .49, 1.54], seatMat, .42);
    rearBack.rotation.x = .20;
    for (const rx of [-.35, 0, .35]) {
      cushion('B9 rear headrest', [.195, .125, .092], [rx, 1.075, 1.54], cognac, .55);
    }

    // ---- Multi-Tier Cognac/Carbon Door Cards & Rear Wheelhouse Tuck (tucked strictly inside exterior skin) ----
    for (const side of [-1, 1]) {
      const sideLabel = side < 0 ? 'Left' : 'Right';
      const frontSection = (): [number, number][] => [
        [side * .755, floorY + .02], [side * .755, .918], [side * .742, .918],
        [side * .738, .885], [side * .735, .780], [side * .735, .50], [side * .745, floorY + .02],
      ];
      push(surfaceLoft(sideLabel + ' front B9 closed door panel', [
        { at: -.94, ring: frontSection() },
        { at: -.34, ring: frontSection() },
        { at: .28, ring: frontSection() },
      ], softDark), softDark);

      const rearDoorBottom = (z: number) => z <= 1.00 ? floorY + .02 : T.MathUtils.lerp(floorY + .02, .70, (z - 1.00) / .32);
      const rearDoorX = (z: number) => z <= 1.00 ? .745 : .705;
      const rearSection = (z: number): [number, number][] => {
        const by = rearDoorBottom(z), bx = rearDoorX(z);
        return [
          [side * (z <= 1.00 ? .755 : .725), by], [side * .755, .918], [side * .742, .918],
          [side * .738, .885], [side * .735, .780], [side * .735, Math.max(by + .03, .650)], [side * bx, by],
        ];
      };
      push(surfaceLoft(sideLabel + ' rear B9 closed door panel', [
        { at: .34, ring: rearSection(.34) },
        { at: 1.00, ring: rearSection(1.00) },
        { at: 1.32, ring: rearSection(1.32) },
      ], softDark), softDark);

      cushion(sideLabel + ' B9 rear wheelhouse inner bolster', [.08, .28, .38], [side * .565, .64, 1.30], softDark, .45);

      for (const [front, z0, z1] of [[true, -.94, .28], [false, .34, 1.28]] as const) {
        const name = sideLabel + (front ? ' front' : ' rear');
        const mid = (z0 + z1) / 2, len = z1 - z0;
        // Saddle-brown white-stitched horizontal door mid insert
        push(surfaceGrid(name + ' B9 cognac door insert', 8, 4, (u, v) => [
          side * (.730 + .006 * (v - .5) ** 2),
          .68 + v * .125,
          z0 + .10 + u * (len - .20),
        ], doorCognac), doorCognac);
        bevel(name + ' B9 door brushed trim strip', [.010, .018, len * .80], [side * .738, .812, mid], satin, .003);
        // Sculpted angled diagonal cognac armrest & pull handle
        const arm = cushion(name + ' B9 door diagonal armrest', [.088, .058, len * .56], [side * .712, .555, mid - .02], cognac, .38);
        arm.rotation.x = .22;
        const grab = cushion(name + ' B9 diagonal grab handle', [.048, .044, .22], [side * .708, .630, z0 + .34], cognac, .42);
        grab.rotation.x = .42;
        // Brushed-silver sculpted door pull lever + gloss window pad
        bevel(name + ' B9 satin door release', [.014, .022, .106], [side * .732, .774, z0 + .28], satin, .006);
        bevel(name + ' B9 window switch pad', [.050, .012, .135], [side * .708, .592, z0 + .38], piano, .005);
        for (let i = 0; i < (front && side < 0 ? 4 : 1); i++) {
          bevel(name + ' B9 window rocker', [.018, .006, .020], [side * .706, .600, z0 + .34 + i * .026], satin, .002);
        }
        // Angled woven carbon inlay panel (front doors, matching Photo 3 & 4)
        if (front) {
          const carb = new T.Mesh(new T.PlaneGeometry(.42, .125), carbonMat);
          carb.name = name + ' B9 woven carbon door inlay';
          carb.position.set(side * .733, .592, z0 + .66);
          carb.rotation.y = -side * Math.PI / 2;
          carb.rotation.x = side * .18;
          root.add(carb);
        }
        const spk = new T.Mesh(new T.PlaneGeometry(.145, .098), speakerMat);
        spk.name = name + ' B9 speaker grille';
        spk.position.set(side * .738, .41, z0 + .25);
        spk.rotation.y = -side * Math.PI / 2;
        root.add(spk);
      }

      push(surfaceLoft(sideLabel + ' B9 door mirror sail closure', [
        { at: -.94, ring: [[side * .752, .85], [side * .752, .916], [side * .736, .912], [side * .734, .85]] },
        { at: -.78, ring: [[side * .752, .85], [side * .752, .918], [side * .736, .914], [side * .734, .85]] },
      ], softDark), softDark);
      push(magotanSweep(sideLabel + ' B9 interior A pillar',
        Array.from({ length: 16 }, (_, j) => magotanAPillarRing(side, j / 15, true).map(
          ([px, py, pz]) => [px * .925, py - .014, pz] as P)), headliner), headliner);
      push(surfaceLoft(sideLabel + ' B9 interior B pillar', [
        { at: .280, ring: [[side * .755, .29], [side * .758, .918], [side * .620, 1.385], [side * .602, 1.380], [side * .735, .916], [side * .730, .29]] },
        { at: .330, ring: [[side * .755, .29], [side * .758, .918], [side * .620, 1.385], [side * .602, 1.380], [side * .735, .916], [side * .730, .29]] },
      ], headliner), headliner);
      push(surfaceGrid(sideLabel + ' B9 interior C pillar', 16, 6, (u, v) => {
        const y = T.MathUtils.lerp(1.360, .945, u);
        const x = T.MathUtils.lerp(magotanSideGlassX(y) - .070, T.MathUtils.lerp(.575, .690, u), v);
        return [side * x, y, T.MathUtils.lerp(1.16 + .32 * u ** .6, 1.18 + .52 * u, v)];
      }, softDark), softDark);
    }

    // ---- Light-Grey Headliner, Visors, VW Overhead SOS Console & Mirror ----
    push(surfaceGrid('B9 complete inner roof lining', 18, 20, (u, v) => {
      const z = T.MathUtils.lerp(-.34, 1.12, u), x = (v * 2 - 1) * .612;
      return [x, magotanRoofHeight(z, x) - .028, z];
    }, headliner), headliner);
    push(magotanSweep('B9 windshield roof header', Array.from({ length: 25 }, (_, j) => {
      const [x, y, z] = magotanWindshieldPoint(1, j / 24);
      return [
        [x * .95, y - .010, z - .006], [x * .95, y - .010, z + .022],
        [x * .95, y - .032, z + .026], [x * .95, y - .032, z - .006],
      ] as P[];
    }), headliner), headliner);
    push(magotanBeam('B9 rear glass roof header', [-.612, 1.365, 1.115], [.612, 1.365, 1.115], .014, headliner), headliner);
    for (const sign of [-1, 1]) {
      cushion((sign < 0 ? 'Driver' : 'Passenger') + ' B9 sun visor', [.29, .018, .135], [sign * .37, 1.392, -.26], headliner, .30);
    }
    cushion('B9 overhead light & SOS console', [.205, .024, .155], [0, 1.402, -.18], piano, .36);
    const domePad = new T.Mesh(new T.PlaneGeometry(.175, .120), roofPanelMat);
    domePad.name = 'B9 overhead console panel';
    domePad.rotation.x = Math.PI / 2;
    domePad.position.set(0, 1.389, -.18);
    root.add(domePad);

    const cm = c.centerMirrorTransform!;
    push(magotanBeam('B9 interior mirror windshield stem', [0, 1.352, -.420], cm.position, .007, darkTrim), darkTrim);
    const mirrorHousing = bevel('B9 interior mirror housing',
      [cm.size[0] + .016, cm.size[1] + .016, cm.housingDepth],
      [cm.position[0], cm.position[1], cm.position[2]], piano, .012);
    mirrorHousing.rotation.set(...cm.rotation);
    mirrorHousing.position.add(new T.Vector3(0, 0, -.002).applyEuler(mirrorHousing.rotation));

    // ---- Steering column shroud & left indicator/wiper stalk ----
    const colStart = new T.Vector3(...c.steeringWheelPosition);
    const colEnd = new T.Vector3(...c.steeringColumnMountPosition!);
    const axis = colEnd.clone().sub(colStart);
    const column = new T.Mesh(new T.CylinderGeometry(.032, .046, axis.length(), 16), darkTrim);
    column.position.copy(colStart).add(colEnd).multiplyScalar(.5);
    column.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize());
    push(column, darkTrim);
    cushion('B9 steering column shroud', [.116, .084, .180], [driverX, c.steeringWheelPosition[1] - .036, -.425], softDark, .45);
    push(magotanBeam('B9 left indicator stalk', [driverX - .055, .762, -.342], [driverX - .162, .780, -.334], .009, darkTrim), darkTrim);
    cushion('B9 left stalk tip', [.030, .020, .020], [driverX - .172, .782, -.332], piano, .45);

    for (const [mat, parts] of buckets) {
      const label = mat === cognac || mat === seatMat || mat === doorCognac
        ? 'cognac leather'
        : mat === softDash || mat === softDark || mat === darkTrim || mat === rubber
          ? 'soft panels'
          : mat === piano || mat === hazardMat
            ? 'dark trim'
            : mat === satin || mat === graphite
              ? 'satin hardware'
              : mat === carpet
                ? 'carpet'
                : 'roof trim';
      target.add(magotanJoin('B9 cabin ' + label, parts, mat));
    }
  };

  if (assets) root.add(assets.section(c, 'magotan-cabin-static', buildStatic));
  else buildStatic(root);

  // ---- Sculpted 3D VW New-Gen 3-Spoke Wheel with Hollow Brushed-Silver V-Spoke Cradle ----
  const wheelButtons = new T.MeshStandardMaterial({
    map: tex.wheelButtons, emissive: 0xffffff, emissiveMap: tex.wheelButtons, emissiveIntensity: .16,
    roughness: .24, metalness: .12,
  });
  const buildWheel = (target: T.Group) => {
    const wheelLeather = new T.MeshStandardMaterial({ color: 0x171b22, roughness: .82 });
    const wheelSatin = new T.MeshStandardMaterial({ color: 0xc2ccd4, roughness: .24, metalness: .88, side: T.DoubleSide });

    const gripLeather = new T.MeshStandardMaterial({ map: tex.wheelGrip, roughness: .78 });
    const g = new T.TorusGeometry(c.steeringWheelRadius, c.steeringWheelRimTubeRadius, 14, 96);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) < -.132) p.setY(i, -.132 + (p.getY(i) + .132) * .40);
    }
    g.computeVertexNormals();
    const rim = new T.Mesh(g, gripLeather);
    rim.name = 'B9 flat-bottom leather steering wheel';
    target.add(rim);

    const seam: P[] = [];
    for (let i = 0; i <= 80; i++) {
      const theta = i / 80 * Math.PI * 2, r = c.steeringWheelRadius - .011;
      const y = Math.sin(theta) * r;
      seam.push([Math.cos(theta) * r, y < -.132 ? -.132 + (y + .132) * .40 : y, .012]);
    }
    target.add(magotanPath('B9 inner rim leather stitching', seam, .00065, wheelLeather));

    // Sculpted horizontal wing spokes + backlit multifunction pods + chrome edge accents
    const spokes: T.Mesh[] = [];
    const brightEdges: T.Mesh[] = [];
    for (const sign of [-1, 1]) {
      const outline: P[] = [
        [sign * .044, .016, 0], [sign * .102, .024, 0], [sign * .156, .017, 0],
        [sign * .156, -.029, 0], [sign * .105, -.033, 0], [sign * .048, -.033, 0],
      ];
      const rings = [[-.014, .92], [0, 1], [.018, .98], [.022, .92]].map(([z, sc]) =>
        outline.map(([ox, oy]) => [sign * .100 + (ox! - sign * .100) * sc!, -.008 + (oy! + .008) * sc!, z!] as P),
      );
      spokes.push(magotanSweep('B9 horizontal steering spoke', rings, wheelLeather));
      const pod = new T.Mesh(new T.PlaneGeometry(.058, .034), wheelButtons);
      pod.name = 'B9 multifunction wheel control pod';
      const uv = pod.geometry.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setX(i, (sign < 0 ? 0 : .5) + uv.getX(i) * .5);
      pod.position.set(sign * .106, -.004, .023);
      brightEdges.push(magotanPath('B9 satin multifunction pod edge', [
        [sign * .062, .022, .024], [sign * .125, .026, .024], [sign * .151, .010, .024],
        [sign * .145, -.025, .024], [sign * .067, -.033, .024],
      ], .0018, wheelSatin));
      const grip = magotanUpholstered('B9 steering thumb bolster', [.025, .038, .028], [sign * .145, .075, 0], wheelLeather, .68);
      grip.rotation.z = sign * .42; target.add(grip);
      target.add(pod);
    }
    target.add(magotanJoin('B9 steering horizontal spokes', spokes, wheelLeather));
    target.add(magotanJoin('B9 satin steering pod outlines', brightEdges, wheelSatin));

    // VW hollow U-cradle lower spoke frame in brushed silver + dark center opening (Photo 3 & 4)
    const uRail = magotanPath('B9 silver U-spoke frame', [
      [-.098, -.031, .018], [-.068, -.034, .018], [-.044, -.068, .014], [-.030, -.136, .012],
      [.030, -.136, .012], [.044, -.068, .014], [.068, -.034, .018], [.098, -.031, .018],
    ], .0036, wheelSatin);
    target.add(uRail);
    target.add(magotanPath('B9 lower spoke dark core', [
      [-.030, -.136, .002], [.030, -.136, .002],
    ], .011, wheelLeather));

    // Trapezoidal sculpted airbag hub + satin badge ring + VW emblem
    target.add(magotanUpholstered('B9 padded airbag hub', [.134, .112, .050], [0, .001, .016], wheelLeather, .52));
    const hubRing = new T.Mesh(new T.TorusGeometry(.029, .0026, 8, 32), wheelSatin);
    hubRing.position.set(0, .006, .042);
    target.add(hubRing);
    const badge = new T.Mesh(new T.CircleGeometry(.026, 28), magotanBadgeMaterial(false));
    badge.name = 'B9 wheel VW emblem';
    badge.position.set(0, .006, .043);
    target.add(badge);
  };

  rig.steeringWheelBase.position.set(...c.steeringWheelPosition);
  rig.steeringWheelBase.rotation.set(...c.steeringWheelRotation);
  root.add(rig.steeringWheelBase);
  rig.steeringWheelBase.add(rig.steeringWheelRotationGroup);
  if (assets) rig.steeringWheelRotationGroup.add(assets.section(c, 'magotan-steering-static', buildWheel));
  else buildWheel(rig.steeringWheelRotationGroup);

  // ---- Real B9 Right-Side Rotary Electronic DSG Column Selector ----
  const selectorMat = new T.MeshStandardMaterial({ color: 0x161b22, roughness: .34, metalness: .16 });
  rig.gearLever.name = 'B9 column electronic DSG selector';
  rig.gearLever.position.set(...c.gearLeverPosition);
  root.add(rig.gearLever);
  rig.gearLever.add(magotanBeam('B9 selector stalk shaft', [-.115, -.005, -.008], [0, 0, 0], .009, selectorMat));
  const rotaryGrip = new T.Mesh(new T.CylinderGeometry(.018, .017, .056, 20), piano);
  rotaryGrip.name = 'B9 rotary PRND column stalk';
  rotaryGrip.rotation.z = Math.PI / 2;
  rotaryGrip.position.set(.024, .002, 0);
  rig.gearLever.add(rotaryGrip);
  const rotaryCap = new T.Mesh(new T.CylinderGeometry(.017, .017, .008, 20), satin);
  rotaryCap.rotation.z = Math.PI / 2;
  rotaryCap.position.set(.054, .002, 0);
  rig.gearLever.add(rotaryCap);

  // ---- 10.25" Digital Cockpit, 15" MIB4 Floating Center Screen & 11.6" Passenger Screen ----
  const instrument = new InstrumentCluster(c.instrumentCluster, assets);
  instrument.position.set(...c.instrumentClusterTransform.position);
  instrument.rotation.set(...c.instrumentClusterTransform.rotation);
  root.add(instrument);

  const center = new MagotanB9CenterDisplay();
  const passenger = new MagotanB9PassengerDisplay();
  const centerMat = magotanScreenMaterial(center.texture);
  const passengerMat = magotanScreenMaterial(passenger.texture);

  const centerGroup = new T.Group();
  centerGroup.name = 'B9 15 inch floating center screen';
  centerGroup.position.set(.022, .942, -.490);
  centerGroup.rotation.set(-.10, .09, 0);
  centerGroup.add(magotanBevel('B9 15 inch floating center screen independent housing', [.354, .204, .018], [0, 0, -.010], darkTrim, .009));
  centerGroup.add(magotanBevel('B9 15 inch center screen chrome outer collar', [.358, .208, .005], [0, 0, -.002], satin, .009));
  const screen = new T.Mesh(new T.PlaneGeometry(.342, .192), centerMat);
  screen.name = 'B9 15 inch floating center screen live display';
  screen.position.z = .003;
  centerGroup.add(screen);
  root.add(centerGroup);

  const passGroup = new T.Group();
  passGroup.name = 'B9 11.6 inch passenger screen';
  passGroup.position.set(.435, .912, -.508);
  passGroup.rotation.set(-.09, -.03, 0);
  passGroup.add(magotanBevel('B9 11.6 inch passenger screen independent housing', [.268, .154, .014], [0, 0, -.008], piano, .007));
  passGroup.add(magotanBevel('B9 11.6 inch passenger screen satin frame', [.271, .157, .004], [0, 0, -.002], graphite, .007));
  const passScreen = new T.Mesh(new T.PlaneGeometry(.256, .144), passengerMat);
  passScreen.name = 'B9 11.6 inch passenger screen live display';
  passScreen.position.z = .003;
  passGroup.add(passScreen);
  root.add(passGroup);

  // ---- Refined Warm Golden-Amber & Ice-Accent B9 Ambient Light Guides ----
  const profile = c.interiorAmbientLighting!;
  const ambient = new T.MeshStandardMaterial({
    color: 0x1c170e, emissive: profile.color, emissiveIntensity: 0, roughness: .60, toneMapped: false,
  });
  const ribbons: T.Mesh[] = [
    magotanPath('B9 indirect dashboard ribbon', [[-.76, .838, -.514], [0, .838, -.514], [.76, .838, -.514]], .0016, ambient),
    magotanPath('B9 console left ambient ribbon', [[-.134, .584, -.41], [-.134, .584, .34]], .0014, ambient),
    magotanPath('B9 console right ambient ribbon', [[.134, .584, -.41], [.134, .584, .34]], .0014, ambient),
  ];
  for (const side of [-1, 1]) {
    for (const [z0, z1] of [[-.90, .24], [.36, 1.28]]) {
      ribbons.push(magotanPath('B9 door ambient ribbon', [[side * .768, .808, z0!], [side * .768, .808, z1!]], .0016, ambient));
    }
  }
  root.add(magotanJoin('B9 dashboard and four-door ambient guides', ribbons, ambient));

  const footwellDriver = new T.PointLight(profile.color, 0, .85, 2);
  footwellDriver.position.set(driverX, .44, -.54);
  const footwellPass = new T.PointLight(profile.color, 0, .85, 2);
  footwellPass.position.set(-driverX, .44, -.54);
  const consoleSpill = new T.PointLight(profile.color, 0, 1.15, 2);
  consoleSpill.position.set(.04, .70, -.26);
  root.add(footwellDriver, footwellPass, consoleSpill);

  let level = 0;
  return {
    instrument,
    center,
    screen,
    passenger,
    update(t: InstrumentTelemetry, dt: number) {
      center.update(t, dt);
      passenger.update(t, dt);
      const on = t.ignitionOn ?? t.engineRunning ?? true;
      const day = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);
      const lampsOn = !!(t.indicators?.positionLights || t.indicators?.headlights || t.indicators?.highBeam);
      const target = cabinAmbientTarget(profile, on, lampsOn, day);
      level = T.MathUtils.damp(level, target, profile.fadeResponse, dt);
      ambient.emissiveIntensity = level;
      const ratio = profile.nightIntensity > 0 ? level / profile.nightIntensity : 0;
      footwellDriver.intensity = profile.footwellIntensity * ratio;
      footwellPass.intensity = profile.footwellIntensity * ratio;
      consoleSpill.intensity = (profile.dashboardFillIntensity ?? .04) * ratio;
      switchConsoleMat.emissiveIntensity = on ? (lampsOn ? .42 : .18) : 0;
      lightPanelMat.emissiveIntensity = on ? (lampsOn ? .42 : .18) : 0;
      wheelButtons.emissiveIntensity = on ? (lampsOn ? .35 : .14) : 0;
      centerMat.emissiveIntensity = on ? .54 + .16 * day : 0;
      passengerMat.emissiveIntensity = on ? .50 + .16 * day : 0;
    },
    click(raycaster: T.Raycaster) {
      const hit = raycaster.intersectObject(screen, false)[0];
      return hit?.uv ? center.click(hit.uv) : false;
    },
    cyclePage() {
      center.cyclePage();
    },
  };
}
