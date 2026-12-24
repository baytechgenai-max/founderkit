/**
 * Cap table audit (2026-12-24, round 37): a read-only health check of the saved cap table.
 *
 * Lists the problems a founder should fix before an investor sees the cap table, each with a severity
 * (error, warning or info), a short message and the holder or field it concerns. The checks use only data the
 * workspace keeps and the numbers `computeCapTable` already reports (no separate cap table math):
 *
 * - holders with zero, negative or invalid shares; duplicate holder names (info);
 * - `optionsGranted` not matching the sum of the listed option grants;
 * - the model's fully diluted totals against the sum of its rows, and its ownership percentages adding up to
 *   100% (flagged only when the model's own numbers disagree, never for display rounding);
 * - a priced round whose numbers do not reconcile (post-money, price per share, new investor shares, the
 *   new-investor and pro-rata rows, and the option pool against its percent target — a target the existing pool
 *   already exceeds is a warning, not an error);
 * - option grants whose strike is above the round price (warning), grants already fully vested (info), and
 *   exercised shares that are a separate row from a holder of the same name in the holdings list (warning);
 * - SAFEs and notes whose valuation cap is below the current pre-money (info), a cap and discount both set
 *   (info), and a note whose maturity date has passed (warning);
 * - an unissued option pool below 1% of fully diluted shares (warning);
 * - a saved cap table that `computeCapTable` cannot price at all (`model_error`).
 *
 * Not checked, because the workspace keeps no data for it: a separate issued-share total (there is none; the
 * total-vs-sum checks are `optionsGranted` against the sum of the grants and the model's total against the sum
 * of its rows), strike prices against a past round's price when no round is saved, 409A valuations, board seats,
 * option expiry or tax.
 *
 * Planning model, not legal or tax advice. Read-only: the input is not mutated.
 */
import {
  computeCapTable,
  DATE_MAX,
  DATE_MIN,
  dayNumber,
  plausibleDate,
  type CapTableInput,
  type CapTableResult,
  type ConvertibleNote,
  type OptionGrant,
  type PricedRound,
  type Safe,
} from './captable';
import { fmtMoney, fmtNum, fmtPct, fmtSharePrice } from './format';

export type AuditSeverity = 'error' | 'warning' | 'info';

/** One finding of the audit. `holder` is the holder, investor or grant holder it concerns; `field` the field. */
export interface AuditFinding {
  severity: AuditSeverity;
  /** Stable machine code, e.g. `holder_zero_shares`, `round_pool_target_unmet`. */
  code: string;
  /** One-line plain-English message (includes the holder's name when there is one). */
  message: string;
  holder?: string;
  field?: string;
}

/** Findings per severity. `ok` is true when there are no errors. */
export interface AuditCounts {
  error: number;
  warning: number;
  info: number;
}

export interface CapTableAudit {
  ok: boolean;
  counts: AuditCounts;
  findings: AuditFinding[];
  /** True when the saved cap table has nothing to audit (no holders, SAFEs, notes, grants, pool or round). */
  empty: boolean;
}

export interface CapTableAuditOptions {
  /** YYYY-MM-DD the audit is run as of (note maturity, option vesting). Default today (local time). */
  asOf?: string;
  /** Pool floor as a percent of fully diluted shares. Default `POOL_FLOOR_PCT` (1). */
  poolFloorPct?: number;
}

/** What the audit reads from the workspace: the company currency and the saved cap table. */
export interface CapTableAuditWorkspace {
  company?: { name?: string; currency?: string };
  capTable: CapTableInput;
}

/** The unissued option pool floor, as a percent of fully diluted shares (warning below it). */
export const POOL_FLOOR_PCT = 1;

/**
 * Ownership percentages whose sum is this far from 100 (in percentage points) are flagged. Smaller differences
 * are display rounding and are never a finding.
 */
export const AUDIT_PCT_TOLERANCE = 0.05;

const SEVERITY_ORDER: Record<AuditSeverity, number> = { error: 0, warning: 1, info: 2 };

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function todayLocal(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Two numbers agree within a relative tolerance (1 part in 10^6, and at least 1e-9 absolute). */
function close(a: number, b: number, rel = 1e-6): boolean {
  return Math.abs(a - b) <= Math.max(1e-9, rel * Math.max(Math.abs(a), Math.abs(b)));
}

/** The `name` a holder, investor or grant holder is shown under. */
const nameOf = (v: unknown, fallback: string): string => text(v) || fallback;

/** Filtered lists that line up index for index with `computeCapTable`'s conversions. */
function positiveSafes(capTable: CapTableInput): Safe[] {
  return (Array.isArray(capTable.safes) ? capTable.safes : []).filter((s): s is Safe => !!s && num(s.amount) > 0);
}
function positiveNotes(capTable: CapTableInput): ConvertibleNote[] {
  return (Array.isArray(capTable.notes) ? capTable.notes : []).filter((n): n is ConvertibleNote => !!n && num(n.principal) > 0);
}
function positiveGrants(capTable: CapTableInput): OptionGrant[] {
  return (Array.isArray(capTable.optionGrants) ? capTable.optionGrants : []).filter((g): g is OptionGrant => !!g && num(g.shares) > 0);
}

/** True when the saved cap table holds nothing at all to audit. */
export function isEmptyCapTable(capTable: CapTableInput | null | undefined): boolean {
  if (!capTable) return true;
  const holders = Array.isArray(capTable.holders) ? capTable.holders : [];
  const later = Array.isArray(capTable.laterRounds) ? capTable.laterRounds : [];
  const secondaries = Array.isArray(capTable.secondaries) ? capTable.secondaries : [];
  return (
    holders.length === 0 &&
    positiveSafes(capTable).length === 0 &&
    positiveNotes(capTable).length === 0 &&
    positiveGrants(capTable).length === 0 &&
    !(num(capTable.optionsGranted) > 0) &&
    !(num(capTable.optionPoolAvailable) > 0) &&
    !capTable.round &&
    later.length === 0 &&
    secondaries.length === 0
  );
}

/**
 * The model's own totals against the sum of its rows: fully diluted shares before and after, and ownership
 * percentages before and after. Percentages within `AUDIT_PCT_TOLERANCE` of 100 are left alone (display
 * rounding). Exported so the invariants can be checked directly against a result.
 */
export function auditModelTotals(result: CapTableResult): AuditFinding[] {
  const out: AuditFinding[] = [];
  // Share counts are exact sums: allow float noise, not a whole share.
  const sharesClose = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1e-6, 1e-12 * Math.max(Math.abs(a), Math.abs(b)));
  const sumBefore = result.rows.reduce((s, r) => s + r.sharesBefore, 0);
  const sumAfter = result.rows.reduce((s, r) => s + r.sharesAfter, 0);
  if (!sharesClose(sumBefore, result.totalBefore)) {
    out.push({
      severity: 'error',
      code: 'total_shares_mismatch',
      message: `The fully diluted total before the round (${fmtNum(result.totalBefore)} shares) does not match the sum of the cap table rows (${fmtNum(sumBefore)} shares): the model's own numbers disagree.`,
      field: 'totalBefore',
    });
  }
  if (!sharesClose(sumAfter, result.totalAfter)) {
    out.push({
      severity: 'error',
      code: 'total_shares_mismatch',
      message: `The fully diluted total after the round (${fmtNum(result.totalAfter)} shares) does not match the sum of the cap table rows (${fmtNum(sumAfter)} shares): the model's own numbers disagree.`,
      field: 'totalAfter',
    });
  }
  const pctBefore = result.rows.reduce((s, r) => s + r.pctBefore, 0);
  const pctAfter = result.rows.reduce((s, r) => s + r.pctAfter, 0);
  if (Math.abs(pctBefore - 100) > AUDIT_PCT_TOLERANCE) {
    out.push({
      severity: 'error',
      code: 'ownership_pct_sum',
      message: `Ownership percentages before the round add up to ${fmtPct(pctBefore)} instead of 100%: the model's own numbers disagree.`,
      field: 'pctBefore',
    });
  }
  if (Math.abs(pctAfter - 100) > AUDIT_PCT_TOLERANCE) {
    out.push({
      severity: 'error',
      code: 'ownership_pct_sum',
      message: `Ownership percentages after the round add up to ${fmtPct(pctAfter)} instead of 100%: the model's own numbers disagree.`,
      field: 'pctAfter',
    });
  }
  return out;
}

/**
 * A priced round's numbers against each other, from `computeCapTable`'s result: post-money, price per share,
 * new investor shares, the new-investor and pro-rata rows, and the option pool against its percent target.
 * A target the existing pool already exceeds (no top-up was needed) is a warning; the rest are errors. Exported
 * so the reconciliation can be checked directly against a result.
 */
export function auditRoundNumbers(result: CapTableResult, round: PricedRound, currency = 'USD'): AuditFinding[] {
  const out: AuditFinding[] = [];
  if (!result.hasRound || result.pricePerShare === null || result.postMoney === null || result.preMoney === null) return out;
  const name = text(round.name) || 'Priced round';
  const pre = round.preMoney;
  const inv = round.investment;
  const price = result.pricePerShare;
  const post = result.postMoney;
  const totalAfter = result.totalAfter;
  const newShares = result.newInvestorShares;
  const mismatch = (field: string, what: string): void => {
    out.push({ severity: 'error', code: 'round_reconciliation', message: `${name}: ${what}`, field });
  };

  if (!close(post, pre + inv)) mismatch('round.investment', `post-money (${fmtMoney(post, currency)}) is not pre-money + investment (${fmtMoney(pre + inv, currency)}).`);
  const preFD = totalAfter - newShares;
  if (!(preFD > 0) || !close(price, pre / preFD)) {
    mismatch('round.preMoney', `price per share (${fmtSharePrice(price, currency)}) is not pre-money over the pre-money fully diluted shares (${fmtNum(preFD)}).`);
  }
  if (!close(newShares, inv / price)) {
    mismatch('round.investment', `the new investor shares (${fmtNum(newShares)}) are not investment over price per share (${fmtNum(inv / price)}).`);
  }
  if (post > 0 && !close(newShares / totalAfter, inv / post)) {
    mismatch(
      'round.investment',
      `the new shares are ${fmtPct((newShares / totalAfter) * 100, 4)} of post-money fully diluted, not investment / post-money (${fmtPct((inv / post) * 100, 4)}).`,
    );
  }
  const newRows = result.rows.filter((r) => r.kind === 'new-investor' || r.kind === 'pro-rata');
  const rowSum = newRows.reduce((s, r) => s + r.sharesAfter, 0);
  if (!close(rowSum, newShares)) {
    mismatch('round', `the new investor and pro-rata rows total ${fmtNum(rowSum)} shares, not the ${fmtNum(newShares)} new shares the round issues.`);
  }

  const poolRow = result.rows.find((r) => r.kind === 'pool');
  const target = round.poolTopUp?.percentOfPost ?? (num(round.targetPoolPct) > 0 ? num(round.targetPoolPct) : 0);
  const targetField = round.poolTopUp?.percentOfPost !== undefined ? 'poolTopUp.percentOfPost' : 'targetPoolPct';
  if (round.poolTopUp?.shares !== undefined && !close(result.poolTopUp, round.poolTopUp.shares)) {
    mismatch('poolTopUp.shares', `the pool top-up is ${fmtNum(result.poolTopUp)} shares, not the ${fmtNum(round.poolTopUp.shares)} given.`);
  }
  if (target > 0) {
    const actual = poolRow ? poolRow.pctAfter : 0;
    if (result.poolTopUp > 0) {
      if (Math.abs(actual - target) > AUDIT_PCT_TOLERANCE) {
        mismatch(targetField, `the unissued pool after the round is ${fmtPct(actual)}, not the ${fmtNum(target)}% target.`);
      }
    } else if (actual > target + AUDIT_PCT_TOLERANCE) {
      out.push({
        severity: 'warning',
        code: 'round_pool_target_unmet',
        message: `${name}: the ${fmtNum(target)}% unissued option pool target is not reached because the existing pool is larger — after the round the unissued pool is ${fmtPct(actual)} of post-money fully diluted (${fmtNum(poolRow ? poolRow.sharesAfter : 0)} shares), so no top-up was added.`,
        field: targetField,
      });
    } else if (actual < target - AUDIT_PCT_TOLERANCE) {
      mismatch(targetField, `the unissued pool after the round is ${fmtPct(actual)}, below the ${fmtNum(target)}% target, with no top-up.`);
    }
  }
  return out;
}

/**
 * Audit the saved cap table: findings grouped by severity (errors first, then warnings, then info), counts,
 * and `ok` (true when there are no errors). Throws only for an invalid `asOf`; a cap table that cannot be
 * priced is reported as a `model_error` finding, not thrown. Read-only: the input is not mutated.
 */
export function auditCapTable(ws: CapTableAuditWorkspace, opts: CapTableAuditOptions = {}): CapTableAudit {
  const capTable = (ws?.capTable ?? { holders: [] }) as CapTableInput;
  const currency = (text(ws?.company?.currency) || text(capTable.currency) || 'USD').trim() || 'USD';
  let asOf: string;
  if (opts.asOf === undefined || opts.asOf === null) asOf = todayLocal();
  else {
    if (typeof opts.asOf !== 'string' || dayNumber(opts.asOf) === null) throw new Error('asOf must be a YYYY-MM-DD date.');
    if (!plausibleDate(opts.asOf)) throw new Error(`asOf ${opts.asOf.trim()} is outside ${DATE_MIN} to ${DATE_MAX}. Check the year.`);
    asOf = opts.asOf.trim();
  }
  const asOfDay = dayNumber(asOf)!;
  const floor = typeof opts.poolFloorPct === 'number' && Number.isFinite(opts.poolFloorPct) && opts.poolFloorPct >= 0 ? opts.poolFloorPct : POOL_FLOOR_PCT;

  if (isEmptyCapTable(capTable)) return { ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [], empty: true };

  const findings: AuditFinding[] = [];
  const holders = Array.isArray(capTable.holders) ? capTable.holders : [];
  const safes = positiveSafes(capTable);
  const notes = positiveNotes(capTable);
  const grants = positiveGrants(capTable);
  const rawRound = capTable.round && typeof capTable.round === 'object' ? (capTable.round as PricedRound) : null;
  const roundValid = rawRound !== null && num(rawRound.preMoney) > 0 && num(rawRound.investment) > 0;
  const roundName = text(rawRound?.name) || 'Priced round';
  const preMoney = roundValid ? num(rawRound!.preMoney) : 0;

  // ---- Holders: zero, negative or invalid shares, and duplicate names ----

  const holderNames = new Map<string, { name: string; shares: number }>();
  holders.forEach((h, i) => {
    if (!h) return;
    const name = nameOf(h.name, `Holder ${i + 1}`);
    const rawShares = (h as { shares?: unknown }).shares;
    const shares = num(rawShares, NaN);
    if (typeof rawShares !== 'number' || !Number.isFinite(shares)) {
      findings.push({
        severity: 'error',
        code: 'holder_invalid_shares',
        message: `${name}: the share count (${String(rawShares)}) is not a number; enter the shares or remove the row.`,
        holder: name,
        field: 'shares',
      });
    } else if (shares < 0) {
      findings.push({
        severity: 'error',
        code: 'holder_negative_shares',
        message: `${name} has ${fmtNum(shares)} shares: share counts cannot be negative.`,
        holder: name,
        field: 'shares',
      });
    } else if (shares === 0) {
      findings.push({
        severity: 'error',
        code: 'holder_zero_shares',
        message: `${name} has 0 shares: a holder with no shares is left out of the cap table; enter the shares or remove the row.`,
        holder: name,
        field: 'shares',
      });
    }
    if (shares > 0) {
      const key = name.toLowerCase();
      const seen = holderNames.get(key);
      if (seen) seen.shares += shares;
      else holderNames.set(key, { name, shares });
    }
  });

  const nameCounts = new Map<string, { name: string; count: number }>();
  for (const h of holders) {
    if (!h) continue;
    const name = text(h.name);
    if (!name) continue;
    const key = name.toLowerCase();
    const seen = nameCounts.get(key);
    if (seen) seen.count += 1;
    else nameCounts.set(key, { name, count: 1 });
  }
  for (const { name, count } of nameCounts.values()) {
    if (count > 1) {
      findings.push({
        severity: 'info',
        code: 'duplicate_holder_name',
        message: `More than one holder is named "${name}" (${count} rows): give each a distinct name (or id) so ownership and pro-rata are not confused.`,
        holder: name,
        field: 'name',
      });
    }
  }

  // ---- Option grants: optionsGranted against the sum of the grants ----

  const grantedPlain = num(capTable.optionsGranted);
  if (grants.length > 0 && grantedPlain > 0) {
    const grantSum = grants.reduce((s, g) => s + num(g.shares), 0);
    if (Math.abs(grantedPlain - grantSum) > 1e-9) {
      findings.push({
        severity: 'error',
        code: 'options_total_mismatch',
        message: `optionsGranted is ${fmtNum(grantedPlain)} shares, but the option grants total ${fmtNum(grantSum)}: while option grants are listed, optionsGranted is ignored. Set it to ${fmtNum(grantSum)} or remove it.`,
        field: 'optionsGranted',
      });
    }
  }

  // ---- The priced round itself: a round the model ignores ----

  if (rawRound) {
    if (!(num(rawRound.preMoney) > 0)) {
      findings.push({
        severity: 'error',
        code: 'round_invalid',
        message: `The saved priced round has a pre-money of ${String(rawRound.preMoney)}; a round needs a pre-money above 0, so the model ignores it.`,
        field: 'round.preMoney',
      });
    }
    if (!(num(rawRound.investment) > 0)) {
      findings.push({
        severity: 'error',
        code: 'round_invalid',
        message: `The saved priced round has an investment of ${String(rawRound.investment)}; a round needs an investment above 0, so the model ignores it.`,
        field: 'round.investment',
      });
    }
  }

  // ---- Notes: maturity date passed (as of the audit date, or before the round closes) ----

  const roundClose = roundValid && dayNumber(rawRound!.closeDate) !== null ? dayNumber(rawRound!.closeDate)! : null;
  notes.forEach((n, i) => {
    const due = dayNumber(n.maturityDate);
    if (due === null) return;
    const issued = dayNumber(n.issueDate);
    if (issued !== null && due < issued) return; // the model refuses these dates
    const investor = nameOf(n.investor, `Note ${i + 1}`);
    let message: string | null = null;
    if (due < asOfDay) {
      message = `${investor}: the note matured on ${text(n.maturityDate)} (before ${asOf}); it is due or overdue.`;
    } else if (roundClose !== null && roundClose > due) {
      message = `${investor}: the note matures on ${text(n.maturityDate)}, before the ${roundName} closes (${text(rawRound!.closeDate)}).`;
    }
    if (message) findings.push({ severity: 'warning', code: 'note_matured', message, holder: investor, field: 'maturityDate' });
  });

  // ---- SAFEs and notes: caps below the current pre-money; a cap and a discount both set ----

  const noteDiscountInfo = new Map<number, { cap: number; discountPct: number }>();
  const safeDiscountInfo = new Map<number, { cap: number; discountPct: number }>();

  const capMessage = (who: string, kindLabel: string, cap: number): string =>
    `${who}: the ${kindLabel} cap (${fmtMoney(cap, currency)}) is below the ${roundName} pre-money (${fmtMoney(preMoney, currency)}); it converts at its cap, at a price below the round's.`;

  safes.forEach((s, i) => {
    const investor = nameOf(s.investor, `SAFE ${i + 1}`);
    const cap = num(s.cap);
    if (preMoney > 0 && cap > 0 && cap < preMoney) {
      const kindLabel = s.kind === 'pre-money' ? 'pre-money SAFE' : 'post-money SAFE';
      findings.push({ severity: 'info', code: 'cap_below_premoney', message: capMessage(investor, kindLabel, cap), holder: investor, field: 'cap' });
    }
    if (cap > 0 && num(s.discountPct) > 0) {
      safeDiscountInfo.set(i, { cap, discountPct: num(s.discountPct) });
    }
  });
  notes.forEach((n, i) => {
    const investor = nameOf(n.investor, `Note ${i + 1}`);
    const cap = num(n.cap);
    if (preMoney > 0 && cap > 0 && cap < preMoney) {
      findings.push({ severity: 'info', code: 'cap_below_premoney', message: capMessage(investor, "note's valuation", cap), holder: investor, field: 'cap' });
    }
    if (cap > 0 && num(n.discountPct) > 0) {
      noteDiscountInfo.set(i, { cap, discountPct: num(n.discountPct) });
    }
  });

  // ---- Option grants exercised into a separate row from an existing holder of the same name ----

  for (const g of grants) {
    const exercised = num(g.exercised);
    if (!(exercised > 0)) continue;
    const who = nameOf(g.holder, 'Option holder');
    const existing = holderNames.get(who.toLowerCase());
    if (existing) {
      findings.push({
        severity: 'warning',
        code: 'option_exercise_not_in_holdings',
        message: `${who}: ${fmtNum(exercised)} exercised options are a separate common row in the cap table, not part of the ${fmtNum(existing.shares)} shares under this name in your holdings list; they are not merged.`,
        holder: who,
        field: 'exercised',
      });
    }
  }

  // ---- The model's own numbers ----

  let result: CapTableResult | null = null;
  let modelError: string | null = null;
  try {
    result = computeCapTable({ ...capTable, currency, asOf });
  } catch (err) {
    modelError = err instanceof Error ? err.message : String(err);
  }

  if (modelError !== null) {
    findings.push({ severity: 'error', code: 'model_error', message: `The cap table cannot be computed: ${modelError}`, field: 'capTable' });
  } else if (result) {
    findings.push(...auditModelTotals(result));
    if (roundValid) findings.push(...auditRoundNumbers(result, rawRound!, currency));

    // Option grants: strike above the round price, already fully vested.
    const price = result.pricePerShare;
    for (const g of result.optionGrants) {
      if (price !== null && g.strikePrice > price * (1 + 1e-9)) {
        findings.push({
          severity: 'warning',
          code: 'option_strike_above_round',
          message: `${g.holder}: the option grant (${fmtNum(g.shares)} options) has a strike of ${fmtSharePrice(g.strikePrice, currency)}, above the ${result.roundName ?? roundName} price of ${fmtSharePrice(price, currency)} a share; the options are out of the money.`,
          holder: g.holder,
          field: 'strikePrice',
        });
      }
      if (g.shares > 0 && g.vested >= g.shares * (1 - 1e-9)) {
        const sched = g.vesting
          ? ` (${g.vesting.totalMonths}-month vesting from ${g.vesting.grantDate}, measured at ${g.vesting.asOf})`
          : ' (no vesting schedule)';
        const exercised = g.exercised > 0 ? `; ${fmtNum(g.exercised)} exercised` : '';
        findings.push({
          severity: 'info',
          code: 'option_fully_vested',
          message: `${g.holder}: all ${fmtNum(g.shares)} options are vested${sched}, so no unvested shares remain${exercised}.`,
          holder: g.holder,
          field: 'optionGrants',
        });
      }
    }

    // The unissued option pool below the floor (after the round when there is one).
    const poolRow = result.rows.find((r) => r.kind === 'pool');
    const poolShares = poolRow ? (result.hasRound ? poolRow.sharesAfter : poolRow.sharesBefore) : 0;
    const poolTotal = result.hasRound ? result.totalAfter : result.totalBefore;
    const poolPct = poolTotal > 0 ? (poolShares / poolTotal) * 100 : 0;
    if (poolTotal > 0 && poolPct < floor - 1e-9) {
      const when = result.hasRound ? `after the ${result.roundName ?? roundName}` : 'today';
      findings.push({
        severity: 'warning',
        code: 'pool_below_floor',
        message: `The unissued option pool is ${fmtPct(poolPct)} of fully diluted shares ${when} (${fmtNum(poolShares)} of ${fmtNum(poolTotal)}): below the ${fmtNum(floor)}% floor.`,
        field: 'optionPoolAvailable',
      });
    }
  }

  // A valuation cap and a discount both set: say which gives the lower price here, from the model's basis.
  const basisNote = (basis: string | null | undefined): string =>
    basis === 'cap'
      ? ' The cap gives the lower price here.'
      : basis === 'discount'
        ? ' The discount gives the lower price here.'
        : basis === 'round'
          ? ' The round price is lower than both here.'
          : basis === 'unconverted'
            ? ' Without a priced round it does not convert yet.'
            : '';
  for (const [i, info] of safeDiscountInfo) {
    const who = nameOf(safes[i]!.investor, `SAFE ${i + 1}`);
    findings.push({
      severity: 'info',
      code: 'cap_and_discount_both_set',
      message: `${who}: both a valuation cap (${fmtMoney(info.cap, currency)}) and a ${fmtNum(info.discountPct)}% discount are set on this SAFE.${basisNote(result?.safeConversions[i]?.basis)}`,
      holder: who,
      field: 'cap',
    });
  }
  for (const [i, info] of noteDiscountInfo) {
    const who = nameOf(notes[i]!.investor, `Note ${i + 1}`);
    findings.push({
      severity: 'info',
      code: 'cap_and_discount_both_set',
      message: `${who}: both a valuation cap (${fmtMoney(info.cap, currency)}) and a ${fmtNum(info.discountPct)}% discount are set on this note.${basisNote(result?.noteConversions[i]?.basis)}`,
      holder: who,
      field: 'cap',
    });
  }

  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const counts: AuditCounts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity] += 1;
  return { ok: counts.error === 0, counts, findings, empty: false };
}
