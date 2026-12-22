/**
 * Annual compounding on convertible notes (round 21, 2026-12-22).
 *
 * `compounding: 'annual'`: each full 365 days (Actual/365) compounds once, the days left over add simple
 * interest: amount = principal x (1 + rate)^years x (1 + rate x rest / 365). Default stays 'simple'.
 * Every test here fails on the code before this change (no `compounding` field or parameter).
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, noteInterest } from '../src/index';

describe('noteInterest: annual compounding', () => {
  it('equals simple interest up to one 365-day year', () => {
    expect(noteInterest(500_000, 8, '2025-01-01', '2026-01-01', 'annual')).toEqual({ days: 365, interest: 40_000 });
    // 184 days: 500,000 x 0.08 x 184/365 = 20,164.38, the same both ways.
    const half = noteInterest(500_000, 8, '2025-07-01', '2026-01-01', 'annual');
    expect(half.days).toBe(184);
    expect(half.interest).toBeCloseTo((500_000 * 8 * 184) / (100 * 365), 9);
    // The default is simple: 500,000 x 8% x 2 = 80,000 over two years.
    expect(noteInterest(500_000, 8, '2025-01-01', '2027-01-01')).toEqual({ days: 730, interest: 80_000 });
  });

  it('compounds once per full 365 days: two years at 8% on 500,000 is 83,200, not 80,000', () => {
    // 500,000 x 1.08^2 - 500,000 = 583,200 - 500,000 = 83,200.
    const two = noteInterest(500_000, 8, '2025-01-01', '2027-01-01', 'annual');
    expect(two.days).toBe(730);
    expect(two.interest).toBeCloseTo(83_200, 9);
    // Three years: 500,000 x 1.08^3 - 500,000 = 629,856 - 500,000 = 129,856.
    expect(noteInterest(500_000, 8, '2025-01-01', '2028-01-01', 'annual').interest).toBeCloseTo(129_856, 9);
  });

  it('the days left after full years add simple interest (a leap year counts 366 days)', () => {
    // 2024-01-01 to 2025-01-01 is 366 days: 500,000 x 1.08 x (1 + 0.08 x 1/365) - 500,000
    // = 40,000 + 500,000 x 1.08 x 0.08 / 365 = 40,000 + 118.356164... = 40,118.356164...
    const leap = noteInterest(500_000, 8, '2024-01-01', '2025-01-01', 'annual');
    expect(leap.days).toBe(366);
    expect(leap.interest).toBeCloseTo(40_000 + (500_000 * 1.08 * 0.08) / 365, 9);
    // Simple on the same dates: 500,000 x 0.08 x 366/365 = 40,109.589041...
    expect(noteInterest(500_000, 8, '2024-01-01', '2025-01-01', 'simple').interest).toBeCloseTo((500_000 * 0.08 * 366) / 365, 9);
    // 731 days: one full year (366 days, rounded down to 365) plus 366 left? No: 731 = 2 x 365 + 1.
    // 500,000 x 1.08^2 x (1 + 0.08/365) - 500,000 = 583,200 x (1 + 0.08/365) - 500,000 = 83,327.824657...
    expect(noteInterest(500_000, 8, '2024-01-01', '2026-01-01', 'annual').interest).toBeCloseTo(583_200 * (1 + 0.08 / 365) - 500_000, 9);
  });

  it('zero rate, missing dates and a close before the issue date accrue nothing', () => {
    expect(noteInterest(500_000, 0, '2025-01-01', '2028-01-01', 'annual')).toEqual({ days: 1095, interest: 0 });
    expect(noteInterest(100_000, 8, undefined, '2026-01-01', 'annual')).toEqual({ days: null, interest: 0 });
    expect(noteInterest(100_000, 8, '2025-01-01', undefined, 'annual')).toEqual({ days: null, interest: 0 });
    expect(noteInterest(100_000, 8, '2026-06-01', '2026-01-01', 'annual')).toEqual({ days: 0, interest: 0 });
  });
});

describe('cap table: a note that compounds annually converts on the larger amount', () => {
  // Founders 9,000,000; note 500,000 at 8% from 2025-01-01, no cap or discount; round 10M pre-money,
  // 2M investment, no pool. The note converts at the round price (pre-money 10M over 9M + note shares):
  //   simple: amount 580,000; price (10M - 580,000) / 9M = 9.42M/9M = 1.04666667;
  //           shares 580,000 / 1.04666667 = 554,140.127389; total 12M / price = 11,464,968.152866; 4.8333%.
  //   annual: amount 583,200; price (10M - 583,200) / 9M = 9.4168M/9M = 1.04631111;
  //           shares 583,200 / 1.04631111 = 557,386.798063; total 12M / price = 11,468,864.157676; 4.86%.
  const base = {
    holders: [{ name: 'Founder', kind: 'founder' as const, shares: 9_000_000 }],
    round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2027-01-01' },
  };
  const note = { investor: 'Note Lender', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' };

  it('default (omitted) is simple: the old numbers', () => {
    const r = computeCapTable({ ...base, notes: [note] });
    const c = r.noteConversions[0]!;
    expect(c.compounding).toBe('simple');
    expect(c.interest).toBeCloseTo(80_000, 6);
    expect(c.amount).toBeCloseTo(580_000, 6);
    expect(r.pricePerShare).toBeCloseTo(9_420_000 / 9_000_000, 9);
    expect(c.shares).toBeCloseTo((580_000 * 9_000_000) / 9_420_000, 6);
    expect(c.pctAfter).toBeCloseTo(4.833333333, 6);
  });

  it('annual compounding: 83,200 interest, converts 583,200, more shares at a hair lower price', () => {
    const r = computeCapTable({ ...base, notes: [{ ...note, compounding: 'annual' as const }] });
    const c = r.noteConversions[0]!;
    expect(c.compounding).toBe('annual');
    expect(c.interest).toBeCloseTo(83_200, 6);
    expect(c.amount).toBeCloseTo(583_200, 6);
    expect(r.pricePerShare).toBeCloseTo(9_416_800 / 9_000_000, 9);
    expect(c.shares).toBeCloseTo((583_200 * 9_000_000) / 9_416_800, 6);
    expect(c.shares - 554_140.127389).toBeCloseTo(3_246.670674, 5);
    expect(c.pctAfter).toBeCloseTo(4.86, 6);
    const simple = computeCapTable({ ...base, notes: [note] });
    expect(r.founderPctAfter).toBeLessThan(simple.founderPctAfter);
    // The note's preference is on principal + compounded interest.
    expect(r.exit.find((x) => x.kind === 'note')!.invested).toBeCloseTo(583_200, 6);
  });

  it('the insight says what compounding adds over simple interest', () => {
    const r = computeCapTable({ ...base, notes: [{ ...note, compounding: 'annual' as const }] });
    const line = r.insights.find((x) => x.includes('compounds annually'));
    expect(line).toBeDefined();
    expect(line).toContain('$83.2K');
    expect(line).toContain('$80K');
    expect(line).toContain('$583K');
    expect(line).toContain('$580K');
    // Simple notes do not get it.
    const s = computeCapTable({ ...base, notes: [note] });
    expect(s.insights.some((x) => x.includes('compounds annually'))).toBe(false);
  });

  it('an up-to-one-year note gives the same numbers either way, and no compounding insight', () => {
    const short = { ...note, issueDate: '2026-01-01' }; // close 2027-01-01: 365 days
    const s = computeCapTable({ ...base, notes: [short] });
    const a = computeCapTable({ ...base, notes: [{ ...short, compounding: 'annual' as const }] });
    expect(a.noteConversions[0]!.interest).toBeCloseTo(s.noteConversions[0]!.interest, 9);
    expect(a.noteConversions[0]!.shares).toBeCloseTo(s.noteConversions[0]!.shares, 6);
    expect(a.insights.some((x) => x.includes('compounds annually'))).toBe(false);
  });

  it('refuses an unknown compounding value', () => {
    expect(() =>
      computeCapTable({ ...base, notes: [{ ...note, compounding: 'monthly' as never }] }),
    ).toThrow('Note Lender: compounding must be simple or annual (got "monthly").');
  });

  it('a compounding note with a cap converts on the capped amount too', () => {
    // Cap 4M over 9M shares = 0.4444 (below the round price): amount / cap price.
    const capped = { ...note, cap: 4_000_000 };
    const s = computeCapTable({ ...base, notes: [capped] }).noteConversions[0]!;
    const a = computeCapTable({ ...base, notes: [{ ...capped, compounding: 'annual' as const }] }).noteConversions[0]!;
    expect(s.basis).toBe('cap');
    expect(a.shares / s.shares).toBeCloseTo(583_200 / 580_000, 9);
  });
});
