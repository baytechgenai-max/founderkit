import { fmtMoney, optionExerciseCash, requiredRaise, runwayScenarios, runwayWithOptionCash, simulateRunway } from '@founderkit/core';
import { SUBSCRIPTION_SOURCES_MENU } from '../subscriptions';
import { registerAction } from '../actions';
import { esc, field, list, tile } from '../components';
import { LIST_KEYS, type EventList } from '../event-lists';
import type { Brief, State, UiContext, ViewDefinition } from '../types';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Founder-facing wording for the simulation status; the enum names are jargon. */
function statusHint(r: ReturnType<typeof simulateRunway>): string {
  switch (r.status) {
    case 'not-started':
      return 'no numbers yet';
    case 'no-burn':
      return 'no recurring burn yet';
    case 'profitable':
      return 'already profitable';
    case 'default-alive':
      return 'breakeven before cash runs out';
    case 'beyond-horizon':
      return `no breakeven in ${r.input.horizonMonths} months`;
    case 'default-dead':
      return r.cashOutLabel === null ? 'cash runs out' : `cash runs out ${r.cashOutLabel}`;
  }
}

function cashChart(months: Array<{ cashEnd: number; label: string }>, cashOutMonth: number | null): string {
  const W = 640;
  const H = 160;
  const P = 8;
  const vals = months.map((m) => m.cashEnd);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const x = (i: number): number => P + (i / Math.max(1, vals.length - 1)) * (W - 2 * P);
  const y = (v: number): number => P + (1 - (v - min) / (max - min)) * (H - 2 * P);
  const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  // Past the cash-out month the projection only holds if the gap gets funded, so draw it dashed.
  const alive = cashOutMonth === null ? pts : pts.slice(0, cashOutMonth);
  const after = cashOutMonth === null ? [] : pts.slice(cashOutMonth - 1);
  const zero = y(0).toFixed(1);
  return `<svg viewBox='0 0 ${W} ${H}' preserveAspectRatio='none' class='chart' role='img' aria-label='Projected cash balance'>
    <line x1='0' x2='${W}' y1='${zero}' y2='${zero}' class='zero'/>
    ${after.length > 1 ? `<polyline points='${after.join(' ')}' class='line ghost'/>` : ''}
    <polyline points='${alive.join(' ')}' class='line ${cashOutMonth === null ? 'good' : 'bad'}'/>
  </svg>
  <div class='axis'><span>${esc(months[0]?.label)}</span><span>Projected cash balance${cashOutMonth === null ? '' : ' · dashed: only if the gap is funded'}</span><span>${esc(months[months.length - 1]?.label)}</span></div>`;
}

function monthlyDetail(r: ReturnType<typeof simulateRunway>): string {
  if (r.status === 'not-started' || r.status === 'no-burn') return '';
  const c = r.input.currency;
  const rows = r.months
    .map(
      (m) => `<tr><th scope='row'>${esc(m.label)}</th><td>${fmtMoney(m.revenue, c)}</td><td>${fmtMoney(m.payroll, c)}</td>
        <td>${fmtMoney(m.opex + m.oneOffs, c)}</td><td>${fmtMoney(m.netBurn, c)}</td>
        <td>${m.raised > 0 ? `<span class='g-great'>+${fmtMoney(m.raised, c)}</span> ` : ''}${fmtMoney(m.cashEnd, c)}</td></tr>`,
    )
    .join('');
  return `<details class='detail' data-keep='runway-monthly'><summary>Monthly detail (${r.months.length} months)</summary>
    <div class='scroll' tabindex='0' role='region' aria-label='Monthly detail, scrollable'><table><caption class='sr-only'>Monthly cash projection</caption><tr><th scope='col'>Month</th><th scope='col'>Revenue</th><th scope='col'>Payroll</th>
      <th scope='col'>Opex</th><th scope='col'>Net burn</th><th scope='col'>Cash</th></tr>${rows}</table></div></details>`;
}

/**
 * One editable event list. The heading is the <summary> of the disclosure that
 * wraps this, so the list itself starts with the column headers.
 */
function eventEditor(
  title: string,
  listName: EventList,
  rows: Array<{ month: number; label: string; amount: number }>,
  labelHeader: string,
  amountHeader: string,
  addLabel: string,
  emptyText: string,
  rowNoun: string,
): string {
  const { labelKey, amountKey } = LIST_KEYS[listName];
  const body =
    rows
      .map(
        (r, i) => {
          // Row context in every name, so "Month" is not read out N times with no way to tell rows apart.
          const which = `${rowNoun} ${i + 1}${r.label ? ` (${r.label})` : ''}`;
          return `<div class='row' role='group' aria-label='${esc(which)}'>
          <input type='number' min='1' max='120' step='1' data-l='${listName}' data-i='${i}' data-k='month' value='${esc(r.month)}' aria-label='Month, ${esc(rowNoun)} ${i + 1}'>
          <input type='text' maxlength='80' data-l='${listName}' data-i='${i}' data-k='${labelKey}' value='${esc(r.label)}' aria-label='${esc(labelHeader)}, ${esc(rowNoun)} ${i + 1}'>
          <input type='number' min='0' step='any' data-l='${listName}' data-i='${i}' data-k='${amountKey}' value='${esc(r.amount)}' aria-label='${esc(amountHeader)}, ${esc(rowNoun)} ${i + 1}'>
          <button data-act='del-row' data-l='${listName}' data-i='${i}' aria-label='Remove ${esc(which)}'>×</button>
        </div>`;
        },
      )
      .join('') || `<div class='row empty'>${esc(emptyText)}</div>`;
  return `<div class='list'>
      <div class='row row-h' aria-hidden='true'><span>Month</span><span>${esc(labelHeader)}</span><span>${esc(amountHeader)}</span><span></span></div>
      ${body}
      <button data-act='add-row' data-l='${listName}'>+ ${esc(addLabel)}</button>
    </div>`;
}

function runwayLabel(r: ReturnType<typeof simulateRunway>): string {
  if (r.status === 'not-started') return 'Not set up';
  if (r.status === 'no-burn') return 'No burn yet';
  return r.runwayMonths === null ? `${r.input.horizonMonths}+ months` : `${r.runwayMonths.toFixed(1)} months`;
}

/**
 * Monthly revenue here is everything that comes in each month (subscriptions, services, one-off sales); MRR on
 * Metrics is the recurring part only, and the investor update reports it. They can differ, so neither is copied
 * into the other by itself; when this one is empty and MRR is not, one click copies it (shown, never silent).
 */
function revenueNote(revenue: number | undefined, mrr: number | undefined, c: string): string {
  const offer = !(Number(revenue) > 0) && Number(mrr) > 0;
  return `<p class='muted rev-note'>All the revenue that comes in each month: subscriptions plus services and one-off sales. MRR on Metrics counts recurring subscriptions only; for a pure subscription business the two are the same number.${
    offer ? ` <button type='button' data-act='runway:use-mrr'>Use your MRR, ${esc(fmtMoney(Number(mrr), c))}</button>` : ''
  }</p>`;
}

registerAction({
  id: 'runway:use-mrr',
  mutates: true,
  run(api) {
    const ws = api.state.workspace;
    const mrr = Number(ws.metrics.mrr);
    if (!(mrr > 0)) return;
    ws.runway.monthlyRevenue = mrr;
    api.render();
    api.focusAfterRender("[data-s='runway'][data-k='monthlyRevenue']");
    api.save('runway', { monthlyRevenue: mrr }, `Monthly revenue set to your MRR, ${fmtMoney(mrr, ws.company.currency)}. Add services or one-off sales if you have them`);
  },
});

const runway: ViewDefinition = {
  id: 'runway',
  label: 'Runway',
  render(s: State, ctx: UiContext): string {
    const ws = s.workspace;
    const c = ws.company.currency;
    const input = { ...runwayWithOptionCash(ws.runway, { ...ws.capTable, asOf: s.today }), startMonth: s.month, currency: c };
    const r = simulateRunway(input);
    const need = requiredRaise(input, 18);
    const exerciseCash = optionExerciseCash({ ...ws.capTable, asOf: s.today });
    const unfinished = r.status === 'not-started' || r.status === 'no-burn';
    const tone =
      unfinished ? ''
      : r.status === 'default-dead' ? ((r.runwayMonths ?? 0) < 12 ? 'g-poor' : 'g-ok')
      : 'g-great';
    const breakevenAfterCashOut =
      r.breakevenMonth !== null && r.cashOutMonth !== null && r.breakevenMonth > r.cashOutMonth;
    const scenarioRows = runwayScenarios(input).filter(
      (sc) => sc.result.status !== 'not-started' && sc.result.status !== 'no-burn',
    );
    const scenarioHtml = scenarioRows
      .map(
        (sc) => `<tr><th scope='row'>${esc(sc.label)}<small class='muted cell-note'>${esc(sc.description)}</small></th>
        <td>${sc.result.runwayMonths === null ? `${r.input.horizonMonths}+ mo` : `${sc.result.runwayMonths.toFixed(1)} mo`}</td>
        <td>${esc(sc.result.cashOutLabel ?? 'never')}</td><td>${esc(sc.result.breakevenLabel ?? 'none')}</td>
        <td>${fmtMoney(sc.result.minCash, c)}</td></tr>`,
      )
      .join('');
    // One-line summaries for the plan disclosures, so a closed panel still says what is planned.
    const hires = ws.runway.hires ?? [];
    const raises = ws.runway.raises ?? [];
    const oneOffs = ws.runway.oneOffs ?? [];
    const hireCost = hires.reduce((sum, h) => sum + (Number(h.monthlyCost) || 0), 0);
    const raiseTotal = raises.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const oneOffTotal = oneOffs.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const hiringSummary =
      hires.length === 0 ? 'no roles yet' : `${plural(hires.length, 'role', 'roles')}${hireCost > 0 ? ` · ${fmtMoney(hireCost, c)}/mo` : ''}`;
    const raisesSummary =
      raises.length === 0 ? 'none yet' : `${plural(raises.length, 'raise', 'raises')}${raiseTotal > 0 ? ` · ${fmtMoney(raiseTotal, c)}` : ''}`;
    const oneOffsSummary =
      oneOffs.length === 0 ? 'none yet' : `${oneOffs.length} planned${oneOffTotal > 0 ? ` · ${fmtMoney(oneOffTotal, c)}` : ''}`;
    const emptyNote =
      r.status === 'not-started'
        ? ctx.canAsk === false
          ? `<div class='banner'>No numbers yet. Type them under Assumptions below: the cash in the bank today, what comes in each month, payroll and other monthly costs. Runway, cash-out month and breakeven appear as you go.</div>`
          : `<div class='banner'>No numbers yet. Tell the assistant, for example: “I have $400K in the bank, burn $60K a month, and revenue is $8K a month growing 10%.”</div>`
        : '';
    return `${emptyNote}
    <div class='tiles'>
      ${tile('Runway', runwayLabel(r), statusHint(r), tone)}
      ${tile('Net burn', `${fmtMoney(r.currentNetBurn, c)}/mo`, unfinished ? '' : `peaks at ${fmtMoney(r.peakNetBurn, c)}`)}
      ${tile('Out of cash', unfinished ? '–' : (r.cashOutLabel ?? 'Not in horizon'), unfinished ? '' : `cash today ${fmtMoney(r.input.cash, c)}`)}
      ${tile(
        'Breakeven',
        unfinished ? '–' : (r.breakevenLabel ?? 'Not in horizon'),
        unfinished || r.breakevenLabel === null ? '' : breakevenAfterCashOut ? 'after the cash runs out' : 'before the cash runs out',
        !unfinished && breakevenAfterCashOut ? 'g-poor' : '',
      )}
      ${tile('Raise for 18 months', unfinished ? '–' : (need > 0 ? fmtMoney(need, c) : 'Covered'), unfinished ? '' : (need > 0 ? 'extra cash covers 18 months' : '18 months covered on this plan'))}
    </div>
    ${unfinished ? '' : cashChart(r.months, r.cashOutMonth)}
    ${r.status === 'not-started' ? '' : list(r.insights)}
    <h2>Assumptions</h2>
    <div class='fields'>
      ${field('runway', 'cash', 'Cash in bank today', ws.runway.cash, c)}
      ${field('runway', 'monthlyRevenue', 'Monthly revenue (all sources)', ws.runway.monthlyRevenue, c)}
      ${field('runway', 'revenueGrowthPct', 'Revenue growth', ws.runway.revenueGrowthPct, '% per month')}
      ${field('runway', 'grossMarginPct', 'Gross margin', ws.runway.grossMarginPct ?? 100, '%')}
      ${field('runway', 'monthlyPayroll', 'Fully loaded monthly payroll', ws.runway.monthlyPayroll, c)}
      ${field('runway', 'monthlyOpex', 'Other monthly costs', ws.runway.monthlyOpex, c)}
    </div>
    ${exerciseCash > 0 ? `<p class='muted exercise-cash'>Cash in the bank today includes ${esc(fmtMoney(exerciseCash, c))} the company received from option exercises (exercised × strike) on the Cap table: ${esc(fmtMoney(ws.runway.cash, c))} entered + ${esc(fmtMoney(exerciseCash, c))} from exercises. Runway is computed from ${esc(fmtMoney(r.input.cash, c))}.</p>` : ''}
    ${revenueNote(ws.runway.monthlyRevenue, ws.metrics.mrr, c)}
    <details class='detail csv' data-keep='financials'>
      <summary>Import from your accounting tool (QuickBooks, Xero or a CSV)</summary>
      <p class='muted'>Instead of typing cash, revenue and costs each month: export the Profit and Loss and the Balance Sheet to CSV with a column per month (QuickBooks Online or Xero), or a CSV with Month, Cash, Revenue, Costs and MRR columns, and choose the files. You see what changes, and what is left out and why, before anything is saved.</p>
      <div class='csv-bar'>
        <input type='file' id='fin-file' accept='.csv,text/csv,text/plain' multiple aria-label='Choose accounting exports (CSV)'>
        <label class='f'><span>Decimal mark</span><select id='fin-decimal' aria-label='Decimal mark of the amounts'><option value=''>Read it from the file</option><option value='.'>Point: 1,234.56</option><option value=','>Comma: 1.234,56</option></select></label>
      </div>
      <div id='fin-preview'></div>
    </details>
    <details class='detail csv' data-keep='subscriptions'>
      <summary>Import from your billing system (Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat: MRR, churn and customers for the SaaS metrics)</summary>
      <p class='muted'>Instead of typing MRR and its movements: choose where you bill, then choose the subscriptions export. MRR is computed month by month (trials, free and ended subscriptions excluded); the latest complete month goes into the Metrics tab. You see what changes, and what is left out and why, before anything is saved. The file stays in this window.</p>
      <p class='muted' id='sub-help'></p>
      <div class='csv-bar'>
        <label class='f'><span>Billing system</span><select id='sub-source' aria-label='Which billing system the export is from'>${SUBSCRIPTION_SOURCES_MENU.map((o) => `<option value='${o.value}'>${o.label}</option>`).join('')}</select></label>
        <input type='file' id='sub-file' accept='.csv,text/csv,text/plain' aria-label='Choose the subscriptions export (CSV)'>
        <label class='f'><span>Quantity above 1</span><select id='sub-amount' aria-label='Whether Amount is per unit when the quantity is above 1'><option value=''>Ask me (refuse)</option><option value='per-unit'>Amount is per unit</option><option value='total'>Amount is the total</option></select></label>
        <label class='f'><span>Coupons and discounts</span><select id='sub-coupons' aria-label='How subscriptions with a coupon or discount count'><option value=''>Refuse (discount unknown)</option><option value='list-price'>Count at the price before the discount</option></select></label>
      </div>
      <div id='sub-preview'></div>
    </details>
    <h2>Plans</h2>
    <p class='muted'>Applied month by month. Month 1 is the first projected month.</p>
    <details class='detail' data-keep='runway-plans-hiring'>
      <summary>Hiring plan: ${esc(hiringSummary)}</summary>
      ${eventEditor('Hiring plan', 'hires', hires.map((h) => ({ month: h.month, label: h.title ?? '', amount: h.monthlyCost })), 'Role', `Monthly cost (${c})`, 'Add hire', 'No roles planned yet.', 'hire')}
    </details>
    <details class='detail' data-keep='runway-plans-raises'>
      <summary>Fundraises: ${esc(raisesSummary)}</summary>
      ${eventEditor('Fundraises', 'raises', raises.map((e) => ({ month: e.month, label: e.label ?? '', amount: e.amount })), 'Source', `Amount (${c})`, 'Add raise', 'No fundraises planned yet.', 'raise')}
    </details>
    <details class='detail' data-keep='runway-plans-oneoffs'>
      <summary>One-off costs: ${esc(oneOffsSummary)}</summary>
      ${eventEditor('One-off costs', 'oneOffs', oneOffs.map((e) => ({ month: e.month, label: e.label ?? '', amount: e.amount })), 'What for', `Amount (${c})`, 'Add one-off', 'No one-off costs planned yet.', 'one-off cost')}
    </details>
    ${scenarioRows.length > 1 ? `<details class='detail' data-keep='runway-plans-scenarios'>
      <summary>Scenarios: ${scenarioRows.length} cases side by side</summary>
      <div class='scroll' tabindex='0' role='region' aria-label='Scenarios, scrollable'><table><caption class='sr-only'>Runway scenarios</caption><tr><th scope='col'>Scenario</th><th scope='col'>Runway</th><th scope='col'>Cash out</th><th scope='col'>Breakeven</th><th scope='col'>Lowest cash</th></tr>${scenarioHtml}</table></div>
    </details>` : ''}
    ${monthlyDetail(r)}`;
  },
  brief(s: State): Brief | null {
    const ws = s.workspace;
    const c = ws.company.currency;
    const input = { ...runwayWithOptionCash(ws.runway, { ...ws.capTable, asOf: s.today }), startMonth: s.month, currency: c };
    const r = simulateRunway(input);
    const unfinished = r.status === 'not-started' || r.status === 'no-burn';
    if (unfinished) return { headline: 'Runway not set up', sub: 'Add cash and monthly costs in the full view to see how long it lasts.', stats: [] };
    const need = requiredRaise(input, 18);
    return {
      headline: runwayLabel(r),
      sub: statusHint(r),
      stats: [
        { label: 'Net burn', value: `${fmtMoney(r.currentNetBurn, c)}/mo`, sub: `peaks at ${fmtMoney(r.peakNetBurn, c)}` },
        { label: 'Out of cash', value: r.cashOutLabel ?? 'Not in horizon', sub: `cash today ${fmtMoney(r.input.cash, c)}` },
        {
          label: 'Breakeven',
          value: r.breakevenLabel ?? 'Not in horizon',
          sub: need > 0 ? `${fmtMoney(need, c)} more covers 18 months` : '18 months covered',
        },
      ],
    };
  },
};

export default runway;
