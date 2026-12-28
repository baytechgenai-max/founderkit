/**
 * SaaS metrics from a billing system's subscriptions CSV export: MRR month by month (UTC calendar months), new,
 * expansion, contraction and churned MRR, customers, logo churn, ARPA and, with 12 months of history, net revenue
 * retention. The month a founder picks goes into the scorecard's fields, so the metrics come from billing data
 * instead of typing.
 *
 * This file is the engine, shared by every source: the months, the movements, net revenue retention, the scorecard
 * plan and the plain-language description. What differs between billing systems (column headings, statuses, whether
 * the amount is per unit or for the cycle, whether it is in cents, tax and discounts) is a `SubscriptionProfile`
 * (`subscription-profiles.ts`: Stripe, Paddle, Lemon Squeezy, Polar, Recurly), each citing its vendor's public documentation.
 * `stripe.ts` keeps the original Stripe entry points.
 *
 * The MRR rules are Stripe's (https://docs.stripe.com/billing/subscriptions/analytics.md, "Monthly Recurring
 * Revenue (MRR)": active and past_due subscriptions, normalised to a month; trials, free plans, metered prices and
 * tax excluded; canceled and unpaid are churn; 100 x $100/month plus 50 x $600/year is $12,500, a test), applied to
 * the other sources where their statuses mean the same thing (docs/ACCURACY.md has each mapping).
 *
 * Nothing is guessed: an amount that reads two ways, quantities above 1 when it is not said whether the amount is
 * per unit, a discount the export does not show, two currencies, an ended subscription with no end date, an unknown
 * status, or one subscription on two rows is refused with the line.
 */
import { decimalEvidence, parseAmount, readCsvRows, type CsvDelimiter, type CsvLine, type DecimalMark } from './csv';
import { monthName } from './financials';
import { currencySymbol, fmtPct } from './format';
import type { MetricsInput } from './metrics';

export type SubscriptionSource = 'stripe' | 'paddle' | 'lemonsqueezy' | 'polar' | 'recurly' | 'revenuecat';
export const SUBSCRIPTION_SOURCES: readonly SubscriptionSource[] = ['stripe', 'paddle', 'lemonsqueezy', 'polar', 'recurly', 'revenuecat'];

export type SubscriptionAmountIs = 'per-unit' | 'total';

export interface SubscriptionOptions {
  /** Use this month (YYYY-MM) instead of the latest complete one. */
  month?: string;
  /** This calendar month (YYYY-MM, UTC). The default month is the one before it (the latest complete month). */
  currentMonth?: string;
  /** The workspace's currency: an export in another currency is refused. */
  currency?: string;
  /** Stripe only: when rows have a quantity above 1, whether "Amount" is the price of one unit or of the whole quantity. */
  amountIs?: SubscriptionAmountIs;
  /** "list-price": read subscriptions with a coupon or discount at their price before it (otherwise refused, where the export does not show the discount). */
  coupons?: 'list-price';
  /** The amounts' decimal mark, when the file does not show it. */
  decimal?: DecimalMark;
}

/** One subscription as it counts towards MRR. Times are UTC milliseconds. */
export interface SubscriptionRow {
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
export interface SubscriptionMonth {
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

export interface SubscriptionNrr {
  /** The MRR now of the customers paying 12 months earlier, over their MRR then, in %. */
  pct: number;
  /** The month 12 months before the picked one. */
  from: string;
  thenMrr: number;
  nowMrr: number;
  customers: number;
}

export interface SubscriptionImport {
  ok: boolean;
  /** Where the export is from. */
  source: SubscriptionSource;
  /** "Stripe", "Paddle", "Lemon Squeezy", "Polar", "Recurly". */
  vendor: string;
  name: string;
  currency: string | null;
  /** Rows read as subscriptions (paying or not). */
  rows: number;
  /** Subscriptions that count towards MRR in some month. */
  subscriptions: SubscriptionRow[];
  /** Every month from the first paying subscription to the picked month, oldest first. */
  months: SubscriptionMonth[];
  month: string | null;
  picked: SubscriptionMonth | null;
  /** Net revenue retention over the 12 months to the picked month; null without 12 months of history. */
  nrr12: SubscriptionNrr | null;
  errors: string[];
  warnings: string[];
  notImported: string[];
}

export type Col =
  | 'id'
  | 'customer'
  | 'customerEmail'
  | 'status'
  | 'amount'
  | 'unitPrice'
  | 'quantity'
  | 'interval'
  | 'intervalCount'
  | 'currency'
  | 'start'
  | 'created'
  | 'trialEnd'
  | 'firstPaid'
  | 'canceledAt'
  | 'endedAt'
  | 'endsAt'
  | 'pausedAt'
  | 'updatedAt'
  | 'periodStart'
  | 'periodEnd'
  | 'autoRenew'
  | 'shipping'
  | 'pricingModel'
  | 'coupon'
  | 'netDiscount'
  | 'usageType'
  | 'testMode'
  | 'taxInclusive'
  | 'isTrial'
  | 'isSandbox'
  | 'ownership'
  | 'store'
  | 'renewalNumber';

/** What a subscription status means for MRR (docs/ACCURACY.md has each source's table). */
export interface StatusRule {
  /** Not in MRR: listed under "not imported" with this reason. */
  skip?: string;
  /** Paid until it stopped: the date columns that say when (the first one filled in counts). Absent: still paying. */
  stop?: Col[];
  /** The refusal when a stopped subscription has none of those dates. */
  noDate?: string;
  /** The stop date is an approximation: the warning, given how many subscriptions it applies to. */
  approx?: (n: number) => string;
  /** A subscription that ended (canceled, expired): their absence from a file means it was filtered. */
  ended?: boolean;
}

/** One billing system's export: its columns, statuses and the rules that differ from the other sources. */
export interface SubscriptionProfile {
  source: SubscriptionSource;
  /** "Stripe", "Paddle", "Lemon Squeezy", "Polar". */
  vendor: string;
  /**
   * The export has no subscription id (Polar): a row is named by its line ("line 7"), and a row identical in every
   * cell to an earlier one is refused as the same subscription twice.
   */
  noId?: boolean;
  /** The export has no status column (RevenueCat's Transactions feed): every row has this status. */
  impliedStatus?: string;
  /** The row's id is made of several columns joined with "#" (RevenueCat: store_transaction_id and renewal_number,
   * because Stripe reuses store_transaction_id across renewals). The first column is mapped to `id`. */
  idParts?: Col[];
  /** The interval names its own count ("3 months"), so a missing interval-count column is not a warning. */
  intervalHasCount?: boolean;
  /** What to do with several currencies (default: filter by currency in the dashboard). */
  currencyHint?: string;
  /** What messages call the file when it has no name. */
  fileName: string;
  /** "a Stripe subscriptions export": what the "no header" refusal says it was looking for. */
  what: string;
  /** Columns that must be present besides the id, customer, status, amount, interval and a start date. */
  requireAlso?: Col[];
  /**
   * The export has no billing-interval column (Recurly): the interval is read from the current billing period
   * (periodStart to periodEnd), a whole number of calendar months or of days (docs/ACCURACY.md).
   */
  intervalFromPeriod?: boolean;
  /**
   * The export has no coupon or discount column at all, so discounts cannot be seen or refused row by row (Recurly):
   * importing needs the founder's list-price choice (`coupons: "list-price"`), and the warning says so.
   */
  invisibleDiscounts?: { refuse: string; counted: (n: number) => string };
  /** Column headings (lower case, spaces for underscores, no "(UTC)") and what they are. */
  headings: Record<string, Col>;
  /** How messages name each column (the heading the vendor uses). */
  labels: Partial<Record<Col, string>>;
  /** The required columns, for messages. */
  required: string[];
  /** Where to get the export, for the "no header" refusal. */
  exportHelp: string;
  /** Statuses, lower case with underscores. */
  statuses: Record<string, StatusRule>;
  /** The status names, for the "unknown status" refusal. */
  statusList: string;
  /** The amount column is in cents (whole numbers), not the currency's main unit. */
  cents?: boolean;
  /** The amount is for the whole cycle whatever the quantity (what was billed), not a unit price. */
  amountIsTotal?: boolean;
  /** Stripe: the export does not say whether Amount is per unit, so a quantity above 1 needs the founder's answer (amountIs). */
  askAmountIs?: boolean;
  /** Why amountIs does not apply here (used when it is given for a source that does not ask). */
  amountNote: string;
  /** What ended subscriptions are called ("canceled"), for the filtered-file warning. */
  endedName: string;
  /** Headings that look like the amount but must not be read as it; refused when there is no amount column. */
  amountRefusal?: { headings: Set<string>; message: (found: string[]) => string };
  /** An empty amount: on a subscription that stopped it means it never billed (skipped); on a paying one it is refused. */
  blankAmount?: { skip: string; fail: string };
  /** Said when the interval is empty. */
  blankInterval?: string;
  /** Per-row checks after the status: leave the row out, refuse it, or give it its own stop date columns. */
  row?: (cell: (c: Col) => string) => { skip?: string; fail?: string; stop?: Col[]; stopNoDate?: string } | null;
  /** Discounts the export shows only as a flag or an amount that may not recur: refused unless list prices are chosen. */
  discount?: { of: (raw: string) => string | null; refuse: (what: string) => string; counted: (n: number) => string };
  /** The amount is already net of a discount: how many are in force, for a warning. */
  netDiscount?: { of: (raw: string) => boolean; warning: (n: number) => string };
  /** Free plans, for the "not imported" line. */
  freeWhy: string;
  /** The "today's price" limit. */
  priceNote: string;
  /** What to do when the file seems filtered. */
  filterHint: string;
  /** A row's end instant is the first instant it is no longer paid (RevenueCat's effective_end_time): a renewal
   * starting at the same instant takes over, so the row counts through its end instant (a month measured at that
   * instant still includes it). */
  endInclusive?: boolean;
  /** The export has no ended status (RevenueCat's Transactions feed): skip the "no ended subscriptions" warning. */
  noEndedWarning?: boolean;
  /** Extra warnings from which columns the file has. */
  notes?: (has: (c: Col) => boolean) => string[];
}

const squash = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** A lookup in a plain object table by text from the file: own keys only, never `Object.prototype` members. */
const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
const heading = (s: string): string => squash(s.replace(/_/g, ' ')).replace(/\s*\(utc\)$/, '');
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
  /** Headings the profile refuses as the amount (cents, tax included). */
  refused: string[];
}

function findHeader(rows: CsvLine[], profile: SubscriptionProfile): Header | null {
  for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
    const cols = new Map<Col, number>();
    const unused: string[] = [];
    const refused: string[] = [];
    rows[i]!.cells.forEach((c, k) => {
      const h = heading(c);
      const col = own(profile.headings, h);
      if (col && !cols.has(col)) cols.set(col, k);
      else if (profile.amountRefusal?.headings.has(h)) refused.push(c.trim());
      else if (c.trim()) unused.push(c.trim());
    });
    const named = cols.has('id') || (profile.noId === true && (cols.has('customer') || cols.has('customerEmail')));
    if (named && (cols.has('status') || profile.impliedStatus !== undefined) && (cols.has('amount') || cols.has('unitPrice') || refused.length > 0)) return { index: i, cols, unused, refused };
  }
  return null;
}

/**
 * Time zone abbreviations an export may stamp on its timestamps (Recurly writes the site's: "2009-12-04 00:46:59 PST",
 * "2010-03-24 17:18:46 PDT", "2016-09-02 15:53:18 UTC"). Only abbreviations that name one offset are read; "CST",
 * "IST", "BST" and the like read as two places and are refused (docs/ACCURACY.md).
 */
const ZONE_MINUTES: Record<string, number> = { UTC: 0, GMT: 0, PST: -480, PDT: -420, MST: -420, MDT: -360, EST: -300, EDT: -240, AKST: -540, AKDT: -480, HST: -600 };

/**
 * A date as exports write it, read as UTC unless it names an offset: "2026-01-15 10:23", "2026-01-15 10:23:45",
 * "2026-01-15T10:23:45Z", "2026-01-15T10:23:45+08:00", "2026-01-15", "2026-01-15 10:23:45 PST" (UTC, GMT and the
 * US zone abbreviations above), or Unix seconds. Anything else ("1/2/2026" reads two ways) is not a date here.
 */
export function readSubscriptionDate(raw: string): number | null | { error: string } {
  const s = raw.trim();
  if (s === '') return null;
  if (/^\d{9,10}$/.test(s)) return Number(s) * 1000;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2}|[A-Za-z]{2,5})?$/i.exec(s);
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
  } else if (zone && !/^z$/i.test(zone)) {
    const minutes = own(ZONE_MINUTES, zone.toUpperCase());
    if (minutes === undefined) {
      return { error: `"${s}" uses the time zone "${zone}", which FounderKit does not read safely (most abbreviations read as two places); export again with the site time zone set to UTC` };
    }
    t -= minutes * 60_000;
  }
  return t;
}

/** The local wall-clock fields a timestamp writes, without applying its zone ("2026-01-10 10:00:00 UTC" -> fields). */
function localFields(raw: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(raw.trim());
  if (!m) return null;
  return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]), h: Number(m[4] ?? '0'), mi: Number(m[5] ?? '0'), s: Number(m[6] ?? '0') };
}

/**
 * The billing interval read from a subscription's current billing period (Recurly's export has no interval column):
 * both timestamps at the same local time of day, and either the end is k calendar months after the start (same day
 * of the month, or the last day of a shorter month for a start on the 31st) -> k months, or whole days -> that many
 * days. Anything else (times of day differ, end not after start) is refused rather than guessed.
 */
function intervalFromPeriod(startRaw: string, endRaw: string): { unit: 'day' | 'week' | 'month' | 'year'; count: number } | { error: string } {
  const a = localFields(startRaw);
  const b = localFields(endRaw);
  if (!a || !b) return { error: `the current billing period ("${startRaw.trim()}" to "${endRaw.trim()}") could not be read, so the billing interval is unknown.` };
  if (b.h !== a.h || b.mi !== a.mi || b.s !== a.s) {
    return { error: `the current billing period runs from "${startRaw.trim()}" to "${endRaw.trim()}", whose times of day differ: it is not a whole number of days, so the billing interval cannot be read from it.` };
  }
  const startDay = Date.UTC(a.y, a.mo - 1, a.d);
  const endDay = Date.UTC(b.y, b.mo - 1, b.d);
  if (endDay <= startDay) {
    return { error: `the current billing period ends on or before the day it starts ("${startRaw.trim()}" to "${endRaw.trim()}"), so the billing interval cannot be read from it.` };
  }
  const k = (b.y - a.y) * 12 + (b.mo - a.mo);
  if (k >= 1) {
    const ty = a.y + Math.floor((a.mo - 1 + k) / 12);
    const tm = ((a.mo - 1 + k) % 12) + 1;
    const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    if (b.y === ty && b.mo === tm && b.d === Math.min(a.d, last)) return { unit: 'month', count: k };
  }
  return { unit: 'day', count: Math.round((endDay - startDay) / 86_400_000) };
}

/** "month", "year", "3 months", "every 3 months": the unit and how many of it. */
function readInterval(raw: string): { unit: 'day' | 'week' | 'month' | 'year'; count: number } | null {
  const s = squash(raw).replace(/^every\s+/, '');
  const synonyms: Record<string, string> = { monthly: 'month', yearly: 'year', annual: 'year', annually: 'year', weekly: 'week', daily: 'day' };
  const synonym = own(synonyms, s);
  if (synonym) return { unit: synonym as 'month', count: 1 };
  // ISO 8601 durations (RevenueCat's product_duration): P1D, P1W, P1M, P3M, P1Y.
  const iso = /^p(\d+)([dwmy])$/.exec(s);
  if (iso) {
    const count = Number(iso[1]);
    const unit = ({ d: 'day', w: 'week', m: 'month', y: 'year' } as const)[iso[2] as 'd' | 'w' | 'm' | 'y'];
    return count >= 1 ? { unit, count } : null;
  }
  const m = /^(\d+)?\s*(day|week|month|year)s?$/.exec(s);
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1;
  return count >= 1 ? { unit: m[2] as 'month', count } : null;
}

/** Months per interval unit: a year is 12 months, a week 12/52 of a month, a day 12/365 (docs/ACCURACY.md). */
const PER_MONTH: Record<'day' | 'week' | 'month' | 'year', number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

function emptyImport(profile: SubscriptionProfile, name: string): SubscriptionImport {
  return { ok: false, source: profile.source, vendor: profile.vendor, name, currency: null, rows: 0, subscriptions: [], months: [], month: null, picked: null, nrr12: null, errors: [], warnings: [], notImported: [] };
}

/** Reads one subscriptions export of the profile's billing system and computes the months. */
export function readSubscriptions(profile: SubscriptionProfile, text: string, name: string = profile.fileName, opts: SubscriptionOptions = {}): SubscriptionImport {
  const out = emptyImport(profile, name);
  const { vendor } = profile;
  const label = (c: Col): string => profile.labels[c] ?? c;
  if (!text.trim()) {
    out.errors.push(`${name} is empty.`);
    return out;
  }
  // The month options are checked before the month loop below: an unreadable month compared as text ran the loop
  // past every real month forever (or threw in monthName) (QA round 39).
  const MONTH_ARG = /^\d{4}-(0[1-9]|1[0-2])$/;
  if (opts.month !== undefined && opts.month !== null && opts.month !== '' && (typeof opts.month !== 'string' || !MONTH_ARG.test(opts.month))) {
    out.errors.push(`${name}: month "${String(opts.month)}" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.`);
    return out;
  }
  if (opts.currentMonth !== undefined && opts.currentMonth !== null && (typeof opts.currentMonth !== 'string' || !MONTH_ARG.test(opts.currentMonth))) {
    out.errors.push(`${name}: currentMonth "${String(opts.currentMonth)}" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.`);
    return out;
  }
  if (opts.amountIs && !profile.askAmountIs) {
    out.errors.push(`${name}: amountIs applies to Stripe exports only: ${profile.amountNote} Nothing was imported.`);
    return out;
  }
  let best: { delimiter: CsvDelimiter; rows: CsvLine[]; header: Header | null; error: string | null } | null = null;
  for (const d of [',', ';', '\t'] as CsvDelimiter[]) {
    const { rows, error } = readCsvRows(text, d);
    const header = findHeader(rows, profile);
    if (!best || (header && (!best.header || header.cols.size > best.header.cols.size))) best = { delimiter: d, rows, header, error };
  }
  const { delimiter, rows, header, error } = best!;
  if (error) {
    out.errors.push(`${name}: ${error}`);
    return out;
  }
  if (!header) {
    out.errors.push(`${name}: no header row with the columns FounderKit needs from ${profile.what}: ${profile.required.join(', ')}. ${profile.exportHelp} Nothing was imported.`);
    return out;
  }
  const { cols } = header;
  if (header.refused.length && !cols.has('amount') && !cols.has('unitPrice')) {
    out.errors.push(`${name}: ${profile.amountRefusal!.message(header.refused)} Nothing was imported.`);
    return out;
  }
  // The customer is the customer id, or (when the export has no id) the customer's email address, case folded.
  const byEmail = !cols.has('customer') && cols.has('customerEmail');
  if (byEmail) cols.set('customer', cols.get('customerEmail')!);
  const amountCol: Col = cols.has('amount') ? 'amount' : 'unitPrice';
  const missing: string[] = [];
  if (!cols.has('customer')) missing.push(label('customer'));
  if (!cols.has('amount') && !cols.has('unitPrice')) missing.push(label('amount'));
  const intervalCols: Col[] = profile.intervalFromPeriod ? ['periodStart', 'periodEnd'] : ['interval'];
  for (const c of [...intervalCols, ...(profile.requireAlso ?? [])] as Col[]) if (!cols.has(c)) missing.push(label(c));
  if (!cols.has('start') && !cols.has('created')) missing.push(`${label('created')} or ${label('start')}`);
  if (missing.length) {
    out.errors.push(`${name} has no ${missing.join(', ')} column${missing.length === 1 ? '' : 's'}, which FounderKit needs to compute MRR month by month. Export it again with ${missing.length === 1 ? 'that column' : 'those columns'}; nothing was imported.`);
    return out;
  }
  if (profile.invisibleDiscounts && opts.coupons !== 'list-price') {
    out.errors.push(`${name}: ${profile.invisibleDiscounts.refuse}`);
    return out;
  }
  if (header.unused.length) out.notImported.push(`Columns not used: ${header.unused.join(', ')}.`);

  const body = rows.slice(header.index + 1).filter((r) => r.cells.some((c) => c.trim() !== ''));
  const cell = (r: CsvLine, c: Col): string => (cols.has(c) ? (r.cells[cols.get(c)!] ?? '').trim() : '');

  // The decimal mark from every amount, unless given (amounts in cents are whole numbers: no mark); both marks in
  // one file are refused.
  let decimal: DecimalMark | null = opts.decimal ?? null;
  if (!decimal && !profile.cents) {
    const seen = new Map<DecimalMark, string>();
    for (const r of body) {
      const e = decimalEvidence(cell(r, amountCol));
      if (e && !seen.has(e)) seen.set(e, `line ${r.line} ("${cell(r, amountCol)}")`);
    }
    if (seen.size > 1) {
      out.errors.push(`${name} writes amounts with a decimal point (${seen.get('.')}) and with a decimal comma (${seen.get(',')}); nothing was imported.`);
      return out;
    }
    decimal = [...seen.keys()][0] ?? null;
  }

  const fail = (r: CsvLine, why: string): void => {
    if (out.errors.length < 20) out.errors.push(`${name}, line ${r.line}${!profile.noId && cell(r, 'id') ? ` (${cell(r, 'id')})` : ''}: ${why}`);
  };
  const date = (r: CsvLine, c: Col): number | null | 'bad' => {
    const v = readSubscriptionDate(cell(r, c));
    if (v !== null && typeof v === 'object') {
      fail(r, `${label(c)} ${v.error}.`);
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
  const approx = new Map<string, number>();
  let quantityAbove1: string | null = null;
  let discounts = 0;
  let netDiscounts = 0;
  let endedRows = 0;
  let latest = -Infinity;
  const DATE_COLS: Col[] = ['start', 'created', 'trialEnd', 'firstPaid', 'canceledAt', 'endedAt', 'endsAt', 'pausedAt', 'updatedAt', 'periodStart', 'periodEnd'];
  // Without ids (Polar), the whole row: the export writes one row per subscription with its start to the microsecond.
  const sameRows = new Map<string, number>();

  for (const r of body) {
    out.rows += 1;
    const id = profile.noId ? `line ${r.line}` : profile.idParts ? profile.idParts.map((c) => cell(r, c)).join('#') : cell(r, 'id');
    if (profile.noId) {
      const whole = JSON.stringify(r.cells.map((c) => c.trim()));
      if (sameRows.has(whole)) {
        fail(r, `it is identical, cell for cell, to line ${sameRows.get(whole)}. ${vendor} writes one row per subscription (its start to the microsecond), so this is the same subscription twice: export again (one file, not two pasted together).`);
        continue;
      }
      sameRows.set(whole, r.line);
    }
    if (!id || (profile.idParts && profile.idParts.some((c) => cell(r, c) === ''))) {
      fail(r, `no subscription id${profile.idParts ? ` (${profile.idParts.map(label).join(' and ')} are all needed)` : ''}.`);
      continue;
    }
    if (ids.has(id)) {
      fail(r, `subscription ${id} is also on line ${ids.get(id)}. FounderKit reads one row per subscription; export again without duplicates.`);
      continue;
    }
    ids.set(id, r.line);
    const statusKey = profile.impliedStatus ?? squash(cell(r, 'status').replace(/_/g, ' ')).replace(/\s+/g, '_');
    const customerKey = byEmail ? cell(r, 'customer').toLowerCase() : cell(r, 'customer');
    const start = cols.has('start') && cell(r, 'start') ? date(r, 'start') : date(r, 'created');
    const d: Partial<Record<Col, number | null | 'bad'>> = {};
    for (const c of DATE_COLS) if (c !== 'start' && c !== 'created') d[c] = date(r, c);
    if (start === 'bad' || Object.values(d).includes('bad')) continue;
    for (const t of [start, d.canceledAt, d.endedAt, d.periodStart]) if (typeof t === 'number' && t > latest) latest = t;

    const rule = own(profile.statuses, statusKey);
    if (!rule) {
      fail(r, `status "${cell(r, 'status')}" is not one of ${vendor}'s subscription statuses (${profile.statusList}).`);
      continue;
    }
    if (rule.skip) {
      skip(rule.skip, id);
      continue;
    }
    if (!customerKey) {
      fail(r, `no ${label('customer')}: customers are counted once across their subscriptions, so each row needs one.`);
      continue;
    }
    if (typeof start !== 'number') {
      fail(r, `no ${cols.has('start') ? 'Start' : 'Created'} date.`);
      continue;
    }
    const rowCheck = profile.row?.((c) => cell(r, c)) ?? null;
    if (rowCheck?.skip) {
      skip(rowCheck.skip, id);
      continue;
    }
    if (rowCheck?.fail) {
      fail(r, rowCheck.fail);
      continue;
    }
    const stopCols = rowCheck?.stop ?? rule.stop;
    const stopNoDate = rowCheck?.stop ? rowCheck.stopNoDate : rule.noDate;
    // The amount: a whole number of cents, or a decimal in the currency's main unit.
    const rawAmount = cell(r, amountCol);
    let amountCents: number | null = null;
    if (rawAmount === '' || /^[-\u2013\u2014]$/.test(rawAmount)) {
      if (profile.blankAmount && rule.stop) {
        skip(profile.blankAmount.skip, id);
        continue;
      }
      fail(r, profile.blankAmount ? profile.blankAmount.fail : `no ${label(amountCol)}.`);
      continue;
    } else if (profile.cents) {
      if (!/^-?\d+$/.test(rawAmount)) {
        fail(r, `${label(amountCol)} "${rawAmount}" is not a whole number of cents (${vendor} amounts are in cents: 4900 is 49.00)`);
        continue;
      }
      amountCents = Number(rawAmount);
    } else {
      const amount = parseAmount(rawAmount, decimal, delimiter);
      if (amount === null) {
        fail(r, `no ${label(amountCol)}.`);
        continue;
      }
      if ('error' in amount) {
        fail(r, `${label(amountCol)} ${amount.error}.`);
        continue;
      }
      amountCents = amount.value * 100;
    }
    if (amountCents < 0) {
      fail(r, `${label(amountCol)} is negative (${rawAmount}).`);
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
    const interval = profile.intervalFromPeriod
      ? typeof d.periodStart === 'number' && typeof d.periodEnd === 'number'
        ? intervalFromPeriod(cell(r, 'periodStart'), cell(r, 'periodEnd'))
        : { error: `it has no ${label('periodStart')} or no ${label('periodEnd')} date, so the billing interval (read from the current billing period) is unknown.` }
      : readInterval(cell(r, 'interval'));
    if (!interval || 'error' in interval) {
      fail(r, interval && 'error' in interval ? interval.error : cell(r, 'interval') === '' && profile.blankInterval ? profile.blankInterval : `${label('interval')} "${cell(r, 'interval')}" is not day, week, month or year.`);
      continue;
    }
    if (!profile.intervalFromPeriod && cols.has('intervalCount') && cell(r, 'intervalCount') !== '') {
      const n = cell(r, 'intervalCount');
      if (!/^[1-9]\d*$/.test(n)) {
        fail(r, `${label('intervalCount')} "${n}" is not a whole number of 1 or more.`);
        continue;
      }
      interval.count *= Number(n);
    }
    const discount = profile.discount && cols.has('coupon') ? profile.discount.of(cell(r, 'coupon')) : null;
    const currency = cell(r, 'currency').toUpperCase() || null;

    const from = Math.max(start, typeof d.trialEnd === 'number' ? d.trialEnd : -Infinity, typeof d.firstPaid === 'number' ? d.firstPaid : -Infinity);
    let to: number | undefined;
    if (stopCols) {
      let end: number | undefined;
      for (const c of stopCols) {
        const v = d[c];
        if (typeof v === 'number') {
          end = v;
          break;
        }
      }
      if (end === undefined) {
        fail(r, stopNoDate ?? `it is ${cell(r, 'status')} but has no date for when it stopped paying, so the month is unknown.`);
        continue;
      }
      if (rule.ended) endedRows += 1;
      if (rule.approx) approx.set(statusKey, (approx.get(statusKey) ?? 0) + 1);
      to = profile.endInclusive ? end + 1 : end;
    }
    if (to !== undefined && to <= from) {
      skip('ended before they paid (canceled during a trial, say)', id);
      continue;
    }
    if (amountCents === 0) {
      skip(profile.freeWhy, id);
      continue;
    }
    if (discount) {
      if (opts.coupons !== 'list-price') {
        fail(r, profile.discount!.refuse(discount));
        continue;
      }
      discounts += 1;
    }
    if (profile.netDiscount && cols.has('netDiscount') && profile.netDiscount.of(cell(r, 'netDiscount'))) netDiscounts += 1;
    if (currency) currencies.set(currency, (currencies.get(currency) ?? 0) + 1);
    // Only a subscription that counts makes the unit price matter.
    const perUnit = amountCol === 'unitPrice' || (!profile.amountIsTotal && opts.amountIs !== 'total');
    if (quantity > 1 && profile.askAmountIs && !quantityAbove1) quantityAbove1 = `${id} (quantity ${quantity})`;
    // Amount x quantity, normalised to a month, in cents, rounded once per subscription.
    const mrrCents = Math.round((amountCents * (perUnit ? quantity : 1) * PER_MONTH[interval.unit]) / interval.count);
    out.subscriptions.push({ id, customer: customerKey, status: statusKey, mrrCents, currency, from, ...(to !== undefined ? { to } : {}), line: r.line });
  }

  if (quantityAbove1 && !opts.amountIs) {
    out.errors.push(
      `${name}: subscription ${quantityAbove1} has a quantity above 1, and the export does not say whether its Amount is the price of one unit or of the whole quantity. Import again saying which (amountIs: "per-unit" or "total"); nothing was imported.`,
    );
  }
  if (currencies.size > 1) {
    out.errors.push(
      `${name} has subscriptions in ${[...currencies.entries()].map(([c, n]) => `${c} (${n})`).join(', ')}. MRR in several currencies needs exchange rates, which FounderKit does not have: ${profile.currencyHint ?? `export one currency at a time (filter by currency in the ${vendor} dashboard), or convert first`}. Nothing was imported.`,
    );
  }
  out.currency = [...currencies.keys()][0] ?? null;
  if (out.currency && opts.currency && out.currency !== opts.currency.toUpperCase()) {
    out.errors.push(`${name} is in ${out.currency} and this workspace is in ${opts.currency.toUpperCase()}. Change the company currency to ${out.currency} first, or export the ${opts.currency.toUpperCase()} subscriptions; nothing was imported.`);
  }
  if (out.errors.length) return out;
  if (!cols.has('currency')) out.warnings.push(`The export has no ${label('currency')} column: the amounts are read as ${opts.currency ? opts.currency.toUpperCase() : "the workspace's currency"}.`);

  for (const [why, list] of skipped) out.notImported.push(`${plural(list.length, 'subscription')} ${why}: ${list.slice(0, 5).join(', ')}${list.length > 5 ? `, and ${list.length - 5} more` : ''}.`);
  if (out.subscriptions.length === 0) {
    out.errors.push(`${name} has no paying subscriptions (active, past_due, or ended after paying), so there is no MRR to import.`);
    return out;
  }
  if (discounts) out.warnings.push(profile.discount!.counted(discounts));
  if (profile.invisibleDiscounts) out.warnings.push(profile.invisibleDiscounts.counted(out.subscriptions.length));
  if (netDiscounts) out.warnings.push(profile.netDiscount!.warning(netDiscounts));
  for (const [key, n] of approx) out.warnings.push(profile.statuses[key]!.approx!(n));
  if (endedRows === 0 && !profile.noEndedWarning) out.warnings.push(`The export has no ${profile.endedName} subscriptions. ${profile.filterHint}`);
  if (!cols.has('intervalCount') && !profile.intervalHasCount && !profile.intervalFromPeriod) out.warnings.push(`The export has no ${label('intervalCount')} column: every price is read as billed once per interval (a price billed every 3 months would read as monthly).`);
  if (profile.notes) out.warnings.push(...profile.notes((c) => cols.has(c)));
  out.warnings.push(profile.priceNote);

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

export interface SubscriptionChange {
  field: keyof MetricsInput;
  label: string;
  from: number | null;
  to: number;
  why?: string;
}

export interface SubscriptionPlan {
  metrics: Partial<Pick<MetricsInput, 'mrr' | 'newMrr' | 'expansionMrr' | 'contractionMrr' | 'churnedMrr' | 'customers' | 'newCustomers'>>;
  changes: SubscriptionChange[];
}

/**
 * What the import changes in the scorecard's fields: the picked month's MRR, its movements and its customers.
 * New MRR includes reactivated customers (the scorecard has no reactivation field; MRR still adds up); new
 * customers counts first-time customers only (reactivations were not acquired by this month's spend).
 */
export function subscriptionPlan(imp: SubscriptionImport, ws: { metrics: MetricsInput }): SubscriptionPlan {
  const plan: SubscriptionPlan = { metrics: {}, changes: [] };
  const p = imp.picked;
  if (!imp.ok || !p) return plan;
  const set = (field: keyof SubscriptionPlan['metrics'], label: string, to: number, why?: string): void => {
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

/** Money to the cent (MRR movements are small; the compact $1.2K form would hide them). */
export const fmtCents = (n: number, currency = 'USD'): string => `${n < 0 ? '-' : ''}${currencySymbol(currency)}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The import and its plan in plain lines, for the assistant's text and the view's preview. */
export function describeSubscriptionPlan(imp: SubscriptionImport, plan: SubscriptionPlan, currency = 'USD'): string[] {
  if (!imp.ok || !imp.picked) return [];
  const p = imp.picked;
  const c = imp.currency ?? currency;
  const lines = [
    `Read ${plural(imp.rows, 'subscription')} from the ${imp.vendor} export (${plural(imp.subscriptions.length, 'paying subscription')}); MRR month by month from ${monthName(imp.months[0]!.month)} to ${monthName(imp.month!)} (UTC, measured at each month's end). Using ${monthName(imp.month!)}.`,
    `${monthName(p.month)}: MRR ${fmtCents(p.startMrr, c)} + new ${fmtCents(p.newMrr, c)}${p.reactivationMrr ? ` + reactivated ${fmtCents(p.reactivationMrr, c)}` : ''} + expansion ${fmtCents(p.expansionMrr, c)} - contraction ${fmtCents(p.contractionMrr, c)} - churned ${fmtCents(p.churnedMrr, c)} = ${fmtCents(p.mrr, c)}; ${plural(p.customers, 'customer')}, ARPA ${p.arpa === null ? 'none' : fmtCents(p.arpa, c)}, logo churn ${p.logoChurnPct === null ? 'none (no customers at the start)' : `${fmtPct(p.logoChurnPct)} (${p.churnedCustomers} of ${p.startCustomers})`}.`,
    imp.nrr12
      ? `Net revenue retention over 12 months: ${fmtPct(imp.nrr12.pct)} (the ${plural(imp.nrr12.customers, 'customer')} paying at the end of ${monthName(imp.nrr12.from)}: ${fmtCents(imp.nrr12.thenMrr, c)} then, ${fmtCents(imp.nrr12.nowMrr, c)} now).`
      : `Net revenue retention over 12 months: not computed, the export has less than 12 months of paying history before ${monthName(imp.month!)}.`,
  ];
  for (const ch of plan.changes) lines.push(`${ch.label}: ${ch.from === null ? 'not set' : ch.field === 'customers' || ch.field === 'newCustomers' ? String(ch.from) : fmtCents(ch.from, c)} -> ${ch.field === 'customers' || ch.field === 'newCustomers' ? String(ch.to) : fmtCents(ch.to, c)}${ch.why ? ` (${ch.why})` : ''}`);
  if (plan.changes.length === 0) lines.push('Nothing changes: the scorecard already has these numbers.');
  return lines;
}
