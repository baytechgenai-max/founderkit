/**
 * import_subscriptions: the scorecard's MRR, its movements and customer counts from a billing system's
 * subscriptions export (Stripe, Paddle, Lemon Squeezy, Polar or Recurly), so a founder does not retype them. Shows what would change
 * first (the default); `save: true` saves it. The reading and the month-by-month MRR are in `@founderkit/core`
 * (`readSubscriptionExport`, `subscriptionPlan`), shared with the view. `import_stripe` (round 17) stays as an alias:
 * the same handler with the source fixed to Stripe, and the same results it always had.
 *
 * One tool with a `source` rather than a tool per vendor: the three exports are different files but the same
 * request and the same answer (one subscriptions file in, seven scorecard fields out, the same preview and save
 * flow), and the MRR engine is one piece of code. A tool each would triple the tool list the model reads for one
 * decision it can take from an argument; the few options that mean something for one source only (`amountIs` for
 * Stripe) are refused for the others by the reader, with the reason. Not `import_financials` with a source: that is
 * one month of an accounting report, a different input and result (see round 17's log). Same annotations as
 * import_financials (OVERWRITE: it overwrites fields; save=false writes nothing).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  describeSubscriptionPlan,
  readSubscriptionExport,
  subscriptionPlan,
  SUBSCRIPTION_SOURCES,
  type SubscriptionImport,
  type SubscriptionPlan,
  type SubscriptionSource,
} from '@founderkit/core';
import { currentMonth, patchMetrics } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { modelInput } from './schemas';

/** A subscriptions export runs to a few hundred bytes per subscription; this holds well over 10,000 of them. */
export const MAX_SUBSCRIPTION_CHARS = 5_000_000;

const NAME: Record<SubscriptionSource, string> = { stripe: 'Stripe', paddle: 'Paddle', lemonsqueezy: 'Lemon Squeezy', polar: 'Polar', recurly: 'Recurly', revenuecat: 'RevenueCat' };

function detailLines(imp: SubscriptionImport): string[] {
  return [...imp.warnings.map((w) => `Check: ${w}`), ...imp.notImported.map((n) => `Not imported: ${n}`)];
}

/** The structured result: the picked month, the history and the changes. */
export function subscriptionPreviewOf(imp: SubscriptionImport, plan: SubscriptionPlan) {
  return {
    source: imp.source,
    month: imp.month,
    currency: imp.currency,
    months: imp.months,
    nrr12: imp.nrr12,
    changes: plan.changes,
    warnings: imp.warnings,
    notImported: imp.notImported,
  };
}

const COMMON = {
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .max(7)
    .optional()
    .describe('Use this month (YYYY-MM) instead of the latest complete one.'),
  coupons: z.enum(['list-price']).optional().describe('"list-price": count subscriptions with a coupon or discount at the price before it (MRR before discounts). Only when the founder agrees. Not needed for Paddle, whose amounts are already net of discounts. Needed for Recurly, whose Subscriptions export has no coupon or discount column at all: without it a Recurly import is refused.'),
  decimal: z.enum(['.', ',']).optional().describe('The decimal mark of the amounts, when the founder says. Default: read from the file.'),
  save: z.boolean().optional().describe('Default false: show what would change, save nothing. true: save it.'),
};

const AMOUNT_IS = z.enum(['per-unit', 'total']).optional().describe('Stripe only. When subscriptions have a quantity above 1: whether Amount is the price of one unit ("per-unit") or of the whole quantity ("total"). Ask the founder.');

const RULES =
  "MRR is computed month by month (UTC calendar months, measured at each month's end) as Stripe defines it: active and past_due subscriptions normalised to a month; trials, free and usage-based prices excluded; canceled, expired, paused and unpaid stop counting; a customer's subscriptions count together. The latest complete month is used unless month is given; the text also gives ARPA, logo churn and 12-month net revenue retention when the export has 12 months of history.";
const FLOW =
  'Without save it only shows what would change, and what it did not import and why: show that to the founder and call again with save=true when they agree.';

type Opts = { csv: string; month?: string; amountIs?: 'per-unit' | 'total'; coupons?: 'list-price'; decimal?: '.' | ','; save?: boolean };

export function registerSubscriptionTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, whatIfBase, ui } = deps;

  async function run(source: SubscriptionSource, { csv, month, amountIs, coupons, decimal, save }: Opts, legacyKey: boolean) {
    const saved = await store.load();
    const imp = readSubscriptionExport(source, csv, undefined, { month, amountIs, coupons, decimal, currency: saved.company.currency, currentMonth: currentMonth() });
    const keyed = (preview: ReturnType<typeof subscriptionPreviewOf>) => ({ subscriptions: preview, ...(legacyKey ? { stripe: preview } : {}) });
    if (!imp.ok) {
      const errors = { errors: imp.errors, notImported: imp.notImported };
      return fail(['Nothing was imported or changed.', ...imp.errors, ...detailLines(imp)].join('\n'), { subscriptions: errors, ...(legacyKey ? { stripe: errors } : {}) });
    }
    if (save !== true) {
      const { draft } = await whatIfBase();
      const plan = subscriptionPlan(imp, draft);
      const text = [
        `Preview, nothing saved yet. ${describeSubscriptionPlan(imp, plan, saved.company.currency).join('\n')}`,
        ...detailLines(imp),
        plan.changes.length ? `Show the founder these changes; call ${legacyKey ? 'import_stripe' : 'import_subscriptions'} again with the same csv and options${legacyKey ? '' : ' (and source)'} and save=true to save them.` : '',
      ].filter(Boolean);
      return payload('metrics', saved, text.join('\n'), keyed(subscriptionPreviewOf(imp, plan)));
    }
    let plan: SubscriptionPlan | null = null;
    const { ws, note } = await fromModel((w) => {
      plan = subscriptionPlan(imp, w);
      patchMetrics(w.metrics, plan.metrics);
    });
    const done = plan as unknown as SubscriptionPlan;
    const text = [`${note} Imported from the ${imp.vendor} export. ${describeSubscriptionPlan(imp, done, ws.company.currency).join('\n')}`, ...detailLines(imp)];
    return payload('metrics', ws, text.join('\n'), keyed(subscriptionPreviewOf(imp, done)));
  }

  async function open(source: SubscriptionSource) {
    const saved = await store.load();
    return payload(
      'runway',
      saved,
      `No export was passed, so nothing changed. The Runway view is open at "Import from your billing system" with ${NAME[source]} chosen: the founder can choose the ${NAME[source]} subscriptions export (CSV) there (or pick another billing system from the menu) and sees what would change before anything is saved. Or pass the file's text in csv.`,
      { open: 'subscriptions', source },
    );
  }

  registerAppTool(
    server,
    'import_subscriptions',
    {
      title: 'Import SaaS metrics from a billing export (Stripe, Paddle, Lemon Squeezy, Polar, Recurly, RevenueCat)',
      description:
        `Import the SaaS scorecard's MRR, new, expansion, contraction and churned MRR, customers and new customers from the founder's subscriptions export (CSV) instead of typing them. source says where it is from: "stripe" (the Stripe Dashboard Subscriptions export, exported with All statuses), "paddle" (Paddle Billing's Subscriptions report: every status, no created-at filter) or "lemonsqueezy" (a subscriptions CSV with the columns named as in the Lemon Squeezy API: Lemon Squeezy documents a CSV export for orders only; amounts are cents, before tax), "polar" (Polar's dashboard export, Sales > Subscriptions > Export CSV, with every status and the Net Amount, Currency, Current Period End, Trial End and cancellation date columns ticked) or "recurly" (Analytics > Exports > Subscriptions, version 7, all statuses, activated, all time; unzip the CSV; amounts are total_recurring_amount in main units, before coupon discounts, and the interval is read from the current billing period) or "revenuecat" (the Transactions feed of Scheduled Data Exports as CSV: one row per transaction, named store_transaction_id + renewal_number; price_in_purchased_currency from start_time to effective_end_time, normalised by product_duration P1D/P1W/P1M/P3M/P1Y; trials, one-time purchases, promotional, sandbox and family-shared rows are left out). Pass the file's text as it is (csv). ${RULES} Called with no csv, it opens the Runway view at its "Import from your billing system" panel for the founder to choose the file there, and changes nothing. ${FLOW} It refuses what it cannot read without guessing: several currencies, an export in another currency than the workspace, amounts that include tax (Lemon Squeezy totals; Polar's Amount without Net Amount; Recurly tax_inclusive rows), currencies without hundredths in a Polar export, ramp-priced or shipping-charged Recurly subscriptions, a subscription that ended without an end date, coupons or discounts the export does not show unless coupons="list-price" (for Recurly the export has no coupon column at all, so coupons="list-price" is always needed), and for Stripe quantities above 1 unless amountIs says whether Amount is per unit. Differences by source: Paddle's amount is what the last paid cycle charged, excluding tax and net of discounts, and Paddle's report shows today's state only; Lemon Squeezy cancelled subscriptions count until ends_at, and a paused or unpaid one stops at updated_at (stated in the text); Polar's Net Amount is after the discount in force today and without tax, a paused subscription stops at its current period end, and its export has no subscription id, so rows are named by line; Recurly's canceled subscriptions count until expires_at, paused stops at paused_at, and the interval (calendar months or days) comes from current_period_started_at to current_period_ends_at (stated in the text); RevenueCat's Transactions feed is a ledger of transactions, so a renewal at the same price is no movement and a customer's transactions are summed; it has no status column (each row is active until effective_end_time) and no currency filter (stated in the text).`,
      inputSchema: modelInput({
        source: z.enum(SUBSCRIPTION_SOURCES as [SubscriptionSource, ...SubscriptionSource[]]).describe('Where the export is from: "stripe", "paddle", "lemonsqueezy", "polar", "recurly" or "revenuecat". Ask the founder if it is not clear.'),
        csv: z.string().max(MAX_SUBSCRIPTION_CHARS).optional().describe("The subscriptions export's text, exactly as exported."),
        ...COMMON,
        amountIs: AMOUNT_IS,
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ source, csv, ...rest }) => (csv === undefined ? open(source) : run(source, { csv, ...rest }, false)),
  );

  // The round 17 tool, unchanged for its callers: the same handler with the source fixed to Stripe.
  registerAppTool(
    server,
    'import_stripe',
    {
      title: 'Import SaaS metrics from Stripe',
      description:
        `Import the SaaS scorecard's MRR, new, expansion, contraction and churned MRR, customers and new customers from the founder's Stripe Dashboard Subscriptions export (CSV, exported with All statuses), instead of typing them. Same as import_subscriptions with source "stripe" (use that one for Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat exports). Pass the file's text as it is (csv). ${RULES} Called with no csv, it opens the Runway view at its "Import from your billing system" panel with Stripe chosen, and changes nothing. ${FLOW} It refuses what it cannot read without guessing: several currencies, an export in another currency than the workspace, quantities above 1 unless amountIs says whether Amount is per unit, coupons unless coupons="list-price" (MRR before discounts), a canceled subscription without an end date.`,
      inputSchema: modelInput({
        csv: z.string().max(MAX_SUBSCRIPTION_CHARS).optional().describe("The Stripe subscriptions export's text, exactly as exported."),
        ...COMMON,
        amountIs: AMOUNT_IS,
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ csv, ...rest }) => (csv === undefined ? open('stripe') : run('stripe', { csv, ...rest }, true)),
  );
}
