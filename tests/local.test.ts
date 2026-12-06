import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../apps/api/src/server.js';
import { loadConfig } from '../apps/api/src/config.js';
import { LocalPairing } from '../apps/api/src/security/local.js';
import { ApiError } from '../apps/api/src/security/guards.js';
import type { EvidenceProvider } from '../apps/api/src/providers/openai.js';
import { insufficientResult } from '../packages/factcheck-core/src/index.js';
import { demoClaims } from '../packages/test-fixtures/src/index.js';

const operatorToken = 'local-fixture-operator-token-123456789';
const extensionA = `chrome-extension://${'a'.repeat(32)}`;
const extensionB = `chrome-extension://${'b'.repeat(32)}`;
const auth = { Authorization: `Bearer ${operatorToken}` };

async function start(
  provider: EvidenceProvider = {
    async check(claim) {
      return insufficientResult(claim, 'Offline fixture.');
    },
  },
) {
  const config = loadConfig({
    NODE_ENV: 'test',
    AI_PROVIDER: 'gemini',
    TOL_API_TOKEN: operatorToken,
  });
  const app = createApp(config, provider);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const port = (app.server.address() as { port: number }).port;
  return { ...app, config, url: `http://127.0.0.1:${port}` };
}
function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
}
async function bootstrap(url: string) {
  const response = await fetch(`${url}/api/local/bootstrap`, {
    headers: { 'Sec-Fetch-Site': 'none' },
  });
  assert.equal(response.status, 200);
  return response.json();
}
async function rawGet(url: string, headers: Record<string, string>) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const request = httpRequest(url, { method: 'GET', headers }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        text += chunk;
      });
      response.on('end', () => resolve({ status: response.statusCode || 0, text }));
    });
    request.on('error', reject);
    request.end();
  });
}
function bounded<T>(promise: Promise<T>, ms = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Offline local integration fixture timed out')),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

test('local bootstrap rejects DNS rebinding, cross-site metadata and foreign extension origins', async () => {
  const app = await start();
  try {
    const data = await bootstrap(app.url);
    assert.equal(data.operatorToken, operatorToken);
    assert.match(data.pairingCode, /^\d{6}$/);
    assert.equal(data.provider, 'gemini');
    assert.equal(data.liveConfigured, false);
    const attempts: Record<string, string>[] = [
      { Host: 'rebind.attacker.example' },
      { Host: 'localhost.attacker.example' },
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Site': 'same-site' },
      { Origin: 'https://attacker.example', 'Sec-Fetch-Site': 'cross-site' },
      { Origin: extensionB, 'Sec-Fetch-Site': 'none' },
    ];
    for (const headers of attempts) {
      const response = await rawGet(`${app.url}/api/local/bootstrap`, headers);
      assert.equal(response.status, 403, JSON.stringify(headers));
      assert.ok(!response.text.includes(operatorToken));
      assert.ok(!response.text.includes(data.pairingCode));
    }
  } finally {
    await app.close();
  }
});

test('one-time local pairing grants only the exact extension origin and not studio admin access', async () => {
  const app = await start();
  try {
    const data = await bootstrap(app.url);
    const wrongCode = data.pairingCode === '100000' ? '100001' : '100000';
    assert.equal(
      (await post(`${app.url}/api/pair`, { code: wrongCode }, { Origin: extensionA })).status,
      403,
    );
    const paired = await post(
      `${app.url}/api/pair`,
      { code: data.pairingCode },
      { Origin: extensionA },
    );
    assert.equal(paired.status, 200);
    assert.equal((await paired.json()).accessToken, operatorToken);
    assert.ok(app.config.origins.includes(extensionA));
    assert.ok(!app.config.origins.includes(extensionB));
    assert.equal(
      (await post(`${app.url}/api/pair`, { code: data.pairingCode }, { Origin: extensionB }))
        .status,
      403,
    );
    assert.equal(
      (await post(`${app.url}/api/pair`, { code: data.pairingCode }, { Origin: extensionA }))
        .status,
      403,
    );
    assert.equal(
      (await fetch(`${app.url}/api/diagnostics`, { headers: { ...auth, Origin: extensionA } }))
        .status,
      200,
    );
    assert.equal(
      (await fetch(`${app.url}/api/diagnostics`, { headers: { ...auth, Origin: extensionB } }))
        .status,
      403,
    );

    const admin = await rawGet(`${app.url}/api/local/bootstrap`, {
      ...auth,
      Origin: extensionA,
      'Sec-Fetch-Site': 'none',
    });
    assert.equal(admin.status, 403);
    assert.ok(!admin.text.includes(operatorToken));
    assert.equal(
      (
        await fetch(`${app.url}/api/local/pairings`, {
          method: 'DELETE',
          headers: { ...auth, Origin: extensionA, 'Sec-Fetch-Site': 'none' },
        })
      ).status,
      403,
    );
    assert.ok(app.config.origins.includes(extensionA));
  } finally {
    await app.close();
  }
});

test('local pairing expires and wrong/replayed codes do not authorize another origin', async () => {
  const config = loadConfig({ NODE_ENV: 'test', TOL_API_TOKEN: operatorToken });
  const pairing = new LocalPairing(config);
  const first = pairing.bootstrap(1000);
  await assert.rejects(
    pairing.pair(extensionA, first.pairingCode, 1000 + 5 * 60000),
    (error: unknown) => error instanceof ApiError && error.code === 'PAIR_CODE',
  );
  assert.ok(!config.origins.includes(extensionA));
  const fresh = pairing.bootstrap(1000 + 5 * 60000);
  assert.equal(Date.parse(fresh.pairingExpiresAt), 1000 + 10 * 60000);
  await pairing.pair(extensionA, fresh.pairingCode, 1001 + 5 * 60000);
  await assert.rejects(
    pairing.pair(extensionB, fresh.pairingCode, 1002 + 5 * 60000),
    (error: unknown) => error instanceof ApiError && error.code === 'PAIR_CODE',
  );
  assert.ok(config.origins.includes(extensionA));
  assert.ok(!config.origins.includes(extensionB));
});

test('revoking local pairing closes its existing audio socket and aborts its pending evidence work', async () => {
  let began!: () => void;
  const entered = new Promise<void>((resolve) => {
    began = resolve;
  });
  let providerAborted = false;
  const app = await start({
    async check(_claim, signal) {
      assert.ok(signal);
      began();
      return new Promise((_resolve, reject) => {
        const abort = () => {
          providerAborted = true;
          reject(new ApiError(499, 'CANCELLED', 'Offline work cancelled.'));
        };
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    },
  });
  const pendingController = new AbortController();
  let socket: WebSocket | undefined;
  try {
    const data = await bootstrap(app.url);
    assert.equal(
      (await post(`${app.url}/api/pair`, { code: data.pairingCode }, { Origin: extensionA }))
        .status,
      200,
    );
    socket = new WebSocket(`${app.url.replace('http:', 'ws:')}/api/audio`, { origin: extensionA });
    await bounded(once(socket, 'open'));
    const socketClosed = once(socket, 'close');
    // No start/key is sent; this tests revocation of an admitted transport without paid calls.
    const pending = post(
      `${app.url}/api/check`,
      { text: demoClaims[0], sessionId: 'revoke-offline', mode: 'live', videoTimestampMs: 0 },
      { ...auth, Origin: extensionA },
      pendingController.signal,
    ).catch((error: unknown) => error);
    await bounded(entered);
    const revoke = await fetch(`${app.url}/api/local/pairings`, {
      method: 'DELETE',
      headers: { ...auth, 'Sec-Fetch-Site': 'none' },
    });
    assert.equal(revoke.status, 200);
    assert.equal((await revoke.json()).deleted, true);
    await bounded(socketClosed);
    assert.equal(providerAborted, true);
    const result = await bounded(pending);
    assert.ok(result instanceof Response);
    assert.notEqual(result.status, 200);
    assert.ok(!app.config.origins.includes(extensionA));
    assert.equal(
      (await fetch(`${app.url}/api/diagnostics`, { headers: { ...auth, Origin: extensionA } }))
        .status,
      403,
    );
    const next = await bootstrap(app.url);
    assert.deepEqual(next.pairedExtensions, []);
  } finally {
    pendingController.abort();
    socket?.terminate();
    await app.close();
  }
});
