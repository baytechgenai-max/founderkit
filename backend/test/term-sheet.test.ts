/**
 * Draft term sheet in the tool schema and the workspace report (2026-12-24, round 36): term_sheet_draft takes the
 * cap_table_modeler round fields plus antiDilution and boardSeats (no save), and builds the Markdown term sheet and
 * the structured numbers from the same priced-round model as computeCapTable. The numbers are the hand-checked ones
 * of code/test/term-sheet.test.ts on the bundled sample company.
 */
import { describe, expect, it } from 'vitest';
import type { TermSheetRoundInput } from '@founderkit/core';
import { termSheetDraftReport } from '../src/summaries';
import { emptyWorkspace, sampleWorkspace, type Workspace } from '../src/store';
import { describeIssue, termSheetDraftSchema } from '../src/tools/schemas';

const NOW = new Date('2026-12-24T12:00:00Z');
const OPTS = { asOf: '2026-12-24' };
const sample = (): Workspace => sampleWorkspace(NOW);

describe('term_sheet_draft fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(termSheetDraftSchema.safeParse(args).error!.issues[0]);

  it('accepts the round inputs and the stated term-sheet terms', () => {
    expect(termSheetDraftSchema.safeParse({ preMoney: 24_000_000, investment: 6_000_000 }).success).toBe(true);
    const full = {
      preMoney: 24_000_000,
      investment: 6_000_000,
      poolTopUp: { percentOfPost: 10 },
      liquidation: { multiple: 2, participating: true, participationCap: 3, seniority: 1 },
      antiDilution: 'narrow-based',
      boardSeats: { total: 5, investor: 2, founder: 2, independent: 1 },
      proRataPct: 100,
      payToPlay: { participating: ['founder-1'], appliesTo: ['Seed'], convertTo: { name: 'Shadow', multiple: 0.5 } },
      investor: 'Acme Ventures',
      roundName: 'Series A',
      closeDate: '2027-01-15',
    };
    expect(termSheetDraftSchema.safeParse(full).success).toBe(true);
    expect(termSheetDraftSchema.safeParse({ ...full, poolTopUp: { shares: 500_000 } }).success).toBe(true);
    expect(termSheetDraftSchema.safeParse({ preMoney: 1, investment: 1, antiDilution: 'none', boardSeats: { total: 1, investor: 0 }, payToPlay: {} }).success).toBe(true);
    expect(termSheetDraftSchema.safeParse({ ...full, boardSeats: { total: 3, investor: 1 } }).success).toBe(true);
  });

  it('requires preMoney and investment', () => {
    expect(bad({})).toBe('preMoney: Invalid input: expected number, received undefined');
    expect(bad({ preMoney: 24_000_000 })).toBe('investment: Invalid input: expected number, received undefined');
    expect(bad({ investment: 6_000_000 })).toBe('preMoney: Invalid input: expected number, received undefined');
  });

  it('has no save field: save is refused as an unknown field, naming the valid fields', () => {
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, save: false })).toBe(
      'Unknown field save. Valid fields: preMoney, investment, poolTopUp, targetPoolPct, liquidation, antiDilution, boardSeats, proRataPct, payToPlay, investor, roundName, closeDate.',
    );
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, amount: 6_000_000 })).toContain('Unknown field amount.');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, boardSeats: { total: 3, investor: 1, ceo: 1 } })).toContain('boardSeats: Unknown field ceo.');
  });

  it('refuses bad values and names the field', () => {
    expect(bad({ preMoney: 0, investment: 6_000_000 })).toBe('preMoney: preMoney must be more than 0');
    expect(bad({ preMoney: 24_000_000, investment: 0 })).toBe('investment: investment must be more than 0');
    expect(bad({ preMoney: 'lots', investment: 6_000_000 })).toBe('preMoney: Invalid input: expected number, received string');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 51 } })).toBe('poolTopUp.percentOfPost: percentOfPost cannot be more than 50.');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 1, percentOfPost: 10 } })).toBe('poolTopUp.percentOfPost: Give poolTopUp shares or percentOfPost, not both.');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: {} })).toBe('poolTopUp.shares: poolTopUp needs shares or percentOfPost.');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 1 }, targetPoolPct: 10 })).toBe('poolTopUp: Give either poolTopUp or targetPoolPct, not both.');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 51 })).toBe('targetPoolPct: Too big: expected number to be <=50');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, liquidation: { multiple: 11 } })).toBe('liquidation.multiple: Too big: expected number to be <=10');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, liquidation: { participating: 'yes' } })).toBe('liquidation.participating: Invalid input: expected boolean, received string');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, antiDilution: 'ratchet' })).toContain('antiDilution: ');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, boardSeats: { total: 0, investor: 0 } })).toBe('boardSeats.total: total must be at least 1');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, boardSeats: { total: 3, investor: 4 } })).toBe('boardSeats.investor: investor (4) cannot be more than total (3).');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, boardSeats: { total: 3, investor: 1, founder: 3 } })).toBe('boardSeats.founder: founder (3) + investor (1) cannot be more than total (3).');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, boardSeats: { total: 3, investor: 1, founder: 1, independent: 2 } })).toBe('boardSeats.total: founder + investor + independent (4) must equal total (3).');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, boardSeats: { total: 3.5, investor: 0 } })).toBe('boardSeats.total: Use a whole number of directors.');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, proRataPct: 101 })).toBe('proRataPct: Too big: expected number to be <=100');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, payToPlay: { participating: 'founder-1' } })).toContain('payToPlay.participating: ');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, investor: '   ' })).toBe('investor: investor must not be blank');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, roundName: 'x'.repeat(81) })).toBe('roundName: Too big: expected string to have <=80 characters');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, closeDate: '2026-02-30' })).toBe('closeDate: Not a calendar date');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, closeDate: '2026-2-1' })).toBe('closeDate: Use YYYY-MM-DD');
    expect(bad({ preMoney: 24_000_000, investment: 6_000_000, closeDate: '2200-01-01' })).toBe('closeDate: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
  });

  it('keeps the field descriptions in the JSON schema the model sees', () => {
    const std = termSheetDraftSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required).toEqual(['preMoney', 'investment']);
    expect(json.properties.preMoney.description).toContain('Pre-money valuation');
    expect(json.properties.investment.description).toContain('the amount');
    expect(json.properties.poolTopUp.description).toContain('Option pool top-up');
    expect(json.properties.liquidation.properties.participating.description).toContain('Default false');
    expect(json.properties.antiDilution.enum).toEqual(['none', 'broad-based', 'narrow-based', 'full-ratchet']);
    expect(json.properties.boardSeats.properties.total.type).toBe('integer');
    expect(json.properties.boardSeats.properties.total.minimum).toBe(1);
    expect(json.properties.boardSeats.properties.total.maximum).toBe(20);
    expect(json.properties.proRataPct.maximum).toBe(100);
    expect(json.properties.payToPlay.type).toBe('object');
    expect(json.properties.investor.description).toContain('Default "New investor"');
    expect(json.properties.closeDate.description).toContain('YYYY-MM-DD');
  });
});

describe('the term sheet report on the sample workspace', () => {
  const ws = sample();
  const input: TermSheetRoundInput = {
    preMoney: 24_000_000,
    investment: 6_000_000,
    poolTopUp: { percentOfPost: 10 },
    investor: 'Lead investor',
    roundName: 'Series A',
    liquidation: { multiple: 1, participating: false },
    antiDilution: 'broad-based',
    boardSeats: { total: 3, investor: 1 },
    proRataPct: 100,
  };
  const d = termSheetDraftReport(ws, input, OPTS);

  it('reads the company name and currency from the workspace and heads the draft', () => {
    expect(d.company).toBe('Lumen Labs (sample)');
    expect(d.currency).toBe('USD');
    expect(d.markdown.startsWith('# Term Sheet — Lumen Labs (sample)\n')).toBe(true);
    expect(d.markdown).toContain('**Company:** Lumen Labs (sample)  ');
    expect(d.markdown).toContain('**Date:** [DATE]  ');
    expect(d.markdown).toContain('## The round');
    expect(d.markdown).toContain('## Ownership');
    expect(d.markdown).toContain('## Key terms');
    expect(d.markdown).toContain('It is not legal advice');
  });

  it('has the round numbers and the ownership table matching the modeler', () => {
    expect(d.round.preMoney).toBe(24_000_000);
    expect(d.round.investment).toBe(6_000_000);
    expect(d.round.postMoney).toBe(30_000_000);
    expect(d.round.pricePerShare).toBeCloseTo(2.04804948, 6);
    expect(d.round.newShares).toBeCloseTo(2_929_616.72, 2);
    expect(d.round.fullyDilutedSharesAfter).toBeCloseTo(14_648_083.62, 2);
    expect(d.ownership.map((o) => o.holder)).toEqual([
      'Maya (CEO)',
      'Jonas (CTO)',
      'Advisors',
      'Options granted',
      'Cedar Angels',
      'Harbor Capital',
      'Option pool (unissued)',
      'Lead investor (Series A)',
    ]);
    expect(d.ownership.find((o) => o.holder === 'Maya (CEO)')!.pctAfter).toBeCloseTo(30.7207, 4);
    expect(d.ownership.find((o) => o.holder === 'Cedar Angels')!.sharesAfter).toBeCloseTo(665_853.66, 2);
    expect(d.ownership.find((o) => o.holder === 'Harbor Capital')!.sharesAfter).toBeCloseTo(887_804.88, 2);
    expect(d.ownership.find((o) => o.holder === 'Lead investor (Series A)')!.pctAfter).toBe(20);
    expect(d.markdown).toContain('| Price per share | USD 2.0480 |');
    expect(d.markdown).toContain('| Post-money valuation | $30M |');
    expect(d.markdown).toContain('| Fully diluted shares after | 14,648,084 |');
    expect(d.markdown).toContain('| Maya (CEO) | 4,500,000 | 49.5% | 4,500,000 | 30.7% |');
    expect(d.markdown).toContain('| Cedar Angels | 0 | 0% | 665,854 | 4.5% |');
    expect(d.markdown).toContain('| Lead investor (Series A) | 0 | 0% | 2,929,617 | 20% |');
    expect(d.markdown).toContain('| **Total** | 9,100,000 | 100% | 14,648,084 | 100% |');
  });

  it('states the key terms and the replaced-round note', () => {
    expect(d.terms.liquidation.text).toBe('1x non-participating');
    expect(d.terms.optionPool.text).toBe('10% of post-money fully diluted (1,064,808 new shares)');
    expect(d.terms.antiDilution).toEqual({ type: 'broad-based', label: 'Broad-based weighted average', modelled: false });
    expect(d.terms.boardSeats).toEqual({ total: 3, investor: 1, founder: 2, independent: 0 });
    expect(d.terms.proRataPct).toBe(100);
    expect(d.terms.payToPlay).toBeNull();
    expect(d.markdown).toContain('- **Board seats — 3 directors (1 new investor, 2 founders, 0 independent):**');
    expect(d.markdown).toContain('- The saved priced round (Series A) is replaced by this draft');
    expect(d.markdown).toContain('Anti-dilution and board seats are stated terms');
  });

  it('escapes a company name with Markdown characters from the saved profile', () => {
    const named: Workspace = { ...sample(), company: { ...sample().company, name: 'Acme *Labs* [Inc.] <b> & Co | #1' } };
    const out = termSheetDraftReport(named, input, OPTS);
    expect(out.company).toBe('Acme *Labs* [Inc.] <b> & Co | #1');
    expect(out.markdown).toContain('# Term Sheet — Acme \\*Labs\\* \\[Inc.\\] &lt;b&gt; &amp; Co \\| \\#1\n');
    expect(out.markdown).not.toContain('<b>');
    expect(out.markdown).toContain('**Company:** Acme \\*Labs\\* \\[Inc.\\] &lt;b&gt; &amp; Co \\| \\#1  ');
  });

  it('throws a clear error when the round cannot be priced', () => {
    const empty: Workspace = emptyWorkspace(NOW);
    expect(() => termSheetDraftReport(empty, input, OPTS)).toThrow('The cap table needs at least one holder with shares.');
    expect(() => termSheetDraftReport(ws, { ...input, preMoney: 0 }, OPTS)).toThrow('preMoney must be a positive number');
    expect(() => termSheetDraftReport(ws, { ...input, poolTopUp: { percentOfPost: 50 }, preMoney: 1_000_000, investment: 6_000_000 }, OPTS)).toThrow('The target option pool is too large for this round size.');
  });
});
