import * as T from 'three';
import type { Vector3Tuple as Point, VisualTransformConfig } from './VehicleVisualConfig';

export const XT5_GLASS_WIDTH = .815;
export const XT5_GLASS_HEIGHT = .173;

/** Cadillac's single pane flares at the base. The centre camera image remains planar. */
export function xt5DisplayPoint(x: number, y: number, width = XT5_GLASS_WIDTH, height = XT5_GLASS_HEIGHT): Point {
  const radius = x < 0 ? .021 : .016;
  const cornerX = Math.max(0, Math.abs(x) - width / 2 + radius);
  const cornerY = Math.max(0, Math.abs(y) - height / 2 + radius);
  const fit = Math.min(1, radius / Math.hypot(cornerX, cornerY));
  const px = x - Math.sign(x) * cornerX * (1 - fit), py = y - Math.sign(y) * cornerY * (1 - fit);
  const taper = 1 - .123 * T.MathUtils.clamp(.5 + py / height, 0, 1) ** 1.24;
  const z = .029 * Math.max(0, -px / .408) ** 2 + .004 * Math.max(0, (px - .378) / .035) ** 2;
  return [px * taper, py, z];
}

/** World-space edge datums for the dark top roll and the satin lower seating ledge. */
export function xt5DisplayMount(transform: VisualTransformConfig, x: number, y: number, rearward: number): Point {
  const [localX, localY, localZ] = xt5DisplayPoint(x, y);
  const [tx, ty, tz] = transform.position;
  const angle = transform.rotation[0], cosine = Math.cos(angle), sine = Math.sin(angle);
  const z = localZ + rearward;
  return [tx + localX, ty + localY * cosine - z * sine, tz + localY * sine + z * cosine];
}
