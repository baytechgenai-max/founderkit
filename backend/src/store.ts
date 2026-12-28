/**
 * Workspace store: one human-readable JSON file on the local disk.
 * Default location is ~/.founderkit/workspace.json (override with FOUNDERKIT_HOME).
 */
import { promises as fs, readFileSync, readlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type {
  CapTableInput,
  CashEvent,
  Hire,
  Holder,
  HolderKind,
  Investor,
  LiquidationTerms,
  MetricsInput,
  OptionGrant,
  PayToPlay,
  PoolTopUp,
  PreferredTerms,
  PricedRound,
  RunwayInput,
  Safe,
  SecondarySale,
  ConvertibleNote,
  FollowUp,
  FollowUpStatus,
  SentUpdate,
  UpdateFigures,
  UpdateNarrative,
} from '@founderkit/core';
import { ANTI_DILUTION_TYPES, dayNumber, FOLLOW_UP_STATUSES, sampleSentUpdate, type AntiDilution, type SampleLastUpdate, isStage, MAX_LATER_ROUNDS, MAX_OFFERS, MAX_OPTION_GRANTS, MAX_SECONDARIES, plausibleDate } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';

export interface Workspace {
  version: 1;
  /** True until the founder replaces the bundled sample data. */
  isSample: boolean;
  company: { name: string; currency: string; stage?: string };
  runway: RunwayInput;
  capTable: CapTableInput;
  metrics: MetricsInput;
  pipeline: { roundName?: string; target: number | null; investors: Investor[] };
  /**
   * Investor updates: the draft the assistant and the founder are writing, and the updates recorded as
   * sent (oldest first, at most `MAX_SENT_UPDATES`). Not a revisioned section: recording appends under the
   * store's lock, and the draft is free text where the last save wins. Optional only so older code and
   * tests that build a workspace by hand still type-check; `repairWorkspace` always fills it in.
   */
  updates?: { draft: UpdateNarrative | null; sent: SentUpdate[] };
  updatedAt: string;
}

/** How many sent updates the workspace keeps (three years of monthly updates). */
export const MAX_SENT_UPDATES = 36;
/** Bounds of the update narrative, shared with the tool schema. */
export const UPDATE_LIMITS = { items: 8, itemChars: 400, period: 80, signoff: 80, text: 20_000 } as const;

const sampleData = sample as unknown as {
  company: { name: string };
  pipeline: { investors: Array<{ id?: string }> };
};


/** Name of the bundled sample company, used to decide whether a name was chosen by the founder. */
export const SAMPLE_COMPANY_NAME = sampleData.company.name;

/** Ids of the bundled sample investors, so founder-added investors can survive the sample being replaced. */
export const SAMPLE_INVESTOR_IDS: ReadonlySet<string> = new Set(
  sampleData.pipeline.investors.map((i) => i.id).filter((id): id is string => typeof id === 'string'),
);

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Calendar date in the machine's local timezone, YYYY-MM-DD. */
export function isoDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Calendar month in the machine's local timezone, YYYY-MM. */
export function currentMonth(d: Date = new Date()): string {
  return isoDate(d).slice(0, 7);
}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export function sampleWorkspace(now: Date = new Date()): Workspace {
  const raw = structuredClone(sample) as unknown as {
    company: Workspace['company'];
    runway: RunwayInput;
    capTable: CapTableInput;
    metrics: MetricsInput;
    pipeline: {
      roundName?: string;
      target: number | null;
      investors: Array<Investor & { lastContactDaysAgo?: number; nextStepDaysFromNow?: number }>;
    };
    lastUpdate: SampleLastUpdate;
  };
  const stamp = now.toISOString();
  const shift = (days: number): string => isoDate(new Date(now.getTime() + days * 86_400_000));
  const investors: Investor[] = raw.pipeline.investors.map((inv) => {
    const { lastContactDaysAgo, nextStepDaysFromNow, ...rest } = inv;
    const lastContact =
      typeof lastContactDaysAgo === 'number'
        ? isoDate(new Date(now.getTime() - lastContactDaysAgo * 86_400_000))
        : undefined;
    const nextStepBy = typeof nextStepDaysFromNow === 'number' ? shift(nextStepDaysFromNow) : undefined;
    return { ...rest, lastContact, nextStepBy, createdAt: stamp, updatedAt: stamp };
  });
  const ws: Workspace = {
    version: 1,
    isSample: true,
    company: raw.company,
    runway: raw.runway,
    capTable: raw.capTable,
    metrics: raw.metrics,
    pipeline: { roundName: raw.pipeline.roundName, target: raw.pipeline.target, investors },
    updates: { draft: null, sent: [sampleSentUpdate(raw.company, raw.pipeline.roundName, raw.lastUpdate, now)] },
    updatedAt: stamp,
  };
  assignRowIds(ws);
  return ws;
}

export function emptyWorkspace(now: Date = new Date()): Workspace {
  return {
    version: 1,
    isSample: false,
    company: { name: 'My company', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
    updates: { draft: null, sent: [] },
    updatedAt: now.toISOString(),
  };
}

/** The reply note after a view edit adopted the sample (see `adoptSample`). */
export const ADOPTED_NOTE =
  'This is now your workspace: the numbers on screen were kept, including sample rows you have not changed. Delete what does not apply.';

/**
 * Adopts the sample in place: the founder's first save from the view makes the workspace
 * theirs (key_decisions/2026-12-11-sample-semantics.md, option C, accepted 2026-12-11).
 * Unlike numbers from the conversation (`fromModel` in server.ts), which replace the
 * sample, nothing is dropped: every number and row stays as it is. Only the bundled
 * company name, if the founder has not changed it, becomes the empty workspace's name,
 * so nothing still says "sample". Call it inside `Store.update` after the edit is applied.
 * Returns whether the workspace was a sample (and so was adopted now).
 */
export function adoptSample(w: Workspace): boolean {
  if (!w.isSample) return false;
  w.isSample = false;
  if (w.company.name === SAMPLE_COMPANY_NAME) w.company.name = emptyWorkspace().company.name;
  // The sample's past investor update was never sent by this founder: it must not become the
  // baseline their first real update is compared with.
  if (w.updates) w.updates.sent = w.updates.sent.filter((u) => !u.sample);
  return true;
}

// ---------------------------------------------------------------------------
// Repair: a hand-edited or older file must never crash a tool or a view.
// ---------------------------------------------------------------------------

type Dict = Record<string, unknown>;
const dict = (v: unknown): Dict => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {});
const numOr = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const strOr = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const monthNo = (v: unknown): number => clamp(Math.round(numOr(v, 1)), 1, 120);
/** Share counts are whole numbers (optimize call 9); a hand-edited fraction is rounded, as CSV import does. */
const shareCount = (v: unknown, fallback = 0): number => Math.max(0, Math.round(numOr(v, fallback)));

const HOLDER_KINDS = ['founder', 'investor', 'employee', 'advisor', 'other'] as const;

// Rows of the five editable lists. Each row has a stable `id`, so two windows can edit
// different rows of one list and the server can merge them (see `rows.ts`).

/** The lists whose rows the view edits one at a time, and the section each belongs to. */
export const ROW_LISTS = {
  holders: 'capTable',
  safes: 'capTable',
  hires: 'runway',
  raises: 'runway',
  oneOffs: 'runway',
} as const;
export type RowList = keyof typeof ROW_LISTS;
export const ROW_LIST_NAMES = Object.keys(ROW_LISTS) as RowList[];

const ID_PREFIX: Record<RowList | 'investors' | 'notes' | 'grants', string> = {
  notes: 'note',
  grants: 'grant',
  holders: 'holder',
  safes: 'safe',
  hires: 'hire',
  raises: 'raise',
  oneOffs: 'cost',
  investors: 'inv',
};

/** Longest id the save tools accept (`schemas.ts`). */
const MAX_ID = 60;
/**
 * Most rows of each list a workspace file can hold (the tools' schema limits): a hostile 5 MB workspace file
 * with 150,000 holders is cut to 1,000 like any other invalid row, and `import_workspace` lists what was left
 * out. Keeps every downstream computation and the view's HTML bounded.
 */
const MAX_HOLDERS = 1000;
const MAX_SAFES = 100;
const MAX_HIRES = 200;
const MAX_RAISES = 50;
const MAX_ONEOFFS = 100;
const MAX_INVESTORS = 1000;

function repairHire(input: unknown): Hire | null {
  const h = dict(input);
  if (Object.keys(h).length === 0) return null;
  return {
    id: strOr(h.id) || undefined,
    month: monthNo(h.month),
    monthlyCost: Math.max(0, numOr(h.monthlyCost)),
    title: strOr(h.title).slice(0, 80) || undefined,
  };
}

function repairCashEvent(input: unknown): CashEvent | null {
  const e = dict(input);
  if (Object.keys(e).length === 0) return null;
  return {
    id: strOr(e.id) || undefined,
    month: monthNo(e.month),
    amount: Math.max(0, numOr(e.amount)),
    label: strOr(e.label).slice(0, 80) || undefined,
  };
}

/**
 * Liquidation terms as stored: only the keys that were given, so a file without them (every file
 * before 2026-12-15) repairs to the same JSON and keeps its revisions. Missing keys mean the
 * standard terms (1x, non-participating, seniority 0). `undefined` when nothing valid is set.
 */
function repairTerms(input: unknown): LiquidationTerms | undefined {
  const t = dict(input);
  const out: LiquidationTerms = {};
  if (typeof t.multiple === 'number' && Number.isFinite(t.multiple)) out.multiple = clamp(t.multiple, 0, 10);
  if (typeof t.participating === 'boolean') out.participating = t.participating;
  if (typeof t.participationCap === 'number' && Number.isFinite(t.participationCap)) out.participationCap = clamp(t.participationCap, 0, 20);
  if (typeof t.seniority === 'number' && Number.isFinite(t.seniority)) out.seniority = clamp(Math.round(t.seniority), 0, 20);
  return Object.keys(out).length ? out : undefined;
}

/** A holder's preferred terms; `undefined` (common stock) unless a positive amount invested is given. */
function repairPreferred(input: unknown): PreferredTerms | undefined {
  const p = dict(input);
  const invested = numOr(p.invested);
  if (!(invested > 0)) return undefined;
  const series = strOr(p.series).trim().slice(0, 80);
  return { invested: Math.min(invested, 1e12), ...(series ? { series } : {}), ...repairTerms(p) };
}

/**
 * A pro rata take-up (percent), stored only when above 0, so a file without pro rata rights (every file before
 * 2026-12-19) repairs to the same JSON and keeps its revisions.
 */
const proRata = (v: unknown): { proRataPct?: number } => {
  const pct = clamp(numOr(v), 0, 100);
  return pct > 0 ? { proRataPct: pct } : {};
};
/**
 * A real YYYY-MM-DD date from 1970 to 2100, or nothing (a hand-edited "2026-02-30" is dropped rather than rolled
 * over; so is a year the engine refuses, such as 0202: QA 2026-12-19, B2).
 */
const date = (key: string, v: unknown): Record<string, string> => {
  const d = strOr(v).trim();
  return plausibleDate(d) ? { [key]: d } : {};
};

/** Both dates are real and the maturity comes before the issue date. */
const maturityFirst = (issue: unknown, maturity: unknown): boolean => {
  const a = dayNumber(strOr(issue).trim());
  const b = dayNumber(strOr(maturity).trim());
  return a !== null && b !== null && b < a;
};

function repairHolder(input: unknown): Holder | null {
  const h = dict(input);
  // An empty name is no name: the tool schemas require at least one character (z.string().min(1)), and a hand-edited
  // or imported row with `name: ""` could never be saved back. Left out like a row with no name at all.
  if (typeof h.name !== 'string' || h.name === '') return null;
  const preferred = repairPreferred(h.preferred);
  return {
    id: strOr(h.id) || undefined,
    name: strOr(h.name, 'Holder').slice(0, 80),
    kind: (HOLDER_KINDS.includes(strOr(h.kind) as HolderKind) ? strOr(h.kind) : 'other') as HolderKind,
    shares: shareCount(h.shares),
    ...(preferred ? { preferred } : {}),
    ...proRata(h.proRataPct),
  };
}

function repairSafe(input: unknown): Safe | null {
  const s = dict(input);
  if (typeof s.investor !== 'string' || s.investor === '') return null;
  return {
    id: strOr(s.id) || undefined,
    investor: strOr(s.investor, 'SAFE').slice(0, 80),
    amount: Math.max(0, numOr(s.amount)),
    kind: s.kind === 'pre-money' ? ('pre-money' as const) : ('post-money' as const),
    cap: Math.max(0, numOr(s.cap)),
    discountPct: clamp(numOr(s.discountPct), 0, 90),
    ...proRata(s.proRataPct),
  };
}

/** A convertible note as stored (2026-12-19): dates only when they are real dates, pro rata only when set.
 *  Anti-dilution and MFN (2026-12-22) are stored only when set, so older files keep their revisions. */
export function repairNote(input: unknown): ConvertibleNote | null {
  const n = dict(input);
  if (typeof n.investor !== 'string' || n.investor === '') return null;
  return {
    id: strOr(n.id) || undefined,
    investor: strOr(n.investor, 'Note').slice(0, 80),
    principal: clamp(numOr(n.principal), 0, 1e12),
    interestRatePct: clamp(numOr(n.interestRatePct), 0, 100),
    ...date('issueDate', n.issueDate),
    // A maturity before the issue date is refused by the tools and the engine; a hand-edited one is dropped.
    ...(maturityFirst(n.issueDate, n.maturityDate) ? {} : date('maturityDate', n.maturityDate)),
    cap: clamp(numOr(n.cap), 0, 1e12),
    discountPct: clamp(numOr(n.discountPct), 0, 90),
    ...proRata(n.proRataPct),
    // An unknown anti-dilution type is dropped (none, the default), not kept as a value the engine refuses.
    ...(n.antiDilution !== 'none' && ANTI_DILUTION_TYPES.includes(n.antiDilution as AntiDilution) ? { antiDilution: n.antiDilution as AntiDilution } : {}),
    ...(n.mfn === true ? { mfn: true } : {}),
    ...(n.compounding === 'annual' ? { compounding: 'annual' as const } : {}),
  };
}

const ROW_REPAIRS: Record<RowList, (input: unknown) => { id?: string } | null> = {
  holders: repairHolder,
  safes: repairSafe,
  hires: repairHire,
  raises: repairCashEvent,
  oneOffs: repairCashEvent,
};

/** A row of `list` in the form the store saves it (null when it is not a valid row). Keeps the id given. */
export function repairRow(list: RowList, input: unknown): Record<string, unknown> | null {
  return ROW_REPAIRS[list](input) as Record<string, unknown> | null;
}

/**
 * Gives every row a unique id, keeping the ids it has. A missing, overlong or duplicate id
 * is derived from the row's position and content, not drawn at random: an older or
 * hand-edited file must give the same ids on every load (two windows have to agree on
 * them, and the section revisions must not move between loads), until the next save
 * writes them to the file.
 */
export function withRowIds<T extends { id?: string }>(rows: T[], list: RowList | 'investors' | 'notes' | 'grants'): T[] {
  const seen = new Set<string>();
  const fresh: number[] = [];
  const out = rows.map((row, index) => {
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (id && id.length <= MAX_ID && !seen.has(id)) {
      seen.add(id);
      return id === row.id ? row : { ...row, id };
    }
    fresh.push(index);
    return row;
  });
  for (const index of fresh) {
    const { id: _drop, ...content } = out[index]!;
    for (let salt = 0; ; salt += 1) {
      const digest = createHash('sha256').update(`${list}:${index}:${salt}:${JSON.stringify(content)}`).digest('base64url');
      const id = `${ID_PREFIX[list]}-${digest.slice(0, 8)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      // Put the id first, as the repaired rows do, so the file reads naturally.
      out[index] = { id, ...content } as unknown as T;
      break;
    }
  }
  return out;
}

/** Fills in missing row ids in place (after a tool replaced a list with rows that have none). */
export function assignRowIds(ws: Workspace): void {
  ws.capTable.holders = withRowIds(ws.capTable.holders ?? [], 'holders');
  ws.capTable.safes = withRowIds(ws.capTable.safes ?? [], 'safes');
  // Notes (2026-12-19) are kept only when there are some, as the repair does.
  if (ws.capTable.notes?.length) ws.capTable.notes = withRowIds(ws.capTable.notes, 'notes');
  else delete ws.capTable.notes;
  // Option grants (2026-12-23) are kept only when there are some, as the repair does.
  if (ws.capTable.optionGrants?.length) ws.capTable.optionGrants = withRowIds(ws.capTable.optionGrants, 'grants');
  else delete ws.capTable.optionGrants;
  ws.runway.hires = withRowIds(ws.runway.hires ?? [], 'hires');
  ws.runway.raises = withRowIds(ws.runway.raises ?? [], 'raises');
  ws.runway.oneOffs = withRowIds(ws.runway.oneOffs ?? [], 'oneOffs');
  ws.pipeline.investors = withRowIds(ws.pipeline.investors, 'investors');
}

function repairRunway(input: unknown, base: RunwayInput): RunwayInput {
  const r = dict(input);
  const list = <T>(v: unknown, repair: (row: unknown) => T | null): T[] =>
    Array.isArray(v) ? v.map(repair).filter((row): row is T => row !== null) : [];
  return {
    cash: numOr(r.cash, base.cash),
    monthlyRevenue: Math.max(0, numOr(r.monthlyRevenue, base.monthlyRevenue)),
    revenueGrowthPct: numOr(r.revenueGrowthPct, base.revenueGrowthPct),
    grossMarginPct: clamp(numOr(r.grossMarginPct, base.grossMarginPct ?? 100), 0, 100),
    monthlyPayroll: Math.max(0, numOr(r.monthlyPayroll, base.monthlyPayroll)),
    monthlyOpex: Math.max(0, numOr(r.monthlyOpex, base.monthlyOpex)),
    opexGrowthPct: numOr(r.opexGrowthPct, base.opexGrowthPct),
    hires: withRowIds(list(r.hires, repairHire).slice(0, MAX_HIRES), 'hires'),
    raises: withRowIds(list(r.raises, repairCashEvent).slice(0, MAX_RAISES), 'raises'),
    oneOffs: withRowIds(list(r.oneOffs, repairCashEvent).slice(0, MAX_ONEOFFS), 'oneOffs'),
    horizonMonths: clamp(Math.round(numOr(r.horizonMonths, base.horizonMonths ?? 36)), 1, 120),
    startMonth: typeof r.startMonth === 'string' ? r.startMonth : base.startMonth,
  };
}

/**
 * Pay-to-play (2026-12-22) as stored: kept only when present and an object, so older files repair to the same JSON
 * and keep their revisions. An empty object means "every existing preferred holder in scope does not participate".
 */
function repairPayToPlay(input: unknown): PayToPlay | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const p = dict(input);
  const ids = (v: unknown): string[] =>
    Array.isArray(v)
      ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, 80)))].slice(0, 1000)
      : [];
  const out: PayToPlay = {};
  const participating = ids(p.participating);
  if (participating.length) out.participating = participating;
  const appliesTo = ids(p.appliesTo);
  if (appliesTo.length) out.appliesTo = appliesTo;
  if (p.convertTo !== undefined && p.convertTo !== null && p.convertTo !== 'common' && typeof p.convertTo === 'object' && !Array.isArray(p.convertTo)) {
    const o = dict(p.convertTo);
    const name = strOr(o.name).trim().slice(0, 80);
    const terms = repairTerms(o);
    const lesser: NonNullable<Exclude<PayToPlay['convertTo'], 'common' | undefined>> = { ...(name ? { name } : {}), ...(terms ?? {}) };
    if (Object.keys(lesser).length) out.convertTo = lesser;
  }
  return out;
}

/** An option grant (2026-12-23) as stored: holder, whole shares, strike price (0 or more), exercised when above 0,
 *  kind when given. Kept only when non-empty, so older files repair to the same JSON and keep their revisions.
 *  A row with 0 shares is kept (the view holds it while it is being filled in); the engine ignores it. */
function repairGrant(input: unknown): OptionGrant | null {
  const g = dict(input);
  if (Object.keys(g).length === 0) return null;
  const id = strOr(g.id).trim().slice(0, 60);
  const holder = strOr(g.holder).trim().slice(0, 80);
  const exercised = shareCount(g.exercised);
  const kind = HOLDER_KINDS.includes(strOr(g.kind) as HolderKind) ? (strOr(g.kind) as HolderKind) : undefined;
  // Vesting (round 29): grantDate kept when it is a real date, totalMonths when a whole number of 1 to 600
  // months, cliffMonths when above 0 and totalMonths is set (kept only with a vesting period).
  const grantDate = typeof g.grantDate === 'string' && plausibleDate(g.grantDate) ? g.grantDate.trim() : undefined;
  const totalMonths = typeof g.totalMonths === 'number' && Number.isInteger(g.totalMonths) && g.totalMonths >= 1 && g.totalMonths <= 600 ? g.totalMonths : undefined;
  const cliffRaw = numOr(g.cliffMonths);
  const cliffMonths = totalMonths !== undefined && Number.isInteger(cliffRaw) && cliffRaw > 0 && cliffRaw <= totalMonths ? cliffRaw : undefined;
  return {
    ...(id ? { id } : {}),
    holder,
    shares: shareCount(g.shares),
    strikePrice: clamp(numOr(g.strikePrice), 0, 1e12),
    ...(exercised > 0 ? { exercised } : {}),
    ...(kind ? { kind } : {}),
    ...(g.afterRound === true ? { afterRound: true } : {}),
    ...(grantDate ? { grantDate } : {}),
    ...(totalMonths !== undefined ? { totalMonths } : {}),
    ...(cliffMonths !== undefined ? { cliffMonths } : {}),
  };
}

/**
 * A secondary sale (2026-12-23) as stored: whole shares, one price (atRoundPrice: true, or a positive pricePerShare),
 * buyer name and kind. Kept only when non-empty, so older files repair to the same JSON and keep their revisions.
 * A row with 0 shares is kept (the view holds it while it is being filled in); the engine ignores it.
 */
function repairSecondary(input: unknown): SecondarySale | null {
  const s = dict(input);
  if (Object.keys(s).length === 0) return null;
  const id = strOr(s.id).trim().slice(0, 60);
  const seller = strOr(s.seller).trim().slice(0, 80);
  const atRoundPrice = s.atRoundPrice === true;
  const price = numOr(s.pricePerShare);
  const out: SecondarySale = {
    ...(id ? { id } : {}),
    seller,
    shares: shareCount(s.shares),
    ...(atRoundPrice ? { atRoundPrice: true } : price > 0 ? { pricePerShare: Math.min(price, 1e12) } : {}),
  };
  const buyer = dict(s.buyer);
  const name = strOr(buyer.name).trim().slice(0, 80);
  const kind = HOLDER_KINDS.includes(strOr(buyer.kind) as HolderKind) ? (strOr(buyer.kind) as HolderKind) : undefined;
  if (name || kind) out.buyer = { ...(name ? { name } : {}), ...(kind ? { kind } : {}) };
  return out;
}

/**
 * A round's pool top-up (2026-12-23, round 30) as stored: `{ shares }` (whole shares, 0 or more) or
 * `{ percentOfPost }` (0 to 50), never both; kept only when present and usable, so older files repair to the same
 * JSON and keep their revisions.
 */
function repairPoolTopUp(input: unknown): PoolTopUp | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const p = dict(input);
  const shares = typeof p.shares === 'number' && Number.isFinite(p.shares) ? p.shares : null;
  const pct = typeof p.percentOfPost === 'number' && Number.isFinite(p.percentOfPost) ? p.percentOfPost : null;
  if (shares !== null) return { shares: shareCount(shares) };
  if (pct !== null) return { percentOfPost: clamp(pct, 0, 50) };
  return undefined;
}

/** A priced round as stored, or null without a positive pre-money and investment. */
function repairRound(input: unknown): PricedRound | null {
  const round = dict(input);
  if (!(numOr(round.preMoney) > 0 && numOr(round.investment) > 0)) return null;
  const out: PricedRound = {
    // 80 characters, as the tool schemas accept for a round and investor name (label).
    name: strOr(round.name).slice(0, 80) || undefined,
    investor: strOr(round.investor).slice(0, 80) || undefined,
    preMoney: numOr(round.preMoney),
    investment: numOr(round.investment),
    targetPoolPct: clamp(numOr(round.targetPoolPct), 0, 50),
  };
  const poolTopUp = repairPoolTopUp(round.poolTopUp);
  if (poolTopUp) {
    out.poolTopUp = poolTopUp;
    out.targetPoolPct = 0;
  }
  const liquidation = repairTerms(round.liquidation);
  if (liquidation) out.liquidation = liquidation;
  Object.assign(out, proRata(round.proRataPct));
  const payToPlay = repairPayToPlay(round.payToPlay);
  if (payToPlay) out.payToPlay = payToPlay;
  return out;
}

function repairCapTable(input: unknown, base: CapTableInput): CapTableInput {
  const c = dict(input);
  const list = <T>(v: unknown, repair: (row: unknown) => T | null): T[] =>
    Array.isArray(v) ? v.map(repair).filter((row): row is T => row !== null) : [];
  const holders = withRowIds(list(c.holders, repairHolder).slice(0, MAX_HOLDERS), 'holders');
  const safes = withRowIds(list(c.safes, repairSafe).slice(0, MAX_SAFES), 'safes');
  const round = dict(c.round);
  const repairedRound: PricedRound | null =
    numOr(round.preMoney) > 0 && numOr(round.investment) > 0
      ? {
          name: strOr(round.name).slice(0, 80) || undefined,
          investor: strOr(round.investor).slice(0, 80) || undefined,
          preMoney: numOr(round.preMoney),
          investment: numOr(round.investment),
          targetPoolPct: clamp(numOr(round.targetPoolPct), 0, 50),
        }
      : null;
  const liquidation = repairTerms(round.liquidation);
  if (repairedRound && liquidation) repairedRound.liquidation = liquidation;
  // Close date, pro rata, pool top-up and pay-to-play: only stored when set, so older files keep their revisions.
  if (repairedRound) Object.assign(repairedRound, date('closeDate', round.closeDate), proRata(round.proRataPct));
  const roundPoolTopUp = repairPoolTopUp(round.poolTopUp);
  if (repairedRound && roundPoolTopUp) {
    repairedRound.poolTopUp = roundPoolTopUp;
    repairedRound.targetPoolPct = 0;
  }
  const p2p = repairPayToPlay(round.payToPlay);
  if (repairedRound && p2p) repairedRound.payToPlay = p2p;
  const notes = withRowIds(list(c.notes, repairNote), 'notes').slice(0, 100);
  // Later rounds (2026-12-17): only stored when there are some, so files without them keep their revisions.
  const laterRounds = (Array.isArray(c.laterRounds) ? c.laterRounds : [])
    .map(repairRound)
    .filter((r): r is PricedRound => r !== null)
    .slice(0, MAX_LATER_ROUNDS);
  // Term sheets being compared (2026-12-20): only stored when there are some.
  const offers = (Array.isArray(c.offers) ? c.offers : [])
    .map(repairOffer)
    .filter((o): o is NonNullable<ReturnType<typeof repairOffer>> => o !== null)
    .slice(0, MAX_OFFERS);
  // Secondary sales (2026-12-23): only stored when there are some, so files without them keep their revisions.
  const secondaries = (Array.isArray(c.secondaries) ? c.secondaries : [])
    .map(repairSecondary)
    .filter((s): s is SecondarySale => s !== null)
    .slice(0, MAX_SECONDARIES);
  // Option grants (2026-12-23): only stored when there are some.
  const optionGrants = withRowIds(list(c.optionGrants, repairGrant), 'grants').slice(0, MAX_OPTION_GRANTS);
  return {
    holders,
    optionsGranted: shareCount(c.optionsGranted, base.optionsGranted ?? 0),
    optionPoolAvailable: shareCount(c.optionPoolAvailable, base.optionPoolAvailable ?? 0),
    safes,
    ...(notes.length ? { notes } : {}),
    round: repairedRound,
    ...(secondaries.length ? { secondaries } : {}),
    ...(optionGrants.length ? { optionGrants } : {}),
    ...(laterRounds.length ? { laterRounds } : {}),
    ...(offers.length ? { offers } : {}),
  };
}

/** A term sheet as stored, or null without a positive pre-money and investment. */
function repairOffer(input: unknown, i: number): NonNullable<CapTableInput['offers']>[number] | null {
  const o = dict(input);
  if (!(numOr(o.preMoney) > 0 && numOr(o.investment) > 0)) return null;
  const out: NonNullable<CapTableInput['offers']>[number] = {
    name: strOr(o.name).slice(0, 80) || `Offer ${i + 1}`,
    preMoney: Math.min(numOr(o.preMoney), 1e12),
    investment: Math.min(numOr(o.investment), 1e12),
    targetPoolPct: clamp(numOr(o.targetPoolPct), 0, 50),
  };
  const liquidation = repairTerms(o.liquidation);
  if (liquidation) out.liquidation = liquidation;
  const p2p = repairPayToPlay(o.payToPlay);
  if (p2p) out.payToPlay = p2p;
  return out;
}

function repairMetrics(input: unknown, base: MetricsInput): MetricsInput {
  const m = dict(input);
  const out: MetricsInput = { mrr: Math.max(0, numOr(m.mrr, base.mrr)) };
  const nonNegative = ['newMrr', 'expansionMrr', 'churnedMrr', 'contractionMrr', 'customers', 'newCustomers', 'salesMarketingSpend'] as const;
  // null (a hand edit, or a clear from an older writer) is "not entered", like a missing key, not 0.
  for (const key of nonNegative) {
    if (m[key] !== undefined && m[key] !== null) out[key] = Math.max(0, numOr(m[key]));
  }
  if (m.grossMarginPct !== undefined && m.grossMarginPct !== null) out.grossMarginPct = clamp(numOr(m.grossMarginPct), 0, 100);
  if (m.netBurn !== undefined && m.netBurn !== null) out.netBurn = numOr(m.netBurn);
  return out;
}

/**
 * Applies a metrics patch in place: a number sets the input, `null` clears it back to "not
 * entered" (the key is removed, so `computeMetrics` gives the metrics that need it no grade,
 * and gross margin returns to its 80% default). MRR is never cleared.
 */
export function patchMetrics(metrics: MetricsInput, patch: Partial<Record<keyof MetricsInput, unknown>>): void {
  const target = metrics as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) {
      if (key !== 'mrr') delete target[key];
    } else {
      target[key] = value;
    }
  }
}

export function repairInvestor(input: unknown): Investor | null {
  const i = dict(input);
  if (typeof i.name !== 'string' || !i.name.trim()) return null;
  return {
    // An empty id is filled in by `withRowIds` (derived, so it is the same on every load).
    id: strOr(i.id),
    name: strOr(i.name).slice(0, 80),
    // The lengths the tool schemas accept (investorShape): a workspace file can carry longer text, and a whole
    // workspace travels in every result.
    firm: strOr(i.firm).slice(0, 80) || undefined,
    stage: isStage(i.stage) ? i.stage : 'target',
    checkSize: typeof i.checkSize === 'number' && Number.isFinite(i.checkSize) ? Math.max(0, i.checkSize) : undefined,
    lastContact: typeof i.lastContact === 'string' ? i.lastContact.slice(0, 10) : undefined,
    nextStep: strOr(i.nextStep).slice(0, 200) || undefined,
    nextStepBy: typeof i.nextStepBy === 'string' ? i.nextStepBy.slice(0, 10) : undefined,
    notes: strOr(i.notes).slice(0, 2000) || undefined,
    intro: strOr(i.intro).slice(0, 120) || undefined,
    createdAt: strOr(i.createdAt) || undefined,
    updatedAt: strOr(i.updatedAt) || undefined,
  };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function repairLines(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .slice(0, UPDATE_LIMITS.items)
    .map((x) => x.trim().slice(0, UPDATE_LIMITS.itemChars));
}

/** What became of the last update's goals and asks: valid entries only, one per item (the last given wins). */
export function repairFollowUp(v: unknown): FollowUp[] {
  if (!Array.isArray(v)) return [];
  const byKey = new Map<string, FollowUp>();
  for (const raw of v) {
    const f = dict(raw);
    const kind = f.kind === 'goal' || f.kind === 'ask' ? f.kind : null;
    const n = typeof f.number === 'number' && Number.isInteger(f.number) && f.number >= 1 && f.number <= UPDATE_LIMITS.items ? f.number : null;
    const status = (FOLLOW_UP_STATUSES as readonly string[]).includes(f.status as string) ? (f.status as FollowUpStatus) : null;
    if (!kind || n === null || !status) continue;
    const entry: FollowUp = { kind, number: n, status };
    const note = strOr(f.note).replace(/\s+/g, ' ').trim().slice(0, UPDATE_LIMITS.itemChars);
    if (note) entry.note = note;
    byKey.delete(`${kind}:${n}`);
    byKey.set(`${kind}:${n}`, entry);
  }
  // Goals first, then asks, each in the order of the last update's list.
  return [...byKey.values()].sort((a, b) => (a.kind === b.kind ? a.number - b.number : a.kind === 'goal' ? -1 : 1));
}

/** A draft narrative, or null when it has nothing in it. */
export function repairNarrative(input: unknown): UpdateNarrative | null {
  const d = dict(input);
  const out: UpdateNarrative = {};
  const period = strOr(d.period).trim().slice(0, UPDATE_LIMITS.period);
  if (period) out.period = period;
  for (const key of ['highlights', 'lowlights', 'goals', 'asks'] as const) {
    const lines = repairLines(d[key]);
    if (lines && lines.length) out[key] = lines;
  }
  const followUp = repairFollowUp(d.followUp);
  if (followUp.length) out.followUp = followUp;
  const signoff = strOr(d.signoff).trim().slice(0, UPDATE_LIMITS.signoff);
  if (signoff) out.signoff = signoff;
  return Object.keys(out).length ? out : null;
}

const nullableNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const RUNWAY_STATUSES = ['not-started', 'no-burn', 'profitable', 'default-alive', 'default-dead', 'beyond-horizon'] as const;

function repairFigures(input: unknown): UpdateFigures | null {
  const f = dict(input);
  if (typeof f.month !== 'string' || !MONTH.test(f.month)) return null;
  const cashOut = typeof f.cashOut === 'string' && MONTH.test(f.cashOut) ? f.cashOut : null;
  return {
    month: f.month,
    currency: strOr(f.currency).trim().slice(0, 12) || 'USD',
    cash: numOr(f.cash),
    netBurn: numOr(f.netBurn),
    runwayMonths: cashOut === null ? null : nullableNum(f.runwayMonths),
    cashOut,
    status: (RUNWAY_STATUSES as readonly string[]).includes(f.status as string) ? (f.status as UpdateFigures['status']) : 'beyond-horizon',
    horizonMonths: clamp(Math.round(numOr(f.horizonMonths, 36)), 1, 120),
    mrr: Math.max(0, numOr(f.mrr)),
    growthPct: nullableNum(f.growthPct),
    customers: nullableNum(f.customers),
    burnMultiple: nullableNum(f.burnMultiple),
    committed: nullableNum(f.committed),
    target: nullableNum(f.target),
    roundName: strOr(f.roundName).trim().slice(0, 80) || null,
  };
}

/** Investor updates: a draft, and the sent ones (dated, with their figures), oldest first. */
export function repairUpdates(input: unknown): NonNullable<Workspace['updates']> {
  const u = dict(input);
  const sent: SentUpdate[] = [];
  for (const [i, raw] of (Array.isArray(u.sent) ? u.sent : []).entries()) {
    const e = dict(raw);
    const figures = repairFigures(e.figures);
    if (!figures || typeof e.date !== 'string' || !DAY.test(e.date)) continue;
    const entry: SentUpdate = {
      id: strOr(e.id).slice(0, 40) || `update-${i + 1}`,
      date: e.date,
      period: strOr(e.period).trim().slice(0, UPDATE_LIMITS.period) || figures.month,
      figures,
      text: strOr(e.text).slice(0, UPDATE_LIMITS.text),
    };
    const goals = repairLines(e.goals);
    const asks = repairLines(e.asks);
    if (goals && goals.length) entry.goals = goals;
    if (asks && asks.length) entry.asks = asks;
    const words = repairNarrative(e.words);
    if (words) entry.words = words;
    if (e.sample === true) entry.sample = true;
    sent.push(entry);
  }
  // Oldest first by the day sent (a stable sort keeps the recorded order within a day).
  sent.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { draft: repairNarrative(u.draft), sent: sent.slice(-MAX_SENT_UPDATES) };
}

/** Fill in anything missing so a hand-edited or older file never crashes a view. */
export function repairWorkspace(input: unknown): Workspace {
  const base = emptyWorkspace();
  if (!input || typeof input !== 'object') return base;
  const w = input as Partial<Workspace>;
  const company = dict(w.company);
  const pipeline = dict(w.pipeline);
  const investors = Array.isArray(pipeline.investors)
    ? withRowIds(pipeline.investors.map(repairInvestor).filter((i): i is Investor => i !== null).slice(0, MAX_INVESTORS), 'investors')
    : [];
  return {
    version: 1,
    isSample: w.isSample === true,
    company: {
      // The same lengths the tool schemas accept (companyShape: name 80, currency 5, stage 40): a workspace file
      // can carry longer text, and it would reach every header, summary, view and the export file name.
      name: strOr(company.name).slice(0, 80) || base.company.name,
      currency: strOr(company.currency).slice(0, 5) || base.company.currency,
      stage: strOr(company.stage).slice(0, 40) || undefined,
    },
    runway: repairRunway(w.runway, base.runway),
    capTable: repairCapTable(w.capTable, base.capTable),
    metrics: repairMetrics(w.metrics, base.metrics),
    pipeline: {
      roundName: strOr(pipeline.roundName).slice(0, 80) || undefined,
      target: numOr(pipeline.target) > 0 ? numOr(pipeline.target) : null,
      investors,
    },
    updates: repairUpdates(w.updates),
    updatedAt: typeof w.updatedAt === 'string' ? w.updatedAt : base.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Revisions: optimistic concurrency for saves that replace a whole section.
// ---------------------------------------------------------------------------

/** The workspace sections a save can target, each with its own revision. */
export const SECTIONS = ['company', 'runway', 'capTable', 'metrics', 'pipeline'] as const;
export type Section = (typeof SECTIONS)[number];
export type Revisions = Record<Section, string>;

/**
 * A content hash per section. It is computed on the repaired form, the one `load()`
 * returns, so a value returned after a save equals the value the next load computes,
 * and a hand edit of the file changes it too (a counter in the file would miss those).
 * Identical content gives an identical revision, which is the right answer for a
 * lost-update check: nothing would be lost.
 *
 * `repairWorkspace` rebuilds every object with a fixed key order and JSON drops
 * undefined fields, so plain `JSON.stringify` of the repaired section is already
 * canonical (key order or missing optional fields in the input do not matter).
 */
export function sectionRevisions(ws: Workspace): Revisions {
  const repaired = repairWorkspace(ws);
  const out = {} as Revisions;
  for (const section of SECTIONS) {
    out[section] = createHash('sha256').update(JSON.stringify(repaired[section]) ?? 'null').digest('base64url').slice(0, 16);
  }
  return out;
}

/**
 * One field of a section in the form the store saves it, as JSON, for comparing a
 * field-level save's `base` with the saved value (`rows.ts`). It goes through the same
 * repair as a load, so key order, defaults and clamping never make two equal values look
 * different. `null` or `undefined` means "not set": an absent optional metric, no priced
 * round, no pipeline target.
 */
export function canonicalField(section: Section, field: string, value: unknown): string {
  const input = value === undefined || value === null ? {} : { [field]: value };
  const repaired = repairWorkspace({ [section]: input }) as unknown as Record<Section, Record<string, unknown>>;
  return JSON.stringify(repaired[section]?.[field] ?? null);
}

/** A save was based on an older revision of a section than the one on disk. */
export class RevisionConflict extends Error {
  constructor(
    readonly section: Section,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`The ${section} section changed since revision ${expected} (now ${actual}).`);
    this.name = 'RevisionConflict';
  }
}

export interface UpdateOptions {
  /**
   * Revisions the caller based its change on. If any section's revision on disk differs,
   * `update()` rejects with `RevisionConflict` and writes nothing.
   */
  expect?: Partial<Revisions>;
  /**
   * With `merge: true`, a section whose revision differs is not refused here: it is passed
   * to `mutate` as stale, and `mutate` decides (a row- or field-level save checks each
   * row or field it touches against the value it was based on, and throws to refuse;
   * see `rows.ts`).
   */
  merge?: boolean;
}

/** What `update()` tells `mutate` about the revisions it was given. */
export interface UpdateContext {
  /** Sections in `expect` whose revision on disk differs (only ever non-empty with `merge: true`). */
  stale: Section[];
}

export function defaultHome(): string {
  return process.env.FOUNDERKIT_HOME ? path.resolve(process.env.FOUNDERKIT_HOME) : path.join(os.homedir(), '.founderkit');
}

/** Uniquifies corrupt-file backups made in the same millisecond. */
let corruptBackupSeq = 0;

/** A lock older than this is taken over even if its process still runs (a hung holder). */
const LOCK_STALE_MS = 10_000;
/** Waiting longer than this for a live lock gives up with an error instead of hanging the tool call. */
const LOCK_WAIT_MS = 15_000;
/**
 * A temp file left by a save that never renamed it is removed once it is this old, whoever
 * wrote it. A save keeps its temp file for milliseconds (write, fence, rename); one stuck for
 * ten minutes belongs to a hung or dead writer.
 */
const LOCK_TMP_STALE_MS = 10 * 60_000;
/**
 * How far before the stale time a save's fence refuses the rename: the fence reads the lock
 * and checks the time, then renames, and a waiter may take the lock over once it is older
 * than the stale time. A rename that starts at least this much earlier cannot be overtaken.
 */
const LOCK_FENCE_MARGIN_MS = 250;

/** Lock timing; tests shorten it, the server uses the defaults. */
export interface LockTiming {
  /** A lock held longer than this is taken over (default 10 s). */
  lockStaleMs?: number;
  /** A save waits this long for a live lock, then gives up with an error (default 15 s). */
  lockWaitMs?: number;
  /** A leftover temp file untouched this long is removed even if its pid runs (default 10 min). */
  tmpStaleMs?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Milliseconds on the machine's monotonic clock: one clock for every process of a boot (Linux
 * CLOCK_MONOTONIC, macOS mach_absolute_time), and wall-clock corrections never move it.
 */
const monoNow = (): number => Number(process.hrtime.bigint() / 1_000_000n);

/** The save's lock was taken over while it ran (it was held past the stale time). */
export class LockLost extends Error {
  constructor(readonly lock: string) {
    super(
      `Not saved: another FounderKit process took over the workspace lock (${lock}) while this save was running, because it took too long. Nothing was changed by this save; try again.`,
    );
    this.name = 'LockLost';
  }
}

/** Error codes that mean the folder or disk cannot take a write, whatever is retried. */
const CANNOT_WRITE: Record<string, string> = {
  EACCES: 'the folder is not writable',
  EPERM: 'the folder is not writable',
  EROFS: 'the folder is on a read-only disk',
  ENOSPC: 'the disk is full',
  EDQUOT: 'the disk quota is used up',
};

/**
 * A save that could not be written: says what is wrong in words, instead of the raw
 * "EACCES: permission denied, open '.../workspace.json.lock'" that reads like a lock problem.
 * Nothing was written when this is thrown (the lock was never taken, or the temp file was
 * removed).
 */
export class WorkspaceNotWritable extends Error {
  constructor(
    readonly dir: string,
    readonly code: string,
  ) {
    super(
      `Not saved: FounderKit cannot write to ${dir} (${CANNOT_WRITE[code] ?? code}, ${code}). Nothing was changed. Free up space or make the folder writable, or set FOUNDERKIT_HOME to a folder that is.`,
    );
    this.name = 'WorkspaceNotWritable';
  }
}

/** Windows rename contention codes: another process (a reader, antivirus, the indexer) has the file open. */
const WINDOWS_RENAME_CONTENTION = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** How long a Windows replace keeps retrying before the error is reported (ms). */
const WINDOWS_RENAME_RETRY_MS = 10_000;

/** Knobs for the rename retry; production uses the defaults, tests inject fakes. */
export interface RenameRetryHooks {
  rename?: (from: string, to: string) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  retryMs?: number;
  /**
   * Called after a contention error, after the retry's backoff sleep and just before the next attempt; throw to
   * stop retrying (the save checks its lock fence here, so a retried rename on Windows starts at least the fence's
   * margin before the lock's stale time and cannot outlive it). After the sleep, not before: the sleep itself is
   * up to 250 ms, the fence margin, so a check made before it would let the sleep eat the margin.
   */
  beforeRetry?: () => Promise<void> | void;
}

/**
 * `fs.rename`, retried briefly on Windows. There, replacing a file that another process has open
 * (a reader, an antivirus scan, the search indexer) fails with EPERM, EACCES or EBUSY for a few
 * milliseconds, or longer while a busy reader keeps reopening it; graceful-fs retries the same way (for
 * up to a minute). Here: up to about 10 s, then the error. Elsewhere it is a plain rename.
 */
export async function renameReplacing(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
  hooks: RenameRetryHooks = {},
): Promise<void> {
  const rename = hooks.rename ?? ((a: string, b: string) => fs.rename(a, b).then(() => undefined));
  const sleep = hooks.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = hooks.now ?? Date.now;
  const retryMs = hooks.retryMs ?? WINDOWS_RENAME_RETRY_MS;
  const started = now();
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (platform !== 'win32' || !WINDOWS_RENAME_CONTENTION.has(code) || now() - started > retryMs) throw err;
      await sleep(Math.min(10 * 2 ** attempt, 250));
      await hooks.beforeRetry?.();
    }
  }
}

/** `err` as a WorkspaceNotWritable when it is one of the CANNOT_WRITE codes, else `err` unchanged. */
function asWriteError(err: unknown, dir: string): unknown {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && code in CANNOT_WRITE ? new WorkspaceNotWritable(dir, code) : err;
}

let bootIdentity: string | undefined;

/**
 * Which boot (and, on Linux, which pid namespace) this process runs in: the scope in which
 * a lock's pid means something. Written into every lock and compared before a pid is
 * trusted.
 *
 * Not `os.hostname()`: on macOS it follows the network (a DHCP name, or an IP address), so
 * after a crash and a network change the dead process's lock looked foreign and waited out
 * the 10 s age rule. Not an id file in the FounderKit home either: on a shared drive two
 * machines would read the same file and judge each other's pids.
 *
 * Linux: `linux:<hash of the kernel boot id and the pid namespace>`, exact, and two
 * containers sharing a volume stay apart (if /proc hides either, the host name, which is the
 * container id, is hashed in instead). Elsewhere: `boot:<boot time in seconds>`, from
 * `os.uptime()` (on macOS this is `kern.boottime`, which stays put across sleep, network
 * changes and clock corrections), compared with a 2 s tolerance (`sameBoot`). Read from the
 * OS without starting a process; nothing in it names the machine or the network.
 */
export function lockMachine(): string {
  if (bootIdentity === undefined) {
    if (process.platform === 'linux') {
      // Containers share the kernel (its boot id and uptime) but not pids, so without the pid
      // namespace the host name (the container id) stands in, as before; never the boot time.
      let boot = '';
      let ns = '';
      try {
        boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
        ns = readlinkSync('/proc/self/ns/pid');
      } catch {
        // Hardened /proc: whatever was read, plus the host name below.
      }
      bootIdentity = `linux:${createHash('sha256').update(`${boot}:${ns || `host:${os.hostname()}`}`).digest('hex').slice(0, 16)}`;
    }
    bootIdentity ??= `boot:${Math.floor(Date.now() / 1000 - os.uptime())}`;
  }
  return bootIdentity;
}

/** Two `lockMachine()` values name the same boot (boot times read a second apart may differ by one). */
export function sameBoot(a: string, b: string): boolean {
  if (a === b) return true;
  const [ka, va] = [a.slice(0, 5), Number(a.slice(5))];
  const [kb, vb] = [b.slice(0, 5), Number(b.slice(5))];
  return ka === 'boot:' && kb === 'boot:' && Number.isFinite(va) && Number.isFinite(vb) && Math.abs(va - vb) <= 2;
}

/** False only when no process has this pid. EPERM means one exists that we may not signal. */
function processRuns(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The temp file a save writes beside `file`: `workspace.json.<pid>.<machine>-<id>.tmp`. The
 * machine (the same value the lock records; `:` becomes `-` so the name works on Windows) is
 * what makes a pid in the name mean something: a leftover temp file is only judged by its
 * pid when its boot is ours (see `Store.cleanLeftoverTemps`).
 */
export function saveTempFile(file: string, pid: number, machine: string, id: string): string {
  return `${file}.${pid}.${machine.replace(':', '-')}.${id}.tmp`;
}

/** A leftover temp file's owner, from its name; null for any other file. */
function parseSaveTemp(base: string, name: string): { pid: number; machine: string | null; id: string } | null {
  if (!name.startsWith(`${base}.`) || !name.endsWith('.tmp')) return null;
  const parts = name.slice(base.length + 1, -'.tmp'.length).split('.');
  const hex8 = /^[0-9a-f]{8}$/;
  // Current format: <pid>.<boot or linux>-<...>.<8 hex>. Older saves: <pid>.<8 hex>.
  if (parts.length === 3 && /^\d+$/.test(parts[0]!) && /^(boot-\d+|linux-[0-9a-f]{16})$/.test(parts[1]!) && hex8.test(parts[2]!)) {
    return { pid: Number(parts[0]), machine: parts[1]!.replace('-', ':'), id: parts[2]! };
  }
  if (parts.length === 2 && /^\d+$/.test(parts[0]!) && hex8.test(parts[1]!)) {
    return { pid: Number(parts[0]), machine: null, id: parts[1]! };
  }
  return null;
}

export class Store {
  readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly staleMs: number;
  private readonly waitMs: number;
  private readonly tmpStaleMs: number;
  /** The sample shown while there is no readable file (see `unsavedSample`). */
  private sample: Workspace | null = null;

  constructor(
    readonly dir: string = defaultHome(),
    timing: LockTiming = {},
  ) {
    this.file = path.join(dir, 'workspace.json');
    this.staleMs = timing.lockStaleMs ?? LOCK_STALE_MS;
    this.waitMs = timing.lockWaitMs ?? LOCK_WAIT_MS;
    this.tmpStaleMs = timing.tmpStaleMs ?? LOCK_TMP_STALE_MS;
  }

  /**
   * Load the workspace. Reading never writes anything (no folder, no file, no backup): the
   * read-only tools are annotated `readOnlyHint: true`, and hosts skip confirmation on that.
   * With no file yet, or one that cannot be parsed, this returns the bundled sample, held in
   * memory until the first save (`update`) writes it, with that save's change, as the workspace.
   * An older file is repaired and migrated in memory; the next save writes the new form.
   */
  async load(): Promise<Workspace> {
    return (await this.read()).ws;
  }

  /**
   * The in-memory sample for a missing or unreadable file: made once per store, so every read
   * shows the same row ids, dates and revisions, and the first save persists exactly what the
   * view showed (as when the sample was written on the first read). A copy each time, since
   * `update` mutates what it is given.
   */
  private unsavedSample(): Workspace {
    this.sample ??= sampleWorkspace();
    return structuredClone(this.sample);
  }

  /** Reads the file without writing anything; `corrupt` when it exists but cannot be parsed. */
  private async read(): Promise<{ ws: Workspace; corrupt: boolean }> {
    let text: string;
    try {
      text = await fs.readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return { ws: this.unsavedSample(), corrupt: false };
    }
    try {
      // A leading UTF-8 BOM (an editor such as Windows Notepad saves one) is not part of the JSON; the bytes
      // on disk stay as they are until a save writes the store's own text.
      return { ws: repairWorkspace(JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)), corrupt: false };
    } catch {
      // Left as it is: the first save keeps it as a backup (`apply`) before writing the sample.
      return { ws: this.unsavedSample(), corrupt: true };
    }
  }

  /**
   * Serialize all mutations so concurrent tool calls cannot interleave writes.
   * With `expect`, the revision check runs inside the queue, against the file as it is
   * now, so no other write can slip in between the check and this one.
   *
   * The queue only orders this process's calls. Every chat starts its own server, so two
   * chats are two processes on one file; a lock file next to the workspace serializes
   * them too, or one chat's read-modify-write would overwrite the other's (and two
   * revision-checked saves could both pass their check).
   */
  update(mutate: (ws: Workspace, ctx: UpdateContext) => void | Promise<void>, options: UpdateOptions = {}): Promise<Workspace> {
    const run = this.queue.then(() => this.locked((stillHeld) => this.apply(mutate, options, stillHeld)));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async apply(
    mutate: (ws: Workspace, ctx: UpdateContext) => void | Promise<void>,
    options: UpdateOptions,
    stillHeld: () => Promise<boolean>,
  ): Promise<Workspace> {
    const { ws, corrupt } = await this.read();
    const expected = Object.entries(options.expect ?? {}).filter(([, rev]) => typeof rev === 'string') as Array<[Section, string]>;
    const stale: Section[] = [];
    if (expected.length > 0) {
      const current = sectionRevisions(ws);
      for (const [section, rev] of expected) {
        if (current[section] === rev) continue;
        if (!options.merge) throw new RevisionConflict(section, rev, current[section]);
        stale.push(section);
      }
    }
    // A throw from `mutate` rejects the update before anything is written.
    await mutate(ws, { stale });
    // Rows added by a tool (a model's new list, a CSV import) get their ids before they are saved.
    assignRowIds(ws);
    ws.updatedAt = new Date().toISOString();
    await this.write(ws, async () => {
      // A holder past the stale time may have lost its lock to another save, which then wrote
      // a newer file: renaming this copy over it would lose that save. Checked first because
      // moving an unreadable file aside below would move that newer save out of the way, and
      // again after, just before the rename.
      if (!(await stillHeld())) throw new LockLost(`${this.file}.lock`);
      // A file that could not be parsed is kept for the founder to recover before it is replaced.
      // Only here, under the lock: a read never moves it.
      if (corrupt) await this.keepCorrupt();
      if (!(await stillHeld())) throw new LockLost(`${this.file}.lock`);
    }, stillHeld);
    return ws;
  }

  /**
   * Runs `fn` holding `workspace.json.lock` (created with O_EXCL, holding this pid and a
   * token). A lock whose process no longer runs, that cannot be read, or that is older
   * than the stale time is taken over; release removes the lock only if it is still ours.
   * `fn` gets the fence, checked before the save's writes (see `apply`): true only while the
   * lock is ours and far enough from the stale time that no waiter can take it over before
   * the rename. Temp files left by crashed saves are removed first.
   *
   * No file time is trusted: on a network drive, or a folder shared with a VM or container,
   * the mtime comes from another clock. A lock from this boot is aged by the monotonic clock
   * it records (`mono`; `at` for older locks), one clock for every process here. A lock from
   * elsewhere is aged by how long this waiter has seen it unchanged, on its own clock.
   */
  private async locked<T>(fn: (stillHeld: () => Promise<boolean>) => Promise<T>): Promise<T> {
    const lock = `${this.file}.lock`;
    const token = randomUUID();
    await fs.mkdir(this.dir, { recursive: true }).catch((err: unknown) => {
      throw asWriteError(err, this.dir);
    });
    const machine = lockMachine();
    const deadline = monoNow() + this.waitMs;
    /** Each lock text this waiter has seen, and when it first saw it (monotonic ms). */
    const seen = new Map<string, number>();
    for (let attempt = 0; ; attempt++) {
      try {
        // `host` is for a person reading the file (and for locks from older versions).
        const body = { pid: process.pid, machine, host: os.hostname(), token, at: Date.now(), mono: monoNow() };
        await fs.writeFile(lock, JSON.stringify(body), { flag: 'wx', mode: 0o600 });
        break;
      } catch (err) {
        // EEXIST is the normal "someone else holds it". On Windows, creating the lock can also fail
        // with EPERM/EACCES/EBUSY while another process is removing or rewriting that same file:
        // that is contention too, so wait and try again instead of reporting a read-only folder.
        const code = (err as NodeJS.ErrnoException).code ?? '';
        const contention = code === 'EEXIST' || (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'));
        if (!contention) throw asWriteError(err, this.dir);
      }
      const stale = await this.staleLock(lock, seen);
      if (stale !== null) {
        // Remove it only if it is still the lock judged stale: another waiter may have
        // taken it over meanwhile, and its fresh lock must stay. The O_EXCL create decides.
        if ((await fs.readFile(lock, 'utf8').catch(() => null)) === stale) await fs.rm(lock, { force: true });
        continue;
      }
      if (monoNow() > deadline) {
        throw new Error(`The workspace is locked by another FounderKit process (${lock}). Try again, or delete the lock file if no FounderKit is running.`);
      }
      await sleep(Math.min(50, 2 + attempt * 2) + Math.random() * 5);
    }
    const acquired = monoNow();
    // Litter from saves that died before their rename: cleaned here, under the lock, before
    // this save writes its own temp file. Best effort: a folder listing that fails must not
    // fail the save.
    await this.cleanLeftoverTemps().catch(() => undefined);
    // Held for under half the stale time, no one can have taken it over: a waiter here ages it
    // from `mono` (after `acquired`), and a waiter elsewhere has seen it for less than that.
    // So the read that checks the token is skipped.
    const stillHeld = async (): Promise<boolean> => {
      if (monoNow() - acquired < this.staleMs / 2) return true;
      try {
        return (JSON.parse(await fs.readFile(lock, 'utf8')) as { token?: unknown }).token === token;
      } catch {
        return false; // Gone, or replaced mid-write after a takeover.
      }
    };
    const margin = Math.min(LOCK_FENCE_MARGIN_MS, this.staleMs / 10);
    // The fence: the lock is still ours and the rename that follows starts at least `margin`
    // before the stale time, so no waiter can take the lock over before it completes. On
    // Windows the replace is retried for up to 10 s (WINDOWS_RENAME_RETRY_MS); write() calls the
    // fence again after each retry's backoff sleep, just before the next attempt, so the rename
    // starts at least `margin` before the stale time and cannot outlive it either (QA round
    // 40/41: after the sleep, so the sleep cannot eat the margin). POSIX rename has no
    // compare-and-swap: a pause longer than `margin` between this check and the rename is the
    // one window left (logs/2026-12-26-r39-founder-tmp-litter.md).
    const fence = async (): Promise<boolean> => {
      if (monoNow() - acquired + margin >= this.staleMs) return false;
      return stillHeld();
    };
    try {
      return await fn(fence);
    } finally {
      // Release even when past the stale time, as long as the lock is still ours.
      if (await stillHeld()) await fs.rm(lock, { force: true });
    }
  }

  /**
   * Removes temp files left by saves that crashed before their rename (litter: the workspace
   * file itself was never touched by them). Runs under the lock, so no live holder of this
   * lock is writing one. A temp file is removed only when it is clearly abandoned:
   * - written in this boot by a pid that no longer runs (the name records the boot, as the
   *   lock does; a pid means nothing on another machine, a shared drive, or a reboot), or
   * - untouched for longer than `tmpStaleMs` (10 min): a save holds its temp file for
   *   milliseconds, so that one belongs to a hung or dead writer, or to an older version that
   *   did not record its boot.
   * The age rule reads the file time, which a network drive stamps with its own clock: a clock
   * ahead leaves litter longer; a clock behind can remove the temp file of a save that has
   * been stuck for minutes, whose rename then fails with a clear error and writes nothing.
   */
  private async cleanLeftoverTemps(): Promise<void> {
    const base = path.basename(this.file);
    const entries = await fs.readdir(this.dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const temp = parseSaveTemp(base, entry.name);
      if (!temp) continue;
      const full = path.join(this.dir, entry.name);
      let abandoned = temp.machine !== null && sameBoot(temp.machine, lockMachine()) && !processRuns(temp.pid);
      if (!abandoned) {
        try {
          abandoned = Date.now() - (await fs.stat(full)).mtimeMs > this.tmpStaleMs;
        } catch {
          continue; // Gone meanwhile.
        }
      }
      if (abandoned) await fs.rm(full, { force: true }).catch(() => undefined);
    }
  }

  /** The lock file's text when it is stale (see `locked`), otherwise null. */
  private async staleLock(lock: string, seen: Map<string, number>): Promise<string | null> {
    let text: string;
    try {
      text = await fs.readFile(lock, 'utf8');
    } catch (err) {
      // Released between our create and this read: not stale, just retry the create.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    if (!seen.has(text)) seen.set(text, monoNow());
    const watched = monoNow() - seen.get(text)!;
    let held: { pid?: unknown; machine?: unknown; host?: unknown; at?: unknown; mono?: unknown } | null;
    try {
      held = JSON.parse(text) as typeof held;
    } catch {
      held = null;
    }
    if (!held || typeof held !== 'object') {
      // Being written right now (create and write are not one step), or garbage. Give a
      // writer a moment before calling it garbage.
      return watched > 1_000 ? text : null;
    }
    // A pid only means something on the machine and boot that wrote it (a workspace on a
    // shared drive): a lock from elsewhere is left to the age rule. Locks written before
    // `machine` existed are judged by host name.
    const local =
      typeof held.machine === 'string' ? sameBoot(held.machine, lockMachine()) : !(typeof held.host === 'string' && held.host !== os.hostname());
    if (local && !processRuns(held.pid)) return text;
    const age =
      local && typeof held.machine === 'string' && typeof held.mono === 'number' ? monoNow() - held.mono
      : local && typeof held.at === 'number' ? Date.now() - held.at
      : watched;
    return age > this.staleMs ? text : null;
  }

  /** Moves an unparseable workspace file aside as `workspace.json.corrupt-<time>-<pid>-<n>`. */
  private async keepCorrupt(): Promise<void> {
    const backup = `${this.file}.corrupt-${Date.now()}-${process.pid}-${(corruptBackupSeq += 1)}`;
    try {
      // Same Windows retry as the save's rename: another reader may still have the corrupt file open.
      await renameReplacing(this.file, backup);
    } catch (err) {
      // Gone already (deleted by hand meanwhile): nothing to keep.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw asWriteError(err, this.dir);
    }
  }

  private async write(ws: Workspace, beforeRename?: () => Promise<void>, fence?: () => Promise<boolean>): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = saveTempFile(this.file, process.pid, lockMachine(), randomUUID().slice(0, 8));
    try {
      await fs.writeFile(tmp, `${JSON.stringify(ws, null, 2)}\n`, { mode: 0o600 });
      await beforeRename?.();
      // On Windows the replace is retried for up to 10 s while another process (a reader, antivirus) holds the
      // file open — as long as the lock's stale time. The fence is checked again after every retry's backoff
      // sleep, just before the next attempt, so a save whose lock went stale (or was taken over) stops here
      // instead of renaming over a newer save later, and each attempt starts at least the fence's margin before
      // the stale time (QA round 41: after the sleep, which can be as long as the margin itself).
      await renameReplacing(tmp, this.file, process.platform, {
        beforeRetry: async () => {
          if (fence && !(await fence())) throw new LockLost(`${this.file}.lock`);
        },
      });
    } catch (err) {
      // A full disk or a vanished directory must not leave a half-written temp file behind.
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw asWriteError(err, this.dir);
    }
  }
}
