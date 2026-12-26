/**
 * cofounder_split: split founder equity among cofounders from weighted factor scores (role, commitment, idea,
 * capital), with shared vesting terms (cliff months, total months), the cliff date and a monthly vesting
 * schedule. Read-only: it reads nothing from the saved workspace and changes nothing (no save field). The math
 * is `cofounderSplit` in `@founderkit/core`; the report text is `cofounderSplitReport` in summaries.ts.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { isoDate } from '../store';
import { cofounderSplitReport } from '../summaries';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { cofounderSplitSchema } from './schemas';

export function registerCofounderTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'cofounder_split',
    {
      title: 'Cofounder equity split and vesting',
      description:
        'Split founder equity among 2 to 12 cofounders from weighted factor scores, with a vesting schedule. Each cofounder (name, optional title, scores) is scored 0 to 10 on role, commitment, idea and capital (a factor left out counts as 0). factorWeights gives how much each factor counts as relative weights (e.g. { role: 40, commitment: 35, idea: 25 }; they need not add to 100); omit it for equal weight across the factors someone scored above 0, and a factor left out of factorWeights has weight 0. Each cofounder\'s points = sum of (factor weight x score); their share is points / total points as a percent, rounded to 0.01% by largest remainder in cofounder order, so the percentages add up to exactly 100 (basisPoints are integers summing to 10000; a tie goes to the earlier cofounder). Vesting is shared by every cofounder: optional vesting { startDate (YYYY-MM-DD, default today), cliffMonths (whole 0 to 120, default 12; 0 = no cliff), totalMonths (whole 1 to 120, default 48) }; nothing vests before the cliff, at the cliff cliffMonths/totalMonths of each grant vests, then 1/totalMonths each month through totalMonths. Returns: cofounders [{ name, title, scores, points, percentage, basisPoints }], totalPoints, factorWeights [{ factor, weight, weightPct }], vesting { startDate, cliffMonths, totalMonths, cliffDate (null when cliffMonths is 0), firstVestDate, fullyVestedDate }, schedule [{ month, date, vestedMonths, vestedFraction, cofounders: [{ name, vestedPct }], totalVestedPct }] for months 1 to totalMonths (vestedPct is each cofounder\'s cumulative vested percent of the company on that date, 4 decimals), and warnings (a cofounder at 0%; a 50/50 split or an exact 50% stake; a stake of 85% or more; a stake under 5%; a weighted factor no cofounder scored; scored factors left out of factorWeights; a cofounder missing a weighted factor\'s score; no cliff; cliff equal to the period; a period under 12 months). Text: a split table with the factor scores, weighted points and share (total 100.00%), the factor weights, the vesting terms and cliff date, the monthly vesting table and the warnings. structuredContent is { cofounders, totalPoints, factorWeights, vesting, schedule, warnings, markdown } (markdown is the same split as a Markdown document; the cap table view shows the result as a Founder split panel with Copy Markdown and Download .md). Reads nothing from the saved workspace and changes nothing (read-only; no save field); a planning model, not legal or tax advice.',
      inputSchema: cofounderSplitSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ cofounders, factorWeights, vesting }) => {
      const ws = await store.load();
      try {
        const report = cofounderSplitReport(
          {
            cofounders: cofounders.map((c) => ({
              name: c.name,
              ...(c.title !== undefined ? { title: c.title } : {}),
              scores: c.scores,
            })),
            ...(factorWeights !== undefined ? { factorWeights } : {}),
            ...(vesting !== undefined ? { vesting } : {}),
          },
          { today: isoDate() },
        );
        return payload('captable', ws, report.lines.join('\n'), {
          rawText: true,
          cofounders: report.cofounders,
          totalPoints: report.totalPoints,
          factorWeights: report.factorWeights,
          vesting: report.vesting,
          schedule: report.schedule,
          warnings: report.warnings,
          markdown: report.markdown,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return fail(message, { error: message });
      }
    },
  );
}
