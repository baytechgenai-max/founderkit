/**
 * QA hardening, round 39 (2026-12-27): an unreadable `month` option (not YYYY-MM).
 *
 * `monthName` threw a TypeError on it, so `readFinancials` with `month: '2026-13'` threw instead of returning
 * an error; `readSubscriptions` compared the text month against its loop forever (`month: 'garbage'`, no
 * currentMonth) or returned `ok: true` with a month it never computed (`month: '2026-13'`). Fails (or hangs)
 * on the code before the fix.
 */
import { describe, expect, it } from 'vitest';
import { monthName, readFinancials, readSubscriptionExport } from '../src/index';

describe('round 39: an unreadable month option is refused, never thrown or looped forever', () => {
  const FIN = 'Month,Cash,Revenue,Costs\n2026-11,1000,200,300\n2026-12,2000,400,500\n';
  const STRIPE = 'id,Customer ID,Status,Currency,Interval,Amount,Created (UTC)\nsub_1,cus_1,active,usd,month,49.00,2026-01-01\n';

  it('monthName returns anything that is not YYYY-MM as given (it threw TypeError before)', () => {
    expect(monthName('2026-12')).toBe('Dec 2026');
    expect(monthName('2026-13')).toBe('2026-13');
    expect(monthName('garbage')).toBe('garbage');
    expect(monthName('')).toBe('');
  });

  it('readFinancials refuses month "2026-13" or "garbage" with an error (it threw TypeError before)', () => {
    for (const month of ['2026-13', 'garbage', '2026-1', 202612]) {
      const imp = readFinancials([{ text: FIN }], { month: month as unknown as string });
      expect(imp.ok, String(month)).toBe(false);
      expect(imp.errors, String(month)).toEqual([`month "${String(month)}" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.`]);
    }
    expect(readFinancials([{ text: FIN }], { currentMonth: '2026-13' }).errors).toEqual([
      'currentMonth "2026-13" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.',
    ]);
    // A real month that is not in the file keeps its own message; a valid import is unchanged.
    expect(readFinancials([{ text: FIN }], { month: '2027-01' }).errors).toEqual(['Jan 2027 is not in this file: it has Nov 2026, Dec 2026.']);
    expect(readFinancials([{ text: FIN }], { month: '2026-12' }).picked).toEqual({ month: '2026-12', cash: 2000, revenue: 400, costs: 500 });
  });

  it('readSubscriptionExport refuses an unreadable month (it looped forever or returned ok with month 2026-13 before)', () => {
    for (const month of ['garbage', '2026-13', '2026-1']) {
      const imp = readSubscriptionExport('stripe', STRIPE, undefined, { month });
      expect(imp.ok, month).toBe(false);
      expect(imp.errors, month).toEqual([`the Stripe export: month "${month}" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.`]);
    }
    expect(readSubscriptionExport('stripe', STRIPE, undefined, { currentMonth: 'july' }).errors).toEqual([
      'the Stripe export: currentMonth "july" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.',
    ]);
    // The same file with a valid month: one $49/month subscription, measured for January 2026.
    const ok = readSubscriptionExport('stripe', STRIPE, undefined, { currentMonth: '2026-02', currency: 'USD' });
    expect(ok.ok).toBe(true);
    expect(ok.picked).toMatchObject({ month: '2026-01', mrr: 49, customers: 1 });
  });
});
