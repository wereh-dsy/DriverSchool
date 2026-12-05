import { createVehicleAcousticTelemetry, type VehicleAcousticTelemetry, type IgnitionPhaseTelemetry } from '../../src/audio/AcousticTelemetry';

export const LAB_VEHICLE_ID = 'mazda-mx5-club-softtop-2026' as const;
export interface LabState {
  rpm: number; throttle: number; engineLoad: number; boostPressureBar: number;
  gearNumber: number; targetGearNumber: number; vehicleSpeed: number; acceleration: number;
  engineRunning: boolean; ignitionPhase: IgnitionPhaseTelemetry;
  shiftInProgress: boolean; shiftProgress: number; cockpit: boolean;
}
export interface LabKeyframe { time: number; state: LabState }
export interface LabTimeline {
  version: 1; vehicleId: typeof LAB_VEHICLE_ID;
  configuration: { descriptorVersion: number; acousticProfileId: string; fingerprint: string };
  name: string; duration: number; keyframes: LabKeyframe[];
}
export const numericFields = ['rpm', 'throttle', 'engineLoad', 'boostPressureBar', 'vehicleSpeed', 'acceleration', 'shiftProgress'] as const;
const discreteFields = ['gearNumber', 'targetGearNumber', 'engineRunning', 'ignitionPhase', 'shiftInProgress', 'cockpit'] as const;
export const ignitionPhases = ['OFF', 'CRANKING', 'CATCH', 'RUNNING', 'STOPPING'] as const;

export function configurationFingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function sampleTimeline(timeline: LabTimeline, time: number, out: LabState): void {
  const frames = timeline.keyframes;
  let index = 0;
  while (index + 1 < frames.length && frames[index + 1]!.time <= time) index++;
  const a = frames[index]!, b = frames[Math.min(index + 1, frames.length - 1)]!;
  const blend = Math.max(0, Math.min(1, (time - a.time) / Math.max(1e-9, b.time - a.time)));
  for (const key of numericFields) out[key] = a.state[key] + (b.state[key] - a.state[key]) * blend;
  for (const key of discreteFields) Object.assign(out, { [key]: a.state[key] });
}

export function writeTelemetry(state: Readonly<LabState>, out: VehicleAcousticTelemetry): void {
  Object.assign(out, state);
  out.hasCombustion = true;
  out.vehicleOperational = state.ignitionPhase !== 'OFF';
  out.driveAvailable = state.engineRunning;
  out.driving = state.gearNumber !== 0;
  out.selectedMode = state.gearNumber === 0 ? 'N' : state.gearNumber < 0 ? 'R' : 'D';
  out.clutchEngagement = 1;
  out.sequencedIgnition = true;
}

/** Only the small lab schema is accepted; imported game state never reaches audio. */
export function parseTimeline(text: string, expected: LabTimeline['configuration']): LabTimeline {
  if (text.length > 1_000_000) throw new Error('时间线文件超过 1 MB。');
  const data = JSON.parse(text) as LabTimeline;
  if (!data || data.version !== 1 || data.vehicleId !== LAB_VEHICLE_ID ||
    !data.configuration || data.configuration.descriptorVersion !== expected.descriptorVersion ||
    data.configuration.acousticProfileId !== expected.acousticProfileId ||
    data.configuration.fingerprint !== expected.fingerprint) throw new Error('车型、配置指纹或时间线版本不匹配。');
  if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 100 ||
    !Number.isFinite(data.duration) || data.duration <= 0 || data.duration > 600 ||
    !Array.isArray(data.keyframes) || data.keyframes.length < 2 || data.keyframes.length > 2000) throw new Error('时间线名称、长度或关键帧数量无效。');
  let last = -1;
  const frames: LabKeyframe[] = [];
  for (const frame of data.keyframes) {
    if (!frame || !Number.isFinite(frame.time) || frame.time <= last || frame.time < 0 || frame.time > data.duration || !frame.state) throw new Error('关键帧时间必须严格递增。');
    const s = frame.state;
    const limits: Record<typeof numericFields[number], readonly [number, number]> = {
      rpm: [0, 12000], throttle: [0, 1], engineLoad: [0, 1], boostPressureBar: [0, 5],
      vehicleSpeed: [0, 150], acceleration: [-30, 30], shiftProgress: [0, 1],
    };
    for (const key of numericFields) {
      const [min, max] = limits[key];
      if (!Number.isFinite(s[key]) || s[key] < min || s[key] > max) throw new Error(`无效参数：${key}`);
    }
    for (const key of ['gearNumber', 'targetGearNumber'] as const) if (!Number.isInteger(s[key]) || s[key] < -1 || s[key] > 6) throw new Error('挡位无效。');
    for (const key of ['engineRunning', 'shiftInProgress', 'cockpit'] as const) if (typeof s[key] !== 'boolean') throw new Error(`无效开关：${key}`);
    if (!ignitionPhases.includes(s.ignitionPhase)) throw new Error('启动阶段无效。');
    // Whitelist fields so an imported object cannot overwrite unrelated telemetry.
    const state = {} as LabState;
    for (const key of [...numericFields, ...discreteFields]) Object.assign(state, { [key]: s[key] });
    frames.push({ time: frame.time, state }); last = frame.time;
  }
  if (frames[0]!.time !== 0 || last !== data.duration) throw new Error('时间线必须从 0 开始并以 duration 结束。');
  return { version: 1, vehicleId: LAB_VEHICLE_ID, configuration: { ...expected }, name: data.name, duration: data.duration, keyframes: frames };
}

export interface LabInput {
  readonly time: number; readonly dt: number; readonly keyframe: boolean;
  readonly telemetry: Readonly<VehicleAcousticTelemetry>;
}
export interface LabInputSink { update(input: Readonly<LabInput>): void }

/** Fixed control grid merged with exact keyframe times; UI animation never drives this. */
export class LabTimelineScheduler {
  public time = 0;
  private nextTick = 1;
  private nextFrame = 1;
  private readonly state: LabState;
  private readonly telemetry = createVehicleAcousticTelemetry();
  public constructor(public readonly timeline: LabTimeline, private readonly sinks: readonly LabInputSink[]) {
    this.state = { ...timeline.keyframes[0]!.state };
  }
  public reset(): void {
    this.time = 0; this.nextTick = 1; this.nextFrame = 1;
    this.publish(0, 1 / 120, true);
  }
  public advance(target: number): void {
    target = Math.min(this.timeline.duration, Math.max(this.time, target));
    while (true) {
      const frameTime = this.timeline.keyframes[this.nextFrame]?.time ?? Infinity;
      const tickTime = this.nextTick / 120;
      const next = Math.min(frameTime, tickTime, this.timeline.duration);
      if (next > target + 1e-9 || next <= this.time) break;
      const keyframe = Math.abs(next - frameTime) < 1e-9;
      this.publish(next, next - this.time, keyframe);
      this.time = next;
      if (keyframe) this.nextFrame++;
      if (Math.abs(next - tickTime) < 1e-9) this.nextTick++;
      if (next === this.timeline.duration) break;
    }
  }
  private publish(time: number, dt: number, keyframe: boolean): void {
    sampleTimeline(this.timeline, time, this.state);
    writeTelemetry(this.state, this.telemetry);
    const input: LabInput = { time, dt, keyframe, telemetry: this.telemetry };
    // Sinks consume synchronously and must copy data if retaining it asynchronously.
    for (const sink of this.sinks) sink.update(input);
  }
}
