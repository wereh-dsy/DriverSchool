import type { LabBackend } from './Backend';
import { LabTimelineScheduler, type LabTimeline, type LabInput } from './Timeline';

/** Audio-context clock is authoritative. Caller pumps independently from the UI. */
export class LabTransport {
  public playing = false;
  public loop = false;
  public speed = 1;
  public warning = '';
  public latest: Readonly<LabInput> | null = null;
  private scheduler: LabTimelineScheduler;
  private anchorClock = 0;
  private anchorTime = 0;
  private lastClock = 0;
  public constructor(public timeline: LabTimeline, private readonly backends: readonly LabBackend[]) {
    if (!backends.length) throw new Error('At least one audio backend is required.');
    this.scheduler = this.createScheduler();
  }
  public get time(): number { return this.scheduler.time; }
  private createScheduler(): LabTimelineScheduler {
    return new LabTimelineScheduler(this.timeline, [...this.backends, { update: input => { this.latest = input; } }]);
  }
  public load(timeline: LabTimeline, resetBackend = true): void {
    this.timeline = timeline;
    this.scheduler = this.createScheduler();
    if (resetBackend) for (const backend of this.backends) backend.reset();
    this.scheduler.reset(); this.anchor();
  }
  public reset(): void { this.load(this.timeline); }
  private anchor(): void {
    this.anchorClock = this.lastClock = this.backends[0]!.currentTime;
    this.anchorTime = this.time;
  }
  public async play(restart = false): Promise<void> {
    // Invoke all starts synchronously within the user's gesture before awaiting.
    await Promise.all(this.backends.map(backend => backend.start()));
    if (restart || this.time >= this.timeline.duration) this.reset();
    else if (!this.latest) this.scheduler.reset();
    this.anchor(); this.warning = ''; this.playing = true;
  }
  public async pause(): Promise<void> {
    if (this.playing) this.tick();
    this.playing = false;
    await Promise.all(this.backends.map(backend => backend.pause()));
  }
  public setSpeed(speed: number): void {
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) throw new Error('播放速度必须为 0.25–4。');
    if (this.playing) this.tick();
    this.speed = speed; this.anchor();
  }
  public tick(): void {
    if (!this.playing) return;
    const clock = this.backends[0]!.currentTime;
    // Never replay a burst of stale ignition/shift events after a long main-thread stall.
    if (clock - this.lastClock > 0.25) {
      this.warning = '控制线程延迟超过 250 ms，已暂停；请 Resume 或 Reset。';
      this.playing = false;
      for (const backend of this.backends) void backend.pause();
      return;
    }
    this.lastClock = clock;
    const target = this.anchorTime + (clock - this.anchorClock) * this.speed;
    this.scheduler.advance(target);
    if (target >= this.timeline.duration) {
      if (this.loop) {
        const remainder = target - this.timeline.duration;
        this.reset(); this.scheduler.advance(remainder);
        this.anchor();
      } else {
        this.playing = false;
        for (const backend of this.backends) void backend.pause();
      }
    }
  }
  public async dispose(): Promise<void> {
    this.playing = false;
    await Promise.all(this.backends.map(backend => backend.dispose()));
  }
}
