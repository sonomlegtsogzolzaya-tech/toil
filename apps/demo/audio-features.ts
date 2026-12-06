/** Local PCM measurements for visual response; never a speech/identity confidence score. */
export type AudioFeatures = {
  level: number;
  low: number;
  mid: number;
  high: number;
  onset: number;
  voicing: number;
};

export function silentAudioFeatures(): AudioFeatures {
  return { level: 0, low: 0, mid: 0, high: 0, onset: 0, voicing: 0 };
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const magnitude = (rms: number) => (rms <= 0.001 ? 0 : clamp((20 * Math.log10(rms) + 60) / 54));

/** A two-pole Butterworth filter; state crosses PCM packet boundaries. */
class Biquad {
  private z1 = 0;
  private z2 = 0;
  private b0: number;
  private b1: number;
  private b2: number;
  private a1: number;
  private a2: number;
  constructor(frequency: number, rate: number, highpass = false) {
    const angle = (2 * Math.PI * Math.min(frequency, rate * 0.45)) / rate;
    const cosine = Math.cos(angle);
    const alpha = Math.sin(angle) / Math.SQRT2;
    const divisor = 1 + alpha;
    const base = highpass ? 1 + cosine : 1 - cosine;
    this.b0 = base / 2 / divisor;
    this.b1 = (highpass ? -base : base) / divisor;
    this.b2 = this.b0;
    this.a1 = (-2 * cosine) / divisor;
    this.a2 = (1 - alpha) / divisor;
  }
  push(value: number): number {
    const output = this.b0 * value + this.z1;
    this.z1 = this.b1 * value - this.a1 * output + this.z2;
    this.z2 = this.b2 * value - this.a2 * output;
    return output;
  }
  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }
}

/**
 * Fixed-memory analysis of mono PCM16 (24 kHz by default). Six band filters plus
 * DC rejection cost a constant amount per sample; no FFT, audio copy or retained history.
 */
export class AudioFeatureExtractor {
  private dc: Biquad;
  private bands: [Biquad, Biquad][];
  private previousLevel = 0;
  private onset = 0;
  private voicing = 0;
  constructor(private sampleRate = 24000) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 96000)
      throw new RangeError('Audio feature sample rate must be between 8 and 96 kHz.');
    this.dc = new Biquad(40, sampleRate, true);
    this.bands = [
      [70, 300],
      [300, 2400],
      [2400, 9000],
    ].map(([low, high]) => [new Biquad(low, sampleRate, true), new Biquad(high, sampleRate)]);
  }

  push(pcm: ArrayBuffer): AudioFeatures {
    // A worklet frame is 20 ms. Reject malformed or unexpectedly large packets so
    // a visualization can never do unbounded work on a single message.
    if (!pcm.byteLength || pcm.byteLength % 2 || pcm.byteLength > this.sampleRate * 0.2) {
      this.reset();
      return silentAudioFeatures();
    }
    const samples = pcm.byteLength / 2;
    const data = new DataView(pcm);
    let total = 0,
      lowEnergy = 0,
      midEnergy = 0,
      highEnergy = 0;
    for (let i = 0; i < samples; i++) {
      const input = this.dc.push(data.getInt16(i * 2, true) / 32768);
      const low = this.bands[0][1].push(this.bands[0][0].push(input));
      const mid = this.bands[1][1].push(this.bands[1][0].push(input));
      const high = this.bands[2][1].push(this.bands[2][0].push(input));
      total += input * input;
      lowEnergy += low * low;
      midEnergy += mid * mid;
      highEnergy += high * high;
    }
    const rms = Math.sqrt(total / samples);
    const lowRms = Math.sqrt(lowEnergy / samples);
    const midRms = Math.sqrt(midEnergy / samples);
    const highRms = Math.sqrt(highEnergy / samples);
    const level = magnitude(rms);
    const duration = samples / this.sampleRate;
    this.onset = Math.max(
      clamp((level - this.previousLevel - 0.015) * 4),
      this.onset * Math.exp(-duration / 0.09),
    );
    this.previousLevel = level;
    // This is only a speech-band energy envelope: tones/music can also excite it.
    const speechEnergy = rms > 0.003 ? level * clamp((lowRms + midRms) / Math.max(rms, 1e-9)) : 0;
    this.voicing +=
      (speechEnergy - this.voicing) *
      (1 - Math.exp(-duration / (speechEnergy > this.voicing ? 0.04 : 0.16)));
    return {
      level,
      low: magnitude(lowRms),
      mid: magnitude(midRms),
      high: magnitude(highRms),
      onset: clamp(this.onset),
      voicing: clamp(this.voicing),
    };
  }

  reset(): void {
    this.dc.reset();
    for (const band of this.bands) for (const filter of band) filter.reset();
    this.previousLevel = 0;
    this.onset = 0;
    this.voicing = 0;
  }
}
