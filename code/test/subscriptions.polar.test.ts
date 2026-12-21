/**
 * The Polar subscriptions import (`POLAR` in `src/subscription-profiles.ts`, on the shared engine in
 * `src/subscriptions.ts`). The fixtures are written the way Polar's server writes the dashboard's "Export CSV"
 * (`server/polar/subscription/export.py` in github.com/polarsource/polar): Python's csv module, CRLF, amounts as the
 * stored cents divided by 100 ("50.0"), dates in ISO 8601 with the chosen time zone's offset, "3 months" for an
 * interval count above 1, no subscription id, rows newest first. `subscriptions-hong-kong.csv` is the same export in
 * UTC+08:00. MRR month by month is worked by hand below; the roll-forward holds on 200 random exports.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../src/metrics';
import { describeSubscriptionPlan, subscriptionPlan, type SubscriptionOptions } from '../src/subscriptions';
import { readSubscriptionExport } from '../src/subscription-profiles';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'polar');
const fixture = (name: string): string => readFileSync(path.join(FIX, name), 'utf8');
const polar = (csv: string, opts: SubscriptionOptions = {}) => readSubscriptionExport('polar', csv, 'polar.csv', { currentMonth: '2026-07', ...opts });

const shape = (imp: ReturnType<typeof polar>) =>
  imp.months.map((m) => ({ month: m.month, mrr: m.mrr, newMrr: m.newMrr, reactivationMrr: m.reactivationMrr, expansionMrr: m.expansionMrr, contractionMrr: m.contractionMrr, churnedMrr: m.churnedMrr, customers: m.customers, newCustomers: m.newCustomers, churnedCustomers: m.churnedCustomers }));

/** The minimal useful columns, in the order the dashboard lists them. */
const HEAD = 'Started At,Status,Billing Interval,Current Period End,Canceled At,Ends At,Ended At,Email,Currency,Net Amount';
const row = (...cells: string[]): string => `${HEAD}\r\n${cells.join('\r\n')}\r\n`;

describe('Polar subscriptions export: MRR month by month (fixtures/polar/subscriptions.csv)', () => {
  // Month-end MRR (00:00 UTC on the 1st of the next month), per customer (Email). Net Amount: the recurring amount
  // after the discount in force, without tax, every seat included; normalised by the billing interval:
  //   ann  $100/month from Jan 10; scheduled to cancel (ends Jul 10), still active          -> 100 from Jan
  //   bo   $1,200/year net from Jan 20 (Amount 1,440 includes 20% VAT: not read)              -> 100 from Jan
  //   cy   $50/month, started Feb 1 with a trial ending Feb 15                                -> 50 from Feb
  //   di   $80/month Feb 5, canceled Apr 30 20:00 UTC (May 1 04:00 in UTC+8)                  -> 80 in Feb, Mar; churn Apr
  //   ed   $150 every 3 months from Mar 3                                                     -> 50 from Mar
  //   fay  Team, 4 seats, $200/month from Jan 5; Add-on $30/month from May 12                 -> 200; 230 from May
  //   gus  trialing; ivy incomplete_expired; ned trial_ended; ola $0 (usage only)             -> not MRR
  //   hal  $60/month from Jan 15, paused at the end of its period (May 15)                    -> 60 Jan to Apr; churn May
  //   jo   $600/year past_due from May 1                                                      -> 50 from May
  //   kim  $40/month Jan 15, canceled Feb 20; a new $40/month subscription from Jun 3         -> churn Feb, reactivation Jun
  //   lu   $45/month from Apr 2 with a discount (the amount is already after it)              -> 45 from Apr
  //   max  $24 every 2 weeks from Jun 10: 24 x 52 / 12 / 2                                    -> 52 in Jun
  //   pia  $35/month from Mar 1, unpaid (ended Jun 8)                                          -> 35 Mar to May; churn Jun
  // Jan: ann100 bo100 fay200 hal60 kim40 = 500 (5 customers)
  // Feb: 500 + cy50 + di80 - kim40 = 590
  // Mar: 590 + ed50 + pia35 = 675
  // Apr: 675 - di80 + lu45 = 640
  // May: 640 - hal60 + fay30 + jo50 = 660
  // Jun: 660 - pia35 + kim40 (reactivation) + max52 = 717 (9 customers)
  const expected = [
    { month: '2026-01', mrr: 500, newMrr: 500, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 5, newCustomers: 5, churnedCustomers: 0 },
    { month: '2026-02', mrr: 590, newMrr: 130, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 40, customers: 6, newCustomers: 2, churnedCustomers: 1 },
    { month: '2026-03', mrr: 675, newMrr: 85, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 0, customers: 8, newCustomers: 2, churnedCustomers: 0 },
    { month: '2026-04', mrr: 640, newMrr: 45, reactivationMrr: 0, expansionMrr: 0, contractionMrr: 0, churnedMrr: 80, customers: 8, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-05', mrr: 660, newMrr: 50, reactivationMrr: 0, expansionMrr: 30, contractionMrr: 0, churnedMrr: 60, customers: 8, newCustomers: 1, churnedCustomers: 1 },
    { month: '2026-06', mrr: 717, newMrr: 52, reactivationMrr: 40, expansionMrr: 0, contractionMrr: 0, churnedMrr: 35, customers: 9, newCustomers: 1, churnedCustomers: 1 },
  ];

  it('computes every month by hand and picks the latest complete month', () => {
    const imp = polar(fixture('subscriptions.csv'));
    expect(imp.errors).toEqual([]);
    expect(imp.source).toBe('polar');
    expect(imp.vendor).toBe('Polar');
    expect(imp.currency).toBe('USD');
    expect(imp.rows).toBe(18);
    expect(imp.subscriptions).toHaveLength(14);
    expect(imp.month).toBe('2026-06');
    expect(shape(imp)).toEqual(expected);
    expect(imp.months[1]!.logoChurnPct).toBe(20);
    expect(imp.picked!.arpa).toBeCloseTo(717 / 9, 12);
    expect(imp.picked!.reactivatedCustomers).toBe(1);
  });

  it('reads the same export in another time zone to the same months (offsets are honoured)', () => {
    const hk = polar(fixture('subscriptions-hong-kong.csv'));
    expect(hk.errors).toEqual([]);
    expect(shape(hk)).toEqual(expected);
    // di ended at 2026-05-01T04:00:00+08:00, which is 30 April in UTC: churned in April, not May.
    expect(hk.months.find((m) => m.month === '2026-04')!.churnedMrr).toBe(80);
  });

  it('reads Net Amount, never Amount: a tax-inclusive yearly price counts without its VAT', () => {
    const imp = polar(fixture('subscriptions.csv'));
    const lines = fixture('subscriptions.csv').split('\r\n');
    const bo = lines.findIndex((l) => l.includes('bo@example.de')) + 1;
    expect(lines[bo - 1]).toContain(',1440.0,usd,,1200.0');
    expect(imp.subscriptions.find((s) => s.id === `line ${bo}`)!.mrrCents).toBe(10000);
  });

  it('a subscription scheduled to cancel stays in MRR; paused stops at its period end, unpaid at Ended At', () => {
    const imp = polar(fixture('subscriptions.csv'));
    const byEmail = (e: string) => imp.subscriptions.filter((s) => s.customer === e);
    expect(byEmail('ann@example.com')[0]!.to).toBeUndefined();
    expect(byEmail('hal@example.com')[0]!.to).toBe(Date.UTC(2026, 4, 15, 10));
    expect(byEmail('pia@example.com')[0]!.to).toBe(Date.UTC(2026, 5, 8, 10));
    expect(byEmail('cy@example.com')[0]!.from).toBe(Date.UTC(2026, 1, 15, 10)); // from the end of the trial
    expect(byEmail('fay@example.com').map((s) => s.mrrCents).sort((a, b) => a - b)).toEqual([3000, 20000]);
  });

  it('says what it left out and the Polar-specific limits', () => {
    const imp = polar(fixture('subscriptions.csv'));
    const out = imp.notImported.join('\n');
    expect(out).toMatch(/1 subscription trialing: not in MRR until the trial ends and they pay: line \d+\./);
    expect(out).toMatch(/1 subscription trial ended without a payment method, so they never paid: line \d+\./);
    expect(out).toMatch(/1 subscription incomplete: the first payment was never confirmed, so they never counted: line \d+\./);
    expect(out).toMatch(/1 subscription free or usage-only \(Net Amount 0\): left out of MRR/);
    expect(out).toContain('Columns not used: Seats, Trial Start, Cancels At Period End, Cancellation Reason, Customer Name, Billing Name, Billing Country, Product.');
    const warn = imp.warnings.join('\n');
    expect(warn).toContain("1 subscription has a discount: Polar's amounts are after the discount in force today");
    expect(warn).toContain('Usage (metered) charges are not in a subscription');
    expect(warn).toContain('A subscription scheduled to cancel is still active');
    expect(warn).not.toContain('billed once per interval'); // "3 months" carries its own count
    expect(warn).not.toContain('no Trial End column');
  });

  it('plans the scorecard fields and the scorecard reads them back', () => {
    const imp = polar(fixture('subscriptions.csv'), { month: '2026-05' });
    const ws = { metrics: { mrr: 500, salesMarketingSpend: 900 } };
    const plan = subscriptionPlan(imp, ws);
    expect(plan.metrics).toEqual({ mrr: 660, newMrr: 50, expansionMrr: 30, churnedMrr: 60, contractionMrr: 0, customers: 8, newCustomers: 1 });
    expect(describeSubscriptionPlan(imp, plan, 'USD').join('\n')).toContain('Read 18 subscriptions from the Polar export (14 paying subscriptions)');
    const r = computeMetrics({ ...ws.metrics, ...plan.metrics });
    expect(r.startMrr).toBe(640);
    expect(r.netNewMrr).toBe(20);
    const by = (k: string) => r.metrics.find((m) => m.key === k)!;
    expect(by('growth').value).toBeCloseTo((20 / 640) * 100, 9);
    expect(by('arpa').value).toBeCloseTo(660 / 8, 9);
  });

  it('the fewest columns that work: no Trial End or Discount column is said, not guessed', () => {
    const imp = polar(row('2026-01-10T10:00:00+00:00,active,month,2026-07-10T10:00:00+00:00,,,,a@example.com,eur,19.5', '2026-02-01T09:30:00.250000+00:00,active,year,2027-02-01T09:30:00.250000+00:00,,,,b@example.com,eur,120.0'), { currency: 'EUR' });
    expect(imp.errors).toEqual([]);
    expect(imp.currency).toBe('EUR');
    expect(imp.picked).toMatchObject({ month: '2026-06', mrr: 29.5, customers: 2 });
    const warn = imp.warnings.join('\n');
    expect(warn).toContain('The export has no Trial End column');
    expect(warn).toContain("The export has no Discount column: Polar's amounts are after the discount in force today");
    expect(warn).toContain('The export has no canceled subscriptions. If it was filtered by status or by start date');
  });
});

describe('Polar refusals: nothing is guessed', () => {
  it("the dashboard's default columns: Amount may include tax, so Net Amount is asked for", () => {
    const defaults = 'Email,Started At,Product,Amount,Currency,Status,Billing Interval\r\na@example.com,2026-01-10T10:00:00+00:00,Pro,12.0,eur,active,month\r\n';
    const imp = polar(defaults);
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toContain('the export has "Amount" but not "Net Amount"');
    expect(imp.errors[0]).toContain('Location based');
    expect(imp.errors[0]).toContain('export again ticking Net Amount');
  });

  it('a file from another billing system, and a Polar file without Currency or Billing Interval', () => {
    expect(polar('id,Customer ID,Status,Amount,Interval,Created (UTC)\nsub_1,cus_1,active,10,month,2026-01-01').errors[0]).toContain('no header row with the columns FounderKit needs from a Polar subscriptions export: Email, Status, Net Amount, Currency, Billing Interval, Started At. In the Polar dashboard open Sales, Subscriptions');
    expect(polar('Email,Started At,Status,Billing Interval,Net Amount\r\na@example.com,2026-01-10T10:00:00+00:00,active,month,10.0\r\n').errors[0]).toContain('has no Currency column');
    expect(polar('Email,Started At,Status,Currency,Net Amount\r\na@example.com,2026-01-10T10:00:00+00:00,active,usd,10.0\r\n').errors[0]).toContain('has no Billing Interval column');
  });

  it('several currencies (Polar charges in local currencies and has no currency filter), and another workspace currency', () => {
    const two = polar(row('2026-01-10T10:00:00+00:00,active,month,,,,,a@example.com,usd,10.0', '2026-01-11T10:00:00+00:00,active,month,,,,,b@example.com,eur,9.0'));
    expect(two.errors.join('\n')).toContain('has subscriptions in USD (1), EUR (1). MRR in several currencies needs exchange rates');
    expect(two.errors.join('\n')).toContain('its export has no currency filter: split the file by its Currency column');
    expect(polar(row('2026-01-10T10:00:00+00:00,active,month,,,,,a@example.com,gbp,10.0'), { currency: 'USD' }).errors.join('\n')).toContain('is in GBP and this workspace is in USD');
  });

  it('currencies without hundredths: the export divides by 100 and the docs do not say what a JPY amount is in', () => {
    const e = polar(row('2026-01-10T10:00:00+00:00,active,month,,,,,a@example.com,jpy,15.0')).errors.join('\n');
    expect(e).toContain('polar.csv, line 2: its currency is JPY, which has no hundredths');
  });

  it('amountIs is a Stripe question: Net Amount is what the whole cycle charges', () => {
    const imp = polar(row('2026-01-10T10:00:00+00:00,active,month,,,,,a@example.com,usd,10.0'), { amountIs: 'per-unit' });
    expect(imp.ok).toBe(false);
    expect(imp.errors[0]).toContain('amountIs applies to Stripe exports only');
  });

  it('bad rows: unknown status, negative amount, odd interval, ended or paused without the date they need, identical rows, bad date, no email', () => {
    const e = polar(
      row(
        '2026-01-10T10:00:00+00:00,frozen,month,,,,,a@example.com,usd,10.0',
        '2026-01-10T10:00:00+00:00,active,month,,,,,b@example.com,usd,-4.0',
        '2026-01-10T10:00:00+00:00,active,fortnight,,,,,c@example.com,usd,10.0',
        '2026-01-10T10:00:00+00:00,canceled,month,,,,,d@example.com,usd,10.0',
        '2026-01-10T10:00:00+00:00,unpaid,month,,,,,e@example.com,usd,10.0',
        '2026-01-10T10:00:00+00:00,paused,month,,,,,f@example.com,usd,10.0',
        '2026-01-10T10:00:00.123456+00:00,active,month,,,,,g@example.com,usd,10.0',
        '2026-01-10T10:00:00.123456+00:00,active,month,,,,,g@example.com,usd,10.0',
        '10/01/2026,active,month,,,,,h@example.com,usd,10.0',
        '2026-01-10T10:00:00+00:00,active,month,,,,,,usd,10.0',
      ),
    ).errors.join('\n');
    expect(e).toContain('line 2: status "frozen" is not one of Polar\'s subscription statuses (active, past_due, trialing, trial_ended, paused, canceled, unpaid, incomplete, incomplete_expired)');
    expect(e).toContain('line 3: Net Amount is negative (-4.0)');
    expect(e).toContain('line 4: Billing Interval "fortnight" is not day, week, month or year');
    expect(e).toContain('line 5: it is canceled but has no Ended At, Ends At or Canceled At date');
    expect(e).toContain('line 6: it is unpaid but has no Ended At, Ends At or Canceled At date');
    expect(e).toContain('line 7: it is paused but has no Current Period End');
    expect(e).toContain('line 9: it is identical, cell for cell, to line 8');
    expect(e).toContain('line 10: Started At "10/01/2026" is not a date FounderKit reads');
    expect(e).toContain('line 11: no Email');
  });

  it('only trials, incomplete and free subscriptions: no MRR', () => {
    const imp = polar(row('2026-01-10T10:00:00+00:00,trialing,month,,,,,a@example.com,usd,10.0', '2026-01-10T10:00:00+00:00,active,month,,,,,b@example.com,usd,0.0', '2026-01-10T10:00:00+00:00,incomplete,month,,,,,c@example.com,usd,10.0'));
    expect(imp.errors[0]).toContain('has no paying subscriptions');
  });
});

describe('property: MRR = previous + new + reactivation + expansion - contraction - churned (Polar)', () => {
  let seed = 20261222;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
  // Python's isoformat in a fixed offset: microseconds only when not zero.
  const iso = (t: number, offsetMin: number): string => {
    const d = new Date(t + offsetMin * 60_000);
    const us = (t % 1000) * 1000;
    const sign = offsetMin < 0 ? '-' : '+';
    const o = Math.abs(offsetMin);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${us ? `.${pad(us, 6)}` : ''}${sign}${pad(Math.floor(o / 60))}:${pad(o % 60)}`;
  };
  // Python's repr of cents / 100: "12.0", "12.5", "12.34".
  const py = (cents: number): string => {
    const s = (cents / 100).toString();
    return s.includes('.') ? s : `${s}.0`;
  };

  it('200 random exports (statuses, intervals with counts, offsets, trials, pauses, cancellations, discounts, tax-inclusive amounts)', () => {
    let paying = 0;
    for (let run = 0; run < 200; run += 1) {
      const offset = pick([0, 0, 480, -300, 330]);
      const rows = ['Started At,Status,Billing Interval,Current Period End,Trial End,Canceled At,Ends At,Ended At,Email,Amount,Currency,Discount,Net Amount'];
      const n = 1 + Math.floor(rnd() * 25);
      for (let c = 0; c < n; c += 1) {
        for (let s = 0, subs = 1 + Math.floor(rnd() * 3); s < subs; s += 1) {
          const start = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 700) * 86_400_000 + Math.floor(rnd() * 86_400_000) + (rnd() < 0.5 ? Math.floor(rnd() * 1000) : 0);
          const status = pick(['active', 'active', 'past_due', 'canceled', 'canceled', 'unpaid', 'paused', 'trialing', 'trial_ended', 'incomplete_expired']);
          const later = start + Math.floor(rnd() * 500) * 86_400_000 + Math.floor(rnd() * 86_400_000);
          const trial = rnd() < 0.2 ? iso(start + Math.floor(rnd() * 30) * 86_400_000, offset) : '';
          const unit = pick(['month', 'year', 'week', 'day']);
          const count = rnd() < 0.7 ? 1 : 2 + Math.floor(rnd() * 5);
          const interval = count === 1 ? unit : `${count} ${unit}s`;
          const net = rnd() < 0.1 ? 0 : Math.floor(rnd() * 50_000);
          const gross = rnd() < 0.5 ? net : Math.round(net * 1.2);
          const ended = status === 'canceled' || status === 'unpaid' ? iso(later, offset) : '';
          const periodEnd = iso(status === 'paused' ? later : start + 30 * 86_400_000, offset);
          rows.push([iso(start, offset), status, interval, periodEnd, trial, ended, ended, ended, `c${c}@example.com`, py(gross), 'usd', rnd() < 0.2 ? 'SAVE10' : '', py(net)].join(','));
        }
      }
      const imp = polar(`${rows.join('\r\n')}\r\n`, { currentMonth: '2026-01' });
      if (!imp.ok) {
        expect(imp.errors[0]).toContain('no paying subscriptions');
        continue;
      }
      paying += 1;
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
    expect(paying).toBeGreaterThan(150);
  });
});
