/**
 * QA hardening, round 39 (2026-12-27): OCF Numeric and share quantities with huge share counts.
 *
 * `ocfNumeric` (and the `String(shares)` / `String(quantity)` writes in the export) wrote 1e21 and above as
 * "1e+21" or "1e+22", which OCF 1.2.1's Numeric pattern refuses (and 1e300 as "1e+3"); a hand-edited
 * workspace file can hold such a share count (the store does not cap it). Fails on the code before the fix.
 */
import { describe, expect, it } from 'vitest';
import { exportOcf, ocfNumeric, parseOcfNumeric } from '../src/index';

describe('round 39: OCF Numeric and share quantities write every digit (huge numbers)', () => {
  it('ocfNumeric writes whole numbers from 1e21 up as digits, not "1e+22" (which OCF refuses)', () => {
    for (const n of [1e21, 9e21, 1e22, 1.5e22, 1e300, -1e22]) {
      const s = ocfNumeric(n);
      expect(s, String(n)).toMatch(/^-?\d+$/);
      expect(parseOcfNumeric(s), s).not.toBeNull();
      expect(BigInt(s)).toBe(BigInt(n));
    }
    // Below 1e21 and at most 10 decimals: unchanged.
    expect(ocfNumeric(0.1)).toBe('0.1');
    expect(ocfNumeric(123.4500000001)).toBe('123.4500000001');
    expect(ocfNumeric(1.23456789012345)).toBe('1.2345678901');
    expect(ocfNumeric(1e-11)).toBe('0');
    expect(ocfNumeric(-1e-11)).toBe('0');
    expect(ocfNumeric(-0.00000000001)).toBe('0');
  });

  it('exportOcf writes 1e22 shares, grants and pool with every digit (before: quantity "1e+22")', () => {
    // 1e22 founder shares (no price), a 1e22 grant at $1 with 1e21 exercised, a 1e22 unissued pool.
    const e = exportOcf(
      {
        company: { name: 'Big', currency: 'USD' },
        capTable: {
          holders: [{ name: 'Founder', kind: 'founder', shares: 1e22 }],
          optionGrants: [{ holder: 'A', shares: 1e22, strikePrice: 1, grantDate: '2024-01-01', totalMonths: 12, exercised: 1e21 }],
          optionPoolAvailable: 1e22,
        },
      },
      { asOf: '2026-12-26', generatedAt: '2026-12-26T00:00:00Z' },
    );
    const items = (name: string) => (e.files.find((f) => f.name === name)!.json as { items: Array<Record<string, unknown>> }).items;
    const tx = items('Transactions.ocf.json');
    expect(tx.map((t) => [t.object_type, t.quantity])).toEqual([
      ['TX_STOCK_ISSUANCE', '10000000000000000000000'],
      ['TX_STOCK_ISSUANCE', '1000000000000000000000'],
      ['TX_EQUITY_COMPENSATION_ISSUANCE', '10000000000000000000000'],
      ['TX_EQUITY_COMPENSATION_EXERCISE', '1000000000000000000000'],
    ]);
    for (const t of tx) expect(parseOcfNumeric(t.quantity), String(t.quantity)).not.toBeNull();
    // The vesting schedule's whole shares, the plan's reserve (granted + pool) and the common class's authorization.
    const opt = tx.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!;
    for (const v of opt.vestings as Array<{ date: string; amount: string }>) expect(parseOcfNumeric(v.amount), v.amount).not.toBeNull();
    expect(items('StockPlans.ocf.json')[0]!.initial_shares_reserved).toBe('20000000000000000000000');
    expect(items('StockClasses.ocf.json')[0]!.initial_shares_authorized).toBe('30000000000000000000000');
  });
});
