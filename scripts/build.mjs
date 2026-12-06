import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { resolver } from './resolver.mjs';
const root = process.cwd();
const studioFontFiles = [
  'noto-sans-regular.ttf',
  'noto-sans-bold.ttf',
  'OFL-Noto-Sans.txt',
  'lora-variable.ttf',
  'lora-italic-variable.ttf',
  'OFL-Lora.txt',
];
const extensionFiles = [
  'background.js',
  'content.js',
  'manifest.json',
  'offscreen.html',
  'offscreen.js',
  'options.css',
  'options.html',
  'options.js',
  'popup.css',
  'intruth-popup.css',
  'popup.html',
  'popup.js',
  'report.html',
  'report.js',
  'worklet.js',
  'THIRD-PARTY-NOTICES.txt',
];
async function dependencyNotice(name) {
  const manifest = JSON.parse(
    await readFile(resolve('node_modules', name, 'package.json'), 'utf8'),
  );
  const license = await readFile(resolve('node_modules', name, 'LICENSE'), 'utf8');
  return `${name} ${manifest.version}\n${'-'.repeat(72)}\n${license.trim()}\n`;
}
await mkdir('dist/extension', { recursive: true });
await mkdir('dist/demo', { recursive: true });
await mkdir('dist/api', { recursive: true });
const base = {
  bundle: true,
  absWorkingDir: root,
  logLevel: 'warning',
  target: 'chrome116',
  loader: { '.css': 'text' },
  legalComments: 'eof',
  minify: true,
  tsconfigRaw: { compilerOptions: { target: 'ES2022', useDefineForClassFields: true } },
  plugins: [resolver()],
};
const jobs = [
  ['background', 'background/index.ts', 'esm'],
  ['offscreen', 'offscreen/index.ts', 'esm'],
  ['worklet', 'offscreen/worklet.ts', 'iife'],
  ['popup', 'popup/index.ts', 'iife'],
  ['options', 'options/index.ts', 'iife'],
  ['report', 'report/index.ts', 'iife'],
  ['content', 'content/index.ts', 'iife'],
];
for (const [name, path, format] of jobs)
  await build({
    ...base,
    entryPoints: [`apps/extension/src/${path}`],
    outfile: `dist/extension/${name}.js`,
    format,
  });
await build({
  ...base,
  entryPoints: ['apps/demo/main.ts'],
  outfile: 'dist/demo/demo.js',
  format: 'esm',
});
await build({
  ...base,
  entryPoints: ['apps/extension/src/offscreen/worklet.ts'],
  outfile: 'dist/demo/worklet.js',
  format: 'iife',
});
await build({
  bundle: true,
  entryPoints: ['apps/api/src/server.ts'],
  outfile: 'dist/api/server.js',
  format: 'esm',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  logLevel: 'warning',
  tsconfigRaw: { compilerOptions: { target: 'ES2022' } },
  plugins: [resolver(true)],
});
await copyFile('apps/extension/manifest.json', 'dist/extension/manifest.json');
for (const [directory, file] of [
  ['popup', 'popup.html'],
  ['popup', 'popup.css'],
  ['popup', 'intruth-popup.css'],
  ['options', 'options.html'],
  ['options', 'options.css'],
  ['offscreen', 'offscreen.html'],
  ['report', 'report.html'],
])
  await copyFile(`apps/extension/src/${directory}/${file}`, `dist/extension/${file}`);
await copyFile('apps/demo/index.html', 'dist/demo/index.html');
await copyFile('apps/demo/studio.css', 'dist/demo/studio.css');
await copyFile('apps/demo/cinematic.css', 'dist/demo/cinematic.css');
await mkdir('dist/demo/presence/assets', { recursive: true });
for (const file of [
  'LeePerrySmith.glb',
  'LeePerrySmith_License.txt',
  'Map-COL.jpg',
  'Infinite-Level_02_Tangent_SmoothUV.jpg',
  'Map-SPEC.jpg',
  'poster.png',
])
  await copyFile(`apps/demo/presence/assets/${file}`, `dist/demo/presence/assets/${file}`);
await mkdir('dist/demo/fonts', { recursive: true });
for (const file of studioFontFiles)
  await copyFile(`apps/demo/fonts/${file}`, `dist/demo/fonts/${file}`);
const studioFontNotice = await readFile('apps/demo/fonts/OFL-Noto-Sans.txt', 'utf8');
const loraFontNotice = await readFile('apps/demo/fonts/OFL-Lora.txt', 'utf8');
const avatarNotice = await readFile('apps/demo/presence/assets/LeePerrySmith_License.txt', 'utf8');
const inTruthNotice = await readFile('docs/INTRUTH-LICENSE.txt', 'utf8');
const zodNotice = await dependencyNotice('zod');
const wsNotice = await dependencyNotice('ws');
const browserNotice = `THIRD-PARTY NOTICES\n\nThis browser bundle includes Zod. Its full license follows.\n\n${zodNotice}`;
const runtimeNotice = `THIRD-PARTY NOTICES\n\nThe Node.js API uses Zod and ws as external runtime dependencies.\nTheir full licenses follow. Dependencies installed separately retain their own notices.\n\n${zodNotice}\n${wsNotice}`;
await writeFile('dist/extension/THIRD-PARTY-NOTICES.txt', browserNotice + '\nInTruth interface by Risha Panigrahi — https://github.com/rpanigrahi222/intruth-factcheck\n' + inTruthNotice);
await writeFile(
  'dist/demo/THIRD-PARTY-NOTICES.txt',
  `${browserNotice}\nNoto Sans fonts used by the studio\n${'-'.repeat(72)}\n${studioFontNotice}\nLora fonts used by the studio\n${'-'.repeat(72)}\n${loraFontNotice}\nAnimated human scan adapted from Lee Perry-Smith / Infinite-Realities\n${avatarNotice}`,
);
await writeFile('dist/api/THIRD-PARTY-NOTICES.txt', runtimeNotice);
await mkdir('docs', { recursive: true });
await writeFile(
  'docs/THIRD-PARTY-NOTICES.txt',
  `${runtimeNotice}\nNoto Sans fonts used by the studio\n${'-'.repeat(72)}\n${studioFontNotice}\nLora fonts used by the studio\n${'-'.repeat(72)}\n${loraFontNotice}\nInTruth UI by Risha Panigrahi — https://github.com/rpanigrahi222/intruth-factcheck\n${inTruthNotice}`,
);
const manifest = JSON.parse(await readFile('dist/extension/manifest.json', 'utf8'));
for (const file of [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_page,
  'offscreen.html',
  'report.html',
  'report.js',
  'content.js',
  'worklet.js',
]) {
  if (!extensionFiles.includes(file))
    throw new Error(`Manifest references an unapproved build file: ${file}`);
  await readFile(resolve('dist/extension', file));
}
let total = 0;
for (const file of extensionFiles)
  total += (await readFile(resolve('dist/extension', file))).length;
await writeFile(
  'dist/build-info.json',
  JSON.stringify(
    {
      version: JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).version,
      builtAt: new Date().toISOString(),
      extensionBytes: total,
      manifestFilesVerified: true,
    },
    null,
    2,
  ),
);
console.log(
  `Built extension (${Math.round(total / 1024)} KiB), API and interactive studio. Manifest references verified.`,
);
