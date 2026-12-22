/**
 * The Recurly subscriptions import (`RECURLY` in `src/subscription-profiles.ts`, on the shared engine in
 * `src/subscriptions.ts`). The fixture is written the way Recurly's Subscriptions export (version 7) is documented:
 * the columns of the official export schema workbook (`Subscriptions_v7`: uuid, account_code, email, plan_code,
 * state, auto_renew, currency, quantity, unit_amount, add_on_amount, total_recurring_amount,
 * current_period_started_at, current_period_ends_at, trial_started_at, trial_ends_at, ... paused_at, ...
 * shipping_amount_in_cents, pricing_model, tax_inclusive, ...), timestamps with a zone ("2026-06-10 10:00:00 UTC"),
 * amounts in the currency's main unit (unit_amount 100 + add_on_amount 0 = total_recurring_amount 100).
 * MRR month by month is worked by hand below; the roll-forward holds on 200 random exports.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../src/metrics';
import { describeSubscriptionPlan, readSubscriptionDate, subscriptionPlan, type SubscriptionOptions } from '../src/subscriptions';
import { readSubscriptionExport } from '../src/subscription-profiles';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'recurly');
const fixture = (name: string): string => readFileSync(path.join(FIX, name), 'utf8');
const recurly = (csv: string, opts: SubscriptionOptions = {}) => readSubscriptionExport('recurly', csv, 'recurly.csv', { currentMonth: '2026-07', coupons: 'list-price', ...opts });
const plain = (csv: string, opts: SubscriptionOptions = {}) => readSubscriptionExport('recurly', csv, 'recurly.csv', { currentMonth: '2026-07', ...opts });

const shape = (imp: ReturnType<typeof recurly>) =>
  imp.months.map((m) => ({ month: m.month, mrr: m.mrr, newMrr: m.newMrr, reactivationMrr: m.reactivationMrr, expansionMrr: m.expansionMrr, contractionMrr: m.contractionMrr, churnedMrr: m.churnedMrr, customers: m.customers, newCustomers: m.newCustomers, churnedCustomers: m.churnedCustomers }));

/** The columns the reader needs, named as the export names them. */
const HEAD = 'uuid,account_code,state,auto_renew,currency,total_recurring_amount,tax_inclusive,pricing_model,shipping_amount_in_cents,activated_at,current_period_started_at,current_period_ends_at,canceled_at,expires_at,paused_at,trial_ends_at';
const line = (...cells: string[]): string => `${HEAD}\n${cells.join('\n')}`;

describe('Recurly Subscriptions export: MRR month by month (fixtures/recurly/subscriptions.csv)', () => {
  // Month-end MRR (00:00 UTC on the 1st of the next month), per customer (account_code). Amounts are
  // total_recurring_amount in USD, before coupon discounts (coupons: "list-price"); the interval is read from the
  // current billing period:
  //   ann   $100/month from Jan 10; canceled (auto_renew FALSE) but still active until expires_at Sep 10 -> 100 from Jan
  //   bo    $1,200/year from Jan 20 (period Jun 20 to Jun 20: 12 months)                             -> 100 from Jan
  //   cy    $50/month from Feb 1 with a trial ending Feb 15                                         -> 50 from Feb
  //   di    $80/month Feb 5, expired Apr 10 (expires_at)                                             -> 80 in Feb, Mar; churn Apr
  //   ed    $150 every 3 months from Mar 3 (period Jun 3 to Sep 3: 3 months)                        -> 50 from Mar
  //   fay   Team $200/month from Jan 5, plus Add-on $30/month from May 12                            -> 200; 230 from May
  //   gus   in trial (trial_ends_at after period start); ivy pending; ned free ($0)                  -> not MRR
  //   ola   $60/month from Jan 15, paused May 20 (paused_at)                                         -> 60 Jan to Apr; churn May
  //   jo    $600/year from May 1                                                                     -> 50 from May
  //   kim   $40/month Jan 15, expired Feb 20; a new $40/month subscription from Jun 3                -> churn Feb, reactivation Jun
  //   lu    $45/month from Apr 2                                                                     -> 45 from Apr
  //   max   $12 every 10 days from Jun 10 (period Jun 20 to Jun 30): 12 x 365 / 12 / 10             -> 36.50 in Jun
  //   pia   $35/month from Mar 1, active but auto_renew FALSE, expires_at Jun 8                      -> 35 Mar to May; churn Jun
  // Jan: ann100 bo100 fay200 ola60 kim40 = 500 (5 customers)
  // Feb: 500 + cy50 + di80 - kim40 = 590
  // Mar: 590 + ed50 + pia35 = 675
  // Apr: 675 - di80 + lu45 = 640
  // May: 640 - ola60 + fay30 + jo50 = 660
  // Jun: 660 - pia35 + kim40 (reactivation) + max36.50 = 701.50 (9 customers)
  const expected = [
    { month: '2026-01', mrr: 500, newMrr: 500, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 5, newCustomers: 5, churnedCustomers: 0 },
    { month: '2026-02', mrr: 590, newMrr: 130, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 40, customers: 6, newCustomers: 2, churnedCustomers: 1 },
    { month: '2026-03', mrr: 675, newMrr: 85, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 8, newCustomers: 2, churnedCustomers: 0 },
    { month: '2026-04', mrr: 640, newMrr: 45, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 80, customers: 8, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-05', mrr: 660, newMrr: 50, reactivationMrr: 0, expansionMrr: 30, contractionMrr: 0, churnedMrr: 60, customers: 8, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-06', mrr: 701.5, newMrr: 36.5, reactivationMrr: 40, expansionMrr: 0, contractionMrr: 0, churnedMrr: 35, customers: 9, newCustomers: 1, churnedCustomers: 1 },
  ];

  it('computes every month by hand and picks the latest complete month', () => {
    const imp = recurly(fixture('subscriptions.csv'));
    expect(imp.errors).toEqual([]);
    expect(imp.source).toBe('recurly');
    expect(imp.vendor).toBe('Recurly');
    expect(imp.currency).toBe('USD');
    expect(imp.rows).toBe(17);
    expect(imp.subscriptions).toHaveLength(14);
    expect(imp.month).toBe('2026-06');
    expect(shape(imp)).toEqual(expected);
    expect(imp.months[1]!.logoChurnPct).toBe(20);
    expect(imp.picked!.arpa).toBeCloseTo(701.5 / 9, 12);
    expect(imp.picked!.reactivatedCustomers).toBe(1);
  });

  it('the statuses: canceled until expires_at, paused at paused_at, auto_renew FALSE until expires_at, trials and future starts left out', () => {
    const imp = recurly(fixture('subscriptions.csv'));
    const by = (id: string) => imp.subscriptions.find((s) => s.id === id);
    expect(by('a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a')!.to).toBe(Date.UTC(2026, 8, 10, 10)); // canceled, still paying until expires_at (September)
    expect(by('d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6')!.to).toBe(Date.UTC(2026, 4, 20, 10)); // paused_at
    expect(by('c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4')!.to).toBe(Date.UTC(2026, 5, 8, 10)); // auto_renew FALSE, expires_at
    expect(by('d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4')!.to).toBe(Date.UTC(2026, 3, 10, 10)); // expired at expires_at
    expect(by('c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3')!.from).toBe(Date.UTC(2026, 1, 15, 10)); // counted from the end of the trial
    expect(by('b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3')!.mrrCents).toBe(3650); // 12 every 10 days
    expect(by('b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8')).toBeUndefined(); // pending
    expect(by('a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9')).toBeUndefined(); // in trial
    expect(by('f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1')!.customer).toBe('fay');
    expect(imp.subscriptions.filter((s) => s.customer === 'fay').map((s) => s.mrrCents).sort((a, b) => a - b)).toEqual([3000, 20000]);
  });

  it('says what it left out and the Recurly-specific limits', () => {
    const imp = recurly(fixture('subscriptions.csv'));
    const out = imp.notImported.join('\n');
    expect(out).toContain('1 subscription in trial: not in MRR until the trial ends and they pay: a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9');
    expect(out).toContain('1 subscription starts in the future (pending): not invoiced yet, so not in MRR until it starts: b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8');
    expect(out).toContain('1 subscription free (total_recurring_amount 0): left out of MRR, as Stripe leaves free plans out: c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7');
    expect(out).toContain('Columns not used: plan_code, trial_started_at');
    expect(out).toContain('maintenance_url');
    expect(out).toContain('ship_address_city');
    expect(out).toContain('gateway_code');
    expect(out).toContain('custom_field');
    const warn = imp.warnings.join('\n');
    expect(warn).toContain('14 subscriptions are counted at total_recurring_amount, before any coupon discount, as asked: MRR is before discounts');
    expect(warn).toContain('no billing-interval column: the interval is read from the current billing period');
    expect(warn).toContain('A canceled subscription counts until expires_at');
    expect(warn).not.toContain('billed once per interval');
    expect(warn).not.toContain('no canceled or expired subscriptions');
  });

  it('plans the scorecard fields and the scorecard reads them back', () => {
    const imp = recurly(fixture('subscriptions.csv'), { month: '2026-05' });
    const ws = { metrics: { mrr: 500, salesMarketingSpend: 900 } };
    const plan = subscriptionPlan(imp, ws);
    expect(plan.metrics).toEqual({ mrr: 660, newMrr: 50, expansionMrr: 30, churnedMrr: 60, contractionMrr: 0, customers: 8, newCustomers: 1 });
    expect(describeSubscriptionPlan(imp, plan, 'USD').join('\n')).toContain('Read 17 subscriptions from the Recurly export (14 paying subscriptions)');
    const r = computeMetrics({ ...ws.metrics, ...plan.metrics });
    expect(r.startMrr).toBe(640);
    expect(r.netNewMrr).toBe(20);
    const by = (k: string) => r.metrics.find((m) => m.key === k)!;
    expect(by('growth').value).toBeCloseTo((20 / 640) * 100, 9);
    expect(by('arpa').value).toBeCloseTo(660 / 8, 9);
  });
});

describe('Recurly amounts, tax and intervals: read as documented', () => {
  const row = (uuid: string, acct: string, state: string, auto: string, amount: string, tax: string, model: string, shipping: string, act: string, ps: string, pe: string, canceled = '', expires = '', paused = '', trial = ''): string =>
    [uuid, acct, state, auto, 'USD', amount, tax, model, shipping, act, ps, pe, canceled, expires, paused, trial].join(',');
  const PS = '2026-06-10 10:00:00 UTC';
  const PE = '2026-07-10 10:00:00 UTC';

  it('reads total_recurring_amount (not unit_amount): quantity and add-ons are already in it', () => {
    // quantity 4 x unit_amount 25 + add_on_amount 10 = total_recurring_amount 110; the parts are not added again.
    const csv = [
      `${HEAD},plan_code,plan_name,quantity,unit_amount,add_on_amount`,
      `${row('u1', 'acct', 'active', 'TRUE', '110', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE)},pro,Pro,4,25,10`,
    ].join('\n');
    const imp = recurly(csv);
    expect(imp.errors).toEqual([]);
    expect(imp.subscriptions[0]!.mrrCents).toBe(11000);
    expect(imp.notImported.join('\n')).toContain('Columns not used: plan_code, plan_name.'); // unit_amount and add_on_amount are refused headings, not read
  });

  it('the interval comes from the current billing period: calendar months (with month-end clamping) or whole days', () => {
    const csv = line(
      // 2026-01-31 to 2026-02-28: one month (clamped), 30.00 a month
      row('m1', 'acct1', 'active', 'TRUE', '30.00', 'FALSE', 'fixed', '0', '2026-01-31 10:00:00 UTC', '2026-01-31 10:00:00 UTC', '2026-02-28 10:00:00 UTC'),
      // 2026-01-15 to 2026-02-14: 30 days, 30.00 -> 30 x 365 / 12 / 30 = $30.42 (rounded to the cent)
      row('d1', 'acct2', 'active', 'TRUE', '30.00', 'FALSE', 'fixed', '0', '2026-01-15 10:00:00 UTC', '2026-01-15 10:00:00 UTC', '2026-02-14 10:00:00 UTC'),
    );
    const imp = recurly(csv);
    expect(imp.errors).toEqual([]);
    expect(imp.subscriptions.find((s) => s.id === 'm1')!.mrrCents).toBe(3000);
    expect(imp.subscriptions.find((s) => s.id === 'd1')!.mrrCents).toBe(3042);
  });

  it('reads the export timestamps with their zone abbreviations (UTC, PST, PDT, MDT, …) and refuses ambiguous ones', () => {
    expect(readSubscriptionDate('2026-06-10 10:00:00 UTC')).toBe(Date.UTC(2026, 5, 10, 10));
    expect(readSubscriptionDate('2026-06-10 10:00:00.000000 MDT')).toBe(Date.UTC(2026, 5, 10, 16));
    expect(readSubscriptionDate('2026-01-31 23:30:00 PST')).toBe(Date.UTC(2026, 1, 1, 7, 30));
    expect(readSubscriptionDate('2026-01-31 23:30:00 PDT')).toBe(Date.UTC(2026, 1, 1, 6, 30));
    const cst = readSubscriptionDate('2026-01-31 23:30:00 CST');
    expect(typeof cst === 'object' && cst !== null && 'error' in cst && cst.error).toContain('time zone "CST", which FounderKit does not read safely');
    // 31 Jan 23:30 PST is 1 February in UTC, so it counts from February.
    const csv = line(row('p1', 'acct', 'active', 'TRUE', '40.00', 'FALSE', 'fixed', '0', '2026-01-31 23:30:00 PST', '2026-06-10 00:00:00 PDT', '2026-07-10 00:00:00 PDT'));
    const imp = recurly(csv, { currentMonth: '2026-08' });
    expect(imp.errors).toEqual([]);
    expect(imp.months[0]!.month).toBe('2026-02');
    expect(imp.months.map((m) => m.month)).toEqual(['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07']);
  });

  it('the state "future" is left out like "pending", and a canceled-in-trial row never paid', () => {
    const csv = line(
      row('f1', 'acct1', 'active', 'TRUE', '50.00', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
      row('f2', 'acct2', 'future', 'TRUE', '20.00', 'FALSE', 'fixed', '0', '2026-08-01 10:00:00 UTC', '', ''),
      row('f3', 'acct3', 'canceled', 'FALSE', '20.00', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', '2026-01-10 10:00:00 UTC', '2026-02-10 10:00:00 UTC', '2026-01-20 10:00:00 UTC', '2026-01-25 10:00:00 UTC', '', '2026-01-25 10:00:00 UTC'),
    );
    const imp = recurly(csv);
    expect(imp.errors).toEqual([]);
    expect(imp.subscriptions).toHaveLength(1);
    expect(imp.notImported.join('\n')).toMatch(/starts in the future \(future\)/);
    expect(imp.notImported.join('\n')).toMatch(/ended before they paid \(canceled during a trial, say\)/);
  });
});

describe('Recurly refusals: nothing is guessed', () => {
  const row = (uuid: string, acct: string, state: string, auto: string, amount: string, tax: string, model: string, shipping: string, act: string, ps: string, pe: string, canceled = '', expires = '', paused = '', trial = ''): string =>
    [uuid, acct, state, auto, 'USD', amount, tax, model, shipping, act, ps, pe, canceled, expires, paused, trial].join(',');
  const PS = '2026-06-10 10:00:00 UTC';
  const PE = '2026-07-10 10:00:00 UTC';
  const ok = row('u1', 'acct1', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE);
  const withHead = (head: string, ...rows: string[]) => `${head}\n${rows.join('\n')}`;

  it('a Stripe-style export, a file without total_recurring_amount, and missing columns', () => {
    expect(recurly('id,Customer ID,Status,Amount,Interval,Created (UTC)\nsub_1,cus_1,active,10,month,2026-01-01').errors[0]).toContain('no header row with the columns FounderKit needs from a Recurly Subscriptions export');
    const parts = 'uuid,account_code,state,auto_renew,currency,unit_amount,add_on_amount,current_period_started_at,current_period_ends_at,activated_at,tax_inclusive,pricing_model';
    expect(recurly(withHead(parts, 'u1,acct1,active,TRUE,USD,100,0,2026-06-10 10:00:00 UTC,2026-07-10 10:00:00 UTC,2026-01-10 10:00:00 UTC,FALSE,fixed')).errors[0]).toContain('the export has unit_amount, add_on_amount but no total_recurring_amount');
    const full = ['u1', 'acct1', 'active', 'TRUE', 'USD', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE, '', '', '', ''];
    for (const [col, name] of [
      ['currency', 'currency'],
      ['tax_inclusive', 'tax_inclusive'],
      ['pricing_model', 'pricing_model'],
      ['current_period_ends_at', 'current_period_ends_at'],
    ] as const) {
      const cols = HEAD.split(',');
      const keep = cols.map((c, i) => (c === col ? -1 : i)).filter((i) => i >= 0);
      expect(recurly(withHead(keep.map((i) => cols[i]).join(','), keep.map((i) => full[i]).join(','))).errors.join('\n')).toContain(`has no ${name} column`);
    }
  });

  it('coupons are invisible in this export: refused until list prices are chosen, then counted with a warning', () => {
    const imp = plain(line(ok));
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toContain("Recurly's Subscriptions export has no coupon or discount column");
    expect(imp.errors[0]).toContain('coupons: "list-price"');
    const listed = recurly(line(ok));
    expect(listed.errors).toEqual([]);
    expect(listed.warnings.join('\n')).toContain('1 subscription is counted at total_recurring_amount, before any coupon discount, as asked');
  });

  it('tax-inclusive rows, ramp pricing, shipping, and blank values are refused', () => {
    const e = recurly(
      line(
        row('t1', 'acct1', 'active', 'TRUE', '100', 'TRUE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('t2', 'acct2', 'active', 'TRUE', '100', '', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('t3', 'acct3', 'active', 'TRUE', '100', 'FALSE', 'ramp', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('t4', 'acct4', 'active', 'TRUE', '100', 'FALSE', '', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('t5', 'acct5', 'active', 'TRUE', '100', 'FALSE', 'fixed', '500', '2026-01-10 10:00:00 UTC', PS, PE),
      ),
    ).errors.join('\n');
    expect(e).toContain('line 2 (t1): it is billed tax inclusive (tax_inclusive is TRUE)');
    expect(e).toContain('line 3 (t2): tax_inclusive is empty');
    expect(e).toContain('line 4 (t3): its pricing_model is ramp');
    expect(e).toContain('line 5 (t4): pricing_model is empty');
    expect(e).toContain('line 6 (t5): shipping_amount_in_cents is 500');
  });

  it('several currencies, a currency other than the workspace, amountIs, and only skipped rows', () => {
    const eur = 'u2,acct2,active,TRUE,EUR,100,FALSE,fixed,0,2026-01-10 10:00:00 UTC,2026-06-10 10:00:00 UTC,2026-07-10 10:00:00 UTC,,,,';
    expect(withHead(HEAD, ok, eur)).toContain('EUR');
    expect(recurly(withHead(HEAD, ok, eur)).errors.join('\n')).toContain('has subscriptions in USD (1), EUR (1). MRR in several currencies needs exchange rates');
    expect(recurly(line(ok), { currency: 'GBP' }).errors.join('\n')).toContain('is in USD and this workspace is in GBP');
    expect(recurly(line(ok), { amountIs: 'total' }).errors[0]).toContain('amountIs applies to Stripe exports only');
    expect(recurly(line('u1,acct1,active,TRUE,USD,0,FALSE,fixed,0,2026-01-10 10:00:00 UTC,2026-06-10 10:00:00 UTC,2026-07-10 10:00:00 UTC,,,,' )).errors[0]).toContain('has no paying subscriptions');
  });

  it('bad rows: unknown status, stop dates missing, bad periods, duplicate, bad date, missing customer', () => {
    const e = recurly(
      line(
        row('b1', 'acct1', 'failed', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('b2', 'acct2', 'canceled', 'FALSE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('b3', 'acct3', 'expired', 'FALSE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('b4', 'acct4', 'paused', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('b5', 'acct5', 'active', 'FALSE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('b6', 'acct6', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, '2026-07-10 09:00:00 UTC'),
        row('b7', 'acct7', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, '2026-06-01 10:00:00 UTC'),
        row('b8', 'acct8', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', '', ''),
        row('b8', 'acct8', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
        row('b9', 'acct9', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '10/01/2026', PS, PE),
        row('b10', '', 'active', 'TRUE', '100', 'FALSE', 'fixed', '0', '2026-01-10 10:00:00 UTC', PS, PE),
      ),
    ).errors.join('\n');
    expect(e).toContain('line 2 (b1): status "failed" is not one of Recurly\'s subscription statuses (active, canceled, expired, paused, pending, future)');
    expect(e).toContain('line 3 (b2): it is canceled but has no expires_at date');
    expect(e).toContain('line 4 (b3): it is expired but has no expires_at date');
    expect(e).toContain('line 5 (b4): it is paused but has no paused_at date');
    expect(e).toContain('line 6 (b5): it is set not to renew (auto_renew is FALSE) but has no expires_at date');
    expect(e).toContain('line 7 (b6): the current billing period runs from "2026-06-10 10:00:00 UTC" to "2026-07-10 09:00:00 UTC", whose times of day differ');
    expect(e).toContain('line 8 (b7): the current billing period ends on or before the day it starts');
    expect(e).toContain('line 9 (b8): it has no current_period_started_at or no current_period_ends_at date');
    expect(e).toContain('line 10 (b8): subscription b8 is also on line 9');
    expect(e).toContain('line 11 (b9): activated_at "10/01/2026" is not a date FounderKit reads');
    expect(e).toContain('line 12 (b10): no account_code');
  });
});

describe('property: MRR = previous + new + reactivation + expansion - contraction - churned (Recurly)', () => {
  let seed = 919191;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const pad = (n: number): string => String(n).padStart(2, '0');
  const fmt = (t: number): string => {
    const d = new Date(t);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
  };
  const addMonths = (t: number, k: number): number => {
    const d = new Date(t);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const last = new Date(Date.UTC(y, m + k + 1, 0)).getUTCDate();
    return Date.UTC(y, m + k, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  };
  const DAY = 86_400_000;

  it('200 random exports (statuses, intervals in months or days, trials, pauses, cancellations, auto_renew FALSE)', () => {
    for (let run = 0; run < 200; run += 1) {
      const rows = [line('')];
      const n = 1 + Math.floor(rnd() * 25);
      let seq = 0;
      for (let c = 0; c < n; c += 1) {
        for (let s = 0, subs = 1 + Math.floor(rnd() * 3); s < subs; s += 1) {
          seq += 1;
          const start = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 650) * DAY + Math.floor(rnd() * 24) * 3_600_000 + Math.floor(rnd() * 60) * 60_000;
          const later = start + Math.floor(rnd() * 500) * DAY;
          const startMo = rnd() < 0.65 ? 1 : 0;
          const months = 1 + Math.floor(rnd() * 12);
          const days = 5 + Math.floor(rnd() * 80);
          const periodStart = start;
          const periodEnd = startMo ? addMonths(periodStart, months) : periodStart + days * DAY;
          const status = pick(['active', 'active', 'active', 'canceled', 'expired', 'paused', 'pending', 'trial']);
          const amount = (1 + Math.floor(rnd() * 5_000_000)) / 100;
          const uuid = `u${run}_${seq}`;
          const acct = `acct_${c}`;
          // uuid,account_code,state,auto_renew,currency,total,periodStart,periodEnd,activated_at,canceled_at,expires_at,paused_at,trial_ends_at,tax_inclusive,pricing_model,shipping
          let auto = 'TRUE';
          let ps = fmt(periodStart);
          let pe = fmt(periodEnd);
          let canceledAt = '';
          let expiresAt = '';
          let pausedAt = '';
          let trialEnds = '';
          if (status === 'active' && rnd() < 0.25) {
            auto = 'FALSE';
            expiresAt = fmt(later);
          } else if (status === 'canceled' || status === 'expired') {
            auto = 'FALSE';
            expiresAt = fmt(later);
            canceledAt = fmt(start + Math.floor(rnd() * 100) * DAY);
          } else if (status === 'paused') {
            pausedAt = fmt(later);
          } else if (status === 'pending') {
            ps = '';
            pe = '';
          } else if (status === 'trial') {
            trialEnds = fmt(periodStart + Math.floor(rnd() * 30) * DAY + DAY);
            pe = trialEnds;
          }
          rows.push([uuid, acct, status === 'trial' ? 'active' : status, auto, 'USD', amount.toFixed(2), 'FALSE', 'fixed', '0', fmt(start), ps, pe, canceledAt, expiresAt, pausedAt, trialEnds].join(','));
        }
      }
      const imp = recurly(rows.join('\n'), { currentMonth: '2027-02' });
      if (!imp.ok) {
        expect(imp.errors[0]).toContain('no paying subscriptions');
        continue;
      }
      const cents = (v: number): number => Math.round(v * 100);
      let prev = 0;
      for (const m of imp.months) {
        expect(cents(m.startMrr)).toBe(cents(prev));
        expect(cents(m.mrr)).toBe(cents(m.startMrr) + cents(m.newMrr) + cents(m.reactivationMrr) + cents(m.expansionMrr) - cents(m.contractionMrr) - cents(m.churnedMrr));
        expect(m.customers).toBe(m.startCustomers + m.newCustomers + m.reactivatedCustomers - m.churnedCustomers);
        const at = Date.UTC(Number(m.month.slice(0, 4)), Number(m.month.slice(5, 7)), 1);
        const direct = imp.subscriptions.filter((s) => s.from < at && (s.to === undefined || s.to > at)).reduce((a, s) => a + s.mrrCents, 0);
        expect(cents(m.mrr)).toBe(direct);
        prev = m.mrr;
      }
    }
  });
});
