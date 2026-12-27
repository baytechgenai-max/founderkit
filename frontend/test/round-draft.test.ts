/**
 * A partly filled priced round (QA round 46): the store keeps no round without a positive pre-money and
 * investment (`canonicalField` maps it to null and `repairWorkspace` drops it), so the view holds one on screen as
 * a pending round: not saved while unpriced, put back after the view's own saves, saved whole once priced, and a
 * priced round edited down to no amount is cleared on the server so the two copies agree.
 */
import { describe, expect, it } from 'vitest';
import type { Workspace } from '../src/ui/types';
import { planRoundEdit, roundIsPriced, withPendingRound, ROUND_NOT_SAVED_STATUS, ROUND_NOT_SAVED_YET } from '../src/ui/round-draft';

const ws = (round: unknown): Workspace =>
  ({
    isSample: false,
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round },
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

describe('a partly filled priced round (round draft)', () => {
  it('roundIsPriced needs both a positive pre-money and a positive investment', () => {
    expect(roundIsPriced(null)).toBe(false);
    expect(roundIsPriced({ preMoney: 0, investment: 0 })).toBe(false);
    expect(roundIsPriced({ preMoney: 12e6, investment: 0 })).toBe(false);
    expect(roundIsPriced({ preMoney: 0, investment: 3e6 })).toBe(false);
    expect(roundIsPriced({ preMoney: 12e6, investment: 3e6 })).toBe(true);
  });

  it('typing a round name first holds it as pending and saves nothing; entering both amounts saves the whole round', () => {
    const named = { name: 'Series Seed', preMoney: 0, investment: 0 };
    const first = planRoundEdit(null, named);
    expect(first).toEqual({ save: null, pending: named });
    // Still unpriced with the pre-money only: pending again, so a later cap table save or reload cannot lose it.
    const half = { name: 'Series Seed', preMoney: 12e6, investment: 0 };
    expect(planRoundEdit(first.pending, half)).toEqual({ save: null, pending: half });
    // Both amounts: save the round whole, with the name and terms the pending round kept.
    const full = { name: 'Series Seed', preMoney: 12e6, investment: 3e6, targetPoolPct: 10 };
    expect(planRoundEdit(half, full)).toEqual({ save: 'round', pending: null });
  });

  it('editing a priced round down to 0 clears it on the server and keeps the typed terms on screen', () => {
    const priced = { name: 'Series A', investor: 'Lead', preMoney: 24e6, investment: 6e6, targetPoolPct: 10, closeDate: '2027-01-15' };
    const zeroed = { ...priced, investment: 0 };
    expect(planRoundEdit(priced, zeroed)).toEqual({ save: 'clear', pending: zeroed });
    expect(planRoundEdit(zeroed, { ...priced })).toEqual({ save: 'round', pending: null });
    // An unpriced round before and after stays pending, never "clear".
    expect(planRoundEdit(zeroed, { ...zeroed, name: 'Seed' })).toEqual({ save: null, pending: { ...zeroed, name: 'Seed' } });
  });

  it('withPendingRound puts a pending round back after the view’s own saves, but never over a priced round', () => {
    const pending = { name: 'Series Seed', preMoney: 12e6, investment: 0 };
    // A reply for another cap table field (pool, a holder) carries the saved workspace, which has no round.
    const after = withPendingRound(ws(null), pending);
    expect(after.capTable.round).toEqual(pending);
    expect(after.capTable.round).not.toBe(pending); // a copy: the reply's workspace is not shared with the pending copy
    expect(ws(null).capTable.round).toBeNull(); // the input workspace is not mutated
    // A saved workspace that has a priced round (set elsewhere, or the round just completed) wins.
    const priced = { name: 'Series A', preMoney: 24e6, investment: 6e6 };
    expect(withPendingRound(ws(priced), pending).capTable.round).toEqual(priced);
    // Nothing pending: the workspace is returned as it is.
    const w = ws(null);
    expect(withPendingRound(w, null)).toBe(w);
    expect(withPendingRound(w, undefined)).toBe(w);
  });

  it('the pending messages say it is not saved yet and what is needed', () => {
    expect(ROUND_NOT_SAVED_YET).toMatch(/^Not saved yet: enter both a pre-money valuation and a new investment\.$/);
    expect(ROUND_NOT_SAVED_STATUS).toMatch(/not saved yet/);
  });
});
