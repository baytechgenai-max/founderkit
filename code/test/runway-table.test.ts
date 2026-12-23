/**
 * Month-by-month runway table (runwayTable, 2026-12-24, round 35): the same simulateRunway as runway_simulator,
 * with the starting cash of each month and a totals row. The sample company's plan is hand-checked month by month.
 */
import { describe, expect, it } from 'vitest';
import { runwayTable, simulateRunway, type RunwayInput } from '../src/runway';

/** The bundled sample company's runway plan (data/sample-workspace.json), month 1 = 2026-12. */
const SAMPLE: RunwayInput = {
  cash: 1_450_000,
  monthlyRevenue: 42_000,
  revenueGrowthPct: 9,
  grossMarginPct: 82,
  monthlyPayroll: 118_000,
  monthlyOpex: 27_000,
  opexGrowthPct: 1,
  hires: [
    { month: 3, title: 'Senior engineer', monthlyCost: 16_000 },
    { month: 5, title: 'Account executive', monthlyCost: 13_000 },
  ],
  raises: [],
  oneOffs: [{ month: 2, amount: 18_000, label: 'SOC 2 audit' }],
  horizonMonths: 36,
  startMonth: '2026-12',
  currency: 'USD',
};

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

describe('runwayTable: the sample plan, hand-checked', () => {
  const t = runwayTable(SAMPLE);

  it('month 1: $1.45M in the bank, $42K revenue at 82% margin, $118K payroll and $27K opex', () => {
    // 118,000 + 27,000 - 42,000 x 0.82 (34,440) = 110,560 net burn; 1,450,000 - 110,560 = 1,339,440.
    expect(t.months[0]).toEqual({
      month: 1,
      label: '2026-12',
      startCash: 1_450_000,
      revenue: 42_000,
      grossProfit: 34_440,
      payroll: 118_000,
      opex: 27_000,
      oneOffs: 0,
      raised: 0,
      netBurn: 110_560,
      endCash: 1_339_440,
    });
  });

  it('month 2 adds the $18K one-off, revenue grows 9% and opex 1%', () => {
    // Revenue 42,000 x 1.09 = 45,780; gross profit 45,780 x 0.82 = 37,539.60; opex 27,000 x 1.01 = 27,270.
    // Net burn 118,000 + 27,270 - 37,539.60 + 18,000 = 125,730.40; 1,339,440 - 125,730.40 = 1,213,709.60.
    expect(t.months[1]).toEqual({
      month: 2,
      label: '2027-01',
      startCash: 1_339_440,
      revenue: 45_780,
      grossProfit: 37_539.6,
      payroll: 118_000,
      opex: 27_270,
      oneOffs: 18_000,
      raised: 0,
      netBurn: 125_730.4,
      endCash: 1_213_709.6,
    });
  });

  it('month 3 adds the senior engineer: payroll rises from $118K to $134K', () => {
    // Revenue 45,780 x 1.09 = 49,900.20; gross profit 40,918.164; opex 27,270 x 1.01 = 27,542.70.
    // Net burn 134,000 + 27,542.70 - 40,918.164 = 120,624.536 -> 120,624.54; end 1,093,085.06.
    expect(t.months[2]).toEqual({
      month: 3,
      label: '2027-02',
      startCash: 1_213_709.6,
      revenue: 49_900.2,
      grossProfit: 40_918.16,
      payroll: 134_000,
      opex: 27_542.7,
      oneOffs: 0,
      raised: 0,
      netBurn: 120_624.54,
      endCash: 1_093_085.06,
    });
  });

  it('month 5 adds the account executive: payroll rises to $147K and stays there', () => {
    expect(t.months[3]!.payroll).toBe(134_000);
    expect(t.months[4]!.payroll).toBe(147_000);
    expect(t.months[4]!.label).toBe('2027-04');
    expect(t.months[11]!.payroll).toBe(147_000);
  });

  it('each month starts with the cash the month before ended with, and cash decreases by net burn', () => {
    const full = runwayTable(SAMPLE, { months: 36 }).months;
    expect(full).toHaveLength(36);
    expect(full[0]!.startCash).toBe(1_450_000);
    for (let i = 0; i < full.length; i++) {
      const m = full[i]!;
      if (i > 0) expect(m.startCash).toBe(full[i - 1]!.endCash);
      // Each figure is rounded to the cent on its own, so the identity holds to within a cent.
      expect(Math.abs(m.endCash - (m.startCash + m.raised - m.netBurn))).toBeLessThanOrEqual(0.011);
      expect(Math.abs(m.netBurn - (m.payroll + m.opex + m.oneOffs - m.grossProfit))).toBeLessThanOrEqual(0.011);
    }
  });

  it('runs out in month 14 (2028-01), 13.3 months of runway, from the same simulation', () => {
    const r = simulateRunway(SAMPLE);
    expect(t.simulation).toEqual(r);
    expect(t.simulation.cashOutMonth).toBe(14);
    expect(t.simulation.cashOutLabel).toBe('2028-01');
    expect(t.simulation.runwayMonths).toBe(13.31);
    // Month 13 ends above zero ($103K), month 14 ends below zero.
    const full = runwayTable(SAMPLE, { months: 36 }).months;
    expect(full[12]!.endCash).toBeGreaterThan(0);
    expect(full[13]!.endCash).toBeLessThan(0);
  });

  it('totals over the whole 36-month horizon, not only the 12 months shown', () => {
    expect(t.months).toHaveLength(12);
    expect(t.shownMonths).toBe(12);
    expect(t.totals).toEqual({
      startCash: 1_450_000,
      revenue: 9_917_238.34,
      grossProfit: 8_132_135.46,
      payroll: 5_208_000,
      opex: 1_163_075.7,
      oneOffs: 18_000,
      raised: 0,
      // 1,450,000 + 0 - 3,193,059.73: the plan makes cash later on (9% growth), so total net burn is negative.
      netBurn: -1_743_059.73,
      endCash: 3_193_059.73,
    });
    expect(t.totals.netBurn).toBeCloseTo(t.totals.startCash + t.totals.raised - t.totals.endCash, 2);
  });
});

describe('runwayTable: months parameter', () => {
  it('defaults to 12 months and caps at the horizon', () => {
    expect(runwayTable(SAMPLE).months).toHaveLength(12);
    expect(runwayTable({ ...SAMPLE, horizonMonths: 5 }).months).toHaveLength(5);
    expect(runwayTable({ ...SAMPLE, horizonMonths: 5 }).shownMonths).toBe(5);
  });

  it('shows the first N months', () => {
    const t = runwayTable(SAMPLE, { months: 3 });
    expect(t.months.map((m) => m.month)).toEqual([1, 2, 3]);
    expect(t.shownMonths).toBe(3);
    // The totals row still covers the whole horizon.
    expect(t.totals.endCash).toBe(t.simulation.endCash);
  });

  it('never shows more months than the horizon, and never fewer than 1', () => {
    expect(runwayTable(BASE, { months: 100 }).months).toHaveLength(24);
    expect(runwayTable(BASE, { months: 100 }).shownMonths).toBe(24);
    expect(runwayTable(BASE, { months: 1 }).months).toHaveLength(1);
    expect(runwayTable(BASE, { months: 0 }).months).toHaveLength(1);
    expect(runwayTable(BASE, { months: -5 }).months).toHaveLength(1);
  });
});

describe('runwayTable: the base plan, a hire, a raise and a one-off', () => {
  it('$600K at $60K/month: $540K after month 1, $0 after month 10, -$60K after month 11', () => {
    const t = runwayTable(BASE);
    expect(t.months).toHaveLength(12);
    expect(t.months[0]).toMatchObject({ month: 1, label: '2026-12', startCash: 600_000, netBurn: 60_000, endCash: 540_000 });
    expect(t.months[9]).toMatchObject({ month: 10, startCash: 60_000, endCash: 0 });
    expect(t.months[10]).toMatchObject({ month: 11, label: '2027-10', startCash: 0, endCash: -60_000 });
    expect(t.simulation.cashOutMonth).toBe(11);
    expect(t.simulation.runwayMonths).toBe(10);
    expect(t.totals).toEqual({
      startCash: 600_000,
      revenue: 0,
      grossProfit: 0,
      payroll: 1_200_000,
      opex: 240_000,
      oneOffs: 0,
      raised: 0,
      netBurn: 1_440_000,
      endCash: -840_000,
    });
  });

  it('a hire changes payroll from its start month, not before', () => {
    const t = runwayTable({ ...BASE, hires: [{ month: 3, title: 'Engineer', monthlyCost: 10_000 }] });
    expect(t.months[0]).toMatchObject({ payroll: 50_000, netBurn: 60_000, endCash: 540_000 });
    expect(t.months[1]).toMatchObject({ payroll: 50_000, netBurn: 60_000, endCash: 480_000 });
    expect(t.months[2]).toMatchObject({ payroll: 60_000, netBurn: 70_000, endCash: 410_000 });
    expect(t.months[3]).toMatchObject({ payroll: 60_000, netBurn: 70_000, endCash: 340_000 });
    expect(t.simulation.cashOutMonth).toBe(9);
    expect(t.simulation.runwayMonths).toBe(8.86);
  });

  it('a raise shows in the raised column of its month and adds to the ending cash; net burn is unchanged', () => {
    const t = runwayTable({ ...BASE, raises: [{ month: 6, amount: 300_000, label: 'Bridge' }] });
    expect(t.months[4]).toMatchObject({ month: 5, raised: 0, netBurn: 60_000, endCash: 300_000 });
    expect(t.months[5]).toMatchObject({ month: 6, raised: 300_000, netBurn: 60_000, startCash: 300_000, endCash: 540_000 });
    expect(t.months[6]).toMatchObject({ month: 7, raised: 0, startCash: 540_000, endCash: 480_000 });
    expect(t.simulation.cashOutMonth).toBe(16);
    expect(t.simulation.runwayMonths).toBe(15);
    expect(t.totals).toMatchObject({ raised: 300_000, netBurn: 1_440_000, endCash: -540_000 });
  });

  it('a one-off shows in its month only', () => {
    const t = runwayTable({ ...BASE, oneOffs: [{ month: 2, amount: 18_000, label: 'Audit' }] });
    expect(t.months[0]).toMatchObject({ oneOffs: 0, netBurn: 60_000, endCash: 540_000 });
    expect(t.months[1]).toMatchObject({ oneOffs: 18_000, netBurn: 78_000, endCash: 462_000 });
    expect(t.months[2]).toMatchObject({ oneOffs: 0, netBurn: 60_000, endCash: 402_000 });
    expect(t.totals.oneOffs).toBe(18_000);
  });
});

describe('runwayTable: edge cases', () => {
  it('counts option exercise cash in the starting cash of month 1', () => {
    const t = runwayTable({ ...BASE, cash: 1_000_000, cashFromExercises: 40_000, monthlyPayroll: 100_000, monthlyOpex: 0 });
    expect(t.months[0]!.startCash).toBe(1_040_000);
    expect(t.months[0]!.endCash).toBe(940_000);
    expect(t.totals.startCash).toBe(1_040_000);
    expect(t.simulation.runwayMonths).toBe(10.4);
    expect(t.simulation.cashOutMonth).toBe(11);
  });

  it('negative net burn is cash coming in: ending cash rises', () => {
    // $100K revenue at 80% margin = $80K gross profit against $50K payroll + $20K opex = -$10K net burn.
    const t = runwayTable({ ...BASE, cash: 500_000, monthlyRevenue: 100_000, grossMarginPct: 80, monthlyPayroll: 50_000, monthlyOpex: 20_000, horizonMonths: 3 });
    expect(t.months[0]).toMatchObject({ revenue: 100_000, grossProfit: 80_000, netBurn: -10_000, startCash: 500_000, endCash: 510_000 });
    expect(t.months[1]).toMatchObject({ netBurn: -10_000, startCash: 510_000, endCash: 520_000 });
    expect(t.totals.netBurn).toBe(-30_000);
    expect(t.simulation.cashOutMonth).toBeNull();
  });

  it('labels without a startMonth are M1, M2, ...', () => {
    const t = runwayTable({ ...BASE, startMonth: undefined }, { months: 2 });
    expect(t.months.map((m) => m.label)).toEqual(['M1', 'M2']);
  });

  it('a blank plan still gives a zero table and no cash-out month', () => {
    const t = runwayTable({ cash: 0, horizonMonths: 24 });
    expect(t.simulation.status).toBe('not-started');
    expect(t.months).toHaveLength(12);
    expect(t.months[0]).toMatchObject({ startCash: 0, revenue: 0, payroll: 0, opex: 0, netBurn: 0, endCash: 0 });
    expect(t.simulation.cashOutMonth).toBeNull();
    expect(t.simulation.runwayMonths).toBeNull();
    expect(t.totals.endCash).toBe(0);
  });

  it('does not mutate the input plan', () => {
    const plan: RunwayInput = structuredClone(SAMPLE);
    runwayTable(plan, { months: 36 });
    expect(plan).toEqual(SAMPLE);
  });
});
