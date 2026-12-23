/**
 * export_investor_update over the MCP server (round 34): the monthly investor update as one self-contained HTML
 * file (default) or a Markdown file, attached as a resource, read-only, opening the investor update view. The
 * numbers match investor_update (the same `buildInvestorUpdate`); text is escaped; empty sections say so.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { periodLabel, type UpdateNarrative } from '@founderkit/core';
import { createFounderKitServer } from '../src/server';
import { Store, isoDate, type Workspace } from '../src/store';
import { summarize } from '../src/summaries';

type Result = {
  isError?: boolean;
  content: Array<{ type?: string; text?: string; resource?: { uri?: string; mimeType?: string; text?: string; blob?: string } }>;
  structuredContent?: any;
};

const roots: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-update-export-'));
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
  const client = new Client({ name: 'update-export-test', version: '0.0.0' });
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
const htmlText = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const prevMonth = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

describe('export_investor_update over MCP', () => {
  it('attaches the sample investor update as one text/html file and opens the update view', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await call('founder_dashboard'); // the sample, in memory
      const today = isoDate();
      const month = today.slice(0, 7);
      const prev = prevMonth(month);
      const res = await call('export_investor_update', { asOf: today });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({
        view: 'update',
        today,
        updateExport: {
          fileName: `lumen-labs-sample-investor-update-${month}.html`,
          format: 'html',
          asOf: today,
          month,
          period: periodLabel(month),
          previousPeriod: periodLabel(prev),
          counts: { numbers: 8, highlights: 0, lowlights: 0, goals: 0, asks: 0, followUp: 0 },
        },
      });
      expect(res.structuredContent.updateExport.bytes).toBeGreaterThan(4000);
      const note = res.content[0].text as string;
      expect(note).toContain('This is the bundled sample company');
      expect(note).toContain(`Investor update lumen-labs-sample-investor-update-${month}.html, for ${periodLabel(month)} (as of ${today})`);
      expect(note).toContain('one self-contained HTML file (inline CSS, no scripts, no external requests)');
      expect(note).toContain('Download investor update (HTML)');
      expect(note).toContain('FounderKit: Lumen Labs (sample)');
      const r = resourceOf(res)!;
      expect(r.uri).toBe(`file:///lumen-labs-sample-investor-update-${month}.html`);
      expect(r.mimeType).toBe('text/html');
      expect(r.blob).toBeUndefined();
      const html = r.text as string;
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).toContain('<h1>Lumen Labs (sample)</h1>');
      expect(html).toContain(`Investor update · ${periodLabel(month)}`);
      expect(html).toContain(`Change since our ${periodLabel(prev)} update.`);
      expect(html).toContain('<tr><th scope="row">Cash in bank</th><td>$1.45M</td><td>$1.58M</td><td class="bad">-$130K, -8.2%</td></tr>');
      expect(html).toContain('<tr><th scope="row">Net burn</th><td>$111K/month</td>');
      expect(html).toContain('<tr><th scope="row">Runway</th><td>13.3 months, cash out in January 2028</td>');
      expect(html).toContain('<tr><th scope="row">MRR</th><td>$42K</td><td>$37.6K</td><td class="good">+$4,400, +11.7%</td></tr>');
      expect(html).toContain('<p class="muted">None added yet.</p>');
      expect(html).toContain(`Generated by FounderKit on ${today}`);
      expect(html).not.toMatch(/<script|<link|\bsrc\s*=|\bhref\s*=|url\s*\(|https?:\/\//i);
      // Nothing was written to disk (the sample stays in memory).
      expect(existsSync(path.join(home, 'workspace.json'))).toBe(false);
    } finally {
      await close();
    }
  });

  it('uses the same numbers as investor_update for the sample company', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      const dash = await call('founder_dashboard');
      const ws = dash.structuredContent.workspace as Workspace;
      const today = isoDate();
      const month = today.slice(0, 7);
      const summaryText = summarize('update', ws, today, 'workspace.json');
      const draftText = summaryText.split('"""')[1]!.trim();
      const numberLines = draftText.split('\n').filter((l) => l.startsWith('- '));
      expect(numberLines.length).toBe(8);
      expect(numberLines[0]).toBe('- Cash in bank: $1.45M (-$130K, -8.2%)');
      expect(draftText).toContain('- MRR: $42K (+$4,400, +11.7%)');

      const tool = await call('investor_update');
      expect(tool.isError).toBeFalsy();
      expect(tool.content[0].text).toContain('- Cash in bank: $1.45M (-$130K, -8.2%)');

      const res = await call('export_investor_update', { asOf: today, month });
      const text = htmlText(resourceOf(res)!.text as string);
      for (const line of numberLines) {
        const m = /^- (.*?): (.*)$/.exec(line)!;
        const label = m[1]!;
        let now = m[2]!;
        let change: string | null = null;
        if (now.endsWith(')')) {
          const at = now.lastIndexOf(' (');
          if (at > 0) {
            change = now.slice(at + 2, -1);
            now = now.slice(0, at);
          }
        }
        expect(text, label).toContain(label);
        expect(text, now).toContain(now);
        if (change && change !== 'no change') expect(text, change).toContain(change);
      }
      // The exact figures the sample company shows in the update.
      for (const s of ['$1.45M', '$111K/month', '13.3 months, cash out in January 2028', '$42K', '+$4,400, +11.7%', '11.7%', '84', '2.08x', '$1M committed of $6M (17%)', '+$750K committed']) {
        expect(text).toContain(s);
      }
    } finally {
      await close();
    }
  });

  it('writes Markdown when format is markdown (text/markdown resource, .md file)', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await call('founder_dashboard');
      const res = await call('export_investor_update', { format: 'markdown', asOf: '2026-12-24', month: '2026-12' });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toMatchObject({
        view: 'update',
        updateExport: {
          fileName: 'lumen-labs-sample-investor-update-2026-12.md',
          format: 'markdown',
          asOf: '2026-12-24',
          month: '2026-12',
          period: 'December 2026',
          counts: { numbers: 8, highlights: 0, lowlights: 0, goals: 0, asks: 0, followUp: 0 },
        },
      });
      const note = res.content[0].text as string;
      expect(note).toContain('one Markdown file (plain text, no scripts, no external requests)');
      expect(note).toContain('Download investor update (Markdown)');
      const r = resourceOf(res)!;
      expect(r.uri).toBe('file:///lumen-labs-sample-investor-update-2026-12.md');
      expect(r.mimeType).toBe('text/markdown');
      const md = r.text as string;
      expect(md).toContain('# Lumen Labs (sample) — Investor update, December 2026');
      expect(md).toContain('| Figure | Now | November 2026 | Change |');
      expect(md).toContain('| Cash in bank | $1.45M | $1.58M | -$130K, -8.2% |');
      expect(md).toContain('| MRR | $42K | $37.6K | +$4,400, +11.7% |');
      expect(md).toContain('## Highlights\n\nNone added yet.');
      expect(md).toContain('## Asks\n\nNone added yet.');
      expect(md).toContain('Generated by FounderKit on 2026-12-24. Planning model, not legal or tax advice.');
      expect(md).not.toMatch(/<script|<link|\bsrc\s*=|\bhref\s*=|https?:\/\//i);
    } finally {
      await close();
    }
  });

  it('defaults format to html, asOf to today and month to the month of asOf', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await call('founder_dashboard');
      const today = isoDate();
      const month = today.slice(0, 7);
      const res = await call('export_investor_update');
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent.updateExport).toMatchObject({ format: 'html', asOf: today, month, fileName: `lumen-labs-sample-investor-update-${month}.html` });
      expect(resourceOf(res)!.uri).toBe(`file:///lumen-labs-sample-investor-update-${month}.html`);
      expect(resourceOf(res)!.text).toContain(`Generated by FounderKit on ${today}`);

      const jan = await call('export_investor_update', { asOf: '2027-01-05' });
      expect(jan.structuredContent.updateExport).toMatchObject({ asOf: '2027-01-05', month: '2027-01', period: 'January 2027' });
      expect(resourceOf(jan)!.uri).toBe('file:///lumen-labs-sample-investor-update-2027-01.html');

      const feb = await call('export_investor_update', { asOf: '2026-12-24', month: '2027-02' });
      expect(feb.structuredContent.updateExport).toMatchObject({ asOf: '2026-12-24', month: '2027-02', period: 'February 2027' });
      expect(resourceOf(feb)!.uri).toBe('file:///lumen-labs-sample-investor-update-2027-02.html');
      expect(resourceOf(feb)!.text).toContain('Investor update · February 2027');
    } finally {
      await close();
    }
  });

  it('refuses malformed dates and months and unknown fields, naming the field', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      const bad = await call('export_investor_update', { asOf: '2026-02-30' });
      expect(bad.isError).toBe(true);
      expect(bad.content[0].text).toContain('asOf');
      expect(bad.content[0].text).toContain('Not a calendar date');
      const slash = await call('export_investor_update', { asOf: '2026/12/24' });
      expect(slash.isError).toBe(true);
      expect(slash.content[0].text).toContain('Use YYYY-MM-DD');
      const old = await call('export_investor_update', { asOf: '1800-01-01' });
      expect(old.isError).toBe(true);
      expect(old.content[0].text).toContain('Use a date from 1970-01-01 to 2100-12-31');
      const badMonth = await call('export_investor_update', { month: '2026-13' });
      expect(badMonth.isError).toBe(true);
      expect(badMonth.content[0].text).toContain('month');
      expect(badMonth.content[0].text).toContain('Use YYYY-MM');
      const shortMonth = await call('export_investor_update', { month: '2026-1' });
      expect(shortMonth.isError).toBe(true);
      expect(shortMonth.content[0].text).toContain('Use YYYY-MM');
      const oldMonth = await call('export_investor_update', { month: '1800-01' });
      expect(oldMonth.isError).toBe(true);
      expect(oldMonth.content[0].text).toContain('Use a month from 1970-01 to 2100-12');
      const badFormat = await call('export_investor_update', { format: 'pdf' });
      expect(badFormat.isError).toBe(true);
      expect(badFormat.content[0].text).toContain('format');
      const unknown = await call('export_investor_update', { pdf: true });
      expect(unknown.isError).toBe(true);
      expect(unknown.content[0].text).toContain('Unknown field pdf');
    } finally {
      await close();
    }
  });

  it('handles an empty workspace and escapes <script> in the company name and highlights', async () => {
    const home = tmp();
    const { call, close } = await connect(home);
    try {
      await call('reset_workspace', { mode: 'empty' });
      await call('set_company_profile', { name: '<script>alert(1)</script> Co' });
      await call('investor_update', { highlights: ['Shipped <script>alert(2)</script> & <b>bold</b>'], lowlights: ['Lost <b>a pilot</b>'] });
      const before = readFileSync(path.join(home, 'workspace.json'), 'utf8');
      const res = await call('export_investor_update', { asOf: '2026-12-24', month: '2026-12' });
      expect(res.isError).toBeFalsy();
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
      expect(res.structuredContent.updateExport.counts).toEqual({ numbers: 4, highlights: 1, lowlights: 1, goals: 0, asks: 0, followUp: 0 });
      expect(res.structuredContent.updateExport.previousPeriod).toBeNull();
      const note = res.content[0].text as string;
      expect(note).not.toContain('bundled sample company');
      expect(note).toContain('no earlier update to compare with');
      const html = resourceOf(res)!.text as string;
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toContain('<b>bold</b>');
      expect(html).not.toContain('<b>a pilot</b>');
      expect(html).toContain('<h1>&#60;script&#62;alert(1)&#60;/script&#62; Co</h1>');
      expect(html).toContain('<li>Shipped &#60;script&#62;alert(2)&#60;/script&#62; &#38; &#60;b&#62;bold&#60;/b&#62;</li>');
      expect(html).toContain('No earlier update is recorded, so there is nothing to compare with yet.');
      expect(html).toContain('<p class="muted">None added yet.</p>');
      expect(html).toContain('Generated by FounderKit on 2026-12-24');
      expect(html).not.toMatch(/NaN|undefined|Infinity/);

      const mdRes = await call('export_investor_update', { format: 'markdown', asOf: '2026-12-24', month: '2026-12' });
      const md = resourceOf(mdRes)!.text as string;
      expect(md).not.toMatch(/<script/i);
      expect(md).not.toContain('<b>');
      expect(md).toContain('# &lt;script&gt;alert(1)&lt;/script&gt; Co — Investor update, December 2026');
      expect(md).toContain('- Shipped &lt;script&gt;alert(2)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;');
      expect(md).toContain('None added yet.');
      expect(md).not.toMatch(/NaN|undefined|Infinity/);
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
    } finally {
      await close();
    }
  });

  it('exports a saved draft with its words and follow-ups, matching investor_update; read-only', async () => {
    const home = tmp();
    const { call, close, store } = await connect(home);
    try {
      const dash = await call('founder_dashboard');
      const sample = dash.structuredContent.workspace as Workspace;
      const sent = sample.updates!.sent[0]!;
      const draft: UpdateNarrative = {
        highlights: ['Closed Globex for $120K ARR'],
        lowlights: ['A pilot slipped to Q1'],
        goals: ['Ship SSO'],
        asks: ['Intros to heads of finance'],
        signoff: 'Maya',
        followUp: [
          { kind: 'goal', number: 1, status: 'done', note: 'Sarah starts January 4' },
          { kind: 'ask', number: 1, status: 'done' },
        ],
      };
      await store.update((w) => {
        w.isSample = false;
        w.updates = { draft, sent: [sent] };
      });
      const today = isoDate();
      const month = today.slice(0, 7);
      const update = await call('investor_update');
      const updateText = update.content[0].text as string;
      expect(updateText).toContain('Draft text (what the founder will send)');
      expect(updateText).toContain('- Closed Globex for $120K ARR');
      expect(updateText).toContain('- Hire our first account executive by January: done. Sarah starts January 4');

      const before = readFileSync(path.join(home, 'workspace.json'), 'utf8');
      const res = await call('export_investor_update', { asOf: today, month });
      expect(res.isError).toBeFalsy();
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
      expect(res.structuredContent.updateExport.counts).toEqual({ numbers: 8, highlights: 1, lowlights: 1, goals: 1, asks: 1, followUp: 2 });
      const html = resourceOf(res)!.text as string;
      const text = htmlText(html);
      expect(text).toContain('Closed Globex for $120K ARR');
      expect(text).toContain('A pilot slipped to Q1');
      expect(text).toContain('Ship SSO');
      expect(text).toContain('Intros to heads of finance');
      expect(text).toContain('Hire our first account executive by January: done. Sarah starts January 4');
      expect(text).toContain('Intros to heads of finance at mid-market logistics companies: answered');
      expect(text).toContain('Thank you, Maya');
      expect(text).toContain('Cash in bank $1.45M $1.58M -$130K, -8.2%');
      expect(text).toContain('MRR $42K $37.6K +$4,400, +11.7%');

      const mdRes = await call('export_investor_update', { format: 'markdown', asOf: today, month });
      const md = resourceOf(mdRes)!.text as string;
      expect(md).toContain('- Closed Globex for $120K ARR');
      expect(md).toContain(`## Goals from our ${sent.period} update\n\n- Hire our first account executive by January: done. Sarah starts January 4`);
      expect(md).toContain('| MRR | $42K | $37.6K | +$4,400, +11.7% |');
      expect(md).toContain('**Maya**');
      expect(readFileSync(path.join(home, 'workspace.json'), 'utf8')).toBe(before);
    } finally {
      await close();
    }
  });
});
