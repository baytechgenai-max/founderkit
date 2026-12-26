/**
 * Hiring plan in the tool schema and the assistant's text (2026-12-26, round 38): hiring_plan takes planned
 * hires (role, salary, start month 1-24 from now or YYYY-MM), optional months (1-36, default 18) and an optional
 * raise, applies them on top of the saved runway plan through the same simulator, and reports month-by-month
 * headcount, added payroll, total costs, net burn and cash, plus the with/without-hires runway comparison.
 */
import { describe, expect, it } from 'vitest';
import { hiringPlanReport } from '../src/summaries';
import { emptyWorkspace, sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, hiringPlanSchema } from '../src/tools/schemas';

const NOW = new Date('2026-12-24T12:00:00Z');
const OPTS = { month: '2026-12', asOf: '2026-12-24' };

/** $600K in the bank, $60K/month burn, nothing else, 24 months from 2026-12. */
const BASE = {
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
};

const wsWith = (runway: Partial<Workspace['runway']> = {}): Workspace => {
  const ws = emptyWorkspace(NOW);
  ws.runway = { ...ws.runway, ...BASE, ...runway };
  return ws;
};

describe('hiring_plan fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(hiringPlanSchema.safeParse(args).error!.issues[0]);

  it('accepts no arguments, hires with a number or YYYY-MM start, months and a raise', () => {
    expect(hiringPlanSchema.safeParse({}).success).toBe(true);
    expect(hiringPlanSchema.safeParse({ hires: [] }).success).toBe(true);
    expect(
      hiringPlanSchema.safeParse({
        hires: [
          { role: 'Senior engineer', salary: 16_000, start: 3 },
          { role: 'Designer', salary: 12_000, start: '2027-06' },
        ],
        months: 36,
        raise: { amount: 300_000, month: 6 },
      }).success,
    ).toBe(true);
    expect(hiringPlanSchema.safeParse({ months: 1 }).success).toBe(true);
    expect(hiringPlanSchema.safeParse({ raise: { amount: 1 } }).success).toBe(true);
    expect(hiringPlanSchema.safeParse({ hires: Array.from({ length: 20 }, () => ({ role: 'Dev', salary: 1, start: 24 })) }).success).toBe(true);
  });

  it('refuses a bad hire and names the field', () => {
    expect(bad({ hires: [{ role: 'Dev', salary: 0, start: 1 }] })).toBe(
      'hires.0.salary: salary must be more than 0 (the fully loaded monthly cost); to leave a hire out, omit it from hires',
    );
    expect(bad({ hires: [{ role: 'Dev', salary: -5_000, start: 1 }] })).toContain('hires.0.salary: ');
    expect(bad({ hires: [{ role: 'Dev', salary: '10000', start: 1 }] })).toContain('hires.0.salary: ');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: 0 }] })).toContain('hires.0.start: ');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: 25 }] })).toContain('hires.0.start: ');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: 1.5 }] })).toContain('hires.0.start: ');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: '2027-13' }] })).toBe('hires.0.start: Use a calendar month YYYY-MM');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: 'March' }] })).toBe('hires.0.start: Use a calendar month YYYY-MM');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: '2027-02-01' }] })).toContain('hires.0.start: ');
    expect(bad({ hires: [{ role: '', salary: 10_000, start: 1 }] })).toBe('hires.0.role: A role (or title) is needed.');
    expect(bad({ hires: [{ role: '  ', salary: 10_000, start: 1 }] })).toContain('hires.0.role: ');
    expect(bad({ hires: [{ role: 'x'.repeat(81), salary: 10_000, start: 1 }] })).toContain('hires.0.role: ');
    expect(bad({ hires: [{ role: 'Dev', salary: 10_000, start: 1, salary2: 1 }] })).toBe('hires.0: Unknown field salary2. Valid fields: role, salary, start.');
    expect(bad({ hires: Array.from({ length: 21 }, () => ({ role: 'Dev', salary: 1, start: 1 })) })).toBe(
      'hires: Too big: expected array to have <=20 items',
    );
  });

  it('refuses a bad months or raise value and names the field', () => {
    expect(bad({ months: 0 })).toBe('months: Too small: expected number to be >=1');
    expect(bad({ months: 37 })).toBe('months: Too big: expected number to be <=36');
    expect(bad({ months: 1.5 })).toBe('months: Invalid input: expected int, received number');
    expect(bad({ months: '18' })).toBe('months: Invalid input: expected number, received string');
    expect(bad({ raise: { amount: 0 } })).toBe('raise.amount: raise.amount must be more than 0');
    expect(bad({ raise: { amount: 'lots' } })).toContain('raise.amount: ');
    expect(bad({ raise: { amount: 100_000, month: 0 } })).toContain('raise.month: ');
    expect(bad({ raise: { amount: 100_000, month: 25 } })).toContain('raise.month: ');
    expect(bad({ raise: { amount: 100_000, month: 1.5 } })).toContain('raise.month: ');
    expect(bad({ raise: { amount: 100_000, extra: 1 } })).toBe('raise: Unknown field extra. Valid fields: amount, month.');
    expect(bad({ raise: 100_000 })).toContain('raise: ');
    expect(bad({ hires: {} })).toContain('hires: ');
  });

  it('has no save field: save is refused as an unknown field, naming the valid fields', () => {
    expect(bad({ save: false })).toBe('Unknown field save. Valid fields: hires, months, raise.');
    expect(bad({ monthlyBurn: 5_000 })).toContain('Unknown field monthlyBurn.');
  });

  it('keeps the field descriptions and bounds in the JSON schema the model sees', () => {
    const std = hiringPlanSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required).toBeUndefined();
    expect(json.properties.hires.type).toBe('array');
    expect(json.properties.hires.maxItems).toBe(20);
    expect(json.properties.hires.description).toContain('add on top of the saved runway plan');
    expect(json.properties.hires.items.additionalProperties).toBe(false);
    expect(json.properties.hires.items.required).toEqual(['role', 'salary', 'start']);
    expect(json.properties.hires.items.properties.start.anyOf).toHaveLength(2);
    expect(json.properties.hires.items.properties.start.description).toContain('1 to 24');
    expect(json.properties.months.type).toBe('integer');
    expect(json.properties.months.minimum).toBe(1);
    expect(json.properties.months.maximum).toBe(36);
    expect(json.properties.months.description).toContain('Default 18');
    expect(json.properties.raise.additionalProperties).toBe(false);
    expect(json.properties.raise.properties.amount.exclusiveMinimum).toBe(0);
    expect(json.properties.raise.properties.month.maximum).toBe(24);
  });
});

describe('the hiring plan text and structured output on the $600K base plan', () => {
  const report = hiringPlanReport(wsWith(), {}, OPTS);
  const text = report.lines.join('\n');

  it('no hires: the headline matches the saved plan and says nothing changed', () => {
    expect(report.lines[0]).toBe('Hiring plan (USD; planning model, month 1 = 2026-12, 18-month horizon):');
    expect(text).toMatch(/ {2}Month +Label +Headcount +Added payroll +Total costs +Net burn +Cash/);
    expect(text).toMatch(/ {2}1 +2026-12 +0 +\$0 +\$60K +\$60K +\$540K/);
    expect(text).toMatch(/ {2}10 +2027-09 +0 +\$0 +\$60K +\$60K +\$0/);
    expect(text).toMatch(/ {2}11 +2027-10 +0 +\$0 +\$60K +\$60K +-\$60K/);
    expect(text).toContain('- Saved runway plan (no hires added): cash runs out in month 11 (2027-10); runway 10.0 months.');
    expect(text).toContain('- No hires: the runway is unchanged.');
    expect(text).toContain('- Total payroll added over the 18-month horizon: $0.');
    expect(report.months).toHaveLength(18);
    expect(report.summary).toEqual({
      cashOutMonth: 11,
      cashOutLabel: '2027-10',
      runwayMonths: 10,
      baselineCashOutMonth: 11,
      baselineCashOutLabel: '2027-10',
      baselineRunwayMonths: 10,
      runwayDifferenceMonths: 0,
    });
    expect(report.totals).toEqual({ addedPayroll: 0, monthlyAddedPayroll: 0, hires: 0 });
  });

  it('one hire in month 3: the hire line, the month-3 row, and the shorter runway against 10.0', () => {
    const r = hiringPlanReport(wsWith(), { hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] }, OPTS);
    const t = r.lines.join('\n');
    expect(t).toContain('- Engineer: $10K/month from month 3 (2027-02).');
    expect(t).toMatch(/ {2}2 +2027-01 +0 +\$0 +\$60K +\$60K +\$480K/);
    expect(t).toMatch(/ {2}3 +2027-02 +1 +\$10K +\$70K +\$70K +\$410K/);
    expect(t).toMatch(/ {2}9 +2027-08 +1 +\$10K +\$70K +\$70K +-\$10K/);
    expect(t).toMatch(/ {2}Total +\$160K +\$1\.24M +\$1\.24M +-\$640K/);
    expect(t).toContain('- With the 1 hire: cash runs out in month 9 (2027-08); runway 8.9 months.');
    expect(t).toContain('- Without the hires (same plan): cash runs out in month 11 (2027-10); runway 10.0 months.');
    expect(t).toContain('- Runway difference: -1.1 months (shorter with the hires).');
    expect(t).toContain('- Total payroll added over the 18-month horizon: $160K (1 hire; $10K/month by the last month).');
    expect(r.months[0]).toEqual({ month: 1, label: '2026-12', headcount: 0, addedPayroll: 0, costs: 60_000, netBurn: 60_000, endCash: 540_000 });
    expect(r.months[2]).toEqual({ month: 3, label: '2027-02', headcount: 1, addedPayroll: 10_000, costs: 70_000, netBurn: 70_000, endCash: 410_000 });
    expect(r.summary).toMatchObject({ cashOutMonth: 9, cashOutLabel: '2027-08', runwayMonths: 8.86, baselineRunwayMonths: 10, runwayDifferenceMonths: -1.14 });
    expect(r.totals).toEqual({ addedPayroll: 160_000, monthlyAddedPayroll: 10_000, hires: 1 });
  });

  it('two hires from different months; the summary uses the plural', () => {
    const r = hiringPlanReport(
      wsWith(),
      {
        hires: [
          { role: 'Designer', salary: 8_000, start: 2 },
          { role: 'Sales', salary: 12_000, start: 5 },
        ],
      },
      OPTS,
    );
    const t = r.lines.join('\n');
    expect(t).toContain('- Designer: $8,000/month from month 2 (2027-01).');
    expect(t).toContain('- Sales: $12K/month from month 5 (2027-04).');
    expect(t).toMatch(/ {2}2 +2027-01 +1 +\$8,000 +\$68K +\$68K +\$472K/);
    expect(t).toMatch(/ {2}5 +2027-04 +2 +\$20K +\$80K +\$80K +\$256K/);
    expect(t).toContain('- With the 2 hires: cash runs out in month 9 (2027-08); runway 8.2 months.');
    expect(t).toContain('- Runway difference: -1.8 months (shorter with the hires).');
    expect(t).toContain('- Total payroll added over the 18-month horizon: $304K (2 hires; $20K/month by the last month).');
    expect(r.totals).toEqual({ addedPayroll: 304_000, monthlyAddedPayroll: 20_000, hires: 2 });
  });

  it('a raise is included in both plans, so the difference is the hires alone', () => {
    const r = hiringPlanReport(wsWith(), { raise: { amount: 300_000, month: 6 }, hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] }, OPTS);
    const t = r.lines.join('\n');
    expect(t).toMatch(/ {2}6 +2027-05 +1 +\$10K +\$70K +\$70K +\$500K/);
    expect(t).toContain('- Includes a planned raise of $300K in month 6 (2027-05), in both plans.');
    expect(r.summary).toMatchObject({ cashOutMonth: 14, runwayMonths: 13.14, baselineCashOutMonth: 16, baselineRunwayMonths: 15, runwayDifferenceMonths: -1.86 });
    // With no hires, the raise alone: the same runway with and without the hires, difference 0.
    const alone = hiringPlanReport(wsWith(), { raise: { amount: 300_000 } }, OPTS);
    expect(alone.summary).toMatchObject({ cashOutMonth: 16, runwayMonths: 15, baselineRunwayMonths: 15, runwayDifferenceMonths: 0 });
    expect(alone.lines.join('\n')).toContain('- Saved runway plan (no hires added): cash runs out in month 16 (2028-03); runway 15.0 months.');
  });

  it('a YYYY-MM start month resolves against the current month (month 1)', () => {
    const r = hiringPlanReport(wsWith(), { hires: [{ role: 'Engineer', salary: 10_000, start: '2027-02' }] }, OPTS);
    expect(r.lines.join('\n')).toContain('- Engineer: $10K/month from month 3 (2027-02).');
    expect(r.months[2]).toMatchObject({ month: 3, headcount: 1, addedPayroll: 10_000 });
    expect(r.summary.runwayMonths).toBe(8.86);
  });

  it('months truncates the horizon: 6 rows, cash does not run out, a later hire adds nothing', () => {
    const r = hiringPlanReport(wsWith(), { months: 6, hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] }, OPTS);
    expect(r.months).toHaveLength(6);
    expect(r.months[5]).toMatchObject({ month: 6, label: '2027-05', endCash: 200_000 });
    expect(r.summary).toMatchObject({ cashOutMonth: null, runwayMonths: null, baselineCashOutMonth: null, baselineRunwayMonths: null, runwayDifferenceMonths: 0 });
    expect(r.lines.join('\n')).toContain('- With the 1 hire: cash does not run out within the 6-month horizon.');
    expect(r.lines.join('\n')).toContain('- Runway difference: 0.0 months (no change).');
    expect(r.lines.join('\n')).not.toContain('Showing months');
    const late = hiringPlanReport(wsWith(), { months: 6, hires: [{ role: 'Later', salary: 15_000, start: 9 }] }, OPTS);
    expect(late.lines.join('\n')).toContain('- 1 hire starts after the 6-month horizon and adds nothing inside it.');
    expect(late.totals.addedPayroll).toBe(0);
    expect(late.summary.runwayDifferenceMonths).toBe(0);
  });
});

describe('the hiring plan on the bundled sample plan', () => {
  const sample = sampleWorkspace(NOW);

  it('no hires equals the saved runway over the 18-month default horizon (13.31 months, out in month 14)', () => {
    const r = hiringPlanReport(sample, {}, OPTS);
    expect(r.months).toHaveLength(18);
    expect(r.months[0]).toEqual({ month: 1, label: '2026-12', headcount: 0, addedPayroll: 0, costs: 152_560, netBurn: 110_560, endCash: 1_339_440 });
    expect(r.months[1]).toEqual({ month: 2, label: '2027-01', headcount: 0, addedPayroll: 0, costs: 171_510.4, netBurn: 125_730.4, endCash: 1_213_709.6 });
    expect(r.months[2]).toEqual({ month: 3, label: '2027-02', headcount: 0, addedPayroll: 0, costs: 170_524.74, netBurn: 120_624.54, endCash: 1_093_085.06 });
    expect(r.summary).toEqual({
      cashOutMonth: 14,
      cashOutLabel: '2028-01',
      runwayMonths: 13.31,
      baselineCashOutMonth: 14,
      baselineCashOutLabel: '2028-01',
      baselineRunwayMonths: 13.31,
      runwayDifferenceMonths: 0,
    });
    expect(r.totals).toEqual({ addedPayroll: 0, monthlyAddedPayroll: 0, hires: 0 });
    expect(r.lines.join('\n')).toContain('- Saved runway plan (no hires added): cash runs out in month 14 (2028-01); runway 13.3 months.');
  });

  it('adds a new hire on top of the saved hires: $20K from month 4 shortens runway to 11.29 months, out in month 12', () => {
    const r = hiringPlanReport(sample, { hires: [{ role: 'Product designer', salary: 20_000, start: 4 }] }, OPTS);
    const t = r.lines.join('\n');
    // Month 3: the sample's saved senior engineer joins; the new hire does not show until month 4.
    expect(r.months[2]).toMatchObject({ month: 3, headcount: 0, addedPayroll: 0, netBurn: 120_624.54, endCash: 1_093_085.06 });
    // Month 4: sample payroll $134K + $20K new = $154K; costs $191,608.55; net burn $137,217.33; end $955,867.74.
    expect(r.months[3]).toEqual({ month: 4, label: '2027-03', headcount: 1, addedPayroll: 20_000, costs: 191_608.55, netBurn: 137_217.33, endCash: 955_867.74 });
    expect(r.months[11]).toMatchObject({ month: 12, label: '2027-11', headcount: 1, addedPayroll: 20_000, endCash: -76_781.19 });
    expect(r.summary).toEqual({
      cashOutMonth: 12,
      cashOutLabel: '2027-11',
      runwayMonths: 11.29,
      baselineCashOutMonth: 14,
      baselineCashOutLabel: '2028-01',
      baselineRunwayMonths: 13.31,
      runwayDifferenceMonths: -2.02,
    });
    // Months 4 to 18 = 15 x $20K.
    expect(r.totals).toEqual({ addedPayroll: 300_000, monthlyAddedPayroll: 20_000, hires: 1 });
    expect(t).toContain('Hiring plan (USD; planning model, month 1 = 2026-12, 18-month horizon):');
    expect(t).toContain('- Product designer: $20K/month from month 4 (2027-03).');
    expect(t).toMatch(/ {2}4 +2027-03 +1 +\$20K +\$192K +\$137K +\$956K/);
    expect(t).toContain('- With the 1 hire: cash runs out in month 12 (2027-11); runway 11.3 months.');
    expect(t).toContain('- Without the hires (same plan): cash runs out in month 14 (2028-01); runway 13.3 months.');
    expect(t).toContain('- Runway difference: -2.0 months (shorter with the hires).');
    expect(t).toContain('- Gross margin 82%: total costs include cost of revenue (revenue less gross profit), not only payroll and opex.');
    // costs - revenue = netBurn: month 4 revenue is 42,000 x 1.09^3 = 54,391.22.
    expect(r.months[3].costs - r.months[3].netBurn).toBeCloseTo(54_391.22, 2);
    expect(sample.runway.hires).toHaveLength(2);
  });

  it('the error while resolving a YYYY-MM start names the hire', () => {
    expect(() => hiringPlanReport(sample, { hires: [{ role: 'Designer', salary: 10_000, start: '2026-01' }] }, OPTS)).toThrow(
      'Hire 1 (Designer): start 2026-01 is before the current month (2026-12)',
    );
  });
});

describe('the hiring plan: other plans, currency and errors', () => {
  it('a blank workspace (no numbers) says not set up yet; a hire gives it numbers', () => {
    const blank = emptyWorkspace(NOW);
    const r = hiringPlanReport(blank, {}, OPTS);
    expect(r.lines[0]).toBe('Hiring plan: not set up yet.');
    expect(r.months).toHaveLength(18);
    expect(r.months.every((m) => m.endCash === 0 && m.netBurn === 0)).toBe(true);
    const hired = hiringPlanReport(blank, { hires: [{ role: 'Engineer', salary: 10_000, start: 1 }] }, OPTS);
    expect(hired.lines[0]).toContain('Hiring plan (USD;');
    // No cash, $10K/month from month 1: the first month ends below zero; out in month 1, runway 0 months.
    expect(hired.months[0]).toMatchObject({ month: 1, headcount: 1, addedPayroll: 10_000, netBurn: 10_000, endCash: -10_000 });
    expect(hired.summary.cashOutMonth).toBe(1);
    expect(hired.summary.runwayMonths).toBe(0);
    expect(hired.summary.baselineCashOutMonth).toBeNull();
    expect(hired.summary.runwayDifferenceMonths).toBeNull();
  });

  it('keeps the saved hires in both plans and adds the new hire on top', () => {
    const ws = wsWith({ hires: [{ month: 1, title: 'Saved engineer', monthlyCost: 5_000 }] });
    const r = hiringPlanReport(ws, { hires: [{ role: 'New sales', salary: 10_000, start: 3 }] }, OPTS);
    expect(r.months[0]).toMatchObject({ month: 1, headcount: 0, addedPayroll: 0, netBurn: 65_000, endCash: 535_000 });
    expect(r.months[2]).toMatchObject({ month: 3, headcount: 1, addedPayroll: 10_000, netBurn: 75_000, endCash: 395_000 });
    expect(r.summary.baselineRunwayMonths).toBe(9.23);
    expect(r.summary.runwayMonths).toBeLessThan(9.23);
    expect(r.totals.addedPayroll).toBe(160_000);
  });

  it('uses the company currency in the text', () => {
    const ws = wsWith();
    ws.company.currency = 'EUR';
    const r = hiringPlanReport(ws, { hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] }, OPTS);
    expect(r.lines[0]).toBe('Hiring plan (EUR; planning model, month 1 = 2026-12, 18-month horizon):');
    expect(r.lines.join('\n')).toContain('- Engineer: €10K/month from month 3 (2027-02).');
  });

  it('refuses invalid hires and months with the core error', () => {
    expect(() => hiringPlanReport(wsWith(), { hires: [{ role: 'Dev', salary: 0, start: 1 }] }, OPTS)).toThrow('Hire 1 (Dev): salary must be a number more than 0');
    expect(() => hiringPlanReport(wsWith(), { hires: [{ role: 'Dev', salary: 10_000, start: 25 }] }, OPTS)).toThrow('Hire 1 (Dev): start must be a whole month from 1 to 24');
    expect(() => hiringPlanReport(wsWith(), { hires: [{ role: 'Dev', salary: 10_000, start: '2028-12' }] }, OPTS)).toThrow('is 25 months from the current month (2026-12)');
    expect(() => hiringPlanReport(wsWith(), { months: 37 }, OPTS)).toThrow('months must be a whole number from 1 to 36');
  });
});
