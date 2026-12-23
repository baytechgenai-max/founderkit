/**
 * The text fallback, end to end over stdio: every model-facing tool, plus the view's reload,
 * run on seeded extreme workspaces (`fixtures/extreme-workspaces.ts`), and the text must be
 * free of garbage tokens (NaN, Infinity, undefined, null, "[object", exponents, "-0"). This is
 * what a host without MCP Apps support shows the model, and so what the founder hears back.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EDGE_DATES, extremeWorkspace, GARBAGE, mulberry32 } from './fixtures/extreme-workspaces';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..', '..');
const entry = path.join(here, '..', 'src', 'index.ts');
const home = mkdtempSync(path.join(os.tmpdir(), 'fk-extremes-'));
const workspaceFile = path.join(home, 'workspace.json');

let child: ChildProcessWithoutNullStreams;
let buffer = '';
let nextId = 1;
const pending = new Map<number, (msg: { result?: any; error?: { message: string } }) => void>();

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
const tool = (name: string, args: Record<string, unknown> = {}): Promise<any> => rpc('tools/call', { name, arguments: args });

/** The reply's text without the workspace path (a temp folder name can spell "NaN"). */
const textOf = (res: any): string =>
  (res.content as Array<{ type: string; text?: string }>)
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('\n')
    .split(workspaceFile)
    .join('<file>');

function garbageLines(label: string, text: string): string[] {
  return text
    .split('\n')
    .filter((line) => GARBAGE.test(line))
    .map((line) => `${label}: ${line.slice(0, 240)}`);
}

beforeAll(async () => {
  child = spawn(process.execPath, ['--import', 'tsx', entry], { cwd: repoRoot, env: { ...process.env, FOUNDERKIT_HOME: home } });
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
      const msg = JSON.parse(line);
      if (typeof msg.id === 'number') {
        pending.get(msg.id)?.(msg);
        pending.delete(msg.id);
      }
    }
  });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e-extremes', version: '0' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
});

afterAll(() => {
  child?.kill();
});

describe('text fallback on extreme workspaces (stdio)', () => {
  it('has a garbage detector that fires on each garbage token and not on honest text', () => {
    for (const s of ['NaN%', 'Infinity', 'undefined', 'null', '[object Object]', '$4.6e+40', '1e21', '-0%', '-$0', 'net burn -0.0']) {
      expect(GARBAGE.test(`x ${s} y`), s).toBe(true);
    }
    for (const s of ['2026-02-01', '-$1.2M', '-0.5%', 'over 10¹⁸%', 'Seed-0 round', '10,000', 'node-0']) {
      expect(GARBAGE.test(`x ${s} y`), s).toBe(false);
    }
  });

  it('prints no garbage from any model tool or the view reload, over 30 seeded extreme workspaces', async () => {
    const rng = mulberry32(0x0e_2e04);
    const bad: string[] = [];
    let calls = 0;
    for (let i = 0; i < 30; i++) {
      writeFileSync(workspaceFile, JSON.stringify(extremeWorkspace(rng)));
      const runs: Array<[string, Record<string, unknown>]> = [
        ['founder_dashboard', {}],
        ['runway_simulator', {}],
        ['cap_table_modeler', {}],
        ['saas_metrics_scorecard', {}],
        ['fundraising_pipeline', {}],
        ['fk_get_state', { view: 'captable' }],
        // What-ifs at the edges: one holder and an exit-sized round; a target of a few cents.
        ['cap_table_modeler', { holders: [{ name: 'Solo', kind: 'founder', shares: 1 }], round: { preMoney: 0.01, investment: 1e12, targetPoolPct: 0 }, save: false }],
        ['fundraising_pipeline', { target: 0.004 }],
        ['investor_update', {}],
      ];
      for (const [name, args] of runs) {
        const res = await tool(name, args);
        calls++;
        // The generated file was read, not replaced by the sample after a repair failure.
        expect(textOf(res), name).toContain('FounderKit: Edgeco');
        bad.push(...garbageLines(`workspace ${i} ${name}`, textOf(res)));
        // Round 5: a target below one unit is not "$0" (call 10).
        if (/target \$0(?![.\d])|\$0 target/.test(textOf(res))) bad.push(`workspace ${i} ${name}: a $0 target`);
      }
    }
    expect(calls).toBe(270);
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it('refuses a fractional share count from the model, naming the field (round 5, call 9)', async () => {
    writeFileSync(workspaceFile, JSON.stringify(extremeWorkspace(mulberry32(5))));
    const res = await tool('cap_table_modeler', { holders: [{ name: 'Dust', shares: 0.001 }], round: { preMoney: 1e12, investment: 1 }, save: false });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain('holders.0.shares: Use a whole number of shares (0 or more).');
    expect(textOf(res)).not.toMatch(/over USD/);
  });

  it('prints no garbage from any of the 24 tools with seeded arguments at the bounds (round 5 sweep)', async () => {
    // Every tool, the view-only ones included, on 20 extreme workspaces, with arguments drawn
    // at the schema bounds. A scratch run of the same sweep covered 1,000 workspaces (18,000+
    // calls, 4 seeds) with nothing found; this keeps a deterministic slice of it.
    const rng = mulberry32(0x5_0e2e);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
    const opt = <T>(v: T): T | undefined => (rng() < 0.5 ? v : undefined);
    const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    const MONEY = [-1e12, -0.004, 0, 0.004, 0.4, 1, 9_999.6, 999_500, 1e12];
    const POS = [0, 0.004, 0.4, 1, 9_999.6, 1e6, 1e12];
    const GROW = [-100, -0.001, 0, 0.001, 8, 500];
    const SHARES = [0, 1, 7, 4_500_000, 1e13];
    const tools = new Set<string>();
    const bad: string[] = [];
    for (let i = 0; i < 20; i++) {
      writeFileSync(workspaceFile, JSON.stringify(extremeWorkspace(rng)));
      const who = pick(['Ada', 'Zoë, Inc.', 'Lin; Ltd', 'O"Brien']);
      const runs: Array<[string, Record<string, unknown>]> = [
        ['founder_dashboard', {}],
        ['runway_simulator', clean({ cash: opt(pick(MONEY)), monthlyRevenue: opt(pick(POS)), revenueGrowthPct: opt(pick(GROW)), monthlyPayroll: opt(pick(POS)), monthlyOpex: opt(pick(POS)), opexGrowthPct: opt(pick(GROW)), hires: opt([{ month: pick([1, 120]), monthlyCost: pick(POS) }]), raises: opt([{ month: pick([1, 120]), amount: pick(POS) }]), horizonMonths: opt(pick([1, 36, 120])), save: rng() < 0.3 })],
        ['cap_table_modeler', clean({ holders: opt([{ name: 'Solo', kind: 'founder', shares: pick(SHARES) }, { name: who, shares: pick(SHARES) }]), optionsGranted: opt(pick(SHARES)), optionPoolAvailable: opt(pick(SHARES)), safes: opt([{ investor: 'S', amount: pick(POS), cap: opt(pick(POS)), discountPct: opt(pick([0, 20, 90])), kind: pick(['post-money', 'pre-money']) }]), round: opt(pick([null, { preMoney: pick(POS), investment: pick(POS), targetPoolPct: pick([0, 10, 50]) }])), save: rng() < 0.3 })],
        ['compare_term_sheets', clean({ offers: opt([0, 1].map((k) => clean({ name: k ? who : 'Lead', preMoney: pick([1, 9_999.6, 1e6, 1e12]), investment: pick([0.004, 1, 999_500, 1e12]), targetPoolPct: opt(pick([0, 10, 50])), liquidation: opt({ multiple: pick([0, 1, 10]), participating: rng() < 0.5, participationCap: opt(pick([0, 3, 20])), seniority: opt(pick([0, 20])) }) }))), exits: opt([pick(POS), pick([1e15, 0])]), focus: opt(pick(['founders', who, 'Nobody'])), save: rng() < 0.3 })],
        ['saas_metrics_scorecard', clean({ mrr: opt(pick(POS)), newMrr: opt(pick([null, ...POS])), churnedMrr: opt(pick([null, ...POS])), customers: opt(pick([null, 0, 1, 1e9])), newCustomers: opt(pick([null, 0, 1e9])), salesMarketingSpend: opt(pick([null, ...POS])), netBurn: opt(pick([null, ...MONEY])), save: rng() < 0.3 })],
        ['fundraising_pipeline', clean({ target: opt(pick([null, 0, 0.004, 0.4, 1, 1e12])) })],
        ['upsert_investor', clean({ name: who, stage: opt(pick(['target', 'committed', 'passed', 'term-sheet'])), checkSize: opt(pick(POS)), lastContact: opt(pick(EDGE_DATES)), nextStepBy: opt(pick(EDGE_DATES)) })],
        ['set_company_profile', clean({ currency: opt(pick(['USD', ' eur', 'JPY', 'XYZ12', 'inr'])) })],
        ['fk_save_section', { section: 'capTable', data: { optionsGranted: pick(SHARES), optionPoolAvailable: pick(SHARES) } }],
        ['fk_save_section', { section: 'pipeline', data: { target: pick([null, 0.004, 0.4, 1e12]) } }],
        ['fk_save_investor', { name: `${who} 2`, stage: pick(['committed', 'meeting']), checkSize: pick(POS) }],
        ['fk_import_holders', { csv: pick(['Name;Shares\nAda;1.234.567\nBo;0,3\n', 'Ada\t1,000\nBo\t2,500\n', 'Lin; Ltd,100\nBo; Co,200\n', 'Name,Shares\nDust,0.3\nAda,7\n']), mode: pick(['replace', 'append']) }],
        ['remove_investor', { name: `${who} 2` }],
        ['investor_update', clean({ period: opt(pick(['', 'Q4 2026', who])), highlights: opt([pick(['', 'Closed Acme for $1M', who.repeat(40)])]), lowlights: opt(pick([[], ['Lost a pilot']])), asks: opt([pick(['Intros to CFOs', who])]), signoff: opt(who), record: opt(rng() < 0.5) })],
        ['import_financials', { csv: pick(['Month,Cash,Revenue,Costs,MRR\n2026-12,"(1,000,000,000,000.00)",0.004,"999,999,999,999.99",0\n', 'Month;Cash;Revenue;Costs\n2026-12;1.234;0,40;9.999,60\n', 'Month,Cash\n2026-11,0.004\n2026-12,1e12\n', `Month,Revenue\n2026-12,${who}\n`]), save: rng() < 0.5 }],
        ['import_stripe', { csv: pick([`id,Customer ID,Status,Currency,Interval,Amount,Created (UTC)\nsub_1,cus_1,active,${pick(['usd', 'eur', 'jpy'])},${pick(['month', 'year', 'week', 'day'])},${pick(['0.004', '999999999999.99', '1.234', '0', who])},${pick(['2026-01-01', '1970-01-01', '2026-12-31 23:59'])}\n`, 'id,Status,Amount\nsub_1,active,1\n', '']), save: rng() < 0.5 }],
        ['import_subscriptions', pick<Record<string, unknown>>([
          { source: 'paddle', csv: `subscription_id,customer_id,subscription_status,subscription_created_at,subscription_billing_interval,subscription_billing_frequency,subscription_last_billed_cycle_amount\nsub_1,ctm_1,${pick(['active', 'canceled', 'paused', 'frozen'])},${pick(['2026-01-01T00:00:00Z', '1970-01-01', 'soon'])},${pick(['month', 'week', ''])},${pick(['1', '0', '99999'])},${pick(['0.004', '999999999999.99', '-1', '0', who])}\n`, save: rng() < 0.5 },
          { source: 'lemonsqueezy', csv: `id,customer_id,status,created_at,renewal_interval_unit,subtotal\nls_1,cus_1,${pick(['active', 'cancelled', 'unpaid', 'on_trial'])},${pick(['2026-01-01', '1970-01-01 00:00', 'soon'])},${pick(['month', 'day', ''])},${pick(['4900', '49.00', '99999999999999', '0', who])}\n`, save: rng() < 0.5 },
          { source: 'polar', csv: `Started At,Status,Billing Interval,Ended At,Email,Currency,Net Amount\r\n${pick(['2026-01-01T00:00:00+00:00', '1970-01-01T00:00:00.000001+14:00', 'soon'])},${pick(['active', 'canceled', 'paused', 'unpaid', 'trial_ended', 'frozen'])},${pick(['month', '3 months', '2 weeks', ''])},${pick(['', '2026-06-30T23:59:59-12:00'])},${pick(['a@example.com', ''])},${pick(['usd', 'jpy', 'eur'])},${pick(['49.0', '0.0', '-1.0', '1e+16', who])}\r\n`, save: rng() < 0.5 },
          { source: 'recurly', csv: `uuid,account_code,state,auto_renew,currency,total_recurring_amount,tax_inclusive,pricing_model,shipping_amount_in_cents,activated_at,current_period_started_at,current_period_ends_at,canceled_at,expires_at,paused_at,trial_ends_at\n${pick(['u_1', 'u_2', ''])},${pick(['acct', ''])},${pick(['active', 'canceled', 'paused', 'pending', 'failed'])},${pick(['TRUE', 'FALSE'])},${pick(['USD', 'jpy'])},${pick(['10.00', '0', '-1', '999999999999', who])},${pick(['FALSE', 'TRUE', ''])},${pick(['fixed', 'ramp', ''])},${pick(['0', '500', ''])},${pick(['2026-01-01 00:00:00 UTC', '30 Jan 2026', 'soon'])},${pick(['2026-06-10 10:00:00 UTC', ''])},${pick(['2026-07-10 10:00:00 UTC', '2026-06-30 23:00:00 PDT', ''])},${pick(['', '2026-06-01 00:00:00 CST'])},${pick(['', '2026-09-10 10:00:00 UTC'])},${pick(['', '2026-05-20 10:00:00 UTC'])},${pick(['', '2026-07-09 10:00:00 UTC'])}`, coupons: pick([undefined, 'list-price']), save: rng() < 0.5 },
          { source: 'revenuecat', csv: `rc_original_app_user_id,store_transaction_id,renewal_number,product_duration,start_time,end_time,effective_end_time,store,is_auto_renewable,is_trial_period,is_sandbox,ownership_type,purchased_currency,price_in_purchased_currency\n${pick(['$RCAnonymousID:1', ''])} ,${pick(['t_1', ''])} ,${pick(['1', '0', ''])} ,${pick(['P1M', 'P1Y', 'P1W', 'P0D', 'soon'])} ,${pick(['2026-01-01 00:00:00', 'soon', ''])} ,${pick(['2026-02-01 00:00:00', ''])} ,${pick(['2026-02-01 00:00:00', '2026-01-01 00:00:00', ''])} ,${pick(['app_store', 'promotional'])} ,${pick(['true', 'false'])} ,${pick(['true', 'false'])} ,${pick(['true', 'false'])} ,${pick(['PURCHASED', 'FAMILY_SHARED'])} ,${pick(['USD', 'eur'])} ,${pick(['10.00', '0', '-1', '999999999999', who])}`, save: rng() < 0.5 },
          { source: 'stripe', csv: 'id,Status,Amount\nsub_1,active,1\n' },
          { source: 'paddle', csv: '' },
        ])],
        ['export_ocf', clean({ formationDate: opt(pick(EDGE_DATES)), country: opt(pick(['US', 'gb', 'ZZ'])), format: opt(pick(['zip', 'files'])) })],
        ['export_summary', clean({ asOf: opt(pick(EDGE_DATES)) })],
        ['export_investor_update', clean({ format: opt(pick(['html', 'markdown'])), asOf: opt(pick(EDGE_DATES)), month: opt(pick(['2026-12', '2027-01', '1970-01', '2100-12'])) })],
        ['investor_returns', clean({ exitPrices: [pick([0.004, 1, 9_999.6, 1e12, 1e15]), pick([0.004, 1, 1e12])], exitDate: opt(pick(EDGE_DATES)) })],
        ['export_cap_table_csv', {}],
        ['import_cap_table_csv', { csv: pick(['type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,h1,Ada,founder,100,,,,,,,\n', 'type,name,shares\nholder,Ada,abc\n', '']), save: rng() < 0.3 }],
        ...(['overview', 'runway', 'captable', 'metrics', 'pipeline'] as const).map((view): [string, Record<string, unknown>] => ['fk_get_state', { view }]),
      ];
      if (i % 10 === 9) runs.push(['reset_workspace', { mode: pick(['empty', 'sample']) }]);
      runs.push(['founder_dashboard', {}]);
      for (const [name, args] of runs) {
        const text = textOf(await tool(name, args));
        tools.add(name);
        bad.push(...garbageLines(`workspace ${i} ${name}`, text));
        if (/target \$0(?![.\d])|\$0 target|of \$0(?![.\d])/.test(text)) bad.push(`workspace ${i} ${name}: a $0 target`);
      }
    }
    expect(tools.size).toBe(24);
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it('imports a semicolon CSV with European numbers: exact shares, or a line-numbered error', async () => {
    const csv = '﻿Name;Shares;Role\r\nAda;1.234.567;founder\r\nGrace;12.500;founder\r\n\r\n"Lin; Ltd";7,175,132;investor\r\nBo;1,500;employee\r\n';
    const res = await tool('fk_import_holders', { csv, mode: 'replace' });
    expect(res.isError).toBeFalsy();
    const text = textOf(res);
    expect(text).toContain('Imported 2 shareholders.');
    expect(text).toContain('Line 3: "Grace" has an ambiguous share count ("12.500")');
    expect(text).toContain('Line 6: "Bo" has an ambiguous share count ("1,500")');
    const holders = JSON.parse(readFileSync(workspaceFile, 'utf8')).capTable.holders.map((h: any) => [h.name, h.shares, h.kind]);
    expect(holders).toEqual([
      ['Ada', 1_234_567, 'founder'],
      ['Lin; Ltd', 7_175_132, 'investor'],
    ]);
    expect(garbageLines('import', text)).toEqual([]);
  });
});
