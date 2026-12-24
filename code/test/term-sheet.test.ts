/**
 * Draft term sheet (2026-12-24, round 36): `buildTermSheetDraft` builds the Markdown term sheet and the structured
 * numbers from the same priced-round model as `computeCapTable` (no separate math). Every number below is worked
 * out by hand in the comment next to it, or checked against `computeCapTable` on the same input.
 */
import { describe, expect, it } from 'vitest';
import { buildTermSheetDraft, normalizeBoardSeats, termSheetKeyTermNotes, TERM_SHEET_DATE_PLACEHOLDER, type BoardSeatsInput, type TermSheetRoundInput } from '../src/term-sheet';
import { computeCapTable, type CapTableInput } from '../src/captable';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
const rowOf = (d: ReturnType<typeof buildTermSheetDraft>, holder: string) => {
  const row = d.ownership.find((r) => r.holder === holder);
  if (!row) throw new Error(`no ownership row ${holder}`);
  return row;
};

/**
 * The bundled sample company (data/sample-workspace.json):
 * - Maya (CEO) 4,500,000 and Jonas (CTO) 3,500,000 common; Advisors 100,000 common: issued 8,100,000.
 * - Options granted 600,000 and an unissued option pool of 400,000: pre-round fully diluted S = 9,100,000.
 * - Cedar Angels: $500,000 post-money SAFE at an $8,000,000 cap = 1/16 of the Company Capitalization.
 * - Harbor Capital: $1,000,000 post-money SAFE at a $12,000,000 cap (1/12) with a 20% discount.
 * - A saved Series A ($6M at $24M pre, 10% pool) that the draft replaces.
 */
const sample: CapTableInput = {
  holders: [
    { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
    { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
    { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
  ],
  optionsGranted: 600_000,
  optionPoolAvailable: 400_000,
  safes: [
    { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
    { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
  ],
  round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
};
const sampleWs = { company: { name: 'Lumen Labs (sample)', currency: 'USD' }, capTable: sample };
const OPTS = { asOf: '2026-12-24' };

describe('term sheet on the sample company: $6M at $24M pre with a 10% pool', () => {
  // Pool target 10%: C = 10,653,658.54 (both SAFEs at cap), T = 1,064,808.36, postFD = 14,648,083.62,
  // price = 24,000,000 / 11,718,466.53 = 2.04804948, new shares = 2,929,616.72; new investor 20%.
  const input: TermSheetRoundInput = {
    preMoney: 24_000_000,
    investment: 6_000_000,
    poolTopUp: { percentOfPost: 10 },
    investor: 'Lead investor',
    roundName: 'Series A',
    liquidation: { multiple: 1, participating: false },
    boardSeats: { total: 3, investor: 1 },
    proRataPct: 100,
  };
  const draft = buildTermSheetDraft(sampleWs, input, OPTS);

  it('prices the round with the modeler: pre, post, price per share, new shares, fully diluted shares, pool', () => {
    expect(draft.company).toBe('Lumen Labs (sample)');
    expect(draft.currency).toBe('USD');
    expect(draft.datePlaceholder).toBe('[DATE]');
    expect(draft.round).toMatchObject({
      name: 'Series A',
      investor: 'Lead investor',
      preMoney: 24_000_000,
      investment: 6_000_000,
      postMoney: 30_000_000,
      fullyDilutedSharesBefore: 9_100_000,
    });
    near(draft.round.pricePerShare, 2.04804948, 'price', 1e-6);
    near(draft.round.newShares, 2_929_616.72, 'new shares');
    near(draft.round.fullyDilutedSharesAfter, 14_648_083.62, 'fully diluted after');
    near(draft.round.poolTopUp, 1_064_808.36, 'pool top-up');
    near(draft.round.poolAfter, 1_464_808.36, 'pool after');
    near(draft.round.poolPctAfter, 10, 'pool % after', 1e-4);
    // The same numbers as computeCapTable on the same round.
    const r = computeCapTable({ ...sample, round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 }, liquidation: { multiple: 1, participating: false } } });
    expect(draft.round.pricePerShare).toBe(r.pricePerShare);
    expect(draft.round.postMoney).toBe(r.postMoney);
    expect(draft.round.newShares).toBe(r.newInvestorShares);
    expect(draft.round.fullyDilutedSharesAfter).toBe(r.totalAfter);
    expect(draft.round.poolTopUp).toBe(r.poolTopUp);
  });

  it('ownership rows are the modeler rows, in order: holders, options, SAFEs, pool, new investor', () => {
    const r = computeCapTable({ ...sample, round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 }, liquidation: { multiple: 1, participating: false } } });
    expect(draft.ownership.map((o) => [o.holder, o.kind, o.sharesBefore, o.pctBefore, o.sharesAfter, o.pctAfter])).toEqual(
      r.rows.map((row) => [row.name, row.kind, row.sharesBefore, row.pctBefore, row.sharesAfter, row.pctAfter]),
    );
    expect(draft.ownership.map((o) => o.holder)).toEqual([
      'Maya (CEO)',
      'Jonas (CTO)',
      'Advisors',
      'Options granted',
      'Cedar Angels',
      'Harbor Capital',
      'Option pool (unissued)',
      'Lead investor (Series A)',
    ]);
    // Maya 4,500,000 / 14,648,083.31 = 30.7207%; Jonas 23.8939%; Cedar 665,853.66 / postFD = 4.5457%;
    // Harbor 887,804.88 / postFD = 6.0609%; pool 1,464,808.36 / postFD = 10%; new investor 6 / 30 = 20%.
    near(rowOf(draft, 'Maya (CEO)').pctAfter, 30.7207, 'Maya', 1e-4);
    near(rowOf(draft, 'Jonas (CTO)').pctAfter, 23.8939, 'Jonas', 1e-4);
    near(rowOf(draft, 'Advisors').pctAfter, 0.6827, 'Advisors', 1e-4);
    near(rowOf(draft, 'Options granted').pctAfter, 4.0961, 'options', 1e-4);
    near(rowOf(draft, 'Cedar Angels').sharesAfter, 665_853.66, 'Cedar shares');
    near(rowOf(draft, 'Cedar Angels').pctAfter, 4.5457, 'Cedar %', 1e-4);
    near(rowOf(draft, 'Harbor Capital').sharesAfter, 887_804.88, 'Harbor shares');
    near(rowOf(draft, 'Harbor Capital').pctAfter, 6.0609, 'Harbor %', 1e-4);
    near(rowOf(draft, 'Option pool (unissued)').pctAfter, 10, 'pool %', 1e-4);
    expect(rowOf(draft, 'Lead investor (Series A)').pctAfter).toBe(20);
    near(draft.ownership.reduce((a, o) => a + o.pctAfter, 0), 100, 'rows sum to 100%', 1e-6);
  });

  it('the Markdown draft has the header, the round, the ownership table and the key terms', () => {
    const md = draft.markdown;
    expect(md).toBe(buildTermSheetDraft(sampleWs, input, OPTS).markdown);
    expect(md.startsWith('# Term Sheet — Lumen Labs (sample)\n')).toBe(true);
    expect(md).toContain('**Company:** Lumen Labs (sample)  ');
    expect(md).toContain(`**Date:** ${TERM_SHEET_DATE_PLACEHOLDER}  `);
    expect(md).toContain('## The round');
    expect(md).toContain('| Round | Series A |');
    expect(md).toContain('| Investor | Lead investor |');
    expect(md).toContain('| Amount | $6M |');
    expect(md).toContain('| Pre-money valuation | $24M |');
    expect(md).toContain('| Price per share | USD 2.0480 |');
    expect(md).toContain('| Post-money valuation | $30M |');
    expect(md).toContain('| Fully diluted shares before | 9,100,000 |');
    expect(md).toContain('| Fully diluted shares after | 14,648,084 |');
    expect(md).toContain('| New shares issued | 2,929,617 |');
    expect(md).toContain('| Option pool top-up | 10% of post-money fully diluted (1,064,808 new shares) |');
    expect(md).toContain('| Holder | Shares before | % before | Shares after | % after |');
    expect(md).toContain('| Maya (CEO) | 4,500,000 | 49.5% | 4,500,000 | 30.7% |');
    expect(md).toContain('| Jonas (CTO) | 3,500,000 | 38.5% | 3,500,000 | 23.9% |');
    expect(md).toContain('| Options granted | 600,000 | 6.6% | 600,000 | 4.1% |');
    expect(md).toContain('| Cedar Angels | 0 | 0% | 665,854 | 4.5% |');
    expect(md).toContain('| Harbor Capital | 0 | 0% | 887,805 | 6.1% |');
    expect(md).toContain('| Option pool (unissued) | 400,000 | 4.4% | 1,464,808 | 10% |');
    expect(md).toContain('| Lead investor (Series A) | 0 | 0% | 2,929,617 | 20% |');
    expect(md).toContain('| **Total** | 9,100,000 | 100% | 14,648,084 | 100% |');
    expect(md).toContain('- SAFEs and notes converting in this round: Cedar Angels (SAFE, 665,854 shares); Harbor Capital (SAFE, 887,805 shares).');
    expect(md).toContain('## Key terms');
    expect(md).toContain('- **Liquidation preference — 1x non-participating:** In a sale or wind-up the investor takes the greater of 1x its money back or its as-converted common share, so it does not double-dip.');
    expect(md).toContain('- **Option pool — 10% of post-money fully diluted (1,064,808 new shares):** New unallocated option shares are reserved for future hires before the round closes; existing holders bear the dilution and the new investor\'s ownership is unchanged.');
    expect(md).toContain('- **Anti-dilution — Broad-based weighted average:** If a later round is priced below this round\'s price per share, the investor\'s conversion price is lowered on a broad-based weighted-average basis (counting all shares and options outstanding), so it receives more shares when it converts.');
    expect(md).toContain('- **Board seats — 3 directors (1 new investor, 2 founders, 0 independent):**');
    expect(md).toContain('- **Pro rata rights — full pro rata (100% of its pro rata share in later rounds):**');
    expect(md).toContain('- **Pay-to-play — none:**');
    expect(md).toContain('It is not legal advice; have a lawyer review it before sharing or signing.');
    expect(md).toContain('- The saved priced round (Series A) is replaced by this draft:');
  });

  it('states the structured key terms with their normalised values', () => {
    expect(draft.terms.liquidation).toEqual({ multiple: 1, participating: false, participationCap: null, seniority: 0, text: '1x non-participating' });
    expect(draft.terms.optionPool).toEqual({ topUpShares: draft.round.poolTopUp, percentOfPost: 10, text: '10% of post-money fully diluted (1,064,808 new shares)' });
    expect(draft.terms.antiDilution).toEqual({ type: 'broad-based', label: 'Broad-based weighted average', modelled: false });
    expect(draft.terms.boardSeats).toEqual({ total: 3, investor: 1, founder: 2, independent: 0 });
    expect(draft.terms.proRataPct).toBe(100);
    expect(draft.terms.payToPlay).toBeNull();
    expect(draft.terms.payToPlayText).toBe('none');
    expect(draft.warnings).toEqual([]);
  });
});

describe('pool top-up, SAFE conversion and the modeler', () => {
  const base: TermSheetRoundInput = { preMoney: 24_000_000, investment: 6_000_000, investor: 'Lead investor' };

  it('without a pool top-up the saved round\'s 10% target is not inherited: pool stays at 400,000', () => {
    // C = 10,653,658.54, price = 24,000,000 / 10,653,658.54 = 2.25274725, new shares = 2,663,414.63,
    // postFD = 13,317,073.17; pool 400,000 / postFD = 3.0037%.
    const d = buildTermSheetDraft(sampleWs, base, OPTS);
    near(d.round.pricePerShare, 2.25274725, 'price', 1e-6);
    near(d.round.newShares, 2_663_414.63, 'new shares');
    near(d.round.fullyDilutedSharesAfter, 13_317_073.17, 'postFD');
    expect(d.round.poolTopUp).toBe(0);
    expect(d.round.poolAfter).toBe(400_000);
    near(d.round.poolPctAfter, 3.0037, 'pool %', 1e-4);
    expect(d.round.name).toBe('Series A'); // the saved round's name is the default
    expect(d.markdown).toContain('| Option pool top-up | none |');
    expect(d.markdown).toContain('- **Option pool — none:**');
    expect(d.terms.optionPool).toEqual({ topUpShares: 0, percentOfPost: null, text: 'none' });
  });

  it('converts both SAFEs as the modeler does', () => {
    const d = buildTermSheetDraft(sampleWs, base, OPTS);
    near(rowOf(d, 'Cedar Angels').sharesAfter, 665_853.66, 'Cedar');
    expect(rowOf(d, 'Cedar Angels').kind).toBe('safe');
    near(rowOf(d, 'Cedar Angels').pctAfter, 5, 'Cedar %', 1e-4);
    near(rowOf(d, 'Harbor Capital').sharesAfter, 887_804.88, 'Harbor');
    near(rowOf(d, 'Harbor Capital').pctAfter, 6.6667, 'Harbor %', 1e-4);
    expect(rowOf(d, 'Lead investor (Series A)').pctAfter).toBe(20);
    expect(d.markdown).toContain('Cedar Angels (SAFE, 665,854 shares); Harbor Capital (SAFE, 887,805 shares)');
  });

  it('poolTopUp shares sets the new shares and reports the resulting pool percent', () => {
    const d = buildTermSheetDraft(sampleWs, { ...base, poolTopUp: { shares: 500_000 } }, OPTS);
    const r = computeCapTable({ ...sample, round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 500_000 } } });
    expect(d.round.poolTopUp).toBe(500_000);
    expect(d.round.poolAfter).toBe(900_000);
    expect(d.round.pricePerShare).toBe(r.pricePerShare);
    expect(d.round.fullyDilutedSharesAfter).toBe(r.totalAfter);
    near(d.round.poolPctAfter, (900_000 / r.totalAfter) * 100, 'pool %');
    expect(d.terms.optionPool.text).toMatch(/^500,000 new shares \(\d+(\.\d+)?% of post-money fully diluted\)$/);
    expect(d.markdown).toContain(`| Option pool top-up | ${d.terms.optionPool.text} |`);
    expect(d.terms.optionPool.percentOfPost).toBeNull();
  });

  it('targetPoolPct is the same as poolTopUp percentOfPost', () => {
    const a = buildTermSheetDraft(sampleWs, { ...base, poolTopUp: { percentOfPost: 10 } }, OPTS);
    const b = buildTermSheetDraft(sampleWs, { ...base, targetPoolPct: 10 }, OPTS);
    expect(b.markdown).toBe(a.markdown);
    expect(b.round).toEqual(a.round);
    expect(b.terms.optionPool.percentOfPost).toBe(10);
  });

  it('a note converts on principal plus interest to the round closeDate, as the modeler does', () => {
    // Ann 8M, Bo 2M; a $1M note at 10% simple from 2026-01-01, round closes 2027-01-01 (365 days): $1.1M converts.
    // price = 20M / (10M + 1.1M / price) -> 10M p + 1.1M = 20M -> p = 1.89; note 1.1M / 1.89 = 582,010.58 shares;
    // new shares 5M / 1.89 = 2,645,502.65; postFD = 13,227,513.23; Ann 60.48%, Bo 15.12%, note 4.4%, investor 20%.
    const ws = {
      company: { name: 'Note Co', currency: 'USD' },
      capTable: {
        holders: [
          { id: 'ann', name: 'Ann', kind: 'founder' as const, shares: 8_000_000 },
          { id: 'bo', name: 'Bo', kind: 'founder' as const, shares: 2_000_000 },
        ],
        notes: [{ id: 'n1', investor: 'Bridge Fund', principal: 1_000_000, interestRatePct: 10, issueDate: '2026-01-01' }],
      },
    };
    const d = buildTermSheetDraft(ws, { preMoney: 20_000_000, investment: 5_000_000, closeDate: '2027-01-01', investor: 'Lead', roundName: 'Seed' }, OPTS);
    near(d.round.pricePerShare, 1.89, 'price', 1e-9);
    expect(d.round.postMoney).toBe(25_000_000);
    expect(d.round.fullyDilutedSharesBefore).toBe(10_000_000);
    near(d.round.fullyDilutedSharesAfter, 13_227_513.23, 'postFD');
    near(d.round.newShares, 2_645_502.65, 'new shares');
    near(rowOf(d, 'Bridge Fund').sharesAfter, 582_010.58, 'note shares');
    near(rowOf(d, 'Bridge Fund').pctAfter, 4.4, 'note %', 1e-4);
    near(rowOf(d, 'Ann').pctAfter, 60.48, 'Ann', 1e-4);
    near(rowOf(d, 'Bo').pctAfter, 15.12, 'Bo', 1e-4);
    expect(rowOf(d, 'Lead (Seed)').pctAfter).toBe(20);
    expect(d.markdown).toContain('Bridge Fund (note, 582,011 shares)');
    // Without a closeDate (and none saved) the note converts on its principal only: price 1.90.
    const noDate = buildTermSheetDraft(ws, { preMoney: 20_000_000, investment: 5_000_000, investor: 'Lead', roundName: 'Seed' }, OPTS);
    near(noDate.round.pricePerShare, 1.9, 'price without a closeDate', 1e-9);
    near(rowOf(noDate, 'Bridge Fund').sharesAfter, 526_315.79, 'principal-only note shares');
  });

  it('takes the closeDate from the saved round when none is given', () => {
    const ws = {
      company: { name: 'Note Co', currency: 'USD' },
      capTable: {
        holders: [{ id: 'ann', name: 'Ann', kind: 'founder' as const, shares: 10_000_000 }],
        notes: [{ id: 'n1', investor: 'Bridge Fund', principal: 1_000_000, interestRatePct: 10, issueDate: '2026-01-01' }],
        round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2027-01-01' },
      },
    };
    const d = buildTermSheetDraft(ws, { preMoney: 20_000_000, investment: 5_000_000, investor: 'Lead' }, OPTS);
    // price = 20M / (10M + 1.1M / p) -> p = 1.89.
    near(d.round.pricePerShare, 1.89, 'price', 1e-9);
    near(rowOf(d, 'Bridge Fund').sharesAfter, 582_010.58, 'note shares');
  });

  it('replaces the saved round and leaves out later rounds, offers and secondary sales', () => {
    const cap: CapTableInput = {
      ...sample,
      laterRounds: [{ name: 'Series B', preMoney: 60_000_000, investment: 10_000_000 }],
      secondaries: [{ seller: 'Maya (CEO)', shares: 100_000, pricePerShare: 5 }],
      offers: [{ name: 'Offer', preMoney: 20_000_000, investment: 6_000_000 }],
    };
    const ws = { company: { name: 'Lumen Labs (sample)', currency: 'USD' }, capTable: cap };
    const d = buildTermSheetDraft(ws, { preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 }, investor: 'Lead investor', roundName: 'Series A' }, OPTS);
    const plain = buildTermSheetDraft(sampleWs, { preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 }, investor: 'Lead investor', roundName: 'Series A' }, OPTS);
    expect(d.round).toEqual(plain.round);
    expect(d.ownership).toEqual(plain.ownership);
    expect(d.markdown).toBe(plain.markdown);
    expect(d.markdown).toContain('The saved priced round (Series A) is replaced by this draft');
  });

  it('applies an existing holder\'s pro rata right in the round as the modeler does', () => {
    // Ann 1M (pro rata 100%), Bo 1M; $1M at $4M pre: price 2, Ann's share of the round is 1M / 2M = 50% = $500K,
    // she buys 250,000 shares; the new investor buys the other $500K = 250,000 shares.
    const ws = {
      company: { name: 'Pro Rata Co', currency: 'USD' },
      capTable: {
        holders: [
          { id: 'ann', name: 'Ann', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100 },
          { id: 'bo', name: 'Bo', kind: 'founder' as const, shares: 1_000_000 },
        ],
      },
    };
    const d = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, investor: 'Fund', roundName: 'Seed' }, OPTS);
    const r = computeCapTable({ ...ws.capTable, round: { name: 'Seed', investor: 'Fund', preMoney: 4_000_000, investment: 1_000_000 } });
    near(d.round.pricePerShare, 2, 'price');
    expect(d.round.fullyDilutedSharesAfter).toBe(2_500_000);
    expect(d.round.newShares).toBe(r.newInvestorShares);
    const pro = d.ownership.find((o) => o.kind === 'pro-rata')!;
    expect(pro.holder).toBe('Ann (pro rata, Seed)');
    expect(pro.sharesAfter).toBe(250_000);
    expect(pro.pctAfter).toBe(10);
    expect(d.ownership.find((o) => o.kind === 'new-investor')!.holder).toBe('Fund (Seed)');
    expect(d.ownership.find((o) => o.kind === 'new-investor')!.pctAfter).toBe(10);
    expect(d.markdown).toContain('| Ann (pro rata, Seed) | 0 | 0% | 250,000 | 10% |');
  });
});

describe('key terms: liquidation, anti-dilution, board seats, pro rata, pay-to-play', () => {
  const ws = {
    company: { name: 'Terms Co', currency: 'USD' },
    capTable: { holders: [{ id: 'f1', name: 'Founder', kind: 'founder' as const, shares: 1_000_000 }] },
  };
  const base: TermSheetRoundInput = { preMoney: 4_000_000, investment: 1_000_000 };

  it('liquidation preference: 1x non-participating default, participating with a cap, seniority, and none', () => {
    const plain = buildTermSheetDraft(ws, base, OPTS);
    expect(plain.terms.liquidation).toEqual({ multiple: 1, participating: false, participationCap: null, seniority: 0, text: '1x non-participating' });
    expect(plain.markdown).toContain('**Liquidation preference — 1x non-participating:**');

    const part = buildTermSheetDraft(ws, { ...base, liquidation: { multiple: 2, participating: true, participationCap: 3 } }, OPTS);
    expect(part.terms.liquidation).toEqual({ multiple: 2, participating: true, participationCap: 3, seniority: 0, text: '2x participating, capped at 3x' });
    expect(part.markdown).toContain('**Liquidation preference — 2x participating, capped at 3x:** In a sale or wind-up the investor takes 2x its money back and then shares the remaining proceeds with common holders, up to a total of 3x its money (above that it converts to common).');

    const uncapped = buildTermSheetDraft(ws, { ...base, liquidation: { multiple: 2, participating: true } }, OPTS);
    expect(uncapped.markdown).toContain('(uncapped participation)');
    expect(uncapped.terms.liquidation.participationCap).toBeNull();

    const senior = buildTermSheetDraft(ws, { ...base, liquidation: { multiple: 1, seniority: 2 } }, OPTS);
    expect(senior.terms.liquidation.text).toBe('1x non-participating, seniority 2');
    expect(senior.markdown).toContain('Seniority 2: it is paid before series with lower seniority.');

    const none = buildTermSheetDraft(ws, { ...base, liquidation: { multiple: 0 } }, OPTS);
    expect(none.terms.liquidation.text).toBe('no preference');
    expect(none.markdown).toContain('No liquidation preference: in a sale or wind-up the investor is paid only as a common shareholder.');
  });

  it('anti-dilution: broad-based default, narrow-based, full-ratchet and none, stated only (numbers unchanged)', () => {
    const baseDraft = buildTermSheetDraft(ws, base, OPTS);
    expect(baseDraft.terms.antiDilution).toEqual({ type: 'broad-based', label: 'Broad-based weighted average', modelled: false });
    expect(baseDraft.markdown).toContain('**Anti-dilution — Broad-based weighted average:**');
    for (const [type, label, phrase] of [
      ['narrow-based', 'Narrow-based weighted average', 'counting issued shares only'],
      ['full-ratchet', 'Full ratchet', 'drops all the way to the new lower price'],
      ['none', 'None', 'No anti-dilution protection'],
    ] as const) {
      const d = buildTermSheetDraft(ws, { ...base, antiDilution: type }, OPTS);
      expect(d.terms.antiDilution).toEqual({ type, label, modelled: false });
      expect(d.markdown).toContain(`**Anti-dilution — ${label}:**`);
      expect(d.markdown).toContain(phrase);
      expect(d.round).toEqual(baseDraft.round);
      expect(d.ownership).toEqual(baseDraft.ownership);
    }
    expect(baseDraft.markdown).toContain('the cap table model applies anti-dilution to convertible notes, not to this round\'s preferred stock');
  });

  it('board seats: fills founder / independent seats from the total and shows them; invalid seats throw', () => {
    expect(normalizeBoardSeats({ total: 3, investor: 1 })).toEqual({ total: 3, investor: 1, founder: 2, independent: 0 });
    expect(normalizeBoardSeats({ total: 5, investor: 2, founder: 1 })).toEqual({ total: 5, investor: 2, founder: 1, independent: 2 });
    expect(normalizeBoardSeats({ total: 5, investor: 2, independent: 1 })).toEqual({ total: 5, investor: 2, founder: 2, independent: 1 });
    expect(normalizeBoardSeats({ total: 5, investor: 1, founder: 2, independent: 2 })).toEqual({ total: 5, investor: 1, founder: 2, independent: 2 });

    const d = buildTermSheetDraft(ws, { ...base, boardSeats: { total: 3, investor: 1 } }, OPTS);
    expect(d.terms.boardSeats).toEqual({ total: 3, investor: 1, founder: 2, independent: 0 });
    expect(d.markdown).toContain('- **Board seats — 3 directors (1 new investor, 2 founders, 0 independent):** The board hires and fires the CEO and approves major decisions; the new investors designate 1 of 3 seats.');

    const two = buildTermSheetDraft(ws, { ...base, boardSeats: { total: 5, investor: 2, founder: 1, independent: 2 } }, OPTS);
    expect(two.markdown).toContain('- **Board seats — 5 directors (2 new investors, 1 founder, 2 independent):**');
    expect(two.markdown).toContain('the new investors designate 2 of 5 seats');

    expect(buildTermSheetDraft(ws, base, OPTS).terms.boardSeats).toBeNull();
    expect(buildTermSheetDraft(ws, base, OPTS).markdown).toContain('- **Board seats — not specified:**');

    const bad = (b: BoardSeatsInput, msg: string) => expect(() => normalizeBoardSeats(b)).toThrow(msg);
    bad({ total: 3, investor: 4 }, 'boardSeats.investor (4) cannot be more than total (3).');
    bad({ total: 3, investor: 1, founder: 3 }, 'boardSeats founder (3) + investor (1) cannot be more than total (3).');
    bad({ total: 3, investor: 1, independent: 3 }, 'boardSeats independent (3) + investor (1) cannot be more than total (3).');
    bad({ total: 3, investor: 1, founder: 1, independent: 2 }, 'boardSeats founder + investor + independent (4) must equal total (3).');
    bad({ total: 0, investor: 0 }, 'boardSeats.total must be a whole number of directors from 1 to 20.');
    bad({ total: 3.5, investor: 0 }, 'boardSeats.total must be a whole number of directors from 1 to 20.');
  });

  it('pro rata: none by default, a percent, and full pro rata', () => {
    const none = buildTermSheetDraft(ws, base, OPTS);
    expect(none.terms.proRataPct).toBeNull();
    expect(none.markdown).toContain('- **Pro rata rights — none:**');
    const half = buildTermSheetDraft(ws, { ...base, proRataPct: 50 }, OPTS);
    expect(half.terms.proRataPct).toBe(50);
    expect(half.markdown).toContain('- **Pro rata rights — 50% of its pro rata share in later rounds:** The investor may buy 50% of its pro rata share of each later priced round.');
    const zero = buildTermSheetDraft(ws, { ...base, proRataPct: 0 }, OPTS);
    expect(zero.markdown).toContain('- **Pro rata rights — 0% of its pro rata share in later rounds:**');
    expect(zero.markdown).toContain('gives the new investor no pro rata right');
    const full = buildTermSheetDraft(ws, { ...base, proRataPct: 100 }, OPTS);
    expect(full.markdown).toContain('- **Pro rata rights — full pro rata (100% of its pro rata share in later rounds):** The investor may buy its full pro rata share of each later priced round to keep its ownership percentage.');
  });

  it('pay-to-play: none by default, and a provision that converts a non-participating down-round preferred holder', () => {
    const none = buildTermSheetDraft(ws, base, OPTS);
    expect(none.terms.payToPlay).toBeNull();
    expect(none.terms.payToPlayText).toBe('none');
    expect(none.markdown).toContain('**Pay-to-play — none:** No pay-to-play provision');

    // Seed Fund bought 1M preferred for $4M ($4/share); a $1M round at $2M pre prices at $2, below its price.
    // It is not listed in participating, so it converts to common; ownership shares do not change.
    const downWs = {
      company: { name: 'Down Co', currency: 'USD' },
      capTable: {
        holders: [
          { id: 'f1', name: 'Founder', kind: 'founder' as const, shares: 1_000_000 },
          { id: 'seed', name: 'Seed Fund', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 4_000_000, series: 'Seed' } },
        ],
      },
    };
    const p2p = { appliesTo: ['Seed'] };
    const d = buildTermSheetDraft(downWs, { preMoney: 2_000_000, investment: 1_000_000, payToPlay: p2p }, OPTS);
    const r = computeCapTable({ ...downWs.capTable, round: { name: 'Priced round', investor: 'New investor', preMoney: 2_000_000, investment: 1_000_000, payToPlay: p2p } });
    expect(d.terms.payToPlay).toEqual(p2p);
    expect(d.terms.payToPlayText).toBe('non-participants convert to common; applies to Seed');
    expect(d.ownership.filter((o) => o.kind !== 'pool').map((o) => [o.holder, o.sharesAfter, o.pctAfter])).toEqual(r.rows.map((row) => [row.name, row.sharesAfter, row.pctAfter]));
    expect(rowOf(d, 'Option pool (unissued)')).toMatchObject({ sharesBefore: 0, sharesAfter: 0, pctAfter: 0 });
    expect(r.payToPlay[0]!.action).toBe('converted');
    expect(d.markdown).toContain('- **Pay-to-play — non-participants convert to common; applies to Seed:** In a down round, existing preferred holders who do not buy their pro rata share lose their liquidation preference and convert; those who participate keep their preferred stock and buy their share.');
  });
});

describe('Markdown escaping, currency, warnings and bad inputs', () => {
  it('escapes Markdown characters in the company name, round name, investor and holder names', () => {
    const ws = {
      company: { name: 'Acme *Labs* [Inc.] <b> & Co | #1', currency: 'USD' },
      capTable: { holders: [{ name: 'Ann_*1* | [x]', kind: 'founder' as const, shares: 1_000_000 }] },
    };
    const d = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, investor: 'Big_Fund | *Lead*', roundName: 'Seed #1' }, OPTS);
    expect(d.company).toBe('Acme *Labs* [Inc.] <b> & Co | #1'); // structured data stays raw
    expect(d.markdown).toContain('# Term Sheet — Acme \\*Labs\\* \\[Inc.\\] &lt;b&gt; &amp; Co \\| \\#1\n');
    expect(d.markdown).toContain('**Company:** Acme \\*Labs\\* \\[Inc.\\] &lt;b&gt; &amp; Co \\| \\#1  ');
    expect(d.markdown).toContain('| Round | Seed \\#1 |');
    expect(d.markdown).toContain('| Investor | Big\\_Fund \\| \\*Lead\\* |');
    expect(d.markdown).toContain('| Ann\\_\\*1\\* \\| \\[x\\] | 1,000,000 | 100% | 1,000,000 | 80% |');
    expect(d.markdown).toContain('| Big\\_Fund \\| \\*Lead\\* (Seed \\#1) | 0 | 0% | 250,000 | 20% |');
    expect(d.markdown).not.toContain('<b>');
    expect(d.ownership.find((o) => o.kind === 'founder')!.holder).toBe('Ann_*1* | [x]');
  });

  it('uses the workspace currency for money and the share price', () => {
    const ws = { company: { name: 'Euro Co', currency: 'EUR' }, capTable: { holders: [{ name: 'Ann', kind: 'founder' as const, shares: 1_000_000 }] } };
    const d = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000 }, OPTS);
    expect(d.currency).toBe('EUR');
    expect(d.markdown).toContain('| Amount | €1M |');
    expect(d.markdown).toContain('| Pre-money valuation | €4M |');
    expect(d.markdown).toContain('| Price per share | EUR 4.0000 |');
  });

  it('shows the modeler warnings in the notes, leaving out the founder-tracking note', () => {
    const ws = {
      company: { name: 'Warn Co', currency: 'USD' },
      capTable: {
        holders: [{ name: 'Ann', kind: 'founder' as const, shares: 1_000_000 }],
        optionsGranted: 500,
        optionGrants: [{ holder: 'Ann', shares: 100, strikePrice: 1 }],
      },
    };
    const d = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000 }, OPTS);
    expect(d.warnings.some((w) => w.includes('optionsGranted'))).toBe(true);
    expect(d.warnings.some((w) => w.startsWith('No holder is marked as a founder'))).toBe(false);
    expect(d.markdown).toContain('Notes:');
    expect(d.markdown).toContain('optionsGranted');
    expect(d.markdown).not.toContain('founder dilution is not tracked');
  });

  it('refuses inputs that cannot be priced or are invalid, with a clear message', () => {
    const ws = { company: { name: 'Bad Co', currency: 'USD' }, capTable: { holders: [{ name: 'Ann', kind: 'founder' as const, shares: 1_000_000 }] } };
    expect(() => buildTermSheetDraft({ company: { name: 'Empty' }, capTable: { holders: [] } }, { preMoney: 4_000_000, investment: 1_000_000 })).toThrow('The cap table needs at least one holder with shares.');
    expect(() => buildTermSheetDraft(ws, { preMoney: 0, investment: 1_000_000 })).toThrow('preMoney must be a positive number');
    expect(() => buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 0 })).toThrow('investment must be a positive number');
    expect(() => buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, antiDilution: 'bogus' as never })).toThrow('antiDilution must be one of none, broad-based, narrow-based, full-ratchet');
    expect(() => buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, boardSeats: { total: 2, investor: 3 } })).toThrow('boardSeats.investor (3) cannot be more than total (2).');
    expect(() => buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, proRataPct: 101 })).toThrow('proRataPct must be a number from 0 to 100');
    expect(() => buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, poolTopUp: { shares: 1 }, targetPoolPct: 10 })).toThrow('Give either poolTopUp or targetPoolPct, not both.');
    expect(() => buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, poolTopUp: { percentOfPost: 60 } })).toThrow('percentOfPost cannot be more than 50');
    expect(() => buildTermSheetDraft(ws, { preMoney: 1_000_000, investment: 1_000_000, poolTopUp: { percentOfPost: 50 } })).toThrow('The target option pool is too large for this round size.');
    // A post-money SAFE of $10M at a $10M cap would take 100% of the company.
    const safes = { company: { name: 'Safe Co' }, capTable: { holders: [{ name: 'Ann', kind: 'founder' as const, shares: 1_000_000 }], safes: [{ investor: 'Big', amount: 10_000_000, kind: 'post-money' as const, cap: 10_000_000 }] } };
    expect(() => buildTermSheetDraft(safes, { preMoney: 10_000_000, investment: 1_000_000 })).toThrow('Post-money SAFEs would convert into 95% or more of the company');
  });

  it('does not mutate the workspace or the round input', () => {
    const ws = structuredClone(sampleWs);
    const input: TermSheetRoundInput = { preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 }, liquidation: { multiple: 2, participating: true }, payToPlay: {}, boardSeats: { total: 3, investor: 1 } };
    const before = structuredClone({ ws, input });
    buildTermSheetDraft(ws, input, OPTS);
    expect({ ws, input }).toEqual(before);
  });
});

describe('key term notes (shared by the Markdown draft and the view panel, round 37)', () => {
  const ws = {
    company: { name: 'Notes Co', currency: 'USD' },
    capTable: { holders: [{ name: 'Ann', kind: 'founder' as const, shares: 1_000_000 }] },
  };

  /** The "- **Name — value:** note" lines of the Markdown's Key terms section. */
  const markdownTerms = (md: string): Array<{ name: string; value: string; note: string }> => {
    const section = md.split('## Key terms\n')[1]?.split('\n\n')[0] ?? '';
    return section.split('\n').filter(Boolean).map((line) => {
      const m = /^- \*\*(.+?) — (.+?):\*\* (.*)$/.exec(line);
      if (!m) throw new Error(`not a key term line: ${line}`);
      return { name: m[1]!, value: m[2]!, note: m[3]! };
    });
  };

  it('lists the six key terms in the order the Markdown states them, with the same notes', () => {
    const d = buildTermSheetDraft(sampleWs, { preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 10 }, investor: 'Lead investor', roundName: 'Series A', liquidation: { multiple: 1, participating: false }, antiDilution: 'broad-based', boardSeats: { total: 3, investor: 1 }, proRataPct: 100 }, OPTS);
    const notes = termSheetKeyTermNotes(d.terms);
    expect(notes.map((n) => n.name)).toEqual(['Liquidation preference', 'Option pool', 'Anti-dilution', 'Board seats', 'Pro rata rights', 'Pay-to-play']);
    expect(notes).toEqual(markdownTerms(d.markdown));
    expect(notes[0]).toEqual({ name: 'Liquidation preference', value: '1x non-participating', note: 'In a sale or wind-up the investor takes the greater of 1x its money back or its as-converted common share, so it does not double-dip.' });
    expect(notes[2].note).toContain('broad-based weighted-average basis');
    expect(notes[4].value).toBe('full pro rata (100% of its pro rata share in later rounds)');
    expect(notes[5].value).toBe('none');
  });

  it('matches the Markdown for every term variant: no board seats, no top-up, pro rata, liquidation, pay-to-play', () => {
    const cases: Array<[string, TermSheetRoundInput]> = [
      ['defaults', { preMoney: 4_000_000, investment: 1_000_000 }],
      ['pro rata 0', { preMoney: 4_000_000, investment: 1_000_000, proRataPct: 0 }],
      ['pro rata 50', { preMoney: 4_000_000, investment: 1_000_000, proRataPct: 50 }],
      ['2x participating capped at 3x, seniority 2', { preMoney: 4_000_000, investment: 1_000_000, liquidation: { multiple: 2, participating: true, participationCap: 3, seniority: 2 } }],
      ['uncapped participating', { preMoney: 4_000_000, investment: 1_000_000, liquidation: { multiple: 2, participating: true } }],
      ['no preference', { preMoney: 4_000_000, investment: 1_000_000, liquidation: { multiple: 0 } }],
      ['narrow-based, board 5 seats', { preMoney: 4_000_000, investment: 1_000_000, antiDilution: 'narrow-based', boardSeats: { total: 5, investor: 2, founder: 1 } }],
      ['pay-to-play common', { preMoney: 4_000_000, investment: 1_000_000, payToPlay: {} }],
      ['pay-to-play lesser series', { preMoney: 4_000_000, investment: 1_000_000, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 }, appliesTo: ['Seed'] } }],
    ];
    for (const [what, input] of cases) {
      const d = buildTermSheetDraft(ws, input, OPTS);
      expect(termSheetKeyTermNotes(d.terms), what).toEqual(markdownTerms(d.markdown));
    }
    const plain = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000 }, OPTS);
    const notes = termSheetKeyTermNotes(plain.terms);
    expect(notes[1].note).toBe('No new option shares are created before this round; the unissued pool stays as it is on the cap table.');
    expect(notes[3].value).toBe('not specified');
    expect(notes[4].value).toBe('none');
    expect(notes[5].note).toContain('No pay-to-play provision');
    expect(notes[5].note).not.toContain('In a down round');
    const zero = termSheetKeyTermNotes(buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000, proRataPct: 0 }, OPTS).terms)[4];
    expect(zero.value).toBe('0% of its pro rata share in later rounds');
    expect(zero.note).toContain('no pro rata right');
  });
});
