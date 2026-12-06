import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(root, '..');
const versioned = process.argv.includes('--toil-archives');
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
const demoFiles = [
  'index.html',
  'studio.css',
  'cinematic.css',
  'demo.js',
  'presence/assets/LeePerrySmith.glb',
  'presence/assets/LeePerrySmith_License.txt',
  'presence/assets/Map-COL.jpg',
  'presence/assets/Infinite-Level_02_Tangent_SmoothUV.jpg',
  'presence/assets/Map-SPEC.jpg',
  'presence/assets/poster.png',
  'worklet.js',
  'THIRD-PARTY-NOTICES.txt',
  'fonts/noto-sans-regular.ttf',
  'fonts/noto-sans-bold.ttf',
  'fonts/OFL-Noto-Sans.txt',
  'fonts/lora-variable.ttf',
  'fonts/lora-italic-variable.ttf',
  'fonts/OFL-Lora.txt',
];
const apiFiles = ['server.js', 'THIRD-PARTY-NOTICES.txt'];
const sourceDirectories = ['apps', 'packages', 'scripts', 'tests', 'docs', 'samples'];
const sourceFiles = [
  '.gitignore',
  '.env.example',
  '.prettierignore',
  '.prettierrc.json',
  'eslint.config.mjs',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'README.md',
  'LOCAL-SPEECH.md',
  'CLOUD-DEPLOY.md',
  'Dockerfile',
  '.dockerignore',
  '.gcloudignore',
  'START-TOL.cmd',
  'START-TOIL.cmd',
  'START-TOIL.command',
  'START-TOIL-LOCAL.command',
  'START-HERE.md',
  'SETUP-GEMINI.cmd',
  'SETUP-GEMINI.command',
  'tsconfig.json',
];
const sourceExtensions = new Set([
  '.ts',
  '.mjs',
  '.js',
  '.json',
  '.html',
  '.css',
  '.md',
  '.txt',
  '.py',
  '.sh',
  '.wav',
  '.tsv',
  '.yaml',
  '.yml',
  '.cmd',
  '.ttf',
  '.glb',
  '.jpg',
  '.png',
]);
const excludedDirectories = new Set([
  'node_modules',
  '.git',
  '.release-stage',
  '.test-build',
  'test-results',
]);
const runtimePackages = ['zod', 'ws'];
function inside(base, path) {
  const suffix = relative(base, path);
  return (
    Boolean(suffix) && !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith(`..${sep}`)
  );
}
function stagedPath(base, path) {
  const target = resolve(base, path);
  if (!inside(base, target)) throw new Error(`Release path escapes its stage: ${path}`);
  return target;
}
async function copyFileToStage(source, target) {
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink())
    throw new Error(`Expected regular release file: ${source}`);
  await mkdir(resolve(target, '..'), { recursive: true });
  await cp(source, target, { errorOnExist: true, force: false });
}
async function sourceFilter(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink()) throw new Error(`Symbolic links are not release inputs: ${path}`);
  const name = basename(path);
  if (excludedDirectories.has(name)) return false;
  if (name.startsWith('.env')) return name === '.env.example' && info.isFile();
  if (info.isDirectory()) return true;
  if (!info.isFile() || !sourceExtensions.has(extname(name).toLowerCase())) return false;
  return !/(?:^|[._-])(?:secrets?|credentials?|access[-_]?tokens?)(?:[._-]|$)/i.test(name);
}

// Record the exact build contents, independently of archive bytes and this document.
// Generate before copying docs so the source package contains the release manifest.
const packageInfo = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const buildInfo = JSON.parse(await readFile(resolve(root, 'dist/build-info.json'), 'utf8'));
if (buildInfo.version !== packageInfo.version)
  throw new Error('Build version does not match the project.');
const fullName = versioned ? `Toil-${packageInfo.version}.zip` : 'tol-ai-local.zip';
const chromeName = versioned ? `Toil-Chrome-${packageInfo.version}.zip` : 'tol-ai-extension.zip';
const runtime = [];
const runtimeRoot = await realpath(resolve(root, 'node_modules'));
for (const name of runtimePackages) {
  const directory = await realpath(resolve(root, 'node_modules', name));
  if (!inside(runtimeRoot, directory))
    throw new Error(`Runtime dependency resolves outside project dependencies: ${name}`);
  const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  if (manifest.name !== name) throw new Error(`Unexpected runtime package: ${name}`);
  await readFile(join(directory, 'LICENSE'));
  const files = [];
  async function inventory(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const info = await lstat(path);
      if (info.isSymbolicLink())
        throw new Error(`Runtime package contains a symbolic link: ${name}`);
      if (info.isDirectory()) await inventory(path);
      else if (info.isFile()) {
        if (entry.name.startsWith('.env'))
          throw new Error(`Runtime package contains an environment file: ${name}`);
        const bytes = await readFile(path);
        files.push({
          path: `node_modules/${name}/${relative(directory, path).split(sep).join('/')}`,
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        });
      } else throw new Error(`Unexpected runtime package input: ${name}`);
    }
  }
  await inventory(directory);
  runtime.push({ name, version: manifest.version, license: manifest.license, directory, files });
}
const artifacts = {};
for (const [directory, files] of [
  ['extension', extensionFiles],
  ['demo', demoFiles],
  ['api', apiFiles],
]) {
  artifacts[directory] = [];
  for (const file of files) {
    const path = `dist/${directory}/${file}`;
    const absolute = resolve(root, path);
    const info = await lstat(absolute);
    if (!info.isFile() || info.isSymbolicLink())
      throw new Error(`Expected regular build artifact: ${path}`);
    const bytes = await readFile(absolute);
    artifacts[directory].push({
      path,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
}
const buildInfoBytes = await readFile(resolve(root, 'dist/build-info.json'));
artifacts.buildInfo = [
  {
    path: 'dist/build-info.json',
    bytes: buildInfoBytes.length,
    sha256: createHash('sha256').update(buildInfoBytes).digest('hex'),
  },
];
const releaseManifest =
  JSON.stringify(
    {
      schemaVersion: 2,
      version: packageInfo.version,
      builtAt: buildInfo.builtAt,
      packagedAt: new Date().toISOString(),
      artifacts,
      runtime: {
        includedIn: fullName,
        nodeRequired: '>=22',
        packages: runtime.map(({ name, version, license, files }) => ({
          name,
          version,
          license,
          files,
        })),
      },
    },
    null,
    2,
  ) + '\n';

// Build each archive in fresh staging so removed files cannot survive a release.
const stageBase = resolve(root, '.release-stage');
await mkdir(stageBase, { recursive: true });
const stage = await mkdtemp(join(stageBase, 'release-'));
if (!inside(stageBase, stage)) throw new Error('Invalid release staging directory');
try {
  const sourceStage = stagedPath(stage, 'tol-ai');
  const extensionStage = stagedPath(stage, 'extension');
  const localStage = stagedPath(stage, versioned ? 'local/Toil-Minimal' : 'local/tol-ai');
  await mkdir(sourceStage);
  await mkdir(extensionStage);
  for (const file of sourceFiles)
    await copyFileToStage(resolve(root, file), stagedPath(sourceStage, file));
  for (const directory of sourceDirectories)
    await cp(resolve(root, directory), stagedPath(sourceStage, directory), {
      recursive: true,
      filter: sourceFilter,
      errorOnExist: true,
      force: false,
    });
  await writeFile(stagedPath(sourceStage, 'docs/RELEASE-MANIFEST.json'), releaseManifest);
  for (const [directory, files] of [
    ['extension', extensionFiles],
    ['demo', demoFiles],
    ['api', apiFiles],
  ]) {
    for (const file of files) {
      const source = resolve(root, 'dist', directory, file);
      await copyFileToStage(source, stagedPath(sourceStage, join('dist', directory, file)));
      if (directory === 'extension')
        await copyFileToStage(source, stagedPath(extensionStage, file));
    }
  }
  await copyFileToStage(
    resolve(root, 'dist/build-info.json'),
    stagedPath(sourceStage, 'dist/build-info.json'),
  );
  await mkdir(resolve(localStage, '..'), { recursive: true });
  await cp(sourceStage, localStage, { recursive: true, errorOnExist: true, force: false });
  for (const dependency of runtime) {
    await cp(dependency.directory, stagedPath(localStage, `node_modules/${dependency.name}`), {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: async (path) => {
        const info = await lstat(path);
        if (info.isSymbolicLink()) throw new Error('Runtime copy encountered a symbolic link');
        return info.isDirectory() || info.isFile();
      },
    });
  }
  const manifest = JSON.parse(await readFile(join(extensionStage, 'manifest.json'), 'utf8'));
  for (const file of [
    manifest.background?.service_worker,
    manifest.action?.default_popup,
    manifest.options_page,
  ])
    if (!extensionFiles.includes(file))
      throw new Error(`Manifest references an unapproved release file: ${file}`);
  const releases = [
    { source: extensionStage, name: chromeName, includeBaseDirectory: false },
    { source: localStage, name: fullName, includeBaseDirectory: true },
  ];
  if (!versioned)
    releases.push({ source: sourceStage, name: 'tol-ai-source.zip', includeBaseDirectory: true });
  for (const { source, name, includeBaseDirectory } of releases) {
    const archive = stagedPath(stage, name);
    if (process.platform === 'win32') zipWindows(source, archive, includeBaseDirectory);
    else {
      const entry = includeBaseDirectory ? basename(source) : '.';
      const cwd = includeBaseDirectory ? resolve(source, '..') : source;
      runZip('zip', ['-q', '-X', '-r', archive, entry], { cwd });
    }
  }
  for (const { name } of releases) {
    const target = join(out, name);
    await rename(stagedPath(stage, name), target);
    console.log(
      `${name}: SHA256 ${createHash('sha256')
        .update(await readFile(target))
        .digest('hex')}`,
    );
  }
  await writeFile(resolve(root, 'docs/RELEASE-MANIFEST.json'), releaseManifest);
} finally {
  await rm(stage, { recursive: true, force: true });
}

function runZip(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} could not create the release archive.`);
}

function zipWindows(source, archive, includeBaseDirectory) {
  const quote = (s) => "'" + s.replace(/'/g, "''") + "'";
  const zipScript = [
    "$ErrorActionPreference='Stop'",
    "[System.Reflection.Assembly]::LoadWithPartialName('System.IO.Compression.FileSystem') | Out-Null",
    "[System.Reflection.Assembly]::LoadWithPartialName('System.IO.Compression') | Out-Null",
    `$releaseSource=${quote(source)}`,
    `$releaseArchive=[System.IO.Compression.ZipFile]::Open(${quote(archive)}, [System.IO.Compression.ZipArchiveMode]::Create)`,
    'try {',
    "  foreach ($releaseFile in [System.IO.Directory]::EnumerateFiles($releaseSource, '*', [System.IO.SearchOption]::AllDirectories)) {",
    "    $releaseName=$releaseFile.Substring($releaseSource.Length + 1).Replace('\\', '/')",
    ...(includeBaseDirectory
      ? [`    $releaseName=${quote(basename(source) + '/')} + $releaseName`]
      : []),
    '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($releaseArchive, $releaseFile, $releaseName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null',
    '  }',
    '} finally { $releaseArchive.Dispose() }',
  ].join('\n');
  runZip('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', zipScript], {
    windowsHide: true,
  });
}
