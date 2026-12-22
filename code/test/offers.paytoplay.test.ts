/**
 * Pay-to-play in the term-sheet comparison (2026-12-23, round 22), checked by hand.
 *
 * Base company: founders 6,000,000 common; Seed fund 3,000,000 preferred, invested 3,000,000 ($1.00 a share),
 * series "Seed". Every offer here is $2,000,000 at $6,000,000 pre-money, no pool: the round price is 6/9 = $2/3,
 * new shares 2M / (2/3) = 3,000,000, total after 12,000,000; founders 50%, Seed 25%, new investors 25%.
 *
 * - Clean (no pay-to-play): preferences Seed 3M + new 2M = 5M. Seed does not convert below 12M (3/12 x = 3M at
 *   x = 12M). New investors convert when 3/9 (x - 3M) > 2M, i.e. above $9M. So founders get x - 5M below 9M,
 *   6/9 (x - 3M) = 2x/3 - 2M from 9M to 12M, and x/2 above 12M.
 * - P2P (`payToPlay: {}`, nobody participates): Seed converts to common, preference gone; total preference 2M. New
 *   investors convert when x/4 > 2M, i.e. above $8M. Founders get 2/3 (x - 2M) below 8M, x/2 above. Below 8M the
 *   difference is 2/3 (x - 2M) - (x - 5M) = (11 - x)/3, zero at x = 11M; above 8M P2P pays x/2 against Clean's
 *   x - 5M (equal at 10M, outside 8-9M) and 2x/3 - 2M (equal at 12M). So P2P leads from $2M (above the 2M
 *   preference) to $12M; above $12M both pay x/2.
 * - Part (`payToPlay: { participating: ['seed'] }`): Seed keeps its preference and buys its pro rata share, 1/3 of
 *   $2M = $666,666.67 at $2/3 = 1,000,000 shares (preference 3,666,666.67); the new investor puts in the other
 *   $1,333,333.33 and buys 2,000,000 shares. Total 12M still: founders 50%, Seed 33.33%, new investors 16.67%.
 *   The round series (Seed's pro rata + the new investor: 3M shares, 2M invested) has the same terms as Clean's
 *   new investors, so the founders' payout is Clean's; Seed's own is better: for Seed, Clean pays 3M preference
 *   (x/4 above 12M); Part pays 3M preference plus its pro rata row, and it converts as one series with the new
 *   investor: Seed gets 3M + 1/3 of (x - 3M - 2M) while that series takes its preference... see the case below.
 */
import { describe, expect, it } from 'vitest';
import { compareOffers, offerRound, payToPlayTermsText, type TermSheetOffer } from '../src/offers';
import { computeCapTable, exitWaterfall, type CapTableInput } from '../src/captable';
import { computeRoundPath } from '../src/rounds';

const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

const base = (extra: Partial<CapTableInput> = {}): CapTableInput => ({
  holders: [
    { id: 'founders', name: 'Founders', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
  ],
  optionsGranted: 0,
  optionPoolAvailable: 0,
  safes: [],
  round: null,
  ...extra,
});

/** The founders' payout at an exit value, straight from the cap table and the waterfall (no comparison code). */
const focusPayoutAt = (r: ReturnType<typeof computeCapTable>, x: number): number => exitWaterfall(r, x, { breakpoints: false }).payouts.filter((p) => p.kind === 'founder').reduce((s, p) => s + p.payout, 0);

const clean: TermSheetOffer = { name: 'Clean', preMoney: 6e6, investment: 2e6 };
const p2p: TermSheetOffer = { name: 'P2P', preMoney: 6e6, investment: 2e6, payToPlay: {} };
const part: TermSheetOffer = { name: 'Part', preMoney: 6e6, investment: 2e6, payToPlay: { participating: ['seed'] } };

describe('compareOffers: pay-to-play on an offer (by hand)', () => {
  const cmp = compareOffers(base(), [clean, p2p], { exits: [3e6, 6e6, 10e6, 30e6] });

  it('the offer round carries the provision; the shares, price and ownership do not move', () => {
    expect(offerRound(p2p, null)).toEqual({ name: 'Next round', investor: 'P2P', preMoney: 6e6, investment: 2e6, targetPoolPct: 0, payToPlay: {} });
    expect(offerRound(clean, null)).not.toHaveProperty('payToPlay');
    const [c, p] = cmp.offers;
    close(c!.pricePerShare, 2 / 3);
    close(p!.pricePerShare, 2 / 3);
    close(c!.postMoney, 8e6);
    close(p!.postMoney, 8e6);
    close(c!.focusPct, 50);
    close(p!.focusPct, 50);
    close(c!.newInvestorPct, 25);
    close(p!.newInvestorPct, 25);
    expect(c!.payToPlay).toEqual([]);
    expect(c!.payToPlayText).toBe('none');
    expect(p!.payToPlayText).toBe('non-participants convert to common');
    expect(p!.payToPlay).toHaveLength(1);
    expect(p!.payToPlay[0]).toMatchObject({ id: 'seed', name: 'Seed fund', series: 'Seed', action: 'converted', convertedTo: 'common' });
    close(p!.payToPlay[0]!.preferenceBefore, 3e6);
    expect(p!.payToPlay[0]!.preferenceAfter).toBe(0);
    close(p!.payToPlay[0]!.pctAfter, 25);
  });

  it('the preference goes: total preferences $5M against $2M', () => {
    close(cmp.offers[0]!.totalPreference, 5e6);
    close(cmp.offers[1]!.totalPreference, 2e6);
    expect(cmp.offers[0]!.termsText).toBe('1x non-participating');
    expect(cmp.offers[1]!.termsText).toBe('1x non-participating');
  });

  it('splits the sale as the closed forms say, with the same price and ownership', () => {
    const fc = (x: number) => (x <= 9e6 ? Math.max(0, x - 5e6) : x <= 12e6 ? (2 / 3) * x - 2e6 : x / 2);
    const fp = (x: number) => (x <= 8e6 ? Math.max(0, (2 / 3) * (x - 2e6)) : x / 2);
    for (const e of cmp.exits) {
      close(e.focus[0]!, fc(e.exitValue));
      close(e.focus[1]!, fp(e.exitValue));
    }
    // $3M: Clean pays the founders nothing (5M preferences); P2P pays 2/3 of 1M. $6M: 1M against 8/3M.
    expect(cmp.exits.map((e) => e.best)).toEqual([1, 1, 1, null]);
    close(cmp.exits[0]!.focus[1]!, (2 / 3) * 1e6);
    close(cmp.exits[1]!.focus[0]!, 1e6);
    close(cmp.exits[1]!.focus[1]!, (8 / 3) * 1e6);
    close(cmp.exits[2]!.focus[0]!, (14 / 3) * 1e6);
    close(cmp.exits[2]!.focus[1]!, 5e6);
  });

  it('ranges: P2P pays the most from $2M (above its 2M preference) to $12M, then they tie; no crossover', () => {
    expect(cmp.crossovers).toEqual([]);
    expect(cmp.bestRanges.map((r) => r.best)).toEqual([null, 1, null]);
    expect(cmp.bestRanges[0]!.nothing).toBe(true);
    close(cmp.bestRanges[0]!.to, 2e6, 1e-6);
    close(cmp.bestRanges[1]!.to, 12e6, 1e-6);
    expect(cmp.bestRanges[2]!.to).toBe(Infinity);
    expect(cmp.insights.join('\n')).toContain('from $2M to $12M P2P pays the founders the most; above $12M every offer pays the founders the same.');
  });

  it('what each term costs: a pay-to-play step, the only term that differs, and it adds up', () => {
    const steps = cmp.termSteps[0]!.steps;
    expect(steps.map((s) => s.key)).toEqual(['payToPlay']);
    const s = steps[0]!;
    expect(s).toMatchObject({ label: 'Pay-to-play', from: 'none', to: 'non-participants convert to common' });
    expect(s.focusPctDelta).toBe(0);
    cmp.exits.forEach((e, i) => close(s.payoutDelta[i]!, e.focus[1]! - e.focus[0]!));
    expect(cmp.insights.join('\n')).toContain('From Clean to P2P, one term at a time (for the founders): pay-to-play none → non-participants convert to common: +$333K at a $10M sale.');
  });

  it('the counter-offer keeps the weaker offer\'s provision: Clean would need a $7.5M pre-money at the $10M match sale', () => {
    // The default match sale is the tabled sale nearest 2 x the largest post-money ($16M): $10M here.
    expect(cmp.counters).toHaveLength(1);
    expect(cmp.counters[0]).toMatchObject({ offer: 0, against: 1, exitValue: 10e6 });
    // At $10M Clean pays 6/9 (x - 3M) = $4.67M (the new investors convert: 3M shares of the 9M common take the
    // $7M left after Seed's $3M preference) and P2P pays x/2 = $5M. Clean with a pre-money P: new shares u = 18M/P,
    // and the new investors convert while u/(6M + u) x $7M > $2M, i.e. u > 2.4M, P < $7.5M. At or above $7.5M
    // they take their $2M preference and the founders get $10M - $5M = $5M: the least pre-money that pays $5M.
    // (The bisection stops within 10^-9 of the breakpoint: 7.5M to the cent.)
    close(cmp.counters[0]!.preMoney!, 7.5e6, 1e-6);
    const at = (pre: number) => focusPayoutAt(computeCapTable({ ...base(), round: offerRound({ ...clean, preMoney: pre }, null) }), 10e6);
    close(at(7.5e6), 5e6, 1e-6);
    expect(at(7.5e6 * 0.999)).toBeLessThan(5e6 - 1e3);
  });
});

describe('compareOffers: who participates and what non-participants convert to', () => {
  it('participating holder: keeps its preference, buys its pro rata share; the founders\' payout is unchanged', () => {
    const cmp = compareOffers(base(), [clean, part], { exits: [3e6, 6e6, 10e6, 30e6] });
    const [c, p] = cmp.offers;
    close(p!.newInvestorPct, 100 / 6);
    close(p!.focusPct, 50);
    close(p!.totalPreference, 5e6);
    expect(p!.payToPlayText).toBe('non-participants convert to common; participants: seed');
    expect(p!.payToPlay[0]).toMatchObject({ id: 'seed', action: 'participated', convertedTo: null });
    close(p!.payToPlay[0]!.pctAfter, 100 / 3);
    close(p!.payToPlay[0]!.preferenceAfter, 3e6 + 2e6 / 3);
    // Founders are paid the same as under Clean at every sale (the round series holds the same 3M shares and 2M).
    for (const e of cmp.exits) close(e.focus[1]!, e.focus[0]!);
    expect(cmp.bestRanges).toEqual([{ from: 0, to: Infinity, best: null }]);
    // The step is there (the terms differ) and moves nothing for the founders.
    const step = cmp.termSteps[0]!.steps[0]!;
    expect(step.key).toBe('payToPlay');
    expect(step.focusPctDelta).toBe(0);
    step.payoutDelta.forEach((d) => close(d, 0));
  });

  it('focus on the preferred holder: Part pays Seed more than Clean at every sale (it keeps its preference and buys 1M shares)', () => {
    const cmp = compareOffers(base(), [clean, part], { exits: [6e6, 10e6, 30e6], focus: 'Seed fund' });
    expect(cmp.focusLabel).toBe('Seed fund');
    const [c, p] = cmp.offers;
    // Clean: Seed is 3M of 12M: preference 3M below 12M, x/4 above. Part: Seed's 3M preferred keeps its 3M
    // preference (converts above 12M: 3/12 x > 3M), and its pro rata row is in the round series with the new
    // investor (3M shares, 2M invested, converts above 9M: 3/9 (x - 3M) > 2M). Below 9M Seed gets 3M + 1/3 of the
    // round series' preference (2M) = 3M + 2M/3. Above 9M and below 12M the round series converts on the residual
    // after Seed's own 3M preference: 1/3 (x - 3M), and Seed's pro rata row is 1/3 of it: (x - 3M)/9. Above 12M
    // both convert: Seed's 3M shares + its 1M pro rata row = 4M of 12M = x/3.
    close(c!.focusPct, 25);
    close(p!.focusPct, 100 / 3);
    close(c!.focusValue, 2e6);
    close(p!.focusValue, (8 / 3) * 1e6);
    close(c!.totalPreference, 5e6);
    close(p!.totalPreference, 5e6);
    const payC = (x: number) => (x <= 12e6 ? 3e6 : x / 4);
    const payP = (x: number) => (x <= 9e6 ? 3e6 + 2e6 / 3 : x <= 12e6 ? 3e6 + (x - 3e6) / 9 : x / 3);
    for (const e of cmp.exits) {
      close(e.focus[0]!, payC(e.exitValue));
      close(e.focus[1]!, payP(e.exitValue));
    }
    close(cmp.exits[0]!.focus[1]! - cmp.exits[0]!.focus[0]!, 2e6 / 3);
    close(cmp.exits[1]!.focus[1]! - cmp.exits[1]!.focus[0]!, 7e6 / 9);
    close(cmp.exits[2]!.focus[1]! - cmp.exits[2]!.focus[0]!, 2.5e6);
    expect(cmp.exits.map((e) => e.best)).toEqual([1, 1, 1]);
  });

  it('convertTo a lesser series: a 0.5x shadow series keeps half the preference (3M -> 1.5M); founders get 2/3 of the excess', () => {
    const shadow: TermSheetOffer = { name: 'Shadow', preMoney: 6e6, investment: 2e6, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 } } };
    const cmp = compareOffers(base(), [clean, shadow], { exits: [2e6, 3e6, 6e6, 10e6, 30e6] });
    const [c, s] = cmp.offers;
    close(c!.totalPreference, 5e6);
    close(s!.totalPreference, 3.5e6);
    expect(s!.payToPlayText).toBe('non-participants convert to a lesser series "Shadow" (0.5x non-participating)');
    expect(s!.payToPlay[0]).toMatchObject({ action: 'converted', convertedTo: 'lesser', convertedName: 'Shadow' });
    close(s!.payToPlay[0]!.preferenceAfter, 1.5e6);
    // Shadow's 3M shares as a 0.5x series: preferences Shadow 1.5M + new investors 2M = 3.5M. Shadow converts when
    // 3/9 (x - 2M) > 1.5M, i.e. above 6.5M; the new investors when 3/9 (x - 1.5M) > 2M, above 7.5M. So founders get
    // x - 3.5M from 3.5M to 6.5M, 2/3 (x - 2M) from 6.5M to 7.5M (Shadow converted, the new investors not), and x/2
    // above 7.5M (both converted). At 10M: 5M against Clean's 4.67M.
    const fs = (x: number) => (x <= 3.5e6 ? 0 : x <= 6.5e6 ? x - 3.5e6 : x <= 7.5e6 ? (2 / 3) * (x - 2e6) : x / 2);
    for (const e of cmp.exits) close(e.focus[1]!, fs(e.exitValue));
    close(cmp.exits[2]!.focus[1]! - cmp.exits[2]!.focus[0]!, 1.5e6);
    // Nothing below 3.5M, Shadow leads from 3.5M to 12M, tie above.
    expect(cmp.bestRanges.map((r) => r.best)).toEqual([null, 1, null]);
    close(cmp.bestRanges[0]!.to, 3.5e6, 1e-6);
    close(cmp.bestRanges[1]!.to, 12e6, 1e-6);
    expect(cmp.insights.join('\n')).toContain('Pay-to-play: under Shadow, Seed fund (Seed) converts to the lesser series Shadow: preference $3M → $1.5M, ownership 25%.');
  });

  it('appliesTo limits the provision to named series; holders outside it are unchanged', () => {
    const twoSeries = base({
      holders: [
        { id: 'founders', name: 'Founders', kind: 'founder', shares: 6_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
        { id: 'angel', name: 'Angel fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 2_000_000, series: 'Angel' } },
      ],
    });
    // Round price: 6M / 10M = 0.6, below both 1.00 and 2.00 a share.
    const only = compareOffers(twoSeries, [clean, { ...p2p, payToPlay: { appliesTo: ['Seed'] } }], { exits: [10e6] });
    expect(only.offers[1]!.payToPlay.map((p) => [p.id, p.action])).toEqual([['seed', 'converted']]);
    expect(only.offers[1]!.payToPlayText).toBe('non-participants convert to common; applies to Seed');
    const all = compareOffers(twoSeries, [clean, p2p], { exits: [10e6] });
    expect(all.offers[1]!.payToPlay.map((p) => [p.id, p.action])).toEqual([['seed', 'converted'], ['angel', 'converted']]);
    close(only.offers[1]!.totalPreference, 2e6 + 2e6); // Angel's 2M preference + the new investors' 2M
    close(all.offers[1]!.totalPreference, 2e6);
  });

  it('the saved round\'s own pay-to-play is replaced by the offer\'s (as its liquidation terms are): omitted = none', () => {
    const withRound = base({ round: { name: 'Seed', preMoney: 6e6, investment: 2e6, payToPlay: {} } });
    const cmp = compareOffers(withRound, [clean, p2p], { exits: [6e6] });
    expect(cmp.offers[0]!.payToPlay).toEqual([]);
    close(cmp.offers[0]!.totalPreference, 5e6);
    expect(cmp.offers[1]!.payToPlay).toHaveLength(1);
    close(cmp.offers[1]!.totalPreference, 2e6);
  });

  it('a bad provision is refused for that offer only, with the engine\'s message', () => {
    const bad = { name: 'Bad', preMoney: 6e6, investment: 2e6, payToPlay: { convertTo: 'junk' as unknown as 'common' } };
    const cmp = compareOffers(base(), [clean, bad, p2p], { exits: [6e6] });
    expect(cmp.offers.map((o) => o.name)).toEqual(['Clean', 'P2P']);
    expect(cmp.errors).toHaveLength(1);
    expect(cmp.errors[0]!.name).toBe('Bad');
    expect(cmp.errors[0]!.error).toMatch(/payToPlay\.convertTo/);
  });

  it('payToPlayTermsText: each form in words', () => {
    expect(payToPlayTermsText(undefined)).toBe('none');
    expect(payToPlayTermsText({})).toBe('non-participants convert to common');
    expect(payToPlayTermsText({ participating: ['a', 'b'] })).toBe('non-participants convert to common; participants: a, b');
    expect(payToPlayTermsText({ convertTo: 'common' })).toBe('non-participants convert to common');
    expect(payToPlayTermsText({ convertTo: { name: 'Shadow', multiple: 0.5 } })).toBe('non-participants convert to a lesser series "Shadow" (0.5x non-participating)');
    expect(payToPlayTermsText({ convertTo: { multiple: 0 } })).toBe('non-participants convert to a lesser series (no preference)');
    expect(payToPlayTermsText({ convertTo: { multiple: 0, participating: true, participationCap: 2 } })).toBe('non-participants convert to a lesser series (no preference, capped at 2x)');
  });
});

describe('compareOffers after the later rounds: pay-to-play carries into them', () => {
  const withA = base({ laterRounds: [{ name: 'Series A', preMoney: 30e6, investment: 6e6 }] });
  const cmp = compareOffers(withA, [clean, p2p], { exits: [10e6, 30e6, 100e6], afterLaterRounds: true });

  it('the converted holder is common in the Series A too: preferences after it are $8M against $11M', () => {
    const [c, p] = cmp.offers;
    // Clean: Seed 3M + Series A 6M + the seed round's investors 2M = 11M; P2P: without Seed's 3M = 8M.
    close(c!.totalPreference, 11e6);
    close(p!.totalPreference, 8e6);
    expect(p!.payToPlay).toHaveLength(1);
    expect(p!.payToPlay[0]!.action).toBe('converted');
    expect(c!.saleAfter).toBe('Series A');
    expect(p!.saleAfter).toBe('Series A');
    close(c!.salePostMoney, 36e6);
    close(p!.salePostMoney, 36e6);
    close(c!.saleFocusPct, 41.66666666666667);
    close(p!.saleFocusPct, 41.66666666666667);
  });

  it('the sale pays the founders more under P2P up to the crossover, and agrees with the path engine', () => {
    for (const offer of [clean, p2p]) {
      const r = computeRoundPath({ ...base({ laterRounds: withA.laterRounds }), round: offerRound(offer, null) });
      const founders = r.final.rows.find((x) => x.id === 'founders')!;
      close(founders.pctAfter, 41.66666666666667);
    }
    // After the Series A, Clean's preferences are 11M (Seed 3M, the seed's investors 2M, the A 6M) and P2P's 8M
    // (Seed converted to common): at $10M Clean pays the founders nothing; P2P pays them 6M / (total shares after
    // the A) of what is left after 8M. Checked against the path's own waterfall (exitWaterfall on path.final).
    const pathP = computeRoundPath({ ...base({ laterRounds: withA.laterRounds }), round: offerRound(p2p, null) });
    const w = exitWaterfall(pathP.final, 10e6, { breakpoints: false });
    const byId = new Map(w.payouts.map((p) => [p.id, p.payout]));
    close(cmp.exits[0]!.focus[1]!, byId.get('founders')!);
    expect(cmp.exits[0]!.focus[0]!).toBe(0);
    close(cmp.exits[0]!.focus[1]!, 4e6 / 3);
    expect(cmp.exits[0]!.best).toBe(1);
    expect(cmp.exits[1]!.best).toBeNull();
  });
});

describe('compareOffers: defaults unchanged', () => {
  it('offers without pay-to-play give the same comparison as before (no pay-to-play fields in the text)', () => {
    const cmp = compareOffers(base(), [clean, { name: 'Beta', preMoney: 5e6, investment: 2e6, targetPoolPct: 10 }], { exits: [6e6, 10e6] });
    expect(cmp.offers.every((o) => o.payToPlay.length === 0 && o.payToPlayText === 'none')).toBe(true);
    expect(cmp.insights.join('\n')).not.toContain('pay-to-play');
    expect(cmp.termSteps[0]!.steps.some((s) => s.key === 'payToPlay')).toBe(false);
    expect(computeCapTable(base()).hasRound).toBe(false);
  });
});

describe('compareOffers: the saved later rounds\' own pay-to-play (QA round 23)', () => {
  // Founders 6M; Seed fund 3M preferred at 1.00. The saved later round Series A (8M pre / 2M) has pay-to-play {}.
  // Offer A (6M pre / 2M): price 2/3, 3M new shares, total 12M. Series A: price 8/12 = 2/3 (below Seed's 1.00),
  // new shares 2M / (2/3) = 3M, total 15M; Seed converts to common: 3/15 = 20%; preferences 4M (A's 2M + the
  // Series A's 2M) against 7M (Seed's 3M too); founders 6/15 = 40% either way.
  // Offer B (5M pre / 2M): price 5/9, 3.6M new shares, total 12.6M. Series A: price 8/12.6 = 0.6349, new shares
  // 2M / 0.6349 = 3.15M, total 15.75M; Seed 3/15.75 = 19.0476%; preferences 4M against 7M; founders 6/15.75 =
  // 38.0952%.
  const withLater = base({ laterRounds: [{ name: 'Series A', preMoney: 8e6, investment: 2e6, payToPlay: {} }] });
  const offers: TermSheetOffer[] = [
    { name: 'A', preMoney: 6e6, investment: 2e6 },
    { name: 'B', preMoney: 5e6, investment: 2e6 },
  ];

  it('the saved later round\'s provision is applied to every offer and stated, with vs without', () => {
    const cmp = compareOffers(withLater, offers, { exits: [10e6, 30e6], afterLaterRounds: true });
    const [a, b] = cmp.offers;
    expect(a!.payToPlay).toEqual([]);
    expect(a!.laterPayToPlay).toHaveLength(1);
    expect(a!.laterPayToPlay[0]).toMatchObject({ roundName: 'Series A', roundIndex: 1, totalPreference: 4e6, totalPreferenceWithout: 7e6, founderPctAfter: 40, founderPctAfterWithout: 40 });
    const h = a!.laterPayToPlay[0]!.holders[0]!;
    expect(h).toMatchObject({ id: 'seed', action: 'converted', convertedTo: 'common' });
    close(h.pctAfter, 20);
    close(h.pctAfterWithout, 20);
    close(h.preferenceBefore, 3e6);
    close(h.preferenceAfter, 0);
    close(h.preferenceAfterWithout, 3e6);
    close(a!.totalPreference, 4e6);
    close(b!.totalPreference, 4e6);
    close(a!.saleFocusPct, 40);
    close(b!.saleFocusPct, (100 * 6) / 15.75);
    close(b!.laterPayToPlay[0]!.holders[0]!.pctAfter, (100 * 3) / 15.75);
    const text = cmp.insights.join('\n');
    expect(text).toContain('Pay-to-play after Series A: under A, Seed fund (Seed) does not participate and converts to common, preference $3M → $0, ownership 20% against 20% without. Liquidation preferences $4M against $7M without it; founders 40% against 40%.');
    expect(text).toContain('Pay-to-play after Series A: under B, Seed fund (Seed) does not participate and converts to common, preference $3M → $0, ownership 19% against 19% without. Liquidation preferences $4M against $7M without it; founders 38.1% against 38.1%.');
  });

  it('without afterLaterRounds the later round is not modelled and nothing is stated', () => {
    const cmp = compareOffers(withLater, offers, { exits: [10e6, 30e6] });
    expect(cmp.offers.every((o) => o.laterPayToPlay.length === 0)).toBe(true);
    close(cmp.offers[0]!.totalPreference, 5e6);
    expect(cmp.insights.join('\n')).not.toContain('Pay-to-play after');
  });
});
