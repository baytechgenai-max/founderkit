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
 *
 * This is a planning model, not legal or tax advice.
 */
import { fmtMoney, fmtPct } from './format';

export type HolderKind = 'founder' | 'investor' | 'employee' | 'advisor' | 'other';

export interface Holder {
  id?: string;
  name: string;
  kind?: HolderKind;
  shares: number;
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
}

export interface CapTableInput {
  holders: Holder[];
  /** Options already granted (counted as fully diluted shares). */
  optionsGranted?: number;
  /** Unissued option pool. */
  optionPoolAvailable?: number;
  safes?: Safe[];
  round?: PricedRound | null;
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
}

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

  return {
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

export interface ExitPayout {
  id: string;
  name: string;
  kind: CapRowKind;
  pct: number;
  payout: number;
}

/**
 * Simple exit split: pro rata by post-round ownership, ignoring the unissued pool,
 * liquidation preferences, option strike prices and taxes. A quick sanity check only.
 */
export function exitPayouts(result: CapTableResult, exitValue: number): ExitPayout[] {
  const paid = result.rows.filter((r) => r.kind !== 'pool' && r.sharesAfter > 0);
  const total = sum(paid.map((r) => r.sharesAfter));
  // NaN or Infinity (an emptied or overflowing input) pays nothing rather than NaN everywhere.
  const exit = Math.max(0, num(exitValue));
  return paid.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    pct: pct(r.sharesAfter, total),
    payout: total > 0 ? (r.sharesAfter / total) * exit : 0,
  }));
}
