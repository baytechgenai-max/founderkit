/**
 * The Stripe import preview: what a Stripe subscriptions export changes in the SaaS scorecard, the month's MRR
 * roll-forward, what it leaves out and why, shown before anything is saved. Built with DOM nodes and textContent
 * (no HTML strings): `stripePreviewModel` is pure and unit-tested (`frontend/test/stripe.preview.test.ts`),
 * `renderStripePreview` turns it into elements with the same classes as the other import previews.
 */
import { describeStripePlan, fmtCents, monthName, type StripeChange, type StripeImport, type StripePlan } from '@founderkit/core';

export type PreviewBlock =
  | { kind: 'alert'; text: string }
  | { kind: 'p'; text: string; strong?: string; muted?: boolean }
  | { kind: 'list'; title: string; items: string[] }
  | { kind: 'table'; caption: string; rows: Array<{ label: string; note?: string; now: string; after: string }> }
  | { kind: 'buttons'; buttons: Array<{ act: string; text: string }> };

const count = (c: StripeChange): boolean => c.field === 'customers' || c.field === 'newCustomers';

function value(c: StripeChange, v: number | null, currency: string): string {
  if (v === null) return 'not set';
  return count(c) ? v.toLocaleString('en-US') : fmtCents(v, currency);
}

/** The preview as plain blocks of text: what the view shows, and what the tests read. */
export function stripePreviewModel(imp: StripeImport, plan: StripePlan, opts: { source: string; currency: string; replacesSample?: boolean }): PreviewBlock[] {
  if (!imp.ok || !imp.picked) {
    return [
      { kind: 'alert', text: `Nothing can be imported from ${opts.source} as it is, and nothing was changed:` },
      { kind: 'list', title: '', items: imp.errors },
      ...(imp.notImported.length ? [{ kind: 'list' as const, title: 'Also not imported', items: imp.notImported }] : []),
      { kind: 'buttons', buttons: [{ act: 'stripe-cancel', text: 'Close' }] },
    ];
  }
  const [read, roll, nrr] = describeStripePlan(imp, plan, opts.currency);
  const blocks: PreviewBlock[] = [
    { kind: 'p', strong: `Stripe subscriptions (${opts.source})`, text: read! },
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
          { act: 'import-stripe', text: 'Save these numbers' },
          { act: 'stripe-cancel', text: 'Cancel' },
        ]
      : [{ act: 'stripe-cancel', text: 'Close' }],
  });
  return blocks;
}

/** The blocks as elements (textContent only), in a region like the other import previews. */
export function renderStripePreview(doc: Document, blocks: PreviewBlock[]): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const box = el('div', undefined, 'ocf-preview fin-preview');
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Stripe import preview');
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
      scroll.setAttribute('aria-label', 'What the Stripe import changes, scrollable');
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
