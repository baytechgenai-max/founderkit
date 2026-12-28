/**
 * Equity grant planner in the tool schema and the assistant's text (2026-12-28, round 47): equity_grant_planner
 * takes planned option grants (name, shares or pct of fully diluted shares, vesting and strike overrides),
 * applies them to the saved cap table through the same cap table model as cap_table_modeler and the same vesting
 * as vesting_schedule, and reports each grant, the option pool cost and the cap table effect. Read-only, no save
 * field; the numbers are the hand-checked ones of code/test/grant-plan.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { equityGrantPlanReport } from '../src/summaries';
import { emptyWorkspace, type Workspace } from '../src/store';
import { describeIssue, equityGrantPlanSchema } from '../src/tools/schemas';

const NOW = new Date('2026-12-28T12:00:00Z');
const AS_OF = '2026-12-28';

const wsWith = (capTable: Partial<Workspace['capTable']>): Workspace => {
  const ws = emptyWorkspace(NOW);
  ws.capTable = { ...ws.capTable, ...capTable };
  return ws;
};

/** Ana 6M, Ben 2M, pool 2M: 10,000,000 fully diluted shares. */
const BASE = wsWith({
  holders: [
    { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
    { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
  ],
  optionPoolAvailable: 2_000_000,
});

const baseGrants = [{ name: 'CTO', pct: 2 }, { name: 'Senior engineer', pct: 0.25 }, { name: 'Designer', shares: 75_000 }];

describe('equity_grant_planner fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(equityGrantPlanSchema.safeParse(args).error!.issues[0]);
  const ok = (args: Record<string, unknown>) => equityGrantPlanSchema.safeParse(args).success;

  it('accepts shares or pct, vesting and strike overrides, vesting defaults and asOf', () => {
    expect(ok({ grants: [{ name: 'CTO', pct: 2 }] })).toBe(true);
    expect(ok({ grants: [{ name: 'Designer', shares: 75_000 }] })).toBe(true);
    expect(
      ok({
        grants: [
          {
            name: 'CTO',
            shares: 200_000,
            strikePrice: 1,
            grantDate: '2026-12-28',
            totalMonths: 48,
            cliffMonths: 12,
            kind: 'advisor',
            afterRound: true,
          },
          { name: 'Engineer', pct: 0.25, totalMonths: 0 },
        ],
        vesting: { grantDate: '2026-12-01', totalMonths: 48, cliffMonths: 12 },
        strikePrice: 1,
        asOf: AS_OF,
      }),
    ).toBe(true);
    expect(ok({ grants: [{ name: 'A', shares: 1 }], vesting: {} })).toBe(true);
    expect(ok({ grants: [{ name: 'A', shares: 1, totalMonths: 0 }], vesting: { cliffMonths: 12 } })).toBe(true);
    expect(ok({ grants: Array.from({ length: 50 }, () => ({ name: 'Dev', shares: 1 })) })).toBe(true);
  });

  it('has no save field: unknown fields are refused naming the valid ones', () => {
    expect(bad({ grants: baseGrants, save: false })).toBe('Unknown field save. Valid fields: grants, vesting, strikePrice, asOf.');
    expect(bad({ grants: [{ name: 'A', shares: 1, holder: 'x' }] })).toBe(
      'grants.0: Unknown field holder. Valid fields: name, shares, pct, strikePrice, grantDate, totalMonths, cliffMonths, kind, afterRound.',
    );
    expect(bad({ grants: baseGrants, vesting: { months: 12 } })).toBe('vesting: Unknown field months. Valid fields: grantDate, totalMonths, cliffMonths.');
  });

  it('refuses a missing, empty or oversized grant list', () => {
    expect(bad({})).toBe('grants: Invalid input: expected array, received undefined');
    expect(bad({ grants: [] })).toBe('grants: Give at least 1 planned grant.');
    expect(bad({ grants: Array.from({ length: 51 }, () => ({ name: 'Dev', shares: 1 })) })).toBe('grants: At most 50 planned grants can be planned at once.');
    expect(bad({ grants: 'CTO' })).toBe('grants: Invalid input: expected array, received string');
  });

  it('refuses bad grant fields and names the path', () => {
    expect(bad({ grants: [{ shares: 1 }] })).toContain('grants.0.name: ');
    expect(bad({ grants: [{ name: '', shares: 1 }] })).toBe('grants.0.name: A name (or role) is needed.');
    expect(bad({ grants: [{ name: '   ', shares: 1 }] })).toBe('grants.0.name: A name (or role) is needed.');
    expect(bad({ grants: [{ name: 'x'.repeat(81), shares: 1 }] })).toBe('grants.0.name: A name must be at most 80 characters.');
    expect(bad({ grants: [{ name: 'A', shares: 0 }] })).toBe('grants.0.shares: shares must be at least 1 (to leave a grant out, omit it from grants)');
    expect(bad({ grants: [{ name: 'A', shares: 1.5 }] })).toBe('grants.0.shares: Use a whole number of shares.');
    expect(bad({ grants: [{ name: 'A', shares: 1e14 }] })).toBe('grants.0.shares: shares must be at most 10000000000000');
    expect(bad({ grants: [{ name: 'A', shares: '100' }] })).toContain('grants.0.shares: ');
    expect(bad({ grants: [{ name: 'A', pct: 0 }] })).toBe('grants.0.pct: pct must be more than 0 (to leave a grant out, omit it from grants)');
    expect(bad({ grants: [{ name: 'A', pct: -1 }] })).toContain('grants.0.pct: ');
    expect(bad({ grants: [{ name: 'A', pct: 100.5 }] })).toBe('grants.0.pct: pct must be at most 100');
    expect(bad({ grants: [{ name: 'A', shares: 10, pct: 1 }] })).toBe('grants.0.pct: Give shares or pct, not both.');
    expect(bad({ grants: [{ name: 'A' }] })).toBe('grants.0.shares: Give shares or pct (a percent of fully diluted shares).');
    expect(bad({ grants: [{ name: 'A', shares: 1, strikePrice: -1 }] })).toBe('grants.0.strikePrice: strikePrice must be 0 or more.');
    expect(bad({ grants: [{ name: 'A', shares: 1, kind: 'intern' }] })).toContain('grants.0.kind: ');
    expect(bad({ grants: [{ name: 'A', shares: 1, afterRound: 'yes' }] })).toContain('grants.0.afterRound: ');
    expect(bad({ grants: baseGrants, strikePrice: -1 })).toBe('strikePrice: strikePrice must be 0 or more.');
  });

  it('refuses bad dates, months, cliffs and asOf', () => {
    expect(bad({ grants: [{ name: 'A', shares: 1, grantDate: '2026-02-30' }] })).toBe('grants.0.grantDate: Not a calendar date');
    expect(bad({ grants: [{ name: 'A', shares: 1, grantDate: 'soon' }] })).toBe('grants.0.grantDate: Use YYYY-MM-DD');
    expect(bad({ grants: [{ name: 'A', shares: 1, grantDate: '1969-12-31' }] })).toBe('grants.0.grantDate: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ grants: [{ name: 'A', shares: 1, totalMonths: 12.5 }] })).toBe('grants.0.totalMonths: totalMonths must be a whole number');
    expect(bad({ grants: [{ name: 'A', shares: 1, totalMonths: 601 }] })).toBe('grants.0.totalMonths: totalMonths must be at most 600');
    expect(bad({ grants: [{ name: 'A', shares: 1, totalMonths: -1 }] })).toBe('grants.0.totalMonths: totalMonths must be 0 or more');
    expect(bad({ grants: [{ name: 'A', shares: 1, totalMonths: 12, cliffMonths: 13 }] })).toBe('grants.0.cliffMonths: cliffMonths (13) cannot be more than totalMonths (12).');
    expect(bad({ grants: [{ name: 'A', shares: 1, totalMonths: 0, cliffMonths: 1 }] })).toBe(
      'grants.0.cliffMonths: cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.',
    );
    // A plan-level cliff applies to a grant that does not set totalMonths; a grant with totalMonths 0 has no cliff.
    expect(bad({ grants: [{ name: 'A', shares: 1, totalMonths: 12 }], vesting: { cliffMonths: 18 } })).toBe(
      'grants.0.cliffMonths: cliffMonths (18) cannot be more than totalMonths (12).',
    );
    expect(ok({ grants: [{ name: 'A', shares: 1, totalMonths: 0 }], vesting: { cliffMonths: 18, totalMonths: 48 } })).toBe(true);
    expect(bad({ grants: baseGrants, vesting: { totalMonths: 12, cliffMonths: 18 } })).toBe('vesting.cliffMonths: cliffMonths (18) cannot be more than totalMonths (12).');
    expect(bad({ grants: baseGrants, vesting: { totalMonths: 0, cliffMonths: 12 } })).toBe(
      'vesting.cliffMonths: cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.',
    );
    expect(bad({ grants: baseGrants, asOf: '2026-13-01' })).toBe('asOf: Not a calendar date');
    expect(bad({ grants: baseGrants, asOf: '2101-01-01' })).toBe('asOf: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
  });
});

describe('equity_grant_planner report: the grants, the pool and the cap table effect', () => {
  const report = equityGrantPlanReport(BASE, { grants: baseGrants, asOf: AS_OF });
  const text = report.lines.join('\n');

  it('prints the heading, the saved cap table line and the grants table with a total row', () => {
    expect(report.lines[0]).toBe('Equity grant plan: 3 planned grants (USD; planning model, not legal or tax advice):');
    expect(report.lines[1]).toBe('Saved cap table: 10,000,000 fully diluted shares before the plan; vesting measured at 2026-12-28.');
    expect(text).toContain('Planned grants (% of fully diluted shares before the plan and after it; vested at 2026-12-28):');
    expect(text).toMatch(/ {2}CTO +200,000 +2% +2% +USD 0 +48 mo, cliff 12 \(2027-12-28\); granted 2026-12-28 +0 +200,000/);
    expect(text).toMatch(/ {2}Senior engineer +25,000 +0\.25% +0\.25% +USD 0 +48 mo, cliff 12 \(2027-12-28\); granted 2026-12-28 +0 +25,000/);
    expect(text).toMatch(/ {2}Designer +75,000 +0\.75% +0\.75% +USD 0 +48 mo, cliff 12 \(2027-12-28\); granted 2026-12-28 +0 +75,000/);
    expect(text).toMatch(/ {2}Total +300,000 +3% +3%/);
  });

  it('prints the option pool, the cap table effect and the notes, with no warnings', () => {
    expect(text).toContain('Option pool:\n- Unissued pool: 2,000,000 shares before (20% of fully diluted) -> 1,700,000 after (17%).');
    expect(text).toContain('- The plan uses 300,000 shares (15% of the pool): the pool covers the plan.');
    expect(text).toContain('Cap table effect (saved cap table -> with the plan; fully diluted 10,000,000 -> 10,000,000 shares, new shares issued 0):');
    expect(text).toMatch(/ {2}Option pool \(unissued\) +2,000,000 +1,700,000 +-300,000 +20% +17% +-3\.0 pts/);
    expect(text).toContain('- Added: Options granted 300,000 shares (3%).');
    expect(text).toContain('Vesting is the same monthly vesting as vesting_schedule');
    expect(text).not.toContain('Warnings:');
  });

  it('carries the structured plan, grants, pool and cap table diff', () => {
    expect(report.asOf).toBe(AS_OF);
    expect(report.currency).toBe('USD');
    expect(report.grants.map((g) => g.shares)).toEqual([200_000, 25_000, 75_000]);
    expect(report.grants[0]!.schedule).toHaveLength(37);
    expect(report.grants[0]!.schedule[0]).toEqual({ date: '2027-12-28', vested: 50_000 });
    expect(report.pool).toEqual({ before: 2_000_000, used: 300_000, after: 1_700_000, shortfall: 0, sufficient: true, pctUsed: 15, pctBefore: 20, pctAfter: 17 });
    expect(report.totals).toEqual({ fullyDilutedBefore: 10_000_000, fullyDilutedAfter: 10_000_000, newSharesIssued: 0 });
    expect(report.totalShares).toBe(300_000);
    expect(report.pctOfFullyDiluted).toBe(3);
    expect(report.pctAfter).toBe(3);
    expect(report.warnings).toEqual([]);
  });

  it('reports a pool shortfall, the dilution and the warnings in the text', () => {
    const ws = wsWith({
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 4_500_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 4_500_000 },
      ],
      optionPoolAvailable: 100_000,
    });
    const r = equityGrantPlanReport(ws, { grants: [{ name: 'Engineer', shares: 150_000 }], asOf: AS_OF });
    const t = r.lines.join('\n');
    expect(r.pool).toEqual({ before: 100_000, used: 150_000, after: 0, shortfall: 50_000, sufficient: false, pctUsed: 150, pctBefore: 1.1, pctAfter: 0 });
    expect(r.totals).toEqual({ fullyDilutedBefore: 9_100_000, fullyDilutedAfter: 9_150_000, newSharesIssued: 50_000 });
    expect(t).toContain('- Unissued pool: 100,000 shares before (1.1% of fully diluted) -> 0 after (0%).');
    expect(t).toContain('- The plan uses 150,000 shares (150% of the pool): the pool is short by 50,000 shares; fully diluted shares change by +50,000 (see the cap table effect).');
    expect(t).toMatch(/ {2}Ana +4,500,000 +4,500,000 +0 +49\.5% +49\.2% +-0\.3 pts/);
    expect(t).toContain('- Added: Options granted 150,000 shares (1.6%).');
    expect(t).toContain('Warnings:\n- The plan grants 150,000 shares, more than the 100,000 shares in the unissued option pool');
  });

  it('prints a saved priced round, the round price strike and an afterRound grant', () => {
    const ws = wsWith({
      holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 8_000_000 }],
      optionPoolAvailable: 2_000_000,
      round: { name: 'Seed', investor: 'Acme', preMoney: 8_000_000, investment: 2_000_000 },
    });
    const r = equityGrantPlanReport(ws, { grants: [{ name: 'Future hire', shares: 1_000_000, afterRound: true }], asOf: AS_OF });
    const t = r.lines.join('\n');
    expect(r.lines[1]).toBe('Saved cap table after Seed: 12,500,000 fully diluted shares before the plan; vesting measured at 2026-12-28.');
    expect(r.grants[0]!.strikePrice).toBe(0.8);
    expect(t).toMatch(/ {2}Future hire +1,000,000 +8% +8% +USD 0\.8000 +48 mo, cliff 12 \(2027-12-28\); granted 2026-12-28 +0 +1,000,000/);
    expect(t).toContain('- Unissued pool: 2,000,000 shares before (16% of fully diluted) -> 1,000,000 after (8%).');
    expect(t).toContain('Cap table effect (saved cap table -> with the plan; fully diluted 12,500,000 -> 12,500,000 shares, new shares issued 0):');
  });

  it('with a fixed poolTopUp, a plan beyond the unissued pool dilutes and the warning names the fixed top-up, not a pool target', () => {
    // Ana 6M, Ben 2M, 100k unissued pool; Seed $20M pre / $4M with a fixed 400k top-up: 10.2M fully diluted
    // before (pool 500k); a 300k pre-round grant: pool 0 + 400k top-up = 400k after, fully diluted 10.44M.
    const ws = wsWith({
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionPoolAvailable: 100_000,
      round: { name: 'Seed', investor: 'Lead', preMoney: 20_000_000, investment: 4_000_000, poolTopUp: { shares: 400_000 } },
    });
    const r = equityGrantPlanReport(ws, { grants: [{ name: 'Engineer', shares: 300_000 }], asOf: AS_OF });
    const t = r.lines.join('\n');
    expect(r.lines[1]).toBe('Saved cap table after Seed: 10,200,000 fully diluted shares before the plan; vesting measured at 2026-12-28.');
    expect(r.pool).toEqual({ before: 500_000, used: 300_000, after: 400_000, shortfall: 0, sufficient: true, pctUsed: 60, pctBefore: 4.9, pctAfter: 3.83 });
    expect(r.totals).toEqual({ fullyDilutedBefore: 10_200_000, fullyDilutedAfter: 10_440_000, newSharesIssued: 240_000 });
    expect(t).toContain('- Unissued pool: 500,000 shares before (4.9% of fully diluted) -> 400,000 after (3.83%).');
    expect(t).toContain('- The plan uses 300,000 shares (60% of the pool): the pool covers the plan, but fully diluted shares rise by 240,000 (see the cap table effect).');
    expect(t).toContain('Cap table effect (saved cap table -> with the plan; fully diluted 10,200,000 -> 10,440,000 shares, new shares issued +240,000):');
    expect(r.warnings).toEqual([
      "The plan grants 300,000 shares before the saved Seed but the saved unissued option pool holds only 100,000: the 200,000 shares beyond the pool are not covered by the round's fixed option pool top-up (400,000 shares, unchanged by the plan), so they count as fully diluted before the round; fully diluted shares rise by 240,000 and existing holders are diluted (see the cap table effect).",
    ]);
    expect(t).toContain('Warnings:\n- The plan grants 300,000 shares before the saved Seed');
    expect(t).not.toContain('option pool target');
  });

  it('prints a grant with no vesting, a grant with a custom schedule and plan-level vesting defaults', () => {
    const r = equityGrantPlanReport(BASE, {
      grants: [
        { name: 'No vest', shares: 100_000, totalMonths: 0 },
        { name: 'Custom', shares: 24_000, grantDate: '2026-12-28', totalMonths: 24, cliffMonths: 6 },
      ],
      asOf: '2027-07-01',
    });
    const t = r.lines.join('\n');
    expect(t).toMatch(/ {2}No vest +100,000 +1% +1% +USD 0 +No vesting +100,000 +0/);
    expect(t).toMatch(/ {2}Custom +24,000 +0\.24% +0\.24% +USD 0 +24 mo, cliff 6 \(2027-06-28\); granted 2026-12-28 +6,000 +18,000/);
    expect(r.grants[0]).toMatchObject({ grantDate: null, totalMonths: null, cliffMonths: null, cliffDate: null, vestedAtAsOf: 100_000, schedule: [] });
  });

  it('keeps a plain optionsGranted total and warns about it', () => {
    const ws = wsWith({
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionsGranted: 500_000,
      optionPoolAvailable: 500_000,
    });
    const r = equityGrantPlanReport(ws, { grants: [{ name: 'Advisor', shares: 100_000, kind: 'advisor' }], asOf: AS_OF });
    const t = r.lines.join('\n');
    expect(r.warnings).toHaveLength(1);
    expect(t).toContain('Warnings:\n- The saved cap table records 500,000 options granted as a total (no individual grants)');
    expect(t).toMatch(/ {2}Options granted +500,000 +600,000 +\+100,000 /);
    expect(t).toMatch(/ {2}Option pool \(unissued\) +500,000 +400,000 +-100,000 /);
  });

  it('throws clear errors for an empty cap table and afterRound grants over the post-round pool', () => {
    expect(() => equityGrantPlanReport(emptyWorkspace(NOW), { grants: [{ name: 'Engineer', shares: 10_000 }], asOf: AS_OF })).toThrow(
      'The cap table needs at least one holder with shares.',
    );
    const ws = wsWith({
      holders: [{ id: 'ana', name: 'Ana', kind: 'founder', shares: 8_000_000 }],
      optionPoolAvailable: 500_000,
      round: { name: 'Seed', investor: 'Acme', preMoney: 8_000_000, investment: 2_000_000 },
    });
    expect(() => equityGrantPlanReport(ws, { grants: [{ name: 'Too big', shares: 1_000_000, afterRound: true }], asOf: AS_OF })).toThrow(
      /more than the 500,000 unissued pool the round leaves/,
    );
  });
});

describe('equity_grant_planner result fields the view\u2019s grant planner seeds from (round 48)', () => {
  it('carries asOf and each grant\u2019s holder, shares, requestedPct, strikePrice, afterRound, totalMonths, cliffMonths and grantDate', () => {
    const ws = wsWith({
      holders: [
        { id: 'ana', name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { id: 'ben', name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionPoolAvailable: 2_000_000,
      round: { name: 'Seed', investor: 'Acme', preMoney: 12_000_000, investment: 3_000_000, targetPoolPct: 10 },
    });
    const report = equityGrantPlanReport(
      ws,
      {
        grants: [
          { name: 'CTO', pct: 1 },
          { name: 'Designer', shares: 75_000, strikePrice: 1.5, totalMonths: 24, cliffMonths: 6, grantDate: '2026-11-01' },
          { name: 'Flat', shares: 10_000, totalMonths: 0 },
          { name: 'Next year', shares: 20_000, afterRound: true },
        ],
        vesting: { totalMonths: 48, cliffMonths: 12 },
        asOf: AS_OF,
      },
      { today: AS_OF },
    );
    // What the cap table view's Grant planner reads back (frontend/src/ui/grant-planner.ts, seedGrantPlannerFromResult):
    // a JSON round trip of the structured result keeps these exact fields, so the panel reproduces the plan.
    const structured = JSON.parse(JSON.stringify(report)) as typeof report;
    expect(structured.asOf).toBe(AS_OF);
    const read = structured.grants.map((g) => ({
      holder: g.holder,
      shares: g.shares,
      requestedPct: g.requestedPct,
      strikePrice: g.strikePrice,
      afterRound: g.afterRound,
      totalMonths: g.totalMonths,
      cliffMonths: g.cliffMonths,
      grantDate: g.grantDate,
    }));
    expect(read.map((g) => [g.holder, g.shares, g.requestedPct])).toEqual([
      ['CTO', 125_000, 1], // 1% of the 12,500,000 fully diluted shares after the saved Seed round's 10% pool top-up
      ['Designer', 75_000, null],
      ['Flat', 10_000, null],
      ['Next year', 20_000, null],
    ]);
    expect(read[1]).toMatchObject({ strikePrice: 1.5, afterRound: false, totalMonths: 24, cliffMonths: 6, grantDate: '2026-11-01' });
    expect(read[2]).toMatchObject({ totalMonths: null, cliffMonths: null, grantDate: null });
    expect(read[3]!.afterRound).toBe(true);
    expect(read[3]!.strikePrice).toBeGreaterThan(0); // the saved round's price per share
    for (const g of structured.grants) expect(typeof g.afterRound).toBe('boolean');
  });
});
