/**
 * Option pool top-up before a priced round in the cap table view (2026-12-23, round 30): the unissued pool row,
 * its percent, the summary text and the editor fields for poolTopUp shares / percentOfPost.
 */
import { describe, expect, it } from 'vitest';
import { summarize } from '../../backend/src/summaries';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

const wsOf = (capTable: unknown): Workspace =>
  ({
    isSample: false,
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable,
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

const render = (ws: Workspace, exitValue = 15_000_000): string =>
  captable.render({ view: 'captable', today: '2026-07-01', month: '2026-07', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&gt;/g, '>').replace(/\s+/g, ' ');

// Founder 6M, Seed fund 2M preferred ($2M, 1x non-participating); Series A $3M at $12M pre, 1,000,000 share top-up.
const company = {
  holders: [
    { id: 'founder', name: 'Founder', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
  ],
  optionPoolAvailable: 0,
};
const fixed = { ...company, round: { name: 'Series A', investor: 'A fund', preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { shares: 1_000_000 } } };

describe('cap table view: option pool top-up', () => {
  it('shows the unissued pool row and percent for poolTopUp shares', () => {
    const t = text(render(wsOf(fixed)));
    // Founder 53.3%, A fund 20%, Seed 17.8%, pool 8.9%.
    expect(t).toContain('Option pool (unissued) pool – 8.9% $1.33M');
    expect(t).toContain('Founder founder 75% 53.3% $8M');
    expect(t).toContain('Seed fund investor 25% 17.8% $2.67M');
    expect(t).toContain('A fund (Series A) new-investor – 20% $3M');
    // The "after" note names the pool top-up as a diluter.
    expect(t).toContain('existing holders are diluted by the option pool top-up');
    // Exit: all three convert at $15M (p = 15M / 10.25M); the pool is not paid.
    expect(t).toContain('Founder 58.5% Common $8.78M');
    expect(t).not.toContain('Option pool (unissued) pool $');
  });

  it('shows the pool at 10% for poolTopUp percentOfPost', () => {
    const pct = { ...company, round: { name: 'Series A', investor: 'A fund', preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { percentOfPost: 10 } } };
    const t = text(render(wsOf(pct)));
    expect(t).toContain('Option pool (unissued) pool – 10% $1.5M');
    expect(t).toContain('Founder founder 75% 52.5% $7.88M');
    expect(t).toContain('Seed fund investor 25% 17.5% $2.63M');
    expect(t).toContain('A fund (Series A) new-investor – 20% $3M');
    const summary = summarize('captable', wsOf(pct), '2026-07-01', 'w.json');
    expect(summary).toContain('Option pool (unissued) 10%');
  });

  it('the editor has pool top-up shares and percent fields with the saved values; the summary agrees', () => {
    const html = render(wsOf(fixed));
    expect(html).toContain("data-s='round' data-k='poolTopUp.shares' value='1000000'");
    expect(html).toContain("data-s='round' data-k='poolTopUp.percentOfPost' value='0'");
    expect(html).toContain("data-k='targetPoolPct'");
    const summary = summarize('captable', wsOf(fixed), '2026-07-01', 'w.json');
    expect(summary).toContain('Cap table after Series A: Founder 53.3%, A fund (Series A) 20%, Seed fund 17.8%, Option pool (unissued) 8.9%.');
  });

  it('refuses a bad poolTopUp with a banner (negative shares)', () => {
    const bad = { ...company, round: { name: 'Series A', investor: 'A fund', preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { shares: -5 } } };
    const t = text(render(wsOf(bad)));
    expect(t).toContain('poolTopUp.shares cannot be negative');
  });

  it('without poolTopUp the pool row is absent, as before', () => {
    const plain = { ...company, round: { name: 'Series A', investor: 'A fund', preMoney: 12_000_000, investment: 3_000_000 } };
    const t = text(render(wsOf(plain)));
    expect(t).not.toContain('Option pool (unissued)');
    expect(t).toContain('Founder founder 75% 60%');
  });
});
