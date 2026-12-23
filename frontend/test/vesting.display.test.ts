/**
 * Option vesting in the cap table view (2026-12-23, round 29): the Vested and Unvested columns, the schedule beside
 * the holder, the vesting note (date = round close date, else exit date, else today), the editor fields, the exit
 * paying only vested unexercised options, and the refusal when the exercise is above the vested shares.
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

const render = (ws: Workspace, exitValue = 10_000_000, today = '2026-07-01'): string =>
  captable.render({ view: 'captable', today, month: today.slice(0, 7), workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&gt;/g, '>').replace(/\s+/g, ' ');

// Founders 8M; Alice 1M options at $0.10, 48-month monthly vesting, 12-month cliff, granted 2025-01-01.
// On 2026-07-01 (18 months): 1,000,000 x 18 / 48 = 375,000 vested, 625,000 unvested.
// Exit $10M: p = 10M / 8.375M = 1.1940; Founders $9.55M; Alice (options) 375,000 x (p - 0.10) = $410,261 -> $410K;
// strike cash 375,000 x 0.10 = $37,500.
const vesting = {
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
};

describe('cap table view: option vesting', () => {
  it('shows vested and unvested in the grant table, the schedule, the note and the exit; the text agrees', () => {
    const ws = wsOf(vesting);
    const html = render(ws);
    const t = text(html);
    expect(t).toContain('Option grants Holder Options Strike Vested Unvested Exercised Unexercised Cash to company Shares after At round price');
    expect(t).toContain('Alice employee · 48 mo, 12 mo cliff, granted 2025-01-01 1,000,000 USD 0.1000 375,000 625,000 0 1,000,000 $0 – –');
    expect(t).toContain('Total 1,000,000 375,000 625,000 0 1,000,000 $0');
    expect(t).toContain('Vesting is measured on 2026-07-01 (the round close date, else the exit date, else today): monthly, 1/totalMonths a month, rounded down to whole shares, with the cliff months vesting on the cliff date. Only vested shares can be exercised and only the 375,000 vested unexercised options are paid a spread in the exit; the unvested part is not exercisable and is not paid.');
    // Ownership still counts the whole grant as granted options: 1M of 9M = 11.1%.
    expect(t).toContain('Options granted options 11.1% 11.1%');
    // Exit: only the 375,000 vested unexercised options are paid a spread; the 625,000 unvested are not.
    expect(t).toContain('Alice (options) 4.5% Options $410K');
    expect(t).toContain('Founders 95.5% Common $9.55M');
    expect(t).toContain('Vested unexercised options with a strike are paid their spread (common price less strike) when in the money and nothing when out of the money; the strike is cash to the company on exercise ($37.5K at this exit, not in the payouts). Unvested options (625,000 on 2026-07-01) are not exercisable and are not paid at an exit; only the vested unexercised options are.');
    expect(t).toContain('Cash the company receives from options by this exit: $37.5K ($0 already paid at exercise plus $37.5K withheld at this exit)');
    // The assistant's text agrees.
    const summary = summarize('captable', ws, '2026-07-01', 'w.json');
    expect(summary).toContain('Vesting: 375,000 vested and 625,000 unvested on 2026-07-01 (granted 2025-01-01, 48-month monthly vesting with a 12-month cliff; 18 of 48 months in).');
  });

  it('before the cliff nothing is vested: the exit pays the option nothing and the table says so', () => {
    const t = text(render(wsOf(vesting), 10_000_000, '2025-12-31'));
    expect(t).toContain('Alice employee · 48 mo, 12 mo cliff, granted 2025-01-01 1,000,000 USD 0.1000 0 1,000,000 0 1,000,000 $0 – –');
    expect(t).not.toContain('Alice (options)');
    expect(t).toContain('Founders 100% Common $10M');
    expect(t).toContain('Unvested options (1,000,000 on 2025-12-31) are not exercisable and are not paid at an exit');
    // As of the cliff date (2026-01-01, 12 months): 250,000 vested and paid.
    const cliff = text(render(wsOf(vesting), 10_000_000, '2026-01-01'));
    expect(cliff).toContain('Alice employee · 48 mo, 12 mo cliff, granted 2025-01-01 1,000,000 USD 0.1000 250,000 750,000 0 1,000,000 $0 – –');
    expect(cliff).toContain('Alice (options)');
  });

  it('the round close date, else the exit date, else today is the vesting date', () => {
    // Round closeDate 2026-01-01 wins over today (2026-07-01) and the exit date (2026-12-01): 250,000 vested.
    const round = text(render(wsOf({ ...vesting, round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-01-01' } }), 10_000_000, '2026-07-01'));
    expect(round).toContain('Vesting is measured on 2026-01-01');
    expect(round).toContain('250,000 750,000 0 1,000,000');
    // No round: an exit date on the exit field wins over today: 2026-01-01 -> 250,000 vested.
    const withExitDate = captable.render(
      { view: 'captable', today: '2026-07-01', month: '2026-07', workspace: wsOf(vesting), draft: false } as State,
      { config: { profile: 'classic', density: 'comfortable' }, exitValue: 10_000_000, exitDate: '2026-01-01', demo: false } as UiContext,
    );
    expect(text(withExitDate)).toContain('Vesting is measured on 2026-01-01');
    expect(text(withExitDate)).toContain('250,000 750,000 0 1,000,000');
  });

  it('an exercise above the vested shares is refused with a clear message', () => {
    // On 2026-01-01 (12 months) 250,000 are vested; 250,001 exercised is refused.
    const html = render(wsOf({ ...vesting, optionGrants: [{ ...vesting.optionGrants[0], exercised: 250_001 }] }), 10_000_000, '2026-01-01');
    expect(text(html)).toContain('Option grant (Alice): cannot exercise 250,001 options; only 250,000 are vested on 2026-01-01 (48-month vesting with a 12-month cliff, granted 2025-01-01). Unvested options are not exercisable.');
    // 250,000 exercised is allowed: cash $25K, 250,000 common shares, 750,000 options left (none vested unexercised).
    const ok = text(render(wsOf({ ...vesting, optionGrants: [{ ...vesting.optionGrants[0], exercised: 250_000 }] }), 10_000_000, '2026-01-01'));
    expect(ok).toContain('Alice employee · 48 mo, 12 mo cliff, granted 2025-01-01 1,000,000 USD 0.1000 250,000 750,000 250,000 750,000 $25K 2.8% –');
    expect(ok).toContain('Alice employee – 2.8%');
    expect(ok).not.toContain('Alice (options)');
  });

  it('the editor has the grant date, vesting months and cliff fields, and the note says expiry and tax are not modelled', () => {
    const html = render(wsOf(vesting));
    expect(html).toContain("data-s='grant' data-i='0' data-k='grantDate' value='2025-01-01'");
    expect(html).toContain("data-s='grant' data-i='0' data-k='totalMonths' value='48'");
    expect(html).toContain("data-s='grant' data-i='0' data-k='cliffMonths' value='12'");
    expect(text(html)).toContain('leave Vesting (months) at 0 for a grant that is fully vested; otherwise give the grant date and the vesting period (monthly, 1/total a month) and any cliff — only vested shares can be exercised and be paid at an exit. Expiry and tax are not modelled.');
    // A grant without vesting has no schedule beside the holder and no vesting note.
    const plain = text(render(wsOf({ holders: vesting.holders, optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 0.1 }] })));
    expect(plain).not.toContain('mo cliff');
    expect(plain).not.toContain('Vesting is measured on');
  });
});
