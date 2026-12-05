import { ADASTravelTimeProfile, actorOverlapsDeck, createPathProjection, projectOnADASPath } from './ADASPathMath';
import { clampADAS, type ADASPlanSnapshot, type ADASVehicleState, type ADASWorldContext, type TrafficActorSnapshot } from './ADASTypes';

/** Local right-of-way decision only. Other participants are predictions, never
 * commanded or assumed to yield. Every GO still needs the normal swept check. */
export class BottleneckCoordinator {
  public readonly decision = { active: false, waiting: false, entryM: Infinity, exitM: Infinity,
    widthM: Infinity, offsetM: 0, stopDistanceM: Infinity, retreatM: 0, egoArrivalS: Infinity,
    otherArrivalS: Infinity, clearTimeS: Infinity, actorId: '', reason: '' };
  private readonly projection = createPathProjection();
  private readonly s = new Float64Array(64);
  private readonly d = new Float64Array(64);
  private readonly halfS = new Float64Array(64);
  private readonly halfD = new Float64Array(64);
  private readonly intervals = new Int16Array(64);
  private readonly staticActor = new Uint8Array(64);
  private count = 0;
  private lockedActor = '';
  private lockedWaiting = false;
  private lockedAt = 0;
  private roadLeft = 0;
  private roadRight = 0;
  private readonly stationS = new Float64Array(220);
  private readonly stationLeft = new Float64Array(220);
  private readonly stationRight = new Float64Array(220);
  private stationCount = 0;
  private readonly arrival = new ADASTravelTimeProfile();
  private readonly width = { width: 0, centre: 0 };

  public reset(): void { this.lockedActor = ''; this.decision.active = false; }

  public update(vehicle: Readonly<ADASVehicleState>, plan: Readonly<ADASPlanSnapshot>,
    actors: readonly TrafficActorSnapshot[], count: number, world: ADASWorldContext): void {
    const out = this.decision;
    Object.assign(out, { active: false, waiting: false, entryM: Infinity, exitM: Infinity,
      widthM: Infinity, offsetM: 0, stopDistanceM: Infinity, retreatM: 0, actorId: '', reason: '' });
    if (!plan.valid || plan.inJunction || plan.sampleCount < 2) { this.lockedActor = ''; return; }
    const laneW = Math.max(2.6, plan.currentLaneWidth), k = plan.currentApproachLaneIndex;
    this.roadLeft = -(k + .5) * laneW;
    this.roadRight = (plan.currentApproachLaneCount - k - .5) * laneW;
    const road = world.navigationPlanner?.road(plan.currentRoadId) ??
      (world.roadNetwork ?? world.nearbyNetwork)?.segments.find(r => r.id === plan.currentRoadId);
    if (road?.travelDirection === 'two-way' && plan.leftBoundary !== 'median' && plan.leftBoundary !== 'road-edge') this.roadLeft = this.roadRight - road.width;
    // Follow authored width/lane-count changes ahead. A narrowing without a
    // parked car is still a bottleneck; current-road width is not its width.
    this.stationCount = Math.min(220, plan.sampleCount);
    let lastRoad = road;
    for (let i = 0; i < this.stationCount; i++) {
      const p = plan.samples[i]!;
      if (lastRoad?.id !== p.roadId) lastRoad = world.navigationPlanner?.road(p.roadId) ??
        (world.roadNetwork ?? world.nearbyNetwork)?.segments.find(r => r.id === p.roadId);
      this.stationS[i] = p.s - plan.egoS;
      this.stationLeft[i] = -(p.approachLaneIndex + .5) * p.laneWidth;
      this.stationRight[i] = (p.approachLaneCount - p.approachLaneIndex - .5) * p.laneWidth;
      if (lastRoad?.travelDirection === 'two-way' && p.leftBoundary !== 'median' && p.leftBoundary !== 'road-edge')
        this.stationLeft[i] = this.stationRight[i]! - lastRoad.width;
      if (p.isJunction) { this.stationLeft[i] = -Infinity; this.stationRight[i] = Infinity; }
    }
    this.count = Math.min(64, count, actors.length);
    let other = -1, nearest = Infinity;
    for (let i = 0; i < this.count; i++) {
      const actor = actors[i]!;
      this.staticActor[i] = 0; this.s[i] = Infinity;
      if (!projectOnADASPath(actor.x, actor.z, plan, this.projection) ||
          !actorOverlapsDeck(actor, this.projection.y, vehicle.vehicleHeight)) continue;
      const yaw = this.projection.yaw, angle = actor.yaw - yaw;
      this.s[i] = this.projection.s - plan.egoS; this.d[i] = this.projection.d;
      this.halfS[i] = Math.abs(Math.cos(angle)) * actor.length * .5 + Math.abs(Math.sin(angle)) * actor.width * .5;
      this.halfD[i] = Math.abs(Math.cos(angle)) * actor.width * .5 + Math.abs(Math.sin(angle)) * actor.length * .5;
      const v = -actor.vx * Math.sin(yaw) - actor.vz * Math.cos(yaw);
      this.staticActor[i] = (actor.kind === 'static-obstacle' || actor.kind === 'road-block') && Math.hypot(actor.vx, actor.vz) < .1 ? 1 : 0;
      const inRoad = this.d[i]! - this.halfD[i]! < this.roadRight && this.d[i]! + this.halfD[i]! > this.roadLeft;
      const facingOncoming = actor.kind === 'vehicle' && Math.cos(angle) < -.35;
      // A participant does not leave the conflict merely by braking to rest.
      // Same-direction queues remain outside this retreat policy.
      if (inRoad && (v < -1.2 || facingOncoming && Math.abs(v) <= 1.2) &&
          this.s[i]! > -vehicle.vehicleLength && this.s[i]! < 120 && this.s[i]! < nearest) {
        other = i; nearest = this.s[i]!;
      }
    }
    if (other < 0) { this.lockedActor = ''; return; }
    const actor = actors[other]!;
    const needed = vehicle.vehicleWidth + actor.width + .8;
    let entry = Infinity, exit = Infinity, minWidth = Infinity, passOffset = 0;
    for (let station = 0; station <= Math.min(80, nearest + 8); station += 2) {
      const gap = this.freeWidth(station);
      if (gap.width < needed && gap.width >= vehicle.vehicleWidth + .25) {
        if (!Number.isFinite(entry)) entry = station;
        if (gap.width < minWidth) { minWidth = gap.width; passOffset = gap.centre; }
        exit = station + 2;
      } else if (Number.isFinite(entry)) break;
    }
    if (!Number.isFinite(entry) || nearest + this.halfS[other]! < entry - 1) { this.lockedActor = ''; return; }
    const egoV = Math.max(.3, vehicle.speed), otherV = Math.hypot(actor.vx, actor.vz);
    this.arrival.build(vehicle.speed, vehicle.acceleration, Math.min(3, Math.max(.65, vehicle.speed)));
    const egoArrival = this.arrival.at(Math.max(0, entry - vehicle.vehicleLength * .5));
    const otherDistance = Math.max(0, nearest - exit - actor.length * .5);
    let otherArrival = otherDistance === 0 ? 0 : otherV > .1 ? otherDistance / otherV : Infinity;
    if (actor.predictedTrajectory?.length) {
      let previousS = nearest, previousT = world.simulationTime;
      const conflictS = exit + actor.length * .5;
      for (const point of actor.predictedTrajectory) {
        if (point.timestamp <= previousT || !projectOnADASPath(point.x, point.z, plan, this.projection)) continue;
        const nextS = this.projection.s - plan.egoS;
        if (previousS >= conflictS && nextS <= conflictS) {
          otherArrival = Math.max(0, previousT - world.simulationTime + (point.timestamp - previousT) *
            (previousS - conflictS) / Math.max(.001, previousS - nextS)); break;
        }
        previousS = nextS; previousT = point.timestamp;
      }
    }
    const clearTime = (exit - entry + vehicle.vehicleLength + 2) / Math.min(egoV, 3);
    const inside = entry <= vehicle.vehicleLength * .5 && exit > 0;
    const otherInside = nearest - actor.length * .5 <= exit && nearest + actor.length * .5 >= entry;
    let waiting = otherInside || (!inside && egoArrival + clearTime + 1.5 >= otherArrival);
    if (!inside && !otherInside && Math.abs(egoArrival - otherArrival) < 1.2) {
      // Same world-space tie break when both vehicles use this local policy.
      waiting = vehicle.x > actor.x || (Math.abs(vehicle.x - actor.x) < .01 && vehicle.z > actor.z);
    }
    if (inside && !otherInside) waiting = false;
    const stoppedOutside = !otherInside && otherV <= .1 && world.simulationTime - this.lockedAt >= 1;
    const unsafeGo = !this.lockedWaiting && !inside && waiting && egoArrival + clearTime >= otherArrival;
    if (this.lockedActor === actor.id && !(otherInside && !this.lockedWaiting) && !unsafeGo && !stoppedOutside) waiting = this.lockedWaiting;
    else { this.lockedActor = actor.id; this.lockedWaiting = waiting; this.lockedAt = world.simulationTime; }

    // Choose a reachable wide holding pocket before entry, rather than stop at
    // the mouth. Also inspect rear pockets when already trapped inside.
    let holdS = Math.max(0, entry - vehicle.vehicleLength * .5 - 2), holdOffset = 0, bestWidth = -Infinity;
    const latestHoldingM = holdS;
    for (let station = 0; station <= latestHoldingM; station += 2) {
      const gap = this.freeWidth(station);
      if (gap.width >= needed && Number.isFinite(gap.width) && gap.width >= bestWidth) { bestWidth = gap.width; holdS = station; holdOffset = gap.centre; }
    }
    let retreat = 0;
    if (waiting && inside && otherInside) {
      for (let station = -3; station >= -10; station -= 2) {
        if (this.freeWidth(station).width >= needed) { retreat = -station + vehicle.vehicleLength * .5; break; }
      }
    }
    Object.assign(out, { active: true, waiting, entryM: entry, exitM: exit, widthM: minWidth,
      offsetM: waiting ? clampADAS(holdOffset, -.5, Math.max(0, plan.currentLaneWidth * .5 - vehicle.vehicleWidth * .5 - .25)) : passOffset,
      stopDistanceM: waiting ? holdS : Infinity, retreatM: retreat, actorId: actor.id,
      egoArrivalS: egoArrival, otherArrivalS: otherArrival, clearTimeS: clearTime,
      reason: waiting ? (retreat > 0 ? '瓶颈相遇 · 评估退让至后方错车点' : '瓶颈让行 · 在入口外等待对向车辆完全清空') : '瓶颈先行 · 保持通行次序并验证动态净空' });
  }

  private freeWidth(station: number) {
    let left = this.roadLeft, right = this.roadRight;
    if (station >= 0 && this.stationCount) {
      let i = 0;
      while (i < this.stationCount - 1 && this.stationS[i + 1]! <= station) i++;
      left = this.stationLeft[i]!; right = this.stationRight[i]!;
    }
    let n = 0;
    for (let i = 0; i < this.count; i++) if (this.staticActor[i] && Math.abs(this.s[i]! - station) <= this.halfS[i]! + .4) {
      let j = n;
      while (j > 0 && this.d[this.intervals[j - 1]!]! > this.d[i]!) { this.intervals[j] = this.intervals[j - 1]!; j--; }
      this.intervals[j] = i; n++;
    }
    let cursor = left, best = 0, centre = 0;
    for (let j = 0; j <= n; j++) {
      const i = this.intervals[j]!, end = j === n ? right : Math.min(right, this.d[i]! - this.halfD[i]! - .18);
      if (end - cursor > best) { best = end - cursor; centre = (end + cursor) * .5; }
      if (j < n) cursor = Math.max(cursor, this.d[i]! + this.halfD[i]! + .18);
    }
    this.width.width = Math.max(0, best); this.width.centre = centre;
    return this.width;
  }
}
