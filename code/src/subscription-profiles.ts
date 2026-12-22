/**
 * What differs between billing systems' subscription exports: the column headings, the statuses and what each
 * means for MRR, whether amounts are in cents, per unit or for the whole cycle, tax and discounts. The engine is
 * `subscriptions.ts`; docs/ACCURACY.md ("SaaS metrics from a subscriptions export") has the tables in prose.
 *
 * Stripe: the Dashboard export's columns are not published; the layout below is the clearly named one
 * `import_stripe` has always required. MRR rules: https://docs.stripe.com/billing/subscriptions/analytics.md;
 * statuses: https://docs.stripe.com/billing/subscriptions/overview.md.
 *
 * Paddle Billing: the subscriptions report IS documented, column by column, at
 * https://developer.paddle.com/build/reports/subscriptions.md (a CSV: https://developer.paddle.com/build/reports.md,
 * "Paddle exports CSV files using UTF-8/Unicode character encoding, with a comma as the delimiter"). The headings
 * "mirror fields in the Paddle API" (snake_case). Statuses: active, canceled, past_due, paused, trialing. The
 * price is `subscription_last_billed_cycle_amount`: what the last paid cycle billed, "excluding tax and net of
 * discounts", "a decimal amount in the major unit of the currency", in `subscription_last_billed_currency_code`.
 *
 * Lemon Squeezy: the public docs document a CSV export for orders only (https://docs.lemonsqueezy.com/help/orders/
 * exporting-orders); the migration page (https://docs.lemonsqueezy.com/migration) tells merchants to export
 * "customers, orders, and subscriptions" without a layout. So the columns below are the ones the documented API
 * objects name: the Subscription object (https://docs.lemonsqueezy.com/api/subscriptions: statuses on_trial,
 * active, paused, past_due, unpaid, cancelled, expired; ends_at; updated_at), the Subscription invoice's
 * subtotal / discount_total / tax_inclusive / currency, in cents (https://docs.lemonsqueezy.com/api/
 * subscription-invoices) and the Price's renewal interval (https://docs.lemonsqueezy.com/api/prices). Lemon
 * Squeezy is winding down (no new stores from 16 Nov 2026; transactions stop 31 Mar 2027:
 * https://docs.lemonsqueezy.com/migration), which is why a founder leaving it wants its history in the scorecard.
 *
 * Polar: the dashboard export IS documented (https://polar.sh/docs/features/subscriptions/introduction#export-subscriptions:
 * "Open Sales -> Subscriptions, then choose Export CSV from the actions menu in the toolbar. Pick the columns and
 * download the file", dashboard only). The docs do not list the columns; Polar is open source, and the export is
 * `server/polar/subscription/export.py` in github.com/polarsource/polar (read at commit d9e4dc7834db, 2026-12-21):
 * headings "Email", "Started At", "Product", "Amount", "Currency", "Status", "Billing Interval" by default, and on
 * request "Net Amount", "Discount", "Seats", "Current Period Start" / "End", "Cancels At Period End", "Canceled At",
 * "Ends At", "Ended At", "Trial Start" / "End", ... There is no subscription id. Amounts are the stored cents divided
 * by 100; dates are ISO 8601 with the chosen time zone's offset; the interval is "month", or "3 months" when the
 * count is above 1; Python's csv writer, comma, CRLF. `Amount` is the recurring amount after the discount in force
 * (`Subscription.update_amount_and_currency` in `server/polar/models/subscription.py`), and includes tax when the
 * price is tax inclusive; `Net Amount` is "the recurring amount net of inclusive tax" (same file). Polar's default tax
 * behaviour, "Location based", is inclusive outside the United States, Canada and India
 * (https://polar.sh/docs/features/tax-inclusive-pricing), so FounderKit reads Net Amount and refuses Amount alone.
 * Statuses: https://polar.sh/docs/concepts/orders-and-subscriptions ("Treat the less common incomplete_expired and
 * unpaid statuses as ended subscriptions"); a pause takes effect at current_period_end
 * (https://polar.sh/docs/features/subscriptions/manage#pause-and-resume).
 * Recurly: the Subscriptions export (Analytics > Exports, version 7; also served by the Automated Exports API,
 * GET /export_dates and GET /export_dates/{export_date}/export_files) is documented column by column at
 * https://docs.recurly.com/recurly-subscriptions/docs/subscriptions-exports and in the official "complete export
 * schema" workbook (Subscriptions_v7). Amounts: total_recurring_amount = unit_amount x quantity + add_on_amount in
 * the currency's main unit (unit_amount 99 + add_on_amount 15 = total_recurring_amount 114; shipping is separately
 * shipping_amount_in_cents), before coupon discounts (the export has no coupon column: list prices must be chosen).
 * tax_inclusive says whether that amount includes tax (true is refused). There is no billing interval column: the
 * interval is read from current_period_started_at and current_period_ends_at (whole calendar months or whole days).
 */
import type { Col, StatusRule, SubscriptionProfile, SubscriptionSource } from './subscriptions';
import { readSubscriptionDate, readSubscriptions, type SubscriptionImport, type SubscriptionOptions } from './subscriptions';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const truthy = (v: string): boolean => /^(true|yes|1)$/i.test(v.trim());

// ---------------------------------------------------------------------------------------------------------------
// Stripe

const STRIPE_HEADINGS: Record<string, Col> = {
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
const STRIPE_CENTS = new Set(['unit amount', 'plan.amount', 'price.unit_amount', 'amount (cents)']);

export const STRIPE_REQUIRED_COLUMNS = ['id', 'Customer ID', 'Status', 'Amount', 'Interval', 'Created (UTC) or Start (UTC)'];

const canceled = (what: string): StatusRule => ({ stop: ['endedAt', 'canceledAt'], noDate: `it is ${what} but has no Ended At or Canceled At date, so the month it stopped paying is unknown.`, ended: true });

export const STRIPE: SubscriptionProfile = {
  source: 'stripe',
  vendor: 'Stripe',
  fileName: 'the Stripe export',
  what: 'a Stripe subscriptions export',
  headings: STRIPE_HEADINGS,
  labels: {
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
  },
  required: STRIPE_REQUIRED_COLUMNS,
  exportHelp: 'In the Stripe Dashboard, open Subscriptions, choose All (not only Active), Export, and keep those columns.',
  statuses: {
    trialing: { skip: 'trialing: not in MRR until the trial ends and they pay (Stripe excludes trials)' },
    incomplete: { skip: 'incomplete: the first payment never succeeded, so they never counted' },
    incomplete_expired: { skip: 'incomplete: the first payment never succeeded, so they never counted' },
    paused: { skip: 'paused: a trial ended without a payment method, so they never paid' },
    active: {},
    past_due: {},
    canceled: canceled('canceled'),
    cancelled: canceled('canceled'),
    // Stripe counts an unpaid subscription as churned; the export does not say when it became unpaid. It stops
    // counting at the start of the period whose invoice is unpaid (docs/ACCURACY.md).
    unpaid: {
      stop: ['periodStart'],
      noDate: 'it is unpaid, and without Current Period Start the month it stopped paying is unknown.',
      approx: (n) => `${plural(n, 'unpaid subscription')} ${n === 1 ? 'stops' : 'stop'} counting at the start of the current period (the unpaid invoice's period): Stripe counts unpaid as churn and the export does not say the exact day.`,
    },
  },
  statusList: 'active, past_due, trialing, canceled, unpaid, incomplete, incomplete_expired, paused',
  askAmountIs: true,
  amountNote: 'Stripe exports do not say whether Amount is per unit; that is the one place amountIs is asked.',
  endedName: 'canceled',
  amountRefusal: {
    headings: STRIPE_CENTS,
    message: (found) => `the amount column (${found.join(', ')}) is the API's amount in cents; FounderKit reads "Amount" in the currency's main unit (49.00), as the Dashboard export writes it.`,
  },
  row: (cell) => (/metered/i.test(cell('usageType')) ? { skip: 'metered (usage-based) prices: Stripe leaves them out of MRR' } : null),
  discount: {
    of: (raw) => (raw.trim() ? raw.trim() : null),
    refuse: (coupon) =>
      `it has a coupon (${coupon}). The export does not show how much a coupon takes off, so MRR after discounts cannot be computed. To use MRR before discounts (Stripe subtracts permanent coupons), import again choosing list prices (coupons: "list-price"); or export without the coupon column if you count MRR before discounts.`,
    counted: (n) => `${plural(n, 'subscription')} with a coupon ${n === 1 ? 'is' : 'are'} counted at the price before the discount, as asked: MRR is before discounts (Stripe subtracts permanent coupons, so its MRR can be lower).`,
  },
  freeWhy: 'free (amount 0): Stripe leaves free plans out of MRR',
  priceNote:
    "Each subscription is counted at the price in the export (today's) in every month: a plan changed in place (same subscription) shows today's price in the months before the change. Plan changes that replaced a subscription are read as expansion or contraction.",
  filterHint: 'If it was filtered to active ones, past months miss their churn: export with All statuses.',
};

// ---------------------------------------------------------------------------------------------------------------
// Paddle Billing

const PADDLE_HEADINGS: Record<string, Col> = {
  'subscription id': 'id',
  'customer id': 'customer',
  'subscription status': 'status',
  'subscription created at': 'created',
  'subscription started at': 'start',
  'subscription last billed cycle amount': 'amount',
  'subscription last billed currency code': 'currency',
  'subscription billing interval': 'interval',
  'subscription billing frequency': 'intervalCount',
  'subscription trial ended at': 'trialEnd',
  'subscription canceled at': 'canceledAt',
  'subscription ends at': 'endedAt',
  'subscription paused at': 'pausedAt',
  'subscription has recurring discount': 'netDiscount',
};

export const PADDLE_REQUIRED_COLUMNS = [
  'subscription_id',
  'customer_id',
  'subscription_status',
  'subscription_last_billed_cycle_amount',
  'subscription_billing_interval',
  'subscription_billing_frequency',
  'subscription_created_at or subscription_started_at',
];

export const PADDLE: SubscriptionProfile = {
  source: 'paddle',
  vendor: 'Paddle',
  fileName: 'the Paddle export',
  what: 'a Paddle subscriptions report',
  requireAlso: ['intervalCount'],
  headings: PADDLE_HEADINGS,
  labels: {
    id: 'subscription_id',
    customer: 'customer_id',
    status: 'subscription_status',
    amount: 'subscription_last_billed_cycle_amount',
    interval: 'subscription_billing_interval',
    intervalCount: 'subscription_billing_frequency',
    currency: 'subscription_last_billed_currency_code',
    start: 'subscription_started_at',
    created: 'subscription_created_at',
    trialEnd: 'subscription_trial_ended_at',
    canceledAt: 'subscription_canceled_at',
    endedAt: 'subscription_ends_at',
    pausedAt: 'subscription_paused_at',
    netDiscount: 'subscription_has_recurring_discount',
  },
  required: PADDLE_REQUIRED_COLUMNS,
  exportHelp: 'In the Paddle dashboard open Reports, create a Subscriptions report with every status and no created-at filter, and keep its columns (the CSV is documented at developer.paddle.com/build/reports/subscriptions).',
  statuses: {
    trialing: { skip: 'trialing: not in MRR until the trial converts and they pay (the last billed cycle of a trial is the trial charge)' },
    active: {},
    past_due: {},
    canceled: {
      stop: ['endedAt', 'canceledAt'],
      noDate: 'it is canceled but has neither subscription_ends_at nor subscription_canceled_at, so the month it stopped paying is unknown.',
      ended: true,
    },
    paused: {
      stop: ['pausedAt', 'endedAt'],
      noDate: 'it is paused but has neither subscription_paused_at nor subscription_ends_at, so the month it stopped paying is unknown.',
    },
  },
  statusList: 'active, past_due, trialing, paused, canceled',
  amountIsTotal: true,
  amountNote: "Paddle's subscriptions report gives what a whole billing cycle charged, so there is nothing to choose.",
  endedName: 'canceled',
  blankAmount: {
    skip: 'never billed (the report has no last billed cycle amount), so they never paid',
    fail: 'no subscription_last_billed_cycle_amount: it is paying according to its status, but the report shows no billed cycle, so its price is unknown.',
  },
  blankInterval:
    'subscription_billing_interval is empty: Paddle leaves it empty when the billing cadence is not an exact multiple of a day, week, month or year, so its monthly value cannot be worked out.',
  netDiscount: {
    of: truthy,
    warning: (n) =>
      `${plural(n, 'subscription')} ${n === 1 ? 'has' : 'have'} a recurring discount in force: ${n === 1 ? 'it is' : 'they are'} counted at what the last billed cycle charged, which is net of the discount (MRR after discounts, as Stripe computes it). A discount that applied to that cycle only cannot be told apart in the report.`,
  },
  freeWhy: 'free (last billed cycle 0): left out of MRR, as Stripe leaves free plans out',
  priceNote:
    "Each subscription is counted at what its last paid billing cycle charged (Paddle: excluding tax, net of discounts, excluding proration, one-off and card verification charges) in every month it counts. The report shows the current state only, so a plan or price changed since is carried back in time, and a subscription that was paused and resumed shows no pause. A subscription scheduled to cancel is still active, and counts until the cancellation takes effect.",
  filterHint: 'If the report was filtered by status or created date, past months miss their churn or customers: create it with every status and no created-at filter.',
};

// ---------------------------------------------------------------------------------------------------------------
// Lemon Squeezy

const LS_HEADINGS: Record<string, Col> = {
  id: 'id',
  'subscription id': 'id',
  'customer id': 'customer',
  'user email': 'customerEmail',
  status: 'status',
  'created at': 'created',
  subtotal: 'amount',
  'unit price': 'unitPrice',
  quantity: 'quantity',
  'renewal interval unit': 'interval',
  'renewal interval quantity': 'intervalCount',
  currency: 'currency',
  'trial ends at': 'trialEnd',
  'first paid at': 'firstPaid',
  'ends at': 'endedAt',
  'updated at': 'updatedAt',
  'discount total': 'coupon',
  'tax inclusive': 'taxInclusive',
  'is usage based': 'usageType',
  'test mode': 'testMode',
};

/** Headings that are the order total (tax included, after discounts) rather than the subtotal. */
const LS_TAX_INCLUDED = new Set(['total', 'total usd', 'amount', 'price', 'total formatted']);

export const LEMONSQUEEZY_REQUIRED_COLUMNS = [
  'id',
  'customer_id (or user_email)',
  'status',
  'created_at',
  'subtotal (cents, before tax) or unit_price (cents) with quantity',
  'renewal_interval_unit',
];

const gone = (what: string): StatusRule => ({
  stop: ['endedAt'],
  noDate: `it is ${what} but has no ends_at date, so the month it stopped paying is unknown.`,
  ended: true,
});

export const LEMONSQUEEZY: SubscriptionProfile = {
  source: 'lemonsqueezy',
  vendor: 'Lemon Squeezy',
  fileName: 'the Lemon Squeezy export',
  what: 'a Lemon Squeezy subscriptions export',
  headings: LS_HEADINGS,
  labels: {
    id: 'id',
    customer: 'customer_id',
    status: 'status',
    amount: 'subtotal',
    unitPrice: 'unit_price',
    quantity: 'quantity',
    interval: 'renewal_interval_unit',
    intervalCount: 'renewal_interval_quantity',
    currency: 'currency',
    start: 'created_at',
    created: 'created_at',
    trialEnd: 'trial_ends_at',
    firstPaid: 'first_paid_at',
    endedAt: 'ends_at',
    updatedAt: 'updated_at',
    coupon: 'discount_total',
    taxInclusive: 'tax_inclusive',
    usageType: 'is_usage_based',
    testMode: 'test_mode',
  },
  required: LEMONSQUEEZY_REQUIRED_COLUMNS,
  exportHelp:
    "Lemon Squeezy's public documentation describes a CSV export for orders only (Help Center, Exporting orders) and does not publish a layout for subscriptions, so FounderKit needs a subscriptions CSV with those columns, named as in the Lemon Squeezy API (the Subscription object, the subtotal in cents from the subscription's latest invoice, and the renewal interval from its price), with every status, not only active ones.",
  statuses: {
    on_trial: { skip: 'on trial: not in MRR until the trial ends and they pay' },
    active: {},
    past_due: {},
    // "cancelled": the customer cancelled future payments, but the subscription stays valid until ends_at (the end
    // of the period already paid). "expired": it has ended at ends_at.
    cancelled: gone('cancelled'),
    expired: gone('expired'),
    // Lemon Squeezy gives no date for when a pause began or a subscription went unpaid: updated_at is the nearest
    // documented date, and a paused or unpaid subscription pays nothing.
    paused: {
      stop: ['updatedAt'],
      noDate: 'it is paused but has no updated_at date, so the month its payments stopped is unknown.',
      approx: (n) => `${plural(n, 'paused subscription')} ${n === 1 ? 'stops' : 'stop'} counting at ${n === 1 ? 'its' : 'their'} updated_at date: a paused subscription collects no payment, and Lemon Squeezy's export does not say when the pause began.`,
    },
    unpaid: {
      stop: ['updatedAt'],
      noDate: 'it is unpaid but has no updated_at date, so the month its payments stopped is unknown.',
      approx: (n) => `${plural(n, 'unpaid subscription')} ${n === 1 ? 'stops' : 'stop'} counting at ${n === 1 ? 'its' : 'their'} updated_at date: Lemon Squeezy counts a subscription unpaid after its last payment retry fails, and the export does not say the exact day.`,
    },
  },
  statusList: 'on_trial, active, paused, past_due, unpaid, cancelled, expired',
  cents: true,
  amountIsTotal: true,
  amountNote: "Lemon Squeezy's subtotal is the whole invoice and unit_price is per unit, so there is nothing to choose.",
  endedName: 'cancelled or expired',
  amountRefusal: {
    headings: LS_TAX_INCLUDED,
    message: (found) => `the amount column (${found.join(', ')}) is the order or invoice total, which includes tax (Lemon Squeezy is the merchant of record and adds VAT or sales tax). MRR is without tax: FounderKit reads "subtotal" (cents, before tax) or "unit_price" (cents) with quantity.`,
  },
  blankInterval: 'renewal_interval_unit is empty: Lemon Squeezy leaves it empty for products that are not subscriptions.',
  row: (cell) => {
    if (truthy(cell('testMode'))) return { skip: 'test mode: not real revenue' };
    if (truthy(cell('usageType'))) return { skip: 'usage-based billing: the amount varies with usage, so (like Stripe metered prices) they are left out of MRR' };
    if (truthy(cell('taxInclusive'))) {
      return { fail: 'its invoice is tax inclusive (tax_inclusive is true), so the subtotal includes tax and MRR without tax cannot be worked out. Export it with the price before tax.' };
    }
    return null;
  },
  discount: {
    of: (raw) => (raw.trim() && !/^0+$/.test(raw.trim()) ? raw.trim() : null),
    refuse: (cents) =>
      `it has a discount (discount_total ${cents}). The export does not show whether the discount recurs, so MRR after discounts cannot be computed. To use MRR before discounts (subtotal is before them), import again choosing list prices (coupons: "list-price"); or export without the discount_total column if you count MRR before discounts.`,
    counted: (n) => `${plural(n, 'subscription')} with a discount ${n === 1 ? 'is' : 'are'} counted at the subtotal, before the discount, as asked: MRR is before discounts.`,
  },
  freeWhy: 'free (subtotal 0): left out of MRR, as Stripe leaves free plans out',
  priceNote:
    "Each subscription is counted at the subtotal (or unit price) in the export in every month it counts: Lemon Squeezy keeps an existing subscription at the price it was created with, but a plan change on the same subscription replaces it, so the new price shows in the months before the change. A cancelled subscription counts until its ends_at (it stays valid until then).",
  filterHint: 'If it was filtered to active ones, past months miss their churn: export with every status.',
  notes: (has) =>
    has('firstPaid')
      ? []
      : ["Lemon Squeezy clears trial_ends_at once a trial is over, so a subscription that began with a free trial is counted from its created_at date (the start of the trial), which brings its first month forward. Add a first_paid_at column (the created_at of its first paid invoice) to count it from its first payment."],
};

// ---------------------------------------------------------------------------------------------------------------
// Polar

const POLAR_HEADINGS: Record<string, Col> = {
  email: 'customerEmail',
  'started at': 'start',
  status: 'status',
  'net amount': 'amount',
  currency: 'currency',
  'billing interval': 'interval',
  'trial end': 'trialEnd',
  'canceled at': 'canceledAt',
  'ends at': 'endsAt',
  'ended at': 'endedAt',
  'current period start': 'periodStart',
  'current period end': 'periodEnd',
  discount: 'netDiscount',
};

/** "Amount" is what the customer is charged: tax included when the price is tax inclusive. Read only "Net Amount". */
const POLAR_TAX_MAYBE = new Set(['amount']);

/**
 * Currencies without hundredths (ISO 4217 minor unit 0, and those Stripe, Polar's processor, treats so). Polar's export
 * divides every stored amount by 100 and its docs call stored amounts "cents" for every currency, so whether a JPY
 * amount in the file is yen is not documented: refused rather than read a hundred times off.
 */
const NO_CENTS = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);

export const POLAR_REQUIRED_COLUMNS = ['Email', 'Status', 'Net Amount', 'Currency', 'Billing Interval', 'Started At'];

const polarEnded = (what: string): StatusRule => ({
  stop: ['endedAt', 'endsAt', 'canceledAt'],
  noDate: `it is ${what} but has no Ended At, Ends At or Canceled At date, so the month it stopped paying is unknown. Export again adding those columns (Cancellation group).`,
  ended: true,
});

export const POLAR: SubscriptionProfile = {
  source: 'polar',
  vendor: 'Polar',
  fileName: 'the Polar export',
  what: 'a Polar subscriptions export',
  noId: true,
  intervalHasCount: true,
  requireAlso: ['currency'],
  headings: POLAR_HEADINGS,
  labels: {
    customer: 'Email',
    customerEmail: 'Email',
    status: 'Status',
    amount: 'Net Amount',
    interval: 'Billing Interval',
    currency: 'Currency',
    start: 'Started At',
    created: 'Started At',
    trialEnd: 'Trial End',
    canceledAt: 'Canceled At',
    endsAt: 'Ends At',
    endedAt: 'Ended At',
    periodStart: 'Current Period Start',
    periodEnd: 'Current Period End',
    netDiscount: 'Discount',
  },
  required: POLAR_REQUIRED_COLUMNS,
  exportHelp:
    'In the Polar dashboard open Sales, Subscriptions, clear the filters (every status), choose Export CSV from the actions menu, set the date range to start before your first subscription, and tick Email, Started At, Status, Billing Interval, Current Period End, Trial End, Canceled At, Ends At, Ended At, Currency, Discount and Net Amount (https://polar.sh/docs/features/subscriptions/introduction#export-subscriptions).',
  statuses: {
    trialing: { skip: 'trialing: not in MRR until the trial ends and they pay' },
    trial_ended: { skip: 'trial ended without a payment method, so they never paid' },
    incomplete: { skip: 'incomplete: the first payment was never confirmed, so they never counted' },
    incomplete_expired: { skip: 'incomplete: the first payment was never confirmed, so they never counted' },
    active: {},
    past_due: {},
    canceled: polarEnded('canceled'),
    // Polar: "Treat the less common incomplete_expired and unpaid statuses as ended subscriptions."
    unpaid: polarEnded('unpaid'),
    // Polar pauses at the end of the current period ("keeps the subscription active ... until current_period_end.
    // Then it moves to paused"), and a paused subscription's period does not move on, so that is when it stopped.
    paused: {
      stop: ['periodEnd'],
      noDate: 'it is paused but has no Current Period End: Polar pauses a subscription at the end of its current period, and without that date the month its payments stopped is unknown. Export again adding Current Period End.',
    },
  },
  statusList: 'active, past_due, trialing, trial_ended, paused, canceled, unpaid, incomplete, incomplete_expired',
  amountIsTotal: true,
  amountNote: "Polar's Net Amount is what the whole billing cycle charges (every seat included), so there is nothing to choose.",
  endedName: 'canceled',
  currencyHint:
    "Polar charges each customer in their local currency when a product has prices in several, and its export has no currency filter: split the file by its Currency column, one file per currency, or convert first",
  amountRefusal: {
    headings: POLAR_TAX_MAYBE,
    message: () =>
      'the export has "Amount" but not "Net Amount". Polar\'s Amount is what the customer is charged: it includes tax when the price is tax inclusive, which is Polar\'s default ("Location based") for customers outside the United States, Canada and India, and the file does not say which rows those are. MRR is without tax: export again ticking Net Amount (Product & Amounts), which is the same amount with included tax taken out.',
  },
  row: (cell) => {
    const currency = cell('currency').toUpperCase();
    if (NO_CENTS.has(currency)) {
      return {
        fail: `its currency is ${currency}, which has no hundredths. Polar's export divides every stored amount by 100 and its documentation does not say whether a ${currency} amount is stored in whole units, so the amount could be read a hundred times off. Convert these subscriptions to another currency first.`,
      };
    }
    return null;
  },
  netDiscount: {
    of: (raw) => raw.trim() !== '',
    warning: (n) =>
      `${plural(n, 'subscription')} ${n === 1 ? 'has' : 'have'} a discount: Polar's amounts are after the discount in force today (MRR after discounts, as Stripe computes it). The export does not say whether a discount runs once, for some months or forever, so a discount that has ended or will end shows as it is today in every month.`,
  },
  freeWhy: 'free or usage-only (Net Amount 0): left out of MRR, as Stripe leaves free plans and metered prices out',
  priceNote:
    "Each subscription is counted at its Net Amount today (Polar: after the discount in force, without tax, every seat included) in every month it counts, so a plan, seat count or discount changed since is carried back in time, and a subscription that was paused and resumed shows no pause. Usage (metered) charges are not in a subscription's amount (a metered price adds 0 to it), so, as in Stripe's MRR, only the fixed part counts. A subscription scheduled to cancel is still active and counts until it ends; one canceled after its payment retries ran out counts until it ended (Polar retries for about three weeks).",
  filterHint: 'If it was filtered by status or by start date, past months miss their churn or customers: clear the filters and set the date range to start before your first subscription.',
  notes: (has) => {
    const out: string[] = [];
    if (!has('trialEnd')) out.push('The export has no Trial End column: a subscription that began with a free trial is counted from Started At (the start of the trial), which brings its first month forward. Tick Trial End to count it from the end of the trial.');
    if (!has('netDiscount')) out.push("The export has no Discount column: Polar's amounts are after the discount in force today, so MRR is after discounts (as Stripe computes it) whether or not the column is there.");
    return out;
  },
};

// Recurly

const RECURLY_HEADINGS: Record<string, Col> = {
  uuid: 'id',
  'account code': 'customer',
  email: 'customerEmail',
  state: 'status',
  'auto renew': 'autoRenew',
  currency: 'currency',
  quantity: 'quantity',
  'total recurring amount': 'amount',
  'current period started at': 'periodStart',
  'current period ends at': 'periodEnd',
  'trial ends at': 'trialEnd',
  'activated at': 'start',
  'created at': 'created',
  'canceled at': 'canceledAt',
  'expires at': 'endedAt',
  'paused at': 'pausedAt',
  'shipping amount in cents': 'shipping',
  'pricing model': 'pricingModel',
  'tax inclusive': 'taxInclusive',
};

/** unit_amount and add_on_amount are parts of the cycle, not the whole recurring charge: never read as the amount. */
const RECURLY_PARTS = new Set(['unit amount', 'add on amount']);

export const RECURLY_REQUIRED_COLUMNS = [
  'uuid',
  'account_code',
  'state',
  'total_recurring_amount',
  'currency',
  'current_period_started_at and current_period_ends_at',
  'activated_at (or created_at)',
  'tax_inclusive',
  'pricing_model',
];

const recurlyStopped = (what: string): StatusRule => ({
  stop: ['endedAt'],
  noDate: `it is ${what} but has no expires_at date, so the month it stopped paying is unknown. Export again with version 7 (expires_at is filled in when a subscription cancels with its expected expiration date).`,
  ended: true,
});

export const RECURLY: SubscriptionProfile = {
  source: 'recurly',
  vendor: 'Recurly',
  fileName: 'the Recurly export',
  what: 'a Recurly Subscriptions export',
  requireAlso: ['currency', 'taxInclusive', 'pricingModel'],
  intervalFromPeriod: true,
  headings: RECURLY_HEADINGS,
  labels: {
    id: 'uuid',
    customer: 'account_code',
    customerEmail: 'email',
    status: 'state',
    amount: 'total_recurring_amount',
    quantity: 'quantity',
    currency: 'currency',
    start: 'activated_at',
    created: 'created_at',
    trialEnd: 'trial_ends_at',
    canceledAt: 'canceled_at',
    endedAt: 'expires_at',
    pausedAt: 'paused_at',
    periodStart: 'current_period_started_at',
    periodEnd: 'current_period_ends_at',
    autoRenew: 'auto_renew',
    shipping: 'shipping_amount_in_cents',
    pricingModel: 'pricing_model',
    taxInclusive: 'tax_inclusive',
  },
  required: RECURLY_REQUIRED_COLUMNS,
  exportHelp:
    'In the Recurly admin console open Analytics > Exports, choose Subscriptions (version 7), set Subscription Status to All, Export On to Activated and Time range to All Time, click Generate Export, download the ZIP, unzip it and choose the CSV inside. Set the site time zone to UTC first (Configuration > Site Settings) so the timestamps are stamped UTC. The API serves the same files: GET /export_dates, then GET /export_dates/{export_date}/export_files.',
  statuses: {
    // The export docs give "pending" as a state; the API and the subscription dashboard call a subscription whose
    // start date has not arrived "future". Either way nothing has been invoiced yet.
    pending: { skip: 'starts in the future (pending): not invoiced yet, so not in MRR until it starts' },
    future: { skip: 'starts in the future (future): not invoiced yet, so not in MRR until it starts' },
    active: {},
    // Canceled: set to expire at the end of the current term and still active until expires_at ("date and time the
    // subscription was/will churn"); Expired: churned at expires_at.
    canceled: recurlyStopped('canceled'),
    expired: recurlyStopped('expired'),
    // Paused: no invoices are generated during a pause; paused_at is when the pause began (or will begin, for a
    // scheduled pause), and Recurly pauses at the next billing date.
    paused: {
      stop: ['pausedAt'],
      noDate: 'it is paused but has no paused_at date, so the month its payments stopped is unknown.',
    },
  },
  statusList: 'active, canceled, expired, paused, pending, future',
  amountIsTotal: true,
  amountNote: "Recurly's total_recurring_amount is unit_amount x quantity + add_on_amount (the whole billing period, every seat and add-on), so there is nothing to choose.",
  endedName: 'canceled or expired',
  amountRefusal: {
    headings: RECURLY_PARTS,
    message: (found) =>
      `the export has ${found.join(', ')} but no total_recurring_amount. total_recurring_amount is unit_amount x quantity + add_on_amount, the whole recurring charge for the billing period; export the Subscriptions report (version 7) with that column.`,
  },
  invisibleDiscounts: {
    refuse:
      'Recurly\'s Subscriptions export has no coupon or discount column, and total_recurring_amount (unit_amount x quantity + add_on_amount) is before any coupon discount, so FounderKit cannot tell which subscriptions have one. If you count MRR before discounts, import again choosing list prices (coupons: "list-price"); otherwise this export cannot be imported. Nothing was imported.',
    counted: (n) =>
      `${plural(n, 'subscription')} ${n === 1 ? 'is' : 'are'} counted at total_recurring_amount, before any coupon discount, as asked: MRR is before discounts. Recurly's Subscriptions export has no coupon or discount column, so a coupon on these subscriptions is not seen.`,
  },
  row: (cell) => {
    const state = cell('status').trim().toLowerCase();
    // A trial is the current billing period: trial_ends_at is after the period's start. Trials are not MRR, and
    // the trial's length is not the billing interval (skip before the interval is read).
    if (state === 'active' && cell('trialEnd') && cell('periodStart')) {
      const te = readSubscriptionDate(cell('trialEnd'));
      const ps = readSubscriptionDate(cell('periodStart'));
      if (typeof te === 'number' && typeof ps === 'number' && te > ps) return { skip: 'in trial: not in MRR until the trial ends and they pay' };
    }
    const tax = cell('taxInclusive').trim().toLowerCase();
    if (tax === '') return { fail: 'tax_inclusive is empty: the export does not say whether total_recurring_amount includes tax, so MRR without tax cannot be worked out.' };
    if (truthy(tax)) {
      return { fail: 'it is billed tax inclusive (tax_inclusive is TRUE), so total_recurring_amount includes tax and the export has no tax amount: MRR without tax cannot be worked out. Export from a site or plan with tax-exclusive pricing.' };
    }
    const model = cell('pricingModel').trim().toLowerCase();
    if (model !== 'fixed') {
      return {
        fail:
          model === 'ramp'
            ? `its pricing_model is ramp: the export gives only the price of the current ramp interval (current_ramp_id), and earlier months were billed at other prices the export does not show, so its MRR cannot be computed.`
            : model === ''
              ? 'pricing_model is empty: the export does not say whether the subscription is fixed or ramp.'
              : `pricing_model "${cell('pricingModel')}" is not fixed or ramp.`,
      };
    }
    const shipping = cell('shipping').trim();
    if (shipping !== '' && !/^0+(\.0+)?$/.test(shipping)) {
      return { fail: `shipping_amount_in_cents is ${shipping}: total_recurring_amount is unit_amount x quantity + add_on_amount and does not include shipping, and the export does not say whether shipping recurs each billing cycle, so this subscription's MRR is ambiguous.` };
    }
    // auto_renew FALSE: "configured to expire at the end of the current term"; expires_at is when it churns.
    if (state === 'active' && /^(false|no|0)$/i.test(cell('autoRenew').trim())) {
      return { stop: ['endedAt'], stopNoDate: 'it is set not to renew (auto_renew is FALSE) but has no expires_at date, so the month it stops paying is unknown.' };
    }
    return null;
  },
  freeWhy: 'free (total_recurring_amount 0): left out of MRR, as Stripe leaves free plans out',
  priceNote:
    "Each subscription is counted at its total_recurring_amount today (Recurly: unit_amount x quantity + add_on_amount, before coupon discounts, in the currency's main unit) in every month it counts, so a plan or add-on changed since is carried back in time, and a subscription paused and resumed shows no pause. The Subscriptions export has no billing-interval column: the interval is read from the current billing period (current_period_started_at to current_period_ends_at), a whole number of calendar months (same day of month, or month end to month end) as that many months and any other whole number of days as that many days. A canceled subscription counts until expires_at; a paused one stops at paused_at; one that does not renew (auto_renew FALSE) counts until expires_at.",
  filterHint: 'If the export was filtered by status, by export-on date or by time range, past months miss their churn or customers: choose Subscription Status All, Export On Activated and Time range All Time.',
};


// ---------------------------------------------------------------------------------------------------------------
// RevenueCat

const REVENUECAT_HEADINGS: Record<string, Col> = {
  'rc original app user id': 'customer',
  'store transaction id': 'id',
  'renewal number': 'renewalNumber',
  'product duration': 'interval',
  'start time': 'start',
  'effective end time': 'endedAt',
  'end time': 'endsAt',
  'purchased currency': 'currency',
  'price in purchased currency': 'amount',
  'is auto renewable': 'autoRenew',
  'is trial period': 'isTrial',
  'is sandbox': 'isSandbox',
  'ownership type': 'ownership',
  store: 'store',
};

/** price_in_usd / purchase_price_* are USD-converted (or gross) columns, not the per-currency price RevenueCat's MRR query reads. */
const REVENUECAT_OTHER_AMOUNTS = new Set(['purchase price in purchased currency', 'price in usd', 'purchase price in usd']);

export const REVENUECAT_REQUIRED_COLUMNS = [
  'rc_original_app_user_id',
  'store_transaction_id and renewal_number',
  'product_duration',
  'start_time',
  'effective_end_time',
  'price_in_purchased_currency',
  'purchased_currency',
  'is_trial_period',
  'is_auto_renewable',
  'is_sandbox',
  'ownership_type',
  'store',
];

export const REVENUECAT: SubscriptionProfile = {
  source: 'revenuecat',
  vendor: 'RevenueCat',
  fileName: 'the RevenueCat export',
  what: 'a RevenueCat Transactions export',
  impliedStatus: 'active',
  idParts: ['id', 'renewalNumber'],
  noEndedWarning: true,
  endInclusive: true,
  requireAlso: ['currency', 'isTrial', 'autoRenew', 'isSandbox', 'ownership', 'store', 'renewalNumber'],
  headings: REVENUECAT_HEADINGS,
  labels: {
    id: 'store_transaction_id',
    renewalNumber: 'renewal_number',
    customer: 'rc_original_app_user_id',
    amount: 'price_in_purchased_currency',
    interval: 'product_duration',
    currency: 'purchased_currency',
    start: 'start_time',
    endedAt: 'effective_end_time',
    endsAt: 'end_time',
    autoRenew: 'is_auto_renewable',
    isTrial: 'is_trial_period',
    isSandbox: 'is_sandbox',
    ownership: 'ownership_type',
    store: 'store',
  },
  required: REVENUECAT_REQUIRED_COLUMNS,
  exportHelp:
    'In RevenueCat open the Scheduled Data Exports integration (S3, Google Cloud Storage, Azure or Email), enable the Transactions feed, and tick at least rc_original_app_user_id, store_transaction_id, renewal_number, product_duration, start_time, end_time, effective_end_time, purchased_currency, price_in_purchased_currency, is_auto_renewable, is_trial_period, is_sandbox, ownership_type and store (CSV; the docs list every column at revenuecat.com/docs/integrations/scheduled-data-exports/transactions).',
  statuses: {
    active: {
      stop: ['endedAt'],
      noDate: 'it has no effective_end_time date, so the month it stops paying is unknown. Tick effective_end_time in the export columns (RevenueCat\'s own MRR query only counts transactions that have it).',
    },
  },
  statusList: 'active (every transaction row is active until its effective_end_time)',
  amountIsTotal: true,
  amountNote: "RevenueCat's price_in_purchased_currency is the price of the whole transaction (after refunds), so there is nothing to choose.",
  endedName: 'ended',
  amountRefusal: {
    headings: REVENUECAT_OTHER_AMOUNTS,
    message: (found) =>
      `the export has ${found.join(', ')} but no price_in_purchased_currency. RevenueCat's own MRR query reads price_in_purchased_currency (the price in the customer's currency, after refunds); price_in_usd is converted to USD and purchase_price_in_purchased_currency is before refunds. Tick price_in_purchased_currency in the Transactions feed columns.`,
  },
  currencyHint:
    "RevenueCat's Transactions feed has no currency filter: split the file by purchased_currency, one file per currency, or convert first",
  row: (cell) => {
    if (truthy(cell('isTrial'))) return { skip: 'a free trial: not in MRR until the trial ends and they pay (RevenueCat leaves trials out of MRR)' };
    if (!truthy(cell('autoRenew'))) return { skip: 'not an auto-renewable subscription (a one-time purchase): not recurring revenue' };
    if (cell('store').trim().toLowerCase() === 'promotional') return { skip: 'promotional (granted, not paid): RevenueCat leaves it out of MRR' };
    if (truthy(cell('isSandbox'))) return { skip: 'sandbox: not real revenue' };
    if (cell('ownership').trim().toUpperCase() === 'FAMILY_SHARED') return { skip: 'family shared: RevenueCat leaves family-shared transactions out of active subscriptions and MRR' };
    if (cell('interval').trim() === '') {
      return { fail: 'product_duration is empty: RevenueCat does not know the standard duration of this product, so its monthly value cannot be worked out. Tick product_duration in the Transactions feed columns.' };
    }
    // RevenueCat's "Known quirks": Google invalidates a transaction by dating its end before its start.
    const e = readSubscriptionDate(cell('endsAt'));
    const st = readSubscriptionDate(cell('start'));
    if (typeof e === 'number' && typeof st === 'number' && e <= st) {
      return { skip: 'invalid transaction (end_time is on or before start_time: Google invalidates a transaction it could not bill)' };
    }
    return null;
  },
  freeWhy: 'free (price 0): left out of MRR, as Stripe leaves free plans out',
  priceNote:
    "Each transaction is counted at its price_in_purchased_currency (RevenueCat: the revenue generated by the transaction after full and partial refunds, in the currency the customer paid) normalised to a month by its product_duration (P1D, P1W, P1M, P3M, P6M, P1Y, ...: a month is 1, a year 1/12, a week 12/52 and a day 12/365, as in Stripe's MRR). RevenueCat's own MRR query uses 4 weeks per month for weekly products and the actual period length for intro offers; here a weekly product is 12/52 per week and an intro offer uses product_duration. A transaction counts from start_time until effective_end_time (RevenueCat's reference point for expiry, refunds and grace periods); a customer whose next renewal transaction is in the file keeps paying at the same price, so a renewal at the same price is no movement. RevenueCat updates a transaction's snapshot (a refund, a billing issue) across deliveries: use one export and, when you combine several, keep the latest updated_at of each store_transaction_id + renewal_number.",
  filterHint: '',
};


export const PROFILES: Record<SubscriptionSource, SubscriptionProfile> = { stripe: STRIPE, paddle: PADDLE, lemonsqueezy: LEMONSQUEEZY, polar: POLAR, recurly: RECURLY, revenuecat: REVENUECAT };

/** The sources' names for messages and the view. */
export const SOURCE_NAMES: Record<SubscriptionSource, string> = { stripe: 'Stripe', paddle: 'Paddle', lemonsqueezy: 'Lemon Squeezy', polar: 'Polar', recurly: 'Recurly', revenuecat: 'RevenueCat' };

/** Reads a subscriptions export from the named source. */
export function readSubscriptionExport(source: SubscriptionSource, text: string, name?: string, opts: SubscriptionOptions = {}): SubscriptionImport {
  return readSubscriptions(PROFILES[source], text, name, opts);
}
