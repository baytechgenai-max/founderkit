/**
 * Convertible notes and pro rata rights (2026-12-19), checked by hand. The arithmetic for every case is in its
 * comments; the expected numbers are literals worked out from it, not from the engine.
 *
 * Rules (key_decisions/2026-12-19-convertible-notes-pro-rata.md, docs/ACCURACY.md):
 * - note interest: simple, principal x rate x days / 365 (Actual/365 Fixed), issue date to the round's close date;
 * - a note converts principal + interest at the lowest of: pre-money cap / (shares before the round + the round's
 *   pool increase), round price x (1 - discount), the round price;
 * - post-money SAFEs count the note's shares in their Company Capitalization; the round's pre-money covers them;
 * - pro rata share = holder's shares / Company Capitalization before the round (no new shares, no pool increase);
 *   the holder buys take-up % of that share of the round's money at the round price, out of the round.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, dayNumber, exitWaterfall, noteInterest, type CapTableInput } from '../src/index';

const close = (actual: number, expected: number, rel = 1e-9): void => {
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
};
const row = (r: ReturnType<typeof computeCapTable>, id: string) => r.rows.find((x) => x.id === id)!;

describe('note interest: simple, Actual/365 Fixed', () => {
  it('counts actual calendar days over 365, leap years included', () => {
    // 2025-01-01 to 2026-01-01: 365 days. 500,000 x 8% x 365/365 = 40,000.
    expect(noteInterest(500_000, 8, '2025-01-01', '2026-01-01')).toEqual({ days: 365, interest: 40_000 });
    // 2024-01-01 to 2025-01-01 crosses 29 Feb 2024: 366 days. 100,000 x 10% x 366/365 = 10,027.3973 (not 10,000).
    const leap = noteInterest(100_000, 10, '2024-01-01', '2025-01-01');
    expect(leap.days).toBe(366);
    close(leap.interest, 10_027.397260273972);
    // 2025-07-01 to 2026-01-01: Jul 31 + Aug 31 + Sep 30 + Oct 31 + Nov 30 + Dec 31 = 184 days.
    // 500,000 x 6% x 184/365 = 30,000 x 184 / 365 = 15,123.2877.
    const half = noteInterest(500_000, 6, '2025-07-01', '2026-01-01');
    expect(half.days).toBe(184);
    close(half.interest, 15_123.287671232877);
  });

  it('accrues nothing without real dates, or backwards', () => {
    expect(noteInterest(100_000, 8, undefined, '2026-01-01')).toEqual({ days: null, interest: 0 });
    // 30 February is not a date (Date.UTC would roll it over to 2 March).
    expect(dayNumber('2026-02-30')).toBeNull();
    expect(dayNumber('2026-1-5')).toBeNull();
    expect(noteInterest(100_000, 8, '2026-02-30', '2026-06-01')).toEqual({ days: null, interest: 0 });
    expect(noteInterest(100_000, 8, '2026-06-01', '2026-01-01')).toEqual({ days: 0, interest: 0 });
  });
});

describe('convertible notes, hand-computed', () => {
  it('case 1: a note converts at its pre-money cap on principal + interest', () => {
    // Founders 9,000,000, unissued pool 1,000,000: shares before S = 10,000,000. No pool target.
    // Note: 500,000 at 8% from 2025-01-01; round closes 2026-01-01 (365 days): interest 40,000, converts 540,000.
    // Cap price = 5,000,000 / 10,000,000 = 0.50. Note shares = 540,000 / 0.50 = 1,080,000.
    // Round: 12,000,000 pre / (10,000,000 + 1,080,000) = 1.0830325 a share; discount price 0.866426 > 0.50: cap wins.
    // New shares = 3,000,000 / 1.0830325 = 3,000,000 x 11,080,000 / 12,000,000 = 2,770,000. Total 13,850,000.
    // Founders 9,000,000 / 13,850,000 = 64.98195%; note 1,080,000 / 13,850,000 = 7.79783%.
    const r = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionPoolAvailable: 1_000_000,
      notes: [{ id: 'n', investor: 'Angel note', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', maturityDate: '2027-01-01', cap: 5_000_000, discountPct: 20 }],
      round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
    });
    const n = r.noteConversions[0]!;
    expect(n.days).toBe(365);
    close(n.interest, 40_000);
    close(n.amount, 540_000);
    expect(n.basis).toBe('cap');
    close(n.shares, 1_080_000);
    close(n.price!, 0.5);
    close(r.pricePerShare!, 12_000_000 / 11_080_000);
    close(r.newInvestorShares, 2_770_000);
    close(r.totalAfter, 13_850_000);
    close(r.founderPctAfter, (9_000_000 / 13_850_000) * 100);
    close(r.notePctAfter, (1_080_000 / 13_850_000) * 100);
    expect(n.pastMaturity).toBe(false);
    expect(r.warnings.join(' ')).not.toMatch(/maturity/);
    // The note row is in the table; after the round it is the round's preferred on 540,000 at its own price.
    expect(row(r, 'n')).toMatchObject({ kind: 'note', invested: 540_000 });
    expect(r.exit.find((c) => c.id === 'n')).toMatchObject({ invested: 540_000, series: expect.stringMatching(/^note\|/) });
  });

  it('case 2: a note converts at its discount when the cap is above the round', () => {
    // Same company (S = 10,000,000). Note 500,000 at 6% from 2025-07-01, close 2026-01-01: 184 days,
    // interest 15,123.2877, converts A = 515,123.2877. Cap 20,000,000 (cap price 2.00), discount 20%.
    // At the discount, N = A / (0.8 p) with p = 12,000,000 / (10,000,000 + N):
    //   N x 0.8 x 12,000,000 = A x (10,000,000 + N)  =>  N = A x 10,000,000 / (9,600,000 - A)
    //   = 515,123.2877 x 10^7 / 9,084,876.7123 = 567,011.8638 shares.
    // p = 12,000,000 / 10,567,011.8638 = 1.1356096; discount price 0.9084877 < cap price 2.00: discount wins.
    // New shares = 3,000,000 / 1.1356096 = 2,641,752.9659; total 13,208,764.8297.
    const r = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionPoolAvailable: 1_000_000,
      notes: [{ id: 'n', investor: 'Bridge', principal: 500_000, interestRatePct: 6, issueDate: '2025-07-01', cap: 20_000_000, discountPct: 20 }],
      round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
    });
    const n = r.noteConversions[0]!;
    expect(n.basis).toBe('discount');
    close(n.amount, 515_123.2876712329);
    close(n.shares, 567_011.8637627489);
    close(r.pricePerShare!, 1.1356095890410958);
    close(n.price!, 0.8 * 1.1356095890410958);
    close(r.newInvestorShares, 2_641_752.9659406873);
    close(r.totalAfter, 13_208_764.829703437);
  });

  it('case 3: a note, a post-money SAFE and a pool top-up, solved together', () => {
    // Founders 8,000,000; granted options 1,000,000; unissued pool 1,000,000: S = 10,000,000.
    // Post-money SAFE 1,000,000 at a 10,000,000 cap; note 1,000,000 at 5% for 365 days (converts 1,050,000) at an
    // 8,000,000 pre-money cap. Round: 5,000,000 at 20,000,000 pre, pool 10% after. Unknowns: SAFE shares Sf, note
    // shares N, pool increase T, pre-round total X = S + Sf + N + T.
    //   SAFE:  Sf = 1M / (10M / (S + Sf + N))      => Sf = 0.1 (S + Sf + N) => Sf = (10M + N) / 9   (notes count)
    //   note:  N  = 1.05M / (8M / (S + T))         => N = 1.05M (10M + T) / 8M                       (pool counts)
    //   round: new shares = X / 4 (5M at 20M pre), so post = 1.25 X; pool: T = 0.1 x 1.25 X - 1M = 0.125 X - 1M.
    // Try X = 40M/3: T = 5M/3 - 1M = 666,666.67; N = 1.05M x (32M/3) / 8M = 1.05M x 4/3 = 1,400,000;
    //   Sf = (10M + 1.4M) / 9 = 1,266,666.67; S + Sf + N + T = 10M + 1.26667M + 1.4M + 0.66667M = 13,333,333.33 = X.
    // Price 20M / X = 1.50. Note price 8M / 10,666,666.67 = 0.75 (< 1.50); SAFE price 10M / 12,666,666.67 = 0.78947.
    // After (total 1.25 X = 16,666,666.67): founders 48%, note 8.4%, SAFE 7.6%, options 6%, pool 10%, new 20%.
    const r = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      optionsGranted: 1_000_000,
      optionPoolAvailable: 1_000_000,
      safes: [{ id: 's', investor: 'SAFE', amount: 1_000_000, kind: 'post-money', cap: 10_000_000 }],
      notes: [{ id: 'n', investor: 'Note', principal: 1_000_000, interestRatePct: 5, issueDate: '2025-01-01', cap: 8_000_000 }],
      round: { name: 'Series A', preMoney: 20_000_000, investment: 5_000_000, targetPoolPct: 10, closeDate: '2026-01-01' },
    });
    close(r.poolTopUp, 2_000_000 / 3);
    close(r.noteConversions[0]!.shares, 1_400_000);
    close(r.noteConversions[0]!.price!, 0.75);
    close(r.safeConversions[0]!.shares, 3_800_000 / 3);
    close(r.safeConversions[0]!.price!, 10_000_000 / (38_000_000 / 3));
    close(r.pricePerShare!, 1.5);
    close(r.totalAfter, 50_000_000 / 3);
    close(r.founderPctAfter, 48);
    close(r.notePctAfter, 8.4);
    close(r.safePctAfter, 7.6);
    close(row(r, 'option-pool').pctAfter, 10);
    close(row(r, 'new-investors').pctAfter, 20);
  });

  it('case 4: a round after maturity is warned about, a missing close date drops interest, and both still convert', () => {
    // Note due 2025-12-31, round closes 2026-03-01: past maturity, warned; converted as if extended, with interest
    // to the close date (2025-01-01 to 2026-03-01 = 365 + 59 = 424 days: 100,000 x 10% x 424/365 = 11,616.44).
    const base: CapTableInput = {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 10_000_000 }],
      notes: [{ id: 'n', investor: 'Old note', principal: 100_000, interestRatePct: 10, issueDate: '2025-01-01', maturityDate: '2025-12-31' }],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2026-03-01' },
    };
    const late = computeCapTable(base);
    expect(late.noteConversions[0]!.pastMaturity).toBe(true);
    expect(late.noteConversions[0]!.days).toBe(424);
    close(late.noteConversions[0]!.interest, 11_616.438356164383);
    expect(late.warnings.some((w) => w.includes('after this note\u2019s maturity') || w.includes("after this note's maturity date (2025-12-31)"))).toBe(true);
    // Uncapped, no discount: it converts at the round price, into the round's own series.
    expect(late.noteConversions[0]!.basis).toBe('round');
    expect(late.exit.find((c) => c.id === 'n')!.series).toBe('round');
    // No close date: principal only, and the warning names what is missing.
    const undated = computeCapTable({ ...base, round: { ...base.round!, closeDate: undefined } });
    expect(undated.noteConversions[0]!.days).toBeNull();
    expect(undated.noteConversions[0]!.amount).toBe(100_000);
    expect(undated.warnings.some((w) => w.includes("the round's close date is not set"))).toBe(true);
  });

  it('case 5: before a priced round a note is debt, repaid ahead of a SAFE and the founders', () => {
    // Founders 9,000,000; note 1,000,000 (not converted: no round); post-money SAFE 500,000 at a 5,000,000 cap.
    // Sale at 3,000,000: the note is repaid first (1,000,000). 2,000,000 is left. The SAFE takes the greater of its
    // 500,000 or as converted: its fraction 500,000 / 5,000,000 = 10% of the Liquidity Capitalization
    // 9,000,000 / (1 - 0.1) = 10,000,000, i.e. 1,000,000 of 10,000,000 shares = 10% x 2,000,000 = 200,000 < 500,000,
    // so it takes 500,000. Founders get 2,000,000 - 500,000 = 1,500,000.
    const r = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      safes: [{ id: 's', investor: 'SAFE', amount: 500_000, kind: 'post-money', cap: 5_000_000 }],
      notes: [{ id: 'n', investor: 'Note', principal: 1_000_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 4_000_000 }],
    });
    expect(r.noteConversions[0]!.shares).toBe(0);
    expect(r.warnings.some((w) => w.includes('a note is a debt'))).toBe(true);
    const pay = Object.fromEntries(exitWaterfall(r, 3_000_000).payouts.map((p) => [p.id, p.payout]));
    close(pay.n!, 1_000_000);
    close(pay.s!, 500_000);
    close(pay.f!, 1_500_000);
    // A sale too small for the note: it takes all of it, the SAFE and founders nothing.
    const small = Object.fromEntries(exitWaterfall(r, 600_000).payouts.map((p) => [p.id, p.payout]));
    close(small.n!, 600_000);
    close(small.s!, 0);
    close(small.f!, 0);
  });
});

describe('pro rata rights, hand-computed', () => {
  it('case 6: an angel takes its full pro rata of the priced round, out of the round', () => {
    // Founders 8,000,000; Angel 2,000,000 with a full pro rata right. S = 10,000,000, no pool.
    // Round 5,000,000 at 20,000,000 pre: price 2.00, 2,500,000 new shares. Angel's share 2M / 10M = 20%:
    // entitled 20% x 5,000,000 = 1,000,000, buys 500,000 shares. New investors 4,000,000, 2,000,000 shares.
    // Total 12,500,000: Angel 2,500,000 / 12,500,000 = 20% (kept, no pool increase), founders 64%, lead 16%.
    const r = computeCapTable({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 'a', name: 'Angel', kind: 'investor', shares: 2_000_000, proRataPct: 100 },
      ],
      round: { name: 'Seed', investor: 'Lead', preMoney: 20_000_000, investment: 5_000_000 },
    });
    close(r.pricePerShare!, 2);
    expect(r.proRata).toHaveLength(1);
    const t = r.proRata[0]!;
    close(t.sharePct, 20);
    close(t.entitled, 1_000_000);
    close(t.amount, 1_000_000);
    close(t.shares, 500_000);
    close(row(r, 'pro-rata:a').sharesAfter, 500_000);
    close(row(r, 'new-investors').invested, 4_000_000);
    close(row(r, 'new-investors').sharesAfter, 2_000_000);
    close(r.newInvestorShares, 2_500_000);
    close(r.totalAfter, 12_500_000);
    close(row(r, 'a').pctAfter + row(r, 'pro-rata:a').pctAfter, 20);
    close(r.founderPctAfter, 64);
    close(row(r, 'new-investors').pctAfter, 16);
    // The purchase is the round's series: in a 10,000,000 sale the 5,000,000 of 1x preferred is paid first and
    // shared 1:4 between the angel's 1,000,000 and the lead's 4,000,000; common splits the other 5,000,000 by its
    // 10,000,000 shares (founders 4,000,000, angel's common 1,000,000).
    const pay = Object.fromEntries(exitWaterfall(r, 10_000_000).payouts.map((p) => [p.id, p.payout]));
    close(pay['pro-rata:a']!, 1_000_000);
    close(pay['new-investors']!, 4_000_000);
    close(pay.f!, 4_000_000);
    close(pay.a!, 1_000_000);
  });

  it('case 7: a seed investor takes half its pro rata in the Series A (dilution path)', () => {
    // Founders 9,000,000 and a 1,000,000 pool: S = 10,000,000. Seed 2,000,000 at 8,000,000 pre: price 0.80,
    // 2,500,000 seed shares, total 12,500,000. The seed investors have a pro rata right and take 50% of it.
    // Series A 10,000,000 at 37,500,000 pre, no pool target: price 37.5M / 12.5M = 3.00, 3,333,333.33 new shares.
    // Seed's share 2.5M / 12.5M = 20%: entitled 2,000,000, takes 50% = 1,000,000 = 333,333.33 shares.
    // Lead 9,000,000 = 3,000,000 shares. Total 47.5M / 3 = 15,833,333.33.
    // Founders 9M / 15.8333M = 27 / 47.5 = 56.8421%; seed (2.5M + 0.3333M) / 15.8333M = 8.5 / 47.5 = 17.8947%.
    const path = computeRoundPath({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionPoolAvailable: 1_000_000,
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, proRataPct: 50 },
      laterRounds: [{ name: 'Series A', investor: 'A lead', preMoney: 37_500_000, investment: 10_000_000 }],
    });
    const a = path.results[1]!;
    close(a.pricePerShare!, 3);
    expect(a.proRata).toHaveLength(1);
    expect(a.proRata[0]).toMatchObject({ group: 'round-1', takePct: 50 });
    close(a.proRata[0]!.entitled, 2_000_000);
    close(a.proRata[0]!.amount, 1_000_000);
    close(a.proRata[0]!.shares, 1_000_000 / 3);
    close(a.totalAfter, 47_500_000 / 3);
    close(a.founderPctAfter, (27 / 47.5) * 100);
    const last = path.stages[2]!;
    const seed = last.holders.filter((h) => h.id === 'round-1' || h.id === 'pro-rata:round-1:2');
    expect(seed).toHaveLength(2);
    close(seed.reduce((s, h) => s + h.pct, 0), (8.5 / 47.5) * 100);
    close(last.holders.find((h) => h.id === 'round-2')!.shares, 3_000_000);
  });

  it('case 8: a SAFE with a pro rata side letter buys into the round it converts in, and the right ends there', () => {
    // Founders 9,000,000, no pool. Post-money SAFE 1,000,000 at a 10,000,000 cap: Sf = 0.1 (9M + Sf) => 1,000,000.
    // Company Capitalization 10,000,000. Round 6,000,000 at 30,000,000 pre: price 3.00, 2,000,000 new shares.
    // Side letter (YC): pro rata share = SAFE conversion shares / Company Capitalization = 1M / 10M = 10%:
    // 600,000 at 3.00 = 200,000 shares; the lead buys 5,400,000 = 1,800,000. A Series B after it: no right left.
    const input: CapTableInput = {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      safes: [{ id: 's', investor: 'SAFE fund', amount: 1_000_000, kind: 'post-money', cap: 10_000_000, proRataPct: 100 }],
      round: { name: 'Series A', preMoney: 30_000_000, investment: 6_000_000 },
      laterRounds: [{ name: 'Series B', preMoney: 60_000_000, investment: 10_000_000 }],
    };
    const r = computeCapTable(input);
    close(r.safeConversions[0]!.shares, 1_000_000);
    close(r.pricePerShare!, 3);
    close(r.proRata[0]!.amount, 600_000);
    close(r.proRata[0]!.shares, 200_000);
    close(row(r, 'new-investors').sharesAfter, 1_800_000);
    expect(r.proRata[0]!.continues).toBe(false);
    expect(computeRoundPath(input).results[1]!.proRata).toEqual([]);
  });

  it('case 9: when every holder takes its full pro rata, the new investors buy nothing and ownership holds', () => {
    // Founder 6,000,000 and investor 4,000,000, both 100%: shares 60% and 40% of a 3,000,000 round.
    // They buy 1,800,000 and 1,200,000; the lead gets 0 (exactly, not float dust); ownership stays 60% / 40%.
    const r = computeCapTable({
      holders: [
        { id: 'f', name: 'Founder', kind: 'founder', shares: 6_000_000, proRataPct: 100 },
        { id: 'i', name: 'Investor', kind: 'investor', shares: 4_000_000, proRataPct: 100 },
      ],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 3_000_000 },
    });
    close(r.proRata.find((t) => t.group === 'f')!.amount, 1_800_000);
    close(r.proRata.find((t) => t.group === 'i')!.amount, 1_200_000);
    expect(row(r, 'new-investors').invested).toBe(0);
    expect(row(r, 'new-investors').sharesAfter).toBe(0);
    close(row(r, 'f').pctAfter + row(r, 'pro-rata:f').pctAfter, 60);
    close(row(r, 'i').pctAfter + row(r, 'pro-rata:i').pctAfter, 40);
    expect(r.warnings.join(' ')).not.toMatch(/cut back/);
  });
});

describe('convertible notes against a second engine (@1984vc/cap-table)', () => {
  interface Scenario {
    input: {
      founders: number;
      granted: number;
      unused: number;
      notes: Array<{ investor: string; principal: number; interestRatePct: number; issueDate: string; cap: number; discountPct: number }>;
      safes: Array<{ investor: string; amount: number; kind: 'post' | 'pre'; cap: number; discountPct: number }>;
      round: { preMoney: number; investment: number; targetPoolPct: number; closeDate: string };
    };
    ref: { converts: number[]; pps: number; noteShares: number[]; notePps: number[]; noteControlling: string[]; safeShares: number[]; seriesShares: number; additionalOptions: number; totalShares: number };
  }
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/ref-1984vc-notes.json', import.meta.url), 'utf8')) as { scenarios: Scenario[] };
  const BASIS: Record<string, string> = { 'pre-money-cap': 'cap', discount: 'discount', round: 'round' };

  it('covers every way a note converts, with and without SAFEs beside it', () => {
    expect(fixture.scenarios).toHaveLength(200);
    expect(new Set(fixture.scenarios.flatMap((s) => s.ref.noteControlling))).toEqual(new Set(['pre-money-cap', 'discount', 'round']));
    expect(fixture.scenarios.filter((s) => s.input.safes.some((x) => x.kind === 'post')).length).toBeGreaterThan(50);
  });

  it('agrees to 1 part in 10^9 on interest, every note and SAFE, the price, the pool and the totals', () => {
    let notes = 0;
    for (const [k, { input, ref }] of fixture.scenarios.entries()) {
      const r = computeCapTable({
        holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: input.founders }],
        optionsGranted: input.granted,
        optionPoolAvailable: input.unused,
        notes: input.notes.map((n, i) => ({ id: `n${i}`, ...n })),
        safes: input.safes.map((s, i) => ({ id: `s${i}`, investor: s.investor, amount: s.amount, kind: s.kind === 'pre' ? 'pre-money' : 'post-money', cap: s.cap, discountPct: s.discountPct })),
        round: input.round,
      });
      const near = (a: number, b: number, what: string): void => {
        expect(Math.abs(a - b), `scenario ${k}: ${what} ${a} vs ${b}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)));
      };
      near(r.pricePerShare!, ref.pps, 'round price');
      r.noteConversions.forEach((c, i) => {
        near(c.amount, ref.converts[i]!, `note ${i + 1} principal + interest`);
        near(c.shares, ref.noteShares[i]!, `note ${i + 1} shares`);
        near(c.price!, ref.notePps[i]!, `note ${i + 1} price`);
        if (c.basis !== BASIS[ref.noteControlling[i]!]) expect(Math.abs(c.price! - r.pricePerShare!) / r.pricePerShare!).toBeLessThan(1e-9);
        notes++;
      });
      r.safeConversions.forEach((c, i) => near(c.shares, ref.safeShares[i]!, `SAFE ${i + 1} shares`));
      near(r.newInvestorShares, ref.seriesShares, 'new investor shares');
      near(r.poolTopUp, ref.additionalOptions, 'pool top-up');
      near(r.totalAfter, ref.totalShares, 'total shares');
    }
    expect(notes).toBeGreaterThan(300);
  });
});
