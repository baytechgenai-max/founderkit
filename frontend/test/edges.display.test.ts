/**
 * Cap table and pipeline display at degenerate values (optimize round 4): ownership columns
 * with an exact Total row (review 2026-12-13, call 12), tiny stakes that are not "0%", share
 * prices without exponents or "0.0000", and pipeline coverage that never reads 100% short of
 * the target.
 */
import { describe, expect, it } from 'vitest';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';
import metrics from '../src/ui/views/metrics';
import pipeline from '../src/ui/views/pipeline';

const base = (): Workspace => ({
  isSample: false,
  company: { name: 'Edgeco', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
});
const state = (ws: Workspace, view: State['view']): State => ({ view, today: '2026-12-12', month: '2026-12', workspace: ws, draft: false });
const ctx = (exitValue = 100_000_000): UiContext => ({ config: { profile: 'classic', density: 'comfortable' }, exitValue, demo: false });

/** The text of each cell in the table whose caption is `caption`, row by row. */
function table(html: string, caption: string): string[][] {
  const start = html.indexOf(`<caption class='sr-only'>${caption}</caption>`);
  expect(start, caption).toBeGreaterThan(-1);
  const body = html.slice(start, html.indexOf('</table>', start));
  return body
    .split(/<tr[^>]*>/)
    .slice(2)
    .map((row) =>
      row
        .split(/<t[hd][^>]*>/)
        .slice(1)
        .map((cell) => cell.replace(/<[^>]+>/g, ' ').replace(/&#60;/g, '<').replace(/\s+/g, ' ').trim()),
    );
}

describe('cap table display at the edges', () => {
  it('shows ownership and exit columns with an exact Total row of 100%', () => {
    // Three equal holders read 33.3% each, as in the text the model reads. Review 2026-12-13
    // (call 12) replaced call 6's whole-column rounding (33.4%, 33.3%, 33.3%) with a Total row.
    const ws = base();
    ws.capTable.holders = [
      { id: 'a', name: 'Ada', kind: 'founder', shares: 1 },
      { id: 'b', name: 'Bo', kind: 'founder', shares: 1 },
      { id: 'c', name: 'Cy', kind: 'founder', shares: 1 },
    ];
    const html = captable.render(state(ws, 'captable'), ctx());
    const own = table(html, 'Ownership before and after');
    expect(own.map((r) => r[2])).toEqual(['33.3%', '33.3%', '33.3%', '100%']);
    expect(own.at(-1)!.slice(0, 3)).toEqual(['Total', '100%', '100%']);
    const exit = table(html, 'Exit payouts');
    expect(exit.map((r) => r[1])).toEqual(['33.3%', '33.3%', '33.3%', '100%']);
    // Columns: holder, ownership, takes (common / preference / converts), payout.
    expect(exit.at(-1)).toEqual(['Total', '100%', '', '$100M']);
  });

  it('shows a tiny real stake as "<0.1%", a sub-cent share price as "under USD 0.0001", and no exponent', () => {
    const ws = base();
    ws.capTable.holders = [
      { id: 'a', name: 'Ada', kind: 'founder', shares: 1e13 },
      { id: 'b', name: 'Tiny', kind: 'employee', shares: 1 },
    ];
    ws.capTable.round = { name: 'Seed', investor: 'Lead', preMoney: 1, investment: 1, targetPoolPct: 0 };
    const html = captable.render(state(ws, 'captable'), ctx(0.01));
    const own = table(html, 'Ownership before and after');
    expect(own.find((r) => r[0]!.startsWith('Tiny'))!.slice(1, 3)).toEqual(['<0.1%', '<0.1%']);
    expect(html).toContain('under USD 0.0001 per share');
    expect(html).not.toMatch(/\de[+-]?\d|NaN|Infinity|USD 0\.0000/);
  });

  it('shows a cap table with only an option pool as a banner, not "Option pool 100%"', () => {
    const ws = base();
    ws.capTable.holders = [{ id: 'a', name: 'Ada', kind: 'founder', shares: 0 }];
    ws.capTable.optionPoolAvailable = 3;
    const html = captable.render(state(ws, 'captable'), ctx());
    expect(html).toContain("<div class='banner'>The cap table needs at least one holder with shares.</div>");
    expect(html).not.toContain('Exit payouts');
    // The editor that fixes it (the holder's shares) is open, not behind a closed disclosure.
    expect(html).toContain("<details class='detail' data-keep='cap-editors' open>");
    // A cap table that can be priced leaves it closed; the empty one opens it too (ui.test).
    ws.capTable.holders = [{ id: 'a', name: 'Ada', kind: 'founder', shares: 1000 }];
    expect(captable.render(state(ws, 'captable'), ctx())).toContain("<details class='detail' data-keep='cap-editors'>");
  });
});

describe('metrics display at the edges', () => {
  it('caps nonsense inputs at over 1,000% / over 1,000x, never 16-digit ratios', () => {
    const ws = base();
    ws.metrics = { mrr: 1000, newMrr: 999.99, churnedMrr: 0.01, customers: 1, newCustomers: 1, salesMarketingSpend: 1e-3, netBurn: 1e12, grossMarginPct: 100 };
    const html = metrics.render(state(ws, 'metrics'), ctx());
    // The scorecard only: the input fields below it hold the raw numbers typed (1000000000000).
    const scorecard = html.slice(0, html.indexOf('<h2>Revenue and retention</h2>'));
    expect(scorecard).toContain('over 1,000%');
    expect(scorecard).toContain('over 1,000x');
    expect(scorecard).not.toMatch(/\d{7,}|\de[+-]?\d|NaN|Infinity/);
    // The grades still come from the exact value: growth, quick ratio, LTV:CAC and magic number are great.
    expect(scorecard).toContain("g-great'>over 1,000%");
  });
});

describe('pipeline display at the edges', () => {
  it('reads 99% short of the target, and "over 1,000%" against a target of a few cents', () => {
    const ws = base();
    ws.pipeline = { target: 1_400_000, investors: [{ id: 'a', name: 'A', stage: 'term-sheet', checkSize: 1_992_000 }] };
    expect(pipeline.render(state(ws, 'pipeline'), ctx())).toContain('99% coverage');
    ws.pipeline = { target: 0.004, investors: [{ id: 'a', name: 'A', stage: 'committed', checkSize: 1e12 }] };
    const html = pipeline.render(state(ws, 'pipeline'), ctx());
    // Round 5 (call 10): the target itself is not "$0" (it was 'over 1,000% of $0').
    expect(html).toContain('over 1,000% of &#60;$0.01');
    expect(html).not.toMatch(/\de[+-]?\d|Infinity|NaN/);
  });
});
