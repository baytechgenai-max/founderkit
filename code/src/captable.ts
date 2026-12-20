/**
 * Cap table modelling: current ownership, SAFE conversion and a priced round.
 *
 * Assumptions (stated in the UI as well, because they change the answer):
 * - Post-money SAFEs follow the YC post-money definition: the cap price is
 *   cap / company capitalization, where capitalization includes all issued shares,
 *   granted options, the unissued pool and every converting SAFE, but not the new
 *   round's shares or any pool increase made for the round.
 * - Pre-money SAFEs follow the YC pre-money definition: cap / (capitalization before any
 *   SAFE converts, plus any pool increase made for the round). The pool top-up is in the
 *   denominator, so pre-money SAFE holders are not diluted by it; other SAFEs are not, so
 *   pre-money SAFEs do not dilute each other.
 * - A SAFE converts at the lowest of its cap price, its discount price and the round price.
 * - The round's pre-money valuation covers the converted SAFEs and the pool top-up,
 *   so both dilute existing holders and not the new investor.
 * - Shares are kept fractional; real cap tables round per holder.
 * - Exits follow a liquidation waterfall (`waterfall.ts`): preferred stock takes the greater
 *   of its liquidation preference or its as-converted share, as set by `LiquidationTerms`.
 *
 * This is a planning model, not legal or tax advice.
 */
import { fmtMoney, fmtPct } from './format';
import { payingTerms } from './waterfall';

export type HolderKind = 'founder' | 'investor' | 'employee' | 'advisor' | 'other';

/**
 * Liquidation terms of a series of preferred stock. Every field is optional; the defaults are
 * the standard terms: a 1x non-participating preference, pari passu with the other preferred.
 */
export interface LiquidationTerms {
  /** Liquidation preference as a multiple of the money invested. Default 1; 0 means none. */
  multiple?: number;
  /** Participating preferred takes its preference and then shares in the rest as converted. Default false. */
  participating?: boolean;
  /**
   * Participating only: the most the series takes in total (preference included), as a multiple of the
   * money invested, e.g. 3. Omit or 0 for no cap. Above the cap the series converts if that pays more.
   */
  participationCap?: number;
  /** Order of payment: a higher number is paid first; equal numbers share pro rata (pari passu). Default 0. */
  seniority?: number;
}

/** A holder's shares are preferred stock from an earlier priced round. */
export interface PreferredTerms extends LiquidationTerms {
  /** Money paid for these shares; the preference is `multiple x invested`. */
  invested: number;
  /** Series name, e.g. "Seed". Holders of the same series with the same terms and price decide together. */
  series?: string;
}

export interface Holder {
  id?: string;
  name: string;
  kind?: HolderKind;
  shares: number;
  /** Set when the shares are preferred stock; omit for common stock. */
  preferred?: PreferredTerms;
  /**
   * Pro rata right: the percent of its pro rata share of each priced round this holder buys (100 = all of
   * it, 0 or omitted = no right). Its pro rata share is its shares over the Company Capitalization before
   * the round (see `ProRataTake`).
   */
  proRataPct?: number;
  /**
   * Rows with the same group are one holder for pro rata (a founder's common and the preferred it bought
   * pro rata in an earlier round). Set by the dilution path; default the row's id.
   */
  proRataGroup?: string;
}

export interface Safe {
  id?: string;
  investor: string;
  amount: number;
  kind?: 'post-money' | 'pre-money';
  /** Valuation cap. Omit or 0 for an uncapped SAFE. */
  cap?: number;
  /** Discount to the round price, in percent. */
  discountPct?: number;
  /**
   * Pro rata side letter: the percent of its pro rata share of the round it converts in that this SAFE's
   * holder buys (YC Pro Rata Side Letter: the right is to Standard Preferred in the Equity Financing and ends
   * at its initial closing).
   */
  proRataPct?: number;
}

/**
 * A convertible note: a loan that converts into the next priced round, with simple interest.
 *
 * - Interest: simple, `principal x rate x days / 365` (Actual/365 Fixed), from `issueDate` to the round's
 *   `closeDate`. Without both dates (or with a close date before the issue date) no interest is counted, and a
 *   warning says so.
 * - Conversion: principal plus accrued interest, at the lowest of the cap price, the discount price and the round
 *   price. The cap is a pre-money cap: `cap / (shares before the round + the round's pool increase)`, the same
 *   denominator as a YC pre-money safe, so notes do not dilute each other or pre-money SAFEs, and the pool
 *   increase does not dilute them. Post-money SAFEs count the note's shares in their Company Capitalization (YC
 *   post-money safe, "Converting Securities" names convertible promissory notes). The round's pre-money covers the
 *   note's shares, so they dilute existing holders, not the new investor.
 * - Maturity: a round after `maturityDate` gets a warning; the note is still converted in the round (as if its
 *   holder agreed to extend it), with interest to the close date. What a note does at maturity is in its own
 *   terms (repayment, conversion at a set price, extension) and is not modelled.
 * - Before any priced round a note does not convert: in a sale it is a debt, repaid its principal ahead of all
 *   stock (interest and any repayment premium not counted).
 *
 * Decided in key_decisions/2026-12-19-convertible-notes-pro-rata.md.
 */
export interface ConvertibleNote {
  id?: string;
  investor: string;
  /** Money lent. */
  principal: number;
  /** Simple interest per year, in percent (6 means 6%). */
  interestRatePct?: number;
  /** YYYY-MM-DD: interest accrues from this date. */
  issueDate?: string;
  /** YYYY-MM-DD: the note is due. A round that closes later gets a warning. */
  maturityDate?: string;
  /** Pre-money valuation cap. Omit or 0 for an uncapped note. */
  cap?: number;
  /** Discount to the round price, in percent. */
  discountPct?: number;
  /** Pro rata right in the round the note converts in, as for a SAFE (`Safe.proRataPct`). */
  proRataPct?: number;
}

export interface PricedRound {
  name?: string;
  investor?: string;
  preMoney: number;
  investment: number;
  /** Unissued option pool as a percent of the post-round fully diluted cap table. */
  targetPoolPct?: number;
  /**
   * Liquidation terms of the round's preferred. The SAFEs that convert in the round get the same
   * terms on their own purchase amount (YC post-money safe, "Safe Preferred Stock").
   */
  liquidation?: LiquidationTerms;
  /** YYYY-MM-DD the round closes: convertible notes accrue interest to this date. */
  closeDate?: string;
  /** Pro rata right of this round's new investors in the rounds after it (percent of their pro rata share). */
  proRataPct?: number;
}

export interface CapTableInput {
  holders: Holder[];
  /** Options already granted (counted as fully diluted shares). */
  optionsGranted?: number;
  /** Unissued option pool. */
  optionPoolAvailable?: number;
  safes?: Safe[];
  /** Convertible notes; they convert in `round` (see `ConvertibleNote`). */
  notes?: ConvertibleNote[];
  round?: PricedRound | null;
  /**
   * Priced rounds after `round`, in order (`computeRoundPath` in rounds.ts). `computeCapTable` ignores
   * them: it is the cap table after `round`.
   */
  laterRounds?: PricedRound[];
  /**
   * Term sheets for the next priced round, compared side by side (`compareOffers` in offers.ts). Every cap table
   * computation ignores them; they are not in read-only links.
   */
  offers?: Array<{ name: string; preMoney: number; investment: number; targetPoolPct?: number; liquidation?: LiquidationTerms }>;
  currency?: string;
}

export type CapRowKind = HolderKind | 'options' | 'pool' | 'safe' | 'note' | 'new-investor' | 'pro-rata';
export type SafeBasis = 'cap' | 'discount' | 'round' | 'unconverted';

export interface CapRow {
  id: string;
  name: string;
  kind: CapRowKind;
  sharesBefore: number;
  pctBefore: number;
  sharesAfter: number;
  pctAfter: number;
  invested: number;
  /** Value at the round price, or null when no round is modelled. */
  value: number | null;
}

export interface SafeConversion {
  id: string;
  investor: string;
  amount: number;
  shares: number;
  price: number | null;
  basis: SafeBasis;
  pctAfter: number;
}

export interface NoteConversion {
  id: string;
  investor: string;
  principal: number;
  /** Simple interest accrued to the round's close date (0 without the dates). */
  interest: number;
  /** Days of interest (Actual/365 Fixed), or null when the dates needed are not set. */
  days: number | null;
  /** What converts: principal + interest. */
  amount: number;
  shares: number;
  price: number | null;
  basis: SafeBasis;
  pctAfter: number;
  maturityDate: string | null;
  /** The round closes after the maturity date. */
  pastMaturity: boolean;
}

/**
 * One holder's pro rata purchase in a priced round. Its pro rata share is its shares (all rows of its group;
 * a SAFE's or note's conversion shares) over the Company Capitalization just before the round: every issued
 * share, granted option and unissued share of the pool, and every SAFE and note converting in it, but not the
 * round's new shares or its pool increase (the YC post-money safe's definition, which its Pro Rata Side Letter
 * uses). It buys `takePct` of that share of the round's investment, at the round price; the new investors buy
 * the rest. The round's price, size and pool are unchanged.
 */
export interface ProRataTake {
  /** Row id in `rows`: `pro-rata:<group>`. */
  id: string;
  group: string;
  name: string;
  /** Its pro rata share of the round, in percent. */
  sharePct: number;
  /** Percent of that share it takes up. */
  takePct: number;
  /** Money its full pro rata share of the round is. */
  entitled: number;
  /** Money it puts in (after any cut when the rights add up to more than the round). */
  amount: number;
  shares: number;
  /** The right carries on to later rounds (a shareholder's or a round investor's); a SAFE's or note's ends with this round. */
  continues: boolean;
}

export interface CapTableResult {
  rows: CapRow[];
  safeConversions: SafeConversion[];
  noteConversions: NoteConversion[];
  /** Pro rata purchases in the round (empty without a round or rights). */
  proRata: ProRataTake[];
  hasRound: boolean;
  roundName: string | null;
  pricePerShare: number | null;
  preMoney: number | null;
  postMoney: number | null;
  totalBefore: number;
  totalAfter: number;
  poolTopUp: number;
  /** Every share the round sells (the new investors' and any pro rata purchases). */
  newInvestorShares: number;
  founderPctBefore: number;
  founderPctAfter: number;
  /** Relative dilution of founders, in percent of their starting stake. */
  founderDilutionPct: number;
  safePctAfter: number;
  notePctAfter: number;
  warnings: string[];
  insights: string[];
  currency: string;
  /** Who has which claim in a sale; `exitWaterfall` splits an exit value with it. */
  exit: ExitClass[];
}

/** Normalised liquidation terms (`normalizeTerms`). */
export interface Terms {
  multiple: number;
  participating: boolean;
  /** Total-return cap as a multiple of the money invested; Infinity when uncapped or non-participating. */
  capMultiple: number;
  seniority: number;
}

/**
 * One payable row of the cap table in a sale (the unissued pool is never paid).
 * `series` null is common stock (founders' and employees' shares, granted options).
 */
export interface ExitClass {
  id: string;
  name: string;
  kind: CapRowKind;
  /** As-converted shares. For a capped SAFE in a sale before a priced round, see `liquidity`. */
  shares: number;
  /** Money invested; the preference is `terms.multiple x invested`. 0 for common. */
  invested: number;
  terms: Terms;
  /** Conversion unit: rows with the same key are one series and convert or not together. */
  series: string | null;
  /**
   * A SAFE in a sale before any priced round (a "Liquidity Event"): it takes its Purchase Amount or
   * converts to common at cap / Liquidity Capitalization; `fraction` is amount / cap.
   */
  liquidity?: { kind: 'post-money' | 'pre-money'; fraction: number };
}

/** The standard terms: 1x, non-participating, seniority 0. Clamps what an older file or hand edit may hold. */
export function normalizeTerms(t: LiquidationTerms | undefined | null): Terms {
  const multiple = clamp(num(t?.multiple, 1), 0, 10);
  const participating = t?.participating === true;
  const cap = num(t?.participationCap, 0);
  return {
    multiple,
    participating,
    // A cap below the preference would cap the preference itself; read it as "no participation".
    capMultiple: participating && cap > 0 ? Math.max(cap, multiple) : Infinity,
    seniority: Math.round(clamp(num(t?.seniority, 0), -100, 100)),
  };
}

/**
 * Same terms as they pay (`payingTerms`: a participation cap at or below the preference pays as non-participating) and
 * the same price per share: one series (one conversion decision).
 */
const seriesKey = (prefix: string, written: Terms, pricePerShare: number): string => {
  const terms = payingTerms(written);
  return `${prefix}|${terms.multiple}|${terms.participating}|${terms.capMultiple}|${terms.seniority}|${pricePerShare.toPrecision(12)}`;
};

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const pct = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/** Above this share of the company (after conversion), SAFE terms get a warning, never a refusal. */
export const SAFE_MAJORITY_PCT = 50;

/** Day count for note interest: Actual/365 Fixed (actual calendar days over a 365-day year, leap years too). */
export const NOTE_DAY_COUNT = 365;

/**
 * Note and round dates outside this range are refused: a typo'd year (0202 for 2025) gave a $100K note centuries of
 * interest and two thirds of the company (QA 2026-12-19, B2). Decided in key_decisions/2026-12-19-qa-fixes.md.
 */
export const DATE_MIN = '1970-01-01';
export const DATE_MAX = '2100-12-31';

/** A real YYYY-MM-DD date from `DATE_MIN` to `DATE_MAX`. */
export function plausibleDate(date: string | undefined | null): boolean {
  const d = dayNumber(date);
  return d !== null && d >= dayNumber(DATE_MIN)! && d <= dayNumber(DATE_MAX)!;
}

/** A calendar date "YYYY-MM-DD" as days since 1970-01-01 (UTC), or null when it is not a real date. */
export function dayNumber(date: string | undefined | null): number | null {
  if (typeof date !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  // Date.UTC rolls 2026-02-30 over to March 2; a real date reads back the same.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(t / 86_400_000);
}

/**
 * Simple interest on a note from `from` to `to` (YYYY-MM-DD), Actual/365 Fixed:
 * `principal x ratePct / 100 x days / 365`. `days` is null when a date is missing or not a real date;
 * a `to` before `from` accrues nothing (days 0).
 */
export function noteInterest(principal: number, ratePct: number, from: string | undefined, to: string | undefined): { days: number | null; interest: number } {
  const a = dayNumber(from);
  const b = dayNumber(to);
  if (a === null || b === null) return { days: null, interest: 0 };
  const days = Math.max(0, b - a);
  const rate = Math.max(0, num(ratePct));
  return { days, interest: (principal * rate * days) / (100 * NOTE_DAY_COUNT) };
}

export function computeCapTable(raw: CapTableInput): CapTableResult {
  const currency = raw.currency || 'USD';
  const warnings: string[] = [];

  const holders = (raw.holders ?? [])
    .filter((h) => h && num(h.shares) > 0)
    .map((h, i) => ({
      id: h.id || `holder-${i + 1}`,
      name: h.name || `Holder ${i + 1}`,
      kind: (h.kind ?? 'other') as HolderKind,
      shares: num(h.shares),
      preferred: h.preferred && num(h.preferred.invested) > 0 ? h.preferred : undefined,
      proRataPct: clamp(num(h.proRataPct), 0, 100),
      proRataGroup: (typeof h.proRataGroup === 'string' && h.proRataGroup) || h.id || `holder-${i + 1}`,
    }));
  const granted = Math.max(0, num(raw.optionsGranted));
  const available = Math.max(0, num(raw.optionPoolAvailable));
  const safes = (raw.safes ?? [])
    .filter((s) => s && num(s.amount) > 0)
    .map((s, i) => ({
      id: s.id || `safe-${i + 1}`,
      investor: s.investor || `SAFE ${i + 1}`,
      amount: num(s.amount),
      kind: s.kind === 'pre-money' ? ('pre-money' as const) : ('post-money' as const),
      cap: Math.max(0, num(s.cap)),
      discountPct: clamp(num(s.discountPct), 0, 90),
      proRataPct: clamp(num(s.proRataPct), 0, 100),
    }));
  // Row ids are unique within each list only (the store's withRowIds; a model may send "1" for a holder and for a
  // SAFE). Rows, pro rata claims, exit classes and the dilution path are keyed by id, so a SAFE's or note's id that
  // a holder (or an earlier SAFE or note) already uses gets its list's prefix: "safe:1", "note:1" (QA 2026-12-19, B1).
  const taken = new Set<string>(['options-granted', 'option-pool', 'new-investors', ...holders.map((h) => h.id)]);
  const uniqueId = (list: 'safe' | 'note' | 'pro-rata', id: string): string => {
    let out = id;
    for (let n = 1; taken.has(out); n++) out = n === 1 ? `${list}:${id}` : `${list}:${id}#${n}`;
    taken.add(out);
    return out;
  };
  for (const s of safes) s.id = uniqueId('safe', s.id);
  const round =
    raw.round && num(raw.round.preMoney) > 0 && num(raw.round.investment) > 0
      ? {
          name: raw.round.name || 'Priced round',
          investor: raw.round.investor || 'New investors',
          preMoney: num(raw.round.preMoney),
          investment: num(raw.round.investment),
          targetPool: clamp(num(raw.round.targetPoolPct), 0, 50) / 100,
          terms: normalizeTerms(raw.round.liquidation),
          closeDate: typeof raw.round.closeDate === 'string' ? raw.round.closeDate : undefined,
        }
      : null;
  // Dates out of range or out of order are refused, not read (QA 2026-12-19, B2 and B4).
  const refuseDate = (what: string, date: string | undefined): void => {
    if (dayNumber(date) !== null && !plausibleDate(date)) {
      throw new Error(`${what} ${date!.trim()} is outside ${DATE_MIN} to ${DATE_MAX}. Check the year.`);
    }
  };
  if (round) refuseDate("The round's close date", round.closeDate);
  for (const [i, n] of (raw.notes ?? []).entries()) {
    if (!n) continue;
    const who = n.investor || `Note ${i + 1}`;
    refuseDate(`${who}: the note's issue date`, n.issueDate);
    refuseDate(`${who}: the note's maturity date`, n.maturityDate);
    const issued = dayNumber(n.issueDate);
    const due = dayNumber(n.maturityDate);
    if (issued !== null && due !== null && due < issued) {
      throw new Error(`${who}: the note's maturity date (${n.maturityDate!.trim()}) is before its issue date (${n.issueDate!.trim()}). Check the dates.`);
    }
  }
  const notes = (raw.notes ?? [])
    .filter((n) => n && num(n.principal) > 0)
    .map((n, i) => {
      const principal = num(n.principal);
      const rate = clamp(num(n.interestRatePct), 0, 100);
      const accrued = round ? noteInterest(principal, rate, n.issueDate, round.closeDate) : { days: null, interest: 0 };
      const maturity = dayNumber(n.maturityDate);
      const close = round ? dayNumber(round.closeDate) : null;
      return {
        id: uniqueId('note', n.id || `note-${i + 1}`),
        investor: n.investor || `Note ${i + 1}`,
        principal,
        rate,
        issueDate: n.issueDate,
        maturityDate: maturity === null ? null : n.maturityDate!.trim(),
        cap: Math.max(0, num(n.cap)),
        discountPct: clamp(num(n.discountPct), 0, 90),
        proRataPct: clamp(num(n.proRataPct), 0, 100),
        days: accrued.days,
        interest: accrued.interest,
        amount: principal + accrued.interest,
        pastMaturity: maturity !== null && close !== null && close > maturity,
      };
    });

  // Options or a pool alone are not a company: the table showed "Option pool 100%" and an exit
  // paid no one, while the message below already said a holder is needed.
  if (!(sum(holders.map((h) => h.shares)) > 0)) throw new Error('The cap table needs at least one holder with shares.');
  const sPre = sum(holders.map((h) => h.shares)) + granted + available;

  const postCapFraction = sum(
    safes.filter((s) => s.kind === 'post-money' && s.cap > 0).map((s) => s.amount / s.cap),
  );
  if (postCapFraction >= 0.95) {
    throw new Error('Post-money SAFEs would convert into 95% or more of the company. Check amounts and caps.');
  }
  if (round && round.targetPool * (1 + round.investment / round.preMoney) >= 0.95) {
    throw new Error('The target option pool is too large for this round size. Lower the pool target.');
  }

  // Fixed-point solve: SAFE shares, pool top-up and round price depend on each other.
  // The map is a contraction whenever a solution exists, but its rate is the share of the
  // pre-money the SAFEs and the pool claim, so heavy SAFE stacks converge slowly. The stop
  // rule is relative to the share count: the old fixed one (a step under 1e-7 shares) is
  // below one float step once the cap table passes ~1e9 shares, and with slow convergence
  // it threw "cannot be priced" on terms that have a price (see safe-edge-cases record).
  // It stops once a step is under 1e-12 of the capitalization and either the remaining
  // error (step x rate / (1 - rate)) is negligible or the steps stopped shrinking (float
  // noise). Without a solution the shares grow without bound; stop as soon as that is certain.
  let safeShares = safes.map(() => 0);
  let noteShares = notes.map(() => 0);
  let topUp = 0;
  const basis: SafeBasis[] = safes.map(() => 'unconverted');
  const noteBasis: SafeBasis[] = notes.map(() => 'unconverted');
  let converged = false;
  let lastDelta = Infinity;
  let stalled = 0;
  for (let iter = 0; iter < 50_000; iter++) {
    // Company Capitalization of the YC post-money safe: every Converting Security, notes included.
    const companyCap = sPre + sum(safeShares) + sum(noteShares);
    const preFD = companyCap + topUp;
    const p = round ? round.preMoney / preFD : NaN;
    const postFD = round ? preFD + round.investment / p : preFD;
    const nextTopUp = round && round.targetPool > 0 ? Math.max(0, round.targetPool * postFD - available) : 0;
    const nextShares = safes.map((s, i) => {
      let best = Infinity;
      let why: SafeBasis = 'unconverted';
      if (s.cap > 0) {
        // Pre-money SAFE: Company Capitalization includes the pool "created or increased in
        // connection with the Equity Financing". Post-money SAFE: it does not (YC post-money safe).
        best = s.cap / (s.kind === 'pre-money' ? sPre + topUp : companyCap);
        why = 'cap';
      }
      if (round) {
        if (s.discountPct > 0) {
          const discounted = p * (1 - s.discountPct / 100);
          if (discounted < best) {
            best = discounted;
            why = 'discount';
          }
        }
        if (p < best) {
          best = p;
          why = 'round';
        }
      }
      basis[i] = why;
      return Number.isFinite(best) && best > 0 ? s.amount / best : 0;
    });
    // Notes convert only in a priced round, on principal + interest; the cap is a pre-money cap with the
    // round's pool increase in the denominator, as for a pre-money safe (ConvertibleNote).
    const nextNoteShares = notes.map((n, i) => {
      if (!round) {
        noteBasis[i] = 'unconverted';
        return 0;
      }
      // Same order as a SAFE (a tie keeps the earlier name): cap, discount, round.
      let best = Infinity;
      let why: SafeBasis = 'round';
      if (n.cap > 0) {
        best = n.cap / (sPre + topUp);
        why = 'cap';
      }
      if (n.discountPct > 0) {
        const discounted = p * (1 - n.discountPct / 100);
        if (discounted < best) {
          best = discounted;
          why = 'discount';
        }
      }
      if (p < best) {
        best = p;
        why = 'round';
      }
      noteBasis[i] = why;
      return Number.isFinite(best) && best > 0 ? n.amount / best : 0;
    });
    let delta = Math.abs(nextTopUp - topUp);
    for (let i = 0; i < nextShares.length; i++) delta = Math.max(delta, Math.abs(nextShares[i]! - safeShares[i]!));
    for (let i = 0; i < nextNoteShares.length; i++) delta = Math.max(delta, Math.abs(nextNoteShares[i]! - noteShares[i]!));
    safeShares = nextShares;
    noteShares = nextNoteShares;
    topUp = nextTopUp;
    const scale = Math.max(1, preFD);
    const rate = delta / lastDelta;
    lastDelta = delta;
    if (delta === 0 || (delta <= 1e-12 * scale && (rate >= 1 || (delta * rate) / (1 - rate) <= 1e-14 * scale))) {
      converged = true;
      break;
    }
    // No finite price: the shares outgrow the company, or the steps stop shrinking while
    // still large (a contraction's steps shrink every time; 200 in a row is divergence).
    stalled = rate >= 1 && delta > 1e-9 * scale ? stalled + 1 : 0;
    if (!(preFD < sPre * 1e6) || stalled >= 200) break;
  }
  if (!converged) {
    throw new Error(
      `These ${notes.length ? 'SAFE, note' : 'SAFE'} and round terms cannot be priced consistently: the ${notes.length ? 'SAFEs and notes' : 'SAFEs'} would have to own more than the round gives them. Raise the pre-money valuation, lower the ${notes.length ? 'SAFE and note amounts' : 'SAFE amounts'}, or add (or lower) valuation caps.`,
    );
  }

  const companyCap = sPre + sum(safeShares) + sum(noteShares);
  const preFD = companyCap + topUp;
  const price = round ? round.preMoney / preFD : null;
  if (price !== null && (!Number.isFinite(price) || price <= 0)) {
    throw new Error('These round terms do not produce a positive share price. Check the pre-money valuation and investment.');
  }
  const newInvestorShares = round && price ? round.investment / price : 0;
  const totalAfter = preFD + newInvestorShares;
  const valueOf = (shares: number): number | null => (price === null ? null : shares * price);

  // Pro rata purchases (ProRataTake): a share of the round's money, not extra money; price and size unchanged.
  const proRata: ProRataTake[] = [];
  if (round && price) {
    type Claim = { group: string; name: string; shares: number; takePct: number; continues: boolean };
    // Keyed by list and id, never by a bare id: a holder and a SAFE may share an id, and one claim then took the
    // other's place (QA 2026-12-19, B1). Holder rows of one group are one claim.
    const claims = new Map<string, Claim>();
    for (const h of holders) {
      const key = `holder\u0000${h.proRataGroup}`;
      const g = claims.get(key);
      if (g) {
        g.shares += h.shares;
        if (h.id === h.proRataGroup) g.name = h.name;
        g.takePct = Math.max(g.takePct, h.proRataPct);
      } else {
        claims.set(key, { group: h.proRataGroup, name: h.name, shares: h.shares, takePct: h.proRataPct, continues: true });
      }
    }
    safes.forEach((s, i) => {
      if (s.proRataPct > 0) claims.set(`safe\u0000${s.id}`, { group: s.id, name: s.investor, shares: safeShares[i]!, takePct: s.proRataPct, continues: false });
    });
    notes.forEach((n, i) => {
      if (n.proRataPct > 0) claims.set(`note\u0000${n.id}`, { group: n.id, name: n.investor, shares: noteShares[i]!, takePct: n.proRataPct, continues: false });
    });
    const takers = [...claims.values()].filter((c) => c.takePct > 0 && c.shares > 0);
    const asked = takers.map((c) => (c.shares / companyCap) * round.investment * (c.takePct / 100));
    const total = sum(asked);
    // Rights that add up to more than the round are cut back in proportion; the new investors get nothing.
    const cut = total > round.investment ? round.investment / total : 1;
    if (cut < 1) {
      warnings.push(
        `Pro rata rights add up to ${fmtMoney(total, currency)}, more than the ${fmtMoney(round.investment, currency)} ${round.name}: each is cut back in proportion (to ${fmtPct(cut * 100)}), and the new investors buy nothing. Raise the round or lower the pro rata take-up.`,
      );
    }
    takers.forEach((c, i) => {
      const amount = asked[i]! * cut;
      proRata.push({
        id: uniqueId('pro-rata', `pro-rata:${c.group}`),
        group: c.group,
        name: c.name,
        sharePct: pct(c.shares, companyCap),
        takePct: c.takePct,
        entitled: (c.shares / companyCap) * round.investment,
        amount,
        shares: amount / price,
        continues: c.continues,
      });
    });
  }
  const proRataMoney = sum(proRata.map((t) => t.amount));
  const proRataShares = sum(proRata.map((t) => t.shares));
  // Pro rata can take the whole round: then the new investors' row is exactly 0, not float dust.
  const leadInvestment = round ? Math.max(0, round.investment - proRataMoney) : 0;
  const leadShares = proRata.length === 0 ? newInvestorShares : price ? leadInvestment / price : 0;

  const rows: CapRow[] = [];
  for (const h of holders) {
    rows.push({
      id: h.id,
      name: h.name,
      kind: h.kind,
      sharesBefore: h.shares,
      pctBefore: pct(h.shares, sPre),
      sharesAfter: h.shares,
      pctAfter: pct(h.shares, totalAfter),
      invested: 0,
      value: valueOf(h.shares),
    });
  }
  if (granted > 0) {
    rows.push({
      id: 'options-granted',
      name: 'Options granted',
      kind: 'options',
      sharesBefore: granted,
      pctBefore: pct(granted, sPre),
      sharesAfter: granted,
      pctAfter: pct(granted, totalAfter),
      invested: 0,
      value: valueOf(granted),
    });
  }
  const safeConversions: SafeConversion[] = safes.map((s, i) => {
    const shares = safeShares[i]!;
    if (shares === 0) {
      warnings.push(`${s.investor}: an uncapped SAFE only converts in a priced round, so it is not shown as shares yet.`);
    }
    rows.push({
      id: s.id,
      name: s.investor,
      kind: 'safe',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: shares,
      pctAfter: pct(shares, totalAfter),
      invested: s.amount,
      value: valueOf(shares),
    });
    return {
      id: s.id,
      investor: s.investor,
      amount: s.amount,
      shares,
      price: shares > 0 ? s.amount / shares : null,
      basis: basis[i]!,
      pctAfter: pct(shares, totalAfter),
    };
  });
  const noteConversions: NoteConversion[] = notes.map((n, i) => {
    const shares = noteShares[i]!;
    rows.push({
      id: n.id,
      name: n.investor,
      kind: 'note',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: shares,
      pctAfter: pct(shares, totalAfter),
      invested: n.amount,
      value: valueOf(shares),
    });
    return {
      id: n.id,
      investor: n.investor,
      principal: n.principal,
      interest: n.interest,
      days: n.days,
      amount: n.amount,
      shares,
      price: shares > 0 ? n.amount / shares : null,
      basis: noteBasis[i]!,
      pctAfter: pct(shares, totalAfter),
      maturityDate: n.maturityDate,
      pastMaturity: n.pastMaturity,
    };
  });
  if (notes.length && !round) {
    warnings.push(
      `${notes.length === 1 ? 'The convertible note converts' : 'Convertible notes convert'} only in a priced round, so ${notes.length === 1 ? 'it is' : 'they are'} not shown as shares yet. In a sale before then a note is a debt: the exit split repays its principal ahead of all stock (interest and any repayment premium in the note are not counted).`,
    );
  }
  for (const n of notes) {
    if (!round) break;
    if (n.rate > 0 && n.days === null) {
      warnings.push(
        `${n.investor}: no interest is counted on this note, because ${dayNumber(n.issueDate) === null ? 'its issue date' : "the round's close date"} is not set. It converts on its principal only.`,
      );
    } else if (n.rate > 0 && n.days === 0 && dayNumber(n.issueDate)! > dayNumber(round.closeDate)!) {
      warnings.push(`${n.investor}: the round closes before the note's issue date, so no interest is counted.`);
    }
    if (n.pastMaturity) {
      warnings.push(
        `${n.investor}: the round closes after this note's maturity date (${n.maturityDate}). What a note does at maturity (repayment, conversion at a set price, an extension) is in its own terms and is not modelled; it is shown converting in this round, with interest to the close date, as if extended.`,
      );
    }
  }
  if (available + topUp > 0) {
    rows.push({
      id: 'option-pool',
      name: 'Option pool (unissued)',
      kind: 'pool',
      sharesBefore: available,
      pctBefore: pct(available, sPre),
      sharesAfter: available + topUp,
      pctAfter: pct(available + topUp, totalAfter),
      invested: 0,
      value: valueOf(available + topUp),
    });
  }
  if (round) {
    for (const t of proRata) {
      rows.push({
        id: t.id,
        name: `${t.name} (pro rata, ${round.name})`,
        kind: 'pro-rata',
        sharesBefore: 0,
        pctBefore: 0,
        sharesAfter: t.shares,
        pctAfter: pct(t.shares, totalAfter),
        invested: t.amount,
        value: t.amount,
      });
    }
    rows.push({
      id: 'new-investors',
      name: `${round.investor} (${round.name})`,
      kind: 'new-investor',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: leadShares,
      pctAfter: pct(leadShares, totalAfter),
      invested: leadInvestment,
      value: leadInvestment,
    });
  }

  const founderShares = sum(holders.filter((h) => h.kind === 'founder').map((h) => h.shares));
  const founderPctBefore = pct(founderShares, sPre);
  const founderPctAfter = pct(founderShares, totalAfter);
  const founderDilutionPct = founderPctBefore > 0 ? (1 - founderPctAfter / founderPctBefore) * 100 : 0;
  const safePctAfter = pct(sum(safeShares), totalAfter);
  const notePctAfter = pct(sum(noteShares), totalAfter);

  if (founderShares === 0) warnings.push('No holder is marked as a founder, so founder dilution is not tracked.');
  // Terms like these are priced, never refused (key_decisions/2026-12-11-safe-edge-cases.md,
  // question A), but SAFEs owning most of the company is almost always a typo. The small
  // margin keeps an exact 50% (which can come out as 50.0000000001) quiet.
  if (safePctAfter > SAFE_MAJORITY_PCT + 1e-9) {
    warnings.push(
      `SAFEs convert into ${fmtPct(safePctAfter)} of the company, more than half. That is rare; check the SAFE amounts and caps for a typo (an extra zero, say).`,
    );
  }
  if (notePctAfter > SAFE_MAJORITY_PCT + 1e-9) {
    warnings.push(
      `Convertible notes convert into ${fmtPct(notePctAfter)} of the company, more than half. That is rare; check the note principals, interest rates, dates (a wrong year adds years of interest) and caps for a typo.`,
    );
  }
  if (round && founderPctAfter > 0 && founderPctAfter < 50) {
    warnings.push('Founders hold less than 50% after this round.');
  }

  const insights: string[] = [];
  if (founderShares > 0) {
    // Nothing converts or is issued (no round, no SAFEs): "go from 100% to 100%" says nothing.
    insights.push(
      fmtPct(founderPctBefore) === fmtPct(founderPctAfter)
        ? `Founders hold ${fmtPct(founderPctAfter)} fully diluted.`
        : `Founders go from ${fmtPct(founderPctBefore)} to ${fmtPct(founderPctAfter)} fully diluted (${fmtPct(founderDilutionPct)} dilution).`,
    );
  }
  if (safes.length > 0 && safePctAfter > 0) {
    insights.push(
      `SAFEs totalling ${fmtMoney(sum(safes.map((s) => s.amount)), currency)} convert into ${fmtPct(safePctAfter)} of the company.`,
    );
  }
  if (notes.length > 0 && notePctAfter > 0) {
    const interest = sum(notes.map((n) => n.interest));
    insights.push(
      `Convertible notes of ${fmtMoney(sum(notes.map((n) => n.principal)), currency)}${interest > 0 ? ` plus ${fmtMoney(interest, currency)} interest` : ''} convert into ${fmtPct(notePctAfter)} of the company.`,
    );
  }
  if (round && price !== null) {
    insights.push(
      `${round.name}: ${fmtMoney(round.investment, currency)} at ${fmtMoney(round.preMoney, currency)} pre-money buys ${fmtPct(pct(newInvestorShares, totalAfter))}; post-money is ${fmtMoney(round.preMoney + round.investment, currency)}.`,
    );
    if (proRata.length) {
      insights.push(
        `Pro rata in ${round.name}: ${proRata.map((t) => `${t.name} ${fmtMoney(t.amount, currency)}`).join(', ')}; the new investors put in ${fmtMoney(leadInvestment, currency)}.`,
      );
    }
    if (topUp > 0) {
      insights.push(
        `The option pool top-up adds ${fmtPct(pct(topUp, totalAfter))} of dilution that lands on existing holders, not the new investor.`,
      );
    }
  }

  // Claims in a sale, in the order of the rows (the unissued pool is never paid).
  const common = normalizeTerms({ multiple: 0 });
  // Terms that are read a particular way get said out loud (review 2026-12-15, R8).
  const termsNote = (who: string, t: LiquidationTerms | undefined): void => {
    const cap = num(t?.participationCap);
    if (!(cap > 0)) return;
    const multiple = clamp(num(t?.multiple, 1), 0, 10);
    if (t?.participating !== true) {
      warnings.push(`${who}: a participation cap of ${cap}x has no effect on non-participating preferred.`);
    } else if (cap <= multiple) {
      warnings.push(`${who}: a participation cap of ${cap}x is not above the ${multiple}x preference (the cap includes it), so it takes its preference and no share of the rest: it pays as non-participating.`);
    }
  };
  for (const h of holders) if (h.preferred) termsNote(h.name, h.preferred);
  if (round) termsNote(round.name, raw.round?.liquidation);
  const exit: ExitClass[] = [];
  for (const h of holders) {
    const p = h.preferred;
    if (p) {
      const terms = normalizeTerms(p);
      const invested = num(p.invested);
      exit.push({
        id: h.id,
        name: h.name,
        kind: h.kind,
        shares: h.shares,
        invested,
        terms,
        series: seriesKey(`holder:${(p.series ?? '').trim().toLowerCase() || h.id}`, terms, invested / h.shares),
      });
    } else {
      exit.push({ id: h.id, name: h.name, kind: h.kind, shares: h.shares, invested: 0, terms: common, series: null });
    }
  }
  if (granted > 0) {
    exit.push({ id: 'options-granted', name: 'Options granted', kind: 'options', shares: granted, invested: 0, terms: common, series: null });
  }
  // A SAFE's Cash-Out Amount is "on par with payments for other Safes and/or Preferred Stock" (YC
  // safe, Liquidation Priority). Seniority only orders the preferred series among themselves, so
  // the SAFEs sit with the most junior preferred: with one level of preferred (any number) that is
  // on par with all of it. Before review R2 they sat at 0, below a lone series entered as
  // seniority 1. Where preferred is stacked the safe does not say which level; see ACCURACY.md.
  const preferredLevels = exit.filter((c) => c.series !== null).map((c) => c.terms.seniority);
  const safeLevel = preferredLevels.length ? Math.min(...preferredLevels) : 0;
  safes.forEach((s, i) => {
    const shares = safeShares[i]!;
    if (round) {
      // Safe Preferred Stock: the round's terms on the SAFE's own price (its purchase amount);
      // a SAFE that converts at the round price buys the round's own series.
      const price = s.amount / shares;
      const key = basis[i] === 'round' ? 'round' : seriesKey('safe', round.terms, price);
      exit.push({ id: s.id, name: s.investor, kind: 'safe', shares, invested: s.amount, terms: round.terms, series: key });
    } else {
      // A sale before a priced round (YC safe, Liquidity Event): the greater of the Purchase Amount
      // or the as-converted amount; on par with preferred, senior to common. An uncapped SAFE has no
      // conversion price before a round, so it takes its Purchase Amount.
      if (s.cap === 0 && s.discountPct > 0) {
        // YC discount-only safe: Liquidity Price = the sale's common price x the Discount Rate, so in a
        // large sale it takes more than its money back. How that price is read (before or after the
        // safe's own shares) changes the number; not modelled (review R3, ACCURACY.md limits).
        warnings.push(
          `${s.investor}: in a sale before a priced round this discount-only SAFE can take more than its ${fmtMoney(s.amount, currency)} (up to ${fmtMoney(s.amount / (1 - s.discountPct / 100), currency)}, the amount over its discount rate); the exit split shows only its money back, so other holders are shown too much.`,
        );
      }
      exit.push({
        id: s.id,
        name: s.investor,
        kind: 'safe',
        shares: 0,
        invested: s.amount,
        terms: normalizeTerms({ seniority: safeLevel }),
        series: `liquidity:${s.id}`,
        ...(s.cap > 0 ? { liquidity: { kind: s.kind, fraction: s.amount / s.cap } } : {}),
      });
    }
  });
  if (round) {
    // Converted notes: preferred of the round on the amount converted (principal + interest), at their own
    // price; a note converting at the round price buys the round's own series (as a SAFE does).
    notes.forEach((n, i) => {
      const shares = noteShares[i]!;
      const key = noteBasis[i] === 'round' ? 'round' : seriesKey('note', round.terms, n.amount / shares);
      exit.push({ id: n.id, name: n.investor, kind: 'note', shares, invested: n.amount, terms: round.terms, series: key });
    });
    for (const t of proRata) {
      exit.push({ id: t.id, name: `${t.name} (pro rata, ${round.name})`, kind: 'pro-rata', shares: t.shares, invested: t.amount, terms: round.terms, series: 'round' });
    }
    exit.push({
      id: 'new-investors',
      name: `${round.investor} (${round.name})`,
      kind: 'new-investor',
      shares: leadShares,
      invested: leadInvestment,
      terms: round.terms,
      series: 'round',
    });
  } else if (notes.length) {
    // A sale before the round: a note is debt, repaid its principal ahead of every share and SAFE (the YC
    // safe ranks "junior to ... convertible promissory notes" not converted). It never converts here.
    const debtLevel = Math.max(safeLevel, ...preferredLevels) + 1;
    for (const n of notes) {
      exit.push({
        id: n.id,
        name: n.investor,
        kind: 'note',
        shares: 0,
        invested: n.principal,
        // Not through normalizeTerms: it clamps seniority to 100, which tied the debt with preferred at 100 (QA
        // 2026-12-19, B6). Debt is strictly above every preferred level.
        terms: { multiple: 1, participating: false, capMultiple: Infinity, seniority: debtLevel },
        series: `debt:${n.id}`,
      });
    }
  }

  return {
    exit,
    rows,
    safeConversions,
    noteConversions,
    proRata,
    hasRound: round !== null,
    roundName: round ? round.name : null,
    pricePerShare: price,
    preMoney: round ? round.preMoney : null,
    postMoney: round ? round.preMoney + round.investment : null,
    totalBefore: sPre,
    totalAfter,
    poolTopUp: topUp,
    newInvestorShares,
    founderPctBefore,
    founderPctAfter,
    founderDilutionPct,
    safePctAfter,
    notePctAfter,
    warnings,
    insights,
    currency,
  };
}

export { exitPayoutFn, exitPayouts, exitWaterfall, payingTerms } from './waterfall';
export type { ExitPayout, ExitSeries, ExitTake, ExitWaterfall } from './waterfall';
