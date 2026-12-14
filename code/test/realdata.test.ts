/**
 * Real-data pass: two realistic worked examples, checked against numbers derived
 * independently of the engine (fixtures/reference.ts, closed-form algebra) and against
 * values worked out by hand. "To the cent or share" means |difference| < 0.005.
 *
 * Fixtures: fixtures/realdata-captable.json (Series A with two post-money SAFEs and a
 * pool top-up) and fixtures/realdata-runway.json (18 months, four hires, a raise).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, requiredRaise, simulateRunway, type CapTableInput, type RunwayInput } from '../src/index';
import { refMonth, refRunwaySummary, referenceCapTable, referencePreMoneyCapTable } from './fixtures/reference';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = <T>(name: string): T => JSON.parse(readFileSync(path.join(here, 'fixtures', name), 'utf8')) as T;

/** To the cent (money) or to the share (share counts): |a - b| < 0.005. */
const CENT = 2;

type CapFixture = CapTableInput & {
  safes: Array<{ id: string; investor: string; amount: number; cap: number; discountPct: number }>;
  round: { name: string; investor: string; preMoney: number; investment: number; targetPoolPct: number };
  exitValue: number;
};
const cap = fixture<CapFixture>('realdata-captable.json');
const runway = fixture<Required<Omit<RunwayInput, 'startMonth' | 'currency'>> & RunwayInput>('realdata-runway.json');

const holderShares = cap.holders.reduce((a, h) => a + h.shares, 0);
const F = holderShares + cap.optionsGranted! + cap.optionPoolAvailable!;

describe('real data: Series A cap table with two post-money SAFEs and a pool top-up', () => {
  const engine = computeCapTable(cap);
  const ref = referenceCapTable(
    { fullyDilutedBefore: F, poolAvailable: cap.optionPoolAvailable!, safes: cap.safes, round: cap.round },
    ['cap', 'discount'],
  );

  it('matches values worked out by hand', () => {
    // F = 10,000,000. Angel SAFE: 500k / 8M cap = 6.25% of company capitalization.
    // Seed SAFE converts at the 20% discount: k = 1.5M / (50M x 0.8) = 0.0375,
    // shares = k (F - A (1 - 0.0625)) / (0.68 x 0.9375 - k) = 0.0375 x 9,062,500 / 0.6.
    expect(F).toBe(10_000_000);
    expect(engine.safeConversions[1]!.shares).toBeCloseTo(566_406.25, CENT);
    // Company capitalization = (F + 566,406.25) / 0.9375; post FD = (cap - 1M pool) / 0.68.
    expect(engine.safeConversions[0]!.shares).toBeCloseTo(704_427.08, CENT);
    expect(engine.totalAfter).toBeCloseTo(15_104_166.67, CENT);
    // Price = $50M post / post FD = 96/29.
    expect(engine.pricePerShare!).toBeCloseTo(96 / 29, 9);
    expect(engine.poolTopUp).toBeCloseTo(812_500, CENT); // 12% x post FD - 1,000,000
    expect(engine.newInvestorShares).toBeCloseTo(3_020_833.33, CENT); // exactly 20% of post FD
    expect(engine.founderPctBefore).toBeCloseTo(80, 9);
    expect(engine.founderPctAfter).toBeCloseTo((8_000_000 / (362_500_000 / 24)) * 100, 9); // 52.966%
  });

  it('picks the same conversion basis as the YC definitions', () => {
    expect(engine.safeConversions.map((s) => s.basis)).toEqual(ref.safeBasis);
    // Angel: cap price 8M / 11,270,833 = $0.7098 beats the $2.648 discount price.
    expect(engine.safeConversions[0]!.price!).toBeCloseTo(8_000_000 / ref.companyCap, 9);
    // Seed: cap price 36M / 11,270,833 = $3.194 loses to the discount price 0.8 x $3.3103 = $2.648.
    expect(engine.safeConversions[1]!.price!).toBeCloseTo(ref.price! * 0.8, 9);
  });

  it('matches the independent reference to the share and the cent for every row', () => {
    const shares = new Map(engine.rows.map((r) => [r.id, r.sharesAfter]));
    for (const h of cap.holders) expect(shares.get(h.id!), h.name).toBe(h.shares);
    expect(shares.get('options-granted')).toBe(cap.optionsGranted);
    expect(shares.get('safe-angel')!).toBeCloseTo(ref.safeShares[0]!, CENT);
    expect(shares.get('safe-seed')!).toBeCloseTo(ref.safeShares[1]!, CENT);
    expect(shares.get('option-pool')!).toBeCloseTo(cap.optionPoolAvailable! + ref.poolTopUp, CENT);
    expect(shares.get('new-investors')!).toBeCloseTo(ref.newInvestorShares, CENT);
    expect(engine.totalAfter).toBeCloseTo(ref.postFD, CENT);
    expect(engine.pricePerShare!).toBeCloseTo(ref.price!, 9);

    // Values at the round price, to the cent.
    for (const row of engine.rows) {
      expect(row.value!, row.name).toBeCloseTo(row.sharesAfter * ref.price!, CENT);
    }
    expect(engine.rows.find((r) => r.id === 'new-investors')!.value).toBe(10_000_000);
    expect(engine.postMoney).toBe(50_000_000);
    expect(engine.rows.reduce((a, r) => a + r.pctAfter, 0)).toBeCloseTo(100, 9);
  });

  it('shows the SAFEs as-converted at their caps before the round is priced', () => {
    const before = computeCapTable({ ...cap, round: null });
    const refBefore = referenceCapTable(
      { fullyDilutedBefore: F, poolAvailable: cap.optionPoolAvailable!, safes: cap.safes, round: null },
      ['cap', 'cap'],
    );
    // Company capitalization = 10M / (1 - 0.0625 - 0.041667) = 11,162,790.70.
    expect(before.totalAfter).toBeCloseTo(11_162_790.7, CENT);
    expect(before.totalAfter).toBeCloseTo(refBefore.companyCap, CENT);
    expect(before.safeConversions[0]!.shares).toBeCloseTo(refBefore.safeShares[0]!, CENT); // 697,674.42
    expect(before.safeConversions[1]!.shares).toBeCloseTo(refBefore.safeShares[1]!, CENT); // 465,116.28
    // Post-money SAFE ownership is exactly amount / cap.
    expect(before.safeConversions[0]!.pctAfter).toBeCloseTo(6.25, 9);
    expect(before.safeConversions[1]!.pctAfter).toBeCloseTo((1.5 / 36) * 100, 9);
  });

  it('splits an exit pro rata over issued shares and options, to the cent', () => {
    const payouts = exitPayouts(engine, cap.exitValue);
    const unissuedAfter = cap.optionPoolAvailable! + ref.poolTopUp;
    const paidShares = ref.postFD - unissuedAfter;
    const byId = new Map(payouts.map((p) => [p.id, p.payout]));
    expect(byId.get('h-ceo')!).toBeCloseTo((4_500_000 / paidShares) * cap.exitValue, CENT); // $67,711,598.75
    expect(byId.get('new-investors')!).toBeCloseTo((ref.newInvestorShares / paidShares) * cap.exitValue, CENT);
    expect(byId.get('safe-seed')!).toBeCloseTo((ref.safeShares[1]! / paidShares) * cap.exitValue, CENT);
    expect(byId.has('option-pool')).toBe(false);
    expect(payouts.reduce((a, p) => a + p.payout, 0)).toBeCloseTo(cap.exitValue, CENT);
  });
});

describe('real data: pre-money SAFEs follow the YC pre-money definition (regression)', () => {
  // Same company, but the SAFEs are the older pre-money form, both converting at their caps.
  const safes = [
    { investor: 'Angel', amount: 500_000, kind: 'pre-money' as const, cap: 8_000_000 },
    { investor: 'Seed', amount: 1_000_000, kind: 'pre-money' as const, cap: 16_000_000 },
  ];
  const round = { preMoney: 40_000_000, investment: 10_000_000, targetPoolPct: 12 };
  const engine = computeCapTable({ ...cap, safes, round });
  const ref = referencePreMoneyCapTable(F, cap.optionPoolAvailable!, safes, round);

  it('includes the round pool top-up in the cap price denominator', () => {
    // postFD = 1.125 x 9M / (1 - 0.2 - 0.12 x 1.125) = 15,225,563.91; top-up = 827,067.67.
    expect(ref.postFD).toBeCloseTo(15_225_563.91, CENT);
    expect(ref.poolTopUp).toBeCloseTo(827_067.67, CENT);
    expect(engine.poolTopUp).toBeCloseTo(ref.poolTopUp, CENT);
    expect(engine.totalAfter).toBeCloseTo(ref.postFD, CENT);
    expect(engine.pricePerShare!).toBeCloseTo(ref.price, 9);
    engine.safeConversions.forEach((s, i) => {
      expect(s.basis).toBe('cap');
      expect(s.shares).toBeCloseTo(ref.safeShares[i]!, CENT); // 676,691.73 each
      expect(s.price!).toBeCloseTo(safes[i]!.cap / (F + ref.poolTopUp), 9);
    });
    // The bug this guards against: dividing by the capitalization before the top-up gave
    // 625,000 shares each, under-issuing the pre-money SAFE holders by ~51,692 shares each.
    expect(engine.safeConversions[0]!.shares - 625_000).toBeGreaterThan(51_000);
  });

  it('still prices pre-money SAFEs against the pre-SAFE capitalization when no round is modelled', () => {
    const noRound = computeCapTable({ ...cap, safes, round: null });
    expect(noRound.safeConversions[0]!.shares).toBeCloseTo(625_000, CENT);
    expect(noRound.safeConversions[1]!.shares).toBeCloseTo(625_000, CENT);
  });
});

describe('real data: 18-month runway with hires, one-offs and a raise', () => {
  const engine = simulateRunway(runway);
  const horizon = runway.horizonMonths!;

  it('matches the closed-form reference every month, to the cent', () => {
    expect(engine.months).toHaveLength(horizon);
    for (const m of engine.months) {
      const r = refMonth(runway as never, m.month);
      const at = `month ${m.month}`;
      expect(m.revenue, at).toBeCloseTo(r.revenue, CENT);
      expect(m.grossProfit, at).toBeCloseTo(r.grossProfit, CENT);
      expect(m.payroll, at).toBeCloseTo(r.payroll, CENT);
      expect(m.opex, at).toBeCloseTo(r.opex, CENT);
      expect(m.oneOffs, at).toBeCloseTo(r.oneOffs, CENT);
      expect(m.raised, at).toBeCloseTo(r.raised, CENT);
      expect(m.netBurn, at).toBeCloseTo(r.netBurn, CENT);
      expect(m.cashEnd, at).toBeCloseTo(r.cashEnd, CENT);
    }
  });

  it('matches values worked out by hand', () => {
    // Month 1: 128,000 payroll + 31,000 opex - 0.78 x 42,000 = 126,240 burn.
    expect(engine.currentNetBurn).toBe(126_240);
    expect(engine.months[0]!.cashEnd).toBe(1_723_760);
    // Month 2: payroll 145,500; opex 31,465; gross profit 0.78 x 44,940 = 35,053.20.
    expect(engine.months[1]!.netBurn).toBe(141_911.8);
    expect(engine.months[1]!.cashEnd).toBe(1_581_848.2);
    // Month 3 adds the 38,000 SOC 2 audit and is the peak burn month.
    expect(engine.peakNetBurn).toBe(177_930.05);
    // Low point is the month before the raise.
    expect(engine.minCashMonth).toBe(10);
    expect(engine.months[9]!.label).toBe('2027-10');
    expect(engine.months[10]!.raised).toBe(2_500_000);
  });

  it('summarizes the plan the same way as the reference', () => {
    const ref = refRunwaySummary(runway as never, horizon);
    expect(engine.status).toBe('beyond-horizon');
    expect(engine.cashOutMonth).toBe(ref.cashOutMonth);
    expect(engine.breakevenMonth).toBe(ref.breakevenMonth);
    expect(engine.minCash).toBeCloseTo(ref.minCash, CENT); // 325,842.46
    expect(engine.endCash).toBeCloseTo(ref.endCash, CENT); // 1,683,637.66
    expect(engine.totalRaised).toBe(2_500_000);
  });

  it('without the raise: runs out in month 12 and needs the shortfall to reach 18 months', () => {
    const noRaise = { ...runway, raises: [] };
    const e = simulateRunway(noRaise);
    const ref = refRunwaySummary(noRaise as never, horizon);
    expect(e.status).toBe('default-dead');
    expect(e.cashOutMonth).toBe(12);
    expect(e.cashOutLabel).toBe('2027-12');
    expect(ref.cashOutMonth).toBe(12);
    expect(e.runwayMonths).toBeCloseTo(ref.runwayMonths!, CENT); // 11.96
    expect(e.minCash).toBeCloseTo(ref.minCash, CENT);
    // The smallest cash added today that keeps 18 months non-negative is the deepest shortfall.
    expect(requiredRaise(noRaise, 18)).toBe(Math.ceil(-ref.minCash)); // 816,363
    expect(requiredRaise(runway, 18)).toBe(0);
  });
});
