/**
 * Cofounder equity split (2026-12-26, round 39): split founder equity among cofounders from weighted factor
 * scores (role, commitment, idea, capital scoring 0 to 10), with a monthly vesting schedule (cliff and total
 * months). Planning model, not legal or tax advice.
 *
 * The split:
 * - Each cofounder's points = sum over factors of (factor weight x score); a missing score counts as 0.
 * - factorWeights gives each factor's relative weight (e.g. role 40, commitment 35, idea 25; they need not add
 *   to 100). A factor left out of factorWeights has weight 0. When factorWeights is omitted, every factor that
 *   at least one cofounder scored above 0 gets equal weight 1.
 * - Each cofounder's share is points / total points as a percent, rounded to 0.01% by largest remainder
 *   (`apportion`, 2 decimals): the largest fractional remainders get the leftover hundredths first, ties to the
 *   earlier cofounder in the list. The percentages add up to exactly 100 (basis points to exactly 10000), and
 *   each part moves by less than 0.01 from the exact share. A cofounder's `points` are rounded to 4 decimals and
 *   `totalPoints` is the sum of those rounded points, so a table's Points column adds up to its total.
 *
 * Vesting (shared by every cofounder): nothing vests before `cliffMonths` (default 12); at the cliff month
 * `cliffMonths / totalMonths` of each cofounder's grant vests, then 1/totalMonths each month through
 * `totalMonths` (default 48). The monthly schedule starts at the `startDate` (default today) and runs months 1
 * to totalMonths; each month shows each cofounder's cumulative vested percent of the company (their share x
 * vested fraction, 4 decimals) and the total. Dates use the cap table's `addMonths` (month-end clamping).
 *
 * Names and titles are single-line text: runs of whitespace (newlines, tabs, repeated spaces) collapse to one space,
 * and the ends are trimmed (QA round 41), so every output (text report, Markdown, panel) shows the same name.
 * Read-only: the input is not mutated. Bad input throws an Error naming the field.
 */
import { DATE_MAX, DATE_MIN, addMonths, dayNumber, plausibleDate } from './captable';
import { apportion, fmtNum, fmtPct } from './format';

/** The factors a cofounder is scored on. */
export const COFOUNDER_FACTORS = ['role', 'commitment', 'idea', 'capital'] as const;
export type FounderFactor = (typeof COFOUNDER_FACTORS)[number];

/** Column labels for the factors. */
export const FACTOR_LABELS: Record<FounderFactor, string> = { role: 'Role', commitment: 'Commitment', idea: 'Idea', capital: 'Capital' };

export const MIN_COFOUNDERS = 2;
export const MAX_COFOUNDERS = 12;
/** Each score is from 0 to 10 (fractions allowed, e.g. 7.5). */
export const MAX_COFOUNDER_SCORE = 10;
/** Each factor weight is from 0 to 1000; weights are relative and need not add to 100. */
export const MAX_FACTOR_WEIGHT = 1000;
export const DEFAULT_CLIFF_MONTHS = 12;
export const DEFAULT_TOTAL_MONTHS = 48;
export const MAX_VESTING_MONTHS = 120;

/** One cofounder to score: name, optional title (e.g. "CEO") and factor scores (0 to 10; missing = 0). */
export interface CofounderScoreInput {
  name: string;
  title?: string;
  scores?: Partial<Record<FounderFactor, number>>;
}

/** Vesting terms shared by all cofounders. Defaults: 12-month cliff, 48-month period, starting today. */
export interface CofounderVestingInput {
  /** YYYY-MM-DD vesting starts. Default the `today` option, else today (local). */
  startDate?: string;
  /** Whole months before anything vests (0 to MAX_VESTING_MONTHS; 0 = no cliff). Default 12. */
  cliffMonths?: number;
  /** Whole vesting period in months (1 to MAX_VESTING_MONTHS). Default 48. */
  totalMonths?: number;
}

/** The input of `cofounderSplit`. */
export interface CofounderSplitInput {
  /** 2 to MAX_COFOUNDERS cofounders, in the order ties are broken. */
  cofounders: readonly CofounderScoreInput[];
  /** Relative weight of each factor (0 to MAX_FACTOR_WEIGHT). Omitted: equal weight across the scored factors. */
  factorWeights?: Partial<Record<FounderFactor, number>>;
  vesting?: CofounderVestingInput;
}

/** `today` (YYYY-MM-DD) is the default vesting start date when the input gives none; default today (local). */
export interface CofounderSplitOptions {
  today?: string;
}

/** A factor that counts in the split: its weight and that weight as a percent of the total. */
export interface CofounderFactorWeight {
  factor: FounderFactor;
  weight: number;
  /** The weight as a percent of the total weight (2 decimals). */
  weightPct: number;
}

/** One cofounder's result: scores, weighted points and share of the company. */
export interface CofounderAllocation {
  name: string;
  title: string | null;
  /** Every factor's score (0 where not given). */
  scores: Record<FounderFactor, number>;
  /** Weighted points: sum of (factor weight x score), 4 decimals. */
  points: number;
  /** Share of the company in percent, 2 decimals; the percentages add up to exactly 100. */
  percentage: number;
  /** Share in hundredths of a percent (an integer); sums to exactly 10000. */
  basisPoints: number;
}

/** The vesting terms the schedule uses. */
export interface CofounderVesting {
  /** YYYY-MM-DD vesting starts (month 0). */
  startDate: string;
  cliffMonths: number;
  totalMonths: number;
  /** YYYY-MM-DD the cliff vests (startDate + cliffMonths); null when cliffMonths is 0 (no cliff). */
  cliffDate: string | null;
  /** First date anything vests: the cliff date, or month 1 without a cliff. */
  firstVestDate: string;
  /** YYYY-MM-DD the whole grant is vested (startDate + totalMonths). */
  fullyVestedDate: string;
}

/** One cofounder's cumulative vested percent of the company in a month of the schedule. */
export interface CofounderVestedMonth {
  name: string;
  /** Cumulative vested percent of the company on this date (share x vested fraction, 4 decimals). */
  vestedPct: number;
}

/** One month of the monthly vesting schedule (months 1 to totalMonths). */
export interface CofounderVestingMonth {
  /** Month number from the start date, 1 to totalMonths. */
  month: number;
  /** YYYY-MM-DD this month's vesting date (addMonths(startDate, month)). */
  date: string;
  /** Whole months vested by this date: 0 before the cliff, then min(month, totalMonths). */
  vestedMonths: number;
  /** Fraction of each grant vested by this date: vestedMonths / totalMonths (6 decimals). */
  vestedFraction: number;
  /** Each cofounder's cumulative vested percent of the company (4 decimals). */
  cofounders: CofounderVestedMonth[];
  /** Total percent of the company vested on this date: the sum of the rounded cofounder values (4 decimals). */
  totalVestedPct: number;
}

/** The result of `cofounderSplit`. */
export interface CofounderSplitResult {
  cofounders: CofounderAllocation[];
  /** Sum of the cofounders' weighted points, 4 decimals. */
  totalPoints: number;
  /** The factors that count, in canonical order (role, commitment, idea, capital), with weight > 0. */
  factorWeights: CofounderFactorWeight[];
  vesting: CofounderVesting;
  /** Months 1 to totalMonths. */
  schedule: CofounderVestingMonth[];
  warnings: string[];
}

const round = (n: number, digits: number): number => {
  const u = 10 ** digits;
  return Math.round(n * u) / u || 0;
};

/** A number as compact text: 40, 2.5, 0.25 (no trailing zeros); a positive weight too small for 6 decimals reads "<0.000001", not 0. */
const trimNum = (n: number): string => {
  const s = n.toFixed(6);
  const t = s.includes('.') ? s.replace(/0+$/, '').replace(/[.]$/, '') : s;
  return n > 0 && t === '0' ? '<0.000001' : t;
};

/**
 * A factor weight as the report, the Markdown document and the Founder split panel write it: a whole number grouped
 * (1,000), a fraction to 6 decimals without trailing zeros (0.001); a positive weight too small for 6 decimals
 * reads "<0.000001", not "0" (QA round 40/41).
 */
export function fmtFactorWeight(n: number): string {
  return Number.isInteger(n) ? fmtNum(n) : trimNum(n);
}

/**
 * A factor's share of the total weight as the report, the Markdown document and the Founder split panel write it:
 * "40%"; a positive weight whose share rounds to 0.00% reads "<0.01%", not "0%" (QA round 40/41).
 */
export function fmtFactorWeightPct(f: Pick<CofounderFactorWeight, 'weight' | 'weightPct'>): string {
  return f.weight > 0 && f.weightPct === 0 ? '<0.01%' : fmtPct(f.weightPct, 2);
}

/** Today in the local timezone, as FounderKit dates everything. */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const isFactor = (key: string): key is FounderFactor => (COFOUNDER_FACTORS as readonly string[]).includes(key);
const factorList = COFOUNDER_FACTORS.join(', ');

/**
 * A name or title as single-line text: runs of whitespace (newlines, tabs, repeated spaces) collapse to one space
 * and the ends are trimmed, so a name with a line break cannot split a table row in the text report (QA round 41).
 */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * Split founder equity among cofounders from weighted factor scores, with vesting (cliff months, total months)
 * and a monthly vesting schedule. See the file comment for the model; bad input throws an Error. Read-only.
 */
export function cofounderSplit(input: CofounderSplitInput, options: CofounderSplitOptions = {}): CofounderSplitResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error(`Pass cofounders: a list of ${MIN_COFOUNDERS} to ${MAX_COFOUNDERS} cofounders with names and factor scores.`);
  const rawList: unknown = input.cofounders;
  if (!Array.isArray(rawList)) throw new Error(`cofounders must be a list of ${MIN_COFOUNDERS} to ${MAX_COFOUNDERS} cofounders.`);
  if (rawList.length < MIN_COFOUNDERS) throw new Error(`Give at least ${MIN_COFOUNDERS} cofounders (got ${rawList.length}).`);
  if (rawList.length > MAX_COFOUNDERS) throw new Error(`At most ${MAX_COFOUNDERS} cofounders can be split at once (got ${rawList.length}).`);

  type Parsed = { name: string; title: string | null; scores: Record<FounderFactor, number>; given: Set<FounderFactor> };
  const cofounders: Parsed[] = [];
  const seen = new Set<string>();
  rawList.forEach((raw: unknown, i: number) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`cofounders[${i}] must be an object with a name and scores.`);
    const c = raw as Record<string, unknown>;
    const name = typeof c.name === 'string' ? oneLine(c.name) : '';
    if (name === '' || name.length > 80) throw new Error(`cofounders[${i}].name must be a name (1 to 80 characters).`);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Cofounder names must be unique: "${name}" appears twice.`);
    seen.add(key);
    let title: string | null = null;
    if (c.title !== undefined) {
      const t = typeof c.title === 'string' ? oneLine(c.title) : '';
      if (t === '' || t.length > 60) throw new Error(`cofounders[${i}].title must be 1 to 60 characters (a role or title such as "CEO").`);
      title = t;
    }
    const scores: Record<FounderFactor, number> = { role: 0, commitment: 0, idea: 0, capital: 0 };
    const given = new Set<FounderFactor>();
    if (c.scores !== undefined) {
      if (c.scores === null || typeof c.scores !== 'object' || Array.isArray(c.scores)) throw new Error(`cofounders[${i}].scores must be an object of factor scores (${factorList}).`);
      for (const [k, v] of Object.entries(c.scores as Record<string, unknown>)) {
        if (v === undefined) continue;
        if (!isFactor(k)) throw new Error(`cofounders[${i}].scores: unknown factor "${k}". Valid factors: ${factorList}.`);
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_COFOUNDER_SCORE) {
          throw new Error(`cofounders[${i}].scores.${k} must be a number from 0 to ${MAX_COFOUNDER_SCORE}; got ${String(v)}.`);
        }
        scores[k] = v;
        given.add(k);
      }
    }
    cofounders.push({ name, title, scores, given });
  });

  // Factor weights: given (relative; omitted factors weigh 0), or equal (1) across the factors someone scored > 0.
  const factors = [...COFOUNDER_FACTORS];
  const hasPositive = (f: FounderFactor): boolean => cofounders.some((c) => c.scores[f] > 0);
  const weights: Record<FounderFactor, number> = { role: 0, commitment: 0, idea: 0, capital: 0 };
  const explicitWeights = input.factorWeights !== undefined && input.factorWeights !== null;
  if (explicitWeights) {
    const fw = input.factorWeights as unknown;
    if (typeof fw !== 'object' || Array.isArray(fw)) throw new Error(`factorWeights must be an object of factor weights (${factorList}).`);
    for (const [k, v] of Object.entries(fw as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (!isFactor(k)) throw new Error(`factorWeights: unknown factor "${k}". Valid factors: ${factorList}.`);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_FACTOR_WEIGHT) {
        throw new Error(`factorWeights.${k} must be a number from 0 to ${MAX_FACTOR_WEIGHT}; got ${String(v)}.`);
      }
      weights[k] = v;
    }
    if (!factors.some((f) => weights[f] > 0)) throw new Error('factorWeights must give at least one factor a weight more than 0.');
  } else {
    for (const f of factors) weights[f] = hasPositive(f) ? 1 : 0;
    if (!factors.some((f) => weights[f] > 0)) throw new Error(`At least one cofounder needs a score for a factor (${factorList}).`);
  }
  const totalWeight = factors.reduce((s, f) => s + weights[f], 0);

  // Score warnings, one pass in factor order: a weighted factor nobody scored, a scored factor left out of
  // explicit factorWeights, and cofounders missing a weighted factor's score.
  const warnings: string[] = [];
  for (const f of factors) {
    const w = weights[f];
    const scored = hasPositive(f);
    if (w > 0 && !scored) warnings.push(`Factor "${f}" has weight ${trimNum(w)}, but no cofounder scored it; it does not affect the split.`);
    if (w === 0 && scored && explicitWeights) warnings.push(`Some cofounders scored "${f}", but factorWeights gives it no weight; those scores are ignored.`);
    if (w > 0 && scored) {
      const missing = cofounders.filter((c) => !c.given.has(f)).map((c) => c.name);
      if (missing.length) warnings.push(`No ${f} score for ${missing.join(', ')} (counted as 0).`);
    }
  }

  // Weighted points, then shares by largest remainder to 0.01% (exactly 100%).
  const rawPoints = cofounders.map((c) => factors.reduce((s, f) => s + weights[f] * c.scores[f], 0));
  const rawTotal = rawPoints.reduce((a, b) => a + b, 0);
  if (!(rawTotal > 0)) throw new Error('At least one cofounder needs a positive score for a weighted factor.');
  const shares = apportion(rawPoints.map((p) => (p / rawTotal) * 100), 2);
  const basisPoints = shares.map((s) => Math.round(s * 100));
  const allocations: CofounderAllocation[] = cofounders.map((c, i) => ({
    name: c.name,
    title: c.title,
    scores: c.scores,
    points: round(rawPoints[i]!, 4),
    percentage: shares[i]!,
    basisPoints: basisPoints[i]!,
  }));
  // The total is the sum of the cofounders' points as returned (4 decimals each), so the table's Points column
  // adds up to its Total row (QA round 40; rates and shares are computed from the exact raw points above).
  const totalPoints = round(allocations.reduce((s, a) => s + a.points, 0), 4);

  // Vesting terms and the monthly schedule.
  const rawVest = input.vesting === undefined || input.vesting === null ? {} : (input.vesting as unknown);
  if (typeof rawVest !== 'object' || Array.isArray(rawVest)) throw new Error('vesting must be an object with optional startDate, cliffMonths and totalMonths.');
  const vest = rawVest as Record<string, unknown>;
  let startDate: string;
  if (vest.startDate === undefined || vest.startDate === null) startDate = options.today ?? todayLocal();
  else startDate = vest.startDate as string;
  if (typeof startDate !== 'string' || dayNumber(startDate) === null) throw new Error(`vesting.startDate must be a real YYYY-MM-DD calendar date; got "${String(startDate)}".`);
  startDate = startDate.trim();
  if (!plausibleDate(startDate)) throw new Error(`vesting.startDate must be from ${DATE_MIN} to ${DATE_MAX}; got ${startDate}.`);
  const wholeMonths = (value: unknown, what: string, lo: number): number => {
    if (value === undefined || value === null) return -1;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < lo || value > MAX_VESTING_MONTHS) {
      throw new Error(`vesting.${what} must be a whole number from ${lo} to ${MAX_VESTING_MONTHS}; got ${String(value)}.`);
    }
    return value as number;
  };
  const cliffRaw = wholeMonths(vest.cliffMonths, 'cliffMonths', 0);
  const totalRawMonths = wholeMonths(vest.totalMonths, 'totalMonths', 1);
  const cliffMonths = cliffRaw === -1 ? DEFAULT_CLIFF_MONTHS : cliffRaw;
  const totalMonths = totalRawMonths === -1 ? DEFAULT_TOTAL_MONTHS : totalRawMonths;
  if (cliffMonths > totalMonths) throw new Error(`vesting.cliffMonths (${cliffMonths}) cannot be more than vesting.totalMonths (${totalMonths}).`);
  const cliffDate = cliffMonths > 0 ? addMonths(startDate, cliffMonths) : null;
  const vesting: CofounderVesting = {
    startDate,
    cliffMonths,
    totalMonths,
    cliffDate,
    firstVestDate: addMonths(startDate, Math.max(1, cliffMonths)),
    fullyVestedDate: addMonths(startDate, totalMonths),
  };

  // Split warnings (cofounder order): 0%, a 50% stake, 85% or more, under 5%.
  const dominated = cofounders.length > 1;
  if (cofounders.length === 2 && basisPoints[0] === 5000 && basisPoints[1] === 5000) {
    warnings.push("50/50 split: equal partners can deadlock; agree a tie-breaker in your founders' agreement.");
  } else {
    for (const a of allocations) {
      if (a.basisPoints === 5000) warnings.push(`${a.name} holds exactly 50%: agree a tie-breaker in case of a deadlock.`);
    }
  }
  for (const [i, a] of allocations.entries()) {
    if (a.basisPoints === 0) {
      // Positive points can still be under 0.01% of the total: say so, rather than "no points" (QA round 40).
      warnings.push(
        rawPoints[i]! > 0
          ? `${a.name} gets 0%: their points are positive, but their share is under 0.01% and rounds to 0.00%.`
          : `${a.name} gets 0%: no points from the weighted factors.`,
      );
    }
    if (dominated && a.percentage >= 85) {
      warnings.push(`${a.name} holds ${a.percentage.toFixed(2)}%: the other cofounders together hold ${(100 - a.percentage).toFixed(2)}% (under 15%); check the split reflects what each will contribute.`);
    }
    if (a.basisPoints > 0 && a.percentage < 5) {
      warnings.push(`${a.name} holds ${a.percentage.toFixed(2)}%: under 5% is a small founder stake; consider whether they are a cofounder or an early employee with options.`);
    }
  }

  // Vesting warnings.
  if (cliffMonths === 0) warnings.push('No cliff: equity starts vesting in month 1; a 12-month cliff is the common default.');
  if (cliffMonths === totalMonths) warnings.push(`The cliff equals the vesting period: all equity vests at once on ${vesting.cliffDate}.`);
  if (totalMonths < 12) warnings.push(`The ${totalMonths}-month vesting period is shorter than the typical 4 years (48 months).`);

  // Monthly vesting schedule: months 1 to totalMonths, cumulative vested % of the company per cofounder.
  const schedule: CofounderVestingMonth[] = [];
  for (let month = 1; month <= totalMonths; month++) {
    const vestedMonths = month < cliffMonths ? 0 : Math.min(month, totalMonths);
    const vested = allocations.map((a) => ({ name: a.name, vestedPct: round((a.basisPoints * vestedMonths) / totalMonths / 100, 4) }));
    schedule.push({
      month,
      date: addMonths(startDate, month),
      vestedMonths,
      vestedFraction: round(vestedMonths / totalMonths, 6),
      cofounders: vested,
      totalVestedPct: round(vested.reduce((s, v) => s + v.vestedPct, 0), 4),
    });
  }

  const factorWeights: CofounderFactorWeight[] = factors
    .filter((f) => weights[f] > 0)
    .map((f) => ({ factor: f, weight: weights[f], weightPct: round((weights[f] / totalWeight) * 100, 2) }));

  return {
    cofounders: allocations,
    totalPoints,
    factorWeights,
    vesting,
    schedule,
    warnings,
  };
}

/**
 * Text for Markdown: runs of whitespace collapse, `& < >` become entities (no raw HTML or script), and Markdown
 * punctuation that can change meaning (`\ ` ` * _ [ ] | ~ #`) is backslash-escaped, so a cofounder named
 * `Acme *Labs* [Inc.]` renders literally.
 */
function mdText(s: unknown): string {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_[\]|~#])/g, '\\$1');
}

/** A number as the split report writes it: whole numbers grouped (2,130), fractions to 4 decimals without trailing zeros. */
const mdNum = (n: number): string => (Number.isInteger(n) ? fmtNum(n) : String(Number(n.toFixed(4))));

/**
 * The cofounder equity split as a Markdown document: the split table (title, each weighted factor's score, points
 * and share; the total 100.00%), the factor weights, the vesting terms and dates, the monthly vesting schedule
 * (cumulative % of the company vested per cofounder) and the warnings. No new math: every number is printed from
 * `cofounderSplit`'s result; a positive factor weight too small to print reads `<0.000001` and its share `<0.01%`,
 * as in the text report (QA round 41). Names, titles and warnings are Markdown-escaped; read-only and
 * deterministic.
 */
export function cofounderSplitMarkdown(r: CofounderSplitResult): string {
  const lines: string[] = [];
  const factors = r.factorWeights.map((f) => f.factor);
  lines.push('# Cofounder equity split', '');
  lines.push('Planning model, not legal or tax advice.', '');

  lines.push('## Split', '');
  lines.push(`| Cofounder | Title | ${factors.map((f) => FACTOR_LABELS[f]).join(' | ')} | Points | Share |`);
  lines.push(`|---|---|${factors.map(() => '---:').join('|')}|---:|---:|`);
  for (const c of r.cofounders) {
    const cells = [mdText(c.name), c.title === null ? '–' : mdText(c.title), ...factors.map((f) => mdNum(c.scores[f])), mdNum(c.points), `${c.percentage.toFixed(2)}%`];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push(`| ${['**Total**', '', ...factors.map(() => ''), mdNum(r.totalPoints), '**100.00%**'].join(' | ')} |`);
  lines.push('');
  lines.push('Points = factor weight x score (scores 0 to 10; a missing score counts as 0). Shares are rounded to 0.01% by largest remainder (ties go to the earlier cofounder), so they add up to exactly 100.00%.', '');

  lines.push('## Factor weights', '');
  lines.push('| Factor | Weight | Share of total weight |', '|---|---:|---:|');
  for (const f of r.factorWeights) lines.push(`| ${FACTOR_LABELS[f.factor]} | ${fmtFactorWeight(f.weight)} | ${fmtFactorWeightPct(f)} |`);
  lines.push('');
  lines.push('Weights are relative; a factor left out has weight 0.', '');

  const v = r.vesting;
  lines.push('## Vesting', '');
  lines.push(`- Start date: ${v.startDate}`);
  lines.push(v.cliffMonths > 0 ? `- Cliff: ${v.cliffMonths} months (cliff date ${v.cliffDate})` : '- Cliff: none');
  lines.push(`- Vesting period: ${v.totalMonths} months (fully vested ${v.fullyVestedDate})`);
  lines.push(
    v.cliffMonths > 0
      ? `- Nothing vests before the cliff; at the cliff ${v.cliffMonths}/${v.totalMonths} of each grant vests, then 1/${v.totalMonths} each month.`
      : `- 1/${v.totalMonths} of each grant vests each month; first vest ${v.firstVestDate}.`,
    '',
  );

  lines.push('## Monthly vesting schedule', '');
  lines.push('Cumulative percent of the company vested on each date.', '');
  lines.push(`| Month | Date | ${r.cofounders.map((c) => mdText(c.name)).join(' | ')} | Total |`);
  lines.push(`|---:|---|${r.cofounders.map(() => '---:').join('|')}|---:|`);
  for (const m of r.schedule) {
    lines.push(`| ${m.month} | ${m.date} | ${m.cofounders.map((c) => fmtPct(c.vestedPct, 4)).join(' | ')} | ${fmtPct(m.totalVestedPct, 4)} |`);
  }
  lines.push('');

  if (r.warnings.length) {
    lines.push('## Warnings', '');
    for (const w of r.warnings) lines.push(`- ${mdText(w)}`);
    lines.push('');
  }

  lines.push('---', '', '*Planning model, not legal or tax advice.*', '');
  return lines.join('\n');
}
