import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  computeMetrics,
  exitPayouts,
  fmtMoney,
  fmtPct,
  monthLabel,
  pipelineStats,
  requiredRaise,
  runwayScenarios,
  simulateRunway,
  type Investor,
} from '../src/index';

describe('format', () => {
  it('reads a currency code in any case or spacing (the model passes it as text)', () => {
    expect(fmtMoney(1_250_000, 'eur')).toBe('€1.25M');
    expect(fmtMoney(9_500, ' gbp ')).toBe('£9,500');
    expect(fmtMoney(340_000, 'chf')).toBe('CHF 340K');
    expect(fmtMoney(340_000, '')).toBe('$340K');
  });

  it('formats compact money', () => {
    expect(fmtMoney(1_250_000)).toBe('$1.25M');
    expect(fmtMoney(340_000)).toBe('$340K');
    expect(fmtMoney(9_500)).toBe('$9,500');
    expect(fmtMoney(-12_000)).toBe('-$12K');
    expect(fmtMoney(2_000_000_000)).toBe('$2B');
    expect(fmtMoney(5_000_000, 'EUR')).toBe('€5M');
  });

  it('carries rounding into the next unit instead of printing $1000K', () => {
    expect(fmtMoney(999_999)).toBe('$1M');
    expect(fmtMoney(999_499)).toBe('$999K');
    expect(fmtMoney(999_999_999)).toBe('$1B');
    expect(fmtMoney(10_000)).toBe('$10K');
    expect(fmtMoney(-0.4)).toBe('$0');
    expect(fmtMoney(1_500)).toBe('$1,500');
  });

  it('groups amounts past the trillions and never prints "1000000T" or "1e+80T"', () => {
    expect(fmtMoney(999.4e12)).toBe('$999T');
    expect(fmtMoney(999.6e12)).toBe('$1,000T');
    expect(fmtMoney(1.25e15)).toBe('$1,250T');
    expect(fmtMoney(-3.4e16)).toBe('-$34,000T');
    // Past 10^18 a bound in words, never an exponent (optimize round 4).
    expect(fmtMoney(1e18)).toBe('over $1,000,000T');
    expect(fmtMoney(1e92, 'EUR')).toBe('over €1,000,000T');
    expect(fmtMoney(-1e30)).toBe('below -$1,000,000T');
  });
  it('formats percentages without trailing zeros', () => {
    expect(fmtPct(20)).toBe('20%');
    expect(fmtPct(12.34)).toBe('12.3%');
  });
});

describe('runway', () => {
  it('labels months from a start month and rolls over years', () => {
    expect(monthLabel('2026-12', 1)).toBe('2026-12');
    expect(monthLabel('2026-12', 2)).toBe('2027-01');
    expect(monthLabel('2026-12', 14)).toBe('2028-01');
    expect(monthLabel(undefined, 3)).toBe('M3');
    expect(monthLabel('garbage', 3)).toBe('M3');
  });

  it('computes a flat-burn runway exactly', () => {
    const r = simulateRunway({ cash: 1_000_000, monthlyPayroll: 100_000 });
    expect(r.status).toBe('default-dead');
    expect(r.runwayMonths).toBe(10);
    expect(r.cashOutMonth).toBe(11);
    expect(r.months[9]!.cashEnd).toBe(0);
    expect(r.currentNetBurn).toBe(100_000);
  });

  it('computes fractional runway', () => {
    const r = simulateRunway({ cash: 250_000, monthlyPayroll: 100_000 });
    expect(r.runwayMonths).toBe(2.5);
    expect(r.cashOutMonth).toBe(3);
  });

  it('recognizes a profitable company', () => {
    const r = simulateRunway({ cash: 50_000, monthlyRevenue: 200_000, monthlyPayroll: 100_000 });
    expect(r.status).toBe('profitable');
    expect(r.runwayMonths).toBeNull();
    expect(r.breakevenMonth).toBe(1);
  });

  it('detects default alive when growth beats burn before cash runs out', () => {
    const r = simulateRunway({
      cash: 2_000_000,
      monthlyRevenue: 50_000,
      revenueGrowthPct: 10,
      monthlyPayroll: 120_000,
      monthlyOpex: 20_000,
    });
    expect(r.status).toBe('default-alive');
    expect(r.breakevenMonth).toBeGreaterThan(1);
    expect(r.minCash).toBeGreaterThan(0);
  });

  it('applies hires, one-offs and raises in the right month', () => {
    const r = simulateRunway({
      cash: 500_000,
      monthlyPayroll: 50_000,
      hires: [{ month: 3, monthlyCost: 10_000, title: 'Engineer' }],
      oneOffs: [{ month: 2, amount: 25_000, label: 'Legal' }],
      raises: [{ month: 4, amount: 1_000_000, label: 'Seed' }],
      horizonMonths: 6,
    });
    expect(r.months[0]!.cashEnd).toBe(450_000);
    expect(r.months[1]!.cashEnd).toBe(375_000);
    expect(r.months[2]!.payroll).toBe(60_000);
    expect(r.months[2]!.cashEnd).toBe(315_000);
    expect(r.months[3]!.cashEnd).toBe(1_255_000);
    expect(r.totalRaised).toBe(1_000_000);
  });

  it('computes the raise needed for a target runway', () => {
    expect(requiredRaise({ cash: 100_000, monthlyPayroll: 100_000 }, 12)).toBe(1_100_000);
    expect(requiredRaise({ cash: 5_000_000, monthlyPayroll: 100_000 }, 12)).toBe(0);
  });

  it('includes planned hires when computing the raise needed', () => {
    expect(
      requiredRaise({ cash: 0, monthlyPayroll: 10_000, hires: [{ month: 3, monthlyCost: 5_000 }] }, 12),
    ).toBe(170_000);
  });

  it('orders scenarios sensibly', () => {
    const s = runwayScenarios({
      cash: 600_000,
      monthlyRevenue: 30_000,
      revenueGrowthPct: 8,
      monthlyPayroll: 90_000,
      monthlyOpex: 15_000,
    });
    const end = (key: string) => s.find((x) => x.key === key)!.result.endCash;
    expect(s.map((x) => x.key)).toEqual(['base', 'optimistic', 'pessimistic', 'lean']);
    expect(end('optimistic')).toBeGreaterThan(end('base'));
    expect(end('base')).toBeGreaterThan(end('pessimistic'));
    expect(end('lean')).toBeGreaterThan(end('base'));
  });

  it('says the workspace is not set up instead of calling zero everything profitable', () => {
    const r = simulateRunway({ cash: 0, monthlyPayroll: 0, monthlyRevenue: 0 });
    expect(r.status).toBe('not-started');
    expect(r.insights[0]).toMatch(/No numbers yet/);
    // Cash entered but no costs: cash never runs out, and the summary says why.
    const partial = simulateRunway({ cash: 250_000 });
    expect(partial.status).toBe('no-burn');
    expect(partial.insights.join(' ')).toMatch(/No recurring revenue or costs/);
  });

  it('treats one-off cash events as activity and lets them end the runway', () => {
    const r = simulateRunway({ cash: 100_000, oneOffs: [{ month: 1, amount: 200_000 }] });
    expect(r.status).toBe('default-dead');
    expect(r.runwayMonths).toBe(0.5);
    expect(r.insights.join(' ')).toMatch(/No recurring revenue or costs/);
    const funded = simulateRunway({ cash: 100_000, raises: [{ month: 2, amount: 1_000_000 }] });
    expect(funded.status).toBe('no-burn');
    expect(funded.endCash).toBe(1_100_000);
  });

  it('does not label a faster decline as optimistic', () => {
    const s = runwayScenarios({
      cash: 600_000,
      monthlyRevenue: 60_000,
      revenueGrowthPct: -8,
      monthlyPayroll: 70_000,
      monthlyOpex: 10_000,
    });
    const optimistic = s.find((x) => x.key === 'optimistic')!.result;
    const pessimistic = s.find((x) => x.key === 'pessimistic')!.result;
    expect(optimistic.endCash).toBeGreaterThan(pessimistic.endCash);
    expect(optimistic.runwayMonths ?? Infinity).toBeGreaterThanOrEqual(pessimistic.runwayMonths ?? Infinity);
  });

  it('survives junk input', () => {
    const r = simulateRunway({ cash: Number.NaN, horizonMonths: 9999, grossMarginPct: 400 } as never);
    expect(r.months).toHaveLength(120);
    expect(r.input.grossMarginPct).toBe(100);
  });
});

describe('cap table', () => {
  const founders = [
    { name: 'Ada', kind: 'founder' as const, shares: 5_000_000 },
    { name: 'Grace', kind: 'founder' as const, shares: 3_000_000 },
  ];

  it('computes plain ownership with no SAFEs or round', () => {
    const r = computeCapTable({ holders: founders, optionPoolAvailable: 2_000_000 });
    expect(r.totalBefore).toBe(10_000_000);
    expect(r.totalAfter).toBe(10_000_000);
    expect(r.founderPctBefore).toBeCloseTo(80, 9);
    expect(r.founderPctAfter).toBeCloseTo(80, 9);
    expect(r.pricePerShare).toBeNull();
  });

  it('converts a post-money SAFE into amount / cap of the company', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ investor: 'Angel', amount: 1_000_000, cap: 10_000_000 }],
    });
    const safe = r.safeConversions[0]!;
    expect(safe.basis).toBe('cap');
    expect(safe.pctAfter).toBeCloseTo(10, 6);
    expect(safe.shares).toBeCloseTo(1_111_111.111, 2);
    expect(r.founderPctAfter).toBeCloseTo(72, 6);
  });

  it('stacks post-money SAFEs so each still gets amount / cap', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [
        { investor: 'A', amount: 500_000, cap: 5_000_000 },
        { investor: 'B', amount: 1_000_000, cap: 10_000_000 },
      ],
    });
    expect(r.safeConversions[0]!.pctAfter).toBeCloseTo(10, 6);
    expect(r.safeConversions[1]!.pctAfter).toBeCloseTo(10, 6);
    expect(r.founderPctAfter).toBeCloseTo(64, 6);
  });

  it('prices a round after a post-money SAFE', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ investor: 'Angel', amount: 1_000_000, cap: 10_000_000 }],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
    });
    expect(r.pricePerShare).toBeCloseTo(0.9, 9);
    expect(r.postMoney).toBe(12_500_000);
    expect(r.newInvestorShares).toBeCloseTo(2_777_777.778, 2);
    const newInv = r.rows.find((x) => x.kind === 'new-investor')!;
    expect(newInv.pctAfter).toBeCloseTo(20, 6);
    expect(r.safeConversions[0]!.pctAfter).toBeCloseTo(8, 6);
    expect(r.founderPctAfter).toBeCloseTo(57.6, 6);
    expect(r.rows.reduce((a, x) => a + x.pctAfter, 0)).toBeCloseTo(100, 6);
  });

  it('converts an uncapped discount SAFE at the discounted round price', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ investor: 'Angel', amount: 500_000, discountPct: 20 }],
      round: { preMoney: 8_000_000, investment: 2_000_000 },
    });
    expect(r.pricePerShare).toBeCloseTo(0.7375, 9);
    expect(r.safeConversions[0]!.basis).toBe('discount');
    expect(r.safeConversions[0]!.shares).toBeCloseTo(847_457.627, 2);
    expect(r.safeConversions[0]!.price).toBeCloseTo(0.59, 9);
  });

  it('uses the round price when the cap is above the round valuation', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ investor: 'Angel', amount: 500_000, cap: 50_000_000 }],
      round: { preMoney: 8_000_000, investment: 2_000_000 },
    });
    expect(r.safeConversions[0]!.basis).toBe('round');
    expect(r.safeConversions[0]!.price).toBeCloseTo(r.pricePerShare!, 9);
  });

  it('tops the option pool up to the post-round target', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 1_000_000,
      round: { preMoney: 9_000_000, investment: 3_000_000, targetPoolPct: 15 },
    });
    const pool = r.rows.find((x) => x.kind === 'pool')!;
    expect(pool.pctAfter).toBeCloseTo(15, 6);
    expect(r.poolTopUp).toBeGreaterThan(0);
    const newInv = r.rows.find((x) => x.kind === 'new-investor')!;
    expect(newInv.pctAfter).toBeCloseTo(25, 6);
    expect(r.rows.reduce((a, x) => a + x.pctAfter, 0)).toBeCloseTo(100, 6);
  });

  it('prices a pre-money SAFE against the capitalization before any SAFE converts', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ investor: 'Pre', amount: 500_000, kind: 'pre-money', cap: 5_000_000 }],
    });
    const safe = r.safeConversions[0]!;
    expect(safe.price).toBeCloseTo(0.5, 9);
    expect(safe.shares).toBeCloseTo(1_000_000, 6);
    expect(safe.basis).toBe('cap');
    expect(safe.pctAfter).toBeCloseTo((1 / 11) * 100, 6);
  });

  it('does not let two pre-money SAFEs dilute each other', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [
        { investor: 'A', amount: 500_000, kind: 'pre-money', cap: 5_000_000 },
        { investor: 'B', amount: 1_000_000, kind: 'pre-money', cap: 10_000_000 },
      ],
    });
    expect(r.safeConversions[0]!.shares).toBeCloseTo(1_000_000, 6);
    expect(r.safeConversions[1]!.shares).toBeCloseTo(1_000_000, 6);
    expect(r.safeConversions[0]!.pctAfter).toBeCloseTo(r.safeConversions[1]!.pctAfter, 9);
    expect(r.totalAfter).toBeCloseTo(12_000_000, 6);
  });

  it('flags an uncapped SAFE with no round instead of inventing a price', () => {
    const r = computeCapTable({ holders: founders, safes: [{ investor: 'Angel', amount: 100_000 }] });
    expect(r.safeConversions[0]!.shares).toBe(0);
    expect(r.safeConversions[0]!.basis).toBe('unconverted');
    expect(r.warnings.join(' ')).toContain('uncapped');
  });

  it('warns, but still prices, when SAFEs convert into more than half of the company', () => {
    // key_decisions/2026-12-11-safe-edge-cases.md, question A: a warning only, never a refusal.
    const holders = [{ name: 'Ada', kind: 'founder' as const, shares: 10_000_000 }];
    const terms = (amount: number) => computeCapTable({ holders, safes: [{ investor: 'Typo Ventures', amount, kind: 'post-money', cap: 10_000_000 }] });
    const typo = terms(6_000_000); // 60% post-money
    expect(typo.safePctAfter).toBeCloseTo(60, 9);
    expect(typo.warnings.filter((w) => w.includes('more than half'))).toEqual([
      'SAFEs convert into 60% of the company, more than half. That is rare; check the SAFE amounts and caps for a typo (an extra zero, say).',
    ]);
    // Exactly half (which lands a hair above 50 in floating point) and anything below stay quiet.
    for (const amount of [5_000_000, 4_000_000]) expect(terms(amount).warnings.join(' ')).not.toContain('more than half');
    // Also on SAFE-heavy terms that convert in a priced round.
    const heavy = computeCapTable({
      holders,
      safes: [{ investor: 'Uncapped', amount: 7_000_000, kind: 'pre-money' }],
      round: { preMoney: 8_000_000, investment: 1_000_000 },
    });
    expect(heavy.safePctAfter).toBeGreaterThan(50);
    expect(heavy.warnings.join(' ')).toContain('more than half');
  });

  it('refuses SAFE and round terms that cannot be priced consistently', () => {
    // An uncapped SAFE larger than the pre-money: its round-price conversion has no finite solution.
    expect(() =>
      computeCapTable({
        holders: [{ name: 'Founder', kind: 'founder', shares: 10_000_000 }],
        safes: [{ investor: 'Angel', amount: 2_000_000 }],
        round: { preMoney: 1_000_000, investment: 1_000_000 },
      }),
    ).toThrow(/cannot be priced/);
    // A down round where the SAFE converts at the round price and the pool top-up compounds the divergence.
    expect(() =>
      computeCapTable({
        holders: [{ name: 'Founder', kind: 'founder', shares: 10_000_000 }],
        optionPoolAvailable: 1_000_000,
        safes: [{ investor: 'Angel', amount: 4_500_000, cap: 20_000_000 }],
        round: { preMoney: 5_000_000, investment: 2_000_000, targetPoolPct: 10 },
      }),
    ).toThrow(/cannot be priced/);
  });

  it('rejects impossible inputs', () => {
    expect(() => computeCapTable({ holders: [] })).toThrow();
    expect(() =>
      computeCapTable({ holders: founders, safes: [{ investor: 'X', amount: 10_000_000, cap: 10_000_000 }] }),
    ).toThrow();
  });

  it('splits an exit pro rata and ignores the unissued pool', () => {
    const r = computeCapTable({ holders: founders, optionPoolAvailable: 2_000_000 });
    const payouts = exitPayouts(r, 80_000_000);
    expect(payouts).toHaveLength(2);
    expect(payouts[0]!.payout).toBeCloseTo(50_000_000, 6);
    expect(payouts[1]!.payout).toBeCloseTo(30_000_000, 6);
  });

  it('splits an exit after a round without paying the unissued pool', () => {
    const r = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      round: { preMoney: 10_000_000, investment: 2_500_000 },
    });
    const payouts = exitPayouts(r, 100_000_000);
    expect(payouts.some((p) => p.kind === 'pool')).toBe(false);
    const total = payouts.reduce((a, p) => a + p.payout, 0);
    expect(total).toBeCloseTo(100_000_000, 6);
    expect(payouts.reduce((a, p) => a + p.pct, 0)).toBeCloseTo(100, 6);
  });
});

describe('metrics', () => {
  it('computes the SaaS scorecard', () => {
    const r = computeMetrics({
      mrr: 100_000,
      newMrr: 10_000,
      expansionMrr: 2_000,
      churnedMrr: 3_000,
      contractionMrr: 1_000,
      customers: 200,
      newCustomers: 20,
      salesMarketingSpend: 60_000,
      grossMarginPct: 80,
      netBurn: 150_000,
    });
    const v = (key: string) => r.metrics.find((m) => m.key === key)!.value!;
    expect(r.startMrr).toBe(92_000);
    expect(r.netNewMrr).toBe(8_000);
    expect(v('arr')).toBe(1_200_000);
    expect(v('arpa')).toBe(500);
    expect(v('cac')).toBe(3_000);
    expect(v('revenueChurn')).toBeCloseTo(4.3478, 3);
    expect(v('ltv')).toBeCloseTo(9_200, 6);
    expect(v('ltvCac')).toBeCloseTo(3.0667, 3);
    expect(v('payback')).toBeCloseTo(7.5, 9);
    expect(v('quickRatio')).toBeCloseTo(3, 9);
    expect(v('burnMultiple')).toBeCloseTo(1.5625, 9);
    expect(v('magicNumber')).toBeCloseTo(1.6, 9);
    expect(r.metrics.find((m) => m.key === 'ltvCac')!.grade).toBe('good');
  });

  it('returns nulls, not NaN, when inputs are missing', () => {
    const r = computeMetrics({ mrr: 10_000 });
    for (const m of r.metrics) {
      expect(m.value === null || Number.isFinite(m.value)).toBe(true);
    }
    expect(r.metrics.find((m) => m.key === 'cac')!.value).toBeNull();
  });

  it('does not report a positive retention when churn exceeds the starting base', () => {
    const r = computeMetrics({ mrr: 1_000, newMrr: 0, churnedMrr: 3_000 });
    const nrr = r.metrics.find((m) => m.key === 'nrr')!;
    expect(nrr.value).toBeLessThan(0.01);
    expect(nrr.value).toBeGreaterThanOrEqual(0);
    expect(nrr.grade).toBe('poor');
  });

  it('survives an empty month without NaN', () => {
    const r = computeMetrics({ mrr: 0 });
    for (const m of r.metrics) expect(m.value === null || Number.isFinite(m.value)).toBe(true);
    expect(r.insights.length).toBeGreaterThan(0);
  });

  it('does not grade a company that is not burning', () => {
    const r = computeMetrics({ mrr: 10_000, newMrr: 1_000, netBurn: 0 });
    expect(r.metrics.find((m) => m.key === 'burnMultiple')!.grade).toBe('na');
  });

  // key_decisions/2026-12-12-optimize-calls.md, call 1: a blank input is not 0.
  it('does not grade metrics from inputs nobody entered', () => {
    const r = computeMetrics({ mrr: 10_000 });
    const m = (key: string) => r.metrics.find((x) => x.key === key)!;
    for (const key of ['growth', 'revenueChurn', 'nrr', 'quickRatio', 'burnMultiple', 'magicNumber', 'ltvCac', 'payback']) {
      expect(m(key).value, key).toBeNull();
      expect(m(key).grade, key).toBe('na');
      expect(m(key).needs?.length, key).toBeGreaterThan(0);
    }
    expect(m('revenueChurn').needs).toEqual(['new MRR', 'churned MRR']);
    expect(m('arr')).toMatchObject({ value: 120_000, grade: 'na' });
    expect(m('arr').needs).toBeUndefined();
    expect(r.startMrr).toBeNull();
    expect(r.netNewMrr).toBeNull();
    expect(r.insights.join(' ')).not.toMatch(/Strong|Needs work/);
    expect(r.insights).toContain(
      '11 metrics have no data yet: enter new MRR, churned MRR, customers, new customers, sales and marketing spend and net burn (0 if there was none) to see them.',
    );
  });

  it('grades churn once churned MRR is entered, even as 0', () => {
    const blank = computeMetrics({ mrr: 10_000, newMrr: 1_000 });
    const churn = (r: ReturnType<typeof computeMetrics>) => r.metrics.find((x) => x.key === 'revenueChurn')!;
    expect(churn(blank)).toMatchObject({ value: null, grade: 'na', needs: ['churned MRR'] });
    const zero = computeMetrics({ mrr: 10_000, newMrr: 1_000, churnedMrr: 0 });
    expect(churn(zero)).toMatchObject({ value: 0, grade: 'great' });
    expect(churn(zero).needs).toBeUndefined();
    // Expansion and contraction refine the movement and count as 0 when blank.
    expect(zero.netNewMrr).toBe(1_000);
    expect(zero.startMrr).toBe(9_000);
  });

  it('does not call burn "poor" when the MRR movement is unknown', () => {
    const r = computeMetrics({ mrr: 50_000, netBurn: 80_000, salesMarketingSpend: 20_000 });
    expect(r.metrics.find((x) => x.key === 'burnMultiple')).toMatchObject({ value: null, grade: 'na', needs: ['new MRR', 'churned MRR'] });
    expect(r.metrics.find((x) => x.key === 'magicNumber')).toMatchObject({ value: null, grade: 'na' });
    expect(r.insights.join(' ')).not.toMatch(/burning cash while MRR is flat/);
  });

  it('only lists a missing input once, and says nothing when everything is entered', () => {
    const r = computeMetrics({ mrr: 10_000, newMrr: 500, churnedMrr: 100, customers: 20, newCustomers: 2, salesMarketingSpend: 4_000, netBurn: 0 });
    expect(r.metrics.filter((x) => x.needs)).toEqual([]);
    expect(r.insights.join(' ')).not.toMatch(/no data/);
    const one = computeMetrics({ mrr: 10_000, newMrr: 500, churnedMrr: 100, newCustomers: 2, salesMarketingSpend: 4_000, netBurn: 0 });
    expect(one.insights).toContain('4 metrics have no data yet: enter customers (0 if there was none) to see them.');
  });

  it('grades burning with shrinking MRR as poor', () => {
    const r = computeMetrics({ mrr: 50_000, newMrr: 0, churnedMrr: 5_000, netBurn: 80_000 });
    expect(r.metrics.find((m) => m.key === 'burnMultiple')!.grade).toBe('poor');
  });
});

describe('pipeline', () => {
  const investors: Investor[] = [
    { id: '1', name: 'Alpha', stage: 'committed', checkSize: 500_000, lastContact: '2026-11-30' },
    { id: '2', name: 'Beta', stage: 'term-sheet', checkSize: 1_000_000, lastContact: '2026-12-01' },
    { id: '3', name: 'Gamma', stage: 'meeting', checkSize: 250_000, lastContact: '2026-11-01' },
    { id: '4', name: 'Delta', stage: 'contacted', checkSize: 100_000 },
    { id: '5', name: 'Epsilon', stage: 'passed', checkSize: 2_000_000 },
    { id: '6', name: 'Zeta', stage: 'target' },
  ];

  it('summarizes the funnel', () => {
    const s = pipelineStats(investors, { target: 2_000_000, today: '2026-12-03' });
    expect(s.total).toBe(6);
    expect(s.active).toBe(3);
    expect(s.committed).toBe(500_000);
    expect(s.weighted).toBeCloseTo(500_000 + 700_000 + 37_500 + 5_000, 6);
    expect(s.committedPct).toBeCloseTo(25, 9);
    expect(s.remaining).toBe(1_500_000);
    expect(s.byStage.find((b) => b.stage === 'passed')!.count).toBe(1);
  });

  it('finds stale active conversations only', () => {
    const s = pipelineStats(investors, { today: '2026-12-03' });
    expect(s.stale.map((i) => i.name).sort()).toEqual(['Delta', 'Gamma']);
  });

  it('finds overdue next steps and ignores passed investors', () => {
    const withDates: Investor[] = [
      { id: 'a', name: 'Late', stage: 'diligence', nextStep: 'Send refs', nextStepBy: '2026-12-01' },
      { id: 'b', name: 'Due today', stage: 'meeting', nextStepBy: '2026-12-03' },
      { id: 'c', name: 'Future', stage: 'meeting', nextStepBy: '2026-12-10' },
      { id: 'd', name: 'Passed', stage: 'passed', nextStepBy: '2026-11-01' },
    ];
    const s = pipelineStats(withDates, { today: '2026-12-03' });
    expect(s.overdue.map((i) => i.name)).toEqual(['Late']);
    expect(s.insights.join(' ')).toContain('1 overdue next step');
  });

  it('handles an empty pipeline', () => {
    const s = pipelineStats([], { target: 1_000_000 });
    expect(s.total).toBe(0);
    expect(s.insights.length).toBeGreaterThan(0);
  });
});
