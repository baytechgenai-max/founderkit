/**
 * export_cap_table_csv and import_cap_table_csv: the cap table's shareholders and option grants as a CSV that
 * reads back into the same holders and option grants (round 30). The reading and writing are in
 * `@founderkit/core` (`exportCapTableCsv`, `parseCapTableCsv`), the same functions the view's "Download cap table
 * CSV" and its CSV import use. Export is read-only. Import checks everything first: on any error nothing is
 * written; without `save: true` it only shows what would change.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  CAPTABLE_CSV_COLUMNS,
  MAX_CAPTABLE_CSV_CHARS,
  exportCapTableCsv,
  parseCapTableCsv,
  type Holder,
  type OptionGrant,
} from '@founderkit/core';
import { isoDate } from '../store';
import { READ_ONLY, OVERWRITE } from './annotations';
import type { ToolDeps } from './deps';
import { modelInput } from './schemas';

const fmt = (n: number): string => n.toLocaleString('en-US');

interface CsvCounts {
  holders: number;
  optionGrants: number;
  shares: number;
  options: number;
}

const countsOf = (holders: readonly Holder[], grants: readonly OptionGrant[]): CsvCounts => ({
  holders: holders.length,
  optionGrants: grants.length,
  shares: holders.reduce((n, h) => n + (Number(h.shares) || 0), 0),
  options: grants.reduce((n, g) => n + (Number(g.shares) || 0), 0),
});

const describeCounts = (c: CsvCounts): string =>
  `${c.holders} shareholder${c.holders === 1 ? '' : 's'} (${fmt(c.shares)} share${c.shares === 1 ? '' : 's'}) and ${c.optionGrants} option grant${c.optionGrants === 1 ? '' : 's'} (${fmt(c.options)} option${c.options === 1 ? '' : 's'})`;

/** Preferred terms and pro rata rights on the holders an import replaces: the CSV does not carry them. */
function clearedByReplace(holders: readonly Holder[]): string[] {
  const out: string[] = [];
  for (const h of holders) {
    const what: string[] = [];
    if (h.preferred) what.push('preferred terms');
    if (typeof h.proRataPct === 'number' && h.proRataPct > 0) what.push(`pro rata ${h.proRataPct}%`);
    if (what.length > 0) out.push(`${h.name} (${what.join(', ')})`);
  }
  return out;
}

const clearedNote = (cleared: string[]): string =>
  cleared.length === 0
    ? ''
    : `Preferred terms and pro rata rights are not in this CSV, so they were cleared from: ${cleared.join('; ')}. Use OCF (export_ocf / fk_import_holders) to carry them.`;

/** Whether the saved lists and the parsed CSV hold the same holders and option grants. */
function sameLists(holders: readonly Holder[], grants: readonly OptionGrant[], parsed: { holders: Holder[]; optionGrants: OptionGrant[] }): boolean {
  return JSON.stringify(holders) === JSON.stringify(parsed.holders) && JSON.stringify(grants) === JSON.stringify(parsed.optionGrants);
}

export function registerCapTableCsvTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, ui } = deps;

  registerAppTool(
    server,
    'export_cap_table_csv',
    {
      title: 'Export the cap table as CSV',
      description:
        'Export the founder\'s cap table as CSV: one header row in a fixed column order (type, id, name, kind, shares, holder, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound), then a holder row per shareholder (id, name, kind, shares) and an optionGrant row per option grant (id, holder, kind, shares, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound). Names with commas or quotes are quoted the standard CSV way, so the same CSV imports back through import_cap_table_csv (or the cap table view\'s CSV box) to the same shareholders and option grants. Returns a short summary and attaches the CSV as FILE; changes nothing. The CSV does not carry preferred terms, pro rata rights, SAFEs, notes, the option pool, the priced round, later rounds or offers: use export_ocf for the whole cap table. The cap table view\'s "Download cap table CSV" saves the same file.',
      inputSchema: modelInput({}),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async () => {
      const ws = await store.load();
      const e = exportCapTableCsv(ws, { asOf: isoDate() });
      const sample = ws.isSample ? "This is the bundled sample company, not the founder's numbers: enter the cap table first to export it.\n\n" : '';
      const note = `${sample}Exported ${describeCounts(e.counts)} as ${e.fileName}. The CSV is attached; the founder can also save it with "Download cap table CSV" in the cap table view. It does not carry preferred terms, pro rata rights, SAFEs, notes, the option pool, the round or later rounds (export_ocf carries those).`;
      const result = payload('captable', ws, note, {
        csvExport: { fileName: e.fileName, counts: e.counts, columns: [...CAPTABLE_CSV_COLUMNS] },
      }) as { content: unknown[] };
      result.content.push({ type: 'resource', resource: { uri: `file:///${e.fileName}`, mimeType: 'text/csv', text: e.text } });
      return result as ReturnType<typeof payload>;
    },
  );

  registerAppTool(
    server,
    'import_cap_table_csv',
    {
      title: 'Import shareholders and options from CSV',
      description:
        'Import shareholders and option grants from the cap table CSV that export_cap_table_csv (or the view\'s "Download cap table CSV") wrote, or a CSV with the same columns. Header: type, id, name, kind, shares, holder, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound. A holder row has type "holder" (name, kind, shares); an optionGrant row has type "optionGrant" (holder, shares, strikePrice, exercised, kind, grantDate, totalMonths, cliffMonths, afterRound). Strict: an unknown column, a bad number, date, kind or type, an exercised above shares, a cliff above totalMonths, a duplicate id or too many rows is refused with its line number, and then nothing is saved or changed. Accepts CRLF, a UTF-8 BOM and blank lines, and the known columns in another order. Without save it only shows what would change; call again with the same csv and save=true to replace the saved shareholders and option grants. SAFEs, notes, the option pool, the round, later rounds, secondaries and offers are kept; preferred terms and pro rata rights are not in this CSV and are cleared from replaced holders (use OCF for the whole cap table with those terms).',
      inputSchema: modelInput({
        csv: z.string().min(1).max(MAX_CAPTABLE_CSV_CHARS).describe("The CSV text exactly as exported or written."),
        save: z.boolean().optional().describe('Default false: show what would change, save nothing. true: replace the saved shareholders and option grants with this CSV.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ csv, save }) => {
      const parsed = parseCapTableCsv(csv);
      if (!parsed.ok) {
        return fail(['Nothing was imported or changed.', ...parsed.errors].join('\n'), { capTableCsv: { ok: false, errors: parsed.errors } });
      }
      const saved = await store.load();
      const incoming = countsOf(parsed.holders, parsed.optionGrants);
      const current = countsOf(saved.capTable.holders ?? [], saved.capTable.optionGrants ?? []);
      const changed = !sameLists(saved.capTable.holders ?? [], saved.capTable.optionGrants ?? [], parsed);
      const cleared = clearedByReplace(saved.capTable.holders ?? []);
      const data = { ...incoming, changed, cleared };

      if (save !== true) {
        const lines = [
          'Preview, nothing saved yet.',
          `This CSV has ${describeCounts(incoming)}.`,
          changed
            ? `Saving replaces the saved ${describeCounts(current)} with these.`
            : 'The saved shareholders and option grants are already the same: saving changes nothing.',
          clearedNote(cleared),
          changed ? 'Show the founder this; call import_cap_table_csv again with the same csv and save=true to save it.' : '',
        ].filter(Boolean);
        return payload('captable', saved, lines.join('\n'), { capTableCsv: { preview: true, ...data } });
      }

      const { ws, note } = await fromModel((w) => {
        w.capTable = { ...w.capTable, holders: parsed.holders };
        if (parsed.optionGrants.length > 0) w.capTable.optionGrants = parsed.optionGrants;
        else delete w.capTable.optionGrants;
      });
      const removedGrants = current.optionGrants > 0 && incoming.optionGrants === 0;
      const lines = [
        `${note} Imported ${describeCounts(incoming)} from CSV.`,
        removedGrants ? 'The saved option grants were removed: the CSV has none.' : '',
        clearedNote(cleared),
      ].filter(Boolean);
      return payload('captable', ws, lines.join('\n'), { capTableCsv: { preview: false, ...data } });
    },
  );
}
