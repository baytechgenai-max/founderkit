/**
 * Equity grant planner (planOptionGrants, 2026-12-28, round 47): a list of planned option grants (shares, or a
 * percent of fully diluted shares; vesting with grant date, months and cliff; strike) added to the saved cap
 * table through the same capTableDiff / computeCapTable model as cap_table_modeler and the same vesting as
 * vestingSchedule, with the option pool cost and the cap table effect. Hand-checked on small cap tables.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, vestingSchedule, type CapTableInput, type OptionGrant } from '../src/captable';
import { MAX_PLAN_GRANTS, planOptionGrants, type EquityGrantPlan } from '../src/grant-plan';

/** Ana 6M, Ben 2M, pool 2M: 10,000,000 fully diluted shares. */
const BASE: CapTableInput = {
  holders: [
    { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
    { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
  ],
  optionPoolAvailable: 2_000_000,
};

const AS_OF = '2026-12-28';

describe('planOptionGrants: shares or a percent of fully diluted, added to the saved cap table', () => {
  const plan = planOptionGrants(
    BASE,
    {
      grants: [
        { name: 'CTO', pct: 2 },
        { name: 'Senior engineer', pct: 0.25 },
        { name: 'Designer', shares: 75_000 },
      ],
      asOf: AS_OF,
    },
  );

  it('converts pct to whole shares of the fully diluted total before the plan and totals 3%', () => {
    expect(plan.asOf).toBe(AS_OF);
    expect(plan.currency).toBe('USD');
    expect(plan.grants.map((g) => g.shares)).toEqual([200_000, 25_000, 75_000]);
    expect(plan.grants.map((g) => g.requestedPct)).toEqual([2, 0.25, null]);
    expect(plan.grants.map((g) => g.pctOfFullyDiluted)).toEqual([2, 0.25, 0.75]);
    expect(plan.grants.map((g) => g.pctAfter)).toEqual([2, 0.25, 0.75]);
    expect(plan.totalShares).toBe(300_000);
    expect(plan.pctOfFullyDiluted).toBe(3);
    expect(plan.pctAfter).toBe(3);
    expect(plan.grants.map((g) => g.id)).toEqual(['plan-1', 'plan-2', 'plan-3']);
    expect(plan.grants.map((g) => g.holder)).toEqual(['CTO', 'Senior engineer', 'Designer']);
    expect(plan.grants.every((g) => g.kind === 'employee' && g.afterRound === false)).toBe(true);
  });

  it('the pool covers the plan: pool 2,000,000 -> 1,700,000, no dilution, fully diluted unchanged', () => {
    expect(plan.pool).toEqual({
      before: 2_000_000,
      used: 300_000,
      after: 1_700_000,
      shortfall: 0,
      sufficient: true,
      pctUsed: 15,
      pctBefore: 20,
      pctAfter: 17,
    });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 10_000_000, fullyDilutedAfter: 10_000_000, newSharesIssued: 0 });
    expect(plan.before.fullyDilutedShares).toBe(10_000_000);
    expect(plan.before.roundName).toBeNull();
    expect(plan.after.roundName).toBeNull();
    expect(plan.added).toEqual([{ holder: 'Options granted', shares: 300_000, pct: 3 }]);
    expect(plan.removed).toEqual([]);
    const ana = plan.holders.find((h) => h.holder === 'Ana')!;
    expect(ana).toMatchObject({ beforeShares: 6_000_000, afterShares: 6_000_000, deltaShares: 0, deltaPct: 0 });
    expect(ana.beforePct).toBeCloseTo(60, 9);
    expect(ana.afterPct).toBeCloseTo(60, 9);
    const pool = plan.holders.find((h) => h.holder === 'Option pool (unissued)')!;
    expect(pool).toMatchObject({ beforeShares: 2_000_000, afterShares: 1_700_000, deltaShares: -300_000 });
    expect(pool.beforePct).toBeCloseTo(20, 9);
    expect(pool.afterPct).toBeCloseTo(17, 9);
    expect(pool.deltaPct).toBeCloseTo(-3, 9);
    expect(plan.warnings).toEqual([]);
  });

  it('vests over 48 months with a 12-month cliff from asOf, the same as vestingSchedule', () => {
    const cto = plan.grants[0]!;
    expect(cto.strikePrice).toBe(0);
    expect(cto.grantDate).toBe('2026-12-28');
    expect(cto.totalMonths).toBe(48);
    expect(cto.cliffMonths).toBe(12);
    expect(cto.cliffDate).toBe('2027-12-28');
    expect(cto.vestedAtAsOf).toBe(0);
    expect(cto.unvestedAtAsOf).toBe(200_000);
    expect(cto.schedule).toHaveLength(37);
    expect(cto.schedule[0]).toEqual({ date: '2027-12-28', vested: 50_000 });
    expect(cto.schedule[cto.schedule.length - 1]).toEqual({ date: '2030-12-28', vested: 200_000 });
    expect(plan.grants[1]!.schedule[0]).toEqual({ date: '2027-12-28', vested: 6_250 });
    expect(plan.grants[2]!.schedule[0]).toEqual({ date: '2027-12-28', vested: 18_750 });
    // No separate vesting math: each grant matches vestingSchedule on its own.
    for (const g of plan.grants) {
      const vs = vestingSchedule(
        { holders: [], optionGrants: [{ id: g.id, holder: g.holder, shares: g.shares, strikePrice: 0, grantDate: g.grantDate!, totalMonths: 48, cliffMonths: 12 }] },
        { asOf: AS_OF },
      );
      expect(g.vestedAtAsOf).toBe(vs.grants[0]!.vestedAtAsOf);
      expect(g.schedule).toEqual(vs.grants[0]!.schedule);
    }
  });
});

describe('planOptionGrants: pool shortfall, no pool, and plain optionsGranted', () => {
  it('a plan larger than the pool floors the pool at 0 and adds the shortfall to fully diluted shares', () => {
    const saved: CapTableInput = {
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 4_500_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 4_500_000 },
      ],
      optionPoolAvailable: 100_000,
    };
    // 9,100,000 fully diluted before; 150,000 granted out of a 100,000 pool -> 9,150,000 after (+50,000).
    const plan = planOptionGrants(saved, { grants: [{ name: 'Engineer', shares: 150_000 }], asOf: AS_OF });
    expect(plan.pool).toEqual({
      before: 100_000,
      used: 150_000,
      after: 0,
      shortfall: 50_000,
      sufficient: false,
      pctUsed: 150,
      pctBefore: 1.1,
      pctAfter: 0,
    });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 9_100_000, fullyDilutedAfter: 9_150_000, newSharesIssued: 50_000 });
    expect(plan.grants[0]).toMatchObject({ shares: 150_000, pctOfFullyDiluted: 1.6484, pctAfter: 1.6393 });
    expect(plan.pctOfFullyDiluted).toBe(1.6484);
    expect(plan.pctAfter).toBe(1.6393);
    const ana = plan.holders.find((h) => h.holder === 'Ana')!;
    expect(ana.beforePct).toBeCloseTo((4_500_000 / 9_100_000) * 100, 9);
    expect(ana.afterPct).toBeCloseTo((4_500_000 / 9_150_000) * 100, 9);
    expect(ana.deltaShares).toBe(0);
    expect(ana.deltaPct).toBeCloseTo((4_500_000 / 9_150_000) * 100 - (4_500_000 / 9_100_000) * 100, 9);
    expect(plan.added).toEqual([{ holder: 'Options granted', shares: 150_000, pct: (150_000 / 9_150_000) * 100 }]);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain('more than the 100,000 shares in the unissued option pool');
    expect(plan.warnings[0]).toContain('50,000-share shortfall raises fully diluted shares by 50,000');
  });

  it('a cap table with no unissued pool dilutes existing holders by every planned share and warns', () => {
    const saved: CapTableInput = {
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 9_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 1_000_000 },
      ],
    };
    const plan = planOptionGrants(saved, { grants: [{ name: 'Engineer', shares: 100_000 }], asOf: AS_OF });
    expect(plan.pool).toEqual({ before: 0, used: 100_000, after: 0, shortfall: 100_000, sufficient: false, pctUsed: null, pctBefore: 0, pctAfter: 0 });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 10_000_000, fullyDilutedAfter: 10_100_000, newSharesIssued: 100_000 });
    expect(plan.grants[0]).toMatchObject({ pctOfFullyDiluted: 1, pctAfter: 0.9901 });
    const ana = plan.holders.find((h) => h.holder === 'Ana')!;
    expect(ana.beforePct).toBeCloseTo(90, 9);
    expect(ana.afterPct).toBeCloseTo((9_000_000 / 10_100_000) * 100, 9);
    expect(ana.deltaPct).toBeCloseTo((9_000_000 / 10_100_000) * 100 - 90, 9);
    expect(plan.warnings).toEqual([
      'The saved cap table has no unissued option pool: all 100,000 planned shares add to fully diluted shares and dilute existing holders. Add optionPoolAvailable in cap_table_modeler to reserve shares for these grants.',
    ]);
  });

  it('keeps a plain optionsGranted total (no optionGrants list) as granted options beside the plan', () => {
    const saved: CapTableInput = {
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionsGranted: 500_000,
      optionPoolAvailable: 500_000,
    };
    // 6M + 2M + 500k options + 500k pool = 9,000,000 fully diluted.
    const plan = planOptionGrants(saved, { grants: [{ name: 'Advisor', shares: 100_000, kind: 'advisor' }], asOf: AS_OF });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 9_000_000, fullyDilutedAfter: 9_000_000, newSharesIssued: 0 });
    expect(plan.pool).toEqual({ before: 500_000, used: 100_000, after: 400_000, shortfall: 0, sufficient: true, pctUsed: 20, pctBefore: 5.56, pctAfter: 4.44 });
    const options = plan.holders.find((h) => h.holder === 'Options granted')!;
    expect(options).toMatchObject({ beforeShares: 500_000, afterShares: 600_000, deltaShares: 100_000 });
    expect(options.beforePct).toBeCloseTo((500_000 / 9_000_000) * 100, 9);
    expect(options.afterPct).toBeCloseTo((600_000 / 9_000_000) * 100, 9);
    expect(plan.grants[0]).toMatchObject({ kind: 'advisor', pctOfFullyDiluted: 1.1111, pctAfter: 1.1111 });
    expect(plan.warnings).toEqual([
      'The saved cap table records 500,000 options granted as a total (no individual grants); the planner keeps them as granted options (strike 0) and adds the plan beside them.',
    ]);
    // The plan is priced on the same cap table as cap_table_modeler would give with the carried grant.
    const after = computeCapTable({ ...saved, optionGrants: [{ holder: 'Options granted', shares: 500_000, strikePrice: 0 }, { holder: 'Advisor', shares: 100_000, strikePrice: 0 }], optionPoolAvailable: 400_000 });
    expect(plan.totals.fullyDilutedAfter).toBe(after.totalAfter);
  });

  it('rounds a pct-derived share count to whole shares and reports the resulting percent', () => {
    const saved: CapTableInput = {
      holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 5_000_001 }],
      optionPoolAvailable: 5_000_000,
    };
    // 10,000,001 fully diluted; 0.33333% = 33,333.003... -> 33,333 shares.
    const plan = planOptionGrants(saved, { grants: [{ name: 'Designer', pct: 0.33333 }], asOf: AS_OF });
    expect(plan.grants[0]).toMatchObject({ shares: 33_333, requestedPct: 0.33333, pctOfFullyDiluted: 0.3333, pctAfter: 0.3333 });
    expect(plan.pool.after).toBe(4_966_667);
    expect(plan.totals.fullyDilutedAfter).toBe(10_000_001);
  });
});

describe('planOptionGrants: saved priced round, strike default and afterRound grants', () => {
  // Ana 8M and a 500k pool; Seed: pre 8M, investment 2M, price 0.941176..., 2.125M new shares -> 10,625,000 FD.
  const saved: CapTableInput = {
    holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 8_000_000 }],
    optionPoolAvailable: 500_000,
    round: { name: 'Seed', investor: 'Acme', preMoney: 8_000_000, investment: 2_000_000 },
  };

  it('defaults the strike to the saved round price per share and keeps the round unchanged', () => {
    const plan = planOptionGrants(saved, { grants: [{ name: 'Engineer', shares: 100_000 }], asOf: AS_OF });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 10_625_000, fullyDilutedAfter: 10_625_000, newSharesIssued: 0 });
    expect(plan.before.roundName).toBe('Seed');
    expect(plan.after.roundName).toBe('Seed');
    expect(plan.grants[0]!.strikePrice).toBeCloseTo(8_000_000 / 8_500_000, 12);
    expect(plan.grants[0]).toMatchObject({ pctOfFullyDiluted: 0.9412, pctAfter: 0.9412 });
    expect(plan.pool).toEqual({ before: 500_000, used: 100_000, after: 400_000, shortfall: 0, sufficient: true, pctUsed: 20, pctBefore: 4.71, pctAfter: 3.76 });
    const pool = plan.holders.find((h) => h.holder === 'Option pool (unissued)')!;
    expect(pool).toMatchObject({ beforeShares: 500_000, afterShares: 400_000, deltaShares: -100_000 });
    expect(plan.warnings).toEqual([]);
  });

  it('uses a plan or grant strikePrice before the round price', () => {
    const plan = planOptionGrants(
      saved,
      { grants: [{ name: 'A', shares: 10_000 }, { name: 'B', shares: 10_000, strikePrice: 0.25 }], strikePrice: 0.5, asOf: AS_OF },
    );
    expect(plan.grants.map((g) => g.strikePrice)).toEqual([0.5, 0.25]);
  });

  it('with a fixed poolTopUp, shares granted beyond the unissued pool before the round dilute; the warning names the fixed top-up', () => {
    // Ana 6M + Ben 2M, 100k unissued pool; Seed $20M pre / $4M with a fixed 400k top-up: pre-money 8.5M shares,
    // price $2.3529, 1.7M new shares -> 10.2M fully diluted before the plan (pool 500k = 100k + 400k).
    // A 300k grant before the round lowers optionPoolAvailable to 0: the 200k beyond the 100k pool are not
    // covered by the fixed top-up (still 400k), so they count before the round: pre-money 8.7M, new shares
    // 1.74M -> 10.44M fully diluted, +240,000 (200k uncovered + 40k to the new investor on the higher price base).
    const fixed: CapTableInput = {
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionPoolAvailable: 100_000,
      round: { name: 'Seed', investor: 'Lead', preMoney: 20_000_000, investment: 4_000_000, poolTopUp: { shares: 400_000 } },
    };
    const plan = planOptionGrants(fixed, { grants: [{ name: 'Engineer', shares: 300_000 }], asOf: AS_OF });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 10_200_000, fullyDilutedAfter: 10_440_000, newSharesIssued: 240_000 });
    expect(plan.pool).toEqual({ before: 500_000, used: 300_000, after: 400_000, shortfall: 0, sufficient: true, pctUsed: 60, pctBefore: 4.9, pctAfter: 3.83 });
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain('before the saved Seed but the saved unissued option pool holds only 100,000');
    expect(plan.warnings[0]).toContain('fixed option pool top-up (400,000 shares, unchanged by the plan)');
    expect(plan.warnings[0]).toContain('fully diluted shares rise by 240,000');
    expect(plan.warnings[0]).not.toContain('pool target');
    // The cap table effect matches computeCapTable on the same what-if cap table (no separate math).
    const direct = computeCapTable({ ...fixed, optionGrants: [{ id: 'plan-1', holder: 'Engineer', shares: 300_000, strikePrice: 0 }], optionPoolAvailable: 0, asOf: AS_OF });
    expect(direct.totalAfter).toBe(plan.totals.fullyDilutedAfter);
  });

  it('with a percent pool target (targetPoolPct or poolTopUp.percentOfPost), the round tops the pool up again and the warning says so', () => {
    // Ana 8M, 400k unissued pool; Seed $24M pre / $6M with a 10% post-money pool target: fully diluted
    // 11,428,571.43 before (pool 1,142,857.14). A 300k grant before the round is covered by the target: pool
    // 1,185,714.29 after, fully diluted 11,857,142.86 (+428,571.43 = 300k grant + 42,857.14 more pool + 85,714.29
    // more new investor shares on the higher price base).
    for (const round of [
      { name: 'Seed', investor: 'Lead', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
      { name: 'Seed', investor: 'Lead', preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 } },
    ]) {
      const target: CapTableInput = { holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 8_000_000 }], optionPoolAvailable: 400_000, round };
      const plan = planOptionGrants(target, { grants: [{ name: 'Engineer', shares: 300_000 }], asOf: AS_OF });
      expect(plan.totals.newSharesIssued).toBeCloseTo(428_571.4286, 3);
      expect(plan.pool.shortfall).toBe(0);
      expect(plan.pool.after).toBeCloseTo(1_185_714.2857, 3);
      expect(plan.warnings).toEqual([
        "The plan raises fully diluted shares by 428,571 and dilutes existing holders: the saved round's option pool target tops the pool up again for the shares the plan uses.",
      ]);
    }
  });

  it('an afterRound grant comes out of the post-round pool and does not change fully diluted shares', () => {
    // Before: sPre 8M + 2M pool = 10M, price 0.8, 2.5M new shares -> 12.5M fully diluted; pool after the round 2M.
    const withPool: CapTableInput = { ...saved, optionPoolAvailable: 2_000_000 };
    const plan = planOptionGrants(withPool, { grants: [{ name: 'Future hire', shares: 1_000_000, afterRound: true }], asOf: AS_OF });
    expect(plan.totals).toEqual({ fullyDilutedBefore: 12_500_000, fullyDilutedAfter: 12_500_000, newSharesIssued: 0 });
    expect(plan.pool).toEqual({ before: 2_000_000, used: 1_000_000, after: 1_000_000, shortfall: 0, sufficient: true, pctUsed: 50, pctBefore: 16, pctAfter: 8 });
    expect(plan.grants[0]).toMatchObject({ afterRound: true, shares: 1_000_000, pctOfFullyDiluted: 8, pctAfter: 8, strikePrice: 0.8 });
    expect(plan.warnings).toEqual([]);
  });

  it('refuses afterRound grants larger than the post-round pool with a clear error', () => {
    expect(() => planOptionGrants(saved, { grants: [{ name: 'Too big', shares: 2_500_000, afterRound: true }], asOf: AS_OF })).toThrow(
      /Option grants made after Seed closed total 2,500,000 shares, more than the 500,000 unissued pool the round leaves/,
    );
  });

  it('treats afterRound as a grant today when no priced round is saved, with a warning', () => {
    const plan = planOptionGrants(BASE, { grants: [{ name: 'Hire', shares: 100_000, afterRound: true }], asOf: AS_OF });
    expect(plan.totals.fullyDilutedAfter).toBe(10_000_000);
    expect(plan.pool.after).toBe(1_900_000);
    expect(plan.grants[0]!.afterRound).toBe(false);
    expect(plan.warnings).toEqual([
      'Grant "Hire" is marked afterRound, but the saved cap table has no priced round: it is treated as a grant today and comes out of the unissued pool now.',
    ]);
  });
});

describe('planOptionGrants: vesting terms, no vesting, overrides and single-line names', () => {
  const saved: CapTableInput = {
    holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 8_000_000 }],
    optionPoolAvailable: 2_000_000,
  };
  const asOf = '2027-07-01';

  it('supports no vesting, a six-month grant, a grant inside its cliff and plan-level defaults', () => {
    const plan = planOptionGrants(saved, {
      grants: [
        { name: 'No vest', shares: 100_000, totalMonths: 0 },
        { name: 'Six months in', shares: 120_000, grantDate: '2027-01-01', totalMonths: 12, cliffMonths: 0 },
        { name: 'In cliff', shares: 48_000, grantDate: '2027-01-01', totalMonths: 48, cliffMonths: 12 },
        { name: 'Custom', shares: 24_000 },
      ],
      vesting: { grantDate: '2026-12-28', totalMonths: 24, cliffMonths: 6 },
      asOf,
    });
    const [noVest, six, cliff, custom] = plan.grants;
    expect(noVest).toMatchObject({ grantDate: null, totalMonths: null, cliffMonths: null, cliffDate: null, vestedAtAsOf: 100_000, unvestedAtAsOf: 0, schedule: [] });
    expect(six).toMatchObject({ grantDate: '2027-01-01', totalMonths: 12, cliffMonths: 0, cliffDate: null, vestedAtAsOf: 60_000, unvestedAtAsOf: 60_000 });
    expect(six!.schedule).toHaveLength(12);
    expect(six!.schedule[0]).toEqual({ date: '2027-02-01', vested: 10_000 });
    expect(six!.schedule[5]).toEqual({ date: '2027-07-01', vested: 60_000 });
    expect(six!.schedule[11]).toEqual({ date: '2028-01-01', vested: 120_000 });
    expect(cliff).toMatchObject({ cliffDate: '2028-01-01', vestedAtAsOf: 0, unvestedAtAsOf: 48_000 });
    expect(cliff!.schedule).toHaveLength(37);
    expect(cliff!.schedule[0]).toEqual({ date: '2028-01-01', vested: 12_000 });
    expect(custom).toMatchObject({ grantDate: '2026-12-28', totalMonths: 24, cliffMonths: 6, cliffDate: '2027-06-28', vestedAtAsOf: 6_000, unvestedAtAsOf: 18_000 });
    expect(custom!.schedule).toHaveLength(19);
    expect(custom!.schedule[0]).toEqual({ date: '2027-06-28', vested: 6_000 });
  });

  it('collapses whitespace in names and keeps planned grant ids clear of saved grant ids', () => {
    const withGrant: CapTableInput = {
      holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 1_000_000 }],
      optionPoolAvailable: 500_000,
      optionGrants: [{ id: 'plan-1', holder: 'Ana', shares: 100_000, strikePrice: 1, grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
    };
    const plan = planOptionGrants(withGrant, { grants: [{ name: '  Senior \n  Engineer ', shares: 20_000 }], asOf: AS_OF });
    expect(plan.grants[0]!.holder).toBe('Senior Engineer');
    expect(plan.grants[0]!.id).toBe('plan-1-1');
    const options = plan.holders.find((h) => h.holder === 'Options granted')!;
    expect(options).toMatchObject({ beforeShares: 100_000, afterShares: 120_000, deltaShares: 20_000 });
  });

  it('matches computeCapTable on the what-if cap table and does not mutate the saved input', () => {
    const snapshot = JSON.stringify(BASE);
    const plan = planOptionGrants(BASE, { grants: [{ name: 'A', shares: 100_000 }, { name: 'B', pct: 0.5 }], asOf: AS_OF });
    expect(JSON.stringify(BASE)).toBe(snapshot);
    const after = computeCapTable({
      ...BASE,
      optionGrants: [
        { id: 'plan-1', holder: 'A', shares: 100_000, strikePrice: 0 },
        { id: 'plan-2', holder: 'B', shares: 50_000, strikePrice: 0 },
      ],
      optionPoolAvailable: BASE.optionPoolAvailable! - 150_000,
      asOf: AS_OF,
    });
    expect(plan.totals.fullyDilutedAfter).toBe(after.totalAfter);
    expect(plan.after.holders.map((h) => [h.holder, h.shares])).toEqual(after.rows.map((r) => [r.name, r.sharesAfter]));
  });
});

describe('planOptionGrants: bad input throws a clear Error naming the field', () => {
  const one = (grants: unknown, extra: Record<string, unknown> = {}) => () => planOptionGrants(BASE, { grants: grants as never, asOf: AS_OF, ...extra });

  it('refuses a missing, empty or oversized grant list', () => {
    expect(() => planOptionGrants(BASE, null as never)).toThrow('Pass grants: a list of 1 to 50 planned option grants (name, and shares or pct).');
    expect(() => planOptionGrants(BASE, {} as never)).toThrow('grants must be a list of 1 to 50 planned option grants.');
    expect(one([])).toThrow('Give at least 1 planned grant.');
    expect(one(Array.from({ length: MAX_PLAN_GRANTS + 1 }, () => ({ name: 'Dev', shares: 1 })))).toThrow('At most 50 planned grants can be planned at once (got 51).');
    expect(one(['Dev'])).toThrow('grants[0] must be an object with a name and shares or pct.');
  });

  it('refuses bad names, shares, pct, strikes, kinds and afterRound', () => {
    expect(one([{ name: '', shares: 1 }])).toThrow('grants[0].name must be a name (1 to 80 characters).');
    expect(one([{ name: '   ', shares: 1 }])).toThrow('grants[0].name must be a name (1 to 80 characters).');
    expect(one([{ name: 'x'.repeat(81), shares: 1 }])).toThrow('grants[0].name must be a name (1 to 80 characters).');
    expect(one([{ name: 'Dev', shares: 0 }])).toThrow('grants[0].shares must be a whole number of shares from 1 to 10,000,000,000,000; got 0.');
    expect(one([{ name: 'Dev', shares: -5 }])).toThrow('grants[0].shares must be a whole number of shares from 1 to 10,000,000,000,000; got -5.');
    expect(one([{ name: 'Dev', shares: 1.5 }])).toThrow('grants[0].shares must be a whole number of shares from 1 to 10,000,000,000,000; got 1.5.');
    expect(one([{ name: 'Dev', shares: 1e14 }])).toThrow('grants[0].shares must be a whole number of shares from 1 to 10,000,000,000,000; got 100000000000000.');
    expect(one([{ name: 'Dev', pct: 0 }])).toThrow('grants[0].pct must be a number more than 0 and at most 100; got 0.');
    expect(one([{ name: 'Dev', pct: -1 }])).toThrow('grants[0].pct must be a number more than 0 and at most 100; got -1.');
    expect(one([{ name: 'Dev', pct: 100.5 }])).toThrow('grants[0].pct must be a number more than 0 and at most 100; got 100.5.');
    expect(one([{ name: 'Dev', shares: 1, pct: 1 }])).toThrow('grants[0]: give shares or pct, not both.');
    expect(one([{ name: 'Dev' }])).toThrow('grants[0]: give shares or pct (a percent of fully diluted shares).');
    expect(one([{ name: 'Dev', shares: 1, strikePrice: -1 }])).toThrow('grants[0].strikePrice must be a number from 0 to 1000000000000; got -1.');
    expect(() => planOptionGrants(BASE, { grants: [{ name: 'Dev', shares: 1 }], strikePrice: -1, asOf: AS_OF })).toThrow('strikePrice must be a number from 0 to 1000000000000; got -1.');
    expect(one([{ name: 'Dev', shares: 1, kind: 'intern' }])).toThrow('grants[0].kind must be founder, investor, employee, advisor or other.');
    expect(one([{ name: 'Dev', shares: 1, afterRound: 'yes' }])).toThrow('grants[0].afterRound must be true or false.');
  });

  it('refuses bad dates, months, cliffs and asOf', () => {
    expect(one([{ name: 'Dev', shares: 1, grantDate: '2026-02-30' }])).toThrow('grants[0].grantDate must be a real YYYY-MM-DD calendar date; got "2026-02-30".');
    expect(one([{ name: 'Dev', shares: 1, grantDate: '1969-12-31' }])).toThrow('grants[0].grantDate must be from 1970-01-01 to 2100-12-31; got 1969-12-31.');
    expect(one([{ name: 'Dev', shares: 1, totalMonths: 601 }])).toThrow('grants[0].totalMonths must be a whole number from 0 to 600; got 601.');
    expect(one([{ name: 'Dev', shares: 1, totalMonths: -1 }])).toThrow('grants[0].totalMonths must be a whole number from 0 to 600; got -1.');
    expect(one([{ name: 'Dev', shares: 1, cliffMonths: 1.5 }])).toThrow('grants[0].cliffMonths must be a whole number from 0 to 600; got 1.5.');
    expect(one([{ name: 'Dev', shares: 1, totalMonths: 12, cliffMonths: 13 }])).toThrow('grants[0].cliffMonths (13) cannot be more than its totalMonths (12).');
    expect(one([{ name: 'Dev', shares: 1, totalMonths: 0, cliffMonths: 12 }])).toThrow('grants[0].cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.');
    expect(one([{ name: 'Dev', shares: 1 }], { vesting: 'x' })).toThrow('vesting must be an object with optional grantDate, totalMonths and cliffMonths.');
    expect(one([{ name: 'Dev', shares: 1 }], { vesting: { totalMonths: 12, cliffMonths: 13 } })).toThrow('vesting.cliffMonths (13) cannot be more than vesting.totalMonths (12).');
    expect(one([{ name: 'Dev', shares: 1 }], { vesting: { totalMonths: 0, cliffMonths: 12 } })).toThrow('vesting.cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.');
    expect(one([{ name: 'Dev', shares: 1 }], { vesting: { grantDate: 'soon' } })).toThrow('vesting.grantDate must be a real YYYY-MM-DD calendar date; got "soon".');
    expect(() => planOptionGrants(BASE, { grants: [{ name: 'Dev', shares: 1 }], asOf: 'nope' })).toThrow('asOf must be a YYYY-MM-DD date.');
    expect(() => planOptionGrants(BASE, { grants: [{ name: 'Dev', shares: 1 }], asOf: '2150-01-01' })).toThrow('asOf 2150-01-01 is outside 1970-01-01 to 2100-12-31. Check the year.');
  });

  it('refuses a pct that rounds to 0 shares and an empty saved cap table', () => {
    expect(one([{ name: 'Tiny', pct: 0.000001 }])).toThrow(
      "grants[0] (Tiny): pct 0.000001% of the saved cap table's 10,000,000 fully diluted shares rounds to 0 shares; raise pct or give shares.",
    );
    expect(() => planOptionGrants({ holders: [] }, { grants: [{ name: 'Dev', shares: 10 }], asOf: AS_OF })).toThrow('The cap table needs at least one holder with shares.');
  });
});

/**
 * What the view's Grant planner ("Add … to my option grants") saves: the plan's grants as option grants (the
 * outcomes already carry the resolved shares, strike, vesting and after-round setting), a saved plain
 * `optionsGranted` total with no grants carried as one grant as `planOptionGrants` models it, and the unissued
 * pool lowered by the shares granted before the saved round (every share when no priced round is saved).
 */
function appliedCapTable(saved: CapTableInput, plan: EquityGrantPlan): CapTableInput {
  const existing = saved.optionGrants ?? [];
  const hasGrants = existing.some((g) => (Number(g.shares) || 0) > 0);
  const plain = hasGrants ? 0 : Math.max(0, Number(saved.optionsGranted) || 0);
  const round = saved.round;
  const hasRound = !!round && (Number(round.preMoney) || 0) > 0 && (Number(round.investment) || 0) > 0;
  const carried: OptionGrant[] = plain > 0 ? [{ id: 'options-granted-carried', holder: 'Options granted', shares: plain, strikePrice: 0 }] : [];
  const planned: OptionGrant[] = plan.grants.map((g) => ({
    id: g.id,
    holder: g.holder,
    shares: g.shares,
    strikePrice: g.strikePrice,
    kind: g.kind,
    ...(g.afterRound ? { afterRound: true } : {}),
    ...(g.totalMonths !== null && g.totalMonths > 0 && g.grantDate !== null ? { grantDate: g.grantDate, totalMonths: g.totalMonths, cliffMonths: g.cliffMonths ?? 0 } : {}),
  }));
  const fromAvailable = plan.grants.reduce((t, g) => t + (!(hasRound && g.afterRound) ? g.shares : 0), 0);
  return {
    ...saved,
    optionGrants: [...existing, ...carried, ...planned],
    ...(plain > 0 ? { optionsGranted: 0 } : {}),
    ...(fromAvailable > 0 ? { optionPoolAvailable: Math.max(0, (Number(saved.optionPoolAvailable) || 0) - fromAvailable) } : {}),
    asOf: plan.asOf,
  };
}

/** The saved cap table after a plan: the same fully diluted shares, unissued pool and ownership as the plan's after side. */
function expectAppliedMatchesPlan(saved: CapTableInput, plan: EquityGrantPlan): void {
  const after = computeCapTable(appliedCapTable(saved, plan));
  expect(after.totalAfter).toBeCloseTo(plan.totals.fullyDilutedAfter, 6);
  const poolRow = after.rows.find((r) => r.name === 'Option pool (unissued)');
  if (plan.pool.after > 0 || plan.pool.before > 0) expect(poolRow?.sharesAfter ?? 0).toBeCloseTo(plan.pool.after, 6);
  for (const h of plan.after.holders) {
    const row = after.rows.find((r) => r.name === h.holder);
    if (row) expect(row.sharesAfter, h.holder).toBeCloseTo(h.shares, 6);
  }
}

describe('planOptionGrants: applying a plan to the saved cap table gives the plan\'s after state (round 48, the view\'s Save)', () => {
  it('with no round: the planned grants and the lowered pool are the plan\'s after side', () => {
    const plan = planOptionGrants(
      BASE,
      {
        grants: [
          { name: 'CTO', pct: 2 },
          { name: 'Designer', shares: 75_000, strikePrice: 1.5, totalMonths: 24, cliffMonths: 6 },
          { name: 'Flat', shares: 10_000, totalMonths: 0 },
        ],
        vesting: { totalMonths: 48, cliffMonths: 12 },
        asOf: AS_OF,
      },
      { today: AS_OF },
    );
    expectAppliedMatchesPlan(BASE, plan);
    // The saved grants by hand: 2% = 200,000; 75,000; 10,000; the pool drops by all 285,000.
    const applied = appliedCapTable(BASE, plan);
    expect(applied.optionPoolAvailable).toBe(2_000_000 - 285_000);
    expect(applied.optionGrants!.map((g) => [g.id, g.holder, g.shares, g.totalMonths ?? null])).toEqual([
      ['plan-1', 'CTO', 200_000, 48],
      ['plan-2', 'Designer', 75_000, 24],
      ['plan-3', 'Flat', 10_000, null],
    ]);
  });

  it('a saved plain optionsGranted total is carried as a grant, so it stays granted options, and a percent pool top-up still matches', () => {
    const saved: CapTableInput = {
      holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 4_000_000 }],
      optionsGranted: 500_000,
      optionPoolAvailable: 300_000,
      round: { name: 'Seed', investor: 'Lead', preMoney: 12_000_000, investment: 3_000_000, targetPoolPct: 10 },
    };
    const plan = planOptionGrants(saved, { grants: [{ name: 'Engineer', shares: 400_000, strikePrice: 1.25 }, { name: 'Advisor', pct: 0.5 }], asOf: AS_OF }, { today: AS_OF });
    expect(plan.warnings.some((w) => /records 500,000 options granted as a total/.test(w))).toBe(true);
    const applied = appliedCapTable(saved, plan);
    expect(applied.optionsGranted).toBe(0);
    expect(applied.optionGrants![0]).toEqual({ id: 'options-granted-carried', holder: 'Options granted', shares: 500_000, strikePrice: 0 });
    expect(applied.optionPoolAvailable).toBe(0);
    expectAppliedMatchesPlan(saved, plan);
  });

  it('a fixed pool top-up and an after-round grant still match the plan\'s after side', () => {
    const saved: CapTableInput = {
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionPoolAvailable: 500_000,
      round: { name: 'Seed', investor: 'Lead', preMoney: 10_000_000, investment: 2_500_000, poolTopUp: { shares: 250_000 } },
    };
    const plan = planOptionGrants(
      saved,
      { grants: [{ name: 'Before', shares: 700_000, afterRound: false }, { name: 'After', shares: 120_000, afterRound: true, totalMonths: 36, cliffMonths: 12 }], asOf: AS_OF },
      { today: AS_OF },
    );
    const applied = appliedCapTable(saved, plan);
    // 700,000 before the round lowers the 500,000 pool to 0; the after-round grant does not lower optionPoolAvailable.
    expect(applied.optionPoolAvailable).toBe(0);
    expect(applied.optionGrants!.find((g) => g.holder === 'After')!.afterRound).toBe(true);
    expectAppliedMatchesPlan(saved, plan);
  });

  it('saved individual grants keep their plan ids clear of the saved ones and match the plan', () => {
    const saved: CapTableInput = {
      holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 1_000_000 }],
      optionPoolAvailable: 500_000,
      optionGrants: [{ id: 'plan-1', holder: 'Ana', shares: 100_000, strikePrice: 1 }],
    };
    const plan = planOptionGrants(saved, { grants: [{ name: 'Senior Engineer', shares: 20_000 }], asOf: AS_OF }, { today: AS_OF });
    const applied = appliedCapTable(saved, plan);
    expect(applied.optionGrants!.map((g) => g.id)).toEqual(['plan-1', 'plan-1-1']);
    expect(applied.optionsGranted).toBeUndefined();
    expect(applied.optionPoolAvailable).toBe(480_000);
    expectAppliedMatchesPlan(saved, plan);
  });
});
