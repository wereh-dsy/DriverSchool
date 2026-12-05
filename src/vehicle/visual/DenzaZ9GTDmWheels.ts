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

function createZ9GTTyreTexture(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
  const ctx = cv.getContext('2d'); if (!ctx) return null;
  ctx.fillStyle = '#181c20'; ctx.fillRect(0, 0, 512, 256);

  for (const [y0, y1] of [[0, 74], [182, 256]] as const) {
    const grad = ctx.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, '#121519'); grad.addColorStop(0.5, '#20252b'); grad.addColorStop(1, '#15191d');
    ctx.fillStyle = grad; ctx.fillRect(0, y0, 512, y1 - y0);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 2;
  for (const y of [22, 44, 62, 194, 214, 234]) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
  }
  // Performance 255/45 R20 tread crown with 4 wide circumferential grooves
  ctx.fillStyle = '#171b20'; ctx.fillRect(0, 74, 512, 108);
  ctx.fillStyle = '#0a0d10';
  for (const gy of [96, 118, 138, 160]) ctx.fillRect(0, gy - 3.5, 512, 7);
  ctx.strokeStyle = '#0d1115'; ctx.lineWidth = 3;
  for (let x = 0; x < 512; x += 14) {
    ctx.beginPath(); ctx.moveTo(x, 74); ctx.lineTo(x + 8, 96); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 8, 160); ctx.lineTo(x, 182); ctx.stroke();
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.RepeatWrapping; tex.wrapT = T.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 2026 Denza Z9GT DM 易三方闪充尊荣型 20-inch dual-tone multi-spoke GT alloy wheels,
 * 255/45 R20 tyres, vented discs & prominent front 4-piston fixed calipers.
 */
export function buildDenzaZ9GTDmWheels(root: T.Group, c: VehicleVisualConfig) {
  const pivots = {} as Record<VehicleWheelId, T.Group>, wheels: T.Mesh[] = [];
  const tyreTex = createZ9GTTyreTexture();
  const rubber = new T.MeshStandardMaterial({
    color: tyreTex ? 0xffffff : 0x181c20,
    map: tyreTex ?? undefined,
    roughness: 0.86,
    metalness: 0.04,
  });

  const machinedAlloy = new T.MeshStandardMaterial({ color: 0xd2dce2, metalness: 0.88, roughness: 0.18 });
  const gunmetalAlloy = new T.MeshStandardMaterial({ color: 0x1c2329, metalness: 0.68, roughness: 0.32, side: T.DoubleSide });
  const rotorSteel = new T.MeshStandardMaterial({ color: 0x8e98a0, metalness: 0.84, roughness: 0.30 });
  const frontCaliperMat = new T.MeshStandardMaterial({ color: 0xb6bec4, metalness: 0.72, roughness: 0.28 });
  const rearCaliperMat = new T.MeshStandardMaterial({ color: 0x3b444c, metalness: 0.58, roughness: 0.40 });

  const r = c.wheelRadius; // 0.369 m (255/45 R20)
  const hw = c.dimensions.wheelWidth * 0.5; // 0.1275 m
  const rimR = 0.254; // 20-inch rim radius

  // 1. Sculpted 255/45 R20 low-profile GT tyre lathe
  const profile = [
    new T.Vector2(rimR - 0.003, -hw * 0.86),
    new T.Vector2(rimR + 0.036, -hw * 0.99),
    new T.Vector2(r - 0.016, -hw * 0.94),
    new T.Vector2(r - 0.002, -hw * 0.72),
    new T.Vector2(r, 0),
    new T.Vector2(r - 0.002, hw * 0.72),
    new T.Vector2(r - 0.016, hw * 0.94),
    new T.Vector2(rimR + 0.036, hw * 0.99),
    new T.Vector2(rimR - 0.003, hw * 0.86),
  ];
  const tireGeometry = new T.LatheGeometry(profile, 26);
  tireGeometry.rotateZ(-Math.PI / 2);

  // 2. Gunmetal 20" inner barrel, deep center dish & 10 aero backing blades
  const darkParts: T.BufferGeometry[] = [];
  const barrel = new T.CylinderGeometry(rimR, rimR, hw * 1.74, 22, 1, true);
  barrel.rotateZ(Math.PI / 2);
  darkParts.push(barrel);

  const hubDish = new T.CylinderGeometry(0.068, 0.058, 0.042, 14);
  hubDish.rotateZ(Math.PI / 2); hubDish.translate(0.088, 0, 0);
  darkParts.push(hubDish);

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 10;
    const web = new T.BoxGeometry(0.010, 0.034, 0.178);
    web.translate(0.095, 0, 0.148);
    web.rotateX(a);
    darkParts.push(web);
  }
  const darkRimGeometry = normalizeAndMerge(darkParts);

  // 3. Machined bright silver outer lip + 10 sculpted Y-split turbine spokes + center cap
  const brightParts: T.BufferGeometry[] = [];
  const lip = new T.TorusGeometry(rimR - 0.004, 0.0095, 6, 26);
  lip.rotateY(Math.PI / 2); lip.translate(hw * 0.85, 0, 0);
  brightParts.push(lip);

  const centerCap = new T.CylinderGeometry(0.035, 0.037, 0.016, 14);
  centerCap.rotateZ(Math.PI / 2); centerCap.translate(hw * 0.83, 0, 0);
  brightParts.push(centerCap);

  for (let i = 0; i < 5; i++) {
    const baseAngle = (i / 5) * Math.PI * 2;
    for (const pairSign of [-1, 1]) {
      const spoke = new T.BoxGeometry(0.013, 0.018, 0.188);
      spoke.rotateY(pairSign * 0.055);
      spoke.rotateZ(-0.065);
      spoke.translate(hw * 0.81, pairSign * 0.022, 0.152);
      spoke.rotateX(baseAngle + pairSign * 0.105);
      brightParts.push(spoke);
    }
    const lug = new T.CylinderGeometry(0.008, 0.008, 0.016, 6);
    lug.rotateZ(Math.PI / 2);
    lug.translate(hw * 0.78, Math.sin(baseAngle) * 0.048, Math.cos(baseAngle) * 0.048);
    brightParts.push(lug);
  }
  const brightRimGeometry = normalizeAndMerge(brightParts);

  // 4. Vented large GT rotors + front 4-piston fixed caliper & rear caliper
  const makeRotor = (rad: number) => {
    const disc = new T.CylinderGeometry(rad, rad, 0.020, 18);
    disc.rotateZ(Math.PI / 2);
    const hat = new T.CylinderGeometry(0.082, 0.088, 0.038, 12);
    hat.rotateZ(Math.PI / 2); hat.translate(0.012, 0, 0);
    return normalizeAndMerge([disc, hat]);
  };
  const frontRotorGeo = makeRotor(0.190);
  const rearRotorGeo = makeRotor(0.172);

  // Front 4-piston fixed monobloc caliper (standard on 2026 Z9GT DM 尊荣型)
  const frontCaliperGeo = normalizeAndMerge([
    new T.BoxGeometry(0.056, 0.156, 0.078),
    (() => { const b = new T.BoxGeometry(0.064, 0.105, 0.052); b.translate(0.008, 0, -0.004); return b; })(),
  ]);
  const rearCaliperGeo = normalizeAndMerge([
    new T.BoxGeometry(0.046, 0.112, 0.062),
  ]);

  const positions = localWheelPositions(c.dimensions);
  for (const id of VEHICLE_WHEEL_IDS) {
    const p = positions[id];
    const side = id.endsWith('Left') ? -1 : 1;
    const isFront = id.startsWith('front');

    const pivot = new T.Group();
    pivot.name = `Denza Z9GT ${id} upright`;
    pivot.userData.wheelId = id;
    pivot.position.set(p.x, p.y - (c.staticBodyOffsetY ?? 0), p.z);

    // Child 0 must be the spinning tyre/wheel assembly
    const wheel = new T.Mesh(tireGeometry, rubber);
    wheel.name = `Denza Z9GT ${id} tyre`;
    wheel.castShadow = true; wheel.receiveShadow = true;
    pivot.add(wheel);

    const darkRim = new T.Mesh(darkRimGeometry, gunmetalAlloy);
    darkRim.name = `Denza Z9GT ${id} 20in barrel`;
    if (side < 0) darkRim.rotation.y = Math.PI;
    wheel.add(darkRim);

    const brightRim = new T.Mesh(brightRimGeometry, machinedAlloy);
    brightRim.name = `Denza Z9GT ${id} 20in alloy face`;
    if (side < 0) brightRim.rotation.y = Math.PI;
    wheel.add(brightRim);

    const rotor = new T.Mesh(isFront ? frontRotorGeo : rearRotorGeo, rotorSteel);
    rotor.name = `Denza Z9GT ${id} brake rotor`;
    rotor.position.x = side * 0.044;
    if (side < 0) rotor.rotation.y = Math.PI;
    pivot.add(rotor);

    const caliper = new T.Mesh(isFront ? frontCaliperGeo : rearCaliperGeo, isFront ? frontCaliperMat : rearCaliperMat);
    caliper.name = `Denza Z9GT ${id} ${isFront ? '4-piston' : 'rear'} brake caliper`;
    caliper.position.set(side * 0.048, 0.020, isFront ? 0.132 : -0.122);
    if (side < 0) caliper.rotation.y = Math.PI;
    pivot.add(caliper);

    root.add(pivot);
    pivots[id] = pivot;
    wheels.push(wheel);
  }
  return { pivots, wheels };
}
