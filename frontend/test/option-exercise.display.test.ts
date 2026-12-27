/**
 * Option grants and exercise in the cap table view (2026-12-23): the Option grants table (holder, options, strike,
 * exercised, unexercised, cash to the company, shares after, at round price), the exercised holder's row and the
 * Options granted row in the ownership table, the exit waterfall (options take their spread; out of the money pays
 * nothing; the strike cash is stated), the editor, and the same figures as the assistant's text.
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

const render = (ws: Workspace, exitValue = 10_000_000): string =>
  captable.render({ view: 'captable', today: '2026-12-23', month: '2026-12', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&gt;/g, '>').replace(/\s+/g, ' ');

// code/test/captable.option-exercise.test.ts, case 1: Founders 8M common, pool 1M; Alice 1M options at $0.10,
// 400,000 exercised. Fully diluted 10M: Founders 80%, Alice 4%, options 600,000 = 6%, pool 10%.
// Exit at $10M: p = 10/9 = 1.1111; Founders 8,888,888.89; Alice common 444,444.44; Alice options 606,666.67;
// strike cash 600,000 x 0.10 = $60,000.
const base = {
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionPoolAvailable: 1_000_000,
  optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
};

describe('cap table view: option grants and exercise', () => {
  it('the Option grants Total row sits under the same columns as the grant rows: cash under Cash to company, not Shares after (QA round 46)', () => {
    // The Total row once began with an extra empty cell, so every figure showed one column to the right in the
    // table: total options under Strike, vested under Unvested, exercised under Unexercised, cash under Shares after.
    const ws = wsOf({
      ...base,
      optionGrants: [
        { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 },
        { id: 'g2', holder: 'Bob', shares: 250_000, strikePrice: 0.5 },
      ],
    });
    const html = render(ws, 10_000_000);
    const start = html.indexOf('Option grants</caption>');
    const body = html.slice(start, html.indexOf('</table>', start));
    const cellsOf = (tr: string): string[] => tr.split(/<t[hd][^>]*>/).slice(1).map((c) => c.replace(/<[^>]+>/g, ' ').trim());
    const rows = [...body.matchAll(/<tr[^>]*>[\s\S]*?<\/tr>/g)].map((m) => cellsOf(m[0]));
    const header = rows[0]!;
    expect(header).toEqual(['Holder', 'Options', 'Strike', 'Vested', 'Unvested', 'Exercised', 'Unexercised', 'Cash to company', 'Shares after', 'At round price']);
    expect(rows.slice(1)).toHaveLength(3); // two grants and the Total row
    const total = rows.at(-1)!;
    expect(total).toHaveLength(header.length);
    const at = (col: string): string => total[header.indexOf(col)]!;
    expect(at('Holder')).toBe('Total');
    expect(at('Options')).toBe('1,250,000');
    expect(at('Strike')).toBe('');
    expect(at('Vested')).toBe('1,250,000');
    expect(at('Unvested')).toBe('0');
    expect(at('Exercised')).toBe('400,000');
    expect(at('Unexercised')).toBe('850,000');
    expect(at('Cash to company')).toBe('$40K');
    expect(at('Shares after')).toBe('');
    expect(at('At round price')).toBe('');
    // Every grant row has the same number of cells as the header too.
    for (const row of rows) expect(row).toHaveLength(header.length);
  });

  it('shows the grant, the exercised common row, the options left, the spread at an exit and the same figures as the text', () => {
    const ws = wsOf(base);
    const html = render(ws);
    const t = text(html);
    expect(html).toContain("aria-label='Option grants, scrollable'");
    expect(t).toContain('Option grants Holder Options Strike Vested Unvested Exercised Unexercised Cash to company Shares after At round price');
    expect(t).toContain('Alice employee 1,000,000 USD 0.1000 1,000,000 0 400,000 600,000 $40K 4% –');
    expect(t).toContain('Total 1,000,000 1,000,000 0 400,000 600,000 $40K');
    expect(t).toContain('fully diluted ownership does not change, issued shares rise (8,000,000 → 8,400,000, +400,000 exercised)');
    // Ownership: the exercised shares are Alice's common row; Options granted falls from 1M to 600,000.
    expect(t).toContain('Founders founder 80% 80%');
    expect(t).toContain('Alice employee – 4%');
    expect(t).toContain('Options granted options 10% 6%');
    expect(t).toContain('Option pool (unissued) pool 10% 10%');
    // Exit at 10M: Founders 8,888,888.89 (88.9%); Alice common 444,444.44 (4.4%); Alice options 606,666.67 (6.7%).
    expect(t).toContain('Founders 88.9% Common $8.89M');
    expect(t).toContain('Alice 4.4% Common $444K');
    expect(t).toContain('Alice (options) 6.7% Options $607K');
    expect(t).toContain('Total 100% $9.94M');
    expect(t).toContain('Vested unexercised options with a strike are paid their spread (common price less strike) when in the money and nothing when out of the money; the strike is cash to the company on exercise ($60K at this exit, not in the payouts).');
    // The assistant's text agrees.
    const summary = summarize('captable', ws, '2026-12-23', 'w.json');
    expect(summary).toContain('Option exercise: Alice exercised 400,000 options at USD 0.1000 a share: $40K to the company and 400,000 new common shares.');
    expect(summary).toContain('Cap table: Founders 80%, Option pool (unissued) 10%, Options granted 6%, Alice 4%.');
  });

  it('out of the money: the option pays nothing, common gets it all, and the note says so', () => {
    // Founders 8M, Bob 1M options at $2.00, none exercised; exit $10M: 10M / 8M = $1.25 < $2.00 -> out of the money.
    const ws = wsOf({ holders: base.holders, optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2 }] });
    const html = render(ws, 10_000_000);
    const t = text(html);
    expect(t).toContain('Bob employee 1,000,000 USD 2.0000 1,000,000 0 0 1,000,000 $0 – –');
    expect(t).toContain('Bob (options) 11.1% Options $0');
    expect(t).toContain('Founders 88.9% Common $10M');
    expect(t).toContain('nothing when out of the money; the strike is cash to the company on exercise. Taxes, other debt and deal costs are ignored.');
    // In the money at $25M: 25M / 9M = $2.7778; Bob 1M x 0.7778 = $777,778; strike cash $2M.
    const hi = text(render(ws, 25_000_000));
    expect(hi).toContain('Bob (options) 11.1% Options $778K');
    expect(hi).toContain('($2M at this exit, not in the payouts)');
    // Zero exercise: no cash, no new row, Options granted stays 1M.
    const zero = text(render(wsOf({ holders: base.holders, optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2 }] })));
    expect(zero).toContain('Bob employee 1,000,000 USD 2.0000 1,000,000 0 0 1,000,000 $0 – –');
    expect(zero).not.toContain('Bob employee –');
  });

  it('with a priced round: in the money at the round price, the gain over the strike, and the round ownership', () => {
    // code/test/captable.option-exercise.test.ts, case 5: Seed $2M at $8M pre, 10% pool: price 7/9 = 0.7778;
    // total 12,857,142.86; Founders 62.2%, Alice 3.1%, options 4.7%, Seed fund 20%, pool 10%.
    // Exercised 400,000 worth 400,000 x 7/9 = $311,111.11: gain $271,111.11 over $40,000.
    const ws = wsOf({ ...base, round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 } });
    const html = render(ws, 20_000_000);
    const t = text(html);
    expect(t).toContain('Alice employee 1,000,000 USD 0.1000 1,000,000 0 400,000 600,000 $40K 3.1% $311K gain $271K');
    expect(t).toContain('Founders founder 80% 62.2%');
    expect(t).toContain('Alice employee – 3.1%');
    expect(t).toContain('Options granted options 10% 4.7%');
    expect(t).toContain('Seed fund (Seed) new-investor – 20%');
    // Exit at 20M after Seed: p = 140/81 = 1.7284; Founders 13.83M; Alice common 691K; options 977K; Seed fund 4.44M.
    // The exit table's ownership is as converted without the unissued pool: 8.4M + 0.6M + 2.5714M = 11.5714M shares.
    expect(t).toContain('Founders 69.1% Common $13.8M');
    expect(t).toContain('Alice 3.5% Common $691K');
    expect(t).toContain('Alice (options) 5.2% Options $977K');
    expect(t).toContain('Seed fund (Seed) 22.2% Converts $4.44M');
    expect(t).toContain('($60K at this exit, not in the payouts)');
    expect(t).toContain('At the Seed price of USD 0.7778 a share they are worth $311K, a gain of $271K over the strike.');
  });

  it('shows the editor rows; with grants the plain options granted total is the sum; without grants the old footer stays', () => {
    const html = render(wsOf(base));
    expect(html).toContain("data-s='grant' data-i='0' data-k='holder' value='Alice'");
    expect(html).toContain("data-s='grant' data-i='0' data-k='shares' value='1000000'");
    expect(html).toContain("data-s='grant' data-i='0' data-k='strikePrice' value='0.1'");
    expect(html).toContain("data-s='grant' data-i='0' data-k='exercised' value='400000'");
    expect(html).toContain("data-s='grant' data-i='0' data-k='kind'");
    expect(html).toContain("<option value='employee' selected>Employee</option>");
    expect(html).toContain("data-act='add-grant'");
    expect(html).toContain("data-act='del-grant' data-i='0'");
    // With grants, the plain "Options already granted" input is replaced by the sum of the grants.
    expect(html).toContain('Options granted: 1,000,000 shares (the sum of the option grants below).');
    expect(html).not.toContain("data-k='optionsGranted'");
    // Without grants: no Option grants table, the plain total input is shown, and the old footer sentence stays.
    const plain = render(wsOf({ holders: base.holders, optionsGranted: 1_000_000 }));
    const pt = text(plain);
    expect(plain).not.toContain("aria-label='Option grants, scrollable'");
    expect(plain).toContain("data-k='optionsGranted'");
    expect(pt).toContain('Ignores option strike prices, taxes, debt and deal costs. A planning model, not legal or tax advice.');
    expect(pt).toContain('Options granted options 11.1% 11.1%');
  });

  it('all grants with a strike fully exercised: the exit note says so instead of "Ignores option strike prices"', () => {
    // Round 27: Founders 8M, Bob 1M options at $2.00, all exercised. Issued 9M, no options left; exit $10M:
    // p = 10/9 = 1.1111; Founders 8M x 10/9 = 8,888,888.89; Bob 1M x 10/9 = 1,111,111.11. No option row is left,
    // and the note no longer claims the exit ignores strike prices.
    const ws = wsOf({ holders: base.holders, optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2, exercised: 1_000_000 }] });
    const t = text(render(ws, 10_000_000));
    expect(t).toContain('All option grants with a strike price are fully exercised, so no unexercised options remain to be paid a spread: the exercised shares are common stock, paid the common price having paid the strike. Taxes, other debt and deal costs are ignored.');
    expect(t).not.toContain('Ignores option strike prices');
    expect(t).not.toContain('Bob (options)');
    expect(t).toContain('Founders 88.9% Common $8.89M');
    expect(t).toContain('Bob 11.1% Common $1.11M');
    expect(t).toContain('Total 100% $10M');
    // A grant at strike 0 still left unexercised has no strike to ignore, so the plain note stays.
    const zeroOnly = text(render(wsOf({ holders: base.holders, optionGrants: [{ id: 'g3', holder: 'Bob', shares: 1_000_000, strikePrice: 0 }] })));
    expect(zeroOnly).toContain('Ignores option strike prices, taxes, debt and deal costs.');
  });

  it('an exercise at a loss (strike above the round price): the table shows the loss, and the exit pays the options nothing', () => {
    // QA round 26: code/test/captable.option-exercise.test.ts, case 5 (strike $2.00, Seed $8M pre / $2M):
    // Founders 8M, Bob 1M options at $2.00, 500,000 exercised. Price 8/9 = 0.8889; total 11,250,000;
    // Bob's 500,000 exercised shares are worth 500,000 x 8/9 = $444,444.44 at the round price: a loss of
    // $555,555.56 on the $1M paid. Issued 8M -> 8.5M. Exit at $10M: Seed converts (10M / 10.75M = 0.9302 >
    // 8/9, paying 2.25M x 0.9302 = $2.09M > its $2M preference); the $2.00 strike is above 0.9302, so the
    // 500,000 unexercised options pay nothing: Founders 7.44M, Bob common 465K, Seed 2.09M; 10M.
    const ws = wsOf({
      holders: base.holders,
      optionGrants: [{ id: 'g2', holder: 'Bob', shares: 1_000_000, strikePrice: 2, exercised: 500_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000 },
    });
    const t = text(render(ws, 10_000_000));
    expect(t).toContain('Bob employee 1,000,000 USD 2.0000 1,000,000 0 500,000 500,000 $1M 4.4% $444K gain -$556K');
    expect(t).toContain('Bob 4.4% Common $465K');
    expect(t).toContain('Bob (options) 4.4% Options $0');
    expect(t).toContain('Founders 71.1% Common $7.44M');
    expect(t).toContain('the options are out of the money, so the exercise paid $1M for shares worth $444K at that price.');
    // No strike cash at this exit: the note says the strike is cash to the company on exercise, with no amount.
    expect(t).toContain('the strike is cash to the company on exercise. Taxes, other debt and deal costs are ignored.');
    expect(summarize('captable', ws, '2026-12-23', 'w.json')).toContain('Issued shares go from 8,000,000 to 8,500,000');
  });

  it('when every grant with a strike is exercised, the exit note does not say it ignores strike prices (round-26 QA)', () => {
    // Founders 8M, Alice 1M options at $0.10, all 1,000,000 exercised: no unexercised options remain in the exit.
    const ws = wsOf({ holders: base.holders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 1_000_000 }] });
    const t = text(render(ws));
    expect(t).not.toContain('Ignores option strike prices');
    expect(t).toContain('All option grants with a strike price are fully exercised, so no unexercised options remain to be paid a spread: the exercised shares are common stock, paid the common price having paid the strike. Taxes, other debt and deal costs are ignored.');
    // An unexercised grant with a strike still gets the spread sentence; a strike-0 grant never mentions strikes.
    const left = text(render(wsOf({ holders: base.holders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }] })));
    expect(left).toContain('Vested unexercised options with a strike are paid their spread');
    expect(left).not.toContain('All option grants with a strike have been exercised');
    const free = text(render(wsOf({ holders: base.holders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0, exercised: 1_000_000 }] })));
    expect(free).toContain('Ignores option strike prices, taxes, debt and deal costs.');
  });
  it('the exit note names the company proceeds from options in a sale; in a dissolution the exercise cash is in the pot (QA round 29)', () => {
    // code/test/captable.exercise-cash.test.ts: Founders 8M, pool 1M, Alice 1M at $0.10, 400,000 exercised.
    // Sale at $10M: $40K already paid at exercise + $60K withheld = $100K the company receives, not in the payouts.
    const ws = wsOf(base);
    const sale = text(render(ws, 10_000_000));
    expect(sale).toContain('Cash the company receives from options by this exit: $100K ($40K already paid at exercise plus $60K withheld at this exit), not in the payouts; the exercise cash is added to the cash in the bank on the Runway view.');
    // Dissolution at $1M left to distribute: p = 1/9, strike cash $60K withheld from the options' spread, payouts
    // $940K. The $40K from the exercises is part of the company's cash in that pot, so it is not counted again as
    // proceeds of the exit (before the fix the note said "$100K ... not in the payouts").
    const diss = text(
      captable.render({ view: 'captable', today: '2026-12-23', month: '2026-12', workspace: ws, draft: false } as State, {
        config: { profile: 'classic', density: 'comfortable' },
        exitValue: 1_000_000,
        exitMode: 'dissolution',
        demo: false,
      } as UiContext),
    );
    expect(diss).toContain('Dissolution Event: the company shuts down and distributes what is left');
    expect(diss).toContain("Option exercises already paid $40K to the company; in a wind-down that cash is part of the company's cash (the amount left to distribute, if not spent), not extra proceeds of the exit.");
    expect(diss).not.toContain('Cash the company receives from options by this exit');
    expect(diss).toContain('the strike is cash to the company on exercise ($60K at this exit, not in the payouts)');
  });

  it('a grant made after the round closes (afterRound): out of the post-round pool, marked in the table; the editor select remembers it', () => {
    // code/test/captable.exercise-cash.test.ts: Founders 8M, pool 1M, Seed $1M at $9M pre: price $1.00, total
    // 10,000,000, Founders 80%. Alice's 200,000 options were granted after Seed closed: the unissued pool falls
    // from 1,000,000 to 800,000 and the options are 2% fully diluted (a before-round grant: price 9/9.2, 78.26%).
    const ws = wsOf({
      holders: base.holders,
      optionPoolAvailable: 1_000_000,
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 9_000_000, investment: 1_000_000 },
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 200_000, strikePrice: 0.1, afterRound: true }],
    });
    const html = render(ws, 20_000_000);
    const t = text(html);
    expect(t).toContain('Alice employee, after the round 200,000 USD 0.1000 200,000 0 0 200,000 $0 – in the money');
    expect(t).toContain('Founders founder 88.9% 80% $8M');
    expect(t).toContain('Options granted options – 2% $200K');
    expect(t).toContain('Option pool (unissued) pool 11.1% 8% $800K');
    expect(t).toContain('Seed fund (Seed) new-investor – 10% $1M');
    expect(t).toContain('Total 100% 100%');
    expect(t).toContain('Granted after Seed closed, out of the post-round pool: the shares are not in the round\'s pre-money, so the round price, SAFE and note conversions and pool top-up are unchanged; the unissued pool falls by 200,000 to 800,000');
    // The editor's After round select shows the stored choice.
    expect(html).toContain("<select data-s='grant' data-i='0' data-k='afterRound' aria-label='Granted after the priced round closes, option grant 1'><option value=''>Before the round</option><option value='true' selected>After the round closes</option></select>");
    // At the $20M exit the unexercised options are in the money: $20K strike withheld, nothing paid at exercise.
    expect(t).toContain('Cash the company receives from options by this exit: $20K ($0 already paid at exercise plus $20K withheld at this exit), not in the payouts; the exercise cash is added to the cash in the bank on the Runway view.');
  });

  it('a grant without afterRound is not marked after the round and the editor defaults to Before the round', () => {
    const ws = wsOf({
      holders: base.holders,
      optionPoolAvailable: 1_000_000,
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 9_000_000, investment: 1_000_000 },
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 200_000, strikePrice: 0.1 }],
    });
    const html = render(ws, 20_000_000);
    expect(text(html)).not.toContain('after the round 200,000');
    expect(html).toContain("<option value='' selected>Before the round</option><option value='true'>After the round closes</option>");
    // A before-round grant is in the pre-money: price 9/9.2, total 10,222,222, Founders 78.26%.
    expect(text(html)).toContain('Founders founder 87% 78.3%');
  });
});
