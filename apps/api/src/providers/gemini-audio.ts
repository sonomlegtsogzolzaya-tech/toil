import { randomUUID } from 'node:crypto';
import type { TranscriptEvent } from '../../../../packages/contracts/src/index.js';

/** Streaming 24 kHz -> 16 kHz PCM16 area resampler. Carry crosses packet boundaries. */
export class Pcm24To16 {
  private carry: number[] = [];
  push(bytes: Buffer): Buffer {
    const values = this.carry;
    for (let at = 0; at < bytes.length; at += 2) values.push(bytes.readInt16LE(at));
    const count = Math.floor(values.length / 3);
    const output = Buffer.allocUnsafe(count * 4);
    for (let group = 0; group < count; group++) {
      const offset = group * 3;
      output.writeInt16LE(Math.round((values[offset] * 2 + values[offset + 1]) / 3), group * 4);
      output.writeInt16LE(
        Math.round((values[offset + 1] + values[offset + 2] * 2) / 3),
        group * 4 + 2,
      );
    }
    this.carry = values.slice(count * 3);
    return output;
  }
  reset(): void {
    this.carry = [];
  }
}

interface SpeechTurn {
  id: string;
  segmentId?: string;
  chunks: Buffer[];
  bytes: number;
  committed: boolean;
  discard: boolean;
  interim: string;
}

/**
 * Gemini returns replacement hypotheses without item IDs. Keep only one provider activity
 * outstanding; following turns remain in a bounded memory queue until its final arrives.
 * Model output is deliberately ignored. No transcript is inferred from turnComplete.
 */
export class GeminiAudioTurns {
  private input?: SpeechTurn;
  private inFlight?: SpeechTurn;
  private queue: SpeechTurn[] = [];
  private readonly resampler = new Pcm24To16();
  private bufferedBytes = 0;
  private previousItemId?: string;
  private finalTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  constructor(
    private readonly sendProvider: (event: object) => void,
    private readonly sendClient: (event: TranscriptEvent) => void,
    private readonly fail: (code: string, message: string) => void,
    private readonly finalTimeoutMs = 15000,
  ) {}
  append(bytes: Buffer): void {
    if (this.closed) return;
    if (!this.input) {
      if (this.queue.length >= 8) {
        this.fail(
          'AUDIO_BACKPRESSURE',
          'Дуу таних үйлчилгээ удааширлаа. Сонсохыг дахин эхлүүлнэ үү.',
        );
        return;
      }
      this.input = {
        id: `gemini-${randomUUID()}`,
        chunks: [],
        bytes: 0,
        committed: false,
        discard: false,
        interim: '',
      };
      this.queue.push(this.input);
      this.resampler.reset();
    }
    const pcm = this.resampler.push(bytes);
    this.input.bytes += bytes.length;
    if (pcm.length) {
      if (this.input === this.inFlight) this.audio(pcm);
      else {
        this.input.chunks.push(pcm);
        this.bufferedBytes += pcm.length;
        if (this.bufferedBytes > 320000) {
          this.fail('AUDIO_BACKPRESSURE', 'Дуу таних буфер дүүрлээ. Сонсохыг дахин эхлүүлнэ үү.');
          return;
        }
      }
    }
    this.pump();
  }
  commit(discard = false, segmentId?: string): void {
    if (this.closed) return;
    if (!this.input) {
      if (segmentId) this.sendClient({ type: 'transcript.skipped', segmentId });
      return;
    }
    const turn = this.input;
    turn.committed = true;
    turn.segmentId = segmentId;
    turn.discard = discard || turn.bytes < 4800;
    this.input = undefined;
    this.resampler.reset();
    if (turn === this.inFlight) this.endActivity();
    else this.pump();
  }
  private pump(): void {
    if (this.inFlight || this.closed) return;
    while (this.queue[0]?.discard && this.queue[0].committed) {
      const skipped = this.queue.shift()!;
      if (skipped.segmentId)
        this.sendClient({ type: 'transcript.skipped', segmentId: skipped.segmentId });
      this.bufferedBytes -= skipped.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    }
    const turn = this.queue.shift();
    if (!turn) return;
    this.inFlight = turn;
    this.sendProvider({ realtimeInput: { activityStart: {} } });
    if (this.closed) return;
    for (const chunk of turn.chunks) {
      this.bufferedBytes -= chunk.length;
      this.audio(chunk);
      if (this.closed) return;
    }
    turn.chunks = [];
    if (turn.committed) this.endActivity();
  }
  private audio(bytes: Buffer): void {
    this.sendProvider({
      realtimeInput: {
        audio: { data: bytes.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
      },
    });
  }
  private endActivity(): void {
    if (this.closed) return;
    this.sendProvider({ realtimeInput: { activityEnd: {} } });
    if (this.closed) return;
    clearTimeout(this.finalTimer);
    this.finalTimer = setTimeout(
      () =>
        this.fail(
          'AUDIO_FINAL_TIMEOUT',
          'Ярианы эцсийн текст хугацаандаа ирсэнгүй. Дахин эхлүүлнэ үү.',
        ),
      this.finalTimeoutMs,
    );
  }
  handle(content: Record<string, unknown>): void {
    const turn = this.inFlight;
    if (!turn || this.closed) return;
    const partial = content.interimInputTranscription;
    if (
      partial &&
      typeof partial === 'object' &&
      typeof (partial as { text?: unknown }).text === 'string'
    ) {
      const text = (partial as { text: string }).text.slice(0, 4000);
      if (text !== turn.interim && !turn.discard) {
        turn.interim = text;
        this.sendClient({ type: 'transcript.delta', itemId: turn.id, delta: text, replace: true });
      }
    }
    const finalized = content.inputTranscription;
    if (
      !finalized ||
      typeof finalized !== 'object' ||
      typeof (finalized as { text?: unknown }).text !== 'string'
    )
      return;
    // Only explicit activityEnd closes this utterance. Early final data stays a preview;
    // this avoids moving the next client segment onto an activity that is still active.
    const text = (finalized as { text: string }).text.slice(0, 4000);
    if (!turn.committed) {
      if (!turn.discard && text !== turn.interim) {
        turn.interim = text;
        this.sendClient({ type: 'transcript.delta', itemId: turn.id, delta: text, replace: true });
      }
      return;
    }
    clearTimeout(this.finalTimer);
    this.finalTimer = undefined;
    if (!turn.discard && text.trim()) {
      this.sendClient({
        type: 'transcript.final',
        itemId: turn.id,
        segmentId: turn.segmentId,
        text,
        previousItemId: this.previousItemId,
        speakerLabel: 'Тодорхойгүй',
        speakerConfidence: 0,
      });
      this.previousItemId = turn.id;
    } else if (turn.segmentId || turn.interim) {
      this.sendClient({ type: 'transcript.skipped', itemId: turn.id, segmentId: turn.segmentId });
    }
    this.inFlight = undefined;
    this.pump();
  }
  close(): void {
    this.closed = true;
    clearTimeout(this.finalTimer);
    this.queue = [];
    this.input = undefined;
    this.inFlight = undefined;
    this.bufferedBytes = 0;
    this.resampler.reset();
  }
}
