/**
 * "Download investor update (HTML)" and "Download investor update (Markdown)" on the investor update view: the
 * update as a file, built in the view by the same `exportInvestorUpdate` as the server's export_investor_update
 * tool. Unit-tested in `frontend/test/update-export.display.test.ts`.
 */
import { fmtNum, type InvestorUpdateExport } from '@founderkit/core';
import { esc } from './components';

/** The button block shown on the investor update view (and filled with the notes after a download). */
export function updateExportBlock(): string {
  return `<div class='ocf-export update-export' role='group' aria-label='Export the investor update'>
      <h2>Save the update as a file</h2>
      <p class='muted'>Send it, print it or keep it with your notes: the same numbers and words as the update above. HTML is one self-contained page (inline styles, no scripts, no external requests) to open in any browser or print to PDF; Markdown is plain text for an email, document or notes app.</p>
      <div class='csv-bar'>
        <button type='button' data-act='export-update-html' id='update-export-html'>Download investor update (HTML)</button>
        <button type='button' data-act='export-update-md' id='update-export-md'>Download investor update (Markdown)</button>
      </div>
      <div id='update-export-notes'></div>
    </div>`;
}

/** After a download: what the file holds and how it was handed over. */
export function updateExportNotes(e: InvestorUpdateExport, how: string): string {
  const c = e.counts;
  const n = (k: number, one: string, many = `${one}s`) => `${fmtNum(k)} ${k === 1 ? one : many}`;
  const what = e.format === 'html' ? 'One self-contained HTML file' : 'One Markdown file';
  const hint =
    e.format === 'html'
      ? 'No scripts and no external requests; open it in any browser, or print it to PDF.'
      : 'Plain text, no scripts and no external requests; open it in any Markdown editor or paste it into an email.';
  return `<div class='ocf-preview' role='region' aria-label='Investor update export notes'>
    <p><strong>${esc(e.fileName)}</strong> <span class='muted'>(${esc(how)})</span></p>
    <p>${esc(what)} for ${esc(e.period)}, as of ${esc(e.asOf)}: ${esc(n(c.numbers, 'key number'))}${e.previousPeriod ? ` with the change since ${esc(e.previousPeriod)}` : ''}, ${esc(n(c.highlights, 'highlight'))}, ${esc(n(c.lowlights, 'lowlight'))}, ${esc(n(c.goals, 'goal'))} and ${esc(n(c.asks, 'ask'))}${c.followUp ? `, and ${esc(n(c.followUp, 'follow-up'))}` : ''}.</p>
    <p class='muted'>${esc(hint)}</p>
  </div>`;
}
