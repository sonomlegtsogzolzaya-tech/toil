import { randomUUID } from 'node:crypto';
import type { TranscriptEvent } from '../../../../packages/contracts/src/index.js';
import type { Config } from '../config.js';
import { ApiError } from '../security/guards.js';
import { Pcm24To16 } from './gemini-audio.js';
import { fetchWithBudget } from './resilience.js';
import { SessionSpeakers, type EmbedSpeaker } from './speakers.js';

const endpoint = 'https://api.chimege.com/v1.2/transcribe';

/** Standard mono PCM16 WAV. Chimege accepts an audio file, not a WebSocket stream. */
export function pcm16Wav(pcm: Buffer, sampleRate = 16000): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function transcribeChimege(
  config: Config,
  pcm24: Buffer,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  if (!config.CHIMEGE_API_KEY)
    throw new ApiError(503, 'LIVE_NOT_CONFIGURED', 'Чимэгэ API токен тохируулаагүй байна.');
  if (!pcm24.length || pcm24.length % 2 || pcm24.length > 48000 * 30)
    throw new ApiError(
      400,
      'AUDIO_FORMAT',
      '24 kHz mono PCM16, 30 секундээс богино аудио шаардлагатай.',
    );
  const wav = pcm16Wav(new Pcm24To16().push(pcm24));
  const response = await fetchWithBudget(
    fetcher,
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Token: config.CHIMEGE_API_KEY,
        Punctuate: 'true',
      },
      body: new Uint8Array(wav),
    },
    config.REQUEST_TIMEOUT_MS,
    signal,
    'text',
  );
  if (
    typeof response !== 'string' ||
    response.length > 4000 ||
    [...response].some((character) => character.charCodeAt(0) < 32 && !'\t\n\r'.includes(character))
  )
    throw new ApiError(502, 'AUDIO_PROVIDER_RESPONSE', 'Чимэгэ текстийн хариу алдаатай.');
  // JSON/HTML is never a valid successful transcript from this plain-text endpoint.
  if (['<', '{', '['].includes(response.trimStart().charAt(0)))
    throw new ApiError(502, 'AUDIO_PROVIDER_RESPONSE', 'Чимэгэ текстийн хариу алдаатай.');
  return response.trim();
}

/** Ordered, bounded utterance queue. A closed session cancels its active HTTP request. */
export class ChimegeAudioTurns {
  private chunks: Buffer[] = [];
  private inputBytes = 0;
  private queuedBytes = 0;
  private queue: { id: string; segmentId?: string; pcm: Buffer }[] = [];
  private active = 0;
  private output = Promise.resolve();
  private closed = false;
  private controller = new AbortController();
  private previousItemId?: string;
  private readonly speakers = new SessionSpeakers();
  constructor(
    private readonly config: Config,
    private readonly send: (event: TranscriptEvent) => void,
    private readonly fail: (code: string, message: string) => void,
    private readonly fetcher: typeof fetch = fetch,
    private readonly embedSpeaker?: EmbedSpeaker,
    private readonly transcribe: typeof transcribeChimege = transcribeChimege,
  ) {}
  append(bytes: Buffer): void {
    if (this.closed) return;
    if (!bytes.length || bytes.length % 2) {
      this.failure('AUDIO_FORMAT', '24 kHz mono PCM16 аудио шаардлагатай.');
      return;
    }
    if (this.inputBytes + this.queuedBytes + bytes.length > 48000 * (this.config.STT_PROVIDER === 'gemini' ? 60 : 20)) {
      this.failure('AUDIO_BACKPRESSURE', 'Дуу таних дараалал дүүрлээ. Дахин эхлүүлнэ үү.');
      return;
    }
    this.chunks.push(Buffer.from(bytes));
    this.inputBytes += bytes.length;
    // One client utterance must produce one item ID so timestamps stay aligned.
    // Current clients commit at six seconds; retain the fifteen-second limit for older clients.
    if (this.inputBytes > 48000 * 15)
      this.failure('AUDIO_LIMIT', 'Ярианы хэсэг хэт урт байна. Сонсохыг дахин эхлүүлнэ үү.');
  }
  commit(discard = false, segmentId?: string): void {
    if (this.closed) return;
    const chunks = this.chunks;
    const length = this.inputBytes;
    this.chunks = [];
    this.inputBytes = 0;
    if (discard || length < 4800) {
      if (segmentId) this.send({ type: 'transcript.skipped', segmentId });
      return;
    }
    if (this.queue.length >= 8) {
      this.failure('AUDIO_BACKPRESSURE', 'Дуу таних дараалал дүүрлээ. Дахин эхлүүлнэ үү.');
      return;
    }
    this.queue.push({
      id: `${this.config.STT_PROVIDER}-${randomUUID()}`,
      segmentId,
      pcm: Buffer.concat(chunks, length),
    });
    this.queuedBytes += length;
    void this.pump();
  }
  private failure(code: string, message: string): void {
    this.close();
    this.fail(code, message);
  }
  private async pump(): Promise<void> {
    if (this.active >= (this.config.STT_PROVIDER === 'gemini' ? 3 : 1) || this.closed) return;
    const turn = this.queue.shift();
    if (!turn) return;
    this.active++;
    const prior = this.output;
    let delivered!: () => void;
    this.output = new Promise<void>((resolve) => { delivered = resolve; });
    try {
      const text = await this.transcribe(
        this.config,
        turn.pcm,
        this.controller.signal,
        this.fetcher,
      );
      // HTTP calls run concurrently, but transcripts and speaker IDs stay in capture order.
      await prior;
      if (!this.closed && text) {
        const vector = await this.embedSpeaker?.(turn.pcm).catch(() => undefined);
        if (this.closed) return;
        const speakerId = vector && this.speakers.assign(vector);
        this.send({
          type: 'transcript.final',
          itemId: turn.id,
          segmentId: turn.segmentId,
          text,
          previousItemId: this.previousItemId,
          speakerId,
          speakerLabel: speakerId ? `Яригч ${speakerId.slice(8)}` : 'Тодорхойгүй',
          speakerConfidence: 0,
        });
        this.previousItemId = turn.id;
      } else if (!this.closed && turn.segmentId) {
        this.send({ type: 'transcript.skipped', segmentId: turn.segmentId });
      }
    } catch (error) {
      if (!this.closed)
        this.failure(
          error instanceof ApiError ? error.code : 'AUDIO_PROVIDER_ERROR',
          this.config.STT_PROVIDER === 'gemini' ? 'Gemini дуу таних хүсэлт амжилтгүй. Сүлжээ болон API үйлчилгээний эрхээ шалгана уу.' : this.config.STT_PROVIDER === 'local' ? 'Локал дуу таних хүсэлт амжилтгүй. Speech сервер болон моделийг шалгана уу.' : 'Чимэгэ дуу таних хүсэлт амжилтгүй. Токен, сүлжээ болон үйлчилгээний эрхээ шалгана уу.',
        );
    } finally {
      this.queuedBytes = Math.max(0, this.queuedBytes - turn.pcm.length);
      delivered();
      this.active--;
      if (!this.closed) void this.pump();
    }
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.controller.abort();
    this.speakers.clear();
    this.chunks = [];
    this.inputBytes = 0;
    this.queue = [];
    this.queuedBytes = 0;
  }
}
