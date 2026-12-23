/**
 * Investor returns (2026-12-24, round 35): what each investor makes across several exit prices — money invested,
 * proceeds and the multiple of invested capital at each price, and the best and worst multiple. Every number is
 * worked out by hand in the comment next to it from the terms alone; proceeds come from `exitScenarios` (the exit
 * waterfall), so this has no split math of its own.
 */
import { describe, expect, it } from 'vitest';
import { COMMON_LABEL, computeCapTable, investorReturns, MAX_EXIT_PRICES, type CapTableInput } from '../src/captable';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
const byName = (r: ReturnType<typeof investorReturns>) => new Map(r.investors.map((i) => [i.holder, i]));

/**
 * The bundled sample company (data/sample-workspace.json):
 * - Maya (CEO) 4,500,000 and Jonas (CTO) 3,500,000 common; Advisors 100,000 common: issued 8,100,000.
 * - Options granted 600,000 and an unissued option pool of 400,000.
 * - Cedar Angels: $500,000 post-money SAFE at an $8,000,000 cap = 1/16 of the Company Capitalization.
 * - Harbor Capital: $1,000,000 post-money SAFE at a $12,000,000 cap (1/12) with a 20% discount.
 * - Series A: $6,000,000 at $24,000,000 pre-money, 10% post-money pool target.
 */
const sample: CapTableInput = {
  holders: [
    { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
    { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
    { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
  ],
  optionsGranted: 600_000,
  optionPoolAvailable: 400_000,
  safes: [
    { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
    { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
  ],
  round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
};

describe('investor returns on the sample company after its Series A', () => {
  // Pre-round shares: 8,100,000 + 600,000 options + 400,000 pool = 9,100,000. Both SAFEs convert at their caps
  // (the round prices above Harbor's discount price): C = 9,100,000 + C/16 + C/12 = 9,100,000 + 7C/48, so
  // C = 9,100,000 x 48/41 = 10,653,658.54; Cedar = C/16 = 665,853.66; Harbor = C/12 = 887,804.88.
  // Pool top-up T: pool after = 400,000 + T = 10% of post-money FD = 0.1 x 1.25 x (C + T), so
  // 0.875 T = 0.125 C - 400,000 = 931,707.32, T = 1,064,808.36. C + T = 11,718,466.90; price = 24M / that =
  // 2.04804948; new shares = 6M / price = 2,929,616.72; post-money FD = 14,648,083.62. Lead investor 20%,
  // Cedar 4.5457%, Harbor 6.0609%.
  const r = computeCapTable(sample);
  const prices = [5_000_000, 10_000_000, 25_000_000, 50_000_000];
  const ret = investorReturns(r, prices);
  const inv = byName(ret);

  it('lists the three investors in cap table order, with their kind and money invested', () => {
    expect(ret.exitPrices).toEqual(prices);
    expect(ret.investors.map((i) => i.holder)).toEqual(['Cedar Angels', 'Harbor Capital', 'Lead investor (Series A)']);
    expect(ret.investors.map((i) => i.kind)).toEqual(['safe', 'safe', 'new-investor']);
    expect(inv.get('Cedar Angels')!.invested).toBe(500_000);
    expect(inv.get('Harbor Capital')!.invested).toBe(1_000_000);
    expect(inv.get('Lead investor (Series A)')!.invested).toBe(6_000_000);
  });

  it('$5M: the $7.5M of preferences is not covered, so each investor gets 2/3 of its money (0.67x) and common gets nothing', () => {
    // 5,000,000 pro rata to the $7.5M preferences: Cedar 5M x 0.5/7.5 = 333,333.33; Harbor 666,666.67;
    // Lead 4,000,000. Multiples: 333,333.33 / 500,000 = 0.6667 -> 0.67; 666,666.67 / 1M = 0.67; 4M / 6M = 0.67.
    const c = inv.get('Cedar Angels')!;
    const h = inv.get('Harbor Capital')!;
    const l = inv.get('Lead investor (Series A)')!;
    near(c.proceeds[0]!, 333_333.33);
    near(h.proceeds[0]!, 666_666.67);
    near(l.proceeds[0]!, 4_000_000);
    expect([c.multiples[0], h.multiples[0], l.multiples[0]]).toEqual([0.67, 0.67, 0.67]);
    expect(ret.common.proceeds[0]).toBe(0);
  });

  it('$10M: each takes its 1x preference (converting would pay less), common gets the $2.5M left over 8.7M shares', () => {
    // As-converted: Cedar 4.5457% x 10M = 454,567 < 500,000; Harbor 6.0609% x 10M = 606,090 < 1M;
    // Lead 20% x 10M = 2M < 6M. All take the preference: 500,000 + 1,000,000 + 6,000,000 = 7,500,000 (1x each).
    // Remaining 2,500,000 over 4.5M + 3.5M + 0.1M + 0.6M = 8,700,000 common and option shares:
    // 0.28735632 a share: Maya 1,293,103.45; Jonas 1,005,747.13; Advisors 28,735.63; Options 172,413.79.
    const c = inv.get('Cedar Angels')!;
    const h = inv.get('Harbor Capital')!;
    const l = inv.get('Lead investor (Series A)')!;
    near(c.proceeds[1]!, 500_000);
    near(h.proceeds[1]!, 1_000_000);
    near(l.proceeds[1]!, 6_000_000);
    expect([c.multiples[1], h.multiples[1], l.multiples[1]]).toEqual([1, 1, 1]);
    near(ret.common.proceeds[1]!, 2_500_000);
  });

  it('$25M: Lead takes its $6M preference; the SAFEs convert on the $19M left (Cedar 2.47x, Harbor 1.65x)', () => {
    // Lead: 1x $6M vs 20% x 25M = $5M -> takes $6M (1x). The remaining $19M over common + options + both SAFEs
    // = 8,700,000 + 665,853.66 + 887,804.88 = 10,253,658.54 shares: 19M / 10,253,658.54 = 1.853000...
    // Cedar 665,853.66 x 1.853 = 1,233,824.93 (2.4676x -> 2.47x); Harbor 887,804.88 x 1.853 = 1,645,099.90
    // (1.6451x -> 1.65x); common 16,121,075.17.
    const c = inv.get('Cedar Angels')!;
    const h = inv.get('Harbor Capital')!;
    const l = inv.get('Lead investor (Series A)')!;
    near(c.proceeds[2]!, 1_233_824.93);
    near(h.proceeds[2]!, 1_645_099.9);
    near(l.proceeds[2]!, 6_000_000);
    expect([c.multiples[2], h.multiples[2], l.multiples[2]]).toEqual([2.47, 1.65, 1]);
    near(ret.common.proceeds[2]!, 16_121_075.17);
  });

  it('$50M: everyone converts; Lead 22.22% ($11.11M, 1.85x), Cedar 5.05x, Harbor 3.37x', () => {
    // Lead's as-converted 22.22% x 50M = 11.11M > 6M, so all convert: 8.7M + 665,853.66 + 887,804.88 +
    // 2,929,616.72 = 13,183,275.26 shares; 50M / 13,183,275.26 = 3.792687 a share. Lead 11,111,111.11 (1.8519x
    // -> 1.85x); Cedar 2,525,372.66 (5.0507x -> 5.05x); Harbor 3,367,163.55 (3.3672x -> 3.37x); common
    // 32,996,352.68.
    const c = inv.get('Cedar Angels')!;
    const h = inv.get('Harbor Capital')!;
    const l = inv.get('Lead investor (Series A)')!;
    near(c.proceeds[3]!, 2_525_372.66);
    near(h.proceeds[3]!, 3_367_163.55);
    near(l.proceeds[3]!, 11_111_111.11);
    expect([c.multiples[3], h.multiples[3], l.multiples[3]]).toEqual([5.05, 3.37, 1.85]);
    near(ret.common.proceeds[3]!, 32_996_352.68);
  });

  it('reports the best and worst multiple across the range with the exit price where each occurs', () => {
    expect(inv.get('Cedar Angels')).toMatchObject({ bestMultiple: 5.05, bestAt: 50_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
    expect(inv.get('Harbor Capital')).toMatchObject({ bestMultiple: 3.37, bestAt: 50_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
    expect(inv.get('Lead investor (Series A)')).toMatchObject({ bestMultiple: 1.85, bestAt: 50_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
  });

  it('sums founders, advisors and options into "Founders and common" with no invested amount', () => {
    expect(ret.common.label).toBe(COMMON_LABEL);
    expect(ret.common.label).toBe('Founders and common');
    expect(ret.common.holders).toEqual(['Maya (CEO)', 'Jonas (CTO)', 'Advisors', 'Options granted']);
    expect(ret.common.proceeds).toHaveLength(4);
    expect(ret.common).not.toHaveProperty('invested');
    expect(ret.common).not.toHaveProperty('multiples');
  });

  it('adds up: investors plus founders and common equal the exit price at every price', () => {
    for (let i = 0; i < prices.length; i++) {
      const total = ret.investors.reduce((a, x) => a + x.proceeds[i]!, 0) + ret.common.proceeds[i]!;
      near(total, prices[i]!, `total at ${prices[i]}`);
    }
  });

  it('keeps the order of the prices given and finds best/worst by exit price, not by position', () => {
    const out = investorReturns(r, [25_000_000, 5_000_000, 10_000_000]);
    const c = out.investors.find((i) => i.holder === 'Cedar Angels')!;
    expect(c.multiples).toEqual([2.47, 0.67, 1]);
    expect(c.proceeds.map((p) => Math.round(p))).toEqual([1_233_825, 333_333, 500_000]);
    expect([c.bestMultiple, c.bestAt, c.worstMultiple, c.worstAt]).toEqual([2.47, 25_000_000, 0.67, 5_000_000]);
  });

  it('with one price the best and worst are that price; on a tie the first price wins', () => {
    const one = byName(investorReturns(r, [25_000_000])).get('Cedar Angels')!;
    expect(one.proceeds).toHaveLength(1);
    expect([one.bestMultiple, one.bestAt, one.worstMultiple, one.worstAt]).toEqual([2.47, 25_000_000, 2.47, 25_000_000]);
    const flat = byName(investorReturns(r, [10_000_000, 25_000_000])).get('Lead investor (Series A)')!;
    expect(flat.multiples).toEqual([1, 1]);
    expect([flat.bestMultiple, flat.bestAt, flat.worstMultiple, flat.worstAt]).toEqual([1, 10_000_000, 1, 10_000_000]);
  });
});

describe('investor returns: SAFE, note and option grants before a priced round', () => {
  // Alice 8M common; Northwind Angels $1M post-money SAFE at a $10M cap; Bridge Fund $500K note at 10% simple
  // from 2025-01-01; Carol 1M options at $0.10, 48-month vesting with a 12-month cliff from 2025-01-01. Exit date
  // 2026-01-01: 250,000 vested / 750,000 unvested; note interest $50,000 (365 days).
  const input: CapTableInput = {
    holders: [{ name: 'Alice', kind: 'founder', shares: 8_000_000 }],
    safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
    notes: [{ investor: 'Bridge Fund', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01' }],
    optionGrants: [{ holder: 'Carol', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
    exitDate: '2026-01-01',
  };
  const r = computeCapTable(input);
  const ret = investorReturns(r, [2_000_000, 5_000_000, 20_000_000]);
  const inv = byName(ret);

  it('includes the SAFE holder and the note holder, with invested = Purchase Amount and note principal', () => {
    expect(ret.investors.map((i) => i.holder)).toEqual(['Northwind Angels', 'Bridge Fund']);
    expect(ret.investors.map((i) => i.kind)).toEqual(['safe', 'note']);
    expect(inv.get('Northwind Angels')!.invested).toBe(1_000_000);
    expect(inv.get('Bridge Fund')!.invested).toBe(500_000);
  });

  it('$2M: note $550,000 (1.1x), SAFE $1M (1x), common $450,000; $5M and $20M as in exit scenarios', () => {
    // $2M: note 500,000 + 50,000 interest = 550,000 (1.1x); SAFE 1,000,000 (1x); Alice 2,000,000 - 1,550,000 =
    // 450,000; Carol's option is out of the money ($0.05625 a share < $0.10).
    // $5M: note 550,000; SAFE 1,000,000; Alice 3,345,454.55 + Carol 79,545.45 = 3,425,000 common.
    // $20M: note 550,000; SAFE converts for 10% = 1,945,000 (1.95x); common 16,974,545.45 + 505,454.55 = 17,480,000.
    const safe = inv.get('Northwind Angels')!;
    const note = inv.get('Bridge Fund')!;
    near(safe.proceeds[0]!, 1_000_000);
    near(safe.proceeds[1]!, 1_000_000);
    near(safe.proceeds[2]!, 1_945_000);
    expect(safe.multiples).toEqual([1, 1, 1.95]);
    expect([safe.bestMultiple, safe.bestAt, safe.worstMultiple, safe.worstAt]).toEqual([1.95, 20_000_000, 1, 2_000_000]);
    near(note.proceeds[0]!, 550_000);
    near(note.proceeds[1]!, 550_000);
    near(note.proceeds[2]!, 550_000);
    expect(note.multiples).toEqual([1.1, 1.1, 1.1]);
    expect([note.bestMultiple, note.bestAt, note.worstMultiple, note.worstAt]).toEqual([1.1, 2_000_000, 1.1, 2_000_000]);
  });

  it('puts the option holder in "Founders and common" even when the options are in the money (a strike is not an investment)', () => {
    expect(ret.common.holders).toEqual(['Alice', 'Carol (options)']);
    near(ret.common.proceeds[0]!, 450_000);
    near(ret.common.proceeds[1]!, 3_425_000);
    near(ret.common.proceeds[2]!, 17_480_000);
    expect(ret.investors.some((i) => i.holder === 'Carol (options)')).toBe(false);
  });

  it('without an exit date a note is repaid its principal only (1x), not interest', () => {
    const noDate = investorReturns(computeCapTable({ ...input, exitDate: undefined }), [2_000_000]);
    const note = byName(noDate).get('Bridge Fund')!;
    near(note.proceeds[0]!, 500_000);
    expect(note.multiples).toEqual([1]);
    near(noDate.common.proceeds[0]!, 500_000); // 2M - 500K note - 1M SAFE
  });

  it('a dissolution passes through: a pre-round SAFE gets its Purchase Amount back (1x) at any price', () => {
    const wind = investorReturns(r, [20_000_000], { dissolution: true });
    const safe = byName(wind).get('Northwind Angels')!;
    near(safe.proceeds[0]!, 1_000_000);
    expect(safe.multiples).toEqual([1]);
    near(byName(wind).get('Bridge Fund')!.proceeds[0]!, 550_000);
    near(wind.common.proceeds[0]!, 18_425_000); // 20M - 1M SAFE - 550K note = 18.45M, less the $25K strike cash: Alice 17,890,909.09 + Carol 534,090.91
  });
});

describe('investor returns: zero-invested holders', () => {
  // Alice 8M common; Angel Common 1M shares held by an "investor" with no preferred stock (invested 0); Zero
  // Preferred 500K preferred with invested 0; Seed Fund 1M preferred invested $1,000,000 (1x, non-participating);
  // Dave 100,000 options at strike 0. Total 10,600,000 shares.
  const r = computeCapTable({
    holders: [
      { name: 'Alice', kind: 'founder', shares: 8_000_000 },
      { name: 'Angel Common', kind: 'investor', shares: 1_000_000 },
      { name: 'Zero Preferred', kind: 'investor', shares: 500_000, preferred: { invested: 0, multiple: 1 } },
      { name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000 } },
    ],
    optionGrants: [{ holder: 'Dave', shares: 100_000, strikePrice: 0 }],
  });
  const ret = investorReturns(r, [3_000_000, 20_000_000]);
  const inv = byName(ret);

  it('treats only the holder with money in as an investor; zero-invested rows go to "Founders and common"', () => {
    expect(ret.investors.map((i) => i.holder)).toEqual(['Seed Fund']);
    expect(ret.common.holders).toEqual(['Alice', 'Angel Common', 'Zero Preferred', 'Dave (options)']);
    expect(inv.get('Seed Fund')!.invested).toBe(1_000_000);
  });

  it('never divides by zero: every multiple is finite and common carries the zero-invested proceeds', () => {
    // $3M: Seed Fund takes its $1M preference; the $2M left over 9.6M common shares = 0.20833333 a share:
    // Alice 1,666,666.67; Angel Common 208,333.33; Zero Preferred 104,166.67; Dave 20,833.33; common 2,000,000.
    // $20M: Seed Fund converts (1/10.6 = 1,886,792.45, 1.8868x -> 1.89x); common 18,113,207.55.
    const seed = inv.get('Seed Fund')!;
    near(seed.proceeds[0]!, 1_000_000);
    near(seed.proceeds[1]!, 1_886_792.45);
    expect(seed.multiples).toEqual([1, 1.89]);
    expect([seed.bestMultiple, seed.bestAt, seed.worstMultiple, seed.worstAt]).toEqual([1.89, 20_000_000, 1, 3_000_000]);
    near(ret.common.proceeds[0]!, 2_000_000);
    near(ret.common.proceeds[1]!, 18_113_207.55);
    for (const i of ret.investors) {
      for (const m of i.multiples) expect(Number.isFinite(m)).toBe(true);
    }
    near(seed.proceeds[0]! + ret.common.proceeds[0]!, 3_000_000);
    near(seed.proceeds[1]! + ret.common.proceeds[1]!, 20_000_000);
  });

  it('counts anyone who put money in, whatever their holder kind (a founder holding preferred stock)', () => {
    const founderPref = computeCapTable({
      holders: [
        { name: 'Alice', kind: 'founder', shares: 8_000_000 },
        { name: 'Founder Preferred', kind: 'founder', shares: 1_000_000, preferred: { invested: 1_000_000 } },
      ],
    });
    const out = investorReturns(founderPref, [3_000_000, 20_000_000]);
    expect(out.investors.map((i) => i.holder)).toEqual(['Founder Preferred']);
    const fp = out.investors[0]!;
    // $3M: preference $1M, common $2M. $20M: converts (1/9 x 20M = 2,222,222.22, 2.22x), common 17,777,777.78.
    near(fp.proceeds[0]!, 1_000_000);
    near(fp.proceeds[1]!, 2_222_222.22);
    expect(fp.multiples).toEqual([1, 2.22]);
    expect(out.common.holders).toEqual(['Alice']);
    near(out.common.proceeds[1]!, 17_777_777.78);
  });

  it('a cap table with only founders has no investors and all proceeds in "Founders and common"', () => {
    const onlyCommon = investorReturns(computeCapTable({ holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }] }), [5_000_000, 10_000_000]);
    expect(onlyCommon.investors).toEqual([]);
    expect(onlyCommon.common).toEqual({ label: 'Founders and common', holders: ['Alice'], proceeds: [5_000_000, 10_000_000] });
  });
});

describe('investor returns: validation', () => {
  const r = computeCapTable({ holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }] });
  const run = (prices: unknown) => () => investorReturns(r, prices as number[]);

  it('refuses an empty list, more than 20 prices, and zero, negative, non-finite or non-number prices', () => {
    expect(run([])).toThrow('Pass at least one exit price');
    expect(run(undefined)).toThrow('Pass at least one exit price');
    expect(run(new Array(MAX_EXIT_PRICES + 1).fill(1_000_000))).toThrow('At most 20 exit prices can be compared at once (got 21)');
    expect(run([0])).toThrow('exitPrices[0] must be a positive number (more than 0 and finite); got 0');
    expect(run([-5])).toThrow('exitPrices[0] must be a positive number');
    expect(run([Number.NaN])).toThrow('exitPrices[0] must be a positive number');
    expect(run([Number.POSITIVE_INFINITY])).toThrow('exitPrices[0] must be a positive number');
    expect(run([10_000_000, '5'])).toThrow('exitPrices[1] must be a positive number (more than 0 and finite); got 5');
  });

  it('accepts 1 and 20 prices', () => {
    expect(investorReturns(r, [1_000_000]).exitPrices).toEqual([1_000_000]);
    const twenty = investorReturns(r, new Array(20).fill(1_000_000));
    expect(twenty.exitPrices).toHaveLength(20);
    expect(twenty.common.proceeds).toHaveLength(20);
  });
});
