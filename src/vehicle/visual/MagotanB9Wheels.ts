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

function createMagotanTyreTexture(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#1b1f24';
  ctx.fillRect(0, 0, 512, 256);

  for (const [y0, y1] of [[0, 76], [180, 256]] as const) {
    const grad = ctx.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, '#14171b');
    grad.addColorStop(.5, '#22272d');
    grad.addColorStop(1, '#181c20');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y0, 512, y1 - y0);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 2;
  for (const y of [22, 42, 62, 194, 214, 234]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#191d22';
  ctx.fillRect(0, 76, 512, 104);
  ctx.fillStyle = '#0c0f12';
  for (const gy of [96, 118, 138, 160]) ctx.fillRect(0, gy - 3, 512, 6);
  ctx.strokeStyle = '#0f1317';
  ctx.lineWidth = 3;
  for (let x = 0; x < 512; x += 16) {
    ctx.beginPath(); ctx.moveTo(x, 76); ctx.lineTo(x + 9, 96); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 9, 160); ctx.lineTo(x, 180); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 4, 100); ctx.lineTo(x + 11, 116); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 11, 140); ctx.lineTo(x + 4, 156); ctx.stroke();
  }

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** 2024 China Magotan B9 19-inch two-tone 5-twin-Y machined aero wheels & 245/40 R19 tyres. */
export function buildMagotanB9Wheels(root: T.Group, c: VehicleVisualConfig) {
  const pivots = {} as Record<VehicleWheelId, T.Group>, wheels: T.Mesh[] = [];
  const tyreTex = createMagotanTyreTexture();
  const rubber = new T.MeshStandardMaterial({
    color: 0xffffff, map: tyreTex ?? undefined, roughness: .88, metalness: .04,
  });
  if (!tyreTex) rubber.color.setHex(0x1a1e22);

  const machinedAlloy = new T.MeshStandardMaterial({ color: 0xcbd4da, metalness: .86, roughness: .20 });
  const darkAlloy = new T.MeshStandardMaterial({ color: 0x1e252b, metalness: .62, roughness: .36, side: T.DoubleSide });
  const rotorSteel = new T.MeshStandardMaterial({ color: 0x89929a, metalness: .82, roughness: .34 });
  const caliperMat = new T.MeshStandardMaterial({ color: 0x333c44, metalness: .55, roughness: .46 });

  const r = c.wheelRadius;
  const hw = c.dimensions.wheelWidth / 2;
  const rimR = .2413;

  // 1. Sculpted 245/40 R19 low-profile rounded tyre (24-seg lathe matching QinPlusWheels precision).
  const profile = [
    new T.Vector2(rimR - .003, -hw * .86),
    new T.Vector2(rimR + .032, -hw * .98),
    new T.Vector2(r - .015, -hw * .94),
    new T.Vector2(r - .002, -hw * .70),
    new T.Vector2(r, 0),
    new T.Vector2(r - .002, hw * .70),
    new T.Vector2(r - .015, hw * .94),
    new T.Vector2(rimR + .032, hw * .98),
    new T.Vector2(rimR - .003, hw * .86),
  ];
  const tireGeometry = new T.LatheGeometry(profile, 24);
  tireGeometry.rotateZ(-Math.PI / 2);

  // 2. Dark metallic 19" inner barrel + aero backing pockets + recessed lug hub (outer face at +X).
  const darkParts: T.BufferGeometry[] = [];
  const barrel = new T.CylinderGeometry(rimR, rimR, hw * 1.72, 20, 1, true);
  barrel.rotateZ(Math.PI / 2);
  darkParts.push(barrel);

  const hubDish = new T.CylinderGeometry(.066, .058, .036, 12);
  hubDish.rotateZ(Math.PI / 2);
  hubDish.translate(.082, 0, 0);
  darkParts.push(hubDish);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 5;
    const web = new T.BoxGeometry(.011, .064, .165);
    web.translate(.088, 0, .140);
    web.rotateX(a);
    darkParts.push(web);
  }
  const darkRimGeometry = normalizeAndMerge(darkParts);

  // 3. Real 3D machined bright silver outer lip + 5 twin-Y aero spokes + center cap & 5 lug nuts.
  const brightParts: T.BufferGeometry[] = [];
  const lip = new T.TorusGeometry(rimR - .004, .009, 5, 24);
  lip.rotateY(Math.PI / 2);
  lip.translate(hw * .84, 0, 0);
  brightParts.push(lip);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    for (const s of [-1, 1]) {
      const spoke = new T.BoxGeometry(.016, .019, .182);
      spoke.translate(hw * .81, s * .022, .138);
      spoke.rotateX(a + s * .13);
      brightParts.push(spoke);
    }
    const lug = new T.CylinderGeometry(.007, .007, .016, 6);
    lug.rotateZ(Math.PI / 2);
    lug.translate(hw * .81, Math.sin(a + Math.PI / 5) * .042, Math.cos(a + Math.PI / 5) * .042);
    brightParts.push(lug);
  }
  const centerCap = new T.CylinderGeometry(.032, .034, .016, 14);
  centerCap.rotateZ(Math.PI / 2);
  centerCap.translate(hw * .84, 0, 0);
  brightParts.push(centerCap);
  const brightRimGeometry = normalizeAndMerge(brightParts);

  // 4. Ventilated brake rotor & stationary upright caliper.
  const rotorGeometry = new T.CylinderGeometry(.175, .175, .018, 18);
  rotorGeometry.rotateZ(Math.PI / 2);
  const caliperGeometry = new T.BoxGeometry(.060, .112, .068);

  for (const id of VEHICLE_WHEEL_IDS) {
    const p = localWheelPositions(c.dimensions)[id];
    const side = id.endsWith('Left') ? -1 : 1;
    const pivot = new T.Group();
    pivot.name = `B9 ${id} upright`;
    pivot.userData.wheelId = id;
    pivot.position.set(p.x, p.y - (c.staticBodyOffsetY ?? 0), p.z);

    const wheel = new T.Mesh(tireGeometry, rubber);
    wheel.name = `B9 ${id} 245-40 R19 tyre`;
    wheel.castShadow = true;
    wheel.receiveShadow = true;

    const darkRim = new T.Mesh(darkRimGeometry, darkAlloy);
    darkRim.name = 'B9 aerodynamic dark wheel pockets';
    const brightRim = new T.Mesh(brightRimGeometry, machinedAlloy);
    brightRim.name = 'B9 19 inch machined twin spokes';
    if (side < 0) {
      darkRim.rotation.y = Math.PI;
      brightRim.rotation.y = Math.PI;
    }
    const rotor = new T.Mesh(rotorGeometry, rotorSteel);
    rotor.name = 'B9 ventilated brake disc';
    rotor.position.x = side * .038;
    wheel.add(darkRim, brightRim, rotor);

    const caliper = new T.Mesh(caliperGeometry, caliperMat);
    caliper.name = 'B9 stationary brake caliper';
    caliper.position.set(side * .046, .018, .132);
    pivot.add(wheel, caliper);
    root.add(pivot);
    pivots[id] = pivot;
    wheels.push(wheel);
  }
  return { pivots, wheels };
}
