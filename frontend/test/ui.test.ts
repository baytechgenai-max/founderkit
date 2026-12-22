/**
 * View-layer tests.
 *
 * Views and profiles are pure string builders, so they run in plain Node without a
 * DOM. These tests pin the contracts main.ts relies on (data attributes, ids, event
 * hooks), the escaping rule, empty states, briefs and UI-config precedence.
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import {
  LEGACY_UI_STORAGE_KEY,
  LEGACY_UI_STORAGE_KEY_V1,
  persistUiConfig,
  resolveUiConfig,
  resolveUiConfigState,
  UI_SCHEMA_VERSION,
  UI_STORAGE_KEY,
} from '../src/ui/config';
import { classicProfile, briefingProfile } from '../src/ui/profiles';
import { profileRegistry, viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';
import '../src/ui/views';
import metrics from '../src/ui/views/metrics';
import overview from '../src/ui/views/overview';
import pipeline from '../src/ui/views/pipeline';
import runway from '../src/ui/views/runway';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

const workspace = sample as unknown as Workspace;

const state = (ws: Workspace = workspace, view: State['view'] = 'overview'): State => ({
  view,
  today: '2026-12-05',
  month: '2026-12',
  workspace: ws,
  draft: false,
});

const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: true };

const EMPTY: Workspace = {
  isSample: false,
  company: { name: 'My company', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
};

const VIEWS = [overview, runway, captable, metrics, pipeline];

describe('UI config', () => {
  it('prefers URL over stored values over defaults', () => {
    const store = memoryStorage({ [UI_STORAGE_KEY]: JSON.stringify({ profile: 'briefing', density: 'compact' }) });
    expect(resolveUiConfig('', store)).toEqual({ profile: 'briefing', density: 'compact' });
    expect(resolveUiConfig('?ui=classic&density=comfortable', store)).toEqual({
      profile: 'classic',
      density: 'comfortable',
    });
  });

  it('falls back to defaults when storage is empty or unavailable', () => {
    expect(resolveUiConfig('', memoryStorage())).toEqual({ profile: 'classic', density: 'comfortable' });
    expect(resolveUiConfig('', null)).toEqual({ profile: 'classic', density: 'comfortable' });
    expect(resolveUiConfig('?ui=%20%20', memoryStorage())).toEqual({ profile: 'classic', density: 'comfortable' });
  });

  it('survives hostile stored values instead of throwing', () => {
    for (const bad of ['null', '5', '[]', '{"profile":5}', '{"profile":null,"density":"huge"}', 'not json']) {
      expect(() => resolveUiConfig('', memoryStorage({ [UI_STORAGE_KEY]: bad }))).not.toThrow();
      expect(resolveUiConfig('', memoryStorage({ [UI_STORAGE_KEY]: bad }))).toEqual({
        profile: 'classic',
        density: 'comfortable',
      });
    }
  });

  it('persists only the known fields', () => {
    const store = memoryStorage();
    persistUiConfig({ profile: 'briefing', density: 'compact' }, store);
    expect(JSON.parse(store.getItem(UI_STORAGE_KEY)!)).toEqual({ profile: 'briefing', density: 'compact' });
  });

  it('does not throw when storage writes are blocked', () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(() => persistUiConfig({ profile: 'classic', density: 'compact' }, blocked)).not.toThrow();
  });
});

describe('versioned UI key', () => {
  it('puts the schema version in the current key and names the pre-versioning key', () => {
    expect(UI_SCHEMA_VERSION).toBe(2);
    expect(UI_STORAGE_KEY).toBe('founderkit.ui.v2');
    expect(LEGACY_UI_STORAGE_KEY).toBe('founderkit.ui');
    expect(LEGACY_UI_STORAGE_KEY_V1).toBe('founderkit.ui.v1');
  });

  it('reads the current key with no notice', () => {
    const store = memoryStorage({ [UI_STORAGE_KEY]: JSON.stringify({ profile: 'one-pager', density: 'compact' }) });
    const r = resolveUiConfigState('', store);
    expect(r).toEqual({ config: { profile: 'one-pager', density: 'compact' }, source: 'current' });
    expect(r.notice).toBeUndefined();
  });

  it('migrates the unversioned key from older builds: uses it, writes the current key, removes the old one', () => {
    const store = memoryStorage({ [LEGACY_UI_STORAGE_KEY]: JSON.stringify({ profile: 'briefing', density: 'compact' }) });
    const r = resolveUiConfigState('', store);
    expect(r.config).toEqual({ profile: 'briefing', density: 'compact' });
    expect(r.source).toBe('migrated');
    expect(r.notice).toMatch(/older key \(founderkit\.ui\)/);
    expect(r.notice).toContain(UI_STORAGE_KEY);
    expect(JSON.parse(store.getItem(UI_STORAGE_KEY)!)).toEqual({ profile: 'briefing', density: 'compact' });
    expect(store.getItem(LEGACY_UI_STORAGE_KEY)).toBeNull();
    // The next load reads the current key and says nothing.
    expect(resolveUiConfigState('', store)).toEqual({ config: { profile: 'briefing', density: 'compact' }, source: 'current' });
  });

  it('migrates an explicit older version key the same way', () => {
    const store = memoryStorage({ [LEGACY_UI_STORAGE_KEY_V1]: JSON.stringify({ profile: 'one-pager' }) });
    const r = resolveUiConfigState('', store);
    expect(r.config.profile).toBe('one-pager');
    expect(r.source).toBe('migrated');
    expect(store.getItem(LEGACY_UI_STORAGE_KEY_V1)).toBeNull();
    expect(JSON.parse(store.getItem(UI_STORAGE_KEY)!).profile).toBe('one-pager');
  });

  it('still returns a legacy value when the store cannot be written, and retries the migration next load', () => {
    const data = new Map([[LEGACY_UI_STORAGE_KEY, JSON.stringify({ profile: 'briefing' })]]);
    const store = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: (k: string) => data.delete(k),
      key: (i: number) => [...data.keys()][i] ?? null,
      get length() {
        return data.size;
      },
    } as unknown as Storage;
    const r = resolveUiConfigState('', store);
    expect(r.config.profile).toBe('briefing');
    expect(r.source).toBe('migrated');
    expect(data.get(LEGACY_UI_STORAGE_KEY)).toBe(JSON.stringify({ profile: 'briefing' }));
  });

  it('refuses a newer version key with a clear notice and leaves it untouched', () => {
    const newer = JSON.stringify({ profile: 'future-layout', density: 'compact', columns: 3 });
    const store = memoryStorage({ 'founderkit.ui.v3': newer });
    const r = resolveUiConfigState('', store);
    expect(r.config).toEqual({ profile: 'classic', density: 'comfortable' });
    expect(r.source).toBe('unsupported');
    expect(r.notice).toMatch(/newer FounderKit version \(founderkit\.ui\.v3\)/);
    expect(r.notice).toMatch(/not read/);
    expect(store.getItem('founderkit.ui.v3')).toBe(newer);
    expect(store.getItem(UI_STORAGE_KEY)).toBeNull();
  });

  it('refuses an unknown version suffix the same way', () => {
    const store = memoryStorage({ 'founderkit.ui.vnext': JSON.stringify({ profile: 'briefing' }) });
    const r = resolveUiConfigState('', store);
    expect(r.config).toEqual({ profile: 'classic', density: 'comfortable' });
    expect(r.source).toBe('unsupported');
    expect(r.notice).toMatch(/founderkit\.ui\.vnext/);
    expect(store.getItem('founderkit.ui.vnext')).not.toBeNull();
  });

  it('reads the current key even when older or unrelated keys are also present', () => {
    const store = memoryStorage({
      [UI_STORAGE_KEY]: JSON.stringify({ profile: 'briefing' }),
      [LEGACY_UI_STORAGE_KEY]: JSON.stringify({ profile: 'one-pager' }),
      'founderkit.ui.other': 'x',
      unrelated: 'y',
    });
    const r = resolveUiConfigState('', store);
    expect(r.config.profile).toBe('briefing');
    expect(r.source).toBe('current');
    expect(r.notice).toBeUndefined();
  });

  it('still lets the URL override a migrated stored value', () => {
    const store = memoryStorage({ [LEGACY_UI_STORAGE_KEY]: JSON.stringify({ profile: 'briefing', density: 'compact' }) });
    expect(resolveUiConfigState('?ui=classic&density=comfortable', store).config).toEqual({ profile: 'classic', density: 'comfortable' });
    expect(JSON.parse(store.getItem(UI_STORAGE_KEY)!).profile).toBe('briefing');
  });
});

describe('view contracts', () => {
  it('registers all six views in order and the three built-in profiles', () => {
    expect(viewRegistry.list().map((v) => v.id)).toEqual(['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update']);
    expect(profileRegistry.list().map((p) => p.id)).toEqual(['classic', 'briefing', 'one-pager']);
  });

  it('renders every view on sample data with no undefined or NaN', () => {
    for (const view of VIEWS) {
      const html = view.render(state(workspace, view.id), ctx);
      expect(html.length).toBeGreaterThan(100);
      expect(html, view.id).not.toMatch(/undefined|NaN|\[object Object\]/);
    }
  });

  it('keeps the event contracts main.ts wires to', () => {
    expect(runway.render(state(workspace, 'runway'), ctx)).toContain("data-s='runway'");
    expect(runway.render(state(workspace, 'runway'), ctx)).toContain("data-k='cash'");
    const cap = captable.render(state(workspace, 'captable'), ctx);
    expect(cap).toContain("id='csv-text'");
    expect(cap).toContain("id='csv-file'");
    expect(cap).toContain("id='csv-mode'");
    expect(cap).toContain("data-act='import-csv'");
    expect(cap).toContain("data-l='holders'");
    expect(cap).toContain("data-s='exit'");
    expect(pipeline.render(state(workspace, 'pipeline'), ctx)).toContain("id='nv-name'");
    expect(pipeline.render(state(workspace, 'pipeline'), ctx)).toContain("data-act='add'");
    expect(pipeline.render(state(workspace, 'pipeline'), ctx)).toContain("data-inv=");
    for (const view of ['runway', 'captable', 'metrics', 'pipeline'] as const) {
      expect(overview.render(state(workspace), ctx)).toContain(`data-view='${view}'`);
    }
  });

  it('escapes user text everywhere it is interpolated', () => {
    const ws = structuredClone(workspace);
    ws.company.name = '<img src=x onerror=alert(1)>';
    ws.capTable.holders = [{ name: '<script>alert(1)</script>', kind: 'founder', shares: 100 }];
    ws.pipeline.investors = [{ id: 'i1', name: '<b>Mallory</b>', stage: 'target' }];
    const html = [
      overview.render(state(ws), ctx),
      captable.render(state(ws, 'captable'), ctx),
      pipeline.render(state(ws, 'pipeline'), ctx),
      classicProfile.shell({ state: state(ws), ctx, views: viewRegistry.list(), profiles: profileRegistry.list(), status: '' }),
    ].join('\n');
    expect(html).toContain('&#60;img src=x onerror=alert(1)&#62;');
    expect(html).toContain('&#60;script&#62;');
    expect(html).toContain('&#60;b&#62;Mallory&#60;/b&#62;');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert');
  });

  it('has honest empty states', () => {
    expect(overview.render(state(EMPTY), ctx)).toContain('Nothing entered yet');
    // With no assistant (the web demo's own-company mode), the empty overview still says where to type the numbers.
    expect(overview.render(state(EMPTY), ctx)).toMatch(/<button data-view='runway'>Runway<\/button>[\s\S]*<button data-view='metrics'>Metrics<\/button>[\s\S]*<button data-view='captable'>Cap table<\/button>/);
    expect(runway.render(state(EMPTY, 'runway'), ctx)).toContain('Not set up');
    expect(captable.render(state(EMPTY, 'captable'), ctx)).toContain('No shareholders yet');
    expect(pipeline.render(state(EMPTY, 'pipeline'), ctx)).not.toMatch(/undefined|NaN/);
  });

  it('briefs are complete and numeric-safe for briefing layouts', () => {
    for (const view of VIEWS) {
      if (!view.brief) continue;
      const brief = view.brief(state(workspace, view.id), ctx);
      expect(brief, view.id).not.toBeNull();
      expect(brief!.headline.length).toBeGreaterThan(0);
      expect(brief!.stats.length).toBeLessThanOrEqual(4);
      for (const stat of brief!.stats) {
        expect(stat.label.length).toBeGreaterThan(0);
        expect(`${stat.value} ${stat.sub ?? ''}`).not.toMatch(/undefined|NaN/);
      }
    }
    expect(runway.brief?.(state(EMPTY, 'runway'), ctx)?.stats).toEqual([]);
    expect(metrics.brief?.(state(EMPTY, 'metrics'), ctx)?.stats).toEqual([]);
  });
});

describe('profiles', () => {
  const shell = (profile: typeof classicProfile, s = state(workspace, 'runway')) =>
    profile.shell({ state: s, ctx, views: viewRegistry.list(), profiles: profileRegistry.list(), status: 'Saved' });

  it('classic renders tabs, the layout switch and the status line', () => {
    const html = shell(classicProfile);
    expect(html).toContain('data-nav');
    expect(html).toContain("data-view='runway'");
    expect(html).toContain("data-act='ui-profile'");
    expect(html).toContain("data-act='ui-density'");
    expect(html).toContain('data-status');
    expect(html).toContain('Saved');
    expect(html).not.toContain("data-keep='full-view'");
  });

  it('briefing renders chips, the brief and a collapsed full view', () => {
    const html = shell(briefingProfile);
    expect(html).toContain("class='chips'");
    expect(html).toContain("class='brief-head'");
    expect(html).toContain("data-keep='full-view'");
    expect(html).not.toContain("data-keep='full-view' open");
    expect(html).toContain('Full runway view');
  });

  it('briefing renders views without a brief inline', () => {
    const html = shell(briefingProfile, state(workspace, 'overview'));
    expect(html).not.toContain("data-keep='full-view'");
    expect(html).toContain("data-view='runway'");
  });

  it('falls back to a message when no views are registered', () => {
    const empty = {
      ...briefingProfile,
    };
    const html = empty.shell({ state: state(), ctx, views: [], profiles: profileRegistry.list(), status: '' });
    expect(html).toContain('No view registered');
  });
});

describe('SAFE majority warning (key_decisions/2026-12-11-safe-edge-cases.md, question A)', () => {
  it('the cap table view shows the warning as an insight line and still renders the table', () => {
    const ws: Workspace = structuredClone(EMPTY);
    ws.capTable.holders = [{ name: 'Ada', kind: 'founder', shares: 10_000_000 }];
    ws.capTable.safes = [{ investor: 'Typo Ventures', amount: 6_000_000, kind: 'post-money', cap: 10_000_000 }];
    const html = captable.render(state(ws, 'captable'), ctx);
    expect(html).toMatch(/<ul class='insights'>.*Warning: SAFEs convert into 60% of the company, more than half\./s);
    expect(html).toContain('Typo Ventures');
    ws.capTable.safes[0]!.amount = 600_000;
    expect(captable.render(state(ws, 'captable'), ctx)).not.toContain('more than half');
  });
});

describe('cap table help text follows the engine (key_decisions/2026-12-11-cap-table-formulas.md)', () => {
  it('describes the pre-money SAFE price with the round pool top-up, and each cap by its SAFE type', () => {
    const html = captable.render(state(workspace, 'captable'), ctx);
    expect(html).toContain('a pre-money cap divides by the total before any SAFE converts, plus any option pool top-up for the round');
    expect(html).toContain('post-money for a post-money SAFE, pre-money for a pre-money SAFE');
    expect(html).not.toContain('A cap is the pre-money valuation the SAFE converts at');
  });

  it('rounds in display only, and says so under the SAFE table (owner decision, 2026-12-11)', () => {
    const html = captable.render(state(workspace, 'captable'), ctx);
    expect(html).toContain('Shares are shown as whole shares and prices to 4 decimals; the math is not rounded, and closing documents round each conversion down.');
  });
});

describe('metrics nobody entered (key_decisions/2026-12-12-optimize-calls.md, call 1)', () => {
  const tileOf = (html: string, label: string): string => html.match(new RegExp(`<span>${label}</span>[\\s\\S]*?</small>`))![0];

  it('shows "No data" and no grade, not "0% (great)", and leaves the blank inputs blank', () => {
    const ws: Workspace = structuredClone(EMPTY);
    ws.metrics = { mrr: 30_000 };
    const html = metrics.render(state(ws, 'metrics'), ctx);
    const churn = tileOf(html, 'Monthly revenue churn');
    expect(churn).toContain("<b class='g-na'>No data</b>");
    expect(churn).toContain('Needs new MRR and churned MRR.');
    expect(html).not.toMatch(/g-great|g-poor/);
    expect(html).toMatch(/data-k='churnedMrr' data-clear='1' value='' placeholder='Not entered'>/);
    expect(html).toMatch(/data-k='newCustomers' data-clear='1' value='' placeholder='Not entered'>/);
    // Expansion and contraction count as 0 when blank, and show 0.
    expect(html).toMatch(/data-k='expansionMrr' value='0'>/);
    expect(html).toContain('11 metrics have no data yet');
    // A list of inputs reads as a list (2026-12-15 browser run): "sales and marketing spend" is one input.
    expect(tileOf(html, 'LTV : CAC')).toContain('Needs customers, new MRR, churned MRR, new customers and sales and marketing spend.');
    expect(tileOf(html, 'Burn multiple')).toContain('Needs new MRR, churned MRR and net burn.');
    expect(metrics.brief?.(state(ws, 'metrics'), ctx)?.headline).toBe('Metrics not set up');
    const home = overview.render(state(ws, 'overview'), ctx);
    expect(home).not.toMatch(/Monthly revenue churn: <b class='g-great'>/);
    expect(home).toContain('Enter MRR, new and churned MRR (0 if none) and customer counts on the Metrics view');
  });

  it('an entered 0 is a value: it shows 0 and is graded', () => {
    const ws: Workspace = structuredClone(EMPTY);
    ws.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0 };
    const html = metrics.render(state(ws, 'metrics'), ctx);
    expect(tileOf(html, 'Monthly revenue churn')).toContain("<b class='g-great'>0%</b>");
    expect(html).toMatch(/data-k='churnedMrr' data-clear='1' value='0'>/);
  });

  // Round 3: emptying an optional input clears it back to "Not entered" (main.ts, `clearField`).
  it('marks every blank-able input as clearable, entered or not, and no other field', () => {
    const ws: Workspace = structuredClone(EMPTY);
    ws.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0, netBurn: -500 };
    const html = metrics.render(state(ws, 'metrics'), ctx);
    const clearable = [...html.matchAll(/data-k='(\w+)' data-clear='1'/g)].map((m) => m[1]);
    expect(clearable).toEqual(['newMrr', 'churnedMrr', 'customers', 'newCustomers', 'salesMarketingSpend', 'netBurn']);
    expect(html).toMatch(/data-k='newMrr' data-clear='1' value='3000'>/);
    expect(html).toMatch(/data-k='netBurn' data-clear='1' value='-500'>/);
    // MRR, expansion, contraction and gross margin show a number for blank, so emptying them is refused.
    for (const key of ['mrr', 'expansionMrr', 'contractionMrr', 'grossMarginPct']) expect(html).toMatch(new RegExp(`data-k='${key}' value=`));
  });

  it('after a clear, the tile goes back to "No data" and the field to "Not entered"', () => {
    const ws: Workspace = structuredClone(EMPTY);
    ws.metrics = { mrr: 30_000, newMrr: 3_000, churnedMrr: 0 };
    expect(tileOf(metrics.render(state(ws, 'metrics'), ctx), 'Monthly revenue churn')).toContain("<b class='g-great'>0%</b>");
    delete ws.metrics.churnedMrr; // what clearField does to the view's copy
    const html = metrics.render(state(ws, 'metrics'), ctx);
    expect(tileOf(html, 'Monthly revenue churn')).toContain("<b class='g-na'>No data</b>");
    expect(html).toMatch(/data-k='churnedMrr' data-clear='1' value='' placeholder='Not entered'>/);
  });
});
