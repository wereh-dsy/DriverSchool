import { createPreset, presetNames } from './Presets';
import { LabTimelineScheduler, parseTimeline, sampleTimeline, type LabInput, type LabTimeline } from './Timeline';
import { labConfiguration, labVehicle } from './V2Backend';
import { LabTransport } from './Transport';
import type { LabBackend } from './Backend';
import { PowertrainEventController } from '../../src/audio/PowertrainEventController';
import { createAcousticMixState, evaluateVehicleAcoustics } from '../../src/audio/VehicleAcousticModel';

export async function runLabSelftest(): Promise<{ assertions: number; presets: number; frames: number }> {
  let assertions = 0, frames = 0;
  const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  const assert = (value: boolean, message: string) => { assertions++; if (!value) throw new Error(message); };
  const preset = (name: typeof presetNames[number]) => createPreset(name, labConfiguration, labVehicle.acousticProfile.engine!.idleRPM, labVehicle.acousticProfile.engine!.redlineRPM);
  const record = (timeline: LabTimeline, chunk: number) => {
    const output: string[] = [], second: string[] = [], events: string[] = [];
    const controller = new PowertrainEventController(), mix = createAcousticMixState();
    const scheduler = new LabTimelineScheduler(timeline, [{ update(input) {
      output.push(JSON.stringify(input)); frames++;
      const count = controller.update(input.dt, labVehicle.acousticProfile, input.telemetry);
      for (let i = 0; i < count; i++) events.push(controller.getEvent(i).type);
      evaluateVehicleAcoustics(mix, labVehicle.acousticProfile, input.telemetry, input.dt);
      assert(Number.isFinite(mix.exhaustPrimaryGain), `${timeline.name}: finite V2 output`);
    } }, { update(input) { second.push(JSON.stringify(input)); } }]);
    scheduler.reset();
    for (let t = chunk; t < timeline.duration; t += chunk) scheduler.advance(t);
    scheduler.advance(timeline.duration);
    assert(JSON.stringify(output) === JSON.stringify(second), 'every sink receives identical timestamps, telemetry and keyframe events');
    return { output, events };
  };
  for (const name of presetNames) {
    const timeline = preset(name), imported = parseTimeline(JSON.stringify(timeline), labConfiguration);
    assert(canonical(timeline) === canonical(imported), `${name}: JSON roundtrip`);
    const first = record(timeline, 0.013), repeat = record(imported, 0.071);
    assert(JSON.stringify(first) === JSON.stringify(repeat), `${name}: input and V2 events independent of pump jitter`);
    if (name === 'Startup') assert(first.events.includes('ICE_STARTER') && first.events.includes('ICE_IGNITION') && first.events.includes('ICE_IDLE_STABILIZED'), 'startup stages execute');
    if (name === 'Shutdown') assert(first.events.includes('ICE_SHUTDOWN') && first.events.includes('ICE_MECHANICAL_DECAY'), 'shutdown stages execute');
    if (name === 'Gear Shift') assert(first.events.includes('SHIFT_UPSHIFT'), 'gear-shift event executes');
  }
  const load = preset('Load Step'), a = { ...load.keyframes[0]!.state }, b = { ...a };
  sampleTimeline(load, 1, a); sampleTimeline(load, 3, b);
  assert(a.rpm === b.rpm && a.throttle === b.throttle && a.engineLoad !== b.engineLoad, 'load changes independently at fixed RPM/throttle');
  const shift = preset('Gear Shift'); sampleTimeline(shift, 2.499, a); sampleTimeline(shift, 2.5, b);
  assert(a.gearNumber === 2 && b.gearNumber === 3, 'gear is discrete at exact event time');
  const mutations: Array<(t: LabTimeline) => void> = [
    t => { t.version = 2 as 1; }, t => { t.configuration.fingerprint = 'wrong'; },
    t => { t.keyframes[1]!.time = 0; }, t => { t.keyframes[0]!.state.engineLoad = 2; },
    t => { t.keyframes[0]!.state.rpm = Infinity; }, t => { t.keyframes[0]!.state.engineRunning = 'true' as unknown as boolean; },
    t => { t.keyframes[0]!.state.gearNumber = 1.5; }, t => { t.keyframes = []; }, t => { t.duration = -1; },
  ];
  for (const mutate of mutations) {
    const timeline = JSON.parse(JSON.stringify(load)) as LabTimeline; mutate(timeline);
    let rejected = false; try { parseTimeline(JSON.stringify(timeline), labConfiguration); } catch { rejected = true; }
    assert(rejected, 'invalid import rejected');
  }
  const extra = JSON.parse(JSON.stringify(load)); extra.keyframes[0].state.hasCombustion = false;
  assert(!('hasCombustion' in parseTimeline(JSON.stringify(extra), labConfiguration).keyframes[0]!.state), 'import strips unrelated telemetry');
  // Clock-controlled test doubles exist only in this test, never as silent product backends.
  class ClockBackend implements LabBackend {
    currentTime = 0; active = false; resets = 0; disposed = false; inputs: string[] = [];
    prepare() {} async start() { this.active = true; } async pause() { this.active = false; }
    reset() { this.resets++; } async dispose() { this.disposed = true; }
    update(input: LabInput) { this.inputs.push(JSON.stringify(input)); }
  }
  const first = new ClockBackend(), second = new ClockBackend();
  const transport = new LabTransport(load, [first, second]);
  await transport.play(true);
  for (let i = 0; i < 100; i++) { first.currentTime += 0.01; transport.tick(); }
  assert(Math.abs(transport.time - 1) < 0.01, 'transport follows audio clock');
  await transport.pause(); const paused = transport.time; transport.tick();
  assert(transport.time === paused && !first.active, 'pause freezes clock/output');
  await transport.play(); transport.setSpeed(2);
  for (let i = 0; i < 50; i++) { first.currentTime += 0.01; transport.tick(); }
  assert(Math.abs(transport.time - 2) < 0.02, 'resume and playback speed');
  transport.loop = true;
  for (let i = 0; i < 310; i++) { first.currentTime += 0.01; transport.tick(); }
  assert(transport.playing && transport.time < load.duration && first.resets > 1, 'loop resets backend and timeline');
  assert(JSON.stringify(first.inputs) === JSON.stringify(second.inputs), 'transport broadcasts identical inputs to multiple backends');
  first.currentTime += 1; transport.tick();
  assert(!transport.playing && !first.active && Boolean(transport.warning), 'stall pauses instead of replaying stale events');
  transport.reset(); assert(transport.time === 0, 'reset returns to zero');
  await transport.dispose(); assert(first.disposed && second.disposed, 'dispose reaches every backend');
  return { assertions, presets: presetNames.length, frames };
}
