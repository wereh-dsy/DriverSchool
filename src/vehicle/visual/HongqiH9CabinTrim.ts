import * as T from 'three';

type TrimRegion = 'brush' | 'climate' | 'leftKeys' | 'rightKeys' | 'perforation' | 'doorKeys';
const REGIONS: Readonly<Record<TrimRegion, [number, number, number, number]>> = {
  brush: [0, 0, 1024, 242], climate: [0, 256, 576, 105],
  leftKeys: [589, 253, 207, 117], rightKeys: [806, 253, 215, 117],
  perforation: [0, 384, 740, 126], doorKeys: [757, 384, 263, 126],
};

/** Authored patterns and legends share a static texture. No photograph is projected onto the cabin. */
export function h9CabinTrimTexture(): T.CanvasTexture {
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 512;
  const c = canvas.getContext('2d');
  const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4;
  if (!c) return texture;
  c.fillStyle = '#252932'; c.fillRect(0, 0, 1024, 512);
  const satin = c.createLinearGradient(0, 0, 0, 242);
  satin.addColorStop(0, '#575a60'); satin.addColorStop(.48, '#373a42'); satin.addColorStop(1, '#1d2026');
  c.fillStyle = satin; c.fillRect(...REGIONS.brush);
  for (let x = 1; x < 1024; x += 3) {
    const y = 118 + 49 * Math.sin(x * .019) + 12 * Math.sin(x * .042);
    const intensity = .095 + .10 * Math.sin(x * 1.682) ** 2;
    c.strokeStyle = `rgba(213,219,226,${intensity})`; c.lineWidth = x % 4 === 0 ? 1.3 : .8;
    c.beginPath(); c.moveTo(x, 4); c.lineTo(x, y); c.stroke();
  }
  const legendStrip = (name: TrimRegion, labels: string[], columns: number, size: number) => {
    const [x, y, w, h] = REGIONS[name], columnsWide = (w - 10) / columns, rows = Math.ceil(labels.length / columns);
    const gradient = c.createLinearGradient(0, y, 0, y + h);
    gradient.addColorStop(0, '#282c32'); gradient.addColorStop(.72, '#111419'); gradient.addColorStop(1, '#353942');
    c.fillStyle = gradient; c.fillRect(x, y, w, h);
    c.font = `600 ${size}px "Segoe UI", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const [index, label] of labels.entries()) {
      const column = index % columns, row = Math.floor(index / columns), height = (h - 8) / rows;
      const cx = x + 5 + column * columnsWide, cy = y + 4 + row * height;
      c.strokeStyle = '#45474c'; c.lineWidth = 2; c.beginPath(); c.roundRect(cx + 2, cy + 2, columnsWide - 4, height - 5, 8); c.stroke();
      c.fillStyle = label === '△' ? '#eb6664' : '#cbd3d9';
      c.fillText(label, cx + columnsWide / 2, cy + height / 2, columnsWide - 9);
    }
  };
  legendStrip('climate', ['OFF', 'AUTO', 'A/C', '↯', '△', '▱', '▼', '▲'], 8, 26);
  legendStrip('leftKeys', ['☰', '↶', '✳', '‹', 'OK', '›'], 3, 27);
  legendStrip('rightKeys', ['☎', '◈', 'MOD', '‹', 'VOL', '›'], 3, 25);
  legendStrip('doorKeys', ['L', '◈', 'R', '▱', '▱', '▱', '▱', '⏻'], 4, 24);

  const [x, y, w, h] = REGIONS.perforation;
  c.fillStyle = '#48494c'; c.fillRect(x, y, w, h);
  for (let row = 0; row < 18; row++) for (let col = 0; col < 105; col++) {
    const px = 3 + col * 7 + (row % 2) * 3, py = 4 + row * 6.7;
    c.fillStyle = 'rgba(0,0,0,.36)'; c.fillRect(px, y + py, 2.1, 1.8);
    c.fillStyle = 'rgba(225,225,225,.13)'; c.fillRect(px, y + py + 1.8, 2, .8);
  }
  return texture;
}

export function h9TrimUV(geometry: T.BufferGeometry, region: TrimRegion): void {
  const [x, y, width, height] = REGIONS[region], uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i,
    (x + 2 + (width - 4) * uv.getX(i)) / 1024,
    1 - (y + 2 + (height - 4) * (1 - uv.getY(i))) / 512);
}
