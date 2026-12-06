import { spawnSync } from 'node:child_process';
for (const args of [
  ['node_modules/eslint/bin/eslint.js', 'apps', 'packages', 'tests', 'scripts'],
  ['node_modules/typescript/bin/tsc', '--noEmit'],
  ['scripts/test.mjs'],
  ['scripts/build.mjs'],
]) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
