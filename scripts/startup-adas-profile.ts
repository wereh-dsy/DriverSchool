import '../src/styles.css';
import '../src/ui/design/system.css';
import { StartupApplication } from '../src/game/startup/StartupApplication';
import { createNeutralVehicleInputState } from '../src/input/VehicleInputState';

// Development-only targeted measurements through the real game/Renderer Worker.
// No forced GC, reduced perception range, physics tuning or autoplay bypass.
const app = new StartupApplication(document.querySelector<HTMLElement>('#app')!);
app.ui.selectVehicle('bmw-530li-g38'); app.ui.selectMap('city-main');
const api: any = (window as any).startupAdasProfile = { ready: false, errors: [], stages: [] };
window.addEventListener('error', event => api.errors.push(event.message));
window.addEventListener('unhandledrejection', event => api.errors.push(String(event.reason)));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const percentile = (values: number[], p: number) => { const sorted = values.filter(Number.isFinite).sort((a,b) => a-b); return sorted[Math.min(sorted.length-1, Math.floor(sorted.length*p))] ?? null; };
try {
  await wait(1200); const loadingStart = performance.now(); app.ui.startDrive();
  while (app.ui.state.screen !== 'driving') {
    if (app.ui.state.loading.phase === 'error' || performance.now() - loadingStart > 180000) throw Error(app.ui.state.loading.message);
    await wait(50);
  }
  const game = (app as any).game;
  api.loadingMs = performance.now() - loadingStart;
  api.audioBeforeGesture = game.engineAudio.context?.state;
  const input = createNeutralVehicleInputState('normal', 0); input.brake = 1;
  let ignition = false, adas = false;
  let selector: 'D' | 'P' | undefined;
  game.input.consumeState = () => {
    input.engineStart = ignition; ignition = false;
    input.adasToggle = adas; adas = false;
    input.driveSelector = selector; selector = undefined;
    return input;
  };
  const sample = async (name: string, duration: number, command?: () => void) => {
    const start = performance.now(), main: number[] = [], raf: number[] = [], simulation: number[] = [], worker: number[] = [];
    const initial = game.engineAudio.getDiagnostics();
    const heapStart = (performance as any).memory?.usedJSHeapSize;
    const gpuStart = { ...game.renderer.state.info?.memory, programs: game.renderer.state.info?.programs };
    const initialPlanner = game.adas.status.performance.plannerUpdates, initialPerception = game.adas.status.performance.perceptionUpdates;
    command?.();
    while (performance.now() - start < duration) {
      await frame(); const row = game.runtime.performance.latest();
      if (row) { main.push(row.cpuMs); raf.push(row.rafMs); simulation.push(row.simulation); }
      const render = game.renderer.state.performance; if (render) worker.push(render.cpuMs);
    }
    const audio = game.engineAudio.getDiagnostics(), world = game.getVehicleHudInput(0, true);
    const packet = game.vehicleHud.buildWorldPacket(world);
    const result = { name, durationMs: performance.now()-start, frames: main.length,
      focused: document.hasFocus(), visibility: document.visibilityState, resolution: [innerWidth,innerHeight], dpr: devicePixelRatio,
      mainCpu: { p50: percentile(main,.5), p95: percentile(main,.95), max: Math.max(...main) },
      simulation: { p95: percentile(simulation,.95), max: Math.max(...simulation) },
      raf: { p50: percentile(raf,.5), p95: percentile(raf,.95), max: Math.max(...raf), over50: raf.filter(value=>value>50).length },
      rendererCpuSparse: { p95: percentile(worker,.95), max: Math.max(...worker) },
      heapStart, heapEnd: (performance as any).memory?.usedJSHeapSize, gpuStart, gpuEnd: { ...game.renderer.state.info?.memory, programs: game.renderer.state.info?.programs },
      audioNodes: [initial.persistentNodeCount, audio.persistentNodeCount], sources: [initial.continuousSourceCount,audio.continuousSourceCount],
      engineRunning: game.snapshot.engineRunning, ignitionPhase: game.snapshot.ignitionPhase, ignitionOn: game.ignitionOn,
      adas: { enabled: game.adas.isEnabled, state: game.adas.status.state, reason: game.adas.status.reason, planValid: game.adas.planner.snapshot.valid,
        plannerUpdates: game.adas.status.performance.plannerUpdates-initialPlanner, perceptionUpdates: game.adas.status.performance.perceptionUpdates-initialPerception },
      hud: { world: packet.visible, annotations: packet.extraTargets?.length??0, windshield: packet.windshieldHud?.visible } };
    api.stages.push(result); return result;
  };
  api.run = async () => {
    await game.engineAudio.resume(true);
    if (game.snapshot.vehicleOperational) { ignition=true; await wait(1800); }
    await sample('cold-start', 3000, () => { ignition=true; });
    await sample('shutdown', 1800, () => { ignition=true; });
    await sample('restart', 3000, () => { ignition=true; });
    // Keep the stationary ADAS measurement in drive-ready state; automatic
    // stop/restart is covered separately by the powertrain/audio regressions.
    game.dynamics.setStartStopEnabled(false);
    selector='D'; await wait(1200);
    if (game.snapshot.parkingBrake.state !== 'RELEASED') throw Error('Profile setup: parking brake did not release through input');
    await sample('adas-off', 5000);
    await sample('adas-first-enable', 5000, () => { adas=true; });
    if (!game.adas.planner.snapshot.valid || game.adas.status.performance.perceptionUpdates===0) throw Error('Profile did not exercise active ADAS planning/perception');
    await sample('adas-disable', 2500, () => { adas=true; });
    await sample('adas-reenable', 3000, () => { adas=true; });
    await sample('adas-sustained', 20000);
    return { loadingMs: api.loadingMs, audioBeforeGesture: api.audioBeforeGesture, stages: api.stages, errors: api.errors,
      runtime: 'actual StartupApplication, 120 Hz physical stepping and independent Renderer Worker; stationary service-brake hold; no forced GC',
      conditions: { vehicle: 'bmw-530li-g38', map: 'city-main regional', weather: game.environment.weather, time: game.environment.time, quality: 'default', route: 'spawn, D, service brake held; Start/Stop disabled for this measurement', presentation: 'RAF is not compositor presentation; sparse Worker spans are not CPU utilization' } };
  };
  api.ready = true;
} catch (error) { api.errors.push(String(error)); }
