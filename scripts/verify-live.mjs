import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, TextDecoder } from 'node:util';
import WebSocket from 'ws';
import { assertNodeVersion, localPort, readLocalEnv } from './local-env.mjs';

const verdicts = [
  'SUPPORTED',
  'MOSTLY_SUPPORTED',
  'MIXED_OR_MISLEADING',
  'CONTRADICTED',
  'INSUFFICIENT_EVIDENCE',
];

function label(text) {
  return text
    .normalize('NFC')
    .toLocaleLowerCase('mn')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function containsPhrase(text, phrase) {
  return typeof text === 'string' && ` ${label(text)} `.includes(` ${phrase} `);
}

async function loadWav(path) {
  const file = await open(path, 'r');
  try {
    const max = 6_000_000;
    const bytes = Buffer.alloc(max + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > max) throw new Error('Use a PCM16 WAV clip no longer than 15 seconds.');
    return pcm24(bytes.subarray(0, size));
  } finally {
    await file.close();
  }
}

function pcm24(wav) {
  const invalid = new Error('Use a mono or stereo 16-bit PCM WAV lasting 1–15 seconds.');
  if (
    wav.length < 44 ||
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 12) !== 'WAVE'
  )
    throw invalid;
  let format, audio;
  const end = wav.readUInt32LE(4) + 8;
  if (end > wav.length) throw invalid;
  for (let offset = 12; offset + 8 <= end;) {
    const name = wav.toString('ascii', offset, offset + 4);
    const length = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > end) throw invalid;
    if (name === 'fmt ' && !format) format = wav.subarray(start, start + length);
    if (name === 'data' && !audio) audio = wav.subarray(start, start + length);
    offset = start + length + (length % 2);
  }
  if (
    !format ||
    format.length < 16 ||
    !audio ||
    format.readUInt16LE(0) !== 1 ||
    format.readUInt16LE(14) !== 16
  )
    throw invalid;
  const channels = format.readUInt16LE(2),
    rate = format.readUInt32LE(4);
  const stride = channels * 2;
  if (
    ![1, 2].includes(channels) ||
    rate < 8000 ||
    rate > 96000 ||
    format.readUInt16LE(12) !== stride ||
    audio.length % stride !== 0
  )
    throw invalid;
  const frames = audio.length / stride;
  if (frames < rate || frames > rate * 15) throw invalid;
  const pcm = Buffer.alloc(Math.floor((frames * 24000) / rate) * 2);
  function sample(index) {
    const offset = Math.min(index, frames - 1) * stride;
    return channels === 1
      ? audio.readInt16LE(offset)
      : (audio.readInt16LE(offset) + audio.readInt16LE(offset + 2)) / 2;
  }
  for (let frame = 0; frame * 2 < pcm.length; frame++) {
    const index = (frame * rate) / 24000;
    const left = Math.floor(index);
    pcm.writeInt16LE(
      Math.round(sample(left) + (sample(left + 1) - sample(left)) * (index - left)),
      frame * 2,
    );
  }
  return pcm;
}

async function capture(endpoint, token, pcm) {
  const id = randomUUID();
  const signal = globalThis.AbortSignal.timeout(85000);
  const socket = new WebSocket(endpoint.replace(/^http:/, 'ws:') + '/api/audio', {
    maxPayload: 128000,
    handshakeTimeout: 5000,
  });
  let audioStartedAt = 0;
  let firstPartial = false;
  async function upload() {
    audioStartedAt = performance.now();
    // Use the same 20 ms PCM frames as the studio and extension.
    for (let offset = 0; offset < pcm.length; offset += 960) {
      signal.throwIfAborted();
      if (socket.readyState !== WebSocket.OPEN)
        throw new Error('Audio connection closed while streaming.');
      socket.send(pcm.subarray(offset, offset + 960));
      await delay(20, undefined, { signal });
    }
    socket.send(JSON.stringify({ type: 'commit', segmentId: id }));
  }
  try {
    return await new Promise((resolve, reject) => {
      let ready = false;
      signal.addEventListener(
        'abort',
        () => reject(new Error('Timed out waiting for local transcription.')),
        { once: true },
      );
      socket.on('error', () => reject(new Error('Could not connect to the local audio endpoint.')));
      socket.once('close', () =>
        reject(new Error('Audio connection closed before a transcript arrived.')),
      );
      socket.once('open', () =>
        socket.send(
          JSON.stringify({
            type: 'start',
            language: 'mn',
            ...(token ? { token } : {}),
          }),
        ),
      );
      socket.on('message', (data, binary) => {
        if (binary) return;
        let event;
        try {
          event = JSON.parse(data.toString());
        } catch {
          reject(new Error('Invalid response from the audio endpoint.'));
          return;
        }
        if (event?.type === 'ready' && !ready) {
          ready = true;
          void upload().catch(reject);
        } else if (event?.type === 'error') {
          reject(new Error(`Audio check failed (${safeCode(event.code)}).`));
        } else if (event?.type === 'transcript.delta' && !firstPartial && audioStartedAt && event.delta?.trim()) {
          firstPartial = true;
          console.log(`First live caption: ${Math.round(performance.now() - audioStartedAt)} ms after audio started.`);
        } else if (event?.segmentId === id) {
          if (event.type === 'transcript.skipped')
            reject(new Error('No speech was recognized in this clip.'));
          if (event.type === 'transcript.final' && typeof event.text === 'string')
            resolve(event.text);
        }
      });
    });
  } finally {
    socket.terminate();
  }
}

function safeCode(value) {
  return typeof value === 'string' && /^[A-Z0-9_]{1,64}$/.test(value) ? value : 'UNKNOWN';
}

async function check(endpoint, token, text, provider, phrase, expectedVerdict) {
  const response = await globalThis.fetch(endpoint + '/api/check/stream', {
    method: 'POST',
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(135000),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      text,
      mode: 'live',
      extractClaims: true,
      sessionId: randomUUID(),
      videoTimestampMs: 0,
    }),
  });
  if (!response.ok || !response.body)
    throw new Error(`Evidence endpoint returned HTTP ${response.status}.`);
  const decoder = new TextDecoder();
  const sourced = [];
  let buffer = '',
    receivedBytes = 0;
  function consume(line) {
    if (!line.trim()) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error('Invalid response from the evidence endpoint.');
    }
    if (!event || typeof event !== 'object')
      throw new Error('Invalid response from the evidence endpoint.');
    if (event.type === 'error') throw new Error(`Evidence check failed (${safeCode(event.code)}).`);
    if (event.type === 'skipped')
      throw new Error('No checkable claim was extracted from the transcription.');
    const result = event.result;
    if (
      event.type === 'result' &&
      containsPhrase(event.claim?.originalText, phrase) &&
      result?.demo !== true &&
      result?.status === 'grounded' &&
      result.modelInfo?.provider === provider &&
      verdicts.includes(result.verdict) &&
      Array.isArray(result.evidence) &&
      result.evidence.some(({ url }) => typeof url === 'string' && url.startsWith('https://'))
    )
      sourced.push(result.verdict);
  }
  for await (const chunk of response.body) {
    receivedBytes += chunk.length;
    if (receivedBytes > 1_048_576) throw new Error('Evidence response exceeded its size limit.');
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    lines.forEach(consume);
  }
  consume(buffer + decoder.decode());
  if (!sourced.length)
    throw new Error(
      'No claim matching the expected phrase received a grounded verdict with a source.',
    );
  if (expectedVerdict && !sourced.includes(expectedVerdict))
    throw new Error(`Expected ${expectedVerdict}, received ${sourced.join(', ')}.`);
  return sourced;
}

try {
  assertNodeVersion();
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      'expect-text': { type: 'string' },
      'expect-verdict': { type: 'string' },
      'transcription-only': { type: 'boolean' },
      'local-speech': { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'node scripts/verify-live.mjs recording.wav [--local-speech] --expect-text "Монгол Улс" [--expect-verdict SUPPORTED | --transcription-only]',
    );
    console.log(
      'Uses local PyTorch transcription. Unless --transcription-only is set, also checks evidence. Evidence provider charges may apply.',
    );
  } else {
    const phrase = label(values['expect-text'] || '');
    if (positionals.length !== 1 || phrase.length < 3 || !/\p{Script=Cyrillic}/u.test(phrase))
      throw new Error(
        'Specify a WAV file and its expected Mongolian phrase with --expect-text. See --help.',
      );
    const verdict = values['expect-verdict'];
    const transcriptionOnly = values['transcription-only'];
    if (verdict && !verdicts.includes(verdict))
      throw new Error('Unrecognized --expect-verdict value.');
    if (transcriptionOnly && verdict)
      throw new Error('--expect-verdict requires evidence verification.');
    const pcm = await loadWav(positionals[0]);
    const env = values['local-speech'] ? { PORT: process.env.PORT || '8788' } : { ...process.env, ...(await readLocalEnv()) };
    const endpoint = `http://127.0.0.1:${localPort(env)}`;
    const health = await globalThis
      .fetch(endpoint + '/api/health', {
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(5000),
      })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!health?.ok) throw new Error('Start Toil locally before running live verification.');
    if (values['local-speech'] && (health.audioProvider !== 'local' || health.liveConfigured))
      throw new Error('Start START-TOIL-LOCAL first. No audio was sent.');
    const legacyTest = health.exampleMode === true && health.audioProvider === 'chimege';
    if ((!legacyTest && !['local','gemini'].includes(health.audioProvider)) || !health.audioConfigured)
      throw new Error('Start the local speech model first. No audio was sent.');
    if (
      !transcriptionOnly &&
      (!health.liveConfigured || !['gemini', 'openai'].includes(health.provider))
    )
      throw new Error(
        'Configure Gemini or OpenAI for evidence search, then restart Toil. No audio was sent.',
      );
    console.log(`Verifying Mongolian audio through Toil API (${health.audioProvider})…`);
    const token = env.TOL_API_TOKEN || '';
    const text = await capture(endpoint, token, pcm);
    if (!containsPhrase(text, phrase))
      throw new Error('The transcript did not contain the expected Mongolian phrase.');
    if (transcriptionOnly) {
      console.log(`${legacyTest ? 'Chimege' : 'Local'} transcription verification passed. The expected phrase matched.`);
    } else {
      console.log('Local transcript matched. Checking claims and source links…');
      const sourced = await check(endpoint, token, text, health.provider, phrase, verdict);
      console.log(`Live verification passed. Sourced verdicts: ${sourced.join(', ')}.`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
