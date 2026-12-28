/**
 * Text summaries: what the model reads alongside the interactive view.
 * Each section is one paragraph of plain sentences plus insight bullets.
 */
import {
  addMonths,
  auditCapTable,
  type AuditCounts,
  type AuditFinding,
  type CapTableAudit,
  type CapTableAuditOptions,
  buildInvestorUpdate,
  buildTermSheetDraft,
  COMMON_LABEL,
  capTableDiff,
  type CapTableDiff,
  type CapTableDiffChange,
  type CapTableDiffRequest,
  cofounderSplit,
  cofounderSplitMarkdown,
  fmtFactorWeightPct,
  type CofounderSplitInput,
  type CofounderSplitOptions,
  type CofounderSplitResult,
  compareOffers,
  compareRunwayPlans,
  computeCapTable,
  computeMetrics,
  computeRoundPath,
  dayNumber,
  planOptionGrants,
  type EquityGrantPlan,
  type EquityGrantPlanInput,
  type EquityGrantPlanOptions,
  type PlannedGrantOutcome,
  exitScenarios,
  exitWaterfall,
  hiringPlan,
  type HiringPlanMonth,
  type HiringPlanOptions,
  type HiringPlanSummary,
  type HiringPlanTotals,
  investorReturns,
  type CapTableResult,
  type CommonReturn,
  type ExitScenario,
  type ExitSeries,
  fmtAmount,
  fmtMetric,
  fmtMoney,
  fmtMultiple,
  fmtNum,
  fmtPct,
  fmtSharePrice,
  FACTOR_LABELS,
  type InvestorReturn,
  monthLabel,
  plausibleDate,
  pipelineStats,
  requiredRaise,
  roundForecast,
  type RoundForecastOptions,
  type RoundForecastRound,
  roundScenarios,
  type RoundScenario,
  type RoundScenarioOptions,
  safeScenarios,
  type SafeScenario,
  type SafeScenarioInstrument,
  type SafeScenariosOptions,
  starterScenarioInfo,
  starterScenarios,
  type StarterScenario,
  type StarterScenarioInfo,
  type StarterScenarioSection,
  runwayTable,
  runwayTableMonthRows,
  runwayText,
  runwayWithOptionCash,
  simulateRunway,
  type RunwayComparison,
  type RunwayInput,
  type RunwayPlanSummary,
  type SentUpdate,
  type TermSheetDraft,
  type TermSheetRoundInput,
  vestingSchedule,
  type VestingScheduleGrant,
  type VestingScheduleOptions,
} from '@founderkit/core';
import { currentMonth, isoDate, type Workspace } from './store';

export type View = 'overview' | 'runway' | 'captable' | 'metrics' | 'pipeline' | 'update';

/**
 * Whether the connected host renders MCP Apps views. 'unknown' when the server never saw the
 * client's capabilities (stateless HTTP); that keeps the view wording, since HTTP hosts are
 * usually the MCP Apps ones.
 */
export type UiSupport = 'yes' | 'no' | 'unknown';

/** Runway statuses in words: the model repeats these to the founder. */
const STATUS_WORDS: Record<string, string> = {
  'not-started': 'not set up',
  'no-burn': 'no burn',
  'default-dead': 'default dead',
  'default-alive': 'default alive',
  profitable: 'profitable',
  'beyond-horizon': 'not at breakeven yet',
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function runwayLines(ws: Workspace, month: string): string[] {
  const c = ws.company.currency;
  const plan = runwayWithOptionCash(ws.runway, ws.capTable);
  const r = simulateRunway({ ...plan, startMonth: month, currency: c });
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
    const need = requiredRaise({ ...plan, currency: c }, 18);
    if (need > 0) lines.push(`- Reaching 18 months of runway on this plan needs about ${fmtMoney(need, c)} of new cash today.`);
  }
  return lines;
}

/** The fields of a runway plan the founder can override in compare_runway_plans (the runway simulator's inputs). */
export type RunwayPlanPatch = Partial<
  Pick<
    RunwayInput,
    | 'cash'
    | 'monthlyRevenue'
    | 'revenueGrowthPct'
    | 'grossMarginPct'
    | 'monthlyPayroll'
    | 'monthlyOpex'
    | 'opexGrowthPct'
    | 'hires'
    | 'raises'
    | 'oneOffs'
    | 'horizonMonths'
  >
>;

/** The comparison report (compare_runway_plans): the structured comparison and the model's text. */
export interface RunwayCompareReport extends RunwayComparison {
  lines: string[];
}

const signedMoney = (n: number, c: string): string => (n > 0 ? `+${fmtMoney(n, c)}` : fmtMoney(n, c));
const signedMonths = (n: number): string => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;
const signedMonthsInt = (n: number): string => `${n > 0 ? '+' : ''}${n} ${Math.abs(n) === 1 ? 'month' : 'months'}`;
const runwayCell = (s: RunwayPlanSummary): string =>
  s.status === 'not-started' ? 'not set up' : s.runwayMonths === null ? `${s.horizonMonths}+ months` : `${s.runwayMonths.toFixed(1)} months`;

/** The saved runway plan with a what-if patch overlaid, month 1 = the current month, option exercise cash included. */
function runwayPlanFromPatch(ws: Workspace, patch: RunwayPlanPatch, month: string, asOf: string): RunwayInput {
  const merged: RunwayInput = { ...ws.runway };
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) (merged as unknown as Record<string, unknown>)[k] = v;
  merged.startMonth = month;
  merged.currency = ws.company.currency;
  return runwayWithOptionCash(merged, { ...ws.capTable, asOf });
}

/**
 * Two runway plans side by side (compare_runway_plans): each plan is the saved runway plan with the given fields
 * overlaid (hires, raises and oneOffs replace the saved lists; omitted fields keep the saved values), run through
 * the same simulateRunway as the Runway view and text summary, with the option exercise cash from the cap table
 * included in cash today. Text: a compact Plan A / Plan B table and the difference line (B minus A, and which plan
 * lasts longer). An error while building a plan names the side (Plan A / Plan B).
 */
export function runwayCompareReport(ws: Workspace, a: RunwayPlanPatch, b: RunwayPlanPatch, opts: { month?: string; asOf?: string } = {}): RunwayCompareReport {
  const c = ws.company.currency;
  const month = opts.month ?? currentMonth();
  const asOf = opts.asOf ?? isoDate();
  const planFor = (patch: RunwayPlanPatch): RunwayInput => runwayPlanFromPatch(ws, patch, month, asOf);
  let planA: RunwayInput;
  let planB: RunwayInput;
  try {
    planA = planFor(a);
  } catch (err) {
    throw new Error(`Plan A: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    planB = planFor(b);
  } catch (err) {
    throw new Error(`Plan B: ${err instanceof Error ? err.message : String(err)}`);
  }
  const cmp = compareRunwayPlans(planA, planB);
  const { a: sa, b: sb, diff } = cmp;
  const lines = [`Runway plan comparison (${c}; planning model):`];
  if (sa.horizonMonths !== sb.horizonMonths) {
    lines.push(`- Plan A is projected over ${plural(sa.horizonMonths, 'month')}; Plan B over ${plural(sb.horizonMonths, 'month')}.`);
  }
  const rows = [
    ['Runway', runwayCell(sa), runwayCell(sb)],
    ['Cash-out', sa.cashOutLabel ?? 'never', sb.cashOutLabel ?? 'never'],
    ['Cash at horizon', fmtMoney(sa.endCash, c), fmtMoney(sb.endCash, c)],
    ['Status', STATUS_WORDS[sa.status] ?? sa.status, STATUS_WORDS[sb.status] ?? sb.status],
    ['Total raised', fmtMoney(sa.totalRaised, c), fmtMoney(sb.totalRaised, c)],
    ['Total burn', fmtMoney(sa.totalBurn, c), fmtMoney(sb.totalBurn, c)],
    ['Cash-flow positive', sa.breakevenLabel ?? 'never', sb.breakevenLabel ?? 'never'],
  ];
  lines.push(...alignedTable(['', 'Plan A', 'Plan B'], rows).map((l) => `  ${l}`));
  const parts: string[] = [];
  if (diff.runwayMonths !== null) parts.push(`runway ${signedMonths(diff.runwayMonths)} months`);
  if (diff.cashOutMonth !== null && (sa.cashOutMonth !== null || sb.cashOutMonth !== null)) parts.push(`cash-out ${signedMonthsInt(diff.cashOutMonth)}`);
  parts.push(`cash at horizon ${signedMoney(diff.endCash, c)}`);
  parts.push(`total raised ${signedMoney(diff.totalRaised, c)}`);
  parts.push(`total burn ${signedMoney(diff.totalBurn, c)}`);
  if (diff.breakevenMonth !== null && (sa.breakevenMonth !== null || sb.breakevenMonth !== null)) {
    parts.push(`cash-flow positive ${signedMonthsInt(diff.breakevenMonth)}`);
  }
  const horizon = sa.horizonMonths === sb.horizonMonths ? `the ${sa.horizonMonths}-month horizon` : `their horizons (${sa.horizonMonths} and ${sb.horizonMonths} months)`;
  const longer =
    diff.lastsLonger === 'a'
      ? `Plan A lasts longer (${runwayCell(sa)} vs ${runwayCell(sb)}).`
      : diff.lastsLonger === 'b'
        ? `Plan B lasts longer (${runwayCell(sb)} vs ${runwayCell(sa)}).`
        : sa.runwayMonths !== null
          ? `Both plans last the same (${runwayCell(sa)}).`
          : sa.status === 'not-started'
            ? 'Neither plan has numbers yet.'
            : `Both plans last past ${horizon}.`;
  lines.push(`Difference (B - A): ${parts.join(', ')}. ${longer}`);
  return { a: sa, b: sb, diff, lines };
}

/** One month of runway_table's structuredContent: costs is payroll + opex + one-offs + cost of revenue. */
export interface RunwayTableMonth {
  month: number;
  label: string;
  startCash: number;
  revenue: number;
  /** Payroll (including hires) + opex + one-offs + cost of revenue (revenue less gross profit), so costs - revenue = netBurn. */
  costs: number;
  netBurn: number;
  endCash: number;
}

/** The month-by-month runway table (runway_table): structured months and the model's text. */
export interface RunwayTableReport {
  months: RunwayTableMonth[];
  cashOutMonth: number | null;
  runwayMonths: number | null;
  lines: string[];
}

/**
 * The month-by-month runway table (runway_table): the saved runway plan with the given fields overlaid (omitted
 * fields keep the saved values; hires, raises and oneOffs replace the saved lists), run through the same
 * simulateRunway as runway_simulator, with the option exercise cash from the cap table in cash today. Text: a
 * compact aligned table for the first N months (default 12, at most the horizon) with a totals row, then the
 * summary lines (runway months and status, cash-out month, insights). structuredContent: the first N months as
 * { month, label, startCash, revenue, costs, netBurn, endCash }, cashOutMonth and runwayMonths.
 */
export function runwayTableReport(ws: Workspace, patch: RunwayPlanPatch = {}, opts: { months?: number; month?: string; asOf?: string } = {}): RunwayTableReport {
  const c = ws.company.currency;
  const month = opts.month ?? currentMonth();
  const asOf = opts.asOf ?? isoDate();
  const plan = runwayPlanFromPatch(ws, patch, month, asOf);
  const table = runwayTable(plan, { months: opts.months });
  const r = table.simulation;
  const horizon = r.input.horizonMonths;
  const months: RunwayTableMonth[] = runwayTableMonthRows(table);
  const out: RunwayTableReport = { months, cashOutMonth: r.cashOutMonth, runwayMonths: r.runwayMonths, lines: [] };
  if (r.status === 'not-started') {
    out.lines = ['Runway table: not set up yet.', ...r.insights.map((i) => `- ${i}`)];
    return out;
  }
  const lines = [`Runway table (${c}; planning model, month 1 = ${month}):`];
  const t = table.totals;
  const rows = table.months.map((m) => [
    String(m.month),
    m.label,
    fmtMoney(m.startCash, c),
    fmtMoney(m.revenue, c),
    fmtMoney(m.payroll, c),
    fmtMoney(m.opex, c),
    fmtMoney(m.oneOffs, c),
    fmtMoney(m.raised, c),
    fmtMoney(m.netBurn, c),
    fmtMoney(m.endCash, c),
  ]);
  rows.push([
    'Total',
    '',
    fmtMoney(t.startCash, c),
    fmtMoney(t.revenue, c),
    fmtMoney(t.payroll, c),
    fmtMoney(t.opex, c),
    fmtMoney(t.oneOffs, c),
    fmtMoney(t.raised, c),
    fmtMoney(t.netBurn, c),
    fmtMoney(t.endCash, c),
  ]);
  lines.push(
    ...alignedTable(['Month', 'Label', 'Start cash', 'Revenue', 'Payroll', 'Opex', 'One-offs', 'Raised', 'Net burn', 'End cash'], rows).map((l) => `  ${l}`),
  );
  const runway = r.runwayMonths === null ? `beyond ${horizon} months` : `${r.runwayMonths.toFixed(1)} months`;
  const status = STATUS_WORDS[r.status] ?? r.status;
  const burn =
    r.currentNetBurn < 0 ? `cash-flow positive by ${fmtMoney(-r.currentNetBurn, c)}/month` : `net burn ${fmtMoney(r.currentNetBurn, c)}/month`;
  lines.push(`Runway: ${runway}, ${status}. Cash ${fmtMoney(r.input.cash, c)}, ${burn}.`);
  if (r.cashOutMonth !== null && r.cashOutLabel !== null) lines.push(`- Cash runs out in month ${r.cashOutMonth} (${r.cashOutLabel}).`);
  lines.push(...r.insights.map((i) => `- ${i}`));
  if (r.input.grossMarginPct < 100) {
    lines.push(`- Gross margin ${fmtPct(r.input.grossMarginPct)}: cost of revenue (revenue less gross profit) is in net burn, not in the payroll, opex and one-off columns.`);
  }
  const asked = opts.months === undefined ? 12 : Math.round(opts.months);
  if (asked > horizon) lines.push(`- months ${asked} is more than the ${horizon}-month horizon; showing all ${horizon} months.`);
  if (table.shownMonths < horizon) {
    lines.push(`- Showing months 1-${table.shownMonths} of the ${horizon}-month horizon; the Total row covers all ${horizon} months (pass months to see more).`);
  }
  out.lines = lines;
  return out;
}

/** The hiring plan report (hiring_plan): structured months, summary and totals, plus the model's text. */
export interface HiringPlanReport {
  months: HiringPlanMonth[];
  summary: HiringPlanSummary;
  totals: HiringPlanTotals;
  lines: string[];
}

/**
 * A month-by-month hiring plan on top of the saved runway plan (hiring_plan): planned hires (0 to 20, role,
 * fully loaded monthly salary, start month 1-24 from now or YYYY-MM) added to the saved hires, an optional planned
 * raise (cash in), and a horizon of `months` (1 to 36, default 18; overrides the saved horizon), all through the
 * same simulateRunway as runway_simulator (no separate model), with the option exercise cash from the cap table in
 * cash today. Compares the plan with the hires against the same plan without them (the raise still applies to
 * both). Text: a compact aligned table (headcount, added payroll, total costs, net burn, cash) plus the summary
 * lines; structuredContent: { months, summary, totals }. An invalid hire or raise throws a clear Error.
 */
export function hiringPlanReport(ws: Workspace, input: HiringPlanOptions = {}, opts: { month?: string; asOf?: string } = {}): HiringPlanReport {
  const c = ws.company.currency;
  const month = opts.month ?? currentMonth();
  const asOf = opts.asOf ?? isoDate();
  const plan = runwayPlanFromPatch(ws, {}, month, asOf);
  const result = hiringPlan(plan, input);
  const sim = result.simulation;
  const base = result.baseline;
  const horizon = sim.input.horizonMonths;
  const out: HiringPlanReport = { months: result.months, summary: result.summary, totals: result.totals, lines: [] };
  if (sim.status === 'not-started') {
    out.lines = ['Hiring plan: not set up yet.', ...sim.insights.map((i) => `- ${i}`)];
    return out;
  }
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  const n = result.resolvedHires.length;
  const lines = [`Hiring plan (${c}; planning model, month 1 = ${month}, ${horizon}-month horizon):`];
  for (const h of result.resolvedHires) {
    lines.push(`- ${h.role}: ${fmtMoney(h.salary, c)}/month from month ${h.month} (${monthLabel(month, h.month)}).`);
  }
  const t = result.totals;
  const rows = result.months.map((m) => [
    String(m.month),
    m.label,
    String(m.headcount),
    fmtMoney(m.addedPayroll, c),
    fmtMoney(m.costs, c),
    fmtMoney(m.netBurn, c),
    fmtMoney(m.endCash, c),
  ]);
  rows.push([
    'Total',
    '',
    '',
    fmtMoney(t.addedPayroll, c),
    fmtMoney(round2(result.months.reduce((a, m) => a + m.costs, 0)), c),
    // endCash = cash + total raised - total net burn, exact to the cent.
    fmtMoney(round2(sim.input.cash + sim.totalRaised - sim.endCash), c),
    fmtMoney(sim.endCash, c),
  ]);
  lines.push(...alignedTable(['Month', 'Label', 'Headcount', 'Added payroll', 'Total costs', 'Net burn', 'Cash'], rows).map((l) => `  ${l}`));
  const outcome = (r: typeof sim): string =>
    r.status === 'not-started'
      ? 'not set up yet'
      : r.runwayMonths === null
        ? `cash does not run out within the ${horizon}-month horizon`
        : `cash runs out in month ${r.cashOutMonth} (${r.cashOutLabel}); runway ${r.runwayMonths.toFixed(1)} months`;
  lines.push('Summary:');
  if (n === 0) {
    lines.push(`- Saved runway plan (no hires added): ${outcome(sim)}.`);
    lines.push('- No hires: the runway is unchanged.');
  } else {
    lines.push(`- With the ${plural(n, 'hire')}: ${outcome(sim)}.`);
    lines.push(`- Without the hires (same plan): ${outcome(base)}.`);
    const d = result.summary.runwayDifferenceMonths;
    if (d === null) lines.push('- Runway difference: not comparable (only one plan has a runway inside the horizon).');
    else if (d === 0) lines.push('- Runway difference: 0.0 months (no change).');
    else lines.push(`- Runway difference: ${signedMonths(d)} months (${d < 0 ? 'shorter' : 'longer'} with the hires).`);
  }
  lines.push(
    `- Total payroll added over the ${horizon}-month horizon: ${fmtMoney(t.addedPayroll, c)}${n > 0 ? ` (${plural(n, 'hire')}; ${fmtMoney(t.monthlyAddedPayroll, c)}/month by the last month)` : ''}.`,
  );
  const late = result.resolvedHires.filter((h) => h.month > horizon).length;
  if (late > 0) lines.push(`- ${plural(late, 'hire')} start${late === 1 ? 's' : ''} after the ${horizon}-month horizon and add${late === 1 ? 's' : ''} nothing inside it.`);
  if (input.raise) {
    const m = input.raise.month ?? 1;
    lines.push(`- Includes a planned raise of ${fmtMoney(input.raise.amount, c)} in month ${m} (${monthLabel(month, m)}), in both plans.`);
  }
  if (sim.input.grossMarginPct < 100) {
    lines.push(`- Gross margin ${fmtPct(sim.input.grossMarginPct)}: total costs include cost of revenue (revenue less gross profit), not only payroll and opex.`);
  }
  // The same simulator's insights, minus the cash-out line already in the summary.
  lines.push(...sim.insights.filter((i) => !i.startsWith('Cash runs out in ')).map((i) => `- ${i}`));
  out.lines = lines;
  return out;
}
export function termsText(s: Pick<ExitSeries, 'multiple' | 'participating' | 'capMultiple' | 'seniority'>): string {
  const kind = s.participating ? (s.capMultiple === null ? 'participating' : `participating capped at ${s.capMultiple}x`) : 'non-participating';
  return `${s.multiple}x ${kind}${s.seniority ? `, seniority ${s.seniority}` : ''}`;
}

const seriesName = (s: ExitSeries): string => (s.names.length > 2 ? `${s.names[0]} and ${s.names.length - 1} others` : s.names.join(' and '));

/**
 * One line on liquidation preferences (empty without any): their total, their terms, and the exit
 * value above which every series converts, so the exit is split pro rata.
 */
function preferenceLine(r: CapTableResult, c: string): string[] {
  const w = exitWaterfall(r, 0);
  if (!(w.totalPreference > 0)) return [];
  const withPref = w.series.filter((s) => s.preference > 0);
  const distinct = [...new Set(withPref.map(termsText))];
  const terms =
    distinct.length === 1
      ? `${distinct[0]}${withPref.length > 1 && withPref.every((s) => s.seniority === withPref[0]!.seniority) ? ', pari passu' : ''}`
      : withPref.map((s) => `${seriesName(s)} ${termsText(s)}`).slice(0, 4).join('; ');
  const never = withPref.some((s) => s.participating && s.capMultiple === null);
  const breakpoints = w.series.map((s) => s.breakpoint).filter((b): b is number => b !== null);
  const tail = never
    ? 'common gets less than pro rata at any exit (uncapped participation)'
    : breakpoints.length === withPref.length && breakpoints.length > 0
      ? `below a ${fmtMoney(Math.max(...breakpoints), c)} exit common gets less than pro rata`
      : 'in a small exit common gets less than pro rata';
  return [`- Liquidation preferences ${fmtMoney(w.totalPreference, c)} (${terms}); ${tail}.`];
}

/**
 * The waterfall at one exit value, for the model (cap_table_modeler's exitValue). `dissolution: true` splits a
 * Dissolution Event (the company shuts down): each SAFE before a priced round is paid its Purchase Amount back
 * and never converts (YC post-money safe, Dissolution Event). `exitDate` (YYYY-MM-DD): before a priced round a
 * convertible note is debt repaid its principal plus interest accrued to that date; without it, principal only.
 */
export function exitLines(ws: Workspace, exitValue: number, opts: { dissolution?: boolean; exitDate?: string; asOf?: string } = {}): string[] {
  const c = ws.company.currency;
  const dissolution = opts.dissolution === true;
  // A real exit date (YYYY-MM-DD): without a priced round, note interest accrues to it. `asOf` (today) is the
  // date option vesting is measured at when there is no round close date or exit date.
  const exitDate = dayNumber(opts.exitDate) !== null ? opts.exitDate!.trim() : undefined;
  const asOf = plausibleDate(opts.asOf) ? opts.asOf!.trim() : undefined;
  try {
    // With later rounds, a sale is after the last one: every series keeps its own preference.
    const path = computeRoundPath({ ...ws.capTable, currency: c, ...(exitDate ? { exitDate } : {}), ...(asOf ? { asOf } : {}) });
    const r = path.final;
    const w = exitWaterfall(r, exitValue, { dissolution, optionCash: path.optionCash });
    const how = { common: 'common', preference: 'preference', converted: 'converts', participating: 'preference + share', options: 'options' } as const;
    // A SAFE before any priced round (no shares yet: an uncapped or discount-only SAFE has no `liquidity`):
    // in a dissolution it takes its Purchase Amount only (Cash-Out Amount).
    const preRoundSafe = new Set(r.exit.filter((x) => x.kind === 'safe' && x.shares === 0).map((x) => x.id));
    // An unconverted note before a priced round: debt, repaid its principal plus interest accrued to the exit
    // date (principal only without one).
    const preRoundNoteIds = new Set(r.exit.filter((x) => x.kind === 'note' && x.shares === 0).map((x) => x.id));
    const preRoundNotes = preRoundNoteIds.size > 0;
    const noteDebt = exitDate ? `their principal plus interest accrued to ${exitDate} as debt` : 'their principal as debt (interest is not counted without an exit date)';
    // A pre-round note is a loan, not preferred stock: its take reads "debt", not "preference".
    const takes = (p: (typeof w.payouts)[number]) =>
      dissolution && preRoundSafe.has(p.id) ? 'Purchase Amount back' : preRoundNoteIds.has(p.id) ? 'debt' : how[p.takes];
    const sorted = [...w.payouts].sort((a, b) => b.payout - a.payout);
    const shown = sorted.slice(0, 8).map((p) => `${p.name} ${fmtMoney(p.payout, c)} (${takes(p)})`);
    const rest = sorted.slice(8);
    if (rest.length) shown.push(`${rest.length} more ${fmtMoney(rest.reduce((a, p) => a + p.payout, 0), c)}`);
    const after = path.results.length > 1 ? ` after ${path.finalRoundName}` : '';
    const lines = [`${dissolution ? 'Dissolution' : 'Exit'} at ${fmtMoney(w.exitValue, c)}${after} through the liquidation waterfall: ${shown.join(', ')}.`];
    if (dissolution) {
      lines.push(
        preRoundSafe.size
          ? `- Dissolution Event: the company shuts down and distributes what is left. Each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event); convertible notes are repaid ${noteDebt}; preferred stock takes its preference, or converts if that pays more; common last.`
          : preRoundNotes
            ? `- Dissolution Event: the company shuts down and distributes what is left (creditors and debt first). Convertible notes are repaid ${noteDebt}; preferred stock takes its preference, or converts if that pays more; common last.`
            : '- Dissolution Event: the company shuts down and distributes what is left (creditors and debt first). Preferred stock takes its preference, or converts if that pays more; common last.',
      );
    } else if (preRoundNotes) {
      lines.push(`- A sale before a priced round: convertible notes are repaid ${noteDebt} ahead of every SAFE and share.`);
    }
    const waiting = w.series.filter((s) => !s.converts && s.breakpoint !== null).slice(0, 4);
    if (waiting.length) lines.push(`- ${waiting.map((s) => `${seriesName(s)} converts above ${fmtMoney(s.breakpoint!, c)}`).join('; ')}.`);
    const optionPayouts = w.payouts.filter((p) => p.takes === 'options');
    if (optionPayouts.length) {
      const outOfMoney = optionPayouts.filter((p) => !p.inTheMoney).length;
      lines.push(
        `- Vested unexercised options with a strike are paid their spread (common price less strike) when in the money and nothing when out of the money${outOfMoney ? ` (${outOfMoney} out of the money here)` : ''}; the strike is cash to the company on exercise${w.strikeCash > 0 ? ` (${fmtMoney(w.strikeCash, c)} at this exit, not part of the payouts)` : ''}. Exercised shares are common stock; unvested options are not exercisable and are not paid in an exit.`,
      );
    }
    if (r.optionsUnvested > 0 && r.vestingAsOf) {
      const unvestedGrants = r.optionGrants.filter((g) => g.unvested > 0).map((g) => `${g.holder} ${fmtNum(g.vested)} vested / ${fmtNum(g.unvested)} unvested`);
      lines.push(
        `- Option vesting as of ${r.vestingAsOf}: ${fmtNum(r.optionsVested)} vested and ${fmtNum(r.optionsUnvested)} unvested (${unvestedGrants.join('; ')}). Only the ${fmtNum(r.optionsVestedUnexercised)} vested unexercised options can be exercised or paid a spread at an exit; the unvested part is not exercisable and is not paid.`,
      );
    }
    if (dissolution) {
      // The company is winding down and distributing its cash: the exercise cash already received is part of the
      // amount left to distribute (if not spent), not extra proceeds of the exit (QA round 29). The strike withheld
      // at the wind-down is already named in the options line above.
      if (w.optionCash > 0) {
        lines.push(`- Option exercises already paid ${fmtMoney(w.optionCash, c)} to the company; in a wind-down that cash is part of the company's cash (the amount left to distribute, if not spent), not extra proceeds of the exit.`);
      }
    } else if (w.companyProceeds > 0) {
      const parts = [`${fmtMoney(w.optionCash, c)} from option exercises already paid${w.strikeCash > 0 ? `, ${fmtMoney(w.strikeCash, c)} withheld from the in-the-money options at this exit` : ''}`];
      lines.push(`- Cash the company receives from options by this exit: ${fmtMoney(w.companyProceeds, c)} (${parts.join('')}); exercise payments add to the company's cash in the Runway view.`);
    }
    if (!w.stable) {
      lines.push('- No conversion choice is stable for every series at this exit (SAFEs next to earlier preferred, before a new round); shown: each series converts if it gains, in order. Say a lawyer may split it differently.');
    }
    return lines;
  } catch (err) {
    return [`${dissolution ? 'Dissolution' : 'Exit'}: cannot be computed (${err instanceof Error ? err.message : String(err)}).`];
  }
}

/** The exit scenarios report (exit_scenarios): the structured scenarios and the model's text. */
export interface ExitScenarioReport {
  scenarios: ExitScenario[];
  lines: string[];
}

/** A compact aligned table: the first column left, the rest right; no trailing spaces. */
function alignedTable(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]) => cells.map((s, i) => (i === 0 ? s.padEnd(widths[i]!) : s.padStart(widths[i]!))).join('  ').trimEnd();
  return [line(headers), line(headers.map((_, i) => '-'.repeat(widths[i]!))), ...rows.map(line)];
}

/**
 * Exit scenarios across several sale prices (exit_scenarios): the same liquidation waterfall as exitLines at each
 * price, as an aligned table of exit prices by holder, and the multiple of invested capital where there is one
 * (preferred, SAFE, note or round money; the strike of an in-the-money option grant). `exitDate` (YYYY-MM-DD):
 * before a priced round a note accrues interest to it and option vesting is measured at it (without a round close
 * date); `asOf` (today) is the date vesting is measured at otherwise.
 */
export function exitScenarioReport(
  ws: Workspace,
  exitPrices: number[],
  opts: { exitDate?: string; asOf?: string } = {},
): ExitScenarioReport {
  const c = ws.company.currency;
  const exitDate = dayNumber(opts.exitDate) !== null ? opts.exitDate!.trim() : undefined;
  const asOf = plausibleDate(opts.asOf) ? opts.asOf!.trim() : undefined;
  try {
    const path = computeRoundPath({ ...ws.capTable, currency: c, ...(exitDate ? { exitDate } : {}), ...(asOf ? { asOf } : {}) });
    const r = path.final;
    const scenarios = exitScenarios(r, exitPrices);
    const after = path.results.length > 1 ? ` after ${path.finalRoundName}` : '';
    const lines = [`Exit scenarios at ${plural(exitPrices.length, 'sale price')}${after} through the liquidation waterfall (${c}; planning model, not legal advice):`];
    // Holder columns: up to 8 by their best proceeds; the rest are summed into "Others" (all are in the result).
    const names = scenarios[0]?.holders.map((h) => h.holder) ?? [];
    const peak = new Map<string, number>();
    for (const s of scenarios) for (const h of s.holders) peak.set(h.holder, Math.max(peak.get(h.holder) ?? 0, h.proceeds));
    let shown = names;
    let others: string[] = [];
    if (names.length > 8) {
      shown = [...names].sort((a, b) => (peak.get(b) ?? 0) - (peak.get(a) ?? 0) || names.indexOf(a) - names.indexOf(b)).slice(0, 8);
      others = names.filter((n) => !shown.includes(n));
    }
    const rows = scenarios.map((s) => {
      const byName = new Map(s.holders.map((h) => [h.holder, h.proceeds]));
      const cells = [fmtMoney(s.exitPrice, c), fmtMoney(s.total, c), ...shown.map((n) => fmtMoney(byName.get(n) ?? 0, c))];
      if (others.length) cells.push(fmtMoney(others.reduce((a, n) => a + (byName.get(n) ?? 0), 0), c));
      return cells;
    });
    lines.push(...alignedTable(['Exit', 'Total', ...shown, ...(others.length ? ['Others'] : [])], rows).map((l) => `  ${l}`));
    const withMultiple = shown.filter((n) => scenarios.some((s) => s.holders.find((h) => h.holder === n)?.multiple !== undefined));
    if (withMultiple.length) {
      lines.push('Multiple of invested capital (proceeds / money invested; for options, proceeds / exercise cost):');
      const mrows = scenarios.map((s) => [
        fmtMoney(s.exitPrice, c),
        ...withMultiple.map((n) => {
          const m = s.holders.find((h) => h.holder === n)?.multiple;
          return m === undefined ? '–' : fmtMultiple(m);
        }),
      ]);
      lines.push(...alignedTable(['Exit', ...withMultiple], mrows).map((l) => `  ${l}`));
    }
    const withStrike = scenarios.filter((s) => s.strikeCash > 0);
    if (withStrike.length) {
      lines.push(
        `- Option strikes: the company receives ${withStrike.map((s) => `${fmtMoney(s.strikeCash, c)} at ${fmtMoney(s.exitPrice, c)}`).join(', ')} from the in-the-money options; holders receive the exit price less that strike cash (Total above).`,
      );
    }
    const unstable = scenarios.filter((s) => !s.stable).map((s) => fmtMoney(s.exitPrice, c));
    if (unstable.length) {
      lines.push(`- No conversion choice is stable at ${unstable.join(', ')} (SAFEs next to earlier preferred, before a new round); shown: each series converts if it gains, in order. Say a lawyer may split it differently.`);
    }
    if (r.exit.some((x) => x.kind === 'note' && x.shares === 0)) {
      lines.push(`- Convertible notes are repaid their principal${exitDate ? ` plus interest accrued to ${exitDate}` : ' as debt (interest is not counted without an exit date)'} ahead of every SAFE and share.`);
    }
    if (r.optionsUnvested > 0 && r.vestingAsOf) {
      const unvestedGrants = r.optionGrants.filter((g) => g.unvested > 0).map((g) => `${g.holder} ${fmtNum(g.vested)} vested / ${fmtNum(g.unvested)} unvested`);
      lines.push(
        `- Option vesting as of ${r.vestingAsOf}: ${fmtNum(r.optionsVested)} vested and ${fmtNum(r.optionsUnvested)} unvested (${unvestedGrants.join('; ')}). Only the ${fmtNum(r.optionsVestedUnexercised)} vested unexercised options can be exercised or paid a spread at an exit; the unvested part is not exercisable and is not paid.`,
      );
    }
    return { scenarios, lines };
  } catch (err) {
    return { scenarios: [], lines: [`Exit scenarios: cannot be computed (${err instanceof Error ? err.message : String(err)}).`] };
  }
}

/** The investor returns report (investor_returns): the structured returns and the model's text. */
export interface InvestorReturnsReport {
  exitPrices: number[];
  investors: InvestorReturn[];
  common: CommonReturn;
  lines: string[];
}

/**
 * What each investor makes at several sale prices (investor_returns): money invested, proceeds and the multiple of
 * invested capital (proceeds / invested, rounded to 2 decimals) at each price, and the best and worst multiple
 * across the range, from `investorReturns` (the exit waterfall; no separate math). Investors are anyone who put
 * money in (preferred stock, SAFEs, convertible notes' principal, the priced round and pro-rata buyers); common
 * stock, founders, options and zero-invested rows are summed in the "Founders and common" row with no invested
 * amount. `exitDate` (YYYY-MM-DD): before a priced round a note accrues interest to it and option vesting is
 * measured at it (without a round close date); `asOf` (today) is the date vesting is measured at otherwise.
 */
export function investorReturnsReport(
  ws: Workspace,
  exitPrices: number[],
  opts: { exitDate?: string; asOf?: string } = {},
): InvestorReturnsReport {
  const c = ws.company.currency;
  const exitDate = dayNumber(opts.exitDate) !== null ? opts.exitDate!.trim() : undefined;
  const asOf = plausibleDate(opts.asOf) ? opts.asOf!.trim() : undefined;
  try {
    const path = computeRoundPath({ ...ws.capTable, currency: c, ...(exitDate ? { exitDate } : {}), ...(asOf ? { asOf } : {}) });
    const r = path.final;
    const returns = investorReturns(r, exitPrices);
    const after = path.results.length > 1 ? ` after ${path.finalRoundName}` : '';
    const lines = [
      `Investor returns at ${plural(returns.exitPrices.length, 'sale price')}${after} through the liquidation waterfall (${c}; planning model, not legal advice):`,
    ];
    const headers = ['Investor', 'Invested', ...returns.exitPrices.map((p) => fmtMoney(p, c))];
    const rows = returns.investors.map((inv) => [
      inv.holder,
      fmtMoney(inv.invested, c),
      ...inv.proceeds.map((p, i) => `${fmtMoney(p, c)} (${fmtMultiple(inv.multiples[i]!)})`),
    ]);
    rows.push([returns.common.label, '–', ...returns.common.proceeds.map((p) => fmtMoney(p, c))]);
    lines.push(...alignedTable(headers, rows).map((l) => `  ${l}`));
    lines.push('- Multiples are proceeds / invested, rounded to 2 decimals; invested is the money put in (a note\'s principal, not its interest).');
    if (returns.common.holders.length) {
      const shown = returns.common.holders.slice(0, 12).join(', ');
      const more = returns.common.holders.length > 12 ? ` and ${returns.common.holders.length - 12} more` : '';
      lines.push(
        `- ${returns.common.label} (${shown}${more}): no invested amount and no multiple; common stock, founders, advisors, employees, option grants and any investor row with 0 invested are summed in this row.`,
      );
    } else {
      lines.push(`- ${returns.common.label}: no common stock or option holders.`);
    }
    if (r.exit.some((x) => x.kind === 'note')) {
      lines.push(`- Convertible notes' invested is their principal; proceeds include interest accrued${exitDate ? ` to ${exitDate}` : ' only when an exit date is given'}.`);
    }
    const unstable = exitScenarios(r, exitPrices).filter((s) => !s.stable).map((s) => fmtMoney(s.exitPrice, c));
    if (unstable.length) {
      lines.push(`- No conversion choice is stable at ${unstable.join(', ')} (SAFEs next to earlier preferred, before a new round); shown: each series converts if it gains, in order. Say a lawyer may split it differently.`);
    }
    if (!returns.investors.length) {
      lines.push('Summary: no investor money in the cap table; founders and common take the whole exit.');
    } else {
      // One line: the highest multiple any investor reaches and the lowest, with who and at which price(s).
      const at = (who: InvestorReturn[], key: 'bestAt' | 'worstAt'): string => {
        const prices = [...new Set(who.map((i) => i[key]))].map((p) => fmtMoney(p, c)).join(', ');
        return who.length <= 2 ? `${who.map((i) => i.holder).join(' and ')} at ${prices}` : `${who.length} investors at ${prices}`;
      };
      const bestM = Math.max(...returns.investors.map((i) => i.bestMultiple));
      const worstM = Math.min(...returns.investors.map((i) => i.worstMultiple));
      const best = returns.investors.filter((i) => i.bestMultiple === bestM);
      const worst = returns.investors.filter((i) => i.worstMultiple === worstM);
      lines.push(`Summary: best ${fmtMultiple(bestM)} (${at(best, 'bestAt')}); worst ${fmtMultiple(worstM)} (${at(worst, 'worstAt')}).`);
    }
    return { exitPrices: returns.exitPrices, investors: returns.investors, common: returns.common, lines };
  } catch (err) {
    return {
      exitPrices: [],
      investors: [],
      common: { label: COMMON_LABEL, holders: [], proceeds: [] },
      lines: [`Investor returns: cannot be computed (${err instanceof Error ? err.message : String(err)}).`],
    };
  }
}

/** The round scenarios report (round_scenarios): the structured scenarios and the model's text. */
export interface RoundScenarioReport {
  scenarios: RoundScenario[];
  lines: string[];
}

const POOL_LABEL = 'Option pool (unissued)';

/**
 * What raising the same new money does to ownership at several pre-money valuations (round_scenarios): the same
 * priced-round model as cap_table_modeler at each valuation (SAFEs and notes convert in the round, the pool is
 * topped up if `poolPct` is given). Text: an aligned table of valuations by key holder, the new investor and the
 * unissued pool (ownership after the round), the ownership before the round, and the new investor's percent at each
 * valuation. `poolPct` is 0 to 30 percent of post-money fully diluted; `investor` names the new money.
 */
export function roundScenarioReport(ws: Workspace, opts: RoundScenarioOptions): RoundScenarioReport {
  const c = ws.company.currency;
  try {
    const scenarios = roundScenarios({ ...ws.capTable, currency: c }, opts);
    const n = scenarios.length;
    const first = scenarios[0]!.holders;
    // The last holder is the new investor; the pool is always present.
    const newIdx = first.length - 1;
    const poolIdx = first.reduce((best, h, i) => (h.holder === POOL_LABEL ? i : best), -1);
    const keyIdx = first.map((_, i) => i).filter((i) => i !== newIdx && i !== poolIdx);
    const peak = (i: number): number => Math.max(...scenarios.map((s) => s.holders[i]?.after ?? 0));
    let shown = keyIdx;
    let others: number[] = [];
    if (keyIdx.length > 8) {
      shown = [...keyIdx].sort((a, b) => peak(b) - peak(a) || a - b).slice(0, 8);
      others = keyIdx.filter((i) => !shown.includes(i));
    }
    const lines = [`Round scenarios: raising ${fmtMoney(opts.raise, c)} at ${plural(n, 'pre-money valuation')} (${c}; planning model, not legal advice):`];
    const headers = [
      'Pre-money',
      'Post-money',
      'Price/share',
      'New shares',
      ...shown.map((i) => first[i]!.holder),
      ...(others.length ? ['Others'] : []),
      first[newIdx]!.holder,
      POOL_LABEL,
    ];
    const rows = scenarios.map((s) => [
      fmtMoney(s.preMoney, c),
      fmtMoney(s.postMoney, c),
      fmtSharePrice(s.pricePerShare, c),
      fmtNum(s.newShares),
      ...shown.map((i) => fmtPct(s.holders[i]!.after)),
      ...(others.length ? [fmtPct(others.reduce((a, i) => a + (s.holders[i]?.after ?? 0), 0))] : []),
      fmtPct(s.holders[newIdx]!.after),
      fmtPct(s.holders[poolIdx]?.after ?? 0),
    ]);
    lines.push(...alignedTable(headers, rows).map((l) => `  ${l}`));
    const beforeBits = [...shown.map((i) => first[i]!), ...(others.length ? [{ holder: 'Others', before: others.reduce((a, i) => a + first[i]!.before, 0), after: 0 }] : []), first[poolIdx]!]
      .filter((h) => fmtPct(h.before) !== '0%')
      .map((h) => `${h.holder} ${fmtPct(h.before)}`);
    if (beforeBits.length) lines.push(`- Before the round: ${beforeBits.join(', ')}.`);
    const who = first[newIdx]!.holder;
    const invBits = scenarios.map((s) => `${fmtPct(s.holders[newIdx]!.after)} at ${fmtMoney(s.preMoney, c)} pre (${fmtMoney(s.postMoney, c)} post)`);
    lines.push(`- ${who === 'New investor' ? 'New investor' : `New investor (${who})`}: ${invBits.join(', ')}.`);
    if (opts.poolPct !== undefined) {
      lines.push(
        opts.poolPct > 0
          ? `- Option pool target: ${fmtPct(opts.poolPct)} of post-money fully diluted; the new pool shares are issued pre-money, so existing holders bear the dilution and the new investor's ownership is unchanged.`
          : '- Option pool target: 0% of post-money fully diluted (no pool top-up).',
      );
    }
    if (ws.capTable.round) {
      lines.push(`- A saved priced round (${ws.capTable.round.name || 'Priced round'}) is replaced by each scenario: ownership before the round is the cap table before any priced round.`);
    }
    if ((ws.capTable.laterRounds ?? []).length) lines.push('- Later rounds are left out: each scenario is the next priced round on the cap table.');
    return { scenarios, lines };
  } catch (err) {
    return { scenarios: [], lines: [`Round scenarios: cannot be computed (${err instanceof Error ? err.message : String(err)}).`] };
  }
}

/** The multi-round forecast report (round_forecast): the structured rounds and the model's text. */
export interface RoundForecastReport {
  rounds: RoundForecastRound[];
  lines: string[];
}

/**
 * Where ownership goes across 1 to 5 future priced rounds (round_forecast): the same priced-round model as
 * cap_table_modeler applied in order (SAFEs and notes convert in the first round, each round priced on the shares
 * the round before it leaves, the pool topped up if `poolPct` is given). Text: a table of each round's terms, a
 * table of every holder by round (today and after each round) and the founders' total dilution from today to the
 * last round. Errors become one line.
 */
export function roundForecastReport(ws: Workspace, opts: RoundForecastOptions): RoundForecastReport {
  const c = ws.company.currency;
  try {
    const forecast = roundForecast({ ...ws.capTable, currency: c }, opts);
    const n = forecast.rounds.length;
    const lines = [`Round forecast: ${plural(n, 'future round')} on the saved cap table (${c}; planning model, not legal advice):`];
    const termRows = forecast.rounds.map((r, i) => [
      `Round ${i + 1}`,
      fmtMoney(r.preMoney, c),
      fmtMoney(r.raise, c),
      fmtMoney(r.postMoney, c),
      fmtSharePrice(r.pricePerShare, c),
      fmtNum(r.newShares),
    ]);
    lines.push(...alignedTable(['Round', 'Pre-money', 'Raise', 'Post-money', 'Price/share', 'New shares'], termRows).map((l) => `  ${l}`));
    // Every holder that appears in any round, in first-appearance order; ownership is summed by name.
    const names: string[] = [];
    for (const r of forecast.rounds) for (const h of r.holders) if (!names.includes(h.holder)) names.push(h.holder);
    const sum = (r: RoundForecastRound, key: 'before' | 'after'): Map<string, number> => {
      const m = new Map<string, number>();
      for (const h of r.holders) m.set(h.holder, (m.get(h.holder) ?? 0) + h[key]);
      return m;
    };
    const first = forecast.rounds[0]!;
    const firstBefore = sum(first, 'before');
    const firstNames = new Set(first.holders.map((h) => h.holder));
    const afterMaps = forecast.rounds.map((r) => sum(r, 'after'));
    const headers = ['Holder', 'Today', ...forecast.rounds.map((_, i) => `Round ${i + 1}`)];
    const ownerRows = names.map((name) => [
      name,
      firstNames.has(name) ? fmtPct(firstBefore.get(name) ?? 0) : '—',
      ...forecast.rounds.map((_, i) => (afterMaps[i]!.has(name) ? fmtPct(afterMaps[i]!.get(name)!) : '—')),
    ]);
    lines.push('Ownership after each round (% fully diluted):');
    lines.push(...alignedTable(headers, ownerRows).map((l) => `  ${l}`));
    const lastLabel = `Round ${n}`;
    if (forecast.founderPctBefore > 0) {
      const pts = forecast.founderDilutionPoints;
      const dir = pts >= 0 ? `down ${pts.toFixed(1)} points` : `up ${Math.abs(pts).toFixed(1)} points`;
      const rel = forecast.founderDilutionPct;
      const relBit = rel > 0 ? `, ${fmtPct(rel)} of their stake diluted` : rel < 0 ? `, ${fmtPct(Math.abs(rel))} more than today` : '';
      lines.push(`- Founders: ${fmtPct(forecast.founderPctBefore)} today → ${fmtPct(forecast.founderPctAfter)} after ${lastLabel} (${dir}${relBit}).`);
    } else {
      lines.push('- Founders: no holder is marked as a founder, so founder dilution is not tracked.');
    }
    const poolRounds = opts.rounds.map((r, i) => (r.poolPct !== undefined ? { label: `Round ${i + 1}`, pct: r.poolPct } : null)).filter((x): x is { label: string; pct: number } => x !== null);
    if (poolRounds.length) {
      if (poolRounds.every((p) => p.pct === 0)) {
        lines.push('- Option pool target: 0% of post-money fully diluted (no pool top-up).');
      } else {
        lines.push(
          `- Option pool targets: ${poolRounds.map((p) => `${p.label} ${fmtPct(p.pct)}`).join(', ')} of post-money fully diluted; the new pool shares are issued pre-money, so existing holders bear the dilution and that round's new investor is unchanged.`,
        );
      }
    }
    if (ws.capTable.round) {
      lines.push(`- A saved priced round (${ws.capTable.round.name || 'Priced round'}) is replaced by the forecast: ownership today is the cap table before any priced round.`);
    }
    if ((ws.capTable.laterRounds ?? []).length) lines.push('- Saved later rounds are replaced by the forecast rounds.');
    for (const w of forecast.warnings) lines.push(`- ${w}`);
    return { rounds: forecast.rounds, lines };
  } catch (err) {
    return { rounds: [], lines: [`Round forecast: cannot be computed (${err instanceof Error ? err.message : String(err)}).`] };
  }
}

/** The vesting schedule report (vesting_schedule): the structured schedules and the model's text. */
export interface VestingScheduleReport {
  asOf: string;
  grants: VestingScheduleGrant[];
  lines: string[];
}

/** Most schedule rows shown in the text per grant; a longer schedule is shown at its milestones. */
const MAX_SCHEDULE_TEXT_ROWS = 60;

/**
 * The vesting schedule of the option grants (vesting_schedule): the same monthly vesting as cap_table_modeler
 * (`vestedShares` in core, no math of its own), measured at `asOf` (default today), for every grant or the one
 * matching `grant` (a holder name or id, or a grant id). Text: a small table per grant (date, vested, unvested,
 * exercised, % vested) and the vested, unvested and exercised shares at `asOf`; a grant without vesting dates is
 * reported as not time-based. A long schedule (over 60 monthly dates) is tabled at its milestones (the cliff, each
 * 12 months and the last date); structuredContent.grants carries every month. Errors become one line.
 */
export function vestingScheduleReport(ws: Workspace, opts: VestingScheduleOptions = {}): VestingScheduleReport {
  const c = ws.company.currency;
  const asOf = typeof opts.asOf === 'string' && opts.asOf.trim() ? opts.asOf.trim() : isoDate();
  try {
    const result = vestingSchedule(ws.capTable, { ...opts, asOf });
    const anyGrants = (Array.isArray(ws.capTable.optionGrants) ? ws.capTable.optionGrants : []).some((g) => g && typeof g.shares === 'number' && g.shares > 0);
    if (result.grants.length === 0) {
      if (anyGrants && opts.grant !== undefined && opts.grant !== null) {
        return {
          asOf: result.asOf,
          grants: [],
          lines: [`Vesting schedule: no option grant matches ${JSON.stringify(opts.grant.trim())} (use a holder name or id, or a grant id from the cap table).`],
        };
      }
      return { asOf: result.asOf, grants: [], lines: ['Vesting schedule: no option grants on the saved cap table.'] };
    }
    const lines = [`Vesting schedule as of ${result.asOf} (${c}; planning model, not legal advice):`];
    for (const g of result.grants) {
      lines.push('');
      lines.push(`${g.holder} — grant ${g.id}:`);
      const strike = g.strikePrice > 0 ? fmtSharePrice(g.strikePrice, c) : `${c} 0`;
      if (g.totalMonths === null || g.grantDate === null) {
        lines.push(`  Not time-based (no vesting schedule): ${fmtNum(g.shares)} options at ${strike} a share; ${fmtNum(g.exercised)} exercised.`);
        lines.push(`  All ${fmtNum(g.shares)} are vested as of ${result.asOf} (0 unvested).`);
        continue;
      }
      const cliff = g.cliffMonths ?? 0;
      lines.push(
        `  Granted ${g.grantDate}; ${g.totalMonths}-month monthly vesting${cliff > 0 ? ` with a ${cliff}-month cliff` : ''}; ${fmtNum(g.shares)} options at ${strike} a share; ${fmtNum(g.exercised)} exercised.`,
      );
      const pct = g.shares > 0 ? (g.vestedAtAsOf / g.shares) * 100 : 0;
      let note = '';
      if (g.vestedAtAsOf === 0) {
        if (dayNumber(result.asOf)! < dayNumber(g.grantDate)!) note = ` — the as-of date is before the grant date (${g.grantDate})`;
        else if (cliff > 0) note = ` — before the ${cliff}-month cliff (${addMonths(g.grantDate, cliff)})`;
      }
      lines.push(`  Vested at ${result.asOf}: ${fmtNum(g.vestedAtAsOf)} of ${fmtNum(g.shares)} (${fmtPct(pct)}); unvested ${fmtNum(g.unvestedAtAsOf)}; exercised ${fmtNum(g.exercised)}${note}.`);
      if (g.exercised > g.vestedAtAsOf) lines.push(`  Note: ${fmtNum(g.exercised)} exercised is more than the ${fmtNum(g.vestedAtAsOf)} vested on ${result.asOf}.`);
      let shown = g.schedule;
      if (g.schedule.length > MAX_SCHEDULE_TEXT_ROWS) {
        const start = Math.max(1, cliff);
        shown = g.schedule.filter((_, i) => i === 0 || i === g.schedule.length - 1 || (start + i) % 12 === 0);
        lines.push(`  Showing the cliff, each 12 months and the last vesting date (${shown.length} of ${g.schedule.length} dates); structuredContent has every month.`);
      }
      const rows = shown.map((e) => [
        e.date,
        fmtNum(e.vested),
        fmtNum(g.shares - e.vested),
        fmtNum(g.exercised),
        fmtPct(g.shares > 0 ? (e.vested / g.shares) * 100 : 0),
      ]);
      lines.push(...alignedTable(['Date', 'Vested', 'Unvested', 'Exercised', '% vested'], rows).map((l) => `  ${l}`));
    }
    return { asOf: result.asOf, grants: result.grants, lines };
  } catch (err) {
    return { asOf, grants: [], lines: [`Vesting schedule: cannot be computed (${err instanceof Error ? err.message : String(err)}).`] };
  }
}

/** The cap table what-if diff report (cap_table_diff): the structured diff and the model's text. */
export interface CapTableDiffReport extends CapTableDiff {
  lines: string[];
}

const EMPTY_DIFF: CapTableDiff = {
  before: { fullyDilutedShares: 0, roundName: null, holders: [] },
  after: { fullyDilutedShares: 0, roundName: null, holders: [] },
  holders: [],
  added: [],
  removed: [],
  totals: { fullyDilutedBefore: 0, fullyDilutedAfter: 0, newSharesIssued: 0 },
};

/** A share count with an explicit plus when it rose ("+673,475", "-100,000", "0"). */
const signedShares = (n: number): string => {
  const r = Math.round(n) || 0;
  return r > 0 ? `+${r.toLocaleString('en-US')}` : r.toLocaleString('en-US');
};
/** A percentage-point change to one decimal ("+0.4 pts", "-1.4 pts", "0 pts"). */
const signedPoints = (n: number): string => {
  const r = Math.round(n * 10) / 10 || 0;
  if (r === 0) return '0 pts';
  return `${r > 0 ? '+' : ''}${r.toFixed(1)} pts`;
};

/**
 * The saved cap table against a what-if (cap_table_diff): both sides come from `capTableDiff` (the same
 * `computeCapTable` model, no separate math). Text: a compact table of the holders whose shares or ownership
 * changed (before, after and the change), a line for the added and removed holders and the totals line
 * (fully diluted shares before and after, new shares issued). Errors become one line.
 */
export function capTableDiffReport(ws: Workspace, whatIf: CapTableDiffRequest, opts: { asOf?: string } = {}): CapTableDiffReport {
  const c = ws.company.currency;
  const asOf = opts.asOf ?? isoDate();
  try {
    const diff = capTableDiff({ ...ws.capTable, currency: c }, { ...whatIf, asOf });
    const lines = [`Cap table what-if diff: saved cap table vs what-if (${c}; planning model, not legal advice):`];
    const savedRound = ws.capTable.round ? ws.capTable.round.name || 'Priced round' : null;
    if (savedRound && whatIf.round && typeof whatIf.round === 'object') {
      const whatRound = whatIf.round.name || 'Priced round';
      const which = whatRound === savedRound ? `The what-if round replaces the saved round (${savedRound})` : `The what-if round (${whatRound}) replaces the saved round (${savedRound})`;
      lines.push(`- ${which}, as in cap_table_modeler: the after column is that round on the cap table before any priced round, not a later round after ${savedRound}.`);
    }
    const changed = diff.holders.filter((h) => h.deltaShares !== 0 || h.deltaPct !== 0);
    if (changed.length) {
      const rows = changed.map((h) => [
        h.holder,
        fmtNum(h.beforeShares),
        fmtNum(h.afterShares),
        signedShares(h.deltaShares),
        fmtPct(h.beforePct),
        fmtPct(h.afterPct),
        signedPoints(h.deltaPct),
      ]);
      lines.push(...alignedTable(['Holder', 'Shares before', 'Shares after', 'Δ shares', '% before', '% after', 'Δ %'], rows).map((l) => `  ${l}`));
    } else if (diff.added.length === 0 && diff.removed.length === 0) {
      lines.push('No holder\'s ownership changes: the what-if gives the same cap table as the saved one.');
    } else {
      lines.push('No holder present in both the saved and the what-if cap tables changes shares or ownership.');
    }
    const listed = (xs: CapTableDiffChange[]): string => xs.map((x) => `${x.holder} ${fmtNum(x.shares)} shares (${fmtPct(x.pct)})`).join('; ');
    if (diff.added.length) lines.push(`- Added: ${listed(diff.added)}.`);
    if (diff.removed.length) lines.push(`- Removed: ${listed(diff.removed)}.`);
    lines.push(
      `- Totals: fully diluted shares ${fmtNum(diff.totals.fullyDilutedBefore)} before → ${fmtNum(diff.totals.fullyDilutedAfter)} after; new shares issued ${signedShares(diff.totals.newSharesIssued)}.`,
    );
    return { ...diff, lines };
  } catch (err) {
    return { ...EMPTY_DIFF, lines: [`Cap table diff: cannot be computed (${err instanceof Error ? err.message : String(err)}).`] };
  }
}

/**
 * The draft term sheet for the next priced round (term_sheet_draft): the Markdown document and the computed numbers,
 * built by `buildTermSheetDraft` in core from the saved cap table and the same priced-round model as
 * `cap_table_modeler` (no separate math). Throws a clear Error when the round cannot be priced.
 */
export function termSheetDraftReport(ws: Workspace, input: TermSheetRoundInput, opts: { asOf?: string } = {}): TermSheetDraft {
  return buildTermSheetDraft({ company: ws.company, capTable: ws.capTable }, input, opts);
}

/** The cap table audit report (cap_table_audit): the findings and counts, plus the text for the model. */
export interface CapTableAuditReport extends CapTableAudit {
  lines: string[];
}

/** The one-line summary of an audit: "2 errors, 1 warning, 3 info — fix the errors before sharing". */
export function auditSummaryLine(counts: AuditCounts): string {
  const head = `${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}, ${counts.info} info`;
  if (counts.error > 0) return `${head} — fix the ${counts.error === 1 ? 'error' : 'errors'} before sharing`;
  if (counts.warning > 0) return `${head} — review the ${counts.warning === 1 ? 'warning' : 'warnings'} before sharing`;
  return `${head} — no errors or warnings`;
}

const AUDIT_GROUPS: ReadonlyArray<[AuditFinding['severity'], string]> = [
  ['error', 'Errors'],
  ['warning', 'Warnings'],
  ['info', 'Info'],
];

/**
 * The health check of the saved cap table (cap_table_audit): findings grouped by severity (errors, warnings,
 * info), each `[code] message`, and a one-line summary; "No problems found" when clean, and a clear message on
 * an empty cap table. Every finding comes from `auditCapTable` in core (the model's own numbers; no separate
 * math). An audit that cannot run (an invalid asOf) becomes one error finding and line.
 */
export function capTableAuditReport(ws: Workspace, opts: CapTableAuditOptions = {}): CapTableAuditReport {
  const c = ws.company.currency || 'USD';
  let audit: CapTableAudit;
  try {
    audit = auditCapTable({ company: ws.company, capTable: ws.capTable }, opts);
  } catch (err) {
    const message = `Cap table audit: cannot be run (${err instanceof Error ? err.message : String(err)}).`;
    return {
      ok: false,
      counts: { error: 1, warning: 0, info: 0 },
      findings: [{ severity: 'error', code: 'audit_error', message }],
      empty: false,
      lines: [message],
    };
  }
  const lines: string[] = [`Cap table audit (${c}; planning model, not legal advice):`];
  if (audit.empty) {
    lines.push(
      '',
      'The cap table is empty: no holders, SAFEs, notes, option grants, option pool or priced round to audit. Add the cap table in cap_table_modeler first.',
    );
    return { ...audit, lines };
  }
  if (audit.findings.length === 0) {
    lines.push('', 'No problems found');
    return { ...audit, lines };
  }
  for (const [severity, label] of AUDIT_GROUPS) {
    const group = audit.findings.filter((f) => f.severity === severity);
    if (group.length === 0) continue;
    lines.push('', `${label} (${group.length}):`);
    for (const f of group) lines.push(`  - [${f.code}] ${f.message}`);
  }
  lines.push('', auditSummaryLine(audit.counts));
  return { ...audit, lines };
}

/** The SAFE / note scenarios report (safe_scenarios): the instrument, the scenarios at each valuation and the notes. */
export interface SafeScenariosReport {
  instrument: SafeScenarioInstrument | null;
  scenarios: SafeScenario[];
  notes: string[];
  lines: string[];
}

/**
 * What one SAFE or convertible note converts to at several next-round pre-money valuations (safe_scenarios): the
 * same priced-round model as cap_table_modeler on the saved cap table (`safeScenarios` in core; no separate math).
 * Text: a heading naming the instrument, an aligned table (pre-money, price per share, conversion price, converted
 * shares, ownership after the round, binding term) and the model's notes. On an empty cap table or one with no SAFE
 * or note, a clear message instead of a table. Bad inputs throw a clear Error.
 */
export function safeScenariosReport(ws: Workspace, opts: SafeScenariosOptions = {}): SafeScenariosReport {
  const c = ws.company.currency || 'USD';
  const res = safeScenarios({ ...ws.capTable, currency: c }, { ...opts, currency: c });
  if (!res.instrument) {
    return { instrument: null, scenarios: [], notes: res.notes, lines: [res.notes[0] ?? 'No SAFE or convertible note to model.'] };
  }
  const ins = res.instrument;
  const kindWord = ins.type === 'note' ? 'convertible note' : ins.type === 'safe pre-money' ? 'pre-money SAFE' : 'post-money SAFE';
  const rateBit = ins.kind === 'note' && ins.interestRatePct ? ` at ${fmtPct(ins.interestRatePct)} interest` : '';
  const capBit = ins.cap !== null ? ` at a cap of ${fmtMoney(ins.cap, c)}` : '';
  const discBit = ins.discountPct !== null ? `, ${fmtPct(ins.discountPct)} discount` : '';
  const lines: string[] = [
    `SAFE scenarios: ${ins.investor} — ${kindWord}, ${fmtMoney(ins.amount, c)}${rateBit}${capBit}${discBit} (${c}; planning model, not legal advice):`,
  ];
  const headers = ['Pre-money', 'Price/share', 'Conversion price', 'Shares', 'Ownership', 'Binding'];
  const rows = res.scenarios.map((s) => [
    fmtMoney(s.preMoney, c),
    fmtSharePrice(s.pricePerShare, c),
    fmtSharePrice(s.conversionPrice, c),
    fmtNum(s.shares),
    fmtPct(s.ownershipPct),
    s.binding,
  ]);
  lines.push(...alignedTable(headers, rows).map((l) => `  ${l}`));
  if (res.notes.length) {
    lines.push('');
    for (const n of res.notes) lines.push(`- ${n}`);
  }
  return { instrument: res.instrument, scenarios: res.scenarios, notes: res.notes, lines };
}

/** The cofounder equity split report (cofounder_split): the split, factor weights, vesting, monthly schedule and warnings. */
export interface CofounderSplitReport extends CofounderSplitResult {
  lines: string[];
  /** The same split as a Markdown document (`cofounderSplitMarkdown`), for the view's Copy Markdown and Download .md. */
  markdown: string;
}

/**
 * Founder equity split among cofounders from weighted factor scores and a vesting schedule (cofounder_split):
 * `cofounderSplit` in core does the math (no separate model here). Text: a split table (title, each factor's
 * score, weighted points, share; the total adds up to 100.00%), the factor weights, a note on the largest
 * remainder rounding, the vesting terms (cliff date, fully vested date), the monthly schedule (cumulative %
 * of the company vested) and the warnings. Bad inputs throw a clear Error.
 */
export function cofounderSplitReport(input: CofounderSplitInput, opts: CofounderSplitOptions = {}): CofounderSplitReport {
  const res = cofounderSplit(input, opts);
  const factors = res.factorWeights.map((f) => f.factor);
  const lines: string[] = ['Cofounder equity split (planning model, not legal or tax advice):', ''];
  const num = (n: number): string => (Number.isInteger(n) ? fmtNum(n) : String(Number(n.toFixed(4))));
  const headers = ['Cofounder', 'Title', ...factors.map((f) => FACTOR_LABELS[f]), 'Points', 'Share'];
  const rows = res.cofounders.map((c) => [
    c.name,
    c.title ?? '–',
    ...factors.map((f) => num(c.scores[f])),
    num(c.points),
    `${c.percentage.toFixed(2)}%`,
  ]);
  rows.push(['Total', '', ...factors.map(() => ''), num(res.totalPoints), '100.00%']);
  lines.push(...alignedTable(headers, rows).map((l) => `  ${l}`));
  lines.push('');
  lines.push(
    // A factor whose relative weight is positive but rounds to 0.00% reads "<0.01%", not "0%" (fmtFactorWeightPct).
    `Factor weights: ${res.factorWeights.map((f) => `${f.factor} ${fmtFactorWeightPct(f)}`).join(', ')} (relative; points = weight x score, scores 0 to 10; a missing score counts as 0).`,
  );
  lines.push('Rounding: shares are rounded to 0.01% by largest remainder (ties go to the earlier cofounder), so they add up to exactly 100.00%.');
  lines.push('');
  const v = res.vesting;
  if (v.cliffMonths > 0) {
    lines.push(
      `Vesting: ${v.totalMonths} months in total with a ${v.cliffMonths}-month cliff, starting ${v.startDate}; cliff date ${v.cliffDate}; fully vested ${v.fullyVestedDate}. Nothing vests before the cliff; at the cliff ${v.cliffMonths}/${v.totalMonths} of each grant vests, then 1/${v.totalMonths} each month.`,
    );
  } else {
    lines.push(
      `Vesting: ${v.totalMonths} months in total with no cliff, starting ${v.startDate}; first vest ${v.firstVestDate}; fully vested ${v.fullyVestedDate}. 1/${v.totalMonths} of each grant vests each month.`,
    );
  }
  lines.push('');
  lines.push('Monthly vesting schedule (cumulative % of the company vested):');
  const schedHeaders = ['Month', 'Date', ...res.cofounders.map((c) => c.name), 'Total'];
  const schedRows = res.schedule.map((m) => [String(m.month), m.date, ...m.cofounders.map((c) => fmtPct(c.vestedPct, 4)), fmtPct(m.totalVestedPct, 4)]);
  lines.push(...alignedTable(schedHeaders, schedRows).map((l) => `  ${l}`));
  if (res.warnings.length) {
    lines.push('', 'Warnings:');
    for (const w of res.warnings) lines.push(`- ${w}`);
  }
  return { ...res, lines, markdown: cofounderSplitMarkdown(res) };
}

/** The equity grant plan report (equity_grant_planner): the plan, pool and cap table effect, plus the model's text. */
export interface EquityGrantPlanReport extends EquityGrantPlan {
  lines: string[];
}

/** How one planned grant's vesting reads in the grants table: its month-by-month schedule stays in structuredContent. */
function grantVestingText(g: PlannedGrantOutcome): string {
  if (g.totalMonths === null || g.grantDate === null) return 'No vesting';
  if (g.cliffMonths !== null && g.cliffMonths > 0) return `${g.totalMonths} mo, cliff ${g.cliffMonths} (${g.cliffDate}); granted ${g.grantDate}`;
  return `${g.totalMonths} mo, no cliff; granted ${g.grantDate}`;
}

/**
 * The equity grant plan for planned hires (equity_grant_planner): `planOptionGrants` in core does the math (the
 * same `computeCapTable` / `capTableDiff` model as cap_table_modeler and `vestingSchedule` as vesting_schedule,
 * no separate math here). Text: a grants table (holder, shares, % of fully diluted before and after the plan,
 * strike, vesting, vested and unvested at asOf; a total row), the option pool before and after, the cap table
 * effect (each changed holder, added rows and the fully diluted totals) and the warnings. Bad inputs throw a
 * clear Error.
 */
export function equityGrantPlanReport(ws: Workspace, input: EquityGrantPlanInput, opts: EquityGrantPlanOptions = {}): EquityGrantPlanReport {
  const c = ws.company.currency;
  const res = planOptionGrants({ ...ws.capTable, currency: c }, input, opts);
  const lines: string[] = [];
  lines.push(`Equity grant plan: ${plural(res.grants.length, 'planned grant')} (${c}; planning model, not legal or tax advice):`);
  const roundNote = res.before.roundName ? ` after ${res.before.roundName}` : '';
  lines.push(`Saved cap table${roundNote}: ${fmtNum(res.before.fullyDilutedShares)} fully diluted shares before the plan; vesting measured at ${res.asOf}.`);
  lines.push('');

  const grantRows = res.grants.map((g) => [
    g.holder,
    fmtNum(g.shares),
    fmtPct(g.pctOfFullyDiluted, 4),
    fmtPct(g.pctAfter, 4),
    g.strikePrice > 0 ? fmtSharePrice(g.strikePrice, c) : `${c} 0`,
    grantVestingText(g),
    fmtNum(g.vestedAtAsOf),
    fmtNum(g.unvestedAtAsOf),
  ]);
  grantRows.push(['Total', fmtNum(res.totalShares), fmtPct(res.pctOfFullyDiluted, 4), fmtPct(res.pctAfter, 4), '', '', '', '']);
  lines.push(`Planned grants (% of fully diluted shares before the plan and after it; vested at ${res.asOf}):`);
  lines.push(...alignedTable(['Holder', 'Shares', '% FD before', '% FD after', 'Strike', 'Vesting', 'Vested', 'Unvested'], grantRows).map((l) => `  ${l}`));
  lines.push('');

  const pool = res.pool;
  const nsi = res.totals.newSharesIssued;
  lines.push('Option pool:');
  lines.push(`- Unissued pool: ${fmtNum(pool.before)} shares before (${fmtPct(pool.pctBefore, 2)} of fully diluted) -> ${fmtNum(pool.after)} after (${fmtPct(pool.pctAfter, 2)}).`);
  if (pool.before > 0) {
    const usedPct = pool.pctUsed === null ? '0%' : fmtPct(pool.pctUsed, 1);
    const cover = pool.sufficient
      ? nsi > 0
        ? `the pool covers the plan, but fully diluted shares rise by ${fmtNum(nsi)} (see the cap table effect).`
        : 'the pool covers the plan.'
      : `the pool is short by ${fmtNum(pool.shortfall)} shares; fully diluted shares change by ${signedShares(nsi)} (see the cap table effect).`;
    lines.push(`- The plan uses ${fmtNum(pool.used)} shares (${usedPct} of the pool): ${cover}`);
  } else {
    lines.push(`- No unissued pool before the plan: the ${fmtNum(pool.used)} planned shares add to fully diluted shares and dilute existing holders.`);
  }
  lines.push('');

  lines.push(
    `Cap table effect (saved cap table -> with the plan; fully diluted ${fmtNum(res.totals.fullyDilutedBefore)} -> ${fmtNum(res.totals.fullyDilutedAfter)} shares, new shares issued ${signedShares(nsi)}):`,
  );
  const changed = res.holders.filter((h) => h.deltaShares !== 0 || h.deltaPct !== 0);
  if (changed.length) {
    const rows = changed.map((h) => [
      h.holder,
      fmtNum(h.beforeShares),
      fmtNum(h.afterShares),
      signedShares(h.deltaShares),
      fmtPct(h.beforePct),
      fmtPct(h.afterPct),
      signedPoints(h.deltaPct),
    ]);
    lines.push(...alignedTable(['Holder', 'Shares before', 'Shares after', 'Δ shares', '% before', '% after', 'Δ %'], rows).map((l) => `  ${l}`));
  } else if (res.added.length === 0 && res.removed.length === 0) {
    lines.push('No row of the cap table changes.');
  }
  const listed = (xs: CapTableDiffChange[]): string => xs.map((x) => `${x.holder} ${fmtNum(x.shares)} shares (${fmtPct(x.pct)})`).join('; ');
  if (res.added.length) lines.push(`- Added: ${listed(res.added)}.`);
  if (res.removed.length) lines.push(`- Removed: ${listed(res.removed)}.`);
  lines.push('');
  lines.push(
    "Notes: each planned grant is added to the saved option grants and counts as fully diluted from the start; grants granted before the saved round come out of the unissued option pool (an afterRound grant comes out of the post-round pool). The saved priced round and its pool top-up still apply; later rounds and term sheets are not modelled. Vesting is the same monthly vesting as vesting_schedule (nothing before the cliff; 1/totalMonths a month, vested shares rounded down). Strike defaults to the plan strikePrice, else the saved round's price per share, else 0, and does not change share counts or ownership.",
  );
  if (res.warnings.length) {
    lines.push('', 'Warnings:');
    for (const w of res.warnings) lines.push(`- ${w}`);
  }
  return { ...res, lines };
}

/**
 * The term sheet comparison for the model (compare_term_sheets): each offer, who gets the most in which range of
 * sale prices, the crossovers, a table of payouts at the exit values, and what each term costs.
 */
export function compareLines(ws: Workspace, opts: { exits?: number[]; focus?: string; matchAt?: number; afterLaterRounds?: boolean; asOf?: string } = {}): string[] {
  const offers = ws.capTable.offers ?? [];
  const c = ws.company.currency;
  if (offers.length < 2) return ['Term sheets: fewer than two saved; pass two to four offers to compare them.'];
  if (!ws.capTable.holders?.length) return ['Term sheets: the cap table has no shareholders yet; add them (holders, SAFEs, notes) to compare the offers.'];
  const { asOf: asOfRaw, ...cmpOpts } = opts;
  const asOf = plausibleDate(asOfRaw) ? asOfRaw!.trim() : undefined;
  try {
    const cmp = compareOffers({ ...ws.capTable, currency: c, ...(asOf ? { asOf } : {}) }, offers, cmpOpts);
    const names = cmp.offers.map((o) => o.name);
    const who = cmp.focusLabel;
    const lines = [`Term sheets compared for ${who === 'Founders' ? 'the founders' : who} (planning model, not legal advice):`, ...cmp.insights.map((i) => `- ${i}`)];
    for (const e of cmp.errors) lines.push(`- ${e.name} is left out: ${e.error}.`);
    if (cmp.offers.length >= 2 && cmp.exits.length) {
      const after = cmp.offers.find((o) => o.saleAfter)?.saleAfter;
      lines.push(`Payout to ${who.toLowerCase() === 'founders' ? 'the founders' : who} by sale price${after ? ` after ${after}` : ''} (${names.join(' / ')}):`);
      for (const e of cmp.exits) {
        const best = e.best === null ? 'same' : `${names[e.best]} best`;
        lines.push(`- ${fmtMoney(e.exitValue, c)}: ${e.focus.map((v) => fmtMoney(v, c)).join(' / ')} (${best}); new investors ${e.newInvestors.map((v) => fmtMoney(v, c)).join(' / ')}.`);
      }
      if (cmp.crossovers.length) {
        lines.push(`- Crossovers: ${cmp.crossovers.slice(0, 6).map((x) => `at ${fmtMoney(x.exitValue, c)} ${names[x.above]} overtakes ${names[x.below]}`).join('; ')}.`);
      }
      if (cmp.termSteps.some((t) => t.steps.length > 1)) lines.push('- The one-term-at-a-time steps are taken in a fixed order (valuation, amount, pool, preference, participation, seniority, pay-to-play); another order can split the difference differently, but the steps always add up to the whole difference.');
    }
    if ((ws.capTable.laterRounds ?? []).length && !opts.afterLaterRounds) lines.push('- The sale is just after the offer\'s round; pass afterLaterRounds=true to compare after the saved later rounds.');
    for (const o of cmp.offers) for (const w of o.warnings) lines.push(`- ${o.name}: warning: ${w}`);
    for (const w of cmp.warnings) lines.push(`- Warning: ${w}`);
    return lines;
  } catch (err) {
    return [`Term sheets: cannot be compared (${err instanceof Error ? err.message : String(err)}).`];
  }
}

/** The later rounds (empty without any): founders' ownership after each, prices, and their warnings. */
function pathLines(ws: Workspace, today?: string): string[] {
  if (!ws.capTable.laterRounds?.length) return [];
  try {
    const asOf = plausibleDate(today) ? today!.trim() : undefined;
    const path = computeRoundPath({ ...ws.capTable, currency: ws.company.currency, ...(asOf ? { asOf } : {}) });
    if (path.results.length < 2) return path.warnings.map((w) => `- Warning: ${w}`);
    const last = path.stages[path.stages.length - 1]!;
    const top = [...last.holders]
      .filter((h) => fmtPct(h.pct) !== '0%')
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 6)
      .map((h) => `${h.name} ${fmtPct(h.pct)}`)
      .join(', ');
    return [
      `Dilution path to ${path.finalRoundName}: ${top}.`,
      ...path.insights.map((i) => `- ${i}`),
      ...preferenceLine(path.final, ws.company.currency).map((l) => l.replace('- Liquidation preferences', `- After ${path.finalRoundName}, liquidation preferences`)),
      ...path.warnings.map((w) => `- Warning: ${w}`),
    ];
  } catch (err) {
    return [`Later rounds: cannot be computed (${err instanceof Error ? err.message : String(err)}).`];
  }
}

function capTableLines(ws: Workspace, today?: string, dissolution = false, exitDate?: string): string[] {
  if (!ws.capTable.holders || ws.capTable.holders.length === 0) return ['Cap table: not set up yet.'];
  // A real exit date (YYYY-MM-DD): before a priced round, notes accrue interest to it in the summary too.
  const date = dayNumber(exitDate) !== null ? exitDate!.trim() : undefined;
  const asOf = plausibleDate(today) ? today!.trim() : undefined;
  try {
    const r = computeCapTable({ ...ws.capTable, currency: ws.company.currency, ...(asOf ? { asOf } : {}), ...(date ? { exitDate: date } : {}) });
    // The six largest holders; rows that round to 0% (say, no options granted yet) add nothing.
    const top = [...r.rows]
      .filter((row) => fmtPct(row.pctAfter) !== '0%')
      .sort((a, b) => b.pctAfter - a.pctAfter)
      .slice(0, 6)
      .map((row) => `${row.name} ${fmtPct(row.pctAfter)}`)
      .join(', ');
    // A discount-only SAFE takes more than its money in a sale before a round, but in a dissolution it gets its
    // Purchase Amount by the safe's own terms (section 1(c)), so the sale warning is left out (as in the view).
    const warnings = dissolution ? r.warnings.filter((w) => !/discount-only SAFE can take more/.test(w)) : r.warnings;
    return [
      `Cap table${r.hasRound ? ` after ${r.roundName}` : ''}: ${top}.`,
      ...r.insights.map((i) => `- ${i}`),
      ...preferenceLine(r, ws.company.currency),
      ...warnings.map((w) => `- Warning: ${w}`),
      ...pathLines(ws, today),
      ...((ws.capTable.offers ?? []).length
        ? [`- Term sheets saved for comparison: ${(ws.capTable.offers ?? []).map((o) => o.name).join(', ')} (compare_term_sheets compares them; the cap table above uses the priced round, not these).`]
        : []),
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

const sentLine = (u: SentUpdate): string => {
  const f = u.figures;
  return `- ${u.date} (${u.period}): cash ${fmtMoney(f.cash, f.currency)}, MRR ${fmtMoney(f.mrr, f.currency)}, runway ${runwayText(f)}.`;
};

/**
 * The investor update: the key numbers now, at the last update recorded as sent and the change, what
 * investors will notice, how to fill in the words, the updates sent before, and the draft text itself
 * (for hosts that do not show the view, and so the assistant can quote it).
 */
export function updateLines(ws: Workspace, today: string): string[] {
  const sent = ws.updates?.sent ?? [];
  const u = buildInvestorUpdate(ws, { month: today.slice(0, 7), today, narrative: ws.updates?.draft ?? null, sent });
  const prev = u.previous;
  const lines = [
    prev
      ? `Investor update for ${u.period}, compared with the update recorded as sent on ${prev.date} (${prev.period}).`
      : `Investor update for ${u.period}. No earlier update is recorded, so there is nothing to compare with yet.`,
    ...(u.startedFrom
      ? [
          `The ${u.startedFrom.period} update is already recorded as sent (${u.startedFrom.date}), so this draft starts from it: its words and what became of the earlier goals and asks are filled in. Do not ask the founder again about what it already says; ask what they want to change, and only about goals and asks still without a status. Recording again replaces it.`,
        ]
      : []),
    prev ? 'Key numbers (now | at the last update | change):' : 'Key numbers:',
    ...u.rows.map((r) => (prev ? `- ${r.label}: ${r.now} | ${r.before ?? 'not reported'} | ${r.change ?? 'not compared'}` : `- ${r.label}: ${r.now}`)),
  ];
  if (u.flags.length) lines.push('What investors will notice:', ...u.flags.map((f) => `- ${f.text}`));
  if (prev && u.followUp.length) {
    const open = u.followUp.filter((f) => f.status === null).length;
    lines.push(
      `Since the ${prev.period} update (what the founder said they would do, and asked investors for):`,
      ...u.followUp.map((f) => `- ${f.kind === 'goal' ? 'Goal' : 'Ask'} ${f.number}: "${f.text}": ${f.label ?? 'no status yet'}${f.note ? ` (${f.note})` : ''}`),
      open && u.startedFrom
        ? `${open} still without a status (the others are answered in the recorded ${u.startedFrom.period} update). Ask the founder only about ${open === 1 ? 'that one' : 'those'}, unless they already told you in this conversation, then call investor_update with follow_up: [{ kind, number, status: done | partly | not-done | dropped, note }]; the note in the founder's words, a number only if the founder said it.`
        : open
        ? `${open} still open. Ask the founder what became of ${open === 1 ? 'it' : 'each'}, unless they already told you in this conversation ("Last month you said you would ... Did it happen?"; "You asked for ...: did any come in?"), then call investor_update with follow_up: [{ kind, number, status: done | partly | not-done | dropped, note }]; the note in the founder's words, a number only if the founder said it.`
        : u.startedFrom
          ? `Every goal and ask already has a status from the recorded ${u.startedFrom.period} update; do not ask about them again.`
          : 'Every goal and ask has a status; the update reports them.',
    );
  }
  lines.push(
    u.missing.length
      ? `Still empty: ${u.missing.join(', ')}${u.missing.includes('goals') ? ' (goals = what the founder will do before the next update; the next update reports on them)' : ''}. Write them from what the founder told you in this conversation, in the founder's words, and call investor_update with them; ask for what you do not know. Never invent a number: every figure comes from the list above.`
      : u.startedFrom
        ? `Highlights, lowlights, goals and asks are filled in from the recorded ${u.startedFrom.period} update. Ask only whether the founder wants to change anything; keep every number as listed above.`
        : 'Highlights, lowlights, goals and asks are filled in. Offer to tighten the wording; keep every number as listed above.',
    'When the founder says it was sent, call investor_update with record=true: the next update is then compared with this one, and what was sent stays on file.',
  );
  if (sent.length) {
    lines.push(`Updates recorded as sent (${sent.length}, most recent last):`, ...sent.slice(-12).map(sentLine));
  }
  lines.push('Draft text (what the founder will send), between the triple quotes:', '"""', u.text, '"""');
  return lines;
}

// ---------------------------------------------------------------------------
// Starter scenarios (starter_scenarios): named, ready-to-run what-ifs
// ---------------------------------------------------------------------------

/** The view a starter scenario opens: the view of the section it fills (capTable -> captable, runway -> runway, metrics -> metrics). */
export function starterScenarioView(section: StarterScenarioSection): View {
  return section === 'capTable' ? 'captable' : section === 'runway' ? 'runway' : 'metrics';
}

const STARTER_VIEW_LABELS: Record<StarterScenarioSection, string> = {
  capTable: 'cap table view',
  runway: 'runway view',
  metrics: 'metrics view',
};

/** The list of starter scenarios by id and name: what each shows, the question it answers and what to try. */
export function starterScenariosReport(): { scenarios: StarterScenarioInfo[]; lines: string[] } {
  const scenarios = starterScenarios().map(starterScenarioInfo);
  const lines = [
    `Starter scenarios: ${scenarios.length} ready-made what-ifs. Call starter_scenarios with one id to load it into the view as an unsaved what-if (nothing is saved; keep or discard it there).`,
    ...scenarios.flatMap((s) => [
      '',
      `- ${s.id} — ${s.name} (${STARTER_VIEW_LABELS[s.section]})`,
      `  ${s.summary}`,
      `  Question: ${s.question}`,
      `  Try: ${s.tryThis}`,
    ]),
  ];
  return { scenarios, lines };
}

/** The note in front of the view's summary when a starter scenario is loaded: its name, question and what to try. */
export function starterScenarioNote(sc: Pick<StarterScenario, 'id' | 'name' | 'section' | 'summary' | 'question' | 'tryThis'>): string {
  return [
    `Starter scenario: ${sc.name} (${sc.id}). ${sc.summary}`,
    `Question: ${sc.question} Try: ${sc.tryThis}`,
    `This is an example company (USD) shown as an unsaved what-if in the ${STARTER_VIEW_LABELS[sc.section]}; your saved workspace is unchanged. Keep it in the view to save this section, or discard it.`,
  ].join('\n');
}

export function summarize(view: View, ws: Workspace, today: string, file: string, ui: UiSupport = 'unknown', opts: { dissolution?: boolean; exitDate?: string } = {}): string {
  const month = today.slice(0, 7);
  const lines: string[] = [`FounderKit: ${ws.company.name}`];
  if (ws.isSample) {
    lines.push(
      'NOTE: this is bundled SAMPLE data, not the real company. Ask the founder for their real numbers and pass them to the tools to replace it.',
    );
  }
  lines.push('');
  if (view === 'overview' || view === 'runway') lines.push(...runwayLines(ws, month), '');
  if (view === 'overview' || view === 'captable') lines.push(...capTableLines(ws, today, opts.dissolution === true, opts.exitDate), '');
  if (view === 'overview' || view === 'metrics') lines.push(...metricsLines(ws), '');
  if (view === 'overview' || view === 'pipeline') lines.push(...pipelineLines(ws, today), '');
  if (view === 'update') lines.push(...updateLines(ws, today), '');
  lines.push(
    ui === 'no'
      ? `This host did not declare MCP Apps support, so the founder may not see FounderKit's interactive view: put the numbers that matter in your reply, and change them through these tools when asked. Workspace file: ${file}`
      : `The founder is looking at the interactive ${view} view and can edit the numbers there. Workspace file: ${file}`,
  );
  return lines.join('\n');
}
