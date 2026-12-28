import { computeCapTable, computeRoundPath, DATE_MAX, DATE_MIN, exitWaterfall, fmtMoney, fmtNum, fmtPct, fmtSharePrice, fmtStakePct, MAX_LATER_ROUNDS, pathRows, plausibleDate, type RoundPath, type SafeBasis } from '@founderkit/core';
import { esc, field, list, tile } from '../components';
import { capTableAuditPanel } from '../cap-table-audit';
import { founderSplitPanel } from '../founder-split';
import { grantPlannerPanel } from '../grant-planner';
import { investorReturnsPanel } from '../investor-returns';
import { termSheetPanel } from '../term-sheet';
import type { Brief, State, UiContext, ViewDefinition } from '../types';
import type { Workspace } from '../types';
import { offersSection } from './offers';

const BASIS_LABELS: Record<SafeBasis, string> = {
  cap: 'Valuation cap',
  discount: 'Discount',
  round: 'Round price',
  unconverted: 'Not converted',
};

const TAKES = { common: 'Common', preference: 'Preference', converted: 'Converts', participating: 'Preference + share', options: 'Options' } as const;

/** "1x non-participating", "2x participating capped at 3x, seniority 1" (as in the assistant's summary). */
const termsText = (s: { multiple: number; participating: boolean; capMultiple: number | null; seniority: number }): string =>
  `${s.multiple}x ${s.participating ? (s.capMultiple === null ? 'participating' : `participating capped at ${s.capMultiple}x`) : 'non-participating'}${s.seniority ? `, seniority ${s.seniority}` : ''}`;

/** Row kinds as words: "pro-rata" reads "pro rata". */
const kindLabel = (kind: string): string => (kind === 'pro-rata' ? 'pro rata' : kind);

const HOLDER_KINDS = ['founder', 'investor', 'employee', 'advisor', 'other'] as const;
const SAFE_KINDS = ['post-money', 'pre-money'] as const;
const ANTI_DILUTION_KINDS: Array<[string, string]> = [
  ['none', 'None'],
  ['broad-based', 'Broad-based weighted average'],
  ['narrow-based', 'Narrow-based weighted average'],
  ['full-ratchet', 'Full ratchet'],
];
const antiDilutionLabel = (v: string | undefined): string => ANTI_DILUTION_KINDS.find(([k]) => k === (v ?? 'none'))?.[1] ?? 'None';

/** Display case for enum values; the stored value never changes. */
const titleCase = (v: string): string => v.charAt(0).toUpperCase() + v.slice(1);

/** "a", "a and b", "a, b and c" — for readable sentences. */
const joinWords = (xs: string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/**
 * An ownership figure, rounded on its own: the same figure the text summary gives the model
 * (call 12, review 2026-12-13). A real stake that rounds away reads "<0.1%".
 */
const stakePct = (pct: number): string => esc(fmtStakePct(pct));

/** A table's Total row; the rows above are rounded on their own, so this is the exact total. */
const totalRow = (cells: string[]): string =>
  `<tr class='total'><th scope='row'>Total</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

function safeTable(r: ReturnType<typeof computeCapTable>, c: string, after: Map<string, number>): string {
  if (r.safeConversions.length === 0) return '';
  const rows = r.safeConversions
    .map(
      (s) => `<tr><th scope='row'>${esc(s.investor)}</th><td>${fmtMoney(s.amount, c)}</td>
        <td>${s.shares > 0 ? (s.shares < 0.5 ? esc('<1') : fmtNum(s.shares)) : '–'}</td>
        <td>${s.price === null ? '–' : esc(fmtSharePrice(s.price, c))}</td>
        <td>${BASIS_LABELS[s.basis]}</td><td>${s.shares > 0 ? stakePct(after.get(s.id) ?? s.pctAfter) : '–'}</td></tr>`,
    )
    .join('');
  const noRound = r.hasRound ? '' : ' Without a priced round, only capped SAFEs convert; discounts need a round price.';
  return `<h2>SAFEs</h2>
    <p class='muted'>Shares and ownership show what each SAFE converts into, at the lowest of its valuation cap price, its discount price and the round price. A post-money cap divides by the fully diluted total after all SAFE conversions; a pre-money cap divides by the total before any SAFE converts, plus any option pool top-up for the round.${noRound} Shares are shown as whole shares and prices to 4 decimals; the math is not rounded, and closing documents round each conversion down.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='SAFE conversions, scrollable'><table><caption class='sr-only'>SAFE conversions</caption><tr><th scope='col'>Investor</th><th scope='col'>Amount</th>
      <th scope='col'>Shares</th><th scope='col'>Price</th><th scope='col'>Converts at</th><th scope='col'>Ownership</th></tr>${rows}</table></div>`;
}

function holdersEditor(ws: Workspace): string {
  const holders = (ws.capTable.holders ?? []) as Array<{ id?: string; name: string; kind?: string; shares: number; proRataPct?: number }>;
  const rows =
    holders
      .map(
        (h, i) => `<div class='row holder' role='group' aria-label='Shareholder ${i + 1}: ${esc(h.name)}'>
          <label class='f'><span>Name</span><input type='text' maxlength='80' data-l='holders' data-i='${i}' data-k='name' value='${esc(h.name)}' aria-label='Name, shareholder ${i + 1}'></label>
          <label class='f'><span>Kind</span><select data-l='holders' data-i='${i}' data-k='kind' aria-label='Kind, shareholder ${i + 1}'>${HOLDER_KINDS.map((k) => `<option value='${k}'${(h.kind ?? 'other') === k ? ' selected' : ''}>${titleCase(k)}</option>`).join('')}</select></label>
          <label class='f'><span>Shares</span><input type='number' min='0' step='1' data-l='holders' data-i='${i}' data-k='shares' value='${Number(h.shares) || 0}' aria-label='Shares, shareholder ${i + 1}'></label>
          <label class='f'><span>Pro rata %</span><input type='number' min='0' max='100' step='any' data-l='holders' data-i='${i}' data-k='proRataPct' value='${Number(h.proRataPct) || 0}' aria-label='Pro rata take-up %, shareholder ${i + 1}'></label>
          <button data-act='del-row' data-l='holders' data-i='${i}' aria-label='Remove shareholder ${esc(h.name)}'>×</button>
        </div>`,
      )
      .join('') || `<div class='row empty'>No shareholders yet.</div>`;
  return `<h2>Shareholders</h2>
    <p class='muted'>Every row is added up; the order does not matter. Preferred shares from an earlier priced round keep their liquidation terms (set through the assistant); edits here do not change them. Pro rata % is how much of its pro rata right a holder uses in each priced round (100 = all, 0 = none): its shares over the cap table before the round, bought at the round price out of the round's investment.</p>
    <div class='list cap' tabindex='0' role='region' aria-label='Shareholders editor, scrollable'>
      ${rows}
      <button data-act='add-row' data-l='holders'>+ Add shareholder</button>
    </div>
    <details class='detail csv' data-keep='csv'>
      <summary>Import from CSV</summary>
      <p class='muted'>A name column and a shares column are enough; the optional third column is a role (founder, investor, employee, advisor, other). Carta stockholder exports work. A cap table CSV saved with "Download cap table CSV" below also goes here: it replaces the shareholders and option grants exactly (ids, strike price, exercised, vesting), and a bad row or unknown column is refused with its line number, changing nothing.</p>
      <div class='csv-bar'>
        <input type='file' id='csv-file' accept='.csv,text/csv' aria-label='Choose a CSV file'>
        <select id='csv-mode' aria-label='Import mode'><option value='replace'>Replace all</option><option value='append'>Append</option></select>
        <button data-act='import-csv'>Import CSV</button>
      </div>
      <textarea id='csv-text' rows='5' spellcheck='false' aria-label='CSV contents' placeholder='Name,Shares,Role&#10;Ada Lovelace,4500000,founder&#10;Grace Hopper,3500000,founder&#10;Northwind Ventures,500000,investor'></textarea>
    </details>
    <details class='detail csv' data-keep='ocf'>
      <summary>Import a whole cap table (Open Cap Table Format)</summary>
      <p class='muted'>OCF is the open standard cap table systems export. Choose the package's .ocf.zip, or all of its JSON files. Shareholders with preferred terms, options, the pool, SAFEs and convertible notes come in together; you see what will be imported, and what is left out and why, before anything is replaced.</p>
      <div class='csv-bar'>
        <input type='file' id='ocf-file' accept='.zip,.json,application/zip,application/json' multiple aria-label='Choose an OCF package (.ocf.zip or its JSON files)'>
      </div>
      <div id='ocf-preview'></div>
    </details>`;
}

/**
 * "Download OCF package" and "Download cap table CSV": the cap table as an Open Cap Table Format .ocf.zip (built
 * in the view by the same `exportOcf` as the server's export_ocf tool) and as the round-trip holders CSV (built by
 * the same `exportCapTableCsv` as export_cap_table_csv). The two company fields are optional (OCF requires them;
 * without them the package says what it wrote instead). What the package leaves out is shown after the download.
 */
export function ocfExportBlock(): string {
  return `<div class='ocf-export' role='group' aria-label='Export the cap table'>
      <h2>Take the cap table with you</h2>
      <p class='muted'>Open Cap Table Format (OCF) is the open standard Carta, Pulley and law firms' cap table systems import. The package holds the shareholders, stock classes with their preferred terms, the option pool and options granted, SAFEs and convertible notes; you see what it cannot hold after the download.</p>
      <div class='csv-bar'>
        <label class='f'><span>Formation date (optional)</span><input type='date' id='ocf-formed' min='1900-01-01' max='2100-12-31' aria-label='Company formation date, for the OCF package (optional)'></label>
        <label class='f'><span>Country (optional)</span><input type='text' id='ocf-country' maxlength='2' size='3' placeholder='US' autocomplete='country' aria-label='Country of formation, two-letter code, for the OCF package (optional)'></label>
        <button data-act='export-ocf' id='ocf-export'>Download OCF package</button>
      </div>
      <div id='ocf-export-notes'></div>
      <p class='muted'>Or save the holders CSV: one row per shareholder (type, id, name, kind, shares) and one per option grant (holder, shares, strikePrice, exercised, kind, grantDate, totalMonths, cliffMonths, afterRound) under a fixed header. The same file goes back in through "Import from CSV" above. It does not carry preferred terms, pro rata rights, SAFEs, notes, the pool or the round; use OCF for those.</p>
      <div class='csv-bar'>
        <button data-act='export-csv' id='csv-export'>Download cap table CSV</button>
      </div>
    </div>`;
}

function safesEditor(ws: Workspace, c: string): string {
  const safes = (ws.capTable.safes ?? []) as Array<{
    id?: string;
    investor: string;
    amount: number;
    kind?: string;
    cap?: number;
    discountPct?: number;
    proRataPct?: number;
  }>;
  const rows =
    safes
      .map(
        (s, i) => `<div class='saferow' role='group' aria-label='SAFE ${i + 1}: ${esc(s.investor)}'>
          <label class='f'><span>Investor</span><input type='text' maxlength='80' data-l='safes' data-i='${i}' data-k='investor' value='${esc(s.investor)}' aria-label='Investor, SAFE ${i + 1}'></label>
          <label class='f'><span>Amount (${esc(c)})</span><input type='number' min='0' step='any' data-l='safes' data-i='${i}' data-k='amount' value='${Number(s.amount) || 0}' aria-label='Amount (${esc(c)}), SAFE ${i + 1}'></label>
          <label class='f'><span>Type</span><select data-l='safes' data-i='${i}' data-k='kind' aria-label='Type, SAFE ${i + 1}'>${SAFE_KINDS.map((k) => `<option value='${k}'${(s.kind ?? 'post-money') === k ? ' selected' : ''}>${titleCase(k)}</option>`).join('')}</select></label>
          <label class='f'><span>Cap (${esc(c)})</span><input type='number' min='0' step='any' data-l='safes' data-i='${i}' data-k='cap' value='${Number(s.cap) || 0}' aria-label='Cap (${esc(c)}), SAFE ${i + 1}'></label>
          <label class='f'><span>Discount %</span><input type='number' min='0' max='90' step='any' data-l='safes' data-i='${i}' data-k='discountPct' value='${Number(s.discountPct) || 0}' aria-label='Discount %, SAFE ${i + 1}'></label>
          <label class='f'><span>Pro rata %</span><input type='number' min='0' max='100' step='any' data-l='safes' data-i='${i}' data-k='proRataPct' value='${Number(s.proRataPct) || 0}' aria-label='Pro rata take-up %, SAFE ${i + 1}'></label>
          <button data-act='del-row' data-l='safes' data-i='${i}' aria-label='Remove SAFE from ${esc(s.investor)}'>×</button>
        </div>`,
      )
      .join('') || `<div class='row empty'>No SAFEs.</div>`;
  return `<h2>SAFEs</h2>
    <p class='muted'>A cap is the valuation the SAFE converts at: post-money for a post-money SAFE, pre-money for a pre-money SAFE (which is not diluted by the round's option pool top-up). A discount is a percentage off the round price. Leave either at 0 if the SAFE has neither. Pro rata % is a pro rata right: the share of the round it converts in that the holder buys (its conversion shares over the cap table before the round); the right ends with that round. YC's pro rata side letter is for post-money SAFEs; FounderKit uses the same rule for pre-money ones.</p>
    <div class='list cap' tabindex='0' role='region' aria-label='SAFEs editor, scrollable'>
      ${rows}
      <button data-act='add-row' data-l='safes'>+ Add SAFE</button>
    </div>`;
}

/** Convertible notes (`ws.capTable.notes`), saved as one list. Fields wrap instead of scrolling sideways. */
function notesEditor(ws: Workspace, c: string): string {
  const notes = ws.capTable.notes ?? [];
  const num = (i: number, k: string, label: string, v: unknown, attrs: string, aria: string): string =>
    `<label class='f'><span>${label}</span><input type='number' ${attrs} step='any' data-s='notes' data-i='${i}' data-k='${k}' value='${Number(v) || 0}' aria-label='${aria}, note ${i + 1}'></label>`;
  const day = (i: number, k: string, label: string, v: unknown): string =>
    `<label class='f'><span>${label}</span><input type='date' min='${DATE_MIN}' max='${DATE_MAX}' data-s='notes' data-i='${i}' data-k='${k}' value='${esc(typeof v === 'string' ? v : '')}' aria-label='${label}, note ${i + 1}'></label>`;
  const rows =
    notes
      .map(
        (n, i) => `<div class='noterow' role='group' aria-label='Note ${i + 1}: ${esc(n.investor)}'>
          <label class='f wide'><span>Investor</span><input type='text' maxlength='80' data-s='notes' data-i='${i}' data-k='investor' value='${esc(n.investor)}' aria-label='Investor, note ${i + 1}'></label>
          ${num(i, 'principal', `Principal (${esc(c)})`, n.principal, "min='0'", `Principal (${esc(c)})`)}
          ${num(i, 'interestRatePct', 'Interest %/yr', n.interestRatePct, "min='0' max='100'", 'Interest % per year')}
          <label class='f'><span>Compounding</span><select data-s='notes' data-i='${i}' data-k='compounding' aria-label='Interest compounding, note ${i + 1}'><option value='simple'${(n.compounding ?? 'simple') === 'simple' ? ' selected' : ''}>Simple</option><option value='annual'${n.compounding === 'annual' ? ' selected' : ''}>Annual</option></select></label>
          ${day(i, 'issueDate', 'Issued', n.issueDate)}
          ${day(i, 'maturityDate', 'Matures', n.maturityDate)}
          ${num(i, 'cap', `Pre-money cap (${esc(c)})`, n.cap, "min='0'", `Pre-money cap (${esc(c)})`)}
          ${num(i, 'discountPct', 'Discount %', n.discountPct, "min='0' max='90'", 'Discount %')}
          ${num(i, 'proRataPct', 'Pro rata %', n.proRataPct, "min='0' max='100'", 'Pro rata take-up %')}
          <label class='f'><span>Anti-dilution</span><select data-s='notes' data-i='${i}' data-k='antiDilution' aria-label='Anti-dilution, note ${i + 1}'>${ANTI_DILUTION_KINDS.map(([v, l]) => `<option value='${v}'${(n.antiDilution ?? 'none') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class='f'><span>MFN</span><select data-s='notes' data-i='${i}' data-k='mfn' aria-label='MFN clause, note ${i + 1}'><option value='0'${n.mfn === true ? '' : ' selected'}>No</option><option value='1'${n.mfn === true ? ' selected' : ''}>Yes</option></select></label>
          <button data-act='del-note' data-i='${i}' aria-label='Remove note from ${esc(n.investor)}'>×</button>
        </div>`,
      )
      .join('') || `<div class='row empty'>No convertible notes.</div>`;
  return `<h2>Convertible notes</h2>
    <p class='muted'>A note converts in the priced round on its principal plus interest (Actual/365; simple by default, or compounded once per full 365 days when Compounding is set to Annual) from its issue date to the round's close date, at the lowest of its cap price, its discount price and the round price. The cap is a pre-money cap: it divides by the shares before the round plus the round's pool top-up, as a pre-money SAFE does. A round after the maturity date is flagged; what the note does at maturity is not modelled. Leave cap or discount at 0 if the note has neither. Anti-dilution (if a later priced round prices below the note's conversion price): broad-based or narrow-based weighted average, or full ratchet, shown under Later rounds. MFN: the note converts at the lowest price of any later note in the list (a lower cap or a higher discount).</p>
    <div class='list cap notes' role='region' aria-label='Convertible notes editor'>
      ${rows}
      <button data-act='add-note'>+ Add note</button>
    </div>`;
}

function notesTable(r: ReturnType<typeof computeCapTable>, c: string, after: Map<string, number>, exitDate = ''): string {
  if (r.noteConversions.length === 0) return '';
  const rows = r.noteConversions
    .map(
      (n) => `<tr><th scope='row'>${esc(n.investor)}${n.pastMaturity ? ` <span class='muted'>past maturity</span>` : ''}${n.mfnApplied ? ` <span class='muted'>MFN</span>` : n.mfn ? ` <span class='muted'>MFN, no change</span>` : ''}${n.compounding === 'annual' ? ` <span class='muted'>annual compounding</span>` : ''}</th><td>${fmtMoney(n.principal, c)}</td>
        <td>${n.days === null ? '–' : `${fmtMoney(n.interest, c)} <span class='muted'>${fmtNum(n.days)} days</span>`}</td><td>${fmtMoney(n.amount, c)}</td>
        <td>${n.shares > 0 ? (n.shares < 0.5 ? esc('<1') : fmtNum(n.shares)) : '–'}</td>
        <td>${n.price === null ? '–' : esc(fmtSharePrice(n.price, c))}</td>
        <td>${BASIS_LABELS[n.basis]}</td><td>${n.shares > 0 ? stakePct(after.get(n.id) ?? n.pctAfter) : '–'}</td><td>${esc(antiDilutionLabel(n.antiDilution))}</td></tr>`,
    )
    .join('');
  const noRound = r.hasRound
    ? ''
    : ` Without a priced round notes do not convert; in a sale or dissolution they are repaid their principal${exitDate ? ` plus interest accrued to ${exitDate}` : ''} ahead of all stock${exitDate ? '' : ' (no interest is counted without an exit date)'}.`;
  return `<h2>Convertible notes</h2>
    <p class='muted'>Each note converts its principal plus interest to the round's close date (Actual/365; simple, or compounded once per full 365 days when set to annual) at the lowest of its pre-money cap price, its discount price and the round price. A note with MFN takes the lowest price of any later note in the list; a note with anti-dilution is repriced if a later priced round falls below its conversion price (see Anti-dilution under Later rounds).${noRound}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Note conversions, scrollable'><table><caption class='sr-only'>Convertible note conversions</caption><tr><th scope='col'>Investor</th><th scope='col'>Principal</th><th scope='col'>Interest</th><th scope='col'>${r.hasRound ? 'Converts' : 'Debt'}</th>
      <th scope='col'>Shares</th><th scope='col'>Price</th><th scope='col'>Converts at</th><th scope='col'>Ownership</th><th scope='col'>Anti-dilution</th></tr>${rows}</table></div>`;
}

/** Who buys the round: pro rata purchases first, then the new investors. */
function allocationTable(r: ReturnType<typeof computeCapTable>, c: string, roundLabel: string): string {
  if (r.proRata.length === 0) return '';
  const lead = r.rows.find((x) => x.kind === 'new-investor');
  const rows = r.proRata
    .map(
      (t) => `<tr><th scope='row'>${esc(t.name)} <span class='muted'>pro rata</span></th><td>${stakePct(t.sharePct)}</td><td>${esc(fmtPct(t.takePct))}</td>
        <td>${fmtMoney(t.amount, c)}</td><td>${fmtNum(t.shares)}</td></tr>`,
    )
    .join('');
  const leadRow = lead ? `<tr><th scope='row'>${esc(lead.name)}</th><td>–</td><td>–</td><td>${fmtMoney(lead.invested, c)}</td><td>${fmtNum(lead.sharesAfter)}</td></tr>` : '';
  return `<h2>Who buys ${esc(roundLabel)}</h2>
    <p class='muted'>Pro rata share = the holder's shares over the cap table just before the round (issued shares, options, the unissued pool and converting SAFEs and notes; not the round's new shares or pool top-up). Each buys its take-up of that share of the round at the round price; the new investors buy the rest. The round's price and size do not change.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Round allocation, scrollable'><table><caption class='sr-only'>Round allocation</caption><tr><th scope='col'>Buyer</th><th scope='col'>Pro rata share</th><th scope='col'>Takes up</th><th scope='col'>Invests</th><th scope='col'>Shares</th></tr>${rows}${leadRow}</table></div>`;
}

/** The round's liquidation terms (standard 1x non-participating unless changed). */
function liquidationFields(t: { multiple?: number; participating?: boolean; participationCap?: number; seniority?: number } | undefined, c: string): string {
  const participating = t?.participating === true;
  return `<div class='fields'>
        ${field('round', 'liquidation.multiple', 'Liquidation preference', t?.multiple ?? 1, 'x invested')}
        <label class='f'><span>Participation</span><select data-s='round' data-k='liquidation.participating'><option value='0'${participating ? '' : ' selected'}>Non-participating</option><option value='1'${participating ? ' selected' : ''}>Participating</option></select></label>
        ${participating ? field('round', 'liquidation.participationCap', 'Participation cap', t?.participationCap ?? 0, 'x, 0 = none') : ''}
        ${field('round', 'liquidation.seniority', 'Seniority', t?.seniority ?? 0, 'higher is paid first')}
      </div>
      <p class='muted'>Applies to the new investors and to the SAFEs that convert in this round (on their own purchase amounts). Earlier preferred series are set per shareholder through the assistant. Amounts in ${esc(c)}.</p>`;
}

/** Anti-dilution adjustments in the later rounds, with the same round without the protection ("vs"). */
function antiDilutionTable(path: RoundPath, c: string): string {
  if (path.antiDilution.length === 0) return '';
  const rows = path.antiDilution
    .flatMap((round) =>
      round.adjustments.map(
        (a) => `<tr><th scope='row'>${esc(round.roundName)}: ${esc(a.name)}</th><td>${esc(antiDilutionLabel(a.type))}</td>
          <td>${esc(fmtSharePrice(round.pricePerShare, c))}</td>
          <td>${esc(fmtSharePrice(a.conversionPriceBefore, c))} → <b>${esc(fmtSharePrice(a.conversionPriceAfter, c))}</b></td>
          <td>${fmtNum(a.sharesBefore)} → <b>${fmtNum(a.sharesAfter)}</b> <span class='muted'>+${fmtNum(a.extraShares)}</span></td>
          <td>${stakePct(a.pctAfter)} <span class='muted'>vs ${stakePct(a.pctAfterWithout)}</span></td></tr>`,
      ),
    )
    .join('');
  const rounds = path.antiDilution
    .map(
      (round) => `<tr><th scope='row'>${esc(round.roundName)}</th>
        <td>${esc(fmtSharePrice(round.pricePerShare, c))} <span class='muted'>vs ${esc(fmtSharePrice(round.pricePerShareWithout, c))}</span></td>
        <td>${fmtNum(round.totalAfter)} <span class='muted'>vs ${fmtNum(round.totalAfterWithout)}</span></td>
        <td>${stakePct(round.founderPctAfter)} <span class='muted'>vs ${stakePct(round.founderPctAfterWithout)}</span></td>
        <td>${stakePct(round.existingPctAfter)} <span class='muted'>vs ${stakePct(round.existingPctAfterWithout)}</span></td></tr>`,
    )
    .join('');
  return `<h2>Anti-dilution</h2>
    <p class='muted'>A later round priced below a note's conversion price lowers that note's conversion price. Broad-based weighted average: CP' = CP × (A + B) / (A + C), where A is the fully diluted pre-round capitalization including the option pool (after its top-up) and all outstanding convertibles, B is the round's investment ÷ CP and C is the round's investment ÷ the round price. Narrow-based weighted average: the same formula with A = issued shares only (no granted options, no unissued pool, no convertibles). Full ratchet: CP' = the round price. The extra shares are issued before the round's new money, so they dilute existing holders, not the new investor; the note's liquidation preference stays on its principal plus interest. "vs" is the same round without anti-dilution. Anti-dilution for the round's other preferred shares is not modelled.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Anti-dilution adjustments, scrollable'><table><caption class='sr-only'>Anti-dilution adjustments</caption><tr><th scope='col'>Round: note</th><th scope='col'>Protection</th><th scope='col'>Round price</th><th scope='col'>Conversion price</th><th scope='col'>Note shares</th><th scope='col'>Note ownership</th></tr>${rows}</table></div>
    <div class='scroll' tabindex='0' role='region' aria-label='Anti-dilution effect on existing holders, scrollable'><table><caption class='sr-only'>Anti-dilution effect on the round</caption><tr><th scope='col'>Round</th><th scope='col'>Price per share</th><th scope='col'>Total shares</th><th scope='col'>Founders</th><th scope='col'>Existing holders</th></tr>${rounds}</table></div>`;
}

/**
 * Secondary sales: existing shares move from a seller to a buyer at a price per share; the company receives
 * nothing. Shows each sale, the seller's ownership after the round before and after it, and the buyer's stake.
 */
function secondaryTable(r: ReturnType<typeof computeCapTable>, c: string): string {
  if (r.secondarySales.length === 0) return '';
  const rows = r.secondarySales
    .map(
      (s) => `<tr><th scope='row'>${esc(s.sellerName)}</th><td>${esc(s.buyerName)} <span class='muted'>${esc(kindLabel(s.buyerKind))}</span></td>
        <td>${fmtNum(s.shares)} <span class='muted'>${s.shareClass === 'preferred' ? `${esc(s.series ?? 'preferred')} preferred` : 'common'}</span></td>
        <td>${esc(fmtSharePrice(s.pricePerShare, c))}${s.atRoundPrice ? ` <span class='muted'>round price</span>` : ''}</td>
        <td>${fmtMoney(s.proceeds, c)}</td>
        <td>${stakePct(s.sellerPctBefore)} → <b>${stakePct(s.sellerPctAfter)}</b> <span class='muted'>${fmtNum(s.sellerSharesAfter)} left</span></td>
        <td>${stakePct(s.buyerPctAfter)}</td></tr>`,
    )
    .join('');
  // Buyer, Shares sold, Price, Proceeds, Seller after, Buyer after (QA round 46: an extra empty first cell put the
  // shares total under "Price" and the proceeds total under "Seller after").
  const total = totalRow(['', fmtNum(sum(r.secondarySales.map((s) => s.shares))), '', fmtMoney(sum(r.secondarySales.map((s) => s.proceeds)), c), '', '']);
  return `<h2>Secondary sales</h2>
    <p class='muted'>A secondary sale moves existing shares from a holder to a buyer at a price per share: the company receives nothing and total shares do not change. The buyer holds the seller's class (common, or the same preferred series with the money invested moved in proportion). A sale is modelled when the priced round closes (or today without a round), so the round price, SAFE conversions and pro rata do not change. "Round price" prices the sale at the round's price per share. Seller after: ownership after the round before → after the sale.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Secondary sales, scrollable'><table><caption class='sr-only'>Secondary sales</caption><tr><th scope='col'>Seller</th><th scope='col'>Buyer</th><th scope='col'>Shares sold</th><th scope='col'>Price</th><th scope='col'>Proceeds</th><th scope='col'>Seller after</th><th scope='col'>Buyer after</th></tr>${rows}${total}</table></div>`;
}

/** Secondary sales editor: one row per sale (seller held id, shares, price basis and price, buyer name and kind). */
function secondariesEditor(ws: Workspace, c: string): string {
  const holders = (ws.capTable.holders ?? []) as Array<{ id?: string; name: string }>;
  const sales = ws.capTable.secondaries ?? [];
  const round = ws.capTable.round;
  const hasRound = !!round && (round.preMoney ?? 0) > 0 && (round.investment ?? 0) > 0;
  const rows = sales
    .map((s, i) => {
      const buyer = s.buyer ?? {};
      const sellerId = s.seller ?? '';
      const known = holders.some((h) => h.id === sellerId);
      const opts = holders.map((h) => `<option value='${esc(h.id ?? '')}'${h.id === sellerId ? ' selected' : ''}>${esc(h.name)}</option>`).join('');
      const extra = sellerId && !known ? `<option value='${esc(sellerId)}' selected>${esc(sellerId)}</option>` : '';
      const blank = `<option value=''${sellerId ? '' : ' selected'}>Choose a holder</option>`;
      const priceField = s.atRoundPrice
        ? ''
        : `<label class='f'><span>Price per share (${esc(c)})</span><input type='number' min='0' step='any' data-s='secondary' data-i='${i}' data-k='pricePerShare' value='${Number(s.pricePerShare) || 0}' aria-label='Price per share (${esc(c)}), secondary sale ${i + 1}'></label>`;
      return `<div class='secondrow' role='group' aria-label='Secondary sale ${i + 1}'>
          <label class='f'><span>Seller</span><select data-s='secondary' data-i='${i}' data-k='seller' aria-label='Seller, secondary sale ${i + 1}'>${blank}${opts}${extra}</select></label>
          <label class='f'><span>Shares sold</span><input type='number' min='0' step='1' data-s='secondary' data-i='${i}' data-k='shares' value='${Number(s.shares) || 0}' aria-label='Shares sold, secondary sale ${i + 1}'></label>
          <label class='f'><span>Price</span><select data-s='secondary' data-i='${i}' data-k='atRoundPrice' aria-label='Price basis, secondary sale ${i + 1}'><option value='0'${s.atRoundPrice ? '' : ' selected'}>Fixed price per share</option><option value='1'${s.atRoundPrice ? ' selected' : ''}>Round price${hasRound ? '' : ' (needs a priced round)'}</option></select></label>
          ${priceField}
          <label class='f'><span>Buyer</span><input type='text' maxlength='80' data-s='secondary' data-i='${i}' data-k='buyerName' value='${esc(buyer.name ?? '')}' placeholder='Secondary buyer' aria-label='Buyer name, secondary sale ${i + 1}'></label>
          <label class='f'><span>Buyer kind</span><select data-s='secondary' data-i='${i}' data-k='buyerKind' aria-label='Buyer kind, secondary sale ${i + 1}'>${HOLDER_KINDS.map((k) => `<option value='${k}'${(buyer.kind ?? 'investor') === k ? ' selected' : ''}>${titleCase(k)}</option>`).join('')}</select></label>
          <button data-act='del-secondary' data-i='${i}' aria-label='Remove secondary sale ${i + 1}'>×</button>
        </div>`;
    })
    .join('') || `<div class='row empty'>No secondary sales.</div>`;
  return `<h2>Secondary sales</h2>
    <p class='muted'>A secondary sale: an existing holder sells shares to a buyer at a price per share (a fixed price, or the round's price per share when a priced round is modelled). The money goes to the seller and none to the company; total shares, the round's price and SAFE conversions do not change. The buyer gets the seller's class: common stock, or the same preferred series with the money invested moved in proportion. A sale of 0 shares is ignored while you fill the row in.</p>
    <div class='list cap' role='region' aria-label='Secondary sales editor'>
      ${rows}
      <button data-act='add-secondary'>+ Add secondary sale</button>
    </div>`;
}

/**
 * Option grants: granted options with a strike price, any shares exercised, the cash to the company, and the
 * unexercised options' value at the round price. Fully diluted ownership does not change on exercise (the shares
 * were already counted as granted options); issued shares rise, so the other holders' share of the issued stock falls.
 */
function optionGrantsTable(r: ReturnType<typeof computeCapTable>, c: string): string {
  if (r.optionGrants.length === 0) return '';
  const rows = r.optionGrants
    .map((g) => {
      const at =
        g.inTheMoney === null
          ? '–'
          : g.exercised > 0
            ? `${fmtMoney(g.valueAtRoundPrice!, c)} <span class='muted'>gain ${fmtMoney(g.gainAtRoundPrice!, c)}</span>`
            : g.inTheMoney
              ? `<span class='muted'>in the money</span>`
              : `<span class='muted'>out of the money</span>`;
      const sched = g.vesting
        ? ` <span class='muted'>· ${g.vesting.totalMonths} mo${g.vesting.cliffMonths > 0 ? `, ${g.vesting.cliffMonths} mo cliff` : ''}, granted ${esc(g.vesting.grantDate)}${g.unvested > 0 ? '' : ' (fully vested)'}</span>`
        : '';
      return `<tr><th scope='row'>${esc(g.holder)} <span class='muted'>${esc(kindLabel(g.kind))}${g.afterRound ? ', after the round' : ''}</span>${sched}</th><td>${fmtNum(g.shares)}</td>
        <td>${esc(fmtSharePrice(g.strikePrice, c))}</td><td>${fmtNum(g.vested)}</td><td>${fmtNum(g.unvested)}</td><td>${fmtNum(g.exercised)}</td><td>${fmtNum(g.unexercised)}</td>
        <td>${fmtMoney(g.cashPaid, c)}</td><td>${g.holderId ? stakePct(g.pctAfter) : '–'}</td><td>${at}</td></tr>`;
    })
    .join('');
  // One cell per column after the row-header cell (Holder): Options ... At round price (QA round 46: an extra empty
  // first cell put every total one column to the right, cash under "Shares after").
  const total = totalRow([fmtNum(sum(r.optionGrants.map((g) => g.shares))), '', fmtNum(r.optionsVested), fmtNum(r.optionsUnvested), fmtNum(r.optionsExercised), fmtNum(r.optionsOutstanding), fmtMoney(r.optionCash, c), '', '']);
  const vestNote = r.vestingAsOf && r.optionGrants.some((g) => g.vesting)
    ? ` Vesting is measured on ${esc(r.vestingAsOf)} (the round close date, else the exit date, else today): monthly, 1/totalMonths a month, rounded down to whole shares, with the cliff months vesting on the cliff date. Only vested shares can be exercised and only the ${fmtNum(r.optionsVestedUnexercised)} vested unexercised options are paid a spread in the exit; the unvested part is not exercisable and is not paid.`
    : '';
  return `<h2>Option grants</h2>
    <p class='muted'>Each grant is options to buy common stock at its strike price. Granted options (vested and unvested) count as fully diluted from the start, so exercising moves the exercised shares from Options granted to a new common row for the holder: fully diluted ownership does not change, issued shares rise (${fmtNum(r.issuedSharesBefore)} → ${fmtNum(r.issuedSharesAfterExercise)}${r.optionsExercised > 0 ? `, +${fmtNum(r.optionsExercised)} exercised` : ''}) and the other holders' share of the issued stock falls; the company receives the strike (exercised × strike) in cash, which is added to the cash in the bank on the Runway view and counted in the exit proceeds the company receives (with the strike on in-the-money options). A grant marked after the round was granted out of the post-round pool: it is not in the pre-money. In the exit waterfall a vested unexercised option is paid its spread (common price less strike) when in the money and nothing when out of the money. At round price: the exercised shares at the round price and the gain over the cash paid.${vestNote}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Option grants, scrollable'><table><caption class='sr-only'>Option grants</caption><tr><th scope='col'>Holder</th><th scope='col'>Options</th><th scope='col'>Strike</th><th scope='col'>Vested</th><th scope='col'>Unvested</th><th scope='col'>Exercised</th><th scope='col'>Unexercised</th><th scope='col'>Cash to company</th><th scope='col'>Shares after</th><th scope='col'>At round price</th></tr>${rows}${total}</table></div>`;
}

/** Option grants editor: holder, options, strike price, shares exercised and the kind of the exercised shares. */
function optionGrantsEditor(ws: Workspace, c: string): string {
  const grants = ws.capTable.optionGrants ?? [];
  const rows =
    grants
      .map(
        (g, i) => `<div class='grantrow' role='group' aria-label='Option grant ${i + 1}: ${esc(g.holder)}'>
          <label class='f'><span>Holder</span><input type='text' maxlength='80' data-s='grant' data-i='${i}' data-k='holder' value='${esc(g.holder)}' placeholder='Option holder' aria-label='Holder, option grant ${i + 1}'></label>
          <label class='f'><span>Options</span><input type='number' min='0' step='1' data-s='grant' data-i='${i}' data-k='shares' value='${Number(g.shares) || 0}' aria-label='Options granted, option grant ${i + 1}'></label>
          <label class='f'><span>Strike (${esc(c)})</span><input type='number' min='0' step='any' data-s='grant' data-i='${i}' data-k='strikePrice' value='${Number(g.strikePrice) || 0}' aria-label='Strike price (${esc(c)}), option grant ${i + 1}'></label>
          <label class='f'><span>Exercised</span><input type='number' min='0' step='1' data-s='grant' data-i='${i}' data-k='exercised' value='${Number(g.exercised) || 0}' aria-label='Shares exercised, option grant ${i + 1}'></label>
          <label class='f'><span>Kind</span><select data-s='grant' data-i='${i}' data-k='kind' aria-label='Kind of the exercised shares, option grant ${i + 1}'>${HOLDER_KINDS.map((k) => `<option value='${k}'${(g.kind ?? 'employee') === k ? ' selected' : ''}>${titleCase(k)}</option>`).join('')}</select></label>
          <label class='f'><span>After round</span><select data-s='grant' data-i='${i}' data-k='afterRound' aria-label='Granted after the priced round closes, option grant ${i + 1}'><option value=''${g.afterRound ? '' : ' selected'}>Before the round</option><option value='true'${g.afterRound ? ' selected' : ''}>After the round closes</option></select></label>
          <label class='f'><span>Granted</span><input type='date' min='${DATE_MIN}' max='${DATE_MAX}' data-s='grant' data-i='${i}' data-k='grantDate' value='${esc(g.grantDate ?? '')}' aria-label='Grant date, option grant ${i + 1}'></label>
          <label class='f'><span>Vesting (months)</span><input type='number' min='0' max='600' step='1' data-s='grant' data-i='${i}' data-k='totalMonths' value='${Number(g.totalMonths) || 0}' aria-label='Vesting period in months, option grant ${i + 1}'></label>
          <label class='f'><span>Cliff (months)</span><input type='number' min='0' max='600' step='1' data-s='grant' data-i='${i}' data-k='cliffMonths' value='${Number(g.cliffMonths) || 0}' aria-label='Cliff in months, option grant ${i + 1}'></label>
          <button data-act='del-grant' data-i='${i}' aria-label='Remove option grant ${i + 1}'>×</button>
        </div>`,
      )
      .join('') || `<div class='row empty'>No option grants.</div>`;
  return `<h2>Option grants</h2>
    <p class='muted'>A grant is options to buy common stock at a strike price. When grants are listed they are the granted options (the total granted is their sum). Exercised shares become a common row for the holder and the company receives exercised × strike in cash; a grant of 0 options is ignored while you fill the row in. Vesting: leave Vesting (months) at 0 for a grant that is fully vested; otherwise give the grant date and the vesting period (monthly, 1/total a month) and any cliff — only vested shares can be exercised and be paid at an exit. Expiry and tax are not modelled.</p>
    <div class='list cap' role='region' aria-label='Option grants editor'>
      ${rows}
      <button data-act='add-grant'>+ Add option grant</button>
    </div>`;
}

/** Pay-to-play outcomes in the priced round and the later rounds, with the same round without the provision ("vs"). */
function payToPlayTable(path: RoundPath, c: string): string {
  if (path.payToPlay.length === 0) return '';
  const holders = path.payToPlay
    .flatMap((round) =>
      round.holders.map(
        (h) => `<tr><th scope='row'>${esc(round.roundName)}: ${esc(h.name)}</th><td>${esc(h.series ?? '–')}</td>
          <td>${h.action === 'participated' ? 'Participates' : `Converts to ${h.convertedTo === 'lesser' ? esc(h.convertedName ?? 'lesser series') : 'common'}`}</td>
          <td>${fmtMoney(h.preferenceBefore, c)} → <b>${fmtMoney(h.preferenceAfter, c)}</b> <span class='muted'>vs ${fmtMoney(h.preferenceAfterWithout, c)}</span></td>
          <td>${stakePct(h.pctAfter)} <span class='muted'>vs ${stakePct(h.pctAfterWithout)}</span></td></tr>`,
      ),
    )
    .join('');
  const rounds = path.payToPlay
    .map(
      (round) => `<tr><th scope='row'>${esc(round.roundName)}</th>
        <td>${esc(fmtMoney(round.totalPreference, c))} <span class='muted'>vs ${esc(fmtMoney(round.totalPreferenceWithout, c))}</span></td>
        <td>${stakePct(round.founderPctAfter)} <span class='muted'>vs ${stakePct(round.founderPctAfterWithout)}</span></td>
        <td>${stakePct(round.existingPctAfter)} <span class='muted'>vs ${stakePct(round.existingPctAfterWithout)}</span></td></tr>`,
    )
    .join('');
  return `<h2>Pay-to-play</h2>
    <p class='muted'>In a round with a pay-to-play provision, an existing preferred holder that does not participate (does not buy its pro rata share of the round) and whose series is priced down (the round price is below its own price per share) converts to common stock, or to a lesser series, keeping its shares and losing its liquidation preference (or part of it). A holder that participates keeps its preferred and buys its full pro rata share of the round. Ownership is unchanged by a conversion; participation adds shares, so the other holders are diluted slightly more. "vs" is the same round without pay-to-play.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Pay-to-play holders, scrollable'><table><caption class='sr-only'>Pay-to-play outcomes</caption><tr><th scope='col'>Round: holder</th><th scope='col'>Series</th><th scope='col'>Choice</th><th scope='col'>Liquidation preference</th><th scope='col'>Ownership</th></tr>${holders}</table></div>
    <div class='scroll' tabindex='0' role='region' aria-label='Pay-to-play effect on the round, scrollable'><table><caption class='sr-only'>Pay-to-play effect on the round</caption><tr><th scope='col'>Round</th><th scope='col'>Total preferences</th><th scope='col'>Founders</th><th scope='col'>Existing holders</th></tr>${rounds}</table></div>`;
}

/** Pay-to-play editor for the priced round: converts non-participants to common, or to a 0.5x shadow series. */
function payToPlayFields(t: { participating?: string[]; convertTo?: unknown } | undefined): string {
  const mode = t === undefined ? '' : typeof t.convertTo === 'object' && t.convertTo !== null ? 'lesser' : 'common';
  const ids = (t?.participating ?? []).join(', ');
  return `<div class='fields'>
      <label class='f'><span>Pay-to-play</span><select data-s='round' data-k='payToPlay' aria-label='Pay-to-play provision in this round'><option value=''${mode === '' ? ' selected' : ''}>No</option><option value='common'${mode === 'common' ? ' selected' : ''}>Yes: non-participants convert to common</option><option value='lesser'${mode === 'lesser' ? ' selected' : ''}>Yes: convert to a 0.5x shadow series</option></select></label>
      <label class='f'><span>Participating holder ids</span><input type='text' data-s='round' data-k='payToPlayParticipating' value='${esc(ids)}' placeholder='comma separated' aria-label='Pay-to-play participating shareholder ids'></label>
    </div>
    <p class='muted'>Pay-to-play (a down-round term): an existing preferred holder not listed as participating whose series is priced below its own price per share converts to common (or a 0.5x shadow series): it keeps its shares and loses its liquidation preference. Listed holders keep their preferred and buy their full pro rata share of the round. Set exact terms (series, lesser multiple, participants) through the assistant.</p>`;
}

/**
 * Rounds after the priced round (`ws.capTable.laterRounds`), the dilution path through them, and an editor.
 * `path` is null when it could not be computed (`error` says why) or no round is modelled.
 */
function laterRoundsSection(ws: Workspace, c: string, roundLabel: string, path: RoundPath | null, error: string | null): string {
  const later = ws.capTable.laterRounds ?? [];
  const editor = later
    .map(
      (r, i) => `<div class='saferow laterrow' role='group' aria-label='Later round ${i + 1}: ${esc(r.name ?? '')}'>
          <label class='f'><span>Round name</span><input type='text' maxlength='80' data-s='later' data-i='${i}' data-k='name' value='${esc(r.name ?? '')}' aria-label='Round name, later round ${i + 1}'></label>
          <label class='f'><span>Pre-money (${esc(c)})</span><input type='number' min='1' step='any' data-s='later' data-i='${i}' data-k='preMoney' value='${Number(r.preMoney) || 0}' aria-label='Pre-money valuation (${esc(c)}), later round ${i + 1}'></label>
          <label class='f'><span>Investment (${esc(c)})</span><input type='number' min='1' step='any' data-s='later' data-i='${i}' data-k='investment' value='${Number(r.investment) || 0}' aria-label='New investment (${esc(c)}), later round ${i + 1}'></label>
          <label class='f'><span>Pool after, %</span><input type='number' min='0' max='50' step='any' data-s='later' data-i='${i}' data-k='targetPoolPct' value='${Number(r.targetPoolPct) || 0}' aria-label='Post-round option pool %, later round ${i + 1}'></label>
          <label class='f'><span>Top-up shares</span><input type='number' min='0' step='1' data-s='later' data-i='${i}' data-k='poolTopUp.shares' value='${Number(r.poolTopUp?.shares) || 0}' aria-label='Pool top-up shares, later round ${i + 1}'></label>
          <label class='f'><span>Top-up % of post</span><input type='number' min='0' max='50' step='any' data-s='later' data-i='${i}' data-k='poolTopUp.percentOfPost' value='${Number(r.poolTopUp?.percentOfPost) || 0}' aria-label='Pool top-up percent of post-money, later round ${i + 1}'></label>
          <label class='f'><span>Its pro rata %</span><input type='number' min='0' max='100' step='any' data-s='later' data-i='${i}' data-k='proRataPct' value='${Number(r.proRataPct) || 0}' aria-label='Pro rata take-up % of its investors in later rounds, later round ${i + 1}'></label>
          <label class='f'><span>Pay-to-play</span><select data-s='later' data-i='${i}' data-k='payToPlay' aria-label='Pay-to-play provision, later round ${i + 1}'>${[['', 'No'], ['common', 'Yes: non-participants convert to common'], ['lesser', 'Yes: to a 0.5x shadow series']].map(([v, l]) => `<option value='${v}'${(r.payToPlay === undefined ? '' : typeof r.payToPlay.convertTo === 'object' && r.payToPlay.convertTo !== null ? 'lesser' : 'common') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class='f'><span>Participating holder ids</span><input type='text' data-s='later' data-i='${i}' data-k='payToPlayParticipating' value='${esc((r.payToPlay?.participating ?? []).join(', '))}' placeholder='comma separated' aria-label='Pay-to-play participating shareholder ids, later round ${i + 1}'></label>
          <button data-act='del-later' data-i='${i}' aria-label='Remove later round ${esc(r.name || String(i + 1))}'>×</button>
        </div>`,
    )
    .join('');
  const add =
    later.length < MAX_LATER_ROUNDS
      ? `<button data-act='add-later'>+ Add a later round</button>`
      : `<p class='muted'>Up to ${MAX_LATER_ROUNDS} later rounds.</p>`;
  let table = '';
  if (error) {
    table = `<div class='banner'>${esc(error)}</div>`;
  } else if (path && path.results.length > 1) {
    const head = path.stages.map((s) => `<th scope='col'>${esc(s.roundName ? `After ${s.label}` : 'Today')}</th>`).join('');
    const body = pathRows(path)
      .map(
        (row) =>
          `<tr><th scope='row'>${esc(row.name)} <span class='muted'>${esc(row.kind === 'new-investor' ? 'investor' : kindLabel(row.kind))}</span></th>${row.pcts
            .map((p, i) => `<td>${p === null ? '–' : i === row.pcts.length - 1 ? `<b>${stakePct(p)}</b>` : stakePct(p)}</td>`)
            .join('')}</tr>`,
      )
      .join('');
    const prices = `<tr class='total'><th scope='row'>Price per share</th>${path.stages.map((s) => `<td>${s.pricePerShare === null ? '–' : esc(fmtSharePrice(s.pricePerShare, c))}</td>`).join('')}</tr>
      <tr class='total'><th scope='row'>Post-money</th>${path.stages.map((s) => `<td>${s.postMoney === null ? '–' : esc(fmtMoney(s.postMoney, c))}</td>`).join('')}</tr>`;
    table = `${list([...path.insights, ...path.warnings.map((w) => `Warning: ${w}`)])}
    <div class='scroll' tabindex='0' role='region' aria-label='Dilution path, scrollable'><table><caption class='sr-only'>Fully diluted ownership after each round</caption><tr><th scope='col'>Holder</th>${head}</tr>${body}${prices}</table></div>
    ${antiDilutionTable(path, c)}`;
  } else if (path) {
    table = list(path.warnings.map((w) => `Warning: ${w}`));
  }
  return `<h2>Later rounds</h2>
    <p class='muted'>Rounds after ${esc(roundLabel)}, in order: how much each holder owns after each one. Each round starts from the cap table the round before it leaves: SAFEs, notes and earlier investors keep their shares and liquidation preferences, and the pool is topped up again. Holders with a pro rata % (and a round's investors, by its pro rata %) buy their share of each later round out of it. Anti-dilution is modelled for convertible notes that have it (broad-based or narrow-based weighted average, full ratchet) and pay-to-play can be set on the priced round or a later round; secondary sales are modelled at the priced round's close (see Secondary sales); option grants carry their strikes into the later rounds (exercised shares are common stock). Anti-dilution for the round's other preferred shares, secondary sales and option grants between later rounds are not modelled.</p>
    ${table}
    <div class='list cap' tabindex='0' role='region' aria-label='Later rounds editor, scrollable'>
      ${editor}
      ${add}
    </div>`;
}

/** A sensible next round to edit: 3x the last post-money, selling 20%, a 10% pool, the next series name. */
export function nextLaterRound(ws: Workspace): { name: string; preMoney: number; investment: number; targetPoolPct: number } | null {
  const round = ws.capTable.round;
  if (!round || !(round.preMoney > 0) || !(round.investment > 0)) return null;
  const later = ws.capTable.laterRounds ?? [];
  const last = later[later.length - 1] ?? round;
  const post = last.preMoney + last.investment;
  const used = new Set([round, ...later].map((r) => (r.name ?? '').trim().toLowerCase()));
  const name = ['Series A', 'Series B', 'Series C', 'Series D', 'Series E', 'Series F'].find((n) => !used.has(n.toLowerCase())) ?? `Round ${later.length + 2}`;
  const preMoney = Math.round(post * 3);
  return { name, preMoney, investment: Math.round(preMoney / 4), targetPoolPct: 10 };
}

const captable: ViewDefinition = {
  id: 'captable',
  label: 'Cap table',
  render(s: State, ctx: UiContext): string {
    const ws = s.workspace;
    const c = ws.company.currency;
    // The audit the assistant last ran (`cap_table_audit`) and the draft it last made (`term_sheet_draft`) show at
    // the top of the view, above the saved numbers.
    const audit = capTableAuditPanel(ctx.capTableAudit);
    const termSheet = termSheetPanel(ctx.termSheet, c);
    // The investor returns the assistant last showed (`investor_returns`) show under it, above the saved numbers.
    const investorReturns = investorReturnsPanel(ctx.investorReturns, c);
    // The cofounder split the assistant last showed (`cofounder_split`) shows under them, above the saved numbers.
    const founderSplit = founderSplitPanel(ctx.founderSplit);
    // The grant planner: plan option grants for planned hires (an editable draft; the same model as equity_grant_planner).
    const grantPlanner = grantPlannerPanel(s);
    const round = ws.capTable.round;
    const roundComplete = !!round && (round.preMoney ?? 0) > 0 && (round.investment ?? 0) > 0;
    const noHolders = (ws.capTable.holders ?? []).length === 0;
    // An empty cap table, or one whose holders all have 0 shares (which cannot be priced), opens the editor so
    // the rows that need filling in are on screen instead of behind a closed disclosure.
    const noHolderShares = noHolders || (ws.capTable.holders ?? []).every((h) => !(Number(h.shares) > 0));
    const roundFields = `<h2>Priced round</h2>
      <p class='muted'>Terms of the next priced round. The pre-money valuation and the new investment set the round price and post-money; leave both at 0 to model SAFEs only. A round without both amounts is kept on this screen only, not saved: enter both and it is saved with its name and terms.</p>
      <div class='fields'>
        <label class='f'><span>Round name</span><input type='text' maxlength='80' data-s='round' data-k='name' value='${esc(round?.name ?? '')}'></label>
        <label class='f'><span>Lead investor</span><input type='text' maxlength='80' data-s='round' data-k='investor' value='${esc(round?.investor ?? '')}'></label>
      </div>
      <div class='fields'>
        ${field('round', 'preMoney', 'Pre-money valuation', round?.preMoney, c)}
        ${field('round', 'investment', 'New investment', round?.investment, c)}
        ${field('round', 'targetPoolPct', 'Post-round option pool', round?.targetPoolPct, '% unissued')}
      </div>
      <div class='fields'>
        ${field('round', 'poolTopUp.shares', 'Pool top-up shares', round?.poolTopUp?.shares, 'new shares')}
        ${field('round', 'poolTopUp.percentOfPost', 'or pool top-up', round?.poolTopUp?.percentOfPost, '% of post-money')}
      </div>
      <p class='muted'>Pool top-up before the round closes: new unallocated option shares (whole shares), or a percent (0 to 50) that sizes the pool to that share of post-money fully diluted. Entering either replaces the post-round option pool target above. The new shares are issued pre-money, so existing holders bear the dilution; the new investors' ownership and price per share are unchanged.</p>
      <div class='fields'>
        <label class='f'><span>Close date</span><input type='date' min='${DATE_MIN}' max='${DATE_MAX}' data-s='round' data-k='closeDate' value='${esc(round?.closeDate ?? '')}'><em>notes accrue interest to it</em></label>
        ${field('round', 'proRataPct', "Its investors' pro rata", round?.proRataPct, '% in later rounds')}
      </div>
      ${roundComplete ? `${liquidationFields(round?.liquidation, c)}${payToPlayFields(round?.payToPlay)}` : `<p class='muted'>Both a pre-money valuation and an investment are needed before the round is modelled; until then, only capped SAFEs convert.</p>`}`;
    // Keep the editor available even when the table is empty or the current numbers cannot be priced.
    const grantList = ws.capTable.optionGrants ?? [];
    const grantedShown = grantList.length
      ? `<p class='muted'>Options granted: ${fmtNum(grantList.reduce((t, g) => t + (Number(g.shares) || 0), 0))} shares (the sum of the option grants below).</p>`
      : field('capTable', 'optionsGranted', 'Options already granted', ws.capTable.optionsGranted ?? 0, 'shares');
    const editors = `<details class='detail' data-keep='cap-editors'${noHolderShares ? ' open' : ''}><summary>Edit shareholders, option pool, SAFEs, notes, secondary sales and option grants</summary>
      ${holdersEditor(ws)}
      <h2>Option pool</h2>
      <p class='muted'>Granted options count as fully diluted shares today. The unissued pool is reserved for future hires; a priced round can top it up to the target percentage, and that top-up dilutes existing holders and post-money SAFEs (pre-money SAFEs count it in their cap price, so it does not dilute them).</p>
      <div class='fields'>
        ${grantedShown}
        ${field('capTable', 'optionPoolAvailable', 'Unissued option pool', ws.capTable.optionPoolAvailable ?? 0, 'shares')}
      </div>
      ${optionGrantsEditor(ws, c)}
      ${safesEditor(ws, c)}
      ${notesEditor(ws, c)}
      ${secondariesEditor(ws, c)}
    </details>`;
    if (noHolders) {
      return `${audit}${termSheet}${investorReturns}${founderSplit}${grantPlanner}<h2>Start the cap table</h2>
        <p class='muted'>No shareholders yet. Add founders, employees and investors in the editor below, import a CSV${ctx.canAsk === false ? '' : ', or tell the assistant who owns what — for example: “two founders with 4.5M and 3.5M shares and a 1M share option pool.”'}</p>
        ${roundFields}${editors}`;
    }
    // Before a priced round, a note is debt: interest accrues to the exit date (view-only, like the exit value).
    // With a round the notes convert on interest to its close date, so the exit date does not matter.
    const exitDate = !roundComplete && ctx.exitDate && plausibleDate(ctx.exitDate) ? ctx.exitDate.trim() : '';
    // Option vesting is measured at the round close date, else the exit date, else today.
    const asOf = plausibleDate(s.today) ? s.today.trim() : undefined;
    let r;
    try {
      r = computeCapTable({ ...ws.capTable, currency: c, ...(asOf ? { asOf } : {}), ...(exitDate ? { exitDate } : {}) });
    } catch (err) {
      return `${audit}${termSheet}${investorReturns}${founderSplit}${grantPlanner}<div class='banner'>${esc(err instanceof Error ? err.message : String(err))}</div>${roundFields}${editors}${ocfExportBlock()}`;
    }
    const roundLabel = (r.roundName ?? '').trim() || 'the round';
    // Later rounds: the dilution path, and the exit after the last round (every series keeps its preference).
    let path: RoundPath | null = null;
    let pathError: string | null = null;
    if (r.hasRound) {
      try {
        path = computeRoundPath({ ...ws.capTable, currency: c, ...(asOf ? { asOf } : {}), ...(exitDate ? { exitDate } : {}) });
      } catch (err) {
        pathError = err instanceof Error ? err.message : String(err);
      }
    }
    const exitTable = path?.final ?? r;
    const exitAfter = path && path.results.length > 1 ? path.finalRoundName : null;
    const later = r.hasRound
      ? laterRoundsSection(ws, c, roundLabel, path, pathError)
      : (ws.capTable.laterRounds ?? []).length
        ? `<h2>Later rounds</h2><p class='muted'>Later rounds are modelled after the priced round: set the priced round's pre-money valuation and investment first.</p>`
        : '';
    const diluters = [
      ...(r.safePctAfter > 0 ? ['SAFE conversions'] : []),
      ...(r.notePctAfter > 0 ? ['note conversions'] : []),
      ...(r.poolTopUp > 0 ? ['the option pool top-up'] : []),
      "the new investor's shares",
    ];
    const afterNote = r.hasRound
      ? `After is ownership once ${esc(roundLabel)} closes: existing holders are diluted by ${joinWords(diluters)}. Value is each stake at the round price.`
      : r.safePctAfter > 0
        ? 'No priced round is modelled, so After shows capped SAFEs converted at their caps; uncapped SAFEs and discounts need a round price.'
        : r.optionsExercised > 0
          ? 'No priced round is modelled and no SAFE converts; After shows the exercised options as common shares (fully diluted ownership of every other row is unchanged).'
          : 'No priced round is modelled and no SAFE converts yet, so After equals Before; add a valuation cap or a priced round to see dilution.';
    // Each figure is rounded on its own, as in the text the model reads (call 12): a column
    // rounded as a whole (`apportion()`, largest remainder) showed figures the model never saw,
    // and equal stakes as unequal. The Total row is the exact sum.
    const afterById = new Map(r.rows.map((row) => [row.id, row.pctAfter]));
    // The discount-only SAFE warning is about a sale before a round (it can take up to amount / discount rate);
    // in a dissolution the safe gets its Purchase Amount back by its own terms, so the warning does not apply.
    const warnings = ctx.exitMode === 'dissolution' ? r.warnings.filter((x) => !/discount-only SAFE can take more/.test(x)) : r.warnings;
    const rows = r.rows
      .map(
        (row) => `<tr><th scope='row'>${esc(row.name)} <span class='muted'>${esc(kindLabel(row.kind))}</span></th>
        <td>${row.pctBefore > 0 ? stakePct(row.pctBefore) : '–'}</td><td><b>${stakePct(row.pctAfter)}</b></td>
        <td style='text-align:left' aria-hidden='true'><span class='bar' style='width:${Math.max(1, row.pctAfter * 1.4).toFixed(0)}px'></span></td>
        <td>${row.value === null ? '–' : fmtMoney(row.value, c)}</td></tr>`,
      )
      .join('');
    const ownershipTotal = totalRow([
      esc(fmtPct(sum(r.rows.map((row) => row.pctBefore)))),
      `<b>${esc(fmtPct(sum(r.rows.map((row) => row.pctAfter))))}</b>`,
      '',
      '',
    ]);
    // A sale (a Liquidity Event) or a Dissolution Event (the company shuts down): in a dissolution a SAFE
    // before a priced round takes its Purchase Amount back and never converts (YC post-money safe, 1(c)).
    const dissolution = ctx.exitMode === 'dissolution';
    const w = exitWaterfall(exitTable, ctx.exitValue, { dissolution, ...(path ? { optionCash: path.optionCash } : {}) });
    const exit = w.payouts;
    // SAFEs before any priced round (no shares yet: an uncapped or discount-only SAFE has no `liquidity`):
    // paid their Purchase Amount back in a dissolution.
    const preRoundSafe = new Set(exitTable.exit.filter((x) => x.kind === 'safe' && x.shares === 0).map((x) => x.id));
    // A note before a priced round: debt repaid its principal plus interest accrued to the exit date (principal
    // only without one), ahead of every SAFE and share. Its take reads "Debt", not "Preference" (it is a loan).
    const preRoundNoteIds = new Set(exitTable.exit.filter((x) => x.kind === 'note' && x.shares === 0).map((x) => x.id));
    const preRoundNote = preRoundNoteIds.size > 0;
    const debtSentence = preRoundNote
      ? `The convertible notes are debt here: their principal ${exitDate ? `plus interest accrued to ${exitDate} is` : 'is'} repaid first${exitDate ? '' : ', without interest (set an exit date to include interest accrued to it)'}. `
      : '';
    // Option grants with a strike: paid their spread when in the money, nothing when out of the money. When every
    // grant with a strike is fully exercised no option is left in the exit, and the note says so instead of
    // "Ignores option strike prices" (the strikes were used: they were paid on exercise).
    const struck = exitTable.exit.some((x) => (x.strike ?? 0) > 0);
    const unvestedOnly = !struck && exitTable.optionsUnvested > 0;
    const allStrikesExercised =
      !struck && !unvestedOnly && exitTable.optionGrants.some((g) => g.strikePrice > 0) && exitTable.optionGrants.every((g) => g.exercised >= g.shares);
    const vestNote = exitTable.optionsUnvested > 0 && exitTable.vestingAsOf
      ? ` Unvested options (${fmtNum(exitTable.optionsUnvested)} on ${esc(exitTable.vestingAsOf)}) are not exercisable and are not paid at an exit; only the vested unexercised options are.`
      : '';
    const optionsNote = struck
      ? `Vested unexercised options with a strike are paid their spread (common price less strike) when in the money and nothing when out of the money; the strike is cash to the company on exercise${w.strikeCash > 0 ? ` (${fmtMoney(w.strikeCash, c)} at this exit, not in the payouts)` : ''}.${vestNote} ${debtSentence}Taxes, other debt and deal costs are ignored.`
      : unvestedOnly
        ? `No vested unexercised options are left to be paid a spread: the unvested options are not exercisable and are not paid.${vestNote} ${debtSentence}Taxes, other debt and deal costs are ignored.`
      : allStrikesExercised
        ? `All option grants with a strike price are fully exercised, so no unexercised options remain to be paid a spread: the exercised shares are common stock, paid the common price having paid the strike. ${debtSentence}Taxes, other debt and deal costs are ignored.`
        : `${debtSentence}Ignores option strike prices, taxes, ${preRoundNote ? 'other debt' : 'debt'} and deal costs.`;
    const strikeGrants = (ws.capTable.optionGrants ?? []).some((g) => (Number(g.strikePrice) || 0) > 0);
    const takesLabel = (p: (typeof exit)[number]): string =>
      dissolution && preRoundSafe.has(p.id) ? 'Purchase Amount back' : preRoundNoteIds.has(p.id) ? 'Debt' : TAKES[p.takes];
    // With pay-to-play in any round: the same exit without the provision, as "vs".
    const withoutExit = path?.finalWithoutPayToPlay && path.payToPlay.length ? exitWaterfall(path.finalWithoutPayToPlay, ctx.exitValue, { breakpoints: false, dissolution, optionCash: path.optionCash }) : null;
    const withoutPayout = withoutExit ? new Map(withoutExit.payouts.map((p) => [p.id, p.payout])) : null;
    const payouts =
      exit
        .map((p) => `<tr><th scope='row'>${esc(p.name)}</th><td>${stakePct(p.pct)}</td><td>${takesLabel(p)}</td><td>${fmtMoney(p.payout, c)}${withoutPayout ? ` <span class='muted'>vs ${fmtMoney(withoutPayout.get(p.id) ?? 0, c)}</span>` : ''}</td></tr>`)
        .join('') +
      (exit.length > 0 ? totalRow([esc(fmtPct(sum(exit.map((p) => p.pct)))), '', fmtMoney(sum(exit.map((p) => p.payout)), c)]) : '');
    const prefSeries = w.series.filter((x) => x.preference > 0);
    const breaks = prefSeries
      .filter((x) => x.breakpoint !== null)
      .map((x) => `${joinWords(x.names.slice(0, 3))}${x.names.length > 3 ? ' and others' : ''} converts above ${fmtMoney(x.breakpoint!, c)}`);
    const dissolutionNote = dissolution
      ? `Dissolution Event: the company shuts down and distributes what is left (creditors and debt first).${preRoundSafe.size ? ' Each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event).' : ''} `
      : '';
    // Before a round, a dissolution repays notes as debt and pays each SAFE its Purchase Amount only, never the
    // greater of preference or as-converted; after a round the split is the same as a sale's. A sale before a
    // round with a note also repays the debt first (round-28 QA: it used to say "Preferred is paid first").
    const preRoundDebt = preRoundNote || (dissolution && preRoundSafe.size > 0);
    const prefSentence = preRoundDebt
      ? `Debt is repaid first, then preferences by seniority; preferred stock takes the greater of its preference or its as-converted share${dissolution && preRoundSafe.size ? ', and each SAFE before a round takes its Purchase Amount only' : ''}.`
      : 'Preferred is paid first, by seniority; each series then takes the greater of its preference or its as-converted share.';
    // A pre-round note is debt, not preferred stock: the total that includes it says so ("Note debt" when there is
    // no preferred stock or SAFE beside it).
    const prefHeading = preRoundNote ? (prefSeries.some((x) => !x.key.startsWith('debt:')) ? 'Debt and liquidation preferences' : 'Note debt') : 'Liquidation preferences';
    // A sale: the exercise cash already paid plus the strike withheld at this exit, not in the payouts. A
    // dissolution: the company is distributing its cash, so exercise cash already received is part of the amount
    // left to distribute (if not spent), not extra proceeds of the exit; the strike withheld is named in the
    // options note (QA round 29).
    const companyNote = dissolution
      ? w.optionCash > 0
        ? ` Option exercises already paid ${fmtMoney(w.optionCash, c)} to the company; in a wind-down that cash is part of the company's cash (the amount left to distribute, if not spent), not extra proceeds of the exit.`
        : ''
      : w.companyProceeds > 0
        ? ` Cash the company receives from options by this exit: ${fmtMoney(w.companyProceeds, c)} (${fmtMoney(w.optionCash, c)} already paid at exercise${w.strikeCash > 0 ? ` plus ${fmtMoney(w.strikeCash, c)} withheld at this exit` : ''}), not in the payouts; the exercise cash is added to the cash in the bank on the Runway view.`
        : '';
    const exitNote =
      dissolutionNote +
      (prefSeries.length === 0
        ? 'No liquidation preferences: everyone is paid by ownership.'
        : `${prefHeading} total ${fmtMoney(w.totalPreference, c)} (${joinWords([...new Set(prefSeries.map(termsText))])}). ${prefSentence}${breaks.length ? ` ${breaks.join('; ')}.` : ''}${
            w.stable
              ? ''
              : ' At this exit no choice is stable for every series (SAFEs next to earlier preferred stock, before a new round): the split shown converts each series that gains by converting, in order. A lawyer’s waterfall may differ.'
          }`);
    return `${audit}${termSheet}${investorReturns}${founderSplit}${grantPlanner}<div class='tiles'>
      ${tile('Founders', fmtStakePct(r.founderPctAfter), `from ${fmtStakePct(r.founderPctBefore)}`, r.founderPctAfter < 50 && r.hasRound ? 'g-ok' : '')}
      ${tile('Founder dilution', fmtPct(r.founderDilutionPct), r.hasRound ? `through ${roundLabel}` : 'from SAFEs')}
      ${tile('SAFEs convert to', fmtPct(r.safePctAfter), `${r.safeConversions.length} outstanding`)}
      ${tile('Post-money', r.postMoney === null ? '–' : fmtMoney(r.postMoney, c), r.pricePerShare === null ? 'no priced round' : `${fmtSharePrice(r.pricePerShare, c)} per share`)}
    </div>
    ${list([...r.insights, ...warnings.map((w) => `Warning: ${w}`)])}
    <h2>Ownership${r.hasRound ? ` after ${esc(roundLabel)}` : ''}</h2>
    <p class='muted'>${afterNote}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Ownership table, scrollable'><table><caption class='sr-only'>Ownership before and after</caption><tr><th scope='col'>Holder</th><th scope='col'>Before</th><th scope='col'>After</th><th scope='col'><span class='sr-only'>Bar</span></th><th scope='col'>Value</th></tr>${rows}${ownershipTotal}</table></div>
    <p class='muted'>Each figure is rounded on its own, as in the assistant's summary, so the rows can add up to 99.9% or 100.1%; the Total row is the exact sum.</p>
    ${safeTable(r, c, afterById)}
    ${notesTable(r, c, afterById, exitDate)}
    ${r.hasRound ? allocationTable(r, c, roundLabel) : ''}
    ${secondaryTable(r, c)}
    ${optionGrantsTable(r, c)}
    ${path ? payToPlayTable(path, c) : ''}
    ${roundFields}
    ${later}
    ${offersSection(ws, ctx, asOf)}
    ${editors}
    ${ocfExportBlock()}
    <h2>Exit waterfall${exitAfter ? ` after ${esc(exitAfter)}` : ''}</h2>
    <div class='fields'>${field('exit', 'value', dissolution ? 'Amount left to distribute (planning figure, not saved)' : 'Exit value (planning figure, not saved)', ctx.exitValue, c)}<label class='f'><span>Event</span><select data-s='exit' data-k='mode' aria-label='Sale or dissolution'><option value='sale'${dissolution ? '' : ' selected'}>Sale (Liquidity Event)</option><option value='dissolution'${dissolution ? ' selected' : ''}>Dissolution (wind-down)</option></select></label><label class='f'><span>Exit date</span><input type='date' min='${DATE_MIN}' max='${DATE_MAX}' data-s='exit' data-k='date' value='${esc(ctx.exitDate ?? '')}'><em>notes accrue interest to it, before a priced round</em></label></div>
    <p class='muted'>${esc(exitNote)}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Exit payouts, scrollable'><table><caption class='sr-only'>Exit payouts</caption><tr><th scope='col'>Holder</th><th scope='col'>Ownership</th><th scope='col'>Takes</th><th scope='col'>Payout</th></tr>${payouts}</table></div>
    <p class='muted'>Ownership is as converted, without the unissued pool.${withoutPayout ? ' The second payout ("vs") is the same exit with no pay-to-play provision.' : ''} ${dissolution ? 'In a dissolution each SAFE holder is paid its Purchase Amount only (YC post-money safe, Dissolution Event), not the as-converted amount a sale can pay. ' : ''}${optionsNote}${companyNote} A planning model, not legal or tax advice.</p>`;
  },
  brief(s: State): Brief | null {
    const ws = s.workspace;
    const c = ws.company.currency;
    if ((ws.capTable.holders ?? []).length === 0) {
      return { headline: 'Cap table not set up', sub: 'Add shareholders or import a CSV.', stats: [] };
    }
    try {
      const r = computeCapTable({ ...ws.capTable, currency: c, ...(plausibleDate(s.today) ? { asOf: s.today.trim() } : {}) });
      return {
        headline: `Founders ${fmtStakePct(r.founderPctAfter)}`,
        sub: r.hasRound ? `after ${r.roundName ?? 'the round'}` : 'before the next round',
        stats: [
          { label: 'Founder dilution', value: fmtPct(r.founderDilutionPct) },
          { label: 'SAFEs convert to', value: fmtPct(r.safePctAfter), sub: `${r.safeConversions.length} outstanding` },
          { label: 'Post-money', value: r.postMoney === null ? '–' : fmtMoney(r.postMoney, c) },
        ],
      };
    } catch (err) {
      return { headline: 'Cap table needs attention', sub: err instanceof Error ? err.message : String(err), stats: [] };
    }
  },
};

export default captable;
