import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, type CapTableInput } from '../src/captable';
import { computeRoundPath } from '../src/rounds';

/**
 * Round 28 QA of round 27's note debt before a priced round (`exitDate`): cases worked out by hand from the terms
 * alone, then a seeded sweep of the invariant that a pre-round note is the most senior claim, paid
 * min(exit, principal + accrued interest) pro rata to each note's amount, whatever SAFEs and preferred sit below it.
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

// Founders 8,000,000 common; a $1M post-money SAFE at a $10M cap (10% post-money); a $500,000 note at 8% from
// 2025-01-01. To the exit date 2026-01-01 (365 days): interest 500,000 x 8% = 40,000, debt 540,000.
const safeAndNote = (exitDate: string | undefined = '2026-01-01'): CapTableInput => ({
  holders: [{ name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  safes: [{ investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000, kind: 'post-money' }],
  notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' }],
  exitDate,
});

describe('round 28 QA: note debt with a SAFE and shares in the same waterfall', () => {
  it('a sale: the note takes $540,000 first; the SAFE takes its $1M until the sale passes $10.54M, then converts', () => {
    const input = safeAndNote();
    // $5M: note 540,000; left 4,460,000. SAFE as-converted 10% of 4,460,000 = 446,000 < 1,000,000 -> preference 1M;
    // founders 4,460,000 - 1,000,000 = 3,460,000.
    expectPayouts(input, 5_000_000, { Founders: 3_460_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 }, false);
    // $10M: note 540,000; left 9,460,000. SAFE as-converted 946,000 < 1,000,000 -> preference; founders 8,460,000.
    expectPayouts(input, 10_000_000, { Founders: 8_460_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 }, false);
    // Breakpoint: 10% of (exit - 540,000) = 1,000,000 -> exit = 10,540,000. Both choices pay the SAFE 1,000,000.
    expectPayouts(input, 10_540_000, { Founders: 9_000_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 }, false);
    // $20M: note 540,000; left 19,460,000. SAFE as-converted 1,946,000 > 1M -> converts; founders 17,514,000.
    expectPayouts(input, 20_000_000, { Founders: 17_514_000, 'Safe holder': 1_946_000, 'Note holder': 540_000 }, false);
  });

  it('a dissolution at $20M pays the SAFE its $1M Purchase Amount back, not the $1.946M a sale would pay it', () => {
    expectPayouts(safeAndNote(), 20_000_000, { Founders: 18_460_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 });
    // And at $5M the dissolution and the sale are the same split.
    expectPayouts(safeAndNote(), 5_000_000, { Founders: 3_460_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 });
  });

  it('without an exit date the same table pays the principal only: $500K, not $540K', () => {
    // Sale at $20M: note 500,000; left 19,500,000; SAFE as-converted 10% of 19,500,000 = 1,950,000 > 1M -> converts;
    // founders 19,500,000 - 1,950,000 = 17,550,000 (with the exit date: note 540,000, SAFE 1,946,000, founders 17,514,000).
    expectPayouts({ ...safeAndNote(), exitDate: undefined }, 20_000_000, { Founders: 17_550_000, 'Safe holder': 1_950_000, 'Note holder': 500_000 }, false);
  });
});

describe('round 28 QA: note debt ahead of preferred stock and a SAFE when the exit is short', () => {
  // Founders 8M; Seed fund 2M preferred bought for $2M (1x non-participating, seniority 1); SAFE $1M post-money at
  // a $10M cap (10%); note $500,000 at 8% from 2025-01-01, exit date 2026-01-01: debt 540,000.
  const base: CapTableInput = {
    holders: [
      { name: 'Founders', kind: 'founder', shares: 8_000_000 },
      { name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, multiple: 1, participating: false, seniority: 1 } },
    ],
    safes: [{ investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000, kind: 'post-money' }],
    notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' }],
    exitDate: '2026-01-01',
  };

  it('$1M left: the note takes 540,000 first; Seed and the SAFE share the 460,000 pari passu (2/3 and 1/3)', () => {
    // Seed 460,000 x 2/3 = 306,666.67; SAFE 460,000 x 1/3 = 153,333.33; founders 0. Sum 1,000,000.
    expectPayouts(base, 1_000_000, { Founders: 0, 'Seed fund': 306_666.67, 'Safe holder': 153_333.33, 'Note holder': 540_000 });
    expectPayouts(base, 1_000_000, { Founders: 0, 'Seed fund': 306_666.67, 'Safe holder': 153_333.33, 'Note holder': 540_000 }, false);
  });

  it('$3M left: note 540,000; Seed and the SAFE share the 2,460,000 by preference (2M : 1M) -> 1,640,000 and 820,000', () => {
    expectPayouts(base, 3_000_000, { Founders: 0, 'Seed fund': 1_640_000, 'Safe holder': 820_000, 'Note holder': 540_000 });
    expectPayouts(base, 3_000_000, { Founders: 0, 'Seed fund': 1_640_000, 'Safe holder': 820_000, 'Note holder': 540_000 }, false);
  });

  it('$5M left: note 540,000, Seed 2M and SAFE 1M in full, founders 1,460,000', () => {
    expectPayouts(base, 5_000_000, { Founders: 1_460_000, 'Seed fund': 2_000_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 });
    expectPayouts(base, 5_000_000, { Founders: 1_460_000, 'Seed fund': 2_000_000, 'Safe holder': 1_000_000, 'Note holder': 540_000 }, false);
  });
});

describe('round 28 QA: two notes with different terms share a short exit pro rata to principal + interest', () => {
  // A: 250,000 at 10% annual from 2025-01-01 to 2027-01-01 (730 days = 2 full years): 250,000 x 1.10^2 = 302,500
  // (interest 52,500; simple would be 50,000). B: 500,000 at 0%: 500,000. Total debt 802,500.
  const input: CapTableInput = {
    holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }],
    notes: [
      { investor: 'A', principal: 250_000, interestRatePct: 10, issueDate: '2025-01-01', compounding: 'annual' },
      { investor: 'B', principal: 500_000, interestRatePct: 0, issueDate: '2025-01-01' },
    ],
    exitDate: '2027-01-01',
  };

  it('$620K: A 620,000 x 302,500 / 802,500 = 233,707.17; B 386,292.83; founders 0', () => {
    expectPayouts(input, 620_000, { Founders: 0, A: 233_707.17, B: 386_292.83 });
    expectPayouts(input, 620_000, { Founders: 0, A: 233_707.17, B: 386_292.83 }, false);
  });

  it('$802,500 pays both in full; $1M leaves the founders 197,500', () => {
    expectPayouts(input, 802_500, { Founders: 0, A: 302_500, B: 500_000 });
    expectPayouts(input, 1_000_000, { Founders: 197_500, A: 302_500, B: 500_000 });
  });
});

describe('round 28 QA: the note accrues on its own terms, and the edges', () => {
  it('annual compounding within a year is simple; a leap day in the span adds one simple day', () => {
    // 2025-03-01 to 2026-03-01 is 365 days: annual and simple both 100,000 x 12% = 12,000.
    const within = computeCapTable({
      holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      notes: [{ investor: 'N', principal: 100_000, interestRatePct: 12, issueDate: '2025-03-01', compounding: 'annual' }],
      exitDate: '2026-03-01',
    });
    expect(within.noteConversions[0]!.days).toBe(365);
    expect(within.noteConversions[0]!.amount).toBeCloseTo(112_000, 6);
    expect(within.insights.join(' ')).toContain('interest accrued to 2026-03-01 is $12K over 365 days');
    expect(within.insights.join(' ')).not.toContain('compounds annually');
    // 2024-01-01 to 2026-01-01 is 731 days (2024 is a leap year): 2 full years and 1 day.
    // 100,000 x 1.12^2 x (1 + 0.12 x 1/365) = 125,440 x 1.000328767 = 125,481.2405 -> interest 25,481.24.
    // Simple would be 100,000 x 12% x 731 / 365 = 24,032.88.
    const leap = computeCapTable({
      holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      notes: [{ investor: 'N', principal: 100_000, interestRatePct: 12, issueDate: '2024-01-01', compounding: 'annual' }],
      exitDate: '2026-01-01',
    });
    expect(leap.noteConversions[0]!.days).toBe(731);
    expect(leap.noteConversions[0]!.amount).toBeCloseTo(125_481.240548, 5);
    expect(leap.insights.join(' ')).toContain('interest compounds annually to 2026-01-01: $25.5K against $24K simple over 731 days, so it is repaid $125K instead of $124K.');
  });

  it('same day: no interest and no warning; an exit before the issue date warns; a non-date is no exit date', () => {
    const note = { id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' };
    const sameDay = computeCapTable({ holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], notes: [note], exitDate: '2025-01-01' });
    expect(sameDay.noteConversions[0]).toMatchObject({ days: 0, interest: 0, amount: 500_000 });
    expect(sameDay.warnings.join(' ')).not.toContain("issue date");
    expectPayouts({ holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], notes: [note], exitDate: '2025-01-01' }, 1_000_000, { Founders: 500_000, 'Note holder': 500_000 });
    // Before the issue date: days 0, principal only, and a warning naming the exit date.
    const before = computeCapTable({ holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], notes: [note], exitDate: '2024-06-01' });
    expect(before.noteConversions[0]).toMatchObject({ days: 0, interest: 0, amount: 500_000 });
    expect(before.warnings.join(' ')).toContain("the exit date is before the note's issue date, so no interest is counted");
    // A non-date is read as no exit date (the same as a non-date round close date): principal only, no throw.
    for (const bad of ['2026-02-30', '2026-13-01', 'garbage', '2026-1-1']) {
      const r = computeCapTable({ holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], notes: [note], exitDate: bad });
      expect(r.noteConversions[0], bad).toMatchObject({ days: null, interest: 0, amount: 500_000 });
      expect(r.warnings.join(' '), bad).toContain('no interest is counted without an exit date');
    }
  });

  it('exitDate with no notes changes nothing, and after a round it changes nothing at all', () => {
    const noNotes: CapTableInput = { holders: [{ name: 'Founders', kind: 'founder', shares: 1_000_000 }], exitDate: '2026-01-01' };
    expect(exitPayouts(computeCapTable(noNotes), 1_000_000)).toEqual(exitPayouts(computeCapTable({ holders: noNotes.holders! }), 1_000_000));
    const withRound: CapTableInput = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 5_000_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 6_000_000 }],
    };
    const a = computeRoundPath(withRound);
    const b = computeRoundPath({ ...withRound, exitDate: '2099-12-31' });
    expect(b.final.rows).toEqual(a.final.rows);
    for (const exit of [2_000_000, 15_000_000, 60_000_000]) {
      expect(exitPayouts(b.final, exit)).toEqual(exitPayouts(a.final, exit));
      expect(exitPayouts(b.final, exit, { dissolution: true })).toEqual(exitPayouts(a.final, exit, { dissolution: true }));
    }
  });

  it('a seeded sweep: the note is paid min(exit, total debt) pro rata to its amount, whatever sits below it', () => {
    let seed = 0x28f4;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const ri = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
    const pick = <T,>(xs: T[]): T => xs[ri(0, xs.length - 1)]!;
    const iso = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);
    const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
    let checked = 0;
    for (let t = 0; t < 150; t++) {
      const issueDay = ri(18_000, 20_000);
      const exitDay = issueDay + ri(-200, 1200);
      const issue = iso(issueDay);
      const exitDate = iso(exitDay);
      const notes = Array.from({ length: ri(1, 3) }, (_, i) => ({
        id: `n${i}`,
        investor: `N${i}`,
        principal: ri(1, 500) * 1000,
        interestRatePct: pick([0, 4, 8, 10, 15, 100]),
        compounding: pick(['simple', 'annual'] as const),
        issueDate: issue,
      }));
      const input: CapTableInput = {
        holders: [{ name: 'Founders', kind: 'founder', shares: ri(10, 200) * 100_000 }],
        notes,
        exitDate,
      };
      if (rnd() < 0.5) input.safes = [{ investor: 'Safe', amount: ri(1, 20) * 100_000, cap: ri(5, 60) * 1_000_000 }];
      if (rnd() < 0.5) {
        input.holders = [
          ...(input.holders ?? []),
          { name: 'Seed', kind: 'investor', shares: ri(1, 20) * 100_000, preferred: { invested: ri(1, 20) * 100_000, multiple: pick([1, 2]), participating: rnd() < 0.3, capMultiple: pick([2, 3, Infinity]), seniority: pick([0, 1]) } },
        ];
      }
      let r;
      try {
        r = computeCapTable(input);
      } catch {
        continue; // a refused input (SAFE terms that cannot be priced): not a debt question
      }
      // Independent arithmetic for each note's debt.
      const debt = notes.map((n) => {
        const d = Math.max(0, dayDiff(issue, exitDate));
        const int =
          n.compounding === 'annual'
            ? n.principal * (1 + n.interestRatePct / 100) ** Math.floor(d / 365) * (1 + ((n.interestRatePct / 100) * (d % 365)) / 365) - n.principal
            : (n.principal * n.interestRatePct * d) / 36_500;
        return n.principal + int;
      });
      const totalDebt = debt.reduce((a, b) => a + b, 0);
      for (const exit of [ri(1, 100) * 1000, Math.round(totalDebt * 0.4), Math.round(totalDebt), Math.round(totalDebt + ri(1, 50) * 100_000)]) {
        for (const dissolution of [false, true]) {
          const ps = exitPayouts(r, exit, { dissolution });
          const sum = ps.reduce((a, p) => a + p.payout, 0);
          expect(Math.abs(sum - exit), `sum at ${exit}`).toBeLessThan(1e-4 * Math.max(1, exit));
          const paid = Math.min(exit, totalDebt);
          notes.forEach((n, i) => {
            const p = ps.find((x) => x.name === n.investor)!;
            expect(Math.abs(p.payout - (paid * debt[i]!) / totalDebt), `${n.investor} at ${exit}`).toBeLessThan(1e-4 * Math.max(1, exit));
            expect(p.takes).toBe('preference');
            expect(p.kind).toBe('note');
          });
          if (exit <= totalDebt + 1e-6) {
            for (const p of ps) if (!notes.some((n) => n.investor === p.name)) expect(p.payout, `junior ${p.name} at ${exit}`).toBeLessThan(1e-6);
          }
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(800);
  });
});
