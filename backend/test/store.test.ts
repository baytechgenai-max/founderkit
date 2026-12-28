import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  RevisionConflict,
  SECTIONS,
  ADOPTED_NOTE,
  SAMPLE_COMPANY_NAME,
  Store,
  WorkspaceNotWritable,
  adoptSample,
  lockMachine,
  patchMetrics,
  sameBoot,
  emptyWorkspace,
  repairWorkspace,
  sampleWorkspace,
  sectionRevisions,
  canonicalField,
} from '../src/store';
import { computeMetrics } from '@founderkit/core';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'fk-store-'));

/**
 * "Taken over at once" without a stopwatch: a store that never treats a lock as stale by age
 * (an hour) and does not wait for a live one at all (0 ms). Its save succeeds only if it judged
 * the lock dead on first sight; a lock it had to age or wait for makes it throw "locked by
 * another FounderKit process". (These tests once asserted "under 1 s" of wall-clock time, which
 * a loaded machine can exceed without anything waiting.)
 */
const noWaiting = (dir: string): Store => new Store(dir, { lockStaleMs: 3_600_000, lockWaitMs: 0 });
/** Milliseconds since `t0` on the monotonic clock the store's lock ages by (process.hrtime). */
const msSince = (t0: bigint): number => Number(process.hrtime.bigint() - t0) / 1e6;

describe('store', () => {
  it('shows the sample on first load without writing it; the first save writes it with the change (2026-12-21)', async () => {
    const parent = tmp();
    const store = new Store(path.join(parent, 'home'));
    const ws = await store.load();
    expect(ws.isSample).toBe(true);
    expect(ws.pipeline.investors.length).toBeGreaterThan(5);
    // A read writes nothing: no folder, no file (founder_dashboard is annotated readOnlyHint).
    expect(readdirSync(parent)).toEqual([]);
    // The same sample on every read (ids, dates, revisions), and a copy: changing it changes nothing.
    ws.runway.cash = -1;
    const again = await store.load();
    expect(again.runway.cash).not.toBe(-1);
    expect(sectionRevisions(again)).toEqual(sectionRevisions(await store.load()));
    expect(again.runway.hires!.map((h) => h.id)).toEqual(ws.runway.hires!.map((h) => h.id));
    await store.update((w) => void (w.runway.cash = 7));
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    expect(onDisk.isSample).toBe(true);
    expect(onDisk.runway.cash).toBe(7);
    expect({ ...onDisk, runway: null, updatedAt: '' }).toEqual(JSON.parse(JSON.stringify({ ...again, runway: null, updatedAt: '' })));
  });

  it('reads a corrupt workspace as the sample, from several racing loads, and leaves the file alone', async () => {
    const dir = tmp();
    const store = new Store(dir);
    writeFileSync(store.file, '{ not json');
    const results = await Promise.all(Array.from({ length: 8 }, () => store.load()));
    expect(results).toHaveLength(8);
    for (const ws of results) {
      expect(ws.isSample).toBe(true);
      expect(ws.runway).toBeDefined();
      expect(ws.capTable).toBeDefined();
    }
    expect(readFileSync(store.file, 'utf8')).toBe('{ not json');
    expect(readdirSync(dir)).toEqual(['workspace.json']);
  });

  it('turns relative sample dates into real ones', () => {
    const base = new Date(2026, 11, 3, 12, 0, 0);
    const ws = sampleWorkspace(base);
    const priya = ws.pipeline.investors.find((i) => i.id === 'inv-1')!;
    expect(priya.lastContact).toBe('2026-12-02');
    expect(priya.nextStepBy).toBe('2026-12-05');
    const dev = ws.pipeline.investors.find((i) => i.id === 'inv-6')!;
    expect(dev.nextStepBy).toBe('2026-11-30');
    expect('lastContactDaysAgo' in priya).toBe(false);
    expect('nextStepDaysFromNow' in priya).toBe(false);
  });

  it('serializes concurrent updates without losing writes', async () => {
    const store = new Store(tmp());
    await store.update((w) => {
      Object.assign(w, emptyWorkspace());
    });
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        store.update((w) => {
          w.pipeline.investors.push({ id: `i-${i}`, name: `Investor ${i}`, stage: 'target' });
        }),
      ),
    );
    const ws = await store.load();
    expect(ws.pipeline.investors).toHaveLength(25);
    expect(readdirSync(store.dir).filter((f) => f.endsWith('.tmp'))).toHaveLength(0);
  });

  it('keeps a corrupt file as a backup on the first save, and starts from the sample', async () => {
    const store = new Store(tmp());
    await store.update(() => undefined);
    writeFileSync(store.file, '{ not json');
    const ws = await store.load();
    expect(ws.isSample).toBe(true);
    expect(readdirSync(store.dir)).toEqual(['workspace.json']);
    // A refused save moves nothing either.
    await expect(store.update(() => { throw new Error('refused'); })).rejects.toThrow('refused');
    expect(readdirSync(store.dir)).toEqual(['workspace.json']);
    await store.update((w) => void (w.runway.cash = 5));
    const backups = readdirSync(store.dir).filter((f) => f.includes('.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(path.join(store.dir, backups[0]!), 'utf8')).toBe('{ not json');
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    expect(onDisk.isSample).toBe(true);
    expect(onDisk.runway.cash).toBe(5);
  });

  it('repairs malformed nested sections instead of crashing', () => {
    const ws = repairWorkspace({
      company: { name: 42 },
      runway: { cash: 'lots', hires: {}, raises: 'x', oneOffs: [{ month: 'x', amount: 'y' }] },
      capTable: { holders: 'nope', safes: {}, optionsGranted: 'z' },
      metrics: { mrr: 'n/a', churnedMrr: 'x' },
    });
    expect(ws.company.name).toBe('My company');
    expect(ws.runway.cash).toBe(0);
    expect(ws.runway.hires).toEqual([]);
    expect(ws.runway.raises).toEqual([]);
    expect(ws.runway.oneOffs).toMatchObject([{ month: 1, amount: 0 }]);
    expect(ws.capTable.holders).toEqual([]);
    expect(ws.capTable.safes).toEqual([]);
    expect(ws.metrics.mrr).toBe(0);
    expect(ws.metrics.churnedMrr).toBe(0);
  });

  it('clamps the company name, currency, stage and round name to the lengths the tools accept', () => {
    // QA round 48: a workspace file (import_workspace) or a hand-edited workspace.json could carry longer text than
    // any tool accepts (company 80 / currency 5 / stage 40 / round name 80). It reached every header, summary and the
    // export file name; the repair now cuts it to the same lengths.
    const ws = repairWorkspace({
      company: { name: 'N'.repeat(5000), currency: 'C'.repeat(50), stage: 'S'.repeat(200) },
      capTable: { holders: [], round: { name: 'R'.repeat(500), preMoney: 1, investment: 1 } },
      pipeline: { roundName: 'P'.repeat(500) },
    });
    expect(ws.company.name).toBe('N'.repeat(80));
    expect(ws.company.currency).toBe('C'.repeat(5));
    expect(ws.company.stage).toBe('S'.repeat(40));
    expect(ws.pipeline.roundName).toBe('P'.repeat(80));
    expect(ws.capTable.round?.name).toBe('R'.repeat(80));
    // The row text the tools cap too (a whole workspace travels in every result).
    const rows = repairWorkspace({
      runway: { hires: [{ month: 1, monthlyCost: 1, title: 'T'.repeat(500) }], oneOffs: [{ month: 1, amount: 1, label: 'L'.repeat(500) }] },
      pipeline: { investors: [{ name: 'I', firm: 'F'.repeat(500), nextStep: 'S'.repeat(500), notes: 'N'.repeat(5000), intro: 'X'.repeat(500), lastContact: '2026-01-01extra' }] },
    });
    expect(rows.runway.hires?.[0]?.title).toBe('T'.repeat(80));
    expect(rows.runway.oneOffs?.[0]?.label).toBe('L'.repeat(80));
    expect(rows.pipeline.investors[0]!.firm).toBe('F'.repeat(80));
    expect(rows.pipeline.investors[0]!.nextStep).toBe('S'.repeat(200));
    expect(rows.pipeline.investors[0]!.notes).toBe('N'.repeat(2000));
    expect(rows.pipeline.investors[0]!.intro).toBe('X'.repeat(120));
    expect(rows.pipeline.investors[0]!.lastContact).toBe('2026-01-01');
  });

  it('repairs partial or hand-edited workspaces', () => {
    const ws = repairWorkspace({
      company: { name: 'Acme' },
      pipeline: { target: -5, investors: [{ name: 'A', stage: 'nonsense' }, { nope: true }, null] },
    });
    expect(ws.company).toEqual({ name: 'Acme', currency: 'USD' });
    expect(ws.pipeline.target).toBeNull();
    expect(ws.pipeline.investors).toHaveLength(1);
    expect(ws.pipeline.investors[0]!.stage).toBe('target');
    expect(ws.pipeline.investors[0]!.id).toBeTruthy();
    expect(repairWorkspace(null).version).toBe(1);
  });

  it('repairs hand-edited term sheets: drops ones without a valuation, clamps the pool, keeps at most four (2026-12-20)', () => {
    const offers = [
      { name: 'Acme', preMoney: 20e6, investment: 5e6, targetPoolPct: 90, liquidation: { multiple: 2, participating: true, junk: 1 } },
      { name: 'No price', investment: 5e6 },
      'nonsense',
      { preMoney: 8e6, investment: 2e6 },
      { name: 'C', preMoney: 1e6, investment: 1e5 },
      { name: 'D', preMoney: 1e6, investment: 1e5 },
      { name: 'E', preMoney: 1e6, investment: 1e5 },
    ];
    const ws = repairWorkspace({ capTable: { holders: [], offers } });
    expect(ws.capTable.offers).toEqual([
      { name: 'Acme', preMoney: 20e6, investment: 5e6, targetPoolPct: 50, liquidation: { multiple: 2, participating: true } },
      { name: 'Offer 4', preMoney: 8e6, investment: 2e6, targetPoolPct: 0 },
      { name: 'C', preMoney: 1e6, investment: 1e5, targetPoolPct: 0 },
      { name: 'D', preMoney: 1e6, investment: 1e5, targetPoolPct: 0 },
    ]);
    // A file without offers gets no offers key (its revision does not change).
    expect(repairWorkspace({ capTable: { holders: [] } }).capTable).not.toHaveProperty('offers');
  });
});

describe('destroyed, cut-off and older workspace files (round 49)', () => {
  it('reads a workspace.json saved with a UTF-8 BOM (Windows Notepad), leaves it alone on read, and the next save writes plain JSON', async () => {
    const dir = tmp();
    const seed = new Store(dir);
    await seed.update((w) => {
      w.isSample = false;
      w.company.name = 'Notepad Co';
      w.capTable.holders = [{ id: 'h1', name: 'Ada', kind: 'founder', shares: 1_000 }];
    });
    const plain = readFileSync(seed.file, 'utf8');
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(plain, 'utf8')]);
    writeFileSync(seed.file, bom);
    const ws = await seed.load();
    expect(ws.isSample).toBe(false);
    expect(ws.company.name).toBe('Notepad Co');
    expect(ws.capTable.holders.map((h) => h.name)).toEqual(['Ada']);
    // Reading changed nothing: the BOM is still there (a read never writes).
    expect(readFileSync(seed.file).equals(bom)).toBe(true);
    // The next save writes the store's own bytes (no BOM) and keeps no corrupt backup.
    await seed.update((w) => void (w.runway.cash = 12_345));
    expect(readFileSync(seed.file)[0]).toBe('{'.charCodeAt(0));
    expect(JSON.parse(readFileSync(seed.file, 'utf8')).runway.cash).toBe(12_345);
    expect(readdirSync(dir).filter((f) => f.includes('.corrupt-') || f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
  });

  it('reads a workspace.json cut off at any point as the sample without touching it, then keeps the cut-off file as a backup on the next save', async () => {
    const dir = tmp();
    const seed = new Store(dir);
    await seed.update((w) => {
      w.isSample = false;
      w.company.name = 'Cut Off Co';
      w.capTable.holders = [{ id: 'h1', name: 'Ada', kind: 'founder', shares: 1_000 }];
    });
    const good = readFileSync(seed.file, 'utf8').replace(/\n$/, '');
    // The whole document without its final newline is still the workspace.
    const fullHome = tmp();
    const fullStore = new Store(fullHome);
    mkdirSync(fullHome, { recursive: true });
    writeFileSync(fullStore.file, good);
    expect((await fullStore.load()).company.name).toBe('Cut Off Co');
    // Every cut that drops content: start, 1 char, mid-key, mid-string, mid-row, just before the end.
    const cuts = [0, 1, 2, 17, Math.floor(good.length * 0.25), Math.floor(good.length * 0.5), Math.floor(good.length * 0.75), good.length - 2, good.length - 1];
    for (const cut of cuts) {
      const home = tmp();
      const store = new Store(home);
      const text = good.slice(0, cut);
      writeFileSync(store.file, text);
      const ws = await store.load();
      expect(ws.isSample, `cut at ${cut}`).toBe(true);
      expect(ws.capTable.holders.length).toBeGreaterThan(0); // the bundled sample, not an empty workspace
      expect(readdirSync(home), `cut at ${cut} after read`).toEqual(['workspace.json']);
      expect(readFileSync(store.file, 'utf8'), `cut at ${cut}`).toBe(text);
      await store.update((w) => void (w.runway.cash = 4_321));
      const backups = readdirSync(home).filter((f) => f.startsWith('workspace.json.corrupt-'));
      expect(backups, `cut at ${cut}`).toHaveLength(1);
      expect(readFileSync(path.join(home, backups[0]!), 'utf8')).toBe(text);
      expect(JSON.parse(readFileSync(store.file, 'utf8')).runway.cash).toBe(4_321);
      expect(readdirSync(home).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
    }
  });

  it('a save whose rename fails leaves the old workspace.json byte for byte the same, with no temp file or lock left', async () => {
    const { promises } = await import('node:fs');
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => {
      w.isSample = false;
      w.company.name = 'Old Co';
      w.runway.cash = 1_234;
    });
    const before = readFileSync(store.file);
    const rename = vi.spyOn(promises, 'rename').mockRejectedValueOnce(Object.assign(new Error('no space left'), { code: 'ENOSPC' }));
    try {
      await expect(store.update((w) => void (w.runway.cash = 9_999))).rejects.toThrow(/^Not saved: /);
    } finally {
      rename.mockRestore();
    }
    // Atomic replace: the old file was never written to, and the temp copy is gone.
    expect(readFileSync(store.file).equals(before)).toBe(true);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
    expect(JSON.parse(readFileSync(store.file, 'utf8')).runway.cash).toBe(1_234);
    // The next save works and lands.
    await store.update((w) => void (w.runway.cash = 9_999));
    expect(JSON.parse(readFileSync(store.file, 'utf8')).runway.cash).toBe(9_999);
  });

  it('repairs older-schema top-level shapes (wrong-typed sections, a missing section, unknown keys) without throwing', async () => {
    const shapes: Array<[Record<string, unknown>, string]> = [
      [{ company: { name: 'A' }, runway: 'oops' }, 'A'],
      [{ company: { name: 'B' }, capTable: [] }, 'B'],
      [{ company: { name: 'C' }, metrics: null }, 'C'],
      [{ company: { name: 'D' }, pipeline: 'x' }, 'D'],
      [{ company: { name: 'E' }, updates: 5 }, 'E'],
      [{ company: { name: 'F' }, legacySection: { old: true }, version: '1' }, 'F'],
      [{ company: { name: 'G' }, currency: 'EUR' }, 'G'],
    ];
    for (const [input, name] of shapes) {
      const ws = repairWorkspace(input);
      expect(ws.version, name).toBe(1);
      expect(ws.company.name, name).toBe(name);
      expect(ws.runway.horizonMonths, name).toBe(36);
      expect(ws.metrics, name).toEqual({ mrr: 0 });
      expect(ws.pipeline, name).toEqual({ target: null, investors: [] });
      expect(ws.updates, name).toEqual({ draft: null, sent: [] });
    }
    // Saved through the store, the old keys are gone and the file is the current shape.
    const dir = tmp();
    const store = new Store(dir);
    writeFileSync(store.file, JSON.stringify({ company: { name: 'Old Co', currency: 'GBP' }, legacySection: { old: true }, runway: { cash: 500 } }));
    await store.update((w) => void (w.metrics.mrr = 100));
    const saved = JSON.parse(readFileSync(store.file, 'utf8'));
    expect(saved).not.toHaveProperty('legacySection');
    expect(saved.version).toBe(1);
    expect(saved.company).toEqual({ name: 'Old Co', currency: 'GBP' });
  });

  it('leaves out rows whose required label is an empty string (shareholder name, SAFE investor, note investor), keeping the rest', () => {
    const ws = repairWorkspace({
      company: { name: 'Rows' },
      capTable: {
        holders: [{ name: 'Ada', shares: 100 }, { name: '', shares: 50 }, { shares: 7 }, null],
        safes: [{ investor: '', amount: 1_000 }, { investor: 'Angel', amount: 2_000 }],
        notes: [{ investor: '', principal: 500 }, { investor: 'Note holder', principal: 1_000 }],
        // An option grant row being filled in keeps its empty holder (the view saves such a row; server.e2e pins it).
        optionGrants: [{ holder: '', shares: 0, strikePrice: 0 }, { holder: 'Bob', shares: 10 }],
      },
    });
    expect(ws.capTable.holders.map((h) => h.name)).toEqual(['Ada']);
    expect((ws.capTable.safes ?? []).map((s) => s.investor)).toEqual(['Angel']);
    expect((ws.capTable.notes ?? []).map((n) => n.investor)).toEqual(['Note holder']);
    expect((ws.capTable.optionGrants ?? []).map((g) => g.holder)).toEqual(['', 'Bob']);
  });
});

describe('investor update goals, asks and follow-ups in the file', () => {
  it('keep what is valid from a hand-edited file and drop the rest, one follow-up per item', () => {
    const fig = { month: '2026-11', currency: 'USD', cash: 1, netBurn: 1, runwayMonths: null, cashOut: null, status: 'profitable', horizonMonths: 36, mrr: 0 };
    const w = repairWorkspace({
      updates: {
        draft: {
          goals: ['  Ship SSO ', '', 7],
          followUp: [
            { kind: 'goal', number: 1, status: 'done', note: ' first ' },
            { kind: 'ask', number: 1, status: 'partly' },
            { kind: 'goal', number: 1, status: 'not-done', note: '  later   wins ' },
            { kind: 'goal', number: 0, status: 'done' },
            { kind: 'goal', number: 1.5, status: 'done' },
            { kind: 'risk', number: 1, status: 'done' },
            { kind: 'ask', number: 2, status: 'maybe' },
            'junk',
          ],
        },
        sent: [{ id: 'u1', date: '2026-11-15', period: 'November 2026', figures: fig, text: 't', goals: ['A', 42, ''], asks: 'not a list' }],
      },
    });
    expect(w.updates?.draft).toEqual({
      goals: ['Ship SSO'],
      followUp: [
        { kind: 'goal', number: 1, status: 'not-done', note: 'later wins' },
        { kind: 'ask', number: 1, status: 'partly' },
      ],
    });
    expect(w.updates?.sent[0]?.goals).toEqual(['A']);
    expect(w.updates?.sent[0]).not.toHaveProperty('asks');
  });

  it('the sample company\'s November update carries its goals and its ask', () => {
    const sent = sampleWorkspace(new Date(2026, 11, 20)).updates?.sent[0];
    expect(sent?.goals).toEqual(['Hire our first account executive by January', 'Ship SSO']);
    expect(sent?.asks).toEqual(['Intros to heads of finance at mid-market logistics companies']);
  });
});

describe('adopting the sample (key_decisions/2026-12-11-sample-semantics.md, option C)', () => {
  it('flips isSample, keeps every number and row, and renames only the bundled company name', () => {
    const before = sampleWorkspace(new Date('2026-12-11T12:00:00Z'));
    const w = structuredClone(before);
    expect(adoptSample(w)).toBe(true);
    expect(w.isSample).toBe(false);
    expect(before.company.name).toBe(SAMPLE_COMPANY_NAME);
    expect(w.company.name).toBe('My company');
    // The sample's past investor update was never sent by this founder: it is dropped, nothing else.
    expect(before.updates?.sent).toHaveLength(1);
    expect(w.updates?.sent).toEqual([]);
    expect({ ...w, isSample: true, company: before.company, updates: before.updates }).toEqual(before);
    // Already adopted (or never a sample): nothing changes, and it says so.
    const again = structuredClone(w);
    expect(adoptSample(again)).toBe(false);
    expect(again).toEqual(w);
    const empty = emptyWorkspace();
    expect(adoptSample(empty)).toBe(false);
    expect(empty.isSample).toBe(false);
    expect(ADOPTED_NOTE).toContain('This is now your workspace');
  });

  it('keeps a company name the founder chose', () => {
    const w = sampleWorkspace();
    w.company.name = 'Acme Robotics';
    adoptSample(w);
    expect(w.company.name).toBe('Acme Robotics');
  });

  it('inside Store.update: written with the edit, and a refused update adopts nothing', async () => {
    const store = new Store(tmp());
    const loaded = await store.load();
    expect(loaded.isSample).toBe(true);
    const revs = sectionRevisions(loaded);
    await expect(
      store.update(
        (w) => {
          w.runway.cash = 1;
          adoptSample(w);
        },
        { expect: { runway: 'stale-revision' } },
      ),
    ).rejects.toBeInstanceOf(RevisionConflict);
    // Refused: nothing written, not even the sample.
    expect(existsSync(store.file)).toBe(false);
    const ws = await store.update(
      (w) => {
        w.runway.cash = 2_000_000;
        adoptSample(w);
      },
      { expect: { runway: revs.runway! } },
    );
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    expect(onDisk.isSample).toBe(false);
    expect(onDisk.runway.cash).toBe(2_000_000);
    expect(onDisk.capTable).toMatchObject(loaded.capTable); // the write spells out `discountPct: 0`
    expect(ws.isSample).toBe(false);
    // isSample is not part of any section: only the edited section and the renamed company move.
    const after = sectionRevisions(ws);
    expect(after.metrics).toBe(revs.metrics);
    expect(after.capTable).toBe(revs.capTable);
    expect(after.pipeline).toBe(revs.pipeline);
    expect(after.runway).not.toBe(revs.runway);
    expect(after.company).not.toBe(revs.company);
  });
});

describe('section revisions (optimistic concurrency)', () => {
  it('gives every section a short content hash that ignores key order and undefined fields', () => {
    const ws = emptyWorkspace();
    const revs = sectionRevisions(ws);
    expect(Object.keys(revs)).toEqual([...SECTIONS]);
    for (const rev of Object.values(revs)) expect(rev).toMatch(/^[\w-]{16}$/);
    const reordered = { ...ws, runway: Object.fromEntries(Object.entries(ws.runway).reverse()) } as typeof ws;
    expect(sectionRevisions(reordered)).toEqual(revs);
    expect(sectionRevisions({ ...ws, company: { ...ws.company, stage: undefined } })).toEqual(revs);
    // updatedAt is not part of any section.
    expect(sectionRevisions({ ...ws, updatedAt: '2000-01-01T00:00:00.000Z' })).toEqual(revs);
  });

  it('changes only the revision of the section whose content changed', async () => {
    const store = new Store(tmp());
    const before = sectionRevisions(await store.load());
    const after = sectionRevisions(await store.update((w) => void (w.runway.cash += 1)));
    for (const s of SECTIONS) {
      if (s === 'runway') expect(after[s]).not.toBe(before[s]);
      else expect(after[s]).toBe(before[s]);
    }
  });

  it('a revision computed from an update result equals the one the next load computes', async () => {
    const store = new Store(tmp());
    // A holder without a kind (allowed by the view's save schema) is repaired to 'other' on load.
    const saved = await store.update((w) => {
      w.capTable.holders = [{ name: 'No kind', shares: 10 } as never];
    });
    expect(sectionRevisions(saved)).toEqual(sectionRevisions(await store.load()));
  });

  it('refuses a stale expected revision and writes nothing', async () => {
    const store = new Store(tmp());
    const base = sectionRevisions(await store.load());
    await store.update((w) => void (w.runway.cash = 111));
    const fileBefore = readFileSync(store.file, 'utf8');
    const mutate = vi.fn((w: ReturnType<typeof emptyWorkspace>) => void (w.runway.cash = 999));
    const err = await store.update(mutate, { expect: { runway: base.runway } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RevisionConflict);
    expect(err).toMatchObject({ section: 'runway', expected: base.runway });
    expect(mutate).not.toHaveBeenCalled();
    expect(readFileSync(store.file, 'utf8')).toBe(fileBefore);
    // The queue survives a refusal.
    expect((await store.update((w) => void (w.runway.cash = 5))).runway.cash).toBe(5);
  });

  it('accepts a current revision, and a stale one for a different section does not block it', async () => {
    const store = new Store(tmp());
    const base = sectionRevisions(await store.load());
    await store.update((w) => void (w.pipeline.target = 1_000_000)); // pipeline changes elsewhere
    const ws = await store.update((w) => void (w.runway.cash = 42), { expect: { runway: base.runway } });
    expect(ws.runway.cash).toBe(42);
  });

  it('detects a hand edit of the file', async () => {
    const store = new Store(tmp());
    const base = sectionRevisions(await store.update(() => undefined));
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    onDisk.metrics.mrr = 1;
    writeFileSync(store.file, JSON.stringify(onDisk));
    await expect(store.update((w) => void (w.metrics.mrr = 2), { expect: { metrics: base.metrics } })).rejects.toBeInstanceOf(
      RevisionConflict,
    );
  });

  it('serializes the check with other writes: of two saves based on one revision, exactly one lands', async () => {
    const store = new Store(tmp());
    const base = sectionRevisions(await store.load());
    const results = await Promise.allSettled([
      store.update((w) => void (w.runway.cash = 1), { expect: { runway: base.runway } }),
      store.update((w) => void (w.runway.cash = 2), { expect: { runway: base.runway } }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((await store.load()).runway.cash).toBe(1);
  });
});

describe('two servers on one workspace (each chat runs its own server process)', () => {
  // Each Store has its own in-process queue, so two instances on one directory stand in
  // for two server processes: only the file-system lock serializes them.
  it('loses no write when two stores update the same file concurrently', async () => {
    const dir = tmp();
    const a = new Store(dir);
    const b = new Store(dir);
    await a.update((w) => {
      Object.assign(w, emptyWorkspace());
    });
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        (i % 2 ? a : b).update((w) => {
          w.pipeline.investors.push({ id: `i-${i}`, name: `Investor ${i}`, stage: 'target' });
        }),
      ),
    );
    const ws = await a.load();
    expect(ws.pipeline.investors.map((i) => i.id).sort()).toEqual(Array.from({ length: 30 }, (_, i) => `i-${i}`).sort());
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
  });

  it('of two stale-checked saves from two stores based on one revision, exactly one lands', async () => {
    const dir = tmp();
    const a = new Store(dir);
    const b = new Store(dir);
    const base = sectionRevisions(await a.load());
    const results = await Promise.allSettled([
      a.update((w) => void (w.runway.cash = 1), { expect: { runway: base.runway } }),
      b.update((w) => void (w.runway.cash = 2), { expect: { runway: base.runway } }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(RevisionConflict);
  });

  it('releases the lock when the change is refused', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.load();
    await expect(store.update(() => {
      throw new Error('refused');
    })).rejects.toThrow('refused');
    expect(readdirSync(dir).filter((f) => f.endsWith('.lock'))).toEqual([]);
    await store.update((w) => void (w.runway.cash = 7));
    expect((await store.load()).runway.cash).toBe(7);
  });

  it('takes over a lock left by a process that no longer runs', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.load();
    // No process has this pid (pids are far below 2^30 on macOS and Linux).
    writeFileSync(`${store.file}.lock`, JSON.stringify({ pid: 2 ** 30 + 7, token: 'gone', at: Date.now() }));
    await noWaiting(dir).update((w) => void (w.runway.cash = 9));
    expect((await store.load()).runway.cash).toBe(9);
    expect(readdirSync(dir).filter((f) => f.endsWith('.lock'))).toEqual([]);
  });

  it('takes over an unreadable or very old lock', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.load();
    writeFileSync(`${store.file}.lock`, 'not json');
    await store.update((w) => void (w.runway.cash = 11));
    expect((await store.load()).runway.cash).toBe(11);
    // A live pid (this one) but written long ago: a hung holder must not block saves forever.
    writeFileSync(`${store.file}.lock`, JSON.stringify({ pid: process.pid, token: 'old', at: Date.now() - 60_000 }));
    const { utimesSync } = await import('node:fs');
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${store.file}.lock`, old, old);
    await store.update((w) => void (w.runway.cash = 12));
    expect((await store.load()).runway.cash).toBe(12);
  });
});

describe('failed writes', () => {
  it('leave no temp file and no lock behind, and the next save works', async () => {
    const { promises } = await import('node:fs');
    const dir = tmp();
    const store = new Store(dir);
    await store.load();
    const rename = vi.spyOn(promises, 'rename').mockRejectedValueOnce(Object.assign(new Error('no space left'), { code: 'ENOSPC' }));
    try {
      // Said in words, not as the raw errno (round 2).
      await expect(store.update((w) => void (w.runway.cash = 5))).rejects.toThrow(/^Not saved: FounderKit cannot write to .* \(the disk is full, ENOSPC\)\. Nothing was changed\./);
    } finally {
      rename.mockRestore();
    }
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
    await store.update((w) => void (w.runway.cash = 6));
    expect((await store.load()).runway.cash).toBe(6);
  });
});

describe('first run with two servers starting at once', () => {
  it('does not write the sample over a workspace another server created and edited meanwhile', async () => {
    const { promises } = await import('node:fs');
    const dir = tmp();
    const a = new Store(dir);
    const b = new Store(dir);
    await a.update((w) => void (w.runway.cash = 123_456));
    // B saw no file a moment ago (its read raced A's first write): it shows the sample and writes nothing.
    const read = vi.spyOn(promises, 'readFile').mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }));
    let ws;
    try {
      ws = await b.load();
    } finally {
      read.mockRestore();
    }
    expect(ws.isSample).toBe(true);
    expect((await a.load()).runway.cash).toBe(123_456);
    // B's next save reads the file under the lock and builds on A's edit.
    await b.update((w) => void (w.metrics.mrr = 5));
    const both = await a.load();
    expect(both.runway.cash).toBe(123_456);
    expect(both.metrics.mrr).toBe(5);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('the first save creates the folder and the file, with owner-only permissions', async () => {
    const { statSync } = await import('node:fs');
    const store = new Store(path.join(tmp(), 'nested', 'home'));
    expect((await store.load()).isSample).toBe(true);
    expect(existsSync(store.dir)).toBe(false);
    const ws = await store.update(() => undefined);
    expect(ws.isSample).toBe(true);
    // Windows has no POSIX permission bits (files report 0o666); the folder's ACL is what protects it there.
    if (process.platform !== 'win32') expect(statSync(store.file).mode & 0o777).toBe(0o600);
    expect(readdirSync(store.dir)).toEqual(['workspace.json']);
  });
});

describe('a lock written on another machine (a workspace on a shared drive)', () => {
  it('is not taken over just because its pid does not run here', async () => {
    const dir = tmp();
    // Review 2026-12-13: a remote lock is aged by how long this waiter has seen it, not by its file time.
    const store = new Store(dir, { lockStaleMs: 600 });
    await store.load();
    const lock = `${store.file}.lock`;
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 30 + 7, host: 'some-other-host.invalid', token: 'remote', at: Date.now() }));
    // Once this waiter has seen it unchanged for the stale time, the age rule takes it over; not before.
    // A lower bound on elapsed time, so a slow machine cannot fail it (it only makes the wait longer).
    const t0 = process.hrtime.bigint();
    let tookOverAfter = 0;
    await store.update((w) => {
      tookOverAfter = msSince(t0);
      w.runway.cash = 21;
    });
    expect(tookOverAfter).toBeGreaterThanOrEqual(599); // the store ages in whole milliseconds
    expect((await store.load()).runway.cash).toBe(21);
  });
});

// Round 2 (logs/2026-12-12-optimize.md): a folder that cannot be written, and a real crash.
const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0;

describe.runIf(canChmod)('a workspace folder that cannot be written', () => {
  it('still loads, and a save is refused in words, writing nothing and leaving no lock', async () => {
    const { chmodSync } = await import('node:fs');
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => void (w.runway.cash = 31));
    const before = readFileSync(store.file, 'utf8');
    chmodSync(dir, 0o500);
    try {
      expect((await store.load()).runway.cash).toBe(31);
      const err = await store.update((w) => void (w.runway.cash = 32)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WorkspaceNotWritable);
      expect((err as Error).message).toBe(
        `Not saved: FounderKit cannot write to ${dir} (the folder is not writable, EACCES). Nothing was changed. Free up space or make the folder writable, or set FOUNDERKIT_HOME to a folder that is.`,
      );
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(readFileSync(store.file, 'utf8')).toBe(before);
    expect(readdirSync(dir)).toEqual(['workspace.json']);
    // Writable again: the next save works.
    await store.update((w) => void (w.runway.cash = 33));
    expect((await store.load()).runway.cash).toBe(33);
  });

  it('on first run, shows the sample without saving it, and the first save says why', async () => {
    const { chmodSync } = await import('node:fs');
    const dir = tmp();
    chmodSync(dir, 0o500);
    try {
      const store = new Store(dir);
      const ws = await store.load();
      expect(ws.isSample).toBe(true);
      expect(readdirSync(dir)).toEqual([]);
      await expect(store.update((w) => void (w.runway.cash = 1))).rejects.toBeInstanceOf(WorkspaceNotWritable);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      chmodSync(dir, 0o700);
    }
  });
});

describe.runIf(canChmod)('a corrupt workspace in a folder that cannot be written', () => {
  it('shows the sample, unsaved, and leaves the file as it is', async () => {
    const { chmodSync } = await import('node:fs');
    const dir = tmp();
    const store = new Store(dir);
    writeFileSync(store.file, '{ not json');
    chmodSync(dir, 0o500);
    try {
      expect((await store.load()).isSample).toBe(true);
      await expect(store.update((w) => void (w.runway.cash = 1))).rejects.toBeInstanceOf(WorkspaceNotWritable);
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(readdirSync(dir)).toEqual(['workspace.json']);
    expect(readFileSync(store.file, 'utf8')).toBe('{ not json');
  });
});

describe('a server killed while it holds the lock (a crashed chat)', () => {
  it('leaves a lock the next save takes over at once, and nothing is lost', async () => {
    const { spawn } = await import('node:child_process');
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => void (w.runway.cash = 41));
    const storeUrl = new URL('../src/store.ts', import.meta.url).href;
    const holder = `import { Store } from ${JSON.stringify(storeUrl)};
      void new Store(${JSON.stringify(dir)}).update(async () => { process.stdout.write('HOLDING\\n'); await new Promise(() => undefined); });`;
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', holder], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout!.on('data', (d) => String(d).includes('HOLDING') && resolve());
        child.on('exit', (code) => reject(new Error(`holder exited early (${code})`)));
      });
      expect(JSON.parse(readFileSync(`${store.file}.lock`, 'utf8')).pid).toBe(child.pid);
    } finally {
      child.kill('SIGKILL');
    }
    await new Promise((r) => child.on('exit', r));
    await noWaiting(dir).update((w) => void (w.runway.cash = 42));
    expect((await store.load()).runway.cash).toBe(42);
    expect(readdirSync(dir)).toEqual(['workspace.json']);
  });
});

// Round 3: the lock names the boot it was written in, not the host name, which on macOS follows the network.
describe('lock identity', () => {
  it('names this boot the same way every time, and compares boot times with a 2 s tolerance', () => {
    expect(lockMachine()).toBe(lockMachine());
    expect(lockMachine()).toMatch(/^(linux:[0-9a-f]{16}|boot:\d+)$/);
    expect(sameBoot('boot:1796304481', 'boot:1796304483')).toBe(true);
    expect(sameBoot('boot:1796304481', 'boot:1796304484')).toBe(false);
    expect(sameBoot('linux:00112233aabbccdd', 'linux:00112233aabbccdd')).toBe(true);
    expect(sameBoot('linux:00112233aabbccdd', 'linux:00112233aabbccde')).toBe(false);
    expect(sameBoot('boot:12', 'linux:12')).toBe(false);
    expect(sameBoot('boot:x', 'boot:x2')).toBe(false);
  });

  it('takes over a crashed server\'s lock at once after the host name changed (a network change)', async () => {
    const { spawn } = await import('node:child_process');
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => void (w.runway.cash = 51));
    const storeUrl = new URL('../src/store.ts', import.meta.url).href;
    // The holder sees one network name, this process another (macOS reports a DHCP name or an IP address).
    const holder = `import os from 'node:os';
      os.hostname = () => '192.168.31.87';
      const { Store } = await import(${JSON.stringify(storeUrl)});
      void new Store(${JSON.stringify(dir)}).update(async () => { process.stdout.write('HOLDING\\n'); await new Promise(() => undefined); });`;
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', holder], { stdio: ['ignore', 'pipe', 'inherit'] });
    let held: { pid: number; host: string; machine: string };
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout!.on('data', (d) => String(d).includes('HOLDING') && resolve());
        child.on('exit', (code) => reject(new Error(`holder exited early (${code})`)));
      });
      held = JSON.parse(readFileSync(`${store.file}.lock`, 'utf8'));
    } finally {
      child.kill('SIGKILL');
    }
    await new Promise((r) => child.on('exit', r));
    expect(held.pid).toBe(child.pid);
    expect(held.host).toBe('192.168.31.87');
    expect(sameBoot(held.machine, lockMachine())).toBe(true);
    const hostname = vi.spyOn(os, 'hostname').mockReturnValue('10.0.0.12');
    try {
      await noWaiting(dir).update((w) => void (w.runway.cash = 52));
    } finally {
      hostname.mockRestore();
    }
    expect((await store.load()).runway.cash).toBe(52);
    expect(readdirSync(dir)).toEqual(['workspace.json']);
  });

  it('leaves a lock from another boot or machine to the age rule, even with this host name', async () => {
    const dir = tmp();
    const store = new Store(dir, { lockStaleMs: 600 });
    await store.load();
    const lock = `${store.file}.lock`;
    const other = lockMachine().startsWith('boot:') ? `boot:${Number(lockMachine().slice(5)) - 3_600}` : 'linux:00000000deadbeef';
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 30 + 7, machine: other, host: os.hostname(), token: 'remote', at: Date.now() }));
    const t0 = process.hrtime.bigint();
    let tookOverAfter = 0;
    await store.update((w) => {
      tookOverAfter = msSince(t0);
      w.runway.cash = 53;
    });
    expect(tookOverAfter).toBeGreaterThanOrEqual(599);
    expect((await store.load()).runway.cash).toBe(53);
  });

  // On a real Linux machine /proc gives the boot id and pid namespace; this covers a /proc that hides them.
  it.runIf(!existsSync('/proc/self/ns/pid'))('on Linux without /proc, keeps two containers (two host names) apart, never using the shared boot time', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    const ids: string[] = [];
    try {
      for (const name of ['c0ffee000001', 'c0ffee000002', 'c0ffee000001']) {
        vi.resetModules();
        const hostname = vi.spyOn(os, 'hostname').mockReturnValue(name);
        try {
          ids.push((await import('../src/store')).lockMachine());
        } finally {
          hostname.mockRestore();
        }
      }
    } finally {
      Object.defineProperty(process, 'platform', platform);
      vi.resetModules();
    }
    expect(ids[0]).toMatch(/^linux:[0-9a-f]{16}$/);
    expect(ids[1]).not.toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
  });

  it('still judges a lock from an older version (host name only) by its pid when the host name matches', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.load();
    writeFileSync(`${store.file}.lock`, JSON.stringify({ pid: 2 ** 30 + 7, host: os.hostname(), token: 'v0', at: Date.now() }));
    await noWaiting(dir).update((w) => void (w.runway.cash = 54));
    expect((await store.load()).runway.cash).toBe(54);
  });
});

// Round 3: an entered metric can be cleared back to "not entered" (null in a save).
describe('clearing a metric input', () => {
  it('patchMetrics: null removes the input, a number sets it, MRR is never cleared', () => {
    const m = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0, grossMarginPct: 70 };
    patchMetrics(m, { churnedMrr: null, grossMarginPct: null, newMrr: 4_000, mrr: null, customers: undefined });
    expect(m).toEqual({ mrr: 30_000, newMrr: 4_000 });
    expect('churnedMrr' in m).toBe(false);
  });

  it('a cleared input is saved as missing and reads back as "not entered", not 0', async () => {
    const store = new Store(tmp());
    await store.update((w) => void (w.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0 }));
    expect(computeMetrics((await store.load()).metrics).metrics.find((x) => x.key === 'revenueChurn')?.needs).toBeUndefined();
    await store.update((w) => patchMetrics(w.metrics, { churnedMrr: null }));
    expect(JSON.parse(readFileSync(store.file, 'utf8')).metrics).toEqual({ mrr: 30_000, newMrr: 3_000 });
    const churn = computeMetrics((await store.load()).metrics).metrics.find((x) => x.key === 'revenueChurn');
    expect(churn).toMatchObject({ value: null, grade: 'na', needs: ['churned MRR'] });
  });

  it('reads null in a hand-edited file as not entered (it used to become 0), and compares it equal to missing', async () => {
    const store = new Store(tmp());
    await store.update(() => undefined);
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    onDisk.metrics = { mrr: 30_000, newMrr: null, churnedMrr: null, grossMarginPct: null, netBurn: null, customers: 12 };
    writeFileSync(store.file, JSON.stringify(onDisk));
    expect((await store.load()).metrics).toEqual({ mrr: 30_000, customers: 12 });
    expect(canonicalField('metrics', 'churnedMrr', null)).toBe(canonicalField('metrics', 'churnedMrr', undefined));
    expect(canonicalField('metrics', 'churnedMrr', 0)).not.toBe(canonicalField('metrics', 'churnedMrr', null));
  });
});
