/**
 * The Paddle and Lemon Squeezy subscriptions imports (`src/subscription-profiles.ts` on the shared engine in
 * `src/subscriptions.ts`): MRR month by month from hand-built exports worked by hand below, the roll-forward as a
 * property per vendor, refusals, and the round trip into the scorecard. The Stripe import's own tests are in
 * stripe.test.ts; the engine's months and movements are the same code for all three.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../src/metrics';
import { describeSubscriptionPlan, subscriptionPlan, type SubscriptionOptions } from '../src/subscriptions';
import { readSubscriptionExport } from '../src/subscription-profiles';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (vendor: string, name: string): string => readFileSync(path.join(FIX, vendor, name), 'utf8');
const paddle = (csv: string, opts: SubscriptionOptions = {}) => readSubscriptionExport('paddle', csv, 'paddle.csv', { currentMonth: '2026-07', ...opts });
const lemon = (csv: string, opts: SubscriptionOptions = {}) => readSubscriptionExport('lemonsqueezy', csv, 'ls.csv', { currentMonth: '2026-07', ...opts });

const P_HEAD =
  'subscription_id,customer_id,subscription_status,subscription_created_at,subscription_billing_interval,subscription_billing_frequency,subscription_last_billed_cycle_amount,subscription_last_billed_currency_code,subscription_canceled_at,subscription_ends_at,subscription_paused_at';
const L_HEAD = 'id,customer_id,status,created_at,ends_at,updated_at,renewal_interval_unit,renewal_interval_quantity,currency,subtotal,discount_total';

const shape = (imp: ReturnType<typeof paddle>) =>
  imp.months.map((m) => ({ month: m.month, mrr: m.mrr, newMrr: m.newMrr, reactivationMrr: m.reactivationMrr, expansionMrr: m.expansionMrr, contractionMrr: m.contractionMrr, churnedMrr: m.churnedMrr, customers: m.customers, newCustomers: m.newCustomers, churnedCustomers: m.churnedCustomers }));

describe('Paddle subscriptions report: MRR month by month (fixtures/paddle/subscriptions.csv)', () => {
  // Month-end MRR (00:00 UTC on the 1st of the next month), per customer. Amounts are what the last billed cycle
  // charged, excluding tax, net of discounts (Paddle's definition), normalised by interval and frequency:
  //   A  $100/month from Jan 10; scheduled to cancel 1 Sep (still active)                -> 100 from Jan
  //   B  $1,200/year from Jan 20                                                          -> 100 from Jan
  //   C  $50/month, created Feb 1, trial ended Feb 15                                     -> 50 from Feb
  //   D  $80/month Feb 5, canceled Apr 10                                                 -> 80 in Feb, Mar; churn Apr
  //   E  $150 every 3 months from Mar 3                                                   -> 50 from Mar
  //   F  two subscriptions: $200/month from Jan 5, $30/month from May 12                  -> 200; 230 from May (expansion 30)
  //   G  trialing                                                                         -> not MRR
  //   H  $60/month from Jan 15, paused May 20                                             -> 60 Jan to Apr; churn May
  //   I  canceled, never billed                                                           -> never paid
  //   J  $600/year past_due from May 1                                                    -> 50 from May
  //   K  $40/month Jan 15 canceled Feb 20; a new $40/month subscription from Jun 3        -> 40 in Jan, churn Feb, reactivation Jun
  //   L  $45/month from Apr 2, a recurring discount in force (the amount is already net)  -> 45 from Apr
  //   M  $24 every 2 weeks from Jun 10: 24 x 52 / 12 / 2                                  -> 52 in Jun
  // Jan: A100 B100 F200 H60 K40 = 500 (5 customers)
  // Feb: 500 + C50 + D80 - K40 = 590
  // Mar: 590 + E50 = 640
  // Apr: 640 - D80 + L45 = 605
  // May: 605 - H60 + F30 + J50 = 625
  // Jun: 625 + K40 (reactivation) + M52 = 717 (9 customers)
  const expected = [
    { month: '2026-01', mrr: 500, newMrr: 500, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 5, newCustomers: 5, churnedCustomers: 0 },
    { month: '2026-02', mrr: 590, newMrr: 130, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 40, customers: 6, newCustomers: 2, churnedCustomers: 1 },
    { month: '2026-03', mrr: 640, newMrr: 50, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 7, newCustomers: 1, churnedCustomers: 0 },
    { month: '2026-04', mrr: 605, newMrr: 45, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 80, customers: 7, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-05', mrr: 625, newMrr: 50, reactivationMrr: 0, expansionMrr: 30, contractionMrr: 0, churnedMrr: 60, customers: 7, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-06', mrr: 717, newMrr: 52, reactivationMrr: 40, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 9, newCustomers: 1, churnedCustomers: 0 },
  ];

  it('computes every month by hand and picks the latest complete month', () => {
    const imp = paddle(fixture('paddle', 'subscriptions.csv'));
    expect(imp.errors).toEqual([]);
    expect(imp.source).toBe('paddle');
    expect(imp.currency).toBe('USD');
    expect(imp.rows).toBe(15);
    expect(imp.month).toBe('2026-06');
    expect(shape(imp)).toEqual(expected);
    expect(imp.months[1]!.logoChurnPct).toBe(20);
    expect(imp.picked!.arpa).toBeCloseTo(717 / 9, 12);
    expect(imp.picked!.reactivatedCustomers).toBe(1);
  });

  it('says what it left out and the Paddle-specific limits', () => {
    const imp = paddle(fixture('paddle', 'subscriptions.csv'));
    const out = imp.notImported.join('\n');
    expect(out).toContain('1 subscription trialing: not in MRR until the trial converts and they pay');
    expect(out).toContain('1 subscription never billed (the report has no last billed cycle amount), so they never paid: sub_I1');
    expect(out).toContain('Columns not used: customer_email, subscription_last_billed_cycle_amount_in_balance_currency, balance_currency_code, subscription_scheduled_change_action, subscription_total_units.');
    const warn = imp.warnings.join('\n');
    expect(warn).toContain('1 subscription has a recurring discount in force: it is counted at what the last billed cycle charged, which is net of the discount');
    expect(warn).toContain('excluding tax, net of discounts');
    expect(warn).toContain('A subscription scheduled to cancel is still active');
  });

  it('a subscription scheduled to cancel stays in MRR; a paused one stops at its pause', () => {
    const imp = paddle(fixture('paddle', 'subscriptions.csv'), { month: '2026-05' });
    expect(imp.picked).toMatchObject({ mrr: 625, churnedMrr: 60, expansionMrr: 30 });
    expect(imp.subscriptions.find((s) => s.id === 'sub_A1')!.to).toBeUndefined();
    expect(imp.subscriptions.find((s) => s.id === 'sub_H1')!.to).toBe(Date.UTC(2026, 4, 20, 10));
  });

  it('plans the scorecard fields and the scorecard reads them back', () => {
    const imp = paddle(fixture('paddle', 'subscriptions.csv'), { month: '2026-05' });
    const ws = { metrics: { mrr: 500, salesMarketingSpend: 900 } };
    const plan = subscriptionPlan(imp, ws);
    expect(plan.metrics).toEqual({ mrr: 625, newMrr: 50, expansionMrr: 30, churnedMrr: 60, contractionMrr: 0, customers: 7, newCustomers: 1 });
    expect(describeSubscriptionPlan(imp, plan, 'USD').join('\n')).toContain('Read 15 subscriptions from the Paddle export (13 paying subscriptions)');
    const r = computeMetrics({ ...ws.metrics, ...plan.metrics });
    expect(r.startMrr).toBe(605);
    expect(r.netNewMrr).toBe(20);
    const by = (k: string) => r.metrics.find((m) => m.key === k)!;
    expect(by('growth').value).toBeCloseTo((20 / 605) * 100, 9);
    expect(by('arpa').value).toBeCloseTo(625 / 7, 9);
  });

  it('reads the title-case spelling and a semicolon file, and the amount stays in the billing currency', () => {
    const csv = ['Subscription ID;Customer ID;Subscription Status;Subscription Created At;Subscription Billing Interval;Subscription Billing Frequency;Subscription Last Billed Cycle Amount;Subscription Last Billed Currency Code', 'sub_1;ctm_1;active;2026-01-10T10:00:00Z;month;1;19.50;EUR'].join('\n');
    const imp = paddle(csv, { currency: 'EUR' });
    expect(imp.errors).toEqual([]);
    expect(imp.currency).toBe('EUR');
    expect(imp.picked).toMatchObject({ month: imp.month, mrr: 19.5 });
  });
});

describe('Paddle refusals: nothing is guessed', () => {
  const row = (cells: string) => `${P_HEAD}\n${cells}`;
  it('a Stripe-style export, and a report without billing frequency or amount', () => {
    expect(paddle('id,Customer ID,Status,Amount,Interval,Created (UTC)\nsub_1,cus_1,active,10,month,2026-01-01').errors[0]).toContain('no header row with the columns FounderKit needs from a Paddle subscriptions report');
    const noFreq = 'subscription_id,customer_id,subscription_status,subscription_created_at,subscription_billing_interval,subscription_last_billed_cycle_amount\nsub_1,ctm_1,active,2026-01-10T10:00:00Z,month,10.00';
    expect(paddle(noFreq).errors[0]).toContain('has no subscription_billing_frequency column');
    const noAmount = 'subscription_id,customer_id,subscription_status,subscription_created_at,subscription_billing_interval,subscription_billing_frequency\nsub_1,ctm_1,active,2026-01-10T10:00:00Z,month,1';
    expect(paddle(noAmount).errors[0]).toMatch(/no header row|has no subscription_last_billed_cycle_amount/);
  });

  it('several currencies, and a currency other than the workspace', () => {
    const csv = row('sub_1,ctm_1,active,2026-01-10T10:00:00Z,month,1,10.00,USD,,,\nsub_2,ctm_2,active,2026-01-10T10:00:00Z,month,1,10.00,EUR,,,');
    expect(paddle(csv).errors.join('\n')).toContain('has subscriptions in USD (1), EUR (1). MRR in several currencies needs exchange rates');
    expect(paddle(row('sub_1,ctm_1,active,2026-01-10T10:00:00Z,month,1,10.00,GBP,,,'), { currency: 'USD' }).errors.join('\n')).toContain('is in GBP and this workspace is in USD');
  });

  it('amountIs is a Stripe question: the report gives what the whole cycle charged', () => {
    const imp = paddle(row('sub_1,ctm_1,active,2026-01-10T10:00:00Z,month,1,10.00,USD,,,'), { amountIs: 'per-unit' });
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toContain('amountIs applies to Stripe exports only');
  });

  it('bad rows: unknown status, negative (prorated) amount, empty interval, billed-status without amount, missing end dates, duplicate, bad date', () => {
    const csv = row(
      [
        'sub_1,ctm_1,frozen,2026-01-10T10:00:00Z,month,1,10.00,USD,,,',
        'sub_2,ctm_2,active,2026-01-10T10:00:00Z,month,1,-4.00,USD,,,',
        'sub_3,ctm_3,active,2026-01-10T10:00:00Z,,,10.00,USD,,,',
        'sub_4,ctm_4,active,2026-01-10T10:00:00Z,month,1,,USD,,,',
        'sub_5,ctm_5,canceled,2026-01-10T10:00:00Z,month,1,10.00,USD,,,',
        'sub_6,ctm_6,paused,2026-01-10T10:00:00Z,month,1,10.00,USD,,,',
        'sub_7,ctm_7,active,2026-01-10T10:00:00Z,month,1,10.00,USD,,,',
        'sub_7,ctm_7,active,2026-01-10T10:00:00Z,month,1,10.00,USD,,,',
        'sub_8,ctm_8,active,10/01/2026,month,1,10.00,USD,,,',
        'sub_9,,active,2026-01-10T10:00:00Z,month,1,10.00,USD,,,',
      ].join('\n'),
    );
    const e = paddle(csv).errors.join('\n');
    expect(e).toContain('line 2 (sub_1): status "frozen" is not one of Paddle\'s subscription statuses (active, past_due, trialing, paused, canceled)');
    expect(e).toContain('line 3 (sub_2): subscription_last_billed_cycle_amount is negative (-4.00)');
    expect(e).toContain('line 4 (sub_3): subscription_billing_interval is empty: Paddle leaves it empty when the billing cadence is not an exact multiple');
    expect(e).toContain('line 5 (sub_4): no subscription_last_billed_cycle_amount: it is paying according to its status');
    expect(e).toContain('line 6 (sub_5): it is canceled but has neither subscription_ends_at nor subscription_canceled_at');
    expect(e).toContain('line 7 (sub_6): it is paused but has neither subscription_paused_at nor subscription_ends_at');
    expect(e).toContain('line 9 (sub_7): subscription sub_7 is also on line 8');
    expect(e).toContain('line 10 (sub_8): subscription_created_at "10/01/2026" is not a date FounderKit reads');
    expect(e).toContain('line 11 (sub_9): no customer_id');
  });

  it('only trialing or never-billed subscriptions: no MRR; warns when no canceled subscription is in the report', () => {
    expect(paddle(row('sub_1,ctm_1,trialing,2026-01-10T10:00:00Z,month,1,5.00,USD,,,')).errors[0]).toContain('has no paying subscriptions');
    expect(paddle(row('sub_1,ctm_1,active,2026-01-10T10:00:00Z,month,1,10.00,USD,,,'), { currentMonth: '2026-03' }).warnings.join('\n')).toContain('no canceled subscriptions. If the report was filtered by status or created date');
  });
});

describe('Lemon Squeezy subscriptions export: MRR month by month (fixtures/lemonsqueezy/subscriptions.csv)', () => {
  // Amounts are cents (subtotal, before tax), normalised by the renewal interval:
  //   A  100.00/month from Jan 10                                         -> 100
  //   B  1,200.00/year from Jan 20                                        -> 100
  //   C  50.00/month created Feb 1, first paid Feb 15 (trial_ends_at is cleared once a trial is over) -> 50 from Feb
  //   D  80.00/month Feb 5, expired Apr 10                                -> 80 in Feb, Mar; churn Apr
  //   E  40.00/month Mar 3, cancelled: valid until ends_at Jun 15         -> 40 Mar to May; churn Jun
  //   F  200.00/month from Jan 5, plus 30.00/month from May 12            -> 230 from May (expansion 30)
  //   G  on trial; L test mode; M usage-based                             -> not MRR
  //   H  60.00/month from Jan 15, paused (updated_at May 20)              -> 60 Jan to Apr; churn May
  //   I  25.00/month from Mar 1, unpaid (updated_at Jun 8)                -> 25 Mar to May; churn Jun
  //   J  600.00/year past_due from May 1                                  -> 50 from May
  //   K  40.00/month Jan 15 expired Feb 20; again from Jun 3              -> reactivation Jun
  // Jan 500 | Feb 590 (+C50 +D80 -K40) | Mar 655 (+E40 +I25) | Apr 575 (-D80) | May 595 (-H60 +F30 +J50) | Jun 570 (-E40 -I25 +K40)
  const expected = [
    { month: '2026-01', mrr: 500, newMrr: 500, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 5, newCustomers: 5, churnedCustomers: 0 },
    { month: '2026-02', mrr: 590, newMrr: 130, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 40, customers: 6, newCustomers: 2, churnedCustomers: 1 },
    { month: '2026-03', mrr: 655, newMrr: 65, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 8, newCustomers: 2, churnedCustomers: 0 },
    { month: '2026-04', mrr: 575, newMrr: 0, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 80, customers: 7, newCustomers: 0, churnedCustomers: 1 },
    { month: '2026-05', mrr: 595, newMrr: 50, reactivationMrr: 0, expansionMrr: 30, contractionMrr: 0, churnedMrr: 60, customers: 7, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-06', mrr: 570, newMrr: 0, reactivationMrr: 40, expansionMrr: 0, contractionMrr: 0, churnedMrr: 65, customers: 6, newCustomers: 0, churnedCustomers: 2 },
  ];

  it('computes every month by hand; a cancelled subscription counts until ends_at', () => {
    const imp = lemon(fixture('lemonsqueezy', 'subscriptions.csv'));
    expect(imp.errors).toEqual([]);
    expect(imp.source).toBe('lemonsqueezy');
    expect(imp.rows).toBe(15);
    expect(imp.currency).toBe('USD');
    expect(imp.month).toBe('2026-06');
    expect(shape(imp)).toEqual(expected);
    expect(imp.picked!.logoChurnPct).toBeCloseTo((2 / 7) * 100, 12);
    // E is still paying at the end of May (cancelled, valid until Jun 15) and gone at the end of June.
    expect(imp.months.find((m) => m.month === '2026-05')!.mrr).toBe(595);
  });

  it('says what it left out, and that pause and unpaid dates are updated_at', () => {
    const imp = lemon(fixture('lemonsqueezy', 'subscriptions.csv'));
    const out = imp.notImported.join('\n');
    expect(out).toContain('1 subscription on trial: not in MRR until the trial ends and they pay: ls_G1');
    expect(out).toContain('1 subscription test mode: not real revenue: ls_L1');
    expect(out).toContain('1 subscription usage-based billing: the amount varies with usage');
    expect(out).toContain('Columns not used: status_formatted, tax.');
    const warn = imp.warnings.join('\n');
    expect(warn).toContain('1 paused subscription stops counting at its updated_at date');
    expect(warn).toContain('1 unpaid subscription stops counting at its updated_at date');
    expect(warn).toContain('a plan change on the same subscription replaces it');
    expect(warn).not.toContain('clears trial_ends_at'); // the file has first_paid_at
  });

  it('a free trial is counted from the first payment when first_paid_at is there, and says so when it is not', () => {
    const withFirst = lemon(`${L_HEAD},first_paid_at\nls_1,cus_1,active,2026-01-20T10:00:00Z,,,month,1,USD,5000,0,2026-02-10T10:00:00Z`);
    expect(withFirst.months[0]!.month).toBe('2026-02');
    const without = lemon(`${L_HEAD}\nls_1,cus_1,active,2026-01-20T10:00:00Z,,,month,1,USD,5000,0`);
    expect(without.months[0]!.month).toBe('2026-01');
    expect(without.warnings.join('\n')).toContain('Lemon Squeezy clears trial_ends_at once a trial is over');
  });

  it('plans the scorecard fields and the scorecard reads them back', () => {
    const imp = lemon(fixture('lemonsqueezy', 'subscriptions.csv'));
    const ws = { metrics: { mrr: 400, newMrr: 5 } };
    const plan = subscriptionPlan(imp, ws);
    expect(plan.metrics).toEqual({ mrr: 570, newMrr: 40, expansionMrr: 0, churnedMrr: 65, contractionMrr: 0, customers: 6, newCustomers: 0 });
    expect(describeSubscriptionPlan(imp, plan, 'USD').join('\n')).toContain('Read 15 subscriptions from the Lemon Squeezy export (12 paying subscriptions)');
    const r = computeMetrics({ ...ws.metrics, ...plan.metrics });
    expect(r.startMrr).toBe(595);
    expect(r.netNewMrr).toBe(-25);
    const by = (k: string) => r.metrics.find((m) => m.key === k)!;
    expect(by('growth').value).toBeCloseTo((-25 / 595) * 100, 9);
    expect(by('revenueChurn').value).toBeCloseTo((65 / 595) * 100, 9);
  });

  it('unit_price is per unit (times the quantity); the interval quantity divides; customers can be identified by email', () => {
    const csv = ['id,user_email,status,created_at,renewal_interval_unit,renewal_interval_quantity,quantity,currency,unit_price', 'ls_1,Ann@Example.com,active,2026-01-10T10:00:00Z,month,1,3,USD,2000', 'ls_2,ann@example.com,active,2026-01-11T10:00:00Z,month,3,1,USD,3000'].join('\n');
    const imp = lemon(csv, { currentMonth: '2026-02' });
    expect(imp.errors).toEqual([]);
    expect(imp.subscriptions.map((s) => s.mrrCents)).toEqual([6000, 1000]);
    expect(imp.picked).toMatchObject({ mrr: 70, customers: 1 }); // two subscriptions of one customer (email, case folded)
  });
});

describe('Lemon Squeezy refusals: nothing is guessed', () => {
  const row = (cells: string) => `${L_HEAD}\n${cells}`;
  it('amounts that include tax, cents written as decimals, tax-inclusive invoices', () => {
    const total = 'id,customer_id,status,created_at,renewal_interval_unit,total\nls_1,cus_1,active,2026-01-10T10:00:00Z,month,1190';
    expect(lemon(total).errors[0]).toContain('the amount column (total) is the order or invoice total, which includes tax');
    expect(lemon(row('ls_1,cus_1,active,2026-01-10T10:00:00Z,,,month,1,USD,49.00,0')).errors.join('\n')).toContain('subtotal "49.00" is not a whole number of cents (Lemon Squeezy amounts are in cents: 4900 is 49.00)');
    const inclusive = 'id,customer_id,status,created_at,renewal_interval_unit,subtotal,tax_inclusive\nls_1,cus_1,active,2026-01-10T10:00:00Z,month,4900,true';
    expect(lemon(inclusive).errors.join('\n')).toContain('its invoice is tax inclusive (tax_inclusive is true)');
  });

  it('a discount until list prices are chosen; amountIs is not a Lemon Squeezy question', () => {
    const csv = row('ls_1,cus_1,active,2026-01-10T10:00:00Z,,,month,1,USD,4900,1000');
    expect(lemon(csv).errors.join('\n')).toContain('it has a discount (discount_total 1000)');
    const listed = lemon(csv, { coupons: 'list-price' });
    expect(listed.errors).toEqual([]);
    expect(listed.picked!.mrr).toBe(49);
    expect(listed.warnings.join('\n')).toContain('counted at the subtotal, before the discount');
    expect(lemon(csv, { amountIs: 'total' }).errors[0]).toContain('amountIs applies to Stripe exports only');
  });

  it('several currencies; cancelled, expired, paused and unpaid without the date they need; unknown status; no header', () => {
    expect(lemon(row('ls_1,cus_1,active,2026-01-10T10:00:00Z,,,month,1,USD,4900,0\nls_2,cus_2,active,2026-01-10T10:00:00Z,,,month,1,EUR,4900,0')).errors.join('\n')).toContain('USD (1), EUR (1)');
    const e = lemon(
      row(
        [
          'ls_1,cus_1,cancelled,2026-01-10T10:00:00Z,,,month,1,USD,4900,0',
          'ls_2,cus_2,expired,2026-01-10T10:00:00Z,,,month,1,USD,4900,0',
          'ls_3,cus_3,paused,2026-01-10T10:00:00Z,,,month,1,USD,4900,0',
          'ls_4,cus_4,frozen,2026-01-10T10:00:00Z,,,month,1,USD,4900,0',
        ].join('\n'),
      ),
    ).errors.join('\n');
    expect(e).toContain('line 2 (ls_1): it is cancelled but has no ends_at date');
    expect(e).toContain('line 3 (ls_2): it is expired but has no ends_at date');
    expect(e).toContain('line 5 (ls_4): status "frozen" is not one of Lemon Squeezy\'s subscription statuses (on_trial, active, paused, past_due, unpaid, cancelled, expired)');
    const noUpdated = 'id,customer_id,status,created_at,renewal_interval_unit,subtotal\nls_3,cus_3,paused,2026-01-10T10:00:00Z,month,4900';
    expect(lemon(noUpdated).errors.join('\n')).toContain('it is paused but has no updated_at date');
    expect(lemon('id,Customer ID,Status,Amount,Interval,Created (UTC)\nls_1,c,active,10,month,2026-01-01').errors[0]).toContain('(Amount) is the order or invoice total, which includes tax');
    expect(lemon('Month,Cash\n2026-01,100').errors[0]).toContain('no header row with the columns FounderKit needs from a Lemon Squeezy subscriptions export');
  });
});

describe('property: MRR = previous + new + reactivation + expansion - contraction - churned, per vendor', () => {
  let seed = 424242;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const iso = (t: number): string => new Date(t).toISOString();
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;

  const check = (imp: ReturnType<typeof paddle>): void => {
    if (!imp.ok) {
      expect(imp.errors[0]).toContain('no paying subscriptions');
      return;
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
  };

  it('Paddle: 200 random reports (statuses, intervals and frequencies, trials, pauses, cancellations)', () => {
    for (let run = 0; run < 200; run += 1) {
      const rows = [P_HEAD + ',subscription_trial_ended_at'];
      const n = 1 + Math.floor(rnd() * 25);
      for (let c = 0; c < n; c += 1) {
        for (let s = 0, subs = 1 + Math.floor(rnd() * 3); s < subs; s += 1) {
          const start = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 700) * 86_400_000 + Math.floor(rnd() * 86_400_000);
          const status = pick(['active', 'active', 'past_due', 'canceled', 'canceled', 'paused', 'trialing']);
          const stop = iso(start + Math.floor(rnd() * 500) * 86_400_000);
          const trial = rnd() < 0.2 ? iso(start + Math.floor(rnd() * 30) * 86_400_000) : '';
          const interval = pick(['month', 'year', 'week', 'day']);
          const frequency = interval === 'day' ? 1 + Math.floor(rnd() * 30) : 1 + Math.floor(rnd() * 3);
          const amount = (Math.floor(rnd() * 50_000) / 100).toFixed(2);
          const canceled = status === 'canceled' ? stop : '';
          const paused = status === 'paused' ? stop : '';
          rows.push([`sub_${c}_${s}`, `ctm_${c}`, status, iso(start), interval, frequency, amount, 'USD', canceled, canceled, paused, trial].join(','));
        }
      }
      check(paddle(rows.join('\n'), { currentMonth: '2026-01' }));
    }
  });

  it('Lemon Squeezy: 200 random exports (statuses, intervals, cents, trials, grace periods, pauses)', () => {
    for (let run = 0; run < 200; run += 1) {
      const rows = [`${L_HEAD},first_paid_at`];
      const n = 1 + Math.floor(rnd() * 25);
      for (let c = 0; c < n; c += 1) {
        for (let s = 0, subs = 1 + Math.floor(rnd() * 3); s < subs; s += 1) {
          const start = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 700) * 86_400_000 + Math.floor(rnd() * 86_400_000);
          const status = pick(['active', 'active', 'past_due', 'cancelled', 'expired', 'paused', 'unpaid', 'on_trial']);
          const later = iso(start + Math.floor(rnd() * 500) * 86_400_000);
          const interval = pick(['month', 'year', 'week', 'day']);
          const quantity = interval === 'day' ? 1 + Math.floor(rnd() * 30) : 1 + Math.floor(rnd() * 3);
          const cents = Math.floor(rnd() * 5_000_000);
          const first = rnd() < 0.2 ? iso(start + Math.floor(rnd() * 30) * 86_400_000) : '';
          const ends = status === 'cancelled' || status === 'expired' ? later : '';
          rows.push([`ls_${c}_${s}`, `cus_${c}`, status, iso(start), ends, later, interval, quantity, 'USD', cents, 0, first].join(','));
        }
      }
      check(lemon(rows.join('\n'), { currentMonth: '2026-01' }));
    }
  });
});
