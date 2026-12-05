import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { InstrumentCluster, type InstrumentTelemetry } from './InstrumentCluster';
import { DenzaZ9GTDisplay, DenzaZ9GTPassengerDisplay } from './DenzaZ9GTDmDisplays';
import { denzaBodySample, denzaCanopyPoint, denzaWindshieldBase } from './DenzaZ9GTDmExterior';
import { surfaceGrid, surfaceLoft, surfaceRounded } from './SurfaceVehicleGeometry';
import {
  ATLAS_CELL,
  createDenzaControlAtlas,
  denzaAmbientFalloff,
  denzaAmbientWash,
  denzaCarbonTextures,
  denzaDevialetGrilleTexture,
  denzaLeatherBump,
  denzaQuiltedLavaLeather,
  mapAtlasUV,
} from './DenzaZ9GTCabinMaterials';
import { buildDenzaZ9GTSteeringWheel } from './DenzaZ9GTSteeringWheel';
import type { VehicleVisualConfig, Vector3Tuple as P } from './VehicleVisualConfig';

/** Smooth organic superellipsoid upholstery with triplanar meter-scaled UVs (zero polar UV pinching). */
function upholstery(name: string, size: P, p: P, material: T.Material, roundness = 0.50, uvScale = 2.4): T.Mesh {
  const geo = new T.SphereGeometry(1, 22, 14);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const r = (v: number, d: number) => Math.sign(v) * Math.pow(Math.abs(v), roundness) * d * 0.5;
    pos.setXYZ(i, r(pos.getX(i), size[0]), r(pos.getY(i), size[1]), r(pos.getZ(i), size[2]));
  }
  geo.computeVertexNormals();
  // Replace polar sphere UVs with clean world-meter triplanar UVs so diamond quilting never pinches
  const nrm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
    if (ay >= ax && ay >= az) uv.setXY(i, x * uvScale, z * uvScale);
    else if (ax >= az) uv.setXY(i, z * uvScale, y * uvScale);
    else uv.setXY(i, x * uvScale, y * uvScale);
  }
  uv.needsUpdate = true;
  const m = new T.Mesh(geo, material);
  m.name = name; m.position.set(...p);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

function joinCabin(name: string, parts: T.Mesh[], material: T.Material, shadow = true): T.Mesh {
  const geometries = parts.map(part => {
    part.updateMatrix();
    let g = part.geometry.clone().applyMatrix4(part.matrix);
    if (g.index) { const idx = g; g = g.toNonIndexed(); idx.dispose(); }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const n = g.getAttribute('position').count;
      g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(n * 2), 2));
    }
    part.geometry.dispose();
    return g;
  });
  const merged = mergeGeometries(geometries, false)!;
  geometries.forEach(g => g.dispose());
  const mesh = new T.Mesh(merged, material);
  mesh.name = name; mesh.castShadow = shadow; mesh.receiveShadow = shadow;
  return mesh;
}

/**
 * 2026 Denza Z9GT DM 易三方闪充尊荣型 Zero-Clipping Luxury GT Cabin.
 * Every exterior-facing interior surface (upper dash, A/B/C pillars, panoramic roof rails,
 * front/rear door cards) is derived directly from denzaBodySample / denzaCanopyPoint with
 * strict inward clearances (>= 32..62 mm inside exterior skin/glass), and every dashboard
 * layer follows ONE monotonic dashCurve(x) Z-stack with zero mesh intersection.
 */
export function buildDenzaZ9GTDmCabin(root: T.Group, c: VehicleVisualConfig, rig: {
  steeringWheelBase: T.Group; steeringWheelRotationGroup: T.Group; gearLever: T.Group;
}) {
  // ── HIGH-RES PROCEDURAL PBR MATERIALS ─────────────────────────────────────
  const leatherBump = denzaLeatherBump();
  const quilted = denzaQuiltedLavaLeather();
  const carbonTex = denzaCarbonTextures();
  const devialetTex = denzaDevialetGrilleTexture();
  const controlAtlas = createDenzaControlAtlas();
  const ambientFalloffTex = denzaAmbientFalloff();

  const lavaSmooth = new T.MeshStandardMaterial({
    color: c.body.interiorColor, roughness: 0.60, metalness: 0.04,
    bumpMap: leatherBump, bumpScale: 0.002, side: T.DoubleSide,
  });
  const lavaQuilted = new T.MeshStandardMaterial({
    color: quilted.map ? 0xffffff : c.body.interiorColor,
    map: quilted.map ?? undefined,
    bumpMap: quilted.bumpMap ?? leatherBump,
    bumpScale: 0.0055,
    roughness: 0.62,
    metalness: 0.04,
    side: T.DoubleSide,
  });
  const obsidian = new T.MeshStandardMaterial({
    color: 0x151920, roughness: 0.76, metalness: 0.03,
    bumpMap: leatherBump, bumpScale: 0.0018, side: T.DoubleSide,
  });
  const carbon = new T.MeshPhysicalMaterial({
    color: 0xffffff,
    map: carbonTex.map,
    bumpMap: carbonTex.bumpMap,
    bumpScale: 0.0022,
    roughness: 0.22,
    metalness: 0.22,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
    side: T.DoubleSide,
  });
  const carpet = new T.MeshStandardMaterial({ color: 0x101318, roughness: 0.96, metalness: 0, side: T.DoubleSide });
  const headliner = new T.MeshStandardMaterial({ color: 0x22262e, roughness: 0.94, metalness: 0, side: T.DoubleSide });
  const piano = new T.MeshPhysicalMaterial({
    color: 0x080b10, roughness: 0.12, metalness: 0.16, clearcoat: 0.80, clearcoatRoughness: 0.08, side: T.DoubleSide,
  });
  const satin = new T.MeshStandardMaterial({ color: 0xbcc6ce, metalness: 0.84, roughness: 0.24, side: T.DoubleSide });
  const boostRed = new T.MeshStandardMaterial({ color: 0xd92228, metalness: 0.72, roughness: 0.22 });
  const devialetMat = new T.MeshStandardMaterial({
    color: devialetTex ? 0xffffff : 0xadb7c0,
    map: devialetTex ?? undefined,
    metalness: 0.76,
    roughness: 0.30,
  });
  const controlFace = new T.MeshStandardMaterial({
    color: controlAtlas.map ? 0xffffff : 0x1a2028,
    map: controlAtlas.map ?? undefined,
    emissive: 0xffffff,
    emissiveMap: controlAtlas.emissiveMap ?? undefined,
    emissiveIntensity: 0.35,
    roughness: 0.26,
    metalness: 0.12,
  });

  // Concealed LED filament core + soft additive indirect light-wash material
  const ambientCore = new T.MeshStandardMaterial({
    color: 0x1e0f12, emissive: 0x36b2ff, emissiveIntensity: 0, roughness: 0.35, toneMapped: false,
  });
  const ambientWashMat = new T.MeshBasicMaterial({
    color: 0x36b2ff,
    alphaMap: ambientFalloffTex,
    transparent: true,
    opacity: 0,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide,
  });
  const backlight = new T.MeshStandardMaterial({
    color: 0x1c222a, emissive: 0xe6f2ff, emissiveIntensity: 0, roughness: 0.38, toneMapped: false,
  });

  const lavaSmoothParts: T.Mesh[] = [];
  const lavaQuiltParts: T.Mesh[] = [];
  const obsidianParts: T.Mesh[] = [];
  const carbonParts: T.Mesh[] = [];
  const carpetParts: T.Mesh[] = [];
  const headlinerParts: T.Mesh[] = [];
  const pianoParts: T.Mesh[] = [];
  const satinParts: T.Mesh[] = [];
  const ambientCoreParts: T.Mesh[] = [];
  const backlightParts: T.Mesh[] = [];

  // ── 1. SINGLE-SPINE MONOTONIC WRAPAROUND DASHBOARD (ZERO LAYER CLIPPING!) ─
  // Curves gently forward toward the doors so screens, carbon blade, lower red leather & doors align seamlessly!
  const dashZ = (x: number): number => -0.560 - 0.055 * Math.pow(Math.abs(x) / 0.84, 2.2);
  const dashRise = (x: number): number => 0.012 * Math.pow(Math.abs(x) / 0.84, 2.0);

  // Cabin floor & footwell firewall (strictly inside outer body sill >= 0.235 m)
  const floor = new T.Mesh(new T.BoxGeometry(1.68, 0.026, 2.68), carpet);
  floor.name = 'Denza Z9GT carpet floor';
  floor.position.set(0, 0.242, 0.28);
  floor.receiveShadow = true;
  root.add(floor);

  const firewall = surfaceLoft('Denza Z9GT enclosed firewall', [-0.82, -0.40, 0, 0.40, 0.82].map(x => ({
    at: x,
    ring: [[0.242, -0.96], [0.260, -0.84], [0.520, -0.78], [0.760, -0.74], [0.890, -0.98], [0.740, -1.02]],
  })), carpet, 'x');
  carpetParts.push(firewall);

  // Alloy sport pedals
  const brakePedal = surfaceRounded('Brake pedal', [0.088, 0.052, 0.014], [-0.47, 0.39, -0.82], satin, 0.005);
  brakePedal.rotation.x = -0.26;
  const accelPedal = surfaceRounded('Accel pedal', [0.044, 0.118, 0.014], [-0.33, 0.38, -0.825], satin, 0.005);
  accelPedal.rotation.x = -0.32;
  satinParts.push(brakePedal, accelPedal);

  // Layer 0: Upper Alcantara dashboard cowl top strictly tucked BELOW exterior windshield base!
  obsidianParts.push(surfaceGrid('Denza Z9GT padded upper dash cowl', 28, 8, (u, v) => {
    const x = (u * 2 - 1) * 0.845;
    const wb = denzaWindshieldBase(x / 0.88);
    const zBack = dashZ(x) - 0.010;
    const yBack = 0.942 + dashRise(x);
    const zFront = wb[2] + 0.045;
    const yFront = wb[1] - 0.032; // strictly 32 mm below exterior glass!
    const arch = 0.014 * Math.sin(v * Math.PI);
    return [x, T.MathUtils.lerp(yBack, yFront, v) + arch, T.MathUtils.lerp(zBack, zFront, v)];
  }, obsidian));

  // AR-HUD dark optical projector well flush on upper cowl
  pianoParts.push(surfaceGrid('AR-HUD optical projector well', 2, 6, (u, v) => {
    const x = T.MathUtils.lerp(-0.56, -0.26, v);
    const z = T.MathUtils.lerp(-0.84, -0.70, u);
    return [x, 0.935, z];
  }, piano));

  // Layer 1: Symmetrical Gloss-Black Optical Screen Wing (y = 0.830 .. 0.942, z = dashZ + 0.004)
  pianoParts.push(surfaceGrid('Denza Z9GT symmetrical gloss screen wing', 28, 3, (u, v) => {
    const x = (u * 2 - 1) * 0.835;
    return [x, T.MathUtils.lerp(0.830, 0.942, v) + dashRise(x), dashZ(x) + 0.004];
  }, piano));

  // Layer 2: Continuous 2x2 Twill Carbon Fiber GT Fascia Blade strictly BELOW screen wing (y = 0.785 .. 0.829)
  carbonParts.push(surfaceGrid('Denza Z9GT carbon fiber fascia blade', 28, 2, (u, v) => {
    const x = (u * 2 - 1) * 0.835;
    return [x, T.MathUtils.lerp(0.785, 0.829, v) + dashRise(x), dashZ(x) + 0.010];
  }, carbon));

  // Crisp satin titanium hairline borders framing screen wing & carbon blade
  for (const [yPos, zOff] of [[0.942, 0.008], [0.830, 0.013], [0.784, 0.014]] as const) {
    satinParts.push(surfaceGrid('Dash satin blade', 26, 1, (u, v) => {
      const x = (u * 2 - 1) * 0.835;
      return [x, yPos + v * 0.006 + dashRise(x), dashZ(x) + zOff];
    }, satin));
  }

  // Layer 3: Sculpted Lava Red Lower Dashboard strictly BELOW carbon blade (y = 0.675 .. 0.784)
  const lowerDash = surfaceLoft('Denza Z9GT lower Lava Red dashboard', [-0.84, -0.60, -0.30, 0, 0.30, 0.60, 0.84].map(x => {
    const z = dashZ(x), dy = dashRise(x);
    return {
      at: x,
      ring: [
        [0.675 + dy, z - 0.14],
        [0.688 + dy, z - 0.03],
        [0.732 + dy, z + 0.008],
        [0.783 + dy, z + 0.008],
        [0.783 + dy, z - 0.16],
      ],
    };
  }), lavaSmooth, 'x');
  root.add(lowerDash);

  // Concealed Dashboard Ambient LED Cove + Indirect Light Wash spilling down onto red leather!
  ambientCoreParts.push(surfaceGrid('Dash ambient LED core', 24, 1, (u, v) => {
    const x = (u * 2 - 1) * 0.82;
    return [x, 0.782 + v * 0.004 + dashRise(x), dashZ(x) + 0.016];
  }, ambientCore));
  root.add(denzaAmbientWash('Dash indirect ambient wash', 5, 22, (u, v) => {
    const x = (v * 2 - 1) * 0.81;
    return [x, T.MathUtils.lerp(0.782, 0.708, u) + dashRise(x), dashZ(x) + 0.016 - 0.006 * u];
  }, ambientWashMat));

  // Air Vents: Outer left/right vertical chrome vents + Twin center horizontal slim vents BELOW 17.3" screen!
  for (const vx of [-0.745, 0.745]) {
    const vz = dashZ(vx);
    const vy = 0.884 + dashRise(vx);
    const frame = surfaceRounded('Outer vertical vent frame', [0.062, 0.106, 0.014], [vx, vy, vz + 0.012], satin, 0.006);
    frame.rotation.y = vx < 0 ? 0.12 : -0.12;
    satinParts.push(frame);
    const face = new T.Mesh(new T.PlaneGeometry(0.048, 0.092), controlFace);
    mapAtlasUV(face, ATLAS_CELL.airVent);
    face.position.set(vx, vy, vz + 0.020);
    face.rotation.y = vx < 0 ? 0.12 : -0.12;
    root.add(face);
  }
  for (const vx of [-0.092, 0.112]) {
    const vz = dashZ(vx);
    const vy = 0.764;
    satinParts.push(surfaceRounded('Center horizontal vent frame', [0.142, 0.036, 0.014], [vx, vy, vz + 0.018], satin, 0.005));
    const face = new T.Mesh(new T.PlaneGeometry(0.024, 0.128), controlFace);
    mapAtlasUV(face, ATLAS_CELL.airVent);
    face.position.set(vx, vy, vz + 0.026);
    face.rotation.z = Math.PI / 2;
    root.add(face);
  }

  // Sleek brushed aluminum mounting arm supporting floating 17.3" DiLink screen
  satinParts.push(surfaceRounded('Center screen mount arm', [0.082, 0.046, 0.088], [0.01, 0.892, -0.525], satin, 0.010));

  // ── 2. SINGLE-PIECE LOFTED 2026 OPEN CENTER TUNNEL (ZERO OVERLAPPING SLABS) ─
  // Smooth continuous Lava Red leather console tunnel rising seamlessly from carpet floor to y = 0.640
  const tunnel = surfaceLoft('Denza Z9GT sculpted center tunnel', [
    { at: -0.54, ring: [[-0.140, 0.255], [0.160, 0.255], [0.178, 0.618], [0.160, 0.640], [-0.140, 0.640], [-0.158, 0.618]] },
    { at: -0.22, ring: [[-0.132, 0.255], [0.152, 0.255], [0.184, 0.618], [0.164, 0.642], [-0.144, 0.642], [-0.164, 0.618]] },
    { at:  0.22, ring: [[-0.126, 0.255], [0.146, 0.255], [0.180, 0.612], [0.162, 0.638], [-0.142, 0.638], [-0.160, 0.612]] },
    { at:  0.70, ring: [[-0.120, 0.255], [0.140, 0.255], [0.172, 0.602], [0.155, 0.630], [-0.135, 0.630], [-0.152, 0.602]] },
  ], lavaSmooth, 'z');
  root.add(tunnel);

  // Indirect ambient wash softly illuminating left & right Lava Red console flanks
  for (const side of [-1, 1]) {
    const cx = 0.01 + side * 0.168;
    ambientCoreParts.push(surfaceRounded('Console ambient LED', [0.004, 0.004, 0.72], [cx, 0.630, -0.10], ambientCore, 0.001));
    root.add(denzaAmbientWash(`Console ${side < 0 ? 'left' : 'right'} ambient wash`, 4, 8, (u, v) => [
      0.01 + side * (0.172 + 0.006 * Math.sin(u * Math.PI)),
      T.MathUtils.lerp(0.628, 0.515, u),
      T.MathUtils.lerp(-0.46, 0.26, v),
    ], ambientWashMat));
  }

  // ONE clean satin perimeter rim + ONE 2x2 twill carbon top island strictly above tunnel (y = 0.642 .. 0.654)
  satinParts.push(surfaceRounded('Console satin top rim', [0.312, 0.014, 0.82], [0.01, 0.643, -0.10], satin, 0.014));
  const consoleDeck = surfaceRounded('Console 2x2 carbon deck', [0.292, 0.012, 0.79], [0.01, 0.651, -0.10], carbon, 0.012);
  // Apply uniform meter-scaled planar UVs so 2x2 carbon weave displays crisp diagonal squares instead of stripes
  const cdPos = consoleDeck.geometry.getAttribute('position');
  const cdUv = consoleDeck.geometry.getAttribute('uv');
  for (let i = 0; i < cdPos.count; i++) {
    cdUv.setXY(i, cdPos.getX(i) * 2.2, cdPos.getZ(i) * 2.2);
  }
  cdUv.needsUpdate = true;
  carbonParts.push(consoleDeck);

  // Dual 50W Flocked Wireless Phone Charger Pad (high-res textured Qi coils, recessed forward)
  const qiPad = new T.Mesh(new T.PlaneGeometry(0.256, 0.210), controlFace);
  mapAtlasUV(qiPad, ATLAS_CELL.wirelessPad);
  qiPad.position.set(0.01, 0.6585, -0.355);
  qiPad.rotation.x = -Math.PI / 2;
  root.add(qiPad);

  // 2026 Relocated Backlit 6-Key Physical Shortcut Bar (EV/HEV, MODE, 云辇-A, △, HOLD, A/C)
  const toggleBar = new T.Mesh(new T.PlaneGeometry(0.258, 0.052), controlFace);
  mapAtlasUV(toggleBar, ATLAS_CELL.consoleBar);
  toggleBar.position.set(0.01, 0.6585, -0.175);
  toggleBar.rotation.x = -Math.PI / 2;
  root.add(toggleBar);

  // Recessed Dual Cupholders (dark wells + brushed satin perimeter rings)
  const cupRingGeo = new T.TorusGeometry(0.041, 0.0038, 8, 24);
  cupRingGeo.rotateX(Math.PI / 2);
  for (const cz of [-0.035, 0.078]) {
    const well = new T.Mesh(new T.CircleGeometry(0.039, 22), carpet);
    well.rotation.x = -Math.PI / 2;
    well.position.set(0.01, 0.6582, cz);
    carpetParts.push(well);
    const ring = new T.Mesh(cupRingGeo.clone(), satin);
    ring.position.set(0.01, 0.6592, cz);
    satinParts.push(ring);
  }

  // Organic Pillowed Lava Red Central GT Armrest (houses chilled compartment)
  root.add(upholstery('Denza Z9GT pillowed Lava Red armrest', [0.315, 0.095, 0.43], [0.01, 0.688, 0.455], lavaQuilted, 0.44));

  // ── 3. ZERO-CLIPPING SCULPTED DOORS, INNER PILLARS & OPEN PANORAMIC ROOF FRAME ──
  // Every door & pillar coordinate is derived from denzaBodySample / denzaCanopyPoint to seal
  // beltlines and pillars cleanly inside the exterior glass with zero green sheetmetal leaks!
  for (const side of [-1, 1] as const) {
    const doorInX = (z: number, extraInset = 0) => side * (denzaBodySample(z)[3]! - 0.044 - extraInset);
    const doorBeltY = (z: number) => denzaBodySample(z)[2]! + 0.006;
    // Keep rear door panels strictly above the rear wheelhouse arch so zero interior leather enters the wheel well!
    const wheelArchClearY = (z: number) => {
      const dz = z - 1.5625;
      const r = 0.455;
      return Math.abs(dz) < r ? 0.369 + Math.sqrt(Math.max(0, r * r - dz * dz)) + 0.02 : 0.245;
    };

    // Lower door sill carpet trim (ends cleanly ahead of rear wheelhouse at z = 1.08)
    carpetParts.push(surfaceGrid('Sill carpet trim', 8, 2, (u, v) => {
      const z = T.MathUtils.lerp(-0.96, 1.08, u);
      return [doorInX(z, 0.008), T.MathUtils.lerp(0.245, 0.450, v), z];
    }, carpet));

    for (const [z0, z1, isFront] of [[-0.98, 0.25, true], [0.33, 1.38, false]] as const) {
      // Swept padded Alcantara upper door rail hugging the window weatherstrip cleanly
      obsidianParts.push(surfaceGrid('Swept upper door cap', 12, 3, (u, v) => {
        const z = T.MathUtils.lerp(z0, z1, u);
        const yTop = doorBeltY(z);
        return [doorInX(z, 0.022 * (1 - v) - 0.004 * v), yTop - 0.088 * (1 - v) + 0.012 * Math.sin(v * Math.PI), z];
      }, obsidian));

      // Seamless 2x2 Carbon Fiber horizontal door blade aligning with dashboard carbon blade
      carbonParts.push(surfaceGrid('Door carbon accent blade', 10, 1, (u, v) => {
        const z = T.MathUtils.lerp(z0 + 0.04, z1 - 0.04, u);
        const y = doorBeltY(z) - 0.118 + v * 0.032;
        return [doorInX(z, 0.026), y, z];
      }, carbon));

      // Concealed door ambient LED cove + soft indirect light wash spilling onto quilted Lava Red insert!
      ambientCoreParts.push(surfaceGrid('Door ambient LED core', 10, 1, (u, v) => {
        const z = T.MathUtils.lerp(z0 + 0.06, z1 - 0.06, u);
        const y = doorBeltY(z) - 0.123 + v * 0.0045;
        return [doorInX(z, 0.030), y, z];
      }, ambientCore));
      root.add(denzaAmbientWash(`Door ${side < 0 ? 'L' : 'R'} ${isFront ? 'F' : 'R'} ambient wash`, 5, 12, (u, v) => {
        const z = T.MathUtils.lerp(z0 + 0.06, z1 - 0.06, v);
        const y0 = doorBeltY(z) - 0.125;
        const y1 = Math.max(y0 - 0.145, wheelArchClearY(z));
        return [doorInX(z, 0.033 - 0.006 * u), T.MathUtils.lerp(y0, y1, u), z];
      }, ambientWashMat));

      // Curved diamond-quilted Lava Red leather center door panel (meter-scaled UVs, arch-cleared!)
      const qPanel = surfaceGrid('Quilted Lava Red door insert', 12, 4, (u, v) => {
        const z = T.MathUtils.lerp(z0, z1, u);
        const yTop = doorBeltY(z) - 0.118;
        const yBot = Math.max(0.545, wheelArchClearY(z));
        return [doorInX(z, 0.018 + 0.012 * Math.sin(v * Math.PI)), T.MathUtils.lerp(Math.min(yBot, yTop - 0.02), yTop, v), z];
      }, lavaQuilted);
      const qUv = qPanel.geometry.getAttribute('uv');
      for (let i = 0; i < qUv.count; i++) {
        qUv.setXY(i, qUv.getX(i) * (z1 - z0) * 2.4, qUv.getY(i) * 0.30 * 2.4);
      }
      qUv.needsUpdate = true;
      lavaQuiltParts.push(qPanel);

      // Lower dark door map-pocket skin (strictly cleared above rear wheel arch!)
      obsidianParts.push(surfaceGrid('Lower door trim', 10, 2, (u, v) => {
        const z = T.MathUtils.lerp(z0, isFront ? z1 : 1.12, u);
        const yBot = Math.max(0.380, wheelArchClearY(z));
        return [doorInX(z, 0.014), T.MathUtils.lerp(Math.min(yBot, 0.54), 0.550, v), z];
      }, obsidian));

      // Organic pillowed Lava Red door armrest
      const zMid = (z0 + z1) * 0.5 + (isFront ? 0.18 : 0.04);
      root.add(upholstery('Door padded armrest', [0.108, 0.056, isFront ? 0.56 : 0.44],
        [doorInX(zMid, 0.064), 0.725, zMid], lavaSmooth, 0.46));

      // Sculpted metallic door release pull handle
      const zRel = z0 + (isFront ? 0.38 : 0.28);
      satinParts.push(surfaceRounded('Door release handle', [0.020, 0.022, 0.132],
        [doorInX(zRel, 0.042), doorBeltY(zRel) - 0.092, zRel], satin, 0.008));

      // Devialet brushed micro-perforated metallic speaker grille (strictly inside door skin!)
      const zSpk = z0 + (isFront ? 0.36 : 0.26);
      const spk = new T.Mesh(new T.CircleGeometry(isFront ? 0.068 : 0.056, 22), devialetMat);
      spk.position.set(doorInX(zSpk, 0.032), 0.505, zSpk);
      spk.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      root.add(spk);

      if (isFront) {
        const zWin = -0.18;
        if (side < 0) {
          // Driver door master 4-window & mirror backlit switch pod
          const winPod = surfaceRounded('Driver window switch pod', [0.048, 0.012, 0.175],
            [doorInX(zWin, 0.068), 0.752, zWin], piano, 0.005);
          pianoParts.push(winPod);
          const winDecal = new T.Mesh(new T.PlaneGeometry(0.160, 0.040), controlFace);
          mapAtlasUV(winDecal, ATLAS_CELL.doorSwitch);
          winDecal.position.set(doorInX(zWin, 0.068), 0.759, zWin);
          winDecal.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
          root.add(winDecal);
        } else {
          // Passenger door sleek single window switch
          pianoParts.push(surfaceRounded('Passenger window switch pod', [0.036, 0.011, 0.072],
            [doorInX(zWin, 0.068), 0.752, zWin], piano, 0.005));
          satinParts.push(surfaceRounded('Passenger window toggle', [0.018, 0.008, 0.028],
            [doorInX(zWin, 0.068), 0.759, zWin], satin, 0.003));
        }

        // Devialet upper door-sail tweeter grille
        const tw = new T.Mesh(new T.CircleGeometry(0.026, 16), devialetMat);
        tw.position.set(doorInX(-0.78, 0.040), doorBeltY(-0.78) - 0.046, -0.78);
        tw.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
        root.add(tw);
      }
    }

    // Rear quarter interior obsidian trim panel strictly above rear wheelhouse arch!
    obsidianParts.push(surfaceGrid('Rear quarter interior trim', 8, 3, (u, v) => {
      const z = T.MathUtils.lerp(1.38, 2.04, u);
      const yTop = doorBeltY(z);
      const yBot = Math.max(0.54, wheelArchClearY(z));
      return [doorInX(z, 0.012), T.MathUtils.lerp(Math.min(yBot, yTop - 0.04), yTop, v), z];
    }, obsidian));

    // Snug Alcantara Inner A-pillar wrap bridging windshield edge to side glass (ZERO wire gap or green edge!)
    headlinerParts.push(surfaceGrid('Inner A-pillar fabric trim', 14, 4, (u, v) => {
      const z = T.MathUtils.lerp(-1.06, -0.34, u);
      const a = side * T.MathUtils.lerp(0.935, 0.996, v);
      const p = denzaCanopyPoint(a, z);
      const depth = 0.018 * Math.sin(v * Math.PI);
      return [p[0] - side * (0.010 + depth * 0.6), p[1] - 0.016 - depth * 0.8, p[2] + 0.012];
    }, headliner));

    // Inner B-pillar wraparound garnish seamlessly overlapping front & rear doors
    obsidianParts.push(surfaceGrid('Inner B-pillar garnish', 8, 3, (u, v) => {
      const z = T.MathUtils.lerp(0.225, 0.355, v);
      const b = denzaBodySample(z);
      const top = denzaCanopyPoint(side * 0.96, z);
      return [
        T.MathUtils.lerp(side * (b[3]! - 0.048), top[0] - side * 0.014, u),
        T.MathUtils.lerp(0.36, top[1] - 0.018, u),
        z,
      ];
    }, obsidian));

    // Inner C-pillar & D-pillar trim cleanly sealing rear quarter glass to tailgate header
    headlinerParts.push(surfaceGrid('Inner C-D pillar trim', 10, 4, (u, v) => {
      const z = T.MathUtils.lerp(1.84, 2.30, v);
      const b = denzaBodySample(z);
      const top = denzaCanopyPoint(side * 0.94, z);
      return [
        T.MathUtils.lerp(side * (b[3]! - 0.052), top[0] - side * 0.018, u),
        T.MathUtils.lerp(b[2]! - 0.01, top[1] - 0.022, u),
        z,
      ];
    }, headliner));

    // Panoramic Roof Side Cantrail Liner (KEEPS PANORAMIC GLASS APERTURE OPEN!)
    headlinerParts.push(surfaceGrid('Panoramic roof side rail', 16, 2, (u, v) => {
      const z = T.MathUtils.lerp(-0.38, 1.66, u);
      const p = denzaCanopyPoint(side * T.MathUtils.lerp(0.84, 0.97, v), z);
      return [p[0], p[1] - 0.022, p[2]];
    }, headliner));
  }

  // Front Windshield Header + Overhead Dome Console + Sun Visors (strictly inset inside canopy!)
  headlinerParts.push(surfaceGrid('Front windshield header', 4, 12, (u, v) => {
    const a = (v * 2 - 1) * 0.96;
    const z = T.MathUtils.lerp(-0.42, -0.16, u);
    const p = denzaCanopyPoint(a, z);
    return [p[0], p[1] - 0.022, p[2]];
  }, headliner));
  headlinerParts.push(surfaceGrid('Rear tailgate header', 4, 10, (u, v) => {
    const a = (v * 2 - 1) * 0.92;
    const z = T.MathUtils.lerp(1.52, 1.72, u);
    const p = denzaCanopyPoint(a, z);
    return [p[0], p[1] - 0.024, p[2]];
  }, headliner));

  // Sleek flush overhead reading console + sunvisors + frameless rear-view mirror housing
  const domeTop = denzaCanopyPoint(0, -0.28)[1] - 0.028;
  pianoParts.push(surfaceRounded('Overhead dome panel', [0.18, 0.011, 0.095], [0, domeTop, -0.28], piano, 0.005));
  backlightParts.push(surfaceRounded('Overhead reading lamp', [0.052, 0.003, 0.018], [0, domeTop - 0.006, -0.28], backlight, 0.001));
  for (const side of [-1, 1]) {
    headlinerParts.push(surfaceRounded('Sunvisor', [0.30, 0.012, 0.095], [side * 0.34, domeTop - 0.001, -0.34], headliner, 0.005));
  }
  pianoParts.push(surfaceRounded('Mirror stem', [0.016, 0.042, 0.016], [0, 1.356, -0.345], piano, 0.005));
  pianoParts.push(surfaceRounded('Mirror bezel', [0.215, 0.052, 0.016], [0, 1.330, -0.360], piano, 0.008));

  // Rear luggage cover strictly inside shooting-brake rear quarters
  carpetParts.push(surfaceRounded('Rear cargo cover', [1.34, 0.022, 0.38], [0, 0.89, 1.88], carpet, 0.008));

  // ── 4. SCULPTED COHESIVE LAVA RED GT SPORT BUCKET SEATS (ZERO FLOATING PILLOWS) ──
  for (const side of [-1, 1]) {
    const sx = side * 0.415;
    obsidianParts.push(surfaceRounded('Seat rail plinth', [0.40, 0.12, 0.46], [sx, 0.305, 0.38], obsidian, 0.02));
    // Cushion + smooth thigh bolsters + connected quilted backrest + shoulder wings + integrated headrest
    root.add(
      upholstery('Front GT quilted seat cushion', [0.48, 0.145, 0.52], [sx, 0.425, 0.36], lavaQuilted, 0.44),
      upholstery('Front GT outer thigh bolster', [0.105, 0.155, 0.46], [sx + side * 0.22, 0.455, 0.37], lavaSmooth, 0.52),
      upholstery('Front GT inner thigh bolster', [0.100, 0.150, 0.46], [sx - side * 0.22, 0.452, 0.37], lavaSmooth, 0.52),
      (() => {
        const back = upholstery('Front GT quilted seatback', [0.48, 0.65, 0.148], [sx, 0.725, 0.618], lavaQuilted, 0.48);
        back.rotation.x = -0.16;
        return back;
      })(),
      (() => {
        const wingL = upholstery('Front GT outer shoulder bolster', [0.105, 0.56, 0.155], [sx + side * 0.225, 0.745, 0.595], lavaSmooth, 0.52);
        wingL.rotation.x = -0.16;
        return wingL;
      })(),
      (() => {
        const wingR = upholstery('Front GT inner shoulder bolster', [0.100, 0.56, 0.155], [sx - side * 0.225, 0.745, 0.595], lavaSmooth, 0.52);
        wingR.rotation.x = -0.16;
        return wingR;
      })(),
      upholstery('Front GT integrated headrest', [0.235, 0.190, 0.102], [sx, 1.075, 0.688], lavaSmooth, 0.46),
    );
    satinParts.push(surfaceRounded('GT seat harness pass-through', [0.112, 0.024, 0.036], [sx, 0.975, 0.658], satin, 0.008));
  }
  // Rear 3-seat executive lounge bench (width 1.28 strictly inside rear wheelhouse back at x = ±0.68!)
  root.add(
    upholstery('Rear Lava Red lounge cushion', [1.28, 0.165, 0.50], [0, 0.435, 1.30], lavaQuilted, 0.40),
    (() => {
      const rb = upholstery('Rear Lava Red lounge backrest', [1.28, 0.58, 0.155], [0, 0.720, 1.535], lavaQuilted, 0.38);
      rb.rotation.x = -0.18;
      return rb;
    })(),
  );
  for (const hx of [-0.42, 0, 0.42]) {
    root.add(upholstery('Rear headrest', [0.220, 0.155, 0.095], [hx, 1.030, 1.602], lavaSmooth, 0.46));
  }

  // Merge static same-material assemblies to keep draw calls ultra-low!
  if (lavaSmoothParts.length) root.add(joinCabin('Denza Z9GT Lava Red smooth leather trims', lavaSmoothParts, lavaSmooth));
  if (lavaQuiltParts.length) root.add(joinCabin('Denza Z9GT diamond-quilted Lava Red door inserts', lavaQuiltParts, lavaQuilted));
  if (obsidianParts.length) root.add(joinCabin('Denza Z9GT obsidian Alcantara upper cowl and trims', obsidianParts, obsidian));
  if (carbonParts.length) root.add(joinCabin('Denza Z9GT 2x2 twill carbon fiber trim panels', carbonParts, carbon));
  if (carpetParts.length) root.add(joinCabin('Denza Z9GT carpet liners and firewall', carpetParts, carpet));
  if (headlinerParts.length) root.add(joinCabin('Denza Z9GT dark Alcantara roof rails and pillars', headlinerParts, headliner, false));
  if (pianoParts.length) root.add(joinCabin('Denza Z9GT gloss piano screen wing and pods', pianoParts, piano));
  if (satinParts.length) root.add(joinCabin('Denza Z9GT brushed satin metallic trims', satinParts, satin));
  if (ambientCoreParts.length) root.add(joinCabin('Denza Z9GT concealed ambient LED filaments', ambientCoreParts, ambientCore, false));
  if (backlightParts.length) root.add(joinCabin('Denza Z9GT overhead lamp backlights', backlightParts, backlight, false));

  // ── 5. 2026 SCULPTED 3-SPOKE SPORT STEERING WHEEL (TEXTURED DENZA CREST) ──
  const { switchDecalMats } = buildDenzaZ9GTSteeringWheel(root, c, rig, {
    leather: obsidian,
    lavaRed: lavaSmooth,
    carbon,
    satin,
    piano,
    boostRed,
  });

  // ── 6. THREE-SCREEN DIGITAL COCKPIT (ZERO CLIPPING — STRICT Z-CLEARANCES!) ─
  // 13.2" Optical Cluster proudly seated +11 mm ahead of gloss screen wing at (-0.41, 0.886, -0.556)
  const instrument = new InstrumentCluster(c.instrumentCluster);
  instrument.position.set(...c.instrumentClusterTransform.position);
  instrument.rotation.set(...c.instrumentClusterTransform.rotation);
  root.add(instrument);

  // 17.3" Floating DiLink 5.0 Center Screen cleanly mounted forward at (0.01, 0.916, -0.468)
  const center = new DenzaZ9GTDisplay(true);
  center.position.set(0.01, 0.916, -0.468);
  center.rotation.set(-0.07, -0.04, 0);
  root.add(center);

  // 13.2" Co-Pilot Display proudly seated +11 mm ahead of gloss screen wing at (0.46, 0.886, -0.560)
  const passenger = new DenzaZ9GTPassengerDisplay();
  passenger.position.set(0.46, 0.886, -0.560);
  passenger.rotation.set(-0.05, -0.04, 0);
  root.add(passenger);

  // Per-frame zero-allocation lighting, mode-reactive ambient harmony & night backlight modulation
  let lightLevel = 0;
  let washLevel = 0;
  const ambientColor = new T.Color(0x36b2ff);
  const targetColor = new T.Color(0x36b2ff);

  return {
    instrument,
    center,
    update: (t: InstrumentTelemetry, dt: number) => {
      center.update(t, dt);
      const safeDt = Math.min(0.1, Math.max(0, dt));
      const on = t.ignitionOn !== false;
      const lamps = !!(t.indicators?.positionLights || t.indicators?.headlights || t.indicators?.highBeam);
      const daylight = T.MathUtils.clamp(t.ambientDaylight ?? 1, 0, 1);

      if (t.driveMode === 'SPORT') targetColor.setHex(0xff2e36);
      else if (t.driveMode === 'ECO') targetColor.setHex(0x1ed89c);
      else if (t.driveMode === 'SNOW') targetColor.setHex(0x6cd8ff);
      else targetColor.setHex(0x36b2ff);
      ambientColor.lerp(targetColor, 1 - Math.exp(-5 * safeDt));

      const targetBack = on ? (lamps ? T.MathUtils.lerp(0.95, 0.28, daylight) : T.MathUtils.lerp(0.55, 0.14, daylight)) : 0;
      const targetWash = on ? (lamps ? T.MathUtils.lerp(0.54, 0.16, daylight) : T.MathUtils.lerp(0.32, 0.08, daylight)) : 0;
      lightLevel = T.MathUtils.damp(lightLevel, targetBack, 7, safeDt);
      washLevel = T.MathUtils.damp(washLevel, targetWash, 7, safeDt);

      backlight.emissiveIntensity = lightLevel * 1.15;
      controlFace.emissiveIntensity = on ? T.MathUtils.lerp(0.88, 0.26, daylight) : 0;
      const swEmissive = on ? T.MathUtils.lerp(0.92, 0.24, daylight) : 0;
      for (const mat of switchDecalMats) mat.emissiveIntensity = swEmissive;
      ambientCore.emissive.copy(ambientColor);
      ambientCore.emissiveIntensity = lightLevel * 1.35;
      ambientWashMat.color.copy(ambientColor);
      ambientWashMat.opacity = washLevel;
      passenger.setActive(on, daylight);
    },
    cyclePage: () => center.cyclePage(),
    click: (ray: T.Raycaster) => {
      const hit = ray.intersectObject(center.screen, false)[0];
      if (!hit?.uv) return false;
      return center.click(hit.uv);
    },
  };
}
