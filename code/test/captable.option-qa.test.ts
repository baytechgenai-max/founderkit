/**
 * Option grants and exercise: independent QA regressions (2026-12-23, round 26).
 *
 * Every number below is worked by hand in the comments. A divergence found in round 25's option work and fixed
 * here, with a test that fails on the code before the fix:
 *
 * `exitPayoutFn` (the term-sheet comparison's payout curve) paid a grant its spread whenever the common price was
 * above its strike, even when the waterfall's rule left the grant out of the split (a grant too large to exercise:
 * including it would push the price below its strike). It now uses the same in-the-money set as `exitWaterfall`.
 * And the same-name-holder warning fired on the second grant of one holder ("a separate common row from the holder
 * already on the table with that name"); it now compares with the shareholders only.
 *
 * Plus regressions for the edges round 25 left untested: the unallocated guard (only out-of-the-money options can
 * claim nothing; the guard had no test), a strike exactly at the common price, an exercise next to a SAFE,
 * pay-to-play and a secondary sale, option grants with anti-dilution, and grant / exercise row ids that collide
 * with holders and across rounds. OCF export regressions are in `ocf-option-qa.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { compareOffers, computeCapTable, computeRoundPath, exitPayoutFn, exitWaterfall, type CapTableInput } from '../src/index';

const close = (a: number, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits);
const payOf = (w: ReturnType<typeof exitWaterfall>, id: string) => w.payouts.find((p) => p.id === id)!;
const payoutsTotal = (w: ReturnType<typeof exitWaterfall>) => w.payouts.reduce((s, p) => s + p.payout, 0) + w.strikeCash;

const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];

describe('option QA: exitPayoutFn (term-sheet curves) agrees with the exit waterfall', () => {
  it('a grant too large to exercise pays nothing in both, even where the price without it is above its strike', () => {
    // Founders 8M, Alice 5M options at $1.00.
    // At $10M: p without Alice = 10M / 8M = 1.25. Including Alice: 10M / 13M = 0.769 < $1.00, so she would not
    // gain by exercising: out of the money by the rule. Founders get all $10M; Alice 0; no strike cash.
    // (Before the fix exitPayoutFn paid her 5M x (1.25 - 1.00) = $1.25M, so the payouts summed to $11.25M.)
    const r = computeCapTable({ holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 5_000_000, strikePrice: 1 }] });
    const w = exitWaterfall(r, 10_000_000);
    close(w.commonPricePerShare, 1.25, 10);
    close(payOf(w, 'f').payout, 10_000_000, 4);
    expect(payOf(w, 'g1')).toMatchObject({ payout: 0, inTheMoney: false, takes: 'options' });
    expect(w.strikeCash).toBe(0);
    expect(exitPayoutFn(r)(10_000_000).map((x) => Math.round(x * 100) / 100)).toEqual([10_000_000, 0]);

    // At $20M: including Alice: 20M / 13M = 1.5385 > $1.00, so she is in the money. p = 20/13.
    // Founders 8M x 20/13 = 12,307,692.31; Alice 5M x (20/13 - 1) = 5M x 7/13 = 2,692,307.69; strike cash 5M x $1 = $5M.
    // 12,307,692.31 + 2,692,307.69 + 5,000,000 = $20M.
    const hi = exitWaterfall(r, 20_000_000);
    close(hi.commonPricePerShare, 20 / 13, 10);
    close(payOf(hi, 'f').payout, (8_000_000 * 20) / 13, 4);
    close(payOf(hi, 'g1').payout, (5_000_000 * 7) / 13, 4);
    expect(payOf(hi, 'g1')).toMatchObject({ inTheMoney: true, takes: 'options', strike: 1 });
    close(hi.strikeCash, 5_000_000, 6);
    close(payoutsTotal(hi), 20_000_000, 4);

    // The curve equals the waterfall's payouts at every exit: below the rule's threshold, at it, and above.
    for (const x of [0, 2_000_000, 5_000_000, 10_000_000, 12_999_999, 13_000_000, 15_000_000, 20_000_000, 50_000_000]) {
      const ww = exitWaterfall(r, x);
      const curve = exitPayoutFn(r)(x);
      expect(curve).toHaveLength(ww.payouts.length);
      for (let i = 0; i < curve.length; i++) close(curve[i]!, ww.payouts[i]!.payout, 3);
      close(curve.reduce((s, v) => s + v, 0) + ww.strikeCash, x, 3);
    }
  });

  it('a strike exactly at the common price is not in the money: paid nothing, and the curve agrees', () => {
    // Founders 8M, Alice 1M options at $1.00; exit $9M. p without Alice = 9M / 8M = 1.125; including her:
    // 9M / 9M = $1.00, not above her $1.00 strike, so she gains nothing by exercising: paid 0, Founders take $9M.
    const r = computeCapTable({ holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 1 }] });
    const w = exitWaterfall(r, 9_000_000);
    close(w.commonPricePerShare, 1.125, 10);
    expect(payOf(w, 'g1')).toMatchObject({ payout: 0, inTheMoney: false, takes: 'options' });
    close(payOf(w, 'f').payout, 9_000_000, 4);
    expect(w.strikeCash).toBe(0);
    expect(exitPayoutFn(r)(9_000_000).map((x) => Math.round(x * 100) / 100)).toEqual([9_000_000, 0]);
    // Just below it ($9.1M): including her, 9.1M / 9M = 1.0111 > 1.00, so she is in the money: 1M x 0.0111 = $11,111.11.
    const w2 = exitWaterfall(r, 9_100_000);
    close(w2.commonPricePerShare, 9.1 / 9, 10);
    close(payOf(w2, 'g1').payout, 1_000_000 * (9.1 / 9 - 1), 4);
    expect(payOf(w2, 'g1').inTheMoney).toBe(true);
    close(w2.strikeCash, 1_000_000, 6);
    close(exitPayoutFn(r)(9_100_000)[1]!, 1_000_000 * (9.1 / 9 - 1), 3);
  });

  it('the term-sheet comparison uses the same option rule (Founders payouts equal the waterfall)', () => {
    // Founders 8M, Alice 5M options at $1.00. Offer: $8M pre / $2M: pre-round 13M shares, price 8/13, new shares
    // 2M / (8/13) = 3.25M, total 16.25M.
    // At $10M: including the option 10/16.25 = 0.615 < 1 -> out of the money; p = 10M / (8M + 3.25M) = 0.8889;
    // Founders 8M x 0.8889 = 7,111,111.11; the option pays 0.
    // At $20M: 20/16.25 = 1.2308 > 1 -> in the money; p = 1.2308; Founders 8M x 1.2308 = 9,846,153.85;
    // Alice 5M x (20/16.25 - 1) = 5M x 0.23077 = 1,153,846.15; new investors 3.25M x 1.23077 = 4,000,000;
    // strike cash 5M; 9,846,153.85 + 1,153,846.15 + 4,000,000 + 5,000,000 = $20M.
    const cap: CapTableInput = { holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 5_000_000, strikePrice: 1 }], round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 } };
    const offers = [{ name: 'Offer', preMoney: 8_000_000, investment: 2_000_000 }];
    const cmp = compareOffers(cap, offers, { exits: [10_000_000, 20_000_000] });
    expect(cmp.errors).toEqual([]);
    close(cmp.exits[0]!.focus[0]!, 7_111_111.11, 2);
    close(cmp.exits[1]!.focus[0]!, 9_846_153.85, 2);
    for (const x of [10_000_000, 20_000_000]) {
      const w = exitWaterfall(computeCapTable(cap), x);
      close(cmp.exits[x === 10_000_000 ? 0 : 1]!.focus[0]!, payOf(w, 'f').payout, 4);
      close(cmp.exits[x === 10_000_000 ? 0 : 1]!.newInvestors[0]!, payOf(w, 'new-investors').payout, 4);
    }
  });
});

describe('option QA: the unallocated guard', () => {
  it('leaves the exit unallocated when only out-of-the-money options could claim it (no common stock)', () => {
    // Only equity: Pref 6,000,000 preferred shares bought for $2,500,000 (1x non-participating, price 0.4167);
    // Alice 2,000,000 options at $0.30. Exit $3M.
    // If Pref converted: 3M / (6M + 2M) = 0.375 > 0.30 -> Alice in the money; Pref 6M x 0.375 = $2.25M < its $2.5M
    // preference, so Pref prefers the preference. Then left = 3M - 2.5M = $0.5M for Alice alone: 0.5M / 2M = $0.25
    // < $0.30 -> out of the money, paid nothing. No common holder exists, so $0.5M is unallocated:
    // p 0, payouts 2.5M + 0, strike cash 0, unallocated 0.5M, and 2.5M + 0 + 0.5M = $3M.
    const pref = [{ id: 'p', name: 'Pref', kind: 'investor' as const, shares: 6_000_000, preferred: { invested: 2_500_000, series: 'Seed' } }];
    const r = computeCapTable({ holders: pref, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 2_000_000, strikePrice: 0.3 }] });
    const w = exitWaterfall(r, 3_000_000);
    expect(w.commonPricePerShare).toBe(0);
    close(w.unallocated, 500_000, 6);
    expect(payOf(w, 'p')).toMatchObject({ payout: 2_500_000, takes: 'preference' });
    expect(payOf(w, 'g1')).toMatchObject({ payout: 0, inTheMoney: false, takes: 'options' });
    expect(w.strikeCash).toBe(0);
    close(payoutsTotal(w) + w.unallocated, 3_000_000, 6);
    expect(exitPayoutFn(r)(3_000_000).map((x) => Math.round(x * 100) / 100)).toEqual([2_500_000, 0]);
    // Without the options the same company converts and takes the whole $3M: 3M / 6M = 0.50 > 0.4167.
    const plain = computeCapTable({ holders: pref });
    const wp = exitWaterfall(plain, 3_000_000);
    expect(wp.unallocated).toBe(0);
    expect(payOf(wp, 'p')).toMatchObject({ payout: 3_000_000, takes: 'converted' });
    // With the strike low enough that the leftover pays it ($0.10): Pref still takes its preference and Alice is
    // paid her spread: p = 0.5M / 2M = 0.25; 2M x (0.25 - 0.10) = $300,000; strike cash $200,000; nothing unallocated.
    const low = computeCapTable({ holders: pref, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 2_000_000, strikePrice: 0.1 }] });
    const wl = exitWaterfall(low, 3_000_000);
    close(wl.commonPricePerShare, 0.25, 10);
    close(payOf(wl, 'g1').payout, 300_000, 4);
    close(wl.strikeCash, 200_000, 6);
    expect(wl.unallocated).toBe(0);
    close(payoutsTotal(wl), 3_000_000, 4);
  });
});

describe('option QA: exercise next to a SAFE, pay-to-play, a secondary sale and anti-dilution', () => {
  it('with a post-money SAFE before a round: the liquidity cap counts the options; the SAFE takes its preference or converts', () => {
    // Founders 8M; post-money SAFE $1M at a $10M cap; Alice 1M options at $0.10, 400,000 exercised; no pool.
    // Fully diluted 9M before and after the exercise (8M issued + 1M granted; issued 8M -> 8.4M after the exercise).
    // Liquidity Capitalization = common 8M + exercised 0.4M + granted 0.6M + the SAFE's own shares:
    // LiqCap = 9M + LiqCap x 1M/10M -> LiqCap = 10M -> SAFE shares 1M.
    // Exit $5M: the SAFE converts to 1M shares at p = 5M / 10M = 0.50 -> $500K < its $1M preference, so it takes
    // the preference. Left 5M - 1M = $4M for 8M Founders + 0.4M Alice common + 0.6M options = 9M shares:
    // p = 4/9 = 0.4444 > 0.10 -> Alice's options are in the money.
    // Founders 8M x 4/9 = 3,555,555.56; Alice common 0.4M x 4/9 = 177,777.78;
    // Alice options 0.6M x (4/9 - 0.1) = 0.6M x 0.344444 = 206,666.67; strike cash 0.6M x 0.10 = $60,000;
    // SAFE $1,000,000. 3,555,555.56 + 177,777.78 + 206,666.67 + 60,000 + 1,000,000 = $5M.
    const safe = { id: 's1', investor: 'Safe fund', amount: 1_000_000, kind: 'post-money' as const, cap: 10_000_000 };
    const r = computeCapTable({ holders: founders, safes: [safe], optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }] });
    expect(r.totalBefore).toBe(9_000_000);
    expect(r.totalAfter).toBeCloseTo(10_000_000, 6); // 8M + 1M granted + the SAFE's 1M shares at the cap
    expect(r.issuedSharesBefore).toBe(8_000_000);
    expect(r.issuedSharesAfterExercise).toBe(8_400_000);
    const w = exitWaterfall(r, 5_000_000);
    close(w.commonPricePerShare, 4 / 9, 10);
    expect(payOf(w, 's1')).toMatchObject({ payout: 1_000_000, takes: 'preference' });
    close(payOf(w, 'f').payout, 8_000_000 * (4 / 9), 4);
    close(payOf(w, 'exercise:g1').payout, 400_000 * (4 / 9), 4);
    close(payOf(w, 'g1').payout, 600_000 * (4 / 9 - 0.1), 4);
    close(w.strikeCash, 60_000, 6);
    close(payoutsTotal(w), 5_000_000, 4);

    // Exit $20M: the SAFE converts to its 1M shares at p = 20M / 10M = $2.00 > its $1.00 price.
    // Founders 16M; Alice common 0.8M; Alice options 0.6M x (2 - 0.1) = 1.14M; SAFE 2M; strike cash 60,000.
    // 16M + 0.8M + 1.14M + 2M + 60,000 = $20M.
    const hi = exitWaterfall(r, 20_000_000);
    close(hi.commonPricePerShare, 2, 10);
    expect(payOf(hi, 's1')).toMatchObject({ payout: 2_000_000, takes: 'converted' });
    close(payOf(hi, 'f').payout, 16_000_000, 4);
    close(payOf(hi, 'exercise:g1').payout, 800_000, 4);
    close(payOf(hi, 'g1').payout, 1_140_000, 4);
    close(hi.strikeCash, 60_000, 6);
    close(payoutsTotal(hi), 20_000_000, 4);
  });

  it('with pay-to-play in the round: the exercise changes no round number; the converted holder shares the common', () => {
    // Founders 6M; Seed fund 3M preferred bought for $3M (price 1.00); Alice 1M options at $0.10, 400,000
    // exercised. Series A: $4M pre / $2M, pay-to-play with no participant: Seed converts to common.
    // Pre-round fully diluted = 6M + 3M + 1M options = 10M -> price 4M/10M = 0.40; new shares 2M/0.40 = 5M;
    // total 15M. Ownership: Founders 40%, Seed 20%, Alice 0.4M = 2.6667%, options 0.6M = 4%, new 33.3333%.
    // Exit $4M: Series A takes its $2M preference; left $2M for 6M + 3M + 0.4M common and 0.6M options = 10M:
    // p = 0.20 > 0.10 -> in the money. Founders 6M x 0.2 = 1.2M; Seed 3M x 0.2 = 600K; Alice common 0.4M x 0.2 = 80K;
    // Alice options 0.6M x (0.2 - 0.1) = 60K; strike cash 0.6M x 0.1 = 60K. 1.2M + 0.6M + 80K + 60K + 2M + 60K = $4M.
    const holders = [
      { id: 'f', name: 'Founders', kind: 'founder' as const, shares: 6_000_000 },
      { id: 'seed', name: 'Seed fund', kind: 'investor' as const, shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
    ];
    const round = { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: {} };
    const r = computeCapTable({ holders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }], round });
    const plain = computeCapTable({ holders, optionsGranted: 1_000_000, round });
    close(r.pricePerShare!, 0.4, 10);
    close(plain.pricePerShare!, r.pricePerShare!, 12);
    close(r.totalAfter, 15_000_000, 6);
    close(plain.totalAfter, r.totalAfter, 9);
    expect(r.payToPlay.map((o) => [o.id, o.action])).toEqual([['seed', 'converted']]);
    expect(r.issuedSharesBefore).toBe(9_000_000);
    expect(r.issuedSharesAfterExercise).toBe(9_400_000);
    const pct = (res: typeof r, id: string) => res.rows.find((x) => x.id === id)!.pctAfter;
    close(pct(r, 'f'), 40, 6);
    close(pct(r, 'seed'), 20, 6);
    close(pct(r, 'exercise:g1'), (400_000 / 15_000_000) * 100, 6);
    close(pct(r, 'options-granted'), 4, 6);
    close(pct(r, 'new-investors'), 100 / 3, 6);
    const w = exitWaterfall(r, 4_000_000);
    close(w.commonPricePerShare, 0.2, 10);
    close(payOf(w, 'f').payout, 1_200_000, 4);
    close(payOf(w, 'seed').payout, 600_000, 4);
    close(payOf(w, 'exercise:g1').payout, 80_000, 4);
    close(payOf(w, 'g1').payout, 60_000, 4);
    close(payOf(w, 'new-investors').payout, 2_000_000, 4);
    close(w.strikeCash, 60_000, 6);
    close(payoutsTotal(w), 4_000_000, 4);
  });

  it('with a secondary sale: issued shares are the sellers\' and buyers\' together; the exercised row is separate', () => {
    // Founders 8M, Early 1M; Early sells 500,000 common to Buyer at $1.00; Alice 1M options at $0.10, 400,000
    // exercised. Issued before the exercise 9M (Early's 1M is still issued: 0.5M Early + 0.5M Buyer) -> 9.4M.
    // Fully diluted 10M: Founders 80%, Early 5%, Buyer 5%, Alice common 4%, options 6%.
    // Exit $12M: p = 12M / 10M = 1.20 > 0.10 -> in the money. Founders 9.6M; Early 600K; Buyer 600K;
    // Alice common 480K; Alice options 0.6M x (1.2 - 0.1) = 660K; strike cash 60K; 12M.
    const holders = [...founders, { id: 'e', name: 'Early', kind: 'founder' as const, shares: 1_000_000 }];
    const r = computeCapTable({
      holders,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
      secondaries: [{ id: 'sec1', seller: 'e', shares: 500_000, pricePerShare: 1, buyer: { name: 'Buyer', kind: 'investor' } }],
    });
    expect(r.issuedSharesBefore).toBe(9_000_000);
    expect(r.issuedSharesAfterExercise).toBe(9_400_000);
    expect(r.totalAfter).toBe(10_000_000);
    const row = (id: string) => r.rows.find((x) => x.id === id)!;
    expect(row('exercise:g1')).toMatchObject({ name: 'Alice', sharesBefore: 0, sharesAfter: 400_000 });
    expect(row('options-granted')).toMatchObject({ sharesBefore: 1_000_000, sharesAfter: 600_000 });
    close(row('e').sharesAfter, 500_000, 6);
    close(row('sec1').sharesAfter, 500_000, 6);
    close(row('exercise:g1').pctAfter, 4, 6);
    const w = exitWaterfall(r, 12_000_000);
    close(w.commonPricePerShare, 1.2, 10);
    close(payOf(w, 'f').payout, 9_600_000, 4);
    close(payOf(w, 'e').payout, 600_000, 4);
    close(payOf(w, 'sec1').payout, 600_000, 4);
    close(payOf(w, 'exercise:g1').payout, 480_000, 4);
    close(payOf(w, 'g1').payout, 660_000, 4);
    close(w.strikeCash, 60_000, 6);
    close(payoutsTotal(w), 12_000_000, 4);
  });

  it('with a note\'s broad-based anti-dilution in a later round: the grants give the same round numbers as the plain total', () => {
    // Founders 4M, options 500,000 (Alice 500,000 at $0.10, 200,000 exercised), pool 500,000; note $300,000 at
    // 10% from 2025-01-01, $5M cap, broad-based anti-dilution; Seed $8M pre / $2M (close 2026-01-01), Series A
    // $3M pre / $1.5M. Round 1: note amount 330,000, cap price 5M / 5M = 1.00 -> 330,000 shares; preFD 5.33M,
    // Seed 2M x 5.33/8 = 1,332,500 shares, total 6,662,500. Round 2 is the same as with optionsGranted 500,000:
    // A (broad-based) = the pre-round fully diluted 6,662,500 (which counts the 500,000 options once, whether
    // exercised or not).
    const note = { id: 'n', investor: 'Angel', principal: 300_000, interestRatePct: 10, issueDate: '2025-01-01', cap: 5_000_000, antiDilution: 'broad-based' as const };
    const base: CapTableInput = {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 4_000_000 }],
      optionPoolAvailable: 500_000,
      notes: [note],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, closeDate: '2026-01-01' },
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_500_000 }],
    };
    const plain = computeRoundPath({ ...base, optionsGranted: 500_000 });
    const grants = computeRoundPath({ ...base, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 500_000, strikePrice: 0.1, exercised: 200_000 }] });
    expect(plain.results).toHaveLength(2);
    expect(grants.results).toHaveLength(2);
    close(grants.results[0]!.pricePerShare!, 1.50093808630394, 9);
    close(grants.results[0]!.totalAfter, 6_662_500, 4);
    expect(grants.antiDilution).toHaveLength(1);
    const adj = grants.antiDilution[0]!.adjustments[0]!;
    close(adj.a!, 6_662_500, 4);
    close(adj.conversionPriceBefore, 1, 9);
    close(adj.conversionPriceAfter!, 0.813684344397817, 9);
    for (let i = 0; i < 2; i++) {
      close(grants.results[i]!.pricePerShare!, plain.results[i]!.pricePerShare!, 10);
      close(grants.results[i]!.totalAfter, plain.results[i]!.totalAfter, 6);
    }
    // Exit after Series A at $20M: the option is in the money and paid its spread; strike cash is the 300,000
    // unexercised options x $0.10 = $30,000; payouts plus strike cash are $20M.
    const w = exitWaterfall(grants.final, 20_000_000);
    expect(payOf(w, 'g1').inTheMoney).toBe(true);
    close(payOf(w, 'g1').payout, 300_000 * (w.commonPricePerShare - 0.1), 3);
    close(w.strikeCash, 30_000, 6);
    close(payoutsTotal(w), 20_000_000, 3);
    close(payOf(w, 'exercise:g1').payout, 200_000 * w.commonPricePerShare, 3);
  });

  it('with a convertible note in the round: the same price, total and note shares as the plain options total', () => {
    // Founders 8M, options 1M (Alice 1M at $0.10, 400,000 exercised), pool 0; note $500,000 at 8% simple from
    // 2025-01-01, $5M cap, closing 2026-01-01 (365 days -> interest $40,000, amount $540,000); Seed $10M pre / $2.5M.
    // sPre = 8M + 1M = 9M; cap price 5M / 9M; note shares 540,000 / (5M/9M) = 972,000; companyCap 9,972,000;
    // price 10M / 9.972M = 1.002808; new shares 2.5M / price = 2,493,000; total 12,465,000.
    // The same with optionsGranted 1,000,000: the exercise moves nothing in the round; issued 8M -> 8.4M.
    const note = { id: 'n', investor: 'Angel', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 5_000_000 };
    const round = { name: 'Seed', investor: 'Seed fund', preMoney: 10_000_000, investment: 2_500_000, closeDate: '2026-01-01' };
    const plain = computeCapTable({ holders: founders, optionsGranted: 1_000_000, notes: [note], round });
    const grants = computeCapTable({ holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }], notes: [note], round });
    close(grants.noteConversions[0]!.interest, 40_000, 6);
    close(grants.noteConversions[0]!.shares, 972_000, 4);
    close(grants.pricePerShare!, 1.002807862, 9);
    close(grants.totalAfter, 12_465_000, 4);
    close(plain.pricePerShare!, grants.pricePerShare!, 12);
    close(plain.totalAfter, grants.totalAfter, 6);
    close(plain.noteConversions[0]!.shares, grants.noteConversions[0]!.shares, 9);
    expect(grants.issuedSharesBefore).toBe(8_000_000);
    expect(grants.issuedSharesAfterExercise).toBe(8_400_000);
    // Exit at $15M after Seed: the note and Seed convert; the 600,000 unexercised options are paid their spread;
    // strike cash 600,000 x $0.10 = $60,000; payouts plus strike cash are $15M.
    const w = exitWaterfall(grants, 15_000_000);
    expect(payOf(w, 'g1').inTheMoney).toBe(true);
    close(payOf(w, 'g1').payout, 600_000 * (w.commonPricePerShare - 0.1), 3);
    close(w.strikeCash, 60_000, 6);
    close(payoutsTotal(w), 15_000_000, 3);
  });

  it('in a dissolution: the preference first, then common and the option spread, with the strike cash stated', () => {
    // Founders 8M, Seed fund 2M preferred bought for $2M (1x), Alice 1M options at $0.10, 400,000 exercised.
    // Fully diluted 11M: Founders 72.7273%, Seed 18.1818%, Alice common 3.6364%, options 5.4545%.
    // Dissolution with $3M left: Seed takes its $2M preference (converting would pay 3M / 11M x 2M = $545K < $2M).
    // Left $1M for 8M Founders + 0.4M Alice common + 0.6M options = 9M: p = 1/9 = 0.1111 > 0.10 -> in the money.
    // Founders 8M x 1/9 = 888,888.89; Alice common 0.4M x 1/9 = 44,444.44; Alice options 0.6M x (1/9 - 0.10) = 6,666.67;
    // strike cash 0.6M x 0.10 = $60,000. 2,000,000 + 888,888.89 + 44,444.44 + 6,666.67 + 60,000 = $3M.
    const holders = [
      { id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 },
      { id: 'seed', name: 'Seed fund', kind: 'investor' as const, shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
    ];
    const r = computeCapTable({ holders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }] });
    const w = exitWaterfall(r, 3_000_000, { dissolution: true });
    expect(payOf(w, 'seed')).toMatchObject({ payout: 2_000_000, takes: 'preference' });
    close(w.commonPricePerShare, 1 / 9, 10);
    close(payOf(w, 'f').payout, 8_000_000 / 9, 4);
    close(payOf(w, 'exercise:g1').payout, 400_000 / 9, 4);
    close(payOf(w, 'g1').payout, 600_000 * (1 / 9 - 0.1), 4);
    close(w.strikeCash, 60_000, 6);
    expect(w.unallocated).toBe(0);
    close(payoutsTotal(w), 3_000_000, 4);
  });
});

describe('option QA: grant and exercise row ids', () => {
  it('keeps ids unique against holders, other grants and the exercise rows, and stable through later rounds', () => {
    // A holder whose id is "exercise:g1" already owns the id the exercise would use: the grant keeps "g1" (free),
    // the exercise row becomes "option:exercise:g1".
    const collide = computeCapTable({
      holders: [...founders, { id: 'exercise:g1', name: 'Other', kind: 'founder' as const, shares: 100_000 }],
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
    });
    expect(collide.optionGrants[0]).toMatchObject({ id: 'g1', holderId: 'option:exercise:g1' });
    expect(collide.rows.map((x) => x.id)).toEqual(['f', 'exercise:g1', 'option:exercise:g1', 'options-granted']);
    expect(collide.rows.find((x) => x.id === 'exercise:g1')).toMatchObject({ name: 'Other', sharesAfter: 100_000 });
    expect(collide.rows.find((x) => x.id === 'option:exercise:g1')).toMatchObject({ name: 'Alice', sharesAfter: 400_000 });

    // Two grants with the same id: the first keeps it, the second gets the "grant:" prefix; both exercise rows are
    // "exercise:<grant id>".
    const dup = computeCapTable({
      holders: founders,
      optionGrants: [
        { id: 'g', holder: 'A', shares: 100, strikePrice: 0.1, exercised: 50 },
        { id: 'g', holder: 'B', shares: 200, strikePrice: 0.2, exercised: 100 },
      ],
    });
    expect(dup.optionGrants.map((g) => [g.id, g.holderId])).toEqual([['g', 'exercise:g'], ['grant:g', 'exercise:grant:g']]);
    expect(dup.rows.map((x) => x.id)).toEqual(['f', 'exercise:g', 'exercise:grant:g', 'options-granted']);

    // A grant whose id is a holder's id gets "grant:"; across a Seed and a Series A the exercised row and the
    // unexercised grant keep one id, and the exit after the last round carries the grant's strike.
    const path = computeRoundPath({
      holders: [{ id: 'g1', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }],
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 20_000_000, investment: 5_000_000 }],
    });
    expect(path.results[0]!.optionGrants[0]).toMatchObject({ id: 'grant:g1', holderId: 'exercise:grant:g1' });
    expect(path.results[1]!.optionGrants[0]).toMatchObject({ id: 'grant:g1', holderId: null, unexercised: 600_000, strikePrice: 0.1 });
    expect(path.results[1]!.rows.find((x) => x.id === 'exercise:grant:g1')).toMatchObject({ name: 'Alice', sharesAfter: 400_000 });
    expect(path.results[1]!.exit.find((x) => x.id === 'grant:g1')).toMatchObject({ shares: 600_000, strike: 0.1 });
    // The exercise row is carried as a holder into the next round, so it is diluted by the Series A like any other.
    const w = exitWaterfall(path.final, 50_000_000);
    expect(payOf(w, 'exercise:grant:g1').takes).toBe('common');
    expect(payOf(w, 'grant:g1')).toMatchObject({ takes: 'options', inTheMoney: true, strike: 0.1 });
    close(w.strikeCash, 60_000, 6);
    close(payoutsTotal(w), 50_000_000, 2);
  });

  it('two grants to one holder are two rows of that holder\'s, not a clash with a shareholder: no same-name warning', () => {
    // Alice: 1M at $0.10 (400,000 exercised: $40,000 cash, 600,000 left) and 500,000 at $0.50 (100,000 exercised:
    // $50,000 cash, 400,000 left). Cash $90,000; options outstanding 1,000,000; fully diluted 8M + 1.5M = 9.5M.
    // (Before the fix the second grant warned that it was "a separate common row from the holder already on the
    // table with that name": it was comparing with Alice's first exercise row, not with a shareholder.)
    const r = computeCapTable({
      holders: founders,
      optionGrants: [
        { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 },
        { id: 'g2', holder: 'Alice', shares: 500_000, strikePrice: 0.5, exercised: 100_000 },
      ],
    });
    expect(r.optionGrants.map((g) => [g.id, g.holderId, g.cashPaid, g.unexercised])).toEqual([
      ['g1', 'exercise:g1', 40_000, 600_000],
      ['g2', 'exercise:g2', 50_000, 400_000],
    ]);
    expect(r.rows.filter((x) => x.name === 'Alice').map((x) => [x.id, x.sharesAfter])).toEqual([
      ['exercise:g1', 400_000],
      ['exercise:g2', 100_000],
    ]);
    expect(r.optionCash).toBe(90_000);
    expect(r.optionsOutstanding).toBe(1_000_000);
    expect(r.warnings.join('\n')).not.toContain('separate common row');
    // Exit $10M: p = 10M / 9.5M = 20/19 = 1.05263 > 0.50 -> both grants in the money.
    // Founders 8M x 20/19 = 8,421,052.63; Alice common 0.5M x 20/19 = 526,315.79;
    // g1 0.6M x (20/19 - 0.1) = 571,578.95; g2 0.4M x (20/19 - 0.5) = 221,052.63;
    // strike cash 0.6M x 0.10 + 0.4M x 0.50 = 60,000 + 200,000 = $260,000.
    // 8,421,052.63 + 526,315.79 + 571,578.95 + 221,052.63 + 260,000 = $10M.
    const w = exitWaterfall(r, 10_000_000);
    close(w.commonPricePerShare, 20 / 19, 10);
    close(payOf(w, 'f').payout, (8_000_000 * 20) / 19, 4);
    close(payOf(w, 'exercise:g1').payout, (400_000 * 20) / 19, 4);
    close(payOf(w, 'exercise:g2').payout, (100_000 * 20) / 19, 4);
    close(payOf(w, 'g1').payout, 600_000 * (20 / 19 - 0.1), 4);
    close(payOf(w, 'g2').payout, 400_000 * (20 / 19 - 0.5), 4);
    close(w.strikeCash, 260_000, 6);
    close(payoutsTotal(w), 10_000_000, 4);
    // A shareholder of that name still gets the warning (round 25's rule).
    const clash = computeCapTable({
      holders: [...founders, { id: 'al', name: 'Alice', kind: 'advisor' as const, shares: 100_000 }],
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
    });
    expect(clash.warnings.join('\n')).toContain('the exercised shares are a separate common row from the holder already on the table with that name');
  });
});
