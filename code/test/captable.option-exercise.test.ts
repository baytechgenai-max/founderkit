/**
 * Option grants with a strike price and option exercises (2026-12-23).
 *
 * An option grant is `shares` options to buy common stock at `strikePrice` a share; `exercised` of them are
 * exercised. The shares are counted as fully diluted from the start (as granted options always were), so an
 * exercise moves `exercised` shares from "Options granted" to a new common row for the holder: the company receives
 * `exercised x strikePrice` cash, issued shares rise by `exercised` (the other holders' share of the issued stock
 * falls), and fully diluted ownership does not change. In the exit waterfall an unexercised option is paid its
 * spread `shares x (common price - strike)` when in the money and nothing when out of the money; the strike on the
 * in-the-money options is cash to the company (`strikeCash`). Payouts plus strikeCash equal the exit value.
 *
 * All numbers below are worked by hand (in the comments); none is copied from the engine.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, describeOcfExport, exitWaterfall, exportOcf, type CapTableInput } from '../src/index';

const close = (a: number, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits);

// Base case: Founders 8,000,000 common; Alice has a grant of 1,000,000 options at $0.10; unissued pool 1,000,000.
// Fully diluted total = 8,000,000 + 1,000,000 + 1,000,000 = 10,000,000.
const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];
const aliceGrant = { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1 };

describe('option grants and exercise in the cap table', () => {
  it('exercises part of a grant: cash to the company, new common shares, issued vs fully diluted ownership, exit spread', () => {
    // Alice exercises 400,000: cash 400,000 x 0.10 = $40,000; 400,000 new common shares.
    // Issued 8,000,000 -> 8,400,000 (the other holders' share of the issued stock 8M/8.4M = 95.2381%).
    // Fully diluted (10,000,000 before and after): Founders 80%, Alice 400,000/10M = 4%, options 600,000 = 6%, pool 10%.
    const r = computeCapTable({ holders: founders, optionPoolAvailable: 1_000_000, optionGrants: [{ ...aliceGrant, exercised: 400_000 }] });
    expect(r.totalBefore).toBe(10_000_000);
    expect(r.totalAfter).toBe(10_000_000);
    expect(r.pricePerShare).toBeNull();
    expect(r.optionsExercised).toBe(400_000);
    expect(r.optionCash).toBe(40_000);
    expect(r.optionsOutstanding).toBe(600_000);
    expect(r.issuedSharesBefore).toBe(8_000_000);
    expect(r.issuedSharesAfterExercise).toBe(8_400_000);
    expect(r.optionGrants).toHaveLength(1);
    expect(r.optionGrants[0]).toMatchObject({
      id: 'g1',
      holder: 'Alice',
      kind: 'employee',
      shares: 1_000_000,
      strikePrice: 0.1,
      exercised: 400_000,
      unexercised: 600_000,
      cashPaid: 40_000,
      holderId: 'exercise:g1',
      pctAfter: 4,
      valueAtRoundPrice: null,
      gainAtRoundPrice: null,
      inTheMoney: null,
    });
    const row = (id: string) => r.rows.find((x) => x.id === id)!;
    expect(row('f')).toMatchObject({ sharesBefore: 8_000_000, pctBefore: 80, sharesAfter: 8_000_000, pctAfter: 80 });
    expect(row('exercise:g1')).toMatchObject({ name: 'Alice', kind: 'employee', sharesBefore: 0, pctBefore: 0, sharesAfter: 400_000, pctAfter: 4 });
    expect(row('options-granted')).toMatchObject({ sharesBefore: 1_000_000, pctBefore: 10, sharesAfter: 600_000, pctAfter: 6 });
    expect(row('option-pool')).toMatchObject({ sharesBefore: 1_000_000, pctBefore: 10, sharesAfter: 1_000_000, pctAfter: 10 });
    expect(r.rows.reduce((s, x) => s + x.pctBefore, 0)).toBeCloseTo(100, 9);
    expect(r.rows.reduce((s, x) => s + x.pctAfter, 0)).toBeCloseTo(100, 9);

    const insight = r.insights.find((i) => i.startsWith('Option exercise:'))!;
    expect(insight).toContain('Option exercise: Alice exercised 400,000 options at USD 0.1000 a share: $40K to the company and 400,000 new common shares.');
    expect(insight).toContain("Issued shares go from 8,000,000 to 8,400,000 (the other holders' share of the issued stock falls from 100% to 95.2%); fully diluted ownership is unchanged, because the shares were already counted as granted options: Alice 4%, options granted 600,000 left.");

    // Exit at $10M, no preferences. Pure common = 8M Founders + 0.4M Alice; options 0.6M at $0.10.
    // Price p = 10M / 9M = 1.1111111 (strike 0.10 < p, so the options are in the money).
    // Founders 8M x p = 8,888,888.89; Alice common 0.4M x p = 444,444.44;
    // Alice options 0.6M x (p - 0.10) = 0.6M x 1.0111111 = 606,666.67; strike cash 0.6M x 0.10 = $60,000.
    // 8,888,888.89 + 444,444.44 + 606,666.67 + 60,000 = $10,000,000.
    const w = exitWaterfall(r, 10_000_000);
    close(w.commonPricePerShare, 10 / 9, 10);
    const pay = (id: string) => w.payouts.find((x) => x.id === id)!;
    close(pay('f').payout, 8_000_000 * (10 / 9), 4);
    close(pay('exercise:g1').payout, 400_000 * (10 / 9), 4);
    close(pay('g1').payout, 600_000 * (10 / 9 - 0.1), 4);
    expect(pay('g1')).toMatchObject({ name: 'Alice (options)', kind: 'options', takes: 'options', strike: 0.1, inTheMoney: true });
    expect(pay('exercise:g1').takes).toBe('common');
    expect(pay('option-pool')).toBeUndefined();
    close(w.strikeCash, 60_000, 6);
    close(w.payouts.reduce((s, x) => s + x.payout, 0) + w.strikeCash, 10_000_000, 4);
  });

  it('zero exercise: the grant stays in Options granted and the exit pays the spread', () => {
    // 1,000,000 options at $0.10, none exercised: no new row, no cash, issued shares unchanged.
    const r = computeCapTable({ holders: founders, optionPoolAvailable: 1_000_000, optionGrants: [aliceGrant] });
    expect(r.rows.find((x) => x.kind === 'employee')).toBeUndefined();
    expect(r.optionGrants[0]).toMatchObject({ exercised: 0, unexercised: 1_000_000, cashPaid: 0, holderId: null, pctAfter: 0 });
    expect(r.optionsExercised).toBe(0);
    expect(r.optionCash).toBe(0);
    expect(r.optionsOutstanding).toBe(1_000_000);
    expect(r.rows.find((x) => x.id === 'options-granted')).toMatchObject({ sharesBefore: 1_000_000, sharesAfter: 1_000_000, pctAfter: 10 });
    expect(r.insights.some((i) => i.startsWith('Option exercise:'))).toBe(false);
    // Exit at $10M: p = 10M / 9M = 1.1111111; Alice's options 1M x 1.0111111 = $1,011,111.11; strike cash $100,000.
    const w = exitWaterfall(r, 10_000_000);
    close(amt(w, 'g1'), 1_000_000 * (10 / 9 - 0.1), 4);
    close(amt(w, 'f'), 8_000_000 * (10 / 9), 4);
    close(w.strikeCash, 100_000, 6);
    close(w.payouts.reduce((s, x) => s + x.payout, 0) + w.strikeCash, 10_000_000, 4);
  });

  it('all options exercised: no options left, the holder holds common stock, no strike cash at exit', () => {
    // 1,000,000 exercised: cash $100,000; issued 8M -> 9M; the Options granted row is 1M -> 0; no option exit class.
    const r = computeCapTable({ holders: founders, optionGrants: [{ ...aliceGrant, exercised: 1_000_000 }] });
    expect(r.optionCash).toBe(100_000);
    expect(r.optionsOutstanding).toBe(0);
    expect(r.issuedSharesBefore).toBe(8_000_000);
    expect(r.issuedSharesAfterExercise).toBe(9_000_000);
    expect(r.rows.find((x) => x.id === 'exercise:g1')).toMatchObject({ sharesAfter: 1_000_000, pctAfter: 100 / 9 });
    expect(r.rows.find((x) => x.id === 'options-granted')).toMatchObject({ sharesBefore: 1_000_000, pctBefore: 100 / 9, sharesAfter: 0, pctAfter: 0 });
    expect(r.exit.some((x) => x.kind === 'options')).toBe(false);
    // Exit at $10M: 9M common shares, p = 10/9; Founders 8,888,888.89; Alice 1,111,111.11; no strike cash.
    const w = exitWaterfall(r, 10_000_000);
    close(amt(w, 'f'), 8_000_000 * (10 / 9), 4);
    close(amt(w, 'exercise:g1'), 1_000_000 * (10 / 9), 4);
    expect(w.strikeCash).toBe(0);
    close(w.payouts.reduce((s, x) => s + x.payout, 0), 10_000_000, 4);
  });

  it('strike above the exit price: out of the money, paid nothing and left out of the common split', () => {
    // 1,000,000 options at $2.00, no exercise; Founders 8M; exit $10M. 10M / 8M = $1.25 a share < $2.00:
    // the option is out of the money, so the Founders get the whole $10M and the option pays nothing.
    const r = computeCapTable({ holders: founders, optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2 }] });
    const w = exitWaterfall(r, 10_000_000);
    close(w.commonPricePerShare, 1.25, 10);
    expect(payOf(w, 'g2')).toMatchObject({ payout: 0, takes: 'options', strike: 2, inTheMoney: false });
    close(amt(w, 'f'), 10_000_000, 4);
    expect(w.strikeCash).toBe(0);
    // At $25M: 25M / 9M = 2.7778 > 2 -> in the money: Bob 1M x 0.7778 = 777,777.78, strike cash $2M, Founders 22,222,222.22.
    const hi = exitWaterfall(r, 25_000_000);
    close(hi.commonPricePerShare, 25 / 9, 10);
    close(amt(hi, 'g2'), 1_000_000 * (25 / 9 - 2), 4);
    close(amt(hi, 'f'), 8_000_000 * (25 / 9), 4);
    close(hi.strikeCash, 2_000_000, 6);
    close(hi.payouts.reduce((s, x) => s + x.payout, 0) + hi.strikeCash, 25_000_000, 4);
  });

  it('strike above the round price: an exercise at a loss, and the round numbers are unchanged', () => {
    // Founders 8M, Bob 1M options at $2.00, exercised 500,000; Seed $2M at $8M pre, no pool.
    // Shares before 9M; price = 8M / 9M = 0.8888889; new investor shares = 2M / (8/9) = 2,250,000; total 11,250,000.
    // The strike $2.00 is above the round price: the exercise paid 500,000 x $2 = $1M for shares worth
    // 500,000 x 0.8888889 = $444,444.44, a loss of $555,555.56. Issued 8M -> 8.5M.
    const input: CapTableInput = {
      holders: founders,
      optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2, exercised: 500_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000 },
    };
    const r = computeCapTable(input);
    close(r.pricePerShare!, 8 / 9, 10);
    expect(r.newInvestorShares).toBeCloseTo(2_250_000, 6);
    expect(r.totalAfter).toBeCloseTo(11_250_000, 6);
    expect(r.issuedSharesBefore).toBe(8_000_000);
    expect(r.issuedSharesAfterExercise).toBe(8_500_000);
    expect(r.optionGrants[0]).toMatchObject({ exercised: 500_000, unexercised: 500_000, cashPaid: 1_000_000, inTheMoney: false });
    close(r.optionGrants[0]!.valueAtRoundPrice!, 500_000 * (8 / 9), 4);
    close(r.optionGrants[0]!.gainAtRoundPrice!, 500_000 * (8 / 9) - 1_000_000, 4);
    expect(r.insights.join('\n')).toContain('the options are out of the money, so the exercise paid $1M for shares worth $444K at that price.');
    // The same cap table with no exercise: same price, same totals (the shares were already counted as options).
    const none = computeCapTable({ ...input, optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2 }] });
    close(none.pricePerShare!, r.pricePerShare!, 12);
    close(none.totalAfter, r.totalAfter, 9);
    expect(none.issuedSharesAfterExercise).toBe(8_000_000);
  });

  it('strike below the round price: in the money at the round price; the exercise changes no round number', () => {
    // Founders 8M; Alice 1M options at $0.10, 400,000 exercised; pool 1M; Seed $2M at $8M pre, 10% pool.
    // sPre = 8M + 1M + 1M = 10M. preFD = 10M + topUp; postFD = preFD x (1 + 2/8) = 1.25 preFD;
    // topUp = 0.10 x 1.25 preFD - 1M  ->  preFD = 10M + 0.125 preFD - 1M  ->  0.875 preFD = 9M -> preFD = 10,285,714.29.
    // topUp = 285,714.29; price = 8M / 10,285,714.29 = 7/9 = 0.7777778; new investor shares = 2M / (7/9) = 2,571,428.57;
    // total 12,857,142.86. Founders 8M/12.857M = 62.2222%; Alice 0.4M = 3.1111%; options 0.6M = 4.6667%; pool 10%; Seed 20%.
    // At $0.7778 a share the exercised shares are worth 400,000 x 7/9 = $311,111.11: a gain of $271,111.11 over $40,000.
    const input: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ ...aliceGrant, exercised: 400_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    const r = computeCapTable(input);
    close(r.pricePerShare!, 7 / 9, 10);
    close(r.poolTopUp, 285_714.2857, 3);
    close(r.newInvestorShares, 2_571_428.5714, 3);
    close(r.totalAfter, 12_857_142.8571, 3);
    expect(r.optionGrants[0]).toMatchObject({ exercised: 400_000, unexercised: 600_000, cashPaid: 40_000, inTheMoney: true });
    close(r.optionGrants[0]!.valueAtRoundPrice!, 400_000 * (7 / 9), 4);
    close(r.optionGrants[0]!.gainAtRoundPrice!, 400_000 * (7 / 9) - 40_000, 4);
    expect(r.insights.join('\n')).toContain('At the Seed price of USD 0.7778 a share they are worth $311K, a gain of $271K over the strike.');
    const pctOf = (id: string) => r.rows.find((x) => x.id === id)!.pctAfter;
    close(pctOf('f'), (8_000_000 / (90_000_000 / 7)) * 100, 6); // 62.2222%
    close(pctOf('exercise:g1'), (400_000 / (90_000_000 / 7)) * 100, 6); // 3.1111%
    close(pctOf('options-granted'), (600_000 / (90_000_000 / 7)) * 100, 6); // 4.6667%
    close(pctOf('new-investors'), 20, 6);
    // Without the exercise: the same price, the same totals, the same round; only the options row differs (1M = 7.7778%).
    const none = computeCapTable({ ...input, optionGrants: [aliceGrant] });
    close(none.pricePerShare!, r.pricePerShare!, 12);
    close(none.totalAfter, r.totalAfter, 9);
    close(none.poolTopUp, r.poolTopUp, 9);
    close(none.rows.find((x) => x.id === 'options-granted')!.pctAfter, (1_000_000 / (90_000_000 / 7)) * 100, 6);
    close(none.rows.find((x) => x.id === 'f')!.pctAfter, r.rows.find((x) => x.id === 'f')!.pctAfter, 9);

    // Exit at $20M after Seed: Seed converts (4,444,444.44 > its $2M preference); p = 20M / (81/7 M) = 140/81 = 1.7283951.
    // Founders 8M x 140/81 = 13,827,160.49; Alice common 0.4M x 140/81 = 691,358.02;
    // Alice options 0.6M x (140/81 - 0.1) = 0.6M x 1.6283951 = 977,037.04; Seed (18/7 M) x 140/81 = 4,444,444.44.
    // Strike cash 0.6M x 0.10 = $60,000; 19,940,000 + 60,000 = $20M.
    const w = exitWaterfall(r, 20_000_000);
    close(w.commonPricePerShare, 140 / 81, 10);
    close(amt(w, 'f'), 8_000_000 * (140 / 81), 3);
    close(amt(w, 'exercise:g1'), 400_000 * (140 / 81), 3);
    close(amt(w, 'g1'), 600_000 * (140 / 81 - 0.1), 3);
    close(payOf(w, 'new-investors').payout, (18 / 7) * 1_000_000 * (140 / 81), 3);
    close(w.strikeCash, 60_000, 6);
    close(w.payouts.reduce((s, x) => s + x.payout, 0) + w.strikeCash, 20_000_000, 3);
    // Without the exercise the same exit: Founders get the same; Alice's net (payout less strike paid) is the same.
    const wn = exitWaterfall(none, 20_000_000);
    close(amt(wn, 'f'), amt(w, 'f'), 3);
    close(amt(wn, 'g1'), 1_000_000 * (140 / 81 - 0.1), 3);
    close(amt(wn, 'g1'), amt(w, 'g1') + amt(w, 'exercise:g1') - 40_000, 3);
    close(wn.strikeCash, 100_000, 6);
  });

  it('option grants carry into later rounds: the exercised holder row and the unexercised strikes go through the path', () => {
    // Seed as above (price 7/9; total 90/7 M = 12,857,142.86; Seed fund 2,571,428.57 preferred, $2M; pool 1,285,714.29),
    // then Series A $5M at $30M pre, no pool top-up: carried shares are Founders 8M, Alice 0.4M, Seed fund
    // 2,571,428.57, options 0.6M and pool 1,285,714.29: sPre = 90/7 M = 12,857,142.86.
    // price = 30M / (90/7 M) = 7/3 = 2.3333333; new investor shares = 5M / (7/3) = 15/7 M = 2,142,857.14;
    // total 105/7 M = 15M. Founders 8M/15M = 53.3333%; Alice 0.4M = 2.6667%; options 0.6M = 4%; Seed fund
    // (18/7 M) = 17.1429%; A fund (15/7 M) = 14.2857%; pool 8.5714%.
    const input: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ ...aliceGrant, exercised: 400_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 5_000_000, targetPoolPct: 0 }],
    };
    const path = computeRoundPath(input);
    expect(path.results).toHaveLength(2);
    const a = path.results[1]!;
    close(a.pricePerShare!, 7 / 3, 10);
    close(a.totalAfter, 15_000_000, 3);
    const pct = (r: typeof a, id: string) => r.rows.find((x) => x.id === id)!.pctAfter;
    close(pct(a, 'f'), (8_000_000 / 15_000_000) * 100, 6);
    close(pct(a, 'exercise:g1'), (400_000 / 15_000_000) * 100, 6);
    close(pct(a, 'options-granted'), (600_000 / 15_000_000) * 100, 6);
    // The stages show Alice's common row from the Seed round on (not "Today").
    const rows = path.stages.map((s) => s.holders.find((h) => h.id === 'exercise:g1'));
    expect(rows[0]).toBeUndefined();
    close(rows[1]!.pct, (400_000 / (90_000_000 / 7)) * 100, 6);
    close(rows[2]!.pct, (400_000 / 15_000_000) * 100, 6);
    // The carried grants are the unexercised options (strike kept), not the exercised ones.
    expect(a.optionGrants).toHaveLength(1);
    expect(a.optionGrants[0]).toMatchObject({ id: 'g1', holder: 'Alice', shares: 600_000, strikePrice: 0.1, exercised: 0, unexercised: 600_000 });
    // Exit after Series A at $50M: both series convert (p = 50M / (96/7 M) = 350/96 = 3.6458333 > 7/3).
    // Founders 8M x 350/96 = 29,166,666.67; Alice common 0.4M x 350/96 = 1,458,333.33;
    // Alice options 0.6M x (350/96 - 0.1) = 2,127,500.00; Seed fund (18/7 M) x 350/96 = 9,375,000.00;
    // A fund (15/7 M) x 350/96 = 7,812,500.00; strike cash $60,000; 49,940,000 + 60,000 = $50M.
    const w = exitWaterfall(path.final, 50_000_000);
    close(w.commonPricePerShare, 350 / 96, 10);
    close(amt(w, 'f'), 8_000_000 * (350 / 96), 2);
    close(amt(w, 'exercise:g1'), 400_000 * (350 / 96), 2);
    close(amt(w, 'g1'), 600_000 * (350 / 96 - 0.1), 2);
    close(amt(w, 'round-1'), (18 / 7) * 1_000_000 * (350 / 96), 2);
    close(amt(w, 'new-investors'), (15 / 7) * 1_000_000 * (350 / 96), 2);
    close(w.strikeCash, 60_000, 6);
    close(w.payouts.reduce((s, x) => s + x.payout, 0) + w.strikeCash, 50_000_000, 2);
    // Without the exercise: the same Series A price, total and ownership (Founders 53.3333%), with 1M options (6.6667%).
    const none = computeRoundPath({ ...input, optionGrants: [aliceGrant] });
    close(none.results[1]!.pricePerShare!, a.pricePerShare!, 12);
    close(none.results[1]!.totalAfter, a.totalAfter, 9);
    close(pct(none.results[1]!, 'f'), pct(a, 'f'), 9);
    close(pct(none.results[1]!, 'options-granted'), (1_000_000 / 15_000_000) * 100, 6);
  });

  it('an option grant next to preferred stock: the preference is paid first, then the option spread', () => {
    // Founders 8M; Seed fund 2M preferred shares bought for $2M (1x); Alice 1M options at $0.10, none exercised.
    // Exit $10M: Seed converts? 10M / 11M = 0.9091 -> 2M x 0.9091 = 1,818,181.82 < its $2M preference, so it takes
    // the preference. Left $8M for 8M Founders + 1M options: p = 8M / 9M = 0.8888889 > 0.10, so the options are in
    // the money: Founders 8M x 8/9 = 7,111,111.11; Alice 1M x (8/9 - 0.1) = 788,888.89; strike cash $100,000.
    const holders = [...founders, { id: 'seed', name: 'Seed fund', kind: 'investor' as const, shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } }];
    const r = computeCapTable({ holders, optionGrants: [aliceGrant] });
    const w = exitWaterfall(r, 10_000_000);
    close(payOf(w, 'seed').payout, 2_000_000, 4);
    expect(payOf(w, 'seed').takes).toBe('preference');
    close(payOf(w, 'f').payout, 8_000_000 * (8 / 9), 4);
    close(payOf(w, 'g1').payout, 1_000_000 * (8 / 9 - 0.1), 4);
    close(w.strikeCash, 100_000, 6);
    close(w.payouts.reduce((s, x) => s + x.payout, 0) + w.strikeCash, 10_000_000, 4);
    // Exit $22M: Seed converts (2M x 2 = 4M > 2M); p = 22M / 11M = 2. Founders 16M; Alice 1M x 1.9 = 1.9M; Seed 4M.
    const hi = exitWaterfall(r, 22_000_000);
    close(hi.commonPricePerShare, 2, 10);
    close(payOf(hi, 'seed').payout, 4_000_000, 4);
    close(payOf(hi, 'f').payout, 16_000_000, 4);
    close(payOf(hi, 'g1').payout, 1_900_000, 4);
    close(hi.strikeCash, 100_000, 6);
    close(hi.payouts.reduce((s, x) => s + x.payout, 0) + hi.strikeCash, 22_000_000, 4);
    // A dissolution splits the same way for common and options.
    const d = exitWaterfall(r, 10_000_000, { dissolution: true });
    close(payOf(d, 'g1').payout, 1_000_000 * (8 / 9 - 0.1), 4);
    close(d.strikeCash, 100_000, 6);
  });

  it('grants replace optionsGranted (with a warning when they differ); a strike-0 grant is paid as common', () => {
    // optionsGranted 2,000,000 ignored when a grant of 1,000,000 is listed; the total granted is 1,000,000.
    const r = computeCapTable({ holders: founders, optionsGranted: 2_000_000, optionGrants: [aliceGrant] });
    expect(r.rows.find((x) => x.id === 'options-granted')).toMatchObject({ sharesBefore: 1_000_000, sharesAfter: 1_000_000 });
    expect(r.totalBefore).toBe(9_000_000);
    expect(r.warnings.join('\n')).toContain('Option grants total 1,000,000 shares; optionsGranted (2,000,000) is ignored while grants are listed.');
    // Equal: no warning.
    const same = computeCapTable({ holders: founders, optionsGranted: 1_000_000, optionGrants: [aliceGrant] });
    expect(same.warnings.some((x) => x.includes('is ignored while grants are listed'))).toBe(false);
    // Strike 0: paid as common, no strike cash, takes 'common' (the same as optionsGranted was).
    const free = computeCapTable({ holders: founders, optionGrants: [{ id: 'g0', holder: 'Bob', shares: 1_000_000, strikePrice: 0 }] });
    const w = exitWaterfall(free, 10_000_000);
    expect(payOf(w, 'g0')).toMatchObject({ takes: 'common' });
    close(payOf(w, 'g0').payout, 1_000_000 * (10 / 9), 4);
    expect(payOf(w, 'g0').strike).toBeUndefined();
    expect(w.strikeCash).toBe(0);
    close(w.payouts.reduce((s, x) => s + x.payout, 0), 10_000_000, 4);
  });

  it('refuses what it cannot read; a 0-share row is ignored; a same-named holder stays a separate row', () => {
    const bad = (optionGrants: unknown[]) => {
      try {
        computeCapTable({ holders: founders, optionGrants: optionGrants as never });
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
      throw new Error('expected a refusal');
    };
    expect(bad([{ holder: 'Alice', shares: 100, strikePrice: 0.1, exercised: 101 }])).toBe('Option grant 1 (Alice): cannot exercise 101 options; the grant is for 100 shares.');
    expect(bad([{ holder: 'Alice', shares: 100, strikePrice: -1 }])).toBe('Option grant 1 (Alice): strikePrice must be 0 or more.');
    expect(bad([{ holder: 'Alice', shares: 100, strikePrice: 0.1, exercised: -1 }])).toBe('Option grant 1 (Alice): exercised must be 0 or more.');
    expect(bad([{ holder: 'Alice', shares: 100, strikePrice: 0.1, kind: 'bank' }])).toBe('Option grant 1 (Alice): kind must be founder, investor, employee, advisor or other.');
    // A row with 0 shares is one being filled in: not a grant, no refusal.
    const r = computeCapTable({ holders: founders, optionGrants: [{ holder: 'Alice', shares: 0, strikePrice: 0.1, exercised: 5 }] });
    expect(r.optionGrants).toEqual([]);
    expect(r.rows.find((x) => x.id === 'options-granted')).toBeUndefined();
    expect(r.exit.some((x) => x.kind === 'options')).toBe(false);
    // A grant holder with the same name as a shareholder: its exercised shares are a separate common row, warned.
    const holders = [...founders, { id: 'al', name: 'Alice', kind: 'advisor' as const, shares: 100_000 }];
    const same = computeCapTable({ holders, optionGrants: [{ ...aliceGrant, exercised: 400_000 }] });
    expect(same.rows.filter((x) => x.name === 'Alice')).toHaveLength(2);
    expect(same.rows.find((x) => x.id === 'exercise:g1')).toMatchObject({ sharesAfter: 400_000 });
    expect(same.rows.find((x) => x.id === 'al')).toMatchObject({ sharesAfter: 100_000 });
    expect(same.warnings.join('\n')).toContain('the exercised shares are a separate common row from the holder already on the table with that name; the two are not merged.');
  });

  it('a grant holder marked founder counts in the founder stake after the exercise; the default kind is employee', () => {
    // Founders 8M + Alice's 1M options (kind founder), fully diluted total 9M: before 8/9 = 88.8889%; after the
    // exercise Alice is a founder row, so founders hold 8M + 1M = 9M of 9M = 100%.
    const r = computeCapTable({ holders: founders, optionGrants: [{ ...aliceGrant, exercised: 1_000_000, kind: 'founder' }] });
    close(r.founderPctBefore, (8 / 9) * 100, 6);
    close(r.founderPctAfter, 100, 6);
    const e = computeCapTable({ holders: founders, optionGrants: [{ ...aliceGrant, exercised: 100_000 }] });
    expect(e.rows.find((x) => x.id === 'exercise:g1')!.kind).toBe('employee');
    close(e.founderPctBefore, (8 / 9) * 100, 6);
    close(e.founderPctAfter, (8 / 9) * 100, 6);
  });
});

/** Seeded pseudo-random numbers (mulberry32): the same cases on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('option grants and exercise: seeded sweep', () => {
  it('at every exit: payouts plus strike cash equal the exit, options pay their spread or nothing, and an exercise changes no one\'s net payout', () => {
    const rand = rng(20261223);
    let inTheMoney = 0;
    let outOfMoney = 0;
    let sameSet = 0;
    for (let n = 0; n < 60; n++) {
      const round = rand() < 0.5 ? null : { name: 'Seed', investor: 'Seed fund', preMoney: 4_000_000 + Math.round(rand() * 20_000_000), investment: 500_000 + Math.round(rand() * 4_000_000), targetPoolPct: rand() < 0.5 ? 0 : Math.round(rand() * 15) };
      const pool = Math.round(rand() * 1_000_000);
      const holders = [
        { id: 'f', name: 'Founders', kind: 'founder' as const, shares: 4_000_000 + Math.round(rand() * 6_000_000) },
        ...(rand() < 0.4 ? [{ id: 'seed', name: 'Seed fund', kind: 'investor' as const, shares: 1_000_000 + Math.round(rand() * 2_000_000), preferred: { invested: 1_000_000 + Math.round(rand() * 2_000_000), series: 'Seed' } }] : []),
      ];
      const grants = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, i) => ({
        id: `g${i + 1}`,
        holder: `Holder ${i + 1}`,
        shares: 100_000 + Math.round(rand() * 1_000_000),
        strikePrice: Math.round(rand() * 300) / 100,
      }));
      const base: CapTableInput = { holders, optionPoolAvailable: pool, optionGrants: grants, round };
      const r0 = computeCapTable(base);
      // Exercise a random part of the first grant.
      const ex = Math.round(grants[0]!.shares * rand());
      const r1 = computeCapTable({ ...base, optionGrants: grants.map((g, i) => (i === 0 ? { ...g, exercised: ex } : g)) });
      for (const x of [1_000_000, 5_000_000, 20_000_000, 60_000_000, 150_000_000]) {
        const w0 = exitWaterfall(r0, x);
        const w1 = exitWaterfall(r1, x);
        close(w0.payouts.reduce((s, p) => s + p.payout, 0) + w0.strikeCash, x, 3);
        close(w1.payouts.reduce((s, p) => s + p.payout, 0) + w1.strikeCash, x, 3);
        // Every option pays its spread or nothing, at the one common price; strike cash is the strike on the
        // in-the-money options.
        for (const [w, exercised] of [[w0, 0], [w1, ex]] as const) {
          let expectedCash = 0;
          for (const p of w.payouts) {
            if (p.takes !== 'options') continue;
            const grant = grants.find((g) => g.id === p.id)!;
            const shares = grant.shares - (p.id === 'g1' ? exercised : 0);
            if (p.inTheMoney) {
              inTheMoney++;
              close(p.payout, shares * (w.commonPricePerShare - p.strike!), 4);
              expect(w.commonPricePerShare).toBeGreaterThan(p.strike!);
              expectedCash += shares * p.strike!;
            } else {
              outOfMoney++;
              expect(p.payout).toBe(0);
            }
          }
          close(w.strikeCash, expectedCash, 4);
        }
        // An exercise changes no one's net payout when the option is in the money (Founders and Seed the same;
        // Holder 1's common + options less the cash paid equals its single option row without the exercise; the
        // company's strike cash falls by exactly the cash already paid). Out of the money, exercising is a loss:
        // the exercised common shares get the price below the strike and the unexercised options get nothing.
        // The same options are in the money with and without the exercise: then the exercise changes no one's net
        // payout (Founders and Seed the same; Holder 1's common + options less the cash paid equals its single
        // option row without the exercise; the company's strike cash falls by exactly the cash already paid).
        // Otherwise (an exercise or a strike flipping another option in or out of the money) only the accounting
        // above is asserted. Out of the money, exercising is a loss: the exercised common shares get the price
        // below the strike and the unexercised options get nothing.
        const inMoney = (w: typeof w0) => w.payouts.filter((p) => p.takes === 'options' && p.inTheMoney).map((p) => p.id).sort().join(',');
        const itm0 = w0.payouts.some((p) => p.id === 'g1' && p.inTheMoney);
        const itm1 = w1.payouts.some((p) => p.id === 'g1' && p.inTheMoney);
        const h1 = (w: typeof w0) => w.payouts.filter((p) => p.id === 'g1' || p.id === 'exercise:g1').reduce((s, p) => s + p.payout, 0);
        if (!itm0 && !itm1) {
          close(h1(w1), ex * w1.commonPricePerShare, 3);
          close(h1(w0), 0, 6);
          // Exercising out-of-the-money options issues new common shares (the exercised shares get the common
          // price, below the strike; the unexercised options get nothing) and dilutes the other holders.
          close(h1(w1) - r1.optionCash, ex * (w1.commonPricePerShare - grants[0]!.strikePrice), 3);
          expect(amt(w1, 'f')).toBeLessThanOrEqual(amt(w0, 'f') + 1e-6);
        } else if (itm0 && itm1 && inMoney(w0) === inMoney(w1)) {
          close(amt(w1, 'f'), amt(w0, 'f'), 3);
          close(h1(w1) - r1.optionCash, h1(w0), 3);
          close(w1.strikeCash + r1.optionCash, w0.strikeCash, 4);
          sameSet++;
        }
      }
    }
    expect(inTheMoney).toBeGreaterThan(50);
    expect(outOfMoney).toBeGreaterThan(50);
    expect(sameSet).toBeGreaterThan(50);
  });
});

describe('option grants in the OCF export', () => {
  it('writes one OPTION grant per grant at its strike and the exercised shares as an exercise of the grant into common stock from the plan, with notes', () => {
    const e = exportOcf(
      {
        company: { name: 'Co', currency: 'USD' },
        capTable: { holders: founders, optionPoolAvailable: 1_000_000, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }] },
      },
      { asOf: '2026-12-23', generatedAt: '2026-12-23T01:00:00Z' },
    );
    const items = (name: string) => (e.files.find((f) => f.name === name)!.json as { items: Array<Record<string, any>> }).items;
    const tx = items('Transactions.ocf.json');
    // The whole grant (1,000,000 options) as one OPTION grant at the $0.10 strike; the 400,000 exercised shares as
    // common stock issued from the plan at the same price, named as the result of an exercise of the grant.
    const opt = tx.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!;
    expect(opt).toMatchObject({ id: 'tx-opt-1', security_id: 'opt-1', compensation_type: 'OPTION', quantity: '1000000', stock_class_id: 'common', exercise_price: { amount: '0.1', currency: 'USD' } });
    const exercised = tx.find((t) => t.object_type === 'TX_STOCK_ISSUANCE' && t.share_price?.amount === '0.1')!;
    // Issued from the stock plan, so the plan's reserve less what names it is the unissued pool (the round trip).
    expect(exercised).toMatchObject({ security_id: 'cs-2', stock_class_id: 'common', quantity: '400000', stock_plan_id: 'plan' });
    expect(exercised.stakeholder_id).toBe(opt.stakeholder_id);
    expect(tx.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE')).toMatchObject({
      id: 'tx-ex-1',
      date: '2026-12-23',
      security_id: 'opt-1',
      quantity: '400000',
      resulting_security_ids: ['cs-2'],
    });
    expect(items('Stakeholders.ocf.json').some((s) => s.name.legal_name === 'Alice')).toBe(true);
    // The stock plan reserves granted + pool = 2,000,000; common is authorized for issued + granted + pool = 10,000,000.
    const plan = items('StockPlans.ocf.json')[0]!;
    expect(plan.initial_shares_reserved).toBe('2000000');
    expect(items('StockClasses.ocf.json').find((c) => c.id === 'common')!.initial_shares_authorized).toBe('10000000');
    expect(e.counts.optionGrants).toBe(1);
    expect(e.counts.stockIssuances).toBe(2);
    expect(e.counts.transactions).toBe(4);
    // The notes say what was assumed and what OCF cannot hold.
    expect(e.assumed.join('\n')).toMatch(/Option grants: one OPTION grant per grant entered, for the whole grant at its strike/);
    expect(e.assumed.join('\n')).toMatch(/the 400,000 exercised shares are written as an exercise of their grants resulting in common stock issued from the plan at the strike price, dated 2026-12-23/);
    expect(e.notCarried.join('\n')).toMatch(/The option exercise dates \(400,000 exercised shares\): FounderKit does not record them/);
    expect(describeOcfExport(e)).toContain('one option grant');
    expect(describeOcfExport(e)).toContain('2 stock issuances');
  });
});

function payOf(w: ReturnType<typeof exitWaterfall>, id: string) {
  return w.payouts.find((p) => p.id === id)!;
}
const amt = (w: ReturnType<typeof exitWaterfall>, id: string): number => payOf(w, id).payout;
