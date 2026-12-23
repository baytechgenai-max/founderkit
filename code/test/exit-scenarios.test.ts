/**
 * Exit scenarios (2026-12-23, round 30): proceeds per holder across several sale prices, each split by the exit
 * waterfall. Every number below is worked out by hand in the comment next to it from the terms alone.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitScenarios, MAX_EXIT_PRICES, type CapTableInput } from '../src/captable';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
const byName = (s: ReturnType<typeof exitScenarios>[number]) => new Map(s.holders.map((h) => [h.holder, h]));

/**
 * Founders 8,000,000 common (Alice). SAFE: Northwind Angels $1,000,000 post-money at a $10,000,000 cap (10% of the
 * Liquidity Capitalization: common 8,000,000 + the 250,000 vested option shares = 8,250,000; its shares are
 * 0.1 / 0.9 x 8,250,000 = 916,666.67, so 10% of the exit once it converts). Note: Bridge Fund $500,000 at 10% simple
 * from 2025-01-01, 365 days to the exit date 2026-01-01 = $50,000 interest, $550,000 of debt ahead of the SAFE and
 * the shares. Option grant: Carol, 1,000,000 at $0.10, granted 2025-01-01, 48-month monthly vesting with a 12-month
 * cliff: on 2026-01-01 (the exit date) 250,000 are vested and 750,000 unvested; only the vested 250,000 can be
 * paid a spread (the unvested part is not exercisable and is not paid).
 */
const input: CapTableInput = {
  holders: [{ name: 'Alice', kind: 'founder', shares: 8_000_000 }],
  safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
  notes: [{ investor: 'Bridge Fund', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01' }],
  optionGrants: [{ holder: 'Carol', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
  exitDate: '2026-01-01',
};

describe('exit scenarios: SAFE, note and a vesting option grant at three prices', () => {
  const r = computeCapTable(input);
  const [at2, at5, at20] = exitScenarios(r, [2_000_000, 5_000_000, 20_000_000]);

  it('reads the vesting as of the exit date: 250,000 vested, 750,000 unvested', () => {
    expect(r.optionsVested).toBe(250_000);
    expect(r.optionsUnvested).toBe(750_000);
    expect(r.vestingAsOf).toBe('2026-01-01');
  });

  it('$2M: the note takes its $550,000, the SAFE its $1M preference (10% would be $200,000), Alice the rest; the option is out of the money', () => {
    // 2,000,000 - 550,000 (note) - 1,000,000 (SAFE) = 450,000 for 8,000,000 common shares: $0.05625 a share, below
    // Carol's $0.10 strike, so she is paid nothing and is left out of the split.
    const h = byName(at2!);
    expect(at2!.exitPrice).toBe(2_000_000);
    near(at2!.total, 2_000_000, 'total');
    expect(at2!.strikeCash).toBe(0);
    expect(at2!.stable).toBe(true);
    near(h.get('Alice')!.proceeds, 450_000);
    expect(h.get('Alice')!.kind).toBe('founder');
    expect(h.get('Alice')!.invested).toBeUndefined();
    expect(h.get('Alice')!.multiple).toBeUndefined();
    near(h.get('Carol (options)')!.proceeds, 0);
    expect(h.get('Carol (options)')!.kind).toBe('options');
    // Out of the money: no strike is paid, so no invested capital and no multiple.
    expect(h.get('Carol (options)')!.invested).toBeUndefined();
    expect(h.get('Carol (options)')!.multiple).toBeUndefined();
    near(h.get('Northwind Angels')!.proceeds, 1_000_000);
    expect(h.get('Northwind Angels')!.kind).toBe('safe');
    expect(h.get('Northwind Angels')!.invested).toBe(1_000_000);
    near(h.get('Northwind Angels')!.multiple!, 1);
    near(h.get('Bridge Fund')!.proceeds, 550_000);
    expect(h.get('Bridge Fund')!.kind).toBe('note');
    expect(h.get('Bridge Fund')!.invested).toBe(500_000);
    near(h.get('Bridge Fund')!.multiple!, 1.1);
  });

  it('$5M: the SAFE keeps its preference, the option is in the money on 250,000 vested shares', () => {
    // 5,000,000 - 550,000 - 1,000,000 = 3,450,000 over 8,000,000 common + 250,000 option shares = 8,250,000:
    // p = 0.4181818 (> $0.10, so the option is in the money).
    // Alice 8,000,000 x p = 3,345,454.55; Carol 250,000 x (p - 0.10) = 79,545.45; strike cash 250,000 x 0.10 = 25,000.
    const h = byName(at5!);
    near(at5!.total, 4_975_000, 'total');
    near(at5!.strikeCash, 25_000, 'strike cash');
    near(at5!.total + at5!.strikeCash, 5_000_000, 'payouts + strike cash');
    near(h.get('Alice')!.proceeds, 3_345_454.55);
    near(h.get('Carol (options)')!.proceeds, 79_545.45);
    expect(h.get('Carol (options)')!.invested).toBe(25_000);
    near(h.get('Carol (options)')!.multiple!, 79_545.45 / 25_000); // 3.1818x: spread over the exercise cost
    near(h.get('Northwind Angels')!.proceeds, 1_000_000);
    near(h.get('Northwind Angels')!.multiple!, 1);
    near(h.get('Bridge Fund')!.proceeds, 550_000);
    near(h.get('Bridge Fund')!.multiple!, 1.1);
  });

  it('$20M: the SAFE converts for 10% ($1,945,000); Carol is paid on 250,000 vested shares, not the 750,000 unvested', () => {
    // 20,000,000 - 550,000 = 19,450,000. The SAFE converts to 10% of the Liquidity Capitalization: $1,945,000.
    // The rest 17,505,000 over 8,250,000 shares: p = 2.12181818.
    // Alice 16,974,545.45; Carol 250,000 x (2.12181818 - 0.10) = 505,454.55 (1,000,000 shares would pay 2,021,818.18);
    // strike cash 25,000.
    const h = byName(at20!);
    near(at20!.total, 19_975_000, 'total');
    near(at20!.strikeCash, 25_000, 'strike cash');
    near(at20!.total + at20!.strikeCash, 20_000_000, 'payouts + strike cash');
    near(h.get('Alice')!.proceeds, 16_974_545.45);
    near(h.get('Carol (options)')!.proceeds, 505_454.55);
    expect(h.get('Carol (options)')!.invested).toBe(25_000);
    near(h.get('Carol (options)')!.multiple!, 505_454.55 / 25_000); // 20.218x
    near(h.get('Northwind Angels')!.proceeds, 1_945_000);
    near(h.get('Northwind Angels')!.multiple!, 1.945);
    near(h.get('Bridge Fund')!.proceeds, 550_000);
    near(h.get('Bridge Fund')!.multiple!, 1.1);
  });

  it('without an exit date a pre-round note is repaid its principal only (no interest)', () => {
    const noDate = computeCapTable({ ...input, exitDate: undefined });
    const [s] = exitScenarios(noDate, [2_000_000]);
    const h = byName(s!);
    near(h.get('Bridge Fund')!.proceeds, 500_000);
    expect(h.get('Bridge Fund')!.invested).toBe(500_000);
    near(h.get('Bridge Fund')!.multiple!, 1);
    near(h.get('Alice')!.proceeds, 500_000); // 2,000,000 - 500,000 - 1,000,000
  });
});

describe('exit scenarios: a priced round with preferred stock and common', () => {
  // Founders 8,000,000 common, 1,000,000 options granted. Series A: $3M at $9M pre-money: $1.00 a share,
  // 3,000,000 new shares, 12,000,000 in all (A owns 25%); A's preference is $3M and it converts above $12M.
  const r = computeCapTable({
    holders: [{ name: 'Founders', kind: 'founder', shares: 8_000_000 }],
    optionsGranted: 1_000_000,
    round: { name: 'Series A', investor: 'A', preMoney: 9_000_000, investment: 3_000_000 },
  });
  const [at2, at6, at20] = exitScenarios(r, [2_000_000, 6_000_000, 20_000_000]);

  it('$2M: the preference takes it all', () => {
    const h = byName(at2!);
    near(h.get('A (Series A)')!.proceeds, 2_000_000);
    expect(h.get('A (Series A)')!.kind).toBe('new-investor');
    expect(h.get('A (Series A)')!.invested).toBe(3_000_000);
    near(h.get('A (Series A)')!.multiple!, 2 / 3);
    near(h.get('Founders')!.proceeds, 0);
    expect(h.get('Founders')!.multiple).toBeUndefined();
    near(h.get('Options granted')!.proceeds, 0);
    expect(h.get('Options granted')!.multiple).toBeUndefined();
    near(at2!.total, 2_000_000);
    expect(at2!.strikeCash).toBe(0);
  });

  it('$6M: A takes its $3M preference; the remaining $3M is split 8 : 1 over 9,000,000 shares', () => {
    const h = byName(at6!);
    near(h.get('A (Series A)')!.proceeds, 3_000_000);
    near(h.get('A (Series A)')!.multiple!, 1);
    near(h.get('Founders')!.proceeds, 2_666_666.67);
    near(h.get('Options granted')!.proceeds, 333_333.33);
    near(at6!.total, 6_000_000);
  });

  it('$20M: A converts and takes 25% ($5M); common takes 8/12 and 1/12', () => {
    const h = byName(at20!);
    near(h.get('A (Series A)')!.proceeds, 5_000_000);
    near(h.get('A (Series A)')!.multiple!, 5 / 3);
    near(h.get('Founders')!.proceeds, 13_333_333.33);
    near(h.get('Options granted')!.proceeds, 1_666_666.67);
    near(at20!.total, 20_000_000);
  });
});

describe('exit scenarios: several classes under one holder name', () => {
  it("adds up a holder's two option grants, with the strike costs", () => {
    // Alice 1,000,000 common. Carol: 100,000 at $0.10 and 200,000 at $0.20 (both fully vested). At $1M:
    // p = 1,000,000 / 1,300,000 = 0.76923077 (above both strikes, both in the money).
    // Alice 769,230.77; Carol 100,000 x 0.66923077 + 200,000 x 0.56923077 = 66,923.08 + 113,846.15 = 180,769.23;
    // strike cash 10,000 + 40,000 = 50,000; payouts + strike cash = 1,000,000.
    const r = computeCapTable({
      holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }],
      optionGrants: [
        { holder: 'Carol', shares: 100_000, strikePrice: 0.1 },
        { holder: 'Carol', shares: 200_000, strikePrice: 0.2 },
      ],
    });
    const [s] = exitScenarios(r, [1_000_000]);
    expect(s!.holders.map((h) => h.holder)).toEqual(['Alice', 'Carol (options)']);
    const h = byName(s!);
    near(h.get('Alice')!.proceeds, 769_230.77);
    near(h.get('Carol (options)')!.proceeds, 180_769.23);
    expect(h.get('Carol (options)')!.invested).toBe(50_000);
    near(h.get('Carol (options)')!.multiple!, 180_769.23 / 50_000); // 3.6154x
    near(s!.total, 950_000);
    near(s!.strikeCash, 50_000);
    near(s!.total + s!.strikeCash, 1_000_000);
  });
});

describe('exit scenarios: a dissolution passes through', () => {
  it('pays a pre-round SAFE its Purchase Amount only, however large the exit', () => {
    const r = computeCapTable({
      holders: [{ name: 'Alice', kind: 'founder', shares: 8_000_000 }],
      safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
    });
    const [sale] = exitScenarios(r, [20_000_000]);
    const [wind] = exitScenarios(r, [20_000_000], { dissolution: true });
    // A post-money SAFE for $1M at a $10M cap is 10% of the Liquidity Capitalization: $2,000,000 in a $20M sale.
    near(byName(sale!)!.get('Northwind Angels')!.proceeds, 2_000_000);
    near(byName(wind!)!.get('Northwind Angels')!.proceeds, 1_000_000);
    near(byName(wind!)!.get('Northwind Angels')!.multiple!, 1);
    near(byName(wind!)!.get('Alice')!.proceeds, 19_000_000);
    near(wind!.total, 20_000_000);
  });
});

describe('exit scenarios: validation', () => {
  const r = computeCapTable({
    holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }],
  });
  const run = (prices: unknown) => () => exitScenarios(r, prices as number[]);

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

  it('accepts 1 and 20 prices, repeats included, and keeps the order given', () => {
    expect(MAX_EXIT_PRICES).toBe(20);
    expect(exitScenarios(r, [1_000_000])).toHaveLength(1);
    const twenty = exitScenarios(r, new Array(20).fill(1_000_000));
    expect(twenty).toHaveLength(20);
    const ordered = exitScenarios(r, [3_000_000, 1_000_000, 2_000_000]);
    expect(ordered.map((s) => s.exitPrice)).toEqual([3_000_000, 1_000_000, 2_000_000]);
    near(ordered[0]!.total, 3_000_000);
    near(ordered[1]!.total, 1_000_000);
  });
});
