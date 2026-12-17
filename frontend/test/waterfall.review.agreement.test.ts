/**
 * Review 2026-12-15: the assistant's exit text (cap_table_modeler exitValue) and the view's exit
 * table say the same thing, holder by holder, over seeded random cap tables with preferred stock,
 * SAFEs and rounds of every kind.
 */
import { describe, expect, it } from 'vitest';
import { exitLines } from '../../backend/src/summaries';
import { randomInput, rng } from '../../code/test/review/random';
import { computeCapTable } from '@founderkit/core';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

/**
 * A correctness sweep (hundreds of full view renders), not a speed test: speed is measured in CPU time in
 * perf.test.ts. Vitest's 5 s default is wall-clock, and on a shared machine at load 100+ this sweep took
 * 5.2 to 18.8 s on main as well (2026-12-17), so it gets its own bound.
 */
const AGREEMENT_TIMEOUT_MS = 120_000;

const HOW: Record<string, string> = { common: 'Common', preference: 'Preference', converts: 'Converts', 'preference + share': 'Preference + share' };

function viewRows(html: string): Map<string, [string, string]> {
  const start = html.indexOf("<caption class='sr-only'>Exit payouts</caption>");
  const body = html.slice(start, html.indexOf('</table>', start));
  const rows = new Map<string, [string, string]>();
  for (const row of body.split(/<tr[^>]*>/).slice(2)) {
    const cells = row
      .split(/<t[hd][^>]*>/)
      .slice(1)
      .map((c) => c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (cells[0] !== 'Total') rows.set(cells[0]!, [cells[2]!, cells[3]!]);
  }
  return rows;
}

describe('exit waterfall: assistant text and view agree', () => {
  it('120 random cap tables x 3 exit values', () => {
    const r = rng(1215);
    let compared = 0;
    for (let n = 0; n < 120; n++) {
      const input = randomInput(r);
      try {
        computeCapTable(input);
      } catch {
        continue;
      }
      const ws = {
        isSample: false,
        company: { name: 'Co', currency: 'USD' },
        runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
        capTable: input,
        metrics: { mrr: 0 },
        pipeline: { target: null, investors: [] },
      } as unknown as Workspace;
      for (const exit of [1e6 * 10 ** (r() * 3), 3e6, 250e6]) {
        const text = exitLines(ws as never, exit)[0]!;
        const html = captable.render({ view: 'captable', today: '2026-12-15', month: '2026-12', workspace: ws, draft: false } as State, {
          config: { profile: 'classic', density: 'comfortable' },
          exitValue: exit,
          demo: false,
        } as UiContext);
        const rows = viewRows(html);
        const list = text.slice(text.indexOf(': ') + 2, -1).split(', ');
        for (const item of list) {
          const m = /^(.*) (\S+) \(([^)]*)\)$/.exec(item);
          if (!m) continue; // "N more $X"
          const [, name, money, how] = m;
          expect(rows.get(name!), `${name} in ${text}`).toEqual([HOW[how!], money]);
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(600);
  }, AGREEMENT_TIMEOUT_MS);
});
