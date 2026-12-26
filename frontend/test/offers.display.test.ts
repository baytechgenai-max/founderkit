/**
 * The "Compare term sheets" section of the cap table view: what it shows for the hand-computed case of
 * code/test/offers.test.ts, agreement with the assistant's text (compareLines) on random cap tables, the focus menu,
 * and the defaults a new term sheet starts from.
 */
import { describe, expect, it } from 'vitest';
import { compareLines } from '../../backend/src/summaries';
import { randomInput, rng } from '../../code/test/review/random';
import { fmtMoney } from '@founderkit/core';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';
import { nextOffer, offersSection } from '../src/ui/views/offers';

const wsOf = (capTable: unknown): Workspace =>
  ({
    isSample: false,
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable,
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

const ctx = (extra: Partial<UiContext> = {}): UiContext => ({ config: { profile: 'classic', density: 'comfortable' }, exitValue: 30e6, demo: false, ...extra }) as UiContext;

const cellsOf = (row: string): string[] =>
  row
    .split(/<t[hd][^>]*>/)
    .slice(1)
    .map((c) => c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

function table(html: string, caption: string): Map<string, string[]> {
  const start = html.indexOf(`${caption}</caption>`);
  if (start < 0) return new Map();
  const body = html.slice(start, html.indexOf('</table>', start));
  const out = new Map<string, string[]>();
  for (const row of body.split(/<tr[^>]*>/).slice(1)) {
    const cells = cellsOf(row);
    out.set(cells[0]!, cells.slice(1));
  }
  return out;
}

const hand = {
  holders: [
    { id: 'ann', name: 'Ann', kind: 'founder', shares: 6_000_000 },
    { id: 'bo', name: 'Bo', kind: 'founder', shares: 4_000_000 },
  ],
  optionsGranted: 0,
  optionPoolAvailable: 0,
  safes: [],
  round: null,
  offers: [
    { name: 'Acme', preMoney: 20e6, investment: 5e6, targetPoolPct: 15, liquidation: { multiple: 2, participating: true } },
    { name: 'Beta', preMoney: 16e6, investment: 5e6, targetPoolPct: 10 },
  ],
};

describe('cap table view: compare term sheets', () => {
  it('shows the offers side by side with the closed-form numbers (code/test/offers.test.ts)', () => {
    const html = captable.render({ view: 'captable', today: '2026-12-20', month: '2026-12', workspace: wsOf(hand), draft: false } as State, ctx());
    expect(html).toContain("id='compare-term-sheets'");
    const side = table(html, 'Term sheets side by side');
    expect(side.get('Term')).toEqual(['Acme', 'Beta']);
    expect(side.get('Price per share')).toEqual(['USD 1.6250', 'USD 1.3900']);
    expect(side.get('Effective pre-money less the pool top-up')).toEqual(['$16.3M', '$13.9M']);
    expect(side.get('Founders own after')).toEqual(['65%', '66.2%']);
    expect(side.get('Liquidation terms')).toEqual(['2x participating', '1x non-participating']);
    const pay = table(html, 'Payout to Founders by sale price');
    // Default sale prices: 0.5x to 10x the largest post-money ($25M).
    expect([...pay.keys()]).toEqual(['Sale price', '$13M', '$25M', '$50M', '$100M', '$250M']);
    expect(pay.get('$13M')).toEqual(['$2.29M', '$8M best']);
    // The chart names its crossover ($261M is beyond 4x the post-money, so the chart widens to show it).
    expect(html).toContain('Difference in payout to the founders against Acme, by sale price from 0 to $500M: Beta pays the founders up to $');
    expect(html).toContain('; crossovers at $261M');
    // The axis ends are sale prices ($0 to $500M); the middle names the vertical range, the payout difference.
    expect(html).toContain("<div class='axis'><span>$0</span><span>Payout difference · -$6.98M to +$7.06M · vertical lines: crossovers</span><span>$500M</span></div>");
    expect(html).not.toContain('Sale price · from');
    expect(html).toContain('What each term costs');
  });

  it('agrees with the assistant\'s text on 60 random cap tables (every offer line and every payout row)', () => {
    const r = rng(2026_12_20);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
    let checked = 0;
    for (let n = 0; n < 200 && checked < 60; n++) {
      const base = randomInput(r);
      const offers = [0, 1].map((k) => ({
        name: `Fund ${k}`,
        preMoney: pick([4e6, 8e6, 20e6]),
        investment: pick([1e6, 3e6]),
        targetPoolPct: pick([0, 10, 15]),
        liquidation: { multiple: pick([1, 2]), participating: r() < 0.4 },
        ...(r() < 0.35 ? { payToPlay: pick([{}, { convertTo: { name: 'Shadow', multiple: 0.5 } }]) } : {}),
      }));
      const ws = wsOf({ ...base, offers });
      const text = compareLines(ws).join('\n');
      if (text.includes('cannot be compared')) continue;
      checked++;
      const html = offersSection(ws, ctx());
      const pay = table(html, `Payout to ${text.includes('compared for the founders') ? 'Founders' : 'Holders before the round'} by sale price`);
      for (const line of text.split('\n').filter((l) => /^- \$[\d.]+[KMB]?: /.test(l))) {
        const [, exit, values] = line.match(/^- (\$[\d.]+[KMB]?): (.*?) \(/)!;
        const cells = pay.get(exit!)!.map((c) => c.replace(' best', ''));
        expect(cells.join(' / '), `case ${n} at ${exit}`).toBe(values);
      }
      // Every insight sentence in the text is on screen.
      for (const line of text.split('\n').filter((l) => /^- (In a sale|At every exit|Pay-to-play)/.test(l))) {
        expect(html.replace(/&#39;/g, "'").replace(/&#34;/g, '"').replace(/&#8594;/g, '→'), `case ${n}`).toContain(line.slice(2));
      }
    }
    expect(checked).toBeGreaterThanOrEqual(50);
  });

  it('the focus menu: the comparison for one holder, from the menu or the assistant', () => {
    const html = offersSection(wsOf(hand), ctx({ compareFocus: 'Bo' }));
    expect(html).toContain("<option value='Bo' selected>Bo</option>");
    expect(table(html, 'Term sheets side by side').get('Bo own after')).toEqual(['26%', '26.5%']);
  });

  it('the counter-offer is on screen, at the sale price chosen in the view or by the assistant', () => {
    const html = offersSection(wsOf(hand), ctx({ compareMatchAt: 50e6 }));
    expect(html).toContain('Counter-offer: to pay the founders as much as Beta at a $50M sale ($36.8M), Acme would need a $67.9M pre-money (now $20M), its other terms unchanged.');
    expect(html).toContain("data-k='matchAt' value='50000000'");
    // Without a chosen price: the default ladder's sale nearest 2x the largest post-money ($50M here too).
    expect(offersSection(wsOf(hand), ctx())).toContain('Acme would need a $67.9M pre-money');
  });

  it('employees: the option holders as one group in the focus menu', () => {
    const html = offersSection(wsOf({ ...hand, optionsGranted: 500_000 }), ctx({ compareFocus: 'Options granted' }));
    expect(html).toContain("<option value='Options granted' selected>Options granted</option>");
    expect(table(html, 'Term sheets side by side').has('Options granted own after')).toBe(true);
  });

  it('after the later rounds: a sale menu, ownership after the Series A, and the payout heading', () => {
    const ws = wsOf({ ...hand, laterRounds: [{ name: 'Series A', preMoney: 40e6, investment: 10e6 }] });
    const just = offersSection(ws, ctx());
    expect(just).toContain("<option value='0' selected>Just after this round</option>");
    expect(just).not.toContain('Founders own after Series A');
    const after = offersSection(ws, ctx({ compareAfterLater: true }));
    expect(after).toContain("<option value='1' selected>After Series A (the later rounds)</option>");
    expect(table(after, 'Term sheets side by side').get('Founders own after Series A')).toEqual(['52%', '53%']);
    expect(after).toContain('Payout by sale price after Series A');
    expect(after).toContain('In a sale after Series A:');
  });

  it('one term sheet: asks for a second; none: an example to ask the assistant', () => {
    expect(offersSection(wsOf({ ...hand, offers: hand.offers.slice(0, 1) }), ctx())).toContain('Add a second term sheet to compare.');
    expect(offersSection(wsOf({ ...hand, offers: [] }), ctx())).toContain('ask the assistant');
  });

  it('a new term sheet starts from the priced round, then copies the last one', () => {
    const withRound = wsOf({ ...hand, offers: [], round: { name: 'Seed', investor: 'Lead', preMoney: 9e6, investment: 1e6, targetPoolPct: 10, liquidation: { multiple: 1.5 } } });
    expect(nextOffer(withRound)).toEqual({ name: 'Lead', preMoney: 9e6, investment: 1e6, targetPoolPct: 10, liquidation: { multiple: 1.5 } });
    expect(nextOffer(wsOf(hand))).toMatchObject({ name: 'Offer C', preMoney: 16e6 });
    expect(nextOffer(wsOf({ ...hand, offers: [] }))).toEqual({ name: 'Offer A', preMoney: 10e6, investment: 2e6, targetPoolPct: 10 });
    // The pay-to-play provision is copied (lists and lesser terms too, not shared) and a copy is a new object.
    const p2pRound = wsOf({ ...hand, offers: [], round: { name: 'Seed', investor: 'Lead', preMoney: 9e6, investment: 1e6, targetPoolPct: 10, payToPlay: { participating: ['seed'], convertTo: { name: 'Shadow', multiple: 0.5 } } } });
    const a = nextOffer(p2pRound);
    expect(a).toMatchObject({ name: 'Lead', payToPlay: { participating: ['seed'], convertTo: { name: 'Shadow', multiple: 0.5 } } });
    expect(a.payToPlay).not.toBe(p2pRound.capTable.round!.payToPlay);
    expect(a.payToPlay!.participating).not.toBe(p2pRound.capTable.round!.payToPlay!.participating);
    const lastP2p = wsOf({ ...hand, offers: [hand.offers[1], { ...hand.offers[0], payToPlay: {} }] });
    expect(nextOffer(lastP2p)).toMatchObject({ name: 'Offer C', payToPlay: {} });
  });

  it('pay-to-play: the row, the editor, the term step and the insights on screen, and the text agrees with the assistant', () => {
    const p2p = {
      holders: [
        { id: 'founders', name: 'Founders', kind: 'founder', shares: 6_000_000 },
        { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
      ],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      round: null,
      offers: [
        { name: 'Clean', preMoney: 6e6, investment: 2e6 },
        { name: 'P2P', preMoney: 6e6, investment: 2e6, payToPlay: {} },
        { name: 'Part', preMoney: 6e6, investment: 2e6, payToPlay: { participating: ['seed'] } },
      ],
    };
    const ws = wsOf(p2p);
    const html = offersSection(ws, ctx());
    const side = table(html, 'Term sheets side by side');
    expect(side.get('Term')).toEqual(['Clean', 'P2P', 'Part']);
    expect(side.get('Pay-to-play')).toEqual(['none', 'non-participants convert to common', 'non-participants convert to common; participants: seed']);
    expect(side.get('Preferences after the round')).toEqual(['$5M', '$2M', '$5M']);
    expect(side.get('Founders own after')).toEqual(['50%', '50%', '50%']);
    expect(side.get('New investors own')).toEqual(['25%', '25%', '16.7%']);
    // The editor offers the provision and the participating ids for each term sheet.
    for (const i of [0, 1, 2]) {
      expect(html).toContain(`data-s='offer' data-i='${i}' data-k='payToPlay'`);
      expect(html).toContain(`data-s='offer' data-i='${i}' data-k='payToPlayParticipating'`);
    }
    expect(html).toContain("<option value='common' selected>Yes: non-participants convert to common</option>");
    expect(html).toContain("data-k='payToPlayParticipating' value='seed'");
    // What each term costs: the pay-to-play step, with its payout difference at the tabled sales.
    expect(html).toContain('Pay-to-play <span class=\'muted\'>none → non-participants convert to common</span>');
    // The insights are on screen as the assistant writes them.
    const text = compareLines(ws).join('\n');
    const clean = html.replace(/&#39;/g, "'").replace(/&#34;/g, '"').replace(/&#8594;/g, '→');
    for (const line of text.split('\n').filter((l) => /^- (Pay-to-play|In a sale)/.test(l))) expect(clean).toContain(line.slice(2));
    expect(text).toContain('Pay-to-play: under P2P, Seed fund (Seed) converts to common: preference $3M → $0, ownership 25%.');
    expect(text).toContain('Pay-to-play: under Part, Seed fund (Seed) participates: keeps its $3.67M preference and buys its pro rata share of the round, ownership 33.3%.');
    // Default sales: 0.5x to 10x the $8M post-money: $4M, $8M, $16M, $32M, $80M.
    expect(text).toContain('- $4M: $0 / $1.33M / $0 (P2P best)');
    expect(text).toContain('- $8M: $3M / $4M / $3M (P2P best)');
    expect(text).toContain('- $16M: $8M / $8M / $8M (same)');
    // The payout rows in the text are the view's table.
    const pay = table(html, 'Payout to Founders by sale price');
    expect(pay.get('$4M')).toEqual(['$0', '$1.33M best', '$0']);
    expect(pay.get('$8M')).toEqual(['$3M', '$4M best', '$3M']);
    // A lesser series (exact terms from the assistant) is shown in words.
    const shadow = offersSection(wsOf({ ...p2p, offers: [p2p.offers[0], { name: 'Shadow', preMoney: 6e6, investment: 2e6, payToPlay: { convertTo: { name: 'Shadow', multiple: 0.5 } } }] }), ctx());
    expect(table(shadow, 'Term sheets side by side').get('Pay-to-play')).toEqual(['none', 'non-participants convert to a lesser series &#34;Shadow&#34; (0.5x non-participating)']);
  });

  it('escapes names (a term sheet called <script> is text)', () => {
    const html = offersSection(wsOf({ ...hand, offers: [{ ...hand.offers[0], name: '<script>x</script>' }, hand.offers[1]] }), ctx());
    expect(html).not.toContain('<script>');
    expect(fmtMoney(1)).toBe('$1');
  });
});
