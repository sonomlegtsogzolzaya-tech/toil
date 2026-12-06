import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('..', import.meta.url));

export function assertNodeVersion() {
  if (Number(process.versions.node.split('.')[0]) < 22)
    throw new Error('Install Node.js 22 or newer, then run START-TOL.cmd again.');
}

export async function readLocalEnv() {
  try {
    return parseEnv((await readFile(resolve(projectRoot, '.env'), 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Cannot read local .env. Check its format and file permissions.', {
      cause: error,
    });
  }
}

export function serializeEnv(values) {
  return (
    '# TOL AI local configuration. Keep this file private. Never share or upload it.\n' +
    Object.entries(values)
      .map(([name, value]) => {
        if (!/^[A-Z][A-Z0-9_]*$/.test(name) || /[\r\n\0]/.test(value))
          throw new Error('Unsupported .env value. Keep values on one line.');
        const quote = value.includes("'") ? '"' : "'";
        if (value.includes(quote)) throw new Error('Unsupported quotes in .env value.');
        return `${name}=${quote}${value}${quote}`;
      })
      .join('\n') +
    '\n'
  );
}

export async function writeLocalEnv(values) {
  const staging = await mkdtemp(resolve(projectRoot, '.toil-env-'));
  try {
    const file = resolve(staging, '.env');
    await writeFile(file, serializeEnv(values), { mode: 0o600 });
    await rename(file, resolve(projectRoot, '.env'));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function validChimegeToken(value) {
  return typeof value === 'string' && /^[!-~]{1,512}$/.test(value) && !/['"]/.test(value);
}

export function validGeminiKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(value);
}

export function providerSettings(env) {
  const keys = {
    gemini: env.GEMINI_API_KEY,
    openai: env.OPENAI_API_KEY,
    chimege: env.CHIMEGE_API_KEY,
  };
  const provider = env.AI_PROVIDER ?? (keys.gemini || !keys.openai ? 'gemini' : 'openai');
  const audioProvider = env.NODE_ENV === 'test' ? (env.STT_PROVIDER ?? (keys.chimege?.trim() ? 'chimege' : provider)) : (env.STT_PROVIDER ?? 'gemini');
  return {
    provider,
    audioProvider,
    liveConfigured: Boolean(keys[provider]?.trim()),
    ...(audioProvider === 'local' ? {} : {audioConfigured: Boolean(keys[audioProvider]?.trim())}),
  };
}

export function localPort(env) {
  const value = Number(env.PORT || 8787);
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    throw new Error('PORT must be an integer between 1 and 65535 in .env.');
  return value;
}
