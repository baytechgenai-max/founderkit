/**
 * Round scenarios in the tool schema and the assistant's text (2026-12-23, round 31): raise, preMoneys (1 to 20
 * positive finite numbers), poolPct (0 to 30) and investor; the aligned table of valuations by key holder, the new
 * investor and the unissued pool; the ownership before the round and the new investor's percent. The numbers are
 * the hand-computed ones of code/test/round-scenarios.test.ts on the bundled sample company.
 */
import { describe, expect, it } from 'vitest';
import { roundScenarioReport } from '../src/summaries';
import { sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, modelInput, preMoneysField, roundInvestorField, roundPoolPctField, roundRaiseField } from '../src/tools/schemas';

const NOW = new Date('2026-12-11T12:00:00Z');
const sample = (): Workspace => sampleWorkspace(NOW);

describe('round scenario fields in the tool schema', () => {
  const schema = modelInput({ raise: roundRaiseField, preMoneys: preMoneysField, poolPct: roundPoolPctField, investor: roundInvestorField });
  const bad = (args: Record<string, unknown>) => describeIssue(schema.safeParse(args).error!.issues[0]);
  const ok = { raise: 6_000_000, preMoneys: [24_000_000, 36_000_000, 48_000_000] };

  it('accepts raise, 1 to 20 pre-moneys, and optional poolPct and investor', () => {
    expect(schema.safeParse(ok).success).toBe(true);
    expect(schema.safeParse({ ...ok, poolPct: 0, investor: 'Acme Ventures' }).success).toBe(true);
    expect(schema.safeParse({ ...ok, poolPct: 30 }).success).toBe(true);
    expect(schema.safeParse({ raise: 6_000_000, preMoneys: [24_000_000] }).success).toBe(true);
    expect(schema.safeParse({ raise: 6_000_000, preMoneys: new Array(20).fill(24_000_000) }).success).toBe(true);
  });

  it('refuses a raise that is not more than 0, naming the field', () => {
    expect(bad({ ...ok, raise: 0 })).toBe('raise: raise must be more than 0');
    expect(bad({ ...ok, raise: -1 })).toBe('raise: raise must be more than 0');
    expect(bad({ ...ok, raise: Number.NaN })).toContain('raise');
    expect(bad({ ...ok, raise: Number.POSITIVE_INFINITY })).toContain('raise');
    expect(bad({ ...ok, raise: 1e15 + 1 })).toBe('raise: raise must be at most 1e15');
    expect(bad({ raise: undefined, preMoneys: [24_000_000] })).toContain('raise');
    expect(bad({ raise: '6000000', preMoneys: [24_000_000] })).toBe('raise: Invalid input: expected number, received string');
  });

  it('refuses an empty list, more than 20, and zero, negative, non-finite or non-number pre-moneys', () => {
    expect(bad({ ...ok, preMoneys: [] })).toBe('preMoneys: Pass at least one pre-money valuation.');
    expect(bad({ ...ok, preMoneys: new Array(21).fill(24_000_000) })).toBe('preMoneys: At most 20 pre-money valuations can be compared at once.');
    expect(bad({ ...ok, preMoneys: [0] })).toBe('preMoneys.0: A pre-money valuation must be more than 0');
    expect(bad({ ...ok, preMoneys: [-5] })).toBe('preMoneys.0: A pre-money valuation must be more than 0');
    expect(bad({ ...ok, preMoneys: [Number.NaN] })).toContain('preMoneys.0');
    expect(bad({ ...ok, preMoneys: [Number.POSITIVE_INFINITY] })).toContain('preMoneys.0');
    expect(bad({ ...ok, preMoneys: [1e15 + 1] })).toBe('preMoneys.0: A pre-money valuation must be at most 1e15');
    expect(bad({ ...ok, preMoneys: [24_000_000, '36'] })).toBe('preMoneys.1: Invalid input: expected number, received string');
    expect(bad({ ...ok, preMoneys: undefined })).toBe('preMoneys: Invalid input: expected array, received undefined');
  });

  it('refuses poolPct outside 0 to 30 or not a number, and an empty or overlong investor name', () => {
    expect(bad({ ...ok, poolPct: -1 })).toBe('poolPct: poolPct must be 0 or more');
    expect(bad({ ...ok, poolPct: 31 })).toBe('poolPct: poolPct cannot be more than 30');
    expect(bad({ ...ok, poolPct: Number.NaN })).toContain('poolPct');
    expect(bad({ ...ok, poolPct: '10' })).toBe('poolPct: Invalid input: expected number, received string');
    expect(bad({ ...ok, investor: '' })).toBe('investor: investor must not be empty');
    expect(bad({ ...ok, investor: '   ' })).toBe('investor: investor must not be blank');
    expect(bad({ ...ok, investor: 'x'.repeat(81) })).toBe('investor: investor must be at most 80 characters');
  });

  it('refuses unknown fields, as every model-facing schema does', () => {
    const res = schema.safeParse({ ...ok, valuations: [1] });
    expect(res.success).toBe(false);
    expect(describeIssue(res.error!.issues[0])).toContain('Unknown field valuations');
  });
});

describe('the round scenarios text', () => {
  const report = roundScenarioReport(sample(), { raise: 6_000_000, preMoneys: [24_000_000, 36_000_000, 48_000_000] });
  const text = report.lines.join('\n');

  it('heads the table and gives the hand-computed ownership at the three valuations', () => {
    expect(report.lines[0]).toBe('Round scenarios: raising $6M at 3 pre-money valuations (USD; planning model, not legal advice):');
    // $24M: price USD 2.2527, 2,663,415 new shares, $30M post; Maya 33.8%, Jonas 26.3%, pool 3%, new investor 20%.
    // $36M: USD 3.3791, 1,775,610 new shares, $42M post; Maya 36.2%, new investor 14.3%.
    // $48M: USD 4.5055, 1,331,707 new shares, $54M post; Maya 37.5%, new investor 11.1%.
    expect(text).toContain('Pre-money  Post-money  Price/share  New shares  Maya (CEO)  Jonas (CTO)  Advisors  Options granted  Cedar Angels  Harbor Capital  New investor  Option pool (unissued)');
    expect(text).toMatch(/ {2}\$24M +\$30M +USD 2\.2527 +2,663,415 +33\.8% +26\.3% +0\.8% +4\.5% +5% +6\.7% +20% +3%/);
    expect(text).toMatch(/ {2}\$36M +\$42M +USD 3\.3791 +1,775,610 +36\.2% +28\.2% +0\.8% +4\.8% +5\.4% +7\.1% +14\.3% +3\.2%/);
    expect(text).toMatch(/ {2}\$48M +\$54M +USD 4\.5055 +1,331,707 +37\.5% +29\.2% +0\.8% +5% +5\.6% +7\.4% +11\.1% +3\.3%/);
  });

  it('aligns every table row to the same width', () => {
    const table = report.lines.filter((l) => l.startsWith('  ')).slice(0, 5);
    expect(table).toHaveLength(5);
    expect(new Set(table.map((l) => l.length)).size).toBe(1);
  });

  it('gives the ownership before the round, the new investor\'s percent at each valuation and the replaced saved round', () => {
    expect(text).toContain('- Before the round: Maya (CEO) 49.5%, Jonas (CTO) 38.5%, Advisors 1.1%, Options granted 6.6%, Option pool (unissued) 4.4%.');
    expect(text).toContain('- New investor: 20% at $24M pre ($30M post), 14.3% at $36M pre ($42M post), 11.1% at $48M pre ($54M post).');
    expect(text).toContain('- A saved priced round (Series A) is replaced by each scenario: ownership before the round is the cap table before any priced round.');
  });

  it('poolPct sizes the pool and a named investor replaces "New investor" in the table and the line', () => {
    const r = roundScenarioReport(sample(), { raise: 6_000_000, preMoneys: [24_000_000], poolPct: 10, investor: 'Acme Ventures' });
    const t = r.lines.join('\n');
    expect(r.lines[0]).toBe('Round scenarios: raising $6M at 1 pre-money valuation (USD; planning model, not legal advice):');
    expect(t).toContain('Acme Ventures  Option pool (unissued)');
    expect(r.lines.find((l) => l.startsWith('  Pre-money'))).not.toContain('New investor');
    expect(t).toMatch(/ {2}\$24M +\$30M +USD 2\.0480 +2,929,617 +30\.7% +23\.9% +0\.7% +4\.1% +4\.5% +6\.1% +20% +10%/);
    expect(t).toContain('- New investor (Acme Ventures): 20% at $24M pre ($30M post).');
    expect(t).toContain('- Option pool target: 10% of post-money fully diluted; the new pool shares are issued pre-money, so existing holders bear the dilution and the new investor\'s ownership is unchanged.');
  });

  it('carries the structured scenarios: preMoney, postMoney, pricePerShare, newShares and holders before/after', () => {
    expect(report.scenarios.map((s) => s.preMoney)).toEqual([24_000_000, 36_000_000, 48_000_000]);
    const at24 = report.scenarios[0]!;
    expect(at24.postMoney).toBe(30_000_000);
    expect(at24.pricePerShare).toBeCloseTo(2.25274725, 8);
    expect(at24.newShares).toBeCloseTo(2_663_414.63, 2);
    const byName = new Map(at24.holders.map((h) => [h.holder, h]));
    expect(byName.get('Maya (CEO)')!.before).toBeCloseTo(49.4505, 4);
    expect(byName.get('Maya (CEO)')!.after).toBeCloseTo(33.7912, 4);
    expect(byName.get('Cedar Angels')!.before).toBe(0);
    expect(byName.get('Cedar Angels')!.after).toBeCloseTo(5, 4);
    expect(byName.get('Option pool (unissued)')!.after).toBeCloseTo(3.0037, 4);
    expect(byName.get('New investor')).toEqual({ holder: 'New investor', before: 0, after: byName.get('New investor')!.after });
    expect(byName.get('New investor')!.after).toBeCloseTo(20, 4);
    expect(at24.holders[at24.holders.length - 1]!.holder).toBe('New investor');
    // Every holder entry is exactly { holder, before, after }.
    for (const h of at24.holders) expect(Object.keys(h).sort()).toEqual(['after', 'before', 'holder']);
  });

  it('without a saved round there is no replacement note; without a pool the pool column is 0%', () => {
    const plain = { ...sample(), capTable: { holders: [{ name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }] } };
    const r = roundScenarioReport(plain, { raise: 1_000_000, preMoneys: [4_000_000] });
    const t = r.lines.join('\n');
    expect(t).not.toContain('A saved priced round');
    expect(t).toContain('- Before the round: Alice 100%.');
    expect(t).toMatch(/ {2}\$4M +\$5M +USD 4\.0000 +250,000 +80% +20% +0%/);
    expect(t).toContain('- New investor: 20% at $4M pre ($5M post).');
    expect(r.scenarios[0]!.holders).toEqual([
      { holder: 'Alice', before: 100, after: 80 },
      { holder: 'Option pool (unissued)', before: 0, after: 0 },
      { holder: 'New investor', before: 0, after: 20 },
    ]);
  });

  it('uses the currency of the workspace and says when the cap table cannot be priced', () => {
    const eur = roundScenarioReport({ ...sample(), company: { name: 'Co', currency: 'EUR' } }, { raise: 6_000_000, preMoneys: [24_000_000] });
    expect(eur.lines[0]).toContain('(EUR; planning model, not legal advice)');
    expect(eur.lines.join('\n')).toContain('€');
    expect(eur.lines.join('\n')).toContain('EUR 2.2527');
    const empty = roundScenarioReport({ ...sample(), capTable: { holders: [] } }, { raise: 6_000_000, preMoneys: [24_000_000] });
    expect(empty.scenarios).toEqual([]);
    expect(empty.lines[0]).toMatch(/^Round scenarios: cannot be computed \(/);
  });

  it('caps the holder columns at 8 and sums the rest into "Others" (all holders stay in the structured scenarios)', () => {
    const holders = Array.from({ length: 10 }, (_, i) => ({ name: `Holder ${i + 1}`, kind: 'founder' as const, shares: 100_000 }));
    // 10 x 100,000 = 1,000,000; raise 1,000,000 at 4,000,000 pre: price 4, 250,000 new shares, total 1,250,000.
    // Each holder 100,000 / 1,250,000 = 8%; new investor 20%; pool 0%; the last two holders are summed: 16%.
    const r = roundScenarioReport({ ...sample(), capTable: { holders } }, { raise: 1_000_000, preMoneys: [4_000_000] });
    const header = r.lines.find((l) => l.startsWith('  Pre-money'))!;
    expect(header).toContain('Holder 1');
    expect(header).toContain('Holder 8');
    expect(header).not.toContain('Holder 9');
    expect(header).toContain('Others');
    expect(header.endsWith('New investor  Option pool (unissued)')).toBe(true);
    expect(r.lines.join('\n')).toMatch(/ {2}\$4M +\$5M +USD 4\.0000 +250,000 +8% +8% +8% +8% +8% +8% +8% +8% +16% +20% +0%/);
    expect(r.lines.join('\n')).toContain('- Before the round: Holder 1 10%, Holder 2 10%, Holder 3 10%, Holder 4 10%, Holder 5 10%, Holder 6 10%, Holder 7 10%, Holder 8 10%, Others 20%.');
    expect(r.scenarios[0]!.holders).toHaveLength(12);
    expect(r.scenarios[0]!.holders.map((h) => h.holder)).toEqual([...holders.map((h) => h.name), 'Option pool (unissued)', 'New investor']);
  });

  it('leaves later rounds out and says so', () => {
    const ws = sample();
    ws.capTable.laterRounds = [{ name: 'Series B', preMoney: 60_000_000, investment: 10_000_000 }];
    const t = roundScenarioReport(ws, { raise: 6_000_000, preMoneys: [24_000_000] }).lines.join('\n');
    expect(t).toContain('- Later rounds are left out: each scenario is the next priced round on the cap table.');
  });
});
