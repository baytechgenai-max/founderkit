/**
 * The investor returns panel in the cap table view (round 38): when the assistant calls `investor_returns`, the
 * view shows what each investor makes at each exit price (structuredContent: exitPrices, investors: [{ holder, kind,
 * invested, proceeds, multiples, bestMultiple, bestAt, worstMultiple, worstAt }], common: { label, holders,
 * proceeds }) — the invested amount, the proceeds and the multiple at every exit price, the best and worst exit,
 * and the totals, as a compact table that scrolls sideways inside its own box on a phone. The numbers come from
 * `investorReturns` in @founderkit/core (code/test/investor-returns.test.ts), the same function the tool runs.
 */
import { describe, expect, it } from 'vitest';
import { computeRoundPath, investorReturns } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { investorReturnsAfterResult, investorReturnsFromPayload, investorReturnsPanel, type InvestorReturnsView } from '../src/ui/investor-returns';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';
import captable from '../src/ui/views/captable';

const WS = sample as unknown as Workspace;
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (view: State['view'] = 'captable'): State => ({ view, today: '2026-12-24', month: '2026-12', workspace: WS, draft: false });

const PRICES = [5_000_000, 10_000_000, 25_000_000];
const returns = investorReturns(computeRoundPath({ ...WS.capTable, currency: WS.company.currency }).final, PRICES);

/** What the server's `investor_returns` result carries in structuredContent (payload() adds view, workspace, ...). */
function payloadOf(r = returns, ws: Workspace = WS): Record<string, unknown> {
  return { view: 'captable', today: '2026-12-24', month: '2026-12', workspace: ws, exitPrices: r.exitPrices, investors: r.investors, common: r.common };
}

const plain = (html: string): string => html.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const rowOf = (html: string, holder: string): string => {
  const m = new RegExp(`<tr><th scope='row'>${holder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?</tr>`).exec(html);
  if (!m) throw new Error(`no row for ${holder}`);
  return plain(m[0]).replace(/^<tr><th scope='row'>/, '');
};

describe('investor returns panel (round 38)', () => {
  const payload = payloadOf();
  const parsed = investorReturnsFromPayload(payload);

  it('reads the investor_returns structuredContent (3 exits, 3 investors) and ignores anything else', () => {
    expect(parsed).not.toBeNull();
    expect(parsed!.exitPrices).toEqual(PRICES);
    expect(parsed!.investors.map((i) => i.holder)).toEqual(['Cedar Angels', 'Harbor Capital', 'Lead investor (Series A)']);
    expect(parsed!.investors[0]).toEqual({
      holder: 'Cedar Angels',
      kind: 'safe',
      invested: 500_000,
      proceeds: returns.investors[0]!.proceeds,
      multiples: [0.67, 1, 2.47],
      bestMultiple: 2.47,
      bestAt: 25_000_000,
      worstMultiple: 0.67,
      worstAt: 5_000_000,
    });
    expect(parsed!.investors[1]).toMatchObject({ holder: 'Harbor Capital', kind: 'safe', invested: 1_000_000, multiples: [0.67, 1, 1.65], bestMultiple: 1.65, bestAt: 25_000_000 });
    expect(parsed!.investors[2]).toMatchObject({ holder: 'Lead investor (Series A)', kind: 'new-investor', invested: 6_000_000, multiples: [0.67, 1, 1], bestMultiple: 1, bestAt: 10_000_000, worstMultiple: 0.67, worstAt: 5_000_000 });
    expect(parsed!.common).toEqual({ label: 'Founders and common', holders: ['Maya (CEO)', 'Jonas (CTO)', 'Advisors', 'Options granted'], proceeds: returns.common.proceeds });
    // The result's own view/workspace fields are not part of the panel's data.
    expect(parsed).not.toHaveProperty('workspace');
    expect(parsed).not.toHaveProperty('view');
  });

  it('renders the panel: per investor invested, proceeds and multiple at each exit, best and worst exit, and the totals', () => {
    const html = captable.render(state(), { ...ctx, investorReturns: parsed! });
    expect(html).toContain("<section class='ir-panel' id='investor-returns' aria-label='Investor returns'>");
    expect(html).toContain('<h2>Investor returns at exit</h2>');
    expect(html).toContain("aria-label='Investor returns by exit price, scrollable'");
    // Exit price headers (the three prices) and the best/worst columns.
    for (const s of ['>Investor</th>', '>Invested</th>', '>Exit $5M</th>', '>Exit $10M</th>', '>Exit $25M</th>', '>Best exit</th>', '>Worst exit</th>']) expect(html, s).toContain(s);
    // Cedar Angels: $500K in; at $5M $333K (0.67x), at $10M $500K (1x), at $25M $1.23M (2.47x); best 2.47x at $25M, worst 0.67x at $5M.
    const cedar = rowOf(html, 'Cedar Angels');
    expect(cedar).toBe(
      "Cedar Angels <span class='muted'>SAFE</span></th><td>$500K</td><td>$333K <span class='ir-x'>0.67x</span></td><td>$500K <span class='ir-x'>1x</span></td><td>$1.23M <span class='ir-x'>2.47x</span></td><td>2.47x <span class='muted'>at $25M</span></td><td>0.67x <span class='muted'>at $5M</span></td></tr>",
    );
    // Harbor Capital: $1M in; 0.67x, 1x, 1.65x; best 1.65x at $25M.
    expect(rowOf(html, 'Harbor Capital')).toBe(
      "Harbor Capital <span class='muted'>SAFE</span></th><td>$1M</td><td>$667K <span class='ir-x'>0.67x</span></td><td>$1M <span class='ir-x'>1x</span></td><td>$1.65M <span class='ir-x'>1.65x</span></td><td>1.65x <span class='muted'>at $25M</span></td><td>0.67x <span class='muted'>at $5M</span></td></tr>",
    );
    // Lead investor: $6M in; $4M (0.67x), $6M (1x), $6M (1x); best 1x at $10M (the first price on a tie).
    expect(rowOf(html, 'Lead investor (Series A)')).toBe(
      "Lead investor (Series A) <span class='muted'>new investor</span></th><td>$6M</td><td>$4M <span class='ir-x'>0.67x</span></td><td>$6M <span class='ir-x'>1x</span></td><td>$6M <span class='ir-x'>1x</span></td><td>1x <span class='muted'>at $10M</span></td><td>0.67x <span class='muted'>at $5M</span></td></tr>",
    );
    // Totals: investors total ($7.5M invested; $5M / $7.5M / $8.88M with 0.67x / 1x / 1.18x), founders and common
    // (no invested, $0 / $2.5M / $16.1M), and all holders ($5M / $10M / $25M, the exit price).
    expect(plain(html)).toContain("Investors total</th><td>$7.5M</td><td>$5M <span class='ir-x'>0.67x</span></td><td>$7.5M <span class='ir-x'>1x</span></td><td>$8.88M <span class='ir-x'>1.18x</span></td><td>–</td><td>–</td></tr>");
    expect(plain(html)).toContain("Founders and common</th><td>–</td><td>$0</td><td>$2.5M</td><td>$16.1M</td><td>–</td><td>–</td></tr>");
    expect(plain(html)).toContain("All holders</th><td>$7.5M</td><td><b>$5M</b></td><td><b>$10M</b></td><td><b>$25M</b></td><td>–</td><td>–</td></tr>");
    // Best and worst exit across all investors, and the notes (multiples rule; who is in the common total).
    expect(html).toContain("<b>Best exit 2.47x</b> (Cedar Angels at $25M). <b>Worst exit 0.67x</b> (3 investors at $5M).");
    expect(html).toContain('Multiples are proceeds / invested, rounded to 2 decimals');
    expect(html).toContain('Founders and common (Maya (CEO), Jonas (CTO), Advisors, Options granted): no invested amount and no multiple');
    // No raw HTML is injected: the panel is built from escaped strings.
    expect(html).not.toContain('innerHTML');
  });

  it('handles a cap table with no investor money, a realistic currency, and long common-holder lists', () => {
    const none: InvestorReturnsView = {
      exitPrices: [5_000_000, 20_000_000],
      investors: [],
      common: { label: 'Founders and common', holders: [], proceeds: [5_000_000, 20_000_000] },
    };
    const html = investorReturnsPanel(none, 'USD');
    expect(html).toContain('No investor money in the cap table; founders and common take the whole exit.');
    expect(html).toContain('Founders and common: no common stock or option holders.');
    expect(html).toContain('>Exit $5M</th>');
    expect(html).toContain('Investors total</th><td>$0</td><td>$0 <span class=\'ir-x\'>–</span></td><td>$0 <span class=\'ir-x\'>–</span></td>');

    // EUR amounts, a tie between two investors, and 14 common holders named as the first 12 + "and 2 more".
    const tied: InvestorReturnsView = {
      exitPrices: [2_000_000, 4_000_000],
      investors: [
        { holder: 'Ann', kind: 'investor', invested: 1_000_000, proceeds: [2_000_000, 4_000_000], multiples: [2, 4], bestMultiple: 4, bestAt: 4_000_000, worstMultiple: 2, worstAt: 2_000_000 },
        { holder: 'Ben', kind: 'note', invested: 500_000, proceeds: [1_000_000, 2_000_000], multiples: [2, 4], bestMultiple: 4, bestAt: 4_000_000, worstMultiple: 2, worstAt: 2_000_000 },
      ],
      common: { label: 'Founders and common', holders: Array.from({ length: 14 }, (_, i) => `Holder ${i + 1}`), proceeds: [0, 0] },
    };
    const eur = captable.render(state(), { ...ctx, investorReturns: tied }).replace(/^[\s\S]*?(<section class='ir-panel')/, '$1');
    // The view formats in the company's currency; the panel takes the currency it is given.
    const panel = investorReturnsPanel(tied, 'EUR');
    expect(panel).toContain('>Exit €2M</th>');
    expect(panel).toContain('<b>Best exit 4x</b> (Ann and Ben at €4M). <b>Worst exit 2x</b> (Ann and Ben at €2M).');
    expect(panel).toContain('Holder 1, Holder 2, Holder 3, Holder 4, Holder 5, Holder 6, Holder 7, Holder 8, Holder 9, Holder 10, Holder 11, Holder 12 and 2 more');
    expect(eur).toContain("id='investor-returns'");
    // Three or more tied at the same price are counted, as in the assistant's text.
    const three = investorReturnsPanel({ ...tied, investors: [...tied.investors, { ...tied.investors[0]!, holder: 'Cy' }] }, 'USD');
    expect(three).toContain('<b>Best exit 4x</b> (3 investors at $4M)');
  });

  it('ignores a malformed payload, another tool result, and a text-only result', () => {
    const valid = payload;
    const inv = returns.investors[0]!;
    const bad: unknown[] = [
      null,
      undefined,
      'No investor money in the cap table',
      42,
      [],
      {},
      { ...valid, exitPrices: [] },
      { ...valid, exitPrices: 5_000_000 },
      { ...valid, exitPrices: '5M' },
      { ...valid, exitPrices: [0, 10_000_000, 25_000_000] },
      { ...valid, exitPrices: [-5, 10_000_000, 25_000_000] },
      { ...valid, exitPrices: [5_000_000, Number.NaN, 25_000_000] },
      { ...valid, exitPrices: [5_000_000, Number.POSITIVE_INFINITY] },
      { ...valid, exitPrices: [5_000_000, '10'] },
      { ...valid, exitPrices: new Array(21).fill(1_000_000) },
      { ...valid, investors: 'Cedar Angels' },
      { ...valid, investors: [null] },
      { ...valid, investors: [{ ...inv, holder: '' }] },
      { ...valid, investors: [{ ...inv, holder: 7 }] },
      { ...valid, investors: [{ ...inv, kind: 'mystery' }] },
      { ...valid, investors: [{ ...inv, invested: 0 }] },
      { ...valid, investors: [{ ...inv, invested: -500_000 }] },
      { ...valid, investors: [{ ...inv, invested: '500000' }] },
      { ...valid, investors: [{ ...inv, proceeds: [1, 2] }] },
      { ...valid, investors: [{ ...inv, proceeds: [1, 2, Number.NaN] }] },
      { ...valid, investors: [{ ...inv, proceeds: [1, 2, '3'] }] },
      { ...valid, investors: [{ ...inv, multiples: [0.67, 1] }] },
      { ...valid, investors: [{ ...inv, multiples: '0.67x, 1x, 2.47x' }] },
      { ...valid, investors: [{ ...inv, bestMultiple: Number.NaN }] },
      { ...valid, investors: [{ ...inv, worstMultiple: -1 }] },
      { ...valid, investors: [{ ...inv, bestMultiple: 0.5, worstMultiple: 1 }] },
      { ...valid, investors: [{ ...inv, bestAt: 75_000_000 }] },
      { ...valid, investors: [{ ...inv, worstAt: 0 }] },
      { ...valid, common: null },
      { ...valid, common: { ...returns.common, label: '' } },
      { ...valid, common: { ...returns.common, holders: 'Maya' } },
      { ...valid, common: { ...returns.common, holders: [1] } },
      { ...valid, common: { ...returns.common, proceeds: [0, 2_500_000] } },
      { ...valid, common: { ...returns.common, proceeds: [0, '2.5M', 16_121_075.17] } },
    ];
    for (const p of bad) expect(investorReturnsFromPayload(p), JSON.stringify(p)?.slice(0, 140)).toBeNull();
    // Another tool's result (e.g. exit_scenarios or a workspace alone) is not investor returns.
    expect(investorReturnsFromPayload({ view: 'captable', workspace: WS })).toBeNull();
    expect(investorReturnsFromPayload({ exitPrices: [5_000_000], scenarios: [] })).toBeNull();
    // Extra unknown fields do not hurt a valid payload.
    expect(investorReturnsFromPayload({ ...valid, extra: true })).toEqual(parsed);
    // With a one-exit list the lengths must match that list (the sample's 3-exit arrays are refused).
    expect(investorReturnsFromPayload({ ...valid, exitPrices: [5_000_000, 10_000_000] })).toBeNull();
    // The panel draws nothing without a result.
    expect(investorReturnsPanel(null)).toBe('');
    expect(investorReturnsPanel(undefined)).toBe('');
  });

  it("keeps the panel across the view's own saves and text-only results, clears it on another model result", () => {
    const current = parsed!;
    // A text-only result (no structuredContent) is ignored.
    expect(investorReturnsAfterResult(current, undefined)).toBe(current);
    expect(investorReturnsAfterResult(current, null)).toBe(current);
    // The view's own save replies (fromView) never change it, even if they carry other data.
    expect(investorReturnsAfterResult(current, { delta: {} }, true)).toBe(current);
    expect(investorReturnsAfterResult(null, payload, true)).toBeNull();
    // A new model result replaces it or clears it.
    expect(investorReturnsAfterResult(null, payload)).toEqual(parsed);
    expect(investorReturnsAfterResult(current, { view: 'captable', workspace: WS })).toBeNull();
    // Another tool's structured result (e.g. term_sheet_draft) clears it.
    expect(investorReturnsAfterResult(current, { view: 'captable', company: 'X', round: {}, ownership: [], terms: {}, warnings: [], markdown: '# T' })).toBeNull();
    // A malformed investor_returns result clears it rather than showing bad numbers or throwing.
    expect(investorReturnsAfterResult(current, { ...payload, common: null })).toBeNull();
    expect(investorReturnsAfterResult(null, { ...payload, investors: [{ ...returns.investors[0], injected: '<script>' }, null] })).toBeNull();
  });

  it('caps a nonsense multiple at over 1,000x instead of an exponent or 16 digits', () => {
    const huge = {
      ...payload,
      investors: payload.investors.map((inv, i) => (i === 0 ? { ...inv, multiples: [1e15, 1e15, 1e15], bestMultiple: 1e15, worstMultiple: 1e15 } : inv)),
    };
    const p = investorReturnsFromPayload(huge);
    expect(p).not.toBeNull();
    const html = investorReturnsPanel(p, 'USD');
    expect(html).toContain('over 1,000x');
    expect(html).not.toMatch(/\d{7,}|\de[+-]?\d/);
    expect(html).not.toContain('1e+15');
  });

  it('escapes holder names, kinds, the common label and holders from the payload', () => {
    const evil = returns.investors[0]!;
    const p = investorReturnsFromPayload({
      exitPrices: PRICES,
      investors: [{ ...evil, holder: '<script>alert(1)</script> & "Co"', kind: 'investor', bestMultiple: 2.47, bestAt: 25_000_000 }],
      common: { label: '<img src=x onerror=alert(2)>', holders: ['<b>Maya</b>', '</td></tr><script>x()</script>'], proceeds: [0, 0, 0] },
    });
    expect(p).not.toBeNull();
    const html = investorReturnsPanel(p, 'USD');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Maya</b>');
    expect(html).toContain('&#60;script&#62;alert(1)&#60;/script&#62; &#38; &#34;Co&#34;');
    expect(html).toContain('&#60;img src=x onerror=alert(2)&#62;');
    expect(html).toContain('&#60;b&#62;Maya&#60;/b&#62;');
    // An extra injected script in a "kind" string is refused by validation, not rendered.
    expect(investorReturnsFromPayload({ exitPrices: PRICES, investors: [{ ...evil, kind: '<script>' }], common: returns.common })).toBeNull();
  });

  it('shows the panel only on the cap table view, keeps every existing cap table section, and every other view renders', () => {
    const withPanel = captable.render(state(), { ...ctx, investorReturns: parsed! });
    const without = captable.render(state(), ctx);
    expect(without).not.toContain("id='investor-returns'");
    for (const s of ['Priced round', 'Ownership after Series A', 'Take the cap table with you', "data-act='export-ocf'", "data-act='export-csv'", 'Exit waterfall', 'Edit shareholders, option pool, SAFEs, notes, secondary sales and option grants']) {
      expect(withPanel, s).toContain(s);
      expect(without, s).toContain(s);
    }
    // Both panels can be on screen together (term sheet first, then investor returns).
    const both = captable.render(state(), { ...ctx, investorReturns: parsed!, termSheet: undefined });
    expect(both.indexOf("id='investor-returns'")).toBeLessThan(both.indexOf('<h2>Priced round</h2>'));
    for (const v of viewRegistry.list()) {
      const html = v.render(state(v.id), { ...ctx, investorReturns: parsed! });
      expect(html.length, v.id).toBeGreaterThan(0);
      if (v.id === 'captable') expect(html).toContain("id='investor-returns'");
      else expect(html, v.id).not.toContain("id='investor-returns'");
    }
  });
});
