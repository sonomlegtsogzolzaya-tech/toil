import { timingSafeEqual, createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Config } from '../config.js';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function authorized(token: string | undefined, config: Config): boolean {
  if (!config.TOL_API_TOKEN) return config.NODE_ENV !== 'production';
  const actual = createHash('sha256')
      .update(token ?? '')
      .digest(),
    expected = createHash('sha256').update(config.TOL_API_TOKEN).digest();
  return timingSafeEqual(actual, expected);
}
export function originAllowed(origin: string | undefined, config: Config): boolean {
  // Non-browser clients still require the bearer token when configured.
  return !origin || config.origins.includes(origin);
}
export function requestToken(req: IncomingMessage): string | undefined {
  const value = req.headers.authorization;
  return value?.startsWith('Bearer ') ? value.slice(7) : undefined;
}
export class WindowLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private limit: number,
    private windowMs = 60000,
    private maxKeys = 10000,
  ) {}
  take(key: string, now = Date.now()): boolean {
    for (const [id, item] of this.buckets) if (item.resetAt <= now) this.buckets.delete(id);
    let item = this.buckets.get(key);
    if (!item) {
      if (this.buckets.size >= this.maxKeys) return false;
      item = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, item);
    }
    if (item.count >= this.limit) return false;
    item.count++;
    return true;
  }
}
/** Stores only keyed hashes with a short expiry; session end explicitly clears them. */
export class SessionDeduper {
  private entries = new Map<string, { expires: number; session: string }>();
  constructor(
    private ttlMs = 120000,
    private limit = 5000,
  ) {}
  reserve(scope: string, sessionId: string, textKey: string, now = Date.now()): string | null {
    for (const [key, value] of this.entries) if (value.expires <= now) this.entries.delete(key);
    const session = createHash('sha256').update(`${scope}\0${sessionId}`).digest('hex');
    const hash = createHash('sha256').update(`${session}\0${textKey}`).digest('hex');
    if (this.entries.has(hash)) return null;
    if (this.entries.size >= this.limit) {
      const first = this.entries.keys().next().value;
      if (first) this.entries.delete(first);
    }
    this.entries.set(hash, { expires: now + this.ttlMs, session });
    return hash;
  }
  release(hash: string) {
    this.entries.delete(hash);
  }
  clear(scope: string, sessionId: string) {
    const session = createHash('sha256').update(`${scope}\0${sessionId}`).digest('hex');
    for (const [key, value] of this.entries)
      if (value.session === session) this.entries.delete(key);
  }
  get size() {
    return this.entries.size;
  }
}
export async function readJson(req: IncomingMessage, maxBytes = 20000): Promise<unknown> {
  if (!req.headers['content-type']?.startsWith('application/json'))
    throw new ApiError(415, 'CONTENT_TYPE', 'JSON хүсэлт шаардлагатай.');
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new ApiError(413, 'BODY_LIMIT', 'Хүсэлтийн хэмжээ хэтэрлээ.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'JSON бүтэц алдаатай.');
  }
}
