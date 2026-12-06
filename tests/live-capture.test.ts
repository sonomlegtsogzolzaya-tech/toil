import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveCapture } from '../apps/demo/live.js';
import { MediaClock } from '../apps/extension/src/shared/media-clock.js';
import type { PanelEvent } from '../packages/design-system/types.js';
import type { AudioFeatures } from '../apps/demo/audio-features.js';

class Track {
  stopped = false;
  onended: (() => void) | null = null;
  stop() {
    this.stopped = true;
  }
  getSettings() {
    return { displaySurface: 'browser' };
  }
}
class Stream {
  constructor(
    public tracks = [new Track()],
    private video: Track[] = [],
  ) {}
  getTracks() {
    return [...this.tracks, ...this.video];
  }
  getAudioTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.video;
  }
}
class AudioNodeFixture {
  connect() {}
  disconnect() {}
}
class Context {
  static instances: Context[] = [];
  state = 'running';
  destination = {};
  audioWorklet = { addModule: async () => {} };
  constructor() {
    Context.instances.push(this);
  }
  createMediaStreamSource() {
    return new AudioNodeFixture();
  }
  createMediaElementSource() {
    return new AudioNodeFixture();
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  async close() {
    this.state = 'closed';
  }
}
class Worklet extends AudioNodeFixture {
  static instances: Worklet[] = [];
  port: { onmessage: ((event: MessageEvent) => void) | null } = { onmessage: null };
  constructor() {
    super();
    Worklet.instances.push(this);
  }
  frame(rms = 0.08) {
    this.port.onmessage?.({
      data: { pcm: new ArrayBuffer(960), rms, durationMs: 20 },
    } as MessageEvent);
  }
}
class Socket {
  static instances: Socket[] = [];
  static OPEN = 1;
  readyState = 0;
  bufferedAmount = 0;
  sent: (string | ArrayBuffer)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    Socket.instances.push(this);
  }
  send(value: string | ArrayBuffer) {
    this.sent.push(value);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  message(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) } as MessageEvent);
  }
  controls() {
    return this.sent
      .filter((item): item is string => typeof item === 'string')
      .map((item) => JSON.parse(item));
  }
}
class Media {
  src = '';
  preload = '';
  controls = false;
  currentTime = 0;
  duration = 12;
  plays = 0;
  pauses = 0;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  async play() {
    this.plays++;
  }
  pause() {
    this.pauses++;
  }
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  load() {}
}
class Video extends Media {
  playsInline = false;
}

function browser(getUserMedia: () => Promise<Stream> = async () => new Stream()) {
  Context.instances = [];
  Worklet.instances = [];
  Socket.instances = [];
  const values: Record<string, unknown> = {
    navigator: {
      mediaDevices: {
        getUserMedia,
        getDisplayMedia: async () => new Stream([new Track()], [new Track()]),
      },
    },
    AudioContext: Context,
    AudioWorkletNode: Worklet,
    MediaStream: Stream,
    WebSocket: Socket,
    location: { origin: 'http://localhost:8787' },
    document: { createElement: (tag: string) => (tag === 'video' ? new Video() : new Media()) },
    HTMLVideoElement: Video,
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(values)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const events: PanelEvent[] = [];
  const finals: { text: string; timestampMs: number }[] = [];
  const features: AudioFeatures[] = [];
  const capture = new LiveCapture(
    (event) => events.push(event),
    (text, timestampMs) => finals.push({ text, timestampMs }),
    () => {},
    (value) => features.push(value),
  );
  return {
    capture,
    events,
    finals,
    features,
    restore() {
      capture.stop();
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test('microphone sends language/auth, preserves segment timestamp and ignores late session responses', async () => {
  let microphoneCalls = 0;
  const fixture = browser(async () => {
    microphoneCalls++;
    return new Stream();
  });
  const { capture, events, finals } = fixture;
  try {
    await capture.start('operator-token', {
      source: 'microphone',
      language: 'en',
      offsetMs: 10000,
    });
    assert.equal(microphoneCalls, 1);
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready' });
    assert.deepEqual(socket.controls()[0], {
      type: 'start',
      language: 'en',
      token: 'operator-token',
    });
    for (let i = 0; i < 10; i++) worklet.frame();
    socket.message({ type: 'transcript.delta', itemId: 'one', delta: 'Mongolia' });
    for (let i = 0; i < 35; i++) worklet.frame(0);
    socket.message({
      type: 'transcript.final',
      itemId: 'one',
      text: 'Mongolia joined the UN in 1961.',
    });
    const transcripts = events.filter(
      (event): event is Extract<PanelEvent, { type: 'transcript' }> => event.type === 'transcript',
    );
    assert.equal(transcripts.length, 2);
    assert.equal(transcripts[0].timestampMs, transcripts[1].timestampMs);
    assert.ok(transcripts[0].timestampMs >= 10000);
    assert.equal(transcripts[0].id, transcripts[1].id);
    assert.equal(finals.length, 1);
    socket.message({ type: 'transcript.delta', itemId: 'one', delta: ' stale' });
    assert.equal(events.filter((event) => event.type === 'transcript').length, 2);
    const late = socket.onmessage!;
    capture.stop();
    late({
      data: JSON.stringify({ type: 'transcript.final', itemId: 'late', text: 'Old session' }),
    } as MessageEvent);
    assert.equal(finals.length, 1);
  } finally {
    fixture.restore();
  }
});

test('pause commits the current utterance and resumes the same audio connection', async () => {
  const fixture = browser();
  try {
    await fixture.capture.start('', { source: 'microphone' });
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready' });
    for (let i = 0; i < 10; i++) worklet.frame();
    fixture.capture.pause();
    assert.equal(fixture.capture.paused, true);
    assert.equal(Context.instances[0].state, 'suspended');
    assert.equal(socket.controls().at(-1).type, 'commit');
    const sent = socket.sent.length;
    worklet.frame();
    assert.equal(socket.sent.length, sent);
    await fixture.capture.resume();
    assert.equal(fixture.capture.paused, false);
    assert.equal(Socket.instances.length, 1);
    assert.equal(Context.instances[0].state, 'running');
  } finally {
    fixture.restore();
  }
});

test('stopping during a permission picker discards the late stream and never opens a socket', async () => {
  let resolveStream!: (stream: Stream) => void;
  const fixture = browser(
    () =>
      new Promise((resolve) => {
        resolveStream = resolve;
      }),
  );
  try {
    const pending = fixture.capture.start('', { source: 'microphone' });
    fixture.capture.stop();
    const stream = new Stream();
    resolveStream(stream);
    await pending;
    assert.equal(stream.tracks[0].stopped, true);
    assert.equal(fixture.capture.running, false);
    assert.equal(Socket.instances.length, 0);
  } finally {
    fixture.restore();
  }
});

test('uploaded video uses the same audio pipeline, waits for ready and flushes the final segment', async () => {
  const fixture = browser();
  try {
    await fixture.capture.startFile(
      '',
      new File(['local-media-fixture'], 'speech.mp4', { type: 'video/mp4' }),
      { language: 'mn', offsetMs: 5000 },
    );
    const media = fixture.capture.mediaElement as unknown as Video;
    assert.ok(media instanceof Video);
    assert.equal(media.plays, 0);
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready' });
    await Promise.resolve();
    assert.equal(media.plays, 1);
    media.currentTime = 2;
    for (let i = 0; i < 10; i++) worklet.frame();
    media.onended!();
    assert.equal(socket.controls().at(-1).type, 'commit');
    assert.equal(fixture.capture.running, true);
    socket.message({
      type: 'transcript.final',
      itemId: 'file-last',
      text: 'Монгол хэлээр ярьж байна.',
    });
    assert.equal(fixture.finals.length, 1);
    assert.equal(fixture.capture.running, false);
    assert.ok(fixture.events.some((event) => event.type === 'status' && event.state === 'stopped'));
  } finally {
    fixture.restore();
  }
});

test('Chimege limit releases the microphone before delivering the last transcript', async () => {
  const stream = new Stream();
  const { capture, events, finals, restore } = browser(async () => stream);
  try {
    await capture.start('', { source: 'microphone', language: 'mn' });
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready', gracefulLimit: true });
    assert.equal(socket.controls().at(-1).type, 'finish-on-limit');
    for (let i = 0; i < 10; i++) worklet.frame();

    socket.message({ type: 'session.ending' });
    const commit = socket.controls().at(-1);
    assert.equal(commit.type, 'commit');
    assert.equal(stream.tracks[0].stopped, true);
    assert.equal(Context.instances[0].state, 'closed');
    assert.equal(capture.running, true);
    assert.equal(socket.readyState, Socket.OPEN);
    assert.equal(finals.length, 0);
    assert.ok(events.some((event) => event.type === 'status' && event.state === 'finishing'));
    const sent = socket.sent.length;
    worklet.frame();
    assert.equal(socket.sent.length, sent);

    socket.message({
      type: 'transcript.final',
      itemId: 'limit-last',
      segmentId: commit.segmentId,
      text: 'Монгол хэлээр ярьж байна.',
    });
    assert.equal(finals[0].text, 'Монгол хэлээр ярьж байна.');
    assert.equal(socket.controls().at(-1).type, 'stop');
    assert.equal(capture.running, false);
    const completed = events.at(-1);
    assert.equal(completed?.type === 'status' && completed.state, 'limit-reached');
  } finally {
    restore();
  }
});

test('six-second continuous chunks keep every PCM frame and map delayed final items to audio positions', async () => {
  const fixture = browser();
  try {
    await fixture.capture.startFile('', new File(['media'], 'speech.wav', { type: 'audio/wav' }), {
      language: 'mn',
      linkContinuousChunks: true,
    });
    const media = fixture.capture.mediaElement as unknown as Media;
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready' });
    for (let frame = 0; frame < 600; frame++) {
      media.currentTime = frame * 0.02;
      worklet.frame();
    }
    assert.equal(socket.sent.filter((item) => item instanceof ArrayBuffer).length, 600);
    assert.equal(socket.controls().filter((item) => item.type === 'commit').length, 2);
    media.currentTime = 30;
    socket.message({ type: 'transcript.final', itemId: 'first', text: 'Эхний хэсэг.' });
    socket.message({ type: 'transcript.final', itemId: 'second', text: 'Дараагийн хэсэг.' });
    assert.equal(fixture.finals.length, 2);
    assert.equal(fixture.finals[0].timestampMs, 0);
    assert.ok(fixture.finals[1].timestampMs >= 5900 && fixture.finals[1].timestampMs <= 6000);
    const rows = fixture.events.filter((event) => event.type === 'transcript' && event.final);
    assert.equal(
      rows[1].type === 'transcript' && rows[1].previousUtteranceId,
      rows[0].type === 'transcript' && rows[0].id,
    );
  } finally {
    fixture.restore();
  }
});

test('seeking an uploaded player breaks a pending continuous audio link', async () => {
  const fixture = browser();
  try {
    await fixture.capture.startFile('', new File(['media'], 'speech.wav', { type: 'audio/wav' }), {
      language: 'mn',
      linkContinuousChunks: true,
    });
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready' });
    for (let frame = 0; frame < 300; frame++) worklet.frame();
    const first = socket.controls().at(-1);
    assert.equal(first.type, 'commit');
    fixture.capture.seekTo(2000);
    for (let frame = 0; frame < 10; frame++) worklet.frame();
    fixture.capture.finishListening();
    const second = socket.controls().at(-1);
    assert.equal(second.type, 'commit');
    socket.message({
      type: 'transcript.final',
      itemId: 'first',
      segmentId: first.segmentId,
      text: 'Эхний хэсэг.',
    });
    socket.message({
      type: 'transcript.final',
      itemId: 'second',
      segmentId: second.segmentId,
      text: 'Дараагийн хэсэг.',
    });
    const rows = fixture.events.filter((event) => event.type === 'transcript' && event.final);
    assert.equal(rows[1].type === 'transcript' && rows[1].previousUtteranceId, undefined);
  } finally {
    fixture.restore();
  }
});

test('video clock anchors claims before a seek and accounts for playback rate', () => {
  const clock = new MediaClock();
  clock.record({ at: 1000, position: 5000, rate: 2, seeking: false });
  clock.record({ at: 1300, position: 18000, rate: 2, seeking: true });
  clock.record({ at: 1400, position: 18000, rate: 0, seeking: false });
  assert.equal(clock.timeAt(1200), 5400);
  assert.equal(clock.timeAt(1350), undefined);
  assert.equal(clock.timeAt(1600), 18000);
  assert.equal(clock.timeAt(3000), undefined);
  clock.reset();
  assert.equal(clock.timeAt(1200), undefined);
});

test('delayed and empty transcript results affect only the matching uploaded-audio segment', async () => {
  const fixture = browser();
  try {
    await fixture.capture.startFile('', new File(['media'], 'speech.wav', { type: 'audio/wav' }));
    const media = fixture.capture.mediaElement as unknown as Media;
    const socket = Socket.instances[0],
      worklet = Worklet.instances[0];
    socket.open();
    socket.message({ type: 'ready' });
    for (let frame = 0; frame < 600; frame++) {
      media.currentTime = frame * 0.02;
      worklet.frame();
    }
    const [first, second] = socket.controls().filter(({ type }) => type === 'commit');
    assert.notEqual(first.segmentId, second.segmentId);
    socket.message({
      type: 'transcript.delta',
      itemId: 'empty',
      segmentId: first.segmentId,
      delta: 'Түр.',
    });
    media.currentTime = 45;
    socket.message({
      type: 'transcript.final',
      itemId: 'second',
      segmentId: second.segmentId,
      text: 'Дараагийн яриа.',
    });
    socket.message({ type: 'transcript.skipped', itemId: 'empty', segmentId: first.segmentId });
    assert.equal(fixture.finals.length, 1);
    assert.ok(fixture.finals[0].timestampMs >= 5900 && fixture.finals[0].timestampMs <= 6000);
    assert.ok(
      fixture.events.some(
        (event) => event.type === 'remove-transcript' && event.id.endsWith('-empty'),
      ),
    );
    media.onended!();
    assert.equal(fixture.capture.running, false);
  } finally {
    fixture.restore();
  }
});

test('negative offsets clamp displayed positions at zero and uploaded seeking removes the offset', async () => {
  const fixture = browser();
  try {
    await fixture.capture.startFile('', new File(['media'], 'speech.wav', { type: 'audio/wav' }), {
      offsetMs: -5000,
    });
    const media = fixture.capture.mediaElement as unknown as Media;
    assert.equal(fixture.capture.currentTimeMs, 0);
    media.currentTime = 7;
    assert.equal(fixture.capture.currentTimeMs, 2000);
    fixture.capture.seekTo(4000);
    assert.equal(media.currentTime, 9);
  } finally {
    fixture.restore();
  }
});

test('real PCM audio features arrive before provider readiness and reset across pause/stop', async () => {
  const fixture = browser();
  try {
    await fixture.capture.start('', { source: 'microphone' });
    const worklet = Worklet.instances[0],
      socket = Socket.instances[0];
    const pcm = new Int16Array(480);
    for (let i = 0; i < pcm.length; i++)
      pcm[i] = Math.round(Math.sin((2 * Math.PI * 900 * i) / 24000) * 5000);
    const push = () =>
      worklet.port.onmessage?.({
        data: { pcm: pcm.buffer, rms: 0.1, durationMs: 20 },
      } as MessageEvent);
    push();
    assert.ok(fixture.features.at(-1)!.level > 0.4);
    assert.equal(socket.sent.length, 0, 'local audio feedback does not need the STT connection');
    const count = fixture.features.length;
    socket.message({
      type: 'transcript.delta',
      itemId: 'remote',
      delta: 'Text cannot drive the audio measurements.',
    });
    assert.equal(fixture.features.length, count);
    fixture.capture.pause();
    assert.deepEqual(Object.values(fixture.features.at(-1)!), [0, 0, 0, 0, 0, 0]);
    push();
    assert.equal(fixture.features.length, count + 1);
    await fixture.capture.resume();
    push();
    assert.ok(fixture.features.at(-1)!.level > 0.4);
    const late = worklet.port.onmessage!;
    fixture.capture.stop();
    assert.deepEqual(Object.values(fixture.features.at(-1)!), [0, 0, 0, 0, 0, 0]);
    const stopped = fixture.features.length;
    late({ data: { pcm: pcm.buffer, rms: 0.1, durationMs: 20 } } as MessageEvent);
    assert.equal(fixture.features.length, stopped);
  } finally {
    fixture.restore();
  }
});
