/**
 * Dissolution Event in the assistant's text (exitLines) (2026-12-23): the hand-computed cases of
 * code/test/waterfall.dissolution.test.ts, as the model reads them.
 */
import { describe, expect, it } from 'vitest';
import { exitLines } from '../src/summaries';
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
      '- Dissolution Event: the company shuts down and distributes what is left. Each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event); convertible notes are repaid their principal as debt; preferred stock takes its preference, or converts if that pays more; common last.',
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
});
