import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { projectRoot, assertNodeVersion } from './local-env.mjs';
import { modelBytes, modelFile, modelUrl, validModel } from './speaker-model.mjs';

assertNodeVersion();
const directory = join(projectRoot, '.toil-speakers');
const model = join(directory, modelFile);

await mkdir(directory, { recursive: true });
if (!(await readFile(model).then(validModel, () => false))) {
  const response = await globalThis.fetch(modelUrl, {
    signal: globalThis.AbortSignal.timeout(90000),
  });
  if (!response.ok || !response.body) throw new Error('Could not download the WeSpeaker model.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > modelBytes) throw new Error('The downloaded model is too large.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!validModel(bytes))
    throw new Error('The downloaded model did not match its expected SHA-256.');
  const staging = `${model}.${process.pid}.tmp`;
  try {
    await writeFile(staging, bytes, { flag: 'wx' });
    await rename(staging, model);
  } finally {
    await rm(staging, { force: true });
  }
}
await writeFile(
  join(directory, 'package.json'),
  JSON.stringify({
    private: true,
    dependencies: { 'sherpa-onnx-node': '2.0.1' },
  }),
);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const options = { cwd: directory, stdio: 'inherit', shell: process.platform === 'win32' };
const pnpm = resolve(dirname(process.execPath), '../node_modules/pnpm/bin/pnpm.cjs');
let task = spawnSync(
  npm,
  ['install', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund'],
  options,
);
if (task.error?.code === 'ENOENT' && existsSync(pnpm)) {
  task = spawnSync(
    process.execPath,
    [pnpm, 'install', '--ignore-workspace', '--ignore-scripts', '--prod'],
    { cwd: directory, stdio: 'inherit' },
  );
}
if (task.error || task.status !== 0) {
  throw new Error('Install Node.js with npm and run node scripts/setup-speakers.mjs again.');
}
console.log('Speaker grouping assets installed. Restart Toil to load them.');
