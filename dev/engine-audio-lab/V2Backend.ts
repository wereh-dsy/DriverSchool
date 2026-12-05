import type { LabBackend } from './Backend';
import { EngineAudio } from '../../src/audio/EngineAudio';
import { getVehicleDescriptor } from '../../src/vehicle/VehicleCatalog';
import { configurationFingerprint, LAB_VEHICLE_ID, type LabInput } from './Timeline';

export const labVehicle = getVehicleDescriptor(LAB_VEHICLE_ID);
export const labConfiguration = {
  descriptorVersion: labVehicle.version,
  acousticProfileId: labVehicle.acousticProfile.vehicleId,
  fingerprint: configurationFingerprint({ physics: labVehicle.physicsConfig, audio: labVehicle.audioProfile, acoustic: labVehicle.acousticProfile }),
};
/** Owns a context, output tap and EngineAudio. No driving runtime or physics instance. */
export class V2LabBackend implements LabBackend {
  private context: AudioContext | null = null;
  public analyser: AnalyserNode | null = null;
  private enabled = false;
  private disposed = false;
  private closing: Promise<void> = Promise.resolve();
  public readonly events: Array<{ time: number; type: string }> = [];
  private inputTime = 0;
  public readonly engine: EngineAudio;
  public constructor() {
    this.engine = new EngineAudio(() => {
      const context = new AudioContext({ latencyHint: 'interactive' });
      this.context = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.75;
      analyser.minDecibels = -100; analyser.maxDecibels = -10;
      analyser.connect(context.destination);
      this.analyser = analyser;
      // Public contextFactory seam redirects only this instance's destination.
      // Native methods retain the real context receiver; production graph is untouched.
      return new Proxy(context, { get: (target, key) => {
        if (key === 'destination') return analyser;
        if (key === 'resume') return () => this.enabled && !this.disposed ? target.resume() : Promise.resolve();
        if (key === 'close') return () => (this.closing = target.close());
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
    });
    this.engine.setEventObserver(type => {
      if (this.events.length === 80) this.events.shift();
      this.events.push({ time: this.inputTime, type });
    });
    this.reset();
  }
  public get currentTime(): number { return this.context?.currentTime ?? 0; }
  public get state(): string { return this.disposed ? 'disposed' : this.context?.state ?? 'inactive'; }
  public prepare(): void {
    if (this.disposed) throw new Error('实验室音频已释放，请重新打开页面。');
    this.engine.prepare();
  }
  public async start(): Promise<void> {
    this.enabled = true;
    this.prepare();
    const started = this.engine.start();
    // start() uses the background retry throttle. An explicit lab Play/Resume
    // is a user gesture and must also take the existing trusted-gesture path.
    await this.engine.resume(true);
    await started;
    if (this.context?.state !== 'running') throw new Error('音频未激活，请点击 Play / Resume。');
  }
  public async pause(): Promise<void> {
    this.enabled = false;
    if (this.context?.state === 'running') await this.context.suspend();
  }
  public reset(): void {
    this.events.length = 0;
    this.engine.configure(labVehicle.audioProfile, labVehicle.acousticProfile);
  }
  public update(input: Readonly<LabInput>): void {
    this.inputTime = input.time;
    this.engine.updateAcoustic(input.telemetry, input.dt);
  }
  public async dispose(): Promise<void> {
    if (this.disposed) return this.closing;
    this.disposed = true; this.enabled = false;
    this.engine.setEventObserver(null);
    this.engine.dispose();
    this.analyser?.disconnect(); this.analyser = null;
    await this.closing;
    this.context = null;
  }
}
