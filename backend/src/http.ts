/**
 * Streamable HTTP transport for FounderKit: the Node HTTP server that wraps the MCP handler.
 *
 * Guards, before any routing (so `/health` and preflights get them too):
 * - `Host` must be a local hostname, or one given with `--allowed-hosts` (a tunnel you control).
 * - `Origin`, when a browser sends one, must name one of those same hostnames. Non-browser clients
 *   (no Origin header) pass. A foreign origin is refused with 403, so a random web page cannot
 *   call the local server; CORS headers go only to allowed origins.
 * - Timeouts: headers must arrive within 30 s and the whole request body within 120 s.
 *
 * Request bodies over 4 MiB get a 413 JSON-RPC error from the SDK handler (`toNodeHandler`).
 * The transport is stateless: no session id is issued, and GET/DELETE on /mcp are 405.
 */
import { createServer, type Server } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, validateHostHeader, validateOriginHeader } from '@modelcontextprotocol/server';
import { VERSION, createFounderKitServer } from './server';
import type { Store } from './store';

/** Hostnames accepted when no extra hosts are given. */
export const LOCAL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

export const DEFAULT_PORT = 3333;
/** Largest request body accepted; a bigger one gets a 413 JSON-RPC error and the connection closes. */
export const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;
/** Headers must arrive within this time (Node's default is 60 s). */
export const DEFAULT_HEADERS_TIMEOUT_MS = 30_000;
/** The whole request body must arrive within this time (Node's default is 300 s). */
export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
/** How often Node checks open connections against the timeouts (Node's default is 30 s). */
export const DEFAULT_CHECK_INTERVAL_MS = 5_000;

export interface HttpServerOptions {
  store: Store;
  /** Returns the bundled single-file HTML view. */
  html: () => Promise<string>;
  /** Extra hostnames accepted in `Host` and `Origin` (from `--allowed-hosts`), e.g. a tunnel domain. */
  allowedHosts?: readonly string[];
  /** @see DEFAULT_HEADERS_TIMEOUT_MS */
  headersTimeoutMs?: number;
  /** @see DEFAULT_REQUEST_TIMEOUT_MS */
  requestTimeoutMs?: number;
  /** @see DEFAULT_CHECK_INTERVAL_MS */
  checkIntervalMs?: number;
  /** Called with MCP handler errors (default: console.error). */
  onerror?: (err: Error) => void;
}

/**
 * One hostname from a `--allowed-hosts` entry, or null when it is empty or not a hostname.
 * Accepts what people paste: `tunnel.example`, `tunnel.example:8443`, `https://tunnel.example/`.
 * Matching is port-agnostic (as in the SDK), so the port is dropped. `*` is not a wildcard.
 */
export function normalizeHostname(entry: string): string | null {
  const raw = entry.trim();
  if (!raw || raw.includes('*')) return null;
  const value = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    return new URL(value).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** The comma-separated `--allowed-hosts` value as hostnames (normalized, deduplicated). */
export function parseAllowedHosts(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const entry of (raw ?? '').split(',')) {
    const host = normalizeHostname(entry);
    if (host && !out.includes(host)) out.push(host);
  }
  return out;
}

/** Every hostname a request's `Host` or `Origin` may name: local ones plus the extra hosts. */
export function allowedHostnames(extra: readonly string[] = []): string[] {
  const out = [...LOCAL_HOSTNAMES];
  for (const entry of extra) {
    const host = normalizeHostname(entry);
    if (host && !out.includes(host)) out.push(host);
  }
  return out;
}

/** The `--port` value (or $PORT): a whole number 0 to 65535; 0 lets the OS pick a free port. */
export function parsePort(raw: string | undefined): number {
  const value = (raw ?? '').trim();
  if (value === '') return DEFAULT_PORT;
  if (!/^\d+$/.test(value) || Number(value) > 65_535) {
    throw new Error(`--port must be a whole number from 0 to 65535, got "${raw}"`);
  }
  return Number(value);
}

function positiveMs(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive number of milliseconds`);
  return value;
}

function jsonError(status: number, message: string): { status: number; headers: Record<string, string>; body: string } {
  return {
    status,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', error: { code: -32_000, message }, id: null }),
  };
}

/** Wraps the MCP handler in the Node HTTP server: /health, host/origin guards, CORS and timeouts. */
export function createFounderKitHttpServer(options: HttpServerOptions): Server {
  const { store, html } = options;
  const hostnames = allowedHostnames(options.allowedHosts ?? []);
  const headersTimeout = positiveMs(options.headersTimeoutMs, DEFAULT_HEADERS_TIMEOUT_MS, 'headersTimeoutMs');
  const requestTimeout = positiveMs(options.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, 'requestTimeoutMs');
  const checkInterval = positiveMs(options.checkIntervalMs, DEFAULT_CHECK_INTERVAL_MS, 'checkIntervalMs');

  const onerror = options.onerror ?? ((err: Error) => console.error('[founderkit]', err.message));
  // Both the Node adapter (which reads the body) and the handler (which classifies a parsed body) get the same cap.
  const handleMcp = toNodeHandler(
    createMcpHandler(() => createFounderKitServer({ store, html }), { legacy: 'stateless', onerror, maxRequestBodySize: MAX_REQUEST_BODY_BYTES }),
    { onerror, maxRequestBodySize: MAX_REQUEST_BODY_BYTES },
  );

  const server = createServer({ connectionsCheckingInterval: checkInterval, headersTimeout, requestTimeout }, async (req, res) => {
    try {
      // Responses depend on Origin whether or not this one carried it (CORS headers), so every response varies on it.
      res.setHeader('Vary', req.method === 'OPTIONS' ? 'Origin, Access-Control-Request-Headers' : 'Origin');
      // Both guards run before any routing: /health and preflights must not be an exception.
      const host = validateHostHeader(req.headers.host, hostnames);
      if (!host.ok) {
        const { status, headers, body } = jsonError(403, host.message);
        res.writeHead(status, headers).end(body);
        return;
      }
      const origin = validateOriginHeader(req.headers.origin, hostnames);
      if (!origin.ok) {
        const { status, headers, body } = jsonError(403, origin.message);
        res.writeHead(status, headers).end(body);
        return;
      }
      if (origin.origin !== undefined) {
        // Only an allowed browser origin gets CORS headers, and only its own serialized origin is reflected.
        res.setHeader('Access-Control-Allow-Origin', new URL(origin.origin).origin);
        res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end();
        return;
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/health') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Method not allowed. Use GET /health.' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, version: VERSION }));
        return;
      }
      if (url.pathname !== '/mcp') {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('FounderKit MCP server. The endpoint is /mcp\n');
        return;
      }
      await handleMcp(req, res);
    } catch (err) {
      console.error('[founderkit]', err);
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      res.writeHead(500, { 'content-type': 'text/plain' }).end('Internal error');
    }
  });
  return server;
}
