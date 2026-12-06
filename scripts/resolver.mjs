import { existsSync, statSync } from 'node:fs';
import { resolve, dirname, extname } from 'node:path';
import { createRequire } from 'node:module';
// Resolve explicitly so builds also work in a sandbox that cannot enumerate drive roots.
export const resolver = (node = false) => ({
  name: 'workspace-resolution',
  setup(build) {
    const req = createRequire(resolve('package.json'));
    build.onResolve({ filter: /.*/ }, (args) => {
      if (
        args.path.startsWith('node:') ||
        (node &&
          !args.path.startsWith('.') &&
          !args.path.startsWith('/') &&
          !/^[A-Za-z]:/.test(args.path) &&
          args.kind !== 'entry-point')
      )
        return { path: args.path, external: true };
      let path;
      if (args.kind === 'entry-point') path = resolve(args.path);
      else if (
        args.path.startsWith('.') ||
        /^[A-Za-z]:/.test(args.path) ||
        args.path.startsWith('/')
      )
        path = resolve(args.resolveDir || dirname(args.importer), args.path);
      else path = req.resolve(args.path, { paths: [args.resolveDir || process.cwd()] });
      if (path.endsWith('.js') && !existsSync(path) && existsSync(path.slice(0, -3) + '.ts'))
        path = path.slice(0, -3) + '.ts';
      if (!extname(path)) {
        for (const suffix of ['.ts', '.js', '.mjs', '.css', '/index.ts', '/index.js'])
          if (existsSync(path + suffix)) {
            path += suffix;
            break;
          }
      }
      if (existsSync(path) && statSync(path).isDirectory()) path = resolve(path, 'index.js');
      return { path };
    });
  },
});
