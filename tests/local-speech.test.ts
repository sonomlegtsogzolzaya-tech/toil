import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../apps/api/src/config.js';
import { localSpeechHealth, transcribeLocal } from '../apps/api/src/providers/local-speech.js';

test('live configuration selects a local speech engine without any speech credential', () => {
  const config = loadConfig({NODE_ENV: 'development',STT_PROVIDER:'local'});
  assert.equal(config.STT_PROVIDER, 'local');
  assert.equal(config.STT_LOCAL_PORT, 8790);
  assert.throws(() => loadConfig({NODE_ENV:'development', STT_PROVIDER:'chimege'}));
});

test('local speech adapter sends bounded 16-kHz PCM over loopback only', async () => {
  const config = loadConfig({NODE_ENV: 'development', STT_LOCAL_PORT: '8791'});
  // A contract fixture: no claim is made about speech accuracy or model output.
  const responder: typeof fetch = async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:8791/transcribe');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('Content-Type'), 'audio/wav');
    const body = Buffer.from(init?.body as Uint8Array);
    assert.equal(body.toString('ascii', 0, 4), 'RIFF');
    assert.equal(body.readUInt32LE(24), 16000);
    assert.equal(body.readUInt16LE(22), 1);
    assert.equal(body.readUInt16LE(34), 16);
    assert.equal(body.length, 32044);
    return Response.json({text: ''});
  };
  assert.equal(await transcribeLocal(config, Buffer.alloc(48000), undefined, responder), '');
  await assert.rejects(() => transcribeLocal(config, Buffer.alloc(1), undefined, responder));
});

test('local model readiness and backend failures are explicit', async () => {
  const config = loadConfig({NODE_ENV:'development'});
  const offline: typeof fetch = async () => { throw new Error('offline'); };
  assert.equal((await localSpeechHealth(config, offline)).ready, false);
  await assert.rejects(() => transcribeLocal(config, Buffer.alloc(48000), undefined, offline));
  const loading: typeof fetch = async () => Response.json({ready:false, model:null, device:null, error:'Missing model'});
  assert.equal((await localSpeechHealth(config, loading)).error, 'Missing model');
});
