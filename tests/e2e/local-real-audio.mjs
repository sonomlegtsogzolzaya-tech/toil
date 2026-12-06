// End-to-end test against an already-running real local model, not fixture audio.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const [file, phrase, mode] = process.argv.slice(2);
const microphone = mode === '--microphone';
if (!file || !phrase) throw new Error('Pass a real Mongolian WAV path and independently known phrase.');
const base = `http://127.0.0.1:${process.env.PORT || '8788'}`;
const health = await globalThis.fetch(base + '/api/health').then(res => res.json());
assert.equal(health.audioProvider, 'local');
assert.equal(health.liveConfigured, false, 'Use the keyless studio on port 8788.');
assert.equal(health.audioConfigured, true, JSON.stringify(health));
assert.equal(health.exampleMode, false);
const browser = await chromium.launch({channel: 'chrome', headless: true, args: microphone ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve(file)}%noloop`] : []});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}, reducedMotion: 'reduce'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.locator('.minimal-start').click();
  await page.locator('#stt-status.configured').waitFor({timeout: 30000, state: 'attached'});
  assert.equal(await page.locator('#source-language').inputValue(), 'mn');
  assert.equal(await page.locator('#source-language').isDisabled(), true);
  await page.locator('#audio-source').selectOption(microphone ? 'microphone' : 'file');
  if (microphone) await page.locator('#start-live').click();
  else {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('#start-live').click();
    const chooser = await chooserPromise;
    await chooser.setFiles(resolve(file));
  }
  try {
    await page.waitForFunction(expected => {
      const captions = Array.from(document.querySelectorAll('#segment-list .original-text')).map(node => node.textContent).join(' ');
      return captions.toLocaleLowerCase('mn').includes(expected.toLocaleLowerCase('mn'));
    }, phrase, {timeout: 35000});
  } catch (error) {
    console.log('Browser state:', await page.locator('#segment-list').innerText(), await page.locator('#player-tag').innerText(), 'errors:', errors);
    throw error;
  }
  const captions = await page.locator('#segment-list .original-text').allTextContents();
  if (!health.liveConfigured) assert.equal(await page.locator('[data-verdict]').count(), 0);
  assert.deepEqual(errors, []);
  console.log(`${microphone ? 'Microphone-path replay of real speech' : 'Real file upload'} produced browser captions:`, captions.join(' '));
  console.log('Real UI verification passed; evidence configured:', health.liveConfigured);
} finally {
  await browser.close();
}
