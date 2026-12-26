/**
 * The overview view's honesty on empty and edge data (round 39 QA hardening):
 * - "Nothing entered yet" shows only when nothing has been entered anywhere the overview reports on
 *   (a payroll number, a hire, a SAFE, a round, a pipeline target or a metric that is not MRR all count);
 * - a real founder stake that rounds away reads "<0.1%", as it does on the cap table, not "0%".
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import captable from '../src/ui/views/captable';
import overview from '../src/ui/views/overview';
import type { State, UiContext, Workspace } from '../src/ui/types';

const CTX: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 0, demo: false };
const st = (ws: Workspace, view: string): State => ({ view, today: '2026-12-05', month: '2026-12', workspace: ws, draft: false });

const EMPTY: Workspace = {
  isSample: false,
  company: { name: 'My company', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
};
const base = (): Workspace => structuredClone(EMPTY);
const home = (ws: Workspace): string => overview.render(st(ws, 'overview'), CTX);

describe('overview: the "Nothing entered yet" banner', () => {
  it('shows on a truly empty workspace and on the sample company it does not', () => {
    expect(home(base())).toContain('Nothing entered yet');
    expect(home(sample as unknown as Workspace)).not.toContain('Nothing entered yet');
  });

  const entered: Array<[string, (ws: Workspace) => void]> = [
    ['cash', (ws) => { ws.runway.cash = 400_000; }],
    ['monthly payroll', (ws) => { ws.runway.monthlyPayroll = 20_000; }],
    ['monthly revenue', (ws) => { ws.runway.monthlyRevenue = 8_000; }],
    ['a planned hire', (ws) => { ws.runway.hires = [{ id: 'h1', month: 2, title: 'Engineer', monthlyCost: 12_000 }]; }],
    ['a planned raise', (ws) => { ws.runway.raises = [{ id: 'r1', month: 6, label: 'Angel', amount: 100_000 }]; }],
    ['a one-off cost', (ws) => { ws.runway.oneOffs = [{ id: 'o1', month: 1, label: 'Legal', amount: 5_000 }]; }],
    ['MRR', (ws) => { ws.metrics.mrr = 10_000; }],
    ['customers only', (ws) => { ws.metrics.customers = 12; }],
    ['sales and marketing spend only', (ws) => { ws.metrics.salesMarketingSpend = 4_000; }],
    ['a holder', (ws) => { ws.capTable.holders = [{ id: 'h1', name: 'Ada', kind: 'founder', shares: 1_000_000 }]; }],
    ['a SAFE', (ws) => { ws.capTable.safes = [{ id: 's1', investor: 'Angel', amount: 50_000, kind: 'post-money', cap: 5_000_000 }]; }],
    ['an option pool', (ws) => { ws.capTable.optionPoolAvailable = 100_000; }],
    ['a priced round', (ws) => { ws.capTable.round = { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 }; }],
    ['a round name only', (ws) => { ws.capTable.round = { name: 'Series A', preMoney: 0, investment: 0 }; }],
    ['an investor', (ws) => { ws.pipeline.investors = [{ id: 'i1', name: 'Ada', stage: 'target' }]; }],
    ['a round target', (ws) => { ws.pipeline.target = 500_000; }],
    ['a round name in the pipeline', (ws) => { ws.pipeline.roundName = 'Seed'; }],
  ];

  for (const [what, fill] of entered) {
    it(`does not show once ${what} is entered`, () => {
      const ws = base();
      fill(ws);
      const html = home(ws);
      expect(html).not.toContain('Nothing entered yet');
      expect(html).not.toMatch(/undefined|NaN|Infinity/);
    });
  }
});

describe('overview: metric grades are words, not colour alone', () => {
  it('names the grade beside each value, as the Metrics view does', () => {
    const ws = base();
    ws.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0 };
    const html = home(ws);
    expect(html).toContain("<li>Monthly revenue churn: <b class='g-great'>0%</b> <span class='muted'>(great)</span></li>");
    expect(html).toMatch(/<li>[^<]+: <b class='g-(great|good|ok|poor)'>[^<]+<\/b> <span class='muted'>\((great|good|ok|poor)\)<\/span><\/li>/);
  });
});

describe('overview: a tiny real founder stake reads "<0.1%", as on the cap table', () => {
  it('does not round a real stake down to 0%', () => {
    const ws = base();
    ws.capTable.holders = [
      { id: 'big', name: 'Ada', kind: 'investor', shares: 1e13 },
      { id: 'tiny', name: 'Tiny', kind: 'founder', shares: 1 },
    ];
    expect(home(ws)).toContain('Founders &#60;0.1%');
    expect(home(ws)).not.toContain('Founders 0%');
    expect(captable.render(st(ws, 'captable'), CTX)).toContain('&#60;0.1%');
  });
});
