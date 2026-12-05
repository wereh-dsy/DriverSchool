// Test-only tap. Its silent output keeps it in the rendering graph.
class EngineSoundCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.frames = new Float32Array(options.processorOptions.frames);
    this.scale = options.processorOptions.referenceScale;
    this.written = 0;
    this.firstFrame = 0;
    this.clockMismatches = 0;
  }

  process(inputs) {
    const input = inputs[0][0];
    const reference = inputs[1][0];
    let from = 0;
    if (!this.written) {
      from = reference?.findIndex(sample => sample !== 0) ?? -1;
      if (from < 0) return true;
      this.firstFrame = currentFrame + from;
    }
    if (!reference || input?.length !== reference.length) {
      this.port.postMessage({ error: `Incomplete PCM input after ${this.written} samples` });
      return false;
    }
    if (currentFrame + from !== this.firstFrame + this.written) this.clockMismatches++;
    const end = Math.min(reference.length, from + this.frames.length - this.written);
    for (let i = from; i < end; i++) {
      const expected = this.written + 1;
      const counter = reference[i] * this.scale;
      if (counter !== expected) {
        this.port.postMessage({ error: `PCM sequence broke: expected sample ${expected}, got ${counter}` });
        return false;
      }
      this.frames[this.written++] = input[i];
    }
    if (this.written < this.frames.length) return true;

    this.port.postMessage({ frames: this.frames, clockMismatches: this.clockMismatches }, [this.frames.buffer]);
    return false;
  }
}

registerProcessor('engine-sound-capture', EngineSoundCapture);
