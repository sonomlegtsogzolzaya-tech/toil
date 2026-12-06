import { VoiceGate, type AudioFrame } from '../extension/src/shared/vad.js';
import type { PanelEvent } from '../../packages/design-system/types.js';
import { validSpeakerGroup } from '../../packages/design-system/speakers.js';
import {
  AudioFeatureExtractor,
  silentAudioFeatures,
  type AudioFeatures,
} from './audio-features.js';
export type { AudioFeatures } from './audio-features.js';

export type CaptureOptions = {
  language?: 'mn' | 'en' | 'auto';
  source?: 'tab' | 'microphone';
  offsetMs?: number;
  linkContinuousChunks?: boolean;
};
type SpeechSegment = {
  timestampMs: number;
  itemId?: string;
  segmentId: string;
  precedingSegmentId?: string;
  speakerId?: string;
};

/** Audio stays in memory. All inputs use the same PCM worklet, voice gate and proxy. */
export class LiveCapture {
  private stream?: MediaStream;
  private context?: AudioContext;
  private source?: AudioNode;
  private worklet?: AudioWorkletNode;
  private socket?: WebSocket;
  private fileMedia?: HTMLMediaElement;
  private fileUrl?: string;
  private ready = false;
  private active = false;
  private isPaused = false;
  private generation = 0;
  private started = 0;
  private offset = 0;
  private language: 'mn' | 'en' | 'auto' = 'mn';
  private inputEnd?: 'file' | 'limit' | 'manual';
  private endedTimeMs?: number;
  private waitingAudio = false;
  private lastVoiceAt = 0;
  private activeSegment?: SpeechSegment;
  private speakerId?: string;
  private linkContinuousChunks = false;
  private lastCommittedSegmentId?: string;
  private lastFinal?: { segmentId: string; utteranceId: string };
  private segments: SpeechSegment[] = [];
  private readyTimer?: ReturnType<typeof setTimeout>;
  private finishTimer?: ReturnType<typeof setTimeout>;
  private gate = new VoiceGate();
  private transcript = new Map<string, string>();
  private itemTimes = new Map<string, number>();
  private finalized = new Map<string, string>();
  private audioFeatures = new AudioFeatureExtractor();

  constructor(
    private event: (event: PanelEvent) => void,
    private final: (text: string, timestampMs: number) => void,
    private changed: (active: boolean, stream?: MediaStream) => void,
    private onAudioFeatures?: (features: AudioFeatures) => void,
  ) {}

  get running() {
    return this.active;
  }
  get paused() {
    return this.isPaused;
  }
  selectSpeaker(id?: string): void {
    if (this.speakerId === id) return;
    this.flushSegment();
    this.speakerId = id;
  }
  get finishing() {
    return this.inputEnd !== undefined;
  }
  /** Append this element for uploaded media; a second player will drift. */
  get mediaElement() {
    return this.fileMedia;
  }
  get currentTimeMs() {
    return (
      this.endedTimeMs ??
      Math.max(
        0,
        this.offset +
          (this.fileMedia
            ? this.fileMedia.currentTime * 1000
            : this.active
              ? performance.now() - this.started
              : 0),
      )
    );
  }
  get durationMs() {
    return this.fileMedia && Number.isFinite(this.fileMedia.duration)
      ? this.fileMedia.duration * 1000
      : 0;
  }

  async start(token: string, options: CaptureOptions = {}): Promise<void> {
    if (this.active) return;
    this.reset(options);
    const run = this.generation;
    const microphone = options.source === 'microphone';
    if (
      !navigator.mediaDevices ||
      (microphone ? !navigator.mediaDevices.getUserMedia : !navigator.mediaDevices.getDisplayMedia)
    )
      throw new Error(
        'Аудио авахын тулд Chrome эсвэл Edge дээр, localhost эсвэл HTTPS хаягаар нээнэ үү.',
      );
    this.event({
      type: 'status',
      state: 'connecting',
      message: microphone
        ? 'Микрофон ашиглах зөвшөөрөл өгнө үү.'
        : 'Дуу тоглож буй Chrome tab-аа сонгоод «Share tab audio»-г асаана уу.',
    });
    let stream: MediaStream;
    try {
      // Keep the permission picker directly inside the explicit user gesture.
      stream = microphone
        ? await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          })
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    } catch (error) {
      if (run !== this.generation) return;
      this.stop();
      if (error instanceof DOMException && error.name === 'NotAllowedError')
        throw new Error(
          microphone
            ? 'Микрофоны зөвшөөрөл өгөөгүй байна. Хаягийн мөрний зөвшөөрлийг нээгээд дахин эхлүүлнэ үү.'
            : 'Tab хуваалцахыг цуцаллаа. Бэлэн үедээ дахин эхлүүлнэ үү.',
          { cause: error },
        );
      throw error;
    }
    if (run !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    if (!microphone && stream.getVideoTracks()[0]?.getSettings().displaySurface !== 'browser') {
      this.stop();
      throw new Error('Chrome tab сонгоно уу. Бүх дэлгэц эсвэл window-оос аудио авах боломжгүй.');
    }
    if (!stream.getAudioTracks().length) {
      this.stop();
      throw new Error(
        microphone
          ? 'Микрофоны аудио оролт олдсонгүй.'
          : 'Дуу хуваалцаагүй байна. Chrome tab сонгоод «Share tab audio»-г асаана уу.',
      );
    }
    this.active = true;
    this.started = performance.now();
    this.changed(true, stream);
    stream.getTracks().forEach((track) => {
      track.onended = () => {
        if (this.active && run === this.generation) {
          this.stop();
          this.event({
            type: 'status',
            state: 'stopped',
            message: microphone ? 'Микрофоны оролт зогслоо.' : 'Tab хуваалцахыг зогсоолоо.',
          });
        }
      };
    });
    try {
      this.context = new AudioContext();
      this.source = this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
      await this.connect(token, run);
    } catch (error) {
      if (run !== this.generation) return;
      this.stop();
      throw error;
    }
  }

  async startFile(token: string, file: File, options: CaptureOptions = {}): Promise<void> {
    if (this.active) return;
    if (!file.size) throw new Error('Хоосон файл байна. Аудио эсвэл видео файл сонгоно уу.');
    if (
      !/^(audio|video)\//.test(file.type) &&
      !/\.(mp3|mp4|m4a|aac|wav|webm|ogg|oga|flac|mov)$/i.test(file.name)
    )
      throw new Error('Аудио эсвэл видео файл сонгоно уу.');
    this.reset(options);
    const run = this.generation;
    const video = file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name);
    const media = (this.fileMedia = document.createElement(video ? 'video' : 'audio'));
    this.fileUrl = URL.createObjectURL(file);
    media.src = this.fileUrl;
    media.preload = 'auto';
    media.controls = false;
    if (media instanceof HTMLVideoElement) media.playsInline = true;
    media.onended = () => {
      if (run === this.generation) this.finishInput();
    };
    media.onerror = () => {
      if (run === this.generation)
        this.fail(
          'Энэ файлын аудиог browser тайлж чадсангүй. MP4, MP3 эсвэл WAV файл ашиглана уу.',
        );
    };
    this.active = true;
    this.started = performance.now();
    this.changed(true);
    this.event({
      type: 'status',
      state: 'connecting',
      message: 'Файлыг төхөөрөмж дээр тоглуулж, зөвхөн ярианы аудиог боловсруулна.',
    });
    try {
      this.context = new AudioContext();
      this.source = this.context.createMediaElementSource(media);
      this.source.connect(this.context.destination);
      await this.connect(token, run);
    } catch (error) {
      if (run !== this.generation) return;
      this.stop();
      throw error;
    }
  }

  private reset(options: CaptureOptions) {
    this.stop();
    this.language = options.language ?? 'mn';
    this.speakerId = undefined;
    this.linkContinuousChunks = options.linkContinuousChunks === true;
    this.offset = Math.max(
      -3600000,
      Math.min(3600000, Number.isFinite(options.offsetMs) ? options.offsetMs! : 0),
    );
    this.lastVoiceAt = performance.now();
  }

  private async connect(token: string, run: number) {
    const context = this.context!;
    await context.audioWorklet.addModule('/worklet.js');
    if (run !== this.generation || !this.source) return;
    this.worklet = new AudioWorkletNode(context, 'tol-pcm');
    this.source.connect(this.worklet);
    this.worklet.connect(context.destination);
    this.worklet.port.onmessage = (message: MessageEvent<AudioFrame>) => {
      if (!this.active || this.isPaused || this.inputEnd || run !== this.generation) return;
      const frame = message.data;
      if (
        !(frame.pcm instanceof ArrayBuffer) ||
        !Number.isFinite(frame.rms) ||
        !Number.isFinite(frame.durationMs)
      )
        return;
      // Analyze actual local PCM before provider readiness/VAD, so visual feedback
      // does not depend on network latency or a transcription response.
      if (this.onAudioFeatures) this.emitAudioFeatures(this.audioFeatures.push(frame.pcm));
      this.event({ type: 'level', level: Math.min(1, frame.rms * 8) });
      const now = performance.now();
      if (frame.rms >= 0.008) {
        this.lastVoiceAt = now;
        if (this.waitingAudio && this.ready) {
          this.waitingAudio = false;
          this.event({
            type: 'status',
            state: 'listening',
            message: 'Аудио орж байна. Яриаг текст болгож байна.',
          });
        }
      } else if (this.ready && !this.waitingAudio && now - this.lastVoiceAt > 8000) {
        this.waitingAudio = true;
        this.event({
          type: 'status',
          state: 'waiting-audio',
          message: 'Холбогдсон. Одоогоор ярианы дуу орж ирэхгүй байна.',
        });
      }
      if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return;
      if (this.socket.bufferedAmount > 240000) {
        this.fail('Сүлжээ удааширлаа. Дахин эхлүүлнэ үү.');
        return;
      }
      const actions = this.gate.push(frame);
      for (const action of actions) {
        if (action.type === 'audio') {
          if (!this.activeSegment) {
            if (this.segments.length >= 16) {
              this.fail('Дуу таних үйлчилгээ удааширлаа. Түр зогсоогоод дахин эхлүүлнэ үү.');
              return;
            }
            this.activeSegment = {
              timestampMs: Math.round(
                Math.max(
                  0,
                  this.offset,
                  this.currentTimeMs -
                    actions.filter((item) => item.type === 'audio').length *
                      frame.durationMs *
                      (this.fileMedia?.playbackRate ?? 1),
                ),
              ),
              segmentId: crypto.randomUUID(),
              speakerId: this.speakerId,
              precedingSegmentId:
                this.linkContinuousChunks && action.continues
                  ? this.lastCommittedSegmentId
                  : undefined,
            };
            this.segments.push(this.activeSegment);
          }
          this.socket.send(action.pcm);
        } else this.commitSegment(action.durationMs > 0);
      }
    };
    await context.resume();
    if (run !== this.generation) return;
    const endpoint = new URL('/api/audio', location.origin);
    endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = (this.socket = new WebSocket(endpoint));
    socket.onopen = () => {
      if (run === this.generation)
        socket.send(
          JSON.stringify({ type: 'start', language: this.language, ...(token ? { token } : {}) }),
        );
    };
    socket.onmessage = (message: MessageEvent) => {
      if (run !== this.generation || typeof message.data !== 'string') return;
      let value: Record<string, unknown>;
      try {
        value = JSON.parse(message.data);
      } catch {
        this.fail('Аудио хариуны бүтэц алдаатай.');
        return;
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      if (value.type === 'ready') {
        this.ready = true;
        clearTimeout(this.readyTimer);
        if (value.gracefulLimit === true) socket.send(JSON.stringify({ type: 'finish-on-limit' }));
        this.lastVoiceAt = performance.now();
        this.event({
          type: 'status',
          state: this.isPaused ? 'paused' : 'listening',
          message: 'Дуу таних үйлчилгээ холбогдлоо. Ярианы аудиог хүлээж байна.',
        });
        if (this.fileMedia && !this.isPaused)
          void this.fileMedia.play().catch(() => {
            if (run === this.generation)
              this.fail(
                'Файлыг тоглуулж чадсангүй. Browser-ийн аудио зөвшөөрөл болон файлын форматыг шалгана уу.',
              );
          });
      }
      if (value.type === 'session.ending') {
        this.finishInput('limit');
        return;
      }
      if (value.type === 'error') {
        this.fail(
          typeof value.message === 'string' ? value.message : 'Дуу таних үйлчилгээний алдаа.',
        );
        return;
      }
      if (value.type === 'transcript.skipped') {
        const segmentId = typeof value.segmentId === 'string' ? value.segmentId : undefined;
        const itemId = typeof value.itemId === 'string' ? value.itemId : undefined;
        this.segments = this.segments.filter(
          (item) =>
            !((segmentId && item.segmentId === segmentId) || (itemId && item.itemId === itemId)),
        );
        if (itemId) {
          this.itemTimes.delete(itemId);
          if (this.transcript.delete(itemId))
            this.event({ type: 'remove-transcript', id: `capture-${run}-${itemId}` });
        }
        if (this.inputEnd && !this.segments.length) this.finish();
        return;
      }
      if (
        (value.type === 'transcript.delta' || value.type === 'transcript.final') &&
        typeof value.itemId === 'string'
      ) {
        const final = value.type === 'transcript.final';
        if (!final && this.finalized.has(value.itemId)) return;
        const text = final
          ? value.text
          : typeof value.delta === 'string'
            ? value.replace === true
              ? value.delta
              : (this.transcript.get(value.itemId) || '') + value.delta
            : undefined;
        if (typeof text !== 'string' || !text.trim()) return;
        const clean = text.slice(0, 4000);
        if (final && this.finalized.get(value.itemId) === clean) return;
        const segment =
          typeof value.segmentId === 'string'
            ? this.segments.find((item) => item.segmentId === value.segmentId)
            : this.segments.find((item) => item.itemId === value.itemId) ||
              (!this.itemTimes.has(value.itemId)
                ? this.segments.find((item) => !item.itemId)
                : undefined);
        if (segment) segment.itemId = value.itemId;
        const timestampMs =
          segment?.timestampMs ??
          this.itemTimes.get(value.itemId) ??
          Math.round(this.currentTimeMs);
        this.itemTimes.set(value.itemId, timestampMs);
        if (this.itemTimes.size > 512) this.itemTimes.delete(this.itemTimes.keys().next().value!);
        this.transcript.set(value.itemId, clean);
        const id = `capture-${run}-${value.itemId}`;
        const previous =
          final && this.lastFinal && this.lastFinal.segmentId === segment?.precedingSegmentId
            ? this.lastFinal.utteranceId
            : undefined;
        if (final && segment) this.lastFinal = { segmentId: segment.segmentId, utteranceId: id };
        this.event({
          type: 'transcript',
          id,
          text: clean,
          final,
          timestampMs,
          previousUtteranceId: previous,
          speakerId:
            segment?.speakerId ??
            (final && validSpeakerGroup(value.speakerId)
              ? `capture-${run}/${value.speakerId}`
              : undefined),
        });
        if (final) {
          this.transcript.delete(value.itemId);
          this.finalized.set(value.itemId, clean);
          if (this.finalized.size > 512) this.finalized.delete(this.finalized.keys().next().value!);
          this.segments = this.segments.filter(
            (item) => item !== segment && item.itemId !== value.itemId,
          );
          this.final(clean, timestampMs);
          if (this.inputEnd && !this.segments.length) this.finish();
        }
      }
    };
    socket.onerror = () => {
      if (run === this.generation)
        this.fail('Сервертэй холбогдсонгүй. Сервер ажиллаж байгаа эсэхийг шалгана уу.');
    };
    socket.onclose = () => {
      if (this.active && run === this.generation)
        this.fail('Сонсох холболт тасарлаа. Дахин эхлүүлнэ үү.');
    };
    this.readyTimer = setTimeout(() => {
      if (this.active && !this.ready && run === this.generation)
        this.fail(
          'Дуу таних үйлчилгээ хугацаандаа бэлэн болсонгүй. Тохиргоо болон үйлчилгээний эрхийг шалгана уу.',
        );
    }, 20000);
  }

  private commitSegment(keep: boolean) {
    const segment = this.activeSegment;
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(
        JSON.stringify(
          keep && segment ? { type: 'commit', segmentId: segment.segmentId } : { type: 'clear' },
        ),
      );
    if (segment && !keep) this.segments = this.segments.filter((item) => item !== segment);
    this.lastCommittedSegmentId = keep ? segment?.segmentId : undefined;
    this.activeSegment = undefined;
  }

  private flushSegment() {
    const keep = this.gate.finish() > 0;
    if (this.activeSegment) this.commitSegment(keep);
  }

  private emitAudioFeatures(features: AudioFeatures) {
    try {
      this.onAudioFeatures?.(features);
    } catch {
      /* A visualization failure must not interrupt speech capture. */
    }
  }

  private resetAudioFeatures() {
    this.audioFeatures.reset();
    this.emitAudioFeatures(silentAudioFeatures());
  }

  pause(): void {
    if (!this.active || this.isPaused || this.inputEnd) return;
    this.flushSegment();
    this.isPaused = true;
    this.resetAudioFeatures();
    this.fileMedia?.pause();
    if (this.context?.state === 'running') void this.context.suspend();
    this.event({ type: 'level', level: 0 });
    this.event({ type: 'status', state: 'paused', message: 'Аудио авахыг түр зогсоолоо.' });
  }

  async resume(): Promise<void> {
    if (!this.active || !this.isPaused || this.inputEnd) return;
    const run = this.generation;
    await this.context?.resume();
    if (run !== this.generation || this.inputEnd) return;
    this.isPaused = false;
    this.lastVoiceAt = performance.now();
    if (this.fileMedia && this.ready) await this.fileMedia.play();
    this.event({
      type: 'status',
      state: this.ready ? 'listening' : 'connecting',
      message: 'Сонсохыг үргэлжлүүллээ.',
    });
  }

  seekTo(timestampMs: number): void {
    if (!this.fileMedia || !Number.isFinite(timestampMs)) return;
    this.flushSegment();
    const target = Math.max(0, (timestampMs - this.offset) / 1000);
    this.fileMedia.currentTime = Number.isFinite(this.fileMedia.duration)
      ? Math.min(this.fileMedia.duration, target)
      : target;
  }

  finishListening(): void {
    this.finishInput('manual');
  }

  private finishInput(reason: 'file' | 'limit' | 'manual' = 'file') {
    if (!this.active || this.inputEnd) return;
    this.flushSegment();
    this.endedTimeMs = this.currentTimeMs;
    this.inputEnd = reason;
    this.fileMedia?.pause();
    this.releaseAudioInput();
    this.resetAudioFeatures();
    this.event({ type: 'level', level: 0 });
    if (!this.segments.length) {
      this.finish();
      return;
    }
    this.event({
      type: 'status',
      state: 'finishing',
      message:
        reason === 'limit'
          ? 'Сонсох хугацаа дууслаа. Сүүлийн ярианы текстийг хүлээж байна.'
          : reason === 'file'
            ? 'Файл дууслаа. Сүүлийн ярианы текстийг хүлээж байна.'
            : 'Сүүлийн яриаг боловсруулж байна.',
    });
    const run = this.generation;
    this.finishTimer = setTimeout(
      () => {
        if (run === this.generation)
          this.fail('Сүүлийн ярианы бичвэр хугацаандаа ирсэнгүй. Өмнөх ярианы мөр хадгалагдлаа.');
      },
      reason === 'file' ? 20000 : 60000,
    );
  }

  private finish() {
    const reason = this.inputEnd;
    for (const id of this.transcript.keys())
      this.event({ type: 'remove-transcript', id: `capture-${this.generation}-${id}` });
    this.stop();
    this.event({
      type: 'status',
      state: reason === 'limit' ? 'limit-reached' : 'stopped',
      message:
        reason === 'file' ? 'Файлын яриаг боловсруулж дууслаа.' : 'Өмнөх ярианы мөр хадгалагдлаа.',
    });
  }
  private fail(message: string) {
    this.stop();
    this.event({ type: 'status', state: 'error', message });
  }

  private releaseAudioInput() {
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.disconnect();
      this.worklet = undefined;
    }
    this.source?.disconnect();
    this.source = undefined;
    this.stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    this.stream = undefined;
    if (this.context) {
      void this.context.close();
      this.context = undefined;
    }
  }

  stop(): void {
    this.generation++;
    this.active = false;
    this.ready = false;
    this.isPaused = false;
    this.inputEnd = undefined;
    this.endedTimeMs = undefined;
    this.waitingAudio = false;
    clearTimeout(this.readyTimer);
    clearTimeout(this.finishTimer);
    this.gate.reset();
    this.resetAudioFeatures();
    this.transcript.clear();
    this.itemTimes.clear();
    this.finalized.clear();
    this.segments = [];
    this.activeSegment = undefined;
    this.lastCommittedSegmentId = undefined;
    this.lastFinal = undefined;
    this.linkContinuousChunks = false;
    this.releaseAudioInput();
    if (this.socket) {
      const socket = this.socket;
      this.socket = undefined;
      socket.onopen = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'stop' }));
      socket.close();
    }
    if (this.fileMedia) {
      this.fileMedia.onended = null;
      this.fileMedia.onerror = null;
      this.fileMedia.pause();
      this.fileMedia.removeAttribute('src');
      this.fileMedia.load();
      this.fileMedia = undefined;
    }
    if (this.fileUrl) {
      URL.revokeObjectURL(this.fileUrl);
      this.fileUrl = undefined;
    }
    this.event({ type: 'level', level: 0 });
    this.changed(false);
  }
}
