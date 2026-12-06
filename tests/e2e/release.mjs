import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { chromium } from '@playwright/test';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const stage = await mkdtemp(join(tmpdir(), 'toil clean release-'));
const project = join(stage, 'Toil-Minimal');
const extension = join(stage, 'Chrome extension');
const reservation = createServer().listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise((resolveClose) => reservation.close(resolveClose));
const endpoint = `http://127.0.0.1:${port}`;
const windows = process.platform === 'win32';
let server, browser;

try {
  for (const [name, destination] of [
    [`Toil-${version}.zip`, stage],
    [`Toil-Chrome-${version}.zip`, extension],
  ]) {
    const archive = resolve('..', name);
    if (windows) {
      const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
      execFileSync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(destination)}`,
      ]);
    } else execFileSync('unzip', ['-q', archive, '-d', destination]);
  }

  await assert.rejects(access(join(project, '.env')), { code: 'ENOENT' });
  const setupKeys = {
    GEMINI_API_KEY: 'gemini-release-fixture-key',
    CHIMEGE_API_KEY: 'chimege-release-fixture+/=',
  };
  for (const [launcher, flag, name] of [
    ['SETUP-CHIMEGE.command', '--chimege', 'CHIMEGE_API_KEY'],
    ['SETUP-GEMINI.command', undefined, 'GEMINI_API_KEY'],
  ]) {
    const mac = process.platform === 'darwin';
    const output = execFileSync(
      mac ? join(project, launcher) : process.execPath,
      [...(mac ? [] : ['scripts/setup.mjs', ...(flag ? [flag] : [])]), '--ensure'],
      {
        cwd: project,
        env: {
          PATH: dirname(process.execPath) + delimiter + process.env.PATH,
          HOME: process.env.HOME,
          SystemRoot: process.env.SystemRoot,
          [name]: setupKeys[name],
        },
        encoding: 'utf8',
      },
    );
    assert.ok(!output.includes(setupKeys[name]));
  }
  const configPath = join(project, '.env');
  const configured = parseEnv(await readFile(configPath, 'utf8'));
  assert.equal(configured.CHIMEGE_API_KEY, setupKeys.CHIMEGE_API_KEY);
  assert.equal(configured.GEMINI_API_KEY, setupKeys.GEMINI_API_KEY);
  assert.equal(configured.STT_PROVIDER, 'chimege');
  assert.equal(configured.AI_PROVIDER, 'gemini');
  if (!windows) assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  await rm(configPath);
  console.log('PASS packaged setup stores both fixtures privately and keeps Chimege selected');
  const release = JSON.parse(await readFile(join(project, 'docs/RELEASE-MANIFEST.json'), 'utf8'));
  const records = Object.values(release.artifacts)
    .flat()
    .concat(release.runtime.packages.flatMap((dependency) => dependency.files));
  for (const { path, bytes, sha256 } of records) {
    const data = await readFile(join(project, path));
    assert.equal(data.length, bytes, path);
    assert.equal(createHash('sha256').update(data).digest('hex'), sha256, path);
  }
  for (const { path } of release.artifacts.extension) {
    const standalone = join(extension, path.replace(/^dist\/extension\//u, ''));
    assert.deepEqual(await readFile(standalone), await readFile(join(project, path)), path);
  }
  const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(manifest.host_permissions, undefined);

  server = spawn(
    process.platform === 'darwin' ? join(project, 'START-TOIL.command') : process.execPath,
    process.platform === 'darwin' ? [] : ['scripts/start.mjs', '--no-open'],
    {
      cwd: project,
      env: {
        PATH: dirname(process.execPath) + delimiter + process.env.PATH,
        HOME: process.env.HOME,
        SystemRoot: process.env.SystemRoot,
        PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  server.stdout.on('data', (data) => (output += data));
  server.stderr.on('data', (data) => (output += data));
  let health;
  for (let attempt = 0; attempt < 75 && server.exitCode === null; attempt++) {
    await setTimeout(200);
    if (!output.includes('Keep this terminal open')) continue;
    const response = await globalThis.fetch(`${endpoint}/api/health`, {
      signal: globalThis.AbortSignal.timeout(2000),
    });
    if (!response.ok) continue;
    health = await response.json();
    break;
  }
  assert.equal(health?.ok, true, output);
  assert.equal(health.audioConfigured, false);
  assert.equal(health.liveConfigured, false);
  assert.equal((await globalThis.fetch(`${endpoint}/presence/assets/LeePerrySmith.glb`)).ok, true);
  console.log('PASS clean full release starts with its bundled runtime and 3D asset');

  browser = await chromium.launchPersistentContext(join(stage, 'profile'), {
    channel: process.env.TOL_BROWSER_CHANNEL || 'chrome',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging'],
  });
  const cdp = await browser.browser().newBrowserCDPSession();
  await cdp.send('Extensions.loadUnpacked', { path: extension });
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).hostname;
  const page = await browser.newPage();
  await page.goto(endpoint);
  await page.locator('.minimal-start').click();
  await page.locator('#start-demo').click();
  await page.locator('[data-verdict="SUPPORTED"]').first().waitFor();
  console.log('PASS packaged studio runs the Mongolian example through the local API');

  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await page.bringToFront();
  const targets = await cdp.send('Target.getTargets', { filter: [{}] });
  const target = targets.targetInfos.find((item) => item.type === 'tab' && item.url === page.url());
  assert.ok(target);
  await cdp.send('Extensions.triggerAction', { id, targetId: target.targetId });
  const started = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ target: 'background', type: 'start', mode: 'demo' }),
  );
  assert.equal(started.ok, true, started.error);
  const verdict = page.locator('#tol-evidence-lens').locator('.entry.SUPPORTED').first();
  assert.equal(await page.locator('#tol-evidence-lens [data-action="finish"]').isVisible(), false);
  await verdict.locator('.disclosure').click();
  await verdict.locator('a[href^="https://mongolia.un.org/"]').first().waitFor();
  assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), false);
  console.log(
    'PASS unchanged Chrome release shows a sourced Mongolian verdict on the selected tab',
  );

  await writeFile(
    configPath,
    `STT_PROVIDER=chimege\nCHIMEGE_API_KEY=${setupKeys.CHIMEGE_API_KEY}\n`,
    {
      mode: 0o600,
    },
  );
  const secondStart = spawnSync(process.execPath, ['scripts/start.mjs', '--no-open'], {
    cwd: project,
    env: { PORT: String(port), SystemRoot: process.env.SystemRoot },
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(secondStart.status, 1, secondStart.stderr);
  assert.match(secondStart.stderr, /running with different settings/);
  assert.ok(!secondStart.stderr.includes(setupKeys.CHIMEGE_API_KEY));
  console.log('PASS starting again after Chimege setup detects the older unconfigured server');
} finally {
  try {
    await browser?.close();
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
    await rm(stage, { recursive: true, force: true });
  }
}
