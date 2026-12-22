/**
 * Pay-to-play in a down round (2026-12-22), checked by hand.
 *
 * A priced round may carry a pay-to-play provision: an existing preferred holder that does not participate in
 * the round (is not in `participating`) and whose series is priced down (the round price is below its own price
 * per share, invested / shares) converts to common stock (default) or to a defined lesser series. Its shares do
 * not change (same ownership, no change to the round price); its liquidation preference goes, or shrinks.
 * A holder listed in `participating` keeps its preferred and buys its full pro rata share of the round.
 *
 * Base company for the round cases (Series A is `round`):
 * - Founders 6,000,000 common; Seed fund 3,000,000 preferred, invested 3,000,000 (1.00 a share), series "Seed".
 * - Series A: pre-money 4,000,000, investment 2,000,000. Pre-round 9,000,000 shares -> price 4/9 = 0.444444.
 *   New shares 2M / (4/9) = 4,500,000; total after 13,500,000. Founders 6/13.5 = 44.4444%, Seed 3/13.5 = 22.2222%,
 *   new investor 4.5/13.5 = 33.3333%. Without pay-to-play preferences are Seed 3,000,000 + Series A 2,000,000 = 5M.
 * - Seed participates: pro rata share 3M/9M = 33.333% of 2M = 666,666.67; shares bought 666,666.67 / (4/9) =
 *   1,500,000; the new investor puts in 1,333,333.33 and buys 3,000,000 shares. Seed owns (3M + 1.5M)/13.5M =
 *   33.3333%; its preference is 3M + 666,666.67 = 3,666,666.67; total preferences 5M.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, exitWaterfall, type CapTableInput, type PricedRound, type RoundPathInput } from '../src/index';

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};

const holders = (): NonNullable<CapTableInput['holders']> => [
  { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
  { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
];
const roundA = (payToPlay?: PricedRound['payToPlay']): CapTableInput => ({
  holders: holders(),
  round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, ...(payToPlay !== undefined ? { payToPlay } : {}) },
});

describe('pay-to-play in a priced round, hand-computed', () => {
  it('without the provision nothing changes: Seed keeps its preference and buys nothing', () => {
    const r = computeCapTable(roundA());
    close(r.pricePerShare!, 4 / 9);
    close(r.totalAfter, 13_500_000);
    expect(r.payToPlay).toEqual([]);
    const seed = r.rows.find((x) => x.id === 'seed')!;
    close(seed.pctAfter, 100 / 4.5);
    close(r.proRata.length, 0);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 5_000_000);
  });

  it('non-participant converts to common: same shares, preference gone, no money in', () => {
    // payToPlay: {} = no holder participates.
    const r = computeCapTable(roundA({}));
    close(r.pricePerShare!, 4 / 9);
    close(r.totalAfter, 13_500_000);
    expect(r.proRata).toEqual([]);
    expect(r.payToPlay).toHaveLength(1);
    const o = r.payToPlay[0]!;
    expect(o).toMatchObject({ id: 'seed', name: 'Seed fund', series: 'Seed', action: 'converted', convertedTo: 'common', convertedName: null });
    expect(o.preferredAfter).toBeUndefined();
    close(o.shares, 3_000_000);
    close(o.pctAfter, 100 * 3 / 13.5);
    close(o.preferenceBefore, 3_000_000);
    expect(o.preferenceAfter).toBe(0);
    // Ownership is unchanged by the conversion; only the preference goes (5M -> 2M: Series A alone).
    const seedRow = r.rows.find((x) => x.id === 'seed')!;
    close(seedRow.sharesAfter, 3_000_000);
    close(seedRow.pctAfter, 100 * 3 / 13.5);
    close(r.founderPctAfter, 100 * 6 / 13.5);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 2_000_000);
    // Exit at 4M: Series A takes its 2M preference; the remaining 2M goes to common (founders 6M + Seed 3M).
    const w = exitWaterfall(r, 4_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.name, p]));
    close(pay.get('Seed fund')!.payout, (3 / 9) * 2_000_000);
    expect(pay.get('Seed fund')!.takes).toBe('common');
    close(pay.get('Founders')!.payout, (6 / 9) * 2_000_000);
    close(pay.get('A fund (Series A)')!.payout, 2_000_000);
    // The insight says what happened.
    expect(r.insights.some((i) => i.includes('does not participate') && i.includes('does not participate in Series A'))).toBe(true);
  });

  it('participant keeps its preference and buys its full pro rata share of the round', () => {
    const r = computeCapTable(roundA({ participating: ['seed'] }));
    const o = r.payToPlay[0]!;
    expect(o).toMatchObject({ id: 'seed', action: 'participated', convertedTo: null });
    close(o.preferenceBefore, 3_000_000);
    // 3M invested + 1x on the 666,666.67 it puts in.
    close(o.preferenceAfter, 3_666_666.67, 1e-8);
    close(o.pctAfter, 100 * 4.5 / 13.5);
    expect(r.proRata).toHaveLength(1);
    const take = r.proRata[0]!;
    close(take.sharePct, 100 / 3);
    close(take.amount, 2_000_000 / 3);
    close(take.shares, 1_500_000);
    expect(take.id).toBe('pro-rata:seed');
    const lead = r.rows.find((x) => x.kind === 'new-investor')!;
    close(lead.invested, 4_000_000 / 3);
    close(lead.sharesAfter, 3_000_000);
    close(lead.pctAfter, 100 * 3 / 13.5);
    close(r.totalAfter, 13_500_000);
    close(r.founderPctAfter, 100 * 6 / 13.5);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 5_000_000);
    // At a 20M exit everyone converts: Seed (holder + its pro-rata shares) has 4.5M shares = 6.667M, the new
    // investor 3M shares = 4.444M (at 10M Seed would still take its 3M preference instead).
    const w = exitWaterfall(r, 20_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p.payout]));
    close(pay.get('seed')! + pay.get('pro-rata:seed')!, 20_000_000 * 4.5 / 13.5);
    close(pay.get('new-investors')!, 20_000_000 * 3 / 13.5);
    expect(r.insights.some((i) => i.includes('participates in Series A'))).toBe(true);
  });

  it('a defined lesser series: Seed converts to a 0.5x shadow series (preference 1.5M, total 3.5M)', () => {
    const r = computeCapTable(roundA({ convertTo: { name: 'Shadow', multiple: 0.5 } }));
    const o = r.payToPlay[0]!;
    expect(o).toMatchObject({ id: 'seed', action: 'converted', convertedTo: 'lesser', convertedName: 'Shadow' });
    expect(o.preferredAfter).toMatchObject({ invested: 3_000_000, series: 'Shadow', multiple: 0.5 });
    close(o.preferenceBefore, 3_000_000);
    close(o.preferenceAfter, 1_500_000);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 3_500_000);
    // Exit at 4M: Shadow takes 1.5M and Series A 2M (both keep their preference); the 0.5M left is common (founders).
    const w = exitWaterfall(r, 4_000_000, { breakpoints: false });
    const pay = new Map(w.payouts.map((p) => [p.id, p]));
    close(pay.get('seed')!.payout, 1_500_000);
    expect(pay.get('seed')!.takes).toBe('preference');
    close(pay.get('new-investors')!.payout, 2_000_000);
    close(pay.get('f')!.payout, 500_000);
  });

  it('applies only to the series named (case-insensitive); an unmatched scope changes nothing and warns', () => {
    const other = computeCapTable(roundA({ appliesTo: ['Series B'] }));
    expect(other.payToPlay).toEqual([]);
    close(exitWaterfall(other, 0, { breakpoints: false }).totalPreference, 5_000_000);
    expect(other.warnings.some((w) => w.includes('no existing preferred holder is in scope'))).toBe(true);
    const seed = computeCapTable(roundA({ appliesTo: ['seed'] }));
    expect(seed.payToPlay[0]).toMatchObject({ id: 'seed', action: 'converted' });
  });

  it('an up round converts nobody: the holder is in scope, unchanged, and keeps its preference', () => {
    // Series A at 9M pre / 1M invested: price 9M / 9M = 1.00, not below Seed's 1.00 a share.
    const r = computeCapTable({ holders: holders(), round: { name: 'Series A', investor: 'A fund', preMoney: 9_000_000, investment: 1_000_000, payToPlay: {} } });
    expect(r.payToPlay).toHaveLength(1);
    expect(r.payToPlay[0]).toMatchObject({ id: 'seed', action: 'unchanged', convertedTo: null });
    close(r.payToPlay[0]!.preferenceAfter, 3_000_000);
    close(exitWaterfall(r, 0, { breakpoints: false }).totalPreference, 4_000_000);
    expect(r.warnings.some((w) => w.includes('not priced below'))).toBe(true);
  });

  it('names an unknown participating id in a warning; participating overrides a down round', () => {
    const r = computeCapTable(roundA({ participating: ['seed', 'nope'] }));
    expect(r.warnings.some((w) => w.includes('payToPlay.participating names "nope"'))).toBe(true);
    expect(r.payToPlay[0]).toMatchObject({ id: 'seed', action: 'participated' });
  });

  it('refuses what it cannot read', () => {
    const bad = (payToPlay: unknown) => () => computeCapTable(roundA(payToPlay as PricedRound['payToPlay']));
    expect(bad('yes')).toThrow('payToPlay must be an object.');
    expect(bad({ participating: 'seed' })).toThrow('payToPlay.participating must be a list of names (holder ids).');
    expect(bad({ appliesTo: 'Seed' })).toThrow('payToPlay.appliesTo must be a list of names (series names).');
    expect(bad({ convertTo: 'shadow' })).toThrow("payToPlay.convertTo must be 'common' or an object of lesser-series terms.");
    expect(bad({ convertTo: { multiple: -1 } })).toThrow('payToPlay.convertTo.multiple must be 0 or more.');
    expect(bad({ convertTo: { participating: 'yes' } })).toThrow('payToPlay.convertTo.participating must be true or false.');
  });
});

describe('pay-to-play through the dilution path, hand-computed', () => {
  /**
   * Founders 9,000,000 common. Seed: 9M pre / 3M invested -> price 1.00, 3M new shares, total 12M (Seed 25%).
   * Series A (later round): 3M pre / 1M invested -> price 3M / 12M = 0.25; new shares 4M; total 16M.
   * Seed (3M shares, 1.00 a share) is priced down.
   */
  const path = (p2p: PricedRound['payToPlay']): RoundPathInput => ({
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    round: { name: 'Seed', investor: 'Seed fund', preMoney: 9_000_000, investment: 3_000_000 },
    laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000, ...(p2p !== undefined ? { payToPlay: p2p } : {}) }],
  });

  it('non-participant converts to common: ownership unchanged, exit waterfall changes', () => {
    const withP2P = computeRoundPath(path({}));
    const a = withP2P.results[1]!;
    close(a.pricePerShare!, 0.25);
    close(a.totalAfter, 16_000_000);
    close(a.founderPctAfter, 56.25);
    close(a.rows.find((x) => x.id === 'round-1')!.pctAfter, 18.75);
    const pr = withP2P.payToPlay[0]!;
    expect(pr.roundName).toBe('Series A');
    close(pr.totalPreference, 1_000_000);
    close(pr.totalPreferenceWithout, 4_000_000);
    close(pr.founderPctAfter, 56.25);
    close(pr.founderPctAfterWithout, 56.25);
    close(pr.existingPctAfter, 75);
    close(pr.existingPctAfterWithout, 75);
    const h = pr.holders[0]!;
    expect(h).toMatchObject({ id: 'round-1', name: 'Seed fund (Seed)', action: 'converted', convertedTo: 'common' });
    close(h.pctAfter, 18.75);
    close(h.pctAfterWithout, 18.75);
    close(h.preferenceBefore, 3_000_000);
    expect(h.preferenceAfter).toBe(0);
    close(h.preferenceAfterWithout, 3_000_000);
    // Exit at 2M after Series A: A takes its 1M; the 1M left goes to common (founders 9M + Seed 3M shares).
    const out = new Map(exitWaterfall(withP2P.final, 2_000_000, { breakpoints: false }).payouts.map((p) => [p.id, p.payout]));
    close(out.get('new-investors')!, 1_000_000);
    close(out.get('f')!, 750_000);
    close(out.get('round-1')!, 250_000);
    // Without pay-to-play: preferences 4M > 2M, pari passu: Seed 1.5M, A 0.5M, founders 0.
    expect(withP2P.finalWithoutPayToPlay).not.toBeNull();
    const without = new Map(exitWaterfall(withP2P.finalWithoutPayToPlay!, 2_000_000, { breakpoints: false }).payouts.map((p) => [p.id, p.payout]));
    close(without.get('round-1')!, 1_500_000);
    close(without.get('new-investors')!, 500_000);
    expect(without.get('f') ?? 0).toBe(0);
    expect(withP2P.insights.some((i) => i.includes('Series A pay-to-play'))).toBe(true);
    expect(withP2P.warnings.some((w) => w.includes('down round') && w.includes('Pay-to-play'))).toBe(true);
    // Default: no provision, same ownership and the old waterfall.
    const plain = computeRoundPath(path(undefined));
    expect(plain.payToPlay).toEqual([]);
    expect(plain.finalWithoutPayToPlay).toBeNull();
    close(exitWaterfall(plain.final, 0, { breakpoints: false }).totalPreference, 4_000_000);
  });

  it('participant buys its pro rata share: 25% of 1M = 250,000 at 0.25 = 1,000,000 shares', () => {
    const p = computeRoundPath(path({ participating: ['round-1'] }));
    const a = p.results[1]!;
    close(a.pricePerShare!, 0.25);
    close(a.totalAfter, 16_000_000);
    const take = a.proRata[0]!;
    expect(take.group).toBe('round-1');
    close(take.amount, 250_000);
    close(take.shares, 1_000_000);
    const lead = a.rows.find((x) => x.kind === 'new-investor')!;
    close(lead.invested, 750_000);
    close(lead.sharesAfter, 3_000_000);
    close(lead.pctAfter, 18.75);
    close(a.founderPctAfter, 56.25);
    const pr = p.payToPlay[0]!;
    close(pr.totalPreference, 4_000_000); // Seed 3M + 250k bought at the round price + A 750k
    close(pr.totalPreferenceWithout, 4_000_000);
    const h = pr.holders[0]!;
    expect(h).toMatchObject({ id: 'round-1', action: 'participated' });
    close(h.pctAfter, 25); // 3M + 1M of 16M
    close(h.pctAfterWithout, 18.75);
    close(h.preferenceAfter, 3_250_000);
    close(h.preferenceAfterWithout, 3_000_000);
  });

  it('a converted holder with its own pro-rata right: ownership is unchanged (25% against 25%), not 25% against 29.2% (QA round 23)', () => {
    // Founders 6M; Seed fund 3M preferred at 1.00 with a 50% pro-rata right. Seed round 6M pre / 2M: price 2/3.
    // Seed fund's own pro-rata purchase: 3/9 x 2M x 50% = 333,333.33 at 2/3 = 500,000 shares; the new investors
    // put in 1,666,666.67 for 2,500,000 shares; total 12M. Converting to common changes no shares: Seed fund owns
    // 3M / 12M = 25% with and without pay-to-play (its 500,000 pro-rata shares are a separate row either way).
    const p = computeRoundPath({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' }, proRataPct: 50 },
      ],
      round: { name: 'Seed', investor: 'New investors', preMoney: 6_000_000, investment: 2_000_000, payToPlay: {} },
    });
    const r = p.results[0]!;
    close(r.totalAfter, 12_000_000);
    close(r.proRata[0]!.shares, 500_000);
    close(r.payToPlay[0]!.pctAfter, 25);
    const h = p.payToPlay[0]!.holders[0]!;
    close(h.pctAfter, 25);
    close(h.pctAfterWithout, 25);
    close(h.preferenceAfter, 0);
    close(h.preferenceAfterWithout, 3_000_000);
    expect(p.insights.join('\n')).toContain('it owns 25% against 25% without pay-to-play.');
  });

  it('a converted holder stays common (or lesser) in later rounds', () => {
    const p = computeRoundPath({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 9_000_000, investment: 3_000_000 },
      laterRounds: [
        { name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 } } },
        // Series B: 4M pre / 4M invested -> price 4M / 16M = 0.25, 16M new shares, total 32M.
        { name: 'Series B', investor: 'B fund', preMoney: 4_000_000, investment: 4_000_000 },
      ],
    });
    const b = p.results[2]!;
    expect(b.payToPlay).toEqual([]);
    close(b.pricePerShare!, 0.25);
    close(b.totalAfter, 32_000_000);
    // Seed's shares are the Shadow series: a 0.5x preference on 3M = 1.5M, still there in Series B.
    const seedExit = b.exit.find((x) => x.id === 'round-1')!;
    close(seedExit.invested, 3_000_000);
    close(seedExit.terms.multiple, 0.5);
    expect(seedExit.series).not.toBeNull();
    // Series B has no provision: preferences after it are Shadow 1.5M + A 1M + B 4M = 6.5M.
    close(exitWaterfall(b, 0, { breakpoints: false }).totalPreference, 6_500_000);
  });

  it('pay-to-play on the priced round itself is reported too (with vs without)', () => {
    const input: RoundPathInput = {
      holders: holders(),
      round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: {} },
    };
    const p = computeRoundPath(input);
    expect(p.payToPlay).toHaveLength(1);
    expect(p.payToPlay[0]!.roundName).toBe('Series A');
    close(p.payToPlay[0]!.totalPreference, 2_000_000);
    close(p.payToPlay[0]!.totalPreferenceWithout, 5_000_000);
    close(exitWaterfall(p.finalWithoutPayToPlay!, 0, { breakpoints: false }).totalPreference, 5_000_000);
  });
});
