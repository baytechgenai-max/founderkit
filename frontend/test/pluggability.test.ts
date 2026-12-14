/**
 * Pluggability and accessibility contracts of the UI layer.
 *
 * - A new view is one module plus one `viewRegistry.register()` call: no edit to
 *   `types.ts`, `main.ts` or any profile. A new layout is one `profileRegistry.register()`.
 * - One failing view or brief is contained to that view.
 * - Shared helpers emit the semantics the a11y review asked for (tabs, row names,
 *   table captions, keyboard-reachable scroll regions, bounded number fields).
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import { clampTo } from '../src/ui/bounds';
import { adoptedStatus, banner, field, footer, tile, uiTools } from '../src/ui/components';
import { briefingProfile, classicProfile, onePagerProfile } from '../src/ui/profiles';
import { profileRegistry, viewRegistry } from '../src/ui/registry';
import type { ShellInput, State, UiContext, UiProfile, ViewDefinition, Workspace } from '../src/ui/types';
import '../src/ui/views';
import captable from '../src/ui/views/captable';
import runway from '../src/ui/views/runway';

const workspace = sample as unknown as Workspace;
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (view: State['view'] = 'overview', ws: Workspace = workspace): State => ({
  view,
  today: '2026-12-11',
  month: '2026-12',
  workspace: ws,
  draft: false,
});
const input = (s: State, extra: Partial<ShellInput> = {}): ShellInput => ({
  state: s,
  ctx,
  views: viewRegistry.list(),
  profiles: profileRegistry.list(),
  status: '',
  ...extra,
});

const EMPTY: Workspace = {
  isSample: false,
  company: { name: 'My company', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
};

describe('one registration per extension', () => {
  // A third-party view: its id is not in the built-in union, and nothing else is edited.
  const kpis: ViewDefinition = {
    id: 'kpis',
    label: 'KPIs',
    render: (s) => `<h2>KPIs</h2><p data-test='kpis'>${s.workspace.company.name.length} letters</p>`,
    brief: () => ({ headline: 'All good', stats: [{ label: 'Score', value: '9', tone: 'g-great' }] }),
  };
  viewRegistry.register(kpis);

  it('a new view appears as a tab and renders in every layout', () => {
    const classic = classicProfile.shell(input(state('kpis')));
    expect(classic).toContain("id='tab-kpis'");
    expect(classic).toContain("data-test='kpis'");
    expect(classic).toContain("aria-labelledby='tab-kpis'");
    const briefing = briefingProfile.shell(input(state('kpis')));
    expect(briefing).toContain('All good');
    expect(briefing).toContain("data-test='kpis'");
    const onePager = onePagerProfile.shell(input(state()));
    expect(onePager).toContain("id='op-kpis'");
  });

  it('a new layout appears in the layout menu of every built-in layout', () => {
    const minimal: UiProfile = {
      id: 'minimal',
      label: 'Minimal',
      description: 'Just the view.',
      shell: ({ state: s, views }) => views.find((v) => v.id === s.view)?.render(s, ctx) ?? '',
    };
    profileRegistry.register(minimal);
    for (const p of [classicProfile, briefingProfile, onePagerProfile]) {
      expect(p.shell(input(state('runway'))), p.id).toContain("<option value='minimal'");
    }
  });
});

describe('failure isolation', () => {
  const broken: ViewDefinition = {
    id: 'broken',
    label: 'Broken',
    render: () => {
      throw new Error('boom');
    },
    brief: () => {
      throw new Error('brief boom');
    },
  };

  it('a throwing view keeps the header, tabs and footer and says what failed', () => {
    const views = [...viewRegistry.list(), broken];
    const html = classicProfile.shell(input(state('broken'), { views }));
    expect(html).toContain('<header>');
    expect(html).toContain("role='tablist'");
    expect(html).toContain('<footer>');
    expect(html).toContain("role='alert'");
    expect(html).toContain('The Broken view could not be drawn: boom');
  });

  it('a throwing brief is treated as no brief', () => {
    const views = [...viewRegistry.list(), broken];
    expect(() => onePagerProfile.shell(input(state(), { views }))).not.toThrow();
    expect(onePagerProfile.shell(input(state(), { views }))).not.toContain("id='op-broken'");
    expect(briefingProfile.shell(input(state('broken'), { views }))).toContain('could not be drawn');
  });

  it('tile tones are whitelisted, so a computed tone cannot inject markup', () => {
    expect(tile('a', 'b', '', "x' onmouseover='alert(1)")).toContain("<b class=''>");
    expect(tile('a', 'b', '', 'g-poor')).toContain("<b class='g-poor'>");
  });
});

describe('layouts', () => {
  it('the layout menu lists every profile and marks the active one; density stands alone', () => {
    const html = uiTools({ profile: 'briefing', density: 'compact' }, profileRegistry.list());
    expect(html).toContain("<select data-act='ui-profile'");
    expect(html).toContain("value='briefing' title='A short brief first; the full view unfolds underneath.' selected");
    expect(html).toContain("aria-pressed='true'");
    // Unknown profile: the first one shows as selected rather than nothing.
    expect(uiTools({ profile: 'gone', density: 'comfortable' }, profileRegistry.list())).toMatch(/value='classic'[^>]* selected/);
    // One profile: no menu, but density is still offered.
    const single = uiTools({ profile: 'classic', density: 'comfortable' }, [classicProfile]);
    expect(single).not.toContain('ui-profile');
    expect(single).toContain("data-act='ui-density'");
  });

  it('one-pager shows one section per briefed view, links to the full view, and has no tabs', () => {
    const html = onePagerProfile.shell(input(state()));
    for (const id of ['runway', 'captable', 'metrics', 'pipeline']) {
      expect(html).toContain(`id='op-${id}'`);
      expect(html).toContain(`data-view='${id}' data-ui='classic'`);
    }
    expect(html).not.toContain("id='op-overview'");
    expect(html).not.toContain("role='tablist'");
    expect(html).toContain('One-pager as of 2026-12-11');
    expect(html).not.toMatch(/undefined|NaN/);
  });

  it('briefing opens the full view when the section is not set up yet', () => {
    expect(briefingProfile.shell(input(state('runway', EMPTY)))).toContain("data-keep='full-view' open");
    expect(briefingProfile.shell(input(state('runway')))).not.toContain("data-keep='full-view' open");
  });
});

describe('accessibility contracts', () => {
  it('tabs use tab semantics and label the panel', () => {
    const html = classicProfile.shell(input(state('captable')));
    expect(html).toContain("role='tablist'");
    expect(html.match(/aria-selected='true'/g)).toHaveLength(1);
    expect(html).toContain("id='tab-captable' data-view='captable' tabindex='0' aria-selected='true'");
    expect(html).toContain("<main id='view-main'><div role='tabpanel' id='view-panel' aria-labelledby='tab-captable'>");
    expect(html).not.toContain('aria-current');
  });

  it('row editors name the row, and delete buttons name what they remove', () => {
    const cap = captable.render(state('captable'), ctx);
    expect(cap).toContain("aria-label='Shares, shareholder 2'");
    expect(cap).toContain("aria-label='Remove shareholder Maya (CEO)'");
    expect(cap).toMatch(/aria-label='Remove SAFE from [^']+'/);
    const rw = runway.render(state('runway'), ctx);
    expect(rw).toContain("aria-label='Remove hire 1 (Senior engineer)'");
    expect(rw).toContain("aria-label='Month, hire 2'");
  });

  it('tables are named and scroll regions are keyboard reachable', () => {
    const cap = captable.render(state('captable'), ctx);
    expect(cap).toContain("<caption class='sr-only'>Ownership before and after</caption>");
    expect(cap).toContain("<th scope='row'>Maya (CEO)");
    expect(cap).not.toContain('<th></th>');
    const regions = cap.match(/class='scroll'[^>]*/g) ?? [];
    expect(regions.length).toBeGreaterThan(0);
    for (const r of regions) expect(r).toContain("tabindex='0' role='region' aria-label=");
  });

  it('number fields carry the server bounds, and commits clamp to them', () => {
    expect(field('runway', 'grossMarginPct', 'Gross margin', 82)).toContain("min='0' max='100'");
    expect(field('runway', 'cash', 'Cash', 5)).not.toContain('min=');
    expect(clampTo('runway', 'grossMarginPct', 150)).toMatchObject({ value: 100, clamped: true });
    expect(clampTo('round', 'targetPoolPct', 12)).toMatchObject({ value: 12, clamped: false });
    expect(clampTo('metrics', 'mrr', -5)).toMatchObject({ value: 0, clamped: true });
  });
});

describe('sample and undo chrome', () => {
  const sampleState = state('overview', { ...workspace, isSample: true });

  it('the sample banner says the first edit adopts it; an adopted workspace has no sample banner', () => {
    // key_decisions/2026-12-11-sample-semantics.md, option C: the server flips isSample on the first view save.
    expect(banner(sampleState, { demo: false })).toContain('Sample company: explore freely');
    expect(banner(sampleState, { demo: false })).toContain('Your first edit here makes it your workspace and keeps these numbers');
    expect(banner(sampleState, { demo: false })).toContain("data-act='fresh'");
    // The demo saves nothing, so it promises no adoption.
    expect(banner(sampleState, { demo: true })).not.toContain("data-act='fresh'");
    expect(banner(sampleState, { demo: true })).not.toContain('your workspace');
    // The retired interim copy is gone.
    expect(banner(sampleState, { demo: false })).not.toContain('You are editing the sample company');
    const adopted = state('overview', { ...workspace, isSample: false, company: { ...workspace.company, name: 'My company' } });
    expect(banner(adopted, { demo: false })).toBe('');
  });

  it('the status after an adopting save says the workspace is the founder\'s now', () => {
    expect(adoptedStatus()).toBe(
      'Saved. This is now your workspace: the numbers were kept, including sample rows you have not changed; delete what does not apply.',
    );
    expect(adoptedStatus('Saved investor')).toMatch(/^Saved investor\. This is now your workspace/);
  });

  it('a what-if banner is shown even on sample data', () => {
    expect(banner({ ...sampleState, draft: true }, { demo: false })).toContain('What-if scenario');
  });

  it('the footer offers Undo only when there is something to undo', () => {
    expect(footer('Removed shareholder Maya', { demo: false, undoLabel: 'Removed shareholder Maya' })).toContain("data-act='undo'");
    expect(footer('Saved', { demo: false })).not.toContain("data-act='undo'");
  });
});
