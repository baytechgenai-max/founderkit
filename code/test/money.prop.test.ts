import { describe, expect, it } from 'vitest';
import { computeCapTable, type CapTableInput } from '../src/captable';
import { parseHoldersCsv } from '../src/csv';
import { currencySymbol, fmtMoney, fmtMultiple, fmtNum, fmtPct, fmtRatio } from '../src/format';
import { computeMetrics, fmtMetric, type MetricsInput } from '../src/metrics';
import { pipelineStats, STAGES, type Investor } from '../src/pipeline';
import { requiredRaise, simulateRunway, type RunwayInput, type RunwayResult } from '../src/runway';

/**
 * Money-math properties the other suites do not reach:
 * - formatting: no NaN/Infinity/"-0" leaks, compact money parses back within its rounding,
 *   stays monotone and sign-symmetric;
 * - CSV share counts: every honest way of writing a number reads back exactly, and
 *   ambiguous text ("1,5", "0x10") is refused rather than guessed;
 * - runway: an independent closed-form end-cash reference, monotonicity in cash, opex and
 *   raise timing, and exact invariance under power-of-two money scaling;
 * - cap table: a closed-form priced round with a pool top-up, scale invariance in shares and
 *   in money, monotonicity in pre-money, investment and added SAFEs;
 * - metrics: every derived metric against its stated formula, and scale invariance;
 * - pipeline: committed <= weighted <= total, remaining, and scale invariance.
 *
 * Power-of-two scale factors make float multiplication exact, so "invariant" means equal,
 * not merely close. Seeded with mulberry32; no Math.random, fixed case counts.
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
const rel = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(1e-300, Math.abs(a), Math.abs(b));
/** Log-uniform magnitude, so every unit band (K, M, B, T) gets cases. */
const logUniform = (rng: Rng, lo: number, hi: number): number => Math.exp(uniform(rng, Math.log(lo), Math.log(hi)));

// ---------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------

const MULT: Record<string, number> = { '': 1, K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/** Reads a fmtMoney string back into a number ("-$1.25M" -> -1_250_000). */
function parseMoney(s: string, currency: string): number {
  const sym = currencySymbol(currency);
  const negative = s.startsWith('-');
  const body = negative ? s.slice(1) : s;
  if (!body.startsWith(sym)) throw new Error(`"${s}" does not start with "${sym}"`);
  const m = /^([0-9][0-9,]*(?:\.[0-9]+)?)([KMBT]?)$/.exec(body.slice(sym.length));
  if (!m) throw new Error(`"${s}" is not compact money`);
  const v = Number(m[1]!.replace(/,/g, '')) * MULT[m[2]!]!;
  return negative ? -v : v;
}

/** A negative sign in front of a value that reads as zero: "-0", "-0%", "-$0", "-0.00x". */
const NEGATIVE_ZERO = /(^|[^0-9.])-[^0-9]*0(?:\.0+)?(?![0-9.])/;
const BAD_TOKEN = /NaN|Infinity|undefined|e[+-]\d/;

describe('formatting', () => {
  const rng = mulberry32(0xf0_4d47);
  const values: number[] = [0, -0, 0.4, -0.4, 0.5, -0.5, 9_999.4, 9_999.5, 9_999.6, -9_999.6, 10_000, 99_950, 99_995, 999_499, 999_500, 999_950, 1e6, 9.995e8, 999_999_999, 1e12, 9.9999e14];
  for (let i = 0; i < 1500; i++) {
    const v = logUniform(rng, 1e-3, 9e14);
    values.push(rng() < 0.3 ? -v : v);
  }

  it('fmtMoney never leaks NaN, Infinity, exponents or a negative zero, and keeps units below 1000', () => {
    const bad: string[] = [];
    for (const v of values) {
      for (const c of ['USD', 'EUR', 'INR', 'CHF']) {
        const s = fmtMoney(v, c);
        if (BAD_TOKEN.test(s) || NEGATIVE_ZERO.test(s)) bad.push(`${v} ${c} -> ${s}`);
        if (/\b1000[KMB]$/.test(s)) bad.push(`${v} ${c} -> ${s} (unit not promoted)`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('fmtMoney reads back within its stated rounding: exact under 10K, 0.5% above', () => {
    const bad: string[] = [];
    for (const v of values) {
      const back = parseMoney(fmtMoney(v, 'EUR'), 'EUR');
      const a = Math.abs(v);
      const ok = a < 1e4 ? Math.abs(back - v) <= 0.5 + 1e-9 : rel(back, v) <= 0.005 + 1e-12;
      if (!ok) bad.push(`${v} -> ${fmtMoney(v, 'EUR')} -> ${back}`);
    }
    expect(bad).toEqual([]);
  });

  it('fmtMoney is monotone, sign-symmetric and spells one value one way', () => {
    const sorted = values.filter((v) => v >= 0).sort((a, b) => a - b);
    const bad: string[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const lo = parseMoney(fmtMoney(sorted[i - 1]!), 'USD');
      const hi = parseMoney(fmtMoney(sorted[i]!), 'USD');
      if (hi < lo) bad.push(`${sorted[i - 1]} -> ${fmtMoney(sorted[i - 1]!)} but ${sorted[i]} -> ${fmtMoney(sorted[i]!)}`);
    }
    // One value, one spelling: whatever rounds to 10,000 reads "$10K", as 10,000 does.
    for (const v of [9_999.5, 9_999.6, 9_999.99]) {
      if (fmtMoney(v) !== fmtMoney(10_000)) bad.push(`${v} -> ${fmtMoney(v)}, but 10000 -> ${fmtMoney(10_000)}`);
      if (fmtMoney(-v) !== fmtMoney(-10_000)) bad.push(`${-v} -> ${fmtMoney(-v)}`);
    }
    for (const v of sorted) {
      const pos = fmtMoney(v);
      const neg = fmtMoney(-v);
      if (neg !== (pos === '$0' ? '$0' : `-${pos}`)) bad.push(`${v}: "${pos}" vs "${neg}"`);
    }
    expect(bad).toEqual([]);
  });

  it('fmtPct, fmtNum and fmtMetric never print a negative zero, and read back within rounding', () => {
    const bad: string[] = [];
    const small = [-1e-12, -0.0001, -0.04, -0.049, -0.05, -0.4, -0.5, -0.004, -0.0049, 0, -0];
    const pcts = [...small, ...values.map((v) => v / 1e6)];
    for (const v of pcts) {
      const s = fmtPct(v);
      if (BAD_TOKEN.test(s) || NEGATIVE_ZERO.test(s)) bad.push(`fmtPct(${v}) -> ${s}`);
      // Past the 1,000 ceiling it reads "over 1,000%" / "below -1,000%"; below it, it reads back.
      if (Math.abs(v) > 1000) {
        if (s !== (v > 0 ? 'over 1,000%' : 'below -1,000%')) bad.push(`fmtPct(${v}) -> ${s}`);
      } else if (Math.abs(Number(s.slice(0, -1)) - v) > 0.05 + 1e-9) bad.push(`fmtPct(${v}) -> ${s} reads back wrong`);
      const n = fmtNum(v);
      if (BAD_TOKEN.test(n) || NEGATIVE_ZERO.test(n)) bad.push(`fmtNum(${v}) -> ${n}`);
      if (Math.abs(Number(n.replace(/,/g, '')) - v) > 0.5 + 1e-9) bad.push(`fmtNum(${v}) -> ${n} reads back wrong`);
      for (const unit of ['months', 'x', 'pct', 'money'] as const) {
        const m = fmtMetric({ value: v, unit });
        if (BAD_TOKEN.test(m) || NEGATIVE_ZERO.test(m)) bad.push(`fmtMetric(${v}, ${unit}) -> ${m}`);
      }
    }
    // Real negatives keep their sign.
    expect(fmtPct(-0.06)).toBe('-0.1%');
    expect(fmtNum(-0.6)).toBe('-1');
    expect(fmtMetric({ value: -0.006, unit: 'x' })).toBe('-0.01x');
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// CSV share counts
// ---------------------------------------------------------------------------------------

const sharesOf = (cell: string): number | null => {
  const out = parseHoldersCsv(`Name,Shares\nAda,"${cell.replace(/"/g, '""')}"\n`);
  return out.holders.length === 1 ? out.holders[0]!.shares : null;
};

function indianGrouping(n: number): string {
  const s = String(n);
  if (s.length <= 3) return s;
  const head = s.slice(0, -3);
  return `${head.replace(/\B(?=(\d{2})+$)/g, ',')},${s.slice(-3)}`;
}

describe('CSV share counts', () => {
  it('reads every honest spelling of a whole number back exactly', () => {
    const rng = mulberry32(0xc5_0001);
    const bad: string[] = [];
    for (let i = 0; i < 400; i++) {
      const n = Math.round(logUniform(rng, 1, 5e10));
      const spellings = [
        String(n),
        n.toLocaleString('en-US'),
        `$${n.toLocaleString('en-US')}`,
        `€${n}`,
        `£ ${n.toLocaleString('en-US')}`,
        `₹${indianGrouping(n)}`,
        n.toLocaleString('en-US').replace(/,/g, ' '),
        n.toLocaleString('en-US').replace(/,/g, ' '),
        `${n}.00`,
        ` ${n.toLocaleString('en-US')} `,
        `+${n}`,
      ];
      for (const s of spellings) {
        const got = sharesOf(s);
        if (got !== n) bad.push(`"${s}" -> ${got}, expected ${n}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('refuses ambiguous or malformed numbers instead of guessing', () => {
    // "1,5" is a European decimal or a typo, never fifteen; "0x10" is not sixteen shares;
    // "12 34" is not a thousands grouping; "1.234,5" would read as 1.2345 and round to 1.
    const refused = ['1,5', '1,50', '1,5000', '12 34', '1 0000', '0x10', '0b11', '0o7', '1.234,5', '1$00', '12,3,456', ',100', '100,', '1,,000', '- 100', '(100)', '-100', 'Infinity', '1e400'];
    const bad = refused.map((s) => [s, sharesOf(s)] as const).filter(([, got]) => got !== null);
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// Runway
// ---------------------------------------------------------------------------------------

function randomPlan(rng: Rng): RunwayInput {
  const scale = pick(rng, [1e3, 1e4, 1e5]);
  const horizon = randInt(rng, 6, 60);
  const event = () => ({ month: randInt(rng, 1, horizon + 3), amount: Math.round(uniform(rng, 0.5, 30) * scale) });
  return {
    cash: Math.round(uniform(rng, 0, 400) * scale),
    monthlyRevenue: rng() < 0.75 ? Math.round(uniform(rng, 0, 20) * scale) : 0,
    revenueGrowthPct: rng() < 0.8 ? Math.round(uniform(rng, -10, 25) * 10) / 10 : 0,
    grossMarginPct: randInt(rng, 20, 100),
    monthlyPayroll: Math.round(uniform(rng, 0, 30) * scale),
    monthlyOpex: Math.round(uniform(rng, 0, 15) * scale),
    opexGrowthPct: rng() < 0.5 ? Math.round(uniform(rng, -5, 8) * 10) / 10 : 0,
    hires: Array.from({ length: randInt(rng, 0, 4) }, () => ({ month: randInt(rng, 1, horizon + 3), monthlyCost: Math.round(uniform(rng, 1, 15) * scale) })),
    raises: Array.from({ length: randInt(rng, 0, 2) }, event),
    oneOffs: Array.from({ length: randInt(rng, 0, 3) }, event),
    horizonMonths: horizon,
  };
}

/** Sum of x * (1 + g)^k for k = 0 .. n-1, in closed form. */
const geometric = (x: number, g: number, n: number): number => (g === 0 ? x * n : (x * (Math.pow(1 + g, n) - 1)) / g);

/** Cash at the horizon from the plan alone, without stepping month by month. */
function closedFormEndCash(p: RunwayInput): number {
  const H = p.horizonMonths!;
  const inHorizon = (m: number) => m >= 1 && m <= H;
  const revenue = geometric(p.monthlyRevenue ?? 0, (p.revenueGrowthPct ?? 0) / 100, H) * ((p.grossMarginPct ?? 100) / 100);
  const opex = geometric(p.monthlyOpex ?? 0, (p.opexGrowthPct ?? 0) / 100, H);
  const payroll = (p.monthlyPayroll ?? 0) * H + (p.hires ?? []).filter((h) => inHorizon(h.month)).reduce((s, h) => s + h.monthlyCost * (H - h.month + 1), 0);
  const raised = (p.raises ?? []).filter((e) => inHorizon(e.month)).reduce((s, e) => s + e.amount, 0);
  const oneOffs = (p.oneOffs ?? []).filter((e) => inHorizon(e.month)).reduce((s, e) => s + e.amount, 0);
  return p.cash + raised - oneOffs - payroll - opex + revenue;
}

/** Runway as a comparable number: never running out is longer than any finite runway. */
const runwayLength = (r: RunwayResult): number => r.runwayMonths ?? Infinity;

describe('runway', () => {
  const plans = (seed: number, n: number): RunwayInput[] => {
    const rng = mulberry32(seed);
    return Array.from({ length: n }, () => randomPlan(rng));
  };

  it('ends with the cash a closed-form sum of the plan predicts', () => {
    const bad: string[] = [];
    for (const [i, p] of plans(0x70_0001, 300).entries()) {
      const r = simulateRunway(p);
      const expected = closedFormEndCash(p);
      // Month-by-month float accumulation vs. a closed form: a cent per month plus 1e-9 relative.
      const tol = 0.01 + p.horizonMonths! * 1e-6 + 1e-9 * Math.abs(expected);
      if (Math.abs(r.endCash - expected) > tol) bad.push(`plan ${i}: endCash ${r.endCash} vs ${expected}`);
      const flows = r.months.reduce((s, m) => s + m.raised - m.netBurn, 0);
      if (Math.abs(p.cash + flows - r.endCash) > 0.01 * r.months.length + 0.01) bad.push(`plan ${i}: months do not add up to endCash`);
    }
    expect(bad).toEqual([]);
  });

  it('never gets a shorter runway from more cash, less opex or an earlier raise', () => {
    const rng = mulberry32(0x70_0002);
    const bad: string[] = [];
    for (const [i, p] of plans(0x70_0003, 300).entries()) {
      const base = simulateRunway(p);
      const extra = Math.round(uniform(rng, 1, 200_000));
      const richer = simulateRunway({ ...p, cash: p.cash + extra });
      if (runwayLength(richer) < runwayLength(base)) bad.push(`plan ${i}: +${extra} cash shortened runway`);
      for (let m = 0; m < base.months.length; m++) {
        if (Math.abs(richer.months[m]!.cashEnd - base.months[m]!.cashEnd - extra) > 0.011) {
          bad.push(`plan ${i}: month ${m + 1} cash did not move by exactly +${extra}`);
          break;
        }
      }
      const leaner = simulateRunway({ ...p, monthlyOpex: (p.monthlyOpex ?? 0) * 0.5 });
      if (runwayLength(leaner) < runwayLength(base)) bad.push(`plan ${i}: halving opex shortened runway`);
      if ((p.raises ?? []).length > 0) {
        const earlier = simulateRunway({ ...p, raises: p.raises!.map((e) => ({ ...e, month: Math.max(1, e.month - randInt(rng, 1, 6)) })) });
        if (runwayLength(earlier) < runwayLength(base)) bad.push(`plan ${i}: an earlier raise shortened runway`);
      }
      const costlier = simulateRunway({ ...p, monthlyPayroll: (p.monthlyPayroll ?? 0) + extra / 10 });
      if (runwayLength(costlier) > runwayLength(base)) bad.push(`plan ${i}: more payroll lengthened runway`);
    }
    expect(bad).toEqual([]);
  });

  it('gives the same runway, status and breakeven when every amount is scaled by a power of two', () => {
    const bad: string[] = [];
    for (const [i, p] of plans(0x70_0004, 200).entries()) {
      const k = 2 ** (1 + (i % 7));
      const scaled: RunwayInput = {
        ...p,
        cash: p.cash * k,
        monthlyRevenue: (p.monthlyRevenue ?? 0) * k,
        monthlyPayroll: (p.monthlyPayroll ?? 0) * k,
        monthlyOpex: (p.monthlyOpex ?? 0) * k,
        hires: p.hires!.map((h) => ({ ...h, monthlyCost: h.monthlyCost * k })),
        raises: p.raises!.map((e) => ({ ...e, amount: e.amount * k })),
        oneOffs: p.oneOffs!.map((e) => ({ ...e, amount: e.amount * k })),
      };
      const a = simulateRunway(p);
      const b = simulateRunway(scaled);
      for (const key of ['status', 'runwayMonths', 'cashOutMonth', 'breakevenMonth', 'minCashMonth'] as const) {
        if (a[key] !== b[key]) bad.push(`plan ${i} x${k}: ${key} ${a[key]} vs ${b[key]}`);
      }
      if (rel(a.endCash * k, b.endCash) > 1e-9 && Math.abs(a.endCash * k - b.endCash) > k) bad.push(`plan ${i} x${k}: endCash ${a.endCash} vs ${b.endCash}`);
    }
    expect(bad).toEqual([]);
  });

  it('says a plan funded with requiredRaise() no longer runs out, and one dollar less does', () => {
    // Growth rates give fractional cents. The raise was computed from the cent-rounded low
    // point, while the cash-out test used the raw balance, so a low point of -100.004 asked
    // for 100 and the plan still said "cash runs out" (about 0.4% of plans with growth).
    const rng = mulberry32(0x70_0007);
    const bad: string[] = [];
    let positive = 0;
    for (let i = 0; i < 3000; i++) {
      const p: RunwayInput = {
        cash: randInt(rng, 0, 500_000),
        monthlyRevenue: randInt(rng, 0, 20_000),
        revenueGrowthPct: randInt(rng, 0, 150) / 10,
        grossMarginPct: randInt(rng, 40, 95),
        monthlyPayroll: randInt(rng, 0, 60_000),
        monthlyOpex: randInt(rng, 0, 20_000),
        opexGrowthPct: randInt(rng, 0, 50) / 10,
      };
      const months = randInt(rng, 1, 36);
      const need = requiredRaise(p, months);
      if (!Number.isInteger(need) || need < 0) bad.push(`case ${i}: ${need}`);
      const funded = simulateRunway({ ...p, cash: p.cash + need, horizonMonths: months });
      if (funded.status === 'default-dead') bad.push(`case ${i}: +${need} still runs out in M${funded.cashOutMonth} ${JSON.stringify(p)} over ${months}`);
      if (need > 0) {
        positive++;
        const short = simulateRunway({ ...p, cash: p.cash + need - 1, horizonMonths: months });
        if (short.status !== 'default-dead') bad.push(`case ${i}: ${need - 1} is enough, so ${need} is not the smallest`);
      }
    }
    expect(positive).toBeGreaterThan(1000);
    expect(bad).toEqual([]);
  });

  // Round 2: requiredRaise against itself, on plans with hires, raises and one-off costs.
  it('never asks for less to last longer, and every dollar already in the bank lowers the ask by a dollar', () => {
    const rng = mulberry32(0x70_0008);
    const bad: string[] = [];
    let positive = 0;
    for (const [i, p] of plans(0x70_0009, 250).entries()) {
      let previous = 0;
      for (let months = 1; months <= 48; months++) {
        const need = requiredRaise(p, months);
        if (need < previous) bad.push(`plan ${i}: ${need} for ${months} months but ${previous} for ${months - 1}`);
        previous = need;
      }
      const months = randInt(rng, 6, 36);
      const need = requiredRaise(p, months);
      if (need > 0) positive++;
      const extra = randInt(rng, 1, 2 * need + 10);
      const richer = requiredRaise({ ...p, cash: p.cash + extra }, months);
      // One dollar of slack: the ask is rounded up to a whole dollar from a low point in cents.
      if (Math.abs(richer - Math.max(0, need - extra)) > 1) bad.push(`plan ${i}: +${extra} cash moved the ask from ${need} to ${richer}`);
    }
    expect(positive).toBeGreaterThan(50);
    expect(bad).toEqual([]);
  });

  it('does not care how rows are listed or split: reordered, or one row split into two halves', () => {
    const bad: string[] = [];
    const halve = <T extends { amount: number }>(e: T): T[] => [{ ...e, amount: e.amount / 2 }, { ...e, amount: e.amount / 2 }];
    for (const [i, p] of plans(0x70_0006, 200).entries()) {
      const reversed = simulateRunway({ ...p, hires: [...p.hires!].reverse(), raises: [...p.raises!].reverse(), oneOffs: [...p.oneOffs!].reverse() });
      const split = simulateRunway({
        ...p,
        hires: p.hires!.flatMap((h) => [{ ...h, monthlyCost: h.monthlyCost / 2 }, { ...h, monthlyCost: h.monthlyCost / 2 }]),
        raises: p.raises!.flatMap(halve),
        oneOffs: p.oneOffs!.flatMap(halve),
      });
      const base = simulateRunway(p);
      for (const [name, other] of [['reversed', reversed], ['split', split]] as const) {
        if (other.status !== base.status || other.cashOutMonth !== base.cashOutMonth || other.breakevenMonth !== base.breakevenMonth) {
          bad.push(`plan ${i} ${name}: ${base.status}/${base.cashOutMonth} vs ${other.status}/${other.cashOutMonth}`);
        }
        if (Math.abs((other.runwayMonths ?? -1) - (base.runwayMonths ?? -1)) > 0.011) bad.push(`plan ${i} ${name}: runway ${base.runwayMonths} vs ${other.runwayMonths}`);
        if (Math.abs(other.endCash - base.endCash) > 0.02) bad.push(`plan ${i} ${name}: endCash ${base.endCash} vs ${other.endCash}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// Cap table
// ---------------------------------------------------------------------------------------

function randomCapTable(rng: Rng, withRound: boolean, withSafes: boolean): CapTableInput {
  const founders = randInt(rng, 1, 3);
  const holders = Array.from({ length: founders + randInt(rng, 0, 4) }, (_, i) => ({
    id: `h${i}`,
    name: `H${i}`,
    kind: i < founders ? ('founder' as const) : pick(rng, ['employee', 'investor', 'advisor'] as const),
    shares: randInt(rng, 50_000, 5_000_000),
  }));
  const preMoney = randInt(rng, 20, 400) * 100_000;
  const safes = withSafes
    ? Array.from({ length: randInt(rng, 1, 4) }, (_, i) => {
        const amount = Math.round(preMoney * uniform(rng, 0.005, 0.05));
        return {
          id: `s${i}`,
          investor: `S${i}`,
          amount,
          kind: rng() < 0.5 ? ('pre-money' as const) : ('post-money' as const),
          cap: rng() < 0.8 ? Math.round(amount / uniform(rng, 0.02, 0.1)) : 0,
          discountPct: rng() < 0.5 ? pick(rng, [10, 15, 20, 25]) : 0,
        };
      })
    : [];
  return {
    holders,
    optionsGranted: rng() < 0.5 ? randInt(rng, 0, 600_000) : 0,
    optionPoolAvailable: rng() < 0.6 ? randInt(rng, 0, 1_200_000) : 0,
    safes,
    round: withRound
      ? { name: 'Seed', preMoney, investment: Math.round(preMoney * uniform(rng, 0.1, 0.4)), targetPoolPct: rng() < 0.6 ? pick(rng, [5, 10, 12.5, 15, 20]) : 0 }
      : null,
  };
}

const founderPct = (input: CapTableInput): number => computeCapTable(input).founderPctAfter;

describe('cap table', () => {
  it('matches a closed form for a priced round with a pool top-up and no SAFEs', () => {
    const rng = mulberry32(0xca_0001);
    const bad: string[] = [];
    let toppedUp = 0;
    for (let i = 0; i < 300; i++) {
      const input = randomCapTable(rng, true, false);
      const r = computeCapTable(input);
      const round = input.round!;
      const f = round.investment / (round.preMoney + round.investment);
      const t = (round.targetPoolPct ?? 0) / 100;
      const issued = input.holders.reduce((s, h) => s + h.shares, 0) + (input.optionsGranted ?? 0);
      const available = input.optionPoolAvailable ?? 0;
      // Either the existing pool already meets the target, or it is topped up to exactly t.
      const noTopUpTotal = (issued + available) / (1 - f);
      const total = t * noTopUpTotal > available ? issued / (1 - f - t) : noTopUpTotal;
      if (t * noTopUpTotal > available) toppedUp++;
      if (rel(r.totalAfter, total) > 1e-9) bad.push(`case ${i}: totalAfter ${r.totalAfter} vs ${total}`);
      if (rel(r.pricePerShare!, round.preMoney / (total * (1 - f))) > 1e-9) bad.push(`case ${i}: price ${r.pricePerShare}`);
      const founders = input.holders.filter((h) => h.kind === 'founder').reduce((s, h) => s + h.shares, 0);
      if (Math.abs(r.founderPctAfter - (100 * founders) / total) > 1e-9) bad.push(`case ${i}: founders ${r.founderPctAfter}`);
      const investorRow = r.rows.find((row) => row.kind === 'new-investor')!;
      if (Math.abs(investorRow.pctAfter - 100 * f) > 1e-9) bad.push(`case ${i}: new investor ${investorRow.pctAfter}% vs ${100 * f}%`);
    }
    expect(toppedUp).toBeGreaterThan(50);
    expect(bad).toEqual([]);
  });

  it('keeps every percentage when share counts are scaled, and every share count when money is scaled', () => {
    const rng = mulberry32(0xca_0002);
    const bad: string[] = [];
    for (let i = 0; i < 200; i++) {
      const input = randomCapTable(rng, rng() < 0.8, rng() < 0.8);
      const k = 2 ** randInt(rng, 1, 10);
      const base = computeCapTable(input);
      const moreShares = computeCapTable({
        ...input,
        holders: input.holders.map((h) => ({ ...h, shares: h.shares * k })),
        optionsGranted: (input.optionsGranted ?? 0) * k,
        optionPoolAvailable: (input.optionPoolAvailable ?? 0) * k,
      });
      const moreMoney = computeCapTable({
        ...input,
        safes: input.safes!.map((s) => ({ ...s, amount: s.amount * k, cap: (s.cap ?? 0) * k })),
        round: input.round ? { ...input.round, preMoney: input.round.preMoney * k, investment: input.round.investment * k } : null,
      });
      base.rows.forEach((row, j) => {
        const s = moreShares.rows[j]!;
        const m = moreMoney.rows[j]!;
        if (Math.abs(s.pctAfter - row.pctAfter) > 1e-9) bad.push(`case ${i} x${k} shares: ${row.id} ${row.pctAfter}% vs ${s.pctAfter}%`);
        if (rel(s.sharesAfter, row.sharesAfter * k) > 1e-9) bad.push(`case ${i} x${k} shares: ${row.id} shares`);
        if (rel(m.sharesAfter, row.sharesAfter) > 1e-9) bad.push(`case ${i} x${k} money: ${row.id} ${row.sharesAfter} vs ${m.sharesAfter} shares`);
        if (row.value !== null && rel(m.value!, row.value * k) > 1e-9) bad.push(`case ${i} x${k} money: ${row.id} value`);
      });
      if (base.pricePerShare !== null && rel(moreMoney.pricePerShare!, base.pricePerShare * k) > 1e-9) bad.push(`case ${i}: price did not scale`);
      if (base.safeConversions.some((c, j) => c.basis !== moreMoney.safeConversions[j]!.basis)) bad.push(`case ${i}: a SAFE changed basis under scaling`);
    }
    expect(bad).toEqual([]);
  });

  it('never gives founders more for a bigger round or a new SAFE, nor less for a higher pre-money', () => {
    const rng = mulberry32(0xca_0003);
    const bad: string[] = [];
    const tol = 1e-9;
    for (let i = 0; i < 250; i++) {
      const input = randomCapTable(rng, true, rng() < 0.7);
      let base: number;
      try {
        base = founderPct(input);
      } catch {
        continue; // terms the engine refuses are covered by the other suites
      }
      const round = input.round!;
      const tryPct = (variant: CapTableInput): number | null => {
        try {
          return founderPct(variant);
        } catch {
          return null;
        }
      };
      const bigger = tryPct({ ...input, round: { ...round, investment: round.investment * uniform(rng, 1.01, 1.5) } });
      if (bigger !== null && bigger > base + tol) bad.push(`case ${i}: bigger round raised founders ${base} -> ${bigger}`);
      const richer = tryPct({ ...input, round: { ...round, preMoney: round.preMoney * uniform(rng, 1.01, 2) } });
      if (richer !== null && richer < base - tol) bad.push(`case ${i}: higher pre-money lowered founders ${base} -> ${richer}`);
      const extra = { id: 'extra', investor: 'Extra', amount: Math.round(round.preMoney * 0.02), kind: pick(rng, ['pre-money', 'post-money'] as const), cap: round.preMoney, discountPct: 0 };
      const moreSafes = tryPct({ ...input, safes: [...(input.safes ?? []), extra] });
      if (moreSafes !== null && moreSafes > base + tol) bad.push(`case ${i}: an extra SAFE raised founders ${base} -> ${moreSafes}`);
      const biggerPool = tryPct({ ...input, round: { ...round, targetPoolPct: Math.min(30, (round.targetPoolPct ?? 0) + uniform(rng, 1, 10)) } });
      if (biggerPool !== null && biggerPool > base + tol) bad.push(`case ${i}: a bigger pool target raised founders ${base} -> ${biggerPool}`);
      const moreOptions = tryPct({ ...input, optionsGranted: (input.optionsGranted ?? 0) + randInt(rng, 1, 500_000) });
      if (moreOptions !== null && moreOptions > base + tol) bad.push(`case ${i}: more granted options raised founders ${base} -> ${moreOptions}`);
    }
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------------------

function randomMetrics(rng: Rng): MetricsInput {
  const mrr = Math.round(logUniform(rng, 100, 5e6));
  const z = (p: number, x: () => number): number => (rng() < p ? 0 : x());
  return {
    mrr,
    newMrr: z(0.1, () => Math.round(mrr * uniform(rng, 0, 0.3))),
    expansionMrr: z(0.3, () => Math.round(mrr * uniform(rng, 0, 0.1))),
    churnedMrr: z(0.2, () => Math.round(mrr * uniform(rng, 0, 0.1))),
    contractionMrr: z(0.4, () => Math.round(mrr * uniform(rng, 0, 0.05))),
    customers: z(0.1, () => randInt(rng, 1, 5000)),
    newCustomers: z(0.15, () => randInt(rng, 1, 300)),
    salesMarketingSpend: z(0.15, () => Math.round(mrr * uniform(rng, 0.05, 2))),
    grossMarginPct: randInt(rng, 0, 100),
    netBurn: Math.round(mrr * uniform(rng, -1, 3)),
  };
}

describe('metrics', () => {
  it('computes every derived metric by its stated formula', () => {
    const rng = mulberry32(0x3e_0001);
    const bad: string[] = [];
    for (let i = 0; i < 500; i++) {
      const p = randomMetrics(rng);
      const r = computeMetrics(p);
      const v = (key: string): number | null => r.metrics.find((m) => m.key === key)!.value;
      const gm = p.grossMarginPct! / 100;
      const lost = p.churnedMrr! + p.contractionMrr!;
      const netNew = p.newMrr! + p.expansionMrr! - lost;
      const start = Math.max(0, p.mrr - netNew);
      const check = (key: string, expected: number | null): void => {
        const got = v(key);
        if (expected === null ? got !== null : got === null || rel(got, expected) > 1e-12) bad.push(`case ${i}: ${key} ${got} vs ${expected}`);
      };
      const arpa = p.customers! > 0 ? p.mrr / p.customers! : null;
      const cac = p.newCustomers! > 0 && p.salesMarketingSpend! > 0 ? p.salesMarketingSpend! / p.newCustomers! : null;
      const churn = start > 0 ? lost / start : null;
      const ltv = arpa !== null && churn !== null && churn > 0 ? (arpa * gm) / churn : null;
      check('arpa', arpa);
      check('cac', cac);
      check('revenueChurn', churn === null ? null : churn * 100);
      check('ltv', ltv);
      check('ltvCac', ltv !== null && cac !== null ? ltv / cac : null);
      check('payback', cac !== null && arpa !== null && arpa * gm > 0 ? cac / (arpa * gm) : null);
      check('quickRatio', lost > 0 ? (p.newMrr! + p.expansionMrr!) / lost : null);
      check('growth', start > 0 ? (netNew / start) * 100 : null);
      check('nrr', start > 0 ? Math.pow(Math.max(0, 1 + (p.expansionMrr! - lost) / start), 12) * 100 : null);
      check('magicNumber', p.salesMarketingSpend! > 0 ? (netNew * 12) / p.salesMarketingSpend! : null);
      check('burnMultiple', p.netBurn! > 0 && netNew > 0 ? p.netBurn! / (netNew * 12) : null);
    }
    expect(bad).toEqual([]);
  });

  it('keeps every ratio and grade when all money is scaled by a power of two', () => {
    const rng = mulberry32(0x3e_0002);
    const bad: string[] = [];
    for (let i = 0; i < 300; i++) {
      const p = randomMetrics(rng);
      const k = 2 ** randInt(rng, 1, 12);
      const money = ['mrr', 'newMrr', 'expansionMrr', 'churnedMrr', 'contractionMrr', 'salesMarketingSpend', 'netBurn'] as const;
      const scaled: MetricsInput = { ...p };
      for (const key of money) (scaled as unknown as Record<string, number>)[key] = (p[key] ?? 0) * k;
      const a = computeMetrics(p);
      const b = computeMetrics(scaled);
      a.metrics.forEach((m, j) => {
        const n = b.metrics[j]!;
        if (m.grade !== n.grade) bad.push(`case ${i} x${k}: ${m.key} grade ${m.grade} vs ${n.grade}`);
        if (m.value === null || n.value === null) {
          if (m.value !== n.value) bad.push(`case ${i} x${k}: ${m.key} null-ness changed`);
          return;
        }
        const expected = m.unit === 'money' ? m.value * k : m.value;
        if (rel(n.value, expected) > 1e-12) bad.push(`case ${i} x${k}: ${m.key} ${m.value} vs ${n.value}`);
      });
      if (a.insights.join('|') !== b.insights.join('|')) bad.push(`case ${i} x${k}: insights changed`);
    }
    expect(bad).toEqual([]);
  });

  // key_decisions/2026-12-12-optimize-calls.md, call 1: a blank input is not 0.
  const OPTIONAL = ['newMrr', 'expansionMrr', 'churnedMrr', 'contractionMrr', 'customers', 'newCustomers', 'salesMarketingSpend', 'grossMarginPct', 'netBurn'] as const;

  it('a metric with no data has no value and no grade, and names only inputs that are blank', () => {
    const rng = mulberry32(0x3e_0003);
    const bad: string[] = [];
    for (let i = 0; i < 600; i++) {
      const full = randomMetrics(rng);
      const partial: MetricsInput = { mrr: full.mrr };
      for (const k of OPTIONAL) if (rng() < 0.6) (partial as unknown as Record<string, number>)[k] = full[k]!;
      for (const m of computeMetrics(partial).metrics) {
        if (!m.needs) continue;
        if (m.value !== null || m.grade !== 'na') bad.push(`case ${i}: ${m.key} graded ${m.grade} without ${m.needs}`);
      }
      // With every input entered, nothing is missing.
      if (computeMetrics(full).metrics.some((m) => m.needs)) bad.push(`case ${i}: full input reported missing data`);
    }
    expect(bad).toEqual([]);
  });

  it('a metric that does not ask for an input does not depend on it (the needs lists are complete)', () => {
    const rng = mulberry32(0x3e_0004);
    const bad: string[] = [];
    for (let i = 0; i < 600; i++) {
      const full = randomMetrics(rng);
      const partial: MetricsInput = { mrr: full.mrr };
      for (const k of OPTIONAL) if (rng() < 0.6) (partial as unknown as Record<string, number>)[k] = full[k]!;
      const a = computeMetrics(partial);
      // Fill the blanks two different ways: a metric without `needs` must not move. Expansion,
      // contraction and gross margin are filled with what a blank means (0, 0, 80).
      const fills: MetricsInput[] = [0, 1].map(() => {
        const f: MetricsInput = { ...partial };
        for (const k of OPTIONAL) {
          if (f[k] !== undefined) continue;
          (f as unknown as Record<string, number>)[k] =
            k === 'grossMarginPct' ? 80 : k === 'expansionMrr' || k === 'contractionMrr' ? 0 : k === 'netBurn' ? Math.round(full.mrr * uniform(rng, -1, 3)) : Math.round(full.mrr * uniform(rng, 0, 0.5)) + randInt(rng, 0, 3);
        }
        return f;
      });
      for (const f of fills) {
        const b = computeMetrics(f);
        a.metrics.forEach((m, j) => {
          if (m.needs) return;
          const n = b.metrics[j]!;
          if (m.value !== n.value || m.grade !== n.grade) bad.push(`case ${i}: ${m.key} ${m.value}/${m.grade} became ${n.value}/${n.grade} when blanks were filled`);
        });
      }
    }
    expect(bad).toEqual([]);
  });
});

// Round 3: cents do not add up exactly in binary.
describe('metrics on amounts in cents', () => {
  it('a first-month company (all MRR moved in this month) has no start MRR, so no growth, churn or NRR', () => {
    const rng = mulberry32(0xfeed3);
    const bad: string[] = [];
    const cents = (hi: number): number => randInt(rng, 0, hi * 100) / 100;
    for (let i = 0; i < 4000; i++) {
      const input: MetricsInput = { mrr: 0, newMrr: cents(50_000), expansionMrr: cents(30_000), churnedMrr: cents(1_000), contractionMrr: rng() < 0.5 ? 0 : cents(500) };
      // The company's MRR is exactly this month's movement, written in cents as a founder would.
      input.mrr = Math.round((input.newMrr! + input.expansionMrr! - input.churnedMrr! - input.contractionMrr!) * 100) / 100;
      if (input.mrr <= 0) continue;
      const r = computeMetrics(input);
      if (r.startMrr !== 0) bad.push(`case ${i}: start MRR ${r.startMrr} for ${JSON.stringify(input)}`);
      for (const key of ['growth', 'revenueChurn', 'nrr'] as const) {
        const m = r.metrics.find((x) => x.key === key)!;
        if (m.value !== null) bad.push(`case ${i}: ${key} ${fmtMetric(m)} for ${JSON.stringify(input)}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('flat MRR in cents (new + expansion = churn + contraction) has a net new MRR of 0, so no burn multiple value', () => {
    const rng = mulberry32(0xf1a7);
    const bad: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const newMrr = randInt(rng, 1, 2_000_000) / 100;
      const expansionMrr = randInt(rng, 0, 1_000_000) / 100;
      const churnedMrr = randInt(rng, 0, Math.round((newMrr + expansionMrr) * 100)) / 100;
      const contractionMrr = Math.round((newMrr + expansionMrr - churnedMrr) * 100) / 100;
      const r = computeMetrics({ mrr: 100_000, newMrr, expansionMrr, churnedMrr, contractionMrr, netBurn: 50_000 });
      const burn = r.metrics.find((x) => x.key === 'burnMultiple')!;
      if (r.netNewMrr !== 0 || burn.value !== null) bad.push(`case ${i}: net new ${r.netNewMrr}, burn multiple ${fmtMetric(burn)}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('a company whose revenue covers its costs to the cent is profitable from month 1, not "beyond the horizon"', () => {
    const rng = mulberry32(0xb4e3);
    const bad: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const monthlyPayroll = randInt(rng, 0, 8_000_000) / 100;
      const monthlyOpex = randInt(rng, 1, 3_000_000) / 100;
      const monthlyRevenue = Math.round((monthlyPayroll + monthlyOpex) * 100) / 100;
      const input: RunwayInput = { cash: randInt(rng, 0, 50_000_000) / 100, monthlyRevenue, revenueGrowthPct: 0, grossMarginPct: 100, monthlyPayroll, monthlyOpex, opexGrowthPct: 0, horizonMonths: 36 };
      const r = simulateRunway(input);
      if (r.status !== 'profitable' || r.breakevenMonth !== 1 || r.currentNetBurn !== 0) bad.push(`case ${i}: ${r.status}, breakeven ${r.breakevenMonth}, burn ${r.currentNetBurn} for ${JSON.stringify(input)}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('a round committed in full, in cents, covers 100% of its target and is never told it falls short', () => {
    const rng = mulberry32(0xc0b3);
    const bad: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const checks = Array.from({ length: randInt(rng, 2, 6) }, () => randInt(rng, 1, 100_000_000) / 100);
      const target = Math.round(checks.reduce((a, b) => a + b, 0) * 100) / 100;
      const investors: Investor[] = checks.map((checkSize, j) => ({ id: `i${j}`, name: `I${j}`, stage: 'committed', checkSize }));
      const s = pipelineStats(investors, { target, today: '2026-12-12' });
      if (s.coveragePct !== 100 || s.committedPct !== 100 || s.remaining !== 0 || s.insights.some((t) => t.includes('does not cover'))) {
        bad.push(`case ${i}: coverage ${s.coveragePct}, committed ${s.committedPct}, remaining ${s.remaining} for ${JSON.stringify({ checks, target })}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('caps percentages, ratios and payback at 1,000 (pipeline coverage\'s ceiling) and money at 10^18', () => {
    // Nonsense inputs (a sub-cent CAC against trillions) printed 16-digit ratios like
    // "1199999999999987.75x"; percentages past 1,000% now share the pipeline ceiling too.
    expect(fmtPct(4.586224706467439e40)).toBe('over 1,000%');
    expect(fmtPct(1e20)).toBe('over 1,000%');
    expect(fmtPct(10000009536652.3)).toBe('over 1,000%');
    expect(fmtMetric({ value: -1.2e22, unit: 'x' })).toBe('below -1,000x');
    expect(fmtMetric({ value: 1.23456789e28, unit: 'months' })).toBe('over 1,000 mo');
    expect(fmtMetric({ value: 119_923_200_000_000, unit: 'x' })).toBe('over 1,000x');
    expect(fmtMetric({ value: 999999046325.68, unit: 'x' })).toBe('over 1,000x');
    expect(fmtRatio(2000, ' points', 1)).toBe('over 1,000 points');
    expect(fmtRatio(-2000, ' mo', 1)).toBe('below -1,000 mo');
    expect(fmtMultiple(1e23)).toBe('over 1,000x');
    expect(fmtMultiple(-1500)).toBe('below -1,000x');
    for (const e of [18, 20, 21, 30, 40, 100, 300]) {
      expect(fmtPct(3 * 10 ** e)).toBe('over 1,000%');
      expect(fmtMetric({ value: 3 * 10 ** e, unit: 'x' })).toBe('over 1,000x');
      expect(fmtMoney(3 * 10 ** e)).toBe('over $1,000,000T');
    }
    // At and below the ceiling nothing changes.
    expect(fmtPct(1000)).toBe('1000%');
    expect(fmtPct(1000.1)).toBe('over 1,000%');
    expect(fmtPct(-1000)).toBe('-1000%');
    expect(fmtPct(-1000.1)).toBe('below -1,000%');
    expect(fmtPct(123.45)).toBe('123.5%');
    expect(fmtMetric({ value: 1000, unit: 'x' })).toBe('1000.00x');
    expect(fmtMetric({ value: 1000.01, unit: 'x' })).toBe('over 1,000x');
    expect(fmtMetric({ value: 1000, unit: 'months' })).toBe('1000.0 mo');
    expect(fmtMetric({ value: 1000.1, unit: 'months' })).toBe('over 1,000 mo');
    expect(fmtMultiple(1000)).toBe('1000x');
    expect(fmtMultiple(1000.01)).toBe('over 1,000x');
    expect(fmtMultiple(20.218)).toBe('20.22x');
    expect(fmtMultiple(1)).toBe('1x');
    expect(fmtMultiple(-0.001)).toBe('0x');
    expect(fmtMultiple(Number.NaN)).toBe('–');
    expect(fmtRatio(Number.POSITIVE_INFINITY, 'x')).toBe('–');
  });

  it('formats the metrics of nonsense inputs with the 1,000 ceiling, never 16 digits', () => {
    const key = (r: ReturnType<typeof computeMetrics>, k: string) => r.metrics.find((m) => m.key === k)!;
    // A tiny start MRR with a giant new MRR, a sub-cent CAC against trillions: the old strings
    // were "growth 10000009536652.3%", "quickRatio 100000000000.00x", "magicNumber 1199999999999987.75x".
    const wild = computeMetrics({ mrr: 1e9, newMrr: 0, expansionMrr: 1e9, churnedMrr: 0.01, customers: 1, newCustomers: 1, salesMarketingSpend: 1e-3, netBurn: 100, grossMarginPct: 100 });
    expect(fmtMetric(key(wild, 'growth'))).toBe('over 1,000%');
    expect(fmtMetric(key(wild, 'nrr'))).toBe('over 1,000%');
    expect(fmtMetric(key(wild, 'quickRatio'))).toBe('over 1,000x');
    expect(fmtMetric(key(wild, 'ltvCac'))).toBe('over 1,000x');
    expect(fmtMetric(key(wild, 'magicNumber'))).toBe('over 1,000x');
    // The computed value and grade stay exact; only the display has the ceiling.
    expect(key(wild, 'quickRatio').value).toBeCloseTo(1e11, 3);
    expect(key(wild, 'quickRatio').grade).toBe('great');
    expect(key(wild, 'magicNumber').grade).toBe('great');

    // Shrinking MRR against a tiny spend: a huge negative magic number.
    const shrinking = computeMetrics({ mrr: 1, newMrr: 0, churnedMrr: 1e12, salesMarketingSpend: 1e-6 });
    expect(fmtMetric(key(shrinking, 'magicNumber'))).toBe('below -1,000x');
    expect(key(shrinking, 'magicNumber').grade).toBe('poor');

    // A sub-cent ARPA against a trillion-dollar CAC: payback 10^26 months.
    const slow = computeMetrics({ mrr: 0.01, newMrr: 1, churnedMrr: 0, customers: 1e12, newCustomers: 1, salesMarketingSpend: 1e12, grossMarginPct: 100 });
    expect(key(slow, 'payback').value).toBeGreaterThan(1e18);
    expect(fmtMetric(key(slow, 'payback'))).toBe('over 1,000 mo');

    // A huge burn against a sliver of net new MRR: burn multiple far past 1,000x.
    const burning = computeMetrics({ mrr: 1_000, newMrr: 999.99, churnedMrr: 0, netBurn: 1e12 });
    expect(fmtMetric(key(burning, 'burnMultiple'))).toBe('over 1,000x');
  });

  it('never prints a long ratio or an exponent for 3,000 seeded nonsense metric inputs', () => {
    const rng = mulberry32(0x3e_0005);
    const BAD = /\d{7,}|NaN|Infinity|undefined|\de[+-]?\d/;
    const SUFFIX: Record<string, string> = { pct: '%', x: 'x', months: ' mo' };
    const bad: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const money = (): number => logUniform(rng, 1e-9, 1e12);
      const input: MetricsInput = {
        mrr: rng() < 0.15 ? 0 : money(),
        newMrr: rng() < 0.1 ? 0 : money(),
        expansionMrr: rng() < 0.4 ? 0 : money(),
        churnedMrr: rng() < 0.35 ? 0 : money(),
        contractionMrr: rng() < 0.5 ? 0 : money(),
        customers: rng() < 0.15 ? 0 : Math.max(1, Math.round(logUniform(rng, 1, 1e12))),
        newCustomers: rng() < 0.15 ? 0 : Math.max(1, Math.round(logUniform(rng, 1, 1e12))),
        salesMarketingSpend: rng() < 0.15 ? 0 : money(),
        grossMarginPct: rng() < 0.2 ? 0 : randInt(rng, 1, 100),
        netBurn: rng() < 0.2 ? 0 : money(),
      };
      for (const m of computeMetrics(input).metrics) {
        if (m.value === null) continue;
        const s = fmtMetric(m);
        if (BAD.test(s)) {
          bad.push(`${m.key} ${m.value} -> ${s}`);
          continue;
        }
        if (m.unit === 'money') continue; // fmtMoney has its own 10^18 bound
        if (Math.abs(m.value) > 1000) {
          const want = `${m.value > 0 ? 'over 1,000' : 'below -1,000'}${SUFFIX[m.unit]}`;
          if (s !== want) bad.push(`${m.key} ${m.value} -> ${s} (want ${want})`);
        } else {
          const n = Number(s.replace(/[^0-9.-]/g, ''));
          if (!Number.isFinite(n) || Math.abs(n - m.value) > 0.051 * Math.max(1, Math.abs(m.value)) + 0.051) bad.push(`${m.key} ${m.value} -> ${s} reads back wrong`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------------------

describe('pipeline', () => {
  it('keeps committed <= weighted <= total, remaining = target - committed, and ratios under scaling', () => {
    const rng = mulberry32(0x9e_0001);
    const bad: string[] = [];
    for (let i = 0; i < 300; i++) {
      const investors: Investor[] = Array.from({ length: randInt(rng, 0, 40) }, (_, j) => ({
        id: `i${j}`,
        name: `Investor ${j}`,
        stage: pick(rng, STAGES),
        checkSize: rng() < 0.85 ? Math.round(logUniform(rng, 1e4, 5e6)) : undefined,
      }));
      const target = rng() < 0.8 ? Math.round(logUniform(rng, 1e5, 2e7)) : null;
      const s = pipelineStats(investors, { target });
      const total = s.byStage.filter((b) => b.stage !== 'passed').reduce((x, b) => x + b.amount, 0);
      if (s.committed > s.weighted + 1e-6) bad.push(`case ${i}: committed ${s.committed} > weighted ${s.weighted}`);
      if (s.weighted > total + 1e-6) bad.push(`case ${i}: weighted ${s.weighted} > total ${total}`);
      if (s.byStage.reduce((x, b) => x + b.count, 0) !== investors.length) bad.push(`case ${i}: counts`);
      if (target !== null) {
        if (s.remaining !== Math.max(0, target - s.committed)) bad.push(`case ${i}: remaining ${s.remaining}`);
        if (rel(s.committedPct!, (100 * s.committed) / target) > 1e-12) bad.push(`case ${i}: committedPct`);
      } else if (s.remaining !== null || s.coveragePct !== null || s.committedPct !== null) {
        bad.push(`case ${i}: target ratios without a target`);
      }
      const k = 2 ** randInt(rng, 1, 8);
      const scaled = pipelineStats(
        investors.map((inv) => ({ ...inv, checkSize: inv.checkSize === undefined ? undefined : inv.checkSize * k })),
        { target: target === null ? null : target * k },
      );
      if (scaled.coveragePct !== s.coveragePct || scaled.committedPct !== s.committedPct) bad.push(`case ${i} x${k}: ratios changed`);
      if (scaled.weighted !== s.weighted * k) bad.push(`case ${i} x${k}: weighted`);
    }
    expect(bad).toEqual([]);
  });
});
