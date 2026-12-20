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
    expect(list.result.tools).toHaveLength(16);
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

  it('rejects a foreign Host header', async () => {
    await expect(rawPost('evil.example.com')).resolves.toBe(403);
    await expect(rawPost(`127.0.0.1:${port}`)).resolves.not.toBe(403);
  });
});
