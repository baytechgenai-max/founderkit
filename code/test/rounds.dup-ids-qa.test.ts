/**
 * QA hardening, round 40 (2026-12-27): the dilution path after the round-39 unique holder ids.
 *
 * Round 39 made holder ids unique inside `computeCapTable` (a repeated id, or one that collides with a row id the
 * cap table creates itself, gets the `holder:` prefix). The dilution path (`computeRoundPath`) carries a round's
 * holders into the next round, and it looked each row back up in the raw holder list keyed by the id the raw row
 * was sent with. A renamed holder was not found (its preferred terms and pro-rata right were dropped in the next
 * round), and a repeated id found the last holder with that id (so the first holder took the other's pro-rata
 * right and preferred terms, in a later round, and in the exit after it).
 *
 * Hand-checked below. `computeRoundPath` on a table with a repeated holder id must give the same later rounds and
 * the same exit payouts as the same table with distinct ids.
 */
import { describe, expect, it } from 'vitest';
import { computeRoundPath } from '../src/rounds';
import { exitWaterfall } from '../src/waterfall';

describe("round 40: later rounds keep every holder's terms and pro-rata right after holder ids are made unique", () => {
  // Founders only, so the arithmetic is easy to follow. Alice (id h1) has no pro-rata right, Bob (id h1 again)
  // has 100%, Flo none. Seed: $3M pre, $1M. Pre-money 3,000,000 shares -> $1 a share.
  //   Bob's claim: 1,000,000 / 3,000,000 x $1M = $333,333.33 -> 333,333.33 shares; the lead takes the other
  //   $666,666.67 -> 666,666.67 shares. After Seed: 4,000,000 shares, Bob also holds a pro-rata row of
  //   333,333.33 shares keyed to his group (holder:h1), with his 100% right continuing.
  // Series A: $12M pre on 4,000,000 shares -> $3 a share, $3M raised.
  //   Bob's group before A: 1,000,000 + 333,333.33 = 1,333,333.33 shares of 4,000,000 -> entitled
  //   1,333,333.33 / 4,000,000 x $3M = $1,000,000 -> 333,333.33 shares at $3. Lead: $2M -> 666,666.67 shares.
  //   After A: 5,000,000 shares: Alice 20%, Bob 20%, Flo 20%, Bob's Seed pro-rata 6.6667%, Seed lead 13.3333%,
  //   Bob's Series A pro-rata 6.6667%, Series A lead 13.3333%. Alice buys nothing in Series A.
  const round = { name: 'Seed', preMoney: 3_000_000, investment: 1_000_000 };
  const later = [{ name: 'Series A', preMoney: 12_000_000, investment: 3_000_000 }];
  const table = (bobId: string) => ({
    holders: [
      { id: 'h1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 0 },
      { id: bobId, name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100 },
      { id: 'f1', name: 'Flo', kind: 'founder' as const, shares: 1_000_000 },
    ],
    round,
    laterRounds: later,
  });

  it('a repeated holder id gives the same Series A stage as distinct ids: the pro-rata right stays with Bob', () => {
    const dup = computeRoundPath(table('h1'));
    const distinct = computeRoundPath(table('h2'));
    expect(dup.stages.map((s) => s.label)).toEqual(['Today', 'Seed', 'Series A']);
    const a = dup.stages[2]!;
    const b = distinct.stages[2]!;
    expect(a.totalShares).toBe(5_000_000);
    // Same holders, same ownership: only the renamed holder's id differs.
    expect(a.holders.map((h) => [h.name, h.pct])).toEqual(b.holders.map((h) => [h.name, h.pct]));
    expect(a.holders.map((h) => h.name)).toEqual([
      'Alice',
      'Bob',
      'Flo',
      'Bob (pro rata, Seed)',
      'New investors (Seed)',
      'Bob (pro rata, Series A)',
      'New investors (Series A)',
    ]);
    const pct = (name: string) => a.holders.find((h) => h.name === name)!.pct;
    expect(pct('Alice')).toBe(20);
    expect(pct('Bob')).toBe(20);
    expect(pct('Flo')).toBe(20);
    expect(pct('Bob (pro rata, Seed)')).toBeCloseTo(100 / 15, 9); // 333,333.33 / 5,000,000
    expect(pct('New investors (Seed)')).toBeCloseTo(200 / 15, 9);
    expect(pct('Bob (pro rata, Series A)')).toBeCloseTo(100 / 15, 9);
    expect(pct('New investors (Series A)')).toBeCloseTo(200 / 15, 9);
    // Alice bought nothing in Series A; Bob bought 333,333.33 shares there and his right continues.
    expect(a.holders.filter((h) => h.name.startsWith('Alice'))).toHaveLength(1);
    expect(a.holders.find((h) => h.name === 'Bob (pro rata, Series A)')?.shares).toBeCloseTo(1_000_000 / 3, 6);
    // Every id in the final table is distinct, and the renamed holder keeps its id.
    const ids = dup.final.rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('holder:h1');
  });

  it('the exit after the later rounds pays the same people the same as with distinct ids', () => {
    const dup = computeRoundPath(table('h1'));
    const distinct = computeRoundPath(table('h2'));
    const exit = (p: ReturnType<typeof computeRoundPath>) => exitWaterfall(p.final, 30_000_000).payouts.map((x) => [x.name, Math.round(x.payout)]);
    expect(exit(dup)).toEqual(exit(distinct));
    // Every holder is common stock. Hand-checked at $30M on 5,000,000 shares ($6 a share): Alice, Bob and Flo
    // each hold 1,000,000 shares = $6M; Bob's Seed pro-rata row 333,333.33 shares = $2M; the Seed lead
    // 666,666.67 shares = $4M; Bob's Series A pro-rata row 333,333.33 = $2M; the Series A lead 666,666.67 = $4M.
    // The whole $30M is paid out, and nobody gets the other's shares.
    const payouts = Object.fromEntries(exit(dup));
    expect(payouts['Alice']).toBe(6_000_000);
    expect(payouts['Bob']).toBe(6_000_000);
    expect(payouts['Flo']).toBe(6_000_000);
    expect(payouts['Bob (pro rata, Seed)']).toBe(2_000_000);
    expect(payouts['New investors (Seed)']).toBe(4_000_000);
    expect(payouts['Bob (pro rata, Series A)']).toBe(2_000_000);
    expect(payouts['New investors (Series A)']).toBe(4_000_000);
    expect(exit(dup).reduce((s, [, v]) => s + (v as number), 0)).toBe(30_000_000);
  });

  it('a holder whose id is a reserved row id keeps its terms and pro-rata in later rounds (a saved workspace can hold one)', () => {
    // The store allows a holder id like "new-investors"; computeCapTable renames it "holder:new-investors".
    // Bob: 1,000,000 shares, preferred Seed 1x participating ($2M invested), 100% pro-rata; Flo 1,000,000 common.
    // Seed $3M pre on 2,000,000 shares -> $1.50 a share; Bob's claim 1,000,000 / 2,000,000 x $1M = $500,000 ->
    // 333,333.33 shares; after Seed 2,666,666.67 shares (Bob 37.5%, Flo 37.5%, Bob's Seed pro-rata 12.5%, lead
    // 12.5%). Series A $12M pre -> $4.50 a share; Bob's group holds 1,333,333.33 of 2,666,666.67 = 50% ->
    // entitled $1.5M -> 333,333.33 shares; after A 3,333,333.33 shares: Bob 30%, Flo 30%, four 10% rows.
    const input = (id: string) => ({
      holders: [
        {
          id,
          name: 'Bob',
          kind: 'investor' as const,
          shares: 1_000_000,
          preferred: { invested: 2_000_000, series: 'Seed', multiple: 1, participating: true },
          proRataPct: 100,
        },
        { id: 'f1', name: 'Flo', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 3_000_000, investment: 1_000_000 },
      laterRounds: later,
    });
    const path = computeRoundPath(input('new-investors'));
    const a = path.stages[2]!;
    // Bob's Series A pro-rata purchase is still there (it was lost when the lookup missed the renamed holder).
    expect(a.holders.map((h) => h.name)).toEqual([
      'Bob',
      'Flo',
      'Bob (pro rata, Seed)',
      'New investors (Seed)',
      'Bob (pro rata, Series A)',
      'New investors (Series A)',
    ]);
    const pct = (p: typeof path, name: string) => p.stages[2]!.holders.find((h) => h.name === name)!.pct;
    expect(pct(path, 'Bob')).toBeCloseTo(30, 9);
    expect(pct(path, 'Flo')).toBeCloseTo(30, 9);
    expect(pct(path, 'Bob (pro rata, Series A)')).toBeCloseTo(10, 9);
    // Same result as the same table with an ordinary id.
    const plain = computeRoundPath(input('bob'));
    expect(a.holders.map((h) => [h.name, h.pct])).toEqual(plain.stages[2]!.holders.map((h) => [h.name, h.pct]));
    // At $30M: Bob's 1x participating preference ($2M) + 30% of the $28M left = $10.4M; Flo 30% of $28M = $8.4M.
    const payouts = Object.fromEntries(exitWaterfall(path.final, 30_000_000).payouts.map((x) => [x.name, Math.round(x.payout)]));
    expect(payouts['Bob']).toBe(10_400_000);
    expect(payouts['Flo']).toBe(8_400_000);
    expect(payouts['Bob (pro rata, Series A)']).toBe(2_800_000);
  });
});
