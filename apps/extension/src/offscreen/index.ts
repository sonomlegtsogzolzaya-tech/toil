import { validSpeakerGroup } from '../../../../packages/design-system/speakers.js';
import { errorMessage, type PanelEvent, type Settings, websocketURL } from '../shared/protocol.js';
import { VoiceGate, type AudioFrame } from '../shared/vad.js';
import { mn } from '../shared/strings.js';

let audioContext: AudioContext | undefined;
let stream: MediaStream | undefined;
let socket: WebSocket | undefined;
let worklet: AudioWorkletNode | undefined;
let source: MediaStreamAudioSourceNode | undefined;
let active = false;
let generation = 0;
let sessionId = '';
let startedAt = 0;
let lastLevelAt = 0;
let ready = false;
let readinessTimer: ReturnType<typeof setTimeout> | undefined;
let transportTimer: ReturnType<typeof setInterval> | undefined;
const transcripts = new Map<string, string>();
const gate = new VoiceGate();
let selectedSpeakerId: string | undefined;

type CaptureContext = {
  timestampMs?: number;
  sourceTitle?: string;
  playbackRevision?: number;
};
type CaptureAnchor = {
  segmentId: string;
  elapsedMs: number;
  context: Promise<CaptureContext | undefined>;
  selectedSpeakerId?: string;
  itemId?: string;
  precedingSegmentId?: string;
};
let currentAnchor: CaptureAnchor | undefined;
let lastCommittedSegmentId: string | undefined;
let lastFinal:
  { segmentId: string; itemId: string; timestampMs: number; context?: CaptureContext } | undefined;
const pendingAnchors = new Map<string, CaptureAnchor>();
let delivery = Promise.resolve();
let drainWaiter: (() => void) | undefined;

function captureAnchor(at: number): CaptureAnchor {
  let timeout: number | undefined;
  const context = Promise.race([
    chrome.runtime
      .sendMessage({ target: 'background', type: 'capture-clock', sessionId, at })
      .catch(() => undefined),
    new Promise<undefined>((resolve) => {
      timeout = setTimeout(resolve, 1200);
    }),
  ]).finally(() => clearTimeout(timeout));
  return {
    segmentId: crypto.randomUUID(),
    elapsedMs: Math.max(0, at - startedAt),
    context,
    selectedSpeakerId,
  };
}
function findAnchor(segmentId: unknown, itemId: unknown): CaptureAnchor | undefined {
  if (typeof segmentId === 'string')
    return (
      pendingAnchors.get(segmentId) ??
      (currentAnchor?.segmentId === segmentId ? currentAnchor : undefined)
    );
  const candidates = [...pendingAnchors.values(), ...(currentAnchor ? [currentAnchor] : [])];
  if (typeof itemId === 'string') {
    const assigned = candidates.find((candidate) => candidate.itemId === itemId);
    if (assigned) return assigned;
  }
  return candidates.find((candidate) => !candidate.itemId);
}

function publishTranscript(
  data: { id: string; text: string; final: boolean; speakerId?: string },
  run: number,
  anchor?: CaptureAnchor,
) {
  const fallback = anchor?.elapsedMs ?? Math.max(0, Date.now() - startedAt);
  delivery = delivery.then(async () => {
    const context = await anchor?.context;
    const timestampMs = context?.timestampMs ?? fallback;
    if (generation !== run) return;
    const sourceTitle = data.final ? context?.sourceTitle : undefined;
    let previousItemId: string | undefined;
    if (data.final && anchor) {
      if (lastFinal && lastFinal.segmentId === anchor.precedingSegmentId) {
        const gap = timestampMs - lastFinal.timestampMs;
        if (
          gap >= 0 &&
          gap <= 22000 &&
          context?.playbackRevision !== undefined &&
          context.playbackRevision === lastFinal.context?.playbackRevision &&
          sourceTitle === lastFinal.context?.sourceTitle
        )
          previousItemId = lastFinal.itemId;
      }
      lastFinal = { segmentId: anchor.segmentId, itemId: data.id, timestampMs, context };
    }
    await event(
      { type: 'transcript', ...data, timestampMs },
      sourceTitle,
      previousItemId,
      data.final ? anchor?.selectedSpeakerId : undefined,
    );
  });
}
async function event(
  event: PanelEvent,
  sourceTitle?: string,
  previousItemId?: string,
  selectedSpeakerId?: string,
): Promise<void> {
  await chrome.runtime
    .sendMessage({
      target: 'background',
      type: 'offscreen-event',
      sessionId,
      event,
      sourceTitle,
      previousItemId,
      selectedSpeakerId,
    })
    .catch(() => undefined);
}

function detachAudio(): void {
  active = false;
  if (worklet) {
    worklet.port.onmessage = null;
    worklet.disconnect();
    worklet = undefined;
  }
  source?.disconnect();
  source = undefined;
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  if (audioContext) {
    void audioContext.close();
    audioContext = undefined;
  }
}
function closeResources(): void {
  detachAudio();
  ready = false;
  selectedSpeakerId = undefined;
  gate.reset();
  transcripts.clear();
  currentAnchor = undefined;
  lastCommittedSegmentId = undefined;
  lastFinal = undefined;
  pendingAnchors.clear();
  drainWaiter?.();
  drainWaiter = undefined;
  delivery = Promise.resolve();
  clearTimeout(readinessTimer);
  clearInterval(transportTimer);
  readinessTimer = undefined;
  transportTimer = undefined;
  if (socket) {
    const ws = socket;
    socket = undefined;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
    ws.close();
  }
}

function commitInput(durationMs: number): void {
  const anchor = currentAnchor;
  currentAnchor = undefined;
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (!durationMs || !anchor) {
    socket.send(JSON.stringify({ type: 'clear' }));
    return;
  }
  if (pendingAnchors.size >= 16) {
    fail('Дуу таних үйлчилгээ удааширлаа. Дахин эхлүүлнэ үү.');
    return;
  }
  pendingAnchors.set(anchor.segmentId, anchor);
  lastCommittedSegmentId = anchor.segmentId;
  socket.send(JSON.stringify({ type: 'commit', segmentId: anchor.segmentId }));
}

async function finish() {
  const run = generation;
  detachAudio();
  if (!ready || socket?.readyState !== WebSocket.OPEN) {
    stop();
    return;
  }
  if (currentAnchor) commitInput(gate.finish());
  if (pendingAnchors.size) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        drainWaiter = resolve;
        timeout = setTimeout(
          () => reject(new Error('Сүүлийн ярианы бичвэр хугацаандаа ирсэнгүй.')),
          60000,
        );
      });
    } finally {
      clearTimeout(timeout);
      drainWaiter = undefined;
    }
  }
  await delivery;
  if (generation === run) stop();
}
function stop(): void {
  generation++;
  closeResources();
}
function fail(message: string): void {
  event({ type: 'status', state: 'error', message });
  stop();
}

async function start(
  streamId: string,
  settings: Settings,
  id: string,
  token?: string,
): Promise<void> {
  stop();
  const run = generation;
  sessionId = id;
  startedAt = Date.now();
  active = true;
  try {
    const captured = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId },
      } as unknown as MediaTrackConstraints,
      video: false,
    });
    if (generation !== run) {
      captured.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = captured;
    for (const track of stream.getTracks())
      track.onended = () => {
        if (active) fail('Сонгосон цонхны дуу тасарлаа. Дахин эхлүүлнэ үү.');
      };
    audioContext = new AudioContext();
    source = audioContext.createMediaStreamSource(stream);
    // tabCapture mutes the source tab. Restore the original sound exactly once.
    source.connect(audioContext.destination);
    await audioContext.audioWorklet.addModule(chrome.runtime.getURL('worklet.js'));
    if (generation !== run || !audioContext || !source) return;
    worklet = new AudioWorkletNode(audioContext, 'tol-pcm');
    source.connect(worklet);
    worklet.connect(audioContext.destination);
    worklet.port.onmessage = (message: MessageEvent<AudioFrame>) => {
      if (!active || generation !== run) return;
      const frame = message.data;
      if (Date.now() - lastLevelAt >= 100) {
        lastLevelAt = Date.now();
        event({ type: 'level', level: Math.min(1, frame.rms * 8) });
      }
      if (!ready || socket?.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 24000 * 2 * 5) {
        fail('Сүлжээ удааширлаа. Дууны буферийг цэвэрлэлээ; дахин эхлүүлнэ үү.');
        return;
      }
      const actions = gate.push(frame);
      for (const action of actions) {
        if (action.type === 'audio') {
          if (!currentAnchor) {
            currentAnchor = captureAnchor(
              Date.now() -
                actions.filter((item) => item.type === 'audio').length * frame.durationMs,
            );
            if (action.continues) currentAnchor.precedingSegmentId = lastCommittedSegmentId;
          }
          socket.send(action.pcm);
        } else commitInput(action.durationMs);
      }
    };
    await audioContext.resume();
    if (generation !== run) return;
    socket = new WebSocket(websocketURL(settings.endpoint));
    socket.binaryType = 'arraybuffer';
    socket.onopen = () =>
      socket?.send(
        JSON.stringify({ type: 'start', language: settings.language, ...(token ? { token } : {}) }),
      );
    socket.onerror = () => {
      if (active || drainWaiter) fail(mn.socketError);
    };
    socket.onclose = () => {
      if (active || drainWaiter) fail('Дууны холболт хаагдлаа. Дахин эхлүүлнэ үү.');
    };
    socket.onmessage = (message: MessageEvent) => {
      if (generation !== run || typeof message.data !== 'string') return;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      if (data.type === 'ready') {
        ready = true;
        clearTimeout(readinessTimer);
        if (data.gracefulLimit === true) socket?.send(JSON.stringify({ type: 'finish-on-limit' }));
        void event({ type: 'status', state: 'listening', message: mn.listening });
      }
      if (data.type === 'session.ending' && active) {
        detachAudio();
        void chrome.runtime
          .sendMessage({ target: 'background', type: 'capture-limit', sessionId })
          .catch(() => undefined);
      }
      if (data.type === 'error')
        fail(typeof data.message === 'string' ? data.message : mn.socketError);
      if (
        data.type === 'transcript.delta' &&
        typeof data.itemId === 'string' &&
        typeof data.delta === 'string'
      ) {
        const text =
          data.replace === true ? data.delta : (transcripts.get(data.itemId) || '') + data.delta;
        transcripts.set(data.itemId, text.slice(0, 12000));
        const anchor = findAnchor(data.segmentId, data.itemId);
        if (anchor) anchor.itemId = data.itemId;
        publishTranscript(
          { id: data.itemId, text: text.slice(0, 12000), final: false },
          run,
          anchor,
        );
      }
      if (data.type === 'transcript.skipped') {
        // An unmatched discard (e.g. a VAD clear with no ID) must not consume another pending turn.
        const itemId = typeof data.itemId === 'string' ? data.itemId : undefined;
        const anchor =
          typeof data.segmentId === 'string'
            ? pendingAnchors.get(data.segmentId)
            : [...pendingAnchors.values()].find((item) => itemId && item.itemId === itemId);
        if (anchor) pendingAnchors.delete(anchor.segmentId);
        if (itemId) {
          transcripts.delete(itemId);
          delivery = delivery.then(async () => {
            if (run === generation) await event({ type: 'remove-transcript', id: itemId });
          });
        }
      }
      if (
        data.type === 'transcript.final' &&
        typeof data.itemId === 'string' &&
        typeof data.text === 'string'
      ) {
        const anchor = findAnchor(data.segmentId, data.itemId);
        if (anchor) pendingAnchors.delete(anchor.segmentId);
        transcripts.delete(data.itemId);
        publishTranscript(
          {
            id: data.itemId,
            text: data.text.slice(0, 4000),
            final: true,
            speakerId: validSpeakerGroup(data.speakerId) ? data.speakerId : undefined,
          },
          run,
          anchor,
        );
      }
      if (!pendingAnchors.size) drainWaiter?.();
    };
    readinessTimer = setTimeout(() => {
      if (active && !ready)
        fail('Дуу таних үйлчилгээ хариу өгсөнгүй. Серверийн түлхүүр болон холболтыг шалгана уу.');
    }, 20000);
    // A small message keeps state reconciled after an MV3 worker restart. No audio is stored.
    transportTimer = setInterval(() => {
      void chrome.runtime
        .sendMessage({ target: 'background', type: 'capture-heartbeat', sessionId, active })
        .catch(() => undefined);
    }, 20000);
  } catch (error) {
    if (generation === run) {
      fail(`${mn.captureError} ${errorMessage(error)}`);
      throw error;
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== 'offscreen') return;
  if (message.type === 'get-state') {
    respond({ active, sessionId, startedAt });
    return;
  }
  if (message.type === 'stop') {
    stop();
    respond({ ok: true });
    return;
  }
  if (message.type === 'select-speaker') {
    const id = message.speakerId;
    if (
      !active ||
      message.sessionId !== sessionId ||
      (id !== undefined && typeof id !== 'string')
    ) {
      respond({ ok: false });
      return;
    }
    if (selectedSpeakerId !== id) {
      const duration = gate.finish();
      if (currentAnchor) commitInput(duration);
      if (active) selectedSpeakerId = id;
    }
    respond({ ok: active });
    return;
  }
  if (message.type === 'finish') {
    void finish()
      .then(() => respond({ ok: true }))
      .catch((error) => respond({ ok: false, error: errorMessage(error) }));
    return true;
  }
  if (message.type === 'start') {
    void start(message.streamId, message.settings, message.sessionId, message.token)
      .then(() => respond({ ok: true }))
      .catch((error) => respond({ ok: false, error: errorMessage(error) }));
    return true;
  }
});
