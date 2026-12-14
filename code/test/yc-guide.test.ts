/**
 * The cap table engine against Y Combinator's own worked examples.
 *
 * Source: YC "Post-Money Safe User Guide" (SAFE User Guide PDF linked from
 * https://www.ycombinator.com/documents, downloaded 2026-12-15), Appendix II:
 *   Example 1, "post-money safes only";
 *   Example 2, "combination of pre-money and post-money safes".
 * The figures below are copied from the guide's tables. YC rounds as a closing does
 * (whole shares, a price truncated to 4 decimals, the option pool increase rounded up to
 * a round number of shares), and FounderKit keeps the math exact and rounds only on
 * screen (key_decisions/2026-12-11-cap-table-formulas.md, part 2). So shares are compared
 * to within 0.01%, prices to 4 decimals and ownership to 0.01 points.
 *
 * Both examples: founders 9,250,000; options outstanding 300,000 plus promised options
 * 350,000 (FounderKit has no "promised" category: they count as granted options, as the
 * post-money safe's Company Capitalization includes both); 100,000 options available; a $5M
 * Series A at $15M pre-money with a 10% post-closing available pool, whose pre-money covers
 * the pool and the safe shares.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, type CapTableInput, type Safe } from '../src/index';

const base = (safes: Safe[]): CapTableInput => ({
  holders: [{ name: 'Founders', kind: 'founder', shares: 9_250_000 }],
  optionsGranted: 650_000,
  optionPoolAvailable: 100_000,
  safes,
  round: { name: 'Series A', preMoney: 15_000_000, investment: 5_000_000, targetPoolPct: 10 },
});
const near = (actual: number, expected: number, relative = 1e-4): void => {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(relative);
};
const truncate4 = (v: number): number => Math.floor(v * 10_000) / 10_000;
const pct2 = (v: number): number => Math.round(v * 100) / 100;

describe("YC safe user guide, Appendix II, Example 1 (post-money safes only)", () => {
  const r = computeCapTable(
    base([
      { investor: 'Investor A', amount: 200_000, cap: 4_000_000, kind: 'post-money' },
      { investor: 'Investor B', amount: 800_000, cap: 8_000_000, kind: 'post-money' },
    ]),
  );
  const [a, b] = r.safeConversions;

  it('converts both safes at their caps into the guide\'s share counts (588,235 and 1,176,470)', () => {
    expect(a!.basis).toBe('cap');
    expect(b!.basis).toBe('cap');
    // "Company Capitalization = 10,000,000 / (100% - 15%) = 11,764,705"; a closing rounds down.
    expect(Math.floor(a!.shares)).toBe(588_235);
    expect(Math.floor(b!.shares)).toBe(1_176_470);
  });

  it('prices the Series A at $1.1144 with a pool increase of about 1,695,000 shares', () => {
    expect(truncate4(r.pricePerShare!)).toBe(1.1144);
    near(r.poolTopUp, 1_695_000, 5e-4); // YC rounds the increase up to 1,695,000.
    near(r.newInvestorShares, 4_486_719); // $5M at the rounded price.
  });

  it("matches the guide's post-closing fully diluted ownership", () => {
    const pct = (name: string) => pct2(r.rows.find((row) => row.name === name)!.pctAfter);
    expect(pct('Founders')).toBe(51.54);
    expect(pct('Investor A')).toBe(3.28);
    // Investor B: 9.06% after its 10% pro rata of the new money (2.50%).
    expect(pct2(r.rows.find((row) => row.name === 'Investor B')!.pctAfter + 2.5)).toBe(9.06);
    expect(pct2(r.rows.find((row) => row.kind === 'pool')!.pctAfter)).toBe(10);
    expect(pct2(r.rows.find((row) => row.kind === 'new-investor')!.pctAfter)).toBe(25);
  });
});

describe("YC safe user guide, Appendix II, Example 2 (a pre-money safe next to a post-money safe)", () => {
  const r = computeCapTable(
    base([
      { investor: 'Investor A', amount: 200_000, cap: 3_800_000, kind: 'pre-money' },
      { investor: 'Investor B', amount: 800_000, cap: 8_000_000, kind: 'post-money' },
    ]),
  );
  const [a, b] = r.safeConversions;

  it('prices the pre-money safe at cap / (pre-financing fully diluted + the pool increase), as the guide does', () => {
    // "Safe Price = $3,800,000 / (10,000,000 + 1,700,000) = $0.3248"; 615,763 shares at that rounded price.
    expect(a!.basis).toBe('cap');
    expect(truncate4(a!.price!)).toBe(0.3248);
    near(a!.shares, 615_763);
    // Leaving the pool increase out (the old FounderKit rule) would give 3.8M / 10M = $0.38 and 526,316 shares.
    expect(a!.shares).toBeGreaterThan(600_000);
  });

  it("counts the pre-money safe's shares in the post-money safe's Company Capitalization (1,179,529 shares)", () => {
    near(b!.shares, 1_179_529);
  });

  it("prices the Series A at $1.1115 and matches the guide's ownership", () => {
    expect(truncate4(r.pricePerShare!)).toBe(1.1115);
    near(r.poolTopUp, 1_700_000, 5e-4);
    const pct = (name: string) => r.rows.find((row) => row.name === name)!.pctAfter;
    // The guide prints 51.40% for 9,250,000 / 17,993,718 = 51.4068%; it truncates. FounderKit has 51.41% exactly rounded.
    expect(Math.abs(pct('Founders') - 51.40)).toBeLessThan(0.015);
    expect(pct2(pct('Investor A'))).toBe(3.42);
    expect(pct2(pct('Investor B') + 2.5)).toBe(9.06);
  });
});
