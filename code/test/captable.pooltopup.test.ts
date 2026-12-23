/**
 * Option pool top-up before a priced round (2026-12-23, round 30): `round.poolTopUp` as `{ shares }` (new
 * unallocated option shares created immediately before the round closes) or `{ percentOfPost }` (the pool after
 * the round is that percent of post-money fully diluted). The new pool shares are issued pre-money: existing
 * holders bear the dilution, the new investors' ownership and the price per share are unchanged. Hand-computed
 * below; the absent form leaves every number as it was.
 */
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  computeRoundPath,
  exitWaterfall,
  type CapTableInput,
  type PricedRound,
} from '../src/index';

const near = (a: number, b: number, tol = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

// Founder 6M common, Seed fund 2M preferred ($2M invested at $1.00, 1x non-participating), no pool yet.
// Series A: $3M at $12M pre-money.
const company = (round: PricedRound): CapTableInput => ({
  holders: [
    { id: 'founder', name: 'Founder', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
  ],
  optionPoolAvailable: 0,
  round,
});

const seriesA = (poolTopUp?: PricedRound['poolTopUp']): PricedRound => ({
  name: 'Series A',
  investor: 'A fund',
  preMoney: 12_000_000,
  investment: 3_000_000,
  ...(poolTopUp !== undefined ? { poolTopUp } : {}),
});

describe('pool top-up before a priced round: { shares }', () => {
  // Founder 6M + Seed 2M = 8M shares before. Top-up 1,000,000 shares -> pre-money fully diluted 9M.
  // Price = $12M / 9M = $4/3. New investor shares = $3M / (4/3) = 2.25M. Total after = 11.25M.
  // Founder 6 / 11.25 = 53.3333%; Seed 2 / 11.25 = 17.7778%; A fund 2.25 / 11.25 = 20%; pool 1 / 11.25 = 8.8889%.
  const r = computeCapTable(company(seriesA({ shares: 1_000_000 })));

  it('issues the fixed new pool shares pre-money: existing holders bear the dilution, the new investor keeps 20%', () => {
    near(r.pricePerShare!, 4 / 3);
    near(r.poolTopUp, 1_000_000);
    near(r.newInvestorShares, 2_250_000);
    near(r.totalBefore, 8_000_000);
    near(r.totalAfter, 11_250_000);
    expect(r.postMoney).toBe(15_000_000);
    // New investors' ownership is investment / (pre + investment) = 20%, with or without the top-up.
    near(r.rows.find((x) => x.id === 'new-investors')!.pctAfter, 20);
    near(r.rows.find((x) => x.id === 'founder')!.pctBefore, 75);
    near(r.rows.find((x) => x.id === 'founder')!.pctAfter, (6 / 11.25) * 100);
    near(r.rows.find((x) => x.id === 'seed')!.pctBefore, 25);
    near(r.rows.find((x) => x.id === 'seed')!.pctAfter, (2 / 11.25) * 100);
    near(r.founderPctAfter, (6 / 11.25) * 100);
    near(r.founderDilutionPct, (1 - 6 / 11.25 / 0.75) * 100);
  });

  it('shows the unissued option pool row: 0 before, 1,000,000 after, 8.8889% of post-round fully diluted', () => {
    const pool = r.rows.find((x) => x.kind === 'pool')!;
    expect(pool.id).toBe('option-pool');
    expect(pool.name).toBe('Option pool (unissued)');
    near(pool.sharesBefore, 0);
    near(pool.sharesAfter, 1_000_000);
    near(pool.pctBefore, 0);
    near(pool.pctAfter, (1 / 11.25) * 100);
    // Fully diluted ownership sums to 100%.
    near(r.rows.reduce((t, x) => t + x.pctAfter, 0), 100);
    expect(r.insights).toContain(
      'The option pool top-up adds 8.9% of dilution that lands on existing holders, not the new investor. The new pool shares total 1,000,000; the unissued option pool after the round is 1,000,000 shares (8.9% of the post-round fully diluted cap table, from 0 before).',
    );
  });

  it('adds to an existing unissued pool', () => {
    // 500,000 already unissued + 500,000 top-up: pre-money fully diluted 8M + 500k + 500k = 9M.
    const r2 = computeCapTable({ ...company(seriesA({ shares: 500_000 })), optionPoolAvailable: 500_000 });
    near(r2.poolTopUp, 500_000);
    near(r2.pricePerShare!, 4 / 3);
    near(r2.totalAfter, 11_250_000);
    const pool = r2.rows.find((x) => x.kind === 'pool')!;
    near(pool.sharesBefore, 500_000);
    near(pool.sharesAfter, 1_000_000);
    near(pool.pctBefore, (0.5 / 8.5) * 100);
    near(pool.pctAfter, (1 / 11.25) * 100);
  });

  it('in the exit waterfall the pool is the same unissued pool as before (not a payable class); payouts sum to the exit', () => {
    const w = exitWaterfall(r, 15_000_000);
    expect(w.payouts.some((p) => p.kind === 'pool')).toBe(false);
    expect(r.exit.some((c) => c.kind === 'pool')).toBe(false);
    // All three convert at $15M: as-converted shares 6M + 2M + 2.25M = 10.25M; p = 15M / 10.25M.
    const p = 15_000_000 / 10_250_000;
    near(w.commonPricePerShare, p);
    near(w.payouts.find((x) => x.id === 'founder')!.payout, 6_000_000 * p);
    near(w.payouts.find((x) => x.id === 'seed')!.payout, 2_000_000 * p);
    near(w.payouts.find((x) => x.id === 'new-investors')!.payout, 2_250_000 * p);
    near(w.payouts.reduce((t, x) => t + x.payout, 0), 15_000_000);
    // Same top-up through the older targetPoolPct gives the same exit split.
    const old = computeCapTable(company({ ...seriesA(), targetPoolPct: 8.888888888888889 }));
    near(exitWaterfall(old, 15_000_000).payouts.find((x) => x.id === 'founder')!.payout, 6_000_000 * p);
    // In a small $4M sale the preferences (Seed $2M, Series A $3M) are paid pari passu; the pool is not paid.
    const low = exitWaterfall(r, 4_000_000);
    near(low.payouts.find((x) => x.id === 'founder')!.payout, 0);
    near(low.payouts.find((x) => x.id === 'seed')!.payout, 1_600_000);
    near(low.payouts.find((x) => x.id === 'new-investors')!.payout, 2_400_000);
  });
});

describe('pool top-up before a priced round: { percentOfPost }', () => {
  // Founder 6M + Seed 2M = 8M before. Pool after = 10% of post-money fully diluted, price = $12M / preFD,
  // new shares = $3M / price = 0.25 preFD, so postFD = 1.25 preFD and the pool = 0.125 preFD.
  // preFD = 8M + pool = 8M + 0.125 preFD -> preFD = 8M / 0.875 = 9,142,857.142857; pool = 1,142,857.142857.
  // price = $12M / 9,142,857.142857 = $1.3125; new shares = 2,285,714.285714; postFD = 11,428,571.428571.
  // Founder 6 / 11.428571M = 52.5%; Seed 2 / 11.428571M = 17.5%; A fund 20%; pool 10%.
  const r = computeCapTable(company(seriesA({ percentOfPost: 10 })));

  it('sizes the new pool so the pool after the round is 10% of post-money fully diluted', () => {
    near(r.pricePerShare!, 1.3125);
    near(r.totalBefore, 8_000_000);
    near(r.poolTopUp, 1_142_857.142857);
    near(r.totalAfter, 11_428_571.428571);
    near(r.newInvestorShares, 2_285_714.285714);
    near(r.rows.find((x) => x.id === 'founder')!.pctAfter, 52.5);
    near(r.rows.find((x) => x.id === 'seed')!.pctAfter, 17.5);
    near(r.rows.find((x) => x.id === 'new-investors')!.pctAfter, 20);
    const pool = r.rows.find((x) => x.kind === 'pool')!;
    near(pool.sharesAfter, 1_142_857.142857);
    near(pool.pctAfter, 10);
    // The new investor's price and ownership are the round's: 20% for $3M at $12M pre.
    near(r.postMoney!, 15_000_000);
  });

  it('is the same rule as the older targetPoolPct', () => {
    const old = computeCapTable(company({ ...seriesA(), targetPoolPct: 10 }));
    near(old.poolTopUp, r.poolTopUp);
    near(old.pricePerShare!, r.pricePerShare!);
    near(old.totalAfter, r.totalAfter);
    near(old.rows.find((x) => x.kind === 'pool')!.pctAfter, 10);
  });

  it('counts an existing unissued pool toward the target: the top-up is only the shortfall', () => {
    const r2 = computeCapTable({ ...company(seriesA({ percentOfPost: 10 })), optionPoolAvailable: 500_000 });
    // Total pool after = 10% of postFD; pre-money shares 8M + pool -> preFD = 9,142,857.142857 as above.
    near(r2.poolTopUp, 642_857.142857);
    const pool = r2.rows.find((x) => x.kind === 'pool')!;
    near(pool.sharesBefore, 500_000);
    near(pool.sharesAfter, 1_142_857.142857);
    near(pool.pctAfter, 10);
    near(r2.totalAfter, 11_428_571.428571);
  });

  it('accepts the 50% cap and keeps the pool at the target', () => {
    const r3 = computeCapTable(company(seriesA({ percentOfPost: 50 })));
    near(r3.rows.find((x) => x.kind === 'pool')!.pctAfter, 50);
  });
});

describe('pool top-up absent or zero: every number unchanged', () => {
  // No top-up: 8M before, price $1.50, new shares 2M, total after 10M, Founder 60%, Seed 20%, A fund 20%.
  const plain = computeCapTable(company(seriesA()));
  it('without poolTopUp the round is the same as before the feature', () => {
    near(plain.poolTopUp, 0);
    near(plain.pricePerShare!, 1.5);
    near(plain.newInvestorShares, 2_000_000);
    near(plain.totalAfter, 10_000_000);
    near(plain.founderPctAfter, 60);
    expect(plain.rows.some((x) => x.kind === 'pool')).toBe(false);
    expect(plain.insights.some((i) => i.includes('option pool top-up'))).toBe(false);
  });

  it('{ shares: 0 } and { percentOfPost: 0 } change nothing', () => {
    for (const poolTopUp of [{ shares: 0 }, { percentOfPost: 0 }]) {
      const r = computeCapTable(company(seriesA(poolTopUp)));
      near(r.poolTopUp, 0);
      near(r.pricePerShare!, plain.pricePerShare!);
      near(r.totalAfter, plain.totalAfter);
      near(r.founderPctAfter, plain.founderPctAfter);
      expect(r.rows.some((x) => x.kind === 'pool')).toBe(false);
    }
  });
});

describe('pool top-up in later rounds and validation', () => {
  it('a later round can top up the pool with poolTopUp { shares }', () => {
    // After Series A (fixed 1M top-up): total 11.25M, pool 1M.
    // Series B: $6M at $24M pre with 500,000 more pool shares -> preFD = 11.25M + 0.5M = 11.75M.
    // price = 24M / 11.75M; new shares = 6M / price = 6M x 11.75 / 24 = 2,937,500; total = 14,687,500.
    const path = computeRoundPath({
      ...company(seriesA({ shares: 1_000_000 })),
      laterRounds: [{ name: 'Series B', investor: 'B fund', preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 500_000 } }],
    });
    expect(path.results.length).toBe(2);
    const b = path.results[1]!;
    near(b.poolTopUp, 500_000);
    near(b.totalBefore, 11_250_000);
    near(b.totalAfter, 14_687_500);
    near(b.pricePerShare!, 24_000_000 / 11_750_000);
    near(b.newInvestorShares, 2_937_500);
    near(b.rows.find((x) => x.kind === 'pool')!.sharesAfter, 1_500_000);
    near(b.rows.find((x) => x.kind === 'pool')!.pctAfter, (1.5 / 14.6875) * 100);
    near(path.stages[2]!.poolTopUp, 500_000);
  });

  const bad = (poolTopUp: unknown, extra: Partial<PricedRound> = {}): string => {
    try {
      computeCapTable(company({ ...seriesA(), poolTopUp: poolTopUp as PricedRound['poolTopUp'], ...extra }));
      return 'no error';
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  it('refuses negative shares, a negative percent, a percent above 50, both forms and neither', () => {
    expect(bad({ shares: -1 })).toMatch(/poolTopUp\.shares cannot be negative/);
    expect(bad({ percentOfPost: -0.1 })).toMatch(/poolTopUp\.percentOfPost cannot be negative/);
    expect(bad({ percentOfPost: 50.01 })).toMatch(/poolTopUp\.percentOfPost cannot be more than 50/);
    expect(bad({ shares: 100, percentOfPost: 10 })).toMatch(/give shares or percentOfPost, not both/);
    expect(bad({})).toMatch(/poolTopUp needs shares or percentOfPost/);
    expect(bad({ shares: '100' })).toMatch(/poolTopUp\.shares must be a number/);
    expect(bad({ percentOfPost: '10' })).toMatch(/poolTopUp\.percentOfPost must be a number/);
    expect(bad(42)).toMatch(/poolTopUp must be an object/);
  });

  it('refuses poolTopUp together with a non-zero targetPoolPct', () => {
    expect(bad({ shares: 100 }, { targetPoolPct: 10 })).toMatch(/either poolTopUp or targetPoolPct, not both/);
    expect(bad({ percentOfPost: 10 }, { targetPoolPct: 10 })).toMatch(/either poolTopUp or targetPoolPct, not both/);
    // targetPoolPct 0 is the same as absent.
    near(computeCapTable(company({ ...seriesA({ shares: 100 }), targetPoolPct: 0 })).poolTopUp, 100);
  });
});
