/**
 * The round-20/21 convertible-note terms in the term-sheet comparison (2026-12-23, round 22), checked by hand.
 *
 * The notes are the cap table's, so every offer is modelled with them: the offer's round is the round the notes
 * convert in (the lowest of cap, discount and round price; MFN on a later note's better terms; annual compounding
 * to the saved round's close date), and with `afterLaterRounds` the offer's round is the seed a converted note's
 * anti-dilution is carried into (a later round priced below its conversion price lowers it).
 */
import { describe, expect, it } from 'vitest';
import { compareOffers, type TermSheetOffer } from '../src/offers';
import { computeCapTable, type CapTableInput, type ConvertibleNote } from '../src/captable';
import { computeRoundPath } from '../src/rounds';

const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

const founders = (shares = 10_000_000): CapTableInput['holders'] => [{ id: 'founders', name: 'Founders', kind: 'founder', shares }];

describe('compareOffers: a note\'s anti-dilution in the later rounds (afterLaterRounds)', () => {
  // Founders 10M; Angel note $2M, $10M cap (conversion price $1.00 a share), full ratchet. Later: Series A $4M at
  // $8M pre-money (a down round for the note under both offers).
  // High ($2M at $20M pre): the note converts at its $1.00 cap: 2M shares; round price 20M / 12M = $5/3; new
  //   shares 1.2M; total 13.2M. Series A: the note's full ratchet sets its price to the A price p, its shares
  //   2M / p; pre-round 10M founders + 1.2M seed investors + 2M / p; p = 8M / (11.2M + 2M / p), so 11.2M p + 2M = 8M,
  //   p = 15/28 = $0.535714; note shares 56/15 M = 3.7333M (+1.7333M); A shares 4M / p = 112/15 M = 7.4667M; total
  //   22.4M: founders 10/22.4 = 44.6429% (50.505% without anti-dilution: p = 8M / 13.2M, total 19.8M), the note
  //   16.6667% (10.101% without).
  // Low ($2M at $10M pre): the round price is below the $1.00 cap: price 10M / 12.5M = $0.80, note 2.5M shares,
  //   total 15M. Series A: pre-round 10M + 2.5M + 2.5M = 15M; p = 8M / (12.5M + 2M / p): 12.5M p + 2M = 8M,
  //   p = 12/25 = $0.48; note shares 25/6 M = 4.1667M; A shares 25/3 M = 8.3333M; total 25M: founders 40%
  //   (44.444% without: p = 8/15, total 22.5M), the note 16.6667% (11.111% without).
  const base: CapTableInput = {
    holders: founders(),
    optionsGranted: 0,
    optionPoolAvailable: 0,
    safes: [],
    notes: [{ id: 'n', investor: 'Angel note', principal: 2_000_000, cap: 10_000_000, antiDilution: 'full-ratchet' }],
    round: null,
    laterRounds: [{ name: 'Series A', preMoney: 8_000_000, investment: 4_000_000 }],
  };
  const offers: TermSheetOffer[] = [
    { name: 'High', preMoney: 20_000_000, investment: 2_000_000 },
    { name: 'Low', preMoney: 10_000_000, investment: 2_000_000 },
  ];
  const cmp = compareOffers(base, offers, { exits: [10e6, 30e6, 100e6], afterLaterRounds: true });

  it('each offer triggers the note\'s anti-dilution in the Series A: price, shares and founders\' ownership', () => {
    const [high, low] = cmp.offers;
    expect(high!.antiDilution).toHaveLength(1);
    expect(low!.antiDilution).toHaveLength(1);
    const ah = high!.antiDilution[0]!;
    expect(ah.roundName).toBe('Series A');
    close(ah.pricePerShare, 15 / 28);
    close(ah.pricePerShareWithout, 8e6 / 13.2e6);
    close(ah.founderPctAfter, (10 / 22.4) * 100);
    close(ah.founderPctAfterWithout, (10 / 19.8) * 100);
    expect(ah.adjustments).toHaveLength(1);
    const a = ah.adjustments[0]!;
    expect(a).toMatchObject({ id: 'n', name: 'Angel note', type: 'full-ratchet' });
    close(a.conversionPriceBefore, 1);
    close(a.conversionPriceAfter, 15 / 28);
    close(a.sharesBefore, 2e6);
    close(a.sharesAfter, (56 / 15) * 1e6);
    close(a.extraShares, (26 / 15) * 1e6);
    close(a.pctAfter, (100 * (56 / 15)) / 22.4);
    close(a.pctAfterWithout, (100 * 2) / 19.8);
    const al = low!.antiDilution[0]!;
    close(al.pricePerShare, 12 / 25);
    close(al.pricePerShareWithout, 8 / 15);
    close(al.founderPctAfter, 40);
    close(al.founderPctAfterWithout, (10 / 22.5) * 100);
    close(al.adjustments[0]!.conversionPriceBefore, 0.8);
    close(al.adjustments[0]!.conversionPriceAfter, 0.48);
    close(al.adjustments[0]!.sharesAfter, (25 / 6) * 1e6);
    close(high!.saleFocusPct, (10 / 22.4) * 100);
    close(low!.saleFocusPct, 40);
    expect(high!.saleAfter).toBe('Series A');
  });

  it('without afterLaterRounds the note\'s anti-dilution does not apply (no later round to trigger it)', () => {
    const just = compareOffers(base, offers, { exits: [10e6], afterLaterRounds: false });
    expect(just.offers.every((o) => o.antiDilution.length === 0)).toBe(true);
    expect(just.insights.join('\n')).not.toContain('Anti-dilution');
    // The note still converts at each offer's own price: $1.00 under High, $0.80 under Low.
    close(just.offers[0]!.focusPct, (10 / 13.2) * 100);
    close(just.offers[1]!.focusPct, (10 / 15) * 100);
  });

  it('the sale after the A differs: at $30M the founders get $13.21M under High against $12M under Low', () => {
    // High at $30M: the seed round's series keeps its $2M preference; the note (3.7333M shares) and the A
    // (7.4667M) convert, with the founders' 10M: 10 / 21.2 x (30M - 2M) = 13.207547M.
    close(cmp.exits[1]!.focus[0]!, (10 / 21.2) * 28e6);
    // Low at $30M: every series converts (25M shares): 10 / 25 x 30M = 12M.
    close(cmp.exits[1]!.focus[1]!, 12e6);
    close(cmp.exits[2]!.focus[0]!, 44_642_857.142857, 1e-8);
    close(cmp.exits[2]!.focus[1]!, 40e6);
    expect(cmp.exits.map((e) => e.best)).toEqual([null, 0, 0]);
    // At $10M both pay the founders $2M (the preferences are $8M either way: $2M seed + $2M note + $4M A).
    close(cmp.exits[0]!.focus[0]!, 2e6);
    close(cmp.exits[0]!.focus[1]!, 2e6);
    expect(cmp.bestRanges.map((r) => r.best)).toEqual([null, 0]);
    close(cmp.bestRanges[0]!.to, 12.8e6, 1e-6);
    // Above $12.8M High pays the founders more; the crossover matches the path engine's waterfall.
    const r = computeRoundPath({ ...base, round: { name: 'Next round', investor: 'High', preMoney: 20e6, investment: 2e6 } });
    close(r.final.rows.find((x) => x.id === 'founders')!.pctAfter, (10 / 22.4) * 100);
  });

  it('the insights state the adjustment, with and without, for each offer', () => {
    const text = cmp.insights.join('\n');
    expect(text).toContain('Anti-dilution: under High, Series A is priced below Angel note\'s conversion price (USD 1.0000 a share): Full ratchet lowers it to USD 0.5357, 16.7% of the company against 10.1% without it (founders 44.6% against 50.5%).');
    expect(text).toContain('Anti-dilution: under Low, Series A is priced below Angel note\'s conversion price (USD 0.8000 a share): Full ratchet lowers it to USD 0.4800, 16.7% of the company against 11.1% without it (founders 40% against 44.4%).');
  });

  it('an up Series A does not trigger it', () => {
    const up = compareOffers({ ...base, laterRounds: [{ name: 'Series A', preMoney: 60e6, investment: 10e6 }] }, offers, { exits: [10e6], afterLaterRounds: true });
    expect(up.offers.every((o) => o.antiDilution.length === 0)).toBe(true);
  });
});

describe('compareOffers: a note\'s MFN (a later note\'s better cap)', () => {
  // Founders 10M; Early note $1M, $20M cap, MFN; Later note $1M, $10M cap (issued after).
  // High ($2M at $20M pre): both convert at caps; Early on Later's $10M cap ($1.00 a share, 1M shares) instead of
  //   its own $2.00 (0.5M): price 20M / 12M = $5/3, new shares 1.2M, total 13.2M, founders 10/13.2 = 75.7576%
  //   (78.512% without MFN: the round price $19/11 = $1.7273 is below Early's $2.00 cap, so Early converts at the
  //   round price, 11/19 M shares; Later at its $1.00 cap, 1M; total 12.7368M).
  // Low ($2M at $10M pre): the round price is below both caps ($0.80: pre 10M over 10M + 1.25M + 1.25M), so both
  //   notes convert at the round price and the MFN changes nothing: total 15M, founders 66.6667%.
  const notes: ConvertibleNote[] = [
    { id: 'n1', investor: 'Early', principal: 1_000_000, cap: 20_000_000, mfn: true, issueDate: '2026-01-01' },
    { id: 'n2', investor: 'Later', principal: 1_000_000, cap: 10_000_000, issueDate: '2026-02-01' },
  ];
  const base: CapTableInput = { holders: founders(), optionsGranted: 0, optionPoolAvailable: 0, safes: [], notes, round: null };
  const offers: TermSheetOffer[] = [
    { name: 'High', preMoney: 20_000_000, investment: 2_000_000 },
    { name: 'Low', preMoney: 10_000_000, investment: 2_000_000 },
  ];
  const cmp = compareOffers(base, offers, { exits: [10e6, 30e6] });

  it('under High the MFN note converts on the later note\'s $10M cap; under Low the round price is lower and it does not apply', () => {
    const [high, low] = cmp.offers;
    const hc = high!.result.noteConversions;
    expect(hc.map((n) => [n.investor, n.mfnApplied, n.mfnFrom])).toEqual([['Early', true, ['n2']], ['Later', false, []]]);
    close(hc[0]!.price!, 1);
    close(hc[0]!.shares, 1e6);
    close(high!.focusPct, (10 / 13.2) * 100);
    const lc = low!.result.noteConversions;
    expect(lc.every((n) => !n.mfnApplied)).toBe(true);
    close(lc[0]!.price!, 0.8);
    close(lc[0]!.shares, 1.25e6);
    close(low!.focusPct, (10 / 15) * 100);
  });

  it('without the MFN the founders would own more under High (10 / 12.7368 = 78.51%)', () => {
    const plain = computeCapTable({ ...base, notes: [{ ...notes[0]!, mfn: false }, notes[1]!], round: { name: 'Next round', investor: 'High', preMoney: 20e6, investment: 2e6 } });
    close(plain.pricePerShare!, 19 / 11);
    close(plain.noteConversions[0]!.price!, 19 / 11);
    close(plain.noteConversions[0]!.shares, (11 / 19) * 1e6);
    close(plain.rows.find((r) => r.id === 'founders')!.pctAfter, (10 / (11 + 33 / 19)) * 100);
    close(cmp.offers[0]!.result.noteConversions[0]!.shares, 1e6);
  });

  it('the insight names the later note whose terms applied, and only where MFN changed the price', () => {
    const text = cmp.insights.join('\n');
    expect(text).toContain('MFN: under High, Early\'s note converts at USD 1.0000 a share, on the better terms of Later: 7.6% after the round.');
    expect(text).not.toContain('MFN: under Low');
  });
});

describe('compareOffers: a note\'s annual compounding', () => {
  // Founders 10M; Note fund $1M, 10% a year, annual compounding, issued 2025-01-01; the saved round closes
  // 2027-01-01 (two full years): principal x 1.1^2 = $1.21M (simple: $1.20M). Uncapped, so it converts at the
  // offer's round price: price = (pre-money - amount) / 10M.
  // High ($2M at $20M pre): price (20M - 1.21M) / 10M = $1.879; note shares 1.21M / 1.879 = 643,959.55; total
  //   10M + 3.21M / 1.879 = 11.70836M; founders 10 / 11.70836 = 85.4091% (simple: price $1.88, 85.455%).
  // Low ($2M at $10M pre): price (10M - 1.21M) / 10M = $0.879; total 10M + 3.21M / 0.879 = 13.6519M; founders
  //   10 / 13.6519 = 73.25%.
  const base: CapTableInput = {
    holders: founders(),
    optionsGranted: 0,
    optionPoolAvailable: 0,
    safes: [],
    notes: [{ id: 'n', investor: 'Note fund', principal: 1_000_000, interestRatePct: 10, compounding: 'annual', issueDate: '2025-01-01', maturityDate: '2029-01-01' }],
    round: { preMoney: 0, investment: 0, closeDate: '2027-01-01' },
  };
  const offers: TermSheetOffer[] = [
    { name: 'High', preMoney: 20_000_000, investment: 2_000_000 },
    { name: 'Low', preMoney: 10_000_000, investment: 2_000_000 },
  ];
  const cmp = compareOffers(base, offers, { exits: [10e6, 30e6] });

  it('both offers convert the annually compounded amount to the saved close date', () => {
    const [high, low] = cmp.offers;
    for (const o of [high!, low!]) {
      const n = o.result.noteConversions[0]!;
      expect(n.compounding).toBe('annual');
      close(n.interest, 210_000);
      close(n.amount, 1_210_000);
    }
    close(high!.pricePerShare, (20e6 - 1.21e6) / 10e6);
    close(low!.pricePerShare, (10e6 - 1.21e6) / 10e6);
    close(high!.focusPct, (10 / (10 + 3.21 / 1.879)) * 100);
    close(low!.focusPct, (10 / (10 + 3.21 / 0.879)) * 100);
  });

  it('simple interest would convert $1.2M and leave the founders with more (85.455% under High)', () => {
    const simple = compareOffers({ ...base, notes: [{ ...base.notes![0]!, compounding: 'simple' }] }, offers, { exits: [10e6] });
    close(simple.offers[0]!.result.noteConversions[0]!.interest, 200_000);
    close(simple.offers[0]!.result.noteConversions[0]!.amount, 1_200_000);
    close(simple.offers[0]!.focusPct, (10 / (10 + 3.2 / 1.88)) * 100);
    expect(simple.offers[0]!.focusPct).toBeGreaterThan(cmp.offers[0]!.focusPct);
  });

  it('the insight states the compounded interest and the amount that converts', () => {
    const text = cmp.insights.join('\n');
    expect(text).toContain('Annual compounding: under High, Note fund\'s note accrues $210K of interest to the round\'s close, so $1.21M converts (5.5% after the round).');
    expect(text).toContain('Annual compounding: under Low, Note fund\'s note accrues $210K of interest to the round\'s close, so $1.21M converts (10.1% after the round).');
  });
});
