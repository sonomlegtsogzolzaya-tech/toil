import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { loadConfig } from '../apps/api/src/config.js';
import { attachAudioProxy } from '../apps/api/src/providers/realtime.js';
import { GeminiAudioTurns, Pcm24To16 } from '../apps/api/src/providers/gemini-audio.js';
import type { TranscriptEvent } from '../packages/contracts/src/index.js';

const privateKey = 'gemini-test-key-never-forward-to-client';
class FakeGemini extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  bufferedAmount = 0;
  sent: Record<string, any>[] = [];
  send(text: string): void {
    const value = JSON.parse(text);
    this.sent.push(value);
    if (value.setup) queueMicrotask(() => this.reply({ setupComplete: {} }));
  }
  close(): void {
    this.readyState = WebSocket.CLOSED;
    this.emit('close');
  }
  reply(value: object): void {
    this.emit('message', Buffer.from(JSON.stringify(value)));
  }
}

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail('Offline audio fixture timed out');
    await delay(10);
  }
}
async function audioFixture(configured = true) {
  const server = createServer();
  const upstream = new FakeGemini();
  let connectionCount = 0;
  const audio = attachAudioProxy(
    server,
    loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'gemini',
      ...(configured ? { GEMINI_API_KEY: privateKey } : {}),
    }),
    (key, provider) => {
      assert.equal(key, privateKey);
      assert.equal(provider, 'gemini');
      connectionCount++;
      queueMicrotask(() => upstream.emit('open'));
      return upstream as unknown as WebSocket;
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/audio`);
  const messages: Record<string, any>[] = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  await once(ws, 'open');
  return {
    ws,
    upstream,
    messages,
    count: () => connectionCount,
    async close() {
      ws.terminate();
      audio.clients.forEach((client) => client.terminate());
      audio.close();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

test('Gemini PCM resampling preserves its phase across odd sample packet boundaries', () => {
  const source = Buffer.alloc(24);
  for (let sample = 0; sample < 12; sample++) source.writeInt16LE(sample * 900 - 3000, sample * 2);
  const whole = new Pcm24To16().push(source);
  const stream = new Pcm24To16();
  const split = Buffer.concat([
    stream.push(source.subarray(0, 2)),
    stream.push(source.subarray(2, 10)),
    stream.push(source.subarray(10, 12)),
    stream.push(source.subarray(12)),
  ]);
  assert.deepEqual(split, whole);
  assert.equal(split.length, 16);
  assert.equal(split.readInt16LE(0), -2700);
  assert.equal(split.readInt16LE(2), -1500);
  stream.reset();
  assert.equal(stream.push(Buffer.alloc(4800)).length, 3200);
});

test('Gemini setup, replacement partials and serialized final transcripts use input speech only', async () => {
  const fixture = await audioFixture();
  try {
    fixture.ws.send(JSON.stringify({ type: 'start', language: 'mn' }));
    await until(() => fixture.messages.some((message) => message.type === 'ready'));
    const setup = fixture.upstream.sent[0].setup;
    assert.equal(setup.model, 'models/gemini-3.5-transcribe-live');
    assert.deepEqual(setup.generationConfig.responseModalities, ['TEXT']);
    assert.deepEqual(setup.inputAudioTranscription.languageCodes, ['mn-MN']);
    assert.equal(setup.inputAudioTranscription.mode, 'VERBATIM');
    assert.equal(setup.realtimeInputConfig.automaticActivityDetection.disabled, true);
    assert.ok(setup.inputAudioTranscription.customVocabulary.length > 0);

    const pcm = Buffer.alloc(4800);
    fixture.ws.send(pcm);
    fixture.ws.send(JSON.stringify({ type: 'commit' }));
    fixture.ws.send(pcm);
    fixture.ws.send(JSON.stringify({ type: 'commit' }));
    await until(() => fixture.upstream.sent.some((message) => message.realtimeInput?.activityEnd));
    await delay(20);
    assert.equal(
      fixture.upstream.sent.filter((message) => message.realtimeInput?.activityStart).length,
      1,
    );
    const audio = fixture.upstream.sent.find((message) => message.realtimeInput?.audio)!
      .realtimeInput.audio;
    assert.equal(audio.mimeType, 'audio/pcm;rate=16000');
    assert.equal(Buffer.from(audio.data, 'base64').length, 3200);

    fixture.upstream.reply({
      serverContent: { interimInputTranscription: { text: 'Монгол 1945' } },
    });
    fixture.upstream.reply({
      serverContent: { interimInputTranscription: { text: 'Монгол 1961' } },
    });
    fixture.upstream.reply({
      serverContent: { interimInputTranscription: { text: 'Монгол 1961' } },
    });
    fixture.upstream.reply({
      serverContent: {
        modelTurn: { parts: [{ text: 'assistant fabrication' }] },
        outputTranscription: { text: 'assistant fabrication' },
        turnComplete: true,
      },
    });
    await until(
      () => fixture.messages.filter((message) => message.type === 'transcript.delta').length === 2,
    );
    assert.deepEqual(
      fixture.messages
        .filter((message) => message.type === 'transcript.delta')
        .map((message) => [message.delta, message.replace]),
      [
        ['Монгол 1945', true],
        ['Монгол 1961', true],
      ],
    );
    assert.equal(
      fixture.messages.filter((message) => message.type === 'transcript.final').length,
      0,
    );

    fixture.upstream.reply({
      serverContent: { inputTranscription: { text: 'Монгол Улс 1961 онд НҮБ-д элссэн.' } },
    });
    await until(
      () =>
        fixture.upstream.sent.filter((message) => message.realtimeInput?.activityStart).length ===
        2,
    );
    fixture.upstream.reply({
      serverContent: { inputTranscription: { text: 'Хоёр дахь мэдэгдэл.' } },
    });
    await until(
      () => fixture.messages.filter((message) => message.type === 'transcript.final').length === 2,
    );
    const finals = fixture.messages.filter((message) => message.type === 'transcript.final');
    assert.notEqual(finals[0].itemId, finals[1].itemId);
    assert.equal(finals[1].previousItemId, finals[0].itemId);
    assert.equal(finals[0].speakerConfidence, 0);
    assert.ok(!JSON.stringify(fixture.messages).includes('assistant fabrication'));
    // Duplicate finalized data after the activity has closed is ignored.
    fixture.upstream.reply({
      serverContent: { inputTranscription: { text: 'Хоёр дахь мэдэгдэл.' } },
    });
    await delay(20);
    assert.equal(
      fixture.messages.filter((message) => message.type === 'transcript.final').length,
      2,
    );
    fixture.ws.send(JSON.stringify({ type: 'stop' }));
    await until(() => fixture.upstream.readyState === WebSocket.CLOSED);
  } finally {
    await fixture.close();
  }
});

test('Gemini clear discards the activity and sanitized provider errors do not expose secrets', async () => {
  const fixture = await audioFixture();
  try {
    fixture.ws.send(JSON.stringify({ type: 'start', language: 'auto' }));
    await until(() => fixture.messages.some((message) => message.type === 'ready'));
    assert.deepEqual(fixture.upstream.sent[0].setup.inputAudioTranscription.languageCodes, []);
    fixture.ws.send(Buffer.alloc(4800));
    fixture.ws.send(JSON.stringify({ type: 'clear' }));
    await until(() => fixture.upstream.sent.some((message) => message.realtimeInput?.activityEnd));
    fixture.upstream.reply({
      serverContent: { inputTranscription: { text: 'Discard this speech.' } },
    });
    await delay(20);
    assert.equal(
      fixture.messages.filter((message) => message.type === 'transcript.final').length,
      0,
    );
    fixture.upstream.reply({ error: { code: 429, message: `${privateKey} private speech` } });
    await until(() => fixture.messages.some((message) => message.type === 'error'));
    assert.equal(fixture.messages.at(-1)!.code, 'AUDIO_PROVIDER_ERROR');
    assert.ok(!JSON.stringify(fixture.messages).includes(privateKey));
    assert.ok(!JSON.stringify(fixture.messages).includes('private speech'));
  } finally {
    await fixture.close();
  }
});

test('Gemini missing key fails before opening any provider socket', async () => {
  const fixture = await audioFixture(false);
  try {
    fixture.ws.send(JSON.stringify({ type: 'start', language: 'en' }));
    await until(() => fixture.messages.some((message) => message.type === 'error'));
    assert.equal(fixture.messages[0].code, 'LIVE_NOT_CONFIGURED');
    assert.equal(fixture.count(), 0);
  } finally {
    await fixture.close();
  }
});

test('Gemini final wait expires without inventing final text or leaking queued audio', async () => {
  const events: TranscriptEvent[] = [],
    failures: string[] = [];
  const turns = new GeminiAudioTurns(
    () => undefined,
    (event) => events.push(event),
    (code) => failures.push(code),
    20,
  );
  try {
    turns.append(Buffer.alloc(4800));
    turns.commit();
    await delay(50);
    assert.deepEqual(failures, ['AUDIO_FINAL_TIMEOUT']);
    assert.equal(events.length, 0);
  } finally {
    turns.close();
  }
});
