// The worklet intentionally has no networking or storage access.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

class TolPCMProcessor extends AudioWorkletProcessor {
  private accumulator = 0;
  private weight = 0;
  private remaining = sampleRate / 24000;
  private frame = new Int16Array(480);
  private frameOffset = 0;
  private squares = 0;
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    // The audible passthrough uses a separate source -> destination connection.
    for (const output of outputs) for (const channel of output) channel.fill(0);
    const channels = inputs[0];
    if (!channels?.length || !channels[0].length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0;
      for (const channel of channels) mono += channel[i] || 0;
      mono /= channels.length;
      let available = 1;
      while (available > 0) {
        const taken = Math.min(this.remaining, available);
        this.accumulator += mono * taken;
        this.weight += taken;
        this.remaining -= taken;
        available -= taken;
        if (this.remaining < 1e-8) {
          const value = Math.max(-1, Math.min(1, this.accumulator / this.weight));
          this.frame[this.frameOffset++] = Math.round(value * (value < 0 ? 32768 : 32767));
          this.squares += value * value;
          this.accumulator = 0;
          this.weight = 0;
          this.remaining = sampleRate / 24000;
          if (this.frameOffset === this.frame.length) {
            const pcm = this.frame.buffer;
            this.port.postMessage({ pcm, rms: Math.sqrt(this.squares / 480), durationMs: 20 }, [
              pcm,
            ]);
            this.frame = new Int16Array(480);
            this.frameOffset = 0;
            this.squares = 0;
          }
        }
      }
    }
    return true;
  }
}
registerProcessor('tol-pcm', TolPCMProcessor);
