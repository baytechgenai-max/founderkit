/**
 * QA hardening, round 39 (2026-12-27): duplicate holder ids in computeCapTable.
 *
 * A saved workspace is deduplicated by the store (`withRowIds`), but a what-if calls `computeCapTable` directly.
 * Two holders sent with the same id were one pro-rata group: a holder with no pro-rata right took the other
 * holder's right (its shares joined the claim), and their rows and exit classes shared an id. Hand-computed
 * below; fails on the code before the fix.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitWaterfall } from '../src/index';

describe('round 39: duplicate holder ids in computeCapTable (what-if requests)', () => {
  // Alice 500,000 shares with a 100% pro-rata right; Bob 500,000 shares with none. Seed: $8M pre / $2M.
  // Pre-money fully diluted 1,000,000 shares -> price $8.
  // Alice's claim: 500,000 / 1,000,000 x $2M = $1M = 125,000 shares; the new investor buys the other $1M =
  // 125,000 shares (250,000 shares issued in all). Total after 1,250,000; Alice and Bob 40% each, Alice's
  // pro-rata row and the new investor 10% each. Before the fix Bob's 500,000 shares joined Alice's claim
  // (2,000,000 of 2,000,000 = $2M = 250,000 shares, the new investor 0) and Bob's row id was "h1" too.
  const round = { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 };

  it('two holders with one id keep separate pro-rata claims, and every row and exit class has its own id', () => {
    const alice = { id: 'h1', name: 'Alice', kind: 'founder' as const, shares: 500_000, proRataPct: 100 };
    const bob = { kind: 'founder' as const, shares: 500_000 };
    const dup = computeCapTable({ holders: [alice, { ...bob, id: 'h1', name: 'Bob' }], round });
    const distinct = computeCapTable({ holders: [alice, { ...bob, id: 'h2', name: 'Bob' }], round });
    expect(dup.pricePerShare).toBe(8);
    expect(dup.totalAfter).toBe(1_250_000);
    expect(dup.totalAfter).toBe(distinct.totalAfter);
    // The round issues 250,000 shares in all: Alice's 125,000 pro rata and the new investor's 125,000.
    expect(dup.newInvestorShares).toBe(250_000);
    expect(dup.proRata).toEqual([
      { id: 'pro-rata:h1', group: 'h1', name: 'Alice', sharePct: 50, takePct: 100, entitled: 1_000_000, amount: 1_000_000, shares: 125_000, continues: true },
    ]);
    expect(dup.rows.map((r) => [r.id, r.name, r.sharesAfter])).toEqual([
      ['h1', 'Alice', 500_000],
      ['holder:h1', 'Bob', 500_000],
      ['pro-rata:h1', 'Alice (pro rata, Seed)', 125_000],
      ['new-investors', 'New investors (Seed)', 125_000],
    ]);
    expect(dup.exit.map((c) => [c.id, c.name])).toEqual([
      ['h1', 'Alice'],
      ['holder:h1', 'Bob'],
      ['pro-rata:h1', 'Alice (pro rata, Seed)'],
      ['new-investors', 'New investors (Seed)'],
    ]);
    for (const ids of [dup.rows.map((r) => r.id), dup.exit.map((c) => c.id), dup.proRata.map((t) => t.id)]) {
      expect(new Set(ids).size).toBe(ids.length);
    }
    // The exit still splits the whole price: $20M -> Alice and Bob $8M each, pro-rata $2M, new investor $2M.
    const w = exitWaterfall(dup, 20_000_000);
    expect(w.payouts.reduce((s, p) => s + p.payout, 0)).toBeCloseTo(20_000_000, 6);
    expect(w.payouts.map((p) => [p.name, p.payout])).toEqual([
      ['Alice', 8_000_000],
      ['Bob', 8_000_000],
      ['Alice (pro rata, Seed)', 2_000_000],
      ['New investors (Seed)', 2_000_000],
    ]);
  });

  it('a hole in the ids is still positional, and a holder id that collides with a reserved row id is prefixed', () => {
    const noIds = computeCapTable({ holders: [{ name: 'Alice', shares: 100 }, { name: 'Bob', shares: 100 }] });
    expect(noIds.rows.map((r) => r.id)).toEqual(['holder-1', 'holder-2']);
    const reserved = computeCapTable({ holders: [{ id: 'new-investors', name: 'Alice', shares: 1_000 }], round: { preMoney: 1_000, investment: 1_000 } });
    expect(reserved.rows.map((r) => r.id)).toEqual(['holder:new-investors', 'new-investors']);
    expect(reserved.proRata).toEqual([]);
  });
});
