/**
 * Investor returns in the tool schema and the assistant's text (2026-12-24, round 35): exitPrices (1 to 20
 * positive finite numbers), the table of investor / invested / each exit price with the multiple in parentheses,
 * the founders-and-common row and the one-line best/worst summary. The numbers are the hand-computed ones of
 * code/test/investor-returns.test.ts on the bundled sample company and on a pre-round SAFE and note.
 */
import { describe, expect, it } from 'vitest';
import { exitScenarioReport, investorReturnsReport } from '../src/summaries';
import { sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, investorReturnsSchema } from '../src/tools/schemas';

const NOW = new Date('2026-12-11T12:00:00Z');
const sample = (): Workspace => sampleWorkspace(NOW);

const ws = (capTable: Workspace['capTable']): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0 },
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

describe('investor_returns in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(investorReturnsSchema.safeParse(args).error!.issues[0]);

  it('accepts 1 to 20 positive finite prices and an optional exit date', () => {
    expect(investorReturnsSchema.safeParse({ exitPrices: [5_000_000] }).success).toBe(true);
    expect(investorReturnsSchema.safeParse({ exitPrices: [2_000_000, 5_000_000, 20_000_000], exitDate: '2026-01-01' }).success).toBe(true);
    expect(investorReturnsSchema.safeParse({ exitPrices: new Array(20).fill(1_000_000) }).success).toBe(true);
  });

  it('refuses an empty list, more than 20, and zero, negative, non-finite or non-number prices, naming the field', () => {
    expect(bad({ exitPrices: [] })).toBe('exitPrices: Pass at least one exit price.');
    expect(bad({ exitPrices: new Array(21).fill(1_000_000) })).toBe('exitPrices: At most 20 exit prices can be compared at once.');
    expect(bad({ exitPrices: [0] })).toBe('exitPrices.0: An exit price must be more than 0');
    expect(bad({ exitPrices: [-5] })).toBe('exitPrices.0: An exit price must be more than 0');
    expect(bad({ exitPrices: [Number.NaN] })).toContain('exitPrices.0');
    expect(bad({ exitPrices: [Number.POSITIVE_INFINITY] })).toContain('exitPrices.0');
    expect(bad({ exitPrices: [1e15 + 1] })).toBe('exitPrices.0: An exit price must be at most 1e15');
    expect(bad({ exitPrices: [10_000_000, '5'] })).toBe('exitPrices.1: Invalid input: expected number, received string');
    expect(bad({})).toBe('exitPrices: Invalid input: expected array, received undefined');
    expect(bad({ exitPrices: 5_000_000 })).toBe('exitPrices: Invalid input: expected array, received number');
  });

  it('refuses a malformed or impossible exit date, naming the field', () => {
    expect(bad({ exitPrices: [5_000_000], exitDate: '2026-1-1' })).toBe('exitDate: Use YYYY-MM-DD');
    expect(bad({ exitPrices: [5_000_000], exitDate: '2026-02-30' })).toBe('exitDate: Not a calendar date');
    expect(bad({ exitPrices: [5_000_000], exitDate: '1969-12-31' })).toContain('exitDate: Use a date from 1970-01-01 to 2100-12-31');
    expect(bad({ exitPrices: [5_000_000], exitDate: '2101-01-01' })).toContain('exitDate: Use a date from 1970-01-01 to 2100-12-31');
    expect(bad({ exitPrices: [5_000_000], exitDate: 'soon' })).toBe('exitDate: Use YYYY-MM-DD');
  });

  it('refuses unknown fields, as every model-facing schema does', () => {
    const res = investorReturnsSchema.safeParse({ exitPrices: [5_000_000], prices: [1] });
    expect(res.success).toBe(false);
    expect(describeIssue(res.error!.issues[0])).toContain('Unknown field prices');
  });
});

describe('investor returns and exit scenarios at nonsense inputs', () => {
  it('caps the multiple of invested capital at over 1,000x instead of printing an exponent or 16 digits', () => {
    // A 1-unit SAFE at a 10M cap beside 8M founder shares, at a 10^15 exit: the multiple is ~10^8x.
    const tiny = ws({ holders: [{ id: 'f', name: 'Ada', kind: 'founder', shares: 8_000_000 }], safes: [{ investor: 'Angels', amount: 1, cap: 10_000_000 }] });
    const returns = investorReturnsReport(tiny, [1e15]);
    const text = returns.lines.join('\n');
    expect(text).toContain('over 1,000x');
    expect(text).not.toMatch(/e\+\d|\d{7,}/);
    expect(returns.investors[0]!.bestMultiple).toBeGreaterThan(1000); // the number itself is unchanged
    const scenarios = exitScenarioReport(tiny, [1e15]);
    expect(scenarios.lines.join('\n')).toContain('over 1,000x');
    expect(scenarios.lines.join('\n')).not.toMatch(/e\+\d|\d{7,}/);
  });
});

describe('the investor returns text on the sample company', () => {
  const report = investorReturnsReport(sample(), [5_000_000, 10_000_000, 25_000_000, 50_000_000]);
  const text = report.lines.join('\n');

  it('heads the table and gives each investor invested plus proceeds with the multiple at every exit price', () => {
    expect(report.lines[0]).toBe('Investor returns at 4 sale prices through the liquidation waterfall (USD; planning model, not legal advice):');
    // Hand-computed in code/test/investor-returns.test.ts: at $5M each takes 2/3 of its money (0.67x); at $10M
    // each takes its 1x preference; at $25M Lead 1x, Cedar 2.47x, Harbor 1.65x; at $50M all convert (Cedar 5.05x,
    // Harbor 3.37x, Lead 1.85x).
    expect(text).toContain('Investor');
    expect(text).toMatch(/ {2}Cedar Angels +\$500K +\$333K \(0\.67x\) +\$500K \(1x\) +\$1\.23M \(2\.47x\) +\$2\.53M \(5\.05x\)/);
    expect(text).toMatch(/ {2}Harbor Capital +\$1M +\$667K \(0\.67x\) +\$1M \(1x\) +\$1\.65M \(1\.65x\) +\$3\.37M \(3\.37x\)/);
    expect(text).toMatch(/ {2}Lead investor \(Series A\) +\$6M +\$4M \(0\.67x\) +\$6M \(1x\) +\$6M \(1x\) +\$11\.1M \(1\.85x\)/);
  });

  it('adds the founders-and-common row with no invested amount, and says what is summed there', () => {
    expect(text).toMatch(/ {2}Founders and common +– +\$0 +\$2\.5M +\$16\.1M +\$33M/);
    expect(text).toContain(
      "- Founders and common (Maya (CEO), Jonas (CTO), Advisors, Options granted): no invested amount and no multiple; common stock, founders, advisors, employees, option grants and any investor row with 0 invested are summed in this row.",
    );
    expect(text).toContain("- Multiples are proceeds / invested, rounded to 2 decimals; invested is the money put in (a note's principal, not its interest).");
    expect(text).not.toContain("Convertible notes' invested");
  });

  it('aligns every table line to the same width', () => {
    const table = report.lines.filter((l) => l.startsWith('  '));
    expect(table).toHaveLength(6); // header, separator, three investors and the common row
    expect(new Set(table.map((l) => l.length)).size).toBe(1);
  });

  it('ends with the one-line best and worst summary across the range', () => {
    expect(report.lines[report.lines.length - 1]).toBe('Summary: best 5.05x (Cedar Angels at $50M); worst 0.67x (3 investors at $5M).');
  });

  it('carries the structured returns: exitPrices, investors with proceeds, multiples, best and worst, and common', () => {
    expect(report.exitPrices).toEqual([5_000_000, 10_000_000, 25_000_000, 50_000_000]);
    expect(report.investors.map((i) => i.holder)).toEqual(['Cedar Angels', 'Harbor Capital', 'Lead investor (Series A)']);
    const cedar = report.investors[0]!;
    expect(cedar.kind).toBe('safe');
    expect(cedar.invested).toBe(500_000);
    expect(cedar.multiples).toEqual([0.67, 1, 2.47, 5.05]);
    expect(cedar.proceeds[2]).toBeCloseTo(1_233_824.93, 2);
    expect(cedar.proceeds[3]).toBeCloseTo(2_525_372.66, 2);
    expect(cedar).toMatchObject({ bestMultiple: 5.05, bestAt: 50_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
    expect(report.investors[1]).toMatchObject({ holder: 'Harbor Capital', invested: 1_000_000, multiples: [0.67, 1, 1.65, 3.37], bestAt: 50_000_000, worstAt: 5_000_000 });
    expect(report.investors[2]).toMatchObject({ holder: 'Lead investor (Series A)', kind: 'new-investor', invested: 6_000_000, multiples: [0.67, 1, 1, 1.85], bestMultiple: 1.85, bestAt: 50_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
    expect(report.common).toMatchObject({ label: 'Founders and common', holders: ['Maya (CEO)', 'Jonas (CTO)', 'Advisors', 'Options granted'] });
    expect(report.common.proceeds[1]).toBeCloseTo(2_500_000, 2);
    expect(report.common.proceeds[2]).toBeCloseTo(16_121_075.17, 2);
    expect(report.common.proceeds[3]).toBeCloseTo(32_996_352.68, 2);
  });
});

describe('the investor returns text on a pre-round SAFE and note', () => {
  // Alice 8M common; Northwind Angels $1M post-money SAFE at a $10M cap; Bridge Fund $500K note at 10% from
  // 2025-01-01; Carol 1M options at $0.10 with 48-month vesting and a 12-month cliff. Exit date 2026-01-01.
  const capTable: Workspace['capTable'] = {
    holders: [{ id: 'f', name: 'Alice', kind: 'founder', shares: 8_000_000 }],
    safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
    notes: [{ investor: 'Bridge Fund', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01' }],
    optionGrants: [{ id: 'g1', holder: 'Carol', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
  };
  const report = investorReturnsReport(ws(capTable), [2_000_000, 5_000_000, 20_000_000], { exitDate: '2026-01-01', asOf: '2026-12-23' });
  const text = report.lines.join('\n');

  it('tables the SAFE and note investors, the common total and the multiples', () => {
    expect(report.lines[0]).toBe('Investor returns at 3 sale prices through the liquidation waterfall (USD; planning model, not legal advice):');
    expect(text).toMatch(/ {2}Northwind Angels +\$1M +\$1M \(1x\) +\$1M \(1x\) +\$1\.95M \(1\.95x\)/);
    expect(text).toMatch(/ {2}Bridge Fund +\$500K +\$550K \(1\.1x\) +\$550K \(1\.1x\) +\$550K \(1\.1x\)/);
    expect(text).toMatch(/ {2}Founders and common +– +\$450K +\$3\.42M +\$17\.5M/);
    expect(report.investors.map((i) => i.holder)).toEqual(['Northwind Angels', 'Bridge Fund']);
    expect(report.common.holders).toEqual(['Alice', 'Carol (options)']);
    expect(report.lines[report.lines.length - 1]).toBe('Summary: best 1.95x (Northwind Angels at $20M); worst 1x (Northwind Angels at $2M).');
  });

  it('explains that notes are counted at their principal and interest is accrued only with an exit date', () => {
    expect(text).toContain("- Convertible notes' invested is their principal; proceeds include interest accrued to 2026-01-01.");
    const noDate = investorReturnsReport(ws(capTable), [2_000_000]).lines.join('\n');
    expect(noDate).toContain("- Convertible notes' invested is their principal; proceeds include interest accrued only when an exit date is given.");
    expect(noDate).toMatch(/ {2}Bridge Fund +\$500K +\$500K \(1x\)/);
  });

  it('puts the in-the-money option holder in the common total, not among the investors', () => {
    expect(text).not.toMatch(/Carol \(options\) +\$/);
    expect(text).toContain('Founders and common (Alice, Carol (options))');
  });
});

describe('the investor returns text: edge cases', () => {
  it('with no investor money: no investor rows, the whole exit goes to founders and common', () => {
    const report = investorReturnsReport(ws({ holders: [{ id: 'f', name: 'Alice', kind: 'founder', shares: 1_000_000 }] }), [5_000_000, 10_000_000]);
    const text = report.lines.join('\n');
    expect(report.investors).toEqual([]);
    expect(report.common).toEqual({ label: 'Founders and common', holders: ['Alice'], proceeds: [5_000_000, 10_000_000] });
    expect(text).toMatch(/ {2}Founders and common +– +\$5M +\$10M/);
    expect(report.lines[report.lines.length - 1]).toBe('Summary: no investor money in the cap table; founders and common take the whole exit.');
  });

  it('with zero-invested holders: they are in the common row and no multiple is NaN or Infinity', () => {
    const report = investorReturnsReport(
      ws({
        holders: [
          { id: 'a', name: 'Alice', kind: 'founder', shares: 8_000_000 },
          { id: 'b', name: 'Angel Common', kind: 'investor', shares: 1_000_000 },
          { id: 'c', name: 'Zero Preferred', kind: 'investor', shares: 500_000, preferred: { invested: 0, multiple: 1 } },
          { id: 'd', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000 } },
        ],
        optionGrants: [{ id: 'g', holder: 'Dave', shares: 100_000, strikePrice: 0 }],
      }),
      [3_000_000, 20_000_000],
    );
    const text = report.lines.join('\n');
    expect(report.investors.map((i) => i.holder)).toEqual(['Seed Fund']);
    expect(report.common.holders).toEqual(['Alice', 'Angel Common', 'Zero Preferred', 'Dave (options)']);
    expect(text).toMatch(/ {2}Seed Fund +\$1M +\$1M \(1x\) +\$1\.89M \(1\.89x\)/);
    expect(text).toMatch(/ {2}Founders and common +– +\$2M +\$18\.1M/);
    expect(report.lines[report.lines.length - 1]).toBe('Summary: best 1.89x (Seed Fund at $20M); worst 1x (Seed Fund at $3M).');
    expect(text).not.toMatch(/NaN|Infinity/);
  });

  it('with no common holders says so in the common row note', () => {
    const report = investorReturnsReport(
      ws({
        holders: [{ id: 's', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000 } }],
      }),
      [5_000_000],
    );
    const text = report.lines.join('\n');
    // The only holder is the preferred investor: at $5M it converts (100% x $5M = $5M > its $1M preference).
    expect(text).toMatch(/ {2}Founders and common +– +\$0/);
    expect(text).toContain('- Founders and common: no common stock or option holders.');
    expect(report.lines[report.lines.length - 1]).toBe('Summary: best 5x (Seed Fund at $5M); worst 5x (Seed Fund at $5M).');
  });

  it('with many common holders names the first 12 and counts the rest', () => {
    const holders = Array.from({ length: 14 }, (_, i) => ({ id: `h${i}`, name: `Holder ${String(i + 1).padStart(2, '0')}`, kind: 'founder' as const, shares: 100_000 }));
    const report = investorReturnsReport(ws({ holders }), [1_000_000]);
    expect(report.lines.join('\n')).toContain('Holder 01, Holder 02, Holder 03, Holder 04, Holder 05, Holder 06, Holder 07, Holder 08, Holder 09, Holder 10, Holder 11, Holder 12 and 2 more');
  });

  it('on an empty cap table says it cannot be computed rather than failing', () => {
    const report = investorReturnsReport(ws({ holders: [] }), [5_000_000]);
    expect(report.lines[0]).toContain('Investor returns: cannot be computed (');
    expect(report.investors).toEqual([]);
    expect(report.common).toEqual({ label: 'Founders and common', holders: [], proceeds: [] });
  });

  it('uses the currency of the workspace', () => {
    const eur = investorReturnsReport({ ...sample(), company: { ...sample().company, currency: 'EUR' } }, [10_000_000, 25_000_000]);
    const text = eur.lines.join('\n');
    expect(eur.lines[0]).toContain('(EUR; planning model, not legal advice)');
    expect(text).toContain('€');
    expect(text).toContain('€1.23M (2.47x)');
  });
});
