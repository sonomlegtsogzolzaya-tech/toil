import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import {
  assertNodeVersion,
  projectRoot,
  readLocalEnv,
  localPort,
  providerSettings,
} from './local-env.mjs';

async function existingServer(endpoint, env) {
  try {
    const response = await globalThis.fetch(`${endpoint}/api/health`, {
      signal: globalThis.AbortSignal.timeout(1000),
      redirect: 'error',
    });
    if (!response.ok) return false;
    const health = await response.json();
    if (health.schemaVersion !== '1' || health.ok !== true)
      throw new Error('Another application is using the selected port. Change PORT in .env.');
    const authenticated = await globalThis.fetch(`${endpoint}/api/diagnostics`, {
      headers: { Authorization: `Bearer ${env.TOL_API_TOKEN || ''}` },
      signal: globalThis.AbortSignal.timeout(1000),
      redirect: 'error',
    });
    const configured = providerSettings(env);
    if (
      !authenticated.ok ||
      Object.entries(configured).some(([key, value]) => health[key] !== value)
    )
      throw new Error(
        'An older TOL server is running with different settings. Close its terminal, then restart.',
      );
    return true;
  } catch (error) {
    if (error.message.startsWith('Another application') || error.message.startsWith('An older TOL'))
      throw error;
    return false;
  }
}

function openBrowser(url) {
  if (process.platform === 'win32' && !process.argv.includes('--no-open'))
    spawn('cmd.exe', ['/d', '/c', 'start', '', url], { windowsHide: true, stdio: 'ignore' }).on(
      'error',
      () => {},
    );
  console.log(`Open ${url} in Chrome or Edge to use Toil AI.`);
}

try {
  assertNodeVersion();
  process.chdir(projectRoot);
  if (process.argv.includes('--help')) {
    console.log('node scripts/start.mjs [--no-open] [--local-speech]');
    console.log(
      'Starts the local studio, with or without provider keys. No installation or key prompt.',
    );
    process.exit(0);
  }
  for (const path of ['node_modules/zod/package.json', 'node_modules/ws/package.json'])
    try {
      await access(resolve(projectRoot, path));
    } catch {
      throw new Error(
        'Runtime dependencies are missing. Use the complete prepared project or install its locked dependencies before launching.',
      );
    }
  const buildFiles = [
    'dist/api/server.js',
    'dist/demo/index.html',
    'dist/demo/demo.js',
    'dist/demo/studio.css',
    'dist/demo/worklet.js',
  ];
  let needsBuild = false;
  for (const path of buildFiles) {
    try {
      await access(resolve(projectRoot, path));
    } catch {
      needsBuild = true;
    }
  }
  if (needsBuild) {
    try {
      await access(resolve(projectRoot, 'node_modules/esbuild/package.json'));
    } catch {
      throw new Error(
        'Build files are missing and esbuild is not installed. Restore the prepared project or run the documented dependency setup first.',
      );
    }
    console.log('Preparing the local studio build...');
    const build = spawnSync(process.execPath, ['scripts/build.mjs'], {
      cwd: projectRoot,
      stdio: 'inherit',
    });
    if (build.status !== 0) throw new Error('The studio build failed. Review the error above.');
  }
  // Separate keyless studio, even when the regular studio is running.
  const localOnly = process.argv.includes('--local-speech');
  const env = localOnly
    ? {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: process.env.PORT || '8788',
        AI_PROVIDER: 'gemini',
        STT_PROVIDER: 'local',
        STT_LOCAL_PORT: process.env.STT_LOCAL_PORT || '8790',
        STT_DEVICE: process.env.STT_DEVICE || 'auto',
        HF_HUB_OFFLINE: '1',
      }
    : { ...process.env, ...(await readLocalEnv()) };
  const port = localPort(env);
  const endpoint = `http://127.0.0.1:${port}`;
  if (env.NODE_ENV !== 'test') env.STT_PROVIDER ??= 'gemini';
  if (env.NODE_ENV !== 'production') {
    const origins = (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    env.ALLOWED_ORIGINS = [...new Set([...origins, endpoint, `http://localhost:${port}`])].join(
      ',',
    );
  }
  if (await existingServer(endpoint, env)) {
    console.log('The local Toil AI server is already running.');
    openBrowser(endpoint);
  } else {
    let speech;
    if (env.NODE_ENV !== 'test' && env.STT_PROVIDER === 'local') {
      const port = env.STT_LOCAL_PORT || '8790';
      const running = await globalThis.fetch(`http://127.0.0.1:${port}/health`, {signal: globalThis.AbortSignal.timeout(1000)}).then(r => r.ok).catch(() => false);
      if (!running) {
        const python = resolve(projectRoot, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
        const speechArgs = ['apps/speech/server.py', '--port', port, '--device', env.STT_DEVICE || 'auto'];
        if (env.STT_ARCHITECTURE) speechArgs.push('--architecture', env.STT_ARCHITECTURE);
        if (env.STT_MODEL_PATH) speechArgs.push('--model', env.STT_MODEL_PATH);
        speech = spawn(python, speechArgs, {cwd: projectRoot, env, stdio: 'inherit'});
        speech.on('error', () => console.error('Local speech setup required: follow LOCAL-SPEECH.md.'));
        process.once('exit', () => speech?.kill());
      }
    }
    const server = spawn(process.execPath, ['dist/api/server.js'], {
      cwd: projectRoot,
      env,
      stdio: 'inherit',
    });
    server.once('error', () => {
      console.error('The server process could not be launched. Check your Node.js installation.');
    });
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (server.exitCode !== null) break;
      if (await existingServer(endpoint, env)) {
        ready = true;
        break;
      }
      await setTimeout(200);
    }
    if (!ready) {
      server.kill();
      throw new Error(
        'The server did not start. Review the error above, then run node scripts/doctor.mjs.',
      );
    }
    console.log('Keep this terminal open while using Toil AI. Press Ctrl+C to stop.');
    openBrowser(endpoint);
    const stop = () => server.kill();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    const code = await new Promise((resolveCode) => {
      if (server.exitCode !== null) resolveCode(server.exitCode);
      else server.once('exit', resolveCode);
    });
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.exitCode = typeof code === 'number' ? code : 0;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
