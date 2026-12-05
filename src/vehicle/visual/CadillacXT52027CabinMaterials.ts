import * as T from 'three';
import type { Vector3Tuple as Point } from './VehicleVisualConfig';

const textureSize = 256;

/** Tileable micrograin. Subtle bump only, to retain the Nappa base colour under changing light. */
export function xt5LeatherGrain(): T.DataTexture {
  const data = new Uint8Array(textureSize * textureSize * 4);
  for (let y = 0; y < textureSize; y++) for (let x = 0; x < textureSize; x++) {
    const u = x / textureSize * Math.PI * 2, v = y / textureSize * Math.PI * 2;
    const wrinkle = Math.sin(27 * u + 2.5 * Math.sin(13 * v)) * Math.cos(24 * v - 2 * Math.cos(11 * u));
    const pores = Math.sin(61 * u - 31 * v) * Math.cos(55 * v + 17 * u);
    const index = (y * textureSize + x) * 4, value = Math.round(125 + 28 * wrinkle + 13 * pores);
    data[index] = data[index + 1] = data[index + 2] = value; data[index + 3] = 255;
  }
  const texture = new T.DataTexture(data, textureSize, textureSize, T.RGBAFormat);
  texture.name = 'XT5 Nappa micrograin';
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(4, 3); texture.generateMipmaps = true;
  texture.magFilter = T.LinearFilter; texture.minFilter = T.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function xt5SpeakerFace(): T.CanvasTexture {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d')!;
  const aluminium = c.createLinearGradient(0, 0, 512, 418);
  aluminium.addColorStop(0, '#4e5156'); aluminium.addColorStop(.42, '#95959a'); aluminium.addColorStop(1, '#565960');
  c.fillStyle = aluminium; c.fillRect(0, 0, 512, 512);
  for (let row = 0; row < 45; row++) {
    c.beginPath();
    for (let column = 0; column < 44; column++) {
      const x = 6 + column * 11.7 + (row % 2) * 5.85, y = 4 + row * 11.3;
      c.moveTo(x + 2.45, y); c.arc(x, y, 2.45, 0, Math.PI * 2);
    }
    c.fillStyle = '#24252a'; c.fill();
  }
  c.fillStyle = '#595b60'; c.fillRect(276, 392, 191, 54);
  c.fillStyle = '#d6d8db'; c.font = '600 34px Segoe UI, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('AKG', 371, 419);
  const texture = new T.CanvasTexture(canvas); texture.name = 'XT5 etched AKG aluminium grille';
  texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4;
  return texture;
}

export function xt5AmbientFalloff(): T.DataTexture {
  const width = 64, pixels = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const x = i / (width - 1);
    const amount = .92 * Math.exp(-((x - .055) ** 2) / .0019) + .29 * Math.exp(-x * 5.4);
    pixels.fill(Math.round(255 * Math.min(1, amount)), i * 4, i * 4 + 3);
    pixels[i * 4 + 3] = 255;
  }
  const texture = new T.DataTexture(pixels, width, 1, T.RGBAFormat);
  texture.name = 'XT5 indirect ambient light falloff';
  texture.magFilter = texture.minFilter = T.LinearFilter; texture.needsUpdate = true;
  return texture;
}

export function xt5BrushedAluminium(): T.DataTexture {
  const width = 512, height = 96, pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const score = 171 + 8 * Math.sin(y * 1.73 + Math.sin(x * .009)) + 7 * Math.cos(y * 2.63 + x * .014);
    const index = (y * width + x) * 4;
    pixels.fill(Math.round(score), index, index + 3); pixels[index + 3] = 255;
  }
  const texture = new T.DataTexture(pixels, width, height, T.RGBAFormat);
  texture.name = 'XT5 brushed aluminium grain'; texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = true; texture.magFilter = T.LinearFilter; texture.minFilter = T.LinearMipmapLinearFilter;
  texture.anisotropy = 4; texture.needsUpdate = true;
  return texture;
}

const rows = [
  ['AUTO', '−', '+', 'A/C', 'FRONT', 'REAR', '◉', 'SYNC', 'OFF'],
  ['RES', '+', 'SET', '−', 'CANCEL'],
  ['◁', 'OK', '▷', 'VOL', '＋'],
  ['L', 'R', '1', '2', 'SET'],
  ['MODE', '◀', '⏏'],
] as const;

export function xt5ControlArtwork(): T.CanvasTexture {
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 512;
  const c = canvas.getContext('2d')!;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const [index, labels] of rows.entries()) {
    const width = 1024 / labels.length, y = 53 + index * 99;
    for (const [i, label] of labels.entries()) {
      const x = width * (i + .5);
      c.font = `600 ${label.length > 3 ? 26 : 36}px "Segoe UI", sans-serif`;
      c.fillStyle = index === 0 && (i === 1 || i === 2) ? (i === 1 ? '#93bdff' : '#ffafac') : '#e2e8f3';
      c.fillText(label, x, y);
    }
  }
  const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace;
  texture.name = 'XT5 climate, wheel and door switch artwork'; texture.anisotropy = 4;
  return texture;
}

export function xt5Legend(row: number, name: string, width: number, height: number, p: Point, material: T.Material): T.Mesh {
  const geometry = new T.PlaneGeometry(width, height);
  const uv = geometry.getAttribute('uv');
  const top = 1 - (row * 99 + 17) / 512, bottom = 1 - (row * 99 + 90) / 512;
  for (let i = 0; i < uv.count; i++) uv.setY(i, T.MathUtils.lerp(bottom, top, uv.getY(i)));
  const legend = new T.Mesh(geometry, material); legend.name = name; legend.position.set(...p);
  return legend;
}
