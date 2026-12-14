// Serves the dev host page on http://127.0.0.1:3400 (HOST_PORT) and the built view at /app.html.
// Start the FounderKit HTTP server first (npm start -- --http), or point MCP_URL at it.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.HOST_PORT ?? 3400);
const mcpUrl = process.env.MCP_URL ?? 'http://127.0.0.1:3333/mcp';
const appHtml = path.join(here, '..', '..', 'frontend', 'dist', 'app.html');

const bundle = await build({
  entryPoints: [path.join(here, 'host.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  write: false,
  define: { __MCP_URL__: JSON.stringify(mcpUrl) },
  logLevel: 'warning',
});
const hostJs = bundle.outputFiles[0].text;

const page = `<!doctype html>
<html lang='en'>
<head>
<meta charset='utf-8'>
<title>FounderKit dev host</title>
<style>
  body { font: 13px system-ui, sans-serif; margin: 16px; background: #f0f1f3; color: #16181d; }
  #bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
  #bar button { font: inherit; padding: 4px 8px; }
  #view { width: 100%; max-width: 940px; height: 600px; border: 1px solid #c9ccd3; border-radius: 10px; background: #fff; display: block; }
  pre { white-space: pre-wrap; background: #fff; border: 1px solid #c9ccd3; border-radius: 8px; padding: 8px; max-width: 940px; }
</style>
</head>
<body>
<h3>FounderKit dev host <small>(MCP server: ${mcpUrl})</small></h3>
<div id='bar'></div>
<iframe id='view' title='FounderKit view'></iframe>
<pre id='result'></pre>
<pre id='log'></pre>
<script type='module' src='/host.js'></script>
</body>
</html>`;

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    } else if (url.pathname === '/host.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(hostJs);
    } else if (url.pathname === '/app.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(await readFile(appHtml));
    } else {
      res.writeHead(404).end('not found');
    }
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`FounderKit dev host: http://127.0.0.1:${port}/  (add ?selftest to run the self-test)`);
});
