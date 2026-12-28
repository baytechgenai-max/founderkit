/** Drives the real server over stdio, the same way an MCP host does. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { largeWorkspace } from './fixtures/large-workspace';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..');
const entry = path.join(here, '..', 'src', 'index.ts');
const home = mkdtempSync(path.join(os.tmpdir(), 'fk-e2e-'));
const workspaceFile = path.join(home, 'workspace.json');

interface RpcMessage {
  id?: number;
  result?: any;
  error?: { message: string };
}

let child: ChildProcessWithoutNullStreams;
let buffer = '';
let nextId = 1;
const pending = new Map<number, (msg: RpcMessage) => void>();

// No per-request clock: starting the server from source (tsx) took over 10 s at load averages of 30 to
// 40 (review 2026-12-13), and a 10 s reply deadline turned the gate red on a busy machine. A server that
// exits fails every pending request at once (with its exit code and stderr); a server that hangs is
// caught by the test timeout in vitest.config.mjs, a ceiling for hangs, not a speed budget.
let exited: Error | null = null;
let stderr = '';

function rpc(method: string, params?: unknown): Promise<any> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    if (exited) return reject(exited);
    pending.set(id, (msg) => {
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

const tool = (name: string, args: Record<string, unknown> = {}): Promise<any> =>
  rpc('tools/call', { name, arguments: args });
const onDisk = (): any => JSON.parse(readFileSync(workspaceFile, 'utf8'));

beforeAll(async () => {
  child = spawn(process.execPath, ['--import', 'tsx', entry], {
    cwd: repoRoot,
    env: { ...process.env, FOUNDERKIT_HOME: home },
  });
  child.stderr.on('data', (chunk: Buffer) => void (stderr = (stderr + chunk.toString('utf8')).slice(-4000)));
  child.on('exit', (code, signal) => {
    const err = new Error(`the server exited (${signal ?? code}) before answering. stderr: ${stderr.trim().slice(-1000)}`);
    exited = err;
    for (const [id, settle] of pending) {
      pending.delete(id);
      settle({ error: { message: err.message } });
    }
  });
  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
      if (!line) continue;
      const msg = JSON.parse(line) as RpcMessage;
      if (typeof msg.id === 'number') {
        pending.get(msg.id)?.(msg);
        pending.delete(msg.id);
      }
    }
  });
  const init = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '0' },
  });
  expect(init.serverInfo.name).toBe('founderkit');
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
});

afterAll(() => {
  child?.kill();
});

describe('founderkit server over stdio', () => {
  it('lists tools with UI metadata and hides view-only tools from the model', async () => {
    const { tools } = await rpc('tools/list');
    const byName = new Map<string, any>(tools.map((t: any) => [t.name, t]));
    for (const name of ['founder_dashboard', 'runway_simulator', 'cap_table_modeler', 'saas_metrics_scorecard', 'fundraising_pipeline', 'upsert_investor']) {
      expect(byName.get(name)?._meta?.ui?.resourceUri, name).toBe('ui://founderkit/app.html');
    }
    expect(byName.get('fk_save_section')._meta.ui.visibility).toEqual(['app']);
    expect(byName.get('fk_import_holders')._meta.ui.visibility).toEqual(['app']);
    expect(byName.get('founder_dashboard')._meta.ui.visibility).toBeUndefined();
  });

  it('bounds every string and list in every input schema (mcp-app-check "input limits")', async () => {
    const { tools } = await rpc('tools/list');
    const unbounded: string[] = [];
    const walk = (s: any, at: string): void => {
      if (!s || typeof s !== 'object') return;
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (types.includes('string') && s.maxLength === undefined && s.enum === undefined && s.const === undefined) unbounded.push(at);
      if (types.includes('array') && s.maxItems === undefined) unbounded.push(at);
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${at}.${k}`);
      if (s.items) walk(s.items, `${at}[]`);
      for (const key of ['anyOf', 'oneOf', 'allOf']) for (const sub of s[key] ?? []) walk(sub, at);
      if (s.additionalProperties && typeof s.additionalProperties === 'object') walk(s.additionalProperties, `${at}.*`);
    };
    for (const t of tools) walk(t.inputSchema, t.name);
    // upsert_investor.lastContact and nextStepBy were bounded only by their date pattern.
    expect(unbounded).toEqual([]);
  });

  it('annotates every tool accurately: local-only, read-only only where nothing is written, destructive only where data is removed', async () => {
    const { tools } = await rpc('tools/list');
    expect(tools).toHaveLength(41);
    // [readOnly, destructive, idempotent] per tool. Strict reading (2026-12-11): every tool that can write is
    // destructive; the two read-only tools are not. A proposal to relax this waits for the owner (2026-12-20 record).
    const expected: Record<string, [boolean, boolean, boolean]> = {
      founder_dashboard: [true, false, true],
      fk_get_state: [true, false, true],
      runway_simulator: [false, true, true],
      cap_table_modeler: [false, true, true],
      compare_term_sheets: [false, true, true],
      exit_scenarios: [true, false, true],
      investor_returns: [true, false, true],
      round_scenarios: [true, false, true],
      round_forecast: [true, false, true],
      compare_runway_plans: [true, false, true],
      runway_table: [true, false, true],
      hiring_plan: [true, false, true],
      vesting_schedule: [true, false, true],
      cap_table_diff: [true, false, true],
      cap_table_audit: [true, false, true],
      safe_scenarios: [true, false, true],
      cofounder_split: [true, false, true],
      equity_grant_planner: [true, false, true],
      term_sheet_draft: [true, false, true],
      starter_scenarios: [true, false, true],
      saas_metrics_scorecard: [false, true, true],
      fundraising_pipeline: [false, true, true],
      set_company_profile: [false, true, true],
      fk_save_section: [false, true, true],
      upsert_investor: [false, true, false],
      fk_save_investor: [false, true, false],
      investor_update: [false, true, false],
      remove_investor: [false, true, true],
      reset_workspace: [false, true, true],
      fk_import_holders: [false, true, false],
      import_financials: [false, true, true],
      import_stripe: [false, true, true],
      import_subscriptions: [false, true, true],
      export_ocf: [true, false, true],
      export_cap_table_csv: [true, false, true],
      export_financials_csv: [true, false, true],
      import_cap_table_csv: [false, true, true],
      export_summary: [true, false, true],
      export_investor_update: [true, false, true],
      export_workspace: [true, false, true],
      import_workspace: [false, true, true],
    };
    const got = Object.fromEntries(
      tools.map((t: any) => [t.name, [t.annotations?.readOnlyHint, t.annotations?.destructiveHint, t.annotations?.idempotentHint]]),
    );
    expect(got).toEqual(expected);
    for (const t of tools) {
      expect(t.annotations?.openWorldHint, t.name).toBe(false);
      expect(t.title, t.name).toBeTruthy();
    }
    const byName = new Map<string, any>(tools.map((t: any) => [t.name, t]));
    // Model-facing inputs are closed, so hosts and models see that unknown fields are not accepted.
    expect(byName.get('cap_table_modeler').inputSchema.additionalProperties).toBe(false);
    expect(byName.get('cap_table_modeler').inputSchema.properties.safes.items.additionalProperties).toBe(false);
    expect(byName.get('cap_table_modeler').description).toContain('replace the saved list');
    // QA round 23: the description names pay-to-play and that secondaries replace the saved list.
    expect(byName.get('cap_table_modeler').description).toContain('pay-to-play');
    expect(byName.get('cap_table_modeler').description).toContain('secondaries each replace the saved list');
    // QA round 25: the dissolution wording is qualified for before a priced round (after it the split is a sale's).
    expect(byName.get('cap_table_modeler').description).toContain('before a priced round each SAFE holder is paid its Purchase Amount back');
    expect(byName.get('cap_table_modeler').description).toContain("the split is the same as a sale's");
    // Round 27: before a priced round a note is repaid its principal plus interest accrued to exitDate.
    expect(byName.get('cap_table_modeler').description).toContain('plus interest accrued to exitDate when given');
    expect(byName.get('cap_table_modeler').description).toContain('Pass exitDate (YYYY-MM-DD, the date the exit closes) with exitValue');
    // Round 25: option grants and exercise are named, and optionGrants replaces the saved grants; round 29 adds vesting.
    expect(byName.get('cap_table_modeler').description).toContain('option grants, vesting and exercise');
    expect(byName.get('cap_table_modeler').description).toContain('optionGrants replaces the saved grants');
    expect(byName.get('runway_simulator').description).toContain('replace the saved list');
    // QA round 29: the descriptions name afterRound and the exercise cash carried into the runway and the exit.
    expect(byName.get('cap_table_modeler').description).toContain('afterRound: true');
    expect(byName.get('cap_table_modeler').description).toContain("into the exit's company proceeds");
    expect(byName.get('cap_table_modeler').description).toContain('in a dissolution the exercise cash already received is part of the amount left to distribute');
    expect(byName.get('runway_simulator').description).toContain('includes the cash the company received from option exercises');
    // QA round 43: the safe_scenarios description states the preMoneys schema bounds (1 to 10), not "5 to 10".
    const safeScenarios = byName.get('safe_scenarios');
    const preMoneys = safeScenarios.inputSchema.properties.preMoneys;
    expect(preMoneys.minItems).toBe(1);
    expect(preMoneys.maxItems).toBe(10);
    expect(safeScenarios.description).toContain(`across ${preMoneys.minItems} to ${preMoneys.maxItems} next-round pre-money valuations`);
    expect(safeScenarios.description).toContain(`preMoneys: ${preMoneys.minItems} to ${preMoneys.maxItems} positive next-round pre-money valuations`);
    expect(safeScenarios.description).not.toContain('5 to 10');
  });

  it('serves the UI resource with the MCP Apps mime type', async () => {
    const { resources } = await rpc('resources/list');
    expect(resources[0].uri).toBe('ui://founderkit/app.html');
    const read = await rpc('resources/read', { uri: 'ui://founderkit/app.html' });
    expect(read.contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect(read.contents[0].text.length).toBeGreaterThan(100);
  });

  it('offers prompts that point the model at the right tools', async () => {
    const { prompts } = await rpc('prompts/list');
    const names = prompts.map((p: { name: string }) => p.name);
    expect(names).toEqual(expect.arrayContaining(['startup-review', 'raise-readiness', 'term-sheet-what-if']));
    const review = await rpc('prompts/get', { name: 'startup-review' });
    expect(review.messages[0].content.text).toContain('founder_dashboard');
    const sheet = await rpc('prompts/get', {
      name: 'term-sheet-what-if',
      arguments: { preMoney: '30000000', investment: '5000000', poolPct: '12' },
    });
    expect(sheet.messages[0].content.text).toContain('pre-money 30000000');
    expect(sheet.messages[0].content.text).toContain('save=false');
    // 2026-12-20: the comparison prompt points at compare_term_sheets and asks for every money term.
    expect(names).toContain('compare-term-sheets');
    const compare = await rpc('prompts/get', { name: 'compare-term-sheets' });
    const text = compare.messages[0].content.text as string;
    expect(text).toContain('compare_term_sheets');
    for (const term of ['liquidation preference multiple', 'participating', 'option pool after the round', 'pay-to-play', 'counter-offer']) expect(text).toContain(term);
  });

  it('starts on sample data and says so to the model', async () => {
    const res = await tool('founder_dashboard');
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('SAMPLE data');
    expect(res.structuredContent.view).toBe('overview');
    expect(res.structuredContent.workspace.isSample).toBe(true);
  });

  it('does not save a what-if scenario', async () => {
    const before = existsSync(workspaceFile) ? readFileSync(workspaceFile, 'utf8') : null;
    const res = await tool('runway_simulator', { cash: 123_456, save: false });
    expect(res.structuredContent.draft).toBe(true);
    expect(res.structuredContent.workspace.runway.cash).toBe(123_456);
    expect(res.structuredContent.workspace.isSample).toBe(false); // a what-if on the sample starts blank
    // Nothing written: on a first run there is still no file (reads keep the sample in memory).
    expect(existsSync(workspaceFile) ? readFileSync(workspaceFile, 'utf8') : null).toBe(before);
  });

  it('replaces the sample company once real numbers arrive', async () => {
    const res = await tool('runway_simulator', { cash: 900_000, monthlyPayroll: 75_000 });
    expect(res.content[0].text).toContain('Sample data was replaced');
    expect(res.content[0].text).toContain('12.0 months');
    const ws = onDisk();
    expect(ws.isSample).toBe(false);
    expect(ws.runway.cash).toBe(900_000);
    expect(ws.pipeline.investors).toHaveLength(0);
  });

  it('adds an investor, then updates the same one by name', async () => {
    const first = await tool('upsert_investor', { name: 'Priya Raman', firm: 'Northwind', stage: 'meeting', checkSize: 500_000 });
    expect(first.structuredContent.view).toBe('pipeline');
    const second = await tool('upsert_investor', { name: 'priya raman', stage: 'committed' });
    expect(second.content[0].text).toContain('Committed');
    const investors = onDisk().pipeline.investors;
    expect(investors).toHaveLength(1);
    expect(investors[0].stage).toBe('committed');
    expect(investors[0].firm).toBe('Northwind');
    expect(investors[0].lastContact).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    expect(second.structuredContent.focusInvestor).toBe(investors[0].id);
  });

  it('saves edits made in the view and rejects invalid ones', async () => {
    const ok = await tool('fk_save_section', { section: 'metrics', data: { mrr: 40_000, churnedMrr: 500 }, view: 'metrics' });
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent.view).toBe('metrics');
    expect(onDisk().metrics.mrr).toBe(40_000);
    const bad = await tool('fk_save_section', { section: 'runway', data: { cash: 'lots' } });
    expect(bad.isError).toBe(true);
    expect(onDisk().runway.cash).toBe(900_000);
  });

  it('saves planned hires and cash events from the view', async () => {
    const res = await tool('fk_save_section', {
      section: 'runway',
      data: {
        hires: [{ month: 2, title: 'Designer', monthlyCost: 12_000 }],
        raises: [{ month: 6, amount: 1_000_000, label: 'Seed' }],
        oneOffs: [{ month: 1, amount: 5_000, label: 'Legal' }],
      },
      view: 'runway',
    });
    expect(res.isError).toBeFalsy();
    const ws = onDisk();
    // Every saved row gets a stable id (row-level saves rely on it).
    expect(ws.runway.hires).toEqual([{ id: expect.any(String), month: 2, title: 'Designer', monthlyCost: 12_000 }]);
    expect(ws.runway.raises[0].amount).toBe(1_000_000);
    expect(ws.runway.oneOffs[0].label).toBe('Legal');
    expect(res.content[0].text).toContain('$1M of new funding');
  });

  it('saves shareholders and SAFEs from the cap table editor', async () => {
    const res = await tool('fk_save_section', {
      section: 'capTable',
      data: {
        holders: [
          { name: 'Ada', kind: 'founder', shares: 8_000_000 },
          { name: 'Grace', kind: 'founder', shares: 2_000_000 },
        ],
        safes: [{ investor: 'Angel', amount: 500_000, kind: 'post-money', cap: 5_000_000 }],
        optionsGranted: 500_000,
        optionPoolAvailable: 500_000,
      },
      view: 'captable',
    });
    expect(res.isError).toBeFalsy();
    const ws = onDisk();
    expect(ws.capTable.holders.map((h: { name: string }) => h.name)).toEqual(['Ada', 'Grace']);
    expect(ws.capTable.safes[0].cap).toBe(5_000_000);
    expect(res.content[0].text).toContain('Founders go from');
  });

  it('reports a cap table error in words instead of crashing', async () => {
    const res = await tool('cap_table_modeler', {
      holders: [{ name: 'Ada', kind: 'founder', shares: 8_000_000 }],
      safes: [{ investor: 'Greedy', amount: 10_000_000, cap: 10_000_000 }],
    });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('cannot be computed');
    const divergent = await tool('cap_table_modeler', {
      holders: [{ name: 'Ada', kind: 'founder', shares: 10_000_000 }],
      safes: [{ investor: 'Angel', amount: 2_000_000 }],
      round: { preMoney: 1_000_000, investment: 1_000_000 },
    });
    expect(divergent.isError).toBeFalsy();
    expect(divergent.content[0].text).toContain('cannot be computed');
    expect(divergent.content[0].text).not.toContain('0% fully diluted (100% dilution)');
  });

  it('rejects a misspelled SAFE field instead of saving an uncapped SAFE', async () => {
    const before = onDisk().capTable;
    const res = await tool('cap_table_modeler', {
      safes: [{ investor: 'Seed fund', amount: 1_500_000, valuationCap: 36_000_000 }],
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('safes.0');
    expect(res.content[0].text).toContain('Unknown field valuationCap');
    expect(res.content[0].text).toContain('Valid fields: id, investor, amount, kind, cap, discountPct');
    expect(onDisk().capTable).toEqual(before);
  });

  it('names the failing field when the view sends invalid data, and tolerates extra view fields', async () => {
    const bad = await tool('fk_save_section', { section: 'capTable', data: { holders: [{ name: 'Ada' }] } });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toBe('Invalid capTable data: holders.0.shares: Invalid input: expected number, received undefined');
    const extra = await tool('fk_save_section', {
      section: 'runway',
      data: { hires: [{ month: 3, monthlyCost: 9_000, title: 'Ops', uiRowKey: 'r1' }] },
    });
    expect(extra.isError).toBeFalsy();
    expect(onDisk().runway.hires).toEqual([{ id: expect.any(String), month: 3, monthlyCost: 9_000, title: 'Ops' }]);
  });

  it('tells the model to answer in text when the host has not declared MCP Apps support', async () => {
    // This test client initializes with empty capabilities, like a text-only MCP client.
    const res = await tool('founder_dashboard');
    expect(res.content[0].text).toContain('did not declare MCP Apps support');
    expect(res.content[0].text).not.toContain('The founder is looking at');
  });

  it('runs the real-data Series A fixture through the tool and reports the hand-checked numbers', async () => {
    const fixture = JSON.parse(readFileSync(path.join(repoRoot, 'code', 'test', 'fixtures', 'realdata-captable.json'), 'utf8'));
    const { holders, optionsGranted, optionPoolAvailable, safes, round } = fixture;
    const res = await tool('cap_table_modeler', { holders, optionsGranted, optionPoolAvailable, safes, round, save: false });
    expect(res.isError).toBeFalsy();
    const text: string = res.content[0].text;
    expect(text).toContain('Founders go from 80% to 53% fully diluted');
    expect(text).toContain('Series A: $10M at $40M pre-money buys 20%; post-money is $50M.');
    expect(text).toContain('SAFEs totalling $2M convert into 8.4% of the company.');
    expect(res.structuredContent.draft).toBe(true);
  });

  it('refuses to remove an investor that does not exist', async () => {
    const res = await tool('remove_investor', { name: 'Nobody' });
    expect(res.isError).toBe(true);
    expect(onDisk().pipeline.investors).toHaveLength(1);
  });

  it('resets to an empty workspace on request', async () => {
    const res = await tool('reset_workspace', { mode: 'empty' });
    expect(res.structuredContent.workspace.isSample).toBe(false);
    expect(onDisk().pipeline.investors).toHaveLength(0);
    expect(onDisk().runway.cash).toBe(0);
  });

  it('adopts the sample in place on the first view edit (key_decisions/2026-12-11-sample-semantics.md, option C)', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const sample = onDisk();
    const res = await tool('fk_save_section', { section: 'runway', data: { cash: 2_000_000 }, view: 'runway' });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('This is now your workspace');
    expect(res.content[0].text).not.toContain('SAMPLE data');
    expect(res.structuredContent.adopted).toBe(true);
    expect(res.structuredContent.workspace.isSample).toBe(false);
    const ws = onDisk();
    expect(ws.isSample).toBe(false);
    expect(ws.runway.cash).toBe(2_000_000);
    // Every other number and row is kept; only the bundled name goes.
    // (Any save writes the repaired form, which spells out `discountPct: 0` on SAFEs.)
    expect(ws.capTable).toMatchObject(sample.capTable);
    expect(ws.metrics).toEqual(sample.metrics);
    expect(ws.pipeline.investors).toEqual(sample.pipeline.investors);
    expect({ ...ws.runway, cash: sample.runway.cash }).toEqual(sample.runway);
    expect(ws.company.name).toBe('My company');
    expect(ws.company.currency).toBe(sample.company.currency);
    // The model's summary no longer calls it a sample, and the next save is a plain save.
    expect((await tool('founder_dashboard')).content[0].text).not.toContain('SAMPLE');
    const next = await tool('fk_save_section', { section: 'runway', data: { cash: 1_900_000 } });
    expect(next.content[0].text).not.toContain('This is now your workspace');
    expect(next.structuredContent.adopted).toBeUndefined();
    // Numbers from the conversation now update the adopted workspace instead of replacing it.
    const real = await tool('saas_metrics_scorecard', { mrr: 12_000 });
    expect(real.content[0].text).not.toContain('Sample data was replaced');
    expect(onDisk().runway.cash).toBe(1_900_000);
    expect(onDisk().pipeline.investors).toHaveLength(sample.pipeline.investors.length);
  });

  it('keeps a name the founder chose when adopting, and adopts from a compact reply with the company section', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    await tool('set_company_profile', { name: 'Acme Robotics' });
    const revs = (await tool('fk_get_state')).structuredContent.revisions;
    const res = await tool('fk_save_section', { section: 'metrics', data: { mrr: 50_000 }, delta: true, expectedRevision: revs.metrics });
    const sc = res.structuredContent;
    expect(sc.delta.isSample).toBe(false);
    expect(sc.adopted).toBe(true);
    // The company section rides along, so the view does not take it for a change made elsewhere.
    expect(Object.keys(sc.delta.sections).sort()).toEqual(['company', 'metrics']);
    expect(sc.delta.sections.company.name).toBe('Acme Robotics');
    expect(sc.revisions.company).toBe(revs.company);
    expect(onDisk()).toMatchObject({ isSample: false, company: { name: 'Acme Robotics' }, metrics: { mrr: 50_000 } });
  });

  it('adopts on what-if Keep, an investor save and a CSV import, but not on a refused save', async () => {
    // What-if Keep on the sample.
    await tool('reset_workspace', { mode: 'sample' });
    const whatIf = await tool('runway_simulator', { monthlyOpex: 54_321, save: false });
    expect(onDisk().isSample).toBe(true);
    const keep = await tool('fk_save_section', {
      section: 'runway',
      data: whatIf.structuredContent.workspace.runway,
      view: 'runway',
      expectedRevision: whatIf.structuredContent.revisions.runway,
      delta: true,
    });
    expect(keep.isError).toBeFalsy();
    expect(keep.structuredContent.delta.isSample).toBe(false);
    expect(onDisk()).toMatchObject({ isSample: false, runway: { monthlyOpex: 54_321 } });

    // A refused save leaves the sample as it is.
    await tool('reset_workspace', { mode: 'sample' });
    const stale = await tool('fk_save_section', { section: 'runway', data: { cash: 1 }, expectedRevision: 'not-the-revision' });
    expect(stale.isError).toBe(true);
    expect(onDisk().isSample).toBe(true);

    // An investor saved from the pipeline board.
    const inv = await tool('fk_save_investor', { name: 'Board Add', stage: 'target', base: null, delta: true });
    expect(inv.isError).toBeFalsy();
    expect(inv.structuredContent.adopted).toBe(true);
    expect(inv.structuredContent.delta.isSample).toBe(false);
    expect(inv.content[0].text).toContain('This is now your workspace');
    expect(onDisk().isSample).toBe(false);

    // A CSV import.
    await tool('reset_workspace', { mode: 'sample' });
    const imp = await tool('fk_import_holders', { csv: 'name,shares\nAda,6000000\nGrace,4000000', mode: 'replace' });
    expect(imp.isError).toBeFalsy();
    expect(imp.content[0].text).toContain('This is now your workspace');
    expect(onDisk().isSample).toBe(false);
    expect(onDisk().capTable.holders.map((h: { name: string }) => h.name)).toEqual(['Ada', 'Grace']);
  });

  it('models a metrics what-if without saving it', async () => {
    const before = onDisk().metrics.mrr;
    const res = await tool('saas_metrics_scorecard', { mrr: 999_999, save: false });
    expect(res.structuredContent.draft).toBe(true);
    expect(res.structuredContent.workspace.metrics.mrr).toBe(999_999);
    expect(onDisk().metrics.mrr).toBe(before);
  });

  it('reloads state for the view', async () => {
    const res = await tool('fk_get_state', {});
    expect(res.structuredContent.workspace.company.name).toBeTruthy();
    expect(res.structuredContent.view).toBe('overview');
    const runway = await tool('fk_get_state', { view: 'runway' });
    expect(runway.structuredContent.view).toBe('runway');
  });

  it('applies the reporting currency to summaries', async () => {
    await tool('set_company_profile', { currency: 'EUR', name: 'Acme GmbH' });
    const res = await tool('runway_simulator', { cash: 500_000, monthlyPayroll: 50_000 });
    expect(res.content[0].text).toContain('Acme GmbH');
    expect(res.content[0].text).toContain('€');
    expect(onDisk().company.currency).toBe('EUR');
  });

  it('rejects malformed dates instead of saving them', async () => {
    await tool('upsert_investor', { name: 'Date Check', stage: 'meeting' });
    const bad = await tool('upsert_investor', { name: 'Date Check', lastContact: '3 December' });
    expect(bad.isError).toBe(true);
    expect(
      onDisk().pipeline.investors.find((i: { name: string; lastContact?: string }) => i.name === 'Date Check')!
        .lastContact,
    ).not.toBe('3 December');
  });

  it('stores deadlines and flags overdue follow-ups', async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const res = await tool('upsert_investor', {
      name: 'Deadline Test',
      stage: 'diligence',
      nextStep: 'Send the deck',
      nextStepBy: past,
    });
    expect(res.content[0].text).toContain('overdue next step');
    const saved = onDisk().pipeline.investors.find((i: { name: string }) => i.name === 'Deadline Test');
    expect(saved.nextStepBy).toBe(past);
    const bad = await tool('upsert_investor', { name: 'Deadline Test', nextStepBy: 'tomorrow' });
    expect(bad.isError).toBe(true);
  });

  it('keeps investor and profile edits on the sample, and carries them into real numbers', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const added = await tool('upsert_investor', {
      name: 'Sam Rivera',
      firm: 'Test Capital',
      stage: 'meeting',
      checkSize: 500_000,
    });
    expect(added.content[0].text).toContain('SAMPLE data');
    await tool('set_company_profile', { name: 'Acme Robotics' });
    let ws = onDisk();
    expect(ws.isSample).toBe(true);
    expect(ws.runway.cash).toBe(1_450_000);
    expect(ws.pipeline.investors).toHaveLength(11);
    // Real financial numbers still retire the sample, but keep what the founder added.
    const real = await tool('runway_simulator', { cash: 900_000, monthlyPayroll: 75_000 });
    expect(real.content[0].text).toContain('Sample data was replaced');
    ws = onDisk();
    expect(ws.isSample).toBe(false);
    expect(ws.runway.cash).toBe(900_000);
    expect(ws.company.name).toBe('Acme Robotics');
    expect(ws.pipeline.investors.map((i: { name: string }) => i.name)).toEqual(['Sam Rivera']);
  });

  it('shows the metrics scorecard when only churn is entered', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const res = await tool('saas_metrics_scorecard', { churnedMrr: 500 });
    expect(res.content[0].text).not.toContain('not set up yet');
    // Churn needs new MRR too (its start MRR is unknown without it), and a blank is not 0
    // (key_decisions/2026-12-12-optimize-calls.md, call 1): the model is told what to ask for.
    expect(res.content[0].text).toContain('metrics have no data yet: enter new MRR, customers');
    expect(res.content[0].text).not.toContain('Monthly revenue churn');
    expect(onDisk().metrics.churnedMrr).toBe(500);
    const both = await tool('saas_metrics_scorecard', { mrr: 10_000, newMrr: 0 });
    expect(both.content[0].text).toContain('Monthly revenue churn 4.8% (ok)');
  });

  it('clears an entered metric back to "not entered" with null, from the model and from the view', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('saas_metrics_scorecard', { mrr: 10_000, newMrr: 0, churnedMrr: 500, grossMarginPct: 70 });
    // The model: null clears; a what-if clear saves nothing.
    const whatIf = await tool('saas_metrics_scorecard', { churnedMrr: null, save: false });
    expect(whatIf.content[0].text).toContain('metrics have no data yet');
    expect(onDisk().metrics.churnedMrr).toBe(500);
    const cleared = await tool('saas_metrics_scorecard', { churnedMrr: null, grossMarginPct: null });
    expect(cleared.isError).toBeFalsy();
    expect(cleared.content[0].text).not.toContain('Monthly revenue churn');
    expect(cleared.content[0].text).toContain('metrics have no data yet: enter churned MRR');
    expect(onDisk().metrics).toEqual({ mrr: 10_000, newMrr: 0 });
    // The view: an emptied field sends null with its base, and merges like any field edit.
    const loaded = (await tool('fk_get_state')).structuredContent;
    await tool('saas_metrics_scorecard', { customers: 40 }); // another chat, another field
    const res = await tool('fk_save_section', {
      section: 'metrics',
      data: { newMrr: null },
      base: { newMrr: 0 },
      expectedRevision: loaded.revisions.metrics,
      delta: true,
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.merged).toBe(true);
    expect(res.structuredContent.delta.sections.metrics).toEqual({ mrr: 10_000, customers: 40 });
    expect(onDisk().metrics).toEqual({ mrr: 10_000, customers: 40 });
    // Clearing a value that changed elsewhere is refused, naming the field.
    await tool('saas_metrics_scorecard', { netBurn: 20_000 });
    const stale = await tool('fk_save_section', { section: 'metrics', data: { netBurn: null }, base: { netBurn: 15_000 }, expectedRevision: loaded.revisions.metrics });
    expect(stale.isError).toBe(true);
    expect(stale.structuredContent.conflict).toEqual({ section: 'metrics', field: 'netBurn', reason: 'changed' });
    expect(onDisk().metrics.netBurn).toBe(20_000);
    // MRR cannot be cleared.
    const mrr = await tool('fk_save_section', { section: 'metrics', data: { mrr: null } });
    expect(mrr.isError).toBe(true);
    expect(mrr.content[0].text).toMatch(/^Invalid metrics data: mrr: /);
    expect(onDisk().metrics.mrr).toBe(10_000);
  });

  it('imports shareholders from a CSV, appends, and reports rejected rows', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const good = await tool('fk_import_holders', {
      csv: 'Name,Shares,Role\nAda Lovelace,4500000,founder\n"Acme, Inc.",1150000,investor\n',
    });
    expect(good.content[0].text).toContain('Imported 2 shareholders');
    expect(onDisk().capTable.holders).toEqual([
      { id: expect.any(String), name: 'Ada Lovelace', kind: 'founder', shares: 4_500_000 },
      { id: expect.any(String), name: 'Acme, Inc.', kind: 'investor', shares: 1_150_000 },
    ]);

    const appended = await tool('fk_import_holders', { csv: 'Grace Hopper,3500000,founder\n', mode: 'append' });
    expect(appended.content[0].text).toContain('(appended)');
    expect(onDisk().capTable.holders).toHaveLength(3);

    const bad = await tool('fk_import_holders', { csv: 'Name,Shares\n,100\n' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('missing a name');
    expect(onDisk().capTable.holders).toHaveLength(3);

    const partial = await tool('fk_import_holders', { csv: 'Name,Shares\nAda,100\nGrace,nope\n' });
    expect(partial.content[0].text).toContain('Imported 1 shareholder');
    expect(partial.content[0].text).toContain('no readable share count');
    expect(onDisk().capTable.holders).toHaveLength(1);
  });
});

describe('a what-if on the untouched sample takes nothing from the sample (audit 2026-12-17)', () => {
  it('cap table: own holders, no option count given -> no options, not the sample company\'s 600,000', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    expect(onDisk().isSample).toBe(true);
    const res = await tool('cap_table_modeler', { holders: [{ name: 'Me', kind: 'founder', shares: 1_000_000 }], save: false });
    const cap = res.structuredContent.workspace.capTable;
    expect(cap.optionsGranted).toBe(0);
    expect(cap.optionPoolAvailable).toBe(0);
    expect(cap.safes).toEqual([]);
    expect(res.content[0].text).toContain("none of the sample's numbers are used");
    expect(res.content[0].text).not.toMatch(/Options granted/);
    // Nothing was saved: the sample is still on disk.
    expect(onDisk().isSample).toBe(true);
    expect(onDisk().capTable.optionsGranted).toBe(600_000);
  });

  it('runway and metrics: a what-if with one number does not borrow the sample\'s cash or MRR', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const runway = await tool('runway_simulator', { monthlyPayroll: 50_000, save: false });
    expect(runway.structuredContent.workspace.runway.cash).toBe(0);
    const metrics = await tool('saas_metrics_scorecard', { churnedMrr: 500, save: false });
    expect(metrics.structuredContent.workspace.metrics.mrr).toBe(0);
  });

  it('a what-if on the founder\'s own workspace still keeps their other numbers', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('cap_table_modeler', { holders: [{ name: 'Me', shares: 1_000_000 }], optionsGranted: 50_000 });
    const res = await tool('cap_table_modeler', { round: { preMoney: 8_000_000, investment: 2_000_000 }, save: false });
    expect(res.structuredContent.workspace.capTable.optionsGranted).toBe(50_000);
    expect(res.content[0].text).not.toContain('sample');
  });
});

describe('OCF import through fk_import_holders', () => {
  const pkg = (dir: string) => ({
    files: ['Manifest.ocf.json', 'Stakeholders.ocf.json', 'StockClasses.ocf.json', 'StockPlans.ocf.json', 'Transactions.ocf.json'].map((name) => ({
      name,
      text: readFileSync(path.join(repoRoot, 'code', 'test', 'fixtures', 'ocf', 'founderkit', dir, name), 'utf8'),
    })),
  });

  it('replaces the cap table, keeps the modelled round, names the company, and says what was left out', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('cap_table_modeler', { round: { name: 'Series B', preMoney: 60_000_000, investment: 15_000_000 } });
    const before = (await tool('fk_get_state')).structuredContent.revisions.capTable;
    const res = await tool('fk_import_holders', { ocf: pkg('seed-to-a'), expectedRevision: before });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Imported from OCF.');
    // Round 27: the three option grants come in with their holders and strikes (two at $0.10, one RSU at 0).
    expect(text).toContain('Imports 8 shareholder rows (11,687,656 shares), 380,000 granted options in 3 grants from 2 holders, an unissued pool of 1,025,000, 2 SAFEs (USD 600,000) and 1 convertible note (USD 150,000 principal).');
    expect(text).toContain("Venture Bank's warrant");
    expect(text).toContain('The company is now named Analytical Engines, Inc.');
    const ws = onDisk();
    expect(ws.company.name).toBe('Analytical Engines, Inc.');
    expect(ws.capTable.round).toMatchObject({ name: 'Series B', preMoney: 60_000_000 });
    expect(ws.capTable.holders).toHaveLength(8);
    expect(ws.capTable.holders.every((h: { id?: string }) => typeof h.id === 'string')).toBe(true);
    // The convertible note comes in too (2026-12-19), with an id.
    expect(ws.capTable.notes).toEqual([{ id: expect.stringMatching(/^note-/), investor: 'Note Lender', principal: 150_000, interestRatePct: 6, issueDate: '2025-08-01' }]);
    expect(ws.capTable.holders.find((h: { name: string }) => h.name === 'Northwind Ventures (Series Seed Preferred)').preferred).toEqual({
      invested: 2_000_000,
      series: 'Series Seed Preferred',
      multiple: 1,
      participating: true,
      participationCap: 3,
      seniority: 0,
    });
    expect(ws.capTable.optionsGranted).toBe(380_000);
    expect(ws.capTable.optionPoolAvailable).toBe(1_025_000);
    expect(ws.capTable.optionGrants.map((g: { holder: string; shares: number; strikePrice: number }) => [g.holder, g.shares, g.strikePrice])).toEqual([
      ['Alan Turing', 250_000, 0.1],
      ['Alan Turing', 10_000, 0],
      ['Katherine Johnson', 120_000, 0.1],
    ]);
    expect(ws.capTable.safes.map((s: { investor: string; kind: string }) => [s.investor, s.kind])).toEqual([
      ['SAFE Fund', 'post-money'],
      ['Seed Angel', 'pre-money'],
    ]);
    // The model's tool reads the imported cap table: the round runs on it.
    const model = await tool('cap_table_modeler', {});
    expect(model.isError).toBeFalsy();
    expect(model.content[0].text).toMatch(/Series B/);
    expect(onDisk().capTable.holders).toHaveLength(8);
  });

  it('refuses a package that does not add up, a stale view, another currency and append, and saves nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const broken = pkg('seed-to-a');
    const tx = JSON.parse(broken.files[4]!.text);
    tx.items.find((t: { id: string }) => t.id === 't-ada').stakeholder_id = 'ghost';
    broken.files[4]!.text = JSON.stringify(tx);
    const bad = await tool('fk_import_holders', { ocf: broken });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('Nothing was imported');
    expect(bad.content[0].text).toContain('stakeholder "ghost"');
    expect(onDisk().capTable.holders).toEqual([]);

    const stale = await tool('fk_import_holders', { ocf: pkg('yc-example-2'), expectedRevision: 'not-the-revision' });
    expect(stale.isError).toBe(true);
    expect(stale.structuredContent.conflict.section).toBe('capTable');

    await tool('set_company_profile', { currency: 'EUR' });
    const eur = await tool('fk_import_holders', { ocf: pkg('yc-example-2') });
    expect(eur.isError).toBe(true);
    expect(eur.content[0].text).toContain('the package is in USD and this workspace is in EUR');
    expect(onDisk().capTable.holders).toEqual([]);

    const append = await tool('fk_import_holders', { ocf: pkg('yc-example-2'), mode: 'append' });
    expect(append.isError).toBe(true);
    const both = await tool('fk_import_holders', { ocf: pkg('yc-example-2'), csv: 'Ada,1' });
    expect(both.content[0].text).toBe('Send either csv or ocf.');
  });
});

describe('optimistic concurrency on the view save tools', () => {
  const SECTIONS = ['company', 'runway', 'capTable', 'metrics', 'pipeline'];
  const revisions = async (): Promise<Record<string, string>> => (await tool('fk_get_state')).structuredContent.revisions;

  it('every result carries one revision per section; a what-if carries the saved ones', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('runway_simulator', { cash: 1_000_000, monthlyPayroll: 80_000 });
    const saved = await revisions();
    expect(Object.keys(saved).sort()).toEqual([...SECTIONS].sort());
    const whatIf = await tool('runway_simulator', { cash: 5, save: false });
    expect(whatIf.structuredContent.draft).toBe(true);
    // The draft's numbers differ, but Keep must be checked against what is saved.
    expect(whatIf.structuredContent.revisions).toEqual(saved);
    const read = await tool('cap_table_modeler');
    expect(read.structuredContent.revisions).toEqual(saved);
  });

  it('saves with a current revision, refuses a stale one with a reason, and keeps the old behaviour without one', async () => {
    const base = await revisions();
    const ok = await tool('fk_save_section', { section: 'runway', data: { cash: 700_000 }, expectedRevision: base.runway });
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent.revisions.runway).not.toBe(base.runway);
    expect(onDisk().runway.cash).toBe(700_000);

    const stale = await tool('fk_save_section', { section: 'runway', data: { cash: 1 }, expectedRevision: base.runway });
    expect(stale.isError).toBe(true);
    expect(stale.content[0].text).toContain('The runway changed somewhere else');
    expect(stale.structuredContent.conflict).toEqual({ section: 'runway', expected: base.runway, actual: ok.structuredContent.revisions.runway });
    expect(onDisk().runway.cash).toBe(700_000);

    // Omitted: saved unconditionally, exactly as before this field existed.
    const legacy = await tool('fk_save_section', { section: 'runway', data: { cash: 650_000 } });
    expect(legacy.isError).toBeFalsy();
    expect(legacy.structuredContent.workspace.runway.cash).toBe(650_000);
  });

  it('refuses a what-if Keep when the section was saved elsewhere after the what-if', async () => {
    const whatIf = await tool('runway_simulator', { monthlyOpex: 12_345, save: false });
    const draftRunway = whatIf.structuredContent.workspace.runway;
    const keepRevision = whatIf.structuredContent.revisions.runway;
    // Another chat saves the runway in between.
    await tool('runway_simulator', { cash: 2_000_000 });
    const keep = await tool('fk_save_section', { section: 'runway', data: draftRunway, view: 'runway', expectedRevision: keepRevision });
    expect(keep.isError).toBe(true);
    expect(onDisk().runway.cash).toBe(2_000_000);
    expect(onDisk().runway.monthlyOpex).not.toBe(12_345);

    // A new what-if, and a save to a different section in between: Keep still goes through.
    const again = await tool('runway_simulator', { monthlyOpex: 12_345, save: false });
    await tool('saas_metrics_scorecard', { mrr: 9_000 });
    const kept = await tool('fk_save_section', {
      section: 'runway',
      data: again.structuredContent.workspace.runway,
      expectedRevision: again.structuredContent.revisions.runway,
    });
    expect(kept.isError).toBeFalsy();
    expect(onDisk().runway).toMatchObject({ cash: 2_000_000, monthlyOpex: 12_345 });
  });

  it('refuses after a hand edit of the workspace file', async () => {
    const base = await revisions();
    const ws = onDisk();
    ws.metrics.mrr = 31_337;
    writeFileSync(workspaceFile, JSON.stringify(ws, null, 2));
    const res = await tool('fk_save_section', { section: 'metrics', data: { mrr: 1 }, expectedRevision: base.metrics });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('SaaS metrics changed');
    expect(onDisk().metrics.mrr).toBe(31_337);
  });

  it('checks fk_save_investor against the pipeline revision', async () => {
    await tool('upsert_investor', { name: 'Rev Check', stage: 'contacted' });
    const base = await revisions();
    const id = onDisk().pipeline.investors.find((i: { name: string }) => i.name === 'Rev Check').id;
    await tool('upsert_investor', { name: 'Rev Check', stage: 'committed' }); // the chat moves them on
    const stale = await tool('fk_save_investor', { id, name: 'Rev Check', stage: 'meeting', expectedRevision: base.pipeline });
    expect(stale.isError).toBe(true);
    expect(stale.content[0].text).toContain('fundraising pipeline changed');
    expect(onDisk().pipeline.investors.find((i: { id: string }) => i.id === id).stage).toBe('committed');
  });
});

describe('compact replies for the view (delta: true)', () => {
  it('returns only the touched section and revisions, and the merge reproduces the saved workspace', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const full = (await tool('fk_get_state')).structuredContent;
    const res = await tool('fk_save_section', { section: 'runway', data: { cash: 321 }, delta: true, expectedRevision: full.revisions.runway });
    const sc = res.structuredContent;
    expect(sc.workspace).toBeUndefined();
    expect(Object.keys(sc.delta.sections)).toEqual(['runway']);
    expect(sc.delta.isSample).toBe(false);
    expect(sc.revisions.runway).not.toBe(full.revisions.runway);
    // The text for the model is unchanged by the reply shape.
    expect(res.content[0].text).toContain('Saved.');
    const merged = { ...full.workspace, ...sc.delta.sections, updatedAt: sc.delta.updatedAt };
    expect(merged).toEqual(onDisk());
  });

  it('sends one investor (verified) or the whole pipeline (unverified) for fk_save_investor', async () => {
    const added = await tool('upsert_investor', { name: 'Delta Person', stage: 'target' });
    const id = added.structuredContent.focusInvestor;
    const rev = added.structuredContent.revisions.pipeline;
    const verified = await tool('fk_save_investor', { id, name: 'Delta Person', stage: 'meeting', expectedRevision: rev, delta: true });
    expect(verified.structuredContent.delta.sections).toEqual({});
    expect(verified.structuredContent.delta.investors).toMatchObject([{ id, stage: 'meeting' }]);
    const unverified = await tool('fk_save_investor', { id, name: 'Delta Person', stage: 'diligence', delta: true });
    expect(unverified.structuredContent.delta.investors).toBeUndefined();
    expect(unverified.structuredContent.delta.sections.pipeline.investors.length).toBe(onDisk().pipeline.investors.length);
  });

  it('patches only the pipeline target when the pipeline revision was verified', async () => {
    const rev = (await tool('fk_get_state')).structuredContent.revisions.pipeline;
    const res = await tool('fk_save_section', { section: 'pipeline', data: { target: 3_000_000 }, delta: true, expectedRevision: rev });
    expect(res.structuredContent.delta.sections).toEqual({});
    expect(res.structuredContent.delta.patches).toEqual({ pipeline: { target: 3_000_000 } });
  });

  it('keeps every view save reply small on a large workspace (200 shareholders, 300 investors)', async () => {
    const big = largeWorkspace();
    const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v));
    const measure = async (name: string, args: Record<string, unknown>): Promise<number> => {
      writeFileSync(workspaceFile, JSON.stringify(big));
      const res = await tool(name, args);
      expect(res.isError, name).toBeFalsy();
      return bytes(res);
    };
    writeFileSync(workspaceFile, JSON.stringify(big));
    const revs = (await tool('fk_get_state')).structuredContent.revisions;
    const fullReply = await measure('fk_get_state', {});
    expect(fullReply).toBeGreaterThan(150_000);
    const sizes = {
      runwayField: await measure('fk_save_section', { section: 'runway', data: { cash: 1 }, delta: true, expectedRevision: revs.runway }),
      holders: await measure('fk_save_section', { section: 'capTable', data: { holders: big.capTable.holders }, delta: true, expectedRevision: revs.capTable }),
      target: await measure('fk_save_section', { section: 'pipeline', data: { target: 1 }, delta: true, expectedRevision: revs.pipeline }),
      stage: await measure('fk_save_investor', { id: 'inv-3', name: 'Investor 4', stage: 'meeting', delta: true, expectedRevision: revs.pipeline }),
      importAppend: await measure('fk_import_holders', { csv: 'name,shares\nNew,1\n', mode: 'append', delta: true }),
    };
    // Budgets: a field save or a stage change stays under 5% of the full reply; a whole
    // cap table (200 rows) under 12%.
    expect(sizes.runwayField).toBeLessThan(fullReply * 0.05);
    expect(sizes.target).toBeLessThan(fullReply * 0.05);
    expect(sizes.stage).toBeLessThan(fullReply * 0.05);
    expect(sizes.holders).toBeLessThan(fullReply * 0.12);
    expect(sizes.importAppend).toBeLessThan(fullReply * 0.12);
  });
});


describe('row-level saves: two windows, different rows merge, the same row is refused', () => {
  const state = async (): Promise<any> => (await tool('fk_get_state')).structuredContent;
  const holder = (ws: any, name: string): any => ws.capTable.holders.find((h: { name: string }) => h.name === name);

  it('gives rows stable ids, including in an older file without them', async () => {
    writeFileSync(
      workspaceFile,
      JSON.stringify({
        version: 1,
        company: { name: 'Legacy' },
        runway: { cash: 10, hires: [{ month: 2, title: 'Eng', monthlyCost: 1 }] },
        capTable: { holders: [{ name: 'Ada', kind: 'founder', shares: 6 }, { name: 'Grace', kind: 'founder', shares: 4 }] },
        pipeline: { investors: [{ name: 'Priya', stage: 'meeting' }] },
      }),
    );
    const a = await state();
    const b = await state();
    expect(a.workspace.capTable.holders.every((h: { id?: string }) => h.id)).toBe(true);
    expect(b.workspace.capTable.holders.map((h: { id: string }) => h.id)).toEqual(a.workspace.capTable.holders.map((h: { id: string }) => h.id));
    expect(b.revisions).toEqual(a.revisions);
    // Regression: the investor without an id got a new random one on every load, so this was refused.
    const inv = a.workspace.pipeline.investors[0];
    const save = await tool('fk_save_investor', { id: inv.id, name: 'Priya', stage: 'diligence', expectedRevision: a.revisions.pipeline, delta: true });
    expect(save.isError).toBeFalsy();
    expect(onDisk().pipeline.investors[0]).toMatchObject({ id: inv.id, stage: 'diligence' });
  });

  it('merges edits to different holders made from one revision, and says so', async () => {
    await tool('cap_table_modeler', {
      holders: [
        { name: 'Ada', kind: 'founder', shares: 6_000_000 },
        { name: 'Grace', kind: 'founder', shares: 4_000_000 },
      ],
      optionPoolAvailable: 1_000_000,
    });
    const loaded = await state(); // both windows load this
    const rev = loaded.revisions.capTable;
    const ada = holder(loaded.workspace, 'Ada');
    const grace = holder(loaded.workspace, 'Grace');
    const first = await tool('fk_save_section', {
      section: 'capTable',
      rows: [{ op: 'update', list: 'holders', id: ada.id, base: ada, row: { ...ada, shares: 6_500_000 } }],
      expectedRevision: rev,
      delta: true,
    });
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent.merged).toBeUndefined();
    const second = await tool('fk_save_section', {
      section: 'capTable',
      rows: [{ op: 'update', list: 'holders', id: grace.id, base: grace, row: { ...grace, shares: 4_500_000 } }],
      expectedRevision: rev, // stale: the first window saved since
      delta: true,
    });
    expect(second.isError).toBeFalsy();
    expect(second.structuredContent.merged).toBe(true);
    expect(second.content[0].text).toContain('Merged with changes made elsewhere to the cap table');
    // The reply carries the whole merged section, so the second window shows Ada's new shares too.
    expect(second.structuredContent.delta.sections.capTable.holders.map((h: { shares: number }) => h.shares)).toEqual([6_500_000, 4_500_000]);
    expect(onDisk().capTable.holders.map((h: { shares: number }) => h.shares)).toEqual([6_500_000, 4_500_000]);
    // A row added in one window and a row removed in the other also merge.
    const added = { id: 'holder-e2e-new', name: 'Linus', kind: 'employee', shares: 50_000 };
    await tool('fk_save_section', { section: 'capTable', rows: [{ op: 'insert', list: 'holders', row: added, at: 2 }], expectedRevision: rev });
    const removed = await tool('fk_save_section', {
      section: 'capTable',
      rows: [{ op: 'delete', list: 'holders', id: grace.id, base: { ...grace, shares: 4_500_000 } }],
      expectedRevision: second.structuredContent.revisions.capTable,
    });
    expect(removed.isError).toBeFalsy();
    expect(onDisk().capTable.holders.map((h: { name: string }) => h.name)).toEqual(['Ada', 'Linus']);
  });

  it('refuses a real same-row conflict with the row named, and writes nothing', async () => {
    const loaded = await state();
    const rev = loaded.revisions.capTable;
    const ada = holder(loaded.workspace, 'Ada');
    await tool('fk_save_section', { section: 'capTable', rows: [{ op: 'update', list: 'holders', id: ada.id, base: ada, row: { ...ada, shares: 1 } }], expectedRevision: rev });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('fk_save_section', {
      section: 'capTable',
      rows: [{ op: 'update', list: 'holders', id: ada.id, base: ada, row: { ...ada, shares: 2 } }],
      expectedRevision: rev,
      delta: true,
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe(
      'The shareholder "Ada" was changed somewhere else (another chat, another window or an edit to the workspace file) after this view loaded it, so this edit was not saved.',
    );
    expect(res.structuredContent.conflict).toEqual({ section: 'capTable', list: 'holders', id: ada.id, reason: 'changed' });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('still refuses a stale save that sends a whole list or a field (compatibility)', async () => {
    const loaded = await state();
    const rev = loaded.revisions.capTable;
    await tool('fk_save_section', { section: 'capTable', data: { optionsGranted: 10 }, expectedRevision: rev });
    const wholeList = await tool('fk_save_section', { section: 'capTable', data: { holders: loaded.workspace.capTable.holders }, expectedRevision: rev });
    expect(wholeList.isError).toBe(true);
    expect(wholeList.content[0].text).toContain('The cap table changed somewhere else');
    // Rows plus a field: the field needs the section unchanged, so this is refused too.
    const ada = holder(loaded.workspace, 'Ada');
    const mixed = await tool('fk_save_section', {
      section: 'capTable',
      data: { optionPoolAvailable: 5 },
      rows: [{ op: 'update', list: 'holders', id: ada.id, base: ada, row: { ...ada, shares: 3 } }],
      expectedRevision: rev,
    });
    expect(mixed.isError).toBe(true);
    // And a whole-list save with a current revision works exactly as before.
    const fresh = await state();
    const ok = await tool('fk_save_section', { section: 'capTable', data: { holders: fresh.workspace.capTable.holders }, expectedRevision: fresh.revisions.capTable });
    expect(ok.isError).toBeFalsy();
  });

  it('merges runway rows: a hire edited here while a one-off cost was added elsewhere', async () => {
    await tool('runway_simulator', { cash: 900_000, hires: [{ month: 2, title: 'Designer', monthlyCost: 10_000 }], oneOffs: [] });
    const loaded = await state();
    const hire = loaded.workspace.runway.hires[0];
    expect(hire.id).toBeTruthy();
    // Another chat adds a cost (the model resends the hire with its id; ids are kept).
    await tool('runway_simulator', { hires: [hire], oneOffs: [{ month: 1, amount: 4_000, label: 'Laptops' }] });
    const res = await tool('fk_save_section', {
      section: 'runway',
      rows: [{ op: 'update', list: 'hires', id: hire.id, base: hire, row: { ...hire, monthlyCost: 11_000 } }],
      expectedRevision: loaded.revisions.runway,
      delta: true,
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.merged).toBe(true);
    expect(onDisk().runway.hires).toEqual([{ ...hire, monthlyCost: 11_000 }]);
    expect(onDisk().runway.oneOffs).toMatchObject([{ amount: 4_000, label: 'Laptops' }]);
  });

  it('merges investor saves for different investors and refuses the same investor', async () => {
    await tool('upsert_investor', { name: 'Merge A', stage: 'contacted' });
    await tool('upsert_investor', { name: 'Merge B', stage: 'contacted' });
    const loaded = await state();
    const rev = loaded.revisions.pipeline;
    const find = (name: string): any => loaded.workspace.pipeline.investors.find((i: { name: string }) => i.name === name);
    const a = find('Merge A');
    const b = find('Merge B');
    await tool('fk_save_investor', { id: a.id, name: a.name, stage: 'meeting', base: a, expectedRevision: rev, delta: true });
    const other = await tool('fk_save_investor', { id: b.id, name: b.name, stage: 'diligence', base: b, expectedRevision: rev, delta: true });
    expect(other.isError).toBeFalsy();
    expect(other.structuredContent.merged).toBe(true);
    // Merged: the whole pipeline comes back, not just this investor.
    expect(other.structuredContent.delta.sections.pipeline.investors.find((i: { id: string }) => i.id === a.id).stage).toBe('meeting');
    const same = await tool('fk_save_investor', { id: a.id, name: a.name, stage: 'passed', base: a, expectedRevision: rev });
    expect(same.isError).toBe(true);
    expect(same.content[0].text).toContain('The investor "Merge A" was changed somewhere else');
    expect(same.structuredContent.conflict).toMatchObject({ section: 'pipeline', list: 'investors', id: a.id, reason: 'changed' });
    const stages = Object.fromEntries(onDisk().pipeline.investors.map((i: { name: string; stage: string }) => [i.name, i.stage]));
    expect(stages).toMatchObject({ 'Merge A': 'meeting', 'Merge B': 'diligence' });
    // A new investor whose name was added elsewhere meanwhile is refused, not merged into theirs.
    const dup = await tool('fk_save_investor', { name: 'merge b', stage: 'target', base: null, expectedRevision: rev });
    expect(dup.isError).toBe(true);
    expect(dup.structuredContent.conflict.reason).toBe('exists');
  });

  it('names a bad row change instead of saving it', async () => {
    const wrongList = await tool('fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'holders', row: { id: 'x', name: 'X', shares: 1 } }] });
    expect(wrongList.content[0].text).toBe('Invalid runway rows: rows.0.list: holders belongs to the capTable section');
    const noId = await tool('fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { month: 1, monthlyCost: 1 } }] });
    expect(noId.content[0].text).toBe('Invalid runway rows: rows.0.row.id: a new row needs an id');
    const badRow = await tool('fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'h', month: 0, monthlyCost: 1 } }] });
    expect(badRow.isError).toBe(true);
    expect(badRow.content[0].text).toContain('rows.0.row.month');
    const noBase = await tool('fk_save_section', { section: 'runway', rows: [{ op: 'delete', list: 'hires', id: 'h' }] });
    expect(noBase.content[0].text).toContain('rows.0.base: required for delete');
  });
});

describe('field-level saves: a stale field edit lands when that field is unchanged', () => {
  const state = async (): Promise<any> => (await tool('fk_get_state')).structuredContent;

  it('saves cash although another window added a hire meanwhile, and says it merged', async () => {
    await tool('runway_simulator', { cash: 800_000, hires: [{ month: 2, title: 'Engineer', monthlyCost: 12_000 }], oneOffs: [] });
    const loaded = await state(); // both windows load this
    const rev = loaded.revisions.runway;
    const hire = loaded.workspace.runway.hires[0];
    await tool('fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'hire-e2e-2', month: 5, title: 'Designer', monthlyCost: 9_000 }, at: 1 }], expectedRevision: rev });
    const res = await tool('fk_save_section', {
      section: 'runway',
      data: { cash: 950_000 },
      base: { cash: loaded.workspace.runway.cash },
      expectedRevision: rev, // stale: the hire was added since
      delta: true,
    });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.merged).toBe(true);
    expect(res.content[0].text.split('\n')[0]).toBe('Saved. Merged with changes made elsewhere to the runway.');
    // The whole merged section comes back, so this window shows the other window's hire too.
    expect(res.structuredContent.delta.sections.runway.hires.map((h: { id: string }) => h.id)).toEqual([hire.id, 'hire-e2e-2']);
    expect(onDisk().runway.cash).toBe(950_000);
  });

  it('refuses a cash edit made on an old cash value, names the field, and writes nothing', async () => {
    const loaded = await state();
    const rev = loaded.revisions.runway;
    await tool('fk_save_section', { section: 'runway', data: { cash: 1 }, base: { cash: loaded.workspace.runway.cash }, expectedRevision: rev });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('fk_save_section', { section: 'runway', data: { cash: 2 }, base: { cash: loaded.workspace.runway.cash }, expectedRevision: rev, delta: true });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe(
      'The cash in bank was changed somewhere else (another chat, another window or an edit to the workspace file) after this view loaded it, so this edit was not saved.',
    );
    expect(res.structuredContent.conflict).toEqual({ section: 'runway', field: 'cash', reason: 'changed' });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('merges the priced round with a holder edit, and the pipeline target with an investor added in chat', async () => {
    await tool('cap_table_modeler', { holders: [{ name: 'Ada', kind: 'founder', shares: 8_000_000 }], round: null });
    const loaded = await state();
    const ada = loaded.workspace.capTable.holders[0];
    await tool('fk_save_section', { section: 'capTable', rows: [{ op: 'update', list: 'holders', id: ada.id, base: ada, row: { ...ada, shares: 9_000_000 } }], expectedRevision: loaded.revisions.capTable });
    const round = { preMoney: 12_000_000, investment: 3_000_000, targetPoolPct: 10 };
    const res = await tool('fk_save_section', { section: 'capTable', data: { round }, base: { round: null }, expectedRevision: loaded.revisions.capTable, delta: true });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.merged).toBe(true);
    expect(onDisk().capTable).toMatchObject({ round, holders: [{ id: ada.id, shares: 9_000_000 }] });

    const pipe = await state();
    await tool('upsert_investor', { name: 'Field Merge Fund', stage: 'contacted' });
    const target = await tool('fk_save_section', {
      section: 'pipeline',
      data: { target: 2_500_000 },
      base: { target: pipe.workspace.pipeline.target },
      expectedRevision: pipe.revisions.pipeline,
      delta: true,
    });
    expect(target.isError).toBeFalsy();
    // Merged: the whole pipeline comes back (not just the target patch), with the new investor in it.
    expect(target.structuredContent.delta.patches).toBeUndefined();
    expect(target.structuredContent.delta.sections.pipeline.investors.some((i: { name: string }) => i.name === 'Field Merge Fund')).toBe(true);
    expect(onDisk().pipeline.target).toBe(2_500_000);
  });

  it('keeps the old per-section check when base does not name every field, or is absent', async () => {
    const loaded = await state();
    const rev = loaded.revisions.runway;
    await tool('fk_save_section', { section: 'runway', data: { monthlyOpex: 31_000 } });
    const partial = await tool('fk_save_section', { section: 'runway', data: { cash: 5, monthlyPayroll: 6 }, base: { cash: loaded.workspace.runway.cash }, expectedRevision: rev });
    expect(partial.isError).toBe(true);
    expect(partial.content[0].text).toContain('The runway changed somewhere else');
    expect(partial.structuredContent.conflict).toMatchObject({ section: 'runway', expected: rev });
    // Base without a revision: checked field by field (a save from a replaced copy).
    const unverified = await tool('fk_save_section', { section: 'runway', data: { cash: 7 }, base: { cash: 123_456 } });
    expect(unverified.isError).toBe(true);
    expect(unverified.structuredContent.conflict).toEqual({ section: 'runway', field: 'cash', reason: 'changed' });
    const fresh = await state();
    const ok = await tool('fk_save_section', { section: 'runway', data: { cash: 7 }, base: { cash: fresh.workspace.runway.cash } });
    expect(ok.isError).toBeFalsy();
    expect(ok.structuredContent.merged).toBeUndefined();
    expect(onDisk().runway).toMatchObject({ cash: 7, monthlyOpex: 31_000 });
  });

  // Round 2: a read-only workspace folder is reported in words, as a tool error, not a raw errno.
  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('says plainly that a read-only workspace folder cannot be saved to', async () => {
    await tool('fk_get_state'); // creates the workspace if no earlier test did
    const before = readFileSync(workspaceFile, 'utf8');
    chmodSync(home, 0o500);
    try {
      const read = await tool('fk_get_state');
      expect(read.isError).toBeFalsy();
      const res = await tool('saas_metrics_scorecard', { mrr: 77_000 });
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain(`Not saved: FounderKit cannot write to ${home} (the folder is not writable, EACCES).`);
      expect(res.content[0].text).not.toContain('.lock');
    } finally {
      chmodSync(home, 0o700);
    }
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
  it('splits an exit through the liquidation waterfall and keeps preferred terms through view saves', async () => {
    const set = await tool('cap_table_modeler', {
      holders: [
        { name: 'Ada', kind: 'founder', shares: 8_000_000 },
        { name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 1_000_000, series: 'Seed' } },
      ],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      round: { name: 'Series A', investor: 'Lead', preMoney: 20_000_000, investment: 5_000_000, liquidation: { multiple: 1, seniority: 1 } },
      exitValue: 4_000_000,
    });
    expect(set.isError).toBeFalsy();
    const text = set.content[0].text as string;
    // Series A is senior: the whole $4M goes to it; Seed and common get nothing.
    expect(text).toContain('Exit at $4M through the liquidation waterfall: Lead (Series A) $4M (preference), Ada $0 (common), Seed fund $0 (preference).');
    expect(text).toContain('- Liquidation preferences $6M (');
    expect(set.structuredContent.exitValue).toBe(4_000_000);
    expect(onDisk().capTable.round.liquidation).toEqual({ multiple: 1, seniority: 1 });
    expect(onDisk().capTable).not.toHaveProperty('exitValue');
    // A misspelled term is refused, not saved as the default.
    const typo = await tool('cap_table_modeler', { round: { preMoney: 20_000_000, investment: 5_000_000, liquidation: { multiplier: 2 } } });
    expect(typo.isError).toBe(true);
    expect(typo.content[0].text).toContain('Unknown field multiplier');
    // The view renames the Seed holder: its preferred terms stay.
    const seed = onDisk().capTable.holders[1];
    const rev = (await tool('fk_get_state')).structuredContent.revisions.capTable;
    const renamed = await tool('fk_save_section', {
      section: 'capTable',
      rows: [{ op: 'update', list: 'holders', id: seed.id, base: seed, row: { ...seed, name: 'Seed fund I' } }],
      expectedRevision: rev,
    });
    expect(renamed.isError).toBeFalsy();
    expect(onDisk().capTable.holders[1]).toEqual({ ...seed, name: 'Seed fund I' });
    expect(onDisk().capTable.holders[1].preferred).toEqual({ invested: 1_000_000, series: 'Seed' });
  });
  it('models later rounds: the dilution path in the text, an exit after the last round, saved and removable', async () => {
    // The hand-worked path of code/test/rounds.test.ts: Seed $2M at $8M pre (10% pool), Series A $10M at $30M pre (15%).
    const base = {
      holders: [{ name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      optionsGranted: 1_000_000,
      optionPoolAvailable: 1_000_000,
      safes: [],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    const laterRounds = [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 10_000_000, targetPoolPct: 15 }];
    const whatIf = await tool('cap_table_modeler', { ...base, laterRounds, save: false, exitValue: 30_000_000 });
    expect(whatIf.isError).toBeFalsy();
    const text = whatIf.content[0].text as string;
    expect(text).toContain('Founders: 80% today → 62.2% after Seed → 41.5% after Series A.');
    expect(text).toContain('Dilution path to Series A: Founders 41.5%, A fund (Series A) 25%, Option pool (unissued) 15%');
    expect(text).toContain('Series A: $10M at $30M pre-money, USD 2.0741 a share (2.67x on Seed).');
    // $30M after the A: the A keeps its $10M, the Seed converts, founders get 56/81 of $20M.
    expect(text).toContain('Exit at $30M after Series A through the liquidation waterfall: Founders $13.8M (common), A fund (Series A) $10M (preference), Seed fund (Seed) $4.44M (converts)');
    // The A converts once 29.4% of the exit (its as-converted share, pool excluded) beats $10M: $10M / (4,821,428.57 / 16,392,857.14).
    expect(text).toContain('- A fund (Series A) converts above $34M.');
    expect(onDisk().capTable).not.toHaveProperty('laterRounds');

    const saved = await tool('cap_table_modeler', { ...base, laterRounds });
    expect(saved.isError).toBeFalsy();
    expect(onDisk().capTable.laterRounds).toEqual([{ ...laterRounds[0], targetPoolPct: 15 }]);
    expect(saved.structuredContent.workspace.capTable.laterRounds).toHaveLength(1);
    const revWith = (await tool('fk_get_state')).structuredContent.revisions.capTable;

    // A misspelled field in a later round is refused.
    const typo = await tool('cap_table_modeler', { laterRounds: [{ preMoney: 1e7, investment: 1e6, valuation: 2 }] });
    expect(typo.isError).toBe(true);
    expect(typo.content[0].text).toContain('Unknown field valuation');

    const removed = await tool('cap_table_modeler', { laterRounds: [] });
    expect(removed.isError).toBeFalsy();
    expect(onDisk().capTable).not.toHaveProperty('laterRounds');
    expect((removed.content[0].text as string)).not.toContain('Dilution path');
    expect((await tool('fk_get_state')).structuredContent.revisions.capTable).not.toBe(revWith);
  });
});

describe('convertible notes and pro rata rights through the tool (2026-12-19)', () => {
  // Case 1 of code/test/captable.notes.test.ts: a 500,000 note at 8% for 365 days (40,000 interest) converts at its
  // 5,000,000 pre-money cap into 1,080,000 of 13,850,000 shares (7.8%).
  const holders = [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }];
  const note = { investor: 'Angel note', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', maturityDate: '2027-01-01', cap: 5_000_000, discountPct: 20 };
  const round = { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' };

  it('models a note in the text, saves it with an id, and removes it with []', async () => {
    const whatIf = await tool('cap_table_modeler', { holders, optionsGranted: 0, optionPoolAvailable: 1_000_000, safes: [], notes: [note], laterRounds: [], round, save: false });
    expect(whatIf.isError).toBeFalsy();
    const text = whatIf.content[0].text as string;
    expect(text).toContain('Convertible notes of $500K plus $40K interest convert into 7.8% of the company.');
    expect(text).toContain('Founders go from 90% to 65% fully diluted');
    expect(onDisk().capTable.notes ?? []).toEqual([]);

    const saved = await tool('cap_table_modeler', { holders, optionsGranted: 0, optionPoolAvailable: 1_000_000, safes: [], notes: [note], laterRounds: [], round });
    expect(saved.isError).toBeFalsy();
    const disk = onDisk().capTable;
    expect(disk.notes).toHaveLength(1);
    expect(disk.notes[0]).toMatchObject(note);
    expect(disk.notes[0].id).toMatch(/^note-/);
    expect(disk.round.closeDate).toBe('2026-01-01');

    // Past maturity: a warning, never a refusal.
    const late = await tool('cap_table_modeler', { round: { ...round, closeDate: '2027-03-01' }, save: false });
    expect(late.content[0].text).toContain("Warning: Angel note: the round closes after this note's maturity date (2027-01-01).");

    const removed = await tool('cap_table_modeler', { notes: [] });
    expect(removed.isError).toBeFalsy();
    expect(onDisk().capTable).not.toHaveProperty('notes');
  });

  it('refuses a date that is not on the calendar, a misspelled note field and a take-up over 100%', async () => {
    const badDate = await tool('cap_table_modeler', { notes: [{ ...note, issueDate: '2026-02-30' }], save: false });
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('Not a calendar date');
    const typo = await tool('cap_table_modeler', { notes: [{ ...note, rate: 8 }], save: false });
    expect(typo.isError).toBe(true);
    expect(typo.content[0].text).toContain('Unknown field rate');
    const over = await tool('cap_table_modeler', { holders: [{ ...holders[0], proRataPct: 150 }], save: false });
    expect(over.isError).toBe(true);
    expect(over.content[0].text).toContain('proRataPct');
  });

  it('shows a pro rata purchase in the round, out of the round', async () => {
    // Case 6: Angel (2M of 10M) takes its full 20% of a 5M round at 2.00: 1M, 500,000 shares; the lead 4M.
    const r = await tool('cap_table_modeler', {
      holders: [
        { name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { name: 'Angel', kind: 'investor', shares: 2_000_000, proRataPct: 100 },
      ],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      notes: [],
      laterRounds: [],
      round: { name: 'Seed', investor: 'Lead', preMoney: 20_000_000, investment: 5_000_000 },
      save: false,
    });
    expect(r.isError).toBeFalsy();
    const text = r.content[0].text as string;
    expect(text).toContain('Pro rata in Seed: Angel $1M; the new investors put in $4M.');
    expect(text).toContain('Angel (pro rata, Seed) 4%');
  });
});

describe('anti-dilution and MFN through cap_table_modeler (2026-12-22)', () => {
  // Base case of code/test/captable.antidilution.test.ts: note 500,000 at a 5,500,000 cap over 11,000,000
  // shares (0.50, 1,000,000 shares); Seed 12M pre / 3M (1.00, total 15M); Series A 3M pre / 1M (below 0.50).
  const holders = [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }];
  const round = { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000 };
  const laterRounds = [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000 }];

  it('applies full ratchet in a later down round, says the numbers, and saves the note terms', async () => {
    const note = { investor: 'Angel note', principal: 500_000, cap: 5_500_000, antiDilution: 'full-ratchet' };
    const res = await tool('cap_table_modeler', { holders, optionsGranted: 1_000_000, optionPoolAvailable: 1_000_000, safes: [], notes: [note], round, laterRounds });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // CP 5/28 = 0.1786, 2,800,000 shares (+1,800,000), total 22.4M, founders 40.2% against 45%,
    // existing holders 62.5% against 70%.
    expect(text).toContain("Series A is priced below Angel note's conversion price (USD 0.5000 a share): Full ratchet lowers it to USD 0.1786");
    expect(text).toContain("the note's shares go from 1,000,000 to 2,800,000 (+1,800,000)");
    expect(text).toContain('Founders 40.2% against 45% without; existing holders 62.5% against 70%.');
    expect(text).toContain('Anti-dilution is applied to the convertible notes that have it');
    const disk = onDisk().capTable;
    expect(disk.notes[0]).toMatchObject({ investor: 'Angel note', principal: 500_000, cap: 5_500_000, antiDilution: 'full-ratchet' });
    expect(res.structuredContent.workspace.capTable.notes[0].antiDilution).toBe('full-ratchet');
    const removed = await tool('cap_table_modeler', { notes: [] });
    expect(removed.isError).toBeFalsy();
    expect(onDisk().capTable).not.toHaveProperty('notes');
  });

  it('refuses an unknown anti-dilution type and a non-boolean mfn', async () => {
    const bad = await tool('cap_table_modeler', { notes: [{ investor: 'N', principal: 100_000, antiDilution: 'ratchet' }], save: false });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('antiDilution');
    const badMfn = await tool('cap_table_modeler', { notes: [{ investor: 'N', principal: 100_000, mfn: 'yes' }], save: false });
    expect(badMfn.isError).toBe(true);
    expect(badMfn.content[0].text).toContain('mfn');
  });

  it('applies MFN from a later note, and says when it changes nothing', async () => {
    const r = await tool('cap_table_modeler', {
      holders, optionsGranted: 0, optionPoolAvailable: 0, safes: [], laterRounds: [],
      notes: [
        { investor: 'Early angel', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', mfn: true },
        { investor: 'Later angel', principal: 500_000, cap: 4_500_000, issueDate: '2025-06-01' },
      ],
      round,
      save: false,
    });
    expect(r.isError).toBeFalsy();
    const text = r.content[0].text as string;
    expect(text).toContain("Early angel: MFN applies Later angel's terms (cap $4.5M): its conversion price falls from USD 1.1111 to USD 0.5000 and its shares rise from 450,000 to 1,000,000 (550,000 more).");
    const nothing = await tool('cap_table_modeler', {
      holders, optionsGranted: 0, optionPoolAvailable: 0, safes: [], laterRounds: [],
      notes: [{ investor: 'Solo', principal: 500_000, cap: 4_500_000, mfn: true }],
      round,
      save: false,
    });
    expect(nothing.isError).toBeFalsy();
    expect(nothing.content[0].text).toContain('Solo: the note has an MFN clause, but no later note is in the list, so MFN changes nothing.');
  });
});

describe('QA 2026-12-19 fixes through cap_table_modeler', () => {
  // QA's exact repro of B1 (portfolio/docs/plan/qa3-2026-12-19.md): a holder and a SAFE both sent with id "1", saved.
  // Hand numbers in code/test/qa3.fixes.test.ts: Angel buys 196,000 and the SAFE 40,000 of the 2M round.
  const holders = [
    { id: '1', name: 'Angel', shares: 1e6, proRataPct: 100 },
    { id: '2', name: 'F', kind: 'founder', shares: 9e6 },
  ];
  const safes = [{ id: '1', investor: 'S', amount: 1e5, cap: 5e6, proRataPct: 100 }];

  it('B1: a holder and a SAFE with the same id both keep their pro rata, and the SAFE\'s ends with its round', async () => {
    const saved = await tool('cap_table_modeler', { holders, safes, optionsGranted: 0, optionPoolAvailable: 0, notes: [], laterRounds: [], round: { preMoney: 10e6, investment: 2e6 } });
    expect(saved.isError).toBeFalsy();
    const text = saved.content[0].text as string;
    // Before: "Pro rata in Priced round: S $40K; the new investors put in $1.96M."
    expect(text).toContain('Pro rata in Priced round: Angel $196K, S $40K; the new investors put in $1.76M.');
    // Both rows are saved under the ids that were sent.
    expect(onDisk().capTable.holders.map((h: { id: string }) => h.id)).toEqual(['1', '2']);
    expect(onDisk().capTable.safes.map((s: { id: string }) => s.id)).toEqual(['1']);

    // Series A: the angel's right continues (980,000); the SAFE's does not (before: S bought $983K of Series A).
    const later = await tool('cap_table_modeler', { laterRounds: [{ name: 'Series A', preMoney: 40e6, investment: 10e6 }], save: false });
    expect(later.isError).toBeFalsy();
    const path = later.content[0].text as string;
    expect(path).toContain('Angel (pro rata, Series A) 2%');
    expect(path).not.toContain('S (pro rata, Series A)');
  });

  const round = { preMoney: 20e6, investment: 2e6, closeDate: '2025-01-01' };

  it("B2: a typo'd year is refused with a clear message (before: year 0202 gave a $100K note 66.8% of the company)", async () => {
    const year = await tool('cap_table_modeler', { notes: [{ investor: 'N', principal: 1e5, interestRatePct: 8, issueDate: '0202-01-01' }], round, save: false });
    expect(year.isError).toBe(true);
    expect(year.content[0].text).toContain('Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    const close = await tool('cap_table_modeler', { round: { ...round, closeDate: '2202-01-01' }, save: false });
    expect(close.isError).toBe(true);
    expect(close.content[0].text).toContain('Use a date from 1970-01-01 to 2100-12-31');
  });

  it('B4: a maturity date before the issue date is refused', async () => {
    const order = await tool('cap_table_modeler', { notes: [{ investor: 'N', principal: 1e5, issueDate: '2025-06-01', maturityDate: '2024-01-01' }], save: false });
    expect(order.isError).toBe(true);
    expect(order.content[0].text).toContain('The maturity date is before the issue date');
  });

  it('B5: a note principal or SAFE amount of 0 is refused (before: saved, then left out of the result without a word)', async () => {
    const zeroNote = await tool('cap_table_modeler', { notes: [{ investor: 'N', principal: 0, cap: 100 }], save: false });
    expect(zeroNote.isError).toBe(true);
    expect(zeroNote.content[0].text).toContain('A note principal must be more than 0');
    const zeroSafe = await tool('cap_table_modeler', { safes: [{ investor: 'S', amount: 0 }], save: false });
    expect(zeroSafe.isError).toBe(true);
    expect(zeroSafe.content[0].text).toContain('A SAFE amount must be more than 0');
  });
});

describe('compare_term_sheets over stdio (2026-12-20)', () => {
  const holders = [
    { name: 'Ann', kind: 'founder', shares: 6_000_000 },
    { name: 'Bo', kind: 'founder', shares: 4_000_000 },
  ];
  const offers = [
    { name: 'Acme', preMoney: 20e6, investment: 5e6, targetPoolPct: 15, liquidation: { multiple: 2, participating: true } },
    // Quoted as a post-money: the file keeps the pre-money ($16M).
    { name: 'Beta', postMoney: 21e6, investment: 5e6, targetPoolPct: 10 },
  ];

  it('compares on the cap table given in the same call, saves the offers (pre-money) and leaves the round alone', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const res = await tool('compare_term_sheets', { holders, offers, exits: [13e6, 300e6] });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // The closed forms of code/test/offers.test.ts: Acme $1.625 a share, $16.25M effective; crossover at $261.38M.
    expect(text).toContain('Acme: $5M at $20M pre-money ($25M post, USD 1.6250 a share), 2x participating; the pool top-up ($3.75M at the round price) comes out of the pre-money, so it is $16.3M effective. Founders own 65% after it.');
    expect(text).toContain('Beta pays the founders the most');
    expect(text).toContain('at $261M Acme overtakes Beta');
    expect(text).toContain('- $13M: $2.29M / $8M (Beta best)');
    expect(res.structuredContent.compare).toEqual({ exits: [13e6, 300e6] });
    const saved = onDisk().capTable;
    expect(saved.offers.map((o: { name: string; preMoney: number }) => [o.name, o.preMoney])).toEqual([
      ['Acme', 20e6],
      ['Beta', 16e6],
    ]);
    expect(saved.round).toBeNull();
    // The dashboard text mentions the saved term sheets.
    const dash = await tool('fk_get_state', { view: 'captable' });
    expect(dash.content[0].text).toContain('Term sheets saved for comparison: Acme, Beta');
  });

  it('save: false compares without touching the file; focus on one holder', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('compare_term_sheets', { offers: [offers[1], { ...offers[1], name: 'Beta 2x', liquidation: { multiple: 2 } }], focus: 'Bo', matchAt: 20e6, save: false });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Term sheets compared for Bo');
    expect(res.content[0].text).toContain('liquidation preference 1x → 2x');
    // A counter-offer at the sale price asked about: what pre-money makes "Beta 2x" as good as Beta for Bo.
    // Below Beta 2x's conversion point only the preference matters: Beta pays Bo more up to $37.8M, then they tie.
    expect(res.content[0].text).toContain('from $5M to $37.8M Beta pays Bo the most; above $37.8M every offer pays Bo the same.');
    // No valuation can make a bigger non-participating preference as good below its conversion point.
    expect(res.content[0].text).toContain('Counter-offer: Beta 2x cannot match Beta for Bo at a $20M sale by valuation alone');
    // The other lever: at $20M Beta's investors convert (50/189 x $20M = $5.29M beats their $5M), so any preference up
    // to $5.29M / $5M = 1.058x leaves Bo as well off: "at most 1.05x" (rounded down).
    expect(res.content[0].text).toContain('Or, at its $16M pre-money: a liquidation preference of at most 1.05x (now 2x), its other terms unchanged.');
    // A counter-offer at the sale price asked about: Acme's pre-money that pays Bo what Beta does at $50M
    // (code/test/offers.test.ts: $67.9M, the same as for both founders, since Bo holds 40% of them under both).
    const counter = await tool('compare_term_sheets', { offers, focus: 'Bo', matchAt: 50e6, save: false });
    expect(counter.content[0].text).toContain('Counter-offer: to pay Bo as much as Beta at a $50M sale ($14.7M), Acme would need a $67.9M pre-money (now $20M), its other terms unchanged.');
    expect(counter.structuredContent.compare).toEqual({ focus: 'Bo', matchAt: 50e6 });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses one offer, an offer without a valuation, and a pre/post mismatch, with the field named', async () => {
    const one = await tool('compare_term_sheets', { offers: [offers[0]] });
    expect(one.isError).toBe(true);
    expect(one.content[0].text).toContain('Compare at least two term sheets');
    const none = await tool('compare_term_sheets', { offers: [{ name: 'X', investment: 1e6 }, offers[0]] });
    expect(none.isError).toBe(true);
    expect(none.content[0].text).toContain('Give preMoney or postMoney');
    const both = await tool('compare_term_sheets', { offers: [{ name: 'X', preMoney: 10e6, postMoney: 10e6, investment: 1e6 }, offers[0]] });
    expect(both.isError).toBe(true);
    expect(both.content[0].text).toContain('is not postMoney');
  });

  it('afterLaterRounds: the sale after the saved Series A (code/test/offers.test.ts: the crossover moves to $385M)', async () => {
    await tool('cap_table_modeler', { laterRounds: [{ name: 'Series A', preMoney: 40e6, investment: 10e6 }] });
    const just = await tool('compare_term_sheets', { save: false });
    expect(just.content[0].text).toContain('pass afterLaterRounds=true to compare after the saved later rounds');
    const res = await tool('compare_term_sheets', { afterLaterRounds: true, save: false });
    const text = res.content[0].text as string;
    expect(text).toContain('Payout to the founders by sale price after Series A');
    expect(text).toContain('Founders own 65% after it and 52% after Series A.');
    expect(text).toContain('at $385M Acme overtakes Beta');
    expect(res.structuredContent.compare).toEqual({ afterLaterRounds: true });
    await tool('cap_table_modeler', { laterRounds: [] });
  });

  it('with no arguments it compares the saved offers; read-only links never carry them', async () => {
    const res = await tool('compare_term_sheets', {});
    expect(res.content[0].text).toContain('Term sheets compared for the founders');
  });

  it('pay-to-play (round 22): two offers that differ only in the provision show it in ownership, waterfall and proceeds', async () => {
    const preferred = [
      { id: 'founders', name: 'Founders', kind: 'founder', shares: 6_000_000 },
      { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
    ];
    const p2pOffers = [
      { name: 'Clean', preMoney: 6e6, investment: 2e6 },
      { name: 'P2P', preMoney: 6e6, investment: 2e6, payToPlay: {} },
      { name: 'Part', preMoney: 6e6, investment: 2e6, payToPlay: { participating: ['seed'] } },
    ];
    const res = await tool('compare_term_sheets', { holders: preferred, offers: p2pOffers, exits: [6e6, 10e6] });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // code/test/offers.paytoplay.test.ts by hand: P2P converts Seed to common (preference $3M -> $0, 25% still);
    // Part keeps Seed's preference and buys its pro rata share (33.3%, new investors 16.7%).
    expect(text).toContain('P2P: $2M at $6M pre-money ($8M post, USD 0.6667 a share), 1x non-participating, pay-to-play (non-participants convert to common). Founders own 50% after it.');
    expect(text).toContain('Pay-to-play: under P2P, Seed fund (Seed) converts to common: preference $3M → $0, ownership 25%.');
    expect(text).toContain('Pay-to-play: under Part, Seed fund (Seed) participates: keeps its $3.67M preference and buys its pro rata share of the round, ownership 33.3%.');
    expect(text).toContain('from $2M to $12M P2P pays the founders the most; above $12M every offer pays the founders the same.');
    expect(text).toContain('- $6M: $1M / $2.67M / $1M (P2P best); new investors $2M / $2M / $1.33M.');
    expect(text).toContain('- $10M: $4.67M / $5M / $4.67M (P2P best); new investors $2.33M / $2.5M / $1.56M.');
    expect(text).toContain('pay-to-play none → non-participants convert to common: +$333K at a $10M sale.');
    // Saved: the provision is on the offers (an empty one too), the round untouched.
    const saved = onDisk().capTable;
    expect(saved.offers.map((o: { name: string; payToPlay?: unknown }) => [o.name, o.payToPlay])).toEqual([
      ['Clean', undefined],
      ['P2P', {}],
      ['Part', { participating: ['seed'] }],
    ]);
    expect(saved.round).toBeNull();
    // A bad provision is refused with the field named.
    const bad = await tool('compare_term_sheets', { offers: [p2pOffers[0], { ...p2pOffers[1], payToPlay: { convertTo: 'shadow' } }], save: false });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('payToPlay.convertTo');
  });
});

describe('exit_scenarios over stdio (2026-12-23)', () => {
  const capTable = {
    holders: [{ name: 'Alice', kind: 'founder', shares: 8_000_000 }],
    safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
    notes: [{ investor: 'Bridge Fund', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01' }],
    optionGrants: [{ holder: 'Carol', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
  };

  it('splits the saved cap table at three sale prices, returns the structured scenarios, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const set = await tool('cap_table_modeler', { ...capTable, optionsGranted: 0, optionPoolAvailable: 0 });
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('exit_scenarios', { exitPrices: [2_000_000, 5_000_000, 20_000_000], exitDate: '2026-01-01' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // Hand-computed in code/test/exit-scenarios.test.ts.
    expect(text).toContain('Exit scenarios at 3 sale prices through the liquidation waterfall (USD; planning model, not legal advice):');
    expect(text).toContain('Exit   Total   Alice  Carol (options)  Northwind Angels  Bridge Fund');
    expect(text).toMatch(/ {2}\$20M +\$20M +\$17M +\$505K +\$1\.95M +\$550K/);
    expect(text).toContain('Multiple of invested capital (proceeds / money invested; for options, proceeds / exercise cost):');
    expect(text).toMatch(/ {2}\$20M +20\.22x +1\.95x +1\.1x/);
    expect(text).toContain('- Option strikes: the company receives $25K at $5M, $25K at $20M');
    expect(text).toContain('- Option vesting as of 2026-01-01: 250,000 vested and 750,000 unvested (Carol 250,000 vested / 750,000 unvested).');
    const { scenarios } = res.structuredContent;
    expect(scenarios.map((s: { exitPrice: number }) => s.exitPrice)).toEqual([2_000_000, 5_000_000, 20_000_000]);
    expect(scenarios[0].total).toBeCloseTo(2_000_000, 4);
    expect(scenarios[1].total).toBeCloseTo(4_975_000, 4);
    expect(scenarios[1].strikeCash).toBe(25_000);
    expect(scenarios[2].total).toBeCloseTo(19_975_000, 4);
    const at20 = Object.fromEntries(scenarios[2].holders.map((h: { holder: string }) => [h.holder, h]));
    expect(at20['Alice'].kind).toBe('founder');
    expect(at20['Alice'].proceeds).toBeCloseTo(16_974_545.45, 2);
    expect(at20['Alice'].multiple).toBeUndefined();
    expect(at20['Carol (options)']).toMatchObject({ kind: 'options', invested: 25_000 });
    expect(at20['Carol (options)'].proceeds).toBeCloseTo(505_454.55, 2);
    expect(at20['Carol (options)'].multiple).toBeCloseTo(20.218, 3);
    expect(at20['Northwind Angels']).toMatchObject({ kind: 'safe', invested: 1_000_000 });
    expect(at20['Northwind Angels'].proceeds).toBeCloseTo(1_945_000, 2);
    expect(at20['Northwind Angels'].multiple).toBeCloseTo(1.945, 4);
    expect(at20['Bridge Fund']).toMatchObject({ kind: 'note', proceeds: 550_000, invested: 500_000, multiple: 1.1 });
    // The call is a question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses bad exit prices and dates with a clear message and saves nothing', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const empty = await tool('exit_scenarios', { exitPrices: [] });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toContain('Pass at least one exit price.');
    const zero = await tool('exit_scenarios', { exitPrices: [5_000_000, 0] });
    expect(zero.isError).toBe(true);
    expect(zero.content[0].text).toContain('exitPrices.1: An exit price must be more than 0');
    const negative = await tool('exit_scenarios', { exitPrices: [-1] });
    expect(negative.isError).toBe(true);
    expect(negative.content[0].text).toContain('exitPrices.0: An exit price must be more than 0');
    const many = await tool('exit_scenarios', { exitPrices: new Array(21).fill(1_000_000) });
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain('At most 20 exit prices can be compared at once.');
    const missing = await tool('exit_scenarios', {});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('exitPrices');
    const badDate = await tool('exit_scenarios', { exitPrices: [5_000_000], exitDate: '2026-02-30' });
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('Not a calendar date');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('on an empty cap table says it cannot be computed rather than failing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const res = await tool('exit_scenarios', { exitPrices: [5_000_000] });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Exit scenarios: cannot be computed (');
    expect(res.structuredContent.scenarios).toEqual([]);
  });
});

describe('investor_returns over stdio (2026-12-24)', () => {
  const capTable = {
    holders: [{ name: 'Alice', kind: 'founder', shares: 8_000_000 }],
    safes: [{ investor: 'Northwind Angels', amount: 1_000_000, cap: 10_000_000 }],
    notes: [{ investor: 'Bridge Fund', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01' }],
    optionGrants: [{ holder: 'Carol', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
  };

  it('on the sample company: tables each investor\'s invested, proceeds and multiple at four prices with the common row and best/worst summary', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('investor_returns', { exitPrices: [5_000_000, 10_000_000, 25_000_000, 50_000_000] });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // Hand-computed in code/test/investor-returns.test.ts.
    expect(text).toContain('Investor returns at 4 sale prices through the liquidation waterfall (USD; planning model, not legal advice):');
    expect(text).toMatch(/ {2}Cedar Angels +\$500K +\$333K \(0\.67x\) +\$500K \(1x\) +\$1\.23M \(2\.47x\) +\$2\.53M \(5\.05x\)/);
    expect(text).toMatch(/ {2}Harbor Capital +\$1M +\$667K \(0\.67x\) +\$1M \(1x\) +\$1\.65M \(1\.65x\) +\$3\.37M \(3\.37x\)/);
    expect(text).toMatch(/ {2}Lead investor \(Series A\) +\$6M +\$4M \(0\.67x\) +\$6M \(1x\) +\$6M \(1x\) +\$11\.1M \(1\.85x\)/);
    expect(text).toMatch(/ {2}Founders and common +– +\$0 +\$2\.5M +\$16\.1M +\$33M/);
    expect(text).toContain('- Founders and common (Maya (CEO), Jonas (CTO), Advisors, Options granted): no invested amount and no multiple;');
    expect(text).toContain('Summary: best 5.05x (Cedar Angels at $50M); worst 0.67x (3 investors at $5M).');
    const sc = res.structuredContent;
    // The view draws the investor returns panel on the cap table view from this payload (round 38): it carries
    // the saved workspace and opens the captable view, plus the fields the panel reads.
    expect(sc.view).toBe('captable');
    expect(sc.workspace.company.name).toBe('Lumen Labs (sample)');
    expect(sc.exitPrices).toEqual([5_000_000, 10_000_000, 25_000_000, 50_000_000]);
    expect(sc.investors.map((i: { holder: string }) => i.holder)).toEqual(['Cedar Angels', 'Harbor Capital', 'Lead investor (Series A)']);
    expect(sc.investors[0]).toMatchObject({ holder: 'Cedar Angels', kind: 'safe', invested: 500_000, multiples: [0.67, 1, 2.47, 5.05], bestMultiple: 5.05, bestAt: 50_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
    expect(sc.investors[0].proceeds[2]).toBeCloseTo(1_233_824.93, 2);
    expect(sc.investors[2]).toMatchObject({ holder: 'Lead investor (Series A)', kind: 'new-investor', invested: 6_000_000, multiples: [0.67, 1, 1, 1.85] });
    expect(sc.common).toMatchObject({ label: 'Founders and common', holders: ['Maya (CEO)', 'Jonas (CTO)', 'Advisors', 'Options granted'] });
    expect(sc.common.proceeds[2]).toBeCloseTo(16_121_075.17, 2);
    // The call is a question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('includes a SAFE and a note investor, puts the option holder in the common total, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const set = await tool('cap_table_modeler', { ...capTable, optionsGranted: 0, optionPoolAvailable: 0 });
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('investor_returns', { exitPrices: [2_000_000, 5_000_000, 20_000_000], exitDate: '2026-01-01' });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.view).toBe('captable');
    const text = res.content[0].text as string;
    expect(text).toContain('Investor returns at 3 sale prices through the liquidation waterfall (USD; planning model, not legal advice):');
    expect(text).toMatch(/ {2}Northwind Angels +\$1M +\$1M \(1x\) +\$1M \(1x\) +\$1\.95M \(1\.95x\)/);
    expect(text).toMatch(/ {2}Bridge Fund +\$500K +\$550K \(1\.1x\) +\$550K \(1\.1x\) +\$550K \(1\.1x\)/);
    expect(text).toMatch(/ {2}Founders and common +– +\$450K +\$3\.42M +\$17\.5M/);
    expect(text).toContain("- Convertible notes' invested is their principal; proceeds include interest accrued to 2026-01-01.");
    expect(text).toContain('Summary: best 1.95x (Northwind Angels at $20M); worst 1x (Northwind Angels at $2M).');
    const sc = res.structuredContent;
    expect(sc.investors.map((i: { holder: string }) => i.holder)).toEqual(['Northwind Angels', 'Bridge Fund']);
    expect(sc.investors[0]).toMatchObject({ holder: 'Northwind Angels', kind: 'safe', invested: 1_000_000, multiples: [1, 1, 1.95], bestMultiple: 1.95, bestAt: 20_000_000, worstMultiple: 1, worstAt: 2_000_000 });
    expect(sc.investors[1]).toMatchObject({ holder: 'Bridge Fund', kind: 'note', invested: 500_000, multiples: [1.1, 1.1, 1.1], bestMultiple: 1.1, bestAt: 2_000_000, worstMultiple: 1.1, worstAt: 2_000_000 });
    expect(sc.investors[1].proceeds[0]).toBeCloseTo(550_000, 2);
    expect(sc.common).toMatchObject({ label: 'Founders and common', holders: ['Alice', 'Carol (options)'] });
    expect(sc.common.proceeds[1]).toBeCloseTo(3_425_000, 2);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses bad exit prices and dates with a clear message and saves nothing', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const empty = await tool('investor_returns', { exitPrices: [] });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toContain('Pass at least one exit price.');
    const zero = await tool('investor_returns', { exitPrices: [5_000_000, 0] });
    expect(zero.isError).toBe(true);
    expect(zero.content[0].text).toContain('exitPrices.1: An exit price must be more than 0');
    const negative = await tool('investor_returns', { exitPrices: [-1] });
    expect(negative.isError).toBe(true);
    expect(negative.content[0].text).toContain('exitPrices.0: An exit price must be more than 0');
    const many = await tool('investor_returns', { exitPrices: new Array(21).fill(1_000_000) });
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain('At most 20 exit prices can be compared at once.');
    const missing = await tool('investor_returns', {});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('exitPrices');
    const badDate = await tool('investor_returns', { exitPrices: [5_000_000], exitDate: '2026-02-30' });
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('Not a calendar date');
    const unknown = await tool('investor_returns', { exitPrices: [5_000_000], prices: [1] });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field prices');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('on an empty cap table says it cannot be computed rather than failing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const res = await tool('investor_returns', { exitPrices: [5_000_000] });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Investor returns: cannot be computed (');
    expect(res.structuredContent.investors).toEqual([]);
    expect(res.structuredContent.common).toEqual({ label: 'Founders and common', holders: [], proceeds: [] });
  });
});

describe('round_scenarios over stdio (2026-12-23)', () => {
  const sample = {
    holders: [
      { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
      { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
      { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
    ],
    optionsGranted: 600_000,
    optionPoolAvailable: 400_000,
    safes: [
      { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
      { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
    ],
    round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
  };

  it('prices $6M at three pre-moneys on the saved cap table, returns the structured scenarios, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const set = await tool('cap_table_modeler', sample);
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [24_000_000, 36_000_000, 48_000_000] });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // Hand-computed in code/test/round-scenarios.test.ts.
    expect(text).toContain('Round scenarios: raising $6M at 3 pre-money valuations (USD; planning model, not legal advice):');
    expect(text).toContain('Pre-money  Post-money  Price/share  New shares  Maya (CEO)  Jonas (CTO)  Advisors  Options granted  Cedar Angels  Harbor Capital  New investor  Option pool (unissued)');
    expect(text).toMatch(/ {2}\$24M +\$30M +USD 2\.2527 +2,663,415 +33\.8% +26\.3% +0\.8% +4\.5% +5% +6\.7% +20% +3%/);
    expect(text).toMatch(/ {2}\$48M +\$54M +USD 4\.5055 +1,331,707 +37\.5% +29\.2% +0\.8% +5% +5\.6% +7\.4% +11\.1% +3\.3%/);
    expect(text).toContain('- Before the round: Maya (CEO) 49.5%, Jonas (CTO) 38.5%, Advisors 1.1%, Options granted 6.6%, Option pool (unissued) 4.4%.');
    expect(text).toContain('- New investor: 20% at $24M pre ($30M post), 14.3% at $36M pre ($42M post), 11.1% at $48M pre ($54M post).');
    const { scenarios } = res.structuredContent;
    expect(scenarios.map((s: { preMoney: number }) => s.preMoney)).toEqual([24_000_000, 36_000_000, 48_000_000]);
    expect(scenarios[0].postMoney).toBe(30_000_000);
    expect(scenarios[0].pricePerShare).toBeCloseTo(2.25274725, 8);
    expect(scenarios[0].newShares).toBeCloseTo(2_663_414.63, 2);
    const at24 = Object.fromEntries(scenarios[0].holders.map((h: { holder: string }) => [h.holder, h]));
    expect(at24['Maya (CEO)']).toEqual({ holder: 'Maya (CEO)', before: at24['Maya (CEO)'].before, after: at24['Maya (CEO)'].after });
    expect(at24['Maya (CEO)'].before).toBeCloseTo(49.4505, 4);
    expect(at24['Maya (CEO)'].after).toBeCloseTo(33.7912, 4);
    expect(at24['Cedar Angels'].after).toBeCloseTo(5, 4);
    expect(at24['Option pool (unissued)'].after).toBeCloseTo(3.0037, 4);
    expect(at24['New investor'].after).toBeCloseTo(20, 4);
    expect(scenarios[0].holders[scenarios[0].holders.length - 1].holder).toBe('New investor');
    // The call is a question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('poolPct and investor size the pool and name the new money', async () => {
    const res = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [24_000_000], poolPct: 10, investor: 'Acme Ventures' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Acme Ventures  Option pool (unissued)');
    expect(text).toMatch(/ {2}\$24M +\$30M +USD 2\.0480 +2,929,617 +30\.7% +23\.9% +0\.7% +4\.1% +4\.5% +6\.1% +20% +10%/);
    expect(text).toContain('- New investor (Acme Ventures): 20% at $24M pre ($30M post).');
    expect(text).toContain('- Option pool target: 10% of post-money fully diluted;');
    const last = res.structuredContent.scenarios[0].holders.at(-1);
    expect(last.holder).toBe('Acme Ventures');
    expect(last.after).toBeCloseTo(20, 4);
  });

  it('refuses a bad raise, pre-moneys or poolPct with a clear message and saves nothing', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const zero = await tool('round_scenarios', { raise: 0, preMoneys: [24_000_000] });
    expect(zero.isError).toBe(true);
    expect(zero.content[0].text).toContain('raise: raise must be more than 0');
    const empty = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [] });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toContain('Pass at least one pre-money valuation.');
    const negative = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [24_000_000, -1] });
    expect(negative.isError).toBe(true);
    expect(negative.content[0].text).toContain('preMoneys.1: A pre-money valuation must be more than 0');
    const many = await tool('round_scenarios', { raise: 6_000_000, preMoneys: new Array(21).fill(24_000_000) });
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain('At most 20 pre-money valuations can be compared at once.');
    const pool = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [24_000_000], poolPct: 31 });
    expect(pool.isError).toBe(true);
    expect(pool.content[0].text).toContain('poolPct: poolPct cannot be more than 30');
    const missing = await tool('round_scenarios', {});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('raise');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('on an empty cap table says it cannot be computed rather than failing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const res = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [24_000_000] });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Round scenarios: cannot be computed (');
    expect(res.structuredContent.scenarios).toEqual([]);
  });
});

describe('round_forecast over stdio (2026-12-24)', () => {
  const sample = {
    holders: [
      { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
      { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
      { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
    ],
    optionsGranted: 600_000,
    optionPoolAvailable: 400_000,
    safes: [
      { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
      { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
    ],
    round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
  };

  it('forecasts two rounds on the saved cap table, returns the structured rounds, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const set = await tool('cap_table_modeler', sample);
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('round_forecast', {
      rounds: [
        { preMoney: 24_000_000, raise: 6_000_000, investor: 'Seed Ventures' },
        { preMoney: 40_000_000, raise: 10_000_000, investor: 'Growth Ventures' },
      ],
    });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // Hand-computed in code/test/round-forecast.test.ts.
    expect(text).toContain('Round forecast: 2 future rounds on the saved cap table (USD; planning model, not legal advice):');
    expect(text).toMatch(/ {2}Round 1 +\$24M +\$6M +\$30M +USD 2\.2527 +2,663,415/);
    expect(text).toMatch(/ {2}Round 2 +\$40M +\$10M +\$50M +USD 3\.0037 +3,329,268/);
    expect(text).toContain('Ownership after each round (% fully diluted):');
    expect(text).toMatch(/ {2}Maya \(CEO\) +49\.5% +33\.8% +27%/);
    expect(text).toMatch(/ {2}Seed Ventures +0% +20% +16%/);
    expect(text).toMatch(/ {2}Growth Ventures +— +— +20%/);
    expect(text).toContain('- Founders: 87.9% today → 48.1% after Round 2 (down 39.9 points, 45.3% of their stake diluted).');
    const { rounds } = res.structuredContent;
    expect(rounds.map((r: { preMoney: number; raise: number; postMoney: number }) => [r.preMoney, r.raise, r.postMoney])).toEqual([
      [24_000_000, 6_000_000, 30_000_000],
      [40_000_000, 10_000_000, 50_000_000],
    ]);
    expect(rounds[0].pricePerShare).toBeCloseTo(2.25274725, 8);
    expect(rounds[0].newShares).toBeCloseTo(2_663_414.63, 2);
    expect(rounds[1].pricePerShare).toBeCloseTo(3.003663, 6);
    expect(rounds[1].newShares).toBeCloseTo(3_329_268.29, 2);
    const at2 = Object.fromEntries(rounds[1].holders.map((h: { holder: string }) => [h.holder, h]));
    expect(at2['Maya (CEO)'].before).toBeCloseTo(33.7912, 4);
    expect(at2['Maya (CEO)'].after).toBeCloseTo(27.033, 4);
    expect(at2['Growth Ventures'].after).toBeCloseTo(20, 4);
    expect(rounds[1].holders[rounds[1].holders.length - 1].holder).toBe('Growth Ventures');
    // The call is a question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('a single round matches round_scenarios; poolPct and investor are applied per round', async () => {
    const one = await tool('round_forecast', { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] });
    const scen = await tool('round_scenarios', { raise: 6_000_000, preMoneys: [24_000_000] });
    expect(one.isError).toBeFalsy();
    expect(one.content[0].text).toContain('- Founders: 87.9% today → 60.1% after Round 1 (down 27.8 points, 31.7% of their stake diluted).');
    const { raise: _raise, ...rest } = one.structuredContent.rounds[0];
    expect(rest).toEqual(scen.structuredContent.scenarios[0]);
    const res = await tool('round_forecast', {
      rounds: [
        { preMoney: 24_000_000, raise: 6_000_000, poolPct: 10, investor: 'Acme Ventures' },
        { preMoney: 50_000_000, raise: 10_000_000 },
      ],
    });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toMatch(/ {2}Round 1 +\$24M +\$6M +\$30M +USD 2\.0480 +2,929,617/);
    expect(text).toMatch(/ {2}Option pool \(unissued\) +4\.4% +10% +8\.3%/);
    expect(text).toMatch(/ {2}Acme Ventures +0% +20% +16\.7%/);
    expect(text).toMatch(/ {2}Round 2 investor +— +— +16\.7%/);
    expect(text).toContain('- Option pool targets: Round 1 10% of post-money fully diluted;');
  });

  it('refuses bad rounds with a clear message and saves nothing', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const empty = await tool('round_forecast', { rounds: [] });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toContain('Pass at least one future priced round.');
    const many = await tool('round_forecast', { rounds: new Array(6).fill({ preMoney: 24_000_000, raise: 6_000_000 }) });
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain('At most 5 future rounds can be forecast at once.');
    const zero = await tool('round_forecast', { rounds: [{ preMoney: 24_000_000, raise: 0 }] });
    expect(zero.isError).toBe(true);
    expect(zero.content[0].text).toContain('rounds.0.raise: raise must be more than 0');
    const neg = await tool('round_forecast', { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }, { preMoney: -1, raise: 6_000_000 }] });
    expect(neg.isError).toBe(true);
    expect(neg.content[0].text).toContain('rounds.1.preMoney: preMoney must be more than 0');
    const pool = await tool('round_forecast', { rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 31 }] });
    expect(pool.isError).toBe(true);
    expect(pool.content[0].text).toContain('rounds.0.poolPct: poolPct cannot be more than 30');
    const missing = await tool('round_forecast', {});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('rounds');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('on an empty cap table says it cannot be computed rather than failing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const res = await tool('round_forecast', { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Round forecast: cannot be computed (');
    expect(res.structuredContent.rounds).toEqual([]);
  });
});

describe('compare_runway_plans over stdio (2026-12-24)', () => {
  /** YYYY-MM of this month plus n months, local time as the server sees it. */
  const monthPlus = (n: number): string => {
    const d = new Date();
    const t = d.getFullYear() * 12 + d.getMonth() + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  };
  /** $600K in the bank, $60K/month burn, nothing else, 24 months from this month. */
  const BASE = {
    cash: 600_000,
    monthlyRevenue: 0,
    revenueGrowthPct: 0,
    grossMarginPct: 100,
    monthlyPayroll: 50_000,
    monthlyOpex: 10_000,
    opexGrowthPct: 0,
    hires: [],
    raises: [],
    oneOffs: [],
    horizonMonths: 24,
  };

  it('on the untouched sample a partial plan starts blank (no sample numbers leak in), and nothing is saved', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    // Omitted fields would pick up the sample's hires, one-offs and opex growth if the sample were the base.
    const partial = { cash: 600_000, monthlyPayroll: 50_000, monthlyOpex: 10_000, horizonMonths: 24 };
    const res = await tool('compare_runway_plans', { a: partial, b: { ...partial, hires: [{ month: 1, monthlyCost: 10_000 }] } });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // Hand-checked in code/test/runway-compare.test.ts: 10.0 months, out in month 11; with the hire 8.57, month 9.
    expect(text).toContain('Runway plan comparison (USD; planning model):');
    expect(text).toMatch(/ {2}Plan A +Plan B/);
    expect(text).toMatch(/ {2}Runway +10\.0 months +8\.6 months/);
    expect(text).toMatch(new RegExp(` {2}Cash-out +${monthPlus(10)} +${monthPlus(8)}`));
    expect(text).toMatch(/ {2}Cash at horizon +\-\$840K +\-\$1\.08M/);
    expect(text).toMatch(/ {2}Status +default dead +default dead/);
    expect(text).toMatch(/ {2}Total raised +\$0 +\$0/);
    expect(text).toMatch(/ {2}Total burn +\$1\.44M +\$1\.68M/);
    expect(text).toMatch(/ {2}Cash-flow positive +never +never/);
    expect(text).toContain('Difference (B - A): runway -1.4 months, cash-out -2 months, cash at horizon -$240K, total raised $0, total burn +$240K. Plan A lasts longer (10.0 months vs 8.6 months).');
    const sc = res.structuredContent;
    expect(sc.view).toBe('runway');
    expect(sc.a).toMatchObject({
      horizonMonths: 24,
      runwayMonths: 10,
      cashOutMonth: 11,
      cashOutLabel: monthPlus(10),
      endCash: -840_000,
      status: 'default-dead',
      defaultAlive: false,
      totalRaised: 0,
      totalBurn: 1_440_000,
      breakevenMonth: null,
      cashFlowPositiveMonth: null,
    });
    expect(sc.b).toMatchObject({ runwayMonths: 8.57, cashOutMonth: 9, cashOutLabel: monthPlus(8), endCash: -1_080_000, totalBurn: 1_680_000 });
    expect(sc.diff).toEqual({
      runwayMonths: -1.43,
      cashOutMonth: -2,
      endCash: -240_000,
      totalRaised: 0,
      totalBurn: 240_000,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'a',
    });
    // A question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('keeps the saved values for omitted fields; a raise adds runway; identical plans show zero difference', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const saved = await tool('runway_simulator', BASE);
    expect(saved.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const raise = await tool('compare_runway_plans', { a: {}, b: { raises: [{ month: 6, amount: 300_000, label: 'Bridge' }] } });
    expect(raise.isError).toBeFalsy();
    const raiseText = raise.content[0].text as string;
    expect(raiseText).toMatch(/ {2}Runway +10\.0 months +15\.0 months/);
    expect(raiseText).toMatch(new RegExp(` {2}Cash-out +${monthPlus(10)} +${monthPlus(15)}`));
    expect(raiseText).toMatch(/ {2}Total raised +\$0 +\$300K/);
    expect(raiseText).toMatch(/ {2}Total burn +\$1\.44M +\$1\.44M/);
    expect(raiseText).toContain('Difference (B - A): runway +5.0 months, cash-out +5 months, cash at horizon +$300K, total raised +$300K, total burn $0. Plan B lasts longer (15.0 months vs 10.0 months).');
    expect(raise.structuredContent.b).toMatchObject({ runwayMonths: 15, cashOutMonth: 16, totalRaised: 300_000, totalBurn: 1_440_000, endCash: -540_000 });
    expect(raise.structuredContent.diff).toMatchObject({ runwayMonths: 5, cashOutMonth: 5, endCash: 300_000, totalRaised: 300_000, totalBurn: 0, lastsLonger: 'b' });
    // The saved plan on both sides: every difference is zero.
    const same = await tool('compare_runway_plans', { a: {}, b: {} });
    expect(same.isError).toBeFalsy();
    expect(same.structuredContent.diff).toEqual({
      runwayMonths: 0,
      cashOutMonth: 0,
      endCash: 0,
      totalRaised: 0,
      totalBurn: 0,
      breakevenMonth: 0,
      cashFlowPositiveMonth: 0,
      lastsLonger: 'tie',
    });
    expect(same.content[0].text).toContain('Difference (B - A): runway 0.0 months, cash-out 0 months, cash at horizon $0, total raised $0, total burn $0. Both plans last the same (10.0 months).');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses a bad plan and names the side (Plan A / Plan B), saving nothing', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const badA = await tool('compare_runway_plans', { a: { cash: 'lots' }, b: {} });
    expect(badA.isError).toBe(true);
    expect(badA.content[0].text).toContain('Plan A: cash: ');
    const badB = await tool('compare_runway_plans', { a: {}, b: { monthlyPayroll: -1 } });
    expect(badB.isError).toBe(true);
    expect(badB.content[0].text).toContain('Plan B: monthlyPayroll: ');
    const badHire = await tool('compare_runway_plans', { a: {}, b: { hires: [{ month: 0, monthlyCost: 1 }] } });
    expect(badHire.isError).toBe(true);
    expect(badHire.content[0].text).toContain('Plan B: hires.0.month: ');
    const unknownB = await tool('compare_runway_plans', { a: {}, b: { monthlyBurn: 5_000 } });
    expect(unknownB.isError).toBe(true);
    expect(unknownB.content[0].text).toContain('Plan B: Unknown field monthlyBurn.');
    const missingB = await tool('compare_runway_plans', { a: {} });
    expect(missingB.isError).toBe(true);
    expect(missingB.content[0].text).toContain('Plan B: ');
    const missingA = await tool('compare_runway_plans', { b: {} });
    expect(missingA.isError).toBe(true);
    expect(missingA.content[0].text).toContain('Plan A: ');
    const extra = await tool('compare_runway_plans', { a: {}, b: {}, save: false });
    expect(extra.isError).toBe(true);
    expect(extra.content[0].text).toContain('Unknown field save.');
  });
});

describe('runway_table over stdio (2026-12-24)', () => {
  /** YYYY-MM of this month plus n months, local time as the server sees it. */
  const monthPlus = (n: number): string => {
    const d = new Date();
    const t = d.getFullYear() * 12 + d.getMonth() + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  };
  /** The bundled sample company's runway plan. */
  const SAMPLE_PLAN = {
    cash: 1_450_000,
    monthlyRevenue: 42_000,
    revenueGrowthPct: 9,
    grossMarginPct: 82,
    monthlyPayroll: 118_000,
    monthlyOpex: 27_000,
    opexGrowthPct: 1,
    hires: [
      { month: 3, title: 'Senior engineer', monthlyCost: 16_000 },
      { month: 5, title: 'Account executive', monthlyCost: 13_000 },
    ],
    raises: [],
    oneOffs: [{ month: 2, amount: 18_000, label: 'SOC 2 audit' }],
    horizonMonths: 36,
  };

  it('on the untouched sample a partial plan starts blank; the full sample plan gives the hand-checked months; nothing is saved', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    // Omitted fields would pick up the sample's hires, one-offs and opex growth if the sample were the base.
    const partial = await tool('runway_table', { cash: 600_000, monthlyPayroll: 50_000, monthlyOpex: 10_000, horizonMonths: 24 });
    expect(partial.isError).toBeFalsy();
    const partialText = partial.content[0].text as string;
    expect(partialText).toContain(`Runway table (USD; planning model, month 1 = ${monthPlus(0)}):`);
    expect(partialText).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +\\$600K +\\$0 +\\$50K +\\$10K +\\$0 +\\$0 +\\$60K +\\$540K`));
    expect(partialText).toMatch(new RegExp(` {2}11 +${monthPlus(10)} +\\$0 +\\$0 +\\$50K +\\$10K +\\$0 +\\$0 +\\$60K +-\\$60K`));
    expect(partialText).toMatch(/ {2}Total +\$600K +\$0 +\$1\.2M +\$240K +\$0 +\$0 +\$1\.44M +-\$840K/);
    expect(partialText).toContain('- Cash runs out in month 11 (' + monthPlus(10) + ').');
    expect(partial.structuredContent.cashOutMonth).toBe(11);
    expect(partial.structuredContent.runwayMonths).toBe(10);
    expect(partial.structuredContent.months).toHaveLength(12);

    // Hand-checked in code/test/runway-table.test.ts: month 1 net burn $110,560, end $1,339,440; month 2 adds the $18K one-off.
    const full = await tool('runway_table', SAMPLE_PLAN);
    expect(full.isError).toBeFalsy();
    const text = full.content[0].text as string;
    expect(text).toContain(`Runway table (USD; planning model, month 1 = ${monthPlus(0)}):`);
    expect(text).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +\\$1\\.45M +\\$42K +\\$118K +\\$27K +\\$0 +\\$0 +\\$111K +\\$1\\.34M`));
    expect(text).toMatch(new RegExp(` {2}2 +${monthPlus(1)} +\\$1\\.34M +\\$45\\.8K +\\$118K +\\$27\\.3K +\\$18K +\\$0 +\\$126K +\\$1\\.21M`));
    expect(text).toMatch(new RegExp(` {2}3 +${monthPlus(2)} +\\$1\\.21M +\\$49\\.9K +\\$134K +\\$27\\.5K +\\$0 +\\$0 +\\$121K +\\$1\\.09M`));
    expect(text).toMatch(/ {2}Total +\$1\.45M +\$9\.92M +\$5\.21M +\$1\.16M +\$18K +\$0 +-\$1\.74M +\$3\.19M/);
    expect(text).toContain('Runway: 13.3 months, default dead. Cash $1.45M, net burn $111K/month.');
    expect(text).toContain(`- Cash runs out in month 14 (${monthPlus(13)}).`);
    expect(text).toContain('- Showing months 1-12 of the 36-month horizon; the Total row covers all 36 months (pass months to see more).');
    const sc = full.structuredContent;
    expect(sc.view).toBe('runway');
    expect(sc.cashOutMonth).toBe(14);
    expect(sc.runwayMonths).toBe(13.31);
    expect(sc.months).toHaveLength(12);
    expect(sc.months[0]).toEqual({ month: 1, label: monthPlus(0), startCash: 1_450_000, revenue: 42_000, costs: 152_560, netBurn: 110_560, endCash: 1_339_440 });
    expect(sc.months[1]).toEqual({ month: 2, label: monthPlus(1), startCash: 1_339_440, revenue: 45_780, costs: 171_510.4, netBurn: 125_730.4, endCash: 1_213_709.6 });
    // A question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('keeps the saved values for omitted fields, honours months, and replaces the saved hires list', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const BASE = { cash: 600_000, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 100, monthlyPayroll: 50_000, monthlyOpex: 10_000, opexGrowthPct: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 24 };
    const saved = await tool('runway_simulator', BASE);
    expect(saved.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');

    const bare = await tool('runway_table', {});
    expect(bare.isError).toBeFalsy();
    const bareText = bare.content[0].text as string;
    expect(bareText).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +\\$600K +\\$0 +\\$50K +\\$10K +\\$0 +\\$0 +\\$60K +\\$540K`));
    expect(bareText).toMatch(new RegExp(` {2}10 +${monthPlus(9)} +\\$60K +\\$0 +\\$50K +\\$10K +\\$0 +\\$0 +\\$60K +\\$0`));
    expect(bareText).toContain(`- Cash runs out in month 11 (${monthPlus(10)}).`);
    expect(bare.structuredContent.cashOutMonth).toBe(11);
    expect(bare.structuredContent.runwayMonths).toBe(10);

    const few = await tool('runway_table', { hires: [{ month: 2, monthlyCost: 10_000 }], months: 4 });
    expect(few.isError).toBeFalsy();
    const fewText = few.content[0].text as string;
    expect(fewText).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +\\$600K +\\$0 +\\$50K +\\$10K +\\$0 +\\$0 +\\$60K +\\$540K`));
    expect(fewText).toMatch(new RegExp(` {2}2 +${monthPlus(1)} +\\$540K +\\$0 +\\$60K +\\$10K +\\$0 +\\$0 +\\$70K +\\$470K`));
    expect(fewText).toMatch(new RegExp(` {2}3 +${monthPlus(2)} +\\$470K +\\$0 +\\$60K +\\$10K +\\$0 +\\$0 +\\$70K +\\$400K`));
    expect(fewText).not.toMatch(new RegExp(` {2}5 +`));
    expect(fewText).toContain('- Showing months 1-4 of the 24-month horizon;');
    expect(few.structuredContent.months).toHaveLength(4);
    expect(few.structuredContent.months[1]).toEqual({ month: 2, label: monthPlus(1), startCash: 540_000, revenue: 0, costs: 70_000, netBurn: 70_000, endCash: 470_000 });

    // Only the cash changes: the saved payroll, opex and horizon stay.
    const cash = await tool('runway_table', { cash: 2_000_000 });
    expect(cash.isError).toBeFalsy();
    expect(cash.content[0].text as string).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +\\$2M +\\$0 +\\$50K +\\$10K +\\$0 +\\$0 +\\$60K +\\$1\\.94M`));
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses bad plan values, months and unknown fields, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    const badCash = await tool('runway_table', { cash: 'lots' });
    expect(badCash.isError).toBe(true);
    expect(badCash.content[0].text).toContain('cash: ');
    const badMonths = await tool('runway_table', { months: 0 });
    expect(badMonths.isError).toBe(true);
    expect(badMonths.content[0].text).toContain('months: Too small: expected number to be >=1');
    const bigMonths = await tool('runway_table', { months: 121 });
    expect(bigMonths.isError).toBe(true);
    expect(bigMonths.content[0].text).toContain('months: Too big: expected number to be <=120');
    const fracMonths = await tool('runway_table', { months: 1.5 });
    expect(fracMonths.isError).toBe(true);
    expect(fracMonths.content[0].text).toContain('months: Invalid input: expected int');
    const unknown = await tool('runway_table', { monthlyBurn: 5_000 });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field monthlyBurn.');
    expect(unknown.content[0].text).toContain('Valid fields: cash, monthlyRevenue, revenueGrowthPct, grossMarginPct, monthlyPayroll, monthlyOpex, opexGrowthPct, hires, raises, oneOffs, horizonMonths, months.');
    const save = await tool('runway_table', { save: false });
    expect(save.isError).toBe(true);
    expect(save.content[0].text).toContain('Unknown field save.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('hiring_plan over stdio (2026-12-26)', () => {
  /** YYYY-MM of this month plus n months, local time as the server sees it. */
  const monthPlus = (n: number): string => {
    const d = new Date();
    const t = d.getFullYear() * 12 + d.getMonth() + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  };

  it('on the untouched sample: no hires equals the saved runway; a new hire shortens it; nothing is saved', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const bare = await tool('hiring_plan', {});
    expect(bare.isError).toBeFalsy();
    const bareText = bare.content[0].text as string;
    expect(bareText).toContain(`Hiring plan (USD; planning model, month 1 = ${monthPlus(0)}, 18-month horizon):`);
    // Hand-checked in code/test/hiring-plan.test.ts: the sample's month 1 ends at $1,339,440.
    expect(bareText).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +0 +\\$0 +\\$153K +\\$111K +\\$1\\.34M`));
    expect(bareText).toContain(`- Saved runway plan (no hires added): cash runs out in month 14 (${monthPlus(13)}); runway 13.3 months.`);
    expect(bareText).toContain('- No hires: the runway is unchanged.');
    expect(bareText).toContain('- Total payroll added over the 18-month horizon: $0.');
    const sc = bare.structuredContent;
    expect(sc.view).toBe('runway');
    expect(sc.months).toHaveLength(18);
    expect(sc.months[0]).toEqual({ month: 1, label: monthPlus(0), headcount: 0, addedPayroll: 0, costs: 152_560, netBurn: 110_560, endCash: 1_339_440 });
    expect(sc.summary).toEqual({
      cashOutMonth: 14,
      cashOutLabel: monthPlus(13),
      runwayMonths: 13.31,
      baselineCashOutMonth: 14,
      baselineCashOutLabel: monthPlus(13),
      baselineRunwayMonths: 13.31,
      runwayDifferenceMonths: 0,
    });
    expect(sc.totals).toEqual({ addedPayroll: 0, monthlyAddedPayroll: 0, hires: 0 });

    // A new $20K hire from month 4, on top of the sample's saved hires: runway 11.29 vs 13.31 months.
    const hired = await tool('hiring_plan', { hires: [{ role: 'Product designer', salary: 20_000, start: 4 }] });
    expect(hired.isError).toBeFalsy();
    const text = hired.content[0].text as string;
    expect(text).toContain(`- Product designer: $20K/month from month 4 (${monthPlus(3)}).`);
    expect(text).toMatch(new RegExp(` {2}4 +${monthPlus(3)} +1 +\\$20K +\\$192K +\\$137K +\\$956K`));
    expect(text).toContain(`- With the 1 hire: cash runs out in month 12 (${monthPlus(11)}); runway 11.3 months.`);
    expect(text).toContain(`- Without the hires (same plan): cash runs out in month 14 (${monthPlus(13)}); runway 13.3 months.`);
    expect(text).toContain('- Runway difference: -2.0 months (shorter with the hires).');
    expect(text).toContain('- Total payroll added over the 18-month horizon: $300K (1 hire; $20K/month by the last month).');
    const hs = hired.structuredContent;
    expect(hs.months[3]).toEqual({ month: 4, label: monthPlus(3), headcount: 1, addedPayroll: 20_000, costs: 191_608.55, netBurn: 137_217.33, endCash: 955_867.74 });
    expect(hs.summary).toMatchObject({ cashOutMonth: 12, runwayMonths: 11.29, baselineCashOutMonth: 14, baselineRunwayMonths: 13.31, runwayDifferenceMonths: -2.02 });
    expect(hs.totals).toEqual({ addedPayroll: 300_000, monthlyAddedPayroll: 20_000, hires: 1 });
    // A question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('on a saved base plan: keeps the saved plan, resolves YYYY-MM starts, a raise, months truncation; nothing saved', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const BASE = { cash: 600_000, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 100, monthlyPayroll: 50_000, monthlyOpex: 10_000, opexGrowthPct: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 24 };
    const saved = await tool('runway_simulator', BASE);
    expect(saved.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');

    // No hires: the saved plan itself, $600K at $60K/month: 10.0 months, out in month 11.
    const bare = await tool('hiring_plan', {});
    expect(bare.isError).toBeFalsy();
    const bareText = bare.content[0].text as string;
    expect(bareText).toMatch(new RegExp(` {2}1 +${monthPlus(0)} +0 +\\$0 +\\$60K +\\$60K +\\$540K`));
    expect(bareText).toMatch(new RegExp(` {2}10 +${monthPlus(9)} +0 +\\$0 +\\$60K +\\$60K +\\$0`));
    expect(bare.structuredContent.summary).toMatchObject({ cashOutMonth: 11, runwayMonths: 10, baselineRunwayMonths: 10, runwayDifferenceMonths: 0 });

    // One $10K hire in month 3, given as a YYYY-MM date two months from now.
    const hired = await tool('hiring_plan', { hires: [{ role: 'Engineer', salary: 10_000, start: monthPlus(2) }] });
    expect(hired.isError).toBeFalsy();
    const text = hired.content[0].text as string;
    expect(text).toContain(`- Engineer: $10K/month from month 3 (${monthPlus(2)}).`);
    expect(text).toMatch(new RegExp(` {2}2 +${monthPlus(1)} +0 +\\$0 +\\$60K +\\$60K +\\$480K`));
    expect(text).toMatch(new RegExp(` {2}3 +${monthPlus(2)} +1 +\\$10K +\\$70K +\\$70K +\\$410K`));
    expect(text).toContain(`- With the 1 hire: cash runs out in month 9 (${monthPlus(8)}); runway 8.9 months.`);
    expect(text).toContain(`- Without the hires (same plan): cash runs out in month 11 (${monthPlus(10)}); runway 10.0 months.`);
    expect(hired.structuredContent.summary).toMatchObject({ cashOutMonth: 9, runwayMonths: 8.86, baselineCashOutMonth: 11, baselineRunwayMonths: 10, runwayDifferenceMonths: -1.14 });
    expect(hired.structuredContent.totals).toEqual({ addedPayroll: 160_000, monthlyAddedPayroll: 10_000, hires: 1 });

    // A raise in month 6 applies to both sides; months 6 truncates the horizon.
    const raised = await tool('hiring_plan', { months: 6, raise: { amount: 300_000, month: 6 }, hires: [{ role: 'Engineer', salary: 10_000, start: 3 }] });
    expect(raised.isError).toBeFalsy();
    const raisedText = raised.content[0].text as string;
    expect(raisedText).toMatch(new RegExp(` {2}6 +${monthPlus(5)} +1 +\\$10K +\\$70K +\\$70K +\\$500K`));
    expect(raisedText).toContain(`- Includes a planned raise of $300K in month 6 (${monthPlus(5)}), in both plans.`);
    expect(raised.structuredContent.months).toHaveLength(6);
    expect(raised.structuredContent.summary.cashOutMonth).toBeNull();
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses invalid hires, start months, months, raise and unknown fields, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    const salary = await tool('hiring_plan', { hires: [{ role: 'Dev', salary: 0, start: 1 }] });
    expect(salary.isError).toBe(true);
    expect(salary.content[0].text).toContain('hires.0.salary: salary must be more than 0');
    const start0 = await tool('hiring_plan', { hires: [{ role: 'Dev', salary: 10_000, start: 0 }] });
    expect(start0.isError).toBe(true);
    expect(start0.content[0].text).toContain('hires.0.start: ');
    const start25 = await tool('hiring_plan', { hires: [{ role: 'Dev', salary: 10_000, start: 25 }] });
    expect(start25.isError).toBe(true);
    expect(start25.content[0].text).toContain('hires.0.start: ');
    const past = await tool('hiring_plan', { hires: [{ role: 'Dev', salary: 10_000, start: monthPlus(-1) }] });
    expect(past.isError).toBe(true);
    expect(past.content[0].text).toContain('Hire 1 (Dev): start');
    expect(past.content[0].text).toContain('is before the current month');
    const far = await tool('hiring_plan', { hires: [{ role: 'Dev', salary: 10_000, start: monthPlus(25) }] });
    expect(far.isError).toBe(true);
    expect(far.content[0].text).toContain('Hire 1 (Dev): start');
    expect(far.content[0].text).toContain('the latest is month 24');
    const many = await tool('hiring_plan', { hires: Array.from({ length: 21 }, () => ({ role: 'Dev', salary: 1_000, start: 1 })) });
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain('hires: Too big');
    const months = await tool('hiring_plan', { months: 37 });
    expect(months.isError).toBe(true);
    expect(months.content[0].text).toContain('months: Too big: expected number to be <=36');
    const raise = await tool('hiring_plan', { raise: { amount: 0 } });
    expect(raise.isError).toBe(true);
    expect(raise.content[0].text).toContain('raise.amount: raise.amount must be more than 0');
    const unknown = await tool('hiring_plan', { burn: 5_000 });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field burn. Valid fields: hires, months, raise.');
    const save = await tool('hiring_plan', { save: false });
    expect(save.isError).toBe(true);
    expect(save.content[0].text).toContain('Unknown field save.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('vesting_schedule over stdio (2026-12-24)', () => {
  const capTable = {
    holders: [
      { id: 'h-alice', name: 'Alice', kind: 'founder', shares: 8_000_000 },
      { id: 'h-bob', name: 'Bob', kind: 'founder', shares: 1_000_000 },
    ],
    optionsGranted: 0,
    optionPoolAvailable: 0,
    optionGrants: [
      { id: 'g-alice', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
      { id: 'g-bob', holder: 'Bob', shares: 500_000, strikePrice: 0.5 },
    ],
  };

  it('shows every grant by default, with the hand-computed 13-month and 48-month numbers, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const set = await tool('cap_table_modeler', capTable);
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('vesting_schedule', { asOf: '2026-02-01' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Vesting schedule as of 2026-02-01 (USD; planning model, not legal advice):');
    expect(text).toContain('Alice — grant g-alice:');
    expect(text).toContain('  Vested at 2026-02-01: 270,833 of 1,000,000 (27.1%); unvested 729,167; exercised 0.');
    expect(text).toMatch(/ {2}2026-01-01 +250,000 +750,000 +0 +25%/);
    expect(text).toMatch(/ {2}2026-02-01 +270,833 +729,167 +0 +27\.1%/);
    expect(text).toMatch(/ {2}2029-01-01 +1,000,000 +0 +0 +100%/);
    expect(text).toContain('Bob — grant g-bob:');
    expect(text).toContain('  Not time-based (no vesting schedule): 500,000 options at USD 0.5000 a share; 0 exercised.');
    const { asOf, grants } = res.structuredContent;
    expect(asOf).toBe('2026-02-01');
    expect(grants.map((g: { id: string }) => g.id)).toEqual(['g-alice', 'g-bob']);
    expect(grants[0]).toMatchObject({
      holder: 'Alice',
      grantDate: '2025-01-01',
      totalMonths: 48,
      cliffMonths: 12,
      shares: 1_000_000,
      strikePrice: 0.1,
      exercised: 0,
      vestedAtAsOf: 270_833,
      unvestedAtAsOf: 729_167,
    });
    expect(grants[0].schedule).toHaveLength(37);
    expect(grants[0].schedule[1]).toEqual({ date: '2026-02-01', vested: 270_833 });
    expect(grants[0].schedule[36]).toEqual({ date: '2029-01-01', vested: 1_000_000 });
    expect(grants[1]).toMatchObject({ grantDate: null, totalMonths: null, cliffMonths: null, vestedAtAsOf: 500_000, unvestedAtAsOf: 0, schedule: [] });
    // The call is a question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('at 48 months all vested; before the cliff 0; before the grant date 0', async () => {
    const at48 = await tool('vesting_schedule', { grant: 'g-alice', asOf: '2029-01-01' });
    expect(at48.isError).toBeFalsy();
    expect(at48.content[0].text).toContain('  Vested at 2029-01-01: 1,000,000 of 1,000,000 (100%); unvested 0; exercised 0.');
    expect(at48.structuredContent.grants[0]).toMatchObject({ vestedAtAsOf: 1_000_000, unvestedAtAsOf: 0 });
    const beforeCliff = await tool('vesting_schedule', { grant: 'Alice', asOf: '2025-12-31' });
    expect(beforeCliff.isError).toBeFalsy();
    expect(beforeCliff.content[0].text).toContain('  Vested at 2025-12-31: 0 of 1,000,000 (0%); unvested 1,000,000; exercised 0 — before the 12-month cliff (2026-01-01).');
    expect(beforeCliff.structuredContent.grants[0]).toMatchObject({ vestedAtAsOf: 0, unvestedAtAsOf: 1_000_000 });
    const beforeGrant = await tool('vesting_schedule', { grant: 'g-alice', asOf: '2024-12-31' });
    expect(beforeGrant.isError).toBeFalsy();
    expect(beforeGrant.content[0].text).toContain('  Vested at 2024-12-31: 0 of 1,000,000 (0%); unvested 1,000,000; exercised 0 — the as-of date is before the grant date (2025-01-01).');
    expect(beforeGrant.structuredContent.grants[0]).toMatchObject({ vestedAtAsOf: 0, unvestedAtAsOf: 1_000_000 });
  });

  it('filters by holder name or id, or grant id; shows exercised shares; measures at asOf, not the round close date', async () => {
    // An exercised grant with a round closeDate, so the cap table accepts the exercise; vesting_schedule still
    // measures at its own asOf (2026-02-01: 270,833 vested), not at the round's closeDate (2026-01-01: 250,000).
    const set = await tool('cap_table_modeler', {
      holders: [{ id: 'h-alice', name: 'Alice', kind: 'founder', shares: 8_000_000 }],
      optionGrants: [{ id: 'g-alice', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 100_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-01-01' },
    });
    expect(set.isError).toBeFalsy();
    const byName = await tool('vesting_schedule', { grant: 'alice', asOf: '2026-02-01' });
    expect(byName.isError).toBeFalsy();
    expect(byName.structuredContent.grants.map((g: { id: string }) => g.id)).toEqual(['g-alice']);
    expect(byName.structuredContent.grants[0]).toMatchObject({ exercised: 100_000, vestedAtAsOf: 270_833, unvestedAtAsOf: 729_167 });
    expect(byName.content[0].text).toContain('  Vested at 2026-02-01: 270,833 of 1,000,000 (27.1%); unvested 729,167; exercised 100,000.');
    // Holder row id and grant id filter the same grant.
    for (const g of ['h-alice', 'g-alice']) {
      const r = await tool('vesting_schedule', { grant: g, asOf: '2026-01-01' });
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent.grants.map((x: { id: string }) => x.id)).toEqual(['g-alice']);
      expect(r.structuredContent.grants[0]).toMatchObject({ vestedAtAsOf: 250_000, unvestedAtAsOf: 750_000 });
    }
    const miss = await tool('vesting_schedule', { grant: 'Zed', asOf: '2026-02-01' });
    expect(miss.isError).toBeFalsy();
    expect(miss.content[0].text).toContain('Vesting schedule: no option grant matches "Zed"');
    expect(miss.structuredContent.grants).toEqual([]);
  });

  it('on an empty cap table says there are no grants; refuses bad arguments and saves nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const none = await tool('vesting_schedule', { asOf: '2026-02-01' });
    expect(none.isError).toBeFalsy();
    expect(none.content[0].text).toContain('Vesting schedule: no option grants on the saved cap table.');
    expect(none.structuredContent).toMatchObject({ asOf: '2026-02-01', grants: [] });
    const before = readFileSync(workspaceFile, 'utf8');
    const badDate = await tool('vesting_schedule', { asOf: '2026-02-30' });
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('asOf');
    expect(badDate.content[0].text).toContain('Not a calendar date');
    const badGrant = await tool('vesting_schedule', { grant: '' });
    expect(badGrant.isError).toBe(true);
    expect(badGrant.content[0].text).toContain('grant must not be empty');
    const unknown = await tool('vesting_schedule', { holder: 'Alice' });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field holder');
    expect(unknown.content[0].text).toContain('Valid fields: grant, asOf');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('cap_table_diff over stdio (2026-12-24)', () => {
  it('on the untouched sample: a what-if priced round changes founders and adds the investor, and nothing is saved', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('cap_table_diff', {
      round: { name: 'Series B', investor: 'Acme Ventures', preMoney: 40_000_000, investment: 12_000_000, targetPoolPct: 10 },
    });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    // Hand-checked in code/test/cap-table-diff.test.ts: saved Series A ($6M at $24M pre, 10% pool) vs Series B
    // ($12M at $40M pre, 10% pool): Maya 30.7207% -> 29.3704% (-1.3504 points), postFD 14,648,083.62 -> 15,321,558.73.
    expect(text).toContain('Cap table what-if diff: saved cap table vs what-if (USD; planning model, not legal advice):');
    expect(text).toContain('- The what-if round (Series B) replaces the saved round (Series A), as in cap_table_modeler:');
    expect(text).toMatch(/ {2}Holder +Shares before +Shares after +Δ shares +% before +% after +Δ %/);
    expect(text).toMatch(/ {2}Maya \(CEO\) +4,500,000 +4,500,000 +0 +30\.7% +29\.4% +-1\.4 pts/);
    expect(text).toMatch(/ {2}Jonas \(CTO\) +3,500,000 +3,500,000 +0 +23\.9% +22\.8% +-1\.1 pts/);
    expect(text).toMatch(/ {2}Option pool \(unissued\) +1,464,808 +1,532,156 +\+67,348 +10% +10% +0 pts/);
    expect(text).toContain('- Added: Acme Ventures (Series B) 3,535,744 shares (23.1%).');
    expect(text).toContain('- Removed: Lead investor (Series A) 2,929,617 shares (20%).');
    expect(text).toContain('- Totals: fully diluted shares 14,648,084 before → 15,321,559 after; new shares issued +673,475.');
    const sc = res.structuredContent;
    expect(sc.view).toBe('captable');
    expect(sc.before).toMatchObject({ roundName: 'Series A' });
    expect(sc.before.fullyDilutedShares).toBeCloseTo(14_648_083.62, 2);
    expect(sc.after).toMatchObject({ roundName: 'Series B' });
    expect(sc.after.fullyDilutedShares).toBeCloseTo(15_321_558.73, 2);
    const maya = sc.holders.find((h: { holder: string }) => h.holder === 'Maya (CEO)');
    expect(maya).toEqual({
      holder: 'Maya (CEO)',
      beforeShares: 4_500_000,
      afterShares: 4_500_000,
      beforePct: maya.beforePct,
      afterPct: maya.afterPct,
      deltaShares: 0,
      deltaPct: maya.deltaPct,
    });
    expect(maya.beforePct).toBeCloseTo(30.7207, 4);
    expect(maya.afterPct).toBeCloseTo(29.3704, 4);
    expect(maya.deltaPct).toBeCloseTo(-1.3504, 4);
    expect(sc.added).toHaveLength(1);
    expect(sc.added[0].holder).toBe('Acme Ventures (Series B)');
    expect(sc.added[0].shares).toBeCloseTo(3_535_744.32, 2);
    expect(sc.added[0].pct).toBeCloseTo(23.0769, 4);
    expect(sc.removed).toHaveLength(1);
    expect(sc.removed[0].holder).toBe('Lead investor (Series A)');
    expect(sc.removed[0].shares).toBeCloseTo(2_929_616.72, 2);
    expect(sc.totals).toEqual({ fullyDilutedBefore: sc.before.fullyDilutedShares, fullyDilutedAfter: sc.after.fullyDilutedShares, newSharesIssued: sc.totals.newSharesIssued });
    expect(sc.totals.newSharesIssued).toBeCloseTo(673_475.11, 2);
    // A question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('changes nothing when the what-if matches the saved cap table; lists a removed and an added holder', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const saved = {
      holders: [
        { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
        { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
      ],
      optionsGranted: 600_000,
      optionPoolAvailable: 400_000,
      safes: [
        { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
        { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
      ],
      round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
    };
    const set = await tool('cap_table_modeler', saved);
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const same = await tool('cap_table_diff', {});
    expect(same.isError).toBeFalsy();
    expect(same.content[0].text).toContain("No holder's ownership changes: the what-if gives the same cap table as the saved one.");
    expect(same.content[0].text).toContain('- Totals: fully diluted shares 14,648,084 before → 14,648,084 after; new shares issued 0.');
    expect(same.content[0].text).not.toContain('Δ shares');
    expect(same.structuredContent.holders).toHaveLength(8);
    expect(same.structuredContent.holders.every((h: { deltaShares: number; deltaPct: number }) => h.deltaShares === 0 && h.deltaPct === 0)).toBe(true);
    expect(same.structuredContent.added).toEqual([]);
    expect(same.structuredContent.removed).toEqual([]);
    expect(same.structuredContent.totals.newSharesIssued).toBe(0);

    // Omitted fields keep the saved values (SAFEs and the round still apply); Advisors is dropped, New Angel added.
    const moved = await tool('cap_table_diff', {
      holders: [
        { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
        { name: 'New Angel', kind: 'investor', shares: 250_000 },
      ],
    });
    expect(moved.isError).toBeFalsy();
    const text = moved.content[0].text as string;
    expect(text).toContain('- Added: New Angel 250,000 shares (1.7%).');
    expect(text).toContain('- Removed: Advisors 100,000 shares (0.7%).');
    expect(text).toContain('- Totals: fully diluted shares 14,648,084 before → 14,898,955 after; new shares issued +250,871.');
    expect(moved.structuredContent.removed.map((x: { holder: string }) => x.holder)).toEqual(['Advisors']);
    expect(moved.structuredContent.added.map((x: { holder: string }) => x.holder)).toEqual(['New Angel']);
    expect(moved.structuredContent.after.roundName).toBe('Series A');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses bad arguments naming the field (save is not a field), and says when the diff cannot be computed', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    const save = await tool('cap_table_diff', { save: false });
    expect(save.isError).toBe(true);
    expect(save.content[0].text).toContain('Unknown field save. Valid fields: holders, optionsGranted, optionPoolAvailable, safes, notes, secondaries, optionGrants, round, laterRounds, exitValue, dissolution, exitDate.');
    const badRound = await tool('cap_table_diff', { round: { preMoney: 'lots', investment: 1_000_000 } });
    expect(badRound.isError).toBe(true);
    expect(badRound.content[0].text).toContain('round.preMoney: ');
    const badHolder = await tool('cap_table_diff', { holders: [{ name: 'Maya', shares: 1.5 }] });
    expect(badHolder.isError).toBe(true);
    expect(badHolder.content[0].text).toContain('holders.0.shares: ');
    const badDate = await tool('cap_table_diff', { exitDate: '2026-02-30' });
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('exitDate: Not a calendar date');
    const badExit = await tool('cap_table_diff', { exitValue: -1 });
    expect(badExit.isError).toBe(true);
    expect(badExit.content[0].text).toContain('exitValue: ');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
    // On an empty cap table there is nothing to compare: one line, not an error.
    const empty = await tool('cap_table_diff', {});
    expect(empty.isError).toBeFalsy();
    expect(empty.content[0].text).toContain('Cap table diff: cannot be computed (The cap table needs at least one holder with shares.).');
    expect(empty.structuredContent.holders).toEqual([]);
    expect(empty.structuredContent.totals).toEqual({ fullyDilutedBefore: 0, fullyDilutedAfter: 0, newSharesIssued: 0 });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('term_sheet_draft over stdio (2026-12-24)', () => {
  const draftArgs = {
    preMoney: 24_000_000,
    investment: 6_000_000,
    poolTopUp: { percentOfPost: 10 },
    investor: 'Lead investor',
    roundName: 'Series A',
    liquidation: { multiple: 1, participating: false },
    antiDilution: 'broad-based',
    boardSeats: { total: 3, investor: 1 },
    proRataPct: 100,
  };

  it('drafts the Markdown term sheet on the sample and returns the computed numbers, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('term_sheet_draft', draftArgs);
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text;
    expect(text).toContain('# Term Sheet — Lumen Labs (sample)');
    expect(text).toContain('**Date:** [DATE]');
    expect(text).toContain('| Amount | $6M |');
    expect(text).toContain('| Pre-money valuation | $24M |');
    expect(text).toContain('| Price per share | USD 2.0480 |');
    expect(text).toContain('| Post-money valuation | $30M |');
    expect(text).toContain('| Fully diluted shares after | 14,648,084 |');
    expect(text).toContain('| Maya (CEO) | 4,500,000 | 49.5% | 4,500,000 | 30.7% |');
    expect(text).toContain('| Cedar Angels | 0 | 0% | 665,854 | 4.5% |');
    expect(text).toContain('| Lead investor (Series A) | 0 | 0% | 2,929,617 | 20% |');
    expect(text).toContain('**Liquidation preference — 1x non-participating:**');
    expect(text).toContain('**Anti-dilution — Broad-based weighted average:**');
    expect(text).toContain('**Board seats — 3 directors (1 new investor, 2 founders, 0 independent):**');
    expect(text).toContain('**Pro rata rights — full pro rata (100% of its pro rata share in later rounds):**');
    expect(text).toContain('It is not legal advice');
    const sc = res.structuredContent;
    // The view draws the draft panel on the cap table view from this payload (round 37): it carries the workspace
    // and opens the captable view, plus the draft fields the panel reads.
    expect(sc.view).toBe('captable');
    expect(sc.workspace.company.name).toBe('Lumen Labs (sample)');
    expect(sc.company).toBe('Lumen Labs (sample)');
    expect(sc.round).toMatchObject({
      name: 'Series A',
      investor: 'Lead investor',
      preMoney: 24_000_000,
      investment: 6_000_000,
      postMoney: 30_000_000,
      fullyDilutedSharesBefore: 9_100_000,
    });
    expect(sc.round.pricePerShare).toBeCloseTo(2.04804948, 6);
    expect(sc.round.newShares).toBeCloseTo(2_929_616.72, 2);
    expect(sc.round.fullyDilutedSharesAfter).toBeCloseTo(14_648_083.62, 2);
    expect(sc.round.poolTopUp).toBeCloseTo(1_064_808.36, 2);
    expect(sc.ownership.map((o: any) => o.holder)).toEqual([
      'Maya (CEO)',
      'Jonas (CTO)',
      'Advisors',
      'Options granted',
      'Cedar Angels',
      'Harbor Capital',
      'Option pool (unissued)',
      'Lead investor (Series A)',
    ]);
    expect(sc.ownership.find((o: any) => o.holder === 'Lead investor (Series A)')).toMatchObject({ kind: 'new-investor', pctAfter: 20 });
    expect(sc.ownership.find((o: any) => o.holder === 'Cedar Angels')).toMatchObject({ kind: 'safe' });
    expect(sc.terms).toMatchObject({
      antiDilution: { type: 'broad-based', label: 'Broad-based weighted average', modelled: false },
      boardSeats: { total: 3, investor: 1, founder: 2, independent: 0 },
      proRataPct: 100,
    });
    expect(sc.markdown).toBe(text);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('uses a saved profile name (escaped) and a SAFE on the saved cap table, and reads the saved round name', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('set_company_profile', { name: 'Acme *Labs* [Inc.]' });
    await tool('cap_table_modeler', {
      holders: [
        { id: 'ann', name: 'Ann', kind: 'founder', shares: 8_000_000 },
        { id: 'bo', name: 'Bo', kind: 'founder', shares: 2_000_000 },
      ],
      safes: [{ investor: 'Northwind Angels', amount: 1_000_000, kind: 'post-money', cap: 10_000_000 }],
      round: { name: 'Seed', preMoney: 20_000_000, investment: 5_000_000 },
    });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('term_sheet_draft', { preMoney: 20_000_000, investment: 5_000_000, antiDilution: 'none' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text;
    expect(text).toContain('# Term Sheet — Acme \\*Labs\\* \\[Inc.\\]');
    expect(text).toContain('**Company:** Acme \\*Labs\\* \\[Inc.\\]  ');
    // Post-money SAFE $1M at a $10M cap: 1/10 of the Company Capitalization C = 10M + C/10 -> C = 11,111,111.11;
    // SAFE 1,111,111.11 shares; price = 20M / 11,111,111.11 = 1.8; new shares = 5M / 1.8 = 2,777,777.78;
    // postFD = 13,888,888.89; Ann 57.6%, Bo 14.4%, Northwind 8%, new investor 20%.
    expect(res.structuredContent.round.name).toBe('Seed');
    expect(res.structuredContent.round.pricePerShare).toBeCloseTo(1.8, 9);
    expect(res.structuredContent.round.fullyDilutedSharesAfter).toBeCloseTo(13_888_888.89, 2);
    const safe = res.structuredContent.ownership.find((o: any) => o.kind === 'safe');
    expect(safe.holder).toBe('Northwind Angels');
    expect(safe.sharesAfter).toBeCloseTo(1_111_111.11, 2);
    expect(safe.pctAfter).toBeCloseTo(8, 6);
    expect(text).toContain('Northwind Angels (SAFE, 1,111,111 shares)');
    expect(text).toContain('- **Anti-dilution — None:**');
    expect(text).toContain('The saved priced round (Seed) is replaced by this draft');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses bad arguments and a round that cannot be priced, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    const missing = await tool('term_sheet_draft', {});
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('preMoney: ');
    const badPre = await tool('term_sheet_draft', { preMoney: 0, investment: 1_000_000 });
    expect(badPre.isError).toBe(true);
    expect(badPre.content[0].text).toContain('preMoney: preMoney must be more than 0');
    const badSeats = await tool('term_sheet_draft', { preMoney: 4_000_000, investment: 1_000_000, boardSeats: { total: 3, investor: 4 } });
    expect(badSeats.isError).toBe(true);
    expect(badSeats.content[0].text).toContain('boardSeats.investor: investor (4) cannot be more than total (3).');
    const badAnti = await tool('term_sheet_draft', { preMoney: 4_000_000, investment: 1_000_000, antiDilution: 'ratchet' });
    expect(badAnti.isError).toBe(true);
    expect(badAnti.content[0].text).toContain('antiDilution: ');
    const unknown = await tool('term_sheet_draft', { preMoney: 4_000_000, investment: 1_000_000, save: false });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field save. Valid fields: preMoney, investment, poolTopUp, targetPoolPct, liquidation, antiDilution, boardSeats, proRataPct, payToPlay, investor, roundName, closeDate.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
    // An empty cap table cannot be priced: a clear error, not a draft.
    const empty = await tool('term_sheet_draft', { preMoney: 4_000_000, investment: 1_000_000 });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toBe('Term sheet draft: cannot be computed (The cap table needs at least one holder with shares.).');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('cap_table_audit over stdio (2026-12-24)', () => {
  it('audits the sample cap table: three info items, no errors, nothing saved', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('cap_table_audit', { asOf: '2026-12-24' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text;
    expect(text.startsWith('Cap table audit (USD; planning model, not legal advice):')).toBe(true);
    expect(text).toContain('Info (3):');
    expect(text).toContain('  - [cap_below_premoney] Cedar Angels: the post-money SAFE cap ($8M) is below the Series A pre-money ($24M)');
    expect(text).toContain('  - [cap_and_discount_both_set] Harbor Capital: both a valuation cap ($12M) and a 20% discount are set on this SAFE.');
    expect(text).toContain('0 errors, 0 warnings, 3 info — no errors or warnings');
    expect(text).not.toContain('Errors (');
    expect(text).not.toContain('Warnings (');
    const sc = res.structuredContent;
    expect(sc.ok).toBe(true);
    // The view draws the audit panel on the cap table view from this payload (round 38): it carries the workspace
    // and opens the captable view, plus the audit fields the panel reads.
    expect(sc.view).toBe('captable');
    expect(sc.workspace.company.name).toBe('Lumen Labs (sample)');
    expect(sc.workspace.capTable.holders.length).toBeGreaterThan(0);
    expect(sc.empty).toBe(false);
    expect(sc.counts).toEqual({ error: 0, warning: 0, info: 3 });
    expect(sc.findings.map((f: any) => f.code)).toEqual(['cap_below_premoney', 'cap_below_premoney', 'cap_and_discount_both_set']);
    expect(sc.findings.map((f: any) => f.holder)).toEqual(['Cedar Angels', 'Harbor Capital', 'Harbor Capital']);
    for (const f of sc.findings) expect(text).toContain(`  - [${f.code}] ${f.message}`);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('says "No problems found" on a clean saved cap table and keeps it ok', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('cap_table_modeler', {
      holders: [
        { name: 'Maya Chen', kind: 'founder', shares: 6_000_000 },
        { name: 'Jonas Park', kind: 'founder', shares: 4_000_000 },
      ],
      optionPoolAvailable: 1_000_000,
      round: { name: 'Seed', investor: 'Harbor Ventures', preMoney: 10_000_000, investment: 2_500_000 },
    });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('cap_table_audit', { asOf: '2026-12-24' });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toBe('Cap table audit (USD; planning model, not legal advice):\n\nNo problems found');
    expect(res.structuredContent.view).toBe('captable');
    expect(res.structuredContent.ok).toBe(true);
    expect(res.structuredContent.empty).toBe(false);
    expect(res.structuredContent.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(res.structuredContent.findings).toEqual([]);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('reports an empty workspace, a zero-share holder error, and bad arguments as errors, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const empty = await tool('cap_table_audit', {});
    expect(empty.isError).toBeFalsy();
    expect(empty.content[0].text).toContain('The cap table is empty: no holders, SAFEs, notes, option grants, option pool or priced round to audit.');
    expect(empty.structuredContent.view).toBe('captable');
    expect(empty.structuredContent.workspace.capTable.holders).toEqual([]);
    expect(empty.structuredContent.ok).toBe(true);
    expect(empty.structuredContent.empty).toBe(true);
    expect(empty.structuredContent.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(empty.structuredContent.findings).toEqual([]);

    await tool('cap_table_modeler', {
      holders: [
        { name: 'Maya Chen', kind: 'founder', shares: 10_000_000 },
        { name: 'Ghost', kind: 'founder', shares: 0 },
      ],
      optionPoolAvailable: 1_000_000,
    });
    const before = readFileSync(workspaceFile, 'utf8');
    const dirty = await tool('cap_table_audit', { asOf: '2026-12-24' });
    expect(dirty.isError).toBeFalsy();
    expect(dirty.structuredContent.view).toBe('captable');
    expect(dirty.structuredContent.ok).toBe(false);
    expect(dirty.structuredContent.empty).toBe(false);
    expect(dirty.structuredContent.counts).toEqual({ error: 1, warning: 0, info: 0 });
    expect(dirty.structuredContent.findings[0]).toMatchObject({ severity: 'error', code: 'holder_zero_shares', holder: 'Ghost', field: 'shares' });
    expect(dirty.content[0].text).toContain('Errors (1):');
    expect(dirty.content[0].text).toContain('1 error, 0 warnings, 0 info — fix the error before sharing');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);

    const unknown = await tool('cap_table_audit', { save: false });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field save. Valid fields: asOf.');
    const badDate = await tool('cap_table_audit', { asOf: '2026-2-1' });
    expect(badDate.isError).toBe(true);
    expect(badDate.content[0].text).toContain('asOf: Use YYYY-MM-DD');
    const outOfRange = await tool('cap_table_audit', { asOf: '2200-01-01' });
    expect(outOfRange.isError).toBe(true);
    expect(outOfRange.content[0].text).toContain('asOf: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('safe_scenarios over stdio (2026-12-26)', () => {
  const sample = {
    holders: [
      { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
      { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
      { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
    ],
    optionsGranted: 600_000,
    optionPoolAvailable: 400_000,
    safes: [
      { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
      { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
    ],
    round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
  };

  it('models the first SAFE at 0.5x..2x its cap on the sample, returns structured scenarios, and saves nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const set = await tool('cap_table_modeler', sample);
    expect(set.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('safe_scenarios', {});
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text.startsWith('SAFE scenarios: Cedar Angels — post-money SAFE, $500K at a cap of $8M (USD; planning model, not legal advice):')).toBe(true);
    expect(text).toContain('Pre-money  Price/share  Conversion price     Shares  Ownership  Binding');
    expect(text).toMatch(/ {2}\$4M +USD 0\.1437 +USD 0\.1437 +3,480,000 +5% +round/);
    expect(text).toMatch(/ {2}\$8M +USD 0\.5575 +USD 0\.5575 +896,907 +3\.6% +round/);
    expect(text).toMatch(/ {2}\$12M +USD 0\.9527 +USD 0\.7203 +694,135 +3\.7% +cap/);
    expect(text).toMatch(/ {2}\$16M +USD 1\.3395 +USD 0\.7475 +668,877 +4\.1% +cap/);
    expect(text).toContain("- Each valuation replaces the saved priced round's pre-money: the same $6M investment, its option pool terms apply.");
    const sc = res.structuredContent;
    expect(sc.instrument).toMatchObject({ source: 'saved', kind: 'safe', type: 'safe post-money', id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, cap: 8_000_000, discountPct: null });
    expect(sc.scenarios.map((s: { preMoney: number }) => s.preMoney)).toEqual([4_000_000, 6_000_000, 8_000_000, 12_000_000, 16_000_000]);
    expect(sc.scenarios.map((s: { binding: string }) => s.binding)).toEqual(['round', 'round', 'round', 'cap', 'cap']);
    expect(sc.scenarios[0].pricePerShare).toBeCloseTo(0.14367816, 8);
    expect(sc.scenarios[0].shares).toBeCloseTo(3_480_000, 2);
    expect(sc.scenarios[0].ownershipPct).toBeCloseTo(5, 4);
    expect(sc.scenarios[3].conversionPrice).toBeCloseTo(0.72032062, 8);
    expect(sc.scenarios[4].ownershipPct).toBeCloseTo(4.0727, 4);
    expect(Array.isArray(sc.notes)).toBe(true);
    expect(sc.notes.length).toBeGreaterThan(0);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('selects the second SAFE by index, a note by id, and models a hypothetical note with interest', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('cap_table_modeler', {
      ...sample,
      notes: [{ id: 'n1', investor: 'Ann', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01', cap: 10_000_000 }],
      round: { ...sample.round, closeDate: '2026-01-01' },
    });
    const before = readFileSync(workspaceFile, 'utf8');
    const harbor = await tool('safe_scenarios', { index: 1, preMoneys: [6_000_000, 12_000_000, 24_000_000] });
    expect(harbor.isError).toBeFalsy();
    expect(harbor.content[0].text).toContain('SAFE scenarios: Harbor Capital — post-money SAFE, $1M at a cap of $12M, 20% discount');
    expect(harbor.structuredContent.instrument).toMatchObject({ id: 'safe-2', investor: 'Harbor Capital' });
    expect(harbor.structuredContent.scenarios.map((s: { binding: string }) => s.binding)).toEqual(['discount', 'discount', 'cap']);
    expect(harbor.structuredContent.scenarios[0].conversionPrice).toBeCloseTo(0.22988506, 5);

    const note = await tool('safe_scenarios', { id: 'n1', preMoneys: [10_000_000, 20_000_000] });
    expect(note.isError).toBeFalsy();
    expect(note.structuredContent.instrument).toMatchObject({ kind: 'note', id: 'n1', investor: 'Ann', interestRatePct: 10, issueDate: '2025-01-01', closeDate: '2026-01-01', interest: 50_000, convertingAmount: 550_000 });
    expect(note.content[0].text).toContain('- Interest: $500K at 10% simple from 2025-01-01 to 2026-01-01 is $50K (365 days); $550K converts.');
    expect(note.structuredContent.scenarios).toHaveLength(2);

    const hypo = await tool('safe_scenarios', {
      type: 'note',
      amount: 200_000,
      cap: 10_000_000,
      interestRatePct: 8,
      issueDate: '2025-06-01',
      closeDate: '2026-06-01',
      preMoneys: [10_000_000],
    });
    expect(hypo.isError).toBeFalsy();
    expect(hypo.structuredContent.instrument).toMatchObject({ source: 'hypothetical', kind: 'note', id: null, investor: 'Hypothetical note', interest: 16_000, convertingAmount: 216_000 });
    expect(hypo.content[0].text).toContain('- The hypothetical note is added alongside any saved SAFEs and notes; nothing is saved.');
    expect(hypo.structuredContent.scenarios).toHaveLength(1);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('says the cap table is empty or has no SAFE or note instead of failing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const empty = await tool('safe_scenarios', {});
    expect(empty.isError).toBeFalsy();
    expect(empty.content[0].text).toBe('The cap table is empty: no holders, SAFEs or notes. Add holders and a SAFE or note in cap_table_modeler first, or pass a hypothetical (type, amount, cap).');
    expect(empty.structuredContent.instrument).toBeNull();
    expect(empty.structuredContent.scenarios).toEqual([]);
    expect(empty.structuredContent.notes).toEqual([empty.content[0].text]);

    await tool('cap_table_modeler', { holders: [{ name: 'Maya', kind: 'founder', shares: 9_000_000 }] });
    const none = await tool('safe_scenarios', {});
    expect(none.isError).toBeFalsy();
    expect(none.content[0].text).toContain('No SAFE or convertible note on the saved cap table.');
    expect(none.structuredContent.instrument).toBeNull();
  });

  it('refuses bad arguments with a clear error and saves nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('cap_table_modeler', sample);
    const before = readFileSync(workspaceFile, 'utf8');
    const unknown = await tool('safe_scenarios', { save: false });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field save. Valid fields: id, index, type, amount, cap, discountPct, interestRatePct, issueDate, maturityDate, preMoneys, investment, closeDate.');
    const emptyVals = await tool('safe_scenarios', { preMoneys: [] });
    expect(emptyVals.isError).toBe(true);
    expect(emptyVals.content[0].text).toContain('preMoneys: Pass at least one pre-money valuation.');
    const negative = await tool('safe_scenarios', { preMoneys: [8_000_000, -1] });
    expect(negative.isError).toBe(true);
    expect(negative.content[0].text).toContain('preMoneys.1: A pre-money valuation must be more than 0');
    const many = await tool('safe_scenarios', { preMoneys: new Array(11).fill(8_000_000) });
    expect(many.isError).toBe(true);
    expect(many.content[0].text).toContain('preMoneys: At most 10 pre-money valuations can be compared at once.');
    const noAmount = await tool('safe_scenarios', { type: 'note', cap: 8_000_000 });
    expect(noAmount.isError).toBe(true);
    expect(noAmount.content[0].text).toContain('amount: amount is required with type');
    const missing = await tool('safe_scenarios', { id: 'nope' });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('SAFE scenarios: cannot be computed (No SAFE or note with id "nope" on the saved cap table.');
    const uncapped = await tool('safe_scenarios', { type: 'safe post-money', amount: 500_000 });
    expect(uncapped.isError).toBe(true);
    expect(uncapped.content[0].text).toContain('Pass preMoneys: this SAFE has no valuation cap');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('cofounder_split over stdio (2026-12-26)', () => {
  const three = [
    { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
    { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
    { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
  ];

  it('splits three cofounders by weighted scores with vesting and a monthly schedule, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('cofounder_split', {
      cofounders: three,
      factorWeights: { role: 40, commitment: 35, idea: 25 },
      vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
    });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text.startsWith('Cofounder equity split (planning model, not legal or tax advice):')).toBe(true);
    expect(text).toMatch(/ {2}Ana +CEO +9 +10 +8 +910 +42\.72%/);
    expect(text).toMatch(/ {2}Ben +CTO +7 +8 +6 +710 +33\.33%/);
    expect(text).toMatch(/ {2}Cy +Design +5 +6 +4 +510 +23\.95%/);
    expect(text).toMatch(/ {2}Total +2,130 +100\.00%/);
    expect(text).toContain(
      'Vesting: 48 months in total with a 12-month cliff, starting 2026-01-01; cliff date 2027-01-01; fully vested 2030-01-01.',
    );
    expect(text).toMatch(/ {2}12 +2027-01-01 +10\.68% +8\.3325% +5\.9875% +25%/);
    expect(text).toMatch(/ {2}48 +2030-01-01 +42\.72% +33\.33% +23\.95% +100%/);
    const sc = res.structuredContent;
    // The view draws the founder split panel at the top of the cap table view from this payload (round 40): it
    // carries the saved workspace and opens the captable view, plus the split fields and the Markdown.
    expect(sc.view).toBe('captable');
    expect(sc.workspace.company.name).toBe('My company');
    expect(sc.workspace.capTable.holders).toEqual([]);
    expect(sc.cofounders.map((c: { percentage: number }) => c.percentage)).toEqual([42.72, 33.33, 23.95]);
    expect(sc.cofounders.map((c: { basisPoints: number }) => c.basisPoints)).toEqual([4272, 3333, 2395]);
    expect(sc.cofounders.reduce((sum: number, c: { basisPoints: number }) => sum + c.basisPoints, 0)).toBe(10000);
    expect(sc.totalPoints).toBe(2130);
    expect(sc.factorWeights).toEqual([
      { factor: 'role', weight: 40, weightPct: 40 },
      { factor: 'commitment', weight: 35, weightPct: 35 },
      { factor: 'idea', weight: 25, weightPct: 25 },
    ]);
    expect(sc.vesting).toEqual({
      startDate: '2026-01-01',
      cliffMonths: 12,
      totalMonths: 48,
      cliffDate: '2027-01-01',
      firstVestDate: '2027-01-01',
      fullyVestedDate: '2030-01-01',
    });
    expect(sc.schedule).toHaveLength(48);
    expect(sc.schedule[11]).toMatchObject({ month: 12, vestedMonths: 12, totalVestedPct: 25 });
    expect(sc.schedule[47]).toMatchObject({ month: 48, vestedFraction: 1, totalVestedPct: 100 });
    expect(sc.warnings).toEqual([]);
    // structuredContent.markdown is the split as Markdown: the split table (two decimals), weights, vesting, schedule.
    expect(sc.markdown.startsWith('# Cofounder equity split\n')).toBe(true);
    expect(sc.markdown).toContain('| Ana | CEO | 9 | 10 | 8 | 910 | 42.72% |');
    expect(sc.markdown).toContain('| **Total** |  |  |  |  | 2,130 | **100.00%** |');
    expect(sc.markdown).toContain('| Role | 40 | 40% |');
    expect(sc.markdown).toContain('| 12 | 2027-01-01 | 10.68% | 8.3325% | 5.9875% | 25% |');
    expect(sc.markdown).toContain('| 48 | 2030-01-01 | 42.72% | 33.33% | 23.95% | 100% |');
    expect(sc.markdown).not.toContain('## Warnings');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('defaults the vesting start date to today and warns on a 0% cofounder, a dominant stake and a small stake', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('cofounder_split', {
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 0.4 } },
        { name: 'Cy', scores: { role: 0 } },
      ],
    });
    expect(res.isError).toBeFalsy();
    const sc = res.structuredContent;
    expect(sc.cofounders.map((c: { percentage: number }) => c.percentage)).toEqual([96.15, 3.85, 0]);
    expect(sc.vesting.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sc.vesting).toMatchObject({ cliffMonths: 12, totalMonths: 48 });
    expect(sc.schedule).toHaveLength(48);
    expect(sc.warnings).toHaveLength(3);
    expect(sc.warnings[0]).toContain('Ana holds 96.15%');
    expect(sc.warnings[2]).toBe('Cy gets 0%: no points from the weighted factors.');
    expect(sc.markdown).toContain('## Warnings\n\n- Ana holds 96.15%');
    expect(sc.markdown).toContain('| Cy | – | 0 | 0 | 0.00% |');
    const text = res.content[0].text as string;
    expect(text).toContain('Warnings:\n- Ana holds 96.15%');
    expect(text).toContain('Factor weights: role 100% (relative;');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses bad arguments with a clear error and saves nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    const unknown = await tool('cofounder_split', { cofounders: three, save: false });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field save. Valid fields: cofounders, factorWeights, vesting.');
    const one = await tool('cofounder_split', { cofounders: [three[0]] });
    expect(one.isError).toBe(true);
    expect(one.content[0].text).toContain('cofounders: Give at least 2 cofounders.');
    const dupe = await tool('cofounder_split', { cofounders: [{ name: 'Ana', scores: { role: 1 } }, { name: 'ana', scores: { role: 2 } }] });
    expect(dupe.isError).toBe(true);
    expect(dupe.content[0].text).toContain('cofounders.1.name: Cofounder names must be unique: "ana" appears twice.');
    const badCliff = await tool('cofounder_split', { cofounders: three, vesting: { cliffMonths: 18, totalMonths: 12 } });
    expect(badCliff.isError).toBe(true);
    expect(badCliff.content[0].text).toContain('vesting.cliffMonths: cliffMonths (18) cannot be more than totalMonths (12).');
    // Weights only on idea, which nobody scored: the role scores are unweighted, so there are no points.
    const noPoints = await tool('cofounder_split', {
      cofounders: [{ name: 'Ana', scores: { role: 1 } }, { name: 'Ben', scores: { role: 1 } }],
      factorWeights: { idea: 1 },
    });
    expect(noPoints.isError).toBe(true);
    expect(noPoints.content[0].text).toContain('cofounders: At least one cofounder needs a positive score for a weighted factor.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('equity_grant_planner over stdio (2026-12-28)', () => {
  it('plans grants for planned hires on the saved cap table and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    const saved = await tool('cap_table_modeler', {
      holders: [
        { name: 'Ana', kind: 'founder', shares: 6_000_000 },
        { name: 'Ben', kind: 'founder', shares: 2_000_000 },
      ],
      optionPoolAvailable: 2_000_000,
      save: true,
    });
    expect(saved.isError).toBeFalsy();
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('equity_grant_planner', {
      grants: [
        { name: 'CTO', pct: 2 },
        { name: 'Senior engineer', pct: 0.25 },
        { name: 'Designer', shares: 75_000 },
      ],
      asOf: '2026-12-28',
    });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text.startsWith('Equity grant plan: 3 planned grants (USD; planning model, not legal or tax advice):')).toBe(true);
    expect(text).toMatch(/ {2}CTO +200,000 +2% +2% +USD 0 +48 mo, cliff 12 \(2027-12-28\); granted 2026-12-28 +0 +200,000/);
    expect(text).toMatch(/ {2}Total +300,000 +3% +3%/);
    expect(text).toContain('- The plan uses 300,000 shares (15% of the pool): the pool covers the plan.');
    expect(text).toMatch(/ {2}Option pool \(unissued\) +2,000,000 +1,700,000 +-300,000 +20% +17% +-3\.0 pts/);
    const sc = res.structuredContent;
    expect(sc.view).toBe('captable');
    expect(sc.asOf).toBe('2026-12-28');
    expect(sc.grants.map((g: { shares: number }) => g.shares)).toEqual([200_000, 25_000, 75_000]);
    expect(sc.grants[0].schedule).toHaveLength(37);
    expect(sc.grants[0].schedule[0]).toEqual({ date: '2027-12-28', vested: 50_000 });
    expect(sc.pool).toEqual({ before: 2_000_000, used: 300_000, after: 1_700_000, shortfall: 0, sufficient: true, pctUsed: 15, pctBefore: 20, pctAfter: 17 });
    expect(sc.totals).toEqual({ fullyDilutedBefore: 10_000_000, fullyDilutedAfter: 10_000_000, newSharesIssued: 0 });
    expect(sc.warnings).toEqual([]);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('warns on a pool shortfall and refuses bad arguments without saving', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('cap_table_modeler', {
      holders: [
        { name: 'Ana', kind: 'founder', shares: 4_500_000 },
        { name: 'Ben', kind: 'founder', shares: 4_500_000 },
      ],
      optionPoolAvailable: 100_000,
      save: true,
    });
    const res = await tool('equity_grant_planner', { grants: [{ name: 'Engineer', shares: 150_000 }], asOf: '2026-12-28' });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.pool).toMatchObject({ before: 100_000, after: 0, shortfall: 50_000, sufficient: false });
    expect(res.structuredContent.totals).toEqual({ fullyDilutedBefore: 9_100_000, fullyDilutedAfter: 9_150_000, newSharesIssued: 50_000 });
    expect(res.structuredContent.warnings).toHaveLength(1);
    const before = readFileSync(workspaceFile, 'utf8');
    const unknown = await tool('equity_grant_planner', { grants: [{ name: 'Engineer', shares: 1 }], save: false });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('Unknown field save. Valid fields: grants, vesting, strikePrice, asOf.');
    const neither = await tool('equity_grant_planner', { grants: [{ name: 'Engineer' }] });
    expect(neither.isError).toBe(true);
    expect(neither.content[0].text).toContain('grants.0.shares: Give shares or pct (a percent of fully diluted shares).');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
    await tool('reset_workspace', { mode: 'empty' });
    const emptyBefore = readFileSync(workspaceFile, 'utf8');
    const noTable = await tool('equity_grant_planner', { grants: [{ name: 'Engineer', shares: 10_000 }] });
    expect(noTable.isError).toBe(true);
    expect(noTable.content[0].text).toContain('The cap table needs at least one holder with shares.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(emptyBefore);
  });
});

describe('investor_update over stdio (round 6)', () => {
  /** YYYY-MM of this month plus n months, local time as the server sees it. */
  const monthPlus = (n: number): string => {
    const d = new Date();
    const t = d.getFullYear() * 12 + d.getMonth() + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const label = (ym: string): string => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;

  it('on the untouched sample: shows the draft against last month\'s sample update, saves nothing, refuses to record', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const res = await tool('investor_update', {});
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.view).toBe('update');
    expect(res.content[0].text).toContain(`compared with the update recorded as sent on`);
    expect(res.content[0].text).toContain(`(${label(monthPlus(-1))})`);
    expect(res.content[0].text).toMatch(/Draft text \(what the founder will send\), between the triple quotes:\n"""\nSubject: Lumen Labs \(sample\) investor update, /);
    const before = readFileSync(workspaceFile, 'utf8');
    const words = await tool('investor_update', { highlights: ['Closed Globex'] });
    expect(words.content[0].text).toContain('still the bundled SAMPLE company');
    expect(words.structuredContent.workspace.updates.draft).toEqual({ highlights: ['Closed Globex'] });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
    const rec = await tool('investor_update', { record: true });
    expect(rec.isError).toBe(true);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('drafts on the founder\'s numbers, records it as sent, and compares the next one with it (hand-computed)', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    // Burn 100,000 a month on 1,250,000: 12.5 months, cash runs out in month 13 = this month + 12.
    await tool('runway_simulator', { cash: 1_250_000, monthlyPayroll: 100_000 });
    // Last month's update, sent early this month (labelled with last month: a month is never compared with itself).
    const draft = await tool('investor_update', { period: label(monthPlus(-1)), highlights: ['Closed Globex'], asks: ['Intros to fintech CFOs'], signoff: 'Ann' });
    expect(draft.isError).toBeFalsy();
    expect(onDisk().updates.draft).toEqual({ period: label(monthPlus(-1)), highlights: ['Closed Globex'], asks: ['Intros to fintech CFOs'], signoff: 'Ann' });
    const text = draft.content[0].text as string;
    expect(text).toContain(`- Runway: 12.5 months, cash out in ${label(monthPlus(12))}`);
    expect(text).toContain('Still empty: lowlights, goals (goals = what the founder will do before the next update');
    expect(text).toContain('No earlier update is recorded');

    const rec = await tool('investor_update', { record: true });
    expect(rec.content[0].text).toContain(`Recorded the ${label(monthPlus(-1))} update as sent on`);
    const saved = onDisk().updates;
    expect(saved.draft).toBeNull();
    expect(saved.sent).toHaveLength(1);
    expect(saved.sent[0].figures).toMatchObject({ cash: 1_250_000, netBurn: 100_000, runwayMonths: 12.5, cashOut: monthPlus(12) });
    expect(saved.sent[0].text).toContain('- Closed Globex');
    expect(saved.sent[0].text.endsWith('Thank you,\nAnn')).toBe(true);

    // 200,000 less cash at the same burn: 10.5 months, cash out 2 months earlier.
    await tool('runway_simulator', { cash: 1_050_000 });
    const next = (await tool('investor_update', {})).content[0].text as string;
    expect(next).toContain('- Cash in bank: $1.05M | $1.25M | -$200K, -16.0%');
    expect(next).toContain(`- Runway: 10.5 months, cash out in ${label(monthPlus(10))} | 12.5 months, cash out in ${label(monthPlus(12))} | 2 months earlier`);
    expect(next).toContain(`Cash-out moved 2 months earlier since your ${label(monthPlus(-1))} update`);
    expect(next).toContain('Updates recorded as sent (1, most recent last):');
    // The dashboard and other views are unchanged by the update's data.
    expect((await tool('founder_dashboard', {})).content[0].text).not.toContain('Investor update');
  });

  it('refuses to record an update with no words, and a second update for the same period replaces the first (stranger QA, round 6e)', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('runway_simulator', { cash: 1_250_000, monthlyPayroll: 100_000 });
    // "Record it" before the founder said anything: refused, nothing stored, the message says what to fill in.
    const empty = await tool('investor_update', { record: true });
    expect(empty.isError).toBe(true);
    expect(empty.content[0].text).toContain('Nothing to record yet');
    expect(empty.content[0].text).toContain('highlights, lowlights, goals for next month or asks');
    expect(onDisk().updates?.sent ?? []).toHaveLength(0);
    // A period and a signoff are not words either.
    await tool('investor_update', { signoff: 'Ann' });
    expect((await tool('investor_update', { record: true })).isError).toBe(true);
    expect(onDisk().updates.sent).toHaveLength(0);
    expect(onDisk().updates.draft).toEqual({ signoff: 'Ann' });

    // Words given in the same call as record count.
    const first = await tool('investor_update', { goals: ['Ship SSO'], record: true });
    expect(first.isError).toBeFalsy();
    expect(onDisk().updates.sent).toHaveLength(1);

    // The same month again: the draft is not compared with itself, and recording replaces the first one.
    const again = (await tool('investor_update', {})).content[0].text as string;
    expect(again).toContain('No earlier update is recorded');
    expect(again).toContain(`You already recorded your ${label(monthPlus(0))} update on`);
    await tool('runway_simulator', { cash: 1_050_000 });
    const second = await tool('investor_update', { highlights: ['Closed Globex'], record: true });
    expect(second.content[0].text).toMatch(new RegExp(`Recorded the ${label(monthPlus(0))} update as sent on \\d{4}-\\d{2}-\\d{2}, replacing the ${label(monthPlus(0))} update recorded on \\d{4}-\\d{2}-\\d{2}\\.`));
    const saved = onDisk().updates;
    expect(saved.sent).toHaveLength(1);
    expect(saved.sent[0].figures.cash).toBe(1_050_000);
    expect(saved.sent[0].text).toContain('- Closed Globex');
    expect(saved.sent[0].text).not.toContain('Key numbers (change since');
  });

  it('drafting again once this month is recorded starts from its words and statuses and asks only what is still open (QA, round 6h)', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('runway_simulator', { cash: 1_250_000, monthlyPayroll: 100_000 });
    await tool('investor_update', { period: label(monthPlus(-1)), goals: ['Hire an AE by January', 'Ship SSO'], asks: ['Intros to heads of finance'], record: true });
    // This month: two of the three answered, words given, recorded as sent.
    await tool('investor_update', {
      follow_up: [
        { kind: 'goal', number: 1, status: 'not-done', note: 'Offer goes out in January' },
        { kind: 'goal', number: 2, status: 'done' },
      ],
      highlights: ['Closed Globex'],
      goals: ['Roll out Globex'],
      signoff: 'Ann',
      record: true,
    });
    const saved = onDisk().updates;
    expect(saved.draft).toBeNull();
    expect(saved.sent[1].words).toMatchObject({ highlights: ['Closed Globex'], goals: ['Roll out Globex'], signoff: 'Ann' });

    // "Draft this month's investor update" again: the draft is the recorded one, the answered items are not asked again.
    const again = (await tool('investor_update', {})).content[0].text as string;
    expect(again).toContain(`The ${label(monthPlus(0))} update is already recorded as sent (`);
    expect(again).toContain('- Goal 1: "Hire an AE by January": not done (Offer goes out in January)');
    expect(again).toContain('- Goal 2: "Ship SSO": done');
    expect(again).toContain(`1 still without a status (the others are answered in the recorded ${label(monthPlus(0))} update). Ask the founder only about that one`);
    expect(again).not.toContain('Last month you said');
    expect(again).toContain('Highlights:\n- Closed Globex');
    expect(again).toContain('Goals for next month:\n- Roll out Globex');
    expect(again).toContain('Thank you,\nAnn');

    // Answering the last open item keeps the recorded words; then nothing is left to ask.
    const done = (await tool('investor_update', { follow_up: [{ kind: 'ask', number: 1, status: 'done', note: '2 came in' }] })).content[0].text as string;
    expect(onDisk().updates.draft).toMatchObject({ highlights: ['Closed Globex'], goals: ['Roll out Globex'], signoff: 'Ann' });
    expect(onDisk().updates.draft.followUp).toHaveLength(3);
    expect(done).toContain('- Closed Globex');
    expect(done).not.toContain('still without a status');
  });

  it('next month asks what became of the goals and asks sent, merges the answers item by item, and reports them', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('runway_simulator', { cash: 1_250_000, monthlyPayroll: 100_000 });
    await tool('investor_update', { period: label(monthPlus(-1)), goals: ['Hire an AE by January', 'Ship SSO'], asks: ['Intros to heads of finance'] });
    await tool('investor_update', { record: true });
    expect(onDisk().updates.sent[0]).toMatchObject({ goals: ['Hire an AE by January', 'Ship SSO'], asks: ['Intros to heads of finance'] });
    expect(onDisk().updates.sent[0].text).toContain('Goals for next month:\n- Hire an AE by January\n- Ship SSO');

    const open = (await tool('investor_update', {})).content[0].text as string;
    const since = `Since the ${label(monthPlus(-1))} update (what the founder said they would do, and asked investors for):`;
    expect(open).toContain(
      [since, '- Goal 1: "Hire an AE by January": no status yet', '- Goal 2: "Ship SSO": no status yet', '- Ask 1: "Intros to heads of finance": no status yet', '3 still open.'].join('\n'),
    );
    expect(open).toContain('2 goals and 1 ask from your');

    // Item by item, as the founder answers.
    await tool('investor_update', { follow_up: [{ kind: 'goal', number: 2, status: 'done' }] });
    const two = await tool('investor_update', { follow_up: [{ kind: 'ask', number: 1, status: 'done', note: '2 came in' }, { kind: 'goal', number: 1, status: 'not-done', note: 'Offer goes out in January' }] });
    expect(onDisk().updates.draft.followUp).toEqual([
      { kind: 'goal', number: 1, status: 'not-done', note: 'Offer goes out in January' },
      { kind: 'goal', number: 2, status: 'done' },
      { kind: 'ask', number: 1, status: 'done', note: '2 came in' },
    ]);
    const text = two.content[0].text as string;
    expect(text).toContain('- Goal 1: "Hire an AE by January": not done (Offer goes out in January)');
    expect(text).toContain('Every goal and ask has a status; the update reports them.');
    expect(text).not.toContain('no status yet');
    expect(text).toContain(`Goals from our ${label(monthPlus(-1))} update:\n- Hire an AE by January: not done. Offer goes out in January\n- Ship SSO: done`);
    expect(text).toContain(`Asks from our ${label(monthPlus(-1))} update:\n- Intros to heads of finance: answered. 2 came in`);

    // Other words leave the follow-ups alone; open clears one; [] clears all; an item that does not exist is refused by the schema.
    await tool('investor_update', { highlights: ['Closed Globex'] });
    expect(onDisk().updates.draft.followUp).toHaveLength(3);
    await tool('investor_update', { follow_up: [{ kind: 'goal', number: 2, status: 'open' }] });
    expect(onDisk().updates.draft.followUp.map((f: { kind: string; number: number }) => `${f.kind}${f.number}`)).toEqual(['goal1', 'ask1']);
    expect((await tool('investor_update', { follow_up: [{ kind: 'goal', number: 9, status: 'done' }] })).isError).toBe(true);
    await tool('investor_update', { follow_up: [] });
    expect(onDisk().updates.draft.followUp).toBeUndefined();
    expect(onDisk().updates.draft.highlights).toEqual(['Closed Globex']);
  });

  it('refuses unknown fields and over-long lists, naming the valid fields', async () => {
    const res = await tool('investor_update', { wins: ['x'] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('Valid fields: period, highlights, lowlights, asks, goals, follow_up, signoff, record');
    const long = await tool('investor_update', { highlights: Array.from({ length: 9 }, (_, i) => `item ${i}`) });
    expect(long.isError).toBe(true);
  });

  it('has a prompt that drafts the update with the founder', async () => {
    const p = await rpc('prompts/get', { name: 'investor-update' });
    const text = p.messages[0].content.text as string;
    expect(text).toContain('investor_update');
    expect(text).toContain('record=true');
  });
});

describe('import_financials over stdio (round 9)', () => {
  const fixtures = path.join(repoRoot, 'code', 'test', 'fixtures', 'financials');
  const file = (name: string) => ({ name, text: readFileSync(path.join(fixtures, name), 'utf8') });
  const qbo = [file('qbo-profit-and-loss-by-month.csv'), file('qbo-balance-sheet-by-month.csv')];

  it('previews first: what changes, what is left out and why; nothing is saved', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('runway_simulator', { cash: 100_000, monthlyPayroll: 40_000, monthlyOpex: 5_000, grossMarginPct: 80 });
    const before = JSON.stringify(onDisk().runway);
    const res = await tool('import_financials', { files: qbo });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Preview, nothing saved yet.');
    expect(text).toContain('Cash in bank today: $100K -> $662K');
    expect(text).toContain('Fully loaded monthly payroll: $40K -> $0');
    expect(text).toContain('Gross margin: 80% -> 83%');
    expect(text).toMatch(/Check: The expenses include 400\.00 of depreciation/);
    expect(text).toMatch(/Not imported: .*other income 120\.00/);
    expect(text).toContain('save=true');
    expect(res.structuredContent.financials.month).toBe('2026-12');
    expect(JSON.stringify(onDisk().runway)).toBe(before);
  });

  it('save=true writes the hand-computed runway, and the runway text shows the burn', async () => {
    const res = await tool('import_financials', { files: qbo, save: true });
    expect(res.isError).toBeFalsy();
    const r = onDisk().runway;
    expect([r.cash, r.monthlyRevenue, r.monthlyOpex, r.monthlyPayroll, r.grossMarginPct]).toEqual([662340.75, 45000, 67950.5, 0, 83]);
    // 67,950.50 + 7,650 - 45,000 = 30,600.50 a month; 662,340.75 / 30,600.50 = 21.64 months.
    const view = await tool('runway_simulator', {});
    expect(view.content[0].text).toContain('21.6 months');
  });

  it('a month-by-row CSV with MRR sets the metrics too; an unreadable file is refused and changes nothing', async () => {
    await tool('import_financials', { csv: readFileSync(path.join(fixtures, 'monthly.csv'), 'utf8'), save: true });
    expect(onDisk().metrics.mrr).toBe(20600);
    expect(onDisk().runway.cash).toBe(366880.25);
    const bad = await tool('import_financials', { csv: 'Month;Cash\n2026-12;1.234\n', save: true });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/Nothing was imported or changed[\s\S]*could mean 1\.234 or 1234/);
    expect(onDisk().runway.cash).toBe(366880.25);
    const told = await tool('import_financials', { csv: 'Month;Cash\n2026-12;1.234\n', decimal: ',', save: true });
    expect(told.isError).toBeFalsy();
    expect(onDisk().runway.cash).toBe(1234);
  });

  it('called with no files, opens the Runway view at its import panel and changes nothing (round 10)', async () => {
    const before = JSON.stringify(onDisk());
    const res = await tool('import_financials', {});
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toMatch(/^No files were passed, so nothing changed\. The Runway view is open at "Import from your accounting tool"/);
    expect(res.structuredContent).toMatchObject({ view: 'runway', open: 'financials' });
    expect(JSON.stringify(onDisk())).toBe(before);
  });
});

describe('import_stripe over stdio (round 17)', () => {
  const fixtures = path.join(repoRoot, 'code', 'test', 'fixtures', 'stripe');
  const csv = (name: string) => readFileSync(path.join(fixtures, name), 'utf8');

  it('previews May 2026 from the subscriptions export (worked by hand in code/test/stripe.test.ts); nothing is saved', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('saas_metrics_scorecard', { mrr: 300, salesMarketingSpend: 900 });
    const before = JSON.stringify(onDisk().metrics);
    const res = await tool('import_stripe', { csv: csv('subscriptions.csv'), month: '2026-05' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Preview, nothing saved yet.');
    expect(text).toContain('May 2026: MRR $420.00 + new $50.00 + expansion $100.00 - contraction $0.00 - churned $0.00 = $570.00; 6 customers, ARPA $95.00');
    expect(text).toContain('MRR (end of month): $300.00 -> $570.00');
    expect(text).toMatch(/Not imported: 1 subscription trialing/);
    expect(text).toContain('save=true');
    expect(res.structuredContent.stripe.month).toBe('2026-05');
    expect(JSON.stringify(onDisk().metrics)).toBe(before);
  });

  it('save=true writes the scorecard fields, and the scorecard and the investor update use them', async () => {
    const res = await tool('import_stripe', { csv: csv('subscriptions.csv'), month: '2026-05', save: true });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.view).toBe('metrics');
    expect(onDisk().metrics).toMatchObject({ mrr: 570, newMrr: 50, expansionMrr: 100, contractionMrr: 0, churnedMrr: 0, customers: 6, newCustomers: 1, salesMarketingSpend: 900 });
    const card = await tool('saas_metrics_scorecard', {});
    // Start 420, net new 150: growth 150 / 420 = 35.7%.
    expect(card.content[0].text).toMatch(/35\.7%/);
    const update = await tool('investor_update', {});
    expect(update.content[0].text).toContain('$570');
  });

  it('refuses several currencies and changes nothing; with no csv, opens the Runway view at its Stripe panel', async () => {
    const before = JSON.stringify(onDisk());
    const bad = await tool('import_stripe', { csv: csv('multi-currency.csv'), save: true });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/Nothing was imported or changed[\s\S]*USD \(2\), EUR \(1\)/);
    const seats = await tool('import_stripe', { csv: csv('seats-and-coupon.csv'), save: true });
    expect(seats.isError).toBe(true);
    expect(seats.content[0].text).toContain('amountIs');
    expect(JSON.stringify(onDisk())).toBe(before);
    const open = await tool('import_stripe', {});
    expect(open.isError).toBeFalsy();
    expect(open.content[0].text).toMatch(/^No export was passed, so nothing changed\. The Runway view is open at "Import from your billing system" with Stripe chosen/);
    expect(open.structuredContent).toMatchObject({ view: 'runway', open: 'subscriptions', source: 'stripe' });
    expect(JSON.stringify(onDisk())).toBe(before);
  });

  it('refuses an export in another currency than the workspace', async () => {
    await tool('set_company_profile', { currency: 'EUR' });
    const res = await tool('import_stripe', { csv: csv('subscriptions.csv') });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('is in USD and this workspace is in EUR');
    await tool('set_company_profile', { currency: 'USD' });
  });
});

describe('import_subscriptions over stdio (round 19: Paddle, Lemon Squeezy, Polar and Recurly)', () => {
  const csv = (vendor: string) => readFileSync(path.join(repoRoot, 'code', 'test', 'fixtures', vendor, 'subscriptions.csv'), 'utf8');

  it('previews and saves a Paddle subscriptions report (worked by hand in code/test/subscriptions.vendors.test.ts)', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('saas_metrics_scorecard', { mrr: 300, salesMarketingSpend: 900 });
    const before = JSON.stringify(onDisk().metrics);
    const res = await tool('import_subscriptions', { source: 'paddle', csv: csv('paddle'), month: '2026-05' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Preview, nothing saved yet. Read 15 subscriptions from the Paddle export (13 paying subscriptions)');
    expect(text).toContain('May 2026: MRR $605.00 + new $50.00 + expansion $30.00 - contraction $0.00 - churned $60.00 = $625.00; 7 customers, ARPA $89.29');
    expect(text).toContain('call import_subscriptions again with the same csv and options (and source) and save=true');
    expect(res.structuredContent.subscriptions).toMatchObject({ source: 'paddle', month: '2026-05' });
    expect(JSON.stringify(onDisk().metrics)).toBe(before);
    const saved = await tool('import_subscriptions', { source: 'paddle', csv: csv('paddle'), month: '2026-05', save: true });
    expect(saved.isError).toBeFalsy();
    expect(saved.content[0].text).toContain('Imported from the Paddle export.');
    expect(onDisk().metrics).toMatchObject({ mrr: 625, newMrr: 50, expansionMrr: 30, churnedMrr: 60, contractionMrr: 0, customers: 7, newCustomers: 1, salesMarketingSpend: 900 });
  });

  it('previews and saves a Lemon Squeezy export; the scorecard reads the churn back', async () => {
    const res = await tool('import_subscriptions', { source: 'lemonsqueezy', csv: csv('lemonsqueezy'), month: '2026-06' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Jun 2026: MRR $595.00 + new $0.00 + reactivated $40.00 + expansion $0.00 - contraction $0.00 - churned $65.00 = $570.00; 6 customers, ARPA $95.00, logo churn 28.6% (2 of 7)');
    expect(text).toContain('Check: 1 paused subscription stops counting at its updated_at date');
    await tool('import_subscriptions', { source: 'lemonsqueezy', csv: csv('lemonsqueezy'), month: '2026-06', save: true });
    expect(onDisk().metrics).toMatchObject({ mrr: 570, newMrr: 40, churnedMrr: 65, customers: 6, newCustomers: 0 });
    const card = await tool('saas_metrics_scorecard', {});
    // Start 595, net new -25.
    expect(card.content[0].text).toMatch(/-4\.2%/);
  });

  it('refusals change nothing: Stripe file read as Paddle, tax-inclusive totals, amountIs for a vendor that does not ask, several currencies', async () => {
    const before = JSON.stringify(onDisk());
    const wrong = await tool('import_subscriptions', { source: 'paddle', csv: readFileSync(path.join(repoRoot, 'code', 'test', 'fixtures', 'stripe', 'subscriptions.csv'), 'utf8'), save: true });
    expect(wrong.isError).toBe(true);
    expect(wrong.content[0].text).toMatch(/Nothing was imported or changed[\s\S]*no header row with the columns FounderKit needs from a Paddle subscriptions report/);
    const total = await tool('import_subscriptions', { source: 'lemonsqueezy', csv: 'id,customer_id,status,created_at,renewal_interval_unit,total\nls_1,cus_1,active,2026-01-10T10:00:00Z,month,1190\n', save: true });
    expect(total.isError).toBe(true);
    expect(total.content[0].text).toContain('includes tax');
    const amountIs = await tool('import_subscriptions', { source: 'paddle', csv: csv('paddle'), amountIs: 'total', save: true });
    expect(amountIs.isError).toBe(true);
    expect(amountIs.content[0].text).toContain('amountIs applies to Stripe exports only');
    const multi = await tool('import_subscriptions', { source: 'paddle', csv: 'subscription_id,customer_id,subscription_status,subscription_created_at,subscription_billing_interval,subscription_billing_frequency,subscription_last_billed_cycle_amount,subscription_last_billed_currency_code\nsub_1,c1,active,2026-01-10T10:00:00Z,month,1,10.00,USD\nsub_2,c2,active,2026-01-10T10:00:00Z,month,1,10.00,EUR\n', save: true });
    expect(multi.isError).toBe(true);
    expect(multi.content[0].text).toContain('USD (1), EUR (1)');
    expect(JSON.stringify(onDisk())).toBe(before);
  });

  it('with no csv, opens the Runway view at the billing import panel with the source chosen; import_stripe is the same tool for Stripe', async () => {
    const before = JSON.stringify(onDisk());
    const open = await tool('import_subscriptions', { source: 'lemonsqueezy' });
    expect(open.isError).toBeFalsy();
    expect(open.content[0].text).toMatch(/^No export was passed, so nothing changed\. The Runway view is open at "Import from your billing system" with Lemon Squeezy chosen/);
    expect(open.structuredContent).toMatchObject({ view: 'runway', open: 'subscriptions', source: 'lemonsqueezy' });
    const stripeCsv = readFileSync(path.join(repoRoot, 'code', 'test', 'fixtures', 'stripe', 'subscriptions.csv'), 'utf8');
    const a = await tool('import_stripe', { csv: stripeCsv, month: '2026-05' });
    const b = await tool('import_subscriptions', { source: 'stripe', csv: stripeCsv, month: '2026-05' });
    const strip = (t: string) => t.replace('import_stripe again with the same csv and options', 'X').replace('import_subscriptions again with the same csv and options (and source)', 'X');
    expect(strip(b.content[0].text)).toBe(strip(a.content[0].text));
    expect(a.structuredContent.stripe.month).toBe('2026-05');
    expect(b.structuredContent.subscriptions.source).toBe('stripe');
    expect(JSON.stringify(onDisk())).toBe(before);
  });

  it('previews and saves a Polar dashboard export (worked by hand in code/test/subscriptions.polar.test.ts); Amount without Net Amount is refused and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('saas_metrics_scorecard', { mrr: 300 });
    const before = JSON.stringify(onDisk());
    const amountOnly = await tool('import_subscriptions', { source: 'polar', csv: 'Email,Started At,Product,Amount,Currency,Status,Billing Interval\r\na@example.com,2026-01-10T10:00:00+00:00,Pro,12.0,eur,active,month\r\n', save: true });
    expect(amountOnly.isError).toBe(true);
    expect(amountOnly.content[0].text).toContain('the export has "Amount" but not "Net Amount"');
    expect(JSON.stringify(onDisk())).toBe(before);
    const res = await tool('import_subscriptions', { source: 'polar', csv: csv('polar'), month: '2026-06' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Preview, nothing saved yet. Read 18 subscriptions from the Polar export (14 paying subscriptions)');
    expect(text).toContain('Jun 2026: MRR $660.00 + new $52.00 + reactivated $40.00 + expansion $0.00 - contraction $0.00 - churned $35.00 = $717.00; 9 customers');
    expect(text).toContain("Check: 1 subscription has a discount: Polar's amounts are after the discount in force today");
    expect(text).toMatch(/Not imported: 1 subscription trialing: not in MRR until the trial ends and they pay: line \d+\./);
    expect(res.structuredContent.subscriptions).toMatchObject({ source: 'polar', month: '2026-06' });
    expect(JSON.stringify(onDisk())).toBe(before);
    const saved = await tool('import_subscriptions', { source: 'polar', csv: csv('polar'), month: '2026-06', save: true });
    expect(saved.isError).toBeFalsy();
    expect(saved.content[0].text).toContain('Imported from the Polar export.');
    expect(onDisk().metrics).toMatchObject({ mrr: 717, newMrr: 92, expansionMrr: 0, churnedMrr: 35, contractionMrr: 0, customers: 9, newCustomers: 1 });
    const open = await tool('import_subscriptions', { source: 'polar' });
    expect(open.content[0].text).toMatch(/^No export was passed, so nothing changed\. The Runway view is open at "Import from your billing system" with Polar chosen/);
    expect(open.structuredContent).toMatchObject({ view: 'runway', open: 'subscriptions', source: 'polar' });
  });

  it('previews and saves a Recurly Subscriptions export with list prices chosen (worked by hand in code/test/subscriptions.recurly.test.ts); without that choice or with a tax-inclusive row it is refused and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('saas_metrics_scorecard', { mrr: 300 });
    const before = JSON.stringify(onDisk());
    const noCoupons = await tool('import_subscriptions', { source: 'recurly', csv: csv('recurly'), month: '2026-06', save: true });
    expect(noCoupons.isError).toBe(true);
    expect(noCoupons.content[0].text as string).toContain("has no coupon or discount column");
    expect(JSON.stringify(onDisk())).toBe(before);
    const inclusive = 'uuid,account_code,state,auto_renew,currency,total_recurring_amount,tax_inclusive,pricing_model,shipping_amount_in_cents,activated_at,current_period_started_at,current_period_ends_at,canceled_at,expires_at,paused_at,trial_ends_at\nu1,acct1,active,TRUE,USD,100,TRUE,fixed,0,2026-01-10 10:00:00 UTC,2026-06-10 10:00:00 UTC,2026-07-10 10:00:00 UTC,,,,';
    const tax = await tool('import_subscriptions', { source: 'recurly', csv: inclusive, coupons: 'list-price', save: true });
    expect(tax.isError).toBe(true);
    expect(tax.content[0].text as string).toContain('it is billed tax inclusive (tax_inclusive is TRUE)');
    expect(JSON.stringify(onDisk())).toBe(before);
    const res = await tool('import_subscriptions', { source: 'recurly', csv: csv('recurly'), month: '2026-06', coupons: 'list-price' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Preview, nothing saved yet. Read 17 subscriptions from the Recurly export (14 paying subscriptions)');
    expect(text).toContain('Jun 2026: MRR $660.00 + new $36.50 + reactivated $40.00 + expansion $0.00 - contraction $0.00 - churned $35.00 = $701.50; 9 customers');
    expect(text).toContain('Check: 14 subscriptions are counted at total_recurring_amount, before any coupon discount, as asked');
    expect(text).toContain('Check: Each subscription is counted at its total_recurring_amount today');
    expect(text).toMatch(/Not imported: 1 subscription in trial: not in MRR until the trial ends and they pay: \w+\./);
    expect(res.structuredContent.subscriptions).toMatchObject({ source: 'recurly', month: '2026-06' });
    expect(JSON.stringify(onDisk())).toBe(before);
    const saved = await tool('import_subscriptions', { source: 'recurly', csv: csv('recurly'), month: '2026-06', coupons: 'list-price', save: true });
    expect(saved.isError).toBeFalsy();
    expect(saved.content[0].text).toContain('Imported from the Recurly export.');
    expect(onDisk().metrics).toMatchObject({ mrr: 701.5, newMrr: 76.5, expansionMrr: 0, churnedMrr: 35, contractionMrr: 0, customers: 9, newCustomers: 1 });
    const open = await tool('import_subscriptions', { source: 'recurly' });
    expect(open.content[0].text).toMatch(/^No export was passed, so nothing changed\. The Runway view is open at "Import from your billing system" with Recurly chosen/);
    expect(open.structuredContent).toMatchObject({ view: 'runway', open: 'subscriptions', source: 'recurly' });
  });

  it('previews and saves a RevenueCat Transactions feed (worked by hand in code/test/subscriptions.revenuecat.test.ts); a missing effective_end_time or two versions of one transaction is refused and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('saas_metrics_scorecard', { mrr: 300 });
    const before = JSON.stringify(onDisk());
    const noEnd = csv('revenuecat').split('\n').map((l, i) => (i === 1 ? l.replace('2026-02-01 00:00:00,app_store', ',app_store') : l)).join('\n');
    const refused = await tool('import_subscriptions', { source: 'revenuecat', csv: noEnd, month: '2026-06', save: true });
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text as string).toContain('effective_end_time');
    expect(JSON.stringify(onDisk())).toBe(before);
    const dup = csv('revenuecat').trimEnd() + '\n' + csv('revenuecat').split('\n')[1] + '\n';
    const two = await tool('import_subscriptions', { source: 'revenuecat', csv: dup, month: '2026-06', save: true });
    expect(two.isError).toBe(true);
    expect(two.content[0].text as string).toContain('txn_a1#1');
    expect(JSON.stringify(onDisk())).toBe(before);
    const res = await tool('import_subscriptions', { source: 'revenuecat', csv: csv('revenuecat'), month: '2026-06' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Preview, nothing saved yet. Read 28 subscriptions from the RevenueCat export (21 paying subscriptions)');
    expect(text).toContain('Jun 2026: MRR $65.00 + new $21.67 + expansion $0.00 - contraction $0.00 - churned $0.00 = $86.67; 5 customers');
    expect(text).toMatch(/Not imported: 1 subscription a free trial/);
    expect(res.structuredContent.subscriptions).toMatchObject({ source: 'revenuecat', month: '2026-06' });
    expect(JSON.stringify(onDisk())).toBe(before);
    const saved = await tool('import_subscriptions', { source: 'revenuecat', csv: csv('revenuecat'), month: '2026-06', save: true });
    expect(saved.isError).toBeFalsy();
    expect(saved.content[0].text).toContain('Imported from the RevenueCat export.');
    expect(onDisk().metrics).toMatchObject({ mrr: 86.67, newMrr: 21.67, expansionMrr: 0, churnedMrr: 0, contractionMrr: 0, customers: 5, newCustomers: 1 });
    const open = await tool('import_subscriptions', { source: 'revenuecat' });
    expect(open.content[0].text).toMatch(/^No export was passed, so nothing changed\. The Runway view is open at "Import from your billing system" with RevenueCat chosen/);
    expect(open.structuredContent).toMatchObject({ view: 'runway', open: 'subscriptions', source: 'revenuecat' });
  });
});

describe('export_ocf over stdio (round 12)', () => {
  it('attaches a valid .ocf.zip of the saved cap table that imports back to the same cap table, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('set_company_profile', { name: 'Acme Robotics', currency: 'EUR' });
    await tool('cap_table_modeler', {
      holders: [
        { name: 'Ada', kind: 'founder', shares: 6_000_000 },
        { name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_500_000, series: 'Seed', multiple: 1, participating: true, participationCap: 3 }, proRataPct: 100 },
      ],
      optionsGranted: 300_000,
      optionPoolAvailable: 700_000,
      safes: [{ investor: 'Angel', amount: 250_000, cap: 10_000_000, discountPct: 20, kind: 'pre-money' }],
      notes: [{ investor: 'Lender', principal: 100_000, interestRatePct: 6, issueDate: '2026-01-15', maturityDate: '2027-01-15', cap: 8_000_000 }],
    });
    const before = JSON.stringify(onDisk());
    const res = await tool('export_ocf', { formationDate: '2025-02-03', country: 'de' });
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toMatch(/^OCF 1\.2\.1 package acme-robotics-\d{4}-\d{2}-\d{2}\.ocf\.zip/);
    expect(text).toContain('Pro rata rights (Seed Fund 100%)');
    expect(text).toContain('Maturity dates of convertible notes (Lender 2027-01-15)');
    expect(text).not.toMatch(/formation date \(written/);
    expect(res.structuredContent).toMatchObject({ view: 'captable', ocfExport: { counts: { stakeholders: 5, safes: 1, notes: 1, optionGrants: 1 } } });
    const blob = res.content.find((c: any) => c.type === 'resource');
    expect(blob.resource.mimeType).toBe('application/zip');
    expect(blob.resource.uri).toMatch(/^file:\/\/\/acme-robotics-.*\.ocf\.zip$/);
    const { importOcf, unzipJsonFiles } = await import('@founderkit/core');
    const { validateOcfFile } = await import('../../code/test/ocf/schema');
    const files = await unzipJsonFiles(new Uint8Array(Buffer.from(blob.resource.blob, 'base64')));
    for (const f of files) expect([f.name, validateOcfFile(JSON.parse(f.text))]).toEqual([f.name, []]);
    const back = importOcf(files);
    expect(back.errors).toEqual([]);
    expect(back.currency).toBe('EUR');
    expect(back.capTable!.holders.map((h) => [h.name, h.shares, h.preferred?.invested ?? null])).toEqual([['Ada', 6_000_000, null], ['Seed Fund', 1_000_000, 1_500_000]]);
    expect(back.capTable!.safes).toEqual([{ investor: 'Angel', amount: 250_000, kind: 'pre-money', cap: 10_000_000, discountPct: 20 }]);
    expect(back.capTable!.notes).toEqual([{ investor: 'Lender', principal: 100_000, interestRatePct: 6, issueDate: '2026-01-15', cap: 8_000_000 }]);
    expect([back.capTable!.optionsGranted, back.capTable!.optionPoolAvailable]).toEqual([300_000, 700_000]);
    expect(JSON.stringify(onDisk())).toBe(before);
  });

  it('format files attaches each JSON file, manifest first', async () => {
    const res = await tool('export_ocf', { format: 'files' });
    const names = res.content.filter((c: any) => c.type === 'resource').map((c: any) => c.resource.uri);
    expect(names).toEqual(['file:///Manifest.ocf.json', 'file:///Stakeholders.ocf.json', 'file:///StockClasses.ocf.json', 'file:///StockPlans.ocf.json', 'file:///Transactions.ocf.json']);
    expect(res.content[0].text).toContain('The 5 files of the package are attached');
    expect(res.content[0].text).toMatch(/formation date \(written as the as-of date/);
  });
});

describe('note annual compounding through the tool (round 21)', () => {
  const holders = [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }];
  const round = { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2027-01-01' };
  const note = { investor: 'Angel note', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', compounding: 'annual' };

  it('converts on compounded interest, saves compounding: annual, and refuses an unknown value', async () => {
    const r = await tool('cap_table_modeler', { holders, optionsGranted: 0, optionPoolAvailable: 0, safes: [], notes: [note], laterRounds: [], round });
    expect(r.isError).toBeFalsy();
    const text = r.content[0].text as string;
    expect(text).toContain('Angel note: interest compounds annually: €83.2K against €80K simple');
    const saved = onDisk().capTable.notes[0]!;
    expect(saved).toMatchObject({ investor: 'Angel note', compounding: 'annual' });
    const bad = await tool('cap_table_modeler', { notes: [{ ...note, compounding: 'monthly' }], save: false });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('compounding');
  });
});

describe('pay-to-play through cap_table_modeler (2026-12-22)', () => {
  // The export_ocf block above leaves the workspace in EUR; this block's figures are in USD.
  beforeAll(async () => {
    await tool('set_company_profile', { currency: 'USD' });
  });
  // Base case of code/test/captable.paytoplay.test.ts: Seed 3M shares at 1.00 (invested 3M); Series A 4M pre /
  // 2M invested at 4/9 (total 13.5M); preferences 5M, or 2M once Seed converts to common.
  const holders = [
    { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
  ];
  const round = { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000 };

  it('converts a non-participant to common, shows with vs without, and saves the provision', async () => {
    const res = await tool('cap_table_modeler', { holders, optionsGranted: 0, optionPoolAvailable: 0, safes: [], notes: [], laterRounds: [], round: { ...round, payToPlay: {} } });
    expect(res.isError).toBeFalsy();
    const body = res.content[0].text as string;
    // Currency-agnostic: earlier tests in this file leave the workspace in EUR.
    expect(body).toContain("Seed fund does not participate in Series A's pay-to-play: its Seed preferred (3,000,000 shares) converts to common stock, giving up its ");
    expect(body).toContain(' liquidation preference. It owns 22.2% after the round.');
    expect(onDisk().capTable.round!.payToPlay).toEqual({});
    const r = await tool('cap_table_modeler', { round: { ...round, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 } } }, save: false });
    expect(r.content[0].text).toContain('converts to the lesser Shadow series, giving up its ');
    expect(r.content[0].text).toContain(' liquidation preference for ');
  });

  it('a participant keeps its preference and buys its pro rata share', async () => {
    const res = await tool('cap_table_modeler', { ...(await tool('cap_table_modeler', { holders, optionsGranted: 0, optionPoolAvailable: 0, safes: [], notes: [], laterRounds: [], round })).structuredContent.workspace.capTable, round: { ...round, payToPlay: { participating: ['seed'] } }, save: false });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain("Seed fund participates in Series A's pay-to-play: it keeps its Seed preference (");
    expect(res.content[0].text).toContain(') and buys ');
    expect(res.content[0].text).toContain(' (1,500,000 shares) of the round at ');
    expect(res.content[0].text).toContain(' 0.4444 a share; it owns 33.3% after the round.');
  });

  it('refuses an unknown convertTo and a non-object provision', async () => {
    const bad = await tool('cap_table_modeler', { round: { ...round, payToPlay: { convertTo: 'shadow' } }, save: false });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('payToPlay.convertTo');
    const bad2 = await tool('cap_table_modeler', { round: { ...round, payToPlay: 'yes' }, save: false });
    expect(bad2.isError).toBe(true);
  });
});

describe('secondary sales through cap_table_modeler (2026-12-23)', () => {
  beforeAll(async () => {
    await tool('set_company_profile', { currency: 'USD' });
  });
  // Base case of code/test/captable.secondary.test.ts: Founders 6M common; Seed fund 3M preferred (3M invested,
  // 1.00 a share); Series A 4M pre / 2M invested at 4/9 (total 13.5M). Founders sell 1M common at the round price.
  const holders = [
    { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
  ];
  const round = { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000 };

  it('models a founder selling common shares at the round price, shows the proceeds and saves the sale', async () => {
    const res = await tool('cap_table_modeler', {
      holders,
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      notes: [],
      laterRounds: [],
      round,
      secondaries: [{ id: 'sec-1', seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird', kind: 'investor' } }],
    });
    expect(res.isError).toBeFalsy();
    const body = res.content[0].text as string;
    expect(body).toContain('Secondary sale: 1,000,000 common shares from Founders to Early bird at USD 0.4444 a share (the Series A price), $444K to Founders and none to the company. Founders: 5,000,000 shares left, 37% after Series A against 44.4% before the sale.');
    expect(body).toContain('Cap table after Series A: Founders 37%, A fund (Series A) 33.3%, Seed fund 22.2%, Early bird 7.4%.');
    expect(onDisk().capTable.secondaries).toEqual([{ id: 'sec-1', seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird', kind: 'investor' } }]);
    const r = await tool('cap_table_modeler', { exitValue: 20_000_000 });
    expect(r.content[0].text).toContain('Early bird $1.48M (common)');
  });

  it('refuses a sale of more shares than the seller holds and one with no price', async () => {
    // An engine refusal is reported in words (the cap table cannot be computed); a schema error is a tool error.
    const bad = await tool('cap_table_modeler', { secondaries: [{ seller: 'f', shares: 9_000_000, atRoundPrice: true }], save: false });
    expect(bad.isError).toBeFalsy();
    expect(bad.content[0].text).toContain('Cap table: cannot be computed (Secondary sale 1: Founders cannot sell 9,000,000 shares; it holds 6,000,000 shares after Series A.)');
    const bad2 = await tool('cap_table_modeler', { secondaries: [{ seller: 'f', shares: 10 }], save: false });
    expect(bad2.isError).toBe(true);
    expect(bad2.content[0].text).toContain('Give pricePerShare (more than 0) or atRoundPrice: true');
  });

  it('the view saves a secondary sale list, including a row being filled in', async () => {
    const res = await tool('fk_save_section', {
      section: 'capTable',
      data: {
        secondaries: [
          { seller: 'f', shares: 0, atRoundPrice: true },
          { seller: 'f', shares: 500_000, pricePerShare: 1.5, buyer: { name: 'Buyer B' } },
        ],
      },
      view: 'captable',
    });
    expect(res.isError).toBeFalsy();
    expect(onDisk().capTable.secondaries).toEqual([
      { seller: 'f', shares: 0, atRoundPrice: true },
      { seller: 'f', shares: 500_000, pricePerShare: 1.5, buyer: { name: 'Buyer B' } },
    ]);
  });
});

describe('Dissolution Event through cap_table_modeler (2026-12-23)', () => {
  beforeAll(async () => {
    await tool('set_company_profile', { currency: 'USD' });
  });
  // code/test/waterfall.dissolution.test.ts, the $15M case: Founders 8M common; Seed fund 2M preferred
  // shares bought for $2M (1x non-participating); SAFE $1M post-money at a $10M cap. No priced round.
  const setup = () =>
    tool('cap_table_modeler', {
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
      ],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [{ id: 's1', investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }],
      notes: [],
      laterRounds: [],
      // The block above leaves a secondary sale at the round price: clear it so this cap table has no round.
      secondaries: [],
      round: null,
    });

  it('splits a $15M wind-down with the SAFE paid its Purchase Amount back, and the view gets dissolution: true', async () => {
    const set = await setup();
    expect(set.isError).toBeFalsy();
    const res = await tool('cap_table_modeler', { exitValue: 15_000_000, dissolution: true });
    expect(res.isError).toBeFalsy();
    const body = res.content[0].text as string;
    expect(body).toContain('Dissolution at $15M through the liquidation waterfall: Founders $11.2M (common), Seed fund $2.8M (converts), Safe holder $1M (Purchase Amount back).');
    expect(body).toContain('Each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event)');
    expect(res.structuredContent.exitValue).toBe(15_000_000);
    expect(res.structuredContent.dissolution).toBe(true);
    // The same exit as a sale converts the SAFE: $1.5M. No dissolution flag, so the view goes back to a sale.
    const sale = await tool('cap_table_modeler', { exitValue: 15_000_000 });
    expect(sale.content[0].text).toContain('Exit at $15M through the liquidation waterfall: Founders $10.8M (common), Seed fund $2.7M (converts), Safe holder $1.5M (converts).');
    expect(sale.structuredContent.dissolution).toBeUndefined();
    // The exit question saved nothing.
    expect(onDisk().capTable.safes).toEqual([{ id: 's1', investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }]);
    expect(onDisk().capTable.round).toBeNull();
  });

  it('dissolution without an exitValue tells the model to pass one; a non-boolean is refused', async () => {
    const res = await tool('cap_table_modeler', { dissolution: true, save: false });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Dissolution mode on: pass exitValue (the amount left to distribute) to split the wind-down.');
    expect(res.structuredContent.dissolution).toBe(true);
    const bad = await tool('cap_table_modeler', { exitValue: 15_000_000, dissolution: 'yes', save: false });
    expect(bad.isError).toBe(true);
  });

  it('a discount-only SAFE: the dissolution text leaves out the sale warning; exit 0 works; a negative or too-large exit is refused', async () => {
    // Founders 1,000,000 common; a $500,000 SAFE with a 20% discount and no cap (code/test/waterfall.dissolution.test.ts).
    const set = await tool('cap_table_modeler', {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [{ id: 's', investor: 'Discount safe', amount: 500_000, discountPct: 20 }],
      notes: [],
      laterRounds: [],
      secondaries: [],
      round: null,
    });
    expect(set.isError).toBeFalsy();
    const diss = await tool('cap_table_modeler', { exitValue: 10_000_000, dissolution: true });
    const body = diss.content[0].text as string;
    expect(body).toContain('Dissolution at $10M through the liquidation waterfall: Founders $9.5M (common), Discount safe $500K (Purchase Amount back).');
    // The cap table summary keeps its sale warning, but not when the request is a dissolution (as in the view).
    expect(body).not.toContain('discount-only SAFE can take more');
    const sale = await tool('cap_table_modeler', { exitValue: 10_000_000 });
    expect(sale.content[0].text).toContain('discount-only SAFE can take more');
    // Exit 0 is a real answer (a wind-down with nothing left), not a missing exitValue.
    const zero = await tool('cap_table_modeler', { exitValue: 0, dissolution: true });
    expect(zero.isError).toBeFalsy();
    expect(zero.structuredContent.exitValue).toBe(0);
    expect(zero.structuredContent.dissolution).toBe(true);
    expect(zero.content[0].text).toContain('Dissolution at $0 through the liquidation waterfall: Founders $0 (common), Discount safe $0 (Purchase Amount back).');
    // Negative and beyond 1e15 are refused by the schema.
    expect((await tool('cap_table_modeler', { exitValue: -1, dissolution: true })).isError).toBe(true);
    expect((await tool('cap_table_modeler', { exitValue: 1e16, dissolution: true })).isError).toBe(true);
  });

  it('a note before a round: exitDate accrues interest into the debt paid first, and is not saved', async () => {
    // code/test/captable.note-debt.test.ts: Founders 9,000,000; a $1,000,000 note at 10% from 2025-01-01.
    // Exit date 2026-01-01 (365 days): interest $100,000, debt $1,100,000.
    const set = await tool('cap_table_modeler', {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      notes: [{ id: 'n', investor: 'Note holder', principal: 1_000_000, interestRatePct: 10, issueDate: '2025-01-01' }],
      laterRounds: [],
      secondaries: [],
      round: null,
    });
    expect(set.isError).toBeFalsy();
    const diss = await tool('cap_table_modeler', { exitValue: 8_000_000, dissolution: true, exitDate: '2026-01-01' });
    expect(diss.isError).toBeFalsy();
    const body = diss.content[0].text as string;
    expect(body).toContain('Dissolution at $8M through the liquidation waterfall: Founders $6.9M (common), Note holder $1.1M (debt).');
    expect(body).toContain('Convertible notes are repaid their principal plus interest accrued to 2026-01-01 as debt');
    expect(body).toContain('repays its principal plus interest accrued to 2026-01-01 ahead of all stock');
    expect(diss.structuredContent.exitDate).toBe('2026-01-01');
    expect(diss.structuredContent.dissolution).toBe(true);
    // A sale before a priced round: the same debt, said in its own line.
    const sale = await tool('cap_table_modeler', { exitValue: 8_000_000, exitDate: '2026-01-01' });
    expect(sale.content[0].text).toContain('Exit at $8M through the liquidation waterfall: Founders $6.9M (common), Note holder $1.1M (debt).');
    expect(sale.content[0].text).toContain('A sale before a priced round: convertible notes are repaid their principal plus interest accrued to 2026-01-01 as debt ahead of every SAFE and share.');
    expect(sale.structuredContent.dissolution).toBeUndefined();
    expect(sale.structuredContent.exitDate).toBe('2026-01-01');
    // Without an exit date the debt is the principal only.
    const plain = await tool('cap_table_modeler', { exitValue: 8_000_000, dissolution: true });
    expect(plain.content[0].text).toContain('Founders $7M (common), Note holder $1M (debt)');
    expect(plain.content[0].text).toContain('interest is not counted without an exit date');
    expect(plain.structuredContent.exitDate).toBeUndefined();
    // The exit question saved nothing: no exitDate on the workspace.
    expect(onDisk().capTable).not.toHaveProperty('exitDate');
    expect(onDisk().capTable.notes).toEqual([{ id: 'n', investor: 'Note holder', principal: 1_000_000, interestRatePct: 10, issueDate: '2025-01-01' }]);
    // A bad or out-of-range exit date is refused by the schema.
    expect((await tool('cap_table_modeler', { exitValue: 8_000_000, exitDate: '2026-02-30', save: false })).isError).toBe(true);
    expect((await tool('cap_table_modeler', { exitValue: 8_000_000, exitDate: '0202-01-01', save: false })).isError).toBe(true);
  });
});

describe('option grants and exercise through cap_table_modeler (2026-12-23)', () => {
  beforeAll(async () => {
    await tool('set_company_profile', { currency: 'USD' });
  });
  // code/test/captable.option-exercise.test.ts, the base case: Founders 8M common, pool 1M; Alice 1M options at
  // $0.10, 400,000 exercised: $40,000 cash to the company, 400,000 new common shares, 600,000 options left.
  const setup = (extra: Record<string, unknown> = {}) =>
    tool('cap_table_modeler', {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
      safes: [],
      notes: [],
      laterRounds: [],
      secondaries: [],
      round: null,
      ...extra,
    });

  it('models a grant and its exercise, shows the spread at an exit, and saves the grant', async () => {
    const res = await setup();
    expect(res.isError).toBeFalsy();
    const body = res.content[0].text as string;
    expect(body).toContain('Option exercise: Alice exercised 400,000 options at USD 0.1000 a share: $40K to the company and 400,000 new common shares.');
    expect(body).toContain("Issued shares go from 8,000,000 to 8,400,000 (the other holders' share of the issued stock falls from 100% to 95.2%)");
    expect(body).toContain('Cap table: Founders 80%, Option pool (unissued) 10%, Options granted 6%, Alice 4%.');
    expect(onDisk().capTable.optionGrants).toEqual([{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }]);
    expect(onDisk().capTable.optionsGranted).toBe(0);
    // Exit at $10M: p = 10M / 9M; Founders 8,888,888.89; Alice options 600,000 x 1.0111111 = 606,666.67;
    // Alice common 400,000 x 1.1111111 = 444,444.44; strike cash 600,000 x 0.10 = $60,000 (not in the payouts).
    const r = await tool('cap_table_modeler', { exitValue: 10_000_000 });
    expect(r.content[0].text).toContain('Exit at $10M through the liquidation waterfall: Founders $8.89M (common), Alice (options) $607K (options), Alice $444K (common).');
    expect(r.content[0].text).toContain('Vested unexercised options with a strike are paid their spread (common price less strike) when in the money and nothing when out of the money; the strike is cash to the company on exercise ($60K at this exit, not part of the payouts).');
    // The exit question saved nothing.
    expect(onDisk().capTable.optionGrants).toEqual([{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }]);
  });

  it('models option vesting: vested/unvested at the round close, an exercise only up to the vested shares, and the exit paying only vested unexercised options', async () => {
    // Founders 8M; Alice 1M options at $0.10, 48-month monthly vesting, 12-month cliff, granted 2025-01-01.
    // Seed $1M at $9M pre closes 2026-01-01 (12 months): 1,000,000 x 12 / 48 = 250,000 vested, 750,000 unvested.
    const seed = { name: 'Seed', investor: 'Seed fund', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-01-01' };
    const grant = { holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 250_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 };
    const saved = await tool('cap_table_modeler', {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      optionGrants: [{ id: 'g1', ...grant }],
      safes: [],
      notes: [],
      laterRounds: [],
      secondaries: [],
      round: seed,
    });
    expect(saved.isError).toBeFalsy();
    const body = saved.content[0].text as string;
    expect(body).toContain('Vesting: 250,000 vested and 750,000 unvested on 2026-01-01 (granted 2025-01-01, 48-month monthly vesting with a 12-month cliff; 12 of 48 months in).');
    expect(body).toContain('The unvested 750,000 are not exercisable and are not paid in an exit: the exit pays a spread on the 0 vested unexercised options only.');
    expect(onDisk().capTable.optionGrants![0]).toEqual({ id: 'g1', ...grant });
    // At a $20M exit (after Seed, price $1.00): Seed's $1M preference or converts; only the vested unexercised
    // options are paid (none left at the round close: all 250,000 vested were exercised), so no Alice (options) row.
    const r = await tool('cap_table_modeler', { exitValue: 20_000_000 });
    expect(r.content[0].text).toContain('Option vesting as of 2026-01-01: 250,000 vested and 750,000 unvested (Alice 250,000 vested / 750,000 unvested). Only the 0 vested unexercised options can be exercised or paid a spread at an exit; the unvested part is not exercisable and is not paid.');
    expect(r.content[0].text).not.toContain('Alice (options)');
    // Exercising above the vested shares is refused in words (250,001 > 250,000).
    const over = await tool('cap_table_modeler', { ...{ round: seed }, optionGrants: [{ ...grant, exercised: 250_001 }], save: false });
    expect(over.content[0].text).toContain('Option grant (Alice): cannot exercise 250,001 options; only 250,000 are vested on 2026-01-01 (48-month vesting with a 12-month cliff, granted 2025-01-01). Unvested options are not exercisable.');
    // The model's schema refuses incomplete vesting (totalMonths without grantDate).
    const bad = await tool('cap_table_modeler', { optionGrants: [{ holder: 'Alice', shares: 100, strikePrice: 0.1, totalMonths: 48 }], save: false });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('grantDate is needed when totalMonths is set');
    // Leave the shared workspace as setup() leaves it for the tests after this one.
    await setup();
  });

  it('refuses exercising more than granted and a negative strike; a 0-share row is ignored', async () => {
    // The model's schema refuses too many exercised shares at once (a tool error naming the field)...
    const bad = await tool('cap_table_modeler', { optionGrants: [{ holder: 'Alice', shares: 100, strikePrice: 0.1, exercised: 101 }], save: false });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('exercised cannot be more than shares');
    // ...and the view's lenient save holds the row while it is typed; the engine then says what is wrong in words.
    await tool('fk_save_section', { section: 'capTable', data: { optionGrants: [{ id: 'g1', holder: 'Alice', shares: 100, strikePrice: 0.1, exercised: 101 }] } });
    const engine = await tool('cap_table_modeler', {});
    expect(engine.isError).toBeFalsy();
    expect(engine.content[0].text).toContain('Cap table: cannot be computed (Option grant 1 (Alice): cannot exercise 101 options; the grant is for 100 shares.)');
    const bad2 = await tool('cap_table_modeler', { optionGrants: [{ holder: 'Alice', shares: 100, strikePrice: -1 }], save: false });
    expect(bad2.isError).toBe(true);
    expect(bad2.content[0].text).toContain('strikePrice must be 0 or more');
    // A 0-share row (a grant being filled in) is ignored by the engine: no options, no cash.
    await tool('fk_save_section', { section: 'capTable', data: { optionGrants: [{ id: 'g1', holder: 'Alice', shares: 0, strikePrice: 0.1 }] } });
    const empty = await tool('cap_table_modeler', {});
    expect(empty.isError).toBeFalsy();
    expect(empty.content[0].text).toContain('Cap table: Founders 88.9%, Option pool (unissued) 11.1%.');
    // optionGrants: [] removes the grants, as notes: [] removes the notes.
    const cleared = await tool('cap_table_modeler', { optionGrants: [] });
    expect(cleared.isError).toBeFalsy();
    expect(onDisk().capTable.optionGrants).toBeUndefined();
  });

  it('the view saves an option grant list, including a row being filled in', async () => {
    const res = await tool('fk_save_section', {
      section: 'capTable',
      data: {
        optionGrants: [
          { holder: '', shares: 0, strikePrice: 0 },
          { id: 'g-view', holder: 'Bob', shares: 500_000, strikePrice: 0.5, exercised: 100_000, kind: 'advisor' },
        ],
      },
      view: 'captable',
    });
    expect(res.isError).toBeFalsy();
    const saved = onDisk().capTable.optionGrants!;
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({ holder: '', shares: 0, strikePrice: 0 });
    expect(saved[0]!.id).toMatch(/^grant-/);
    expect(saved[1]).toEqual({ id: 'g-view', holder: 'Bob', shares: 500_000, strikePrice: 0.5, exercised: 100_000, kind: 'advisor' });
  });
});

describe('cap table CSV export and round-trip import (round 30)', () => {
  const HEADER = 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound';
  const holders = [
    { id: 'h1', name: 'Ada, "The CEO" Lovelace', kind: 'founder', shares: 4_500_000 },
    { id: 'h2', name: 'Northwind Ventures, LP', kind: 'investor', shares: 1_500_000 },
  ];
  const optionGrants = [
    { id: 'g1', holder: 'Alice "Ace" Chen', shares: 1_000_000, strikePrice: 0.1, exercised: 250_000, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
    { id: 'g2', holder: 'Bob, Advisor', shares: 50_000, strikePrice: 0, kind: 'advisor', afterRound: true },
  ];
  const safes = [{ id: 's1', investor: 'Angel', amount: 250_000, cap: 10_000_000 }];
  let csv = '';
  let original: any;

  it('exports the holders CSV with quoting, attaches it, and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('set_company_profile', { name: 'Acme Robotics', currency: 'USD' });
    const set = await tool('cap_table_modeler', { holders, optionGrants, optionPoolAvailable: 600_000, safes });
    expect(set.isError).toBeFalsy();
    original = onDisk().capTable;
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('export_cap_table_csv');
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toMatch(/Exported 2 shareholders \(6,000,000 shares\) and 2 option grants \(1,050,000 options\) as acme-robotics-\d{4}-\d{2}-\d{2}\.cap-table\.csv/);
    expect(res.structuredContent.csvExport).toMatchObject({ counts: { holders: 2, optionGrants: 2, shares: 6_000_000, options: 1_050_000 }, columns: HEADER.split(',') });
    const file = res.content.find((c: any) => c.type === 'resource');
    expect(file.resource.mimeType).toBe('text/csv');
    expect(file.resource.uri).toMatch(/^file:\/\/\/acme-robotics-\d{4}-\d{2}-\d{2}\.cap-table\.csv$/);
    csv = file.resource.text as string;
    expect(csv.split('\n')[0]).toBe(HEADER);
    expect(csv).toContain('holder,h1,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
    expect(csv).toContain('optionGrant,g1,,employee,1000000,"Alice ""Ace"" Chen",0.1,250000,2025-01-01,48,12,');
    expect(csv).toContain('optionGrant,g2,,advisor,50000,"Bob, Advisor",0,0,,,,true');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses unknown headers and bad numbers with the line number and writes nothing', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const bad = await tool('import_cap_table_csv', {
      csv: `${HEADER}\nholder,h1,A,founder,10,,,,,,,\nholder,h2,B,founder,ten,,,,,,,\n`,
      save: true,
    });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('Nothing was imported or changed.');
    expect(bad.content[0].text).toContain('Line 3: shares "ten" is not a whole number.');
    expect(bad.structuredContent.capTableCsv.errors).toEqual(['Line 3: shares "ten" is not a whole number.']);
    const header = await tool('import_cap_table_csv', { csv: 'type,name,shares,valuation\nholder,A,10,5\n', save: true });
    expect(header.isError).toBe(true);
    expect(header.content[0].text).toContain('Line 1: unknown column "valuation"');
    const viewBad = await tool('fk_import_holders', { capTableCsv: `${HEADER}\nholder,h1,A,founder,10,,,,,,,\nholder,h2,B,founder,ten,,,,,,,\n` });
    expect(viewBad.isError).toBe(true);
    expect(viewBad.content[0].text).toContain('Line 3: shares "ten" is not a whole number.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('previews without saving, then saves the same holders and option grants back (CRLF and a BOM accepted)', async () => {
    const before = readFileSync(workspaceFile, 'utf8');
    const previewCsv = [HEADER, 'holder,px,Priya,founder,100,,,,,,,', 'optionGrant,pg,,employee,50,Priya,1,0,2026-01-01,24,6,'].join('\n') + '\n';
    const prev = await tool('import_cap_table_csv', { csv: previewCsv });
    expect(prev.isError).toBeFalsy();
    expect(prev.content[0].text).toContain('Preview, nothing saved yet.');
    expect(prev.content[0].text).toContain('This CSV has 1 shareholder (100 shares) and 1 option grant (50 options).');
    expect(prev.structuredContent.capTableCsv).toMatchObject({ preview: true, holders: 1, optionGrants: 1, changed: true });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);

    // Change the saved cap table, then import the exported CSV (Windows line endings and a BOM) with save=true.
    await tool('cap_table_modeler', { holders: [{ name: 'Someone', kind: 'other', shares: 1 }], optionGrants: [], safes: [] });
    const windows = `\uFEFF${csv.replace(/\n/g, '\r\n')}\r\n\r\n`;
    const imp = await tool('import_cap_table_csv', { csv: windows, save: true });
    expect(imp.isError).toBeFalsy();
    expect(imp.content[0].text).toContain('Imported 2 shareholders (6,000,000 shares) and 2 option grants (1,050,000 options) from CSV.');
    const after = onDisk().capTable;
    expect(after.holders).toEqual(original.holders);
    expect(after.optionGrants).toEqual(original.optionGrants);
    // SAFEs and the option pool the CSV does not carry are kept.
    expect(after.optionPoolAvailable).toBe(600_000);
    expect(after.safes).toEqual([]);
    // The text the model sees carries the restored vesting grant.
    const view = await tool('cap_table_modeler', {});
    expect(view.content[0].text).toContain('48-month monthly vesting with a 12-month cliff');
  });

  it('imports through fk_import_holders (capTableCsv or a detected csv), refuses append, and names cleared terms', async () => {
    await tool('cap_table_modeler', {
      holders: [{ id: 'seed', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000, series: 'Seed' }, proRataPct: 100 }],
      optionGrants: [],
    });
    const append = await tool('fk_import_holders', { capTableCsv: csv, mode: 'append' });
    expect(append.isError).toBe(true);
    expect(append.content[0].text).toContain('cannot be appended');
    const viewImp = await tool('fk_import_holders', { capTableCsv: csv });
    expect(viewImp.isError).toBeFalsy();
    expect(viewImp.content[0].text).toContain('Imported 2 shareholders and 2 option grants from CSV.');
    expect(viewImp.content[0].text).toContain('Preferred terms and pro rata rights are not in this CSV and were cleared from: Seed Fund (preferred terms, pro rata 100%)');
    expect(onDisk().capTable.holders).toEqual(original.holders);
    expect(onDisk().capTable.optionGrants).toEqual(original.optionGrants);
    // A round-trip CSV passed in the csv field is detected and replaces the same way.
    const auto = await tool('fk_import_holders', { csv: csv });
    expect(auto.isError).toBeFalsy();
    expect(auto.content[0].text).toContain('Imported 2 shareholders and 2 option grants from CSV.');
    // The model-facing import says the same when it clears preferred terms and pro rata.
    await tool('cap_table_modeler', {
      holders: [{ id: 'seed', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000, series: 'Seed' }, proRataPct: 100 }],
      optionGrants: [],
    });
    const imp2 = await tool('import_cap_table_csv', { csv, save: true });
    expect(imp2.isError).toBeFalsy();
    expect(imp2.content[0].text).toContain('Preferred terms and pro rata rights are not in this CSV, so they were cleared from: Seed Fund (preferred terms, pro rata 100%).');
    expect(onDisk().capTable.holders).toEqual(original.holders);
    expect(onDisk().capTable.optionGrants).toEqual(original.optionGrants);
  });
});

describe('export_financials_csv over stdio (2026-12-26)', () => {
  const holdings = [
    { id: 'h1', name: 'Ada, "The CEO" Lovelace', kind: 'founder', shares: 4_500_000 },
    { id: 'h2', name: 'Northwind Ventures, LP', kind: 'investor', shares: 1_500_000 },
  ];
  const grants = [
    { id: 'g1', holder: 'Alice "Ace" Chen', shares: 1_000_000, strikePrice: 0.1, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
    { id: 'g2', holder: 'Bob, Advisor', shares: 50_000, strikePrice: 0, kind: 'advisor' },
  ];

  it('exports each kind with the numbers of runway_table, export_cap_table_csv and vesting_schedule, and saves nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('set_company_profile', { name: 'Acme Robotics', currency: 'USD' });
    await tool('runway_simulator', { cash: 1_450_000, monthlyRevenue: 42_000, grossMarginPct: 78, monthlyPayroll: 118_000, monthlyOpex: 27_000, horizonMonths: 24, save: true });
    await tool('cap_table_modeler', { holders: holdings, optionGrants: grants });
    const before = readFileSync(workspaceFile, 'utf8');

    const table = await tool('runway_table', {});
    const runway = await tool('export_financials_csv', { kind: 'runway', asOf: '2026-12-26' });
    expect(runway.isError).toBeFalsy();
    expect(runway.structuredContent).toMatchObject({ kind: 'runway', rows: 12, columns: ['month', 'cash', 'revenue', 'costs', 'netBurn', 'endCash'] });
    const runwayLines = runway.structuredContent.csv.trimEnd().split('\n');
    expect(runwayLines[0]).toBe('month,cash,revenue,costs,netBurn,endCash');
    expect(runwayLines.slice(1)).toEqual(
      table.structuredContent.months.map((m: any) => `${m.month},${m.startCash},${m.revenue},${m.costs},${m.netBurn},${m.endCash}`),
    );
    expect(runway.structuredContent.csv).toBe(runway.content.find((c: any) => c.type === 'resource').resource.text);

    const capDirect = await tool('export_cap_table_csv');
    const cap = await tool('export_financials_csv', { kind: 'cap_table', asOf: '2026-12-26' });
    expect(cap.isError).toBeFalsy();
    expect(cap.structuredContent.csv).toBe(capDirect.content.find((c: any) => c.type === 'resource').resource.text);
    expect(cap.structuredContent.csv).toContain('holder,h1,"Ada, ""The CEO"" Lovelace",founder,4500000,,,,,,,');
    expect(cap.structuredContent.csv).toContain('optionGrant,g1,,employee,1000000,"Alice ""Ace"" Chen",0.1,0,2025-01-01,48,12,');
    expect(cap.structuredContent.columns).toEqual(capDirect.structuredContent.csvExport.columns);

    const schedule = await tool('vesting_schedule', { asOf: '2026-12-26' });
    const vesting = await tool('export_financials_csv', { kind: 'vesting', asOf: '2026-12-26' });
    expect(vesting.isError).toBeFalsy();
    const alice = schedule.structuredContent.grants.find((g: any) => g.id === 'g1');
    const vestingLines = vesting.structuredContent.csv.trimEnd().split('\n');
    expect(vestingLines[0]).toBe('grantId,holder,month,date,shares,vested,unvested');
    expect(vestingLines[1]).toBe(`g1,"Alice ""Ace"" Chen",12,${alice.schedule[0].date},1000000,${alice.schedule[0].vested},${alice.shares - alice.schedule[0].vested}`);
    expect(vestingLines[1]).toBe('g1,"Alice ""Ace"" Chen",12,2026-01-01,1000000,250000,750000');
    expect(vestingLines[vestingLines.length - 1]).toBe('g2,"Bob, Advisor",,,50000,50000,0');
    expect(vesting.structuredContent.rows).toBe(38);

    const all = await tool('export_financials_csv', { kind: 'all', asOf: '2026-12-26' });
    expect(all.isError).toBeFalsy();
    const allLines = all.structuredContent.csv.trimEnd().split('\n');
    expect(allLines.filter((l: string) => l.startsWith('# '))).toEqual(['# runway', '# cap_table', '# vesting']);
    expect(all.structuredContent.rows).toBe(12 + 4 + 38);
    expect(all.structuredContent.csv.endsWith('\n')).toBe(true);
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('refuses a bad kind and answers an empty workspace with a message', async () => {
    const bad = await tool('export_financials_csv', { kind: 'pdf' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('kind');
    await tool('reset_workspace', { mode: 'empty' });
    const before = readFileSync(workspaceFile, 'utf8');
    for (const kind of ['runway', 'cap_table', 'vesting', 'all']) {
      const res = await tool('export_financials_csv', { kind });
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toContain('Nothing to export yet');
      expect(res.structuredContent).toMatchObject({ kind, rows: 0, columns: [], csv: '', empty: true });
    }
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('starter_scenarios over stdio (2026-12-28)', () => {
  const IDS = ['seed-round', 'safe-conversion', 'two-round-path', 'hire-two-engineers', 'bridge-raise', 'saas-scorecard'];

  it('lists the six scenarios by name and changes nothing', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const res = await tool('starter_scenarios', {});
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text as string;
    expect(text).toContain('Starter scenarios: 6 ready-made what-ifs.');
    for (const [id, name] of [
      ['seed-round', 'Seed round at $24M pre'],
      ['safe-conversion', 'SAFE converting in a seed'],
      ['two-round-path', 'Seed now, Series A later'],
      ['hire-two-engineers', 'Hiring two engineers'],
      ['bridge-raise', 'Bridge round extends runway'],
      ['saas-scorecard', 'SaaS metrics scorecard'],
    ] as const) {
      expect(text).toContain(`- ${id} — ${name} (`);
    }
    expect(res.structuredContent.scenarios.map((s: any) => s.id)).toEqual(IDS);
    expect(Object.keys(res.structuredContent.scenarios[0]).sort()).toEqual(['id', 'name', 'question', 'section', 'summary', 'tryThis']);
    expect(res.structuredContent.view).toBe('overview');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it('loads each scenario as an unsaved what-if draft in its own view, with the saved revisions, changing nothing', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const saved = await tool('fk_get_state', { view: 'captable' });
    const before = readFileSync(workspaceFile, 'utf8');
    const seed = await tool('starter_scenarios', { id: 'seed-round' });
    expect(seed.isError).toBeFalsy();
    expect(seed.structuredContent).toMatchObject({ view: 'captable', draft: true, scenario: { id: 'seed-round', name: 'Seed round at $24M pre', section: 'capTable' } });
    expect(seed.structuredContent.revisions).toEqual(saved.structuredContent.revisions);
    expect(seed.structuredContent.workspace.capTable.holders.map((h: any) => h.name)).toEqual(['Alex (CEO)', 'Sam (CTO)', 'Advisors']);
    expect(seed.structuredContent.workspace.capTable.round.preMoney).toBe(24_000_000);
    // A blank example company: no sample or saved number is mixed into the what-if.
    expect(seed.structuredContent.workspace.runway.cash).toBe(0);
    expect(seed.structuredContent.workspace.isSample).toBe(false);
    const text = seed.content[0].text as string;
    expect(text.startsWith('Starter scenario: Seed round at $24M pre (seed-round).')).toBe(true);
    expect(text).toContain('Cap table after Seed: Alex (CEO) 33.8%, Sam (CTO) 26.3%, Seed lead (Seed) 20%, Option pool (unissued) 10%, Angel SAFE 4.6%, Options granted 4.5%.');
    expect(text).toContain('Keep it in the view to save this section, or discard it.');

    const safe = await tool('starter_scenarios', { id: 'safe-conversion' });
    expect(safe.structuredContent.view).toBe('captable');
    expect(safe.content[0].text).toContain('Seed: $4M at $12M pre-money buys 25%; post-money is $16M.');
    const path = await tool('starter_scenarios', { id: 'two-round-path' });
    expect(path.content[0].text).toContain('Dilution path to Series A: Alex (CEO) 30.2%, Sam (CTO) 24.2%, Series A lead (Series A) 20%, Seed lead (Seed) 15.6%, Option pool (unissued) 10%.');

    const hire = await tool('starter_scenarios', { id: 'hire-two-engineers' });
    expect(hire.structuredContent).toMatchObject({ view: 'runway', draft: true });
    expect(hire.structuredContent.workspace.runway.hires).toHaveLength(2);
    expect(hire.content[0].text).toContain('Runway: 11.0 months, default dead.');
    const bridge = await tool('starter_scenarios', { id: 'bridge-raise' });
    expect(bridge.structuredContent.view).toBe('runway');
    expect(bridge.content[0].text).toContain('Runway: beyond 36 months, default alive.');
    const saas = await tool('starter_scenarios', { id: 'saas-scorecard' });
    expect(saas.structuredContent).toMatchObject({ view: 'metrics', draft: true });
    expect(saas.structuredContent.workspace.metrics.mrr).toBe(50_000);
    expect(saas.content[0].text).toContain('Magic number 1.71x (great)');
    // Case and surrounding spaces do not matter for the id.
    const again = await tool('starter_scenarios', { id: '  SAAS-SCORECARD ' });
    expect(again.isError).toBeFalsy();
    expect(again.structuredContent.scenario.id).toBe('saas-scorecard');
    // Every call was a question, not a save: the file is byte for byte the same.
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });

  it("Keep in the view saves the scenario's section over the saved one (fk_save_section with the revisions the draft carried)", async () => {
    for (const [id, section] of [['seed-round', 'capTable'], ['hire-two-engineers', 'runway'], ['saas-scorecard', 'metrics']] as const) {
      await tool('reset_workspace', { mode: 'empty' });
      const draft = await tool('starter_scenarios', { id });
      const kept = await tool('fk_save_section', {
        section,
        data: draft.structuredContent.workspace[section],
        expectedRevision: draft.structuredContent.revisions[section],
        view: draft.structuredContent.view,
      });
      expect({ id, error: kept.isError ? kept.content[0].text : undefined }).toEqual({ id, error: undefined });
      const disk = onDisk()[section];
      if (section === 'capTable') expect(disk.holders).toEqual(draft.structuredContent.workspace.capTable.holders);
      if (section === 'runway') expect(disk).toMatchObject({ cash: 1_500_000, monthlyPayroll: 130_000 });
      if (section === 'metrics') expect(disk).toMatchObject({ mrr: 50_000, customers: 120 });
    }
  });

  it('Keep with delta: false (what the view sends) returns the whole saved workspace, not just the one section', async () => {
    // The view sends delta: false on what-if Keep: a starter scenario draft is a blank example company, so a
    // compact reply (the changed section only) merged into the draft would blank the other views until reload.
    await tool('reset_workspace', { mode: 'sample' });
    const draft = await tool('starter_scenarios', { id: 'seed-round' });
    const kept = await tool('fk_save_section', {
      section: 'capTable',
      data: draft.structuredContent.workspace.capTable,
      expectedRevision: draft.structuredContent.revisions.capTable,
      view: 'runway',
      delta: false,
    });
    expect(kept.isError).toBeFalsy();
    const sc = kept.structuredContent;
    expect(sc.delta).toBeUndefined();
    expect(sc.view).toBe('runway');
    expect(sc.workspace.capTable.holders.map((h: { name: string }) => h.name)).toEqual(['Alex (CEO)', 'Sam (CTO)', 'Advisors']);
    // The other sections are the saved sample's (adopted in place), not the blank example company's.
    expect(sc.workspace.runway.cash).toBe(1_450_000);
    expect(sc.workspace.metrics.mrr).toBe(42_000);
    expect(sc.workspace.isSample).toBe(false);
    // A compact reply (delta: true) carries only the saved section and revisions, by contrast.
    await tool('reset_workspace', { mode: 'sample' });
    const draft2 = await tool('starter_scenarios', { id: 'seed-round' });
    const compact = await tool('fk_save_section', {
      section: 'capTable',
      data: draft2.structuredContent.workspace.capTable,
      expectedRevision: draft2.structuredContent.revisions.capTable,
      view: 'runway',
      delta: true,
    });
    expect(compact.structuredContent.workspace).toBeUndefined();
    expect(Object.keys(compact.structuredContent.delta.sections).sort()).toEqual(['capTable', 'company']);
  });

  it('refuses an unknown id (naming the ids) and unknown fields, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'sample' });
    const before = readFileSync(workspaceFile, 'utf8');
    const bad = await tool('starter_scenarios', { id: 'nope' });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toBe(
      'Unknown starter scenario "nope". The starter scenarios are: seed-round, safe-conversion, two-round-path, hire-two-engineers, bridge-raise, saas-scorecard. Call starter_scenarios with no id to see what each one shows.',
    );
    const extra = await tool('starter_scenarios', { id: 'seed-round', save: true });
    expect(extra.isError).toBe(true);
    expect(extra.content[0].text).toContain('Unknown field save. Valid fields: id.');
    const blank = await tool('starter_scenarios', { id: '  ' });
    expect(blank.isError).toBe(true);
    expect(blank.content[0].text).toContain('id');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});

describe('export_workspace and import_workspace over stdio (2026-12-28, round 48)', () => {
  it('exports the whole workspace, previews an import without saving, then restores it exactly', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('set_company_profile', { name: 'Acme Robotics', currency: 'USD', stage: 'seed' });
    const set = await tool('cap_table_modeler', {
      holders: [
        { id: 'h1', name: 'Ada Lovelace', kind: 'founder', shares: 8_000_000 },
        { id: 'h2', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000, series: 'Seed' }, proRataPct: 50 },
      ],
      optionGrants: [{ id: 'g1', holder: 'Alice Chen', shares: 200_000, strikePrice: 0.1, kind: 'employee', grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
      optionPoolAvailable: 800_000,
      safes: [{ id: 's1', investor: 'Angel', amount: 250_000, cap: 10_000_000 }],
    });
    expect(set.isError).toBeFalsy();
    const runway = await tool('runway_simulator', {
      cash: 500_000,
      monthlyPayroll: 60_000,
      monthlyOpex: 10_000,
      monthlyRevenue: 20_000,
      hires: [{ month: 2, monthlyCost: 8_000, title: 'Engineer' }],
      oneOffs: [{ month: 3, amount: 5_000, label: 'Audit' }],
    });
    expect(runway.isError).toBeFalsy();
    expect((await tool('saas_metrics_scorecard', { mrr: 20_000, customers: 12 })).isError).toBeFalsy();
    expect((await tool('upsert_investor', { name: 'Priya Raman', firm: 'Northwind', stage: 'meeting', checkSize: 500_000 })).isError).toBeFalsy();

    const before = readFileSync(workspaceFile, 'utf8');
    const exported = await tool('export_workspace');
    expect(exported.isError).toBeFalsy();
    const file = exported.content.find((c: any) => c.type === 'resource');
    expect(file.resource.mimeType).toBe('application/json');
    expect(file.resource.uri).toMatch(/^file:\/\/\/founderkit-acme-robotics-\d{4}-\d{2}-\d{2}\.json$/);
    // The attached file is the workspace as the store keeps it: the same JSON, two-space indented with a final newline.
    expect(JSON.parse(file.resource.text)).toEqual(JSON.parse(before));
    expect(file.resource.text).toBe(`${JSON.stringify(exported.structuredContent.workspace, null, 2)}\n`);
    expect(exported.structuredContent.workspaceExport.counts).toMatchObject({ holders: 2, optionGrants: 1, safes: 1, hires: 1, oneOffs: 1, investors: 1 });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before); // read-only: nothing written

    // Start over, then bring the exported file back: preview first (nothing saved), then save.
    await tool('reset_workspace', { mode: 'empty' });
    const empty = readFileSync(workspaceFile, 'utf8');
    const prev = await tool('import_workspace', { json: file.resource.text });
    expect(prev.isError).toBeFalsy();
    expect(prev.content[0].text).toContain('Preview, nothing saved yet.');
    expect(prev.content[0].text).toContain('This workspace file holds Acme Robotics (USD, seed): 2 shareholders, 1 option grant, 1 SAFE, 1 hire, 1 one-off cost, 1 investor.');
    expect(prev.structuredContent.workspaceImport).toMatchObject({ preview: true, changed: true, company: 'Acme Robotics' });
    expect(readFileSync(workspaceFile, 'utf8')).toBe(empty);

    const imp = await tool('import_workspace', { json: file.resource.text, save: true });
    expect(imp.isError).toBeFalsy();
    expect(imp.content[0].text).toContain('Imported Acme Robotics (USD, seed) from the workspace file: 2 shareholders, 1 option grant, 1 SAFE, 1 hire, 1 one-off cost, 1 investor. It replaced the saved workspace.');
    const restored = onDisk();
    const original = JSON.parse(before);
    expect({ ...restored, updatedAt: '' }).toEqual({ ...original, updatedAt: '' });
    // The restored workspace is the same content: every section has the revision it had before.
    const view = await tool('founder_dashboard');
    expect(view.structuredContent.revisions).toEqual(exported.structuredContent.revisions);
  });

  it('refuses a file that is not a workspace and unknown fields, saving nothing', async () => {
    await tool('reset_workspace', { mode: 'empty' });
    await tool('set_company_profile', { name: 'Keep Me', currency: 'USD' });
    const before = readFileSync(workspaceFile, 'utf8');
    const bad = await tool('import_workspace', { json: '{"version":2,"company":{"name":"Future"}}', save: true });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toBe('Nothing was imported or changed.\nThis workspace file has version 2; this FounderKit reads version 1.');
    const notJson = await tool('import_workspace', { json: 'hello', save: true });
    expect(notJson.isError).toBe(true);
    expect(notJson.content[0].text).toContain('Nothing was imported or changed.\nThat is not valid JSON: ');
    const extra = await tool('import_workspace', { json: '{}', save: true, force: true });
    expect(extra.isError).toBe(true);
    expect(extra.content[0].text).toContain('Unknown field force. Valid fields: json, save.');
    expect(readFileSync(workspaceFile, 'utf8')).toBe(before);
  });
});
