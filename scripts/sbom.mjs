import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const components = [];
const application = JSON.parse(await readFile('package.json', 'utf8'));
for (const directory of await readdir('node_modules/.pnpm', { withFileTypes: true })) {
  if (!directory.isDirectory() || directory.name === 'node_modules') continue;
  const modules = join('node_modules/.pnpm', directory.name, 'node_modules');
  let names;
  try {
    names = await readdir(modules);
  } catch {
    continue;
  }
  for (const name of names) {
    const packages = name.startsWith('@')
      ? (await readdir(join(modules, name))).map((x) => `${name}/${x}`)
      : [name];
    for (const pkg of packages) {
      try {
        const value = JSON.parse(await readFile(join(modules, pkg, 'package.json'), 'utf8'));
        if (components.some((c) => c.name === value.name && c.version === value.version)) continue;
        let license =
          value.license || value.licenses?.map((l) => l.type).join(', ') || 'UNDECLARED';
        if (typeof license === 'object') license = license.type || JSON.stringify(license);
        components.push({
          type: 'library',
          name: value.name,
          version: value.version,
          licenses: [{ license: { id: license } }],
          purl: `pkg:npm/${value.name.replace('@', '%40')}@${value.version}`,
          scope: 'required',
        });
      } catch {}
    }
  }
}
components.sort((a, b) => a.name.localeCompare(b.name));
await mkdir('docs', { recursive: true });
await writeFile(
  'docs/SBOM.cdx.json',
  JSON.stringify(
    {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      version: 1,
      metadata: {
        timestamp: new Date().toISOString(),
        component: { type: 'application', name: application.name, version: application.version },
      },
      components,
    },
    null,
    2,
  ),
);
await writeFile(
  'docs/DEPENDENCIES.md',
  '# Resolved dependency inventory\n\nGenerated from installed package manifests. This inventory records licenses; it does not grant upstream reference-project rights. Build/browser tools are development dependencies and are not included in the extension ZIP.\n\n| Package | Version | Declared license |\n|---|---|---|\n' +
    components.map((c) => `| ${c.name} | ${c.version} | ${c.licenses[0].license.id} |`).join('\n') +
    '\n\nRuntime: Zod validates untrusted payloads; ws connects the backend transcription proxy. Browser bundle uses Zod but no Node ws. Esbuild compiles isolated scripts; TypeScript checks contracts; Playwright verifies actual browser interactions.\n',
);
console.log(`SBOM: ${components.length} resolved components.`);
