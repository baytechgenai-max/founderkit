/** Drives the real server over Streamable HTTP, including the Host header guard. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..');
const entry = path.join(here, '..', 'src', 'index.ts');
const home = mkdtempSync(path.join(os.tmpdir(), 'fk-http-'));
const port = 34_000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;

let child: ChildProcessWithoutNullStreams;

/**
 * Resolves when the server says it is listening (index.ts prints that after listen() returns), or
 * fails at once if it exits first. No deadline of its own: starting from source (tsx) is slow on a
 * loaded machine, and a server that hangs is caught by the hook timeout in vitest.config.mjs.
 */
function listening(proc: ChildProcessWithoutNullStreams): Promise<void> {
  return new Promise((resolve, reject) => {
    let err = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString('utf8')).slice(-4000);
      if (/listening on http:\/\//.test(err)) resolve();
    });
    proc.on('exit', (code, signal) => reject(new Error(`the HTTP server exited (${signal ?? code}) before listening. stderr: ${err.trim()}`)));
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

/** fetch() treats Host as a forbidden header, so the guard is tested with a raw request. */
function rawPost(hostHeader: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { host: hostHeader, 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end('{}');
  });
}

beforeAll(async () => {
  child = spawn(process.execPath, ['--import', 'tsx', entry, '--http', '--port', String(port)], {
    cwd: repoRoot,
    env: { ...process.env, FOUNDERKIT_HOME: home },
  });
  await listening(child);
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
    expect(list.result.tools).toHaveLength(32);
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

  it('rejects a foreign Host header', async () => {
    await expect(rawPost('evil.example.com')).resolves.toBe(403);
    await expect(rawPost(`127.0.0.1:${port}`)).resolves.not.toBe(403);
  });
});
