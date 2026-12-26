/**
 * SaaS unit economics and efficiency metrics from one month of numbers.
 * Benchmarks are common investor rules of thumb, not guarantees; they vary by stage and model.
 */
import { fmtMoney, fmtPct, fmtRatio } from './format';

export interface MetricsInput {
  /** MRR at the end of the month. */
  mrr: number;
  newMrr?: number;
  expansionMrr?: number;
  churnedMrr?: number;
  contractionMrr?: number;
  /** Paying customers at the end of the month. */
  customers?: number;
  newCustomers?: number;
  /** Sales and marketing spend in the month. */
  salesMarketingSpend?: number;
  grossMarginPct?: number;
  /** Net cash burned in the month (positive = burning). */
  netBurn?: number;
  currency?: string;
}

export type Grade = 'great' | 'good' | 'ok' | 'poor' | 'na';
export type MetricUnit = 'money' | 'pct' | 'months' | 'x';

export interface Metric {
  key: string;
  label: string;
  value: number | null;
  unit: MetricUnit;
  grade: Grade;
  /** The rule of thumb this is graded against. */
  benchmark: string;
  /** How it was calculated. */
  formula: string;
  /**
   * Inputs that were not entered and that this metric needs, e.g. ["churned MRR"]. Present
   * only then; such a metric has no value and no grade. A blank input is not read as 0
   * (key_decisions/2026-12-12-optimize-calls.md, call 1).
   */
  needs?: string[];
}

export interface MetricsResult {
  metrics: Metric[];
  /** Null until new and churned MRR are entered. */
  startMrr: number | null;
  /** Null until new and churned MRR are entered. */
  netNewMrr: number | null;
  insights: string[];
  currency: string;
}

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** Grade where a higher value is better. Thresholds are [great, good, ok]. */
function gradeHigh(v: number | null, t: [number, number, number]): Grade {
  if (v === null) return 'na';
  return v >= t[0] ? 'great' : v >= t[1] ? 'good' : v >= t[2] ? 'ok' : 'poor';
}
/** Grade where a lower value is better. Thresholds are [great, good, ok]. */
function gradeLow(v: number | null, t: [number, number, number]): Grade {
  if (v === null) return 'na';
  return v <= t[0] ? 'great' : v <= t[1] ? 'good' : v <= t[2] ? 'ok' : 'poor';
}

/** `diff` as 0 when it is within floating-point error of `scale`, the largest term it came from. */
const cancel = (diff: number, scale: number): number => (Math.abs(diff) <= scale * 1e-12 ? 0 : diff);

/** Whether a founder entered this input (blank, missing or non-finite is "not entered", never 0). */
const given = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What each optional input is called when a metric needs it. */
const INPUT_NAMES = {
  newMrr: 'new MRR',
  churnedMrr: 'churned MRR',
  customers: 'customers',
  newCustomers: 'new customers',
  salesMarketingSpend: 'sales and marketing spend',
  netBurn: 'net burn',
} as const;
type NeededInput = keyof typeof INPUT_NAMES;

/**
 * Missing inputs are not 0 (key_decisions/2026-12-12-optimize-calls.md, call 1): a metric
 * whose inputs were not entered has no value and no grade, so "churn 0% (great)" is never
 * graded from a blank field. New and churned MRR are both needed for anything built on the
 * month's movement (start MRR, growth, churn, NRR, quick ratio, burn multiple, magic
 * number); expansion and contraction refine them and count as 0 when blank. Gross margin
 * keeps its documented 80% default, which the view shows in its field.
 */
export function computeMetrics(raw: MetricsInput): MetricsResult {
  const currency = raw.currency || 'USD';
  const mrr = Math.max(0, num(raw.mrr));
  const newMrr = Math.max(0, num(raw.newMrr));
  const expansion = Math.max(0, num(raw.expansionMrr));
  const churned = Math.max(0, num(raw.churnedMrr));
  const contraction = Math.max(0, num(raw.contractionMrr));
  const customers = Math.max(0, num(raw.customers));
  const newCustomers = Math.max(0, num(raw.newCustomers));
  const sm = Math.max(0, num(raw.salesMarketingSpend));
  const gm = Math.min(100, Math.max(0, num(raw.grossMarginPct, 80))) / 100;
  const netBurn = num(raw.netBurn);

  const missing = (...keys: NeededInput[]): NeededInput[] => keys.filter((k) => !given(raw[k]));
  const FLOWS: NeededInput[] = ['newMrr', 'churnedMrr'];
  const flowsKnown = missing(...FLOWS).length === 0;

  // Sums of cents are not exact in binary: 22,932.51 + 26,638.36 - 218.96 leaves MRR 49,351.91
  // a start of 7e-12, not 0, and a first-month company was graded "MoM growth 678287486224433152%".
  // A difference within float error of its terms is 0 (relative, so scaling all money changes nothing).
  const inflow = newMrr + expansion;
  const outflow = churned + contraction;
  const netNewMrr = flowsKnown ? cancel(inflow - outflow, Math.max(inflow, outflow)) : null;
  const startMrr = netNewMrr === null ? null : Math.max(0, cancel(mrr - netNewMrr, Math.max(mrr, inflow, outflow)));
  const lost = churned + contraction;

  const arr = mrr * 12;
  const arpa = customers > 0 ? mrr / customers : null;
  const cac = newCustomers > 0 && sm > 0 ? sm / newCustomers : null;
  const revenueChurnPct = startMrr !== null && startMrr > 0 ? (lost / startMrr) * 100 : null;
  const ltv =
    arpa !== null && revenueChurnPct !== null && revenueChurnPct > 0 ? (arpa * gm) / (revenueChurnPct / 100) : null;
  const ltvCac = ltv !== null && cac !== null && cac > 0 ? ltv / cac : null;
  const payback = cac !== null && arpa !== null && arpa * gm > 0 ? cac / (arpa * gm) : null;
  const quickRatio = flowsKnown && lost > 0 ? (newMrr + expansion) / lost : null;
  const growthPct = startMrr !== null && netNewMrr !== null && startMrr > 0 ? (netNewMrr / startMrr) * 100 : null;
  const nrrBase = startMrr !== null && startMrr > 0 ? 1 + (expansion - lost) / startMrr : null;
  const nrrPct = nrrBase === null ? null : Math.pow(Math.max(0, nrrBase), 12) * 100;
  const burning = given(raw.netBurn) && netBurn > 0;
  const burnMultiple = burning && netNewMrr !== null && netNewMrr > 0 ? netBurn / (netNewMrr * 12) : null;
  const magicNumber = sm > 0 && netNewMrr !== null ? (netNewMrr * 12) / sm : null;

  const metrics: Metric[] = [
    { key: 'arr', label: 'ARR', value: arr, unit: 'money', grade: 'na', benchmark: 'Context for everything else.', formula: 'MRR x 12' },
    {
      key: 'growth',
      label: 'MoM growth',
      value: growthPct,
      unit: 'pct',
      grade: gradeHigh(growthPct, [15, 8, 4]),
      benchmark: 'Early stage: 15%+ is great, 8%+ good.',
      formula: 'Net new MRR / starting MRR',
    },
    {
      key: 'burnMultiple',
      label: 'Burn multiple',
      value: burnMultiple,
      unit: 'x',
      grade: !burning || netNewMrr === null ? 'na' : netNewMrr <= 0 ? 'poor' : gradeLow(burnMultiple, [1, 1.5, 2.5]),
      benchmark: 'Under 1x is great, under 1.5x good, over 2.5x is a red flag.',
      formula: 'Net burn / net new ARR',
    },
    {
      key: 'ltvCac',
      label: 'LTV : CAC',
      value: ltvCac,
      unit: 'x',
      grade: gradeHigh(ltvCac, [5, 3, 1.5]),
      benchmark: '3x or more is the usual bar.',
      formula: '(ARPA x gross margin / monthly revenue churn) / CAC',
    },
    {
      key: 'payback',
      label: 'CAC payback',
      value: payback,
      unit: 'months',
      grade: gradeLow(payback, [6, 12, 18]),
      benchmark: 'Under 12 months is good, under 6 great.',
      formula: 'CAC / (ARPA x gross margin)',
    },
    {
      key: 'quickRatio',
      label: 'Quick ratio',
      value: quickRatio,
      unit: 'x',
      grade: flowsKnown && lost === 0 && newMrr + expansion > 0 ? 'great' : gradeHigh(quickRatio, [4, 2, 1]),
      benchmark: '4x or more is strong growth quality.',
      formula: '(New + expansion MRR) / (churned + contraction MRR)',
    },
    {
      key: 'revenueChurn',
      label: 'Monthly revenue churn',
      value: revenueChurnPct,
      unit: 'pct',
      grade: gradeLow(revenueChurnPct, [1, 2.5, 5]),
      benchmark: 'Under 1% great (enterprise), under 2.5% good (SMB).',
      formula: '(Churned + contraction MRR) / starting MRR',
    },
    {
      key: 'nrr',
      label: 'Net revenue retention (annualized)',
      value: nrrPct,
      unit: 'pct',
      grade: gradeHigh(nrrPct, [120, 100, 85]),
      benchmark: '100%+ means the base grows on its own; 120%+ is great.',
      formula: '(1 + (expansion - churn - contraction) / starting MRR) ^ 12',
    },
    {
      key: 'magicNumber',
      label: 'Magic number',
      value: magicNumber,
      unit: 'x',
      grade: gradeHigh(magicNumber, [1, 0.75, 0.5]),
      benchmark: 'Over 0.75 says sales and marketing spend is working.',
      formula: 'Net new ARR / sales and marketing spend',
    },
    { key: 'cac', label: 'CAC', value: cac, unit: 'money', grade: 'na', benchmark: 'Judge against LTV and payback.', formula: 'Sales and marketing spend / new customers' },
    { key: 'arpa', label: 'ARPA', value: arpa, unit: 'money', grade: 'na', benchmark: 'Sets which sales motion you can afford.', formula: 'MRR / customers' },
    { key: 'ltv', label: 'LTV', value: ltv, unit: 'money', grade: 'na', benchmark: 'Judge against CAC.', formula: 'ARPA x gross margin / monthly revenue churn' },
  ];

  // The inputs each metric is built from; a metric missing any of them has no data.
  const NEEDS: Record<string, NeededInput[]> = {
    growth: FLOWS,
    burnMultiple: [...FLOWS, 'netBurn'],
    ltvCac: ['customers', ...FLOWS, 'newCustomers', 'salesMarketingSpend'],
    payback: ['customers', 'newCustomers', 'salesMarketingSpend'],
    quickRatio: FLOWS,
    revenueChurn: FLOWS,
    nrr: FLOWS,
    magicNumber: [...FLOWS, 'salesMarketingSpend'],
    cac: ['newCustomers', 'salesMarketingSpend'],
    arpa: ['customers'],
    ltv: ['customers', ...FLOWS],
  };
  const needed = new Set<NeededInput>();
  for (const m of metrics) {
    const lacking = missing(...(NEEDS[m.key] ?? []));
    if (lacking.length === 0) continue;
    m.value = null;
    m.grade = 'na';
    m.needs = lacking.map((k) => INPUT_NAMES[k]);
    for (const k of lacking) needed.add(k);
  }

  const insights: string[] = [];
  const by = (key: string): Metric => metrics.find((m) => m.key === key)!;
  const weak = metrics.filter((m) => m.grade === 'poor').map((m) => m.label);
  const strong = metrics.filter((m) => m.grade === 'great').map((m) => m.label);
  if (strong.length > 0) insights.push(`Strong: ${strong.join(', ')}.`);
  if (weak.length > 0) insights.push(`Needs work: ${weak.join(', ')}.`);
  if (by('burnMultiple').grade === 'poor') {
    insights.push(
      (netNewMrr ?? 0) <= 0
        ? 'You are burning cash while MRR is flat or shrinking. Fix retention or cut spend before spending on growth.'
        : 'Each new dollar of ARR costs more than $2.50 of burn. Investors read that as inefficient growth.',
    );
  }
  if (by('ltvCac').grade === 'poor' || by('payback').grade === 'poor') {
    insights.push('Acquisition is not paying back yet. Look at pricing, the channel mix, or churn before scaling spend.');
  }
  if (needed.size > 0) {
    // In the order the inputs appear in the form.
    const names = (Object.keys(INPUT_NAMES) as NeededInput[]).filter((k) => needed.has(k)).map((k) => INPUT_NAMES[k]);
    const list = joinNames(names);
    const n = metrics.filter((m) => m.needs).length;
    insights.push(`${n} ${n === 1 ? 'metric has' : 'metrics have'} no data yet: enter ${list} (0 if there was none) to see ${n === 1 ? 'it' : 'them'}.`);
  }

  return { metrics, startMrr, netNewMrr, insights, currency };
}

/**
 * Human-readable metric value, e.g. "$1.2M", "4.3%", "7.5 mo", "3.07x". Nonsense inputs
 * (a sub-cent CAC against trillions) are capped at the pipeline's 1,000 ceiling:
 * "over 1,000%", "over 1,000x", "over 1,000 mo" (below -1,000 for a negative ratio), never
 * "1199999999999987.75x". The computed value and grade are unchanged.
 */
export function fmtMetric(m: Pick<Metric, 'value' | 'unit'>, currency = 'USD'): string {
  if (m.value === null || !Number.isFinite(m.value)) return '–';
  switch (m.unit) {
    case 'money':
      return fmtMoney(m.value, currency);
    case 'pct':
      return fmtPct(m.value);
    case 'months':
      return fmtRatio(m.value, ' mo', 1);
    default:
      return fmtRatio(m.value, 'x', 2);
  }
}

/** "a", "a and b", "a, b and c": input names in a sentence (some contain "and" themselves). */
export function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
