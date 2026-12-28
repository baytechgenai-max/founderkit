/**
 * Reading writes nothing (round 13, logs/2026-12-21-r13-readonly.md).
 *
 * `founder_dashboard`, `export_ocf`, `export_summary` and `fk_get_state` are annotated `readOnlyHint: true`, and a host
 * may run them without asking. They used to write the sample company to disk on a machine with no
 * workspace (creating ~/.founderkit), and a read of an unparseable file moved it aside. Now every read
 * path, including the read-only calls of the tools that can also write (no arguments, or save=false),
 * leaves the workspace folder exactly as it was: no folder or file created, existing files byte for
 * byte the same with the same mtime. The sample lives in memory until the first save, which writes it
 * with that save's change, as before.
 *
 * The read-only tools are taken from the server's own tools/list, so a tool added later with
 * readOnlyHint true is checked without anyone remembering to add it here.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterAll, describe, expect, it } from 'vitest';
import { createFounderKitServer } from '../src/server';
import { ADOPTED_NOTE, SAMPLE_COMPANY_NAME, Store, emptyWorkspace, sectionRevisions, type Workspace } from '../src/store';

const here = path.dirname(fileURLToPath(import.meta.url));
const OLD_FILE = path.join(here, 'fixtures', 'workspace-0.1.json');
const VIEWS = ['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update'] as const;

const roots: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-readonly-'));
  roots.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

type Result = { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: Record<string, any> };

async function connect(home: string) {
  const server = createFounderKitServer({ store: new Store(home), html: async () => '<!doctype html><html></html>' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'readonly-test', version: '0.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Result> => {
    const result = (await client.callTool({ name, arguments: args })) as Result;
    expect({ name, args, error: result.isError ? result.content[0]?.text : undefined }).toEqual({ name, args, error: undefined });
    return result;
  };
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { client, call, close };
}

/**
 * Every call that only reads: each readOnlyHint tool from tools/list (with its arguments, when it
 * needs some), the view's reload (fk_get_state for each view, as the view refreshes), the UI resource,
 * and the read-only calls of tools that can write (no arguments opens the view; save=false is a what-if).
 */
async function readEverything(home: string): Promise<string[]> {
  const { client, call, close } = await connect(home);
  const called: string[] = [];
  try {
    const { tools } = await client.listTools();
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true);
    // The read-only tools there are today; a new one is picked up by the loop below.
    expect(readOnly.map((t) => t.name).sort()).toEqual(expect.arrayContaining(['cap_table_audit', 'cap_table_diff', 'cofounder_split', 'compare_runway_plans', 'equity_grant_planner', 'exit_scenarios', 'export_financials_csv', 'export_investor_update', 'export_ocf', 'export_summary', 'export_workspace', 'fk_get_state', 'founder_dashboard', 'hiring_plan', 'investor_returns', 'round_forecast', 'round_scenarios', 'runway_table', 'safe_scenarios', 'starter_scenarios', 'term_sheet_draft', 'vesting_schedule']));
    const argsFor: Record<string, Record<string, unknown>> = {
      exit_scenarios: { exitPrices: [10_000_000] },
      investor_returns: { exitPrices: [10_000_000] },
      round_scenarios: { raise: 6_000_000, preMoneys: [24_000_000] },
      round_forecast: { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] },
      compare_runway_plans: { a: {}, b: { hires: [{ month: 1, monthlyCost: 10_000 }] } },
      hiring_plan: { hires: [{ role: 'Engineer', salary: 10_000, start: 2 }], months: 6 },
      runway_table: { months: 6, hires: [{ month: 2, monthlyCost: 10_000 }] },
      term_sheet_draft: { preMoney: 24_000_000, investment: 6_000_000 },
      export_financials_csv: { kind: 'all' },
      cofounder_split: { cofounders: [{ name: 'Ana', scores: { role: 3 } }, { name: 'Ben', scores: { role: 1 } }] },
      equity_grant_planner: { grants: [{ name: 'CTO', pct: 2 }] },
    };
    for (const t of readOnly) {
      const required = (t.inputSchema as { required?: string[] }).required ?? [];
      const want = t.name === 'exit_scenarios' || t.name === 'investor_returns' ? ['exitPrices'] : t.name === 'round_scenarios' ? ['raise', 'preMoneys'] : t.name === 'round_forecast' ? ['rounds'] : t.name === 'compare_runway_plans' ? ['a', 'b'] : t.name === 'term_sheet_draft' ? ['preMoney', 'investment'] : t.name === 'export_financials_csv' ? ['kind'] : t.name === 'cofounder_split' ? ['cofounders'] : t.name === 'equity_grant_planner' ? ['grants'] : [];
      expect({ tool: t.name, required }).toEqual({ tool: t.name, required: want });
      await call(t.name, argsFor[t.name] ?? {});
      called.push(t.name);
    }
    for (const view of VIEWS) await call('fk_get_state', { view });
    await call('export_ocf', { format: 'files' });
    const { resources } = await client.listResources();
    for (const r of resources) await client.readResource({ uri: r.uri });
    // Tools that can write, called so that they do not.
    for (const name of ['runway_simulator', 'cap_table_modeler', 'saas_metrics_scorecard', 'fundraising_pipeline', 'set_company_profile', 'import_financials', 'import_stripe', 'investor_update', 'compare_term_sheets']) {
      if (tools.some((t) => t.name === name)) await call(name, {});
    }
    await call('import_subscriptions', { source: 'paddle' });
    await call('runway_simulator', { cash: 123_456, monthlyPayroll: 40_000, save: false });
    await call('saas_metrics_scorecard', { mrr: 9_000, customers: 30, save: false });
    await call('cap_table_modeler', { holders: [{ name: 'Ada', kind: 'founder', shares: 1_000_000 }], save: false });
    await call('starter_scenarios', { id: 'seed-round' });
  } finally {
    await close();
  }
  return called;
}

/** Every entry under `dir` (recursively): its name, kind, bytes and mtime. Null when `dir` does not exist. */
function snapshot(dir: string): Record<string, { kind: string; bytes?: string; mtimeMs: number }> | null {
  if (!existsSync(dir)) return null;
  const out: Record<string, { kind: string; bytes?: string; mtimeMs: number }> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = path.join(at, name);
      const st = statSync(full);
      const rel = path.relative(dir, full);
      if (st.isDirectory()) {
        out[rel] = { kind: 'dir', mtimeMs: st.mtimeMs };
        walk(full);
      } else {
        out[rel] = { kind: 'file', bytes: readFileSync(full).toString('base64'), mtimeMs: st.mtimeMs };
      }
    }
  };
  walk(dir);
  return out;
}

/** Sets the folder's and every file's times a day back, so a rewrite with the same bytes still shows. */
function ageFiles(dir: string): void {
  const then = new Date(Date.now() - 86_400_000);
  for (const name of readdirSync(dir)) utimesSync(path.join(dir, name), then, then);
  utimesSync(dir, then, then);
}

describe('reading writes nothing', () => {
  it('on a machine with no workspace: every read path creates no folder and no file', async () => {
    const parent = tmp();
    const home = path.join(parent, '.founderkit');
    const called = await readEverything(home);
    expect(called.length).toBeGreaterThanOrEqual(3);
    expect(existsSync(home)).toBe(false);
    expect(readdirSync(parent)).toEqual([]);
  });

  for (const [label, prepare] of [
    [
      'a saved workspace',
      async (home: string) => {
        await new Store(home).update((w) => void (w.runway.cash = 777_000));
      },
    ],
    [
      'the sample, saved by an older version on its first read',
      async (home: string) => {
        await new Store(home).update(() => undefined);
      },
    ],
    [
      'a workspace file from FounderKit 0.1 (migrated in memory on read)',
      async (home: string) => {
        mkdirSync(home, { recursive: true });
        copyFileSync(OLD_FILE, path.join(home, 'workspace.json'));
      },
    ],
    [
      'a file that cannot be parsed',
      async (home: string) => {
        mkdirSync(home, { recursive: true });
        writeFileSync(path.join(home, 'workspace.json'), '{ not json');
      },
    ],
  ] as const) {
    it(`with ${label}: every read path leaves the folder byte for byte as it was, mtimes included`, async () => {
      const home = path.join(tmp(), 'home');
      await prepare(home);
      ageFiles(home);
      const before = snapshot(home);
      expect(Object.keys(before ?? {})).toEqual(['workspace.json']);
      await readEverything(home);
      expect(snapshot(home)).toEqual(before);
    });
  }
});

describe('the first save writes the sample the reads showed, with the change', () => {
  it("from the view: the rows keep the ids the reads showed, and the sample is adopted in place as before", async () => {
    const home = path.join(tmp(), 'home');
    const { call, close } = await connect(home);
    try {
      const shown = (await call('founder_dashboard')).structuredContent!;
      // Reads agree with each other (same ids, dates and revisions), as they did when the first read saved the sample.
      const again = (await call('fk_get_state', { view: 'runway' })).structuredContent!;
      expect(again.workspace).toEqual(shown.workspace);
      expect(again.revisions).toEqual(shown.revisions);
      expect(existsSync(home)).toBe(false);

      const ws = shown.workspace as Workspace;
      expect(ws.isSample).toBe(true);
      const hire = ws.runway.hires![0]!;
      const saved = await call('fk_save_section', {
        section: 'runway',
        rows: [{ op: 'delete', list: 'hires', id: hire.id, base: hire }],
        expectedRevision: shown.revisions.runway,
        view: 'runway',
      });
      expect(saved.content[0]!.text).toContain(ADOPTED_NOTE);

      const onDisk = JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8')) as Workspace;
      // What the old first read would have saved, with this edit and the adoption applied.
      const expected = structuredClone(ws);
      expected.runway.hires = expected.runway.hires!.filter((h) => h.id !== hire.id);
      expected.isSample = false;
      expected.company.name = emptyWorkspace().company.name;
      expected.updates!.sent = expected.updates!.sent.filter((u) => !u.sample);
      expect(ws.company.name).toBe(SAMPLE_COMPANY_NAME);
      expect({ ...onDisk, updatedAt: '' }).toEqual(JSON.parse(JSON.stringify({ ...expected, updatedAt: '' })));
      expect(sectionRevisions(onDisk).capTable).toBe(shown.revisions.capTable);
      expect(sectionRevisions(onDisk).pipeline).toBe(shown.revisions.pipeline);
      if (process.platform !== 'win32') expect(statSync(path.join(home, 'workspace.json')).mode & 0o777).toBe(0o600);
      expect(readdirSync(home)).toEqual(['workspace.json']);
    } finally {
      await close();
    }
  });

  it('from the conversation: real numbers replace the sample, as before', async () => {
    const home = path.join(tmp(), 'home');
    const { call, close } = await connect(home);
    try {
      await call('founder_dashboard');
      expect(existsSync(home)).toBe(false);
      const res = await call('runway_simulator', { cash: 900_000, monthlyPayroll: 75_000 });
      expect(res.content[0]!.text).toContain('Sample data was replaced');
      const onDisk = JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8')) as Workspace;
      expect(onDisk.isSample).toBe(false);
      expect(onDisk.runway.cash).toBe(900_000);
      expect(onDisk.pipeline.investors).toHaveLength(0);
    } finally {
      await close();
    }
  });
});
