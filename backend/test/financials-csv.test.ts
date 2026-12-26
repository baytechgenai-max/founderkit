/**
 * export_financials_csv over the MCP server (round 38): one read-only CSV download for the runway table, the cap
 * table and option vesting, each alone or all three as one CSV with a `# kind` section per kind. Each kind's rows
 * match the tool that owns the numbers (runway_table, export_cap_table_csv, vesting_schedule); names with commas
 * and quotes are quoted; a bad kind is refused; an empty workspace gets a clear message; nothing is written.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createFounderKitServer } from '../src/server';
import { Store, isoDate } from '../src/store';
import { financialsCsvEmptyMessage } from '../src/tools/financials-csv';
import { describeIssue, financialsCsvSchema } from '../src/tools/schemas';

type Result = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string; resource?: { uri?: string; mimeType?: string; text?: string } }>;
  structuredContent?: any;
};

const roots: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-financials-csv-'));
  roots.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

async function connect(home: string) {
  const store = new Store(home);
  const server = createFounderKitServer({ store, html: async () => '<!doctype html><html></html>' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'financials-csv-test', version: '0.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Result> =>
    (await client.callTool({ name, arguments: args })) as Result;
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { call, close };
}

const resourceOf = (res: Result) => res.content.find((c) => c.type === 'resource')?.resource;

const HOLDERS = [
  { id: 'h-ada', name: 'Ada, "The CEO" Lovelace', kind: 'founder', shares: 4_500_000 },
  { id: 'h-nw', name: 'Northwind Ventures, LP', kind: 'investor', shares: 1_250_000 },
];
const GRANTS = [
  { id: 'grant-alice', holder: 'Alice "Ace" Chen', shares: 1_000_000, strikePrice: 0.1, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
  { id: 'grant-bob', holder: 'Bob, Advisor', shares: 50_000, strikePrice: 0, kind: 'advisor' },
];
const RUNWAY = {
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
  horizonMonths: 24,
};

/** A saved (not sample) workspace with runway numbers, shareholders (quoted names) and option grants. */
async function saved(call: (name: string, args?: Record<string, unknown>) => Promise<Result>): Promise<void> {
  await call('reset_workspace', { mode: 'empty' });
  await call('set_company_profile', { name: 'Acme, "The" Robotics', currency: 'USD' });
  expect((await call('runway_simulator', { ...RUNWAY, save: true })).isError).toBeFalsy();
  expect((await call('cap_table_modeler', { holders: HOLDERS, optionGrants: GRANTS, optionPoolAvailable: 500_000 })).isError).toBeFalsy();
}

const ASOF = '2026-12-26';

describe('export_financials_csv input schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(financialsCsvSchema.safeParse(args).error!.issues[0]);

  it('requires kind, accepts the four kinds with optional asOf and months, and refuses anything else', () => {
    expect(financialsCsvSchema.safeParse({ kind: 'runway' }).success).toBe(true);
    expect(financialsCsvSchema.safeParse({ kind: 'cap_table' }).success).toBe(true);
    expect(financialsCsvSchema.safeParse({ kind: 'vesting' }).success).toBe(true);
    expect(financialsCsvSchema.safeParse({ kind: 'all', asOf: ASOF, months: 120 }).success).toBe(true);
    const missing = financialsCsvSchema.safeParse({});
    expect(missing.success).toBe(false);
    expect(bad({})).toContain('kind');
    expect(bad({ kind: 'pdf' })).toContain('kind');
    expect(bad({ kind: 'pdf' })).toMatch(/runway|all/);
    expect(bad({ kind: 'runway', months: 0 })).toContain('months');
    expect(bad({ kind: 'runway', months: 121 })).toContain('months');
    expect(bad({ kind: 'runway', months: 1.5 })).toContain('months');
    expect(bad({ kind: 'runway', asOf: '2026-02-30' })).toContain('asOf');
    expect(bad({ kind: 'runway', asOf: '2026/12/26' })).toContain('asOf');
    expect(bad({ kind: 'runway', asOf: '1800-01-01' })).toContain('asOf');
    expect(bad({ kind: 'runway', save: true })).toContain('Unknown field save');
  });

  it('refuses unknown fields naming the valid ones', () => {
    expect(bad({ kind: 'runway', save: true })).toBe('Unknown field save. Valid fields: kind, asOf, months.');
    expect(bad({ kind: 'runway', format: 'zip' })).toBe('Unknown field format. Valid fields: kind, asOf, months.');
  });
});

describe('export_financials_csv over MCP', () => {
  it('exports the runway rows with the same numbers runway_table reports, attached as CSV', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await saved(call);
      const before = readFileSync(path.join(home, 'workspace.json'), 'utf8');
      const table = await call('runway_table', {});
      expect(table.isError).toBeFalsy();
      const res = await call('export_financials_csv', { kind: 'runway', asOf: ASOF });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({ kind: 'runway', view: 'runway', rows: 12, columns: ['month', 'cash', 'revenue', 'costs', 'netBurn', 'endCash'] });
      const csv = res.structuredContent.csv as string;
      const lines = csv.trimEnd().split('\n');
      expect(lines[0]).toBe('month,cash,revenue,costs,netBurn,endCash');
      expect(lines).toHaveLength(1 + table.structuredContent.months.length);
      // Every month of the CSV is runway_table's row to the cent.
      const expected = table.structuredContent.months.map(
        (m: any) => `${m.month},${m.startCash},${m.revenue},${m.costs},${m.netBurn},${m.endCash}`,
      );
      expect(lines.slice(1)).toEqual(expected);
      // Hand-checked month 1: 1,450,000 cash, 42,000 revenue, 154,240 costs (118,000 + 27,000 + 9,240), 112,240 burn.
      expect(lines[1]).toBe('1,1450000,42000,154240,112240,1337760');
      expect(csv.endsWith('\n')).toBe(true);
      expect(csv).not.toContain('\r');
      expect(csv).not.toContain('$');
      // Text carries the note and the CSV text; the file is attached as text/csv.
      expect(res.content[0]!.text).toContain('Runway CSV acme-the-robotics-2026-12-26.runway.csv: 12 months');
      expect(res.content[0]!.text).toContain(csv);
      const file = resourceOf(res);
      expect(file?.mimeType).toBe('text/csv');
      expect(file?.uri).toBe('file:///acme-the-robotics-2026-12-26.runway.csv');
      expect(file?.text).toBe(csv);
      // Read-only: the workspace file is byte for byte the same.
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
      // months limits the rows, as runway_table's months does.
      const short = await call('export_financials_csv', { kind: 'runway', asOf: ASOF, months: 3 });
      expect(short.structuredContent.rows).toBe(3);
      expect(short.structuredContent.csv.trimEnd().split('\n')).toHaveLength(4);
    } finally {
      await close();
    }
  });

  it('exports the cap_table rows exactly as export_cap_table_csv does, quoting names with commas and quotes', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await saved(call);
      const direct = await call('export_cap_table_csv');
      expect(direct.isError).toBeFalsy();
      const res = await call('export_financials_csv', { kind: 'cap_table', asOf: ASOF });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({ kind: 'cap_table', view: 'captable', rows: 4 });
      expect(res.structuredContent.columns).toEqual(direct.structuredContent.csvExport.columns);
      const csv = res.structuredContent.csv as string;
      expect(csv).toBe(resourceOf(direct)?.text);
      expect(resourceOf(res)?.text).toBe(csv);
      const lines = csv.trimEnd().split('\n');
      expect(lines[0]).toBe('type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound');
      expect(lines[1]).toBe('holder,h-ada,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
      expect(lines[2]).toBe('holder,h-nw,"Northwind Ventures, LP",investor,1250000,,,,,,,');
      expect(lines[3]).toBe('optionGrant,grant-alice,,employee,1000000,"Alice ""Ace"" Chen",0.1,0,2025-01-01,48,12,');
      expect(lines[4]).toBe('optionGrant,grant-bob,,advisor,50000,"Bob, Advisor",0,0,,,,');
      expect(res.content[0]!.text).toContain('Cap table CSV acme-the-robotics-2026-12-26.cap-table.csv: 4 rows');
    } finally {
      await close();
    }
  });

  it('exports every option grant month by month with the vesting_schedule numbers', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await saved(call);
      const direct = await call('vesting_schedule', { asOf: ASOF });
      expect(direct.isError).toBeFalsy();
      const res = await call('export_financials_csv', { kind: 'vesting', asOf: ASOF });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({ kind: 'vesting', view: 'captable', columns: ['grantId', 'holder', 'month', 'date', 'shares', 'vested', 'unvested'] });
      const lines = (res.structuredContent.csv as string).trimEnd().split('\n');
      expect(lines[0]).toBe('grantId,holder,month,date,shares,vested,unvested');
      const grants = direct.structuredContent.grants as any[];
      expect(grants).toHaveLength(2);
      const alice = grants.find((g) => g.id === 'grant-alice');
      expect(alice.schedule).toHaveLength(37);
      // Every schedule row of vesting_schedule is one CSV row, month 12 (the cliff) first.
      const rows = lines.slice(1);
      expect(rows).toHaveLength(37 + 1);
      for (const [i, ev] of alice.schedule.entries()) {
        expect(rows[i]).toBe(`grant-alice,"Alice ""Ace"" Chen",${12 + i},${ev.date},1000000,${ev.vested},${alice.shares - ev.vested}`);
      }
      expect(rows[0]).toBe('grant-alice,"Alice ""Ace"" Chen",12,2026-01-01,1000000,250000,750000');
      expect(rows[36]).toBe('grant-alice,"Alice ""Ace"" Chen",48,2029-01-01,1000000,1000000,0');
      // grant-bob has no vesting period: one row, month and date blank, all shares vested.
      expect(rows[37]).toBe('grant-bob,"Bob, Advisor",,,50000,50000,0');
      expect(res.structuredContent.rows).toBe(38);
      expect(res.content[0]!.text).toContain('Vesting CSV acme-the-robotics-2026-12-26.vesting.csv: 38 rows');
    } finally {
      await close();
    }
  });

  it('exports all three as one CSV with a # kind section each, separated by a blank line', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await saved(call);
      const res = await call('export_financials_csv', { kind: 'all', asOf: ASOF });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({ kind: 'all', view: 'overview', rows: 12 + 4 + 38 });
      const csv = res.structuredContent.csv as string;
      const lines = csv.trimEnd().split('\n');
      expect(lines.filter((l) => l.startsWith('# '))).toEqual(['# runway', '# cap_table', '# vesting']);
      const capAt = lines.indexOf('# cap_table');
      const vestAt = lines.indexOf('# vesting');
      expect(lines[capAt - 1]).toBe('');
      expect(lines[vestAt - 1]).toBe('');
      expect(lines[0]).toBe('# runway');
      expect(lines[capAt + 2]).toBe('holder,h-ada,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
      expect(lines[vestAt + 1]).toBe('grantId,holder,month,date,shares,vested,unvested');
      expect(csv).toMatch(/^# runway\nmonth,cash,revenue,costs,netBurn,endCash\n1,1450000,42000,154240,112240,1337760\n/);
      expect(res.structuredContent.columns).toContain('grantId');
      expect(res.structuredContent.columns).toContain('strikePrice');
      expect(res.structuredContent.columns).not.toContain('month,');
      expect(resourceOf(res)?.uri).toBe('file:///acme-the-robotics-2026-12-26.financials.csv');
      expect(resourceOf(res)?.mimeType).toBe('text/csv');
      expect(res.content[0]!.text).toContain(csv);
      expect(res.content[0]!.text).toContain('three sections in one CSV');
    } finally {
      await close();
    }
  });

  it('refuses a bad kind with a clear error, naming the field and the valid kinds', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await saved(call);
      const before = readFileSync(path.join(home, 'workspace.json'), 'utf8');
      for (const kind of ['pdf', 'Runway', '', 'cap-table']) {
        const res = await call('export_financials_csv', { kind });
        expect(res.isError).toBe(true);
        expect(res.content[0]!.text).toContain('kind');
        expect(res.content[0]!.text).toMatch(/runway|cap_table|vesting|all/);
      }
      const missing = await call('export_financials_csv', {});
      expect(missing.isError).toBe(true);
      expect(missing.content[0]!.text).toContain('kind');
      const unknown = await call('export_financials_csv', { kind: 'runway', save: true });
      expect(unknown.isError).toBe(true);
      expect(unknown.content[0]!.text).toContain('Unknown field save');
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
    } finally {
      await close();
    }
  });

  it('answers an empty workspace with a clear message per kind, not a CSV', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await call('reset_workspace', { mode: 'empty' });
      for (const kind of ['runway', 'cap_table', 'vesting', 'all'] as const) {
        const res = await call('export_financials_csv', { kind });
        expect(res.isError).toBeFalsy();
        expect(res.content[0]!.text).toBe(financialsCsvEmptyMessage(kind));
        expect(res.content[0]!.text).toContain('Nothing to export yet');
        expect(res.structuredContent).toMatchObject({ kind, rows: 0, columns: [], csv: '', empty: true });
        expect(res.content.find((c) => c.type === 'resource')).toBeUndefined();
      }
      expect(financialsCsvEmptyMessage('runway')).toContain('runway numbers');
      expect(financialsCsvEmptyMessage('cap_table')).toContain('shareholders or option grants');
      expect(financialsCsvEmptyMessage('vesting')).toContain('no option grants');
      expect(financialsCsvEmptyMessage('all')).toContain('runway numbers, shareholders or option grants');
      // Only a runway plan set up: runway exports, the others say their own message.
      await call('runway_simulator', { ...RUNWAY, save: true });
      const runway = await call('export_financials_csv', { kind: 'runway', asOf: ASOF });
      expect(runway.isError).toBeFalsy();
      expect(runway.structuredContent.rows).toBe(12);
      const vesting = await call('export_financials_csv', { kind: 'vesting' });
      expect(vesting.structuredContent).toMatchObject({ empty: true, csv: '' });
      // "all" with only runway numbers: three sections, the empty ones header-only.
      const all = await call('export_financials_csv', { kind: 'all', asOf: ASOF });
      expect(all.structuredContent).toMatchObject({ kind: 'all', rows: 12 });
      const csv = all.structuredContent.csv as string;
      expect(csv).toContain('# runway\nmonth,cash,revenue,costs,netBurn,endCash\n');
      expect(csv).toContain('\n\n# cap_table\ntype,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\n\n# vesting\ngrantId,holder,month,date,shares,vested,unvested\n');
    } finally {
      await close();
    }
  });

  it('adds the sample note on the bundled sample and opens the matching view', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await call('founder_dashboard'); // loads the sample in memory
      const res = await call('export_financials_csv', { kind: 'all', asOf: isoDate() });
      expect(res.isError).toBeFalsy();
      expect(res.content[0]!.text).toContain("This is the bundled sample company, not the founder's numbers");
      expect(res.structuredContent.view).toBe('overview');
      expect(res.structuredContent.csv).toContain('# runway\n');
      expect(res.structuredContent.csv).toContain('# cap_table\n');
      expect(res.structuredContent.csv).toContain('# vesting\n');
      const runway = await call('export_financials_csv', { kind: 'runway' });
      expect(runway.structuredContent.view).toBe('runway');
      const vesting = await call('export_financials_csv', { kind: 'vesting' });
      expect(vesting.structuredContent.view).toBe('captable');
    } finally {
      await close();
    }
  });
});
