import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';
import { attachAudioProxy } from '../apps/api/src/providers/realtime.js';
import { loadConfig } from '../apps/api/src/config.js';
import { reportHtml, reportData, safeUrl } from '../packages/design-system/export.js';
import { createClaim } from '../packages/factcheck-core/src/index.js';
import { demoResult, demoClaims } from '../packages/test-fixtures/src/index.js';
test('malformed audio control after authenticated start cannot crash the server', async () => {
  const server = createServer((_req, res) => res.end('alive'));
  const upstream = new EventEmitter() as EventEmitter & {
    readyState: number;
    send: (text: string) => void;
    close: () => void;
    bufferedAmount: number;
  };
  upstream.readyState = 1;
  upstream.bufferedAmount = 0;
  upstream.send = (text) => {
    if (JSON.parse(text).type === 'session.update')
      queueMicrotask(() => upstream.emit('message', JSON.stringify({ type: 'session.updated' })));
  };
  upstream.close = () => upstream.emit('close');
  const audio = attachAudioProxy(
    server,
    loadConfig({ NODE_ENV: 'test', OPENAI_API_KEY: 'test-key-not-a-secret' }),
    () => {
      queueMicrotask(() => upstream.emit('open'));
      return upstream as unknown as WebSocket;
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/audio`);
  try {
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'start', language: 'mn' }));
    const [ready] = await once(ws, 'message');
    assert.equal(JSON.parse(ready.toString()).type, 'ready');
    ws.send('null');
    const [error] = await once(ws, 'message');
    assert.equal(JSON.parse(error.toString()).code, 'AUDIO_CONTROL');
    assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'alive');
  } finally {
    ws.terminate();
    audio.clients.forEach((client) => client.terminate());
    audio.close();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
test('reports escape hostile claims, never execute source schemes and can omit transcript', () => {
  const claim = createClaim({
    text: demoClaims[0],
    sessionId: 'export-test',
    videoTimestampMs: 0,
    mode: 'demo',
  })!;
  const result = demoResult(claim);
  const hostile = '<img src=x onerror=alert(1)>';
  const entry = {
    claim: { ...claim, originalText: hostile, normalizedClaim: hostile },
    result: {
      ...result,
      evidence: [
        {
          ...result.evidence[0],
          title: '<script>alert(1)</script>',
          url: 'javascript:alert(1)',
          sourceTier: 4,
          stance: 'unclear',
          provenanceNotes: hostile,
        },
      ],
    },
    history: [],
  };
  const html = reportHtml([entry], true, true);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('&lt;img'));
  assert.match(html, /data-source-kind>Ангилаагүй домэйн/);
  assert.match(html, /data-source-stance>Тодорхойгүй/);
  assert.equal(reportData([entry], false, true).claims[0].claim.originalText, undefined);
  assert.equal(safeUrl('https://user:password@example.com'), undefined);
});
