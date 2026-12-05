/** Manual driver action, not a powered roof. Fractions survive stops/reversals.
 * No meshes, timers, storage or per-step allocations. */
export interface ManualSoftTopConfig {
  cycleSeconds: number;
  maximumOperatingSpeed: number;
  maximumOpeningRain: number;
  openDragDelta: number;
  /** Conservative whole-body envelopes, metres; roof has no separate damage model. */
  closedHeight: number;
  stowedHeight: number;
  raisedClearanceHeight: number;
}
export class ManualSoftTop {
  public fraction = 0;
  public targetOpen = false;
  public paused = false;
  public constructor(public readonly config: ManualSoftTopConfig) {}
  public get moving(): boolean { return Math.abs(this.fraction - Number(this.targetOpen)) > 1e-6; }
  public get collisionHeight(): number {
    const f=this.fraction;
    return this.config.closedHeight+(this.config.stowedHeight-this.config.closedHeight)*f+
      (this.config.raisedClearanceHeight-this.config.closedHeight)*Math.sin(Math.PI*f);
  }
  public get latched(): boolean { return this.fraction === 0 && !this.targetOpen; }
  public toggle(speed: number, rain: number): 'accepted' | 'speed' | 'rain' {
    if (!Number.isFinite(speed) || Math.abs(speed) > this.config.maximumOperatingSpeed) return 'speed';
    if (!this.targetOpen && rain > this.config.maximumOpeningRain) return 'rain';
    this.targetOpen = !this.targetOpen;
    return 'accepted';
  }
  public update(dt: number, speed: number): void {
    this.paused = this.moving && Math.abs(speed) > this.config.maximumOperatingSpeed;
    if (this.paused || !Number.isFinite(dt) || dt <= 0) return;
    const step = dt / this.config.cycleSeconds;
    this.fraction = this.targetOpen ? Math.min(1, this.fraction + step) : Math.max(0, this.fraction - step);
  }
}
