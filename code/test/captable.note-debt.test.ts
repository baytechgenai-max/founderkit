import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, exitWaterfall, type CapTableInput } from '../src/captable';
import { computeRoundPath } from '../src/rounds';

/**
 * Convertible notes before a priced round: debt repaid its principal plus interest accrued to the exit date
 * (2026-12-23, round 27). A note is a loan: in a sale or a dissolution before the round it is debt, senior to
 * every SAFE and share (YC post-money safe section 1(d)(i): junior to "outstanding indebtedness and convertible
 * notes"), for its principal plus the interest accrued to the exit date, with the note's own compounding
 * (simple by default; annual compounds once per full 365 days). Without an exit date no interest is counted.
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

// Founders 9,000,000 common shares and a $1,000,000 note at 10% a year from 2025-01-01.
const oneNote = (extra: Partial<CapTableInput> = {}): CapTableInput => ({
  holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
  notes: [{ id: 'n', investor: 'Note holder', principal: 1_000_000, interestRatePct: 10, issueDate: '2025-01-01' }],
  ...extra,
});

describe('a note before a priced round: principal + interest accrued to the exit date', () => {
  it('one year simple: $1M at 10% accrues $100,000, so the debt is $1,100,000 in a sale and a dissolution', () => {
    // 2025-01-01 to 2026-01-01 = 365 days; 1,000,000 x 10% x 365 / 365 = 100,000.
    const input = oneNote({ exitDate: '2026-01-01' });
    expectPayouts(input, 8_000_000, { Founders: 6_900_000, 'Note holder': 1_100_000 });
    expectPayouts(input, 8_000_000, { Founders: 6_900_000, 'Note holder': 1_100_000 }, false);
    const r = computeCapTable(input);
    expect(r.noteConversions[0]).toMatchObject({ principal: 1_000_000, days: 365, interest: 100_000, amount: 1_100_000, shares: 0, basis: 'unconverted' });
    const w = exitWaterfall(r, 8_000_000, { dissolution: true });
    const n = w.payouts.find((p) => p.name === 'Note holder')!;
    expect(n.takes).toBe('preference');
    expect(n.preference).toBeCloseTo(1_100_000, 6);
    // The debt is principal + interest: the split sums to the exit.
    expect(w.payouts.reduce((a, p) => a + p.payout, 0)).toBeCloseTo(8_000_000, 6);
  });

  it('without an exit date no interest is counted: the debt is the principal', () => {
    expectPayouts(oneNote(), 8_000_000, { Founders: 7_000_000, 'Note holder': 1_000_000 });
    expectPayouts(oneNote(), 8_000_000, { Founders: 7_000_000, 'Note holder': 1_000_000 }, false);
    const r = computeCapTable(oneNote());
    expect(r.noteConversions[0]).toMatchObject({ days: null, interest: 0, amount: 1_000_000 });
    expect(r.warnings.join(' ')).toContain('no interest is counted without an exit date');
  });

  it('Actual/365 Fixed counts a leap year as 366 days', () => {
    // 2024-01-01 to 2025-01-01 = 366 days; 1,000,000 x 10% x 366 / 365 = 100,273.9726.
    const input = oneNote({ notes: [{ id: 'n', investor: 'Note holder', principal: 1_000_000, interestRatePct: 10, issueDate: '2024-01-01' }], exitDate: '2025-01-01' });
    const r = computeCapTable(input);
    expect(r.noteConversions[0]!.days).toBe(366);
    expect(r.noteConversions[0]!.interest).toBeCloseTo(100_273.97260273973, 6);
    expectPayouts(input, 8_000_000, { Founders: 8_000_000 - 1_100_273.97260273973, 'Note holder': 1_100_273.97260273973 });
  });

  it('annual compounding accrues to the exit date too: $500K at 8% over two years is $583,200, not $580,000', () => {
    // 2025-01-01 to 2027-01-01 = 730 days = 2 full years: 500,000 x 1.08^2 = 583,200 (interest 83,200).
    const annual = oneNote({
      notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', compounding: 'annual' }],
      exitDate: '2027-01-01',
    });
    const r = computeCapTable(annual);
    expect(r.noteConversions[0]).toMatchObject({ days: 730, amount: 583_200 });
    expect(r.noteConversions[0]!.interest).toBeCloseTo(83_200, 6);
    expectPayouts(annual, 10_000_000, { Founders: 9_416_800, 'Note holder': 583_200 });
    // Simple interest on the same note: 500,000 x 8% x 730 / 365 = 80,000, so $580,000.
    const simple = oneNote({
      notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' }],
      exitDate: '2027-01-01',
    });
    expectPayouts(simple, 10_000_000, { Founders: 9_420_000, 'Note holder': 580_000 });
    expect(r.insights.join(' ')).toContain('interest compounds annually');
    // A leap day in the span is one extra day at simple interest (2024-01-01 to 2026-01-01 = 731 days):
    // 500,000 x 1.08^2 x (1 + 0.08 x 1/365) = 583,327.8246575.
    const leap = computeCapTable({
      ...annual,
      notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2024-01-01', compounding: 'annual' }],
      exitDate: '2026-01-01',
    });
    expect(leap.noteConversions[0]!.days).toBe(731);
    expect(leap.noteConversions[0]!.amount).toBeCloseTo(583_327.8246575342, 6);
  });

  it('a short exit pays the debt pro rata to principal + interest, and nothing is left for the founders', () => {
    // Debt $1,100,000. At $600K the note takes the $600,000; at $0 nobody is paid.
    expectPayouts(oneNote({ exitDate: '2026-01-01' }), 600_000, { Founders: 0, 'Note holder': 600_000 });
    expectPayouts(oneNote({ exitDate: '2026-01-01' }), 0, { Founders: 0, 'Note holder': 0 });
  });

  it('two notes with different rates share a short exit pro rata to principal + interest', () => {
    // N1: 250,000 at 10% for 365 days = 25,000 interest, debt 275,000. N2: 500,000 at 0%, debt 500,000.
    // Total 775,000. At $620K: N1 620,000 x 275/775 = 220,000; N2 400,000. At $775K the debt is paid in full;
    // at $1M the founders get the $225,000 left.
    const input: CapTableInput = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      notes: [
        { investor: 'N1', principal: 250_000, interestRatePct: 10, issueDate: '2025-01-01' },
        { investor: 'N2', principal: 500_000, interestRatePct: 0, issueDate: '2025-01-01' },
      ],
      exitDate: '2026-01-01',
    };
    expectPayouts(input, 620_000, { Founders: 0, N1: 220_000, N2: 400_000 });
    expectPayouts(input, 775_000, { Founders: 0, N1: 275_000, N2: 500_000 });
    expectPayouts(input, 1_000_000, { Founders: 225_000, N1: 275_000, N2: 500_000 });
    expectPayouts(input, 1_000_000, { Founders: 225_000, N1: 275_000, N2: 500_000 }, false);
  });

  it('an exit date before the issue date, or no issue date, accrues no interest', () => {
    const early = oneNote({ exitDate: '2024-01-01' });
    expect(computeCapTable(early).noteConversions[0]).toMatchObject({ days: 0, interest: 0, amount: 1_000_000 });
    expectPayouts(early, 8_000_000, { Founders: 7_000_000, 'Note holder': 1_000_000 });
    const undated = oneNote({ notes: [{ investor: 'Note holder', principal: 1_000_000, interestRatePct: 10 }], exitDate: '2026-01-01' });
    expect(computeCapTable(undated).noteConversions[0]).toMatchObject({ days: null, interest: 0, amount: 1_000_000 });
    expect(computeCapTable(undated).warnings.join(' ')).toContain('no interest is counted on this note to 2026-01-01');
    expectPayouts(undated, 8_000_000, { Founders: 7_000_000, 'Note holder': 1_000_000 });
  });

  it('the debt (principal + interest) is paid before a SAFE; a sale then converts the SAFE on what is left', () => {
    // Founders 9,000,000; SAFE $500,000 at a $5M cap (a 10% post-money stake); note $1M at 10% for one year
    // (debt $1,100,000). Dissolution at $8M: note $1.1M, SAFE $500,000, founders $6.4M.
    // Sale at $8M: Liquidity Capitalization 9M common shares; the SAFE's 10% of ($8M - $1.1M) = $690,000 beats
    // its $500,000, so founders get $8M - $1.1M - $690,000 = $6,210,000.
    const input = oneNote({ safes: [{ investor: 'Safe holder', amount: 500_000, cap: 5_000_000 }], exitDate: '2026-01-01' });
    expectPayouts(input, 8_000_000, { Founders: 6_400_000, 'Note holder': 1_100_000, 'Safe holder': 500_000 });
    expectPayouts(input, 8_000_000, { Founders: 6_210_000, 'Note holder': 1_100_000, 'Safe holder': 690_000 }, false);
  });

  it('after a priced round the exit date does not matter: the note has converted on interest to the close date', () => {
    // Note $500,000 at 8% from 2025-01-01, cap $5M, no discount; Seed $12M pre / $3M closing 2026-01-01.
    // Interest to the close date 365 days = 40,000; amount 540,000; cap price 5M / 9M, so 540,000 x 9/5 =
    // 972,000 shares; round price 12M / (9M + 972,000) = 1.2033694..., new shares 3M / that = 2,493,000.
    const base: CapTableInput = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 5_000_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
    };
    const plain = computeCapTable(base);
    const dated = computeCapTable({ ...base, exitDate: '2030-01-01' });
    expect(plain.noteConversions[0]).toMatchObject({ days: 365, interest: 40_000, amount: 540_000 });
    expect(dated.noteConversions[0]).toMatchObject({ days: 365, interest: 40_000, amount: 540_000, shares: 972_000 });
    expect(dated.noteConversions[0]!.shares).toBeCloseTo(972_000, 6);
    expect(dated.totalAfter).toBeCloseTo(12_465_000, 6);
    for (const exit of [2_000_000, 15_000_000, 40_000_000]) {
      expect(exitPayouts(dated, exit)).toEqual(exitPayouts(plain, exit));
      expect(exitPayouts(dated, exit, { dissolution: true })).toEqual(exitPayouts(plain, exit, { dissolution: true }));
    }
    // Through the dilution path too: the later round sees the same cap table.
    const later = { ...base, laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 6_000_000 }] };
    const a = computeRoundPath(later);
    const b = computeRoundPath({ ...later, exitDate: '2030-01-01' });
    expect(b.final.totalAfter).toBeCloseTo(a.final.totalAfter, 6);
    expect(b.final.rows.map((r) => [r.id, r.pctAfter])).toEqual(a.final.rows.map((r) => [r.id, r.pctAfter]));
  });

  it('a note that does not convert (no round) and only SAFEs: an exit date changes nothing for SAFEs', () => {
    const input: CapTableInput = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      safes: [{ investor: 'Safe holder', amount: 500_000, cap: 5_000_000 }],
      exitDate: '2026-01-01',
    };
    expectPayouts(input, 10_000_000, { Founders: 9_500_000, 'Safe holder': 500_000 });
    expect(computeCapTable(input).noteConversions).toEqual([]);
  });

  it('an exit date after the maturity date warns, and the note is still repaid with interest to the exit date', () => {
    // $1,000,000 at 10% from 2025-01-01, maturity 2025-07-01; exit 2026-01-01: still 365 days of interest
    // ($100,000), "as if extended", with a warning (the same reading as a round after maturity).
    const input = oneNote({
      notes: [{ id: 'n', investor: 'Note holder', principal: 1_000_000, interestRatePct: 10, issueDate: '2025-01-01', maturityDate: '2025-07-01' }],
      exitDate: '2026-01-01',
    });
    const r = computeCapTable(input);
    expect(r.warnings.join(' ')).toContain("the exit date (2026-01-01) is after this note's maturity date (2025-07-01)");
    expectPayouts(input, 8_000_000, { Founders: 6_900_000, 'Note holder': 1_100_000 });
    // An exit on the maturity date itself is not "after" it.
    const onTime = computeCapTable(oneNote({
      notes: [{ id: 'n', investor: 'Note holder', principal: 1_000_000, interestRatePct: 10, issueDate: '2025-01-01', maturityDate: '2026-01-01' }],
      exitDate: '2026-01-01',
    }));
    expect(onTime.warnings.join(' ')).not.toContain('maturity date');
  });

  it('an exit date outside 1970-01-01 to 2100-12-31 is refused, like the round close date', () => {
    expect(() => computeCapTable(oneNote({ exitDate: '0202-01-01' }))).toThrow(/The exit date 0202-01-01 is outside 1970-01-01 to 2100-12-31/);
    expect(() => computeCapTable(oneNote({ exitDate: '2101-01-01' }))).toThrow(/outside 1970-01-01 to 2100-12-31/);
  });
});
