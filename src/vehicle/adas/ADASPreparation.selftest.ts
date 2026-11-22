import type { RuntimeCoordinator } from '../../game/runtime/RuntimeCoordinator';
import { RoutePlanner } from '../../world/navigation/RoutePlanner';
import type { RoadNetworkData, RoadSegmentData } from '../../world/navigation/RoadNetwork';
import { createVehiclePhysicsConfig } from '../VehicleCatalog';
import { ADASRoadGeometryCache } from './ADASRoadGeometryCache';
import { ADAS_GEOMETRY_PROTOCOL, compileADASRoadGeometry, packADASRoadPoints } from './ADASRoadGeometry';
import { RouteLanePlanner } from './RouteLanePlanner';
import { DEFAULT_ADAS_CONFIG, type ADASVehicleState, type ADASWorldContext } from './ADASTypes';
import { synthesizeIgnitionCombustion } from '../../audio/IgnitionCombustionTexture';

export async function runADASPreparationSelfTest() {
  let assertions = 0;
  const check = (ok: boolean, message: string) => { assertions++; if (!ok) throw Error(`ADAS preparation: ${message}`); };
  const road = (id: string, x: number, y = 0): RoadSegmentData => ({ id, width: 14, length: 300, laneCountPerDirection: 2, laneWidth: 3.5,
    travelDirection: 'two-way', roadType: 'urban', markingsAvailable: true, centerline: [{ x, y, z: 0 }, { x, y, z: -150 }, { x, y, z: -300 }] });
  const roads = [road('tie-first', 0), road('tie-second', 0), road('overpass', 0, 9), road('distant-parallel', 600)];
  for (let i = 0; i < 800; i++) roads.push(road(`far-${i}`, 2000 + i * 600));
  const network: RoadNetworkData = { mapId: 'runtime-preparation-test', bounds: { minimumX: -500, maximumX: 500000, minimumZ: -500, maximumZ: 500 }, segments: roads,
    intersections: [{ id: 'overpass-junction', center: { x: 0, y: 9, z: -150 }, halfExtentX: 20, halfExtentZ: 20, arms: [] }], routing: { connections: [], places: [] } };
  const index = new RoutePlanner(network);
  const candidates: RoadSegmentData[] = [];
  index.collectRoadCandidates(0, -100, 64, candidates);
  check(candidates.length === 3 && candidates[0] === roads[0], 'broadphase must eliminate distant roads and retain authored tie order / stacked roads');
  check(index.intersectionCandidates(0, -150).length === 1 && index.intersectionCandidates(5000, 0).length === 0, 'junction broadphase');

  const config = createVehiclePhysicsConfig('bmw-530li-g38');
  const vehicle: ADASVehicleState = { x: 0, y: 0, z: -100, yaw: 0, speed: 12, lateralVelocity: 0, yawRate: 0, acceleration: 0,
    steeringAngle: 0, steeringWheelAngle: 0, throttle: 0, brake: 0, wheelBase: config.wheelBase, vehicleWidth: 1.9, vehicleLength: 5,
    steeringConfig: config.steering, vehicleOperational: true, driveAvailable: true, forwardGear: true, parkingBrakeActive: false, autoHoldHolding: false, suspended: false };
  const world: ADASWorldContext = { navigationState: null, roadNetwork: network, nearbyNetwork: undefined, trafficSignals: undefined, simulationTime: 0 };
  const full = new RouteLanePlanner(), indexed = new RouteLanePlanner();
  // Include far-outside-map, reverse, bridge heights and equal-score roads. A
  // fixed local radius would change behavior here; bounded scoring must not.
  for (const [x, y, z, yaw] of [[0, 0, -100, 0], [0, 9, -100, 0], [600, 0, -230, 0], [12000, 0, -100, Math.PI], [1000000, 0, -150, 0], [-200, 0, 100, 0]]) {
    Object.assign(vehicle, { x, y, z, yaw });
    full.reset(); indexed.reset();
    world.navigationPlanner = undefined;
    const a = full.update(.1, vehicle, world, DEFAULT_ADAS_CONFIG, null, false);
    world.navigationPlanner = index;
    const b = indexed.update(.1, vehicle, world, DEFAULT_ADAS_CONFIG, null, false);
    check(a.valid === b.valid && a.currentRoadId === b.currentRoadId && a.currentLaneIndex === b.currentLaneIndex && a.sampleCount === b.sampleCount,
      `indexed road selection differs at ${x}/${y}/${z}`);
    for (let i = 0; i < a.sampleCount; i++) check(Math.abs(a.samples[i]!.x - b.samples[i]!.x) < 1e-8 && Math.abs(a.samples[i]!.z - b.samples[i]!.z) < 1e-8,
      'indexed trajectory must equal exhaustive trajectory');
  }

  const budget = { atomic: async (_label: string, _priority: unknown, valid: () => boolean, _ready: unknown, work: () => void) => { if (valid()) work(); } } as unknown as RuntimeCoordinator;
  const savedWorker = globalThis.Worker;
  let workerMessages = 0, terminations = 0;
  class TestWorker {
    onmessage?: (event: MessageEvent) => void;
    onerror?: (event: ErrorEvent) => void;
    postMessage(data: { protocol: number; version: number; index: number; xz: Float64Array[] }) {
      workerMessages++;
      const geometry = data.xz.map(compileADASRoadGeometry);
      queueMicrotask(() => {
        this.onmessage?.({ data: { ...data, version: data.version - 1, geometry: [] } } as MessageEvent);
        this.onmessage?.({ data: { protocol: ADAS_GEOMETRY_PROTOCOL, version: data.version, index: data.index, geometry } } as MessageEvent);
      });
    }
    terminate() { terminations++; }
  }
  try {
    globalThis.Worker = TestWorker as unknown as typeof Worker;
    const cache = new ADASRoadGeometryCache();
    await cache.prepare(network, budget);
    const messages = workerMessages, first = cache.get(roads[0]!.centerline);
    await cache.prepare(network, budget);
    check(cache.get(roads[0]!.centerline) === first && workerMessages === messages, 're-enabling must retain immutable prepared geometry');
    const expected = compileADASRoadGeometry(packADASRoadPoints(roads[0]!.centerline));
    check(first.every((value, i) => value === expected[i]), 'worker result equals synchronous geometry; stale version is ignored');
    const pending = cache.prepare({ ...network, mapId: 'replacement' }, budget);
    cache.dispose(); await pending;
    check(terminations > 0, 'map cancellation must terminate preparation worker and resolve pending work');
    globalThis.Worker = undefined as unknown as typeof Worker;
    const fallback = new ADASRoadGeometryCache(); await fallback.prepare(network, budget);
    check(fallback.get(roads[0]!.centerline).every((value, i) => value === expected[i]), 'Worker-unavailable fallback must preserve geometry');
    fallback.dispose();
  } finally { if (savedWorker === undefined) delete (globalThis as Record<string, unknown>).Worker; else globalThis.Worker = savedWorker; full.dispose(); indexed.dispose(); }
  const texture = synthesizeIgnitionCombustion(48000, .35, 24, 65, 30);
  let energy = 0, peak = 0; for (const value of texture) { energy += value * value; peak = Math.max(peak, Math.abs(value)); }
  check(energy > 10 && peak < 1.2 && texture.every(Number.isFinite), 'prepared ignition texture must have bounded, finite combustion energy');
  return { passed: true, assertions, broadphaseRoads: candidates.length, totalRoads: roads.length, workerMessages };
}
