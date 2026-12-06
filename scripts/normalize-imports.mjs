import { readFile, writeFile, readdir } from 'node:fs/promises';
async function walk(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}/${item.name}`;
    if (item.isDirectory()) await walk(path);
    else if (item.name.endsWith('.ts')) {
      const source = await readFile(path, 'utf8');
      const next = source.replace(
        /((?:from\s*|import\s*\()(['"]))((?:\.{1,2}\/)[^'"]+)(\2)/g,
        (full, before, q, p, after) => (/\.[a-z]+$/i.test(p) ? full : `${before}${p}.js${after}`),
      );
      if (next !== source) await writeFile(path, next);
    }
  }
}
for (const dir of ['apps', 'packages', 'tests']) await walk(dir);
