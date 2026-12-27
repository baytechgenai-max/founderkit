/**
 * The text every tool returns next to the view: what a host without MCP Apps support
 * shows the model, and so what the founder hears back. Snapshot-style: the exact text
 * for the bundled sample, an empty workspace and a small real one, plus length budgets
 * on the 200-holder / 300-investor workspace. A wording change here should be deliberate.
 */
import { describe, expect, it } from 'vitest';
import { summarize, type View } from '../src/summaries';
import { emptyWorkspace, repairWorkspace, sampleWorkspace, type Workspace } from '../src/store';
import { largeWorkspace } from './fixtures/large-workspace';

// Local noon, not 12:00Z: the sample's pipeline dates are local calendar dates (isoDate), and a UTC noon falls on
// the next local day at UTC+12 and east (NZ, Kiribati, Tonga), moving the expected 2026-12-08 overdue step a day.
const NOW = new Date(2026, 11, 11, 12, 0, 0);
const TODAY = '2026-12-11';
const FILE = '/home/founder/.founderkit/workspace.json';
const VIEWS: View[] = ['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update'];
const TEXT_ONLY_FOOTER = `This host did not declare MCP Apps support, so the founder may not see FounderKit's interactive view: put the numbers that matter in your reply, and change them through these tools when asked. Workspace file: ${FILE}`;

/** A small real company: two founders, profitable today, one investor, a target. */
function smallCompany(): Workspace {
  const ws = { ...emptyWorkspace(NOW), isSample: false };
  ws.company = { name: 'Acme', currency: 'EUR' };
  ws.runway = { ...ws.runway, cash: 500_000, monthlyRevenue: 80_000, monthlyPayroll: 40_000, monthlyOpex: 10_000 };
  ws.capTable.holders = [
    { id: 'h1', name: 'Ada', kind: 'founder', shares: 6_000_000 },
    { id: 'h2', name: 'Grace', kind: 'founder', shares: 4_000_000 },
  ];
  ws.capTable.optionsGranted = 0;
  ws.pipeline = { roundName: 'Seed', target: 2_000_000, investors: [{ id: 'i1', name: 'Priya', firm: 'Northwind', stage: 'meeting', checkSize: 250_000, lastContact: TODAY }] };
  return ws;
}

describe('text summaries (what the model reads)', () => {
  it('the bundled sample, overview, on a host without MCP Apps', () => {
    expect(summarize('overview', sampleWorkspace(NOW), TODAY, FILE, 'no')).toBe(
      [
        'FounderKit: Lumen Labs (sample)',
        'NOTE: this is bundled SAMPLE data, not the real company. Ask the founder for their real numbers and pass them to the tools to replace it.',
        '',
        'Runway: 13.3 months, default dead. Cash $1.45M, net burn $111K/month.',
        '- Cash runs out in 2028-01 (13.3 months of runway on this plan).',
        '- Breakeven would arrive in 2028-08, after the cash is gone.',
        '- Net burn is $111K/month now and peaks at $126K/month.',
        '- Reaching 18 months of runway on this plan needs about $237K of new cash today.',
        '',
        'Cap table after Series A: Maya (CEO) 30.7%, Jonas (CTO) 23.9%, Lead investor (Series A) 20%, Option pool (unissued) 10%, Harbor Capital 6.1%, Cedar Angels 4.5%.',
        '- Founders go from 87.9% to 54.6% fully diluted (37.9% dilution).',
        '- SAFEs totalling $1.5M convert into 10.6% of the company.',
        '- Series A: $6M at $24M pre-money buys 20%; post-money is $30M.',
        '- The option pool top-up adds 7.3% of dilution that lands on existing holders, not the new investor.',
        '- Liquidation preferences $7.5M (1x non-participating, pari passu); below a $27M exit common gets less than pro rata.',
        '',
        'SaaS metrics: ARR $504K, CAC $3,444, ARPA $500, LTV $8,114.',
        '- Grades: MoM growth 11.7% (good); Burn multiple 2.08x (ok); LTV : CAC 2.36x (ok); CAC payback 8.4 mo (good); Quick ratio 3.32x (good); Monthly revenue churn 5.1% (poor); Net revenue retention (annualized) 77.3% (poor); Magic number 1.70x (great).',
        '- Strong: Magic number.',
        '- Needs work: Monthly revenue churn, Net revenue retention (annualized).',
        '',
        'Fundraising pipeline (Series A): 10 investors (Target 2, Contacted 1, Meeting 2, Diligence 1, Term sheet 1, Committed 2, Passed 1).',
        '- $1M committed of the $6M target (17%); weighted pipeline covers 71%.',
        '- The weighted pipeline does not cover the target yet. Add more investors at the top of the funnel.',
        '- 2 active conversations with no touch in 10+ days: Marcus Lind, Dev Kapoor.',
        '- 1 overdue next step: Dev Kapoor (2026-12-08).',
        '- 1 term sheet in play. Use the deadline to speed up everyone in diligence.',
        '',
        TEXT_ONLY_FOOTER,
      ].join('\n'),
    );
  });

  it('an empty workspace says what is missing, and an MCP Apps host is pointed at the view', () => {
    expect(summarize('overview', { ...emptyWorkspace(NOW), isSample: false }, TODAY, FILE, 'yes')).toBe(
      [
        'FounderKit: My company',
        '',
        'Runway: not set up yet.',
        '- No numbers yet. Add cash in the bank, monthly burn and revenue to get a runway.',
        '',
        'Cap table: not set up yet.',
        '',
        'SaaS metrics: not set up yet (no MRR entered).',
        '',
        'Fundraising pipeline: 0 investors.',
        '- The pipeline is empty. Most rounds take 50 to 100 investor conversations, so start with a long target list.',
        '',
        `The founder is looking at the interactive overview view and can edit the numbers there. Workspace file: ${FILE}`,
      ].join('\n'),
    );
  });

  it('a small real company: no "-€14K burn", no "100% to 100%", no "1 investors"', () => {
    const text = summarize('overview', smallCompany(), TODAY, FILE, 'no');
    expect(text).toBe(
      [
        'FounderKit: Acme',
        '',
        // Gross margin defaults to 80%: €64K gross profit against €50K of costs.
        'Runway: beyond 36 months, profitable. Cash €500K, cash-flow positive by €14K/month.',
        '- Already profitable on an operating basis. Runway is not the constraint.',
        '',
        'Cap table: Ada 60%, Grace 40%.',
        '- Founders hold 100% fully diluted.',
        '',
        'SaaS metrics: not set up yet (no MRR entered).',
        '',
        'Fundraising pipeline (Seed): 1 investor (Meeting 1).',
        '- €0 committed of the €2M target (0%); weighted pipeline covers 2%.',
        '- The weighted pipeline does not cover the target yet. Add more investors at the top of the funnel.',
        '',
        TEXT_ONLY_FOOTER,
      ].join('\n'),
    );
    expect(text).not.toMatch(/-€|from 100% to 100%|1 investors|\(default-|\(profitable\)/);
  });

  it('warns the model when SAFEs convert into more than half of the company (a warning, not a refusal)', () => {
    const ws = smallCompany();
    ws.capTable.safes = [{ id: 's1', investor: 'Typo Ventures', amount: 6_000_000, kind: 'post-money', cap: 10_000_000 }];
    const lines = summarize('captable', ws, TODAY, FILE, 'no').split('\n');
    expect(lines).toContain(
      '- Warning: SAFEs convert into 60% of the company, more than half. That is rare; check the SAFE amounts and caps for a typo (an extra zero, say).',
    );
    expect(lines.join('\n')).not.toContain('cannot be computed');
    ws.capTable.safes[0]!.amount = 600_000; // 6%: no warning
    expect(summarize('captable', ws, TODAY, FILE, 'no')).not.toContain('more than half');
  });

  it('an empty pipeline with a target names the target; a flat burn is not said to "peak" at the same number', () => {
    const ws = smallCompany();
    ws.pipeline.investors = [];
    expect(summarize('pipeline', ws, TODAY, FILE, 'no').split('\n')[2]).toBe('Fundraising pipeline (Seed): 0 investors, target €2M.');
    ws.runway = { ...ws.runway, monthlyRevenue: 0 };
    const runway = summarize('runway', ws, TODAY, FILE, 'no').split('\n');
    expect(runway[2]).toBe('Runway: 10.0 months, default dead. Cash €500K, net burn €50K/month.');
    expect(runway).toContain('- Net burn is €50K/month and stays about flat on this plan.');
  });

  // key_decisions/2026-12-12-optimize-calls.md, call 1: was "Monthly revenue churn 0% (great)".
  it('metrics nobody entered get no grade; the model is told what to ask for', () => {
    const ws = smallCompany();
    ws.metrics = { mrr: 30_000 };
    expect(summarize('metrics', ws, TODAY, FILE, 'no').split('\n').slice(2, -2)).toEqual([
      'SaaS metrics: ARR €360K.',
      '- 11 metrics have no data yet: enter new MRR, churned MRR, customers, new customers, sales and marketing spend and net burn (0 if there was none) to see them.',
    ]);
    ws.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0, customers: 60, newCustomers: 6, salesMarketingSpend: 12_000 };
    const lines = summarize('metrics', ws, TODAY, FILE, 'no').split('\n').slice(2, -2);
    expect(lines.join('\n')).toContain('Monthly revenue churn 0% (great)');
    expect(lines.join('\n')).not.toContain('Burn multiple');
    expect(lines).toContain('- CAC payback assumes an 80% gross margin (not entered).');
    expect(lines).toContain('- 1 metric has no data yet: enter net burn (0 if there was none) to see it.');
  });

  it('a grade without a number (quick ratio with no churn, burn with flat MRR) is in the Grades line too', () => {
    const ws = smallCompany();
    ws.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0, customers: 60, newCustomers: 6, salesMarketingSpend: 12_000, netBurn: 20_000 };
    const text = summarize('metrics', ws, TODAY, FILE, 'no');
    expect(text).toContain('Quick ratio (great)');
    expect(text).toContain('- Strong: Burn multiple, CAC payback, Quick ratio, Monthly revenue churn, Magic number.');
    ws.metrics = { ...ws.metrics, newMrr: 0 };
    const flat = summarize('metrics', ws, TODAY, FILE, 'no');
    expect(flat).toContain('Burn multiple (poor)');
    expect(flat).toContain('- Needs work: MoM growth, Burn multiple, Magic number.');
  });

  it('caps nonsense metrics in the assistant text at over 1,000, never 16 digits', () => {
    // Growth 9,999,900%, burn multiple 8.33e7x, quick ratio 99,999x, LTV:CAC 2e6x, magic number 1.2e7x.
    const ws = smallCompany();
    ws.metrics = { mrr: 1000, newMrr: 999.99, churnedMrr: 0.01, customers: 1, newCustomers: 1, salesMarketingSpend: 1e-3, grossMarginPct: 100, netBurn: 1e12 };
    const text = summarize('metrics', ws, TODAY, FILE, 'no');
    expect(text).toContain('Grades: MoM growth over 1,000% (great); Burn multiple over 1,000x (poor); LTV : CAC over 1,000x (great); CAC payback 0.0 mo (great); Quick ratio over 1,000x (great); Monthly revenue churn 50% (poor); Net revenue retention (annualized) 0% (poor); Magic number over 1,000x (great).');
    expect(text).not.toMatch(/\d{7,}|\d[eE][+-]?\d/);
  });

  it('each single view is the matching block of the overview, between the same header and footer', () => {
    const ws = sampleWorkspace(NOW);
    const overview = summarize('overview', ws, TODAY, FILE, 'no').split('\n\n');
    const blocks: Record<Exclude<View, 'overview' | 'update'>, number> = { runway: 1, captable: 2, metrics: 3, pipeline: 4 };
    for (const [view, i] of Object.entries(blocks)) {
      const text = summarize(view as View, ws, TODAY, FILE, 'no');
      expect(text).toBe([overview[0], overview[i], overview.at(-1)].join('\n\n'));
    }
  });

  it('stays short on a large workspace (200 shareholders, 300 investors): names are capped with a count', () => {
    const big = repairWorkspace(largeWorkspace()); // as the store loads it
    const budget: Record<View, number> = { overview: 2_200, runway: 700, captable: 900, metrics: 900, pipeline: 800, update: 2_600 };
    for (const view of VIEWS) {
      const text = summarize(view, big, TODAY, FILE, 'no');
      expect(text.length, view).toBeLessThanOrEqual(budget[view]);
      for (const line of text.split('\n')) expect(line.length, `${view}: ${line.slice(0, 40)}`).toBeLessThanOrEqual(420);
    }
    const pipeline = summarize('pipeline', big, TODAY, FILE, 'no');
    expect(pipeline).toMatch(/no touch in 10\+ days: Investor 2, Investor 3, Investor 4, Investor 5, Investor 9 and \d+ more\.$/m);
    expect(pipeline).not.toContain('....');
  });
});
