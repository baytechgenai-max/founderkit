/**
 * export_workspace and import_workspace: the whole workspace as one portable JSON file — the file an install keeps
 * at `~/.founderkit/workspace.json` and the one the web demo's Export downloads (round 48). Everything the other
 * exports leave out travels with it: the company profile, the runway plan (hires, raises, one-offs), the cap table
 * with preferred terms, pro rata, option grants, pool, SAFEs, notes, rounds, later rounds and term-sheet offers,
 * the metrics, the pipeline and the investor updates (draft and sent).
 *
 * Export is read-only. Import checks the file first (nothing is saved on an error), makes it whole with the store's
 * own `repairWorkspace` (the repair an install runs when it loads a hand-edited or older file) and lists the rows
 * that could not be read; without `save: true` it only previews what would replace the saved workspace.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  MAX_WORKSPACE_CHARS,
  describeWorkspaceFileCounts,
  exportWorkspaceFile,
  parseWorkspaceFile,
  workspaceFileCounts,
} from '@founderkit/core';
import { isoDate, repairWorkspace, type Workspace } from '../store';
import { OVERWRITE, READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { modelInput } from './schemas';

export const workspaceExportSchema = modelInput({});

export const workspaceImportSchema = modelInput({
  json: z
    .string()
    .min(1)
    .max(MAX_WORKSPACE_CHARS)
    .describe(
      "The text of a FounderKit workspace file, exactly as it is: what export_workspace attaches, what the web demo's Export downloads (founderkit-<company>-<date>.json) or what an install keeps in ~/.founderkit/workspace.json.",
    ),
  save: z.boolean().optional().describe('Default false: show what would replace the saved workspace, save nothing. true: replace the whole saved workspace with this file.'),
});

/** A list of rows in a file that the store's repair could not read and left out. */
export interface DroppedRows {
  label: string;
  total: number;
  dropped: number;
}

function listOf(section: unknown, key: string): unknown[] | null {
  if (!section || typeof section !== 'object' || Array.isArray(section)) return null;
  const v = (section as Record<string, unknown>)[key];
  return Array.isArray(v) ? v : null;
}

/**
 * Rows in the file that `repairWorkspace` left out because they are not valid rows (a shareholder needs a name, a
 * SAFE an investor, a sent update its figures and date...), per list. Nothing is dropped quietly.
 */
export function droppedRows(file: unknown, repaired: Workspace): DroppedRows[] {
  const raw = (file && typeof file === 'object' && !Array.isArray(file) ? file : {}) as { capTable?: unknown; runway?: unknown; pipeline?: unknown; updates?: unknown };
  const checks: Array<[string, unknown[] | null, number]> = [
    ['shareholder', listOf(raw.capTable, 'holders'), repaired.capTable.holders?.length ?? 0],
    ['option grant', listOf(raw.capTable, 'optionGrants'), repaired.capTable.optionGrants?.length ?? 0],
    ['SAFE', listOf(raw.capTable, 'safes'), repaired.capTable.safes?.length ?? 0],
    ['convertible note', listOf(raw.capTable, 'notes'), repaired.capTable.notes?.length ?? 0],
    ['hire', listOf(raw.runway, 'hires'), repaired.runway.hires?.length ?? 0],
    ['raise', listOf(raw.runway, 'raises'), repaired.runway.raises?.length ?? 0],
    ['one-off cost', listOf(raw.runway, 'oneOffs'), repaired.runway.oneOffs?.length ?? 0],
    ['investor', listOf(raw.pipeline, 'investors'), repaired.pipeline.investors.length],
    ['sent update', listOf(raw.updates, 'sent'), repaired.updates?.sent.length ?? 0],
  ];
  const out: DroppedRows[] = [];
  for (const [label, list, kept] of checks) {
    if (!list || list.length <= kept) continue;
    out.push({ label, total: list.length, dropped: list.length - kept });
  }
  return out;
}

const droppedLines = (dropped: readonly DroppedRows[]): string[] =>
  dropped.map(
    (d) =>
      `Left out: ${d.dropped} of ${d.total} ${d.label} ${d.total === 1 ? 'row in the file could not be read (or is beyond the limit saved in one file) and was' : 'rows in the file could not be read (or are beyond the limit saved in one file) and were'} left out.`,
  );

/** "Acme Robotics (USD, seed)": the company as the preview and the import note name it. */
function companyLabel(ws: Pick<Workspace, 'company'>): string {
  return `${ws.company.name} (${ws.company.currency}${ws.company.stage ? `, ${ws.company.stage}` : ''})`;
}

/** The workspace's content sections, without the timestamp of the last save (a save just set it). */
const CONTENT_KEYS = ['isSample', 'company', 'runway', 'capTable', 'metrics', 'pipeline', 'updates'] as const;

/** The sections a preview names, in workspace order. */
const SECTION_LABELS: Array<[keyof Workspace, string]> = [
  ['company', 'company profile'],
  ['runway', 'runway'],
  ['capTable', 'cap table'],
  ['metrics', 'SaaS metrics'],
  ['pipeline', 'pipeline'],
  ['updates', 'investor updates'],
];

/** The content sections in which `b` differs from `a` (the saved workspace), named for the preview. */
function changedSections(a: Workspace, b: Workspace): string[] {
  return SECTION_LABELS.filter(([k]) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)).map(([, label]) => label);
}

export function registerWorkspaceTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'export_workspace',
    {
      title: 'Export the workspace file (backup)',
      description:
        "Export the founder's whole workspace as one JSON file — the same file an install keeps at ~/.founderkit/workspace.json and the one the web demo's Export downloads: the company profile (name, currency, stage), the runway plan (cash, revenue, costs, hires, raises, one-offs, horizon), the cap table (holders with preferred terms and pro rata, option grants with vesting, the option pool, SAFEs, convertible notes, the priced round, later rounds, term-sheet offers and secondaries), the SaaS metrics, the fundraising pipeline (round target, round name, investors) and the investor updates (the draft and the updates recorded as sent). Returns the JSON as an attached file (application/json, founderkit-<company>-<date>.json) and opens the overview view; the note lists what it holds. Changes nothing. Unlike export_ocf (the cap table in the Open Cap Table Format) and the CSV exports (cap table, runway and vesting tables), this is the complete workspace, and import_workspace restores it exactly. Use it when the founder wants a backup before resetting or moving to another machine, or to carry their numbers from the web demo into this chat.",
      inputSchema: workspaceExportSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async () => {
      const ws = await store.load();
      const e = exportWorkspaceFile(ws, { asOf: isoDate() });
      const sample = ws.isSample ? "This is the bundled sample company, not the founder's numbers: enter the founder's numbers first to export their workspace.\n\n" : '';
      const note = `${sample}Exported the workspace of ${companyLabel(ws)} as ${e.fileName}: ${describeWorkspaceFileCounts(e.counts)}. It is the same file an install keeps (workspace.json) and the one the web demo's Export downloads: the company profile, runway plan, cap table (holders, option grants, pool, SAFEs, notes, rounds, offers), metrics, pipeline and investor updates (draft and sent). The file is attached; import_workspace brings it back.`;
      const result = payload('overview', ws, note, {
        workspaceExport: { fileName: e.fileName, bytes: e.bytes, counts: e.counts, isSample: ws.isSample },
      }) as { content: unknown[] };
      result.content.push({ type: 'resource', resource: { uri: `file:///${e.fileName}`, mimeType: 'application/json', text: e.text } });
      return result as ReturnType<typeof payload>;
    },
  );

  registerAppTool(
    server,
    'import_workspace',
    {
      title: 'Import a workspace file (restore a backup)',
      description:
        "Restore the founder's whole workspace from a FounderKit workspace file: the JSON text export_workspace attaches, the web demo's Export downloads (founderkit-<company>-<date>.json) or an install's ~/.founderkit/workspace.json. Pass the file's text as it is (json). It holds the company profile, runway plan, cap table (holders with preferred terms and pro rata, option grants, pool, SAFEs, notes, rounds, offers), SaaS metrics, pipeline (investors, target, round name) and investor updates (draft and sent). Strict on the file: a text that is not JSON, not a FounderKit workspace (no company, runway, cap table or metrics section), a version other than 1, or a section that is not a JSON object is refused with the reason, and nothing is saved or changed. The file is then made whole the way an install reads it (missing fields take their defaults; rows that cannot be read, such as a shareholder with no name, are left out and listed). Without save it only shows what would replace the saved workspace; show that to the founder and call again with the same json and save=true to replace the whole saved workspace with the file (everything saved now is replaced).",
      inputSchema: workspaceImportSchema,
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ json, save }) => {
      const parsed = parseWorkspaceFile(json);
      if (!parsed.ok) {
        return fail(['Nothing was imported or changed.', ...parsed.errors].join('\n'), { workspaceImport: { ok: false, errors: parsed.errors } });
      }
      const incoming = repairWorkspace(parsed.file);
      const dropped = droppedRows(parsed.file, incoming);
      const saved = await store.load();
      const counts = workspaceFileCounts(incoming);
      const current = workspaceFileCounts(saved);
      const differing = changedSections(saved, incoming);
      const changed = differing.length > 0 || saved.isSample !== incoming.isSample;
      const data = {
        ok: true,
        company: incoming.company.name,
        currency: incoming.company.currency,
        stage: incoming.company.stage ?? null,
        isSample: incoming.isSample,
        counts,
        current: { company: saved.company.name, currency: saved.company.currency, isSample: saved.isSample, counts: current },
        dropped,
        changed,
        changedSections: differing,
      };
      const sampleNote = incoming.isSample
        ? 'The file is the bundled sample company (it was exported from the sample): it is saved as the sample, so the next number saved from the chat replaces it with a blank workspace.'
        : '';

      if (save !== true) {
        const lines = [
          'Preview, nothing saved yet.',
          `This workspace file holds ${companyLabel(incoming)}: ${describeWorkspaceFileCounts(counts)}.`,
          changed
            ? `Saving replaces the saved workspace (${companyLabel(saved)}: ${describeWorkspaceFileCounts(current)}) with this file.${differing.length ? ` Sections that differ: ${differing.join(', ')}.` : ''}`
            : 'The saved workspace is already the same: saving changes nothing.',
          sampleNote,
          ...droppedLines(dropped),
          changed ? 'Show the founder this; call import_workspace again with the same json and save=true to replace the saved workspace.' : '',
        ].filter(Boolean);
        return payload('overview', saved, lines.join('\n'), { workspaceImport: { preview: true, ...data } });
      }

      const ws = await store.update((w) => {
        for (const k of Object.keys(w)) delete (w as unknown as Record<string, unknown>)[k];
        Object.assign(w, incoming);
      });
      const lines = [
        `Imported ${companyLabel(ws)} from the workspace file: ${describeWorkspaceFileCounts(counts)}. It replaced the saved workspace.`,
        sampleNote,
        ...droppedLines(dropped),
      ].filter(Boolean);
      return payload('overview', ws, lines.join('\n'), { workspaceImport: { preview: false, ...data } });
    },
  );
}
