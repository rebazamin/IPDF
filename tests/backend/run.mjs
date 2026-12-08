/**
 * npm run test:backend
 * Bundler src/main med esbuild (følger med Vite), laver testfiler og kører backend.test.cjs.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { createFixtures } from './fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const bundle = join(here, '.out/main/index.cjs');

await build({
  entryPoints: [join(root, 'src/main/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  external: ['electron', 'pdf-lib'],
  logLevel: 'warning',
});
const { dir, hasScan } = await createFixtures();
const result = spawnSync(process.execPath, [join(here, 'backend.test.cjs')], {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, IPDF_MAIN_BUNDLE: bundle, IPDF_FIXTURES: dir, IPDF_HAS_SCAN: hasScan ? '1' : '0' },
});
process.exit(result.status ?? 1);
