/**
 * Whole share counts in the view, reacting to state changes.
 *
 * Optimize call 9 (2026-12-12) made share counts whole numbers from 0 to 10^13: the tools'
 * schemas refuse a fraction and the store rounds a hand-edited one on load. The view rounded
 * only in its DOM `change` handler, so a fraction typed in a field was rounded and explained
 * while a workspace that arrived with a fraction from anywhere else (a host result, a reload,
 * a demo state) was shown as it came. `ui/share-rounding.ts` rounds the workspace state and
 * returns the notes; `main.ts` runs it in `accept()` and shares its message with the `change`
 * handler. These tests pin the state path, the message and the selectors of the inputs it
 * points at.
 */
import { describe, expect, it } from 'vitest';
import { clampTo } from '../src/ui/bounds';
import { roundWorkspaceShares, shareRoundingStatus, shareRoundingText, type ShareRoundingNote } from '../src/ui/share-rounding';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (ws: Workspace): State => ({ view: 'captable', today: '2026-12-26', month: '2026-12', workspace: ws, draft: false });

const base = (): Workspace => ({
  isSample: false,
  company: { name: 'Edgeco', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
});

/** True when the rendered HTML has an `<input>` carrying every data attribute of a selector like `[data-l='holders'][data-i='0'][data-k='shares']`. */
function hasInput(html: string, selector: string): boolean {
  const attrs = [...selector.matchAll(/\[(data-[a-z]+)='([^']*)'\]/g)].map((m) => `${m[1]}='${m[2]}'`);
  return attrs.length > 0 && [...html.matchAll(/<input\b[^>]*>/g)].some((m) => attrs.every((a) => m[0].includes(a)));
}

const summary = (notes: ShareRoundingNote[]) => notes.map((n) => [n.label, n.from, n.to, n.message]);

describe('share rounding follows the workspace state', () => {
  it('rounds every share count in a workspace that arrives with fractions, and leaves the input as it was', () => {
    const ws = base();
    ws.capTable = {
      holders: [
        { id: 'a', name: 'Ada', kind: 'founder', shares: 1000.5 },
        { id: 'b', name: 'Bo', kind: 'founder', shares: 100.4 },
      ],
      optionsGranted: 1.5,
      optionPoolAvailable: 0.6,
      optionGrants: [
        { id: 'g1', holder: 'Dee', shares: 10.5, strikePrice: 1.25, exercised: 2.5 },
        { id: 'g2', holder: 'Eli', shares: 20, strikePrice: 0.5, exercised: 0.4 },
      ],
      secondaries: [{ id: 's1', seller: 'a', shares: 5.5, pricePerShare: 1.5, buyer: { name: 'Eve', kind: 'investor' } }],
      round: { preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { shares: 100.4 } },
      laterRounds: [{ name: 'Series A', preMoney: 30_000_000, investment: 5_000_000, poolTopUp: { shares: 50.5 } }],
    };
    const original = structuredClone(ws);
    const { workspace, notes } = roundWorkspaceShares(ws);
    // The state object handed in is never mutated.
    expect(ws).toEqual(original);
    expect(workspace).not.toBe(ws);
    const cap = workspace.capTable;
    expect(cap.holders!.map((h) => h.shares)).toEqual([1001, 100]);
    expect([cap.optionsGranted, cap.optionPoolAvailable]).toEqual([2, 1]);
    expect(cap.optionGrants!.map((g) => [g.shares, g.exercised])).toEqual([
      [11, 3],
      [20, undefined], // a 0 exercise is dropped, as the store's repair and the editor do
    ]);
    expect(cap.secondaries!.map((s) => s.shares)).toEqual([6]);
    expect(cap.round!.poolTopUp).toEqual({ shares: 100 });
    expect(cap.laterRounds![0]!.poolTopUp).toEqual({ shares: 51 });
    // Other numbers are not touched: prices and valuations keep their decimals.
    expect(cap.optionGrants![0]!.strikePrice).toBe(1.25);
    expect(cap.secondaries![0]!.pricePerShare).toBe(1.5);
    expect(cap.round!.preMoney).toBe(12_000_000);
    expect(cap.laterRounds![0]!.preMoney).toBe(30_000_000);

    expect(summary(notes)).toEqual([
      ["Ada's shares", 1000.5, 1001, 'Shares are whole numbers; saved 1001.'],
      ["Bo's shares", 100.4, 100, 'Shares are whole numbers; saved 100.'],
      ['Options already granted', 1.5, 2, 'Shares are whole numbers; saved 2.'],
      ['Unissued option pool', 0.6, 1, 'Shares are whole numbers; saved 1.'],
      ['Options granted, option grant 1', 10.5, 11, 'Shares are whole numbers; saved 11.'],
      ['Shares exercised, option grant 1', 2.5, 3, 'Shares are whole numbers; saved 3.'],
      ['Shares exercised, option grant 2', 0.4, 0, 'Shares are whole numbers; saved 0.'],
      ['Shares sold, secondary sale 1', 5.5, 6, 'Shares are whole numbers; saved 6.'],
      ['Pool top-up shares', 100.4, 100, 'Shares are whole numbers; saved 100.'],
      ['Pool top-up shares, later round 1', 50.5, 51, 'Shares are whole numbers; saved 51.'],
    ]);
  });

  it('clamps a negative or too-large share count on arrival and says which rule did it', () => {
    const ws = base();
    ws.capTable.holders = [
      { id: 'a', name: 'Ada', kind: 'founder', shares: -3 },
      { id: 'b', name: '', kind: 'founder', shares: 1e14 },
      { id: 'c', name: 'Cy', kind: 'founder', shares: 10 },
    ];
    const { workspace, notes } = roundWorkspaceShares(ws);
    expect(workspace.capTable.holders.map((h) => h.shares)).toEqual([0, 1e13, 10]);
    expect(summary(notes)).toEqual([
      ["Ada's shares", -3, 0, "Can't be negative; saved 0."],
      ['Shareholder 2 shares', 1e14, 1e13, 'Shares are limited to 0 to 10000000000000; saved 10000000000000.'],
    ]);
    expect(shareRoundingStatus(notes)).toBe("Share counts are whole numbers: Ada's shares -3 → 0; Shareholder 2 shares 100000000000000 → 10000000000000.");
  });

  it('drops a pool top-up that rounds to 0 shares, as entering 0 clears it in the view', () => {
    const ws = base();
    ws.capTable.round = { preMoney: 10_000_000, investment: 2_000_000, poolTopUp: { shares: 0.4 } };
    ws.capTable.laterRounds = [{ name: 'Series A', preMoney: 20_000_000, investment: 3_000_000, poolTopUp: { shares: 0.4 } }];
    const { workspace, notes } = roundWorkspaceShares(ws);
    expect(workspace.capTable.round!.poolTopUp).toBeUndefined();
    expect(workspace.capTable.laterRounds![0]!.poolTopUp).toBeUndefined();
    expect(notes.map((n) => n.to)).toEqual([0, 0]);
  });

  it('leaves a whole workspace alone: same object, no notes, and the result is a fixed point', () => {
    const ws = base();
    ws.capTable = {
      holders: [{ id: 'a', name: 'Ada', kind: 'founder', shares: 1000 }],
      optionsGranted: 2,
      optionPoolAvailable: 1,
      optionGrants: [{ id: 'g1', holder: 'Dee', shares: 11, strikePrice: 1.25, exercised: 3 }],
      secondaries: [{ id: 's1', seller: 'a', shares: 6, pricePerShare: 1.5, buyer: { name: 'Eve', kind: 'investor' } }],
      round: { preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { shares: 100 } },
      laterRounds: [{ name: 'Series A', preMoney: 30_000_000, investment: 5_000_000, poolTopUp: { percentOfPost: 10 } }],
    };
    const first = roundWorkspaceShares(ws);
    expect(first.notes).toEqual([]);
    expect(first.workspace).toBe(ws);
    const again = roundWorkspaceShares(first.workspace);
    expect(again.workspace).toBe(first.workspace);
  });

  it('points every note at an input the cap table view renders, and the view then shows the whole count', () => {
    // No option grants here, so the "Options already granted" field is the one the view shows.
    const ws = base();
    ws.capTable = {
      holders: [
        { id: 'a', name: 'Ada', kind: 'founder', shares: 1000.5 },
        { id: 'b', name: 'Bo', kind: 'founder', shares: 100.4 },
      ],
      optionsGranted: 1.5,
      optionPoolAvailable: 0.6,
      secondaries: [{ id: 's1', seller: 'a', shares: 5.5, pricePerShare: 1.5, buyer: { name: 'Eve', kind: 'investor' } }],
      round: { preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { shares: 100.4 } },
      laterRounds: [{ name: 'Series A', preMoney: 30_000_000, investment: 5_000_000, poolTopUp: { shares: 50.5 } }],
    };
    const { workspace, notes } = roundWorkspaceShares(ws);
    const before = captable.render(state(ws), ctx);
    const after = captable.render(state(workspace), ctx);
    // Before: the fraction arrives as typed. After: the view shows whole shares.
    expect(before).toContain("value='1000.5'");
    expect(before).not.toContain("value='1001'");
    expect(after).toContain("value='1001'");
    expect(after).not.toContain("value='1000.5'");
    expect(notes.length).toBe(7);
    for (const note of notes) expect(hasInput(after, note.selector), note.selector).toBe(true);
    // Each selector is unique: the note lands under the right field.
    for (const note of notes) expect(notes.filter((n) => n.selector === note.selector).length, note.selector).toBe(1);
    // A selector that changed by one field does not match another field.
    expect(hasInput(after, "[data-l='holders'][data-i='2'][data-k='shares']")).toBe(false);

    // With option grants the view shows the grants' own Options and Exercised fields instead.
    const withGrants = base();
    withGrants.capTable = {
      holders: [{ id: 'a', name: 'Ada', kind: 'founder', shares: 100 }],
      optionGrants: [
        { id: 'g1', holder: 'Dee', shares: 10.5, strikePrice: 1.25, exercised: 2.5 },
        { id: 'g2', holder: 'Eli', shares: 20, strikePrice: 0.5, exercised: 0.4 },
      ],
    };
    const grantRound = roundWorkspaceShares(withGrants);
    const grantsHtml = captable.render(state(grantRound.workspace), ctx);
    expect(grantRound.notes.map((n) => n.label)).toEqual([
      'Options granted, option grant 1',
      'Shares exercised, option grant 1',
      'Shares exercised, option grant 2',
    ]);
    for (const note of grantRound.notes) expect(hasInput(grantsHtml, note.selector), note.selector).toBe(true);
  });

  it('gives a typed share edit and a state change the same message', () => {
    for (const [raw, value, message] of [
      [1.5, 2, 'Shares are whole numbers; saved 2.'],
      [0.4, 0, 'Shares are whole numbers; saved 0.'],
      [1e14, 1e13, 'Shares are limited to 0 to 10000000000000; saved 10000000000000.'],
      [-2, 0, "Can't be negative; saved 0."],
    ] as const) {
      const c = clampTo('capTable', 'optionsGranted', raw);
      expect([c.value, c.rounded || c.clamped], String(raw)).toEqual([value, true]);
      expect(shareRoundingText(raw, c.value), String(raw)).toBe(message);
      const ws = base();
      ws.capTable.optionsGranted = raw;
      const { notes } = roundWorkspaceShares(ws);
      expect(notes.map((n) => [n.from, n.to, n.message])).toEqual([[raw, value, message]]);
    }
  });

  it('sums up several rounded counts in one status line', () => {
    const ws = base();
    ws.capTable.holders = [{ id: 'a', name: 'Ada', kind: 'founder', shares: 2.5 }];
    ws.capTable.optionsGranted = 1.5;
    const { notes } = roundWorkspaceShares(ws);
    expect(shareRoundingStatus(notes)).toBe("Share counts are whole numbers: Ada's shares 2.5 → 3; Options already granted 1.5 → 2.");
    expect(shareRoundingStatus([])).toBe('');
    expect(shareRoundingStatus([notes[0]!])).toBe("Share counts are whole numbers: Ada's shares 2.5 → 3.");
  });
});
