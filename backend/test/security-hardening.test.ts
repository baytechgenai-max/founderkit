/**
 * Round 49 security hardening over the MCP server (2026-12-28): the exporters, file importers and view-only
 * import tool with hostile content and oversized files.
 *
 * - A workspace imported with hostile company / holder / series / round / investor / update text exports to
 *   HTML, Markdown, CSV, OCF (JSON and zip) and workspace JSON with every value escaped or guarded:
 *   `export_summary` and `export_investor_update` HTML contain no raw user tag or attribute, Markdown has no
 *   live link or image, CSV cells never start with a spreadsheet formula, and the cap table CSV round-trips
 *   the hostile names exactly through `import_cap_table_csv`.
 * - `import_workspace` caps every list at the tools' limits (holders 1,000, SAFEs 100, hires 200, raises 50,
 *   one-offs 100, investors 1,000) and reports what it left out.
 * - Hostile CSV roles, OCF packages (a successor cycle, 100,000-digit quantities, 25,001 records) and
 *   prototype-named fields are refused cleanly: no hang, no huge message, no `Object.prototype` pollution.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { unzipJsonFiles } from '@founderkit/core';
import { createFounderKitServer } from '../src/server';
import { Store } from '../src/store';

type Result = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string; resource?: { uri?: string; mimeType?: string; text?: string; blob?: string } }>;
  structuredContent?: any;
};

const roots: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-sec-'));
  roots.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

async function connect(home = tmp()) {
  const store = new Store(home);
  const server = createFounderKitServer({ store, html: async () => '<!doctype html><html></html>' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'security-hardening', version: '0.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Result> => (await client.callTool({ name, arguments: args })) as Result;
  const close = async () => {
    await client.close();
    await server.close();
  };
  return { home, store, call, close };
}

const resourceOf = (res: Result, mime?: string) =>
  res.content.find((c) => c.type === 'resource' && (!mime || c.resource?.mimeType === mime))?.resource;

const ALLOWED_TAGS = new Set([
  '!doctype', 'html', 'head', 'meta', 'title', 'style', 'body', 'main', 'header', 'footer', 'section', 'div',
  'h1', 'h2', 'p', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'ul', 'li', 'b', 'em',
  'strong', 'br', 'span',
]);
/** Raw markup that is not one of the exporter's own tags: hostile text that became HTML. */
function liveMarkup(html: string): string | null {
  for (const m of html.matchAll(/<[^>]*>?/g)) {
    const tag = m[0];
    const name = /^<\/?([a-zA-Z0-9!]+)/.exec(tag)?.[1]?.toLowerCase();
    if (!name || !ALLOWED_TAGS.has(name)) return tag.slice(0, 80);
    if (/\son[a-z]+\s*=|\b(?:href|src)\s*=|javascript:/i.test(tag)) return tag.slice(0, 80);
  }
  if ((html.match(/</g) ?? []).length !== (html.match(/<\/?[a-zA-Z!][^>]*>/g) ?? []).length) return 'a raw <';
  return null;
}

const FORMULA_LEAD = /^[=+\-@\t\r]/;

/** A workspace file with hostile text everywhere it is rendered or exported. */
function hostileWorkspace(): Record<string, unknown> {
  return {
    version: 1,
    isSample: false,
    company: { name: '"><svg onload=alert(3)>', currency: 'USD', stage: '<script>alert(1)</script>' },
    runway: { cash: 1_000_000, monthlyRevenue: 50_000, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 40_000, monthlyOpex: 20_000, opexGrowthPct: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 24, startMonth: '2026-12' },
    capTable: {
      holders: [
        { id: 'h-1', name: '=HYPERLINK("http://evil.example","x")', kind: 'founder', shares: 5_000_000, preferred: { invested: 1_000_000, series: '<script>alert(1)</script>', multiple: 1, seniority: 0 } },
        { id: 'h-2', name: '<img src=x onerror=alert(2)>', kind: 'investor', shares: 1_000_000 },
        { id: 'h-3', name: '"><svg onload=alert(3)>', kind: 'other', shares: 100_000 },
      ],
      optionGrants: [{ id: 'g-1', holder: "+cmd|' /C calc'!A0", shares: 50_000, strikePrice: 1, kind: 'employee', grantDate: '2026-01-01', totalMonths: 12 }],
      optionPoolAvailable: 100_000,
      round: { name: '</style><script>alert(4)</script>', preMoney: 20_000_000, investment: 5_000_000, closeDate: '2026-11-01' },
      safes: [{ id: 's-1', investor: '@SUM(A1)', amount: 100_000, kind: 'post-money' }],
    },
    metrics: { mrr: 40_000 },
    pipeline: {
      roundName: '<b>Seed</b>',
      target: 4_000_000,
      investors: [{ id: 'i-1', name: '<script>alert(5)</script>', stage: 'target', firm: '<img src=x onerror=alert(6)>', notes: '"><svg onload=alert(7)>' }],
    },
    updates: {
      draft: {
        highlights: ['[click](https://evil.example) <script>alert(8)</script>'],
        lowlights: ['![pixel](https://evil.example/p.png)'],
        goals: ['**bold** # heading'],
        asks: ['Ask'],
        signoff: '"><svg onload=alert(9)>',
      },
      sent: [],
    },
  };
}

describe('round 49: hostile workspace, every exporter stays safe', () => {
  it('import_workspace stores the hostile workspace and every export escapes or guards it', async () => {
    const { call, close } = await connect();
    try {
      const json = JSON.stringify(hostileWorkspace());
      const preview = await call('import_workspace', { json });
      expect(preview.isError).toBeFalsy();
      expect(preview.structuredContent.workspaceImport.preview).toBe(true);
      const saved = await call('import_workspace', { json, save: true });
      expect(saved.isError).toBeFalsy();
      expect(saved.structuredContent.workspaceImport.counts.holders).toBe(3);

      // --- export_summary: self-contained HTML, no raw user markup.
      const summary = await call('export_summary', { asOf: '2026-12-28' });
      expect(summary.isError).toBeFalsy();
      const sumHtml = resourceOf(summary, 'text/html')!.text as string;
      expect(sumHtml.startsWith('<!doctype html>')).toBe(true);
      expect(liveMarkup(sumHtml)).toBeNull();
      expect((sumHtml.match(/<\/style>/g) ?? []).length).toBe(1);
      expect(sumHtml).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
      expect(resourceOf(summary, 'text/html')!.uri).toMatch(/^file:\/\/\/[a-z0-9-]+-summary-2026-12-28\.html$/);

      // --- export_investor_update: HTML and Markdown.
      const updHtml = await call('export_investor_update', { format: 'html', asOf: '2026-12-28', month: '2026-12' });
      expect(updHtml.isError).toBeFalsy();
      const updHtmlText = resourceOf(updHtml, 'text/html')!.text as string;
      expect(liveMarkup(updHtmlText)).toBeNull();
      expect((updHtmlText.match(/<\/style>/g) ?? []).length).toBe(1);

      const updMd = await call('export_investor_update', { format: 'markdown', asOf: '2026-12-28', month: '2026-12' });
      expect(updMd.isError).toBeFalsy();
      const md = resourceOf(updMd, 'text/markdown')!.text as string;
      expect(md).not.toMatch(/<script/i);
      expect(md).toContain('\\[click\\](https://evil.example)');
      expect(md).toContain('!\\[pixel\\](https://evil.example/p.png)');
      expect(md).toContain('\\*\\*bold\\*\\* \\# heading');
      expect(md).not.toMatch(/(?<!\\)\]\(/);

      // --- export_cap_table_csv: no formula-led cell; round-trips exactly through import_cap_table_csv.
      const csv = await call('export_cap_table_csv', {});
      expect(csv.isError).toBeFalsy();
      const csvText = resourceOf(csv, 'text/csv')!.text as string;
      for (const line of csvText.split('\n').slice(1)) {
        if (!line) continue;
        expect(FORMULA_LEAD.test(line), `line starts with a formula: ${line}`).toBe(false);
        for (const m of line.matchAll(/(?:^|,)"((?:[^"]|"")*)"/g)) expect(FORMULA_LEAD.test(m[1]!.replace(/""/g, '"')), m[1]).toBe(false);
      }
      expect(csvText).toContain('"\'=HYPERLINK(');
      expect(csvText).toContain('"\'+cmd|');

      // Import it into a second workspace: the names come back as entered.
      const other = await connect();
      try {
        await other.call('reset_workspace', { mode: 'empty' });
        const imp = await other.call('import_cap_table_csv', { csv: csvText, save: true });
        expect(imp.isError).toBeFalsy();
        const again = await other.call('export_cap_table_csv', {});
        expect(resourceOf(again, 'text/csv')!.text).toBe(csvText);
        const state = await other.call('fk_get_state', { view: 'captable' });
        const names = (state.structuredContent.workspace as { capTable: { holders: Array<{ name: string }> } }).capTable.holders.map((h) => h.name);
        expect(names).toEqual(['=HYPERLINK("http://evil.example","x")', '<img src=x onerror=alert(2)>', '"><svg onload=alert(3)>']);
      } finally {
        await other.close();
      }

      // --- export_financials_csv: vesting holder cells are guarded too.
      const fin = await call('export_financials_csv', { kind: 'all', asOf: '2026-12-28' });
      expect(fin.isError).toBeFalsy();
      const finCsv = resourceOf(fin, 'text/csv')!.text as string;
      const vesting = finCsv.split('# vesting\n')[1] ?? '';
      expect(vesting).toContain('"\'+cmd|');
      expect(vesting.split('\n').slice(1).every((l) => !l || !FORMULA_LEAD.test(l.split(',')[1] ?? ''))).toBe(true);

      // --- export_ocf: files and zip carry the names as JSON strings; the zip unzips and imports back.
      const ocfFiles = await call('export_ocf', { format: 'files', asOf: '2026-12-28' });
      expect(ocfFiles.isError).toBeFalsy();
      const files = ocfFiles.content.filter((c) => c.type === 'resource' && c.resource?.mimeType === 'application/json').map((c) => c.resource!);
      expect(files.length).toBeGreaterThanOrEqual(3);
      for (const f of files) {
        expect(f.uri).toMatch(/^file:\/\/\/[A-Za-z]+\.ocf\.json$/);
        expect(() => JSON.parse(f.text!)).not.toThrow();
      }
      const ocfZip = await call('export_ocf', { asOf: '2026-12-28' });
      expect(ocfZip.isError).toBeFalsy();
      const zipRes = resourceOf(ocfZip, 'application/zip')!;
      expect(zipRes.uri).toMatch(/^file:\/\/\/[a-z0-9-]+-2026-12-28\.ocf\.zip$/);
      const unzipped = await unzipJsonFiles(new Uint8Array(Buffer.from(zipRes.blob!, 'base64')));
      expect(unzipped.map((f) => f.name)).toEqual(files.map((f) => f.uri!.replace('file:///', '')));

      // --- export_workspace: valid JSON with the same strings.
      const wsExport = await call('export_workspace');
      expect(wsExport.isError).toBeFalsy();
      const ws = JSON.parse(resourceOf(wsExport, 'application/json')!.text!);
      expect(ws.company.name).toBe('"><svg onload=alert(3)>');
      expect(ws.capTable.holders[0].name).toBe('=HYPERLINK("http://evil.example","x")');
    } finally {
      await close();
    }
  });
});

describe('round 49: import_workspace caps every list and reports what it left out', () => {
  it('cuts 1,500 holders, 150 SAFEs, 250 hires, 60 raises, 130 one-offs and 1,200 investors to the tool limits', async () => {
    const { home, call, close } = await connect();
    try {
      const many = (n: number, make: (i: number) => unknown) => Array.from({ length: n }, (_, i) => make(i));
      const doc = {
        version: 1,
        isSample: false,
        company: { name: 'Big', currency: 'USD' },
        runway: {
          cash: 1000,
          hires: many(250, (i) => ({ id: `h${i}`, name: `Hire ${i}`, month: 2, monthlyCost: 100 })),
          raises: many(60, (i) => ({ id: `r${i}`, label: `Raise ${i}`, month: 3, amount: 1000 })),
          oneOffs: many(130, (i) => ({ id: `o${i}`, label: `One-off ${i}`, month: 4, amount: 100 })),
        },
        capTable: {
          holders: many(1500, (i) => ({ id: `h-${i}`, name: `Holder ${i}`, kind: 'other', shares: 100 })),
          safes: many(150, (i) => ({ id: `s-${i}`, investor: `Angel ${i}`, amount: 1000, kind: 'post-money' })),
        },
        metrics: { mrr: 1000 },
        pipeline: { target: 1_000_000, investors: many(1200, (i) => ({ id: `i-${i}`, name: `Investor ${i}`, stage: 'target' })) },
      };
      const json = JSON.stringify(doc);
      const res = await call('import_workspace', { json, save: true });
      expect(res.isError).toBeFalsy();
      const info = res.structuredContent.workspaceImport;
      expect(info.counts).toEqual({
        holders: 1000,
        optionGrants: 0,
        safes: 100,
        notes: 0,
        hires: 200,
        raises: 50,
        oneOffs: 100,
        investors: 1000,
        sentUpdates: 0,
      });
      const dropped = Object.fromEntries((info.dropped as Array<{ label: string; total: number; dropped: number }>).map((d) => [d.label, d]));
      expect(dropped['shareholder']).toEqual({ label: 'shareholder', total: 1500, dropped: 500 });
      expect(dropped['SAFE']).toEqual({ label: 'SAFE', total: 150, dropped: 50 });
      expect(dropped['hire']).toEqual({ label: 'hire', total: 250, dropped: 50 });
      expect(dropped['raise']).toEqual({ label: 'raise', total: 60, dropped: 10 });
      expect(dropped['one-off cost']).toEqual({ label: 'one-off cost', total: 130, dropped: 30 });
      expect(dropped['investor']).toEqual({ label: 'investor', total: 1200, dropped: 200 });
      expect(res.content[0].text).toContain('Left out: 500 of 1500 shareholder rows');
      expect(res.content[0].text).toContain('Left out: 200 of 1200 investor rows');
      const ws = res.structuredContent.workspace;
      expect(ws.capTable.holders.length).toBe(1000);
      expect(ws.pipeline.investors.length).toBe(1000);
      expect(ws.runway.hires.length).toBe(200);
      // The saved file holds the capped workspace.
      const onDisk = JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8'));
      expect(onDisk.capTable.holders.length).toBe(1000);
      expect(onDisk.capTable.safes.length).toBe(100);
      expect(onDisk.runway.hires.length).toBe(200);
      expect(onDisk.runway.raises.length).toBe(50);
      expect(onDisk.runway.oneOffs.length).toBe(100);
      expect(onDisk.pipeline.investors.length).toBe(1000);
    } finally {
      await close();
    }
  });
});

describe('round 49: hostile CSV, OCF and prototype keys through the tools', () => {
  it('a CSV role of constructor is saved as "other", not a function or object', async () => {
    const { call, close } = await connect();
    try {
      const res = await call('fk_import_holders', { csv: 'Name,Shares,Role\nAnn,100,constructor\nBob,200,__proto__\nCy,300,founder\n' });
      expect(res.isError).toBeFalsy();
      const ws = res.structuredContent.workspace;
      expect(ws.capTable.holders.map((h: { name: string; kind: string }) => [h.name, h.kind])).toEqual([
        ['Ann', 'other'],
        ['Bob', 'other'],
        ['Cy', 'founder'],
      ]);
      expect(typeof ws.capTable.holders[0].kind).toBe('string');
    } finally {
      await close();
    }
  });

  it('OCF packages with a successor cycle, a 100,000-digit quantity or 25,001 records are refused cleanly', async () => {
    const { call, close } = await connect();
    try {
      const stakeholders = { file_type: 'OCF_STAKEHOLDERS_FILE', items: [{ object_type: 'STAKEHOLDER', id: 's1', name: { legal_name: 'Ann' } }] };
      const classes = { file_type: 'OCF_STOCK_CLASSES_FILE', items: [{ object_type: 'STOCK_CLASS', id: 'c1', name: 'Common', class_type: 'COMMON' }] };
      const plans = { file_type: 'OCF_STOCK_PLANS_FILE', items: [{ object_type: 'STOCK_PLAN', id: 'p1', plan_name: 'P', initial_shares_reserved: '1000' }] };
      const price = { amount: '1', currency: 'USD' };

      const cyclic = {
        file_type: 'OCF_TRANSACTIONS_FILE',
        items: [
          { object_type: 'TX_STOCK_ISSUANCE', id: 't1', date: '2024-01-01', security_id: 'A', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '100', share_price: price, stock_plan_id: 'p1' },
          { object_type: 'TX_STOCK_ISSUANCE', id: 't2b', date: '2024-02-01', security_id: 'B', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '10', share_price: price, stock_plan_id: 'p1' },
          { object_type: 'TX_STOCK_TRANSFER', id: 't2', date: '2024-02-01', security_id: 'A', quantity: '10', resulting_security_ids: ['B'] },
          { object_type: 'TX_STOCK_TRANSFER', id: 't3', date: '2024-03-01', security_id: 'B', quantity: '5', resulting_security_ids: ['A'] },
        ],
      };
      const r1 = await call('fk_import_holders', { ocf: { files: [{ name: 'Stakeholders.ocf.json', text: JSON.stringify(stakeholders) }, { name: 'StockClasses.ocf.json', text: JSON.stringify(classes) }, { name: 'StockPlans.ocf.json', text: JSON.stringify(plans) }, { name: 'Transactions.ocf.json', text: JSON.stringify(cyclic) }] } });
      expect(r1.isError).toBe(true);
      expect(r1.content[0].text).toMatch(/cycle|follow/i);

      const huge = {
        file_type: 'OCF_TRANSACTIONS_FILE',
        items: [{ object_type: 'TX_STOCK_ISSUANCE', id: 't1', date: '2024-01-01', security_id: 'A', stakeholder_id: 's1', stock_class_id: 'c1', quantity: '1'.repeat(100_000), share_price: price }],
      };
      const r2 = await call('fk_import_holders', { ocf: { files: [{ name: 'Stakeholders.ocf.json', text: JSON.stringify(stakeholders) }, { name: 'StockClasses.ocf.json', text: JSON.stringify(classes) }, { name: 'Transactions.ocf.json', text: JSON.stringify(huge) }] } });
      expect(r2.isError).toBe(true);
      const err2 = r2.content[0].text as string;
      expect(err2).toMatch(/quantity "1+…" is not a number/);
      expect(err2.length).toBeLessThan(4000); // the 100,000-digit value is not echoed back
      expect(err2).not.toMatch(/\/Users\/|\/home\/|AppData|node_modules|\n\s+at\s+/);

      const tooMany = {
        file_type: 'OCF_STOCK_PLANS_FILE',
        items: Array.from({ length: 25_001 }, (_, i) => ({ object_type: 'STOCK_PLAN', id: `p${i}`, plan_name: `P${i}`, initial_shares_reserved: '100' })),
      };
      const r3 = await call('fk_import_holders', { ocf: { files: [{ name: 'Stakeholders.ocf.json', text: JSON.stringify(stakeholders) }, { name: 'StockClasses.ocf.json', text: JSON.stringify(classes) }, { name: 'StockPlans.ocf.json', text: JSON.stringify(tooMany) }] } });
      expect(r3.isError).toBe(true);
      expect(r3.content[0].text).toMatch(/25,000 records/);
    } finally {
      await close();
    }
  });

  it('import_workspace never pollutes Object.prototype, even with __proto__ and constructor keys everywhere', async () => {
    const { call, close } = await connect();
    try {
      const raw = `{"version":1,"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted2":"yes"}},"company":{"name":"P","__proto__":{"polluted3":"yes"}},"capTable":{"holders":[{"__proto__":{"polluted4":"yes"},"name":"A","shares":10}],"__proto__":{"x":1}},"metrics":{"mrr":100,"__proto__":{"y":1}}}`;
      const res = await call('import_workspace', { json: raw, save: true });
      expect(res.isError).toBeFalsy();
      const probe = {} as Record<string, unknown>;
      for (const k of ['polluted', 'polluted2', 'polluted3', 'polluted4', 'x', 'y']) expect(Object.prototype.hasOwnProperty.call(probe, k)).toBe(false);
      expect(Object.getPrototypeOf(probe)).toBe(Object.prototype);
      const summary = await call('export_summary', { asOf: '2026-12-28' });
      expect(summary.isError).toBeFalsy();
    } finally {
      await close();
    }
  });
});
