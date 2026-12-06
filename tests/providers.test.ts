import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { loadConfig, sttKey, sttProvider } from '../apps/api/src/config.js';
import {
  ChimegeAudioTurns,
  pcm16Wav,
  transcribeChimege,
} from '../apps/api/src/providers/chimege.js';
import { translateText } from '../apps/api/src/providers/gemini.js';
import { ApiError } from '../apps/api/src/security/guards.js';
import { attachAudioProxy } from '../apps/api/src/providers/realtime.js';
import { SessionSpeakers } from '../apps/api/src/providers/speakers.js';
import type { TranscriptEvent } from '../packages/contracts/src/index.js';

const secret = 'test-key-must-stay-on-server';
const config = () =>
  loadConfig({
    NODE_ENV: 'test',
    GEMINI_API_KEY: secret,
    CHIMEGE_API_KEY: secret,
    REQUEST_TIMEOUT_MS: '1000',
  });
const failure = (code: string) => (error: unknown) =>
  error instanceof ApiError && error.code === code;
const interaction = (translation: string | null) => ({
  status: 'completed',
  steps: [
    { type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ translation }) }] },
  ],
});

test('STT credentials can be selected independently of the evidence provider', () => {
  const value = loadConfig({
    NODE_ENV: 'test',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'gemini',
    STT_PROVIDER: 'chimege',
    CHIMEGE_API_KEY: 'chimege',
  });
  assert.equal(sttProvider(value), 'chimege');
  assert.equal(sttKey(value), 'chimege');
  assert.equal(loadConfig({ NODE_ENV: 'test', MAX_AUDIO_MINUTES: '180' }).MAX_AUDIO_MINUTES, 180);
  assert.throws(() => loadConfig({ NODE_ENV: 'test', MAX_AUDIO_MINUTES: '181' }));
  assert.equal(sttProvider(loadConfig({ NODE_ENV: 'test', AI_PROVIDER: 'openai' })), 'openai');
});

test('Chimege uses the official token header, binary WAV contract and plain-text response', async () => {
  let calls = 0;
  const result = await transcribeChimege(config(), Buffer.alloc(4800), undefined, (async (
    url,
    init,
  ) => {
    calls++;
    assert.equal(url, 'https://api.chimege.com/v1.2/transcribe');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Token'), secret);
    assert.equal(headers.get('Punctuate'), 'true');
    assert.equal(headers.get('Content-Type'), 'application/octet-stream');
    assert.equal(init?.redirect, 'error');
    const bytes = Buffer.from(init!.body as Uint8Array);
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.readUInt32LE(24), 16000);
    assert.equal(bytes.readUInt16LE(22), 1);
    assert.equal(bytes.readUInt32LE(40), 3200);
    return new Response('Монгол Улс 1961 онд НҮБ-д элссэн.');
  }) as typeof fetch);
  assert.equal(calls, 1);
  assert.equal(result, 'Монгол Улс 1961 онд НҮБ-д элссэн.');
  assert.equal(pcm16Wav(Buffer.alloc(12)).length, 56);
});

test('Chimege errors never forward provider response bodies or credentials', async () => {
  await assert.rejects(
    transcribeChimege(
      config(),
      Buffer.alloc(4800),
      undefined,
      (async () => new Response(`{"token":"${secret}"}`, { status: 403 })) as typeof fetch,
    ),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'PROVIDER_HTTP');
      assert.equal(error.message.includes(secret), false);
      return true;
    },
  );
  await assert.rejects(
    transcribeChimege(
      config(),
      Buffer.alloc(4800),
      undefined,
      (async () => new Response('{"error":"bad token"}')) as typeof fetch,
    ),
    failure('AUDIO_PROVIDER_RESPONSE'),
  );
});

test('Chimege serializes completed chunks and maintains transcript ordering', async () => {
  const events: TranscriptEvent[] = [];
  const resolvers: ((response: Response) => void)[] = [];
  let calls = 0;
  const queue = new ChimegeAudioTurns(
    config(),
    (event) => events.push(event),
    () => assert.fail('unexpected queue failure'),
    (async () => {
      calls++;
      return await new Promise<Response>((resolve) => resolvers.push(resolve));
    }) as typeof fetch,
  );
  queue.append(Buffer.alloc(4800));
  queue.commit();
  queue.append(Buffer.alloc(4800));
  queue.commit();
  assert.equal(calls, 1);
  resolvers.shift()!(new Response('Нэг.'));
  await delay(20);
  assert.equal(calls, 2);
  resolvers.shift()!(new Response('Хоёр.'));
  await delay(20);
  assert.equal(events.length, 2);
  const first = events[0],
    second = events[1];
  assert.equal(first.type, 'transcript.final');
  assert.equal(second.type, 'transcript.final');
  if (first.type === 'transcript.final' && second.type === 'transcript.final') {
    assert.equal(second.previousItemId, first.itemId);
    assert.equal(first.text, 'Нэг.');
  }
  queue.close();
});

test('speaker grouping abstains on ambiguous turns and stays within the current session', () => {
  const group = new SessionSpeakers();
  const vector = (x: number, y: number) => new Float32Array([x, y]);
  assert.equal(group.assign(vector(0, 0)), undefined);
  assert.equal(group.assign(vector(1, 0)), 'speaker-1');
  assert.equal(group.assign(vector(0, 1)), 'speaker-2');
  assert.equal(group.assign(vector(1, 1)), undefined);
  assert.equal(group.assign(vector(0.99, 0.1)), 'speaker-1');
  assert.equal(group.assign(vector(0.12, 0.99)), 'speaker-2');
  group.clear();
  assert.equal(group.assign(vector(0, 1)), 'speaker-1');
});

test('Chimege attaches speaker groups to finalized captions and preserves text without a group', async () => {
  const events: TranscriptEvent[] = [];
  let notify: () => void;
  const ready = new Promise<void>((resolve) => {
    notify = resolve;
  });
  let cursor = 0;
  const vectors = [
    new Float32Array([1, 0]),
    new Float32Array([0, 1]),
    new Float32Array([1, 0]),
    undefined,
  ];
  const queue = new ChimegeAudioTurns(
    config(),
    (event) => {
      events.push(event);
      if (events.length === vectors.length) notify();
    },
    () => assert.fail('unexpected queue failure'),
    async () => new Response('Туршилтын яриа.'),
    async () => vectors[cursor++],
  );
  try {
    for (const _vector of vectors) {
      queue.append(Buffer.alloc(4800));
      queue.commit();
    }
    await Promise.race([
      ready,
      delay(2000, undefined, { ref: false }).then(() => assert.fail('Speaker fixture timed out')),
    ]);
    assert.deepEqual(
      events.map((event) => event.type === 'transcript.final' && event.speakerId),
      ['speaker-1', 'speaker-2', 'speaker-1', undefined],
    );
    assert.ok(
      events.every(
        (event) => event.type === 'transcript.final' && event.text === 'Туршилтын яриа.',
      ),
    );
  } finally {
    queue.close();
  }
});

test('Chimege preserves client commit boundaries rather than generating extra transcript IDs', async () => {
  let uploads = 0;
  const events: TranscriptEvent[] = [];
  const queue = new ChimegeAudioTurns(
    config(),
    (event) => events.push(event),
    () => assert.fail('unexpected failure'),
    (async () => {
      uploads++;
      return new Response('Тасралтгүй яриа.');
    }) as typeof fetch,
  );
  queue.append(Buffer.alloc(48000 * 7));
  assert.equal(uploads, 0, 'backend must not silently split a client utterance at six seconds');
  queue.commit();
  await delay(10);
  assert.equal(uploads, 1);
  assert.equal(events.length, 1);
  queue.close();
});

test('Chimege cancels in-flight work and bounds audio queues under slow providers', async () => {
  let aborted = false;
  const errors: string[] = [];
  const queue = new ChimegeAudioTurns(
    config(),
    () => assert.fail('no result after close'),
    (code) => errors.push(code),
    (async (_url, init) =>
      await new Promise<Response>((_resolve, reject) => {
        init!.signal!.addEventListener(
          'abort',
          () => {
            aborted = true;
            reject(new DOMException('Abort', 'AbortError'));
          },
          { once: true },
        );
      })) as typeof fetch,
  );
  for (let i = 0; i < 10; i++) {
    queue.append(Buffer.alloc(4800));
    queue.commit();
  }
  assert.deepEqual(errors, ['AUDIO_BACKPRESSURE']);
  assert.equal(aborted, true);
  queue.close();
  await delay(10);
});

test('Mongolian translation makes no request; foreign speech uses stateless structured output', async () => {
  let calls = 0;
  const fetcher = (async (_url, init) => {
    calls++;
    const body = JSON.parse(init!.body as string);
    assert.equal(body.store, false);
    assert.equal(body.tools, undefined);
    assert.equal(JSON.parse(body.input).text, 'Hello world.');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), secret);
    return Response.json(interaction('Сайн байна уу, дэлхий.'));
  }) as typeof fetch;
  assert.equal(await translateText(config(), 'Монгол Улс', 'mn', undefined, fetcher), null);
  assert.equal(calls, 0);
  assert.equal(
    await translateText(config(), 'Hello world.', 'en', undefined, fetcher),
    'Сайн байна уу, дэлхий.',
  );
  assert.equal(calls, 1);
  assert.equal(
    await translateText(config(), 'Монгол Улс', 'auto', undefined, (async () =>
      Response.json(interaction(null))) as typeof fetch),
    null,
  );
});

test('Translation rejects malformed output, missing credentials and cancelled requests', async () => {
  await assert.rejects(
    translateText(loadConfig({ NODE_ENV: 'test' }), 'Hello', 'en'),
    failure('TRANSLATION_NOT_CONFIGURED'),
  );
  await assert.rejects(
    translateText(config(), 'Hello', 'en', undefined, (async () =>
      Response.json({ status: 'completed', steps: [] })) as typeof fetch),
    failure('TRANSLATION_RESPONSE'),
  );
  const cancellation = AbortSignal.abort();
  await assert.rejects(
    translateText(config(), 'Hello', 'en', cancellation, (async () =>
      assert.fail('cancelled request reached network')) as typeof fetch),
    failure('CANCELLED'),
  );
});

test('Chimege WebSocket proxy uses the STT key separately and rejects unsupported language before upload', async () => {
  const server = createServer();
  let uploads = 0;
  const proxy = attachAudioProxy(
    server,
    loadConfig({ NODE_ENV: 'test', STT_PROVIDER: 'chimege', CHIMEGE_API_KEY: secret }),
    () => assert.fail('Chimege must use HTTP, never an invented streaming socket'),
    (async () => {
      uploads++;
      return new Response(uploads === 1 ? 'Бодит Монгол яриа.' : '');
    }) as typeof fetch,
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `ws://127.0.0.1:${(server.address() as { port: number }).port}/api/audio`;
  const client = new WebSocket(address);
  const events: { type: string; text?: string; code?: string; segmentId?: string }[] = [];
  client.on('message', (bytes) => events.push(JSON.parse(bytes.toString())));
  const until = async (predicate: () => boolean) => {
    const deadline = Date.now() + 2000;
    while (!predicate()) {
      assert.ok(Date.now() < deadline, 'WebSocket fixture timed out');
      await delay(10);
    }
  };
  try {
    await once(client, 'open');
    client.send(JSON.stringify({ type: 'start', language: 'mn' }));
    await until(() => events.some((event) => event.type === 'ready'));
    client.send(Buffer.alloc(4800));
    client.send(JSON.stringify({ type: 'commit', segmentId: 'speech-1' }));
    client.send(Buffer.alloc(4800));
    client.send(JSON.stringify({ type: 'commit', segmentId: 'speech-2' }));
    await until(() => events.some((event) => event.type === 'transcript.final'));
    assert.equal(
      events.find((event) => event.type === 'transcript.final')?.text,
      'Бодит Монгол яриа.',
    );
    assert.equal(events.find((event) => event.type === 'transcript.final')?.segmentId, 'speech-1');
    await until(() => events.some((event) => event.type === 'transcript.skipped'));
    assert.equal(
      events.find((event) => event.type === 'transcript.skipped')?.segmentId,
      'speech-2',
    );
    assert.equal(uploads, 2);
    client.close();
    await once(client, 'close');
    const english = new WebSocket(address);
    try {
      await once(english, 'open');
      const response = once(english, 'message');
      english.send(JSON.stringify({ type: 'start', language: 'en' }));
      assert.equal(JSON.parse((await response)[0].toString()).code, 'UNSUPPORTED_LANGUAGE');
      assert.equal(uploads, 2);
    } finally {
      english.terminate();
    }
    assert.equal(JSON.stringify(events).includes(secret), false);
  } finally {
    client.terminate();
    proxy.clients.forEach((socket) => socket.terminate());
    proxy.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Chimege duration limit discards later PCM and still accepts the last commit', async (t) => {
  let expireCapture: (() => void) | undefined;
  const schedule = setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback: () => void, milliseconds?: number) => {
    if (milliseconds === 60000) expireCapture = callback;
    return schedule(callback, milliseconds);
  });
  const server = createServer();
  const uploads: number[] = [];
  const proxy = attachAudioProxy(
    server,
    loadConfig({
      NODE_ENV: 'test',
      CHIMEGE_API_KEY: secret,
      MAX_AUDIO_MINUTES: '1',
      SPEAKER_GROUPING: 'off',
    }),
    () => assert.fail('Chimege uses its HTTP adapter'),
    (async (_url, init) => {
      uploads.push(Buffer.from(init!.body as Buffer).length - 44);
      return new Response('Сүүлийн Монгол яриа.');
    }) as typeof fetch,
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  const client = new WebSocket(`ws://127.0.0.1:${port}/api/audio`);
  const next = async (): Promise<TranscriptEvent> => {
    const [bytes] = await once(client, 'message', { signal: AbortSignal.timeout(2500) });
    return JSON.parse(bytes.toString());
  };
  try {
    await once(client, 'open', { signal: AbortSignal.timeout(2500) });
    const peer = [...proxy.clients][0];
    const ready = next();
    client.send(JSON.stringify({ type: 'start', language: 'mn' }));
    assert.deepEqual(await ready, { type: 'ready', gracefulLimit: true });

    const optIn = once(peer, 'message', { signal: AbortSignal.timeout(2500) });
    client.send(JSON.stringify({ type: 'finish-on-limit' }));
    await optIn;
    const buffered = once(peer, 'message', { signal: AbortSignal.timeout(2500) });
    client.send(Buffer.alloc(9600));
    await buffered;
    const ending = next();
    assert.ok(expireCapture, 'server schedules the requested one-minute deadline');
    expireCapture();
    assert.deepEqual(await ending, { type: 'session.ending' });

    const final = next();
    client.send(Buffer.alloc(9600));
    client.send(JSON.stringify({ type: 'commit', segmentId: 'before-limit' }));
    const transcript = await final;
    assert.equal(transcript.type, 'transcript.final');
    if (transcript.type === 'transcript.final') {
      assert.equal(transcript.segmentId, 'before-limit');
      assert.equal(transcript.text, 'Сүүлийн Монгол яриа.');
    }
    assert.deepEqual(uploads, [6400]);
  } finally {
    client.terminate();
    proxy.clients.forEach((socket) => socket.terminate());
    proxy.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
