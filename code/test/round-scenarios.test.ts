/**
 * Round scenarios (2026-12-23, round 31): what raising the same new money does to ownership at several pre-money
 * valuations, on the sample company. Every number below is worked out by hand in the comment next to it from the
 * terms alone (the same priced-round model as `computeCapTable`).
 */
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  MAX_ROUND_SCENARIO_POOL_PCT,
  MAX_ROUND_SCENARIOS,
  roundScenarios,
  type CapTableInput,
} from '../src/captable';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
const holder = (s: ReturnType<typeof roundScenarios>[number], name: string) => {
  const h = s.holders.find((x) => x.holder === name);
  if (!h) throw new Error(`no holder ${name}`);
  return h;
};

/**
 * The bundled sample company (data/sample-workspace.json):
 * - Maya (CEO) 4,500,000 and Jonas (CTO) 3,500,000 common; Advisors 100,000 common: issued 8,100,000.
 * - Options granted 600,000 and an unissued option pool of 400,000: pre-round fully diluted S = 9,100,000.
 * - Cedar Angels: $500,000 post-money SAFE at an $8,000,000 cap = 1/16 of the Company Capitalization.
 * - Harbor Capital: $1,000,000 post-money SAFE at a $12,000,000 cap (1/12) with a 20% discount.
 * - A saved Series A ($6M at $24M pre, 10% pool) that the scenarios replace.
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

describe('round scenarios on the sample company: $6M at $24M, $36M and $48M pre-money', () => {
  const scenarios = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000, 36_000_000, 48_000_000] });
  const [at24, at36, at48] = scenarios;

  it('prices each round the existing way: pre-money / pre-round fully diluted shares', () => {
    // Both SAFEs convert at their caps (the round prices are above Harbor's 20% discount price: at $24M pre the
    // discount price would be 0.8 x 2.2527 = 1.80 against the $1.1264 cap price).
    // C = 9,100,000 + C/16 + C/12 = 9,100,000 + 7C/48, so C = 9,100,000 x 48 / 41 = 10,653,658.54.
    // Cedar = C/16 = 665,853.66; Harbor = C/12 = 887,804.88. Pre-money fully diluted = 10,653,658.54.
    // $24M: price = 24,000,000 / 10,653,658.54 = 2.25274725; new shares = 6,000,000 / price = 2,663,414.63;
    //       post-money = 30,000,000; post-round fully diluted = 13,317,073.17.
    // $36M: price = 36,000,000 / 10,653,658.54 = 3.37912088; new shares = 1,775,609.76; post 42,000,000;
    //       total after = 12,429,268.29.
    // $48M: price = 48,000,000 / 10,653,658.54 = 4.50549451; new shares = 1,331,707.32; post 54,000,000;
    //       total after = 11,985,365.85.
    expect(scenarios.map((s) => s.preMoney)).toEqual([24_000_000, 36_000_000, 48_000_000]);
    expect(scenarios.map((s) => s.postMoney)).toEqual([30_000_000, 42_000_000, 54_000_000]);
    near(at24!.pricePerShare, 2.25274725, 'price at $24M', 1e-6);
    near(at36!.pricePerShare, 3.37912088, 'price at $36M', 1e-6);
    near(at48!.pricePerShare, 4.50549451, 'price at $48M', 1e-6);
    near(at24!.newShares, 2_663_414.63, 'new shares at $24M', 0.01);
    near(at36!.newShares, 1_775_609.76, 'new shares at $36M', 0.01);
    near(at48!.newShares, 1_331_707.32, 'new shares at $48M', 0.01);
  });

  it('dilutes the founders: 49.5% and 38.5% before, 33.8% / 26.3% at $24M, 36.2% / 28.2% at $36M, 37.5% / 29.2% at $48M', () => {
    // Before: 4,500,000 / 9,100,000 = 49.4505%, 3,500,000 / 9,100,000 = 38.4615%.
    // After: Maya 4,500,000 / 13,317,073.17 = 33.7912% at $24M; / 12,429,268.29 = 36.2049% at $36M;
    //        / 11,985,365.85 = 37.5458% at $48M.
    //        Jonas 3,500,000 / 13,317,073.17 = 26.2821%; / 12,429,268.29 = 28.1593%; / 11,985,365.85 = 29.2023%.
    for (const s of scenarios) {
      near(holder(s, 'Maya (CEO)').before, 49.4505, 'Maya before', 1e-4);
      near(holder(s, 'Jonas (CTO)').before, 38.4615, 'Jonas before', 1e-4);
      expect(holder(s, 'Cedar Angels').before).toBe(0);
      expect(holder(s, 'Harbor Capital').before).toBe(0);
    }
    near(holder(at24!, 'Maya (CEO)').after, 33.7912, 'Maya at $24M', 1e-4);
    near(holder(at24!, 'Jonas (CTO)').after, 26.2821, 'Jonas at $24M', 1e-4);
    near(holder(at36!, 'Maya (CEO)').after, 36.2049, 'Maya at $36M', 1e-4);
    near(holder(at36!, 'Jonas (CTO)').after, 28.1593, 'Jonas at $36M', 1e-4);
    near(holder(at48!, 'Maya (CEO)').after, 37.5458, 'Maya at $48M', 1e-4);
    near(holder(at48!, 'Jonas (CTO)').after, 29.2023, 'Jonas at $48M', 1e-4);
  });

  it('gives the new investor 20%, 14.3% and 11.1%, and shows the SAFEs, options and pool after the round', () => {
    // New investor: 6,000,000 / 30,000,000 = 20%; 6 / 42 = 14.2857%; 6 / 54 = 11.1111%.
    // SAFEs: Cedar 665,853.66 / 13,317,073.17 = 5% (and 5.3571% at $36M, 5.5556% at $48M);
    //        Harbor 887,804.88 / 13,317,073.17 = 6.6667% (7.1429%, 7.4074%).
    // Options granted 600,000 / 13,317,073.17 = 4.5055%; pool 400,000 / 13,317,073.17 = 3.0037%.
    // Advisors 100,000 / 13,317,073.17 = 0.7509%.
    near(holder(at24!, 'New investor').after, 20, 'new investor at $24M', 1e-4);
    near(holder(at36!, 'New investor').after, 14.2857, 'new investor at $36M', 1e-4);
    near(holder(at48!, 'New investor').after, 11.1111, 'new investor at $48M', 1e-4);
    expect(holder(at24!, 'New investor').before).toBe(0);
    near(holder(at24!, 'Cedar Angels').after, 5, 'Cedar at $24M', 1e-4);
    near(holder(at24!, 'Harbor Capital').after, 6.6667, 'Harbor at $24M', 1e-4);
    near(holder(at24!, 'Options granted').after, 4.5055, 'options at $24M', 1e-4);
    near(holder(at24!, 'Option pool (unissued)').after, 3.0037, 'pool at $24M', 1e-4);
    near(holder(at24!, 'Advisors').after, 0.7509, 'Advisors at $24M', 1e-4);
    near(holder(at36!, 'Cedar Angels').after, 5.3571, 'Cedar at $36M', 1e-4);
    near(holder(at36!, 'Harbor Capital').after, 7.1429, 'Harbor at $36M', 1e-4);
    near(holder(at48!, 'Cedar Angels').after, 5.5556, 'Cedar at $48M', 1e-4);
    near(holder(at48!, 'Harbor Capital').after, 7.4074, 'Harbor at $48M', 1e-4);
    // The table adds up to 100% after the round.
    for (const s of scenarios) near(s.holders.reduce((a, h) => a + h.after, 0), 100, `sum at ${s.preMoney}`, 1e-6);
    // The new investor is the last entry; the unissued pool is always present.
    expect(at24!.holders[at24!.holders.length - 1]!.holder).toBe('New investor');
    expect(at24!.holders.some((h) => h.holder === 'Option pool (unissued)')).toBe(true);
  });
});

describe('poolPct, investor and the existing round model', () => {
  it('poolPct 10 at $24M sizes the unissued pool to 10% of post-money fully diluted (the saved Series A numbers)', () => {
    // Pool target 10%: with T the top-up, C = 10,653,658.54 (both SAFEs at cap), postFD = (C + T) / (1 - 6/24),
    // T = 0.10 x postFD - 400,000, so preFD = 11,718,466.53 and T = 1,064,808.23.
    // price = 24,000,000 / 11,718,466.53 = 2.04804948; new shares = 2,929,616.78; total after = 14,648,083.31.
    // Maya 4,500,000 / 14,648,083.31 = 30.7207%; Jonas 23.8939%; Advisors 0.6827%; options 4.0961%;
    // Cedar 4.5457%; Harbor 6.0609%; pool 1,464,808.23 / 14,648,083.31 = 10%; new investor 6/30 = 20%.
    const [s] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000], poolPct: 10 });
    expect(s!.postMoney).toBe(30_000_000);
    near(s!.pricePerShare, 2.04804948, 'price', 1e-6);
    near(s!.newShares, 2_929_616.72, 'new shares', 0.01);
    near(holder(s!, 'Option pool (unissued)').after, 10, 'pool', 1e-4);
    near(holder(s!, 'Maya (CEO)').after, 30.7207, 'Maya', 1e-4);
    near(holder(s!, 'Jonas (CTO)').after, 23.8939, 'Jonas', 1e-4);
    near(holder(s!, 'Advisors').after, 0.6827, 'Advisors', 1e-4);
    near(holder(s!, 'Options granted').after, 4.0961, 'options', 1e-4);
    near(holder(s!, 'Cedar Angels').after, 4.5457, 'Cedar', 1e-4);
    near(holder(s!, 'Harbor Capital').after, 6.0609, 'Harbor', 1e-4);
    near(holder(s!, 'New investor').after, 20, 'new investor', 1e-4);
    // It is the same round as the sample's saved Series A ($6M at $24M pre, 10% pool).
    const saved = computeCapTable(sample);
    expect(saved.founderPctAfter).toBeCloseTo(holder(s!, 'Maya (CEO)').after + holder(s!, 'Jonas (CTO)').after, 8);
  });

  it('poolPct 0 is the same as leaving it out; poolPct 30 is accepted', () => {
    const absent = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000] });
    const zero = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000], poolPct: 0 });
    expect(zero).toEqual(absent);
    const [max] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000], poolPct: MAX_ROUND_SCENARIO_POOL_PCT });
    near(holder(max!, 'Option pool (unissued)').after, 30, 'pool at 30%', 1e-4);
    near(holder(max!, 'New investor').after, 20, 'new investor unchanged by the pool', 1e-4);
  });

  it('investor names the new money; the default is "New investor"', () => {
    const [s] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000], investor: '  Acme Ventures ' });
    expect(s!.holders[s!.holders.length - 1]).toEqual({ holder: 'Acme Ventures', before: 0, after: holder(s!, 'Acme Ventures').after });
    expect(holder(s!, 'Acme Ventures').after).toBeCloseTo(20, 6);
    const [d] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000] });
    expect(d!.holders[d!.holders.length - 1]!.holder).toBe('New investor');
  });

  it('absent options leave the existing round model unchanged: each scenario equals computeCapTable with that round', () => {
    const { round: _saved, laterRounds: _later, offers: _offers, secondaries: _secondaries, ...base } = sample;
    for (const preMoney of [12_000_000, 24_000_000, 48_000_000]) {
      const [s] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [preMoney] });
      const r = computeCapTable({ ...base, round: { name: 'New round', investor: 'New investor', preMoney, investment: 6_000_000 } });
      expect(s!.pricePerShare).toBe(r.pricePerShare);
      expect(s!.postMoney).toBe(r.postMoney);
      expect(s!.newShares).toBe(r.newInvestorShares);
      expect(s!.holders.map((h) => [h.before, h.after])).toEqual(r.rows.map((row) => [row.pctBefore, row.pctAfter]));
    }
    // The saved round's 10% pool target is not inherited: without poolPct the pool stays at 400,000 shares.
    const [s] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000] });
    near(holder(s!, 'Option pool (unissued)').after, 3.0037, 'pool unchanged', 1e-4);
    // And the input is not mutated.
    expect(sample.round?.targetPoolPct).toBe(10);
  });

  it('at $12M pre Harbor converts at its 20% discount (0.8 x 1.0989 = 0.8791 below its 1.0989 cap price)', () => {
    // Round price 12,000,000 / C; C = 9,100,000 + C/16 + 1,000,000 / (0.8 x 12,000,000 / C) = 9,100,000 + C/16 + C/9.6
    // -> C = 10,920,000; Cedar = 682,500; Harbor = 1,137,500; price = 12,000,000 / 10,920,000 = 1.09890110;
    // new shares = 5,460,000; total after = 16,380,000; new investor 6/18 = 33.3333%;
    // Maya 4,500,000 / 16,380,000 = 27.4725%; Harbor 1,137,500 / 16,380,000 = 6.9444%.
    const [s] = roundScenarios(sample, { raise: 6_000_000, preMoneys: [12_000_000] });
    near(s!.pricePerShare, 1.0989011, 'price', 1e-6);
    near(s!.newShares, 5_460_000, 'new shares', 0.01);
    near(holder(s!, 'Harbor Capital').after, 6.9444, 'Harbor', 1e-4);
    near(holder(s!, 'Cedar Angels').after, 4.1667, 'Cedar', 1e-4);
    near(holder(s!, 'Maya (CEO)').after, 27.4725, 'Maya', 1e-4);
    near(holder(s!, 'New investor').after, 33.3333, 'new investor', 1e-4);
  });

  it('shows a 0% unissued pool when the cap table has none', () => {
    const plain: CapTableInput = { holders: [{ name: 'Alice', kind: 'founder', shares: 1_000_000 }] };
    // S = 1,000,000; price = 4,000,000 / 1,000,000 = 4; new shares = 1,000,000 / 4 = 250,000; total = 1,250,000.
    // Alice 80%, new investor 20%, pool 0%.
    const [s] = roundScenarios(plain, { raise: 1_000_000, preMoneys: [4_000_000] });
    expect(s!.holders).toEqual([
      { holder: 'Alice', before: 100, after: 80 },
      { holder: 'Option pool (unissued)', before: 0, after: 0 },
      { holder: 'New investor', before: 0, after: 20 },
    ]);
  });
});

describe('round scenarios validation', () => {
  const ok = { raise: 6_000_000, preMoneys: [24_000_000] };
  const err = (opts: Record<string, unknown>) => {
    try {
      roundScenarios(sample, opts as never);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    throw new Error('expected roundScenarios to throw');
  };

  it('accepts 1 to 20 pre-money valuations', () => {
    expect(roundScenarios(sample, { raise: 6_000_000, preMoneys: [24_000_000] })).toHaveLength(1);
    expect(roundScenarios(sample, { raise: 6_000_000, preMoneys: new Array(MAX_ROUND_SCENARIOS).fill(24_000_000) })).toHaveLength(MAX_ROUND_SCENARIOS);
  });

  it('refuses a raise that is not a positive finite number, naming the field', () => {
    expect(err({ ...ok, raise: 0 })).toBe('raise must be a positive number (more than 0 and finite); got 0.');
    expect(err({ ...ok, raise: -5 })).toBe('raise must be a positive number (more than 0 and finite); got -5.');
    expect(err({ ...ok, raise: Number.NaN })).toBe('raise must be a positive number (more than 0 and finite); got NaN.');
    expect(err({ ...ok, raise: Number.POSITIVE_INFINITY })).toBe('raise must be a positive number (more than 0 and finite); got Infinity.');
    expect(err({ ...ok, raise: '6000000' })).toBe('raise must be a positive number (more than 0 and finite); got 6000000.');
    expect(err({ ...ok, raise: undefined })).toContain('raise must be a positive number');
  });

  it('refuses an empty, oversized or non-positive preMoneys list, with the index', () => {
    expect(err({ ...ok, preMoneys: [] })).toBe('Pass at least one pre-money valuation (1 to 20 positive numbers).');
    expect(err({ ...ok, preMoneys: new Array(MAX_ROUND_SCENARIOS + 1).fill(1_000_000) })).toBe('At most 20 pre-money valuations can be compared at once (got 21).');
    expect(err({ ...ok, preMoneys: [24_000_000, 0] })).toBe('preMoneys[1] must be a positive number (more than 0 and finite); got 0.');
    expect(err({ ...ok, preMoneys: [-1] })).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got -1.');
    expect(err({ ...ok, preMoneys: [Number.NaN] })).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got NaN.');
    expect(err({ ...ok, preMoneys: [Number.POSITIVE_INFINITY] })).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got Infinity.');
    expect(err({ ...ok, preMoneys: [24_000_000, '36'] })).toBe('preMoneys[1] must be a positive number (more than 0 and finite); got 36.');
    expect(err({ ...ok, preMoneys: undefined })).toBe('Pass at least one pre-money valuation (1 to 20 positive numbers).');
  });

  it('refuses poolPct outside 0 to 30 or not a number, and an empty investor name', () => {
    expect(err({ ...ok, poolPct: -1 })).toBe('poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got -1.');
    expect(err({ ...ok, poolPct: 31 })).toBe('poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got 31.');
    expect(err({ ...ok, poolPct: Number.NaN })).toContain('poolPct must be a number from 0 to 30');
    expect(err({ ...ok, poolPct: '10' })).toBe('poolPct must be a number from 0 to 30 (percent of post-money fully diluted); got 10.');
    expect(err({ ...ok, investor: '' })).toBe('investor must be a non-empty name when given.');
    expect(err({ ...ok, investor: '   ' })).toBe('investor must be a non-empty name when given.');
    expect(err({ ...ok, investor: 7 })).toBe('investor must be a non-empty name when given.');
  });
});
