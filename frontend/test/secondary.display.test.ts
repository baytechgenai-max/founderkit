/**
 * Secondary sales in the cap table view (2026-12-23): the Secondary sales table (seller, buyer, shares, price,
 * proceeds, seller before -> after, buyer after), the buyer's row in the ownership table, the exit waterfall,
 * the editor, and the same figures as the assistant's text.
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

const render = (ws: Workspace, exitValue = 20_000_000): string =>
  captable.render({ view: 'captable', today: '2026-12-23', month: '2026-12', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&gt;/g, '>').replace(/\s+/g, ' ');

// Case 1 of code/test/captable.secondary.test.ts: Founders 6M common, Seed fund 3M preferred (3M invested, 1.00);
// Series A 4M pre / 2M -> price 4/9, total 13.5M. Founders sell 1M common at the round price to Early bird:
// $444,444.44; Founders 5M (37.037%), Early bird 1M (7.4074%), Seed 3M (22.2022%), A fund 4.5M (33.3333%).
const base = {
  holders: [
    { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
  ],
  round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000 },
  secondaries: [{ seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird', kind: 'investor' } }],
};

describe('cap table view: secondary sales', () => {
  it('the Secondary sales Total row sits under the same columns as the sale rows: shares under Shares sold, proceeds under Proceeds (QA round 46)', () => {
    // The Total row once began with an extra empty cell, so the shares total showed under Price and the proceeds
    // total under Seller after. The flattened text looked right because the empty cells vanish in it.
    const ws = wsOf(base);
    const html = render(ws);
    const start = html.indexOf('Secondary sales</caption>');
    const body = html.slice(start, html.indexOf('</table>', start));
    const cellsOf = (tr: string): string[] => tr.split(/<t[hd][^>]*>/).slice(1).map((c) => c.replace(/<[^>]+>/g, ' ').trim());
    const rows = [...body.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/g)].map((m) => cellsOf(m[0]));
    const header = rows[0]!;
    expect(header).toEqual(['Seller', 'Buyer', 'Shares sold', 'Price', 'Proceeds', 'Seller after', 'Buyer after']);
    const total = rows.at(-1)!;
    expect(total).toHaveLength(header.length);
    for (const row of rows) expect(row).toHaveLength(header.length);
    const at = (col: string): string => total[header.indexOf(col)]!;
    expect(at('Seller')).toBe('Total');
    expect(at('Buyer')).toBe('');
    expect(at('Shares sold')).toBe('1,000,000');
    expect(at('Price')).toBe('');
    expect(at('Proceeds')).toBe('$444K');
    expect(at('Seller after')).toBe('');
    expect(at('Buyer after')).toBe('');
  });

  it('shows the sale, the buyer row, the exit payout and the same figures as the text', () => {
    const ws = wsOf(base);
    const html = render(ws);
    const t = text(html);
    expect(html).toContain("aria-label='Secondary sales, scrollable'");
    expect(t).toContain('Secondary sales Seller Buyer Shares sold Price Proceeds Seller after Buyer after');
    expect(t).toContain('Founders Early bird investor 1,000,000 common USD 0.4444 round price $444K 44.4% → 37% 5,000,000 left 7.4%');
    expect(t).toContain('Total 1,000,000 $444K');
    // Ownership table: the seller's After falls to 37%, the buyer has its own row at 7.4%.
    expect(t).toContain('Founders founder 66.7% 37%');
    expect(t).toContain('Early bird investor – 7.4%');
    // Exit at 20M: everyone converts by shares; Early bird 1/13.5 = 7.4074% = $1.48M.
    expect(t).toContain('Early bird 7.4% Common $1.48M');
    expect(t).toContain('Founders 37% Common $7.41M');
    const summary = summarize('captable', ws, '2026-12-23', 'w.json');
    expect(summary).toContain('Secondary sale: 1,000,000 common shares from Founders to Early bird at USD 0.4444 a share (the Series A price), $444K to Founders and none to the company.');
    expect(summary).toContain('Cap table after Series A: Founders 37%, A fund (Series A) 33.3%, Seed fund 22.2%, Early bird 7.4%.');
  });

  it('shows a preferred sale with its class and a fixed price', () => {
    const ws = wsOf({ ...base, secondaries: [{ seller: 'seed', shares: 1_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer B' } }] });
    const t = text(render(ws, 6_000_000));
    expect(t).toContain('Seed fund Buyer B investor 1,000,000 Seed preferred USD 0.5000 $500K 22.2% → 14.8% 2,000,000 left 7.4%');
    // Exit at 6M: Seed fund 2M preference, Buyer B 1M preference, Series A 2M; Founders 1M of common.
    expect(t).toContain('Seed fund 14.8% Preference $2M');
    expect(t).toContain('Buyer B 7.4% Preference $1M');
    expect(t).toContain('Founders 44.4% Common $1M');
  });

  it('shows a sale with no priced round, and the editor rows', () => {
    const ws = wsOf({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
      ],
      secondaries: [{ id: 'sec-1', seller: 'f', shares: 1_000_000, pricePerShare: 2, buyer: { name: 'Angel fund', kind: 'investor' } }],
    });
    const html = render(ws, 8_000_000);
    const t = text(html);
    expect(t).toContain('Founders Angel fund investor 1,000,000 common USD 2.0000 $2M 80% → 70% 7,000,000 left 10%');
    // Editor: the seller select, shares, the price basis select, the fixed price, the buyer name and kind.
    expect(html).toContain("data-s='secondary' data-i='0' data-k='seller'");
    expect(html).toContain("<option value='f' selected>Founders</option>");
    expect(html).toContain("data-s='secondary' data-i='0' data-k='shares' value='1000000'");
    expect(html).toContain("<option value='0' selected>Fixed price per share</option>");
    expect(html).toContain("data-s='secondary' data-i='0' data-k='pricePerShare' value='2'");
    expect(html).toContain("data-s='secondary' data-i='0' data-k='buyerName' value='Angel fund'");
    expect(html).toContain("data-s='secondary' data-i='0' data-k='buyerKind'");
    expect(html).toContain("data-act='add-secondary'");
    expect(html).toContain("data-act='del-secondary' data-i='0'");
    // Exit at 8M: Seed takes its 2M preference; common (7M + 1M shares) gets 6M -> 0.75 a share.
    expect(t).toContain('Angel fund 10% Common $750K');
  });


  it('a holder converted by pay-to-play that also sells shares: the Pay-to-play table, Secondary sales and ownership agree (QA round 23)', () => {
    const ws = wsOf({
      ...base,
      round: { ...base.round, payToPlay: {} },
      secondaries: [{ seller: 'seed', shares: 1_000_000, pricePerShare: 0.5, buyer: { name: 'Buyer B' } }],
    });
    const t = text(render(ws, 6_000_000));
    // Seed fund's remaining 2M shares convert to common: $3M -> $0, 2/13.5 = 14.8% (unchanged by the conversion).
    expect(t).toContain('Series A: Seed fund Seed Converts to common $3M → $0 vs $2M 14.8% vs 14.8%');
    // The sale is of common stock (converted first): 22.2% -> 14.8%, 2,000,000 left; Buyer B 7.4%.
    expect(t).toContain('Seed fund Buyer B investor 1,000,000 common USD 0.5000 $500K 22.2% → 14.8% 2,000,000 left 7.4%');
    expect(t).toContain('Seed fund investor 33.3% 14.8%');
    expect(t).toContain('Buyer B investor – 7.4%');
    // Exit at 6M: Series A takes its 2M preference; common (6M Founders + 2M Seed + 1M Buyer B) shares 4M.
    expect(t).toContain('Seed fund 14.8% Common $889K vs $2M');
    expect(t).toContain('Buyer B 7.4% Common $444K vs $1M');
    expect(t).toContain('Founders 44.4% Common $2.67M vs $1M');
  });

  it('with no sales there is no Secondary sales table, and the round-price editor hides the fixed price', () => {
    const none = render(wsOf({ ...base, secondaries: [] }));
    expect(none).not.toContain("aria-label='Secondary sales, scrollable'");
    const atRound = render(wsOf(base));
    expect(atRound).toContain("<option value='1' selected>Round price</option>");
    expect(atRound).not.toContain("data-s='secondary' data-k='pricePerShare'");
  });
});
