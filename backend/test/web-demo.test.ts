/**
 * The static web demo (infra/web-demo): its browser stand-ins for Node built-ins, and the
 * leak scan that keeps local paths, personal addresses and keys out of the public site.
 * The page itself is checked in headless Chrome by infra/web-demo/check.mjs.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { HEADERS, PAGE, bundleHost, scanForLeaks } from '../../infra/web-demo/build.mjs';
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
  }, 60_000);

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
  // FounderKit has only run in the local AppBridge test host. The public page must not say it
  // works in a named real host (claims audit, 2026-12-15).
  it('does not present Claude, ChatGPT or VS Code as tested hosts', () => {
    const notice = /<aside class='notice'[\s\S]*?<\/aside>/.exec(PAGE)?.[0] ?? '';
    expect(notice).toMatch(/not yet tested in a live host/);
    expect(notice).not.toMatch(/ChatGPT/);
    expect(notice).not.toMatch(/in Claude, /);
  });
});
