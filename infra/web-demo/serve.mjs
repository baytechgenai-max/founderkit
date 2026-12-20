/**
 * Serves the built web demo (infra/web-demo/dist) on this machine, so the quick start ends with something
 * to look at: the real view and server running in your browser on the fictional sample company.
 *
 *   npm run demo                    builds, then serves on http://127.0.0.1:4173/ (or the next free port)
 *   node infra/web-demo/serve.mjs [--port 4173]   serves an existing build
 *
 * Only 127.0.0.1, only files inside dist, with the same response headers as the public demo. Nothing else.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEADERS } from './build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DIST = path.join(here, 'dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

/** The public demo's response headers (the `/*` block of Cloudflare's _headers file). */
export const SITE_HEADERS = Object.fromEntries(
  HEADERS.split('\n')
    .filter((l) => /^\s+\S+:\s/.test(l))
    .map((l) => {
      const i = l.indexOf(':');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

/** The file under `dir` a request path names, or null if it is outside `dir` or not a file. */
export function resolveFile(dir, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(new URL(urlPath || '/', 'http://localhost').pathname);
  } catch {
    return null;
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const root = path.resolve(dir);
  const file = path.resolve(root, `.${path.sep}${rel.replace(/^[/\\]+/, '')}`);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

/** Starts the server on 127.0.0.1; resolves with it once listening. Port 0 picks a free one. */
export function serveDemo({ dir = DIST, port = 4173 } = {}) {
  const server = createServer((req, res) => {
    const file = resolveFile(dir, req.url);
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(file ? 405 : 404, { 'content-type': 'text/plain; charset=utf-8' }).end(file ? 'method not allowed' : 'not found');
      return;
    }
    res.writeHead(200, { ...SITE_HEADERS, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      // The usual port is taken: take any free one rather than fail.
      if (err.code === 'EADDRINUSE' && port !== 0) {
        server.removeListener('error', onError);
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server));
      } else reject(err);
    };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve(server);
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (!existsSync(path.join(DIST, 'index.html'))) {
    console.error('infra/web-demo/dist is missing: run npm run build && npm run demo:build first (npm run demo does both).');
    process.exit(1);
  }
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 4173;
  const server = await serveDemo({ port: Number.isInteger(port) && port >= 0 ? port : 4173 });
  const { port: actual } = server.address();
  console.log(`FounderKit demo: http://127.0.0.1:${actual}/`);
  console.log('The real view and server run in your browser on a fictional sample company; your edits stay in that browser. Ctrl+C stops it.');
}
