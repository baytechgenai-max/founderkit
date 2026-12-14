/**
 * Seeded workspaces at the schema bounds and at degenerate values, for checks that the
 * text the model reads never carries garbage: one holder, zero-share holders, a huge pool
 * top-up, 100 SAFEs, an exit below the money invested, cent and trillion amounts, a target
 * of a few cents, month-end and leap-day dates. Values stay inside the tool schemas
 * (`backend/src/tools/schemas.ts`), the space a model or the view can actually reach.
 */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const count = (rng: Rng, xs: readonly number[]): number => pick(rng, xs);

const MONEY = [0, 0.004, 0.01, 1, 99.99, 9_999.6, 1e4, 999_500, 1e6, 1.25e6, 1e9, 1e12] as const;
const SIGNED_MONEY = [...MONEY, -0.004, -1, -1e6, -1e12] as const;
const SHARES = [1, 7, 1_000, 4_500_000, 1e9, 1e13] as const;
const GROWTH = [-100, -50, -0.001, 0, 0.001, 5, 100, 500] as const;
const PCT = [0, 0.001, 50, 80, 99.999, 100] as const;
const STAGES = ['target', 'contacted', 'meeting', 'diligence', 'term-sheet', 'committed', 'passed'] as const;
const KINDS = ['founder', 'investor', 'employee', 'advisor', 'other'] as const;
/** Month ends, leap days (real and not), the turn of a year and two DST-change Sundays. */
export const EDGE_DATES = [
  '2026-01-31',
  '2026-02-28',
  '2026-02-29',
  '2028-02-29',
  '2026-03-01',
  '2026-03-08',
  '2026-03-29',
  '2026-04-30',
  '2026-10-25',
  '2026-11-01',
  '2026-12-31',
  '2027-01-01',
] as const;

const money = (rng: Rng): number => (rng() < 0.25 ? Math.round(rng() * 1e8) / 100 : pick(rng, MONEY));

export function extremeWorkspace(rng: Rng): Record<string, unknown> {
  const horizon = pick(rng, [1, 2, 12, 36, 120]);
  const month = (): number => 1 + Math.floor(rng() * (horizon + 2));
  const holders = Array.from({ length: count(rng, [0, 1, 1, 2, 3, 40]) }, (_, i) => ({
    id: `h-${i}`,
    name: `Holder ${i + 1}`,
    kind: i === 0 && rng() < 0.7 ? 'founder' : pick(rng, KINDS),
    shares: rng() < 0.1 ? 0 : pick(rng, SHARES),
  }));
  const safes = Array.from({ length: count(rng, [0, 0, 1, 3, 100]) }, (_, i) => ({
    id: `s-${i}`,
    investor: `SAFE ${i + 1}`,
    amount: money(rng),
    kind: pick(rng, ['post-money', 'pre-money'] as const),
    cap: rng() < 0.3 ? 0 : money(rng) * pick(rng, [1, 100, 10_000]),
    discountPct: pick(rng, [0, 10, 20, 90]),
  }));
  const round =
    rng() < 0.5
      ? { name: 'Seed', investor: 'Lead', preMoney: money(rng), investment: money(rng), targetPoolPct: pick(rng, [0, 10, 49, 50]) }
      : null;
  const investors = Array.from({ length: count(rng, [0, 1, 5, 300]) }, (_, i) => ({
    id: `i-${i}`,
    name: `Investor ${i + 1}`,
    stage: pick(rng, STAGES),
    ...(rng() < 0.8 ? { checkSize: money(rng) } : {}),
    ...(rng() < 0.8 ? { lastContact: pick(rng, EDGE_DATES) } : {}),
    ...(rng() < 0.6 ? { nextStepBy: pick(rng, EDGE_DATES) } : {}),
  }));
  const metric = (): number | undefined => (rng() < 0.3 ? undefined : money(rng));
  return {
    version: 1,
    isSample: false,
    company: { name: 'Edgeco', currency: pick(rng, ['USD', 'EUR', 'jpy', 'CHF']) },
    runway: {
      cash: pick(rng, SIGNED_MONEY),
      monthlyRevenue: money(rng),
      revenueGrowthPct: pick(rng, GROWTH),
      grossMarginPct: pick(rng, PCT),
      monthlyPayroll: money(rng),
      monthlyOpex: money(rng),
      opexGrowthPct: pick(rng, GROWTH),
      hires: Array.from({ length: count(rng, [0, 1, 200]) }, (_, i) => ({ id: `r-${i}`, month: month(), title: `Hire ${i}`, monthlyCost: money(rng) })),
      raises: Array.from({ length: count(rng, [0, 1, 50]) }, (_, i) => ({ id: `ra-${i}`, month: month(), amount: money(rng), label: `Raise ${i}` })),
      oneOffs: Array.from({ length: count(rng, [0, 1, 100]) }, (_, i) => ({ id: `o-${i}`, month: month(), amount: money(rng), label: `Cost ${i}` })),
      horizonMonths: horizon,
    },
    capTable: {
      holders,
      optionsGranted: rng() < 0.5 ? 0 : pick(rng, SHARES),
      optionPoolAvailable: rng() < 0.5 ? 0 : pick(rng, SHARES),
      safes,
      round,
    },
    metrics: Object.fromEntries(
      Object.entries({
        mrr: money(rng),
        newMrr: metric(),
        expansionMrr: metric(),
        churnedMrr: metric(),
        contractionMrr: metric(),
        customers: rng() < 0.3 ? undefined : pick(rng, [0, 1, 7, 1e9]),
        newCustomers: rng() < 0.3 ? undefined : pick(rng, [0, 1, 7, 1e9]),
        salesMarketingSpend: metric(),
        grossMarginPct: rng() < 0.3 ? undefined : pick(rng, PCT),
        netBurn: rng() < 0.3 ? undefined : pick(rng, SIGNED_MONEY),
      }).filter(([, v]) => v !== undefined),
    ),
    pipeline: { roundName: 'Seed', target: pick(rng, [null, 0, 1e-9, 0.004, 1, 1e6, 1e12]), investors },
  };
}

/**
 * Tokens that never belong in founder-facing text: NaN, Infinity, undefined, null,
 * "[object", an exponent ("4.6e+40"), and a negative zero ("-0", "-0%", "-$0", "-0.0").
 */
export const GARBAGE = /NaN|Infinity|undefined|\bnull\b|\[object|\de[+-]?\d|(^|[^\w.-])-[$€£¥₹]?0(?:\.0+)?(?![.\d])/;
