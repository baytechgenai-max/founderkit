/**
 * The RevenueCat import (`REVENUECAT` in `src/subscription-profiles.ts`, on the shared engine in
 * `src/subscriptions.ts`). The fixture is written the way RevenueCat's Scheduled Data Exports Transactions feed is
 * documented (https://www.revenuecat.com/docs/integrations/scheduled-data-exports/transactions): columns
 * rc_original_app_user_id, store_transaction_id, renewal_number, product_identifier, product_display_name,
 * product_duration (ISO 8601: P1M, P1Y, P1W), start_time, end_time, effective_end_time (UTC, "2026-01-01 00:00:00"),
 * store, is_auto_renewable, is_trial_period, is_in_intro_offer_period, is_sandbox, ownership_type,
 * purchased_currency, price_in_purchased_currency, updated_at. One row per transaction, named
 * store_transaction_id + renewal_number (Stripe reuses store_transaction_id across renewals).
 * MRR month by month is worked by hand below.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../src/metrics';
import { describeSubscriptionPlan, subscriptionPlan, type SubscriptionOptions } from '../src/subscriptions';
import { readSubscriptionExport } from '../src/subscription-profiles';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'revenuecat');
const fixture = (name: string): string => readFileSync(path.join(FIX, name), 'utf8');
const rc = (csv: string, opts: SubscriptionOptions = {}) => readSubscriptionExport('revenuecat', csv, 'revenuecat.csv', { currentMonth: '2026-07', ...opts });

const shape = (imp: ReturnType<typeof rc>) =>
  imp.months.map((m) => ({ month: m.month, mrr: m.mrr, newMrr: m.newMrr, reactivationMrr: m.reactivationMrr, expansionMrr: m.expansionMrr, contractionMrr: m.contractionMrr, churnedMrr: m.churnedMrr, customers: m.customers, newCustomers: m.newCustomers, churnedCustomers: m.churnedCustomers }));

const HEAD = 'rc_original_app_user_id,store_transaction_id,renewal_number,product_identifier,product_display_name,product_duration,start_time,end_time,effective_end_time,store,is_auto_renewable,is_trial_period,is_in_intro_offer_period,is_sandbox,ownership_type,purchased_currency,price_in_purchased_currency,updated_at';
const row = (o: Partial<Record<string, string>> = {}): string => {
  const v: Record<string, string> = {
    rc_original_app_user_id: '$RCAnonymousID:u1', store_transaction_id: 'txn_1', renewal_number: '1', product_identifier: 'pro', product_display_name: 'Pro', product_duration: 'P1M',
    start_time: '2026-01-01 00:00:00', end_time: '2026-02-01 00:00:00', effective_end_time: '2026-02-01 00:00:00', store: 'app_store', is_auto_renewable: 'true', is_trial_period: 'false',
    is_in_intro_offer_period: 'false', is_sandbox: 'false', ownership_type: 'PURCHASED', purchased_currency: 'USD', price_in_purchased_currency: '10.00', updated_at: '2026-07-02 00:00:00',
    ...o,
  };
  return HEAD.split(',').map((k) => v[k]!).join(',');
};
const line = (...rows: string[]): string => `${HEAD}\n${rows.join('\n')}`;

describe('RevenueCat Transactions feed: MRR month by month (fixtures/revenuecat/subscriptions.csv)', () => {
  // Month-end MRR (00:00 UTC on the 1st of the next month), per customer (rc_original_app_user_id), USD:
  //   aaa  $10/month P1M, six monthly transactions Jan 1 to Jul 1          -> 10 every month
  //   bbb  $120/year P1Y from Jan 15 08:27                                 -> 120/12 = 10 every month
  //   ccc  $20/month: Feb 1 to Mar 1; Mar 1 to Apr 1 refunded (effective_end_time Mar 15) -> 20 in Feb; churn Mar
  //   ddd  trial Jan (is_trial_period true, skipped), then $15/month from Feb 1 -> 15 Feb to Jun
  //   eee  one-time purchase (is_auto_renewable false)                      -> left out
  //   fff  $5/week P1W, four weekly transactions Jun 4 to Jul 2             -> 5 x 52/12 = 21.666.. -> 21.67 in Jun
  //   ggg  sandbox; hhh promotional; iii family shared; kkk invalid (end before start); lll free -> left out
  //   jjj  Stripe store, store_transaction_id txn_stripe_9, renewals 1..3, $30/month from Apr 1 12:00 -> 30 Apr to Jun
  // Jan: aaa10 bbb10 = 20 (2 customers)
  // Feb: 20 + ccc20 + ddd15 = 55 (4 customers, 2 new)
  // Mar: 55 - ccc20 = 35 (3 customers; churn 20, 1 of 4)
  // Apr: 35 + jjj30 = 65 (4 customers)
  // May: 65
  // Jun: 65 + fff21.67 = 86.67 (5 customers)
  const expected = [
    { month: '2026-01', mrr: 20, newMrr: 20, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 2, newCustomers: 2, churnedCustomers: 0 },
    { month: '2026-02', mrr: 55, newMrr: 35, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 4, newCustomers: 2, churnedCustomers: 0 },
    { month: '2026-03', mrr: 35, newMrr: 0, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 20, customers: 3, newCustomers: 0, churnedCustomers: 1 },
    { month: '2026-04', mrr: 65, newMrr: 30, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 4, newCustomers: 1, churnedCustomers: 0 },
    { month: '2026-05', mrr: 65, newMrr: 0, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 4, newCustomers: 0, churnedCustomers: 0 },
    { month: '2026-06', mrr: 86.67, newMrr: 21.67, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 5, newCustomers: 1, churnedCustomers: 0 },
  ];

  it('computes every month by hand and picks the latest complete month', () => {
    const imp = rc(fixture('subscriptions.csv'), { month: '2026-06' });
    expect(imp.errors).toEqual([]);
    expect(imp.ok).toBe(true);
    expect(imp.source).toBe('revenuecat');
    expect(imp.vendor).toBe('RevenueCat');
    expect(imp.currency).toBe('USD');
    expect(imp.rows).toBe(28);
    expect(imp.subscriptions.length).toBe(21);
    expect(shape(imp)).toEqual(expected);
    expect(imp.month).toBe('2026-06');
    expect(imp.picked).toMatchObject({ mrr: 86.67, customers: 5, newMrr: 21.67, newCustomers: 1, logoChurnPct: 0, arpa: 17.334 });
    // The default pick is the month of the latest date in the file (the annual subscription's effective_end_time).
    const auto = readSubscriptionExport('revenuecat', fixture('subscriptions.csv'), 'revenuecat.csv');
    expect(auto.month).toBe('2027-01');
    // With the workspace's current month given, the pick is the month before it (Nov 2026): by then only bbb pays.
    const now = rc(fixture('subscriptions.csv'), { currentMonth: '2026-12' });
    expect(now.month).toBe('2026-11');
    expect(now.picked).toMatchObject({ mrr: 10, customers: 1 });
  });

  it('says what it left out and the RevenueCat-specific limits', () => {
    const imp = rc(fixture('subscriptions.csv'), { month: '2026-06' });
    const not = imp.notImported.join('\n');
    expect(not).toContain('1 subscription a free trial');
    expect(not).toContain('1 subscription not an auto-renewable subscription (a one-time purchase)');
    expect(not).toContain('1 subscription promotional');
    expect(not).toContain('1 subscription sandbox');
    expect(not).toContain('1 subscription family shared');
    expect(not).toContain('1 subscription invalid transaction');
    expect(not).toContain('1 subscription free (price 0)');
    expect(imp.notImported.join('\n')).not.toContain('ended subscriptions');
    expect(imp.warnings.some((w) => w.includes('price_in_purchased_currency'))).toBe(true);
    expect(imp.warnings.some((w) => w.includes('4 weeks per month'))).toBe(true);
  });

  it('plans the scorecard fields and the scorecard reads them back', () => {
    const imp = rc(fixture('subscriptions.csv'), { month: '2026-06' });
    const plan = subscriptionPlan(imp, { metrics: { mrr: 500 } });
    expect(plan.metrics).toMatchObject({ mrr: 86.67, newMrr: 21.67, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 5, newCustomers: 1 });
    const lines = describeSubscriptionPlan(imp, plan, 'USD');
    expect(lines[0]).toContain('Read 28 subscriptions from the RevenueCat export (21 paying subscriptions)');
    expect(lines[1]).toContain('MRR $65.00 + new $21.67 + expansion $0.00 - contraction $0.00 - churned $0.00 = $86.67; 5 customers');
    const m = computeMetrics({ ...plan.metrics } as never);
    expect(m).toBeTruthy();
  });

  it('a renewal at the same instant takes over with no churn and no new MRR; a price change is expansion', () => {
    // Two monthly transactions back to back at exactly 00:00 on the 1st: one customer, 10.00 in both months.
    const back = line(
      row({ store_transaction_id: 't1', start_time: '2026-01-01 00:00:00', end_time: '2026-02-01 00:00:00', effective_end_time: '2026-02-01 00:00:00' }),
      row({ store_transaction_id: 't2', renewal_number: '2', start_time: '2026-02-01 00:00:00', end_time: '2026-03-01 00:00:00', effective_end_time: '2026-03-01 00:00:00' }),
    );
    const imp = rc(back, { month: '2026-02' });
    expect(imp.errors).toEqual([]);
    expect(shape(imp)).toEqual([
      { month: '2026-01', mrr: 10, newMrr: 10, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 1, newCustomers: 1, churnedCustomers: 0 },
      { month: '2026-02', mrr: 10, newMrr: 0, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 1, newCustomers: 0, churnedCustomers: 0 },
    ]);
    // Same customer upgrades mid-February: the old transaction is revoked Feb 15, a new $20 one starts Feb 15.
    const up = line(
      row({ store_transaction_id: 't1', start_time: '2026-01-01 00:00:00', end_time: '2026-02-01 00:00:00', effective_end_time: '2026-02-01 00:00:00' }),
      row({ store_transaction_id: 't2', renewal_number: '2', start_time: '2026-02-01 00:00:00', end_time: '2026-03-01 00:00:00', effective_end_time: '2026-02-15 00:00:00' }),
      row({ store_transaction_id: 't3', renewal_number: '3', start_time: '2026-02-15 00:00:00', end_time: '2026-03-15 00:00:00', effective_end_time: '2026-03-15 00:00:00', price_in_purchased_currency: '20.00' }),
    );
    const u = rc(up, { month: '2026-02' });
    expect(shape(u)[1]).toMatchObject({ mrr: 20, newMrr: 0, expansionMrr: 10, customers: 1, newCustomers: 0 });
  });

  it('reads the ISO 8601 product_duration (P1D, P1W, P2W, P1M, P3M, P6M, P1Y)', () => {
    const one = (dur: string, price: string) => rc(line(row({ product_duration: dur, price_in_purchased_currency: price, start_time: '2026-01-01 00:00:00', end_time: '2026-12-31 00:00:00', effective_end_time: '2027-01-01 00:00:00' })), { month: '2026-01' });
    expect(one('P1M', '10.00').picked!.mrr).toBe(10);
    expect(one('P1Y', '120.00').picked!.mrr).toBe(10);
    expect(one('P3M', '30.00').picked!.mrr).toBe(10);
    expect(one('P1W', '10.00').picked!.mrr).toBe(43.33); // 10 x 52/12 = 43.333
    expect(one('P2W', '10.00').picked!.mrr).toBe(21.67);
    expect(one('P1D', '1.00').picked!.mrr).toBe(30.42); // 1 x 365/12 = 30.4166..
    expect(one('P7D', '10.00').picked!.mrr).toBe(43.45); // 10 x 365/12/7 = 43.452..
  });

  it('refuses an empty product_duration (RevenueCat does not know the duration) and a missing effective_end_time', () => {
    const blank = rc(line(row({ product_duration: '' })), { month: '2026-01' });
    expect(blank.ok).toBe(false);
    expect(blank.errors.join('\n')).toContain('product_duration is empty');
    const noEnd = rc(line(row({ effective_end_time: '' })), { month: '2026-01' });
    expect(noEnd.ok).toBe(false);
    expect(noEnd.errors.join('\n')).toContain('effective_end_time');
  });

  it('refuses a file with only price_in_usd / purchase_price_in_purchased_currency, or without the columns it needs', () => {
    const usdHead = HEAD.replace('price_in_purchased_currency', 'price_in_usd');
    const usdRow = row({ price_in_usd: '10.00' });
    const usdCsv = `${usdHead}\n${usdRow}`;
    const a = rc(usdCsv, { month: '2026-01' });
    expect(a.ok).toBe(false);
    expect(a.errors.join('\n')).toContain('price_in_usd');
    expect(a.errors.join('\n')).toContain('price_in_purchased_currency');
    for (const drop of ['rc_original_app_user_id', 'renewal_number', 'effective_end_time', 'is_trial_period', 'purchased_currency', 'store', 'ownership_type', 'is_sandbox', 'is_auto_renewable']) {
      const head = HEAD.split(',').filter((c) => c !== drop).join(',');
      const body = row().split(',').filter((_, i) => HEAD.split(',')[i] !== drop).join(',');
      const imp = rc(`${head}\n${body}`, { month: '2026-01' });
      expect(imp.ok, drop).toBe(false);
      expect(imp.errors.length, drop).toBeGreaterThan(0);
    }
  });

  it('refuses two versions of the same transaction (same store_transaction_id + renewal_number) and a missing id part', () => {
    const dup = line(row({ updated_at: '2026-07-01 00:00:00' }), row({ updated_at: '2026-07-02 00:00:00' }));
    const d = rc(dup, { month: '2026-01' });
    expect(d.ok).toBe(false);
    expect(d.errors.join('\n')).toContain('txn_1#1');
    expect(d.errors.join('\n')).toContain('also on line');
    const noRenewal = rc(line(row({ renewal_number: '' })), { month: '2026-01' });
    expect(noRenewal.ok).toBe(false);
    expect(noRenewal.errors.join('\n')).toContain('renewal_number');
    // The same store_transaction_id with different renewal numbers (Stripe) is two transactions.
    const stripe = line(row({ store: 'stripe' }), row({ store: 'stripe', renewal_number: '2', start_time: '2026-02-01 00:00:00', end_time: '2026-03-01 00:00:00', effective_end_time: '2026-03-01 00:00:00' }));
    expect(rc(stripe, { month: '2026-02' }).ok).toBe(true);
  });

  it('several currencies, a workspace in another currency, amountIs, and only skipped rows', () => {
    const multi = line(row(), row({ store_transaction_id: 't2', purchased_currency: 'EUR' }));
    const m = rc(multi, { month: '2026-01' });
    expect(m.ok).toBe(false);
    expect(m.errors.join('\n')).toContain('USD (1), EUR (1)');
    expect(m.errors.join('\n')).toContain('split the file by purchased_currency');
    const eur = rc(line(row({ purchased_currency: 'EUR' })), { month: '2026-01', currency: 'USD' });
    expect(eur.ok).toBe(false);
    expect(eur.errors.join('\n')).toContain('is in EUR and this workspace is in USD');
    const ai = rc(line(row()), { month: '2026-01', amountIs: 'total' });
    expect(ai.ok).toBe(false);
    expect(ai.errors.join('\n')).toContain('amountIs applies to Stripe exports only');
    const none = rc(line(row({ is_trial_period: 'true' })), { month: '2026-01' });
    expect(none.ok).toBe(false);
    expect(none.errors.join('\n')).toContain('has no paying subscriptions');
  });

  it('a bad date and an unknown currency are refused with the line', () => {
    const bad = rc(line(row({ start_time: '01/02/2026' })), { month: '2026-01' });
    expect(bad.ok).toBe(false);
    expect(bad.errors.join('\n')).toContain('line 2');
    expect(bad.errors.join('\n')).toContain('is not a date FounderKit reads');
    const badEnd = rc(line(row({ effective_end_time: 'soon' })), { month: '2026-01' });
    expect(badEnd.ok).toBe(false);
    expect(badEnd.errors.join('\n')).toContain('effective_end_time');
  });
});

describe('property: MRR = previous + new + reactivation + expansion - contraction - churned (RevenueCat)', () => {
  const seed = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  it('200 random exports: a ledger of renewals and revocations rolls forward every month', () => {
    const rng = seed(20261222);
    const pick = <T,>(a: T[]): T => a[Math.floor(rng() * a.length)]!;
    for (let n = 0; n < 200; n += 1) {
      const rows: string[] = [];
      const customers = 1 + Math.floor(rng() * 6);
      let tx = 0;
      for (let c = 0; c < customers; c += 1) {
        const price = pick(['0', '9.99', '10.00', '20.00', '49.50']);
        const dur = pick(['P1M', 'P1Y', 'P1W']);
        let t = Date.UTC(2026, Math.floor(rng() * 3), 1 + Math.floor(rng() * 20));
        const count = 1 + Math.floor(rng() * 5);
        for (let k = 0; k < count; k += 1) {
          const days = dur === 'P1Y' ? 365 : dur === 'P1W' ? 7 : 30;
          const end = t + days * 86_400_000;
          const eff = rng() < 0.2 ? t + Math.floor((end - t) * rng()) : end;
          const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
          rows.push(row({
            rc_original_app_user_id: `u${c}`, store_transaction_id: `tx${(tx += 1)}`, renewal_number: String(k + 1), product_duration: dur,
            start_time: iso(t), end_time: iso(end), effective_end_time: iso(eff), price_in_purchased_currency: price,
            is_trial_period: rng() < 0.1 ? 'true' : 'false', is_auto_renewable: rng() < 0.05 ? 'false' : 'true', store: rng() < 0.05 ? 'promotional' : 'app_store',
          }));
          t = end;
        }
      }
      const imp = rc(line(...rows));
      if (!imp.ok) continue;
      for (const m of imp.months) {
        expect(Math.abs(m.startMrr + m.newMrr + m.reactivationMrr + m.expansionMrr - m.contractionMrr - m.churnedMrr - m.mrr)).toBeLessThan(0.02);
        expect(m.mrr).toBeGreaterThanOrEqual(0);
        expect(m.customers).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
