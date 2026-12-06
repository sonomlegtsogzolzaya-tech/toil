import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { parseEnv } from 'node:util';
import { loadConfig } from '../apps/api/src/config.js';
import { pcm16Wav } from '../apps/api/src/providers/chimege.js';
import { createApp } from '../apps/api/src/server.js';

async function stage() {
  const directory = await mkdtemp(join(tmpdir(), 'toil-live-test-'));
  await mkdir(join(directory, 'scripts'));
  await mkdir(join(directory, 'node_modules'));
  for (const name of ['verify-live.mjs', 'local-env.mjs', 'setup.mjs'])
    await copyFile(resolve('scripts', name), join(directory, 'scripts', name));
  await symlink(resolve('node_modules/ws'), join(directory, 'node_modules/ws'), 'junction');
  return directory;
}

async function run(cwd: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000,
  });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => {
    output += text;
  });
  child.stderr.setEncoding('utf8').on('data', (text: string) => {
    output += text;
  });
  const [code] = await once(child, 'close');
  return { code, output };
}

test('Chimege setup preserves independent evidence keys and writes a private configuration', async () => {
  const directory = await stage();
  try {
    const path = join(directory, '.env');
    await writeFile(path, 'AI_PROVIDER=openai\nOPENAI_API_KEY=provider-placeholder\nPORT=8123\n');
    const token = 'chimege-fixture+/=';
    const result = await run(directory, ['scripts/setup.mjs', '--chimege', '--ensure'], {
      ...process.env,
      CHIMEGE_API_KEY: token,
    });
    assert.equal(result.code, 0, result.output);
    assert.ok(!result.output.includes(token));
    assert.deepEqual({ ...parseEnv(await readFile(path, 'utf8')) }, {
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: 'provider-placeholder',
      PORT: '8123',
      STT_PROVIDER: 'chimege',
      CHIMEGE_API_KEY: token,
    });
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('one live verification command traverses the real Toil API with simulated upstream providers', async () => {
  const directory = await stage();
  const mongolian = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
  const source = 'https://mongolia.un.org/en/about/about-the-un';
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const credentials = { CHIMEGE_API_KEY: 'chimege-fixture', GEMINI_API_KEY: 'gemini-fixture' };
  const config = loadConfig({
    ...credentials,
    NODE_ENV: 'test',
    SPEAKER_GROUPING: 'off',
    TOL_API_TOKEN: 'local-operator-fixture',
  });
  globalThis.fetch = async (url, options) => {
    const address = String(url);
    if (address === 'https://api.chimege.com/v1.2/transcribe') {
      calls.push('transcription');
      assert.equal(new Headers(options?.headers).get('Token'), credentials.CHIMEGE_API_KEY);
      const audio = Buffer.from(options?.body as Uint8Array);
      assert.equal(audio.readUInt32LE(24), 16000);
      assert.equal(audio.readUInt32LE(40), 32000);
      return new Response(mongolian);
    }
    assert.equal(address, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(new Headers(options?.headers).get('x-goog-api-key'), credentials.GEMINI_API_KEY);
    const body = JSON.parse(String(options?.body));
    if (!body.tools) {
      calls.push('extraction');
      assert.equal(JSON.parse(body.input).text, mongolian);
      return Response.json({
        status: 'completed',
        steps: [
          {
            type: 'model_output',
            content: [
              {
                type: 'text',
                text: JSON.stringify({ claims: [{ quote: mongolian, kind: 'historical' }] }),
              },
            ],
          },
        ],
      });
    }
    calls.push('evidence');
    const text = JSON.stringify({
      verdict: 'SUPPORTED',
      reasonMn: 'Албан эх сурвалж дэмжиж байна.',
      explanationMn: mongolian,
      missingEvidence: [],
      evidence: [{ url: source, stance: 'supports', summaryMn: mongolian }],
    });
    return Response.json({
      status: 'completed',
      steps: [
        { type: 'google_search_call', id: 'search', arguments: { queries: ['НҮБ Монгол 1961'] } },
        {
          type: 'google_search_result',
          call_id: 'search',
          result: [
            { search_suggestions: '<a href="https://www.google.com/search?q=Mongolia">НҮБ</a>' },
          ],
        },
        { type: 'url_context_call', id: 'read', arguments: { urls: [source] } },
        {
          type: 'url_context_result',
          call_id: 'read',
          result: [{ url: source, status: 'success' }],
        },
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'url_citation',
                  url: source,
                  start_index: 0,
                  end_index: Buffer.byteLength(text),
                },
              ],
            },
          ],
        },
      ],
    });
  };
  const app = createApp(config);
  app.server.listen(0, '127.0.0.1');
  try {
    await once(app.server, 'listening');
    const { port } = app.server.address() as { port: number };
    await writeFile(join(directory, 'fixture.wav'), pcm16Wav(Buffer.alloc(32000)));
    const result = await run(
      directory,
      [
        'scripts/verify-live.mjs',
        'fixture.wav',
        '--expect-text',
        'Монгол Улс',
        '--expect-verdict',
        'SUPPORTED',
      ],
      { ...process.env, PORT: String(port), TOL_API_TOKEN: config.TOL_API_TOKEN },
    );
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /Live verification passed.*SUPPORTED/);
    assert.deepEqual(calls, ['transcription', 'extraction', 'evidence']);
    assert.ok(!result.output.includes(mongolian));
    assert.ok(!result.output.includes(config.TOL_API_TOKEN!));
  } finally {
    await app.close();
    globalThis.fetch = originalFetch;
    await rm(directory, { recursive: true, force: true });
  }
});

test('Chimege verification runs with only a speech token and skips evidence requests', async () => {
  const directory = await stage();
  const originalFetch = globalThis.fetch;
  const token = 'chimege-speech-only-fixture';
  const speech = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
  const requests: string[] = [];
  globalThis.fetch = async (url, options) => {
    requests.push(String(url));
    assert.equal(String(url), 'https://api.chimege.com/v1.2/transcribe');
    assert.equal(new Headers(options?.headers).get('Token'), token);
    return new Response(speech);
  };
  const app = createApp(
    loadConfig({ NODE_ENV: 'test', CHIMEGE_API_KEY: token, SPEAKER_GROUPING: 'off' }),
  );
  try {
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const { port } = app.server.address() as { port: number };
    await writeFile(join(directory, 'fixture.wav'), pcm16Wav(Buffer.alloc(32000)));
    const args = ['scripts/verify-live.mjs', 'fixture.wav', '--expect-text', 'Монгол Улс'];
    const environment = { ...process.env, PORT: String(port) };
    const unconfigured = await run(directory, args, environment);
    assert.equal(unconfigured.code, 1, unconfigured.output);
    assert.match(unconfigured.output, /No audio was sent/);
    assert.deepEqual(requests, []);
    const result = await run(directory, [...args, '--transcription-only'], environment);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /Chimege transcription verification passed/);
    assert.ok(!result.output.includes(speech));
    assert.ok(!result.output.includes(token));
    assert.deepEqual(requests, ['https://api.chimege.com/v1.2/transcribe']);
  } finally {
    await app.close();
    globalThis.fetch = originalFetch;
    await rm(directory, { recursive: true, force: true });
  }
});
