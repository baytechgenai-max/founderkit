/**
 * "Compare term sheets" on the cap table view: an editor for two to four offers for the next priced round, and the
 * comparison (`compareOffers` in code/src/offers.ts): the offers side by side, the founders' payout curve under each
 * with the crossovers, payouts at several sale prices, and what each term costs one term at a time.
 */
import { compareOffers, focusCurves, fmtMoney, fmtPct, fmtSharePrice, fmtStakePct, MAX_OFFERS, type OfferComparison, type PricedRound, type TermSheetOffer } from '@founderkit/core';
import { esc, list } from '../components';
import type { UiContext, Workspace } from '../types';

/** Line styles per offer: colour and dash, so the lines differ without colour too. */
const STYLES = ['o1', 'o2', 'o3', 'o4'] as const;
const DASH_WORDS = ['solid', 'dashed', 'dotted', 'dash-dot'] as const;

const offerField = (i: number, key: string, label: string, value: unknown, suffix: string, aria: string, min: string, max = ''): string =>
  `<label class='f'><span>${esc(label)}</span><input type='number' step='any' min='${min}'${max ? ` max='${max}'` : ''} data-s='offer' data-i='${i}' data-k='${esc(key)}' value='${Number(value) || 0}' aria-label='${esc(aria)}'><em>${esc(suffix)}</em></label>`;

/** The offer's pay-to-play provision: none, non-participants convert to common, or to a 0.5x shadow series. */
function payToPlayFields(o: TermSheetOffer, i: number): string {
  const p = o.payToPlay;
  const mode = p === undefined ? '' : typeof p.convertTo === 'object' && p.convertTo !== null ? 'lesser' : 'common';
  const who = `term sheet ${i + 1}`;
  return `<label class='f'><span>Pay-to-play</span><select data-s='offer' data-i='${i}' data-k='payToPlay' aria-label='Pay-to-play provision, ${who}'><option value=''${mode === '' ? ' selected' : ''}>No</option><option value='common'${mode === 'common' ? ' selected' : ''}>Yes: non-participants convert to common</option><option value='lesser'${mode === 'lesser' ? ' selected' : ''}>Yes: to a 0.5x shadow series</option></select></label>
    <label class='f'><span>Participating holder ids</span><input type='text' data-s='offer' data-i='${i}' data-k='payToPlayParticipating' value='${esc((p?.participating ?? []).join(', '))}' placeholder='comma separated' aria-label='Pay-to-play participating shareholder ids, ${who}'></label>`;
}

function editor(offers: TermSheetOffer[], c: string): string {
  const rows = offers
    .map((o, i) => {
      const t = o.liquidation ?? {};
      const part = t.participating === true;
      const who = `term sheet ${i + 1}`;
      return `<div class='noterow offerrow' role='group' aria-label='Term sheet ${i + 1}: ${esc(o.name)}'>
        <label class='f'><span>Investor</span><input type='text' maxlength='80' data-s='offer' data-i='${i}' data-k='name' value='${esc(o.name)}' aria-label='Investor, ${who}'></label>
        ${offerField(i, 'preMoney', `Pre-money (${c})`, o.preMoney, '', `Pre-money valuation (${c}), ${who}`, '1')}
        ${offerField(i, 'investment', `Investment (${c})`, o.investment, '', `Investment (${c}), ${who}`, '1')}
        ${offerField(i, 'targetPoolPct', 'Pool after, %', o.targetPoolPct ?? 0, '', `Option pool after the round %, ${who}`, '0', '50')}
        ${offerField(i, 'liquidation.multiple', 'Preference', t.multiple ?? 1, 'x', `Liquidation preference multiple, ${who}`, '0', '10')}
        <label class='f'><span>Participation</span><select data-s='offer' data-i='${i}' data-k='liquidation.participating' aria-label='Participation, ${who}'><option value='0'${part ? '' : ' selected'}>Non-participating</option><option value='1'${part ? ' selected' : ''}>Participating</option></select></label>
        ${part ? offerField(i, 'liquidation.participationCap', 'Cap', t.participationCap ?? 0, 'x, 0 = none', `Participation cap, ${who}`, '0', '20') : ''}
        ${offerField(i, 'liquidation.seniority', 'Seniority', t.seniority ?? 0, 'higher first', `Seniority, ${who}`, '0', '20')}
        ${payToPlayFields(o, i)}
        <button data-act='use-offer' data-i='${i}' aria-label='Use ${esc(o.name)} as the priced round'>Use as the round</button>
        <button data-act='del-offer' data-i='${i}' aria-label='Remove term sheet ${esc(o.name)}'>×</button>
      </div>`;
    })
    .join('');
  const add = offers.length < MAX_OFFERS ? `<button data-act='add-offer'>+ Add a term sheet</button>` : `<p class='muted'>Up to ${MAX_OFFERS} term sheets.</p>`;
  return `<div class='list cap' tabindex='0' role='region' aria-label='Term sheets editor, scrollable'>${rows}${add}</div>`;
}

/** Nice round chart width: the next 1, 2 or 5 x 10^n above `x`. */
function niceCeil(x: number): number {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

/**
 * The difference chart: how much more (above the zero line) or less the focus holder gets under each other offer
 * than under the first, by sale price, from 0 to a sale price that shows the crossovers (or 4x the largest
 * post-money). Plotting the difference, not the two payouts, keeps a $7M gap visible next to a $400M sale; a
 * crossover is where a line crosses zero.
 */
function chart(ws: Workspace, offers: TermSheetOffer[], cmp: OfferComparison, focus: string | undefined): string {
  const c = cmp.currency;
  const maxPost = Math.max(...cmp.offers.map((o) => o.salePostMoney));
  const cross = cmp.crossovers.filter((x) => x.below === 0 || x.above === 0).map((x) => x.exitValue).filter((x) => x <= 20 * maxPost);
  const top = niceCeil(Math.max(4 * maxPost, cross.length ? 1.25 * Math.max(...cross) : 0));
  const N = 160;
  const xs = Array.from({ length: N + 1 }, (_, i) => (top * i) / N);
  const shown = cmp.offers.map((o) => offers[o.index]!);
  const curves = focusCurves({ ...ws.capTable, currency: c }, shown, xs, { focus, afterLaterRounds: cmp.offers.some((o) => o.saleAfter !== null) });
  const base = curves[0] ?? [];
  const diffs = curves.slice(1).map((pts) => (pts.length && base.length ? pts.map((v, i) => v - base[i]!) : []));
  const W = 600;
  const H = 200;
  const P = 8;
  const all = diffs.flat();
  const hi = Math.max(1, ...all);
  const lo = Math.min(-1, ...all);
  const x = (v: number): number => P + (v / top) * (W - 2 * P);
  const y = (v: number): number => P + ((hi - v) / (hi - lo)) * (H - 2 * P);
  const zero = y(0).toFixed(1);
  const lines = diffs
    .map((pts, k) => (pts.length ? `<polyline points='${pts.map((v, i) => `${x(xs[i]!).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}' class='line ${STYLES[k + 1]}'/>` : ''))
    .join('');
  const marks = cross.filter((v) => v <= top).map((v) => `<line x1='${x(v).toFixed(1)}' x2='${x(v).toFixed(1)}' y1='0' y2='${H}' class='cross'/>`).join('');
  const beyond = cmp.crossovers.filter((v) => v.exitValue > top);
  const who = cmp.focusLabel === 'Founders' ? 'the founders' : cmp.focusLabel;
  const first = cmp.offers[0]!.name;
  const legend = [
    `<span class='lg'><svg width='26' height='8' aria-hidden='true'><line x1='0' x2='26' y1='4' y2='4' class='line zero'/></svg>${esc(first)} <span class='muted'>(the zero line)</span></span>`,
    ...cmp.offers.slice(1).map((o, k) => `<span class='lg'><svg width='26' height='8' aria-hidden='true'><line x1='0' x2='26' y1='4' y2='4' class='line ${STYLES[k + 1]}'/></svg>${esc(o.name)} <span class='muted'>(${DASH_WORDS[k + 1]})</span></span>`),
  ].join('');
  const peak = (k: number): string => {
    const d = diffs[k] ?? [];
    if (!d.length) return '';
    const i = d.reduce((best, v, j) => (Math.abs(v) > Math.abs(d[best]!) ? j : best), 0);
    return `${cmp.offers[k + 1]!.name} ${d[i]! >= 0 ? 'pays' : 'costs'} ${who} up to ${fmtMoney(Math.abs(d[i]!), c)} ${d[i]! >= 0 ? 'more' : 'less'} (at a ${fmtMoney(xs[i]!, c)} sale)`;
  };
  const aria = `Difference in payout to ${who} against ${first}, by sale price from 0 to ${fmtMoney(top, c)}: ${diffs.map((_, k) => peak(k)).filter(Boolean).join('; ')}${cross.length ? `; crossovers at ${cross.map((v) => fmtMoney(v, c)).join(', ')}` : ''}`;
  return `<p class='muted'>How much more (above the line) or less (below) ${esc(who)} get than under ${esc(first)}, by sale price.</p>
    <svg viewBox='0 0 ${W} ${H}' preserveAspectRatio='none' class='chart offers-chart' role='img' aria-label='${esc(aria)}'><line x1='0' x2='${W}' y1='${zero}' y2='${zero}' class='zero'/>${marks}${lines}</svg>
    <div class='axis'><span>${esc(fmtMoney(0, c))}</span><span>Payout difference · ${esc(fmtMoney(lo, c))} to +${esc(fmtMoney(hi, c))}${cross.length ? ' · vertical lines: crossovers' : ''}</span><span>${esc(fmtMoney(top, c))}</span></div>
    <div class='legend'>${legend}</div>
    ${beyond.length ? `<p class='muted'>Also a crossover beyond the chart: ${esc(beyond.map((v) => `${fmtMoney(v.exitValue, c)} (${cmp.offers[v.above]!.name} overtakes ${cmp.offers[v.below]!.name})`).join('; '))}.</p>` : ''}`;
}

function sideBySide(cmp: OfferComparison): string {
  const c = cmp.currency;
  const head = cmp.offers.map((o) => `<th scope='col'>${esc(o.name)}</th>`).join('');
  const row = (label: string, cells: string[], note = ''): string =>
    `<tr><th scope='row'>${esc(label)}${note ? ` <span class='muted'>${esc(note)}</span>` : ''}</th>${cells.map((x) => `<td>${x}</td>`).join('')}</tr>`;
  const money = (f: (o: OfferComparison['offers'][number]) => number) => cmp.offers.map((o) => esc(fmtMoney(f(o), c)));
  const who = cmp.focusLabel;
  return `<div class='scroll' tabindex='0' role='region' aria-label='Term sheets side by side, scrollable'><table><caption class='sr-only'>Term sheets side by side</caption>
    <tr><th scope='col'>Term</th>${head}</tr>
    ${row('Pre-money', money((o) => o.preMoney))}
    ${row('Investment', money((o) => o.investment))}
    ${row('Post-money', money((o) => o.postMoney))}
    ${row('Price per share', cmp.offers.map((o) => esc(fmtSharePrice(o.pricePerShare, c))))}
    ${row('Pool after the round', cmp.offers.map((o) => esc(fmtPct(o.targetPoolPct))))}
    ${row('Effective pre-money', cmp.offers.map((o) => `<b>${esc(fmtMoney(o.effectivePreMoney, c))}</b>`), 'less the pool top-up')}
    ${row('Liquidation terms', cmp.offers.map((o) => esc(o.termsText)))}
    ${row('Pay-to-play', cmp.offers.map((o) => esc(o.payToPlayText)))}
    ${row('Preferences after the round', money((o) => o.totalPreference))}
    ${row(`${who} own after`, cmp.offers.map((o) => `<b>${esc(fmtStakePct(o.focusPct))}</b>`))}
    ${cmp.offers[0]?.saleAfter ? row(`${who} own after ${cmp.offers[0].saleAfter}`, cmp.offers.map((o) => esc(fmtStakePct(o.saleFocusPct)))) : ''}
    ${row('New investors own', cmp.offers.map((o) => esc(fmtStakePct(o.newInvestorPct))))}
    ${row(`Stake of ${who === 'Founders' ? 'the founders' : who} at the round price`, money((o) => o.focusValue))}
  </table></div>`;
}

function payoutTable(cmp: OfferComparison): string {
  const c = cmp.currency;
  if (!cmp.exits.length) return '';
  const head = cmp.offers.map((o) => `<th scope='col'>${esc(o.name)}</th>`).join('');
  const body = cmp.exits
    .map(
      (e) =>
        `<tr><th scope='row'>${esc(fmtMoney(e.exitValue, c))}</th>${e.focus
          .map((v, k) => `<td>${e.best === k ? `<b>${esc(fmtMoney(v, c))}</b> <span class='muted'>best</span>` : esc(fmtMoney(v, c))}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<div class='scroll' tabindex='0' role='region' aria-label='Payouts by sale price, scrollable'><table><caption class='sr-only'>Payout to ${esc(cmp.focusLabel)} by sale price</caption><tr><th scope='col'>Sale price</th>${head}</tr>${body}</table></div>`;
}

function stepsTable(cmp: OfferComparison): string {
  const c = cmp.currency;
  return cmp.termSteps
    .filter((t) => t.steps.length)
    .map((t) => {
      const head = cmp.exits.map((e) => `<th scope='col'>at ${esc(fmtMoney(e.exitValue, c))}</th>`).join('');
      const body = t.steps
        .map(
          (s) =>
            `<tr><th scope='row'>${esc(s.label)} <span class='muted'>${esc(s.from)} → ${esc(s.to)}</span></th><td>${Math.abs(s.focusPctDelta) < 0.05 ? '–' : `${s.focusPctDelta > 0 ? '+' : ''}${s.focusPctDelta.toFixed(1)} pts`}</td>${s.payoutDelta
              .map((d) => `<td>${Math.abs(d) < 0.5 ? '–' : esc(`${d > 0 ? '+' : ''}${fmtMoney(d, c)}`)}</td>`)
              .join('')}</tr>`,
        )
        .join('');
      return `<p class='muted'>From ${esc(cmp.offers[0]!.name)} to ${esc(cmp.offers[t.offer]!.name)}, one term at a time (for ${esc(cmp.focusLabel === 'Founders' ? 'the founders' : cmp.focusLabel)}). The steps add up to the whole difference; they are taken in this order, and another order can split it differently.</p>
      <div class='scroll' tabindex='0' role='region' aria-label='What each term costs, ${esc(cmp.offers[t.offer]!.name)}, scrollable'><table><caption class='sr-only'>What each term costs</caption><tr><th scope='col'>Term</th><th scope='col'>Ownership</th>${head}</tr>${body}</table></div>`;
    })
    .join('');
}

/** The last comparison drawn, by everything it depends on. */
let cache: { key: string; cmp: OfferComparison; chartHtml: string } | null = null;

/** The whole section. `ctx.compareFocus` / `ctx.compareExits` come from the assistant's last call, or the focus menu. */
export function offersSection(ws: Workspace, ctx: UiContext, asOf?: string): string {
  const c = ws.company.currency;
  const offers = (ws.capTable.offers ?? []) as TermSheetOffer[];
  const intro = `<h2 id='compare-term-sheets'>Compare term sheets</h2>
    <p class='muted'>Two to four offers for the next priced round, each on this cap table (SAFEs, notes, pool and pro rata included): ownership, the effective pre-money once the pool top-up comes out of it, and what a sale pays under each offer's liquidation preference and pay-to-play provision (convertible notes convert on this cap table, so their terms apply to every offer). Saved with the workspace, never put in a read-only link. A planning model, not legal advice.</p>`;
  if (offers.length < 2) {
    return `${intro}<p class='muted'>${offers.length ? 'Add a second term sheet to compare.' : ctx.canAsk === false ? 'Add the offers you have: the amount, pre-money, option pool and liquidation preference of each.' : 'Add the offers you have, or ask the assistant: “compare $5M at $20M pre with 2x participating against $5M at $16M pre, 1x”.'}</p>${editor(offers, c)}`;
  }
  // The comparison and its chart depend only on the cap table and these three choices: a re-render for anything
  // else (the exit field, a tab switch, a save's reply) reuses them (a few hundred ms on a 200-holder cap table).
  const key = JSON.stringify([ws.capTable, c, asOf ?? null, ctx.compareExits ?? null, ctx.compareFocus ?? null, ctx.compareMatchAt ?? null, !!ctx.compareAfterLater]);
  let cmp: OfferComparison;
  let chartHtml: string;
  if (cache && cache.key === key) {
    ({ cmp, chartHtml } = cache);
  } else {
    try {
      cmp = compareOffers({ ...ws.capTable, currency: c, ...(asOf ? { asOf } : {}) }, offers, { exits: ctx.compareExits, focus: ctx.compareFocus, matchAt: ctx.compareMatchAt, afterLaterRounds: ctx.compareAfterLater });
    } catch (err) {
      return `${intro}<div class='banner'>${esc(err instanceof Error ? err.message : String(err))}</div>${editor(offers, c)}`;
    }
    chartHtml = cmp.offers.length >= 2 ? chart(ws, offers, cmp, ctx.compareFocus) : '';
    cache = { key, cmp, chartHtml };
  }
  // Everyone the comparison can focus on: holders, SAFE and note holders, an option grant holder with exercised
  // shares (a common row), and the option holders as one group (what employees' options would get). The names are
  // the rows' names before the round, the same names `compareOffers` resolves a focus by.
  const cap = ws.capTable;
  const optionTotal = (cap.optionGrants ?? []).length
    ? (cap.optionGrants ?? []).reduce((t, g) => t + (Number(g.shares) || 0), 0)
    : Number(cap.optionsGranted) || 0;
  const people = [
    ...(cap.holders ?? []).map((h) => h.name),
    ...(cap.safes ?? []).map((s) => s.investor),
    ...(cap.notes ?? []).map((n) => n.investor),
    ...(cap.optionGrants ?? []).filter((g) => (Number(g.exercised) || 0) > 0).map((g) => g.holder),
    ...(optionTotal > 0 ? ['Options granted'] : []),
  ]
    .map((n) => String(n ?? '').trim())
    .filter((n, i, a) => n.length > 0 && a.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i);
  const focus = ctx.compareFocus ?? '';
  const focusOnFounders = !focus || focus.toLowerCase() === 'founders';
  const focusListed = people.some((n) => n.toLowerCase() === focus.toLowerCase());
  // A focus the menu cannot list (a holder's id, or another row name): show what the comparison is actually for
  // rather than leaving "Founders" on screen. An unknown name falls back to the founders in compareOffers.
  const focusElsewhere = !focusOnFounders && !focusListed && cmp.focusLabel && cmp.focusLabel !== 'Founders' ? `<option value='${esc(focus)}' selected>${esc(cmp.focusLabel)}</option>` : '';
  const focusMenu = `<label class='f'><span>Compare for</span><select data-s='compare' data-k='focus' aria-label='Whose payout to compare'>
      <option value=''${focusOnFounders ? ' selected' : ''}>Founders</option>
      ${people.map((n) => `<option value='${esc(n)}'${!focusOnFounders && focus.toLowerCase() === n.toLowerCase() ? ' selected' : ''}>${esc(n)}</option>`).join('')}${focusElsewhere}
    </select></label>`;
  const errors = cmp.errors.map((e) => `Warning: ${e.name} is left out: ${e.error}.`);
  const enough = cmp.offers.length >= 2;
  const matchAt = cmp.counters[0]?.exitValue ?? ctx.compareMatchAt ?? 0;
  const laterNames = (ws.capTable.laterRounds ?? []).map((r) => r.name).filter(Boolean);
  const afterField = laterNames.length
    ? `<label class='f'><span>Sale</span><select data-s='compare' data-k='after' aria-label='When the sale happens'><option value='0'${ctx.compareAfterLater ? '' : ' selected'}>Just after this round</option><option value='1'${ctx.compareAfterLater ? ' selected' : ''}>After ${esc(laterNames[laterNames.length - 1])} (the later rounds)</option></select></label>`
    : '';
  const matchField = `<label class='f'><span>Counter-offer at a sale of</span><input type='number' min='0' step='any' data-s='compare' data-k='matchAt' value='${Number(matchAt) || 0}' aria-label='Sale price the counter-offer is worked out at (${esc(c)})'><em>${esc(c)}, not saved</em></label>`;
  return `${intro}
    <div class='fields'>${focusMenu}${matchField}${afterField}</div>
    ${list([...cmp.insights.filter((i) => /^(In a sale|At every exit|Counter-offer|Or, at its|Lowering|Pay-to-play|MFN|Anti-dilution|Annual compounding)/.test(i)), ...errors, ...cmp.warnings.map((w) => `Warning: ${w}`)])}
    ${enough ? sideBySide(cmp) : ''}
    ${chartHtml}
    ${enough ? `<h2>Payout by sale price${cmp.offers[0]?.saleAfter ? ` after ${esc(cmp.offers[0].saleAfter)}` : ''}</h2>${payoutTable(cmp)}` : ''}
    ${enough && cmp.termSteps.some((t) => t.steps.length) ? `<h2>What each term costs</h2>${stepsTable(cmp)}` : ''}
    <h2>Term sheets</h2>
    ${editor(offers, c)}`;
}

/** A copy of a pay-to-play provision (the new term sheet must not share lists or terms with the old one). */
function copyPayToPlay(p: NonNullable<TermSheetOffer['payToPlay']>): NonNullable<TermSheetOffer['payToPlay']> {
  return {
    ...(p.participating ? { participating: [...p.participating] } : {}),
    ...(p.appliesTo ? { appliesTo: [...p.appliesTo] } : {}),
    ...(p.convertTo !== undefined ? { convertTo: typeof p.convertTo === 'object' ? { ...p.convertTo } : p.convertTo } : {}),
  };
}

/**
 * The priced round after "Use as the round" for a term sheet: the round's own name, close date and its investors'
 * pro rata are kept; the offer brings its money, pool target and terms. The round's pool top-up is dropped: the
 * offer's pool-after percent replaces it, and a round with both a top-up and a target percent cannot be modelled
 * (and the store clears the target percent when a top-up is saved, which would silently lose the offer's pool).
 */
export function roundFromOffer(o: TermSheetOffer, current: PricedRound | null | undefined): PricedRound {
  const round: PricedRound = {
    ...(current ?? {}),
    investor: o.name,
    preMoney: o.preMoney,
    investment: o.investment,
    targetPoolPct: o.targetPoolPct ?? 0,
    ...(o.liquidation ? { liquidation: { ...o.liquidation } } : {}),
    ...(o.payToPlay !== undefined ? { payToPlay: o.payToPlay } : {}),
  };
  if (!o.liquidation) delete round.liquidation;
  if (o.payToPlay === undefined) delete round.payToPlay;
  delete round.poolTopUp;
  return round;
}

/** A term sheet to add: the priced round's terms (first), else a copy of the last one to edit. */
export function nextOffer(ws: Workspace): TermSheetOffer {
  const offers = (ws.capTable.offers ?? []) as TermSheetOffer[];
  const letter = String.fromCharCode(65 + offers.length);
  const last = offers[offers.length - 1];
  if (last) return { ...last, name: `Offer ${letter}`, liquidation: { ...(last.liquidation ?? {}) }, ...(last.payToPlay !== undefined ? { payToPlay: copyPayToPlay(last.payToPlay) } : {}) };
  const r = ws.capTable.round;
  if (r && r.preMoney > 0 && r.investment > 0) {
    return {
      name: r.investor || 'Offer A',
      preMoney: r.preMoney,
      investment: r.investment,
      targetPoolPct: r.targetPoolPct ?? 0,
      ...(r.liquidation ? { liquidation: { ...r.liquidation } } : {}),
      ...(r.payToPlay !== undefined ? { payToPlay: copyPayToPlay(r.payToPlay) } : {}),
    };
  }
  return { name: 'Offer A', preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10 };
}
