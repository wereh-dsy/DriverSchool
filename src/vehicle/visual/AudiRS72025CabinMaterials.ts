import * as T from 'three';
import { mesh } from './BMW530Geometry';
import type { Vector3Tuple as P } from './VehicleVisualConfig';

/** Small shared procedural surfaces; detail is texture-based, never geometry-per-perforation. */
export function rs7Grain(suede = false): T.DataTexture {
  const size = 512, pixels = new Uint8Array(size * size * 4); let seed = 173;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const noise = (seed >>> 24) / 255, cell = Math.sin(x * .34 + Math.sin(y * .15)) * Math.sin(y * .39 + Math.cos(x * .17));
    const grain = Math.round(suede ? 198 + noise * 42 + Math.sin(x * 1.9 + y * .6) * 11 : 216 + noise * 25 + cell * 10);
    const i = (y * size + x) * 4; pixels[i] = grain; pixels[i + 1] = grain; pixels[i + 2] = grain; pixels[i + 3] = 255;
  }
  const texture = new T.DataTexture(pixels, size, size, T.RGBAFormat);
  texture.wrapS = texture.wrapT = T.RepeatWrapping; texture.repeat.set(suede ? 6 : 8, suede ? 6 : 8);
  texture.generateMipmaps = true; texture.minFilter = T.LinearMipmapLinearFilter; texture.needsUpdate = true; return texture;
}

export function rs7ControlAtlas() {
  const canvas = document.createElement('canvas'); canvas.width = 2048; canvas.height = 1024;
  const context = canvas.getContext('2d')!;
  const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4;
  const backlight = new T.MeshStandardMaterial({ color: 0xd4dae2, map: texture, transparent: true, alphaTest: .10,
    emissive: 0xc8daf4, emissiveMap: texture, emissiveIntensity: 0, roughness: .58, side: T.DoubleSide });
  const embossed = backlight.clone(); embossed.emissive.set(0); embossed.emissiveIntensity = 0; embossed.color.set(0x7c828a);
  const tiles = new Map<string, number>();

  const drawSpecial = (key: string, x: number, y: number): boolean => {
    if (key === '__RS_BADGE__') {
      context.fillStyle = '#cf1e2f';
      context.beginPath(); context.moveTo(x + 150, y + 26); context.lineTo(x + 206, y + 26);
      context.lineTo(x + 178, y + 102); context.lineTo(x + 122, y + 102); context.closePath(); context.fill();
      context.fillStyle = '#e8ecf0'; context.font = 'italic 700 80px "Bahnschrift", "Segoe UI", sans-serif';
      context.textAlign = 'left'; context.textBaseline = 'middle';
      context.fillText('RS', x + 220, y + 66);
      return true;
    }
    if (key === '__HAZARD_STRIP__') {
      context.font = '500 22px "Bahnschrift", "Segoe UI", sans-serif';
      context.textAlign = 'center'; context.textBaseline = 'middle';
      context.fillStyle = '#cfd5dd';
      context.fillText('drive select', x + 66, y + 64);
      context.fillText('ESC OFF', x + 174, y + 64);
      // Iconic red hazard triangle in the center.
      context.strokeStyle = '#e52c3b'; context.lineWidth = 4.5;
      context.beginPath(); context.moveTo(x + 256, y + 40); context.lineTo(x + 278, y + 84); context.lineTo(x + 234, y + 84); context.closePath(); context.stroke();
      context.fillStyle = '#cfd5dd';
      context.fillText('FRONT', x + 344, y + 64);
      context.fillText('REAR', x + 436, y + 64);
      return true;
    }
    if (key === '__START_STOP__') {
      // Atlas tile is 512x128 (4:1) mapped onto a 1:1 square plane, so scale X by 4x to render a true circle.
      const cx = x + 256, cy = y + 64;
      context.save();
      context.translate(cx, cy);
      context.scale(4, 1);
      context.strokeStyle = '#df2636'; context.lineWidth = 7;
      context.beginPath(); context.arc(0, 0, 52, 0, Math.PI * 2); context.stroke();
      context.fillStyle = '#181c22';
      context.beginPath(); context.arc(0, 0, 46, 0, Math.PI * 2); context.fill();
      context.fillStyle = '#e6ebf1'; context.textAlign = 'center'; context.textBaseline = 'middle';
      context.font = '600 18px "Bahnschrift", "Segoe UI", sans-serif'; context.fillText('START', 0, -16);
      context.font = '600 15px "Bahnschrift", "Segoe UI", sans-serif'; context.fillStyle = '#a9b3be'; context.fillText('ENGINE', 0, 2);
      context.font = '600 18px "Bahnschrift", "Segoe UI", sans-serif'; context.fillStyle = '#e6ebf1'; context.fillText('STOP', 0, 20);
      context.restore();
      return true;
    }
    if (key === '__LIGHT_PANEL__') {
      context.fillStyle = '#d3d9e1'; context.font = '500 28px "Bahnschrift", "Segoe UI", sans-serif';
      context.textAlign = 'center'; context.textBaseline = 'middle';
      context.fillText('AUTO', x + 80, y + 64);
      context.fillText('☀', x + 188, y + 64);
      context.fillText('FRONT', x + 302, y + 64);
      context.fillText('REAR', x + 422, y + 64);
      return true;
    }
    if (key === '__QUATTRO__') {
      context.fillStyle = '#bcc3cc'; context.font = 'italic 600 54px "Bahnschrift", "Segoe UI", sans-serif';
      context.textAlign = 'center'; context.textBaseline = 'middle';
      context.fillText('quattro', x + 256, y + 64);
      return true;
    }
    return false;
  };

  const label = (name: string, text: string, size: readonly [number, number], at: P, parent: T.Group) => {
    let index = tiles.get(text);
    if (index === undefined) {
      index = tiles.size; if (index >= 32) throw new Error('RS7 control atlas capacity exceeded'); tiles.set(text, index);
      const x = index % 4 * 512, y = Math.floor(index / 4) * 128;
      if (!drawSpecial(text, x, y)) {
        context.fillStyle = '#d6dce4'; context.font = '500 46px "Bahnschrift", "Segoe UI", sans-serif';
        context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText(text, x + 256, y + 64, 496);
      }
      texture.needsUpdate = true;
    }
    const geometry = new T.PlaneGeometry(...size), uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (index % 4 + uv.getX(i)) / 4,
      1 - (Math.floor(index / 4) + 1 - uv.getY(i)) / 8);
    const part = mesh(name, geometry, /seat|airbag|quattro/i.test(name) ? embossed : backlight);
    part.position.set(...at); part.castShadow = false; parent.add(part); return part;
  };
  return { backlight, embossed, label };
}

/** Faithful C8 8.6-inch lower MMI four-zone climate touch artwork (matching rs7-2025-cockpit.jpg). */
export function rs7ClimateArtwork(): T.CanvasTexture {
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 600;
  const c = canvas.getContext('2d')!;
  const bg = c.createLinearGradient(0, 0, 0, 600);
  bg.addColorStop(0, '#070a0f'); bg.addColorStop(1, '#040609');
  c.fillStyle = bg; c.fillRect(0, 0, 1024, 600);

  const text = (s: string, x: number, y: number, size = 32, color = '#e4e9f0', weight = 500) => {
    c.font = `${weight} ${size}px "Bahnschrift", "Segoe UI", sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(s, x, y);
  };

  // Top shortcut dock bar.
  c.fillStyle = '#252c36'; c.fillRect(28, 86, 968, 2);
  const topIcons = ['⏻', 'A', 'P', '≡', '◫', '⌂'];
  topIcons.forEach((icon, i) => {
    const x = 112 + i * 160;
    c.strokeStyle = '#6f7986'; c.lineWidth = 2;
    c.beginPath(); c.roundRect(x - 24, 24, 48, 40, 6); c.stroke();
    text(icon, x, 45, 24, '#c7d0da');
  });

  // Dual climate temperature columns & seated airflow icons.
  for (const side of [-1, 1]) {
    const x = 512 + side * 320;
    text('22.0°', x - side * 12, 146, 70, '#eef2f6', 600);
    text('+', x + side * 102, 224, 44, '#e0e6ed');
    text('−', x + side * 102, 376, 44, '#e0e6ed');
    const slider = c.createLinearGradient(0, 200, 0, 402);
    slider.addColorStop(0, '#ee3746'); slider.addColorStop(.52, '#7c8ea0'); slider.addColorStop(1, '#3ca0eb');
    c.fillStyle = slider; c.fillRect(x + side * 130, 200, 7, 202);
    // Seated figure vector.
    c.strokeStyle = '#b4c0cd'; c.lineWidth = 5; c.lineJoin = 'round'; c.lineCap = 'round';
    c.beginPath();
    c.arc(x - side * 46, 232, 16, 0, Math.PI * 2); c.stroke();
    c.beginPath();
    c.moveTo(x - side * 42, 256); c.lineTo(x - side * 24, 344);
    c.lineTo(x + side * 48, 356); c.lineTo(x + side * 66, 392); c.stroke();
    // Airflow arrows.
    c.strokeStyle = '#68798a'; c.lineWidth = 3;
    for (const dy of [-22, 10, 42]) {
      c.beginPath(); c.moveTo(x - side * 10, 290 + dy); c.lineTo(x + side * 24, 290 + dy); c.stroke();
    }
    // Active AUTO pill with Audi red indicator underline.
    text('AUTO', x - side * 88, 434, 34, '#f0f3f7', 600);
    c.fillStyle = '#e02d3e'; c.fillRect(x - side * 88 - 54, 458, 108, 5);
    // Heated seat LED bars.
    for (let b = 0; b < 3; b++) {
      c.fillStyle = b === 0 ? '#e02d3e' : '#2a333e';
      c.fillRect(x + side * 46 - 24 + b * 18, 444, 13, 6);
    }
  }

  // Center dual fan icons & fan speed dots.
  text('❀', 462, 286, 46, '#c2ccd7'); text('❀', 562, 286, 46, '#c2ccd7');
  for (let i = 0; i < 6; i++) {
    c.fillStyle = i < 3 ? '#dce4ec' : '#2c3540';
    c.fillRect(450 + i * 22, 340, 14, 7);
  }
  text('−    FAN    +', 512, 384, 26, '#96a2af');

  // Bottom climate function dock.
  c.fillStyle = '#252c36'; c.fillRect(28, 474, 968, 2);
  const bottomItems = ['A/C', 'SYNC', '···', 'OFF', 'AUTO'];
  bottomItems.forEach((lbl, i) => {
    const x = 152 + i * 180;
    text(lbl, x, 534, 32, lbl === 'A/C' || lbl === 'AUTO' ? '#edf1f6' : '#9aa5b2', 500);
    if (lbl === 'A/C') { c.fillStyle = '#e02d3e'; c.fillRect(x - 36, 562, 72, 4); }
  });

  const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4; return texture;
}

export function rs7AmbientFalloff(): T.DataTexture {
  const data = new Uint8Array(16 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 16; x++)
    data.set([255, 255, 255, Math.round(160 * Math.sin(Math.PI * x / 15) ** .4 * Math.exp(-y / 19) * (1 - y / 63))], (y * 16 + x) * 4);
  const texture = new T.DataTexture(data, 16, 64, T.RGBAFormat); texture.magFilter = T.LinearFilter; texture.minFilter = T.LinearFilter; texture.needsUpdate = true; return texture;
}
