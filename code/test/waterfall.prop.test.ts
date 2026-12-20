import { describe, expect, it } from 'vitest';
import { computeCapTable, exitWaterfall, type CapTableInput, type CapTableResult, type Holder, type LiquidationTerms, type Safe } from '../src/captable';

/**
 * Properties of the exit waterfall on random cap tables, checked against a brute-force
 * reference written independently of `waterfall.ts`:
 * - it groups the series from the input itself, pays preferences by seniority, and finds the
 *   price per common share by bisection (the engine water-fills);
 * - it tries every combination of series converting or not and keeps the stable ones (no
 *   series gains by changing its choice alone); the engine's payouts must equal one of them.
 * Plus: payouts sum to the exit, are never negative, never fall as the exit grows, and are
 * pro rata once every series has converted. Seeded with mulberry32; no Math.random.
 */

type Rng = () => number;
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const randInt = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const uniform = (rng: Rng, lo: number, hi: number): number => lo + rng() * (hi - lo);
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

const SEED = 0x11_9a1d;
const CASES = 200;

function terms(rng: Rng): LiquidationTerms | undefined {
  if (rng() < 0.4) return undefined;
  const t: LiquidationTerms = {};
  if (rng() < 0.4) t.multiple = pick(rng, [0, 1, 1.5, 2, 3]);
  if (rng() < 0.3) {
    t.participating = true;
    if (rng() < 0.6) t.participationCap = pick(rng, [1, 2, 3, 5]);
  }
  if (rng() < 0.3) t.seniority = pick(rng, [0, 1, 2]);
  return t;
}

function makeCase(rng: Rng): CapTableInput {
  const holders: Holder[] = [];
  const founders = randInt(rng, 1, 3);
  for (let i = 0; i < founders; i++) holders.push({ id: `f${i}`, name: `Founder ${i}`, kind: 'founder', shares: randInt(rng, 1_000_000, 6_000_000) });
  const preferred = randInt(rng, 0, 2);
  for (let i = 0; i < preferred; i++) {
    const shares = randInt(rng, 200_000, 3_000_000);
    holders.push({
      id: `p${i}`,
      name: `Preferred ${i}`,
      kind: 'investor',
      shares,
      // Two holders of the same series and price decide together.
      preferred: { invested: Math.round(shares * pick(rng, [0.2, 0.5, 1, 1])), series: pick(rng, ['Seed', 'Seed', 'Pre-seed']), ...terms(rng) },
    });
  }
  const safes: Safe[] = Array.from({ length: randInt(rng, 0, 3) }, (_, i) => {
    const amount = Math.round(uniform(rng, 50_000, 1_500_000));
    const s: Safe = { id: `s${i}`, investor: `SAFE ${i}`, amount, kind: rng() < 0.75 ? 'post-money' : 'pre-money' };
    if (rng() < 0.8) s.cap = Math.round(amount / uniform(rng, 0.02, 0.15));
    if (rng() < 0.3) s.discountPct = pick(rng, [10, 20]);
    return s;
  });
  const input: CapTableInput = {
    holders,
    optionsGranted: rng() < 0.6 ? randInt(rng, 0, 1_500_000) : 0,
    optionPoolAvailable: rng() < 0.5 ? randInt(rng, 0, 1_500_000) : 0,
    safes,
    round: null,
  };
  if (rng() < 0.7) {
    input.round = {
      name: 'Series A',
      investor: 'Lead',
      preMoney: Math.round(uniform(rng, 5e6, 60e6)),
      investment: Math.round(uniform(rng, 1e6, 20e6)),
      targetPoolPct: pick(rng, [0, 0, 10, 15]),
      liquidation: terms(rng),
    };
  }
  return input;
}

// ---------------------------------------------------------------------------
// The brute-force reference
// ---------------------------------------------------------------------------

interface RefSeries {
  rows: string[];
  shares: number;
  pref: number;
  participating: boolean;
  cap: number;
  rank: number;
  /** A SAFE before any priced round: as-converted shares come from the Liquidity Capitalization. */
  liq?: { kind: 'post-money' | 'pre-money'; fraction: number };
}

const norm = (t: LiquidationTerms | undefined) => {
  const multiple = t?.multiple ?? 1;
  const participating = t?.participating === true;
  const cap = participating && (t?.participationCap ?? 0) > 0 ? Math.max(t!.participationCap!, multiple) : Infinity;
  return { multiple, participating, cap, rank: t?.seniority ?? 0 };
};

function refModel(input: CapTableInput, r: CapTableResult): { common: Map<string, number>; series: RefSeries[] } {
  const common = new Map<string, number>();
  const groups = new Map<string, RefSeries>();
  const add = (key: string, row: string, shares: number, invested: number, t: LiquidationTerms | undefined, liq?: RefSeries['liq']) => {
    const n = norm(t);
    const g = groups.get(key) ?? { rows: [], shares: 0, pref: 0, participating: n.participating, cap: 0, rank: n.rank, ...(liq ? { liq } : {}) };
    g.rows.push(row);
    g.shares += shares;
    g.pref += n.multiple * invested;
    g.cap += n.cap * invested;
    groups.set(key, g);
  };
  input.holders.forEach((h, i) => {
    const id = h.id ?? `holder-${i + 1}`;
    if (h.preferred) add(`h:${h.preferred.series ?? id}:${JSON.stringify(norm(h.preferred))}:${h.preferred.invested / h.shares}`, id, h.shares, h.preferred.invested, h.preferred);
    else common.set(id, h.shares);
  });
  if ((input.optionsGranted ?? 0) > 0) common.set('options-granted', input.optionsGranted!);
  for (const c of r.safeConversions) {
    if (r.hasRound) {
      const key = c.basis === 'round' ? 'round' : `safe:${c.price!.toPrecision(10)}`;
      add(key, c.id, c.shares, c.amount, input.round!.liquidation);
    } else {
      const s = input.safes!.find((x) => (x.id ?? '') === c.id)!;
      // On par with the preferred (YC safe 1(d)(ii)): with the most junior preferred level (review R2).
      const levels = input.holders.filter((h) => h.preferred).map((h) => norm(h.preferred).rank);
      const level = { seniority: levels.length ? Math.min(...levels) : 0 };
      add(`liq:${c.id}`, c.id, 0, c.amount, level, (s.cap ?? 0) > 0 ? { kind: s.kind ?? 'post-money', fraction: c.amount / s.cap! } : undefined);
    }
  }
  if (r.hasRound) add('round', 'new-investors', r.newInvestorShares, input.round!.investment, input.round!.liquidation);
  return { common, series: [...groups.values()] };
}

/** Payouts by row id when the series flagged in `conv` convert. */
function refPay(m: ReturnType<typeof refModel>, exit: number, conv: boolean[]): { byRow: Map<string, number>; bySeries: number[] } {
  const { common, series } = m;
  const commonShares = sum([...common.values()]);
  // As-converted shares; SAFEs before a round use the Liquidity Capitalization (YC post-money safe). A participating
  // series counts only if it can take an as-converted share: a cap at or below the preference leaves it nothing to
  // participate in, so it is paid its preference "in lieu of" an as-converted payment and left out (round 13).
  const shares = series.map((s) => (s.liq ? 0 : s.shares));
  let base = commonShares + sum(series.map((s, i) => (!s.liq && (conv[i] || (s.participating && s.cap > s.pref)) ? s.shares : 0)));
  let pre = 0;
  series.forEach((s, i) => {
    if (s.liq?.kind === 'pre-money' && conv[i]) {
      shares[i] = s.liq.fraction * base;
      pre += shares[i]!;
    }
  });
  const post = sum(series.map((s, i) => (s.liq?.kind === 'post-money' && conv[i] ? s.liq.fraction : 0)));
  series.forEach((s, i) => {
    if (s.liq?.kind === 'post-money' && conv[i]) shares[i] = (s.liq.fraction * (base + pre)) / (1 - post);
  });
  base = 0;
  const pay = series.map(() => 0);
  let left = exit;
  for (const rank of [...new Set(series.map((s) => s.rank))].sort((a, b) => b - a)) {
    const owed = sum(series.map((s, i) => (s.rank === rank && !conv[i] ? s.pref : 0)));
    if (owed <= 0) continue;
    const paid = Math.min(left, owed);
    series.forEach((s, i) => {
      if (s.rank === rank && !conv[i]) pay[i] = (s.pref / owed) * paid;
    });
    left -= paid;
  }
  // Price per as-converted share by bisection: common + converted + participating (up to their caps) = what is left.
  const takes = (p: number, i: number): number => {
    const s = series[i]!;
    if (conv[i]) return p * shares[i]!;
    if (s.participating) return Math.min(p * shares[i]!, Math.max(0, s.cap - pay[i]!));
    return 0;
  };
  const total = (p: number): number => p * commonShares + sum(series.map((_, i) => takes(p, i)));
  let price = 0;
  if (left > 0 && commonShares + sum(series.map((s, i) => (conv[i] ? shares[i]! : 0))) > 0) {
    let hi = 1;
    while (total(hi) < left) hi *= 2;
    let lo = 0;
    for (let k = 0; k < 64; k++) {
      const mid = (lo + hi) / 2;
      if (total(mid) < left) lo = mid;
      else hi = mid;
    }
    price = (lo + hi) / 2;
  }
  series.forEach((_, i) => (pay[i] = pay[i]! + takes(price, i)));
  const byRow = new Map<string, number>();
  for (const [id, n] of common) byRow.set(id, n * price);
  series.forEach((s, i) => {
    // Rows of one series share it by preference (same terms and price, so also by shares).
    const rows = s.rows;
    for (const id of rows) byRow.set(id, rows.length === 1 ? pay[i]! : NaN);
  });
  return { byRow, bySeries: pay };
}

/** Every combination of conversions where no series gains by changing its choice alone. */
function stableOutcomes(m: ReturnType<typeof refModel>, exit: number, relTol: number): number[][] {
  const n = m.series.length;
  const out: number[][] = [];
  const tol = relTol * Math.max(1, exit);
  for (let mask = 0; mask < 1 << n; mask++) {
    const conv = m.series.map((_, i) => ((mask >> i) & 1) === 1);
    const here = refPay(m, exit, conv).bySeries;
    let stable = true;
    for (let i = 0; i < n && stable; i++) {
      const flip = [...conv];
      flip[i] = !flip[i];
      if (refPay(m, exit, flip).bySeries[i]! > here[i]! + tol) stable = false;
    }
    if (stable) out.push(here);
  }
  return out;
}

describe('exit waterfall properties', () => {
  // Seconds of CPU; on a machine at load 100+ (the shared build machine) the 5 s default is too short.
  it('matches a stable outcome of the brute-force reference, sums to the exit, never negative, never falls', () => {
    const rng = mulberry32(SEED);
    const bad: string[] = [];
    let checked = 0;
    let unstable = 0;
    for (let c = 0; c < CASES; c++) {
      const input = makeCase(rng);
      let r: CapTableResult;
      try {
        r = computeCapTable(input);
      } catch {
        continue;
      }
      const m = refModel(input, r);
      if (m.series.length > 7) continue;
      checked++;
      const yc2 = !r.hasRound && (input.safes ?? []).some((s) => (s.cap ?? 0) > 0) && m.series.length >= 2;
      const prefs = sum(m.series.map((s) => s.pref));
      const big = (r.postMoney ?? 2e7) * 3;
      const exits = [0, 1, prefs * 0.5, prefs, prefs * 1.0001, ...Array.from({ length: 5 }, () => uniform(rng, 0, big))];
      const w0 = exitWaterfall(r, prefs * 1.5);
      for (const s of w0.series) if (s.breakpoint !== null) exits.push(s.breakpoint * (1 - 1e-6), s.breakpoint * (1 + 1e-6));
      exits.sort((a, b) => a - b);
      let last: Map<string, number> | null = null;
      for (const exit of exits) {
        const w = exitWaterfall(r, exit, { breakpoints: false });
        const total = sum(w.payouts.map((p) => p.payout));
        if (Math.abs(total - exit) > 1e-9 * Math.max(1, exit)) bad.push(`case ${c}, exit ${exit}: paid ${total}`);
        if (w.payouts.some((p) => !(p.payout >= -1e-9 * Math.max(1, exit)))) bad.push(`case ${c}, exit ${exit}: negative payout`);
        // The engine's split per series is one of the reference's stable outcomes.
        const engine = m.series.map((s) => sum(s.rows.map((id) => w.payouts.find((p) => p.id === id)!.payout)));
        const tol = 1e-6 * Math.max(1, exit);
        // Near a tie the two sides can round a choice differently, so: a split the engine calls
        // stable must be stable in the reference within 1e-6 of the exit; one it calls unstable
        // must have no stable outcome in the reference even with a much tighter tolerance.
        if (w.stable) {
          const outcomes = stableOutcomes(m, exit, 1e-6);
          if (!outcomes.some((o) => o.every((v, i) => Math.abs(v - engine[i]!) <= tol))) {
            bad.push(`case ${c}, exit ${exit}: engine ${engine.map((v) => v.toFixed(2)).join('/')} not among ${outcomes.map((o) => o.map((v) => v.toFixed(2)).join('/')).join(' | ')}`);
          }
        } else {
          unstable++;
          const strict = stableOutcomes(m, exit, 1e-11);
          if (strict.length > 0) bad.push(`case ${c}, exit ${exit}: engine says unstable, reference has ${strict.length} stable outcomes`);
        }
        // Never falls as the exit grows, with one exception that is the YC definition itself: before
        // a priced round, a post-money safe owns a fixed fraction of a Liquidity Capitalization that
        // counts only the securities taking the as-converted payout, so when another safe or a
        // preferred holder switches from its preference to converting, the safes already converting
        // keep their fraction of a larger pool, at common's expense (see "the Liquidity
        // Capitalization makes common step down" in waterfall.test.ts).
        const now = new Map(w.payouts.map((p) => [p.id, p.payout]));
        if (last && !yc2) {
          for (const [id, v] of now) {
            if (v < last.get(id)! - 1e-7 * Math.max(1, exit)) bad.push(`case ${c}: ${id} falls from ${last.get(id)} to ${v} at exit ${exit}`);
          }
        }
        last = now;
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(150);
    // Rare: a handful of exits out of about 2,000 (8 with this seed, 2026-12-15).
    if (process.env.WATERFALL_STATS) console.log(`checked ${checked} cases, ${unstable} unstable exits`);
    expect(unstable).toBeLessThan(40);
  });

  it('is pro rata by as-converted ownership once every series has converted', () => {
    const rng = mulberry32(SEED ^ 0xbeef);
    const bad: string[] = [];
    let checked = 0;
    for (let c = 0; c < CASES; c++) {
      const input = makeCase(rng);
      let r: CapTableResult;
      try {
        r = computeCapTable(input);
      } catch {
        continue;
      }
      const w0 = exitWaterfall(r, 1);
      const withPref = w0.series.filter((s) => s.preference > 0);
      if (withPref.some((s) => s.breakpoint === null)) continue; // uncapped participating, uncapped SAFE
      checked++;
      const exit = Math.max(1, ...withPref.map((s) => s.breakpoint!)) * uniform(rng, 1.01, 3);
      const w = exitWaterfall(r, exit, { breakpoints: false });
      for (const p of w.payouts) {
        if (Math.abs(p.payout - (p.pct / 100) * exit) > 1e-6 * exit) bad.push(`case ${c}: ${p.name} gets ${p.payout}, ${p.pct}% of ${exit}`);
      }
      if (w.series.some((s) => !s.converts && s.preference > 0)) bad.push(`case ${c}: a series still takes its preference above every breakpoint`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(100);
  });

  it('a breakpoint is where the series changes its choice', () => {
    const rng = mulberry32(SEED ^ 0x5eed);
    const bad: string[] = [];
    let checked = 0;
    for (let c = 0; c < CASES; c++) {
      let r: CapTableResult;
      try {
        r = computeCapTable(makeCase(rng));
      } catch {
        continue;
      }
      for (const s of exitWaterfall(r, 1).series) {
        if (s.breakpoint === null) continue;
        checked++;
        const below = exitWaterfall(r, s.breakpoint * (1 - 1e-6), { breakpoints: false }).series.find((x) => x.key === s.key)!;
        const above = exitWaterfall(r, s.breakpoint * (1 + 1e-6), { breakpoints: false }).series.find((x) => x.key === s.key)!;
        if (below.converts || !above.converts) bad.push(`case ${c}: ${s.names[0]} at ${s.breakpoint}: below ${below.converts}, above ${above.converts}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(200);
  });
});
