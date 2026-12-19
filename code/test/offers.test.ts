/**
 * Term sheet comparison (`compareOffers`): hand-computed cases with exact fractions, the Venture Hacks option pool
 * shuffle example, and a seeded sweep against the independent waterfall of the 2026-12-15 review
 * (`review/indep-waterfall.ts`, which shares no code with the engine) with its own crossover search.
 */
import { describe, expect, it } from 'vitest';
import { compareOffers, offerRound, type TermSheetOffer } from '../src/offers';
import { computeCapTable, exitPayouts, type CapTableInput } from '../src/captable';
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
  });
});
