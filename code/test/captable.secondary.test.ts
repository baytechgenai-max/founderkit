/**
 * Secondary sales (2026-12-23), checked by hand.
 *
 * A secondary sale moves existing shares from a holder to a buyer at a price per share. The company receives
 * nothing and no new shares are issued: the round's price, SAFE conversions, pro rata, anti-dilution and the
 * total share count are unchanged; the seller's shares fall and the buyer's shares rise. The sale is modelled at
 * the priced round's close (or today without a round).
 *
 * Base company A (Series A is `round`):
 * - Founders 6,000,000 common; Seed fund 3,000,000 preferred, invested 3,000,000 (1.00 a share), series "Seed".
 * - Series A: pre-money 4,000,000, investment 2,000,000. Pre-round 9,000,000 shares -> price 4/9 = 0.444444.
 *   New shares 2M / (4/9) = 4,500,000; total after 13,500,000. Founders 6/13.5 = 44.4444%, Seed 3/13.5 = 22.2222%,
 *   A fund 4.5/13.5 = 33.3333%. Preferences 3M + 2M = 5M.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, exitWaterfall, pathRows, type CapTableInput, type SecondarySale } from '../src/index';

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};

const holders = (): NonNullable<CapTableInput['holders']> => [
  { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
  { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
];
const roundA = (extra: Partial<CapTableInput> = {}): CapTableInput => ({
  holders: holders(),
  round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000 },
  ...extra,
});
const sale = (s: Partial<SecondarySale> & { seller: string; shares: number }): SecondarySale => ({ ...s });

describe('secondary sale by a founder at the round price, hand-computed', () => {
  // Founders sell 1,000,000 common shares at the Series A price 4/9: 1,000,000 x 4/9 = 444,444.44 to Founders.
  // After: Founders 5M (37.0370%), Early bird 1M (7.4074%), Seed 3M (22.2222%), A fund 4.5M (33.3333%).
  const input = roundA({ secondaries: [sale({ seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird', kind: 'investor' } })] });

  it('moves shares to the buyer at the round price; proceeds to the seller, none to the company', () => {
    const r = computeCapTable(input);
    close(r.pricePerShare!, 4 / 9);
    close(r.totalAfter, 13_500_000);
    expect(r.secondarySales).toHaveLength(1);
    const o = r.secondarySales[0]!;
    expect(o).toMatchObject({ id: 'secondary-1', seller: 'f', sellerName: 'Founders', buyer: 'secondary-1', buyerName: 'Early bird', buyerKind: 'investor', atRoundPrice: true });
    close(o.shares, 1_000_000);
    close(o.pricePerShare, 4 / 9);
    close(o.proceeds, 4_000_000 / 9);
    close(o.sellerSharesBefore, 6_000_000);
    close(o.sellerSharesAfter, 5_000_000);
    close(o.sellerPctBefore, 100 * 6 / 13.5);
    close(o.sellerPctAfter, 100 * 5 / 13.5);
    close(o.buyerPctAfter, 100 * 1 / 13.5);
    expect(o.preferred).toBeUndefined();
    expect(o.sellerPreferredAfter).toBeUndefined();
    // Rows: the seller's after falls, the buyer has its own row, the round's shares are unchanged.
    const row = (id: string) => r.rows.find((x) => x.id === id)!;
    close(row('f').sharesAfter, 5_000_000);
    close(row('f').pctAfter, 100 * 5 / 13.5);
    close(row('f').sharesBefore, 6_000_000);
    close(row('f').value!, 5_000_000 * 4 / 9);
    expect(row('secondary-1')).toMatchObject({ name: 'Early bird', kind: 'investor', sharesBefore: 0, pctBefore: 0 });
    close(row('secondary-1').sharesAfter, 1_000_000);
    close(row('secondary-1').pctAfter, 100 * 1 / 13.5);
    close(row('secondary-1').value!, 4_000_000 / 9);
    close(row('seed').pctAfter, 100 * 3 / 13.5);
    close(row('new-investors').sharesAfter, 4_500_000);
    // Founders: 66.6667% before the round -> 37.0370% after (44.4444% dilution).
    close(r.founderPctBefore, 100 * 6 / 9);
    close(r.founderPctAfter, 100 * 5 / 13.5);
    close(r.founderDilutionPct, 100 * (1 - (5 / 13.5) / (6 / 9)));
    // Exit preferences are unchanged (3M + 2M); at a 20M exit everyone converts by shares.
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 5_000_000);
    const w = exitWaterfall(r, 20_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p]));
    close(pay.get('f')!.payout, 20_000_000 * 5 / 13.5);
    close(pay.get('secondary-1')!.payout, 20_000_000 * 1 / 13.5);
    expect(pay.get('secondary-1')!.takes).toBe('common');
    close(pay.get('seed')!.payout, 20_000_000 * 3 / 13.5);
    close(pay.get('new-investors')!.payout, 20_000_000 * 4.5 / 13.5);
    close(w.payouts.reduce((s, p) => s + p.payout, 0), 20_000_000);
    // The insight says who sold what to whom, at what price, and what was kept.
    expect(r.insights).toContain(
      'Secondary sale: 1,000,000 common shares from Founders to Early bird at USD 0.4444 a share (the Series A price), $444K to Founders and none to the company. Founders: 5,000,000 shares left, 37% after Series A against 44.4% before the sale.',
    );
    // Founders fall below 50% (37%) in this round: that warning is expected, and nothing else is said.
    expect(r.warnings).toEqual(['Founders hold less than 50% after this round.']);
  });

  it('leaves the round price, SAFE conversions, pool top-up and totals the same as without the sale', () => {
    const withSafe = (secondaries?: SecondarySale[]): CapTableInput => ({
      holders: holders(),
      optionsGranted: 0,
      optionPoolAvailable: 200_000,
      safes: [{ id: 'safe-1', investor: 'Angel SAFE', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
      round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, targetPoolPct: 10 },
      ...(secondaries ? { secondaries } : {}),
    });
    const plain = computeCapTable(withSafe());
    const sold = computeCapTable(withSafe([sale({ seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird' } })]));
    close(sold.pricePerShare!, plain.pricePerShare!);
    close(sold.totalAfter, plain.totalAfter);
    close(sold.poolTopUp, plain.poolTopUp);
    close(sold.totalBefore, plain.totalBefore);
    close(sold.safeConversions[0]!.shares, plain.safeConversions[0]!.shares);
    close(sold.newInvestorShares, plain.newInvestorShares);
    close(sold.proRata.length, 0);
    expect(sold.secondarySales[0]!.pricePerShare).toBeCloseTo(plain.pricePerShare!, 12);
    close(sold.secondarySales[0]!.proceeds, 1_000_000 * plain.pricePerShare!);
    close(sold.rows.find((x) => x.id === 'f')!.pctAfter + sold.rows.find((x) => x.id === 'secondary-1')!.pctAfter, plain.rows.find((x) => x.id === 'f')!.pctAfter);
  });
});

describe('secondary sale with a fixed price and no round', () => {
  // Founders 8M common, Seed fund 2M preferred (2M invested, 1.00 a share): 10M shares. Founders sell 1M common
  // at $2.00 to Angel fund: $2,000,000 to Founders. After: Founders 7M (70%), Seed 2M (20%), Angel 1M (10%).
  const input: CapTableInput = {
    holders: [
      { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
      { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
    ],
    secondaries: [sale({ seller: 'founders', shares: 1_000_000, pricePerShare: 2, buyer: { name: 'Angel fund', kind: 'investor' } })],
  };

  it('records proceeds and the cap table after; the seller is matched by name', () => {
    const r = computeCapTable(input);
    expect(r.hasRound).toBe(false);
    expect(r.pricePerShare).toBeNull();
    close(r.totalAfter, 10_000_000);
    const o = r.secondarySales[0]!;
    expect(o).toMatchObject({ id: 'secondary-1', seller: 'f', sellerName: 'Founders', buyer: 'secondary-1', buyerName: 'Angel fund', atRoundPrice: false });
    close(o.pricePerShare, 2);
    close(o.proceeds, 2_000_000);
    close(o.sellerSharesBefore, 8_000_000);
    close(o.sellerSharesAfter, 7_000_000);
    close(o.sellerPctBefore, 80);
    close(o.sellerPctAfter, 70);
    close(o.buyerPctAfter, 10);
    const row = (id: string) => r.rows.find((x) => x.id === id)!;
    close(row('f').pctAfter, 70);
    close(row('seed').pctAfter, 20);
    close(row('secondary-1').pctAfter, 10);
    expect(row('secondary-1').value).toBeNull();
    close(r.founderPctBefore, 80);
    close(r.founderPctAfter, 70);
    close(r.founderDilutionPct, 12.5);
    expect(r.insights).toContain(
      'Secondary sale: 1,000,000 common shares from Founders to Angel fund at USD 2.0000 a share, $2M to Founders and none to the company. Founders: 7,000,000 shares left, 70% against 80% before the sale.',
    );
    // Exit at 8M: Seed takes its 2M preference (as converted 1.6M); the 6M left goes to 8M common shares at 0.75:
    // Founders 5.25M, Angel fund 0.75M. Preferences unchanged: 2M.
    expect(exitWaterfall(r, 0, { breakpoints: false }).totalPreference).toBeCloseTo(2_000_000, 6);
    const pay = new Map(exitWaterfall(r, 8_000_000, { breakpoints: false }).payouts.map((p) => [p.id, p.payout]));
    close(pay.get('seed')!, 2_000_000);
    close(pay.get('f')!, 5_250_000);
    close(pay.get('secondary-1')!, 750_000);
  });
});

describe('a secondary sale of preferred shares', () => {
  // Seed fund sells 1,000,000 of its 3,000,000 Seed preferred shares to Buyer B at $0.50: $500,000.
  // The buyer gets the same series with invested 3M x 1/3 = 1,000,000; Seed fund keeps 2M shares, invested 2M.
  const input = roundA({ secondaries: [sale({ seller: 'seed', shares: 1_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer B' } })] });

  it('moves the preferred series and the money invested in proportion; the total preference is unchanged', () => {
    const r = computeCapTable(input);
    const o = r.secondarySales[0]!;
    expect(o.buyerKind).toBe('investor');
    expect(o.preferred).toEqual({ invested: 1_000_000, series: 'Seed' });
    expect(o.sellerPreferredAfter).toEqual({ invested: 2_000_000, series: 'Seed' });
    close(o.proceeds, 500_000);
    close(o.sellerSharesBefore, 3_000_000);
    close(o.sellerSharesAfter, 2_000_000);
    close(o.sellerPctBefore, 100 * 3 / 13.5);
    close(o.sellerPctAfter, 100 * 2 / 13.5);
    close(o.buyerPctAfter, 100 * 1 / 13.5);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 5_000_000);
    // Exit at 6M: the Seed series (Seed fund 2M + Buyer B 1M = 3M preference) and Series A (2M) take their
    // preferences (5M); the 1M left is common to the 6M founders' shares.
    const w = exitWaterfall(r, 6_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p]));
    close(pay.get('seed')!.payout, 2_000_000);
    expect(pay.get('seed')!.takes).toBe('preference');
    expect(pay.get('secondary-1')!.takes).toBe('preference');
    close(pay.get('secondary-1')!.payout, 1_000_000);
    close(pay.get('new-investors')!.payout, 2_000_000);
    close(pay.get('f')!.payout, 1_000_000);
    expect(r.insights).toContain(
      'Secondary sale: 1,000,000 Seed preferred shares from Seed fund to Buyer B at USD 0.5000 a share, $500K to Seed fund and none to the company. Seed fund: 2,000,000 shares left, 14.8% after Series A against 22.2% before the sale.',
    );
  });

  it('a buyer named like an existing holder is a separate row and warns', () => {
    const r = computeCapTable(roundA({ secondaries: [sale({ seller: 'f', shares: 100_000, pricePerShare: 1, buyer: { name: 'Seed fund' } })] }));
    expect(r.warnings.some((w) => w.includes('buyer "Seed fund" has the same name as a holder'))).toBe(true);
    expect(r.rows.filter((x) => x.name === 'Seed fund')).toHaveLength(2);
  });
});

describe('secondary sales: validation and edge cases', () => {
  it('refuses an unknown seller, too many shares, missing or ambiguous price, and a bad buyer kind', () => {
    const err = (s: SecondarySale, extra: Partial<CapTableInput> = {}): string => {
      try {
        computeCapTable(roundA({ secondaries: [s], ...extra }));
        return 'no error';
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    };
    expect(err(sale({ seller: 'nobody', shares: 10, pricePerShare: 1 }))).toBe('Secondary sale 1: no holder with id or name "nobody".');
    expect(err(sale({ seller: 'f', shares: 6_000_001, pricePerShare: 1 }))).toBe('Secondary sale 1: Founders cannot sell 6,000,001 shares; it holds 6,000,000 shares after Series A.');
    expect(err(sale({ seller: 'f', shares: 10 }))).toBe('Secondary sale 1: give pricePerShare (more than 0) or atRoundPrice: true.');
    expect(err(sale({ seller: 'f', shares: 10, pricePerShare: 1, atRoundPrice: true }))).toBe('Secondary sale 1: give pricePerShare or atRoundPrice, not both.');
    expect(err(sale({ seller: 'f', shares: 10, pricePerShare: 0 }))).toBe('Secondary sale 1: pricePerShare must be more than 0.');
    expect(err(sale({ seller: 'f', shares: 10, atRoundPrice: true }), { round: null })).toBe('Secondary sale 1: atRoundPrice needs a priced round; give pricePerShare instead.');
    expect(err(sale({ seller: 'f', shares: 10, pricePerShare: 1, buyer: { name: 'X', kind: 'bank' as never } }))).toBe('Secondary sale 1: buyer.kind must be founder, investor, employee, advisor or other.');
    // A second sale cannot exceed what the first left.
    const two: SecondarySale[] = [sale({ seller: 'f', shares: 5_000_000, pricePerShare: 1 }), sale({ seller: 'f', shares: 1_000_001, pricePerShare: 1 })];
    expect(
      (() => {
        try {
          computeCapTable(roundA({ secondaries: two }));
          return 'no error';
        } catch (e) {
          return (e as Error).message;
        }
      })(),
    ).toBe('Secondary sale 2: Founders cannot sell 1,000,001 shares; it holds 1,000,000 shares after Series A.');
    // An unknown seller message without a round says "on the cap table".
    expect(
      (() => {
        try {
          computeCapTable({ holders: holders(), secondaries: [sale({ seller: 'f', shares: 6_000_001, pricePerShare: 1 })] });
          return 'no error';
        } catch (e) {
          return (e as Error).message;
        }
      })(),
    ).toBe('Secondary sale 1: Founders cannot sell 6,000,001 shares; it holds 6,000,000 shares.');
  });

  it('a sale of every share is allowed; the seller keeps nothing', () => {
    const r = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      secondaries: [sale({ seller: 'f', shares: 1_000_000, pricePerShare: 5, buyer: { name: 'Buyer X' } })],
    });
    const o = r.secondarySales[0]!;
    close(o.sellerSharesAfter, 0);
    close(o.sellerPctAfter, 0);
    close(o.buyerPctAfter, 100);
    close(o.proceeds, 5_000_000);
    close(r.founderPctAfter, 0);
    expect(exitWaterfall(r, 5_000_000, { breakpoints: false }).payouts.find((p) => p.id === 'secondary-1')!.payout).toBeCloseTo(5_000_000, 6);
  });

  it('a row with 0 shares (being filled in the view) is ignored', () => {
    const r = computeCapTable(roundA({ secondaries: [sale({ seller: '', shares: 0 })] }));
    expect(r.secondarySales).toEqual([]);
    close(r.totalAfter, 13_500_000);
    close(r.rows.find((x) => x.id === 'f')!.sharesAfter, 6_000_000);
  });

  it('a buyer can resell: the second sale starts from the buyer row', () => {
    const r = computeCapTable({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 2_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000, series: 'Seed' } },
      ],
      secondaries: [
        sale({ id: 's1', seller: 'f', shares: 1_000_000, pricePerShare: 1, buyer: { name: 'B1' } }),
        sale({ id: 's2', seller: 's1', shares: 500_000, pricePerShare: 2, buyer: { name: 'B2' } }),
      ],
    });
    expect(r.secondarySales).toHaveLength(2);
    const [first, second] = r.secondarySales;
    expect(first).toMatchObject({ id: 's1', seller: 'f', buyer: 's1', buyerName: 'B1' });
    expect(second).toMatchObject({ id: 's2', seller: 's1', sellerName: 'B1', buyer: 's2', buyerName: 'B2' });
    close(first.proceeds, 1_000_000);
    close(second.proceeds, 1_000_000);
    close(second.sellerSharesBefore, 1_000_000);
    close(second.sellerSharesAfter, 500_000);
    close(second.sellerPctBefore, 100 * 1 / 3);
    close(second.sellerPctAfter, 100 * 0.5 / 3);
    close(second.buyerPctAfter, 100 * 0.5 / 3);
    const pct = new Map(r.rows.map((x) => [x.id, x.pctAfter]));
    close(pct.get('f')!, 100 / 3);
    close(pct.get('seed')!, 100 / 3);
    close(pct.get('s1')!, 100 * 0.5 / 3);
    close(pct.get('s2')!, 100 * 0.5 / 3);
    close(r.rows.reduce((s, x) => s + x.pctAfter, 0), 100);
  });
});

describe('secondary sales with pro rata, pay-to-play and later rounds', () => {
  it('the seller pro rata in the same round is on the shares held entering the round', () => {
    // Founders (6M shares, proRataPct 100) sell 1M at the round price. Pro rata share 6M/9M = 66.6667% of the 2M
    // round = 1,333,333.33, buying 3,000,000 shares at 4/9; the new investors put in 666,666.67 for 1,500,000.
    const r = computeCapTable(
      roundA({
        holders: [{ ...holders()[0]!, proRataPct: 100 }, holders()[1]!],
        secondaries: [sale({ seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird' } })],
      }),
    );
    expect(r.proRata).toHaveLength(1);
    const take = r.proRata[0]!;
    close(take.sharePct, 100 * 6 / 9);
    close(take.amount, 4_000_000 / 3);
    close(take.shares, 3_000_000);
    close(r.totalAfter, 13_500_000);
    const row = (id: string) => r.rows.find((x) => x.id === id)!;
    close(row('f').sharesAfter, 5_000_000);
    close(row('pro-rata:f').sharesAfter, 3_000_000);
    close(row('new-investors').sharesAfter, 1_500_000);
    close(row('new-investors').invested, 2_000_000 / 3);
  });

  it('a holder converted by pay-to-play sells common shares; no preference comes back', () => {
    const r = computeCapTable(
      roundA({
        round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: {} },
        secondaries: [sale({ seller: 'seed', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Buyer B' } })],
      }),
    );
    expect(r.payToPlay[0]).toMatchObject({ id: 'seed', action: 'converted', convertedTo: 'common' });
    const o = r.secondarySales[0]!;
    expect(o.preferred).toBeUndefined();
    expect(o.sellerPreferredAfter).toBeUndefined();
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 2_000_000);
    close(o.sellerSharesAfter, 2_000_000);
    close(o.sellerPctAfter, 100 * 2 / 13.5);
  });

  it('the buyer is carried into later rounds as a common holder', () => {
    // Series A as above, then Series B: 9M pre / 3M investment, no pool. Pre-round 13.5M shares -> price 9/13.5 =
    // 2/3; B buys 3M / (2/3) = 4,500,000 shares; total 18M. Founders 5/18 = 27.7778%, Early bird 1/18 = 5.5556%,
    // Seed 3/18 = 16.6667%, A 4.5/18 = 25%, B 4.5/18 = 25%.
    const path = computeRoundPath(
      roundA({
        secondaries: [sale({ seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird' } })],
        laterRounds: [{ name: 'Series B', investor: 'B fund', preMoney: 9_000_000, investment: 3_000_000 }],
      }),
    );
    expect(path.results).toHaveLength(2);
    expect(path.results[1]!.roundName).toBe('Series B');
    close(path.results[1]!.pricePerShare!, 2 / 3);
    close(path.results[1]!.totalAfter, 18_000_000);
    const last = new Map(path.stages[2]!.holders.map((h) => [h.id, h]));
    close(last.get('f')!.pct, 100 * 5 / 18);
    close(last.get('secondary-1')!.pct, 100 / 18);
    close(last.get('seed')!.pct, 100 * 3 / 18);
    close(last.get('round-1')!.pct, 100 * 4.5 / 18);
    close(last.get('round-2')!.pct, 100 * 4.5 / 18);
    // Stage after Series A: Founders 5/13.5 = 37.0370%, Early bird 1/13.5 = 7.4074%.
    const afterA = new Map(path.stages[1]!.holders.map((h) => [h.id, h]));
    close(afterA.get('f')!.pct, 100 * 5 / 13.5);
    close(afterA.get('secondary-1')!.pct, 100 / 13.5);
    // The path rows: the buyer is not on the table today.
    const rows = new Map(pathRows(path).map((row) => [row.id, row.pcts]));
    expect(rows.get('secondary-1')![0]).toBeNull();
    close(rows.get('secondary-1')![1]!, 100 / 13.5);
    close(rows.get('secondary-1')![2]!, 100 / 18);
    expect(path.insights).toContain('Founders: 66.7% today → 37% after Series A → 27.8% after Series B.');
  });

  it('a preferred seller keeps its smaller preference into later rounds, and so does the buyer', () => {
    // Seed fund sells 1M Seed preferred to Buyer B; then Series B 9M pre / 3M (as above, total 18M).
    // After the B: Seed fund 2M shares with 2M invested, Buyer B 1M shares with 1M invested (same series, 3M
    // preference together); A 4.5M shares, 2M invested; B 4.5M shares, 3M invested; Founders 6M common.
    // Exit at 15M: the Seed series takes its 3M preference (2.5M as converted); A and B convert (as converted 3.75M
    // each > 2M / 3M): 12M left over 6M common + 4.5M + 4.5M = 15M shares -> 0.80 a share: Founders 4.8M, A 3.6M,
    // B fund 3.6M; Seed fund 2M, Buyer B 1M.
    const path = computeRoundPath(
      roundA({
        secondaries: [sale({ seller: 'seed', shares: 1_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer B' } })],
        laterRounds: [{ name: 'Series B', investor: 'B fund', preMoney: 9_000_000, investment: 3_000_000 }],
      }),
    );
    const final = path.final;
    close(final.totalAfter, 18_000_000);
    close(exitWaterfall(final, 15_000_000, { breakpoints: false }).totalPreference, 8_000_000);
    const w = exitWaterfall(final, 15_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p]));
    close(pay.get('seed')!.payout, 2_000_000);
    expect(pay.get('seed')!.takes).toBe('preference');
    close(pay.get('secondary-1')!.payout, 1_000_000);
    expect(pay.get('secondary-1')!.takes).toBe('preference');
    close(pay.get('f')!.payout, 4_800_000);
    close(pay.get('round-1')!.payout, 3_600_000);
    close(pay.get('new-investors')!.payout, 3_600_000);
    close(w.payouts.reduce((s, p) => s + p.payout, 0), 15_000_000);
  });

  it('a preferred buyer that resells part keeps only what is left into later rounds', () => {
    // Seed fund sells 1M Seed preferred to Buyer B (invested 1M, row secondary-1); Buyer B sells 400,000 of them
    // to Buyer C at $0.40 (row secondary-2, invested 400,000). Seed fund 2M shares invested 2M; series Seed stays
    // 3M invested / 3M shares. Then Series B 9M pre / 3M (total 18M). Exit at 6M: preferences 8M (Seed 3M, A 2M,
    // B 3M) exceed 6M, so every series takes 6/8 = 0.75 of its preference: Seed series 2.25M (Seed fund 1.5M,
    // Buyer B 0.45M, Buyer C 0.3M), A 1.5M, B fund 2.25M.
    const path = computeRoundPath(
      roundA({
        secondaries: [
          sale({ seller: 'seed', shares: 1_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer B' } }),
          sale({ seller: 'secondary-1', shares: 400_000, pricePerShare: 0.4, buyer: { name: 'Buyer C' } }),
        ],
        laterRounds: [{ name: 'Series B', investor: 'B fund', preMoney: 9_000_000, investment: 3_000_000 }],
      }),
    );
    const final = path.final;
    close(final.totalAfter, 18_000_000);
    close(exitWaterfall(final, 6_000_000, { breakpoints: false }).totalPreference, 8_000_000);
    const w = exitWaterfall(final, 6_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p]));
    close(pay.get('seed')!.payout, 1_500_000);
    close(pay.get('secondary-1')!.payout, 450_000);
    close(pay.get('secondary-2')!.payout, 300_000);
    close(pay.get('round-1')!.payout, 1_500_000);
    close(pay.get('new-investors')!.payout, 2_250_000);
    close(pay.get('f')!.payout, 0);
    close(w.payouts.reduce((s, p) => s + p.payout, 0), 6_000_000);
  });
});

describe('pay-to-play outcomes when the holder also sells shares at the close (QA round 23)', () => {
  // Base A (Series A 4M pre / 2M, price 4/9, total 13.5M) with a pay-to-play provision. Seed fund sells
  // 1,000,000 of its 3,000,000 shares at $0.50 to Buyer. The conversion comes first (the buyer holds the class
  // the seller has after it), so the outcome describes the holder's remaining 2,000,000 shares: ownership and
  // preference after the sale agree with the ownership rows and the Secondary sales table.
  const sell1 = sale({ seller: 'seed', shares: 1_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer' } });

  it('converted to common: 2M shares left (14.81%), preference $3M -> $0; the buyer holds 1M common', () => {
    const r = computeCapTable(roundA({ round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: {} }, secondaries: [sell1] }));
    const o = r.payToPlay[0]!;
    expect(o).toMatchObject({ id: 'seed', action: 'converted', convertedTo: 'common' });
    expect(o.preferredAfter).toBeUndefined();
    close(o.shares, 2_000_000);
    close(o.pctAfter, (100 * 2) / 13.5);
    close(o.preferenceBefore, 3_000_000);
    close(o.preferenceAfter, 0);
    close(r.rows.find((x) => x.id === 'seed')!.pctAfter, o.pctAfter);
    const ss = r.secondarySales[0]!;
    expect(ss.preferred).toBeUndefined();
    expect(ss.sellerPreferredAfter).toBeUndefined();
    close(ss.sellerPctBefore, (100 * 3) / 13.5);
    close(ss.sellerPctAfter, o.pctAfter);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 2_000_000);
    expect(r.insights.join('\n')).toContain('Seed fund does not participate in Series A\'s pay-to-play: its Seed preferred (2,000,000 shares) converts to common stock, giving up its $3M liquidation preference. It owns 14.8% after the round.');
  });

  it('participant: keeps 2M invested + buys its pro rata ($666,667); preference $3M -> $2.67M, ownership 25.93%', () => {
    // Seed fund's pro rata is on the 3M shares it held entering the round: 3/9 x 2M = 666,666.67 at 4/9 =
    // 1,500,000 shares. After the sale Seed fund has 2M shares + the 1.5M pro-rata shares = 3.5M / 13.5M = 25.9259%.
    // Its preference: 1x x 2M kept + 1x x 666,666.67 pro rata = 2,666,666.67.
    const r = computeCapTable(roundA({ round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: ['seed'] } }, secondaries: [sell1] }));
    const o = r.payToPlay[0]!;
    expect(o).toMatchObject({ id: 'seed', action: 'participated' });
    close(o.shares, 2_000_000);
    close(o.pctAfter, (100 * 3.5) / 13.5);
    close(o.preferenceBefore, 3_000_000);
    close(o.preferenceAfter, 2_000_000 + 2_000_000 / 3);
    expect(o.preferredAfter).toEqual({ invested: 2_000_000, series: 'Seed' });
    close(r.proRata[0]!.shares, 1_500_000);
    const ss = r.secondarySales[0]!;
    expect(ss.preferred).toEqual({ invested: 1_000_000, series: 'Seed' });
    expect(ss.sellerPreferredAfter).toEqual({ invested: 2_000_000, series: 'Seed' });
    // Exit at 8M: the Seed series (Seed fund 2M + Buyer 1M, 3M preference) takes its preference; the round
    // series (pro-rata 1.5M + new investors 3M, 2M preference, 4.5M shares) converts above 6M and shares the 5M
    // left with the 6M common: 4.5/10.5 x 5M = 2,142,857.14 to the round series.
    const w = exitWaterfall(r, 8_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p.payout]));
    close(pay.get('seed')!, 2_000_000);
    close(pay.get('secondary-1')!, 1_000_000);
    close(pay.get('pro-rata:seed')!, (1.5 / 4.5) * (4.5 / 10.5) * 5_000_000);
    close(pay.get('new-investors')!, (3 / 4.5) * (4.5 / 10.5) * 5_000_000);
    close(pay.get('f')!, (6 / 10.5) * 5_000_000);
    close(w.totalPreference, 5_000_000);
  });

  it('converted to a 0.5x Shadow series: preference $3M -> $1M (2M kept; the buyer holds 1M invested as Shadow)', () => {
    const r = computeCapTable(roundA({ round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 } } }, secondaries: [sell1] }));
    const o = r.payToPlay[0]!;
    expect(o).toMatchObject({ action: 'converted', convertedTo: 'lesser', convertedName: 'Shadow' });
    close(o.shares, 2_000_000);
    close(o.pctAfter, (100 * 2) / 13.5);
    close(o.preferenceBefore, 3_000_000);
    close(o.preferenceAfter, 1_000_000);
    expect(o.preferredAfter).toEqual({ invested: 2_000_000, series: 'Shadow', multiple: 0.5 });
    expect(r.secondarySales[0]!.preferred).toEqual({ invested: 1_000_000, series: 'Shadow', multiple: 0.5 });
    expect(r.secondarySales[0]!.sellerPreferredAfter).toEqual({ invested: 2_000_000, series: 'Shadow', multiple: 0.5 });
    // Total preference unchanged: Shadow 0.5 x (2M + 1M) = 1.5M + the Series A's 2M = 3.5M.
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 3_500_000);
    expect(r.insights.join('\n')).toContain('giving up its $3M liquidation preference for $1M.');
  });

  it('a converted holder that sells every share holds nothing: shares 0, ownership 0%, preference $0', () => {
    const r = computeCapTable(roundA({ round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: {} }, secondaries: [sale({ seller: 'seed', shares: 3_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer' } })] }));
    const o = r.payToPlay[0]!;
    close(o.shares, 0);
    close(o.pctAfter, 0);
    close(o.preferenceBefore, 3_000_000);
    close(o.preferenceAfter, 0);
    expect(o.preferredAfter).toBeUndefined();
    expect(r.secondarySales[0]!.preferred).toBeUndefined();
    close(r.secondarySales[0]!.sellerPctAfter, 0);
    expect(r.insights.join('\n')).toContain('its Seed preferred (all its shares are sold in a secondary sale at the close) converts to common stock, giving up its $3M liquidation preference. It owns 0% after the round.');
  });

  it('the dilution path compares with and without pay-to-play on the same post-sale holding', () => {
    // Seed fund has its own pro-rata right of 50%. With pay-to-play it buys 100% of its pro rata share:
    // 666,666.67 (1,500,000 shares); without, 50%: 333,333.33 (750,000 shares). Both include the 2M shares left
    // after the sale: 3.5M / 13.5M = 25.9259% with, 2.75M / 13.5M = 20.3704% without. Preferences: 2.6667M with
    // (2M kept + 666,667 pro rata), 2.3333M without (the 2M Seed preferred left after the sale + 333,333 pro rata).
    const path = computeRoundPath(
      roundA({
        holders: [{ ...holders()[0]! }, { ...holders()[1]!, proRataPct: 50 }],
        round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: ['seed'] } },
        secondaries: [sell1],
      }),
    );
    const pr = path.payToPlay[0]!;
    const h = pr.holders[0]!;
    close(pr.totalPreference, 5_000_000);
    close(pr.totalPreferenceWithout, 5_000_000);
    close(h.pctAfter, (100 * 3.5) / 13.5);
    close(h.pctAfterWithout, (100 * 2.75) / 13.5);
    close(h.preferenceAfter, 2_000_000 + 2_000_000 / 3);
    close(h.preferenceAfterWithout, 2_000_000 + 1_000_000 / 3);
    expect(path.insights.join('\n')).toContain('Series A pay-to-play: Seed fund participates and buys its pro rata share, keeping its Seed preference and owning 25.9% against 20.4% without pay-to-play.');
  });
});
