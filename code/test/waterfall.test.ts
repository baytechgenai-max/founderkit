import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, exitWaterfall, type CapTableInput } from '../src/captable';

/**
 * Hand-computed exit waterfalls. Every expected number below is worked out in the comment
 * next to it from the terms alone, not from the engine. The reference cases use only
 * `computeCapTable` and `exitPayouts`, so they also run against the 0.1 engine, which split
 * every exit pro rata: they fail there (checked 2026-12-15, see the log of that day), because
 * in a small exit preferred holders take their preference first.
 *
 * Sources for the rules: docs/ACCURACY.md, "Exit waterfall".
 */

const pay = (input: CapTableInput, exit: number): Record<string, number> =>
  Object.fromEntries(exitPayouts(computeCapTable(input), exit).map((p) => [p.name, p.payout]));

/** Every payout to the cent. */
function expectPayouts(input: CapTableInput, exit: number, expected: Record<string, number>): void {
  const got = pay(input, exit);
  expect(Object.keys(got).sort(), `exit ${exit}`).toEqual(Object.keys(expected).sort());
  for (const [name, value] of Object.entries(expected)) {
    expect(Math.abs(got[name]! - value), `${name} at exit ${exit}: got ${got[name]}, expected ${value}`).toBeLessThan(0.01);
  }
}

describe('one series, 1x non-participating (the standard terms)', () => {
  // Founders 8,000,000 common, 1,000,000 options granted. Series A: $3M at $9M pre-money:
  // price $9M / 9,000,000 = $1.00, 3,000,000 new shares, 12,000,000 in total (A owns 25%).
  // A's preference: 1 x $3M. It converts when 25% of the exit beats $3M: above a $12M exit.
  const input: CapTableInput = {
    holders: [{ name: 'Founders', kind: 'founder', shares: 8_000_000 }],
    optionsGranted: 1_000_000,
    round: { name: 'Series A', investor: 'A', preMoney: 9_000_000, investment: 3_000_000 },
  };
  const A = 'A (Series A)';

  it('below the preference: the investor takes all of it, common gets nothing', () => {
    expectPayouts(input, 2_000_000, { Founders: 0, 'Options granted': 0, [A]: 2_000_000 });
    expectPayouts(input, 3_000_000, { Founders: 0, 'Options granted': 0, [A]: 3_000_000 });
  });

  it('between the preference and the breakpoint: preference first, common shares the rest', () => {
    // $6M: A takes $3M (25% as converted would be only $1.5M); $3M over 9,000,000 common shares.
    expectPayouts(input, 6_000_000, { Founders: 2_666_666.67, 'Options granted': 333_333.33, [A]: 3_000_000 });
  });

  it('at the breakpoint both choices pay the same', () => {
    // $12M: preference $3M = 25% x $12M; common gets $9M either way.
    expectPayouts(input, 12_000_000, { Founders: 8_000_000, 'Options granted': 1_000_000, [A]: 3_000_000 });
    const w = exitWaterfall(computeCapTable(input), 6_000_000);
    expect(w.series).toHaveLength(1);
    expect(w.series[0]!.breakpoint! / 12_000_000).toBeCloseTo(1, 6);
  });

  it('above the breakpoint: the investor converts and the exit splits pro rata', () => {
    // $20M: 8/12, 1/12 and 3/12 of it.
    expectPayouts(input, 20_000_000, { Founders: 13_333_333.33, 'Options granted': 1_666_666.67, [A]: 5_000_000 });
    const w = exitWaterfall(computeCapTable(input), 20_000_000);
    expect(w.payouts.map((p) => p.takes)).toEqual(['common', 'common', 'converted']);
  });
});

describe('two non-participating series with different prices', () => {
  // Founders 10,000,000 common. Seed preferred: 2,000,000 shares bought for $1M ($0.50 a share).
  // Series A: $8M at $24M pre-money on 12,000,000 shares: $2.00 a share, 4,000,000 new shares,
  // 16,000,000 in total. Preferences: Seed $1M, A $8M, $9M in all.
  const input = (seniorA = false): CapTableInput => ({
    holders: [
      { name: 'Founders', kind: 'founder', shares: 10_000_000 },
      { name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 1_000_000, series: 'Seed' } },
    ],
    round: { name: 'Series A', investor: 'A', preMoney: 24_000_000, investment: 8_000_000, ...(seniorA ? { liquidation: { seniority: 1 } } : {}) },
  });
  const A = 'A (Series A)';

  it('pari passu: a short exit is shared in proportion to the preferences', () => {
    // $5M < $9M: Seed 1/9, A 8/9.
    expectPayouts(input(), 5_000_000, { Founders: 0, 'Seed fund': 555_555.56, [A]: 4_444_444.44 });
  });

  it('neither converts while the common price is under both thresholds', () => {
    // $12M: prefs $9M, $3M over 10,000,000 common = $0.30 a share. Seed converting would get
    // ($12M - $8M) x 2/12 = $666,667 < $1M, so it keeps its preference.
    expectPayouts(input(), 12_000_000, { Founders: 3_000_000, 'Seed fund': 1_000_000, [A]: 8_000_000 });
  });

  it('the cheaper series converts first, and that does not make it worth converting back', () => {
    // Seed converts when ($E - $8M) / 12,000,000 >= $0.50: above $14M. At $20M: $12M over
    // 12,000,000 shares = $1.00 a share (still above Seed's $0.50). A converting would get
    // 4/16 x $20M = $5M < $8M, so A keeps its preference.
    expectPayouts(input(), 20_000_000, { Founders: 10_000_000, 'Seed fund': 2_000_000, [A]: 8_000_000 });
    const w = exitWaterfall(computeCapTable(input()), 20_000_000);
    const seed = w.series.find((s) => s.names.includes('Seed fund'))!;
    const a = w.series.find((s) => s.names.includes(A))!;
    expect([seed.converts, a.converts]).toEqual([true, false]);
    // A converts when $E / 16,000,000 >= $2.00: above $32M.
    expect(seed.breakpoint! / 14_000_000).toBeCloseTo(1, 6);
    expect(a.breakpoint! / 32_000_000).toBeCloseTo(1, 6);
  });

  it('above every breakpoint the exit splits pro rata', () => {
    // $40M over 16,000,000 shares = $2.50 a share.
    expectPayouts(input(), 40_000_000, { Founders: 25_000_000, 'Seed fund': 5_000_000, [A]: 10_000_000 });
  });

  it('stacked: the senior series is paid in full before the junior one gets anything', () => {
    // A senior (seniority 1): $5M all to A; $8.5M = A's $8M, then $0.5M to Seed.
    expectPayouts(input(true), 5_000_000, { Founders: 0, 'Seed fund': 0, [A]: 5_000_000 });
    expectPayouts(input(true), 8_500_000, { Founders: 0, 'Seed fund': 500_000, [A]: 8_000_000 });
    // Above the preferences seniority no longer matters: $20M is the same as pari passu.
    expectPayouts(input(true), 20_000_000, { Founders: 10_000_000, 'Seed fund': 2_000_000, [A]: 8_000_000 });
  });
});

describe('multiples and participation', () => {
  // Founders 9,000,000 common; Series A $3M for 3,000,000 shares at $1.00 (25% after).
  const round = (liquidation: NonNullable<CapTableInput['round']>['liquidation']): CapTableInput => ({
    holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    round: { name: 'Series A', investor: 'A', preMoney: 9_000_000, investment: 3_000_000, liquidation },
  });
  const A = 'A (Series A)';

  it('2x non-participating: $6M first, converts above $24M', () => {
    // $10M: A $6M (25% would be $2.5M), founders $4M. Converts when 25% x E > $6M: E > $24M.
    expectPayouts(round({ multiple: 2 }), 10_000_000, { Founders: 4_000_000, [A]: 6_000_000 });
    expectPayouts(round({ multiple: 2 }), 30_000_000, { Founders: 22_500_000, [A]: 7_500_000 });
    const w = exitWaterfall(computeCapTable(round({ multiple: 2 })), 10_000_000);
    expect(w.series[0]!.breakpoint! / 24_000_000).toBeCloseTo(1, 6);
  });

  it('1x participating, capped at 3x: preference plus a share, then the cap, then conversion', () => {
    const input = round({ participating: true, participationCap: 3 });
    // $7M: $3M preference + 25% of $4M = $4M; founders 75% of $4M = $3M.
    expectPayouts(input, 7_000_000, { Founders: 3_000_000, [A]: 4_000_000 });
    // The cap ($9M in total) binds when $3M + 25% x ($E - $3M) = $9M: E = $27M.
    // $30M: A $9M, founders $21M.
    expectPayouts(input, 30_000_000, { Founders: 21_000_000, [A]: 9_000_000 });
    // Converting pays 25% x E, more than the $9M cap above $36M. $40M: A $10M, founders $30M.
    expectPayouts(input, 40_000_000, { Founders: 30_000_000, [A]: 10_000_000 });
    const w = exitWaterfall(computeCapTable(input), 30_000_000);
    expect(w.series[0]!.breakpoint! / 36_000_000).toBeCloseTo(1, 6);
    expect(w.payouts.find((p) => p.name === A)!.takes).toBe('participating');
  });

  it('uncapped participating never converts', () => {
    // $40M: $3M + 25% of $37M = $12.25M; founders $27.75M.
    const input = round({ participating: true });
    expectPayouts(input, 40_000_000, { Founders: 27_750_000, [A]: 12_250_000 });
    expect(exitWaterfall(computeCapTable(input), 40_000_000).series[0]!.breakpoint).toBeNull();
  });

  it('no preference (multiple 0) is common in all but name', () => {
    expectPayouts(round({ multiple: 0 }), 2_000_000, { Founders: 1_500_000, [A]: 500_000 });
  });
});

describe('SAFEs that convert in the round get the round terms on their own purchase amount', () => {
  // Founders 9,000,000. Post-money SAFE: $1M at a $10M cap, so it owns 10% of the company
  // capitalization: 10,000,000 shares including its 1,000,000, a Safe Price of $1.00.
  // Series A: $5M at $20M pre-money on 10,000,000 shares: $2.00 a share, 2,500,000 new
  // shares, 12,500,000 in total. Preferences: SAFE $1M (1x its purchase amount, not its
  // $2M at the round price; YC post-money safe, "Safe Preferred Stock"), A $5M.
  const input: CapTableInput = {
    holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    safes: [{ investor: 'Angel', amount: 1_000_000, cap: 10_000_000 }],
    round: { name: 'Series A', investor: 'A', preMoney: 20_000_000, investment: 5_000_000 },
  };
  const A = 'A (Series A)';

  it('splits a short exit pari passu by preference', () => {
    // $4.5M of $6M: Angel 1/6, A 5/6.
    expectPayouts(input, 4_500_000, { Founders: 0, Angel: 750_000, [A]: 3_750_000 });
  });

  it('keeps both preferences while common is worth less than $1.00 a share', () => {
    // $10M: $6M of preferences, $4M to founders ($0.44 a share). The SAFE converting would get
    // ($10M - $5M) x 1/10 = $0.5M < $1M.
    expectPayouts(input, 10_000_000, { Founders: 4_000_000, Angel: 1_000_000, [A]: 5_000_000 });
  });

  it('converts the SAFE preferred above $15M and the Series A above $25M', () => {
    // $20M: Angel converts: ($20M - $5M) over 10,000,000 shares = $1.50 a share.
    expectPayouts(input, 20_000_000, { Founders: 13_500_000, Angel: 1_500_000, [A]: 5_000_000 });
    // $50M: everyone converts, $4.00 a share.
    expectPayouts(input, 50_000_000, { Founders: 36_000_000, Angel: 4_000_000, [A]: 10_000_000 });
    const w = exitWaterfall(computeCapTable(input), 10_000_000);
    const bp = Object.fromEntries(w.series.map((s) => [s.names[0], s.breakpoint]));
    expect(bp.Angel! / 15_000_000).toBeCloseTo(1, 6);
    expect(bp[A]! / 25_000_000).toBeCloseTo(1, 6);
  });

  it('a 2x round gives the SAFE preferred 2x too (YC user guide, version 1.2 change)', () => {
    const twice = { ...input, round: { ...input.round!, liquidation: { multiple: 2 } } };
    // $9M of $12M: Angel $2M of $12M = 1/6, A 5/6.
    expectPayouts(twice, 9_000_000, { Founders: 0, Angel: 1_500_000, [A]: 7_500_000 });
  });
});

describe("YC Post-Money Safe User Guide, Appendix II Example 1, questions 3 and 4 (a sale before a priced round)", () => {
  // Founders 9,250,000; options outstanding 300,000; options available 450,000. Investor A:
  // $200,000 post-money safe at a $4M cap; Investor B: $800,000 at an $8M cap. In a Liquidity
  // Event each takes the greater of its Purchase Amount or its Conversion Amount: shares =
  // Purchase Amount / (cap / Liquidity Capitalization), where the Liquidity Capitalization
  // leaves out the unissued pool: 9,550,000 / 85% = 11,235,293 when both convert.
  const input: CapTableInput = {
    holders: [{ name: 'Founders', kind: 'founder', shares: 9_250_000 }],
    optionsGranted: 300_000,
    optionPoolAvailable: 450_000,
    safes: [
      { investor: 'Investor A', amount: 200_000, cap: 4_000_000 },
      { investor: 'Investor B', amount: 800_000, cap: 8_000_000 },
    ],
  };

  it('question 3, a $10M sale: both safes convert (YC: $500,026 and $1,000,053 at a $0.8901 share price)', () => {
    const w = exitWaterfall(computeCapTable(input), 10_000_000);
    const a = w.payouts.find((p) => p.name === 'Investor A')!;
    const b = w.payouts.find((p) => p.name === 'Investor B')!;
    expect([a.takes, b.takes]).toEqual(['converted', 'converted']);
    // YC multiplies 561,764 and 1,123,529 shares by a price rounded to 4 decimals; unrounded, A
    // owns exactly 5% and B 10% of the Liquidity Capitalization. The difference is under
    // shares x $0.00005 (28 and 56 dollars).
    expect(Math.abs(a.payout - 500_026)).toBeLessThan(28);
    expect(Math.abs(b.payout - 1_000_053)).toBeLessThan(56);
    expect(a.payout).toBeCloseTo(500_000, 4);
    expect(b.payout).toBeCloseTo(1_000_000, 4);
    expect(Math.floor((a.payout / 10_000_000) * (9_550_000 / 0.85))).toBe(561_764);
    expect(Math.floor((b.payout / 10_000_000) * (9_550_000 / 0.85))).toBe(1_123_529);
    expect(w.commonPricePerShare).toBeCloseTo(0.8901, 4);
  });

  it('question 4, a $3M sale: neither converts; they take $200,000 and $800,000 and the $2M left is shared', () => {
    // $2M over the 9,550,000 founder and option shares.
    expectPayouts(input, 3_000_000, {
      Founders: (2_000_000 * 9_250_000) / 9_550_000,
      'Options granted': (2_000_000 * 300_000) / 9_550_000,
      'Investor A': 200_000,
      'Investor B': 800_000,
    });
  });

  it('the Liquidity Capitalization makes common step down when a second safe starts converting', () => {
    // Investor A converts alone above $4.8M: 5% of ($E - B's $800,000) >= $200,000. B converts
    // above $8M: 10% x $E >= $800,000. Just below $8M, A owns 5% of a capitalization without B:
    // A 5% x $7.2M = $360,000, common 95% x $7.2M = $6.84M. Just above, A and B own 5% and 10% of
    // a capitalization with B: A $400,000, B $800,000, common 85% x $8M = $6.8M. B is indifferent;
    // A gains 5% of B's $800,000 and common loses it. The safe's definitions say so; FounderKit
    // shows it rather than smoothing it.
    const r = computeCapTable(input);
    // $8 either side of $8M (B is indifferent at $8M itself).
    const below = exitWaterfall(r, 8_000_000 * (1 - 1e-6));
    const above = exitWaterfall(r, 8_000_000 * (1 + 1e-6));
    const at = (w: typeof below, name: string) => w.payouts.find((p) => p.name === name)!.payout;
    const common = (w: typeof below) => at(w, 'Founders') + at(w, 'Options granted');
    const near = (v: number, want: number) => expect(Math.abs(v - want), `${v} vs ${want}`).toBeLessThan(10);
    near(common(below), 6_840_000);
    near(common(above), 6_800_000);
    near(at(below, 'Investor A'), 360_000);
    near(at(above, 'Investor A'), 400_000);
    near(at(below, 'Investor B'), 800_000);
    near(at(above, 'Investor B'), 800_000);
    const bp = Object.fromEntries(below.series.map((s) => [s.names[0], s.breakpoint]));
    expect(bp['Investor A']! / 4_800_000).toBeCloseTo(1, 6);
    expect(bp['Investor B']! / 8_000_000).toBeCloseTo(1, 6);
  });

  it('an uncapped SAFE takes its Purchase Amount back before a priced round', () => {
    const uncapped: CapTableInput = { holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], safes: [{ investor: 'MFN', amount: 250_000 }] };
    expectPayouts(uncapped, 1_000_000, { Founders: 750_000, MFN: 250_000 });
    expectPayouts(uncapped, 100_000, { Founders: 0, MFN: 100_000 });
  });
});

describe('the 0.1 pro-rata split', () => {
  /** The exit split FounderKit 0.1 shipped (code/src/captable.ts before 2026-12-15). */
  const oldProRata = (input: CapTableInput, exit: number): Record<string, number> => {
    const r = computeCapTable(input);
    const paid = r.rows.filter((row) => row.kind !== 'pool' && row.sharesAfter > 0);
    const total = paid.reduce((a, row) => a + row.sharesAfter, 0);
    return Object.fromEntries(paid.map((row) => [row.name, (row.sharesAfter / total) * exit]));
  };
  const input: CapTableInput = {
    holders: [{ name: 'Founders', kind: 'founder', shares: 8_000_000 }],
    optionsGranted: 1_000_000,
    round: { name: 'Series A', investor: 'A', preMoney: 9_000_000, investment: 3_000_000 },
  };

  it('overstated common in a small exit: $4M to founders at a $6M sale, where the waterfall gives $2.67M', () => {
    expect(oldProRata(input, 6_000_000).Founders).toBeCloseTo(4_000_000, 2);
    expect(pay(input, 6_000_000).Founders).toBeCloseTo(2_666_666.67, 2);
  });

  it('agrees with the waterfall once every series converts', () => {
    const old = oldProRata(input, 20_000_000);
    const now = pay(input, 20_000_000);
    for (const name of Object.keys(old)) expect(now[name]).toBeCloseTo(old[name]!, 4);
  });
});
