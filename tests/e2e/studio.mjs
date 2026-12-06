import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import {
  inspectDesign,
  inspectControls,
  inspectAmbientMotion,
  inspectWideDesktop,
  inspectFonts,
  inspect3DControls,
} from './design-checks.mjs';

// This suite launches an isolated server without provider keys. It uses the actual
// fixture API and browser UI; it never contacts a paid provider or personal browser.
const output = resolve(process.env.TOL_TEST_OUTPUT || 'test-results/studio');
const redesign = process.env.TOL_TEST_DESIGN === '1';
const designChecks = [];
await mkdir(output, { recursive: true });
const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise((done) => reservation.close(done));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['dist/api/server.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: String(port),
    AI_PROVIDER: 'gemini',
    STT_PROVIDER: 'gemini',
    GEMINI_API_KEY: '',
    OPENAI_API_KEY: '',
    CHIMEGE_API_KEY: '',
    CHIMEGE_TOKEN: '',
    TOL_API_TOKEN: '',
    ALLOWED_ORIGINS: base,
    MAX_REQUESTS_PER_MINUTE: '120',
    TOL_DEMO_ROOT: resolve('dist/demo'),
  },
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOutput = '';
server.stdout.on('data', (chunk) => (serverOutput += chunk));
server.stderr.on('data', (chunk) => (serverOutput += chunk));
const results = [];
const errors = [];
const failedResponses = [];
const warnings = [];
let browser;
let latency;
let activePage;
let exportValidation;
async function passed(message) {
  results.push(message);
  console.log(`PASS ${message}`);
}
async function untilReady() {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (server.exitCode !== null) throw new Error(`Test server exited: ${serverOutput}`);
    try {
      const response = await globalThis.fetch(`${base}/api/health`);
      if (response.ok) {
        const health = await response.json();
        assert.equal(health.liveConfigured, false, 'QA server must have no provider key');
        return;
      }
    } catch {}
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Isolated QA server did not start. Server output: ${serverOutput}`);
}
async function noOverflow(page, label) {
  const measurements = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(measurements.scrollWidth <= measurements.width + 1, `${label}: horizontal overflow`);
}
async function manual(page, text) {
  await page.locator('#manual-check').click();
  await page.locator('#manual-text').fill(text);
  await page.locator('#manual-submit').click();
  await page.locator('#manual-dialog').waitFor({ state: 'hidden' });
}

try {
  await untilReady();
  const downloadsPath = resolve(output, 'browser-downloads');
  await mkdir(downloadsPath, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome', headless: true, downloadsPath });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
    acceptDownloads: true,
  });
  activePage = page;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(base);
  await page.locator('.minimal-start').waitFor();
  assert.equal(await page.locator('[data-segment-id]').count(), 0);
  assert.equal(await page.locator('[data-verdict]').count(), 0);
  if (redesign) {
    designChecks.push(await inspectFonts(page));
    await passed('Local Noto Sans loads for the minimal two-word heading');
    designChecks.push(await inspectDesign(page, '1440 desktop empty state'));
    await passed('Desktop textured human and minimal controls render without overflow');
    designChecks.push(await inspectWideDesktop(browser,base,output,errors));
    await passed('Wide monitor and resized laptop preserve centered portrait and bounded controls');
  }
  await page.screenshot({ path: `${output}/empty-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page, 'Empty mobile workspace');
  if (redesign) {
    designChecks.push(await inspectDesign(page, '390 mobile empty state'));
    await passed('Mobile minimal layout fits without horizontal overflow');
  }
  await page.screenshot({ path: `${output}/empty-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (redesign) {
    designChecks.push(await inspect3DControls(page, output));
    await passed(
      'Textured human responds smoothly to the cursor, pauses/resumes, and respects reduced motion',
    );
  }
  await passed('Initial workspace has no fabricated transcript, claim, or verdict');
  await page.locator('.minimal-start').click();

  await page.locator('#start-live').click();
  await page.locator('#settings-dialog').waitFor({ state: 'visible' });
  assert.match(await page.locator('#settings-dialog').innerText(), /API|түлхүүр|key/i);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-segment-id]').count(), 0);
  await passed('Missing provider keys show setup and do not start an example as live audio');

  await page.locator('#start-demo').click();
  await page.locator('#example-notice').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () => {
      const verdicts = [...document.querySelectorAll('[data-verdict]')].map((node) =>
        node.getAttribute('data-verdict'),
      );
      return ['SUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'].every((value) =>
        verdicts.includes(value),
      );
    },
    undefined,
    { timeout: 40000 },
  );
  const row = page
    .locator('.transcript-row[data-segment-id]')
    .filter({ hasText: 'Монгол Улс 1961 онд НҮБ-д элссэн.' })
    .first();
  const stableId = await row.getAttribute('data-segment-id');
  assert.ok(stableId, 'Transcript has a stable segment ID');
  await row.locator('[data-role="details"] > summary').click();
  const source = row.locator('a[href^="https://mongolia.un.org/"]').first();
  await source.waitFor({ state: 'visible' });
  assert.equal(new URL(await source.getAttribute('href')).hostname, 'mongolia.un.org');
  assert.equal(await source.locator('[data-source-kind]').innerText(), 'Албан байгууллагын домэйн');
  assert.equal(await source.locator('[data-source-stance]').innerText(), 'Дэмжсэн');
  await row
    .locator('.source-provenance')
    .getByText(/Монгол тайлбар/)
    .waitFor();
  assert.equal(await row.getAttribute('data-segment-id'), stableId);
  await passed(
    'Explicit example streams linked transcript and real API fixtures for supported, contradicted, and insufficient evidence',
  );
  await passed(
    'Source disclosure links to the UN record and identifies the publisher type, stance, and summary',
  );

  await page.locator('#tab-checks').click();
  assert.equal(await page.locator('#tab-checks').getAttribute('aria-selected'), 'true');
  const filter = page.getByRole('combobox', { name: 'Дүгнэлт шүүх' });
  const supportedBefore = await page.locator('[data-verdict="SUPPORTED"]:visible').count();
  assert.ok(supportedBefore > 0);
  await filter.selectOption('flagged');
  assert.equal(await page.locator('[data-verdict="CONTRADICTED"]:visible').count(), 1);
  assert.equal(await page.locator('[data-verdict="SUPPORTED"]:visible').count(), 0);
  assert.equal(await page.locator('[data-verdict="INSUFFICIENT_EVIDENCE"]:visible').count(), 0);
  await filter.selectOption('accurate');
  assert.equal(await page.locator('[data-verdict="SUPPORTED"]:visible').count(), supportedBefore);
  assert.equal(await page.locator('[data-verdict="CONTRADICTED"]:visible').count(), 0);
  await page.locator('#tab-transcript').click();
  assert.equal(await page.locator('#tab-transcript').getAttribute('aria-selected'), 'true');
  assert.equal(await filter.isVisible(), false);
  assert.equal(await page.locator('[data-verdict="CONTRADICTED"]:visible').count(), 1);
  assert.equal(await source.isVisible(), true);
  await passed(
    'Verdict filters change only the checks view and preserve open evidence and transcript history',
  );
  await page.locator('#tab-transcript').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#tab-checks').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('#tab-transcript').getAttribute('aria-selected'), 'true');
  await passed(
    'Transcript and checks tabs switch by mouse and arrow keys with accessible selection state',
  );

  await page.locator('#export-session').click();
  // Capture the actual application's Blob before the browser receives its native
  // download request. The QA environment can cancel even unrelated local Blob
  // downloads; payload validation must remain distinct from OS download success.
  const exportProbe = await page.evaluateHandle(() => {
    const original = URL.createObjectURL;
    const blobs = [];
    URL.createObjectURL = (blob) => {
      blobs.push(blob);
      return original.call(URL, blob);
    };
    return {
      blobs,
      restore() {
        URL.createObjectURL = original;
      },
    };
  });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-json').click();
  const download = await downloadPromise;
  const downloadFailure = await download.failure();
  if (downloadFailure && downloadFailure !== 'canceled')
    throw new Error(`Export download failed: ${downloadFailure}`);
  if (!downloadFailure) await download.saveAs(`${output}/session.json`);
  const actualBlobText = await exportProbe.evaluate(async (probe) => {
    probe.restore();
    if (probe.blobs.length !== 1)
      throw new Error('Expected one Blob from the actual export action');
    return probe.blobs[0].text();
  });
  await exportProbe.dispose();
  if (downloadFailure === 'canceled') {
    await writeFile(`${output}/session.json`, actualBlobText);
    warnings.push(
      'Chrome canceled native local Blob download in this environment. session.json contains the actual application export Blob, not an OS-completed download.',
    );
    console.log('WARN Native Chrome download canceled; validating the actual export Blob payload.');
  }
  exportValidation = {
    browserDownloadCompleted: !downloadFailure,
    browserDownloadFailure: downloadFailure,
    artifactSource: downloadFailure ? 'actual-application-Blob' : 'native-browser-download',
    artifact: 'session.json',
  };
  const report = JSON.parse(await readFile(`${output}/session.json`, 'utf8'));
  assert.equal(report.mode, 'demo');
  assert.ok(JSON.stringify(report).includes('mongolia.un.org'));
  assert.ok(JSON.stringify(report).includes('CONTRADICTED'));
  await page.keyboard.press('Escape');
  await passed(
    downloadFailure
      ? 'Actual JSON export Blob includes example mode, verdicts, and source provenance; native download remains unverified'
      : 'JSON export download includes example mode, verdicts, and source provenance',
  );

  for (const [width, height] of [
    [1440, 1000],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator('#feed').evaluate((element) => {
      element.scrollTop = 0;
    });
    await noOverflow(page, `${width}×${height}`);
    if (redesign) designChecks.push(await inspectControls(page, `${width} example state`));
    await page.screenshot({ path: `${output}/session-${width}.png`, fullPage: true });
    await passed(`${width}×${height} layout has no horizontal overflow`);
  }
  // Desktop browser zoom halves the effective CSS viewport and doubles CSS-pixel
  // raster size. This emulates those layout conditions, including media queries;
  // CSS style.zoom does not and would produce a misleading responsive test.
  const zoomContext = await browser.newContext({
    viewport: { width: 720, height: 500 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
  });
  const zoomPage = await zoomContext.newPage();
  zoomPage.on('pageerror', (error) => errors.push(error.message));
  zoomPage.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await zoomPage.goto(base);
  if (redesign) {
    designChecks.push(await inspectDesign(zoomPage, '200% equivalent empty viewport'));
    await zoomPage.screenshot({ path: `${output}/zoom-empty.png`, fullPage: true });
  }
  await zoomPage.locator('.minimal-start').click();
  await zoomPage.locator('#start-demo').click();
  await zoomPage.locator('[data-verdict="CONTRADICTED"]').waitFor();
  await noOverflow(zoomPage, '200% equivalent effective CSS viewport');
  if (redesign)
    designChecks.push(await inspectControls(zoomPage, '200% equivalent example viewport'));
  await zoomPage.screenshot({ path: `${output}/zoom-200.png`, fullPage: true });
  await zoomContext.close();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await passed(
    '200% equivalent CSS viewport at 2× raster scale preserves responsive layout without horizontal overflow',
  );

  await manual(page, 'Монгол Улсын нийт хүн ам 22 сая болсон.');
  await page
    .locator('.transcript-row')
    .filter({ hasText: 'Монгол Улсын нийт хүн ам 22 сая болсон.' })
    .locator('[data-verdict="INSUFFICIENT_EVIDENCE"]')
    .waitFor();
  await passed(
    'Manual unknown claim remains insufficient evidence through the real fixture endpoint',
  );

  // A provider-independent composite response verifies the browser's multi-card rendering.
  const composite = 'Монгол Улс 1961 онд НҮБ-д элссэн. Улаанбаатар бол Монгол Улсын нийслэл.';
  const splitClaims = async (route) => {
    const body = route.request().postDataJSON();
    if (body.text !== composite) return route.continue();
    const response = await route.fetch();
    const events = (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const result = events.find((event) => event.type === 'result');
    const cards = composite.split(/(?<=\.) /u).map((text, index) => {
      const id = `${result.claim.id}-${index}`;
      return {
        type: 'result',
        claim: { ...result.claim, id, originalText: text, normalizedClaim: text },
        result: { ...result.result, claimId: id },
      };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: cards.map((event) => JSON.stringify(event) + '\n').join(''),
    });
  };
  await page.route('**/api/check/stream', splitClaims);
  await manual(page, composite);
  const compositeRow = page.locator('[data-segment-id]').filter({ hasText: composite });
  await compositeRow.locator('[data-verdict]').nth(1).waitFor();
  assert.equal(await compositeRow.locator('[data-verdict]').count(), 2);
  for (const summary of await compositeRow.locator('.evidence-details > summary').all())
    await summary.click();
  assert.deepEqual(
    await compositeRow.locator('.checked-claim p').allTextContents(),
    composite.split(/(?<=\.) /u),
  );
  await page.unroute('**/api/check/stream', splitClaims);
  await passed(
    'The studio renders two individually expandable evidence cards under the original transcript line',
  );
  await page.locator('#export-session').click();
  await page.locator('#save-session').click();
  const savedChecks = await page.evaluate(
    (text) =>
      JSON.parse(globalThis.localStorage.getItem('toil-sessions-v2'))[0].segments.find(
        (segment) => segment.text === text,
      )?.checks,
    composite,
  );
  assert.equal(savedChecks.length, 2);
  await passed('Saving a transcript line preserves both independent checks');

  await page.setViewportSize({ width: 1440, height: 650 });
  const feed = page.locator('#feed');
  const scrollSpace = await feed.evaluate((element) => element.scrollHeight - element.clientHeight);
  assert.ok(scrollSpace > 80, 'Scroll preservation test requires overflowing transcript content');
  await feed.evaluate((element) => {
    element.scrollTop = 0;
  });
  const beforeScroll = await feed.evaluate((element) => element.scrollTop);
  await manual(page, 'Монгол Улсын нийт хүн ам 23 сая болсон.');
  await page
    .locator('.transcript-row')
    .filter({ hasText: 'Монгол Улсын нийт хүн ам 23 сая болсон.' })
    .locator('[data-verdict="INSUFFICIENT_EVIDENCE"]')
    .waitFor();
  const afterScroll = await feed.evaluate((element) => element.scrollTop);
  assert.ok(Math.abs(afterScroll - beforeScroll) < 5, 'New events must preserve reading position');
  await passed('Appending a checked segment preserves the position of an older reader');

  const samplesMs = [];
  for (let sample = 0; sample < 10; sample++) {
    const started = globalThis.performance.now();
    const response = await globalThis.fetch(`${base}/api/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'demo',
        sessionId: `fixture-latency-${globalThis.crypto.randomUUID()}`,
        text: 'Монгол Улс 1961 онд НҮБ-д элссэн.',
        videoTimestampMs: 0,
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.result.verdict, 'SUPPORTED');
    samplesMs.push(Number((globalThis.performance.now() - started).toFixed(3)));
  }
  const sorted = [...samplesMs].sort((left, right) => left - right);
  latency = {
    scope: 'Local keyless authored-fixture HTTP transport, policy, and response parsing only',
    samples: samplesMs.length,
    samplesMs,
    p50Ms: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    percentileMethod: 'nearest rank',
    paidProviderCalls: false,
    sttLatencyMs: null,
    translationLatencyMs: null,
    liveEvidenceLatencyMs: null,
  };
  await writeFile(`${output}/latency.json`, JSON.stringify(latency, null, 2));
  await passed(
    'Ten distinct keyless fixture sessions record local HTTP/policy p50/p95 latency; live stages remain unmeasured',
  );
  const diagnosticResponse = await globalThis.fetch(`${base}/api/diagnostics`);
  const diagnostics = await diagnosticResponse.json();
  assert.equal(diagnostics.liveRequests, 0);
  assert.ok(diagnostics.demoRequests >= 4);
  await passed('API diagnostics confirm fixture requests and zero live provider requests');

  await page.evaluate(() => globalThis.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#experience-menu').click();
  await page.locator('#new-session').click();
  assert.equal(await page.locator('[data-segment-id]').count(), 0);
  assert.equal(await page.locator('#export-session').isDisabled(), true);
  assert.equal(await page.locator('#example-notice').isVisible(), false);
  await passed('New session clears transcript/results and returns to a truthful live empty state');
  assert.equal(
    await page.locator('#source-url').isVisible(),
    false,
    'Optional source URL stays collapsed in the primary current-tab flow',
  );
  await page.locator('#extension-connect').click();
  await page.locator('#extension-dialog').waitFor({ state: 'visible' });
  await page.waitForFunction(() =>
    /^\d{6}$/.test(document.querySelector('#extension-pairing-code')?.textContent || ''),
  );
  assert.match(await page.locator('#extension-dialog').innerText(), /Энэ tab-ийг сонсох/);
  assert.match(await page.locator('#extension-dialog').innerText(), /нэг удаагийн даралт/);
  await page.locator('#extension-dialog [data-close]').last().click();
  await page.locator('#extension-dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-segment-id]').count(), 0);
  await passed(
    'Primary current-tab extension setup opens with a real one-time pairing code without inventing audio/transcripts',
  );
  await page.locator('.secondary-controls > summary').click();
  await page.locator('.source-link-disclosure > summary').click();
  await page.locator('#source-url').waitFor({ state: 'visible' });
  const pagesBefore = page.context().pages().length;
  await page.locator('#source-url').fill('https://127.0.0.1/private');
  await page.locator('#source-form button').click();
  assert.match(await page.locator('#toast').innerText(), /нийтэд нээлттэй/);
  assert.equal(
    page.context().pages().length,
    pagesBefore,
    'Private-host link must not launch another page',
  );
  const sourcePattern = 'https://youtu.be/**';
  await page.context().route(sourcePattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><title>Offline source-launch fixture</title><p>Source launch verified without external network.</p>',
    }),
  );
  const sourcePopup = page.context().waitForEvent('page');
  await page.locator('#source-url').fill('https://youtu.be/dQw4w9WgXcQ');
  await page.locator('#source-form button').click();
  const opened = await sourcePopup;
  await opened.waitForURL('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(
    await opened.evaluate(() => globalThis.opener === null),
    true,
    'Source links must open with noopener isolation',
  );
  await opened.close();
  await page.context().unroute(sourcePattern);
  assert.equal(await page.locator('[data-segment-id]').count(), 0);
  await page.locator('.source-link-disclosure > summary').click();
  await passed(
    'Optional source links reject private hosts and launch public HTTPS in an isolated new tab without automatic audio or transcript (offline fixture)',
  );

  let releaseResponses;
  let responseReady;
  const release = new Promise((done) => {
    releaseResponses = done;
  });
  const ready = new Promise((done) => {
    responseReady = done;
  });
  const delayed = new Set();
  const delayResponse = (route) => {
    const pending = (async () => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      responseReady();
      await release;
      // Reset intentionally aborts the browser request; a discarded route is
      // expected, while a completed route must still be ignored by the new run.
      try {
        await route.fulfill({ response });
      } catch {}
    })();
    delayed.add(pending);
    return pending;
  };
  await page.route('**/api/check/stream', delayResponse);
  await page.locator('#start-demo').click();
  await Promise.race([
    ready,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Pending-check fixture did not arrive')), 5000),
    ),
  ]);
  assert.ok((await page.locator('[data-segment-id]').count()) > 0);
  await page.evaluate(() => globalThis.scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('#experience-menu').click();
  await page.locator('#new-session').click();
  releaseResponses();
  await Promise.all([...delayed]);
  await page.unroute('**/api/check/stream', delayResponse);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('[data-segment-id]').count(), 0);
  assert.equal(await page.locator('[data-verdict]').count(), 0);
  assert.equal(await page.locator('#export-session').isDisabled(), true);
  await passed(
    'A new session discards delayed results from the previous session without resurrecting transcript or verdicts',
  );
  await page.evaluate(() => {
    const store = globalThis.localStorage;
    const sessions = JSON.parse(store.getItem('toil-sessions-v2'));
    const saved = sessions[0];
    for (const segment of saved.segments.slice(0, 2)) segment.speakerId = 'capture-1/speaker-1';
    store.setItem('toil-sessions-v2', JSON.stringify(sessions));
    globalThis.scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.locator('#experience-history').click();
  await page.locator('#history-list [data-open]').first().click();
  const groupButtons = page.locator('.speaker-label:visible');
  assert.deepEqual(await groupButtons.allTextContents(), ['Яригч 1', 'Яригч 1']);
  await groupButtons.first().click();
  await page.locator('#speaker-input').fill('Хэлэлцүүлгийн хөтлөгч');
  await page.locator('#speaker-form [type="submit"]').click();
  assert.deepEqual(await groupButtons.allTextContents(), [
    'Хэлэлцүүлгийн хөтлөгч',
    'Хэлэлцүүлгийн хөтлөгч',
  ]);
  await passed('The studio reopens speaker groups and one edit renames their transcript turns');
  if (redesign) {
    designChecks.push(await inspectAmbientMotion(browser, base, output, errors));
    await passed('The textured human animates with normal motion preference');
  }
  const pendingPage = await browser.newPage({ reducedMotion: 'reduce' });
  try {
    const claimText = 'Монгол Улс 1961 онд НҮБ-д элссэн.';
    await pendingPage.addInitScript((target) => {
      const request = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (input, init) => {
        const response = await request(input, init);
        if (input !== '/api/check/stream' || JSON.parse(init.body).text !== target) return response;
        const lines = (await response.text()).trimEnd().split('\n');
        const encoder = new globalThis.TextEncoder();
        const release = new Promise((resolve) => (globalThis.__finishPendingCheck = resolve));
        const body = new globalThis.ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode(lines[0] + '\n'));
            await release;
            controller.enqueue(encoder.encode(lines.slice(1).join('\n') + '\n'));
            controller.close();
          },
        });
        return new globalThis.Response(body, {
          status: response.status,
          headers: response.headers,
        });
      };
    }, claimText);
    await pendingPage.goto(base);
    await pendingPage.locator('.minimal-start').click();
    await pendingPage.locator('#start-demo').click();
    const row = pendingPage.locator('.transcript-row').filter({ hasText: claimText });
    const pending = row.locator('.pending-claim');
    await pending.waitFor();
    const claimId = await pending.getAttribute('data-check-id');
    assert.ok(claimId);
    assert.match(await pending.innerText(), /Эх сурвалжаар нягталж байна/);
    assert.equal(await row.locator('[data-verdict]').count(), 0);
    await pendingPage.locator('#tab-checks').click();
    await pending.waitFor();
    await pendingPage.locator('#verdict-filter').selectOption('flagged');
    await pending.waitFor({ state: 'hidden' });
    await pendingPage.locator('#verdict-filter').selectOption('all');
    await pending.waitFor();
    await pendingPage.locator('#export-session').click();
    await pendingPage.locator('#save-session').click();
    const savedChecks = await pendingPage.evaluate((text) => {
      const [session] = JSON.parse(globalThis.localStorage.getItem('toil-sessions-v2'));
      return session.segments.find((segment) => segment.text === text).checks;
    }, claimText);
    assert.deepEqual(savedChecks, []);
    await pendingPage.evaluate(() => globalThis.__finishPendingCheck());
    await row.locator('[data-verdict="SUPPORTED"]').waitFor();
    assert.equal(await pending.count(), 0);
    assert.equal(await row.locator('[data-check-id]').getAttribute('data-check-id'), claimId);
    await passed(
      'Studio shows detected claims during research, keeps pending claims out of saved verdicts, and updates the same claim when evidence arrives',
    );
  } finally {
    await pendingPage.close();
  }

  for (const end of ['limit', 'manual', 'split', 'speakers', 'speech-only']) {
    const split = end === 'split';
    const speakers = end === 'speakers';
    const speechOnly = end === 'speech-only';
    const firstPart = 'Монгол Улс 1961 онд';
    const secondPart = 'НҮБ-д элссэн.';
    const fullClaim = `${firstPart} ${secondPart}`;
    const secondClaim = 'Улаанбаатар бол Монгол Улсын нийслэл.';
    let earlierTimestamp;
    let evidenceRequests = 0;
    const limitPage = await browser.newPage({ reducedMotion: 'reduce' });
    try {
      limitPage.on('pageerror', (error) => errors.push(error.message));
      await limitPage.addInitScript((speakers) => {
        globalThis.navigator.mediaDevices.getUserMedia = async () => {
          const context = new globalThis.AudioContext();
          const destination = context.createMediaStreamDestination();
          const tone = context.createOscillator();
          const gain = context.createGain();
          gain.gain.value = speakers ? 0 : 0.15;
          globalThis.__toilSpeakerGain = gain.gain;
          tone.connect(gain).connect(destination);
          tone.start();
          await context.resume();
          globalThis.__toilLimitFixture = destination.stream.getAudioTracks()[0];
          return destination.stream;
        };
      }, speakers);
      await limitPage.route('**/api/local/bootstrap', (route) =>
        route.fulfill({
          json: {
            audioProvider: 'chimege',
            audioConfigured: true,
            liveConfigured: !speechOnly,
            continuationContext: true,
          },
        }),
      );
      await limitPage.route('**/api/check/stream', async (route) => {
        evidenceRequests++;
        const body = route.request().postDataJSON();
        assert.equal(body.cutoffDate, split ? '2026-01-01' : undefined);
        if (speakers) {
          assert.equal(body.continuation, undefined);
          assert.doesNotMatch(JSON.stringify(body), /Хөтлөгч|Зочин/);
        }
        if (split && body.text === secondPart) {
          assert.equal(body.continuation.text, firstPart);
          assert.ok(body.continuation.utteranceId.endsWith('-studio-first-turn'));
          earlierTimestamp = body.continuation.videoTimestampMs;
          assert.ok(earlierTimestamp < body.videoTimestampMs);
          body.text = fullClaim;
          body.videoTimestampMs = earlierTimestamp;
        }
        const response = await route.fetch({
          postData: { ...body, mode: 'demo' },
        });
        await route.fulfill({ response });
      });

      let acknowledgeCommit;
      const committed = new Promise((resolveCommit) => {
        acknowledgeCommit = resolveCommit;
      });
      let markAudioReceived;
      const audioReceived = new Promise((resolveAudio) => {
        markAudioReceived = resolveAudio;
      });
      let markSpeakerChunk;
      const speakerChunk = new Promise((resolveAudio) => {
        markSpeakerChunk = resolveAudio;
      });
      let optedIn = false;
      let firstCommitFrames;
      await limitPage.routeWebSocket('**/api/audio', (socket) => {
        let frames = 0;
        let sentFirstTurn = false;
        socket.onMessage((data) => {
          if (typeof data === 'string') {
            const control = JSON.parse(data);
            if (control.type === 'start')
              socket.send(JSON.stringify({ type: 'ready', gracefulLimit: true }));
            if (control.type === 'finish-on-limit') optedIn = true;
            if (control.type === 'commit') {
              if ((split || speakers) && !sentFirstTurn) {
                sentFirstTurn = true;
                firstCommitFrames = frames;
                socket.send(
                  JSON.stringify({
                    type: 'transcript.final',
                    itemId: 'studio-first-turn',
                    segmentId: control.segmentId,
                    text: speakers ? fullClaim : firstPart,
                  }),
                );
              } else acknowledgeCommit({ socket, segmentId: control.segmentId });
            }
          } else {
            frames++;
            if (frames === (speakers ? 115 : split ? 313 : 12)) {
              markAudioReceived();
              if (end === 'limit') socket.send(JSON.stringify({ type: 'session.ending' }));
            }
            if (speakers && frames === 55) markSpeakerChunk();
          }
        });
      });

      await limitPage.goto(base);
      await limitPage.locator('.minimal-start').click();
      await limitPage.waitForFunction(
        () => document.querySelector('#source-language')?.value === 'mn',
      );
      if (split) {
        await limitPage.locator('#experience-menu').click();
        await limitPage
          .getByRole('button', { name: 'Тохиргоо', exact: true })
          .filter({ visible: true })
          .first()
          .click();
        await limitPage.locator('#cutoff-date').fill('2026-01-01');
        await limitPage.locator('#settings-dialog [data-close]').last().click();
      }
      await limitPage.locator('#audio-source').selectOption('microphone');
      await limitPage.locator('#start-live').click();
      if (speechOnly) {
        await limitPage
          .getByText('Яриаг бичиж байна. Баримт шалгах холболтыг тохируулна уу.')
          .waitFor();
      }
      if (speakers) {
        const selectSpeaker = async (name, known = false) => {
          await limitPage.locator('#choose-speaker').click();
          if (known)
            await limitPage
              .locator('#speaker-options')
              .getByRole('button', { name, exact: true })
              .click();
          else {
            await limitPage.locator('#speaker-input').fill(name);
            await limitPage.locator('#speaker-form [type="submit"]').click();
          }
          assert.equal(await limitPage.locator('#choose-speaker').innerText(), name);
        };
        await selectSpeaker('Хөтлөгч');
        await selectSpeaker('Зочин');
        await selectSpeaker('Хөтлөгч', true);
        assert.equal(evidenceRequests, 0);
        await limitPage.evaluate(() => (globalThis.__toilSpeakerGain.value = 0.15));
        await Promise.race([
          speakerChunk,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('The first labeled chunk did not start')), 5000),
          ),
        ]);
        await selectSpeaker('Зочин', true);
      }
      if (end !== 'limit') {
        await Promise.race([
          audioReceived,
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error('The live studio did not send microphone audio')),
              split || speakers ? 10000 : 5000,
            ),
          ),
        ]);
        if (speakers) await limitPage.locator('[data-verdict="SUPPORTED"]').first().waitFor();
        await limitPage.locator('#stop-session').click();
      }
      await limitPage.locator('#session-state.finishing').waitFor();
      assert.equal(await limitPage.locator('#stop-session').isDisabled(), true);
      assert.equal(await limitPage.locator('#pause-session').isDisabled(), true);
      assert.equal(optedIn, true);
      assert.equal(
        await limitPage.evaluate(() => globalThis.__toilLimitFixture.readyState),
        'ended',
      );
      assert.equal(await limitPage.locator('[data-verdict="SUPPORTED"]').count(), speakers ? 1 : 0);
      const { socket, segmentId } = await Promise.race([
        committed,
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error('The live studio did not commit the last utterance')),
            5000,
          ),
        ),
      ]);
      socket.send(
        JSON.stringify({
          type: 'transcript.final',
          itemId: 'studio-last-turn',
          segmentId,
          text: split ? secondPart : speakers ? secondClaim : fullClaim,
        }),
      );
      await limitPage
        .locator(end === 'limit' ? '#session-state.limit-reached' : '#session-state.stopped')
        .waitFor();
      if (speechOnly) {
        await limitPage.locator('.original-text').filter({ hasText: fullClaim }).waitFor();
        assert.equal(evidenceRequests, 0);
        assert.equal(await limitPage.locator('[data-verdict]').count(), 0);
        assert.equal(await limitPage.locator('#export-session').isDisabled(), false);
        await passed(
          'Studio keeps an exportable Mongolian transcript when evidence is unconfigured',
        );
        continue;
      }
      await limitPage.locator('[data-verdict="SUPPORTED"]').first().waitFor();
      assert.equal(await limitPage.locator('#export-session').isDisabled(), false);
      if (split) {
        const card = limitPage
          .locator('.check-result')
          .filter({ has: limitPage.locator('[data-verdict="SUPPORTED"]') });
        await card.locator('summary').first().click();
        await card.getByText(fullClaim, { exact: true }).waitFor();
        await card.getByText('Баримтын хугацааны хязгаар · 2026-01-01').waitFor();
        await limitPage.locator('#export-session').click();
        await limitPage.locator('#save-session').click();
        const savedCutoff = await limitPage.evaluate(
          () => JSON.parse(globalThis.localStorage.getItem('toil-sessions-v2'))[0].cutoffDate,
        );
        assert.equal(savedCutoff, '2026-01-01');
        await passed(
          'Studio sends the selected cutoff, displays it on the verdict, and saves it with the session',
        );
        assert.equal(
          await card.locator('[data-claim-time]').getAttribute('data-claim-time'),
          String(earlierTimestamp),
        );
        await passed(
          'Studio checks a continuous two-chunk quote and shows when the earlier chunk began',
        );
      } else if (speakers) {
        assert.ok(firstCommitFrames >= 55 && firstCommitFrames < 115);
        const assertSpeakers = async () => {
          for (const [statement, speaker] of [
            [fullClaim, 'Хөтлөгч'],
            [secondClaim, 'Зочин'],
          ]) {
            const row = limitPage.locator('.transcript-row').filter({ hasText: statement });
            await row.locator('.speaker-label').filter({ hasText: speaker }).waitFor();
            await row.locator('summary').first().click();
            await row.locator('[data-claim-speaker]').filter({ hasText: speaker }).waitFor();
          }
        };
        await assertSpeakers();
        await limitPage.locator('#export-session').click();
        await limitPage.locator('#save-session').click();
        await limitPage.reload();
        await limitPage.locator('#experience-history').click();
        await limitPage.locator('#history-list [data-open]').first().click();
        await assertSpeakers();
        await passed(
          'Studio commits an utterance when the speaker changes and restores both labels from history',
        );
      } else
        await passed(
          end === 'limit'
            ? 'Studio duration limit releases microphone audio and retains the final transcript and verdict'
            : 'Studio Finish releases the microphone and completes the final transcript and check',
        );
    } finally {
      await limitPage.close();
    }
  }
  const recordsPage = await browser.newPage();
  try {
    recordsPage.on('pageerror', (error) => errors.push(error.message));
    await recordsPage.goto(base);
    await recordsPage.locator('.minimal-start').click();
    await manual(recordsPage, '2026 оны 9 сарын 7-ны өглөөний хуралдаан хэдэн гишүүнтэй нээгдсэн бэ?');
    const supported = recordsPage.locator('.check-result').filter({
      has: recordsPage.locator('[data-verdict="SUPPORTED"]'),
    });
    await supported.locator('summary').click();
    await supported.locator('a[href$="#page=10"]').waitFor({ state: 'visible' });
    await manual(recordsPage, '2026.09.08-ны УИХ-ын хуралдаан 81 гишүүний ирцтэй нээгдсэн.');
    await recordsPage.locator('.verdict-reason').filter({ hasText: 'энэ хугацааны мэдээлэл алга' }).waitFor();
    await manual(recordsPage, 'Монгол Улс 1961 онд НҮБ-д элссэн.');
    await recordsPage.getByText('Шалгах боломжгүй', { exact: true }).waitFor();
    assert.equal(await recordsPage.locator('[data-verdict="SUPPORTED"]').count(), 1);
    await passed('Typed live checks show the exact official page without keys and distinguish an unavailable provider');
  } finally {
    await recordsPage.close();
  }
  assert.deepEqual(errors, []);
  await passed('No browser runtime exceptions');
  await writeFile(
    `${output}/results.json`,
    JSON.stringify(
      {
        passed: results,
        failed: [],
        at: new Date().toISOString(),
        paidProviderCalls: false,
        actualMongolianAudioVerified: false,
        latency,
        exportValidation,
        warnings,
        ...(redesign ? { designChecks } : {}),
      },
      null,
      2,
    ),
  );
} catch (error) {
  try {
    await activePage?.screenshot({ path: `${output}/failure.png`, fullPage: true });
  } catch {}
  await writeFile(
    `${output}/results.json`,
    JSON.stringify(
      {
        passed: results,
        failed: [String(error)],
        browserErrors: errors,
        failedResponses,
        exportValidation,
        warnings,
        ...(redesign ? { designChecks } : {}),
        at: new Date().toISOString(),
        paidProviderCalls: false,
      },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
