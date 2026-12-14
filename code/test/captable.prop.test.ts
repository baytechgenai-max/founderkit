import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  type CapTableInput,
  type CapTableResult,
  type Holder,
  type PricedRound,
  type Safe,
} from '../src/captable';

/**
 * Seeded property tests for computeCapTable.
 *
 * Everything is driven by a fixed-seed mulberry32 PRNG: no Math.random, no wall
 * clock. The generator only produces inputs the module header says the model
 * handles (positive share counts, a round above zero, SAFE money well under the
 * pre-money so the fixed-point solve converges), so a throw on one of these is
 * a regression, not an expected rejection. Deliberately impossible inputs get
 * their own test that asserts the throw.
 */

// ---------------------------------------------------------------------------
// Deterministic PRNG and sampling helpers
// ---------------------------------------------------------------------------

type Rng = () => number;

/** mulberry32: small, fast, seedable. The same seed always replays the stream. */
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

const EPS = 1e-9;

/** Relative closeness that scales with magnitude (unlike toBeCloseTo). */
const closeTo = (actual: number, expected: number, rel: number): boolean =>
  Number.isFinite(actual) &&
  Number.isFinite(expected) &&
  Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(actual), Math.abs(expected));

// ---------------------------------------------------------------------------
// Case generation
// ---------------------------------------------------------------------------

const SEED = 0x5eed_ca9e;
const CASE_COUNT = 240; // inside the requested 150-300 range

const STAKEHOLDER_KINDS = ['employee', 'investor', 'advisor', 'other'] as const;
const POOL_TARGETS = [0, 5, 10, 15, 20, 25] as const;
const DISCOUNTS = [5, 10, 15, 20, 25] as const;

function makeRound(rng: Rng): PricedRound {
  const preMoney = randInt(rng, 40, 200) * 100_000; // 4M-20M
  const round: PricedRound = {
    name: 'Seed',
    investor: 'Lead investor',
    preMoney,
    investment: Math.round(preMoney * uniform(rng, 0.05, 0.4)),
  };
  if (rng() < 0.5) round.targetPoolPct = pick(rng, POOL_TARGETS);
  return round;
}

function makeCase(rng: Rng): CapTableInput {
  const holderCount = randInt(rng, 2, 6);
  const founderCount = randInt(rng, 1, holderCount); // always a founder to track
  const holders: Holder[] = Array.from({ length: holderCount }, (_, i) => ({
    id: `holder-${i + 1}`,
    name: i < founderCount ? `Founder ${i + 1}` : `Stakeholder ${i + 1}`,
    kind: i < founderCount ? 'founder' : pick(rng, STAKEHOLDER_KINDS),
    shares: randInt(rng, 100_000, 6_000_000),
  }));
  const optionsGranted = rng() < 0.5 ? randInt(rng, 1, 1_000_000) : 0;
  const optionPoolAvailable = rng() < 0.6 ? randInt(rng, 1, 2_000_000) : 0;
  const totalIssued =
    holders.reduce((sum, holder) => sum + holder.shares, 0) + optionsGranted + optionPoolAvailable;

  const round = rng() < 0.65 ? makeRound(rng) : null;
  // Keep SAFE money small relative to the base: the round-price claim must stay
  // well under the pre-money or the fixed-point solve cannot converge.
  const scale = round ? round.preMoney : totalIssued;

  const safeCount = randInt(rng, 0, 4);
  const safes: Safe[] = Array.from({ length: safeCount }, (_, i) => {
    const safe: Safe = {
      id: `safe-${i + 1}`,
      investor: `SAFE investor ${i + 1}`,
      amount: Math.round(scale * uniform(rng, 0.005, 0.08)),
    };
    if (rng() < 0.65) {
      // amount / cap lands in [0.02, 0.15], so post-money capped SAFEs together
      // claim at most 0.6 of the company, comfortably under the 95% guard.
      safe.cap = Math.round(safe.amount / uniform(rng, 0.02, 0.15));
    }
    if (rng() < 0.5) safe.discountPct = pick(rng, DISCOUNTS);
    if (rng() < 0.5) safe.kind = 'pre-money';
    return safe;
  });

  return { holders, optionsGranted, optionPoolAvailable, safes, round };
}

interface Computed {
  input: CapTableInput;
  result: CapTableResult;
}

interface Failed {
  input: CapTableInput;
  error: unknown;
}

const CASES: CapTableInput[] = (() => {
  const rng = mulberry32(SEED);
  return Array.from({ length: CASE_COUNT }, () => makeCase(rng));
})();

const OUTCOMES: Array<Computed | Failed> = CASES.map((input) => {
  try {
    return { input, result: computeCapTable(input) };
  } catch (error) {
    return { input, error };
  }
});

const RETURNED: Computed[] = OUTCOMES.filter((outcome): outcome is Computed => 'result' in outcome);

const caseLabel = (index: number): string =>
  `case #${index} (seed 0x${SEED.toString(16)}) ${JSON.stringify(CASES[index])}`;

function forEachReturned(fn: (outcome: Computed, index: number) => void): void {
  for (let i = 0; i < OUTCOMES.length; i++) {
    const outcome = OUTCOMES[i]!;
    if ('result' in outcome) fn(outcome, i);
  }
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('computeCapTable properties (seeded)', () => {
  it('runs 150-300 deterministic cases and none of them throw', () => {
    expect(CASE_COUNT).toBeGreaterThanOrEqual(150);
    expect(CASE_COUNT).toBeLessThanOrEqual(300);
    expect(CASES).toHaveLength(CASE_COUNT);

    const failures = OUTCOMES.flatMap((outcome, i) =>
      'error' in outcome ? [`${caseLabel(i)} threw: ${errorText(outcome.error)}`] : [],
    );
    expect(failures).toEqual([]);
  });

  it('keeps every row finite and non-negative and post-round ownership summing to 100%', () => {
    const problems: string[] = [];

    forEachReturned(({ result }, i) => {
      const label = caseLabel(i);
      let pctSum = 0;
      for (const row of result.rows) {
        if (!Number.isFinite(row.sharesBefore) || row.sharesBefore < 0) {
          problems.push(`${label}: row ${row.id} sharesBefore=${row.sharesBefore}`);
        }
        if (!Number.isFinite(row.sharesAfter) || row.sharesAfter < 0) {
          problems.push(`${label}: row ${row.id} sharesAfter=${row.sharesAfter}`);
        }
        // A 1e-9 slack only absorbs float association; it still catches real drift.
        if (!Number.isFinite(row.pctAfter) || row.pctAfter < -EPS || row.pctAfter > 100 + EPS) {
          problems.push(`${label}: row ${row.id} pctAfter=${row.pctAfter}`);
        }
        pctSum += row.pctAfter;
      }
      // Zero-share rows are included above and simply add nothing.
      if (Math.abs(pctSum - 100) > 0.5) problems.push(`${label}: pctAfter sums to ${pctSum}`);

      if (!Number.isFinite(result.totalBefore) || result.totalBefore <= 0) {
        problems.push(`${label}: totalBefore=${result.totalBefore}`);
      }
      if (!Number.isFinite(result.totalAfter) || result.totalAfter <= 0) {
        problems.push(`${label}: totalAfter=${result.totalAfter}`);
      }
      if (!(result.totalAfter >= result.totalBefore)) {
        problems.push(`${label}: totalAfter ${result.totalAfter} < totalBefore ${result.totalBefore}`);
      }
      const rowShares = result.rows.reduce((sum, row) => sum + row.sharesAfter, 0);
      if (!closeTo(rowShares, result.totalAfter, 1e-9)) {
        problems.push(`${label}: row shares sum to ${rowShares}, totalAfter=${result.totalAfter}`);
      }
    });

    expect(problems).toEqual([]);
  });

  it('dilutes founders and prices a round consistently', () => {
    const problems: string[] = [];
    let roundCases = 0;

    forEachReturned(({ input, result }, i) => {
      const label = caseLabel(i);

      if (!result.hasRound) {
        if (result.pricePerShare !== null) problems.push(`${label}: pricePerShare without a round`);
        if (result.preMoney !== null || result.postMoney !== null) {
          problems.push(`${label}: money fields without a round`);
        }
        for (const row of result.rows) {
          if (row.value !== null) problems.push(`${label}: value on ${row.id} without a round`);
        }
        return;
      }

      roundCases++;
      const round = input.round!;

      if (!(result.founderPctAfter <= result.founderPctBefore + 1e-9)) {
        problems.push(
          `${label}: founders rose ${result.founderPctBefore}% -> ${result.founderPctAfter}%`,
        );
      }
      if (!(result.founderDilutionPct >= 0)) {
        problems.push(`${label}: founderDilutionPct=${result.founderDilutionPct}`);
      }
      for (const [name, value] of [
        ['founderPctBefore', result.founderPctBefore],
        ['founderPctAfter', result.founderPctAfter],
      ] as const) {
        if (!Number.isFinite(value) || value < -EPS || value > 100 + EPS) {
          problems.push(`${label}: ${name}=${value}`);
        }
      }
      if (result.founderPctBefore > 0) {
        const expectedDilution = (1 - result.founderPctAfter / result.founderPctBefore) * 100;
        if (!closeTo(result.founderDilutionPct, expectedDilution, 1e-9)) {
          problems.push(
            `${label}: founderDilutionPct=${result.founderDilutionPct} != ${expectedDilution}`,
          );
        }
      }

      const price = result.pricePerShare;
      if (price === null || !Number.isFinite(price) || price <= 0) {
        problems.push(`${label}: pricePerShare=${price}`);
      }
      if (result.preMoney === null || result.postMoney === null) {
        problems.push(`${label}: round without preMoney/postMoney`);
        return;
      }
      const expectedPost = result.preMoney + round.investment;
      if (Math.abs(result.postMoney - expectedPost) > 0.005 * Math.abs(expectedPost)) {
        problems.push(`${label}: postMoney ${result.postMoney} != preMoney + investment ${expectedPost}`);
      }
      if (!(result.newInvestorShares > 0)) {
        problems.push(`${label}: newInvestorShares=${result.newInvestorShares}`);
      }
      if (price !== null && Number.isFinite(price)) {
        if (!closeTo(result.totalAfter * price, result.postMoney, 1e-9)) {
          problems.push(
            `${label}: totalAfter * price=${result.totalAfter * price} != postMoney ${result.postMoney}`,
          );
        }
      }
      const valueSum = result.rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
      if (!closeTo(valueSum, result.postMoney, 1e-9)) {
        problems.push(`${label}: row value sum ${valueSum} != postMoney ${result.postMoney}`);
      }
    });

    expect(roundCases).toBeGreaterThanOrEqual(CASE_COUNT / 4);
    expect(problems).toEqual([]);
  });

  it('converts SAFEs at the cap, discount or round price as documented', () => {
    const problems: string[] = [];
    const basesSeen = new Set<string>();

    forEachReturned(({ input, result }, i) => {
      const label = caseLabel(i);
      // Post-money capitalization: issued + options + pool + every converting SAFE,
      // and deliberately not the round's shares or the round's pool top-up.
      const companyCap =
        result.totalBefore + result.safeConversions.reduce((sum, conversion) => sum + conversion.shares, 0);

      for (const conversion of result.safeConversions) {
        basesSeen.add(conversion.basis);
        const safe = (input.safes ?? []).find((candidate) => candidate.id === conversion.id);
        if (!safe) {
          problems.push(`${label}: conversion ${conversion.id} has no matching input SAFE`);
          continue;
        }
        if (!Number.isFinite(conversion.shares) || conversion.shares < 0) {
          problems.push(`${label}: ${conversion.id} shares=${conversion.shares}`);
          continue;
        }
        if (conversion.shares === 0) {
          if (conversion.price !== null) {
            problems.push(`${label}: ${conversion.id} has no shares but price=${conversion.price}`);
          }
          if (conversion.basis !== 'unconverted') {
            problems.push(`${label}: ${conversion.id} has no shares but basis=${conversion.basis}`);
          }
          continue;
        }

        const price = conversion.price;
        if (price === null || !Number.isFinite(price) || price <= 0) {
          problems.push(`${label}: ${conversion.id} price=${price}`);
          continue;
        }
        if (!closeTo(price, conversion.amount / conversion.shares, 1e-9)) {
          problems.push(`${label}: ${conversion.id} price ${price} != amount / shares`);
        }

        // Discount and round prices only exist when the model has a round to price against.
        if (conversion.basis === 'discount' || conversion.basis === 'round') {
          if (!result.hasRound) {
            problems.push(`${label}: ${conversion.id} uses ${conversion.basis} basis without a round`);
          }
        }

        const capPrice =
          safe.cap && safe.cap > 0
            ? safe.cap / (safe.kind === 'pre-money' ? result.totalBefore + result.poolTopUp : companyCap)
            : null;

        if (conversion.basis === 'cap') {
          if (capPrice === null) {
            problems.push(`${label}: ${conversion.id} uses cap basis but has no cap`);
          } else if (!closeTo(price, capPrice, 1e-6)) {
            problems.push(`${label}: ${conversion.id} cap price ${price} != cap / capitalization ${capPrice}`);
          }
        }

        if (conversion.basis === 'discount') {
          const roundPrice = result.pricePerShare;
          if (roundPrice === null) {
            problems.push(`${label}: ${conversion.id} discount basis without a round price`);
          } else if (!(safe.discountPct && safe.discountPct > 0)) {
            problems.push(`${label}: ${conversion.id} discount basis without a discount`);
          } else if (!closeTo(price, roundPrice * (1 - safe.discountPct / 100), 1e-6)) {
            problems.push(
              `${label}: ${conversion.id} discount price ${price} != round price * (1 - discount) ${
                roundPrice * (1 - safe.discountPct / 100)
              }`,
            );
          }
        }

        if (conversion.basis === 'round') {
          if (result.pricePerShare === null || !closeTo(price, result.pricePerShare, 1e-6)) {
            problems.push(`${label}: ${conversion.id} round price ${price} != ${result.pricePerShare}`);
          }
        }

        // Lowest-of rule: a capped SAFE never converts above its cap price.
        if (capPrice !== null && price > capPrice * (1 + 1e-6)) {
          problems.push(`${label}: ${conversion.id} price ${price} above its cap price ${capPrice}`);
        }
      }

      for (const conversion of result.safeConversions) {
        const row = result.rows.find((candidate) => candidate.id === conversion.id);
        if (!row) {
          problems.push(`${label}: no cap-table row for SAFE ${conversion.id}`);
        } else if (!closeTo(row.sharesAfter, conversion.shares, 1e-12)) {
          problems.push(`${label}: SAFE row ${conversion.id} sharesAfter=${row.sharesAfter} != ${conversion.shares}`);
        }
      }

      const conversionPct = result.safeConversions.reduce((sum, conversion) => sum + conversion.pctAfter, 0);
      if (!closeTo(result.safePctAfter, conversionPct, 1e-9)) {
        problems.push(`${label}: safePctAfter ${result.safePctAfter} != sum of conversions ${conversionPct}`);
      }
    });

    // The seeded batch must actually exercise all four bases, or these checks prove little.
    expect([...basesSeen].sort()).toEqual(['cap', 'discount', 'round', 'unconverted']);
    expect(problems).toEqual([]);
  });

  it('prices a hand-built case for each SAFE basis', () => {
    const founders: Holder[] = [
      { name: 'Ada', kind: 'founder', shares: 5_000_000 },
      { name: 'Grace', kind: 'founder', shares: 3_000_000 },
    ];

    // Cap basis, post-money: cap / (issued + options + pool + every converting SAFE).
    const postCap = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ id: 'post-cap', investor: 'Angel', amount: 1_000_000, cap: 10_000_000 }],
    });
    const postCapSafe = postCap.safeConversions[0]!;
    const postCapCompany = postCap.totalBefore + postCapSafe.shares;
    expect(postCapSafe.basis).toBe('cap');
    expect(postCapSafe.price!).toBeCloseTo(10_000_000 / postCapCompany, 9);
    expect(postCapSafe.shares).toBeCloseTo(1_000_000 / postCapSafe.price!, 6);
    expect(postCapCompany).toBeCloseTo(11_111_111.111, 2);

    // Cap basis, pre-money: cap / capitalization before any SAFE converts.
    const preCap = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ id: 'pre-cap', investor: 'Early', amount: 500_000, kind: 'pre-money', cap: 5_000_000 }],
    });
    const preCapSafe = preCap.safeConversions[0]!;
    expect(preCapSafe.basis).toBe('cap');
    expect(preCapSafe.price!).toBeCloseTo(5_000_000 / preCap.totalBefore, 9); // 0.5
    expect(preCapSafe.shares).toBeCloseTo(1_000_000, 6);

    // Discount basis: the round price less the discount, and only with a round.
    const discounted = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ id: 'discount', investor: 'Disc', amount: 500_000, discountPct: 20 }],
      round: { preMoney: 8_000_000, investment: 2_000_000 },
    });
    const discountedSafe = discounted.safeConversions[0]!;
    expect(discountedSafe.basis).toBe('discount');
    expect(discountedSafe.price!).toBeCloseTo(discounted.pricePerShare! * 0.8, 9);
    expect(discountedSafe.shares).toBeCloseTo(500_000 / discountedSafe.price!, 6);

    // Round basis: a cap far above the round still never prices above the round.
    const atRound = computeCapTable({
      holders: founders,
      optionPoolAvailable: 2_000_000,
      safes: [{ id: 'round', investor: 'Round', amount: 500_000, cap: 50_000_000 }],
      round: { preMoney: 8_000_000, investment: 2_000_000 },
    });
    const atRoundSafe = atRound.safeConversions[0]!;
    expect(atRoundSafe.basis).toBe('round');
    expect(atRoundSafe.price!).toBeCloseTo(atRound.pricePerShare!, 9);

    // No round and no cap: nothing to convert into, so no invented price.
    // The discount alone is not enough to convert without a round.
    const unconverted = computeCapTable({
      holders: founders,
      safes: [{ id: 'uncapped', investor: 'Later', amount: 100_000, discountPct: 20 }],
    });
    const unconvertedSafe = unconverted.safeConversions[0]!;
    expect(unconverted.hasRound).toBe(false);
    expect(unconvertedSafe.basis).toBe('unconverted');
    expect(unconvertedSafe.shares).toBe(0);
    expect(unconvertedSafe.price).toBeNull();
    expect(unconverted.warnings.join(' ')).toMatch(/uncapped/i);
  });

  it('throws on impossible combinations instead of returning NaN', () => {
    const expectThrow = (label: string, input: CapTableInput): void => {
      let error: unknown;
      try {
        computeCapTable(input);
      } catch (caught) {
        error = caught;
      }
      expect(error, label).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(typeof message, label).toBe('string');
      expect(message.length, label).toBeGreaterThan(0);
      expect(message, label).not.toBe('NaN');
    };

    expectThrow('empty cap table', { holders: [] });

    // An uncapped SAFE larger than the pre-money: its round-price conversion has no finite solution.
    expectThrow('uncapped SAFE larger than the pre-money', {
      holders: [{ name: 'Founder', kind: 'founder', shares: 10_000_000 }],
      safes: [{ investor: 'Angel', amount: 2_000_000 }],
      round: { preMoney: 1_000_000, investment: 1_000_000 },
    });

    // A pool target (as a share of the round-adjusted company) near 95% cannot be priced.
    expectThrow('option pool that would swallow the round', {
      holders: [
        { name: 'Ada', kind: 'founder', shares: 5_000_000 },
        { name: 'Grace', kind: 'founder', shares: 3_000_000 },
      ],
      round: { preMoney: 10_000_000, investment: 9_500_000, targetPoolPct: 50 },
    });

    // Post-money SAFEs claiming 95% or more of the company on their caps.
    expectThrow('post-money SAFEs at 95% or more', {
      holders: [
        { name: 'Ada', kind: 'founder', shares: 5_000_000 },
        { name: 'Grace', kind: 'founder', shares: 3_000_000 },
      ],
      safes: [{ investor: 'Big', amount: 10_000_000, cap: 10_000_000 }],
    });
  });

  it('replays identically from the same seed', () => {
    const replay = (() => {
      const rng = mulberry32(SEED);
      return Array.from({ length: CASE_COUNT }, () => makeCase(rng));
    })();
    expect(replay).toEqual(CASES);

    const rerun = replay.map((input) => computeCapTable(input));
    expect(rerun).toEqual(RETURNED.map((outcome) => outcome.result));
  });

  it('sanitizes junk inputs instead of producing NaN', () => {
    const result = computeCapTable({
      holders: [
        { name: 'Real founder', kind: 'founder', shares: 4_000_000 },
        { name: 'Zero shares', kind: 'other', shares: 0 },
        { name: 'Negative shares', kind: 'employee', shares: -1_000 },
        { name: 'NaN shares', kind: 'other', shares: Number.NaN },
      ],
      optionsGranted: Number.NaN,
      optionPoolAvailable: -5_000,
      safes: [
        { investor: 'Zero amount', amount: 0, cap: 1_000_000 },
        { investor: 'Negative amount', amount: -100 },
        { investor: 'Real SAFE', amount: 300_000, cap: 6_000_000, discountPct: 500 },
      ],
      round: { preMoney: 10_000_000, investment: 1_000_000, targetPoolPct: 400 },
    });

    const names = result.rows.map((row) => row.name);
    expect(names).not.toContain('Zero shares');
    expect(names).not.toContain('Negative shares');
    expect(names).not.toContain('NaN shares');
    expect(result.safeConversions.map((conversion) => conversion.investor)).toEqual(['Real SAFE']);

    let pctSum = 0;
    for (const row of result.rows) {
      expect(Number.isFinite(row.sharesAfter), row.id).toBe(true);
      expect(row.sharesAfter, row.id).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(row.pctAfter), row.id).toBe(true);
      pctSum += row.pctAfter;
    }
    expect(Math.abs(pctSum - 100)).toBeLessThanOrEqual(0.5);
    expect(result.pricePerShare!).toBeGreaterThan(0);
    expect(Number.isFinite(result.postMoney!)).toBe(true);
  });
});
