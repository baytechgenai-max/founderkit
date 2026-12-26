/**
 * Runway and burn simulation. Pure functions, no I/O, deterministic.
 * Month 1 is the first projected month (the current month).
 */
import { fmtMoney } from './format';
import { optionExerciseCash } from './captable';

export interface Hire {
  /** Stable row id (the store fills it in); lets two windows edit different rows. */
  id?: string;
  /** Month (1-based) in which the hire starts costing money. */
  month: number;
  title?: string;
  /** Fully loaded monthly cost. */
  monthlyCost: number;
}

export interface CashEvent {
  /** Stable row id (the store fills it in). */
  id?: string;
  /** Month (1-based) in which the cash moves. */
  month: number;
  amount: number;
  label?: string;
}

export interface RunwayInput {
  /** Cash in the bank today (entered by the founder; see `cashFromExercises` for the part added from the cap table). */
  cash: number;
  /**
   * Cash the company receives from option exercises on the cap table (`CapTableResult.optionCash`: exercised x strike),
   * added to `cash` in the bank today (and to `NormalizedRunwayInput.cash`). Set by `runwayWithOptionCash`.
   */
  cashFromExercises?: number;
  /** Revenue in month 1. */
  monthlyRevenue?: number;
  /** Month-over-month revenue growth, in percent. */
  revenueGrowthPct?: number;
  /** Gross margin in percent (0-100). Defaults to 100. */
  grossMarginPct?: number;
  /** Current fully loaded monthly payroll. */
  monthlyPayroll?: number;
  /** Current monthly non-payroll operating expenses. */
  monthlyOpex?: number;
  /** Month-over-month growth of non-payroll opex, in percent. */
  opexGrowthPct?: number;
  hires?: Hire[];
  /** Planned fundraises (cash in). */
  raises?: CashEvent[];
  /** One-off expenses (cash out). */
  oneOffs?: CashEvent[];
  /** How many months to project. Defaults to 36, max 120. */
  horizonMonths?: number;
  /** Calendar month of month 1 as YYYY-MM. Used only for labels. */
  startMonth?: string;
  currency?: string;
}

export interface NormalizedRunwayInput {
  /** Cash in the bank today, including `cashFromExercises`. */
  cash: number;
  /** Part of `cash` that came from option exercises (0 when none). */
  cashFromExercises: number;
  monthlyRevenue: number;
  revenueGrowthPct: number;
  grossMarginPct: number;
  monthlyPayroll: number;
  monthlyOpex: number;
  opexGrowthPct: number;
  hires: Hire[];
  raises: CashEvent[];
  oneOffs: CashEvent[];
  horizonMonths: number;
  startMonth?: string;
  currency: string;
}

export interface RunwayMonth {
  month: number;
  label: string;
  revenue: number;
  grossProfit: number;
  payroll: number;
  opex: number;
  oneOffs: number;
  raised: number;
  /** Cash out minus gross profit, excluding fundraises. Negative means profitable. */
  netBurn: number;
  cashEnd: number;
}

export type RunwayStatus = 'not-started' | 'no-burn' | 'profitable' | 'default-alive' | 'default-dead' | 'beyond-horizon';

export interface RunwayResult {
  input: NormalizedRunwayInput;
  months: RunwayMonth[];
  status: RunwayStatus;
  /** Fractional months until cash hits zero, or null if it never does inside the horizon. */
  runwayMonths: number | null;
  cashOutMonth: number | null;
  cashOutLabel: string | null;
  /** First month where operating burn (excluding one-offs) is zero or negative. */
  breakevenMonth: number | null;
  breakevenLabel: string | null;
  currentNetBurn: number;
  peakNetBurn: number;
  minCash: number;
  minCashMonth: number;
  endCash: number;
  totalRaised: number;
  insights: string[];
}

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const r2 = (v: number): number => Math.round(v * 100) / 100;

export function monthLabel(startMonth: string | undefined, month: number): string {
  if (!startMonth || startMonth.length !== 7 || startMonth[4] !== '-') return `M${month}`;
  const y = Number(startMonth.slice(0, 4));
  const m = Number(startMonth.slice(5, 7));
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return `M${month}`;
  const idx = m - 1 + (month - 1);
  return `${y + Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

export function normalizeRunwayInput(raw: RunwayInput): NormalizedRunwayInput {
  const events = (list: CashEvent[] | undefined): CashEvent[] =>
    (list ?? [])
      .filter((e) => e && Number.isFinite(e.month) && Number.isFinite(e.amount) && e.amount !== 0)
      .map((e) => ({ month: Math.max(1, Math.round(e.month)), amount: Math.abs(e.amount), label: e.label }));
  const hires = (raw.hires ?? [])
    .filter((h) => h && Number.isFinite(h.month) && Number.isFinite(h.monthlyCost) && h.monthlyCost > 0)
    .map((h) => ({ month: Math.max(1, Math.round(h.month)), monthlyCost: h.monthlyCost, title: h.title }));
  const cashFromExercises = Math.max(0, num(raw.cashFromExercises));
  return {
    cash: num(raw.cash) + cashFromExercises,
    cashFromExercises,
    monthlyRevenue: Math.max(0, num(raw.monthlyRevenue)),
    revenueGrowthPct: clamp(num(raw.revenueGrowthPct), -100, 500),
    grossMarginPct: clamp(num(raw.grossMarginPct, 100), 0, 100),
    monthlyPayroll: Math.max(0, num(raw.monthlyPayroll)),
    monthlyOpex: Math.max(0, num(raw.monthlyOpex)),
    opexGrowthPct: clamp(num(raw.opexGrowthPct), -100, 500),
    hires,
    raises: events(raw.raises),
    oneOffs: events(raw.oneOffs),
    horizonMonths: clamp(Math.round(num(raw.horizonMonths, 36)), 1, 120),
    startMonth: raw.startMonth,
    currency: raw.currency || 'USD',
  };
}

export function simulateRunway(raw: RunwayInput): RunwayResult {
  const input = normalizeRunwayInput(raw);
  const g = input.revenueGrowthPct / 100;
  const og = input.opexGrowthPct / 100;
  const gm = input.grossMarginPct / 100;

  const months: RunwayMonth[] = [];
  let cash = input.cash;
  let payroll = input.monthlyPayroll;
  let cashOutMonth: number | null = null;
  let runwayMonths: number | null = null;
  let breakevenMonth: number | null = null;
  let peakNetBurn = -Infinity;
  let minCash = input.cash;
  let minCashMonth = 0;
  let totalRaised = 0;

  for (let m = 1; m <= input.horizonMonths; m++) {
    for (const h of input.hires) if (h.month === m) payroll += h.monthlyCost;
    const revenue = input.monthlyRevenue * Math.pow(1 + g, m - 1);
    const grossProfit = revenue * gm;
    const opex = input.monthlyOpex * Math.pow(1 + og, m - 1);
    let oneOffs = 0;
    for (const e of input.oneOffs) if (e.month === m) oneOffs += e.amount;
    let raised = 0;
    for (const e of input.raises) if (e.month === m) raised += e.amount;

    const operatingBurn = payroll + opex - grossProfit;
    const netBurn = operatingBurn + oneOffs;
    const cashStart = cash;
    cash = cashStart + raised - netBurn;
    totalRaised += raised;

    // Cash runs out when the balance is below zero to the cent, the precision every reported
    // figure (cashEnd, minCash) and requiredRaise() use. Against the raw float, a low point of
    // -100.004 asked for a 100 raise that still "ran out" by 0.004.
    if (cashOutMonth === null && r2(cash) < 0) {
      cashOutMonth = m;
      const available = cashStart + raised;
      runwayMonths = m - 1 + (netBurn > 0 ? clamp(available / netBurn, 0, 1) : 0);
    }
    // Breakeven is judged to the cent too: revenue of 47,531.49 against costs of 47,128.05 +
    // 403.44 leaves a float burn of 7e-12, which shows as 0 but was "not breakeven".
    if (breakevenMonth === null && revenue > 0 && r2(operatingBurn) <= 0) breakevenMonth = m;
    if (netBurn > peakNetBurn) peakNetBurn = netBurn;
    if (cash < minCash) {
      minCash = cash;
      minCashMonth = m;
    }

    months.push({
      month: m,
      label: monthLabel(input.startMonth, m),
      revenue: r2(revenue),
      grossProfit: r2(grossProfit),
      payroll: r2(payroll),
      opex: r2(opex),
      oneOffs: r2(oneOffs),
      raised: r2(raised),
      netBurn: r2(netBurn),
      cashEnd: r2(cash),
    });
  }

  // Recurring activity is what makes a runway meaningful; one-off events still move cash and can empty it.
  const hasRecurring =
    input.monthlyRevenue > 0 || input.monthlyPayroll > 0 || input.monthlyOpex > 0 || input.hires.length > 0;
  const hasEvents = input.raises.length > 0 || input.oneOffs.length > 0;

  let status: RunwayStatus;
  if (cashOutMonth !== null) status = 'default-dead';
  else if (!hasRecurring) status = input.cash === 0 && !hasEvents ? 'not-started' : 'no-burn';
  else if (breakevenMonth === 1) status = 'profitable';
  else if (breakevenMonth !== null) status = 'default-alive';
  else status = 'beyond-horizon';

  const first = months[0]!;
  const currentNetBurn = r2(first.netBurn - first.oneOffs);
  const result: RunwayResult = {
    input,
    months,
    status,
    runwayMonths: runwayMonths === null ? null : r2(runwayMonths),
    cashOutMonth,
    cashOutLabel: cashOutMonth === null ? null : monthLabel(input.startMonth, cashOutMonth),
    breakevenMonth,
    breakevenLabel: breakevenMonth === null ? null : monthLabel(input.startMonth, breakevenMonth),
    currentNetBurn,
    peakNetBurn: r2(peakNetBurn),
    minCash: r2(minCash),
    minCashMonth,
    endCash: r2(cash),
    totalRaised: r2(totalRaised),
    insights: [],
  };
  result.insights = runwayInsights(result);
  return result;
}

export function runwayInsights(r: RunwayResult): string[] {
  const c = r.input.currency;
  const out: string[] = [];
  if (r.status === 'not-started') {
    out.push('No numbers yet. Add cash in the bank, monthly burn and revenue to get a runway.');
    return out;
  }
  if (r.input.cashFromExercises > 0) {
    out.push(`Cash in the bank includes ${fmtMoney(r.input.cashFromExercises, c)} from option exercises (exercised x strike) on the cap table.`);
  }
  const recurringCosts = r.input.monthlyPayroll + r.input.monthlyOpex + r.input.hires.reduce((a, h) => a + h.monthlyCost, 0);
  if (recurringCosts <= 0 && r.input.monthlyRevenue <= 0) {
    out.push('No recurring revenue or costs entered, so only one-off cash events affect this projection.');
  }
  if (r.status === 'no-burn') return out;
  if (r.status === 'default-dead') {
    out.push(
      `Cash runs out in ${r.cashOutLabel} (${(r.runwayMonths ?? 0).toFixed(1)} months of runway on this plan).`,
    );
    if ((r.runwayMonths ?? 0) < 6) {
      out.push('Under 6 months of runway. A raise usually takes 3 to 6 months, so start now or cut burn.');
    } else if ((r.runwayMonths ?? 0) < 12) {
      out.push('Under 12 months of runway. Start fundraising conversations now, or plan a path to breakeven.');
    }
    if (r.breakevenMonth !== null && r.cashOutMonth !== null && r.breakevenMonth > r.cashOutMonth) {
      out.push(`Breakeven would arrive in ${r.breakevenLabel}, after the cash is gone.`);
    }
  } else if (r.status === 'profitable') {
    out.push('Already profitable on an operating basis. Runway is not the constraint.');
  } else if (r.status === 'default-alive') {
    out.push(
      `Default alive: breakeven arrives in ${r.breakevenLabel} with ${fmtMoney(r.minCash, c)} left at the low point.`,
    );
  } else {
    out.push(
      `Cash lasts past the ${r.input.horizonMonths}-month horizon, but the plan never reaches breakeven inside it.`,
    );
  }
  // Profitable or default alive, but planned costs (hires, opex growth) bring the burn back
  // later: say so, or the summary reads as if burn were solved for the whole plan.
  if ((r.status === 'profitable' || r.status === 'default-alive') && r.breakevenMonth !== null) {
    // Months are rounded to cents; ignore sub-unit noise from subtracting rounded one-offs.
    const later = r.months.filter((m) => m.month > r.breakevenMonth! && m.netBurn - m.oneOffs > 0.5);
    if (later.length > 0) {
      const peak = Math.max(...later.map((m) => m.netBurn - m.oneOffs));
      out.push(
        `Operating burn returns in ${later[0]!.label} and reaches ${fmtMoney(peak, c)}/month; ${fmtMoney(r.endCash, c)} is left at the end of the ${r.input.horizonMonths}-month horizon.`,
      );
    }
  }
  if (r.currentNetBurn > 0) {
    // "peaks at" the same number reads like a typo; say the burn is flat instead.
    const grows = r.peakNetBurn - r.currentNetBurn >= Math.max(1, r.currentNetBurn * 0.005);
    out.push(
      grows
        ? `Net burn is ${fmtMoney(r.currentNetBurn, c)}/month now and peaks at ${fmtMoney(r.peakNetBurn, c)}/month.`
        : `Net burn is ${fmtMoney(r.currentNetBurn, c)}/month and stays about flat on this plan.`,
    );
  }
  if (r.totalRaised > 0) out.push(`The plan assumes ${fmtMoney(r.totalRaised, c)} of new funding.`);
  return out;
}

/**
 * Smallest amount of cash, added today, that keeps the bank balance at or above zero
 * for the next `targetMonths` months on the given plan.
 */
export function requiredRaise(raw: RunwayInput, targetMonths: number): number {
  const horizon = clamp(Math.round(targetMonths), 1, 120);
  const r = simulateRunway({ ...raw, horizonMonths: horizon });
  return r.minCash < 0 ? Math.ceil(-r.minCash) : 0;
}

/**
 * The runway plan with the cash the company receives from option exercises carried into the cash in the bank today:
 * `cashFromExercises` = `optionExerciseCash(capTable)` (the same total as `CapTableResult.optionCash`). The runway
 * months, cash-out month, breakeven and raise needed are then computed from the cash including the exercise payments.
 * Without exercised options the plan is returned unchanged.
 */
export function runwayWithOptionCash(plan: RunwayInput, capTable: Pick<import('./captable').CapTableInput, 'optionGrants' | 'asOf' | 'round' | 'exitDate'> | null | undefined): RunwayInput {
  const cash = optionExerciseCash(capTable);
  return cash > 0 ? { ...plan, cashFromExercises: cash } : plan;
}

export interface RunwayScenario {
  key: 'base' | 'optimistic' | 'pessimistic' | 'lean';
  label: string;
  description: string;
  result: RunwayResult;
}

/** Base case plus three quick what-ifs, for side-by-side comparison. */
export function runwayScenarios(raw: RunwayInput): RunwayScenario[] {
  const normalized = normalizeRunwayInput(raw);
  // simulateRunway normalizes its input, and normalizeRunwayInput adds cashFromExercises to the cash in the bank:
  // give it the entered cash only, so the option exercise cash is counted once (QA round 29).
  const base = { ...normalized, cash: normalized.cash - normalized.cashFromExercises };
  const g = base.revenueGrowthPct;
  const optimistic = g > 0 ? Math.min(500, g * 1.5) : g * 0.5;
  const pessimistic = g > 0 ? g * 0.5 : Math.max(-100, g * 1.5);
  return [
    { key: 'base', label: 'Base', description: 'The plan as entered.', result: simulateRunway(base) },
    {
      key: 'optimistic',
      label: 'Optimistic',
      description: g > 0 ? 'Revenue grows 50% faster than plan.' : g < 0 ? 'Revenue declines at half the planned rate.' : 'Revenue stays flat.',
      result: simulateRunway({ ...base, revenueGrowthPct: optimistic }),
    },
    {
      key: 'pessimistic',
      label: 'Pessimistic',
      description: g > 0 ? 'Revenue grows at half the planned rate.' : g < 0 ? 'Revenue declines 50% faster than plan.' : 'Revenue stays flat.',
      result: simulateRunway({ ...base, revenueGrowthPct: pessimistic }),
    },
    {
      key: 'lean',
      label: 'Lean',
      description: 'Hiring freeze and 20% lower payroll and opex.',
      result: simulateRunway({
        ...base,
        hires: [],
        monthlyPayroll: base.monthlyPayroll * 0.8,
        monthlyOpex: base.monthlyOpex * 0.8,
      }),
    },
  ];
}

/** One side of a runway plan comparison: the figures compare_runway_plans reports for a plan. */
export interface RunwayPlanSummary {
  /** Months the plan was projected over. */
  horizonMonths: number;
  /** Months until cash hits zero (fractional), or null when it never does inside the horizon. */
  runwayMonths: number | null;
  cashOutMonth: number | null;
  cashOutLabel: string | null;
  /** Cash in the bank at the end of the plan's horizon (negative when the plan ran out and kept spending). */
  endCash: number;
  status: RunwayStatus;
  /**
   * true = default alive (breakeven before the cash runs out, or already profitable), false = default dead
   * (cash runs out inside the horizon), null = neither (not set up, no burn, or not at breakeven yet).
   */
  defaultAlive: boolean | null;
  totalRaised: number;
  /**
   * Total net burn over the horizon: the sum of monthly net burn (operating burn plus one-offs, excluding
   * fundraises), equal to cash + totalRaised - endCash. Negative when the plan generates cash over the horizon.
   */
  totalBurn: number;
  /** First month operating burn (excluding one-offs) is zero or negative with revenue; null if never. */
  breakevenMonth: number | null;
  breakevenLabel: string | null;
  /** The same month as `breakevenMonth`: the month the plan first turns cash-flow positive. */
  cashFlowPositiveMonth: number | null;
}

/** B minus A for each comparable figure; null when only one side has a value (one runs out, the other does not). */
export interface RunwayPlanDiff {
  runwayMonths: number | null;
  cashOutMonth: number | null;
  endCash: number;
  totalRaised: number;
  totalBurn: number;
  breakevenMonth: number | null;
  cashFlowPositiveMonth: number | null;
  /** Which plan lasts longer: the one with more runway months, or the one that lasts past the horizon. */
  lastsLonger: 'a' | 'b' | 'tie';
}

export interface RunwayComparison {
  a: RunwayPlanSummary;
  b: RunwayPlanSummary;
  diff: RunwayPlanDiff;
}

function runwayPlanSummary(r: RunwayResult): RunwayPlanSummary {
  const defaultAlive = r.status === 'default-alive' || r.status === 'profitable' ? true : r.status === 'default-dead' ? false : null;
  return {
    horizonMonths: r.input.horizonMonths,
    runwayMonths: r.runwayMonths,
    cashOutMonth: r.cashOutMonth,
    cashOutLabel: r.cashOutLabel,
    endCash: r.endCash,
    status: r.status,
    defaultAlive,
    totalRaised: r.totalRaised,
    // endCash = cash + totalRaised - totalBurn, so this matches the reported cash to the cent (summing the
    // rounded monthly net burns drifts by a cent on growing plans).
    totalBurn: r2(r.input.cash + r.totalRaised - r.endCash),
    breakevenMonth: r.breakevenMonth,
    breakevenLabel: r.breakevenLabel,
    cashFlowPositiveMonth: r.breakevenMonth,
  };
}

/**
 * Compare two runway plans side by side with the same simulator as runway_simulator (no separate model):
 * each plan's runway months, cash-out month, cash at the horizon, default alive/dead, total raised, total burn
 * and first cash-flow-positive month, the difference B minus A, and which plan lasts longer.
 */
export function compareRunwayPlans(a: RunwayInput, b: RunwayInput): RunwayComparison {
  const sa = runwayPlanSummary(simulateRunway(a));
  const sb = runwayPlanSummary(simulateRunway(b));
  // Both null means the same thing on both sides (e.g. neither runs out), so the difference is 0;
  // one null and one number is not comparable and stays null.
  const delta = (x: number | null, y: number | null): number | null =>
    x === null && y === null ? 0 : x === null || y === null ? null : r2(y - x);
  // A plan with no numbers at all (not set up) has no runway to compare: the other plan lasts longer.
  const aBlank = sa.status === 'not-started';
  const bBlank = sb.status === 'not-started';
  const lastsLonger: RunwayPlanDiff['lastsLonger'] =
    aBlank && bBlank
      ? 'tie'
      : aBlank
        ? 'b'
        : bBlank
          ? 'a'
          : sa.runwayMonths === null && sb.runwayMonths === null
            ? 'tie'
            : sa.runwayMonths === null
              ? 'a'
              : sb.runwayMonths === null
                ? 'b'
                : sb.runwayMonths > sa.runwayMonths
                  ? 'b'
                  : sa.runwayMonths > sb.runwayMonths
                    ? 'a'
                    : 'tie';
  return {
    a: sa,
    b: sb,
    diff: {
      runwayMonths: delta(sa.runwayMonths, sb.runwayMonths),
      cashOutMonth: delta(sa.cashOutMonth, sb.cashOutMonth),
      endCash: r2(sb.endCash - sa.endCash),
      totalRaised: r2(sb.totalRaised - sa.totalRaised),
      totalBurn: r2(sb.totalBurn - sa.totalBurn),
      breakevenMonth: delta(sa.breakevenMonth, sb.breakevenMonth),
      cashFlowPositiveMonth: delta(sa.breakevenMonth, sb.breakevenMonth),
      lastsLonger,
    },
  };
}

/** One month of the runway table (runwayTable): the simulator's month plus the cash it started with. */
export interface RunwayTableRow {
  month: number;
  label: string;
  /** Cash in the bank at the start of the month (the month before's ending cash; month 1's is the plan's cash). */
  startCash: number;
  revenue: number;
  grossProfit: number;
  /** Payroll including hires that start on or before this month. */
  payroll: number;
  opex: number;
  oneOffs: number;
  raised: number;
  /** Cash out minus gross profit, excluding fundraises. Negative means profitable. */
  netBurn: number;
  endCash: number;
}

/** The totals row of the runway table: the whole horizon, not only the months shown. */
export interface RunwayTableTotals {
  startCash: number;
  revenue: number;
  grossProfit: number;
  payroll: number;
  opex: number;
  oneOffs: number;
  raised: number;
  /** Cash + total raised - ending cash: the monthly net burn summed, excluding fundraises (exact to the cent). */
  netBurn: number;
  endCash: number;
}

export interface RunwayTableResult {
  /** The same simulation runway_simulator runs (status, runway months, cash-out month, insights). */
  simulation: RunwayResult;
  /** The first `shownMonths` months of the series. */
  months: RunwayTableRow[];
  /** Months shown in `months` (the requested count, capped at the horizon). */
  shownMonths: number;
  /** One totals row over the whole horizon. */
  totals: RunwayTableTotals;
}

/** One row of the runway table as runway_table reports it (structuredContent.months): costs include cost of revenue. */
export interface RunwayTableMonthRow {
  month: number;
  label: string;
  startCash: number;
  revenue: number;
  /** Payroll (including hires) + opex + one-offs + cost of revenue (revenue less gross profit), so costs - revenue = netBurn. */
  costs: number;
  netBurn: number;
  endCash: number;
}

/**
 * The shown months of a runway table with the costs column runway_table reports (the same rows and numbers as
 * runwayTable; no separate math). Shared by `runwayTableReport` and `exportFinancialsCsv`.
 */
export function runwayTableMonthRows(table: RunwayTableResult): RunwayTableMonthRow[] {
  return table.months.map((m) => ({
    month: m.month,
    label: m.label,
    startCash: m.startCash,
    revenue: m.revenue,
    // Cash costs: payroll, opex and one-offs plus cost of revenue (revenue less gross profit), so costs - revenue = netBurn.
    costs: r2(m.payroll + m.opex + m.oneOffs + (m.revenue - m.grossProfit)),
    netBurn: m.netBurn,
    endCash: m.endCash,
  }));
}

/**
 * Month-by-month runway table from the same simulateRunway as runway_simulator (no separate model): for each of
 * the first `months` months (default 12, at most the horizon) the starting cash, revenue, gross profit, payroll
 * (including hires), opex, one-offs, raises, net burn and ending cash, plus the totals row over the whole horizon.
 */
export function runwayTable(raw: RunwayInput, opts: { months?: number } = {}): RunwayTableResult {
  const simulation = simulateRunway(raw);
  const horizon = simulation.input.horizonMonths;
  const asked = opts.months === undefined || !Number.isFinite(opts.months) ? 12 : Math.round(opts.months);
  const shownMonths = Math.min(horizon, Math.max(1, asked));
  const months: RunwayTableRow[] = simulation.months.map((m, i) => ({
    month: m.month,
    label: m.label,
    startCash: i === 0 ? r2(simulation.input.cash) : simulation.months[i - 1]!.cashEnd,
    revenue: m.revenue,
    grossProfit: m.grossProfit,
    payroll: m.payroll,
    opex: m.opex,
    oneOffs: m.oneOffs,
    raised: m.raised,
    netBurn: m.netBurn,
    endCash: m.cashEnd,
  }));
  const sum = (pick: (m: RunwayMonth) => number): number => r2(simulation.months.reduce((a, m) => a + pick(m), 0));
  const totals: RunwayTableTotals = {
    startCash: r2(simulation.input.cash),
    revenue: sum((m) => m.revenue),
    grossProfit: sum((m) => m.grossProfit),
    payroll: sum((m) => m.payroll),
    opex: sum((m) => m.opex),
    oneOffs: sum((m) => m.oneOffs),
    raised: simulation.totalRaised,
    // endCash = cash + totalRaised - totalBurn, so this matches the reported cash to the cent (summing the
    // rounded monthly net burns drifts by a cent on growing plans).
    netBurn: r2(simulation.input.cash + simulation.totalRaised - simulation.endCash),
    endCash: simulation.endCash,
  };
  return { simulation, months: months.slice(0, shownMonths), shownMonths, totals };
}
