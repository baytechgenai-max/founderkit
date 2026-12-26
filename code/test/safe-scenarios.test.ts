/**
 * SAFE and note scenarios (2026-12-26, round 38): what one SAFE or convertible note converts to at several
 * next-round pre-money valuations. Every number is the existing priced-round model's (`computeCapTable`): the
 * tests compare each scenario with `computeCapTable` on the same cap table and round, and check the hand-worked
 * cases below.
 */
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  MAX_SAFE_SCENARIO_PREMONEYS,
  safeScenarios,
  SAFE_SCENARIO_CAP_MULTIPLES,
  type CapTableInput,
} from '../src/index';

const near = (got: number, want: number, what = '', tol = 0.01): void => {
  expect(Math.abs(got - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};
const err = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return 'no error';
};

// 9,000,000 founder shares, one $500,000 post-money SAFE at an $8,000,000 cap, a saved $6M round at $24M pre.
const oneSafe: CapTableInput = {
  holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
  safes: [{ id: 's1', investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
  round: { name: 'Series A', investor: 'Lead', preMoney: 24_000_000, investment: 6_000_000 },
};

// The bundled sample company (data/sample-workspace.json).
const sample: CapTableInput = {
  holders: [
    { id: 'founder-1', name: 'Maya (CEO)', kind: 'founder', shares: 4_500_000 },
    { id: 'founder-2', name: 'Jonas (CTO)', kind: 'founder', shares: 3_500_000 },
    { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
  ],
  optionsGranted: 600_000,
  optionPoolAvailable: 400_000,
  safes: [
    { id: 'safe-1', investor: 'Cedar Angels', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
    { id: 'safe-2', investor: 'Harbor Capital', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
  ],
  round: { name: 'Series A', investor: 'Lead investor', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
};

// 9,000,000 founder shares and a saved $2M note at $10M pre closing 2026-01-01.
const oneNote: CapTableInput = {
  holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
  notes: [{ id: 'n1', investor: 'Ann', principal: 500_000, interestRatePct: 10, issueDate: '2025-01-01', cap: 10_000_000 }],
  round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2026-01-01' },
};

describe('post-money SAFE at 0.5x, 1x and 2x its cap', () => {
  // S = 9,000,000. Post-money SAFE at an $8M cap: cap price = 8M / C, where C = 9M + shares.
  // $8M pre (1x): at cap, C = 9M + C x 500K/8M = 9M + C/16, so C = 9.6M. Cap price = 8M/9.6M = 0.833333;
  //   round price is the same 8M/9.6M (tie: cap is listed first), so the cap binds. Shares 500K/0.833333 = 600,000;
  //   new shares 6M/0.833333 = 7.2M; total after 16.8M; ownership 600,000/16.8M = 3.5714%.
  // $16M pre (2x): cap binds; C = 9.6M, price 16M/9.6M = 1.666667, conversion price 0.833333, shares 600,000;
  //   new shares 6M/1.666667 = 3.6M; total 13.2M; ownership 600,000/13.2M = 4.5455%.
  // $4M pre (0.5x): the round price is below the cap price, so the round price binds:
  //   C = 9M + 500K / (4M/C) = 9M + C/8, so C = 9M x 8/7 = 10,285,714.29; price = 0.388889; shares = 1,285,714.29;
  //   new shares 6M/0.388889 = 15,428,571.43; total 25,714,285.71; ownership 5%.
  const PMS = { preMoneys: [4_000_000, 8_000_000, 16_000_000] };
  const res = safeScenarios(oneSafe, PMS);
  const [at05, at1, at2] = res.scenarios;

  it('reports the instrument and the three scenarios in order', () => {
    expect(res.instrument).toEqual({
      source: 'saved',
      kind: 'safe',
      type: 'safe post-money',
      id: 's1',
      investor: 'Cedar',
      amount: 500_000,
      cap: 8_000_000,
      discountPct: null,
    });
    expect(res.scenarios.map((s) => s.preMoney)).toEqual([4_000_000, 8_000_000, 16_000_000]);
  });

  it('matches the hand-worked conversions and which term binds', () => {
    near(at05!.pricePerShare, 0.38888889, 'price at 0.5x cap', 1e-6);
    near(at05!.conversionPrice, 0.38888889, 'conversion price at 0.5x cap', 1e-6);
    near(at05!.shares, 1_285_714.29, 'shares at 0.5x cap', 0.01);
    near(at05!.ownershipPct, 5, 'ownership at 0.5x cap', 1e-4);
    expect(at05!.binding).toBe('round');

    near(at1!.pricePerShare, 0.83333333, 'price at 1x cap', 1e-6);
    near(at1!.conversionPrice, 0.83333333, 'conversion price at 1x cap', 1e-6);
    near(at1!.shares, 600_000, 'shares at 1x cap', 0.01);
    near(at1!.ownershipPct, 3.5714, 'ownership at 1x cap', 1e-4);
    expect(at1!.binding).toBe('cap');

    near(at2!.pricePerShare, 1.66666667, 'price at 2x cap', 1e-6);
    near(at2!.conversionPrice, 0.83333333, 'conversion price at 2x cap', 1e-6);
    near(at2!.shares, 600_000, 'shares at 2x cap', 0.01);
    near(at2!.ownershipPct, 4.5455, 'ownership at 2x cap', 1e-4);
    expect(at2!.binding).toBe('cap');
  });

  it('equals the existing model (computeCapTable) on the saved cap table at each pre-money', () => {
    for (const s of res.scenarios) {
      const r = computeCapTable({ ...oneSafe, round: { ...oneSafe.round!, preMoney: s.preMoney } });
      const c = r.safeConversions[0]!;
      expect(s.pricePerShare).toBe(r.pricePerShare);
      expect(s.conversionPrice).toBe(c.price);
      expect(s.shares).toBe(c.shares);
      expect(s.ownershipPct).toBe(c.pctAfter);
      expect(s.binding).toBe(c.basis);
    }
  });

  it('defaults to 0.5x, 0.75x, 1x, 1.5x and 2x the cap', () => {
    expect(SAFE_SCENARIO_CAP_MULTIPLES).toEqual([0.5, 0.75, 1, 1.5, 2]);
    const def = safeScenarios(oneSafe);
    expect(def.scenarios.map((s) => s.preMoney)).toEqual([4_000_000, 6_000_000, 8_000_000, 12_000_000, 16_000_000]);
    for (const s of def.scenarios) {
      const r = computeCapTable({ ...oneSafe, round: { ...oneSafe.round!, preMoney: s.preMoney } });
      expect(s.shares).toBe(r.safeConversions[0]!.shares);
      expect(s.binding).toBe(r.safeConversions[0]!.basis);
    }
    // At $12M pre the round price (0.9527) is above the cap price (0.7203): the cap binds.
    expect(def.scenarios[3]!.binding).toBe('cap');
    expect(def.scenarios[3]!.preMoney).toBe(12_000_000);
  });

  it('keeps the saved round investment and pool terms at the saved pre-money (sample: $24M)', () => {
    const r = computeCapTable(sample);
    const s = safeScenarios(sample, { preMoneys: [24_000_000] }).scenarios[0]!;
    const cedar = r.safeConversions[0]!;
    expect(s.pricePerShare).toBe(r.pricePerShare);
    expect(s.conversionPrice).toBe(cedar.price);
    expect(s.shares).toBe(cedar.shares);
    expect(s.ownershipPct).toBe(cedar.pctAfter);
    expect(s.binding).toBe(cedar.basis);
    // With the saved 10% pool target the round price at $24M pre is 2.0480 (round_scenarios' poolPct 10) and Cedar
    // converts at its $8M cap: 500K / 0.7509256 = 665,853.66 shares, 4.5457% of the 14,648,083.62 post-round shares.
    near(s.pricePerShare, 2.04804948, 'sample Series A price', 1e-6);
    near(s.shares, 665_853.66, 'Cedar shares', 0.02);
    near(s.ownershipPct, 4.5457, 'Cedar ownership after Series A', 1e-4);
  });

  it('notes the reused saved round terms and what binding means', () => {
    expect(res.notes[0]).toBe("Each valuation replaces the saved priced round's pre-money: the same $6M investment applies.");
    expect(res.notes[1]).toContain('Binding: cap = the valuation cap set the conversion price;');
  });
});

describe('pre-money SAFE', () => {
  // S = 9,000,000, $500,000 pre-money SAFE at an $8M cap. Cap price = 8M / 9M = 0.888889 (the pool increase is in
  // the denominator, none here). At $16M pre: C = 9M + 500K/0.888889 = 9,562,500; price 16M/9,562,500 = 1.673203;
  // cap binds; shares 562,500; ownership 562,500/9,562,500 = 5.8824%. At $8M pre the round price 0.833333 is below
  // the cap price, so the round binds (shares 600,000); at $4M pre too (shares 1,285,714.29).
  const pre: CapTableInput = {
    holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
    safes: [{ id: 's1', investor: 'Cedar', amount: 500_000, kind: 'pre-money', cap: 8_000_000 }],
  };
  const res = safeScenarios(pre, { preMoneys: [4_000_000, 8_000_000, 16_000_000] });

  it('is a pre-money SAFE and matches the model', () => {
    expect(res.instrument!.type).toBe('safe pre-money');
    expect(res.instrument!.kind).toBe('safe');
    expect(res.scenarios.map((s) => s.binding)).toEqual(['round', 'round', 'cap']);
    near(res.scenarios[2]!.conversionPrice, 8_000_000 / 9_000_000, 'cap price', 1e-9);
    near(res.scenarios[2]!.shares, 562_500, 'shares at $16M', 0.01);
    near(res.scenarios[2]!.ownershipPct, 5.8824, 'ownership at $16M', 1e-4);
    for (const s of res.scenarios) {
      const r = computeCapTable({ ...pre, round: { preMoney: s.preMoney, investment: s.preMoney * 1e-12 } });
      expect(s.shares).toBe(r.safeConversions[0]!.shares);
      expect(s.conversionPrice).toBe(r.safeConversions[0]!.price);
      expect(s.ownershipPct).toBe(r.safeConversions[0]!.pctAfter);
      expect(s.binding).toBe(r.safeConversions[0]!.basis);
    }
  });

  it('with no saved round and no investment shows ownership with no new money', () => {
    expect(res.notes[0]).toContain('No round investment is given or saved');
    // 562,500 / (9,562,500 + 562,500?) no: total after is the pre-money fully diluted 9,562,500.
    near(res.scenarios[2]!.ownershipPct, 562_500 / 9_562_500 * 100, 'ownership = shares / post-conversion fully diluted', 1e-9);
  });
});

describe('discount binds vs cap binds', () => {
  // S = 9,000,000, $1M post-money SAFE at a $12M cap with a 20% discount.
  // Cap price = 12M / C with C = 9M + C/12, so C = 9M x 12/11 = 9,818,181.82 and the cap price is 1.222222.
  // $6M pre: round price = 6M/C. C = 9M + 1M/(0.8 x 6M/C) = 9M + C/4.8, so C = 9M x 4.8/3.8 = 11,368,421.05;
  //   round price 0.527778; discount price 0.8 x 0.527778 = 0.422222 (lower than the cap price): discount binds;
  //   shares 1M/0.422222 = 2,368,421.05.
  // $12M pre: C = 9M + C/9.6 = 10,046,511.63; round price 1.194444; discount 0.955556 < cap price: discount binds;
  //   shares 1M/0.955556 = 1,046,511.63.
  // $25M pre: cap price 1.222222 < discount 0.8 x 2.546296 = 2.037037: cap binds; shares 818,181.82.
  const disc: CapTableInput = {
    holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
    safes: [{ id: 'h1', investor: 'Harbor', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 }],
  };
  const res = safeScenarios(disc, { preMoneys: [6_000_000, 12_000_000, 25_000_000] });

  it('reports which term binds at each valuation', () => {
    expect(res.scenarios.map((s) => s.binding)).toEqual(['discount', 'discount', 'cap']);
    expect(res.instrument!.discountPct).toBe(20);
  });

  it('matches the hand-worked prices and shares', () => {
    near(res.scenarios[0]!.pricePerShare, 0.52777778, 'price at $6M', 1e-6);
    near(res.scenarios[0]!.conversionPrice, 0.42222222, 'discount price at $6M', 1e-6);
    near(res.scenarios[0]!.shares, 2_368_421.05, 'shares at $6M', 0.02);
    near(res.scenarios[1]!.pricePerShare, 1.19444444, 'price at $12M', 1e-6);
    near(res.scenarios[1]!.conversionPrice, 0.95555556, 'discount price at $12M', 1e-6);
    near(res.scenarios[1]!.shares, 1_046_511.63, 'shares at $12M', 0.02);
    near(res.scenarios[2]!.conversionPrice, 1.22222222, 'cap price at $25M', 1e-6);
    near(res.scenarios[2]!.shares, 818_181.82, 'shares at $25M', 0.02);
  });

  it('equals the model at each valuation', () => {
    for (const s of res.scenarios) {
      const r = computeCapTable({ ...disc, round: { preMoney: s.preMoney, investment: s.preMoney * 1e-12 } });
      expect(s.conversionPrice).toBe(r.safeConversions[0]!.price);
      expect(s.shares).toBe(r.safeConversions[0]!.shares);
      expect(s.binding).toBe(r.safeConversions[0]!.basis);
    }
  });
});

describe('a note with interest', () => {
  // $500,000 note at 10% simple from 2025-01-01 to the 2026-01-01 close: 365 days, $50,000 interest; $550,000
  // converts. Cap = pre-money cap on S = 9,000,000: cap price = 10M/9M = 1.111111.
  // $5M pre: C = 9M + 550K/(0.5 x C?) the round price binds; $10M pre: round price 1.05 < cap price 1.111111, round;
  // $20M pre: cap binds, shares 550,000/1.111111 = 495,000, ownership 4.7393%.
  const res = safeScenarios(oneNote, { preMoneys: [5_000_000, 10_000_000, 20_000_000] });

  it('reports the note, its accrued interest and the converting amount', () => {
    expect(res.instrument).toMatchObject({
      source: 'saved',
      kind: 'note',
      type: 'note',
      id: 'n1',
      investor: 'Ann',
      amount: 500_000,
      cap: 10_000_000,
      discountPct: null,
      interestRatePct: 10,
      issueDate: '2025-01-01',
      closeDate: '2026-01-01',
      interest: 50_000,
      convertingAmount: 550_000,
    });
    expect(res.notes.some((n) => n === 'Interest: $500K at 10% simple from 2025-01-01 to 2026-01-01 is $50K (365 days); $550K converts.')).toBe(true);
  });

  it('matches the hand-worked conversions and the model', () => {
    expect(res.scenarios.map((s) => s.binding)).toEqual(['round', 'round', 'cap']);
    near(res.scenarios[0]!.shares, 1_112_359.55, 'shares at $5M', 0.02);
    near(res.scenarios[0]!.ownershipPct, 7.8571, 'ownership at $5M', 1e-4);
    near(res.scenarios[1]!.pricePerShare, 1.05, 'price at $10M', 1e-6);
    near(res.scenarios[1]!.shares, 523_809.52, 'shares at $10M', 0.02);
    near(res.scenarios[2]!.conversionPrice, 10_000_000 / 9_000_000, 'cap price at $20M', 1e-9);
    near(res.scenarios[2]!.shares, 495_000, 'shares at $20M', 0.02);
    near(res.scenarios[2]!.ownershipPct, 4.7393, 'ownership at $20M', 1e-4);
    for (const s of res.scenarios) {
      const r = computeCapTable({ ...oneNote, round: { ...oneNote.round!, preMoney: s.preMoney } });
      const c = r.noteConversions[0]!;
      expect(s.pricePerShare).toBe(r.pricePerShare);
      expect(s.conversionPrice).toBe(c.price);
      expect(s.shares).toBe(c.shares);
      expect(s.ownershipPct).toBe(c.pctAfter);
      expect(s.binding).toBe(c.basis);
    }
  });

  it('counts no interest when the dates are missing', () => {
    const nodates: CapTableInput = {
      holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
      notes: [{ id: 'n1', investor: 'Ann', principal: 500_000, interestRatePct: 10, cap: 10_000_000 }],
      round: { preMoney: 20_000_000, investment: 2_000_000 },
    };
    const r = safeScenarios(nodates, { preMoneys: [20_000_000] });
    expect(r.instrument).toMatchObject({ interest: 0, convertingAmount: 500_000, closeDate: null, issueDate: null });
    expect(r.notes.some((n) => n.includes('no interest is counted'))).toBe(true);
    near(r.scenarios[0]!.shares, 500_000 / (10_000_000 / 9_000_000), 'shares without interest', 0.02);
  });

  it('passing closeDate overrides the round close date for interest', () => {
    const r = safeScenarios(oneNote, { preMoneys: [20_000_000], closeDate: '2026-07-01' });
    expect(r.instrument).toMatchObject({ closeDate: '2026-07-01', issueDate: '2025-01-01' });
    // 2025-01-01 to 2026-07-01 = 546 days: 500,000 x 10% x 546/365 = $74,794.52.
    near(r.instrument!.interest!, 74_794.52, 'interest to 2026-07-01', 0.01);
    near(r.instrument!.convertingAmount!, 574_794.52, 'converting amount', 0.01);
    const direct = computeCapTable({ ...oneNote, round: { preMoney: 20_000_000, investment: 2_000_000, closeDate: '2026-07-01' } });
    expect(r.scenarios[0]!.shares).toBe(direct.noteConversions[0]!.shares);
  });

  it('warns when the note matured before the round closes', () => {
    const late: CapTableInput = {
      holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
      notes: [{ id: 'n1', investor: 'Ann', principal: 500_000, issueDate: '2025-01-01', maturityDate: '2025-12-01', cap: 10_000_000 }],
      round: { preMoney: 20_000_000, investment: 2_000_000, closeDate: '2026-01-01' },
    };
    const r = safeScenarios(late, { preMoneys: [20_000_000] });
    expect(r.notes.some((n) => n.includes("maturity date (2025-12-01) is before the round closes (2026-01-01)"))).toBe(true);
  });
});

describe('selecting one saved SAFE or note', () => {
  const both: CapTableInput = {
    holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
    safes: [{ id: 's1', investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
    notes: [{ id: 'n1', investor: 'Ann', principal: 200_000, cap: 10_000_000 }],
  };

  it('defaults to the first SAFE, then the first note when there is no SAFE', () => {
    const first = safeScenarios(both);
    expect(first.instrument).toMatchObject({ source: 'saved', kind: 'safe', id: 's1', investor: 'Cedar' });
    const notesOnly = safeScenarios({ ...both, safes: [] });
    expect(notesOnly.instrument).toMatchObject({ source: 'saved', kind: 'note', id: 'n1', investor: 'Ann' });
  });

  it('selects by 0-based index (SAFEs first, then notes) or by id', () => {
    expect(safeScenarios(both, { index: 0 }).instrument).toMatchObject({ kind: 'safe', id: 's1' });
    expect(safeScenarios(both, { index: 1, preMoneys: [10_000_000] }).instrument).toMatchObject({ kind: 'note', id: 'n1' });
    expect(safeScenarios(both, { id: 's1' }).instrument).toMatchObject({ kind: 'safe', id: 's1' });
    expect(safeScenarios(both, { id: 'n1', preMoneys: [10_000_000] }).instrument).toMatchObject({ kind: 'note', id: 'n1' });
    // The note by index converts as the model does with the same saved SAFE also converting.
    const direct = computeCapTable({ ...both, round: { preMoney: 10_000_000, investment: 10_000_000 * 1e-12 } });
    const s = safeScenarios(both, { index: 1, preMoneys: [10_000_000] }).scenarios[0]!;
    expect(s.shares).toBe(direct.noteConversions[0]!.shares);
    expect(s.ownershipPct).toBe(direct.noteConversions[0]!.pctAfter);
  });

  it('uses the list default ids for saved rows that have none', () => {
    const noIds: CapTableInput = {
      holders: [{ name: 'Maya', kind: 'founder', shares: 9_000_000 }],
      safes: [{ investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
      notes: [{ investor: 'Ann', principal: 200_000, cap: 10_000_000 }],
    };
    expect(safeScenarios(noIds, { id: 'safe-1' }).instrument).toMatchObject({ kind: 'safe', investor: 'Cedar' });
    expect(safeScenarios(noIds, { id: 'note-1', preMoneys: [10_000_000] }).instrument).toMatchObject({ kind: 'note', investor: 'Ann' });
  });

  it('refuses a bad selection with a clear message', () => {
    expect(err(() => safeScenarios(both, { id: 'nope' }))).toBe('No SAFE or note with id "nope" on the saved cap table. Saved: s1 (safe), n1 (note).');
    expect(err(() => safeScenarios(both, { index: 2 }))).toBe('index 2 is out of range: the saved cap table has 1 SAFE and 1 note (index 0 to 1).');
    expect(err(() => safeScenarios(both, { index: -1 }))).toBe('index must be a whole number from 0 up; got -1.');
    expect(err(() => safeScenarios(both, { index: 0.5 }))).toBe('index must be a whole number from 0 up; got 0.5.');
    expect(err(() => safeScenarios(both, { id: 's1', index: 0 }))).toBe('Give id or index, not both.');
    expect(err(() => safeScenarios(both, { id: 's1', hypothetical: { type: 'note', amount: 100_000, cap: 1_000_000 } }))).toBe(
      'Give either a saved SAFE or note (id or index) or a hypothetical (type, amount, ...), not both.',
    );
    expect(err(() => safeScenarios(both, { id: ' ' }))).toBe('id must not be blank.');
    // A SAFE and a note sharing an id are refused: index tells them apart.
    const clash: CapTableInput = { ...both, notes: [{ id: 's1', investor: 'Ann', principal: 200_000, cap: 10_000_000 }] };
    expect(err(() => safeScenarios(clash, { id: 's1' }))).toContain('Both a SAFE and a note use id "s1"');
    expect(safeScenarios(clash, { index: 1, preMoneys: [10_000_000] }).instrument).toMatchObject({ kind: 'note' });
  });
});

describe('a hypothetical instrument given inline', () => {
  const base: CapTableInput = { holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }] };

  it('models a post-money SAFE added to the cap table and equals the model', () => {
    const res = safeScenarios(base, {
      hypothetical: { type: 'safe post-money', amount: 500_000, cap: 8_000_000, discountPct: 20 },
      preMoneys: [4_000_000, 12_000_000, 20_000_000],
    });
    expect(res.instrument).toEqual({
      source: 'hypothetical',
      kind: 'safe',
      type: 'safe post-money',
      id: null,
      investor: 'Hypothetical post-money SAFE',
      amount: 500_000,
      cap: 8_000_000,
      discountPct: 20,
    });
    expect(res.notes[0]).toBe('The hypothetical safe post-money is added alongside any saved SAFEs and notes; nothing is saved.');
    expect(res.scenarios.map((s) => s.binding)).toEqual(['discount', 'cap', 'cap']);
    // $4M pre: round 0.375, discount 0.30 binds (below the cap price); shares 500K/0.30 = 1,666,666.67.
    near(res.scenarios[0]!.conversionPrice, 0.3, 'discount price at $4M', 1e-6);
    near(res.scenarios[0]!.shares, 1_666_666.67, 'shares at $4M', 0.02);
    // $12M pre: cap binds at 8M / C, C = 9M + C/16, so C = 9.6M and cap price = 0.833333; shares 600,000.
    near(res.scenarios[1]!.conversionPrice, 8_000_000 / 9_600_000, 'cap price at $12M', 1e-9);
    near(res.scenarios[1]!.shares, 600_000, 'shares at $12M', 0.02);
    for (const s of res.scenarios) {
      const direct = computeCapTable({
        ...base,
        safes: [{ investor: 'Hypothetical post-money SAFE', amount: 500_000, kind: 'post-money', cap: 8_000_000, discountPct: 20 }],
        round: { preMoney: s.preMoney, investment: s.preMoney * 1e-12 },
      });
      expect(s.pricePerShare).toBe(direct.pricePerShare);
      expect(s.conversionPrice).toBe(direct.safeConversions[0]!.price);
      expect(s.shares).toBe(direct.safeConversions[0]!.shares);
      expect(s.ownershipPct).toBe(direct.safeConversions[0]!.pctAfter);
      expect(s.binding).toBe(direct.safeConversions[0]!.basis);
    }
  });

  it('models a hypothetical pre-money SAFE', () => {
    const res = safeScenarios(base, { hypothetical: { type: 'safe pre-money', amount: 500_000, cap: 8_000_000 }, preMoneys: [16_000_000] });
    expect(res.instrument).toMatchObject({ type: 'safe pre-money', kind: 'safe', investor: 'Hypothetical pre-money SAFE' });
    near(res.scenarios[0]!.conversionPrice, 8_000_000 / 9_000_000, 'cap price', 1e-9);
    near(res.scenarios[0]!.shares, 562_500, 'shares', 0.02);
  });

  it('models a hypothetical note with interest to closeDate and adds it alongside saved instruments', () => {
    const withSaved: CapTableInput = {
      ...base,
      safes: [{ id: 's1', investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
    };
    const res = safeScenarios(withSaved, {
      hypothetical: { type: 'note', amount: 200_000, cap: 10_000_000, interestRatePct: 8, issueDate: '2025-06-01' },
      preMoneys: [10_000_000],
      closeDate: '2026-06-01',
    });
    expect(res.instrument).toMatchObject({
      source: 'hypothetical',
      kind: 'note',
      type: 'note',
      id: null,
      investor: 'Hypothetical note',
      amount: 200_000,
      interestRatePct: 8,
      issueDate: '2025-06-01',
      closeDate: '2026-06-01',
      // 2025-06-01 to 2026-06-01 = 365 days: 200,000 x 8% = $16,000; $216,000 converts.
      interest: 16_000,
      convertingAmount: 216_000,
    });
    const direct = computeCapTable({
      ...withSaved,
      notes: [{ investor: 'Hypothetical note', principal: 200_000, interestRatePct: 8, issueDate: '2025-06-01', cap: 10_000_000 }],
      round: { preMoney: 10_000_000, investment: 10_000_000 * 1e-12, closeDate: '2026-06-01' },
    });
    const s = res.scenarios[0]!;
    expect(s.pricePerShare).toBe(direct.pricePerShare);
    expect(s.conversionPrice).toBe(direct.noteConversions[0]!.price);
    expect(s.shares).toBe(direct.noteConversions[0]!.shares);
    expect(s.ownershipPct).toBe(direct.noteConversions[0]!.pctAfter);
    near(s.ownershipPct, 2.16, 'hypothetical note ownership', 1e-4);
  });

  it('refuses bad hypothetical terms with a clear message', () => {
    const h = (hypothetical: any) => err(() => safeScenarios(base, { hypothetical }));
    expect(h({ type: 'safe', amount: 1 })).toBe('type must be one of safe post-money, safe pre-money, note; got "safe".');
    expect(h({ type: 'note', amount: 0 })).toBe('amount must be a positive number (more than 0 and finite); got 0.');
    expect(h({ type: 'note', amount: 1000, cap: -1 })).toBe('cap must be 0 or more (0 = uncapped); got -1.');
    expect(h({ type: 'note', amount: 1000, discountPct: 91 })).toBe('discountPct must be from 0 to 90 (percent); got 91.');
    expect(h({ type: 'note', amount: 1000, interestRatePct: 101 })).toBe('interestRatePct must be from 0 to 100 (percent); got 101.');
    expect(h({ type: 'safe post-money', amount: 1000, cap: 2_000_000, interestRatePct: 8 })).toBe('interestRatePct only applies to a note (type "note").');
    expect(h({ type: 'note', amount: 1000, cap: 2_000_000, issueDate: '2026-02-30' })).toContain('issueDate must be a real YYYY-MM-DD calendar date');
    expect(h({ type: 'note', amount: 1000, cap: 2_000_000, issueDate: '2025-06-01', maturityDate: '2025-01-01' })).toBe('maturityDate (2025-01-01) is before issueDate (2025-06-01).');
    expect(h({ type: 'note', amount: 1000, cap: 2_000_000, maturityDate: '2200-01-01' })).toBe('maturityDate must be from 1970-01-01 to 2100-12-31; got 2200-01-01.');
  });
});

describe('investments, valuations and errors', () => {
  it('uses an explicit investment for a plain round with no option pool top-up', () => {
    const res = safeScenarios(sample, { preMoneys: [24_000_000], investment: 10_000_000 });
    const direct = computeCapTable({ ...sample, round: { preMoney: 24_000_000, investment: 10_000_000 } });
    const s = res.scenarios[0]!;
    expect(s.pricePerShare).toBe(direct.pricePerShare);
    expect(s.conversionPrice).toBe(direct.safeConversions[0]!.price);
    expect(s.shares).toBe(direct.safeConversions[0]!.shares);
    expect(s.ownershipPct).toBe(direct.safeConversions[0]!.pctAfter);
    expect(res.notes[0]).toBe("Each valuation is a priced round on the saved cap table with $10M of new money and no option pool top-up (the saved round is replaced).");
    // Different from reusing the saved $6M round with its 10% pool.
    expect(s.ownershipPct).not.toBe(computeCapTable(sample).safeConversions[0]!.pctAfter);
  });

  it('reuses the saved round even when there are no SAFEs or notes to convert... with the selected hypothetical', () => {
    const onlyRound: CapTableInput = { holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }], round: { preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10 } };
    const res = safeScenarios(onlyRound, { hypothetical: { type: 'safe post-money', amount: 500_000, cap: 8_000_000 }, preMoneys: [8_000_000] });
    const direct = computeCapTable({ ...onlyRound, safes: [{ investor: 'Hypothetical post-money SAFE', amount: 500_000, kind: 'post-money', cap: 8_000_000 }], round: { ...onlyRound.round!, preMoney: 8_000_000 } });
    expect(res.scenarios[0]!.shares).toBe(direct.safeConversions[0]!.shares);
    expect(res.scenarios[0]!.ownershipPct).toBe(direct.safeConversions[0]!.pctAfter);
    expect(res.notes.some((n) => n.includes('the same $2M investment, its option pool terms apply'))).toBe(true);
  });

  it('leaves later rounds and offers out', () => {
    const withLater: CapTableInput = {
      ...oneSafe,
      laterRounds: [{ name: 'Series B', preMoney: 50_000_000, investment: 10_000_000 }],
    };
    const res = safeScenarios(withLater, { preMoneys: [8_000_000] });
    expect(res.notes[res.notes.length - 1]).toBe('Later rounds and offers are left out: each scenario is the next priced round on the cap table.');
    expect(res.scenarios[0]!.shares).toBe(safeScenarios(oneSafe, { preMoneys: [8_000_000] }).scenarios[0]!.shares);
  });

  it('refuses bad preMoneys, investment and closeDate with clear messages', () => {
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [] }))).toBe('Pass at least one pre-money valuation (1 to 10 positive numbers).');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: new Array(11).fill(8_000_000) }))).toBe('At most 10 pre-money valuations can be compared at once (got 11).');
    expect(MAX_SAFE_SCENARIO_PREMONEYS).toBe(10);
    expect(safeScenarios(oneSafe, { preMoneys: new Array(10).fill(8_000_000) }).scenarios).toHaveLength(10);
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [8_000_000, 0] }))).toBe('preMoneys[1] must be a positive number (more than 0 and finite); got 0.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [-1] }))).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got -1.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [NaN] }))).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got NaN.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [Infinity] }))).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got Infinity.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: ['1000' as any] }))).toBe('preMoneys[0] must be a positive number (more than 0 and finite); got 1000.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: '1000' as any }))).toBe('preMoneys must be a list of 1 to 10 positive numbers.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [8_000_000], investment: 0 }))).toBe('investment must be a positive number (more than 0 and finite); got 0.');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [8_000_000], closeDate: '2026-02-30' }))).toBe('closeDate must be a real YYYY-MM-DD calendar date; got "2026-02-30".');
    expect(err(() => safeScenarios(oneSafe, { preMoneys: [8_000_000], closeDate: '1899-01-01' }))).toBe('closeDate must be from 1970-01-01 to 2100-12-31; got 1899-01-01.');
  });

  it('needs preMoneys when the instrument has no cap to build the default range around', () => {
    const uncapped: CapTableInput = {
      holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }],
      safes: [{ id: 'u1', investor: 'Uncapped', amount: 500_000, kind: 'post-money', discountPct: 20 }],
      round: { preMoney: 10_000_000, investment: 2_000_000 },
    };
    expect(err(() => safeScenarios(uncapped))).toBe('Pass preMoneys: this SAFE has no valuation cap to build the default 0.5x / 0.75x / 1x / 1.5x / 2x range around.');
    const withVals = safeScenarios(uncapped, { preMoneys: [10_000_000, 20_000_000] });
    expect(withVals.instrument!.cap).toBeNull();
    expect(withVals.scenarios[0]!.binding).toBe('discount');
    const uncappedNote: CapTableInput = { holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 9_000_000 }], notes: [{ id: 'n1', investor: 'Ann', principal: 100_000 }] };
    expect(err(() => safeScenarios(uncappedNote))).toBe('Pass preMoneys: this note has no valuation cap to build the default 0.5x / 0.75x / 1x / 1.5x / 2x range around.');
  });

  it('explains an empty cap table and a cap table with no SAFE or note', () => {
    const empty = safeScenarios({} as CapTableInput, {});
    expect(empty.instrument).toBeNull();
    expect(empty.scenarios).toEqual([]);
    expect(empty.notes).toEqual([
      'The cap table is empty: no holders, SAFEs or notes. Add holders and a SAFE or note in cap_table_modeler first, or pass a hypothetical (type, amount, cap).',
    ]);
    const holdersOnly = safeScenarios({ holders: [{ name: 'Maya', kind: 'founder', shares: 1_000_000 }] }, {});
    expect(holdersOnly.instrument).toBeNull();
    expect(holdersOnly.notes[0]).toContain('No SAFE or convertible note on the saved cap table.');
    // A SAFE with no holders cannot be priced: a clear error, not a silent zero.
    expect(err(() => safeScenarios({ holders: [], safes: [{ investor: 'Cedar', amount: 500_000, kind: 'post-money', cap: 8_000_000 }] }, {}))).toContain('Cannot price a round at $4M pre-money: The cap table needs at least one holder with shares.');
  });

  it('becomes a clear error when the model cannot price a pre-money', () => {
    const heavy: CapTableInput = {
      holders: [{ id: 'f1', name: 'Maya', kind: 'founder', shares: 1_000_000 }],
      safes: [{ id: 'h1', investor: 'Heavy', amount: 9_600_000, kind: 'post-money', cap: 10_000_000 }],
    };
    expect(err(() => safeScenarios(heavy, { preMoneys: [1_000_000] }))).toContain('Cannot price a round at $1M pre-money: Post-money SAFEs would convert into 95% or more of the company.');
  });

  it('uses the workspace currency in the notes and does not mutate the input', () => {
    const snapshot = JSON.parse(JSON.stringify(oneNote));
    const res = safeScenarios({ ...oneNote, currency: 'EUR' }, { preMoneys: [20_000_000], currency: 'EUR' });
    expect(res.notes.some((n) => n.includes('€500K at 10% simple from 2025-01-01 to 2026-01-01 is €50K (365 days); €550K converts.'))).toBe(true);
    expect(res.notes[0]).toContain('€2M investment');
    expect(oneNote).toEqual(snapshot);
  });
});
