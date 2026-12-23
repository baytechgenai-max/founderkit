/**
 * Exit scenarios in the tool schema and the assistant's text (2026-12-23, round 30): exitPrices (1 to 20 positive
 * finite numbers), the aligned table of exit prices by holder, the multiple of invested capital, and the notes on
 * option strikes, note debt and vesting. The numbers are the hand-computed ones of code/test/exit-scenarios.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { exitScenarioReport } from '../src/summaries';
import { describeIssue, exitPricesField, modelInput } from '../src/tools/schemas';
import type { Workspace } from '../src/store';

const ws = (capTable: Workspace['capTable']): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0 },
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

// Alice 8M common; Northwind Angels $1M SAFE at a $10M post-money cap; Bridge Fund $500K note at 10% from
// 2025-01-01; Carol 1M options at $0.10, 48-month vesting with a 12-month cliff from 2025-01-01.
const capTable: Workspace['capTable'] = {
  holders: [{ id: 'f', name: 'Alice', kind: 'founder', shares: 8_000_000 }],
  safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
  notes: [{ investor: 'Bridge Fund', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01' }],
  optionGrants: [{ id: 'g1', holder: 'Carol', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
};

describe('exitPrices in the tool schema', () => {
  const schema = modelInput({ exitPrices: exitPricesField });
  const bad = (prices: unknown) => describeIssue(schema.safeParse({ exitPrices: prices }).error!.issues[0]);

  it('accepts 1 to 20 positive finite prices', () => {
    expect(schema.safeParse({ exitPrices: [5_000_000] }).success).toBe(true);
    expect(schema.safeParse({ exitPrices: [2_000_000, 5_000_000, 20_000_000] }).success).toBe(true);
    expect(schema.safeParse({ exitPrices: new Array(20).fill(1_000_000) }).success).toBe(true);
  });

  it('refuses an empty list, more than 20, and zero, negative, non-finite or non-number prices, naming the field', () => {
    expect(bad([])).toBe('exitPrices: Pass at least one exit price.');
    expect(bad(new Array(21).fill(1_000_000))).toBe('exitPrices: At most 20 exit prices can be compared at once.');
    expect(bad([0])).toBe('exitPrices.0: An exit price must be more than 0');
    expect(bad([-5])).toBe('exitPrices.0: An exit price must be more than 0');
    expect(bad([Number.NaN])).toContain('exitPrices.0');
    expect(bad([Number.POSITIVE_INFINITY])).toContain('exitPrices.0');
    expect(bad([1e15 + 1])).toBe('exitPrices.0: An exit price must be at most 1e15');
    expect(bad([10_000_000, '5'])).toBe('exitPrices.1: Invalid input: expected number, received string');
    expect(bad(undefined)).toBe('exitPrices: Invalid input: expected array, received undefined');
    expect(bad(5_000_000)).toBe('exitPrices: Invalid input: expected array, received number');
  });

  it('refuses unknown fields, as every model-facing schema does', () => {
    const res = schema.safeParse({ exitPrices: [5_000_000], prices: [1] });
    expect(res.success).toBe(false);
    expect(describeIssue(res.error!.issues[0])).toContain('Unknown field prices');
  });
});

describe('the exit scenarios text', () => {
  const report = exitScenarioReport(ws(capTable), [2_000_000, 5_000_000, 20_000_000], { exitDate: '2026-01-01', asOf: '2026-12-23' });
  const text = report.lines.join('\n');

  it('heads the table and gives the hand-computed proceeds by exit price and holder', () => {
    expect(report.lines[0]).toBe('Exit scenarios at 3 sale prices through the liquidation waterfall (USD; planning model, not legal advice):');
    // $2M: Alice $450K, Carol $0, Northwind $1M, Bridge $550K. $5M: $3.35M / $79.5K / $1M / $550K (total $4.97M:
    // $25K of it is strike cash to the company). $20M: $17M / $505K / $1.95M / $550K.
    expect(text).toContain('Exit   Total   Alice  Carol (options)  Northwind Angels  Bridge Fund');
    expect(text).toMatch(/ {2}\$2M +\$2M +\$450K +\$0 +\$1M +\$550K/);
    expect(text).toMatch(/ {2}\$5M +\$4\.97M +\$3\.35M +\$79\.5K +\$1M +\$550K/);
    expect(text).toMatch(/ {2}\$20M +\$20M +\$17M +\$505K +\$1\.95M +\$550K/);
  });

  it('aligns every table row to the same width', () => {
    const table = report.lines.filter((l) => l.startsWith('  ')).slice(0, 5);
    expect(new Set(table.map((l) => l.length)).size).toBe(1);
  });

  it('tables the multiple of invested capital where there is one (not for common stock; not for an out-of-the-money option)', () => {
    expect(text).toContain('Multiple of invested capital (proceeds / money invested; for options, proceeds / exercise cost):');
    expect(text).toMatch(/ {2}\$2M +– +1x +1\.1x/);
    expect(text).toMatch(/ {2}\$5M +3\.18x +1x +1\.1x/);
    expect(text).toMatch(/ {2}\$20M +20\.22x +1\.95x +1\.1x/);
    // Alice (common stock) has no multiple and no column in the multiple table.
    const at = report.lines.findIndex((l) => l.startsWith('Multiple of invested capital'));
    expect(report.lines[at + 1]).toBe('  Exit  Carol (options)  Northwind Angels  Bridge Fund');
  });

  it('explains the strike cash, the note debt to the exit date and the vesting', () => {
    expect(text).toContain('- Option strikes: the company receives $25K at $5M, $25K at $20M from the in-the-money options; holders receive the exit price less that strike cash (Total above).');
    expect(text).toContain('- Convertible notes are repaid their principal plus interest accrued to 2026-01-01 ahead of every SAFE and share.');
    expect(text).toContain('- Option vesting as of 2026-01-01: 250,000 vested and 750,000 unvested (Carol 250,000 vested / 750,000 unvested). Only the 250,000 vested unexercised options can be exercised or paid a spread at an exit; the unvested part is not exercisable and is not paid.');
  });

  it('carries the structured scenarios: exitPrice, total, and holders with proceeds, kind, invested and multiple', () => {
    expect(report.scenarios.map((s) => s.exitPrice)).toEqual([2_000_000, 5_000_000, 20_000_000]);
    const at20 = report.scenarios[2]!;
    expect(at20.total).toBeCloseTo(19_975_000, 4);
    expect(at20.strikeCash).toBe(25_000);
    const byName = new Map(at20.holders.map((h) => [h.holder, h]));
    const alice = byName.get('Alice')!;
    expect(alice.kind).toBe('founder');
    expect(alice.proceeds).toBeCloseTo(16_974_545.45, 2);
    expect(alice.invested).toBeUndefined();
    expect(alice.multiple).toBeUndefined();
    const carol = byName.get('Carol (options)')!;
    expect(carol.kind).toBe('options');
    expect(carol.proceeds).toBeCloseTo(505_454.55, 2);
    expect(carol.invested).toBe(25_000);
    expect(carol.multiple).toBeCloseTo(20.218, 3);
    const safe = byName.get('Northwind Angels')!;
    expect(safe.kind).toBe('safe');
    expect(safe.proceeds).toBeCloseTo(1_945_000, 2);
    expect(safe.invested).toBe(1_000_000);
    expect(safe.multiple).toBeCloseTo(1.945, 4);
    expect(byName.get('Bridge Fund')).toEqual({ holder: 'Bridge Fund', kind: 'note', proceeds: 550_000, invested: 500_000, multiple: 1.1 });
  });

  it('without an exit date says interest is not counted; without a cap table says it cannot be computed', () => {
    const noDate = exitScenarioReport(ws(capTable), [2_000_000]).lines.join('\n');
    expect(noDate).toContain('- Convertible notes are repaid their principal as debt (interest is not counted without an exit date) ahead of every SAFE and share.');
    const empty = exitScenarioReport(ws({ holders: [] }), [2_000_000]);
    expect(empty.scenarios).toEqual([]);
    expect(empty.lines[0]).toContain('Exit scenarios: cannot be computed (');
  });

  it('uses the currency of the workspace', () => {
    const eur = exitScenarioReport({ ...ws(capTable), company: { name: 'Co', currency: 'EUR' } }, [2_000_000], { exitDate: '2026-01-01' });
    expect(eur.lines[0]).toContain('(EUR; planning model, not legal advice)');
    expect(eur.lines.join('\n')).toContain('€');
  });
});
