/**
 * Text summaries: what the model reads alongside the interactive view.
 * Each section is one paragraph of plain sentences plus insight bullets.
 */
import {
  computeCapTable,
  computeMetrics,
  fmtAmount,
  fmtMetric,
  fmtMoney,
  fmtPct,
  pipelineStats,
  requiredRaise,
  simulateRunway,
} from '@founderkit/core';
import type { Workspace } from './store';

export type View = 'overview' | 'runway' | 'captable' | 'metrics' | 'pipeline';

/**
 * Whether the connected host renders MCP Apps views. 'unknown' when the server never saw the
 * client's capabilities (stateless HTTP); that keeps the view wording, since HTTP hosts are
 * usually the MCP Apps ones (Claude, ChatGPT).
 */
export type UiSupport = 'yes' | 'no' | 'unknown';

/** Runway statuses in words: the model repeats these to the founder. */
const STATUS_WORDS: Record<string, string> = {
  'default-dead': 'default dead',
  'default-alive': 'default alive',
  profitable: 'profitable',
  'beyond-horizon': 'not at breakeven yet',
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function runwayLines(ws: Workspace, month: string): string[] {
  const c = ws.company.currency;
  const r = simulateRunway({ ...ws.runway, startMonth: month, currency: c });
  if (r.status === 'not-started' || r.status === 'no-burn') {
    return ['Runway: not set up yet.', ...r.insights.map((i) => `- ${i}`)];
  }
  const runway = r.runwayMonths === null ? `beyond ${r.input.horizonMonths} months` : `${r.runwayMonths.toFixed(1)} months`;
  const status = STATUS_WORDS[r.status] ?? r.status;
  // A negative burn is cash coming in: say that, instead of "net burn -$14K".
  const burn =
    r.currentNetBurn < 0 ? `cash-flow positive by ${fmtMoney(-r.currentNetBurn, c)}/month` : `net burn ${fmtMoney(r.currentNetBurn, c)}/month`;
  const lines = [
    `Runway: ${runway}, ${status}. Cash ${fmtMoney(r.input.cash, c)}, ${burn}.`,
    ...r.insights.map((i) => `- ${i}`),
  ];
  if (r.status === 'default-dead') {
    const need = requiredRaise({ ...ws.runway, currency: c }, 18);
    if (need > 0) lines.push(`- Reaching 18 months of runway on this plan needs about ${fmtMoney(need, c)} of new cash today.`);
  }
  return lines;
}

function capTableLines(ws: Workspace): string[] {
  if (!ws.capTable.holders || ws.capTable.holders.length === 0) return ['Cap table: not set up yet.'];
  try {
    const r = computeCapTable({ ...ws.capTable, currency: ws.company.currency });
    // The six largest holders; rows that round to 0% (say, no options granted yet) add nothing.
    const top = [...r.rows]
      .filter((row) => fmtPct(row.pctAfter) !== '0%')
      .sort((a, b) => b.pctAfter - a.pctAfter)
      .slice(0, 6)
      .map((row) => `${row.name} ${fmtPct(row.pctAfter)}`)
      .join(', ');
    return [
      `Cap table${r.hasRound ? ` after ${r.roundName}` : ''}: ${top}.`,
      ...r.insights.map((i) => `- ${i}`),
      ...r.warnings.map((w) => `- Warning: ${w}`),
    ];
  } catch (err) {
    return [`Cap table: cannot be computed (${err instanceof Error ? err.message : String(err)}).`];
  }
}

function metricsLines(ws: Workspace): string[] {
  const m = ws.metrics;
  if (!m.mrr && !m.newMrr && !m.churnedMrr) return ['SaaS metrics: not set up yet (no MRR entered).'];
  const c = ws.company.currency;
  const r = computeMetrics({ ...ws.metrics, currency: c });
  const shown = r.metrics.filter((m) => m.value !== null);
  // Plain values (ARR, CAC, ARPA, LTV) first, then the graded ratios: two short lines read
  // better than one line of twelve.
  const plain = shown.filter((m) => m.grade === 'na').map((m) => `${m.label} ${fmtMetric(m, c)}`);
  // A grade can stand without a number: a quick ratio with no churn is "great", a burn with
  // flat MRR is "poor". Those are named in the Strong / Needs work lines, so list them here too.
  const graded = r.metrics
    .filter((m) => m.grade !== 'na')
    .map((m) => (m.value === null ? `${m.label} (${m.grade})` : `${m.label} ${fmtMetric(m, c)} (${m.grade})`));
  const lines = [`SaaS metrics: ${plain.length ? `${plain.join(', ')}.` : 'no values yet.'}`];
  if (graded.length) lines.push(`- Grades: ${graded.join('; ')}.`);
  // Gross margin is the one input with a default; say so when a shown number rests on it.
  const marginBased = shown.filter((x) => x.key === 'ltv' || x.key === 'ltvCac' || x.key === 'payback');
  if (m.grossMarginPct === undefined && marginBased.length) {
    lines.push(`- ${marginBased.map((x) => x.label).join(', ')} ${marginBased.length === 1 ? 'assumes' : 'assume'} an 80% gross margin (not entered).`);
  }
  return [...lines, ...r.insights.map((i) => `- ${i}`)];
}

function pipelineLines(ws: Workspace, today: string): string[] {
  const s = pipelineStats(ws.pipeline.investors, { target: ws.pipeline.target, today, currency: ws.company.currency });
  const funnel = s.byStage
    .filter((b) => b.count > 0)
    .map((b) => `${b.label} ${b.count}`)
    .join(', ');
  // With investors, the insights compare committed money with the target; without any, say the target here.
  const target = s.total === 0 && ws.pipeline.target ? `, target ${fmtAmount(ws.pipeline.target, ws.company.currency)}` : '';
  return [
    `Fundraising pipeline${ws.pipeline.roundName ? ` (${ws.pipeline.roundName})` : ''}: ${plural(s.total, 'investor')}${funnel ? ` (${funnel})` : ''}${target}.`,
    ...s.insights.map((i) => `- ${i}`),
  ];
}

export function summarize(view: View, ws: Workspace, today: string, file: string, ui: UiSupport = 'unknown'): string {
  const month = today.slice(0, 7);
  const lines: string[] = [`FounderKit: ${ws.company.name}`];
  if (ws.isSample) {
    lines.push(
      'NOTE: this is bundled SAMPLE data, not the real company. Ask the founder for their real numbers and pass them to the tools to replace it.',
    );
  }
  lines.push('');
  if (view === 'overview' || view === 'runway') lines.push(...runwayLines(ws, month), '');
  if (view === 'overview' || view === 'captable') lines.push(...capTableLines(ws), '');
  if (view === 'overview' || view === 'metrics') lines.push(...metricsLines(ws), '');
  if (view === 'overview' || view === 'pipeline') lines.push(...pipelineLines(ws, today), '');
  lines.push(
    ui === 'no'
      ? `This host did not declare MCP Apps support, so the founder may not see FounderKit's interactive view: put the numbers that matter in your reply, and change them through these tools when asked. Workspace file: ${file}`
      : `The founder is looking at the interactive ${view} view and can edit the numbers there. Workspace file: ${file}`,
  );
  return lines.join('\n');
}
