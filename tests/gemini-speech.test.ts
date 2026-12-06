import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../apps/api/src/config.js';
import { pcm16Wav, ChimegeAudioTurns } from '../apps/api/src/providers/chimege.js';
import { setTimeout as delay } from 'node:timers/promises';
import type { TranscriptEvent } from '../packages/contracts/src/index.js';
import { transcribeGeminiWav } from '../apps/api/src/providers/gemini-speech.js';

test('Gemini is the production speech provider and no local inference is required', () => {
  const config = loadConfig({NODE_ENV:'production', TOL_API_TOKEN:'x'.repeat(32), ALLOWED_ORIGINS:'https://example.com'});
  assert.equal(config.STT_PROVIDER,'gemini');
  assert.throws(()=>loadConfig({NODE_ENV:'production',TOL_API_TOKEN:'x'.repeat(32),ALLOWED_ORIGINS:'https://example.com',STT_PROVIDER:'local'}));
});

test('Gemini audio API receives bounded WAV and transcribes only structured response', async () => {
  const config = loadConfig({NODE_ENV:'development',GEMINI_API_KEY:'test-only-key'});
  const pcm = Buffer.alloc(32000);
  for (let offset=0;offset<pcm.length;offset+=2) pcm.writeInt16LE(500,offset);
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'),'test-only-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model,config.GEMINI_AUDIO_MODEL);
    assert.equal(body.store,false);
    assert.equal(body.input[0].mime_type,'audio/wav');
    assert.equal(Buffer.from(body.input[0].data,'base64').length,32044);
    return Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify({text:'Монгол хэлний гэрээт тест'})}]}]});
  };
  assert.equal(await transcribeGeminiWav(config,pcm16Wav(pcm),undefined,fetcher),'Монгол хэлний гэрээт тест');
});

test('silent and invalid audio never reaches Gemini', async () => {
  const config = loadConfig({NODE_ENV:'development',GEMINI_API_KEY:'test-only-key'});
  const fetcher: typeof fetch = async () => { assert.fail('silent or invalid audio must not call Gemini'); };
  assert.equal(await transcribeGeminiWav(config,pcm16Wav(Buffer.alloc(32000)),undefined,fetcher),'');
  await assert.rejects(()=>transcribeGeminiWav(config,Buffer.alloc(100),undefined,fetcher));
});

test('Gemini concurrent audio requests preserve capture order', async () => {
  const config = loadConfig({NODE_ENV:'development', STT_PROVIDER:'gemini'});
  const events: TranscriptEvent[] = [];
  const releases: Array<(text: string) => void> = [];
  const queue = new ChimegeAudioTurns(config, event => events.push(event),
    () => assert.fail('unexpected queue failure'), fetch, undefined,
    async () => new Promise<string>(resolve => { releases.push(resolve); }));
  try {
    for (let i = 0; i < 3; i++) { queue.append(Buffer.alloc(4800)); queue.commit(false, `segment-${i}`); }
    assert.equal(releases.length, 3);
    releases[2]('third'); releases[1]('second');
    await delay(0);
    assert.equal(events.length, 0);
    releases[0]('first');
    await delay(0);
    assert.deepEqual(events.map(e => e.type === 'transcript.final' ? e.text : null), ['first','second','third']);
  } finally { queue.close(); }
});
