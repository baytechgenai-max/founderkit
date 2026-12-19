/**
 * Term sheet comparison (`compareOffers`): hand-computed cases with exact fractions, the Venture Hacks option pool
 * shuffle example, and a seeded sweep against the independent waterfall of the 2026-12-15 review
 * (`review/indep-waterfall.ts`, which shares no code with the engine) with its own crossover search.
 */
import { describe, expect, it } from 'vitest';
import { compareOffers, offerRound, type TermSheetOffer } from '../src/offers';
import { computeCapTable, exitPayouts, type CapTableInput } from '../src/captable';
import { computeRoundPath } from '../src/rounds';
import { indepWaterfall } from './review/indep-waterfall';
import { scenarioOf } from './review/compare';
import { randomInput, rng } from './review/random';

const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

/** Two founders, 10M shares, no pool, no SAFEs. */
const twoFounders: CapTableInput = {
  holders: [
    { id: 'ann', name: 'Ann', kind: 'founder', shares: 6_000_000 },
    { id: 'bo', name: 'Bo', kind: 'founder', shares: 4_000_000 },
  ],
  optionsGranted: 0,
  optionPoolAvailable: 0,
  safes: [],
  round: null,
};

const acme: TermSheetOffer = { name: 'Acme', preMoney: 20e6, investment: 5e6, targetPoolPct: 15, liquidation: { multiple: 2, participating: true } };
const beta: TermSheetOffer = { name: 'Beta', preMoney: 16e6, investment: 5e6, targetPoolPct: 10 };

describe('compareOffers: a higher valuation with a 2x participating preference against a clean lower one (by hand)', () => {
  // Acme: post $25M; founders 65%, new investors 20%, pool 15% of the fully diluted total T. 10M = 0.65 T, so
  // T = 10M / 0.65 and the price is 25M / T = $1.625. The pool top-up is 0.15 T shares, worth 0.15 x $25M = $3.75M:
  // effective pre-money $16.25M. In a sale the unissued pool is not paid: founders own 13/17 of the as-converted
  // shares and the investors 4/17. 2x participating, uncapped: the investors take $10M, then 4/17 of the rest.
  // Founders(x) = 13/17 (x - 10M) above $10M, 0 below.
  // Beta: post $21M; investors 5/21, pool 10%, founders 1 - 1/10 - 5/21 = 139/210; as converted (no pool) the
  // founders own 139/189 and the investors 50/189. 1x non-participating: it converts when 50/189 x > $5M, i.e.
  // above x = $18.9M. Founders(x) = x - 5M from $5M to $18.9M, 139/189 x above.
  // Crossover above $18.9M: 13/17 (x - 1e7) = 139/189 x  =>  x = 1e7 x 13/17 / (13/17 - 139/189) = 1e7 x 13 x 189 / 94.
  const cmp = compareOffers(twoFounders, [acme, beta], { exits: [3e6, 13e6, 18.9e6, 50e6, 300e6] });

  it('prices each offer and takes the pool shuffle out of the pre-money', () => {
    const [a, b] = cmp.offers;
    close(a!.pricePerShare, 1.625);
    close(a!.postMoney, 25e6);
    close(a!.poolTopUpValue, 3.75e6);
    close(a!.effectivePreMoney, 16.25e6);
    close(a!.focusPct, 65);
    close(a!.newInvestorPct, 20);
    close(a!.totalPreference, 10e6);
    close(b!.pricePerShare, 21e6 / (10e6 / (139 / 210)));
    close(b!.effectivePreMoney, 16e6 - 0.1 * 21e6);
    close(b!.focusPct, (139 / 210) * 100);
    expect(a!.termsText).toBe('2x participating');
    expect(b!.termsText).toBe('1x non-participating');
    expect(cmp.focusLabel).toBe('Founders');
    expect(cmp.focusIds.sort()).toEqual(['ann', 'bo']);
  });

  it('splits each exit value as the closed forms say', () => {
    const fa = (x: number) => Math.max(0, x - 1e7) * (13 / 17);
    const fb = (x: number) => (x <= 18.9e6 ? Math.max(0, x - 5e6) : (139 / 189) * x);
    for (const e of cmp.exits) {
      close(e.focus[0]!, fa(e.exitValue));
      close(e.focus[1]!, fb(e.exitValue));
      // Nothing is lost: founders and new investors share the whole exit (no pool, options or SAFEs here).
      close(e.focus[0]! + e.newInvestors[0]!, e.exitValue);
      close(e.focus[1]! + e.newInvestors[1]!, e.exitValue);
    }
    // At $3M neither pays the founders anything: tied.
    expect(cmp.exits.map((e) => e.best)).toEqual([null, 1, 1, 1, 0]);
  });

  it('finds the one crossover exactly, and the ranges: nothing below $5M, Beta to the crossover, Acme above', () => {
    const x = (1e7 * 13 * 189) / 94; // $261,382,978.72
    expect(cmp.crossovers).toHaveLength(1);
    close(cmp.crossovers[0]!.exitValue, x);
    expect(cmp.crossovers[0]!.below).toBe(1);
    expect(cmp.crossovers[0]!.above).toBe(0);
    expect(cmp.bestRanges.map((r) => r.best)).toEqual([null, 1, 0]);
    expect(cmp.bestRanges[0]!.nothing).toBe(true);
    close(cmp.bestRanges[0]!.to, 5e6, 1e-8);
    close(cmp.bestRanges[1]!.to, x);
    expect(cmp.bestRanges[2]!.to).toBe(Infinity);
    expect(cmp.insights.join('\n')).toContain('Beta pays the founders the most');
  });

  it('what each term costs: the steps add up to the whole difference, ownership and payout', () => {
    const steps = cmp.termSteps[0]!.steps;
    expect(steps.map((s) => s.key)).toEqual(['preMoney', 'pool', 'multiple', 'participation']);
    close(steps.reduce((a, s) => a + s.focusPctDelta, 0), cmp.offers[1]!.focusPct - cmp.offers[0]!.focusPct, 1e-12);
    cmp.exits.forEach((e, k) => close(steps.reduce((a, s) => a + s.payoutDelta[k]!, 0), e.focus[1]! - e.focus[0]!, 1e-9));
    // Hand check of the first step: Acme's terms at $16M pre. 10M = (1 - 0.15 - 5/21) T: founders 1 - 0.15 - 5/21.
    close(steps[0]!.focusPctDelta, (1 - 0.15 - 5 / 21) * 100 - 65, 1e-9);
    // Participation off, at 2x: at $300M the 2x non-participating investors convert (their 4/17-ish share is worth
    // more than $10M), so founders gain what participation took: the step is positive.
    expect(steps[3]!.payoutDelta[4]!).toBeGreaterThan(0);
  });

  it('counter-offer: the pre-money at which Acme pays the founders what Beta does at a $50M sale (closed form)', () => {
    // Acme at pre-money P: the new investors own s = 5M / (P + 5M), the pool 15%, so the founders own (0.85 - s) / 0.85
    // of the as-converted shares; 2x participating takes $10M first. At $50M: (0.85 - s) / 0.85 x 40M must equal
    // Beta's 139/189 x 50M (Beta has converted above $18.9M). s = 0.85 (1 - (139/189 x 50) / 40), P = 5M / s - 5M.
    const at = compareOffers(twoFounders, [acme, beta], { matchAt: 50e6 });
    expect(at.counters).toHaveLength(1);
    const c = at.counters[0]!;
    expect([c.offer, c.against, c.exitValue]).toEqual([0, 1, 50e6]);
    const s = 0.85 * (1 - ((139 / 189) * 50) / 40);
    close(c.preMoney!, 5e6 / s - 5e6, 1e-8);
    close(c.target, (139 / 189) * 50e6);
    expect(at.insights.join('\n')).toContain('Acme would need a $67.9M pre-money (now $20M)');
    // The other lever, at $20M pre: founders get 13/17 (50M - m x 5M) with an m-times participating preference.
    close(c.multiple!, (50e6 - ((139 / 189) * 50e6 * 17) / 13) / 5e6, 1e-8);
    expect(at.insights.join('\n')).toContain('Or, at its $20M pre-money: a liquidation preference of at most 0.38x (now 2x)');
    // Above the crossover Acme is the best: then Beta gets the counter-offer.
    const high = compareOffers(twoFounders, [acme, beta], { matchAt: 300e6 });
    expect(high.counters.map((k) => [k.offer, k.against])).toEqual([[1, 0]]);
    // Below every preference stack nobody gets anything: no counter-offer.
    expect(compareOffers(twoFounders, [acme, beta], { matchAt: 4e6 }).counters).toEqual([]);
  });

  it('counter-offer that no valuation reaches: a 10x preference at a sale just above it', () => {
    const greedy: TermSheetOffer = { name: 'Greedy', preMoney: 20e6, investment: 5e6, liquidation: { multiple: 10, participating: true } };
    const cmp = compareOffers(twoFounders, [greedy, beta], { matchAt: 51e6 });
    // Greedy takes $50M first at any price, leaving at most $1M; Beta pays the founders about $37.5M.
    expect(cmp.counters[0]!.preMoney).toBeNull();
    expect(cmp.insights.join('\n')).toContain('cannot match Beta');
    // The multiple lever does work: with no pool, founders own 80% and get 0.8 (51M - m x 5M) participating, which is
    // Beta's 139/189 x 51M (it has converted) when m = (51M - 139/189 x 51M / 0.8) / 5M.
    close(cmp.counters[0]!.multiple!, (51e6 - ((139 / 189) * 51e6) / 0.8) / 5e6, 1e-8);
  });

  it('a lead that ends in a tie: Beta against Beta at 2x (non-participating) ties once the 2x converts', () => {
    // Beta 2x takes $10M below its conversion point, 50/189 x above $37.8M = $10M x 189 / 50: from there it pays
    // exactly what Beta pays (same shares). Below $5M neither pays the founders anything.
    const cmp = compareOffers(twoFounders, [beta, { ...beta, name: 'Beta 2x', liquidation: { multiple: 2 } }]);
    expect(cmp.crossovers).toEqual([]);
    expect(cmp.bestRanges.map((r) => [r.best, !!r.nothing])).toEqual([
      [null, true],
      [0, false],
      [null, false],
    ]);
    close(cmp.bestRanges[0]!.to, 5e6, 1e-8);
    close(cmp.bestRanges[1]!.to, (10e6 * 189) / 50, 1e-8);
    expect(cmp.insights.join('\n')).toContain('above $37.8M every offer pays the founders the same');
  });

  it('the same offer twice: no crossover, one tied range, no term steps', () => {
    const same = compareOffers(twoFounders, [beta, { ...beta, name: 'Beta again' }]);
    expect(same.crossovers).toEqual([]);
    expect(same.bestRanges.every((r) => r.best === null)).toBe(true);
    expect(same.termSteps[0]!.steps).toEqual([]);
  });
});

describe('compareOffers: the Venture Hacks option pool shuffle (Nivi, 2007-04-10)', () => {
  // "$2M investment on a $8M pre-money", 6M shares outstanding, "an option pool equal to 20% of the post-financing
  // fully diluted capitalization": share price $1.00, effective valuation $6M ("$6M effective valuation + $2M new
  // options + $2M cash = $10M post"). With a 10% pool: "$7M effective valuation + $1M new options + $2M cash", $1.17
  // a share ($7M / 6M shares).
  const founders: CapTableInput = { holders: [{ id: 'f', name: 'Founder', kind: 'founder', shares: 6_000_000 }], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null };
  const blue: TermSheetOffer = { name: 'Blue Shirt Capital', preMoney: 8e6, investment: 2e6, targetPoolPct: 20 };
  const plan: TermSheetOffer = { name: 'Hiring plan', preMoney: 8e6, investment: 2e6, targetPoolPct: 10 };
  const cmp = compareOffers(founders, [blue, plan]);

  it('20% pool: $1.00 a share, 2M new options, $6M effective', () => {
    const o = cmp.offers[0]!;
    close(o.pricePerShare, 1);
    close(o.poolTopUp, 2e6);
    close(o.poolTopUpValue, 2e6);
    close(o.effectivePreMoney, 6e6);
    close(o.focusPct, 60);
    close(o.focusValue, 6e6);
  });

  it('10% pool: $1.17 a share, $1M of new options, $7M effective', () => {
    const o = cmp.offers[1]!;
    close(o.pricePerShare, 7 / 6);
    expect(o.pricePerShare.toFixed(2)).toBe('1.17');
    close(o.poolTopUpValue, 1e6);
    close(o.effectivePreMoney, 7e6);
    close(o.focusPct, 70);
  });

  it('the smaller pool pays the founder more at every exit above the preference, and is the only term that differs', () => {
    expect(cmp.termSteps[0]!.steps.map((s) => s.key)).toEqual(['pool']);
    close(cmp.termSteps[0]!.steps[0]!.focusPctDelta, 10);
    expect(cmp.crossovers).toEqual([]);
    expect(cmp.bestRanges.at(-1)!.best).toBe(1);
    expect(cmp.insights.join('\n')).toContain('$6M effective');
  });
});

describe('compareOffers after the later rounds (afterLaterRounds)', () => {
  // The same two seed offers, then a Series A of $10M at $40M pre (no pool target), 1x non-participating.
  // After Acme: T = 10M / 0.65 shares (founders 65%), seed 0.2 T, pool 0.15 T; the A buys 10M / (40M / T) = T / 4.
  // A sale leaves out the unissued pool: founders own 10M / (10M + 0.2 T + T / 4) = 13/22 of the as-converted shares;
  // Acme's 2x participating seed takes $10M first and then shares; above its conversion point the A converts.
  // After Beta: T' = 10M / (139/210), seed 5/21 T', A buys T' / 4; founders own 10M / (10M + 5/21 T' + T' / 4).
  // Where both A's have converted and Beta's seed too: Acme pays 13/22 (x - 10M), Beta pays fB x; they cross at
  // x = 10M x (13/22) / (13/22 - fB).
  const cap: CapTableInput = { ...twoFounders, laterRounds: [{ name: 'Series A', preMoney: 40e6, investment: 10e6 }] };
  const T2 = 10e6 / (139 / 210);
  const fA = 13 / 22;
  const fB = 10e6 / (10e6 + (5 / 21) * T2 + T2 / 4);

  it('splits a sale after the Series A, and the crossover moves', () => {
    const cmp = compareOffers(cap, [acme, beta], { afterLaterRounds: true, exits: [100e6, 500e6] });
    expect(cmp.offers.map((o) => o.saleAfter)).toEqual(['Series A', 'Series A']);
    close(cmp.offers[0]!.saleFocusPct, (10e6 / (10e6 / 0.65 + 10e6 / 0.65 / 4)) * 100);
    // Ownership right after the seed is unchanged by the later round.
    close(cmp.offers[0]!.focusPct, 65);
    close(cmp.exits[0]!.focus[0]!, fA * 90e6);
    close(cmp.exits[0]!.focus[1]!, fB * 100e6);
    const x = (10e6 * fA) / (fA - fB);
    expect(cmp.crossovers).toHaveLength(1);
    close(cmp.crossovers[0]!.exitValue, x, 1e-8);
    expect(cmp.insights.join('\n')).toContain('after Series A');
  });

  it('agrees with the dilution path engine (computeRoundPath) at every tabled sale, on random cap tables', () => {
    const r = rng(77);
    let checked = 0;
    for (let n = 0; n < 60 && checked < 25; n++) {
      const base = randomInput(r);
      const table: CapTableInput = { ...base, laterRounds: [{ name: 'A', preMoney: 60e6, investment: 12e6, targetPoolPct: 10, liquidation: { multiple: 1, seniority: 1 } }] };
      let cmp;
      try {
        cmp = compareOffers(table, [acme, beta], { afterLaterRounds: true });
      } catch {
        continue;
      }
      if (cmp.offers.length !== 2) continue;
      checked++;
      const ids = new Set(cmp.focusIds);
      [acme, beta].forEach((o, k) => {
        const path = computeRoundPath({ ...table, round: { preMoney: o.preMoney, investment: o.investment, targetPoolPct: o.targetPoolPct, liquidation: o.liquidation }, currency: 'USD' });
        for (const e of cmp.exits) {
          const want = exitPayouts(path.final, e.exitValue).filter((p) => ids.has(p.id)).reduce((a, p) => a + p.payout, 0);
          expect(Math.abs(e.focus[k]! - want), `case ${n}`).toBeLessThanOrEqual(1e-6 * Math.max(1, e.exitValue));
        }
      });
    }
    expect(checked).toBeGreaterThanOrEqual(20);
  });

  it('no founders, after the A: "holders before the round" leaves out the seed and Series A investors', () => {
    const others: CapTableInput = { ...cap, holders: twoFounders.holders.map((h) => ({ ...h, kind: 'other' as const })) };
    const cmp = compareOffers(others, [acme, beta], { afterLaterRounds: true, exits: [100e6] });
    expect(cmp.focusLabel).toBe('Holders before the round');
    close(cmp.offers[0]!.saleFocusPct, (10e6 / (10e6 / 0.65 + 10e6 / 0.65 / 4)) * 100);
    close(cmp.exits[0]!.focus[0]!, fA * 90e6);
  });

  it('without the flag the later rounds are left out (the sale is just after the offer\'s round)', () => {
    const cmp = compareOffers(cap, [acme, beta]);
    expect(cmp.offers.map((o) => o.saleAfter)).toEqual([null, null]);
    close(cmp.crossovers[0]!.exitValue, (1e7 * 13 * 189) / 94);
  });
});

describe('compareOffers: inputs', () => {
  it('focus on one holder by name, or by id; an unknown name falls back to the founders with a warning', () => {
    const byName = compareOffers(twoFounders, [acme, beta], { focus: 'bo' });
    expect(byName.focusLabel).toBe('Bo');
    close(byName.offers[0]!.focusPct, 65 * 0.4);
    const byId = compareOffers(twoFounders, [acme, beta], { focus: 'ann' });
    close(byId.offers[1]!.focusPct, (139 / 210) * 60);
    const unknown = compareOffers(twoFounders, [acme, beta], { focus: 'Zed' });
    expect(unknown.focusLabel).toBe('Founders');
    expect(unknown.warnings.join(' ')).toContain('Zed');
  });

  it('a SAFE holder as the focus: its Safe Preferred gets each offer\'s terms', () => {
    const cap: CapTableInput = { ...twoFounders, safes: [{ id: 's1', investor: 'Angel', amount: 500_000, kind: 'post-money', cap: 10e6 }] };
    const cmp = compareOffers(cap, [acme, beta], { focus: 'Angel', exits: [6e6] });
    expect(cmp.focusLabel).toBe('Angel');
    // At $6M under Acme (2x): $10M of round preference plus the SAFE's 2 x $500K, pari passu; $6M covers 6/11 of it.
    close(cmp.exits[0]!.focus[0]!, (6e6 * 1e6) / 11e6, 1e-9);
  });

  it('no founders: the focus is everyone before the round', () => {
    const cap: CapTableInput = { ...twoFounders, holders: twoFounders.holders.map((h) => ({ ...h, kind: 'other' as const })) };
    const cmp = compareOffers(cap, [acme, beta]);
    expect(cmp.focusLabel).toBe('Holders before the round');
    close(cmp.offers[0]!.focusPct, 65);
  });

  it('an offer that cannot be priced is listed, not compared; at most four offers', () => {
    const cmp = compareOffers(twoFounders, [acme, { name: 'Broken', preMoney: 0, investment: 5e6 }, beta, beta, beta]);
    expect(cmp.errors.map((e) => e.name)).toEqual(['Broken']);
    expect(cmp.offers.map((o) => o.name)).toEqual(['Acme', 'Beta', 'Beta']);
    expect(cmp.warnings.join(' ')).toContain('first 4');
  });

  it('keeps the saved round\'s name and close date (notes accrue to it); later rounds are left out', () => {
    const r = offerRound(acme, { name: 'Seed', preMoney: 1, investment: 1, closeDate: '2027-03-01' });
    expect(r).toMatchObject({ name: 'Seed', investor: 'Acme', preMoney: 20e6, closeDate: '2027-03-01' });
    const cap = { ...twoFounders, round: { name: 'Seed', preMoney: 9e6, investment: 1e6 }, laterRounds: [{ name: 'A', preMoney: 50e6, investment: 10e6 }] };
    const cmp = compareOffers(cap, [acme, beta]);
    close(cmp.offers[0]!.focusPct, 65);
  });

  it('default exit values: 0.5x, 1x, 2x, 4x and 10x the largest post-money, to two significant digits', () => {
    const cmp = compareOffers(twoFounders, [acme, beta]);
    expect(cmp.exits.map((e) => e.exitValue)).toEqual([13e6, 25e6, 50e6, 100e6, 250e6]);
  });
});

/** The independent crossover search: a dense geometric grid of the independent waterfall, then bisection. */
function indepFocus(input: CapTableInput, focusIds: Set<string>) {
  return (x: number): number => {
    const res = indepWaterfall(scenarioOf(input, x));
    const pay = res.all[0] ?? {};
    let s = 0;
    for (const id of focusIds) s += pay[id] ?? 0;
    return s;
  };
}

describe('compareOffers against the independent waterfall, seeded random sweep', () => {
  it('120 random cap tables x 2 offers: payouts at every tabled exit and every crossover agree', () => {
    const r = rng(20261220);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
    let crossings = 0;
    let counters = 0;
    let multiples = 0;
    let cases = 0;
    for (let n = 0; n < 400 && cases < 120; n++) {
      const base = randomInput(r);
      if ((base.safes ?? []).length > 2 || base.holders.length > 6) continue;
      const offer = (): TermSheetOffer => {
        const multiple = pick([1, 1, 1, 1.5, 2, 3]);
        const participating = r() < 0.4;
        return {
          name: `O${n}`,
          preMoney: pick([4e6, 8e6, 12e6, 20e6, 30e6]),
          investment: pick([1e6, 2e6, 3e6, 5e6]),
          targetPoolPct: pick([0, 5, 10, 15, 20]),
          liquidation: { multiple, participating, participationCap: participating ? pick([0, 0, 2, 3, 4]) : 0, seniority: pick([0, 0, 1, 2]) },
        };
      };
      const offers = [offer(), offer()];
      offers.forEach((o) => {
        const cap = o.liquidation!.participationCap!;
        if (cap > 0 && cap <= o.liquidation!.multiple!) o.liquidation!.participationCap = o.liquidation!.multiple! + 1;
      });
      let cmp;
      try {
        cmp = compareOffers(base, offers);
      } catch {
        continue;
      }
      if (cmp.offers.length !== 2) continue;
      cases++;
      // The reference's own reading of an offer as the round (not offerRound): the offer's money, pool and terms.
      const inputs = offers.map((o) => ({ ...base, laterRounds: undefined, round: { preMoney: o.preMoney, investment: o.investment, targetPoolPct: o.targetPoolPct, liquidation: o.liquidation } }));
      const ids = new Set(cmp.focusIds);
      const f = inputs.map((inp) => indepFocus(inp, ids));
      // 1. Tabled exits.
      for (const e of cmp.exits) {
        f.forEach((fi, k) => {
          const want = fi(e.exitValue);
          expect(Math.abs(e.focus[k]! - want), `seed case ${n}, offer ${k}, exit ${e.exitValue}`).toBeLessThanOrEqual(1e-6 * Math.max(1, e.exitValue));
        });
      }
      // 2. Crossovers: scan the difference on a dense grid up to 4x the engine's own scan ceiling, bisect each sign change.
      const d = (x: number) => f[0]!(x) - f[1]!(x);
      const tol = (x: number) => 1e-6 * Math.max(1, x);
      const top = 4 * Math.max(...cmp.offers.map((o) => Math.max(o.postMoney, o.totalPreference))) * 64;
      const grid: number[] = [];
      for (let k = 0; k <= 1500; k++) grid.push(1e4 * (top / 1e4) ** (k / 1500));
      const found: number[] = [];
      let lead = 0;
      let lastX = 0;
      for (const x of grid) {
        const v = d(x);
        const s = Math.abs(v) <= tol(x) ? 0 : Math.sign(v);
        if (s !== 0 && lead !== 0 && s !== lead) {
          let lo = lastX;
          let hi = x;
          // The root itself: the raw sign, no tie band (a band shifts the root by band / slope).
          for (let it = 0; it < 80; it++) {
            const mid = (lo + hi) / 2;
            if (Math.sign(d(mid)) === lead) lo = mid;
            else hi = mid;
          }
          found.push((lo + hi) / 2);
        }
        if (s !== 0) {
          lead = s;
          lastX = x;
        }
      }
      const engine = cmp.crossovers.map((c) => c.exitValue).filter((x) => x <= top);
      expect(engine.length, `seed case ${n}: crossovers ${engine} vs ${found}`).toBe(found.length);
      engine.forEach((x, k) => expect(Math.abs(x - found[k]!), `seed case ${n}`).toBeLessThanOrEqual(1e-5 * x + 1));
      crossings += found.length;
      // Best-offer ranges: inside each finite range (away from its ends) the independent waterfall agrees on the leader.
      for (const range of cmp.bestRanges.filter((x) => Number.isFinite(x.to) && x.to - x.from > 1e-4 * x.to)) {
        for (const t of [0.25, 0.5, 0.75]) {
          const x = range.from + t * (range.to - range.from);
          const v = f.map((fi) => fi(x));
          const gap = v[0]! - v[1]!;
          if (range.best === null) expect(Math.abs(gap), `seed case ${n}: tie at ${x}`).toBeLessThanOrEqual(1e-6 * Math.max(1, x));
          else expect(range.best === 0 ? gap : -gap, `seed case ${n}: leader at ${x}`).toBeGreaterThan(0);
        }
      }
      // 4. Counter-offers: at the solved pre-money the independent waterfall pays the focus the target, and a
      // pre-money 0.1% lower pays less (the smallest such pre-money, within the bisection's precision).
      for (const k of cmp.counters) {
        if (k.preMoney === null) continue;
        const o = offers[k.offer]!;
        const at = (pre: number) => indepFocus({ ...inputs[k.offer]!, round: { ...inputs[k.offer]!.round, preMoney: pre } }, ids)(k.exitValue);
        expect(Math.abs(at(k.preMoney) - k.target), `seed case ${n}: counter for ${o.name}`).toBeLessThanOrEqual(1e-6 * k.exitValue);
        if (k.preMoney > o.preMoney * 1.001) expect(at(k.preMoney * 0.999)).toBeLessThan(k.target);
        counters++;
      }
      // The multiple lever: at the solved multiple the reference pays the target; 0.1% higher (by at least 0.001x) pays less.
      for (const k of cmp.counters) {
        if (k.multiple === null) continue;
        const inp = inputs[k.offer]!;
        const at = (m: number) => indepFocus({ ...inp, round: { ...inp.round, liquidation: { ...inp.round.liquidation, multiple: m } } }, ids)(k.exitValue);
        const now = offers[k.offer]!.liquidation!.multiple!;
        expect(at(k.multiple), `seed case ${n}: multiple for ${offers[k.offer]!.name}`).toBeGreaterThanOrEqual(k.target - 1e-6 * k.exitValue);
        const up = Math.max(k.multiple * 1.001, k.multiple + 0.001);
        if (up < now) expect(at(up)).toBeLessThan(k.target + 1e-6 * k.exitValue);
        multiples++;
      }
      // 3. The engine's own payouts agree at each crossover: the two offers pay the focus the same there.
      for (const c of cmp.crossovers) {
        const p = [0, 1].map((k) => {
          const res = computeCapTable({ ...inputs[k]!, currency: 'USD' });
          return exitPayouts(res, c.exitValue).filter((x) => ids.has(x.id)).reduce((a, x) => a + x.payout, 0);
        });
        expect(Math.abs(p[0]! - p[1]!)).toBeLessThanOrEqual(1e-6 * c.exitValue + 1e-3);
      }
    }
    expect(cases).toBeGreaterThanOrEqual(100);
    // The sweep must contain real crossovers to mean anything.
    expect(crossings).toBeGreaterThanOrEqual(20);
    expect(counters).toBeGreaterThanOrEqual(50);
    expect(multiples).toBeGreaterThanOrEqual(15);
  });
});
