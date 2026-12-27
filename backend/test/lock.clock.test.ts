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
/** Milliseconds since `t0` on the monotonic clock the store's lock ages by (process.hrtime). */
const msSince = (t0: bigint): number => Number(process.hrtime.bigint() - t0) / 1e6;
// No sleeps: each test waits for the store to finish (or give up) on its own clock. Elapsed time is
// only checked as a lower bound, which a slow machine cannot break.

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
    // b waits 400 ms (its own monotonic clock) for the live lock, then gives up instead of breaking it.
    const b = new Store(dir, { lockWaitMs: 400 });
    await a.load();
    const held = holdLock(a, (w) => void (w.company.name = 'Edited in chat A'));
    await held.inside;
    // The file server stamped the lock 60 s "ago" by this machine's clock.
    const skewed = new Date(Date.now() - 60_000);
    utimesSync(`${a.file}.lock`, skewed, skewed);
    await expect(b.update((w) => void (w.runway.cash = 777))).rejects.toThrow(/locked by another FounderKit process/);
    held.release();
    await held.done;
    await b.update((w) => void (w.runway.cash = 777));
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
    // Taken over once this waiter has seen it for the stale time, and not before (a lower bound).
    const t0 = process.hrtime.bigint();
    let tookOverAfter = 0;
    await store.update((w) => {
      tookOverAfter = msSince(t0);
      w.runway.cash = 61;
    });
    expect(tookOverAfter).toBeGreaterThanOrEqual(599); // the store ages in whole milliseconds
    expect((await store.load()).runway.cash).toBe(61);
  });

  it('refuses the write of a holder whose lock was taken over while it ran, so the newer save is kept', async () => {
    const dir = tmp();
    // 1.5 s, not 300 ms: the fence margin is a tenth of the stale time (min(250 ms, staleMs / 10)), so a 300 ms
    // lock left a takeover save only 270 ms from creating its lock to passing its fence (cleanup, read, write,
    // rename). On a loaded Windows runner a save's rename can take longer than that (renameReplacing retries while
    // another process holds the file open), crossing the fence and throwing LockLost from the takeover save itself
    // — CI run 52021282831 failed that way. At 1.5 s the margin is 150 ms and the budget is 1,350 ms; the test
    // still ages the lock on the store's own monotonic clock and only waits longer (1.5 s).
    const a = new Store(dir, { lockStaleMs: 1500 });
    const b = new Store(dir, { lockStaleMs: 1500 });
    await a.update((w) => void (w.runway.cash = 1));
    const held = holdLock(a, (w) => void (w.runway.cash = 2));
    await held.inside;
    // Hung long enough by any measure (the round 1 rule read the file time).
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${a.file}.lock`, old, old);
    // b waits until a's lock is 1.5 s old on the monotonic clock (the file time is not trusted), then takes it over.
    await b.update((w) => void (w.runway.cash = 3));
    held.release();
    await expect(held.done).rejects.toThrow(/another FounderKit process took over/);
    expect(JSON.parse(readFileSync(a.file, 'utf8')).runway.cash).toBe(3);
    // The next save works and leaves no lock behind.
    await a.update((w) => void (w.runway.cash = 4));
    expect((await a.load()).runway.cash).toBe(4);
  });
});
