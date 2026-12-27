/**
 * The "limited to ...; saved ..." messages for clamped inputs (QA round 46): a money bound is written as compact
 * money ("$1T", "-$1T", "$1"), not 13 digits, while percentage, multiple and month bounds stay plain numbers.
 */
import { describe, expect, it } from 'vitest';
import { boundFor, clampMessages, clampTo } from '../src/ui/bounds';

describe('clamp messages', () => {
  it('a money bound reads as compact money: exit value, cash, a pre-money of 1 up to $1T', () => {
    const exit = clampTo('exit', 'value', 1e14);
    expect(exit.clamped).toBe(true);
    expect(clampMessages('Exit value (planning figure, not saved)', exit.bound, exit.value)).toEqual({
      note: 'Exit value (planning figure, not saved) is limited to $0 to $1T; saved $1T.',
      inline: 'Limited to $0 to $1T; saved $1T.',
    });
    expect(clampMessages('Cash in bank today', boundFor('runway', 'cash'), -1e12)).toMatchObject({
      note: 'Cash in bank today is limited to -$1T to $1T; saved -$1T.',
    });
    // A bound whose minimum is $1 (the pre-money of a later round or a term sheet) reads "$1", not "1".
    const later = clampTo('later', 'preMoney', 0);
    expect(later.value).toBe(1);
    expect(clampMessages('Pre-money', later.bound, later.value)).toMatchObject({
      note: 'Pre-money is limited to $1 to $1T; saved $1.',
      inline: 'Limited to $1 to $1T; saved $1.',
    });
    // Other currencies use their symbol; a negative amount keeps its sign before the symbol.
    expect(clampMessages('Cash', boundFor('runway', 'cash'), 1e12, 'EUR')).toMatchObject({
      note: 'Cash is limited to -€1T to €1T; saved €1T.',
    });
    // Just under a million is still plain (no money bound is hit): a multiple or a percent.
    expect(clampMessages('Seniority', boundFor('round', 'liquidation.seniority'), 20)).toEqual({
      note: 'Seniority is limited to 0 to 20; saved 20.',
      inline: 'Limited to 0 to 20; saved 20.',
    });
    expect(clampMessages('Pool after', boundFor('round', 'targetPoolPct'), 50)).toMatchObject({
      note: 'Pool after is limited to 0 to 50; saved 50.',
    });
    expect(clampMessages('Gross margin', boundFor('metrics', 'grossMarginPct'), 100)).toMatchObject({
      note: 'Gross margin is limited to 0 to 100; saved 100.',
    });
    // A negative clamp on a non-money bound reads plainly too.
    expect(clampMessages('Revenue growth', boundFor('runway', 'revenueGrowthPct'), -100, 'USD')).toMatchObject({
      note: 'Revenue growth is limited to -100 to 500; saved -100.',
    });
  });
});
