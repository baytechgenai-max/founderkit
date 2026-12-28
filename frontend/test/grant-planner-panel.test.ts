/**
 * The grant planner panel in the cap table view (round 48): an interactive plan of option grants for planned
 * hires — shares or a percent of fully diluted shares per hire, strike, vesting with cliff, grant date and
 * after-round per hire, the cost to the unissued option pool and the dilution of current holders — computed by
 * `planOptionGrants` in @founderkit/core (the same maths as the `equity_grant_planner` tool; no separate math).
 * Its state is a view-only draft (kept in the module, not in the workspace until "Add … to my option grants"
 * saves them through `fk_save_section`). When the assistant calls `equity_grant_planner`, the result seeds the
 * rows so the plan can be adjusted. Covered: the numbers against core, validation text, markup and accessible
 * names, the row actions, the demo path, what-if refusal, the saved grants matching the plan's after cap table,
 * and seeding from an assistant result.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeCapTable, planOptionGrants, type EquityGrantPlan } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { runAction, type ActionApi } from '../src/ui/actions';
import {
  GP_ADD_ACTION,
  GP_APPLY_ACTION,
  GP_EDIT_ACTION,
  GP_REMOVE_ACTION,
  GRANT_PLANNER_ID,
  GRANT_PLANNER_KEEP,
  addGrantRow,
  evaluateGrantPlan,
  getGrantPlannerState,
  grantsForCapTable,
  newGrantPlannerState,
  renderGrantPlanner,
  resetGrantPlanner,
  seedGrantPlannerFromResult,
  setGrantPlannerState,
  type GrantPlanRow,
  type GrantPlannerState,
} from '../src/ui/grant-planner';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';
import captable from '../src/ui/views/captable';

const SAMPLE = sample as unknown as Workspace;
const TODAY = '2026-12-28';
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const stateOf = (ws: Workspace, extra: Partial<State> = {}): State => ({ view: 'captable', today: TODAY, month: '2026-12', workspace: ws, draft: false, ...extra });

let ws: Workspace;

beforeEach(() => {
  ws = structuredClone(SAMPLE);
  resetGrantPlanner();
});
afterEach(() => resetGrantPlanner());

/** Adds a row to `st` and sets the given fields, as the editor does. */
function row(st: GrantPlannerState, fields: Partial<GrantPlanRow>): GrantPlanRow {
  return Object.assign(addGrantRow(st), fields);
}

function savedOf(w: Workspace) {
  return { ...w.capTable, currency: w.company.currency };
}

/** A recording stand-in for the ActionApi main.ts builds. */
function fakeApi(s: State, el: Partial<HTMLElement> = {}, callOk = true, c: UiContext = ctx) {
  const calls: Array<[string, ...unknown[]]> = [];
  const api: ActionApi = {
    state: s,
    ctx: c,
    el: { dataset: {}, ...el } as unknown as HTMLElement,
    trigger: 'click',
    save: (...a) => void calls.push(['save', ...a]),
    callTool: async (...a) => (calls.push(['callTool', ...a]), callOk),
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

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('grant planner arithmetic: the same planOptionGrants as equity_grant_planner', () => {
  it('plans a percent grant and a shares grant with per-hire strike and vesting, matching core exactly', () => {
    const st = newGrantPlannerState();
    row(st, { name: 'Senior engineer', mode: 'pct', pct: '0.25' });
    row(st, { name: 'Designer', shares: '150000', strike: '1.5', months: '24', cliff: '6' });
    const preview = evaluateGrantPlan(ws, st, TODAY);
    const want = planOptionGrants(
      savedOf(ws),
      {
        grants: [
          { name: 'Senior engineer', pct: 0.25 },
          { name: 'Designer', shares: 150_000, strikePrice: 1.5, totalMonths: 24, cliffMonths: 6 },
        ],
        vesting: { totalMonths: 48, cliffMonths: 12 },
        asOf: TODAY,
      },
      { today: TODAY },
    );
    expect(preview.error).toBeNull();
    expect(preview.plan).toEqual(want);
    expect(preview.counted).toBe(2);
    expect(preview.waiting).toBe(0);
    expect(preview.rows.map((r) => r.status)).toEqual(['ready', 'ready']);
    // Spot values a founder reads: 0.25% of 14,648,083.62 = 36,620 shares; +150,000 = 186,620 planned shares.
    expect(preview.plan!.totalShares).toBe(186_620);
    expect(preview.plan!.grants[0]!.shares).toBe(36_620);
    expect(preview.plan!.totals.newSharesIssued).toBe(266_600);
    expect(preview.plan!.pool.sufficient).toBe(true);
  });

  it('blank as-of measures at today; plan strike, grant date, after-round and no vesting are passed to core', () => {
    const st = newGrantPlannerState();
    st.strike = '2';
    st.grantDate = '2026-06-01';
    st.months = '';
    st.cliff = '';
    row(st, { name: 'Vesting hire', shares: '10000', months: '48', cliff: '12' });
    row(st, { name: 'No vesting', shares: '5000', months: '0' });
    row(st, { name: 'After close', shares: '20000', afterRound: true });
    const preview = evaluateGrantPlan(ws, st, '2027-03-04');
    const want = planOptionGrants(
      savedOf(ws),
      {
        grants: [
          { name: 'Vesting hire', shares: 10_000, totalMonths: 48, cliffMonths: 12 },
          { name: 'No vesting', shares: 5_000, totalMonths: 0, cliffMonths: 0 },
          { name: 'After close', shares: 20_000, afterRound: true },
        ],
        vesting: { grantDate: '2026-06-01', totalMonths: 48, cliffMonths: 12 },
        strikePrice: 2,
      },
      { today: '2027-03-04' },
    );
    // The blank months / cliff fields fall back to the 48-month, 12-month defaults; the blank as-of is today.
    expect(preview.plan).toEqual(want);
    expect(preview.plan!.asOf).toBe('2027-03-04');
    const noVest = preview.plan!.grants.find((g) => g.holder === 'No vesting')!;
    expect(noVest.totalMonths).toBeNull();
    expect(noVest.vestedAtAsOf).toBe(5_000);
    expect(preview.plan!.grants.find((g) => g.holder === 'After close')!.afterRound).toBe(true);
  });

  it('skips blank, missing and invalid rows with a plain message each, and plans the ready ones', () => {
    const st = newGrantPlannerState();
    row(st, {}); // blank
    row(st, { name: 'Needs shares' });
    row(st, { name: 'Needs pct', mode: 'pct' });
    row(st, { shares: '1000' });
    row(st, { name: 'Fraction', shares: '1.5' });
    row(st, { name: 'Zero', shares: '0' });
    row(st, { name: 'Too big pct', mode: 'pct', pct: '150' });
    row(st, { name: 'Long cliff', shares: '1000', months: '12', cliff: '24' });
    row(st, { name: 'Ready hire', shares: '1000' });
    const preview = evaluateGrantPlan(ws, st, TODAY);
    expect(preview.rows.map((r) => r.status)).toEqual(['blank', 'incomplete', 'incomplete', 'incomplete', 'invalid', 'invalid', 'invalid', 'invalid', 'ready']);
    expect(preview.rows[0]!.message).toMatch(/Name the planned hire and enter shares or a percent/i);
    expect(preview.rows[1]!.message).toMatch(/Enter the shares to grant/);
    expect(preview.rows[2]!.message).toMatch(/Enter a percent of fully diluted/);
    expect(preview.rows[3]!.message).toBe('Add a name for this planned hire.');
    expect(preview.rows[4]!.message).toMatch(/Shares must be a whole number from 1 to/);
    expect(preview.rows[5]!.message).toMatch(/Shares must be a whole number from 1 to/);
    expect(preview.rows[6]!.message).toMatch(/more than 0 and at most 100/);
    expect(preview.rows[7]!.message).toMatch(/Cliff \(months\) \(24\) cannot be longer than the vesting period \(12 months\)/);
    expect(preview.rows[8]!.message).toBe('');
    expect(preview.counted).toBe(1);
    expect(preview.waiting).toBe(8);
    const want = planOptionGrants(savedOf(ws), { grants: [{ name: 'Ready hire', shares: 1000 }], vesting: { totalMonths: 48, cliffMonths: 12 }, asOf: TODAY }, { today: TODAY });
    expect(preview.plan).toEqual(want);
    expect(preview.plan!.totalShares).toBe(1000);
  });

  it('plan-level defaults that break throw no stack trace: the first problem is the error text', () => {
    let st = newGrantPlannerState();
    row(st, { name: 'Hire', shares: '1000' });
    st.months = '6';
    st.cliff = '12';
    expect(evaluateGrantPlan(ws, st, TODAY).error).toBe('Cliff (months) (12) cannot be longer than Vesting (months) (6).');
    expect(evaluateGrantPlan(ws, st, TODAY).plan).toBeNull();

    st = newGrantPlannerState();
    row(st, { name: 'Hire', shares: '1000' });
    st.months = '0';
    st.cliff = '12';
    expect(evaluateGrantPlan(ws, st, TODAY).error).toMatch(/needs a vesting period/);

    st = newGrantPlannerState();
    row(st, { name: 'Hire', shares: '1000' });
    st.months = '12.5';
    expect(evaluateGrantPlan(ws, st, TODAY).error).toBe('Vesting (months) must be a whole number from 0 to 600.');

    st = newGrantPlannerState();
    row(st, { name: 'Hire', shares: '1000' });
    st.strike = '-1';
    expect(evaluateGrantPlan(ws, st, TODAY).error).toBe('Strike price must be a number from 0 to 1,000,000,000,000.');

    st = newGrantPlannerState();
    row(st, { name: 'Hire', shares: '1000' });
    st.asOf = '2026-02-30';
    expect(evaluateGrantPlan(ws, st, TODAY).error).toMatch(/date vesting is measured at must be a real date/i);
  });

  it('an empty saved cap table says to set the cap table up first, in the view\u2019s words', () => {
    const empty: Workspace = { ...ws, capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null } };
    const st = newGrantPlannerState();
    row(st, { name: 'Engineer', mode: 'pct', pct: '1' });
    const preview = evaluateGrantPlan(empty, st, TODAY);
    expect(preview.plan).toBeNull();
    expect(preview.error).toMatch(/saved cap table has no shares yet/i);
    expect(preview.error).toMatch(/add shareholders first/i);
    expect(preview.error).not.toMatch(/cap_table_modeler|grants\[/);
  });

  it('a percent too small for the saved cap table names the planned hire, not grants[0]', () => {
    const tiny: Workspace = {
      ...ws,
      capTable: { holders: [{ id: 'h1', name: 'Founder', kind: 'founder', shares: 1000 }], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
    };
    const st = newGrantPlannerState();
    st.asOf = '2030-01-01';
    row(st, { name: 'Engineer', mode: 'pct', pct: '0.01' });
    const preview = evaluateGrantPlan(tiny, st, TODAY);
    expect(preview.plan).toBeNull();
    expect(preview.error).toMatch(/Planned hire 1 \(Engineer\)/);
    expect(preview.error).not.toMatch(/grants\[/);
  });
});

describe('grant planner markup', () => {
  const uniqueIds = (html: string): string[] => {
    const ids = [...html.matchAll(/\bid='([^']+)'/g)].map((m) => m[1]!);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  };

  it('shows a closed-by-default disclosure with defaults and an empty state, every control named', () => {
    const html = renderGrantPlanner(ws, newGrantPlannerState(), TODAY);
    expect(html).toContain(`id='${GRANT_PLANNER_ID}'`);
    expect(html).toContain(`data-keep='${GRANT_PLANNER_KEEP}'`);
    expect(html).toMatch(/^<details class='detail gp-panel' id='grant-planner' data-keep='grant-planner'>/);
    expect(html).toContain('<summary>Grant planner');
    expect(html).not.toMatch(/^<details[^>]*\bopen\b/);
    expect(html).toContain('No planned hires yet');
    expect(html).toContain(`data-act='${GP_ADD_ACTION}'`);
    for (const id of ['gp-asof', 'gp-grant-date', 'gp-months', 'gp-cliff', 'gp-strike']) {
      expect(html, id).toContain(`id='${id}'`);
    }
    expect(html).toContain("aria-label='Date vesting is measured at");
    expect(html).toContain("aria-label='Default vesting period in months");
    // No plan table yet; every input and select has an explicit accessible name.
    expect(html).not.toContain('<table');
    for (const m of html.matchAll(/<(input|select)\b[^>]*>/g)) expect(m[0], m[0]).toContain("aria-label='");
    expect(uniqueIds(html)).toEqual([]);
  });

  it('renders the rows, the plan table, the pool cost and the dilution, escaped, with named controls', () => {
    const st = newGrantPlannerState();
    row(st, { name: 'Senior <script>engineer</script>', mode: 'pct', pct: '0.25' });
    row(st, { name: 'Designer', shares: '150000', strike: '1.5', months: '24', cliff: '6' });
    const html = renderGrantPlanner(ws, st, TODAY);
    // A seeded plan opens the disclosure.
    expect(html).toMatch(/^<details class='detail gp-panel' id='grant-planner' data-keep='grant-planner' open>/);
    expect(html).not.toContain('<script>engineer');
    expect(html).toContain('Senior &#60;script&#62;engineer&#60;/script&#62;');
    for (const id of ['gp-r1-name', 'gp-r1-mode', 'gp-r1-amount', 'gp-r1-strike', 'gp-r1-months', 'gp-r1-cliff', 'gp-r1-date', 'gp-r1-after', 'gp-r1-remove', 'gp-r2-remove']) {
      expect(html, id).toContain(`id='${id}'`);
    }
    expect(html).toContain("aria-label='Name, planned hire 1'");
    expect(html).toContain("aria-label='Percent of fully diluted shares, planned hire 1'");
    expect(html).toContain("aria-label='Shares, planned hire 2'");
    expect(html).toContain(`data-act='${GP_EDIT_ACTION}' data-row='r1' data-k='name'`);
    expect(html).toContain(`data-act='${GP_REMOVE_ACTION}' data-row='r1'`);
    // The results: tiles, the grants table in a named focusable scroll region, pool lines, warnings, dilution.
    expect(html).toContain('<caption');
    expect(html).toContain("scope='col'>Vested");
    expect(html).toContain("aria-label='Planned grants, scrollable'");
    expect(html).toContain("aria-label='Effect of the plan on the cap table, scrollable'");
    expect(html).toContain('186,620');
    expect(html).toContain('266,600');
    expect(html).toContain('24 mo, cliff 6');
    expect(html).toContain('2027-06-28');
    expect(html).toContain(`data-act='${GP_APPLY_ACTION}'`);
    expect(html).toContain('Add 2 planned grants to my option grants');
    expect(html).toContain('The saved cap table records 600,000 options granted as a total');
    expect(uniqueIds(html)).toEqual([]);
  });

  it('shows row messages and plan errors as text, never as markup', () => {
    const st = newGrantPlannerState();
    row(st, { name: 'Engineer' });
    const html = renderGrantPlanner(ws, st, TODAY);
    expect(html).toContain("id='gp-r1-msg'");
    expect(html).toContain('Enter the shares to grant.');
    expect(html).toContain('1 planned hire not counted yet');
    expect(html).not.toContain('Add 1 planned grant');

    st.months = '6';
    st.cliff = '12';
    row(st, { name: 'Other', shares: '1000' });
    const bad = renderGrantPlanner(ws, st, TODAY);
    expect(bad).toContain("class='banner gp-banner' role='alert'");
    expect(bad).toContain('Cliff (months) (12) cannot be longer than Vesting (months) (6).');
    expect(bad).not.toContain('<table');
    expect(uniqueIds(bad)).toEqual([]);
  });

  it('the cap table view renders the planner panel from the module state, and a seeded plan from the assistant', () => {
    expect(captable.render(stateOf(ws), ctx)).toContain(`id='${GRANT_PLANNER_ID}'`);
    expect(captable.render(stateOf(ws), ctx)).toContain('No planned hires yet');
    const res = planOptionGrants(savedOf(ws), { grants: [{ name: 'Head of sales', pct: 0.5 }], asOf: TODAY }, { today: TODAY });
    expect(seedGrantPlannerFromResult({ view: 'captable', workspace: ws, ...res })).toBe(true);
    const html = captable.render(stateOf(ws), ctx);
    expect(html).toContain('Head of sales');
    expect(html).toContain('gp-table');
    expect(html).toContain('Add 1 planned grant to my option grants');
  });
});

describe('grant planner actions', () => {
  it('gp:add adds a planned hire row and focuses its name field', () => {
    const s = stateOf(structuredClone(ws));
    const { api, calls } = fakeApi(s);
    expect(runAction(GP_ADD_ACTION, api)).toBe(true);
    expect(getGrantPlannerState().rows).toHaveLength(1);
    expect(getGrantPlannerState().rows[0]!.id).toBe('r1');
    expect(calls).toContainEqual(['focusAfterRender', '#gp-r1-name']);
    expect(calls.some((c) => c[0] === 'render')).toBe(true);
    expect(String(calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/Added a planned hire/);
  });

  it('gp:edit writes the row and plan defaults and announces the plan summary', () => {
    const s = stateOf(structuredClone(ws));
    {
      const { api } = fakeApi(s);
      runAction(GP_ADD_ACTION, api);
    }
    const edit = (dataset: Record<string, string>, value: string) => {
      const { api, calls } = fakeApi(s, { dataset, value } as unknown as Partial<HTMLElement>);
      expect(runAction(GP_EDIT_ACTION, api)).toBe(true);
      return calls;
    };
    let calls = edit({ row: 'r1', k: 'name' }, 'Senior engineer');
    expect(getGrantPlannerState().rows[0]!.name).toBe('Senior engineer');
    expect(String(calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/1 planned hire not counted yet: Enter the shares to grant\./);

    calls = edit({ row: 'r1', k: 'shares' }, '100000');
    expect(getGrantPlannerState().rows[0]!.shares).toBe('100000');
    const status = String(calls.find((c) => c[0] === 'setStatus')?.[1]);
    expect(status).toMatch(/^Plan: 1 planned grant, 100,000 shares \([\d.]+% of fully diluted before\)\./);
    // The sample priced round sizes its pool to 10% of post-money, so it tops the pool up and fully diluted rises.
    expect(status).toMatch(/Fully diluted shares rise by [\d,]+\./);
    expect(calls.some((c) => c[0] === 'render')).toBe(true);

    calls = edit({ row: 'r1', k: 'mode' }, 'pct');
    expect(getGrantPlannerState().rows[0]!.mode).toBe('pct');
    expect(String(calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/Enter a percent of fully diluted shares\./);

    calls = edit({ row: 'r1', k: 'pct' }, '0.5');
    expect(String(calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/1 planned grant, 73,240 shares/);

    edit({ k: 'months' }, '24');
    expect(getGrantPlannerState().months).toBe('24');
    edit({ k: 'asOf' }, '2027-01-15');
    expect(getGrantPlannerState().asOf).toBe('2027-01-15');
    const plan = evaluateGrantPlan(ws, getGrantPlannerState(), TODAY).plan!;
    expect(plan.asOf).toBe('2027-01-15');
    expect(plan.grants[0]!.totalMonths).toBe(24);
    // The planner's own state is view-only: nothing was saved to the workspace.
    expect(s.workspace.capTable.optionGrants ?? []).toHaveLength(0);
    expect(s.workspace.capTable.optionsGranted).toBe(600_000);
  });

  it('gp:remove removes the row and keeps focus on the panel', () => {
    const st = getGrantPlannerState();
    row(st, { name: 'First', shares: '1000' });
    row(st, { name: 'Second', shares: '2000' });
    const s = stateOf(structuredClone(ws));
    const { api, calls } = fakeApi(s, { dataset: { row: 'r1' } } as Partial<HTMLElement>);
    expect(runAction(GP_REMOVE_ACTION, api)).toBe(true);
    expect(getGrantPlannerState().rows.map((r) => r.name)).toEqual(['Second']);
    expect(calls).toContainEqual(['focusAfterRender', '#gp-r2-remove']);
    expect(String(calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/Removed planned hire First/);

    const last = fakeApi(s, { dataset: { row: 'r2' } } as Partial<HTMLElement>);
    runAction(GP_REMOVE_ACTION, last.api);
    expect(getGrantPlannerState().rows).toHaveLength(0);
    expect(last.calls).toContainEqual(['focusAfterRender', '#gp-add']);
  });

  it('gp:apply saves the grants and the lowered pool through fk_save_section, then clears the planned rows', async () => {
    const st = getGrantPlannerState();
    row(st, { name: 'Senior engineer', mode: 'pct', pct: '0.25' });
    row(st, { name: 'Designer', shares: '150000', strike: '1.5', months: '24', cliff: '6' });
    row(st, { name: 'Still typing' }); // not counted, kept
    const s = stateOf(structuredClone(ws));
    const preview = evaluateGrantPlan(s.workspace, st, TODAY);
    const applied = grantsForCapTable(s.workspace, preview.plan!);
    const { api, calls } = fakeApi(s);
    expect(runAction(GP_APPLY_ACTION, api)).toBe(true);
    await flush();
    const call = calls.find((c) => c[0] === 'callTool');
    expect(call).toBeTruthy();
    expect(call![1]).toBe('fk_save_section');
    const args = call![2] as { section: string; data: Record<string, unknown>; view?: string };
    expect(args.section).toBe('capTable');
    expect(args.data.optionGrants).toEqual(applied.optionGrants);
    expect(args.data.optionsGranted).toBe(0);
    expect(args.data.optionPoolAvailable).toBe(applied.optionPoolAvailable);
    expect(applied.added).toBe(2);
    // The carried plain total stays granted options: 600,000 + 36,620 + 150,000.
    const grants = args.data.optionGrants as Array<{ holder: string; shares: number }>;
    expect(grants.reduce((t, g) => t + g.shares, 0)).toBe(786_620);
    // The saved cap table now gives the plan's after state: same fully diluted shares and unissued pool.
    const after = computeCapTable({ ...s.workspace.capTable, ...(args.data as object), currency: 'USD', asOf: TODAY });
    expect(after.totalAfter).toBeCloseTo(preview.plan!.totals.fullyDilutedAfter, 6);
    expect(after.rows.find((r) => r.name === 'Option pool (unissued)')!.sharesAfter).toBeCloseTo(preview.plan!.pool.after, 6);
    // Only the applied rows are cleared; the unfinished row stays.
    expect(getGrantPlannerState().rows.map((r) => r.name)).toEqual(['Still typing']);
    expect(calls.some((c) => c[0] === 'render')).toBe(true);
  });

  it('gp:apply in demo mode applies locally and says it is not saved; a failed save keeps the rows', async () => {
    const st = getGrantPlannerState();
    row(st, { name: 'Engineer', shares: '10000' });
    const demoState = stateOf(structuredClone(ws));
    const demo = fakeApi(demoState, {}, true, { ...ctx, demo: true });
    runAction(GP_APPLY_ACTION, demo.api);
    await flush();
    expect(demo.calls.some((c) => c[0] === 'callTool')).toBe(false);
    expect((demoState.workspace.capTable.optionGrants ?? []).length).toBe(2); // carried 600,000 + the plan
    expect(demoState.workspace.capTable.optionsGranted).toBe(0);
    expect(getGrantPlannerState().rows).toHaveLength(0);
    expect(String(demo.calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/Added 1 planned grant to your option grants\. \(demo, not saved\)/);

    row(getGrantPlannerState(), { name: 'Engineer', shares: '10000' });
    const failing = fakeApi(stateOf(structuredClone(ws)), {}, false);
    runAction(GP_APPLY_ACTION, failing.api);
    await flush();
    expect(getGrantPlannerState().rows).toHaveLength(1);
    expect(failing.calls.some((c) => c[0] === 'render')).toBe(false);
  });

  it('gp:apply is refused during a what-if and does nothing with no ready grant', async () => {
    const st = getGrantPlannerState();
    row(st, { name: 'Engineer', shares: '10000' });
    const draftState = stateOf(structuredClone(ws), { draft: true, draftSection: 'capTable' });
    const draft = fakeApi(draftState);
    expect(runAction(GP_APPLY_ACTION, draft.api)).toBe(true);
    await flush();
    expect(draft.calls.some((c) => c[0] === 'callTool')).toBe(false);
    expect(String(draft.calls[0]?.[1])).toMatch(/What-if scenario/);
    expect(getGrantPlannerState().rows).toHaveLength(1);

    resetGrantPlanner();
    row(getGrantPlannerState(), { name: 'Typing' });
    const empty = fakeApi(stateOf(structuredClone(ws)));
    runAction(GP_APPLY_ACTION, empty.api);
    await flush();
    expect(empty.calls.some((c) => c[0] === 'callTool')).toBe(false);
    expect(String(empty.calls.find((c) => c[0] === 'setStatus')?.[1])).toMatch(/Nothing to add yet/);
    expect(getGrantPlannerState().rows).toHaveLength(1);
  });

  it('grantsForCapTable appends to listed grants without carrying a plain total, and keeps every id unique', () => {
    const w = structuredClone(ws);
    w.capTable.optionsGranted = 0;
    w.capTable.optionGrants = [{ id: 'plan-1', holder: 'Existing hire', shares: 50_000, strikePrice: 1 }];
    const st = newGrantPlannerState();
    st.asOf = TODAY;
    row(st, { name: 'New hire', shares: '10000' });
    row(st, { name: 'After hire', shares: '20000', afterRound: true });
    const plan = evaluateGrantPlan(w, st, TODAY).plan!;
    const applied = grantsForCapTable(w, plan);
    expect(applied.optionsGranted).toBeUndefined();
    expect(applied.optionGrants.map((g) => g.holder)).toEqual(['Existing hire', 'New hire', 'After hire']);
    expect(new Set(applied.optionGrants.map((g) => g.id!.toLowerCase())).size).toBe(3);
    const after = computeCapTable({ ...w.capTable, optionGrants: applied.optionGrants, optionPoolAvailable: applied.optionPoolAvailable, currency: 'USD', asOf: TODAY });
    expect(after.totalAfter).toBeCloseTo(plan.after.fullyDilutedShares, 6);
    const poolRow = after.rows.find((r) => r.name === 'Option pool (unissued)')!;
    expect(poolRow.sharesAfter).toBeCloseTo(plan.pool.after, 6);
    const newHire = applied.optionGrants.find((g) => g.holder === 'New hire')!;
    expect(newHire.totalMonths).toBe(48);
    expect(newHire.cliffMonths).toBe(12);
    expect(newHire.grantDate).toBe(TODAY);
    expect(applied.optionGrants.find((g) => g.holder === 'After hire')!.afterRound).toBe(true);
  });
});

describe('seeding the planner from an equity_grant_planner result', () => {
  const planFor = (w: Workspace, input: Parameters<typeof planOptionGrants>[1]): EquityGrantPlan =>
    planOptionGrants(savedOf(w), input, { today: TODAY });

  const pick = (g: EquityGrantPlan['grants'][number]) => ({
    holder: g.holder,
    shares: g.shares,
    requestedPct: g.requestedPct,
    pctOfFullyDiluted: g.pctOfFullyDiluted,
    pctAfter: g.pctAfter,
    strikePrice: g.strikePrice,
    afterRound: g.afterRound,
    grantDate: g.grantDate,
    totalMonths: g.totalMonths,
    cliffMonths: g.cliffMonths,
    cliffDate: g.cliffDate,
    vestedAtAsOf: g.vestedAtAsOf,
    unvestedAtAsOf: g.unvestedAtAsOf,
  });

  it('reconstructs the plan so the panel shows the assistant\u2019s numbers, on any today', () => {
    const input = {
      grants: [
        { name: 'CTO', pct: 1 },
        { name: 'Engineer', shares: 90_000, strikePrice: 2.5, totalMonths: 24, cliffMonths: 6 },
        { name: 'Advisor', shares: 25_000, totalMonths: 0 },
        { name: 'Next year', shares: 40_000, grantDate: '2027-03-01', afterRound: true },
      ],
      vesting: { totalMonths: 48, cliffMonths: 12 },
      asOf: '2026-12-28',
    };
    const res = planFor(ws, input);
    expect(seedGrantPlannerFromResult({ view: 'captable', workspace: ws, ...res })).toBe(true);
    const st = getGrantPlannerState();
    expect(st.rows).toHaveLength(4);
    // Evaluated with a different today: asOf came with the result, so the numbers do not move.
    const again = evaluateGrantPlan(ws, st, '2028-06-30');
    expect(again.error).toBeNull();
    expect(again.plan!.asOf).toBe('2026-12-28');
    expect(again.plan!.totalShares).toBe(res.totalShares);
    expect(again.plan!.pctOfFullyDiluted).toBe(res.pctOfFullyDiluted);
    expect(again.plan!.pctAfter).toBe(res.pctAfter);
    expect(again.plan!.totals).toEqual(res.totals);
    expect(again.plan!.pool).toEqual(res.pool);
    expect(again.plan!.grants.map(pick)).toEqual(res.grants.map(pick));
    // The next added row gets a fresh id: no clash with seeded rows.
    const added = addGrantRow(st);
    expect(st.rows.filter((r) => r.id === added.id)).toHaveLength(1);
  });

  it('reconstructs a plan with no vesting on every grant too', () => {
    const res = planFor(ws, { grants: [{ name: 'Flat grant', shares: 1000, totalMonths: 0 }], asOf: '2026-12-28' });
    expect(seedGrantPlannerFromResult(res)).toBe(true);
    const again = evaluateGrantPlan(ws, getGrantPlannerState(), TODAY);
    expect(again.plan!.grants.map(pick)).toEqual(res.grants.map(pick));
  });

  it('ignores results that are not an equity_grant_planner plan and leaves the current plan alone', () => {
    row(getGrantPlannerState(), { name: 'My hire', shares: '1000' });
    const before = structuredClone(getGrantPlannerState());
    expect(seedGrantPlannerFromResult({ view: 'captable', workspace: ws })).toBe(false);
    expect(seedGrantPlannerFromResult({ grants: [] })).toBe(false);
    expect(seedGrantPlannerFromResult({ grants: [{ holder: 'X', shares: -1 }], asOf: '2026-12-28' })).toBe(false);
    expect(seedGrantPlannerFromResult(null)).toBe(false);
    expect(seedGrantPlannerFromResult('text')).toBe(false);
    expect(getGrantPlannerState()).toEqual(before);
  });
});
