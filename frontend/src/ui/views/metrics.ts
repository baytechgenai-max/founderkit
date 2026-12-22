import { computeMetrics, fmtMetric, fmtMoney, joinNames } from '@founderkit/core';
import { registerAction } from '../actions';
import { esc, field, list, optionalField } from '../components';
import type { Brief, State, ViewDefinition } from '../types';

/**
 * MRR is recurring subscription revenue only; Runway's monthly revenue is everything that comes in. They can
 * differ (services, one-off sales), so neither fills the other by itself: when MRR is empty and Runway has a
 * revenue, one click copies it, with a note to take out what is not recurring.
 */
function mrrNote(mrr: number | undefined, revenue: number | undefined, c: string): string {
  const offer = !(Number(mrr) > 0) && Number(revenue) > 0;
  return `<p class='muted rev-note'>MRR is recurring subscription revenue at the end of the month, the figure investors compare; Runway's monthly revenue also counts services and one-off sales.${
    offer ? ` <button type='button' data-act='metrics:use-revenue'>Use Runway's monthly revenue, ${esc(fmtMoney(Number(revenue), c))}</button>` : ''
  }</p>`;
}

registerAction({
  id: 'metrics:use-revenue',
  mutates: true,
  run(api) {
    const ws = api.state.workspace;
    const revenue = Number(ws.runway.monthlyRevenue);
    if (!(revenue > 0)) return;
    ws.metrics.mrr = revenue;
    api.render();
    api.focusAfterRender("[data-s='metrics'][data-k='mrr']");
    api.save('metrics', { mrr: revenue }, `MRR set to Runway's monthly revenue, ${fmtMoney(revenue, ws.company.currency)}. Take out anything that is not recurring`);
  },
});

const metrics: ViewDefinition = {
  id: 'metrics',
  label: 'Metrics',
  render(s: State): string {
    const ws = s.workspace;
    const c = ws.company.currency;
    const m = ws.metrics;
    const r = computeMetrics({ ...m, currency: c });
    const cards = r.metrics
      .map(
        (x) => `<div class='tile' title='${esc(x.formula)}'><span>${esc(x.label)}</span>
        <b class='g-${x.grade}'>${x.needs ? 'No data' : esc(fmtMetric(x, c))}</b><small>${x.needs ? `Needs ${esc(joinNames(x.needs))}. ` : x.grade === 'na' ? '' : `${x.grade}. `}${esc(x.benchmark)}</small></div>`,
      )
      .join('');
    // Formulas are reachable by keyboard and touch too, not only as a hover tooltip.
    const formulas = r.metrics
      .map((x) => `<tr><th scope='row'>${esc(x.label)}</th><td>${esc(x.formula)}</td></tr>`)
      .join('');
    const isEmpty = !m.mrr && !m.newMrr && !m.churnedMrr;
    const scorecard = isEmpty
      ? `<div class='banner'>Enter this month's MRR and customer counts to get a graded scorecard.</div>`
      : `<h2>Scorecard</h2>
    <div class='tiles'>${cards}</div>
    <p class='muted'>Great, good, ok and poor are rules-of-thumb grades, not targets.</p>
    <details class='detail' data-keep='metrics-formulas'><summary>How each metric is calculated</summary>
      <div class='scroll' tabindex='0' role='region' aria-label='Metric formulas, scrollable'><table class='formulas'><caption class='sr-only'>Metric formulas</caption><tr><th scope='col'>Metric</th><th scope='col'>Formula</th></tr>${formulas}</table></div>
    </details>`;
    return `${scorecard}${list(r.insights)}
    <h2>Revenue and retention</h2>
    <div class='fields'>
      ${field('metrics', 'mrr', 'MRR (end of month)', m.mrr, c)}
      ${optionalField('metrics', 'newMrr', 'New MRR', m.newMrr, c)}
      ${field('metrics', 'expansionMrr', 'Expansion MRR', m.expansionMrr, c)}
      ${optionalField('metrics', 'churnedMrr', 'Churned MRR', m.churnedMrr, c)}
      ${field('metrics', 'contractionMrr', 'Contraction MRR', m.contractionMrr, c)}
    </div>
    ${mrrNote(m.mrr, ws.runway.monthlyRevenue, c)}
    <p class='muted'>Bill through Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat? "Import from your billing system" in the Runway tab fills MRR, its movements and customers from a subscriptions export.</p>
    <h2>Acquisition and efficiency</h2>
    <div class='fields'>
      ${optionalField('metrics', 'customers', 'Customers', m.customers)}
      ${optionalField('metrics', 'newCustomers', 'New customers', m.newCustomers)}
      ${optionalField('metrics', 'salesMarketingSpend', 'Sales and marketing spend', m.salesMarketingSpend, c)}
      ${field('metrics', 'grossMarginPct', 'Gross margin', m.grossMarginPct ?? 80, '%')}
      ${optionalField('metrics', 'netBurn', 'Net burn', m.netBurn, c)}
    </div>
    <p class='muted'>Benchmarks are common investor rules of thumb and vary by stage and business model.</p>`;
  },
  brief(s: State): Brief | null {
    const ws = s.workspace;
    const c = ws.company.currency;
    const r = computeMetrics({ ...ws.metrics, currency: c });
    const graded = r.metrics.filter((x) => x.value !== null && x.grade !== 'na');
    if (graded.length === 0) {
      return { headline: 'Metrics not set up', sub: "Enter this month's MRR, new and churned MRR (0 if none) and customer counts in the full view.", stats: [] };
    }
    const onTrack = graded.filter((x) => x.grade === 'great' || x.grade === 'good').length;
    return {
      headline: `${onTrack} of ${graded.length} on track`,
      sub: 'rules of thumb, not targets',
      stats: graded.slice(0, 3).map((x) => ({
        label: x.label,
        value: fmtMetric(x, c),
        sub: x.benchmark,
        tone: `g-${x.grade}`,
      })),
    };
  },
};

export default metrics;
