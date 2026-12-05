import type { ElectricMachineAcousticSignature } from './VehicleAcousticProfile';
import { evaluateElectricMachine, type MachineEvalScratch } from './VehicleAcousticModel';

/** Per-unit fallback reuses the existing V2 machine evaluation, including regen coloration. */
export class ProceduralElectricUnit {
  private readonly channels: Array<{ source: OscillatorNode; gain: GainNode }>;
  private readonly filter: BiquadFilterNode;
  private readonly mix: MachineEvalScratch = { active: false, emHz: 120, harmonicHz: 240, emGain: 0,
    harmonicGain: 0, inverterHz: 2400, inverterQ: 2, inverterGain: 0, gearHz: 500, gearGain: 0 };
  public constructor(context: AudioContext, output: AudioNode, private readonly signature?: ElectricMachineAcousticSignature) {
    this.filter = context.createBiquadFilter(); this.filter.type = 'bandpass'; this.filter.connect(output);
    this.channels = Array.from({ length: signature ? 4 : 1 }, (_, index) => {
      const source = context.createOscillator(), gain = context.createGain();
      source.type = index === 0 ? signature?.wave ?? 'sine' : 'sine'; gain.gain.value = 0;
      source.connect(gain).connect(index === 2 ? this.filter : output); source.start(); return { source, gain };
    });
  }
  public update(rpm: number, torque: number, maxTorque: number, regen: boolean, motorPerspective: number, inverterPerspective: number, at: number): void {
    if (!this.signature) {
      this.channels[0]!.source.frequency.setTargetAtTime(Math.max(25, rpm / 60), at, .035);
      this.channels[0]!.gain.gain.setTargetAtTime((.001 + .008 * Math.min(1, Math.abs(torque) / maxTorque)) * motorPerspective, at, .035);
      return;
    }
    evaluateElectricMachine(this.mix, this.signature, rpm, torque, regen, true, 1, false);
    const frequencies = [this.mix.emHz, this.mix.harmonicHz, this.mix.inverterHz, this.mix.gearHz];
    const levels = [this.mix.emGain * motorPerspective, this.mix.harmonicGain * motorPerspective,
      this.mix.inverterGain * inverterPerspective, this.mix.gearGain * motorPerspective];
    this.channels.forEach((channel, index) => {
      channel.source.frequency.setTargetAtTime(frequencies[index]!, at, .035);
      channel.gain.gain.setTargetAtTime(levels[index]!, at, .035);
    });
    this.filter.frequency.setTargetAtTime(this.mix.inverterHz, at, .035); this.filter.Q.setTargetAtTime(this.mix.inverterQ, at, .035);
  }
  public dispose(): void {
    for (const channel of this.channels) { channel.source.stop(); channel.source.disconnect(); channel.gain.disconnect(); }
    this.filter.disconnect();
  }
}
