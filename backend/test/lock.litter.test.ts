/**
 * Review 2026-12-13 leftovers (STATUS "Next queue" item 11): a save that dies between writing
 * its temp file and renaming it leaves `workspace.json.<pid>.<id>.tmp` behind for ever (litter,
 * not data loss), and the fence before the rename was a check with no limit on how close to the
 * stale time it ran.
 *
 * Cleanup runs under the lock before each save writes its own temp file. A temp file is removed
 * only when it is clearly abandoned: written in this boot by a pid that no longer runs (the
 * name records the boot, as the lock does), or untouched for longer than the stale temp time.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LockLost, Store, lockMachine, renameReplacing, saveTempFile } from '../src/store';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'fk-tmplitter-'));
/** A pid no process has (pids are far below 2^30 on macOS and Linux). */
const deadPid = 2 ** 30 + 7;
/** A valid machine value of another boot (or another machine). */
const otherBoot = (): string => {
  const m = lockMachine();
  return m.startsWith('boot:') ? `boot:${Number(m.slice(5)) - 3_600}` : 'linux:00000000deadbeef';
};
/** Sets a file's mtime `ms` into the past. */
const ageFile = (file: string, ms: number): void => {
  const t = new Date(Date.now() - ms);
  utimesSync(file, t, t);
};
const monoNow = (): number => Number(process.hrtime.bigint() / 1_000_000n);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('leftover temp files from crashed saves', () => {
  it('removes a crashed save\'s temp file on the next save (same boot, pid gone), keeping the workspace', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => void (w.runway.cash = 10));
    const crashed = saveTempFile(store.file, deadPid, lockMachine(), 'abcd1234');
    writeFileSync(crashed, '{"half":"a save that never renamed"}');
    await store.update((w) => void (w.runway.cash = 11));
    expect(existsSync(crashed)).toBe(false);
    expect((await store.load()).runway.cash).toBe(11);
    expect(readdirSync(dir)).toEqual(['workspace.json']);
  });

  it('removes a dead holder\'s temp file in the same save that takes over its lock', async () => {
    const dir = tmp();
    // A store that takes over a dead pid's lock at once (no waiting for the stale time).
    const store = new Store(dir, { lockStaleMs: 3_600_000, lockWaitMs: 0 });
    await store.load();
    writeFileSync(`${store.file}.lock`, JSON.stringify({ pid: deadPid, machine: lockMachine(), token: 'gone', at: Date.now(), mono: 0 }));
    const crashed = saveTempFile(store.file, deadPid, lockMachine(), 'abcd1234');
    writeFileSync(crashed, '{}');
    await store.update((w) => void (w.runway.cash = 12));
    expect(existsSync(crashed)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
  });

  it('keeps a fresh temp file of a live process (a slow holder may still be mid-save)', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => void (w.runway.cash = 1));
    const live = saveTempFile(store.file, process.pid, lockMachine(), 'abcd1234');
    writeFileSync(live, '{"in":"flight"}');
    await store.update((w) => void (w.runway.cash = 2));
    expect(existsSync(live)).toBe(true);
    expect(readFileSync(live, 'utf8')).toBe('{"in":"flight"}');
    expect((await store.load()).runway.cash).toBe(2);
  });

  it('removes a temp file untouched for longer than the stale temp time, even if its pid runs', async () => {
    const dir = tmp();
    const store = new Store(dir, { tmpStaleMs: 600 });
    await store.update((w) => void (w.runway.cash = 1));
    const hung = saveTempFile(store.file, process.pid, lockMachine(), 'abcd1234');
    writeFileSync(hung, '{}');
    ageFile(hung, 601);
    await store.update((w) => void (w.runway.cash = 2));
    expect(existsSync(hung)).toBe(false);
  });

  it('does not trust a pid from another boot (a shared drive) until the file is old', async () => {
    const dir = tmp();
    const store = new Store(dir, { tmpStaleMs: 600 });
    await store.update((w) => void (w.runway.cash = 1));
    const foreign = saveTempFile(store.file, deadPid, otherBoot(), 'abcd1234');
    writeFileSync(foreign, '{}');
    await store.update((w) => void (w.runway.cash = 2));
    expect(existsSync(foreign)).toBe(true); // fresh: may be a live save on another machine
    ageFile(foreign, 601);
    await store.update((w) => void (w.runway.cash = 3));
    expect(existsSync(foreign)).toBe(false);
  });

  it('removes an old temp file in the older name format (no boot recorded) only once it is old', async () => {
    const dir = tmp();
    const store = new Store(dir, { tmpStaleMs: 600 });
    await store.update((w) => void (w.runway.cash = 1));
    const legacy = `${store.file}.${deadPid}.abcd1234.tmp`;
    writeFileSync(legacy, '{}');
    await store.update((w) => void (w.runway.cash = 2));
    expect(existsSync(legacy)).toBe(true); // no boot in the name: the pid could be another machine's
    ageFile(legacy, 601);
    await store.update((w) => void (w.runway.cash = 3));
    expect(existsSync(legacy)).toBe(false);
  });

  it('leaves every other file alone, however much it looks like a temp file', async () => {
    const dir = tmp();
    const store = new Store(dir, { tmpStaleMs: 600 });
    await store.update((w) => void (w.runway.cash = 1));
    const untouched = [
      'notes.tmp',
      'workspace.json.tmp',
      `workspace.json.${deadPid}.abcd1234.tmp.bak`,
      `workspace.json.${deadPid}.abcd1234.tmp.tmp`,
      'workspace.json.notapidthismany.boot-1.abcd1234.tmp',
      `workspace.json.${deadPid}.other.abcd1234.tmp`,
      `workspace.json.${deadPid}.boot-1.zzzzzzzz.tmp`,
      `workspace.json.${deadPid}.boot-1.abcd123.tmp`,
      `workspace.json.${deadPid}.abcdefgh.tmp`,
      `workspace.json.corrupt-1-1`,
    ];
    for (const name of untouched) writeFileSync(path.join(dir, name), 'keep me');
    // A directory with a temp file's name is not a file and is not removed either.
    const dirName = `workspace.json.${deadPid}.boot-1.abcd1234.tmp`;
    mkdirSync(path.join(dir, dirName));
    for (const name of [...untouched, dirName]) ageFile(path.join(dir, name), 3_600_000);
    // One real old temp file proves the cleanup ran in this save.
    const old = saveTempFile(store.file, deadPid, lockMachine(), 'abcd1234');
    writeFileSync(old, '{}');
    ageFile(old, 3_600_000);
    await store.update((w) => void (w.runway.cash = 2));
    expect(existsSync(old)).toBe(false);
    for (const name of untouched) expect(existsSync(path.join(dir, name)), name).toBe(true);
    expect(existsSync(path.join(dir, dirName))).toBe(true);
  });

  it('a cleanup failure never fails the save', async () => {
    const { promises } = await import('node:fs');
    const dir = tmp();
    const store = new Store(dir);
    await store.load();
    const readdir = vi.spyOn(promises, 'readdir').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    try {
      await store.update((w) => void (w.runway.cash = 7));
    } finally {
      readdir.mockRestore();
    }
    expect((await store.load()).runway.cash).toBe(7);
    expect(readdirSync(dir)).toEqual(['workspace.json']);
  });

  it('runs only on a save: reading never deletes a temp file', async () => {
    const dir = tmp();
    const store = new Store(dir, { tmpStaleMs: 600 });
    await store.update((w) => void (w.runway.cash = 1));
    const old = saveTempFile(store.file, deadPid, lockMachine(), 'abcd1234');
    writeFileSync(old, '{}');
    ageFile(old, 3_600_000);
    await store.load();
    expect(existsSync(old)).toBe(true);
  });
});

describe('the fence before the rename (closer to atomic)', () => {
  /** Waits until the lock this store holds is older than `ms` on the monotonic clock it records. */
  async function holdUntil(store: Store, ms: number): Promise<void> {
    const lock = JSON.parse(readFileSync(`${store.file}.lock`, 'utf8')) as { mono: number };
    while (monoNow() - lock.mono <= ms) await sleep(2);
  }

  it('refuses a save whose lock reached the stale time, even when no other process took it over', async () => {
    const dir = tmp();
    const store = new Store(dir, { lockStaleMs: 200 });
    await store.update((w) => void (w.runway.cash = 5));
    const before = readFileSync(store.file, 'utf8');
    await expect(
      store.update(async (w) => {
        await holdUntil(store, 200);
        w.runway.cash = 99;
      }),
    ).rejects.toBeInstanceOf(LockLost);
    expect(readFileSync(store.file, 'utf8')).toBe(before);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
    // The next save works.
    await store.update((w) => void (w.runway.cash = 6));
    expect((await store.load()).runway.cash).toBe(6);
  });

  it('still allows a slow save that holds the lock past half the stale time but stays clear of it', async () => {
    const dir = tmp();
    // stale 2000 ms: margin 200 ms, so a save at 1050 ms is past half (it re-reads its token)
    // and still 950 ms clear of the stale time.
    const store = new Store(dir, { lockStaleMs: 2000 });
    await store.update((w) => void (w.runway.cash = 5));
    await store.update(async (w) => {
      await holdUntil(store, 1050);
      w.runway.cash = 21;
    });
    expect((await store.load()).runway.cash).toBe(21);
    expect(readdirSync(dir)).toEqual(['workspace.json']);
  });

  it('on Windows a rename retried while another process holds the file stops when the fence fails, instead of overwriting a newer save', async () => {
    // The fence check happens before the rename starts. On Windows the rename itself can be retried for up to
    // 10 s (WINDOWS_RENAME_RETRY_MS, the same as the lock's stale time) while a reader keeps the file open; a
    // save that kept retrying could rename after another process had taken the lock over and saved. The fence
    // runs again before every retry.
    let calls = 0;
    const waits: number[] = [];
    let t = 0;
    let checks = 0;
    const eperm = (): NodeJS.ErrnoException => Object.assign(new Error('EPERM: simulated reader'), { code: 'EPERM' });
    await expect(
      renameReplacing('workspace.json.1.tmp', 'workspace.json', 'win32', {
        rename: async () => {
          calls++;
          throw eperm();
        },
        sleep: async (ms) => {
          waits.push(ms);
          t += ms;
        },
        now: () => t,
        beforeRetry: async () => {
          checks++;
          if (checks === 2) throw new LockLost('workspace.json.lock');
        },
      }),
    ).rejects.toBeInstanceOf(LockLost);
    // Attempt 1 fails; the fence passes before retry 1 (10 ms wait); attempt 2 fails; the fence refuses before
    // retry 2, so there is no third attempt and no second wait.
    expect(calls).toBe(2);
    expect(waits).toEqual([10]);
  });

  it('a Windows save whose rename keeps meeting a reader re-checks its fence between retries, stops with LockLost and keeps the workspace', async () => {
    const dir = tmp();
    const store = new Store(dir, { lockStaleMs: 200 });
    await store.update((w) => void (w.runway.cash = 1));
    const before = readFileSync(store.file, 'utf8');
    const { promises } = await import('node:fs');
    let renames = 0;
    const rename = vi.spyOn(promises, 'rename').mockImplementation(async () => {
      renames++;
      throw Object.assign(new Error('EPERM: simulated reader'), { code: 'EPERM' });
    });
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      await expect(store.update((w) => void (w.runway.cash = 99))).rejects.toBeInstanceOf(LockLost);
    } finally {
      Object.defineProperty(process, 'platform', platform);
      rename.mockRestore();
    }
    expect(renames).toBeGreaterThan(0);
    expect(readFileSync(store.file, 'utf8')).toBe(before);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
    // The next save works.
    await store.update((w) => void (w.runway.cash = 7));
    expect((await store.load()).runway.cash).toBe(7);
  });

  it('checks its lock before moving an unreadable workspace aside, so a newer save is not moved to a backup', async () => {
    const dir = tmp();
    const store = new Store(dir, { lockStaleMs: 200 });
    writeFileSync(store.file, '{ not json');
    // Another process's newer save: a good workspace and its own lock.
    const newer = `${JSON.stringify({ version: 1, isSample: false, company: { name: 'Newer save', currency: 'USD' } }, null, 2)}\n`;
    await expect(
      store.update(async (w) => {
        await holdUntil(store, 250);
        // A takeover holder saved a good workspace meanwhile.
        writeFileSync(store.file, newer);
        writeFileSync(`${store.file}.lock`, JSON.stringify({ pid: deadPid, machine: lockMachine(), token: 'other', at: Date.now(), mono: monoNow() }));
        w.runway.cash = 99;
      }),
    ).rejects.toBeInstanceOf(LockLost);
    expect(readFileSync(store.file, 'utf8')).toBe(newer);
    expect(readdirSync(dir).filter((f) => f.includes('.corrupt-') || f.endsWith('.tmp'))).toEqual([]);
  });
});
