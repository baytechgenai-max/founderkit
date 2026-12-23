/**
 * Dissolution Event in the assistant's text (exitLines) (2026-12-23): the hand-computed cases of
 * code/test/waterfall.dissolution.test.ts, as the model reads them.
 */
import { describe, expect, it } from 'vitest';
import { exitLines, summarize } from '../src/summaries';
import type { Workspace } from '../src/store';

const ws = (capTable: Workspace['capTable']): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway: {},
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

// Founders 8M common; Seed fund 2M preferred shares bought for $2M (1x non-participating); SAFE $1M post-money
// at a $10M cap. No priced round.
const mixed: Workspace['capTable'] = {
  holders: [
    { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
  ],
  safes: [{ id: 's1', investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }],
};

describe('exitLines: a sale and a dissolution at the same value', () => {
  it('$15M sale: the SAFE converts ($1.5M); dissolution: Purchase Amount back ($1M)', () => {
    const sale = exitLines(ws(mixed), 15_000_000);
    expect(sale[0]).toBe('Exit at $15M through the liquidation waterfall: Founders $10.8M (common), Seed fund $2.7M (converts), Safe holder $1.5M (converts).');
    expect(sale).toHaveLength(1);
    const diss = exitLines(ws(mixed), 15_000_000, { dissolution: true });
    expect(diss[0]).toBe('Dissolution at $15M through the liquidation waterfall: Founders $11.2M (common), Seed fund $2.8M (converts), Safe holder $1M (Purchase Amount back).');
    expect(diss[1]).toBe(
      '- Dissolution Event: the company shuts down and distributes what is left. Each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event); convertible notes are repaid their principal as debt (interest is not counted without an exit date); preferred stock takes its preference, or converts if that pays more; common last.',
    );
    // The SAFE has no conversion breakpoint in a dissolution.
    expect(diss.join('\n')).not.toContain('Safe holder converts above');
  });

  it('a short dissolution shares the proceeds pari passu: $2.5M pays Seed $1.67M and the SAFE $833K', () => {
    const diss = exitLines(ws(mixed), 2_500_000, { dissolution: true });
    expect(diss[0]).toBe('Dissolution at $2.5M through the liquidation waterfall: Seed fund $1.67M (preference), Safe holder $833K (Purchase Amount back), Founders $0 (common).');
  });

  it('a discount-only SAFE before a round is labelled Purchase Amount back in a dissolution', () => {
    const w = ws({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }], safes: [{ id: 's', investor: 'Discount safe', amount: 500_000, discountPct: 20 }] });
    expect(exitLines(w, 10_000_000, { dissolution: true })[0]).toBe('Dissolution at $10M through the liquidation waterfall: Founders $9.5M (common), Discount safe $500K (Purchase Amount back).');
  });

  it('after a priced round a dissolution reads the same as a sale, without the SAFE Purchase Amount note', () => {
    const w = ws({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      safes: [{ id: 's', investor: 'Safe holder', amount: 500_000, cap: 8_000_000 }],
      round: { name: 'Series A', investor: 'A fund', preMoney: 20_000_000, investment: 5_000_000 },
    });
    const sale = exitLines(w, 10_000_000);
    const diss = exitLines(w, 10_000_000, { dissolution: true });
    expect(diss[0]).toBe(sale[0]!.replace(/^Exit at /, 'Dissolution at '));
    expect(diss[0]).toContain('Safe holder $500K (preference)');
    expect(diss[1]).toBe('- Dissolution Event: the company shuts down and distributes what is left (creditors and debt first). Preferred stock takes its preference, or converts if that pays more; common last.');
    expect(diss.join('\n')).not.toContain('Purchase Amount back');
  });

  it('a cap table that cannot be computed says Dissolution, not Exit', () => {
    // A SAFE that would need more than the round gives it.
    const bad = ws({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      safes: [{ id: 's', investor: 'Huge', amount: 100_000_000, cap: 1 }],
      round: { name: 'Series A', investor: 'A', preMoney: 1_000_000, investment: 100_000 },
    });
    expect(exitLines(bad, 10_000_000, { dissolution: true })[0]).toMatch(/^Dissolution: cannot be computed \(/);
  });

  it('only notes: the dissolution note says they are repaid their principal as debt', () => {
    // Founders 1,000,000 common; a $300,000 note (no SAFEs). $500K: the note (debt) is repaid its principal
    // first and the founders get $200,000.
    const w = ws({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }], notes: [{ id: 'n', investor: 'Note holder', principal: 300_000 }] });
    const diss = exitLines(w, 500_000, { dissolution: true });
    expect(diss[0]).toBe('Dissolution at $500K through the liquidation waterfall: Note holder $300K (debt), Founders $200K (common).');
    expect(diss[1]).toBe('- Dissolution Event: the company shuts down and distributes what is left (creditors and debt first). Convertible notes are repaid their principal as debt (interest is not counted without an exit date); preferred stock takes its preference, or converts if that pays more; common last.');
  });

  it('with an exitDate the note debt includes interest accrued to it, in a dissolution and a sale', () => {
    // $300,000 note at 10% from 2025-01-01 to the exit date 2026-01-01 (365 days): 30,000 interest, debt 330,000.
    // Founders 1,000,000 common; a $500,000 exit pays the note 330,000 and the founders 170,000.
    const w = ws({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }],
      notes: [{ id: 'n', investor: 'Note holder', principal: 300_000, interestRatePct: 10, issueDate: '2025-01-01' }],
    });
    const diss = exitLines(w, 500_000, { dissolution: true, exitDate: '2026-01-01' });
    expect(diss[0]).toBe('Dissolution at $500K through the liquidation waterfall: Note holder $330K (debt), Founders $170K (common).');
    expect(diss[1]).toBe('- Dissolution Event: the company shuts down and distributes what is left (creditors and debt first). Convertible notes are repaid their principal plus interest accrued to 2026-01-01 as debt; preferred stock takes its preference, or converts if that pays more; common last.');
    // A sale before a priced round: the same debt, said in one line.
    const sale = exitLines(w, 500_000, { exitDate: '2026-01-01' });
    expect(sale[0]).toBe('Exit at $500K through the liquidation waterfall: Note holder $330K (debt), Founders $170K (common).');
    expect(sale[1]).toBe('- A sale before a priced round: convertible notes are repaid their principal plus interest accrued to 2026-01-01 as debt ahead of every SAFE and share.');
    // Without an exit date the sale line says interest is not counted.
    expect(exitLines(w, 500_000)[1]).toBe('- A sale before a priced round: convertible notes are repaid their principal as debt (interest is not counted without an exit date) ahead of every SAFE and share.');
    // The cap table summary a text-only host reads carries the accrued figures (round 28 QA: it named the exit date
    // but no interest or debt amount for simple interest).
    const summary = summarize('captable', w, '2026-12-23', 'w.json', 'no', { exitDate: '2026-01-01' });
    expect(summary).toContain('Note holder: interest accrued to 2026-01-01 is $30K over 365 days, so the debt repaid ahead of all stock is $330K.');
    expect(summary).toContain('Liquidation preferences $330K (1x non-participating, seniority 1)');
    expect(summarize('captable', w, '2026-12-23', 'w.json', 'no')).not.toContain('interest accrued to');
  });

  it('with a SAFE and a note, an exitDate puts the accrued interest in the note debt paid first', () => {
    // SAFE $1M at a $10M cap (10% post-money); note $300,000 at 10% from 2025-01-01; exitDate 2026-01-01: debt
    // 330,000. $15M dissolution: note 330,000, SAFE 1,000,000 back, preferred Seed 2M (converts), founders rest.
    const w = ws({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
      ],
      safes: [{ id: 's1', investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }],
      notes: [{ id: 'n', investor: 'Note holder', principal: 300_000, interestRatePct: 10, issueDate: '2025-01-01' }],
    });
    const diss = exitLines(w, 15_000_000, { dissolution: true, exitDate: '2026-01-01' });
    expect(diss[0]).toContain('Note holder $330K (debt)');
    expect(diss[1]).toContain('convertible notes are repaid their principal plus interest accrued to 2026-01-01 as debt;');
    // After a priced round the notes have converted: the exit date changes nothing.
    const after = ws({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      notes: [{ id: 'n', investor: 'Note holder', principal: 300_000, interestRatePct: 10, issueDate: '2025-01-01', cap: 5_000_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
    });
    expect(exitLines(after, 15_000_000, { exitDate: '2030-01-01' })).toEqual(exitLines(after, 15_000_000));
  });

  it('the discount-only sale warning is left out of a dissolution summary, as in the view', () => {
    // $500,000, 20% discount, no cap: a sale before a round can take up to $625,000 (the warning); a dissolution
    // pays the Purchase Amount by section 1(c), so the warning does not apply.
    const w = ws({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }], safes: [{ id: 's', investor: 'Discount safe', amount: 500_000, discountPct: 20 }] });
    expect(summarize('captable', w, '2026-12-23', 'workspace.json', 'no')).toContain('discount-only SAFE can take more');
    const diss = summarize('captable', w, '2026-12-23', 'workspace.json', 'no', { dissolution: true });
    expect(diss).not.toContain('discount-only SAFE can take more');
    expect(diss).toContain('Cap table: Founders 100%.');
    expect(exitLines(w, 10_000_000, { dissolution: true })[0]).toBe('Dissolution at $10M through the liquidation waterfall: Founders $9.5M (common), Discount safe $500K (Purchase Amount back).');
  });

  it('after later rounds a dissolution reads like the sale, after the last round', () => {
    // Founders 8M; SAFE $500K at an $8M cap; Series A $5M at $20M pre; Series B $10M at $60M pre. After Series
    // B the SAFEs are Safe Preferred Stock, so the dissolution equals the sale at every exit.
    const w = ws({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      safes: [{ id: 's', investor: 'Safe holder', amount: 500_000, cap: 8_000_000 }],
      round: { name: 'Series A', investor: 'A fund', preMoney: 20_000_000, investment: 5_000_000 },
      laterRounds: [{ name: 'Series B', investor: 'B fund', preMoney: 60_000_000, investment: 10_000_000 }],
    });
    for (const exit of [2_000_000, 10_000_000, 50_000_000, 200_000_000]) {
      const sale = exitLines(w, exit);
      const diss = exitLines(w, exit, { dissolution: true });
      expect(diss[0]).toBe(sale[0]!.replace(/^Exit at /, 'Dissolution at '));
      expect(diss[0]).toContain('after Series B');
      expect(diss.join('\n')).not.toContain('Purchase Amount back');
    }
  });
});
