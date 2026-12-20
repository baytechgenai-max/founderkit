/** The financials import preview shown before the runway and MRR are changed (`src/ui/financials.ts`), and its place in the Runway view. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { financialsPlan, readFinancials } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { financialsPreviewHtml } from '../src/ui/financials';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures', 'financials');
const file = (name: string) => ({ name, text: readFileSync(path.join(FIX, name), 'utf8') });
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('financials import preview', () => {
  it('lists every change with before and after, the reason for payroll and gross margin, and what was left out', () => {
    const imp = readFinancials([file('xero-profit-and-loss.csv'), file('xero-balance-sheet.csv')]);
    const ws = { runway: { cash: 50_000, monthlyRevenue: 20_000, monthlyPayroll: 25_000, monthlyOpex: 4_000 }, metrics: { mrr: 0 } };
    const html = financialsPreviewHtml(imp, financialsPlan(imp, ws), { source: '2 files', currency: 'GBP' });
    const t = text(html);
    expect(t).toContain('Xero Profit and Loss, Xero Balance Sheet');
    expect(t).toContain('Using Dec 2026');
    expect(t).toContain('Cash in bank today £50K £224K');
    expect(t).toContain('Monthly revenue (all sources) £20K £28.4K');
    expect(t).toContain('Gross margin from cost of sales: (28,400.00 - 3,120.00) / 28,400.00 100% 89.01%');
    expect(t).toContain('Fully loaded monthly payroll salaries are part of the imported costs; kept, they would be counted twice £25K £0');
    expect(html).toContain("data-act='import-financials'");
  });

  it('a file it cannot read shows the reason and no save button', () => {
    const imp = readFinancials([file('qbo-profit-and-loss-year-total.csv')]);
    const html = financialsPreviewHtml(imp, financialsPlan(imp, { runway: { cash: 0 }, metrics: { mrr: 0 } }), { source: 'pl.csv', currency: 'USD' });
    expect(text(html)).toMatch(/Nothing can be imported from pl\.csv.*covers more than one month/);
    expect(html).not.toContain("data-act='import-financials'");
  });

  it('the Runway view offers the import next to its assumptions', () => {
    const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 0, demo: false };
    const state: State = { view: 'runway', today: '2026-12-20', month: '2026-12', workspace: sample as unknown as Workspace, draft: false };
    const html = viewRegistry.get('runway')!.render(state, ctx);
    expect(html).toContain('Import from your accounting tool (QuickBooks, Xero or a CSV)');
    expect(html).toContain("id='fin-file'");
    expect(html).toContain("id='fin-preview'");
  });
});
