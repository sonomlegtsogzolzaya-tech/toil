import type { IncomingMessage } from 'node:http';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Config } from '../config.js';
import { ApiError, WindowLimiter } from './guards.js';
export const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/;
export const isLoopback = (address?: string) => !!address && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
export function localRequest(req: IncomingMessage, config: Config): boolean {
  if (config.NODE_ENV === 'production' || !isLoopback(req.socket.remoteAddress)) return false;
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(`http://${req.headers.host}`).hostname); } catch { return false; }
}
export function studioRequest(req: IncomingMessage, config: Config): boolean {
  if (!localRequest(req, config)) return false;
  if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return false;
  return !req.headers['sec-fetch-site'] || ['same-origin','none'].includes(String(req.headers['sec-fetch-site']));
}
export class LocalPairing {
  private code = '';
  private expires = 0;
  private attempts = new WindowLimiter(6);
  private origins = new Set<string>();
  private readonly path = resolve(process.cwd(), '.tol-origins.json');
  constructor(private config: Config) {}
  async restore(): Promise<void> {
    if (this.config.NODE_ENV !== 'development') return;
    try {
      const value = JSON.parse(await readFile(this.path, 'utf8'));
      if (Array.isArray(value) && value.length <= 100) for (const origin of value) {
        if (typeof origin === 'string' && extensionOrigin.test(origin)) {
          this.origins.add(origin);
          if (!this.config.origins.includes(origin)) this.config.origins.push(origin);
        }
      }
    } catch { /* No pairing state on first launch. */ }
  }
  bootstrap(now = Date.now()) {
    if (!this.code || now >= this.expires) { this.code = String(randomInt(100000, 1000000)); this.expires = now + 5 * 60_000; }
    return { operatorToken: this.config.TOL_API_TOKEN || '', pairingCode: this.code, pairingExpiresAt: new Date(this.expires).toISOString(), pairedExtensions: [...this.origins] };
  }
  async pair(origin: string, code: unknown, now = Date.now()) {
    if (!this.attempts.take(origin, now)) throw new ApiError(429, 'PAIR_LIMIT', 'Холбох оролдлого хэт олон байна. Нэг минут хүлээнэ үү.');
    const valid = typeof code === 'string' && /^\d{6}$/.test(code) && this.code.length === 6 && now < this.expires && timingSafeEqual(Buffer.from(code), Buffer.from(this.code));
    if (!extensionOrigin.test(origin) || !valid) throw new ApiError(403, 'PAIR_CODE', 'Холбох код буруу эсвэл хугацаа нь дууссан. Студиос шинэ код авна уу.');
    this.code = ''; this.expires = 0;
    this.origins.add(origin);
    if (!this.config.origins.includes(origin)) this.config.origins.push(origin);
    await this.save();
    return { ok: true, accessToken: this.config.TOL_API_TOKEN || '', provider: this.config.AI_PROVIDER };
  }
  async revoke(): Promise<string[]> {
    const revoked=[...this.origins];
    this.config.origins = this.config.origins.filter((origin) => !this.origins.has(origin));
    this.origins.clear(); this.code = ''; this.expires = 0; await this.save();
    return revoked;
  }
  private async save(): Promise<void> {
    if (this.config.NODE_ENV !== 'development') return;
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, JSON.stringify([...this.origins]), { mode: 0o600 });
    await rename(temporary, this.path);
  }
}
