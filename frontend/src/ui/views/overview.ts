import { computeCapTable, computeMetrics, fmtAmount, fmtMetric, fmtStakePct, pipelineStats, runwayWithOptionCash, simulateRunway } from '@founderkit/core';
import { esc, list } from '../components';
import { summaryExportBlock } from '../summary';
import type { State, UiContext, ViewDefinition, Workspace } from '../types';

/** A short line that says what a card's number means, or how to fill the gap in. */
const hint = (text: string): string => `<p class='muted'>${esc(text)}</p>`;

/**
 * True only when nothing has been entered anywhere the overview reports on: no runway numbers or plan rows, no
 * metrics, no holders, SAFEs, notes, grants, pool, round, later rounds, offers or sales, no pipeline or update.
 * Defaults (a 36-month horizon, 80% gross margin, the MRR field at 0) are not "entered".
 */
function nothingEntered(ws: Workspace): boolean {
  const some = (n: unknown): boolean => Number.isFinite(Number(n)) && Number(n) !== 0;
  const any = (xs: readonly unknown[] | undefined): boolean => (xs?.length ?? 0) > 0;
  const r = ws.runway;
  const m = ws.metrics;
  const ct = ws.capTable;
  const round = ct.round;
  const draft = ws.updates?.draft;
  const hasDraft = !!draft && (!!draft.period || !!draft.signoff || any(draft.highlights) || any(draft.lowlights) || any(draft.goals) || any(draft.asks) || any(draft.followUp));
  return !(
    some(r.cash) || some(r.monthlyRevenue) || some(r.revenueGrowthPct) || some(r.opexGrowthPct) || some(r.monthlyPayroll) || some(r.monthlyOpex) ||
    any(r.hires) || any(r.raises) || any(r.oneOffs) ||
    some(m.mrr) || some(m.newMrr) || some(m.expansionMrr) || some(m.churnedMrr) || some(m.contractionMrr) ||
    some(m.customers) || some(m.newCustomers) || some(m.salesMarketingSpend) || some(m.netBurn) ||
    any(ct.holders) || any(ct.safes) || any(ct.notes) || any(ct.optionGrants) || any(ct.laterRounds) || any(ct.offers) || any(ct.secondaries) ||
    some(ct.optionsGranted) || some(ct.optionPoolAvailable) ||
    (!!round && (some(round.preMoney) || some(round.investment) || some(round.targetPoolPct) || some(round.poolTopUp?.shares) || some(round.poolTopUp?.percentOfPost) || !!round.name || !!round.investor || !!round.closeDate)) ||
    ws.pipeline.investors.length > 0 || ws.pipeline.target !== null || !!ws.pipeline.roundName ||
    (ws.updates?.sent?.length ?? 0) > 0 || hasDraft
  );
}

/** Same tone rules as the Runway view: quiet until there is a plan, red under a year, green once the plan works. */
function runwayTone(r: ReturnType<typeof simulateRunway>): string {
  if (r.status === 'not-started' || r.status === 'no-burn') return '';
  if (r.status !== 'default-dead') return 'g-great';
  return (r.runwayMonths ?? 0) < 12 ? 'g-poor' : 'g-ok';
}

/** The front page: one card per area, each a shortcut to the full view. */
const overview: ViewDefinition = {
  id: 'overview',
  label: 'Overview',
  render(s: State, ctx: UiContext): string {
    const ws = s.workspace;
    const c = ws.company.currency;
    const r = simulateRunway({ ...runwayWithOptionCash(ws.runway, { ...ws.capTable, asOf: s.today }), startMonth: s.month, currency: c });
    const m = computeMetrics({ ...ws.metrics, currency: c });
    const p = pipelineStats(ws.pipeline.investors, { target: ws.pipeline.target, today: s.today, currency: c });

    // Cap table: an empty table says so in words instead of a bare placeholder.
    let cap = `<b class='muted'>No shareholders yet</b>${hint('Add founders and investors on the Cap table view, or import a CSV.')}`;
    if ((ws.capTable.holders ?? []).length > 0) {
      try {
        const ct = computeCapTable({ ...ws.capTable, currency: c, asOf: s.today });
        cap = `<b>Founders ${esc(fmtStakePct(ct.founderPctAfter))}</b>${
          ct.insights.length ? list(ct.insights.slice(0, 2)) : hint('Who owns what after SAFEs and the next priced round.')
        }`;
      } catch (err) {
        cap = `<p class='g-poor'>${esc(err instanceof Error ? err.message : String(err))}</p>`;
      }
    }

    const graded = m.metrics.filter((x) => x.value !== null && x.grade !== 'na').slice(0, 4);
    // The grade is a word too, as on the Metrics view: colour alone never carries it (WCAG 1.4.1).
    const metricsBody = graded.length
      ? `<ul class='insights'>${graded
          .map((x) => `<li>${esc(x.label)}: <b class='g-${x.grade}'>${esc(fmtMetric(x, c))}</b> <span class='muted'>(${esc(x.grade)})</span></li>`)
          .join('')}</ul>${hint('Rules of thumb, not targets.')}`
      : `<b class='muted'>No metrics yet</b>${hint('Enter MRR, new and churned MRR (0 if none) and customer counts on the Metrics view to grade growth, churn and payback.')}`;

    const runwayLabel =
      r.status === 'not-started' ? 'Not set up'
      : r.status === 'no-burn' ? 'No burn yet'
      : r.runwayMonths === null ? `${r.input.horizonMonths}+ months`
      : `${r.runwayMonths.toFixed(1)} months`;
    const runwayBody =
      r.status === 'not-started'
        ? hint('Add cash in the bank and monthly burn on the Runway view to project how long the money lasts.')
        : list(r.insights.slice(0, 2));
    // An unfinished runway has no tone; keep it grey like the other empty cards.
    const runwayClass = runwayTone(r) || 'muted';

    // Fundraising: only show a committed figure once there is a pipeline behind it.
    const pipelineBody =
      p.total === 0
        ? `<b class='muted'>No investors yet</b>${hint('Most rounds take 50 to 100 conversations. Add your first on the Fundraising view.')}`
        : `<b>${esc(fmtAmount(p.committed, c))} committed</b>${list(p.insights.slice(0, 2))}`;

    const isEmpty = nothingEntered(ws);
    const emptyBanner = isEmpty
      ? `<div class='banner'>Nothing entered yet. Type your cash and monthly costs on <button data-view='runway'>Runway</button> and your MRR on <button data-view='metrics'>Metrics</button>, import your cap table on <button data-view='captable'>Cap table</button>${ctx.canAsk === false ? '' : ', or tell the assistant your numbers'}. Or <button data-act='sample'>load the sample company</button> to explore.</div>`
      : '';
    return `${emptyBanner}<div class='cards'>
      <div class='card' data-view='runway' role='link' tabindex='0'><h2>Runway</h2>
        <b class='${runwayClass}'>${esc(runwayLabel)}</b>${runwayBody}</div>
      <div class='card' data-view='captable' role='link' tabindex='0'><h2>Cap table</h2>${cap}</div>
      <div class='card' data-view='metrics' role='link' tabindex='0'><h2>SaaS metrics</h2>${metricsBody}</div>
      <div class='card' data-view='pipeline' role='link' tabindex='0'><h2>Fundraising</h2>${pipelineBody}</div>
    </div>${summaryExportBlock()}`;
  },
};

export default overview;
