import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createApp } from '../../dist/api/server.js';

const speechOnly = process.env.TOL_TEST_SPEECH_ONLY === '1';
const providerRetry = process.env.TOL_TEST_PROVIDER_RETRY === '1';
const reachAudioLimit = process.env.TOL_TEST_AUDIO_LIMIT === '1';
const splitClaim = process.env.TOL_TEST_CONTINUATION === '1' && !reachAudioLimit;
const seekBetweenChunks = process.env.TOL_TEST_CONTINUATION === 'seek' && !reachAudioLimit;
const manualSpeaker = process.env.TOL_TEST_SPEAKER === '1';
const firstSpeaker = 'Хөтлөгч';
const nextSpeaker = 'Зочин';
const audioSeconds = reachAudioLimit ? 63 : 12;
const supported = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
const unverified = 'Улаанбаатарын хүн ам 30 сая.';
const prefix = 'Монгол Улсын нийслэл нь';
const tail = splitClaim ? 'Улаанбаатар хот юм.' : 'Манай улс НҮБ-ын гишүүн улс мөн.';
const tailClaim = splitClaim ? `${prefix} ${tail}` : tail;
const originalTitle = 'Монгол Улс ба НҮБ-ын гишүүнчлэл';
const updatedTitle =
  splitClaim || seekBetweenChunks ? originalTitle : 'Монгол Улсын олон улсын оролцоо';
const speech = `${supported} ${unverified}${splitClaim ? ' ' + prefix : ''}`;
const citation = 'https://mongolia.un.org/en/about/about-the-un';
const chimege = 'chimege-test-fixture';
const gemini = 'gemini-test-fixture';
const operator = 'toil-local-operator-token-for-browser-fixture';
const stage = await mkdtemp(join(tmpdir(), 'toil-chimege-browser-'));
const unpacked = join(stage, 'extension');
const originalFetch = globalThis.fetch;
const calls = [];
const supportedAttempts = [];
let finishEvidence;
const pendingEvidence = new Promise((resolveEvidence) => {
  finishEvidence = resolveEvidence;
});

function speechWav() {
  // A brief lead-in, followed by enough continuous audio to require a timed VAD commit.
  const sampleRate = 16000;
  const wav = Buffer.alloc(44 + sampleRate * audioSeconds * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = sampleRate / 4; i < sampleRate * audioSeconds; i++) {
    const at = i / sampleRate;
    if (reachAudioLimit && at >= 6.08 && at < 56) continue;
    wav.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 440) / sampleRate) * 6000), 44 + i * 2);
  }
  return wav.toString('base64');
}

function groundedResponse(claim) {
  const text = JSON.stringify({
    verdict: 'SUPPORTED',
    reasonMn: 'Албан эх сурвалж дэмжиж байна.',
    explanationMn: claim,
    missingEvidence: [],
    evidence: [{ url: citation, stance: 'supports', summaryMn: claim }],
  });
  return {
    status: 'completed',
    steps: [
      { type: 'google_search_call', id: 'search', arguments: { queries: ['Монгол Улс НҮБ 1961'] } },
      {
        type: 'google_search_result',
        call_id: 'search',
        result: [
          { search_suggestions: '<a href="https://www.google.com/search?q=Mongolia">НҮБ</a>' },
        ],
      },
      { type: 'url_context_call', id: 'read', arguments: { urls: [citation] } },
      {
        type: 'url_context_result',
        call_id: 'read',
        result: [{ url: citation, status: claim === unverified ? 'paywall' : 'success' }],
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
                url: citation,
                start_index: 0,
                end_index: Buffer.byteLength(text),
              },
            ],
          },
        ],
      },
    ],
  };
}

globalThis.fetch = async (url, init) => {
  const address = String(url);
  const headers = new globalThis.Headers(init?.headers);
  if (address === 'https://api.chimege.com/v1.2/transcribe') {
    assert.equal(headers.get('Token'), chimege);
    assert.equal(headers.get('Content-Type'), 'application/octet-stream');
    const wav = Buffer.from(init.body);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.readUInt16LE(34), 16);
    const pcm = wav.subarray(44);
    assert.ok(pcm.length >= 32000 && pcm.some((byte) => byte !== 0), 'captured non-silent PCM');
    calls.push({ stage: 'transcription', pcmBytes: pcm.length });
    const first = calls.length === 1;
    return new globalThis.Response(first ? speech : tail);
  }
  assert.equal(address, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(headers.get('x-goog-api-key'), gemini);
  const request = JSON.parse(init.body);
  if (manualSpeaker) {
    assert.ok(!request.input.includes(firstSpeaker));
    assert.ok(!request.input.includes(nextSpeaker));
  }
  const input = JSON.parse(request.input);
  if (!request.tools) {
    assert.ok([speech, tail].includes(input.text));
    assert.equal(input.sourceTitle, input.text === tail ? updatedTitle : originalTitle);
    if (input.text === tail) {
      assert.deepEqual(input.precedingTurns, [speech]);
      assert.equal(input.continuedFrom, splitClaim ? speech : undefined);
    }
    calls.push({ stage: 'extraction' });
    return globalThis.Response.json({
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                claims:
                  input.text === tail
                    ? [{ quote: tailClaim, kind: 'historical' }]
                    : [
                        { quote: supported, kind: 'historical' },
                        { quote: unverified, kind: 'numeric' },
                      ],
              }),
            },
          ],
        },
      ],
    });
  }
  assert.ok([supported, unverified, tailClaim].includes(input.original));
  assert.equal(input.sourceTitle, input.original === tailClaim ? updatedTitle : originalTitle);
  assert.deepEqual(
    request.tools.map(({ type }) => type),
    ['google_search', 'url_context'],
  );
  if (providerRetry && input.original === supported) {
    supportedAttempts.push(globalThis.performance.now());
    if (supportedAttempts.length === 1)
      return new globalThis.Response(null, { status: 429, headers: { 'Retry-After': '1' } });
  }
  calls.push({ stage: 'evidence', readableCitation: input.original !== unverified });
  if (input.original === tailClaim) await pendingEvidence;
  return globalThis.Response.json(groundedResponse(input.original));
};

let app, browser;
try {
  await cp('dist/extension', unpacked, { recursive: true });
  const manifestPath = join(unpacked, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // Test copy only. Headless Chrome cannot interact with the permission prompt.
  manifest.host_permissions = ['http://127.0.0.1/*'];
  await writeFile(manifestPath, JSON.stringify(manifest));

  const env = {
    NODE_ENV: 'test',
    AI_PROVIDER: 'gemini',
    STT_PROVIDER: 'chimege',
    CHIMEGE_API_KEY: chimege,
    GEMINI_API_KEY: speechOnly ? '' : gemini,
    TOL_API_TOKEN: operator,
    SPEAKER_GROUPING: 'off',
    TOL_DEMO_ROOT: resolve('dist/demo'),
    ALLOWED_ORIGINS: 'http://127.0.0.1:8787',
    MAX_REQUESTS_PER_MINUTE: '30',
    MAX_AUDIO_MINUTES: reachAudioLimit ? '1' : '2',
    REQUEST_TIMEOUT_MS: '10000',
  };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    app = createApp();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const endpoint = `http://127.0.0.1:${app.server.address().port}`;
  const evidenceRequests = [];
  app.server.on('request', ({ url }) => {
    if (url?.startsWith('/api/check')) evidenceRequests.push(url);
  });

  browser = await chromium.launchPersistentContext(join(stage, 'profile'), {
    channel: process.env.TOL_BROWSER_CHANNEL || 'chrome',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions', '--mute-audio'],
    args: ['--enable-unsafe-extension-debugging'],
  });
  const cdp = await browser.browser().newBrowserCDPSession();
  await cdp.send('Extensions.loadUnpacked', { path: unpacked });
  const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).hostname;
  const source = await browser.newPage();
  await source.goto(endpoint);
  const ready = await source.evaluate(async (title) => {
    document.title = title;
    const response = await globalThis.fetch('/api/local/bootstrap');
    const body = await response.json();
    return { pairingCode: body.pairingCode, audioProvider: body.audioProvider };
  }, originalTitle);
  assert.equal(ready.audioProvider, 'chimege');
  assert.match(ready.pairingCode, /^\d{6}$/u);

  const options = await browser.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.locator('#endpoint').fill(endpoint);
  await options.locator('#language').selectOption('en');
  await options.locator('#pair-code').fill(ready.pairingCode);
  await options.locator('#pair-server').click();
  await options
    .locator('#token-state')
    .getByText('Локал сервертэй холбогдлоо.')
    .waitFor({ timeout: 8000 });
  console.log('PASS extension pairs with the actual local server and operator token');

  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await source.bringToFront();
  if (manualSpeaker) {
    await popup.reload();
    await popup.waitForFunction(() => !document.querySelector('#start')?.disabled);
  }
  const targets = await cdp.send('Target.getTargets', { filter: [{}] });
  const tab = targets.targetInfos.find(
    (entry) => entry.type === 'tab' && entry.url === source.url(),
  );
  assert.ok(tab);
  await cdp.send('Extensions.triggerAction', { id, targetId: tab.targetId });
  const start = await popup.evaluate(() =>
    chrome.runtime.sendMessage({
      target: 'background',
      type: 'start',
      mode: 'live',
    }),
  );
  assert.equal(start.ok, true, start.error);
  const panel = source.locator('#tol-evidence-lens');
  await panel.locator('.lang').getByText('MN', { exact: true }).waitFor();
  const preference = await options.evaluate(() =>
    chrome.storage.session.get('settings').then(({ settings }) => settings.language),
  );
  assert.equal(preference, 'en');
  console.log(
    'PASS Chimege selects Mongolian for this session while preserving the saved speech preference',
  );

  await panel
    .locator('[data-status]')
    .getByText(/сонсож/i)
    .waitFor({ timeout: 8000 });
  await source.evaluate((data) => {
    const audio = document.createElement('audio');
    const pcm = Uint8Array.from(globalThis.atob(data), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new globalThis.Blob([pcm], { type: 'audio/wav' }));
    audio.id = 'chimege-fixture-audio';
    audio.src = url;
    audio.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true });
    const start = document.createElement('button');
    start.id = 'play-chimege-fixture';
    start.textContent = 'Play audio fixture';
    start.style.cssText = 'position:fixed;left:12px;top:12px;z-index:2147483647';
    start.addEventListener('click', () => {
      void audio.play();
    });
    document.body.append(audio, start);
  }, speechWav());
  async function chooseSpeaker(label, known = false) {
    const button = panel.locator('[data-action="choose-speaker"]');
    await button.click();
    if (known)
      await panel
        .getByRole('button', { name: label, exact: true })
        .filter({ visible: true })
        .and(panel.locator('[data-speaker-choice]'))
        .click();
    else {
      await panel.locator('#speaker-name').fill(label);
      await panel.locator('[data-save-speaker=""]').click();
    }
    await panel.locator('#speaker-name').waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await button.innerText(), label);
  }
  if (manualSpeaker) {
    await chooseSpeaker(firstSpeaker);
    await chooseSpeaker(nextSpeaker);
    await chooseSpeaker(firstSpeaker, true);
    assert.equal(calls.length, 0);
    console.log('PASS Chrome offers named speakers before a transcript is available');
  }
  await source.locator('#play-chimege-fixture').click();
  await source.waitForFunction(
    () => document.querySelector('#chimege-fixture-audio').currentTime >= 1.5,
  );
  await source.evaluate((title) => {
    document.title = title;
  }, updatedTitle);

  if (manualSpeaker) await chooseSpeaker(nextSpeaker, true);

  if (seekBetweenChunks) {
    const audio = source.locator('#chimege-fixture-audio');
    await audio.evaluate((element) => {
      element.currentTime += 0.25;
    });
    await source.waitForFunction(() => !document.querySelector('#chimege-fixture-audio').seeking);
  }

  if (speechOnly) {
    await panel.getByText('Яриаг бичиж байна. Баримт шалгах холболтыг тохируулна уу.').waitFor();
    assert.equal(
      await panel.locator('[data-tab="transcript"]').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(await panel.locator('[data-action="manual"]').isDisabled(), true);
    await panel.locator('.transcript-row:not(.pending)').filter({ hasText: speech }).waitFor();
    const attempted = await popup.evaluate(
      (text) => chrome.runtime.sendMessage({ target: 'background', type: 'check-text', text }),
      supported,
    );
    assert.equal(attempted.ok, false);
    await source.waitForFunction(
      () => document.querySelector('#chimege-fixture-audio').currentTime >= 7.7,
    );
    await popup.locator('#stop').click();
    await panel.locator('.transcript-row:not(.pending)').filter({ hasText: tail }).waitFor();
    await panel.locator('[data-status]').getByText('Сонсохоо зогсоолоо', { exact: true }).waitFor();
    await panel.locator('[data-action="export"]').click();
    await panel.locator('[data-action="save-session"]').click();
    const archived = await options.waitForFunction(
      async () => (await chrome.storage.local.get('savedSessions')).savedSessions?.[0],
    );
    const saved = await archived.jsonValue();
    assert.deepEqual(
      saved.transcript.map(({ text }) => text),
      [speech, tail],
    );
    assert.deepEqual(saved.verdicts, []);
    assert.deepEqual(
      calls.map(({ stage }) => stage),
      ['transcription', 'transcription'],
    );
    assert.deepEqual(evidenceRequests, []);
    assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
    console.log(
      'PASS with only Chimege configured, Chrome captures, finishes, and saves two Mongolian transcript segments without calling evidence search',
    );
  } else {
    const verdict = panel.locator('.entry.SUPPORTED.grounded').filter({ hasText: supported });
    if (providerRetry)
      await panel.locator('.entry.provisional').filter({ hasText: supported }).waitFor();
    await verdict.waitFor({ timeout: 16000 });
    if (providerRetry) {
      assert.equal(supportedAttempts.length, 2);
      assert.ok(supportedAttempts[1] - supportedAttempts[0] >= 950);
      console.log(
        'PASS Chrome keeps the claim pending and receives a verdict after the provider retry delay',
      );
    }
    await verdict.locator('.disclosure').click();
    await verdict.locator(`a[href="${citation}"]`).waitFor();
    const withheld = panel
      .locator('.entry.INSUFFICIENT_EVIDENCE.grounded')
      .filter({ hasText: unverified });
    await withheld.waitFor();
    if (manualSpeaker)
      await verdict.getByRole('button', { name: firstSpeaker, exact: true }).waitFor();
    assert.match(
      await withheld.locator('.reason').innerText(),
      /бүтэн хуудсыг уншсан нь баталгаажаагүй/,
    );
    assert.deepEqual(
      calls.map(({ stage }) => stage),
      ['transcription', 'extraction', 'evidence', 'evidence'],
    );
    assert.deepEqual(
      calls
        .filter(({ stage }) => stage === 'evidence')
        .map(({ readableCitation }) => readableCitation)
        .sort(),
      [false, true],
    );
    const [{ pcmBytes }] = calls;
    assert.ok(
      manualSpeaker
        ? pcmBytes >= 32000 && pcmBytes < 128000
        : pcmBytes >= 191990 && pcmBytes <= 192000,
      `expected the first PCM chunk to end at the ${manualSpeaker ? 'speaker switch' : 'six-second limit'}, got ${pcmBytes} bytes`,
    );
    const playback = await source.locator('#chimege-fixture-audio').evaluate((audio) => ({
      time: audio.currentTime,
      ended: audio.ended,
    }));
    assert.equal(
      playback.ended,
      false,
      'the first verdict must arrive during uninterrupted playback',
    );
    assert.ok(
      manualSpeaker
        ? playback.time >= 1.5 && playback.time < 4.5
        : playback.time >= 6 && playback.time < 12,
      `verdict arrived at ${playback.time}s`,
    );
    console.log(
      `PASS the first verdict arrives during continuous playback after the ${manualSpeaker ? 'speaker switch' : 'six-second audio chunk'}`,
    );
    assert.equal(app.metrics.liveRequests, 2);
    assert.equal(app.metrics.completed, 2);
    console.log(
      'PASS Chrome tab PCM reaches the real Toil server, which shows a supported and an insufficient-evidence result from one utterance',
    );

    await source.waitForFunction(
      (position) => document.querySelector('#chimege-fixture-audio').currentTime >= position,
      manualSpeaker ? 4.5 : 7.7,
    );
    assert.ok(
      await popup.evaluate(async () =>
        (await chrome.tabCapture.getCapturedTabs()).some(({ status }) => status === 'active'),
      ),
    );
    if (manualSpeaker) {
      assert.equal(await popup.locator('#start').isDisabled(), true);
      const replacement = await popup.evaluate(() =>
        chrome.runtime.sendMessage({ target: 'background', type: 'start', mode: 'demo' }),
      );
      assert.equal(replacement.ok, false);
      assert.match(replacement.error, /одоогийн сонсголоо дуусгана уу/);
    }
    const finishButton = panel.getByRole('button', { name: 'Сонсголыг дуусгах', exact: true });
    if (manualSpeaker) await finishButton.press('Enter');
    else if (!reachAudioLimit) await popup.locator('#stop').click();
    await panel
      .locator('[data-status]')
      .getByText('Дуусгаж байна', { exact: true })
      .waitFor({ timeout: reachAudioLimit ? 65000 : 10000 });
    const lastVerdict = panel.locator('.entry.SUPPORTED.grounded').filter({ hasText: tailClaim });
    await popup.waitForFunction(async () =>
      (await chrome.tabCapture.getCapturedTabs()).every(({ status }) => status === 'stopped'),
    );
    assert.equal(await lastVerdict.count(), 0);
    assert.equal(
      await source.locator('#chimege-fixture-audio').evaluate((audio) => audio.ended),
      false,
    );
    assert.ok(await panel.locator('[data-status]').getByText('Дуусгаж байна').isVisible());
    assert.equal(await finishButton.isDisabled(), true);
    finishEvidence();
    await lastVerdict.waitFor({ timeout: 10000 });
    if (manualSpeaker) {
      await lastVerdict.getByRole('button', { name: nextSpeaker, exact: true }).waitFor();
      console.log('PASS Chrome keeps the manually selected speaker from when each utterance began');
    }
    if (splitClaim) {
      assert.equal(
        await lastVerdict.locator('[data-seek]').getAttribute('data-seek'),
        await verdict.locator('[data-seek]').getAttribute('data-seek'),
      );
      console.log(
        'PASS a claim spanning two captured chunks gets one verdict with its original playback position',
      );
    }
    await panel.locator('[data-status]').getByText('Сонсохоо зогсоолоо', { exact: true }).waitFor();
    await finishButton.waitFor({ state: 'hidden' });
    if (reachAudioLimit) {
      await panel.getByText('Сонсох хугацаа дууслаа. Сүүлийн дүгнэлтүүд бэлэн байна.').waitFor();
      console.log(
        'PASS reaching the real one-minute limit stops Chrome audio and preserves the final verdict',
      );
    }
    await popup.locator('#stop').waitFor({ state: 'hidden' });
    if (manualSpeaker) assert.equal(await popup.locator('#start').isEnabled(), true);
    await panel.locator('[data-tab="transcript"]').click();
    await panel.locator('.transcript-row').filter({ hasText: tail }).waitFor();
    if (manualSpeaker) {
      await panel.locator('[data-action="export"]').click();
      await panel.locator('[data-action="save-session"]').click();
      const archived = options.waitForFunction(async () => {
        const { savedSessions } = await chrome.storage.local.get('savedSessions');
        return savedSessions?.[0]?.transcript?.map(({ speakerLabel }) => speakerLabel);
      });
      assert.deepEqual(await (await archived).jsonValue(), [firstSpeaker, nextSpeaker]);
      console.log(
        'PASS finishing from the page panel keeps the last verdict and both named transcript turns',
      );
    }
    assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
    assert.deepEqual(
      calls.slice(4).map(({ stage }) => stage),
      ['transcription', 'extraction', 'evidence'],
    );
    const tailBytes = calls[4].pcmBytes;
    assert.ok(
      tailBytes >= 32000 && tailBytes < 192000,
      `expected a short final chunk, got ${tailBytes}`,
    );
    if (seekBetweenChunks) console.log('PASS a playback seek prevents a combined claim');
    else if (!splitClaim)
      console.log('PASS each check uses the title at capture time, even if the page title changes');
    console.log('PASS finishing releases capture before the last transcript check completes');
    await mkdir('test-results', { recursive: true });
    await writeFile(
      reachAudioLimit
        ? 'test-results/chimege-browser-duration-limit.json'
        : manualSpeaker
          ? 'test-results/chimege-browser-speaker.json'
          : splitClaim
            ? 'test-results/chimege-browser-continuation.json'
            : seekBetweenChunks
              ? 'test-results/chimege-browser-seek.json'
              : providerRetry
                ? 'test-results/chimege-browser-provider-retry.json'
                : 'test-results/chimege-browser-pipeline.json',
      JSON.stringify(
        {
          capturedBrowserAudio: true,
          realLocalServer: true,
          durationLimitTested: reachAudioLimit,
          verdicts: ['SUPPORTED', 'INSUFFICIENT_EVIDENCE'],
          providerResponses: 'simulated',
          continuousSpeechChunkSeconds: pcmBytes / 32000,
          firstVerdictPlaybackSeconds: playback.time,
          releasedCaptureBeforeFinalVerdict: true,
          evidenceContextUsesTitleAtCapture: true,
          finalTailSeconds: tailBytes / 32000,
          sourceLink: citation,
          calls,
        },
        null,
        2,
      ),
    );
  }
} finally {
  finishEvidence();
  try {
    try {
      await browser?.close();
    } finally {
      await app?.close();
    }
  } finally {
    globalThis.fetch = originalFetch;
    await rm(stage, { recursive: true, force: true });
  }
}
