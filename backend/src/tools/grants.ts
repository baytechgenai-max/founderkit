/**
 * equity_grant_planner: plan option grants for planned hires (or a grant plan) against the saved cap table: each
 * grant's shares (given, or a percent of fully diluted shares converted to whole shares), the cost to the
 * unissued option pool and the effect on the saved cap table. The math is `planOptionGrants` in `@founderkit/core`
 * (the same cap table model as cap_table_modeler and the same vesting as vesting_schedule; no separate math); the
 * report text is `equityGrantPlanReport` in summaries.ts. Read-only: reads the saved cap table and changes nothing
 * (no save field).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { isoDate } from '../store';
import { equityGrantPlanReport } from '../summaries';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { equityGrantPlanSchema } from './schemas';

export function registerGrantTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'equity_grant_planner',
    {
      title: 'Equity grant planner for planned hires',
      description:
        'Plan option grants for planned hires (or a grant plan) against the saved cap table: what each grant is worth in shares and as a percent of fully diluted, what the plan costs the unissued option pool, and what it does to the saved cap table (read-only; no save field). Pass grants (1 to 50, each { name, shares? | pct?, strikePrice?, grantDate?, totalMonths?, cliffMonths?, kind?, afterRound? }): name is the planned hire or holder label; give shares (whole shares above 0) or pct (a percent of the saved cap table\'s fully diluted shares before the plan, more than 0 to 100, e.g. 0.25 for 0.25%; converted to whole shares by rounding), not both. Optional vesting { grantDate, totalMonths, cliffMonths } sets the defaults for all grants (a grant can override each): grantDate defaults to asOf, totalMonths to 48 (0 to 600; 0 = no vesting, all shares vested) and cliffMonths to 12 (0 when totalMonths is 0; not more than totalMonths). Optional strikePrice for the whole plan; a grant\'s strikePrice is used first, then the plan\'s, then the saved priced round\'s price per share, then 0 (strike never changes share counts or ownership). Optional asOf (YYYY-MM-DD, default today) is the date vesting is measured at. The grants are added to the saved option grants and priced with the same cap table model as cap_table_modeler (no separate math: every new grant counts as fully diluted from the start; shares granted before the saved priced round come out of the unissued option pool, optionPoolAvailable falls by them; an afterRound grant comes out of the post-round pool; a plan larger than the pool floors the pool at 0 and the shortfall adds shares, diluting existing holders; a saved plain optionsGranted total with no individual grants is kept beside the plan). Vesting is the same monthly vesting as vesting_schedule (1/totalMonths vests each month from grantDate, nothing before the cliff, the first cliffMonths vest on the cliff date, vested shares rounded down to whole shares), measured at asOf. Returns: grants [{ id, holder, kind, shares, requestedPct (null when shares was given), pctOfFullyDiluted (% of fully diluted before the plan, 4 decimals), pctAfter (% after, 4 decimals), strikePrice, afterRound, grantDate, totalMonths, cliffMonths, cliffDate, vestedAtAsOf, unvestedAtAsOf, schedule: [{ date, vested }] }], totalShares, pctOfFullyDiluted, pctAfter, pool { before, used, after, shortfall, sufficient, pctUsed (of the pool, null when the pool is 0), pctBefore, pctAfter (of fully diluted) }, before / after (fully diluted shares, round name, holder rows), holders [{ holder, beforeShares, afterShares, deltaShares, beforePct, afterPct, deltaPct }], added, removed, totals { fullyDilutedBefore, fullyDilutedAfter, newSharesIssued }, warnings. Text: a grants table (holder, shares, % of fully diluted before and after, strike, vesting with the cliff date, vested and unvested at asOf; a total row), the option pool lines, the cap table effect table (changed rows, added rows, fully diluted totals) and the warnings. Reads the saved cap table and changes nothing; a planning model, not legal or tax advice.',
      inputSchema: equityGrantPlanSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ grants, vesting, strikePrice, asOf }) => {
      const ws = await store.load();
      try {
        const report = equityGrantPlanReport(
          ws,
          {
            grants: grants.map((g) => ({
              name: g.name,
              ...(g.shares !== undefined ? { shares: g.shares } : {}),
              ...(g.pct !== undefined ? { pct: g.pct } : {}),
              ...(g.strikePrice !== undefined ? { strikePrice: g.strikePrice } : {}),
              ...(g.grantDate !== undefined ? { grantDate: g.grantDate } : {}),
              ...(g.totalMonths !== undefined ? { totalMonths: g.totalMonths } : {}),
              ...(g.cliffMonths !== undefined ? { cliffMonths: g.cliffMonths } : {}),
              ...(g.kind !== undefined ? { kind: g.kind } : {}),
              ...(g.afterRound !== undefined ? { afterRound: g.afterRound } : {}),
            })),
            ...(vesting !== undefined ? { vesting } : {}),
            ...(strikePrice !== undefined ? { strikePrice } : {}),
            ...(asOf !== undefined ? { asOf } : {}),
          },
          { today: isoDate() },
        );
        const { lines, ...rest } = report;
        return payload('captable', ws, lines.join('\n'), { rawText: true, ...rest });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return fail(message, { error: message });
      }
    },
  );
}
