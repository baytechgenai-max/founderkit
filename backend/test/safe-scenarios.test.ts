/**
 * The safe_scenarios tool's schema and the workspace report (2026-12-26, round 38): a read-only tool that shows
 * what one SAFE or convertible note converts to across next-round pre-money valuations, using the existing
 * priced-round model (no save field). The numbers are the hand-checked ones of code/test/safe-scenarios.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { CapTableInput } from '@founderkit/core';
import { safeScenariosReport } from '../src/summaries';
import { emptyWorkspace, sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, safeScenariosSchema } from '../src/tools/schemas';

const NOW = new Date('2026-12-26T12:00:00Z');

const workspace = (capTable: CapTableInput, currency = 'USD'): Workspace => {
  const ws = emptyWorkspace(NOW);
  ws.company.currency = currency;
  ws.capTable = capTable;
  return ws;
};

// 9,000,000 founder shares, a $500,000 post-money SAFE at an $8M cap, a saved $6M round at $24M pre.
const oneSafe: CapTableInput = {
  holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
  safes: [{ id: 's1', investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
  round: { name: 'Series A', investor: 'Lead', preMoney: 24_000_000, investment: 6_000_000 },
};

// 9,000,000 founder shares, a SAFE and a note (both): the selection tests pick each.
const both: CapTableInput = {
  holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
  safes: [{ id: 's1', investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
  notes: [{ id: 'n1', investor: 'Ann', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01', cap: 10_000_000 }],
  round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2026-01-01' },
};

describe('safe_scenarios fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(safeScenariosSchema.safeParse(args).error!.issues[0]);
  const ok = (args: Record<string, unknown>) => safeScenariosSchema.safeParse(args).success;

  it('accepts an empty object (first SAFE, default valuations) and every field', () => {
    expect(ok({})).toBe(true);
    expect(ok({ id: 'safe-1' })).toBe(true);
    expect(ok({ index: 1, preMoneys: [4_000_000, 8_000_000] })).toBe(true);
    expect(ok({ type: 'safe post-money', amount: 500_000, cap: 8_000_000, discountPct: 20 })).toBe(true);
    expect(ok({ type: 'safe pre-money', amount: 250_000, cap: 4_000_000, investment: 2_000_000, closeDate: '2027-01-01' })).toBe(true);
    expect(
      ok({
        type: 'note',
        amount: 200_000,
        cap: 10_000_000,
        discountPct: 15,
        interestRatePct: 8,
        issueDate: '2025-06-01',
        maturityDate: '2027-06-01',
        preMoneys: [5_000_000, 10_000_000, 20_000_000],
        investment: 3_000_000,
        closeDate: '2026-06-01',
      }),
    ).toBe(true);
  });

  it('has no save field: save and other unknown fields are refused naming the valid fields', () => {
    expect(bad({ save: false })).toBe(
      'Unknown field save. Valid fields: id, index, type, amount, cap, discountPct, interestRatePct, issueDate, maturityDate, preMoneys, investment, closeDate.',
    );
    expect(bad({ raise: 1_000_000 })).toBe(
      'Unknown field raise. Valid fields: id, index, type, amount, cap, discountPct, interestRatePct, issueDate, maturityDate, preMoneys, investment, closeDate.',
    );
    expect(bad({ asOf: '2026-12-26' })).toContain('Unknown field asOf.');
  });

  it('refuses bad preMoneys and names the field', () => {
    expect(bad({ preMoneys: [] })).toBe('preMoneys: Pass at least one pre-money valuation.');
    expect(bad({ preMoneys: new Array(11).fill(8_000_000) })).toBe('preMoneys: At most 10 pre-money valuations can be compared at once.');
    expect(bad({ preMoneys: [8_000_000, -1] })).toBe('preMoneys.1: A pre-money valuation must be more than 0');
    expect(bad({ preMoneys: [0] })).toBe('preMoneys.0: A pre-money valuation must be more than 0');
    expect(bad({ preMoneys: [1e16] })).toBe('preMoneys.0: A pre-money valuation must be at most 1e15');
    expect(bad({ preMoneys: '8000000' })).toBe('preMoneys: Invalid input: expected array, received string');
    expect(ok({ preMoneys: new Array(10).fill(8_000_000) })).toBe(true);
    expect(ok({ preMoneys: [0.5] })).toBe(true);
  });

  it('refuses bad instrument fields and names the field', () => {
    expect(bad({ index: -1 })).toBe('index: index must be 0 or more');
    expect(bad({ index: 1.5 })).toBe('index: index must be a whole number');
    expect(bad({ id: '   ' })).toBe('id: id must not be blank');
    expect(bad({ type: 'safe' })).toBe('type: type must be one of: safe post-money, safe pre-money, note');
    expect(bad({ type: 'note', amount: 0 })).toBe('amount: amount must be more than 0');
    expect(bad({ type: 'note', amount: 1000, cap: -1 })).toBe('cap: cap must be 0 or more (0 = uncapped)');
    expect(bad({ type: 'note', amount: 1000, discountPct: 91 })).toBe('discountPct: discountPct cannot be more than 90');
    expect(bad({ type: 'note', amount: 1000, interestRatePct: 101 })).toBe('interestRatePct: interestRatePct cannot be more than 100');
    expect(bad({ amount: 1000, cap: 8_000_000 })).toBe('amount: amount needs type: give the hypothetical instrument type ("safe post-money", "safe pre-money" or "note").');
    expect(bad({ cap: 8_000_000 })).toBe('cap: cap needs type: give the hypothetical instrument type ("safe post-money", "safe pre-money" or "note").');
  });

  it('refuses conflicting or incomplete combinations', () => {
    expect(bad({ type: 'note', amount: 1000, cap: 8_000_000, investment: 0 })).toBe('investment: investment must be more than 0');
    expect(bad({ type: 'note', cap: 8_000_000 })).toBe('amount: amount is required with type (the SAFE purchase amount or the note principal).');
    expect(bad({ type: 'note', amount: 1000, id: 'n1' })).toBe('type: Give either a saved SAFE or note (id or index) or a hypothetical (type, amount, ...), not both.');
    expect(bad({ type: 'note', amount: 1000, index: 0 })).toBe('type: Give either a saved SAFE or note (id or index) or a hypothetical (type, amount, ...), not both.');
    expect(bad({ id: 's1', index: 0 })).toBe('index: Give id or index, not both.');
    expect(bad({ type: 'safe post-money', amount: 1000, cap: 8_000_000, interestRatePct: 8 })).toBe('interestRatePct: interestRatePct only applies to a note (type "note").');
    expect(bad({ type: 'note', amount: 1000, cap: 8_000_000, issueDate: '2025-06-01', maturityDate: '2025-01-01' })).toBe('maturityDate: maturityDate (2025-01-01) is before issueDate (2025-06-01).');
    expect(bad({ closeDate: '2026-2-1' })).toBe('closeDate: Use YYYY-MM-DD');
    expect(bad({ type: 'note', amount: 1000, cap: 8_000_000, issueDate: '2026-02-30' })).toBe('issueDate: Not a calendar date');
    expect(bad({ type: 'note', amount: 1000, cap: 8_000_000, maturityDate: '2200-01-01' })).toBe('maturityDate: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
  });

  it('keeps the descriptions in the JSON schema the model sees and requires nothing', () => {
    const std = safeScenariosSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required ?? []).toEqual([]);
    expect(Object.keys(json.properties).sort()).toEqual(
      ['amount', 'cap', 'closeDate', 'discountPct', 'id', 'index', 'interestRatePct', 'investment', 'issueDate', 'maturityDate', 'preMoneys', 'type'].sort(),
    );
    expect(json.properties.preMoneys.type).toBe('array');
    expect(json.properties.type.enum).toEqual(['safe post-money', 'safe pre-money', 'note']);
    expect(json.properties.investment.description).toContain("next round's new money");
  });
});

describe('safe_scenarios report on the bundled sample', () => {
  it('models the first SAFE (Cedar Angels) at 0.5x, 0.75x, 1x, 1.5x and 2x its $8M cap and changes nothing', () => {
    const ws = sampleWorkspace(NOW);
    const before = JSON.stringify(ws);
    const report = safeScenariosReport(ws, {});
    expect(report.instrument).toMatchObject({ source: 'saved', kind: 'safe', type: 'safe post-money', id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, cap: 8_000_000, discountPct: null });
    expect(report.scenarios.map((s) => s.preMoney)).toEqual([4_000_000, 6_000_000, 8_000_000, 12_000_000, 16_000_000]);
    expect(report.scenarios.map((s) => s.binding)).toEqual(['round', 'round', 'round', 'cap', 'cap']);
    const text = report.lines.join('\n');
    expect(text.split('\n')[0]).toBe('SAFE scenarios: Cedar Angels — post-money SAFE, $500K at a cap of $8M (USD; planning model, not legal advice):');
    expect(text).toContain('  Pre-money  Price/share  Conversion price     Shares  Ownership  Binding');
    expect(text).toMatch(/ {2}\$4M +USD 0\.1437 +USD 0\.1437 +3,480,000 +5% +round/);
    expect(text).toMatch(/ {2}\$12M +USD 0\.9527 +USD 0\.7203 +694,135 +3\.7% +cap/);
    expect(text).toContain("- Each valuation replaces the saved priced round's pre-money: the same $6M investment, its option pool terms apply.");
    expect(text).toContain('- Binding: cap = the valuation cap set the conversion price; discount = the discount gave the lower price; round = the round price was below both, so the instrument converts at the round price.');
    // Text and structuredContent agree.
    for (const s of report.scenarios) expect(text).toContain(`$${s.preMoney / 1_000_000}M`);
    expect(JSON.stringify(ws)).toBe(before);
  });

  it('picks the second SAFE by index: Harbor Capital, where the 20% discount binds at $6M and $12M', () => {
    const ws = sampleWorkspace(NOW);
    const report = safeScenariosReport(ws, { index: 1, preMoneys: [6_000_000, 12_000_000, 24_000_000] });
    expect(report.instrument).toMatchObject({ id: 'safe-2', investor: 'Harbor Capital', cap: 12_000_000, discountPct: 20 });
    expect(report.scenarios.map((s) => s.binding)).toEqual(['discount', 'discount', 'cap']);
    const text = report.lines.join('\n');
    expect(text.split('\n')[0]).toBe('SAFE scenarios: Harbor Capital — post-money SAFE, $1M at a cap of $12M, 20% discount (USD; planning model, not legal advice):');
    expect(text).toMatch(/ {2}\$6M +USD 0\.3506 +USD 0\.2805 +3,565,574 +10\.4% +discount/);
    expect(text).toMatch(/ {2}\$24M +USD 2\.0480 +USD 1\.1264 +887,805 +6\.1% +cap/);
  });
});

describe('safe_scenarios report: selection, hypotheticals and notes', () => {
  it('selects a SAFE or a note by index or id, and defaults to the first SAFE', () => {
    const ws = workspace(both);
    const def = safeScenariosReport(ws, {});
    expect(def.instrument).toMatchObject({ kind: 'safe', id: 's1' });
    const note = safeScenariosReport(ws, { index: 1, preMoneys: [10_000_000] });
    expect(note.instrument).toMatchObject({ kind: 'note', id: 'n1', investor: 'Ann', interestRatePct: 10, issueDate: '2025-01-01', closeDate: '2026-01-01', interest: 50_000, convertingAmount: 550_000 });
    expect(note.lines[0]).toBe('SAFE scenarios: Ann — convertible note, $500K at 10% interest at a cap of $10M (USD; planning model, not legal advice):');
    expect(note.lines.join('\n')).toContain('- Interest: $500K at 10% simple from 2025-01-01 to 2026-01-01 is $50K (365 days); $550K converts.');
    const byId = safeScenariosReport(ws, { id: 'n1', preMoneys: [10_000_000] });
    expect(byId.instrument).toEqual(note.instrument);
    expect(byId.scenarios).toEqual(note.scenarios);
    const safe = safeScenariosReport(ws, { id: 's1', preMoneys: [10_000_000] });
    expect(safe.instrument).toMatchObject({ kind: 'safe', id: 's1' });
  });

  it('models a hypothetical note with interest to closeDate alongside saved instruments', () => {
    const ws = workspace(both);
    const report = safeScenariosReport(ws, {
      hypothetical: { type: 'note', amount: 200_000, cap: 10_000_000, interestRatePct: 8, issueDate: '2025-06-01' },
      closeDate: '2026-06-01',
      preMoneys: [10_000_000],
    });
    expect(report.instrument).toMatchObject({ source: 'hypothetical', kind: 'note', id: null, investor: 'Hypothetical note', interest: 16_000, convertingAmount: 216_000, closeDate: '2026-06-01' });
    expect(report.scenarios).toHaveLength(1);
    const text = report.lines.join('\n');
    expect(text).toContain('SAFE scenarios: Hypothetical note — convertible note, $200K at 8% interest at a cap of $10M');
    expect(text).toContain('- The hypothetical note is added alongside any saved SAFEs and notes; nothing is saved.');
    expect(text).toContain('- Interest: $200K at 8% simple from 2025-06-01 to 2026-06-01 is $16K (365 days); $216K converts.');
  });

  it('uses an explicit investment: a plain round with no pool top-up', () => {
    const ws = workspace(oneSafe);
    const report = safeScenariosReport(ws, { preMoneys: [8_000_000], investment: 10_000_000 });
    // $8M pre, $10M in: C = 9M + C/16 = 9.6M; price 0.833333; new shares 12M; total after 21.6M; Cedar 600K = 2.7778%.
    expect(report.scenarios[0]!.conversionPrice).toBeCloseTo(8_000_000 / 9_600_000, 8);
    expect(report.scenarios[0]!.shares).toBeCloseTo(600_000, 2);
    expect(report.scenarios[0]!.ownershipPct).toBeCloseTo((600_000 / 21_600_000) * 100, 4);
    expect(report.lines.join('\n')).toContain('- Each valuation is a priced round on the saved cap table with $10M of new money and no option pool top-up (the saved round is replaced).');
  });

  it('warns when a note matured before the round closes', () => {
    const ws = workspace({
      holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
      notes: [{ id: 'n1', investor: 'Ann', principal: 500_000, issueDate: '2025-01-01', maturityDate: '2025-12-01', cap: 10_000_000 }],
      round: { preMoney: 20_000_000, investment: 2_000_000, closeDate: '2026-01-01' },
    });
    const report = safeScenariosReport(ws, { preMoneys: [20_000_000] });
    expect(report.notes.some((n) => n.includes('maturity date (2025-12-01) is before the round closes (2026-01-01)'))).toBe(true);
  });

  it('uses the company currency in the heading and notes', () => {
    const ws = workspace(both, 'EUR');
    const report = safeScenariosReport(ws, { index: 1, preMoneys: [10_000_000] });
    expect(report.lines[0]).toContain('(EUR; planning model, not legal advice):');
    expect(report.notes.some((n) => n.includes('€500K at 10% simple'))).toBe(true);
  });
});

describe('safe_scenarios report: empty and bad inputs', () => {
  it('says the cap table is empty or has no SAFE or note, without throwing', () => {
    const empty = safeScenariosReport(emptyWorkspace(NOW), {});
    expect(empty.instrument).toBeNull();
    expect(empty.scenarios).toEqual([]);
    expect(empty.lines).toEqual(['The cap table is empty: no holders, SAFEs or notes. Add holders and a SAFE or note in cap_table_modeler first, or pass a hypothetical (type, amount, cap).']);
    expect(empty.notes).toEqual(empty.lines);

    const holdersOnly = safeScenariosReport(workspace({ holders: [{ name: 'Maya', kind: 'founder', shares: 1_000_000 }] }), {});
    expect(holdersOnly.instrument).toBeNull();
    expect(holdersOnly.lines[0]).toContain('No SAFE or convertible note on the saved cap table.');
  });

  it('throws a clear error for a bad selection, bad preMoneys or an uncapped instrument with no preMoneys', () => {
    const ws = workspace(oneSafe);
    expect(() => safeScenariosReport(ws, { id: 'missing' })).toThrow('No SAFE or note with id "missing" on the saved cap table.');
    expect(() => safeScenariosReport(ws, { index: 3 })).toThrow('index 3 is out of range: the saved cap table has 1 SAFE and 0 notes (index 0 to 0).');
    expect(() => safeScenariosReport(ws, { preMoneys: [] })).toThrow('Pass at least one pre-money valuation (1 to 10 positive numbers).');
    const uncapped = workspace({
      holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
      safes: [{ id: 'u1', investor: 'Uncapped', amount: 500_000, kind: 'post-money' }],
      round: { preMoney: 10_000_000, investment: 2_000_000 },
    });
    expect(() => safeScenariosReport(uncapped, {})).toThrow('Pass preMoneys: this SAFE has no valuation cap');
  });
});
