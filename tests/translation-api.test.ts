import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { createApp } from '../apps/api/src/server.js';
import { loadConfig } from '../apps/api/src/config.js';

type Translator = NonNullable<Parameters<typeof createApp>[2]>;
async function start(env: NodeJS.ProcessEnv = {}, translator?: Translator) {
  const config = loadConfig({ NODE_ENV: 'test', ...env });
  const app = createApp(config, undefined, translator);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const port = (app.server.address() as { port: number }).port;
  return { ...app, url: `http://127.0.0.1:${port}` };
}
function post(url: string, body: unknown, token?: string) {
  return fetch(`${url}/api/translate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

test('translation route authenticates and validates before calling Gemini', async () => {
  const seen: { text: string; language: string }[] = [];
  const app = await start({ TOL_API_TOKEN: 'test-access' }, async (text, language, signal) => {
    assert.equal(signal.aborted, false);
    seen.push({ text, language });
    return 'Монгол Улс НҮБ-д 1961 онд элссэн.';
  });
  try {
    assert.equal(
      (await post(app.url, { text: 'Mongolia joined the UN in 1961.', language: 'en' })).status,
      401,
    );
    assert.equal((await post(app.url, { text: '', language: 'en' }, 'test-access')).status, 400);
    assert.equal(
      (await post(app.url, { text: 'Hello', language: 'xx' }, 'test-access')).status,
      400,
    );
    assert.equal(
      (await post(app.url, { text: 'Hello', language: 'en', apiKey: 'bad' }, 'test-access')).status,
      400,
    );
    assert.equal(seen.length, 0);
    const response = await post(
      app.url,
      { text: ' Mongolia joined the UN in 1961. ', language: 'en' },
      'test-access',
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.translation, 'Монгол Улс НҮБ-д 1961 онд элссэн.');
    assert.ok(Number.isInteger(body.durationMs) && body.durationMs >= 0);
    assert.deepEqual(seen, [{ text: 'Mongolia joined the UN in 1961.', language: 'en' }]);
  } finally {
    await app.close();
  }
});

test('Mongolian source needs no translation key, while English fails explicitly without one', async () => {
  const app = await start();
  try {
    const native = await post(app.url, { text: 'Монгол хэлээр ярьж байна.', language: 'mn' });
    assert.equal(native.status, 200);
    assert.equal((await native.json()).translation, null);
    const missing = await post(app.url, { text: 'This is a statement.', language: 'en' });
    assert.equal(missing.status, 503);
    assert.equal((await missing.json()).error.code, 'TRANSLATION_NOT_CONFIGURED');
  } finally {
    await app.close();
  }
});

test('translation rate limits are bounded independently of evidence checks', async () => {
  let calls = 0;
  const app = await start({ MAX_REQUESTS_PER_MINUTE: '1' }, async () => {
    calls++;
    return 'Текст';
  });
  try {
    for (let i = 0; i < 4; i++)
      assert.equal((await post(app.url, { text: 'Text', language: 'en' })).status, 200);
    const limited = await post(app.url, { text: 'Text', language: 'en' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('Retry-After'), '60');
    assert.equal(calls, 4);
  } finally {
    await app.close();
  }
});

test('translation response schema fails closed on malformed provider output', async () => {
  const app = await start({}, async () => '');
  try {
    const response = await post(app.url, { text: 'Text', language: 'en' });
    assert.equal(response.status, 502);
    assert.equal((await response.json()).error.code, 'TRANSLATION_RESPONSE');
  } finally {
    await app.close();
  }
});

test('health/bootstrap report separate STT and Gemini key presence without leaking secrets', async () => {
  const secret = 'private-chimege-fixture-token';
  const app = await start({
    AI_PROVIDER: 'gemini',
    STT_PROVIDER: 'chimege',
    CHIMEGE_API_KEY: secret,
  });
  try {
    for (const path of ['/api/health', '/api/local/bootstrap']) {
      const response = await fetch(`${app.url}${path}`, { headers: { 'Sec-Fetch-Site': 'none' } });
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.ok(!text.includes(secret));
      const body = JSON.parse(text);
      assert.equal(body.liveConfigured, false);
      assert.equal(body.translationConfigured, false);
      assert.equal(body.audioConfigured, true);
      assert.equal(body.audioProvider, 'chimege');
    }
  } finally {
    await app.close();
  }
});

test('studio allows microphone and privacy-enhanced YouTube frame without remote scripts', async () => {
  const app = await start({ TOL_DEMO_ROOT: resolve('apps/demo') });
  try {
    const response = await fetch(app.url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Permissions-Policy') || '', /microphone=\(self\)/);
    const csp = response.headers.get('Content-Security-Policy') || '';
    assert.match(csp, /frame-src https:\/\/www\.youtube-nocookie\.com/);
    assert.match(csp, /script-src 'self';/);
    assert.ok(!csp.includes('script-src *'));
  } finally {
    await app.close();
  }
});
