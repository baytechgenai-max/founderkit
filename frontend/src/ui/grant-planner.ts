/**
 * The grant planner panel: plan option grants for planned hires on the cap table view (round 48).
 *
 * It is an interactive draft kept in this module (view-only, like the exit value and the compare term
 * sheets' focus; nothing is saved to the workspace until "Add … to my option grants"): add a planned hire
 * with shares or a percent of fully diluted shares, a strike, vesting months and cliff, a grant date and
 * whether it is granted after the saved priced round closes; set plan-level defaults; and read the plan
 * live — each grant's percent of fully diluted before and after the plan, the cost to the unissued option
 * pool, the cap table effect (each holder's ownership before and after) and the warnings.
 *
 * Every number comes from `planOptionGrants` in @founderkit/core, the same function the `equity_grant_planner`
 * tool runs (no separate math). When the assistant calls `equity_grant_planner`, `seedGrantPlannerFromResult`
 * rebuilds the rows from its result so the founder can adjust the plan in place; any other result leaves the
 * founder's draft alone. "Add … to my option grants" appends the planned grants (plus a saved plain
 * `optionsGranted` total carried as a grant, as the planner models it) to the saved `optionGrants`, lowers
 * `optionPoolAvailable` by the planned shares granted before the round and saves through fk_save_section, so
 * the saved cap table gives the plan's after state (unit-tested against computeCapTable).
 *
 * Unit-tested in `frontend/test/grant-planner-panel.test.ts`. A planning model, not legal or tax advice.
 */
import {
  DATE_MAX,
  DATE_MIN,
  DEFAULT_GRANT_CLIFF_MONTHS,
  DEFAULT_GRANT_TOTAL_MONTHS,
  MAX_GRANT_SHARES,
  MAX_GRANT_STRIKE,
  MAX_GRANT_VESTING_MONTHS,
  MAX_OPTION_GRANTS,
  MAX_PLAN_GRANTS,
  dayNumber,
  fmtNum,
  fmtPct,
  fmtSharePrice,
  planOptionGrants,
  plausibleDate,
  type EquityGrantPlan,
  type EquityGrantPlanInput,
  type OptionGrant,
  type PlannedGrantInput,
} from '@founderkit/core';
import { registerAction } from './actions';
import { esc, tile } from './components';
import type { State, Workspace } from './types';

/** The panel's element id and the `details[data-keep]` key that remembers it open. */
export const GRANT_PLANNER_ID = 'grant-planner';
export const GRANT_PLANNER_KEEP = 'grant-planner';
/** Registered action ids (`data-act`). */
export const GP_ADD_ACTION = 'gp:add';
export const GP_REMOVE_ACTION = 'gp:remove';
export const GP_EDIT_ACTION = 'gp:edit';
export const GP_APPLY_ACTION = 'gp:apply';

const MIN_MONTHS = 0;
const MAX_PCT = 100;

/** One planned hire in the editor. Numbers are kept as typed text until the plan is worked out. */
export interface GrantPlanRow {
  id: string;
  name: string;
  mode: 'shares' | 'pct';
  shares: string;
  pct: string;
  strike: string;
  months: string;
  cliff: string;
  date: string;
  afterRound: boolean;
}

/** The planner draft: the rows and the defaults every row inherits when its own field is blank. */
export interface GrantPlannerState {
  rows: GrantPlanRow[];
  /** YYYY-MM-DD vesting is measured at; '' = today. */
  asOf: string;
  /** YYYY-MM-DD the grants are made; '' = the date vesting is measured at. */
  grantDate: string;
  /** Vesting period in months ('' = 48). */
  months: string;
  /** Cliff in months ('' = 12, or 0 when the vesting period is 0). */
  cliff: string;
  /** Strike price per share ('' = the saved round's price per share, else 0). */
  strike: string;
  /** Last row number handed out: row ids stay unique across renders. */
  seq: number;
}

export function newGrantPlannerState(): GrantPlannerState {
  return {
    rows: [],
    asOf: '',
    grantDate: '',
    months: String(DEFAULT_GRANT_TOTAL_MONTHS),
    cliff: String(DEFAULT_GRANT_CLIFF_MONTHS),
    strike: '',
    seq: 0,
  };
}

let planner: GrantPlannerState = newGrantPlannerState();

/** The live planner draft (the view reads it; actions change it in place). */
export const getGrantPlannerState = (): GrantPlannerState => planner;

/** Replaces the whole draft (tests, resets). */
export function setGrantPlannerState(next: GrantPlannerState): void {
  planner = next;
}

/** Clears the draft back to no rows and the default dates, vesting and strike. */
export function resetGrantPlanner(): void {
  planner = newGrantPlannerState();
}

/** Appends a blank planned hire and returns it (the caller fills in the fields). */
export function addGrantRow(state: GrantPlannerState): GrantPlanRow {
  state.seq += 1;
  const row: GrantPlanRow = { id: `r${state.seq}`, name: '', mode: 'shares', shares: '', pct: '', strike: '', months: '', cliff: '', date: '', afterRound: false };
  state.rows.push(row);
  return row;
}

// ---------------------------------------------------------------------------
// Working out the plan
// ---------------------------------------------------------------------------

export type GrantRowStatus = 'blank' | 'incomplete' | 'invalid' | 'ready';

/** One row as the plan sees it: ready, or why it is not counted yet. */
export interface EvaluatedGrantRow {
  row: GrantPlanRow;
  /** 1-based position on screen (matches "planned hire N" in labels). */
  number: number;
  status: GrantRowStatus;
  /** Empty when ready; a plain sentence saying what is missing or wrong. */
  message: string;
  /** What the row contributes to `planOptionGrants`; set only when ready. */
  grant?: PlannedGrantInput;
}

export interface GrantPlanPreview {
  rows: EvaluatedGrantRow[];
  /** `planOptionGrants` on the ready rows, or null when nothing can be planned yet. */
  plan: EquityGrantPlan | null;
  /** The one problem that stops the whole plan (a bad default, or an error from core); null otherwise. */
  error: string | null;
  /** Ready rows counted in the plan. */
  counted: number;
  /** Rows not counted yet (blank, incomplete or invalid). */
  waiting: number;
  /** One sentence for the status line and screen readers. */
  summary: string;
}

type Parsed = { blank: true } | { blank: false; value: number | null };

const parseOptional = (raw: string): Parsed => {
  const t = raw.trim();
  if (t === '') return { blank: true };
  const n = Number(t);
  return { blank: false, value: Number.isFinite(n) ? n : null };
};

const wholeIn = (v: number | null, lo: number, hi: number): v is number => v !== null && Number.isInteger(v) && v >= lo && v <= hi;

const isRealDate = (s: string): boolean => dayNumber(s) !== null && plausibleDate(s);

function planDefaults(state: GrantPlannerState, errors: string[]): { asOf: string; grantDate: string; months: number; cliff: number; strike: number | undefined } {
  let asOf = '';
  const asOfRaw = state.asOf.trim();
  if (asOfRaw !== '') {
    if (!isRealDate(asOfRaw)) errors.push(`The date vesting is measured at must be a real date from ${DATE_MIN} to ${DATE_MAX}.`);
    else asOf = asOfRaw;
  }
  let grantDate = '';
  const grantRaw = state.grantDate.trim();
  if (grantRaw !== '') {
    if (!isRealDate(grantRaw)) errors.push(`The grant date must be a real date from ${DATE_MIN} to ${DATE_MAX}.`);
    else grantDate = grantRaw;
  }
  let months = DEFAULT_GRANT_TOTAL_MONTHS;
  const monthsRaw = parseOptional(state.months);
  if (!monthsRaw.blank) {
    if (!wholeIn(monthsRaw.value, MIN_MONTHS, MAX_GRANT_VESTING_MONTHS)) errors.push(`Vesting (months) must be a whole number from 0 to ${MAX_GRANT_VESTING_MONTHS}.`);
    else months = monthsRaw.value;
  }
  let cliff = months === 0 ? 0 : DEFAULT_GRANT_CLIFF_MONTHS;
  const cliffRaw = parseOptional(state.cliff);
  if (!cliffRaw.blank) {
    if (!wholeIn(cliffRaw.value, MIN_MONTHS, MAX_GRANT_VESTING_MONTHS)) errors.push(`Cliff (months) must be a whole number from 0 to ${MAX_GRANT_VESTING_MONTHS}.`);
    else cliff = cliffRaw.value;
  }
  if (months === 0 && cliff > 0) errors.push('Cliff (months) needs a vesting period: set Vesting (months) above 0, or the cliff to 0.');
  else if (cliff > months) errors.push(`Cliff (months) (${cliff}) cannot be longer than Vesting (months) (${months}).`);
  let strike: number | undefined;
  const strikeRaw = parseOptional(state.strike);
  if (!strikeRaw.blank) {
    if (strikeRaw.value === null || strikeRaw.value < 0 || strikeRaw.value > MAX_GRANT_STRIKE) errors.push(`Strike price must be a number from 0 to ${fmtNum(MAX_GRANT_STRIKE)}.`);
    else strike = strikeRaw.value;
  }
  return { asOf, grantDate, months, cliff, strike };
}

/** Checks one row against the plan's defaults; ready rows carry the `planOptionGrants` grant input. */
function evaluateRow(row: GrantPlanRow, number: number, defaults: { months: number; cliff: number; grantDate: string }): EvaluatedGrantRow {
  const name = row.name.trim();
  const amountRaw = (row.mode === 'pct' ? row.pct : row.shares).trim();
  const fail = (status: GrantRowStatus, message: string): EvaluatedGrantRow => ({ row, number, status, message });
  if (name === '' && amountRaw === '') return fail('blank', 'Name the planned hire and enter shares or a percent of fully diluted.');
  if (name === '') return fail('incomplete', 'Add a name for this planned hire.');
  if (name.length > 80) return fail('invalid', 'The name can be up to 80 characters.');
  if (amountRaw === '') return fail('incomplete', row.mode === 'pct' ? 'Enter a percent of fully diluted shares.' : 'Enter the shares to grant.');
  const amount = Number(amountRaw);
  if (row.mode === 'shares') {
    if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 1 || amount > MAX_GRANT_SHARES) {
      return fail('invalid', `Shares must be a whole number from 1 to ${fmtNum(MAX_GRANT_SHARES)}.`);
    }
  } else if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_PCT) {
    return fail('invalid', `A percent must be more than 0 and at most ${MAX_PCT}.`);
  }

  let strikePrice: number | undefined;
  const strikeRaw = parseOptional(row.strike);
  if (!strikeRaw.blank) {
    if (strikeRaw.value === null || strikeRaw.value < 0 || strikeRaw.value > MAX_GRANT_STRIKE) {
      return fail('invalid', `Strike price must be a number from 0 to ${fmtNum(MAX_GRANT_STRIKE)}.`);
    }
    strikePrice = strikeRaw.value;
  }

  let totalMonths: number | undefined;
  const monthsRaw = parseOptional(row.months);
  if (!monthsRaw.blank) {
    if (!wholeIn(monthsRaw.value, MIN_MONTHS, MAX_GRANT_VESTING_MONTHS)) {
      return fail('invalid', `Vesting (months) must be a whole number from 0 to ${MAX_GRANT_VESTING_MONTHS}.`);
    }
    totalMonths = monthsRaw.value;
  }

  let grantDate: string | undefined;
  const dateRaw = row.date.trim();
  if (dateRaw !== '') {
    if (!isRealDate(dateRaw)) return fail('invalid', `The grant date must be a real date from ${DATE_MIN} to ${DATE_MAX}.`);
    grantDate = dateRaw;
  }

  let cliffMonths: number | undefined;
  const cliffRaw = parseOptional(row.cliff);
  if (!cliffRaw.blank) {
    if (!wholeIn(cliffRaw.value, MIN_MONTHS, MAX_GRANT_VESTING_MONTHS)) {
      return fail('invalid', `Cliff (months) must be a whole number from 0 to ${MAX_GRANT_VESTING_MONTHS}.`);
    }
    cliffMonths = cliffRaw.value;
  }
  // The same resolved vesting as planOptionGrants: a grant with no vesting (0 months) has no cliff unless it asks for one.
  const effTotal = totalMonths ?? defaults.months;
  const effCliff = cliffMonths ?? (totalMonths === 0 ? 0 : defaults.cliff);
  if (effTotal === 0 && effCliff > 0) return fail('invalid', 'Cliff (months) needs a vesting period: set Vesting (months) above 0, or the cliff to 0.');
  if (effCliff > effTotal) return fail('invalid', `Cliff (months) (${effCliff}) cannot be longer than the vesting period (${effTotal} months).`);

  const grant: PlannedGrantInput = {
    name,
    ...(row.mode === 'pct' ? { pct: amount } : { shares: amount }),
    ...(strikePrice !== undefined ? { strikePrice } : {}),
    ...(grantDate !== undefined ? { grantDate } : {}),
    ...(totalMonths !== undefined ? { totalMonths } : {}),
    ...(cliffMonths !== undefined ? { cliffMonths } : {}),
    ...(row.afterRound ? { afterRound: true } : {}),
  };
  return { row, number, status: 'ready', message: '', grant };
}

/** Rewrites an error from core in the view's words: the saved cap table is empty, or a row names "grants[i]". */
function viewError(message: string, ready: readonly EvaluatedGrantRow[]): string {
  if (/needs at least one holder with shares|saved cap table is empty/i.test(message)) {
    return 'Your saved cap table has no shares yet: add shareholders first, then plan option grants here.';
  }
  return message.replace(/grants\[(\d+)\](?: \(([^)]*)\))?/g, (whole, i: string) => {
    const r = ready[Number(i)];
    return r ? `Planned hire ${r.number}${r.row.name.trim() ? ` (${r.row.name.trim()})` : ''}` : whole;
  });
}

function summaryOf(rows: readonly EvaluatedGrantRow[], plan: EquityGrantPlan | null, error: string | null, waiting: number): string {
  if (error) return `Plan not counted: ${error}`;
  if (!plan) {
    if (rows.length === 0) return 'No planned hires yet.';
    const first = rows.find((r) => r.message)?.message ?? '';
    return `${rows.length} planned hire${rows.length === 1 ? '' : 's'} not counted yet: ${first}`;
  }
  const n = plan.grants.length;
  const pool = plan.pool;
  const poolText =
    pool.before <= 0
      ? 'No unissued option pool: every planned share dilutes current holders.'
      : pool.shortfall > 0
        ? `Option pool short by ${fmtNum(pool.shortfall)} shares.`
        : `Option pool covers it (${pool.pctUsed === null ? '0%' : fmtPct(pool.pctUsed, 1)} used, ${fmtNum(pool.after)} shares left).`;
  const nsi = plan.totals.newSharesIssued;
  const fdText = nsi === 0 ? 'Fully diluted shares unchanged.' : nsi > 0 ? `Fully diluted shares rise by ${fmtNum(nsi)}.` : `Fully diluted shares fall by ${fmtNum(-nsi)}.`;
  const waitingText = waiting > 0 ? ` ${waiting} planned hire${waiting === 1 ? '' : 's'} not counted yet.` : '';
  return `Plan: ${n} planned grant${n === 1 ? '' : 's'}, ${fmtNum(plan.totalShares)} shares (${fmtPct(plan.pctOfFullyDiluted, 4)} of fully diluted before). ${poolText} ${fdText}${waitingText}`;
}

/** The last plan worked out, by everything it depends on (the cap table view re-renders on every edit). */
let cache: { key: string; preview: GrantPlanPreview } | null = null;

/**
 * Works the planner draft out against the saved (or what-if) cap table: evaluates each row, builds the
 * `planOptionGrants` input from the ready rows and the plan defaults, and runs core's `planOptionGrants`
 * (cached by its inputs). Never throws: a problem becomes `error` and/or a row's `message`.
 */
export function evaluateGrantPlan(ws: Workspace, state: GrantPlannerState, today: string): GrantPlanPreview {
  const currency = ws.company?.currency ?? 'USD';
  const key = JSON.stringify([ws.capTable, currency, state, today]);
  if (cache && cache.key === key) return cache.preview;
  const planErrors: string[] = [];
  const defaults = planDefaults(state, planErrors);
  const rows = state.rows.map((row, i) => evaluateRow(row, i + 1, defaults));
  const ready = rows.filter((r) => r.status === 'ready');
  const counted = ready.length;
  const waiting = rows.length - counted;
  let plan: EquityGrantPlan | null = null;
  let error: string | null = planErrors[0] ?? null;
  if (!error && counted > 0) {
    const input: EquityGrantPlanInput = {
      grants: ready.map((r) => r.grant!),
      vesting: { ...(defaults.grantDate ? { grantDate: defaults.grantDate } : {}), totalMonths: defaults.months, cliffMonths: defaults.cliff },
      ...(defaults.strike !== undefined ? { strikePrice: defaults.strike } : {}),
      ...(defaults.asOf ? { asOf: defaults.asOf } : {}),
    };
    try {
      plan = planOptionGrants({ ...ws.capTable, currency }, input, { today });
    } catch (err) {
      error = viewError(err instanceof Error ? err.message : String(err), ready);
    }
  }
  const preview: GrantPlanPreview = { rows, plan, error, counted, waiting, summary: summaryOf(rows, plan, error, waiting) };
  cache = { key, preview };
  return preview;
}

// ---------------------------------------------------------------------------
// Applying the plan to the saved cap table
// ---------------------------------------------------------------------------

export interface GrantPlanApply {
  /** The option grants list after the plan (the saved list, a carried plain total, then the planned grants). */
  optionGrants: OptionGrant[];
  /** 0 when a saved plain `optionsGranted` total was carried as a grant (grants listed are the granted options). */
  optionsGranted?: number;
  /** The unissued pool lowered by the planned shares granted before the saved round (absent when nothing comes out of it). */
  optionPoolAvailable?: number;
  /** Planned grants added. */
  added: number;
}

/**
 * The option grants list that saves a plan: the planned grants as core modelled them (`plan.grants`: same
 * shares, strike, vesting and after-round), after the saved grants. A saved plain `optionsGranted` total with
 * no individual grants is carried as one grant named "Options granted" at strike 0, exactly as
 * `planOptionGrants` models it, so it stays granted options when grants are listed. The unissued pool falls by
 * the shares granted before the saved round (every share when no priced round is saved), so the saved cap
 * table then gives the plan's after state.
 */
export function grantsForCapTable(ws: Workspace, plan: EquityGrantPlan): GrantPlanApply {
  const existing = Array.isArray(ws.capTable.optionGrants) ? ws.capTable.optionGrants : [];
  const hasGrants = existing.some((g) => (Number(g?.shares) || 0) > 0);
  const plain = hasGrants ? 0 : Math.max(0, Number(ws.capTable.optionsGranted) || 0);
  const taken = new Set<string>();
  existing.forEach((g, i) => {
    const id = typeof g?.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 60) : `grant-${i + 1}`;
    taken.add(id.toLowerCase());
  });
  const uniqueId = (base: string): string => {
    let id = base;
    for (let n = 1; taken.has(id.toLowerCase()); n++) id = `${base}-${n}`;
    taken.add(id.toLowerCase());
    return id;
  };
  const carried: OptionGrant[] = plain > 0 ? [{ id: uniqueId('options-granted-carried'), holder: 'Options granted', shares: plain, strikePrice: 0 }] : [];
  const round = ws.capTable.round;
  const hasRound = !!round && (Number(round.preMoney) || 0) > 0 && (Number(round.investment) || 0) > 0;
  const planned: OptionGrant[] = plan.grants.map((g) => ({
    id: uniqueId(g.id),
    holder: g.holder,
    shares: g.shares,
    strikePrice: g.strikePrice,
    kind: g.kind,
    ...(g.afterRound ? { afterRound: true } : {}),
    ...(g.totalMonths !== null && g.totalMonths > 0 && g.grantDate !== null ? { grantDate: g.grantDate, totalMonths: g.totalMonths, cliffMonths: g.cliffMonths ?? 0 } : {}),
  }));
  const optionGrants = [...existing, ...carried, ...planned];
  const fromAvailable = plan.grants.reduce((t, g) => t + (!(hasRound && g.afterRound) ? g.shares : 0), 0);
  const out: GrantPlanApply = { optionGrants, added: planned.length };
  if (plain > 0) out.optionsGranted = 0;
  if (fromAvailable > 0) out.optionPoolAvailable = Math.max(0, (Number(ws.capTable.optionPoolAvailable) || 0) - fromAvailable);
  return out;
}

/** The `fk_save_section` data for a plan: only the fields that change. */
export function grantPlanSaveData(applied: GrantPlanApply): Record<string, unknown> {
  return {
    optionGrants: applied.optionGrants,
    ...(applied.optionsGranted !== undefined ? { optionsGranted: applied.optionsGranted } : {}),
    ...(applied.optionPoolAvailable !== undefined ? { optionPoolAvailable: applied.optionPoolAvailable } : {}),
  };
}

// ---------------------------------------------------------------------------
// Seeding from an `equity_grant_planner` result
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && dayNumber(v) !== null;

interface SeedGrant {
  holder: string;
  shares: number;
  requestedPct: number | null;
  strikePrice: number;
  afterRound: boolean;
  totalMonths: number | null;
  cliffMonths: number | null;
  grantDate: string | null;
}

/** Reads the grants of an `equity_grant_planner` result strictly; null when the payload is anything else. */
function readSeedGrants(payload: unknown): { asOf: string; grants: SeedGrant[] } | null {
  if (!isObj(payload)) return null;
  const { grants: raw, asOf } = payload;
  if (!isIsoDate(asOf) || !plausibleDate(asOf)) return null;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PLAN_GRANTS) return null;
  const grants: SeedGrant[] = [];
  for (const g of raw) {
    if (!isObj(g)) return null;
    const { holder, shares, requestedPct, strikePrice, afterRound, totalMonths, cliffMonths, grantDate } = g;
    if (typeof holder !== 'string' || holder.trim() === '' || holder.length > 80) return null;
    if (!isFiniteNum(shares) || !Number.isInteger(shares) || shares < 1 || shares > MAX_GRANT_SHARES) return null;
    if (requestedPct !== null && requestedPct !== undefined && (!isFiniteNum(requestedPct) || requestedPct <= 0 || requestedPct > MAX_PCT)) return null;
    if (!isFiniteNum(strikePrice) || strikePrice < 0 || strikePrice > MAX_GRANT_STRIKE) return null;
    if (typeof afterRound !== 'boolean') return null;
    if (totalMonths !== null && !wholeIn(totalMonths as number | null, 0, MAX_GRANT_VESTING_MONTHS)) return null;
    if (cliffMonths !== null && !wholeIn(cliffMonths as number | null, 0, MAX_GRANT_VESTING_MONTHS)) return null;
    if (grantDate !== null && !isIsoDate(grantDate)) return null;
    grants.push({
      holder,
      shares,
      requestedPct: isFiniteNum(requestedPct) ? requestedPct : null,
      strikePrice,
      afterRound,
      totalMonths: isFiniteNum(totalMonths) ? totalMonths : null,
      cliffMonths: isFiniteNum(cliffMonths) ? cliffMonths : null,
      grantDate: typeof grantDate === 'string' ? grantDate : null,
    });
  }
  return { asOf, grants };
}

/**
 * When the assistant's result is an `equity_grant_planner` plan, rebuilds the planner draft from it (grants
 * as shares or percent, each grant's resolved strike, vesting and date as its own overrides, the first
 * grant's vesting as the plan defaults, the result's asOf) so the panel shows the same numbers and can be
 * adjusted; returns true. Any other payload leaves the founder's draft alone and returns false. Never throws.
 */
export function seedGrantPlannerFromResult(payload: unknown): boolean {
  const read = readSeedGrants(payload);
  if (!read) return false;
  const first = read.grants[0]!;
  const planMonths = first.totalMonths === null ? '0' : String(first.totalMonths);
  const planCliff = first.cliffMonths === null ? '0' : String(first.cliffMonths);
  const planDate = first.grantDate ?? '';
  const next = newGrantPlannerState();
  next.asOf = read.asOf;
  next.months = planMonths;
  next.cliff = planCliff;
  next.grantDate = planDate;
  for (const g of read.grants) {
    const months = g.totalMonths === null ? '0' : String(g.totalMonths);
    const cliff = g.cliffMonths === null ? '0' : String(g.cliffMonths);
    const date = g.grantDate ?? '';
    const row = addGrantRow(next);
    row.name = g.holder;
    row.mode = g.requestedPct !== null ? 'pct' : 'shares';
    if (g.requestedPct !== null) row.pct = String(g.requestedPct);
    else row.shares = String(g.shares);
    row.strike = String(g.strikePrice);
    row.months = months === planMonths ? '' : months;
    row.cliff = cliff === planCliff ? '' : cliff;
    row.date = date === planDate ? '' : date;
    row.afterRound = g.afterRound;
  }
  planner = next;
  return true;
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

/** "48 mo, cliff 12 (2028-12-28); granted 2026-12-28", as the assistant's report writes it. */
export function grantVestingText(g: EquityGrantPlan['grants'][number]): string {
  if (g.totalMonths === null || g.grantDate === null) return 'No vesting';
  if (g.cliffMonths !== null && g.cliffMonths > 0) return `${g.totalMonths} mo, cliff ${g.cliffMonths}${g.cliffDate ? ` (${g.cliffDate})` : ''}; granted ${g.grantDate}`;
  return `${g.totalMonths} mo, no cliff; granted ${g.grantDate}`;
}

const deltaPts = (d: number): string => {
  if (!Number.isFinite(d) || Math.abs(d) < 0.005) return '–';
  return `${d > 0 ? '+' : '-'}${Math.abs(d).toFixed(2)} pts`;
};

function grantRowHtml(row: GrantPlanRow, number: number, evaluated: EvaluatedGrantRow, c: string): string {
  const named = row.name.trim();
  const who = `planned hire ${number}`;
  const group = named ? `${who}: ${named}` : who;
  const pctMode = row.mode === 'pct';
  const amountLabel = pctMode ? '% of fully diluted' : 'Shares';
  const amountValue = pctMode ? row.pct : row.shares;
  const amountAria = pctMode ? `Percent of fully diluted shares, ${who}` : `Shares, ${who}`;
  const msg = evaluated.message
    ? `<p class='gp-msg${evaluated.status === 'invalid' ? ' gp-bad' : ''}' id='gp-${row.id}-msg'>${esc(evaluated.message)}</p>`
    : '';
  const edit = (field: string): string => `data-act='${GP_EDIT_ACTION}' data-row='${row.id}' data-k='${field}'`;
  return `<div class='grantrow gprow' role='group' aria-label='Planned hire ${number}: ${esc(named || 'not named yet')}'${evaluated.message ? ` aria-describedby='gp-${row.id}-msg'` : ''}>
      <label class='f'><span>Hire or holder</span><input type='text' id='gp-${row.id}-name' maxlength='80' ${edit('name')} value='${esc(row.name)}' placeholder='e.g. Senior engineer' aria-label='Name, ${who}'></label>
      <label class='f'><span>Grant as</span><select id='gp-${row.id}-mode' ${edit('mode')} aria-label='Grant as shares or percent of fully diluted, ${who}'><option value='shares'${pctMode ? '' : ' selected'}>Shares</option><option value='pct'${pctMode ? ' selected' : ''}>% of fully diluted</option></select></label>
      <label class='f'><span>${amountLabel}</span><input type='number' min='${pctMode ? '0.0001' : '1'}'${pctMode ? ` max='${MAX_PCT}'` : ''} step='${pctMode ? 'any' : '1'}' id='gp-${row.id}-amount' ${edit(pctMode ? 'pct' : 'shares')} value='${esc(amountValue)}' aria-label='${amountAria}'></label>
      <label class='f'><span>Strike (${esc(c)})</span><input type='number' min='0' step='any' id='gp-${row.id}-strike' ${edit('strike')} value='${esc(row.strike)}' placeholder='Default' aria-label='Strike price (${esc(c)}), ${who}'></label>
      <label class='f'><span>Vesting months</span><input type='number' min='0' max='${MAX_GRANT_VESTING_MONTHS}' step='1' id='gp-${row.id}-months' ${edit('months')} value='${esc(row.months)}' placeholder='Default' aria-label='Vesting period in months, ${who}'></label>
      <label class='f'><span>Cliff months</span><input type='number' min='0' max='${MAX_GRANT_VESTING_MONTHS}' step='1' id='gp-${row.id}-cliff' ${edit('cliff')} value='${esc(row.cliff)}' placeholder='Default' aria-label='Cliff in months, ${who}'></label>
      <label class='f'><span>Grant date</span><input type='date' min='${DATE_MIN}' max='${DATE_MAX}' id='gp-${row.id}-date' ${edit('date')} value='${esc(row.date)}' aria-label='Grant date, ${who}'></label>
      <label class='f'><span>Granted</span><select id='gp-${row.id}-after' ${edit('afterRound')} aria-label='Granted before or after the priced round closes, ${who}'><option value='0'${row.afterRound ? '' : ' selected'}>Before the round</option><option value='1'${row.afterRound ? ' selected' : ''}>After the round closes</option></select></label>
      <button type='button' data-act='${GP_REMOVE_ACTION}' data-row='${row.id}' id='gp-${row.id}-remove' aria-label='Remove ${esc(group)}'>×</button>
    </div>${msg}`;
}

function planResultHtml(preview: GrantPlanPreview, ws: Workspace, c: string): string {
  if (preview.error) return `<div class='banner gp-banner' role='alert'>${esc(preview.error)}</div>`;
  const plan = preview.plan;
  if (!plan) {
    const text =
      preview.rows.length === 0
        ? 'No planned hires yet. Add a planned hire to see the shares it grants, its vesting, what it takes from the unissued option pool and how it changes everyone else\u2019s ownership.'
        : `Fill in the name and shares or percent for each planned hire to see the plan. ${preview.waiting} planned hire${preview.waiting === 1 ? '' : 's'} not counted yet.`;
    return `<p class='muted gp-empty'>${esc(text)}</p>`;
  }
  const pool = plan.pool;
  const nsi = plan.totals.newSharesIssued;
  const poolSub =
    pool.before > 0
      ? pool.shortfall > 0
        ? `short by ${fmtNum(pool.shortfall)} of ${fmtNum(pool.before)} before`
        : `${pool.pctUsed === null ? '0%' : fmtPct(pool.pctUsed, 1)} used; ${fmtNum(pool.before)} before`
      : 'no unissued pool before the plan';
  const tiles = `<div class='tiles gp-tiles'>
      ${tile('Planned shares', fmtNum(plan.totalShares), `${plan.grants.length} planned grant${plan.grants.length === 1 ? '' : 's'}`, '')}
      ${tile('Share of fully diluted', fmtPct(plan.pctOfFullyDiluted, 4), `${fmtPct(plan.pctAfter, 4)} after the plan`, '')}
      ${tile('Option pool left', fmtNum(pool.after), poolSub, pool.before <= 0 || pool.shortfall > 0 ? 'g-ok' : '')}
      ${tile('Fully diluted shares', fmtNum(plan.totals.fullyDilutedAfter), nsi === 0 ? `unchanged (${fmtNum(plan.totals.fullyDilutedBefore)})` : `${nsi > 0 ? '+' : ''}${fmtNum(nsi)} vs ${fmtNum(plan.totals.fullyDilutedBefore)}`, nsi > 0 ? 'g-ok' : '')}
    </div>`;
  const grantRows = plan.grants
    .map(
      (g) =>
        `<tr><th scope='row'>${esc(g.holder)}${g.afterRound ? ` <span class='muted'>(after the round)</span>` : ''}</th><td>${esc(fmtNum(g.shares))}</td><td>${esc(fmtPct(g.pctOfFullyDiluted, 4))}</td><td>${esc(fmtPct(g.pctAfter, 4))}</td><td>${esc(g.strikePrice > 0 ? fmtSharePrice(g.strikePrice, c) : `${c} 0`)}</td><td>${esc(grantVestingText(g))}</td><td>${esc(fmtNum(g.vestedAtAsOf))}</td><td>${esc(fmtNum(g.unvestedAtAsOf))}</td></tr>`,
    )
    .join('');
  const totalRow = `<tr class='total'><th scope='row'>Total</th><td>${esc(fmtNum(plan.totalShares))}</td><td>${esc(fmtPct(plan.pctOfFullyDiluted, 4))}</td><td>${esc(fmtPct(plan.pctAfter, 4))}</td><td></td><td></td><td></td><td></td></tr>`;
  const notes: string[] = [];
  notes.push(`Unissued option pool: ${fmtNum(pool.before)} shares before (${fmtPct(pool.pctBefore, 2)} of fully diluted) → ${fmtNum(pool.after)} after (${fmtPct(pool.pctAfter, 2)}).`);
  if (pool.before > 0) {
    notes.push(
      pool.sufficient
        ? `The plan uses ${fmtNum(pool.used)} shares (${pool.pctUsed === null ? '0%' : fmtPct(pool.pctUsed, 1)} of the pool): the pool covers it.`
        : `The plan uses ${fmtNum(pool.used)} shares: the pool is short by ${fmtNum(pool.shortfall)} shares.`,
    );
  } else {
    notes.push(`No unissued option pool before the plan: the ${fmtNum(pool.used)} planned shares add to fully diluted shares.`);
  }
  const noteItems = [`<li>${esc(notes[0]!)}</li>`, `<li>${esc(notes[1]!)}</li>`, ...plan.warnings.map((w) => `<li class='gp-warn'>Warning: ${esc(w)}</li>`)].join('');
  const changed = plan.holders.filter((h) => Math.abs(h.deltaShares) > 1e-6 || Math.abs(h.deltaPct) > 1e-6);
  const effectRows = [
    ...changed.map(
      (h) =>
        `<tr><th scope='row'>${esc(h.holder)}</th><td>${esc(fmtNum(h.beforeShares))}</td><td>${esc(fmtNum(h.afterShares))}</td><td>${esc(fmtPct(h.beforePct, 2))}</td><td>${esc(fmtPct(h.afterPct, 2))}</td><td>${esc(deltaPts(h.deltaPct))}</td></tr>`,
    ),
    ...plan.added.map((a) => `<tr><th scope='row'>${esc(a.holder)}</th><td>–</td><td>${esc(fmtNum(a.shares))}</td><td>–</td><td>${esc(fmtPct(a.pct, 2))}</td><td>new</td></tr>`),
  ].join('');
  const effect = effectRows
    ? `<div class='scroll' tabindex='0' role='region' aria-label='Effect of the plan on the cap table, scrollable'><table class='gp-effect'><caption class='sr-only'>Cap table effect of the plan: each changed holder&#39;s shares and ownership before and after</caption><tr><th scope='col'>Holder</th><th scope='col'>Shares before</th><th scope='col'>Shares after</th><th scope='col'>Ownership before</th><th scope='col'>Ownership after</th><th scope='col'>Change</th></tr>${effectRows}</table></div>`
    : `<p class='muted'>No holder&#39;s shares or ownership change.</p>`;
  const applied = grantsForCapTable(ws, plan);
  const n = plan.grants.length;
  const tooMany = applied.optionGrants.length > MAX_OPTION_GRANTS;
  const action = tooMany
    ? `<p class='muted gp-too-many'>Your cap table already has ${applied.optionGrants.length - n} option grants and holds up to ${MAX_OPTION_GRANTS}: remove some before adding this plan.</p>`
    : `<div class='gp-actions'><button type='button' data-act='${GP_APPLY_ACTION}' id='gp-apply'>${esc(`Add ${n} planned grant${n === 1 ? '' : 's'} to my option grants`)}</button></div>
      <p class='muted'>Saves these ${n} grant${n === 1 ? '' : 's'} to your option grants with their strike, vesting${n === 1 ? '' : 's'} and after-round setting, and lowers the unissued option pool by the shares granted before the round, so your cap table then matches what the plan shows. The planned rows are cleared. A planning model, not legal or tax advice.</p>`;
  return `${tiles}
    <h3>Planned grants <span class='muted'>· vesting measured at ${esc(plan.asOf)}</span></h3>
    <div class='scroll' tabindex='0' role='region' aria-label='Planned grants, scrollable'><table class='gp-table'><caption class='sr-only'>Planned option grants: shares, percent of fully diluted shares before and after the plan, strike, vesting and vested and unvested shares at ${esc(plan.asOf)}</caption><tr><th scope='col'>Hire or holder</th><th scope='col'>Shares</th><th scope='col'>% FD before</th><th scope='col'>% FD after</th><th scope='col'>Strike</th><th scope='col'>Vesting</th><th scope='col'>Vested</th><th scope='col'>Unvested</th></tr>${grantRows}${totalRow}</table></div>
    <h3>Option pool and warnings</h3>
    <ul class='insights gp-notes'>${noteItems}</ul>
    <h3>Effect on the cap table <span class='muted'>· fully diluted ${esc(fmtNum(plan.totals.fullyDilutedBefore))} → ${esc(fmtNum(plan.totals.fullyDilutedAfter))} shares</span></h3>
    ${effect}
    ${action}`;
}

/**
 * The grant planner panel as markup (pure: takes the draft). Empty of rows it shows the defaults, an empty
 * state and "Add a planned hire"; with rows it opens and shows each row with its message, the plan, the pool
 * cost and the dilution. Every value is escaped; tables scroll sideways inside named focusable regions.
 */
export function renderGrantPlanner(ws: Workspace, state: GrantPlannerState, today: string): string {
  const c = ws.company?.currency || 'USD';
  const preview = evaluateGrantPlan(ws, state, today);
  const rowsHtml = state.rows.map((row, i) => grantRowHtml(row, i + 1, preview.rows[i]!, c)).join('');
  const open = state.rows.length > 0 ? ' open' : '';
  const edit = (field: string): string => `data-act='${GP_EDIT_ACTION}' data-k='${field}'`;
  const defaults = `<h3>Defaults for every planned grant</h3>
    <div class='fields gp-defaults'>
      <label class='f'><span>Measure vesting at</span><input type='date' id='gp-asof' min='${DATE_MIN}' max='${DATE_MAX}' ${edit('asOf')} value='${esc(state.asOf)}' aria-label='Date vesting is measured at (leave blank for today)'><em>blank = today (${esc(today)})</em></label>
      <label class='f'><span>Grant date</span><input type='date' id='gp-grant-date' min='${DATE_MIN}' max='${DATE_MAX}' ${edit('grantDate')} value='${esc(state.grantDate)}' aria-label='Grant date for every planned grant without its own (leave blank for the date vesting is measured at)'><em>blank = measured at</em></label>
      <label class='f'><span>Vesting (months)</span><input type='number' id='gp-months' min='0' max='${MAX_GRANT_VESTING_MONTHS}' step='1' ${edit('months')} value='${esc(state.months)}' placeholder='${DEFAULT_GRANT_TOTAL_MONTHS}' aria-label='Default vesting period in months for every planned grant'><em>0 = no vesting</em></label>
      <label class='f'><span>Cliff (months)</span><input type='number' id='gp-cliff' min='0' max='${MAX_GRANT_VESTING_MONTHS}' step='1' ${edit('cliff')} value='${esc(state.cliff)}' placeholder='${DEFAULT_GRANT_CLIFF_MONTHS}' aria-label='Default cliff in months for every planned grant'></label>
      <label class='f'><span>Strike price (${esc(c)})</span><input type='number' id='gp-strike' min='0' step='any' ${edit('strike')} value='${esc(state.strike)}' placeholder='Round price' aria-label='Default strike price (${esc(c)}) for every planned grant (blank: the saved round price per share, else 0)'><em>blank = round price, else 0</em></label>
    </div>`;
  const add = `<p class='gp-add-row'><button type='button' data-act='${GP_ADD_ACTION}' id='gp-add'>+ Add a planned hire</button></p>`;
  return `<details class='detail gp-panel' id='${GRANT_PLANNER_ID}' data-keep='${GRANT_PLANNER_KEEP}'${open}>
    <summary>Grant planner: plan option grants for planned hires</summary>
    <h2>Grant planner</h2>
    <p class='muted'>Plan option grants for the hires you want to make on this cap table: give each planned hire shares or a percent of fully diluted shares, a strike and vesting, and see what the plan costs the unissued option pool and how it dilutes current holders. It uses the same model as the assistant&#39;s equity grant planner; a grant field left blank takes the default above. Nothing here is saved until you add the grants to your option grants. A planning model, not legal or tax advice.</p>
    ${defaults}
    <h3>Planned hires</h3>
    <div class='list gp-list' id='gp-rows'>${rowsHtml}</div>
    ${add}
    ${planResultHtml(preview, ws, c)}
  </details>`;
}

/** The grant planner panel for the cap table view, from the module's draft. */
export function grantPlannerPanel(s: Pick<State, 'workspace' | 'today'>): string {
  return renderGrantPlanner(s.workspace, planner, s.today || '');
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

registerAction({
  id: GP_ADD_ACTION,
  run(a) {
    const st = getGrantPlannerState();
    if (st.rows.length >= MAX_PLAN_GRANTS) {
      a.setStatus(`Up to ${MAX_PLAN_GRANTS} planned grants can be planned at once.`, 'warn');
      return;
    }
    const row = addGrantRow(st);
    a.focusAfterRender(`#gp-${row.id}-name`);
    a.setStatus('Added a planned hire: enter its name and shares or percent.', 'info');
    a.render();
  },
});

registerAction({
  id: GP_REMOVE_ACTION,
  run(a) {
    const st = getGrantPlannerState();
    const id = a.el.dataset.row ?? '';
    const index = st.rows.findIndex((r) => r.id === id);
    if (index < 0) return;
    const [gone] = st.rows.splice(index, 1);
    const next = st.rows[Math.min(index, st.rows.length - 1)];
    a.focusAfterRender(next ? `#gp-${next.id}-remove` : '#gp-add');
    const named = gone?.name.trim() ?? '';
    a.setStatus(named ? `Removed planned hire ${named}.` : 'Removed the planned hire.', 'info');
    a.render();
  },
});

registerAction({
  id: GP_EDIT_ACTION,
  run(a) {
    const el = a.el as HTMLInputElement | HTMLSelectElement;
    const raw = typeof el.value === 'string' ? el.value : '';
    const k = a.el.dataset.k ?? '';
    const rowId = a.el.dataset.row;
    const st = getGrantPlannerState();
    if (rowId) {
      const row = st.rows.find((r) => r.id === rowId);
      if (!row) return;
      if (k === 'name') row.name = raw.slice(0, 80);
      else if (k === 'mode') row.mode = raw === 'pct' ? 'pct' : 'shares';
      else if (k === 'shares') row.shares = raw;
      else if (k === 'pct') row.pct = raw;
      else if (k === 'strike') row.strike = raw;
      else if (k === 'months') row.months = raw;
      else if (k === 'cliff') row.cliff = raw;
      else if (k === 'date') row.date = raw;
      else if (k === 'afterRound') row.afterRound = raw === '1';
    } else if (k === 'asOf') st.asOf = raw;
    else if (k === 'grantDate') st.grantDate = raw;
    else if (k === 'months') st.months = raw;
    else if (k === 'cliff') st.cliff = raw;
    else if (k === 'strike') st.strike = raw;
    const preview = evaluateGrantPlan(a.state.workspace, st, a.state.today);
    a.setStatus(preview.summary, preview.error ? 'warn' : preview.rows.some((r) => r.status === 'invalid') ? 'warn' : 'info');
    a.render();
  },
});

registerAction({
  id: GP_APPLY_ACTION,
  mutates: true,
  async run(a) {
    const s = a.state;
    const ws = s.workspace;
    const st = getGrantPlannerState();
    const preview = evaluateGrantPlan(ws, st, s.today);
    if (!preview.plan || preview.plan.grants.length === 0) {
      a.setStatus(preview.error ? `Nothing added: ${preview.error}` : 'Nothing to add yet: fill in at least one planned hire (name and shares or percent).', 'warn');
      return;
    }
    const applied = grantsForCapTable(ws, preview.plan);
    if (applied.optionGrants.length > MAX_OPTION_GRANTS) {
      a.setStatus(`Not added: a cap table holds up to ${MAX_OPTION_GRANTS} option grants. Remove some first.`, 'warn');
      return;
    }
    const n = applied.added;
    const note = `Added ${n} planned grant${n === 1 ? '' : 's'} to your option grants.`;
    const data = grantPlanSaveData(applied);
    // The rows that went in are cleared; an unfinished row stays for the founder to finish.
    const appliedIds = new Set(preview.rows.filter((r) => r.status === 'ready').map((r) => r.row.id));
    const clearApplied = (): void => {
      const live = getGrantPlannerState();
      live.rows = live.rows.filter((r) => !appliedIds.has(r.id));
      a.focusAfterRender('#gp-add');
      a.render();
    };
    if (a.ctx.demo) {
      ws.capTable.optionGrants = applied.optionGrants;
      if (applied.optionsGranted !== undefined) ws.capTable.optionsGranted = applied.optionsGranted;
      if (applied.optionPoolAvailable !== undefined) ws.capTable.optionPoolAvailable = applied.optionPoolAvailable;
      clearApplied();
      a.setStatus(`${note} (demo, not saved).`, 'ok');
      return;
    }
    const ok = await a.callTool('fk_save_section', { section: 'capTable', data, view: 'captable' }, { ok: `${note} Saved.` });
    if (ok) clearApplied();
  },
});
