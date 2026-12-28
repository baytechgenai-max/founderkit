/** Drives the real server over Streamable HTTP, including the Host and Origin guards and the CLI flags. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..');
const entry = path.join(here, '..', 'src', 'index.ts');
const home = mkdtempSync(path.join(os.tmpdir(), 'fk-http-'));

let child: ChildProcessWithoutNullStreams;
let port = 0;
let base = '';

/**
 * Resolves with the bound port when the server says it is listening (index.ts prints the port after
 * listen() returns), or fails at once if it exits first. No deadline of its own: starting from source
 * (tsx) is slow on a loaded machine, and a server that hangs is caught by the hook timeout in
 * vitest.config.mjs.
 */
function listening(proc: ChildProcessWithoutNullStreams): Promise<number> {
  return new Promise((resolve, reject) => {
    let err = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString('utf8')).slice(-4000);
      const match = err.match(/listening on http:\/\/[^:\s]+:(\d+)\/mcp/);
      if (match) resolve(Number(match[1]));
    });
    proc.on('exit', (code, signal) => reject(new Error(`the HTTP server exited (${signal ?? code}) before listening. stderr: ${err.trim()}`)));
  });
}

function start(args: string[], env: NodeJS.ProcessEnv = {}): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, ['--import', 'tsx', entry, '--http', ...args], {
    cwd: repoRoot,
    env: { ...process.env, FOUNDERKIT_HOME: home, ...env },
  });
}

/** Waits for a server expected to fail at startup; resolves with its exit code and stderr. */
function exited(proc: ChildProcessWithoutNullStreams): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    proc.on('exit', (code) => resolve({ code, stderr }));
  });
}

async function rpc(method: string, params: unknown, version = '2025-06-18'): Promise<any> {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  const frame = text.split('\n').find((line) => line.startsWith('data: '));
  return JSON.parse(frame ? frame.slice(6) : text);
}

const UI = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };
const VIEW_LINE = 'The founder is looking at the interactive';
const NO_VIEW_LINE = 'This host did not declare MCP Apps support';

/**
 * A protocol revision 2026-07-28 tools/call: no initialize, the client's capabilities in the
 * request's own `_meta` envelope, and the standard headers that revision requires.
 */
async function modernCall(name: string, args: unknown, capabilities: unknown): Promise<any> {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/call',
      'mcp-name': name,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name,
        arguments: args,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'http-test', version: '0' },
          'io.modelcontextprotocol/clientCapabilities': capabilities,
        },
      },
    }),
  });
  const text = await res.text();
  const frame = text.split('\n').find((line) => line.startsWith('data: '));
  return { status: res.status, ...JSON.parse(frame ? frame.slice(6) : text) };
}

interface RawReply {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
}

/**
 * fetch() treats Host and Origin as forbidden headers, so those guards are tested with a raw request.
 * `host: ''` sends the request with no Host header (http.request otherwise fills it in).
 */
function raw(
  method: string,
  reqPath: string,
  opts: { headers?: http.OutgoingHttpHeaders; body?: string; targetPort?: number } = {},
): Promise<RawReply> {
  return new Promise((resolve, reject) => {
    let responded = false;
    const reply = (res: http.IncomingMessage, text: string) => ({ status: res.statusCode ?? 0, headers: res.headers, text });
    const req = http.request(
      { hostname: '127.0.0.1', port: opts.targetPort ?? port, path: reqPath, method, headers: opts.headers },
      (res) => {
        responded = true;
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => resolve(reply(res, text)));
        // A reset once the server's reply has started (the 413 closes the connection while the
        // oversized body is still being written, and Windows sends RST with unread data) is not a
        // different answer: keep what the server already sent.
        res.on('error', (err) => (text.length > 0 ? resolve(reply(res, text)) : reject(err)));
      },
    );
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (responded) return;
      // A 413 with `connection: close` closes the socket while a large body is still being written:
      // the reply may already be on its way (slowly, on a loaded machine), so give it a moment before
      // treating the write error as the answer (same grace as http.server.test.ts).
      if (err.code === 'EPIPE' || err.code === 'ECONNRESET') setTimeout(() => !responded && reject(err), 3000);
      else reject(err);
    });
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

/**
 * A request whose body is larger than the server's cap, sent the way a client that stops writing
 * once the answer is on its way would: write a little past the limit and no end(), so the server's
 * 413 is not lost to a Windows RST. The server throws as soon as it has read more than the cap,
 * answers 413 with `connection: close` and closes; with no further body in flight the close is a
 * plain FIN and the reply arrives intact (CI 52052320034: sending all 5 MB made Windows reset the
 * connection while the 413 was in flight).
 */
function rawOversized(reqPath: string, body: string, sendBytes: number): Promise<RawReply> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method: 'POST', headers: JSON_HEADERS }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('end', () => {
        settled = true;
        req.destroy();
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text });
      });
      res.on('error', (err) => {
        if (settled) return;
        settled = true;
        req.destroy();
        reject(err);
      });
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    req.write(body.slice(0, sendBytes));
    // No req.end(): the rest of the body is never sent; the server answers and closes after the cap.
  });
}

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const LIST_BODY = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

function rawPost(hostHeader: string): Promise<number> {
  return raw('POST', '/mcp', { headers: { ...JSON_HEADERS, host: hostHeader }, body: '{}' }).then((r) => r.status);
}

beforeAll(async () => {
  // --port 0: the OS picks a free port, so parallel test runs never collide.
  child = start(['--port', '0']);
  port = await listening(child);
  base = `http://127.0.0.1:${port}`;
  const health = await fetch(`${base}/health`);
  expect(health.ok).toBe(true);
});

afterAll(() => {
  child?.kill();
});

describe('founderkit over HTTP', () => {
  it('answers health and initializes', async () => {
    const health = await (await fetch(`${base}/health`)).json();
    expect(health).toMatchObject({ ok: true, version: '0.1.0' });
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'http-test', version: '0' },
    });
    expect(init.result.serverInfo.name).toBe('founderkit');
    expect(init.result.protocolVersion).toBe('2025-06-18');
  });

  it('lists tools and calls one', async () => {
    const list = await rpc('tools/list', {});
    expect(list.result.tools).toHaveLength(38);
    const call = await rpc('tools/call', { name: 'runway_simulator', arguments: { cash: 100_000, oneOffs: [{ month: 1, amount: 200_000 }] } });
    expect(call.result.content[0].text).toContain('Runway: 0.5 months');
    expect(call.result.structuredContent.workspace.runway.cash).toBe(100_000);
    // Stateless HTTP never sees the client's capabilities, so the view wording stays.
    expect(call.result.content[0].text).toContain('interactive runway view');
  });

  it('rejects unknown fields over HTTP too, naming the valid ones', async () => {
    const call = await rpc('tools/call', { name: 'runway_simulator', arguments: { monthlyBurn: 80_000 } });
    expect(call.result.isError).toBe(true);
    expect(call.result.content[0].text).toContain('Unknown field monthlyBurn');
    expect(call.result.content[0].text).toContain('monthlyPayroll');
  });

  it('2026-07-28: the per-request envelope says the host renders views, so the text points at the view', async () => {
    const call = await modernCall('founder_dashboard', {}, UI);
    expect(call.status).toBe(200);
    expect(call.result.structuredContent.view).toBe('overview');
    expect(call.result.content[0].text).toContain(VIEW_LINE);
    expect(call.result.content[0].text).not.toContain(NO_VIEW_LINE);
  });

  it('2026-07-28: the envelope declares no MCP Apps support, so the text asks the model to give the numbers', async () => {
    // Another extension, but not the UI one: no view.
    const call = await modernCall('runway_simulator', {}, { extensions: { 'io.example/other': {} } });
    expect(call.status).toBe(200);
    expect(call.result.content[0].text).toContain('Runway:');
    expect(call.result.content[0].text).toContain(NO_VIEW_LINE);
    expect(call.result.content[0].text).not.toContain(VIEW_LINE);
  });

  it('2026-07-28: each request is judged on its own envelope, never on an earlier one', async () => {
    // No initialize anywhere: one call with a view, then one without, then one with again.
    expect((await modernCall('founder_dashboard', {}, UI)).result.content[0].text).toContain(VIEW_LINE);
    expect((await modernCall('founder_dashboard', {}, {})).result.content[0].text).toContain(NO_VIEW_LINE);
    expect((await modernCall('founder_dashboard', {}, UI)).result.content[0].text).toContain(VIEW_LINE);
  });

  it('2026-07-28: a request without the capabilities envelope is refused by the SDK, not answered with a guess', async () => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'founder_dashboard' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'founder_dashboard', arguments: {}, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } }),
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('clientCapabilities');
  });

  it('2025 era, old-style initialize and no envelope: unchanged, the stateless call keeps the view wording', async () => {
    // Both an MCP Apps host and a host without it: stateless HTTP never sees initialize on the call.
    for (const capabilities of [UI, {}]) {
      const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities, clientInfo: { name: 'http-test', version: '0' } });
      expect(init.result.serverInfo.name).toBe('founderkit');
      const call = await rpc('tools/call', { name: 'founder_dashboard', arguments: {} });
      expect(call.result.content[0].text).toContain(VIEW_LINE);
    }
  });

  it('2025 era with no initialize: a call that carries the 2026-07-28 capabilities key is read per request', async () => {
    const meta = (capabilities: unknown) => ({ 'io.modelcontextprotocol/clientCapabilities': capabilities });
    const without = await rpc('tools/call', { name: 'founder_dashboard', arguments: {}, _meta: meta({}) });
    expect(without.result.content[0].text).toContain(NO_VIEW_LINE);
    const withUi = await rpc('tools/call', { name: 'founder_dashboard', arguments: {}, _meta: meta(UI) });
    expect(withUi.result.content[0].text).toContain(VIEW_LINE);
    // The builder that rebuilds the text never reaches the wire.
    expect(Object.keys(without.result).sort()).toEqual(['content', 'structuredContent']);
  });

  it('rejects a foreign Host header on /mcp and /health', async () => {
    await expect(rawPost('evil.example.com')).resolves.toBe(403);
    await expect(rawPost(`127.0.0.1:${port}`)).resolves.not.toBe(403);
    const health = await raw('GET', '/health', { headers: { host: 'evil.example.com' } });
    expect(health.status).toBe(403);
    expect(health.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows local browser origins with CORS, and refuses a foreign Origin without running the tool', async () => {
    const local = await raw('POST', '/mcp', { headers: { ...JSON_HEADERS, origin: 'http://localhost:3400' }, body: LIST_BODY });
    expect(local.status).toBe(200);
    expect(local.headers['access-control-allow-origin']).toBe('http://localhost:3400');
    expect(local.headers.vary).toBe('Origin');

    const preflight = await raw('OPTIONS', '/mcp', { headers: { origin: 'http://127.0.0.1:3400', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, mcp-protocol-version' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('http://127.0.0.1:3400');
    expect(preflight.headers['access-control-allow-headers']).toBe('content-type, mcp-protocol-version');

    const before = await rpc('tools/call', { name: 'founder_dashboard', arguments: {} });
    const resetBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'reset_workspace', arguments: { mode: 'empty' } } });
    const evil = await raw('POST', '/mcp', { headers: { ...JSON_HEADERS, origin: 'https://evil.example' }, body: resetBody });
    expect(evil.status).toBe(403);
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    expect(JSON.parse(evil.text).error.message).toBe('Invalid Origin: evil.example');
    const evilPreflight = await raw('OPTIONS', '/mcp', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(evilPreflight.status).toBe(403);
    expect(evilPreflight.headers['access-control-allow-origin']).toBeUndefined();
    // The refused call did not reset the workspace.
    const after = await rpc('tools/call', { name: 'founder_dashboard', arguments: {} });
    expect(after.result.structuredContent.workspace.company.name).toBe(before.result.structuredContent.workspace.company.name);
    expect(after.result.structuredContent.workspace.isSample).toBe(before.result.structuredContent.workspace.isSample);
  });

  it('is stateless: no session id, DELETE and GET on /mcp are 405', async () => {
    const init = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }),
    });
    expect(init.status).toBe(200);
    expect(init.headers.get('mcp-session-id')).toBeNull();
    await init.text();
    const del = await raw('DELETE', '/mcp');
    expect(del.status).toBe(405);
    const get = await raw('GET', '/mcp', { headers: { accept: 'text/event-stream' } });
    expect(get.status).toBe(405);
  });

  it('answers bad JSON with 400 -32700, a missing Content-Type with 415 and a 5 MB body with 413', async () => {
    const bad = await raw('POST', '/mcp', { headers: JSON_HEADERS, body: '{bad' });
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.text).error.code).toBe(-32_700);
    const noType = await raw('POST', '/mcp', { headers: { accept: JSON_HEADERS.accept }, body: LIST_BODY });
    expect(noType.status).toBe(415);
    const noAccept = await raw('POST', '/mcp', { headers: { 'content-type': 'application/json' }, body: LIST_BODY });
    expect(noAccept.status).toBe(406);
    const huge = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(5 * 1024 * 1024) } });
    const big = await rawOversized('/mcp', huge, 4 * 1024 * 1024 + 64 * 1024);
    expect(big.status).toBe(413);
    expect(big.headers.connection).toBe('close');
    expect(JSON.parse(big.text).error.message).toContain('4194304');
    // Still serving after all of them.
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});

describe('HTTP CLI flags', () => {
  it('--allowed-hosts accepts a tunnel host (normalized) for both Host and Origin, and nothing else', async () => {
    // Passed as a full URL with a port: normalized to the hostname.
    const tunnel = start(['--port', '0', '--allowed-hosts', 'https://Tunnel.Example:443/']);
    try {
      const tunnelPort = await listening(tunnel);
      const viaHost = await raw('POST', '/mcp', { targetPort: tunnelPort, headers: { ...JSON_HEADERS, host: 'tunnel.example' }, body: LIST_BODY });
      expect(viaHost.status).toBe(200);
      const viaHostPort = await raw('POST', '/mcp', { targetPort: tunnelPort, headers: { ...JSON_HEADERS, host: `tunnel.example:${tunnelPort}` }, body: LIST_BODY });
      expect(viaHostPort.status).toBe(200);
      const viaOrigin = await raw('POST', '/mcp', { targetPort: tunnelPort, headers: { ...JSON_HEADERS, origin: 'https://tunnel.example' }, body: LIST_BODY });
      expect(viaOrigin.status).toBe(200);
      expect(viaOrigin.headers['access-control-allow-origin']).toBe('https://tunnel.example');
      // Localhost still works alongside the tunnel host.
      expect((await raw('GET', '/health', { targetPort: tunnelPort })).status).toBe(200);
      // Other hosts and origins stay refused.
      expect((await raw('POST', '/mcp', { targetPort: tunnelPort, headers: { ...JSON_HEADERS, host: 'other.example' }, body: LIST_BODY })).status).toBe(403);
      expect((await raw('POST', '/mcp', { targetPort: tunnelPort, headers: { ...JSON_HEADERS, origin: 'https://other.example' }, body: LIST_BODY })).status).toBe(403);
    } finally {
      tunnel.kill();
    }
  });

  it('exits 1 with a plain message when the port is already in use', async () => {
    const second = start(['--port', String(port)]);
    const result = await exited(second);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('could not start the HTTP server');
    expect(result.stderr).toContain(`port ${port} on 127.0.0.1 is already in use`);
    expect(result.stderr).not.toContain('EADDRINUSE');
  });

  it('exits 1 with a plain message for an invalid --port', async () => {
    for (const bad of ['99999', 'abc']) {
      const result = await exited(start(['--port', bad]));
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('--port must be a whole number from 0 to 65535');
    }
  });

  it('exits cleanly on SIGTERM even when a stalled request holds a connection open', async () => {
    const proc = start(['--port', '0']);
    const procPort = await listening(proc);
    let socket: net.Socket | undefined;
    try {
      // Headers sent, body never finished: this connection is active, not idle, so close() alone would wait for it.
      await new Promise<void>((resolve, reject) => {
        socket = net.connect(procPort, '127.0.0.1', () => {
          socket!.write(
            `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${procPort}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: 100\r\n\r\n{"jsonrpc":`,
            (err) => (err ? reject(err) : resolve()),
          );
        });
        socket.on('error', reject);
      });
      const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => proc.on('exit', (code, signal) => resolve({ code, signal })));
      let clearGuard = () => {};
      const guard = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => reject(new Error('the server did not exit after SIGTERM')), 15_000);
        clearGuard = () => clearTimeout(timer);
      });
      proc.kill('SIGTERM');
      const result = await Promise.race([exit, guard]);
      clearGuard();
      // Windows has no SIGTERM: Node terminates the process outright (signal 'SIGTERM', code null), so the
      // graceful shutdown path this checks only exists on POSIX. There, the promise proves it did not hang.
      if (process.platform === 'win32') expect(result.signal).toBe('SIGTERM');
      else expect(result.code).toBe(0);
    } finally {
      socket?.destroy();
      proc.kill('SIGKILL');
    }
  });
});
