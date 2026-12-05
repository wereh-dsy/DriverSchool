interface MutablePoint2 {
  x: number;
  z: number;
}
import type { StaticCollider } from '../physics/CollisionSystem';
import type { LocalProximityState } from './LocalVehicleProximity';
import type { RearParkingPose } from './RearParkingProximity';

export type SurroundViewTriggerReason =
  | 'NONE'
  | 'REVERSE'
  | 'NARROW_PASSAGE'
  | 'OBSTACLE_DANGER'
  | 'MANUAL';

export type SurroundViewCameraAngle = 'REAR' | 'FRONT' | 'SURROUND_3D' | 'SIDE_NARROW';
export const SURROUND_CAMERA_ANGLES: readonly SurroundViewCameraAngle[] = ['SURROUND_3D', 'FRONT', 'REAR', 'SIDE_NARROW'];

export interface SurroundViewState {
  supported: boolean;
  active: boolean;
  autoActivated: boolean;
  reason: SurroundViewTriggerReason;
  cameraAngle: SurroundViewCameraAngle;
  steeringAngleRad: number;
  leftClearanceM: number | null;
  rightClearanceM: number | null;
  frontClearanceM: number | null;
  rearClearanceM: number | null;
  nearestDistanceM: number | null;
  narrowPassage: boolean;
  dangerActive: boolean;
}

const MAX_AUTO_TRIGGER_SPEED_MS = 5.5; // ~19.8 km/h
const AUTO_EXIT_SPEED_MS = 7.0;        // ~25.2 km/h (hysteresis band)
const MIN_MOVING_SPEED_MS = 0.22;      // ~0.8 km/h (prevents stationary red-light false triggers)
const NARROW_ENTER_M = 1.10;
const NARROW_EXIT_M = 1.55;
const NARROW_DEBOUNCE_S = 0.35;
const FRONT_DANGER_ENTER_M = 0.80;
const FRONT_DANGER_EXIT_M = 1.20;
const SIDE_DANGER_ENTER_M = 0.50;
const SIDE_STEER_DANGER_ENTER_M = 0.65;
const SIDE_DANGER_EXIT_M = 0.85;
const CRITICAL_DANGER_M = 0.40;
const DANGER_DEBOUNCE_S = 0.22;
const CRITICAL_DEBOUNCE_S = 0.10;
const MIN_AUTO_HOLD_S = 2.5;
const REVERSE_EXIT_HOLD_S = 1.2;
const REARM_COOLDOWN_S = 1.5;
const DISMISS_COOLDOWN_S = 8.0;
const CORRIDOR_RANGE_M = 1.65;
const CORRIDOR_LOOKAHEAD_M = 3.2;

/**
 * Display-rate 360° surround-view state coordinator.
 * Runs outside the 120 Hz physics loop and combines reverse gear, narrow-passage
 * corridor clearance, and moving obstacle danger with debounce, hysteresis,
 * minimum display hold and dismiss cooldowns to avoid false or rapid triggers.
 */
export class SurroundViewController {
  public readonly state: SurroundViewState;
  private manualActive = false;
  private manualAngleOverride: SurroundViewCameraAngle | null = null;
  private reverseHoldTimer = 0;
  private wasReverse = false;
  private narrowDebounce = 0;
  private narrowActive = false;
  private narrowCooldown = 0;
  private dangerDebounce = 0;
  private dangerActive = false;
  private dangerCooldown = 0;
  private autoHoldTimer = 0;
  private dismissCooldown = 0;

  // Reusable scratch polygons for allocation-free local OBB clipping.
  private readonly localCorners: MutablePoint2[] = Array.from({ length: 4 }, () => ({ x: 0, z: 0 }));
  private scratchA: MutablePoint2[] = Array.from({ length: 8 }, () => ({ x: 0, z: 0 }));
  private scratchB: MutablePoint2[] = Array.from({ length: 8 }, () => ({ x: 0, z: 0 }));

  public constructor(supported = false) {
    this.state = {
      supported,
      active: false,
      autoActivated: false,
      reason: 'NONE',
      cameraAngle: 'REAR',
      steeringAngleRad: 0,
      leftClearanceM: null,
      rightClearanceM: null,
      frontClearanceM: null,
      rearClearanceM: null,
      nearestDistanceM: null,
      narrowPassage: false,
      dangerActive: false,
    };
  }

  public setSupported(supported: boolean): void {
    this.state.supported = supported;
    if (!supported) this.reset();
  }

  public reset(): void {
    this.manualActive = false;
    this.manualAngleOverride = null;
    this.reverseHoldTimer = 0;
    this.wasReverse = false;
    this.narrowDebounce = 0;
    this.narrowActive = false;
    this.narrowCooldown = 0;
    this.dangerDebounce = 0;
    this.dangerActive = false;
    this.dangerCooldown = 0;
    this.autoHoldTimer = 0;
    this.dismissCooldown = 0;
    this.state.active = false;
    this.state.autoActivated = false;
    this.state.reason = 'NONE';
    this.state.cameraAngle = 'REAR';
    this.state.steeringAngleRad = 0;
    this.state.leftClearanceM = null;
    this.state.rightClearanceM = null;
    this.state.frontClearanceM = null;
    this.state.rearClearanceM = null;
    this.state.nearestDistanceM = null;
    this.state.narrowPassage = false;
    this.state.dangerActive = false;
  }

  public toggleManual(): boolean {
    if (!this.state.supported) return false;
    if (this.state.active && !this.manualActive) {
      // Currently auto-activated -> dismiss auto mode.
      this.dismiss();
      return false;
    }
    this.manualActive = !this.manualActive;
    if (!this.manualActive) {
      this.manualAngleOverride = null;
      this.dismissCooldown = DISMISS_COOLDOWN_S;
    }
    return this.manualActive;
  }

  public setManualActive(active: boolean): void {
    if (!this.state.supported) return;
    if (!active && this.state.active && !this.manualActive) {
      this.dismiss();
      return;
    }
    this.manualActive = active;
    if (!active) this.manualAngleOverride = null;
  }

  public setCameraAngle(angle: SurroundViewCameraAngle): void {
    if (!this.state.supported) return;
    this.manualAngleOverride = angle;
    this.state.cameraAngle = angle;
  }

  public toggleCameraAngle(currentSelector = 'D'): void {
    if (!this.state.supported) return;
    const base: SurroundViewCameraAngle = this.manualAngleOverride ?? (currentSelector === 'R' ? 'REAR' : this.state.cameraAngle);
    const idx = SURROUND_CAMERA_ANGLES.indexOf(base);
    const next = SURROUND_CAMERA_ANGLES[(idx + 1) % SURROUND_CAMERA_ANGLES.length]!;
    this.manualAngleOverride = next;
    this.state.cameraAngle = next;
  }

  /** Dismiss non-reverse auto-360 and suppress non-critical re-trigger for a cooldown window. */
  public dismiss(): void {
    this.manualActive = false;
    this.manualAngleOverride = null;
    this.narrowActive = false;
    this.narrowDebounce = 0;
    this.dangerActive = false;
    this.dangerDebounce = 0;
    this.autoHoldTimer = 0;
    this.reverseHoldTimer = 0;
    this.dismissCooldown = DISMISS_COOLDOWN_S;
    if (this.state.reason !== 'REVERSE') {
      this.state.active = false;
      this.state.autoActivated = false;
      this.state.reason = 'NONE';
      this.state.narrowPassage = false;
      this.state.dangerActive = false;
    }
  }

  public update(
    dt: number,
    pose: RearParkingPose,
    selector: string,
    speedMs: number,
    operational: boolean,
    steeringAngleRad: number,
    proximity: LocalProximityState,
    colliders: readonly StaticCollider[],
  ): SurroundViewState {
    const state = this.state;
    const safeDt = Math.min(0.5, Math.max(0, Number.isFinite(dt) ? dt : 0));
    state.steeringAngleRad = Number.isFinite(steeringAngleRad) ? steeringAngleRad : 0;

    if (!state.supported || !operational) {
      this.reset();
      return state;
    }

    const absSpeed = Math.abs(Number.isFinite(speedMs) ? speedMs : 0);
    const isReverse = selector === 'R';
    const isPark = selector === 'P';

    this.narrowCooldown = Math.max(0, this.narrowCooldown - safeDt);
    this.dangerCooldown = Math.max(0, this.dangerCooldown - safeDt);
    this.dismissCooldown = Math.max(0, this.dismissCooldown - safeDt);
    this.autoHoldTimer = Math.max(0, this.autoHoldTimer - safeDt);

    // Reverse transitions & short maneuvering hold when shifting R -> D/N.
    if (isReverse) {
      this.wasReverse = true;
      this.reverseHoldTimer = REVERSE_EXIT_HOLD_S;
      this.dismissCooldown = 0;
    } else {
      if (isPark) {
        this.reverseHoldTimer = 0;
      } else if (this.wasReverse) {
        this.reverseHoldTimer = Math.max(0, this.reverseHoldTimer - safeDt);
      }
      if (this.reverseHoldTimer <= 0) this.wasReverse = false;
    }

    // High-speed gate: clear forward/manual 360 above 25 km/h.
    if (!isReverse && absSpeed >= AUTO_EXIT_SPEED_MS) {
      this.manualActive = false;
      this.manualAngleOverride = null;
      this.reverseHoldTimer = 0;
      this.narrowActive = false;
      this.narrowDebounce = 0;
      this.dangerActive = false;
      this.dangerDebounce = 0;
      this.autoHoldTimer = 0;
    }

    // Compute accurate flank/corridor clearances only at low speeds or when active.
    let leftCorridor: number | null = null;
    let rightCorridor: number | null = null;
    let frontCorridor: number | null = null;
    if (isReverse || this.manualActive || (!isPark && absSpeed < AUTO_EXIT_SPEED_MS)) {
      const halfW = pose.width * 0.5;
      const halfL = pose.length * 0.5;
      const c = Math.cos(pose.yaw);
      const s = Math.sin(pose.yaw);
      const maxRadius = halfL + CORRIDOR_LOOKAHEAD_M + CORRIDOR_RANGE_M;

      for (let idx = 0; idx < colliders.length; idx++) {
        const col = colliders[idx]!;
        if (col.maxHeight < pose.y + 0.08 || col.minHeight > pose.y + 1.65) continue;
        const dxCenter = col.center.x - pose.x;
        const dzCenter = col.center.z - pose.z;
        const colRadius = Math.hypot(col.halfWidth, col.halfLength);
        if (dxCenter * dxCenter + dzCenter * dzCenter > (maxRadius + colRadius) * (maxRadius + colRadius)) continue;

        // Transform collider corners into vehicle-local coordinates (+X right, -Z forward).
        const corners = col.corners;
        const nCorners = Math.min(4, corners.length);
        if (nCorners < 3) continue;
        for (let k = 0; k < nCorners; k++) {
          const dx = corners[k]!.x - pose.x;
          const dz = corners[k]!.z - pose.z;
          this.localCorners[k]!.x = dx * c - dz * s;
          this.localCorners[k]!.z = dx * s + dz * c;
        }

        // Left corridor: x in [-halfW - CORRIDOR_RANGE_M, -halfW], z in [-halfL - CORRIDOR_LOOKAHEAD_M, halfL * 0.6]
        const leftClipCount = this.clipLocalBox(nCorners, -halfW - CORRIDOR_RANGE_M, -halfW, -halfL - CORRIDOR_LOOKAHEAD_M, halfL * 0.6);
        if (leftClipCount >= 3) {
          let maxX = -Infinity;
          for (let k = 0; k < leftClipCount; k++) if (this.scratchB[k]!.x > maxX) maxX = this.scratchB[k]!.x;
          const clearance = Math.max(0, -halfW - maxX);
          if (leftCorridor === null || clearance < leftCorridor) leftCorridor = clearance;
        }

        // Right corridor: x in [halfW, halfW + CORRIDOR_RANGE_M], z in [-halfL - CORRIDOR_LOOKAHEAD_M, halfL * 0.6]
        const rightClipCount = this.clipLocalBox(nCorners, halfW, halfW + CORRIDOR_RANGE_M, -halfL - CORRIDOR_LOOKAHEAD_M, halfL * 0.6);
        if (rightClipCount >= 3) {
          let minX = Infinity;
          for (let k = 0; k < rightClipCount; k++) if (this.scratchB[k]!.x < minX) minX = this.scratchB[k]!.x;
          const clearance = Math.max(0, minX - halfW);
          if (rightCorridor === null || clearance < rightCorridor) rightCorridor = clearance;
        }

        // Front danger strip directly ahead of bumper path: x in [-halfW - 0.22, halfW + 0.22], z in [-halfL - 1.5, -halfL]
        const frontClipCount = this.clipLocalBox(nCorners, -halfW - 0.22, halfW + 0.22, -halfL - 1.5, -halfL);
        if (frontClipCount >= 3) {
          let maxZ = -Infinity;
          for (let k = 0; k < frontClipCount; k++) if (this.scratchB[k]!.z > maxZ) maxZ = this.scratchB[k]!.z;
          const clearance = Math.max(0, -halfL - maxZ);
          if (frontCorridor === null || clearance < frontCorridor) frontCorridor = clearance;
        }
      }
    }

    // Read 8-zone proximity distances (0:FL, 1:F, 2:FR, 3:R, 4:RR, 5:Rear, 6:RL, 7:L).
    const zFL = proximity.zones[0]?.distanceM ?? null;
    const zF = proximity.zones[1]?.distanceM ?? null;
    const zFR = proximity.zones[2]?.distanceM ?? null;
    const zR = proximity.zones[3]?.distanceM ?? null;
    const zRR = proximity.zones[4]?.distanceM ?? null;
    const zRear = proximity.zones[5]?.distanceM ?? null;
    const zRL = proximity.zones[6]?.distanceM ?? null;
    const zL = proximity.zones[7]?.distanceM ?? null;

    const minOpt = (a: number | null, b: number | null): number | null =>
      a === null ? b : b === null ? a : Math.min(a, b);

    const frontPathMin = minOpt(frontCorridor, zF);
    const frontCornerMin = minOpt(zFL, zFR);
    const frontMin = minOpt(frontPathMin, frontCornerMin);
    const rearMin = minOpt(zRear, minOpt(zRL, zRR));
    const leftMin = minOpt(leftCorridor, zL);
    const rightMin = minOpt(rightCorridor, zR);

    state.leftClearanceM = leftMin;
    state.rightClearanceM = rightMin;
    state.frontClearanceM = frontMin;
    state.rearClearanceM = rearMin;
    state.nearestDistanceM = minOpt(proximity.nearestDistanceM, minOpt(frontCorridor, minOpt(leftCorridor, rightCorridor)));

    // Evaluate Narrow Passage (forward moving, both left and right constrained).
    const forwardMoving = !isPark && !isReverse && speedMs >= MIN_MOVING_SPEED_MS && absSpeed <= MAX_AUTO_TRIGGER_SPEED_MS;
    const canAutoSpeed = !isPark && !isReverse && absSpeed >= MIN_MOVING_SPEED_MS && absSpeed <= MAX_AUTO_TRIGGER_SPEED_MS;
    const bothSidesNarrow = leftCorridor !== null && rightCorridor !== null && leftCorridor <= NARROW_ENTER_M && rightCorridor <= NARROW_ENTER_M;
    const bothSidesCleared = leftCorridor === null || rightCorridor === null || leftCorridor > NARROW_EXIT_M || rightCorridor > NARROW_EXIT_M;

    if (forwardMoving && bothSidesNarrow && this.dismissCooldown <= 0 && (this.narrowActive || this.narrowCooldown <= 0)) {
      this.narrowDebounce += safeDt;
      if (!this.narrowActive && this.narrowDebounce >= NARROW_DEBOUNCE_S) {
        this.narrowActive = true;
        this.autoHoldTimer = Math.max(this.autoHoldTimer, MIN_AUTO_HOLD_S);
      }
    } else {
      this.narrowDebounce = 0;
      if (this.narrowActive) {
        if (isPark || absSpeed >= AUTO_EXIT_SPEED_MS || (this.autoHoldTimer <= 0 && bothSidesCleared)) {
          this.narrowActive = false;
          this.narrowCooldown = REARM_COOLDOWN_S;
        }
      }
    }

    // Evaluate Surrounding Obvious Danger (moving forward/creeping near obstacles).
    const steeringRight = state.steeringAngleRad > 0.08;
    const steeringLeft = state.steeringAngleRad < -0.08;
    const leftThresh = steeringLeft ? SIDE_STEER_DANGER_ENTER_M : SIDE_DANGER_ENTER_M;
    const rightThresh = steeringRight ? SIDE_STEER_DANGER_ENTER_M : SIDE_DANGER_ENTER_M;

    const frontDanger = speedMs >= MIN_MOVING_SPEED_MS && (
      (frontPathMin !== null && frontPathMin <= FRONT_DANGER_ENTER_M)
      || (zFL !== null && zFL <= (steeringLeft ? 0.60 : 0.45))
      || (zFR !== null && zFR <= (steeringRight ? 0.60 : 0.45))
    );
    const sideDanger = (leftMin !== null && leftMin <= leftThresh) || (rightMin !== null && rightMin <= rightThresh);
    const criticalAny = state.nearestDistanceM !== null && state.nearestDistanceM < CRITICAL_DANGER_M;
    const hazardRaw = canAutoSpeed && (frontDanger || sideDanger || criticalAny);

    const hazardCleared = (frontPathMin === null || frontPathMin > FRONT_DANGER_EXIT_M)
      && (leftMin === null || leftMin > SIDE_DANGER_EXIT_M)
      && (rightMin === null || rightMin > SIDE_DANGER_EXIT_M)
      && (state.nearestDistanceM === null || state.nearestDistanceM >= 0.75);

    const allowCriticalBypass = criticalAny && state.nearestDistanceM !== null && state.nearestDistanceM < 0.35 && this.dismissCooldown < 5.0;
    if (hazardRaw && (this.dismissCooldown <= 0 || allowCriticalBypass) && (this.dangerActive || this.dangerCooldown <= 0 || criticalAny)) {
      this.dangerDebounce += safeDt;
      const requiredDebounce = criticalAny ? CRITICAL_DEBOUNCE_S : DANGER_DEBOUNCE_S;
      if (!this.dangerActive && this.dangerDebounce >= requiredDebounce) {
        this.dangerActive = true;
        this.autoHoldTimer = Math.max(this.autoHoldTimer, MIN_AUTO_HOLD_S);
      }
    } else {
      this.dangerDebounce = 0;
      if (this.dangerActive) {
        if (isPark || absSpeed >= AUTO_EXIT_SPEED_MS || (this.autoHoldTimer <= 0 && hazardCleared)) {
          this.dangerActive = false;
          this.dangerCooldown = REARM_COOLDOWN_S;
        }
      }
    }

    state.narrowPassage = this.narrowActive;
    state.dangerActive = this.dangerActive;

    // Resolve final active state, reason and camera angle by priority.
    if (isReverse || this.reverseHoldTimer > 0) {
      state.active = true;
      state.autoActivated = true;
      state.reason = 'REVERSE';
      state.cameraAngle = this.manualAngleOverride ?? 'REAR';
    } else if (this.dangerActive) {
      state.active = true;
      state.autoActivated = true;
      state.reason = 'OBSTACLE_DANGER';
      const defaultDangerAngle: SurroundViewCameraAngle = speedMs < -0.1 ? 'REAR'
        : (frontPathMin !== null && frontPathMin <= FRONT_DANGER_ENTER_M) ? 'FRONT' : 'SURROUND_3D';
      state.cameraAngle = this.manualAngleOverride ?? defaultDangerAngle;
    } else if (this.narrowActive) {
      state.active = true;
      state.autoActivated = true;
      state.reason = 'NARROW_PASSAGE';
      state.cameraAngle = this.manualAngleOverride ?? 'SURROUND_3D';
    } else if (this.manualActive) {
      state.active = true;
      state.autoActivated = false;
      state.reason = 'MANUAL';
      state.cameraAngle = this.manualAngleOverride ?? 'SURROUND_3D';
    } else {
      state.active = false;
      state.autoActivated = false;
      state.reason = 'NONE';
      state.cameraAngle = 'REAR';
      this.manualAngleOverride = null;
    }

    return state;
  }

  /**
   * Axis-aligned Sutherland-Hodgman clip in vehicle-local space (scratchA -> scratchB).
   * Zero allocations; max output vertices is 8 for a 4-corner OBB clipped against a box.
   */
  private clipLocalBox(count: number, minX: number, maxX: number, minZ: number, maxZ: number): number {
    let n = count;
    // Clip localCorners -> scratchB -> scratchA -> scratchB -> scratchA, then copy to scratchB.
    n = this.clipEdge(this.localCorners, n, this.scratchB, 0, minX, 1);
    if (n < 3) return 0;
    n = this.clipEdge(this.scratchB, n, this.scratchA, 0, maxX, -1);
    if (n < 3) return 0;
    n = this.clipEdge(this.scratchA, n, this.scratchB, 1, minZ, 1);
    if (n < 3) return 0;
    n = this.clipEdge(this.scratchB, n, this.scratchA, 1, maxZ, -1);
    if (n < 3) return 0;
    for (let i = 0; i < n; i++) {
      this.scratchB[i]!.x = this.scratchA[i]!.x;
      this.scratchB[i]!.z = this.scratchA[i]!.z;
    }
    return n;
  }

  private clipEdge(
    src: MutablePoint2[],
    count: number,
    dst: MutablePoint2[],
    axis: 0 | 1,
    limit: number,
    sign: 1 | -1,
  ): number {
    let out = 0;
    let prev = src[count - 1]!;
    let prevVal = ((axis === 0 ? prev.x : prev.z) - limit) * sign;
    for (let i = 0; i < count; i++) {
      const curr = src[i]!;
      const currVal = ((axis === 0 ? curr.x : curr.z) - limit) * sign;
      if ((currVal >= 0) !== (prevVal >= 0)) {
        const t = prevVal / (prevVal - currVal);
        if (out < dst.length) {
          dst[out]!.x = prev.x + t * (curr.x - prev.x);
          dst[out]!.z = prev.z + t * (curr.z - prev.z);
          out++;
        }
      }
      if (currVal >= 0 && out < dst.length) {
        dst[out]!.x = curr.x;
        dst[out]!.z = curr.z;
        out++;
      }
      prev = curr;
      prevVal = currVal;
    }
    return out;
  }
}
