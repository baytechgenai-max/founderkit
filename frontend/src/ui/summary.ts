/**
 * "Download company summary (HTML)": a printable one-page summary as one self-contained HTML file (inline
 * CSS, no scripts, no external requests), built in the view by the same `exportSummaryHtml` as the server's
 * export_summary tool. Unit-tested in `frontend/test/summary-export.display.test.ts`.
 */
import { fmtNum, type SummaryHtmlExport } from '@founderkit/core';
import { esc } from './components';

/** The button block shown on the overview view (and filled with the notes after a download). */
export function summaryExportBlock(): string {
  return `<div class='ocf-export summary-export' role='group' aria-label='Export a company summary'>
      <h2>Print or save a company summary</h2>
      <p class='muted'>A printable one-page summary as a single HTML file (inline styles, no scripts, no external requests): ownership, the option pool, the latest round, runway and the key metrics. Open it in any browser, or print it to PDF.</p>
      <div class='csv-bar'>
        <button data-act='export-summary' id='summary-export'>Download company summary (HTML)</button>
      </div>
      <div id='summary-export-notes'></div>
    </div>`;
}

/** After "Download company summary (HTML)": what the file holds and how it was handed over. */
export function summaryExportHtml(e: SummaryHtmlExport, how: string): string {
  const c = e.counts;
  const n = (k: number, one: string, many = `${one}s`) => `${fmtNum(k)} ${k === 1 ? one : many}`;
  return `<div class='ocf-preview' role='region' aria-label='Company summary export notes'>
    <p><strong>${esc(e.fileName)}</strong> <span class='muted'>(${esc(how)})</span></p>
    <p>One self-contained HTML file, as of ${esc(e.asOf)}: ${esc(n(c.ownershipRows, 'ownership row'))}${e.roundName ? ` after ${esc(e.roundName)}` : ''}, the option pool, ${e.roundName ? `the ${esc(e.roundName)} round` : 'no priced round'}, runway and ${esc(n(c.metrics, 'key metric'))}.</p>
    <p class='muted'>No scripts and no external requests; open it in any browser, or print it to PDF.</p>
  </div>`;
}
