/**
 * SaaS metrics from a Stripe Dashboard "Subscriptions" CSV export: MRR month by month (UTC calendar months),
 * new, expansion, contraction and churned MRR, customers, logo churn, ARPA and, with 12 months of history,
 * net revenue retention. The month a founder picks goes into the scorecard's fields, so the metrics come from
 * billing data instead of typing.
 *
 * Where the rules come from (docs/ACCURACY.md, "Stripe import", has them in full):
 * - Stripe's own MRR definition, https://docs.stripe.com/billing/subscriptions/analytics.md ("Monthly Recurring
 *   Revenue (MRR)"): the monthly-normalised value of `active` and `past_due` subscriptions; trials, free plans,
 *   metered prices and tax are excluded; `canceled` and `unpaid` are churn; 100 x $100/month plus 50 x $600/year
 *   is $12,500 of MRR (a test). Movements (new, expansion, contraction, churn) and "active subscribers" (one
 *   customer with several subscriptions counts once) are from the same page.
 * - Subscription statuses: https://docs.stripe.com/billing/subscriptions/overview.md ("Subscription statuses").
 *
 * The column layout of the Dashboard's subscriptions export is not published in Stripe's documentation (the
 * pages above name the export but not its columns). So this importer does not assume a layout: it needs
 * clearly named columns (below, matched by heading, in any order, "(UTC)" suffixes allowed) and refuses a file
 * that lacks one, or any value it cannot read one way. Required: a subscription id ("id"), "Customer ID",
 * "Status", "Amount", "Interval", and "Created (UTC)" or "Start (UTC)". Read when present: "Quantity",
 * "Interval Count", "Currency", "Trial End (UTC)", "Canceled At (UTC)", "Ended At (UTC)", "Current Period Start
 * (UTC)", "Coupon", "Usage Type". Amounts are in the currency's main unit (49.00, as the Dashboard shows them),
 * not the API's cents.
 *
 * Nothing is guessed: an amount that reads two ways, quantities above 1 when it is not said whether "Amount" is
 * per unit, a coupon whose discount the export does not show, two currencies, a canceled subscription with no
 * end date, an unknown status, or one subscription on two rows is refused with the line.
 */
import { decimalEvidence, parseAmount, readCsvRows, type CsvDelimiter, type CsvLine, type DecimalMark } from './csv';
import { monthName } from './financials';
import { currencySymbol } from './format';
import type { MetricsInput } from './metrics';

export type StripeAmountIs = 'per-unit' | 'total';

export interface StripeOptions {
  /** Use this month (YYYY-MM) instead of the latest complete one. */
  month?: string;
  /** This calendar month (YYYY-MM, UTC). The default month is the one before it (the latest complete month). */
  currentMonth?: string;
  /** The workspace's currency: an export in another currency is refused. */
  currency?: string;
  /** When rows have a quantity above 1: whether "Amount" is the price of one unit or of the whole quantity. */
  amountIs?: StripeAmountIs;
  /** "list-price": read subscriptions with a coupon at their price before the discount (otherwise refused). */
  coupons?: 'list-price';
  /** The amounts' decimal mark, when the file does not show it. */
  decimal?: DecimalMark;
}

/** One subscription as it counts towards MRR. Times are UTC milliseconds. */
export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  /** Monthly value in hundredths of the currency (cents), rounded once per subscription. */
  mrrCents: number;
  currency: string | null;
  /** When it starts to count: the start, or the end of its trial. */
  from: number;
  /** When it stops counting (canceled or unpaid); absent while it is paying. */
  to?: number;
  line: number;
}

/** One UTC calendar month, measured at its end (the first instant of the next month). Money is in the currency's main unit. */
export interface StripeMonth {
  month: string;
  /** MRR at the end of the month before. */
  startMrr: number;
  mrr: number;
  /** Customers paying for the first time. */
  newMrr: number;
  /** Customers who had paid before, stopped, and pay again (Stripe's "reactivation MRR"). */
  reactivationMrr: number;
  expansionMrr: number;
  contractionMrr: number;
  churnedMrr: number;
  /** Customers paying at the end of the month (several subscriptions count once). */
  customers: number;
  startCustomers: number;
  newCustomers: number;
  reactivatedCustomers: number;
  churnedCustomers: number;
  /** Churned customers / customers at the start, in %; null with no customers at the start. */
  logoChurnPct: number | null;
  /** MRR / customers; null with no customers. */
  arpa: number | null;
}

export interface StripeNrr {
  /** The MRR now of the customers paying 12 months earlier, over their MRR then, in %. */
  pct: number;
  /** The month 12 months before the picked one. */
  from: string;
  thenMrr: number;
  nowMrr: number;
  customers: number;
}

export interface StripeImport {
  ok: boolean;
  name: string;
  currency: string | null;
  /** Rows read as subscriptions (paying or not). */
  rows: number;
  /** Subscriptions that count towards MRR in some month. */
  subscriptions: StripeSubscription[];
  /** Every month from the first paying subscription to the picked month, oldest first. */
  months: StripeMonth[];
  month: string | null;
  picked: StripeMonth | null;
  /** Net revenue retention over the 12 months to the picked month; null without 12 months of history. */
  nrr12: StripeNrr | null;
  errors: string[];
  warnings: string[];
  notImported: string[];
}

type Col =
  | 'id'
  | 'customer'
  | 'status'
  | 'amount'
  | 'quantity'
  | 'interval'
  | 'intervalCount'
  | 'currency'
  | 'start'
  | 'created'
  | 'trialEnd'
  | 'canceledAt'
  | 'endedAt'
  | 'periodStart'
  | 'coupon'
  | 'usageType';

/** Column headings, lower case, without a "(UTC)" suffix. */
const HEADINGS: Record<string, Col> = {
  id: 'id',
  'subscription id': 'id',
  'customer id': 'customer',
  customer: 'customer',
  status: 'status',
  amount: 'amount',
  'plan amount': 'amount',
  'price amount': 'amount',
  quantity: 'quantity',
  'plan quantity': 'quantity',
  interval: 'interval',
  'plan interval': 'interval',
  'price interval': 'interval',
  'billing interval': 'interval',
  'interval count': 'intervalCount',
  'plan interval count': 'intervalCount',
  'price interval count': 'intervalCount',
  currency: 'currency',
  'plan currency': 'currency',
  'price currency': 'currency',
  start: 'start',
  'start date': 'start',
  'started at': 'start',
  created: 'created',
  'created at': 'created',
  'created date': 'created',
  'trial end': 'trialEnd',
  'trial end date': 'trialEnd',
  'canceled at': 'canceledAt',
  'cancelled at': 'canceledAt',
  'ended at': 'endedAt',
  'ended date': 'endedAt',
  'current period start': 'periodStart',
  coupon: 'coupon',
  'coupon id': 'coupon',
  discount: 'coupon',
  discounts: 'coupon',
  'usage type': 'usageType',
  'price usage type': 'usageType',
  'plan usage type': 'usageType',
};

/** Headings that look like an amount but are the API's cents ("unit_amount"): refused, never read as main units. */
const CENTS_HEADINGS = new Set(['unit amount', 'unit_amount', 'plan.amount', 'price.unit_amount', 'amount (cents)']);

const LABEL: Record<Col, string> = {
  id: 'id',
  customer: 'Customer ID',
  status: 'Status',
  amount: 'Amount',
  quantity: 'Quantity',
  interval: 'Interval',
  intervalCount: 'Interval Count',
  currency: 'Currency',
  start: 'Start (UTC)',
  created: 'Created (UTC)',
  trialEnd: 'Trial End (UTC)',
  canceledAt: 'Canceled At (UTC)',
  endedAt: 'Ended At (UTC)',
  periodStart: 'Current Period Start (UTC)',
  coupon: 'Coupon',
  usageType: 'Usage Type',
};

/** The required columns, for messages and the docs. */
export const STRIPE_REQUIRED_COLUMNS = ['id', 'Customer ID', 'Status', 'Amount', 'Interval', 'Created (UTC) or Start (UTC)'];

const squash = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');
const heading = (s: string): string => squash(s).replace(/\s*\(utc\)$/, '');
const ym = (y: number, m: number): string => `${y}-${String(m).padStart(2, '0')}`;
const monthOf = (t: number): string => {
  const d = new Date(t);
  return ym(d.getUTCFullYear(), d.getUTCMonth() + 1);
};
/** The first instant after the month: the moment a month is measured at. */
const monthEnd = (m: string): number => Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1);
const addMonths = (m: string, n: number): string => {
  const i = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return ym(Math.floor(i / 12), (i % 12) + 1);
};
const money = (cents: number): number => cents / 100;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

interface Header {
  index: number;
  cols: Map<Col, number>;
  /** Headings that are not used, as written. */
  unused: string[];
  cents: string[];
}

function findHeader(rows: CsvLine[]): Header | null {
  for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
    const cols = new Map<Col, number>();
    const unused: string[] = [];
    const cents: string[] = [];
    rows[i]!.cells.forEach((c, k) => {
      const h = heading(c);
      const col = HEADINGS[h];
      if (col && !cols.has(col)) cols.set(col, k);
      else if (CENTS_HEADINGS.has(h)) cents.push(c.trim());
      else if (c.trim()) unused.push(c.trim());
    });
    if (cols.has('id') && cols.has('status') && (cols.has('amount') || cents.length > 0)) return { index: i, cols, unused, cents };
  }
  return null;
}

/**
 * A date as exports write it, read as UTC unless it names an offset: "2026-01-15 10:23", "2026-01-15 10:23:45",
 * "2026-01-15T10:23:45Z", "2026-01-15T10:23:45+08:00", "2026-01-15", or Unix seconds. Anything else ("1/2/2026"
 * reads two ways) is not a date here.
 */
export function readStripeDate(raw: string): number | null | { error: string } {
  const s = raw.trim();
  if (s === '') return null;
  if (/^\d{9,10}$/.test(s)) return Number(s) * 1000;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|UTC|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (!m) return { error: `"${s}" is not a date FounderKit reads (it reads 2026-01-15, 2026-01-15 10:23 and ISO times)` };
  const [, y, mo, d, h = '0', mi = '0', se = '0', zone] = m;
  let t = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se));
  const check = new Date(t);
  if (check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d) || Number(h) > 23 || Number(mi) > 59 || Number(se) > 59) {
    return { error: `"${s}" is not a calendar date` };
  }
  if (zone && /^[+-]/.test(zone)) {
    const z = zone.replace(':', '');
    const sign = z.startsWith('-') ? -1 : 1;
    t -= sign * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5))) * 60_000;
  }
  return t;
}

/** "month", "year", "3 months", "every 3 months": the unit and how many of it. */
function readInterval(raw: string): { unit: 'day' | 'week' | 'month' | 'year'; count: number } | null {
  const s = squash(raw).replace(/^every\s+/, '');
  const synonyms: Record<string, string> = { monthly: 'month', yearly: 'year', annual: 'year', annually: 'year', weekly: 'week', daily: 'day' };
  if (synonyms[s]) return { unit: synonyms[s] as 'month', count: 1 };
  const m = /^(\d+)?\s*(day|week|month|year)s?$/.exec(s);
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1;
  return count >= 1 ? { unit: m[2] as 'month', count } : null;
}

/** Months per interval unit: a year is 12 months, a week 12/52 of a month, a day 12/365 (docs/ACCURACY.md). */
const PER_MONTH: Record<'day' | 'week' | 'month' | 'year', number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

function emptyImport(name: string): StripeImport {
  return { ok: false, name, currency: null, rows: 0, subscriptions: [], months: [], month: null, picked: null, nrr12: null, errors: [], warnings: [], notImported: [] };
}

/** Reads one Stripe subscriptions export and computes the months. */
export function readStripeSubscriptions(text: string, name = 'the Stripe export', opts: StripeOptions = {}): StripeImport {
  const out = emptyImport(name);
  if (!text.trim()) {
    out.errors.push(`${name} is empty.`);
    return out;
  }
  let best: { delimiter: CsvDelimiter; rows: CsvLine[]; header: Header | null; error: string | null } | null = null;
  for (const d of [',', ';', '\t'] as CsvDelimiter[]) {
    const { rows, error } = readCsvRows(text, d);
    const header = findHeader(rows);
    if (!best || (header && (!best.header || header.cols.size > best.header.cols.size))) best = { delimiter: d, rows, header, error };
  }
  const { delimiter, rows, header, error } = best!;
  if (error) {
    out.errors.push(`${name}: ${error}`);
    return out;
  }
  if (!header) {
    out.errors.push(
      `${name}: no header row with the columns FounderKit needs from a Stripe subscriptions export: ${STRIPE_REQUIRED_COLUMNS.join(', ')}. In the Stripe Dashboard, open Subscriptions, choose All (not only Active), Export, and keep those columns. Nothing was imported.`,
    );
    return out;
  }
  const { cols } = header;
  if (header.cents.length && !cols.has('amount')) {
    out.errors.push(`${name}: the amount column (${header.cents.join(', ')}) is the API's amount in cents; FounderKit reads "Amount" in the currency's main unit (49.00), as the Dashboard export writes it. Nothing was imported.`);
    return out;
  }
  const missing = (['customer', 'amount', 'interval'] as Col[]).filter((c) => !cols.has(c)).map((c) => LABEL[c]);
  if (!cols.has('start') && !cols.has('created')) missing.push('Created (UTC) or Start (UTC)');
  if (missing.length) {
    out.errors.push(`${name} has no ${missing.join(', ')} column${missing.length === 1 ? '' : 's'}, which FounderKit needs to compute MRR month by month. Export it again with ${missing.length === 1 ? 'that column' : 'those columns'}; nothing was imported.`);
    return out;
  }
  if (header.unused.length) out.notImported.push(`Columns not used: ${header.unused.join(', ')}.`);

  const body = rows.slice(header.index + 1).filter((r) => r.cells.some((c) => c.trim() !== ''));
  const cell = (r: CsvLine, c: Col): string => (cols.has(c) ? (r.cells[cols.get(c)!] ?? '').trim() : '');

  // The decimal mark from every amount, unless given; both marks in one file are refused.
  let decimal: DecimalMark | null = opts.decimal ?? null;
  if (!decimal) {
    const seen = new Map<DecimalMark, string>();
    for (const r of body) {
      const e = decimalEvidence(cell(r, 'amount'));
      if (e && !seen.has(e)) seen.set(e, `line ${r.line} ("${cell(r, 'amount')}")`);
    }
    if (seen.size > 1) {
      out.errors.push(`${name} writes amounts with a decimal point (${seen.get('.')}) and with a decimal comma (${seen.get(',')}); nothing was imported.`);
      return out;
    }
    decimal = [...seen.keys()][0] ?? null;
  }

  const fail = (r: CsvLine, why: string): void => {
    if (out.errors.length < 20) out.errors.push(`${name}, line ${r.line}${cell(r, 'id') ? ` (${cell(r, 'id')})` : ''}: ${why}`);
  };
  const date = (r: CsvLine, c: Col): number | null | 'bad' => {
    const v = readStripeDate(cell(r, c));
    if (v !== null && typeof v === 'object') {
      fail(r, `${LABEL[c]} ${v.error}.`);
      return 'bad';
    }
    return v;
  };

  const ids = new Map<string, number>();
  const skipped = new Map<string, string[]>();
  const skip = (why: string, id: string): void => {
    const list = skipped.get(why) ?? [];
    list.push(id);
    skipped.set(why, list);
  };
  const currencies = new Map<string, number>();
  let quantityAbove1: string | null = null;
  let coupons = 0;
  let unpaid = 0;
  let canceledRows = 0;
  let latest = -Infinity;

  for (const r of body) {
    out.rows += 1;
    const id = cell(r, 'id');
    if (!id) {
      fail(r, 'no subscription id.');
      continue;
    }
    if (ids.has(id)) {
      fail(r, `subscription ${id} is also on line ${ids.get(id)}. FounderKit reads one row per subscription; export again without duplicates.`);
      continue;
    }
    ids.set(id, r.line);
    const status = squash(cell(r, 'status')).replace(/\s+/g, '_');
    const customer = cell(r, 'customer');
    const start = cols.has('start') && cell(r, 'start') ? date(r, 'start') : date(r, 'created');
    const trialEnd = date(r, 'trialEnd');
    const canceledAt = date(r, 'canceledAt');
    const endedAt = date(r, 'endedAt');
    const periodStart = date(r, 'periodStart');
    if ([start, trialEnd, canceledAt, endedAt, periodStart].includes('bad')) continue;
    for (const t of [start, canceledAt, endedAt, periodStart]) if (typeof t === 'number' && t > latest) latest = t;

    if (status === 'trialing') {
      skip('trialing: not in MRR until the trial ends and they pay (Stripe excludes trials)', id);
      continue;
    }
    if (status === 'incomplete' || status === 'incomplete_expired') {
      skip('incomplete: the first payment never succeeded, so they never counted', id);
      continue;
    }
    if (status === 'paused') {
      skip('paused: a trial ended without a payment method, so they never paid', id);
      continue;
    }
    if (!['active', 'past_due', 'canceled', 'cancelled', 'unpaid'].includes(status)) {
      fail(r, `status "${cell(r, 'status')}" is not one of Stripe's subscription statuses (active, past_due, trialing, canceled, unpaid, incomplete, incomplete_expired, paused).`);
      continue;
    }
    if (!customer) {
      fail(r, 'no Customer ID: customers are counted once across their subscriptions, so each row needs one.');
      continue;
    }
    if (typeof start !== 'number') {
      fail(r, `no ${cols.has('start') ? 'Start' : 'Created'} date.`);
      continue;
    }
    if (cols.has('usageType') && /metered/i.test(cell(r, 'usageType'))) {
      skip('metered (usage-based) prices: Stripe leaves them out of MRR', id);
      continue;
    }
    const amount = parseAmount(cell(r, 'amount'), decimal, delimiter);
    if (amount === null) {
      fail(r, 'no Amount.');
      continue;
    }
    if ('error' in amount) {
      fail(r, `Amount ${amount.error}.`);
      continue;
    }
    if (amount.value < 0) {
      fail(r, `Amount is negative (${cell(r, 'amount')}).`);
      continue;
    }
    let quantity = 1;
    if (cols.has('quantity') && cell(r, 'quantity') !== '') {
      const q = cell(r, 'quantity');
      if (!/^\d+$/.test(q)) {
        fail(r, `Quantity "${q}" is not a whole number.`);
        continue;
      }
      quantity = Number(q);
    }
    const interval = readInterval(cell(r, 'interval'));
    if (!interval) {
      fail(r, `Interval "${cell(r, 'interval')}" is not day, week, month or year.`);
      continue;
    }
    if (cols.has('intervalCount') && cell(r, 'intervalCount') !== '') {
      const n = cell(r, 'intervalCount');
      if (!/^[1-9]\d*$/.test(n)) {
        fail(r, `Interval Count "${n}" is not a whole number of 1 or more.`);
        continue;
      }
      interval.count *= Number(n);
    }
    const coupon = cell(r, 'coupon');
    const currency = cell(r, 'currency').toUpperCase() || null;

    const from = typeof trialEnd === 'number' && trialEnd > start ? trialEnd : start;
    let to: number | undefined;
    if (status === 'canceled' || status === 'cancelled') {
      canceledRows += 1;
      const end = typeof endedAt === 'number' ? endedAt : canceledAt;
      if (typeof end !== 'number') {
        fail(r, 'it is canceled but has no Ended At or Canceled At date, so the month it stopped paying is unknown.');
        continue;
      }
      to = end;
    } else if (status === 'unpaid') {
      // Stripe counts an unpaid subscription as churned; the export does not say when it became unpaid. It stops
      // counting at the start of the period whose invoice is unpaid (docs/ACCURACY.md).
      if (typeof periodStart !== 'number') {
        fail(r, 'it is unpaid, and without Current Period Start the month it stopped paying is unknown.');
        continue;
      }
      unpaid += 1;
      to = periodStart;
    }
    if (to !== undefined && to <= from) {
      skip('ended before they paid (canceled during a trial, say)', id);
      continue;
    }
    if (amount.value === 0) {
      skip('free (amount 0): Stripe leaves free plans out of MRR', id);
      continue;
    }
    if (coupon) {
      if (opts.coupons !== 'list-price') {
        fail(
          r,
          `it has a coupon (${coupon}). The export does not show how much a coupon takes off, so MRR after discounts cannot be computed. To use MRR before discounts (Stripe subtracts permanent coupons), import again choosing list prices (coupons: "list-price"); or export without the coupon column if you count MRR before discounts.`,
        );
        continue;
      }
      coupons += 1;
    }
    if (currency) currencies.set(currency, (currencies.get(currency) ?? 0) + 1);
    // Only a subscription that counts makes the unit price matter.
    if (quantity > 1 && !quantityAbove1) quantityAbove1 = `${id} (quantity ${quantity})`;
    // Amount x quantity, normalised to a month, in cents, rounded once per subscription.
    const perUnit = opts.amountIs !== 'total';
    const mrrCents = Math.round((amount.value * 100 * (perUnit ? quantity : 1) * PER_MONTH[interval.unit]) / interval.count);
    out.subscriptions.push({ id, customer, status, mrrCents, currency, from, ...(to !== undefined ? { to } : {}), line: r.line });
  }

  if (quantityAbove1 && !opts.amountIs) {
    out.errors.push(
      `${name}: subscription ${quantityAbove1} has a quantity above 1, and the export does not say whether its Amount is the price of one unit or of the whole quantity. Import again saying which (amountIs: "per-unit" or "total"); nothing was imported.`,
    );
  }
  if (currencies.size > 1) {
    out.errors.push(
      `${name} has subscriptions in ${[...currencies.entries()].map(([c, n]) => `${c} (${n})`).join(', ')}. MRR in several currencies needs exchange rates, which FounderKit does not have: export one currency at a time (filter by currency in the Dashboard), or convert first. Nothing was imported.`,
    );
  }
  out.currency = [...currencies.keys()][0] ?? null;
  if (out.currency && opts.currency && out.currency !== opts.currency.toUpperCase()) {
    out.errors.push(`${name} is in ${out.currency} and this workspace is in ${opts.currency.toUpperCase()}. Change the company currency to ${out.currency} first, or export the ${opts.currency.toUpperCase()} subscriptions; nothing was imported.`);
  }
  if (out.errors.length) return out;
  if (!cols.has('currency')) out.warnings.push(`The export has no Currency column: the amounts are read as ${opts.currency ? opts.currency.toUpperCase() : "the workspace's currency"}.`);

  for (const [why, list] of skipped) out.notImported.push(`${plural(list.length, 'subscription')} ${why}: ${list.slice(0, 5).join(', ')}${list.length > 5 ? `, and ${list.length - 5} more` : ''}.`);
  if (out.subscriptions.length === 0) {
    out.errors.push(`${name} has no paying subscriptions (active, past_due, or canceled after paying), so there is no MRR to import.`);
    return out;
  }
  if (coupons) out.warnings.push(`${plural(coupons, 'subscription')} with a coupon ${coupons === 1 ? 'is' : 'are'} counted at the price before the discount, as asked: MRR is before discounts (Stripe subtracts permanent coupons, so its MRR can be lower).`);
  if (unpaid) out.warnings.push(`${plural(unpaid, 'unpaid subscription')} ${unpaid === 1 ? 'stops' : 'stop'} counting at the start of the current period (the unpaid invoice's period): Stripe counts unpaid as churn and the export does not say the exact day.`);
  if (canceledRows === 0) out.warnings.push('The export has no canceled subscriptions. If it was filtered to active ones, past months miss their churn: export with All statuses.');
  if (!cols.has('intervalCount')) out.warnings.push('The export has no Interval Count column: every price is read as billed once per interval (a price billed every 3 months would read as monthly).');
  out.warnings.push("Each subscription is counted at the price in the export (today's) in every month: a plan changed in place (same subscription) shows today's price in the months before the change. Plan changes that replaced a subscription are read as expansion or contraction.");

  // The months: from the first paying month to the picked one.
  const first = monthOf(Math.min(...out.subscriptions.map((s) => s.from)));
  const latestMonth = Number.isFinite(latest) ? monthOf(latest) : first;
  let pick: string;
  if (opts.month) pick = opts.month;
  else if (opts.currentMonth) pick = addMonths(opts.currentMonth, -1);
  else pick = latestMonth;
  if (opts.currentMonth && pick > opts.currentMonth) {
    out.errors.push(`${monthName(pick)} is in the future; nothing was imported.`);
    return out;
  }
  if (pick < first) {
    out.errors.push(`${monthName(pick)} is before the first paying subscription (${monthName(first)}); choose ${first} or later. Nothing was imported.`);
    return out;
  }
  if (opts.currentMonth && pick === opts.currentMonth) out.warnings.push(`${monthName(pick)} is this month and is not over: its MRR is measured at the month's end, from the subscriptions as they are today.`);

  const customerMrr = (at: number): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of out.subscriptions) if (s.from < at && (s.to === undefined || s.to > at)) m.set(s.customer, (m.get(s.customer) ?? 0) + s.mrrCents);
    return m;
  };
  const everPaid = new Set<string>();
  let prev = customerMrr(monthEnd(addMonths(first, -1)));
  for (const c of prev.keys()) everPaid.add(c);
  const series: Map<string, Map<string, number>> = new Map();
  for (let m = first; m <= pick; m = addMonths(m, 1)) {
    const cur = customerMrr(monthEnd(m));
    series.set(m, cur);
    const c = { newMrr: 0, reactivation: 0, expansion: 0, contraction: 0, churned: 0, newCustomers: 0, reactivated: 0, churnedCustomers: 0 };
    for (const [cust, now] of cur) {
      const before = prev.get(cust) ?? 0;
      if (before === 0) {
        if (everPaid.has(cust)) {
          c.reactivation += now;
          c.reactivated += 1;
        } else {
          c.newMrr += now;
          c.newCustomers += 1;
        }
      } else if (now > before) c.expansion += now - before;
      else if (now < before) c.contraction += before - now;
    }
    for (const [cust, before] of prev) {
      if (!cur.has(cust)) {
        c.churned += before;
        c.churnedCustomers += 1;
      }
    }
    for (const k of cur.keys()) everPaid.add(k);
    const mrrCents = [...cur.values()].reduce((a, b) => a + b, 0);
    const startCents = [...prev.values()].reduce((a, b) => a + b, 0);
    out.months.push({
      month: m,
      startMrr: money(startCents),
      mrr: money(mrrCents),
      newMrr: money(c.newMrr),
      reactivationMrr: money(c.reactivation),
      expansionMrr: money(c.expansion),
      contractionMrr: money(c.contraction),
      churnedMrr: money(c.churned),
      customers: cur.size,
      startCustomers: prev.size,
      newCustomers: c.newCustomers,
      reactivatedCustomers: c.reactivated,
      churnedCustomers: c.churnedCustomers,
      logoChurnPct: prev.size ? (c.churnedCustomers / prev.size) * 100 : null,
      arpa: cur.size ? money(mrrCents) / cur.size : null,
    });
    prev = cur;
  }
  out.month = pick;
  out.picked = out.months[out.months.length - 1]!;

  // Net revenue retention: the customers paying 12 months before the picked month, their MRR now over then.
  const then = addMonths(pick, -12);
  if (then >= first) {
    const thenMap = series.get(then)!;
    const nowMap = series.get(pick)!;
    let thenC = 0;
    let nowC = 0;
    for (const [cust, v] of thenMap) {
      thenC += v;
      nowC += nowMap.get(cust) ?? 0;
    }
    if (thenC > 0) out.nrr12 = { pct: (nowC / thenC) * 100, from: then, thenMrr: money(thenC), nowMrr: money(nowC), customers: thenMap.size };
  }
  out.ok = true;
  return out;
}

export interface StripeChange {
  field: keyof MetricsInput;
  label: string;
  from: number | null;
  to: number;
  why?: string;
}

export interface StripePlan {
  metrics: Partial<Pick<MetricsInput, 'mrr' | 'newMrr' | 'expansionMrr' | 'contractionMrr' | 'churnedMrr' | 'customers' | 'newCustomers'>>;
  changes: StripeChange[];
}

/**
 * What the import changes in the scorecard's fields: the picked month's MRR, its movements and its customers.
 * New MRR includes reactivated customers (the scorecard has no reactivation field; MRR still adds up); new
 * customers counts first-time customers only (reactivations were not acquired by this month's spend).
 */
export function stripePlan(imp: StripeImport, ws: { metrics: MetricsInput }): StripePlan {
  const plan: StripePlan = { metrics: {}, changes: [] };
  const p = imp.picked;
  if (!imp.ok || !p) return plan;
  const set = (field: keyof StripePlan['metrics'], label: string, to: number, why?: string): void => {
    plan.metrics[field] = to;
    const raw = (ws.metrics as unknown as Record<string, unknown>)[field];
    const before = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    if (before === null || Math.abs(before - to) > 1e-9) plan.changes.push({ field, label, from: before, to, ...(why ? { why } : {}) });
  };
  set('mrr', 'MRR (end of month)', p.mrr);
  set('newMrr', 'New MRR', Math.round((p.newMrr + p.reactivationMrr) * 100) / 100, p.reactivationMrr > 0 ? `includes ${p.reactivatedCustomers} reactivated customer${p.reactivatedCustomers === 1 ? '' : 's'}` : undefined);
  set('expansionMrr', 'Expansion MRR', p.expansionMrr);
  set('churnedMrr', 'Churned MRR', p.churnedMrr);
  set('contractionMrr', 'Contraction MRR', p.contractionMrr);
  set('customers', 'Customers', p.customers, 'paying at the end of the month; several subscriptions count once');
  set('newCustomers', 'New customers', p.newCustomers, p.reactivatedCustomers > 0 ? 'first-time customers; reactivated ones are not counted' : undefined);
  return plan;
}

const pct = (v: number): string => `${Number(v.toFixed(1))}%`;
/** Money to the cent (MRR movements are small; the compact $1.2K form would hide them). */
export const fmtCents = (n: number, currency = 'USD'): string => `${n < 0 ? '-' : ''}${currencySymbol(currency)}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The import and its plan in plain lines, for the assistant's text and the view's preview. */
export function describeStripePlan(imp: StripeImport, plan: StripePlan, currency = 'USD'): string[] {
  if (!imp.ok || !imp.picked) return [];
  const p = imp.picked;
  const c = imp.currency ?? currency;
  const lines = [
    `Read ${plural(imp.rows, 'subscription')} from the Stripe export (${plural(imp.subscriptions.length, 'paying subscription')}); MRR month by month from ${monthName(imp.months[0]!.month)} to ${monthName(imp.month!)} (UTC, measured at each month's end). Using ${monthName(imp.month!)}.`,
    `${monthName(p.month)}: MRR ${fmtCents(p.startMrr, c)} + new ${fmtCents(p.newMrr, c)}${p.reactivationMrr ? ` + reactivated ${fmtCents(p.reactivationMrr, c)}` : ''} + expansion ${fmtCents(p.expansionMrr, c)} - contraction ${fmtCents(p.contractionMrr, c)} - churned ${fmtCents(p.churnedMrr, c)} = ${fmtCents(p.mrr, c)}; ${plural(p.customers, 'customer')}, ARPA ${p.arpa === null ? 'none' : fmtCents(p.arpa, c)}, logo churn ${p.logoChurnPct === null ? 'none (no customers at the start)' : `${pct(p.logoChurnPct)} (${p.churnedCustomers} of ${p.startCustomers})`}.`,
    imp.nrr12
      ? `Net revenue retention over 12 months: ${pct(imp.nrr12.pct)} (the ${plural(imp.nrr12.customers, 'customer')} paying at the end of ${monthName(imp.nrr12.from)}: ${fmtCents(imp.nrr12.thenMrr, c)} then, ${fmtCents(imp.nrr12.nowMrr, c)} now).`
      : `Net revenue retention over 12 months: not computed, the export has less than 12 months of paying history before ${monthName(imp.month!)}.`,
  ];
  for (const ch of plan.changes) lines.push(`${ch.label}: ${ch.from === null ? 'not set' : ch.field === 'customers' || ch.field === 'newCustomers' ? String(ch.from) : fmtCents(ch.from, c)} -> ${ch.field === 'customers' || ch.field === 'newCustomers' ? String(ch.to) : fmtCents(ch.to, c)}${ch.why ? ` (${ch.why})` : ''}`);
  if (plan.changes.length === 0) lines.push('Nothing changes: the scorecard already has these numbers.');
  return lines;
}
