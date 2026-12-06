import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import {
  DEFAULT_SETTINGS,
  normalizeEndpoint,
  permissionOrigin,
  validateSettings,
  websocketURL,
} from '../apps/extension/src/shared/protocol.js';
import { VoiceGate, type VadAction } from '../apps/extension/src/shared/vad.js';
import {
  inspectCurrentPage,
  mediaPageKey,
  pageIsSupported,
} from '../apps/extension/src/shared/page.js';
import {
  validateAutoActivation,
  siteMatches,
  sitePatternForURL,
} from '../apps/extension/src/shared/auto-sites.js';

import { sessionSnapshot } from '../apps/extension/src/shared/saved-sessions.js';
import { createClaim } from '../packages/factcheck-core/src/index.js';
import { demoResult } from '../packages/test-fixtures/src/index.js';

test('saved sessions keep finalized speech and eligible verdicts without storing Google results', () => {
  const id = crypto.randomUUID();
  const text = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
  const claim = createClaim({ text, sessionId: id, mode: 'live', videoTimestampMs: 5000 })!;
  const result = demoResult(claim);
  const archive = sessionSnapshot(id, 'live', [
    {
      type: 'transcript',
      id: 'final',
      text,
      timestampMs: 5000,
      final: true,
      speakerLabel: 'Хөтлөгч',
    },
    { type: 'transcript', id: 'partial', text: 'Түр бичвэр.', timestampMs: 8000, final: false },
    { type: 'claim', claim, result },
    {
      type: 'claim',
      claim,
      result: { ...result, modelInfo: { ...result.modelInfo, provider: 'gemini' } },
    },
  ])!;
  assert.equal(archive.transcript.length, 1);
  assert.equal(archive.transcript[0].speakerLabel, 'Хөтлөгч');
  assert.equal(archive.verdicts.length, 1);
  assert.equal(archive.omitted, 1);
});

test('automatic panel preferences require explicit per-site opt-in and reject global or unsafe patterns', () => {
  assert.deepEqual(validateAutoActivation(undefined), { enabled: false, sites: [] });
  assert.deepEqual(
    validateAutoActivation({
      enabled: true,
      sites: ['https://*/*', '*://*/*', 'https://user:secret@example.com/*', 'javascript:alert(1)'],
    }),
    { enabled: false, sites: [] },
  );
  assert.deepEqual(
    validateAutoActivation({
      enabled: true,
      sites: ['https://*.youtube.com/*', 'https://*.youtube.com/*'],
    }),
    { enabled: true, sites: ['https://*.youtube.com/*'] },
  );
  assert.equal(
    sitePatternForURL('https://www.youtube.com/watch?v=abcdefghijk'),
    'https://*.youtube.com/*',
  );
  assert.equal(
    sitePatternForURL('https://current.news.example/video?id=private'),
    'https://current.news.example/*',
  );
  assert.equal(sitePatternForURL('http://unsafe.example/video'), undefined);
  assert.equal(
    siteMatches('https://www.youtube.com/watch?v=abcdefghijk', 'https://*.youtube.com/*'),
    true,
  );
  assert.equal(
    siteMatches('https://youtube.com.evil.example/watch', 'https://*.youtube.com/*'),
    false,
  );
  assert.equal(siteMatches('https://notyoutube.com/watch', 'https://*.youtube.com/*'), false);
  assert.equal(pageIsSupported('https://chromewebstore.google.com/detail/example'), false);
  assert.equal(pageIsSupported('chrome://extensions'), false);
  assert.equal(pageIsSupported('https://user:secret@news.example/video'), false);
});

test('media page identity preserves YouTube playback links and distinguishes genuine routes', () => {
  const video = 'https://www.youtube.com/watch?v=abcdefghijk';
  assert.equal(mediaPageKey(video), mediaPageKey(video + '&t=12s&list=playlist#details'));
  assert.notEqual(mediaPageKey(video), mediaPageKey('https://www.youtube.com/watch?v=lmnopqrstuv'));
  const article = 'https://news.example/video?episode=1';
  assert.equal(mediaPageKey(article), mediaPageKey(article + '#transcript'));
  assert.notEqual(mediaPageKey(article), mediaPageKey(article.replace('=1', '=2')));
  assert.notEqual(mediaPageKey(article + '#/1'), mediaPageKey(article + '#/2'));
  assert.equal(mediaPageKey('chrome://extensions'), undefined);
});

test('current-page detection recognizes visible media, parliament embeds, and late-added players without claiming audio capture', () => {
  class Audio {}
  let videos: unknown[] = [];
  let frames: unknown[] = [];
  const inspect = (url: string) =>
    runInNewContext(`(${inspectCurrentPage.toString()})()`, {
      location: new URL(url),
      URL,
      HTMLAudioElement: Audio,
      document: {
        title: 'Одоогийн шууд хурал',
        querySelectorAll: (selector: string) => (selector === 'iframe' ? frames : videos),
      },
    });
  assert.equal(inspect('https://www.parliament.mn/live').hasMedia, false);
  frames = [
    {
      src: 'https://www.youtube-nocookie.com/embed/abcdefghijk',
      title: 'Хурлын шууд дамжуулалт',
      allow: 'autoplay',
      hasAttribute: () => true,
      getBoundingClientRect: () => ({ width: 640, height: 360 }),
    },
  ];
  const embedded = inspect('https://www.parliament.mn/live');
  assert.equal(embedded.kind, 'parliament');
  assert.equal(embedded.hasMedia, true);
  assert.equal(embedded.playing, false);
  frames = [];
  videos = [
    { paused: false, ended: false, getBoundingClientRect: () => ({ width: 640, height: 360 }) },
  ];
  const playing = inspect('https://news.mn/current-story');
  assert.equal(playing.kind, 'news');
  assert.equal(playing.mediaCount, 1);
  assert.equal(playing.playing, true);
  videos = [
    { paused: false, ended: false, getBoundingClientRect: () => ({ width: 0, height: 0 }) },
  ];
  assert.equal(
    inspect('https://news.mn/current-story').hasMedia,
    false,
    'Hidden player placeholders do not open the panel',
  );
});

test('capture endpoints reject credentials, insecure remote hosts and path tricks', () => {
  assert.equal(normalizeEndpoint(' http://localhost:8787/ '), 'http://localhost:8787');
  assert.equal(websocketURL('https://api.example.com'), 'wss://api.example.com/api/audio');
  assert.equal(permissionOrigin('http://localhost:8787'), 'http://localhost/*');
  for (const bad of [
    'http://api.example.com',
    'http://localhost.evil.example',
    'https://a:b@api.example.com',
    'https://api.example.com/api',
    'https://api.example.com?token=x',
    'file:///tmp/a',
    'javascript:alert(1)',
  ])
    assert.throws(() => normalizeEndpoint(bad));
  assert.deepEqual(validateSettings({}), { ...DEFAULT_SETTINGS, cutoffDate: undefined });
  assert.equal(validateSettings({ font: 'huge', language: 'not-supported' }).font, 'normal');
  assert.throws(() => validateSettings({ cutoffDate: '2026-99-99' }));
});

test('VAD discards silence and clicks, retains onset, commits on 700 ms silence', () => {
  const gate = new VoiceGate();
  const frame = (rms: number) => ({ rms, durationMs: 20, pcm: new ArrayBuffer(960) });
  for (let i = 0; i < 40; i++) assert.equal(gate.push(frame(0)).length, 0);
  const onset = gate.push(frame(0.03));
  assert.equal(
    onset.filter((a) => a.type === 'audio').length,
    10,
    '200 ms of pre-roll is retained',
  );
  const short: VadAction[] = [];
  for (let i = 0; i < 35; i++) short.push(...gate.push(frame(0)));
  assert.deepEqual(
    short.filter((a) => a.type === 'commit'),
    [{ type: 'commit', durationMs: 0 }],
  );
  const speech: VadAction[] = [];
  for (let i = 0; i < 10; i++) speech.push(...gate.push(frame(0.03)));
  for (let i = 0; i < 34; i++) speech.push(...gate.push(frame(0)));
  assert.equal(speech.filter((a) => a.type === 'commit').length, 0);
  speech.push(...gate.push(frame(0)));
  assert.deepEqual(
    speech.filter((a) => a.type === 'commit'),
    [{ type: 'commit', durationMs: 900 }],
  );
  assert.equal(gate.push(frame(0)).length, 0);
});

test('VAD caps uninterrupted speech and reset wipes pending pre-roll', () => {
  const gate = new VoiceGate(0.008, 700, 1000);
  const actions: VadAction[] = [];
  for (let i = 0; i < 50; i++)
    actions.push(...gate.push({ rms: 0.1, durationMs: 20, pcm: new ArrayBuffer(960) }));
  assert.equal(actions.filter((a) => a.type === 'commit').length, 1);
  gate.push({ rms: 0, durationMs: 20, pcm: new ArrayBuffer(960) });
  gate.reset();
  assert.equal(gate.push({ rms: 0.1, durationMs: 20, pcm: new ArrayBuffer(960) }).length, 1);
});

test('a timed split links closely spaced speech without linking across a pause', () => {
  const frame = (rms: number) => ({ pcm: new ArrayBuffer(960), rms, durationMs: 20 });
  for (const silenceFrames of [0, 7]) {
    const gate = new VoiceGate(0.008, 700, 1000);
    for (let i = 0; i < 50; i++) gate.push(frame(0.09));
    for (let i = 0; i < silenceFrames; i++) assert.deepEqual(gate.push(frame(0)), []);
    const next = gate.push(frame(0.09));
    assert.equal(
      next.some((action) => action.type === 'audio' && action.continues),
      silenceFrames === 0,
    );
  }
});
test('the default voice gate commits continuous audio after six seconds without dropping frames', () => {
  const gate = new VoiceGate();
  const frames = Array.from({ length: 620 }, (_, index) => {
    const pcm = new ArrayBuffer(960);
    new DataView(pcm).setUint32(0, index);
    return pcm;
  });
  const actions = frames.flatMap((pcm) => gate.push({ pcm, rms: 0.08, durationMs: 20 }));
  assert.deepEqual(
    actions.filter((action) => action.type === 'commit'),
    [
      { type: 'commit', durationMs: 6000 },
      { type: 'commit', durationMs: 6000 },
    ],
  );
  assert.deepEqual(
    actions.flatMap((action) => (action.type === 'audio' ? [action.pcm] : [])),
    frames,
  );
});

test('AudioWorklet produces mono 24 kHz PCM16 at common device sample rates', async () => {
  const source = await readFile('apps/extension/src/offscreen/worklet.ts', 'utf8');
  const js = transformSync(source, { loader: 'ts', format: 'iife' }).code;
  for (const rate of [24000, 44100, 48000]) {
    const messages: { pcm: ArrayBuffer; rms: number; durationMs: number }[] = [];
    let Worklet: new () => {
      process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
    };
    runInNewContext(js, {
      sampleRate: rate,
      AudioWorkletProcessor: class {
        port = { postMessage: (frame: (typeof messages)[number]) => messages.push(frame) };
      },
      registerProcessor: (name: string, ctor: typeof Worklet) => {
        assert.equal(name, 'tol-pcm');
        Worklet = ctor;
      },
      Float32Array,
      Int16Array,
      Math,
    });
    const worklet = new Worklet!();
    const samples = Math.round(rate / 10);
    const left = new Float32Array(samples).fill(0.75);
    const right = new Float32Array(samples).fill(0.25);
    const output = new Float32Array(samples).fill(1);
    assert.equal(worklet.process([[left, right]], [[output]]), true);
    assert.equal(messages.length, 5, `${rate} Hz input yields five 20 ms frames`);
    assert.equal(messages[0].pcm.byteLength, 960);
    assert.equal(new Int16Array(messages[0].pcm)[0], 16384);
    assert.equal(messages[0].rms, 0.5);
    assert.ok(
      output.every((sample) => sample === 0),
      'worklet is silent; only separate passthrough is audible',
    );
  }
});

test('worker reconciles orphaned capture, rejects foreign tabs and deletes session state', async () => {
  let listener: (
    message: unknown,
    sender: unknown,
    reply: (response: any) => void,
  ) => unknown = () => undefined;
  const storage: Record<string, unknown> = {
    captureState: { status: 'listening', mode: 'live', tabId: 7 },
    accessToken: 'temporary',
  };
  let offscreen = true;
  let stopped = 0;
  let localCleared = false;
  const local: Record<string, unknown> = {};
  const granted = new Set<string>();
  let registered: { id: string; matches: string[] }[] = [];
  let activeTab: { id: number; url: string } | undefined;
  let updated: (tabId: number, change: { status?: string; url?: string }) => void = () => undefined;
  const deliveries: { message: any; options?: { documentId?: string } }[] = [];
  let cleanup = async () => {};
  const mock = {
    runtime: {
      id: 'test-extension',
      getURL: (path: string) => `chrome-extension://test-extension/${path}`,
      onMessage: {
        addListener: (handler: typeof listener) => {
          listener = handler;
        },
      },
      sendMessage: async (message: any) => {
        if (message.target === 'offscreen' && message.type === 'stop') stopped++;
        return { ok: true };
      },
      openOptionsPage: async () => undefined,
    },
    storage: {
      session: {
        get: async (key: string) => ({ [key]: storage[key] }),
        set: async (values: Record<string, unknown>) => Object.assign(storage, values),
        clear: async () => {
          for (const key of Object.keys(storage)) delete storage[key];
        },
      },
      local: {
        setAccessLevel: async () => undefined,
        get: async (key: string) => ({ [key]: local[key] }),
        set: async (values: Record<string, unknown>) => Object.assign(local, values),
        remove: async (key: string) => {
          delete local[key];
          localCleared = true;
        },
      },
      onChanged: { addListener: () => undefined },
    },
    offscreen: {
      hasDocument: async () => offscreen,
      closeDocument: async () => {
        offscreen = false;
      },
    },
    tabs: {
      query: async () => (activeTab ? [activeTab] : []),
      sendMessage: async (_tabId: number, message: any, options?: { documentId?: string }) => {
        deliveries.push({ message, options });
      },
      onRemoved: { addListener: () => undefined },
      onUpdated: {
        addListener: (listener: typeof updated) => {
          updated = listener;
        },
      },
    },
    permissions: {
      contains: async ({ origins }: { origins: string[] }) =>
        origins.every((origin) => granted.has(origin)),
      onRemoved: { addListener: () => undefined },
    },
    scripting: {
      executeScript: async () => [{ frameId: 0, documentId: 'document-a' }],
      getRegisteredContentScripts: async () => registered,
      registerContentScripts: async (definitions: typeof registered) => {
        registered = definitions;
      },
      updateContentScripts: async (definitions: typeof registered) => {
        registered = definitions;
      },
      unregisterContentScripts: async () => {
        registered = [];
      },
    },
  };
  const previous = globalThis.chrome;
  Object.assign(globalThis, { chrome: mock });
  try {
    await import('../apps/extension/src/background/index.js');
    const command = (
      type: string,
      sender = { id: 'test-extension', url: 'chrome-extension://test-extension/popup.html' },
      extra: Record<string, unknown> = {},
    ) =>
      new Promise<any>((resolve) =>
        listener({ target: 'background', type, ...extra }, sender, resolve),
      );
    cleanup = async () => {
      await command('delete-data');
    };
    const state = await command('get-state', {
      id: 'test-extension',
      url: 'chrome-extension://test-extension/options.html',
      tab: { id: 88 },
    } as any);
    assert.equal(state.state.status, 'stopped');
    assert.equal(stopped, 1);
    assert.equal(offscreen, false);
    const foreign = await command('delete-data', {
      id: 'test-extension',
      url: 'https://example.com',
      tab: { id: 99 },
    } as any);
    assert.equal(foreign.ok, false);
    assert.equal(storage.accessToken, 'temporary');
    const isolated = await command('get-state', {
      id: 'test-extension',
      url: 'https://news.example/video',
      tab: { id: 99 },
    } as any);
    assert.deepEqual(isolated.events, []);
    assert.equal(isolated.state.tabId, undefined);
    const forbiddenStart = await command('start', {
      id: 'test-extension',
      url: 'https://news.example/video',
      tab: { id: 7 },
    } as any);
    assert.equal(forbiddenStart.ok, false);
    assert.equal(
      stopped,
      1,
      'A page cannot invoke capture or stop the current session by attempting start',
    );
    const preferences = { enabled: true, sites: ['https://*.youtube.com/*'] };
    assert.equal((await command('set-auto-sites', undefined, { preferences })).ok, false);
    assert.equal(registered.length, 0);
    granted.add(preferences.sites[0]);
    assert.equal((await command('set-auto-sites', undefined, { preferences })).ok, true);
    assert.deepEqual(registered[0].matches, preferences.sites);
    assert.equal(
      offscreen,
      false,
      'Opting into automatic panels must never create an audio capture document',
    );
    const siteSender = {
      id: 'test-extension',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      tab: { id: 42 },
      documentId: 'document-a',
      frameId: 0,
    } as any;
    const configuration = await command('get-panel-configuration', siteSender);
    assert.equal(configuration.preferences.enabled, true);
    assert.equal(
      JSON.stringify(configuration).includes('temporary'),
      false,
      'Sanitized content configuration never includes access tokens',
    );
    granted.clear();
    assert.equal(
      (await command('get-panel-configuration', siteSender)).preferences.enabled,
      false,
      'Revoked host permissions disable an existing panel despite stored opt-in',
    );
    activeTab = { id: 42, url: siteSender.url };
    assert.equal((await command('start', undefined, { mode: 'demo' })).ok, true);
    await new Promise((resolve) => setTimeout(resolve, 1650));
    const ownHistory = await command('get-state', siteSender);
    assert.equal(ownHistory.ownsSession, true);
    assert.ok(ownHistory.events.length > 0, 'The owning document has real demo history');
    const otherDocument = { ...siteSender, documentId: 'document-b' };
    const newDocument = await command('get-state', otherDocument);
    assert.equal(newDocument.ownsSession, false);
    assert.deepEqual(
      newDocument.events,
      [],
      'Same-tab reload/new document cannot read prior document history',
    );
    assert.ok(
      deliveries
        .filter((delivery) => ['event', 'show'].includes(delivery.message.type))
        .every((delivery) => delivery.options?.documentId === 'document-a'),
      'Every capture event/show delivery targets its Chrome document ID',
    );
    const seekUrl = siteSender.url + '&t=30s#transcript';
    updated(42, { url: seekUrl });
    assert.equal((await command('get-state', { ...siteSender, url: seekUrl })).ownsSession, true);
    const nextUrl = 'https://www.youtube.com/watch?v=lmnopqrstuv';
    assert.equal((await command('get-state', { ...siteSender, url: nextUrl })).ownsSession, false);
    updated(42, { url: nextUrl });
    assert.deepEqual((await command('get-state')).events, []);
    assert.ok(deliveries.some(({ message }) => message.event?.type === 'session-ended'));
    activeTab = { id: 42, url: nextUrl };
    assert.equal((await command('start', undefined, { mode: 'demo' })).ok, true);
    updated(42, { status: 'loading' });
    assert.deepEqual(
      (await command('get-state')).events,
      [],
      'Top-level navigation clears old transcript history',
    );
    assert.deepEqual((await command('get-state', otherDocument)).events, []);
    assert.equal((await command('delete-data')).ok, true);
    assert.deepEqual(storage, {});
    assert.equal(localCleared, true);
    assert.equal(registered.length, 0);
    assert.deepEqual((await command('get-state')).events, []);
  } finally {
    await cleanup();
    Object.assign(globalThis, { chrome: previous });
  }
});
