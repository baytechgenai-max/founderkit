/** The subscriptions import preview (`src/ui/subscriptions.ts`): what it shows before the scorecard changes, and its place in the Runway view. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readSubscriptionExport, subscriptionPlan } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { renderSubscriptionPreview, subscriptionPreviewModel, SUBSCRIPTION_HELP, SUBSCRIPTION_SOURCES_MENU, type PreviewBlock } from '../src/ui/subscriptions';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures');
const csv = (name: string, vendor = 'stripe') => readFileSync(path.join(FIX, vendor, name), 'utf8');
const readStripe = (text: string, name: string, opts: { currentMonth?: string; currency?: string } = {}) => readSubscriptionExport('stripe', text, name, opts);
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

describe('Subscriptions import preview', () => {
  it('shows the month roll-forward, every change with before and after, and what was left out', () => {
    const imp = readStripe(csv('subscriptions.csv'), 'subscriptions.csv', { currentMonth: '2026-07', currency: 'USD' });
    const ws = { metrics: { mrr: 500, customers: 3 } };
    const t = flat(subscriptionPreviewModel(imp, subscriptionPlan(imp, ws), { source: 'subscriptions.csv', currency: 'USD' }));
    expect(t).toContain('Jun 2026: MRR $570.00 + new $0.00 + reactivated $40.00');
    expect(t).toContain('MRR (end of month): $500.00 -> $610.00');
    expect(t).toContain('Customers (paying at the end of the month; several subscriptions count once): 3 -> 7');
    expect(t).toContain('New MRR (includes 1 reactivated customer): not set -> $40.00');
    expect(t).toContain('Not imported (4): ');
    expect(t).toContain('[import-subscriptions] [subscriptions-cancel]');
  });

  it('previews a Paddle report, a Lemon Squeezy export, a Polar export and a Recurly export with their own names and notes', () => {
    const p = readSubscriptionExport('paddle', csv('subscriptions.csv', 'paddle'), 'paddle.csv', { currentMonth: '2026-07', currency: 'USD' });
    const pt = flat(subscriptionPreviewModel(p, subscriptionPlan(p, { metrics: { mrr: 500 } }), { source: 'paddle.csv', currency: 'USD' }));
    expect(subscriptionPreviewModel(p, subscriptionPlan(p, { metrics: { mrr: 500 } }), { source: 'paddle.csv', currency: 'USD' }).some((b) => b.kind === 'p' && b.strong === 'Paddle subscriptions (paddle.csv)')).toBe(true);
    expect(pt).toContain('Jun 2026: MRR $625.00 + new $52.00 + reactivated $40.00');
    expect(pt).toContain('MRR (end of month): $500.00 -> $717.00');
    expect(pt).toContain('net of the discount');
    const l = readSubscriptionExport('lemonsqueezy', csv('subscriptions.csv', 'lemonsqueezy'), 'ls.csv', { currentMonth: '2026-07', currency: 'USD' });
    const lt = flat(subscriptionPreviewModel(l, subscriptionPlan(l, { metrics: { mrr: 500 } }), { source: 'ls.csv', currency: 'USD' }));
    expect(subscriptionPreviewModel(l, subscriptionPlan(l, { metrics: { mrr: 500 } }), { source: 'ls.csv', currency: 'USD' }).some((b) => b.kind === 'p' && b.strong === 'Lemon Squeezy subscriptions (ls.csv)')).toBe(true);
    expect(lt).toContain('MRR (end of month): $500.00 -> $570.00');
    expect(lt).toContain('updated_at date');
    const po = readSubscriptionExport('polar', csv('subscriptions.csv', 'polar'), 'polar.csv', { currentMonth: '2026-07', currency: 'USD' });
    const pblocks = subscriptionPreviewModel(po, subscriptionPlan(po, { metrics: { mrr: 500 } }), { source: 'polar.csv', currency: 'USD' });
    expect(pblocks.some((b) => b.kind === 'p' && b.strong === 'Polar subscriptions (polar.csv)')).toBe(true);
    const pot = flat(pblocks);
    expect(pot).toContain('MRR (end of month): $500.00 -> $717.00');
    expect(pot).toContain('discount in force today');
    expect(pot).toContain('[import-subscriptions]');
    const r = readSubscriptionExport('recurly', csv('subscriptions.csv', 'recurly'), 'recurly.csv', { currentMonth: '2026-07', currency: 'USD', coupons: 'list-price' });
    const rblocks = subscriptionPreviewModel(r, subscriptionPlan(r, { metrics: { mrr: 500 } }), { source: 'recurly.csv', currency: 'USD' });
    expect(rblocks.some((b) => b.kind === 'p' && b.strong === 'Recurly subscriptions (recurly.csv)')).toBe(true);
    const rt = flat(rblocks);
    expect(rt).toContain('MRR (end of month): $500.00 -> $701.50');
    expect(rt).toContain('before any coupon discount');
    expect(rt).toContain('current billing period');
    expect(rt).toContain('[import-subscriptions]');
    const rc = readSubscriptionExport('revenuecat', csv('subscriptions.csv', 'revenuecat'), 'revenuecat.csv', { currentMonth: '2026-07', currency: 'USD' });
    const rcblocks = subscriptionPreviewModel(rc, subscriptionPlan(rc, { metrics: { mrr: 500 } }), { source: 'revenuecat.csv', currency: 'USD' });
    expect(rcblocks.some((b) => b.kind === 'p' && b.strong === 'RevenueCat subscriptions (revenuecat.csv)')).toBe(true);
    const rct = flat(rcblocks);
    expect(rct).toContain('MRR (end of month): $500.00 -> $86.67');
    expect(rct).toContain('price_in_purchased_currency');
    expect(rct).toContain('[import-subscriptions]');
  });

  it('a refused export shows the reasons and no save button', () => {
    const imp = readStripe(csv('multi-currency.csv'), 'm.csv', { currentMonth: '2026-07' });
    const blocks = subscriptionPreviewModel(imp, subscriptionPlan(imp, { metrics: { mrr: 0 } }), { source: 'm.csv', currency: 'USD' });
    const t = flat(blocks);
    expect(t).toMatch(/Nothing can be imported from m\.csv[\s\S]*USD \(2\), EUR \(1\)/);
    expect(t).not.toContain('[import-subscriptions]');
  });

  it('the Runway view offers it next to the accounting import; the Metrics view points to it', () => {
    const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 0, demo: false };
    const state: State = { view: 'runway', today: '2026-12-20', month: '2026-12', workspace: sample as unknown as Workspace, draft: false };
    const html = viewRegistry.get('runway')!.render(state, ctx);
    const fin = html.indexOf("data-keep='financials'");
    const stripe = html.indexOf("data-keep='subscriptions'");
    expect(fin).toBeGreaterThan(0);
    expect(stripe).toBeGreaterThan(fin);
    expect(html.slice(fin, stripe)).not.toContain('<h2>');
    expect(html).toContain("id='sub-file'");
    expect(html).toContain("id='sub-preview'");
    // The menu offers the six sources, as option elements.
    expect(html).toContain("<option value='stripe'>Stripe</option><option value='paddle'>Paddle</option><option value='lemonsqueezy'>Lemon Squeezy</option><option value='polar'>Polar</option><option value='recurly'>Recurly</option><option value='revenuecat'>RevenueCat</option>");
    expect(SUBSCRIPTION_SOURCES_MENU.map((o) => o.value)).toEqual(['stripe', 'paddle', 'lemonsqueezy', 'polar', 'recurly', 'revenuecat']);
    expect(Object.keys(SUBSCRIPTION_HELP)).toEqual(['stripe', 'paddle', 'lemonsqueezy', 'polar', 'recurly', 'revenuecat']);
    expect(viewRegistry.get('metrics')!.render({ ...state, view: 'metrics' }, ctx)).toContain('Import from your billing system');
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
    const imp = readStripe(evil, '<b>x</b>.csv', { currentMonth: '2026-03' });
    const root = renderSubscriptionPreview(doc, subscriptionPreviewModel(imp, subscriptionPlan(imp, { metrics: { mrr: 0 } }), { source: '<b>x</b>.csv', currency: 'USD' })) as unknown as Node;
    const all: Node[] = [];
    const walk = (n: Node): void => {
      all.push(n);
      n.children.forEach(walk);
    };
    walk(root);
    expect(root.attrs).toMatchObject({ role: 'region', 'aria-label': 'Subscriptions import preview' });
    expect(all.map((n) => n.text ?? '').join(' ')).toContain('Stripe subscriptions (<b>x</b>.csv)');
    expect(all.filter((n) => n.tag === 'button').map((n) => [n.dataset.act, n.text])).toEqual([
      ['import-subscriptions', 'Save these numbers'],
      ['subscriptions-cancel', 'Cancel'],
    ]);
    expect(all.filter((n) => n.tag === 'tr').length).toBe(8);
  });
});
