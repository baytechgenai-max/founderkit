/**
 * Regressions for the bugs found by the independent QA pass of 2026-12-19 (Q3,
 * portfolio/docs/plan/qa3-2026-12-19.md, section 3). Each test fails on the code before the fix
 * (key_decisions/2026-12-19-qa-fixes.md). The expected numbers are worked out by hand in the comments.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, exitWaterfall, pathRows, type CapTableInput } from '../src/index';

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};

describe('B1: a holder and a SAFE with the same id keep their own pro rata rights', () => {
  // QA's repro: Angel 1M and F 9M (S = 10M); a 100K post-money SAFE at a 5M cap (2%): s = 0.02 x (S + s), so
  // s = 204,081.63 and the Company Capitalization is 10M / 0.98 = 10,204,081.63. Round 10M pre / 2M: price 0.98.
  // Angel's share 1M / 10,204,081.63 = 9.8% of 2M = 196,000 (200,000 shares); the SAFE's 2% = 40,000.
  const input: CapTableInput = {
    holders: [
      { id: '1', name: 'Angel', kind: 'investor', shares: 1_000_000, proRataPct: 100 },
      { id: '2', name: 'F', kind: 'founder', shares: 9_000_000 },
    ],
    safes: [{ id: '1', investor: 'S', amount: 100_000, cap: 5_000_000, proRataPct: 100 }],
    round: { preMoney: 10_000_000, investment: 2_000_000 },
  };

  it('both buy in the round they share (before: the angel\'s right was silently gone)', () => {
    const r = computeCapTable(input);
    close(r.pricePerShare!, 0.98);
    const by = Object.fromEntries(r.proRata.map((t) => [t.name, t]));
    expect(Object.keys(by).sort()).toEqual(['Angel', 'S']);
    close(by.Angel!.amount, 196_000);
    close(by.Angel!.shares, 200_000);
    close(by.S!.amount, 40_000);
    close(r.rows.find((x) => x.kind === 'new-investor')!.invested, 1_764_000);
    // Every row, pro rata take and exit class has its own id.
    for (const ids of [r.rows.map((x) => x.id), r.proRata.map((t) => t.id), r.exit.map((c) => c.id)]) expect(new Set(ids).size).toBe(ids.length);
    expect(r.safeConversions[0]!.id).toBe('safe:1');
  });

  it("in a later round only the angel's right continues; the SAFE's ended (before: the SAFE bought $983K of Series A)", () => {
    // After the seed: 10,204,081.63 + 2,040,816.33 = 12,244,897.96 shares. Angel's group 1,000,000 + 200,000 =
    // 1.2M = 9.8%, so 980,000 of a 10M Series A. The SAFE's right ended with the seed.
    const path = computeRoundPath({ ...input, laterRounds: [{ name: 'Series A', preMoney: 40_000_000, investment: 10_000_000 }] });
    const a = path.results[1]!;
    expect(a.proRata.map((t) => t.name)).toEqual(['Angel']);
    close(a.proRata[0]!.amount, 980_000);
    close(a.rows.find((x) => x.kind === 'new-investor')!.invested, 9_020_000);
  });

  it('the dilution path shows each under its own name (before: the SAFE\'s 1.67% and 1.33% under "Angel")', () => {
    // Angel: 1M of 10M today; of 12,244,897.96 after the seed (8.1667%); of 12,244,897.96 + 10M / (40M /
    // 12,244,897.96) = 15,306,122.45 after Series A (6.5333%). The SAFE: 204,081.63 of the same.
    const path = computeRoundPath({ ...input, laterRounds: [{ name: 'Series A', preMoney: 40_000_000, investment: 10_000_000 }] });
    const rows = pathRows(path);
    const angel = rows.find((x) => x.name === 'Angel')!;
    const safe = rows.find((x) => x.name === 'S')!;
    expect(angel.id).toBe('1');
    close(angel.pcts[0]!, 10);
    close(angel.pcts[1]!, (1_000_000 / (10_000_000 / 0.98 + 2_000_000 / 0.98)) * 100);
    close(angel.pcts[2]!, 6.533333333333333, 1e-6);
    expect(safe.id).toBe('safe:1');
    expect(safe.pcts[0]).toBeNull();
    close(safe.pcts[1]!, 1.6666666666666667, 1e-6);
    close(safe.pcts[2]!, 1.3333333333333333, 1e-6);
  });

  it('a note that shares an id with a holder and a SAFE is kept apart too', () => {
    const r = computeCapTable({ ...input, notes: [{ id: '1', investor: 'N', principal: 100_000, cap: 5_000_000, proRataPct: 100 }] });
    expect(r.proRata.map((t) => t.name).sort()).toEqual(['Angel', 'N', 'S']);
    expect(r.noteConversions[0]!.id).toBe('note:1');
    const ids = r.rows.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('B2: a typo\'d year is refused, and notes over half the company are flagged', () => {
  const base: CapTableInput = {
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 10_000_000 }],
    round: { preMoney: 20_000_000, investment: 2_000_000, closeDate: '2025-01-01' },
  };

  it('a note issued in year 0202 is refused (before: 665,838 days of interest, 66.8% of the company)', () => {
    expect(() => computeCapTable({ ...base, notes: [{ investor: 'N', principal: 100_000, interestRatePct: 8, issueDate: '0202-01-01' }] })).toThrow(
      "N: the note's issue date 0202-01-01 is outside 1970-01-01 to 2100-12-31. Check the year.",
    );
    expect(() => computeCapTable({ ...base, round: { ...base.round!, closeDate: '2202-01-01' } })).toThrow(/close date 2202-01-01 is outside/);
    expect(() => computeCapTable({ ...base, notes: [{ investor: 'N', principal: 1, maturityDate: '1969-12-31' }] })).toThrow(/maturity date 1969-12-31 is outside/);
    // The edges themselves are accepted.
    expect(() => computeCapTable({ ...base, notes: [{ investor: 'N', principal: 1, issueDate: '1970-01-01', maturityDate: '2100-12-31' }] })).not.toThrow();
  });

  it('notes converting into more than half get the same warning as SAFEs', () => {
    // 15M at a 5M pre-money cap over 10M shares: 0.50 a share, 30M shares; the round price is 20M / 40M = 0.50,
    // so 30M of 44M shares = 68.2%.
    const r = computeCapTable({ ...base, notes: [{ investor: 'N', principal: 15_000_000, cap: 5_000_000 }] });
    close(r.notePctAfter, (30_000_000 / 44_000_000) * 100);
    expect(r.warnings.join('\n')).toContain('Convertible notes convert into 68.2% of the company, more than half.');
    // Under half: no warning.
    expect(computeCapTable({ ...base, notes: [{ investor: 'N', principal: 1_000_000, cap: 5_000_000 }] }).warnings.join('\n')).not.toContain('more than half');
  });
});

describe('B4: a maturity date before the issue date is refused', () => {
  it('names both dates', () => {
    expect(() =>
      computeCapTable({
        holders: [{ name: 'F', kind: 'founder', shares: 1_000_000 }],
        notes: [{ investor: 'N', principal: 100_000, issueDate: '2025-06-01', maturityDate: '2024-01-01' }],
        round: { preMoney: 10_000_000, investment: 2_000_000, closeDate: '2025-09-01' },
      }),
    ).toThrow("N: the note's maturity date (2024-01-01) is before its issue date (2025-06-01). Check the dates.");
  });
});

describe('B6: before a round, a note is repaid ahead of preferred at any seniority', () => {
  it('preferred at seniority 100 (engine API) is still behind the note (before: pari passu)', () => {
    // 1.5M sale: the note's 1M first, the 2M preference gets the 0.5M left, founders nothing.
    const r = computeCapTable({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 'p', name: 'Seed', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, seniority: 100 } },
      ],
      notes: [{ id: 'n', investor: 'Note', principal: 1_000_000 }],
    });
    const pay = Object.fromEntries(exitWaterfall(r, 1_500_000).payouts.map((p) => [p.id, p.payout]));
    close(pay.n!, 1_000_000);
    close(pay.p!, 500_000);
    expect(pay.f).toBe(0);
  });
});
