/**
 * Printable one-page company summary as one self-contained HTML file: inline CSS, no scripts, no external
 * requests. The owner can open it in any browser or print it to PDF; nothing is sent anywhere.
 *
 * Every figure comes from the same functions the views and the text summaries use, so the numbers match:
 * - ownership rows, the option pool and the latest round: `computeCapTable` (or `computeRoundPath`'s final cap
 *   table when later rounds are modelled), as the cap table view and `capTableLines`;
 * - runway: `simulateRunway` with the option exercise cash in the bank, as the runway view and `runwayLines`;
 * - key metrics: the investor update's key numbers (`updateFigures` / `updateRows`) and `computeMetrics`, as
 *   the update and metrics views.
 *
 * Pure and dependency-free: the server's `export_summary` tool and the view's "Download company summary (HTML)"
 * button both call `exportSummaryHtml`. All text is HTML-escaped, so a company or holder name can never become
 * markup; the document has no `<script>`, no `<link>`, no `src`, no `href` and no `url(...)`.
 */
import { computeCapTable, type CapTableInput, type CapTableResult, type CapRow } from './captable';
import { computeMetrics, fmtMetric, type MetricsInput } from './metrics';
import { fmtMoney, fmtNum, fmtPct, fmtRatio, fmtSharePrice, fmtStakePct, toFixedSigned } from './format';
import type { Investor } from './pipeline';
import { computeRoundPath, laterRoundsOf } from './rounds';
import { runwayWithOptionCash, simulateRunway, type RunwayInput, type RunwayStatus } from './runway';
import { periodLabel, updateFigures, updateRows } from './update';

/** The parts of a workspace the company summary reads. */
export interface SummaryWorkspace {
  company: { name: string; currency: string; stage?: string };
  runway: RunwayInput;
  capTable: CapTableInput;
  metrics: MetricsInput;
  pipeline: { roundName?: string; target: number | null; investors: Investor[] };
}

export interface SummaryHtmlOptions {
  /** YYYY-MM-DD the summary is as of; default today (local time). Also month 1 of the runway projection. */
  asOf?: string;
  /** YYYY-MM month 1 of the runway projection; default the month of `asOf`. */
  startMonth?: string;
}

export interface SummaryHtmlExport {
  /** Suggested file name: `<company>-summary-<as of>.html`. */
  fileName: string;
  asOf: string;
  /** The whole self-contained HTML document. */
  html: string;
  /** Size of `html` in UTF-8 bytes. */
  bytes: number;
  /** The round the ownership table is after (the last modelled round), or null without a priced round. */
  roundName: string | null;
  counts: {
    /** Rows in the ownership table (holders, options, SAFEs, notes, the pool, new investors). */
    ownershipRows: number;
    hasRound: boolean;
    runwayStatus: RunwayStatus;
    /** Key metrics filled in (the update's key numbers and the graded SaaS metrics). */
    metrics: number;
  };
}

/** Runway statuses in words, as in the assistant's summary text. */
const STATUS_WORDS: Record<RunwayStatus, string> = {
  'not-started': 'not set up',
  'no-burn': 'no recurring burn yet',
  profitable: 'profitable',
  'default-alive': 'default alive',
  'default-dead': 'default dead',
  'beyond-horizon': 'not at breakeven yet',
};

/** Escapes text for HTML (element content and quoted attributes): `& < > " '` become numeric entities. */
export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

/** Today in the local timezone, as FounderKit dates everything. */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const kindLabel = (kind: string): string => (kind === 'pro-rata' ? 'pro rata' : kind);

/** "2028-01" reads "January 2028 (2028-01)"; anything else is returned as given. */
const cashOutText = (label: string): string => (/^\d{4}-\d{2}$/.test(label) ? `${periodLabel(label)} (${label})` : label);

interface RoundInfo {
  name: string;
  investment: number;
  preMoney: number;
  postMoney: number;
  pricePerShare: number;
  closeDate: string | null;
}

interface KeyMetric {
  label: string;
  value: string;
  grade?: string;
}

/** The latest modelled round's numbers: the final later round when there are later rounds, else the priced round. */
function latestRound(ws: SummaryWorkspace, cap: CapTableResult): RoundInfo | null {
  const round = ws.capTable.round;
  if (!round || !cap.hasRound || cap.pricePerShare === null || cap.preMoney === null || cap.postMoney === null) return null;
  return {
    name: cap.roundName ?? 'Priced round',
    investment: cap.postMoney - cap.preMoney,
    preMoney: cap.preMoney,
    postMoney: cap.postMoney,
    pricePerShare: cap.pricePerShare,
    closeDate: typeof round.closeDate === 'string' && round.closeDate.trim() ? round.closeDate.trim() : null,
  };
}

const CSS = `
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; padding: 18px; background: #eef1f4; color: #17212b; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.page { max-width: 190mm; margin: 0 auto; background: #fff; padding: 18px 20px; border: 1px solid #d8dee5; border-radius: 6px; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; border-bottom: 2px solid #17212b; padding-bottom: 6px; margin-bottom: 10px; }
h1 { font-size: 20px; line-height: 1.2; margin: 0; overflow-wrap: anywhere; }
.sub { margin: 2px 0 0; color: #5b6773; font-size: 11.5px; }
.asof { margin: 0; color: #5b6773; font-size: 11.5px; white-space: nowrap; }
h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #5b6773; margin: 0 0 5px; }
section { margin-top: 10px; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 16px; align-items: start; }
table { width: 100%; border-collapse: collapse; font-size: 11.5px; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 3px 6px; border-bottom: 1px solid #d8dee5; vertical-align: baseline; }
th:first-child, td:first-child { text-align: left; padding-left: 0; }
thead th { font-size: 10px; color: #5b6773; font-weight: 600; border-bottom: 1px solid #9aa6b2; }
tbody th { font-weight: 500; overflow-wrap: anywhere; }
tr.total th, tr.total td { font-weight: 700; border-bottom: 2px solid #17212b; }
.kv { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 0; font-size: 11.5px; font-variant-numeric: tabular-nums; }
.kv dt { color: #5b6773; }
.kv dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
.note { margin: 3px 0 0; color: #5b6773; font-size: 10.5px; }
.muted { color: #5b6773; font-weight: 400; font-size: 10px; }
.pool-sec .kv { margin-top: 2px; }
.metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px 14px; }
.metric { display: flex; justify-content: space-between; gap: 6px; border-bottom: 1px dotted #d8dee5; padding: 2px 0; font-size: 11px; font-variant-numeric: tabular-nums; }
.metric span { color: #5b6773; }
.metric b { font-weight: 600; text-align: right; }
.grade { font-style: normal; font-weight: 500; font-size: 9.5px; margin-left: 3px; }
.g-great { color: #166534; }
.g-good { color: #1f6f43; }
.g-ok { color: #8a5a00; }
.g-poor { color: #b42318; }
footer { display: flex; justify-content: space-between; gap: 10px; margin-top: 12px; padding-top: 5px; border-top: 1px solid #d8dee5; color: #5b6773; font-size: 10px; }
@media print {
  body { background: #fff; padding: 0; font-size: 10pt; }
  .page { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; }
  section, table, .grid > *, .pool-sec, footer { break-inside: avoid; page-break-inside: avoid; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  h1, h2 { break-after: avoid; page-break-after: avoid; }
  footer { break-before: avoid; page-break-before: avoid; }
}
`.trim();

function ownershipSection(cap: CapTableResult | null, capError: string | null, round: RoundInfo | null): string {
  if (!cap) {
    return capError === null
      ? `<section class="cap"><h2>Cap table</h2><p class="muted">No shareholders or cap table entries yet.</p></section>`
      : `<section class="cap"><h2>Cap table</h2><p class="muted">The cap table cannot be computed: ${escapeHtml(capError)}.</p></section>`;
  }
  const rows = cap.rows
    .filter((row: CapRow) => row.sharesAfter > 0)
    .sort((a, b) => b.pctAfter - a.pctAfter || b.sharesAfter - a.sharesAfter);
  if (rows.length === 0) {
    return `<section class="cap"><h2>Cap table</h2><p class="muted">No shareholders or cap table entries yet.</p></section>`;
  }
  const totalShares = rows.reduce((sum, row) => sum + row.sharesAfter, 0);
  const totalPct = rows.reduce((sum, row) => sum + row.pctAfter, 0);
  const body = rows
    .map(
      (row) =>
        `<tr><th scope="row">${escapeHtml(row.name)} <span class="muted">${escapeHtml(kindLabel(row.kind))}</span></th><td>${escapeHtml(fmtNum(row.sharesAfter))}</td><td>${escapeHtml(fmtStakePct(row.pctAfter))}</td></tr>`,
    )
    .join('');
  return `<section class="cap">
    <h2>Cap table</h2>
    <p class="note">Fully diluted ownership${round ? ` after ${escapeHtml(round.name)}` : ' today'} (granted options and the unissued option pool included). Each figure is rounded on its own.</p>
    <table>
      <thead><tr><th scope="col">Holder</th><th scope="col">Shares</th><th scope="col">Ownership (fully diluted)</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr class="total"><th scope="row">Total</th><td>${escapeHtml(fmtNum(totalShares))}</td><td>${escapeHtml(fmtPct(totalPct))}</td></tr></tfoot>
    </table>
  </section>`;
}

function optionPoolSection(cap: CapTableResult | null): string {
  const empty = `<section class="pool-sec"><h2>Option pool</h2><p class="muted">No option pool or option grants recorded.</p></section>`;
  if (!cap) return empty;
  const grantedRow = cap.rows.find((row) => row.kind === 'options') ?? null;
  const poolRow = cap.rows.find((row) => row.kind === 'pool') ?? null;
  const granted = grantedRow ? grantedRow.sharesAfter : 0;
  const grantedPct = grantedRow ? grantedRow.pctAfter : 0;
  const unissued = poolRow ? poolRow.sharesAfter : 0;
  const unissuedPct = poolRow ? poolRow.pctAfter : 0;
  const exercised = cap.optionsExercised;
  const total = granted + unissued;
  const totalPct = cap.totalAfter > 0 ? (total / cap.totalAfter) * 100 : 0;
  if (!grantedRow && !poolRow && exercised <= 0) return empty;
  const items: string[] = [];
  if (granted > 0) items.push(`<dt>Options granted (unexercised)</dt><dd>${escapeHtml(fmtNum(granted))} shares (${escapeHtml(fmtStakePct(grantedPct))})</dd>`);
  if (exercised > 0) items.push(`<dt>Options exercised</dt><dd>${escapeHtml(fmtNum(exercised))} shares (common stock)</dd>`);
  if (poolRow) items.push(`<dt>Option pool (unissued)</dt><dd>${escapeHtml(fmtNum(unissued))} shares (${escapeHtml(fmtStakePct(unissuedPct))})</dd>`);
  if (total > 0) items.push(`<dt>Total option pool</dt><dd>${escapeHtml(fmtNum(total))} shares (${escapeHtml(fmtStakePct(totalPct))})</dd>`);
  return `<section class="pool-sec"><h2>Option pool</h2><dl class="kv">${items.join('')}</dl></section>`;
}

function roundSection(round: RoundInfo | null, currency: string): string {
  if (!round) {
    return `<section class="round"><h2>Latest round</h2><p class="muted">No priced round modelled.</p></section>`;
  }
  return `<section class="round">
    <h2>Latest round</h2>
    <dl class="kv">
      <dt>Round</dt><dd><strong>${escapeHtml(round.name)}</strong></dd>
      <dt>Amount</dt><dd>${escapeHtml(fmtMoney(round.investment, currency))}</dd>
      <dt>Pre-money</dt><dd>${escapeHtml(fmtMoney(round.preMoney, currency))}</dd>
      <dt>Post-money</dt><dd>${escapeHtml(fmtMoney(round.postMoney, currency))}</dd>
      <dt>Price per share</dt><dd>${escapeHtml(fmtSharePrice(round.pricePerShare, currency))}</dd>
      ${round.closeDate ? `<dt>Close date</dt><dd>${escapeHtml(round.closeDate)}</dd>` : ''}
    </dl>
  </section>`;
}

function runwaySection(run: ReturnType<typeof simulateRunway>, currency: string): string {
  if (run.status === 'not-started') {
    return `<section class="runway"><h2>Runway</h2><p class="muted">Not entered yet. Add cash in the bank and monthly costs to see runway.</p></section>`;
  }
  if (run.status === 'no-burn') {
    return `<section class="runway">
      <h2>Runway</h2>
      <dl class="kv"><dt>Cash in bank</dt><dd>${escapeHtml(fmtMoney(run.input.cash, currency))}</dd><dt>Status</dt><dd>${escapeHtml(STATUS_WORDS[run.status])}</dd></dl>
      <p class="note">No recurring revenue or costs entered, so runway cannot be projected.</p>
    </section>`;
  }
  const months = run.runwayMonths === null ? `${run.input.horizonMonths}+ months` : `${toFixedSigned(run.runwayMonths, 1)} months`;
  const cashOut = run.cashOutLabel === null ? `Not within ${run.input.horizonMonths} months` : cashOutText(run.cashOutLabel);
  const burn =
    run.currentNetBurn < 0
      ? `cash-flow positive by ${fmtMoney(-run.currentNetBurn, currency)}/month`
      : `${fmtMoney(run.currentNetBurn, currency)}/month`;
  const breakeven = run.breakevenLabel === null ? '' : `<dt>Breakeven</dt><dd>${escapeHtml(cashOutText(run.breakevenLabel))}</dd>`;
  return `<section class="runway">
    <h2>Runway</h2>
    <dl class="kv">
      <dt>Runway</dt><dd><strong>${escapeHtml(months)}</strong></dd>
      <dt>Cash-out</dt><dd>${escapeHtml(cashOut)}</dd>
      <dt>Status</dt><dd>${escapeHtml(STATUS_WORDS[run.status])}</dd>
      <dt>Cash in bank</dt><dd>${escapeHtml(fmtMoney(run.input.cash, currency))}</dd>
      <dt>Net burn</dt><dd>${escapeHtml(burn)}</dd>
      ${breakeven}
    </dl>
  </section>`;
}

/** The filled-in key metrics: the investor update's key numbers, then the graded SaaS metrics. */
function keyMetrics(ws: SummaryWorkspace, startMonth: string, asOf: string, currency: string): KeyMetric[] {
  const metricsEntered = Boolean(ws.metrics.mrr || ws.metrics.newMrr || ws.metrics.churnedMrr);
  const figures = updateFigures(ws, startMonth, asOf);
  const rows = updateRows(figures, null);
  const computed = metricsEntered ? computeMetrics({ ...ws.metrics, currency }) : null;
  const gradeOf = (key: string): string | undefined => {
    const m = computed?.metrics.find((x) => x.key === key);
    return m && m.grade !== 'na' ? m.grade : undefined;
  };
  const out: KeyMetric[] = [];
  if (metricsEntered) {
    out.push({ label: 'MRR', value: fmtMoney(figures.mrr, currency) });
    if (figures.growthPct !== null) {
      const grade = gradeOf('growth');
      out.push({ label: 'MoM MRR growth', value: fmtPct(figures.growthPct), ...(grade ? { grade } : {}) });
    }
    if (figures.customers !== null) out.push({ label: 'Customers', value: fmtNum(figures.customers) });
    if (figures.burnMultiple !== null) {
      const grade = gradeOf('burnMultiple');
      out.push({ label: 'Burn multiple', value: fmtRatio(figures.burnMultiple, 'x', 2), ...(grade ? { grade } : {}) });
    }
  }
  if (figures.committed !== null) {
    const row = rows.find((r) => r.key === 'committed');
    out.push({ label: row?.label ?? 'Round committed', value: row?.now ?? `${fmtMoney(figures.committed, currency)} committed` });
  }
  if (computed) {
    for (const m of computed.metrics) {
      if (m.value === null) continue;
      // Growth and burn multiple are shown above as the update's key numbers (the same values and grades).
      if (m.key === 'growth' || m.key === 'burnMultiple') continue;
      out.push({ label: m.label, value: fmtMetric(m, currency), ...(m.grade !== 'na' ? { grade: m.grade } : {}) });
    }
  }
  return out;
}

function metricsSection(items: KeyMetric[]): string {
  if (items.length === 0) {
    return `<section class="metrics-sec"><h2>Key metrics</h2><p class="muted">No metrics entered yet.</p></section>`;
  }
  const html = items
    .map(
      (m) =>
        `<div class="metric"><span>${escapeHtml(m.label)}</span><b>${escapeHtml(m.value)}${m.grade ? ` <em class="grade g-${escapeHtml(m.grade)}">${escapeHtml(m.grade)}</em>` : ''}</b></div>`,
    )
    .join('');
  return `<section class="metrics-sec"><h2>Key metrics</h2><div class="metrics">${html}</div></section>`;
}

/** Builds the one-page company summary HTML for a workspace. Pure and deterministic for a given as-of date. */
export function exportSummaryHtml(ws: SummaryWorkspace, options: SummaryHtmlOptions = {}): SummaryHtmlExport {
  const asOf = options.asOf && /^\d{4}-\d{2}-\d{2}$/.test(options.asOf) ? options.asOf : todayLocal();
  const startMonth = options.startMonth && /^\d{4}-\d{2}$/.test(options.startMonth) ? options.startMonth : asOf.slice(0, 7);
  const currency = /^[A-Z]{3}$/.test(String(ws.company?.currency ?? '').toUpperCase()) ? ws.company.currency.toUpperCase() : 'USD';
  const company = String(ws.company?.name ?? '').trim() || 'Company';
  const stage = typeof ws.company?.stage === 'string' && ws.company.stage.trim() ? ws.company.stage.trim() : null;

  // The cap table: after the last modelled round when later rounds are set, else after the priced round.
  let cap: CapTableResult | null = null;
  let capError: string | null = null;
  let round: RoundInfo | null = null;
  const capInput = { ...ws.capTable, currency, asOf };
  const noHolders = !Array.isArray(ws.capTable.holders) || ws.capTable.holders.length === 0;
  if (!noHolders) {
    try {
      if (ws.capTable.round && laterRoundsOf(ws.capTable).length > 0) {
        try {
          const path = computeRoundPath(capInput);
          if (path.results.length > 0 && path.finalRoundName) {
            cap = path.final;
            const last = path.results[path.results.length - 1]!;
            if (last.pricePerShare !== null && last.preMoney !== null && last.postMoney !== null) {
              round = {
                name: last.roundName ?? path.finalRoundName,
                investment: last.postMoney - last.preMoney,
                preMoney: last.preMoney,
                postMoney: last.postMoney,
                pricePerShare: last.pricePerShare,
                closeDate: null,
              };
            }
          }
        } catch {
          // The later rounds could not be priced: fall back to the priced round alone, as the cap table view does.
        }
      }
      if (!cap) {
        cap = computeCapTable(capInput);
        round = latestRound(ws, cap);
      }
    } catch (err) {
      capError = err instanceof Error ? err.message : String(err);
    }
  }

  // Runway: the same simulation as the runway view and summary text, with option exercise cash in the bank.
  const plan = runwayWithOptionCash(ws.runway, { ...ws.capTable, asOf });
  const run = simulateRunway({ ...plan, startMonth, currency });

  const metrics = keyMetrics(ws, startMonth, asOf, currency);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(company)} — Company summary</title>
<style>
${CSS}
</style>
</head>
<body>
<main class="page">
  <header>
    <div>
      <h1>${escapeHtml(company)}</h1>
      <p class="sub">Company summary${stage ? ` · ${escapeHtml(stage)}` : ''}</p>
    </div>
    <p class="asof">As of ${escapeHtml(asOf)}</p>
  </header>
  ${ownershipSection(cap, capError, round)}
  ${optionPoolSection(cap)}
  <div class="grid">
    ${roundSection(round, currency)}
    ${runwaySection(run, currency)}
  </div>
  ${metricsSection(metrics)}
  <footer><span>Generated by FounderKit on ${escapeHtml(asOf)}</span><span>Planning model, not legal or tax advice.</span></footer>
</main>
</body>
</html>
`;

  return {
    fileName: `${slug(company)}-summary-${asOf}.html`,
    asOf,
    html,
    bytes: new TextEncoder().encode(html).length,
    roundName: round ? round.name : null,
    counts: {
      ownershipRows: cap ? cap.rows.filter((row) => row.sharesAfter > 0).length : 0,
      hasRound: round !== null,
      runwayStatus: run.status,
      metrics: metrics.length,
    },
  };
}

/** The note the assistant reads alongside the attached file (and the view's download confirmation). */
export function describeSummaryExport(e: SummaryHtmlExport): string {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const c = e.counts;
  const runway =
    c.runwayStatus === 'not-started'
      ? 'runway not entered yet'
      : c.runwayStatus === 'no-burn'
        ? 'no recurring burn yet'
        : `${STATUS_WORDS[c.runwayStatus]}`;
  return [
    `Company summary ${e.fileName}, as of ${e.asOf}: one self-contained HTML file (inline CSS, no scripts, no external requests).`,
    `It holds ${plural(c.ownershipRows, 'ownership row')}${e.roundName ? ` after ${e.roundName}` : ''} with the option pool, ${e.roundName ? `the ${e.roundName} round` : 'no priced round'}, ${runway}, and ${plural(c.metrics, 'key metric')}.`,
  ].join('\n');
}
