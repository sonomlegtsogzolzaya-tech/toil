import { z } from 'zod';
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  TOL_DEMO_ROOT: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  HOST: z.string().default('127.0.0.1'),
  AI_PROVIDER: z.enum(['gemini', 'openai']).optional(),
  STT_PROVIDER: z.enum(['local', 'gemini', 'openai', 'chimege']).optional(),
  STT_LOCAL_PORT: z.coerce.number().int().min(1).max(65535).default(8790),
  CHIMEGE_API_KEY: z.string().optional(),
  SPEAKER_GROUPING: z
    .enum(['on', 'off'])
    .default('on')
    .transform((value) => value === 'on'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z
    .string()
    .regex(/^[a-zA-Z0-9._-]+$/)
    .default('gemini-3.8-flash'),
  GEMINI_TRANSCRIBE_MODEL: z
    .string()
    .regex(/^[a-zA-Z0-9._-]+$/)
    .default('gemini-3.5-transcribe-live'),
  GEMINI_AUDIO_MODEL: z.string().regex(/^[a-zA-Z0-9._-]+$/).default('gemini-3.5-flash-lite'),
  GEMINI_CLAIM_MODEL: z.string().regex(/^[a-zA-Z0-9._-]+$/).optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z
    .string()
    .regex(/^[a-zA-Z0-9._-]+$/)
    .default('gpt-5.5'),
  OPENAI_TRANSCRIBE_MODEL: z.literal('gpt-live-transcribe').default('gpt-live-transcribe'),
  TOL_API_TOKEN: z.string().optional(),
  ALLOWED_ORIGINS: z.string().default('http://localhost:8787,http://127.0.0.1:8787'),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(25000),
  MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(120).default(12),
  MAX_AUDIO_MINUTES: z.coerce.number().int().min(1).max(180).default(30),
});
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const value = envSchema.parse(env);
  const origins = value.ALLOWED_ORIGINS.split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (origins.some((origin) => !/^https?:\/\/[^/]+$|^chrome-extension:\/\/[a-p]{32}$/.test(origin)))
    throw new Error('ALLOWED_ORIGINS requires exact origins, no wildcards');
  if (value.NODE_ENV === 'production' && (!value.TOL_API_TOKEN || value.TOL_API_TOKEN.length < 32))
    throw new Error('Production requires TOL_API_TOKEN of at least 32 characters');
  if (value.NODE_ENV !== 'production' && !['localhost', '127.0.0.1', '::1'].includes(value.HOST))
    throw new Error('Development server must bind to loopback');
  if (value.NODE_ENV === 'production' && origins.some((origin) => origin.startsWith('http:')))
    throw new Error('Production browser origins must use HTTPS');
  const AI_PROVIDER =
    value.AI_PROVIDER ?? (value.GEMINI_API_KEY || !value.OPENAI_API_KEY ? 'gemini' : 'openai');
  const STT_PROVIDER =
    value.STT_PROVIDER ?? (value.NODE_ENV === 'test' ? (value.CHIMEGE_API_KEY?.trim() ? 'chimege' : AI_PROVIDER) : 'gemini');
  if (value.NODE_ENV !== 'test' && STT_PROVIDER !== 'gemini' && STT_PROVIDER !== 'local')
    throw new Error('Use STT_PROVIDER=gemini for Gemini audio recognition.');
  if (value.NODE_ENV === 'production' && STT_PROVIDER !== 'gemini')
    throw new Error('Cloud production requires Gemini API transcription.');
  return { ...value, AI_PROVIDER, STT_PROVIDER, origins };
}
export type Config = ReturnType<typeof loadConfig>;
export function providerKey(config: Config): string | undefined {
  return config.AI_PROVIDER === 'gemini' ? config.GEMINI_API_KEY : config.OPENAI_API_KEY;
}
export function sttProvider(config: Config): 'local' | 'gemini' | 'openai' | 'chimege' {
  return config.STT_PROVIDER;
}
export function sttKey(config: Config): string | undefined {
  return config.STT_PROVIDER === 'local' ? undefined : config.STT_PROVIDER === 'chimege'
    ? config.CHIMEGE_API_KEY
    : config.STT_PROVIDER === 'gemini'
      ? config.GEMINI_API_KEY
      : config.OPENAI_API_KEY;
}
