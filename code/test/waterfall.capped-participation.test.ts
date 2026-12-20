/**
 * Round 13 (2026-12-21): a participation cap at or below the preference multiple pays exactly as non-participating.
 *
 * The cap counts the preference toward the total (NVCA model charter, capped alternative; Feld and Mendelson: "a 3x
 * cap includes the 1x preference"), so once the preference is paid there is no room left to participate: the holder's
 * only choice is "take the preference or convert to common", the non-participating choice. And because such a series
 * takes no as-converted share, a post-money SAFE's Liquidity Capitalization leaves it out ("Includes all Converting
 * Securities, other than any Safes and other convertible securities (including without limitation shares of Preferred
 * Stock) where the holders of such securities are receiving Cash-Out Amounts or similar liquidation preference
 * payments in lieu of Conversion Amounts or similar 'as-converted' payments").
 *
 * The OCF export's round trip (round 12) found the engine paying the two differently; before this round the capped
 * form counted the series' 10M shares in the SAFE's Liquidity Capitalization and paid the SAFE $39.6M instead of $22M.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, exitWaterfall, type CapTableInput, type Holder, type LiquidationTerms, type Safe } from '../src/captable';

const COMMON: Holder = { id: 'founders', name: 'Founders', kind: 'founder', shares: 8_000_000 };
const SAFE: Safe = { id: 'safe', investor: 'SAFE investor', amount: 1_000_000, cap: 5_000_000, kind: 'post-money' };

/** The repro: 8M common; a 10M-share series that paid $130M with a 3x preference; a $1M post-money SAFE at a $5M cap. */
function repro(form: 'capped' | 'non-participating'): CapTableInput {
  const terms: LiquidationTerms = form === 'capped' ? { multiple: 3, participating: true, participationCap: 2.5 } : { multiple: 3 };
  return {
    holders: [COMMON, { id: 'series', name: 'Series X', kind: 'investor', shares: 10_000_000, preferred: { invested: 130_000_000, series: 'Series X', ...terms } }],
    safes: [SAFE],
    round: null,
  };
}

const pay = (input: CapTableInput, exit: number): Record<string, number> =>
  Object.fromEntries(exitPayouts(computeCapTable(input), exit).map((p) => [p.id, p.payout]));

describe('repro: a 3x preference capped at 2.5x against the same 3x non-participating, with a SAFE in a sale before a round', () => {
  /*
   * Hand arithmetic, the same for both forms (the cap, 2.5 x $130M = $325M, is below the 3x preference, $390M, so the
   * series never participates; it takes $390M or converts).
   *
   * The SAFE (YC post-money safe, Liquidity Event, section 1(b)): the greater of its Purchase Amount ($1M, the
   * Cash-Out Amount, "on par with payments for other Safes and/or Preferred Stock", senior to common, section 1(d))
   * or its Conversion Amount: Purchase Amount / Liquidity Price common shares, Liquidity Price = Post-Money Valuation
   * Cap / Liquidity Capitalization, paid "on par with payments for Common Stock". The Liquidity Capitalization counts
   * the shares taking the as-converted payout, the SAFE's own included (post-money), and leaves out the series while it
   * takes its preference.
   *
   * Series takes its preference: Liquidity Capitalization = 8M / (1 - 1/5) = 10M; Liquidity Price $5M / 10M = $0.50;
   * the SAFE converts into $1M / $0.50 = 2M shares (20%).
   * Series converts: Liquidity Capitalization = (8M + 10M) / 0.8 = 22.5M; the SAFE holds 4.5M shares.
   *
   * $500M sale:
   *   series keeps its preference: $390M; $110M left over 8M + 2M shares = $11.00 a share: SAFE 2M x $11 = $22M
   *   (more than $1M, so it converts), common 8M x $11 = $88M.
   *   series converts instead: $500M / 22.5M = $22.22 a share, series 10M x $22.22 = $222.2M < $390M: it keeps the preference.
   *   => series $390M, SAFE $22M, common $88M. (Before round 13 the capped form paid the SAFE 4.5M x $110M / 12.5M = $39.6M,
   *   counting the series' 10M shares in the Liquidity Capitalization although they took no share of the $110M.)
   * $400M: $390M + the SAFE's $1M fit; converting pays the SAFE $10M x 2M / 10M = $2M > $1M:
   *   series $390M, SAFE $2M, common $8M (series converting: $400M x 10 / 22.5 = $177.8M < $390M).
   * $50M: the series' $390M claim takes it all unless the SAFE claims its $1M on par: pro rata 390 : 1,
   *   series $50M x 390 / 391 = $49,872,122.76, SAFE $50M / 391 = $127,877.24, common 0 (converting would pay the SAFE 0).
   * $1.5B: the series converts ($1.5B x 10 / 22.5 = $666.67M > $390M); then every share is common, 22.5M of them:
   *   series $666,666,666.67, SAFE 4.5M x $66.67 = $300M, common 8M x $66.67 = $533,333,333.33.
   *   (Not converting: $390M, so converting is the choice; the SAFE's $1M cash-out is far below $300M.)
   */
  const HAND: Array<[number, { founders: number; series: number; safe: number }]> = [
    [500e6, { founders: 88e6, series: 390e6, safe: 22e6 }],
    [400e6, { founders: 8e6, series: 390e6, safe: 2e6 }],
    [50e6, { founders: 0, series: (50e6 * 390) / 391, safe: 50e6 / 391 }],
    [1.5e9, { founders: 8e6 * (1.5e9 / 22.5e6), series: 10e6 * (1.5e9 / 22.5e6), safe: 4.5e6 * (1.5e9 / 22.5e6) }],
  ];
  for (const form of ['capped', 'non-participating'] as const) {
    for (const [exit, want] of HAND) {
      it(`${form}: $${exit / 1e6}M`, () => {
        const got = pay(repro(form), exit);
        expect(got.founders).toBeCloseTo(want.founders, 2);
        expect(got.series).toBeCloseTo(want.series, 2);
        expect(got.safe).toBeCloseTo(want.safe, 2);
      });
    }
  }

  it('both forms give the same split, choice and breakpoint; the capped form still reads as written', () => {
    const a = exitWaterfall(computeCapTable(repro('capped')), 500e6);
    const b = exitWaterfall(computeCapTable(repro('non-participating')), 500e6);
    expect(a.payouts.map((p) => [p.id, p.payout, p.takes])).toEqual(b.payouts.map((p) => [p.id, p.payout, p.takes]));
    expect(a.payouts.find((p) => p.id === 'series')!.takes).toBe('preference');
    expect(a.series.map((s) => [s.converts, s.payout, s.breakpoint])).toEqual(b.series.map((s) => [s.converts, s.payout, s.breakpoint]));
    // Breakpoint: the series converts once $X x 10 / 22.5 > $390M, at $877.5M.
    expect(a.series.find((s) => s.names[0] === 'Series X')!.breakpoint).toBeCloseTo(877.5e6, -1);
    const shown = a.series.find((s) => s.names[0] === 'Series X')!;
    expect([shown.participating, shown.capMultiple]).toEqual([true, 3]); // the cap as normalised: lifted to the preference
    expect(computeCapTable(repro('capped')).warnings.join('\n')).toContain('it pays as non-participating');
  });

  it('two rows of one series written the two ways are one series (one conversion decision)', () => {
    const input = repro('non-participating');
    input.holders.push({ id: 'series-b', name: 'Series X (b)', kind: 'investor', shares: 1_000_000, preferred: { invested: 13_000_000, series: 'Series X', multiple: 3, participating: true, participationCap: 1 } });
    const r = computeCapTable(input);
    expect(new Set(r.exit.filter((c) => c.kind === 'investor').map((c) => c.series)).size).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Property: over seeded random workspaces, every holder is paid the same at many sale prices.
// ---------------------------------------------------------------------------

type Rng = () => number;
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/**
 * One workspace in two forms. Each "low-cap" series (and, at times, the priced round) is written in form A as
 * participating with a cap at or below its multiple (equal to it, a fraction of it, or tiny) and in form B as
 * non-participating; in form A a few rows of a low-cap series are written non-participating, so one series mixes the
 * two. Everything else is identical: other series with any terms (non-participating, uncapped or capped above the
 * preference), SAFEs of both kinds with and without a cap or discount, options, a pool, and a priced round about half
 * the time.
 */
function workspace(seed: number): { a: CapTableInput; b: CapTableInput; lowCap: number } {
  const r = mulberry32(seed * 7919 + 13);
  const holdersA: Holder[] = [];
  const holdersB: Holder[] = [];
  const both = (h: Holder): void => void (holdersA.push(h), holdersB.push(h));
  for (let i = 0, n = int(r, 1, 3); i < n; i++) both({ id: `f${i}`, name: `Founder ${i}`, kind: 'founder', shares: int(r, 500_000, 8_000_000) });
  let lowCap = 0;
  const lowCapTerms = (multiple: number): LiquidationTerms => ({ participating: true, participationCap: pick(r, [multiple, multiple, multiple * 0.5, multiple * 0.99, 0.01]) });
  for (let s = 0, n = int(r, 1, 3); s < n; s++) {
    const multiple = pick(r, [0.5, 1, 1, 1.5, 2, 3]);
    const seniority = pick(r, [0, 0, 1, 2]);
    const price = pick(r, [0.5, 1, 2.5, 13]);
    const low = s === 0 || r() < 0.5;
    const other: LiquidationTerms = pick(r, [{}, { participating: true }, { participating: true, participationCap: multiple + pick(r, [0.5, 1, 2]) }]);
    if (low) lowCap++;
    for (let k = 0, rows = int(r, 1, 2); k < rows; k++) {
      const shares = int(r, 200_000, 6_000_000);
      const base = { id: `p${s}-${k}`, name: `Series ${s} row ${k}`, kind: 'investor' as const, shares };
      const pref = { invested: shares * price, series: `Series ${s}`, multiple, seniority };
      const writtenA = low ? (r() < 0.8 ? lowCapTerms(multiple) : {}) : other;
      holdersA.push({ ...base, preferred: { ...pref, ...writtenA } });
      holdersB.push({ ...base, preferred: { ...pref, ...(low ? {} : other) } });
    }
  }
  const safes: Safe[] = Array.from({ length: int(r, 0, 3) }, (_, i) => {
    const amount = int(r, 50, 3000) * 1000;
    const s: Safe = { id: `s${i}`, investor: `SAFE ${i}`, amount, kind: r() < 0.75 ? 'post-money' : 'pre-money' };
    if (r() < 0.85) s.cap = amount * pick(r, [3, 5, 10, 20, 50]);
    if (r() < 0.25) s.discountPct = pick(r, [10, 20]);
    return s;
  });
  const common = { optionsGranted: r() < 0.6 ? int(r, 0, 2_000_000) : 0, optionPoolAvailable: r() < 0.5 ? int(r, 0, 2_000_000) : 0 };
  const a: CapTableInput = { holders: holdersA, safes, ...common, round: null };
  const b: CapTableInput = { holders: holdersB, safes, ...common, round: null };
  if (r() < 0.5) {
    const multiple = pick(r, [1, 1, 2, 3]);
    const low = r() < 0.5;
    const round = { name: 'Series A', investor: 'Lead', preMoney: int(r, 4, 80) * 1e6, investment: int(r, 1, 25) * 1e6, targetPoolPct: pick(r, [0, 10]) };
    a.round = { ...round, liquidation: { multiple, seniority: 3, ...(low ? lowCapTerms(multiple) : {}) } };
    b.round = { ...round, liquidation: { multiple, seniority: 3 } };
    if (low) lowCap++;
  }
  return { a, b, lowCap };
}

describe('property: capped participating with cap <= preference pays every holder the same as non-participating', () => {
  it('300 seeded workspaces, about 30 sale prices each', () => {
    let compared = 0;
    let safeConvertedBeforeRound = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const { a, b, lowCap } = workspace(seed);
      expect(lowCap).toBeGreaterThan(0);
      const ra = computeCapTable(a);
      const rb = computeCapTable(b);
      const wb = exitWaterfall(rb, 0);
      const pref = wb.totalPreference;
      const post = rb.postMoney ?? 0;
      // Sale prices: around the preferences, the post-money, every breakpoint, and a fixed grid.
      const exits = new Set<number>([0, 1, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10]);
      for (const m of [0.05, 0.3, 0.7, 0.99, 1, 1.01, 1.5, 2.5, 5, 12, 40]) {
        exits.add(pref * m);
        if (post > 0) exits.add(post * m);
      }
      for (const s of exitWaterfall(rb, pref).series) if (s.breakpoint !== null) for (const m of [0.999, 1.001]) exits.add(s.breakpoint * m);
      for (const exit of exits) {
        const pa = exitWaterfall(ra, exit, { breakpoints: false });
        const pb = exitWaterfall(rb, exit, { breakpoints: false });
        const tol = 1e-7 * Math.max(1, exit);
        expect(pa.payouts.length).toBe(pb.payouts.length);
        pa.payouts.forEach((p, i) => {
          const q = pb.payouts[i]!;
          expect(p.id).toBe(q.id);
          if (Math.abs(p.payout - q.payout) > tol) throw new Error(`seed ${seed}, exit ${exit}: ${p.id} gets ${p.payout} capped, ${q.payout} non-participating`);
          expect(p.takes).toBe(q.takes);
        });
        expect(pa.commonPricePerShare).toBeCloseTo(pb.commonPricePerShare, 9);
        expect(pa.stable).toBe(pb.stable);
        compared++;
        if (!rb.hasRound && pb.payouts.some((p) => p.kind === 'safe' && p.takes === 'converted') && pb.payouts.some((p) => p.takes === 'preference' && p.kind === 'investor')) safeConvertedBeforeRound++;
      }
    }
    expect(compared).toBeGreaterThan(300 * 20);
    // The case the bug lived in (a SAFE converting in a sale before a round while a preferred series keeps its preference) is well covered.
    expect(safeConvertedBeforeRound).toBeGreaterThan(300);
  });
});
