/**
 * Option vesting schedule (2026-12-24, round 33): `vestingSchedule` lists each grant's vesting dates and the
 * vested/unvested shares at a date, reusing `vestedShares` and `addMonths` (no vesting math of its own).
 *
 * The model (round 29): with totalMonths set, 1/totalMonths of the grant vests each month from grantDate; nothing
 * vests before cliffMonths months, when the first cliffMonths all vest; vested shares round down to whole shares.
 * The schedule lists the vesting dates from the cliff (or month 1 with no cliff) to the end of the period. A grant
 * without totalMonths is not time-based (all its shares are vested, schedule empty). Every number is worked out by
 * hand in the comments.
 */
import { describe, expect, it, vi } from 'vitest';
import { addMonths, computeCapTable, vestedShares, vestingSchedule, type OptionGrant } from '../src/index';

// Founders 8M; Alice 1,000,000 options at $0.10, 48-month monthly vesting with a 12-month cliff, granted
// 2025-01-01, 100,000 already exercised.
const alice = { id: 'g-alice', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 100_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 };
// Bob: 500,000 options at $0.50 with no vesting dates (not time-based).
const bob = { id: 'g-bob', holder: 'Bob', shares: 500_000, strikePrice: 0.5 };
// Cara: 10,000 options at strike 0, 12 months with no cliff, granted 2025-01-31 (month-end clamping).
const cara = { id: 'g-cara', holder: 'Cara', shares: 10_000, strikePrice: 0, grantDate: '2025-01-31', totalMonths: 12, cliffMonths: 0 };
// Dana: 24,000 options, 24 months with a cliff equal to the period (all vest at the end).
const dana = { id: 'g-dana', holder: 'Dana', shares: 24_000, strikePrice: 1, grantDate: '2025-01-01', totalMonths: 24, cliffMonths: 24 };
// Alice's second grant: 12,000 options, 12 months, no cliff, granted 2025-01-01 (1,000 a month).
const alice2 = { id: 'g-alice-2', holder: 'Alice', shares: 12_000, strikePrice: 0.2, grantDate: '2025-01-01', totalMonths: 12, cliffMonths: 0 };

const holders = [
  { id: 'h-alice', name: 'Alice', kind: 'founder' as const, shares: 8_000_000 },
  { id: 'h-bob', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
];
const cap = { holders, optionGrants: [alice, bob, cara, dana, alice2] };

describe('vestingSchedule: a 48-month grant with a 12-month cliff', () => {
  const one = vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2026-02-01' });
  const g = one.grants[0]!;

  it('lists the vesting dates from the cliff through month 48, with cumulative vested shares', () => {
    // 37 dates: months 12 to 48 (nothing vests in months 1 to 11, so they are not in the schedule).
    expect(g.schedule).toHaveLength(37);
    // Month 12 (the cliff): 1,000,000 x 12 / 48 = 250,000.
    expect(g.schedule[0]).toEqual({ date: '2026-01-01', vested: 250_000 });
    // Month 13: 1,000,000 x 13 / 48 = 270,833.33 -> 270,833.
    expect(g.schedule[1]).toEqual({ date: '2026-02-01', vested: 270_833 });
    // Month 14: 291,666.67 -> 291,666; month 15: 312,500; month 18: 375,000.
    expect(g.schedule[2]).toEqual({ date: '2026-03-01', vested: 291_666 });
    expect(g.schedule[3]).toEqual({ date: '2026-04-01', vested: 312_500 });
    expect(g.schedule[6]).toEqual({ date: '2026-07-01', vested: 375_000 });
    // Month 24: half; month 36: three quarters; month 47: 979,166.67 -> 979,166.
    expect(g.schedule[12]).toEqual({ date: '2027-01-01', vested: 500_000 });
    expect(g.schedule[24]).toEqual({ date: '2028-01-01', vested: 750_000 });
    expect(g.schedule[35]).toEqual({ date: '2028-12-01', vested: 979_166 });
    // Month 48: the whole grant (1,000,000 x 48 / 48).
    expect(g.schedule[36]).toEqual({ date: '2029-01-01', vested: 1_000_000 });
    // Vested shares never fall as time passes.
    for (let i = 1; i < g.schedule.length; i++) expect(g.schedule[i]!.vested).toBeGreaterThanOrEqual(g.schedule[i - 1]!.vested);
  });

  it('at 13 months: 270,833 vested (27.1%), 729,167 unvested, 100,000 exercised', () => {
    expect(one.asOf).toBe('2026-02-01');
    expect(g).toMatchObject({
      id: 'g-alice',
      holder: 'Alice',
      grantDate: '2025-01-01',
      totalMonths: 48,
      cliffMonths: 12,
      shares: 1_000_000,
      strikePrice: 0.1,
      exercised: 100_000,
      vestedAtAsOf: 270_833,
      unvestedAtAsOf: 729_167,
    });
    // Same numbers as the cap table's own vesting at the same date.
    const r = computeCapTable({ holders, optionGrants: [alice], asOf: '2026-02-01' });
    expect(r.optionGrants[0]).toMatchObject({ vested: 270_833, unvested: 729_167 });
    // 2026-02-15 is still 13 whole months in (month 14 starts 2026-03-01).
    expect(vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2026-02-15' }).grants[0]!.vestedAtAsOf).toBe(270_833);
  });

  it('at 48 months: the whole grant is vested', () => {
    const g48 = vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2029-01-01' }).grants[0]!;
    expect(g48.vestedAtAsOf).toBe(1_000_000);
    expect(g48.unvestedAtAsOf).toBe(0);
    // The last schedule row is the same date and amount.
    expect(g48.schedule[g48.schedule.length - 1]).toEqual({ date: '2029-01-01', vested: 1_000_000 });
    // Past the end the grant stays fully vested; the schedule is still 37 dates.
    const later = vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2035-01-01' }).grants[0]!;
    expect(later.vestedAtAsOf).toBe(1_000_000);
    expect(later.unvestedAtAsOf).toBe(0);
    expect(later.schedule).toHaveLength(37);
  });

  it('before the cliff: nothing is vested; on the cliff date the cliff months vest', () => {
    const before = vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2025-12-31' }).grants[0]!;
    expect(before.vestedAtAsOf).toBe(0);
    expect(before.unvestedAtAsOf).toBe(1_000_000);
    // The schedule still shows the whole grant: the cliff on 2026-01-01, then every month.
    expect(before.schedule).toHaveLength(37);
    expect(before.schedule[0]).toEqual({ date: '2026-01-01', vested: 250_000 });
    // On the cliff date itself, 12 of 48 months are in: 250,000 vested.
    expect(vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2026-01-01' }).grants[0]).toMatchObject({ vestedAtAsOf: 250_000, unvestedAtAsOf: 750_000 });
  });

  it('asOf before the grant date: nothing is vested', () => {
    const before = vestingSchedule({ holders, optionGrants: [alice] }, { asOf: '2024-12-31' }).grants[0]!;
    expect(before.vestedAtAsOf).toBe(0);
    expect(before.unvestedAtAsOf).toBe(1_000_000);
    expect(before.schedule[0]).toEqual({ date: '2026-01-01', vested: 250_000 });
    // The same for a grant with no cliff: 0 months in, 0 vested.
    const noCliff = vestingSchedule({ holders, optionGrants: [cara] }, { asOf: '2024-12-31' }).grants[0]!;
    expect(noCliff.vestedAtAsOf).toBe(0);
    expect(noCliff.unvestedAtAsOf).toBe(10_000);
  });

  it('uses the same vestedShares numbers as the cap table at every vesting date', () => {
    for (const e of g.schedule) {
      expect(e.vested).toBe(vestedShares(1_000_000, alice, e.date).vested);
    }
  });
});

describe('vestingSchedule: cliffs, no cliff, month ends and the end of the period', () => {
  it('no cliff: the schedule starts at month 1; the day is clamped to month end', () => {
    // Cara: 10,000 over 12 months from 2025-01-31; month 1 is 2025-02-28, month 2 is 2025-03-31.
    const g = vestingSchedule({ holders, optionGrants: [cara] }, { asOf: '2025-03-30' }).grants[0]!;
    expect(g.schedule).toHaveLength(12);
    expect(g.schedule[0]).toEqual({ date: '2025-02-28', vested: 833 }); // 10,000 / 12 = 833.33
    expect(g.schedule[1]).toEqual({ date: '2025-03-31', vested: 1_666 }); // 1,666.67
    expect(g.schedule[2]).toEqual({ date: '2025-04-30', vested: 2_500 });
    expect(g.schedule[11]).toEqual({ date: '2026-01-31', vested: 10_000 });
    // 2025-03-30 is still in month 1 (month 2 starts 2025-03-31): 833 vested.
    expect(g.vestedAtAsOf).toBe(833);
    expect(g.unvestedAtAsOf).toBe(9_167);
    expect(vestingSchedule({ holders, optionGrants: [cara] }, { asOf: '2025-02-27' }).grants[0]).toMatchObject({ vestedAtAsOf: 0, unvestedAtAsOf: 10_000 });
    expect(vestingSchedule({ holders, optionGrants: [cara] }, { asOf: '2026-01-31' }).grants[0]).toMatchObject({ vestedAtAsOf: 10_000, unvestedAtAsOf: 0 });
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
  });

  it('a cliff equal to the period has one vesting date: the last one', () => {
    const g = vestingSchedule({ holders, optionGrants: [dana] }, { asOf: '2026-12-31' }).grants[0]!;
    expect(g.schedule).toEqual([{ date: '2027-01-01', vested: 24_000 }]);
    expect(g.vestedAtAsOf).toBe(0);
    expect(g.unvestedAtAsOf).toBe(24_000);
    expect(vestingSchedule({ holders, optionGrants: [dana] }, { asOf: '2027-01-01' }).grants[0]).toMatchObject({ vestedAtAsOf: 24_000, unvestedAtAsOf: 0 });
  });

  it('a long schedule has one entry a month (72 months with a 12-month cliff: 61 dates)', () => {
    const long = { id: 'g-long', holder: 'Long', shares: 720_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 72, cliffMonths: 12 };
    const g = vestingSchedule({ holders, optionGrants: [long] }, { asOf: '2026-01-01' }).grants[0]!;
    // Months 12 to 72 inclusive: 61 dates; 720,000 / 72 = 10,000 a month.
    expect(g.schedule).toHaveLength(61);
    expect(g.schedule[0]).toEqual({ date: '2026-01-01', vested: 120_000 });
    expect(g.schedule[1]).toEqual({ date: '2026-02-01', vested: 130_000 });
    expect(g.schedule[60]).toEqual({ date: '2031-01-01', vested: 720_000 });
    expect(g.vestedAtAsOf).toBe(120_000);
  });
});

describe('vestingSchedule: non-time-based grants, filtering and read-only', () => {
  it('a grant without vesting dates is not time-based: all shares vested, empty schedule', () => {
    const g = vestingSchedule({ holders, optionGrants: [bob] }, { asOf: '2026-02-01' }).grants[0]!;
    expect(g).toEqual({
      id: 'g-bob',
      holder: 'Bob',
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
    // A grantDate alone (no totalMonths) does not make a grant time-based.
    const dated = vestingSchedule({ holders, optionGrants: [{ holder: 'Eve', shares: 1_000, strikePrice: 0.1, grantDate: '2025-01-01' }] }, { asOf: '2026-02-01' }).grants[0]!;
    expect(dated).toMatchObject({ grantDate: null, totalMonths: null, cliffMonths: null, vestedAtAsOf: 1_000, unvestedAtAsOf: 0, schedule: [] });
  });

  it('defaults to every grant, in saved order, skipping 0-share rows', () => {
    const all = vestingSchedule({ ...cap, optionGrants: [...cap.optionGrants, { holder: 'Zed', shares: 0, strikePrice: 0 }] }, { asOf: '2026-02-01' });
    expect(all.grants.map((g) => g.id)).toEqual(['g-alice', 'g-bob', 'g-cara', 'g-dana', 'g-alice-2']);
    expect(vestingSchedule({ holders, optionGrants: [{ holder: 'Zed', shares: 0, strikePrice: 0 }] }, { asOf: '2026-02-01' }).grants).toEqual([]);
    expect(vestingSchedule({ holders: [], optionGrants: [] }, { asOf: '2026-02-01' })).toEqual({ asOf: '2026-02-01', grants: [] });
    expect(vestingSchedule(undefined, { asOf: '2026-02-01' })).toEqual({ asOf: '2026-02-01', grants: [] });
  });

  it('filters by holder name (case-insensitive), holder row id or grant id', () => {
    const byName = vestingSchedule(cap, { grant: 'alice', asOf: '2026-02-01' });
    expect(byName.grants.map((g) => g.id)).toEqual(['g-alice', 'g-alice-2']);
    // Alice's 12-month grant (no cliff) is fully vested by 2026-02-01; at 2025-02-01 (1 month in) it is 1,000 of 12,000.
    expect(byName.grants[1]).toMatchObject({ shares: 12_000, strikePrice: 0.2, totalMonths: 12, cliffMonths: 0, vestedAtAsOf: 12_000, unvestedAtAsOf: 0 });
    expect(byName.grants[1]!.schedule[0]).toEqual({ date: '2025-02-01', vested: 1_000 });
    const early = vestingSchedule(cap, { grant: 'alice', asOf: '2025-02-01' });
    expect(early.grants[1]).toMatchObject({ vestedAtAsOf: 1_000, unvestedAtAsOf: 11_000 });
    // A holder row id matches that holder's grants by name.
    expect(vestingSchedule(cap, { grant: 'h-bob', asOf: '2026-02-01' }).grants.map((g) => g.id)).toEqual(['g-bob']);
    // A grant id matches just that grant (trimmed, case-insensitive).
    expect(vestingSchedule(cap, { grant: '  G-CARA ', asOf: '2026-02-01' }).grants.map((g) => g.id)).toEqual(['g-cara']);
    // A holder with no grants, or an unknown name: nothing matches.
    expect(vestingSchedule(cap, { grant: 'Zed', asOf: '2026-02-01' }).grants).toEqual([]);
    expect(vestingSchedule(cap, { grant: 'h-alice', asOf: '2026-02-01' }).grants.map((g) => g.id)).toEqual(['g-alice', 'g-alice-2']);
  });

  it('defaults asOf to today (local date) and does not mutate the input', () => {
    const before = JSON.stringify(cap);
    // Freeze the clock: read from the real clock twice (in vestingSchedule and here), a run crossing local midnight
    // would fail. 12:00 local is the same calendar date in every time zone.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 24, 12, 0, 0));
    try {
      const r = vestingSchedule(cap);
      expect(r.asOf).toBe('2026-12-24');
      expect(r.grants).toHaveLength(5);
      expect(JSON.stringify(cap)).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('vestingSchedule: validation', () => {
  it('refuses a bad asOf date or a blank/non-string grant', () => {
    expect(() => vestingSchedule(cap, { asOf: '2025-02-30' })).toThrow('asOf must be a YYYY-MM-DD date.');
    expect(() => vestingSchedule(cap, { asOf: '2025-13-01' })).toThrow('asOf must be a YYYY-MM-DD date.');
    expect(() => vestingSchedule(cap, { asOf: '2025-1-1' })).toThrow('asOf must be a YYYY-MM-DD date.');
    expect(() => vestingSchedule(cap, { asOf: '2200-01-01' })).toThrow('asOf 2200-01-01 is outside 1970-01-01 to 2100-12-31. Check the year.');
    expect(() => vestingSchedule(cap, { asOf: '1969-12-31' })).toThrow('outside 1970-01-01 to 2100-12-31');
    expect(() => vestingSchedule(cap, { grant: '   ' })).toThrow('grant must be a holder name or id, or a grant id.');
    expect(() => vestingSchedule(cap, { grant: 42 as unknown as string })).toThrow('grant must be a holder name or id, or a grant id.');
  });

  it('refuses a grant with invalid vesting or terms, as the cap table does', () => {
    const bad = (g: Record<string, unknown>, msg: string) => expect(() => vestingSchedule({ holders, optionGrants: [g as unknown as OptionGrant] }, { asOf: '2026-02-01' })).toThrow(msg);
    const base = { holder: 'Alice', shares: 1_000, strikePrice: 0.1 };
    bad({ ...base, totalMonths: 48 }, 'Option grant 1 (Alice): grantDate must be a YYYY-MM-DD date (the vesting start) when totalMonths is set.');
    bad({ ...base, grantDate: '2025-02-30', totalMonths: 48 }, 'Option grant 1 (Alice): grantDate must be a YYYY-MM-DD date (the vesting start) when totalMonths is set.');
    bad({ ...base, grantDate: '2200-01-01', totalMonths: 48 }, 'Option grant 1 (Alice): grantDate 2200-01-01 is outside 1970-01-01 to 2100-12-31. Check the year.');
    bad({ ...base, grantDate: '2025-01-01', totalMonths: 4.5 }, 'Option grant 1 (Alice): totalMonths must be a whole number of months from 1 to 600.');
    bad({ ...base, grantDate: '2025-01-01', totalMonths: 601 }, 'Option grant 1 (Alice): totalMonths must be a whole number of months from 1 to 600.');
    bad({ ...base, grantDate: '2025-01-01', cliffMonths: 12 }, 'Option grant 1 (Alice): cliffMonths needs totalMonths (the vesting period in months).');
    bad({ ...base, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 49 }, 'Option grant 1 (Alice): cliffMonths must be a whole number from 0 to totalMonths (48).');
    bad({ ...base, strikePrice: -1 }, 'Option grant 1 (Alice): strikePrice must be 0 or more.');
    bad({ ...base, exercised: 2_000 }, 'Option grant 1 (Alice): cannot exercise 2,000 options; the grant is for 1,000 shares.');
  });
});
