/** runway_simulator: interactive runway and burn simulator. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { currentMonth, isoDate, sectionRevisions } from '../store';
import { runwayCompareReport } from '../summaries';
import type { ToolDeps } from './deps';
import { OVERWRITE, READ_ONLY } from './annotations';
import { compareRunwayPlansSchema, defined, modelInput, runwayShape } from './schemas';

export function registerRunwayTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, whatIfBase, ui } = deps;

  registerAppTool(
    server,
    'runway_simulator',
    {
      title: 'Runway simulator',
      description:
        'Show an interactive runway and burn simulator: months of cash left, cash-out date, default alive or dead, hiring and fundraising what-ifs. The cash in the bank includes the cash the company received from option exercises (exercised x strikePrice) on the cap table, so the runway, cash-out month and the raise needed are computed from it. Pass any numbers the founder mentioned; omitted fields keep their saved values. hires, raises and oneOffs each replace the saved list, so include the entries that should stay. Set save=false for a hypothetical that must not overwrite saved numbers.',
      inputSchema: modelInput({
        ...runwayShape,
        save: z.boolean().optional().describe('Default true. false = what-if only, nothing is saved.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, ...fields }) => {
      const patch = defined(fields);
      if (Object.keys(patch).length === 0) return payload('runway', await store.load());
      if (save === false) {
        const { saved, draft, note } = await whatIfBase();
        draft.runway = { ...draft.runway, ...patch };
        // Revisions of the saved workspace: "Keep" is refused if the runway changes before it.
        return payload('runway', draft, note, { draft: true, revisions: sectionRevisions(saved) });
      }
      const { ws, note } = await fromModel((w) => {
        w.runway = { ...w.runway, ...patch };
      });
      return payload('runway', ws, note);
    },
  );

  registerAppTool(
    server,
    'compare_runway_plans',
    {
      title: 'Compare two runway plans',
      description:
        'Compare two runway plans side by side with the same simulator as runway_simulator. Pass a (Plan A) and b (Plan B), two runway plans with the runway simulator\'s fields (cash, monthlyRevenue, revenueGrowthPct, grossMarginPct, monthlyPayroll, monthlyOpex, opexGrowthPct, hires, raises, oneOffs, horizonMonths). Every field is optional: omitted fields keep the saved values, and hires, raises and oneOffs replace the saved lists; nothing is saved. Each plan is simulated with the cash from option exercises on the cap table included in cash in the bank. For each side it returns runway months, the cash-out month and label, cash at the horizon (endCash), whether the plan is default alive or dead (status and defaultAlive), total raised, total burn over the horizon (monthly net burn summed, excluding fundraises, i.e. cash + total raised - endCash; negative when the plan generates cash) and the first month it turns cash-flow positive (breakevenMonth / breakevenLabel, null if never), plus diff: the difference B minus A for each figure (null when only one side has a value) and lastsLonger (a, b or tie). Text: a compact Plan A / Plan B table and the difference line; structuredContent is { a, b, diff }. Read-only; validation errors name Plan A or Plan B.',
      inputSchema: compareRunwayPlansSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ a, b }) => {
      // A what-if never saves, and like runway_simulator's save=false it never takes a number from the sample
      // that was not given: while the workspace is still the sample, the plans start from a blank runway plan.
      // The view still receives the saved workspace (the sample on a first run); nothing is written.
      const { saved, draft } = await whatIfBase();
      try {
        const report = runwayCompareReport(draft, a, b, { month: currentMonth(), asOf: isoDate() });
        return payload('runway', saved, report.lines.join('\n'), { a: report.a, b: report.b, diff: report.diff });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return fail(message, { error: message });
      }
    },
  );
}
