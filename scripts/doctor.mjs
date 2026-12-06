import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  assertNodeVersion,
  projectRoot,
  readLocalEnv,
  validGeminiKey,
  validChimegeToken,
  localPort,
  providerSettings,
} from './local-env.mjs';

let failures = 0;
function report(ok, message) {
  console.log(`${ok ? 'OK' : 'CHECK'}: ${message}`);
  if (!ok) failures++;
}

async function request(url, headers = {}) {
  return globalThis.fetch(url, {
    headers,
    signal: globalThis.AbortSignal.timeout(10000),
    redirect: 'error',
  });
}

try {
  assertNodeVersion();
  console.log('TOL AI local diagnostics. No audio or paid generation request is sent.');
  const env = { ...process.env, ...(await readLocalEnv()) };
  report(true, `Node.js ${process.versions.node}`);
  for (const path of [
    'dist/api/server.js',
    'dist/extension/manifest.json',
    'node_modules/zod/package.json',
    'node_modules/ws/package.json',
  ]) {
    try {
      await access(resolve(projectRoot, path));
      report(true, `${path} is present`);
    } catch {
      report(false, `${path} is missing. Extract the complete tol-ai-local.zip again.`);
    }
  }
  if (process.argv.includes('--offline')) {
    console.log(
      'Offline mode: private .env values, server and Google model access were not tested.',
    );
  } else {
    const key = env.GEMINI_API_KEY || '';
    const token = env.TOL_API_TOKEN || '';
    const { provider: evidence, audioProvider: audio } = providerSettings(env);
    if (audio === 'chimege')
      report(
        validChimegeToken(env.CHIMEGE_API_KEY),
        'Chimege token format. Use the Chimege setup launcher.',
      );
    else if (audio === 'local') console.log('Speech: local PyTorch model. No speech API key needed. See LOCAL-SPEECH.md.');
    else console.log(`Test speech provider: ${audio}.`);
    if (evidence === 'gemini' || audio === 'gemini')
      report(
        validGeminiKey(key),
        'Gemini key format. Run SETUP-GEMINI.command on Mac or SETUP-GEMINI.cmd on Windows.',
      );
    if (evidence === 'openai' || audio === 'openai')
      report(
        Boolean(env.OPENAI_API_KEY?.trim()),
        'OpenAI key configured in the private .env file.',
      );
    const endpoint = `http://127.0.0.1:${localPort(env)}`;
    try {
      const health = await request(`${endpoint}/api/health`, { Authorization: `Bearer ${token}` });
      const value = health.ok ? await health.json() : {};
      report(health.ok && value.ok === true, 'Local server health. Keep START-TOL.cmd running.');
      if (health.ok && value.ok === true) {
        report(
          value.audioConfigured && value.audioProvider === audio,
          'Running server speech configuration. Restart Toil after setup.',
        );
        report(
          value.liveConfigured && value.provider === evidence,
          'Running server evidence configuration. Restart Toil after setup.',
        );
      }
      const diagnostics = await request(`${endpoint}/api/diagnostics`, {
        Authorization: `Bearer ${token}`,
      });
      report(
        diagnostics.ok,
        'Authenticated server access. Restart the server after changing .env.',
      );
    } catch {
      report(false, 'Local server is unreachable. Run START-TOL.cmd and keep its window open.');
    }
    if ((evidence === 'gemini' || audio === 'gemini') && validGeminiKey(key)) {
      try {
        const models = [];
        let pageToken;
        for (let page = 0; page < 10; page++) {
          const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
          url.searchParams.set('pageSize', '1000');
          if (pageToken) url.searchParams.set('pageToken', pageToken);
          const response = await request(url.href, { 'x-goog-api-key': key });
          if (!response.ok) {
            report(
              false,
              `Google model-list request returned HTTP ${response.status}. Check key access/restrictions in Google AI Studio.`,
            );
            break;
          }
          const body = await response.json();
          for (const model of body.models || [])
            if (typeof model.name === 'string') models.push(model.name);
          pageToken = body.nextPageToken;
          if (!pageToken) {
            report(true, 'Google accepted the key for the read-only model-list request.');
            const configuredModels = [
              ...(evidence === 'gemini' ? [env.GEMINI_MODEL || 'gemini-3.8-flash'] : []),
              ...(audio === 'gemini'
                ? [env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe-live']
                : []),
            ];
            for (const model of configuredModels)
              report(
                models.includes(`models/${model}`),
                `Configured model ${model} is listed for this key. If absent, select an available compatible model in .env.`,
              );
            break;
          }
          if (page === 9)
            report(
              false,
              'Model list pagination limit reached; model availability was not confirmed.',
            );
        }
      } catch {
        report(
          false,
          'Google model-list request failed. Check Internet access, proxy and key restrictions.',
        );
      }
    }
    console.log(
      'A successful model-list check does not measure Mongolian transcription, evidence accuracy, or live latency.',
    );
  }
  process.exitCode = failures ? 1 : 0;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
