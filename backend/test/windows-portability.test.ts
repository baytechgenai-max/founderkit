/**
 * Windows file-lock portability, exercised on any OS through the retry helpers' injected rename,
 * sleep and clock (the production defaults are covered by the store and setup tests).
 *
 * On Windows, replacing a file that another process has open (a reader, an antivirus scan, the
 * search indexer, an editor watching its config) fails with EPERM, EACCES or EBUSY for a few
 * milliseconds, or longer while a busy reader keeps reopening it. The workspace save
 * (`renameReplacing` in store.ts) and `setup --write` (`renameSyncReplacing` in setup-write.ts)
 * both retry those codes on Windows, up to about 10 s, and leave every other platform a plain
 * rename. The save's retry landed on 2026-12-20/21; setup's atomic write (round 39, 2026-12-26)
 * still called fs.renameSync once and failed on the first EPERM from a watching editor.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { homeDir } from '../src/setup';
import { renameReplacing } from '../src/store';
import { renameSyncReplacing } from '../src/setup-write';

/** A Node fs error with a code, as fs.rename throws it. */
const fsError = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: simulated`), { code });

describe('Windows: the home folder used by setup', () => {
  it('homeDir reads USERPROFILE on win32 and HOME elsewhere, falling back to os.homedir()', () => {
    const env = { USERPROFILE: 'C:\\Users\\ana', HOME: '/home/ana' };
    expect(homeDir(env, 'win32')).toBe('C:\\Users\\ana');
    expect(homeDir(env, 'linux')).toBe('/home/ana');
    expect(homeDir(env, 'darwin')).toBe('/home/ana');
    expect(homeDir({}, 'win32')).toBe(os.homedir());
    expect(homeDir({}, 'linux')).toBe(os.homedir());
  });
});

describe('Windows: renameReplacing (the workspace save) retries a file another process holds open', () => {
  it('on win32 retries EPERM, EACCES and EBUSY with backoff, then succeeds', async () => {
    const failures: NodeJS.ErrnoException[] = [fsError('EPERM'), fsError('EACCES'), fsError('EBUSY')];
    const calls: Array<[string, string]> = [];
    const waits: number[] = [];
    let t = 0;
    await renameReplacing('workspace.json.1.tmp', 'workspace.json', 'win32', {
      rename: async (from, to) => {
        calls.push([from, to]);
        const next = failures.shift();
        if (next) throw next;
      },
      sleep: async (ms) => {
        waits.push(ms);
        t += ms;
      },
      now: () => t,
    });
    expect(calls).toHaveLength(4);
    expect(calls.every(([from, to]) => from === 'workspace.json.1.tmp' && to === 'workspace.json')).toBe(true);
    expect(waits).toEqual([10, 20, 40]);
  });

  it('outside win32 it does not retry: a plain rename, the first error is the result', async () => {
    for (const platform of ['linux', 'darwin'] as const) {
      let calls = 0;
      const waits: number[] = [];
      await expect(
        renameReplacing('a', 'b', platform, {
          rename: async () => {
            calls++;
            throw fsError('EPERM');
          },
          sleep: async (ms) => void waits.push(ms),
        }),
      ).rejects.toMatchObject({ code: 'EPERM' });
      expect(calls).toBe(1);
      expect(waits).toEqual([]);
    }
  });

  it('on win32 does not retry a code that is not contention (ENOENT)', async () => {
    let calls = 0;
    const waits: number[] = [];
    await expect(
      renameReplacing('a', 'b', 'win32', {
        rename: async () => {
          calls++;
          throw fsError('ENOENT');
        },
        sleep: async (ms) => void waits.push(ms),
      }),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect(calls).toBe(1);
    expect(waits).toEqual([]);
  });

  it('on win32 gives up after the retry window (about 10 s), reporting the last error', async () => {
    let calls = 0;
    const waits: number[] = [];
    let t = 0;
    await expect(
      renameReplacing('a', 'b', 'win32', {
        rename: async () => {
          calls++;
          throw fsError('EBUSY');
        },
        sleep: async (ms) => {
          waits.push(ms);
          t += 3_000;
        },
        now: () => t,
      }),
    ).rejects.toMatchObject({ code: 'EBUSY' });
    // 3 s of simulated time per wait: three retries (10, 20, 40 ms) and a fourth wait (80 ms)
    // put the clock past 10 s, so the fifth attempt's error is final.
    expect(waits).toEqual([10, 20, 40, 80]);
    expect(calls).toBe(5);
  });
});

describe('Windows: renameSyncReplacing (setup --write) retries a config file another process holds open', () => {
  it('on win32 retries EPERM and EACCES with backoff, then succeeds', () => {
    const failures: NodeJS.ErrnoException[] = [fsError('EPERM'), fsError('EACCES')];
    const calls: Array<[string, string]> = [];
    const waits: number[] = [];
    let t = 0;
    renameSyncReplacing('settings.json.tmp', 'settings.json', {
      platform: 'win32',
      rename: (from, to) => {
        calls.push([from, to]);
        const next = failures.shift();
        if (next) throw next;
      },
      sleep: (ms) => {
        waits.push(ms);
        t += ms;
      },
      now: () => t,
    });
    expect(calls).toHaveLength(3);
    expect(calls.every(([from, to]) => from === 'settings.json.tmp' && to === 'settings.json')).toBe(true);
    expect(waits).toEqual([10, 20]);
  });

  it('outside win32 it does not retry: a plain rename, the first error is the result', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      let calls = 0;
      const waits: number[] = [];
      expect(() =>
        renameSyncReplacing('a', 'b', {
          platform,
          rename: () => {
            calls++;
            throw fsError('EPERM');
          },
          sleep: (ms) => void waits.push(ms),
        }),
      ).toThrow(/EPERM/);
      expect(calls).toBe(1);
      expect(waits).toEqual([]);
    }
  });

  it('on win32 does not retry a code that is not contention (ENOENT)', () => {
    let calls = 0;
    const waits: number[] = [];
    expect(() =>
      renameSyncReplacing('a', 'b', {
        platform: 'win32',
        rename: () => {
          calls++;
          throw fsError('ENOENT');
        },
        sleep: (ms) => void waits.push(ms),
      }),
    ).toThrow(/ENOENT/);
    expect(calls).toBe(1);
    expect(waits).toEqual([]);
  });

  it('on win32 gives up after the retry window, reporting the last error', () => {
    const waits: number[] = [];
    let t = 0;
    let calls = 0;
    expect(() =>
      renameSyncReplacing('a', 'b', {
        platform: 'win32',
        rename: () => {
          calls++;
          throw fsError('EBUSY');
        },
        sleep: (ms) => {
          waits.push(ms);
          t += 3_000;
        },
        now: () => t,
      }),
    ).toThrow(/EBUSY/);
    expect(waits).toEqual([10, 20, 40, 80]);
    expect(calls).toBe(5);
  });

  it('with the real fs (process.platform), replaces an existing file atomically, as writeAtomic needs', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-rename-'));
    try {
      const to = path.join(dir, 'settings.json');
      const from = `${to}.founderkit-1.tmp`;
      writeFileSync(to, '{"old":true}\n');
      writeFileSync(from, '{"new":true}\n');
      renameSyncReplacing(from, to);
      expect(readFileSync(to, 'utf8')).toBe('{"new":true}\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
