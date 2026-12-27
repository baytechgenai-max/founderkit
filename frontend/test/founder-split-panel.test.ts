/**
 * The founder split panel in the cap table view (round 40): when the assistant calls `cofounder_split`, the view
 * shows the split it returned (structuredContent: cofounders, totalPoints, factorWeights, vesting, schedule,
 * warnings, markdown) — each cofounder's factor scores, weighted points and share (two decimals), the factor
 * weights, the vesting terms, the monthly vesting schedule, the warnings, and the whole split as Markdown in a
 * copyable block whose Copy Markdown button copies exactly structuredContent.markdown. The split comes from
 * `cofounderSplit` and `cofounderSplitMarkdown` in @founderkit/core (code/test/cofounder-split.test.ts), the same
 * functions the tool runs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cofounderSplit, cofounderSplitMarkdown, type CofounderSplitInput, type CofounderSplitResult } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { actionRegistry, runAction, type ActionApi } from '../src/ui/actions';
import {
  FOUNDER_SPLIT_COPY_ACTION,
  FOUNDER_SPLIT_DOWNLOAD_ACTION,
  FOUNDER_SPLIT_ID,
  FOUNDER_SPLIT_MARKDOWN_ID,
  copyFounderSplitMarkdown,
  founderSplitAfterResult,
  founderSplitFileName,
  founderSplitFromPayload,
  founderSplitPanel,
  founderSplitVestingText,
} from '../src/ui/founder-split';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';
import captable from '../src/ui/views/captable';

const WS = sample as unknown as Workspace;
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (view: State['view'] = 'captable'): State => ({ view, today: '2026-12-27', month: '2026-12', workspace: WS, draft: false });

// Ana 9/10/8, Ben 7/8/6, Cy 5/6/4 on role/commitment/idea, weights 40/35/25: 910 / 710 / 510 points, 2,130 in all;
// 42.72% + 33.33% + 23.95% = 100.00% (Cy takes the leftover hundredth, largest remainder).
const INPUT: CofounderSplitInput = {
  cofounders: [
    { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
    { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
    { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
  ],
  factorWeights: { role: 40, commitment: 35, idea: 25 },
  vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
};

/** What the server's `cofounder_split` result carries in structuredContent (payload() adds view, workspace, ...). */
function payloadOf(split: CofounderSplitResult = cofounderSplit(INPUT), ws: Workspace = WS): Record<string, unknown> {
  return { view: 'captable', today: '2026-12-27', month: '2026-12', workspace: ws, ...split, markdown: cofounderSplitMarkdown(split) };
}

const decode = (s: string): string => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

/** The textarea's value as the HTML parser builds it: entities decoded and one leading newline stripped. */
function markdownOf(html: string): string {
  const m = new RegExp(`<textarea id='${FOUNDER_SPLIT_MARKDOWN_ID}'[^>]*>([\\s\\S]*?)</textarea>`).exec(html);
  if (!m) throw new Error('the panel has no Markdown textarea');
  return decode(m[1]!.replace(/^\n/, ''));
}

function copyApi(markdown: string, opts: { execOk?: boolean } = {}) {
  const calls: string[] = [];
  const statuses: Array<[string, string | undefined]> = [];
  const box = {
    value: markdown,
    focus: () => void calls.push('focus'),
    select: () => void calls.push('select'),
  };
  const doc = {
    getElementById: (id: string) => (id === FOUNDER_SPLIT_MARKDOWN_ID ? box : null),
    execCommand: (cmd: string) => {
      calls.push(`exec:${cmd}`);
      return opts.execOk !== false;
    },
  };
  const api: ActionApi = {
    state: state(),
    ctx,
    el: { ownerDocument: doc } as unknown as HTMLElement,
    trigger: 'click',
    save: () => undefined,
    callTool: async () => true,
    reload: async () => true,
    render: () => undefined,
    navigate: () => undefined,
    setStatus: (text, tone) => void statuses.push([text, tone]),
    focusAfterRender: () => undefined,
    fieldError: () => undefined,
    ask: () => undefined,
  };
  return { api, calls, statuses, box };
}

afterEach(() => vi.unstubAllGlobals());

describe('founder split panel (round 40)', () => {
  const split = cofounderSplit(INPUT);
  const payload = payloadOf(split);
  const parsed = founderSplitFromPayload(payload);

  it('reads the cofounder_split structuredContent (3 cofounders, weights, vesting, 48-month schedule, markdown)', () => {
    expect(parsed).not.toBeNull();
    expect(parsed).toEqual({ ...split, markdown: payload.markdown });
    expect(parsed!.cofounders.map((c) => c.percentage)).toEqual([42.72, 33.33, 23.95]);
    expect(parsed!.factorWeights).toEqual([
      { factor: 'role', weight: 40, weightPct: 40 },
      { factor: 'commitment', weight: 35, weightPct: 35 },
      { factor: 'idea', weight: 25, weightPct: 25 },
    ]);
    expect(parsed!.vesting).toEqual({
      startDate: '2026-01-01',
      cliffMonths: 12,
      totalMonths: 48,
      cliffDate: '2027-01-01',
      firstVestDate: '2027-01-01',
      fullyVestedDate: '2030-01-01',
    });
    expect(parsed!.schedule).toHaveLength(48);
    // The result's own view/workspace fields are not part of the panel's data.
    expect(parsed).not.toHaveProperty('workspace');
    expect(parsed).not.toHaveProperty('view');
  });

  it('renders the panel: each share with two decimals, factor weights, vesting terms, the monthly schedule, Copy Markdown and Download .md', () => {
    const html = captable.render(state(), { ...ctx, founderSplit: parsed! });
    expect(html).toContain(`<section class='fs-panel' id='${FOUNDER_SPLIT_ID}' aria-label='Founder split'>`);
    expect(html).toContain('<h2>Founder split</h2>');
    // Tiles: 3 cofounders, 2,130 points, 48 months with a 12-month cliff, fully vested 2030-01-01.
    expect(html).toContain('<div class=\'tiles fs-tiles\'>');
    expect(html).toContain("<span>Cofounders</span><b class=''>3</b><small>shares add up to 100.00%</small>");
    expect(html).toContain("<span>Total points</span><b class=''>2,130</b><small>weight x score</small>");
    expect(html).toContain("<span>Vesting</span><b class=''>48 months</b><small>12-month cliff</small>");
    expect(html).toContain("<span>Fully vested</span><b class=''>2030-01-01</b>");
    // Split table: title, each weighted factor's score, points and the share with two decimals.
    expect(html).toContain('<table class=\'fs-table\'>');
    expect(html).toContain("<tr><th scope='col'>Cofounder</th><th scope='col'>Role</th><th scope='col'>Commitment</th><th scope='col'>Idea</th><th scope='col'>Points</th><th scope='col'>Share</th></tr>");
    expect(html).toContain("Ana <span class='muted'>CEO</span></th><td>9</td><td>10</td><td>8</td><td>910</td><td><b>42.72%</b></td></tr>");
    expect(html).toContain("Ben <span class='muted'>CTO</span></th><td>7</td><td>8</td><td>6</td><td>710</td><td><b>33.33%</b></td></tr>");
    expect(html).toContain("Cy <span class='muted'>Design</span></th><td>5</td><td>6</td><td>4</td><td>510</td><td><b>23.95%</b></td></tr>");
    expect(html).toContain("<tr class='total'><th scope='row'>Total</th><td></td><td></td><td></td><td>2,130</td><td><b>100.00%</b></td></tr>");
    // Factor weights: the relative weight and its share of the total.
    expect(html).toContain("<li><b>Role</b> weight 40 <span class='muted'>· 40% of the total weight</span></li>");
    expect(html).toContain("<li><b>Commitment</b> weight 35 <span class='muted'>· 35% of the total weight</span></li>");
    expect(html).toContain("<li><b>Idea</b> weight 25 <span class='muted'>· 25% of the total weight</span></li>");
    expect(html).toContain('Points = weight x score (scores 0 to 10; a missing score counts as 0).');
    // Vesting terms and schedule: nothing before the cliff, 25% (12/48 of each grant) at month 12, 100% at month 48.
    expect(html).toContain(
      'Vesting: 48 months in total with a 12-month cliff, starting 2026-01-01; cliff date 2027-01-01; fully vested 2030-01-01. Nothing vests before the cliff; at the cliff 12/48 of each grant vests, then 1/48 each month.',
    );
    expect(html).toContain('<table class=\'fs-schedule\'>');
    expect(html).toContain("<tr><th scope='col'>Month</th><th scope='col'>Date</th><th scope='col'>Ana</th><th scope='col'>Ben</th><th scope='col'>Cy</th><th scope='col'>Total</th></tr>");
    expect(html).toContain("<tr><th scope='row'>1</th><td>2026-02-01</td><td>0%</td><td>0%</td><td>0%</td><td>0%</td></tr>");
    expect(html).toContain("<tr><th scope='row'>11</th><td>2026-12-01</td><td>0%</td><td>0%</td><td>0%</td><td>0%</td></tr>");
    expect(html).toContain("<tr><th scope='row'>12</th><td>2027-01-01</td><td>10.68%</td><td>8.3325%</td><td>5.9875%</td><td>25%</td></tr>");
    expect(html).toContain("<tr><th scope='row'>13</th><td>2027-02-01</td><td>11.57%</td><td>9.0269%</td><td>6.4865%</td><td>27.0834%</td></tr>");
    expect(html).toContain("<tr><th scope='row'>24</th><td>2028-01-01</td><td>21.36%</td><td>16.665%</td><td>11.975%</td><td>50%</td></tr>");
    expect(html).toContain("<tr><th scope='row'>48</th><td>2030-01-01</td><td>42.72%</td><td>33.33%</td><td>23.95%</td><td>100%</td></tr>");
    expect((html.match(/<tr><th scope='row'>\d+<\/th>/g) ?? []).length).toBe(48);
    // Warnings: none for this split. Copy Markdown / Download .md and the Markdown block.
    expect(html).toContain('<h3>Warnings</h3>');
    expect(html).toContain("<p class='muted'>None.</p>");
    expect(html).toContain("<button type='button' data-act='fs:copy' id='fs-copy'>Copy Markdown</button>");
    expect(html).toContain(`<button type='button' data-act='${FOUNDER_SPLIT_DOWNLOAD_ACTION}' id='fs-download'>Download .md</button>`);
    expect(markdownOf(html)).toBe(payload.markdown);
    expect(html).not.toContain('innerHTML');
  });

  it('the Markdown is the whole split: the split table, the weights, the vesting terms, the 48-month schedule and the notice', () => {
    const md = payload.markdown as string;
    expect(md.startsWith('# Cofounder equity split\n\nPlanning model, not legal or tax advice.\n')).toBe(true);
    expect(md).toContain('| Cofounder | Title | Role | Commitment | Idea | Points | Share |\n|---|---|---:|---:|---:|---:|---:|\n| Ana | CEO | 9 | 10 | 8 | 910 | 42.72% |\n| Ben | CTO | 7 | 8 | 6 | 710 | 33.33% |\n| Cy | Design | 5 | 6 | 4 | 510 | 23.95% |\n| **Total** |  |  |  |  | 2,130 | **100.00%** |');
    expect(md).toContain('## Factor weights\n\n| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 40 | 40% |\n| Commitment | 35 | 35% |\n| Idea | 25 | 25% |');
    expect(md).toContain('- Start date: 2026-01-01\n- Cliff: 12 months (cliff date 2027-01-01)\n- Vesting period: 48 months (fully vested 2030-01-01)\n- Nothing vests before the cliff; at the cliff 12/48 of each grant vests, then 1/48 each month.');
    expect(md).toContain('| Month | Date | Ana | Ben | Cy | Total |\n|---:|---|---:|---:|---:|---:|\n| 1 | 2026-02-01 | 0% | 0% | 0% | 0% |');
    expect(md).toContain('| 12 | 2027-01-01 | 10.68% | 8.3325% | 5.9875% | 25% |');
    expect(md).toContain('| 48 | 2030-01-01 | 42.72% | 33.33% | 23.95% | 100% |');
    expect((md.match(/^\| \d+ \| \d{4}-\d{2}-\d{2} \|/gm) ?? []).length).toBe(48);
    expect(md).not.toContain('## Warnings');
    expect(md.endsWith('\n---\n\n*Planning model, not legal or tax advice.*\n')).toBe(true);
  });

  it('shows a no-cliff split and its warnings, with the vesting sentence for no cliff', () => {
    const split2 = cofounderSplit({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 0.4 } },
        { name: 'Cy', scores: { role: 0 } },
      ],
      vesting: { startDate: '2026-01-31', cliffMonths: 0, totalMonths: 24 },
    });
    const p = founderSplitFromPayload(payloadOf(split2));
    expect(p).not.toBeNull();
    expect(p!.vesting.cliffDate).toBeNull();
    const html = founderSplitPanel(p!);
    expect(html).toContain("<span>Vesting</span><b class=''>24 months</b><small>no cliff</small>");
    expect(html).toContain("<span>Fully vested</span><b class=''>2028-01-31</b>");
    expect(html).toContain('Vesting: 24 months in total with no cliff, starting 2026-01-31; first vest 2026-02-28; fully vested 2028-01-31. 1/24 of each grant vests each month.');
    expect(html).toContain('Ana</th><td>10</td><td>10</td><td><b>96.15%</b></td></tr>');
    expect(html).toContain('Ben</th><td>0.4</td><td>0.4</td><td><b>3.85%</b></td></tr>');
    expect(html).toContain('Cy</th><td>0</td><td>0</td><td><b>0.00%</b></td></tr>');
    expect(html).toContain("<ul class='insights fs-warnings'>");
    expect(html).toContain('<li>Ana holds 96.15%: the other cofounders together hold 3.85% (under 15%); check the split reflects what each will contribute.</li>');
    expect(html).toContain('<li>Cy gets 0%: no points from the weighted factors.</li>');
    expect(html).toContain('<li>No cliff: equity starts vesting in month 1; a 12-month cliff is the common default.</li>');
    expect(html).not.toContain("<p class='muted'>None.</p>");
    // The schedule runs 24 months.
    expect((html.match(/<tr><th scope='row'>\d+<\/th>/g) ?? []).length).toBe(24);
    expect(markdownOf(html)).toBe(cofounderSplitMarkdown(split2));
    expect(cofounderSplitMarkdown(split2)).toContain('- Cliff: none\n- Vesting period: 24 months (fully vested 2028-01-31)\n- 1/24 of each grant vests each month; first vest 2026-02-28.');
  });

  it('omits a missing title and shows a single scored factor (equal weight 1 = 100%)', () => {
    const split3 = cofounderSplit({ cofounders: [{ name: 'Ann', scores: { role: 3 } }, { name: 'Bo', scores: { role: 1 } }], vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 } });
    const html = founderSplitPanel(founderSplitFromPayload(payloadOf(split3))!);
    expect(html).toContain('<th scope=\'col\'>Cofounder</th><th scope=\'col\'>Role</th><th scope=\'col\'>Points</th><th scope=\'col\'>Share</th>');
    expect(html).toContain("<tr><th scope='row'>Ann</th><td>3</td><td>3</td><td><b>75.00%</b></td></tr>");
    expect(html).toContain("<tr><th scope='row'>Bo</th><td>1</td><td>1</td><td><b>25.00%</b></td></tr>");
    expect(html).toContain("<li><b>Role</b> weight 1 <span class='muted'>· 100% of the total weight</span></li>");
    expect(html).toContain('| Ann | – | 3 | 3 | 75.00% |');
  });

  it('accepts a tiny factor weight whose share rounds to 0%, and says "<0.01%" and "<0.000001" rather than 0', () => {
    const split4 = cofounderSplit({
      cofounders: [{ name: 'Ann', scores: { role: 10, idea: 0 } }, { name: 'Bo', scores: { role: 10, idea: 0 } }, { name: 'Cy', scores: { role: 0 } }],
      factorWeights: { role: 1000, idea: 0.001 },
      vesting: { startDate: '2026-01-01' },
    });
    expect(split4.factorWeights.map((f) => f.weightPct)).toEqual([100, 0]);
    const p = founderSplitFromPayload(payloadOf(split4));
    expect(p).not.toBeNull();
    const html = founderSplitPanel(p!);
    expect(html).toContain("<li><b>Role</b> weight 1,000 <span class='muted'>· 100% of the total weight</span></li>");
    // The weight is positive, so its share reads "<0.01%", not "0%" (the same wording as the text report).
    expect(html).toContain("<li><b>Idea</b> weight 0.001 <span class='muted'>· &#60;0.01% of the total weight</span></li>");
    expect(html).toContain("Cy</th><td>0</td><td>0</td><td>0</td><td><b>0.00%</b></td></tr>");
    expect(cofounderSplitMarkdown(split4)).toContain('| Role | 1,000 | 100% |\n| Idea | 0.001 | <0.01% |');
    // A positive weight below 6 decimals reads "<0.000001", not 0, in the panel and the Markdown.
    const split5 = cofounderSplit({
      cofounders: [{ name: 'Ann', scores: { role: 10 } }, { name: 'Bo', scores: { role: 5 } }],
      factorWeights: { role: 1000, commitment: 1e-9 },
      vesting: { startDate: '2026-01-01' },
    });
    const p5 = founderSplitFromPayload(payloadOf(split5));
    expect(p5).not.toBeNull();
    expect(founderSplitPanel(p5!)).toContain("<li><b>Commitment</b> weight &#60;0.000001 <span class='muted'>· &#60;0.01% of the total weight</span></li>");
    expect(cofounderSplitMarkdown(split5)).toContain('| Role | 1,000 | 100% |\n| Commitment | <0.000001 | <0.01% |');
  });

  it('accepts a split whose points all round to 0 at 4 decimals (tiny positive scores): the shares still add to 100%', () => {
    // Scores 0.00001 and 0.00002: positive, so the split is real (33.33% / 66.67%); each points value rounds to 0
    // at 4 decimals and totalPoints is the sum of the rounded points, 0 (round 40). The view must still draw it.
    const tiny = cofounderSplit({
      cofounders: [{ name: 'Ann', scores: { role: 0.00001 } }, { name: 'Bo', scores: { role: 0.00002 } }],
      vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
    });
    expect(tiny.totalPoints).toBe(0);
    expect(tiny.cofounders.map((c) => c.points)).toEqual([0, 0]);
    expect(tiny.cofounders.map((c) => c.percentage)).toEqual([33.33, 66.67]);
    const p = founderSplitFromPayload(payloadOf(tiny));
    expect(p).not.toBeNull();
    const html = founderSplitPanel(p!);
    expect(html).toContain("<span>Total points</span><b class=''>0</b><small>weight x score</small>");
    expect(html).toContain("<tr><th scope='row'>Ann</th><td>0</td><td>0</td><td><b>33.33%</b></td></tr>");
    expect(html).toContain("<tr><th scope='row'>Bo</th><td>0</td><td>0</td><td><b>66.67%</b></td></tr>");
    expect(html).toContain("<tr class='total'><th scope='row'>Total</th><td></td><td>0</td><td><b>100.00%</b></td></tr>");
    expect(markdownOf(html)).toBe(cofounderSplitMarkdown(tiny));
    expect(markdownOf(html)).toContain('| **Total** |  |  | 0 | **100.00%** |');
    // After the result: the split is kept (not treated as an invalid payload and cleared).
    expect(founderSplitAfterResult(null, payloadOf(tiny))).toEqual(p);
  });

  it('ignores a malformed payload, another tool result, and a text-only result', () => {
    const valid = payload;
    const bad: unknown[] = [
      null,
      undefined,
      'the split as text',
      42,
      [],
      {},
      { ...valid, markdown: '' },
      { ...valid, markdown: 7 },
      { ...valid, markdown: null },
      { ...valid, cofounders: 'Ana' },
      { ...valid, cofounders: [split.cofounders[0]] },
      { ...valid, cofounders: Array.from({ length: 13 }, (_, i) => ({ ...split.cofounders[0]!, name: `P${i + 1}` })) },
      { ...valid, cofounders: [{ ...split.cofounders[0]!, name: '' }, split.cofounders[1], split.cofounders[2]] },
      { ...valid, cofounders: [{ ...split.cofounders[0]!, title: 5 }, split.cofounders[1], split.cofounders[2]] },
      { ...valid, cofounders: [{ ...split.cofounders[0]!, scores: { role: 9, commitment: 10, idea: 8 } }, split.cofounders[1], split.cofounders[2]] },
      { ...valid, cofounders: [{ ...split.cofounders[0]!, scores: { ...split.cofounders[0]!.scores, role: 11 } }, split.cofounders[1], split.cofounders[2]] },
      { ...valid, cofounders: [{ ...split.cofounders[0]!, percentage: Number.NaN }, split.cofounders[1], split.cofounders[2]] },
      { ...valid, cofounders: [{ ...split.cofounders[0]!, basisPoints: 4271 }, split.cofounders[1], split.cofounders[2]] },
      // Shares that do not add up to 100.
      { ...valid, cofounders: [split.cofounders[0], split.cofounders[1], { ...split.cofounders[2]!, percentage: 23.94, basisPoints: 2394 }] },
      { ...valid, totalPoints: 0 },
      // totalPoints must be the sum of the cofounders' points as shown (round 40): the Total row equals the rows.
      { ...valid, totalPoints: 2131 },
      { ...valid, totalPoints: 2129.9999 },
      { ...valid, totalPoints: 2130.0001 },
      { ...valid, totalPoints: -2130 },
      { ...valid, totalPoints: '2130' },
      { ...valid, factorWeights: [] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'role', weight: 35, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      { ...valid, factorWeights: [{ factor: 'network', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: 35, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 0, weightPct: 40 }, { factor: 'commitment', weight: 35, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: 35, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 20 }] },
      // Each weight's share of the total must be the weight's own share (40/100, 35/100, 25/100): 100.04% adds up
      // within the old 0.05 tolerance but the idea weight would read 25.04%.
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: 35, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25.04 }] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: 35, weightPct: 34.96 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      // A NaN, infinite or negative weight.
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: Number.NaN, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: Number.POSITIVE_INFINITY, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      { ...valid, factorWeights: [{ factor: 'role', weight: 40, weightPct: 40 }, { factor: 'commitment', weight: -35, weightPct: 35 }, { factor: 'idea', weight: 25, weightPct: 25 }] },
      { ...valid, vesting: null },
      { ...valid, vesting: { ...split.vesting, startDate: '1 Jan 2026' } },
      { ...valid, vesting: { ...split.vesting, cliffMonths: 1.5 } },
      { ...valid, vesting: { ...split.vesting, cliffMonths: 49 } },
      { ...valid, vesting: { ...split.vesting, totalMonths: 0 } },
      { ...valid, vesting: { ...split.vesting, cliffDate: null } },
      { ...valid, vesting: { ...split.vesting, cliffDate: 'yesterday' } },
      { ...valid, vesting: { ...split.vesting, fullyVestedDate: 20300101 } },
      // YYYY-MM-DD shapes that are not real calendar dates.
      { ...valid, vesting: { ...split.vesting, cliffDate: '2027-02-30' } },
      { ...valid, vesting: { ...split.vesting, startDate: '2026-13-01' } },
      { ...valid, vesting: { ...split.vesting, fullyVestedDate: '2030-00-10' } },
      { ...valid, schedule: split.schedule.slice(0, 47) },
      { ...valid, schedule: [{ ...split.schedule[0]!, month: 2 }, ...split.schedule.slice(1)] },
      { ...valid, schedule: [{ ...split.schedule[0]!, date: '2026-02-01T00:00' }, ...split.schedule.slice(1)] },
      { ...valid, schedule: [{ ...split.schedule[0]!, date: '2026-02-30' }, ...split.schedule.slice(1)] },
      { ...valid, schedule: [{ ...split.schedule[0]!, vestedFraction: 2 }, ...split.schedule.slice(1)] },
      { ...valid, schedule: [{ ...split.schedule[0]!, cofounders: split.schedule[0]!.cofounders.slice(0, 2) }, ...split.schedule.slice(1)] },
      { ...valid, schedule: [{ ...split.schedule[0]!, cofounders: [{ ...split.schedule[0]!.cofounders[0]!, name: 'Zed' }, ...split.schedule[0]!.cofounders.slice(1)] }, ...split.schedule.slice(1)] },
      // A month whose total does not equal the sum of the cofounders' rounded vested percents.
      { ...valid, schedule: [split.schedule[0], { ...split.schedule[1]!, totalVestedPct: 1 }, ...split.schedule.slice(2)] },
      { ...valid, warnings: 'No cliff' },
      { ...valid, warnings: [1] },
    ];
    for (const p of bad) expect(founderSplitFromPayload(p), JSON.stringify(p)?.slice(0, 140)).toBeNull();
    // A normal tool result (no split fields) is not a split.
    expect(founderSplitFromPayload({ view: 'captable', workspace: WS })).toBeNull();
    // Extra unknown fields do not hurt a valid split.
    expect(founderSplitFromPayload({ ...valid, extra: true })).toEqual(parsed);
    // The panel draws nothing without a split.
    expect(founderSplitPanel(null)).toBe('');
    expect(founderSplitPanel(undefined)).toBe('');
  });

  it('keeps the split across the view\'s own saves and text-only results, clears it on another model result', () => {
    const current = parsed!;
    expect(founderSplitAfterResult(current, undefined)).toBe(current);
    expect(founderSplitAfterResult(current, null)).toBe(current);
    // The view's own save replies (fromView) never change it, even if they carry other data.
    expect(founderSplitAfterResult(current, { delta: {} }, true)).toBe(current);
    expect(founderSplitAfterResult(null, payload, true)).toBeNull();
    // A new model result replaces the split or clears it.
    expect(founderSplitAfterResult(null, payload)).toEqual(parsed);
    expect(founderSplitAfterResult(current, { view: 'captable', workspace: WS })).toBeNull();
    // A malformed split result is ignored: no panel, no throw.
    expect(founderSplitAfterResult(current, { ...payload, markdown: 3 })).toBeNull();
    expect(founderSplitAfterResult(null, { ...payload, vesting: {} })).toBeNull();
  });

  it('the Copy Markdown action copies structuredContent.markdown exactly with the clipboard API', async () => {
    expect(actionRegistry.get(FOUNDER_SPLIT_COPY_ACTION)).toBeDefined();
    expect(FOUNDER_SPLIT_COPY_ACTION).toBe('fs:copy');
    const written: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async (t: string) => void written.push(t)) } });
    const { api, calls, statuses } = copyApi(payload.markdown as string);
    expect(runAction(FOUNDER_SPLIT_COPY_ACTION, api)).toBe(true);
    // 10 s, not vitest's 1 s default: the write resolves on a microtask, but a loaded machine can hold the event loop.
    await vi.waitFor(() => expect(written).toEqual([payload.markdown]), { timeout: 10_000 });
    expect(written[0]).toBe(payload.markdown);
    expect(calls).toEqual([]); // no select/execCommand when the clipboard API works
    expect(statuses).toContainEqual(['Copied the founder split Markdown.', 'ok']);
  });

  it('falls back to select + execCommand when there is no clipboard API or it refuses', async () => {
    // No clipboard API at all.
    vi.stubGlobal('navigator', {});
    const plain = copyApi(payload.markdown as string);
    runAction(FOUNDER_SPLIT_COPY_ACTION, plain.api);
    expect(plain.calls).toEqual(['focus', 'select', 'exec:copy']);
    expect(plain.statuses).toContainEqual(['Copied the founder split Markdown.', 'ok']);

    // execCommand refused: the text stays selected and the status says how to copy it.
    const refused = copyApi(payload.markdown as string, { execOk: false });
    runAction(FOUNDER_SPLIT_COPY_ACTION, refused.api);
    expect(refused.calls).toEqual(['focus', 'select', 'exec:copy']);
    expect(refused.statuses.at(-1)?.[0]).toMatch(/press Ctrl\+C \(Cmd\+C on a Mac\) to copy it/);
    expect(refused.statuses.at(-1)?.[1]).toBe('info');

    // Clipboard write rejected (sandboxed view): same fallback.
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('NotAllowedError'); }) } });
    const rejected = copyApi(payload.markdown as string);
    runAction(FOUNDER_SPLIT_COPY_ACTION, rejected.api);
    await vi.waitFor(() => expect(rejected.calls).toEqual(['focus', 'select', 'exec:copy']), { timeout: 10_000 });
    expect(rejected.statuses).toContainEqual(['Copied the founder split Markdown.', 'ok']);
  });

  it('does nothing when the Markdown block is missing', () => {
    const statuses: Array<[string, string | undefined]> = [];
    const api = {
      ...copyApi(''),
      el: { ownerDocument: { getElementById: () => null } } as unknown as HTMLElement,
      setStatus: (text: string, tone?: string) => void statuses.push([text, tone]),
    };
    expect(() => copyFounderSplitMarkdown(api.api)).not.toThrow();
    expect(statuses).toEqual([]);
  });

  it('escapes names, titles and warnings, and the textarea cannot be broken out of', () => {
    const evil = cofounderSplit({
      cofounders: [
        { name: '<b>Ann</b> </textarea><img src=x onerror=alert(1)>', title: '<i>CEO</i>', scores: { role: 9, idea: 2 } },
        { name: 'Ben & *Cy*', title: 'CTO | Ops', scores: { role: 7, idea: 4 } },
      ],
      factorWeights: { role: 60, commitment: 40 },
      vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 12 },
    });
    const p = founderSplitFromPayload({
      ...payloadOf(evil),
      warnings: ['<script>warn()</script>', 'Ben & *Cy* holds _50%_ [see](x)'],
      markdown: `${cofounderSplitMarkdown(evil)}\n</textarea><script>alert(2)</script>`,
    });
    expect(p).not.toBeNull();
    const html = founderSplitPanel(p!);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Ann</b>');
    expect(html).not.toContain('<i>CEO</i>');
    expect(html).not.toContain('<b>Cy</b>');
    expect(html).toContain('&#60;script&#62;warn()&#60;/script&#62;');
    expect(html).toContain('Ben &#38; *Cy* holds _50%_ [see](x)');
    expect(html).toContain('Ben &#38; *Cy* <span class=\'muted\'>CTO | Ops</span>');
    expect(markdownOf(html)).toBe(`${cofounderSplitMarkdown(evil)}\n</textarea><script>alert(2)</script>`);
    // The Markdown escapes Markdown syntax in names, titles and warnings (no raw HTML, no stray pipes or emphasis).
    const md = cofounderSplitMarkdown(evil);
    // Ann role 9 -> 540 pts, Ben role 7 -> 420 pts, 960 in all: 56.25% and 43.75% (idea was scored but unweighted).
    expect(md).toContain('| &lt;b&gt;Ann&lt;/b&gt; &lt;/textarea&gt;&lt;img src=x onerror=alert(1)&gt; | &lt;i&gt;CEO&lt;/i&gt; | 9 | 0 | 540 | 56.25% |');
    expect(md).toContain('| Ben &amp; \\*Cy\\* | CTO \\| Ops | 7 | 0 | 420 | 43.75% |');
    expect(md).toContain('| **Total** |  |  |  | 960 | **100.00%** |');
    expect(md).toContain('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 60 | 60% |\n| Commitment | 40 | 40% |');
    expect(md).not.toContain('<script>');
    // The Markdown escapes warnings the same way (the panel's own copy above was replaced for the test).
    const mdWarn = cofounderSplitMarkdown({ ...evil, warnings: ['<script>warn()</script>', 'Ben & *Cy* holds _50%_ [see](x)'] });
    expect(mdWarn).toContain('## Warnings\n\n- &lt;script&gt;warn()&lt;/script&gt;\n- Ben &amp; \\*Cy\\* holds \\_50%\\_ \\[see\\](x)');
    expect(mdWarn).not.toContain('<script>');
    // A Markdown that starts with a newline still comes through exactly (the parser strips only the one we add).
    const leading = founderSplitPanel({ ...p!, markdown: '\n# Title\n' });
    expect(markdownOf(leading)).toBe('\n# Title\n');
  });

  it('the panel tables and controls are accessible: captions, scoped headers, named scroll boxes and unique ids', () => {
    const html = founderSplitPanel(parsed!);
    for (const t of html.match(/<table\b[\s\S]*?<\/table>/g) ?? []) {
      expect(t).toMatch(/<caption\b/);
      for (const th of t.match(/<th\b[^>]*>/g) ?? []) expect(th).toMatch(/scope='(col|row)'/);
    }
    for (const box of html.match(/<div class='scroll'[^>]*>/g) ?? []) expect(box).toMatch(/tabindex='0'[^>]*role='region'[^>]*aria-label='[^']*scrollable'/);
    expect(html).toContain("<textarea id='fs-markdown' class='fs-markdown' readonly rows='20' spellcheck='false' aria-label='Founder split in Markdown'>");
    expect(html).toMatch(/<button type='button' data-act='fs:copy' id='fs-copy'>Copy Markdown<\/button>/);
    expect(html).toMatch(/<button type='button' data-act='export-founder-split' id='fs-download'>Download \.md<\/button>/);
    const ids = [...html.matchAll(/\bid='([^']+)'/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    // Heading order inside the panel: h2, then h3 sections only (never a jump back up or down by two).
    const levels = [...html.matchAll(/<h(\d)\b/g)].map((m) => Number(m[1]));
    expect(levels[0]).toBe(2);
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
    // No raw HTML is injected: the panel is built from escaped strings.
    expect(html).not.toContain('innerHTML');
  });

  it('names the .md file from the company name, and words the vesting terms for a cliff and without one', () => {
    expect(founderSplitFileName('Lumen Labs (sample)')).toBe('lumen-labs-sample-founder-split.md');
    expect(founderSplitFileName('Acme *Labs* [Inc.]')).toBe('acme-labs-inc-founder-split.md');
    expect(founderSplitFileName('Éclair & Co')).toBe('eclair-co-founder-split.md');
    expect(founderSplitFileName('')).toBe('company-founder-split.md');
    expect(founderSplitFileName('   ')).toBe('company-founder-split.md');
    expect(founderSplitVestingText(split.vesting)).toBe(
      'Vesting: 48 months in total with a 12-month cliff, starting 2026-01-01; cliff date 2027-01-01; fully vested 2030-01-01. Nothing vests before the cliff; at the cliff 12/48 of each grant vests, then 1/48 each month.',
    );
    expect(founderSplitVestingText({ startDate: '2026-01-31', cliffMonths: 0, totalMonths: 24, cliffDate: null, firstVestDate: '2026-02-28', fullyVestedDate: '2028-01-31' })).toBe(
      'Vesting: 24 months in total with no cliff, starting 2026-01-31; first vest 2026-02-28; fully vested 2028-01-31. 1/24 of each grant vests each month.',
    );
  });

  it('the panel is only on the cap table view, and every other view still renders', () => {
    const withSplit = { ...ctx, founderSplit: parsed! };
    for (const v of viewRegistry.list()) {
      const html = v.render(state(v.id), withSplit);
      expect(html.length, v.id).toBeGreaterThan(0);
      if (v.id === 'captable') expect(html).toContain("id='founder-split'");
      else expect(html, v.id).not.toContain("id='founder-split'");
    }
    // Without a split the panel is absent, and the cap table view shows the same sections with it on screen.
    const plain = captable.render(state(), ctx);
    const withPanel = captable.render(state(), withSplit);
    expect(plain).not.toContain("id='founder-split'");
    for (const s of ["id='compare-term-sheets'", 'Priced round', 'Exit waterfall', "data-act='export-ocf'", "data-act='export-csv'"]) {
      expect(withPanel, s).toContain(s);
      expect(plain, s).toContain(s);
    }
  });
});
