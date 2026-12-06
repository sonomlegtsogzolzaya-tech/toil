import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
await mkdir('.test-build', { recursive: true });
await writeFile('.test-build/package.json', '{"type":"module"}');
const tests = (await readdir('tests')).filter((x) => x.endsWith('.test.ts'));
const compile = spawnSync(
  process.execPath,
  ['node_modules/typescript/bin/tsc', '--noEmit', 'false', '--outDir', '.test-build'],
  { stdio: 'inherit' },
);
if (compile.status !== 0) process.exit(compile.status || 1);
const result = spawnSync(
  process.execPath,
  ['--test', ...tests.map((f) => `.test-build/tests/${f.replace(/\.ts$/, '.js')}`)],
  { stdio: 'inherit' },
);
process.exitCode = result.status || 0;
