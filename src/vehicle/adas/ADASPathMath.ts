import {
  clampADAS, wrapADASAngle, evaluateLocalTrajectoryCurvatureAtDs, evaluateLocalTrajectoryJerkAtDs,
  type ADASPlanSnapshot, type ADASVehicleState, type TrafficActorSnapshot,
  type LocalTrajectoryState,
} from './ADASTypes';

/** In (forward s, right d), positive box angle points right; world yaw points left. */
export const frenetBoxAngle = (worldYaw: number, pathYaw: number): number => wrapADASAngle(pathYaw - worldYaw);

export function obbOverlap(
  sA: number, dA: number, yawA: number, halfLA: number, halfWA: number,
  sB: number, dB: number, yawB: number, halfLB: number, halfWB: number,
): boolean {
  return obbSeparation(sA, dA, yawA, halfLA, halfWA, sB, dB, yawB, halfLB, halfWB) <= 0;
}

/** Signed separation of the padded bodies along their four SAT axes. */
export function obbSeparation(
  sA: number, dA: number, yawA: number, halfLA: number, halfWA: number,
  sB: number, dB: number, yawB: number, halfLB: number, halfWB: number,
): number {
  const ds = sB - sA, dd = dB - dA;
  const ca = Math.cos(yawA), sa = Math.sin(yawA), cb = Math.cos(yawB), sb = Math.sin(yawB);
  const c = Math.abs(ca * cb + sa * sb), s = Math.abs(-sa * cb + ca * sb);
  return Math.max(Math.abs(ds * ca + dd * sa) - (halfLA + halfLB * c + halfWB * s),
    Math.abs(-ds * sa + dd * ca) - (halfWA + halfLB * s + halfWB * c),
    Math.abs(ds * cb + dd * sb) - (halfLB + halfLA * c + halfWA * s),
    Math.abs(-ds * sb + dd * cb) - (halfWB + halfLA * s + halfWA * c));
}

export interface PathProjection { x: number; y: number; z: number; yaw: number; s: number; d: number; index: number }
export const createPathProjection = (): PathProjection => ({ x: 0, y: 0, z: 0, yaw: 0, s: 0, d: 0, index: 0 });

/** Short physical motion forecast while the driver owns steering. Include the
 * measured yaw motion and slip; a turning body is not a translated fixed OBB.
 * Beyond two seconds retain the final tangent, rather than inventing circles. */
export function predictADASManualMotion(vehicle: Readonly<ADASVehicleState>, distance: number, time: number,
  out: PathProjection): void {
  const speed = Math.abs(vehicle.speed), ratio = speed > .1 ? vehicle.lateralVelocity / speed : 0;
  const turnDistance = time > 0 ? distance * Math.min(1, 2 / time) : 0;
  const yawPerM = speed > .1 ? vehicle.yawRate / speed : 0;
  const angle = yawPerM * turnDistance, yaw = vehicle.yaw + angle;
  if (Math.abs(yawPerM) > 1e-5) {
    out.x = vehicle.x + (Math.cos(yaw) - Math.cos(vehicle.yaw) + ratio * (Math.sin(yaw) - Math.sin(vehicle.yaw))) / yawPerM;
    out.z = vehicle.z + (-Math.sin(yaw) + Math.sin(vehicle.yaw) + ratio * (Math.cos(yaw) - Math.cos(vehicle.yaw))) / yawPerM;
  } else {
    out.x = vehicle.x + (-Math.sin(vehicle.yaw) + ratio * Math.cos(vehicle.yaw)) * turnDistance;
    out.z = vehicle.z + (-Math.cos(vehicle.yaw) - ratio * Math.sin(vehicle.yaw)) * turnDistance;
  }
  const remaining = Math.max(0, distance - turnDistance);
  out.x += (-Math.sin(yaw) + ratio * Math.cos(yaw)) * remaining;
  out.z += (-Math.cos(yaw) - ratio * Math.sin(yaw)) * remaining;
  if (speed <= .1) {
    out.x += Math.cos(vehicle.yaw) * vehicle.lateralVelocity * time;
    out.z -= Math.sin(vehicle.yaw) * vehicle.lateralVelocity * time;
  }
  out.y = vehicle.y; out.yaw = yaw;
}

/** Continuous projection, independent of the 10 Hz geometry publication clock. */
export function projectOnADASPath(
  x: number,
  z: number,
  plan: Readonly<ADASPlanSnapshot>,
  out: PathProjection,
  preferredYaw?: number,
  maxHeadingDiffRad = Math.PI * 0.65,
): boolean {
  if (plan.sampleCount < 2) return false;
  let best = Infinity;
  const checkHeading = preferredYaw !== undefined && Number.isFinite(preferredYaw);
  for (let pass = 0; pass < (checkHeading ? 2 : 1); pass++) {
    const enforceHeading = checkHeading && pass === 0;
    for (let i = 0; i < plan.sampleCount - 1; i++) {
      const a = plan.samples[i]!, b = plan.samples[i + 1]!;
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
      if (l2 < 1e-8) continue;
      // A navigation route may begin at its SET position. Driver-confirmed reverse
      // can legally move behind it; preserve signed distance on the checked rear
      // tangent instead of teleporting the projected vehicle to sample zero.
      const u = clampADAS(((x - a.x) * dx + (z - a.z) * dz) / l2, i === 0 ? -12 / Math.sqrt(l2) : 0, 1);
      const segYaw = a.yaw + wrapADASAngle(b.yaw - a.yaw) * u;
      if (enforceHeading && Math.abs(wrapADASAngle(segYaw - preferredYaw!)) > maxHeadingDiffRad) continue;
      const px = a.x + dx * u, pz = a.z + dz * u;
      const error = (x - px) ** 2 + (z - pz) ** 2;
      if (error >= best) continue;
      best = error;
      out.x = px; out.y = a.y + (b.y - a.y) * u; out.z = pz;
      out.yaw = segYaw;
      out.s = a.s + (b.s - a.s) * u;
      out.d = (x - px) * Math.cos(out.yaw) - (z - pz) * Math.sin(out.yaw);
      out.index = u < 0.5 ? i : i + 1;
    }
    if (Number.isFinite(best)) break;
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
  const forward = vehicle.speed;
  const along = forward * Math.cos(angle) - vehicle.lateralVelocity * Math.sin(angle);
  const lateral = forward * Math.sin(angle) + vehicle.lateralVelocity * Math.cos(angle);
  if (Math.abs(along) < 1e-4 && Math.abs(lateral) < 1e-4) return clampADAS(Math.tan(angle), -.5, .5);
  return clampADAS(lateral / (Math.abs(along) < 1e-4 ? 1e-4 : along), -0.5, 0.5);
}

/** Spatial second derivative from the live velocity direction and yaw rate. */
export function physicalPathSecondDerivative(vehicle: Readonly<ADASVehicleState>, referenceYaw: number, pathCurvature = 0): number {
  const slope = physicalPathSlope(vehicle, referenceYaw);
  const speed = Math.hypot(vehicle.speed, vehicle.lateralVelocity);
  if (speed < 0.35) return 0;
  const vSafe = Math.max(speed, 1.0);
  const lowSpeedFade = clampADAS((speed - 0.35) / 1.15, 0, 1);
  const forwardAcceleration = vehicle.acceleration + vehicle.lateralVelocity * vehicle.yawRate;
  const motionCurvature = Number.isFinite(vehicle.lateralAcceleration)
    ? (vehicle.speed * vehicle.lateralAcceleration! - vehicle.lateralVelocity * forwardAcceleration) / (vSafe * vSafe * vSafe)
    : -vehicle.yawRate / vSafe;
  return clampADAS((motionCurvature - pathCurvature) * (1 + slope * slope) ** 1.5 * lowSpeedFade, -0.25, 0.25);
}

/** Velocity tangent and body heading differ during lateral slip. Preserve the
 * actual initial body OBB and smoothly remove that difference over two wheelbases. */
export function trajectoryBodyYaw(pathYaw: number, slope: number, distance: number, initialBodyDelta: number, wheelBase: number): number {
  const u = Math.max(0, Math.min(1, distance / Math.max(2, wheelBase * 2)));
  const keep = 1 - u ** 3 * (10 - 15 * u + 6 * u * u);
  return wrapADASAngle(pathYaw - Math.atan(slope) + initialBodyDelta * keep);
}

/** Same ordinary speed-error mapping used by the execution controller. */
export function normalSpeedAcceleration(speed: number, target: number, accelLimit: number, decelLimit: number): number {
  const error = target - speed;
  const gain = error < -.5 ? .76 : speed < 5 ? .68 : speed < 18 ? .62 : .56;
  return clampADAS(error * gain, -decelLimit, accelLimit);
}

/** Bounded arrival table shared by trajectory and AEB. Starts at actual v/a,
 * slews acceleration with the normal jerk limit, and never invents a minimum
 * physical speed. A slower candidate still includes its real braking distance. */
export class ADASTravelTimeProfile {
  public distanceReachedM = 0;
  private endTime = 0;
  private readonly times = new Float64Array(282);
  private readonly speeds = new Float64Array(282);
  private readonly accelerations = new Float64Array(282);
  public build(speed: number, acceleration: number, target: number, accelLimit = 1.4, decelLimit = 2.4, jerk = 2.5): void {
    this.times.fill(Infinity); this.times[0] = 0;
    this.distanceReachedM = 0;
    this.speeds.fill(0); this.accelerations.fill(0);
    this.speeds[0] = Math.max(0, speed); this.accelerations[0] = acceleration;
    let s = 0, v = Math.max(0, speed), a = Number.isFinite(acceleration) ? acceleration : 0, index = 1;
    const step = 0.05;
    for (let n = 0; n < 8000 && index < this.times.length; n++) {
      const wanted = normalSpeedAcceleration(v, Math.max(0, target), accelLimit, decelLimit);
      const jerkUp = wanted >= 0 && a < -4.5 ? Math.max(jerk, 14) : wanted >= 0 && a < -.2 ? Math.max(jerk, 3.8) : jerk;
      const jerkDown = wanted < -2.2 ? Math.max(jerk, 9) : Math.max(jerk, 3.8);
      a += clampADAS(wanted - a, -jerkDown * step, jerkUp * step);
      const nextV = Math.max(0, v + a * step), nextS = s + (v + nextV) * step * 0.5;
      while (index < this.times.length && index * .75 <= nextS) {
        const fraction = (index * .75 - s) / Math.max(1e-9, nextS - s);
        this.times[index] = n * step + step * fraction;
        this.speeds[index] = v + (nextV - v) * fraction; this.accelerations[index] = a; index++;
      }
      s = nextS; v = nextV;
      this.endTime = (n + 1) * step;
      if (v < 1e-5 && target <= 0 && a <= 0) break;
    }
    this.distanceReachedM = s;
  }
  public at(distance: number): number {
    const q = Math.max(0, distance) / .75, lo = Math.min(280, Math.floor(q)), hi = Math.min(281, lo + 1);
    if (q === lo) return this.times[lo]!;
    const a = this.times[lo]!, b = this.times[hi]!;
    if (Number.isFinite(a) && Number.isFinite(b)) return a + (b - a) * (q - lo);
    if (Number.isFinite(a) && distance <= this.distanceReachedM && this.distanceReachedM > lo * .75)
      return a + (this.endTime - a) * (distance - lo * .75) / (this.distanceReachedM - lo * .75);
    return Infinity;
  }
  public halfWindow(distance: number, step: number): number {
    return Math.max(.01, (this.at(Math.min(this.distanceReachedM, distance + step * .5)) -
      this.at(Math.max(0, distance - step * .5))) * .5);
  }
  private interpolate(values: Float64Array, distance: number): number {
    const q = Math.max(0, Math.min(281, distance / .75)), lo = Math.floor(q), hi = Math.min(281, lo + 1);
    return values[lo]! + (values[hi]! - values[lo]!) * (q - lo);
  }
  public speedAt(distance: number): number { return this.interpolate(this.speeds, distance); }
  public accelerationAt(distance: number): number { return this.interpolate(this.accelerations, distance); }
  public distanceAt(time: number): number {
    let lo = 0, hi = 281;
    while (lo < hi) { const m = (lo + hi + 1) >>> 1; if (this.times[m]! <= time) lo = m; else hi = m - 1; }
    if (lo >= 281 || !Number.isFinite(this.times[lo + 1]!)) return lo * .75;
    return (lo + Math.max(0, Math.min(1, (time - this.times[lo]!) / (this.times[lo + 1]! - this.times[lo]!)))) * .75;
  }
}

/** The initial-speed fit remains the fast path. Reduced-speed candidates can
 * tighten only after their actual, jerk-limited braking has reduced v(s). */
export function fitTimedLocalTrajectoryLimits(curve: LocalTrajectoryState, arrival: ADASTravelTimeProfile,
  targetSpeed: number, actualSpeed: number, maxAccel: number, maxJerk: number, minRadius: number, delayM = 0): boolean {
  const inheritedMotion = Math.abs(curve.startSlope ?? 0) > .02 || Math.abs(curve.startSecondDerivative ?? 0) > .001;
  if (!inheritedMotion && delayM === 0 && targetSpeed >= actualSpeed * .8) return fitLocalTrajectoryLimits(curve, Math.max(actualSpeed, targetSpeed), maxAccel, maxJerk, minRadius);
  // With an inherited tangent, stretching for a constant future speed first
  // can discard the short curve that becomes feasible during actual braking.
  if (!fitLocalTrajectoryLimits(curve, 0, maxAccel, maxJerk, minRadius)) return false;
  for (let attempt = 0; attempt < 24; attempt++) {
    if (timedLocalTrajectoryFeasible(curve, arrival, maxAccel, maxJerk, minRadius, delayM)) return true;
    curve.transitionLengthM *= 1.12;
    if (curve.transitionLengthM > 210) return false;
  }
  return false;
}

/** Recheck an exact remaining curve without stretching or resetting its C2 state. */
export function timedLocalTrajectoryFeasible(curve: Readonly<LocalTrajectoryState>, arrival: ADASTravelTimeProfile,
  maxAccel: number, maxJerk: number, minRadius: number, delayM = 0): boolean {
  const end = Math.min(210, Math.max(0, (curve.returnStartDistM === undefined ? curve.transitionLengthM :
    curve.returnStartDistM + (curve.returnLengthM ?? 16)) - curve.elapsedDistM));
  for (let s = 0; s <= end + .375; s += .375) {
    const q = Math.min(s, end), v = arrival.speedAt(q + delayM), a = arrival.accelerationAt(q + delayM);
    const second = evaluateLocalTrajectoryCurvatureAtDs(curve, q);
    // Include the polynomial's left endpoint limit when finishing this curve;
    // beyond it the published position is constant and its third derivative is 0.
    const third = evaluateLocalTrajectoryJerkAtDs(curve, end > 0 && q === end ? Math.max(0, q - 1e-7) : q);
    if (Math.abs(second) > 1 / minRadius + 1e-6 || Math.abs(second) * v * v > maxAccel + 1e-6 ||
        Math.abs(third * v ** 3 + 2 * second * v * a) > maxJerk + 1e-6) return false;
  }
  return true;
}

/** Exact extrema of the quintic's acceleration (cubic) and jerk (quadratic). */
export function fitLocalTrajectoryLimits(curve: LocalTrajectoryState, speed: number, maxAccel: number, maxJerk: number, minRadius: number): boolean {
  let rejectedLength = curve.transitionLengthM;
  for (let attempt = 0; attempt < 24; attempt++) {
    if (localTrajectoryWithinLimits(curve, speed, maxAccel, maxJerk, minRadius)) {
      let acceptedLength = curve.transitionLengthM;
      // Coarse 12% growth finds a bracket, not the final maneuver duration.
      // Keep a proven-valid upper bound while refining; no limit is relaxed.
      if (attempt > 0) for (let refine = 0; refine < 8; refine++) {
        curve.transitionLengthM = (rejectedLength + acceptedLength) * .5;
        if (localTrajectoryWithinLimits(curve, speed, maxAccel, maxJerk, minRadius)) acceptedLength = curve.transitionLengthM;
        else rejectedLength = curve.transitionLengthM;
      }
      curve.transitionLengthM = acceptedLength;
      return true;
    }
    rejectedLength = curve.transitionLengthM;
    curve.transitionLengthM *= 1.12;
    if (curve.transitionLengthM > 210) return false;
  }
  return false;
}

function localTrajectoryWithinLimits(curve: Readonly<LocalTrajectoryState>, speed: number,
  maxAccel: number, maxJerk: number, minRadius: number): boolean {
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
  return maxA * speed * speed <= maxAccel + 1e-6 && maxA <= 1 / minRadius && maxJ * speed ** 3 <= maxJerk + 1e-6;
}
