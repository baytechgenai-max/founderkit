/**
 * Cofounder equity split (cofounderSplit, 2026-12-26, round 39): weighted factor scores split founder equity,
 * rounded to 0.01% by largest remainder so the shares add up to exactly 100%; shared vesting terms give the
 * cliff date and a monthly schedule. Every number below is worked out by hand in the comments.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIFF_MONTHS, DEFAULT_TOTAL_MONTHS, MAX_COFOUNDERS, cofounderSplit, cofounderSplitMarkdown } from '../src/cofounder-split';

const err = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  return 'no error';
};

// Ana 9/10/8, Ben 7/8/6, Cy 5/6/4 on role/commitment/idea, weights 40/35/25:
// Ana 360+350+200 = 910; Ben 280+280+150 = 710; Cy 200+210+100 = 510; total 2130.
// Exact shares: 910/2130 = 42.7230%, 710/2130 = 33.3333%, 510/2130 = 23.9437%.
// Floors (basis points): 4272 + 3333 + 2394 = 9999; remainders .3005, .3333, .3662 -> Cy gets the leftover
// hundredth: 42.72%, 33.33%, 23.95% (4272 + 3333 + 2395 = 10000).
const WEIGHTED = {
  cofounders: [
    { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
    { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
    { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
  ],
  factorWeights: { role: 40, commitment: 35, idea: 25 },
  vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
};

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

describe('cofounderSplit: weighted factor scores', () => {
  const r = cofounderSplit(WEIGHTED);

  it('splits by weighted points: 42.72%, 33.33%, 23.95%, adding up to exactly 100', () => {
    expect(r.cofounders.map((c) => c.name)).toEqual(['Ana', 'Ben', 'Cy']);
    expect(r.cofounders.map((c) => c.title)).toEqual(['CEO', 'CTO', 'Design']);
    expect(r.cofounders.map((c) => c.points)).toEqual([910, 710, 510]);
    expect(r.totalPoints).toBe(2130);
    expect(r.cofounders.map((c) => c.percentage)).toEqual([42.72, 33.33, 23.95]);
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([4272, 3333, 2395]);
    expect(sum(r.cofounders.map((c) => c.basisPoints))).toBe(10000);
    expect(sum(r.cofounders.map((c) => Math.round(c.percentage * 100)))).toBe(10000);
    expect(r.cofounders[0]!.scores).toEqual({ role: 9, commitment: 10, idea: 8, capital: 0 });
  });

  it('reports the factors that count with their shares of the weight', () => {
    expect(r.factorWeights).toEqual([
      { factor: 'role', weight: 40, weightPct: 40 },
      { factor: 'commitment', weight: 35, weightPct: 35 },
      { factor: 'idea', weight: 25, weightPct: 25 },
    ]);
  });

  it('has no warnings for a clean split with the standard vesting', () => {
    expect(r.warnings).toEqual([]);
  });

  it('gives the vesting terms and the cliff date', () => {
    expect(r.vesting).toEqual({
      startDate: '2026-01-01',
      cliffMonths: 12,
      totalMonths: 48,
      cliffDate: '2027-01-01',
      firstVestDate: '2027-01-01',
      fullyVestedDate: '2030-01-01',
    });
  });

  it('builds a 48-month schedule: nothing before the cliff, 25% at month 12, 1/48 more each month, 100% at month 48', () => {
    expect(r.schedule).toHaveLength(48);
    // Month 1 (2026-02-01) through month 11 (2026-12-01): nothing vests before the cliff.
    expect(r.schedule[0]).toEqual({
      month: 1,
      date: '2026-02-01',
      vestedMonths: 0,
      vestedFraction: 0,
      cofounders: [
        { name: 'Ana', vestedPct: 0 },
        { name: 'Ben', vestedPct: 0 },
        { name: 'Cy', vestedPct: 0 },
      ],
      totalVestedPct: 0,
    });
    expect(r.schedule[10]).toMatchObject({ month: 11, date: '2026-12-01', vestedMonths: 0, totalVestedPct: 0 });
    // Month 12 (the cliff, 2027-01-01): 12/48 = 0.25 of each share.
    // Ana 42.72 x 0.25 = 10.68; Ben 33.33 x 0.25 = 8.3325; Cy 23.95 x 0.25 = 5.9875; total 25.
    expect(r.schedule[11]).toEqual({
      month: 12,
      date: '2027-01-01',
      vestedMonths: 12,
      vestedFraction: 0.25,
      cofounders: [
        { name: 'Ana', vestedPct: 10.68 },
        { name: 'Ben', vestedPct: 8.3325 },
        { name: 'Cy', vestedPct: 5.9875 },
      ],
      totalVestedPct: 25,
    });
    // Month 13 (2027-02-01): 13/48 = 0.270833 of each share.
    // Ana 42.72 x 13/48 = 11.57; Ben 33.33 x 13/48 = 9.026875 -> 9.0269; Cy 23.95 x 13/48 = 6.486458 -> 6.4865;
    // total 11.57 + 9.0269 + 6.4865 = 27.0834.
    expect(r.schedule[12]).toEqual({
      month: 13,
      date: '2027-02-01',
      vestedMonths: 13,
      vestedFraction: 0.270833,
      cofounders: [
        { name: 'Ana', vestedPct: 11.57 },
        { name: 'Ben', vestedPct: 9.0269 },
        { name: 'Cy', vestedPct: 6.4865 },
      ],
      totalVestedPct: 27.0834,
    });
    // Month 24 (2028-01-01): half: 21.36, 16.665, 11.975; total 50.
    expect(r.schedule[23]).toMatchObject({ month: 24, date: '2028-01-01', vestedMonths: 24, vestedFraction: 0.5, totalVestedPct: 50 });
    expect(r.schedule[23]!.cofounders).toEqual([
      { name: 'Ana', vestedPct: 21.36 },
      { name: 'Ben', vestedPct: 16.665 },
      { name: 'Cy', vestedPct: 11.975 },
    ]);
    // Month 36 (2029-01-01): three quarters: 32.04, 24.9975, 17.9625; total 75.
    expect(r.schedule[35]).toMatchObject({ month: 36, date: '2029-01-01', vestedMonths: 36, vestedFraction: 0.75, totalVestedPct: 75 });
    expect(r.schedule[35]!.cofounders).toEqual([
      { name: 'Ana', vestedPct: 32.04 },
      { name: 'Ben', vestedPct: 24.9975 },
      { name: 'Cy', vestedPct: 17.9625 },
    ]);
    // Month 48 (2030-01-01): the whole share; total exactly 100.
    expect(r.schedule[47]).toEqual({
      month: 48,
      date: '2030-01-01',
      vestedMonths: 48,
      vestedFraction: 1,
      cofounders: [
        { name: 'Ana', vestedPct: 42.72 },
        { name: 'Ben', vestedPct: 33.33 },
        { name: 'Cy', vestedPct: 23.95 },
      ],
      totalVestedPct: 100,
    });
  });

  it('vests monotonically: no cofounder or total goes down from month to month', () => {
    for (let m = 1; m < r.schedule.length; m++) {
      const prev = r.schedule[m - 1]!;
      const cur = r.schedule[m]!;
      expect(cur.totalVestedPct).toBeGreaterThanOrEqual(prev.totalVestedPct);
      for (let i = 0; i < 3; i++) expect(cur.cofounders[i]!.vestedPct).toBeGreaterThanOrEqual(prev.cofounders[i]!.vestedPct);
    }
    for (const row of r.schedule) {
      expect(row.totalVestedPct).toBeCloseTo(sum(row.cofounders.map((c) => c.vestedPct)), 9);
    }
  });
});

describe('cofounderSplit: deterministic remainder', () => {
  it('three equal cofounders: 33.34% to the first, then 33.33% and 33.33%', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 5, commitment: 5 } },
        { name: 'Ben', scores: { role: 5, commitment: 5 } },
        { name: 'Cy', scores: { role: 5, commitment: 5 } },
      ],
    });
    expect(r.cofounders.map((c) => c.percentage)).toEqual([33.34, 33.33, 33.33]);
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([3334, 3333, 3333]);
    expect(sum(r.cofounders.map((c) => c.basisPoints))).toBe(10000);
    // Equal weights across the two scored factors.
    expect(r.factorWeights).toEqual([
      { factor: 'role', weight: 1, weightPct: 50 },
      { factor: 'commitment', weight: 1, weightPct: 50 },
    ]);
  });

  it('the same input in a different order gives the leftover hundredth to whoever is first', () => {
    const names = ['Ana', 'Ben', 'Cy'];
    const r = cofounderSplit({
      cofounders: ['Cy', 'Ana', 'Ben'].map((name) => ({ name, scores: { idea: 4 } })),
    });
    expect(r.cofounders.map((c) => c.name)).toEqual(['Cy', 'Ana', 'Ben']);
    expect(r.cofounders.map((c) => c.percentage)).toEqual([33.34, 33.33, 33.33]);
    expect(names).toHaveLength(3);
  });

  it('seven equal cofounders: the first four get 14.29%, the last three 14.28%; total exactly 100', () => {
    // 10000 / 7 = 1428.5714 basis points: floors 1428 x 7 = 9996, four hundredths left -> the first four.
    const r = cofounderSplit({ cofounders: Array.from({ length: 7 }, (_, i) => ({ name: `P${i + 1}`, scores: { idea: 3 } })) });
    expect(r.cofounders.map((c) => c.percentage)).toEqual([14.29, 14.29, 14.29, 14.29, 14.28, 14.28, 14.28]);
    expect(sum(r.cofounders.map((c) => c.basisPoints))).toBe(10000);
  });

  it('1 to 2 points: 33.33% and 66.67%', () => {
    // 1/3 = 3333.33 -> 3333; 2/3 = 6666.67 -> 6666; left 1 -> Ben (.67) takes it -> 6667.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 1 } },
        { name: 'Ben', scores: { role: 2 } },
      ],
    });
    expect(r.cofounders.map((c) => c.percentage)).toEqual([33.33, 66.67]);
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([3333, 6667]);
  });

  it('a tiny stake still adds up: 999 to 1 gives 99.90% and 0.10%', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 9.99 } },
        { name: 'Ben', scores: { role: 0.01 } },
      ],
    });
    expect(r.cofounders.map((c) => c.percentage)).toEqual([99.9, 0.1]);
    expect(sum(r.cofounders.map((c) => c.basisPoints))).toBe(10000);
  });
});

describe('cofounderSplit: factor weights', () => {
  it('omitted: equal weight across the factors someone scored above 0', () => {
    // Ana 10+2 = 12, Ben 6+6 = 12 -> 50/50; capital (0 for both) is not a factor.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10, idea: 2 } },
        { name: 'Ben', scores: { role: 6, idea: 6 } },
      ],
    });
    expect(r.totalPoints).toBe(24);
    expect(r.factorWeights).toEqual([
      { factor: 'role', weight: 1, weightPct: 50 },
      { factor: 'idea', weight: 1, weightPct: 50 },
    ]);
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([5000, 5000]);
    expect(r.warnings).toEqual(["50/50 split: equal partners can deadlock; agree a tie-breaker in your founders' agreement."]);
  });

  it('a score of 0 does not turn a factor on, and a factor left out of factorWeights weighs 0', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10, idea: 4 } },
        { name: 'Ben', scores: { role: 6 } },
      ],
      factorWeights: { role: 60, commitment: 40 },
    });
    // Ana 10 x 60 = 600; Ben 6 x 60 = 360; total 960: 62.5% and 37.5%.
    expect(r.totalPoints).toBe(960);
    expect(r.cofounders.map((c) => c.percentage)).toEqual([62.5, 37.5]);
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([6250, 3750]);
    expect(r.factorWeights).toEqual([
      { factor: 'role', weight: 60, weightPct: 60 },
      { factor: 'commitment', weight: 40, weightPct: 40 },
    ]);
    expect(r.warnings).toEqual([
      'Factor "commitment" has weight 40, but no cofounder scored it; it does not affect the split.',
      'Some cofounders scored "idea", but factorWeights gives it no weight; those scores are ignored.',
    ]);
  });

  it('a missing score for a weighted factor counts as 0 and is warned once per factor', () => {
    // role and commitment both weight 1: Ana 20, Ben 6 -> 20/26 = 76.9231% -> 7692.3077; 6/26 = 2307.6923.
    // Floors 7692 + 2307 = 9999; Ben's remainder .6923 > Ana's .3077 -> Ben 2308 -> 76.92% / 23.08%.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10, commitment: 10 } },
        { name: 'Ben', scores: { role: 6 } },
        { name: 'Cy', scores: { role: 4, commitment: 0 } },
      ],
    });
    // Ana 20, Ben 6, Cy 4: total 30 -> 66.6667%, 20%, 13.3333% -> 6666.67/2000/1333.33 -> 6666+2000+1333=9999, Cy +1.
    expect(r.cofounders.map((c) => c.percentage)).toEqual([66.67, 20, 13.33]);
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([6667, 2000, 1333]);
    // Cy gave commitment 0 explicitly: only Ben is missing it.
    expect(r.warnings).toEqual(['No commitment score for Ben (counted as 0).']);
  });

  it('scores 0 to 10 and fractional weights: points and shares follow the weights', () => {
    // Weights role 2.5, idea 1: Ana role 8, idea 4 -> 20 + 4 = 24; Ben role 4, idea 4 -> 10 + 4 = 14; total 38.
    // 24/38 = 63.1579% -> 6315.79; 14/38 = 36.8421% -> 3684.21; floors 6315 + 3684 = 9999 -> Ana (.7895) +1 -> 6316.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 8, idea: 4 } },
        { name: 'Ben', scores: { role: 4, idea: 4 } },
      ],
      factorWeights: { role: 2.5, idea: 1 },
    });
    expect(r.totalPoints).toBe(38);
    expect(r.cofounders.map((c) => c.percentage)).toEqual([63.16, 36.84]);
    expect(r.factorWeights).toEqual([
      { factor: 'role', weight: 2.5, weightPct: 71.43 },
      { factor: 'idea', weight: 1, weightPct: 28.57 },
    ]);
    expect(r.warnings).toEqual([]);
  });
});

describe('cofounderSplit: warnings', () => {
  it('warns on a 0% cofounder, a stake of 85% or more and a stake under 5%', () => {
    // Ana role 10, Ben role 0.4, Cy role 0: 10 / 10.4 = 96.1538% -> 9615.38; 0.4/10.4 = 3.8462% -> 384.62; 0.
    // Floors 9615 + 384 = 9999; Ben's remainder .6154 > Ana's .3846 -> Ben 385 -> 96.15% / 3.85% / 0%.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 0.4 } },
        { name: 'Cy', scores: { role: 0 } },
      ],
    });
    expect(r.cofounders.map((c) => c.percentage)).toEqual([96.15, 3.85, 0]);
    expect(r.warnings).toEqual([
      'Ana holds 96.15%: the other cofounders together hold 3.85% (under 15%); check the split reflects what each will contribute.',
      'Ben holds 3.85%: under 5% is a small founder stake; consider whether they are a cofounder or an early employee with options.',
      'Cy gets 0%: no points from the weighted factors.',
    ]);
  });

  it('warns when one cofounder holds exactly 50% of three', () => {
    // Ana role 10, Ben role 5, Cy role 5 -> 50 / 25 / 25.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 5 } },
        { name: 'Cy', scores: { role: 5 } },
      ],
    });
    expect(r.cofounders.map((c) => c.percentage)).toEqual([50, 25, 25]);
    expect(r.warnings).toEqual(['Ana holds exactly 50%: agree a tie-breaker in case of a deadlock.']);
  });

  it('warns when the cliff is 0, equals the period, or the period is under 12 months', () => {
    const base = { cofounders: [{ name: 'Ana', scores: { role: 3 } }, { name: 'Ben', scores: { role: 1 } }] };
    const low = cofounderSplit({ ...base, vesting: { startDate: '2026-01-31', cliffMonths: 0, totalMonths: 11 } });
    expect(low.warnings).toEqual([
      'No cliff: equity starts vesting in month 1; a 12-month cliff is the common default.',
      'The 11-month vesting period is shorter than the typical 4 years (48 months).',
    ]);
    const all = cofounderSplit({ ...base, vesting: { startDate: '2026-01-31', cliffMonths: 6, totalMonths: 6 } });
    expect(all.warnings).toEqual([
      'The cliff equals the vesting period: all equity vests at once on 2026-07-31.',
      'The 6-month vesting period is shorter than the typical 4 years (48 months).',
    ]);
    const ok = cofounderSplit({ ...base, vesting: { startDate: '2026-01-31', cliffMonths: 12, totalMonths: 48 } });
    expect(ok.warnings).toEqual([]);
  });
});

describe('cofounderSplit: vesting defaults, no cliff, month ends and the end of the period', () => {
  const two = [
    { name: 'Ana', scores: { role: 1 } },
    { name: 'Ben', scores: { role: 1 } },
  ];

  it('defaults: 12-month cliff, 48-month period, starting today (options.today), 50/50', () => {
    const r = cofounderSplit({ cofounders: two }, { today: '2026-12-26' });
    expect(DEFAULT_CLIFF_MONTHS).toBe(12);
    expect(DEFAULT_TOTAL_MONTHS).toBe(48);
    expect(r.vesting).toEqual({
      startDate: '2026-12-26',
      cliffMonths: 12,
      totalMonths: 48,
      cliffDate: '2027-12-26',
      firstVestDate: '2027-12-26',
      fullyVestedDate: '2030-12-26',
    });
    expect(r.schedule).toHaveLength(48);
    expect(r.schedule[11]).toMatchObject({ month: 12, date: '2027-12-26', vestedMonths: 12, vestedFraction: 0.25, totalVestedPct: 25 });
    expect(r.schedule[47]).toMatchObject({ month: 48, date: '2030-12-26', vestedMonths: 48, vestedFraction: 1, totalVestedPct: 100 });
  });

  it('no cliff: nothing is null, vesting starts in month 1, and month ends clamp (Jan 31 -> Feb 28)', () => {
    const r = cofounderSplit({ cofounders: two, vesting: { startDate: '2026-01-31', cliffMonths: 0, totalMonths: 24 } });
    expect(r.vesting).toEqual({
      startDate: '2026-01-31',
      cliffMonths: 0,
      totalMonths: 24,
      cliffDate: null,
      firstVestDate: '2026-02-28',
      fullyVestedDate: '2028-01-31',
    });
    expect(r.schedule).toHaveLength(24);
    // Month 1 (2026-02-28): 1/24 = 0.041667; each gets 50 x 1/24 = 2.08333 -> 2.0833; total 4.1666.
    expect(r.schedule[0]).toEqual({
      month: 1,
      date: '2026-02-28',
      vestedMonths: 1,
      vestedFraction: 0.041667,
      cofounders: [
        { name: 'Ana', vestedPct: 2.0833 },
        { name: 'Ben', vestedPct: 2.0833 },
      ],
      totalVestedPct: 4.1666,
    });
    // Month 2: 2026-03-31; month 12: 2027-01-31; month 13: 2027-02-28; month 24: 2028-01-31, all vested.
    // Month 2 (2026-03-31): 2/24 = 0.083333; each 50 x 2/24 = 4.16667 -> 4.1667; total 8.3334.
    expect(r.schedule[1]).toEqual({
      month: 2,
      date: '2026-03-31',
      vestedMonths: 2,
      vestedFraction: 0.083333,
      cofounders: [
        { name: 'Ana', vestedPct: 4.1667 },
        { name: 'Ben', vestedPct: 4.1667 },
      ],
      totalVestedPct: 8.3334,
    });
    expect(r.schedule[11]).toMatchObject({ month: 12, date: '2027-01-31', vestedMonths: 12, vestedFraction: 0.5, totalVestedPct: 50 });
    expect(r.schedule[12]).toMatchObject({ month: 13, date: '2027-02-28', vestedMonths: 13 });
    expect(r.schedule[23]).toMatchObject({ month: 24, date: '2028-01-31', vestedMonths: 24, vestedFraction: 1, totalVestedPct: 100 });
    expect(r.warnings).toEqual([
      "50/50 split: equal partners can deadlock; agree a tie-breaker in your founders' agreement.",
      'No cliff: equity starts vesting in month 1; a 12-month cliff is the common default.',
    ]);
  });

  it('a cliff equal to the period vests everything at once on the cliff date', () => {
    const r = cofounderSplit({ cofounders: two, vesting: { startDate: '2026-01-01', cliffMonths: 6, totalMonths: 6 } });
    expect(r.vesting.cliffDate).toBe('2026-07-01');
    expect(r.schedule.slice(0, 5).every((row) => row.vestedMonths === 0 && row.totalVestedPct === 0)).toBe(true);
    expect(r.schedule[5]).toMatchObject({ month: 6, date: '2026-07-01', vestedMonths: 6, vestedFraction: 1, totalVestedPct: 100 });
  });

  it('handles the longest vesting period (120 months) and returns one row per month', () => {
    const split = [{ name: 'Ana', scores: { role: 3 } }, { name: 'Ben', scores: { role: 1 } }];
    const r = cofounderSplit({ cofounders: split, vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 120 } });
    expect(MAX_COFOUNDERS).toBe(12);
    expect(r.schedule).toHaveLength(120);
    expect(r.schedule[119]).toMatchObject({ month: 120, date: '2036-01-01', vestedMonths: 120, totalVestedPct: 100 });
    expect(r.warnings).toEqual([]);
  });

  it('does not mutate the input', () => {
    const input = {
      cofounders: [{ name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10 } }, { name: 'Ben', scores: { role: 7 } }],
      factorWeights: { role: 2, commitment: 1 },
      vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
    };
    const copy = structuredClone(input);
    cofounderSplit(input as never);
    expect(input).toEqual(copy);
  });
});

describe('cofounderSplit: bad input throws a clear error', () => {
  const two = [{ name: 'Ana', scores: { role: 1 } }, { name: 'Ben', scores: { role: 1 } }];

  it('refuses a missing, too short or too long cofounder list', () => {
    expect(err(() => cofounderSplit(null as never))).toBe('Pass cofounders: a list of 2 to 12 cofounders with names and factor scores.');
    expect(err(() => cofounderSplit({} as never))).toBe('cofounders must be a list of 2 to 12 cofounders.');
    expect(err(() => cofounderSplit({ cofounders: [two[0]!] }))).toBe('Give at least 2 cofounders (got 1).');
    expect(err(() => cofounderSplit({ cofounders: Array.from({ length: 13 }, (_, i) => ({ name: `P${i}`, scores: { role: 1 } })) }))).toBe(
      'At most 12 cofounders can be split at once (got 13).',
    );
    expect(err(() => cofounderSplit({ cofounders: 'Ana' as never }))).toBe('cofounders must be a list of 2 to 12 cofounders.');
    expect(err(() => cofounderSplit({ cofounders: [null as never, two[1]!] }))).toBe('cofounders[0] must be an object with a name and scores.');
  });

  it('refuses a bad name, duplicate names, and a bad title', () => {
    expect(err(() => cofounderSplit({ cofounders: [{ name: '', scores: { role: 1 } }, two[1]!] }))).toBe('cofounders[0].name must be a name (1 to 80 characters).');
    expect(err(() => cofounderSplit({ cofounders: [{ name: '   ', scores: { role: 1 } }, two[1]!] }))).toBe('cofounders[0].name must be a name (1 to 80 characters).');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'x'.repeat(81), scores: { role: 1 } }, two[1]!] }))).toBe('cofounders[0].name must be a name (1 to 80 characters).');
    expect(err(() => cofounderSplit({ cofounders: [two[0]!, { name: ' ana ', scores: { role: 1 } }] }))).toBe('Cofounder names must be unique: "ana" appears twice.');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', title: '', scores: { role: 1 } }, two[1]!] }))).toBe('cofounders[0].title must be 1 to 60 characters (a role or title such as "CEO").');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', title: 'x'.repeat(61), scores: { role: 1 } }, two[1]!] }))).toContain('cofounders[0].title must be 1 to 60 characters');
  });

  it('refuses bad scores: unknown factor, out of range, wrong type', () => {
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: { passion: 5 } as never }, two[1]!] }))).toBe(
      'cofounders[0].scores: unknown factor "passion". Valid factors: role, commitment, idea, capital.',
    );
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: { role: -1 } }, two[1]!] }))).toBe('cofounders[0].scores.role must be a number from 0 to 10; got -1.');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: { role: 10.5 } }, two[1]!] }))).toBe('cofounders[0].scores.role must be a number from 0 to 10; got 10.5.');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: { role: NaN } }, two[1]!] }))).toBe('cofounders[0].scores.role must be a number from 0 to 10; got NaN.');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: { role: '9' } as never }, two[1]!] }))).toBe('cofounders[0].scores.role must be a number from 0 to 10; got 9.');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: [] as never }, two[1]!] }))).toBe('cofounders[0].scores must be an object of factor scores (role, commitment, idea, capital).');
  });

  it('refuses bad factor weights and a split with nothing to divide', () => {
    expect(err(() => cofounderSplit({ cofounders: two, factorWeights: { role: 1, network: 1 } as never }))).toBe('factorWeights: unknown factor "network". Valid factors: role, commitment, idea, capital.');
    expect(err(() => cofounderSplit({ cofounders: two, factorWeights: { role: -1 } }))).toBe('factorWeights.role must be a number from 0 to 1000; got -1.');
    expect(err(() => cofounderSplit({ cofounders: two, factorWeights: { role: 1001 } }))).toBe('factorWeights.role must be a number from 0 to 1000; got 1001.');
    expect(err(() => cofounderSplit({ cofounders: two, factorWeights: { role: 0, idea: 0 } }))).toBe('factorWeights must give at least one factor a weight more than 0.');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana', scores: {} }, { name: 'Ben', scores: {} }] }))).toBe(
      'At least one cofounder needs a score for a factor (role, commitment, idea, capital).',
    );
    // Weight only on idea, which nobody scored: role scores are then not weighted -> no points.
    expect(err(() => cofounderSplit({ cofounders: two, factorWeights: { idea: 1 } }))).toBe('At least one cofounder needs a positive score for a weighted factor.');
  });

  it('refuses bad vesting terms and dates', () => {
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { startDate: '2026-02-30' } }))).toBe('vesting.startDate must be a real YYYY-MM-DD calendar date; got "2026-02-30".');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { startDate: '2026-2-1' } }))).toBe('vesting.startDate must be a real YYYY-MM-DD calendar date; got "2026-2-1".');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { startDate: '1899-12-31' } }))).toBe('vesting.startDate must be from 1970-01-01 to 2100-12-31; got 1899-12-31.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { startDate: '2200-01-01' } }))).toBe('vesting.startDate must be from 1970-01-01 to 2100-12-31; got 2200-01-01.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { cliffMonths: -1 } }))).toBe('vesting.cliffMonths must be a whole number from 0 to 120; got -1.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { cliffMonths: 1.5 } }))).toBe('vesting.cliffMonths must be a whole number from 0 to 120; got 1.5.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { cliffMonths: 121 } }))).toBe('vesting.cliffMonths must be a whole number from 0 to 120; got 121.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { totalMonths: 0 } }))).toBe('vesting.totalMonths must be a whole number from 1 to 120; got 0.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { totalMonths: 121 } }))).toBe('vesting.totalMonths must be a whole number from 1 to 120; got 121.');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { cliffMonths: 18, totalMonths: 12 } }))).toBe('vesting.cliffMonths (18) cannot be more than vesting.totalMonths (12).');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: { cliffMonths: 49 } }))).toBe('vesting.cliffMonths (49) cannot be more than vesting.totalMonths (48).');
    expect(err(() => cofounderSplit({ cofounders: two, vesting: [] as never }))).toBe('vesting must be an object with optional startDate, cliffMonths and totalMonths.');
  });
});

describe('cofounderSplitMarkdown: the split as a Markdown document (round 40)', () => {
  const r = cofounderSplit(WEIGHTED);
  const md = cofounderSplitMarkdown(r);

  it('writes the heading, the notice and the split table with every share to two decimals and a 100.00% total', () => {
    expect(md.startsWith('# Cofounder equity split\n\nPlanning model, not legal or tax advice.\n')).toBe(true);
    expect(md).toContain(
      '## Split\n\n| Cofounder | Title | Role | Commitment | Idea | Points | Share |\n|---|---|---:|---:|---:|---:|---:|\n' +
        '| Ana | CEO | 9 | 10 | 8 | 910 | 42.72% |\n| Ben | CTO | 7 | 8 | 6 | 710 | 33.33% |\n| Cy | Design | 5 | 6 | 4 | 510 | 23.95% |\n' +
        '| **Total** |  |  |  |  | 2,130 | **100.00%** |',
    );
    // The column headers are the factors that count, in canonical order; the scores are the weighted ones only.
    expect(md).not.toContain('Capital |');
    expect(md).toContain('Points = factor weight x score (scores 0 to 10; a missing score counts as 0). Shares are rounded to 0.01% by largest remainder (ties go to the earlier cofounder), so they add up to exactly 100.00%.');
  });

  it('writes the factor weights table with each weight and its share of the total', () => {
    expect(md).toContain('## Factor weights\n\n| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 40 | 40% |\n| Commitment | 35 | 35% |\n| Idea | 25 | 25% |\n\nWeights are relative; a factor left out has weight 0.');
  });

  it('writes the vesting terms, the cliff date and every month of the schedule', () => {
    expect(md).toContain(
      '## Vesting\n\n- Start date: 2026-01-01\n- Cliff: 12 months (cliff date 2027-01-01)\n- Vesting period: 48 months (fully vested 2030-01-01)\n- Nothing vests before the cliff; at the cliff 12/48 of each grant vests, then 1/48 each month.',
    );
    expect(md).toContain('## Monthly vesting schedule\n\nCumulative percent of the company vested on each date.\n');
    expect(md).toContain('| Month | Date | Ana | Ben | Cy | Total |\n|---:|---|---:|---:|---:|---:|\n| 1 | 2026-02-01 | 0% | 0% | 0% | 0% |');
    expect(md).toContain('| 11 | 2026-12-01 | 0% | 0% | 0% | 0% |');
    expect(md).toContain('| 12 | 2027-01-01 | 10.68% | 8.3325% | 5.9875% | 25% |');
    expect(md).toContain('| 13 | 2027-02-01 | 11.57% | 9.0269% | 6.4865% | 27.0834% |');
    expect(md).toContain('| 24 | 2028-01-01 | 21.36% | 16.665% | 11.975% | 50% |');
    expect(md).toContain('| 48 | 2030-01-01 | 42.72% | 33.33% | 23.95% | 100% |');
    // One table row per month, no more and no fewer, and no Warnings section when there are none.
    expect(md.match(/^\| \d+ \| \d{4}-\d{2}-\d{2} \|/gm)).toHaveLength(48);
    expect(md).not.toContain('## Warnings');
    expect(md.endsWith('\n---\n\n*Planning model, not legal or tax advice.*\n')).toBe(true);
    // Deterministic: the same result gives the same document, and the result is not mutated.
    const copy = structuredClone(r);
    expect(cofounderSplitMarkdown(r)).toBe(md);
    expect(r).toEqual(copy);
  });

  it('writes the no-cliff wording and a warning list; whole shares show two decimals', () => {
    const noCliff = cofounderSplit({ cofounders: [{ name: 'Ana', scores: { role: 3 } }, { name: 'Ben', scores: { role: 1 } }], vesting: { startDate: '2026-01-31', cliffMonths: 0, totalMonths: 24 } });
    const m = cofounderSplitMarkdown(noCliff);
    expect(m).toContain('| Ana | – | 3 | 3 | 75.00% |\n| Ben | – | 1 | 1 | 25.00% |\n| **Total** |  |  | 4 | **100.00%** |');
    expect(m).toContain('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 1 | 100% |');
    expect(m).toContain('- Start date: 2026-01-31\n- Cliff: none\n- Vesting period: 24 months (fully vested 2028-01-31)\n- 1/24 of each grant vests each month; first vest 2026-02-28.');
    // Month 1 without a cliff: 75% x 1/24 = 3.125%, 25% x 1/24 = 1.0417%, total 4.1667%; month 24: fully vested.
    expect(m).toContain('| 1 | 2026-02-28 | 3.125% | 1.0417% | 4.1667% |');
    expect(m).toContain('| 24 | 2028-01-31 | 75% | 25% | 100% |');
    expect(m).toContain('## Warnings\n\n- No cliff: equity starts vesting in month 1; a 12-month cliff is the common default.');
    expect(m).not.toContain('The cliff equals the vesting period');
  });

  it('escapes names, titles and warnings so Markdown is literal and no raw HTML gets through', () => {
    const evil = cofounderSplit({
      cofounders: [
        { name: 'Acme *Labs* [Inc.] | <b>x</b>', title: 'CEO_1 #2', scores: { role: 1 } },
        { name: 'Ben ~Co~ `x` \\ y', scores: { role: 1 } },
      ],
      vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
    });
    const m = cofounderSplitMarkdown(evil);
    expect(m).toContain('| Acme \\*Labs\\* \\[Inc.\\] \\| &lt;b&gt;x&lt;/b&gt; | CEO\\_1 \\#2 | 1 | 1 | 50.00% |');
    expect(m).toContain('| Ben \\~Co\\~ \\`x\\` \\\\ y | – | 1 | 1 | 50.00% |');
    expect(m).toContain('| **Total** |  |  | 2 | **100.00%** |');
    expect(m).toContain('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 1 | 100% |');
    expect(m).toContain('- 50/50 split: equal partners can deadlock; agree a tie-breaker in your founders\' agreement.');
    expect(m).not.toContain('<b>');
  });
});
