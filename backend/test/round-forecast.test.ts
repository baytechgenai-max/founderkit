/**
 * Multi-round forecast in the tool schema and the assistant's text (2026-12-24, round 32): rounds (1 to 5 future
 * priced rounds, each { preMoney, raise, poolPct?, investor? }); a table of each round's terms, a table of every
 * holder by round and the founders' total dilution. The numbers are the hand-computed ones of
 * code/test/round-forecast.test.ts on the bundled sample company.
 */
import { describe, expect, it } from 'vitest';
import { roundForecastReport } from '../src/summaries';
import { sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, modelInput, roundForecastRoundsField } from '../src/tools/schemas';

const NOW = new Date('2026-12-11T12:00:00Z');
const sample = (): Workspace => sampleWorkspace(NOW);
const ROUNDS = [
  { preMoney: 24_000_000, raise: 6_000_000, investor: 'Seed Ventures' },
  { preMoney: 40_000_000, raise: 10_000_000, investor: 'Growth Ventures' },
];

describe('round forecast fields in the tool schema', () => {
  const schema = modelInput({ rounds: roundForecastRoundsField });
  const bad = (args: Record<string, unknown>) => describeIssue(schema.safeParse(args).error!.issues[0]);

  it('accepts 1 to 5 rounds with optional poolPct and investor', () => {
    expect(schema.safeParse({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] }).success).toBe(true);
    expect(schema.safeParse({ rounds: ROUNDS }).success).toBe(true);
    expect(schema.safeParse({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 0, investor: 'Acme Ventures' }] }).success).toBe(true);
    expect(schema.safeParse({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 30 }] }).success).toBe(true);
    expect(schema.safeParse({ rounds: new Array(5).fill({ preMoney: 24_000_000, raise: 6_000_000 }) }).success).toBe(true);
  });

  it('refuses an empty or oversized rounds list', () => {
    expect(bad({ rounds: [] })).toBe('rounds: Pass at least one future priced round.');
    expect(bad({ rounds: new Array(6).fill({ preMoney: 24_000_000, raise: 6_000_000 }) })).toBe('rounds: At most 5 future rounds can be forecast at once.');
    expect(bad({ rounds: undefined })).toBe('rounds: Invalid input: expected array, received undefined');
  });

  it('refuses a preMoney or raise that is not more than 0 or too large, naming the round and field', () => {
    expect(bad({ rounds: [{ preMoney: 0, raise: 6_000_000 }] })).toBe('rounds.0.preMoney: preMoney must be more than 0');
    expect(bad({ rounds: [{ preMoney: -1, raise: 6_000_000 }] })).toBe('rounds.0.preMoney: preMoney must be more than 0');
    expect(bad({ rounds: [{ preMoney: Number.NaN, raise: 6_000_000 }] })).toContain('rounds.0.preMoney');
    expect(bad({ rounds: [{ preMoney: Number.POSITIVE_INFINITY, raise: 6_000_000 }] })).toContain('rounds.0.preMoney');
    expect(bad({ rounds: [{ preMoney: 1e15 + 1, raise: 6_000_000 }] })).toBe('rounds.0.preMoney: preMoney must be at most 1e15');
    expect(bad({ rounds: [{ raise: 6_000_000 }] })).toContain('rounds.0.preMoney');
    expect(bad({ rounds: [{ preMoney: '24', raise: 6_000_000 }] })).toBe('rounds.0.preMoney: Invalid input: expected number, received string');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 0 }] })).toBe('rounds.0.raise: raise must be more than 0');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: -5 }] })).toBe('rounds.0.raise: raise must be more than 0');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: Number.NaN }] })).toContain('rounds.0.raise');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 1e15 + 1 }] })).toBe('rounds.0.raise: raise must be at most 1e15');
    expect(bad({ rounds: [{ preMoney: 24_000_000 }] })).toContain('rounds.0.raise');
    expect(bad({ rounds: [ROUNDS[0], { preMoney: 40_000_000, raise: -1 }] })).toBe('rounds.1.raise: raise must be more than 0');
  });

  it('refuses poolPct outside 0 to 30 or not a number, and an empty or overlong investor name', () => {
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: -1 }] })).toBe('rounds.0.poolPct: poolPct must be 0 or more');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 31 }] })).toBe('rounds.0.poolPct: poolPct cannot be more than 30');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: Number.NaN }] })).toContain('rounds.0.poolPct');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: '10' }] })).toBe('rounds.0.poolPct: Invalid input: expected number, received string');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investor: '' }] })).toBe('rounds.0.investor: investor must not be empty');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investor: '   ' }] })).toBe('rounds.0.investor: investor must not be blank');
    expect(bad({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investor: 'x'.repeat(81) }] })).toBe('rounds.0.investor: investor must be at most 80 characters');
  });

  it('refuses unknown fields at the top level and inside a round, naming the valid fields', () => {
    const top = schema.safeParse({ rounds: ROUNDS, raise: 1 });
    expect(top.success).toBe(false);
    expect(describeIssue(top.error!.issues[0])).toContain('Unknown field raise');
    const inner = schema.safeParse({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investment: 6_000_000 }] });
    expect(inner.success).toBe(false);
    expect(describeIssue(inner.error!.issues[0])).toContain('Unknown field investment');
    expect(describeIssue(inner.error!.issues[0])).toContain('Valid fields: preMoney, raise, poolPct, investor');
  });
});

describe('the round forecast text', () => {
  const report = roundForecastReport(sample(), { rounds: ROUNDS });
  const text = report.lines.join('\n');

  it('heads the report and gives the hand-computed terms of both rounds', () => {
    expect(report.lines[0]).toBe('Round forecast: 2 future rounds on the saved cap table (USD; planning model, not legal advice):');
    // Round 1: $6M at $24M pre -> $30M post, USD 2.2527 a share, 2,663,415 new shares.
    // Round 2: $10M at $40M pre on 13,317,073 shares -> $50M post, USD 3.0037, 3,329,268 new shares.
    expect(text).toContain('Round    Pre-money  Raise  Post-money  Price/share  New shares');
    expect(text).toMatch(/ {2}Round 1 +\$24M +\$6M +\$30M +USD 2\.2527 +2,663,415/);
    expect(text).toMatch(/ {2}Round 2 +\$40M +\$10M +\$50M +USD 3\.0037 +3,329,268/);
  });

  it('shows every holder as a row and the rounds as columns, from today to after round 2', () => {
    expect(text).toContain('Ownership after each round (% fully diluted):');
    expect(text).toContain('Holder                  Today  Round 1  Round 2');
    // Round 1 after: Maya 33.8%, Jonas 26.3%, Cedar 5%, Harbor 6.7%, pool 3%, Seed Ventures 20%.
    // Round 2 after: Maya 27%, Jonas 21%, Cedar 4%, Harbor 5.3%, pool 2.4%, Seed Ventures 16%, Growth Ventures 20%.
    expect(text).toMatch(/ {2}Maya \(CEO\) +49\.5% +33\.8% +27%/);
    expect(text).toMatch(/ {2}Jonas \(CTO\) +38\.5% +26\.3% +21%/);
    expect(text).toMatch(/ {2}Cedar Angels +0% +5% +4%/);
    expect(text).toMatch(/ {2}Harbor Capital +0% +6\.7% +5\.3%/);
    expect(text).toMatch(/ {2}Option pool \(unissued\) +4\.4% +3% +2\.4%/);
    expect(text).toMatch(/ {2}Seed Ventures +0% +20% +16%/);
    expect(text).toMatch(/ {2}Growth Ventures +— +— +20%/);
  });

  it('aligns every table row to the same width', () => {
    const lines = report.lines.filter((l) => l.startsWith('  '));
    // Two tables: header, separator and 2 round rows = 4 for the terms; header, separator and 9 holders = 11.
    expect(lines).toHaveLength(15);
    const terms = lines.slice(0, 4);
    expect(new Set(terms.map((l) => l.length)).size).toBe(1);
    const owners = lines.slice(4);
    expect(new Set(owners.map((l) => l.length)).size).toBe(1);
  });

  it('states the founders\' total dilution from today to the last round and the replaced saved round', () => {
    expect(text).toContain('- Founders: 87.9% today → 48.1% after Round 2 (down 39.9 points, 45.3% of their stake diluted).');
    expect(text).toContain('- A saved priced round (Series A) is replaced by the forecast: ownership today is the cap table before any priced round.');
    expect(text).toContain('- Round 2: Founders hold less than 50% after this round.');
  });

  it('carries the structured rounds: preMoney, raise, postMoney, pricePerShare, newShares and holders before/after', () => {
    expect(report.rounds.map((r) => [r.preMoney, r.raise, r.postMoney])).toEqual([
      [24_000_000, 6_000_000, 30_000_000],
      [40_000_000, 10_000_000, 50_000_000],
    ]);
    const [r1, r2] = report.rounds;
    expect(r1!.pricePerShare).toBeCloseTo(2.25274725, 8);
    expect(r1!.newShares).toBeCloseTo(2_663_414.63, 2);
    expect(r2!.pricePerShare).toBeCloseTo(3.003663, 6);
    expect(r2!.newShares).toBeCloseTo(3_329_268.29, 2);
    for (const r of report.rounds) {
      expect(Object.keys(r).sort()).toEqual(['holders', 'newShares', 'postMoney', 'preMoney', 'pricePerShare', 'raise']);
      for (const h of r.holders) expect(Object.keys(h).sort()).toEqual(['after', 'before', 'holder']);
      expect(r.holders.reduce((a, h) => a + h.after, 0)).toBeCloseTo(100, 6);
    }
    const at = (r: typeof r1, name: string) => r!.holders.find((h) => h.holder === name)!;
    expect(at(r1, 'Maya (CEO)').before).toBeCloseTo(49.4505, 4);
    expect(at(r1, 'Maya (CEO)').after).toBeCloseTo(33.7912, 4);
    expect(at(r2, 'Maya (CEO)').before).toBeCloseTo(33.7912, 4);
    expect(at(r2, 'Maya (CEO)').after).toBeCloseTo(27.033, 4);
    expect(at(r2, 'Seed Ventures').after).toBeCloseTo(16, 4);
    expect(at(r2, 'Growth Ventures').after).toBeCloseTo(20, 4);
    expect(r2!.holders[r2!.holders.length - 1]!.holder).toBe('Growth Ventures');
  });

  it('poolPct sizes the pool in that round and the default names are "Round N investor"', () => {
    const r = roundForecastReport(sample(), {
      rounds: [
        { preMoney: 24_000_000, raise: 6_000_000, poolPct: 10 },
        { preMoney: 50_000_000, raise: 10_000_000 },
      ],
    });
    const t = r.lines.join('\n');
    expect(t).toMatch(/ {2}Round 1 +\$24M +\$6M +\$30M +USD 2\.0480 +2,929,617/);
    expect(t).toMatch(/ {2}Round 2 +\$50M +\$10M +\$60M +USD 3\.4134 +2,929,617/);
    expect(t).toMatch(/ {2}Option pool \(unissued\) +4\.4% +10% +8\.3%/);
    expect(t).toMatch(/ {2}Round 1 investor +0% +20% +16\.7%/);
    expect(t).toMatch(/ {2}Round 2 investor +— +— +16\.7%/);
    expect(t).toContain('- Founders: 87.9% today → 45.5% after Round 2 (down 42.4 points, 48.2% of their stake diluted).');
    expect(t).toContain('- Option pool targets: Round 1 10% of post-money fully diluted; the new pool shares are issued pre-money, so existing holders bear the dilution and that round\'s new investor is unchanged.');
  });

  it('a single round matches round_scenarios and needs no replacement note when there is no saved round', () => {
    const ws = sample();
    const one = roundForecastReport(ws, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] });
    expect(one.lines[0]).toBe('Round forecast: 1 future round on the saved cap table (USD; planning model, not legal advice):');
    expect(one.lines.join('\n')).toMatch(/ {2}New investor +0% +20%/);
    expect(one.lines.join('\n')).toContain('- Founders: 87.9% today → 60.1% after Round 1 (down 27.8 points, 31.7% of their stake diluted).');
    expect(one.rounds).toHaveLength(1);
    expect(one.rounds[0]!.pricePerShare).toBeCloseTo(2.25274725, 8);
    const plain = { ...sample(), capTable: { holders: [{ name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }] } };
    const r = roundForecastReport(plain, { rounds: [{ preMoney: 4_000_000, raise: 1_000_000 }] });
    const t = r.lines.join('\n');
    expect(t).not.toContain('A saved priced round');
    expect(t).toMatch(/ {2}Alice +100% +80%/);
    expect(t).toMatch(/ {2}New investor +0% +20%/);
    expect(t).toContain('- Founders: 100% today → 80% after Round 1 (down 20.0 points, 20% of their stake diluted).');
  });

  it('uses the workspace currency and says when the cap table cannot be priced', () => {
    const eur = roundForecastReport({ ...sample(), company: { name: 'Co', currency: 'EUR' } }, { rounds: ROUNDS });
    expect(eur.lines[0]).toContain('(EUR; planning model, not legal advice)');
    expect(eur.lines.join('\n')).toContain('€24M');
    expect(eur.lines.join('\n')).toContain('EUR 2.2527');
    const empty = roundForecastReport({ ...sample(), capTable: { holders: [] } }, { rounds: ROUNDS });
    expect(empty.rounds).toEqual([]);
    expect(empty.lines[0]).toMatch(/^Round forecast: cannot be computed \(/);
  });

  it('notes saved later rounds that are replaced and a pool target of 0', () => {
    const ws = sample();
    ws.capTable.laterRounds = [{ name: 'Series B', preMoney: 60_000_000, investment: 10_000_000 }];
    const t = roundForecastReport(ws, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 0 }] }).lines.join('\n');
    expect(t).toContain('- Saved later rounds are replaced by the forecast rounds.');
    expect(t).toContain('- Option pool target: 0% of post-money fully diluted (no pool top-up).');
  });
});
