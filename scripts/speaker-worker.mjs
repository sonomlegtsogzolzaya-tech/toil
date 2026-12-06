import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

import { validModel } from './speaker-model.mjs';

if (!validModel(readFileSync(workerData.model))) throw new Error('Invalid speaker model asset.');
const require = createRequire(join(workerData.directory, 'package.json'));
const { SpeakerEmbeddingExtractor } = require('sherpa-onnx-node');
const extractor = new SpeakerEmbeddingExtractor({
  model: workerData.model,
  numThreads: 1,
  provider: 'cpu',
});

function extract(samples) {
  const stream = extractor.createStream();
  stream.acceptWaveform({ sampleRate: 16000, samples });
  if (!extractor.isReady(stream)) return;
  // Copy the native result before the stream is released.
  return new Float32Array(extractor.compute(stream));
}

function belongsTogether(left, right) {
  const norm = Math.hypot(...left) * Math.hypot(...right);
  return (
    norm > 0 && left.reduce((sum, value, index) => sum + value * right[index], 0) / norm >= 0.63
  );
}

parentPort.on('message', ({ id, pcm16 }) => {
  let vector;
  try {
    const pcm = Buffer.from(pcm16);
    const samples = Float32Array.from(
      { length: pcm.length / 2 },
      (_, index) => pcm.readInt16LE(index * 2) / 32768,
    );
    const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
    if (power < 0.000025) {
      parentPort.postMessage({ id });
      return;
    }
    if (samples.length > 16000 * 3.5) {
      // A long VAD turn can contain two people. Leave dissimilar ends unassigned.
      const left = extract(samples.subarray(0, 32000));
      const right = extract(samples.subarray(samples.length - 32000));
      if (left && right && belongsTogether(left, right))
        vector = left.map((value, index) => (value + right[index]) / 2);
    } else {
      vector = extract(samples);
    }
  } catch {
    // Captions should continue when an embedding cannot be computed.
  }
  parentPort.postMessage({ id, vector });
});
