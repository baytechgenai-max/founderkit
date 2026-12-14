import { computeCapTable, exitWaterfall, fmtMoney, fmtNum, fmtPct, fmtSharePrice, fmtStakePct, type SafeBasis } from '@founderkit/core';
import { esc, field, list, tile } from '../components';
import type { Brief, State, UiContext, ViewDefinition } from '../types';
import type { Workspace } from '../types';

const BASIS_LABELS: Record<SafeBasis, string> = {
  cap: 'Valuation cap',
  discount: 'Discount',
  round: 'Round price',
  unconverted: 'Not converted',
};

const TAKES = { common: 'Common', preference: 'Preference', converted: 'Converts', participating: 'Preference + share' } as const;

/** "1x non-participating", "2x participating capped at 3x, seniority 1" (as in the assistant's summary). */
const termsText = (s: { multiple: number; participating: boolean; capMultiple: number | null; seniority: number }): string =>
  `${s.multiple}x ${s.participating ? (s.capMultiple === null ? 'participating' : `participating capped at ${s.capMultiple}x`) : 'non-participating'}${s.seniority ? `, seniority ${s.seniority}` : ''}`;

const HOLDER_KINDS = ['founder', 'investor', 'employee', 'advisor', 'other'] as const;
const SAFE_KINDS = ['post-money', 'pre-money'] as const;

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
  const holders = (ws.capTable.holders ?? []) as Array<{ id?: string; name: string; kind?: string; shares: number }>;
  const rows =
    holders
      .map(
        (h, i) => `<div class='row holder' role='group' aria-label='Shareholder ${i + 1}: ${esc(h.name)}'>
          <label class='f'><span>Name</span><input type='text' maxlength='80' data-l='holders' data-i='${i}' data-k='name' value='${esc(h.name)}' aria-label='Name, shareholder ${i + 1}'></label>
          <label class='f'><span>Kind</span><select data-l='holders' data-i='${i}' data-k='kind' aria-label='Kind, shareholder ${i + 1}'>${HOLDER_KINDS.map((k) => `<option value='${k}'${(h.kind ?? 'other') === k ? ' selected' : ''}>${titleCase(k)}</option>`).join('')}</select></label>
          <label class='f'><span>Shares</span><input type='number' min='0' step='1' data-l='holders' data-i='${i}' data-k='shares' value='${Number(h.shares) || 0}' aria-label='Shares, shareholder ${i + 1}'></label>
          <button data-act='del-row' data-l='holders' data-i='${i}' aria-label='Remove shareholder ${esc(h.name)}'>×</button>
        </div>`,
      )
      .join('') || `<div class='row empty'>No shareholders yet.</div>`;
  return `<h2>Shareholders</h2>
    <p class='muted'>Every row is added up; the order does not matter. Preferred shares from an earlier priced round keep their liquidation terms (set through the assistant); edits here do not change them.</p>
    <div class='list cap' tabindex='0' role='region' aria-label='Shareholders editor, scrollable'>
      ${rows}
      <button data-act='add-row' data-l='holders'>+ Add shareholder</button>
    </div>
    <details class='detail csv' data-keep='csv'>
      <summary>Import from CSV</summary>
      <p class='muted'>A name column and a shares column are enough; the optional third column is a role (founder, investor, employee, advisor, other). Carta stockholder exports work.</p>
      <div class='csv-bar'>
        <input type='file' id='csv-file' accept='.csv,text/csv' aria-label='Choose a CSV file'>
        <select id='csv-mode' aria-label='Import mode'><option value='replace'>Replace all</option><option value='append'>Append</option></select>
        <button data-act='import-csv'>Import CSV</button>
      </div>
      <textarea id='csv-text' rows='5' spellcheck='false' aria-label='CSV contents' placeholder='Name,Shares,Role&#10;Ada Lovelace,4500000,founder&#10;Grace Hopper,3500000,founder&#10;Northwind Ventures,500000,investor'></textarea>
    </details>`;
}

function safesEditor(ws: Workspace, c: string): string {
  const safes = (ws.capTable.safes ?? []) as Array<{
    id?: string;
    investor: string;
    amount: number;
    kind?: string;
    cap?: number;
    discountPct?: number;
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
          <button data-act='del-row' data-l='safes' data-i='${i}' aria-label='Remove SAFE from ${esc(s.investor)}'>×</button>
        </div>`,
      )
      .join('') || `<div class='row empty'>No SAFEs.</div>`;
  return `<h2>SAFEs</h2>
    <p class='muted'>A cap is the valuation the SAFE converts at: post-money for a post-money SAFE, pre-money for a pre-money SAFE (which is not diluted by the round's option pool top-up). A discount is a percentage off the round price. Leave either at 0 if the SAFE has neither.</p>
    <div class='list cap' tabindex='0' role='region' aria-label='SAFEs editor, scrollable'>
      ${rows}
      <button data-act='add-row' data-l='safes'>+ Add SAFE</button>
    </div>`;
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

const captable: ViewDefinition = {
  id: 'captable',
  label: 'Cap table',
  render(s: State, ctx: UiContext): string {
    const ws = s.workspace;
    const c = ws.company.currency;
    const round = ws.capTable.round;
    const roundComplete = !!round && (round.preMoney ?? 0) > 0 && (round.investment ?? 0) > 0;
    const noHolders = (ws.capTable.holders ?? []).length === 0;
    const roundFields = `<h2>Priced round</h2>
      <p class='muted'>Terms of the next priced round. The pre-money valuation and the new investment set the round price and post-money; leave both at 0 to model SAFEs only.</p>
      <div class='fields'>
        <label class='f'><span>Round name</span><input type='text' maxlength='80' data-s='round' data-k='name' value='${esc(round?.name ?? '')}'></label>
        <label class='f'><span>Lead investor</span><input type='text' maxlength='80' data-s='round' data-k='investor' value='${esc(round?.investor ?? '')}'></label>
      </div>
      <div class='fields'>
        ${field('round', 'preMoney', 'Pre-money valuation', round?.preMoney, c)}
        ${field('round', 'investment', 'New investment', round?.investment, c)}
        ${field('round', 'targetPoolPct', 'Post-round option pool', round?.targetPoolPct, '% unissued')}
      </div>
      ${roundComplete ? liquidationFields(round?.liquidation, c) : `<p class='muted'>Both a pre-money valuation and an investment are needed before the round is modelled; until then, only capped SAFEs convert.</p>`}`;
    // Keep the editor available even when the table is empty or the current numbers cannot be priced.
    const editors = `<details class='detail' data-keep='cap-editors'${noHolders ? ' open' : ''}><summary>Edit shareholders, option pool and SAFEs</summary>
      ${holdersEditor(ws)}
      <h2>Option pool</h2>
      <p class='muted'>Granted options count as fully diluted shares today. The unissued pool is reserved for future hires; a priced round can top it up to the target percentage, and that top-up dilutes existing holders and post-money SAFEs (pre-money SAFEs count it in their cap price, so it does not dilute them).</p>
      <div class='fields'>
        ${field('capTable', 'optionsGranted', 'Options already granted', ws.capTable.optionsGranted ?? 0, 'shares')}
        ${field('capTable', 'optionPoolAvailable', 'Unissued option pool', ws.capTable.optionPoolAvailable ?? 0, 'shares')}
      </div>
      ${safesEditor(ws, c)}
    </details>`;
    if (noHolders) {
      return `<h2>Start the cap table</h2>
        <p class='muted'>No shareholders yet. Add founders, employees and investors in the editor below, import a CSV, or tell the assistant who owns what — for example: “two founders with 4.5M and 3.5M shares and a 1M share option pool.”</p>
        ${roundFields}${editors}`;
    }
    let r;
    try {
      r = computeCapTable({ ...ws.capTable, currency: c });
    } catch (err) {
      return `<div class='banner'>${esc(err instanceof Error ? err.message : String(err))}</div>${roundFields}${editors}`;
    }
    const roundLabel = (r.roundName ?? '').trim() || 'the round';
    const diluters = [
      ...(r.safePctAfter > 0 ? ['SAFE conversions'] : []),
      ...(r.poolTopUp > 0 ? ['the option pool top-up'] : []),
      "the new investor's shares",
    ];
    const afterNote = r.hasRound
      ? `After is ownership once ${esc(roundLabel)} closes: existing holders are diluted by ${joinWords(diluters)}. Value is each stake at the round price.`
      : r.safePctAfter > 0
        ? 'No priced round is modelled, so After shows capped SAFEs converted at their caps; uncapped SAFEs and discounts need a round price.'
        : 'No priced round is modelled and no SAFE converts yet, so After equals Before; add a valuation cap or a priced round to see dilution.';
    // Each figure is rounded on its own, as in the text the model reads (call 12): a column
    // rounded as a whole showed figures the model never saw, and equal stakes as unequal.
    const afterById = new Map(r.rows.map((row) => [row.id, row.pctAfter]));
    const rows = r.rows
      .map(
        (row) => `<tr><th scope='row'>${esc(row.name)} <span class='muted'>${esc(row.kind)}</span></th>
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
    const w = exitWaterfall(r, ctx.exitValue);
    const exit = w.payouts;
    const payouts =
      exit
        .map((p) => `<tr><th scope='row'>${esc(p.name)}</th><td>${stakePct(p.pct)}</td><td>${TAKES[p.takes]}</td><td>${fmtMoney(p.payout, c)}</td></tr>`)
        .join('') +
      (exit.length > 0 ? totalRow([esc(fmtPct(sum(exit.map((p) => p.pct)))), '', fmtMoney(sum(exit.map((p) => p.payout)), c)]) : '');
    const prefSeries = w.series.filter((x) => x.preference > 0);
    const breaks = prefSeries
      .filter((x) => x.breakpoint !== null)
      .map((x) => `${joinWords(x.names.slice(0, 3))}${x.names.length > 3 ? ' and others' : ''} converts above ${fmtMoney(x.breakpoint!, c)}`);
    const exitNote =
      prefSeries.length === 0
        ? 'No liquidation preferences: everyone is paid by ownership.'
        : `Liquidation preferences total ${fmtMoney(w.totalPreference, c)} (${joinWords([...new Set(prefSeries.map(termsText))])}). Preferred is paid first, by seniority; each series then takes the greater of its preference or its as-converted share.${breaks.length ? ` ${breaks.join('; ')}.` : ''}${
            w.stable
              ? ''
              : ' At this exit no choice is stable for every series (SAFEs next to earlier preferred stock, before a new round): the split shown converts each series that gains by converting, in order. A lawyer’s waterfall may differ.'
          }`;
    return `<div class='tiles'>
      ${tile('Founders', fmtStakePct(r.founderPctAfter), `from ${fmtStakePct(r.founderPctBefore)}`, r.founderPctAfter < 50 && r.hasRound ? 'g-ok' : '')}
      ${tile('Founder dilution', fmtPct(r.founderDilutionPct), r.hasRound ? `through ${roundLabel}` : 'from SAFEs')}
      ${tile('SAFEs convert to', fmtPct(r.safePctAfter), `${r.safeConversions.length} outstanding`)}
      ${tile('Post-money', r.postMoney === null ? '–' : fmtMoney(r.postMoney, c), r.pricePerShare === null ? 'no priced round' : `${fmtSharePrice(r.pricePerShare, c)} per share`)}
    </div>
    ${list([...r.insights, ...r.warnings.map((w) => `Warning: ${w}`)])}
    <h2>Ownership${r.hasRound ? ` after ${esc(roundLabel)}` : ''}</h2>
    <p class='muted'>${afterNote}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Ownership table, scrollable'><table><caption class='sr-only'>Ownership before and after</caption><tr><th scope='col'>Holder</th><th scope='col'>Before</th><th scope='col'>After</th><th scope='col'><span class='sr-only'>Bar</span></th><th scope='col'>Value</th></tr>${rows}${ownershipTotal}</table></div>
    <p class='muted'>Each figure is rounded on its own, as in the assistant's summary, so the rows can add up to 99.9% or 100.1%; the Total row is the exact sum.</p>
    ${safeTable(r, c, afterById)}
    ${roundFields}
    ${editors}
    <h2>Exit waterfall</h2>
    <div class='fields'>${field('exit', 'value', 'Exit value (planning figure, not saved)', ctx.exitValue, c)}</div>
    <p class='muted'>${esc(exitNote)}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Exit payouts, scrollable'><table><caption class='sr-only'>Exit payouts</caption><tr><th scope='col'>Holder</th><th scope='col'>Ownership</th><th scope='col'>Takes</th><th scope='col'>Payout</th></tr>${payouts}</table></div>
    <p class='muted'>Ownership is as converted, without the unissued pool. Ignores option strike prices, taxes, debt and deal costs. A planning model, not legal or tax advice.</p>`;
  },
  brief(s: State): Brief | null {
    const ws = s.workspace;
    const c = ws.company.currency;
    if ((ws.capTable.holders ?? []).length === 0) {
      return { headline: 'Cap table not set up', sub: 'Add shareholders or import a CSV.', stats: [] };
    }
    try {
      const r = computeCapTable({ ...ws.capTable, currency: c });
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
