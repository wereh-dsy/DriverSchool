import type { VehicleDynamics, VehicleSnapshot, VehicleRuntimeSnapshot } from '../vehicle/physics/VehicleDynamics';
import { createVehicleAcousticTelemetry, populateAcousticTelemetry, type VehicleAcousticTelemetry } from './AcousticTelemetry';
import { electricTargets, type ElectricClip } from './SampledElectricVoice';
import { getVehicleSoundMapping } from './VehicleSoundMapping';
import type { SoundBankResources } from './SoundBankResources';

interface TrafficEngineActor {
  readonly config?: { readonly vehicleId?: string };
  readonly snapshot: { readonly x: number; readonly z: number; readonly speed: number };
  readonly vehicle?: { readonly dynamics: {
    readonly engine?: { readonly isRunning: boolean; readonly currentRPM: number; readonly throttle: number;
      readonly config: { readonly cylinderCount: number } };
    readonly powertrain?: Pick<VehicleDynamics['powertrain'], 'vehicleOperational' | 'torqueSource'>;
    getSnapshot?: () => VehicleSnapshot | VehicleRuntimeSnapshot;
  } };
}
interface TrafficVoice { oscillator: OscillatorNode; gain: GainNode; pan: StereoPannerNode; filter: BiquadFilterNode }
interface Loop { source: AudioBufferSourceNode; gain: GainNode; clip: ElectricClip; release: () => void; end: number }
interface NearElectric {
  voice: TrafficVoice; sampled: GainNode; actor?: TrafficEngineActor; request: AbortController;
  loops: Map<string, Loop>; telemetry: VehicleAcousticTelemetry; sampledActive: boolean;
  retiring: Set<Loop>;
  phase: number; phaseTime: number; hz: number;
}
const frame = { roadRoughness: 0, cockpit: false, hasDriverAccess: false, doorOpen: 0, windowOpen: 0,
  cruiseActive: false, parkingDistance: null, drivetrainLashIntensity: 0 } as const;

/** Fixed two-near pool + one distant bed. Only selected near actors project full telemetry at 10 Hz. */
export class TrafficEngineAudio {
  private readonly voices: TrafficVoice[];
  private readonly electric: NearElectric[];
  private elapsed = .1;
  private muted = true;
  private nearbyElectric = 0;
  private nearbyCombustion = 0;
  private distantActors = 0;
  public constructor(private readonly context: AudioContext, output: AudioNode,
    private readonly resources?: SoundBankResources, private readonly electricBase?: string) {
    const voice = (distant: boolean, electric = false): TrafficVoice => {
      const oscillator = context.createOscillator(), gain = context.createGain();
      const pan = context.createStereoPanner(), filter = context.createBiquadFilter();
      oscillator.type = distant || electric ? 'sine' : 'triangle';
      filter.type = 'lowpass'; filter.frequency.value = distant ? 190 : electric ? 1800 : 620; filter.Q.value = .55;
      gain.gain.value = 0;
      oscillator.connect(gain).connect(filter).connect(pan).connect(output); oscillator.start();
      return { oscillator, gain, pan, filter };
    };
    this.voices = [voice(false), voice(false), voice(true)];
    this.electric = [0, 1].map(() => {
      const v = voice(false, true), sampled = context.createGain(); sampled.connect(v.filter);
      return { voice: v, sampled, request: new AbortController(), loops: new Map(), retiring: new Set<Loop>(), telemetry: createVehicleAcousticTelemetry(),
        sampledActive: false, phase: 0, phaseTime: context.currentTime, hz: 0 };
    });
  }
  public get diagnostics() {
    return { persistentSources: this.voices.length + this.electric.length, nearCapacity: this.electric.length,
      sampledSources: this.electric.reduce((sum, unit) => sum + unit.loops.size + unit.retiring.size, 0),
      sampledElectricActors: this.electric.filter(unit => unit.sampledActive).length,
      nearbyElectric: this.nearbyElectric, nearbyCombustion: this.nearbyCombustion, distantActors: this.distantActors };
  }
  public update(dt: number, now: number, actors: readonly TrafficEngineActor[],
    x: number, z: number, yaw: number, cabin: number): void {
    if (!actors.length) { this.mute(now); return; }
    this.elapsed += dt;
    if (this.elapsed < .1) return;
    this.elapsed %= .1; this.muted = false;
    let first: TrafficEngineActor | undefined, second: TrafficEngineActor | undefined;
    let firstDistance = 34 ** 2, secondDistance = firstDistance, distantWeight = 0, distantPitch = 0;
    this.nearbyElectric = this.nearbyCombustion = this.distantActors = 0;
    for (const actor of actors) {
      const d = actor.vehicle?.dynamics, engine = d?.engine;
      if (!engine?.isRunning && !d?.powertrain?.vehicleOperational) continue;
      const dx = actor.snapshot.x - x, dz = actor.snapshot.z - z, d2 = dx * dx + dz * dz;
      if (d2 < firstDistance) {
        second = first; secondDistance = firstDistance; first = actor; firstDistance = d2;
      } else if (d2 < secondDistance) { second = actor; secondDistance = d2; }
      if (d2 < 105 ** 2 && d2 > 24 ** 2) {
        const distance = Math.sqrt(d2);
        const pitch = engine?.isRunning ? engine.currentRPM * engine.config.cylinderCount / 240 :
          Math.abs(d?.powertrain?.torqueSource.shaftAngularVelocity ?? 0) / (2 * Math.PI);
        if (pitch < 1) continue;
        const weight = Math.max(0, Math.min(1, (distance - 24) / 15)) * (1 - distance / 105) ** 2;
        distantWeight += weight; distantPitch += weight * pitch; this.distantActors++;
      }
    }
    this.near(0, first, firstDistance, now, x, z, yaw, cabin);
    this.near(1, second, secondDistance, now, x, z, yaw, cabin);
    const bed = this.voices[2]!;
    bed.gain.gain.setTargetAtTime(Math.min(.0035, distantWeight * .002) * cabin, now, .15);
    if (distantWeight > 0) bed.oscillator.frequency.setTargetAtTime(Math.max(25, Math.min(180, distantPitch / distantWeight)), now, .12);
  }
  private near(index: number, actor: TrafficEngineActor | undefined, distanceSquared: number,
    now: number, x: number, z: number, yaw: number, cabin: number): void {
    const voice = this.voices[index]!, electric = this.electric[index]!, engine = actor?.vehicle?.dynamics.engine;
    if (electric.actor !== actor) { this.clear(electric); electric.actor = actor; }
    if (!actor) { voice.gain.gain.setTargetAtTime(0, now, .1); electric.voice.gain.gain.setTargetAtTime(0, now, .1); return; }
    const distance = Math.max(1, Math.sqrt(distanceSquared)), fade = Math.min(1, (34 - distance) / 10);
    const attenuation = cabin * fade / (1 + distance * .16);
    const right = (actor.snapshot.x - x) * Math.cos(yaw) - (actor.snapshot.z - z) * Math.sin(yaw);
    const pan = Math.max(-.85, Math.min(.85, right / distance));
    voice.pan.pan.setTargetAtTime(pan, now, .1); electric.voice.pan.pan.setTargetAtTime(pan, now, .1);
    voice.gain.gain.setTargetAtTime(engine?.isRunning ? attenuation * (.009 + .018 * engine.throttle) : 0, now, .1);
    if (engine?.isRunning) {
      this.nearbyCombustion++;
      voice.oscillator.frequency.setTargetAtTime(Math.max(20, Math.min(520, engine.currentRPM * engine.config.cylinderCount / 120)), now, .1);
    }
    const dynamics = actor.vehicle?.dynamics, mapping = actor.config?.vehicleId ? getVehicleSoundMapping(actor.config.vehicleId) : undefined;
    const snapshot = dynamics?.getSnapshot?.();
    if (!snapshot || !mapping?.motors.length) {
      electric.voice.gain.gain.setTargetAtTime(0, now, .1); electric.sampled.gain.setTargetAtTime(0, now, .1); return;
    }
    populateAcousticTelemetry(electric.telemetry, snapshot, dynamics?.engine as VehicleDynamics['engine'], frame);
    const t = electric.telemetry;
    let selected = mapping.motors[0]!, state = t.electricUnits.find(unit => unit.slot === selected.slot)!;
    for (const motor of mapping.motors) {
      const candidate = t.electricUnits.find(unit => unit.slot === motor.slot)!;
      if (candidate.present && (!state.present || Math.abs(candidate.mechanicalPower) > Math.abs(state.mechanicalPower))) { selected = motor; state = candidate; }
    }
    const enabled = state.present && t.vehicleOperational && state.connection !== 'disconnected' && state.rpm > 1;
    if (enabled) this.nearbyElectric++;
    const target = enabled ? electricTargets(selected, state).filter(item => item.clip.soundLayer === 'motor-body')
      .sort((a, b) => b.gain - a.gain)[0] : undefined;
    const at = now + .008;
    electric.phase += Math.max(0, at - electric.phaseTime) * electric.hz;
    electric.phaseTime = at; electric.hz = state.rpm / 60;
    for (const [key, loop] of electric.loops) if (loop.end && now >= loop.end) {
      this.stop(loop); electric.loops.delete(key);
    }
    let ready = false;
    if (target && this.resources && this.electricBase) {
      this.resources.load(this.electricBase, target.clip, (target.clip.frames + 128) / target.clip.sampleRate, electric.request.signal);
      const buffer = this.resources.get(this.resources.key(this.electricBase, target.clip));
      ready = Boolean(buffer);
      if (buffer && !electric.loops.has(target.clip.file) && electric.loops.size + electric.retiring.size < 2) {
        const source = this.context.createBufferSource(), gain = this.context.createGain(), clip = target.clip;
        source.buffer = buffer; source.loop = true; source.loopStart = clip.loopStart; source.loopEnd = clip.loopEnd;
        const seconds = (clip.loopEnd - clip.loopStart) / clip.cycleCount;
        source.playbackRate.value = Math.max(.001, state.rpm / 60 * seconds); gain.gain.value = 0;
        source.connect(gain).connect(electric.sampled);
        source.start(at, clip.loopStart + electric.phase % clip.cycleCount * seconds);
        electric.loops.set(clip.file, { source, gain, clip, release: this.resources.retain(buffer), end: 0 });
      }
      ready &&= electric.loops.has(target.clip.file);
    }
    const holding = enabled && Boolean(target) && electric.sampledActive &&
      !(target && this.electricBase && this.resources?.failed(this.resources.key(this.electricBase, target.clip)));
    for (const [key, loop] of electric.loops) {
      const keep = enabled && (ready ? key === target?.clip.file : holding && !loop.end);
      loop.source.playbackRate.setTargetAtTime(Math.max(.001, state.rpm / 60 * (loop.clip.loopEnd - loop.clip.loopStart) / loop.clip.cycleCount), at, .05);
      loop.gain.gain.setTargetAtTime(keep ? 1 : 0, at, .035);
      loop.end = keep ? 0 : loop.end || at + .15;
    }
    electric.sampledActive = ready || holding;
    electric.sampled.gain.setTargetAtTime(electric.sampledActive ? attenuation * .16 : 0, at, .05);
    const load = Math.min(1, Math.abs(state.torque) / Math.max(1, selected.config.maxDriveTorque));
    electric.voice.gain.gain.setTargetAtTime(enabled && !electric.sampledActive ? attenuation * (.003 + .012 * load) : 0, at, .05);
    electric.voice.oscillator.frequency.setTargetAtTime(Math.max(25, Math.min(1600, state.rpm / 60 * (selected.signature?.polePairs ?? 1))), at, .05);
  }
  private stop(loop: Loop, retiring?: Set<Loop>): void {
    loop.source.onended = () => {
      loop.source.buffer = null; loop.source.disconnect(); loop.gain.disconnect(); loop.release(); retiring?.delete(loop);
    };
    if (retiring) {
      retiring.add(loop);
      loop.gain.gain.setTargetAtTime(0, this.context.currentTime, .01);
      loop.source.stop(this.context.currentTime + .05);
    } else {
      loop.source.stop(); loop.source.disconnect(); loop.gain.disconnect();
    }
  }
  private clear(unit: NearElectric): void {
    unit.request.abort(); unit.request = new AbortController();
    for (const loop of unit.loops.values()) this.stop(loop, unit.retiring);
    unit.loops.clear(); unit.sampledActive = false;
    unit.phase = 0; unit.phaseTime = this.context.currentTime; unit.hz = 0;
  }
  public mute(now: number): void {
    if (this.muted) return;
    this.muted = true; this.elapsed = .1;
    for (const voice of this.voices) voice.gain.gain.setTargetAtTime(0, now, .08);
    for (const unit of this.electric) { this.clear(unit); unit.actor = undefined; unit.voice.gain.gain.setTargetAtTime(0, now, .08); }
  }
  public dispose(): void {
    for (const unit of this.electric) {
      this.clear(unit);
      for (const loop of unit.retiring) { loop.source.stop(); loop.source.disconnect(); loop.gain.disconnect(); }
      unit.sampled.disconnect();
    }
    for (const { oscillator, gain, pan, filter } of [...this.voices, ...this.electric.map(unit => unit.voice)]) {
      oscillator.stop(); oscillator.disconnect(); gain.disconnect(); pan.disconnect(); filter.disconnect();
    }
  }
}

