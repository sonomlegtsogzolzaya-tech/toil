import { randomBytes } from 'node:crypto';
import { emitKeypressEvents } from 'node:readline';
import {
  assertNodeVersion,
  writeLocalEnv,
  readLocalEnv,
  validChimegeToken,
  validGeminiKey,
  localPort,
} from './local-env.mjs';

const chimege = process.argv.includes('--chimege');
const provider = chimege ? 'Chimege' : 'Gemini';
const option = chimege ? 'CHIMEGE_API_KEY' : 'GEMINI_API_KEY';
const valid = chimege ? validChimegeToken : validGeminiKey;

function maskedKey(hasExistingKey) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error(`Run the ${provider} setup in a terminal to enter your credential privately.`);
  console.log(
    chimege
      ? 'Get your Chimege token from https://console.chimege.com/'
      : 'Get your Gemini API key from https://aistudio.google.com/apikey',
  );
  console.log("The credential is stored only in this folder's private .env file.");
  process.stdout.write(
    `${provider} credential${hasExistingKey ? ' (Enter keeps current one)' : ''}: `,
  );
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolveKey, reject) => {
    let value = '';
    const finish = (error) => {
      process.stdin.off('keypress', onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolveKey(value);
    };
    const onKey = (text, key = {}) => {
      if (key.ctrl && key.name === 'c') return finish(new Error('Setup cancelled.'));
      if (key.name === 'return' || key.name === 'enter') return finish();
      if (key.name === 'backspace') {
        if (value.length) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
        return;
      }
      if (key.ctrl || key.meta || !text) return;
      for (const character of text) {
        if (value.length < 513 && character >= ' ' && character !== '\x7f') {
          value += character;
          process.stdout.write('*');
        }
      }
    };
    process.stdin.on('keypress', onKey);
  });
}

try {
  assertNodeVersion();
  if (process.argv.includes('--help')) {
    console.log('node scripts/setup.mjs [--chimege] [--ensure]');
    console.log('Interactive, masked setup for Gemini or Chimege. No provider request is sent.');
    console.log('--ensure asks for a key only when none is configured.');
  } else {
    const current = await readLocalEnv();
    const existingKey = current[option] ?? process.env[option] ?? '';
    let key = existingKey;
    if (!process.argv.includes('--ensure') || !valid(existingKey)) {
      const entered = await maskedKey(valid(existingKey));
      key = entered || existingKey;
    }
    if (!valid(key)) throw new Error(`The ${provider} credential format is invalid.`);
    if (chimege) {
      await writeLocalEnv({ ...current, STT_PROVIDER: 'chimege', CHIMEGE_API_KEY: key });
      console.log('Chimege configured. Restart Toil to use the token.');
    } else {
      const port = localPort(current);
      const token =
        current.TOL_API_TOKEN && current.TOL_API_TOKEN.length >= 32
          ? current.TOL_API_TOKEN
          : randomBytes(32).toString('hex');
      const origins = new Set(
        (current.ALLOWED_ORIGINS || '')
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      );
      origins.add(`http://127.0.0.1:${port}`);
      origins.add(`http://localhost:${port}`);
      const values = {
        ...current,
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: String(port),
        AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: key,
        GEMINI_MODEL: current.GEMINI_MODEL || 'gemini-3.8-flash',
        GEMINI_TRANSCRIBE_MODEL: current.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe-live',
        TOL_API_TOKEN: token,
        ALLOWED_ORIGINS: [...origins].join(','),
        REQUEST_TIMEOUT_MS: current.REQUEST_TIMEOUT_MS || '25000',
        MAX_REQUESTS_PER_MINUTE: current.MAX_REQUESTS_PER_MINUTE || '30',
        MAX_AUDIO_MINUTES: current.MAX_AUDIO_MINUTES || '30',
      };
      await writeLocalEnv(values);
      console.log('Gemini configured. The key and operator token are not printed.');
      console.log(
        'Run START-TOIL.command on Mac or START-TOIL.cmd on Windows. Use the local pairing code to connect Chrome.',
      );
      console.log('Run node scripts/doctor.mjs for a model-access check without generation.');
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
