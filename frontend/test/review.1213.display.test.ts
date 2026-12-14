/**
 * Review 2026-12-13 (logs/2026-12-13-review.md): the view and the text fallback must show the
 * same ownership figures. Call 6 rounded each cap table column as a whole (largest remainder),
 * so the view showed a figure the model never saw: three equal founders read 33.4%, 33.3% and
 * 33.3% on screen and 33.3% each in the text, and 126 of 1,500 seeded workspaces disagreed on
 * at least one holder. Call 12 shows each row's own rounding, plus a Total row.
 */
import { describe, expect, it } from 'vitest';
import { summarize } from '../../backend/src/summaries';
import { repairWorkspace } from '../../backend/src/store';
import { extremeWorkspace, mulberry32 } from '../../backend/test/fixtures/extreme-workspaces';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (ws: Workspace): State => ({ view: 'captable', today: '2026-12-13', month: '2026-12', workspace: ws, draft: false });
const text = (html: string): string =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#60;/g, '<').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ');

/** The After cell of each ownership row, by holder name. */
function afterCells(html: string): Map<string, string> {
  const start = html.indexOf(`<caption class='sr-only'>Ownership before and after</caption>`);
  const body = html.slice(start, html.indexOf('</table>', start));
  const out = new Map<string, string>();
  for (const row of body.split('<tr').slice(2)) {
    const cells = row.split(/<t[hd][^>]*>/).slice(1).map((c) => text(c).trim());
    const name = cells[0]!.replace(/ (founder|investor|employee|advisor|other|pool|safe|round|options?)$/i, '');
    out.set(cells[0]!, cells[2]!);
    out.set(name, cells[2]!);
  }
  return out;
}

/** "Ada 33.3%, Bo 33.3%" from the text summary, as [name, figure] pairs. */
function textFigures(summary: string): Array<[string, string]> {
  const line = summary.split('\n').find((l) => l.startsWith('Cap table'))!;
  const list = line.slice(line.indexOf(': ') + 2, -1);
  return list.split(', ').map((part) => {
    const at = part.lastIndexOf(' ');
    return [part.slice(0, at), part.slice(at + 1)];
  });
}

const base = (holders: Workspace['capTable']['holders']): Workspace => ({
  isSample: false,
  company: { name: 'Edgeco', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders, optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
});

describe('ownership figures: the view and the text agree (review 2026-12-13)', () => {
  it('shows three equal founders as 33.3% each, as the text does, with a 100% Total row', () => {
    const ws = base([
      { id: 'a', name: 'Ada', kind: 'founder', shares: 1 },
      { id: 'b', name: 'Bo', kind: 'founder', shares: 1 },
      { id: 'c', name: 'Cy', kind: 'founder', shares: 1 },
    ]);
    const html = captable.render(state(ws), ctx);
    const cells = afterCells(html);
    expect(['Ada', 'Bo', 'Cy'].map((n) => cells.get(n))).toEqual(['33.3%', '33.3%', '33.3%']);
    expect(textFigures(summarize('captable', ws as never, '2026-12-13', '/x'))).toEqual([
      ['Ada', '33.3%'],
      ['Bo', '33.3%'],
      ['Cy', '33.3%'],
    ]);
    expect(cells.get('Total')).toBe('100%');
    expect(html).toContain('rounded on its own');
  });

  it('every holder figure in the text is the one the view shows (600 seeded workspaces)', () => {
    const rng = mulberry32(0x1213);
    let compared = 0;
    for (let i = 0; i < 600; i++) {
      const ws = repairWorkspace(extremeWorkspace(rng));
      const summary = summarize('captable', ws, '2026-12-13', '/x');
      if (!/^Cap table(?: after [^:]*)?: \S/m.test(summary)) continue;
      const html = captable.render(state(ws as unknown as Workspace), ctx);
      if (!html.includes('Ownership before and after')) continue;
      const cells = afterCells(html);
      for (const [name, figure] of textFigures(summary)) {
        const shown = cells.get(name);
        if (shown === undefined) continue; // A name that is also a kind suffix; rare in the fixture.
        compared += 1;
        expect(shown, `${name} in workspace ${i}`).toBe(figure);
      }
    }
    expect(compared).toBeGreaterThan(400);
  }, 30_000);
});
