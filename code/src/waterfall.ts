/**
 * Exit waterfall: who gets what when the company is sold for a given amount.
 *
 * The rules (sources and checks in docs/ACCURACY.md):
 * 1. Preferences first, by seniority: a higher `seniority` is paid in full before a lower one;
 *    series with the same seniority share pro rata to their preference (pari passu). A series'
 *    preference is `multiple x money invested`.
 * 2. What is left goes to common stock and to every series that converted or participates, pro
 *    rata to as-converted shares. A participating series with a cap stops at its cap (preference
 *    included) and the excess goes to the others.
 * 3. Each convertible series takes the greater of the two: its preference (plus participation) or
 *    what it gets as converted to common, given what the other series do. Conversion is decided
 *    per series ("had all shares of the series been converted"), not per holder.
 *
 * Rule 3 is a fixed point, because one series converting lowers the price per common share and
 * can change another series' choice. The solve is the standard one: start with no series
 * converting; walk the series from the lowest conversion threshold (preference per share, or the
 * cap per share for capped participating) upwards and flip the first one that gains by changing its
 * choice; repeat until no series gains by changing. For pari passu non-participating series this
 * converts them in order of their threshold and never undoes a conversion (after a conversion the
 * common price stays above the threshold of everyone who converted before); the general loop also
 * handles stacked seniority and caps, and is capped at a fixed number of flips.
 *
 * SAFEs: in a priced round a SAFE converts into Safe Preferred Stock with the round's terms on
 * its own purchase amount (YC post-money safe). In a sale before any priced round (a "Liquidity
 * Event") a SAFE takes the greater of its Purchase Amount or the amount payable on its shares at
 * cap / Liquidity Capitalization, which counts only the securities taking the as-converted payout
 * and leaves out the unissued pool.
 *
 * Dissolution Event (opts.dissolution): the company shuts down and distributes what is left.
 * Before any priced round each SAFE takes its Purchase Amount (the Cash-Out Amount) and never
 * converts (YC post-money safe, section 1(c) "Dissolution Event"; user guide Q&A A.5), on par with
 * preferred stock and junior to notes as debt. Preferred stock, notes and common are split as in a
 * sale. After a priced round the SAFEs are already Safe Preferred Stock, so the split is the same.
 *
 * When the walk goes round in a circle (series whose choices depend on each other: seen only
 * with SAFEs outstanding next to preferred stock and no new priced round, because a post-money
 * safe owns a fixed fraction of whatever converts), every combination is tried for a stable one;
 * if none is stable the result says so (`stable: false`) and uses the convert-only walk.
 *
 * Option grants with a strike price (exit classes with `strike` > 0, from `OptionGrant`): an unexercised option is
 * paid its spread, `shares x (common price - strike)`, when the common price is above the strike (in the money), and
 * nothing when it is at or below (out of the money: it is left out of the common split, so the common holders are
 * not diluted by an option no one would exercise). The strike on the in-the-money options is cash to the company
 * on exercise (`ExitWaterfall.strikeCash`); payouts plus `strikeCash` sum to the exit value. Exercised options are
 * common shares (already paid for). A grant with a strike of 0 is paid as common stock, as `optionsGranted` did.
 *
 * Planning model only: ignores taxes, debt, fees and escrow.
 */
import type { CapRowKind, CapTableResult, ExitClass, Terms } from './captable';

/**
 * The terms as they pay. A participation cap counts the preference toward the total (the NVCA model charter's capped
 * alternative caps "the aggregate amount" received under the preference and participation sections together; Feld and
 * Mendelson: "a 3x cap includes the 1x preference"), so a cap at or below the preference multiple can never add
 * anything: the series takes its preference or converts, as non-participating preferred does. It also takes no
 * as-converted share, so a SAFE's Liquidity Capitalization leaves it out like any preferred paid its preference "in
 * lieu of" an as-converted payment (YC post-money safe, "Liquidity Capitalization"). The split, the conversion choice
 * and the grouping into series use these terms; the terms as written are kept for display. Before 2026-12-21
 * (round 13) such a series stayed "participating" here and was counted in the Liquidity Capitalization, which paid a
 * SAFE more than the same series written as non-participating (logs/2026-12-21-r13-waterfall.md).
 */
export function payingTerms(t: Terms): Terms {
  return t.participating && t.capMultiple <= t.multiple ? { ...t, participating: false, capMultiple: Infinity } : t;
}

/** How a holder is paid in this exit. `options`: an unexercised option grant with a strike (its spread, or nothing). */
export type ExitTake = 'common' | 'preference' | 'converted' | 'participating' | 'options';

export interface ExitPayout {
  id: string;
  name: string;
  kind: CapRowKind;
  /** As-converted ownership in percent, if every series converted (the unissued pool is excluded). */
  pct: number;
  payout: number;
  takes: ExitTake;
  /** Liquidation preference in money (0 for common). */
  preference: number;
  /** Exercise price per share of an option grant (omitted for everything else). */
  strike?: number;
  /** An option grant: the common price is above the strike, so it is paid its spread (false: out of the money, paid nothing). */
  inTheMoney?: boolean;
}

export interface ExitSeries {
  key: string;
  /** Holder names in the series. */
  names: string[];
  preference: number;
  multiple: number;
  participating: boolean;
  /** Participation cap as a multiple of the money invested; null when uncapped or not participating. */
  capMultiple: number | null;
  seniority: number;
  /** Whether this series converts to common at this exit value. */
  converts: boolean;
  payout: number;
  /**
   * The exit value above which the series converts to common (null: it never does, e.g.
   * uncapped participating or an uncapped SAFE before a round; or it was not computed).
   */
  breakpoint: number | null;
}

export interface ExitWaterfall {
  exitValue: number;
  payouts: ExitPayout[];
  series: ExitSeries[];
  /** Sum of every preference (what is paid before common gets anything). */
  totalPreference: number;
  /** Value of one share of common stock at this exit. */
  commonPricePerShare: number;
  /** Exercise price the company receives from in-the-money option grants at this exit (`shares x strike`); not part of the payouts. */
  strikeCash: number;
  /** Cash the company already received from option exercises before this exit (`CapTableResult.optionCash`, or `ExitOptions.optionCash`). In a sale it is part of `companyProceeds`; in a dissolution it is part of the company's cash being distributed (the amount left to distribute, if not spent) and is not counted again. */
  optionCash: number;
  /** The exit proceeds the company receives from options: `optionCash` already paid at exercise plus `strikeCash` withheld at this exit. In a dissolution the exercise cash already received is part of the amount left to distribute, so it is `strikeCash` only. Not part of the payouts; payouts plus `strikeCash` equal the exit value. */
  companyProceeds: number;
  /** Money nobody can claim (only when no one holds as-converted shares; should not happen). */
  unallocated: number;
  /**
   * False when no combination of choices is stable for every series at this exit: series whose
   * choices depend on each other in a circle (seen with SAFEs outstanding next to preferred stock
   * and no new priced round). The split shown is then the convert-only walk; a lawyer's may differ.
   */
  stable: boolean;
  /** True when split as a Dissolution Event (the company shuts down): SAFEs take their Purchase Amount only. */
  dissolution: boolean;
}

/** Options for `exitWaterfall` and `exitPayouts`. */
export interface ExitOptions {
  breakpoints?: boolean;
  /**
   * true = a Dissolution Event (the company shuts down and distributes what is left): a SAFE before a
   * priced round takes its Purchase Amount and never converts (YC post-money safe, section 1(c)).
   */
  dissolution?: boolean;
  /**
   * Cash the company has already received from option exercises before this exit (for a cap table after later
   * rounds, where the exercise happened in an earlier round: `RoundPath.optionCash`). Default: `result.optionCash`.
   */
  optionCash?: number;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** Most series a breakpoint is computed for (largest preferences first); each costs a search. */
const MAX_BREAKPOINTS = 12;
/** Most convertible series for which every combination is tried when the walk does not settle. */
const MAX_SEARCH = 12;
const popcount = (m: number): number => {
  let c = 0;
  for (let x = m; x; x &= x - 1) c++;
  return c;
};
/** Fixed iterations of the breakpoint bisection: 2^-60 of the bracket. */
const BISECT_STEPS = 60;
/**
 * Work allowed for all breakpoints of one waterfall, in series evaluated (one split of the exit
 * costs one per series). Each breakpoint is a bisection of full solves, so a cap table with
 * hundreds of separate preferred holders took minutes (review 2026-12-15, R1). Past the budget the
 * remaining breakpoints are left out (null), as for series beyond the first 12. Counted work, not
 * time, so the result does not depend on the machine's load.
 */
const BREAKPOINT_WORK = 3_000_000;

interface Unit {
  key: string;
  members: number[];
  shares: number;
  preference: number;
  /** Most the series can take in total; Infinity when uncapped or non-participating. */
  capTotal: number;
  participating: boolean;
  seniority: number;
  liquidity?: { kind: 'post-money' | 'pre-money'; fraction: number };
  /** Can changing its choice ever pay more? (Uncapped participating never converts.) */
  canConvert: boolean;
  threshold: number;
}

interface Evaluation {
  pay: number[];
  shares: number[];
  price: number;
  unallocated: number;
  /** Per option grant (strike > 0): in the money at this exit. */
  inMoney: boolean[];
  /** Exercise price paid to the company by the in-the-money option grants at this exit. */
  strikeCash: number;
}

class Model {
  readonly units: Unit[];
  /** Common stock with no strike (strike-0 options included). */
  readonly commonShares: number;
  /** Option grants with a strike (class index, shares, strike), in class order. */
  readonly options: Array<{ index: number; shares: number; strike: number }>;
  readonly optionShares: number;
  readonly totalPreference: number;
  private readonly order: number[];
  /** Series evaluated so far (see BREAKPOINT_WORK). */
  work = 0;

  constructor(
    readonly classes: ExitClass[],
    readonly dissolution = false,
  ) {
    const byKey = new Map<string, Unit>();
    const units: Unit[] = [];
    const options: Array<{ index: number; shares: number; strike: number }> = [];
    let commonShares = 0;
    classes.forEach((c, i) => {
      if (c.series === null) {
        if (c.strike !== undefined && c.strike > 0) options.push({ index: i, shares: c.shares, strike: c.strike });
        else commonShares += c.shares;
        return;
      }
      const terms = payingTerms(c.terms);
      let u = byKey.get(c.series);
      if (!u) {
        u = {
          key: c.series,
          members: [],
          shares: 0,
          preference: 0,
          capTotal: 0,
          participating: terms.participating,
          seniority: terms.seniority,
          canConvert: false,
          threshold: 0,
        };
        if (c.liquidity) u.liquidity = { ...c.liquidity };
        byKey.set(c.series, u);
        units.push(u);
      }
      u.members.push(i);
      u.shares += c.shares;
      u.preference += terms.multiple * c.invested;
      u.capTotal += Number.isFinite(terms.capMultiple) ? terms.capMultiple * c.invested : Infinity;
    });
    for (const u of units) {
      if (!u.participating) u.capTotal = Infinity;
      const convertible = u.shares > 0 || (u.liquidity?.fraction ?? 0) > 0;
      // In a Dissolution Event a SAFE takes its Purchase Amount only and never converts (YC safe 1(c)).
      u.canConvert = convertible && !(this.dissolution && u.liquidity) && (!u.participating || Number.isFinite(u.capTotal));
      // Ordering only: a liquidity SAFE's shares scale with the same capitalization, so its
      // preference per "fraction" (the cap) orders it among other SAFEs.
      const perShare = u.liquidity ? u.preference / u.liquidity.fraction : u.shares > 0 ? (u.participating ? u.capTotal : u.preference) / u.shares : Infinity;
      u.threshold = perShare;
    }
    this.units = units;
    this.commonShares = commonShares;
    this.options = options;
    this.optionShares = sum(options.map((o) => o.shares));
    this.totalPreference = sum(units.map((u) => u.preference));
    this.order = units
      .map((_, i) => i)
      .filter((i) => units[i]!.canConvert)
      .sort((a, b) => units[a]!.threshold - units[b]!.threshold || a - b);
  }

  /** As-converted shares of each unit when the units in `conv` convert. */
  private sharesFor(conv: boolean[]): number[] {
    const shares = this.units.map((u) => (u.liquidity ? 0 : u.shares));
    if (!this.units.some((u) => u.liquidity)) return shares;
    // Liquidity Capitalization: everything taking the as-converted payout, without the unissued pool. Granted
    // options (in the money or not) are counted, as the safe's "all options ... outstanding" does.
    let base = this.commonShares + this.optionShares;
    this.units.forEach((u, i) => {
      if (!u.liquidity && (conv[i] || u.participating)) base += u.shares;
    });
    let pre = 0;
    let postFraction = 0;
    this.units.forEach((u, i) => {
      if (!u.liquidity || !conv[i]) return;
      if (u.liquidity.kind === 'pre-money') {
        // Not checked against the original pre-money safe text: cap over the capitalization without any SAFE.
        shares[i] = u.liquidity.fraction * base;
        pre += shares[i]!;
      } else {
        postFraction += u.liquidity.fraction;
      }
    });
    const liquidityCap = (base + pre) / Math.max(1e-9, 1 - postFraction);
    this.units.forEach((u, i) => {
      if (u.liquidity?.kind === 'post-money' && conv[i]) shares[i] = u.liquidity.fraction * liquidityCap;
    });
    return shares;
  }

  /**
   * The common price when `left` is split between `unitShares` (converted and participating series), the pure
   * common stock and the option grants: `left = p x (unitShares + common + in-the-money option shares)`, an option
   * being in the money when its strike is below p. Payouts: common and series at p a share, each in-the-money
   * option its spread `shares x (p - strike)`; the strike itself is cash to the company (`strikeCash`), so payouts
   * plus `strikeCash` equal `left`. The options are taken in strike order, each only while the price after
   * including it is still above its strike: an option that would not gain by exercising (its strike at or above
   * the price once its shares count) is out of the money, and so is every dearer one. With no pure common or
   * units, the cheapest option sets the price (`left / shares`).
   */
  private splitCommon(left: number, unitShares: number): { p: number; inMoney: boolean[]; strikeCash: number } {
    const options = this.options;
    const inMoney = options.map(() => false);
    const base = unitShares + this.commonShares;
    if (!(left > 0)) return { p: 0, inMoney, strikeCash: 0 };
    if (options.length === 0) return { p: base > 0 ? left / base : 0, inMoney, strikeCash: 0 };
    const order = options.map((_, i) => i).sort((a, b) => options[a]!.strike - options[b]!.strike || a - b);
    let S = base;
    let NK = 0;
    let p = S > 0 ? left / S : 0;
    let k = 0;
    if (S <= 0) {
      const first = order[0]!;
      const o = options[first]!;
      const p1 = left / o.shares;
      if (!(o.strike < p1)) return { p: 0, inMoney, strikeCash: 0 };
      inMoney[first] = true;
      S += o.shares;
      NK += o.shares * o.strike;
      p = p1;
      k = 1;
    }
    for (; k < order.length; k++) {
      const i = order[k]!;
      const o = options[i]!;
      if (!(o.strike < p)) break;
      const S2 = S + o.shares;
      const p2 = left / S2;
      if (!(o.strike < p2)) break;
      inMoney[i] = true;
      S = S2;
      NK += o.shares * o.strike;
      p = p2;
    }
    return { p, inMoney, strikeCash: NK };
  }

  /** Splits `exit` with the units in `conv` converted to common. */
  evaluate(exit: number, conv: boolean[]): Evaluation {
    const units = this.units;
    this.work += units.length + 1;
    const shares = this.sharesFor(conv);
    const pay = units.map(() => 0);
    const prefPaid = units.map(() => 0);
    let left = exit;
    // 1. Preferences, highest seniority first; equal seniority pro rata to the preference.
    const ranks = [...new Set(units.map((u) => u.seniority))].sort((a, b) => b - a);
    for (const rank of ranks) {
      const claim = units.map((u, i) => (u.seniority === rank && !conv[i] ? u.preference : 0));
      const total = sum(claim);
      if (total <= 0) continue;
      const ratio = Math.min(1, left / total);
      claim.forEach((c, i) => {
        if (c > 0) {
          prefPaid[i] = c * ratio;
          pay[i] = prefPaid[i]!;
        }
      });
      left = Math.max(0, left - Math.min(left, total));
    }
    // 2. The rest, pro rata to as-converted shares, with participation caps (water-filling). Option grants with a
    // strike take their spread (common price less strike) when in the money and nothing when out of the money.
    const active: Array<{ unit: number; shares: number; room: number }> = [];
    units.forEach((u, i) => {
      if (conv[i]) active.push({ unit: i, shares: shares[i]!, room: Infinity });
      else if (u.participating) active.push({ unit: i, shares: shares[i]!, room: Math.max(0, u.capTotal - prefPaid[i]!) });
    });
    let price = 0;
    let inMoney = this.options.map(() => false);
    let strikeCash = 0;
    for (;;) {
      const unitShares = sum(active.map((a) => a.shares));
      const total = unitShares + this.commonShares + this.optionShares;
      if (!(total > 0) || left <= 0) break;
      const split = this.splitCommon(left, unitShares);
      const p = split.p;
      const capped = active.filter((a) => a.room < p * a.shares);
      if (capped.length === 0) {
        for (const a of active) pay[a.unit] = pay[a.unit]! + p * a.shares;
        price = p;
        inMoney = split.inMoney;
        strikeCash = split.strikeCash;
        // With no common stock or units and only out-of-the-money options, no one can claim the money left.
        if (p === 0 && active.length === 0 && this.commonShares === 0) break;
        left = 0;
        break;
      }
      for (const a of capped) {
        pay[a.unit] = pay[a.unit]! + a.room;
        left -= a.room;
        active.splice(active.indexOf(a), 1);
      }
    }
    return { pay, shares, price, unallocated: Math.max(0, left), inMoney, strikeCash };
  }

  /** The first unit, in threshold order, that gains by flipping its choice (and the split if it does), or null. */
  private firstGainer(exit: number, conv: boolean[], ev: Evaluation, onlyConvert: boolean): { at: number; ev: Evaluation } | null {
    const tol = 1e-9 * Math.max(1, exit);
    for (const i of this.order) {
      if (onlyConvert && conv[i]) continue;
      conv[i] = !conv[i];
      const alt = this.evaluate(exit, conv);
      conv[i] = !conv[i];
      if (alt.pay[i]! > ev.pay[i]! + tol) return { at: i, ev: alt };
    }
    return null;
  }

  /**
   * Which units convert at `exit` (rule 3 in the header). `stable` is false when no choice is
   * stable for every series (see the header's last paragraph); the answer is then the
   * convert-only walk: each series that gains by converting converts, in threshold order, and
   * none goes back.
   */
  decide(exit: number): { conv: boolean[]; ev: Evaluation; stable: boolean } {
    const conv = this.units.map(() => false);
    let ev = this.evaluate(exit, conv);
    // Warm start: one pass in threshold order, converting each series that gains given the ones
    // before it. For pari passu non-participating series this is exactly where the walk below
    // ends; elsewhere the walk goes on from here. Without it the walk re-checked every converted
    // series before each flip: cubic in the number of series (300 series took seconds; review R1).
    const tol = 1e-9 * Math.max(1, exit);
    for (const i of this.order) {
      conv[i] = true;
      const alt = this.evaluate(exit, conv);
      if (alt.pay[i]! > ev.pay[i]! + tol) ev = alt;
      else conv[i] = false;
    }
    const seen = new Set<string>();
    const maxFlips = 4 * this.order.length + 8;
    for (let flips = 0; flips < maxFlips; flips++) {
      const state = conv.map((c) => (c ? '1' : '0')).join('');
      if (seen.has(state)) break;
      seen.add(state);
      const g = this.firstGainer(exit, conv, ev, false);
      if (!g) return { conv, ev, stable: true };
      conv[g.at] = !conv[g.at];
      ev = g.ev;
    }
    // The walk went round in a circle. Look for a stable choice among all of them (few series).
    if (this.order.length <= MAX_SEARCH) {
      const n = this.order.length;
      const masks = Array.from({ length: 1 << n }, (_, m) => m).sort((a, b) => popcount(a) - popcount(b) || a - b);
      for (const mask of masks) {
        const trial = this.units.map(() => false);
        this.order.forEach((u, k) => (trial[u] = ((mask >> k) & 1) === 1));
        const tev = this.evaluate(exit, trial);
        if (!this.firstGainer(exit, trial, tev, false)) return { conv: trial, ev: tev, stable: true };
      }
    }
    const walk = this.units.map(() => false);
    let wev = this.evaluate(exit, walk);
    for (let g = this.firstGainer(exit, walk, wev, true); g; g = this.firstGainer(exit, walk, wev, true)) {
      walk[g.at] = true;
      wev = g.ev;
    }
    return { conv: walk, ev: wev, stable: false };
  }

  /** The lowest exit value at which unit `i` converts, by bisection (null if it never does). */
  breakpoint(i: number, budget = Infinity): number | null {
    if (!this.units[i]!.canConvert) return null;
    let hi = Math.max(1, this.totalPreference, this.units[i]!.capTotal === Infinity ? 0 : this.units[i]!.capTotal);
    let found = false;
    for (let k = 0; k < 80; k++) {
      if (this.work > budget) return null;
      if (this.decide(hi).conv[i]) {
        found = true;
        break;
      }
      hi *= 2;
    }
    if (!found) return null;
    let lo = 0;
    for (let k = 0; k < BISECT_STEPS && hi - lo > 1e-9 * hi; k++) {
      if (this.work > budget) return null;
      const mid = (lo + hi) / 2;
      if (this.decide(mid).conv[i]) hi = mid;
      else lo = mid;
    }
    return hi;
  }
}

/**
 * The full waterfall at `exitValue`. `breakpoints: false` skips the conversion breakpoints
 * (a bisection per series), for callers that only need the payouts.
 */
export function exitWaterfall(result: CapTableResult, exitValue: number, opts: ExitOptions = {}): ExitWaterfall {
  // NaN or Infinity (an emptied or overflowing input) pays nothing rather than NaN everywhere.
  const exit = Math.max(0, num(exitValue));
  const optionCash = Math.max(0, num(opts.optionCash ?? result.optionCash));
  const classes = result.exit;
  const dissolution = opts.dissolution === true;
  const model = new Model(classes, dissolution);
  const { conv, ev, stable } = model.decide(exit);
  const unitOf = new Map<number, number>();
  model.units.forEach((u, ui) => u.members.forEach((m) => unitOf.set(m, ui)));
  const optionOf = new Map<number, number>();
  model.options.forEach((o, oi) => optionOf.set(o.index, oi));

  // As-converted ownership if every series converted: the "share" column, as before.
  const allShares = model.evaluate(0, model.units.map(() => true)).shares;
  const fdShares = classes.map((c, i) => {
    const ui = unitOf.get(i);
    if (ui === undefined) return c.shares;
    const u = model.units[ui]!;
    return u.liquidity ? allShares[ui]! : c.shares;
  });
  const fdTotal = sum(fdShares);

  const payouts: ExitPayout[] = classes.map((c, i) => {
    const ui = unitOf.get(i);
    const preference = c.terms.multiple * c.invested;
    if (ui === undefined) {
      const oi = optionOf.get(i);
      if (oi !== undefined) {
        // An unexercised option grant with a strike: its spread when in the money, nothing when out of the money.
        const strike = c.strike!;
        const itm = ev.inMoney[oi]!;
        return {
          id: c.id,
          name: c.name,
          kind: c.kind,
          pct: pct(c.shares, fdTotal),
          payout: itm ? c.shares * (ev.price - strike) : 0,
          takes: 'options' as const,
          preference: 0,
          strike,
          inTheMoney: itm,
        };
      }
      return { id: c.id, name: c.name, kind: c.kind, pct: pct(c.shares, fdTotal), payout: c.shares * ev.price, takes: 'common' as const, preference: 0 };
    }
    const u = model.units[ui]!;
    // Members of a series have the same terms and price, so shares and preference split it alike.
    const weight = u.shares > 0 ? c.shares / u.shares : u.preference > 0 ? preference / u.preference : 1 / u.members.length;
    const takes: ExitTake = conv[ui] ? 'converted' : u.participating ? 'participating' : 'preference';
    return { id: c.id, name: c.name, kind: c.kind, pct: pct(fdShares[i]!, fdTotal), payout: ev.pay[ui]! * weight, takes, preference };
  });

  const ranked = model.units
    .map((u, i) => ({ u, i }))
    .filter(({ u }) => u.canConvert)
    .sort((a, b) => b.u.preference - a.u.preference)
    .slice(0, MAX_BREAKPOINTS)
    .map(({ i }) => i);
  // Largest preferences first, so a spent budget leaves out the smallest series.
  const breakpoints = new Map<number, number | null>();
  const budget = model.work + BREAKPOINT_WORK;
  if (opts.breakpoints !== false) for (const i of ranked) breakpoints.set(i, model.breakpoint(i, budget));
  const series: ExitSeries[] = model.units.map((u, i) => ({
    key: u.key,
    names: u.members.map((m) => classes[m]!.name),
    preference: u.preference,
    multiple: classes[u.members[0]!]!.terms.multiple,
    // As written (a cap at or below the preference still reads "participating capped at"); the split uses payingTerms.
    participating: classes[u.members[0]!]!.terms.participating,
    capMultiple: Number.isFinite(classes[u.members[0]!]!.terms.capMultiple) ? classes[u.members[0]!]!.terms.capMultiple : null,
    seniority: u.seniority,
    converts: conv[i]!,
    payout: ev.pay[i]!,
    breakpoint: breakpoints.get(i) ?? null,
  }));

  return {
    exitValue: exit,
    payouts,
    series,
    totalPreference: model.totalPreference,
    commonPricePerShare: ev.price,
    strikeCash: ev.strikeCash,
    optionCash,
    // A sale: the exercise cash already paid plus the strike withheld at this exit. A dissolution: the company is
    // distributing its cash, so the exercise cash already received is part of the amount left to distribute (if
    // not spent) and is not counted again; only the strike withheld at this exit is new (QA round 29).
    companyProceeds: ev.strikeCash + (dissolution ? 0 : optionCash),
    unallocated: ev.unallocated,
    stable,
    dissolution,
  };
}

const pct = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/**
 * Every payable row's payout as a function of the exit value, in the order of `result.exit`: the same split as
 * `exitWaterfall(...).payouts` (with `opts.dissolution` for a Dissolution Event), with the series grouped once, for
 * callers that evaluate many exit values (the term-sheet comparison scans and bisects the payout curves).
 */
export function exitPayoutFn(result: CapTableResult, opts: { dissolution?: boolean } = {}): (exitValue: number) => number[] {
  const classes = result.exit;
  const model = new Model(classes, opts.dissolution === true);
  const unitOf = new Map<number, number>();
  model.units.forEach((u, ui) => u.members.forEach((m) => unitOf.set(m, ui)));
  const optionOf = new Map<number, number>();
  model.options.forEach((o, oi) => optionOf.set(o.index, oi));
  const weights = classes.map((c, i) => {
    const ui = unitOf.get(i);
    if (ui === undefined) return 0;
    const u = model.units[ui]!;
    const preference = c.terms.multiple * c.invested;
    return u.shares > 0 ? c.shares / u.shares : u.preference > 0 ? preference / u.preference : 1 / u.members.length;
  });
  return (exitValue: number) => {
    const { ev } = model.decide(Math.max(0, num(exitValue)));
    return classes.map((c, i) => {
      const ui = unitOf.get(i);
      if (ui !== undefined) return ev.pay[ui]! * weights[i]!;
      // An option grant with a strike is paid its spread only when the split put it in the money (the same rule
      // as exitWaterfall: a grant too large to exercise pays nothing, even where the price without it is above
      // its strike); common stock and a strike-0 grant get the common price.
      const oi = optionOf.get(i);
      return oi === undefined ? c.shares * ev.price : ev.inMoney[oi]! ? c.shares * Math.max(0, ev.price - c.strike!) : 0;
    });
  };
}

/** Each holder's payout at `exitValue` (the waterfall without the breakpoints). */
export function exitPayouts(result: CapTableResult, exitValue: number, opts: { dissolution?: boolean } = {}): ExitPayout[] {
  return exitWaterfall(result, exitValue, { breakpoints: false, ...opts }).payouts;
}

/** Most exit prices `exitScenarios` (and the exit_scenarios tool) compares at once. */
export const MAX_EXIT_PRICES = 20;

/** One holder's proceeds at one exit price, in an exit scenario. */
export interface ExitScenarioHolder {
  /** The holder's name (an option grant is "Name (options)", as in the exit waterfall). */
  holder: string;
  /** What the holder receives at this exit price. */
  proceeds: number;
  kind: CapRowKind;
  /**
   * Money the holder put in: preferred stock, a SAFE, a convertible note (its principal: interest is a return on
   * it) or a round investment; for an in-the-money option grant, the exercise cost (shares x strike). Omitted for
   * common stock and out-of-the-money options, where nothing is invested.
   */
  invested?: number;
  /** Proceeds / invested (the multiple of invested capital), when invested > 0. Omitted otherwise. */
  multiple?: number;
}

/** One exit price: the total paid to holders and each holder's proceeds. */
export interface ExitScenario {
  exitPrice: number;
  /** Total paid to holders: the exit price less the strike cash withheld from the in-the-money option grants. */
  total: number;
  /** One entry per holder (classes with the same name, e.g. two grants to one person, are added up). */
  holders: ExitScenarioHolder[];
  /** Exercise price the company receives from in-the-money option grants at this exit; total + strikeCash = exitPrice. */
  strikeCash: number;
  /** False when no conversion choice is stable at this exit (see `ExitWaterfall.stable`). */
  stable: boolean;
}

/**
 * Proceeds per holder across several exit prices, each split by the same liquidation waterfall as
 * `exitPayouts` (no breakpoints). Validates the prices: 1 to `MAX_EXIT_PRICES` positive finite numbers.
 */
export function exitScenarios(result: CapTableResult, exitPrices: readonly number[], opts: { dissolution?: boolean } = {}): ExitScenario[] {
  if (!Array.isArray(exitPrices) || exitPrices.length === 0) {
    throw new Error('Pass at least one exit price (1 to 20 positive numbers).');
  }
  if (exitPrices.length > MAX_EXIT_PRICES) {
    throw new Error(`At most ${MAX_EXIT_PRICES} exit prices can be compared at once (got ${exitPrices.length}).`);
  }
  exitPrices.forEach((price, i) => {
    if (typeof price !== 'number' || !Number.isFinite(price) || !(price > 0)) {
      throw new Error(`exitPrices[${i}] must be a positive number (more than 0 and finite); got ${String(price)}.`);
    }
  });
  const classes = result.exit;
  const notePrincipal = new Map(result.noteConversions.map((n) => [n.id, n.principal]));
  return exitPrices.map((exitPrice) => {
    const w = exitWaterfall(result, exitPrice, { breakpoints: false, ...(opts.dissolution ? { dissolution: true } : {}) });
    const byHolder = new Map<string, { holder: string; proceeds: number; kind: CapRowKind; invested: number; best: number }>();
    w.payouts.forEach((p, i) => {
      const c = classes[i]!;
      const invested =
        c.kind === 'note'
          ? (notePrincipal.get(c.id) ?? c.invested)
          : c.strike !== undefined && c.strike > 0
            ? p.inTheMoney
              ? c.shares * c.strike
              : 0
            : c.invested;
      let g = byHolder.get(p.name);
      if (!g) {
        g = { holder: p.name, proceeds: 0, kind: p.kind, invested: 0, best: -1 };
        byHolder.set(p.name, g);
      }
      g.proceeds += p.payout;
      g.invested += invested;
      if (p.payout > g.best) {
        g.best = p.payout;
        g.kind = p.kind;
      }
    });
    const holders: ExitScenarioHolder[] = [...byHolder.values()].map(({ best: _best, ...h }) => {
      const { invested, ...rest } = h;
      return invested > 0 ? { ...rest, invested, multiple: h.proceeds / invested } : rest;
    });
    return {
      exitPrice,
      total: sum(holders.map((h) => h.proceeds)),
      holders,
      strikeCash: w.strikeCash,
      stable: w.stable,
    };
  });
}

/** Label of the common-stock total in `investorReturns` (founders, common holders, options and zero-invested rows). */
export const COMMON_LABEL = 'Founders and common';

/** One investor's return across the exit prices: money in, proceeds and multiple at each price, and the best and worst. */
export interface InvestorReturn {
  /** The holder's name (as in the exit scenarios: a preferred holder, SAFE, note, round investor or pro-rata buyer). */
  holder: string;
  /** The holder's class: investor (preferred), safe, note, new-investor (the round) or pro-rata. */
  kind: CapRowKind;
  /** Money the holder put in: preferred stock, a SAFE's Purchase Amount, a note's principal or round money. */
  invested: number;
  /** Proceeds at each exit price, in the order of `exitPrices`. */
  proceeds: number[];
  /** Proceeds / invested at each exit price, rounded to 2 decimals (e.g. 0.67, 1, 2.47). */
  multiples: number[];
  /** Highest multiple across the range, rounded like `multiples`, and the exit price where it occurs (the first on a tie). */
  bestMultiple: number;
  bestAt: number;
  /** Lowest multiple across the range, rounded like `multiples`, and the exit price where it occurs (the first on a tie). */
  worstMultiple: number;
  worstAt: number;
}

/** The common-stock total: everyone without money invested in the cap table, summed at each exit price. */
export interface CommonReturn {
  label: string;
  /** Holders summed in the total: common stock (founders, advisors, employees), option grants, and investor rows with 0 invested. */
  holders: string[];
  /** Total proceeds of those holders at each exit price, in the order of `exitPrices`. */
  proceeds: number[];
}

/** What investors make at several exit prices (see `investorReturns`). */
export interface InvestorReturns {
  exitPrices: number[];
  investors: InvestorReturn[];
  common: CommonReturn;
}

/** A multiple rounded to 2 decimals: 0.6667 -> 0.67, 1.945 -> 1.95. */
const roundMultiple = (m: number): number => Math.round(m * 100) / 100;

/**
 * What each investor makes at several exit prices: money invested, proceeds and the multiple of invested capital at
 * each price, and the best and worst multiple across the range. Reuses `exitScenarios` (the exit waterfall; no math
 * of its own): an investor is any holder who put money in — preferred stock, a SAFE, a convertible note (its
 * principal, not its interest), a priced round or a pro-rata purchase. Common stock, founders, advisors, employees,
 * option grants (their strike is an exercise cost, not an investment) and investor rows with 0 invested are summed
 * in `common` ("Founders and common"), which has no invested amount and no multiple. Validates the prices like
 * `exitScenarios` (1 to `MAX_EXIT_PRICES` positive finite numbers).
 */
export function investorReturns(result: CapTableResult, exitPrices: readonly number[], opts: { dissolution?: boolean } = {}): InvestorReturns {
  const scenarios = exitScenarios(result, exitPrices, opts);
  const prices = scenarios.map((s) => s.exitPrice);
  // Classify each holder name once across all prices: a holder can be an investor at one price and look like common
  // at another only when a name mixes classes (e.g. an option grant out of the money), so any price with a
  // non-option class and invested > 0 makes the whole name an investor.
  const names: string[] = [];
  const investorKind = new Map<string, CapRowKind>();
  const investorInvested = new Map<string, number>();
  for (const s of scenarios) {
    for (const h of s.holders) {
      if (!names.includes(h.holder)) names.push(h.holder);
      if (h.kind !== 'options' && (h.invested ?? 0) > 0 && !investorKind.has(h.holder)) {
        investorKind.set(h.holder, h.kind);
        investorInvested.set(h.holder, h.invested!);
      }
    }
  }
  const investors: InvestorReturn[] = [];
  const commonHolders: string[] = [];
  for (const name of names) {
    if (!investorKind.has(name)) {
      commonHolders.push(name);
      continue;
    }
    const invested = investorInvested.get(name)!;
    const proceeds = scenarios.map((s) => s.holders.find((h) => h.holder === name)?.proceeds ?? 0);
    const exact = proceeds.map((p) => p / invested);
    const multiples = exact.map(roundMultiple);
    let best = 0;
    let worst = 0;
    exact.forEach((m, i) => {
      if (m > exact[best]!) best = i;
      if (m < exact[worst]!) worst = i;
    });
    investors.push({
      holder: name,
      kind: investorKind.get(name)!,
      invested,
      proceeds,
      multiples,
      bestMultiple: multiples[best]!,
      bestAt: prices[best]!,
      worstMultiple: multiples[worst]!,
      worstAt: prices[worst]!,
    });
  }
  const commonProceeds = scenarios.map((s) => s.holders.filter((h) => !investorKind.has(h.holder)).reduce((a, h) => a + h.proceeds, 0));
  return {
    exitPrices: prices,
    investors,
    common: { label: COMMON_LABEL, holders: commonHolders, proceeds: commonProceeds },
  };
}
