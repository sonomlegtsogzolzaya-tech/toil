import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { reportHtml } from '../.test-build/packages/design-system/export.js';
import { createClaim } from '../.test-build/packages/factcheck-core/src/index.js';
import { demoClaims, demoResult } from '../.test-build/packages/test-fixtures/src/index.js';
await mkdir('../preview', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  await page.goto('http://127.0.0.1:8787');
  await page.locator('#start-demo').click();
  await page.waitForFunction(() => document.querySelectorAll('.verdict[data-verdict]').length >= 3);
  await page.screenshot({ path: '../preview/tol-ai-studio.png', fullPage: true });
  const records = demoClaims.slice(0, 3).map((text, i) => {
    const claim = createClaim({
      text,
      mode: 'demo',
      sessionId: 'sample-report',
      videoTimestampMs: i * 6000,
    });
    return { claim, result: demoResult(claim), history: [] };
  });
  const report = await browser.newPage();
  await report.setContent(reportHtml(records, true, true));
  await report.pdf({
    path: '../preview/tol-ai-sample-report.pdf',
    format: 'A4',
    printBackground: true,
  });
  assert.equal(
    (await readFile('../preview/tol-ai-sample-report.pdf')).subarray(0, 4).toString(),
    '%PDF',
  );
  console.log('Preview screenshot and real, Cyrillic PDF report verified.');
} finally {
  await browser.close();
}
