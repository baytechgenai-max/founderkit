/**
 * export_workspace and import_workspace over the MCP server (2026-12-28, round 48): the whole workspace as one
 * portable JSON file — the file an install keeps at workspace.json and the web demo's Export downloads.
 *
 * Export attaches the file and writes nothing. Import is strict on the file's shape (not JSON, not a workspace,
 * another version, a section that is not an object: refused, nothing changed), makes the file whole with the
 * store's repair, lists rows it had to leave out, previews without save, and with save=true replaces the whole
 * workspace — so export -> import round-trips every section (profile, runway rows, cap table with preferred
 * terms, SAFEs, notes, grants, round, offers, metrics, pipeline, investor updates draft and sent).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { SentUpdate } from '@founderkit/core';
import { createFounderKitServer } from '../src/server';
import { Store, isoDate, lockMachine, repairWorkspace, saveTempFile, sectionRevisions, type Workspace } from '../src/store';
import { describeIssue } from '../src/tools/schemas';
import { droppedRows, workspaceExportSchema, workspaceImportSchema } from '../src/tools/workspace';

type Result = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string; resource?: { uri?: string; mimeType?: string; text?: string; blob?: string } }>;
  structuredContent?: any;
};

const roots: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-workspace-'));
  roots.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

async function connect(home: string) {
  const store = new Store(home);
  const server = createFounderKitServer({ store, html: async () => '<!doctype html><html></html>' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'workspace-backup-test', version: '0.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Result> =>
    (await client.callTool({ name, arguments: args })) as Result;
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { call, close, store };
}

const resourceOf = (res: Result) => res.content.find((c) => c.type === 'resource')?.resource;
const textOf = (res: Result): string => res.content[0]?.text ?? '';

const SENT: SentUpdate = {
  id: 'u-nov',
  date: '2026-11-02',
  period: 'November 2026',
  text: 'November update: cash $520,000, MRR $18,000.',
  goals: ['Hire an account executive'],
  figures: {
    month: '2026-10',
    currency: 'USD',
    cash: 520_000,
    netBurn: 70_000,
    runwayMonths: 7.4,
    cashOut: '2027-06',
    status: 'default-alive',
    horizonMonths: 36,
    mrr: 18_000,
    growthPct: 6,
    customers: 11,
    burnMultiple: 2.5,
    committed: 1_000_000,
    target: 2_000_000,
    roundName: 'Seed',
  },
};

/** A workspace with something in every section the file carries. */
async function seedAcme(store: Store): Promise<void> {
  await store.update((w) => {
    w.isSample = false;
    w.company = { name: 'Acme Robotics', currency: 'USD', stage: 'seed' };
    w.runway = {
      ...w.runway,
      cash: 500_000,
      monthlyRevenue: 20_000,
      revenueGrowthPct: 5,
      grossMarginPct: 80,
      monthlyPayroll: 60_000,
      monthlyOpex: 10_000,
      hires: [{ id: 'hr1', month: 2, monthlyCost: 8_000, title: 'Engineer' }],
      raises: [{ id: 'r1', month: 6, amount: 1_000_000, label: 'Bridge' }],
      oneOffs: [{ id: 'o1', month: 3, amount: 5_000, label: 'Audit' }],
      horizonMonths: 24,
    };
    w.capTable = {
      holders: [
        { id: 'h1', name: 'Ada Lovelace', kind: 'founder', shares: 8_000_000 },
        { id: 'h2', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000, series: 'Seed', multiple: 1, participating: false }, proRataPct: 50 },
      ],
      optionGrants: [{ id: 'g1', holder: 'Alice Chen', shares: 200_000, strikePrice: 0.1, exercised: 50_000, kind: 'employee', grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
      optionPoolAvailable: 800_000,
      safes: [{ id: 's1', investor: 'Angel', amount: 250_000, cap: 10_000_000, kind: 'post-money' }],
      notes: [{ id: 'n1', investor: 'Note holder', principal: 100_000, interestRatePct: 6, issueDate: '2026-03-01' }],
      round: { name: 'Seed', investor: 'Harbor Ventures', preMoney: 18_000_000, investment: 4_000_000 },
    };
    w.metrics = { mrr: 20_000, customers: 12, newMrr: 2_000 };
    w.pipeline = { roundName: 'Seed', target: 2_000_000, investors: [{ id: 'i1', name: 'Priya Raman', firm: 'Northwind', stage: 'meeting' }] };
    w.updates = { draft: { highlights: ['Shipped billing'], goals: ['Close the seed'] }, sent: [SENT] };
  });
  // One more save: the store writes the workspace in the canonical order the repair gives it (as after any save).
  await store.update(() => undefined);
}

describe('export_workspace / import_workspace input schemas', () => {
  const badImport = (args: Record<string, unknown>) => describeIssue(workspaceImportSchema.safeParse(args).error!.issues[0]);

  it('export takes no fields; import needs json and an optional save', () => {
    expect(workspaceExportSchema.safeParse({}).success).toBe(true);
    expect(workspaceExportSchema.safeParse({ format: 'zip' }).success).toBe(false);
    expect(workspaceImportSchema.safeParse({ json: '{}' }).success).toBe(true);
    expect(workspaceImportSchema.safeParse({ json: '{}', save: true }).success).toBe(true);
    expect(badImport({})).toContain('json');
    expect(workspaceImportSchema.safeParse({ json: '' }).success).toBe(false);
    expect(workspaceImportSchema.safeParse({ json: 'x'.repeat(5_000_001) }).success).toBe(false);
    expect(badImport({ json: '{}', force: true })).toBe('Unknown field force. Valid fields: json, save.');
  });
});

describe('export_workspace over MCP', () => {
  it('attaches the whole workspace as application/json — byte for byte the store\'s workspace.json — and changes nothing', async () => {
    const home = tmp();
    const { call, close, store } = await connect(home);
    try {
      await seedAcme(store);
      const onDisk = readFileSync(path.join(home, 'workspace.json'), 'utf8');
      const res = await call('export_workspace');
      expect(res.isError).toBeFalsy();
      const today = isoDate();
      expect(res.structuredContent).toMatchObject({
        view: 'overview',
        workspaceExport: {
          fileName: `founderkit-acme-robotics-${today}.json`,
          isSample: false,
          counts: { holders: 2, optionGrants: 1, safes: 1, notes: 1, hires: 1, raises: 1, oneOffs: 1, investors: 1, sentUpdates: 1 },
        },
      });
      const file = resourceOf(res)!;
      expect(file.mimeType).toBe('application/json');
      expect(file.uri).toBe(`file:///founderkit-acme-robotics-${today}.json`);
      expect(file.text).toBe(onDisk);
      expect(file.text).toBe(`${JSON.stringify(res.structuredContent.workspace, null, 2)}\n`);
      expect(res.structuredContent.workspaceExport.bytes).toBe(new TextEncoder().encode(file.text!).length);
      expect(textOf(res)).toContain(`Exported the workspace of Acme Robotics (USD, seed) as founderkit-acme-robotics-${today}.json: 2 shareholders, 1 option grant, 1 SAFE, 1 convertible note, 1 hire, 1 raise, 1 one-off cost, 1 investor, 1 sent update.`);
      // Read-only: the file on disk is untouched.
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(onDisk);
    } finally {
      await close();
    }
  });

  it('exports the bundled sample without writing anything and says it is the sample', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close } = await connect(home);
    try {
      const res = await call('export_workspace');
      expect(res.isError).toBeFalsy();
      expect(textOf(res)).toContain("This is the bundled sample company, not the founder's numbers");
      expect(res.structuredContent.workspaceExport.isSample).toBe(true);
      expect(res.structuredContent.workspaceExport.fileName).toMatch(/^founderkit-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.json$/);
      const file = resourceOf(res)!;
      expect(JSON.parse(file.text!)).toEqual(res.structuredContent.workspace);
      expect(existsSync(home)).toBe(false);
    } finally {
      await close();
    }
  });
});

describe('import_workspace over MCP: export -> import round trip', () => {
  it('restores every section from the exported file, exactly, after a preview that writes nothing', async () => {
    const homeA = path.join(tmp(), 'a');
    const homeB = path.join(tmp(), 'b');
    const a = await connect(homeA);
    const b = await connect(homeB);
    try {
      await seedAcme(a.store);
      const before = a.store;
      const exported = await a.call('export_workspace');
      const json = resourceOf(exported)!.text!;
      const original = (await before.load()) as Workspace;
      const originalRevs = sectionRevisions(original);

      // B has its own (different) saved workspace: importing replaces all of it.
      expect((await b.call('reset_workspace', { mode: 'empty' })).isError).toBeFalsy();
      await b.store.update((w) => {
        w.company = { name: 'Other Co', currency: 'EUR' };
        w.pipeline.investors = [{ id: 'other', name: 'Someone Else', stage: 'target' }];
      });
      const bDiskBefore = readFileSync(path.join(homeB, 'workspace.json'), 'utf8');

      // Preview (no save): says what would replace what; writes nothing.
      const prev = await b.call('import_workspace', { json });
      expect(prev.isError).toBeFalsy();
      expect(textOf(prev)).toContain('Preview, nothing saved yet.');
      expect(textOf(prev)).toContain('This workspace file holds Acme Robotics (USD, seed): 2 shareholders, 1 option grant, 1 SAFE, 1 convertible note, 1 hire, 1 raise, 1 one-off cost, 1 investor, 1 sent update.');
      expect(textOf(prev)).toContain('Saving replaces the saved workspace (Other Co (EUR): 1 investor) with this file. Sections that differ: company profile, runway, cap table, SaaS metrics, pipeline, investor updates.');
      expect(textOf(prev)).toContain('call import_workspace again with the same json and save=true to replace the saved workspace.');
      expect(prev.structuredContent.workspaceImport).toMatchObject({
        preview: true,
        ok: true,
        company: 'Acme Robotics',
        currency: 'USD',
        stage: 'seed',
        isSample: false,
        changed: true,
        changedSections: ['company profile', 'runway', 'cap table', 'SaaS metrics', 'pipeline', 'investor updates'],
        dropped: [],
        current: { company: 'Other Co', currency: 'EUR', isSample: false },
      });
      expect(readFileSync(path.join(homeB, 'workspace.json'), 'utf8')).toBe(bDiskBefore);

      // Save: the whole workspace becomes A's, section for section (only updatedAt is the new save's).
      const imp = await b.call('import_workspace', { json, save: true });
      expect(imp.isError).toBeFalsy();
      expect(textOf(imp)).toContain('Imported Acme Robotics (USD, seed) from the workspace file: 2 shareholders, 1 option grant, 1 SAFE, 1 convertible note, 1 hire, 1 raise, 1 one-off cost, 1 investor, 1 sent update. It replaced the saved workspace.');
      expect(imp.structuredContent.workspaceImport).toMatchObject({ preview: false, ok: true, changed: true });
      const restored = (await b.store.load()) as Workspace;
      const { updatedAt: _a, ...want } = original;
      const { updatedAt: _b, ...got } = restored;
      expect(got).toEqual(want);
      expect(sectionRevisions(restored)).toEqual(originalRevs);
      expect(JSON.parse(readFileSync(path.join(homeB, 'workspace.json'), 'utf8')).capTable).toEqual(original.capTable);
      expect(restored.capTable.holders[1]!.preferred).toEqual({ invested: 1_000_000, series: 'Seed', multiple: 1, participating: false });
      expect(restored.capTable.holders[1]!.proRataPct).toBe(50);
      expect(restored.updates!.sent).toEqual([SENT]);
      expect(restored.updates!.draft).toEqual({ highlights: ['Shipped billing'], goals: ['Close the seed'] });
      expect(restored.runway.hires).toEqual([{ id: 'hr1', month: 2, monthlyCost: 8_000, title: 'Engineer' }]);
      expect(restored.pipeline.investors.map((i) => i.name)).toEqual(['Priya Raman']);
      expect(imp.structuredContent.workspace).toEqual(restored);

      // Exporting the restored workspace gives the same file again; only updatedAt is the time of the import save.
      const again = await b.call('export_workspace');
      expect(JSON.parse(resourceOf(again)!.text!)).toEqual({ ...JSON.parse(json), updatedAt: restored.updatedAt });
      expect(resourceOf(again)!.text!.replace(/"updatedAt": "[^"]+"/, '')).toBe(json.replace(/"updatedAt": "[^"]+"/, ''));
    } finally {
      await a.close();
      await b.close();
    }
  });

  it('says when the saved workspace is already the file (saving changes nothing)', async () => {
    const home = tmp();
    const { call, close, store } = await connect(home);
    try {
      await seedAcme(store);
      const json = resourceOf(await call('export_workspace'))!.text!;
      const prev = await call('import_workspace', { json });
      expect(prev.isError).toBeFalsy();
      expect(textOf(prev)).toContain('The saved workspace is already the same: saving changes nothing.');
      expect(prev.structuredContent.workspaceImport).toMatchObject({ preview: true, changed: false });
    } finally {
      await close();
    }
  });

  it('accepts a workspace file written by hand or by an older version (no version, no pipeline, missing sections) and fills the defaults', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close, store } = await connect(home);
    try {
      const json = JSON.stringify({ company: { name: 'Handmade Co', currency: 'GBP' }, runway: { cash: 123_456 }, capTable: { holders: [{ name: 'Sam', kind: 'founder', shares: 1_000 }] } });
      const imp = await call('import_workspace', { json, save: true });
      expect(imp.isError).toBeFalsy();
      expect(textOf(imp)).toContain('Imported Handmade Co (GBP) from the workspace file: 1 shareholder. It replaced the saved workspace.');
      const ws = await store.load();
      expect(ws.isSample).toBe(false);
      expect(ws.company).toEqual({ name: 'Handmade Co', currency: 'GBP', stage: undefined });
      expect(ws.runway.cash).toBe(123_456);
      expect(ws.runway.horizonMonths).toBe(36);
      expect(ws.metrics).toEqual({ mrr: 0 });
      expect(ws.pipeline).toEqual({ target: null, investors: [] });
      expect(ws.updates).toEqual({ draft: null, sent: [] });
    } finally {
      await close();
    }
  });

  it('leaves out rows that cannot be read and lists every one of them, then saves the rest', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close, store } = await connect(home);
    try {
      const json = JSON.stringify({
        version: 1,
        company: { name: 'Partly Valid', currency: 'USD' },
        runway: { cash: 10_000, hires: [{ month: 1, monthlyCost: 1_000, title: 'Ok' }, 'oops'], raises: [{}] },
        capTable: {
          holders: [{ name: 'Ada', shares: 100 }, { shares: 5 }, { name: 7 }],
          safes: [{ investor: 'Angel', amount: 1000 }, { amount: 500 }],
          optionGrants: [{ holder: 'Alice', shares: 10 }, {}],
        },
        pipeline: { investors: [{ name: 'Priya' }, { firm: 'No name' }] },
        updates: { sent: [{ date: '2026-11-01', period: 'Nov', text: 'x' }] },
      });
      const imp = await call('import_workspace', { json, save: true });
      expect(imp.isError).toBeFalsy();
      const text = textOf(imp);
      expect(text).toContain('Left out: 2 of 3 shareholder rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(text).toContain('Left out: 1 of 2 SAFE rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(text).toContain('Left out: 1 of 2 option grant rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(text).toContain('Left out: 1 of 2 hire rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(text).toContain('Left out: 1 of 1 raise row in the file could not be read (or is beyond the limit saved in one file) and was left out.');
      expect(text).toContain('Left out: 1 of 2 investor rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(text).toContain('Left out: 1 of 1 sent update row in the file could not be read (or is beyond the limit saved in one file) and was left out.');
      expect(imp.structuredContent.workspaceImport.dropped).toEqual([
        { label: 'shareholder', total: 3, dropped: 2 },
        { label: 'option grant', total: 2, dropped: 1 },
        { label: 'SAFE', total: 2, dropped: 1 },
        { label: 'hire', total: 2, dropped: 1 },
        { label: 'raise', total: 1, dropped: 1 },
        { label: 'investor', total: 2, dropped: 1 },
        { label: 'sent update', total: 1, dropped: 1 },
      ]);
      const ws = await store.load();
      expect(ws.capTable.holders).toEqual([{ id: ws.capTable.holders![0]!.id, name: 'Ada', kind: 'other', shares: 100 }]);
      expect(ws.capTable.safes).toEqual([{ id: ws.capTable.safes![0]!.id, investor: 'Angel', amount: 1_000, kind: 'post-money', cap: 0, discountPct: 0 }]);
      expect(ws.pipeline.investors.map((i) => i.name)).toEqual(['Priya']);
      expect(ws.updates!.sent).toEqual([]);
      expect(ws.runway.hires!.map((h) => h.title)).toEqual(['Ok']);
      expect(ws.runway.raises).toEqual([]);
    } finally {
      await close();
    }
  });

  it('saves an exported sample file as the sample and says so', async () => {
    const homeA = path.join(tmp(), 'a');
    const homeB = path.join(tmp(), 'b');
    const a = await connect(homeA);
    const b = await connect(homeB);
    try {
      const json = resourceOf(await a.call('export_workspace'))!.text!;
      const imp = await b.call('import_workspace', { json, save: true });
      expect(imp.isError).toBeFalsy();
      expect(textOf(imp)).toContain('The file is the bundled sample company (it was exported from the sample)');
      expect(imp.structuredContent.workspaceImport.isSample).toBe(true);
      expect(JSON.parse(readFileSync(path.join(homeB, 'workspace.json'), 'utf8')).isSample).toBe(true);
    } finally {
      await a.close();
      await b.close();
    }
  });
});

describe('import_workspace refuses what is not a workspace file and changes nothing', () => {
  const cases: Array<[string, string, RegExp]> = [
    ['not JSON', '{ nope', /Nothing was imported or changed\.\nThat is not valid JSON: /],
    ['an array', '[{"company":{}}]', /This is not a FounderKit workspace file: the file must be a JSON object/],
    ['a string', '"workspace"', /This is not a FounderKit workspace file: the file must be a JSON object/],
    ['no sections', '{"hello":"world"}', /This is not a FounderKit workspace file: it has no company, runway, cap table or metrics section\./],
    ['version 2', '{"version":2,"company":{"name":"Future"}}', /This workspace file has version 2; this FounderKit reads version 1\./],
    ['a section that is an array', '{"company":{"name":"X"},"capTable":[]}', /The capTable section must be a JSON object \(found an array\)\./],
    ['a section that is a string', '{"company":{"name":"X"},"runway":"oops"}', /The runway section must be a JSON object \(found a string\)\./],
    ['a null section', '{"company":null}', /The company section must be a JSON object \(found null\)\./],
    ['a number section', '{"company":{"name":"X"},"metrics":5}', /The metrics section must be a JSON object \(found a number\)\./],
  ];

  for (const [label, json, message] of cases) {
    it(`refuses ${label} with save=true and leaves the saved workspace byte for byte the same`, async () => {
      const home = path.join(tmp(), 'home');
      const { call, close, store } = await connect(home);
      try {
        await seedAcme(store);
        const before = readFileSync(path.join(home, 'workspace.json'), 'utf8');
        const res = await call('import_workspace', { json, save: true });
        expect(res.isError).toBe(true);
        expect(textOf(res)).toMatch(message);
        expect(res.structuredContent.workspaceImport.ok).toBe(false);
        expect(res.structuredContent.workspaceImport.errors.length).toBeGreaterThan(0);
        expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
      } finally {
        await close();
      }
    });
  }

  it('refuses an empty json and an unknown field at the schema level', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      const empty = await call('import_workspace', { json: '' });
      expect(empty.isError).toBe(true);
      const unknown = await call('import_workspace', { json: '{}', force: true });
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toContain('Unknown field force');
      expect(existsSync(path.join(home, 'workspace.json'))).toBe(false);
    } finally {
      await close();
    }
  });

  it('refuses an export cut off at any point with save=true and leaves the saved workspace byte for byte the same', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close, store } = await connect(home);
    try {
      await seedAcme(store);
      const before = readFileSync(path.join(home, 'workspace.json'), 'utf8');
      const exported = resourceOf(await call('export_workspace'))!.text!;
      const trimmed = exported.replace(/\n$/, '');
      const cuts = [1, 2, Math.floor(trimmed.length * 0.3), Math.floor(trimmed.length * 0.6), trimmed.length - 2, trimmed.length - 1];
      for (const cut of cuts) {
        const res = await call('import_workspace', { json: trimmed.slice(0, cut), save: true });
        expect(res.isError, `cut at ${cut}`).toBe(true);
        expect(textOf(res)).toMatch(/^Nothing was imported or changed\.\n/);
        expect(textOf(res)).toMatch(/That is not valid JSON: /);
        // No stack trace in the refusal, and the saved file never moved.
        expect(textOf(res)).not.toMatch(/\n\s+at |Error:.*\n/);
        expect(res.structuredContent.workspaceImport.ok).toBe(false);
        expect(readFileSync(path.join(home, 'workspace.json'), 'utf8'), `cut at ${cut}`).toBe(before);
      }
    } finally {
      await close();
    }
  });

  it('accepts a workspace file saved with a UTF-8 BOM (Windows Notepad) and CRLF line endings, and strips the BOM on save', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close, store } = await connect(home);
    try {
      await seedAcme(store);
      const exported = resourceOf(await call('export_workspace'))!.text!;
      const bomCrlf = `\uFEFF${exported.replace(/\n/g, '\r\n')}`;
      await store.update((w) => {
        Object.assign(w, repairWorkspace({ company: { name: 'Blank Co', currency: 'USD' } }));
      });
      const preview = await call('import_workspace', { json: bomCrlf, save: false });
      expect(preview.isError).toBeFalsy();
      expect(textOf(preview)).toContain('Preview, nothing saved yet.');
      expect(textOf(preview)).toContain('This workspace file holds Acme Robotics (USD, seed): 2 shareholders, 1 option grant, 1 SAFE, 1 convertible note, 1 hire, 1 raise, 1 one-off cost, 1 investor, 1 sent update.');
      // The preview wrote nothing: still empty.
      const previewed = JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8'));
      expect(previewed.capTable.holders).toEqual([]);
      const saved = await call('import_workspace', { json: bomCrlf, save: true });
      expect(saved.isError).toBeFalsy();
      expect(textOf(saved)).toContain('Imported Acme Robotics (USD, seed) from the workspace file');
      const onDisk = readFileSync(path.join(home, 'workspace.json'));
      expect(onDisk[0]).toBe('{'.charCodeAt(0)); // no BOM written back
      const ws = JSON.parse(onDisk.toString('utf8'));
      expect(ws.company.name).toBe('Acme Robotics');
      expect(ws.capTable.holders.map((h: { name: string }) => h.name)).toEqual(['Ada Lovelace', 'Seed Fund']);
      expect(ws.updates.sent).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it('leaves out rows with an empty name or investor and lists each one, then saves the rest', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close, store } = await connect(home);
    try {
      const json = JSON.stringify({
        version: 1,
        company: { name: 'Blank Rows', currency: 'USD' },
        capTable: {
          holders: [{ name: 'Ada', shares: 100 }, { name: '', shares: 50 }],
          safes: [{ investor: '', amount: 1_000 }, { investor: 'Angel', amount: 2_000 }],
          notes: [{ investor: '', principal: 500 }, { investor: 'Note holder', principal: 1_000 }],
        },
      });
      const preview = await call('import_workspace', { json, save: false });
      expect(preview.isError).toBeFalsy();
      expect(textOf(preview)).toContain('Preview, nothing saved yet.');
      expect(textOf(preview)).toContain('Left out: 1 of 2 shareholder rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(textOf(preview)).toContain('Left out: 1 of 2 SAFE rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(textOf(preview)).toContain('Left out: 1 of 2 convertible note rows in the file could not be read (or are beyond the limit saved in one file) and were left out.');
      expect(existsSync(path.join(home, 'workspace.json'))).toBe(false); // preview wrote nothing
      expect(preview.structuredContent.workspaceImport.dropped).toEqual([
        { label: 'shareholder', total: 2, dropped: 1 },
        { label: 'SAFE', total: 2, dropped: 1 },
        { label: 'convertible note', total: 2, dropped: 1 },
      ]);
      const saved = await call('import_workspace', { json, save: true });
      expect(saved.isError).toBeFalsy();
      const ws = await store.load();
      expect(ws.capTable.holders.map((h) => h.name)).toEqual(['Ada']);
      expect((ws.capTable.safes ?? []).map((s) => s.investor)).toEqual(['Angel']);
      expect((ws.capTable.notes ?? []).map((n) => n.investor)).toEqual(['Note holder']);
    } finally {
      await close();
    }
  });

  it('drops rows the repair cannot read: droppedRows counts them per list', () => {
    const file = { capTable: { holders: [{ name: 'A' }, { shares: 1 }], safes: 'x' }, pipeline: { investors: [{ name: 'P' }, {}] } };
    expect(droppedRows(file, repairWorkspace(file))).toEqual([
      { label: 'shareholder', total: 2, dropped: 1 },
      { label: 'investor', total: 2, dropped: 1 },
    ]);
  });
});

describe('import_workspace after a corrupt workspace file', () => {
  it('replaces an unreadable workspace.json and keeps the corrupt copy aside', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close } = await connect(home);
    try {
      // A corrupt file: the store shows the sample in memory until a save; the import is that save.
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, 'workspace.json'), '{ not json');
      const json = JSON.stringify({ company: { name: 'Fresh Start', currency: 'USD' }, runway: { cash: 42_000 } });
      const res = await call('import_workspace', { json, save: true });
      expect(res.isError).toBeFalsy();
      expect(JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8')).company.name).toBe('Fresh Start');
      // The store moved the unreadable file aside rather than overwriting it.
      const kept = readdirSync(home).filter((n) => n.startsWith('workspace.json.corrupt-'));
      expect(kept).toHaveLength(1);
      expect(readFileSync(path.join(home, kept[0]!), 'utf8')).toBe('{ not json');
    } finally {
      await close();
    }
  });

  it('cleans a partial temp file left by a crashed save on the next import save, and writes a whole valid file', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close, store } = await connect(home);
    try {
      await seedAcme(store);
      // A save that died between writing its temp file and renaming it: half a JSON document beside the good file.
      const leftover = saveTempFile(path.join(home, 'workspace.json'), 2 ** 30 + 7, lockMachine(), 'ab12cd34');
      writeFileSync(leftover, '{"version":1,"company":{"name":"Half');
      // A preview reads and removes nothing.
      const preview = await call('import_workspace', { json: JSON.stringify({ company: { name: 'After Crash', currency: 'USD' } }), save: false });
      expect(preview.isError).toBeFalsy();
      expect(existsSync(leftover)).toBe(true);
      expect(JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8')).company.name).toBe('Acme Robotics');
      const saved = await call('import_workspace', { json: JSON.stringify({ company: { name: 'After Crash', currency: 'USD' } }), save: true });
      expect(saved.isError).toBeFalsy();
      expect(existsSync(leftover)).toBe(false);
      expect(readdirSync(home)).toEqual(['workspace.json']);
      expect(JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8')).company.name).toBe('After Crash');
    } finally {
      await close();
    }
  });
});
