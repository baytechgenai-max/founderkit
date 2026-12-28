/**
 * The view's side of optimistic concurrency and compact replies (`ui/sync.ts`).
 * The server side is covered by `backend/test/server.e2e.test.ts`; these pin the merge
 * and bookkeeping rules main.ts relies on.
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import {
  absorbRevisions,
  changedSections,
  clearField,
  fieldBases,
  guardedSection,
  isSelfChecked,
  mergeDelta,
  newRowId,
  rowChanges,
  SectionEpochs,
  touchedSections,
  withSyncArgs,
} from '../src/ui/sync';
import type { Workspace } from '../src/ui/types';

const ws = (): Workspace => ({ ...(structuredClone(sample) as unknown as Workspace), isSample: true });
const revs = { company: 'c1', runway: 'r1', capTable: 'k1', metrics: 'm1', pipeline: 'p1' };

describe('request arguments', () => {
  it('asks the view save tools for a compact reply and adds the latest revision of the guarded section', () => {
    expect(withSyncArgs('fk_save_section', { section: 'runway', data: { cash: 1 } }, revs)).toEqual({
      section: 'runway',
      data: { cash: 1 },
      delta: true,
      expectedRevision: 'r1',
    });
    expect(withSyncArgs('fk_save_investor', { id: 'a', name: 'A', stage: 'meeting' }, revs)).toMatchObject({ delta: true, expectedRevision: 'p1' });
    // Import replaces or appends server-side, so it needs no revision; it still asks for a compact reply.
    expect(withSyncArgs('fk_import_holders', { csv: 'x', mode: 'append' }, revs)).toEqual({ csv: 'x', mode: 'append', delta: true });
  });

  it("keeps a caller's own revision (Keep), and sends none when the server gave none", () => {
    expect(withSyncArgs('fk_save_section', { section: 'runway', data: {}, expectedRevision: 'from-whatif' }, revs).expectedRevision).toBe('from-whatif');
    expect(withSyncArgs('fk_save_section', { section: 'runway', data: {} }, undefined)).not.toHaveProperty('expectedRevision');
  });

  it("keeps a caller's own delta: false (what-if Keep needs the whole saved workspace) and still adds the revision", () => {
    // A what-if draft can be a blank example company (starter_scenarios) or lack the sample's numbers: merging
    // a compact reply's one section into it would blank the other views, so Keep asks for the whole workspace.
    expect(withSyncArgs('fk_save_section', { section: 'capTable', data: { holders: [] }, delta: false }, revs)).toEqual({
      section: 'capTable',
      data: { holders: [] },
      delta: false,
      expectedRevision: 'k1',
    });
  });

  it('leaves every other tool untouched', () => {
    const args = { view: 'runway' };
    expect(withSyncArgs('fk_get_state', args, revs)).toBe(args);
    expect(withSyncArgs('reset_workspace', { mode: 'empty' }, revs)).toEqual({ mode: 'empty' });
  });

  it('names the section whose revision guards a call', () => {
    expect(guardedSection('fk_save_section', { section: 'capTable' })).toBe('capTable');
    expect(guardedSection('fk_save_section', { section: 'nope' })).toBeUndefined();
    expect(guardedSection('fk_save_investor', {})).toBe('pipeline');
    expect(guardedSection('fk_import_holders', {})).toBeUndefined();
    // An OCF import replaces the cap table, so it carries the cap table's revision.
    expect(guardedSection('fk_import_holders', { ocf: { files: [] } })).toBe('capTable');
    expect(guardedSection('fk_import_holders', { capTableCsv: 'type,shares\n' })).toBe('capTable');
    expect(withSyncArgs('fk_import_holders', { ocf: { files: [] } }, revs)).toEqual({ ocf: { files: [] }, delta: true, expectedRevision: revs.capTable });
  });
});

describe('merging a compact reply', () => {
  it('replaces whole sections and leaves the rest and the input alone', () => {
    const before = ws();
    const runway = { ...before.runway, cash: 1, hires: [] };
    const after = mergeDelta(before, { isSample: false, sections: { runway } });
    expect(after.runway).toBe(runway);
    expect(after.isSample).toBe(false);
    expect(after.capTable).toBe(before.capTable);
    expect(before.isSample).toBe(true);
    expect(before.runway.cash).not.toBe(1);
  });

  it('an adopting save (sample semantics, option C) flips isSample and renames without a reload', () => {
    // The server adopts the sample on the first view save and sends the company section along.
    const before = ws();
    const known = { company: 'c1', runway: 'r1', capTable: 'k1', metrics: 'm1', pipeline: 'p1' };
    const reply = { company: 'c2', runway: 'r2', capTable: 'k1', metrics: 'm1', pipeline: 'p1' };
    const delta = {
      isSample: false,
      sections: { runway: { ...before.runway, cash: 2_000_000 }, company: { ...before.company, name: 'My company' } },
    };
    const after = mergeDelta(before, delta);
    expect(after.isSample).toBe(false);
    expect(after.company.name).toBe('My company');
    expect(after.capTable).toBe(before.capTable);
    expect(before.isSample).toBe(true);
    // The renamed company is a touched section, not a change made elsewhere: nothing to reload.
    expect(absorbRevisions(known, reply, touchedSections(delta))).toEqual({ revisions: reply, stale: [] });
  });

  it('shallow-merges patches (the pipeline target) and keeps the investors', () => {
    const before = ws();
    const after = mergeDelta(before, { patches: { pipeline: { target: 9 } } });
    expect(after.pipeline.target).toBe(9);
    expect(after.pipeline.roundName).toBe(before.pipeline.roundName);
    expect(after.pipeline.investors).toBe(before.pipeline.investors);
    expect(mergeDelta(before, { patches: { pipeline: { target: null } } }).pipeline.target).toBeNull();
  });

  it('upserts investors by id', () => {
    const before = ws();
    const first = before.pipeline.investors[0]!;
    const after = mergeDelta(before, {
      investors: [
        { ...first, stage: 'committed' },
        { id: 'new-1', name: 'New', stage: 'target' },
      ],
    });
    expect(after.pipeline.investors).toHaveLength(before.pipeline.investors.length + 1);
    expect(after.pipeline.investors[0]).toMatchObject({ id: first.id, stage: 'committed' });
    expect(before.pipeline.investors[0]!.stage).toBe(first.stage);
  });

  it('ignores keys that are not sections', () => {
    const before = ws();
    const after = mergeDelta(before, { sections: { evil: { x: 1 } } as never, patches: { updatedAt: {} } as never });
    expect(after).toEqual(before);
  });

  it('reports which sections a reply carries data for', () => {
    expect(touchedSections({ sections: { runway: ws().runway } })).toEqual(['runway']);
    expect(touchedSections({ sections: {}, patches: { pipeline: {} } })).toEqual(['pipeline']);
    expect(touchedSections({ sections: {}, investors: [{ id: 'a', name: 'A', stage: 'target' }] })).toEqual(['pipeline']);
    expect(touchedSections({})).toEqual([]);
  });
});

describe('revision bookkeeping', () => {
  it('takes the reply revision only for touched sections, and flags others that moved as stale', () => {
    const reply = { ...revs, runway: 'r2', capTable: 'k9' };
    const { revisions, stale } = absorbRevisions(revs, reply, ['runway']);
    expect(revisions).toEqual({ ...revs, runway: 'r2' });
    // capTable keeps k1 until the reload lands, so a save already queued for it is refused, not applied.
    expect(stale).toEqual(['capTable']);
  });

  it('is a no-op against an older server without revisions', () => {
    expect(absorbRevisions(revs, undefined, ['runway'])).toEqual({ revisions: revs, stale: [] });
    expect(absorbRevisions(undefined, revs, ['runway'])).toEqual({ revisions: { runway: 'r1' }, stale: [] });
    expect(changedSections(undefined, revs)).toEqual([]);
  });

  it('lists the sections a whole-workspace result replaced', () => {
    expect(changedSections(revs, { ...revs, metrics: 'm2', pipeline: 'p2' })).toEqual(['metrics', 'pipeline']);
    expect(changedSections(revs, revs)).toEqual([]);
  });

  it('epochs move only for the sections that were replaced', () => {
    const e = new SectionEpochs();
    const runwayAtEdit = e.get('runway');
    const capAtEdit = e.get('capTable');
    e.bump(changedSections(revs, { ...revs, runway: 'r2' }));
    expect(e.get('runway')).not.toBe(runwayAtEdit); // a queued runway edit is dropped
    expect(e.get('capTable')).toBe(capAtEdit); // a queued cap table edit still goes out
  });
});

describe('row-level saves', () => {
  const holders = [
    { id: 'h-ada', name: 'Ada', kind: 'founder', shares: 6 },
    { id: 'h-grace', name: 'Grace', kind: 'founder', shares: 4 },
    { id: 'h-linus', name: 'Linus', kind: 'employee', shares: 1 },
  ];

  it('sends only the changed row, with the row it was based on', () => {
    const after = holders.map((h) => (h.id === 'h-grace' ? { ...h, shares: 5 } : h));
    expect(rowChanges('holders', holders, after)).toEqual([
      { op: 'update', list: 'holders', id: 'h-grace', base: holders[1], row: { ...holders[1], shares: 5 } },
    ]);
  });

  it('expresses an add as an insert at its position and a removal as a delete with its base', () => {
    const added = { id: 'h-new', name: 'New shareholder', kind: 'other', shares: 0 };
    expect(rowChanges('holders', holders, [...holders, added])).toEqual([{ op: 'insert', list: 'holders', row: added, at: 3 }]);
    expect(rowChanges('holders', holders, [holders[0]!, holders[2]!])).toEqual([{ op: 'delete', list: 'holders', id: 'h-grace', base: holders[1] }]);
    // Undo puts the removed row back where it was.
    expect(rowChanges('holders', [holders[0]!, holders[2]!], holders)).toEqual([{ op: 'insert', list: 'holders', row: holders[1], at: 1 }]);
  });

  it('sees no change in key order or undefined keys', () => {
    const reordered = holders.map((h) => ({ shares: h.shares, kind: h.kind, name: h.name, id: h.id, note: undefined }));
    expect(rowChanges('holders', holders, reordered)).toEqual([]);
  });

  it('falls back to a whole-list save when rows have no ids or share one', () => {
    expect(rowChanges('hires', [{ month: 1, monthlyCost: 1 }], [{ month: 1, monthlyCost: 2 }])).toBeNull();
    expect(rowChanges('hires', [], [{ id: 'a', month: 1 }, { id: 'a', month: 2 }])).toBeNull();
    expect(rowChanges('hires', [{ id: 'a', month: 1 }], [{ month: 2 }])).toBeNull();
  });

  it('gives new rows unique ids within the server limit', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newRowId('oneOffs')));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^cost-[\w]{6,}$/);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(60);
  });

  it('knows which saves check their own rows, and sends those without a revision when their copy was replaced', () => {
    const rows = [{ op: 'delete', list: 'holders', id: 'h-ada', base: holders[0] }];
    expect(isSelfChecked('fk_save_section', { section: 'capTable', rows })).toBe(true);
    // A field or a whole list needs the section to be unchanged: never sent on a replaced copy.
    expect(isSelfChecked('fk_save_section', { section: 'capTable', rows, data: { optionsGranted: 1 } })).toBe(false);
    expect(isSelfChecked('fk_save_section', { section: 'capTable', data: { holders } })).toBe(false);
    expect(isSelfChecked('fk_save_investor', { id: 'a', name: 'A', stage: 'meeting', base: { id: 'a' } })).toBe(true);
    expect(isSelfChecked('fk_save_investor', { name: 'A', base: null })).toBe(true);
    expect(isSelfChecked('fk_save_investor', { id: 'a', name: 'A', stage: 'meeting' })).toBe(false);
    const args = { section: 'capTable', rows };
    expect(withSyncArgs('fk_save_section', args, revs)).toMatchObject({ expectedRevision: 'k1', delta: true });
    expect(withSyncArgs('fk_save_section', args, revs, { unverified: true })).not.toHaveProperty('expectedRevision');
    expect(withSyncArgs('fk_save_section', { ...args, expectedRevision: 'x' }, revs, { unverified: true })).not.toHaveProperty('expectedRevision');
  });

  it('a merged reply replaces the whole section, so the view shows the rows saved elsewhere', () => {
    const before = ws();
    const elsewhere = { ...before.capTable, holders: [...before.capTable.holders, { id: 'h-x', name: 'Saved elsewhere', shares: 1 }] };
    const after = mergeDelta(before, { sections: { capTable: elsewhere } });
    expect(after.capTable.holders.map((h) => h.name)).toContain('Saved elsewhere');
    expect(touchedSections({ sections: { capTable: elsewhere } })).toEqual(['capTable']);
  });
});

describe('field-level saves', () => {
  it('records the value each edited field had before the edit, as a copy, with null for not set', () => {
    const before = ws();
    const round = { preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 };
    before.capTable.round = round;
    const base = fieldBases(before.capTable, { round: true, optionsGranted: 1 });
    expect(base).toEqual({ round, optionsGranted: before.capTable.optionsGranted ?? null });
    // A copy: editing the view's round afterwards does not move the base.
    round.preMoney = 1;
    expect((base.round as { preMoney: number }).preMoney).toBe(8_000_000);
    expect(fieldBases({ target: null }, { target: 5 })).toEqual({ target: null });
    expect(fieldBases({}, { churnedMrr: 5 })).toEqual({ churnedMrr: null });
  });

  it('checks its own fields only when base names every field it saves', () => {
    expect(isSelfChecked('fk_save_section', { section: 'runway', data: { cash: 1 }, base: { cash: 0 } })).toBe(true);
    expect(isSelfChecked('fk_save_section', { section: 'pipeline', data: { target: 5 }, base: { target: null } })).toBe(true);
    // A field without a base (an older caller, a registered action, what-if Keep) needs the section unchanged.
    expect(isSelfChecked('fk_save_section', { section: 'runway', data: { cash: 1, monthlyOpex: 2 }, base: { cash: 0 } })).toBe(false);
    expect(isSelfChecked('fk_save_section', { section: 'runway', data: { cash: 1 } })).toBe(false);
    // Rows and covered fields together are self-checked; an empty save is not.
    const rows = [{ op: 'delete', list: 'hires', id: 'h', base: { id: 'h' } }];
    expect(isSelfChecked('fk_save_section', { section: 'runway', rows, data: { cash: 1 }, base: { cash: 0 } })).toBe(true);
    expect(isSelfChecked('fk_save_section', { section: 'runway', data: {}, base: {} })).toBe(false);
  });

  it('sends a field save made on a replaced copy without the revision, base included', () => {
    const args = { section: 'runway', data: { cash: 1 }, base: { cash: 0 } };
    expect(withSyncArgs('fk_save_section', args, revs)).toEqual({ ...args, delta: true, expectedRevision: 'r1' });
    expect(withSyncArgs('fk_save_section', args, revs, { unverified: true })).toEqual({ ...args, delta: true });
  });

  it('a merged field save replaces the whole section, so a hire added elsewhere shows next to the new cash', () => {
    const before = ws();
    const elsewhere = { ...before.runway, cash: 42, hires: [...(before.runway.hires ?? []), { id: 'hire-x', month: 3, title: 'Saved elsewhere', monthlyCost: 1 }] };
    const after = mergeDelta(before, { sections: { runway: elsewhere } });
    expect(after.runway.cash).toBe(42);
    expect(after.runway.hires!.map((h) => h.title)).toContain('Saved elsewhere');
    expect(absorbRevisions(revs, { ...revs, runway: 'r9' }, touchedSections({ sections: { runway: elsewhere } }))).toEqual({
      revisions: { ...revs, runway: 'r9' },
      stale: [],
    });
  });
});

// Round 3: emptying an optional metric field clears it back to "not entered".
describe('clearing a field', () => {
  it('removes the value from the view copy and returns a field save of null with its base', () => {
    const m: Record<string, unknown> = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0 };
    expect(clearField(m, 'churnedMrr')).toEqual({ data: { churnedMrr: null }, base: { churnedMrr: 0 } });
    expect(m).toEqual({ mrr: 30_000, newMrr: 3_000 });
    expect(isSelfChecked('fk_save_section', { section: 'metrics', data: { churnedMrr: null }, base: { churnedMrr: 0 } })).toBe(true);
  });

  it('sends nothing when the field was already blank', () => {
    const m: Record<string, unknown> = { mrr: 30_000, churnedMrr: null };
    expect(clearField(m, 'churnedMrr')).toBeNull();
    expect(clearField(m, 'newMrr')).toBeNull();
    expect(m).toEqual({ mrr: 30_000, churnedMrr: null });
  });

  it('takes the server reply without the cleared key as the new section', () => {
    const before = ws();
    before.metrics = { mrr: 30_000, newMrr: 3_000 };
    const next = mergeDelta(before, { sections: { metrics: { mrr: 30_000 } } } as never);
    expect(next.metrics).toEqual({ mrr: 30_000 });
  });
});
