import type { CityPoint } from './types';

export interface ProjectedPoint { x: number; y: number }

export interface LabelCandidate {
  id: string;
  text: string;
  points: readonly CityPoint[];
  priority: number;
  kind: 'road' | 'junction' | 'landmark' | 'annotation';
  /** Screen length below which the label is skipped. */
  minLengthPixels?: number;
  maxLabels?: number;
  /** Fixed screen offset for point labels (junctions, landmarks). */
  offset?: { x: number; y: number };
}

export interface PlacedLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  angle: number;
  kind: LabelCandidate['kind'];
  priority: number;
}

export interface LabelOptions {
  width: number;
  height: number;
  fontSize: number;
  maxLabels: number;
  padding: number;
}

export function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    units += code > 0x2e80 ? 1 : code >= 0x41 && code <= 0x7a ? 0.58 : 0.52;
  }
  return units * fontSize;
}

/** Places names along their actual road direction, avoiding overlap. Shared by
 * the interactive canvas and the exported SVG so both read identically. */
export function placeLabels(
  candidates: readonly LabelCandidate[],
  project: (point: CityPoint) => ProjectedPoint,
  options: LabelOptions,
): PlacedLabel[] {
  const result: PlacedLabel[] = [];
  const cell = 48;
  const grid = new Map<string, { x: number; y: number; w: number; h: number }[]>();
  const font = options.fontSize;
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority);
  const collides = (rect: { x: number; y: number; w: number; h: number }): boolean => {
    const minX = Math.floor((rect.x - rect.w / 2) / cell), maxX = Math.floor((rect.x + rect.w / 2) / cell);
    const minY = Math.floor((rect.y - rect.h / 2) / cell), maxY = Math.floor((rect.y + rect.h / 2) / cell);
    for (let cx = minX; cx <= maxX; cx++) for (let cy = minY; cy <= maxY; cy++)
      for (const other of grid.get(`${cx},${cy}`) ?? []) {
        if (Math.abs(other.x - rect.x) < (other.w + rect.w) / 2 + 4 && Math.abs(other.y - rect.y) < (other.h + rect.h) / 2 + 3) return true;
      }
    return false;
  };
  const reserve = (rect: { x: number; y: number; w: number; h: number }) => {
    const minX = Math.floor((rect.x - rect.w / 2) / cell), maxX = Math.floor((rect.x + rect.w / 2) / cell);
    const minY = Math.floor((rect.y - rect.h / 2) / cell), maxY = Math.floor((rect.y + rect.h / 2) / cell);
    for (let cx = minX; cx <= maxX; cx++) for (let cy = minY; cy <= maxY; cy++) {
      const key = `${cx},${cy}`;
      const bucket = grid.get(key) ?? [];
      bucket.push(rect);
      grid.set(key, bucket);
    }
  };

  for (const candidate of sorted) {
    if (result.length >= options.maxLabels) break;
    if (!candidate.text) continue;
    const projected = candidate.points.map(project);
    if (candidate.points.length === 1 || candidate.kind !== 'road') {
      const point = projected[0];
      if (!point) continue;
      const x = point.x + (candidate.offset?.x ?? 0), y = point.y + (candidate.offset?.y ?? 0);
      if (x < options.padding || y < options.padding || x > options.width - options.padding || y > options.height - options.padding) continue;
      const width = estimateTextWidth(candidate.text, font) + 8;
      const rect = { x, y, w: width, h: font + 4 };
      if (collides(rect)) continue;
      reserve(rect);
      result.push({ id: candidate.id, text: candidate.text, x, y, angle: 0, kind: candidate.kind, priority: candidate.priority });
      continue;
    }
    let total = 0;
    for (let i = 1; i < projected.length; i++) total += Math.hypot(projected[i]!.x - projected[i - 1]!.x, projected[i]!.y - projected[i - 1]!.y);
    if (total < (candidate.minLengthPixels ?? 70)) continue;
    const wanted = Math.max(1, Math.min(candidate.maxLabels ?? 3, Math.floor(total / 180)));
    const fractions = wanted === 1 ? [0.5] : Array.from({ length: wanted }, (_, i) => (i + 1) / (wanted + 1));
    let placedForRoad = 0;
    for (const fraction of fractions) {
      if (placedForRoad >= (candidate.maxLabels ?? 3)) break;
      const target = total * fraction;
      let travelled = 0;
      for (let i = 1; i < projected.length; i++) {
        const a = projected[i - 1]!, b = projected[i]!;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length < 1e-3) continue;
        if (travelled + length < target) { travelled += length; continue; }
        const t = (target - travelled) / length;
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        let angle = Math.atan2(b.y - a.y, b.x - a.x);
        if (angle > Math.PI / 2) angle -= Math.PI;
        if (angle < -Math.PI / 2) angle += Math.PI;
        const width = estimateTextWidth(candidate.text, font) + 10;
        const rect = { x, y, w: width, h: font + 4 };
        if (x < options.padding || y < options.padding || x > options.width - options.padding || y > options.height - options.padding) break;
        if (collides(rect)) break;
        reserve(rect);
        result.push({ id: `${candidate.id}#${placedForRoad}`, text: candidate.text, x, y, angle, kind: candidate.kind, priority: candidate.priority });
        placedForRoad++;
        break;
      }
    }
  }
  return result;
}
