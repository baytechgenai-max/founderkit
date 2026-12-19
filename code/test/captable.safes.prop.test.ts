import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, type CapTableInput, type CapTableResult, type Safe } from '../src/captable';

/**
 * SAFE edge cases the main property suite (captable.prop.test.ts) does not reach:
 * several SAFEs of mixed kinds in one round, zero caps, discount-only and plain uncapped
 * SAFEs, structural invariances (order, splitting, cap 0 = no cap), monotonicity in cap
 * and discount, and the fixed-point solve near its limits.
 *
 * The central check is the definition itself: whatever the engine returns must satisfy
 * the conversion equations it claims to solve, recomputed here from the input alone.
 * Seeded with mulberry32; no Math.random.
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
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(1e-300, Math.abs(a), Math.abs(b));

const SEED = 0x5afe_ed9e;
const CASES = 200;

/** One SAFE of every flavour the editor can produce, including cap 0 and discount-only. */
function makeSafe(rng: Rng, i: number, preMoney: number): Safe {
  const amount = Math.round(preMoney * uniform(rng, 0.005, 0.06));
  const flavour = pick(rng, ['capped', 'capped+discount', 'discount-only', 'plain', 'zero-cap', 'zero-cap+discount'] as const);
  const safe: Safe = { id: `safe-${i + 1}`, investor: `SAFE ${i + 1}`, amount, kind: rng() < 0.5 ? 'pre-money' : 'post-money' };
  if (flavour.startsWith('capped')) safe.cap = Math.round(amount / uniform(rng, 0.02, 0.12));
  if (flavour.startsWith('zero-cap')) safe.cap = 0;
  if (flavour.endsWith('discount') || flavour === 'discount-only') safe.discountPct = pick(rng, [5, 10, 15, 20, 25, 30]);
  return safe;
}

function makeCase(rng: Rng): CapTableInput {
  const founders = randInt(rng, 1, 3);
  const holders = Array.from({ length: founders + randInt(rng, 0, 3) }, (_, i) => ({
    id: `h${i}`,
    name: `Holder ${i}`,
    kind: i < founders ? ('founder' as const) : ('employee' as const),
    shares: randInt(rng, 200_000, 6_000_000),
  }));
  const preMoney = randInt(rng, 40, 300) * 100_000;
  return {
    holders,
    optionsGranted: rng() < 0.5 ? randInt(rng, 0, 800_000) : 0,
    optionPoolAvailable: rng() < 0.7 ? randInt(rng, 0, 1_500_000) : 0,
    safes: Array.from({ length: randInt(rng, 2, 6) }, (_, i) => makeSafe(rng, i, preMoney)),
    round: {
      name: 'Series A',
      preMoney,
      investment: Math.round(preMoney * uniform(rng, 0.1, 0.4)),
      targetPoolPct: pick(rng, [0, 0, 10, 15, 20]),
    },
  };
}

const inputs: CapTableInput[] = (() => {
  const rng = mulberry32(SEED);
  return Array.from({ length: CASES }, () => makeCase(rng));
})();
const results: CapTableResult[] = inputs.map((input) => computeCapTable(input));
const label = (i: number): string => `case #${i} ${JSON.stringify(inputs[i])}`;

/**
 * Residuals of the conversion equations, recomputed from the input and the result:
 * round price, pool top-up, and each SAFE's shares at the lowest of its prices.
 * A converged solve leaves all of them at float noise.
 */
function residuals(input: CapTableInput, r: CapTableResult): number[] {
  const holders = input.holders.reduce((a, h) => a + (h.shares > 0 ? h.shares : 0), 0);
  const available = input.optionPoolAvailable ?? 0;
  const sPre = holders + (input.optionsGranted ?? 0) + available;
  const safeShares = r.safeConversions.reduce((a, c) => a + c.shares, 0);
  const companyCap = sPre + safeShares;
  const preFD = companyCap + r.poolTopUp;
  const out: number[] = [];
  const round = input.round;
  const price = round ? round.preMoney / preFD : null;
  if (round && price !== null) {
    out.push(rel(r.pricePerShare!, price));
    const pool = (round.targetPoolPct ?? 0) / 100;
    if (pool > 0) out.push(Math.abs(r.poolTopUp - Math.max(0, pool * r.totalAfter - available)) / r.totalAfter);
    out.push(rel(r.newInvestorShares, round.investment / price));
  }
  for (const c of r.safeConversions) {
    const s = input.safes!.find((x) => x.id === c.id)!;
    let best = Infinity;
    if (s.cap && s.cap > 0) best = s.cap / (s.kind === 'pre-money' ? sPre + r.poolTopUp : companyCap);
    if (price !== null) {
      if (s.discountPct && s.discountPct > 0) best = Math.min(best, price * (1 - s.discountPct / 100));
      best = Math.min(best, price);
    }
    const expected = Number.isFinite(best) ? s.amount / best : 0;
    out.push(expected === 0 ? c.shares : Math.abs(c.shares - expected) / r.totalAfter);
  }
  return out;
}

describe('SAFEs of mixed kinds in one priced round (seeded)', () => {
  it('satisfies every conversion equation it claims to solve', () => {
    const bad: string[] = [];
    results.forEach((r, i) => {
      const worst = Math.max(...residuals(inputs[i]!, r));
      if (!(worst < 1e-9)) bad.push(`${label(i)}: worst residual ${worst}`);
    });
    expect(bad).toEqual([]);
  });

  it('converts every SAFE in a round, never above the round price, and sums ownership to 100%', () => {
    const bad: string[] = [];
    results.forEach((r, i) => {
      for (const c of r.safeConversions) {
        if (!(c.shares > 0) || c.basis === 'unconverted') bad.push(`${label(i)}: ${c.id} did not convert`);
        if (c.price !== null && c.price > r.pricePerShare! * (1 + 1e-12)) bad.push(`${label(i)}: ${c.id} paid ${c.price} > round ${r.pricePerShare}`);
      }
      const total = r.rows.reduce((a, row) => a + row.pctAfter, 0);
      if (Math.abs(total - 100) > 1e-9) bad.push(`${label(i)}: pctAfter sums to ${total}`);
    });
    expect(bad).toEqual([]);
  });

  it('reaches every basis, both kinds and each edge flavour across the batch', () => {
    const bases = new Set(results.flatMap((r) => r.safeConversions.map((c) => c.basis)));
    expect([...bases].sort()).toEqual(['cap', 'discount', 'round']);
    const safes = inputs.flatMap((input) => input.safes ?? []);
    expect(safes.some((s) => s.cap === 0)).toBe(true);
    expect(safes.some((s) => !s.cap && s.discountPct)).toBe(true);
    expect(safes.some((s) => !s.cap && !s.discountPct)).toBe(true);
    expect(inputs.some((input) => new Set(input.safes!.map((s) => s.kind)).size === 2)).toBe(true);
  });

  it('treats a zero cap exactly like no cap', () => {
    results.forEach((r, i) => {
      const input = inputs[i]!;
      const withoutZeroCaps = { ...input, safes: input.safes!.map(({ cap, ...s }) => (cap ? { ...s, cap } : s)) };
      expect(computeCapTable(withoutZeroCaps), label(i)).toEqual(r);
    });
  });

  it('does not depend on the order the SAFEs are listed in', () => {
    const rng = mulberry32(SEED ^ 0xa11);
    results.forEach((r, i) => {
      const input = inputs[i]!;
      const shuffled = [...input.safes!].sort(() => rng() - 0.5);
      const again = computeCapTable({ ...input, safes: shuffled });
      expect(again.pricePerShare!, label(i)).toBeCloseTo(r.pricePerShare!, 12);
      for (const c of r.safeConversions) {
        const other = again.safeConversions.find((x) => x.id === c.id)!;
        expect(rel(other.shares, c.shares), `${label(i)} ${c.id}`).toBeLessThan(1e-10);
        expect(other.basis).toBe(c.basis);
      }
    });
  });

  it('gives the same result when a SAFE is split into two with identical terms', () => {
    results.forEach((r, i) => {
      const input = inputs[i]!;
      const [first, ...rest] = input.safes!;
      const halves = [
        { ...first!, id: 'half-a', amount: first!.amount / 2 },
        { ...first!, id: 'half-b', amount: first!.amount / 2 },
      ];
      const split = computeCapTable({ ...input, safes: [...halves, ...rest] });
      expect(rel(split.pricePerShare!, r.pricePerShare!), label(i)).toBeLessThan(1e-10);
      const before = r.safeConversions.find((c) => c.id === first!.id)!.shares;
      const after = split.safeConversions.filter((c) => c.id.startsWith('half-')).reduce((a, c) => a + c.shares, 0);
      expect(rel(after, before), label(i)).toBeLessThan(1e-10);
    });
  });

  it("never gives a SAFE more shares for a higher cap, or fewer for a bigger discount", () => {
    const bad: string[] = [];
    results.forEach((r, i) => {
      const input = inputs[i]!;
      const target = input.safes![0]!;
      const shares = (safe: Safe): number =>
        computeCapTable({ ...input, safes: [safe, ...input.safes!.slice(1)] }).safeConversions.find((c) => c.id === target.id)!.shares;
      const base = r.safeConversions.find((c) => c.id === target.id)!.shares;
      if (target.cap && target.cap > 0) {
        const higher = shares({ ...target, cap: target.cap * 1.5 });
        if (higher > base * (1 + 1e-10)) bad.push(`${label(i)}: cap x1.5 raised shares ${base} -> ${higher}`);
        const founders = computeCapTable({ ...input, safes: [{ ...target, cap: target.cap * 1.5 }, ...input.safes!.slice(1)] }).founderPctAfter;
        if (founders < r.founderPctAfter - 1e-9) bad.push(`${label(i)}: higher cap diluted founders more`);
      }
      const deeper = shares({ ...target, discountPct: Math.min(90, (target.discountPct ?? 0) + 10) });
      if (deeper < base * (1 - 1e-10)) bad.push(`${label(i)}: +10pt discount lowered shares ${base} -> ${deeper}`);
    });
    expect(bad).toEqual([]);
  });
});

describe('SAFEs with no priced round', () => {
  const holders = [{ name: 'Ada', kind: 'founder' as const, shares: 8_000_000 }];

  it('leaves zero-cap, discount-only and plain uncapped SAFEs unconverted, each named in a warning', () => {
    const r = computeCapTable({
      holders,
      safes: [
        { id: 'z', investor: 'Zero cap', amount: 100_000, cap: 0 },
        { id: 'd', investor: 'Discount only', amount: 200_000, discountPct: 20, kind: 'pre-money' },
        { id: 'p', investor: 'Plain', amount: 300_000 },
      ],
      round: null,
    });
    for (const c of r.safeConversions) {
      expect(c).toMatchObject({ shares: 0, price: null, basis: 'unconverted', pctAfter: 0 });
    }
    for (const name of ['Zero cap', 'Discount only', 'Plain']) expect(r.warnings.join(' ')).toContain(name);
    expect(r.totalAfter).toBe(r.totalBefore);
    expect(r.rows.find((row) => row.kind === 'founder')!.pctAfter).toBe(100);
  });

  it('converts capped SAFEs of both kinds at their cap, and the post-money one owns exactly amount / cap', () => {
    const r = computeCapTable({
      holders,
      optionPoolAvailable: 2_000_000,
      safes: [
        { id: 'post', investor: 'Post', amount: 1_000_000, cap: 10_000_000 },
        { id: 'pre', investor: 'Pre', amount: 500_000, cap: 5_000_000, kind: 'pre-money' },
        { id: 'unc', investor: 'Uncapped', amount: 250_000, discountPct: 20 },
      ],
    });
    const post = r.safeConversions.find((c) => c.id === 'post')!;
    const pre = r.safeConversions.find((c) => c.id === 'pre')!;
    // Pre-money: priced against the 10M shares before any SAFE converts.
    expect(pre.price).toBeCloseTo(0.5, 12);
    expect(pre.shares).toBeCloseTo(1_000_000, 4);
    // Post-money: 10% of the company capitalization, which includes the pre-money SAFE.
    expect(post.shares / (r.totalBefore + post.shares + pre.shares)).toBeCloseTo(0.1, 12);
    expect(r.safeConversions.find((c) => c.id === 'unc')!.basis).toBe('unconverted');
  });
});

describe('the fixed-point solve at its limits', () => {
  const holders = [{ name: 'Ada', kind: 'founder' as const, shares: 8_000_000 }];

  it('prices a single plain SAFE in closed form even when convergence is slow', () => {
    // One uncapped SAFE at the round price: S = A sPre / (P - A), price = (P - A) / sPre.
    // At A = 99.5% of the pre-money the old solver (5,000 steps, 1e-7-share stop) threw
    // "cannot be priced consistently"; the terms are absurd but they have a price.
    for (const ratio of [0.5, 0.9, 0.99, 0.995, 0.999]) {
      const P = 10_000_000;
      const A = P * ratio;
      const r = computeCapTable({ holders, safes: [{ id: 's', investor: 'S', amount: A }], round: { preMoney: P, investment: 2_000_000 } });
      expect(rel(r.pricePerShare!, (P - A) / 8_000_000), `ratio ${ratio}`).toBeLessThan(1e-9);
      expect(rel(r.safeConversions[0]!.shares, (A * 8_000_000) / (P - A)), `ratio ${ratio}`).toBeLessThan(1e-9);
    }
  });

  it('prices cap tables of any share count the schema accepts, up to 1e13 shares', () => {
    for (const scale of [1e6, 1e9, 1e11, 1e13]) {
      const input: CapTableInput = {
        holders: [{ name: 'Ada', kind: 'founder', shares: scale }],
        optionPoolAvailable: scale * 0.05,
        safes: [
          { id: 'a', investor: 'A', amount: 1_000_000, cap: 8_000_000 },
          { id: 'b', investor: 'B', amount: 500_000, discountPct: 20, kind: 'pre-money', cap: 12_000_000 },
          { id: 'c', investor: 'C', amount: 400_000, discountPct: 25 },
        ],
        round: { preMoney: 20_000_000, investment: 5_000_000, targetPoolPct: 10 },
      };
      const r = computeCapTable(input);
      expect(Math.max(...residuals(input, r)), `scale ${scale}`).toBeLessThan(1e-9);
      // Ownership does not depend on the unit the shares are counted in.
      expect(r.founderPctAfter).toBeCloseTo(computeCapTable({ ...input, holders: [{ ...input.holders[0]!, shares: 1e6 }], optionPoolAvailable: 5e4 }).founderPctAfter, 9);
    }
  });

  it('still refuses terms with no price, and does so quickly', () => {
    for (const ratio of [1, 1.0001, 1.5, 3]) {
      const safes = Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, investor: `S${i}`, amount: 100_000 * ratio }));
      const started = process.cpuUsage();
      expect(() => computeCapTable({ holders, safes, round: { preMoney: 10_000_000, investment: 2_000_000 } })).toThrow(/cannot be priced consistently/);
      // Generous bound: a divergence is detected within a few hundred steps. CPU time of this process,
      // not wall-clock time, which a loaded machine stretches without the work growing.
      const spent = process.cpuUsage(started);
      expect((spent.user + spent.system) / 1000, `ratio ${ratio} (ms of CPU)`).toBeLessThan(1000);
    }
  });
});

describe('exit payouts', () => {
  const r = computeCapTable({
    holders: [
      { name: 'Ada', kind: 'founder', shares: 6_000_000 },
      { name: 'Ben', kind: 'employee', shares: 1_000_000 },
    ],
    optionsGranted: 500_000,
    optionPoolAvailable: 1_000_000,
    safes: [{ investor: 'Seed', amount: 1_000_000, cap: 10_000_000 }],
    round: { preMoney: 30_000_000, investment: 8_000_000, targetPoolPct: 12 },
  });

  it('pays out exactly the exit value, pro rata, without the unissued pool', () => {
    const exit = 123_456_789;
    const payouts = exitPayouts(r, exit);
    expect(payouts.reduce((a, p) => a + p.payout, 0)).toBeCloseTo(exit, 4);
    expect(payouts.reduce((a, p) => a + p.pct, 0)).toBeCloseTo(100, 9);
    expect(payouts.some((p) => p.kind === 'pool')).toBe(false);
  });

  it('pays nothing, instead of NaN or Infinity, for an exit value that is not a usable number', () => {
    for (const exit of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5_000_000]) {
      for (const p of exitPayouts(r, exit)) expect(p.payout, String(exit)).toBe(0);
    }
  });
});
