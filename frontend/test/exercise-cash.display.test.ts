/**
 * Option exercise cash in the Runway and Overview views (and the scenarios table) (2026-12-23, QA round 29).
 *
 * Hand-computed: Founders 8M, pool 1M, Alice 1M options at $0.10, 400,000 exercised = $40,000 paid to the company.
 * Cash $1,000,000 entered + $40,000 = $1,040,000 in the bank; $100K/month payroll, $10K MRR growing 5%/month at an
 * 80% gross margin ($92K net burn in month 1: 100,000 - 8,000): 1.04M / 92K is under 12 months, so the plan runs
 * out in 2027-11 at 11.6 months (without the exercise cash: 11.2 months on $1M), the lowest cash is -$1.79M
 * (-$1,833,309.42 without it, $40,000 lower), and 18 months needs $534,941 more cash ($574,941 without it).
 * The Base scenario of the scenarios table is the plan itself: before the fix it counted the $40,000 twice
 * ($1.08M in cash, 12.3 months).
 */
import { describe, expect, it } from 'vitest';
import type { State, UiContext, Workspace } from '../src/ui/types';
import overview from '../src/ui/views/overview';
import runway from '../src/ui/views/runway';

const wsOf = (capTable: unknown, rw: Record<string, unknown>): Workspace =>
  ({
    isSample: false,
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36, ...rw },
    capTable,
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

const render = (view: typeof runway, ws: Workspace): string =>
  view.render({ view: 'runway', today: '2026-12-23', month: '2026-12', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue: 0,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&gt;/g, '>').replace(/\s+/g, ' ');

const exercised = {
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionPoolAvailable: 1_000_000,
  optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
};
const plan = { cash: 1_000_000, monthlyRevenue: 10_000, revenueGrowthPct: 5, grossMarginPct: 80, monthlyPayroll: 100_000, monthlyOpex: 0, horizonMonths: 36 };

describe('runway view: option exercise cash', () => {
  it('the note says where the cash came from, and the tiles use the total', () => {
    const t = text(render(runway, wsOf(exercised, plan)));
    expect(t).toContain('Cash in the bank today includes $40K the company received from option exercises (exercised × strike) on the Cap table: $1M entered + $40K from exercises. Runway is computed from $1.04M.');
    expect(t).toContain('Runway 11.6 months');
    expect(t).toContain('Out of cash 2027-11 cash today $1.04M');
    expect(t).toContain('Raise for 18 months $535K');
    // No exercise cash: no note, and the plan is $1M / 11.2 months with $575K to raise.
    const plain = text(render(runway, wsOf({ ...exercised, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1 }] }, plan)));
    expect(plain).not.toContain('Cash in the bank today includes');
    expect(plain).toContain('11.2 months');
    expect(plain).toContain('Raise for 18 months $575K');
  });

  it('the Base scenario is the plan itself: the exercise cash is counted once (QA round 29)', () => {
    const t = text(render(runway, wsOf(exercised, plan)));
    // Before the fix the Base row read "12.3 mo ... -$1.73M" ($1.08M: $40K added twice); now it agrees with the tiles.
    expect(t).toContain('Base The plan as entered. 11.6 mo 2027-11 none -$1.79M');
    expect(t).toContain('Lean Hiring freeze and 20% lower payroll and opex. 15.2 mo 2028-03 none -$1.07M');
    expect(t).not.toContain('12.3 mo');
  });

  it('overview: the runway card uses the total and says where the cash came from', () => {
    const t = text(render(overview, wsOf(exercised, plan)));
    expect(t).toContain('Runway 11.6 months');
    expect(t).toContain('Cash in the bank includes $40K from option exercises (exercised x strike) on the cap table.');
    expect(t).toContain('Cash runs out in 2027-11 (11.6 months of runway on this plan).');
  });
});
