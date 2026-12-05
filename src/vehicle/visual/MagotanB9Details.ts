import * as T from 'three';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';

/**
 * Exterior 1024x512 atlas + tail prism alpha mask for 2024 China-market Magotan B9.
 * Follows QinPlusExterior's economical single-atlas UV-region approach.
 */
export function createMagotanExteriorAtlas(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 512;
  const c = cv.getContext('2d');
  if (!c) return null;
  c.fillStyle = '#0e141a';
  c.fillRect(0, 0, 1024, 512);

  // Region A (0..512, 0..256): B9 lower trapezoidal black grille with satin aero slats
  const gGrad = c.createLinearGradient(0, 0, 0, 256);
  gGrad.addColorStop(0, '#0a0e13');
  gGrad.addColorStop(.5, '#121922');
  gGrad.addColorStop(1, '#070b0f');
  c.fillStyle = gGrad;
  c.fillRect(0, 0, 512, 256);
  for (let x = 14; x < 512; x += 22) {
    c.strokeStyle = 'rgba(255,255,255,0.05)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x - 10, 256);
    c.stroke();
  }
  for (let row = 0; row < 4; row++) {
    const ry = 36 + row * 56;
    const barGrad = c.createLinearGradient(0, ry - 6, 0, ry + 6);
    barGrad.addColorStop(0, '#d8e0e6');
    barGrad.addColorStop(.5, '#8c99a4');
    barGrad.addColorStop(1, '#2f3a44');
    c.fillStyle = barGrad;
    c.fillRect(22, ry - 4, 468, 8);
  }

  // Region B (512..768, 0..256): Front/Rear VW emblem disc (clean high-contrast mark)
  c.fillStyle = '#0c1218';
  c.fillRect(512, 0, 256, 256);
  const bx = 640, by = 128;
  const bRad = c.createRadialGradient(bx, by, 12, bx, by, 108);
  bRad.addColorStop(0, '#18222d');
  bRad.addColorStop(.78, '#0c1218');
  bRad.addColorStop(1, '#06090d');
  c.fillStyle = bRad;
  c.beginPath();
  c.arc(bx, by, 106, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#eef4f8';
  c.lineWidth = 11;
  c.beginPath();
  c.arc(bx, by, 96, 0, Math.PI * 2);
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.35)';
  c.lineWidth = 3;
  c.beginPath();
  c.arc(bx, by, 84, 0, Math.PI * 2);
  c.stroke();
  // Crisp geometric "V" and "W" inside the roundel
  c.strokeStyle = '#f2f7fb';
  c.lineWidth = 12;
  c.lineCap = 'butt';
  c.lineJoin = 'miter';
  // Upper V
  c.beginPath();
  c.moveTo(bx - 36, by - 76);
  c.lineTo(bx, by - 4);
  c.lineTo(bx + 36, by - 76);
  c.stroke();
  // Lower W
  c.beginPath();
  c.moveTo(bx - 64, by - 36);
  c.lineTo(bx - 28, by + 68);
  c.lineTo(bx, by + 12);
  c.lineTo(bx + 28, by + 68);
  c.lineTo(bx + 64, by - 36);
  c.stroke();
  // Subtle gap cut between V and W
  c.strokeStyle = '#0c1218';
  c.lineWidth = 7;
  c.beginPath();
  c.moveTo(bx - 26, by + 2);
  c.lineTo(bx + 26, by + 2);
  c.stroke();

  // Region C (768..1024, 0..256): Rear boot lettering atlas ("M A G O T A N", "一汽-大众", "380 TSI")
  c.clearRect(768, 0, 256, 256);
  c.fillStyle = '#dce4eb';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '600 32px "Segoe UI", sans-serif';
  c.fillText('M A G O T A N', 896, 56);
  c.font = '600 30px "Segoe UI", "Microsoft YaHei", sans-serif';
  c.fillText('380 TSI', 896, 138);
  c.fillText('一汽-大众', 896, 208);

  // Region D (0..512, 256..512): Showroom plate "MAGOTAN"
  const pGrad = c.createLinearGradient(0, 256, 0, 512);
  pGrad.addColorStop(0, '#f0f5f8');
  pGrad.addColorStop(.55, '#dce4ea');
  pGrad.addColorStop(1, '#c4d0d9');
  c.fillStyle = pGrad;
  c.fillRect(14, 272, 484, 224);
  c.strokeStyle = '#18222c';
  c.lineWidth = 10;
  c.strokeRect(18, 276, 476, 216);
  c.fillStyle = '#121b24';
  c.font = 'bold 64px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('MAGOTAN', 256, 386);

  // Region E (512..1024, 256..512): Smoked dark-ruby taillight internal housing
  const tGrad = c.createLinearGradient(512, 256, 512, 512);
  tGrad.addColorStop(0, '#180508');
  tGrad.addColorStop(.5, '#33080f');
  tGrad.addColorStop(1, '#120406');
  c.fillStyle = tGrad;
  c.fillRect(512, 256, 512, 256);
  c.strokeStyle = 'rgba(210, 45, 58, 0.36)';
  c.lineWidth = 3.5;
  for (let i = 0; i < 16; i++) {
    const sx = 528 + i * 30;
    c.beginPath();
    c.moveTo(sx, 272);
    c.lineTo(sx + 16, 384);
    c.lineTo(sx, 496);
    c.stroke();
  }

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Alpha mask for the B9 full-width rear light bar + outer crystalline chevron-X LED wings. */
export function createMagotanTailMask(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const c = cv.getContext('2d');
  if (!c) return null;
  c.fillStyle = '#000000';
  c.fillRect(0, 0, 512, 128);

  // Full-width upper & lower slim continuous light blades.
  c.fillStyle = '#f0f0f0';
  c.fillRect(10, 18, 492, 10);
  c.fillStyle = '#a8a8a8';
  c.fillRect(10, 102, 492, 7);
  // Central bridge accent flanking the illuminated VW emblem.
  c.fillStyle = '#ffffff';
  c.fillRect(148, 59, 82, 8);
  c.fillRect(282, 59, 82, 8);

  // Signature B9 crystalline X/chevron matrix prisms on left & right wings.
  const drawWingPrisms = (x0: number, dir: 1 | -1) => {
    c.fillStyle = '#ffffff';
    for (let i = 0; i < 5; i++) {
      const cx = x0 + dir * i * 26;
      c.beginPath();
      c.moveTo(cx, 34);
      c.lineTo(cx + dir * 10, 34);
      c.lineTo(cx + dir * 18, 64);
      c.lineTo(cx + dir * 10, 94);
      c.lineTo(cx, 94);
      c.lineTo(cx + dir * 8, 64);
      c.closePath();
      c.fill();
    }
  };
  drawWingPrisms(18, 1);
  drawWingPrisms(494, -1);

  const tex = new T.CanvasTexture(cv);
  tex.anisotropy = 4;
  return tex;
}

export function setMagotanUVRegion(
  mesh: T.Mesh,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  flipX = false,
): T.Mesh {
  const uv = mesh.geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = flipX ? 1 - uv.getX(i) : uv.getX(i);
    const v = 1 - uv.getY(i);
    uv.setXY(i, T.MathUtils.lerp(u0, u1, u), T.MathUtils.lerp(v0, v1, v));
  }
  uv.needsUpdate = true;
  return mesh;
}

export interface MagotanInteriorTextures {
  seatLeather: T.CanvasTexture | null;
  doorLeather: T.CanvasTexture | null;
  dashLeather: T.CanvasTexture | null;
  carbonAccent: T.CanvasTexture | null;
  wheelButtons: T.CanvasTexture | null;
  wheelGrip: T.CanvasTexture | null;
  consoleControls: T.CanvasTexture | null;
  lightSwitch: T.CanvasTexture | null;
  speakerGrille: T.CanvasTexture | null;
  roofConsole: T.CanvasTexture | null;
}

function cachedCanvasTex(
  key: string,
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => void,
  assets?: VehicleAssetRegistry,
  repeat?: [number, number],
): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const make = (c: CanvasRenderingContext2D) => { draw(c, w, h); };
  let cv: HTMLCanvasElement;
  if (assets) {
    cv = assets.canvas(key, w, h, make);
  } else {
    cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const c = cv.getContext('2d');
    if (c) make(c);
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  return tex;
}

/**
 * Procedural China-market 2024 Magotan B9 interior textures:
 * diamond-quilted perforated cognac seat leather with white stitching/piping,
 * white-stitched cognac dash/door wrap, diagonal woven carbon door inlay,
 * illuminated steering wheel multifunction pods, light switch & console controls.
 */
export function createMagotanInteriorTextures(assets?: VehicleAssetRegistry): MagotanInteriorTextures {
  const seatLeather = cachedCanvasTex('magotan-b9/seat-quilted-cognac', 512, 512, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#724124');
    g.addColorStop(.5, '#895230');
    g.addColorStop(1, '#704023');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    // Fine leather grain + perforation dots inside diamond field
    c.fillStyle = 'rgba(42, 20, 8, 0.24)';
    for (let y = 12; y < h; y += 16) {
      for (let x = 14 + ((y / 16) % 2) * 8; x < w - 12; x += 16) {
        c.fillRect(x, y, 2, 2);
      }
    }
    // Crisp cognac diamond quilting seams
    c.strokeStyle = 'rgba(54, 24, 10, 0.42)';
    c.lineWidth = 2.4;
    for (let k = -h; k < w + h; k += 64) {
      c.beginPath(); c.moveTo(k, 0); c.lineTo(k + h * .75, h); c.stroke();
      c.beginPath(); c.moveTo(k, 0); c.lineTo(k - h * .75, h); c.stroke();
    }
    c.strokeStyle = 'rgba(232, 186, 148, 0.28)';
    c.lineWidth = 1;
    for (let k = -h; k < w + h; k += 64) {
      c.beginPath(); c.moveTo(k + 2, 0); c.lineTo(k + 2 + h * .75, h); c.stroke();
    }
    // White contrast piping borders near left & right seat bolster seams (Photo 3 & 4)
    for (const px of [24, w - 24]) {
      c.fillStyle = '#f2efe9';
      c.fillRect(px - 3, 0, 6, h);
      c.strokeStyle = 'rgba(30, 18, 10, 0.35)';
      c.lineWidth = 1.5;
      c.strokeRect(px - 3, 0, 6, h);
    }
    // White contrast saddle-stitch rows next to piping
    c.strokeStyle = '#f4f0e8';
    c.lineWidth = 2.2;
    c.setLineDash([7, 5]);
    for (const sx of [36, w - 36]) {
      c.beginPath(); c.moveTo(sx, 0); c.lineTo(sx, h); c.stroke();
    }
    c.setLineDash([]);
  }, assets);

  const doorLeather = cachedCanvasTex('magotan-b9/cognac-white-stitch', 512, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#7c4829');
    g.addColorStop(.5, '#8c5331');
    g.addColorStop(1, '#6f3f23');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.025)';
    for (let i = 0; i < 650; i++) {
      c.fillRect((i * 73) % w, (i * 41) % h, 2, 2);
    }
    // Twin crisp white horizontal contrast stitching lines (signature B9 dash & door shelf)
    c.strokeStyle = '#f5f2eb';
    c.lineWidth = 2.6;
    c.setLineDash([9, 5]);
    for (const sy of [26, h - 26]) {
      c.beginPath(); c.moveTo(0, sy); c.lineTo(w, sy); c.stroke();
    }
    c.setLineDash([]);
  }, assets);

  const dashLeather = cachedCanvasTex('magotan-b9/dark-dash-soft', 256, 256, (c, w, h) => {
    c.fillStyle = '#1b1f25';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 1200; i++) {
      c.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.12)';
      c.fillRect((i * 53) % w, (i * 37) % h, 2, 2);
    }
  }, assets, [3, 2]);

  const carbonAccent = cachedCanvasTex('magotan-b9/woven-carbon', 256, 256, (c, w, h) => {
    c.fillStyle = '#15191f';
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      for (let x = 0; x < w; x += 8) {
        const shift = ((x + y) / 8) % 2 === 0;
        c.fillStyle = shift ? '#272d36' : '#1b2027';
        c.fillRect(x, y, 7, 4);
        c.fillStyle = shift ? '#1f242c' : '#2e3540';
        c.fillRect(x, y + 4, 7, 4);
      }
    }
  }, assets, [3, 2]);

  const wheelGrip = cachedCanvasTex('magotan-b9/perforated-wheel-grip', 1024, 128, (c, w, h) => {
    c.fillStyle = '#22262b'; c.fillRect(0, 0, w, h);
    for (let y = 5; y < h; y += 10) for (let x = 4; x < w; x += 10) {
      // Torus U runs around the wheel: smooth top/bottom, punched side grips.
      if (Math.abs(Math.cos(x / w * Math.PI * 2)) < .58) continue;
      const px = x + ((y / 10 | 0) % 2) * 4;
      c.fillStyle = '#11151a'; c.beginPath(); c.arc(px, y, 1.5, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(180,190,200,.12)'; c.fillRect(px - 1, y + 2, 2, 1);
    }
  }, assets);

  const wheelButtons = cachedCanvasTex('magotan-b9/wheel-pods-reference-v2', 512, 256, (c, w, h) => {
    c.fillStyle = '#11161c'; c.fillRect(0, 0, w, h);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const cx of [128, 384]) {
      const gloss = c.createLinearGradient(0, 24, 0, 230);
      gloss.addColorStop(0, '#323a43'); gloss.addColorStop(.42, '#10161d'); gloss.addColorStop(1, '#242b34');
      c.fillStyle = gloss; c.fillRect(cx - 118, 20, 236, 216);
      c.strokeStyle = '#53606d'; c.lineWidth = 2; c.strokeRect(cx - 118, 20, 236, 216);
      c.strokeStyle = '#0a0e13';
      for (const y of [90, 163]) { c.beginPath(); c.moveTo(cx - 110, y); c.lineTo(cx + 110, y); c.stroke(); }
    }
    // Separate capacitive cruise and menu pods, matching the B9 reference.
    c.fillStyle = '#edf2f6'; c.font = '500 21px "Segoe UI", sans-serif';
    c.fillText('+', 128, 52); c.fillText('SET', 57, 124); c.fillText('RES', 199, 124);
    c.fillText('−', 128, 148); c.fillText('◀    VOL    ▶', 128, 203);
    c.fillText('▲', 384, 52); c.fillText('◀   OK   ▶', 384, 124);
    c.fillText('VIEW', 323, 200); c.fillText('▼', 384, 150); c.fillText('♫', 452, 200);
  }, assets);

  const consoleControls = cachedCanvasTex('magotan-b9/console-controls', 256, 512, (c, w, h) => {
    c.fillStyle = '#11161d';
    c.fillRect(0, 0, w, h);
    // Start/Stop button top section
    c.fillStyle = '#1d242e';
    c.fillRect(24, 24, w - 48, 132);
    c.strokeStyle = '#9aa5b2';
    c.lineWidth = 4;
    c.strokeRect(24, 24, w - 48, 132);
    c.fillStyle = '#f2f4f7';
    c.font = '600 24px "Segoe UI", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('ENGINE', w / 2, 66);
    c.fillText('START STOP', w / 2, 108);
    // EPB (P) middle section
    c.fillStyle = '#191f27';
    c.fillRect(24, 186, w - 48, 128);
    c.strokeStyle = '#626d7a';
    c.lineWidth = 3;
    c.strokeRect(24, 186, w - 48, 128);
    c.strokeStyle = '#e04e58';
    c.lineWidth = 4;
    c.beginPath(); c.arc(w / 2, 250, 26, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#f5f6f8';
    c.font = '700 32px "Segoe UI", sans-serif';
    c.fillText('P', w / 2, 252);
    // Auto Hold bottom section
    c.fillStyle = '#191f27';
    c.fillRect(24, 344, w - 48, 128);
    c.strokeStyle = '#626d7a';
    c.lineWidth = 3;
    c.strokeRect(24, 344, w - 48, 128);
    c.fillStyle = '#f2f4f7';
    c.font = '700 32px "Segoe UI", sans-serif';
    c.fillText('AUTO', w / 2, 392);
    c.font = '600 24px "Segoe UI", sans-serif';
    c.fillStyle = '#73d69d';
    c.fillText('HOLD', w / 2, 434);
  }, assets);

  const lightSwitch = cachedCanvasTex('magotan-b9/light-switch', 512, 192, (c, w, h) => {
    c.fillStyle = '#11161d';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#333d48';
    c.lineWidth = 4;
    c.strokeRect(10, 10, w - 20, h - 20);
    c.fillStyle = '#e8edf2';
    c.font = '600 28px "Segoe UI", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#f0a642';
    c.fillRect(210, 28, 92, 8);
    c.fillStyle = '#e8edf2';
    c.fillText('AUTO', 256, 78);
    c.font = '600 22px "Segoe UI", sans-serif';
    c.fillStyle = '#b9c3ce';
    c.fillText('FRONT', 96, 118);
    c.fillText('MODE', 256, 134);
    c.fillText('REAR', 416, 118);
  }, assets);

  const speakerGrille = cachedCanvasTex('magotan-b9/speaker-grille', 256, 256, (c, w, h) => {
    c.fillStyle = '#10141a';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#252c35';
    for (let y = 10; y < h - 8; y += 10) {
      for (let x = 10 + ((y / 10) % 2) * 5; x < w - 8; x += 10) {
        c.beginPath(); c.arc(x, y, 2.2, 0, Math.PI * 2); c.fill();
      }
    }
    c.strokeStyle = '#404954';
    c.lineWidth = 4;
    c.strokeRect(6, 6, w - 12, h - 12);
  }, assets);

  const roofConsole = cachedCanvasTex('magotan-b9/roof-console', 512, 256, (c, w, h) => {
    c.fillStyle = '#141920';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#3d4754';
    c.lineWidth = 3;
    c.strokeRect(12, 12, w - 24, h - 24);
    c.fillStyle = '#e4e8ec';
    c.font = '600 28px "Segoe UI", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('SOS', w * .5, 42);
    c.strokeStyle = '#d9dfe6';
    c.lineWidth = 3;
    c.strokeRect(72, 110, 90, 56);
    c.strokeRect(w - 162, 110, 90, 56);
    c.fillStyle = '#cfd7df';
    c.font = '500 22px "Segoe UI", sans-serif';
    c.fillText('DOOR', w * .5, 196);
  }, assets);

  return {
    seatLeather,
    doorLeather,
    dashLeather,
    carbonAccent,
    wheelButtons,
    wheelGrip,
    consoleControls,
    lightSwitch,
    speakerGrille,
    roofConsole,
  };
}
