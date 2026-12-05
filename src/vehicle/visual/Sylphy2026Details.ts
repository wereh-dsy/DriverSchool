import * as T from 'three';
import type { VehicleAssetRegistry } from './VehicleAssetRegistry';

/**
 * Exterior 1024x512 atlas + full-width tail mask for 2026 15th-Gen Nissan Sylphy.
 */
export function createSylphyExteriorAtlas(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = 512;
  const c = cv.getContext('2d');
  if (!c) return null;
  c.fillStyle = '#0d1117';
  c.fillRect(0, 0, 1024, 512);

  // Region A (0..512, 0..256): V-Motion 3.0 digital dark grille texture with radiating chevron facets
  const gGrad = c.createLinearGradient(0, 0, 0, 256);
  gGrad.addColorStop(0, '#0a0d12');
  gGrad.addColorStop(0.5, '#151b23');
  gGrad.addColorStop(1, '#080b0f');
  c.fillStyle = gGrad;
  c.fillRect(0, 0, 512, 256);

  // Subtle geometric chevron honeycomb cells
  c.strokeStyle = 'rgba(180, 198, 214, 0.14)';
  c.lineWidth = 2;
  for (let row = 0; row < 12; row++) {
    const ry = 14 + row * 20;
    for (let col = 0; col < 18; col++) {
      const cx = 14 + col * 28 + (row % 2) * 14;
      c.beginPath();
      c.moveTo(cx - 10, ry);
      c.lineTo(cx, ry - 7);
      c.lineTo(cx + 10, ry);
      c.lineTo(cx, ry + 7);
      c.closePath();
      c.stroke();
    }
  }
  // Angled satin-gunmetal V-wing accents flanking center
  for (const side of [-1, 1] as const) {
    for (let k = 0; k < 5; k++) {
      const y = 38 + k * 42;
      const x0 = 256 + side * (52 + k * 14);
      const x1 = 256 + side * (160 + k * 18);
      const wingGrad = c.createLinearGradient(x0, y, x1, y - 16);
      wingGrad.addColorStop(0, '#38434e');
      wingGrad.addColorStop(0.5, '#9ba8b4');
      wingGrad.addColorStop(1, '#2a333c');
      c.strokeStyle = wingGrad;
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(x0, y);
      c.lineTo(x1, y - 16);
      c.stroke();
    }
  }

  // Region B (512..768, 0..256): Modern Flat 2020+ Nissan Emblem ("NISSAN" across open ring)
  c.fillStyle = '#0c1118';
  c.fillRect(512, 0, 256, 256);
  const bx = 640;
  const by = 128;
  const bRad = c.createRadialGradient(bx, by, 14, bx, by, 108);
  bRad.addColorStop(0, '#171f28');
  bRad.addColorStop(0.82, '#0c1118');
  bRad.addColorStop(1, '#070a0f');
  c.fillStyle = bRad;
  c.beginPath();
  c.arc(bx, by, 104, 0, Math.PI * 2);
  c.fill();

  // Open upper & lower silver arcs
  c.strokeStyle = '#e8eff5';
  c.lineWidth = 10;
  c.lineCap = 'round';
  c.beginPath();
  c.arc(bx, by, 78, Math.PI * 1.14, Math.PI * 1.86);
  c.stroke();
  c.beginPath();
  c.arc(bx, by, 78, Math.PI * 0.14, Math.PI * 0.86);
  c.stroke();

  // Central flat horizontal NISSAN crossbar
  c.fillStyle = '#0c1118';
  c.fillRect(bx - 96, by - 22, 192, 44);
  c.strokeStyle = 'rgba(232, 239, 245, 0.35)';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(bx - 88, by - 20);
  c.lineTo(bx + 88, by - 20);
  c.moveTo(bx - 88, by + 20);
  c.lineTo(bx + 88, by + 20);
  c.stroke();
  c.fillStyle = '#f2f7fb';
  c.font = '700 28px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('N I S S A N', bx, by + 1);

  // Region C (768..1024, 0..256): Rear tailgate lettering ("S Y L P H Y", "东风日产", "CVT")
  c.clearRect(768, 0, 256, 256);
  c.fillStyle = '#dbe3ea';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '600 32px "Segoe UI", sans-serif';
  c.fillText('S Y L P H Y', 896, 56);
  c.font = '600 29px "Segoe UI", "Microsoft YaHei", sans-serif';
  c.fillText('东风日产', 896, 138);
  c.font = '600 28px "Segoe UI", sans-serif';
  c.fillText('XTRONIC CVT', 896, 208);

  // Region D (0..512, 256..512): Showroom plate "SYLPHY"
  const pGrad = c.createLinearGradient(0, 256, 0, 512);
  pGrad.addColorStop(0, '#f3f7fa');
  pGrad.addColorStop(0.55, '#dfe6ec');
  pGrad.addColorStop(1, '#c8d3dc');
  c.fillStyle = pGrad;
  c.fillRect(14, 272, 484, 224);
  c.strokeStyle = '#18222c';
  c.lineWidth = 10;
  c.strokeRect(18, 276, 476, 216);
  c.fillStyle = '#121b24';
  c.font = 'bold 70px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('SYLPHY', 256, 386);

  // Region E (512..1024, 256..512): Smoked dark-ruby taillight optical internal fins
  const tGrad = c.createLinearGradient(512, 256, 512, 512);
  tGrad.addColorStop(0, '#160407');
  tGrad.addColorStop(0.5, '#2e070d');
  tGrad.addColorStop(1, '#100305');
  c.fillStyle = tGrad;
  c.fillRect(512, 256, 512, 256);
  c.strokeStyle = 'rgba(220, 40, 52, 0.34)';
  c.lineWidth = 3;
  for (let i = 0; i < 18; i++) {
    const sx = 524 + i * 28;
    c.beginPath();
    c.moveTo(sx, 272);
    c.lineTo(sx + 10, 384);
    c.lineTo(sx, 496);
    c.stroke();
  }

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Alpha mask for 15th-gen Sylphy full-width continuous LED taillight bar + outer wing blades. */
export function createSylphyTailMask(): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const c = cv.getContext('2d');
  if (!c) return null;
  c.fillStyle = '#000000';
  c.fillRect(0, 0, 512, 128);

  // Full-width upper razor-thin continuous LED light blade (gap around central badge)
  c.fillStyle = '#f2f2f2';
  c.fillRect(10, 22, 214, 10);
  c.fillRect(288, 22, 214, 10);

  // Secondary lower crisp light ribbon across outer wings & bridge
  c.fillStyle = '#bbbbbb';
  c.fillRect(14, 96, 196, 7);
  c.fillRect(302, 96, 196, 7);

  // Outer winged C-bracket light blades
  c.fillStyle = '#ffffff';
  for (const side of [-1, 1] as const) {
    const cx = side < 0 ? 18 : 494;
    c.beginPath();
    c.moveTo(cx, 22);
    c.lineTo(cx - side * 12, 22);
    c.lineTo(cx - side * 12, 103);
    c.lineTo(cx, 103);
    c.closePath();
    c.fill();

    // Inner diagonal feather fins
    for (let k = 0; k < 4; k++) {
      const fx = side < 0 ? 34 + k * 24 : 478 - k * 24;
      c.fillStyle = '#d4d4d4';
      c.fillRect(fx - 3, 44, 6, 40);
    }
  }

  const tex = new T.CanvasTexture(cv);
  tex.anisotropy = 4;
  return tex;
}

export function setSylphyUVRegion(
  mesh: T.Mesh,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  flipU = false,
): void {
  const uv = mesh.geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const su = flipU ? 1 - uv.getX(i) : uv.getX(i);
    uv.setXY(
      i,
      T.MathUtils.lerp(u0, u1, su),
      T.MathUtils.lerp(v0, v1, uv.getY(i)),
    );
  }
  uv.needsUpdate = true;
}

function cachedCanvasTex(
  assets: VehicleAssetRegistry | undefined,
  key: string,
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => void,
): T.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cv = assets
    ? assets.canvas(key, w, h, c => draw(c, w, h))
    : (() => {
        const el = document.createElement('canvas');
        el.width = w;
        el.height = h;
        const c = el.getContext('2d');
        if (c) draw(c, w, h);
        return el;
      })();
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export interface SylphyInteriorTextures {
  seatLeather: T.CanvasTexture | null;
  doorLeather: T.CanvasTexture | null;
  dashSoft: T.CanvasTexture | null;
  climatePanel: T.CanvasTexture | null;
  wheelButtons: T.CanvasTexture | null;
  consoleControls: T.CanvasTexture | null;
  lightPanel: T.CanvasTexture | null;
  speakerGrille: T.CanvasTexture | null;
  roofConsole: T.CanvasTexture | null;
}

export function createSylphyInteriorTextures(assets?: VehicleAssetRegistry): SylphyInteriorTextures {
  // Multi-Layer ergonomic perforated light sand-beige & charcoal stitched leather
  const seatLeather = cachedCanvasTex(assets, 'sylphy-2026/seat-multilayer', 512, 512, (c, w, h) => {
    c.fillStyle = '#c4b49d';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4800; i++) {
      const x = (i * 73) % w;
      const y = (i * 137) % h;
      c.fillStyle = i % 2 ? 'rgba(255,250,242,0.035)' : 'rgba(40,34,26,0.04)';
      c.fillRect(x, y, 2, 2);
    }
    // Modern horizontal Multi-Layer rib quilting & fine micro-perforation
    for (let y = 36; y < h; y += 64) {
      c.strokeStyle = 'rgba(54, 46, 36, 0.34)';
      c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      c.strokeStyle = 'rgba(248, 244, 236, 0.55)';
      c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(0, y + 3); c.lineTo(w, y + 3); c.stroke();
    }
    c.fillStyle = 'rgba(45, 38, 30, 0.32)';
    for (let py = 12; py < h; py += 12) {
      for (let px = 12; px < w; px += 12) {
        if (Math.abs((py % 64) - 36) > 8) {
          c.beginPath();
          c.arc(px + ((py / 12) % 2) * 5, py, 1.15, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    // Twin vertical contrast stitch borders
    c.strokeStyle = 'rgba(244, 238, 228, 0.72)';
    c.setLineDash([7, 5]);
    c.lineWidth = 2;
    for (const sx of [32, w - 32]) {
      c.beginPath(); c.moveTo(sx, 0); c.lineTo(sx, h); c.stroke();
    }
    c.setLineDash([]);
  });

  // Warm sand-taupe soft door & dash trim with white contrast stitch line
  const doorLeather = cachedCanvasTex(assets, 'sylphy-2026/door-leather', 512, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#c6b7a0');
    g.addColorStop(1, '#ab9a82');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 2400; i++) {
      c.fillStyle = i % 2 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)';
      c.fillRect((i * 89) % w, (i * 151) % h, 2, 2);
    }
    c.strokeStyle = 'rgba(246, 242, 235, 0.78)';
    c.lineWidth = 2.2;
    c.setLineDash([8, 6]);
    c.beginPath(); c.moveTo(14, 22); c.lineTo(w - 14, 22); c.stroke();
    c.beginPath(); c.moveTo(14, h - 22); c.lineTo(w - 14, h - 22); c.stroke();
    c.setLineDash([]);
  });

  // Charcoal soft-touch upper dash
  const dashSoft = cachedCanvasTex(assets, 'sylphy-2026/dash-soft', 256, 256, (c, w, h) => {
    c.fillStyle = '#181c22';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 3200; i++) {
      c.fillStyle = i % 2 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.045)';
      c.fillRect((i * 59) % w, (i * 103) % h, 2, 2);
    }
    c.strokeStyle = 'rgba(180, 192, 206, 0.30)';
    c.lineWidth = 1.6;
    c.setLineDash([6, 5]);
    c.beginPath(); c.moveTo(0, h - 18); c.lineTo(w, h - 18); c.stroke();
    c.setLineDash([]);
  });

  // Physical dual-zone A/C climate button bar (sleek Nissan 15th-gen backlit strip)
  const climatePanel = cachedCanvasTex(assets, 'sylphy-2026/climate-panel', 512, 96, (c, w, h) => {
    c.fillStyle = '#0c1016';
    c.fillRect(0, 0, w, h);
    const items = ['AUTO', 'A/C', 'MODE', 'SYNC', 'OFF', 'FRONT', 'REAR'];
    const startX = 68;
    const span = w - 136;
    const bw = span / items.length;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    items.forEach((lbl, idx) => {
      const cx = startX + (idx + 0.5) * bw;
      c.fillStyle = '#151b24';
      c.fillRect(startX + idx * bw + 3, 22, bw - 6, h - 44);
      c.strokeStyle = '#2d3948';
      c.lineWidth = 1.2;
      c.strokeRect(startX + idx * bw + 3, 22, bw - 6, h - 44);
      c.fillStyle = idx === 0 || idx === 1 ? '#5dbdff' : '#dfe8f2';
      c.font = '600 13px "Segoe UI", sans-serif';
      c.fillText(lbl, cx, h / 2);
    });
  });

  // Two-spoke Nissan steering wheel button pods: clean icon cluster (left) & ProPILOT (right)
  const wheelButtons = cachedCanvasTex(assets, 'sylphy-2026/wheel-pods-reference-v2', 512, 256, (c, w, h) => {
    c.fillStyle = '#171b20'; c.fillRect(0, 0, w, h);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    // Reference layout: cruise on the left, menu/audio/phone on the right.
    for (const cx of [125, 387]) {
      c.strokeStyle = '#48515b'; c.lineWidth = 2;
      c.strokeRect(cx - 105, 22, 210, 212);
      c.fillStyle = '#252a30';
      c.beginPath(); c.arc(cx, 112, 42, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#69727b'; c.stroke();
      c.strokeStyle = '#090d12'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(cx - 100, 174); c.lineTo(cx + 100, 174); c.stroke();
    }
    c.fillStyle = '#dfebf3'; c.font = '500 18px "Segoe UI", sans-serif';
    c.fillText('CANCEL', 125, 46); c.fillText('RES+', 125, 100); c.fillText('SET−', 125, 145);
    c.fillStyle = '#87bddd'; c.fillText('◉', 47, 96);
    c.fillStyle = '#dfebf3'; c.fillText('−    VOL    +', 125, 204);
    c.fillText('▲', 387, 52); c.fillText('◀', 323, 112); c.fillText('▶', 451, 112); c.fillText('▼', 387, 164);
    c.font = '600 19px "Segoe UI", sans-serif'; c.fillText('OK', 387, 112);
    c.font = '500 17px "Segoe UI", sans-serif'; c.fillText('↶', 466, 48); c.fillText('◁◁   ▷▷   TEL', 387, 204);
  });

  // Center console switch pod: Start/Stop, EPB (P), AUTO HOLD, ECO
  const consoleControls = cachedCanvasTex(assets, 'sylphy-2026/console-controls', 256, 512, (c, w, h) => {
    c.fillStyle = '#0e1319';
    c.fillRect(0, 0, w, h);
    const drawBtn = (y: number, label: string, sub: string, ring?: string) => {
      c.fillStyle = '#182029';
      c.fillRect(28, y - 42, w - 56, 84);
      c.strokeStyle = ring ?? '#3b4756';
      c.lineWidth = 2.5;
      c.strokeRect(28, y - 42, w - 56, 84);
      c.fillStyle = ring ?? '#e4ecf4';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = 'bold 24px "Segoe UI", sans-serif';
      c.fillText(label, w / 2, y - 10);
      c.fillStyle = '#92a2b2';
      c.font = '600 16px "Segoe UI", sans-serif';
      c.fillText(sub, w / 2, y + 20);
    };
    drawBtn(72, 'START', 'STOP', '#d84a54');
    drawBtn(196, '(P)', 'EPB', '#e64d56');
    drawBtn(320, 'AUTO', 'HOLD', '#63d893');
    drawBtn(440, 'ECO', 'MODE', '#6ec4ff');
  });

  // Driver lower-left switch panel (Headlight level, ESC OFF, Trunk)
  const lightPanel = cachedCanvasTex(assets, 'sylphy-2026/light-panel', 512, 192, (c, w, h) => {
    c.fillStyle = '#131820';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#33404f';
    c.lineWidth = 3;
    c.strokeRect(10, 14, w - 20, h - 28);
    c.fillStyle = '#d4e2ef';
    c.font = 'bold 26px "Segoe UI", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('ESC OFF     TRIP     HOLD', w / 2, h / 2);
  });

  // Door speaker grille mesh
  const speakerGrille = cachedCanvasTex(assets, 'sylphy-2026/speaker-grille', 256, 256, (c, w, h) => {
    c.fillStyle = '#191e25';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#090c10';
    for (let y = 10; y < h; y += 12) {
      for (let x = 10; x < w; x += 12) {
        c.beginPath();
        c.arc(x + ((y / 12) % 2) * 5, y, 2.8, 0, Math.PI * 2);
        c.fill();
      }
    }
  });

  // Overhead dome lamp & SOS/sunroof console
  const roofConsole = cachedCanvasTex(assets, 'sylphy-2026/roof-console', 512, 256, (c, w, h) => {
    c.fillStyle = '#c8cac5';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#1e242c';
    c.fillRect(54, 42, 404, 172);
    c.fillStyle = '#f2efe4';
    c.fillRect(72, 66, 134, 84);
    c.fillRect(306, 66, 134, 84);
    c.fillStyle = '#d8454f';
    c.fillRect(234, 158, 44, 28);
    c.fillStyle = '#f6f8fa';
    c.font = 'bold 15px "Segoe UI", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('SOS', 256, 172);
  });

  return {
    seatLeather,
    doorLeather,
    dashSoft,
    climatePanel,
    wheelButtons,
    consoleControls,
    lightPanel,
    speakerGrille,
    roofConsole,
  };
}
