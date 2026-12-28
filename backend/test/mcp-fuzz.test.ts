/**
 * Malformed-input hardening for every MCP tool handler (round 48 QA, 2026-12-28).
 *
 * Drives all 41 registered tools through a real MCP client (in-process transport, the same client/server
 * pair the other e2e tests use) with hostile arguments: wrong JSON types for every top-level parameter,
 * null/array/primitive arguments, unknown fields, missing required fields, oversized strings and arrays,
 * `__proto__` / `constructor` / `toString` keys and values, deeply nested objects and arrays, bad dates,
 * control characters, NaN / Infinity. For each call it checks:
 *   - the call resolves to a tool result or a clean protocol refusal (no thrown exception text, no stack
 *     frame, no source file line, no scratch-home path);
 *   - an error leaves the workspace file byte for byte the same (no silent corruption);
 *   - the workspace file, if it exists, is still valid JSON from then on;
 *   - `Object.prototype` is never polluted;
 *   - no unhandled rejection or uncaught exception fires.
 * It also adds targeted hostile payloads for the round-48 tools (export_workspace, import_workspace,
 * equity_grant_planner, starter_scenarios) and the 4 view-only tools (fk_get_state, fk_save_section,
 * fk_save_investor, fk_import_holders).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createFounderKitServer } from '../src/server';
import { Store } from '../src/store';

type ToolInfo = { name: string; inputSchema?: { properties?: Record<string, any>; required?: string[] }; _meta?: { ui?: { visibility?: string[] } } };
type Result = {
  isError?: boolean;
  content?: Array<{ type?: string; text?: string; resource?: { uri?: string; mimeType?: string; text?: string } }>;
  structuredContent?: any;
};

const roots: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-fuzz-'));
  roots.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

async function connect() {
  const home = scratch();
  const store = new Store(home);
  const server = createFounderKitServer({ store, html: async () => '<!doctype html><html></html>' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'mcp-fuzz', version: '0.0.0' });
  await client.connect(clientSide);
  return {
    home,
    store,
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

const fileOf = (home: string): string => path.join(home, 'workspace.json');
const bytesOf = (file: string): string | null => (existsSync(file) ? readFileSync(file, 'utf8') : null);

/** Scratch-home and source-path leaks, stack frames, exception names in a refusal message. */
function dirtyText(text: string, home: string, errorText: boolean): string | null {
  const checks: Array<[RegExp, string]> = [
    [/(^|[\s(])\s+at\s+\S+/, 'stack frame'],
    [/:\d+:\d+/, 'file:line:column'],
    [/node_modules/, 'node_modules path'],
    [/TypeError|ReferenceError|RangeError|SyntaxError|EvalError|URIError/, 'exception class'],
  ];
  // A successful result names the workspace file on purpose ("Workspace file: .../workspace.json"): path
  // checks apply to refusal text only.
  if (errorText) {
    if (home && text.includes(home)) return 'scratch home path';
    if (/\/Users\/|\/home\/|\/var\/folders\/|AppData\\/i.test(text)) return 'absolute path';
    if (/[\\/]backend[\\/]src[\\/]/.test(text)) return 'source path';
    if (/\bworkspace\.json\.corrupt/.test(text)) return 'corrupt backup name';
  }
  for (const [re, what] of checks) if (re.test(text)) return what;
  return null;
}

const WEIRD: Array<[string, unknown]> = [
  ['null', null],
  ['undefined', undefined],
  ['empty array', []],
  ['empty object', {}],
  ['0', 0],
  ['-1', -1],
  ['1e20', 1e20],
  ['-1e20', -1e20],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['true', true],
  ['false', false],
  ['empty string', ''],
  ['string', 'not the right type'],
  ['__proto__', '__proto__'],
  ['constructor', 'constructor'],
  ['toString', 'toString'],
];

/** A minimal call that the tool accepts on a fresh workspace (so replacing one field is the only change). */
const BASE: Record<string, Record<string, unknown>> = {
  founder_dashboard: {},
  runway_simulator: {},
  compare_runway_plans: { a: {}, b: {} },
  runway_table: {},
  hiring_plan: {},
  cap_table_modeler: {},
  compare_term_sheets: {},
  exit_scenarios: { exitPrices: [10_000_000, 50_000_000] },
  investor_returns: { exitPrices: [10_000_000, 50_000_000] },
  round_scenarios: { raise: 2_000_000, preMoneys: [10_000_000, 20_000_000] },
  round_forecast: { rounds: [{ preMoney: 20_000_000, raise: 4_000_000 }] },
  vesting_schedule: {},
  cap_table_diff: {},
  term_sheet_draft: { preMoney: 20_000_000, investment: 4_000_000 },
  cap_table_audit: {},
  safe_scenarios: {},
  saas_metrics_scorecard: {},
  fundraising_pipeline: {},
  upsert_investor: { name: 'Ada Investor' },
  remove_investor: { name: 'Omar Haddad' },
  set_company_profile: {},
  reset_workspace: { mode: 'sample' },
  investor_update: {},
  export_investor_update: {},
  import_financials: {},
  import_subscriptions: { source: 'stripe' },
  import_stripe: {},
  export_ocf: {},
  export_cap_table_csv: {},
  import_cap_table_csv: { csv: 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,h1,Founder A,founder,8000000,,,,,,\n' },
  export_financials_csv: { kind: 'runway' },
  export_summary: {},
  cofounder_split: {
    cofounders: [
      { name: 'A', scores: { role: 5, commitment: 5, idea: 5, capital: 5 } },
      { name: 'B', scores: { role: 4, commitment: 4, idea: 4, capital: 4 } },
    ],
  },
  equity_grant_planner: { grants: [{ name: 'Engineer', pct: 0.5 }] },
  starter_scenarios: {},
  export_workspace: {},
  import_workspace: {
    json: '{"version":1,"company":{"name":"Acme","currency":"USD"},"runway":{"cash":100000},"capTable":{"holders":[{"name":"Founder","shares":9000000}]}}',
    save: false,
  },
  fk_get_state: {},
  fk_save_section: { section: 'company', data: { name: 'Acme' } },
  fk_save_investor: { name: 'Ada Investor' },
  fk_import_holders: { csv: 'name,shares\nFounder A,8000000\n' },
};

describe('MCP tool fuzz matrix (41 tools)', () => {
  it('lists 41 tools: 37 model-facing and 4 view-only, with a base call for each', async () => {
    const c = await connect();
    const { tools } = (await c.client.listTools()) as { tools: ToolInfo[] };
    expect(tools.length).toBe(41);
    const viewOnly = tools.filter((t) => {
      const v = t._meta?.ui?.visibility;
      return Array.isArray(v) && v.includes('app') && !v.includes('model');
    });
    expect(viewOnly.map((t) => t.name).sort()).toEqual(['fk_get_state', 'fk_import_holders', 'fk_save_investor', 'fk_save_section']);
    expect(tools.length - viewOnly.length).toBe(37);
    for (const t of tools) expect(Object.prototype.hasOwnProperty.call(BASE, t.name), `no base args for ${t.name}`).toBe(true);
    await c.close();
  });

  it('answers or cleanly refuses every malformed top-level argument, with no corruption', async () => {
    const problems: string[] = [];
    let calls = 0;
    let refused = 0;
    let answered = 0;
    const c = await connect();
    const { tools } = (await c.client.listTools()) as { tools: ToolInfo[] };
    const home = c.home;
    const file = fileOf(home);

    let unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    const onUncaught = (err: unknown): void => void unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    process.on('uncaughtException', onUncaught);

    const call = async (name: string, args: unknown, label: string): Promise<Result | null> => {
      calls += 1;
      const before = bytesOf(file);
      try {
        const res = (await c.client.request({ method: 'tools/call', params: { name, arguments: args } })) as Result;
        const isErr = res?.isError === true;
        if (isErr) refused += 1;
        else answered += 1;
        const texts = (res?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n');
        const dirty = dirtyText(texts, home, isErr);
        if (dirty) problems.push(`${name} [${label}]: ${isErr ? 'refusal' : 'result'} text has ${dirty}: ${texts.slice(0, 200)}`);
        try {
          JSON.stringify(res);
        } catch (e) {
          problems.push(`${name} [${label}]: result is not JSON-serializable (${String(e).slice(0, 120)})`);
        }
        if (isErr && bytesOf(file) !== before) problems.push(`${name} [${label}]: an error result changed the workspace file`);
        if (before !== null) {
          const now = bytesOf(file);
          if (now === null) problems.push(`${name} [${label}]: the workspace file disappeared`);
          else {
            try {
              const parsed = JSON.parse(now) as { version?: unknown };
              if (parsed.version !== 1) problems.push(`${name} [${label}]: workspace file is no longer a version-1 workspace`);
            } catch {
              problems.push(`${name} [${label}]: workspace file is no longer valid JSON`);
            }
          }
        }
        return res;
      } catch (e) {
        refused += 1;
        const msg = e instanceof Error ? e.message : String(e);
        const dirty = dirtyText(msg, home, true);
        if (dirty) problems.push(`${name} [${label}]: thrown error has ${dirty}: ${msg.slice(0, 200)}`);
        if (bytesOf(file) !== before) problems.push(`${name} [${label}]: a thrown refusal changed the workspace file`);
        return null;
      }
    };

    // Sanity, on a fresh workspace of its own: every base call is accepted (no error).
    {
      const fresh = await connect();
      for (const tool of tools) {
        const res = (await fresh.client.request({ method: 'tools/call', params: { name: tool.name, arguments: BASE[tool.name] } })) as Result;
        if (res.isError) problems.push(`${tool.name} [base]: base arguments were refused: ${(res.content?.[0]?.text ?? '').slice(0, 200)}`);
      }
      await fresh.close();
    }
    try {
      for (const tool of tools) {
        const base = BASE[tool.name];
        const props = Object.keys(tool.inputSchema?.properties ?? {});
        // Every top-level parameter, one at a time, replaced with each hostile value.
        for (const prop of props) {
          for (const [label, value] of WEIRD) {
            const args: Record<string, unknown> = { ...base };
            if (value === undefined) delete args[prop];
            else args[prop] = value;
            await call(tool.name, args, `${prop}=${label}`);
          }
        }
        // Missing parameters: empty object; unknown field; prototype-keyed field.
        await call(tool.name, {}, 'no args');
        await call(tool.name, { ...base, zzz_unknown_field: 'x' }, 'unknown top-level key');
        await call(tool.name, JSON.parse('{"__proto__":{"polluted":true}}'), '__proto__ top-level key');
        // Oversized values: a 100,000-character string and a 2,000-element array for each parameter that takes one.
        for (const prop of props) {
          const schema = tool.inputSchema?.properties?.[prop] ?? {};
          const kinds: string[] = [schema.type, ...(Array.isArray(schema.anyOf) ? schema.anyOf.map((u: any) => u?.type) : [])].filter(Boolean);
          if (kinds.includes('string')) {
            await call(tool.name, { ...base, [prop]: 'x'.repeat(100_000) }, `${prop}=100k string`);
            await call(tool.name, { ...base, [prop]: 'x\u0000\u0001\u001b[31m\ud800' + 'x'.repeat(2000) }, `${prop}=control chars + lone surrogate`);
          }
          if (kinds.includes('array')) {
            await call(tool.name, { ...base, [prop]: new Array(2000).fill({}) }, `${prop}=2000 objects`);
            await call(tool.name, { ...base, [prop]: [null, 0, 'x', [], {}, [null]] }, `${prop}=mixed array`);
          }
          if (kinds.includes('object')) {
            await call(tool.name, { ...base, [prop]: JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}') }, `${prop}=prototype keys`);
          }
        }
      }
      // Non-object arguments for a sample of every kind of tool.
      for (const name of ['founder_dashboard', 'equity_grant_planner', 'import_workspace', 'starter_scenarios', 'fk_save_section', 'fk_import_holders', 'fk_get_state', 'upsert_investor']) {
        for (const args of [null, [], 'string', 7, true]) await call(name, args, `arguments=${JSON.stringify(args)}`);
      }
    } finally {
      process.off('unhandledRejection', onUnhandled);
      process.off('uncaughtException', onUncaught);
    }
    await c.close();

    expect(unhandled.map(String)).toEqual([]);
    expect(problems).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
    expect(calls).toBeGreaterThan(3500);
    expect(answered).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('refuses unknown top-level fields on model-facing tools and tolerates them on the 4 view-only tools', async () => {
    const c = await connect();
    const { tools } = (await c.client.listTools()) as { tools: ToolInfo[] };
    for (const t of tools) {
      const viewOnly = Array.isArray(t._meta?.ui?.visibility) && !t._meta!.ui!.visibility!.includes('model');
      const res = (await c.client.request({ method: 'tools/call', params: { name: t.name, arguments: { ...BASE[t.name], zzz_unknown: 1 } } })) as Result;
      if (viewOnly) {
        // Lenient by design (schemas.ts): the view is our own code; an unknown key is ignored.
        expect(res.isError, `${t.name} view-only unknown key`).not.toBe(true);
      } else {
        expect(res.isError, `${t.name} unknown key must be refused`).toBe(true);
        expect(res.content?.[0]?.text ?? '', `${t.name} unknown key message`).toContain('Unknown field');
      }
    }
    await c.close();
  });
});

/** Full nested arguments for tools whose parameters are arrays of rows or nested objects. */
const here = path.dirname(fileURLToPath(import.meta.url));
const ocfDir = path.join(here, '..', '..', 'code', 'test', 'fixtures', 'ocf', 'founderkit', 'seed-to-a');
const ocfSeedToA = {
  files: ['Manifest.ocf.json', 'Stakeholders.ocf.json', 'StockClasses.ocf.json', 'StockPlans.ocf.json', 'Transactions.ocf.json'].map((name) => ({
    name,
    text: readFileSync(path.join(ocfDir, name), 'utf8'),
  })),
};

const NESTED: Record<string, Record<string, unknown> | Array<Record<string, unknown>>> = {
  cap_table_modeler: {
    holders: [
      {
        id: 'h1',
        name: 'Ada Founder',
        kind: 'founder',
        shares: 9_000_000,
        preferred: { invested: 1_000_000, series: 'Seed', multiple: 1, participating: false, participationCap: 2, seniority: 0 },
        proRataPct: 10,
      },
    ],
    optionsGranted: 100_000,
    optionPoolAvailable: 50_000,
    safes: [{ id: 's1', investor: 'Seed Fund', amount: 500_000, kind: 'post-money', cap: 10_000_000, discountPct: 20, proRataPct: 5 }],
    notes: [
      {
        id: 'n1',
        investor: 'Note Holder',
        principal: 250_000,
        interestRatePct: 8,
        compounding: 'annual',
        issueDate: '2026-01-01',
        maturityDate: '2028-01-01',
        cap: 12_000_000,
        discountPct: 15,
        proRataPct: 5,
        antiDilution: 'broad-based',
        mfn: true,
      },
    ],
    secondaries: [{ id: 'sec1', seller: 'h1', shares: 100_000, pricePerShare: 2, buyer: { name: 'Buyer', kind: 'investor' } }],
    optionGrants: [
      {
        id: 'g1',
        holder: 'Employee',
        shares: 100_000,
        strikePrice: 0.5,
        exercised: 10_000,
        kind: 'employee',
        afterRound: false,
        grantDate: '2026-01-01',
        totalMonths: 48,
        cliffMonths: 12,
      },
    ],
    round: {
      name: 'Seed',
      investor: 'Lead',
      preMoney: 20_000_000,
      investment: 4_000_000,
      targetPoolPct: 10,
      liquidation: { multiple: 1, participating: false, participationCap: 2, seniority: 0 },
      payToPlay: { participating: ['h1'], appliesTo: ['Seed'], convertTo: { name: 'Shadow', multiple: 0.5, participating: false, participationCap: 1, seniority: 0 } },
      closeDate: '2026-06-01',
      proRataPct: 20,
    },
    laterRounds: [
      {
        name: 'Series A',
        investor: 'Later Lead',
        preMoney: 40_000_000,
        investment: 10_000_000,
        targetPoolPct: 10,
        liquidation: { multiple: 1, participating: false, participationCap: 2, seniority: 1 },
        proRataPct: 10,
      },
    ],
    save: false,
    exitValue: 30_000_000,
    dissolution: false,
    exitDate: '2027-06-01',
  },
  compare_term_sheets: {
    offers: [
      {
        name: 'Fund A',
        preMoney: 20_000_000,
        investment: 4_000_000,
        targetPoolPct: 10,
        liquidation: { multiple: 1, participating: false, participationCap: 2, seniority: 0 },
        payToPlay: { participating: ['h1'], appliesTo: ['Seed'], convertTo: { name: 'Shadow', multiple: 0.5, participating: false, participationCap: 1, seniority: 0 } },
      },
      { name: 'Fund B', preMoney: 24_000_000, investment: 4_000_000, liquidation: { multiple: 1, participating: true, participationCap: 2, seniority: 0 } },
    ],
    exits: [10_000_000, 50_000_000],
    focus: 'Fund A',
    matchAt: 25_000_000,
    holders: [{ id: 'h1', name: 'Ada Founder', kind: 'founder', shares: 9_000_000, preferred: { invested: 1_000_000, series: 'Seed', multiple: 1, participating: false, participationCap: 2, seniority: 0 }, proRataPct: 10 }],
    optionsGranted: 100_000,
    optionPoolAvailable: 50_000,
    optionGrants: [{ id: 'g1', holder: 'Employee', shares: 100_000, strikePrice: 0.5, exercised: 10_000, kind: 'employee', afterRound: false, grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
    safes: [{ id: 's1', investor: 'Seed Fund', amount: 500_000, kind: 'post-money', cap: 10_000_000, discountPct: 20, proRataPct: 5 }],
    notes: [
      {
        id: 'n1',
        investor: 'Note Holder',
        principal: 250_000,
        interestRatePct: 8,
        compounding: 'annual',
        issueDate: '2026-01-01',
        maturityDate: '2028-01-01',
        cap: 12_000_000,
        discountPct: 15,
        proRataPct: 5,
        antiDilution: 'broad-based',
        mfn: true,
      },
    ],
    afterLaterRounds: false,
    save: false,
  },
  cap_table_diff: {
    holders: [{ id: 'h1', name: 'Ada Founder', kind: 'founder', shares: 9_000_000 }],
    optionsGranted: 100_000,
    optionPoolAvailable: 50_000,
    safes: [{ id: 's1', investor: 'Seed Fund', amount: 500_000, kind: 'post-money', cap: 10_000_000, discountPct: 20, proRataPct: 5 }],
    notes: [{ id: 'n1', investor: 'Note Holder', principal: 250_000, interestRatePct: 8, compounding: 'simple', issueDate: '2026-01-01', maturityDate: '2028-01-01', cap: 12_000_000, discountPct: 15, proRataPct: 5, antiDilution: 'full-ratchet', mfn: false }],
    secondaries: [{ id: 'sec1', seller: 'h1', shares: 100_000, pricePerShare: 2, atRoundPrice: false, buyer: { name: 'Buyer', kind: 'investor' } }],
    optionGrants: [{ id: 'g1', holder: 'Employee', shares: 100_000, strikePrice: 0.5, exercised: 10_000, kind: 'employee', afterRound: false, grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
    round: { name: 'Seed', investor: 'Lead', preMoney: 20_000_000, investment: 4_000_000, targetPoolPct: 10, liquidation: { multiple: 1, participating: false }, closeDate: '2026-06-01', proRataPct: 20 },
    laterRounds: [{ name: 'Series A', preMoney: 40_000_000, investment: 10_000_000, targetPoolPct: 10 }],
    exitValue: 30_000_000,
    dissolution: false,
    exitDate: '2027-06-01',
  },
  term_sheet_draft: {
    preMoney: 20_000_000,
    investment: 4_000_000,
    poolTopUp: { shares: 200_000 },
    liquidation: { multiple: 1, participating: false, participationCap: 2, seniority: 0 },
    antiDilution: 'broad-based',
    boardSeats: { total: 5, investor: 2, founder: 2, independent: 1 },
    proRataPct: 20,
    payToPlay: { participating: ['h1'], appliesTo: ['Seed'], convertTo: 'common' },
    investor: 'Lead',
    roundName: 'Seed',
    closeDate: '2026-06-01',
  },
  cofounder_split: {
    cofounders: [
      { name: 'Ada', title: 'CEO', scores: { role: 8, commitment: 9, idea: 7, capital: 5 } },
      { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 9, idea: 8, capital: 4 } },
    ],
    factorWeights: { role: 25, commitment: 25, idea: 25, capital: 25 },
    vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
  },
  equity_grant_planner: {
    grants: [
      { name: 'CTO', shares: 100_000, strikePrice: 0.5, grantDate: '2026-02-01', totalMonths: 48, cliffMonths: 12, kind: 'employee', afterRound: false },
      { name: 'Designer', pct: 0.25 },
    ],
    vesting: { grantDate: '2026-01-15', totalMonths: 48, cliffMonths: 12 },
    strikePrice: 1,
    asOf: '2026-06-01',
  },
  round_forecast: { rounds: [{ preMoney: 20_000_000, raise: 4_000_000, poolPct: 10, investor: 'Lead' }] },
  hiring_plan: { hires: [{ role: 'Engineer', salary: 180_000, start: 2 }, { role: 'Designer', salary: 150_000, start: '2027-04' }], months: 12, raise: { amount: 2_000_000, month: 6 } },
  round_scenarios: { raise: 4_000_000, preMoneys: [16_000_000, 24_000_000], poolPct: 10, investor: 'Lead' },
  safe_scenarios: { type: 'safe post-money', amount: 500_000, cap: 8_000_000, discountPct: 20, issueDate: '2026-01-01', preMoneys: [12_000_000, 20_000_000], investment: 4_000_000, closeDate: '2026-06-01' },
  vesting_schedule: { grant: 'g1', asOf: '2026-06-01' },
  saas_metrics_scorecard: { mrr: 40_000, newMrr: 5_000, expansionMrr: 1_000, churnedMrr: 1_500, contractionMrr: 300, customers: 80, newCustomers: 8, salesMarketingSpend: 30_000, grossMarginPct: 80, netBurn: 90_000, save: false },
  investor_update: {
    period: 'December 2026',
    highlights: ['Shipped'],
    lowlights: ['Slow'],
    asks: ['Intros'],
    goals: ['Hire'],
    follow_up: [{ kind: 'goal', number: 1, status: 'done', note: 'Done' }],
    signoff: 'Maya',
    record: false,
  },
  import_financials: { files: [{ name: 'p-and-l.csv', text: 'Month,Revenue\n2026-01,1000\n' }], month: '2026-01', decimal: '.', save: false },
  fk_save_section: {
    section: 'capTable',
    data: {
      holders: [{ id: 'h1', name: 'Ada', kind: 'founder', shares: 9_000_000, proRataPct: 10 }],
      safes: [{ id: 's1', investor: 'Fund', amount: 500_000, cap: 10_000_000, discountPct: 20, proRataPct: 5 }],
      optionGrants: [{ id: 'g1', holder: 'Emp', shares: 100_000, strikePrice: 0.5, grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
    },
    rows: [{ op: 'insert', list: 'holders', row: { id: 'h2', name: 'Ben', shares: 1_000_000 } }],
    base: { holders: null, safes: null },
    view: 'captable',
    expectedRevision: undefined,
    delta: false,
  },
  fk_save_investor: { id: 'inv-1', name: 'Priya Raman', firm: 'Northwind', stage: 'meeting', checkSize: 1_000_000, lastContact: '2026-12-01', nextStep: 'Call', nextStepBy: '2026-12-20', notes: 'Note', intro: 'Tom', delta: false },
  fk_import_holders: [
    { csv: 'name,shares,role\nFounder A,8000000,founder\n', mode: 'replace', delta: false },
    {
      capTableCsv: 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,h1,Founder A,founder,8000000,,,,,,\n',
      mode: 'replace',
      delta: false,
    },
    { ocf: ocfSeedToA, mode: 'replace', delta: false },
  ],
  import_workspace: {
    json: '{"version":1,"company":{"name":"Acme","currency":"USD"},"runway":{"cash":100000,"hires":[{"month":1,"title":"Eng","monthlyCost":10000}]},"capTable":{"holders":[{"id":"h1","name":"Ada","kind":"founder","shares":9000000}],"safes":[{"investor":"Fund","amount":500000}],"notes":[{"investor":"N","principal":250000}],"optionGrants":[{"holder":"E","shares":100000,"strikePrice":0.5}],"round":{"preMoney":20000000,"investment":4000000}},"metrics":{"mrr":10000},"pipeline":{"target":2000000,"investors":[{"id":"inv-1","name":"Priya","stage":"meeting"}]},"updates":{"draft":{"highlights":["hi"]},"sent":[]}}',
    save: false,
  },
};

type Leaf = { path: Array<string | number>; schema: any };

/** Every leaf and every object/array node of a JSON schema, with a path into an arguments object. */
function schemaNodes(schema: any, path: Array<string | number>, out: Leaf[], depth = 0): void {
  if (!schema || typeof schema !== 'object' || depth > 6) return;
  if (Array.isArray(schema.anyOf)) {
    for (const branch of schema.anyOf) schemaNodes(branch, path, out, depth);
    return;
  }
  if (schema.type === 'object' && schema.properties) {
    if (path.length > 0) out.push({ path, schema });
    for (const [k, v] of Object.entries(schema.properties)) schemaNodes(v as any, [...path, k], out, depth + 1);
    return;
  }
  if (schema.type === 'array' && schema.items) {
    if (path.length > 0) out.push({ path, schema });
    schemaNodes(schema.items, [...path, 0], out, depth + 1);
    return;
  }
  if (path.length > 0) out.push({ path, schema });
}

function setAt(root: any, path: Array<string | number>, value: unknown): void {
  let cur = root;
  for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]];
  cur[path[path.length - 1]] = value;
}

function getAt(root: any, path: Array<string | number>): unknown {
  let cur = root;
  for (const k of path) cur = cur[k];
  return cur;
}

function hasPath(root: any, path: Array<string | number>): boolean {
  let cur = root;
  for (const k of path) {
    if (cur === null || typeof cur !== 'object' || !(k in cur)) return false;
    cur = cur[k];
  }
  return true;
}

/** Hostile replacements chosen for the schema node's JSON type. */
function hostileFor(schema: any): Array<[string, unknown]> {
  if (schema.enum) return [['null', null], ['not-in-enum', '__proto__'], ['constructor', 'constructor'], ['number', 1], ['object', {}], ['empty', '']];
  switch (schema.type) {
    case 'string':
      return [
        ['null', null],
        ['number', 12345],
        ['object', {}],
        ['array', ['x']],
        ['empty', ''],
        ['bad date', '2026-02-30'],
        ['not a date', '9999-99-99'],
        ['control chars', 'a\u0000b\u001b[31m\ud800'],
        ['proto key', '__proto__'],
        ['huge digits', '9'.repeat(400)],
      ];
    case 'integer':
    case 'number':
      return [['null', null], ['string', '123'], ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity], ['1e300', 1e300], ['-1e300', -1e300], ['object', {}], ['array', []], ['true', true]];
    case 'boolean':
      return [['null', null], ['string', 'true'], ['number', 1], ['object', {}], ['array', []]];
    case 'object':
      return [['null', null], ['string', 'x'], ['number', 3], ['array', []], ['prototype', JSON.parse('{"__proto__":{"polluted":true}}')]];
    case 'array':
      return [['null', null], ['string', 'x'], ['object', {}], ['number', 1], ['nested rows', [null, 0, 'x', [], {}, [null]]]];
    default:
      return [['null', null], ['string', 'x'], ['number', 1]];
  }
}

describe('MCP tool fuzz: nested row and object paths', () => {
  it('answers or cleanly refuses malformed values at every nested path of the row and object tools', async () => {
    const problems: string[] = [];
    let calls = 0;
    let unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const c = await connect();
    const { tools } = (await c.client.listTools()) as { tools: ToolInfo[] };
    const home = c.home;
    const file = fileOf(home);
    try {
      for (const tool of tools) {
        const entry = NESTED[tool.name];
        if (!entry) continue;
        const bases = Array.isArray(entry) ? entry : [entry];
        const nodes: Leaf[] = [];
        schemaNodes(tool.inputSchema, [], nodes);
        for (const base of bases) {
        const ok = (await c.client.callTool({ name: tool.name, arguments: base })) as Result;
        if (ok.isError) problems.push(`${tool.name} [nested base] refused: ${(ok.content?.[0]?.text ?? '').slice(0, 200)}`);
        for (const node of nodes) {
          if (!hasPath(base, node.path)) continue;
          for (const [label, value] of hostileFor(node.schema)) {
            const args = structuredClone(base);
            setAt(args, node.path, value);
            if (getAt(args, node.path) !== value && !(typeof value === 'number' && Number.isNaN(value))) continue; // path vanished
            calls += 1;
            const before = bytesOf(file);
            try {
              const res = (await c.client.request({ method: 'tools/call', params: { name: tool.name, arguments: args } })) as Result;
              const isErr = res?.isError === true;
              const texts = (res?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n');
              const dirty = dirtyText(texts, home, isErr);
              if (dirty) problems.push(`${tool.name} [${node.path.join('.')}=${label}]: ${isErr ? 'refusal' : 'result'} text has ${dirty}: ${texts.slice(0, 180)}`);
              try {
                JSON.stringify(res);
              } catch (e) {
                problems.push(`${tool.name} [${node.path.join('.')}=${label}]: result is not JSON-serializable (${String(e).slice(0, 100)})`);
              }
              if (isErr && bytesOf(file) !== before) problems.push(`${tool.name} [${node.path.join('.')}=${label}]: an error result changed the workspace file`);
              const now = bytesOf(file);
              if (now !== null) {
                try {
                  JSON.parse(now);
                } catch {
                  problems.push(`${tool.name} [${node.path.join('.')}=${label}]: workspace file is no longer valid JSON`);
                }
              }
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              const dirty = dirtyText(msg, home, true);
              if (dirty) problems.push(`${tool.name} [${node.path.join('.')}=${label}]: thrown error has ${dirty}: ${msg.slice(0, 180)}`);
            }
          }
        }
        }
      }
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    await c.close();
    expect(unhandled.map(String)).toEqual([]);
    expect(problems).toEqual([]);
    expect(calls).toBeGreaterThan(1500);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

/** Non-finite numbers, functions or symbols hiding in a result's structured content. */
function badValues(value: unknown, where = '$', seen = new Set<unknown>()): string[] {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [`${where}: ${String(value)}`];
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return [`${where}: a ${typeof value}`];
  if (value === null || typeof value !== 'object') return [];
  if (seen.has(value)) return [`${where}: circular reference`];
  seen.add(value);
  const out: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && i < 5000; i++) out.push(...badValues(value[i], `${where}[${i}]`, seen));
  } else {
    for (const k of Object.keys(value)) out.push(...badValues((value as Record<string, unknown>)[k], `${where}.${k}`, seen));
  }
  return out;
}

/** Garbage tokens that must never appear in a tool's text for the founder (same list as extremes.e2e.test.ts). */
const GARBAGE_TOKENS = /\bNaN\b|\bInfinity\b|\bundefined\b|\[object |-0%|-\$0\b/;
/** The same, minus the words a refusal uses on purpose ("expected number, received NaN" / "received undefined"). */
const GARBAGE_IN_REFUSAL = /\[object |-0%|-\$0\b/;

async function withClient<T>(fn: (c: Awaited<ReturnType<typeof connect>>) => Promise<T>): Promise<T> {
  const c = await connect();
  try {
    return await fn(c);
  } finally {
    await c.close();
  }
}

async function rawCall(client: Client, name: string, args: unknown): Promise<{ res: Result | null; thrown: string | null }> {
  try {
    const res = (await client.request({ method: 'tools/call', params: { name, arguments: args } })) as Result;
    return { res, thrown: null };
  } catch (e) {
    return { res: null, thrown: e instanceof Error ? e.message : String(e) };
  }
}

const textOf = (res: Result | null): string =>
  (res?.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('\n');

describe('round-48 tools and the 4 view-only tools: hostile payloads', () => {
  it('a refused remove_investor removes nothing, creates nothing and writes nothing', async () => {
    await withClient(async (c) => {
      const file = fileOf(c.home);
      expect(existsSync(file)).toBe(false);
      const { res } = await rawCall(c.client, 'remove_investor', { name: 'Nobody At All' });
      expect(res?.isError).toBe(true);
      expect(textOf(res)).toContain('No investor matched. Nothing was removed.');
      // The refusal promised nothing changed: no workspace file may be created and no backup written.
      expect(existsSync(file)).toBe(false);
      // Same on a workspace that is already saved: an unmatched removal leaves the bytes (and the timestamp) alone.
      const saved = await rawCall(c.client, 'set_company_profile', { name: 'Acme' });
      expect(saved.res?.isError).toBeFalsy();
      expect(existsSync(file)).toBe(true);
      const before = readFileSync(file, 'utf8');
      const miss = await rawCall(c.client, 'remove_investor', { id: 'no-such-investor' });
      expect(miss.res?.isError).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe(before);
    });
  });

  it('import_workspace never throws on hostile text and keeps the saved workspace valid', async () => {
    await withClient(async (c) => {
      const file = fileOf(c.home);
      const deepArray = '['.repeat(50_000) + ']'.repeat(50_000);
      const deepObject = '{"company":'.repeat(20_000) + '{}' + '}'.repeat(20_000);
      const huge = 'x'.repeat(5_000_001);
      const big = JSON.stringify({
        version: 1,
        company: { name: 'Big', currency: 'USD' },
        capTable: { holders: Array.from({ length: 300 }, (_, i) => ({ name: `H${i}`, shares: 1000 })) },
      });
      // A tool with no fields says so, rather than "Valid fields: ." (export_workspace takes no arguments).
      const unknown = await rawCall(c.client, 'export_workspace', { anything: 'x' });
      expect(unknown.res?.isError).toBe(true);
      expect(textOf(unknown.res)).toBe('Input validation error: Invalid arguments for tool export_workspace: Unknown field anything. This tool takes no fields.');

      const payloads: Array<[string, string, boolean]> = [
        ['empty', '', false],
        ['whitespace', ' \n\t ', true],
        ['null', 'null', false],
        ['array', '[1,2,3]', false],
        ['number', '42', false],
        ['string', '"x"', false],
        ['bad json', '{', true],
        ['trailing comma', '{"company":{},}', false],
        ['deep array', deepArray, true],
        ['deep object', deepObject, true],
        ['huge', huge, false],
        ['version 2', '{"version":2,"company":{}}', true],
        ['version string', '{"version":"1","company":{}}', true],
        ['version null', '{"version":null,"company":{}}', true],
        ['no sections', '{"foo":1}', false],
        ['company null', '{"company":null}', false],
        ['company array', '{"company":[]}', false],
        ['company string', '{"company":"Acme"}', false],
        ['section nulls', '{"company":null,"runway":null,"capTable":null,"metrics":null}', false],
        ['sections wrong types', '{"company":{},"runway":"x","capTable":0,"metrics":[],"pipeline":true,"updates":null}', true],
        ['proto top level', '{"__proto__":{"polluted":true},"company":{"name":"Proto"},"runway":{"cash":5}}', true],
        ['proto in section', '{"company":{"name":"P","__proto__":{"isSample":true}},"capTable":{"holders":[{"name":"A","shares":1,"__proto__":{"polluted":true}},{"__proto__":{"name":"B","shares":2}}]}}', true],
        ['constructor key', '{"company":{"name":"C","constructor":{"prototype":{"polluted":true}}},"runway":{"cash":1}}', true],
        ['isSample string', '{"isSample":"true","company":{"name":"S"}}', false],
        ['huge numbers', '{"company":{"name":"N"},"runway":{"cash":1e999,"monthlyRevenue":-1e999,"hires":[{"month":1e999,"monthlyCost":-1e999}]},"capTable":{"holders":[{"name":"A","shares":1e999}],"safes":[{"investor":"F","amount":1e999}],"notes":[{"investor":"N","principal":1e999}]},"metrics":{"mrr":1e999,"customers":1e999},"pipeline":{"target":1e999}}', true],
        ['bad rows', JSON.stringify({ version: 1, company: { name: 'Bad' }, capTable: { holders: [null, 1, 'x', [], { name: 7 }, { name: 'Ok', shares: 'many' }], safes: [{}, { investor: 5 }], notes: [{ investor: 'N' }], optionGrants: [{ holder: 'H' }] }, runway: { hires: [{}, { month: 0, monthlyCost: -5 }], raises: 'x' }, pipeline: { investors: [null, {}, { name: 'I' }] }, updates: { sent: [{}, { date: 'bad' }, { date: '2026-11-01', figures: null }] } }), true],
        ['control chars', JSON.stringify({ version: 1, company: { name: 'A\u0000B\u001b[31m\ud800', currency: 'US\u0000D' } }), true],
        ['unicode names', JSON.stringify({ version: 1, company: { name: '株式会社 🚀\u202e', currency: 'USD' }, capTable: { holders: [{ name: '张三', shares: 5 }] } }), true],
        ['rows not arrays', '{"company":{"name":"R"},"capTable":{"holders":"x","safes":{},"notes":3,"optionGrants":false},"runway":{"hires":"x"}}', true],
        ['extra keys', '{"company":{"name":"Extra","eula":"x"},"runway":{"cash":10,"hack":true},"capTable":{"holders":[{"name":"A","shares":1,"zzz":2}]},"extraTop":{"a":1}}', true],
        ['300 holders', big, true],
      ];
      const problems: string[] = [];
      for (const [label, json, save] of payloads) {
        for (const s of [false, true]) {
          const before = bytesOf(file);
          const { res, thrown } = await rawCall(c.client, 'import_workspace', { json, save: s });
          if (thrown) {
            problems.push(`${label} save=${s}: thrown ${thrown.slice(0, 200)}`);
            continue;
          }
          const isErr = res?.isError === true;
          const text = textOf(res);
          const dirty = dirtyText(text, c.home, isErr);
          if (dirty) problems.push(`${label} save=${s}: ${isErr ? 'refusal' : 'result'} text has ${dirty}: ${text.slice(0, 200)}`);
          if ((isErr ? GARBAGE_IN_REFUSAL : GARBAGE_TOKENS).test(text)) problems.push(`${label} save=${s}: garbage token in text: ${text.slice(0, 200)}`);
          const bad = badValues(res?.structuredContent);
          if (bad.length) problems.push(`${label} save=${s}: non-finite values in structuredContent: ${bad.slice(0, 4).join('; ')}`);
          if (isErr && bytesOf(file) !== before) problems.push(`${label} save=${s}: a refused import changed the workspace file`);
          const now = bytesOf(file);
          if (now !== null) {
            try {
              const parsed = JSON.parse(now) as { version?: unknown; company?: { name?: unknown } };
              if (parsed.version !== 1) problems.push(`${label} save=${s}: saved workspace version is ${JSON.stringify(parsed.version)}`);
              if (JSON.stringify(parsed).includes('polluted')) problems.push(`${label} save=${s}: pollution key reached the saved workspace`);
            } catch {
              problems.push(`${label} save=${s}: saved workspace file is not valid JSON`);
            }
          }
          if (!isErr && s && label === 'control chars') {
            // Saved: every later tool still answers cleanly on the odd names.
            for (const name of ['founder_dashboard', 'export_workspace', 'equity_grant_planner', 'starter_scenarios', 'fk_get_state', 'cap_table_audit', 'cap_table_modeler', 'export_summary', 'export_ocf']) {
              const args = name === 'equity_grant_planner' ? { grants: [{ name: 'X', pct: 1 }] } : {};
              const after = await rawCall(c.client, name, args);
              if (after.thrown) problems.push(`after import (${label}): ${name} threw ${after.thrown.slice(0, 160)}`);
              const t = textOf(after.res);
              const d = dirtyText(t, c.home, after.res?.isError === true);
              if (d) problems.push(`after import (${label}): ${name} text has ${d}: ${t.slice(0, 160)}`);
              const b = badValues(after.res?.structuredContent);
              if (b.length) problems.push(`after import (${label}): ${name} has non-finite values: ${b.slice(0, 3).join('; ')}`);
            }
          }
        }
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(problems).toEqual([]);
    });
  });

  it('import_workspace accepts a file whose sections are valid, previews it, and round-trips through export_workspace', async () => {
    await withClient(async (c) => {
      const file = fileOf(c.home);
      const doc = {
        version: 1,
        company: { name: 'Robust Co', currency: 'USD', stage: 'seed' },
        runway: { cash: 250_000, monthlyPayroll: 20_000, hires: [{ month: 2, title: 'Eng', monthlyCost: 8_000 }] },
        capTable: { holders: [{ name: 'Ada', kind: 'founder', shares: 8_000_000 }, { name: 'Ben', kind: 'founder', shares: 2_000_000 }], optionPoolAvailable: 100_000 },
        metrics: { mrr: 12_000 },
        pipeline: { target: 1_000_000, roundName: 'Seed', investors: [{ name: 'Priya', stage: 'meeting' }] },
      };
      const preview = await rawCall(c.client, 'import_workspace', { json: JSON.stringify(doc), save: false });
      expect(preview.res?.isError).toBeFalsy();
      expect(textOf(preview.res)).toContain('Preview, nothing saved yet.');
      expect(existsSync(file)).toBe(false);
      const saved = await rawCall(c.client, 'import_workspace', { json: JSON.stringify(doc), save: true });
      expect(saved.res?.isError).toBeFalsy();
      expect(saved.res?.structuredContent?.workspaceImport?.preview).toBe(false);
      expect(existsSync(file)).toBe(true);
      // Export then re-import into a fresh workspace gives the same counts and content sections.
      const exported = await rawCall(c.client, 'export_workspace', {});
      expect(exported.res?.isError).toBeFalsy();
      const attached = (exported.res?.content ?? []).find((x) => x.type === 'resource');
      expect(attached?.resource?.mimeType).toBe('application/json');
      const text = attached?.resource?.text ?? '';
      expect(JSON.parse(text).company.name).toBe('Robust Co');
      await withClient(async (other) => {
        const back = await rawCall(other.client, 'import_workspace', { json: text, save: true });
        expect(back.res?.isError).toBeFalsy();
        const ws = (await rawCall(other.client, 'fk_get_state', {})).res?.structuredContent?.workspace;
        expect(ws.company.name).toBe('Robust Co');
        expect(ws.capTable.holders.length).toBe(2);
        expect(ws.runway.cash).toBe(250_000);
        expect(ws.pipeline.investors[0].name).toBe('Priya');
      });
    });
  });

  it('equity_grant_planner answers or refuses hostile grant plans with finite numbers and clean text', async () => {
    await withClient(async (c) => {
      const problems: string[] = [];
      const plans: Array<[string, Record<string, unknown>]> = [
        ['50 grants', { grants: Array.from({ length: 50 }, (_, i) => ({ name: `Hire ${i}`, shares: 1000 })) }],
        ['51 grants', { grants: Array.from({ length: 51 }, (_, i) => ({ name: `Hire ${i}`, shares: 1000 })) }],
        ['empty grants', { grants: [] }],
        ['both shares and pct', { grants: [{ name: 'A', shares: 10, pct: 1 }] }],
        ['neither', { grants: [{ name: 'A' }] }],
        ['pct tiny', { grants: [{ name: 'A', pct: 1e-300 }] }],
        ['pct 100', { grants: [{ name: 'A', pct: 100 }] }],
        ['pct over 100', { grants: [{ name: 'A', pct: 100.000001 }] }],
        ['shares max', { grants: [{ name: 'A', shares: 1e13 }] }],
        ['shares over max', { grants: [{ name: 'A', shares: 1e13 + 1 }] }],
        ['shares fraction', { grants: [{ name: 'A', shares: 1.5 }] }],
        ['shares negative', { grants: [{ name: 'A', shares: -1 }] }],
        ['shares zero', { grants: [{ name: 'A', shares: 0 }] }],
        ['strike huge', { grants: [{ name: 'A', shares: 1000 }], strikePrice: 1e12 }],
        ['vesting zero', { grants: [{ name: 'A', shares: 1000, totalMonths: 0, cliffMonths: 0 }] }],
        ['cliff without total', { grants: [{ name: 'A', shares: 1000, cliffMonths: 1, totalMonths: 0 }] }],
        ['cliff over total', { grants: [{ name: 'A', shares: 1000, totalMonths: 12, cliffMonths: 24 }] }],
        ['months 600', { grants: [{ name: 'A', shares: 1000, totalMonths: 600, cliffMonths: 600 }] }],
        ['months 601', { grants: [{ name: 'A', shares: 1000, totalMonths: 601 }] }],
        ['bad dates', { grants: [{ name: 'A', shares: 1000, grantDate: '2026-02-30' }], asOf: '1970-01-01' }],
        ['asOf 2100', { grants: [{ name: 'A', shares: 1000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }], asOf: '2100-12-31' }],
        ['asOf before grant', { grants: [{ name: 'A', shares: 1000, grantDate: '2026-06-01', totalMonths: 48, cliffMonths: 12 }], asOf: '2020-01-01' }],
        ['afterRound', { grants: [{ name: 'A', shares: 1000, afterRound: true }] }],
        ['afterRound max', { grants: [{ name: 'A', shares: 1e13, afterRound: true }] }],
        ['unicode names', { grants: [{ name: 'エンジニア 🚀\u202e\u0000', shares: 1000 }, { name: 'x'.repeat(80), pct: 0.0001 }] }],
        ['name too long', { grants: [{ name: 'x'.repeat(81), shares: 1000 }] }],
        ['empty name', { grants: [{ name: '', shares: 1000 }] }],
        ['grants null', { grants: null }],
        ['grants string', { grants: 'x' }],
        ['grant null', { grants: [null] }],
        ['vesting null', { grants: [{ name: 'A', shares: 1000 }], vesting: null }],
        ['vesting cliff over', { grants: [{ name: 'A', shares: 1000 }], vesting: { totalMonths: 12, cliffMonths: 24 } }],
        ['vesting cliff no total', { grants: [{ name: 'A', shares: 1000 }], vesting: { totalMonths: 0, cliffMonths: 12 } }],
        ['unknown field', { grants: [{ name: 'A', shares: 1000 }], save: true }],
        ['asOf garbage', { grants: [{ name: 'A', shares: 1000 }], asOf: '2026-13-45' }],
      ];
      for (const [label, args] of plans) {
        const { res, thrown } = await rawCall(c.client, 'equity_grant_planner', args);
        if (thrown) {
          problems.push(`${label}: thrown ${thrown.slice(0, 200)}`);
          continue;
        }
        const text = textOf(res);
        const dirty = dirtyText(text, c.home, res?.isError === true);
        if (dirty) problems.push(`${label}: text has ${dirty}: ${text.slice(0, 200)}`);
        if ((res?.isError === true ? GARBAGE_IN_REFUSAL : GARBAGE_TOKENS).test(text)) problems.push(`${label}: garbage token in text: ${text.slice(0, 200)}`);
        const bad = badValues(res?.structuredContent);
        if (bad.length) problems.push(`${label}: non-finite values: ${bad.slice(0, 4).join('; ')}`);
        try {
          JSON.stringify(res);
        } catch (e) {
          problems.push(`${label}: result not JSON-serializable: ${String(e).slice(0, 100)}`);
        }
      }
      expect(problems).toEqual([]);
    });
  });

  it('starter_scenarios handles every odd id cleanly and never loads a scenario for an unknown or hostile id', async () => {
    await withClient(async (c) => {
      const problems: string[] = [];
      const ids = ['seed-round', 'safe-conversion', 'two-round-path', 'hire-two-engineers', 'bridge-raise', 'saas-scorecard'];
      for (const id of ids) {
        const { res, thrown } = await rawCall(c.client, 'starter_scenarios', { id });
        if (thrown) problems.push(`${id}: thrown ${thrown.slice(0, 160)}`);
        if (res?.isError) problems.push(`${id}: refused: ${textOf(res).slice(0, 160)}`);
        if (res?.structuredContent?.draft !== true) problems.push(`${id}: no draft flag`);
      }
      const list = await rawCall(c.client, 'starter_scenarios', {});
      if (list.res?.isError) problems.push('list refused');
      const hostile = [
        '',
        ' ',
        '\t\n',
        'SEED-ROUND',
        ' seed-round',
        'seed-round ',
        'seed-round\n',
        'seed-round\u0000',
        'seed-round\u202e',
        '\u200bseed-round',
        'toString',
        '__proto__',
        'constructor',
        'hasOwnProperty',
        'x'.repeat(60),
        'x'.repeat(61),
        'seed-round; drop table',
        '<script>alert(1)</script>',
        'seed\u2011round',
      ];
      for (const id of hostile) {
        const { res, thrown } = await rawCall(c.client, 'starter_scenarios', { id });
        if (thrown) {
          problems.push(`id=${JSON.stringify(id)}: thrown ${thrown.slice(0, 160)}`);
          continue;
        }
        const validLength = typeof id === 'string' && id.length >= 1 && id.length <= 60 && id.trim() !== '';
        if (!validLength) {
          if (res?.isError !== true) problems.push(`id=${JSON.stringify(id)}: expected a schema refusal`);
        } else if (res?.isError !== true) {
          // Matching trims and lowercases by design (code/src/starter-scenarios.ts, "trimmed, case-insensitive").
          const normalized = id.trim().toLowerCase();
          if (!ids.includes(normalized)) problems.push(`id=${JSON.stringify(id)}: expected an unknown-id refusal`);
        }
        const text = textOf(res);
        const dirty = dirtyText(text, c.home, res?.isError === true);
        if (dirty) problems.push(`id=${JSON.stringify(id)}: text has ${dirty}: ${text.slice(0, 180)}`);
        if ((res?.isError === true ? GARBAGE_IN_REFUSAL : GARBAGE_TOKENS).test(text)) problems.push(`id=${JSON.stringify(id)}: garbage token: ${text.slice(0, 180)}`);
      }
      // Nothing was saved by listing or loading scenarios.
      expect(existsSync(fileOf(c.home))).toBe(false);
      expect(problems).toEqual([]);
    });
  });

  it('fk_save_section and fk_save_investor refuse hostile data cleanly and never leave unreadable or polluted saves', async () => {
    await withClient(async (c) => {
      const file = fileOf(c.home);
      const problems: string[] = [];
      const proto = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}');
      const cases: Array<[string, string, Record<string, unknown>]> = [
        ['section only', 'fk_save_section', { section: 'company' }],
        ['data null', 'fk_save_section', { section: 'company', data: null }],
        ['data array', 'fk_save_section', { section: 'company', data: [] }],
        ['data string', 'fk_save_section', { section: 'company', data: 'x' }],
        ['bad section', 'fk_save_section', { section: 'secrets', data: {} }],
        ['proto section', 'fk_save_section', { section: '__proto__', data: {} }],
        ['holders not array', 'fk_save_section', { section: 'capTable', data: { holders: 'x' } }],
        ['holders bad row', 'fk_save_section', { section: 'capTable', data: { holders: [{ name: 'A', shares: -1 }] } }],
        ['holders huge shares', 'fk_save_section', { section: 'capTable', data: { holders: [{ name: 'A', shares: 1e13 + 1 }] } }],
        ['holders NaN shares', 'fk_save_section', { section: 'capTable', data: { holders: [{ name: 'A', shares: NaN }] } }],
        ['holders proto', 'fk_save_section', { section: 'capTable', data: Object.assign({ holders: [{ name: 'A', shares: 10 }] }, proto) }],
        ['holders proto in row', 'fk_save_section', { section: 'capTable', data: { holders: [Object.assign({ name: 'P', shares: 10 }, proto)] } }],
        ['rows null', 'fk_save_section', { section: 'capTable', rows: null }],
        ['rows string', 'fk_save_section', { section: 'capTable', rows: 'x' }],
        ['rows wrong list', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'holders', row: { id: 'h1', name: 'A', shares: 1 } }] }],
        ['rows proto list', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'toString', row: {} }] }],
        ['rows constructor list', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'constructor', row: {} }] }],
        ['rows insert no id', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { month: 1, monthlyCost: 1 } }] }],
        ['rows insert bad row', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'h1', month: 0, monthlyCost: -5 } }] }],
        ['rows update no base', 'fk_save_section', { section: 'runway', rows: [{ op: 'update', list: 'hires', id: 'x', row: { month: 1, monthlyCost: 1 } }] }],
        ['rows delete no id', 'fk_save_section', { section: 'runway', rows: [{ op: 'delete', list: 'hires', base: {} }] }],
        ['rows proto row', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: Object.assign({ id: 'h1', month: 1, monthlyCost: 1 }, proto) }] }],
        ['base string', 'fk_save_section', { section: 'company', data: { name: 'X' }, base: 'x' }],
        ['base mismatched', 'fk_save_section', { section: 'company', data: { name: 'X' }, base: { name: 'Y' } }],
        ['revision huge', 'fk_save_section', { section: 'company', data: { name: 'X' }, expectedRevision: 'r'.repeat(1000) }],
        ['metrics bad', 'fk_save_section', { section: 'metrics', data: { mrr: -5 } }],
        ['metrics proto', 'fk_save_section', { section: 'metrics', data: Object.assign({ mrr: 100 }, proto) }],
        ['pipeline target string', 'fk_save_section', { section: 'pipeline', data: { target: 'many' } }],
        ['runway bad rows type', 'fk_save_section', { section: 'runway', data: { hires: [{ month: 1 }] } }],
        ['view bad', 'fk_save_section', { section: 'company', data: { name: 'X' }, view: 'nope' }],
        ['investor name missing', 'fk_save_investor', {}],
        ['investor name number', 'fk_save_investor', { name: 7 }],
        ['investor name huge', 'fk_save_investor', { name: 'x'.repeat(5000) }],
        ['investor bad stage', 'fk_save_investor', { name: 'I', stage: 'toString' }],
        ['investor bad date', 'fk_save_investor', { name: 'I', lastContact: '2026-02-30' }],
        ['investor proto base', 'fk_save_investor', Object.assign({ name: 'I' }, proto)],
        ['investor base string', 'fk_save_investor', { name: 'I', base: 'x' }],
        ['investor base mismatch', 'fk_save_investor', { name: 'Priya Raman', base: { name: 'Someone Else' } }],
        ['investor base array', 'fk_save_investor', { name: 'I', base: [] }],
        ['investor notes huge', 'fk_save_investor', { name: 'I', notes: 'n'.repeat(2001) }],
        ['investor nan checkSize', 'fk_save_investor', { name: 'I', checkSize: NaN }],
        ['investor null id', 'fk_save_investor', { id: null, name: 'I' }],
        ['row insert at 99999', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'h9', month: 1, monthlyCost: 1 }, at: 99_999 }] }],
        ['row insert at -1', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'h9', month: 1, monthlyCost: 1 }, at: -1 }] }],
        ['row insert at 1.5', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'h9', month: 1, monthlyCost: 1 }, at: 1.5 }] }],
        ['two inserts one id', 'fk_save_section', { section: 'runway', rows: [{ op: 'insert', list: 'hires', row: { id: 'same', month: 1, monthlyCost: 1 } }, { op: 'insert', list: 'hires', row: { id: 'same', month: 2, monthlyCost: 2 } }] }],
        ['delete missing row', 'fk_save_section', { section: 'runway', rows: [{ op: 'delete', list: 'hires', id: 'nope', base: {} }] }],
        ['update missing row', 'fk_save_section', { section: 'runway', rows: [{ op: 'update', list: 'hires', id: 'nope', base: {}, row: { id: 'nope', month: 1, monthlyCost: 1 } }] }],
        ['rows 1001', 'fk_save_section', { section: 'runway', rows: Array.from({ length: 1001 }, (_, i) => ({ op: 'insert', list: 'hires', row: { id: `h${i}`, month: 1, monthlyCost: 1 } })) }],
        ['pipeline target huge', 'fk_save_section', { section: 'pipeline', data: { target: 1e13 } }],
        ['capTable offers bad', 'fk_save_section', { section: 'capTable', data: { offers: [{ name: 'A', preMoney: -1, investment: 0 }] } }],
        ['investor update by id', 'fk_save_investor', { id: 'inv-1', name: 'Priya Raman', stage: 'meeting' }],
        ['investor update wrong id', 'fk_save_investor', { id: 'nope', name: 'Nobody' }],
        ['investor intro 121', 'fk_save_investor', { name: 'I', intro: 'i'.repeat(121) }],
      ];
      for (const [label, tool, args] of cases) {
        const before = bytesOf(file);
        const { res, thrown } = await rawCall(c.client, tool, args);
        if (thrown) {
          problems.push(`${label}: thrown ${thrown.slice(0, 200)}`);
          continue;
        }
        const isErr = res?.isError === true;
        const text = textOf(res);
        const dirty = dirtyText(text, c.home, isErr);
        if (dirty) problems.push(`${label}: ${isErr ? 'refusal' : 'result'} text has ${dirty}: ${text.slice(0, 200)}`);
        if ((isErr ? GARBAGE_IN_REFUSAL : GARBAGE_TOKENS).test(text)) problems.push(`${label}: garbage token: ${text.slice(0, 200)}`);
        const bad = badValues(res?.structuredContent);
        if (bad.length) problems.push(`${label}: non-finite values: ${bad.slice(0, 4).join('; ')}`);
        try {
          JSON.stringify(res);
        } catch (e) {
          problems.push(`${label}: result not JSON-serializable: ${String(e).slice(0, 100)}`);
        }
        if (isErr && bytesOf(file) !== before) problems.push(`${label}: a refused save changed the workspace file`);
        const now = bytesOf(file);
        if (now !== null) {
          try {
            const parsed = JSON.parse(now);
            if (JSON.stringify(parsed).includes('polluted')) problems.push(`${label}: pollution key reached the saved workspace`);
          } catch {
            problems.push(`${label}: workspace file is no longer valid JSON`);
          }
        }
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(problems).toEqual([]);
    });
  });

  it('fk_import_holders refuses hostile CSV, round-trip CSV and OCF packages cleanly, writing nothing on error', async () => {
    await withClient(async (c) => {
      const file = fileOf(c.home);
      const problems: string[] = [];
      const cases: Array<[string, Record<string, unknown>]> = [
        ['both csv and ocf', { csv: 'name,shares\nA,1\n', ocf: ocfSeedToA }],
        ['both csv and capTableCsv', { csv: 'name,shares\nA,1\n', capTableCsv: 'x' }],
        ['neither', {}],
        ['empty csv', { csv: '' }],
        ['csv only header', { csv: 'name,shares\n' }],
        ['csv null row', { csv: 'name,shares\n,,\n,\n' }],
        ['csv bad numbers', { csv: 'name,shares,role\nA,abc,founder\nB,-5,wizard\nC,1e999,employee\n' }],
        ['csv control chars', { csv: 'name,shares\nA\u0000B\u001b[31m,100\n"quo"ted",200\n' }],
        ['csv unicode', { csv: 'name,shares,role\n株式会社,1000,founder\n🚀,2000,investor\n' }],
        ['csv huge', { csv: 'name,shares\n' + Array.from({ length: 3000 }, (_, i) => `Person ${i},${i + 1}`).join('\n') }],
        ['csv prototype name', { csv: 'name,shares,role\n__proto__,10,founder\nconstructor,20,founder\n' }],
        ['csv over max', { csv: 'x'.repeat(1_000_001) }],
        ['csv append bad', { csv: 'name,shares\nA,10\n', mode: 'append' }],
        ['csv mode bad', { csv: 'name,shares\nA,10\n', mode: 'merge' }],
        ['capTableCsv garbage', { capTableCsv: 'not,a,cap,table\n1,2,3,4\n' }],
        ['capTableCsv header only', { capTableCsv: 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\n' }],
        ['capTableCsv bad rows', { capTableCsv: 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,h1,,founder,abc,,,,,,\ngrant,g1,E,,,,,,bad,999,999,\n' }],
        ['capTableCsv proto', { capTableCsv: 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,__proto__,__proto__,founder,10,,,,,,\n' }],
        ['capTableCsv append', { capTableCsv: 'type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,h1,A,founder,10,,,,,,\n', mode: 'append' }],
        ['ocf garbage json', { ocf: { files: [{ name: 'a.json', text: 'not json' }] } }],
        ['ocf empty file list', { ocf: { files: [] } }],
        ['ocf deep json', { ocf: { files: [{ name: 'a.json', text: '['.repeat(50_000) + ']'.repeat(50_000) }] } }],
        ['ocf proto json', { ocf: { files: [{ name: 'Manifest.ocf.json', text: '{"__proto__":{"polluted":true}}' }] } }],
        ['ocf array json', { ocf: { files: [{ name: 'Manifest.ocf.json', text: '[]' }] } }],
        ['ocf null json', { ocf: { files: [{ name: 'Manifest.ocf.json', text: 'null' }] } }],
        ['ocf append', { ocf: ocfSeedToA, mode: 'append' }],
        ['ocf valid + revision mismatch', { ocf: ocfSeedToA, expectedRevision: 'wrong' }],
        ['ocf file name huge', { ocf: { files: [{ name: 'x'.repeat(201), text: '{}' }] } }],
        ['ocf invalid utf16', { ocf: { files: [{ name: 'a.json', text: '\u0000\uffff\ud800' }] } }],
      ];
      for (const [label, args] of cases) {
        const before = bytesOf(file);
        const { res, thrown } = await rawCall(c.client, 'fk_import_holders', args);
        if (thrown) {
          problems.push(`${label}: thrown ${thrown.slice(0, 200)}`);
          continue;
        }
        const isErr = res?.isError === true;
        const text = textOf(res);
        const dirty = dirtyText(text, c.home, isErr);
        if (dirty) problems.push(`${label}: ${isErr ? 'refusal' : 'result'} text has ${dirty}: ${text.slice(0, 200)}`);
        const bad = badValues(res?.structuredContent);
        if (bad.length) problems.push(`${label}: non-finite values: ${bad.slice(0, 3).join('; ')}`);
        if (isErr && bytesOf(file) !== before) problems.push(`${label}: a refused import changed the workspace file`);
        const now = bytesOf(file);
        if (now !== null) {
          try {
            const parsed = JSON.parse(now);
            if (JSON.stringify(parsed).includes('polluted')) problems.push(`${label}: pollution key reached the saved workspace`);
          } catch {
            problems.push(`${label}: workspace file is no longer valid JSON`);
          }
        }
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(problems).toEqual([]);
    });
  });

  it('fk_get_state and export_workspace answer for every view and odd arguments', async () => {
    await withClient(async (c) => {
      const problems: string[] = [];
      for (const view of ['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update', 'unknown', '__proto__', 'toString', '']) {
        for (const args of [{ view }, { view, extra: 1 }, { view: [view] }, { view: 5 }]) {
          const { res, thrown } = await rawCall(c.client, 'fk_get_state', args);
          if (thrown) {
            problems.push(`fk_get_state ${JSON.stringify(args)}: thrown ${thrown.slice(0, 160)}`);
            continue;
          }
          const text = textOf(res);
          const dirty = dirtyText(text, c.home, res?.isError === true);
          if (dirty) problems.push(`fk_get_state ${JSON.stringify(args)}: text has ${dirty}`);
          const bad = badValues(res?.structuredContent);
          if (bad.length) problems.push(`fk_get_state ${JSON.stringify(args)}: non-finite values`);
        }
      }
      for (const args of [{}, null, [], 'string', 3]) {
        const { res, thrown } = await rawCall(c.client, 'export_workspace', args);
        if (thrown) {
          // Not an object: the client refuses before it sends (a protocol-level InvalidParams message, not a tool
          // result). Only a clean refusal is accepted here; a new protocol revision dating the old client is a
          // known MCP Apps limitation (key_decisions/2026-12-11-tool-annotations.md), not a tool bug.
          if (/tools\/call request/.test(thrown)) continue;
          problems.push(`export_workspace ${JSON.stringify(args)}: thrown ${thrown.slice(0, 160)}`);
          continue;
        }
        const dirty = dirtyText(textOf(res), c.home, res?.isError === true);
        if (dirty) problems.push(`export_workspace ${JSON.stringify(args)}: text has ${dirty}`);
        const attached = (res?.content ?? []).find((x) => x.type === 'resource');
        if (res?.isError === true) problems.push(`export_workspace ${JSON.stringify(args)} refused: ${textOf(res).slice(0, 160)}`);
        if (!attached?.resource?.text) problems.push(`export_workspace ${JSON.stringify(args)}: no attached file`);
      }
      expect(problems).toEqual([]);
    });
  });
});
