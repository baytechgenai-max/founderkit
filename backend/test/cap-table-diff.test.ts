/**
 * Cap table what-if diff in the tool schema and the assistant's text (2026-12-24, round 34): cap_table_diff
 * takes a cap_table_modeler what-if request (no save), compares the saved cap table with the result through the
 * same model, and returns per holder shares and ownership % before and after, the change, the holders added and
 * removed and the totals. The numbers are the hand-computed ones of code/test/cap-table-diff.test.ts on the
 * bundled sample company (saved after its Series A).
 */
import { describe, expect, it } from 'vitest';
import { capTableDiffReport } from '../src/summaries';
import { sampleWorkspace, type Workspace } from '../src/store';
import { capTableDiffSchema, describeIssue } from '../src/tools/schemas';

const NOW = new Date('2026-12-11T12:00:00Z');
const sample = (): Workspace => sampleWorkspace(NOW);
const empty = (): Workspace => ({ ...sampleWorkspace(NOW), capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null } });

const seriesB = {
  round: { name: 'Series B', investor: 'Acme Ventures', preMoney: 40_000_000, investment: 12_000_000, targetPoolPct: 10 },
};

describe('cap_table_diff fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(capTableDiffSchema.safeParse(args).error!.issues[0]);

  it('accepts a cap_table_modeler what-if request: every cap table field, exitValue, dissolution and exitDate', () => {
    expect(capTableDiffSchema.safeParse({}).success).toBe(true);
    expect(capTableDiffSchema.safeParse(seriesB).success).toBe(true);
    const full = {
      holders: [{ id: 'h1', name: 'Maya', kind: 'founder', shares: 4_500_000 }],
      optionsGranted: 100,
      optionPoolAvailable: 50,
      safes: [{ investor: 'Cedar Angels', amount: 500_000, cap: 8_000_000 }],
      notes: [{ investor: 'Note holder', principal: 250_000, cap: 6_000_000 }],
      secondaries: [{ seller: 'h1', shares: 10_000, pricePerShare: 1, buyer: { name: 'Buyer' } }],
      optionGrants: [{ holder: 'Maya', shares: 100_000, strikePrice: 0.1 }],
      round: { name: 'Series A', investor: 'Lead', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
      laterRounds: [{ name: 'Series B', preMoney: 40_000_000, investment: 10_000_000 }],
      exitValue: 50_000_000,
      dissolution: false,
      exitDate: '2026-12-01',
    };
    expect(capTableDiffSchema.safeParse(full).success).toBe(true);
    expect(capTableDiffSchema.safeParse({ round: null }).success).toBe(true);
  });

  it('has no save field: a modeler request with save is refused, naming the valid fields', () => {
    expect(bad({ save: false })).toBe(
      'Unknown field save. Valid fields: holders, optionsGranted, optionPoolAvailable, safes, notes, secondaries, optionGrants, round, laterRounds, exitValue, dissolution, exitDate.',
    );
    expect(bad({ save: true })).toContain('Unknown field save.');
  });

  it('refuses bad values and names the field', () => {
    expect(bad({ round: { preMoney: 'lots', investment: 1_000_000 } })).toBe('round.preMoney: Invalid input: expected number, received string');
    expect(bad({ round: { preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 60 } })).toBe('round.targetPoolPct: Too big: expected number to be <=50');
    expect(bad({ round: { preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 1 }, targetPoolPct: 10 } })).toBe('round.poolTopUp: Give either poolTopUp or targetPoolPct, not both.');
    expect(bad({ holders: [{ name: 'Maya', shares: 1.5 }] })).toBe('holders.0.shares: Use a whole number of shares (0 or more).');
    expect(bad({ safes: [{ investor: 'Cedar', amount: 0 }] })).toBe('safes.0.amount: A SAFE amount must be more than 0; to remove the row, leave it out of the list');
    expect(bad({ optionGrants: [{ holder: 'Maya', shares: 10, strikePrice: -1 }] })).toBe('optionGrants.0.strikePrice: strikePrice must be 0 or more.');
    expect(bad({ exitValue: -1 })).toBe('exitValue: Too small: expected number to be >=0');
    expect(bad({ dissolution: 'yes' })).toBe('dissolution: Invalid input: expected boolean, received string');
    expect(bad({ exitDate: '2026-02-30' })).toBe('exitDate: Not a calendar date');
    expect(bad({ exitDate: '2026-2-1' })).toBe('exitDate: Use YYYY-MM-DD');
    expect(bad({ exitDate: '2200-01-01' })).toBe('exitDate: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ round: 'Series B' })).toBe('round: Invalid input: expected object, received string');
  });
});

describe('the cap table diff text', () => {
  const report = capTableDiffReport(sample(), seriesB, { asOf: '2026-12-24' });
  const text = report.lines.join('\n');

  it('heads the report, notes the replaced round and tables the holders that changed', () => {
    expect(report.lines[0]).toBe('Cap table what-if diff: saved cap table vs what-if (USD; planning model, not legal advice):');
    expect(report.lines[1]).toBe(
      '- The what-if round (Series B) replaces the saved round (Series A), as in cap_table_modeler: the after column is that round on the cap table before any priced round, not a later round after Series A.',
    );
    expect(text).toMatch(/ {2}Holder +Shares before +Shares after +Δ shares +% before +% after +Δ %/);
    // Hand-computed: Maya 30.7207% -> 29.3704% (-1.3504 points); Jonas -1.0503; Advisors -0.0300; options -0.1800;
    // Cedar -0.1998; Harbor -0.2664; pool +67,347.51 shares at 10% -> 10%.
    expect(text).toMatch(/ {2}Maya \(CEO\) +4,500,000 +4,500,000 +0 +30\.7% +29\.4% +-1\.4 pts/);
    expect(text).toMatch(/ {2}Jonas \(CTO\) +3,500,000 +3,500,000 +0 +23\.9% +22\.8% +-1\.1 pts/);
    expect(text).toMatch(/ {2}Advisors +100,000 +100,000 +0 +0\.7% +0\.7% +0 pts/);
    expect(text).toMatch(/ {2}Options granted +600,000 +600,000 +0 +4\.1% +3\.9% +-0\.2 pts/);
    expect(text).toMatch(/ {2}Cedar Angels +665,854 +665,854 +0 +4\.5% +4\.3% +-0\.2 pts/);
    expect(text).toMatch(/ {2}Harbor Capital +887,805 +887,805 +0 +6\.1% +5\.8% +-0\.3 pts/);
    expect(text).toMatch(/ {2}Option pool \(unissued\) +1,464,808 +1,532,156 +\+67,348 +10% +10% +0 pts/);
  });

  it('lists the added and removed holders and the totals on their own lines', () => {
    expect(text).toContain('- Added: Acme Ventures (Series B) 3,535,744 shares (23.1%).');
    expect(text).toContain('- Removed: Lead investor (Series A) 2,929,617 shares (20%).');
    expect(text).toContain('- Totals: fully diluted shares 14,648,084 before → 15,321,559 after; new shares issued +673,475.');
  });

  it('aligns every table row to the same width', () => {
    const table = report.lines.filter((l) => l.startsWith('  '));
    expect(table).toHaveLength(9);
    expect(new Set(table.map((l) => l.length)).size).toBe(1);
  });

  it('carries the structured diff: before, after, holders, added, removed and totals', () => {
    expect(Object.keys(report).sort()).toEqual(['added', 'after', 'before', 'holders', 'lines', 'removed', 'totals']);
    expect(Object.keys(report.before).sort()).toEqual(['fullyDilutedShares', 'holders', 'roundName']);
    expect(report.before.roundName).toBe('Series A');
    expect(report.before.fullyDilutedShares).toBeCloseTo(14_648_083.62, 2);
    expect(report.after.roundName).toBe('Series B');
    expect(report.after.fullyDilutedShares).toBeCloseTo(15_321_558.73, 2);
    expect(report.before.holders).toHaveLength(8);
    expect(report.after.holders).toHaveLength(8);
    expect(Object.keys(report.before.holders[0]!).sort()).toEqual(['holder', 'pct', 'shares']);
    expect(Object.keys(report.holders[0]!).sort()).toEqual([
      'afterPct',
      'afterShares',
      'beforePct',
      'beforeShares',
      'deltaPct',
      'deltaShares',
      'holder',
    ]);
    const maya = report.holders.find((h) => h.holder === 'Maya (CEO)')!;
    expect(maya.beforeShares).toBe(4_500_000);
    expect(maya.afterShares).toBe(4_500_000);
    expect(maya.deltaShares).toBe(0);
    expect(maya.beforePct).toBeCloseTo(30.7207, 4);
    expect(maya.afterPct).toBeCloseTo(29.3704, 4);
    expect(maya.deltaPct).toBeCloseTo(-1.3504, 4);
    expect(report.holders).toHaveLength(7);
    expect(report.added).toEqual([{ holder: 'Acme Ventures (Series B)', shares: report.added[0]!.shares, pct: report.added[0]!.pct }]);
    expect(report.added[0]!.shares).toBeCloseTo(3_535_744.32, 2);
    expect(report.added[0]!.pct).toBeCloseTo(23.0769, 4);
    expect(report.removed).toEqual([{ holder: 'Lead investor (Series A)', shares: report.removed[0]!.shares, pct: 20 }]);
    expect(report.removed[0]!.shares).toBeCloseTo(2_929_616.72, 2);
    expect(Object.keys(report.totals).sort()).toEqual(['fullyDilutedAfter', 'fullyDilutedBefore', 'newSharesIssued']);
    expect(report.totals.newSharesIssued).toBeCloseTo(673_475.11, 2);
  });

  it('a what-if that changes nothing shows zero deltas, no table, no added or removed holders and zero new shares', () => {
    const r = capTableDiffReport(sample(), {}, { asOf: '2026-12-24' });
    const t = r.lines.join('\n');
    expect(r.lines[0]).toBe('Cap table what-if diff: saved cap table vs what-if (USD; planning model, not legal advice):');
    expect(r.lines[1]).toBe("No holder's ownership changes: the what-if gives the same cap table as the saved one.");
    expect(t).toContain('- Totals: fully diluted shares 14,648,084 before → 14,648,084 after; new shares issued 0.');
    expect(t).not.toContain('Added:');
    expect(t).not.toContain('Removed:');
    expect(t).not.toContain('Δ shares');
    expect(r.holders.every((h) => h.deltaShares === 0 && h.deltaPct === 0)).toBe(true);
    expect(r.added).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(r.totals).toEqual({ fullyDilutedBefore: r.before.fullyDilutedShares, fullyDilutedAfter: r.before.fullyDilutedShares, newSharesIssued: 0 });
    // Repeating the saved round exactly also changes nothing (the same investor is matched, not added).
    const same = capTableDiffReport(sample(), { round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 } }, { asOf: '2026-12-24' });
    expect(same.added).toEqual([]);
    expect(same.removed).toEqual([]);
    expect(same.holders.every((h) => h.deltaShares === 0 && h.deltaPct === 0)).toBe(true);
  });

  it('lists a removed and an added holder: Advisors dropped, New Angel added', () => {
    const r = capTableDiffReport(
      sample(),
      {
        holders: [
          { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
          { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
          { name: 'New Angel', kind: 'investor', shares: 250_000 },
        ],
      },
      { asOf: '2026-12-24' },
    );
    const t = r.lines.join('\n');
    expect(t).toContain('- Added: New Angel 250,000 shares (1.7%).');
    expect(t).toContain('- Removed: Advisors 100,000 shares (0.7%).');
    expect(t).toContain('- Totals: fully diluted shares 14,648,084 before → 14,898,955 after; new shares issued +250,871.');
    expect(t).toMatch(/ {2}Maya \(CEO\) +4,500,000 +4,500,000 +0 +30\.7% +30\.2% +-0\.5 pts/);
    expect(r.removed.map((x) => x.holder)).toEqual(['Advisors']);
    expect(r.added.map((x) => x.holder)).toEqual(['New Angel']);
  });

  it('round: null removes the saved investor and shows the cap table before the round', () => {
    const r = capTableDiffReport(sample(), { round: null }, { asOf: '2026-12-24' });
    const t = r.lines.join('\n');
    expect(r.after.roundName).toBeNull();
    expect(t).toContain('- Removed: Lead investor (Series A) 2,929,617 shares (20%).');
    expect(t).not.toContain('Added:');
    expect(t).not.toContain('replaces the saved round');
    expect(t).toMatch(/ {2}Maya \(CEO\) +4,500,000 +4,500,000 +0 +30\.7% +42\.2% +\+11\.5 pts/);
    expect(t).toContain('- Totals: fully diluted shares 14,648,084 before → 10,653,659 after; new shares issued -3,994,425.');
  });

  it('a what-if round on a cap table with no saved round does not print the replaced-round note', () => {
    const ws = sample();
    ws.capTable.round = null;
    const r = capTableDiffReport(ws, seriesB, { asOf: '2026-12-24' });
    expect(r.lines.join('\n')).not.toContain('replaces the saved round');
    // Before any round the post-money SAFEs still convert on their caps: C = 9,100,000 x 48 / 41 = 10,653,658.54;
    // Maya 4,500,000 / 10,653,658.54 = 42.2390%; after Series B ($12M at $40M pre, 10% pool) 29.3704%.
    const maya = r.holders.find((h) => h.holder === 'Maya (CEO)')!;
    expect(maya.beforePct).toBeCloseTo(42.239, 3);
    expect(maya.afterPct).toBeCloseTo(29.3704, 4);
    expect(r.added.map((x) => x.holder)).toEqual(['Acme Ventures (Series B)']);
    expect(r.removed).toEqual([]);
    expect(r.totals.fullyDilutedBefore).toBeCloseTo(10_653_658.54, 2);
    expect(r.totals.fullyDilutedAfter).toBeCloseTo(15_321_558.73, 2);
    expect(r.totals.newSharesIssued).toBeCloseTo(4_667_900.2, 1);
  });

  it('a what-if that cannot be computed becomes one line and an empty diff', () => {
    const r = capTableDiffReport(
      sample(),
      { secondaries: [{ seller: 'founder-1', shares: 9_000_000, pricePerShare: 1, buyer: { name: 'Buyer' } }] },
      { asOf: '2026-12-24' },
    );
    expect(r.lines).toEqual([
      'Cap table diff: cannot be computed (Secondary sale 1: Maya (CEO) cannot sell 9,000,000 shares; it holds 4,500,000 shares after Series A.).',
    ]);
    expect(r.holders).toEqual([]);
    expect(r.added).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(r.totals).toEqual({ fullyDilutedBefore: 0, fullyDilutedAfter: 0, newSharesIssued: 0 });
    expect(r.before).toEqual({ fullyDilutedShares: 0, roundName: null, holders: [] });
  });

  it('on an empty cap table says it cannot be computed rather than failing', () => {
    const r = capTableDiffReport(empty(), {}, { asOf: '2026-12-24' });
    expect(r.lines).toEqual(['Cap table diff: cannot be computed (The cap table needs at least one holder with shares.).']);
    expect(r.holders).toEqual([]);
  });

  it('passes asOf to both sides (option vesting) and ignores exitValue for ownership', () => {
    const ws = sample();
    ws.capTable = {
      holders: [{ id: 'h-alice', name: 'Alice', kind: 'founder', shares: 8_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      optionGrants: [{ id: 'g-alice', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 100_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
    };
    // Before the cliff the 100,000 exercise is refused (on the saved side too, so asOf reached both).
    expect(capTableDiffReport(ws, {}, { asOf: '2025-12-31' }).lines[0]).toContain('Cap table diff: cannot be computed (');
    const r = capTableDiffReport(ws, { exitValue: 50_000_000 }, { asOf: '2026-02-01' });
    expect(r.lines.join('\n')).toContain("No holder's ownership changes");
    expect(r.totals.fullyDilutedAfter).toBe(9_000_000);
    expect(r.holders.map((x) => x.holder)).toEqual(['Alice', 'Alice', 'Options granted']);
    expect(r.holders.every((x) => x.deltaShares === 0 && x.deltaPct === 0)).toBe(true);
    expect(r.added).toEqual([]);
  });
});
