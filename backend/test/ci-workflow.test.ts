/**
 * CI workflow guard. On 2026-12-23 every macOS job on main was cancelled at 15m01s with no
 * runner and no steps (run 51348614770, head 17563b2, attempts 1 to 3; run 51343837573; run
 * 51331170989): GitHub could not acquire a macOS arm64 runner for `macos-latest` and cancels an
 * unacquired job after 15 minutes. The job itself passed whenever a runner was given (run
 * 51335522006, 7c01ed2: 1m45s for npm ci and the whole verify). So the macOS job runs on a
 * standard Intel runner (`macos-15-intel`, 4 CPU, listed with the free public-repo runners)
 * instead of the arm64 pool, the whole `npm run verify` still runs on macOS and Windows (no
 * test is skipped or removed), and the job has the same 20-minute ceiling as the Linux verify.
 *
 * Windows also has its own job on Node 24 (the release workflow's and the dev machines' Node,
 * as in the sibling repos' windows-latest jobs), so a Windows-only failure is easy to spot and
 * Node 24 is covered on Windows; the `os` matrix keeps Windows on Node 22.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ci = readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };

/** One job's lines, from `  <name>:` to the next job (a line starting with two spaces and a key). */
function job(name: string): string[] {
  const lines = ci.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start < 0) throw new Error(`ci.yml has no job ${name}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:/.test(line));
  return lines.slice(start, end < 0 ? lines.length : start + 1 + end);
}

/** The inline YAML list on a line (`key: [a, b]`), trimmed. */
function list(lines: string[], key: string): string[] {
  const line = lines.find((l) => new RegExp(`^\\s*${key}:\\s*\\[`).test(l));
  if (!line) return [];
  const m = /\[([^\]]*)\]/.exec(line);
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

describe('CI workflow: the macOS runner and the gate', () => {
  const os = job('os');
  const verify = job('verify');
  const runners = list(os, 'os');

  it('runs macOS on a standard Intel runner, not the arm64 macos-latest pool that was never acquired', () => {
    // `macos-latest` (macOS 26 arm64) was cancelled after 15 minutes without a runner three attempts
    // in a row. macos-15-intel and macos-26-intel are GitHub's standard Intel macOS runners.
    const mac = runners.filter((r) => r.startsWith('macos'));
    expect(mac.length).toBe(1);
    expect(['macos-15-intel', 'macos-26-intel']).toContain(mac[0]);
    expect(mac).not.toContain('macos-latest');
    expect(runners).toContain('windows-latest');
  });

  it('still runs the whole verify (no skipped step) on macOS and Windows, and bounds the job', () => {
    expect(os.join('\n')).toContain('runs-on: ${{ matrix.os }}');
    expect(os.join('\n')).toContain('node-version: 22');
    expect(os.join('\n')).toContain('run: npm ci');
    expect(os.join('\n')).toContain('run: npm run verify');
    expect(os.join('\n')).not.toContain('continue-on-error');
    expect(os.join('\n')).toMatch(/^\s+timeout-minutes: 20$/m);
    expect(os.join('\n')).toMatch(/^\s+fail-fast: false$/m);
  });

  it('keeps the Linux verify (Node 20 and 22) and its lock/store Linux-branch step', () => {
    expect(list(verify, 'node')).toEqual(['20', '22']);
    expect(verify.join('\n')).toContain('run: npm run verify');
    expect(verify.join('\n')).toContain('npx vitest run backend/test/store.test.ts backend/test/lock.clock.test.ts');
  });

  it('the script the macOS job runs is the full gate: typecheck, tests, builds and the web demo build', () => {
    expect(pkg.scripts.verify).toBe('npm run typecheck && npm test && npm run build && npm run demo:build');
  });

  it('packs the backend package and checks the HTTP transport from the tarball on the oldest Node', () => {
    // Packaging check (docs/LAUNCH.md, `npm run check:pack`): the tarball, unpacked outside the
    // repository, must serve /health and an MCP tool over HTTP with no node_modules beside it.
    const pack = job('pack');
    expect(pack.join('\n')).toContain('runs-on: ubuntu-latest');
    expect(pack.join('\n')).toContain('node-version: 20');
    expect(pack.join('\n')).toContain('run: npm ci');
    expect(pack.join('\n')).toContain('run: npm run build');
    expect(pack.join('\n')).toContain('run: node infra/check-pack-http.mjs');
    expect(pkg.scripts['check:pack']).toBe('node infra/check-pack-http.mjs');
  });
});

describe('CI workflow: the Windows job on Node 24', () => {
  const windows = job('windows');
  const text = windows.join('\n');

  it('runs on windows-latest with Node 24 and npm ci, as a single job (no matrix)', () => {
    expect(text).toMatch(/^\s+runs-on: windows-latest$/m);
    expect(text).toContain('node-version: 24');
    expect(text).toContain('run: npm ci');
    expect(text).not.toContain('${{ matrix.');
  });

  it('runs the whole gate, one step each (typecheck, builds, tests, web demo build), with no continue-on-error', () => {
    const steps = [...text.matchAll(/^\s+- run: (.+)$/gm)].map((m) => m[1]!.trim());
    const verifySteps = pkg.scripts.verify!.split('&&').map((s) => s.trim());
    expect(steps).toEqual(['npm ci', 'npm run typecheck', 'npm run build', 'npm test', 'npm run demo:build']);
    // Every command `npm run verify` runs is run here too; the order differs only so typecheck
    // fails fast before the builds and both get their own step in the log.
    expect(new Set(steps)).toEqual(new Set(['npm ci', ...verifySteps]));
    expect(text).not.toContain('continue-on-error');
    expect(text).toMatch(/^\s+timeout-minutes: 20$/m);
  });
});
