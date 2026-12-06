import { Buffer } from 'node:buffer';
import { chromium } from '@playwright/test';
import { mkdir, writeFile, readFile, cp } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
const captureFixture = process.env.TOL_CAPTURE_FIXTURE === '1';
let path = resolve('dist/extension');
const profile = resolve(`../../work/e2e-profile-${Date.now()}`);
if (captureFixture) {
  path = resolve(profile, 'capture-fixture-extension');
  await cp('dist/extension', path, { recursive: true });
  const manifest = JSON.parse(await readFile(resolve(path, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  await writeFile(resolve(path, 'manifest.json'), JSON.stringify(manifest));
}
await mkdir(profile, { recursive: true });
const context = await chromium.launchPersistentContext(profile, {
  channel: process.env.TOL_BROWSER_CHANNEL || 'chrome',
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions', ...(captureFixture ? ['--mute-audio'] : [])],
  args: ['--enable-unsafe-extension-debugging'],
  viewport: { width: 1440, height: 900 },
});
try {
  const cdp = await context.browser().newBrowserCDPSession();
  await cdp.send('Extensions.loadUnpacked', { path });
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent('serviceworker', { timeout: 12000 }));
  const id = new URL(worker.url()).hostname;
  console.log('Extension worker loaded ' + id);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.locator('#start').waitFor();
  assert.equal(await popup.locator('input[type=password]').count(), 0);
  await popup.locator('.popup').screenshot({ path: 'test-results/extension-popup.png' });
  console.log('PASS popup loads with no provider-key field');
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.locator('#endpoint').waitFor();
  console.log('PASS options loads');
  await options.screenshot({ path: 'test-results/extension-options.png', fullPage: true });
  const fixture = await context.newPage();
  await fixture.goto('http://127.0.0.1:8787');
  await fixture.bringToFront();
  const targets = await cdp.send('Target.getTargets', { filter: [{}] });
  const tab = targets.targetInfos.find((t) => t.type === 'tab' && t.url === fixture.url());
  await cdp.send('Extensions.triggerAction', { id, targetId: tab.targetId });
  const detected = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ target: 'background', type: 'get-page-context' }),
  );
  assert.equal(detected.ok, true, detected.error);
  assert.equal(detected.page.hostname, '127.0.0.1');
  assert.equal(detected.page.supported, true);
  console.log('PASS current page is detected without a pasted URL');
  const started = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ target: 'background', type: 'start', mode: 'demo' }),
  );
  assert.equal(started.ok, true, started.error);
  const rail = fixture.locator('#tol-evidence-lens');
  await rail.waitFor();
  await rail.locator('.entry.SUPPORTED').waitFor();
  const appearance = await rail.locator('.panel').evaluate((panel) => ({
    font: globalThis.getComputedStyle(panel).fontFamily,
    size: parseFloat(globalThis.getComputedStyle(panel).fontSize),
    claim: globalThis.getComputedStyle(panel.querySelector('.claim')).color,
  }));
  assert.match(appearance.font, /Segoe UI|Arial/);
  assert.ok(appearance.size >= 14);
  assert.notEqual(appearance.claim, 'rgb(0, 0, 0)');
  console.log('PASS action-authorized start injects overlay and sourced demo card');
  await rail.locator('.entry.CONTRADICTED.grounded').waitFor();
  await rail.locator('#rtfc-panel').screenshot({ path: 'test-results/extension-panel.png' });
  await rail.locator('[data-filter="flagged"]').click();
  assert.equal(await rail.locator('.entry.SUPPORTED').count(), 0);
  assert.equal(await rail.locator('.entry.CONTRADICTED').count(), 1);
  await rail.locator('[data-filter="accurate"]').click();
  assert.ok(await rail.locator('.entry.SUPPORTED').count());
  assert.equal(await rail.locator('.entry.CONTRADICTED').count(), 0);
  await rail.locator('[data-filter="all"]').click();
  await rail.locator('.entry.CONTRADICTED').waitFor();
  console.log('PASS extension switches between flagged, supported and all verdicts');
  await rail.locator('.entry.SUPPORTED .disclosure').first().click();
  await rail.locator('.source a').first().waitFor();
  assert.equal(
    await rail.locator('[data-source-kind]').first().innerText(),
    'Албан байгууллагын домэйн',
  );
  assert.equal(await rail.locator('[data-source-stance]').first().innerText(), 'Дэмжсэн');
  await rail.locator('[data-action="export"]').click();
  const printTab = context.waitForEvent('page');
  await rail.locator('[data-action="print-session"]').click();
  const report = await printTab;
  await report.waitForURL(/report\.html#/u);
  await report.locator('.report-sheet').waitFor();
  assert.match(await report.locator('h1').innerText(), /Баримтын тайлан/);
  await report.locator('.report-source a[href^="https://"]').first().waitFor();
  await report
    .locator('[data-source-kind]')
    .first()
    .getByText('Албан байгууллагын домэйн')
    .waitFor();
  assert.ok(await report.locator('#print-report').isEnabled());
  await report.evaluate(() => {
    globalThis.print = () => (document.body.dataset.printAttempted = 'true');
  });
  await report.locator('#print-report').click();
  assert.equal(await report.locator('body').getAttribute('data-print-attempted'), 'true');
  await report.pdf({ path: 'test-results/extension-verdict-report.pdf', preferCSSPageSize: true });
  await report.close();
  await fixture.bringToFront();
  await rail.locator('[data-action="dismiss"]').click();
  console.log(
    'PASS extension opens an owned printable report with Cyrillic, verdict counts and source links',
  );
  const header = rail.locator('.drag-handle');
  const before = await rail.boundingBox();
  await header.focus();
  await fixture.keyboard.press('ArrowLeft');
  const afterMove = await rail.boundingBox();
  assert.ok(afterMove.x < before.x);
  console.log('PASS keyboard moves overlay');
  await fixture.mouse.move(afterMove.x + 100, afterMove.y + 25);
  await fixture.mouse.down();
  await fixture.mouse.move(afterMove.x + 35, afterMove.y + 90, { steps: 5 });
  await fixture.mouse.up();
  const dragged = await rail.boundingBox();
  assert.ok(dragged.x < afterMove.x && dragged.y > afterMove.y);
  console.log('PASS pointer drags overlay');
  const handle = await rail.locator('.resize-handle').boundingBox();
  await fixture.mouse.move(handle.x + 10, handle.y + 10);
  await fixture.mouse.down();
  await fixture.mouse.move(handle.x - 60, handle.y + 10, { steps: 5 });
  await fixture.mouse.up();
  const resized = await rail.boundingBox();
  assert.ok(resized.width > dragged.width);
  console.log('PASS pointer resizes overlay');
  await fixture.evaluate(() => document.documentElement.requestFullscreen());
  await fixture.waitForFunction(() => document.fullscreenElement !== null);
  assert.ok(await rail.isVisible());
  await fixture.screenshot({ path: 'test-results/extension-fullscreen.png', fullPage: true });
  await fixture.evaluate(() => document.exitFullscreen());
  console.log('PASS fullscreen container retains overlay');
  await rail.getByRole('button', { name: 'Самбарыг хураах', exact: true }).click();
  await rail.locator('.pulse').waitFor({ state: 'visible' });
  await rail.getByRole('button', { name: 'Самбарыг дэлгэх', exact: true }).click();
  await fixture.screenshot({ path: 'test-results/extension-overlay.png', fullPage: true });
  await rail.locator('[data-action=clear]').click();
  assert.equal(await rail.locator('.entry').count(), 0);
  const erased = await popup.evaluate(() => chrome.storage.session.get(null));
  assert.deepEqual(erased, {});
  console.log('PASS stop/erase clears capture, history, token and layout');
  let captureVerified = false;
  let capturedPCMBytes = 0;
  let committedSegments = 0;
  if (captureFixture) {
    const automatic = await context.newPage();
    await automatic.goto('http://127.0.0.1:8787/?extension-auto-fixture');
    assert.equal(await automatic.locator('#tol-evidence-lens').count(), 0);
    const opted = await popup.evaluate(() =>
      chrome.runtime.sendMessage({
        target: 'background',
        type: 'set-auto-sites',
        preferences: { enabled: true, sites: ['http://127.0.0.1/*'] },
      }),
    );
    assert.equal(opted.ok, true, opted.error);
    await automatic.waitForTimeout(350);
    assert.equal(
      await automatic.locator('#tol-evidence-lens').count(),
      0,
      'An opted-in text page must not open a video panel',
    );
    await automatic.evaluate(() => {
      const media = document.createElement('video');
      media.id = 'auto-detection-video';
      media.style.cssText = 'display:block;width:640px;height:360px';
      document.body.append(media);
    });
    const autoRail = automatic.locator('#tol-evidence-lens');
    await autoRail.waitFor();
    assert.match(await autoRail.locator('[data-message]').innerText(), /Одоогоор дуу дамжуулахгүй/);
    assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
    const registrations = await popup.evaluate(() =>
      chrome.scripting.getRegisteredContentScripts({ ids: ['toil-auto-media'] }),
    );
    assert.deepEqual(registrations[0].matches, ['http://127.0.0.1/*']);
    assert.equal(registrations[0].allFrames, false);
    await automatic.screenshot({ path: 'test-results/extension-auto-panel.png', fullPage: true });
    await automatic.evaluate(() => {
      document.querySelector('#auto-detection-video').remove();
      globalThis.history.pushState({}, '', '?extension-spa-fixture');
    });
    await autoRail.waitFor({ state: 'detached' });
    await automatic.evaluate(() => {
      const media = document.createElement('video');
      media.style.cssText = 'width:640px;height:360px;display:block';
      document.body.append(media);
    });
    await autoRail.waitFor();
    assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
    await automatic.bringToFront();
    const autoTargets = await cdp.send('Target.getTargets', { filter: [{}] });
    const autoTarget = autoTargets.targetInfos.find(
      (target) => target.type === 'tab' && target.url === automatic.url(),
    );
    await cdp.send('Extensions.triggerAction', { id, targetId: autoTarget.targetId });
    assert.equal(
      (
        await popup.evaluate(() =>
          chrome.runtime.sendMessage({ target: 'background', type: 'start', mode: 'demo' }),
        )
      ).ok,
      true,
    );
    await autoRail.locator('.entry.SUPPORTED').waitFor();
    await autoRail.locator('[data-action=close]').click();
    await autoRail.waitFor({ state: 'detached' });
    await automatic.waitForTimeout(350);
    assert.equal(
      await autoRail.count(),
      0,
      'Closing a manual panel must not immediately reopen it',
    );
    await automatic.evaluate(() => {
      globalThis.history.pushState({}, '', '?extension-next-video');
      globalThis.dispatchEvent(new globalThis.Event('popstate'));
    });
    await autoRail.waitFor();
    assert.equal(
      await autoRail.locator('.entry').count(),
      0,
      'A new SPA video opens a fresh automatic panel',
    );
    await automatic.evaluate(() =>
      globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pagehide', { persisted: true })),
    );
    await autoRail.waitFor({ state: 'detached' });
    await automatic.evaluate(() =>
      globalThis.dispatchEvent(new globalThis.PageTransitionEvent('pageshow', { persisted: true })),
    );
    await autoRail.waitFor();
    assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
    const disabled = await popup.evaluate(() =>
      chrome.runtime.sendMessage({
        target: 'background',
        type: 'set-auto-sites',
        preferences: { enabled: false, sites: [] },
      }),
    );
    assert.equal(disabled.ok, true);
    await autoRail.waitFor({ state: 'detached' });
    assert.equal(
      (
        await popup.evaluate(() =>
          chrome.scripting.getRegisteredContentScripts({ ids: ['toil-auto-media'] }),
        )
      ).length,
      0,
    );
    await automatic.close();
    console.log(
      'PASS opt-in dynamic registration → late video/SPA panel detection → disable, with no automatic audio capture',
    );
    const checkedTurns = [];
    const groundedSpeech = 'Google хайлтаар шалгах туршилтын мэдэгдэл.';
    const earlierPlaybackClaim = 'Нэгдүгээр хэлэлцүүлэг 2024 онд болсон.';
    const laterPlaybackClaim = 'Хоёрдугаар хэлэлцүүлэг 2025 онд болсон.';
    let releaseEarlierResult;
    const earlierResultReleased = new Promise(
      (resolveResult) => (releaseEarlierResult = resolveResult),
    );
    const retrySpeech = 'Засгийн газар 2024 онд тайлангаа нийтэлсэн.';
    let retryAttempts = 0;
    const pendingSpeech = 'Хуудас солигдоход цуцлах туршилтын мэдэгдэл.';
    let checkCanceled = false;
    const committedIds = [];
    const composite = ['Манай улс 1961 онд элссэн.', 'Улаанбаатар бол Монгол Улсын нийслэл.'];
    const audioServer = createServer(async (req, res) => {
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, audioConfigured: true, liveConfigured: true }));
      } else if (req.url === '/api/check/stream') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const turn = JSON.parse(Buffer.concat(chunks).toString());
        checkedTurns.push(turn);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        const claim = {
          id: `fixture-check-${checkedTurns.length}`,
          sessionId: turn.sessionId,
          originalText: turn.text,
          normalizedClaim: turn.text,
          language: 'mn',
          checkworthiness: 1,
          claimType: 'historical',
          entities: [],
          videoTimestampMs: turn.videoTimestampMs,
        };
        if (turn.text === earlierPlaybackClaim) {
          claim.videoTimestampMs = 120000;
          await earlierResultReleased;
        }
        const result = {
          claimId: claim.id,
          status: 'grounded',
          verdict: 'INSUFFICIENT_EVIDENCE',
          conciseReasonMn: 'Туршилтын дүгнэлт.',
          fullExplanationMn: 'Туршилтын дүгнэлт.',
          evidence: [],
          missingEvidence: [],
          confidence: {
            claimExtraction: null,
            speakerAttribution: 0,
            evidenceCoverage: null,
            verdictStability: null,
          },
          modelInfo: { provider: 'fixture', model: 'fixture', promptVersion: '1' },
          createdAt: new Date().toISOString(),
        };
        if (turn.text === groundedSpeech) {
          result.modelInfo.provider = 'gemini';
          result.grounding = {
            provider: 'google_search',
            queries: ['Mongolia'],
            originalResponseText: 'Google эх хариу.',
            searchSuggestionsHtml: [
              '<a href="https://www.google.com/search?q=Mongolia">Google хайлтын санал</a>',
            ],
          };
        }
        if (turn.text === retrySpeech && ++retryAttempts === 1) {
          res.end(JSON.stringify({ type: 'error', message: 'Туршилтын түр алдаа.' }) + '\n');
          return;
        }
        if (turn.text === pendingSpeech) {
          res.once('close', () => {
            checkCanceled = !res.writableEnded;
          });
          res.write(
            JSON.stringify({
              type: 'provisional',
              claim,
              result: { ...result, status: 'provisional' },
            }) + '\n',
          );
          return;
        }
        const quotes = turn.text === composite.join(' ') ? composite : [turn.text];
        for (const [index, quote] of quotes.entries()) {
          const id = `${claim.id}-${index}`;
          res.write(
            JSON.stringify({
              type: 'result',
              claim: { ...claim, id, originalText: quote, normalizedClaim: quote },
              result: { ...result, claimId: id },
            }) + '\n',
          );
        }
        res.end();
      } else res.end('test-only audio sink');
    });
    const audioSockets = new WebSocketServer({ server: audioServer });
    audioSockets.on('connection', (ws) =>
      ws.on('message', (message, binary) => {
        if (binary) {
          assert.equal(message.length % 2, 0, 'PCM16 byte alignment');
          capturedPCMBytes += message.length;
        } else {
          const control = JSON.parse(message.toString());
          if (control.type === 'start') ws.send(JSON.stringify({ type: 'ready' }));
          if (control.type === 'commit') {
            committedSegments++;
            committedIds.push(control.segmentId);
          }
        }
      }),
    );
    audioServer.listen(0, '127.0.0.1');
    await once(audioServer, 'listening');
    const endpoint = `http://127.0.0.1:${audioServer.address().port}`;
    try {
      await fixture.bringToFront();
      await cdp.send('Extensions.triggerAction', { id, targetId: tab.targetId });
      const granted = await popup.evaluate(() =>
        chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] }),
      );
      assert.equal(granted, true, 'test-only audio sink permission');
      await popup.evaluate(
        (endpoint) =>
          chrome.storage.session.set({
            settings: { endpoint, language: 'mn', mode: 'live', font: 'normal' },
          }),
        endpoint,
      );
      await fixture.evaluate(() => {
        const play = document.createElement('button');
        play.id = 'test-audio-play';
        play.textContent = 'Play synthetic capture fixture';
        play.style.cssText = 'position:fixed;left:20px;top:20px;z-index:2147483647';
        play.onclick = async () => {
          const player = document.createElement('audio');
          const wave = new Uint8Array(44 + 16000 * 2 * 20);
          const header = new DataView(wave.buffer);
          wave.set([82, 73, 70, 70], 0); // RIFF
          header.setUint32(4, wave.length - 8, true);
          wave.set([87, 65, 86, 69, 102, 109, 116, 32], 8); // WAVEfmt
          header.setUint32(16, 16, true);
          header.setUint16(20, 1, true);
          header.setUint16(22, 1, true);
          header.setUint32(24, 16000, true);
          header.setUint32(28, 32000, true);
          header.setUint16(32, 2, true);
          header.setUint16(34, 16, true);
          wave.set([100, 97, 116, 97], 36); // data
          header.setUint32(40, wave.length - 44, true);
          player.muted = true;
          player.src = URL.createObjectURL(new globalThis.Blob([wave], { type: 'audio/wav' }));
          document.body.append(player);
          await new Promise((resolve) =>
            player.addEventListener('loadedmetadata', resolve, { once: true }),
          );
          player.currentTime = 5;
          await player.play();
          const ctx = new AudioContext();
          const oscillator = ctx.createOscillator();
          const volume = ctx.createGain();
          volume.gain.value = 0.1;
          oscillator.connect(volume);
          volume.connect(ctx.destination);
          oscillator.start();
          await ctx.resume();
          globalThis.__testAudio = { ctx, oscillator, player };
        };
        document.body.append(play);
      });
      await rail.evaluate((host) => {
        host.style.pointerEvents = 'none';
      });
      await fixture.locator('#test-audio-play').click();
      await rail.evaluate((host) => {
        host.style.pointerEvents = '';
      });
      await fixture.waitForFunction(() => globalThis.__testAudio?.ctx.state === 'running');
      const live = await popup.evaluate(() =>
        chrome.runtime.sendMessage({ target: 'background', type: 'start', mode: 'live' }),
      );
      assert.equal(live.ok, true, live.error);
      const deadline = Date.now() + 6000;
      while (capturedPCMBytes < 960 && Date.now() < deadline)
        await new Promise((done) => setTimeout(done, 100));
      assert.ok(capturedPCMBytes >= 960, 'real tabCapture/worklet sends PCM to a test-only sink');
      await new Promise((done) => setTimeout(done, 400));
      await fixture.evaluate(() => globalThis.__testAudio.oscillator.stop());
      const commitDeadline = Date.now() + 4000;
      while (!committedSegments && Date.now() < commitDeadline)
        await new Promise((done) => setTimeout(done, 100));
      assert.ok(committedSegments > 0, 'silence commits the captured audio segment');
      const [speechSocket] = audioSockets.clients;
      await fixture.evaluate(() => {
        const { player } = globalThis.__testAudio;
        player.pause();
        player.currentTime = 12;
      });
      await fixture.waitForFunction(() => !globalThis.__testAudio.player.seeking);
      const firstSpeech = 'Монгол Улсын НҮБ-ын гишүүнчлэлийн тухай ярьж байна.';
      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-first',
          segmentId: committedIds[0],
          text: firstSpeech,
          speakerId: 'speaker-1',
        }),
      );
      const panel = fixture.locator('#tol-evidence-lens');
      await panel.locator('[data-tab="transcript"]').click();
      const firstGroupButton = panel.locator('[data-speaker="fixture-first"]');
      await firstGroupButton.waitFor();
      assert.equal(await firstGroupButton.innerText(), 'Яригч 1');
      await firstGroupButton.click();
      await panel.locator('#speaker-name').fill('Туршилтын яригч');
      await panel.locator('[data-save-speaker="fixture-first"]').click();
      await panel.getByRole('button', { name: 'Туршилтын яригч' }).waitFor();
      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-second',
          speakerId: 'speaker-2',
          text: composite.join(' '),
        }),
      );
      const contextDeadline = Date.now() + 4000;
      while (checkedTurns.length < 2 && Date.now() < contextDeadline)
        await new Promise((done) => setTimeout(done, 100));
      assert.deepEqual(
        checkedTurns.find((turn) => turn.text === composite.join(' '))?.precedingTurns,
        [firstSpeech],
      );
      assert.ok(checkedTurns.every(({ extractClaims }) => extractClaims === true));
      assert.ok(checkedTurns.every(({ sourceTitle }) => sourceTitle === undefined));
      assert.ok(checkedTurns.every((turn) => !JSON.stringify(turn).includes('Туршилтын яригч')));
      await panel.locator('[data-tab="feed"]').click();
      const attributed = panel.locator('[data-claim-id]').filter({ hasText: firstSpeech });
      await attributed.getByText('Туршилтын яригч', { exact: true }).waitFor();
      const marker = checkedTurns.find((turn) => turn.text === firstSpeech).videoTimestampMs;
      assert.ok(
        marker >= 4700 && marker < 8500,
        `Speech marker ${marker}ms belongs near the 5-second starting point`,
      );
      const timelineButton = attributed.locator('[data-seek]');
      assert.equal(Number(await timelineButton.getAttribute('data-seek')), marker);
      await timelineButton.click();
      const seeked = await fixture.evaluate(() => globalThis.__testAudio.player.currentTime);
      assert.ok(
        Math.abs(seeked * 1000 - marker) < 100,
        'the verdict seeks back to its original utterance',
      );
      console.log('PASS delayed transcript keeps the original playback marker after seeking');
      assert.equal(
        await panel
          .locator('[data-claim-id]')
          .filter({ hasText: 'Манай улс 1961 онд элссэн.' })
          .getByText('Туршилтын яригч', { exact: true })
          .count(),
        0,
      );
      for (const quote of composite)
        await panel.locator('[data-claim-id]').filter({ hasText: quote }).waitFor();
      const sameSpeakerSpeech = 'Энэ баримт албан тэмдэглэлд бүртгэгдсэн.';
      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-third',
          speakerId: 'speaker-1',
          text: sameSpeakerSpeech,
        }),
      );
      const returningCard = panel.locator('[data-claim-id]').filter({ hasText: sameSpeakerSpeech });
      await returningCard.getByText('Туршилтын яригч', { exact: true }).waitFor();
      const returningSpeaker = returningCard.locator('[data-speaker="fixture-third"]');
      await returningSpeaker.click();
      await panel.locator('.speaker-sample').getByText(sameSpeakerSpeech).waitFor();
      assert.equal(
        await panel.locator('#speaker-name').evaluate((input) => input.matches(':focus')),
        true,
      );
      await panel.locator('#speaker-name').fill('Шинэчилсэн нэр');
      await panel.locator('#speaker-name').press('Enter');
      await attributed.getByRole('button', { name: 'Шинэчилсэн нэр' }).waitFor();
      await returningCard.getByRole('button', { name: 'Шинэчилсэн нэр' }).waitFor();
      await panel.locator('#speaker-name').waitFor({ state: 'hidden' });
      assert.equal(await returningSpeaker.evaluate((button) => button.matches(':focus')), true);

      const secondSpeaker = panel
        .locator('[data-claim-id]')
        .filter({ hasText: composite[0] })
        .locator('[data-speaker="fixture-second"]');
      await secondSpeaker.getByText('Яригч 2', { exact: true }).click();
      await panel
        .locator('.speaker-choices')
        .getByRole('button', { name: 'Шинэчилсэн нэр' })
        .click();
      for (const quote of composite)
        await panel
          .locator('[data-claim-id]')
          .filter({ hasText: quote })
          .getByRole('button', { name: 'Шинэчилсэн нэр' })
          .waitFor();

      await panel.locator('[data-tab="transcript"]').click();
      for (const id of ['fixture-first', 'fixture-second', 'fixture-third'])
        await panel.locator(`[data-speaker="${id}"]`).getByText('Шинэчилсэн нэр').waitFor();
      await panel.locator('[data-tab="feed"]').click();
      assert.ok(checkedTurns.every((turn) => !JSON.stringify(turn).includes('speaker-1')));
      console.log(
        'PASS one live transcript produces separate evidence cards, with recent dialogue and local speaker labels',
      );
      console.log(
        'PASS verdict cards accept keyboard speaker edits and reuse an existing name across claims',
      );
      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-google',
          text: groundedSpeech,
        }),
      );
      await panel.locator('.entry').filter({ hasText: groundedSpeech }).waitFor();
      await panel.locator('[data-action="export"]').click();
      const selected = await panel
        .locator('#export-claim option')
        .filter({ hasText: groundedSpeech })
        .getAttribute('value');
      await panel.locator('#export-claim').selectOption(selected);
      const googleReportTab = context.waitForEvent('page');
      await panel.locator('[data-action="print-session"]').click();
      const googleReport = await googleReportTab;
      await googleReport.locator('.report-sheet').waitFor();
      assert.equal(await googleReport.locator('.report-card').count(), 1);
      await googleReport.locator('.report-card pre').getByText('Google эх хариу.').waitFor();
      await googleReport.frameLocator('iframe').locator('a').waitFor();
      await googleReport.pdf({
        path: 'test-results/extension-google-report.pdf',
        preferCSSPageSize: true,
      });
      await googleReport.close();
      await fixture.bringToFront();
      await panel.locator('[data-action="dismiss"]').click();
      console.log(
        'PASS an individual Google-grounded report retains the original response and suggestions',
      );
      await fixture.evaluate(() => {
        const href = new URL(globalThis.location.href);
        href.hash = 'transcript';
        globalThis.history.pushState({}, '', href);
      });
      assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), true);
      await attributed.getByRole('button', { name: 'Шинэчилсэн нэр' }).waitFor();
      const earlierTime = 20000;
      const laterTime = 32000;
      const checkAt = (text, videoTimestampMs) =>
        popup.evaluate(
          (request) =>
            chrome.runtime.sendMessage({ target: 'background', type: 'check-text', ...request }),
          { text, videoTimestampMs },
        );
      assert.equal((await checkAt(earlierPlaybackClaim, earlierTime)).ok, true);
      assert.equal((await checkAt(laterPlaybackClaim, laterTime)).ok, true);
      await panel.locator('.entry').filter({ hasText: laterPlaybackClaim }).waitFor();
      const earlierCard = panel.locator('.entry').filter({ hasText: earlierPlaybackClaim });
      assert.equal(await earlierCard.count(), 0);
      releaseEarlierResult();
      await earlierCard.waitFor();
      const orderedMarkers = await panel
        .locator('.entry [data-seek]')
        .evaluateAll((markers) => markers.map((marker) => Number(marker.dataset.seek)));
      assert.deepEqual(
        orderedMarkers,
        [...orderedMarkers].sort((a, b) => b - a),
      );
      assert.equal(
        await earlierCard.locator('[data-seek]').getAttribute('data-seek'),
        String(earlierTime),
      );
      console.log(
        'PASS a delayed verdict keeps its local playback timestamp and appears after the newer claim',
      );
      await panel.locator('[data-action="export"]').click();
      await panel.locator('[data-action="save-session"]').click();
      await panel.getByText(/Яриаг хадгаллаа/).waitFor();
      await panel.locator('[data-action="dismiss"]').click();
      const publishedCard = panel.locator('[data-claim-id]').filter({ hasText: groundedSpeech });
      const originalDetails = publishedCard.locator('.provider-original');
      await originalDetails.locator('summary').click();
      const sourceDisclosure = publishedCard.locator('.disclosure');
      await sourceDisclosure.focus();
      const relativeReadingTop = await attributed.evaluate((card) => {
        const feed = card.parentElement;
        feed.scrollTop += card.getBoundingClientRect().top - feed.getBoundingClientRect().top;
        return card.getBoundingClientRect().top - feed.getBoundingClientRect().top;
      });
      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-pending',
          text: pendingSpeech,
        }),
      );
      const pendingCard = panel.locator('.entry.provisional').filter({ hasText: pendingSpeech });
      await pendingCard.waitFor();
      assert.equal(await originalDetails.evaluate((details) => details.open), true);
      assert.equal(await sourceDisclosure.evaluate((button) => button.matches(':focus')), true);
      const updatedReadingTop = await attributed.evaluate(
        (card) => card.getBoundingClientRect().top - card.parentElement.getBoundingClientRect().top,
      );
      assert.ok(Math.abs(updatedReadingTop - relativeReadingTop) < 2);
      await panel.locator('[data-filter="flagged"]').click();
      assert.equal(await pendingCard.count(), 0);
      await panel.locator('[data-filter="all"]').click();
      await pendingCard.waitFor();
      const pendingId = await pendingCard.getAttribute('data-claim-id');
      assert.ok(pendingId);
      await panel.locator('[data-action="export"]').click();
      const exportClaims = await panel
        .locator('#export-claim option')
        .evaluateAll((options) => options.map((option) => option.value));
      assert.ok(exportClaims.length > 0);
      assert.ok(!exportClaims.includes(pendingId));
      await panel.locator('[data-action="dismiss"]').click();
      console.log(
        'PASS new claims preserve reading position and open evidence, and pending checks stay out of flags and reports',
      );

      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-repeated',
          text: composite.join(' '),
        }),
      );
      await panel.locator('[data-speaker="fixture-repeated"]').first().waitFor({ timeout: 6000 });
      const contextualChecks = checkedTurns.filter(({ text }) => text === composite.join(' '));
      assert.equal(contextualChecks.length, 2);
      assert.notDeepEqual(contextualChecks[0].precedingTurns, contextualChecks[1].precedingTurns);
      console.log(
        'PASS Chrome checks repeated context-dependent wording after the conversation changes',
      );

      speechSocket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'fixture-retry',
          text: retrySpeech,
        }),
      );
      await panel.locator('[data-tab="transcript"]').click();
      const retry = panel.locator('[data-retry="fixture-retry"]');
      await retry.waitFor();
      assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), true);
      await retry.click();
      await retry.waitFor({ state: 'detached' });
      await panel.locator('[data-tab="feed"]').click();
      await panel.locator('.entry.grounded').filter({ hasText: retrySpeech }).waitFor();
      const retryRequests = checkedTurns.filter(({ text }) => text === retrySpeech);
      assert.equal(retryRequests.length, 2);
      assert.deepEqual(retryRequests[0], retryRequests[1]);
      console.log(
        'PASS Chrome retries a failed utterance with the original context while capture stays open',
      );

      await fixture.evaluate(() => {
        const href = new URL(globalThis.location.href);
        href.searchParams.set('video', 'next-fixture');
        globalThis.history.pushState({}, '', href);
      });
      await panel.getByText('Хуудас солигдсон тул сонсохыг зогсоолоо.').waitFor();
      await popup.waitForFunction(async () => {
        const { captureState } = await chrome.storage.session.get('captureState');
        return !captureState?.tabId && captureState?.status === 'stopped';
      });
      assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
      const cancelDeadline = Date.now() + 4000;
      while (!checkCanceled && Date.now() < cancelDeadline)
        await new Promise((done) => setTimeout(done, 100));
      assert.equal(checkCanceled, true, 'previous page’s evidence stream is aborted');
      assert.equal(await panel.locator('[data-claim-id]').count(), 0);
      await panel.locator('[data-tab="transcript"]').click();
      assert.equal(await panel.locator('[data-transcript-id]').count(), 0);
      assert.equal(await panel.locator('.modal').count(), 0);
      console.log(
        'PASS same-tab navigation stops capture and clears the old video, while anchors preserve it',
      );
      await fixture.close();
      const opened = context.waitForEvent('page');
      await popup.locator('#saved-sessions').click();
      const archive = await opened;
      await archive.waitForURL(`chrome-extension://${id}/options.html#sessions`);
      await archive.locator('#saved-list li button').first().click();
      await archive
        .locator('#saved-detail')
        .getByText(/Шинэчилсэн нэр.*Монгол Улсын НҮБ-ын/)
        .waitFor();
      const archivedClaims = await archive.locator('#saved-detail h4').allTextContents();
      assert.equal(archivedClaims.length, 6);
      assert.deepEqual(
        archivedClaims.filter((claim) =>
          [earlierPlaybackClaim, laterPlaybackClaim].includes(claim),
        ),
        [earlierPlaybackClaim, laterPlaybackClaim],
      );
      const archivedReportTab = context.waitForEvent('page');
      await archive.getByRole('button', { name: 'PDF болгон хэвлэх', exact: true }).click();
      const archivedReport = await archivedReportTab;
      await archivedReport.locator('.report-sheet').waitFor();
      assert.equal(await archivedReport.locator('.report-card').count(), 6);
      await archivedReport.close();
      await archive.bringToFront();
      await archive.locator('#saved-list li button').last().click();
      await archive.locator('#saved-status').getByText('Хадгалсан сонсгол алга.').waitFor();
      assert.equal(await archive.locator('#saved-detail').isVisible(), false);
      await archive.close();
      console.log(
        'PASS saved session reopens from the toolbar after closing the video tab, then can be deleted',
      );
      captureVerified = true;
      console.log('PASS real tab audio capture reaches the PCM WebSocket sink');
    } finally {
      releaseEarlierResult();
      await popup.evaluate(() =>
        chrome.runtime.sendMessage({ target: 'background', type: 'delete-data' }),
      );
      audioSockets.clients.forEach((ws) => ws.terminate());
      audioSockets.close();
      await new Promise((done) => audioServer.close(done));
    }
  }
  await writeFile(
    captureFixture ? 'test-results/capture-e2e.json' : 'test-results/extension-e2e.json',
    JSON.stringify(
      {
        loaded: true,
        popup: true,
        options: true,
        actionStart: true,
        overlay: true,
        evidenceDisclosure: true,
        printableReport: true,
        keyboardMove: true,
        drag: true,
        resize: true,
        fullscreenContainer: true,
        minimize: true,
        eraseCurrentExtensionData: true,
        capture: captureVerified,
        capturedPCMBytes,
        committedSegments,
        testOnlyLocalhostPermission: captureFixture,
        captureInput:
          'synthetic oscillator; test-only WebSocket sink; no speech/provider accuracy claim',
        at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
} finally {
  await context.close();
}
