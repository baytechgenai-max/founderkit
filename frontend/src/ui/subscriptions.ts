/**
 * The subscriptions import preview (Stripe, Paddle, Lemon Squeezy, Polar, Recurly, RevenueCat): what a billing export changes in the SaaS
 * scorecard, the month's MRR roll-forward, what it leaves out and why, shown before anything is saved. Built with DOM
 * nodes and textContent (no HTML strings): `subscriptionPreviewModel` is pure and unit-tested
 * (`frontend/test/subscriptions.preview.test.ts`), `renderSubscriptionPreview` turns it into elements with the same
 * classes as the other import previews. Also the per-source help lines the import panel shows (set as text).
 */
import { describeSubscriptionPlan, fmtCents, monthName, type SubscriptionChange, type SubscriptionImport, type SubscriptionPlan, type SubscriptionSource } from '@founderkit/core';

/** The sources the import menu offers, in order, with the name shown. */
export const SUBSCRIPTION_SOURCES_MENU: Array<{ value: SubscriptionSource; label: string }> = [
  { value: 'stripe', label: 'Stripe' },
  { value: 'paddle', label: 'Paddle' },
  { value: 'lemonsqueezy', label: 'Lemon Squeezy' },
  { value: 'polar', label: 'Polar' },
  { value: 'recurly', label: 'Recurly' },
  { value: 'revenuecat', label: 'RevenueCat' },
];

/** How to get each export, and what to know about it: shown above the file chooser as text. */
export const SUBSCRIPTION_HELP: Record<SubscriptionSource, string> = {
  stripe: 'In the Stripe Dashboard open Subscriptions, choose All (not only Active), Export to CSV, and choose the file. MRR is computed month by month as Stripe defines it (trials, free and canceled subscriptions excluded).',
  paddle: 'In Paddle open Reports and create a Subscriptions report with every status and no created-at filter, then choose its CSV. Amounts are what the last paid cycle charged, without tax and after discounts. The report shows today\'s state only.',
  lemonsqueezy: 'Lemon Squeezy documents a CSV export for orders only, so choose a subscriptions CSV with the columns named as in its API: id, customer_id, status, created_at, ends_at, updated_at, renewal_interval_unit, and subtotal in cents (before tax). Totals that include tax are refused.',
  polar: 'In Polar open Sales, Subscriptions, clear the filters, choose Export CSV from the actions menu, start the date range before your first subscription, and tick Net Amount, Currency, Current Period End, Trial End, Canceled At, Ends At, Ended At and Discount as well as the default columns. Net Amount is without tax and after discounts; Amount alone may include tax and is refused.',
  recurly: 'In the Recurly admin console open Analytics > Exports, choose Subscriptions (version 7), Subscription Status All, Export On Activated and Time range All Time, Generate Export, then unzip the CSV. Set the site time zone to UTC first. Amounts are total_recurring_amount (unit_amount x quantity + add_on_amount, before coupon discounts: choose list prices), the interval is read from the current billing period, and tax-inclusive, ramp or shipping rows are refused.',
  revenuecat: 'In RevenueCat set up a Scheduled Data Export (S3, Google Cloud Storage, Azure or Email) with the Transactions feed as CSV and tick rc_original_app_user_id, store_transaction_id, renewal_number, product_duration, start_time, end_time, effective_end_time, purchased_currency, price_in_purchased_currency, is_auto_renewable, is_trial_period, is_sandbox, ownership_type and store. Each transaction counts at price_in_purchased_currency from start_time to effective_end_time; trials, one-time purchases, promotional, sandbox and family-shared rows are left out.',
};

export type PreviewBlock =
  | { kind: 'alert'; text: string }
  | { kind: 'p'; text: string; strong?: string; muted?: boolean }
  | { kind: 'list'; title: string; items: string[] }
  | { kind: 'table'; caption: string; rows: Array<{ label: string; note?: string; now: string; after: string }> }
  | { kind: 'buttons'; buttons: Array<{ act: string; text: string }> };

const count = (c: SubscriptionChange): boolean => c.field === 'customers' || c.field === 'newCustomers';

function value(c: SubscriptionChange, v: number | null, currency: string): string {
  if (v === null) return 'not set';
  return count(c) ? v.toLocaleString('en-US') : fmtCents(v, currency);
}

/** The preview as plain blocks of text: what the view shows, and what the tests read. */
export function subscriptionPreviewModel(imp: SubscriptionImport, plan: SubscriptionPlan, opts: { source: string; currency: string; replacesSample?: boolean }): PreviewBlock[] {
  if (!imp.ok || !imp.picked) {
    return [
      { kind: 'alert', text: `Nothing can be imported from ${opts.source} as it is, and nothing was changed:` },
      { kind: 'list', title: '', items: imp.errors },
      ...(imp.notImported.length ? [{ kind: 'list' as const, title: 'Also not imported', items: imp.notImported }] : []),
      { kind: 'buttons', buttons: [{ act: 'subscriptions-cancel', text: 'Close' }] },
    ];
  }
  const [read, roll, nrr] = describeSubscriptionPlan(imp, plan, opts.currency);
  const blocks: PreviewBlock[] = [
    { kind: 'p', strong: `${imp.vendor} subscriptions (${opts.source})`, text: read! },
    { kind: 'p', text: roll! },
    { kind: 'p', text: nrr!, muted: true },
  ];
  if (plan.changes.length) {
    blocks.push({
      kind: 'table',
      caption: `What the import changes in the scorecard (${monthName(imp.month!)})`,
      rows: plan.changes.map((c) => ({ label: c.label, ...(c.why ? { note: c.why } : {}), now: value(c, c.from, opts.currency), after: value(c, c.to, opts.currency) })),
    });
  } else {
    blocks.push({ kind: 'p', text: 'Nothing changes: these numbers are already saved.' });
  }
  if (opts.replacesSample) blocks.push({ kind: 'p', text: 'This is the sample company: saving replaces it with a blank workspace that has these numbers.', muted: true });
  if (imp.warnings.length) blocks.push({ kind: 'list', title: 'Check', items: imp.warnings });
  if (imp.notImported.length) blocks.push({ kind: 'list', title: `Not imported (${imp.notImported.length})`, items: imp.notImported });
  blocks.push({
    kind: 'buttons',
    buttons: plan.changes.length
      ? [
          { act: 'import-subscriptions', text: 'Save these numbers' },
          { act: 'subscriptions-cancel', text: 'Cancel' },
        ]
      : [{ act: 'subscriptions-cancel', text: 'Close' }],
  });
  return blocks;
}

/** The blocks as elements (textContent only), in a region like the other import previews. */
export function renderSubscriptionPreview(doc: Document, blocks: PreviewBlock[]): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const box = el('div', undefined, 'ocf-preview fin-preview');
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Subscriptions import preview');
  for (const b of blocks) {
    if (b.kind === 'alert') {
      const p = el('p', b.text, 'ocf-alert');
      p.setAttribute('role', 'alert');
      box.append(p);
    } else if (b.kind === 'p') {
      const p = el('p', undefined, b.muted ? 'muted' : undefined);
      if (b.strong) p.append(el('strong', b.strong), doc.createTextNode(': '));
      p.append(doc.createTextNode(b.text));
      box.append(p);
    } else if (b.kind === 'list') {
      if (b.title) {
        const p = el('p');
        p.append(el('strong', b.title), doc.createTextNode(':'));
        box.append(p);
      }
      const ul = el('ul');
      for (const item of b.items) ul.append(el('li', item));
      box.append(ul);
    } else if (b.kind === 'table') {
      const scroll = el('div', undefined, 'scroll');
      scroll.tabIndex = 0;
      scroll.setAttribute('role', 'region');
      scroll.setAttribute('aria-label', 'What the subscriptions import changes, scrollable');
      const table = el('table');
      table.append(el('caption', b.caption, 'sr-only'));
      const head = el('tr');
      for (const h of ['Field', 'Now', 'After import']) {
        const th = el('th', h);
        th.scope = 'col';
        head.append(th);
      }
      const thead = el('thead');
      thead.append(head);
      table.append(thead);
      const body = el('tbody');
      for (const r of b.rows) {
        const tr = el('tr');
        const th = el('th', r.label);
        th.scope = 'row';
        th.append(doc.createTextNode(' '), el('span', '(Metrics)', 'muted'));
        if (r.note) th.append(el('small', r.note, 'muted cell-note'));
        const after = el('td');
        after.append(el('strong', r.after));
        tr.append(th, el('td', r.now), after);
        body.append(tr);
      }
      table.append(body);
      scroll.append(table);
      box.append(scroll);
    } else {
      const bar = el('div', undefined, 'csv-bar');
      for (const btn of b.buttons) {
        const button = el('button', btn.text);
        button.dataset.act = btn.act;
        bar.append(button);
      }
      box.append(bar);
    }
  }
  return box;
}
