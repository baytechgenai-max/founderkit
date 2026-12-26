/**
 * Multi-round forecast (2026-12-24, round 32): where ownership goes across several future priced rounds, on the
 * sample company. Every number below is worked out by hand in the comment next to it from the terms alone (the
 * same priced-round model as `computeCapTable` / `computeRoundPath`).
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, roundScenarios, type CapTableInput } from '../src/captable';
import { computeRoundPath, MAX_ROUND_FORECAST_POOL_PCT, MAX_ROUND_FORECAST_ROUNDS, roundForecast, type RoundForecastRound } from '../src/rounds';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
const holder = (r: RoundForecastRound, name: string) => {
  const h = r.holders.find((x) => x.holder === name);
  if (!h) throw new Error(`no holder ${name}`);
  return h;
};

/**
 * The bundled sample company (data/sample-workspace.json):
 * - Maya (CEO) 4,500,000 and Jonas (CTO) 3,500,000 common; Advisors 100,000 common: issued 8,100,000.
 * - Options granted 600,000 and an unissued option pool of 400,000: pre-round fully diluted S = 9,100,000.
 * - Cedar Angels: $500,000 post-money SAFE at an $8,000,000 cap = 1/16 of the Company Capitalization.
 * - Harbor Capital: $1,000,000 post-money SAFE at a $12,000,000 cap (1/12) with a 20% discount.
 * - A saved Series A ($6M at $24M pre, 10% pool) that the forecast replaces.
 */
const sample: CapTableInput = {
  holders: [
    { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
    { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
    { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
  ],
  optionsGranted: 600_000,
  optionPoolAvailable: 400_000,
  safes: [
    { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
    { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
  ],
  round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
};

describe('round forecast on the sample company: $6M at $24M pre, then $10M at $40M pre', () => {
  const forecast = roundForecast(sample, {
    rounds: [
      { preMoney: 24_000_000, raise: 6_000_000, investor: 'Seed Ventures' },
      { preMoney: 40_000_000, raise: 10_000_000, investor: 'Growth Ventures' },
    ],
  });
  const [r1, r2] = forecast.rounds;

  it('prices round 1 on the pre-round fully diluted shares (the same priced round as computeCapTable)', () => {
    // Both SAFEs convert at their caps (round 1 prices above Harbor's discount price):
    // C = 9,100,000 + C/16 + C/12 = 9,100,000 + 7C/48, so C = 9,100,000 x 48 / 41 = 10,653,658.54.
    // Cedar = C/16 = 665,853.66; Harbor = C/12 = 887,804.88. Pre-money fully diluted = 10,653,658.54.
    // price 1 = 24,000,000 / 10,653,658.54 = 2.25274725; new shares 1 = 6,000,000 / price = 2,663,414.63;
    // post-money 1 = 30,000,000; post-round fully diluted = 13,317,073.17.
    expect(r1!.preMoney).toBe(24_000_000);
    expect(r1!.raise).toBe(6_000_000);
    expect(r1!.postMoney).toBe(30_000_000);
    near(r1!.pricePerShare, 2.25274725, 'price 1', 1e-6);
    near(r1!.newShares, 2_663_414.63, 'new shares 1', 0.01);
  });

  it('compounds round 2 on the shares round 1 leaves: price 2 = $40M / 13,317,073.17', () => {
    // Round 2 pre-money fully diluted = round 1 post-round shares = 13,317,073.17.
    // price 2 = 40,000,000 / 13,317,073.17 = 3.00366300; new shares 2 = 10,000,000 / price = 3,329,268.29;
    // post-money 2 = 50,000,000; post-round fully diluted = 16,646,341.46.
    expect(r2!.preMoney).toBe(40_000_000);
    expect(r2!.raise).toBe(10_000_000);
    expect(r2!.postMoney).toBe(50_000_000);
    near(r2!.pricePerShare, 3.003663, 'price 2', 1e-6);
    near(r2!.newShares, 3_329_268.29, 'new shares 2', 0.01);
    // The price is built on the post-round-1 shares, not on round 1's pre-money shares.
    near(r2!.pricePerShare, 40_000_000 / (10_653_658.54 + 2_663_414.63), 'price 2 on post-round-1 shares', 1e-5);
    expect(r2!.pricePerShare).not.toBeCloseTo(40_000_000 / 10_653_658.54, 1);
  });

  it('dilutes every holder through both rounds: ownership after round 1', () => {
    // Round 1 after (13,317,073.17 shares): Maya 4.5M = 33.7912%, Jonas 3.5M = 26.2821%, Advisors 0.7509%,
    // options 600k = 4.5055%, pool 400k = 3.0037%, Cedar 665,853.66 = 5%, Harbor 887,804.88 = 6.6667%,
    // Seed Ventures 2,663,414.63 = 20%.
    near(holder(r1!, 'Maya (CEO)').before, 49.4505, 'Maya before round 1', 1e-4);
    near(holder(r1!, 'Maya (CEO)').after, 33.7912, 'Maya after round 1', 1e-4);
    near(holder(r1!, 'Jonas (CTO)').before, 38.4615, 'Jonas before round 1', 1e-4);
    near(holder(r1!, 'Jonas (CTO)').after, 26.2821, 'Jonas after round 1', 1e-4);
    near(holder(r1!, 'Advisors').after, 0.7509, 'Advisors after round 1', 1e-4);
    near(holder(r1!, 'Options granted').after, 4.5055, 'options after round 1', 1e-4);
    near(holder(r1!, 'Option pool (unissued)').after, 3.0037, 'pool after round 1', 1e-4);
    near(holder(r1!, 'Cedar Angels').after, 5, 'Cedar after round 1', 1e-4);
    near(holder(r1!, 'Harbor Capital').after, 6.6667, 'Harbor after round 1', 1e-4);
    near(holder(r1!, 'Seed Ventures').after, 20, 'Seed Ventures after round 1', 1e-4);
    expect(holder(r1!, 'Seed Ventures').before).toBe(0);
    expect(r1!.holders[r1!.holders.length - 1]!.holder).toBe('Seed Ventures');
  });

  it('dilutes every holder again in round 2: 16,646,341.46 shares, Growth Ventures 20%', () => {
    // Round 2 after (16,646,341.46 shares): Maya 27.0330%, Jonas 21.0256%, Advisors 0.6007%,
    // options 3.6044%, pool 2.4029%, Cedar 4%, Harbor 5.3333%, Seed Ventures 16%, Growth Ventures 20%.
    near(holder(r2!, 'Maya (CEO)').before, 33.7912, 'Maya before round 2', 1e-4);
    near(holder(r2!, 'Maya (CEO)').after, 27.033, 'Maya after round 2', 1e-4);
    near(holder(r2!, 'Jonas (CTO)').before, 26.2821, 'Jonas before round 2', 1e-4);
    near(holder(r2!, 'Jonas (CTO)').after, 21.0256, 'Jonas after round 2', 1e-4);
    near(holder(r2!, 'Advisors').after, 0.6007, 'Advisors after round 2', 1e-4);
    near(holder(r2!, 'Options granted').after, 3.6044, 'options after round 2', 1e-4);
    near(holder(r2!, 'Option pool (unissued)').after, 2.4029, 'pool after round 2', 1e-4);
    near(holder(r2!, 'Cedar Angels').after, 4, 'Cedar after round 2', 1e-4);
    near(holder(r2!, 'Harbor Capital').after, 5.3333, 'Harbor after round 2', 1e-4);
    near(holder(r2!, 'Seed Ventures').before, 20, 'Seed Ventures before round 2', 1e-4);
    near(holder(r2!, 'Seed Ventures').after, 16, 'Seed Ventures after round 2', 1e-4);
    near(holder(r2!, 'Growth Ventures').after, 20, 'Growth Ventures after round 2', 1e-4);
    expect(holder(r2!, 'Growth Ventures').before).toBe(0);
    expect(r2!.holders[r2!.holders.length - 1]!.holder).toBe('Growth Ventures');
  });

  it('adds up to 100% after each round and includes the pool and both new investors', () => {
    for (const r of forecast.rounds) {
      near(r.holders.reduce((a, h) => a + h.after, 0), 100, `after sum at ${r.preMoney}`, 1e-6);
      near(r.holders.reduce((a, h) => a + h.before, 0), 100, `before sum at ${r.preMoney}`, 1e-6);
      expect(r.holders.some((h) => h.holder === 'Option pool (unissued)')).toBe(true);
    }
    expect(r1!.holders.some((h) => h.holder === 'Seed Ventures')).toBe(true);
    expect(r2!.holders.some((h) => h.holder === 'Seed Ventures')).toBe(true);
    expect(r2!.holders.some((h) => h.holder === 'Growth Ventures')).toBe(true);
    for (const r of forecast.rounds) for (const h of r.holders) expect(Object.keys(h).sort()).toEqual(['after', 'before', 'holder']);
  });

  it('reports the founders\' total dilution from today to the last round', () => {
    // Founders today: (4.5M + 3.5M) / 9.1M = 87.9121%. After round 2: 8M / 16,646,341.46 = 48.0586%.
    // Down 39.8535 points; relative dilution 1 - 48.0586 / 87.9121 = 45.3333% (9.1M / 16,646,341.46).
    near(forecast.founderPctBefore, 87.9121, 'founders before', 1e-4);
    near(forecast.founderPctAfter, 48.0586, 'founders after', 1e-4);
    near(forecast.founderDilutionPoints, 39.8535, 'points', 1e-4);
    near(forecast.founderDilutionPct, 45.3333, 'relative dilution', 1e-4);
  });
});

describe('round forecast reuses the existing priced-round model', () => {
  it('a single round matches round_scenarios exactly (with and without poolPct and investor)', () => {
    const cases = [
      { raise: 6_000_000, preMoneys: [24_000_000] },
      { raise: 6_000_000, preMoneys: [24_000_000], poolPct: 10, investor: 'Acme Ventures' },
      { raise: 6_000_000, preMoneys: [12_000_000] },
    ];
    for (const c of cases) {
      const [scenario] = roundScenarios(sample, c);
      const forecast = roundForecast(sample, {
        rounds: [{ preMoney: c.preMoneys[0]!, raise: c.raise, ...(c.poolPct !== undefined ? { poolPct: c.poolPct } : {}), ...(c.investor ? { investor: c.investor } : {}) }],
      });
      // `raise` is the forecast's own field; every other number and every holder matches the scenario exactly.
      const { raise: _raise, ...rest } = forecast.rounds[0]!;
      expect(rest).toEqual(scenario);
    }
  });

  it('a single round equals computeCapTable with the same priced round; the saved pool target is not inherited', () => {
    const { round: _saved, laterRounds: _later, offers: _offers, secondaries: _secondaries, ...base } = sample;
    for (const preMoney of [12_000_000, 24_000_000, 48_000_000]) {
      const [r] = roundForecast(sample, { rounds: [{ preMoney, raise: 6_000_000 }] }).rounds;
      const direct = computeCapTable({ ...base, round: { name: 'New round', investor: 'New investor', preMoney, investment: 6_000_000 } });
      expect(r!.pricePerShare).toBe(direct.pricePerShare);
      expect(r!.postMoney).toBe(direct.postMoney);
      expect(r!.newShares).toBe(direct.newInvestorShares);
      expect(r!.holders.map((h) => [h.before, h.after])).toEqual(direct.rows.map((row) => [row.pctBefore, row.pctAfter]));
    }
    // Without poolPct the pool stays at 400,000 shares (3.0037% after round 1), not the saved Series A's 10%.
    const [r] = roundForecast(sample, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] }).rounds;
    near(holder(r!, 'Option pool (unissued)').after, 3.0037, 'pool unchanged', 1e-4);
    expect(sample.round?.targetPoolPct).toBe(10);
  });

  it('poolPct sizes the pool in that round and round 2 compounds on the topped-up shares', () => {
    // Round 1: $6M at $24M pre with a 10% pool target (the saved Series A numbers):
    // C = 10,653,658.54, pre-money fully diluted (C + T) = (C - 400,000) / 0.875 = 11,718,466.90,
    // T = 1,064,808.36, pool after = 1,464,808.36; price 1 = 24,000,000 / 11,718,466.90 = 2.04804948;
    // new shares 1 = 2,929,616.72; post-round shares = 14,648,083.62.
    // Maya 4.5M = 30.7207%, Jonas 3.5M = 23.8939%, Advisors 0.6827%, options 4.0961%, Cedar 4.5457%,
    // Harbor 6.0609%, pool 10%, new investor 20%.
    // Round 2: $10M at $50M pre: price 2 = 50,000,000 / 14,648,083.62 = 3.41341579;
    // new shares 2 = 2,929,616.72; post-round shares = 17,577,700.35; each holder keeps 5/6 of its stake:
    // Maya 25.6006%, Jonas 19.9116%, Advisors 0.5689%, options 3.4134%, Cedar 3.7881%, Harbor 5.0507%,
    // pool 8.3333%, Round 1 investor 16.6667%, Round 2 investor 16.6667%.
    const forecast = roundForecast(sample, {
      rounds: [
        { preMoney: 24_000_000, raise: 6_000_000, poolPct: 10 },
        { preMoney: 50_000_000, raise: 10_000_000 },
      ],
    });
    const [r1, r2] = forecast.rounds;
    near(r1!.pricePerShare, 2.04804948, 'price 1', 1e-6);
    near(r1!.newShares, 2_929_616.72, 'new shares 1', 0.01);
    near(holder(r1!, 'Option pool (unissued)').after, 10, 'pool after round 1', 1e-4);
    near(holder(r1!, 'Maya (CEO)').after, 30.7207, 'Maya after round 1', 1e-4);
    near(holder(r1!, 'Jonas (CTO)').after, 23.8939, 'Jonas after round 1', 1e-4);
    near(holder(r1!, 'Cedar Angels').after, 4.5457, 'Cedar after round 1', 1e-4);
    near(holder(r1!, 'Harbor Capital').after, 6.0609, 'Harbor after round 1', 1e-4);
    near(holder(r1!, 'Round 1 investor').after, 20, 'Round 1 investor', 1e-4);
    near(r2!.pricePerShare, 3.41341579, 'price 2', 1e-6);
    near(r2!.newShares, 2_929_616.72, 'new shares 2', 0.01);
    near(holder(r2!, 'Maya (CEO)').after, 25.6006, 'Maya after round 2', 1e-4);
    near(holder(r2!, 'Jonas (CTO)').after, 19.9116, 'Jonas after round 2', 1e-4);
    near(holder(r2!, 'Option pool (unissued)').after, 8.3333, 'pool after round 2', 1e-4);
    near(holder(r2!, 'Round 1 investor').after, 16.6667, 'Round 1 investor after round 2', 1e-4);
    near(holder(r2!, 'Round 2 investor').after, 16.6667, 'Round 2 investor after round 2', 1e-4);
    near(r2!.holders.reduce((a, h) => a + h.after, 0), 100, 'sum after round 2', 1e-6);
  });

  it('poolPct 0 is the same as leaving it out; poolPct 30 is accepted; a missing pool shows 0%', () => {
    const absent = roundForecast(sample, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] });
    const zero = roundForecast(sample, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 0 }] });
    expect(zero.rounds).toEqual(absent.rounds);
    const [max] = roundForecast(sample, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: MAX_ROUND_FORECAST_POOL_PCT }] }).rounds;
    near(holder(max!, 'Option pool (unissued)').after, 30, 'pool at 30%', 1e-4);
    const plain: CapTableInput = { holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }] };
    // Round 1: $1M at $4M pre: price 4, 250,000 new shares, total 1,250,000; Alice 80%, new investor 20%.
    // Round 2: $1M at $5M pre: price 5,000,000 / 1,250,000 = 4, 250,000 new shares, total 1,500,000;
    // Alice 1M / 1.5M = 66.6667%, Round 1 investor 16.6667%, Round 2 investor 16.6667%, pool 0%.
    const f = roundForecast(plain, { rounds: [{ preMoney: 4_000_000, raise: 1_000_000 }, { preMoney: 5_000_000, raise: 1_000_000 }] });
    expect(f.rounds[0]!.holders).toEqual([
      { holder: 'Alice', before: 100, after: 80 },
      { holder: 'Option pool (unissued)', before: 0, after: 0 },
      { holder: 'Round 1 investor', before: 0, after: 20 },
    ]);
    near(holder(f.rounds[1]!, 'Alice').after, 66.6667, 'Alice after round 2', 1e-4);
    near(holder(f.rounds[1]!, 'Option pool (unissued)').after, 0, 'pool 0', 1e-9);
    expect(f.rounds[1]!.holders[f.rounds[1]!.holders.length - 1]!.holder).toBe('Round 2 investor');
    near(f.founderPctBefore, 100, 'founder before', 1e-9);
    near(f.founderPctAfter, 66.6667, 'founder after', 1e-4);
  });

  it('names each round\'s new money: default "New investor" for one round, "Round N investor" for several; investor is trimmed', () => {
    const one = roundForecast(sample, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] }).rounds[0]!;
    expect(one.holders[one.holders.length - 1]!.holder).toBe('New investor');
    const two = roundForecast(sample, {
      rounds: [
        { preMoney: 24_000_000, raise: 6_000_000, investor: '  Acme Ventures ' },
        { preMoney: 40_000_000, raise: 10_000_000 },
      ],
    }).rounds;
    expect(two[0]!.holders[two[0]!.holders.length - 1]!.holder).toBe('Acme Ventures');
    expect(two[1]!.holders.some((h) => h.holder === 'Acme Ventures')).toBe(true);
    expect(two[1]!.holders[two[1]!.holders.length - 1]!.holder).toBe('Round 2 investor');
    expect(two[1]!.holders.some((h) => h.holder === 'Round 1 investor')).toBe(false);
  });

  it('replaces a saved priced round and saved later rounds; the input is not mutated; offers and secondaries are left out', () => {
    const withSaved: CapTableInput = {
      ...sample,
      laterRounds: [{ name: 'Saved B', preMoney: 90_000_000, investment: 20_000_000 }],
      offers: [{ name: 'Offer', preMoney: 20_000_000, investment: 5_000_000 }],
    };
    const forecast = roundForecast(withSaved, {
      rounds: [
        { preMoney: 24_000_000, raise: 6_000_000 },
        { preMoney: 40_000_000, raise: 10_000_000 },
      ],
    });
    expect(forecast.rounds).toHaveLength(2);
    expect(forecast.rounds[0]!.preMoney).toBe(24_000_000);
    expect(forecast.rounds[1]!.preMoney).toBe(40_000_000);
    expect(forecast.rounds[1]!.pricePerShare).toBeCloseTo(40_000_000 / 13_317_073.17, 6);
    expect(withSaved.round?.targetPoolPct).toBe(10);
    expect(withSaved.laterRounds).toHaveLength(1);
    expect(withSaved.offers).toHaveLength(1);
  });

  it('accepts five rounds and compounds each on the last', () => {
    // Plain company: Alice 1,000,000 shares, no pool. Each round: $1M at $4M pre -> new shares = 1,000,000 x 1/4
    // of the shares entering the round; total shares grow x 1.25 each round: 1M, 1.25M, 1.5625M, 1.953125M,
    // 2.44140625M, 3.0517578125M. Alice after 5 rounds: 1M / 3.0517578125M = 32.768%.
    const plain: CapTableInput = { holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }] };
    const f = roundForecast(plain, { rounds: new Array(MAX_ROUND_FORECAST_ROUNDS).fill({ preMoney: 4_000_000, raise: 1_000_000 }) });
    expect(f.rounds).toHaveLength(MAX_ROUND_FORECAST_ROUNDS);
    near(f.rounds[0]!.newShares, 250_000, 'new shares 1', 1e-6);
    near(f.rounds[1]!.newShares, 312_500, 'new shares 2', 1e-6);
    near(f.rounds[4]!.pricePerShare, 4_000_000 / 2_441_406.25, 'price 5', 1e-6);
    near(holder(f.rounds[4]!, 'Alice').after, 32.768, 'Alice after 5 rounds', 1e-4);
    near(f.founderDilutionPct, 67.232, 'relative dilution', 1e-3);
  });

  it('a round priced below the previous one still prices (down round) and reports the warning', () => {
    // Round 1: $1M at $4M pre (price 4, 250k new shares, 1.25M total). Round 2: $1M at $2M pre:
    // price = 2,000,000 / 1,250,000 = 1.6; new shares = 625,000; total 1,875,000.
    // Alice 1M / 1.875M = 53.3333%; Round 1 investor 250k / 1.875M = 13.3333%; Round 2 investor 33.3333%.
    const plain: CapTableInput = { holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }] };
    const f = roundForecast(plain, { rounds: [{ preMoney: 4_000_000, raise: 1_000_000 }, { preMoney: 2_000_000, raise: 1_000_000 }] });
    near(f.rounds[1]!.pricePerShare, 1.6, 'price 2', 1e-9);
    near(f.rounds[1]!.newShares, 625_000, 'new shares 2', 1e-6);
    near(holder(f.rounds[1]!, 'Alice').after, 53.3333, 'Alice', 1e-4);
    near(holder(f.rounds[1]!, 'Round 2 investor').after, 33.3333, 'round 2 investor', 1e-4);
    expect(f.warnings.some((w) => w.includes('down round'))).toBe(true);
  });

  it('an empty cap table cannot be priced', () => {
    expect(() => roundForecast({ holders: [] }, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] })).toThrow();
  });
});

describe('round forecast validation', () => {
  const ok = { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] };
  const err = (opts: Record<string, unknown>) => {
    try {
      roundForecast(sample, opts as never);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    throw new Error('expected roundForecast to throw');
  };

  it('accepts 1 to 5 rounds', () => {
    expect(roundForecast(sample, { rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }] }).rounds).toHaveLength(1);
    expect(roundForecast(sample, { rounds: new Array(MAX_ROUND_FORECAST_ROUNDS).fill({ preMoney: 24_000_000, raise: 6_000_000 }) }).rounds).toHaveLength(MAX_ROUND_FORECAST_ROUNDS);
  });

  it('refuses an empty or oversized rounds list, naming the limit', () => {
    expect(err({ rounds: [] })).toBe('Pass at least one future priced round (1 to 5 rounds).');
    expect(err({ rounds: undefined })).toBe('Pass at least one future priced round (1 to 5 rounds).');
    expect(err({ rounds: 'nope' })).toBe('Pass at least one future priced round (1 to 5 rounds).');
    expect(err({ rounds: new Array(MAX_ROUND_FORECAST_ROUNDS + 1).fill({ preMoney: 24_000_000, raise: 6_000_000 }) })).toBe('At most 5 future rounds can be forecast at once (got 6).');
  });

  it('refuses a round that is not an object, with its index', () => {
    expect(err({ rounds: [null] })).toBe('rounds[0] must be an object with preMoney and raise.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }, 'x'] })).toBe('rounds[1] must be an object with preMoney and raise.');
    expect(err({ rounds: [[24_000_000, 6_000_000]] })).toBe('rounds[0] must be an object with preMoney and raise.');
  });

  it('refuses a preMoney or raise that is not a positive finite number, with the index and field', () => {
    expect(err({ rounds: [{ preMoney: 0, raise: 6_000_000 }] })).toBe('rounds[0].preMoney must be a positive number (more than 0 and finite); got 0.');
    expect(err({ rounds: [{ preMoney: -1, raise: 6_000_000 }] })).toBe('rounds[0].preMoney must be a positive number (more than 0 and finite); got -1.');
    expect(err({ rounds: [{ preMoney: Number.NaN, raise: 6_000_000 }] })).toBe('rounds[0].preMoney must be a positive number (more than 0 and finite); got NaN.');
    expect(err({ rounds: [{ preMoney: Number.POSITIVE_INFINITY, raise: 6_000_000 }] })).toBe('rounds[0].preMoney must be a positive number (more than 0 and finite); got Infinity.');
    expect(err({ rounds: [{ preMoney: '24', raise: 6_000_000 }] })).toBe('rounds[0].preMoney must be a positive number (more than 0 and finite); got 24.');
    expect(err({ rounds: [{ raise: 6_000_000 }] })).toContain('rounds[0].preMoney must be a positive number');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 0 }] })).toBe('rounds[0].raise must be a positive number (more than 0 and finite); got 0.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: -5 }] })).toBe('rounds[0].raise must be a positive number (more than 0 and finite); got -5.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: Number.NaN }] })).toBe('rounds[0].raise must be a positive number (more than 0 and finite); got NaN.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: Number.POSITIVE_INFINITY }] })).toBe('rounds[0].raise must be a positive number (more than 0 and finite); got Infinity.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: '6000000' }] })).toBe('rounds[0].raise must be a positive number (more than 0 and finite); got 6000000.');
    expect(err({ rounds: [{ preMoney: 24_000_000 }] })).toContain('rounds[0].raise must be a positive number');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }, { preMoney: 40_000_000, raise: -1 }] })).toBe('rounds[1].raise must be a positive number (more than 0 and finite); got -1.');
  });

  it('refuses poolPct outside 0 to 30 or not a number, and an empty investor name', () => {
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: -1 }] })).toBe('rounds[0].poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got -1.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: 31 }] })).toBe('rounds[0].poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got 31.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: Number.NaN }] })).toContain('rounds[0].poolPct must be a number from 0 to 30');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, poolPct: '10' }] })).toBe('rounds[0].poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got 10.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000 }, { preMoney: 40_000_000, raise: 10_000_000, poolPct: 30.1 }] })).toBe('rounds[1].poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got 30.1.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investor: '' }] })).toBe('rounds[0].investor must be a non-empty name when given.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investor: '   ' }] })).toBe('rounds[0].investor must be a non-empty name when given.');
    expect(err({ rounds: [{ preMoney: 24_000_000, raise: 6_000_000, investor: 7 }] })).toBe('rounds[0].investor must be a non-empty name when given.');
  });
});

describe('the price step between rounds at nonsense inputs', () => {
  it('caps the step from the prior round at over 1,000x instead of printing 12 digits', () => {
    // Seed $1M at $10M pre on 1M shares (about $9.09 a share), then Series A $1 at $1T pre: the
    // price jumps to about $909,091, a step of about 100,000x on Seed.
    const path = computeRoundPath({
      holders: [{ name: 'Ada', kind: 'founder', shares: 1_000_000 }],
      round: { name: 'Seed', investor: 'Lead', preMoney: 10_000_000, investment: 1_000_000, targetPoolPct: 0 },
      laterRounds: [{ name: 'Series A', investor: 'Lead A', preMoney: 1e12, investment: 1, targetPoolPct: 0 }],
    });
    expect(path.insights).toContain('Series A: $1 at $1T pre-money, USD 909,091 a share (over 1,000x on Seed).');
    expect(path.insights.join('\n')).not.toMatch(/\d{7,}|\d[eE][+-]?\d/);
  });
});
