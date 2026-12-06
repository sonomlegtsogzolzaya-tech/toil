type Sample = { at: number; position: number; rate: number; seeking: boolean };

export class MediaClock {
  private samples: Sample[] = [];

  record(sample: Sample) {
    if (!Number.isFinite(sample.position) || sample.position < 0) return;
    this.samples.push(sample);
    if (this.samples.length > 32) this.samples.shift();
  }

  timeAt(at: number): number | undefined {
    let index = this.samples.length - 1;
    while (index >= 0 && this.samples[index].at > at) index--;
    const sample = this.samples[index] ?? this.samples[0];
    if (!sample || sample.seeking || at - sample.at > 1200 || sample.at - at > 250) return;
    return Math.max(0, Math.round(sample.position + (at - sample.at) * sample.rate));
  }

  reset() {
    this.samples = [];
  }
}
