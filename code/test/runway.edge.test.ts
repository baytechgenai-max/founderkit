import { describe, expect, it } from 'vitest';
import { requiredRaise, simulateRunway, type RunwayInput } from '../src/runway';

/**
 * Runway edge cases the seeded fuzz suite does not pin: a plan that reaches breakeven and
 * then burns again, and the "required raise" answer checked against the simulation itself.
 */

type Rng = () => number;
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

function makePlan(rng: Rng): RunwayInput {
  return {
    cash: randInt(rng, 0, 40) * 50_000,
    monthlyRevenue: randInt(rng, 0, 30) * 5_000,
    revenueGrowthPct: randInt(rng, -5, 15),
    grossMarginPct: randInt(rng, 50, 95),
    monthlyPayroll: randInt(rng, 0, 20) * 5_000,
    monthlyOpex: randInt(rng, 0, 10) * 2_000,
    opexGrowthPct: randInt(rng, 0, 3),
    hires: Array.from({ length: randInt(rng, 0, 3) }, () => ({ month: randInt(rng, 1, 36), monthlyCost: randInt(rng, 5, 40) * 1_000 })),
    raises: rng() < 0.3 ? [{ month: randInt(rng, 1, 24), amount: randInt(rng, 5, 40) * 50_000 }] : [],
    oneOffs: rng() < 0.3 ? [{ month: randInt(rng, 1, 24), amount: randInt(rng, 1, 20) * 5_000 }] : [],
  };
}

const PLANS = (() => {
  const rng = mulberry32(0x7a11_0ff5);
  return Array.from({ length: 400 }, () => makePlan(rng));
})();

describe('a plan that breaks even and then burns again', () => {
  it('says the burn returns, instead of only "already profitable"', () => {
    // Profitable now (revenue 100K vs costs 90K); a 50K/month hire in month 3 brings back
    // a 40K/month burn. Before the fix the only insight was "Already profitable ...
    // Runway is not the constraint." and the 40K/month burn was never mentioned.
    const r = simulateRunway({ cash: 5_000_000, monthlyRevenue: 100_000, grossMarginPct: 100, monthlyPayroll: 60_000, monthlyOpex: 30_000, hires: [{ month: 3, monthlyCost: 50_000 }], startMonth: '2027-01' });
    expect(r.status).toBe('profitable');
    expect(r.insights.join(' ')).toContain('Operating burn returns in 2027-03 and reaches $40K/month');
  });

  it('says so for a default-alive plan whose later hire drains the cash at the horizon', () => {
    // Breakeven in month 14, then a 200K/month hire in month 20: the horizon ends at the
    // lowest cash of the plan, about one month of burn left.
    const r = simulateRunway({ cash: 2_000_000, monthlyRevenue: 50_000, revenueGrowthPct: 5, grossMarginPct: 100, monthlyPayroll: 60_000, monthlyOpex: 30_000, hires: [{ month: 20, monthlyCost: 200_000 }] });
    expect(r.status).toBe('default-alive');
    expect(r.endCash).toBe(r.minCash);
    expect(r.insights.join(' ')).toMatch(/Operating burn returns in M20 and reaches \$164K\/month; \$152K is left at the end of the 36-month horizon/);
  });

  it('mentions a returning burn exactly when one exists after breakeven (seeded)', () => {
    let seen = 0;
    for (const [i, plan] of PLANS.entries()) {
      const r = simulateRunway(plan);
      if (r.status !== 'profitable' && r.status !== 'default-alive') continue;
      const returns = r.months.some((m) => m.month > r.breakevenMonth! && m.netBurn - m.oneOffs > 0.5);
      if (returns) seen += 1;
      expect(r.insights.some((line) => line.startsWith('Operating burn returns')), `plan #${i} ${JSON.stringify(plan)}`).toBe(returns);
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('requiredRaise against the simulation (seeded)', () => {
  it('is the smallest whole amount that keeps cash at or above zero over the target months', () => {
    let positive = 0;
    for (const [i, plan] of PLANS.entries()) {
      const months = 1 + (i % 36);
      const raise = requiredRaise(plan, months);
      const label = `plan #${i} over ${months} months ${JSON.stringify(plan)}`;
      expect(Number.isInteger(raise) && raise >= 0, label).toBe(true);
      // Within a cent: the simulation reports cash rounded to cents.
      expect(simulateRunway({ ...plan, cash: plan.cash + raise, horizonMonths: months }).minCash, label).toBeGreaterThanOrEqual(-0.01);
      if (raise > 0) {
        positive += 1;
        expect(simulateRunway({ ...plan, cash: plan.cash + raise - 1, horizonMonths: months }).minCash, label).toBeLessThan(0);
      }
    }
    expect(positive).toBeGreaterThan(50);
  });
});
