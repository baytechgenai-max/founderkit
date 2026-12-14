/**
 * Row ids and row-level merges in the store.
 *
 * Two windows editing different rows of one list (holders, SAFEs, hires, raises,
 * one-off costs, investors) used to be refused as a section conflict; they now merge.
 * The same row edited in both is still refused, and a refusal writes nothing.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FieldConflict, RowChangeError, RowConflict, applyRowChanges, checkFieldBases, checkInvestorBase, coversFields, type RowChange } from '../src/rows';
import { RevisionConflict, Store, canonicalField, emptyWorkspace, repairWorkspace, sampleWorkspace, sectionRevisions, withRowIds, type Workspace } from '../src/store';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'fk-rows-'));

/** A workspace file as an older FounderKit (or a hand edit) wrote it: list rows without ids. */
function legacyFile(): Record<string, unknown> {
  return {
    version: 1,
    isSample: false,
    company: { name: 'Acme', currency: 'USD' },
    runway: {
      cash: 1_000_000,
      hires: [
        { month: 2, title: 'Engineer', monthlyCost: 15_000 },
        { month: 2, title: 'Engineer', monthlyCost: 15_000 }, // identical rows still get distinct ids
      ],
      raises: [{ month: 6, amount: 2_000_000, label: 'Seed' }],
      oneOffs: [{ month: 1, amount: 5_000, label: 'Legal' }],
    },
    capTable: {
      holders: [
        { name: 'Ada', kind: 'founder', shares: 6_000_000 },
        { id: 'dup', name: 'Grace', kind: 'founder', shares: 4_000_000 },
        { id: 'dup', name: 'Linus', kind: 'employee', shares: 100_000 }, // a copy-pasted row
      ],
      safes: [{ investor: 'Angel', amount: 250_000, cap: 8_000_000 }],
    },
    metrics: { mrr: 10_000 },
    pipeline: { target: null, investors: [{ name: 'Priya', stage: 'meeting' }] },
  };
}

const allRows = (ws: Workspace): Array<{ id?: string }> => [
  ...ws.capTable.holders,
  ...(ws.capTable.safes ?? []),
  ...(ws.runway.hires ?? []),
  ...(ws.runway.raises ?? []),
  ...(ws.runway.oneOffs ?? []),
  ...ws.pipeline.investors,
];

async function storeWith(file: Record<string, unknown>): Promise<Store> {
  const store = new Store(tmp());
  writeFileSync(store.file, JSON.stringify(file));
  return store;
}

async function seeded(): Promise<{ store: Store; ws: Workspace }> {
  const store = new Store(tmp());
  const ws = await store.update((w) => {
    Object.assign(w, emptyWorkspace());
    w.capTable.holders = [
      { id: 'h-ada', name: 'Ada', kind: 'founder', shares: 6_000_000 },
      { id: 'h-grace', name: 'Grace', kind: 'founder', shares: 4_000_000 },
      { id: 'h-linus', name: 'Linus', kind: 'employee', shares: 100_000 },
    ];
    w.runway.hires = [{ id: 'hire-1', month: 2, title: 'Engineer', monthlyCost: 15_000 }];
  });
  return { store, ws };
}

type Row = Record<string, unknown>;
const row = (rows: readonly object[] | undefined, id: string): Row => structuredClone((rows ?? []).find((r) => (r as Row).id === id)! as Row);

/** One view's row-level save, the way fk_save_section runs it. */
function rowSave(store: Store, section: 'capTable' | 'runway', expected: string, changes: RowChange[]): Promise<Workspace> {
  return store.update((w, { stale }) => applyRowChanges(w, section, changes, { checkBases: stale.includes(section) }), {
    expect: { [section]: expected },
    merge: true,
  });
}

describe('row ids (migration in the repair path)', () => {
  it('gives every row of an older file an id that is unique and the same on every load', async () => {
    const store = await storeWith(legacyFile());
    const first = await store.load();
    const second = await store.load();
    const ids = allRows(first).map((r) => r.id);
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
    expect(new Set(first.capTable.holders.map((h) => h.id)).size).toBe(3);
    expect(new Set(first.runway.hires!.map((h) => h.id)).size).toBe(2);
    expect(allRows(second).map((r) => r.id)).toEqual(ids);
    // The first copy of a duplicated id keeps it.
    expect(first.capTable.holders[1]!.id).toBe('dup');
    expect(first.capTable.holders[2]!.id).not.toBe('dup');
    // Revisions do not move between loads, so a save based on either load is not refused.
    expect(sectionRevisions(second)).toEqual(sectionRevisions(first));
  });

  it('writes the same ids to the file on the next save', async () => {
    const store = await storeWith(legacyFile());
    const loaded = await store.load();
    await store.update((w) => void (w.metrics.mrr = 11_000));
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8')) as Workspace;
    expect(allRows(onDisk).map((r) => r.id)).toEqual(allRows(loaded).map((r) => r.id));
  });

  it('regression: an investor without an id no longer gets a new random id, and so a new revision, on every load', async () => {
    // Before row ids, repairInvestor drew `newId('inv')` on each load: the pipeline revision
    // differed between two loads of an unchanged file, so every view save of the pipeline
    // was refused as "changed somewhere else" until some other tool rewrote the file.
    const store = await storeWith(legacyFile());
    const a = await store.load();
    const b = await store.load();
    expect(b.pipeline.investors[0]!.id).toBe(a.pipeline.investors[0]!.id);
    expect(sectionRevisions(b).pipeline).toBe(sectionRevisions(a).pipeline);
    const ws = await store.update((w) => void (w.pipeline.investors[0]!.stage = 'diligence'), {
      expect: { pipeline: sectionRevisions(a).pipeline },
    });
    expect(ws.pipeline.investors[0]!.stage).toBe('diligence');
  });

  it('fills in ids for rows a tool adds without one, before they are written', async () => {
    const store = new Store(tmp());
    const ws = await store.update((w) => {
      w.runway.hires = [{ month: 1, monthlyCost: 1 }, { month: 2, monthlyCost: 2 }];
      w.capTable.holders = [{ name: 'New', shares: 1 }];
    });
    expect(ws.runway.hires!.every((h) => h.id)).toBe(true);
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8')) as Workspace;
    expect(onDisk.runway.hires!.map((h) => h.id)).toEqual(ws.runway.hires!.map((h) => h.id));
    expect(onDisk.capTable.holders[0]!.id).toBe(ws.capTable.holders[0]!.id);
  });

  it('keeps valid ids, replaces empty, overlong and duplicate ones, and is idempotent', () => {
    const rows = [{ id: 'a' }, { id: '' }, { id: 'x'.repeat(61) }, { id: 'a' }, {}];
    const out = withRowIds(rows, 'holders');
    expect(out[0]!.id).toBe('a');
    expect(new Set(out.map((r) => r.id)).size).toBe(5);
    expect(out.every((r) => typeof r.id === 'string' && r.id.length <= 60)).toBe(true);
    expect(withRowIds(out, 'holders')).toEqual(out);
    // The sample company ships with ids on every row.
    expect(allRows(sampleWorkspace()).every((r) => r.id)).toBe(true);
    // repairWorkspace keeps the ids it is given.
    const repaired = repairWorkspace(sampleWorkspace());
    expect(allRows(repaired).map((r) => r.id)).toEqual(allRows(sampleWorkspace()).map((r) => r.id));
  });
});

describe('row-level merge', () => {
  it('merges two windows editing different rows of the same list', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).capTable;
    const ada = row(ws.capTable.holders, 'h-ada');
    const grace = row(ws.capTable.holders, 'h-grace');
    await rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-ada', base: ada, row: { ...ada, shares: 6_500_000 } }]);
    // The second window still holds the first revision: stale, but a different row.
    const merged = await rowSave(store, 'capTable', rev, [
      { op: 'update', list: 'holders', id: 'h-grace', base: grace, row: { ...grace, name: 'Grace H.' } },
    ]);
    expect(merged.capTable.holders.map((h) => [h.name, h.shares])).toEqual([
      ['Ada', 6_500_000],
      ['Grace H.', 4_000_000],
      ['Linus', 100_000],
    ]);
  });

  it('refuses a real same-row conflict and writes nothing', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).capTable;
    const ada = row(ws.capTable.holders, 'h-ada');
    await rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-ada', base: ada, row: { ...ada, shares: 1 } }]);
    const before = readFileSync(store.file, 'utf8');
    const err = await rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-ada', base: ada, row: { ...ada, shares: 2 } }]).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RowConflict);
    expect(err).toMatchObject({ section: 'capTable', list: 'holders', id: 'h-ada', reason: 'changed' });
    expect((err as Error).message).toContain('The shareholder "Ada" was changed somewhere else');
    expect(readFileSync(store.file, 'utf8')).toBe(before);
    // Several changes are all or nothing: a conflict in the second keeps the first out too.
    const grace = row(ws.capTable.holders, 'h-grace');
    await expect(
      rowSave(store, 'capTable', rev, [
        { op: 'update', list: 'holders', id: 'h-grace', base: grace, row: { ...grace, shares: 3 } },
        { op: 'delete', list: 'holders', id: 'h-ada', base: ada },
      ]),
    ).rejects.toBeInstanceOf(RowConflict);
    expect(readFileSync(store.file, 'utf8')).toBe(before);
  });

  it('refuses an edit of a row removed elsewhere; a delete of a row already removed is fine', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).capTable;
    const linus = row(ws.capTable.holders, 'h-linus');
    await rowSave(store, 'capTable', rev, [{ op: 'delete', list: 'holders', id: 'h-linus', base: linus }]);
    await expect(
      rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-linus', base: linus, row: { ...linus, shares: 5 } }]),
    ).rejects.toMatchObject({ reason: 'removed' });
    const again = await rowSave(store, 'capTable', rev, [{ op: 'delete', list: 'holders', id: 'h-linus', base: linus }]);
    expect(again.capTable.holders.map((h) => h.id)).toEqual(['h-ada', 'h-grace']);
  });

  it('refuses deleting a row that was changed elsewhere (the other edit would be lost)', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).capTable;
    const linus = row(ws.capTable.holders, 'h-linus');
    await rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-linus', base: linus, row: { ...linus, shares: 200_000 } }]);
    await expect(rowSave(store, 'capTable', rev, [{ op: 'delete', list: 'holders', id: 'h-linus', base: linus }])).rejects.toMatchObject({
      reason: 'changed',
    });
  });

  it('merges rows added in two windows, and keeps a resent insert idempotent', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).runway;
    const a = { id: 'hire-a', month: 3, title: 'Designer', monthlyCost: 10_000 };
    const b = { id: 'hire-b', month: 4, title: 'Sales', monthlyCost: 12_000 };
    await rowSave(store, 'runway', rev, [{ op: 'insert', list: 'hires', row: a, at: 1 }]);
    const out = await rowSave(store, 'runway', rev, [{ op: 'insert', list: 'hires', row: b, at: 1 }]);
    expect(out.runway.hires!.map((h) => h.id).sort()).toEqual(['hire-1', 'hire-a', 'hire-b']);
    const same = await rowSave(store, 'runway', rev, [{ op: 'insert', list: 'hires', row: a, at: 0 }]);
    expect(same.runway.hires).toHaveLength(3);
    await expect(rowSave(store, 'runway', rev, [{ op: 'insert', list: 'hires', row: { ...a, monthlyCost: 1 } }])).rejects.toMatchObject({
      reason: 'exists',
    });
  });

  it('merges with a change to another list or a field of the same section', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).runway;
    await store.update((w) => {
      w.runway.cash = 777;
      w.runway.oneOffs = [{ id: 'cost-1', month: 1, amount: 9, label: 'Laptop' }];
    });
    const hire = row(ws.runway.hires, 'hire-1');
    const out = await rowSave(store, 'runway', rev, [{ op: 'update', list: 'hires', id: 'hire-1', base: hire, row: { ...hire, monthlyCost: 16_000 } }]);
    expect(out.runway.cash).toBe(777);
    expect(out.runway.oneOffs).toHaveLength(1);
    expect(out.runway.hires![0]!.monthlyCost).toBe(16_000);
  });

  it('compares rows in saved form: key order, an empty label or a missing kind do not count as a change', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).runway;
    await store.update((w) => void (w.runway.cash = 1)); // make the revision stale
    const base = { monthlyCost: 15_000, title: 'Engineer', month: 2, id: 'hire-1', uiOnly: true };
    const out = await rowSave(store, 'runway', rev, [{ op: 'update', list: 'hires', id: 'hire-1', base, row: { month: 5, title: '', monthlyCost: 1 } }]);
    expect(out.runway.hires![0]).toMatchObject({ id: 'hire-1', month: 5, monthlyCost: 1 });
  });

  it('skips the base checks when the revision matches, and still refuses a whole-section save when stale', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).capTable;
    const ada = row(ws.capTable.holders, 'h-ada');
    // A base that does not match is fine when the revision proves the copy is current.
    const out = await rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-ada', base: { ...ada, shares: 0 }, row: { ...ada, shares: 9 } }]);
    expect(out.capTable.holders[0]!.shares).toBe(9);
    // Without `merge`, a stale revision is refused before anything runs (whole lists, fields).
    await expect(store.update((w) => void (w.capTable.optionsGranted = 1), { expect: { capTable: rev } })).rejects.toBeInstanceOf(RevisionConflict);
  });

  it('serializes row saves: of two edits to one row based on one revision, exactly one lands', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).capTable;
    const ada = row(ws.capTable.holders, 'h-ada');
    const grace = row(ws.capTable.holders, 'h-grace');
    const results = await Promise.allSettled([
      rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-ada', base: ada, row: { ...ada, shares: 1 } }]),
      rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-ada', base: ada, row: { ...ada, shares: 2 } }]),
      rowSave(store, 'capTable', rev, [{ op: 'update', list: 'holders', id: 'h-grace', base: grace, row: { ...grace, shares: 3 } }]),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    const final = await store.load();
    expect(final.capTable.holders.map((h) => h.shares)).toEqual([1, 3, 100_000]);
  });

  it('rejects a change to a list of another section, and an insert past the list limit', () => {
    const ws = emptyWorkspace();
    expect(() => applyRowChanges(ws, 'runway', [{ op: 'insert', list: 'holders', row: { id: 'x', name: 'X', shares: 1 } }], { checkBases: true })).toThrow(
      RowChangeError,
    );
    ws.runway.raises = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, month: 1, amount: 1 }));
    expect(() => applyRowChanges(ws, 'runway', [{ op: 'insert', list: 'raises', row: { id: 'r50', month: 1, amount: 1 } }], { checkBases: true })).toThrow(
      /limited to 50/,
    );
  });
});

describe('investor base checks', () => {
  const pipeline = (): Workspace => {
    const ws = emptyWorkspace();
    ws.pipeline.investors = [
      { id: 'inv-a', name: 'Priya', stage: 'meeting', lastContact: '2026-12-01', updatedAt: '2026-12-01T00:00:00Z' },
      { id: 'inv-b', name: 'Dev', stage: 'contacted' },
    ];
    return ws;
  };

  it('passes when only another investor or a server-stamped date changed', () => {
    const ws = pipeline();
    const base = structuredClone(ws.pipeline.investors[0]!) as unknown as Row;
    ws.pipeline.investors[1]!.stage = 'passed';
    ws.pipeline.investors[0]!.lastContact = '2026-12-11';
    ws.pipeline.investors[0]!.updatedAt = '2026-12-11T00:00:00Z';
    expect(() => checkInvestorBase(ws, { id: 'inv-a', name: 'Priya' }, base)).not.toThrow();
  });

  it('refuses when the same investor changed, was removed, or a new one already exists', () => {
    const ws = pipeline();
    const base = structuredClone(ws.pipeline.investors[0]!) as unknown as Row;
    ws.pipeline.investors[0]!.stage = 'diligence';
    expect(() => checkInvestorBase(ws, { id: 'inv-a', name: 'Priya' }, base)).toThrow(/investor "Priya" was changed/);
    ws.pipeline.investors.splice(0, 1);
    expect(() => checkInvestorBase(ws, { id: 'inv-a', name: 'Priya' }, base)).toThrow(/was removed/);
    expect(() => checkInvestorBase(ws, { name: ' dev ' }, null)).toThrow(/was added/);
    expect(() => checkInvestorBase(ws, { name: 'Sam' }, null)).not.toThrow();
  });
});

describe('field-level merge', () => {
  type FieldSection = 'runway' | 'capTable' | 'metrics' | 'pipeline';
  /** One view's field-level save, the way fk_save_section runs it (base checked only when stale). */
  function fieldSave(store: Store, section: FieldSection, expected: string, patch: Row, base: Row): Promise<Workspace> {
    return store.update(
      (w, { stale }) => {
        if (stale.includes(section)) checkFieldBases(w, section, patch, base);
        Object.assign(w[section] as unknown as Row, patch);
      },
      { expect: { [section]: expected }, merge: true },
    );
  }

  it('merges a cash edit with a hire added elsewhere, and refuses a cash edit made on an old cash value', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).runway;
    // Another window adds a hire: the runway revision moves.
    await store.update((w) => void w.runway.hires!.push({ id: 'hire-2', month: 4, title: 'Designer', monthlyCost: 9_000 }));
    const out = await fieldSave(store, 'runway', rev, { cash: 2_000_000 }, { cash: ws.runway.cash });
    expect(out.runway.cash).toBe(2_000_000);
    expect(out.runway.hires!.map((h) => h.id)).toEqual(['hire-1', 'hire-2']);
    // Both windows edited cash: the second, based on the old cash value, is refused and writes nothing.
    const before = readFileSync(store.file, 'utf8');
    const refused = fieldSave(store, 'runway', rev, { cash: 3 }, { cash: ws.runway.cash });
    await expect(refused).rejects.toBeInstanceOf(FieldConflict);
    await expect(refused).rejects.toThrow('The cash in bank was changed somewhere else');
    expect(readFileSync(store.file, 'utf8')).toBe(before);
  });

  it('merges different fields of one section, and checks the priced round and the pipeline target as one value each', async () => {
    const { store, ws } = await seeded();
    const capRev = sectionRevisions(ws).capTable;
    await store.update((w) => void (w.capTable.optionsGranted = 500));
    const round = { preMoney: 20_000_000, investment: 5_000_000, targetPoolPct: 10 };
    const out = await fieldSave(store, 'capTable', capRev, { round }, { round: null });
    expect(out.capTable.round).toMatchObject(round);
    expect(out.capTable.optionsGranted).toBe(500);
    // A second window still thinks there is no round: its round edit is refused, naming the round.
    await expect(fieldSave(store, 'capTable', capRev, { round: { ...round, preMoney: 1 } }, { round: null })).rejects.toThrow(/priced round was changed/);

    const pipeRev = sectionRevisions(out).pipeline;
    await store.update((w) => void w.pipeline.investors.push({ id: 'inv-x', name: 'Priya', stage: 'meeting' }));
    const piped = await fieldSave(store, 'pipeline', pipeRev, { target: 3_000_000 }, { target: null });
    expect(piped.pipeline.target).toBe(3_000_000);
    expect(piped.pipeline.investors).toHaveLength(1);
    await expect(fieldSave(store, 'pipeline', pipeRev, { target: 4_000_000 }, { target: null })).rejects.toThrow(/round target was changed/);
  });

  it('compares fields in saved form: an absent metric equals null, a clamped or reordered value equals its saved form', () => {
    expect(canonicalField('metrics', 'newMrr', undefined)).toBe(canonicalField('metrics', 'newMrr', null));
    expect(canonicalField('runway', 'grossMarginPct', 140)).toBe(canonicalField('runway', 'grossMarginPct', 100));
    expect(canonicalField('capTable', 'round', { investment: 2, preMoney: 8, extra: 'x' })).toBe(
      canonicalField('capTable', 'round', { preMoney: 8, investment: 2, targetPoolPct: 0 }),
    );
    // A round without a price is no round at all, the way the store saves it.
    expect(canonicalField('capTable', 'round', { preMoney: 8, investment: 0 })).toBe(canonicalField('capTable', 'round', null));
    expect(canonicalField('pipeline', 'target', 0)).toBe(canonicalField('pipeline', 'target', null));
    const ws = emptyWorkspace();
    expect(() => checkFieldBases(ws, 'metrics', { churnedMrr: 5 }, { churnedMrr: null })).not.toThrow();
    ws.metrics.churnedMrr = 1;
    expect(() => checkFieldBases(ws, 'metrics', { churnedMrr: 5 }, { churnedMrr: null })).toThrow(/churned MRR was changed/);
  });

  it('only checks field by field when base names every field of the save', () => {
    expect(coversFields({ cash: 1 }, { cash: 0 })).toBe(true);
    expect(coversFields({ cash: 1, monthlyOpex: 2 }, { cash: 0 })).toBe(false);
    expect(coversFields({ cash: 1 }, undefined)).toBe(false);
    expect(coversFields({}, {})).toBe(false);
    // Fields only in base are ignored: the check covers what the save writes.
    const ws = emptyWorkspace();
    expect(() => checkFieldBases(ws, 'runway', { cash: 1 }, { cash: ws.runway.cash, monthlyOpex: -999 })).not.toThrow();
  });

  it('serializes field saves: of two cash edits and one opex edit from one revision, the second cash edit is refused', async () => {
    const { store, ws } = await seeded();
    const rev = sectionRevisions(ws).runway;
    const base = { cash: ws.runway.cash, monthlyOpex: ws.runway.monthlyOpex };
    const results = await Promise.allSettled([
      fieldSave(store, 'runway', rev, { cash: 1 }, base),
      fieldSave(store, 'runway', rev, { cash: 2 }, base),
      fieldSave(store, 'runway', rev, { monthlyOpex: 3 }, base),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    const final = await store.load();
    expect([final.runway.cash, final.runway.monthlyOpex]).toEqual([1, 3]);
  });
});
