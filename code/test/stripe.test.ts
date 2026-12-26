/**
 * The Stripe subscriptions import (`src/stripe.ts`): MRR month by month and its movements from hand-built
 * exports, worked by hand below; Stripe's own worked example; the MRR roll-forward as a property; refusals.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../src/metrics';
import { describeStripePlan, readStripeDate, readStripeSubscriptions, stripePlan, type StripeOptions } from '../src/stripe';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'stripe');
const fixture = (name: string): string => readFileSync(path.join(FIX, name), 'utf8');
const read = (name: string, opts: StripeOptions = {}) => readStripeSubscriptions(fixture(name), name, { currentMonth: '2026-07', ...opts });
const HEAD = 'id,Customer ID,Status,Quantity,Currency,Interval,Amount,Created (UTC),Trial End (UTC),Canceled At (UTC),Ended At (UTC),Coupon';

describe('Stripe subscriptions export: MRR month by month (fixtures/stripe/subscriptions.csv)', () => {
  // Month-end MRR (measured at 00:00 UTC on the 1st of the next month), per customer:
  //   A  $100/month from Jan 10                          -> 100 from Jan
  //   B  $1,200/year from Jan 20                          -> 1200 / 12 = 100 from Jan
  //   C  $50/month, trial to Feb 15                        -> 50 from Feb (the trial is not MRR)
  //   D  $80/month Feb 5, canceled (ended) Apr 10          -> 80 in Feb and Mar, churned in Apr
  //   E  $50/month Mar 3, replaced May 12 by $150/month    -> 50 in Mar, Apr; 150 from May (expansion 100)
  //   F  $200/month Jan 5, replaced Apr 20 by $120/month   -> 200 to Mar; 120 from Apr (contraction 80)
  //   G  trialing (not MRR), H incomplete (never paid), I canceled during its trial (never paid)
  //   K  $600/year past_due from May 1                     -> 50 from May (past_due counts, as in Stripe)
  //   L  $40/month Jan 15, ended Feb 20; again Jun 3       -> 40 in Jan, churned in Feb, reactivated in Jun
  // Jan: A100 B100 F200 L40                      = 440  new 440 (4 customers)
  // Feb: 440 + C50 + D80 - L40                   = 530  new 130 (2), churned 40 (1 of 4: 25%)
  // Mar: 530 + E50                               = 580  new 50 (1)
  // Apr: 580 - D80 (churn) - F80 (contraction)   = 420  churned 1 of 6 (16.7%)
  // May: 420 + E100 (expansion) + K50 (new)      = 570
  // Jun: 570 + L40 (reactivation)                = 610  7 customers, ARPA 610 / 7
  const expected = [
    { month: '2026-01', mrr: 440, newMrr: 440, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 4, newCustomers: 4, churnedCustomers: 0 },
    { month: '2026-02', mrr: 530, newMrr: 130, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 40, customers: 5, newCustomers: 2, churnedCustomers: 1 },
    { month: '2026-03', mrr: 580, newMrr: 50, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 6, newCustomers: 1, churnedCustomers: 0 },
    { month: '2026-04', mrr: 420, newMrr: 0, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 80, churnedMrr: 80, customers: 5, newCustomers: 0, churnedCustomers: 1 },
    { month: '2026-05', mrr: 570, newMrr: 50, reactivationMrr: 0, expansionMrr: 100, contractionMrr: 0, churnedMrr: 0, customers: 6, newCustomers: 1, churnedCustomers: 0 },
    { month: '2026-06', mrr: 610, newMrr: 0, reactivationMrr: 40, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 7, newCustomers: 0, churnedCustomers: 0 },
  ];

  it('computes every month by hand and picks the latest complete month (June when this is July)', () => {
    const imp = read('subscriptions.csv');
    expect(imp.errors).toEqual([]);
    expect(imp.ok).toBe(true);
    expect(imp.currency).toBe('USD');
    expect(imp.rows).toBe(14);
    expect(imp.month).toBe('2026-06');
    expect(imp.months.map((m) => ({ month: m.month, mrr: m.mrr, newMrr: m.newMrr, reactivationMrr: m.reactivationMrr, expansionMrr: m.expansionMrr, contractionMrr: m.contractionMrr, churnedMrr: m.churnedMrr, customers: m.customers, newCustomers: m.newCustomers, churnedCustomers: m.churnedCustomers }))).toEqual(expected);
    expect(imp.months[1]!.logoChurnPct).toBe(25);
    expect(imp.months[3]!.logoChurnPct).toBeCloseTo(100 / 6, 12);
    expect(imp.picked!.arpa).toBeCloseTo(610 / 7, 12);
    expect(imp.picked!.reactivatedCustomers).toBe(1);
    expect(imp.nrr12).toBeNull();
  });

  it('lists what it left out and why: trialing, incomplete, canceled during the trial, unused columns', () => {
    const imp = read('subscriptions.csv');
    const out = imp.notImported.join('\n');
    expect(out).toContain('1 subscription trialing: not in MRR until the trial ends and they pay (Stripe excludes trials): sub_G1');
    expect(out).toContain('1 subscription incomplete: the first payment never succeeded, so they never counted: sub_H1');
    expect(out).toContain('1 subscription ended before they paid (canceled during a trial, say): sub_I1');
    expect(out).toContain('Columns not used: Customer Email, Plan, Product, Current Period End (UTC), Trial Start (UTC), Cancel At Period End.');
    const warn = imp.warnings.join('\n');
    expect(warn).toContain('no Interval Count column');
    expect(warn).toContain("today's price");
  });

  it('a month given explicitly: April, with its churn and contraction', () => {
    const imp = read('subscriptions.csv', { month: '2026-04' });
    expect(imp.month).toBe('2026-04');
    expect(imp.months).toHaveLength(4);
    expect(imp.picked).toMatchObject({ startMrr: 580, mrr: 420, churnedMrr: 80, contractionMrr: 80, startCustomers: 6, customers: 5 });
  });

  it('plans the scorecard fields (reactivation inside new MRR) and the scorecard reads them back', () => {
    const imp = read('subscriptions.csv');
    const ws = { metrics: { mrr: 500, newMrr: 20, customers: 3, salesMarketingSpend: 900 } };
    const plan = stripePlan(imp, ws);
    expect(plan.metrics).toEqual({ mrr: 610, newMrr: 40, expansionMrr: 0, churnedMrr: 0, contractionMrr: 0, customers: 7, newCustomers: 0 });
    expect(plan.changes.map((c) => [c.field, c.from, c.to])).toEqual([
      ['mrr', 500, 610],
      ['newMrr', 20, 40],
      ['expansionMrr', null, 0],
      ['churnedMrr', null, 0],
      ['contractionMrr', null, 0],
      ['customers', 3, 7],
      ['newCustomers', null, 0],
    ]);
    const lines = describeStripePlan(imp, plan, 'USD').join('\n');
    expect(lines).toContain('Jun 2026: MRR $570.00 + new $0.00 + reactivated $40.00 + expansion $0.00 - contraction $0.00 - churned $0.00 = $610.00; 7 customers, ARPA $87.14, logo churn 0% (0 of 6).');
    expect(lines).toContain('New MRR: $20.00 -> $40.00 (includes 1 reactivated customer)');

    // Round trip into the scorecard: May's movements graded from the imported numbers.
    const may = read('subscriptions.csv', { month: '2026-05' });
    const metrics = { ...ws.metrics, ...stripePlan(may, ws).metrics };
    const r = computeMetrics(metrics);
    expect(r.startMrr).toBe(420);
    expect(r.netNewMrr).toBe(150);
    const by = (k: string) => r.metrics.find((m) => m.key === k)!;
    expect(by('growth').value).toBeCloseTo((150 / 420) * 100, 9);
    expect(by('arpa').value).toBeCloseTo(570 / 6, 9);
    expect(by('revenueChurn').value).toBe(0);
  });

  it("Stripe's worked example: 100 x $100/month and 50 x $600/year is $12,500 of MRR", () => {
    // https://docs.stripe.com/billing/subscriptions/analytics.md, "Monthly Recurring Revenue (MRR)".
    const rows = [HEAD];
    for (let i = 0; i < 100; i += 1) rows.push(`sub_a${i},cus_a${i},active,1,usd,month,100.00,2026-01-0${(i % 9) + 1} 10:00,,,,`);
    for (let i = 0; i < 50; i += 1) rows.push(`sub_b${i},cus_b${i},active,1,usd,year,600.00,2026-01-1${i % 9} 10:00,,,,`);
    const imp = readStripeSubscriptions(rows.join('\n'), 'example', { currentMonth: '2026-02' });
    expect(imp.errors).toEqual([]);
    expect(imp.picked).toMatchObject({ month: '2026-01', mrr: 12_500, newMrr: 12_500, customers: 150, arpa: 12_500 / 150 });
  });

  it('weekly, daily and every-3-months prices are normalised to a month', () => {
    const csv = [
      'id,Customer ID,Status,Currency,Interval,Interval Count,Amount,Created (UTC)',
      'sub_w,cus_w,active,usd,week,1,12.00,2026-01-02', // 12 x 52 / 12 = 52.00
      'sub_d,cus_d,active,usd,day,1,1.00,2026-01-02', //  1 x 365 / 12 = 30.4166.. -> 30.42
      'sub_q,cus_q,active,usd,month,3,300.00,2026-01-02', // 300 / 3 = 100.00
      'sub_h,cus_h,active,usd,year,2,2400.00,2026-01-02', // 2400 / 24 = 100.00
    ].join('\n');
    const imp = readStripeSubscriptions(csv, 'x', { currentMonth: '2026-02' });
    expect(imp.errors).toEqual([]);
    expect(imp.subscriptions.map((s) => s.mrrCents)).toEqual([5200, 3042, 10000, 10000]);
    expect(imp.picked!.mrr).toBe(282.42);
  });
});

describe('net revenue retention over 12 months (fixtures/stripe/nrr-12-months.csv)', () => {
  // End of Jan 2025: X $100 and Y $100 are paying (cohort $200). Z starts in March: not in the cohort.
  // Y ends at 00:00 on 1 Aug 2025, the instant July is measured at: churned in July.
  // End of Jan 2026: X $100 + its $50 add-on (from June) = $150, Y $0 -> 150 / 200 = 75%.
  it('is the cohort paying 12 months earlier, its MRR now over then', () => {
    const imp = readStripeSubscriptions(fixture('nrr-12-months.csv'), 'nrr', { currentMonth: '2026-02' });
    expect(imp.errors).toEqual([]);
    expect(imp.month).toBe('2026-01');
    expect(imp.nrr12).toEqual({ pct: 75, from: '2025-01', thenMrr: 200, nowMrr: 150, customers: 2 });
    expect(imp.months.find((m) => m.month === '2025-07')).toMatchObject({ churnedMrr: 100, churnedCustomers: 1 });
    expect(imp.months.find((m) => m.month === '2025-06')).toMatchObject({ expansionMrr: 50 });
    expect(describeStripePlan(imp, stripePlan(imp, { metrics: { mrr: 0 } })).join('\n')).toContain('Net revenue retention over 12 months: 75% (the 2 customers paying at the end of Jan 2025: $200.00 then, $150.00 now).');
  });

  it('caps a nonsense NRR at over 1,000% instead of printing a 16-digit percentage', () => {
    const imp = readStripeSubscriptions(fixture('nrr-12-months.csv'), 'nrr', { currentMonth: '2026-02' });
    const wild = { ...imp, nrr12: { pct: 5e10, from: '2025-01', thenMrr: 0.01, nowMrr: 5e8, customers: 1 } };
    const text = describeStripePlan(wild, stripePlan(wild, { metrics: { mrr: 0 } })).join('\n');
    expect(text).toContain('Net revenue retention over 12 months: over 1,000% (the 1 customer paying at the end of Jan 2025: $0.01 then, $500,000,000.00 now).');
    expect(text).not.toMatch(/\d{7,}/);
  });

  it('is not computed with less than 12 months of history', () => {
    const imp = readStripeSubscriptions(fixture('nrr-12-months.csv'), 'nrr', { month: '2025-12', currentMonth: '2026-02' });
    expect(imp.nrr12).toBeNull();
  });
});

describe('refusals: nothing is guessed', () => {
  it('several currencies', () => {
    const imp = read('multi-currency.csv');
    expect(imp.ok).toBe(false);
    expect(imp.errors.join('\n')).toContain('has subscriptions in USD (2), EUR (1). MRR in several currencies needs exchange rates');
  });

  it('an export in another currency than the workspace', () => {
    const csv = `${HEAD}\nsub_1,cus_1,active,1,eur,month,90.00,2026-01-10,,,,`;
    const imp = readStripeSubscriptions(csv, 'x', { currency: 'USD', currentMonth: '2026-03' });
    expect(imp.errors.join('\n')).toContain('is in EUR and this workspace is in USD');
  });

  it('quantities above 1 until it is said whether Amount is per unit, and coupons until list prices are chosen', () => {
    const imp = read('seats-and-coupon.csv');
    const e = imp.errors.join('\n');
    expect(imp.ok).toBe(false);
    expect(e).toContain('subscription sub_S1 (quantity 3) has a quantity above 1');
    expect(e).toContain('(sub_T1): it has a coupon (LAUNCH25)');
    const perUnit = read('seats-and-coupon.csv', { amountIs: 'per-unit', coupons: 'list-price' });
    expect(perUnit.errors).toEqual([]);
    // 3 seats x $20 = $60, plus $480 / 12 = $40 before the coupon: $100.
    expect(perUnit.picked!.mrr).toBe(100);
    expect(perUnit.warnings.join('\n')).toContain('counted at the price before the discount');
    expect(read('seats-and-coupon.csv', { amountIs: 'total', coupons: 'list-price' }).picked!.mrr).toBe(60);
  });

  it('a quantity above 1 on a subscription that never counted (trialing, free) needs no answer', () => {
    const csv = [HEAD, 'sub_1,cus_1,active,1,usd,month,10.00,2026-01-10,,,,', 'sub_2,cus_2,trialing,5,usd,month,10.00,2026-01-10,2026-03-10,,,', 'sub_3,cus_3,active,4,usd,month,0.00,2026-01-10,,,,'].join('\n');
    const imp = readStripeSubscriptions(csv, 'x', { currentMonth: '2026-03' });
    expect(imp.errors).toEqual([]);
    expect(imp.picked!.mrr).toBe(10);
  });

  it('missing columns, cents columns, and an export that is not a subscriptions export', () => {
    expect(readStripeSubscriptions('id,Status,Amount\nsub_1,active,10', 'x').errors[0]).toContain('has no Customer ID, Interval, Created (UTC) or Start (UTC) columns');
    expect(readStripeSubscriptions('id,Customer ID,Status,unit_amount,Interval,Created\nsub_1,cus_1,active,1000,month,2026-01-01', 'x').errors[0]).toContain("is the API's amount in cents");
    expect(readStripeSubscriptions('Month,Cash\n2026-01,100', 'x').errors[0]).toContain('no header row with the columns FounderKit needs');
    expect(readStripeSubscriptions('  ', 'x').errors[0]).toBe('x is empty.');
  });

  it('a canceled subscription with no end date, an unknown status, a duplicate row, an unreadable date or amount', () => {
    const csv = [
      HEAD,
      'sub_1,cus_1,canceled,1,usd,month,10.00,2026-01-10,,,,',
      'sub_2,cus_2,frozen,1,usd,month,10.00,2026-01-10,,,,',
      'sub_3,cus_3,active,1,usd,month,10.00,2026-01-10,,,,',
      'sub_3,cus_3,active,1,usd,month,10.00,2026-01-10,,,,',
      'sub_4,cus_4,active,1,usd,month,10.00,1/2/2026,,,,',
      'sub_5,cus_5,active,1,usd,month,ten,2026-01-10,,,,',
      'sub_6,cus_6,active,1,usd,fortnight,10.00,2026-01-10,,,,',
      'sub_7,,active,1,usd,month,10.00,2026-01-10,,,,',
    ].join('\n');
    const e = readStripeSubscriptions(csv, 'x', { currentMonth: '2026-03' }).errors.join('\n');
    expect(e).toContain('line 2 (sub_1): it is canceled but has no Ended At or Canceled At date');
    expect(e).toContain('line 3 (sub_2): status "frozen" is not one of Stripe\'s subscription statuses');
    expect(e).toContain('line 5 (sub_3): subscription sub_3 is also on line 4');
    expect(e).toContain('line 6 (sub_4): Created (UTC) "1/2/2026" is not a date FounderKit reads');
    expect(e).toContain('line 7 (sub_5): Amount "ten" is not an amount');
    expect(e).toContain('line 8 (sub_6): Interval "fortnight" is not day, week, month or year');
    expect(e).toContain('line 9 (sub_7): no Customer ID');
  });

  it('an amount that reads two ways in a semicolon file, unless the decimal mark is given', () => {
    const csv = 'id;Customer ID;Status;Currency;Interval;Amount;Created (UTC)\nsub_1;cus_1;active;eur;month;1.200;2026-01-10';
    expect(readStripeSubscriptions(csv, 'x', { currentMonth: '2026-02' }).errors.join('\n')).toContain('could mean 1.200 or 1200');
    expect(readStripeSubscriptions(csv, 'x', { currentMonth: '2026-02', decimal: ',' }).picked!.mrr).toBe(1200);
  });

  it('no paying subscription, a future month, a month before the first subscription', () => {
    expect(readStripeSubscriptions(`${HEAD}\nsub_1,cus_1,trialing,1,usd,month,10.00,2026-01-10,2026-02-10,,,`, 'x').errors[0]).toContain('has no paying subscriptions');
    expect(read('subscriptions.csv', { month: '2026-08' }).errors[0]).toContain('Aug 2026 is in the future');
    expect(read('subscriptions.csv', { month: '2025-12' }).errors[0]).toContain('before the first paying subscription (Jan 2026); choose 2026-01 or later');
  });

  it('warns when the export has no canceled subscriptions (filtered to active ones?)', () => {
    const imp = readStripeSubscriptions(`${HEAD}\nsub_1,cus_1,active,1,usd,month,10.00,2026-01-10,,,,`, 'x', { currentMonth: '2026-03' });
    expect(imp.warnings.join('\n')).toContain('no canceled subscriptions');
  });
});

describe('dates', () => {
  it('reads UTC dates, ISO offsets and Unix seconds; refuses the rest', () => {
    expect(readStripeDate('2026-01-15 10:23')).toBe(Date.UTC(2026, 0, 15, 10, 23));
    expect(readStripeDate('2026-01-15T10:23:45Z')).toBe(Date.UTC(2026, 0, 15, 10, 23, 45));
    expect(readStripeDate('2026-01-01T02:00:00+08:00')).toBe(Date.UTC(2025, 11, 31, 18));
    expect(readStripeDate('1767225600')).toBe(Date.UTC(2026, 0, 1));
    expect(readStripeDate('')).toBeNull();
    expect(readStripeDate('2026-02-30')).toEqual({ error: '"2026-02-30" is not a calendar date' });
    expect(readStripeDate('Jan 5, 2026')).toHaveProperty('error');
  });
});

describe('property: MRR = previous + new + reactivation + expansion - contraction - churned, every month', () => {
  // A small seeded generator (no dependency): random customers with 1 to 3 subscriptions, monthly, yearly or
  // weekly, some canceled, some with trials, over two years.
  let seed = 12345;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const day = (t: number): string => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
  it('holds to the cent on 200 random exports, and MRR is the sum of the subscriptions paying at each month end', () => {
    for (let run = 0; run < 200; run += 1) {
      const rows = [HEAD];
      const n = 1 + Math.floor(rnd() * 25);
      for (let c = 0; c < n; c += 1) {
        const subs = 1 + Math.floor(rnd() * 3);
        for (let s = 0; s < subs; s += 1) {
          const start = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 700) * 86_400_000 + Math.floor(rnd() * 86_400_000);
          const interval = ['month', 'year', 'week'][Math.floor(rnd() * 3)]!;
          const amount = (Math.floor(rnd() * 50_000) / 100).toFixed(2);
          const trial = rnd() < 0.2 ? day(start + Math.floor(rnd() * 30) * 86_400_000) : '';
          const canceled = rnd() < 0.4;
          const end = canceled ? day(start + Math.floor(rnd() * 500) * 86_400_000) : '';
          rows.push(`sub_${c}_${s},cus_${c},${canceled ? 'canceled' : rnd() < 0.1 ? 'past_due' : 'active'},1,usd,${interval},${amount},${day(start)},${trial},${end},${end},`);
        }
      }
      const imp = readStripeSubscriptions(rows.join('\n'), `run ${run}`, { currentMonth: '2026-01' });
      if (!imp.ok) {
        // Only possible refusal: every subscription ended before paying.
        expect(imp.errors[0]).toContain('no paying subscriptions');
        continue;
      }
      let prev = 0;
      for (const m of imp.months) {
        const cents = (v: number): number => Math.round(v * 100);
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
