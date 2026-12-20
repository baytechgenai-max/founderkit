/**
 * import_financials: the month's cash, revenue and costs (and MRR) from an accounting tool's export, so a
 * founder does not retype them. Shows what would change first (the default); `save: true` saves it.
 * The reading and the mapping are in `@founderkit/core` (`readFinancials`, `financialsPlan`), shared with the view.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { describeFinancialsPlan, financialsPlan, readFinancials, type FinancialsImport, type FinancialsPlan } from '@founderkit/core';
import { currentMonth, patchMetrics } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { modelInput } from './schemas';

/** A CSV export of one report is a few KB; this is far above any. */
export const MAX_FINANCIALS_CHARS = 1_000_000;

/** Everything a founder should see about an import besides the changes: warnings, then what was left out. */
function detailLines(imp: FinancialsImport): string[] {
  return [...imp.warnings.map((w) => `Check: ${w}`), ...imp.notImported.map((n) => `Not imported: ${n}`)];
}

export function previewOf(imp: FinancialsImport, plan: FinancialsPlan) {
  return { month: imp.month, files: imp.files.map((f) => ({ name: f.name, source: f.source, kind: f.kind })), changes: plan.changes, warnings: imp.warnings, notImported: imp.notImported };
}

export function registerFinancialsTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, whatIfBase, ui } = deps;

  registerAppTool(
    server,
    'import_financials',
    {
      title: 'Import monthly financials',
      description:
        "Import the month's cash, revenue and costs (and MRR) from the founder's accounting export instead of retyping them: a QuickBooks Online or Xero Profit and Loss and/or Balance Sheet saved as CSV (by month, or one month), or a CSV with a Month column and Cash, Revenue, Costs or MRR columns. Pass each file's text as it is (files, or csv for one). The latest month with revenue and costs is used unless month is given. Cash comes from the Balance Sheet's bank total, revenue from total income, costs from cost of sales plus expenses (payroll is set to 0 because the costs include salaries; cost of sales becomes the gross margin), MRR only from an MRR column. Called with no files, it opens the Runway view at its import panel for the founder to choose the files there, and changes nothing. Without save it only shows what would change, and what it did not import and why: show that to the founder and call again with save=true when they agree. Files it cannot read without guessing (an amount that reads two ways, a report that is one total over several months, totals that do not add up to net income) are refused with the reason; pass decimal when the founder says which mark their numbers use.",
      inputSchema: modelInput({
        files: z
          .array(z.object({ name: z.string().max(200).optional(), text: z.string().max(MAX_FINANCIALS_CHARS) }).strict())
          .max(4)
          .optional()
          .describe('The exported CSV files, each with its text exactly as exported (a Profit and Loss and a Balance Sheet, say).'),
        csv: z.string().max(MAX_FINANCIALS_CHARS).optional().describe('One CSV file\'s text, when there is only one.'),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .max(7)
          .optional()
          .describe('Use this month (YYYY-MM) instead of the latest one in the files.'),
        decimal: z.enum(['.', ',']).optional().describe('The decimal mark of the amounts, when the founder says ("1.234,56" uses ","). Default: read from the file.'),
        save: z.boolean().optional().describe('Default false: show what would change, save nothing. true: save it.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ files, csv, month, decimal, save }) => {
      const inputs = [...(files ?? []), ...(csv !== undefined ? [{ name: files?.length ? `file ${files.length + 1}` : 'the CSV', text: csv }] : [])];
      if (inputs.length === 0) {
        // No file text: open the view at its import panel, where the founder chooses the files themselves
        // (an assistant often cannot read files on the founder's computer). Nothing changes.
        const saved = await store.load();
        return payload(
          'runway',
          saved,
          "No files were passed, so nothing changed. The Runway view is open at \"Import from your accounting tool\": the founder can choose the exported CSV files there and sees what would change before anything is saved. Or pass each file's text in files (or csv).",
          { open: 'financials' },
        );
      }
      const imp = readFinancials(inputs, { month, decimal, currentMonth: currentMonth() });
      if (!imp.ok) {
        return fail(['Nothing was imported or changed.', ...imp.errors, ...detailLines(imp)].join('\n'), { financials: { errors: imp.errors, notImported: imp.notImported } });
      }
      if (save !== true) {
        const { draft } = await whatIfBase();
        const plan = financialsPlan(imp, draft);
        const saved = await store.load();
        const text = [
          `Preview, nothing saved yet. ${describeFinancialsPlan(imp, plan, saved.company.currency).join('\n')}`,
          ...detailLines(imp),
          plan.changes.length ? 'Show the founder these changes; call import_financials again with the same files and save=true to save them.' : '',
        ].filter(Boolean);
        return payload('runway', saved, text.join('\n'), { financials: previewOf(imp, plan) });
      }
      let plan: FinancialsPlan | null = null;
      const { ws, note } = await fromModel((w) => {
        plan = financialsPlan(imp, w);
        w.runway = { ...w.runway, ...plan.runway };
        patchMetrics(w.metrics, plan.metrics);
      });
      const done = plan as unknown as FinancialsPlan;
      const text = [`${note} Imported from the accounting export. ${describeFinancialsPlan(imp, done, ws.company.currency).join('\n')}`, ...detailLines(imp)];
      return payload('runway', ws, text.join('\n'), { financials: previewOf(imp, done) });
    },
  );
}
