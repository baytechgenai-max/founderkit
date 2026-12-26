/**
 * Financials CSV export (2026-12-26, round 38): one CSV for the founder's numbers — the runway_table rows, the
 * export_cap_table_csv rows and the vesting_schedule rows — each alone or all three in one file with a `# kind`
 * section header. No separate math: every number is the underlying tool's. Quoting is RFC 4180, line endings LF as
 * export_cap_table_csv, numbers plain and dates ISO; a bad kind throws and an empty kind is flagged empty.
 */
import { describe, expect, it } from 'vitest';
import { CAPTABLE_CSV_COLUMNS, exportCapTableCsv } from '../src/captable-csv';
import { vestingSchedule, type CapTableInput, type Holder, type OptionGrant } from '../src/captable';
import {
  FINANCIALS_CSV_SECTION_KINDS,
  RUNWAY_CSV_COLUMNS,
  VESTING_CSV_COLUMNS,
  describeFinancialsCsv,
  exportFinancialsCsv,
  vestingCsvRows,
  type FinancialsCsvKind,
  type FinancialsCsvSource,
} from '../src/financials-csv';
import { runwayTable, runwayTableMonthRows, runwayWithOptionCash, type RunwayInput } from '../src/runway';

const ASOF = '2026-12-26';
const MONTH = '2026-12';

/** $600K in the bank, $60K/month burn, nothing else, 24 months from 2026-12: out in month 10. */
const BASE_RUNWAY: RunwayInput = {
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

/** $1.45M in the bank, $42K MRR, 78% gross margin, $118K payroll, $27K opex: the runway_table test plan. */
const GROWING_RUNWAY: RunwayInput = {
  cash: 1_450_000,
  monthlyRevenue: 42_000,
  revenueGrowthPct: 0,
  grossMarginPct: 78,
  monthlyPayroll: 118_000,
  monthlyOpex: 27_000,
  opexGrowthPct: 0,
  hires: [],
  raises: [],
  oneOffs: [],
  horizonMonths: 36,
};

const holders: Holder[] = [
  { id: 'h-ada', name: 'Ada, "The CEO" Lovelace', kind: 'founder', shares: 4_500_000 },
  { id: 'h-nw', name: 'Northwind Ventures, LP', kind: 'investor', shares: 1_250_000 },
];
const optionGrants: OptionGrant[] = [
  { id: 'grant-alice', holder: 'Alice "Ace" Chen', shares: 1_000_000, strikePrice: 0.1, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
  { id: 'grant-bob', holder: 'Bob, Advisor', shares: 50_000, strikePrice: 0, kind: 'advisor' },
];
const CAP: CapTableInput = { holders, optionGrants };

const workspace = (over: Partial<FinancialsCsvSource> = {}): FinancialsCsvSource => ({
  company: { name: 'Acme Robotics', currency: 'USD' },
  runway: BASE_RUNWAY,
  capTable: CAP,
  ...over,
});

const opts = (kind: FinancialsCsvKind, extra: Record<string, unknown> = {}) =>
  ({ kind, asOf: ASOF, month: MONTH, ...extra }) as Parameters<typeof exportFinancialsCsv>[1];

describe('exportFinancialsCsv: runway', () => {
  it('writes the runway_table rows under its header, with hand-checked plain numbers', () => {
    const e = exportFinancialsCsv(workspace(), opts('runway'));
    expect(e.kind).toBe('runway');
    expect(e.empty).toBe(false);
    expect(e.columns).toEqual(['month', 'cash', 'revenue', 'costs', 'netBurn', 'endCash']);
    expect(RUNWAY_CSV_COLUMNS.join(',')).toBe('month,cash,revenue,costs,netBurn,endCash');
    expect(e.fileName).toBe('acme-robotics-2026-12-26.runway.csv');
    const lines = e.csv.split('\n');
    expect(lines[0]).toBe('month,cash,revenue,costs,netBurn,endCash');
    // Month 1: $600K in the bank, $50K payroll + $10K opex = $60K costs and net burn, $540K left.
    expect(lines[1]).toBe('1,600000,0,60000,60000,540000');
    // Month 10: the cash runs out ($60K left at the start, -$60K, ending cash 0).
    expect(lines[10]).toBe('10,60000,0,60000,60000,0');
    // Default 12 months of the 24-month horizon; LF line endings and one final newline.
    expect(e.rows).toBe(12);
    expect(lines).toHaveLength(14); // 12 rows, the header and the empty string after the final newline
    expect(e.csv.endsWith('\n')).toBe(true);
    expect(e.csv.endsWith('\n\n')).toBe(false);
    expect(e.csv).not.toContain('\r');
    expect(e.csv).not.toContain('$');
    expect(e.csv).not.toContain('USD');
    expect(e.sections).toEqual([{ kind: 'runway', columns: [...RUNWAY_CSV_COLUMNS], rows: 12, empty: false }]);
  });

  it('matches runwayTableMonthRows month for month, including cost of revenue in costs and option exercise cash', () => {
    const exercised = { ...optionGrants[0]!, exercised: 250_000 };
    const src = workspace({ runway: GROWING_RUNWAY, capTable: { holders, optionGrants: [exercised] } });
    const e = exportFinancialsCsv(src, opts('runway', { months: 6 }));
    // Same plan runway_table builds: the saved plan, month 1 label, option exercise cash in cash today.
    // The 12-month cliff on grant-alice means 250,000 vested shares are exercisable at $0.10 = $25,000.
    const plan = runwayWithOptionCash({ ...GROWING_RUNWAY, startMonth: MONTH, currency: 'USD' }, { ...src.capTable, asOf: ASOF });
    const expected = runwayTableMonthRows(runwayTable(plan, { months: 6 }));
    const lines = e.csv.trimEnd().split('\n');
    expect(lines).toHaveLength(7);
    expect(e.rows).toBe(6);
    for (const [i, m] of expected.entries()) {
      expect(lines[i + 1]).toBe([m.month, m.startCash, m.revenue, m.costs, m.netBurn, m.endCash].join(','));
    }
    // Hand-checked month 1: $1.45M + $25,000 exercise cash = $1,475,000 start; $42K revenue at 78% = $32,760 GP;
    // costs = $118,000 payroll + $27,000 opex + $9,240 cost of revenue = $154,240; net burn $112,240.
    expect(lines[1]).toBe('1,1475000,42000,154240,112240,1362760');
    expect(e.columns).toEqual([...RUNWAY_CSV_COLUMNS]);
  });

  it('caps months at the horizon and keeps the default at 12', () => {
    const many = exportFinancialsCsv(workspace(), opts('runway', { months: 100 }));
    expect(many.rows).toBe(24);
    const three = exportFinancialsCsv(workspace(), opts('runway', { months: 3 }));
    expect(three.rows).toBe(3);
    expect(three.csv.trimEnd().split('\n')).toHaveLength(4);
  });

  it('is empty when the runway plan is not set up (status not-started)', () => {
    const e = exportFinancialsCsv(workspace({ runway: { cash: 0 } }), opts('runway'));
    expect(e.empty).toBe(true);
    expect(e.csv).toBe('');
    expect(e.rows).toBe(0);
    expect(e.columns).toEqual([]);
    expect(e.sections[0]).toMatchObject({ kind: 'runway', empty: true, rows: 0 });
    // Cash with no recurring costs is 'no-burn', not 'not-started': it exports.
    const cashOnly = exportFinancialsCsv(workspace({ runway: { cash: 100_000 } }), opts('runway'));
    expect(cashOnly.empty).toBe(false);
    expect(cashOnly.csv.split('\n')[1]).toBe('1,100000,0,0,0,100000');
  });
});

describe('exportFinancialsCsv: cap_table', () => {
  it('reuses exportCapTableCsv exactly: header, holder and optionGrant rows, and the file name', () => {
    const direct = exportCapTableCsv(workspace(), { asOf: ASOF });
    const e = exportFinancialsCsv(workspace(), opts('cap_table'));
    expect(e.kind).toBe('cap_table');
    expect(e.csv).toBe(direct.text);
    expect(e.fileName).toBe(direct.fileName);
    expect(e.fileName).toBe('acme-robotics-2026-12-26.cap-table.csv');
    expect(e.columns).toEqual([...CAPTABLE_CSV_COLUMNS]);
    expect(e.rows).toBe(4);
    const lines = e.csv.trimEnd().split('\n');
    expect(lines[0]).toBe('type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound');
    expect(lines[1]).toBe('holder,h-ada,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
    expect(lines[2]).toBe('holder,h-nw,"Northwind Ventures, LP",investor,1250000,,,,,,,');
    expect(lines[3]).toBe('optionGrant,grant-alice,,employee,1000000,"Alice ""Ace"" Chen",0.1,0,2025-01-01,48,12,');
    expect(lines[4]).toBe('optionGrant,grant-bob,,advisor,50000,"Bob, Advisor",0,0,,,,');
    expect(e.csv.endsWith('\n')).toBe(true);
  });

  it('is empty when the cap table has no holders and no option grants', () => {
    const e = exportFinancialsCsv(workspace({ capTable: { holders: [], optionGrants: [] } }), opts('cap_table'));
    expect(e.empty).toBe(true);
    expect(e.csv).toBe('');
    expect(e.rows).toBe(0);
    // A holder alone is not empty.
    const one = exportFinancialsCsv(workspace({ capTable: { holders: [holders[0]!] } }), opts('cap_table'));
    expect(one.empty).toBe(false);
    expect(one.rows).toBe(1);
    expect(one.csv.split('\n')[1]).toBe('holder,h-ada,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
  });
});

describe('exportFinancialsCsv: vesting', () => {
  it('writes every grant month by month from the cliff, matching vestingSchedule', () => {
    const e = exportFinancialsCsv(workspace(), opts('vesting'));
    expect(e.kind).toBe('vesting');
    expect(e.empty).toBe(false);
    expect(e.columns).toEqual(['grantId', 'holder', 'month', 'date', 'shares', 'vested', 'unvested']);
    expect(VESTING_CSV_COLUMNS.join(',')).toBe('grantId,holder,month,date,shares,vested,unvested');
    expect(e.fileName).toBe('acme-robotics-2026-12-26.vesting.csv');
    const lines = e.csv.trimEnd().split('\n');
    expect(lines[0]).toBe('grantId,holder,month,date,shares,vested,unvested');
    // grant-alice: 48 months, 12-month cliff, granted 2025-01-01 -> the first row is month 12 on 2026-01-01.
    expect(lines[1]).toBe('grant-alice,"Alice ""Ace"" Chen",12,2026-01-01,1000000,250000,750000');
    expect(lines[2]).toBe('grant-alice,"Alice ""Ace"" Chen",13,2026-02-01,1000000,270833,729167');
    // grant-bob has no vesting period: one row, no month or date, all shares vested.
    expect(lines).toHaveLength(1 + 37 + 1);
    expect(lines[lines.length - 1]).toBe('grant-bob,"Bob, Advisor",,,50000,50000,0');
    expect(e.rows).toBe(38);

    const schedule = vestingSchedule(CAP, { asOf: ASOF });
    const alice = schedule.grants.find((g) => g.id === 'grant-alice')!;
    const rows = vestingCsvRows(schedule.grants);
    expect(rows).toHaveLength(e.rows);
    for (const [i, ev] of alice.schedule.entries()) {
      const r = rows[i]!;
      expect(r[2]).toBe(String(12 + i));
      expect(r[3]).toBe(ev.date);
      expect(r[5]).toBe(String(ev.vested));
      expect(r[6]).toBe(String(alice.shares - ev.vested));
    }
    expect(alice.schedule[alice.schedule.length - 1]).toEqual({ date: '2029-01-01', vested: 1_000_000 });
    expect(lines[37]).toBe('grant-alice,"Alice ""Ace"" Chen",48,2029-01-01,1000000,1000000,0');
    // Dates are ISO, numbers plain.
    expect(e.csv).toMatch(/,\d{4}-\d{2}-\d{2},/);
    expect(e.csv).not.toContain('$');
    expect(e.csv).not.toContain('\r');
  });

  it('is empty when the saved cap table has no option grants', () => {
    const e = exportFinancialsCsv(workspace({ capTable: { holders } }), opts('vesting'));
    expect(e.empty).toBe(true);
    expect(e.csv).toBe('');
    expect(e.rows).toBe(0);
  });
});

describe('exportFinancialsCsv: all', () => {
  it('writes three sections in order under "# kind" lines, separated by a blank line', () => {
    const e = exportFinancialsCsv(workspace(), opts('all'));
    expect(e.kind).toBe('all');
    expect(e.empty).toBe(false);
    expect(e.fileName).toBe('acme-robotics-2026-12-26.financials.csv');
    const lines = e.csv.trimEnd().split('\n');
    expect(lines[0]).toBe('# runway');
    expect(lines[1]).toBe('month,cash,revenue,costs,netBurn,endCash');
    expect(lines[2]).toBe('1,600000,0,60000,60000,540000');
    const capAt = lines.indexOf('# cap_table');
    const vestAt = lines.indexOf('# vesting');
    expect(capAt).toBeGreaterThan(2);
    expect(vestAt).toBeGreaterThan(capAt);
    // A blank line before each "# kind" header after the first.
    expect(lines[capAt - 1]).toBe('');
    expect(lines[vestAt - 1]).toBe('');
    expect(lines[capAt + 1]).toBe('type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound');
    expect(lines[capAt + 2]).toBe('holder,h-ada,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
    expect(lines[vestAt + 1]).toBe('grantId,holder,month,date,shares,vested,unvested');
    expect(lines[vestAt + 2]).toBe('grant-alice,"Alice ""Ace"" Chen",12,2026-01-01,1000000,250000,750000');
    // Fresh exportCapTableCsv call: the cap_table section is the same rows.
    expect(lines.slice(capAt + 1, vestAt - 1).join('\n')).toBe(exportCapTableCsv(workspace(), { asOf: ASOF }).text.trimEnd());
    // Rows add up; columns are the three sections' columns without repeats.
    expect(e.rows).toBe(12 + 4 + 38);
    expect(e.columns).toEqual([
      'month', 'cash', 'revenue', 'costs', 'netBurn', 'endCash',
      'type', 'id', 'name', 'kind', 'shares', 'holder', 'strikePrice', 'exercised', 'grantDate', 'totalMonths', 'cliffMonths', 'afterRound',
      'grantId', 'date', 'vested', 'unvested',
    ]);
    expect(e.sections.map((s) => s.kind)).toEqual(['runway', 'cap_table', 'vesting']);
    expect(e.sections.map((s) => s.rows)).toEqual([12, 4, 38]);
    expect(e.sections.every((s) => !s.empty)).toBe(true);
    expect(e.csv.endsWith('\n')).toBe(true);
    expect(e.csv.endsWith('\n\n')).toBe(false);
    expect(e.csv).not.toContain('\r');
    expect(FINANCIALS_CSV_SECTION_KINDS).toEqual(['runway', 'cap_table', 'vesting']);
  });

  it('keeps all three sections when one is empty (header only), and is empty only when all three are', () => {
    const e = exportFinancialsCsv(workspace({ runway: { cash: 0 }, capTable: { holders, optionGrants } }), opts('all'));
    expect(e.empty).toBe(false);
    expect(e.csv).toContain('# runway\nmonth,cash,revenue,costs,netBurn,endCash\n\n# cap_table\n');
    expect(e.sections.map((s) => s.empty)).toEqual([true, false, false]);
    expect(e.rows).toBe(0 + 4 + 38);
    const none = exportFinancialsCsv({ company: { name: 'Empty', currency: 'USD' }, runway: { cash: 0 }, capTable: { holders: [], optionGrants: [] } }, opts('all'));
    expect(none.empty).toBe(true);
    expect(none.csv).toBe('');
    expect(none.rows).toBe(0);
    expect(none.columns).toEqual([]);
    expect(none.fileName).toBe('empty-2026-12-26.financials.csv');
  });
});

describe('exportFinancialsCsv: errors, quoting and purity', () => {
  it('refuses a bad kind with a clear error naming the valid kinds', () => {
    for (const bad of ['pdf', 'Runway', '', 'cap-table', null, undefined, 3]) {
      expect(() => exportFinancialsCsv(workspace(), { kind: bad as any })).toThrow(/kind must be one of runway, cap_table, vesting, all/);
    }
    expect(() => exportFinancialsCsv(workspace(), { kind: 'nope' as any })).toThrow('got "nope"');
  });

  it('quotes names with commas, quotes, newlines and edge spaces RFC 4180 style in the cap table and vesting', () => {
    const tricky = '  O"Brien, "The Boss"\nLtd  ';
    const cap: CapTableInput = {
      holders: [{ id: 'h1', name: tricky, kind: 'founder', shares: 100 }],
      optionGrants: [{ id: 'g1', holder: tricky, shares: 10, strikePrice: 1, grantDate: '2026-01-01', totalMonths: 2 }],
    };
    const e = exportFinancialsCsv(workspace({ capTable: cap }), opts('all', { months: 1 }));
    // One quoted cell per name, with the quote doubled and the newline kept inside the quotes.
    const quoted = '"  O""Brien, ""The Boss""\nLtd  "';
    expect(e.csv).toContain(`holder,h1,${quoted},founder,100,,,,,,,`);
    expect(e.csv).toContain(`optionGrant,g1,,,10,${quoted},1,0,2026-01-01,2,,`);
    // vestingSchedule trims the holder name (its own holder for the grant), so the vesting rows quote the trimmed name.
    const trimmed = '"O""Brien, ""The Boss""\nLtd"';
    expect(e.csv).toContain(`g1,${trimmed},1,2026-02-01,10,5,5`);
    expect(e.csv).toContain(`g1,${trimmed},2,2026-03-01,10,10,0`);
    // A plain name is not quoted.
    const plain = exportFinancialsCsv(workspace({ capTable: { holders: [{ id: 'h1', name: 'Ada Lovelace', kind: 'founder', shares: 100 }] } }), opts('cap_table'));
    expect(plain.csv).toContain('holder,h1,Ada Lovelace,founder,100,,,,,,,');
  });

  it('does not mutate its input and defaults the dates when they are not given', () => {
    const src = workspace();
    const before = JSON.stringify(src);
    const e = exportFinancialsCsv(src, opts('all'));
    expect(JSON.stringify(src)).toBe(before);
    const undated = exportFinancialsCsv(src, { kind: 'runway' });
    expect(undated.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(undated.month).toMatch(/^\d{4}-\d{2}$/);
    expect(undated.fileName).toBe(`acme-robotics-${undated.asOf}.runway.csv`);
    expect(undated.csv).toBe(e.csv.split('\n\n# cap_table')[0]!.replace(/^# runway\n/, '') + '\n');
    // A full Workspace-shaped object (with extra sections) works too.
    const wsLike = { ...workspace(), runway: { ...BASE_RUNWAY }, capTable: { ...CAP }, company: { name: 'Acme Robotics', currency: 'USD', stage: 'seed' } };
    expect(exportFinancialsCsv(wsLike, opts('runway')).csv).toBe(e.csv.split('\n\n# cap_table')[0]!.replace(/^# runway\n/, '') + '\n');
  });

  it('describes each kind with the file name and the row counts', () => {
    expect(describeFinancialsCsv(exportFinancialsCsv(workspace(), opts('runway')))).toContain('Runway CSV acme-robotics-2026-12-26.runway.csv: 12 months');
    expect(describeFinancialsCsv(exportFinancialsCsv(workspace(), opts('cap_table')))).toContain('Cap table CSV acme-robotics-2026-12-26.cap-table.csv: 4 rows');
    expect(describeFinancialsCsv(exportFinancialsCsv(workspace(), opts('vesting')))).toContain('Vesting CSV acme-robotics-2026-12-26.vesting.csv: 38 rows');
    const all = describeFinancialsCsv(exportFinancialsCsv(workspace(), opts('all')));
    expect(all).toContain('Financials CSV acme-robotics-2026-12-26.financials.csv');
    expect(all).toContain('# runway (12 months');
    expect(all).toContain('# cap_table (4 rows)');
    expect(all).toContain('# vesting (38 rows');
    expect(all).toContain('54 data rows in all');
  });
});
