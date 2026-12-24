/**
 * Cap table audit (2026-12-24, round 37): a read-only health check of the saved cap table. Every check fires on
 * a fixture that breaks it and stays quiet on the clean one; the numbers come from `computeCapTable` (no
 * separate math). The clean fixture is hand-checked below: 6,000,000 + 4,000,000 shares, a 1,000,000 unissued
 * pool and a $2.5M seed at $10M pre: price 10M / 11M = 0.9090909, new shares 2,750,000, total after 13,750,000,
 * pool 1,000,000 / 13,750,000 = 7.2727% (above the 1% floor).
 */
import { describe, expect, it } from 'vitest';
import {
  AUDIT_PCT_TOLERANCE,
  POOL_FLOOR_PCT,
  auditCapTable,
  auditModelTotals,
  auditRoundNumbers,
  isEmptyCapTable,
  type AuditFinding,
} from '../src/cap-table-audit';
import { computeCapTable, type CapTableInput, type Holder, type PricedRound } from '../src/captable';

const AS_OF = '2026-12-24';

const clean: CapTableInput = {
  holders: [
    { name: 'Maya Chen', kind: 'founder', shares: 6_000_000 },
    { name: 'Jonas Park', kind: 'founder', shares: 4_000_000 },
  ],
  optionPoolAvailable: 1_000_000,
  round: { name: 'Seed', investor: 'Harbor Ventures', preMoney: 10_000_000, investment: 2_500_000 },
};

const audit = (capTable: CapTableInput, opts: { asOf?: string; poolFloorPct?: number; currency?: string } = {}) =>
  auditCapTable(
    { company: { currency: opts.currency ?? 'USD' }, capTable },
    { asOf: opts.asOf ?? AS_OF, ...(opts.poolFloorPct !== undefined ? { poolFloorPct: opts.poolFloorPct } : {}) },
  );
const codes = (findings: AuditFinding[]): string[] => findings.map((f) => f.code);
const only = (findings: AuditFinding[], code: string): AuditFinding => {
  const hit = findings.filter((f) => f.code === code);
  expect(hit).toHaveLength(1);
  return hit[0]!;
};

describe('a clean cap table', () => {
  it('has no findings, ok true and zero counts', () => {
    const a = audit(clean);
    expect(a.ok).toBe(true);
    expect(a.empty).toBe(false);
    expect(a.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(a.findings).toEqual([]);
  });

  it('is the hand-checked clean fixture (the round and the pool really are in order)', () => {
    const r = computeCapTable(clean);
    expect(r.totalBefore).toBe(11_000_000);
    expect(r.totalAfter).toBeCloseTo(13_750_000, 6);
    expect(r.newInvestorShares).toBeCloseTo(2_750_000, 6);
    const pool = r.rows.find((row) => row.kind === 'pool')!;
    expect(pool.pctAfter).toBeCloseTo((1_000_000 / 13_750_000) * 100, 9);
    expect(pool.pctAfter).toBeGreaterThan(POOL_FLOOR_PCT);
  });

  it('defaults asOf to today without throwing', () => {
    const a = auditCapTable({ company: { currency: 'USD' }, capTable: clean });
    expect(a.ok).toBe(true);
    expect(a.findings).toEqual([]);
  });
});

describe('an empty cap table', () => {
  it('is reported as empty with ok true and no findings', () => {
    const a = auditCapTable({ company: { currency: 'USD' }, capTable: { holders: [] } }, { asOf: AS_OF });
    expect(a).toEqual({ ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [], empty: true });
  });

  it('treats a zero-share holder or a lone round as something to audit, not empty', () => {
    expect(isEmptyCapTable({ holders: [] })).toBe(true);
    expect(isEmptyCapTable({ holders: [{ name: 'Ghost', shares: 0 }] })).toBe(false);
    expect(isEmptyCapTable({ holders: [], round: { preMoney: 10_000_000, investment: 2_000_000 } })).toBe(false);
    expect(isEmptyCapTable({ holders: [], safes: [{ investor: 'Northwind', amount: 500_000 }] })).toBe(false);
    expect(isEmptyCapTable(null)).toBe(true);
    // Only a zero-share holder: the zero-share error, and the model cannot price a cap table with no shares.
    const a = audit({ holders: [{ name: 'Ghost', kind: 'founder', shares: 0 }] });
    expect(a.empty).toBe(false);
    expect(codes(a.findings)).toEqual(['holder_zero_shares', 'model_error']);
    expect(a.ok).toBe(false);
  });
});

describe('holders: zero, negative or invalid shares and duplicate names', () => {
  it('flags a holder with 0 shares as an error (the model leaves it out)', () => {
    const a = audit({ ...clean, holders: [...clean.holders, { name: 'Ghost', kind: 'founder' as const, shares: 0 }] });
    const f = only(a.findings, 'holder_zero_shares');
    expect(f).toMatchObject({ severity: 'error', holder: 'Ghost', field: 'shares' });
    expect(f.message).toContain('Ghost has 0 shares');
    expect(a.counts).toEqual({ error: 1, warning: 0, info: 0 });
    expect(a.ok).toBe(false);
  });

  it('flags negative shares as an error', () => {
    const a = audit({ ...clean, holders: [...clean.holders, { name: 'Ghost', kind: 'founder', shares: -100 }] });
    const f = only(a.findings, 'holder_negative_shares');
    expect(f).toMatchObject({ severity: 'error', holder: 'Ghost', field: 'shares' });
    expect(f.message).toBe('Ghost has -100 shares: share counts cannot be negative.');
    expect(codes(a.findings)).not.toContain('holder_zero_shares');
  });

  it('flags a non-numeric share count as an error', () => {
    const bad = { ...clean, holders: [...clean.holders, { name: 'Ghost', kind: 'founder' as const, shares: 'lots' as unknown as number }] };
    const f = only(audit(bad).findings, 'holder_invalid_shares');
    expect(f).toMatchObject({ severity: 'error', holder: 'Ghost', field: 'shares' });
    expect(f.message).toContain('Ghost');
  });

  it('flags duplicate holder names (case and spaces ignored) as info', () => {
    const a = audit({ ...clean, holders: [...clean.holders, { name: ' maya chen ', kind: 'founder', shares: 1_000_000 }] });
    expect(codes(a.findings)).toEqual(['duplicate_holder_name']);
    expect(a.findings[0]).toMatchObject({ severity: 'info', holder: 'Maya Chen', field: 'name' });
    expect(a.findings[0]!.message).toContain('"Maya Chen" (2 rows)');
    expect(a.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(a.ok).toBe(true);
  });

  it('does not flag distinct names', () => {
    expect(audit(clean).findings.filter((f) => f.code === 'duplicate_holder_name')).toEqual([]);
  });
});

describe('optionsGranted against the sum of the option grants', () => {
  const grant = { holder: 'Alice', shares: 300_000, strikePrice: 0.5 };

  it('flags a stored optionsGranted total that differs from the sum of the grants', () => {
    const a = audit({ ...clean, optionsGranted: 500_000, optionGrants: [grant] });
    const f = only(a.findings, 'options_total_mismatch');
    expect(f).toMatchObject({ severity: 'error', field: 'optionsGranted' });
    expect(f.holder).toBeUndefined();
    expect(f.message).toContain('optionsGranted is 500,000 shares, but the option grants total 300,000');
    expect(a.counts).toEqual({ error: 1, warning: 0, info: 1 }); // plus Alice's fully vested info
    expect(a.ok).toBe(false);
  });

  it('stays quiet when optionsGranted matches the grants', () => {
    const a = audit({ ...clean, optionsGranted: 300_000, optionGrants: [grant] });
    expect(codes(a.findings)).toEqual(['option_fully_vested']);
  });

  it('stays quiet when only the plain optionsGranted total is stored (no grants list)', () => {
    const a = audit({ ...clean, optionsGranted: 600_000 });
    expect(a.findings).toEqual([]);
  });
});

describe('the priced round: pool target, invalid round and reconciliation', () => {
  it('warns when the existing pool already exceeds the round target, so no top-up is added', () => {
    // $2M at $10M pre: post-money $12M; a 10% target is 1,200,000 shares, but the pool already holds 2,000,000.
    const capTable: CapTableInput = {
      holders: [{ name: 'Maya', kind: 'founder', shares: 8_000_000 }],
      optionPoolAvailable: 2_000_000,
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    const a = audit(capTable);
    const f = only(a.findings, 'round_pool_target_unmet');
    expect(f).toMatchObject({ severity: 'warning', field: 'targetPoolPct' });
    expect(f.message).toContain('10% unissued option pool target is not reached');
    expect(f.message).toContain('16.7% of post-money fully diluted');
    expect(f.message).toContain('2,000,000 shares');
    expect(a.counts).toEqual({ error: 0, warning: 1, info: 0 });
    expect(a.ok).toBe(true);
    const r = computeCapTable(capTable);
    expect(r.poolTopUp).toBe(0);
    expect(r.rows.find((row) => row.kind === 'pool')!.pctAfter).toBeCloseTo((2_000_000 / 12_000_000) * 100, 9);
  });

  it('names poolTopUp.percentOfPost when that form of the target is used', () => {
    const a = audit({
      holders: [{ name: 'Maya', kind: 'founder', shares: 8_000_000 }],
      optionPoolAvailable: 2_000_000,
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, poolTopUp: { percentOfPost: 10 } },
    });
    expect(only(a.findings, 'round_pool_target_unmet').field).toBe('poolTopUp.percentOfPost');
  });

  it('stays quiet when the round tops the pool up to its target', () => {
    // postFD = 1.2 x (8M + topUp) and topUp = 0.1 postFD - 0: topUp = 1,090,909.09, postFD = 10,909,090.91, pool 10%.
    const capTable: CapTableInput = {
      holders: [{ name: 'Maya', kind: 'founder', shares: 8_000_000 }],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    const r = computeCapTable(capTable);
    expect(r.poolTopUp).toBeCloseTo(1_090_909.09, 2);
    expect(r.rows.find((row) => row.kind === 'pool')!.pctAfter).toBeCloseTo(10, 9);
    const a = audit(capTable);
    expect(a.findings).toEqual([]);
  });

  it('flags a saved round the model ignores (pre-money or investment not above 0)', () => {
    const noPre = audit({ ...clean, round: { name: 'Seed', preMoney: 0, investment: 2_500_000 } });
    expect(only(noPre.findings, 'round_invalid')).toMatchObject({ severity: 'error', field: 'round.preMoney' });
    const noInv = audit({ ...clean, round: { name: 'Seed', preMoney: 10_000_000, investment: 0 } });
    expect(only(noInv.findings, 'round_invalid')).toMatchObject({ severity: 'error', field: 'round.investment' });
    const neither = audit({ ...clean, round: { name: 'Seed', preMoney: 0, investment: 0 } });
    expect(noPre.ok).toBe(false);
    expect(codes(neither.findings).filter((c) => c === 'round_invalid')).toHaveLength(2);
  });

  it('reconciles a clean round with no findings', () => {
    const r = computeCapTable(clean);
    expect(auditRoundNumbers(r, clean.round!)).toEqual([]);
    expect(codes(audit(clean).findings)).not.toContain('round_reconciliation');
  });

  it('flags new investor shares that do not reconcile with the pre/post money', () => {
    const r = computeCapTable(clean);
    // postMoney = preMoney + investment; newInvestorShares / totalAfter = investment / postMoney.
    const post = auditRoundNumbers({ ...r, postMoney: r.postMoney! + 1000 }, clean.round!);
    expect(post).toHaveLength(2);
    expect(post.every((f) => f.code === 'round_reconciliation' && f.severity === 'error' && f.field === 'round.investment')).toBe(true);
    expect(post[0]!.message).toContain('post-money');
    expect(post[1]!.message).toContain('the new shares are 20% of post-money fully diluted, not investment / post-money (19.9984%)');
    // newInvestorShares = investment / price, and the new-investor + pro-rata rows sum to it.
    const shares = auditRoundNumbers({ ...r, newInvestorShares: r.newInvestorShares + 1000 }, clean.round!);
    expect(shares.map((f) => f.field)).toEqual(expect.arrayContaining(['round.preMoney', 'round.investment', 'round']));
    expect(shares.every((f) => f.code === 'round_reconciliation' && f.severity === 'error')).toBe(true);
    expect(shares.map((f) => f.message).join('\n')).toContain('new investor shares (2,751,000) are not investment over price per share (2,750,000)');
  });

  it('flags a pool that misses its percent target after a top-up', () => {
    const capTable: CapTableInput = {
      holders: [{ name: 'Maya', kind: 'founder', shares: 8_000_000 }],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    const r = computeCapTable(capTable);
    const tampered = { ...r, rows: r.rows.map((row) => (row.kind === 'pool' ? { ...row, pctAfter: 5 } : row)) };
    const f = auditRoundNumbers(tampered, capTable.round!);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'error', code: 'round_reconciliation', field: 'targetPoolPct' });
    expect(f[0]!.message).toContain('5%');
    expect(f[0]!.message).toContain('10% target');
  });

  it('flags a fixed poolTopUp.shares that the model did not apply', () => {
    const round: PricedRound = { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000, poolTopUp: { shares: 500_000 } };
    const r = computeCapTable({ ...clean, round });
    expect(r.poolTopUp).toBe(500_000);
    const f = auditRoundNumbers({ ...r, poolTopUp: 400_000 }, round);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: 'round_reconciliation', field: 'poolTopUp.shares' });
    expect(f[0]!.message).toContain('400,000');
    expect(f[0]!.message).toContain('500,000');
  });
});

describe('option grants: strike above the round price, fully vested, exercise not merged', () => {
  // $2.5M at $10M pre, holders 8.8M + the 200,000 grant + pool 1M = 10M pre-money fully diluted: $1.00 a share.
  const base = (grants: CapTableInput['optionGrants'], holders: Holder[] = [{ name: 'Maya Chen', kind: 'founder', shares: 8_800_000 }]): CapTableInput => ({
    holders,
    optionPoolAvailable: 1_000_000,
    optionGrants: grants,
    round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
  });
  const alice: Holder[] = [
    { name: 'Maya Chen', kind: 'founder', shares: 8_800_000 },
    { name: 'Alice', kind: 'employee', shares: 100_000 },
  ];

  it('warns when a grant strike is above the current round price', () => {
    const a = audit(base([{ holder: 'Alice', shares: 200_000, strikePrice: 5 }]));
    const f = only(a.findings, 'option_strike_above_round');
    expect(f).toMatchObject({ severity: 'warning', holder: 'Alice', field: 'strikePrice' });
    expect(f.message).toContain('USD 5.0000');
    expect(f.message).toContain('USD 1.0000');
    expect(f.message).toContain('out of the money');
    expect(a.counts).toEqual({ error: 0, warning: 1, info: 1 }); // plus fully vested
    expect(a.ok).toBe(true);
  });

  it('stays quiet at or below the round price (equal is not above)', () => {
    expect(codes(audit(base([{ holder: 'Alice', shares: 200_000, strikePrice: 1 }])).findings)).toEqual(['option_fully_vested']);
    expect(codes(audit(base([{ holder: 'Alice', shares: 200_000, strikePrice: 0.1 }])).findings)).toEqual(['option_fully_vested']);
  });

  it('flags a grant with no vesting as already fully vested (info)', () => {
    const a = audit(base([{ holder: 'Alice', shares: 200_000, strikePrice: 0.1 }]));
    const f = only(a.findings, 'option_fully_vested');
    expect(f).toMatchObject({ severity: 'info', holder: 'Alice', field: 'optionGrants' });
    expect(f.message).toContain('all 200,000 options are vested (no vesting schedule)');
  });

  it('measures vesting at asOf: a 48-month grant with a 12-month cliff is not fully vested at 12 months, and is at 48', () => {
    // Granted 2025-01-01, 100,000 options, 48 months, 12-month cliff: 25,000 vested at 2026-01-01, all at 2029-01-01.
    const grants = [{ holder: 'Bob', shares: 100_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }];
    const capTable: CapTableInput = {
      holders: [{ name: 'Maya Chen', kind: 'founder', shares: 9_000_000 }],
      optionPoolAvailable: 1_000_000,
      optionGrants: grants,
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
    };
    const before = audit(capTable, { asOf: '2026-01-01' });
    expect(before.findings).toEqual([]);
    const after = audit(capTable, { asOf: '2029-01-01' });
    const f = only(after.findings, 'option_fully_vested');
    expect(f).toMatchObject({ severity: 'info', holder: 'Bob' });
    expect(f.message).toContain('48-month vesting from 2025-01-01, measured at 2029-01-01');
  });

  it('warns when exercised shares are a separate row from a holder of the same name in the holdings list', () => {
    const a = audit(base([{ holder: 'Alice', shares: 200_000, strikePrice: 0.1, exercised: 50_000 }], alice));
    const f = only(a.findings, 'option_exercise_not_in_holdings');
    expect(f).toMatchObject({ severity: 'warning', holder: 'Alice', field: 'exercised' });
    expect(f.message).toContain('50,000 exercised options are a separate common row');
    expect(f.message).toContain('not part of the 100,000 shares');
    expect(codes(a.findings)).toEqual(['option_exercise_not_in_holdings', 'option_fully_vested']);
  });

  it('does not warn when the exercising holder has no row in the holdings list (the model creates one)', () => {
    const a = audit(base([{ holder: 'Bob', shares: 200_000, strikePrice: 0.1, exercised: 50_000 }]));
    expect(codes(a.findings)).toEqual(['option_fully_vested']);
  });

  it('reports a grant that exercises more than it vests as a model error, still auditing raw problems', () => {
    const a = audit(
      base([{ holder: 'Alice', shares: 200_000, strikePrice: 0.1, exercised: 100_000, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }], alice),
      { asOf: '2025-06-01' },
    );
    expect(codes(a.findings)).toEqual(['model_error', 'option_exercise_not_in_holdings']);
    expect(only(a.findings, 'model_error').message).toContain('cannot exercise 100,000 options');
    expect(a.ok).toBe(false);
  });
});

describe('SAFEs and notes: cap below the pre-money, cap and discount both set, maturity', () => {
  const round = { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 };
  const base = (extra: Partial<CapTableInput>): CapTableInput => ({
    holders: [{ name: 'Maya Chen', kind: 'founder', shares: 9_000_000 }],
    optionPoolAvailable: 1_000_000,
    round,
    ...extra,
  });

  it('flags a post-money SAFE cap below the current pre-money (info)', () => {
    const a = audit(base({ safes: [{ investor: 'Northwind', amount: 500_000, kind: 'post-money', cap: 4_000_000 }] }));
    const f = only(a.findings, 'cap_below_premoney');
    expect(f).toMatchObject({ severity: 'info', holder: 'Northwind', field: 'cap' });
    expect(f.message).toBe(
      "Northwind: the post-money SAFE cap ($4M) is below the Seed pre-money ($10M); it converts at its cap, at a price below the round's.",
    );
    expect(a.ok).toBe(true);
  });

  it('flags a pre-money SAFE cap and a note cap below the current pre-money too', () => {
    const a = audit(
      base({
        safes: [{ investor: 'PreAngels', amount: 500_000, kind: 'pre-money', cap: 6_000_000 }],
        notes: [{ investor: 'Ann', principal: 250_000, cap: 3_000_000, issueDate: '2026-01-01', maturityDate: '2027-06-30' }],
      }),
    );
    const found = a.findings.filter((f) => f.code === 'cap_below_premoney');
    expect(found.map((f) => f.holder).sort()).toEqual(['Ann', 'PreAngels']);
    expect(found.find((f) => f.holder === 'PreAngels')!.message).toContain('the pre-money SAFE cap ($6M)');
    expect(found.find((f) => f.holder === 'Ann')!.message).toContain("the note's valuation cap ($3M)");
  });

  it('stays quiet when a cap is at or above the current pre-money', () => {
    expect(audit(base({ safes: [{ investor: 'High', amount: 500_000, cap: 10_000_000 }] })).findings).toEqual([]);
    expect(audit(base({ safes: [{ investor: 'Higher', amount: 500_000, cap: 20_000_000 }] })).findings).toEqual([]);
  });

  it('flags a cap and a discount both set (info) and says which gives the lower price', () => {
    // Cap $4M vs $10M pre: cap price 4M / 10,285,714 = 0.3889; discount price 0.9722 x 0.8 = 0.7778 -> the cap wins.
    const capWins = audit(base({ safes: [{ investor: 'Northwind', amount: 500_000, cap: 4_000_000, discountPct: 20 }] }));
    const f = only(capWins.findings, 'cap_and_discount_both_set');
    expect(f).toMatchObject({ severity: 'info', holder: 'Northwind', field: 'cap' });
    expect(f.message).toContain('both a valuation cap ($4M) and a 20% discount are set on this SAFE');
    expect(f.message).toContain('The cap gives the lower price here.');
    // Cap $100M, 50% discount: the discount price is half the round price, below the cap price -> the discount wins.
    const discWins = audit(base({ safes: [{ investor: 'BigCap', amount: 500_000, cap: 100_000_000, discountPct: 50 }] }));
    expect(only(discWins.findings, 'cap_and_discount_both_set').message).toContain('The discount gives the lower price here.');
  });

  it('does not flag a cap alone or a discount alone', () => {
    expect(codes(audit(base({ safes: [{ investor: 'CapOnly', amount: 500_000, cap: 20_000_000 }] })).findings)).toEqual([]);
    expect(codes(audit(base({ safes: [{ investor: 'DiscOnly', amount: 500_000, discountPct: 20 }] })).findings)).toEqual([]);
  });

  it('flags a note whose maturity date has passed as a warning (not on the maturity date itself)', () => {
    const capTable = base({
      notes: [{ investor: 'Ann', principal: 100_000, issueDate: '2025-01-01', maturityDate: '2026-06-30' }],
    });
    const before = audit(capTable, { asOf: '2026-01-01' });
    expect(before.findings).toEqual([]);
    const onDay = audit(capTable, { asOf: '2026-06-30' });
    expect(onDay.findings).toEqual([]);
    const after = audit(capTable, { asOf: '2026-07-01' });
    const f = only(after.findings, 'note_matured');
    expect(f).toMatchObject({ severity: 'warning', holder: 'Ann', field: 'maturityDate' });
    expect(f.message).toBe('Ann: the note matured on 2026-06-30 (before 2026-07-01); it is due or overdue.');
    expect(after.ok).toBe(true);
  });

  it('warns when the round closes after a note matures, even before the audit date', () => {
    const capTable = base({
      notes: [{ investor: 'Ann', principal: 100_000, issueDate: '2025-01-01', maturityDate: '2026-06-30' }],
      round: { ...round, closeDate: '2026-09-01' },
    });
    const a = audit(capTable, { asOf: '2026-01-01' });
    const f = only(a.findings, 'note_matured');
    expect(f).toMatchObject({ severity: 'warning', holder: 'Ann' });
    expect(f.message).toBe('Ann: the note matures on 2026-06-30, before the Seed closes (2026-09-01).');
  });

  it('reports a note maturing before its issue date as a model error, not a maturity warning', () => {
    const a = audit(base({ notes: [{ investor: 'Ann', principal: 100_000, issueDate: '2026-01-01', maturityDate: '2025-01-01' }] }));
    expect(codes(a.findings)).toEqual(['model_error']);
    expect(a.findings[0]!.message).toContain("maturity date (2025-01-01) is before its issue date (2026-01-01)");
  });
});

describe('the unissued option pool floor', () => {
  it('warns below 1% of fully diluted shares today (no round)', () => {
    const a = audit({ holders: [{ name: 'Maya', kind: 'founder', shares: 10_000_000 }], optionPoolAvailable: 50_000 });
    const f = only(a.findings, 'pool_below_floor');
    expect(f).toMatchObject({ severity: 'warning', field: 'optionPoolAvailable' });
    expect(f.message).toBe('The unissued option pool is 0.5% of fully diluted shares today (50,000 of 10,050,000): below the 1% floor.');
    expect(a.counts).toEqual({ error: 0, warning: 1, info: 0 });
    expect(a.ok).toBe(true);
  });

  it('warns with no pool at all', () => {
    const a = audit({ holders: [{ name: 'Maya', kind: 'founder', shares: 10_000_000 }] });
    expect(only(a.findings, 'pool_below_floor').message).toContain('0% of fully diluted shares today (0 of 10,000,000)');
  });

  it('stays quiet at exactly 1% and above', () => {
    expect(audit({ holders: [{ name: 'Maya', kind: 'founder', shares: 9_900_000 }], optionPoolAvailable: 100_000 }).findings).toEqual([]);
    expect(audit({ holders: [{ name: 'Maya', kind: 'founder', shares: 9_800_000 }], optionPoolAvailable: 200_000 }).findings).toEqual([]);
  });

  it('uses the post-round pool when a round is saved, and says so', () => {
    const capTable: CapTableInput = {
      holders: [{ name: 'Maya', kind: 'founder', shares: 10_000_000 }],
      optionPoolAvailable: 50_000,
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
    };
    const f = only(audit(capTable).findings, 'pool_below_floor');
    expect(f.message).toContain('after the Seed');
    expect(f.message).toContain('0.4%');
  });

  it('stays quiet when the round tops the pool up above the floor', () => {
    const capTable: CapTableInput = {
      holders: [{ name: 'Maya', kind: 'founder', shares: 8_000_000 }],
      round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    expect(audit(capTable).findings).toEqual([]);
  });

  it('honours a custom floor', () => {
    const capTable: CapTableInput = { holders: [{ name: 'Maya', kind: 'founder', shares: 9_800_000 }], optionPoolAvailable: 200_000 };
    expect(audit(capTable).findings).toEqual([]);
    expect(codes(audit(capTable, { poolFloorPct: 5 }).findings)).toEqual(['pool_below_floor']);
  });
});

describe("the model's own totals and ownership percentages", () => {
  const result = computeCapTable(clean);

  it('agrees on a clean result', () => {
    expect(auditModelTotals(result)).toEqual([]);
    expect(auditModelTotals(computeCapTable({ holders: [{ name: 'Maya', kind: 'founder', shares: 10_000_000 }], optionPoolAvailable: 1_000_000 }))).toEqual([]);
  });

  it('flags a fully diluted total that does not match the sum of the rows', () => {
    const before = auditModelTotals({ ...result, totalBefore: result.totalBefore + 1 });
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ severity: 'error', code: 'total_shares_mismatch', field: 'totalBefore' });
    expect(before[0]!.message).toContain('11,000,001 shares');
    expect(before[0]!.message).toContain('11,000,000 shares');
    const after = auditModelTotals({ ...result, totalAfter: result.totalAfter + 10 });
    expect(after[0]).toMatchObject({ severity: 'error', code: 'total_shares_mismatch', field: 'totalAfter' });
    expect(after[0]!.message).toContain('the model\'s own numbers disagree');
  });

  it('ignores differences within display rounding and flags real percentage disagreements', () => {
    expect(AUDIT_PCT_TOLERANCE).toBe(0.05);
    // Clean rows: Maya 6M/11M = 54.545454% before and 6M/13.75M = 43.636364% after; four rows sum to 100 each.
    const BEFORE = (6_000_000 / 11_000_000) * 100;
    const AFTER = (6_000_000 / 13_750_000) * 100;
    const withFirst = (pctBefore: number, pctAfter: number) => ({
      ...result,
      rows: result.rows.map((r, i) => (i === 0 ? { ...r, pctBefore, pctAfter } : r)),
    });
    // Moving one row by 0.04 (99.96 total) is display rounding, never a finding; 0.06 is not.
    expect(auditModelTotals(withFirst(BEFORE - 0.04, AFTER - 0.04))).toEqual([]);
    const off = auditModelTotals(withFirst(BEFORE - 0.06, AFTER));
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ severity: 'error', code: 'ownership_pct_sum', field: 'pctBefore' });
    expect(off[0]!.message).toContain('99.9% instead of 100%');
    const afterOff = auditModelTotals(withFirst(BEFORE, AFTER - 4.5));
    expect(afterOff).toHaveLength(1);
    expect(afterOff[0]).toMatchObject({ severity: 'error', code: 'ownership_pct_sum', field: 'pctAfter' });
    expect(afterOff[0]!.message).toContain('95.5% instead of 100%');
  });
});

describe('a cap table the model cannot price', () => {
  it('reports the model error as an error finding, not a throw', () => {
    const a = audit({
      holders: [{ name: 'Maya', kind: 'founder', shares: 1_000 }],
      optionPoolAvailable: 100,
      safes: [{ investor: 'Whale', amount: 1_000_000, cap: 1_000_000 }],
    });
    const f = only(a.findings, 'model_error');
    expect(f).toMatchObject({ severity: 'error', field: 'capTable' });
    expect(f.message).toContain('Post-money SAFEs would convert into 95% or more of the company');
    expect(a.ok).toBe(false);
    expect(a.counts).toEqual({ error: 1, warning: 0, info: 0 });
  });

  it('still runs the raw checks when the model throws', () => {
    const a = audit({
      holders: [
        { name: 'Maya', kind: 'founder', shares: 1_000 },
        { name: 'Ghost', kind: 'founder', shares: 0 },
      ],
      optionPoolAvailable: 100,
      safes: [{ investor: 'Whale', amount: 1_000_000, cap: 1_000_000 }],
    });
    expect(codes(a.findings)).toEqual(['holder_zero_shares', 'model_error']);
    expect(a.ok).toBe(false);
  });
});

describe('severity, counts and ordering', () => {
  // 2 errors (Ghost 0 shares; optionsGranted 500,000 vs grants 300,000), 1 warning (Ann's note matured
  // 2026-06-30 before 2026-12-24), 3 info (Maya/maya duplicate; Northwind cap $4M below the $10M pre-money;
  // Bob's grant fully vested). The round is $2M at $10M pre with a 1,000,000 pool (9.05% after), no target.
  const dirty: CapTableInput = {
    holders: [
      { name: 'Maya', kind: 'founder', shares: 5_000_000 },
      { name: 'Ghost', kind: 'founder', shares: 0 },
      { name: 'maya', kind: 'founder', shares: 1_000_000 },
    ],
    optionsGranted: 500_000,
    optionGrants: [{ holder: 'Bob', shares: 300_000, strikePrice: 0.5 }],
    optionPoolAvailable: 1_000_000,
    safes: [{ investor: 'Northwind', amount: 500_000, kind: 'post-money', cap: 4_000_000 }],
    notes: [{ investor: 'Ann', principal: 100_000, issueDate: '2025-01-01', maturityDate: '2026-06-30' }],
    round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000 },
  };

  it('orders errors, then warnings, then info, and counts each', () => {
    const a = audit(dirty);
    expect(a.ok).toBe(false);
    expect(a.counts).toEqual({ error: 2, warning: 1, info: 3 });
    expect(codes(a.findings)).toEqual([
      'holder_zero_shares',
      'options_total_mismatch',
      'note_matured',
      'duplicate_holder_name',
      'cap_below_premoney',
      'option_fully_vested',
    ]);
    expect(a.findings.map((f) => f.severity)).toEqual(['error', 'error', 'warning', 'info', 'info', 'info']);
    for (const f of a.findings) {
      expect(f.code).toMatch(/^[a-z_]+$/);
      expect(typeof f.message).toBe('string');
      expect(f.message.length).toBeGreaterThan(10);
    }
  });

  it('changes with asOf: before the note matures there is no warning', () => {
    const a = audit(dirty, { asOf: '2026-01-01' });
    expect(a.counts).toEqual({ error: 2, warning: 0, info: 3 });
    expect(codes(a.findings)).not.toContain('note_matured');
  });

  it('keeps ok true when there are only warnings or info (ok means no errors)', () => {
    const warnOnly = audit({ holders: [{ name: 'Maya', kind: 'founder', shares: 10_000_000 }], optionPoolAvailable: 50_000 });
    expect(warnOnly.counts).toEqual({ error: 0, warning: 1, info: 0 });
    expect(warnOnly.ok).toBe(true);
    const infoOnly = audit({ ...clean, holders: [...clean.holders, { name: 'maya chen', kind: 'founder', shares: 1_000_000 }] });
    expect(infoOnly.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(infoOnly.ok).toBe(true);
  });
});

describe('asOf, currency and the input', () => {
  it('refuses an invalid asOf date', () => {
    expect(() => audit(clean, { asOf: '2026-2-1' })).toThrow('asOf must be a YYYY-MM-DD date.');
    expect(() => audit(clean, { asOf: '2026-02-30' })).toThrow('asOf must be a YYYY-MM-DD date.');
    expect(() => audit(clean, { asOf: '2200-01-01' })).toThrow('asOf 2200-01-01 is outside 1970-01-01 to 2100-12-31. Check the year.');
  });

  it('uses the workspace currency in money messages', () => {
    const a = audit(
      {
        holders: [{ name: 'Maya Chen', kind: 'founder', shares: 9_000_000 }],
        optionPoolAvailable: 1_000_000,
        safes: [{ investor: 'Northwind', amount: 500_000, cap: 4_000_000 }],
        round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
      },
      { currency: 'EUR' },
    );
    const f = only(a.findings, 'cap_below_premoney');
    expect(f.message).toContain('€4M');
    expect(f.message).toContain('€10M');
  });

  it('does not mutate the cap table', () => {
    const input = structuredClone(clean);
    const snapshot = structuredClone(input);
    audit(input);
    expect(input).toEqual(snapshot);
  });
});
