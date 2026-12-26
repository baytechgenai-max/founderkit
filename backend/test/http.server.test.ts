/**
 * HTTP transport hardening, in process: host and origin guards, CORS, bad JSON, oversized bodies,
 * missing headers, timeouts, stateless "sessions", concurrent requests and client aborts.
 * The real CLI entry point is covered by http.e2e.test.ts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_CHECK_INTERVAL_MS,
  DEFAULT_HEADERS_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  LOCAL_HOSTNAMES,
  MAX_REQUEST_BODY_BYTES,
  allowedHostnames,
  createFounderKitHttpServer,
  normalizeHostname,
  parseAllowedHosts,
  parsePort,
} from '../src/http';
import { Store } from '../src/store';

type Server = ReturnType<typeof createFounderKitHttpServer>;
type Headers = http.OutgoingHttpHeaders;

const dirs: string[] = [];
function tempStore(): Store {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-http-srv-'));
  dirs.push(dir);
  return new Store(dir);
}

const HTML = '<!doctype html><html><body><p>view</p></body></html>';
const html = async () => HTML;

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(address !== null && typeof address === 'object' ? address.port : 0);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
}

/** One raw HTTP request (unlike fetch, the Host and Origin headers can be set). */
function request(
  port: number,
  method: string,
  reqPath: string,
  opts: { headers?: Headers; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    let responded = false;
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers: opts.headers }, (res) => {
      responded = true;
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
      res.on('error', reject);
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (responded) return;
      // A 413 with `connection: close` closes the socket while a large body is still being written:
      // the reply may already be on its way (slowly, on a loaded machine), so give it a moment before
      // treating the write error as the answer.
      if (err.code === 'EPIPE' || err.code === 'ECONNRESET') setTimeout(() => !responded && reject(err), 3000);
      else reject(err);
    });
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

/** A socket for requests http.request will not send: HTTP/1.0 without Host, partial headers or body, garbage. */
function rawSocket(port: number, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(payload));
    let data = '';
    let settled = false;
    const finish = (value: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve(value);
    };
    // A guard so a server that never answers fails this test in seconds, not at the suite timeout.
    const guard = setTimeout(() => {
      socket.destroy();
      finish(data || '[no response]');
    }, 10_000);
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (data += chunk));
    socket.on('end', () => finish(data));
    socket.on('close', () => finish(data));
    socket.on('error', (err) => {
      if (data) finish(data);
      else {
        clearTimeout(guard);
        reject(err);
      }
    });
  });
}

/** Writes a request and destroys the socket at once: the server sees an aborted request (headers only, or a cut-off body). */
function sendAndCut(port: number, payload: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(payload, (err) => {
        socket.destroy();
        if (err) reject(err);
        else resolve();
      });
    });
    socket.on('error', () => resolve()); // a reset after destroy is expected
  });
}

/** The JSON-RPC message from a Streamable HTTP reply: an SSE `data:` frame or a plain JSON body. */
function message(text: string): any {
  const frame = text.split('\n').find((line) => line.startsWith('data: '));
  return JSON.parse(frame ? frame.slice(6) : text);
}

const ACCEPT = 'application/json, text/event-stream';

interface RpcOptions {
  id?: number | string;
  origin?: string;
  host?: string;
  headers?: Headers;
  method?: string;
  path?: string;
}

function rpc(port: number, method: string, params: unknown, opts: RpcOptions = {}): Promise<Reply & { json: any }> {
  const headers: Headers = {
    'content-type': 'application/json',
    accept: ACCEPT,
    'mcp-protocol-version': '2025-06-18',
    ...opts.headers,
  };
  if (opts.origin !== undefined) headers.origin = opts.origin;
  if (opts.host !== undefined) headers.host = opts.host;
  const body = JSON.stringify({ jsonrpc: '2.0', id: opts.id ?? 1, method, params });
  return request(port, opts.method ?? 'POST', opts.path ?? '/mcp', { headers, body }).then((r) => ({ ...r, json: r.text ? message(r.text) : null }));
}

const UI_CAPABILITIES = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };
const VIEW_LINE = 'The founder is looking at the interactive';
const NO_VIEW_LINE = 'This host did not declare MCP Apps support';

/** A protocol revision 2026-07-28 tools/call: capabilities travel in the request's own `_meta` envelope. */
function modernCall(port: number, name: string, args: unknown, capabilities: unknown, id = 1): Promise<Reply & { json: any }> {
  const headers: Headers = {
    'content-type': 'application/json',
    accept: ACCEPT,
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': 'tools/call',
    'mcp-name': name,
  };
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'http-server-test', version: '0' },
        'io.modelcontextprotocol/clientCapabilities': capabilities,
      },
    },
  });
  return request(port, 'POST', '/mcp', { headers, body }).then((r) => ({ ...r, json: r.text ? message(r.text) : null }));
}

describe('HTTP flag parsing and hostname lists', () => {
  it('parses --allowed-hosts entries into hostnames (scheme, port, path and case dropped)', () => {
    expect(parseAllowedHosts(undefined)).toEqual([]);
    expect(parseAllowedHosts('')).toEqual([]);
    expect(parseAllowedHosts(' , , ')).toEqual([]);
    expect(parseAllowedHosts('tunnel.example')).toEqual(['tunnel.example']);
    expect(parseAllowedHosts(' Tunnel.Example:8443 , https://other.example/ , http://third.example:443 ')).toEqual([
      'tunnel.example',
      'other.example',
      'third.example',
    ]);
    expect(parseAllowedHosts('tunnel.example,tunnel.example')).toEqual(['tunnel.example']);
    // Not hostnames, or a wildcard: dropped, never treated as "allow everything".
    expect(parseAllowedHosts('*.example.com, not a host, [::1]')).toEqual(['[::1]']);
    expect(normalizeHostname('')).toBeNull();
    expect(normalizeHostname('*')).toBeNull();
  });

  it('allowedHostnames is the local set plus the extra hosts, deduplicated', () => {
    expect(LOCAL_HOSTNAMES).toEqual(['localhost', '127.0.0.1', '[::1]']);
    expect(allowedHostnames()).toEqual(['localhost', '127.0.0.1', '[::1]']);
    expect(allowedHostnames(['localhost', 'tunnel.example', 'https://tunnel.example:443', '*.bad'])).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
      'tunnel.example',
    ]);
  });

  it('parses --port: default, 0 for an ephemeral port, 65535; refuses anything else', () => {
    expect(parsePort(undefined)).toBe(3333);
    expect(parsePort('')).toBe(3333);
    expect(parsePort(' 3400 ')).toBe(3400);
    expect(parsePort('0')).toBe(0);
    expect(parsePort('65535')).toBe(65_535);
    for (const bad of ['-1', '65536', 'abc', '3400.5', '3e3', '0x10', '80 81']) {
      expect(() => parsePort(bad)).toThrow(/--port must be a whole number from 0 to 65535/);
    }
  });
});

describe('HTTP transport', () => {
  let server: Server;
  let port: number;
  let store: Store;
  const errors: Error[] = [];

  beforeAll(async () => {
    store = tempStore();
    server = createFounderKitHttpServer({
      store,
      html,
      allowedHosts: ['tunnel.example'],
      onerror: (err) => errors.push(err),
    });
    port = await listen(server);
  });

  afterAll(async () => {
    await close(server);
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  describe('health', () => {
    it('answers GET and HEAD with the version', async () => {
      const got = await request(port, 'GET', '/health');
      expect(got.status).toBe(200);
      expect(got.headers['content-type']).toBe('application/json');
      expect(JSON.parse(got.text)).toEqual({ ok: true, version: '0.1.0' });
      const head = await request(port, 'HEAD', '/health');
      expect(head.status).toBe(200);
      expect(head.text).toBe('');
    });

    it('answers only GET and HEAD; other methods are 405 with Allow', async () => {
      for (const method of ['POST', 'PUT', 'DELETE']) {
        const got = await request(port, method, '/health');
        expect(got.status).toBe(405);
        expect(got.headers.allow).toBe('GET, HEAD');
        expect(JSON.parse(got.text).error).toMatch(/GET \/health/);
      }
    });

    it('rejects a foreign Host, like every other path', async () => {
      const got = await request(port, 'GET', '/health', { headers: { host: 'evil.example' } });
      expect(got.status).toBe(403);
      expect(JSON.parse(got.text).error.message).toContain('Invalid Host: evil.example');
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('Host header', () => {
    it('accepts local hosts (with any port) and the configured extra host', async () => {
      for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, '[::1]:3400', `tunnel.example:${port}`, 'tunnel.example']) {
        const got = await request(port, 'GET', '/health', { headers: { host } });
        expect(`${host} -> ${got.status}`).toBe(`${host} -> 200`);
      }
    });

    it('refuses a foreign Host on /mcp before any tool runs, without CORS headers', async () => {
      const before = await store.load();
      const got = await rpc(port, 'tools/call', { name: 'reset_workspace', arguments: { mode: 'empty' } }, { host: 'evil.example', origin: 'https://evil.example' });
      expect(got.status).toBe(403);
      expect(got.json.error).toMatchObject({ code: -32_000, message: 'Invalid Host: evil.example' });
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
      expect(got.headers['access-control-allow-methods']).toBeUndefined();
      expect((await store.load()).isSample).toBe(before.isSample);
    });

    it('refuses an HTTP/1.0 request without a Host header', async () => {
      const res = await rawSocket(port, 'GET /health HTTP/1.0\r\n\r\n');
      expect(res).toMatch(/^HTTP\/1\.1 403 /);
      expect(res).toContain('Missing Host header');
      expect(res).not.toContain('Access-Control-Allow-Origin');
    });

    it('refuses a foreign Host on OPTIONS too (preflight is not an exception)', async () => {
      const got = await request(port, 'OPTIONS', '/mcp', {
        headers: { host: 'evil.example', origin: 'http://localhost:3400', 'access-control-request-method': 'POST' },
      });
      expect(got.status).toBe(403);
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('Origin and CORS', () => {
    it('allows local and configured origins, reflecting only that origin', async () => {
      for (const origin of ['http://localhost:3400', 'http://127.0.0.1:3400', 'http://[::1]:3400', 'https://tunnel.example']) {
        const got = await rpc(port, 'tools/list', {}, { origin });
        expect(`${origin} -> ${got.status}`).toBe(`${origin} -> 200`);
        expect(got.headers['access-control-allow-origin']).toBe(origin);
        expect(got.headers.vary).toBe('Origin');
        expect(got.headers['access-control-expose-headers']).toBe('Mcp-Session-Id');
        expect(got.headers['access-control-allow-methods']).toBe('GET, POST, DELETE, OPTIONS');
      }
    });

    it('sends no CORS headers to a client without an Origin (non-browser clients are unaffected)', async () => {
      const got = await rpc(port, 'tools/list', {});
      expect(got.status).toBe(200);
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
      expect(got.json.result.tools).toHaveLength(37);
    });

    it('refuses a foreign Origin before any tool runs, with no CORS headers', async () => {
      const before = await store.load();
      for (const origin of ['https://evil.example', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example', 'null', 'file://']) {
        const got = await rpc(port, 'tools/call', { name: 'reset_workspace', arguments: { mode: 'empty' } }, { origin });
        expect(`${origin} -> ${got.status}`).toBe(`${origin} -> 403`);
        expect(got.headers['access-control-allow-origin']).toBeUndefined();
        expect(got.json.error.code).toBe(-32_000);
      }
      // None of those calls reached the tool.
      const after = await store.load();
      expect(after.isSample).toBe(before.isSample);
      expect(after.updatedAt).toBe(before.updatedAt);
    });

    it('answers a preflight from an allowed origin and reflects the requested headers', async () => {
      const got = await request(port, 'OPTIONS', '/mcp', {
        headers: {
          origin: 'http://localhost:3400',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'content-type, mcp-protocol-version, mcp-session-id',
        },
      });
      expect(got.status).toBe(204);
      expect(got.headers['access-control-allow-origin']).toBe('http://localhost:3400');
      expect(got.headers['access-control-allow-headers']).toBe('content-type, mcp-protocol-version, mcp-session-id');
      expect(got.headers['access-control-allow-methods']).toBe('GET, POST, DELETE, OPTIONS');
      expect(got.headers.vary).toBe('Origin, Access-Control-Request-Headers');
    });

    it('refuses a preflight from a foreign origin', async () => {
      const got = await request(port, 'OPTIONS', '/mcp', {
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
      });
      expect(got.status).toBe(403);
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
      expect(JSON.parse(got.text).error.message).toBe('Invalid Origin: evil.example');
    });

    it('answers an OPTIONS without an Origin (not a browser preflight) with 204 and no CORS headers', async () => {
      const got = await request(port, 'OPTIONS', '/mcp');
      expect(got.status).toBe(204);
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('refuses a foreign Origin on /health too', async () => {
      const got = await request(port, 'GET', '/health', { headers: { origin: 'https://evil.example' } });
      expect(got.status).toBe(403);
      expect(got.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('routing, methods and stateless sessions', () => {
    it('answers 404 for any other path, including /mcp/ and /mcp/../x', async () => {
      for (const reqPath of ['/', '/nope', '/mcp/', '/mcp/extra', '/health/']) {
        const got = await request(port, 'GET', reqPath);
        expect(`${reqPath} -> ${got.status}`).toBe(`${reqPath} -> 404`);
        expect(got.text).toBe('FounderKit MCP server. The endpoint is /mcp\n');
      }
    });

    it('accepts /mcp with a query string', async () => {
      const got = await rpc(port, 'tools/list', {}, { path: '/mcp?source=test' });
      expect(got.status).toBe(200);
      expect(got.json.result.tools).toHaveLength(37);
    });

    it('is stateless: no session id is issued, a client-sent one is ignored, GET/DELETE are 405', async () => {
      const init = await rpc(port, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
      expect(init.status).toBe(200);
      expect(init.headers['mcp-session-id']).toBeUndefined();
      const call = await rpc(port, 'tools/call', { name: 'founder_dashboard', arguments: {} }, { headers: { 'mcp-session-id': 'no-such-session' } });
      expect(call.status).toBe(200);
      expect(call.json.result.structuredContent.view).toBe('overview');
      expect(call.headers['mcp-session-id']).toBeUndefined();

      const del = await request(port, 'DELETE', '/mcp');
      expect(del.status).toBe(405);
      expect(message(del.text).error.code).toBe(-32_000);
      const get = await request(port, 'GET', '/mcp', { headers: { accept: 'text/event-stream' } });
      expect(get.status).toBe(405);
      expect(get.headers['content-type']).toContain('application/json');
    });

    it('answers 405 for PUT and HEAD on /mcp', async () => {
      const put = await rpc(port, 'tools/list', {}, { method: 'PUT' });
      expect(put.status).toBe(405);
      const head = await request(port, 'HEAD', '/mcp', { headers: { accept: ACCEPT } });
      expect(head.status).toBe(405);
      expect(head.text).toBe('');
    });
  });

  describe('bad JSON and protocol errors', () => {
    const post = (body: string, headers: Headers = { 'content-type': 'application/json', accept: ACCEPT }) =>
      request(port, 'POST', '/mcp', { headers, body }).then((r) => ({ ...r, json: r.text ? message(r.text) : null }));

    it('answers 400 -32700 for JSON that does not parse and for an empty body', async () => {
      for (const body of ['{bad', '{"jsonrpc":', '', 'not json at all']) {
        const got = await post(body);
        expect(got.status).toBe(400);
        expect(got.headers['content-type']).toBe('application/json');
        expect(got.json).toMatchObject({ jsonrpc: '2.0', error: { code: -32_700 }, id: null });
      }
    });

    it('answers 400 -32600 for JSON that is not a JSON-RPC message or an empty batch', async () => {
      for (const body of ['"hi"', '42', 'null', 'true', '{}', '{"id":1}', '{"jsonrpc":"1.0","id":1,"method":"tools/list"}', '[]']) {
        const got = await post(body);
        expect(`${body} -> ${got.status}`).toBe(`${body} -> 400`);
        expect(got.json.error.code).toBe(-32_600);
      }
      expect((await post('[]')).json.error.message).toMatch(/empty JSON-RPC batch/);
    });

    it('answers 202 with no body for a notification or a bare JSON-RPC response', async () => {
      for (const body of [
        JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }),
      ]) {
        const got = await post(body);
        expect(got.status).toBe(202);
        expect(got.text).toBe('');
      }
    });

    it('answers unknown methods, tools, resources and prompts as JSON-RPC errors in a 200 SSE reply', async () => {
      const method = await rpc(port, 'no_such_method', {});
      expect(method.status).toBe(200);
      expect(method.json.error).toMatchObject({ code: -32_601, message: 'Method not found' });
      const tool = await rpc(port, 'tools/call', { name: 'no_such_tool', arguments: {} });
      expect(tool.json.error).toMatchObject({ code: -32_602, message: 'Tool no_such_tool not found' });
      const resource = await rpc(port, 'resources/read', { uri: 'ui://nope' });
      expect(resource.json.error.code).toBe(-32_602);
      const prompt = await rpc(port, 'prompts/get', { name: 'nope' });
      expect(prompt.json.error.code).toBe(-32_602);
    });

    it('answers bad tool arguments as an isError tool result, not a crash', async () => {
      const bad = await rpc(port, 'tools/call', { name: 'runway_simulator', arguments: { cash: 'lots' } });
      expect(bad.status).toBe(200);
      expect(bad.json.result.isError).toBe(true);
      expect(bad.json.result.content[0].text).toContain('Input validation error');
      const unknown = await rpc(port, 'tools/call', { name: 'runway_simulator', arguments: { monthlyBurn: 1 } });
      expect(unknown.json.result.isError).toBe(true);
      expect(unknown.json.result.content[0].text).toContain('Unknown field monthlyBurn');
      const nullArgs = await rpc(port, 'tools/call', { name: 'founder_dashboard', arguments: null });
      expect(nullArgs.json.error.code).toBe(-32_602);
    });

    it('echoes the request id (number and string)', async () => {
      expect((await rpc(port, 'tools/list', {}, { id: 7 })).json.id).toBe(7);
      expect((await rpc(port, 'tools/list', {}, { id: 'abc-1' })).json.id).toBe('abc-1');
    });
  });

  describe('missing or wrong headers', () => {
    it('refuses a POST without a JSON Content-Type (415) or with another one', async () => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
      const none = await request(port, 'POST', '/mcp', { headers: { accept: ACCEPT }, body });
      expect(none.status).toBe(415);
      expect(message(none.text).error.message).toContain('Content-Type must be application/json');
      const text = await request(port, 'POST', '/mcp', { headers: { 'content-type': 'text/plain', accept: ACCEPT }, body });
      expect(text.status).toBe(415);
      const form = await request(port, 'POST', '/mcp', { headers: { 'content-type': 'application/x-www-form-urlencoded', accept: ACCEPT }, body });
      expect(form.status).toBe(415);
    });

    it('accepts a JSON Content-Type with a charset parameter', async () => {
      const got = await rpc(port, 'tools/list', {}, { headers: { 'content-type': 'application/json; charset=utf-8' } });
      expect(got.status).toBe(200);
    });

    it('refuses a POST that does not accept both application/json and text/event-stream (406)', async () => {
      for (const accept of [undefined, 'application/json', 'text/event-stream', '*/*', 'application/json, */*']) {
        const got = await rpc(port, 'tools/list', {}, { headers: accept === undefined ? { accept: '' } : { accept } });
        expect(`${String(accept)} -> ${got.status}`).toBe(`${String(accept)} -> 406`);
        expect(got.json.error.message).toContain('Not Acceptable');
      }
      const withQ = await rpc(port, 'tools/list', {}, { headers: { accept: 'application/json;q=0.9, text/event-stream;q=0.8' } });
      expect(withQ.status).toBe(200);
    });

    it('serves every 2024-2025 protocol version header, and no header at all', async () => {
      for (const version of ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']) {
        const got = await rpc(port, 'tools/list', {}, { headers: { 'mcp-protocol-version': version } });
        expect(`${version} -> ${got.status}`).toBe(`${version} -> 200`);
      }
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
      const noHeader = await request(port, 'POST', '/mcp', { headers: { 'content-type': 'application/json', accept: ACCEPT }, body });
      expect(noHeader.status).toBe(200);
      expect(message(noHeader.text).result.tools).toHaveLength(37);
    });

    it('refuses a 2026-07-28 header without the per-request envelope (400 -32602)', async () => {
      const got = await rpc(port, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2026-07-28' } });
      expect(got.status).toBe(400);
      expect(got.json.error.code).toBe(-32_602);
      expect(got.json.error.message).toContain('2026-07-28');
      expect(got.json.error.message).toContain('_meta');
    });

    it('refuses an unknown protocol version header on the envelope path', async () => {
      const got = await rpc(port, 'tools/list', {}, { headers: { 'mcp-protocol-version': 'bogus' } });
      expect(got.status).toBe(400);
      expect(got.json.error.code).toBe(-32_602);
    });
  });

  describe('oversized bodies', () => {
    const MAX = MAX_REQUEST_BODY_BYTES;
    let oversizedSeq = 0;

    function bigBody(size: number): string {
      oversizedSeq += 1;
      // A read-only tool, so if any of these ever did get through, no workspace data is changed.
      const prefix = `{"jsonrpc":"2.0","id":${oversizedSeq},"method":"tools/call","params":{"name":"founder_dashboard","arguments":{"pad":"`;
      const suffix = '"}}}';
      const padBytes = size - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
      return prefix + 'x'.repeat(padBytes) + suffix;
    }

    const postJson = (headers: Headers, body: string) =>
      request(port, 'POST', '/mcp', { headers, body }).then((r) => ({ ...r, json: r.text ? message(r.text) : null }));

    it('answers 413 when Content-Length is over 4 MiB, without reading a body or running the tool', async () => {
      const before = await store.load();
      // The header alone is over the cap: the server refuses at once, without waiting for (or reading) the body.
      const got = await request(port, 'POST', '/mcp', {
        headers: { 'content-type': 'application/json', accept: ACCEPT, 'content-length': String(MAX + 1) },
      }).then((r) => ({ ...r, json: message(r.text) }));
      expect(got.status).toBe(413);
      expect(got.headers.connection).toBe('close');
      expect(got.json.error).toMatchObject({ code: -32_000 });
      expect(got.json.error.message).toContain(String(MAX));
      // Nothing reached the tool.
      expect((await store.load()).updatedAt).toBe(before.updatedAt);
      expect((await store.load()).isSample).toBe(before.isSample);
    });

    it('answers 413 for a chunked body (no Content-Length) over 4 MiB too', async () => {
      const got = await postJson({ 'content-type': 'application/json', accept: ACCEPT, 'transfer-encoding': 'chunked' }, bigBody(MAX + 1024));
      expect(got.status).toBe(413);
      expect(got.headers.connection).toBe('close');
      expect(got.json.error.message).toContain(String(MAX));
    });

    it('accepts a body of exactly 4 MiB', async () => {
      const body = bigBody(MAX);
      expect(Buffer.byteLength(body)).toBe(MAX);
      const got = await request(port, 'POST', '/mcp', { headers: { 'content-type': 'application/json', accept: ACCEPT }, body });
      expect(got.status).toBe(200);
      const msg = message(got.text);
      expect(msg.id).toBe(oversizedSeq);
      // The 4 MiB pad is not an argument of founder_dashboard: a tool result or a tool error, not a transport error.
      expect(msg.error).toBeUndefined();
      expect(msg.result).toBeDefined();
    });

    it('answers 413 at once when Content-Length alone is over the limit, without reading a body', async () => {
      const res = await rawSocket(
        port,
        `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nAccept: ${ACCEPT}\r\nContent-Length: ${MAX + 1}\r\n\r\n`,
      );
      expect(res).toMatch(/^HTTP\/1\.1 413 /);
      expect(res).toContain(String(MAX));
    });

    it('keeps serving after an oversized request', async () => {
      const got = await rpc(port, 'tools/list', {});
      expect(got.status).toBe(200);
      expect(got.json.result.tools).toHaveLength(37);
    });
  });

  describe('concurrent requests and aborts', () => {
    it('serializes concurrent writes over HTTP: every investor is saved, every id echoed', async () => {
      const N = 16;
      const writes = await Promise.all(
        Array.from({ length: N }, (_, i) => rpc(port, 'tools/call', { name: 'upsert_investor', arguments: { name: `Concurrent ${i}`, stage: 'target' } }, { id: i + 1 })),
      );
      expect(writes.map((w) => w.status)).toEqual(Array(N).fill(200));
      expect(writes.map((w) => w.json.id)).toEqual(Array.from({ length: N }, (_, i) => i + 1));
      expect(writes.filter((w) => w.json.result?.isError === true)).toHaveLength(0);

      const read = await rpc(port, 'tools/call', { name: 'fundraising_pipeline', arguments: {} });
      const investors = read.json.result.structuredContent.workspace.pipeline.investors as Array<{ name: string }>;
      const names = investors.map((i) => i.name);
      for (let i = 0; i < N; i++) expect(names.filter((n) => n === `Concurrent ${i}`)).toHaveLength(1);
    });

    it('answers concurrent reads and writes in any mix, all with their own id', async () => {
      const N = 12;
      const calls = Array.from({ length: N }, (_, i) =>
        i % 2 === 0
          ? rpc(port, 'tools/call', { name: 'founder_dashboard', arguments: {} }, { id: i })
          : rpc(port, 'tools/call', { name: 'upsert_investor', arguments: { name: `Mixed ${i}`, stage: 'target' } }, { id: i }),
      );
      const got = await Promise.all(calls);
      expect(got.map((g) => g.status)).toEqual(Array(N).fill(200));
      expect(got.map((g) => g.json.id)).toEqual(Array.from({ length: N }, (_, i) => i));
      expect(got.filter((g) => g.json.error)).toEqual([]);
    });

    it('isolates concurrent bad requests: each gets its own error, valid calls still succeed', async () => {
      const bad = [
        request(port, 'POST', '/mcp', { headers: { 'content-type': 'application/json', accept: ACCEPT }, body: '{bad' }),
        rpc(port, 'tools/call', { name: 'reset_workspace', arguments: { mode: 'empty' } }, { origin: 'https://evil.example' }),
        rpc(port, 'tools/call', { name: 'reset_workspace', arguments: { mode: 'empty' } }, { host: 'evil.example' }),
        rpc(port, 'tools/call', { name: 'no_such', arguments: {} }),
        rpc(port, 'tools/list', {}, { headers: { accept: 'application/json' } }),
      ];
      const good = Array.from({ length: 5 }, (_, i) => rpc(port, 'tools/call', { name: 'founder_dashboard', arguments: {} }, { id: 100 + i }));
      const [badRes, goodRes] = await Promise.all([Promise.all(bad), Promise.all(good)]);
      expect(badRes.map((b) => b.status)).toEqual([400, 403, 403, 200, 406]);
      expect(goodRes.map((g) => g.status)).toEqual([200, 200, 200, 200, 200]);
      expect(goodRes.map((g) => g.json.id)).toEqual([100, 101, 102, 103, 104]);
    });

    it('survives a client aborting mid-request and mid-body', async () => {
      const ac = new AbortController();
      const aborted = fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'content-type': 'application/json', accept: ACCEPT },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'founder_dashboard', arguments: {} } }),
      }).catch((err: Error) => err.name);
      ac.abort();
      expect(await aborted).toBe('AbortError');

      // Headers sent, body cut off, socket destroyed.
      await sendAndCut(
        port,
        `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nAccept: ${ACCEPT}\r\nContent-Length: 500\r\n\r\n{"jsonrpc":`,
      );
      // Headers only, socket destroyed before the request is complete.
      await sendAndCut(port, `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`);

      const after = await rpc(port, 'tools/call', { name: 'founder_dashboard', arguments: {} });
      expect(after.status).toBe(200);
      expect(after.json.result.structuredContent.view).toBe('overview');
    });

    it('keeps each concurrent 2026-07-28 request on its own capability envelope', async () => {
      const calls = Array.from({ length: 8 }, (_, i) =>
        modernCall(port, 'founder_dashboard', {}, i % 2 === 0 ? UI_CAPABILITIES : {}, i + 1),
      );
      const got = await Promise.all(calls);
      expect(got.map((g) => g.status)).toEqual(Array(8).fill(200));
      expect(got.map((g) => g.json.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      got.forEach((g, i) => {
        const text = g.json.result.content[0].text as string;
        const view = text.includes(VIEW_LINE);
        expect(`${i} -> ${view}`).toBe(`${i} -> ${i % 2 === 0}`);
        expect(text.includes(NO_VIEW_LINE)).toBe(i % 2 === 1);
      });
    });

    it('survives malformed HTTP and an oversized header', async () => {
      const garbage = await rawSocket(port, 'GARBAGE\r\n\r\n');
      expect(garbage).toMatch(/^HTTP\/1\.1 400 /);
      const huge = await rawSocket(port, `GET /health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-Big: ${'a'.repeat(20_000)}\r\n\r\n`);
      expect(huge).toMatch(/^HTTP\/1\.1 431 /);
      // HTTP/1.1 without Host, and a request with two conflicting framings (request smuggling): refused by Node.
      const noHost = await rawSocket(port, 'GET /health HTTP/1.1\r\n\r\n');
      expect(noHost).toMatch(/^HTTP\/1\.1 400 /);
      const both = await rawSocket(
        port,
        `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nAccept: ${ACCEPT}\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
      );
      expect(both).toMatch(/^HTTP\/1\.1 400 /);
      const after = await request(port, 'GET', '/health');
      expect(after.status).toBe(200);
    });
  });

  it('uses the documented timeouts by default', () => {
    expect(DEFAULT_HEADERS_TIMEOUT_MS).toBe(30_000);
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(120_000);
    expect(DEFAULT_CHECK_INTERVAL_MS).toBe(5_000);
    expect(server.headersTimeout).toBe(DEFAULT_HEADERS_TIMEOUT_MS);
    expect(server.requestTimeout).toBe(DEFAULT_REQUEST_TIMEOUT_MS);
  });
});

describe('HTTP timeouts', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    // Short enough to test in seconds, long enough that a loaded machine pausing the process briefly
    // does not turn an ordinary request in these tests into a timeout.
    server = createFounderKitHttpServer({
      store: tempStore(),
      html,
      headersTimeoutMs: 1200,
      requestTimeoutMs: 2000,
      checkIntervalMs: 40,
      onerror: () => {},
    });
    port = await listen(server);
  });

  afterAll(async () => {
    await close(server);
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  afterEach(async () => {
    // Every timeout failure is isolated: a normal request still works after it.
    const ok = await request(port, 'GET', '/health');
    expect(ok.status).toBe(200);
  });

  it('closes a connection whose headers never finish, with 408', async () => {
    const res = await rawSocket(port, `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`);
    expect(res).toMatch(/^HTTP\/1\.1 408 /);
    expect(res).toContain('close');
  });

  it('closes a connection whose body never finishes, with 408', async () => {
    const res = await rawSocket(port, `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nAccept: ${ACCEPT}\r\nContent-Length: 100\r\n\r\nshort`);
    expect(res).toMatch(/^HTTP\/1\.1 408 /);
  });

  it('answers a normal request sent in one piece well within the limits', async () => {
    const got = await rpc(port, 'tools/list', {});
    expect(got.status).toBe(200);
    expect(got.json.result.tools).toHaveLength(37);
  });

  it('refuses non-positive timeout options', () => {
    expect(() => createFounderKitHttpServer({ store: tempStore(), html, headersTimeoutMs: 0 })).toThrow(/positive number of milliseconds/);
    expect(() => createFounderKitHttpServer({ store: tempStore(), html, requestTimeoutMs: -1 })).toThrow(/positive number of milliseconds/);
    expect(() => createFounderKitHttpServer({ store: tempStore(), html, checkIntervalMs: Number.NaN })).toThrow(/positive number of milliseconds/);
  });
});
