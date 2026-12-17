/**
 * Later rounds in the cap table view: the dilution path table, the exit after the last round, the
 * default a new later round starts from, and agreement with the assistant's text.
 */
import { describe, expect, it } from 'vitest';
import { exitLines, summarize } from '../../backend/src/summaries';
import { randomInput, rng } from '../../code/test/review/random';
import { computeRoundPath } from '@founderkit/core';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable, { nextLaterRound } from '../src/ui/views/captable';

/**
 * A correctness sweep (hundreds of full view renders), not a speed test: speed is measured in CPU time in
 * perf.test.ts. Vitest's 5 s default is wall-clock, and on a shared machine at load 100+ this sweep took
 * 5.2 to 18.8 s on main as well (2026-12-17), so it gets its own bound.
 */
const AGREEMENT_TIMEOUT_MS = 120_000;

const wsOf = (capTable: unknown): Workspace =>
  ({
    isSample: false,
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable,
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

const render = (ws: Workspace, exitValue = 30_000_000): string =>
  captable.render({ view: 'captable', today: '2026-12-17', month: '2026-12', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue,
    demo: false,
  } as UiContext);

const cellsOf = (row: string): string[] =>
  row
    .split(/<t[hd][^>]*>/)
    .slice(1)
    .map((c) => c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

/** Rows of the dilution path table: name (without its kind) -> cells. */
function pathTable(html: string): Map<string, string[]> {
  const start = html.indexOf('Fully diluted ownership after each round</caption>');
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
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionsGranted: 1_000_000,
  optionPoolAvailable: 1_000_000,
  safes: [],
  round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
  laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 10_000_000, targetPoolPct: 15 }],
};

describe('later rounds in the cap table view', () => {
  it('shows the hand-worked dilution path and the exit after the Series A', () => {
    const html = render(wsOf(hand));
    const table = pathTable(html);
    expect(html).toContain("<th scope='col'>Today</th><th scope='col'>After Seed</th><th scope='col'>After Series A</th>");
    expect(table.get('Founders founder')).toEqual(['80%', '62.2%', '41.5%']);
    expect(table.get('A fund (Series A) investor')).toEqual(['–', '–', '25%']);
    expect(table.get('Price per share')).toEqual(['–', 'USD 0.7778', 'USD 2.0741']);
    expect(table.get('Post-money')).toEqual(['–', '$10M', '$40M']);
    expect(html).toContain('Exit waterfall after Series A</h2>');
    // The view's exit table says what the assistant's text says (code/test/rounds.test.ts has the hand numbers).
    expect(exitLines(wsOf(hand) as never, 30_000_000)[0]).toContain('Founders $13.8M (common)');
    expect(html).toMatch(/<th scope='row'>Founders<\/th><td>[^<]*<\/td><td>Common<\/td><td>\$13\.8M<\/td>/);
    expect(html).toContain("data-act='add-later'");
  });

  it('without later rounds there is no path table, only the editor', () => {
    const html = render(wsOf({ ...hand, laterRounds: [] }));
    expect(pathTable(html).size).toBe(0);
    expect(html).toContain('<h2>Later rounds</h2>');
    expect(html).toContain('Exit waterfall</h2>');
  });

  it('a later round that cannot be priced shows why and keeps the editor', () => {
    const html = render(wsOf({ ...hand, laterRounds: [{ name: 'Huge pool', preMoney: 1_000_000, investment: 1_000_000, targetPoolPct: 50 }] }));
    expect(html).toContain("<div class='banner'>Huge pool: ");
    expect(html).toContain("data-s='later' data-i='0' data-k='preMoney'");
  });

  it('a new later round starts at 3x the last post-money, selling 20%, with the next series name', () => {
    expect(nextLaterRound(wsOf({ ...hand, laterRounds: [] }))).toEqual({ name: 'Series A', preMoney: 30_000_000, investment: 7_500_000, targetPoolPct: 10 });
    expect(nextLaterRound(wsOf(hand))).toEqual({ name: 'Series B', preMoney: 120_000_000, investment: 30_000_000, targetPoolPct: 10 });
    expect(nextLaterRound(wsOf({ ...hand, round: null }))).toBeNull();
  });

  it("agrees with the assistant's dilution path line on 80 random cap tables", () => {
    const r = rng(1217);
    let compared = 0;
    for (let n = 0; n < 200 && compared < 400; n++) {
      const input = randomInput(r) as Record<string, unknown> & { round?: unknown };
      if (!input.round) continue;
      const laterRounds = Array.from({ length: 1 + Math.floor(r() * 3) }, (_, i) => ({
        name: `Series ${'ABC'[i]}`,
        preMoney: Math.round(2e7 * (i + 1) * (0.5 + r())),
        investment: Math.round(5e6 * (i + 1) * (0.5 + r())),
        targetPoolPct: Math.round(r() * 20),
      }));
      const capTable = { ...input, laterRounds };
      try {
        computeRoundPath(capTable as never);
      } catch {
        continue;
      }
      const ws = wsOf(capTable);
      const text = summarize('captable', ws as never, '2026-12-17', 'workspace.json');
      const line = text.split('\n').find((l) => l.startsWith('Dilution path to '))!;
      expect(line, text).toBeDefined();
      const table = pathTable(render(ws));
      const lastByName = new Map([...table].map(([k, v]) => [k.replace(/ (founder|investor|employee|advisor|other|options|pool|safe)$/, ''), v[v.length - 1]!]));
      for (const item of line.slice(line.indexOf(': ') + 2, -1).split(', ')) {
        const m = /^(.*) (\S+%)$/.exec(item)!;
        expect(lastByName.get(m[1]!), `${m[1]} in ${line}`).toBe(m[2]);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(150);
  }, AGREEMENT_TIMEOUT_MS);
});

describe('read-only link in the footer', () => {
  it('offers the share button, and shows the link with what sharing means once asked', async () => {
    const { footer } = await import('../src/ui/components');
    expect(footer('Ready', { demo: false })).toContain("data-act='share'");
    const html = footer('Ready', { demo: false, shareLink: "https://founderkit-a48.pages.dev/#s=1.abc'x" });
    expect(html).toContain("id='share-link' readonly value='https://founderkit-a48.pages.dev/#s=1.abc&#39;x'");
    expect(html).toContain('The investor pipeline is left out.');
    expect(html).toContain('browsers do not send that part to the website');
    expect(footer('Ready', { demo: false })).not.toContain('share-box');
  });
});
