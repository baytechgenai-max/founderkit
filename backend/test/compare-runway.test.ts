/**
 * Runway plan comparison in the tool schema and the assistant's text (2026-12-24, round 33):
 * compare_runway_plans takes a and b (the runway simulator's fields, each optional: omitted fields keep the
 * saved values; hires, raises and oneOffs replace the saved lists), runs both through simulateRunway with the
 * option exercise cash from the cap table, and returns { a, b, diff }. Text: a compact Plan A / Plan B table
 * and the difference line (B minus A, and which plan lasts longer). The numbers are the hand-checked ones of
 * code/test/runway-compare.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { runwayCompareReport } from '../src/summaries';
import { emptyWorkspace, type Workspace } from '../src/store';
import { compareRunwayPlansSchema, describeIssue, modelInput, runwayPlanSchema } from '../src/tools/schemas';

const NOW = new Date('2026-12-24T12:00:00Z');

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
const OPTS = { month: '2026-12', asOf: '2026-12-24' };

/** The messages the MCP SDK would show for these arguments (side labels included). */
function issueMessages(args: unknown): string[] {
  const res = compareRunwayPlansSchema['~standard'].validate(args) as { issues?: Array<{ message: string }> };
  return (res.issues ?? []).map((i) => i.message);
}

describe('compare_runway_plans fields in the tool schema', () => {
  const schema = compareRunwayPlansSchema;

  it('accepts two plans, each with any subset of the runway simulator fields', () => {
    expect(schema['~standard'].validate({ a: {}, b: {} })).not.toHaveProperty('issues');
    expect(schema['~standard'].validate({ a: BASE, b: { ...BASE, hires: [{ month: 1, monthlyCost: 10_000 }] } })).not.toHaveProperty('issues');
    const full = {
      ...BASE,
      hires: [{ id: 'h1', month: 3, title: 'Engineer', monthlyCost: 16_000 }],
      raises: [{ id: 'r1', month: 6, amount: 1_000_000, label: 'Seed' }],
      oneOffs: [{ month: 2, amount: 18_000, label: 'Audit' }],
      horizonMonths: 120,
    };
    expect(schema['~standard'].validate({ a: full, b: full })).not.toHaveProperty('issues');
  });

  it('refuses a missing or non-object side, naming Plan A or Plan B', () => {
    expect(issueMessages({ a: BASE })).toEqual(['Plan B: Invalid input: expected object, received undefined']);
    expect(issueMessages({ b: BASE })).toEqual(['Plan A: Invalid input: expected object, received undefined']);
    expect(issueMessages({ a: null, b: {} })).toEqual(['Plan A: Invalid input: expected object, received null']);
    expect(issueMessages({ a: [], b: {} })[0]).toContain('Plan A:');
    expect(issueMessages({ a: {}, b: 'plan' })[0]).toContain('Plan B:');
  });

  it('names the side on a bad field value', () => {
    expect(issueMessages({ a: { cash: 'lots' }, b: {} })).toEqual(['Plan A: cash: Invalid input: expected number, received string']);
    expect(issueMessages({ a: {}, b: { monthlyPayroll: -1 } })[0]).toMatch(/^Plan B: monthlyPayroll: /);
    expect(issueMessages({ a: {}, b: { monthlyOpex: -1 } })[0]).toMatch(/^Plan B: monthlyOpex: /);
    expect(issueMessages({ a: {}, b: { revenueGrowthPct: 501 } })[0]).toMatch(/^Plan B: revenueGrowthPct: /);
    expect(issueMessages({ a: {}, b: { grossMarginPct: 101 } })[0]).toMatch(/^Plan B: grossMarginPct: /);
    expect(issueMessages({ a: {}, b: { horizonMonths: 121 } })[0]).toMatch(/^Plan B: horizonMonths: /);
    expect(issueMessages({ a: {}, b: { horizonMonths: 1.5 } })[0]).toMatch(/^Plan B: horizonMonths: /);
    expect(issueMessages({ a: {}, b: { hires: [{ month: 0, monthlyCost: 1 }] } })[0]).toMatch(/^Plan B: hires\.0\.month: /);
    expect(issueMessages({ a: {}, b: { hires: [{ month: 1, monthlyCost: -1 }] } })[0]).toMatch(/^Plan B: hires\.0\.monthlyCost: /);
    expect(issueMessages({ a: { raises: [{ month: 1, amount: -1 }] }, b: {} })[0]).toMatch(/^Plan A: raises\.0\.amount: /);
    expect(issueMessages({ a: { oneOffs: [{ month: 1, amount: 'x' }] }, b: {} })[0]).toMatch(/^Plan A: oneOffs\.0\.amount: /);
  });

  it('names the side on an unknown field inside a plan, listing the valid fields', () => {
    const a = issueMessages({ a: { ...BASE, monthlyBurn: 5 }, b: {} });
    expect(a).toHaveLength(1);
    expect(a[0]).toContain('Plan A: Unknown field monthlyBurn.');
    expect(a[0]).toContain('Valid fields: cash, monthlyRevenue, revenueGrowthPct, grossMarginPct, monthlyPayroll, monthlyOpex, opexGrowthPct, hires, raises, oneOffs, horizonMonths.');
    const b = issueMessages({ a: {}, b: { hires: [{ month: 1, monthlyCost: 1, salary: 1 }] } });
    expect(b[0]).toContain('Plan B: hires.0: Unknown field salary.');
    expect(b[0]).toContain('Valid fields: id, month, title, monthlyCost.');
  });

  it('reports every bad side at once, each named', () => {
    const msgs = issueMessages({ a: { cash: 'lots' }, b: { monthlyPayroll: -1 } });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatch(/^Plan A: cash: /);
    expect(msgs[1]).toMatch(/^Plan B: monthlyPayroll: /);
  });

  it('refuses unknown top-level fields, naming the valid fields', () => {
    const msgs = issueMessages({ a: {}, b: {}, save: false });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('Unknown field save.');
    expect(msgs[0]).toContain('Valid fields: a, b.');
  });

  it('keeps the plan field descriptions in the JSON schema the model sees', () => {
    const std = schema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.required).toEqual(['a', 'b']);
    expect(json.additionalProperties).toBe(false);
    expect(json.properties.a.type).toBe('object');
    expect(json.properties.a.additionalProperties).toBe(false);
    expect(json.properties.a.properties.cash.description).toContain('Cash in the bank today');
    expect(json.properties.b.properties.horizonMonths.type).toBe('integer');
    expect(json.properties.b.properties.hires.items.additionalProperties).toBe(false);
    expect(json.properties.b.properties.hires.maxItems).toBe(200);
  });

  it('runwayPlanSchema itself describes the simulator fields and refuses unknown ones', () => {
    const one = modelInput({ plan: runwayPlanSchema });
    const bad = one.safeParse({ plan: { cash: 1, nope: 2 } });
    expect(bad.success).toBe(false);
    expect(describeIssue(bad.error!.issues[0])).toContain('Unknown field nope');
    expect(one.safeParse({ plan: { cash: 1 } }).success).toBe(true);
  });
});

describe('the runway comparison text', () => {
  it('heads the report and gives the hand-checked base and hire plans side by side', () => {
    const ws = wsWith();
    const report = runwayCompareReport(ws, {}, { hires: [{ month: 1, title: 'Engineer', monthlyCost: 10_000 }] }, OPTS);
    const text = report.lines.join('\n');
    expect(report.lines[0]).toBe('Runway plan comparison (USD; planning model):');
    expect(text).toMatch(/ {2}Plan A +Plan B/);
    expect(text).toMatch(/ {2}Runway +10\.0 months +8\.6 months/);
    expect(text).toMatch(/ {2}Cash-out +2027-10 +2027-08/);
    expect(text).toMatch(/ {2}Cash at horizon +\-\$840K +\-\$1\.08M/);
    expect(text).toMatch(/ {2}Status +default dead +default dead/);
    expect(text).toMatch(/ {2}Total raised +\$0 +\$0/);
    expect(text).toMatch(/ {2}Total burn +\$1\.44M +\$1\.68M/);
    expect(text).toMatch(/ {2}Cash-flow positive +never +never/);
    expect(report.lines.at(-1)).toBe(
      'Difference (B - A): runway -1.4 months, cash-out -2 months, cash at horizon -$240K, total raised $0, total burn +$240K. Plan A lasts longer (10.0 months vs 8.6 months).',
    );
    expect(report.a).toEqual({
      horizonMonths: 24,
      runwayMonths: 10,
      cashOutMonth: 11,
      cashOutLabel: '2027-10',
      endCash: -840_000,
      status: 'default-dead',
      defaultAlive: false,
      totalRaised: 0,
      totalBurn: 1_440_000,
      breakevenMonth: null,
      breakevenLabel: null,
      cashFlowPositiveMonth: null,
    });
    expect(report.b.runwayMonths).toBe(8.57);
    expect(report.b.cashOutMonth).toBe(9);
    expect(report.b.cashOutLabel).toBe('2027-08');
    expect(report.b.endCash).toBe(-1_080_000);
    expect(report.b.totalBurn).toBe(1_680_000);
    expect(report.diff).toEqual({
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

  it('a $300K raise in month 6 adds 5.0 months and Plan B lasts longer', () => {
    const report = runwayCompareReport(wsWith(), {}, { raises: [{ month: 6, amount: 300_000, label: 'Bridge' }] }, OPTS);
    const text = report.lines.join('\n');
    expect(text).toMatch(/ {2}Runway +10\.0 months +15\.0 months/);
    expect(text).toMatch(/ {2}Cash-out +2027-10 +2028-03/);
    expect(text).toMatch(/ {2}Cash at horizon +\-\$840K +\-\$540K/);
    expect(text).toMatch(/ {2}Total raised +\$0 +\$300K/);
    expect(text).toMatch(/ {2}Total burn +\$1\.44M +\$1\.44M/);
    expect(report.lines.at(-1)).toBe(
      'Difference (B - A): runway +5.0 months, cash-out +5 months, cash at horizon +$300K, total raised +$300K, total burn $0. Plan B lasts longer (15.0 months vs 10.0 months).',
    );
  });

  it('identical plans show zero difference on every line and the same runway', () => {
    const report = runwayCompareReport(wsWith(), {}, {}, OPTS);
    expect(report.diff).toEqual({
      runwayMonths: 0,
      cashOutMonth: 0,
      endCash: 0,
      totalRaised: 0,
      totalBurn: 0,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'tie',
    });
    expect(report.lines.at(-1)).toBe(
      'Difference (B - A): runway 0.0 months, cash-out 0 months, cash at horizon $0, total raised $0, total burn $0. Both plans last the same (10.0 months).',
    );
  });

  it('a plan that turns cash-flow positive is default alive, with its breakeven month and a horizon note', () => {
    // Costs $50K/month; revenue $30K growing 20%: month 4 revenue $51.84K covers the costs.
    const alive = { cash: 500_000, monthlyRevenue: 30_000, revenueGrowthPct: 20, monthlyPayroll: 45_000, monthlyOpex: 5_000, horizonMonths: 12 };
    const report = runwayCompareReport(wsWith(), {}, alive, OPTS);
    const text = report.lines.join('\n');
    expect(report.lines[1]).toBe('- Plan A is projected over 24 months; Plan B over 12 months.');
    expect(text).toMatch(/ {2}Runway +10\.0 months +12\+ months/);
    expect(text).toMatch(/ {2}Cash at horizon +\-\$840K +\$1\.09M/);
    expect(text).toMatch(/ {2}Status +default dead +default alive/);
    expect(text).toMatch(/ {2}Total burn +\$1\.44M +\-\$587K/);
    expect(text).toMatch(/ {2}Cash-flow positive +never +2027-03/);
    expect(report.b).toMatchObject({ status: 'default-alive', defaultAlive: true, breakevenMonth: 4, breakevenLabel: '2027-03', cashFlowPositiveMonth: 4 });
    expect(report.b.runwayMonths).toBeNull();
    expect(report.b.endCash).toBe(1_087_415.07);
    expect(report.b.totalBurn).toBe(-587_415.07);
    expect(report.lines.at(-1)).toBe(
      'Difference (B - A): cash at horizon +$1.93M, total raised $0, total burn -$2.03M. Plan B lasts longer (12+ months vs 10.0 months).',
    );
  });

  it('omitted fields keep the saved values and hires, raises and oneOffs replace the saved lists', () => {
    const ws = wsWith({
      cash: 900_000,
      monthlyRevenue: 50_000,
      revenueGrowthPct: 0,
      monthlyPayroll: 80_000,
      monthlyOpex: 20_000,
      opexGrowthPct: 2,
      hires: [{ month: 2, title: 'Designer', monthlyCost: 12_000 }],
      raises: [{ month: 5, amount: 200_000 }],
      oneOffs: [{ month: 1, amount: 10_000 }],
      horizonMonths: 18,
    });
    // Nothing overridden: both sides are the saved plan.
    const saved = runwayCompareReport(ws, {}, {}, OPTS);
    expect(saved.a.runwayMonths).not.toBeNull();
    expect(saved.diff).toMatchObject({ runwayMonths: 0, endCash: 0, lastsLonger: 'tie' });
    // b overrides one field (cash); everything else still comes from the saved plan.
    const moreCash = runwayCompareReport(ws, {}, { cash: 1_000_000 }, OPTS);
    expect(moreCash.a.endCash + 100_000).toBe(moreCash.b.endCash);
    expect(moreCash.a.runwayMonths).not.toBeNull();
    expect(moreCash.b.runwayMonths).toBeNull(); // $100K more keeps it past the 18-month horizon
    expect(moreCash.diff.lastsLonger).toBe('b');
    // a passes hires: []: the saved Designer is replaced (dropped), not merged.
    const noHires = runwayCompareReport(ws, { hires: [] }, {}, OPTS);
    expect(noHires.a.runwayMonths).toBeNull(); // without the Designer it lasts past the horizon
    expect(noHires.b.runwayMonths).not.toBeNull();
    expect(noHires.diff.lastsLonger).toBe('a');
  });

  it('includes the option exercise cash from the cap table in cash today', () => {
    const ws = wsWith();
    ws.capTable.optionGrants = [{ holder: 'Maya', shares: 1_000, strikePrice: 10, exercised: 1_000 }];
    const report = runwayCompareReport(ws, {}, {}, OPTS);
    // $10,000 of exercise cash: $610K at $60K/month = 10.1667 -> 10.17 months.
    expect(report.a.runwayMonths).toBe(10.17);
    expect(report.a.endCash).toBe(-830_000);
    expect(report.a.totalBurn).toBe(1_440_000);
  });

  it('a plan with no numbers is not set up, and a plan that lasts past the horizon wins', () => {
    const blank = runwayCompareReport(emptyWorkspace(NOW), {}, {}, OPTS);
    expect(blank.a.status).toBe('not-started');
    expect(blank.lines.at(-1)).toBe(
      'Difference (B - A): runway 0.0 months, cash at horizon $0, total raised $0, total burn $0. Neither plan has numbers yet.',
    );
    const rich = runwayCompareReport(wsWith(), {}, { cash: 2_000_000 }, OPTS);
    expect(rich.b.status).toBe('beyond-horizon');
    expect(rich.b.defaultAlive).toBeNull();
    expect(rich.lines.at(-1)).toBe(
      'Difference (B - A): cash at horizon +$1.4M, total raised $0, total burn $0. Plan B lasts longer (24+ months vs 10.0 months).',
    );
  });
});
