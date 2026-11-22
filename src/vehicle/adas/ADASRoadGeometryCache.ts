import type { RuntimeCoordinator } from '../../game/runtime/RuntimeCoordinator';
import type { RoadNetworkData, RoadPoint } from '../../world/navigation/RoadNetwork';
import { ADAS_GEOMETRY_PROTOCOL, compileADASRoadGeometry, packADASRoadPoints } from './ADASRoadGeometry';

/** Map-lifetime geometry only; no asynchronous control decisions or stale vehicle poses.
 * Loading uses the existing Coordinator budget and a bounded one-request Worker mailbox. */
export class ADASRoadGeometryCache {
  private values = new WeakMap<readonly RoadPoint[], Float64Array>();
  private network?: RoadNetworkData;
  private version = 0;
  private worker?: Worker;
  private cancelPending?: () => void;

  get(points: readonly RoadPoint[]): Float64Array {
    let data = this.values.get(points);
    if (!data) { data = compileADASRoadGeometry(packADASRoadPoints(points)); this.values.set(points, data); }
    return data;
  }

  async prepare(network: RoadNetworkData | undefined, runtime: RuntimeCoordinator): Promise<void> {
    if (network === this.network) return;
    this.dispose();
    this.network = network;
    this.values = new WeakMap();
    if (!network) return;
    const version = this.version;
    const alive = () => version === this.version;
    // A CSP/Worker-unavailable host still prepares in loading, never on ADAS activation.
    try { if (typeof Worker !== 'undefined') this.worker = new Worker(new URL('./ADASRoadGeometry.worker.ts', import.meta.url), { type: 'module' }); }
    catch { /* Use budgeted synchronous compilation. */ }
    const worker = this.worker;
    try {
      for (let index = 0; index < network.segments.length && alive(); index += 32) {
        const roads = network.segments.slice(index, index + 32);
        let xz!: Float64Array[];
        await runtime.atomic('ADAS road snapshot', () => 'visible', alive, () => true, () => { xz = roads.map(road => packADASRoadPoints(road.centerline)); });
        if (!alive()) return;
        let geometry: Float64Array[] | undefined;
        if (worker && this.worker === worker) {
          geometry = await new Promise<Float64Array[] | undefined>(resolve => {
            const finish = (data?: Float64Array[]) => { clearTimeout(timeout); this.cancelPending = undefined; resolve(data); };
            this.cancelPending = () => finish();
            const timeout = setTimeout(() => { worker.terminate(); this.worker = undefined; finish(); }, 5000);
            worker.onmessage = ({ data }) => {
              if (alive() && data.protocol === ADAS_GEOMETRY_PROTOCOL && data.version === version && data.index === index &&
                  Array.isArray(data.geometry) && data.geometry.length === roads.length &&
                  data.geometry.every((value: unknown, i: number) => value instanceof Float64Array && value.length === roads[i]!.centerline.length * 3)) finish(data.geometry);
            };
            worker.onerror = event => { event.preventDefault(); worker.terminate(); this.worker = undefined; finish(); };
            worker.postMessage({ protocol: ADAS_GEOMETRY_PROTOCOL, version, index, xz }, xz.map(value => value.buffer));
          });
        }
        if (!alive()) return;
        if (!geometry) await runtime.atomic('ADAS road compilation', () => 'visible', alive, () => true, () => { geometry = roads.map(road => compileADASRoadGeometry(packADASRoadPoints(road.centerline))); });
        if (geometry && alive()) for (let i = 0; i < roads.length; i++) this.values.set(roads[i]!.centerline, geometry[i]!);
      }
    } finally { worker?.terminate(); if (this.worker === worker) this.worker = undefined; }
  }

  dispose(): void { this.version++; this.worker?.terminate(); this.worker = undefined; this.cancelPending?.(); this.cancelPending = undefined; this.network = undefined; }
}
