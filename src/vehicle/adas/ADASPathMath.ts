import {
  clampADAS, wrapADASAngle,
  type ADASPlanSnapshot, type ADASVehicleState, type TrafficActorSnapshot,
  type LocalTrajectoryState,
} from './ADASTypes';

/** In (forward s, right d), positive box angle points right; world yaw points left. */
export const frenetBoxAngle = (worldYaw: number, pathYaw: number): number => wrapADASAngle(pathYaw - worldYaw);

export function obbOverlap(
  sA: number, dA: number, yawA: number, halfLA: number, halfWA: number,
  sB: number, dB: number, yawB: number, halfLB: number, halfWB: number,
): boolean {
  const ds = sB - sA, dd = dB - dA;
  const ca = Math.cos(yawA), sa = Math.sin(yawA), cb = Math.cos(yawB), sb = Math.sin(yawB);
  const c = Math.abs(ca * cb + sa * sb), s = Math.abs(-sa * cb + ca * sb);
  return Math.abs(ds * ca + dd * sa) <= halfLA + halfLB * c + halfWB * s &&
    Math.abs(-ds * sa + dd * ca) <= halfWA + halfLB * s + halfWB * c &&
    Math.abs(ds * cb + dd * sb) <= halfLB + halfLA * c + halfWA * s &&
    Math.abs(-ds * sb + dd * cb) <= halfWB + halfLA * s + halfWA * c;
}

export interface PathProjection { x: number; y: number; z: number; yaw: number; s: number; d: number; index: number }
export const createPathProjection = (): PathProjection => ({ x: 0, y: 0, z: 0, yaw: 0, s: 0, d: 0, index: 0 });

/** Continuous projection, independent of the 10 Hz geometry publication clock. */
export function projectOnADASPath(x: number, z: number, plan: Readonly<ADASPlanSnapshot>, out: PathProjection): boolean {
  if (plan.sampleCount < 2) return false;
  let best = Infinity;
  for (let i = 0; i < plan.sampleCount - 1; i++) {
    const a = plan.samples[i]!, b = plan.samples[i + 1]!;
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
    if (l2 < 1e-8) continue;
    // A navigation route may begin at its SET position. Driver-confirmed reverse
    // can legally move behind it; preserve signed distance on the checked rear
    // tangent instead of teleporting the projected vehicle to sample zero.
    const u = clampADAS(((x - a.x) * dx + (z - a.z) * dz) / l2, i === 0 ? -12 / Math.sqrt(l2) : 0, 1);
    const px = a.x + dx * u, pz = a.z + dz * u;
    const error = (x - px) ** 2 + (z - pz) ** 2;
    if (error >= best) continue;
    best = error;
    out.x = px; out.y = a.y + (b.y - a.y) * u; out.z = pz;
    out.yaw = a.yaw + wrapADASAngle(b.yaw - a.yaw) * u;
    out.s = a.s + (b.s - a.s) * u;
    out.d = (x - px) * Math.cos(out.yaw) - (z - pz) * Math.sin(out.yaw);
    out.index = u < 0.5 ? i : i + 1;
  }
  return Number.isFinite(best);
}

/** Sample the world reference by distance, not by a presumed sample spacing. */
export function sampleADASPath(plan: Readonly<ADASPlanSnapshot>, s: number, out: PathProjection): void {
  let lo = 0, hi = Math.max(0, plan.sampleCount - 1);
  while (lo < hi) { const m = (lo + hi) >>> 1; if (plan.samples[m]!.s < s) lo = m + 1; else hi = m; }
  const b = plan.samples[Math.max(1, lo)]!, a = plan.samples[Math.max(0, lo - 1)]!;
  const u = b.s > a.s ? clampADAS((s - a.s) / (b.s - a.s), lo === 0 ? -12 / Math.max(0.01, b.s - a.s) : 0, 1) : 0;
  out.x = a.x + (b.x - a.x) * u; out.y = a.y + (b.y - a.y) * u; out.z = a.z + (b.z - a.z) * u;
  out.yaw = a.yaw + wrapADASAngle(b.yaw - a.yaw) * u; out.s = s; out.index = lo; out.d = 0;
}

export function actorOverlapsDeck(actor: Readonly<TrafficActorSnapshot>, deckY: number, height = 1.9): boolean {
  const low = actor.minHeight ?? actor.y, high = actor.maxHeight ?? actor.y + actor.height;
  return low <= deckY + height && high >= deckY + 0.12;
}

export interface PredictedActorPose { x: number; y: number; z: number; yaw: number }
export const createPredictedActorPose = (): PredictedActorPose => ({ x: 0, y: 0, z: 0, yaw: 0 });

/** Providers use absolute simulation seconds. Returned positions and headings stay world-space. */
export function predictADASActor(actor: Readonly<TrafficActorSnapshot>, now: number, ahead: number, out: PredictedActorPose): void {
  const target = now + Math.max(0, ahead);
  const traj = actor.predictedTrajectory;
  // Legacy timestamp=0 means sampled synchronously, not "extrapolate from game start".
  let ax = actor.x, ay = actor.y, az = actor.z, at = actor.timestamp > 0 ? actor.timestamp : now;
  out.yaw = actor.yaw;
  if (traj?.length) {
    for (let i = 0; i < traj.length; i++) {
      const b = traj[i]!;
      if (b.timestamp <= at) continue;
      if (target <= b.timestamp) {
        const u = clampADAS((target - at) / (b.timestamp - at), 0, 1);
        out.x = ax + (b.x - ax) * u; out.y = ay + (b.y - ay) * u; out.z = az + (b.z - az) * u;
        if ((b.x - ax) ** 2 + (b.z - az) ** 2 > 1e-6) out.yaw = Math.atan2(-(b.x - ax), -(b.z - az));
        return;
      }
      ax = b.x; ay = b.y; az = b.z; at = b.timestamp;
    }
  }
  const t = Math.max(0, target - at);
  const speed = Math.hypot(actor.vx, actor.vz);
  const accel = clampADAS(actor.accel ?? 0, -4, 3);
  const travel = speed > 0.1 ? Math.max(0, speed * t + 0.5 * accel * t * t) / speed : t;
  out.x = ax + actor.vx * travel; out.y = ay; out.z = az + actor.vz * travel;
}

/** A supplied position forecast can move even when the current vx/vz are zero. */
export function actorPredictionSpeedBound(actor: Readonly<TrafficActorSnapshot>, now: number): number {
  let speed = Math.hypot(actor.vx, actor.vz), x = actor.x, z = actor.z, t = actor.timestamp > 0 ? actor.timestamp : now;
  const trajectory = actor.predictedTrajectory;
  if (trajectory) for (let i = 0; i < trajectory.length; i++) {
    const p = trajectory[i]!;
    if (p.timestamp <= t) continue;
    speed = Math.max(speed, Math.hypot(p.x - x, p.z - z) / (p.timestamp - t));
    x = p.x; z = p.z; t = p.timestamp;
  }
  return speed;
}

/** Covers the instantaneous inferred heading change at a position-forecast knot. */
export function actorPredictionTurnPad(actor: Readonly<TrafficActorSnapshot>, now: number, ahead: number, halfWindow: number): number {
  const trajectory = actor.predictedTrajectory;
  if (!trajectory?.length) return 0;
  let x = actor.x, z = actor.z, yaw = actor.yaw, t = actor.timestamp > 0 ? actor.timestamp : now, pad = 0;
  const low = now + ahead - halfWindow, high = now + ahead + halfWindow;
  for (let i = 0; i < trajectory.length; i++) {
    const p = trajectory[i]!;
    if (p.timestamp <= t) continue;
    const nextYaw = Math.hypot(p.x - x, p.z - z) > 1e-5 ? Math.atan2(-(p.x - x), -(p.z - z)) : yaw;
    if (t >= low && t <= high) pad = Math.max(pad,
      2 * Math.hypot(actor.length * 0.5, actor.width * 0.5) * Math.abs(Math.sin(wrapADASAngle(nextYaw - yaw) * 0.5)));
    x = p.x; z = p.z; yaw = nextYaw; t = p.timestamp;
  }
  return pad;
}

/** Latest physical slope in the path frame, including lateral body velocity. */
export function physicalPathSlope(vehicle: Readonly<ADASVehicleState>, referenceYaw: number): number {
  const angle = wrapADASAngle(referenceYaw - vehicle.yaw);
  const forward = Math.max(0.5, Math.abs(vehicle.speed));
  return clampADAS((forward * Math.sin(angle) + vehicle.lateralVelocity * Math.cos(angle)) /
    Math.max(0.5, forward * Math.cos(angle) - vehicle.lateralVelocity * Math.sin(angle)), -0.5, 0.5);
}

/** Exact extrema of the quintic's acceleration (cubic) and jerk (quadratic). */
export function fitLocalTrajectoryLimits(curve: LocalTrajectoryState, speed: number, maxAccel: number, maxJerk: number, minRadius: number): boolean {
  for (let attempt = 0; attempt < 24; attempt++) {
    const L = curve.transitionLengthM, v0 = (curve.startSlope ?? 0) * L;
    const a0 = (curve.startSecondDerivative ?? 0) * L * L, d = curve.targetOffsetM - curve.startOffsetM;
    const c3 = 10 * d - 6 * v0 - 1.5 * a0, c4 = -15 * d + 8 * v0 + 1.5 * a0, c5 = 6 * d - 3 * v0 - 0.5 * a0;
    const a = (u: number) => (a0 + 6 * c3 * u + 12 * c4 * u * u + 20 * c5 * u * u * u) / (L * L);
    const j = (u: number) => (6 * c3 + 24 * c4 * u + 60 * c5 * u * u) / (L * L * L);
    let maxA = Math.max(Math.abs(a(0)), Math.abs(a(1)));
    const disc = 24 * c4 * 24 * c4 - 4 * 60 * c5 * 6 * c3;
    if (Math.abs(c5) > 1e-9 && disc >= 0) {
      const root = Math.sqrt(disc);
      const u1 = (-24 * c4 + root) / (120 * c5), u2 = (-24 * c4 - root) / (120 * c5);
      if (u1 > 0 && u1 < 1) maxA = Math.max(maxA, Math.abs(a(u1)));
      if (u2 > 0 && u2 < 1) maxA = Math.max(maxA, Math.abs(a(u2)));
    } else if (Math.abs(c4) > 1e-9) {
      const u = -6 * c3 / (24 * c4); if (u > 0 && u < 1) maxA = Math.max(maxA, Math.abs(a(u)));
    }
    let maxJ = Math.max(Math.abs(j(0)), Math.abs(j(1)));
    const uj = Math.abs(c5) > 1e-9 ? -c4 / (5 * c5) : -1;
    if (uj > 0 && uj < 1) maxJ = Math.max(maxJ, Math.abs(j(uj)));
    if (maxA * speed * speed <= maxAccel + 1e-6 && maxA <= 1 / minRadius && maxJ * speed ** 3 <= maxJerk + 1e-6) return true;
    curve.transitionLengthM *= 1.12;
    if (curve.transitionLengthM > 210) return false;
  }
  return false;
}
