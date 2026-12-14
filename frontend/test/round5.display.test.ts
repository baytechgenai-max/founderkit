/**
 * Optimize round 5 in the view: share counts round to whole shares on commit (call 9), and a
 * pipeline target below one currency unit is not "$0" (call 10).
 */
import { describe, expect, it } from 'vitest';
import { clampTo } from '../src/ui/bounds';
import type { State, UiContext, Workspace } from '../src/ui/types';
import overview from '../src/ui/views/overview';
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
const ctx = (): UiContext => ({ config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false });

describe('round 5 view edges', () => {
  it('rounds option and pool share counts to whole shares, and says so', () => {
    expect(clampTo('capTable', 'optionsGranted', 1.5)).toMatchObject({ value: 2, clamped: false, rounded: true });
    expect(clampTo('capTable', 'optionPoolAvailable', 0.2)).toMatchObject({ value: 0, rounded: true });
    expect(clampTo('capTable', 'optionsGranted', 1e14)).toMatchObject({ value: 1e13, clamped: true, rounded: false });
    expect(clampTo('runway', 'cash', 1.5)).toMatchObject({ value: 1.5, rounded: false });
  });

  it('shows a target below one unit as cents or "<$0.01", in the tiles, brief and insights', () => {
    const ws = base();
    ws.pipeline = { target: 0.4, investors: [{ id: 'a', name: 'A', stage: 'meeting', checkSize: 100 }] };
    const html = pipeline.render(state(ws, 'pipeline'), ctx());
    expect(html).toContain('of $0.40');
    expect(html).toContain('of the $0.40 target');
    expect(html).not.toMatch(/of (the )?\$0(?![.\d])/);
    expect(pipeline.brief!(state(ws, 'pipeline'), ctx())!.sub).toBe('of $0.40 target');
    ws.pipeline = { target: 0.004, investors: [{ id: 'a', name: 'A', stage: 'committed', checkSize: 0.003 }] };
    const tiny = pipeline.render(state(ws, 'pipeline'), ctx()) + overview.render(state(ws, 'overview'), ctx());
    expect(tiny).toContain('&#60;$0.01 committed of the &#60;$0.01 target');
    expect(tiny).not.toMatch(/\$0(?![.\d])/);
  });
});
