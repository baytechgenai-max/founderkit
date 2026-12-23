import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayoutFn, exitPayouts, exitWaterfall, type CapTableInput } from '../src/captable';
import { computeRoundPath } from '../src/rounds';

/**
 * Dissolution Event: the company shuts down and distributes what is left (2026-12-23).
 *
 * Source: Y Combinator post-money safe (Valuation Cap only, US) section 1(c) "Dissolution Event":
 * "the Investor will automatically be entitled (subject to the liquidation priority set forth in
 * Section 1(d) below) to receive a portion of Proceeds equal to the Cash-Out Amount" — and the
 * Cash-Out Amount is the Purchase Amount (section 1(b)). Section 1(d): junior to outstanding
 * indebtedness and convertible notes, on par with other Safes and Preferred Stock, senior to
 * common. User guide Q&A A.5: "If the company shuts down and goes out of business (a 'Dissolution
 * Event'), the safe holder is entitled to receive its Purchase Amount back."
 *
 * Every expected number below is worked out in the comment from the terms alone.
 */

const pay = (input: CapTableInput, exit: number, dissolution = true): Record<string, number> =>
  Object.fromEntries(exitPayouts(computeCapTable(input), exit, { dissolution }).map((p) => [p.name, p.payout]));

function expectPayouts(input: CapTableInput, exit: number, expected: Record<string, number>, dissolution = true): void {
  const got = pay(input, exit, dissolution);
  expect(Object.keys(got).sort(), `exit ${exit}`).toEqual(Object.keys(expected).sort());
  for (const [name, value] of Object.entries(expected)) {
    expect(Math.abs(got[name]! - value), `${name} at exit ${exit}: got ${got[name]}, expected ${value}`).toBeLessThan(0.01);
  }
}

/** YC Post-Money Safe User Guide, Appendix II Example 1 cap table (as in waterfall.test.ts). */
const ycExample1: CapTableInput = {
  holders: [{ name: 'Founders', kind: 'founder', shares: 9_250_000 }],
  optionsGranted: 300_000,
  optionPoolAvailable: 450_000,
  safes: [
    { investor: 'Investor A', amount: 200_000, cap: 4_000_000 },
    { investor: 'Investor B', amount: 800_000, cap: 8_000_000 },
  ],
};

describe('a SAFE in a Dissolution Event gets its Purchase Amount back, never converting', () => {
  it('YC Example 1 at a $10M dissolution: $200,000 and $800,000, not the $500,000 and $1,000,000 a sale pays', () => {
    // A sale at $10M (the existing test): both SAFEs convert, $500,000 and $1,000,000. In a
    // dissolution each takes its Purchase Amount only: $200,000 + $800,000 = $1,000,000; the
    // $9,000,000 left is shared by the 9,250,000 founder and 300,000 option shares.
    expectPayouts(ycExample1, 10_000_000, {
      Founders: (9_000_000 * 9_250_000) / 9_550_000, // 8,717,277.49
      'Options granted': (9_000_000 * 300_000) / 9_550_000, // 282,722.51
      'Investor A': 200_000,
      'Investor B': 800_000,
    });
    const w = exitWaterfall(computeCapTable(ycExample1), 10_000_000, { dissolution: true });
    expect(w.dissolution).toBe(true);
    const a = w.payouts.find((p) => p.name === 'Investor A')!;
    const b = w.payouts.find((p) => p.name === 'Investor B')!;
    expect([a.takes, b.takes]).toEqual(['preference', 'preference']);
    expect(a.payout).toBeCloseTo(200_000, 6);
    expect(b.payout).toBeCloseTo(800_000, 6);
    expect(w.payouts.find((p) => p.name === 'Founders')!.payout).toBeCloseTo(8_717_277.49, 2);
    expect(w.payouts.find((p) => p.name === 'Options granted')!.payout).toBeCloseTo(282_722.51, 2);
    // The SAFEs never convert in a dissolution: no breakpoint, and the series does not convert.
    expect(w.series.map((s) => [s.converts, s.breakpoint])).toEqual([[false, null], [false, null]]);
    // The same exit as a sale still converts both (unchanged).
    expect(pay(ycExample1, 10_000_000, false)['Investor A']).toBeCloseTo(500_000, 4);
  });

  it('pro rata when the proceeds do not cover the Purchase Amounts: $500,000 pays $100,000 and $400,000', () => {
    // $500,000 < $200,000 + $800,000: 1/5 and 4/5; common gets nothing.
    expectPayouts(ycExample1, 500_000, { Founders: 0, 'Options granted': 0, 'Investor A': 100_000, 'Investor B': 400_000 });
  });

  it('below the caps a sale and a dissolution pay the same: $3M pays $200,000, $800,000 and $2M to common', () => {
    const expected = { Founders: (2_000_000 * 9_250_000) / 9_550_000, 'Options granted': (2_000_000 * 300_000) / 9_550_000, 'Investor A': 200_000, 'Investor B': 800_000 };
    expectPayouts(ycExample1, 3_000_000, expected, true);
    expectPayouts(ycExample1, 3_000_000, expected, false);
  });

  it('nothing to distribute: $0 pays nobody', () => {
    expectPayouts(ycExample1, 0, { Founders: 0, 'Options granted': 0, 'Investor A': 0, 'Investor B': 0 });
  });
});

describe('a SAFE next to preferred stock and a convertible note before a priced round', () => {
  // Founders 8,000,000 common. Seed fund: 2,000,000 preferred shares bought for $2M (1x non-participating,
  // $1.00 a share; 20% of 10,000,000). SAFE: $1,000,000 post-money at a $10M cap (a 10% post-money stake).
  const input: CapTableInput = {
    holders: [
      { name: 'Founders', kind: 'founder', shares: 8_000_000 },
      { name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
    ],
    safes: [{ investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }],
  };

  it('$15M: the SAFE gets $1M back, the Seed converts on what is left ($2.8M) and founders get $11.2M', () => {
    // Preferences first: SAFE $1M + Seed $2M = $3M (pari passu, paid in full). Left $14M over the
    // 8M founder + 2M Seed shares if the Seed converts: Seed 2/10 x $14M = $2.8M (> its $2M
    // preference), Founders 8/10 x $14M = $11.2M. The SAFE never converts.
    expectPayouts(input, 15_000_000, { 'Founders': 11_200_000, 'Seed fund': 2_800_000, 'Safe holder': 1_000_000 });
    // A sale at $15M lets both convert: the Liquidity Capitalization is 8M common + 2M Seed
    // shares, over 1 - 10% = 11,111,111.11 shares, so the SAFE is 10% = $1.5M, the Seed 18% =
    // $2.7M and founders 72% = $10.8M. The SAFE gains $500,000 by converting there; in the
    // dissolution that $500,000 goes to the Seed (+$100,000) and the founders (+$400,000).
    expectPayouts(input, 15_000_000, { 'Founders': 10_800_000, 'Seed fund': 2_700_000, 'Safe holder': 1_500_000 }, false);
  });

  it('$4M: preferences paid in full, the Seed takes its $2M, founders get $1M', () => {
    // Seed as converted: 20% x $4M = $0.8M < $2M, so it keeps its preference. Left $1M to founders.
    expectPayouts(input, 4_000_000, { Founders: 1_000_000, 'Seed fund': 2_000_000, 'Safe holder': 1_000_000 });
  });

  it('$2.5M: pari passu, $1M + $2M preferences share the $2.5M in proportion (1/3 and 2/3)', () => {
    expectPayouts(input, 2_500_000, { Founders: 0, 'Seed fund': 1_666_666.67, 'Safe holder': 833_333.33 });
  });

  it('a participating Seed keeps its participation in a dissolution too', () => {
    // Seed 2M shares bought for $1M, 1x participating uncapped (preference $1M). $5M: SAFE $1M; Seed
    // $1M preference + 2/10 of the $3M left = $0.6M, $1.6M in all; founders 8/10 x $3M = $2.4M.
    const participating: CapTableInput = {
      holders: [
        { name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 1_000_000, series: 'Seed', participating: true } },
      ],
      safes: [{ investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }],
    };
    expectPayouts(participating, 5_000_000, { Founders: 2_400_000, 'Seed fund': 1_600_000, 'Safe holder': 1_000_000 });
  });
});

describe('debt first: a convertible note before a priced round is repaid its principal', () => {
  // Founders 9,000,000 common. SAFE $500,000 post-money at a $5M cap (a 10% post-money stake).
  // Note: $1,000,000 principal (no dates, so no interest). Before a round a note is debt, repaid
  // ahead of the SAFE (YC safe 1(d)(i)).
  const input: CapTableInput = {
    holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    safes: [{ investor: 'Safe holder', amount: 500_000, cap: 5_000_000 }],
    notes: [{ investor: 'Note holder', principal: 1_000_000 }],
  };

  it('$8M: note $1M, SAFE $500,000 back, founders $6.5M (a sale converts the SAFE: $700,000)', () => {
    // Dissolution: $8M - $1M debt = $7M; SAFE takes its $500,000; $6.5M to founders.
    // Sale: Liquidity Capitalization = 9M common shares (the debt is not counted); the SAFE's
    // Conversion Amount = 10% x ($8M - $1M) = $700,000 > $500,000, so it converts.
    expectPayouts(input, 8_000_000, { Founders: 6_500_000, 'Note holder': 1_000_000, 'Safe holder': 500_000 });
    expectPayouts(input, 8_000_000, { Founders: 6_300_000, 'Note holder': 1_000_000, 'Safe holder': 700_000 }, false);
  });

  it('$1.2M: the debt is paid in full and the SAFE gets the $200,000 left; founders nothing', () => {
    expectPayouts(input, 1_200_000, { Founders: 0, 'Note holder': 1_000_000, 'Safe holder': 200_000 });
  });

  it('$600K: the debt takes $600,000; neither the SAFE nor founders get anything', () => {
    expectPayouts(input, 600_000, { Founders: 0, 'Note holder': 600_000, 'Safe holder': 0 });
  });
});

describe('preferred stock and a dissolution after a priced round', () => {
  it('a 2x non-participating Seed takes its $2M preference below its conversion point and converts above it', () => {
    // Seed 2,000,000 shares bought for $1M, 2x: preference $2M. $5M: as converted 20% x $5M = $1M <
    // $2M, so $2M to Seed and $3M to founders. $20M: 20% x $20M = $4M > $2M, so $4M and $16M.
    const input: CapTableInput = {
      holders: [
        { name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 1_000_000, series: 'Seed', multiple: 2 } },
      ],
    };
    expectPayouts(input, 5_000_000, { Founders: 3_000_000, 'Seed fund': 2_000_000 });
    expectPayouts(input, 20_000_000, { Founders: 16_000_000, 'Seed fund': 4_000_000 });
    // The same as a sale: a charter's deemed liquidation is the same split.
    expectPayouts(input, 5_000_000, { Founders: 3_000_000, 'Seed fund': 2_000_000 }, false);
  });

  it('after a priced round the SAFEs are Safe Preferred Stock, so a dissolution is the same split as a sale', () => {
    // Founders 8,000,000; SAFE $500,000 post-money at an $8M cap: 6.25% of the post-money
    // capitalization = 533,333.33 shares (8M / 0.9375 = 8,533,333.33 before the round). Series A
    // $5M at $20M pre: price $20M / 8,533,333.33 = $2.34375, 2,133,333.33 shares; total
    // 10,666,666.67 (founders 75%, A 20%, SAFE 5%). Preferences: A $5M + Safe Preferred $500,000.
    const input: CapTableInput = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      safes: [{ investor: 'Safe holder', amount: 500_000, cap: 8_000_000 }],
      round: { name: 'Series A', investor: 'A fund', preMoney: 20_000_000, investment: 5_000_000 },
    };
    const r = computeCapTable(input);
    for (const exit of [2_000_000, 10_000_000, 40_000_000]) {
      const sale = exitWaterfall(r, exit).payouts.map((p) => [p.id, p.payout, p.takes]);
      const diss = exitWaterfall(r, exit, { dissolution: true }).payouts.map((p) => [p.id, p.payout, p.takes]);
      expect(diss).toEqual(sale);
    }
    // $10M: preferences $5.5M paid; the $4.5M left to founders.
    expectPayouts(input, 10_000_000, { Founders: 4_500_000, 'A fund (Series A)': 5_000_000, 'Safe holder': 500_000 });
  });
});

describe('a discount-only SAFE in a dissolution', () => {
  it('gets its Purchase Amount back at any exit, with no discount conversion and no sale caveat', () => {
    // $500,000, 20% discount, no cap. A sale before a round shows its money back with a warning
    // (it can take up to $500,000 / 0.8 = $625,000); a dissolution pays the Purchase Amount by
    // the safe's own terms (section 1(c)).
    const input: CapTableInput = { holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], safes: [{ investor: 'Discount safe', amount: 500_000, discountPct: 20 }] };
    for (const exit of [600_000, 10_000_000, 50_000_000]) {
      const w = exitWaterfall(computeCapTable(input), exit, { dissolution: true });
      const s = w.payouts.find((p) => p.name === 'Discount safe')!;
      expect([s.payout, s.takes]).toEqual([500_000, 'preference']);
      expect(w.payouts.find((p) => p.name === 'Founders')!.payout).toBeCloseTo(exit - 500_000, 6);
    }
    expect(exitWaterfall(computeCapTable(input), 10_000_000, { dissolution: true }).series[0]!.breakpoint).toBeNull();
  });
});

describe('exitPayouts and exitWaterfall options', () => {
  it('defaults to a sale, and carries the dissolution flag and the same totals', () => {
    const r = computeCapTable(ycExample1);
    expect(exitWaterfall(r, 10_000_000).dissolution).toBe(false);
    const d = exitWaterfall(r, 10_000_000, { dissolution: true, breakpoints: false });
    expect(d.dissolution).toBe(true);
    expect(d.payouts.reduce((a, p) => a + p.payout, 0)).toBeCloseTo(10_000_000, 6);
    expect(d.totalPreference).toBeCloseTo(1_000_000, 6);
    expect(d.unallocated).toBe(0);
    expect(exitPayouts(r, 10_000_000, { dissolution: true })).toEqual(d.payouts);
  });

  it('exitPayoutFn takes the dissolution option too: the payout curve matches the dissolution waterfall, not a sale', () => {
    // Round 27: the curve (the term-sheet comparison's payout function) had no dissolution mode. YC Example 1 at
    // $10M: a dissolution pays the SAFEs their $200,000 and $800,000 (and common the $9M left); a sale converts
    // them for $500,000 and $1,000,000. The curve is in the order of result.exit: Founders, Options granted,
    // Investor A, Investor B.
    const r = computeCapTable(ycExample1);
    const dissolutionCurve = exitPayoutFn(r, { dissolution: true });
    const saleCurve = exitPayoutFn(r);
    for (const exit of [0, 500_000, 1_000_000, 3_000_000, 10_000_000, 50_000_000]) {
      const d = exitWaterfall(r, exit, { dissolution: true, breakpoints: false }).payouts.map((p) => p.payout);
      const s = exitWaterfall(r, exit, { breakpoints: false }).payouts.map((p) => p.payout);
      expect(dissolutionCurve(exit).map((x) => Math.round(x * 1e6) / 1e6)).toEqual(d.map((x) => Math.round(x * 1e6) / 1e6));
      expect(saleCurve(exit).map((x) => Math.round(x * 1e6) / 1e6)).toEqual(s.map((x) => Math.round(x * 1e6) / 1e6));
    }
    // $10M: dissolution pays Investor A 200,000 and Investor B 800,000; a sale pays 500,000 and 1,000,000.
    const names = r.exit.map((c) => c.name);
    const at10 = dissolutionCurve(10_000_000);
    expect(at10[names.indexOf('Investor A')]).toBeCloseTo(200_000, 6);
    expect(at10[names.indexOf('Investor B')]).toBeCloseTo(800_000, 6);
    const sale10 = saleCurve(10_000_000);
    expect(sale10[names.indexOf('Investor A')]).toBeCloseTo(500_000, 4);
    expect(sale10[names.indexOf('Investor B')]).toBeCloseTo(1_000_000, 4);
    // The dissolution curve's payouts sum to the exit (the SAFEs never convert), and a sale's do too.
    expect(at10.reduce((a, b) => a + b, 0)).toBeCloseTo(10_000_000, 6);
  });
});

describe('a dissolution after a priced round, with pay-to-play and a secondary sale (round 22)', () => {
  // Founders 6,000,000 common. Seed 2,000,000 preferred bought for $2,000,000 (1x non-participating, $1 a
  // share). Series A: $2M at a $4M pre-money on the 8M shares ($0.50 a share): 4,000,000 shares to A fund.
  // Pay-to-play: Seed does not participate, so its 2,000,000 shares convert to common (no preference).
  // Founders sell 500,000 shares to Buyer at the round price. After: Founders 5.5M, Buyer 0.5M, Seed 2M
  // common, A fund 4M preferred (preference $2M); 12M shares.
  const input: CapTableInput = {
    holders: [
      { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
      { id: 'seed', name: 'Seed', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
    ],
    round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: [], convertTo: 'common' } },
    secondaries: [{ seller: 'f', shares: 500_000, atRoundPrice: true, buyer: { name: 'Buyer' } }],
  };

  it('the split equals a sale at every exit, with pay-to-play and the secondary sale applied', () => {
    // $3M: A fund takes its $2M preference; the $1M left is shared by the 8M common shares: Founders
    // 5.5/8 = $687,500, Buyer 0.5/8 = $62,500, Seed 2/8 = $250,000. $10M: A converts (4/12 x $10M = $3.33M >
    // $2M): Founders 5.5/12 = $4,583,333.33, Buyer $416,666.67, Seed $1,666,666.67, A fund $3,333,333.33.
    expectPayouts(input, 3_000_000, { Founders: 687_500, Buyer: 62_500, Seed: 250_000, 'A fund (Series A)': 2_000_000 });
    expectPayouts(input, 10_000_000, { Founders: 4_583_333.33, Buyer: 416_666.67, Seed: 1_666_666.67, 'A fund (Series A)': 3_333_333.33 });
    const r = computeCapTable(input);
    expect(r.payToPlay).toHaveLength(1);
    expect(r.secondarySales).toHaveLength(1);
    for (const exit of [0, 1_000_000, 3_000_000, 10_000_000, 100_000_000]) {
      expect(exitWaterfall(r, exit, { dissolution: true }).payouts.map((p) => [p.id, p.payout, p.takes])).toEqual(
        exitWaterfall(r, exit).payouts.map((p) => [p.id, p.payout, p.takes]),
      );
    }
  });

  it('a later round after it changes nothing: the dissolution equals the sale after Series B', () => {
    // Series B: $10M at $60M pre-money on the 12M shares after Series A ($5 a share): 2,000,000 shares; 14M
    // shares in all, preferences A $2M (4M shares) and B $10M (2M shares). $5M: the two preferences share 2:10
    // (A $833,333.33, B $4,166,666.67). $20M: B keeps its $10M preference (2/14 x $20M = $2.86M < $10M), A
    // converts (4/12 x $10M = $3.33M > $2M) and the $10M left is shared by 12M shares: Founders 5.5/12 =
    // $4,583,333.33, Seed 2/12 = $1,666,666.67, Buyer 0.5/12 = $416,666.67, A $3,333,333.33. $100M: both
    // convert: Founders 5.5/14 = $39,285,714.29.
    const withB: CapTableInput = { ...input, laterRounds: [{ name: 'Series B', investor: 'B fund', preMoney: 60_000_000, investment: 10_000_000 }] };
    const path = computeRoundPath(withB);
    const at = (exit: number) => Object.fromEntries(exitWaterfall(path.final, exit, { dissolution: true }).payouts.map((p) => [p.name, p.payout]));
    const p5 = at(5_000_000);
    expect(p5['A fund (Series A)']).toBeCloseTo(833_333.33, 2);
    expect(p5['B fund (Series B)']).toBeCloseTo(4_166_666.67, 2);
    expect(p5['Founders']).toBeCloseTo(0, 6);
    const p20 = at(20_000_000);
    expect(p20['Founders']).toBeCloseTo((5_500_000 / 12_000_000) * 10_000_000, 2);
    expect(p20['Buyer']).toBeCloseTo((500_000 / 12_000_000) * 10_000_000, 2);
    expect(p20['Seed']).toBeCloseTo((2_000_000 / 12_000_000) * 10_000_000, 2);
    expect(p20['A fund (Series A)']).toBeCloseTo((4_000_000 / 12_000_000) * 10_000_000, 2);
    expect(p20['B fund (Series B)']).toBeCloseTo(10_000_000, 2);
    const p100 = at(100_000_000);
    expect(p100['Founders']).toBeCloseTo((5_500_000 / 14_000_000) * 100_000_000, 2);
    expect(p100['B fund (Series B)']).toBeCloseTo((2_000_000 / 14_000_000) * 100_000_000, 2);
    for (const exit of [0, 5_000_000, 12_000_000, 20_000_000, 100_000_000]) {
      expect(exitWaterfall(path.final, exit, { dissolution: true }).payouts.map((p) => [p.id, p.payout, p.takes])).toEqual(
        exitWaterfall(path.final, exit).payouts.map((p) => [p.id, p.payout, p.takes]),
      );
    }
  });
});

describe('no SAFEs, and odd exits', () => {
  it('only notes: repaid their principal first, pro rata if short; founders get the rest', () => {
    const input: CapTableInput = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      notes: [{ investor: 'N1', principal: 250_000 }, { investor: 'N2', principal: 500_000 }],
    };
    // $600K < $750K: the notes share 1:2; $1M: debt paid, $250K to the founders (the same as a sale).
    expectPayouts(input, 600_000, { Founders: 0, N1: 200_000, N2: 400_000 });
    expectPayouts(input, 1_000_000, { Founders: 250_000, N1: 250_000, N2: 500_000 });
    expectPayouts(input, 1_000_000, { Founders: 250_000, N1: 250_000, N2: 500_000 }, false);
  });

  it('only common: the founders take what is left, the same as a sale', () => {
    const input: CapTableInput = { holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }] };
    expectPayouts(input, 1_000_000, { Founders: 1_000_000 });
    expectPayouts(input, 0, { Founders: 0 });
  });

  it('a negative, non-finite or very large exit: clamped to 0, or paid in full at $1e15', () => {
    const r = computeCapTable(ycExample1);
    for (const bad of [-1, -1e9, NaN, Infinity]) {
      const w = exitWaterfall(r, bad, { dissolution: true });
      expect(w.exitValue).toBe(0);
      expect(w.payouts.every((p) => p.payout === 0)).toBe(true);
    }
    // $1e15: the SAFEs still take their Purchase Amounts only ($200,000 and $800,000); the rest is shared by
    // the 9,250,000 founder and 300,000 option shares.
    const huge = exitWaterfall(r, 1e15, { dissolution: true });
    expect(huge.payouts.find((p) => p.name === 'Investor A')!.payout).toBeCloseTo(200_000, 6);
    expect(huge.payouts.find((p) => p.name === 'Investor B')!.payout).toBeCloseTo(800_000, 6);
    const left = 1e15 - 1_000_000;
    expect(huge.payouts.find((p) => p.name === 'Founders')!.payout).toBeCloseTo((left * 9_250_000) / 9_550_000, 2);
    expect(huge.payouts.find((p) => p.name === 'Options granted')!.payout).toBeCloseTo((left * 300_000) / 9_550_000, 2);
    expect(huge.payouts.reduce((a, p) => a + p.payout, 0)).toBeCloseTo(1e15, 2);
  });
});
