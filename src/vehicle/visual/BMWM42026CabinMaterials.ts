import * as T from 'three';
import { surfaceGrid } from './SurfaceVehicleGeometry';
import type { Vector3Tuple as Point } from './VehicleVisualConfig';

/** Light falling onto a neighboring surface, with a narrow concealed source edge. */
export function bmwM4AmbientFalloff(): T.DataTexture {
  const data = new Uint8Array(16 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 16; x++) {
    const offset = (y * 16 + x) * 4;
    const edge = Math.sin(Math.PI * x / 15) ** .45;
    const intensity = .68 * Math.exp(-y / 38) * (1 - y / 63) ** 1.15 * edge;
    data.set([255, 255, 255, Math.round(255 * intensity)], offset);
  }
  const texture = new T.DataTexture(data, 16, 64, T.RGBAFormat);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function bmwM4AmbientSurface(name: string, rows: number, columns: number,
  point: (u: number, v: number) => Point, material: T.Material): T.Mesh {
  const mesh = surfaceGrid(name, rows, columns, point, material);
  const uv = mesh.geometry.getAttribute('uv');
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= columns; col++) {
    uv.setXY(row * (columns + 1) + col, row / rows, col / columns);
  }
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  return mesh;
}

export function bmwM4ConsoleAtlas(): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#07090c'; c.fillRect(0, 0, 1024, 1024);
  const text = (value: string, x: number, y: number, size = 23, color = '#b7bec7') => {
    c.font = `500 ${size}px "Segoe UI", sans-serif`;
    c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(value, x, y);
  };
  c.strokeStyle = '#252a31'; c.lineWidth = 2;
  for (const y of [120, 260, 400, 540, 680]) {
    c.beginPath(); c.moveTo(12, y); c.lineTo(162, y); c.stroke();
  }
  text('DSC', 85, 60, 24); text('OFF', 85, 86, 17);
  text('P )))', 85, 188, 25);
  text('START', 85, 314, 18); text('ENGINE', 85, 339, 18); text('STOP', 85, 364, 18);
  text('M MODE', 85, 470, 22); text('SETUP', 85, 610, 22); text('AUTO H', 85, 725, 22);
  c.strokeStyle = '#852833'; c.lineWidth = 2;
  for (const y of [403, 539]) { c.beginPath(); c.moveTo(21, y); c.lineTo(155, y); c.stroke(); }
  text('R', 222, 335, 25); text('N', 222, 395, 25); text('D/S', 230, 455, 24);
  text('−', 320, 373, 24); text('+', 320, 484, 24);
  text('HOME', 560, 88, 22); text('MAP', 726, 88, 22);
  text('TEL', 495, 170, 20); text('OPTION', 850, 356, 19); text('BACK', 535, 485, 21);
  c.strokeStyle = '#242a32';
  c.beginPath(); c.moveTo(420, 553); c.lineTo(1000, 553); c.stroke();
  text('Ⓟ', 730, 666, 37);
  // The selector's own Drivelogic face occupies the final quarter of the atlas.
  c.fillStyle = '#0a0d12'; c.fillRect(0, 800, 1024, 224);
  c.strokeStyle = '#962331'; c.lineWidth = 6;
  c.beginPath(); c.roundRect(200, 817, 624, 188, 22); c.stroke();
  text('▲', 512, 850, 25); text('▰ ▰ ▰', 512, 910, 29); text('▼', 512, 968, 25);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function bmwM4CarbonColor(): T.DataTexture {
  const size = 128, data = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const warp = (Math.floor(x / 8) + Math.floor(y / 8)) % 4 < 2;
    const strand = warp ? x % 8 : y % 8;
    const value = 44 + 14 * Math.sin((strand + .5) * Math.PI / 8) + (warp ? 10 : 0);
    data.set([value * .91, value * .96, value], (y * size + x) * 3);
  }
  const texture = new T.DataTexture(data, size, size, T.RGBFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(9, 9);
  texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** One tile per substrate. Small texels describe grain; the outlines live in the mesh. */
export function bmwM4TrimTile(carbon: boolean): T.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size);
  let seed = 7229;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = seed >>> 25;
    const a = (x + y) * Math.PI / 8;
    const b = (x - y) * Math.PI / 8;
    data[y * size + x] = carbon ? 128 + 24 * Math.cos(a) * Math.sin(b * .5) + 13 * Math.cos(b)
      : 115 + grain * .24 + 10 * Math.sin(a * .55) * Math.cos(b * .72);
  }
  const result = new T.DataTexture(data, size, size, T.RedFormat);
  result.name = carbon ? 'M4 woven carbon relief' : 'M4 pebbled leather relief';
  result.wrapS = result.wrapT = T.RepeatWrapping;
  result.repeat.set(carbon ? 15 : 9, carbon ? 15 : 9);
  result.magFilter = T.LinearFilter;
  result.minFilter = T.LinearMipmapLinearFilter;
  result.generateMipmaps = true;
  result.needsUpdate = true;
  return result;
}

const chrome = ['vent', 'wheel-left', 'wheel-right', 'console', 'speaker', 'window', 'climate', 'm-badge'] as const;
type Region = typeof chrome[number];
const cellWidth = 512;
const cellHeight = 192;

/** One atlas for the small, close-range surfaces. UVs keep the legends crisp without more meshes. */
export function bmwM4ControlAtlas(): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = cellWidth * 2;
  canvas.height = cellHeight * 4;
  const c = canvas.getContext('2d')!;
  c.lineWidth = 2;
  const text = (value: string, x: number, y: number, size: number, color = '#b8c6d7') => {
    c.font = `600 ${size}px "Segoe UI", sans-serif`;
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(value, x, y);
  };
  for (const [i, region] of chrome.entries()) {
    c.save();
    c.translate(i % 2 * cellWidth, Math.floor(i / 2) * cellHeight);
    const surface = c.createLinearGradient(0, 8, 0, cellHeight - 8);
    const wheel = region === 'wheel-left' || region === 'wheel-right';
    surface.addColorStop(0, wheel ? '#0e131b' : '#2e343c');
    surface.addColorStop(.15, '#171b22');
    surface.addColorStop(.90, '#10141b');
    surface.addColorStop(1, wheel ? '#131821' : '#252c34');
    c.fillStyle = surface;
    c.fillRect(0, 0, cellWidth, cellHeight);
    if (region === 'vent') {
      for (const y of [31, 67, 105, 143]) {
        c.fillStyle = '#05070a'; c.fillRect(10, y, cellWidth - 20, 22);
        c.fillStyle = '#4d555d'; c.fillRect(10, y, cellWidth - 20, 3);
      }
      c.fillStyle = '#a6a9b1'; c.fillRect(222, 81, 64, 20);
      c.fillStyle = '#585d68'; c.fillRect(222, 92, 64, 8);
    } else if (region === 'speaker') {
      c.fillStyle = '#080b10';
      c.beginPath();
      for (let y = 8; y < cellHeight; y += 12) for (let x = 7 + (y % 24 ? 6 : 0); x < cellWidth; x += 12) {
        c.moveTo(x + 3.5, y); c.arc(x, y, 3.5, 0, Math.PI * 2);
      }
      c.fill();
    } else if (region === 'climate') {
      c.fillStyle = '#0b0e13'; c.fillRect(0, 0, cellWidth, cellHeight);
      c.strokeStyle = '#333943'; c.lineWidth = 1.5;
      for (const x of [83, 161, 266, 371, 448]) { c.beginPath(); c.moveTo(x, 41); c.lineTo(x, 151); c.stroke(); }
      c.strokeStyle = '#b9c1cb'; c.lineWidth = 3;
      for (const [x, direction] of [[39, -1], [116, 1]]) {
        c.beginPath(); c.moveTo(x! + direction! * 11, 96); c.lineTo(x! - direction! * 9, 66);
        c.lineTo(x! - direction! * 9, 126); c.closePath(); c.stroke();
        c.beginPath(); c.moveTo(x! + direction! * 17, 63); c.lineTo(x! + direction! * 17, 129); c.stroke();
      }
      c.strokeStyle = '#c83a43'; c.lineWidth = 3;
      for (const scale of [1, .64]) {
        c.beginPath(); c.moveTo(212, 51 + (1 - scale) * 40); c.lineTo(212 + scale * 33, 134);
        c.lineTo(212 - scale * 33, 134); c.closePath(); c.stroke();
      }
      c.strokeStyle = '#aeb7c3';
      for (const [x, rear] of [[317, false], [410, true]] as const) {
        c.beginPath(); c.moveTo(x - 24, 112); c.lineTo(x - 21, 70); c.quadraticCurveTo(x, rear ? 70 : 48, x + 21, 70);
        c.lineTo(x + 24, 112); c.closePath(); c.stroke();
        for (const dx of [-11, 0, 11]) {
          c.beginPath(); c.moveTo(x + dx, 112); c.lineTo(x + dx, 81);
          c.lineTo(x + dx - 4, 88); c.stroke();
        }
      }
      text('MAX', 317, 148, 18); text('REAR', 410, 148, 17);
      text('≋', 481, 93, 35);
    } else if (region === 'console') {
      const keys = ['SETUP', 'M MODE', 'P', 'AUTO H', 'MENU', 'MEDIA', 'MAP', 'BACK'];
      for (const [j, key] of keys.entries()) {
        const x = 9 + j % 4 * 126;
        const y = 12 + Math.floor(j / 4) * 86;
        c.strokeStyle = '#414b58'; c.beginPath(); c.roundRect(x, y, 116, 74, 9); c.stroke();
        text(key, x + 58, y + 38, key.length > 4 ? 20 : 25);
      }
    } else if (region === 'm-badge') {
      c.fillStyle = '#0d1014'; c.fillRect(0, 0, 512, 192);
      for (const [index, color] of ['#67a6d2', '#484d90', '#c53a45'].entries()) {
        const x = 66 + index * 45;
        c.fillStyle = color;
        c.beginPath(); c.moveTo(x, 135); c.lineTo(x + 32, 57);
        c.lineTo(x + 73, 57); c.lineTo(x + 41, 135); c.closePath(); c.fill();
      }
      c.font = 'italic 800 110px "Segoe UI", sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#e6e9ed';
      c.fillText('M', 323, 98);
    } else if (region === 'wheel-left' || region === 'wheel-right') {
      const values = region === 'wheel-left' ? ['RESUME', 'CANCEL', 'SET', '+', 'LIM', '−'] : ['♪', '+', '◀', '▶', '☎', '−'];
      for (const [j, key] of values.entries()) {
        const x = 23 + j % 2 * 233, y = 10 + Math.floor(j / 2) * 57;
        c.strokeStyle = '#242b35'; c.beginPath(); c.roundRect(x, y, 218, 51, 10); c.stroke();
        text(key, x + 109, y + 26, key.length > 4 ? 25 : 31);
      }
    } else {
      c.fillStyle = '#10141b'; c.fillRect(0, 0, cellWidth, cellHeight);
      c.strokeStyle = '#48515d'; c.lineWidth = 2;
      c.beginPath(); c.ellipse(256, 34, 95, 13, 0, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.ellipse(256, 34, 66, 9, 0, 0, Math.PI * 2); c.stroke();
      for (let j = 0; j < 4; j++) {
        const x = 24 + j % 2 * 245, y = 73 + Math.floor(j / 2) * 57;
        c.fillStyle = '#202630'; c.beginPath(); c.roundRect(x, y, 214, 41, 6); c.fill();
        c.strokeStyle = '#4c5664'; c.stroke();
        c.strokeStyle = '#9ba6b4'; c.beginPath(); c.moveTo(x + 56, y + 27);
        c.lineTo(x + 67, y + 14); c.lineTo(x + 151, y + 14); c.lineTo(x + 159, y + 27); c.closePath(); c.stroke();
      }
    }
    c.restore();
  }
  const atlas = new T.CanvasTexture(canvas);
  atlas.name = 'M4 vent, key and speaker atlas';
  atlas.colorSpace = T.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}

export function bmwM4ControlSurface(name: string, size: readonly [number, number], position: Point,
  region: Region, material: T.Material, shape?: (x: number, y: number) => Point): T.Mesh {
  const geo = new T.PlaneGeometry(...size, shape ? 6 : 1, shape ? 3 : 1);
  const i = chrome.indexOf(region);
  const uv = geo.getAttribute('uv');
  for (let j = 0; j < uv.count; j++) {
    uv.setXY(j, (i % 2 + .012 + uv.getX(j) * .976) / 2, (3 - Math.floor(i / 2) + .026 + uv.getY(j) * .948) / 4);
  }
  if (shape) {
    const points = geo.getAttribute('position');
    for (let i = 0; i < points.count; i++) points.setXYZ(i, ...shape(points.getX(i), points.getY(i)));
    geo.computeVertexNormals();
  }
  const mesh = new T.Mesh(geo, material);
  mesh.name = name;
  mesh.position.set(...position);
  return mesh;
}
