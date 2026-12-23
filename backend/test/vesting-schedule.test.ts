/**
 * Option vesting schedule in the tool schema and the assistant's text (2026-12-24, round 33): vesting_schedule
 * shows each grant's terms, the vested and unvested shares at asOf and a month-by-month vesting table, for every
 * grant or the one matching grant (a holder name or id, or a grant id). The numbers are the hand-computed ones of
 * code/test/vesting-schedule.test.ts (Alice: 1,000,000 options at $0.10, 48 months with a 12-month cliff, granted
 * 2025-01-01, 100,000 exercised; at 13 months 270,833 vested; at 48 months 1,000,000).
 */
import { describe, expect, it } from 'vitest';
import { vestingScheduleReport } from '../src/summaries';
import type { Workspace } from '../src/store';
import { describeIssue, modelInput, vestingAsOfField, vestingGrantField } from '../src/tools/schemas';

const ws = (capTable: Workspace['capTable']): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0 },
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

const alice = { id: 'g-alice', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 100_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 };
const bob = { id: 'g-bob', holder: 'Bob', shares: 500_000, strikePrice: 0.5 };
const cara = { id: 'g-cara', holder: 'Cara', shares: 10_000, strikePrice: 0, grantDate: '2025-01-31', totalMonths: 12, cliffMonths: 0 };
const capTable: Workspace['capTable'] = {
  holders: [
    { id: 'h-alice', name: 'Alice', kind: 'founder', shares: 8_000_000 },
    { id: 'h-bob', name: 'Bob', kind: 'founder', shares: 1_000_000 },
  ],
  optionGrants: [alice, bob, cara],
};

describe('vesting_schedule fields in the tool schema', () => {
  const schema = modelInput({ grant: vestingGrantField, asOf: vestingAsOfField });
  const bad = (args: Record<string, unknown>) => describeIssue(schema.safeParse(args).error!.issues[0]);

  it('accepts optional grant and asOf', () => {
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ grant: 'Alice' }).success).toBe(true);
    expect(schema.safeParse({ grant: 'g-alice' }).success).toBe(true);
    expect(schema.safeParse({ asOf: '2026-02-01' }).success).toBe(true);
    expect(schema.safeParse({ grant: 'h-alice', asOf: '2026-02-01' }).success).toBe(true);
    expect(schema.safeParse({ grant: 'x'.repeat(80) }).success).toBe(true);
  });

  it('refuses an empty, blank or overlong grant', () => {
    expect(bad({ grant: '' })).toBe('grant: grant must not be empty');
    expect(bad({ grant: '   ' })).toBe('grant: grant must not be blank');
    expect(bad({ grant: 'x'.repeat(81) })).toBe('grant: grant must be at most 80 characters');
    expect(bad({ grant: 42 })).toBe('grant: Invalid input: expected string, received number');
  });

  it('refuses an asOf that is not a real YYYY-MM-DD date in range', () => {
    expect(bad({ asOf: '2026-2-1' })).toBe('asOf: Use YYYY-MM-DD');
    expect(bad({ asOf: '2026-02-30' })).toBe('asOf: Not a calendar date');
    expect(bad({ asOf: '2200-01-01' })).toBe('asOf: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ asOf: '1969-12-31' })).toBe('asOf: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ asOf: 'today' })).toBe('asOf: Use YYYY-MM-DD');
    expect(bad({ asOf: 20260201 })).toBe('asOf: Invalid input: expected string, received number');
  });

  it('refuses unknown fields, naming the valid ones', () => {
    const r = schema.safeParse({ holder: 'Alice' });
    expect(r.success).toBe(false);
    expect(describeIssue(r.error!.issues[0])).toBe('Unknown field holder. Valid fields: grant, asOf.');
  });
});

describe('the vesting schedule text', () => {
  const report = vestingScheduleReport(ws(capTable), { grant: 'g-alice', asOf: '2026-02-01' });
  const text = report.lines.join('\n');

  it('heads the report and gives the grant terms and position at 13 months', () => {
    expect(report.lines[0]).toBe('Vesting schedule as of 2026-02-01 (USD; planning model, not legal advice):');
    expect(text).toContain('Alice — grant g-alice:');
    expect(text).toContain('  Granted 2025-01-01; 48-month monthly vesting with a 12-month cliff; 1,000,000 options at USD 0.1000 a share; 100,000 exercised.');
    expect(text).toContain('  Vested at 2026-02-01: 270,833 of 1,000,000 (27.1%); unvested 729,167; exercised 100,000.');
  });

  it('shows a month-by-month table: date, vested, unvested, exercised and % vested', () => {
    expect(text).toContain('  Date           Vested  Unvested  Exercised  % vested');
    // Cliff (month 12): 250,000; month 13: 270,833; month 24: 500,000; last (month 48): 1,000,000.
    expect(text).toMatch(/ {2}2026-01-01 +250,000 +750,000 +100,000 +25%/);
    expect(text).toMatch(/ {2}2026-02-01 +270,833 +729,167 +100,000 +27\.1%/);
    expect(text).toMatch(/ {2}2027-01-01 +500,000 +500,000 +100,000 +50%/);
    expect(text).toMatch(/ {2}2028-12-01 +979,166 +20,834 +100,000 +97\.9%/);
    expect(text).toMatch(/ {2}2029-01-01 +1,000,000 +0 +100,000 +100%/);
    // Header, separator and 37 monthly rows (months 12 to 48): all aligned to one width.
    const table = report.lines.filter((l) => l.startsWith('  ') && (l.startsWith('  Date') || l.startsWith('  ---') || /^ {2}\d{4}-\d{2}-\d{2}/.test(l)));
    expect(table).toHaveLength(39);
    expect(new Set(table.map((l) => l.length)).size).toBe(1);
  });

  it('at 48 months: the whole grant is vested; at 13 months the schedule row matches', () => {
    const at48 = vestingScheduleReport(ws(capTable), { grant: 'g-alice', asOf: '2029-01-01' });
    const t = at48.lines.join('\n');
    expect(t).toContain('  Vested at 2029-01-01: 1,000,000 of 1,000,000 (100%); unvested 0; exercised 100,000.');
    expect(t).not.toContain('Note:');
    // The schedule itself does not depend on asOf.
    expect(at48.grants[0]!.schedule).toEqual(report.grants[0]!.schedule);
    expect(report.grants[0]!.schedule[1]).toEqual({ date: '2026-02-01', vested: 270_833 });
  });

  it('before the cliff: 0 vested and a note saying so; before the grant date: 0 vested', () => {
    const beforeCliff = vestingScheduleReport(ws(capTable), { grant: 'g-alice', asOf: '2025-12-31' }).lines.join('\n');
    expect(beforeCliff).toContain('  Vested at 2025-12-31: 0 of 1,000,000 (0%); unvested 1,000,000; exercised 100,000 — before the 12-month cliff (2026-01-01).');
    expect(beforeCliff).toContain('  Note: 100,000 exercised is more than the 0 vested on 2025-12-31.');
    const beforeGrant = vestingScheduleReport(ws(capTable), { grant: 'g-alice', asOf: '2024-12-31' }).lines.join('\n');
    expect(beforeGrant).toContain('  Vested at 2024-12-31: 0 of 1,000,000 (0%); unvested 1,000,000; exercised 100,000 — the as-of date is before the grant date (2025-01-01).');
    // No cliff: 0 vested before the first month, without the cliff wording.
    const caraBefore = vestingScheduleReport(ws(capTable), { grant: 'g-cara', asOf: '2025-02-27' }).lines.join('\n');
    expect(caraBefore).toContain('  Vested at 2025-02-27: 0 of 10,000 (0%); unvested 10,000; exercised 0.');
    expect(caraBefore).toContain('  Granted 2025-01-31; 12-month monthly vesting; 10,000 options at USD 0 a share; 0 exercised.');
  });

  it('a grant with no dates is not time-based', () => {
    const t = vestingScheduleReport(ws(capTable), { grant: 'g-bob', asOf: '2026-02-01' }).lines.join('\n');
    expect(t).toContain('Bob — grant g-bob:');
    expect(t).toContain('  Not time-based (no vesting schedule): 500,000 options at USD 0.5000 a share; 0 exercised.');
    expect(t).toContain('  All 500,000 are vested as of 2026-02-01 (0 unvested).');
    expect(t).not.toContain('Date');
    expect(report.grants[0]!.schedule.length).toBeGreaterThan(0);
  });

  it('shows every grant by default and filters by holder name, holder id or grant id', () => {
    const all = vestingScheduleReport(ws(capTable), { asOf: '2026-02-01' });
    expect(all.grants.map((g) => g.id)).toEqual(['g-alice', 'g-bob', 'g-cara']);
    expect(all.lines.join('\n')).toContain('Alice — grant g-alice:');
    expect(all.lines.join('\n')).toContain('Bob — grant g-bob:');
    expect(all.lines.join('\n')).toContain('Cara — grant g-cara:');
    expect(vestingScheduleReport(ws(capTable), { grant: 'alice', asOf: '2026-02-01' }).grants.map((g) => g.id)).toEqual(['g-alice']);
    expect(vestingScheduleReport(ws(capTable), { grant: 'h-bob', asOf: '2026-02-01' }).grants.map((g) => g.id)).toEqual(['g-bob']);
    expect(vestingScheduleReport(ws(capTable), { grant: 'g-cara', asOf: '2026-02-01' }).grants.map((g) => g.id)).toEqual(['g-cara']);
  });

  it('says so when there are no grants or none matches', () => {
    const none = vestingScheduleReport(ws({ holders: [] }), { asOf: '2026-02-01' });
    expect(none.lines).toEqual(['Vesting schedule: no option grants on the saved cap table.']);
    expect(none.grants).toEqual([]);
    expect(none.asOf).toBe('2026-02-01');
    const zero = vestingScheduleReport(ws({ holders: [], optionGrants: [{ holder: 'Zed', shares: 0, strikePrice: 0 }] }), { asOf: '2026-02-01' });
    expect(zero.lines).toEqual(['Vesting schedule: no option grants on the saved cap table.']);
    const miss = vestingScheduleReport(ws(capTable), { grant: 'Zed', asOf: '2026-02-01' });
    expect(miss.lines).toEqual(['Vesting schedule: no option grant matches "Zed" (use a holder name or id, or a grant id from the cap table).']);
    expect(miss.grants).toEqual([]);
    // No grants at all with a filter: still the no-grants message.
    expect(vestingScheduleReport(ws({ holders: [] }), { grant: 'Alice', asOf: '2026-02-01' }).lines).toEqual(['Vesting schedule: no option grants on the saved cap table.']);
  });

  it('a long schedule (over 60 monthly dates) is tabled at its milestones; structuredContent keeps every month', () => {
    const long = { id: 'g-long', holder: 'Long', shares: 720_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 72, cliffMonths: 12 };
    const r = vestingScheduleReport(ws({ holders: [], optionGrants: [long] }), { asOf: '2026-02-01' });
    const t = r.lines.join('\n');
    expect(r.grants[0]!.schedule).toHaveLength(61);
    expect(t).toContain('  Showing the cliff, each 12 months and the last vesting date (6 of 61 dates); structuredContent has every month.');
    // Milestones: months 12 (cliff, 120,000), 24, 36, 48, 60 and 72 (720,000) — six rows.
    expect(t).toMatch(/ {2}2026-01-01 +120,000 +600,000 +0 +16\.7%/);
    expect(t).toMatch(/ {2}2027-01-01 +240,000 +480,000 +0 +33\.3%/);
    expect(t).toMatch(/ {2}2031-01-01 +720,000 +0 +0 +100%/);
    expect(t).not.toMatch(/ {2}2026-02-01/);
    expect(t).toContain('  Vested at 2026-02-01: 130,000 of 720,000 (18.1%); unvested 590,000; exercised 0.');
  });

  it('uses the workspace currency and says when it cannot be computed', () => {
    const eur = vestingScheduleReport({ ...ws(capTable), company: { name: 'Co', currency: 'EUR' } }, { grant: 'g-alice', asOf: '2026-02-01' });
    expect(eur.lines[0]).toContain('(EUR; planning model, not legal advice)');
    expect(eur.lines.join('\n')).toContain('at EUR 0.1000 a share');
    const bad = vestingScheduleReport(ws(capTable), { asOf: '2025-02-30' });
    expect(bad.grants).toEqual([]);
    expect(bad.lines[0]).toBe('Vesting schedule: cannot be computed (asOf must be a YYYY-MM-DD date.).');
  });

  it('carries the structured grants: the documented keys, exact numbers and a monthly schedule', () => {
    expect(Object.keys(report).sort()).toEqual(['asOf', 'grants', 'lines']);
    expect(report.asOf).toBe('2026-02-01');
    const g = report.grants[0]!;
    expect(Object.keys(g).sort()).toEqual([
      'cliffMonths',
      'exercised',
      'grantDate',
      'holder',
      'id',
      'schedule',
      'shares',
      'strikePrice',
      'totalMonths',
      'unvestedAtAsOf',
      'vestedAtAsOf',
    ]);
    expect(g).toMatchObject({
      holder: 'Alice',
      id: 'g-alice',
      grantDate: '2025-01-01',
      totalMonths: 48,
      cliffMonths: 12,
      shares: 1_000_000,
      strikePrice: 0.1,
      exercised: 100_000,
      vestedAtAsOf: 270_833,
      unvestedAtAsOf: 729_167,
    });
    for (const e of g.schedule) expect(Object.keys(e).sort()).toEqual(['date', 'vested']);
    // Non-time-based grant: null dates, empty schedule, all vested.
    const b = vestingScheduleReport(ws(capTable), { grant: 'g-bob', asOf: '2026-02-01' }).grants[0]!;
    expect(b).toEqual({
      holder: 'Bob',
      id: 'g-bob',
      grantDate: null,
      totalMonths: null,
      cliffMonths: null,
      shares: 500_000,
      strikePrice: 0.5,
      exercised: 0,
      vestedAtAsOf: 500_000,
      unvestedAtAsOf: 0,
      schedule: [],
    });
  });
});
