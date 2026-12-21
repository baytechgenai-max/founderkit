/**
 * import_stripe: the scorecard's MRR, its movements and customer counts from a Stripe Dashboard subscriptions
 * export, so a founder does not retype them. Shows what would change first (the default); `save: true` saves it.
 * The reading and the month-by-month MRR are in `@founderkit/core` (`readStripeSubscriptions`, `stripePlan`),
 * shared with the view.
 *
 * A tool of its own rather than `import_financials` with `source: "stripe"`: the input (one subscriptions export,
 * plus whether Amount is per unit and how coupons count) and the result (seven scorecard fields measured from a
 * history, not one month of an accounting report) have nothing in common with the accounting import, so a shared
 * schema would carry options that apply to one source only; the model reads two short descriptions instead.
 * Same annotations as import_financials (OVERWRITE: it overwrites fields; save=false writes nothing).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { describeStripePlan, readStripeSubscriptions, stripePlan, type StripeImport, type StripePlan } from '@founderkit/core';
import { currentMonth, patchMetrics } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { modelInput } from './schemas';

/** A subscriptions export runs to a few hundred bytes per subscription; this holds well over 10,000 of them. */
export const MAX_STRIPE_CHARS = 5_000_000;

function detailLines(imp: StripeImport): string[] {
  return [...imp.warnings.map((w) => `Check: ${w}`), ...imp.notImported.map((n) => `Not imported: ${n}`)];
}

/** The structured result: the picked month, the history and the changes. */
export function stripePreviewOf(imp: StripeImport, plan: StripePlan) {
  return {
    month: imp.month,
    currency: imp.currency,
    months: imp.months,
    nrr12: imp.nrr12,
    changes: plan.changes,
    warnings: imp.warnings,
    notImported: imp.notImported,
  };
}

export function registerStripeTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, whatIfBase, ui } = deps;

  registerAppTool(
    server,
    'import_stripe',
    {
      title: 'Import SaaS metrics from Stripe',
      description:
        "Import the SaaS scorecard's MRR, new, expansion, contraction and churned MRR, customers and new customers from the founder's Stripe Dashboard Subscriptions export (CSV, exported with All statuses), instead of typing them. Pass the file's text as it is (csv). MRR is computed month by month (UTC calendar months, measured at each month's end) as Stripe defines it: active and past_due subscriptions normalised to a month; trials, free and metered prices, incomplete and paused subscriptions excluded; canceled and unpaid are churn; a customer's subscriptions count together. The latest complete month is used unless month is given; the text also gives ARPA, logo churn and 12-month net revenue retention when the export has 12 months of history. Called with no csv, it opens the Runway view at its \"Import from Stripe\" panel for the founder to choose the file there, and changes nothing. Without save it only shows what would change, and what it did not import and why: show that to the founder and call again with save=true when they agree. It refuses what it cannot read without guessing: several currencies, an export in another currency than the workspace, quantities above 1 unless amountIs says whether Amount is per unit, coupons unless coupons=\"list-price\" (MRR before discounts), a canceled subscription without an end date.",
      inputSchema: modelInput({
        csv: z.string().max(MAX_STRIPE_CHARS).optional().describe("The Stripe subscriptions export's text, exactly as exported."),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .max(7)
          .optional()
          .describe('Use this month (YYYY-MM) instead of the latest complete one.'),
        amountIs: z.enum(['per-unit', 'total']).optional().describe('When subscriptions have a quantity above 1: whether Amount is the price of one unit ("per-unit") or of the whole quantity ("total"). Ask the founder.'),
        coupons: z.enum(['list-price']).optional().describe('"list-price": count subscriptions with a coupon at the price before the discount (MRR before discounts). Only when the founder agrees.'),
        decimal: z.enum(['.', ',']).optional().describe('The decimal mark of the amounts, when the founder says. Default: read from the file.'),
        save: z.boolean().optional().describe('Default false: show what would change, save nothing. true: save it.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ csv, month, amountIs, coupons, decimal, save }) => {
      if (csv === undefined) {
        const saved = await store.load();
        return payload(
          'runway',
          saved,
          'No export was passed, so nothing changed. The Runway view is open at "Import from Stripe": the founder can choose the Stripe subscriptions export (CSV) there and sees what would change before anything is saved. Or pass the file\'s text in csv.',
          { open: 'stripe' },
        );
      }
      const saved = await store.load();
      const imp = readStripeSubscriptions(csv, 'the Stripe export', { month, amountIs, coupons, decimal, currency: saved.company.currency, currentMonth: currentMonth() });
      if (!imp.ok) {
        return fail(['Nothing was imported or changed.', ...imp.errors, ...detailLines(imp)].join('\n'), { stripe: { errors: imp.errors, notImported: imp.notImported } });
      }
      if (save !== true) {
        const { draft } = await whatIfBase();
        const plan = stripePlan(imp, draft);
        const text = [
          `Preview, nothing saved yet. ${describeStripePlan(imp, plan, saved.company.currency).join('\n')}`,
          ...detailLines(imp),
          plan.changes.length ? 'Show the founder these changes; call import_stripe again with the same csv and options and save=true to save them.' : '',
        ].filter(Boolean);
        return payload('metrics', saved, text.join('\n'), { stripe: stripePreviewOf(imp, plan) });
      }
      let plan: StripePlan | null = null;
      const { ws, note } = await fromModel((w) => {
        plan = stripePlan(imp, w);
        patchMetrics(w.metrics, plan.metrics);
      });
      const done = plan as unknown as StripePlan;
      const text = [`${note} Imported from the Stripe export. ${describeStripePlan(imp, done, ws.company.currency).join('\n')}`, ...detailLines(imp)];
      return payload('metrics', ws, text.join('\n'), { stripe: stripePreviewOf(imp, done) });
    },
  );
}
