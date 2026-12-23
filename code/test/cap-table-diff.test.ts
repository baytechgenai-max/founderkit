/**
 * Cap table what-if diff (2026-12-24, round 34): the saved cap table against the same cap table with a
 * cap_table_modeler what-if overlaid, both through `computeCapTable` (no separate math). Every number below is
 * worked out by hand in the comment next to it from the terms alone, on the bundled sample company.
 */
import { describe, expect, it } from 'vitest';
import { capTableDiff, computeCapTable, type CapTableDiffRequest, type CapTableInput } from '../src/captable';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
function byName<T extends { holder: string }>(list: T[], name: string): T {
  const h = list.find((x) => x.holder === name);
  if (!h) throw new Error(`no holder ${name}`);
  return h;
}

/**
 * The bundled sample company (data/sample-workspace.json), saved after its Series A:
 * - Maya (CEO) 4,500,000 and Jonas (CTO) 3,500,000 common; Advisors 100,000 common: issued 8,100,000.
 * - Options granted 600,000 and an unissued option pool of 400,000: pre-round fully diluted S = 9,100,000.
 * - Cedar Angels: $500,000 post-money SAFE at an $8,000,000 cap = 1/16 of the Company Capitalization.
 * - Harbor Capital: $1,000,000 post-money SAFE at a $12,000,000 cap (1/12) with a 20% discount.
 * - Saved Series A: $6M at $24M pre, 10% pool, investor "Lead investor".
 *
 * Saved state (hand-computed): C = 9,100,000 + C/16 + C/12 = 9,100,000 x 48 / 41 = 10,653,658.54;
 * Cedar 665,853.66, Harbor 887,804.88. Pool target 10% of post-money fully diluted: T = 0.1 x postFD - 400,000
 * and postFD = 1.25 x (C + T) (the $6M buys 6/24 of pre-money = 20% of post), so 0.875 postFD = 1.25 x 10,253,658.54
 * = 12,817,073.17 and postFD = 14,648,083.62; T = 1,064,808.36; price = 24M / 11,718,466.90 = 2.04804948; new
 * shares 2,929,616.72. Maya 4,500,000 / 14,648,083.62 = 30.7207%; Jonas 23.8939%; Advisors 0.6827%; options
 * 4.0961%; Cedar 4.5457%; Harbor 6.0609%; pool 10%; Lead investor 20%.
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

describe('a what-if priced round on the sample company: Series B $12M at $40M pre, 10% pool, Acme Ventures', () => {
  // The what-if round replaces the saved Series A (as cap_table_modeler does): the after state is Series B on the
  // cap table before any priced round. C is still 10,653,658.54 (both SAFEs at their caps).
  // postFD = 1.3 x (C + T) (the $12M buys 12/40 = 30% of pre-money = 23.0769% of post) and T = 0.1 postFD - 400,000:
  // 0.87 postFD = 1.3 x 10,253,658.54 = 13,329,756.10, so postFD = 15,321,558.73; T = 1,132,155.87;
  // preFD = 11,785,814.41; price = 40M / 11,785,814.41 = 3.39391056; new shares = 0.3 x preFD = 3,535,744.32.
  // Maya 4,500,000 / 15,321,558.73 = 29.3704%; Jonas 22.8436%; Advisors 0.6527%; options 3.9161%;
  // Cedar 4.3459%; Harbor 5.7945%; pool 10% (1,532,155.87); Acme 12/52 = 23.0769%.
  const whatIf: CapTableDiffRequest = {
    round: { name: 'Series B', investor: 'Acme Ventures', preMoney: 40_000_000, investment: 12_000_000, targetPoolPct: 10 },
  };
  const diff = capTableDiff(sample, whatIf);

  it('gives both sides: fully diluted shares, the round and every row', () => {
    expect(diff.before.roundName).toBe('Series A');
    expect(diff.before.fullyDilutedShares).toBeCloseTo(14_648_083.62, 2);
    expect(diff.before.holders.map((h) => h.holder)).toEqual([
      'Maya (CEO)',
      'Jonas (CTO)',
      'Advisors',
      'Options granted',
      'Cedar Angels',
      'Harbor Capital',
      'Option pool (unissued)',
      'Lead investor (Series A)',
    ]);
    near(byName(diff.before.holders, 'Maya (CEO)').pct, 30.7207, 'Maya before', 1e-4);
    near(byName(diff.before.holders, 'Lead investor (Series A)').pct, 20, 'Lead before', 1e-4);
    expect(diff.after.roundName).toBe('Series B');
    expect(diff.after.fullyDilutedShares).toBeCloseTo(15_321_558.73, 2);
    expect(diff.after.holders.map((h) => h.holder)).toContain('Acme Ventures (Series B)');
    expect(diff.after.holders.map((h) => h.holder)).not.toContain('Lead investor (Series A)');
    near(byName(diff.after.holders, 'Acme Ventures (Series B)').pct, 23.0769, 'Acme after', 1e-4);
    near(byName(diff.after.holders, 'Maya (CEO)').pct, 29.3704, 'Maya after', 1e-4);
    near(byName(diff.after.holders, 'Option pool (unissued)').shares, 1_532_155.87, 'pool after', 0.01);
  });

  it('dilutes the founders and every matched holder by the hand-computed change', () => {
    // Deltas: Maya 29.3704 - 30.7207 = -1.3504 points; Jonas -1.0503; Advisors -0.0300; options -0.1800;
    // Cedar -0.1998; Harbor -0.2664; pool 10% -> 10% (0 points, +67,347.51 shares).
    const h = diff.holders;
    expect(h.map((x) => x.holder)).toEqual([
      'Maya (CEO)',
      'Jonas (CTO)',
      'Advisors',
      'Options granted',
      'Cedar Angels',
      'Harbor Capital',
      'Option pool (unissued)',
    ]);
    expect(h[0]!.beforeShares).toBe(4_500_000);
    expect(h[0]!.afterShares).toBe(4_500_000);
    expect(h[0]!.deltaShares).toBe(0);
    near(h[0]!.beforePct, 30.7207, 'Maya before pct', 1e-4);
    near(h[0]!.afterPct, 29.3704, 'Maya after pct', 1e-4);
    near(h[0]!.deltaPct, -1.3504, 'Maya delta', 1e-4);
    near(h[1]!.deltaPct, -1.0503, 'Jonas delta', 1e-4);
    near(h[2]!.deltaPct, -0.03, 'Advisors delta', 1e-4);
    near(h[3]!.deltaPct, -0.18, 'options delta', 1e-4);
    near(h[4]!.deltaPct, -0.1998, 'Cedar delta', 1e-4);
    near(h[5]!.deltaPct, -0.2664, 'Harbor delta', 1e-4);
    near(h[6]!.deltaShares, 67_347.51, 'pool delta shares', 0.01);
    expect(h[6]!.deltaPct).toBe(0);
  });

  it('lists the new investor as added and the saved round\'s investor as removed', () => {
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]!.holder).toBe('Acme Ventures (Series B)');
    near(diff.added[0]!.shares, 3_535_744.32, 'Acme shares', 0.01);
    near(diff.added[0]!.pct, 23.0769, 'Acme pct', 1e-4);
    expect(diff.removed).toHaveLength(1);
    expect(diff.removed[0]!.holder).toBe('Lead investor (Series A)');
    near(diff.removed[0]!.shares, 2_929_616.72, 'Lead shares', 0.01);
    near(diff.removed[0]!.pct, 20, 'Lead pct', 1e-4);
  });

  it('totals the fully diluted shares and the net new shares issued', () => {
    // 15,321,558.73 - 14,648,083.62 = 673,475.11.
    near(diff.totals.fullyDilutedBefore, 14_648_083.62, 'before', 0.01);
    near(diff.totals.fullyDilutedAfter, 15_321_558.73, 'after', 0.01);
    near(diff.totals.newSharesIssued, 673_475.11, 'issued', 0.01);
    expect(diff.totals.newSharesIssued).toBeCloseTo(diff.totals.fullyDilutedAfter - diff.totals.fullyDilutedBefore, 6);
  });

  it('agrees with computeCapTable on both sides (no separate math) and leaves the saved input alone', () => {
    const snapshot = structuredClone(sample);
    const before = computeCapTable(sample);
    const after = computeCapTable({ ...sample, ...whatIf });
    expect(diff.before.fullyDilutedShares).toBe(before.totalAfter);
    expect(diff.after.fullyDilutedShares).toBe(after.totalAfter);
    expect(diff.before.holders).toEqual(before.rows.map((r) => ({ holder: r.name, shares: r.sharesAfter, pct: r.pctAfter })));
    expect(diff.after.holders).toEqual(after.rows.map((r) => ({ holder: r.name, shares: r.sharesAfter, pct: r.pctAfter })));
    expect(sample).toEqual(snapshot);
  });
});

describe('a what-if that changes nothing', () => {
  it('with no fields shows zero deltas, no added or removed holders and unchanged totals', () => {
    const diff = capTableDiff(sample, {});
    expect(diff.holders).toHaveLength(8);
    for (const h of diff.holders) {
      expect(h.deltaShares).toBe(0);
      expect(h.deltaPct).toBe(0);
      expect(h.afterShares).toBe(h.beforeShares);
      expect(h.afterPct).toBe(h.beforePct);
    }
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.totals.newSharesIssued).toBe(0);
    expect(diff.totals.fullyDilutedAfter).toBe(diff.totals.fullyDilutedBefore);
    expect(diff.after).toEqual(diff.before);
  });

  it('repeating the saved round exactly changes nothing (the same investor is matched, not added)', () => {
    const diff = capTableDiff(sample, { round: sample.round! });
    expect(diff.holders.map((h) => h.holder)).toContain('Lead investor (Series A)');
    expect(diff.holders.every((h) => h.deltaShares === 0 && h.deltaPct === 0)).toBe(true);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.totals.newSharesIssued).toBe(0);
  });

  it('resending the holders without ids or in another order still matches them by name', () => {
    const diff = capTableDiff(sample, {
      holders: [
        { name: 'Advisors', kind: 'advisor', shares: 100_000 },
        { name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
        { name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
      ],
    });
    // Same shares and pool, same SAFEs and round: every delta is zero.
    expect(diff.holders.every((h) => h.deltaShares === 0 && h.deltaPct === 0)).toBe(true);
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.holders.map((h) => h.holder).slice(0, 3)).toEqual(['Maya (CEO)', 'Jonas (CTO)', 'Advisors']);
  });
});

describe('holders added and removed', () => {
  it('lists a holder left out of the what-if as removed and a new one as added', () => {
    // Dropping Advisors (100,000 shares) and adding New Angel (250,000): issued 4,500,000 + 3,500,000 + 250,000 =
    // 8,250,000, S = 8,250,000 + 600,000 options + 400,000 pool = 9,250,000. The saved Series A still applies:
    // C = 9,250,000 + C/16 + C/12 = 9,250,000 x 48 / 41 = 10,829,268.29 (Cedar 676,829.27, Harbor 902,439.02).
    // postFD = 1.25 x (C + T) with T = 0.1 postFD - 400,000: 0.875 postFD = 1.25 x 10,429,268.29 = 13,036,585.37,
    // so postFD = 14,898,954.70; T = 1,089,895.47 (pool 1,489,895.47); new shares 2,979,790.94; New Angel
    // 250,000 / 14,898,954.70 = 1.6780%; Maya 4,500,000 / 14,898,954.70 = 30.2035% (from 30.7207%).
    const diff = capTableDiff(sample, {
      holders: [
        { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
        { name: 'New Angel', kind: 'investor', shares: 250_000 },
      ],
    });
    expect(diff.removed).toEqual([{ holder: 'Advisors', shares: 100_000, pct: byName(diff.before.holders, 'Advisors').pct }]);
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]!.holder).toBe('New Angel');
    expect(diff.added[0]!.shares).toBe(250_000);
    near(diff.added[0]!.pct, 1.678, 'New Angel pct', 1e-3);
    expect(diff.holders.map((h) => h.holder)).not.toContain('Advisors');
    near(diff.totals.fullyDilutedAfter, 14_898_954.7, 'after', 0.01);
    near(diff.totals.newSharesIssued, 250_871.08, 'issued', 0.01);
    near(byName(diff.holders, 'Maya (CEO)').afterPct, 30.2035, 'Maya after', 1e-4);
  });

  it('removing the round removes its investor row; removing the SAFEs removes their rows', () => {
    const noRound = capTableDiff(sample, { round: null });
    expect(noRound.after.roundName).toBeNull();
    expect(noRound.removed.map((r) => r.holder)).toEqual(['Lead investor (Series A)']);
    expect(noRound.added).toEqual([]);
    // C = 10,653,658.54 without a round: Maya 4,500,000 / 10,653,658.54 = 42.2390%.
    near(byName(noRound.holders, 'Maya (CEO)').afterPct, 42.239, 'Maya without round', 1e-3);
    near(noRound.totals.fullyDilutedAfter, 10_653_658.54, 'after without round', 0.01);
    expect(noRound.totals.newSharesIssued).toBeLessThan(0);
    expect(noRound.holders.some((h) => h.holder === 'Cedar Angels')).toBe(true);

    const noSafes = capTableDiff(sample, { safes: [] });
    expect(noSafes.removed.map((r) => r.holder).sort()).toEqual(['Cedar Angels', 'Harbor Capital']);
    expect(noSafes.added).toEqual([]);
    expect(noSafes.holders.some((h) => h.holder === 'Cedar Angels')).toBe(false);
    // Without the SAFEs the Series A is priced on 9,100,000 + 0 + T: postFD = 1.25 x (9,100,000 + 0.1 postFD -
    // 400,000) -> 0.875 postFD = 10,875,000 -> postFD = 12,428,571.43; Maya 4,500,000 / 12,428,571.43 = 36.2069%.
    near(byName(noSafes.holders, 'Maya (CEO)').afterPct, 36.2069, 'Maya without SAFEs', 1e-4);
  });

  it('matches a renamed holder by id (its own id, not a positional slot) and lists it under the new name', () => {
    const diff = capTableDiff(sample, {
      holders: [
        { id: 'founder-1', name: 'Maya Chen', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
        { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
      ],
    });
    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    const maya = diff.holders.find((h) => h.holder === 'Maya Chen')!;
    expect(maya).toBeDefined();
    expect(maya.beforeShares).toBe(4_500_000);
    expect(maya.afterShares).toBe(4_500_000);
    expect(maya.deltaPct).toBe(0);
  });

  it('does not pair a positional slot id with a different name: a changed investor is removed and added', () => {
    // The saved investor row is new-investors "Lead investor (Series A)"; naming the what-if investor differently
    // makes it a different holder even though both rows use the internal id new-investors.
    const diff = capTableDiff(sample, {
      round: { name: 'Series A', investor: 'Acme Ventures', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
    });
    expect(diff.added.map((a) => a.holder)).toEqual(['Acme Ventures (Series A)']);
    expect(diff.removed.map((r) => r.holder)).toEqual(['Lead investor (Series A)']);
    expect(diff.holders.every((h) => h.deltaShares === 0 && h.deltaPct === 0)).toBe(true);
  });
});

describe('other what-if fields', () => {
  it('an option exercise adds the holder\'s common row and lowers Options granted; fully diluted is unchanged', () => {
    // 600,000 options at $0.10, 100,000 exercised: a new common row (exercise:grant-1) for Maya (CEO) of 100,000
    // (0.6827%); Options granted 600,000 -> 500,000 shares and 4.0961% -> 3.4134% (-0.6827 points). The 100,000
    // exercised shares were already counted, so postFD stays 14,648,083.62 and the founder row Maya (CEO) is
    // unchanged (30.7207%).
    const diff = capTableDiff(sample, {
      optionGrants: [{ id: 'grant-1', holder: 'Maya (CEO)', shares: 600_000, strikePrice: 0.1, exercised: 100_000 }],
    });
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0]!.holder).toBe('Maya (CEO)');
    expect(diff.added[0]!.shares).toBe(100_000);
    near(diff.added[0]!.pct, 100_000 / 14_648_083.62 * 100, 'exercise pct', 1e-6);
    const opts = byName(diff.holders, 'Options granted');
    expect(opts.beforeShares).toBe(600_000);
    expect(opts.afterShares).toBe(500_000);
    expect(opts.deltaShares).toBe(-100_000);
    near(opts.deltaPct, -0.6827, 'options delta', 1e-4);
    const maya = diff.holders.find((h) => h.holder === 'Maya (CEO)')!;
    expect(maya.deltaShares).toBe(0);
    expect(maya.deltaPct).toBe(0);
    expect(diff.totals.newSharesIssued).toBe(0);
    expect(diff.totals.fullyDilutedAfter).toBe(diff.totals.fullyDilutedBefore);
  });

  it('lists replace the saved lists; omitted fields keep the saved values', () => {
    // Passing only holders keeps the saved SAFEs and round: the SAFEs still convert in the Series A.
    const diff = capTableDiff(sample, {
      holders: [
        { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
      ],
    });
    expect(diff.after.roundName).toBe('Series A');
    expect(diff.after.holders.some((h) => h.holder === 'Cedar Angels')).toBe(true);
    expect(diff.after.holders.some((h) => h.holder === 'Lead investor (Series A)')).toBe(true);
    expect(diff.removed.map((r) => r.holder)).toEqual(['Advisors']);
  });

  it('a secondary sale moves shares to a new buyer row', () => {
    // Maya sells 500,000 common to Second Fund at $1 a share at the Series A close: Second Fund added with
    // 500,000 / 14,648,083.62 = 3.4134%; Maya 4,000,000 / 14,648,083.62 = 27.3073% (from 30.7207%).
    const diff = capTableDiff(sample, {
      secondaries: [{ seller: 'founder-1', shares: 500_000, pricePerShare: 1, buyer: { name: 'Second Fund', kind: 'investor' } }],
    });
    expect(diff.added.map((a) => a.holder)).toEqual(['Second Fund']);
    near(diff.added[0]!.shares, 500_000, 'buyer shares', 1e-6);
    near(diff.added[0]!.pct, 3.4134, 'buyer pct', 1e-4);
    const maya = byName(diff.holders, 'Maya (CEO)');
    expect(maya.afterShares).toBe(4_000_000);
    expect(maya.deltaShares).toBe(-500_000);
    near(maya.afterPct, 27.3073, 'Maya after', 1e-4);
    expect(diff.totals.newSharesIssued).toBe(0);
  });

  it('exitValue, dissolution and laterRounds do not change ownership', () => {
    const base = capTableDiff(sample, {});
    const withExit = capTableDiff(sample, {
      exitValue: 50_000_000,
      dissolution: false,
      laterRounds: [{ name: 'Series B', investor: 'B', preMoney: 40_000_000, investment: 10_000_000 }],
    });
    expect(withExit).toEqual(base);
  });

  it('asOf is the measurement date for both sides (option vesting)', () => {
    // 100,000 options exercised under a 48-month grant with a 12-month cliff granted 2025-01-01: nothing is
    // vested before 2026-01-01, so at 2025-12-31 the exercise is refused on the before side too; at 2026-02-01
    // 270,833 are vested and it is allowed.
    const withGrant: CapTableInput = {
      holders: [{ id: 'h-alice', name: 'Alice', kind: 'founder', shares: 8_000_000 }],
      optionGrants: [{ id: 'g-alice', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 100_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
    };
    expect(() => capTableDiff(withGrant, { asOf: '2025-12-31' })).toThrow(/cannot exercise 100,000 options; only 0 are vested on 2025-12-31/);
    const diff = capTableDiff(withGrant, { asOf: '2026-02-01' });
    expect(diff.totals.fullyDilutedAfter).toBe(9_000_000);
    expect(diff.totals.newSharesIssued).toBe(0);
  });

  it('throws when the cap table or the what-if cannot be computed', () => {
    expect(() => capTableDiff({ holders: [] }, {})).toThrow(/needs at least one holder/);
    expect(() =>
      capTableDiff(sample, { secondaries: [{ seller: 'founder-1', shares: 9_000_000, pricePerShare: 1, buyer: { name: 'B' } }] }),
    ).toThrow(/Secondary sale 1: Maya \(CEO\) cannot sell 9,000,000 shares/);
  });
});
