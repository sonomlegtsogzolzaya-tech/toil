import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Pcm24To16 } from './gemini-audio.js';

const maxSpeakers = 12;
const matchThreshold = 0.7;
const newSpeakerThreshold = 0.56;

type Embedding = Float32Array;

function unit(vector: Embedding): Embedding | undefined {
  if (vector.length < 2 || vector.length > 512) return;
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length === 0) return;
  return vector.map((value) => value / length);
}

function similarity(a: Embedding, b: Embedding): number {
  if (a.length !== b.length) return -1;
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

export class SessionSpeakers {
  private groups: Embedding[] = [];

  assign(embedding: Embedding): string | undefined {
    const current = unit(embedding);
    if (!current) return;
    const matches = this.groups
      .map((group, index) => ({ index, score: similarity(group, current) }))
      .sort((a, b) => b.score - a.score);
    const [best, runnerUp] = matches;
    if (
      best &&
      best.score >= matchThreshold &&
      (!runnerUp || best.score - runnerUp.score >= 0.08)
    ) {
      const blended = this.groups[best.index].map(
        (value, index) => 0.85 * value + 0.15 * current[index],
      );
      this.groups[best.index] = unit(blended) ?? current;
      return `speaker-${best.index + 1}`;
    }
    if ((!best || best.score < newSpeakerThreshold) && this.groups.length < maxSpeakers) {
      this.groups.push(current);
      return `speaker-${this.groups.length}`;
    }
  }

  clear() {
    this.groups = [];
  }
}

export type EmbedSpeaker = (pcm24: Buffer) => Promise<Embedding | undefined>;

export function createSpeakerWorker() {
  const directory = resolve('.toil-speakers');
  const model = resolve(directory, 'wespeaker-resnet34.onnx');
  const script = resolve('scripts/speaker-worker.mjs');
  const available = [model, script, resolve(directory, 'node_modules/sherpa-onnx-node')].every(
    existsSync,
  );
  const pending = new Map<number, (value?: Embedding) => void>();
  let worker: Worker | undefined;
  let disabled = !available;
  let id = 0;

  function close() {
    disabled = true;
    const active = worker;
    worker = undefined;
    if (active) void active.terminate().catch(() => undefined);
    for (const finish of pending.values()) finish();
    pending.clear();
  }

  const embed: EmbedSpeaker = (pcm24) => {
    if (disabled || pcm24.length < 48000 * 1.3 || pcm24.length > 48000 * 15 || pending.size >= 4)
      return Promise.resolve(undefined);
    try {
      if (!worker) {
        worker = new Worker(script, { workerData: { model, directory }, execArgv: [] });
        worker.on('message', ({ id: key, vector }: { id: number; vector?: Embedding }) => {
          pending.get(key)?.(vector instanceof Float32Array ? vector : undefined);
        });
        worker.once('error', close);
        worker.once('exit', close);
        worker.unref();
      }
      const active = worker;
      const key = ++id;
      return new Promise((resolve) => {
        const timer = setTimeout(close, 3500);
        pending.set(key, (value) => {
          clearTimeout(timer);
          pending.delete(key);
          resolve(value);
        });
        try {
          active.postMessage({ id: key, pcm16: new Pcm24To16().push(pcm24) });
        } catch {
          close();
        }
      });
    } catch {
      close();
      return Promise.resolve(undefined);
    }
  };

  return {
    embed,
    close,
    get available() {
      return !disabled;
    },
  };
}
