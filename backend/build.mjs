// Bundles the server into one file (dist/index.js) and ships the UI bundle next to it.
import { build } from 'esbuild';
import { chmod, copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
await mkdir(dist, { recursive: true });

await build({
  entryPoints: [path.join(here, 'src/index.ts')],
  outfile: path.join(dist, 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // Some dependencies still call require() for Node built-ins.
  banner: { js: "import { createRequire as __fkRequire } from 'node:module'; const require = __fkRequire(import.meta.url);" },
  logLevel: 'info',
});
await chmod(path.join(dist, 'index.js'), 0o755);

const ui = path.join(here, '..', 'frontend', 'dist', 'app.html');
try {
  await copyFile(ui, path.join(dist, 'app.html'));
  console.log('Copied UI bundle to backend/dist/app.html');
} catch {
  console.warn('WARNING: frontend/dist/app.html not found. Build the frontend first (npm run build -w frontend).');
}
