/**
 * QA hardening, round 40 (2026-12-27): cofounder_split warnings and totals.
 *
 * 1. A cofounder whose weighted points are positive but tiny can still round to 0.00% (under 0.01%). The warning
 *    said "no points from the weighted factors" even though the table right above it showed their points.
 * 2. The Points column is rounded per cofounder to 4 decimals and the Total row separately: with fractional points
 *    the column did not add up to the total it printed (0.33333 x 3 printed 0.3333 + 0.3333 + 0.3333 = 0.9999
 *    against a Total of 1). totalPoints is the sum of the cofounders' points, so it is now the sum of the rounded
 *    points the table shows.
 */
import { describe, expect, it } from 'vitest';
import { cofounderSplit } from '../src/cofounder-split';

describe('round 40: cofounder_split warnings are honest about a 0.00% cofounder', () => {
  it('says a cofounder with positive points below 0.01% has points, not that they have none', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 0.00008 } },
        { name: 'Cy', scores: { role: 5 } },
      ],
    });
    const ben = r.cofounders.find((c) => c.name === 'Ben')!;
    expect(ben.points).toBeGreaterThan(0);
    expect(ben.points).toBe(0.0001);
    expect(ben.basisPoints).toBe(0);
    expect(ben.percentage).toBe(0);
    // Ben's exact share is 0.00008 / 15.00008 = 0.0005%, under the 0.01% rounding step.
    expect(r.warnings).toContain('Ben gets 0%: their points are positive, but their share is under 0.01% and rounds to 0.00%.');
    expect(r.warnings.some((w) => w.includes('no points'))).toBe(false);
    // The others are unchanged: 66.67% and 33.33%, adding up with 0.00% to exactly 100.
    expect(r.cofounders.reduce((s, c) => s + c.basisPoints, 0)).toBe(10000);
  });

  it('still says "no points" for a cofounder who really scored nothing on the weighted factors', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: {} },
        { name: 'Cy', scores: { role: 5 } },
      ],
    });
    expect(r.cofounders.find((c) => c.name === 'Ben')!.points).toBe(0);
    expect(r.warnings).toContain('Ben gets 0%: no points from the weighted factors.');
  });

  it('a positive weight too small for 6 decimals is not called weight 0 in its warning', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 5 } },
      ],
      factorWeights: { role: 1000, commitment: 1e-9 },
    });
    expect(r.warnings).toContain('Factor "commitment" has weight <0.000001, but no cofounder scored it; it does not affect the split.');
  });

  it('a cofounder with a positive score under a tiny weight is also told their points are positive', () => {
    // weight 1e-9 x score 10 = 1e-8 points: positive, rounds to 0 at 4 decimals, share 0.00%.
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { commitment: 10 } },
      ],
      factorWeights: { role: 1000, commitment: 1e-9 },
    });
    expect(r.warnings).toContain('Ben gets 0%: their points are positive, but their share is under 0.01% and rounds to 0.00%.');
    expect(r.warnings.some((w) => w.includes('no points'))).toBe(false);
  });
});

describe('round 40: the Points column adds up to the total', () => {
  it('three equal fractional scores: each 0.3333, total 0.9999 (was 1 against rows adding to 0.9999)', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 0.33333 } },
        { name: 'Ben', scores: { role: 0.33333 } },
        { name: 'Cy', scores: { role: 0.33333 } },
      ],
    });
    expect(r.cofounders.map((c) => c.points)).toEqual([0.3333, 0.3333, 0.3333]);
    expect(r.totalPoints).toBe(0.9999);
    // Shares are still computed from the exact points: 33.34 / 33.33 / 33.33.
    expect(r.cofounders.map((c) => c.basisPoints)).toEqual([3334, 3333, 3333]);
  });

  it('rows always add up to totalPoints, and percentages to exactly 100', () => {
    const r = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 7.123456, commitment: 8.5, idea: 3.333333 } },
        { name: 'Ben', scores: { role: 2.000001, commitment: 9.999999, capital: 1.25 } },
        { name: 'Cy', scores: { idea: 0.777777, capital: 6.000003 } },
        { name: 'Dee', scores: { role: 3.000003, commitment: 0.111111, idea: 4.444445 } },
      ],
      factorWeights: { role: 13.7, commitment: 29.3, idea: 17.1, capital: 41.9 },
    });
    const rows = Math.round(r.cofounders.reduce((s, c) => s + c.points, 0) * 1e4) / 1e4;
    expect(rows).toBe(r.totalPoints);
    expect(r.totalPoints).toBeGreaterThan(0);
    expect(r.cofounders.reduce((s, c) => s + c.basisPoints, 0)).toBe(10000);
  });
});
