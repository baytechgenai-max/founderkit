/**
 * Dilution path (`computeRoundPath`) against numbers worked out by hand and a closed-form reference.
 *
 * Nothing in the reference below imports the engine: a later round without SAFEs has a closed form.
 * With F = fully diluted shares before the round, U = unissued pool, t = target pool after the round,
 * k = post-money / pre-money, the pool increase solves  U + inc = t (F + inc) k, so
 *   inc = max(0, (t k F - U) / (1 - t k)),  price = pre / (F + inc),  new shares = investment / price,
 *   total after = (F + inc) k.
 * The first round (with SAFEs) comes from the existing closed-form reference (`fixtures/reference.ts`).
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, exitWaterfall, pathRows, type RoundPathInput } from '../src/index';
import { referenceCapTable } from './fixtures/reference';

/** A later round on a cap table of `F` fully diluted shares, `U` of them unissued pool. */
function refLaterRound(F: number, U: number, r: { preMoney: number; investment: number; targetPoolPct: number }) {
  const t = r.targetPoolPct / 100;
  const k = (r.preMoney + r.investment) / r.preMoney;
  const inc = Math.max(0, (t * k * F - U) / (1 - t * k));
  const price = r.preMoney / (F + inc);
  const newShares = r.investment / price;
  return { inc, price, newShares, total: (F + inc) * k, pool: U + inc };
}

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};
const cents = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThan(0.01);

// Worked by hand (see the numbers in each test):
// founders 8,000,000, options granted 1,000,000, unissued pool 1,000,000 (F = 10,000,000);
// Seed $2M at $8M pre with a 10% pool, then Series A $10M at $30M pre with a 15% pool.
const handInput: RoundPathInput = {
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionsGranted: 1_000_000,
  optionPoolAvailable: 1_000_000,
  safes: [],
  round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
  laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 10_000_000, targetPoolPct: 15 }],
};

describe('dilution path, worked by hand', () => {
  const path = computeRoundPath(handInput);

  it('has a stage for today, the Seed and the Series A', () => {
    expect(path.stages.map((s) => s.label)).toEqual(['Today', 'Seed', 'Series A']);
    expect(path.finalRoundName).toBe('Series A');
  });

  it('Seed: pool +285,714.29 (250,000 / 0.875), price $0.7778, founders 62.22%', () => {
    const seed = path.stages[1]!;
    close(seed.poolTopUp, 250_000 / 0.875);
    close(seed.pricePerShare!, 8_000_000 / (10_000_000 + 250_000 / 0.875));
    close(seed.totalShares, (10_000_000 + 250_000 / 0.875) * 1.25);
    close(seed.founderPct, (8_000_000 / ((10_000_000 + 250_000 / 0.875) * 1.25)) * 100);
    expect(seed.founderPct.toFixed(2)).toBe('62.22');
  });

  it('Series A: pool +1,607,142.86, price $2.0741, founders 41.48%, new investors 25%', () => {
    const a = path.stages[2]!;
    // F = 12,857,142.857, U = 1,285,714.286, t k F = 0.2 F = 2,571,428.571, inc = (2,571,428.571 - U) / 0.8.
    close(a.poolTopUp, 1_607_142.857142857, 1e-9);
    close(a.pricePerShare!, 30_000_000 / 14_464_285.714285714, 1e-9);
    close(a.totalShares, 19_285_714.285714285, 1e-9);
    expect(a.founderPct.toFixed(2)).toBe('41.48');
    const newInvestors = a.holders.find((h) => h.id === 'round-2')!;
    close(newInvestors.pct, 25, 1e-9); // $10M of a $40M post-money
    const seedFund = a.holders.find((h) => h.id === 'round-1')!;
    close(seedFund.shares, 2_000_000 / (8_000_000 / (10_000_000 + 250_000 / 0.875)));
    close(a.holders.find((h) => h.id === 'option-pool')!.pct, 15, 1e-9);
  });

  it('a sale after the Series A follows both preferences (hand-computed)', () => {
    // The last round's investors are `new-investors` in the final cap table (`round-2` in the stages).
    // Unissued pool after the A is 15% (2,892,857.14 shares) and is never paid.
    const at = (exit: number) => new Map(exitWaterfall(path.final, exit).payouts.map((p) => [p.id, p.payout]));
    // $10M: $12M of 1x preferences, pari passu, nobody gains by converting: 2/12 and 10/12 of the money.
    let p = at(10_000_000);
    cents(p.get('round-1')!, 10_000_000 / 6);
    cents(p.get('new-investors')!, (10_000_000 * 5) / 6);
    cents(p.get('f')!, 0);
    // $30M: the A keeps its $10M (as converted it would get 29.4%, $8.82M); the Seed converts and shares
    // the $20M left with common: 81,000,000 / 7 shares, founders 56/81 of it.
    p = at(30_000_000);
    cents(p.get('new-investors')!, 10_000_000);
    cents(p.get('f')!, (20_000_000 * 56) / 81);
    cents(p.get('options-granted')!, (20_000_000 * 7) / 81);
    // $100M: everyone converts; payable shares 114,750,000 / 7, founders 56 / 114.75 of the exit.
    p = at(100_000_000);
    cents(p.get('f')!, (100_000_000 * 56) / 114.75);
    cents(p.get('new-investors')!, 100_000_000 * ((4_821_428.571428571 * 7) / 114_750_000));
  });

  it('says the path in one line', () => {
    expect(path.insights[0]).toBe('Founders: 80% today → 62.2% after Seed → 41.5% after Series A.');
  });
});

describe('dilution path against the closed-form reference', () => {
  // A seeded generator: SAFEs in the first round, then one to four later rounds.
  let seed = 20261217;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;

  it('matches on 300 random paths, every stage, every holder', () => {
    let checked = 0;
    for (let n = 0; n < 300; n++) {
      const founders = Math.round(5e6 + rand() * 1e7);
      const granted = Math.round(rand() * 2e6);
      const pool = Math.round(rand() * 2e6);
      const F0 = founders + granted + pool;
      const safes = Array.from({ length: Math.floor(rand() * 3) }, (_, i) => ({
        id: `s${i}`,
        investor: `SAFE ${i}`,
        amount: Math.round(1e5 + rand() * 1e6),
        cap: Math.round(5e6 + rand() * 2e7),
        discountPct: 0,
        kind: 'post-money' as const,
      }));
      const r1 = { name: 'Seed', preMoney: Math.round(1e7 + rand() * 3e7), investment: Math.round(1e6 + rand() * 4e6), targetPoolPct: pick([0, 5, 10, 15]) };
      const later = Array.from({ length: 1 + Math.floor(rand() * 4) }, (_, i) => ({
        name: `Round ${i + 2}`,
        preMoney: Math.round((2 + i) * 2e7 * (0.5 + rand())),
        investment: Math.round((1 + i) * 5e6 * (0.5 + rand())),
        targetPoolPct: pick([0, 8, 10, 12, 15, 20]),
      }));
      const input: RoundPathInput = {
        holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: founders }],
        optionsGranted: granted,
        optionPoolAvailable: pool,
        safes,
        round: r1,
        laterRounds: later,
      };
      let path;
      try {
        path = computeRoundPath(input);
      } catch {
        continue; // terms that cannot be priced are refused, not compared
      }
      // Round 1 from the SAFE reference; the cap price is always the cheapest here only if it beats the
      // round price, so take the basis the engine reports and let the reference check it.
      const r1Engine = computeCapTable(input);
      const basis = r1Engine.safeConversions.map((c) => (c.basis === 'cap' ? 'cap' : 'discount')) as Array<'cap' | 'discount'>;
      if (r1Engine.safeConversions.some((c) => c.basis === 'round')) continue; // reference covers cap/discount only
      const ref1 = referenceCapTable(
        { fullyDilutedBefore: F0, poolAvailable: pool, safes: safes.map((s) => ({ investor: s.investor, amount: s.amount, cap: s.cap, discountPct: 0 })), round: r1 },
        basis,
      );
      // That reference assumes the pool needs topping up (it returns a negative top-up otherwise).
      if (ref1.poolTopUp < 0) continue;
      close(path.stages[1]!.totalShares, ref1.postFD, 1e-9);
      let F = ref1.postFD;
      let U = pool + ref1.poolTopUp;
      let founderPctRef = (founders / F) * 100;
      close(path.stages[1]!.founderPct, founderPctRef, 1e-9);
      later.forEach((r, i) => {
        const ref = refLaterRound(F, U, r);
        const stage = path.stages[i + 2]!;
        close(stage.poolTopUp, ref.inc, 1e-9);
        close(stage.pricePerShare!, ref.price, 1e-9);
        close(stage.totalShares, ref.total, 1e-9);
        close(stage.holders.find((h) => h.id === `round-${i + 2}`)!.shares, ref.newShares, 1e-9);
        founderPctRef = (founders / ref.total) * 100;
        close(stage.founderPct, founderPctRef, 1e-9);
        // Every stage's ownership adds up to 100%.
        close(stage.holders.reduce((a, h) => a + h.pct, 0), 100, 1e-9);
        F = ref.total;
        U = ref.pool;
        checked++;
      });
      // Exit after the last round: payouts add up to the exit, and earlier investors keep their own series.
      const w = exitWaterfall(path.final, 1e8);
      close(w.payouts.reduce((a, p) => a + p.payout, 0) + w.unallocated, 1e8, 1e-9);
    }
    expect(checked).toBeGreaterThan(300);
  });
});

describe('dilution path edges', () => {
  it('without a priced round it is just today, and later rounds are flagged, not applied', () => {
    const path = computeRoundPath({ ...handInput, round: null });
    expect(path.stages).toHaveLength(1);
    expect(path.warnings[0]).toMatch(/set the priced round first/);
  });

  it('without later rounds the final cap table is the priced round\'s, unchanged', () => {
    const one = computeRoundPath({ ...handInput, laterRounds: [] });
    expect(one.final).toEqual(computeCapTable({ ...handInput }));
  });

  it('a down round is said out loud', () => {
    const path = computeRoundPath({ ...handInput, laterRounds: [{ name: 'Bridge', preMoney: 5_000_000, investment: 1_000_000 }] });
    expect(path.warnings.some((w) => w.includes('down round'))).toBe(true);
  });

  it('a later round that cannot be priced is refused, naming the round', () => {
    expect(() => computeRoundPath({ ...handInput, laterRounds: [{ name: 'Huge pool', preMoney: 1_000_000, investment: 1_000_000, targetPoolPct: 50 }] })).toThrow(/^Huge pool: /);
  });

  it('SAFEs converting in the first round keep their own price as a series in later rounds', () => {
    const path = computeRoundPath({
      ...handInput,
      safes: [{ id: 's', investor: 'Angel', amount: 500_000, cap: 5_000_000, kind: 'post-money' }],
    });
    const angel = path.final.exit.find((c) => c.id === 's')!;
    const seedFund = path.final.exit.find((c) => c.id === 'round-1')!;
    expect(angel.invested).toBe(500_000);
    expect(angel.series).not.toBe(seedFund.series);
    // The angel's share is held through the Series A: 10% of the post-money SAFE capitalization at the Seed.
    const rows = pathRows(path);
    const angelRow = rows.find((r) => r.id === 's')!;
    expect(angelRow.pcts[0]).toBeNull();
    expect(angelRow.pcts[2]! / angelRow.pcts[1]!).toBeCloseTo(path.stages[1]!.totalShares / path.stages[2]!.totalShares, 12);
  });
});
