/**
 * Review 2026-12-13 (logs/2026-12-13-review.md): the save lock must not trust file times.
 *
 * On a network drive, or a folder shared with a VM or container, a file's mtime is stamped by
 * another clock than the one this process reads. Round 1 judged a lock's age by its mtime, so
 * a clock 10 s ahead of the file server's broke every live lock (two saves, one lost), and a
 * clock behind it left a dead machine's lock in place until the clocks agreed. And a holder
 * whose lock was taken over (held past the stale time) still wrote its stale copy.
 */
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store, lockMachine } from '../src/store';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'fk-lockclock-'));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A save that holds the lock until `release()` is called. */
function holdLock(store: Store, edit: (w: Awaited<ReturnType<Store['load']>>) => void) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const inside = new Promise<void>((r) => (entered = r));
  const done = store.update(async (w) => {
    entered();
    await gate;
    edit(w);
  });
  return { done, inside, release };
}

describe('the save lock under clock skew (review 2026-12-13)', () => {
  it('does not break a live lock whose file time looks old (this clock ahead of the file server)', async () => {
    const dir = tmp();
    const a = new Store(dir);
    const b = new Store(dir);
    await a.load();
    const held = holdLock(a, (w) => void (w.company.name = 'Edited in chat A'));
    await held.inside;
    // The file server stamped the lock 60 s "ago" by this machine's clock.
    const skewed = new Date(Date.now() - 60_000);
    utimesSync(`${a.file}.lock`, skewed, skewed);
    let bSaved = false;
    const bDone = b.update((w) => void (w.runway.cash = 777)).then(() => (bSaved = true));
    await sleep(400);
    expect(bSaved).toBe(false);
    held.release();
    await Promise.all([held.done, bDone]);
    const ws = await a.load();
    expect(ws.company.name).toBe('Edited in chat A');
    expect(ws.runway.cash).toBe(777);
  });

  it('takes over a dead remote lock after the stale time measured here, even if its file time is in the future', async () => {
    const dir = tmp();
    const store = new Store(dir, { lockStaleMs: 600 });
    await store.load();
    const lock = `${store.file}.lock`;
    const other = lockMachine().startsWith('boot:') ? `boot:${Number(lockMachine().slice(5)) - 3_600}` : 'linux:00000000deadbeef';
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 30 + 7, machine: other, host: 'remote.invalid', token: 'remote', at: Date.now() + 3_600_000 }));
    // The file server's clock is an hour ahead of this one.
    const future = new Date(Date.now() + 3_600_000);
    utimesSync(lock, future, future);
    let saved = false;
    const pending = store.update((w) => void (w.runway.cash = 61)).then(() => (saved = true));
    await sleep(300);
    expect(saved).toBe(false);
    await pending;
    expect((await store.load()).runway.cash).toBe(61);
  }, 20_000);

  it('refuses the write of a holder whose lock was taken over while it ran, so the newer save is kept', async () => {
    const dir = tmp();
    const a = new Store(dir, { lockStaleMs: 300 });
    const b = new Store(dir, { lockStaleMs: 300 });
    await a.update((w) => void (w.runway.cash = 1));
    const held = holdLock(a, (w) => void (w.runway.cash = 2));
    await held.inside;
    // Hung long enough by any measure (the round 1 rule read the file time).
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${a.file}.lock`, old, old);
    await sleep(400);
    await b.update((w) => void (w.runway.cash = 3));
    held.release();
    await expect(held.done).rejects.toThrow(/another FounderKit process took over/);
    expect(JSON.parse(readFileSync(a.file, 'utf8')).runway.cash).toBe(3);
    // The next save works and leaves no lock behind.
    await a.update((w) => void (w.runway.cash = 4));
    expect((await a.load()).runway.cash).toBe(4);
  });
});
