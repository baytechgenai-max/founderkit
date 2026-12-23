/**
 * export_ocf: the cap table as an Open Cap Table Format (OCF 1.2.1) package, the standard way to carry a cap table
 * to Carta, Pulley, a law firm's system or any OCF reader. Read-only: it writes nothing to the workspace. The
 * package is built by `exportOcf` in `@founderkit/core`, the same function the view's "Download OCF package"
 * button runs in the browser.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { bytesToBase64, describeOcfExport, exportOcf, exportOcfZip } from '@founderkit/core';
import { isoDate } from '../store';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { modelInput } from './schemas';

export function registerOcfTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, ui } = deps;

  registerAppTool(
    server,
    'export_ocf',
    {
      title: 'Export the cap table as OCF',
      description:
        "Export the founder's cap table as an Open Cap Table Format (OCF 1.2.1) package, the open standard Carta, Pulley and law firms' cap table systems import: shareholders and their stock classes (preferred with liquidation preference, participation cap and seniority), the option pool and option grants (each grant whole at its strike; a vesting grant dated its grant date with a monthly `vestings` schedule; exercised shares as an exercise of the grant into common stock), SAFEs and convertible notes with their terms. Returns the .ocf.zip as an attached file (format files: each JSON file instead), lists what OCF cannot hold (pro rata rights, a note's maturity date, uncapped participation, the modelled rounds) and every required field FounderKit does not record and how it was filled (the company's formation date and country unless given; who holds each option when only the total is recorded). Changes nothing. Opens the cap table view, whose \"Download OCF package\" button saves the same package. Use it when the founder moves to another cap table tool, sends the cap table to a lawyer or investor, or asks for a backup in a standard format.",
      inputSchema: modelInput({
        formationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).max(10).optional().describe("The company's formation (incorporation) date, YYYY-MM-DD. OCF requires it; without it the as-of date is written and the notes say so."),
        country: z.string().regex(/^[A-Za-z]{2}$/).max(2).optional().describe('Country the company was formed in, ISO 3166-1 alpha-2 (US, GB, DE...). OCF requires it; without it US is written and the notes say so.'),
        subdivision: z.string().regex(/^[A-Za-z0-9]{1,3}$/).max(3).optional().describe('State or province of formation, ISO 3166-2 code without the country (DE for Delaware).'),
        asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).max(10).optional().describe('The date the package describes, YYYY-MM-DD. Default today.'),
        format: z.enum(['zip', 'files']).optional().describe('zip (default): one .ocf.zip file. files: each JSON file of the package (manifest first).'),
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ formationDate, country, subdivision, asOf, format }) => {
      const ws = await store.load();
      const e = exportOcf(ws, { formationDate, country, subdivision, asOf: asOf ?? isoDate() });
      const sample = ws.isSample ? 'This is the bundled sample company, not the founder\'s numbers: enter the cap table first to export it.\n\n' : '';
      const how = format === 'files' ? `The ${e.files.length} files of the package are attached (manifest first); save them in one folder.` : `The package is attached as ${e.fileName}.`;
      const note = `${sample}${describeOcfExport(e)}\n\n${how} The founder can also save it with "Download OCF package" in the cap table view.`;
      const result = payload('captable', ws, note, {
        ocfExport: { fileName: e.fileName, asOf: e.asOf, version: e.version, counts: e.counts, notCarried: e.notCarried, assumed: e.assumed },
      }) as { content: unknown[] };
      if (format === 'files') {
        for (const f of e.files) result.content.push({ type: 'resource', resource: { uri: `file:///${f.name}`, mimeType: 'application/json', text: f.text } });
      } else {
        result.content.push({ type: 'resource', resource: { uri: `file:///${e.fileName}`, mimeType: 'application/zip', blob: bytesToBase64(exportOcfZip(e)) } });
      }
      return result as ReturnType<typeof payload>;
    },
  );
}
