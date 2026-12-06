import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioFeatureExtractor, silentAudioFeatures, type AudioFeatures } from '../apps/demo/audio-features.js';

function sine(frequency: number, frame: number, amplitude = 0.12, samples = 480): ArrayBuffer {
  const data = new Int16Array(samples);
  for (let i = 0; i < samples; i++) data[i] = Math.round(Math.sin(2 * Math.PI * frequency * (frame * samples + i) / 24000) * amplitude * 32767);
  return data.buffer;
}
function steady(frequency: number): AudioFeatures {
  const analysis = new AudioFeatureExtractor();
  let result = silentAudioFeatures();
  for (let frame = 0; frame < 80; frame++) result = analysis.push(sine(frequency, frame));
  return result;
}

test('audio features remain exactly silent without PCM energy', () => {
  const analysis = new AudioFeatureExtractor();
  for (let frame = 0; frame < 100; frame++) assert.deepEqual(analysis.push(new ArrayBuffer(960)), silentAudioFeatures());
});

test('real PCM tones excite distinct low, speech-mid and high bands', () => {
  const low = steady(160), mid = steady(900), high = steady(6000);
  assert.ok(low.low > low.mid + 0.1 && low.low > low.high + 0.3);
  assert.ok(mid.mid > mid.low + 0.2 && mid.mid > mid.high + 0.1);
  assert.ok(high.high > high.mid + 0.15 && high.high > high.low + 0.3);
  assert.ok(low.level > 0.5 && mid.level > 0.5 && high.level > 0.5);
  assert.ok(mid.voicing > high.voicing, 'voicing measures speech-band energy rather than all loud sounds');
});

test('onset responds to an actual energy rise and decays on a sustained tone', () => {
  const analysis = new AudioFeatureExtractor();
  for (let frame = 0; frame < 10; frame++) analysis.push(new ArrayBuffer(960));
  const first = analysis.push(sine(900, 0));
  assert.ok(first.onset > 0.5);
  let sustained = first;
  for (let frame = 1; frame < 100; frame++) sustained = analysis.push(sine(900, frame));
  assert.ok(sustained.onset < 0.01);
  for (let frame = 0; frame < 150; frame++) sustained = analysis.push(new ArrayBuffer(960));
  assert.equal(sustained.level, 0);
  assert.ok(sustained.voicing < 0.001 && sustained.onset < 0.001);
  analysis.reset();
  assert.deepEqual(analysis.push(new ArrayBuffer(960)), silentAudioFeatures());
});

test('filter state crosses frame boundaries and all features stay bounded', () => {
  const long = new AudioFeatureExtractor(), short = new AudioFeatureExtractor();
  let a = silentAudioFeatures(), b = silentAudioFeatures();
  for (let frame = 0; frame < 100; frame++) {
    const pcm = sine(160, frame);
    a = long.push(pcm);
    short.push(pcm.slice(0, 480)); b = short.push(pcm.slice(480));
    for (const value of Object.values(a)) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
  for (const key of ['level','low','mid','high'] as const) assert.ok(Math.abs(a[key] - b[key]) < 0.035, key);
});

test('malformed and oversized PCM is bounded and resets previous signal energy', () => {
  const analysis = new AudioFeatureExtractor();
  analysis.push(sine(900, 0));
  for (const pcm of [new ArrayBuffer(0), new ArrayBuffer(3), new ArrayBuffer(4802)]) assert.deepEqual(analysis.push(pcm), silentAudioFeatures());
  assert.throws(() => new AudioFeatureExtractor(0), RangeError);
});
