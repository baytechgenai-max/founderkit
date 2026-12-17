/**
 * The cap table engine against a second, independent engine: @1984vc/cap-table 0.4.0 (npm, MIT), the
 * library behind 1984 Ventures' free cap table worksheet. Other people wrote it from the YC safe
 * definitions, with its own solver (a search over share totals, not FounderKit's fixed-point
 * iteration); neither codebase was consulted for the other. `fixtures/ref-1984vc.json` holds 250
 * seeded scenarios (post-money and pre-money SAFEs with caps and discounts, uncapped discount SAFEs, a
 * priced round with a pool target) and that library's answers, with its rounding turned off so both
 * engines keep the math exact. The library is not a dependency of this repository; regenerate the
 * file with `fixtures/gen-ref-1984vc.mjs` (instructions at its top).
 *
 * Each scenario also has 1 to 3 later rounds, which that library computes by starting each round from
 * the shares the round before left (as its README says to); FounderKit's dilution path
 * (`computeRoundPath`) must give the same prices, pool top-ups and share totals.
 *
 * The comparison is to 1 part in 10^9: two exact engines that read the safe the same way agree to
 * float noise, and a different reading (the old pre-money rule, the pool top-up on the wrong side, a
 * discount applied to the wrong price) moves these numbers by whole percents.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath } from '../src/index';

interface Scenario {
  input: {
    founders: number;
    granted: number;
    unused: number;
    safes: Array<{ investor: string; amount: number; kind: 'post' | 'pre'; cap: number; discountPct: number }>;
    round: { preMoney: number; investment: number; targetPoolPct: number };
    later: Array<{ name: string; preMoney: number; investment: number; targetPoolPct: number }>;
  };
  ref: {
    pps: number;
    safeShares: number[];
    safePps: number[];
    controlling: string[];
    seriesShares: number;
    additionalOptions: number;
    totalShares: number;
    later: Array<{ pps: number; seriesShares: number; additionalOptions: number; totalShares: number }>;
  };
}

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ref-1984vc.json', import.meta.url), 'utf8')) as { source: string; scenarios: Scenario[] };
const BASIS: Record<string, string> = { 'post-money-cap': 'cap', 'pre-money-cap': 'cap', discount: 'discount', round: 'round' };
const REL = 1e-9;

describe('cap table against @1984vc/cap-table (independent engine, 250 scenarios)', () => {
  it('has the scenarios it claims, exact, with pre-money SAFEs, discounts and caps all represented', () => {
    expect(fixture.source).toContain('rounding turned off');
    expect(fixture.scenarios).toHaveLength(250);
    const terms = new Set(fixture.scenarios.flatMap((s) => s.ref.controlling));
    expect([...terms].sort()).toEqual(['discount', 'post-money-cap', 'pre-money-cap', 'round']);
    expect(fixture.scenarios.filter((s) => s.input.safes.some((x) => x.kind === 'pre')).length).toBeGreaterThan(100);
  });

  it('agrees to 1 part in 10^9 on the round price, every SAFE, the new investors, the pool and ownership', () => {
    let safesCompared = 0;
    for (const [n, { input, ref }] of fixture.scenarios.entries()) {
      const r = computeCapTable({
        holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: input.founders }],
        optionsGranted: input.granted,
        optionPoolAvailable: input.unused,
        safes: input.safes.map((s, i) => ({ id: `s${i}`, investor: s.investor, amount: s.amount, kind: s.kind === 'pre' ? 'pre-money' : 'post-money', cap: s.cap, discountPct: s.discountPct })),
        round: input.round,
      });
      const close = (actual: number, expected: number, what: string): void => {
        expect(Math.abs(actual - expected), `scenario ${n}: ${what} ${actual} vs ${expected}`).toBeLessThanOrEqual(REL * Math.max(1, Math.abs(expected)));
      };
      close(r.pricePerShare!, ref.pps, 'round price');
      r.safeConversions.forEach((c, i) => {
        close(c.shares, ref.safeShares[i]!, `SAFE ${i + 1} shares`);
        close(c.price!, ref.safePps[i]!, `SAFE ${i + 1} price`);
        // Which price a SAFE converts at; at an exact tie either name is right.
        if (c.basis !== BASIS[ref.controlling[i]!]) expect(Math.abs(c.price! - r.pricePerShare!) / r.pricePerShare!, `scenario ${n}: SAFE ${i + 1} basis`).toBeLessThan(REL);
        safesCompared++;
      });
      close(r.newInvestorShares, ref.seriesShares, 'new investor shares');
      close(r.poolTopUp, ref.additionalOptions, 'pool top-up');
      close(r.totalAfter, ref.totalShares, 'total shares');
      close(r.founderPctAfter, (input.founders / ref.totalShares) * 100, 'founder %');
    }
    expect(safesCompared).toBeGreaterThan(400);
  });

  it('agrees on every later round of the dilution path (510 rounds after the first)', () => {
    let rounds = 0;
    for (const [n, { input, ref }] of fixture.scenarios.entries()) {
      const path = computeRoundPath({
        holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: input.founders }],
        optionsGranted: input.granted,
        optionPoolAvailable: input.unused,
        safes: input.safes.map((s, i) => ({ id: `s${i}`, investor: s.investor, amount: s.amount, kind: s.kind === 'pre' ? 'pre-money' : 'post-money', cap: s.cap, discountPct: s.discountPct })),
        round: input.round,
        laterRounds: input.later,
      });
      ref.later.forEach((want, i) => {
        const stage = path.stages[i + 2]!;
        const close = (actual: number, expected: number, what: string): void => {
          expect(Math.abs(actual - expected), `scenario ${n}, ${stage.label}: ${what} ${actual} vs ${expected}`).toBeLessThanOrEqual(REL * Math.max(1, Math.abs(expected)));
        };
        close(stage.pricePerShare!, want.pps, 'price');
        close(stage.poolTopUp, want.additionalOptions, 'pool top-up');
        close(stage.totalShares, want.totalShares, 'total shares');
        close(stage.holders.find((h) => h.id === `round-${i + 2}`)!.shares, want.seriesShares, 'new investor shares');
        close(stage.founderPct, (input.founders / want.totalShares) * 100, 'founder %');
        rounds++;
      });
    }
    expect(rounds).toBe(fixture.scenarios.reduce((a, s) => a + s.ref.later.length, 0));
  });
});
