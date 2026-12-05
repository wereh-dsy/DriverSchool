import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';
import type { VehicleVisualConfig } from './VehicleVisualConfig';

function normalizeAndMerge(parts: T.BufferGeometry[]): T.BufferGeometry {
  const normalized = parts.map(raw => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const n = g.getAttribute('position').count;
      g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(n * 2), 2));
    }
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(normalized, false)!;
  normalized.forEach(g => g.dispose());
  return merged;
}

function createSylphyTyreTexture(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#1b1f24';
  ctx.fillRect(0, 0, 512, 256);

  for (const [y0, y1] of [[0, 82], [174, 256]] as const) {
    const grad = ctx.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, '#15181c');
    grad.addColorStop(0.5, '#242930');
    grad.addColorStop(1, '#191d22');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y0, 512, y1 - y0);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 2;
  for (const y of [24, 48, 68, 188, 208, 232]) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
  }
  ctx.fillStyle = '#181c21';
  ctx.fillRect(0, 82, 512, 92);
  ctx.fillStyle = '#0c0f12';
  for (const gy of [98, 118, 138, 158]) ctx.fillRect(0, gy - 3, 512, 5.5);
  ctx.strokeStyle = '#0f1317';
  ctx.lineWidth = 3;
  for (let x = 0; x < 512; x += 18) {
    ctx.beginPath(); ctx.moveTo(x, 82); ctx.lineTo(x + 9, 98); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 9, 158); ctx.lineTo(x, 174); ctx.stroke();
  }

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** 2026 15th-Gen Nissan Sylphy 16-inch two-tone 5-twin-wing alloy wheels & 205/60 R16 comfort tyres. */
export function buildSylphy2026Wheels(root: T.Group, c: VehicleVisualConfig) {
  const pivots = {} as Record<VehicleWheelId, T.Group>;
  const wheels: T.Mesh[] = [];
  const tyreTex = createSylphyTyreTexture();
  const rubber = new T.MeshStandardMaterial({
    color: 0xffffff,
    map: tyreTex ?? undefined,
    roughness: 0.88,
    metalness: 0.04,
  });
  if (!tyreTex) rubber.color.setHex(0x1a1e22);

  const machinedAlloy = new T.MeshStandardMaterial({ color: 0xcfd7dd, metalness: 0.86, roughness: 0.22 });
  const gunmetalAlloy = new T.MeshStandardMaterial({ color: 0x262e36, metalness: 0.64, roughness: 0.36, side: T.DoubleSide });
  const rotorSteel = new T.MeshStandardMaterial({ color: 0x8a939b, metalness: 0.82, roughness: 0.34 });
  const caliperMat = new T.MeshStandardMaterial({ color: 0x454e56, metalness: 0.55, roughness: 0.45 });

  const r = c.wheelRadius;
  const hw = c.dimensions.wheelWidth / 2;
  const rimR = 0.2032; // 16-inch rim outer radius (8 inches)

  // 205/60 R16 taller comfort tyre sidewall profile
  const profile = [
    new T.Vector2(rimR - 0.003, -hw * 0.86),
    new T.Vector2(rimR + 0.036, -hw * 0.99),
    new T.Vector2(r - 0.018, -hw * 0.94),
    new T.Vector2(r - 0.003, -hw * 0.68),
    new T.Vector2(r, 0),
    new T.Vector2(r - 0.003, hw * 0.68),
    new T.Vector2(r - 0.018, hw * 0.94),
    new T.Vector2(rimR + 0.036, hw * 0.99),
    new T.Vector2(rimR - 0.003, hw * 0.86),
  ];
  const tireGeometry = new T.LatheGeometry(profile, 24);
  tireGeometry.rotateZ(-Math.PI / 2);

  // Dark gunmetal 16" barrel & recessed backing webs
  const darkParts: T.BufferGeometry[] = [];
  const barrel = new T.CylinderGeometry(rimR, rimR, hw * 1.72, 20, 1, true);
  barrel.rotateZ(Math.PI / 2);
  darkParts.push(barrel);

  const hubDish = new T.CylinderGeometry(0.058, 0.050, 0.032, 14);
  hubDish.rotateZ(Math.PI / 2);
  hubDish.translate(hw * 0.72, 0, 0);
  darkParts.push(hubDish);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
    const web = new T.BoxGeometry(0.010, 0.056, 0.140);
    web.translate(hw * 0.76, 0, 0.120);
    web.rotateX(a);
    darkParts.push(web);
  }
  const darkRimGeometry = normalizeAndMerge(darkParts);

  // Machined bright face: outer lip + 5 twin-blade spokes + central Nissan cap & 5 lugs
  const brightParts: T.BufferGeometry[] = [];
  const lip = new T.TorusGeometry(rimR - 0.006, 0.009, 6, 24);
  lip.rotateY(Math.PI / 2);
  lip.translate(hw * 0.85, 0, 0);
  brightParts.push(lip);

  const cap = new T.CylinderGeometry(0.030, 0.030, 0.014, 14);
  cap.rotateZ(Math.PI / 2);
  cap.translate(hw * 0.89, 0, 0);
  brightParts.push(cap);

  for (let i = 0; i < 5; i++) {
    const base = (i / 5) * Math.PI * 2;
    const lug = new T.CylinderGeometry(0.006, 0.006, 0.015, 6);
    lug.rotateZ(Math.PI / 2);
    lug.translate(hw * 0.84, Math.cos(base) * 0.044, Math.sin(base) * 0.044);
    brightParts.push(lug);

    for (const sgn of [-1, 1] as const) {
      const spoke = new T.BoxGeometry(0.012, 0.016, rimR - 0.055);
      spoke.rotateY(sgn * 0.04);
      spoke.translate(hw * 0.82, sgn * 0.016, 0.048 + (rimR - 0.055) / 2);
      spoke.rotateX(base + sgn * 0.11);
      brightParts.push(spoke);
    }
  }
  const brightRimGeometry = normalizeAndMerge(brightParts);

  const rotorGeo = new T.CylinderGeometry(rimR - 0.045, rimR - 0.045, 0.022, 18);
  rotorGeo.rotateZ(Math.PI / 2);
  rotorGeo.translate(hw * 0.30, 0, 0);

  const caliperGeo = new T.BoxGeometry(0.042, 0.092, 0.062);
  caliperGeo.translate(hw * 0.34, 0, -(rimR - 0.068));

  const positions = localWheelPositions(c.dimensions);
  for (const id of VEHICLE_WHEEL_IDS) {
    const pos = positions[id];
    const pivot = new T.Group();
    pivot.name = `${id} wheel pivot`;
    pivot.userData.wheelId = id;
    pivot.position.set(pos.x, c.wheelRadius, pos.z);

    const spin = new T.Group();
    spin.name = `${id} wheel spin`;
    const tyre = new T.Mesh(tireGeometry, rubber);
    tyre.name = `${id} tyre`;
    tyre.castShadow = true;
    tyre.receiveShadow = true;

    const rimDark = new T.Mesh(darkRimGeometry, gunmetalAlloy);
    const rimBright = new T.Mesh(brightRimGeometry, machinedAlloy);
    const rotor = new T.Mesh(rotorGeo, rotorSteel);
    if (pos.x < 0) {
      rimDark.scale.x = -1;
      rimBright.scale.x = -1;
      rotor.scale.x = -1;
    }
    spin.add(tyre, rimDark, rimBright, rotor);
    pivot.add(spin);

    const caliper = new T.Mesh(caliperGeo, caliperMat);
    if (pos.x < 0) caliper.scale.x = -1;
    if (id.startsWith('rear')) caliper.rotation.x = Math.PI;
    pivot.add(caliper);

    root.add(pivot);
    pivots[id] = pivot;
    wheels.push(spin as unknown as T.Mesh);
  }
  return { pivots, wheels };
}
