import { readFile, lstat, mkdir, unlink, symlink, cp } from 'node:fs/promises';
import { resolve, dirname, join, sep, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const project = dirname(fileURLToPath(import.meta.url));
const moduleRoot = join(project, 'node_modules');
const graph = JSON.parse(await readFile(join(moduleRoot,'.package-map.json'),'utf8')).packages;
let restored = 0, copied = 0, absent = 0;
const materialized=[];
const inside = (path) => path.startsWith(moduleRoot + sep);
for (const [key,pkg] of Object.entries(graph)) {
  const payload = key === '.' ? project : resolve(moduleRoot,pkg.url);
  try { await lstat(payload); } catch { absent++; continue; }
  const marker = `${sep}node_modules${sep}`;
  const owner = key === '.' ? moduleRoot : payload.slice(0,payload.lastIndexOf(marker)+marker.length-1);
  if (owner !== moduleRoot && !inside(owner)) throw new Error('Invalid dependency owner');
  for (const [name,dependencyKey] of Object.entries(pkg.dependencies)) {
    if (name === 'tol-ai') continue;
    const dependency = graph[dependencyKey];
    if (!dependency) throw new Error('Unknown dependency');
    const target = resolve(moduleRoot,dependency.url), destination = resolve(owner,name);
    if (!inside(destination) || !inside(target)) throw new Error('Dependency path leaves project');
    if (target === destination) continue;
    try { await lstat(target); } catch { continue; }
    try {
      const info = await lstat(destination);
      if (!info.isSymbolicLink()) { if (name === 'esbuild') materialized.push(destination); continue; }
      await unlink(destination);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await mkdir(dirname(destination),{recursive:true});
    try {
      await symlink(process.platform === 'win32' ? target : relative(dirname(destination),target),destination,process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (!['EPERM','EACCES','ENOTSUP'].includes(error.code)) throw error;
      // Restricted environments may prohibit directory links. Materialize the same
      // packaged files instead; no elevation, settings changes, or network access.
      await cp(target,destination,{recursive:true,dereference:false,errorOnExist:true,force:false});
      materialized.push(destination);
      copied++;
    }
    restored++;
  }
}
const rootEsbuild=await lstat(join(moduleRoot,'esbuild')).catch(()=>undefined);
if (copied || (rootEsbuild && !rootEsbuild.isSymbolicLink())) {
  // Copies do not inherit pnpm's realpath resolution. Make cached transitive
  // packages visible from the project root, preserving direct dependency versions.
  for (const [key,pkg] of Object.entries(graph)) {
    if (key === '.') continue;
    const target=resolve(moduleRoot,pkg.url);
    let manifest;
    try {manifest=JSON.parse(await readFile(join(target,'package.json'),'utf8'));} catch {continue;}
    if (!/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(manifest.name)) throw new Error('Invalid package name');
    const destination=resolve(moduleRoot,manifest.name);
    if (!inside(destination)) throw new Error('Invalid hoisted dependency path');
    try {await lstat(destination);continue;} catch {}
    await mkdir(dirname(destination),{recursive:true});
    await cp(target,destination,{recursive:true,dereference:false,errorOnExist:true,force:false});
    materialized.push(destination);
  }
  // Multiple esbuild versions each need their own matching native binary.
  for (const folder of materialized) {
    const manifest=JSON.parse(await readFile(join(folder,'package.json'),'utf8'));
    if (manifest.name !== 'esbuild') continue;
    const nativeName=`@esbuild/${process.platform}-${process.arch}`;
    const nativeVersion=manifest.optionalDependencies?.[nativeName];
    const nativePackage=graph[`${nativeName}@${nativeVersion}`];
    if (!nativePackage) continue;
    const target=resolve(moduleRoot,nativePackage.url), destination=resolve(folder,'node_modules',nativeName);
    if (!inside(target) || !inside(destination)) throw new Error('Invalid native dependency path');
    try {await lstat(destination);continue;} catch {}
    await mkdir(dirname(destination),{recursive:true});
    await cp(target,destination,{recursive:true,dereference:false,errorOnExist:true,force:false});
  }
}
console.log(JSON.stringify({restoredDependencies:restored,materializedCopies:copied,absentOptionalPlatformPayloads:absent,networkRequests:0}));
