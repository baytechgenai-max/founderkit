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
}

export interface CapTableInput {
  holders: Holder[];
  /** Options already granted (counted as fully diluted shares). */
  optionsGranted?: number;
  /** Unissued option pool. */
  optionPoolAvailable?: number;
  safes?: Safe[];
  round?: PricedRound | null;
  /**
   * Priced rounds after `round`, in order (`computeRoundPath` in rounds.ts). `computeCapTable` ignores
   * them: it is the cap table after `round`.
   */
  laterRounds?: PricedRound[];
  currency?: string;
}

export type CapRowKind = HolderKind | 'options' | 'pool' | 'safe' | 'new-investor';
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

export interface CapTableResult {
  rows: CapRow[];
  safeConversions: SafeConversion[];
  hasRound: boolean;
  roundName: string | null;
  pricePerShare: number | null;
  preMoney: number | null;
  postMoney: number | null;
  totalBefore: number;
  totalAfter: number;
  poolTopUp: number;
  newInvestorShares: number;
  founderPctBefore: number;
  founderPctAfter: number;
  /** Relative dilution of founders, in percent of their starting stake. */
  founderDilutionPct: number;
  safePctAfter: number;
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

/** Same terms and the same price per share: one series (one conversion decision). */
const seriesKey = (prefix: string, terms: Terms, pricePerShare: number): string =>
  `${prefix}|${terms.multiple}|${terms.participating}|${terms.capMultiple}|${terms.seniority}|${pricePerShare.toPrecision(12)}`;

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const pct = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/** Above this share of the company (after conversion), SAFE terms get a warning, never a refusal. */
export const SAFE_MAJORITY_PCT = 50;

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
    }));
  const round =
    raw.round && num(raw.round.preMoney) > 0 && num(raw.round.investment) > 0
      ? {
          name: raw.round.name || 'Priced round',
          investor: raw.round.investor || 'New investors',
          preMoney: num(raw.round.preMoney),
          investment: num(raw.round.investment),
          targetPool: clamp(num(raw.round.targetPoolPct), 0, 50) / 100,
          terms: normalizeTerms(raw.round.liquidation),
        }
      : null;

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
  let topUp = 0;
  const basis: SafeBasis[] = safes.map(() => 'unconverted');
  let converged = false;
  let lastDelta = Infinity;
  let stalled = 0;
  for (let iter = 0; iter < 50_000; iter++) {
    const companyCap = sPre + sum(safeShares);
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
    let delta = Math.abs(nextTopUp - topUp);
    for (let i = 0; i < nextShares.length; i++) delta = Math.max(delta, Math.abs(nextShares[i]! - safeShares[i]!));
    safeShares = nextShares;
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
      'These SAFE and round terms cannot be priced consistently: the SAFEs would have to own more than the round gives them. Raise the pre-money valuation, lower the SAFE amounts, or add (or lower) valuation caps.',
    );
  }

  const companyCap = sPre + sum(safeShares);
  const preFD = companyCap + topUp;
  const price = round ? round.preMoney / preFD : null;
  if (price !== null && (!Number.isFinite(price) || price <= 0)) {
    throw new Error('These round terms do not produce a positive share price. Check the pre-money valuation and investment.');
  }
  const newInvestorShares = round && price ? round.investment / price : 0;
  const totalAfter = preFD + newInvestorShares;
  const valueOf = (shares: number): number | null => (price === null ? null : shares * price);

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
    rows.push({
      id: 'new-investors',
      name: `${round.investor} (${round.name})`,
      kind: 'new-investor',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: newInvestorShares,
      pctAfter: pct(newInvestorShares, totalAfter),
      invested: round.investment,
      value: round.investment,
    });
  }

  const founderShares = sum(holders.filter((h) => h.kind === 'founder').map((h) => h.shares));
  const founderPctBefore = pct(founderShares, sPre);
  const founderPctAfter = pct(founderShares, totalAfter);
  const founderDilutionPct = founderPctBefore > 0 ? (1 - founderPctAfter / founderPctBefore) * 100 : 0;
  const safePctAfter = pct(sum(safeShares), totalAfter);

  if (founderShares === 0) warnings.push('No holder is marked as a founder, so founder dilution is not tracked.');
  // Terms like these are priced, never refused (key_decisions/2026-12-11-safe-edge-cases.md,
  // question A), but SAFEs owning most of the company is almost always a typo. The small
  // margin keeps an exact 50% (which can come out as 50.0000000001) quiet.
  if (safePctAfter > SAFE_MAJORITY_PCT + 1e-9) {
    warnings.push(
      `SAFEs convert into ${fmtPct(safePctAfter)} of the company, more than half. That is rare; check the SAFE amounts and caps for a typo (an extra zero, say).`,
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
  if (round && price !== null) {
    insights.push(
      `${round.name}: ${fmtMoney(round.investment, currency)} at ${fmtMoney(round.preMoney, currency)} pre-money buys ${fmtPct(pct(newInvestorShares, totalAfter))}; post-money is ${fmtMoney(round.preMoney + round.investment, currency)}.`,
    );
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
      warnings.push(`${who}: a participation cap of ${cap}x is not above the ${multiple}x preference (the cap includes it), so it takes its preference and no share of the rest.`);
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
    exit.push({
      id: 'new-investors',
      name: `${round.investor} (${round.name})`,
      kind: 'new-investor',
      shares: newInvestorShares,
      invested: round.investment,
      terms: round.terms,
      series: 'round',
    });
  }

  return {
    exit,
    rows,
    safeConversions,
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
    warnings,
    insights,
    currency,
  };
}

export { exitPayouts, exitWaterfall } from './waterfall';
export type { ExitPayout, ExitSeries, ExitTake, ExitWaterfall } from './waterfall';
