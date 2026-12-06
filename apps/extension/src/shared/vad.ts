/** Small local voice gate. Audio stays in memory and is discarded after each segment. */
export interface AudioFrame {
  pcm: ArrayBuffer;
  rms: number;
  durationMs: number;
}
export type VadAction =
  { type: 'audio'; pcm: ArrayBuffer; continues?: true } | { type: 'commit'; durationMs: number };
export class VoiceGate {
  private preRoll: AudioFrame[] = [];
  private active = false;
  private silenceMs = 0;
  private voicedMs = 0;
  private durationMs = 0;
  private afterHardSplit = false;
  constructor(
    private readonly threshold = 0.003,
    private readonly silenceCutoffMs = 700,
    private readonly maxSegmentMs = 6000,
  ) {}
  push(frame: AudioFrame): VadAction[] {
    const voiced = frame.rms >= this.threshold;
    if (!this.active) {
      this.preRoll.push(frame);
      while (this.preRoll.reduce((n, f) => n + f.durationMs, 0) > 200) this.preRoll.shift();
      if (!voiced) return [];
      this.active = true;
      this.durationMs = this.preRoll.reduce((n, f) => n + f.durationMs, 0);
      this.voicedMs = frame.durationMs;
      this.silenceMs = 0;
      const continues = this.afterHardSplit && this.durationMs - frame.durationMs <= 120;
      const actions: VadAction[] = this.preRoll.map((f, i) => ({
        type: 'audio',
        pcm: f.pcm,
        ...(continues && i === 0 ? { continues: true } : {}),
      }));
      this.afterHardSplit = false;
      this.preRoll = [];
      return actions;
    }
    this.durationMs += frame.durationMs;
    this.voicedMs += voiced ? frame.durationMs : 0;
    this.silenceMs = voiced ? 0 : this.silenceMs + frame.durationMs;
    const actions: VadAction[] = [{ type: 'audio', pcm: frame.pcm }];
    if (this.silenceMs >= this.silenceCutoffMs || this.durationMs >= this.maxSegmentMs) {
      const hardSplit = this.durationMs >= this.maxSegmentMs && voiced;
      const durationMs = this.finish();
      this.afterHardSplit = hardSplit && durationMs > 0;
      actions.push({ type: 'commit', durationMs });
    }
    return actions;
  }
  finish(): number {
    const duration = this.voicedMs >= 160 ? this.durationMs : 0;
    this.reset();
    return duration;
  }
  reset(): void {
    this.preRoll = [];
    this.afterHardSplit = false;
    this.active = false;
    this.silenceMs = 0;
    this.voicedMs = 0;
    this.durationMs = 0;
  }
}
