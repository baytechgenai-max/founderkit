/**
 * Term sheet comparison: two to four offers for the next priced round, on the founder's own cap table.
 *
 * Each offer is the priced round with that offer's terms (pre-money, amount, pool after the round, liquidation
 * terms) on today's cap table: the same holders, options, pool, SAFEs, notes and pro rata rights. For each offer:
 * - ownership after the round, the round price and post-money, as `computeCapTable` gives them;
 * - the effective pre-money: the pre-money less the value, at the round price, of the option pool top-up the round
 *   requires (the "option pool shuffle": the new pool is paid for by the holders before the round, so it comes out
 *   of the pre-money);
 * - who gets what at several exit values, through the exit waterfall (SAFEs and notes converting in the round get
 *   the offer's liquidation terms on their own amounts, as in YC's Safe Preferred Stock);
 * - the exit values where one offer starts to pay the focus holder (the founders, by default) more than another
 *   ("crossovers"), and which offer pays the most between them;
 * - what each term costs: from the first offer to each other one, changing one term at a time, in a fixed order
 *   (pre-money, amount, pool, preference multiple, participation, seniority, pay-to-play). The steps add up to the
 *   whole difference; with another order the split between the steps can differ (said in the text).
 *
 * Round 21 terms: an offer may carry a pay-to-play provision (`TermSheetOffer.payToPlay`), modelled by the cap
 * table's own pay-to-play (existing preferred holders priced down who do not participate convert to common or a
 * lesser series; participants keep their preference and buy their pro rata share). Convertible notes' anti-dilution,
 * MFN and annual compounding are the cap table's, and apply to every offer as its price triggers them: the offer's
 * round is the note's conversion round, and its later rounds (afterLaterRounds) are where a converted note's
 * anti-dilution applies. The outcome carries the pay-to-play outcomes and any anti-dilution adjustments, and the
 * insights state them.
 *
 * How crossovers are found: every payout is a continuous, piecewise-linear function of the exit value (preferences
 * are paid, then series convert or reach caps at fixed exit values). The difference of two offers' payouts is split
 * into pieces until each piece is linear (checked at two inner points), so a sign change inside a piece is found
 * by straight-line interpolation, and no crossing hides between two sample points. Above the highest exit value
 * where anything changes (4x the largest preference, conversion breakpoint or post-money) both payouts are linear;
 * a crossing out there is solved from the two slopes.
 *
 * Planning model, not legal or tax advice. Decided in key_decisions/2026-12-20-term-sheet-comparison.md.
 */
import {
  computeCapTable,
  exitPayoutFn,
  exitWaterfall,
  normalizeTerms,
  type CapTableInput,
  type CapTableResult,
  type LiquidationTerms,
  type PayToPlay,
  type PayToPlayOutcome,
  type PricedRound,
} from './captable';
import { fmtMoney, fmtPct, fmtSharePrice } from './format';
import { ANTI_DILUTION_LABELS, computeRoundPath, laterRoundsOf, type AntiDilutionRound, type PayToPlayRound } from './rounds';

/** At most this many offers are compared. */
export const MAX_OFFERS = 4;
/** At most this many exit values are tabled (crossovers come on top). */
export const MAX_COMPARE_EXITS = 8;

/** One term sheet for the next priced round. */
export interface TermSheetOffer {
  id?: string;
  /** Lead investor or a label ("Acme Ventures"). */
  name: string;
  preMoney: number;
  investment: number;
  /** Unissued option pool after the round, in percent of the post-round fully diluted cap table. */
  targetPoolPct?: number;
  /** Liquidation terms of the round's preferred (default 1x non-participating, pari passu). */
  liquidation?: LiquidationTerms;
  /**
   * Pay-to-play provision of the round (see `PayToPlay`): omitted = none. In a down round, existing preferred
   * holders not in `participating` convert to common (or the lesser series in `convertTo`) and lose their
   * preference; participants keep theirs and buy their full pro rata share.
   */
  payToPlay?: PayToPlay;
}

export interface OfferCompareOptions {
  /** Exit values to table (default: 0.5x, 1x, 2x, 4x and 10x the largest post-money of the round the sale follows). */
  exits?: number[];
  /**
   * Model the sale after the cap table's later rounds (`laterRounds`, each offer's round followed by them) instead of
   * just after the offer's round. Default false. Ignored without later rounds.
   */
  afterLaterRounds?: boolean;
  /** Whose payout is compared: "founders" (default), or a holder's, SAFE's or note's id or name. */
  focus?: string;
  /**
   * The sale price the counter-offers are worked out at (default: the tabled exit value nearest 2x the largest
   * post-money, the middle of the default ladder).
   */
  matchAt?: number;
}

/**
 * A counter-offer: the pre-money at which an offer, with its other terms unchanged, would pay the focus holder as
 * much as the best offer does at `exitValue`. `preMoney` is null when no pre-money can (`reason` says why).
 */
export interface CounterOffer {
  offer: number;
  /** The offer it is matched against (the best one at this sale price). */
  against: number;
  exitValue: number;
  /** The payout to match. */
  target: number;
  preMoney: number | null;
  reason?: string;
  /**
   * The other lever: the highest liquidation preference multiple at which the offer, at its own pre-money and other
   * terms, pays as much (null when even no preference is enough, or the offer has none to lower).
   */
  multiple: number | null;
}

export interface OfferOutcome {
  index: number;
  name: string;
  preMoney: number;
  investment: number;
  postMoney: number;
  pricePerShare: number;
  targetPoolPct: number;
  /** New pool shares the round requires. */
  poolTopUp: number;
  /** Their value at the round price: what the pool shuffle takes out of the pre-money. */
  poolTopUpValue: number;
  /** Pre-money less the pool top-up's value. */
  effectivePreMoney: number;
  /** The new investors' ownership after the round (not existing holders' pro rata purchases). */
  newInvestorPct: number;
  /** The focus holder's ownership after the round. */
  focusPct: number;
  /** The focus holder's stake at the round price. */
  focusValue: number;
  /** Every liquidation preference when the company is sold (after the round, or after the later rounds). */
  totalPreference: number;
  /** The round after which the sale is modelled: null = just after this offer's round; else the last later round. */
  saleAfter: string | null;
  /** Post-money of the round the sale follows. */
  salePostMoney: number;
  /** The focus holder's ownership when the company is sold (after the later rounds, if they are included). */
  saleFocusPct: number;
  /** "1x non-participating", "2x participating, capped at 3x", ... */
  termsText: string;
  /** The offer's pay-to-play term in words: "none", "non-participants convert to common", ... */
  payToPlayText: string;
  /** Existing preferred holders affected by this offer's pay-to-play provision (empty when it has none). */
  payToPlay: PayToPlayOutcome[];
  /** The saved later rounds' own pay-to-play provisions, where they converted or admitted a holder (empty unless the sale is after the later rounds). */
  laterPayToPlay: PayToPlayRound[];
  /** Anti-dilution adjustments in the sale's later rounds (empty unless the sale is after the later rounds). */
  antiDilution: AntiDilutionRound[];
  result: CapTableResult;
  warnings: string[];
}

export interface OfferAtExit {
  exitValue: number;
  /** Focus payout under each offer (offer order). */
  focus: number[];
  /** The new investors' payout under each offer. */
  newInvestors: number[];
  /** Index of the offer that pays the focus most, or null when the best are tied. */
  best: number | null;
}

export interface Crossover {
  /** The exit value at which the leader changes. */
  exitValue: number;
  /** Offer index that pays the focus more just below. */
  below: number;
  /** Offer index that pays the focus more just above. */
  above: number;
}

/** A range of exit values in which one offer pays the focus the most (`best` null: tied). */
export interface BestRange {
  from: number;
  /** Infinity for the last range. */
  to: number;
  best: number | null;
  /** Tied because no offer pays the focus anything here (below the preferences). */
  nothing?: boolean;
}

export type TermKey = 'preMoney' | 'investment' | 'pool' | 'multiple' | 'participation' | 'seniority' | 'payToPlay';

export interface TermStep {
  key: TermKey;
  label: string;
  /** The term in the first offer and in this one, in words. */
  from: string;
  to: string;
  /** Change in the focus holder's ownership after the round, in percentage points. */
  focusPctDelta: number;
  /** Change in the focus payout at each tabled exit value (`OfferComparison.exits` order). */
  payoutDelta: number[];
}

export interface OfferComparison {
  focusLabel: string;
  /** Holder rows (ids) the focus payout adds up, from the first offer's cap table. */
  focusIds: string[];
  offers: OfferOutcome[];
  /** Offers that could not be modelled, with the reason; they are left out of everything else. */
  errors: Array<{ index: number; name: string; error: string }>;
  exits: OfferAtExit[];
  /** Pairwise leader changes, sorted by exit value. */
  crossovers: Crossover[];
  /** Which offer pays the focus most, range by range, from 0 up. */
  bestRanges: BestRange[];
  /** From the first offer to each other offer (index into `offers`), one term at a time. */
  termSteps: Array<{ offer: number; steps: TermStep[] }>;
  /** For each offer that is not the best at the match sale price: the pre-money that would make it match. */
  counters: CounterOffer[];
  /** Each compared offer's liquidation terms, as given (index as in `offers`). */
  offerTerms: Array<LiquidationTerms | undefined>;
  /** Each compared offer's pay-to-play provision, as given (index as in `offers`). */
  offerPayToPlay: Array<PayToPlay | undefined>;
  insights: string[];
  warnings: string[];
  currency: string;
}

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** Two significant digits: 37,400,000 → 37,000,000. */
function round2(x: number): number {
  if (!(x > 0)) return 0;
  const p = 10 ** (Math.floor(Math.log10(x)) - 1);
  return Math.round(x / p) * p;
}

/** "1x non-participating", "2x participating, capped at 3x", "1x non-participating, senior (2)". */
export function offerTermsText(t: LiquidationTerms | undefined): string {
  const n = normalizeTerms(t);
  const head = n.multiple === 0 ? 'no preference' : `${n.multiple}x ${n.participating ? 'participating' : 'non-participating'}`;
  const cap = n.participating && Number.isFinite(n.capMultiple) ? `, capped at ${n.capMultiple}x` : '';
  const sen = n.seniority !== 0 ? `, seniority ${n.seniority}` : '';
  return `${head}${cap}${sen}`;
}

/** A pay-to-play provision in words: "none", "non-participants convert to common", "non-participants convert to a lesser series \"Shadow\" (0.5x non-participating); participants: seed", ... */
export function payToPlayTermsText(p: PayToPlay | undefined): string {
  if (p === undefined) return 'none';
  const to = p.convertTo === undefined || p.convertTo === 'common' ? 'common' : `a lesser series${p.convertTo.name ? ` "${p.convertTo.name}"` : ''} (${offerTermsText(p.convertTo)})`;
  const bits = [`non-participants convert to ${to}`];
  if (p.appliesTo?.length) bits.push(`applies to ${p.appliesTo.join(', ')}`);
  if (p.participating?.length) bits.push(`participants: ${p.participating.join(', ')}`);
  return bits.join('; ');
}

/** The priced round an offer stands for, on top of the saved round's close date (notes accrue interest to it). */
export function offerRound(offer: TermSheetOffer, base: PricedRound | null | undefined): PricedRound {
  return {
    name: base?.name || 'Next round',
    investor: offer.name || 'Offer',
    preMoney: num(offer.preMoney),
    investment: num(offer.investment),
    targetPoolPct: num(offer.targetPoolPct),
    ...(offer.liquidation ? { liquidation: offer.liquidation } : {}),
    ...(offer.payToPlay !== undefined ? { payToPlay: offer.payToPlay } : {}),
    ...(base?.closeDate ? { closeDate: base.closeDate } : {}),
  };
}

/** The cap table with this offer as its priced round (later rounds are added back by `model` when they are compared). */
function inputFor(capTable: CapTableInput, offer: TermSheetOffer): CapTableInput {
  // Secondary sales are not part of the comparison: the offers are compared on the cap table before them.
  const { laterRounds: _later, offers: _offers, secondaries: _secondaries, ...rest } = capTable as CapTableInput & { offers?: unknown };
  return { ...rest, round: offerRound(offer, capTable.round) };
}

interface Focus {
  label: string;
  /** Matches an exit class / cap row of a given result. */
  ids: (r: CapTableResult) => Set<string>;
}

/** The founders (and their pro rata purchases), or the rows of one holder, SAFE or note by id or name. */
function resolveFocus(capTable: CapTableInput, focus: string | undefined, warnings: string[]): Focus {
  const want = (focus ?? '').trim();
  const lc = want.toLowerCase();
  // Pro rata purchases: this round's (`pro-rata:<group>`) and, after later rounds, the carried ones
  // (`pro-rata:<group>:<round>`, computeRoundPath).
  const proRataOf = (r: CapTableResult, groups: Set<string>): string[] => [
    ...r.proRata.filter((t) => groups.has(t.group)).map((t) => t.id),
    ...r.rows.filter((row) => [...groups].some((g) => row.id.startsWith(`pro-rata:${g}:`))).map((row) => row.id),
  ];
  const own = (kind: string) => kind !== 'new-investor' && kind !== 'pool' && kind !== 'pro-rata';
  // Ids as the engine assigns them (a SAFE's id a holder already uses becomes "safe:<id>").
  const named = (r: CapTableResult): Set<string> => {
    const rows = r.rows.filter((row) => own(row.kind));
    const byId = rows.filter((row) => row.id === want || row.id === `safe:${want}` || row.id === `note:${want}`);
    return new Set((byId.length ? byId : rows.filter((row) => row.name.trim().toLowerCase() === lc)).map((row) => row.id));
  };
  const founders = (r: CapTableResult): Set<string> => new Set(r.rows.filter((row) => row.kind === 'founder').map((row) => row.id));
  let today: CapTableResult | null = null;
  try {
    const { laterRounds: _later, secondaries: _secondaries, ...rest } = capTable;
    today = computeCapTable({ ...rest, round: null });
  } catch {
    today = null;
  }
  if (want && lc !== 'founders') {
    if (today && named(today).size) {
      const label = today.rows.find((row) => named(today!).has(row.id))!.name;
      return { label, ids: (r) => { const ids = named(r); return new Set([...ids, ...proRataOf(r, ids)]); } };
    }
    warnings.push(`No holder, SAFE or note is called "${want}", so the comparison is for the founders.`);
  }
  if (!today || founders(today).size) {
    return { label: 'Founders', ids: (r) => { const ids = founders(r); return new Set([...ids, ...proRataOf(r, ids)]); } };
  }
  warnings.push('No holder is marked as a founder, so the comparison is for everyone who holds shares or SAFEs before the round.');
  return {
    label: 'Holders before the round',
    // Not the new money: this round's investors, and after later rounds the carried round investors (`round-<n>`) and
    // their pro rata purchases.
    ids: (r) => new Set(r.exit.filter((c) => c.kind !== 'new-investor' && !/^round-\d+$/.test(c.id) && !c.id.startsWith('pro-rata:round-')).map((c) => c.id)),
  };
}

/** One offer, modelled: its outcome and its focus / new-investor payout curves. */
interface Modelled {
  outcome: OfferOutcome;
  focusAt: (x: number) => number;
  investorsAt: (x: number) => number;
  /** Above this exit value nothing changes any more (every curve is linear). */
  settled: number;
}

/** `full: false` skips the conversion breakpoints (`settled` is then 0): the term steps and counter-offers only need payouts. */
function model(capTable: CapTableInput, offer: TermSheetOffer, index: number, focus: Focus, currency: string, full = true): Modelled {
  const input = { ...inputFor(capTable, offer), currency };
  const result = computeCapTable(input);
  if (!result.hasRound || result.pricePerShare === null || result.postMoney === null) {
    throw new Error('needs a positive pre-money valuation and investment');
  }
  const ids = focus.ids(result);
  // With the later rounds (`afterLaterRounds`), a sale is after the last of them: every series keeps its own
  // preference, the offer's investors are `round-1` (computeRoundPath's carry-forward).
  const later = (capTable.laterRounds ?? []).length > 0;
  const path = later ? computeRoundPath({ ...input, laterRounds: capTable.laterRounds }) : null;
  const sale = path && path.results.length > 1 ? path.final : result;
  const saleIds = sale === result ? ids : focus.ids(sale);
  const payout = exitPayoutFn(sale);
  const focusIdx = sale.exit.map((c, i) => (saleIds.has(c.id) ? i : -1)).filter((i) => i >= 0);
  const invIdx = sale.exit.map((c, i) => ((sale === result ? c.kind === 'new-investor' : c.id === 'round-1') ? i : -1)).filter((i) => i >= 0);
  // One evaluation serves both curves at the same exit value (the scan asks for one, then the other).
  let lastX = NaN;
  let last: number[] = [];
  const at = (x: number): number[] => {
    if (x !== lastX) {
      last = payout(x);
      lastX = x;
    }
    return last;
  };
  // The pairwise searches ask each offer for the same exit values (the shared grid): remember its focus payouts.
  const memo = new Map<number, number>();
  const focusAt = (x: number): number => {
    let v = memo.get(x);
    if (v === undefined) {
      const pay = at(x);
      v = sum(focusIdx.map((i) => pay[i]!));
      if (memo.size < 100_000) memo.set(x, v);
    }
    return v;
  };
  const price = result.pricePerShare;
  const rowPct = (pred: (id: string, kind: string) => boolean) => sum(result.rows.filter((r) => pred(r.id, r.kind)).map((r) => r.pctAfter));
  const focusShares = sum(result.rows.filter((r) => ids.has(r.id)).map((r) => r.sharesAfter));
  const w = exitWaterfall(sale, sale.postMoney ?? result.postMoney, { breakpoints: full });
  const settled = !full ? 0 : Math.max(sale.postMoney ?? result.postMoney, w.totalPreference, ...w.series.map((s) => s.breakpoint ?? 0), ...w.series.map((s) => (s.capMultiple !== null && s.multiple > 0 ? (s.capMultiple * s.preference) / s.multiple : 0)));
  const poolTopUpValue = result.poolTopUp * price;
  return {
    outcome: {
      index,
      name: offer.name || `Offer ${index + 1}`,
      preMoney: result.preMoney!,
      investment: num(offer.investment),
      postMoney: result.postMoney,
      pricePerShare: price,
      targetPoolPct: num(offer.targetPoolPct),
      poolTopUp: result.poolTopUp,
      poolTopUpValue,
      effectivePreMoney: result.preMoney! - poolTopUpValue,
      newInvestorPct: rowPct((_id, kind) => kind === 'new-investor'),
      focusPct: rowPct((id) => ids.has(id)),
      focusValue: focusShares * price,
      totalPreference: w.totalPreference,
      saleAfter: sale === result ? null : sale.roundName,
      salePostMoney: sale.postMoney ?? result.postMoney,
      saleFocusPct: sum(sale.rows.filter((r) => saleIds.has(r.id)).map((r) => r.pctAfter)),
      termsText: offerTermsText(offer.liquidation),
      payToPlayText: payToPlayTermsText(offer.payToPlay),
      payToPlay: result.payToPlay,
      laterPayToPlay: path ? path.payToPlay.filter((p) => p.roundIndex > 0) : [],
      antiDilution: path?.antiDilution ?? [],
      result,
      warnings: result.warnings.filter((x) => !x.startsWith('No holder is marked as a founder')),
    },
    focusAt,
    investorsAt: (x) => sum(invIdx.map((i) => at(x)[i]!)),
    settled: 4 * settled,
  };
}

/** The cap table the comparison models: its later rounds only when they are asked for (and there are some). */
function withLater(capTable: CapTableInput, after: boolean | undefined): CapTableInput {
  if (after && laterRoundsOf(capTable).length) return { ...capTable, laterRounds: laterRoundsOf(capTable) };
  const { laterRounds: _later, ...rest } = capTable;
  return rest;
}

/** Within this much (money), two payouts are the same: a billionth of the exit value, and a thousandth of a cent. */
const tieTol = (x: number): number => 1e-9 * Math.max(1, x) + 1e-5;

/** Most evaluations of one difference curve (each is two waterfall splits); a cap for very large cap tables. */
const MAX_EVALS = 20_000;

interface Piece {
  x: number;
  d: number;
}

/**
 * The difference curve `d` on [0, hi] as points between which it is linear (see the header). Returns the points
 * in order, or null when the evaluation budget ran out.
 */
function linearPieces(d: (x: number) => number, hi: number): Piece[] | null {
  let evals = 0;
  const f = (x: number): number => {
    evals++;
    return d(x);
  };
  // A geometric grid from hi/2^40 up (exits near 0 pay preferences only), plus 0.
  const xs = [0];
  for (let k = 40; k >= 0; k--) xs.push(hi / 2 ** k);
  const out: Piece[] = [];
  const split = (a: Piece, b: Piece, depth: number): boolean => {
    if (evals > MAX_EVALS) return false;
    const w = b.x - a.x;
    const m1 = { x: a.x + w / 3, d: 0 };
    const m2 = { x: a.x + (2 * w) / 3, d: 0 };
    m1.d = f(m1.x);
    m2.d = f(m2.x);
    const tol = 1e-10 * (Math.abs(a.d) + Math.abs(b.d) + b.x) + 1e-7;
    const linear = Math.abs(m1.d - (a.d + (b.d - a.d) / 3)) <= tol && Math.abs(m2.d - (a.d + (2 * (b.d - a.d)) / 3)) <= tol;
    if (linear || depth >= 60 || w <= 1e-12 * b.x) {
      out.push(b);
      return true;
    }
    return split(a, m1, depth + 1) && split(m1, m2, depth + 1) && split(m2, b, depth + 1);
  };
  let prev: Piece = { x: 0, d: f(0) };
  out.push(prev);
  for (const x of xs.slice(1)) {
    const next = { x, d: f(x) };
    if (!split(prev, next, 0)) return null;
    prev = next;
  }
  return out;
}

const sign = (d: number, x: number): -1 | 0 | 1 => (Math.abs(d) <= tieTol(x) ? 0 : d > 0 ? 1 : -1);

/**
 * Where `a - b` changes sign (a leader change between offers `ia` and `ib`), from its linear pieces, plus a
 * crossing in the linear tail above `hi`. A stretch where the two are tied between a lead and the opposite lead
 * puts the crossover at the stretch's end. `ties` are the exit values where a tie between the two starts or ends
 * (nobody gets anything below the preferences; two offers that both convert pay the same): the best-offer ranges
 * change there too.
 */
function pairCrossovers(a: (x: number) => number, b: (x: number) => number, hi: number, ia: number, ib: number): { list: Crossover[]; ties: number[]; complete: boolean } {
  const d = (x: number) => a(x) - b(x);
  const pieces = linearPieces(d, hi);
  const list: Crossover[] = [];
  const ties: number[] = [];
  if (!pieces) return { list, ties, complete: false };
  let lead = 0 as -1 | 0 | 1;
  const flip = (x: number, s: -1 | 1) => {
    if (lead !== 0 && s !== lead) list.push({ exitValue: x, below: lead > 0 ? ia : ib, above: s > 0 ? ia : ib });
    lead = s;
  };
  // Where the straight line through p and q is zero, kept within [p, q].
  const root = (p: Piece, q: Piece): number => (p.d === q.d ? q.x : Math.min(q.x, Math.max(p.x, p.x + ((q.x - p.x) * p.d) / (p.d - q.d))));
  for (let k = 1; k < pieces.length; k++) {
    const p = pieces[k - 1]!;
    const q = pieces[k]!;
    const sp = sign(p.d, p.x);
    const sq = sign(q.d, q.x);
    if (sp === sq) continue;
    if (sp !== 0 && sq !== 0) {
      flip(root(p, q), sq);
    } else if (sq === 0) {
      // A tie starts.
      if (lead === 0) lead = sp;
      ties.push(root(p, q));
    } else {
      // A tie ends (or the first lead): if the other offer now leads, that is the crossover.
      const x = root(p, q);
      ties.push(x);
      flip(x, sq);
    }
  }
  // The tail: both curves are linear above hi; d(x) = d(hi) + slope * (x - hi).
  const last = pieces[pieces.length - 1]!;
  const slope = (d(2 * hi) - last.d) / hi;
  if (Number.isFinite(slope) && slope !== 0 && sign(last.d, last.x) !== 0) {
    const r = last.x - last.d / slope;
    if (r > last.x) flip(r, slope > 0 ? 1 : -1);
  }
  return { list, ties, complete: true };
}

/**
 * Compares the offers on `capTable` (its own `round` stands for the round being negotiated: its name and close date
 * are kept; its terms are replaced by each offer's). Offers that cannot be modelled are listed in `errors`.
 */
export function compareOffers(table: CapTableInput, offers: TermSheetOffer[], opts: OfferCompareOptions = {}): OfferComparison {
  const capTable = withLater(table, opts.afterLaterRounds);
  const currency = capTable.currency || 'USD';
  const warnings: string[] = [];
  const focus = resolveFocus(capTable, opts.focus, warnings);
  const modelled: Modelled[] = [];
  const errors: OfferComparison['errors'] = [];
  offers.slice(0, MAX_OFFERS).forEach((offer, i) => {
    try {
      modelled.push(model(capTable, offer, i, focus, currency));
    } catch (err) {
      errors.push({ index: i, name: offer.name || `Offer ${i + 1}`, error: err instanceof Error ? err.message : String(err) });
    }
  });
  if (offers.length > MAX_OFFERS) warnings.push(`Only the first ${MAX_OFFERS} offers are compared.`);
  const outcomes = modelled.map((m) => m.outcome);
  // Results index into `offers` (the outcomes): keep the outcome's own index for names.
  const firstIds = modelled.length ? [...focus.ids(modelled[0]!.outcome.result)] : [];

  // The default sale prices follow the round the sale comes after (the last later round, when they are included).
  const maxPost = Math.max(0, ...outcomes.map((o) => o.salePostMoney));
  const given = (opts.exits ?? []).filter((x) => Number.isFinite(x) && x >= 0);
  const exitValues = (given.length ? [...new Set(given)].sort((a, b) => a - b) : [0.5, 1, 2, 4, 10].map((k) => round2(k * maxPost))).slice(0, MAX_COMPARE_EXITS);
  const pickBest = (vals: number[], x: number): number | null => {
    if (!vals.length) return null;
    const top = Math.max(...vals);
    const at = vals.map((v, i) => (top - v <= tieTol(x) ? i : -1)).filter((i) => i >= 0);
    return at.length === 1 ? at[0]! : null;
  };
  const exits: OfferAtExit[] = exitValues.map((x) => {
    const focusPay = modelled.map((m) => m.focusAt(x));
    return { exitValue: x, focus: focusPay, newInvestors: modelled.map((m) => m.investorsAt(x)), best: pickBest(focusPay, x) };
  });

  // Crossovers between every pair, then the best offer range by range.
  const hi = Math.max(1, ...modelled.map((m) => m.settled));
  const crossovers: Crossover[] = [];
  const ties: number[] = [];
  let complete = true;
  for (let i = 0; i < modelled.length; i++) {
    for (let j = i + 1; j < modelled.length; j++) {
      const r = pairCrossovers(modelled[i]!.focusAt, modelled[j]!.focusAt, hi, i, j);
      crossovers.push(...r.list);
      ties.push(...r.ties);
      complete &&= r.complete;
    }
  }
  if (!complete) warnings.push('This cap table is too large to search every exit value for crossovers; the crossovers shown may be incomplete.');
  crossovers.sort((p, q) => p.exitValue - q.exitValue);
  // Between two consecutive cuts no pair changes order or starts or ends a tie, so one probe tells the best offer.
  const cuts = [...new Set([...crossovers.map((c) => c.exitValue), ...ties])].filter((x) => x > 0).sort((p, q) => p - q);
  const bestRanges: BestRange[] = [];
  if (modelled.length >= 2) {
    const froms = [0, ...cuts];
    const tos = [...cuts, Infinity];
    froms.forEach((from, k) => {
      const to = tos[k]!;
      const x = Number.isFinite(to) ? (from + to) / 2 : Math.max(2 * from, 2 * hi);
      const pays = modelled.map((m) => m.focusAt(x));
      const best = pickBest(pays, x);
      const nothing = best === null && pays.every((v) => v <= tieTol(x));
      bestRanges.push({ from, to, best, ...(nothing ? { nothing } : {}) });
    });
  }
  const merged: BestRange[] = [];
  for (const r of bestRanges) {
    const prev = merged[merged.length - 1];
    if (prev && prev.best === r.best && !!prev.nothing === !!r.nothing) prev.to = r.to;
    else merged.push({ ...r });
  }

  // What each term costs: from the first offer to each other one, one term at a time.
  const termSteps: OfferComparison['termSteps'] = [];
  if (modelled.length >= 2) {
    const base = offers[outcomes[0]!.index]!;
    for (let k = 1; k < modelled.length; k++) {
      const target = offers[outcomes[k]!.index]!;
      try {
        termSteps.push({ offer: k, steps: stepsBetween(capTable, base, target, focus, exitValues, currency) });
      } catch (err) {
        warnings.push(`What each term costs, ${target.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Counter-offers: the pre-money at which each other offer matches the best one at one sale price.
  const counters: CounterOffer[] = [];
  if (modelled.length >= 2) {
    const given = Number.isFinite(opts.matchAt) && opts.matchAt! > 0 ? opts.matchAt! : null;
    const mid = exits.length ? exits.reduce((a, e) => (Math.abs(e.exitValue - 2 * maxPost) < Math.abs(a - 2 * maxPost) ? e.exitValue : a), exits[0]!.exitValue) : 2 * maxPost;
    const at = given ?? mid;
    const pays = modelled.map((m) => m.focusAt(at));
    const best = pickBest(pays, at);
    if (best !== null && pays[best]! > tieTol(at)) {
      for (let k = 0; k < modelled.length; k++) {
        if (k === best || pays[best]! - pays[k]! <= tieTol(at)) continue;
        counters.push(counterFor(capTable, offers[outcomes[k]!.index]!, k, best, at, pays[best]!, focus, currency));
      }
    }
  }

  const comparison: OfferComparison = {
    focusLabel: focus.label,
    focusIds: firstIds,
    offers: outcomes,
    errors,
    exits,
    crossovers,
    bestRanges: merged,
    termSteps,
    counters,
    offerTerms: outcomes.map((o) => offers[o.index]!.liquidation),
    offerPayToPlay: outcomes.map((o) => offers[o.index]!.payToPlay),
    insights: [],
    warnings,
    currency,
  };
  comparison.insights = compareInsights(comparison);
  return comparison;
}

/**
 * The focus payout of each offer at each of `xs` (for a chart): `curves[k][i]` is offer k at xs[i]. Offers that
 * cannot be modelled give an empty curve. Same focus rules as `compareOffers`.
 */
export function focusCurves(table: CapTableInput, offers: TermSheetOffer[], xs: number[], opts: Pick<OfferCompareOptions, 'focus' | 'afterLaterRounds'> = {}): number[][] {
  const capTable = withLater(table, opts.afterLaterRounds);
  const currency = capTable.currency || 'USD';
  const focus = resolveFocus(capTable, opts.focus, []);
  return offers.slice(0, MAX_OFFERS).map((o, i) => {
    try {
      const m = model(capTable, o, i, focus, currency, false);
      return xs.map((x) => m.focusAt(x));
    } catch {
      return [];
    }
  });
}

/** Highest pre-money searched for a counter-offer: the schema's money bound. */
const MAX_PRE = 1e12;

/**
 * The pre-money at which `offer` (other terms unchanged) pays the focus `target` at `exitValue`. The focus payout
 * rises with the pre-money (a higher price sells the same investment for fewer shares; the preference is a multiple
 * of the money, not of the shares), so a bisection finds it: from the offer's own pre-money up, doubling until it
 * pays enough, then 200 halvings (to the last representable bit).
 */
function counterFor(capTable: CapTableInput, offer: TermSheetOffer, k: number, against: number, exitValue: number, target: number, focus: Focus, currency: string): CounterOffer {
  const pay = (pre: number): number => model(capTable, { ...offer, preMoney: pre }, k, focus, currency, false).focusAt(exitValue);
  const out: CounterOffer = { offer: k, against, exitValue, target, preMoney: null, multiple: null };
  // The multiple: lower is better for the focus holder (less is paid first). Bisection on [0, the offer's multiple].
  const now = normalizeTerms(offer.liquidation).multiple;
  if (now > 0) {
    try {
      const payAt = (m: number): number => model(capTable, { ...offer, liquidation: { ...(offer.liquidation ?? {}), multiple: m } }, k, focus, currency, false).focusAt(exitValue);
      if (payAt(0) >= target) {
        let mLo = 0;
        let mHi = now;
        for (let i = 0; i < 200 && mHi - mLo > 1e-9 * now; i++) {
          const mid = (mLo + mHi) / 2;
          if (payAt(mid) >= target) mLo = mid;
          else mHi = mid;
        }
        out.multiple = mLo;
      }
    } catch {
      out.multiple = null;
    }
  }
  let lo = num(offer.preMoney);
  let hi = lo;
  try {
    while (pay(hi) < target) {
      lo = hi;
      hi *= 2;
      if (hi > MAX_PRE) {
        // What the offer pays at any price: the preferences and the new money's share do not shrink below this.
        const others = (capTable.safes ?? []).length + (capTable.notes ?? []).length > 0 ? ", and the SAFEs' and notes' on theirs" : '';
        out.reason = `no pre-money is enough at this sale price: its ${fmtMoney(num(offer.investment) * normalizeTerms(offer.liquidation).multiple, currency)} preference${others} comes first, whatever the price`;
        return out;
      }
    }
    for (let i = 0; i < 200 && hi - lo > 1e-9 * hi; i++) {
      const mid = (lo + hi) / 2;
      if (pay(mid) < target) lo = mid;
      else hi = mid;
    }
    out.preMoney = hi;
  } catch (err) {
    out.reason = err instanceof Error ? err.message : String(err);
  }
  return out;
}

const TERM_LABELS: Record<TermKey, string> = {
  preMoney: 'Pre-money valuation',
  investment: 'Amount raised',
  pool: 'Option pool after the round',
  multiple: 'Liquidation preference',
  participation: 'Participation',
  seniority: 'Seniority',
  payToPlay: 'Pay-to-play',
};

function participationText(t: LiquidationTerms | undefined): string {
  const n = normalizeTerms(t);
  if (!n.participating) return 'non-participating';
  return Number.isFinite(n.capMultiple) ? `participating, capped at ${n.capMultiple}x` : 'participating, no cap';
}

/** From `base` to `target`, one term at a time; each step changes only the terms that differ. */
function stepsBetween(capTable: CapTableInput, base: TermSheetOffer, target: TermSheetOffer, focus: Focus, exitValues: number[], currency: string): TermStep[] {
  const bt = normalizeTerms(base.liquidation);
  const tt = normalizeTerms(target.liquidation);
  const liq = (o: TermSheetOffer) => ({ ...(o.liquidation ?? {}) });
  const changes: Array<{ key: TermKey; from: string; to: string; apply: (o: TermSheetOffer) => TermSheetOffer }> = [];
  if (num(base.preMoney) !== num(target.preMoney)) {
    changes.push({ key: 'preMoney', from: fmtMoney(num(base.preMoney), currency), to: fmtMoney(num(target.preMoney), currency), apply: (o) => ({ ...o, preMoney: target.preMoney }) });
  }
  if (num(base.investment) !== num(target.investment)) {
    changes.push({ key: 'investment', from: fmtMoney(num(base.investment), currency), to: fmtMoney(num(target.investment), currency), apply: (o) => ({ ...o, investment: target.investment }) });
  }
  if (num(base.targetPoolPct) !== num(target.targetPoolPct)) {
    changes.push({ key: 'pool', from: fmtPct(num(base.targetPoolPct)), to: fmtPct(num(target.targetPoolPct)), apply: (o) => ({ ...o, targetPoolPct: target.targetPoolPct }) });
  }
  if (bt.multiple !== tt.multiple) {
    changes.push({ key: 'multiple', from: `${bt.multiple}x`, to: `${tt.multiple}x`, apply: (o) => ({ ...o, liquidation: { ...liq(o), multiple: tt.multiple } }) });
  }
  if (bt.participating !== tt.participating || bt.capMultiple !== tt.capMultiple) {
    changes.push({
      key: 'participation',
      from: participationText(base.liquidation),
      to: participationText(target.liquidation),
      apply: (o) => ({ ...o, liquidation: { ...liq(o), participating: tt.participating, participationCap: Number.isFinite(tt.capMultiple) ? tt.capMultiple : 0 } }),
    });
  }
  if (bt.seniority !== tt.seniority) {
    changes.push({ key: 'seniority', from: String(bt.seniority), to: String(tt.seniority), apply: (o) => ({ ...o, liquidation: { ...liq(o), seniority: tt.seniority } }) });
  }
  const bp = base.payToPlay;
  const tp = target.payToPlay;
  if (JSON.stringify(bp ?? null) !== JSON.stringify(tp ?? null)) {
    changes.push({
      key: 'payToPlay',
      from: payToPlayTermsText(bp),
      to: payToPlayTermsText(tp),
      apply: (o) => {
        const next = { ...o };
        if (tp === undefined) delete next.payToPlay;
        else next.payToPlay = tp;
        return next;
      },
    });
  }
  const evalOffer = (o: TermSheetOffer) => {
    const m = model(capTable, o, 0, focus, currency, false);
    return { pct: m.outcome.focusPct, pay: exitValues.map((x) => m.focusAt(x)) };
  };
  let cur: TermSheetOffer = { ...base, liquidation: liq(base) };
  let prev = evalOffer(cur);
  const steps: TermStep[] = [];
  for (const c of changes) {
    cur = c.apply(cur);
    const next = evalOffer(cur);
    steps.push({ key: c.key, label: TERM_LABELS[c.key], from: c.from, to: c.to, focusPctDelta: next.pct - prev.pct, payoutDelta: next.pay.map((v, i) => v - prev.pay[i]!) });
    prev = next;
  }
  return steps;
}

/** "0.38x", "2x": two decimals, trailing zeros dropped, rounded down (a ceiling the founder can ask for); within the bisection's precision of a step it is that step. */
const multipleText = (m: number): string => `${Math.floor(m * 100 + 1e-5) / 100}x`;

/** The liquidation terms an outcome was built with (its offer's, kept on the cap table result's round). */
const offers0 = (cmp: OfferComparison, k: number): LiquidationTerms | undefined => cmp.offerTerms[k];

const signedMoney = (v: number, c: string): string => (v >= 0 ? `+${fmtMoney(v, c)}` : fmtMoney(v, c));

/** Plain sentences for the text summary and the view. */
function compareInsights(cmp: OfferComparison): string[] {
  const c = cmp.currency;
  const out: string[] = [];
  const names = cmp.offers.map((o) => o.name);
  const who = cmp.focusLabel === 'Founders' ? 'the founders' : cmp.focusLabel;
  // With the later rounds included, every sale is after the last of them (the same round for every offer).
  const after = cmp.offers.find((o) => o.saleAfter)?.saleAfter ?? null;
  const sale = after ? ` sale after ${after}` : ' sale';
  for (const o of cmp.offers) {
    const shuffle = o.poolTopUp > 0 ? `; the pool top-up (${fmtMoney(o.poolTopUpValue, c)} at the round price) comes out of the pre-money, so it is ${fmtMoney(o.effectivePreMoney, c)} effective` : '';
    const p2p = o.payToPlayText === 'none' ? '' : `, pay-to-play (${o.payToPlayText})`;
    out.push(
      `${o.name}: ${fmtMoney(o.investment, c)} at ${fmtMoney(o.preMoney, c)} pre-money (${fmtMoney(o.postMoney, c)} post, ${fmtSharePrice(o.pricePerShare, c)} a share), ${o.termsText}${p2p}${shuffle}. ${cmp.focusLabel} own ${fmtPct(o.focusPct)} after it${o.saleAfter ? ` and ${fmtPct(o.saleFocusPct)} after ${o.saleAfter}` : ''}.`,
    );
  }
  for (const o of cmp.offers) {
    for (const p of o.payToPlay) {
      const series = p.series ? ` (${p.series})` : '';
      if (p.action === 'converted') {
        const to = p.convertedTo === 'common' ? 'common' : `the lesser series ${p.convertedName ?? 'Shadow preferred'}`;
        out.push(`Pay-to-play: under ${o.name}, ${p.name}${series} converts to ${to}: preference ${fmtMoney(p.preferenceBefore, c)} → ${fmtMoney(p.preferenceAfter, c)}, ownership ${fmtPct(p.pctAfter)}.`);
      } else if (p.action === 'participated') {
        out.push(`Pay-to-play: under ${o.name}, ${p.name}${series} participates: keeps its ${fmtMoney(p.preferenceAfter, c)} preference and buys its pro rata share of the round, ownership ${fmtPct(p.pctAfter)}.`);
      }
    }
    // The saved later rounds' own pay-to-play (applied to every offer when the sale is after them): state it.
    for (const pr of o.laterPayToPlay) {
      const parts = pr.holders.map((h) => {
        const series = h.series ? ` (${h.series})` : '';
        const what =
          h.action === 'converted'
            ? `does not participate and converts to ${h.convertedTo === 'common' ? 'common' : `the lesser series ${h.convertedName ?? 'Shadow preferred'}`}, preference ${fmtMoney(h.preferenceBefore, c)} → ${fmtMoney(h.preferenceAfter, c)}`
            : `participates, keeping its ${fmtMoney(h.preferenceAfter, c)} preference and buying its pro rata share`;
        return `${h.name}${series} ${what}, ownership ${fmtPct(h.pctAfter)} against ${fmtPct(h.pctAfterWithout)} without`;
      });
      out.push(
        `Pay-to-play after ${pr.roundName}: under ${o.name}, ${parts.join('; ')}. Liquidation preferences ${fmtMoney(pr.totalPreference, c)} against ${fmtMoney(pr.totalPreferenceWithout, c)} without it; founders ${fmtPct(pr.founderPctAfter)} against ${fmtPct(pr.founderPctAfterWithout)}.`,
      );
    }
    // A convertible note's MFN and annual compounding (round 21): both are the note's, applied to every offer.
    for (const n of o.result.noteConversions) {
      if (n.mfnApplied && n.price !== null) {
        const from = n.mfnFrom.map((id) => o.result.noteConversions.find((x) => x.id === id)?.investor ?? id).join(', ') || 'a later note';
        out.push(`MFN: under ${o.name}, ${n.investor}'s note converts at ${fmtSharePrice(n.price, c)} a share, on the better terms of ${from}: ${fmtPct(n.pctAfter)} after the round.`);
      }
      if (n.compounding === 'annual' && n.interest > 0) out.push(`Annual compounding: under ${o.name}, ${n.investor}'s note accrues ${fmtMoney(n.interest, c)} of interest to the round's close, so ${fmtMoney(n.amount, c)} converts (${fmtPct(n.pctAfter)} after the round).`);
    }
    // A converted note's anti-dilution in the later rounds (round 20/21), when the sale is after them.
    for (const ar of o.antiDilution) {
      for (const a of ar.adjustments) {
        out.push(
          `Anti-dilution: under ${o.name}, ${ar.roundName} is priced below ${a.name}'s conversion price (${fmtSharePrice(a.conversionPriceBefore, c)} a share): ${ANTI_DILUTION_LABELS[a.type]} lowers it to ${fmtSharePrice(a.conversionPriceAfter, c)}, ${fmtPct(a.pctAfter)} of the company against ${fmtPct(a.pctAfterWithout)} without it (founders ${fmtPct(ar.founderPctAfter)} against ${fmtPct(ar.founderPctAfterWithout)}).`,
        );
      }
    }
  }
  if (cmp.offers.length >= 2) {
    const ranges = cmp.bestRanges.map((r) => {
      const span = r.from === 0 ? `up to ${fmtMoney(r.to, c)}` : Number.isFinite(r.to) ? `from ${fmtMoney(r.from, c)} to ${fmtMoney(r.to, c)}` : `above ${fmtMoney(r.from, c)}`;
      if (r.best === null) return r.nothing ? `${span} no offer pays ${who} anything (the preferences take it all)` : `${span} every offer pays ${who} the same`;
      return `${span} ${names[r.best]} pays ${who} the most`;
    });
    if (cmp.bestRanges.length === 1 && cmp.bestRanges[0]!.best !== null) {
      out.push(`At every exit value${after ? ` after ${after}` : ''} ${names[cmp.bestRanges[0]!.best]} pays ${who} at least as much as the other offers.`);
    } else if (ranges.length) {
      out.push(`In a${sale}: ${ranges.join('; ')}.`);
    }
    for (const t of cmp.termSteps) {
      const name = names[t.offer];
      const head = cmp.exits.length ? cmp.exits[Math.min(cmp.exits.length - 1, Math.floor(cmp.exits.length / 2))]! : null;
      const k = head ? cmp.exits.indexOf(head) : -1;
      const parts = t.steps.map(
        (s) => {
          // Preference terms do not move ownership: say only what they do to the payout.
          const pts = Math.abs(s.focusPctDelta) >= 0.05 ? `${s.focusPctDelta > 0 ? '+' : ''}${s.focusPctDelta.toFixed(1)} pts of ownership` : '';
          const pay = k >= 0 ? `${signedMoney(s.payoutDelta[k]!, c)} at a ${fmtMoney(head!.exitValue, c)}${sale}` : '';
          return `${s.label.toLowerCase()} ${s.from} → ${s.to}: ${[pts, pay].filter(Boolean).join(', ') || 'no change'}`;
        },
      );
      if (parts.length) out.push(`From ${names[0]} to ${name}, one term at a time (for ${who}): ${parts.join('; ')}.`);
    }
    for (const k of cmp.counters) {
      const o = cmp.offers[k.offer]!;
      out.push(
        k.preMoney === null
          ? `Counter-offer: ${o.name} cannot match ${names[k.against]} for ${who} at a ${fmtMoney(k.exitValue, c)}${sale} by valuation alone (${k.reason}).`
          : `Counter-offer: to pay ${who} as much as ${names[k.against]} at a ${fmtMoney(k.exitValue, c)}${sale} (${fmtMoney(k.target, c)}), ${o.name} would need a ${fmtMoney(k.preMoney, c)} pre-money (now ${fmtMoney(o.preMoney, c)}), its other terms unchanged.`,
      );
      const m = normalizeTerms(offers0(cmp, k.offer)).multiple;
      if (k.multiple !== null) {
        out.push(`Or, at its ${fmtMoney(o.preMoney, c)} pre-money: a liquidation preference of at most ${multipleText(k.multiple)} (now ${multipleText(m)}), its other terms unchanged.`);
      } else if (m > 0) {
        out.push(`Lowering ${o.name}'s ${multipleText(m)} preference alone cannot match ${names[k.against]} there, even to none.`);
      }
    }
  }
  return out;
}
