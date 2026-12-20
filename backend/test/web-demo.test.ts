/**
 * The static web demo (infra/web-demo): its browser stand-ins for Node built-ins, and the
 * leak scan that keeps local paths, personal addresses and keys out of the public site.
 * The page itself is checked in headless Chrome by infra/web-demo/check.mjs.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { HEADERS, PAGE, bundleHost, scanForLeaks } from '../../infra/web-demo/build.mjs';
import { SITE_HEADERS, resolveFile, serveDemo } from '../../infra/web-demo/serve.mjs';
import { createHash as shimHash } from '../../infra/web-demo/shims/crypto.js';
import { promises as shimFs, resetDemoFiles } from '../../infra/web-demo/shims/fs.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('web demo: SHA-256 stand-in (section revisions in the browser)', () => {
  it('matches node:crypto across block boundaries and non-ASCII text', () => {
    const inputs = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(119), 'Ünïcødé ¥€ 你好 🚀', JSON.stringify({ cash: 1450000 })];
    for (let n = 0; n < 200; n += 7) inputs.push('x'.repeat(n));
    for (const s of inputs) {
      for (const enc of ['hex', 'base64', 'base64url'] as const) {
        expect(shimHash('sha256').update(s).digest(enc)).toBe(createHash('sha256').update(s).digest(enc));
      }
    }
  });
});

describe('web demo: fs stand-in (the real Store on localStorage)', () => {
  const mem = new Map<string, string>();
  beforeEach(() => {
    mem.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      key: (i: number) => [...mem.keys()][i] ?? null,
      get length() {
        return mem.size;
      },
    };
    resetDemoFiles();
  });

  it('keeps only the workspace in localStorage, and honours wx, link and rm like node:fs', async () => {
    await shimFs.writeFile('d/workspace.json.lock', '{}', { flag: 'wx' });
    await expect(shimFs.writeFile('d/workspace.json.lock', '{}', { flag: 'wx' })).rejects.toMatchObject({ code: 'EEXIST' });
    await shimFs.writeFile('d/workspace.json.1.tmp', '{"a":1}');
    await shimFs.link('d/workspace.json.1.tmp', 'd/workspace.json');
    await expect(shimFs.link('d/workspace.json.1.tmp', 'd/workspace.json')).rejects.toMatchObject({ code: 'EEXIST' });
    await shimFs.rm('d/workspace.json.1.tmp', { force: true });
    await shimFs.rm('d/workspace.json.lock', { force: true });
    await expect(shimFs.readFile('d/missing.json')).rejects.toMatchObject({ code: 'ENOENT' });
    expect([...mem.keys()]).toEqual(['founderkit-demo:d/workspace.json']);
    resetDemoFiles();
    expect(mem.size).toBe(0);
    await expect(shimFs.readFile('d/workspace.json')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('resets one workspace without touching the other (sample and own company)', async () => {
    await shimFs.writeFile('sample/workspace.json', '{"s":1}');
    await shimFs.writeFile('my-company/workspace.json', '{"m":1}');
    mem.set('founderkit-mode', 'own');
    resetDemoFiles('sample');
    expect([...mem.keys()].sort()).toEqual(['founderkit-demo:my-company/workspace.json', 'founderkit-mode']);
    await expect(shimFs.readFile('sample/workspace.json')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await shimFs.readFile('my-company/workspace.json')).toBe('{"m":1}');
  });
});

describe('web demo: nothing private ships', () => {
  it('the scan catches every kind of leak it is meant to', () => {
    const planted = {
      a: 'see /Users/someone/project/x',
      b: 'C:\\Users\\someone\\x',
      c: 'file:///tmp/x',
      d: 'mail me@gmail.com',
      e: 'sk_live_abcdefgh12345678',
      f: 'ghp_abcdefghijklmnopqrstuvwxyz0123',
      g: '-----BEGIN RSA PRIVATE KEY-----',
      h: '/var/folders/h6/xyz/',
    };
    const found = new Set(scanForLeaks(planted).map((f) => f.file));
    expect([...found].sort()).toEqual(Object.keys(planted).sort());
    expect(scanForLeaks({ ok: 'https://json-schema.org/draft/2020-12/schema and hello@example.com' })).toEqual([]);
  });

  it('the bundled host script has no leak and no Node built-in left', async () => {
    const js = await bundleHost();
    expect(scanForLeaks({ 'host.js': js })).toEqual([]);
    // Booleans, so a failure does not print the whole bundle.
    expect(/from\s*["']node:|require\(["']node:/.test(js)).toBe(false);
    // The real server and store are in it, not a mock.
    expect(js.includes('fk_save_section')).toBe(true);
    expect(js.includes('The workspace is locked by another FounderKit process')).toBe(true);
  });

  it('the built view has no leak (when built)', () => {
    const app = path.join(repo, 'frontend', 'dist', 'app.html');
    if (!existsSync(app)) return; // Built after the tests in `npm run verify`; CI builds first.
    expect(scanForLeaks({ 'app.html': readFileSync(app, 'utf8') })).toEqual([]);
  });
});

describe('web demo: response headers (_headers)', () => {
  it('lets only the site itself frame its pages', () => {
    const csp = /Content-Security-Policy: (.*)/.exec(HEADERS)?.[1] ?? '';
    expect(csp).toMatch(/frame-ancestors 'self'(;|$)/);
    expect(HEADERS).toMatch(/X-Frame-Options: SAMEORIGIN/);
  });
});

describe('web demo: what the page claims', () => {
  // FounderKit has run in our own AppBridge host and, driven by a robot, in MCP Inspector and Open WebUI;
  // not inside Claude, ChatGPT or VS Code. The page says exactly that, as the README does (claims audit).
  it('says where it has run and does not present Claude, ChatGPT or VS Code as tested hosts', () => {
    const notice = /<aside class='notice'[\s\S]*?<\/aside>/.exec(PAGE)?.[0] ?? '';
    expect(notice).toMatch(/tested in our own AppBridge host, and a robot has run it in two open-source MCP Apps hosts \(MCP Inspector and Open WebUI\); it has not yet run inside Claude, ChatGPT or VS Code themselves\./);
    expect(notice).not.toMatch(/tested in Claude|works in (Claude|ChatGPT|VS Code)/);
    expect(notice).not.toMatch(/not yet tested in a live host/);
  });
});

describe('web demo: npm run demo (the local server)', () => {
  it('serves files inside the build only, on 127.0.0.1, with the public demo\'s headers', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-demo-serve-'));
    const outside = mkdtempSync(path.join(os.tmpdir(), 'fk-demo-outside-'));
    try {
      writeFileSync(path.join(dir, 'index.html'), '<!doctype html><p>demo</p>');
      mkdirSync(path.join(dir, 'sub'));
      writeFileSync(path.join(outside, 'secret.txt'), 'no');
      expect(resolveFile(dir, '/')).toBe(path.join(path.resolve(dir), 'index.html'));
      expect(resolveFile(dir, '/sub')).toBeNull();
      expect(resolveFile(dir, `/../${path.basename(outside)}/secret.txt`)).toBeNull();
      expect(resolveFile(dir, `/%2e%2e/${path.basename(outside)}/secret.txt`)).toBeNull();
      expect(resolveFile(dir, '/..%5c..%5csecret.txt')).toBeNull();
      expect(resolveFile(dir, '/%E0%A4%A')).toBeNull();
      expect(SITE_HEADERS['Content-Security-Policy']).toContain("connect-src 'none'");
      const server = await serveDemo({ dir, port: 0 });
      try {
        const addr = server.address() as { address: string; port: number };
        expect(addr.address).toBe('127.0.0.1');
        const ok = await fetch(`http://127.0.0.1:${addr.port}/`);
        expect(ok.status).toBe(200);
        expect(ok.headers.get('content-type')).toContain('text/html');
        expect(ok.headers.get('x-frame-options')).toBe('SAMEORIGIN');
        expect(await ok.text()).toContain('<p>demo</p>');
        expect((await fetch(`http://127.0.0.1:${addr.port}/nope.js`)).status).toBe(404);
        expect((await fetch(`http://127.0.0.1:${addr.port}/`, { method: 'POST' })).status).toBe(405);
      } finally {
        await new Promise((r) => server.close(r));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
