/**
 * export_summary: a printable one-page company summary as one self-contained HTML file (inline CSS, no scripts,
 * no external requests). Read-only: it writes nothing to the workspace. The file is built by `exportSummaryHtml`
 * in `@founderkit/core`, the same function the overview view's "Download company summary (HTML)" button runs.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { DATE_MAX, DATE_MIN, dayNumber, describeSummaryExport, exportSummaryHtml, plausibleDate } from '@founderkit/core';
import { currentMonth, isoDate } from '../store';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { modelInput } from './schemas';

export function registerSummaryTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'export_summary',
    {
      title: 'Export a one-page company summary (HTML)',
      description:
        'Export a printable one-page company summary as one self-contained HTML file (inline CSS, no scripts, no external requests; open it in any browser or print it to PDF): the company name; the cap table ownership table (holder, shares, % fully diluted); the option pool (granted, unissued, total); the latest round (amount, pre-money, post-money, price per share); runway (months, cash-out date, default alive or dead) when runway numbers are entered; and the key metrics that are filled in (MRR, growth, customers, burn multiple, round committed and the graded SaaS metrics). Uses the same computed values as the views and text summaries, so the numbers match. Returns the HTML as an attached file and opens the overview view, whose "Download company summary (HTML)" button saves the same file. Changes nothing. Use it when the founder wants a one-page snapshot to print, send or bring to an investor meeting.',
      inputSchema: modelInput({
        asOf: z
          .string()
          .max(10)
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
          .refine((v) => dayNumber(v) !== null, 'Not a calendar date')
          .refine((v) => plausibleDate(v), `Use a date from ${DATE_MIN} to ${DATE_MAX} (check the year)`)
          .optional()
          .describe('The date the summary is as of, YYYY-MM-DD (the footer date and month 1 of the runway projection). Default today.'),
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ asOf }) => {
      const ws = await store.load();
      const day = asOf ?? isoDate();
      let e: ReturnType<typeof exportSummaryHtml>;
      try {
        e = exportSummaryHtml(ws, { asOf: day, startMonth: asOf ? day.slice(0, 7) : currentMonth() });
      } catch (err) {
        return fail(`The company summary could not be built: ${err instanceof Error ? err.message : String(err)}`);
      }
      const sample = ws.isSample ? "This is the bundled sample company, not the founder's numbers: enter your numbers first to summarize the real company.\n\n" : '';
      const note = `${sample}${describeSummaryExport(e)}\n\nThe summary is attached as ${e.fileName}: open it in any browser, or print it to PDF. The founder can also save it with "Download company summary (HTML)" in the overview view.`;
      const result = payload('overview', ws, note, {
        summaryExport: { fileName: e.fileName, asOf: e.asOf, bytes: e.bytes, roundName: e.roundName, counts: e.counts },
      }) as { content: unknown[] };
      result.content.push({ type: 'resource', resource: { uri: `file:///${e.fileName}`, mimeType: 'text/html', text: e.html } });
      return result as ReturnType<typeof payload>;
    },
  );
}
