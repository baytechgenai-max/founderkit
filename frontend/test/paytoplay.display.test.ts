/**
 * Pay-to-play in the cap table view (2026-12-22): the Pay-to-play tables (holders and round, with vs without),
 * the exit waterfall "vs" without the provision, the editors, and the same figures as the assistant's text.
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

const render = (ws: Workspace, exitValue = 2_000_000): string =>
  captable.render({ view: 'captable', today: '2026-12-22', month: '2026-12', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&gt;/g, '>').replace(/\s+/g, ' ');

// Case 1 of code/test/captable.paytoplay.test.ts: Seed 3M at 1.00, Series A 4M pre / 2M at 4/9; total 13.5M.
const base = {
  holders: [
    { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
  ],
  round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000, payToPlay: {} },
};

describe('cap table view: pay-to-play', () => {
  it('shows the converted holder and the round with vs without pay-to-play', () => {
    const html = render(wsOf(base));
    const t = text(html);
    expect(t).toContain('Pay-to-play');
    expect(t).toContain('Series A: Seed fund Seed Converts to common $3M → $0 vs $3M 22.2% vs 22.2%');
    // Total preferences: 2M with, 5M without; founders and existing holders the same.
    expect(t).toContain('Series A $2M vs $5M 44.4% vs 44.4% 66.7% vs 66.7%');
    // Exit at 2M: Series A takes its 2M preference; common gets nothing; without pay-to-play Seed takes 1.2M.
    expect(t).toContain('vs $1.2M');
    const summary = summarize('captable', wsOf(base), '2026-12-22', 'w.json');
    expect(summary).toContain('does not participate in Series A');
    expect(summary).toContain('giving up its $3M liquidation preference');
    expect(summary).toContain('Liquidation preferences $2M (1x non-participating');
  });

  it('shows a participant buying its pro rata share', () => {
    const ws = wsOf({ ...base, round: { ...base.round, payToPlay: { participating: ['seed'] } } });
    const t = text(render(ws, 20_000_000));
    expect(t).toContain('Series A: Seed fund Seed Participates $3M → $3.67M vs $3M 33.3% vs 22.2%');
    expect(t).toContain('Pro rata in Series A: Seed fund $667K; the new investors put in $1.33M.');
    // Exit at 20M: the pro-rata shares pay 2.22M against nothing without pay-to-play; the new investor 4.44M vs 6.67M.
    expect(t).toContain('Seed fund (pro rata, Series A) 11.1% Converts $2.22M vs $0');
    expect(t).toContain('A fund (Series A) 22.2% Converts $4.44M vs $6.67M');
  });

  it('names the lesser series and its reduced preference', () => {
    const ws = wsOf({ ...base, round: { ...base.round, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 } } } });
    const t = text(render(ws, 4_000_000));
    expect(t).toContain('Series A: Seed fund Seed Converts to Shadow $3M → $1.5M vs $3M 22.2% vs 22.2%');
    expect(t).toContain('Series A $3.5M vs $5M');
  });

  it('edits pay-to-play on the priced round and on later rounds', () => {
    const withLater = wsOf({ ...base, laterRounds: [{ name: 'Series B', preMoney: 5_000_000, investment: 1_000_000, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 }, participating: ['seed'] } }] });
    const html = render(withLater);
    expect(html).toContain("data-s='round' data-k='payToPlay'");
    expect(html).toContain("<option value='common' selected>Yes: non-participants convert to common</option>");
    expect(html).toContain("data-s='round' data-k='payToPlayParticipating'");
    expect(html).toContain("data-s='later' data-i='0' data-k='payToPlay'");
    expect(html).toContain("<option value='lesser' selected>Yes: to a 0.5x shadow series</option>");
    expect(html).toContain("data-s='later' data-i='0' data-k='payToPlayParticipating' value='seed'");
    // Without a provision no Pay-to-play results section appears (the editor control is still there).
    expect(render(wsOf({ ...base, round: { ...base.round, payToPlay: undefined } }))).not.toContain('<h2>Pay-to-play</h2>');
  });
});
