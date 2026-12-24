/**
 * The draft term sheet panel: when the assistant calls `term_sheet_draft`, the cap table view shows the draft it
 * made — the round numbers, the ownership table before and after, the key terms with their plain-English notes, the
 * warnings, and the whole Markdown in a copyable block (Copy Markdown, and Download .md through the view's export
 * actions). The notes come from `termSheetKeyTermNotes` in @founderkit/core, the same function that writes the
 * Markdown, so the panel and the document say the same thing.
 *
 * The payload is read strictly: a malformed result (or another tool's result, or a text-only result with no
 * structuredContent) never reaches the panel and leaves the view as it was. Unit-tested in
 * `frontend/test/term-sheet-panel.test.ts`.
 */
import {
  ANTI_DILUTION_TYPES,
  fmtMoney,
  fmtNum,
  fmtPct,
  fmtSharePrice,
  termSheetKeyTermNotes,
  type AntiDilution,
  type CapRowKind,
  type PayToPlay,
  type TermSheetKeyTerms,
  type TermSheetOwnershipRow,
  type TermSheetRoundNumbers,
} from '@founderkit/core';
import { registerAction, type ActionApi } from './actions';
import { esc, tile } from './components';

/** The draft fields the `term_sheet_draft` result carries (structuredContent); no workspace copy needed. */
export interface TermSheetDraftView {
  company: string;
  round: TermSheetRoundNumbers;
  ownership: TermSheetOwnershipRow[];
  terms: TermSheetKeyTerms;
  warnings: string[];
  markdown: string;
}

/** The id of the Markdown textarea and the action ids the panel wires up. */
export const TERM_SHEET_MARKDOWN_ID = 'ts-markdown';
export const TERM_SHEET_COPY_ACTION = 'ts:copy';
export const TERM_SHEET_DOWNLOAD_ACTION = 'export-term-sheet';

const KINDS: readonly string[] = ['founder', 'investor', 'employee', 'advisor', 'other', 'options', 'pool', 'safe', 'note', 'new-investor', 'pro-rata'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNumOrNull = (v: unknown): v is number | null => v === null || isNum(v);

function readRound(v: unknown): TermSheetRoundNumbers | null {
  if (!isObj(v) || !isStr(v.name) || !isStr(v.investor)) return null;
  const keys = [
    'preMoney',
    'investment',
    'postMoney',
    'pricePerShare',
    'newShares',
    'fullyDilutedSharesBefore',
    'fullyDilutedSharesAfter',
    'poolTopUp',
    'poolAfter',
    'poolPctAfter',
  ] as const;
  for (const k of keys) if (!isNum(v[k])) return null;
  return {
    name: v.name,
    investor: v.investor,
    preMoney: v.preMoney as number,
    investment: v.investment as number,
    postMoney: v.postMoney as number,
    pricePerShare: v.pricePerShare as number,
    newShares: v.newShares as number,
    fullyDilutedSharesBefore: v.fullyDilutedSharesBefore as number,
    fullyDilutedSharesAfter: v.fullyDilutedSharesAfter as number,
    poolTopUp: v.poolTopUp as number,
    poolAfter: v.poolAfter as number,
    poolPctAfter: v.poolPctAfter as number,
  };
}

function readOwnershipRow(v: unknown): TermSheetOwnershipRow | null {
  if (!isObj(v) || !isStr(v.holder) || !isStr(v.kind) || !KINDS.includes(v.kind)) return null;
  const { sharesBefore, pctBefore, sharesAfter, pctAfter } = v;
  if (!isNum(sharesBefore) || !isNum(pctBefore) || !isNum(sharesAfter) || !isNum(pctAfter)) return null;
  return { holder: v.holder, kind: v.kind as CapRowKind, sharesBefore, pctBefore, sharesAfter, pctAfter };
}

function readTerms(v: unknown): TermSheetKeyTerms | null {
  if (!isObj(v)) return null;
  const l = v.liquidation;
  if (!isObj(l)) return null;
  const { multiple, participating, participationCap, seniority, text: lText } = l;
  if (!isNum(multiple) || typeof participating !== 'boolean' || !isNumOrNull(participationCap) || !isNum(seniority) || !isStr(lText)) return null;
  const o = v.optionPool;
  if (!isObj(o)) return null;
  const { topUpShares, percentOfPost, text: oText } = o;
  if (!isNum(topUpShares) || !isNumOrNull(percentOfPost) || !isStr(oText)) return null;
  const a = v.antiDilution;
  if (!isObj(a)) return null;
  const { type, label, modelled } = a;
  if (!isStr(type) || !(ANTI_DILUTION_TYPES as readonly string[]).includes(type) || !isStr(label) || typeof modelled !== 'boolean') return null;
  const b = v.boardSeats;
  let boardSeats: TermSheetKeyTerms['boardSeats'] = null;
  if (b !== null) {
    if (!isObj(b)) return null;
    const { total, investor, founder, independent } = b;
    if (!isNum(total) || !isNum(investor) || !isNum(founder) || !isNum(independent)) return null;
    boardSeats = { total, investor, founder, independent };
  }
  const proRataPct = v.proRataPct;
  if (!isNumOrNull(proRataPct)) return null;
  const payToPlay = v.payToPlay;
  if (payToPlay !== null && !isObj(payToPlay)) return null;
  const payToPlayText = v.payToPlayText;
  if (!isStr(payToPlayText)) return null;
  return {
    liquidation: { multiple, participating, participationCap, seniority, text: lText },
    optionPool: { topUpShares, percentOfPost, text: oText },
    antiDilution: { type: type as AntiDilution, label, modelled },
    boardSeats,
    proRataPct,
    payToPlay: payToPlay as PayToPlay | null,
    payToPlayText,
  };
}

/**
 * Reads a `term_sheet_draft` result (its structuredContent) into the draft the panel draws, or null when it is not
 * one or is malformed (missing fields, wrong types, non-finite numbers). Never throws.
 */
export function termSheetFromPayload(payload: unknown): TermSheetDraftView | null {
  if (!isObj(payload)) return null;
  const { company, round: rawRound, ownership: rawOwnership, terms: rawTerms, warnings, markdown } = payload;
  if (!isStr(company)) return null;
  const round = readRound(rawRound);
  const terms = readTerms(rawTerms);
  if (!round || !terms) return null;
  if (!Array.isArray(rawOwnership)) return null;
  const ownership: TermSheetOwnershipRow[] = [];
  for (const row of rawOwnership) {
    const read = readOwnershipRow(row);
    if (!read) return null;
    ownership.push(read);
  }
  if (!Array.isArray(warnings) || !warnings.every(isStr)) return null;
  if (!isStr(markdown) || markdown.length === 0) return null;
  return { company, round, ownership, terms, warnings, markdown };
}

/**
 * What the panel shows after a tool result: a valid `term_sheet_draft` payload replaces the draft, any other
 * structured result (a new model answer) clears it, and a result with no structuredContent (text only) is ignored,
 * leaving whatever is on screen. The view's own saves (`fromView`) never change it.
 */
export function termSheetAfterResult(current: TermSheetDraftView | null, payload: unknown, fromView = false): TermSheetDraftView | null {
  if (fromView) return current;
  if (payload === null || payload === undefined) return current;
  return termSheetFromPayload(payload);
}

const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

/** The file name "Download .md" saves under, e.g. "lumen-labs-sample-term-sheet-draft.md". */
export const termSheetFileName = (company: string): string => `${slug(company)}-term-sheet-draft.md`;

const kindLabel = (k: string): string => (k === 'pro-rata' ? 'pro rata' : k);

/**
 * The draft term sheet panel for the cap table view: empty when there is no draft. Every value is escaped; the
 * Markdown sits in a read-only textarea whose value is exactly `markdown` (the leading newline is stripped by the
 * HTML parser, so a Markdown that starts with one still comes through unchanged).
 */
export function termSheetPanel(d: TermSheetDraftView | null | undefined, currency = 'USD'): string {
  if (!d) return '';
  const c = currency || 'USD';
  const r = d.round;
  const notes = termSheetKeyTermNotes(d.terms);
  const roundTiles = [
    tile('Round', r.name, r.investor),
    tile('Amount', fmtMoney(r.investment, c), 'new money'),
    tile('Pre-money', fmtMoney(r.preMoney, c)),
    tile('Price per share', fmtSharePrice(r.pricePerShare, c)),
    tile('Post-money', fmtMoney(r.postMoney, c)),
    tile('New shares', fmtNum(r.newShares), 'issued in the round'),
    tile('Fully diluted', fmtNum(r.fullyDilutedSharesAfter), `from ${fmtNum(r.fullyDilutedSharesBefore)} before`),
    tile('Option pool after', fmtNum(r.poolAfter), `${fmtPct(r.poolPctAfter)} fully diluted${r.poolTopUp > 0 ? `, +${fmtNum(r.poolTopUp)} top-up` : ', no top-up'}`),
  ].join('');
  const rows = d.ownership
    .map(
      (row) =>
        `<tr><th scope='row'>${esc(row.holder)} <span class='muted'>${esc(kindLabel(row.kind))}</span></th><td>${esc(fmtNum(row.sharesBefore))}</td><td>${esc(fmtPct(row.pctBefore))}</td><td>${esc(fmtNum(row.sharesAfter))}</td><td><b>${esc(fmtPct(row.pctAfter))}</b></td></tr>`,
    )
    .join('');
  const totalRow = `<tr class='total'><th scope='row'>Total</th><td>${esc(fmtNum(r.fullyDilutedSharesBefore))}</td><td>100%</td><td>${esc(fmtNum(r.fullyDilutedSharesAfter))}</td><td><b>100%</b></td></tr>`;
  const termItems = notes
    .map((n) => `<li><b>${esc(n.name)} — ${esc(n.value)}</b><span>${esc(n.note)}</span></li>`)
    .join('');
  const warnings = d.warnings.length
    ? `<ul class='insights ts-warnings'>${d.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`
    : `<p class='muted'>None from the cap table model.</p>`;
  const lines = d.markdown.split('\n').length;
  return `<section class='ts-panel' id='term-sheet-draft' aria-label='Draft term sheet'>
    <h2>Draft term sheet: ${esc(d.company)}</h2>
    <p class='muted'>Draft for discussion purposes only — confidential, and not legal advice. Built from your saved cap table when the assistant called term_sheet_draft; ask again to redraft after changing the numbers.</p>
    <div class='tiles ts-round'>${roundTiles}</div>
    <h3>Ownership before and after</h3>
    <div class='scroll' tabindex='0' role='region' aria-label='Term sheet ownership before and after, scrollable'><table><caption class='sr-only'>Ownership before and after the round, as in the term sheet draft</caption><tr><th scope='col'>Holder</th><th scope='col'>Shares before</th><th scope='col'>% before</th><th scope='col'>Shares after</th><th scope='col'>% after</th></tr>${rows}${totalRow}</table></div>
    <h3>Key terms</h3>
    <ul class='ts-terms'>${termItems}</ul>
    <h3>Warnings</h3>
    ${warnings}
    <h3>Markdown</h3>
    <p class='muted'>The whole draft as Markdown. Copy it into an email or document, or download it as a .md file.</p>
    <div class='csv-bar'>
      <button type='button' data-act='${TERM_SHEET_COPY_ACTION}' id='ts-copy'>Copy Markdown</button>
      <button type='button' data-act='${TERM_SHEET_DOWNLOAD_ACTION}' id='ts-download'>Download .md</button>
    </div>
    <textarea id='${TERM_SHEET_MARKDOWN_ID}' class='ts-markdown' readonly rows='${Math.min(20, Math.max(6, lines))}' spellcheck='false' aria-label='Term sheet draft in Markdown'>
${esc(d.markdown)}</textarea>
  </section>`;
}

/**
 * "Copy Markdown": copies the textarea's exact value with the clipboard API, and where the host or browser refuses
 * it (a sandboxed view without clipboard permission) selects the text and copies it with execCommand instead.
 */
export function copyTermSheetMarkdown(api: ActionApi): void {
  const box = api.el.ownerDocument.getElementById(TERM_SHEET_MARKDOWN_ID) as HTMLTextAreaElement | null;
  if (!box) return;
  const text = box.value;
  const fallback = (): void => {
    box.focus();
    box.select();
    let ok = false;
    try {
      ok = api.el.ownerDocument.execCommand('copy');
    } catch {
      ok = false;
    }
    api.setStatus(ok ? 'Copied the term sheet Markdown.' : 'The Markdown is selected: press Ctrl+C (Cmd+C on a Mac) to copy it.', ok ? 'ok' : 'info');
  };
  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clip?.writeText) clip.writeText(text).then(() => api.setStatus('Copied the term sheet Markdown.', 'ok'), fallback);
  else fallback();
}

registerAction({ id: TERM_SHEET_COPY_ACTION, run: copyTermSheetMarkdown });
