/**
 * Review 2026-12-15: the exit waterfall against an independent calculator (`review/indep-waterfall.ts`),
 * on hand-picked nasty scenarios and a seeded random sweep. See reviews/2026-12-15-waterfall-review.md.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitWaterfall, type CapTableInput, type LiquidationTerms } from '../src/captable';
import { indepWaterfall, type Scenario } from './review/indep-waterfall';
import { compare } from './review/compare';

/** Engine rounds to cents and makes the column sum to the exit: allow a few cents. */
const TOL = 0.05;

describe('independent calculator: hand checks of the calculator itself', () => {
  it('1x non-participating seed: preference below the breakpoint, conversion above, indifferent at it', () => {
    const base = (exit: number): Scenario => ({
      common: [{ id: 'f', shares: 8e6 }],
      preferred: [{ id: 's', series: 's', shares: 2e6, invested: 2e6, multiple: 1, participating: false, cap: Infinity, seniority: 0 }],
      exit,
    });
    expect(indepWaterfall(base(5e6)).payout).toEqual({ f: 3e6, s: 2e6 });
    expect(indepWaterfall(base(20e6)).payout.s).toBeCloseTo(4e6, 6);
    expect(indepWaterfall(base(10e6)).payout.s).toBeCloseTo(2e6, 6);
  });
  it('capped participation binds between 14M and 20M', () => {
    const base = (exit: number): Scenario => ({
      common: [{ id: 'f', shares: 6e6 }],
      preferred: [{ id: 'a', series: 'a', shares: 4e6, invested: 4e6, multiple: 1, participating: true, cap: 2, seniority: 0 }],
      exit,
    });
    expect(indepWaterfall(base(8e6)).payout.a).toBeCloseTo(5.6e6, 4);
    expect(indepWaterfall(base(15e6)).payout.a).toBeCloseTo(8e6, 4);
    expect(indepWaterfall(base(25e6)).payout.a).toBeCloseTo(10e6, 4);
  });
  it('conversion of one series changes another one: A converts, B does not', () => {
    const r = indepWaterfall({
      common: [{ id: 'c', shares: 1e6 }],
      preferred: [
        { id: 'a', series: 'a', shares: 1e6, invested: 1e6, multiple: 1, participating: false, cap: Infinity, seniority: 0 },
        { id: 'b', series: 'b', shares: 1e6, invested: 3e6, multiple: 1, participating: false, cap: Infinity, seniority: 0 },
      ],
      exit: 6e6,
    });
    expect(r.payout.a).toBeCloseTo(1.5e6, 4);
    expect(r.payout.b).toBeCloseTo(3e6, 4);
    expect(r.payout.c).toBeCloseTo(1.5e6, 4);
  });
  it('YC post-money safe guide, Appendix II example 1, questions 3 and 4', () => {
    const sc = (exit: number): Scenario => ({
      common: [{ id: 'founders', shares: 9_250_000 }, { id: 'options', shares: 300_000 }],
      preferred: [],
      safes: [
        { id: 'A', amount: 200_000, cap: 4e6, kind: 'post-money', seniority: 0 },
        { id: 'B', amount: 800_000, cap: 8e6, kind: 'post-money', seniority: 0 },
      ],
      exit,
    });
    const q3 = indepWaterfall(sc(10e6)).payout;
    expect(q3.A).toBeCloseTo(500_000, 0); // guide: 561,764 x $0.8901 = $500,026 (rounded shares and price)
    expect(q3.B).toBeCloseTo(1_000_000, 0);
    const q4 = indepWaterfall(sc(3e6)).payout;
    expect(q4.A).toBe(200_000);
    expect(q4.B).toBe(800_000);
    expect(q4.founders + q4.options).toBeCloseTo(2e6, 4);
  });
});

const founders = { id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 };

const SCENARIOS: { name: string; input: CapTableInput; exits: number[] }[] = [
  {
    name: 'single 1x non-participating seed, exits around its breakpoint (exactly 10M)',
    input: { holders: [founders, { id: 's', name: 'Seed', shares: 2e6, preferred: { invested: 2e6 } }] },
    exits: [0, 1, 1e6, 2e6, 5e6, 9_999_999.99, 10e6, 10_000_000.01, 20e6],
  },
  {
    name: 'three series, different prices and multiples, stacked seniority; junior wiped out',
    input: {
      holders: [
        { id: 'c', name: 'Common', kind: 'founder', shares: 10e6 },
        { id: 'seed', name: 'Seed', kind: 'investor', shares: 2e6, preferred: { invested: 1e6, series: 'Seed', seniority: 0 } },
        { id: 'a', name: 'A', kind: 'investor', shares: 3e6, preferred: { invested: 6e6, series: 'A', seniority: 1 } },
        { id: 'b', name: 'B', kind: 'investor', shares: 2e6, preferred: { invested: 10e6, series: 'B', multiple: 1.5, seniority: 2 } },
      ],
    },
    exits: [5e6, 15e6, 16e6, 21e6, 22e6, 40e6, 70e6, 100e6, 500e6],
  },
  {
    name: 'same three series pari passu',
    input: {
      holders: [
        { id: 'c', name: 'Common', kind: 'founder', shares: 10e6 },
        { id: 'seed', name: 'Seed', kind: 'investor', shares: 2e6, preferred: { invested: 1e6, series: 'Seed' } },
        { id: 'a', name: 'A', kind: 'investor', shares: 3e6, preferred: { invested: 6e6, series: 'A' } },
        { id: 'b', name: 'B', kind: 'investor', shares: 2e6, preferred: { invested: 10e6, series: 'B', multiple: 1.5 } },
      ],
    },
    exits: [5e6, 15e6, 22e6, 40e6, 70e6, 100e6, 500e6],
  },
  {
    name: 'participating with a 2x cap that binds between 14M and 20M',
    input: { holders: [{ ...founders, shares: 6e6 }, { id: 'a', name: 'A', shares: 4e6, preferred: { invested: 4e6, participating: true, participationCap: 2 } }] },
    exits: [3e6, 8e6, 14e6, 15e6, 19e6, 20e6, 21e6, 25e6],
  },
  {
    name: 'uncapped participating next to a non-participating series',
    input: {
      holders: [
        founders,
        { id: 'a', name: 'A', shares: 2e6, preferred: { invested: 2e6, participating: true, series: 'A' } },
        { id: 'b', name: 'B', shares: 2e6, preferred: { invested: 8e6, series: 'B', seniority: 1 } },
      ],
      optionsGranted: 1e6,
      optionPoolAvailable: 1e6,
    },
    exits: [1e6, 9e6, 10e6, 20e6, 50e6, 60e6, 200e6],
  },
  {
    name: 'two capped participating series, one cap binds and the excess flows to the others',
    input: {
      holders: [
        founders,
        { id: 'a', name: 'A', shares: 2e6, preferred: { invested: 1e6, participating: true, participationCap: 2, series: 'A' } },
        { id: 'b', name: 'B', shares: 3e6, preferred: { invested: 6e6, participating: true, participationCap: 3, series: 'B' } },
      ],
    },
    exits: [2e6, 7e6, 10e6, 15e6, 30e6, 40e6, 60e6, 100e6],
  },
  {
    name: 'post-money SAFEs converting in a 1x priced round (YC example 1 cap table)',
    input: {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_250_000 }],
      optionsGranted: 300_000,
      optionPoolAvailable: 450_000,
      safes: [
        { id: 'A', investor: 'A', amount: 200_000, cap: 4e6, kind: 'post-money' },
        { id: 'B', investor: 'B', amount: 800_000, cap: 8e6, kind: 'post-money' },
      ],
      round: { preMoney: 8.8e6, investment: 2.2e6, targetPoolPct: 10 },
    },
    exits: [1e6, 3.2e6, 5e6, 8e6, 11e6, 20e6, 40e6],
  },
  {
    name: 'SAFEs (post, pre, discount, uncapped) in a 2x participating round capped at 3x, senior to an earlier seed',
    input: {
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 7e6 },
        { id: 'seed', name: 'Seed', kind: 'investor', shares: 1e6, preferred: { invested: 1e6, series: 'Seed' } },
      ],
      optionsGranted: 500_000,
      optionPoolAvailable: 500_000,
      safes: [
        { id: 'p1', investor: 'Post', amount: 500_000, cap: 10e6, kind: 'post-money' },
        { id: 'p2', investor: 'Pre', amount: 300_000, cap: 6e6, kind: 'pre-money' },
        { id: 'd', investor: 'Disc', amount: 250_000, discountPct: 20 },
        { id: 'u', investor: 'Uncapped', amount: 100_000 },
      ],
      round: { preMoney: 20e6, investment: 5e6, targetPoolPct: 10, liquidation: { multiple: 2, participating: true, participationCap: 3, seniority: 1 } },
    },
    exits: [2e6, 8e6, 12e6, 13e6, 25e6, 40e6, 60e6, 90e6, 150e6, 400e6],
  },
  {
    name: 'sale before a priced round: YC example 1, post-money (questions 3 and 4) and a split choice',
    input: {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_250_000 }],
      optionsGranted: 300_000,
      optionPoolAvailable: 450_000,
      safes: [
        { id: 'A', investor: 'A', amount: 200_000, cap: 4e6, kind: 'post-money' },
        { id: 'B', investor: 'B', amount: 800_000, cap: 8e6, kind: 'post-money' },
      ],
    },
    exits: [500_000, 1e6, 3e6, 4e6, 5e6, 7e6, 8e6, 10e6, 100e6],
  },
  {
    name: 'sale before a priced round: pre-money SAFEs',
    input: {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_250_000 }],
      optionsGranted: 300_000,
      optionPoolAvailable: 450_000,
      safes: [
        { id: 'A', investor: 'A', amount: 200_000, cap: 3.8e6, kind: 'pre-money' },
        { id: 'B', investor: 'B', amount: 800_000, cap: 7.2e6, kind: 'pre-money' },
      ],
    },
    exits: [1e6, 3e6, 4e6, 7e6, 8e6, 10e6, 100e6],
  },
  {
    name: 'sale before a priced round: mixed post/pre, plus an uncapped SAFE',
    input: {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 10e6 }],
      optionsGranted: 1e6,
      safes: [
        { id: 'A', investor: 'A', amount: 500_000, cap: 5e6, kind: 'pre-money' },
        { id: 'B', investor: 'B', amount: 1e6, cap: 20e6, kind: 'post-money' },
        { id: 'U', investor: 'U', amount: 250_000 },
      ],
    },
    exits: [1e6, 1.75e6, 5e6, 6e6, 20e6, 25e6, 60e6],
  },
];

describe('engine vs independent calculator, hand-picked scenarios', () => {
  for (const s of SCENARIOS) {
    it(s.name, () => {
      for (const exit of s.exits) {
        const c = compare(s.input, exit);
        const total = c.w.payouts.reduce((a, p) => a + p.payout, 0);
        expect(c.worst, `${s.name} @ ${exit}: ${JSON.stringify(c.rows)}`).toBeLessThanOrEqual(TOL);
        expect(Math.abs(total - exit), `${s.name} @ ${exit}: total`).toBeLessThanOrEqual(0.005);
      }
    });
  }
});

/** Mulberry32: a small seeded generator, so a failure names a reproducible case. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomInput(r: () => number): CapTableInput {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const holders: CapTableInput['holders'] = [];
  const nCommon = 1 + Math.floor(r() * 3);
  for (let i = 0; i < nCommon; i++) holders.push({ id: `c${i}`, name: `C${i}`, kind: 'founder', shares: Math.round(1e5 + r() * 1e7) });
  const nSeries = Math.floor(r() * 4);
  for (let k = 0; k < nSeries; k++) {
    const price = pick([0.1, 0.5, 1, 1.37, 2, 5, 12.5]);
    const t: LiquidationTerms = {
      multiple: pick([0, 0.5, 1, 1, 1, 1.5, 2, 3]),
      participating: r() < 0.35,
      participationCap: pick([0, 0, 1.5, 2, 3, 5]),
      seniority: pick([0, 0, 1, 2]),
    };
    if (t.participationCap! > 0 && t.participationCap! < t.multiple!) t.participationCap = t.multiple! + 1;
    const holdersInSeries = 1 + Math.floor(r() * 2);
    for (let j = 0; j < holdersInSeries; j++) {
      const shares = Math.round(1e5 + r() * 5e6);
      holders.push({ id: `p${k}-${j}`, name: `P${k}-${j}`, kind: 'investor', shares, preferred: { ...t, invested: shares * price, series: `S${k}` } });
    }
  }
  const safes: NonNullable<CapTableInput['safes']> = [];
  const nSafes = Math.floor(r() * 4);
  for (let i = 0; i < nSafes; i++) {
    safes.push({
      id: `s${i}`,
      investor: `Safe ${i}`,
      amount: pick([50_000, 100_000, 250_000, 500_000, 1e6]),
      kind: r() < 0.7 ? 'post-money' : 'pre-money',
      cap: pick([0, 3e6, 5e6, 8e6, 15e6, 30e6]),
      discountPct: pick([0, 0, 10, 20]),
    });
  }
  const withRound = r() < 0.55;
  return {
    holders,
    optionsGranted: r() < 0.6 ? Math.round(r() * 2e6) : 0,
    optionPoolAvailable: r() < 0.5 ? Math.round(r() * 2e6) : 0,
    safes,
    round: withRound
      ? {
          preMoney: pick([5e6, 10e6, 20e6, 50e6]),
          investment: pick([1e6, 2e6, 5e6, 10e6]),
          targetPoolPct: pick([0, 10, 15]),
          liquidation: {
            multiple: pick([1, 1, 1, 1.5, 2]),
            participating: r() < 0.3,
            participationCap: pick([0, 2, 3]),
            seniority: pick([0, 0, 1, 3]),
          },
        }
      : null,
  };
}

describe('engine vs independent calculator, seeded random sweep', () => {
  it('800 random cap tables x 6 exits (incl. each reported breakpoint +- $1) agree to a few cents', () => {
    const r = rng(20261215);
    const bad: string[] = [];
    let cases = 0;
    let unstable = 0;
    let noEq = 0;
    for (let n = 0; n < 800; n++) {
      const input = randomInput(r);
      let base;
      try {
        base = computeCapTable(input);
      } catch {
        continue; // terms the cap table itself refuses
      }
      const exits = [0, 1e4 * 10 ** (r() * 5), 1e5 * 10 ** (r() * 4), 1e6 * 10 ** (r() * 3)];
      const w0 = exitWaterfall(base, exits[3]!);
      for (const s of w0.series) if (s.breakpoint !== null) exits.push(s.breakpoint - 1, s.breakpoint + 1);
      for (const exit of exits) {
        if (!(exit >= 0)) continue;
        cases++;
        const c = compare(input, exit);
        if (!c.w.stable) unstable++;
        if (c.ind.equilibria === 0) noEq++;
        if (c.ind.equilibria !== 0 && !c.w.stable) bad.push(`#${n} exit=${exit}: engine says unstable but an equilibrium exists`);
        const total = c.w.payouts.reduce((a, p) => a + p.payout, 0);
        if (c.worst > TOL || Math.abs(total - exit) > 0.005) {
          bad.push(`#${n} exit=${exit} stable=${c.w.stable} eq=${c.ind.equilibria} worst=${c.worst.toFixed(2)} total-exit=${(total - exit).toFixed(4)} input=${JSON.stringify(input)}`);
        }
      }
    }
    expect(cases).toBeGreaterThan(2500);
    expect(bad.slice(0, 5).join('\n\n'), `${bad.length} disagreements of ${cases}, ${unstable} unstable, ${noEq} without equilibrium`).toBe('');
  }, 180_000);
});

describe('YC user guide, Appendix II example 2 (a pre-money safe next to a post-money safe), questions 3 and 4', () => {
  // Guide: A (pre-money, $200,000, $3.8M cap) converts into 200,000 / (3,800,000 / 9,550,000) = 502,631 shares;
  // B (post-money, $800,000, $8M cap) into 800,000 / (8,000,000 / ((9,550,000 + 502,631) / 90%)) = 1,116,959.
  // $10M sale: $0.8953 a share, A $450,006, B $1,000,013 (whole shares and a rounded price); $3M: both cash out.
  const input: CapTableInput = {
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_250_000 }],
    optionsGranted: 300_000,
    optionPoolAvailable: 450_000,
    safes: [
      { id: 'A', investor: 'A', amount: 200_000, cap: 3.8e6, kind: 'pre-money' },
      { id: 'B', investor: 'B', amount: 800_000, cap: 8e6, kind: 'post-money' },
    ],
  };
  it('$10M: both convert, within the guide rounding', () => {
    const c = compare(input, 10e6);
    expect(c.worst).toBeLessThanOrEqual(TOL);
    const pay = Object.fromEntries(c.w.payouts.map((p) => [p.id, p.payout]));
    expect(Math.abs(pay.A! - 450_006)).toBeLessThan(15); // 502,631.58 x $0.89529... = $449,999
    expect(Math.abs(pay.B! - 1_000_013)).toBeLessThan(15);
    expect(c.w.commonPricePerShare).toBeCloseTo(0.8953, 4);
  });
  it('$3M: both take their money back, the $2M left goes to the 9,550,000 common and option shares', () => {
    const pay = Object.fromEntries(compare(input, 3e6).w.payouts.map((p) => [p.id, p.payout]));
    expect(pay.A).toBeCloseTo(200_000, 6);
    expect(pay.B).toBeCloseTo(800_000, 6);
    expect(pay.f! + pay['options-granted']!).toBeCloseTo(2e6, 4);
  });
});

describe('stacked preferred next to a SAFE before a round: the SAFE sits with the most junior preferred (documented reading)', () => {
  it('Series A (seniority 1) is paid first, then Seed and the SAFE pro rata', () => {
    const input: CapTableInput = {
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8e6 },
        { id: 'seed', name: 'Seed', kind: 'investor', shares: 2e6, preferred: { invested: 1e6, series: 'Seed', seniority: 1 } },
        { id: 'a', name: 'A', kind: 'investor', shares: 2e6, preferred: { invested: 4e6, series: 'A', seniority: 2 } },
      ],
      safes: [{ id: 's', investor: 'Bridge', amount: 1e6, cap: 30e6 }],
    };
    const c = compare(input, 5e6);
    expect(c.worst).toBeLessThanOrEqual(TOL);
    const pay = Object.fromEntries(c.w.payouts.map((p) => [p.id, p.payout]));
    expect(pay.a).toBeCloseTo(4e6, 6);
    expect(pay.seed).toBeCloseTo(0.5e6, 6);
    expect(pay.s).toBeCloseTo(0.5e6, 6);
  });
});
