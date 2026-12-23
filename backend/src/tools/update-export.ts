/**
 * export_investor_update: this month's investor update as a file — one self-contained HTML file (inline CSS, no
 * scripts, no external requests, print-friendly) or a Markdown file. Read-only: it writes nothing to the workspace.
 * The file is built by `exportInvestorUpdate` in `@founderkit/core`, the same function the investor update view's
 * "Download investor update (HTML)" and "(Markdown)" buttons run, and from the same `buildInvestorUpdate` as
 * `investor_update`, so the numbers and words match what the update view shows.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { DATE_MAX, DATE_MIN, dayNumber, describeInvestorUpdateExport, exportInvestorUpdate, plausibleDate } from '@founderkit/core';
import { currentMonth, isoDate } from '../store';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { modelInput } from './schemas';

/** A calendar month, YYYY-MM, from 1970-01 to 2100-12 (a typo'd year would draft an update for the wrong century). */
const monthArg = z
  .string()
  .max(7)
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM')
  .refine((v) => Number(v.slice(0, 4)) >= 1970 && Number(v.slice(0, 4)) <= 2100, 'Use a month from 1970-01 to 2100-12');

export function registerUpdateExportTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'export_investor_update',
    {
      title: 'Export the investor update (HTML or Markdown)',
      description:
        "Export the founder's monthly investor update as a file: one self-contained HTML file (inline CSS, no scripts, no external requests; open it in any browser or print it to PDF) or a Markdown file. It holds the company name, the month, the key numbers with the change since the last update recorded as sent, what became of last update's goals and asks, the highlights, lowlights, goals for next month and asks (the saved draft, in the founder's words), who signs it, and a footer with the date. Built from the same `buildInvestorUpdate` as investor_update and the update view, so every number matches what the draft shows. Returns the file as an attached resource (text/html or text/markdown) and opens the investor update view, whose \"Download investor update (HTML)\" and \"Download investor update (Markdown)\" buttons save the same files. Changes nothing. Use it when the founder wants the update as a file to send, print, paste into an email or keep with their notes.",
      inputSchema: modelInput({
        format: z
          .enum(['html', 'markdown'])
          .optional()
          .describe('html (default): one self-contained, print-friendly HTML file. markdown: a plain Markdown file.'),
        month: monthArg.optional().describe('The month the update is for, YYYY-MM. Default: the month of `asOf` (the current month when `asOf` is omitted).'),
        asOf: z
          .string()
          .max(10)
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
          .refine((v) => dayNumber(v) !== null, 'Not a calendar date')
          .refine((v) => plausibleDate(v), `Use a date from ${DATE_MIN} to ${DATE_MAX} (check the year)`)
          .optional()
          .describe('The date the update is dated (the footer date and "today" for the comparison), YYYY-MM-DD. Default today.'),
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ format, month, asOf }) => {
      const ws = await store.load();
      const day = asOf ?? isoDate();
      let e: ReturnType<typeof exportInvestorUpdate>;
      try {
        e = exportInvestorUpdate(ws, { format, asOf: day, month: month ?? (asOf ? day.slice(0, 7) : currentMonth()) });
      } catch (err) {
        return fail(`The investor update could not be exported: ${err instanceof Error ? err.message : String(err)}`);
      }
      const sample = ws.isSample
        ? "This is the bundled sample company, not the founder's numbers: enter your numbers first to export the real update.\n\n"
        : '';
      const how =
        e.format === 'html'
          ? 'open it in any browser, or print it to PDF'
          : 'open it in any Markdown editor or paste it into an email or document';
      const note = `${sample}${describeInvestorUpdateExport(e)}\n\nThe update is attached as ${e.fileName}: ${how}. The founder can also save it with "Download investor update (HTML)" or "Download investor update (Markdown)" in the investor update view.`;
      const result = payload('update', ws, note, {
        updateExport: {
          fileName: e.fileName,
          format: e.format,
          asOf: e.asOf,
          month: e.month,
          period: e.period,
          bytes: e.bytes,
          previousPeriod: e.previousPeriod,
          counts: e.counts,
        },
      }) as { content: unknown[] };
      result.content.push({ type: 'resource', resource: { uri: `file:///${e.fileName}`, mimeType: e.mimeType, text: e.content } });
      return result as ReturnType<typeof payload>;
    },
  );
}
