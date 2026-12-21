/** The Stripe import preview (`src/ui/stripe.ts`): what it shows before the scorecard changes, and its place in the Runway view. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readStripeSubscriptions, stripePlan } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { renderStripePreview, stripePreviewModel, type PreviewBlock } from '../src/ui/stripe';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures', 'stripe');
const csv = (name: string) => readFileSync(path.join(FIX, name), 'utf8');
const flat = (blocks: PreviewBlock[]): string =>
  blocks
    .map((b) =>
      b.kind === 'table'
        ? b.rows.map((r) => `${r.label}${r.note ? ` (${r.note})` : ''}: ${r.now} -> ${r.after}`).join('\n')
        : b.kind === 'list'
          ? `${b.title}: ${b.items.join(' | ')}`
          : b.kind === 'buttons'
            ? b.buttons.map((x) => `[${x.act}]`).join(' ')
            : b.text,
    )
    .join('\n');

describe('Stripe import preview', () => {
  it('shows the month roll-forward, every change with before and after, and what was left out', () => {
    const imp = readStripeSubscriptions(csv('subscriptions.csv'), 'subscriptions.csv', { currentMonth: '2026-07', currency: 'USD' });
    const ws = { metrics: { mrr: 500, customers: 3 } };
    const t = flat(stripePreviewModel(imp, stripePlan(imp, ws), { source: 'subscriptions.csv', currency: 'USD' }));
    expect(t).toContain('Jun 2026: MRR $570.00 + new $0.00 + reactivated $40.00');
    expect(t).toContain('MRR (end of month): $500.00 -> $610.00');
    expect(t).toContain('Customers (paying at the end of the month; several subscriptions count once): 3 -> 7');
    expect(t).toContain('New MRR (includes 1 reactivated customer): not set -> $40.00');
    expect(t).toContain('Not imported (4): ');
    expect(t).toContain('[import-stripe] [stripe-cancel]');
  });

  it('a refused export shows the reasons and no save button', () => {
    const imp = readStripeSubscriptions(csv('multi-currency.csv'), 'm.csv', { currentMonth: '2026-07' });
    const blocks = stripePreviewModel(imp, stripePlan(imp, { metrics: { mrr: 0 } }), { source: 'm.csv', currency: 'USD' });
    const t = flat(blocks);
    expect(t).toMatch(/Nothing can be imported from m\.csv[\s\S]*USD \(2\), EUR \(1\)/);
    expect(t).not.toContain('[import-stripe]');
  });

  it('the Runway view offers it next to the accounting import; the Metrics view points to it', () => {
    const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 0, demo: false };
    const state: State = { view: 'runway', today: '2026-12-20', month: '2026-12', workspace: sample as unknown as Workspace, draft: false };
    const html = viewRegistry.get('runway')!.render(state, ctx);
    const fin = html.indexOf("data-keep='financials'");
    const stripe = html.indexOf("data-keep='stripe'");
    expect(fin).toBeGreaterThan(0);
    expect(stripe).toBeGreaterThan(fin);
    expect(html.slice(fin, stripe)).not.toContain('<h2>');
    expect(html).toContain("id='stripe-file'");
    expect(html).toContain("id='stripe-preview'");
    expect(viewRegistry.get('metrics')!.render({ ...state, view: 'metrics' }, ctx)).toContain('Import from Stripe');
  });

  it('renders as elements with text only (no HTML is parsed): a visitor-named subscription stays text', () => {
    // A minimal document: elements keep their children; nothing here can parse HTML.
    type Node = { tag: string; text?: string; children: Node[]; className?: string; dataset: Record<string, string>; attrs: Record<string, string> };
    const make = (tag: string): Node & Record<string, unknown> => {
      const n: Node & Record<string, unknown> = { tag, children: [], dataset: {}, attrs: {} };
      n.append = (...kids: Node[]) => void n.children.push(...kids);
      n.setAttribute = (k: string, v: string) => void (n.attrs[k] = v);
      Object.defineProperty(n, 'textContent', { set: (v: string) => void (n.text = v) });
      return n;
    };
    const doc = { createElement: make, createTextNode: (t: string) => ({ tag: '#text', text: t, children: [], dataset: {}, attrs: {} }) } as unknown as Document;
    const evil = 'id,Customer ID,Status,Currency,Interval,Amount,Created (UTC)\n<img src=x onerror=alert(1)>,cus_1,active,usd,month,10.00,2026-01-01\n';
    const imp = readStripeSubscriptions(evil, '<b>x</b>.csv', { currentMonth: '2026-03' });
    const root = renderStripePreview(doc, stripePreviewModel(imp, stripePlan(imp, { metrics: { mrr: 0 } }), { source: '<b>x</b>.csv', currency: 'USD' })) as unknown as Node;
    const all: Node[] = [];
    const walk = (n: Node): void => {
      all.push(n);
      n.children.forEach(walk);
    };
    walk(root);
    expect(root.attrs).toMatchObject({ role: 'region', 'aria-label': 'Stripe import preview' });
    expect(all.map((n) => n.text ?? '').join(' ')).toContain('Stripe subscriptions (<b>x</b>.csv)');
    expect(all.filter((n) => n.tag === 'button').map((n) => [n.dataset.act, n.text])).toEqual([
      ['import-stripe', 'Save these numbers'],
      ['stripe-cancel', 'Cancel'],
    ]);
    expect(all.filter((n) => n.tag === 'tr').length).toBe(8);
  });
});
