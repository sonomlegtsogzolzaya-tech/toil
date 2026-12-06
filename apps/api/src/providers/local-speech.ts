import { z } from 'zod';
import type { Config } from '../config.js';
import { ApiError } from '../security/guards.js';
import { Pcm24To16 } from './gemini-audio.js';
import { pcm16Wav } from './chimege.js';

const healthSchema = z.object({
  ready: z.boolean(),
  model: z.string().nullable(),
  device: z.string().nullable(),
  error: z.string().nullable(),
});
const responseSchema = z.object({ text: z.string().max(4000) });
const endpoint = (config: Config) => `http://127.0.0.1:${config.STT_LOCAL_PORT}`;

export async function localSpeechHealth(config: Config, fetcher: typeof fetch = fetch) {
  try {
    const response = await fetcher(endpoint(config) + '/health', {
      signal: AbortSignal.timeout(1500),
      redirect: 'error',
    });
    if (response.ok) {
      const result = healthSchema.safeParse(await response.json());
      if (result.success) return result.data;
    }
  } catch {}
  return { ready: false, model: null, device: null, error: 'Local speech service unreachable.' };
}

export async function transcribeLocal(
  config: Config,
  pcm24: Buffer,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  if (!pcm24.length || pcm24.length % 2 || pcm24.length > 48000 * 15)
    throw new ApiError(400, 'AUDIO_FORMAT', 'Аудионы формат буруу байна.');
  return transcribeWav(config, pcm16Wav(new Pcm24To16().push(pcm24)), signal, fetcher);
}

export async function transcribeWav(config: Config, wav: Buffer, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<string> {
  if (wav.length < 44 || wav.length > 480128 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE')
    throw new ApiError(400, 'AUDIO_FORMAT', '16 kHz mono PCM16 WAV шаардлагатай.');
  const budget = AbortSignal.timeout(config.REQUEST_TIMEOUT_MS);
  const response = await fetcher(endpoint(config) + '/transcribe', {
    method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'audio/wav' },
    body: new Uint8Array(wav),
    signal: signal ? AbortSignal.any([signal, budget]) : budget,
  }).catch(() => { throw new ApiError(502, 'AUDIO_CONNECTION', 'Локал дуу танигчтай холбогдсонгүй.'); });
  if (response.status === 400) throw new ApiError(400, 'AUDIO_FORMAT', '16 kHz mono PCM16 WAV шаардлагатай.');
  if (response.status === 503) throw new ApiError(503, 'AUDIO_UNAVAILABLE', 'Дуу танигч түр бэлэн биш байна.');
  if (!response.ok)
    throw new ApiError(502, 'AUDIO_PROVIDER_ERROR', 'Локал дуу танигч аудиог боловсруулж чадсангүй.');
  const result = responseSchema.safeParse(await response.json());
  if (!result.success) throw new ApiError(502, 'AUDIO_PROVIDER_RESPONSE', 'Дуу танигчийн хариу буруу байна.');
  return result.data.text.trim();
}
