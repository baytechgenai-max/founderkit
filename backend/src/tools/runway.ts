/** runway_simulator: interactive runway and burn simulator. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { currentMonth, isoDate, sectionRevisions } from '../store';
import { hiringPlanReport, runwayCompareReport, runwayTableReport, type RunwayPlanPatch } from '../summaries';
import type { ToolDeps } from './deps';
import { OVERWRITE, READ_ONLY } from './annotations';
import { compareRunwayPlansSchema, defined, hiringPlanSchema, modelInput, runwayShape, runwayTableSchema } from './schemas';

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

  registerAppTool(
    server,
    'runway_table',
    {
      title: 'Month-by-month runway table',
      description:
        'Show a month-by-month runway table from the same simulation as runway_simulator: for each month 1..N its number, label (YYYY-MM), starting cash, revenue, payroll (including hires from their start month), opex, one-offs, raises, net burn and ending cash, plus a totals row over the whole horizon and the month the cash runs out (if any). Takes the same plan fields as runway_simulator (cash, monthlyRevenue, revenueGrowthPct, grossMarginPct, monthlyPayroll, monthlyOpex, opexGrowthPct, hires, raises, oneOffs, horizonMonths); all optional: omitted fields keep the saved values, and hires, raises and oneOffs replace the saved lists. Optional months: how many months to show, default 12, capped at the plan\'s horizonMonths. The cash in the bank includes the cash from option exercises on the cap table, as in runway_simulator. Text: a compact aligned table for the first N months plus the summary lines (runway months and status, cash-out month, insights); structuredContent is { months: [{ month, label, startCash, revenue, costs, netBurn, endCash }], cashOutMonth, runwayMonths }, where costs is payroll plus opex plus one-offs plus cost of revenue (revenue less gross profit). Read-only: nothing is saved and there is no save field.',
      inputSchema: runwayTableSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ months, ...fields }) => {
      // Like compare_runway_plans, a read-only what-if: on the bundled sample, omitted fields start blank.
      const { saved, draft } = await whatIfBase();
      const report = runwayTableReport(draft, defined(fields) as RunwayPlanPatch, { months, month: currentMonth(), asOf: isoDate() });
      return payload('runway', saved, report.lines.join('\n'), {
        months: report.months,
        cashOutMonth: report.cashOutMonth,
        runwayMonths: report.runwayMonths,
      });
    },
  );

  registerAppTool(
    server,
    'hiring_plan',
    {
      title: 'Hiring plan and runway impact',
      description:
        'Plan a list of hires month by month against the saved runway plan and see what they do to runway. Pass hires (0 to 20, each { role, salary, start }): role or title, salary is the fully loaded monthly cost, and start is a whole month 1 to 24 from now (1 = the current month) or a YYYY-MM date 1 to 24 months from now. The hires are added on top of any hires already saved on the runway plan (saved hires stay), and month 1 is the current month. Optional months: how many months to project, 1 to 36, default 18 (overrides the saved horizon). Optional raise: one planned fundraise { amount, month? } (cash in, month defaults to 1), added to the saved raises and included in both the plan and the comparison. Uses the same runway simulator as runway_simulator, with the cash from option exercises on the cap table in cash today. For each month it reports headcount (these hires on payroll), added monthly payroll, total monthly costs (payroll, opex, one-offs and cost of revenue), net burn and ending cash; plus a summary: the month cash hits zero and runway months with the hires, the same without the hires (same plan minus the new hires; the raise still applies to both), and the runway difference in months, and totals: total payroll added over the horizon. Text: an aligned month-by-month table plus the summary lines; structuredContent is { months: [{ month, label, headcount, addedPayroll, costs, netBurn, endCash }], summary: { cashOutMonth, cashOutLabel, runwayMonths, baselineCashOutMonth, baselineCashOutLabel, baselineRunwayMonths, runwayDifferenceMonths }, totals: { addedPayroll, monthlyAddedPayroll, hires } }. Read-only: nothing is saved and there is no save field.',
      inputSchema: hiringPlanSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ hires, months, raise }) => {
      const ws = await store.load();
      try {
        const report = hiringPlanReport(ws, { hires, months, raise }, { month: currentMonth(), asOf: isoDate() });
        return payload('runway', ws, report.lines.join('\n'), {
          months: report.months,
          summary: report.summary,
          totals: report.totals,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return fail(message, { error: message });
      }
    },
  );
}
