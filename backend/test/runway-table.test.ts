/**
 * Month-by-month runway table in the tool schema and the assistant's text (2026-12-24, round 35): runway_table
 * takes the runway simulator's fields (all optional: omitted fields keep the saved values; hires, raises and
 * oneOffs replace the saved lists) plus months (default 12, capped at the horizon), runs the same simulateRunway
 * with the option exercise cash from the cap table, and returns { months, cashOutMonth, runwayMonths }. Text: a
 * compact aligned table for the first N months with a totals row and the summary lines. The numbers are the
 * hand-checked ones of code/test/runway-table.test.ts on the bundled sample plan.
 */
import { describe, expect, it } from 'vitest';
import { runwayTableReport } from '../src/summaries';
import { emptyWorkspace, sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, runwayTableSchema } from '../src/tools/schemas';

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

describe('runway_table fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(runwayTableSchema.safeParse(args).error!.issues[0]);

  it('accepts any subset of the runway simulator fields plus months', () => {
    expect(runwayTableSchema.safeParse({}).success).toBe(true);
    expect(runwayTableSchema.safeParse({ months: 1 }).success).toBe(true);
    expect(runwayTableSchema.safeParse({ months: 120 }).success).toBe(true);
    const full = {
      ...BASE,
      hires: [{ id: 'h1', month: 3, title: 'Engineer', monthlyCost: 16_000 }],
      raises: [{ id: 'r1', month: 6, amount: 1_000_000, label: 'Seed' }],
      oneOffs: [{ month: 2, amount: 18_000, label: 'Audit' }],
      horizonMonths: 120,
      months: 24,
    };
    expect(runwayTableSchema.safeParse(full).success).toBe(true);
  });

  it('refuses a bad months value and names the field', () => {
    expect(bad({ months: 0 })).toBe('months: Too small: expected number to be >=1');
    expect(bad({ months: 121 })).toBe('months: Too big: expected number to be <=120');
    expect(bad({ months: 1.5 })).toBe('months: Invalid input: expected int, received number');
    expect(bad({ months: '12' })).toBe('months: Invalid input: expected number, received string');
    expect(bad({ months: null })).toBe('months: Invalid input: expected number, received null');
  });

  it('refuses a bad plan value and names the field', () => {
    expect(bad({ cash: 'lots' })).toBe('cash: Invalid input: expected number, received string');
    expect(bad({ monthlyPayroll: -1 })).toContain('monthlyPayroll: ');
    expect(bad({ monthlyOpex: -1 })).toContain('monthlyOpex: ');
    expect(bad({ revenueGrowthPct: 501 })).toContain('revenueGrowthPct: ');
    expect(bad({ grossMarginPct: 101 })).toContain('grossMarginPct: ');
    expect(bad({ horizonMonths: 121 })).toContain('horizonMonths: ');
    expect(bad({ hires: [{ month: 0, monthlyCost: 1 }] })).toContain('hires.0.month: ');
    expect(bad({ raises: [{ month: 1, amount: -1 }] })).toContain('raises.0.amount: ');
    expect(bad({ oneOffs: [{ month: 1, amount: 'x' }] })).toContain('oneOffs.0.amount: ');
  });

  it('has no save field: save is refused as an unknown field, naming the valid fields', () => {
    expect(bad({ save: false })).toBe(
      'Unknown field save. Valid fields: cash, monthlyRevenue, revenueGrowthPct, grossMarginPct, monthlyPayroll, monthlyOpex, opexGrowthPct, hires, raises, oneOffs, horizonMonths, months.',
    );
    expect(bad({ monthlyBurn: 5_000 })).toContain('Unknown field monthlyBurn.');
    expect(bad({ hires: [{ month: 1, monthlyCost: 1, salary: 1 }] })).toContain('hires.0: Unknown field salary.');
  });

  it('keeps the plan field descriptions in the JSON schema the model sees', () => {
    const std = runwayTableSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required).toBeUndefined();
    expect(json.properties.cash.description).toContain('Cash in the bank today');
    expect(json.properties.horizonMonths.type).toBe('integer');
    expect(json.properties.hires.items.additionalProperties).toBe(false);
    expect(json.properties.hires.maxItems).toBe(200);
    expect(json.properties.months.type).toBe('integer');
    expect(json.properties.months.minimum).toBe(1);
    expect(json.properties.months.maximum).toBe(120);
    expect(json.properties.months.description).toContain('Default 12');
  });
});

describe('the runway table text and structured months on the sample plan', () => {
  const report = runwayTableReport(sampleWorkspace(NOW), {}, OPTS);
  const text = report.lines.join('\n');

  it('heads the table and shows the hand-checked first months', () => {
    expect(report.lines[0]).toBe('Runway table (USD; planning model, month 1 = 2026-12):');
    expect(text).toMatch(/ {2}Month +Label +Start cash +Revenue +Payroll +Opex +One-offs +Raised +Net burn +End cash/);
    // Month 1: $1.45M - $110,560 = $1.34M; revenue $42K, payroll $118K, opex $27K.
    expect(text).toMatch(/ {2}1 +2026-12 +\$1\.45M +\$42K +\$118K +\$27K +\$0 +\$0 +\$111K +\$1\.34M/);
    // Month 2: the $18K SOC 2 one-off; revenue $45.8K, opex $27.3K, net burn $126K, end $1.21M.
    expect(text).toMatch(/ {2}2 +2027-01 +\$1\.34M +\$45\.8K +\$118K +\$27\.3K +\$18K +\$0 +\$126K +\$1\.21M/);
    // Month 3: the senior engineer joins, payroll $134K; month 5: the account executive, payroll $147K.
    expect(text).toMatch(/ {2}3 +2027-02 +\$1\.21M +\$49\.9K +\$134K +\$27\.5K +\$0 +\$0 +\$121K +\$1\.09M/);
    expect(text).toMatch(/ {2}5 +2027-04 +\$976K +\$59\.3K +\$147K +\$28\.1K +\$0 +\$0 +\$126K +\$849K/);
    expect(report.lines.filter((l) => /^ {2}\d+ +20\d\d-\d\d /.test(l))).toHaveLength(12);
  });

  it('shows the totals row over the whole 36-month horizon', () => {
    expect(text).toMatch(/ {2}Total +\$1\.45M +\$9\.92M +\$5\.21M +\$1\.16M +\$18K +\$0 +-\$1\.74M +\$3\.19M/);
    expect(text).toContain('- Showing months 1-12 of the 36-month horizon; the Total row covers all 36 months (pass months to see more).');
  });

  it('gives the summary lines: runway, cash-out month, insights and the gross margin note', () => {
    expect(text).toContain('Runway: 13.3 months, default dead. Cash $1.45M, net burn $111K/month.');
    expect(text).toContain('- Cash runs out in month 14 (2028-01).');
    expect(text).toContain('- Cash runs out in 2028-01 (13.3 months of runway on this plan).');
    expect(text).toContain('- Breakeven would arrive in 2028-08, after the cash is gone.');
    expect(text).toContain('- Gross margin 82%: cost of revenue (revenue less gross profit) is in net burn, not in the payroll, opex and one-off columns.');
  });

  it('returns structured months: month, label, startCash, revenue, costs, netBurn, endCash', () => {
    expect(report.months).toHaveLength(12);
    expect(report.months[0]).toEqual({ month: 1, label: '2026-12', startCash: 1_450_000, revenue: 42_000, costs: 152_560, netBurn: 110_560, endCash: 1_339_440 });
    // costs = payroll 118,000 + opex 27,270 + one-off 18,000 + cost of revenue (45,780 - 37,539.60 = 8,240.40) = 171,510.40.
    expect(report.months[1]).toEqual({ month: 2, label: '2027-01', startCash: 1_339_440, revenue: 45_780, costs: 171_510.4, netBurn: 125_730.4, endCash: 1_213_709.6 });
    for (const m of report.months) expect(Math.abs(m.costs - m.revenue - m.netBurn)).toBeLessThanOrEqual(0.011);
    expect(report.cashOutMonth).toBe(14);
    expect(report.runwayMonths).toBe(13.31);
  });
});

describe('the runway table: months, overrides and the base plan', () => {
  it('months limits the rows shown; the totals row still covers the horizon', () => {
    const r3 = runwayTableReport(sampleWorkspace(NOW), {}, { ...OPTS, months: 3 });
    expect(r3.months.map((m) => m.month)).toEqual([1, 2, 3]);
    expect(r3.lines.filter((l) => /^ {2}\d+ +20\d\d-\d\d /.test(l))).toHaveLength(3);
    expect(r3.lines.join('\n')).toContain('- Showing months 1-3 of the 36-month horizon;');
    expect(r3.lines.join('\n')).toMatch(/ {2}Total +\$1\.45M +\$9\.92M/);
    expect(r3.cashOutMonth).toBe(14);
  });

  it('months above the horizon is capped at the horizon and says so', () => {
    const r = runwayTableReport(wsWith(), {}, { ...OPTS, months: 50 });
    expect(r.months).toHaveLength(24);
    const text = r.lines.join('\n');
    expect(text).toContain('- months 50 is more than the 24-month horizon; showing all 24 months.');
    expect(text).not.toContain('Showing months');
    expect(text).not.toContain('Gross margin'); // 100% margin: nothing to explain
  });

  it('omitted fields keep the saved values; a hire override replaces the saved hires', () => {
    const ws = sampleWorkspace(NOW);
    // Only the cash changes: the saved hires, one-off and opex growth stay.
    const cash = runwayTableReport(ws, { cash: 2_000_000 }, { ...OPTS, months: 3 });
    expect(cash.months[0]).toMatchObject({ startCash: 2_000_000, endCash: 1_889_440 });
    const cashText = cash.lines.join('\n');
    // Month 2 keeps the saved $18K one-off; month 3 keeps the saved hire (payroll $134K).
    expect(cashText).toMatch(/ {2}2 +2027-01 +\$1\.89M +\$45\.8K +\$118K +\$27\.3K +\$18K +\$0 +\$126K +\$1\.76M/);
    expect(cashText).toMatch(/ {2}3 +2027-02 +\$1\.76M +\$49\.9K +\$134K +\$27\.5K +\$0 +\$0 +\$121K +\$1\.64M/);
    // hires replaces the saved list: one $10K hire from month 2 instead of the sample's two hires.
    const hire = runwayTableReport(ws, { hires: [{ month: 2, monthlyCost: 10_000 }] }, { ...OPTS, months: 5 });
    const hireText = hire.lines.join('\n');
    expect(hireText).toMatch(/ {2}1 +2026-12 +\$1\.45M +\$42K +\$118K +\$27K +\$0 +\$0 +\$111K +\$1\.34M/);
    expect(hireText).toMatch(/ {2}2 +2027-01 +\$1\.34M +\$45\.8K +\$128K +\$27\.3K +\$18K +\$0 +\$136K +\$1\.2M/);
    expect(hireText).toMatch(/ {2}3 +2027-02 +\$1\.2M +\$49\.9K +\$128K +\$27\.5K +\$0 +\$0 +\$115K +\$1\.09M/);
    expect(hireText).toMatch(/ {2}5 +2027-04 +\$978K +\$59\.3K +\$128K +\$28\.1K +\$0 +\$0 +\$107K +\$870K/);
    expect(hireText).not.toContain('$147K');
    // The saved workspace was not changed.
    expect(ws.runway.hires).toHaveLength(2);
  });

  it('$600K at $60K/month: $540K after month 1, $0 after month 10, out in month 11, -$840K at month 24', () => {
    const r = runwayTableReport(wsWith(), {}, OPTS);
    const text = r.lines.join('\n');
    expect(text).toMatch(/ {2}1 +2026-12 +\$600K +\$0 +\$50K +\$10K +\$0 +\$0 +\$60K +\$540K/);
    expect(text).toMatch(/ {2}10 +2027-09 +\$60K +\$0 +\$50K +\$10K +\$0 +\$0 +\$60K +\$0/);
    expect(text).toMatch(/ {2}11 +2027-10 +\$0 +\$0 +\$50K +\$10K +\$0 +\$0 +\$60K +-\$60K/);
    expect(text).toMatch(/ {2}Total +\$600K +\$0 +\$1\.2M +\$240K +\$0 +\$0 +\$1\.44M +-\$840K/);
    expect(text).toContain('Runway: 10.0 months, default dead. Cash $600K, net burn $60K/month.');
    expect(text).toContain('- Cash runs out in month 11 (2027-10).');
    expect(r.cashOutMonth).toBe(11);
    expect(r.runwayMonths).toBe(10);
    expect(r.months[0]).toEqual({ month: 1, label: '2026-12', startCash: 600_000, revenue: 0, costs: 60_000, netBurn: 60_000, endCash: 540_000 });
  });

  it('a raise shows in its month and pushes the cash-out out', () => {
    const r = runwayTableReport(wsWith(), { raises: [{ month: 6, amount: 300_000, label: 'Bridge' }] }, OPTS);
    const text = r.lines.join('\n');
    expect(text).toMatch(/ {2}6 +2027-05 +\$300K +\$0 +\$50K +\$10K +\$0 +\$300K +\$60K +\$540K/);
    expect(text).toContain('Runway: 15.0 months, default dead. Cash $600K, net burn $60K/month.');
    expect(text).toContain('- Cash runs out in month 16 (2028-03).');
    expect(r.cashOutMonth).toBe(16);
    expect(r.runwayMonths).toBe(15);
  });

  it('includes the option exercise cash from the cap table in the starting cash', () => {
    const ws = wsWith();
    ws.capTable.optionGrants = [{ holder: 'Maya', shares: 1_000, strikePrice: 10, exercised: 1_000 }];
    const r = runwayTableReport(ws, {}, OPTS);
    // $10,000 of exercise cash: $610K at $60K/month = 10.1667 -> 10.17 months.
    expect(r.months[0]!.startCash).toBe(610_000);
    expect(r.months[0]!.endCash).toBe(550_000);
    expect(r.runwayMonths).toBe(10.17);
    expect(r.cashOutMonth).toBe(11);
  });

  it('a plan with no numbers is not set up: no table, zeros in structured months', () => {
    const r = runwayTableReport(emptyWorkspace(NOW), {}, OPTS);
    expect(r.lines[0]).toBe('Runway table: not set up yet.');
    expect(r.lines.join('\n')).not.toContain('Start cash');
    expect(r.months).toHaveLength(12);
    expect(r.months[0]).toEqual({ month: 1, label: '2026-12', startCash: 0, revenue: 0, costs: 0, netBurn: 0, endCash: 0 });
    expect(r.cashOutMonth).toBeNull();
    expect(r.runwayMonths).toBeNull();
  });

  it('uses the company currency in the heading and cells', () => {
    const ws = wsWith();
    ws.company.currency = 'EUR';
    const r = runwayTableReport(ws, {}, OPTS);
    expect(r.lines[0]).toBe('Runway table (EUR; planning model, month 1 = 2026-12):');
    expect(r.lines.join('\n')).toContain('€');
    expect(r.months[0]!.startCash).toBe(600_000); // the structured numbers are plain amounts
  });

  it('a profitable plan has negative net burn and no cash-out month', () => {
    const r = runwayTableReport(
      wsWith({ monthlyRevenue: 100_000, grossMarginPct: 80, monthlyPayroll: 50_000, monthlyOpex: 20_000, horizonMonths: 3 }),
      {},
      OPTS,
    );
    const text = r.lines.join('\n');
    expect(text).toMatch(/ {2}1 +2026-12 +\$600K +\$100K +\$50K +\$20K +\$0 +\$0 +-\$10K +\$610K/);
    expect(text).toContain('Runway: beyond 3 months, profitable. Cash $600K, cash-flow positive by $10K/month.');
    expect(text).not.toContain('Cash runs out in month');
    // costs = payroll 50K + opex 20K + cost of revenue 20K (100K revenue at 80% margin) = 90K; 90K - 100K = -10K net burn.
    expect(r.months[0]).toEqual({ month: 1, label: '2026-12', startCash: 600_000, revenue: 100_000, costs: 90_000, netBurn: -10_000, endCash: 610_000 });
    expect(r.cashOutMonth).toBeNull();
    expect(r.runwayMonths).toBeNull();
  });
});
