/**
 * The financials import preview: what an accounting export (QuickBooks Online or Xero Profit and Loss and
 * Balance Sheet, or a month-by-row CSV) will change in the runway and metrics, what it leaves out and why,
 * shown before anything is saved. Pure (HTML strings from `readFinancials` and `financialsPlan`), unit-tested
 * in `frontend/test/financials.preview.test.ts`.
 */
import { fmtMoney, monthName, type FinancialsChange, type FinancialsImport, type FinancialsPlan } from '@founderkit/core';
import { esc } from './components';

const list = (items: string[]): string => `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

function value(c: FinancialsChange, v: number | null, currency: string): string {
  if (v === null) return 'not set';
  return c.field === 'grossMarginPct' ? `${Number(v.toFixed(2))}%` : fmtMoney(v, currency);
}

const KIND: Record<string, string> = { 'profit-and-loss': 'Profit and Loss', 'balance-sheet': 'Balance Sheet', monthly: 'monthly CSV' };

export function financialsPreviewHtml(imp: FinancialsImport, plan: FinancialsPlan, opts: { source: string; currency: string; replacesSample?: boolean }): string {
  const parts: string[] = [`<div class='ocf-preview fin-preview' role='region' aria-label='Financials import preview'>`];
  if (!imp.ok) {
    parts.push(
      `<p class='ocf-alert' role='alert'>Nothing can be imported from ${esc(opts.source)} as it is, and nothing was changed:</p>`,
      list(imp.errors),
      ...(imp.notImported.length ? [`<p><strong>Also not imported</strong>:</p>`, list(imp.notImported)] : []),
      `<div class='csv-bar'><button data-act='financials-cancel'>Close</button></div></div>`,
    );
    return parts.join('');
  }
  const read = imp.files.map((f) => `${f.source} ${KIND[f.kind ?? ''] ?? ''}`.trim()).join(', ');
  parts.push(
    `<p><strong>${esc(read)}</strong> <span class='muted'>(${esc(opts.source)})</span>: ${imp.months.length} month${imp.months.length === 1 ? '' : 's'}, ${esc(monthName(imp.months[0]!.month))} to ${esc(monthName(imp.months[imp.months.length - 1]!.month))}. Using <strong>${esc(monthName(imp.month!))}</strong>.</p>`,
  );
  if (plan.changes.length) {
    const rows = plan.changes
      .map(
        (c) =>
          `<tr><th scope='row'>${esc(c.label)}${c.section === 'metrics' ? ' <span class=\'muted\'>(Metrics)</span>' : ''}${c.why ? `<small class='muted cell-note'>${esc(c.why)}</small>` : ''}</th><td>${esc(value(c, c.from, opts.currency))}</td><td><strong>${esc(value(c, c.to, opts.currency))}</strong></td></tr>`,
      )
      .join('');
    parts.push(
      `<div class='scroll' tabindex='0' role='region' aria-label='What the import changes, scrollable'><table><caption class='sr-only'>What the import changes</caption><thead><tr><th scope='col'>Field</th><th scope='col'>Now</th><th scope='col'>After import</th></tr></thead><tbody>${rows}</tbody></table></div>`,
    );
  } else {
    parts.push(`<p>Nothing changes: these numbers are already saved.</p>`);
  }
  if (opts.replacesSample) parts.push(`<p class='muted'>This is the sample company: saving replaces it with a blank workspace that has these numbers.</p>`);
  if (imp.warnings.length) parts.push(`<p><strong>Check</strong>:</p>`, list(imp.warnings));
  if (imp.notImported.length) parts.push(`<p><strong>Not imported</strong> (${imp.notImported.length}):</p>`, list(imp.notImported));
  parts.push(
    plan.changes.length
      ? `<div class='csv-bar'><button data-act='import-financials'>Save these numbers</button><button data-act='financials-cancel'>Cancel</button></div></div>`
      : `<div class='csv-bar'><button data-act='financials-cancel'>Close</button></div></div>`,
  );
  return parts.join('');
}
