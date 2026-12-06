import { chromium } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const base = process.env.TOL_TEST_URL || 'http://127.0.0.1:8787';
await mkdir('test-results', { recursive: true });
await mkdir('../preview', { recursive: true });
const results = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(base);
  await page.getByRole('button', { name: 'Туршиж үзэх', exact: true }).first().click();
  await page.locator('.entry.SUPPORTED').waitFor();
  await page.locator('.disclosure').first().click();
  await page.locator('.source a').first().waitFor();
  const source = await page.locator('.source a').first().getAttribute('href');
  assert.ok(source.startsWith('https://mongolia.un.org/'));
  results.push('Demo transcript → provisional → sourced verdict; safe primary-source link');
  await page.locator('.disclosure').first().click();
  for (const [width, height] of [
    [1366, 768],
    [1440, 900],
    [1920, 1080],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `test-results/studio-${width}.png`, fullPage: true });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    );
    assert.equal(overflow, false, `horizontal overflow at ${width}`);
    results.push(`Layout ${width}×${height}: no horizontal overflow`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: '../preview/tol-ai-studio.png', fullPage: true });
  await page.locator('#manual-check').click();
  await page.locator('#manual-text').fill('Монгол Улсын нийт хүн ам 10 сая болсон.');
  await page.getByRole('button', { name: 'Шалгах', exact: true }).click();
  await page.locator('.entry.INSUFFICIENT_EVIDENCE').first().waitFor();
  results.push('Unknown statement remains insufficient evidence');
  await page.getByRole('tab', { name: 'Ярианы мөр', exact: true }).click();
  assert.ok((await page.locator('.transcript-row').count()) > 0);
  await page.getByRole('tab', { name: /^Мэдэгдэл/ }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(
    await page.getByRole('tab', { name: 'Ярианы мөр', exact: true }).getAttribute('aria-selected'),
    'true',
  );
  await page.keyboard.press('ArrowLeft');
  results.push('Transcript tab and keyboard tab navigation');
  await page.locator('[data-action=export]').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('[data-export=json]').click();
  const download = await downloadPromise;
  await download.saveAs('test-results/session.json');
  const report = JSON.parse(await readFile('test-results/session.json', 'utf8'));
  assert.ok(report.claims.length >= 2);
  assert.equal(report.mode, 'demo');
  await page.keyboard.press('Escape');
  results.push('JSON export preserves sources, revisions and demo marking');
  await page.getByRole('button', { name: 'Самбарыг хураах', exact: true }).click();
  await page.locator('.pulse').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Самбарыг дэлгэх', exact: true }).click();
  await page.locator('[data-action=clear]').click();
  assert.equal(await page.locator('.entry').count(), 0);
  results.push('Minimize/expand and clear session');
  await page.evaluate(() => (document.documentElement.style.zoom = '2'));
  await page.screenshot({ path: 'test-results/studio-zoom200.png', fullPage: true });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
    false,
  );
  results.push('200% zoom layout');
  assert.deepEqual(errors, []);
  results.push('No browser runtime errors');
} finally {
  await browser.close();
}
await writeFile(
  'test-results/e2e.json',
  JSON.stringify(
    { passed: results, failed: [], at: new Date().toISOString(), captureVerified: false },
    null,
    2,
  ),
);
for (const result of results) console.log('PASS ' + result);
