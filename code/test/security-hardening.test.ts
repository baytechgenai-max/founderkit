/**
 * Round 49 security hardening (2026-12-28): exporters, templates, file loaders, zip/OCF parsing, for the
 * layers round 48's MCP-handler fuzz did not reach. Every test here failed on the code before the fix:
 *
 * - CSV formula injection: exported cells that start with `=`, `+`, `-`, `@`, tab or CR could run as a formula
 *   when opened in a spreadsheet. Exports now prefix a single quote (quoted so the import can tell), and the
 *   cap table CSV reader takes it off again, so a hostile name round-trips exactly.
 * - Markdown injection in `export_investor_update` (format markdown): only `& < >` were escaped, so
 *   `[text](url)`, `![img](url)`, `**x**`, `# x` and backticks were live Markdown.
 * - Prototype-key lookups: input used as a key into plain object tables returned inherited members
 *   (`constructor`, `__proto__`): a CSV role became a function, a P&L row named `constructor` wrote a
 *   bogus field, a subscription status of `constructor` counted as active MRR, and an OCF `object_type` of
 *   `constructor` was read as an issuance.
 * - OCF import: a `successorOf` cycle hung the import forever; the pool loop was quadratic in plans x
 *   securities; item counts were unbounded; a 100,000-digit quantity was converted to BigInt.
 * - Zip reader: entries with `../` or absolute paths, symlinks and duplicate names were accepted; a declared
 *   size above the limits was refused (checked below).
 * - Workspace file: `parseWorkspaceFile` did not enforce its 5,000,000-character limit itself.
 * - HTML/JSON/zip exports stay self-contained and script-free with hostile names and notes.
 */
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  crc32,
  csvQuoteCell,
  exportCapTableCsv,
  exportFinancialsCsv,
  exportInvestorUpdate,
  exportOcf,
  exportOcfZip,
  exportSummaryHtml,
  exportWorkspaceFile,
  importOcf,
  ocfNumeric,
  parseCapTableCsv,
  parseHoldersCsv,
  parseOcfNumeric,
  parseWorkspaceFile,
  readCsvRows,
  readFinancialsCsv,
  readSubscriptionExport,
  unzipJsonFiles,
  type CapTableInput,
  type Holder,
  type OptionGrant,
  type SummaryWorkspace,
  type UpdateExportWorkspace,
} from '../src/index';
import { MAX_WORKSPACE_CHARS } from '../src/workspace-file';

// ---------------------------------------------------------------------------
// CSV formula injection
// ---------------------------------------------------------------------------

const FORMULA_LEAD = /^[=+\-@\t\r]/;
const HOSTILE_FORMULAS = [
  '=HYPERLINK("http://evil.example","click")',
  '+cmd|\' /C calc\'!A0',
  '-2+3+cmd|\' /C calc\'!A0',
  '@SUM(1+1)*cmd|\' /C calc\'!A0',
  '\t=1+1',
  '\r=1+1',
];

describe('round 49: CSV formula injection is guarded on export and undone on import', () => {
  it('csvQuoteCell prefixes and quotes any cell a spreadsheet would run as a formula; safe cells are unchanged', () => {
    for (const cell of HOSTILE_FORMULAS) {
      const quoted = csvQuoteCell(cell);
      expect(quoted.startsWith('"\''), JSON.stringify(cell)).toBe(true);
      expect(quoted.endsWith('"')).toBe(true);
      // Reading the exported text back gives the guard cell, never the raw formula at the start of a cell.
      const back = readCsvRows(`h\n${quoted}\n`, ',').rows[1]!.cells[0]!;
      expect(back).toBe(`'${cell}`);
    }
    expect(csvQuoteCell('Grace')).toBe('Grace');
    expect(csvQuoteCell('Ada, "The CEO" Lovelace')).toBe('"Ada, ""The CEO"" Lovelace"');
    expect(csvQuoteCell('  padded  ')).toBe('"  padded  "');
    expect(csvQuoteCell('')).toBe('');
    // Negative numbers are written by the numeric columns, not csvQuoteCell; a plain date is untouched.
    expect(csvQuoteCell('2026-12-28')).toBe('2026-12-28');
  });

  it('export_cap_table_csv guards hostile names, ids and grant holders, and parseCapTableCsv reads them back exactly', () => {
    const holders: Holder[] = HOSTILE_FORMULAS.map((name, i) => ({ id: i === 0 ? '=id-1' : `h-${i}`, name, kind: 'founder', shares: 100 + i }));
    holders.push({ id: 'h-plain', name: "O'Brien & Co, Ltd.", kind: 'investor', shares: 500 });
    holders.push({ id: 'h-apos', name: "'=literal", kind: 'other', shares: 1 });
    const optionGrants: OptionGrant[] = HOSTILE_FORMULAS.map((holder, i) => ({ id: `g-${i}`, holder, shares: 1000 + i, strikePrice: 1 }));
    const capTable: CapTableInput = { holders, optionGrants };
    const e = exportCapTableCsv({ company: { name: 'Acme' }, capTable }, { asOf: '2026-12-28' });
    const { rows } = readCsvRows(e.text, ',');
    for (const row of rows.slice(1)) {
      for (const cell of row.cells) expect(FORMULA_LEAD.test(cell), `raw formula cell ${JSON.stringify(cell)}`).toBe(false);
    }
    const parsed = parseCapTableCsv(e.text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.holders).toEqual(holders);
    expect(parsed.optionGrants).toEqual(optionGrants);
  });

  it('parseCapTableCsv removes the guard from a quoted cell only, and keeps ordinary apostrophes', () => {
    const line = `holder,,${csvQuoteCell('=1+1')},other,10,,,,,,,`;
    expect(parseCapTableCsv(`type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\n${line}\n`).holders).toEqual([
      { name: '=1+1', kind: 'other', shares: 10 },
    ]);
    // A quoted name that merely starts with an apostrophe (not followed by a formula lead) is kept as written.
    const ok = parseCapTableCsv(`type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound\nholder,,"'Quoted",other,10,,,,,,,\n`);
    expect(ok.holders).toEqual([{ name: "'Quoted", kind: 'other', shares: 10 }]);
  });

  it('export_financials_csv guards the holder column of the vesting section', () => {
    const src = {
      company: { name: 'Acme', currency: 'USD' },
      capTable: {
        holders: [{ name: 'Founder', kind: 'founder' as const, shares: 100_000 }],
        optionGrants: HOSTILE_FORMULAS.map((holder, i) => ({ holder, shares: 1200, strikePrice: 1, grantDate: '2026-01-01', totalMonths: 12, cliffMonths: 0, id: `g${i}` })),
      },
    };
    const e = exportFinancialsCsv(src, { kind: 'all', asOf: '2026-12-28', month: '2026-12' });
    const vesting = e.csv.split('# vesting\n')[1]!;
    const rows = readCsvRows(vesting, ',').rows;
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows.slice(1)) {
      expect(FORMULA_LEAD.test(row.cells[1] ?? ''), JSON.stringify(row.cells[1])).toBe(false);
      expect(row.cells[1]!.startsWith("'")).toBe(true);
    }
  });

  it('parseHoldersCsv unguards a quoted formula cell and refuses prototype-named roles as unknown', () => {
    const csv = `Name,Shares,Role\n${csvQuoteCell('=1+1')},100,founder\nAnn,5,constructor\nBob,6,__proto__\nCy,7,toString\n`;
    const r = parseHoldersCsv(csv);
    expect(r.holders.map((h) => [h.name, h.kind])).toEqual([
      ['=1+1', 'founder'],
      ['Ann', 'other'],
      ['Bob', 'other'],
      ['Cy', 'other'],
    ]);
    // Every role is the documented kind string, never a function or object inherited from Object.prototype.
    for (const h of r.holders) expect(typeof h.kind).toBe('string');
    expect(r.warnings.filter((w) => /unknown role/.test(w)).length).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Markdown injection in the investor update export
// ---------------------------------------------------------------------------

describe('round 49: export_investor_update Markdown escapes Markdown punctuation', () => {
  const hostileWorkspace = (): UpdateExportWorkspace => ({
    company: { name: 'Acme [Inc.] *Labs* `x`', currency: 'USD' },
    runway: { cash: 500_000, monthlyRevenue: 20_000, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 30_000, monthlyOpex: 10_000, opexGrowthPct: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 12 },
    capTable: { optionGrants: [] },
    metrics: { mrr: 20_000 },
    pipeline: { target: null, investors: [] },
    updates: {
      draft: {
        highlights: ['[click](https://evil.example/x) and ![pixel](https://evil.example/p.png) **bold** # head'],
        lowlights: ['pipe | break and ~~strike~~ and <script>alert(1)</script>'],
        goals: ['`code` and \\ backslash'],
        asks: ['normal ask'],
        signoff: '**Maya** _[x](https://evil.example)_',
      },
      sent: [],
    },
  });

  it('no link, image, emphasis, heading, pipe or raw HTML is live in the Markdown output', () => {
    const e = exportInvestorUpdate(hostileWorkspace(), { format: 'markdown', asOf: '2026-12-28', month: '2026-12' });
    const md = e.content;
    expect(e.format).toBe('markdown');
    expect(md).not.toMatch(/<script/i);
    expect(md).toContain('\\[click\\](https://evil.example/x)');
    // The image syntax: the brackets are escaped, so `![pixel](...)` is text (the `!` alone does nothing).
    expect(md).toContain('!\\[pixel\\](https://evil.example/p.png)');
    expect(md).toContain('\\*\\*bold\\*\\*');
    expect(md).toContain('\\# head');
    expect(md).toContain('pipe \\| break');
    expect(md).toContain('\\~\\~strike\\~\\~');
    expect(md).toContain('\\`code\\`');
    expect(md).toContain('\\\\ backslash');
    expect(md).toContain('\\*\\*Maya\\*\\*');
    // Nothing that a Markdown renderer would turn into a link or image.
    expect(md).not.toMatch(/(?<!\\)\]\(/);
    expect(md).toContain('# Acme \\[Inc.\\] \\*Labs\\* \\`x\\` — Investor update, December 2026');
  });

  it('the HTML form of the same update stays escaped and script-free', () => {
    const html = exportInvestorUpdate(hostileWorkspace(), { format: 'html', asOf: '2026-12-28', month: '2026-12' }).content;
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).not.toMatch(/<script|<img|<svg|\bonerror\s*=|\bonload\s*=|<a\s|href\s*=|src\s*=|url\s*\(/i);
    expect(html).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
  });
});

// ---------------------------------------------------------------------------
// Prototype-key lookups in the file loaders
// ---------------------------------------------------------------------------

describe('round 49: input used as a table key never picks up Object.prototype members', () => {
  it('readFinancialsCsv ignores a Profit and Loss row labelled "constructor" or "__proto__"', () => {
    const csv = [
      'Profit and Loss',
      'Sample Co',
      '"October - December, 2026"',
      '',
      'Distribution account,Oct 2026,Nov 2026,Dec 2026,Total',
      'Total Income,"38,000.00","41,500.00","45,000.00","124,500.00"',
      'constructor,"1,000.00","1,000.00","1,000.00","3,000.00"',
      '__proto__,"2,000.00","2,000.00","2,000.00","6,000.00"',
      'Total Expenses,"10,000.00","10,000.00","10,000.00","30,000.00"',
      'Net Income,"28,000.00","31,500.00","35,000.00","95,000.00"',
      '',
    ].join('\n');
    const f = readFinancialsCsv(csv, 'hostile.csv');
    expect(f.errors).toEqual([]);
    expect(f.kind).toBe('profit-and-loss');
    expect(f.months.length).toBe(3);
    for (const m of f.months) {
      for (const k of Object.keys(m)) expect(['month', 'cash', 'revenue', 'costOfSales', 'grossProfit', 'operatingExpenses', 'otherIncome', 'otherExpenses', 'netIncome', 'nonCash']).toContain(k);
    }
    expect(f.months.map((m) => m.revenue)).toEqual([38000, 41500, 45000]);
    expect(f.months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12']);
  });

  it('a month-by-row spreadsheet with a column named "constructor" is not read as a data column', () => {
    const f = readFinancialsCsv('Month,Cash,Revenue,Costs,constructor\n2026-10,1000,500,400,9999\n2026-11,1100,600,400,9999\n', 'cols.csv');
    expect(f.errors).toEqual([]);
    expect(f.months).toEqual([
      { month: '2026-10', cash: 1000, revenue: 500, costs: 400 },
      { month: '2026-11', cash: 1100, revenue: 600, costs: 400 },
    ]);
    expect(f.notImported.some((n) => /constructor/.test(n))).toBe(true);
  });

  it('readSubscriptionExport refuses a status or interval named "constructor"', () => {
    const badStatus = 'id,Customer ID,Status,Amount,Interval,Created (UTC)\nsub_1,cus_1,constructor,49.00,month,2026-01-15\n';
    const a = readSubscriptionExport('stripe', badStatus, 's.csv');
    expect(a.ok).toBe(false);
    expect(a.errors.join('\n')).toMatch(/status "constructor" is not one of/);
    expect(a.months).toEqual([]);

    const badInterval = 'id,Customer ID,Status,Amount,Interval,Created (UTC)\nsub_1,cus_1,active,49.00,constructor,2026-01-15\n';
    const b = readSubscriptionExport('stripe', badInterval, 's.csv');
    expect(b.ok).toBe(false);
    expect(b.errors.length).toBeGreaterThan(0);
    expect(b.months).toEqual([]);
    // A control: the same row with a real status and interval imports.
    const good = readSubscriptionExport('stripe', 'id,Customer ID,Status,Amount,Interval,Created (UTC)\nsub_1,cus_1,active,49.00,month,2026-01-15\n', 's.csv');
    expect(good.ok).toBe(true);
    expect(good.months[0]!.mrr).toBe(49);
  });

  it('importOcf refuses object_type, file_type and plan_security_type named "constructor" instead of reading inherited members', () => {
    const stakeholders = { file_type: 'OCF_STAKEHOLDERS_FILE', items: [{ object_type: 'STAKEHOLDER', id: 's1', name: { legal_name: 'A' } }] };
    const classes = { file_type: 'OCF_STOCK_CLASSES_FILE', items: [{ object_type: 'STOCK_CLASS', id: 'c1', name: 'Common', class_type: 'COMMON' }] };
    const issued = { object_type: 'TX_STOCK_ISSUANCE', id: 't1', date: '2024-01-01', security_id: 'sec1', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '10', share_price: { amount: '1', currency: 'USD' } };
    const evilTx = { file_type: 'OCF_TRANSACTIONS_FILE', items: [issued, { object_type: 'constructor', id: 't2', date: '2024-01-02', security_id: 'sec2', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '5' }] };
    const r = importOcf([{ name: 'a', json: stakeholders }, { name: 'b', json: classes }, { name: 'd', json: evilTx }]);
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/constructor.*(does not know|unknown)/i);

    const evilFile = importOcf([{ name: 'a', json: stakeholders }, { name: 'b', json: classes }, { name: 'x', json: { file_type: 'constructor', items: [] } }, { name: 'd', json: { file_type: 'OCF_TRANSACTIONS_FILE', items: [issued] } }]);
    expect(evilFile.ok).toBe(false);
    expect(evilFile.errors.join('\n')).toMatch(/unknown file_type "constructor"/);

    const equity = { file_type: 'OCF_TRANSACTIONS_FILE', items: [{ object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE', id: 'g1', date: '2024-01-01', security_id: 'sec1', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '10', plan_security_type: 'constructor' }] };
    const r3 = importOcf([{ name: 'a', json: stakeholders }, { name: 'b', json: classes }, { name: 'd', json: equity }]);
    expect(r3.ok).toBe(false);
    expect(r3.errors.join('\n')).toMatch(/compensation_type/);
  });
});

// ---------------------------------------------------------------------------
// OCF numeric bounds, item bounds, cycles and quadratic loops
// ---------------------------------------------------------------------------

const ocfParts = (txs: unknown[], plans?: unknown[]) => [
  { name: 'Stakeholders.ocf.json', json: { file_type: 'OCF_STAKEHOLDERS_FILE', items: [{ object_type: 'STAKEHOLDER', id: 's1', name: { legal_name: 'Ann' } }] } },
  { name: 'StockClasses.ocf.json', json: { file_type: 'OCF_STOCK_CLASSES_FILE', items: [{ object_type: 'STOCK_CLASS', id: 'c1', name: 'Common', class_type: 'COMMON' }] } },
  ...(plans ? [{ name: 'StockPlans.ocf.json', json: { file_type: 'OCF_STOCK_PLANS_FILE', items: plans } }] : []),
  { name: 'Transactions.ocf.json', json: { file_type: 'OCF_TRANSACTIONS_FILE', items: txs } },
];

describe('round 49: OCF import bounds, cycles and linear replay', () => {
  it('parseOcfNumeric refuses absurdly long numbers and still reads every real OCF Numeric', () => {
    expect(parseOcfNumeric('1'.repeat(100_000))).toBeNull();
    expect(parseOcfNumeric(`${'9'.repeat(400)}.5`)).toBeNull();
    expect(parseOcfNumeric(ocfNumeric(1e300))).not.toBeNull();
    expect(parseOcfNumeric('9'.repeat(309))).not.toBeNull();
    expect(parseOcfNumeric('123.45')).not.toBeNull();
  });

  it('a file that is not JSON (a wrongly picked secret file) is refused without quoting its text', () => {
    const r = importOcf([{ name: 'Secret.ocf.json', text: 'SECRET_TOKEN=abc123' }]);
    expect(r.ok).toBe(false);
    const text = r.errors.join('\n');
    expect(text).toContain('Secret.ocf.json is not valid JSON');
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('abc123');
  });

  it('a 100,000-digit quantity is refused as not a number without converting it to BigInt', () => {
    const t0 = process.cpuUsage();
    const r = importOcf(
      ocfParts([
        { object_type: 'TX_STOCK_ISSUANCE', id: 't1', date: '2024-01-01', security_id: 'sec1', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '1'.repeat(100_000), share_price: { amount: '1', currency: 'USD' } },
      ]),
    );
    const spent = process.cpuUsage(t0);
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/quantity "1+…" is not a number/);
    expect((spent.user + spent.system) / 1000).toBeLessThan(2000);
  });

  it('a transfer cycle (A -> B, B -> A) is refused, not followed forever', { timeout: 30_000 }, () => {
    const price = { amount: '1', currency: 'USD' };
    const r = importOcf(
      ocfParts([
        { object_type: 'TX_STOCK_ISSUANCE', id: 't1', date: '2024-01-01', security_id: 'A', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '100', share_price: price, stock_plan_id: 'p1' },
        { object_type: 'TX_STOCK_ISSUANCE', id: 't2b', date: '2024-02-01', security_id: 'B', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '10', share_price: price, stock_plan_id: 'p1' },
        { object_type: 'TX_STOCK_TRANSFER', id: 't2', date: '2024-02-01', security_id: 'A', quantity: '10', resulting_security_ids: ['B'] },
        { object_type: 'TX_STOCK_TRANSFER', id: 't3', date: '2024-03-01', security_id: 'B', quantity: '5', resulting_security_ids: ['A'] },
      ], [{ object_type: 'STOCK_PLAN', id: 'p1', plan_name: 'P', initial_shares_reserved: '1000' }]),
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/cycle|follow/i);
  });

  it('the pool replay is linear in plans x securities, not quadratic', () => {
    const run = (n: number): number => {
      const plans = Array.from({ length: n }, (_, i) => ({ object_type: 'STOCK_PLAN', id: `p${i}`, plan_name: `P${i}`, initial_shares_reserved: '1000' }));
      const txs = Array.from({ length: n }, (_, i) => ({
        object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
        id: `t${i}`,
        date: '2024-01-01',
        security_id: `sec${i}`,
        stakeholder_id: 's1',
        stock_class_id: 'c1',
        quantity: '10',
        compensation_type: 'OPTION',
        stock_plan_id: `p${i}`,
      }));
      const files = ocfParts(txs, plans);
      const t0 = process.cpuUsage();
      const r = importOcf(files);
      const spent = process.cpuUsage(t0);
      expect(r.errors).toEqual([]);
      expect(r.totals.options).toBe(n * 10);
      expect(r.totals.optionHolders).toBe(1);
      return (spent.user + spent.system) / 1000;
    };
    const small = run(1000);
    const large = run(4000); // 16x the pairs: quadratic work is ~16x, linear ~4x
    // CPU time of this process: a loaded machine makes the import wait, not work harder.
    expect(large, `small ${small.toFixed(0)} ms, large ${large.toFixed(0)} ms`).toBeLessThan(small * 8 + 80);
  });

  it('refuses a package with more than 25,000 records instead of replaying it', () => {
    const many = Array.from({ length: 25_001 }, (_, i) => ({ object_type: 'STOCK_PLAN', id: `p${i}`, plan_name: `P${i}`, initial_shares_reserved: '100' }));
    const r = importOcf(ocfParts([], many));
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/25,000/);
  });

  it('refuses more than 100 stock class splits (each split is checked against the class securities)', () => {
    const splits = Array.from({ length: 101 }, (_, i) => ({
      object_type: 'TX_STOCK_CLASS_SPLIT',
      id: `sp${i}`,
      date: '2024-06-01',
      stock_class_id: 'c1',
      split_ratio: { numerator: '2', denominator: '1' },
    }));
    const r = importOcf(ocfParts(splits));
    expect(r.ok).toBe(false);
    expect(r.errors.join('\n')).toMatch(/more than 100 stock class splits/);
  });
});

// ---------------------------------------------------------------------------
// Zip reader: traversal names, symlinks, duplicates, bombs
// ---------------------------------------------------------------------------

/** A minimal stored zip writer for hostile archives (external attributes and declared sizes as given). */
function rawZip(entries: Array<{ name: string; data?: Uint8Array; declaredSize?: number; compressed?: number; external?: number; method?: number; crc?: number }>): Uint8Array {
  const enc = new TextEncoder();
  const locals: number[] = [];
  const centrals: number[] = [];
  const bytes: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (a: number[], v: number) => a.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = e.data ?? new Uint8Array(0);
    const crc = e.crc ?? crc32(data);
    const offset = bytes.length;
    const local: number[] = [];
    u32(local, 0x04034b50);
    u16(local, 20);
    u16(local, 0x0800);
    u16(local, e.method ?? 0);
    u16(local, 0);
    u16(local, 0);
    u32(local, crc);
    u32(local, e.compressed ?? data.length);
    u32(local, e.declaredSize ?? data.length);
    u16(local, name.length);
    u16(local, 0);
    local.push(...name, ...data);
    locals.push(offset);
    bytes.push(...local);
    const central: number[] = [];
    u32(central, 0x02014b50);
    u16(central, 0x0314); // made by: Unix, version 2.0
    u16(central, 20);
    u16(central, 0x0800);
    u16(central, e.method ?? 0);
    u16(central, 0);
    u16(central, 0);
    u32(central, crc);
    u32(central, e.compressed ?? data.length);
    u32(central, e.declaredSize ?? data.length);
    u16(central, name.length);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u32(central, e.external ?? 0o100644 << 16);
    u32(central, offset);
    central.push(...name);
    centrals.push(...central);
  }
  const cdStart = bytes.length;
  bytes.push(...centrals);
  const cdSize = centrals.length;
  const end: number[] = [];
  u32(end, 0x06054b50);
  u16(end, 0);
  u16(end, 0);
  u16(end, entries.length);
  u16(end, entries.length);
  u32(end, cdSize);
  u32(end, cdStart);
  u16(end, 0);
  bytes.push(...end);
  return new Uint8Array(bytes);
}

const JSON_ENTRY = new TextEncoder().encode('{"file_type":"OCF_MANIFEST_FILE"}');

describe('round 49: zip reader refuses traversal names, duplicate names and bombs, and skips symlinks', () => {
  it('refuses an entry whose path leaves its folder or is absolute', async () => {
    await expect(unzipJsonFiles(rawZip([{ name: '../evil.json', data: JSON_ENTRY }]))).rejects.toThrow(/outside its folder|\.\./);
    await expect(unzipJsonFiles(rawZip([{ name: 'a/../../evil.json', data: JSON_ENTRY }]))).rejects.toThrow(/outside its folder|\.\./);
    await expect(unzipJsonFiles(rawZip([{ name: '/etc/evil.json', data: JSON_ENTRY }]))).rejects.toThrow(/absolute path/i);
    await expect(unzipJsonFiles(rawZip([{ name: 'C:\\evil.json', data: JSON_ENTRY }]))).rejects.toThrow(/absolute path/i);
    // A nested but contained path is fine and comes back as its file name.
    expect(await unzipJsonFiles(rawZip([{ name: 'pkg/Manifest.ocf.json', data: JSON_ENTRY }]))).toEqual([{ name: 'Manifest.ocf.json', text: '{"file_type":"OCF_MANIFEST_FILE"}' }]);
  });

  it('skips a symlink entry and never reads its target text as a JSON file', async () => {
    const zip = rawZip([
      { name: 'link.json', data: JSON_ENTRY, external: (0o120777 << 16) >>> 0 },
      { name: 'Ok.ocf.json', data: JSON_ENTRY },
    ]);
    expect(await unzipJsonFiles(zip)).toEqual([{ name: 'Ok.ocf.json', text: '{"file_type":"OCF_MANIFEST_FILE"}' }]);
    await expect(unzipJsonFiles(rawZip([{ name: 'link.json', data: JSON_ENTRY, external: (0o120777 << 16) >>> 0 }]))).rejects.toThrow('no .json files');
  });

  it('refuses two entries with the same file name', async () => {
    await expect(unzipJsonFiles(rawZip([{ name: 'a/Manifest.ocf.json', data: JSON_ENTRY }, { name: 'b/Manifest.ocf.json', data: JSON_ENTRY }]))).rejects.toThrow(/two files named Manifest\.ocf\.json|duplicate/i);
  });

  it('refuses a declared size over 10 MB or a total over 20 MB before reading any data', async () => {
    await expect(unzipJsonFiles(rawZip([{ name: 'big.json', declaredSize: 10 * 1024 * 1024 + 1, compressed: 0 }]))).rejects.toThrow(/larger than 10 MB/);
    // Total: two valid 9 MB entries (deflate-raw of 9 MB of 'a' compresses to a few KB) fill 18 MB; the third
    // entry's declared 9 MB goes over 20 MB and is refused before it is inflated. A zip bomb can declare 20 MB
    // for a few KB of input: the declared sizes are what is checked.
    const nine = new Uint8Array(9 * 1024 * 1024).fill(0x61);
    const nineCrc = crc32(nine);
    const packed = new Uint8Array(deflateRawSync(nine));
    await expect(
      unzipJsonFiles(
        rawZip([
          { name: 'a.json', data: packed, declaredSize: nine.length, compressed: packed.length, method: 8, crc: nineCrc },
          { name: 'b.json', data: packed, declaredSize: nine.length, compressed: packed.length, method: 8, crc: nineCrc },
          { name: 'c.json', data: new Uint8Array(0), declaredSize: nine.length, compressed: 0, method: 8, crc: nineCrc },
        ]),
      ),
    ).rejects.toThrow(/more than 20 MB/);
    // A stored entry whose bytes do not match its declared size is damaged, not silently accepted.
    await expect(unzipJsonFiles(rawZip([{ name: 'a.json', data: JSON_ENTRY, declaredSize: 5, compressed: JSON_ENTRY.length }]))).rejects.toThrow(/damaged/);
    expect(await unzipJsonFiles(rawZip([{ name: 'ok.ocf.json', data: JSON_ENTRY }]))).toEqual([{ name: 'ok.ocf.json', text: '{"file_type":"OCF_MANIFEST_FILE"}' }]);
  });
});

// ---------------------------------------------------------------------------
// Workspace file limit
// ---------------------------------------------------------------------------

describe('round 49: parseWorkspaceFile enforces its character limit itself', () => {
  it('refuses text over MAX_WORKSPACE_CHARS with a plain message, before parsing it', () => {
    const r = parseWorkspaceFile(' '.repeat(MAX_WORKSPACE_CHARS + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0]).toMatch(/larger than 5,000,000 characters/);
      expect(r.errors[0]).not.toMatch(/not valid JSON/);
    }
    // At the limit the text is parsed (and here refused for what it is: not a workspace).
    const atLimit = parseWorkspaceFile(' '.repeat(MAX_WORKSPACE_CHARS));
    expect(atLimit.ok).toBe(false);
    if (!atLimit.ok) expect(atLimit.errors[0]).toMatch(/empty/i);
  });

  it('a file that is not JSON is refused without quoting its text (a wrongly picked secret file is not echoed)', () => {
    const r = parseWorkspaceFile('SECRET_TOKEN=abc123\n{"not":"json"');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0]).toMatch(/^That is not valid JSON: /);
      expect(r.errors[0]).not.toContain('SECRET');
      expect(r.errors[0]).not.toContain('abc123');
    }
  });
});

// ---------------------------------------------------------------------------
// Hostile text in the exporters: HTML, JSON, zip
// ---------------------------------------------------------------------------

const XSS_TEXTS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(2)>',
  '"><svg onload=alert(3)>',
  "</style><script>alert(4)</script>",
  "quotes ' \" and newline\nnext line",
  `${'null\u0000here'} \u202e rtl \u2066 isolate`,
];

const ALLOWED_TAGS = new Set([
  '!doctype', 'html', 'head', 'meta', 'title', 'style', 'body', 'main', 'header', 'footer', 'section', 'div',
  'h1', 'h2', 'p', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'ul', 'li', 'b', 'em',
  'strong', 'br', 'span',
]);
/** Any raw tag in the document that is not one of the template's own: hostile text that became markup. */
const hasLiveMarkup = (html: string): string | null => {
  for (const m of html.matchAll(/<[^>]*>?/g)) {
    const tag = m[0];
    const name = /^<\/?([a-zA-Z0-9!]+)/.exec(tag)?.[1]?.toLowerCase();
    if (!name || !ALLOWED_TAGS.has(name)) return tag.slice(0, 60);
    if (/\son[a-z]+\s*=|\b(?:href|src)\s*=|javascript:/i.test(tag)) return tag.slice(0, 60);
  }
  return null;
};

describe('round 49: HTML exports are self-contained and script-free with hostile text', () => {
  it('export_summary escapes hostile company, stage, holder, series and round names', () => {
    const names = XSS_TEXTS.map((t) => t.slice(0, 80));
    const ws: SummaryWorkspace = {
      company: { name: names[2]!, currency: 'USD', stage: names[0]! },
      runway: { cash: 1_000_000, monthlyRevenue: 50_000, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 40_000, monthlyOpex: 20_000, opexGrowthPct: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 24 },
      capTable: {
        holders: names.map((name, i) => ({ name, kind: 'investor' as const, shares: 100_000 + i, ...(i === 0 ? { preferred: { invested: 500_000, series: names[1]!, multiple: 1, seniority: 0 } } : {}) })),
        round: { name: names[3]!, preMoney: 20_000_000, investment: 5_000_000, closeDate: '2026-12-01' },
      },
      metrics: { mrr: 50_000 },
      pipeline: { target: 5_000_000, investors: [] },
    };
    const e = exportSummaryHtml(ws, { asOf: '2026-12-28' });
    const html = e.html;
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(hasLiveMarkup(html)).toBeNull();
    expect(html).toContain('<style>');
    // Exactly one <style> element: a hostile "</style>" in the text did not close it.
    expect((html.match(/<\/style>/g) ?? []).length).toBe(1);
    expect(html).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
    expect(html).toContain('&#34;&#62;&#60;svg onload=alert(3)&#62;');
    // Every raw `<` in the document opens one of the template's own tags.
    expect((html.match(/</g) ?? []).length).toBe(html.match(/<\/?[a-zA-Z!][^>]*>/g)!.length);
    // The file name is a safe ASCII slug.
    expect(e.fileName).toMatch(/^[a-z0-9-]+-summary-2026-12-28\.html$/);
  });

  it('export_investor_update escapes hostile company, highlights, goals, asks and signoff', () => {
    const ws: UpdateExportWorkspace = {
      company: { name: XSS_TEXTS[2]!, currency: 'USD' },
      runway: { cash: 100_000, monthlyRevenue: 10_000, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 10_000, monthlyOpex: 5_000, opexGrowthPct: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 12 },
      capTable: { optionGrants: [] },
      metrics: { mrr: 10_000 },
      pipeline: { target: null, investors: [] },
      updates: { draft: { highlights: XSS_TEXTS, lowlights: XSS_TEXTS, goals: XSS_TEXTS, asks: XSS_TEXTS, signoff: XSS_TEXTS[1]! }, sent: [] },
    };
    const e = exportInvestorUpdate(ws, { format: 'html', asOf: '2026-12-28', month: '2026-12' });
    expect(hasLiveMarkup(e.content)).toBeNull();
    expect((e.content.match(/<\/style>/g) ?? []).length).toBe(1);
    // Every raw `<` in the document opens one of the template's own tags (the hostile text's are entities).
    expect((e.content.match(/</g) ?? []).length).toBe(e.content.match(/<\/?[a-zA-Z!][^>]*>/g)!.length);
    expect(e.fileName).toMatch(/^[a-z0-9-]+-investor-update-2026-12\.html$/);
  });

  it('export_ocf JSON and zip carry hostile names as plain JSON strings with fixed, safe file names', async () => {
    const names = XSS_TEXTS.map((t) => t.slice(0, 80));
    const ws = {
      company: { name: names[2]!, currency: 'USD' },
      capTable: {
        holders: names.map((name, i) => ({ id: `h${i}`, name, kind: 'founder' as const, shares: 1000 + i, ...(i === 0 ? { preferred: { invested: 1_000_000, series: names[0]!, multiple: 1, seniority: 0 } } : {}) })),
        optionGrants: names.map((holder, i) => ({ holder, shares: 100, strikePrice: 1, id: `g${i}` })),
        safes: [{ investor: names[1]!, amount: 100_000, kind: 'post-money' as const }],
      },
    };
    const e = exportOcf(ws, { asOf: '2026-12-28', generatedAt: '2026-12-28T00:00:00.000Z' });
    for (const f of e.files) {
      expect(f.name).toMatch(/^[A-Za-z]+\.ocf\.json$/);
      expect(() => JSON.parse(f.text)).not.toThrow();
      expect(f.text).toBe(`${JSON.stringify(f.json, null, 2)}\n`);
    }
    expect(e.fileName).toMatch(/^[a-z0-9-]+-2026-12-28\.ocf\.zip$/);
    const zip = exportOcfZip(e);
    const back = await unzipJsonFiles(zip);
    expect(back.map((f) => f.name)).toEqual(e.files.map((f) => f.name));
    // The hostile text is data after a JSON round trip; the OCF importer reads it back as names, not markup.
    const reimported = importOcf(back);
    expect(reimported.ok).toBe(true);
    expect(reimported.capTable!.holders.every((h) => typeof h.name === 'string')).toBe(true);
  });

  it('export_workspace JSON round-trips hostile text and stays valid JSON', () => {
    const e = exportWorkspaceFile(
      {
        company: { name: XSS_TEXTS[2]!, currency: 'USD' },
        capTable: { holders: XSS_TEXTS.map((name, i) => ({ id: `h${i}`, name, kind: 'other' as const, shares: i })) },
        pipeline: { target: null, investors: [{ id: 'i1', name: XSS_TEXTS[1]!, stage: 'target', notes: XSS_TEXTS[0] }] },
      },
      { asOf: '2026-12-28' },
    );
    expect(e.fileName).toMatch(/^founderkit-[a-z0-9-]*-2026-12-28\.json$/);
    const parsed = JSON.parse(e.text);
    expect(parsed.company.name).toBe(XSS_TEXTS[2]);
    expect(parsed.capTable.holders.map((h: { name: string }) => h.name)).toEqual(XSS_TEXTS);
    expect(e.text.endsWith('\n')).toBe(true);
  });
});
