import * as T from 'three';
import { surfaceGrid } from './SurfaceVehicleGeometry';
import type { Vector3Tuple as P } from './VehicleVisualConfig';

/** Exponential indirect ambient light falloff for concealed LED coves (zero PointLight overhead). */
export function denzaAmbientFalloff(): T.DataTexture {
  const w = 32, h = 64;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const fy = y / (h - 1);
    const decay = Math.exp(-fy * 3.8) * Math.pow(1 - fy, 1.5);
    for (let x = 0; x < w; x++) {
      const fx = x / (w - 1);
      const edge = Math.pow(Math.sin(Math.PI * fx), 0.75);
      // Three.js alphaMap samples the GREEN channel (RGB = val, A = 255)!
      const val = Math.round(255 * T.MathUtils.clamp(0.86 * decay * edge, 0, 1));
      data.set([val, val, val, 255], (y * w + x) * 4);
    }
  }
  const tex = new T.DataTexture(data, w, h, T.RGBAFormat);
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Flush curved ambient light-wash plane aligned to adjacent dash/door/console leather. */
export function denzaAmbientWash(
  name: string,
  rows: number,
  cols: number,
  point: (u: number, v: number) => P,
  material: T.Material,
): T.Mesh {
  const mesh = surfaceGrid(name, rows, cols, point, material);
  const uv = mesh.geometry.getAttribute('uv');
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      uv.setXY(r * (cols + 1) + c, c / cols, r / rows);
    }
  }
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  return mesh;
}

/** 2x2 diagonal twill real carbon-fiber albedo (sRGB RGBAFormat for WebGL2) + relief bump map. */
export function denzaCarbonTextures(): { map: T.DataTexture; bumpMap: T.DataTexture } {
  const size = 128;
  const col = new Uint8Array(size * size * 4);
  const bmp = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cellX = Math.floor(x / 8), cellY = Math.floor(y / 8);
      const warp = ((cellX + cellY) & 3) < 2;
      const local = warp ? (x & 7) : (y & 7);
      const sheen = Math.sin(((local + 0.5) * Math.PI) / 8);
      const v = Math.round(36 + 26 * sheen + (warp ? 18 : 0));
      col.set([Math.round(v * 0.92), Math.round(v * 0.96), v, 255], (y * size + x) * 4);
      bmp[y * size + x] = Math.round(112 + 48 * sheen + (warp ? 18 : -14));
    }
  }
  const map = new T.DataTexture(col, size, size, T.RGBAFormat);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(8, 8);
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;

  const bumpMap = new T.DataTexture(bmp, size, size, T.RedFormat);
  bumpMap.wrapS = bumpMap.wrapT = T.RepeatWrapping;
  bumpMap.repeat.set(8, 8);
  bumpMap.magFilter = T.LinearFilter;
  bumpMap.minFilter = T.LinearMipmapLinearFilter;
  bumpMap.generateMipmaps = true;
  bumpMap.needsUpdate = true;
  return { map, bumpMap };
}

/** Fine pebbled Nappa leather relief bump map. */
export function denzaLeatherBump(): T.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size);
  let seed = 49157;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const grain = (seed >>> 24) * 0.16;
      const wave = 12 * Math.sin((x + y) * 0.42) * Math.cos((x - y) * 0.36);
      data[y * size + x] = Math.round(T.MathUtils.clamp(124 + grain + wave, 0, 255));
    }
  }
  const tex = new T.DataTexture(data, size, size, T.RedFormat);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** 2026 Z9GT signature diamond-quilted perforated Lava Red Nappa leather (seats & door inserts). */
export function denzaQuiltedLavaLeather(): { map: T.CanvasTexture | null; bumpMap: T.CanvasTexture | null } {
  if (typeof document === 'undefined') return { map: null, bumpMap: null };
  const s = 512;
  const cv = document.createElement('canvas'); cv.width = s; cv.height = s;
  const ctx = cv.getContext('2d');
  const bcv = document.createElement('canvas'); bcv.width = s; bcv.height = s;
  const bctx = bcv.getContext('2d');
  if (!ctx || !bctx) return { map: null, bumpMap: null };

  // Rich Lava Red leather base with subtle pillowed shading inside each diamond
  ctx.fillStyle = '#791c24'; ctx.fillRect(0, 0, s, s);
  bctx.fillStyle = '#b4b4b4'; bctx.fillRect(0, 0, s, s);

  const step = 64;
  // Subtle micro-perforation dots inside diamond centers
  ctx.fillStyle = 'rgba(26, 6, 8, 0.28)';
  bctx.fillStyle = '#686868';
  for (let y = 16; y < s; y += 16) {
    for (let x = 16; x < s; x += 16) {
      const dx = ((x + y) % step) / step;
      const dy = ((x - y + s) % step) / step;
      if (dx > 0.20 && dx < 0.80 && dy > 0.20 && dy < 0.80) {
        ctx.beginPath(); ctx.arc(x, y, 1.3, 0, Math.PI * 2); ctx.fill();
        bctx.beginPath(); bctx.arc(x, y, 1.4, 0, Math.PI * 2); bctx.fill();
      }
    }
  }

  // Refined luxury quilted crease lines + crisp contrast stitch dashes
  for (let d = -s; d <= s * 2; d += step) {
    ctx.strokeStyle = 'rgba(38, 8, 12, 0.45)'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(d, 0); ctx.lineTo(d + s, s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(d, s); ctx.lineTo(d + s, 0); ctx.stroke();
    bctx.strokeStyle = '#4a4a4a'; bctx.lineWidth = 4.5;
    bctx.beginPath(); bctx.moveTo(d, 0); bctx.lineTo(d + s, s); bctx.stroke();
    bctx.beginPath(); bctx.moveTo(d, s); bctx.lineTo(d + s, 0); bctx.stroke();

    ctx.strokeStyle = 'rgba(222, 134, 140, 0.55)'; ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.moveTo(d, 0); ctx.lineTo(d + s, s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(d, s); ctx.lineTo(d + s, 0); ctx.stroke();
    ctx.setLineDash([]);
  }

  const map = new T.CanvasTexture(cv);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(1, 1);
  map.anisotropy = 4;

  const bumpMap = new T.CanvasTexture(bcv);
  bumpMap.wrapS = bumpMap.wrapT = T.RepeatWrapping;
  bumpMap.repeat.set(1, 1);
  bumpMap.anisotropy = 4;
  return { map, bumpMap };
}

/** Devialet brushed metallic acoustic speaker grille texture (micro-perforated concentric pattern). */
export function denzaDevialetGrilleTexture(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const s = 256;
  const cv = document.createElement('canvas'); cv.width = s; cv.height = s;
  const ctx = cv.getContext('2d'); if (!ctx) return null;

  const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
  g.addColorStop(0, '#c6cfd6');
  g.addColorStop(0.65, '#8e98a2');
  g.addColorStop(1, '#58626b');
  ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);

  // Concentric Devialet precision-drilled micro perforations
  ctx.fillStyle = '#12171d';
  for (let ring = 1; ring <= 8; ring++) {
    const r = ring * 13.5;
    const count = Math.max(8, Math.round((2 * Math.PI * r) / 9.5));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + ring * 0.25;
      ctx.beginPath();
      ctx.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = '#e5edf2'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(128, 128, 118, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#182028';
  ctx.beginPath(); ctx.arc(128, 128, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e4ecf2'; ctx.font = '700 10px "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('D', 128, 129);

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export interface DenzaControlAtlas {
  readonly map: T.CanvasTexture | null;
  readonly emissiveMap: T.CanvasTexture | null;
}

export const ATLAS_CELL = {
  wheelLeft: [0, 0.75, 0.5, 1.0] as const,
  wheelRight: [0.5, 0.75, 1.0, 1.0] as const,
  consoleBar: [0, 0.50, 0.5, 0.75] as const,
  wirelessPad: [0.5, 0.50, 1.0, 0.75] as const,
  doorSwitch: [0, 0.25, 0.5, 0.50] as const,
  airVent: [0.5, 0.25, 1.0, 0.50] as const,
  paddles: [0, 0.0, 0.5, 0.25] as const,
  emblemAndStalk: [0.5, 0.0, 1.0, 0.25] as const,
};

/** Apply a normalized [u0, v0, u1, v1] atlas cell onto a mesh's UVs. */
export function mapAtlasUV(mesh: T.Mesh, cell: readonly [number, number, number, number]): T.Mesh {
  const uv = mesh.geometry.getAttribute('uv');
  if (!uv) return mesh;
  const [u0, v0, u1, v1] = cell;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, T.MathUtils.lerp(u0, u1, uv.getX(i)), T.MathUtils.lerp(v0, v1, uv.getY(i)));
  }
  uv.needsUpdate = true;
  return mesh;
}

/**
 * Single 1024 x 1024 high-res close-range cabin control atlas + night backlight emissive mask.
 * Renders crisp icons on steering pads, console toggles, Qi wireless pad, door switches, vents,
 * red BOOST paddle, and DENZA crest with zero extra geometry.
 */
export function createDenzaControlAtlas(): DenzaControlAtlas {
  if (typeof document === 'undefined') return { map: null, emissiveMap: null };
  const W = 1024, H = 1024;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const ecv = document.createElement('canvas'); ecv.width = W; ecv.height = H;
  const e = ecv.getContext('2d');
  if (!c || !e) return { map: null, emissiveMap: null };

  c.fillStyle = '#0c1016'; c.fillRect(0, 0, W, H);
  e.fillStyle = '#000000'; e.fillRect(0, 0, W, H);

  const drawLegend = (txt: string, x: number, y: number, size: number, col = '#dde6f0', glow = true) => {
    for (const [ctx, fill] of [[c, col], ...(glow ? [[e, col]] : [])] as [CanvasRenderingContext2D, string][]) {
      ctx.save();
      ctx.fillStyle = fill;
      ctx.font = `600 ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, x, y);
      ctx.restore();
    }
  };

  // Note: Canvas Y=0 maps to UV V=1! So row 0 (y=0..256) is V=[0.75, 1.0].
  // ── CELL (0,0): STEERING WHEEL LEFT ADAS SWITCH PAD (0..512, 0..256) ──────
  c.fillStyle = '#0c1016'; c.fillRect(0, 0, 512, 256);
  c.strokeStyle = 'rgba(200,214,228,0.16)'; c.lineWidth = 3;
  c.strokeRect(14, 14, 484, 228);
  drawLegend('RES +', 132, 68, 28);
  drawLegend('SET −', 132, 188, 28);
  drawLegend('LCC', 380, 68, 28, '#54c4ff');
  drawLegend('⇕ DIST', 380, 188, 26);
  // Central scroll wheel recess shading
  c.fillStyle = '#18202a'; c.fillRect(224, 54, 64, 148);
  c.strokeStyle = '#6c7a89'; c.lineWidth = 2;
  for (let y = 66; y <= 190; y += 14) { c.beginPath(); c.moveTo(232, y); c.lineTo(280, y); c.stroke(); }

  // ── CELL (1,0): STEERING WHEEL RIGHT MEDIA/CLUSTER PAD (512..1024, 0..256) ─
  c.fillStyle = '#0c1016'; c.fillRect(512, 0, 512, 256);
  c.strokeStyle = 'rgba(200,214,228,0.16)'; c.lineWidth = 3;
  c.strokeRect(526, 14, 484, 228);
  drawLegend('VOICE', 644, 68, 25);
  drawLegend('360°', 644, 188, 28, '#4cc4ff');
  drawLegend('MENU', 892, 68, 26);
  drawLegend('VOL', 892, 188, 26);
  c.fillStyle = '#18202a'; c.fillRect(736, 54, 64, 148);
  c.strokeStyle = '#6c7a89'; c.lineWidth = 2;
  for (let y = 66; y <= 190; y += 14) { c.beginPath(); c.moveTo(744, y); c.lineTo(792, y); c.stroke(); }

  // ── CELL (0,1): CONSOLE PHYSICAL SHORTCUT TOGGLE BAR (0..512, 256..512) ───
  c.fillStyle = '#0d1117'; c.fillRect(0, 256, 512, 256);
  const keys = [
    ['EV/HEV', '#3ce09b'], ['MODE', '#eef4fa'], ['云辇-A', '#60c2ff'],
    ['△', '#ff4747'], ['HOLD', '#3ce09b'], ['A/C', '#eef4fa'],
  ] as const;
  keys.forEach(([label, col], idx) => {
    const kx = 12 + idx * 82;
    c.fillStyle = '#171d26'; c.fillRect(kx, 286, 74, 196);
    c.strokeStyle = '#4e5968'; c.lineWidth = 2; c.strokeRect(kx, 286, 74, 196);
    drawLegend(label, kx + 37, 384, label.length > 3 ? 17 : 22, col);
  });

  // ── CELL (1,1): FLOCKED DUAL 50W WIRELESS CHARGER PAD (512..1024, 256..512) ─
  c.fillStyle = '#181c22'; c.fillRect(512, 256, 512, 256);
  // Subtle flocked texture speckles + twin Qi coil icons
  c.strokeStyle = 'rgba(180,192,206,0.28)'; c.lineWidth = 3;
  for (const cx of [648, 888]) {
    c.beginPath(); c.arc(cx, 384, 54, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(cx, 384, 34, 0, Math.PI * 2); c.stroke();
    drawLegend('⚡ 50W', cx, 384, 20, '#8ba0b4', true);
  }
  c.fillStyle = '#2c3440'; c.fillRect(764, 276, 8, 216);

  // ── CELL (0,2): DOOR WINDOW & MIRROR SWITCH POD (0..512, 512..768) ────────
  c.fillStyle = '#0c1016'; c.fillRect(0, 512, 512, 256);
  const winLabels = ['L', 'FOLD', 'R', 'LOCK', 'FL', 'FR', 'RL', 'RR'];
  winLabels.forEach((lbl, i) => {
    const colIdx = i % 4, rowIdx = Math.floor(i / 4);
    const x = 22 + colIdx * 118, y = 536 + rowIdx * 108;
    c.fillStyle = '#181f28'; c.fillRect(x, y, 100, 86);
    c.strokeStyle = '#536070'; c.lineWidth = 2; c.strokeRect(x, y, 100, 86);
    drawLegend(lbl, x + 50, y + 44, 22, '#dce6f0');
  });

  // ── CELL (1,2): VERTICAL CHROME AIR VENT LOUVERS (512..1024, 512..768) ────
  c.fillStyle = '#070a0e'; c.fillRect(512, 512, 512, 256);
  for (let x = 548; x < 996; x += 48) {
    c.fillStyle = '#161c24'; c.fillRect(x, 526, 22, 228);
    c.fillStyle = '#7e8a96'; c.fillRect(x + 18, 526, 4, 228);
  }
  // Brushed satin central thumb toggle
  c.fillStyle = '#c8d2da'; c.fillRect(718, 616, 100, 48);
  c.fillStyle = '#5d6874'; c.fillRect(726, 636, 84, 8);

  // ── CELL (0,3): RED BOOST PADDLE (LEFT HALF) & SATIN REGEN PADDLE (RIGHT) ─
  // Left half (0..256, 768..1024): Anodized Crimson BOOST paddle
  const bGrad = c.createLinearGradient(0, 768, 256, 1024);
  bGrad.addColorStop(0, '#c81d22'); bGrad.addColorStop(0.5, '#e82e2e'); bGrad.addColorStop(1, '#8c1216');
  c.fillStyle = bGrad; c.fillRect(0, 768, 256, 256);
  drawLegend('BOOST', 128, 882, 34, '#ffffff', true);
  drawLegend('▲', 128, 942, 28, '#ffd4d4', true);
  // Right half (256..512, 768..1024): Satin Titanium Regen paddle
  const rGrad = c.createLinearGradient(256, 768, 512, 1024);
  rGrad.addColorStop(0, '#8d97a2'); rGrad.addColorStop(0.5, '#c4ced6'); rGrad.addColorStop(1, '#6f7984');
  c.fillStyle = rGrad; c.fillRect(256, 768, 256, 256);
  drawLegend('REGEN', 384, 882, 30, '#141a22', false);
  drawLegend('− / +', 384, 942, 26, '#232d38', false);

  // ── CELL (1,3): DENZA SHIELD EMBLEM & COLUMN SHIFTER LEGENDS (512..1024, 768..1024) ─
  c.fillStyle = '#11161d'; c.fillRect(512, 768, 512, 256);
  // Left sub-square (512..768): DENZA Lotus Emblem on brushed obsidian boss
  c.strokeStyle = '#dde6ee'; c.lineWidth = 7;
  c.beginPath(); c.arc(640, 896, 82, 0, Math.PI * 2); c.stroke();
  c.strokeStyle = '#f2f7fb'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(640, 828); c.quadraticCurveTo(676, 896, 640, 964);
  c.quadraticCurveTo(604, 896, 640, 828); c.stroke();
  c.fillStyle = '#f2f7fb'; c.beginPath(); c.arc(640, 896, 10, 0, Math.PI * 2); c.fill();
  // Right sub-square (768..1024): Electronic Column Shifter Stalk R / N / D / P
  c.fillStyle = '#19212a'; c.fillRect(784, 792, 224, 208);
  drawLegend('R   N   D', 896, 868, 30, '#e4edf5', true);
  drawLegend('◄  [ P ]', 896, 938, 28, '#54c4ff', true);

  const map = new T.CanvasTexture(cv);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new T.CanvasTexture(ecv);
  emissiveMap.colorSpace = T.SRGBColorSpace;
  emissiveMap.anisotropy = 4;

  return { map, emissiveMap };
}
