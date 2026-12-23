/**
 * Option exercise cash carried into the company's cash and the exit proceeds; option grants made after a priced
 * round's close (afterRound).
 *
 * Hand-computed:
 * - Founders 8M, pool 1M, Alice 1M options at $0.10 with 400,000 exercised: exercise cash $40,000. Cash $1,000,000
 *   in the bank and $100,000/month burn: 10.0 months without it, 10.4 months with it (cash-out month 11).
 * - Exit at $10M: common price 10/9, Alice's unexercised 600,000 options are paid their spread; strike cash $60,000
 *   withheld at the exit + $40,000 paid at exercise = $100,000 company proceeds — the same as the $100,000 strike
 *   cash when all 1,000,000 options are exercised at the exit (in the money: exercising moves cash between the
 *   exercise and the exit, not the total).
 * - After the round: Founders 8M, pool 1M, Seed $1M at $9M pre (no pool top-up), price $1.00, 1,000,000 new shares,
 *   total 10,000,000. A grant of 200,000 options at $0.10 made after the round's close comes out of the post-round
 *   pool: the price stays $1.00 (a before-round grant would raise the price denominator to 9.2M: $0.978), the pool
 *   falls to 800,000, the total stays 10,000,000, Founders stay 80% after (86.96% before a before-round grant would
 *   make them 78.26% after), Alice's 200,000 options are 2% fully diluted.
 *
 * QA round 29 (hand-computed in the tests):
 * - Scenarios: the plan with the $40,000 in the bank ($1.04M, $100K payroll, $10K MRR growing 5%, 80% margin) has
 *   one Base case equal to simulateRunway (11.6 months, -$1.79M lowest cash), not the $40,000 added twice.
 * - Dissolution: with $1M left to distribute (p = 1/9, strike cash $60,000 withheld, payouts $940,000) the
 *   $40,000 already paid at exercise is in the pot: optionCash $40,000, companyProceeds $60,000 (a sale: $100,000);
 *   a $1.5M pot behind a $2M Seed preference leaves the options out of the money: companyProceeds $0.
 */
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  computeRoundPath,
  exitWaterfall,
  optionExerciseCash,
  runwayScenarios,
  runwayWithOptionCash,
  simulateRunway,
  type CapTableInput,
  type OptionGrant,
} from '../src/index';

const close = (got: number, want: number, digits = 4): void => {
  expect(got).toBeCloseTo(want, digits);
};

const grant = (over: Partial<OptionGrant> = {}): OptionGrant => ({ holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, ...over });
const base = (over: Partial<CapTableInput> = {}): CapTableInput => ({
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionPoolAvailable: 1_000_000,
  ...over,
});

describe('optionExerciseCash', () => {
  it('sums exercised x strike like CapTableResult.optionCash', () => {
    expect(optionExerciseCash({ optionGrants: [grant({ exercised: 400_000 })] })).toBe(40_000);
    const ct = computeCapTable(base({ optionGrants: [grant({ exercised: 400_000 })] }));
    expect(ct.optionCash).toBe(40_000);
    expect(optionExerciseCash({ optionGrants: [grant({ exercised: 400_000 })] })).toBe(ct.optionCash);
  });

  it('is 0 without grants, ignores a 0-share row and invalid rows, caps exercised at shares and the strike at 1e12', () => {
    expect(optionExerciseCash(undefined)).toBe(0);
    expect(optionExerciseCash({})).toBe(0);
    expect(optionExerciseCash({ optionGrants: [grant({ shares: 0, exercised: 0 })] })).toBe(0);
    expect(optionExerciseCash({ optionGrants: [grant({ strikePrice: -1, exercised: 400_000 })] })).toBe(0);
    expect(optionExerciseCash({ optionGrants: [grant({ exercised: 5_000_000 })] })).toBe(100_000);
    expect(optionExerciseCash({ optionGrants: [grant({ shares: 1_000_000, strikePrice: 1e15, exercised: 1_000_000 })] })).toBe(1e18);
    expect(optionExerciseCash({ optionGrants: [grant({ exercised: 400_000, id: 'g1' }), { holder: 'Bob', shares: 500_000, strikePrice: 0.5, exercised: 100_000, id: 'g2' }] })).toBe(90_000);
  });
});

describe('runway: option exercise cash is part of the cash in the bank', () => {
  const plan = { cash: 1_000_000, monthlyPayroll: 100_000, monthlyOpex: 0, horizonMonths: 36 };

  it('runway months and cash-out month are computed from cash plus exercised x strike', () => {
    const plain = simulateRunway(plan);
    expect(plain.runwayMonths).toBe(10);
    expect(plain.cashOutMonth).toBe(11);
    const planAfter = runwayWithOptionCash(plan, { optionGrants: [grant({ exercised: 400_000 })] });
    const r = simulateRunway(planAfter);
    expect(r.input.cash).toBe(1_040_000);
    expect(r.input.cashFromExercises).toBe(40_000);
    expect(r.runwayMonths).toBe(10.4);
    expect(r.cashOutMonth).toBe(11);
    expect(r.insights.join(' ')).toContain('$40K from option exercises');
  });

  it('leaves the plan unchanged without exercised options and does not mutate the plan', () => {
    const p = { ...plan };
    expect(runwayWithOptionCash(p, { optionGrants: [grant()] })).toBe(p);
    expect(runwayWithOptionCash(p, undefined)).toBe(p);
    expect(runwayWithOptionCash(p, { optionGrants: [grant({ exercised: 100_000 })] })).toEqual({ ...plan, cashFromExercises: 10_000 });
    expect(p).toEqual(plan);
  });

  it('a not-written runway with only exercise cash has cash in the bank (no burn yet, not not-started)', () => {
    const r = simulateRunway(runwayWithOptionCash({ cash: 0 }, { optionGrants: [grant({ exercised: 400_000 })] }));
    expect(r.input.cash).toBe(40_000);
    expect(r.status).toBe('no-burn');
  });

  it('the whole projection starts from the higher cash (end cash and lowest cash)', () => {
    const raw = { cash: 1_000_000, monthlyPayroll: 100_000, horizonMonths: 36 };
    const r = simulateRunway(runwayWithOptionCash(raw, { optionGrants: [grant({ exercised: 400_000 })] }));
    expect(r.months[0]!.cashEnd).toBe(940_000);
    expect(r.endCash).toBe(40_000 - 100_000 * 26);
  });

  it('the four scenarios count the exercise cash once: the base case is the plan itself (QA round 29)', () => {
    // Plan with revenue so the scenarios differ: $1M + $40,000 = $1.04M in the bank, $100K payroll, $10K MRR
    // growing 5%/month. The base scenario must equal simulateRunway(plan), not the cash with $40,000 added twice.
    const raw = { ...plan, monthlyRevenue: 10_000, revenueGrowthPct: 5 };
    const withEx = runwayWithOptionCash(raw, { optionGrants: [grant({ exercised: 400_000 })] });
    const direct = simulateRunway(withEx);
    const [base, optimistic, pessimistic, lean] = runwayScenarios(withEx).map((s) => s.result);
    expect(direct.input.cash).toBe(1_040_000);
    for (const sc of [base!, optimistic!, pessimistic!, lean!]) expect(sc.input.cash).toBe(1_040_000);
    expect(base!.runwayMonths).toBe(direct.runwayMonths);
    expect(base!.minCash).toBe(direct.minCash);
    expect(base!.endCash).toBe(direct.endCash);
    // Without exercise cash the scenarios are the plan as entered, as before.
    const plain = runwayScenarios(raw);
    expect(plain[0]!.result.input.cash).toBe(1_000_000);
    expect(plain[0]!.result.runwayMonths).toBe(simulateRunway(raw).runwayMonths);
  });
});

describe('exit: the company receives exercise cash and the strike on in-the-money options', () => {
  it('base case: optionCash $40,000 + strikeCash $60,000 = companyProceeds $100,000; payouts + strikeCash = exit', () => {
    const r = computeCapTable(base({ optionGrants: [grant({ exercised: 400_000 })] }));
    const w = exitWaterfall(r, 10_000_000);
    close(w.strikeCash, 60_000, 6);
    expect(w.optionCash).toBe(40_000);
    expect(w.companyProceeds).toBe(100_000);
    close(w.payouts.reduce((s, p) => s + p.payout, 0) + w.strikeCash, 10_000_000, 4);
  });

  it('in the money: the company proceeds by the exit are the same exercised or not (the strike is paid once)', () => {
    const none = exitWaterfall(computeCapTable(base({ optionGrants: [grant()] })), 10_000_000);
    const part = exitWaterfall(computeCapTable(base({ optionGrants: [grant({ exercised: 400_000 })] })), 10_000_000);
    const all = exitWaterfall(computeCapTable(base({ optionGrants: [grant({ exercised: 1_000_000 })] })), 10_000_000);
    close(none.companyProceeds, 100_000, 6);
    close(part.companyProceeds, 100_000, 6);
    close(all.companyProceeds, 100_000, 6);
    expect(all.strikeCash).toBe(0);
    expect(all.optionCash).toBe(100_000);
  });

  it('out of the money at the exit: no strike cash at the exit, the exercise cash is still the company proceeds', () => {
    // $0.10 strike exercised at 400,000; a $2.00 exit price is above the strike. Use a strike above the exit price:
    const g = grant({ shares: 1_000_000, strikePrice: 2, exercised: 400_000 });
    const w = exitWaterfall(computeCapTable({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }], optionGrants: [g] }), 10_000_000);
    expect(w.strikeCash).toBe(0);
    expect(w.optionCash).toBe(800_000);
    expect(w.companyProceeds).toBe(800_000);
  });

  it('after later rounds the exercise cash paid in the priced round is still the company proceeds', () => {
    const input = base({
      optionGrants: [grant({ exercised: 400_000 })],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
      laterRounds: [{ name: 'Series A', preMoney: 30_000_000, investment: 5_000_000 }],
    });
    const path = computeRoundPath(input);
    expect(path.optionCash).toBe(40_000);
    expect(path.final.optionCash).toBe(0); // no new exercise in Series A
    const w = exitWaterfall(path.final, 50_000_000, { optionCash: path.optionCash });
    close(w.strikeCash, 60_000, 6);
    expect(w.optionCash).toBe(40_000);
    expect(w.companyProceeds).toBe(100_000);
    // Without the path's cash the exit would only show the $60,000 withheld at the exit.
    expect(exitWaterfall(path.final, 50_000_000).companyProceeds).toBe(60_000);
  });

  it('in a dissolution the exercise cash already received is part of the amount left to distribute, not exit proceeds (QA round 29)', () => {
    // Founders 8M, pool 1M, Alice 1M at $0.10, 400,000 exercised ($40,000 already paid to the company). $1M left
    // to distribute: p = 1M / 9M = 1/9, options in the money: strike cash 600,000 x 0.10 = $60,000 withheld from
    // their spread; payouts = 1M - 60,000 = $940,000. The $40,000 is in the company's cash (the pot) if unspent:
    // counting it again as proceeds of the wind-down would double count it.
    const r = computeCapTable(base({ optionGrants: [grant({ exercised: 400_000 })] }));
    const w = exitWaterfall(r, 1_000_000, { dissolution: true });
    expect(w.dissolution).toBe(true);
    close(w.strikeCash, 60_000, 6);
    expect(w.optionCash).toBe(40_000);
    expect(w.companyProceeds).toBe(60_000); // the strike withheld at the wind-down only
    close(w.payouts.reduce((s, p) => s + p.payout, 0) + w.strikeCash, 1_000_000, 4);
    // The sale at the same value is unchanged: $40,000 already paid + $60,000 withheld = $100,000.
    const s = exitWaterfall(r, 1_000_000);
    expect(s.companyProceeds).toBe(100_000);
    // Short pot: Seed fund 2M preferred bought for $2M takes its $1.5M preference, nothing for the options
    // (out of the money): no strike cash and no company proceeds at the wind-down; the $40,000 is still reported.
    const short = computeCapTable({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 's', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
      ],
      optionGrants: [grant({ exercised: 400_000 })],
    });
    const ws = exitWaterfall(short, 1_500_000, { dissolution: true });
    expect(ws.strikeCash).toBe(0);
    expect(ws.optionCash).toBe(40_000);
    expect(ws.companyProceeds).toBe(0);
    close(ws.payouts.reduce((s, p) => s + p.payout, 0), 1_500_000, 4);
  });
});

describe('option grants after a round closes (afterRound)', () => {
  const round = { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000 };

  it('is granted out of the post-round pool: the round price and totals are those without the grant', () => {
    const before = computeCapTable(base({ round }));
    const after = computeCapTable(base({ round, optionGrants: [grant({ shares: 200_000, afterRound: true })] }));
    expect(after.pricePerShare).toBe(1);
    expect(after.pricePerShare).toBe(before.pricePerShare);
    expect(after.newInvestorShares).toBe(1_000_000);
    expect(after.totalBefore).toBe(9_000_000);
    expect(after.totalAfter).toBe(10_000_000);
    expect(after.poolTopUp).toBe(0);
    expect(after.founderPctBefore).toBeCloseTo((8 / 9) * 100, 6);
    expect(after.founderPctAfter).toBeCloseTo(80, 6);
    const pool = after.rows.find((x) => x.kind === 'pool')!;
    expect(pool.sharesBefore).toBe(1_000_000);
    expect(pool.sharesAfter).toBe(800_000);
    expect(pool.pctAfter).toBeCloseTo(8, 6);
    const opts = after.rows.find((x) => x.kind === 'options')!;
    expect(opts.sharesBefore).toBe(0);
    expect(opts.pctBefore).toBe(0);
    expect(opts.sharesAfter).toBe(200_000);
    expect(opts.pctAfter).toBeCloseTo(2, 6);
    expect(after.optionsOutstanding).toBe(200_000);
    expect(after.optionGrants[0]).toMatchObject({ shares: 200_000, unexercised: 200_000, afterRound: true, holderId: null });
    expect(after.insights.join(' ')).toContain('Granted after Seed closed, out of the post-round pool');
    // In the exit after the round her unexercised options are paid their spread, as any other grant.
    const w = exitWaterfall(after, 20_000_000);
    const alice = w.payouts.find((p) => p.name === 'Alice (options)')!;
    // $20M is above the $10M post-money (the Seed converts): price 20M / 9.2M, spread = 200,000 x (p - 0.10).
    close(alice.payout, 200_000 * (20_000_000 / 9_200_000 - 0.1), 4);
    close(w.payouts.reduce((s, p) => s + p.payout, 0) + w.strikeCash, 20_000_000, 3);
    expect(alice.takes).toBe('options');
    expect(w.strikeCash).toBe(20_000);
  });

  it('a grant BEFORE the round with the same terms is in the pre-money and dilutes the founders (price 9/9.2)', () => {
    const r = computeCapTable(base({ round, optionGrants: [grant({ shares: 200_000 })] }));
    close(r.pricePerShare!, 9_000_000 / 9_200_000, 9);
    close(r.newInvestorShares, 1_000_000 / (9_000_000 / 9_200_000), 4);
    expect(r.totalBefore).toBe(9_200_000);
    expect(r.optionsOutstanding).toBe(200_000);
    expect(r.rows.find((x) => x.kind === 'options')!.sharesBefore).toBe(200_000);
    expect(r.rows.find((x) => x.kind === 'pool')!.sharesAfter).toBe(1_000_000);
    expect(r.founderPctAfter).toBeCloseTo((8_000_000 / (10_000_000 + 222_222.222222)) * 100, 4);
    expect(r.optionGrants[0]!.afterRound).toBe(false);
  });

  it('exercising an after-round grant pays the company, issues common shares and leaves fully diluted ownership alone', () => {
    const r = computeCapTable(base({ round, optionGrants: [grant({ shares: 200_000, strikePrice: 0.5, exercised: 100_000, afterRound: true })] }));
    expect(r.pricePerShare).toBe(1);
    expect(r.totalAfter).toBe(10_000_000);
    expect(r.optionCash).toBe(50_000);
    expect(r.optionsExercised).toBe(100_000);
    expect(r.optionsOutstanding).toBe(100_000);
    expect(r.issuedSharesBefore).toBe(8_000_000);
    expect(r.issuedSharesAfterExercise).toBe(8_100_000);
    expect(r.optionGrants[0]).toMatchObject({ exercised: 100_000, unexercised: 100_000, cashPaid: 50_000, afterRound: true });
    expect(r.optionGrants[0]!.pctAfter).toBeCloseTo(1, 6); // 100,000 / 10,000,000
    expect(r.founderPctAfter).toBeCloseTo(80, 6);
    expect(r.rows.find((x) => x.kind === 'pool')!.sharesAfter).toBe(800_000);
    expect(r.rows.find((x) => x.kind === 'options')!.sharesAfter).toBe(100_000);
    expect(r.rows.find((x) => x.kind === 'employee')!.sharesAfter).toBe(100_000);
  });

  it('is refused when the post-round pool cannot cover it', () => {
    const input = base({ optionPoolAvailable: 100_000, round, optionGrants: [grant({ shares: 200_000, afterRound: true })] });
    expect(() => computeCapTable(input)).toThrow(/after Seed closed total 200,000 shares, more than the 100,000 unissued pool the round leaves/);
    // Within the pool it is fine: the pool ends at 0.
    const ok = computeCapTable(base({ optionPoolAvailable: 100_000, round, optionGrants: [grant({ shares: 100_000, afterRound: true })] }));
    expect(ok.rows.find((x) => x.kind === 'pool')!.sharesAfter).toBe(0);
  });

  it('refuses a non-boolean afterRound', () => {
    expect(() => computeCapTable(base({ optionGrants: [{ ...grant(), afterRound: 'yes' as unknown as boolean }] }))).toThrow(/afterRound must be true or false/);
  });

  it('with no priced round it is a grant today, as usual', () => {
    const plain = computeCapTable(base({ optionGrants: [grant({ shares: 200_000 })] }));
    const flagged = computeCapTable(base({ optionGrants: [grant({ shares: 200_000, afterRound: true })] }));
    expect(flagged.totalBefore).toBe(plain.totalBefore);
    expect(flagged.totalAfter).toBe(plain.totalAfter);
    expect(flagged.optionGrants[0]!.afterRound).toBe(false);
  });

  it('carries into a later round as granted options before it (in the Series A pre-money), out of the pool the Seed left', () => {
    const input = base({
      round,
      optionGrants: [grant({ shares: 200_000, afterRound: true })],
      laterRounds: [{ name: 'Series A', preMoney: 20_000_000, investment: 5_000_000 }],
    });
    const path = computeRoundPath(input);
    const a = path.results[1]!;
    expect(a.totalBefore).toBe(10_000_000); // 8M founders + 1M Seed + 200k options + 800k pool
    expect(a.pricePerShare).toBe(2); // 20M / 10M
    expect(a.newInvestorShares).toBe(2_500_000);
    expect(a.totalAfter).toBe(12_500_000);
    expect(a.founderPctAfter).toBeCloseTo(64, 6);
    expect(a.optionsOutstanding).toBe(200_000);
  });
});
