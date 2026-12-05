import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external: ['sharp', '@node-rs/argon2'],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'warning',
};

await Promise.all([
  build({ ...common, entryPoints: ['apps/api/src/server.ts'], outfile: 'dist/server.js' }),
  build({ ...common, entryPoints: ['apps/worker/src/worker.ts'], outfile: 'dist/worker.js' }),
  build({ ...common, entryPoints: ['apps/api/src/cli.ts'], outfile: 'dist/cli.js' }),
]);

console.log('Built dist/server.js, dist/worker.js and dist/cli.js');
