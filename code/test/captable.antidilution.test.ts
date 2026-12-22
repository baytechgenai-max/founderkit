/**
 * Anti-dilution on a convertible note's conversion price and an MFN clause (2026-12-22), checked by hand.
 *
 * A note converts in the priced round at the lowest of its cap price, discount price and round price, so that
 * round can never price below its conversion price. Anti-dilution bites at a LATER priced round (`laterRounds`)
 * priced below the note's conversion price:
 * - none (default): shares unchanged;
 * - broad-based weighted average: CP' = CP x (A + B) / (A + C), A = fully diluted pre-round capitalization
 *   including the option pool (after its top-up) and all outstanding convertibles, B = investment / CP,
 *   C = investment / round price;
 * - narrow-based weighted average: the same formula with A = issued shares only (no granted options, no
 *   unissued pool, no top-up);
 * - full ratchet: CP' = the round price.
 * New note shares = amount / CP'. The extra shares are issued before the round's new money, so they dilute
 * existing holders and not the new investor; the round price is solved with them in the pre-money.
 *
 * MFN: a note with `mfn: true` converts on the lowest price of any LATER note in the list (by issueDate, or
 * list order when either date is missing): the lowest cap and the highest discount among those notes.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, type AntiDilution, type CapTableInput, type RoundPathInput } from '../src/index';

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};

/**
 * The base company for the anti-dilution cases (no pool target, so no top-up in either round):
 * Founders 9,000,000; granted options 1,000,000; unissued pool 1,000,000: shares before Seed S = 11,000,000.
 * Note: principal 500,000, 0% interest, cap 5,500,000: cap price 5,500,000 / 11,000,000 = 0.50, so the note
 * converts into 500,000 / 0.50 = 1,000,000 shares.
 * Seed: 12,000,000 pre / 3,000,000 invested. Price 12M / (11M + 1M) = 1.00; new shares 3,000,000; total 15,000,000.
 *   Holders after Seed: founders 9M, options 1M, pool 1M, note 1M, Seed fund 3M.
 * Series A: 3,000,000 pre / 1,000,000 invested, priced BELOW the note's 0.50 conversion price.
 *   Without anti-dilution: price 3M / 15M = 0.20; new shares 5M; total 20M.
 *   Note 1M = 5%; founders 9M = 45%; existing holders (everyone before the round: founders + options + pool +
 *   Seed fund = 14M) = 70%.
 */
const base = (antiDilution?: AntiDilution): RoundPathInput => ({
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
  optionsGranted: 1_000_000,
  optionPoolAvailable: 1_000_000,
  notes: [{ id: 'n', investor: 'Angel note', principal: 500_000, cap: 5_500_000, ...(antiDilution !== undefined ? { antiDilution } : {}) }],
  round: { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000 },
  laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000 }],
});

describe('anti-dilution on a convertible note, hand-computed', () => {
  it('none (the default) leaves the note alone in a later down round', () => {
    const path = computeRoundPath(base());
    expect(path.stages.map((s) => s.label)).toEqual(['Today', 'Seed', 'Series A']);
    const a = path.results[1]!;
    close(a.pricePerShare!, 0.2);
    close(a.totalAfter, 20_000_000);
    const noteRow = a.rows.find((r) => r.id === 'n')!;
    close(noteRow.sharesAfter, 1_000_000);
    close(noteRow.pctAfter, 5);
    close(a.founderPctAfter, 45);
    expect(a.antiDilution).toEqual([]);
    expect(path.antiDilution).toEqual([]);
    expect(path.warnings.some((w) => w.includes('down round'))).toBe(true);
    // An explicit 'none' and an omitted field are the same numbers.
    expect(computeRoundPath(base('none')).stages).toEqual(path.stages);
  });

  it('full ratchet: the conversion price falls to the Series A price (5/28)', () => {
    // CP' = p, the Series A price. With x = note shares, extra = x - 1,000,000, and p = 3M / (15M + extra)
    // = 3M / (14M + x); x = 500,000 / p. So p x 14M + 500,000 = 3M: p = 2.5M / 14M = 5/28 = 0.1785714.
    // x = 500,000 x 28 / 5 = 2,800,000; extra 1,800,000. Pre-round 16,800,000; new shares 1M / (5/28) = 5,600,000;
    // total after 22,400,000. Note 2,800,000 / 22.4M = 12.5%; founders 9M / 22.4M = 40.1786%;
    // existing (14M: founders + options + pool + Seed fund) 14 / 22.4 = 62.5% against 70% without anti-dilution.
    const path = computeRoundPath(base('full-ratchet'));
    const a = path.results[1]!;
    close(a.pricePerShare!, 5 / 28);
    close(a.totalAfter, 22_400_000);
    const adj = a.antiDilution[0]!;
    expect(adj).toMatchObject({ id: 'n', name: 'Angel note', type: 'full-ratchet' });
    close(adj.conversionPriceBefore, 0.5);
    close(adj.conversionPriceAfter, 5 / 28);
    close(adj.sharesBefore, 1_000_000);
    close(adj.sharesAfter, 2_800_000);
    close(adj.extraShares, 1_800_000);
    close(adj.pctAfter, 12.5);
    expect(adj.a).toBeNull();
    expect(adj.b).toBeNull();
    expect(adj.c).toBeNull();
    const noteRow = a.rows.find((r) => r.id === 'n')!;
    close(noteRow.sharesAfter, 2_800_000);
    close(a.founderPctAfter, (9_000_000 / 22_400_000) * 100);

    const round = path.antiDilution[0]!;
    expect(round.roundName).toBe('Series A');
    close(round.pricePerShare, 5 / 28);
    close(round.pricePerShareWithout, 0.2);
    close(round.totalAfter, 22_400_000);
    close(round.totalAfterWithout, 20_000_000);
    close(round.founderPctAfter, (9_000_000 / 22_400_000) * 100);
    close(round.founderPctAfterWithout, 45);
    close(round.existingPctAfter, (14_000_000 / 22_400_000) * 100);
    close(round.existingPctAfterWithout, 70);
    close(round.adjustments[0]!.pctAfterWithout, 5);
    // Said in the text the model reads.
    expect(path.insights.join(' ')).toMatch(/full ratchet/i);
    expect(path.insights.join(' ')).toContain('Angel note');
  });

  it('broad-based weighted average: A = 15,000,000 (pool and convertibles in it), CP = 25/59', () => {
    // A = fully diluted pre-round capitalization = 15,000,000 (founders 9M + options 1M + pool 1M + note 1M +
    // Seed fund 3M; no SAFEs or notes convert in the Series A). B = 1M / 0.5 = 2,000,000. C = 1M / p.
    // CP' = 0.5 x (15M + 2M) / (15M + 1M/p) = 8.5M / (15M + 1M/p); x = 500,000 / CP' = (15M + 1M/p) / 17.
    // p = 3M / (14M + x). Substituting: x = (15M + (14M + x)/3) / 17 -> 51x = 45M + 14M + x -> x = 59M / 50
    // = 1,180,000; extra 180,000; CP' = 500,000 / 1,180,000 = 25/59 = 0.4237288.
    // p = 3M / 15.18M = 0.1976285; new shares 1M / p = 5,060,000; total 20,240,000.
    // Founders 9 / 20.24 = 44.4664%; existing (14M) 14 / 20.24 = 69.1581%; note 1.18 / 20.24 = 5.8300% (5% without).
    const path = computeRoundPath(base('broad-based'));
    const a = path.results[1]!;
    const adj = a.antiDilution[0]!;
    expect(adj.type).toBe('broad-based');
    close(adj.a!, 15_000_000);
    close(adj.b!, 2_000_000);
    close(adj.conversionPriceAfter, 25 / 59);
    close(adj.sharesAfter, 1_180_000);
    close(adj.extraShares, 180_000);
    close(a.pricePerShare!, 3_000_000 / 15_180_000);
    close(adj.c!, 1_000_000 / a.pricePerShare!);
    close(adj.conversionPriceAfter, 0.5 * ((adj.a! + adj.b!) / (adj.a! + adj.c!)));
    close(a.totalAfter, 20_240_000);
    close(a.founderPctAfter, (9_000_000 / 20_240_000) * 100);
    close(adj.pctAfter, (1_180_000 / 20_240_000) * 100);
    const round = path.antiDilution[0]!;
    close(round.existingPctAfter, (14_000_000 / 20_240_000) * 100);
    close(round.existingPctAfterWithout, 70);
    close(round.adjustments[0]!.pctAfterWithout, 5);
    expect(path.insights.join(' ')).toMatch(/broad-based/i);
  });

  it('narrow-based weighted average: A = 13,000,000 (issued shares only), CP = 22/53', () => {
    // A = issued shares only = founders 9M + note 1M + Seed fund 3M = 13,000,000 (no options, no pool).
    // B = 2,000,000. CP' = 0.5 x (13M + 2M) / (13M + 1M/p) = 7.5M / (13M + 1M/p); x = (13M + 1M/p) / 15.
    // p = 3M / (14M + x) -> 45x = 39M + 14M + x -> x = 53M / 44 = 1,204,545.4545; extra 204,545.4545.
    // CP' = 500,000 / x = 22/53 = 0.4150943. p = 3M / (14M + 53M/44) = 44/223 = 0.1973094.
    // New shares 1M / p = 5,068,181.82; total 20,272,727.27. Founders 9M / total = 44.3946%;
    // existing (14M) 14M / total = 69.0583%; note 1,204,545.45 / total = 5.9417% (5% without).
    const path = computeRoundPath(base('narrow-based'));
    const a = path.results[1]!;
    const adj = a.antiDilution[0]!;
    expect(adj.type).toBe('narrow-based');
    close(adj.a!, 13_000_000);
    close(adj.b!, 2_000_000);
    close(adj.sharesAfter, 53_000_000 / 44);
    close(adj.extraShares, 53_000_000 / 44 - 1_000_000);
    close(adj.conversionPriceAfter, 22 / 53);
    close(a.pricePerShare!, 44 / 223);
    close(adj.c!, 1_000_000 / a.pricePerShare!);
    close(a.totalAfter, (14_000_000 + 53_000_000 / 44) * (1 + 1 / 3));
    close(a.founderPctAfter, (9_000_000 / a.totalAfter) * 100);
    close(adj.pctAfter, ((53_000_000 / 44) / a.totalAfter) * 100);
    const round = path.antiDilution[0]!;
    close(round.existingPctAfter, (14_000_000 / a.totalAfter) * 100);
    close(round.existingPctAfterWithout, 70);
    expect(path.insights.join(' ')).toMatch(/narrow-based/i);
  });

  it('the protections order the note shares none < broad < narrow < full ratchet', () => {
    const shares = (t: AntiDilution) => computeRoundPath(base(t)).results[1]!.antiDilution[0]?.sharesAfter ?? 1_000_000;
    expect(shares('none')).toBe(1_000_000);
    expect(shares('broad-based')).toBeLessThan(shares('narrow-based'));
    expect(shares('narrow-based')).toBeLessThan(shares('full-ratchet'));
    expect(shares('full-ratchet')).toBeCloseTo(2_800_000, 6);
  });

  it('a later round above the conversion price changes nothing, for every type', () => {
    // Series A at 30,000,000 pre / 5,000,000 invested: price 30M / 15M = 2.00 > 0.50: no adjustment.
    const up = (t: AntiDilution): RoundPathInput => ({
      ...base(t),
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 5_000_000 }],
    });
    const plain = computeRoundPath(up('none'));
    expect(plain.antiDilution).toEqual([]);
    expect(plain.results[1]!.antiDilution).toEqual([]);
    for (const t of ['broad-based', 'narrow-based', 'full-ratchet'] as const) {
      const p = computeRoundPath(up(t));
      expect(p.antiDilution, t).toEqual([]);
      expect(p.results[1]!.antiDilution, t).toEqual([]);
      expect(p.stages, t).toEqual(plain.stages);
      expect(p.insights, t).toEqual(plain.insights);
      expect(p.warnings, t).toEqual(plain.warnings);
    }
  });

  it('after a full-ratchet adjustment, a round above the new conversion price leaves it alone', () => {
    // Series A (3M / 1M) full-ratchets 0.50 to 5/28 = 0.17857 (2,800,000 shares). Series B at 5,600,000 pre /
    // 1,000,000: 22,400,000 shares before, price 5.6M / 22.4M = 0.25, above 5/28, so no second adjustment.
    const input: RoundPathInput = {
      ...base('full-ratchet'),
      laterRounds: [
        { name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000 },
        { name: 'Series B', investor: 'B fund', preMoney: 5_600_000, investment: 1_000_000 },
      ],
    };
    const path = computeRoundPath(input);
    expect(path.antiDilution).toHaveLength(1);
    expect(path.antiDilution[0]!.roundName).toBe('Series A');
    const b = path.results[2]!;
    expect(b.antiDilution).toEqual([]);
    close(b.pricePerShare!, 0.25);
    close(b.rows.find((r) => r.id === 'n')!.sharesAfter, 2_800_000);
    close(b.noteProtections[0]!.conversionPrice, 5 / 28);
  });
});

describe('MFN (most-favoured-nation) on a convertible note, hand-computed', () => {
  // Founders 9,000,000, no pool: S = 9,000,000. Round 12,000,000 pre / 3,000,000 invested.
  // Note A (early, MFN): 500,000, cap 10,000,000 -> cap price 10M / 9M = 1.1111.
  // Note B (later): 500,000, cap 4,500,000 -> cap price 4.5M / 9M = 0.50.
  // With its own terms A converts at its cap price 10M / 9M = 1.1111 into 450,000 shares (the round price
  // without MFN would be 12M / 9.45M = 1.2698). With MFN it takes B's cap: both notes convert at 0.50 ->
  // 1,000,000 shares each; pre-round 11,000,000; price 12M / 11M = 1.0909 > 0.50; A gains 550,000 shares.
  const round = { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000 };
  const holders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 9_000_000 }];

  it('takes the lowest cap of a later note', () => {
    const r = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'Early angel', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', mfn: true },
        { id: 'b', investor: 'Later angel', principal: 500_000, cap: 4_500_000, issueDate: '2025-06-01' },
      ],
      round,
    });
    const a = r.noteConversions.find((n) => n.id === 'a')!;
    const b = r.noteConversions.find((n) => n.id === 'b')!;
    expect(a.basis).toBe('cap');
    close(a.price!, 0.5);
    close(a.shares, 1_000_000);
    expect(a.mfn).toBe(true);
    expect(a.mfnApplied).toBe(true);
    expect(a.mfnFrom).toEqual(['b']);
    expect(b.mfn).toBe(false);
    expect(b.mfnApplied).toBe(false);
    expect(b.mfnFrom).toEqual([]);
    close(r.pricePerShare!, 12_000_000 / 11_000_000);
    expect(r.insights.join(' ')).toMatch(/MFN applies Later angel's terms/);
    // With its own terms A would convert at its cap price 10M / 9M = 1.1111 into 450,000 shares: the
    // insight gives that comparison (1,000,000 - 450,000 = 550,000 more shares).
    expect(r.insights.join(' ')).toContain('from USD 1.1111 to USD 0.5000');
    expect(r.insights.join(' ')).toContain('from 450,000 to 1,000,000 (550,000 more)');
  });

  it('takes the highest discount of a later note', () => {
    // Note A: 500,000, cap 20,000,000 (cap price 2.222, above the round price), no discount, MFN.
    // Note B (later): 500,000, no cap, 25% discount. A takes the 25% discount, so BOTH notes convert at
    // 0.75 p: N each, p = 12M / (9M + 2N) and N = 500,000 / (0.75 p) -> 9M N = 4.5e12 + 1M N -> N = 562,500;
    // p = 12M / 10,125,000 = 32/27 = 1.1851852; discount price 0.75 p = 8/9 = 0.8888889 (below cap price 2.2222).
    // Without MFN, A converts at the round price and only B at the discount: N_A = 500,000 / p,
    // N_B = 500,000 / (0.75 p), p = 12M / (9M + N_A + N_B) -> 9M p + 1,166,666.67 = 12M -> p = 1.2037037,
    // N_A = 415,384.62; with MFN A gets 562,500, 147,115 more shares.
    const r = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'Early angel', principal: 500_000, cap: 20_000_000, issueDate: '2025-01-01', mfn: true },
        { id: 'b', investor: 'Later angel', principal: 500_000, discountPct: 25, issueDate: '2025-06-01' },
      ],
      round,
    });
    const a = r.noteConversions.find((n) => n.id === 'a')!;
    expect(a.basis).toBe('discount');
    close(a.price!, 8 / 9);
    close(a.shares, 562_500);
    expect(a.mfnApplied).toBe(true);
    expect(a.mfnFrom).toEqual(['b']);
    close(r.pricePerShare!, 32 / 27);
    close(r.noteConversions.find((n) => n.id === 'b')!.shares, 562_500);
    expect(r.insights.join(' ')).toContain('from USD 1.2037 to USD 0.8889');
    expect(r.insights.join(' ')).toContain('(147,115 more)');
  });

  it('says when it changes nothing: no later note, or later notes with no better term', () => {
    // A alone with MFN: no later note.
    const alone = computeCapTable({
      holders,
      notes: [{ id: 'a', investor: 'Solo', principal: 500_000, cap: 4_500_000, mfn: true }],
      round,
    });
    expect(alone.noteConversions[0]!.mfnApplied).toBe(false);
    expect(alone.warnings.join(' ')).toMatch(/Solo: the note has an MFN clause, but no later note is in the list, so MFN changes nothing/);
    // A with a later note whose cap is higher and which has no discount: nothing better.
    const worse = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'Early angel', principal: 500_000, cap: 4_500_000, issueDate: '2025-01-01', mfn: true },
        { id: 'b', investor: 'Later angel', principal: 500_000, cap: 9_000_000, issueDate: '2025-06-01' },
      ],
      round,
    });
    expect(worse.noteConversions.find((n) => n.id === 'a')!.mfnApplied).toBe(false);
    expect(worse.warnings.join(' ')).toMatch(/Early angel: MFN changes nothing: no later note has a lower cap or a higher discount/);
    // An EARLIER note's better cap is not taken (MFN only looks at later notes): B has the MFN, A is earlier.
    const earlier = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'Earlier angel', principal: 500_000, cap: 4_500_000, issueDate: '2025-01-01' },
        { id: 'b', investor: 'Later angel', principal: 500_000, cap: 10_000_000, issueDate: '2025-06-01', mfn: true },
      ],
      round,
    });
    expect(earlier.noteConversions.find((n) => n.id === 'b')!.mfnApplied).toBe(false);
    close(earlier.noteConversions.find((n) => n.id === 'b')!.shares, 450_000);
  });

  it('without dates, list order decides which note is later', () => {
    const r = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'First', principal: 500_000, cap: 10_000_000, mfn: true },
        { id: 'b', investor: 'Second', principal: 500_000, cap: 4_500_000 },
      ],
      round,
    });
    expect(r.noteConversions[0]!.mfnApplied).toBe(true);
    close(r.noteConversions[0]!.shares, 1_000_000);
  });

  it('does not change the numbers without mfn', () => {
    const r = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'Early angel', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01' },
        { id: 'b', investor: 'Later angel', principal: 500_000, cap: 4_500_000, issueDate: '2025-06-01' },
      ],
      round,
    });
    expect(r.noteConversions.every((n) => !n.mfn && !n.mfnApplied && n.mfnFrom.length === 0)).toBe(true);
    close(r.noteConversions[0]!.shares, 450_000);
    expect(r.warnings.join(' ')).not.toMatch(/MFN/);
  });
});

describe('anti-dilution and MFN validation', () => {
  const baseInput = (): CapTableInput => ({
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    notes: [{ id: 'n', investor: 'Angel note', principal: 500_000, cap: 4_500_000 }],
    round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000 },
  });

  it('refuses an unknown anti-dilution type, naming the note and the valid values', () => {
    expect(() => computeCapTable({ ...baseInput(), notes: [{ ...baseInput().notes![0]!, antiDilution: 'weighted' as unknown as AntiDilution }] })).toThrow(
      'Angel note: antiDilution must be one of none, broad-based, narrow-based, full-ratchet (got "weighted").',
    );
  });

  it('refuses an mfn that is not true or false', () => {
    expect(() => computeCapTable({ ...baseInput(), notes: [{ ...baseInput().notes![0]!, mfn: 'yes' as unknown as boolean }] })).toThrow(
      'Angel note: mfn must be true or false.',
    );
  });

  it('refuses a note protection that names no holder, a bad type or a bad price', () => {
    expect(() => computeCapTable({ ...baseInput(), round: null, noteProtections: [{ id: 'nope', amount: 500_000, conversionPrice: 0.5, antiDilution: 'full-ratchet' }] })).toThrow(
      'noteProtections: no holder with id "nope".',
    );
    expect(() => computeCapTable({ ...baseInput(), noteProtections: [{ id: 'f', amount: 500_000, conversionPrice: 0.5, antiDilution: 'none' as never }] })).toThrow(
      'Founders: antiDilution must be broad-based, narrow-based or full-ratchet.',
    );
    expect(() => computeCapTable({ ...baseInput(), noteProtections: [{ id: 'f', amount: 500_000, conversionPrice: 0, antiDilution: 'full-ratchet' }] })).toThrow(
      'Founders: the conversion price must be more than 0.',
    );
    expect(() => computeCapTable({ ...baseInput(), noteProtections: [{ id: 'f', amount: 0, conversionPrice: 0.5, antiDilution: 'full-ratchet' }] })).toThrow(
      'Founders: the amount converted must be more than 0.',
    );
  });
});
