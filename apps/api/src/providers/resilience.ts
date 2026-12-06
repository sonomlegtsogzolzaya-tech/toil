import { setTimeout as delay } from 'node:timers/promises';
import { ApiError } from '../security/guards.js';
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  constructor(
    private threshold = 3,
    private cooldownMs = 30000,
  ) {}
  check(now = Date.now()) {
    if (this.openUntil > now)
      throw new ApiError(
        503,
        'PROVIDER_COOLDOWN',
        'Үйлчилгээ түр завсарлалаа. Удалгүй дахин оролдоно уу.',
      );
  }
  success() {
    this.failures = 0;
    this.openUntil = 0;
  }
  failure(now = Date.now()) {
    if (++this.failures >= this.threshold) this.openUntil = now + this.cooldownMs;
  }
  quota(now = Date.now()) {
    this.openUntil = now + this.cooldownMs;
  }
}

/** Keep expensive evidence searches bounded without blocking lightweight claim detection. */
export class EvidenceSlots {
  private active = 0;
  private waiters: Array<() => void> = [];
  async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.active >= 2) {
      if (this.waiters.length >= 16)
        throw new ApiError(503, 'EVIDENCE_BUSY', 'Нотолгоо шалгах дараалал дүүрсэн. Дахин оролдоно уу.');
      await new Promise<void>((resolve, reject) => {
        const next = () => { signal.removeEventListener('abort', cancel); resolve(); };
        const cancel = () => { this.waiters = this.waiters.filter(w => w !== next); reject(signal.reason); };
        this.waiters.push(next);
        signal.addEventListener('abort', cancel, { once: true });
      });
    } else this.active++;
    try { signal.throwIfAborted(); return await task(); }
    finally {
      const next = this.waiters.shift();
      if (next) next(); else this.active--;
    }
  }
}
function retryDelayMs(response: Response): number {
  const retryAfter = response.headers.get('Retry-After')?.trim();
  if (retryAfter) {
    if (/^\d+$/u.test(retryAfter)) return Number(retryAfter) * 1000;
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return 200 + Math.floor(Math.random() * 100);
}

export async function fetchWithBudget(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
  format: 'json' | 'text' = 'json',
): Promise<unknown> {
  const deadline = performance.now() + timeoutMs;
  const budget = AbortSignal.timeout(timeoutMs),
    combined = signal ? AbortSignal.any([signal, budget]) : budget;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      combined.throwIfAborted();
      const response = await fetcher(url, { ...init, redirect: 'error', signal: combined });
      if (!response.ok) {
        const wait = retryDelayMs(response);
        await response.body?.cancel();
        if ((response.status === 429 || response.status >= 500) && attempt === 0) {
          if (wait < deadline - performance.now()) {
            await delay(wait, undefined, { signal: combined });
            continue;
          }
        }
        throw new ApiError(
          response.status === 429 ? 429 : 502,
          response.status === 429 ? 'PROVIDER_RATE_LIMIT' : 'PROVIDER_HTTP',
          response.status === 429 ? 'API ашиглалтын хязгаар хүрсэн. Төлөвлөгөө, billing болон quota-г шалгана уу.' : 'Нотолгооны үйлчилгээ хариу өгсөнгүй. Дахин оролдоно уу.',
        );
      }
      const reader = response.body?.getReader();
      if (!reader) throw new ApiError(502, 'PROVIDER_EMPTY', 'Үйлчилгээ хоосон хариу өглөө.');
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 2_000_000) {
          await reader.cancel();
          throw new ApiError(502, 'PROVIDER_LIMIT', 'Үйлчилгээний хариу хэт том байна.');
        }
        chunks.push(value);
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        return format === 'text' ? text : JSON.parse(text);
      } catch {
        throw new ApiError(502, 'PROVIDER_JSON', 'Үйлчилгээний хариуны бүтэц алдаатай.');
      }
    } catch (error) {
      if (combined.aborted)
        throw new ApiError(
          signal?.aborted ? 499 : 504,
          signal?.aborted ? 'CANCELLED' : 'PROVIDER_TIMEOUT',
          signal?.aborted ? 'Хүсэлтийг цуцаллаа.' : 'Хайлт хугацаандаа дууссангүй.',
        );
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, 'PROVIDER_UNAVAILABLE', 'Үйлчилгээнд холбогдож чадсангүй.');
    }
  }
  throw new ApiError(502, 'PROVIDER_UNAVAILABLE', 'Үйлчилгээнд холбогдож чадсангүй.');
}
