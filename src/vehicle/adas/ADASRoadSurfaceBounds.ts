import type { RoadSegmentData } from '../../world/navigation/RoadNetwork';
import type { ADASPlanSnapshot, ADASVehicleState, ADASWorldContext } from './ADASTypes';

/** Physical road edges are measured from authored pavement, not a smoothed
 * tracking reference which can drift to either side of that pavement. */
export class ADASRoadSurfaceBounds {
  private readonly x = new Float64Array(220);
  private readonly z = new Float64Array(220);
  private readonly yaw = new Float64Array(220);
  private readonly width = new Float64Array(220);
  private readonly seamS = new Float64Array(16);
  private readonly seamRadius = new Float64Array(16);
  private initialExcess = 0;
  public prepare(plan: Readonly<ADASPlanSnapshot>, world: ADASWorldContext, vehicle: Readonly<ADASVehicleState>): void {
    this.width.fill(Infinity); this.initialExcess = 0;
    const net = world.roadNetwork ?? world.nearbyNetwork;
    if (!net) return;
    let seamCount = 0;
    for (let i = 1; i < plan.sampleCount && seamCount < 16; i++) {
      const a = plan.samples[i - 1]!, b = plan.samples[i]!;
      if (a.roadId === b.roadId || !net.routing?.connections.some(c =>
        c.fromRoadId === a.roadId && c.toRoadId === b.roadId || c.fromRoadId === b.roadId && c.toRoadId === a.roadId)) continue;
      // Explicit endpoint connectors own their pavement across the two road
      // strips. A single strip's side edge is not a wall through that connector.
      this.seamS[seamCount] = (a.s + b.s) * .5;
      this.seamRadius[seamCount++] = Math.max(a.laneWidth * a.approachLaneCount, b.laneWidth * b.approachLaneCount) + vehicle.vehicleLength;
    }
    let id = '', road: RoadSegmentData | undefined;
    for (let i = 0; i < Math.min(220, plan.sampleCount); i++) {
      const sample = plan.samples[i]!;
      if (sample.isJunction) continue;
      let atConnector = false;
      for (let j = 0; j < seamCount; j++) if (Math.abs(sample.s - this.seamS[j]!) <= this.seamRadius[j]!) atConnector = true;
      if (atConnector) continue;
      if (sample.roadId !== id) { id = sample.roadId; road = world.navigationPlanner?.road(id) ?? net.segments.find(r => r.id === id); }
      if (!road) continue;
      let best = Infinity;
      for (let j = 1; j < road.centerline.length; j++) {
        const a = road.centerline[j - 1]!, b = road.centerline[j]!;
        const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz;
        if (len2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((sample.x - a.x) * dx + (sample.z - a.z) * dz) / len2));
        const cx = a.x + t * dx, cz = a.z + t * dz;
        const d2 = (cx - sample.x) ** 2 + (cz - sample.z) ** 2;
        if (d2 >= best) continue;
        best = d2; this.x[i] = cx; this.z[i] = cz;
        this.yaw[i] = Math.atan2(-dx, -dz); this.width[i] = road.width * .5;
      }
    }
    const i = Math.min(219, plan.egoSampleIndex);
    const motionYaw = vehicle.yaw - Math.atan2(vehicle.lateralVelocity, Math.max(.001, Math.abs(vehicle.speed)));
    this.initialExcess = Math.max(0, Math.max(this.extent(vehicle.x, vehicle.z, vehicle.yaw,
      vehicle.vehicleLength * .5, vehicle.vehicleWidth * .5 + .1, i), this.extent(vehicle.x, vehicle.z, motionYaw,
      vehicle.vehicleLength * .5, vehicle.vehicleWidth * .5 + .1, i)) - this.width[i]!);
  }
  private extent(x: number, z: number, yaw: number, halfL: number, halfW: number, i: number): number {
    const y = this.yaw[i]!, delta = yaw - y;
    return Math.abs((x - this.x[i]!) * Math.cos(y) - (z - this.z[i]!) * Math.sin(y)) +
      halfW * Math.abs(Math.cos(delta)) + halfL * Math.abs(Math.sin(delta));
  }
  public contains(x: number, z: number, yaw: number, halfL: number, halfW: number, index: number): boolean {
    const i = Math.min(219, index);
    return this.extent(x, z, yaw, halfL, halfW, i) <= this.width[i]! + this.initialExcess + 1e-4;
  }
}
