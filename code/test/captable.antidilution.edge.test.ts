/**
 * Anti-dilution and MFN on convertible notes: edge cases added by the round-20 QA audit (2026-12-22), all
 * hand-computed independently of the code. Complements captable.antidilution.test.ts.
 *
 * Every formula is the published one: weighted average CP' = CP x (A + B) / (A + C) with B = investment / CP and
 * C = investment / round price; full ratchet CP' = the round price. A (broad-based) is the fully diluted pre-round
 * capitalization (every holder, granted options, the unissued pool after its top-up, and every SAFE and note
 * converting in the round); A (narrow-based) is the issued shares only. The note's shares become amount / CP'
 * (amount = principal + interest), the extra shares sit in the round's pre-money (so the round price is solved
 * again with them and the new investor keeps its share of the post-money), and the preference stays on
 * principal + interest.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, exportOcf, importOcf, type AntiDilution, type CapTableInput, type OcfExportSource, type RoundPathInput } from '../src/index';

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};

/**
 * Founders 9M, granted options 1M, pool 1M (S = 11M). Note 500,000 at 8% from 2025-01-01 to 2026-01-01 (365 days):
 * interest 40,000, amount 540,000; cap 5,500,000 -> cap price 5.5M/11M = 0.50 -> 1,080,000 shares.
 * Seed 12M pre / 3M: preFD 12.08M, price 12M/12.08M = 150/151, Seed shares 3,020,000, total 15,100,000.
 * Series A 3M pre / 1M, priced below 0.50.
 */
const interestCase = (antiDilution?: AntiDilution): RoundPathInput => ({
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
  optionsGranted: 1_000_000,
  optionPoolAvailable: 1_000_000,
  notes: [{ id: 'n', investor: 'Angel', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 5_500_000, ...(antiDilution ? { antiDilution } : {}) }],
  round: { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
  laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000 }],
});

// Founders 4M, options 500k, pool 500k. Note 300,000 at 10% from 2025-01-01 to 2026-01-01: interest 30,000,
// amount 330,000, cap 5M -> cap price 5M/5M = 1.00 -> 330,000 shares. Seed 8M pre / 2M: preFD 5.33M,
// Seed shares 2M x 5.33/8 = 1,332,500, total 6,662,500. Series A 3M pre / 1.5M, below 1.00.
// Weighted average closed form: m = amount / (CP x (A + B)); x = m (A + inv/p); p = pre / (base + x)
// -> p = (pre - m x inv) / (base + m x A), where base = everyone but the note (6,332,500 for both types).
const waCase = (antiDilution: AntiDilution): RoundPathInput => ({
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 4_000_000 }],
  optionsGranted: 500_000,
  optionPoolAvailable: 500_000,
  notes: [{ id: 'n', investor: 'Angel', principal: 300_000, interestRatePct: 10, issueDate: '2025-01-01', cap: 5_000_000, antiDilution }],
  round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, closeDate: '2026-01-01' },
  laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_500_000 }],
});

describe('QA 2026-12-22: anti-dilution with interest', () => {
  it('full ratchet with a binding cap: converts on 540,000, ratchets to 123/701, preference stays on 540,000', () => {
    // Series A: base (everyone but the note: founders 9M + options 1M + pool 1M + Seed 3.02M) = 14,020,000.
    // Full ratchet p = 3M / (14.02M + x), x = 540,000 / p -> 14.02M p + 540,000 = 3M -> p = 2,460,000/14,020,000 = 123/701.
    // x = 540,000 x 701/123 = 3,077,560.98; total = (3M + 1M)/p = 4M x 701/123 = 22,796,747.97; note 0.54/4 = 13.5%.
    // Without: p0 = 3M/15.1M = 30/151; total0 = 15.1M x 4/3 = 20,133,333.33; note 1.08M/20.133M = 5.3642%.
    const path = computeRoundPath(interestCase('full-ratchet'));
    const seed = path.results[0]!;
    close(seed.noteConversions[0]!.interest, 40_000);
    close(seed.noteConversions[0]!.amount, 540_000);
    close(seed.noteConversions[0]!.shares, 1_080_000);
    close(seed.pricePerShare!, 150 / 151);
    close(seed.totalAfter, 15_100_000);

    const a = path.results[1]!;
    const p = 123 / 701;
    const x = (540_000 * 701) / 123;
    close(a.pricePerShare!, p);
    close(a.totalAfter, (4_000_000 * 701) / 123);
    const adj = a.antiDilution[0]!;
    close(adj.conversionPriceBefore, 0.5);
    close(adj.conversionPriceAfter, p);
    close(adj.sharesBefore, 1_080_000);
    close(adj.sharesAfter, x);
    close(adj.extraShares, x - 1_080_000);
    close(adj.pctAfter, 13.5);
    close(a.founderPctAfter, ((9_000_000 * p) / 4_000_000) * 100);
    // The new investor is protected: the extra shares are in the pre-money, so it still gets 25% of the post-money.
    close((a.newInvestorShares / a.totalAfter) * 100, 25);
    // The note's liquidation preference is its principal + interest on its adjusted shares (Seed's 1x terms).
    const ex = a.exit.find((e) => e.id === 'n')!;
    close(ex.invested, 540_000);
    close(ex.shares, x);
    close(ex.terms.multiple, 1);
    const round = path.antiDilution[0]!;
    close(round.pricePerShareWithout, 30 / 151);
    close(round.totalAfterWithout, (15_100_000 * 4) / 3);
    close(round.founderPctAfterWithout, (9_000_000 / round.totalAfterWithout) * 100);
    close(round.existingPctAfter, ((14_020_000 * p) / 4_000_000) * 100);
    close(round.existingPctAfterWithout, (14_020_000 / round.totalAfterWithout) * 100);
    close(round.adjustments[0]!.pctAfterWithout, (1_080_000 / round.totalAfterWithout) * 100);
  });

  const wa = (A: number, amount: number, base: number, pre: number, inv: number) => {
    const B = inv / 1;
    const m = amount / (A + B);
    const p = (pre - m * inv) / (base + m * A);
    const C = inv / p;
    return { A, B, C, p, x: m * (A + inv / p), cp2: (A + B) / (A + C), total: (pre + inv) / p };
  };

  it('broad-based with interest: A = 6,662,500 (every holder, options and pool in it)', () => {
    const e = wa(6_662_500, 330_000, 6_332_500, 3_000_000, 1_500_000);
    const path = computeRoundPath(waCase('broad-based'));
    close(path.results[0]!.noteConversions[0]!.interest, 30_000);
    close(path.results[0]!.totalAfter, 6_662_500);
    const a = path.results[1]!;
    const adj = a.antiDilution[0]!;
    close(adj.a!, e.A);
    close(adj.b!, e.B);
    close(adj.c!, e.C);
    close(adj.conversionPriceAfter, e.cp2);
    close(adj.sharesAfter, e.x);
    close(adj.extraShares, e.x - 330_000);
    close(a.pricePerShare!, e.p);
    close(a.totalAfter, e.total);
    close(adj.pctAfter, (e.x / e.total) * 100);
    close(a.founderPctAfter, (4_000_000 / e.total) * 100);
    const round = path.antiDilution[0]!;
    close(round.totalAfterWithout, 9_993_750); // 6,662,500 x 1.5 at p0 = 3M/6.6625M
    close(round.founderPctAfterWithout, (4_000_000 / 9_993_750) * 100);
    close(round.existingPctAfter, (6_332_500 / e.total) * 100);
    close(round.existingPctAfterWithout, (6_332_500 / 9_993_750) * 100);
  });

  it('narrow-based with interest: A = 5,662,500 (issued shares only: no options, no pool)', () => {
    // Narrow A = founders 4M + note 330k + Seed 1,332,500 = 5,662,500; base still includes the 1M options + pool.
    const e = wa(5_662_500, 330_000, 6_332_500, 3_000_000, 1_500_000);
    const a = computeRoundPath(waCase('narrow-based')).results[1]!;
    const adj = a.antiDilution[0]!;
    close(adj.a!, e.A);
    close(adj.b!, e.B);
    close(adj.c!, e.C);
    close(adj.conversionPriceAfter, e.cp2);
    close(adj.sharesAfter, e.x);
    close(a.pricePerShare!, e.p);
    close(a.totalAfter, e.total);
    close(adj.pctAfter, (e.x / e.total) * 100);
    // A larger A means a smaller adjustment: broad-based gives fewer extra shares than narrow-based.
    const extra = (t: AntiDilution) => computeRoundPath(waCase(t)).results[1]!.antiDilution[0]!.extraShares;
    expect(extra('broad-based')).toBeLessThan(extra('narrow-based'));
    expect(extra('narrow-based')).toBeLessThan(extra('full-ratchet'));
  });
});

describe('QA 2026-12-22: what enters A, and the fixed point', () => {
  it('a pool top-up in the anti-dilution round: broad-based A uses the pool after its top-up, narrow-based leaves it out', () => {
    // Founders 9M, options 1M, pool 1M. Note 500,000 at a 5.5M cap; Seed 12M/3M with a 10% post-round pool;
    // Series A 3M/1M with a 10% pool. Seed: topUp = 10% x postFD - 1M, so cap price = 5.5M/(11M + topUp).
    for (const type of ['broad-based', 'narrow-based', 'full-ratchet'] as const) {
      const path = computeRoundPath({
        holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
        optionsGranted: 1_000_000,
        optionPoolAvailable: 1_000_000,
        notes: [{ id: 'n', investor: 'Angel', principal: 500_000, cap: 5_500_000, antiDilution: type }],
        round: { name: 'Seed', investor: 'Seed', preMoney: 12_000_000, investment: 3_000_000, targetPoolPct: 10 },
        laterRounds: [{ name: 'Series A', investor: 'A', preMoney: 3_000_000, investment: 1_000_000, targetPoolPct: 10 }],
      });
      const seed = path.results[0]!;
      close(seed.poolTopUp, 0.1 * seed.totalAfter - 1_000_000);
      const seedPoolAfter = 1_000_000 + seed.poolTopUp;
      const cp = 5_500_000 / (11_000_000 + seed.poolTopUp);
      close(seed.noteConversions[0]!.price!, cp);
      const sharesBefore = 500_000 / cp;
      const a = path.results[1]!;
      const p = a.pricePerShare!;
      const adj = a.antiDilution[0]!;
      const poolAfter = seedPoolAfter + a.poolTopUp;
      close(a.poolTopUp, 0.1 * a.totalAfter - seedPoolAfter);
      const preFD = a.preMoney! / p;
      close(a.totalAfter, preFD + a.newInvestorShares);
      close(preFD, 9_000_000 + seed.newInvestorShares + 1_000_000 + poolAfter + adj.sharesAfter);
      if (type === 'broad-based') close(adj.a!, 9_000_000 + seed.newInvestorShares + 1_000_000 + poolAfter + sharesBefore);
      if (type === 'narrow-based') close(adj.a!, 9_000_000 + seed.newInvestorShares + sharesBefore);
      if (type === 'full-ratchet') {
        expect(adj.a).toBeNull();
        close(adj.conversionPriceAfter, p);
      } else {
        close(adj.b!, 1_000_000 / cp);
        close(adj.c!, 1_000_000 / p);
        close(adj.conversionPriceAfter, cp * ((adj.a! + adj.b!) / (adj.a! + adj.c!)));
      }
      close(adj.sharesAfter, 500_000 / adj.conversionPriceAfter);
    }
  });

  it('a SAFE and a note converting in the anti-dilution round: in broad-based A, not in narrow-based A', () => {
    // Holders: founders 9M and a converted note n (1,000,000 = 500,000 at 0.50). Options 1M, pool 1M.
    // Round: 3M pre / 1M. A 1M SAFE and a 250,000 note n2, both at a 20% discount, convert in this round.
    const input = (type: 'broad-based' | 'narrow-based'): CapTableInput => ({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 },
        { id: 'n', name: 'Old note', kind: 'investor', shares: 1_000_000 },
      ],
      optionsGranted: 1_000_000,
      optionPoolAvailable: 1_000_000,
      safes: [{ id: 's', investor: 'SAFE', amount: 1_000_000, kind: 'post-money', discountPct: 20 }],
      notes: [{ id: 'n2', investor: 'New note', principal: 250_000, discountPct: 20 }],
      noteProtections: [{ id: 'n', amount: 500_000, conversionPrice: 0.5, antiDilution: type }],
      round: { name: 'Series A', preMoney: 3_000_000, investment: 1_000_000 },
    });
    const results = (['broad-based', 'narrow-based'] as const).map((type) => {
      const r = computeCapTable(input(type));
      const adj = r.antiDilution[0]!;
      const safe = r.safeConversions[0]!;
      const n2 = r.noteConversions[0]!;
      const p = r.pricePerShare!;
      close(adj.b!, 1_000_000 / 0.5);
      close(adj.c!, 1_000_000 / p);
      if (type === 'broad-based') close(adj.a!, 12_000_000 + safe.shares + n2.shares);
      else close(adj.a!, 10_000_000);
      close(adj.conversionPriceAfter, 0.5 * ((adj.a! + adj.b!) / (adj.a! + adj.c!)));
      close(adj.sharesAfter, 500_000 / adj.conversionPriceAfter);
      // The round price closes: pre-money = every share before the new investor at p (holders incl. the adjusted
      // note, options, pool, the SAFE and the note converting in this round).
      const preFD = 9_000_000 + adj.sharesAfter + 1_000_000 + 1_000_000 + safe.shares + n2.shares + r.poolTopUp;
      close(r.preMoney!, preFD * p);
      close(r.newInvestorShares, 1_000_000 / p);
      close(r.totalAfter, preFD + r.newInvestorShares);
      return adj.sharesAfter;
    });
    expect(results[0]!).toBeLessThan(results[1]!);
  });

  it('two consecutive down rounds: the adjusted price carries into the second and is solved again', () => {
    const path = computeRoundPath({
      ...waCase('broad-based'),
      laterRounds: [
        { name: 'Series A', investor: 'A', preMoney: 3_000_000, investment: 1_500_000 },
        { name: 'Series B', investor: 'B', preMoney: 4_000_000, investment: 1_000_000 },
      ],
    });
    expect(path.antiDilution).toHaveLength(2);
    const a1 = path.results[1]!.antiDilution[0]!;
    const a2 = path.results[2]!.antiDilution[0]!;
    close(a2.conversionPriceBefore, a1.conversionPriceAfter);
    close(a2.sharesBefore, a1.sharesAfter);
    // Series B: A = every holder before the round (founders 4M, options 500k, pool 500k, the note at x1,
    // Seed 1,332,500, Series A shares) and B = 1M / CP1, C = 1M / p2.
    const A2 = 4_000_000 + 500_000 + 500_000 + a1.sharesAfter + 1_332_500 + path.results[1]!.newInvestorShares;
    const cp = a1.conversionPriceAfter;
    const p2 = path.results[2]!.pricePerShare!;
    close(a2.a!, A2);
    close(a2.b!, 1_000_000 / cp);
    close(a2.c!, 1_000_000 / p2);
    close(a2.conversionPriceAfter, cp * ((A2 + 1_000_000 / cp) / (A2 + 1_000_000 / p2)));
    close(a2.sharesAfter, 330_000 / a2.conversionPriceAfter);
    expect(a2.conversionPriceAfter).toBeLessThan(cp);
  });

  it('a large cap table (1e9-scale shares) converges and closes', () => {
    const path = computeRoundPath({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 900_000_000 }],
      optionsGranted: 100_000_000,
      optionPoolAvailable: 100_000_000,
      notes: [{ id: 'n', investor: 'Angel', principal: 50_000_000, cap: 550_000_000, antiDilution: 'full-ratchet' }],
      round: { name: 'Seed', investor: 'Seed', preMoney: 1_200_000_000, investment: 300_000_000 },
      laterRounds: [{ name: 'Series A', investor: 'A', preMoney: 300_000_000, investment: 100_000_000 }],
    });
    // Seed: cap price 0.50 -> 100M shares; price 1.0; total 1.5B. Series A base = 1.4B:
    // full ratchet p = (300M - 50M)/1.4B = 5/28; x = 50M x 28/5 = 280M; total = 400M/p = 2.24B; note 12.5%.
    const a = path.results[1]!;
    close(a.pricePerShare!, 5 / 28);
    const adj = a.antiDilution[0]!;
    close(adj.sharesAfter, 280_000_000);
    close(a.totalAfter, 2_240_000_000);
    close(adj.pctAfter, 12.5);
  });
});

describe('QA 2026-12-22: when anti-dilution does nothing, and MFN edges', () => {
  it('a down round above the note CP, a round priced exactly at it, no later round, and no priced round', () => {
    // waCase: note CP 1.00, Seed price 1.50. Series A at 8M/2M -> 8M/6.6625M = 1.2007: down from Seed, above CP.
    const above = computeRoundPath({ ...waCase('broad-based'), laterRounds: [{ name: 'Series A', investor: 'A', preMoney: 8_000_000, investment: 2_000_000 }] });
    expect(above.antiDilution).toEqual([]);
    close(above.results[1]!.rows.find((r) => r.id === 'n')!.sharesAfter, 330_000);
    expect(above.warnings.join(' ')).toMatch(/down round/);
    expect(above.insights.join(' ')).not.toMatch(/lowers it/);
    // Series A at 6,662,500 pre -> price exactly 1.00 = CP: no adjustment.
    const exact = computeRoundPath({ ...waCase('full-ratchet'), laterRounds: [{ name: 'Series A', investor: 'A', preMoney: 6_662_500, investment: 1_000_000 }] });
    expect(exact.antiDilution).toEqual([]);
    close(exact.results[1]!.rows.find((r) => r.id === 'n')!.sharesAfter, 330_000);
    // antiDilution set, no later rounds: every type equals none.
    const none = computeRoundPath({ ...interestCase('none'), laterRounds: [] });
    for (const t of ['broad-based', 'narrow-based', 'full-ratchet'] as const) {
      const p = computeRoundPath({ ...interestCase(t), laterRounds: [] });
      expect(p.stages).toEqual(none.stages);
      expect(p.antiDilution).toEqual([]);
      expect(p.insights).toEqual(none.insights);
    }
    // No priced round: later rounds ignored, no crash; zero round terms drop the round.
    for (const round of [null, { name: 'Seed', preMoney: 0, investment: 3_000_000 }, { name: 'Seed', preMoney: 12_000_000, investment: 0 }]) {
      const p = computeRoundPath({ ...interestCase('full-ratchet'), round });
      expect(p.results).toEqual([]);
      expect(p.antiDilution).toEqual([]);
      expect(p.final.hasRound).toBe(false);
    }
  });

  const round = { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000 };
  const holders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 9_000_000 }];

  it('MFN: equal issue dates are not "later" (the documented rule), and issueDate beats list order', () => {
    const sameDay = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'Early angel', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', mfn: true },
        { id: 'b', investor: 'Same day', principal: 500_000, cap: 4_500_000, issueDate: '2025-01-01' },
      ],
      round,
    });
    const a = sameDay.noteConversions.find((n) => n.id === 'a')!;
    expect(a.mfnApplied).toBe(false);
    close(a.shares, 450_000); // 500,000 at 10M/9M
    // A later date counts even when that note is listed first; one date missing: list order decides.
    const byDate = computeCapTable({
      holders,
      notes: [
        { id: 'b', investor: 'Later by date', principal: 500_000, cap: 4_500_000, issueDate: '2025-06-01' },
        { id: 'a', investor: 'Earlier by date', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', mfn: true },
      ],
      round,
    });
    expect(byDate.noteConversions.find((n) => n.id === 'a')!.mfnFrom).toEqual(['b']);
    close(byDate.noteConversions.find((n) => n.id === 'a')!.shares, 1_000_000);
    const noDate = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'First', principal: 500_000, cap: 10_000_000, mfn: true },
        { id: 'b', investor: 'Second', principal: 500_000, cap: 4_500_000 },
      ],
      round,
    });
    expect(noDate.noteConversions.find((n) => n.id === 'a')!.mfnFrom).toEqual(['b']);
  });

  it('MFN: multiple MFN notes each take the lowest later cap; a middle note keeps its own better cap', () => {
    // A (MFN) 12M, B (MFN) 6M, C 4.5M, each 450,000: A and B take C's cap 4.5M/9M = 0.50 -> 900,000 shares each;
    // preFD 9M + 2.7M = 11.7M, price 12M/11.7M = 40/39.
    const all = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'A', principal: 450_000, cap: 12_000_000, issueDate: '2025-01-01', mfn: true },
        { id: 'b', investor: 'B', principal: 450_000, cap: 6_000_000, issueDate: '2025-03-01', mfn: true },
        { id: 'c', investor: 'C', principal: 450_000, cap: 4_500_000, issueDate: '2025-06-01' },
      ],
      round,
    });
    for (const id of ['a', 'b']) {
      const n = all.noteConversions.find((x) => x.id === id)!;
      expect(n.mfnApplied).toBe(true);
      expect(n.mfnFrom).toEqual(['c']);
      close(n.price!, 0.5);
      close(n.shares, 900_000);
    }
    close(all.pricePerShare!, 40 / 39);
    // A (MFN) 12M, B (MFN) 6M, C 9M: B keeps its own 6M (MFN changes nothing); A takes 6M from B.
    const middle = computeCapTable({
      holders,
      notes: [
        { id: 'a', investor: 'A', principal: 450_000, cap: 12_000_000, issueDate: '2025-01-01', mfn: true },
        { id: 'b', investor: 'B', principal: 450_000, cap: 6_000_000, issueDate: '2025-03-01', mfn: true },
        { id: 'c', investor: 'C', principal: 450_000, cap: 9_000_000, issueDate: '2025-06-01' },
      ],
      round,
    });
    const a = middle.noteConversions.find((x) => x.id === 'a')!;
    const b = middle.noteConversions.find((x) => x.id === 'b')!;
    expect(b.mfnApplied).toBe(false);
    expect(a.mfnApplied).toBe(true);
    expect(a.mfnFrom).toEqual(['b']);
    close(a.price!, 6_000_000 / 9_000_000);
    close(b.price!, 6_000_000 / 9_000_000);
    expect(middle.warnings.join(' ')).toContain('B: MFN changes nothing');
  });

  it('MFN and anti-dilution on one note: the MFN price carries into the later down round', () => {
    // A: 500,000, cap 10M, MFN, full ratchet; B later: 400,000, cap 4.5M. Seed 12M/3M: both at 4.5M/9M = 0.50 ->
    // A 1,000,000, B 800,000; preFD 10.8M; price 12/10.8 = 10/9; Seed shares 2.7M; total 13.5M.
    // Series A 3M/1M: base (all but A) = 9M + 0.8M + 2.7M = 12.5M; p = (3M - 0.5M)/12.5M = 0.2;
    // x = 500,000/0.2 = 2.5M; total = 4M/0.2 = 20M; A 12.5%.
    const path = computeRoundPath({
      holders,
      notes: [
        { id: 'a', investor: 'A', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', mfn: true, antiDilution: 'full-ratchet' },
        { id: 'b', investor: 'B', principal: 400_000, cap: 4_500_000, issueDate: '2025-06-01' },
      ],
      round: { name: 'Seed', investor: 'Seed', preMoney: 12_000_000, investment: 3_000_000 },
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000 }],
    });
    close(path.results[0]!.pricePerShare!, 10 / 9);
    close(path.results[0]!.noteConversions.find((n) => n.id === 'a')!.shares, 1_000_000);
    const a = path.results[1]!;
    close(a.pricePerShare!, 0.2);
    close(a.totalAfter, 20_000_000);
    const adj = a.antiDilution[0]!;
    expect(adj.id).toBe('a');
    close(adj.conversionPriceBefore, 0.5);
    close(adj.conversionPriceAfter, 0.2);
    close(adj.sharesAfter, 2_500_000);
    close(adj.pctAfter, 12.5);
  });
});

describe('QA 2026-12-22: OCF conversion_mfn', () => {
  const ws = (mfn?: boolean): OcfExportSource => ({
    company: { name: 'Co', currency: 'USD' },
    capTable: {
      holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      notes: [{ investor: 'Angel', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 4_500_000, ...(mfn ? { mfn: true } : {}) }],
      round: null,
    },
  });
  const mechOf = (mfn?: boolean) => {
    const e = exportOcf(ws(mfn), { asOf: '2026-12-21', generatedAt: '2026-12-21T01:00:00Z' });
    const tx = (e.files.find((f) => f.name === 'Transactions.ocf.json')!.json as { items: Array<Record<string, any>> }).items;
    return { e, mech: tx.find((t) => t.convertible_type === 'NOTE')!.conversion_triggers[0].conversion_right.conversion_mechanism };
  };
  it('writes conversion_mfn only when mfn is true, and imports it back as mfn: true', () => {
    const on = mechOf(true);
    expect(on.mech.conversion_mfn).toBe(true);
    const back = importOcf(on.e.files.map((f) => ({ name: f.name, text: f.text })));
    expect(back.errors).toEqual([]);
    expect(back.capTable!.notes![0]!.mfn).toBe(true);
    expect(mechOf(false).mech.conversion_mfn).toBeUndefined();
  });
});
