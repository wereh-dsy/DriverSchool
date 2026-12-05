import { PROXIMITY_COLORS, type ProximitySeverity } from '../control/RearParkingProximity';
import type { LocalProximityState } from '../control/LocalVehicleProximity';
import type { SurroundViewCameraAngle, SurroundViewState, SurroundViewTriggerReason } from '../control/SurroundViewController';

export interface SurroundDisplayPalette {
  readonly bg: string;
  readonly card: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
  readonly carBody: string;
  readonly carGlass: string;
}

export function surroundTriggerLabel(
  reason: SurroundViewTriggerReason | undefined,
  angle: SurroundViewCameraAngle | undefined,
): string {
  if (reason === 'REVERSE') return 'R 倒车影像 · 360° 全景';
  if (reason === 'NARROW_PASSAGE') return '窄路限宽辅助 · 360°';
  if (reason === 'OBSTACLE_DANGER') return '周边障碍警示 · 360°';
  if (reason === 'MANUAL') return `360° 全景 · ${surroundAngleLabel(angle)}`;
  return '360° 全景影像';
}

export function surroundAngleLabel(angle: SurroundViewCameraAngle | undefined): string {
  if (angle === 'SURROUND_3D') return '3D环视';
  if (angle === 'SIDE_NARROW') return '窄路双侧';
  if (angle === 'REAR') return '后视';
  return '前视';
}

export const SURROUND_DOCK_ANGLES: readonly {
  readonly angle: SurroundViewCameraAngle;
  readonly label: string;
}[] = [
  { angle: 'SURROUND_3D', label: '3D环视' },
  { angle: 'FRONT', label: '前视' },
  { angle: 'REAR', label: '后视' },
  { angle: 'SIDE_NARROW', label: '窄路双侧' },
];

export function surroundSideClearanceText(surround: SurroundViewState | undefined): string {
  const left = surround?.leftClearanceM;
  const right = surround?.rightClearanceM;
  const fmt = (v: number | null | undefined) => (v === null || v === undefined ? '--' : `${v.toFixed(1)}m`);
  return `左 ${fmt(left)}  |  右 ${fmt(right)}`;
}

/**
 * Draw 4 OEM angle pills across `[x, x + w]` inside `[y, y + h]`.
 * Matches `hitSurroundAngleDock` geometry 1:1.
 */
export function drawSurroundAngleDock(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  activeAngle: SurroundViewCameraAngle | undefined,
  palette: SurroundDisplayPalette,
): void {
  const count = SURROUND_DOCK_ANGLES.length;
  const gap = 8;
  const pillW = (w - gap * (count - 1)) / count;
  const current = activeAngle ?? 'FRONT';
  c.save();
  c.font = `600 ${Math.max(13, Math.min(18, Math.round(h * 0.42)))}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (let i = 0; i < count; i++) {
    const item = SURROUND_DOCK_ANGLES[i]!;
    const px = x + i * (pillW + gap);
    const active = item.angle === current;
    c.fillStyle = active ? palette.accent : palette.card;
    c.strokeStyle = active ? palette.accent : palette.border;
    c.lineWidth = active ? 2 : 1.5;
    c.beginPath();
    c.roundRect(px, y, pillW, h, Math.min(10, h * 0.28));
    c.fill();
    c.stroke();
    c.fillStyle = active ? '#0b1016' : palette.text;
    c.fillText(item.label, px + pillW / 2, y + h / 2 + 1);
  }
  c.restore();
}

export function hitSurroundAngleDock(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
): SurroundViewCameraAngle | null {
  if (py < y || py > y + h || px < x || px > x + w) return null;
  const count = SURROUND_DOCK_ANGLES.length;
  const gap = 8;
  const pillW = (w - gap * (count - 1)) / count;
  for (let i = 0; i < count; i++) {
    const startX = x + i * (pillW + gap);
    if (px >= startX && px <= startX + pillW) return SURROUND_DOCK_ANGLES[i]!.angle;
  }
  return null;
}

export function surroundNearestLabel(nearestM: number | null | undefined, active: boolean): string {
  if (!active) return '雷达待命';
  if (nearestM === null || nearestM === undefined) return '周围空旷安全';
  return `最近障碍 ${nearestM.toFixed(2)} m`;
}

export function surroundNearestColor(nearestM: number | null | undefined, fallback: string): string {
  if (nearestM === null || nearestM === undefined) return fallback;
  if (nearestM < 0.4) return '#f45c57';
  if (nearestM < 0.8) return '#ee9747';
  return '#e9cf73';
}

/**
 * Draw compact 8-zone proximity radar plan inside a side status card on 360° screens.
 * Lives entirely in Canvas2D; no geometry or sensor allocations.
 */
export function drawSurroundRadarWidget(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  proximity: LocalProximityState | undefined,
  surround: SurroundViewState | undefined,
  palette: SurroundDisplayPalette,
): void {
  c.save();
  c.translate(cx, cy);
  c.scale(scale, scale);

  // 8 proximity zones around the top-down car silhouette:
  // 0:FL, 1:F, 2:FR, 3:R, 4:RR, 5:Rear, 6:RL, 7:L
  const zones = proximity?.zones;
  const arcAngles: readonly [number, number, number][] = [
    [-Math.PI * 0.82, -Math.PI * 0.58, 76], // FL
    [-Math.PI * 0.57, -Math.PI * 0.43, 84], // F
    [-Math.PI * 0.42, -Math.PI * 0.18, 76], // FR
    [-Math.PI * 0.15, Math.PI * 0.15, 58],  // R
    [Math.PI * 0.18, Math.PI * 0.42, 76],   // RR
    [Math.PI * 0.43, Math.PI * 0.57, 84],   // Rear
    [Math.PI * 0.58, Math.PI * 0.82, 76],   // RL
    [Math.PI * 0.85, Math.PI * 1.15, 58],   // L
  ];

  for (let i = 0; i < 8; i++) {
    const z = zones?.[i];
    const sev: ProximitySeverity = z?.severity ?? 'NONE';
    const [a0, a1, rad] = arcAngles[i]!;
    const bands = sev === 'CRITICAL' ? 3 : sev === 'NEAR' ? 2 : 1;
    c.strokeStyle = sev === 'NONE' ? palette.border : PROXIMITY_COLORS[sev];
    c.globalAlpha = sev === 'NONE' ? 0.45 : 0.95;
    c.lineWidth = sev === 'NONE' ? 3 : 5;
    for (let b = 0; b < bands; b++) {
      const rx = (i === 3 || i === 7 ? 50 : 54) + b * 9;
      const ry = rad + b * 9;
      c.beginPath();
      c.ellipse(0, 0, rx, ry, 0, a0, a1);
      c.stroke();
    }
  }
  c.globalAlpha = 1;

  // Clean top-down vehicle silhouette
  c.fillStyle = palette.carBody;
  c.strokeStyle = palette.accent;
  c.lineWidth = 2;
  c.beginPath();
  c.roundRect(-24, -48, 48, 96, 13);
  c.fill();
  c.stroke();
  c.fillStyle = palette.carGlass;
  c.beginPath();
  c.roundRect(-18, -24, 36, 42, 7);
  c.fill();
  c.strokeStyle = palette.text;
  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(-14, -42);
  c.lineTo(14, -42);
  c.stroke();

  // Optional left/right clearance callouts for narrow passage awareness
  if (surround?.leftClearanceM !== null && surround?.leftClearanceM !== undefined) {
    c.fillStyle = surround.leftClearanceM <= 1.1 ? '#ee9747' : palette.muted;
    c.font = '600 14px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText(`${surround.leftClearanceM.toFixed(1)}m`, -48, 0);
  }
  if (surround?.rightClearanceM !== null && surround?.rightClearanceM !== undefined) {
    c.fillStyle = surround.rightClearanceM <= 1.1 ? '#ee9747' : palette.muted;
    c.font = '600 14px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(`${surround.rightClearanceM.toFixed(1)}m`, 48, 0);
  }

  c.restore();
}

/** Draw clean viewport framing & labels around the live ParkingCamera overlay rect. */
export function drawSurroundCameraViewportFrame(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  splitBirdEye: boolean,
  angle: SurroundViewCameraAngle | undefined,
  palette: SurroundDisplayPalette,
): void {
  c.save();
  c.fillStyle = '#070b10';
  c.strokeStyle = palette.border;
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(x, y, w, h, 10);
  c.fill();
  c.stroke();

  if (splitBirdEye) {
    const splitX = x + Math.round(w * 0.36);
    c.strokeStyle = palette.border;
    c.beginPath();
    c.moveTo(splitX, y + 6);
    c.lineTo(splitX, y + h - 6);
    c.stroke();
    c.fillStyle = palette.muted;
    c.font = '600 15px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('360° 透明俯视', x + w * 0.18, y + h / 2);
    c.fillText(surroundAngleLabel(angle), splitX + w * 0.32, y + h / 2);
  } else {
    c.fillStyle = palette.muted;
    c.font = '600 16px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(surroundAngleLabel(angle), x + w / 2, y + h / 2);
  }
  c.restore();
}
