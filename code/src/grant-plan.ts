/**
 * Equity grant planner (2026-12-28, round 47): plan option grants for planned hires or a grant plan against the
 * saved cap table. Read-only; a planning model, not legal or tax advice.
 *
 * The plan is modelled through the same cap table model as `cap_table_modeler` (`computeCapTable` /
 * `capTableDiff`, no separate math):
 * - Each planned grant is added to the saved option grants (`optionGrants`), so every new grant counts as fully
 *   diluted from the start. Grants use the saved cap table's priced round (and its pool top-up) as it stands;
 *   later rounds and term sheets are not modelled.
 * - The planned shares come out of the unissued option pool: `optionPoolAvailable` falls by the shares granted
 *   before the saved round's close (a grant marked `afterRound` comes out of the post-round pool, as in
 *   `computeCapTable`; with no priced round it is a grant today). When the plan is larger than the pool, the
 *   pool floors at 0 and the shortfall adds shares to the fully diluted total, diluting existing holders; when a
 *   saved round sizes the pool to a percent of post-money, the round tops the pool up again and that top-up
 *   dilutes existing holders too. Both effects come straight from `capTableDiff`'s totals.
 * - A grant is given as `shares` (whole shares above 0) or as `pct`, a percent of the saved cap table's fully
 *   diluted shares before the plan (`computeCapTable(...).totalAfter`), converted to whole shares by rounding
 *   (0.5 up); the resulting percent of fully diluted before and after the plan is reported beside it.
 * - A saved cap table that lists plain `optionsGranted` with no `optionGrants` keeps them: they are carried as one
 *   grant without vesting at strike 0, so adding the plan does not drop them from the fully diluted total.
 * - Vesting is the same monthly vesting as `vesting_schedule` (`vestingSchedule` / `vestedShares`, no separate
 *   vesting math): 1/totalMonths vests each month from grantDate, nothing before the cliff, the first
 *   cliffMonths vest on the cliff date, vested shares rounded down; measured at `asOf` (default today). The plan
 *   defaults are a 48-month period with a 12-month cliff starting at `asOf`; a grant or the plan's `vesting` can
 *   override them; totalMonths 0 means no vesting (all shares vested, no schedule).
 * - Strike price: the grant's `strikePrice`, else the plan's `strikePrice`, else the saved priced round's price
 *   per share, else 0. Strike does not change share counts or ownership.
 *
 * Names are single-line text (runs of whitespace collapse to one space, ends trimmed). Read-only: the saved
 * input is not mutated. Bad input throws an Error naming the field.
 */
import {
  DATE_MAX,
  DATE_MIN,
  HOLDER_KINDS,
  addMonths,
  capTableDiff,
  computeCapTable,
  dayNumber,
  plausibleDate,
  vestingSchedule,
  type CapTableDiff,
  type CapTableInput,
  type HolderKind,
  type OptionGrant,
  type VestingEvent,
} from './captable';
import { fmtNum } from './format';

/** Most planned grants one call can price. */
export const MAX_PLAN_GRANTS = 50;
/** Default vesting period of a planned grant, in months (4 years). */
export const DEFAULT_GRANT_TOTAL_MONTHS = 48;
/** Default cliff of a planned grant, in months (1 year). */
export const DEFAULT_GRANT_CLIFF_MONTHS = 12;
/** Longest vesting period or cliff accepted, in months (as in `computeCapTable`). */
export const MAX_GRANT_VESTING_MONTHS = 600;
/** Most shares one planned grant can hold. */
export const MAX_GRANT_SHARES = 1e13;
/** Highest strike price accepted, in the currency. */
export const MAX_GRANT_STRIKE = 1e12;

/** One planned grant: the hire or holder, its shares or a percent of fully diluted shares, and any overrides. */
export interface PlannedGrantInput {
  /** The planned hire or holder label, e.g. "CTO" or "Senior engineer". */
  name: string;
  /** Whole shares to grant (above 0). Give `shares` or `pct`, not both. */
  shares?: number;
  /** Percent of the saved cap table's fully diluted shares before the plan (above 0 to 100). Give `shares` or `pct`, not both. */
  pct?: number;
  /** Exercise (strike) price per share. Default: the plan's strikePrice, else the saved round's price per share, else 0. */
  strikePrice?: number;
  /** YYYY-MM-DD vesting starts. Default: the plan's grantDate, else `asOf`. */
  grantDate?: string;
  /** Vesting period in months, 0 to 600; 0 = no vesting (all shares vested). Default: the plan's totalMonths, else 48. */
  totalMonths?: number;
  /** Cliff in months, 0 to totalMonths (default 0 when totalMonths is 0, else the plan's cliffMonths, else 12). */
  cliffMonths?: number;
  /** Kind of the common row an exercise creates. Default 'employee'. */
  kind?: HolderKind;
  /** true = granted after the saved priced round closes, out of the post-round pool. Default false. */
  afterRound?: boolean;
}

/** Vesting defaults shared by the planned grants. */
export interface PlannedGrantVestingInput {
  /** YYYY-MM-DD vesting starts. Default `asOf`. */
  grantDate?: string;
  /** Vesting period in months, 0 to 600 (0 = no vesting). Default 48. */
  totalMonths?: number;
  /** Cliff in months, 0 to totalMonths. Default 12 (0 when totalMonths is 0). */
  cliffMonths?: number;
}

/** The input of `planOptionGrants`. */
export interface EquityGrantPlanInput {
  /** 1 to MAX_PLAN_GRANTS planned grants. */
  grants: readonly PlannedGrantInput[];
  /** Vesting defaults for the grants (each grant can override grantDate, totalMonths and cliffMonths). */
  vesting?: PlannedGrantVestingInput;
  /** Strike price for every grant that does not give its own. */
  strikePrice?: number;
  /** YYYY-MM-DD vesting is measured at (and the default grant date). Default the `today` option, else today. */
  asOf?: string;
}

/** `today` (YYYY-MM-DD) is the default as-of date and grant date when the input gives neither. */
export interface EquityGrantPlanOptions {
  today?: string;
}

/** One planned grant as priced on the what-if cap table. */
export interface PlannedGrantOutcome {
  /** Grant id on the what-if cap table (plan-1, plan-2, ...). */
  id: string;
  /** The planned hire or holder label. */
  holder: string;
  kind: HolderKind;
  /** Shares granted (whole shares; from `pct` by rounding when pct was given). */
  shares: number;
  /** The requested percent of fully diluted shares when `pct` was given; null when `shares` was given. */
  requestedPct: number | null;
  /** Shares as a percent of the saved cap table's fully diluted shares before the plan (4 decimals). */
  pctOfFullyDiluted: number;
  /** Shares as a percent of fully diluted shares after the plan (4 decimals). */
  pctAfter: number;
  strikePrice: number;
  /** Granted after the saved priced round closes (false when before the round or no round is saved). */
  afterRound: boolean;
  /** Vesting terms from `vestingSchedule`; grantDate, totalMonths and cliffMonths are null when the grant has no vesting. */
  grantDate: string | null;
  totalMonths: number | null;
  cliffMonths: number | null;
  /** YYYY-MM-DD the cliff vests (grantDate + cliffMonths); null without a cliff or vesting. */
  cliffDate: string | null;
  /** Vested shares at `asOf` (all shares when the grant has no vesting). */
  vestedAtAsOf: number;
  /** Shares not vested at `asOf` (0 when the grant has no vesting). */
  unvestedAtAsOf: number;
  /** The vesting dates from the cliff (or month 1 without a cliff) through the end of the period; [] when not time-based. */
  schedule: VestingEvent[];
}

/** What the plan costs the unissued option pool and what the pool looks like after it. */
export interface EquityGrantPlanPool {
  /** Unissued option pool on the saved cap table as modelled (after its priced round and top-up; 0 when none). */
  before: number;
  /** Shares the plan grants (the plan's cost against the pool). */
  used: number;
  /** Unissued option pool after the plan as modelled (0 when none is left). */
  after: number;
  /** Shares the plan grants beyond the pool before the plan (0 when the pool covers it). */
  shortfall: number;
  /** true when the pool before the plan covers every planned share (shortfall is 0). */
  sufficient: boolean;
  /** Shares used as a percent of the pool before the plan (2 decimals); null when the pool is 0. */
  pctUsed: number | null;
  /** Unissued pool before the plan as a percent of fully diluted shares before it (2 decimals). */
  pctBefore: number;
  /** Unissued pool after the plan as a percent of fully diluted shares after it (2 decimals). */
  pctAfter: number;
}

/** The result of `planOptionGrants`: the cap table diff (before/after, holders, added, removed, totals) plus the pool and grants. */
export interface EquityGrantPlan extends CapTableDiff {
  /** YYYY-MM-DD vesting is measured at. */
  asOf: string;
  currency: string;
  pool: EquityGrantPlanPool;
  grants: PlannedGrantOutcome[];
  /** Total planned shares (the sum of grants[].shares). */
  totalShares: number;
  /** Total planned shares as a percent of fully diluted shares before the plan (4 decimals). */
  pctOfFullyDiluted: number;
  /** Total planned shares as a percent of fully diluted shares after the plan (4 decimals). */
  pctAfter: number;
  warnings: string[];
}

/** Today in the local timezone, as FounderKit dates everything. */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const round2 = (n: number): number => Math.round(n * 100) / 100 || 0;
const round4 = (n: number): number => Math.round(n * 10000) / 10000 || 0;

/** A name as single-line text: runs of whitespace collapse to one space and the ends are trimmed. */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

const isKind = (k: string): k is HolderKind => (HOLDER_KINDS as readonly string[]).includes(k);

function optionalDate(value: unknown, what: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || dayNumber(value) === null) throw new Error(`${what} must be a real YYYY-MM-DD calendar date; got "${String(value)}".`);
  const date = value.trim();
  if (!plausibleDate(date)) throw new Error(`${what} must be from ${DATE_MIN} to ${DATE_MAX}; got ${date}.`);
  return date;
}

function optionalMonths(value: unknown, what: string, lo: number): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < lo || value > MAX_GRANT_VESTING_MONTHS) {
    throw new Error(`${what} must be a whole number from ${lo} to ${MAX_GRANT_VESTING_MONTHS}; got ${String(value)}.`);
  }
  return value;
}

function optionalStrike(value: unknown, what: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_GRANT_STRIKE) {
    throw new Error(`${what} must be a number from 0 to ${MAX_GRANT_STRIKE}; got ${String(value)}.`);
  }
  return value;
}

type ParsedGrant = {
  name: string;
  shares: number | null;
  pct: number | null;
  strikePrice: number | undefined;
  grantDate: string | undefined;
  totalMonths: number | undefined;
  cliffMonths: number | undefined;
  kind: HolderKind;
  afterRound: boolean;
  vestingTotal: number;
  vestingCliff: number;
};

type ResolvedGrant = ParsedGrant & {
  id: string;
  shares: number;
  strikePrice: number;
  vestingDate: string;
};

/**
 * Plan option grants for planned hires against the saved cap table: each grant's shares (or percent of fully
 * diluted shares), its vesting at `asOf`, what the plan costs the unissued option pool, and what it does to the
 * saved cap table (before and after ownership, through `capTableDiff` / `computeCapTable`). See the file comment
 * for the model; bad input throws an Error naming the field. Read-only: `saved` is not mutated.
 */
export function planOptionGrants(saved: CapTableInput, input: EquityGrantPlanInput, options: EquityGrantPlanOptions = {}): EquityGrantPlan {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`Pass grants: a list of 1 to ${MAX_PLAN_GRANTS} planned option grants (name, and shares or pct).`);
  }
  const rawList: unknown = input.grants;
  if (!Array.isArray(rawList)) throw new Error(`grants must be a list of 1 to ${MAX_PLAN_GRANTS} planned option grants.`);
  if (rawList.length < 1) throw new Error('Give at least 1 planned grant.');
  if (rawList.length > MAX_PLAN_GRANTS) throw new Error(`At most ${MAX_PLAN_GRANTS} planned grants can be planned at once (got ${rawList.length}).`);

  // As-of date: the measurement date for vesting and the default grant date.
  let asOf: string;
  if (input.asOf === undefined || input.asOf === null) asOf = options.today ?? todayLocal();
  else {
    if (typeof input.asOf !== 'string' || dayNumber(input.asOf) === null) throw new Error('asOf must be a YYYY-MM-DD date.');
    if (!plausibleDate(input.asOf)) throw new Error(`asOf ${input.asOf.trim()} is outside ${DATE_MIN} to ${DATE_MAX}. Check the year.`);
    asOf = input.asOf.trim();
  }

  // Plan-level vesting defaults and strike.
  const rawVest: unknown = input.vesting === undefined || input.vesting === null ? {} : input.vesting;
  if (typeof rawVest !== 'object' || Array.isArray(rawVest)) throw new Error('vesting must be an object with optional grantDate, totalMonths and cliffMonths.');
  const vest = rawVest as Record<string, unknown>;
  const planGrantDate = optionalDate(vest.grantDate, 'vesting.grantDate');
  const planTotal = optionalMonths(vest.totalMonths, 'vesting.totalMonths', 0);
  const planCliff = optionalMonths(vest.cliffMonths, 'vesting.cliffMonths', 0);
  if (planCliff !== undefined && planCliff > 0 && planTotal === 0) {
    throw new Error('vesting.cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.');
  }
  if (planCliff !== undefined && planTotal !== undefined && planCliff > planTotal) {
    throw new Error(`vesting.cliffMonths (${planCliff}) cannot be more than vesting.totalMonths (${planTotal}).`);
  }
  const planStrike = optionalStrike(input.strikePrice, 'strikePrice');

  // Parse and validate every grant; pct is turned into shares once the saved cap table's fully diluted count is known.
  const parsed: ParsedGrant[] = rawList.map((raw: unknown, i: number) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`grants[${i}] must be an object with a name and shares or pct.`);
    const g = raw as Record<string, unknown>;
    const name = typeof g.name === 'string' ? oneLine(g.name) : '';
    if (name === '' || name.length > 80) throw new Error(`grants[${i}].name must be a name (1 to 80 characters).`);
    let shares: number | null = null;
    if (g.shares !== undefined && g.shares !== null) {
      if (typeof g.shares !== 'number' || !Number.isInteger(g.shares) || g.shares < 1 || g.shares > MAX_GRANT_SHARES) {
        throw new Error(`grants[${i}].shares must be a whole number of shares from 1 to ${fmtNum(MAX_GRANT_SHARES)}; got ${String(g.shares)}.`);
      }
      shares = g.shares;
    }
    let pct: number | null = null;
    if (g.pct !== undefined && g.pct !== null) {
      if (typeof g.pct !== 'number' || !Number.isFinite(g.pct) || g.pct <= 0 || g.pct > 100) {
        throw new Error(`grants[${i}].pct must be a number more than 0 and at most 100; got ${String(g.pct)}.`);
      }
      pct = g.pct;
    }
    if (shares !== null && pct !== null) throw new Error(`grants[${i}]: give shares or pct, not both.`);
    if (shares === null && pct === null) throw new Error(`grants[${i}]: give shares or pct (a percent of fully diluted shares).`);
    const strikePrice = optionalStrike(g.strikePrice, `grants[${i}].strikePrice`);
    if (g.afterRound !== undefined && g.afterRound !== null && typeof g.afterRound !== 'boolean') {
      throw new Error(`grants[${i}].afterRound must be true or false.`);
    }
    let kind: HolderKind = 'employee';
    if (g.kind !== undefined && g.kind !== null) {
      if (typeof g.kind !== 'string' || !isKind(g.kind)) throw new Error(`grants[${i}].kind must be founder, investor, employee, advisor or other.`);
      kind = g.kind;
    }
    const grantDate = optionalDate(g.grantDate, `grants[${i}].grantDate`);
    const totalMonths = optionalMonths(g.totalMonths, `grants[${i}].totalMonths`, 0);
    const cliffMonths = optionalMonths(g.cliffMonths, `grants[${i}].cliffMonths`, 0);
    const total = totalMonths ?? planTotal ?? DEFAULT_GRANT_TOTAL_MONTHS;
    // A grant with no vesting (totalMonths 0) has no cliff unless it asks for one itself.
    let cliff: number;
    if (cliffMonths !== undefined) cliff = cliffMonths;
    else if (totalMonths === 0) cliff = 0;
    else if (planCliff !== undefined) cliff = planCliff;
    else cliff = total === 0 ? 0 : DEFAULT_GRANT_CLIFF_MONTHS;
    if (total === 0 && cliff > 0) throw new Error(`grants[${i}].cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.`);
    if (cliff > total) throw new Error(`grants[${i}].cliffMonths (${cliff}) cannot be more than its totalMonths (${total}).`);
    return {
      name,
      shares,
      pct,
      strikePrice,
      grantDate,
      totalMonths,
      cliffMonths,
      kind,
      afterRound: g.afterRound === true,
      vestingTotal: total,
      vestingCliff: cliff,
    };
  });

  // The saved cap table as it stands (measured at asOf): the before side and the fully diluted base for pct.
  const currency = typeof saved?.currency === 'string' && saved.currency.trim() !== '' ? saved.currency : 'USD';
  const savedInput: CapTableInput = { ...(saved ?? { holders: [] }), currency, asOf };
  const beforeResult = computeCapTable(savedInput);
  const fdBefore = beforeResult.totalAfter;
  if (!(fdBefore > 0)) {
    throw new Error('The saved cap table is empty (no holders, option grants or option pool): set it up in cap_table_modeler before planning option grants.');
  }
  const roundPrice = beforeResult.pricePerShare;
  const strikeDefault = planStrike ?? roundPrice ?? 0;

  // Saved option grants: listed grants stay; a plain optionsGranted total is carried as one grant without vesting
  // (strike 0) so adding the plan does not drop it from the fully diluted total.
  const savedGrantList: OptionGrant[] = Array.isArray(saved.optionGrants) ? saved.optionGrants : [];
  const savedHasGrants = savedGrantList.some((g) => num((g as { shares?: unknown } | null)?.shares) > 0);
  const plainGranted = savedHasGrants ? 0 : Math.max(0, num(saved.optionsGranted));
  const takenIds = new Set<string>();
  savedGrantList.forEach((g, i) => {
    const id = typeof g?.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 60) : `grant-${i + 1}`;
    takenIds.add(id.toLowerCase());
  });
  const makeId = (base: string): string => {
    let id = base;
    for (let n = 1; takenIds.has(id.toLowerCase()); n++) id = `${base}-${n}`;
    takenIds.add(id.toLowerCase());
    return id;
  };

  // Resolve pct to whole shares and build the planned option grants.
  const hasRound = saved.round !== null && typeof saved.round === 'object' && !Array.isArray(saved.round) && num(saved.round.preMoney) > 0 && num(saved.round.investment) > 0;
  // A fixed `round.poolTopUp: { shares }` does not grow for the plan; a percent target (`targetPoolPct`, or
  // `poolTopUp.percentOfPost`) is topped up again to its percent by computeCapTable.
  const roundObj = hasRound && saved.round && typeof saved.round === 'object' && !Array.isArray(saved.round) ? (saved.round as unknown as Record<string, unknown>) : undefined;
  const topUpObj = roundObj && roundObj.poolTopUp && typeof roundObj.poolTopUp === 'object' && !Array.isArray(roundObj.poolTopUp) ? (roundObj.poolTopUp as Record<string, unknown>) : undefined;
  const fixedTopUp = topUpObj !== undefined && topUpObj.shares !== undefined && topUpObj.percentOfPost === undefined;
  const resolved: ResolvedGrant[] = parsed.map((g, i) => {
    let shares: number;
    if (g.shares !== null) shares = g.shares;
    else {
      shares = Math.round((g.pct! / 100) * fdBefore);
      if (shares < 1) {
        throw new Error(`grants[${i}] (${g.name}): pct ${g.pct}% of the saved cap table's ${fmtNum(fdBefore)} fully diluted shares rounds to 0 shares; raise pct or give shares.`);
      }
      if (shares > MAX_GRANT_SHARES) {
        throw new Error(`grants[${i}] (${g.name}): pct ${g.pct}% of ${fmtNum(fdBefore)} fully diluted shares is ${fmtNum(shares)} shares, more than the ${fmtNum(MAX_GRANT_SHARES)}-share maximum; lower pct.`);
      }
    }
    return {
      ...g,
      id: makeId(`plan-${i + 1}`),
      shares,
      strikePrice: g.strikePrice ?? strikeDefault,
      vestingDate: g.grantDate ?? planGrantDate ?? asOf,
    };
  });

  const plannedGrants: OptionGrant[] = resolved.map((g) => ({
    id: g.id,
    holder: g.name,
    shares: g.shares,
    strikePrice: g.strikePrice,
    kind: g.kind,
    afterRound: g.afterRound,
    ...(g.vestingTotal > 0 ? { grantDate: g.vestingDate, totalMonths: g.vestingTotal, cliffMonths: g.vestingCliff } : {}),
  }));

  // Grants drawn from the unissued pool before the saved round lower optionPoolAvailable; an afterRound grant
  // with a saved round is taken from the post-round pool by computeCapTable itself.
  const planShares = resolved.reduce((s, g) => s + g.shares, 0);
  const savedAvailable = Math.max(0, num(saved.optionPoolAvailable));
  const fromAvailable = resolved.reduce((s, g) => s + (!(hasRound && g.afterRound) ? g.shares : 0), 0);
  const poolAvailableAfter = Math.max(0, savedAvailable - fromAvailable);

  const combinedGrants: OptionGrant[] = plainGranted > 0
    ? [{ id: makeId('options-granted-carried'), holder: 'Options granted', shares: plainGranted, strikePrice: 0 }, ...plannedGrants]
    : [...savedGrantList, ...plannedGrants];
  const diff = capTableDiff(savedInput, { optionGrants: combinedGrants, optionPoolAvailable: poolAvailableAfter, asOf });
  const fdAfter = diff.totals.fullyDilutedAfter;
  const newSharesIssued = diff.totals.newSharesIssued;
  const poolBefore = diff.before.holders.find((h) => h.holder === 'Option pool (unissued)')?.shares ?? 0;
  const poolAfter = diff.after.holders.find((h) => h.holder === 'Option pool (unissued)')?.shares ?? 0;
  const shortfall = Math.max(0, planShares - poolBefore);

  // Vesting at asOf, from the same schedule as vesting_schedule (vestedShares).
  const scheduleOf = vestingSchedule({ holders: Array.isArray(saved?.holders) ? saved.holders : [], optionGrants: plannedGrants }, { asOf });
  const scheduleById = new Map(scheduleOf.grants.map((g) => [g.id, g]));

  const grants: PlannedGrantOutcome[] = resolved.map((g) => {
    const vs = scheduleById.get(g.id)!;
    return {
      id: g.id,
      holder: g.name,
      kind: g.kind,
      shares: g.shares,
      requestedPct: g.pct,
      pctOfFullyDiluted: round4((g.shares / fdBefore) * 100),
      pctAfter: fdAfter > 0 ? round4((g.shares / fdAfter) * 100) : 0,
      strikePrice: g.strikePrice,
      afterRound: hasRound && g.afterRound,
      grantDate: vs.grantDate,
      totalMonths: vs.totalMonths,
      cliffMonths: vs.cliffMonths,
      cliffDate: vs.grantDate !== null && vs.cliffMonths !== null && vs.cliffMonths > 0 ? addMonths(vs.grantDate, vs.cliffMonths) : null,
      vestedAtAsOf: vs.vestedAtAsOf,
      unvestedAtAsOf: vs.unvestedAtAsOf,
      schedule: vs.schedule,
    };
  });

  const pool: EquityGrantPlanPool = {
    before: poolBefore,
    used: planShares,
    after: poolAfter,
    shortfall,
    sufficient: shortfall === 0,
    pctUsed: poolBefore > 0 ? round2((planShares / poolBefore) * 100) : null,
    pctBefore: round2((poolBefore / fdBefore) * 100),
    pctAfter: fdAfter > 0 ? round2((poolAfter / fdAfter) * 100) : 0,
  };

  const warnings: string[] = [];
  if (plainGranted > 0) {
    warnings.push(
      `The saved cap table records ${fmtNum(plainGranted)} options granted as a total (no individual grants); the planner keeps them as granted options (strike 0) and adds the plan beside them.`,
    );
  }
  if (poolBefore <= 0) {
    warnings.push(
      `The saved cap table has no unissued option pool: all ${fmtNum(planShares)} planned shares add to fully diluted shares and dilute existing holders. Add optionPoolAvailable in cap_table_modeler to reserve shares for these grants.`,
    );
  } else if (shortfall > 0) {
    warnings.push(
      `The plan grants ${fmtNum(planShares)} shares, more than the ${fmtNum(poolBefore)} shares in the unissued option pool: the ${fmtNum(shortfall)}-share shortfall raises fully diluted shares by ${fmtNum(Math.max(0, newSharesIssued))} and dilutes existing holders (see the cap table effect).`,
    );
  } else if (newSharesIssued > 0) {
    // `shortfall` compares the plan with the pool after the saved round (its top-up included). With a fixed
    // `poolTopUp: { shares }`, shares granted before the round beyond the unissued pool (`optionPoolAvailable`)
    // are not covered by a bigger top-up: they count before the round and dilute (the pool after the round is
    // only the fixed top-up again). With a percent target, the round tops the pool up again instead.
    const uncovered = Math.max(0, fromAvailable - savedAvailable);
    if (fixedTopUp && uncovered > 0) {
      const roundLabel = typeof roundObj?.name === 'string' && roundObj.name.trim() !== '' ? roundObj.name.trim() : 'round';
      warnings.push(
        `The plan grants ${fmtNum(fromAvailable)} shares before the saved ${roundLabel} but the saved unissued option pool holds only ${fmtNum(savedAvailable)}: the ${fmtNum(uncovered)} shares beyond the pool are not covered by the round's fixed option pool top-up (${fmtNum(num(topUpObj!.shares))} shares, unchanged by the plan), so they count as fully diluted before the round; fully diluted shares rise by ${fmtNum(newSharesIssued)} and existing holders are diluted (see the cap table effect).`,
      );
    } else {
      warnings.push(
        `The plan raises fully diluted shares by ${fmtNum(newSharesIssued)} and dilutes existing holders: the saved round's option pool target tops the pool up again for the shares the plan uses.`,
      );
    }
  }
  for (const g of resolved) {
    if (g.afterRound && !hasRound) {
      warnings.push(`Grant "${g.name}" is marked afterRound, but the saved cap table has no priced round: it is treated as a grant today and comes out of the unissued pool now.`);
    }
  }

  return {
    asOf,
    currency,
    before: diff.before,
    after: diff.after,
    holders: diff.holders,
    added: diff.added,
    removed: diff.removed,
    totals: diff.totals,
    pool,
    grants,
    totalShares: planShares,
    pctOfFullyDiluted: round4((planShares / fdBefore) * 100),
    pctAfter: fdAfter > 0 ? round4((planShares / fdAfter) * 100) : 0,
    warnings,
  };
}
