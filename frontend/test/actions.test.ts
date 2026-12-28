/**
 * The action registry: a third-party view contributes behaviour (an action and a
 * toolbar button) by registration, with no edit to `main.ts`.
 *
 * `main.ts` builds an `ActionApi` over its real state and calls `runAction()`; here a
 * recording fake stands in for it, so the contract runs in plain Node.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import sample from '../../data/sample-workspace.json';
import {
  actionRegistry,
  registerAction,
  registerToolbarItem,
  RESERVED_ACTIONS,
  runAction,
  toolbarFor,
  type ActionApi,
} from '../src/ui/actions';
import { banner, viewToolbar } from '../src/ui/components';
import { briefingProfile, classicProfile, onePagerProfile } from '../src/ui/profiles';
import { profileRegistry, viewRegistry } from '../src/ui/registry';
import type { State, UiContext, ViewDefinition, Workspace } from '../src/ui/types';
import '../src/ui/views';
import { draftSectionFor } from '../src/ui/whatif';

const workspace = sample as unknown as Workspace;
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (view: State['view'], extra: Partial<State> = {}): State => ({
  view,
  today: '2026-12-11',
  month: '2026-12',
  workspace: structuredClone(workspace),
  draft: false,
  ...extra,
});
const shell = (s: State, c: UiContext = ctx) => ({ state: s, ctx: c, views: viewRegistry.list(), profiles: profileRegistry.list(), status: '' });

/** A recording stand-in for the ActionApi main.ts builds. */
function fakeApi(s: State, c: UiContext = ctx) {
  const calls: Array<[string, ...unknown[]]> = [];
  const api: ActionApi = {
    state: s,
    ctx: c,
    el: { dataset: {} } as unknown as HTMLElement,
    trigger: 'click',
    save: (...a) => void calls.push(['save', ...a]),
    callTool: async (...a) => (calls.push(['callTool', ...a]), true),
    reload: async (...a) => (calls.push(['reload', ...a]), true),
    render: () => void calls.push(['render']),
    navigate: (...a) => void calls.push(['navigate', ...a]),
    setStatus: (...a) => void calls.push(['setStatus', ...a]),
    focusAfterRender: (...a) => void calls.push(['focusAfterRender', ...a]),
    fieldError: (...a) => void calls.push(['fieldError', ...a]),
    ask: (...a) => void calls.push(['ask', ...a]),
  };
  return { api, calls };
}

afterEach(() => vi.restoreAllMocks());

describe('a third-party interactive view, by registration only', () => {
  // The view: its own markup carries a data-act hook; nothing in main.ts knows it.
  const goals: ViewDefinition = {
    id: 'goals',
    label: 'Goals',
    render: (s) => `<h2>Goals</h2><p>MRR goal: ${(s.workspace.metrics as { mrr?: number }).mrr ?? 0}</p>
      <button data-act='goals:double'>Double the MRR goal</button>`,
  };
  viewRegistry.register(goals);
  // Its action: changes the workspace and saves through the same path as any field.
  const run = vi.fn((a: ActionApi) => {
    const m = a.state.workspace.metrics as { mrr?: number };
    m.mrr = (m.mrr ?? 0) * 2;
    a.save('metrics', { mrr: m.mrr }, 'Doubled the goal.');
    a.focusAfterRender("[data-act='goals:double']");
  });
  registerAction({ id: 'goals:double', run, mutates: true });
  // Its toolbar button: shown on the Goals view only.
  registerAction({ id: 'goals:share', run: (a) => a.ask('Review my goals.') });
  registerToolbarItem({ id: 'goals-share', label: 'Ask about goals', action: 'goals:share', title: 'Send the goals to the chat', views: ['goals'] });

  it('the toolbar button appears on its view in classic and briefing, and nowhere else', () => {
    for (const profile of [classicProfile, briefingProfile]) {
      const html = profile.shell(shell(state('goals')));
      expect(html, profile.id).toContain("<div class='view-tools' role='group' aria-label='Actions for this view'>");
      expect(html, profile.id).toContain("data-act='goals:share' data-tool='goals-share' title='Send the goals to the chat'>Ask about goals</button>");
      expect(profile.shell(shell(state('runway'))), profile.id).not.toContain('goals:share');
    }
    // The one-pager is a read-only summary: no toolbars.
    expect(onePagerProfile.shell(shell(state('goals')))).not.toContain('view-tools');
  });

  it('clicking its button runs the registered action with the live state', () => {
    const s = state('goals');
    const before = (s.workspace.metrics as { mrr?: number }).mrr ?? 0;
    const { api, calls } = fakeApi(s);
    expect(runAction('goals:double', api)).toBe(true);
    expect(run).toHaveBeenCalledWith(api);
    expect((s.workspace.metrics as { mrr?: number }).mrr).toBe(before * 2);
    expect(calls).toContainEqual(['save', 'metrics', { mrr: before * 2 }, 'Doubled the goal.']);
    expect(calls).toContainEqual(['focusAfterRender', "[data-act='goals:double']"]);
  });

  it('the toolbar action reaches the chat through the API', () => {
    const { api, calls } = fakeApi(state('goals'));
    expect(runAction('goals:share', api)).toBe(true);
    expect(calls).toContainEqual(['ask', 'Review my goals.']);
  });

  it('a mutating action is refused, not run, while a what-if scenario is on screen', () => {
    run.mockClear();
    const { api, calls } = fakeApi(state('goals', { draft: true }));
    expect(runAction('goals:double', api)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(calls[0]?.[0]).toBe('setStatus');
    expect(String(calls[0]?.[1])).toMatch(/What-if scenario/);
  });
});

describe('registry rules', () => {
  it('an unknown id is not handled, so main.ts ignores the event', () => {
    const { api, calls } = fakeApi(state('runway'));
    expect(runAction('nobody:home', api)).toBe(false);
    expect(calls).toEqual([]);
  });

  it('shell action ids are reserved: registering one warns and never runs', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hijack = vi.fn();
    expect(registerAction({ id: 'fresh', run: hijack })).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    expect(actionRegistry.has('fresh')).toBe(false);
    const { api } = fakeApi(state('runway'));
    expect(runAction('fresh', api)).toBe(false);
    expect(hijack).not.toHaveBeenCalled();
    expect(RESERVED_ACTIONS.has('undo')).toBe(true);
  });

  it('a throwing or rejecting action becomes an error status instead of breaking the view', async () => {
    registerAction({ id: 'test:throws', run: () => { throw new Error('boom'); } });
    registerAction({ id: 'test:rejects', run: async () => { throw new Error('later'); } });
    const a = fakeApi(state('runway'));
    expect(runAction('test:throws', a.api)).toBe(true);
    expect(a.calls).toContainEqual(['setStatus', 'That action failed: boom', 'error']);
    const b = fakeApi(state('runway'));
    expect(runAction('test:rejects', b.api)).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(b.calls).toContainEqual(['setStatus', 'That action failed: later', 'error']);
  });

  it('toolbar items filter by view and `when`; a throwing `when` hides the button', () => {
    const items = [
      { id: 'a', label: 'Everywhere', action: 'x:a' },
      { id: 'b', label: 'Runway only', action: 'x:b', views: ['runway'] },
      { id: 'c', label: 'Only with SAFEs', action: 'x:c', when: (s: State) => (s.workspace.capTable.safes ?? []).length > 0 },
      { id: 'd', label: 'Broken', action: 'x:d', when: () => { throw new Error('nope'); } },
    ];
    expect(toolbarFor(state('runway'), ctx, items).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(toolbarFor(state('metrics'), ctx, items).map((i) => i.id)).toEqual(['a', 'c']);
    expect(viewToolbar(state('metrics'), ctx, [])).toBe('');
    // Labels are escaped like everything else.
    expect(viewToolbar(state('metrics'), ctx, [{ id: 'e', label: "<b>x</b>", action: "y' onclick='z" }])).not.toContain('<b>x</b>');
  });
});

describe('what-if Keep / Discard (built on the same registry)', () => {
  const draft = (extra: Partial<State> = {}): State => state('runway', { draft: true, draftSection: 'runway', ...extra });

  it('maps the tool result view to the section it changed', () => {
    expect(draftSectionFor('runway')).toBe('runway');
    expect(draftSectionFor('captable')).toBe('capTable');
    expect(draftSectionFor('metrics')).toBe('metrics');
    expect(draftSectionFor('pipeline')).toBeUndefined();
  });

  it('the banner offers Keep and Discard only when the changed section is known', () => {
    const html = banner(draft(), { demo: false });
    expect(html).toContain('What-if scenario on the runway. Nothing here is saved yet.');
    expect(html).toContain("data-act='whatif-keep'>Keep these numbers</button>");
    expect(html).toContain("data-act='whatif-discard'>Discard what-if</button>");
    expect(banner(draft({ draftSection: 'capTable' }), { demo: false })).toContain('on the cap table');
    const unknown = banner(draft({ draftSection: undefined }), { demo: false });
    expect(unknown).toContain('What-if scenario.');
    expect(unknown).not.toContain('whatif-keep');
    expect(banner(state('runway'), { demo: false })).not.toContain('What-if');
  });

  it('Keep saves exactly the changed section with the existing view tool, and asks for the whole saved workspace', async () => {
    // `delta: false`: a what-if draft can be a blank example company (starter_scenarios) or have the sample's
    // numbers dropped (a sample what-if), so a compact reply (one section) merged into the draft would leave
    // every other section blank in the view until it reloaded. The full workspace replaces it.
    const s = draft();
    const { api, calls } = fakeApi(s);
    expect(runAction('whatif-keep', api)).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([
      ['callTool', 'fk_save_section', { section: 'runway', data: s.workspace.runway, view: 'runway', delta: false }, { ok: 'Kept the what-if runway numbers. Saved.' }],
    ]);
  });

  it("Keep sends the saved section's revision from when the what-if was made", async () => {
    const s = draft({ revisions: { runway: 'saved-runway-rev', capTable: 'other' } });
    const { api, calls } = fakeApi(s);
    runAction('whatif-keep', api);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls[0]?.[2]).toEqual({ section: 'runway', data: s.workspace.runway, view: 'runway', expectedRevision: 'saved-runway-rev', delta: false });
  });

  it('Keep in demo mode ends the scenario locally', async () => {
    const s = draft();
    const { api, calls } = fakeApi(s, { ...ctx, demo: true });
    runAction('whatif-keep', api);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.draft).toBe(false);
    expect(s.draftSection).toBeUndefined();
    expect(calls.map((c) => c[0])).toEqual(['render', 'setStatus']);
  });

  it('Discard reloads the saved workspace; both do nothing outside a scenario', async () => {
    const a = fakeApi(draft());
    runAction('whatif-discard', a.api);
    await new Promise((r) => setTimeout(r, 0));
    expect(a.calls).toEqual([['reload', 'Discarded the what-if. Showing your saved numbers.']]);
    const b = fakeApi(state('runway'));
    runAction('whatif-keep', b.api);
    runAction('whatif-discard', b.api);
    await new Promise((r) => setTimeout(r, 0));
    expect(b.calls).toEqual([]);
  });
});

describe('runway revenue and MRR (stranger QA, round 8): different figures, copied only on a click', () => {
  const view = (id: string): ViewDefinition => viewRegistry.list().find((v) => v.id === id)!;
  const ws = (revenue: number, mrr: number): State => {
    const s = state('runway');
    s.workspace.runway.monthlyRevenue = revenue;
    s.workspace.metrics.mrr = mrr;
    return s;
  };

  it('each view says what its figure counts; the copy button shows only when this one is empty and the other is not', () => {
    const runway = view('runway').render(ws(0, 20_000), ctx);
    expect(runway).toContain('Monthly revenue (all sources)');
    expect(runway).toContain('MRR on Metrics counts recurring subscriptions only');
    expect(runway).toContain("data-act='runway:use-mrr'>Use your MRR, $20K</button>");
    expect(view('runway').render(ws(25_000, 20_000), ctx)).not.toContain('runway:use-mrr');
    const metrics = view('metrics').render({ ...ws(20_000, 0), view: 'metrics' }, ctx);
    expect(metrics).toContain('MRR is recurring subscription revenue at the end of the month');
    expect(metrics).toContain("data-act='metrics:use-revenue'>Use Runway's monthly revenue, $20K</button>");
    expect(view('metrics').render({ ...ws(20_000, 18_000), view: 'metrics' }, ctx)).not.toContain('metrics:use-revenue');
  });

  it('the click copies the figure, saves that field only and says so; a filled field is never overwritten', () => {
    const a = fakeApi(ws(0, 20_000));
    expect(runAction('runway:use-mrr', a.api)).toBe(true);
    expect(a.api.state.workspace.runway.monthlyRevenue).toBe(20_000);
    expect(a.calls.find((c) => c[0] === 'save')).toEqual(['save', 'runway', { monthlyRevenue: 20_000 }, expect.stringContaining('Monthly revenue set to your MRR, $20K')]);
    const b = fakeApi({ ...ws(20_000, 0), view: 'metrics' });
    expect(runAction('metrics:use-revenue', b.api)).toBe(true);
    expect(b.api.state.workspace.metrics.mrr).toBe(20_000);
    expect(b.calls.find((c) => c[0] === 'save')).toEqual(['save', 'metrics', { mrr: 20_000 }, expect.stringContaining('Take out anything that is not recurring')]);
    // With no figure to copy the click does nothing (a stale button after the other field was emptied).
    const c = fakeApi(ws(0, 0));
    runAction('runway:use-mrr', c.api);
    expect(c.calls).toEqual([]);
  });
});

describe('a host with no assistant (canAsk false, round 8)', () => {
  const noAsk: UiContext = { ...ctx, canAsk: false };
  const blank = (): State => {
    const s = state('runway');
    s.workspace = { ...s.workspace, isSample: false, runway: { cash: 0, monthlyRevenue: 0, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 }, capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null }, metrics: { mrr: 0 }, pipeline: { target: null, investors: [] } } as Workspace;
    return s;
  };

  it('the empty views say to type the numbers, not to tell an assistant; the footer has no "Ask for advice"', () => {
    for (const id of ['runway', 'overview', 'captable']) {
      const html = viewRegistry.list().find((v) => v.id === id)!.render({ ...blank(), view: id as State['view'] }, noAsk);
      expect(html, id).not.toMatch(/tell the assistant|ask the assistant/i);
    }
    expect(viewRegistry.list().find((v) => v.id === 'runway')!.render(blank(), noAsk)).toContain('No numbers yet. Type them under Assumptions below');
    expect(viewRegistry.list().find((v) => v.id === 'runway')!.render(blank(), ctx)).toContain('No numbers yet. Tell the assistant, for example');
    expect(classicProfile.shell(shell(blank(), noAsk))).not.toContain("data-act='ask'");
    expect(classicProfile.shell(shell(blank(), ctx))).toContain("data-act='ask'");
  });
});
