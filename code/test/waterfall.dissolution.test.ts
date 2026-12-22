import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, exitWaterfall, type CapTableInput } from '../src/captable';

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
});
