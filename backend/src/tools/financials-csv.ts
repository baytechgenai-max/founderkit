/**
 * export_financials_csv: one read-only CSV download for the founder's numbers (round 38): the runway table, the
 * cap table and option vesting, each on its own or as one CSV with a `# runway`, `# cap_table` and `# vesting`
 * section. The CSV is built by `exportFinancialsCsv` in `@founderkit/core`, which reuses `runwayTable` (the
 * runway_table rows), `exportCapTableCsv` (the export_cap_table_csv rows) and `vestingSchedule` — no separate
 * math. Read-only: it writes nothing to the workspace.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import {
  describeFinancialsCsv,
  exportFinancialsCsv,
  type FinancialsCsvExport,
  type FinancialsCsvKind,
} from '@founderkit/core';
import { currentMonth, isoDate } from '../store';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { financialsCsvSchema } from './schemas';

/** The message when the requested kind has nothing to export (an empty workspace, or no numbers of that kind). */
export function financialsCsvEmptyMessage(kind: FinancialsCsvKind): string {
  if (kind === 'runway') {
    return 'Nothing to export yet: no runway numbers are saved. Add cash, revenue or costs on the Runway tab first, then ask to export again.';
  }
  if (kind === 'cap_table') {
    return 'Nothing to export yet: the saved cap table has no shareholders or option grants. Add them on the Cap table tab first, then ask to export again.';
  }
  if (kind === 'vesting') {
    return 'Nothing to export yet: the saved cap table has no option grants, so there is no vesting schedule to export. Add option grants on the Cap table tab first, then ask to export again.';
  }
  return 'Nothing to export yet: the workspace has no runway numbers, shareholders or option grants. Enter numbers on the Runway or Cap table tab first, then ask to export again.';
}

const viewFor = (kind: FinancialsCsvKind): 'runway' | 'captable' | 'overview' =>
  kind === 'runway' ? 'runway' : kind === 'all' ? 'overview' : 'captable';

export function registerFinancialsCsvTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'export_financials_csv',
    {
      title: 'Export runway, cap table and vesting as CSV',
      description:
        'Export the founder\'s numbers as CSV in one read-only download. Required kind: "runway" — the runway_table rows for the saved plan (month, cash = the month\'s starting cash, revenue, costs, netBurn, endCash; default 12 months, month 1 = the current month; same numbers as runway_table with the option exercise cash from the cap table in cash today); "cap_table" — exactly the rows export_cap_table_csv exports (header: type, id, name, kind, shares, holder, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound; holder rows then optionGrant rows); "vesting" — every option grant of vesting_schedule month by month (grantId, holder, month, date, shares, vested, unvested; the cliff month then each vesting month; a grant with no vesting period has one row with month and date blank and all its shares vested); or "all" — one CSV with three sections in that order, each under a "# runway", "# cap_table" or "# vesting" line, the sections separated by a blank line. Cells with commas, quotes or newlines are quoted RFC 4180 style, line endings are LF with a final newline, numbers are plain (no currency symbols or thousands separators) and dates are ISO (YYYY-MM-DD). Optional asOf (YYYY-MM-DD, default today: file name and vesting date) and months (1 to 120, runway rows shown, default 12, capped at the plan\'s horizonMonths). Text: a short note and the CSV text; the CSV is also attached as a text/csv file; structuredContent is { kind, rows, columns, csv }, where rows is the number of data rows (not counting headers or "# kind" lines; for "all" the three sections added up), columns the column names in order (for "all", the three sections\' columns without repeats) and csv the CSV text. An empty workspace (nothing saved for the requested kind) returns a short message instead of a CSV. Changes nothing; no save field.',
      inputSchema: financialsCsvSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ kind, asOf, months }) => {
      const ws = await store.load();
      const day = asOf ?? isoDate();
      let e: FinancialsCsvExport;
      try {
        e = exportFinancialsCsv(ws, { kind, asOf: day, month: currentMonth(), ...(months !== undefined ? { months } : {}) });
      } catch (err) {
        return fail(`The CSV could not be exported: ${err instanceof Error ? err.message : String(err)}`);
      }
      const view = viewFor(kind);
      if (e.empty) {
        return payload(view, ws, financialsCsvEmptyMessage(kind), { rawText: true, kind, rows: 0, columns: [], csv: '', empty: true });
      }
      const sample = ws.isSample
        ? "This is the bundled sample company, not the founder's numbers: enter your numbers first to export the real company.\n\n"
        : '';
      const note = `${sample}${describeFinancialsCsv(e)}\n\nNumbers are plain (no currency symbols) and dates are ISO (YYYY-MM-DD). The CSV is attached as ${e.fileName} and printed below. Read-only: nothing was changed.`;
      const result = payload(view, ws, `${note}\n\n${e.csv}`, {
        rawText: true,
        kind: e.kind,
        rows: e.rows,
        columns: e.columns,
        csv: e.csv,
      }) as { content: unknown[] };
      result.content.push({ type: 'resource', resource: { uri: `file:///${e.fileName}`, mimeType: 'text/csv', text: e.csv } });
      return result as ReturnType<typeof payload>;
    },
  );
}
