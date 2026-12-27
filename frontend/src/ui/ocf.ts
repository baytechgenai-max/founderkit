/**
 * The OCF import preview: what an Open Cap Table Format package will put in the cap table,
 * what it leaves out and why, and what it assumed, shown before anything is replaced.
 * Pure (HTML strings from `importOcf`'s result), unit-tested in `frontend/test/ocf.preview.test.ts`.
 */
import { fmtMoney, fmtNum, type OcfExport, type OcfImport } from '@founderkit/core';
import { esc } from './components';

/** Why this import cannot be saved into this workspace, or null when it can. */
export function ocfBlocker(r: OcfImport, workspaceCurrency: string, canAsk?: boolean): string | null {
  if (!r.ok) return 'This package cannot be imported as it is: see the problems below. Nothing was changed.';
  if (r.currency && r.currency.toUpperCase() !== (workspaceCurrency || 'USD').toUpperCase()) {
    const how = canAsk === false ? '' : ' (ask the assistant)';
    return `The package is in ${r.currency} and this workspace is in ${workspaceCurrency || 'USD'}. Change the company currency to ${r.currency} first${how}, then choose the files again.`;
  }
  return null;
}

const list = (items: string[]): string => `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

export function ocfPreviewHtml(r: OcfImport, opts: { source: string; workspaceCurrency: string; existingHolders: number; canAsk?: boolean }): string {
  const cur = r.currency ?? opts.workspaceCurrency ?? 'USD';
  const head = [r.issuer ?? 'OCF package', r.asOf ? `as of ${r.asOf}` : null, r.version ? `OCF ${r.version}` : null].filter(Boolean).join(' · ');
  const blocker = ocfBlocker(r, opts.workspaceCurrency, opts.canAsk);
  const parts: string[] = [`<div class='ocf-preview' role='region' aria-label='OCF import preview'>`, `<p><strong>${esc(head)}</strong> <span class='muted'>(${esc(opts.source)})</span></p>`];
  if (!r.ok) {
    parts.push(`<p class='ocf-alert' role='alert'>${esc(blocker!)}</p>`, list(r.errors), `<div class='csv-bar'><button data-act='ocf-cancel'>Close</button></div></div>`);
    return parts.join('');
  }
  const t = r.totals;
  parts.push(
    `<p>Will import <strong>${t.holderRows}</strong> shareholder row${t.holderRows === 1 ? '' : 's'} (${fmtNum(t.shares)} shares), ` +
      `<strong>${fmtNum(t.options)}</strong> granted options, an unissued pool of <strong>${t.pool === null ? 'unknown (saved as 0)' : fmtNum(t.pool)}</strong> ` +
      `<strong>${t.safes}</strong> SAFE${t.safes === 1 ? '' : 's'}${t.safes ? ` (${esc(fmtMoney(t.safeAmount, cur))})` : ''} ` +
      `and <strong>${t.notes}</strong> convertible note${t.notes === 1 ? '' : 's'}${t.notes ? ` (${esc(fmtMoney(t.noteAmount, cur))} principal)` : ''}. ` +
      `Fully diluted before SAFEs and notes convert: ${fmtNum(t.fullyDiluted)} shares.</p>`,
  );
  if (t.classes.length) {
    const rows = t.classes
      .map(
        (c) =>
          `<tr><th scope='row'>${esc(c.name)}</th><td>${c.type === 'PREFERRED' ? 'Preferred' : 'Common'}</td><td>${fmtNum(c.shares)}${c.asConverted !== c.shares ? ` <span class='muted'>(${fmtNum(c.asConverted)} as converted)</span>` : ''}</td><td>${c.holders}</td><td>${c.type === 'PREFERRED' ? esc(fmtMoney(c.invested, cur)) : '–'}</td></tr>`,
      )
      .join('');
    parts.push(`<div class='scroll' tabindex='0' role='region' aria-label='Imported stock classes, scrollable'><table><caption class='sr-only'>Stock classes in the package</caption><thead><tr><th scope='col'>Class</th><th scope='col'>Type</th><th scope='col'>Shares</th><th scope='col'>Holders</th><th scope='col'>Paid</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  }
  const notModelled = r.excluded.filter((e) => e.kind !== 'missing-security');
  const missing = r.excluded.filter((e) => e.kind === 'missing-security');
  if (notModelled.length) {
    parts.push(`<p><strong>Not imported</strong> (${notModelled.length}${t.excludedShares ? `, ${fmtNum(t.excludedShares)} shares` : ''}):</p>`, list(notModelled.map((e) => e.text)));
  }
  if (missing.length) {
    parts.push(
      `<p><strong>Check by hand</strong> (${missing.length}${t.missingShares ? `, ${fmtNum(t.missingShares)} shares` : ''}): transactions name securities the package does not contain.</p>`,
      list(missing.map((e) => e.text)),
    );
  }
  if (r.notes.length) parts.push(`<details class='detail'><summary>Read this way (${r.notes.length})</summary>${list(r.notes)}</details>`);
  if (blocker) {
    parts.push(`<p class='ocf-alert' role='alert'>${esc(blocker)}</p><div class='csv-bar'><button data-act='ocf-cancel'>Close</button></div></div>`);
    return parts.join('');
  }
  const replaces = opts.existingHolders > 0 ? `Replaces your ${opts.existingHolders} shareholder${opts.existingHolders === 1 ? '' : 's'}, options, pool, SAFEs and notes` : 'Sets the shareholders, options, pool, SAFEs and notes';
  parts.push(
    `<p class='muted'>${replaces}. A priced round you model is kept.</p>`,
    `<div class='csv-bar'><button data-act='import-ocf'>Replace cap table</button><button data-act='ocf-cancel'>Cancel</button></div></div>`,
  );
  return parts.join('');
}

/** After "Download OCF package": what the file holds, what OCF could not carry, and what was filled in. */
export function ocfExportHtml(e: OcfExport, how: string): string {
  const c = e.counts;
  const n = (k: number, one: string, many = `${one}s`) => `${fmtNum(k)} ${k === 1 ? one : many}`;
  return `<div class='ocf-preview' role='region' aria-label='OCF export notes'>
    <p><strong>${esc(e.fileName)}</strong> <span class='muted'>(${esc(how)})</span></p>
    <p>OCF ${esc(e.version)}, as of ${esc(e.asOf)}: ${esc(n(c.stakeholders, 'stakeholder'))}, ${esc(n(c.stockClasses, 'stock class', 'stock classes'))}, ${esc(n(c.stockIssuances, 'stock issuance'))}, ${c.optionGrants ? 'the options granted' : 'no options'}, ${esc(n(c.safes, 'SAFE'))}, ${esc(n(c.notes, 'convertible note'))}.</p>
    <p><strong>Not carried by OCF</strong> (only in comments, or not at all):</p>${list(e.notCarried)}
    <p><strong>Filled in</strong> because OCF requires it and FounderKit does not record it:</p>${list(e.assumed)}
    <p class='muted'>The same notes are in the package's manifest (comments). Importing it back here gives the same cap table.</p>
  </div>`;
}
