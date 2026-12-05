import * as T from 'three';
import type { VehicleVisualConfig } from './VehicleVisualConfig';
import { surfaceRounded } from './SurfaceVehicleGeometry';

export interface DenzaWheelMaterials {
  readonly leather: T.MeshStandardMaterial;
  readonly lavaRed: T.MeshStandardMaterial;
  readonly carbon: T.MeshPhysicalMaterial;
  readonly satin: T.MeshStandardMaterial;
  readonly piano: T.MeshPhysicalMaterial;
  readonly boostRed: T.MeshStandardMaterial;
}

/** High-res transparent DENZA shield crest + DENZA wordmark + AIRBAG emboss decal (zero geometry overlap). */
function createDenzaCrestDecal(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 512);

  // Subtle brushed chrome metallic gradient for DENZA lotus-drop emblem
  const grad = ctx.createLinearGradient(160, 110, 352, 310);
  grad.addColorStop(0, '#f4f8fb');
  grad.addColorStop(0.5, '#b8c3cc');
  grad.addColorStop(1, '#e8f0f6');

  // Outer twin-arc open ring
  ctx.strokeStyle = grad;
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(256, 206, 92, Math.PI * 0.14, Math.PI * 0.86); ctx.stroke();
  ctx.beginPath(); ctx.arc(256, 206, 92, Math.PI * 1.14, Math.PI * 1.86); ctx.stroke();

  // Inner sculpted lotus drop
  ctx.lineWidth = 13;
  ctx.beginPath();
  ctx.moveTo(256, 126);
  ctx.quadraticCurveTo(304, 206, 256, 286);
  ctx.quadraticCurveTo(208, 206, 256, 126);
  ctx.stroke();
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(256, 206, 14, 0, Math.PI * 2); ctx.fill();

  // Crisp DENZA chrome wordmark & subdued AIRBAG emboss
  ctx.fillStyle = '#dde6ee';
  ctx.font = '600 34px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('DENZA', 256, 344);

  ctx.fillStyle = 'rgba(130, 138, 148, 0.72)';
  ctx.font = '500 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('AIRBAG', 256, 404);

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Crisp transparent backlit switch legend decals for left (ADAS) and right (Media) wings. */
function createWingSwitchDecal(side: -1 | 1): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 256);

  const txt = (s: string, x: number, y: number, sz = 30, col = '#dfe8f2') => {
    ctx.fillStyle = col;
    ctx.font = `600 ${sz}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(s, x, y);
  };
  if (side < 0) {
    txt('RES +', 112, 72, 30);
    txt('SET −', 112, 184, 30);
    txt('LCC', 400, 72, 32, '#5ccaff');
    txt('DIST', 400, 184, 28);
  } else {
    txt('VOICE', 112, 72, 27);
    txt('360°', 112, 184, 32, '#5ccaff');
    txt('MENU', 400, 72, 28);
    txt('VOL', 400, 184, 28);
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createPaddleTextDecal(label: string, color: string): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 256);
  ctx.fillStyle = color;
  ctx.font = '700 28px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 112);
  ctx.font = '700 32px "Segoe UI", Arial, sans-serif';
  ctx.fillText(label === 'BOOST' ? '▲' : '− / +', 64, 158);
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Clean, zero-clipping 2026 Denza Z9GT 3-spoke flat-bottom sport steering wheel:
 * - Smooth sculpted D-shaped leather rim with subtle 10-and-2 bolsters & red 12 o'clock marker
 * - Single-piece smooth radial dome airbag pad + transparent DENZA crest texture decal
 * - Continuous control bridge strictly behind airbag + transparent backlit switch symbols + rollers
 * - Hollow split-V lower spoke fitting strictly inside the bottom rim + carbon inlay
 * - Curved red metallic BOOST paddle (right), satin regen paddle (left) & metallic column shifter
 */
export function buildDenzaZ9GTSteeringWheel(
  root: T.Group,
  c: VehicleVisualConfig,
  rig: { steeringWheelBase: T.Group; steeringWheelRotationGroup: T.Group; gearLever: T.Group },
  m: DenzaWheelMaterials,
): { switchDecalMats: T.MeshStandardMaterial[] } {
  const wheel = rig.steeringWheelRotationGroup;
  const colBase = rig.steeringWheelBase;
  colBase.position.set(...c.steeringWheelPosition);
  colBase.rotation.set(...c.steeringWheelRotation);
  colBase.add(wheel);
  root.add(colBase);

  // Clean enclosed steering column shaft & low-profile shroud strictly tucked BELOW cluster sightline!
  const hub = new T.Vector3(c.steeringWheelPosition[0], c.steeringWheelPosition[1] - 0.022, c.steeringWheelPosition[2] - 0.015);
  const mount = new T.Vector3(...c.steeringColumnMountPosition!);
  const axis = mount.clone().sub(hub);
  const colMesh = new T.Mesh(new T.CylinderGeometry(0.026, 0.036, axis.length(), 14), m.leather);
  colMesh.name = 'Denza Z9GT steering column';
  colMesh.position.copy(hub).addScaledVector(axis, 0.5);
  colMesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize());
  root.add(colMesh);

  const shroud = surfaceRounded('Denza Z9GT column shroud', [0.086, 0.048, 0.140],
    [c.steeringWheelPosition[0], c.steeringWheelPosition[1] - 0.054, c.steeringWheelPosition[2] - 0.120], m.leather, 0.018);
  shroud.rotation.x = -0.22;
  root.add(shroud);

  // Left turn/wiper stalk neatly behind left spoke
  const leftStalk = new T.Mesh(new T.CylinderGeometry(0.0065, 0.0085, 0.115, 10), m.piano);
  leftStalk.position.set(c.steeringWheelPosition[0] - 0.088, c.steeringWheelPosition[1] - 0.018, c.steeringWheelPosition[2] - 0.092);
  leftStalk.rotation.set(0, 0.16, Math.PI / 2 + 0.08);
  root.add(leftStalk);

  // 2026 Metallic Electronic Column Shifter (on rig.gearLever)
  rig.gearLever.position.set(...c.gearLeverPosition);
  const stalkShaft = new T.Mesh(new T.CylinderGeometry(0.007, 0.009, 0.095, 10), m.satin);
  stalkShaft.position.set(0.044, 0.004, 0);
  stalkShaft.rotation.set(0, -0.15, Math.PI / 2 - 0.10);
  const stalkTip = surfaceRounded('Denza 2026 column shifter blade', [0.042, 0.021, 0.017], [0.096, 0.011, 0.005], m.piano, 0.006);
  stalkTip.rotation.set(-0.06, -0.14, 0.08);
  const pCap = new T.Mesh(new T.CylinderGeometry(0.0075, 0.0075, 0.005, 12), m.satin);
  pCap.rotation.z = Math.PI / 2;
  pCap.position.set(0.118, 0.012, 0.006);
  rig.gearLever.add(stalkShaft, stalkTip, pCap);
  root.add(rig.gearLever);

  // ── 1. SMOOTH D-SHAPED FLAT-BOTTOM LEATHER RIM ────────────────────────────
  const R = c.steeringWheelRadius;
  const rimCurve = new T.CatmullRomCurve3(
    Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      const x = Math.sin(a) * R;
      const rawY = Math.cos(a) * R;
      const flat = -R * 0.875;
      const y = rawY < flat ? flat + (rawY - flat) * 0.14 : rawY;
      return new T.Vector3(x, y, 0.003 * (1 - Math.cos(a)));
    }),
    true,
    'centripetal',
  );
  const rim = new T.Mesh(new T.TubeGeometry(rimCurve, 72, c.steeringWheelRimTubeRadius, 12, true), m.leather);
  rim.name = 'Denza Z9GT 2026 flat-bottom sport leather rim';
  rim.castShadow = true; rim.receiveShadow = true;
  wheel.add(rim);

  // Clean 12 o'clock Lava-Red leather centering ring wrapping rim tube
  const topRing = new T.Mesh(new T.TorusGeometry(c.steeringWheelRimTubeRadius * 1.03, 0.0038, 8, 18), m.lavaRed);
  topRing.position.set(0, R, 0);
  topRing.rotation.y = Math.PI / 2;
  wheel.add(topRing);

  // ── 2. CONTINUOUS SCULPTED CONTROL BRIDGE STRICTLY BEHIND AIRBAG (ZERO Z-FIGHT) ──
  const bridge = new T.Shape();
  bridge.moveTo(-0.156, -0.026);
  bridge.lineTo(-0.156, 0.018);
  bridge.quadraticCurveTo(-0.142, 0.032, -0.105, 0.032);
  bridge.quadraticCurveTo(0, 0.044, 0.105, 0.032);
  bridge.quadraticCurveTo(0.142, 0.032, 0.156, 0.018);
  bridge.lineTo(0.156, -0.026);
  bridge.quadraticCurveTo(0.135, -0.040, 0.088, -0.040);
  bridge.quadraticCurveTo(0, -0.056, -0.088, -0.040);
  bridge.quadraticCurveTo(-0.135, -0.040, -0.156, -0.026);

  const plate = (name: string, shape: T.Shape, mat: T.Material, zFront: number, depth: number, bevel = 0.0014) => {
    const g = new T.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 8,
    });
    g.translate(0, 0, zFront - depth);
    const mesh = new T.Mesh(g, mat);
    mesh.name = name;
    wheel.add(mesh);
    return mesh;
  };
  plate('Denza wheel satin control bridge frame', bridge, m.satin, 0.016, 0.014);
  const bridgeFace = plate('Denza wheel piano control face', bridge, m.piano, 0.019, 0.008, 0.001);
  bridgeFace.scale.set(0.968, 0.90, 1);

  // Hollow Split-V 2026 Lower GT Spoke strictly ending at y = -0.145 (inside bottom rim!)
  const lower = new T.Shape();
  lower.moveTo(-0.044, -0.044);
  lower.lineTo(0.044, -0.044);
  lower.lineTo(0.028, -0.145);
  lower.lineTo(-0.028, -0.145);
  lower.closePath();
  const hole = new T.Path();
  hole.moveTo(-0.018, -0.064);
  hole.lineTo(0.018, -0.064);
  hole.lineTo(0.010, -0.120);
  hole.lineTo(-0.010, -0.120);
  hole.closePath();
  lower.holes.push(hole);
  plate('Denza wheel hollow V lower spoke satin', lower, m.satin, 0.013, 0.015);
  const lowerCarbon = surfaceRounded('Denza wheel lower carbon accent', [0.048, 0.018, 0.006], [0, -0.135, 0.014], m.carbon, 0.004);
  wheel.add(lowerCarbon);

  // Transparent backlit multifunction switch symbol decals + knurled satin thumb rollers
  const switchDecalMats: T.MeshStandardMaterial[] = [];
  for (const side of [-1, 1] as const) {
    const tex = createWingSwitchDecal(side);
    const decalMat = new T.MeshStandardMaterial({
      color: 0xdce6f0,
      map: tex ?? undefined,
      emissive: 0xe6f2ff,
      emissiveMap: tex ?? undefined,
      emissiveIntensity: 0.35,
      transparent: true,
      depthWrite: false,
      roughness: 0.4,
    });
    switchDecalMats.push(decalMat);
    const decal = new T.Mesh(new T.PlaneGeometry(0.064, 0.036), decalMat);
    decal.position.set(side * 0.112, -0.003, 0.0218);
    wheel.add(decal);

    const roller = new T.Mesh(new T.CylinderGeometry(0.0058, 0.0058, 0.018, 12), m.satin);
    roller.position.set(side * 0.112, -0.003, 0.0235);
    roller.rotation.z = Math.PI / 2;
    wheel.add(roller);
  }

  // ── 3. SINGLE-PIECE SMOOTH RADIAL DOME AIRBAG + DIRECT TRANSPARENT CREST TEXTURE ──
  const hubOutline = new T.CatmullRomCurve3(
    [
      [-0.060, 0.044], [-0.028, 0.049], [0.028, 0.049], [0.060, 0.044],
      [0.072, 0.030], [0.066, -0.002], [0.050, -0.038], [0.032, -0.049],
      [-0.032, -0.049], [-0.050, -0.038], [-0.066, -0.002], [-0.072, 0.030],
    ].map(([x, y]) => new T.Vector3(x!, y!, 0)),
    true,
    'centripetal',
  );
  const pos: number[] = [0, 0, 0.047], uv: number[] = [0.5, 0.5], idx: number[] = [];
  const segs = 44, rings = 6;
  for (let ring = 1; ring <= rings; ring++) {
    for (let j = 0; j < segs; j++) {
      const u = ring / rings;
      const pt = hubOutline.getPoint(j / segs);
      pos.push(pt.x * u, pt.y * u, 0.047 - 0.027 * Math.pow(u, 4.5));
      uv.push(0.5 + (pt.x * u) / 0.15, 0.5 + (pt.y * u) / 0.10);
      if (ring === 1) {
        idx.push(0, 1 + ((j + 1) % segs), 1 + j);
      } else {
        const a = 1 + (ring - 2) * segs + j;
        const b = 1 + (ring - 2) * segs + ((j + 1) % segs);
        idx.push(a, b, a + segs, b, b + segs, a + segs);
      }
    }
  }
  const domeGeo = new T.BufferGeometry();
  domeGeo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  domeGeo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  domeGeo.setIndex(idx);
  domeGeo.computeVertexNormals();
  const airbag = new T.Mesh(domeGeo, m.leather);
  airbag.name = 'Denza Z9GT smooth dome leather airbag';
  wheel.add(airbag);

  // Direct high-res transparent DENZA crest + wordmark + AIRBAG texture decal on the smooth dome!
  const crestTex = createDenzaCrestDecal();
  const crestBadge = new T.Mesh(
    new T.PlaneGeometry(0.078, 0.078),
    new T.MeshStandardMaterial({
      map: crestTex ?? undefined,
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
      roughness: 0.30,
      metalness: 0.45,
    }),
  );
  crestBadge.name = 'Denza textured steering emblem decal';
  crestBadge.position.set(0, 0.002, 0.0482);
  wheel.add(crestBadge);

  // ── 4. CURVED 2026 RED METALLIC BOOST PADDLE (RIGHT) & SATIN REGEN PADDLE (LEFT) ──
  const buildPaddle = (side: -1 | 1) => {
    const pShape = new T.Shape();
    pShape.moveTo(0, -0.036);
    pShape.quadraticCurveTo(0.026, -0.026, 0.030, 0.010);
    pShape.quadraticCurveTo(0.028, 0.040, 0.004, 0.048);
    pShape.lineTo(-0.004, 0.028);
    pShape.lineTo(-0.004, -0.026);
    pShape.closePath();
    const pGeo = new T.ExtrudeGeometry(pShape, {
      depth: 0.005, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 2, curveSegments: 8,
    });
    if (side < 0) pGeo.scale(-1, 1, 1);
    const blade = new T.Mesh(pGeo, side > 0 ? m.boostRed : m.satin);
    blade.name = side > 0 ? 'Denza Z9GT 2026 red BOOST paddle' : 'Denza Z9GT left regen paddle';
    blade.position.set(side * 0.112, 0.022, -0.024);
    blade.rotation.set(0.06, side * 0.12, side * -0.08);
    wheel.add(blade);

    const pTex = createPaddleTextDecal(side > 0 ? 'BOOST' : 'REGEN', side > 0 ? '#ffffff' : '#182028');
    const decal = new T.Mesh(
      new T.PlaneGeometry(0.022, 0.044),
      new T.MeshStandardMaterial({
        map: pTex ?? undefined, transparent: true, alphaTest: 0.05, depthWrite: false, roughness: 0.35,
      }),
    );
    decal.position.set(side * 0.124, 0.027, -0.0168);
    decal.rotation.set(0.06, side * 0.12, side * -0.08);
    wheel.add(decal);
  };
  buildPaddle(-1);
  buildPaddle(1);

  return { switchDecalMats };
}
