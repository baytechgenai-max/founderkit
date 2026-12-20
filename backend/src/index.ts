#!/usr/bin/env node
/**
 * FounderKit MCP server entry point.
 *
 *   founderkit-mcp            stdio transport (what MCP clients launch)
 *   founderkit-mcp --http     Streamable HTTP on http://127.0.0.1:3333/mcp
 *   founderkit-mcp setup      connect it to a chat app (setup.ts; prints or writes a config, never serves)
 *
 * Flags: --port <n>, --host <addr>, --allowed-hosts <a,b>  (for tunnels)
 * Env:   FOUNDERKIT_HOME (workspace directory), PORT
 */
import { promises as fs } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostHeaderValidation, localhostHostValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { VERSION, createFounderKitServer } from './server';
import { Store } from './store';

const here = path.dirname(fileURLToPath(import.meta.url));

const FALLBACK_HTML = `<!doctype html><meta charset="utf-8"><body style="font:14px system-ui;padding:16px">
<b>FounderKit</b>: the UI bundle is missing. Run <code>npm run build</code> in the repository root.</body>`;

/** Finds the single-file UI bundle next to the server bundle or in the frontend build output. */
export function htmlLoader(): () => Promise<string> {
  const candidates = [
    path.join(here, 'app.html'),
    path.join(here, '..', 'dist', 'app.html'),
    path.join(here, '..', '..', 'frontend', 'dist', 'app.html'),
  ];
  let cached: string | null = null;
  return async () => {
    if (cached !== null && !process.env.FOUNDERKIT_DEV) return cached;
    for (const file of candidates) {
      try {
        cached = await fs.readFile(file, 'utf8');
        return cached;
      } catch {
        // try the next location
      }
    }
    return FALLBACK_HTML;
  };
}

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has('--version') || args.has('-v')) {
    console.log(VERSION);
    return;
  }
  if (args.has('--help') || args.has('-h')) {
    console.log(
      [
        `founderkit-mcp ${VERSION}`,
        '',
        'Usage:',
        '  founderkit-mcp                 Serve MCP over stdio (for Claude Desktop, VS Code, Goose, ...)',
        '  founderkit-mcp --http          Serve Streamable HTTP on http://127.0.0.1:3333/mcp',
        '  founderkit-mcp setup           Connect it to Claude Desktop, VS Code and other apps (setup --help)',
        '',
        'Options:',
        '  --port <n>                     HTTP port (default 3333, or $PORT)',
        '  --host <addr>                  HTTP bind address (default 127.0.0.1)',
        '  --allowed-hosts <a,b>          Extra Host header values to accept (e.g. your tunnel domain)',
        '',
        'Environment:',
        '  FOUNDERKIT_HOME                Workspace directory (default ~/.founderkit)',
      ].join('\n'),
    );
    return;
  }

  const store = new Store();
  const html = htmlLoader();
  const factory = () => createFounderKitServer({ store, html });

  if (!args.has('--http')) {
    // stdout belongs to the protocol in stdio mode; log to stderr only.
    serveStdio(factory, { onerror: (err) => console.error('[founderkit]', err.message) });
    console.error(`[founderkit] ${VERSION} serving over stdio. Workspace: ${store.file}`);
    return;
  }

  const port = Number(flag('--port') ?? process.env.PORT ?? 3333);
  const host = flag('--host') ?? '127.0.0.1';
  const extraHosts = (flag('--allowed-hosts') ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  const validateHost =
    extraHosts.length > 0 ? hostHeaderValidation(['localhost', '127.0.0.1', '[::1]', ...extraHosts]) : localhostHostValidation();

  // One handler serves both the 2024-2025 era (stateless) and the 2026-07-28 era.
  const onerror = (err: Error): void => console.error('[founderkit]', err.message);
  const handleMcp = toNodeHandler(createMcpHandler(factory, { legacy: 'stateless', onerror }), { onerror });

  const httpServer = createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      // Browser-based hosts (inspectors, basic-host) call from another origin.
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, version: VERSION }));
        return;
      }
      if (url.pathname !== '/mcp') {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('FounderKit MCP server. The endpoint is /mcp\n');
        return;
      }
      if (!validateHost(req, res)) return;
      await handleMcp(req, res);
    } catch (err) {
      console.error('[founderkit]', err);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Internal error');
    }
  });

  httpServer.listen(port, host, () => {
    console.error(`[founderkit] ${VERSION} listening on http://${host}:${port}/mcp  Workspace: ${store.file}`);
  });
  const shutdown = () => httpServer.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// `setup` prints or writes a chat app's config and exits; with anything else the server runs as before.
if (process.argv[2] === 'setup') {
  const { setupMain } = await import('./setup-main');
  process.exitCode = await setupMain(process.argv.slice(3), fileURLToPath(import.meta.url));
} else {
  main().catch((err) => {
    console.error('[founderkit] fatal:', err);
    process.exit(1);
  });
}
