/**
 * Hiring plan (hiringPlan, 2026-12-26, round 38): a list of planned hires (role, salary, start) applied on top of
 * the saved runway plan through the same simulateRunway (no new model), with the no-hires comparison. Hand-checked
 * on the $600K / $60K-a-month base plan.
 */
import { describe, expect, it } from 'vitest';
import { hiringPlan, resolveHireStart, simulateRunway, type RunwayInput } from '../src/runway';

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

describe('hiringPlan: no hires equals the saved runway plan', () => {
  const plan = hiringPlan(BASE, {});
  const saved = simulateRunway({ ...BASE, horizonMonths: 18 });

  it('defaults to an 18-month horizon and equals the saved plan without hires', () => {
    expect(plan.months).toHaveLength(18);
    expect(plan.simulation.runwayMonths).toBe(saved.runwayMonths);
    expect(plan.simulation.cashOutMonth).toBe(saved.cashOutMonth);
    expect(plan.simulation.months).toEqual(saved.months);
    expect(plan.baseline.months).toEqual(saved.months);
    for (const m of plan.months) {
      expect(m.headcount).toBe(0);
      expect(m.addedPayroll).toBe(0);
    }
  });

  it('summary: 10.0 months, out in month 11, difference 0; totals zero', () => {
    expect(plan.summary).toEqual({
      cashOutMonth: 11,
      cashOutLabel: '2027-10',
      runwayMonths: 10,
      baselineCashOutMonth: 11,
      baselineCashOutLabel: '2027-10',
      baselineRunwayMonths: 10,
      runwayDifferenceMonths: 0,
    });
    expect(plan.totals).toEqual({ addedPayroll: 0, monthlyAddedPayroll: 0, hires: 0 });
  });

  it('an explicit empty hires list is the same', () => {
    const empty = hiringPlan(BASE, { hires: [] });
    expect(empty.summary).toEqual(plan.summary);
  });
});

describe('hiringPlan: one hire in month 3', () => {
  const plan = hiringPlan(BASE, { hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] });

  it('payroll appears from month 3, not before', () => {
    expect(plan.resolvedHires).toEqual([{ role: 'Engineer', salary: 10_000, month: 3 }]);
    expect(plan.months[0]).toMatchObject({ month: 1, label: '2026-12', headcount: 0, addedPayroll: 0, costs: 60_000, netBurn: 60_000, endCash: 540_000 });
    expect(plan.months[1]).toMatchObject({ month: 2, label: '2027-01', headcount: 0, addedPayroll: 0, costs: 60_000, netBurn: 60_000, endCash: 480_000 });
    // Month 3: $60K + $10K = $70K net burn; $480K - $70K = $410K.
    expect(plan.months[2]).toMatchObject({ month: 3, label: '2027-02', headcount: 1, addedPayroll: 10_000, costs: 70_000, netBurn: 70_000, endCash: 410_000 });
    expect(plan.months[8]).toMatchObject({ month: 9, headcount: 1, addedPayroll: 10_000, endCash: -10_000 });
  });

  it('runs out earlier: month 9, 8.86 months, against 10.0 without the hire', () => {
    expect(plan.simulation.cashOutMonth).toBe(9);
    expect(plan.simulation.cashOutLabel).toBe('2027-08');
    expect(plan.simulation.runwayMonths).toBe(8.86);
    expect(plan.summary).toEqual({
      cashOutMonth: 9,
      cashOutLabel: '2027-08',
      runwayMonths: 8.86,
      baselineCashOutMonth: 11,
      baselineCashOutLabel: '2027-10',
      baselineRunwayMonths: 10,
      runwayDifferenceMonths: -1.14,
    });
  });

  it('equals simulateRunway with the hire appended to the saved hires', () => {
    const direct = simulateRunway({ ...BASE, horizonMonths: 18, hires: [{ month: 3, monthlyCost: 10_000, title: 'Engineer' }] });
    expect(plan.simulation.months).toEqual(direct.months);
  });

  it('totals the payroll added over the 18-month horizon: months 3 to 18 = 16 x $10K', () => {
    expect(plan.totals).toEqual({ addedPayroll: 160_000, monthlyAddedPayroll: 10_000, hires: 1 });
  });
});

describe('hiringPlan: two hires and the saved hires', () => {
  it('two hires: $8K from month 2 and $12K from month 5', () => {
    const plan = hiringPlan(BASE, {
      hires: [
        { role: 'Designer', salary: 8_000, start: 2 },
        { role: 'Sales', salary: 12_000, start: 5 },
      ],
    });
    expect(plan.months[0]).toMatchObject({ month: 1, headcount: 0, addedPayroll: 0, netBurn: 60_000, endCash: 540_000 });
    expect(plan.months[1]).toMatchObject({ month: 2, headcount: 1, addedPayroll: 8_000, costs: 68_000, netBurn: 68_000, endCash: 472_000 });
    expect(plan.months[3]).toMatchObject({ month: 4, headcount: 1, addedPayroll: 8_000, costs: 68_000, endCash: 336_000 });
    // Month 5: $50K + $8K + $12K payroll + $10K opex = $80K.
    expect(plan.months[4]).toMatchObject({ month: 5, label: '2027-04', headcount: 2, addedPayroll: 20_000, costs: 80_000, netBurn: 80_000, endCash: 256_000 });
    expect(plan.months[7]).toMatchObject({ month: 8, headcount: 2, endCash: 16_000 });
    expect(plan.months[8]).toMatchObject({ month: 9, headcount: 2, endCash: -64_000 });
    // Out in month 9: 8 months + $16K / $80K = 8.2 months.
    expect(plan.simulation.cashOutMonth).toBe(9);
    expect(plan.simulation.runwayMonths).toBe(8.2);
    expect(plan.summary.runwayDifferenceMonths).toBe(-1.8);
    // Months 2-18 (17 x 8K) + months 5-18 (14 x 12K) = 136K + 168K = 304K.
    expect(plan.totals).toEqual({ addedPayroll: 304_000, monthlyAddedPayroll: 20_000, hires: 2 });
  });

  it('adds to saved hires instead of replacing them; the baseline keeps the saved hires', () => {
    const saved: RunwayInput = { ...BASE, hires: [{ month: 1, title: 'Saved engineer', monthlyCost: 5_000 }] };
    const plan = hiringPlan(saved, { hires: [{ role: 'New sales', salary: 10_000, start: 3 }] });
    // Saved hire from month 1: $65K burn in months 1-2, $75K from month 3.
    expect(plan.months[0]).toMatchObject({ month: 1, headcount: 0, addedPayroll: 0, costs: 65_000, netBurn: 65_000, endCash: 535_000 });
    expect(plan.months[2]).toMatchObject({ month: 3, headcount: 1, addedPayroll: 10_000, costs: 75_000, endCash: 395_000 });
    // Baseline is the saved plan (with its $5K hire): $600K at $65K/month after month 1.
    expect(plan.baseline.input.hires).toEqual([{ month: 1, monthlyCost: 5_000, title: 'Saved engineer' }]);
    expect(plan.baseline.runwayMonths).toBe(9.23);
    expect(plan.summary.baselineRunwayMonths).toBe(9.23);
    expect(plan.summary.runwayMonths).toBeLessThan(plan.summary.baselineRunwayMonths!);
    // Added payroll counts only the new hire: months 3-18 = 16 x $10K.
    expect(plan.totals.addedPayroll).toBe(160_000);
  });
});

describe('hiringPlan: a planned raise', () => {
  const raise = { amount: 300_000, month: 6 };

  it('applies to both the plan and the no-hires comparison', () => {
    const noHires = hiringPlan(BASE, { raise });
    // $600K: burns $60K a month to $300K at the end of month 5; month 6 +$300K - $60K = $540K.
    expect(noHires.months[4]).toMatchObject({ month: 5, endCash: 300_000 });
    expect(noHires.months[5]).toMatchObject({ month: 6, label: '2027-05', netBurn: 60_000, endCash: 540_000 });
    // $540K at $60K/month reaches $0 after month 15: out in month 16, 15.0 months.
    expect(noHires.months[14]).toMatchObject({ month: 15, endCash: 0 });
    expect(noHires.simulation.cashOutMonth).toBe(16);
    expect(noHires.simulation.runwayMonths).toBe(15);
    expect(noHires.baseline.runwayMonths).toBe(15);

    const withHire = hiringPlan(BASE, { raise, hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] });
    expect(withHire.months[5]).toMatchObject({ month: 6, netBurn: 70_000, endCash: 500_000 });
    expect(withHire.months[12]).toMatchObject({ month: 13, endCash: 10_000 });
    expect(withHire.months[13]).toMatchObject({ month: 14, endCash: -60_000 });
    // Out in month 14: 13 months + $10K / $70K = 13.14 months; against 15.0 with the raise and no hire.
    expect(withHire.simulation.cashOutMonth).toBe(14);
    expect(withHire.simulation.runwayMonths).toBe(13.14);
    expect(withHire.summary.baselineRunwayMonths).toBe(15);
    expect(withHire.summary.runwayDifferenceMonths).toBe(-1.86);
    expect(withHire.totals.addedPayroll).toBe(160_000);
  });

  it('defaults the raise month to 1', () => {
    const plan = hiringPlan(BASE, { raise: { amount: 300_000 } });
    expect(plan.months[0]).toMatchObject({ month: 1, netBurn: 60_000, endCash: 840_000 });
  });
});

describe('hiringPlan: months horizon truncation', () => {
  it('months 6 projects 6 months only, overriding the saved 24-month horizon', () => {
    const plan = hiringPlan(BASE, { months: 6, hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] });
    expect(plan.months).toHaveLength(6);
    expect(plan.months[5]).toMatchObject({ month: 6, label: '2027-05', headcount: 1, endCash: 200_000 });
    expect(plan.simulation.input.horizonMonths).toBe(6);
    // Inside 6 months the cash never runs out: $200K left at month 6.
    expect(plan.simulation.cashOutMonth).toBeNull();
    expect(plan.simulation.runwayMonths).toBeNull();
    expect(plan.summary.cashOutMonth).toBeNull();
    expect(plan.summary.runwayMonths).toBeNull();
    expect(plan.summary.runwayDifferenceMonths).toBe(0);
    // Months 3-6 = 4 x $10K.
    expect(plan.totals.addedPayroll).toBe(40_000);
  });

  it('a hire starting after the horizon adds nothing inside it', () => {
    const plan = hiringPlan(BASE, { months: 6, hires: [{ role: 'Later', salary: 15_000, start: '2027-06' }] });
    expect(plan.resolvedHires[0]!.month).toBe(7);
    expect(plan.months.every((m) => m.headcount === 0 && m.addedPayroll === 0)).toBe(true);
    expect(plan.totals).toEqual({ addedPayroll: 0, monthlyAddedPayroll: 0, hires: 1 });
    expect(plan.summary.runwayDifferenceMonths).toBe(0);
  });

  it('months 36 is the maximum horizon and shows 36 rows', () => {
    const plan = hiringPlan(BASE, { months: 36 });
    expect(plan.months).toHaveLength(36);
    expect(plan.simulation.input.horizonMonths).toBe(36);
  });
});

describe('hiringPlan: zero cash reached', () => {
  it('$600K at $60K/month reaches exactly $0 after month 10 and runs out in month 11', () => {
    const plan = hiringPlan(BASE, {});
    expect(plan.months[9]).toMatchObject({ month: 10, endCash: 0 });
    expect(plan.simulation.cashOutMonth).toBe(11);
    expect(plan.simulation.runwayMonths).toBe(10);
    expect(plan.months[10]).toMatchObject({ month: 11, endCash: -60_000 });
  });

  it('a hire that makes cash hit exactly zero in month 6 is not out until month 7', () => {
    // $600K at $60K/month: $0 after month 10. Add a $10K hire from month 1: $70K/month; $600K / $70K = 8.57.
    const plan = hiringPlan(BASE, { hires: [{ role: 'Engineer', salary: 10_000, start: 1 }] });
    // Month 8: 600K - 8 x 70K = $40K; month 9: -$30K; runway 8 + 40/70 = 8.57.
    expect(plan.months[7]).toMatchObject({ month: 8, endCash: 40_000 });
    expect(plan.simulation.cashOutMonth).toBe(9);
    expect(plan.simulation.runwayMonths).toBe(8.57);
  });
});

describe('hiringPlan: start months', () => {
  it('resolves YYYY-MM dates relative to the plan start month (month 1)', () => {
    expect(resolveHireStart('2026-12', '2026-12')).toBe(1);
    expect(resolveHireStart('2027-01', '2026-12')).toBe(2);
    expect(resolveHireStart('2027-02', '2026-12')).toBe(3);
    expect(resolveHireStart('2028-11', '2026-12')).toBe(24);
    expect(resolveHireStart(1, '2026-12')).toBe(1);
    expect(resolveHireStart(24, '2026-12')).toBe(24);
  });

  it('a YYYY-MM start is the same as the equivalent number', () => {
    const byDate = hiringPlan(BASE, { hires: [{ role: 'Engineer', salary: 10_000, start: '2027-02' }] });
    const byNumber = hiringPlan(BASE, { hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] });
    expect(byDate.resolvedHires).toEqual(byNumber.resolvedHires);
    expect(byDate.months).toEqual(byNumber.months);
    expect(byDate.summary).toEqual(byNumber.summary);
  });

  it('refuses dates before the current month, more than 24 months away, or malformed', () => {
    const err = (start: number | string, startMonth = '2026-12'): string => {
      try {
        resolveHireStart(start, startMonth);
        return 'no error';
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(err('2026-11')).toContain('before the current month (2026-12)');
    expect(err('2028-12')).toContain('25 months from the current month (2026-12); the latest is month 24');
    expect(err('2026-13')).toContain('is not a YYYY-MM month');
    expect(err('soon')).toContain('is not a YYYY-MM month');
    expect(err('2027-02', '')).toContain("cannot be resolved without the plan's start month");
    expect(err(0)).toContain('must be a whole month from 1 to 24');
    expect(err(25)).toContain('must be a whole month from 1 to 24');
    expect(err(1.5)).toContain('must be a whole month from 1 to 24');
  });
});

describe('hiringPlan: costs include revenue and margin', () => {
  it('costs = payroll + opex + one-offs + cost of revenue, so costs - revenue = netBurn', () => {
    const plan: RunwayInput = {
      ...BASE,
      monthlyRevenue: 40_000,
      revenueGrowthPct: 10,
      grossMarginPct: 80,
      oneOffs: [{ month: 2, amount: 18_000 }],
    };
    const r = hiringPlan(plan, { hires: [{ role: 'Engineer', salary: 15_000, start: 2 }] });
    // Month 2: revenue 44,000, gross profit 35,200; payroll 65,000 + opex 10,000 + one-off 18,000 + cost of revenue 8,800 = 101,800.
    expect(r.months[1]).toMatchObject({ month: 2, headcount: 1, addedPayroll: 15_000, costs: 101_800, netBurn: 57_800 });
    for (const m of r.months) {
      const sim = r.simulation.months[m.month - 1]!;
      expect(Math.abs(m.costs - sim.revenue - m.netBurn)).toBeLessThan(0.005);
    }
  });
});

describe('hiringPlan: invalid input throws a clear error', () => {
  const errorOf = (fn: () => unknown): string => {
    try {
      fn();
      return 'no error';
    } catch (e) {
      return (e as Error).message;
    }
  };
  const msg = (opts: Parameters<typeof hiringPlan>[1]): string => errorOf(() => hiringPlan(BASE, opts));
  const hire = (h: unknown) => msg({ hires: [h as never] });

  it('salary: zero, negative, NaN or not a number', () => {
    expect(hire({ role: 'Dev', salary: 0, start: 1 })).toContain('Hire 1 (Dev): salary must be a number more than 0');
    expect(hire({ role: 'Dev', salary: -5_000, start: 1 })).toContain('salary must be a number more than 0');
    expect(hire({ role: 'Dev', salary: Number.NaN, start: 1 })).toContain('salary must be a number more than 0');
    expect(hire({ role: 'Dev', salary: '10000', start: 1 })).toContain('salary must be a number more than 0');
  });

  it('start: out of range, fractional, malformed, past, or too far', () => {
    expect(hire({ role: 'Dev', salary: 10_000, start: 0 })).toContain('Hire 1 (Dev): start must be a whole month from 1 to 24');
    expect(hire({ role: 'Dev', salary: 10_000, start: 25 })).toContain('start must be a whole month from 1 to 24');
    expect(hire({ role: 'Dev', salary: 10_000, start: 2.5 })).toContain('start must be a whole month from 1 to 24');
    expect(hire({ role: 'Dev', salary: 10_000, start: '2026-01' })).toContain('Hire 1 (Dev): start 2026-01 is before the current month');
    expect(hire({ role: 'Dev', salary: 10_000, start: '2029-01' })).toContain('is 26 months from the current month');
    expect(hire({ role: 'Dev', salary: 10_000, start: '2027-13' })).toContain('is not a YYYY-MM month');
    expect(hire({ role: 'Dev', salary: 10_000, start: null })).toContain('must be a whole month from 1 to 24');
  });

  it('role and the list', () => {
    expect(hire({ role: '  ', salary: 10_000, start: 1 })).toContain('Hire 1: role must not be blank');
    expect(hire({ role: 'x'.repeat(81), salary: 10_000, start: 1 })).toContain('role must be at most 80 characters');
    expect(hire(null)).toContain('Hire 1: give a role, salary and start month');
    expect(msg({ hires: Array.from({ length: 21 }, () => ({ role: 'Dev', salary: 1, start: 1 })) })).toContain('at most 20 planned hires (got 21)');
    expect(msg({ hires: 'two' as never })).toContain('hires must be a list of planned hires');
  });

  it('months, raise and non-integer options', () => {
    expect(msg({ months: 0 })).toContain('months must be a whole number from 1 to 36');
    expect(msg({ months: 37 })).toContain('months must be a whole number from 1 to 36');
    expect(msg({ months: 1.5 })).toContain('months must be a whole number from 1 to 36');
    expect(msg({ raise: { amount: 0 } })).toContain('raise.amount must be a number more than 0');
    expect(msg({ raise: { amount: -1 } })).toContain('raise.amount must be a number more than 0');
    expect(msg({ raise: { amount: 100_000, month: 0 } })).toContain('raise.month must be a whole month from 1 to 24');
    expect(msg({ raise: { amount: 100_000, month: 25 } })).toContain('raise.month must be a whole month from 1 to 24');
    expect(msg({ raise: { amount: 100_000, month: 2.5 } })).toContain('raise.month must be a whole month from 1 to 24');
  });

  it('a blank plan (no numbers) is not set up; with a raise and no hire the difference is 0', () => {
    const blank: RunwayInput = { cash: 0, monthlyRevenue: 0, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], startMonth: '2026-12', currency: 'USD' };
    const none = hiringPlan(blank, {});
    expect(none.simulation.status).toBe('not-started');
    expect(none.baseline.status).toBe('not-started');
    expect(none.summary.runwayDifferenceMonths).toBe(0);
    // A raise alone is a one-off event, not recurring activity: both sides last beyond the horizon (no-burn).
    const raised = hiringPlan(blank, { raise: { amount: 50_000, month: 1 } });
    expect(raised.simulation.status).toBe('no-burn');
    expect(raised.baseline.status).toBe('no-burn');
    expect(raised.summary.runwayDifferenceMonths).toBe(0);
  });

  it('does not mutate its input', () => {
    const raw = structuredClone(BASE);
    hiringPlan(raw, { hires: [{ role: 'Dev', salary: 10_000, start: 2 }], raise: { amount: 50_000, month: 4 } });
    expect(raw).toEqual(BASE);
  });
});
