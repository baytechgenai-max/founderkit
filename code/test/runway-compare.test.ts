/**
 * Runway plan comparison (compareRunwayPlans, 2026-12-24, round 33): two plans run through the same
 * simulateRunway as the runway simulator, with the hand-checked runway months, cash-out month, cash at the
 * horizon, total burn and first cash-flow-positive month, and the B minus A differences.
 */
import { describe, expect, it } from 'vitest';
import { compareRunwayPlans, simulateRunway, type RunwayInput } from '../src/runway';

/** $600K in the bank, $60K/month burn ($50K payroll + $10K opex), nothing else, 24 months from 2026-12. */
const BASE: RunwayInput = {
  cash: 600_000,
  monthlyRevenue: 0,
  revenueGrowthPct: 0,
  grossMarginPct: 100,
  monthlyPayroll: 50_000,
  monthlyOpex: 10_000,
  opexGrowthPct: 0,
  hires: [],
  raises: [],
  oneOffs: [],
  horizonMonths: 24,
  startMonth: '2026-12',
  currency: 'USD',
};

describe('compareRunwayPlans: the base plan', () => {
  it('runs $600K at $60K a month for 10.0 months, out in month 11 (2027-10), -$840K at month 24', () => {
    const r = simulateRunway(BASE);
    expect(r.runwayMonths).toBe(10);
    expect(r.cashOutMonth).toBe(11);
    expect(r.cashOutLabel).toBe('2027-10');
    expect(r.endCash).toBe(-840_000);
    expect(r.totalRaised).toBe(0);
    expect(r.status).toBe('default-dead');
    const cmp = compareRunwayPlans(BASE, BASE);
    expect(cmp.a).toEqual({
      horizonMonths: 24,
      runwayMonths: 10,
      cashOutMonth: 11,
      cashOutLabel: '2027-10',
      endCash: -840_000,
      status: 'default-dead',
      defaultAlive: false,
      totalRaised: 0,
      totalBurn: 1_440_000, // 24 x $60K
      breakevenMonth: null,
      breakevenLabel: null,
      cashFlowPositiveMonth: null,
    });
    expect(cmp.b).toEqual(cmp.a);
  });
});

describe('compareRunwayPlans: a hire', () => {
  it('a $10K/month hire from month 1 cuts runway to 8.57 months, out in month 9 (2027-08)', () => {
    // $70K/month: $600K / $70K = 8.5714 months; after 8 months $40K is left, so month 9 goes negative.
    const b: RunwayInput = { ...BASE, hires: [{ month: 1, title: 'Engineer', monthlyCost: 10_000 }] };
    const cmp = compareRunwayPlans(BASE, b);
    expect(cmp.b.runwayMonths).toBe(8.57);
    expect(cmp.b.cashOutMonth).toBe(9);
    expect(cmp.b.cashOutLabel).toBe('2027-08');
    expect(cmp.b.endCash).toBe(-1_080_000); // $600K - 24 x $70K
    expect(cmp.b.totalBurn).toBe(1_680_000);
    expect(cmp.b.status).toBe('default-dead');
    expect(cmp.b.defaultAlive).toBe(false);
    expect(cmp.diff).toEqual({
      runwayMonths: -1.43,
      cashOutMonth: -2,
      endCash: -240_000,
      totalRaised: 0,
      totalBurn: 240_000,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'a',
    });
  });

  it('a hire that starts later only costs from its month', () => {
    // Months 1-2 burn $60K ($480K left); from month 3 the burn is $70K. Months 3-8 take $420K,
    // leaving $60K, so month 9 goes negative: runway 8 + 60/70 = 8.857 -> 8.86 months.
    const b: RunwayInput = { ...BASE, hires: [{ month: 3, monthlyCost: 10_000 }] };
    const cmp = compareRunwayPlans(BASE, b);
    expect(cmp.b.runwayMonths).toBe(8.86);
    expect(cmp.b.cashOutMonth).toBe(9);
    expect(cmp.diff.runwayMonths).toBe(-1.14);
    expect(cmp.diff.lastsLonger).toBe('a');
  });
});

describe('compareRunwayPlans: a raise', () => {
  it('a $300K raise in month 6 adds 5.0 months of runway, out in month 16 (2028-03)', () => {
    // $300K left after month 5; month 6 = $300K + $300K - $60K = $540K; $540K / $60K = 9 more months
    // (months 7-15 end at $0), so month 16 is the first negative month: 15.0 months.
    const b: RunwayInput = { ...BASE, raises: [{ month: 6, amount: 300_000, label: 'Bridge' }] };
    const cmp = compareRunwayPlans(BASE, b);
    expect(cmp.b.runwayMonths).toBe(15);
    expect(cmp.b.cashOutMonth).toBe(16);
    expect(cmp.b.cashOutLabel).toBe('2028-03');
    expect(cmp.b.endCash).toBe(-540_000); // $600K + $300K - 24 x $60K
    expect(cmp.b.totalRaised).toBe(300_000);
    expect(cmp.b.totalBurn).toBe(1_440_000); // a raise is not burn
    expect(cmp.diff).toEqual({
      runwayMonths: 5,
      cashOutMonth: 5,
      endCash: 300_000,
      totalRaised: 300_000,
      totalBurn: 0,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'b',
    });
  });

  it('reverses the sign and the winner when the plans swap sides', () => {
    const b: RunwayInput = { ...BASE, raises: [{ month: 6, amount: 300_000 }] };
    const cmp = compareRunwayPlans(b, BASE);
    expect(cmp.diff.runwayMonths).toBe(-5);
    expect(cmp.diff.cashOutMonth).toBe(-5);
    expect(cmp.diff.endCash).toBe(-300_000);
    expect(cmp.diff.totalRaised).toBe(-300_000);
    expect(cmp.diff.totalBurn).toBe(0);
    expect(cmp.diff.lastsLonger).toBe('a');
  });
});

describe('compareRunwayPlans: identical plans', () => {
  it('shows zero difference on every figure and no longer plan', () => {
    const cmp = compareRunwayPlans(BASE, BASE);
    expect(cmp.diff).toEqual({
      runwayMonths: 0,
      cashOutMonth: 0,
      endCash: 0,
      totalRaised: 0,
      totalBurn: 0,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'tie',
    });
  });

  it('shows zero difference for two plans that both last past the horizon', () => {
    const rich: RunwayInput = { ...BASE, cash: 2_000_000 };
    const cmp = compareRunwayPlans(rich, { ...rich });
    expect(cmp.a.status).toBe('beyond-horizon');
    expect(cmp.a.runwayMonths).toBeNull();
    expect(cmp.a.defaultAlive).toBeNull();
    expect(cmp.a.endCash).toBe(560_000); // $2M - 24 x $60K
    expect(cmp.diff).toEqual({
      runwayMonths: 0,
      cashOutMonth: 0,
      endCash: 0,
      totalRaised: 0,
      totalBurn: 0,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'tie',
    });
  });
});

describe('compareRunwayPlans: the first cash-flow-positive month', () => {
  // Costs $50K/month; revenue $30K growing 20%: month 1 burns $20K, month 2 $14K, month 3 $6.8K,
  // month 4 revenue $51.84K covers the costs (burn -$1.84K) -> breakeven month 4 (2027-03).
  const ALIVE: RunwayInput = {
    ...BASE,
    cash: 500_000,
    monthlyRevenue: 30_000,
    revenueGrowthPct: 20,
    monthlyPayroll: 45_000,
    monthlyOpex: 5_000,
    horizonMonths: 12,
  };

  it('reports the breakeven month, default alive, and null runway', () => {
    const cmp = compareRunwayPlans(ALIVE, ALIVE);
    expect(cmp.a.status).toBe('default-alive');
    expect(cmp.a.defaultAlive).toBe(true);
    expect(cmp.a.runwayMonths).toBeNull();
    expect(cmp.a.cashOutMonth).toBeNull();
    expect(cmp.a.breakevenMonth).toBe(4);
    expect(cmp.a.breakevenLabel).toBe('2027-03');
    expect(cmp.a.cashFlowPositiveMonth).toBe(4);
    expect(cmp.a.endCash).toBe(1_087_415.07);
    expect(cmp.a.totalBurn).toBe(-587_415.07); // cash generated over the 12 months
    expect(cmp.diff.lastsLonger).toBe('tie');
  });

  it('a plan that lasts past the horizon beats one that runs out, and the difference is not a number', () => {
    const cmp = compareRunwayPlans(BASE, ALIVE);
    expect(cmp.diff.runwayMonths).toBeNull();
    expect(cmp.diff.cashOutMonth).toBeNull();
    expect(cmp.diff.breakevenMonth).toBeNull();
    expect(cmp.diff.cashFlowPositiveMonth).toBeNull();
    expect(cmp.diff.endCash).toBe(1_927_415.07);
    expect(cmp.diff.totalBurn).toBe(-2_027_415.07);
    expect(cmp.diff.lastsLonger).toBe('b');
    expect(compareRunwayPlans(ALIVE, BASE).diff.lastsLonger).toBe('a');
  });

  it('a plan already cash-flow positive in month 1 is profitable, with negative total burn', () => {
    // Revenue $100K vs costs $30K: $70K/month generated; 12 months = -$840K of net burn.
    const PROFITABLE: RunwayInput = {
      ...BASE,
      cash: 100_000,
      monthlyRevenue: 100_000,
      monthlyPayroll: 20_000,
      monthlyOpex: 10_000,
      horizonMonths: 12,
    };
    const cmp = compareRunwayPlans(PROFITABLE, BASE);
    expect(cmp.a.status).toBe('profitable');
    expect(cmp.a.defaultAlive).toBe(true);
    expect(cmp.a.breakevenMonth).toBe(1);
    expect(cmp.a.breakevenLabel).toBe('2026-12');
    expect(cmp.a.totalBurn).toBe(-840_000);
    expect(cmp.a.endCash).toBe(940_000);
    expect(cmp.a.runwayMonths).toBeNull();
    expect(cmp.diff.totalBurn).toBe(2_280_000); // $1.44M - (-$840K)
    expect(cmp.diff.lastsLonger).toBe('a');
  });
});

describe('compareRunwayPlans: horizons and plans with no numbers', () => {
  it('compares each plan over its own horizon', () => {
    const longer: RunwayInput = { ...BASE, horizonMonths: 36 };
    const cmp = compareRunwayPlans(BASE, longer);
    expect(cmp.a.endCash).toBe(-840_000);
    expect(cmp.b.endCash).toBe(-1_560_000); // $600K - 36 x $60K
    expect(cmp.diff.endCash).toBe(-720_000);
    expect(cmp.diff.totalBurn).toBe(720_000); // 36 x $60K - 24 x $60K
    expect(cmp.diff.runwayMonths).toBe(0); // same runway, same cash-out month
    expect(cmp.diff.lastsLonger).toBe('tie');
  });

  it('a plan with no numbers is not set up and does not win the longer-runway call', () => {
    const blank: RunwayInput = { cash: 0 };
    const cmp = compareRunwayPlans(blank, blank);
    expect(cmp.a.status).toBe('not-started');
    expect(cmp.a.defaultAlive).toBeNull();
    expect(cmp.a.totalBurn).toBe(0);
    expect(cmp.diff.lastsLonger).toBe('tie');
    const vsBase = compareRunwayPlans(BASE, blank);
    expect(vsBase.diff.runwayMonths).toBeNull();
    expect(vsBase.diff.lastsLonger).toBe('a');
    expect(compareRunwayPlans(blank, BASE).diff.lastsLonger).toBe('b');
  });
});
