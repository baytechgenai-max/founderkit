/**
 * Tools only the view calls (hidden from the model): reload state,
 * save edits made in the UI, save an investor, import holders from CSV, import a whole cap
 * table from an Open Cap Table Format (OCF) package.
 *
 * Two optional fields make the save tools safe and cheap; both default to the old
 * behaviour, so a caller that omits them gets exactly what it got before:
 * - `expectedRevision`: the revision of the section the edit was based on (every
 *   result carries `revisions`). If the section changed since, by another chat, another
 *   window or a hand edit of the file, the save is refused and nothing is written.
 * - `delta: true`: reply with only the touched sections plus revisions instead of the
 *   whole workspace (the view merges them).
 *
 * Row-level saves (`rows` on fk_save_section, `base` on fk_save_investor) say what each
 * touched row was before the edit. When the section's revision is stale, they are not
 * refused outright: each touched row is checked instead (`../rows.ts`), so edits to
 * different rows of one list from two windows merge, and an edit to a row that changed
 * elsewhere is still refused. The reply then carries `merged: true` and the whole section.
 *
 * Field-level saves (`base` on fk_save_section) work the same way for fields: `base` holds
 * the value each field in `data` had when the view loaded it. When the revision is stale,
 * each field is checked instead of the section, so a cash edit lands even though another
 * window added a hire meanwhile, and a cash edit made on an old cash value is refused,
 * naming the field. A save whose `data` has a field missing from `base` is checked per
 * section, as before.
 *
 * The first successful save on the bundled sample adopts it in place (`adoptSample` in
 * `../store`): `isSample` turns false, every number is kept, and the reply says so
 * (`adopted: true`, plus the company section, which may have been renamed).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { describeOcfImport, importOcf, isCapTableCsv, parseCapTableCsv, parseHoldersCsv, type Investor } from '@founderkit/core';
import { ADOPTED_NOTE, ROW_LIST_NAMES, ROW_LISTS, RevisionConflict, SAMPLE_COMPANY_NAME, adoptSample, emptyWorkspace, patchMetrics, type Section, type Workspace } from '../store';
import { FieldConflict, RowChangeError, RowConflict, applyRowChanges, checkFieldBases, checkInvestorBase, coversFields, type RowChange } from '../rows';
import type { ToolDeps, ToolResult, Touched } from './deps';
import { upsertInvestor } from './pipeline';
import { IMPORT, OVERWRITE, READ_ONLY, UPSERT } from './annotations';
import { defined, describeIssue, investorShape, rowSchemas, type SaveSection } from './schemas';

const SECTION_LABELS: Record<Section, string> = {
  company: 'company profile',
  runway: 'runway',
  capTable: 'cap table',
  metrics: 'SaaS metrics',
  pipeline: 'fundraising pipeline',
};

const views = ['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update'] as const;

/** Size limits of an OCF import: per file and for the whole package (the zip reader's limits). */
const OCF_MAX_FILE = 10 * 1024 * 1024;
const OCF_MAX_TOTAL = 20 * 1024 * 1024;

/** Fields shared by the view's save tools. */
const revisionField = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe("The section's revision this edit was based on (from `revisions` in the last result). Omit to save unconditionally.");
const deltaField = z.boolean().optional().describe('Reply with only the changed sections and revisions instead of the whole workspace.');

/** A save that adopted the sample also sends the company section (its name may have changed) and says so. */
function adoption(adopted: boolean, note: string, touched: Touched, extra: Record<string, unknown>) {
  if (!adopted) return { note, touched, extra };
  const sections = touched.sections.includes('company') ? touched.sections : [...touched.sections, 'company' as const];
  return { note: `${note} ${ADOPTED_NOTE}`, touched: { ...touched, sections }, extra: { ...extra, adopted: true } };
}

export function registerViewTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, changes: changes_, fail, sectionSchemas, appOnly } = deps;

  /**
   * Runs a store update; a revision mismatch or a row conflict becomes a refusal the view
   * can show and act on. With `merge`, a stale section is passed to `mutate` (as
   * `verified: false`) instead of being refused, and `mutate` checks the rows it touches.
   */
  async function guarded(
    section: Section,
    expectedRevision: string | undefined,
    merge: boolean,
    mutate: (w: Workspace, verified: boolean) => void,
  ): Promise<{ ws: Workspace } | { refused: ToolResult }> {
    try {
      const ws = await store.update((w, { stale }) => mutate(w, expectedRevision !== undefined && !stale.includes(section)), {
        ...(expectedRevision ? { expect: { [section]: expectedRevision } } : {}),
        merge,
      });
      return { ws };
    } catch (err) {
      if (err instanceof RowChangeError) return { refused: fail(`Not saved: ${err.message}`) };
      if (err instanceof FieldConflict) {
        return { refused: fail(err.message, { conflict: { section: err.section, field: err.field, reason: err.reason } }) };
      }
      if (err instanceof RowConflict) {
        return { refused: fail(err.message, { conflict: { section: err.section, list: err.list, id: err.id, reason: err.reason } }) };
      }
      if (!(err instanceof RevisionConflict)) throw err;
      return {
        refused: fail(
          `The ${SECTION_LABELS[err.section]} changed somewhere else (another chat, another window or an edit to the workspace file) after this view loaded it, so this edit was not saved.`,
          { conflict: { section: err.section, expected: err.expected, actual: err.actual } },
        ),
      };
    }
  }

  registerAppTool(
    server,
    'fk_get_state',
    {
      title: 'Reload workspace (view)',
      description: 'View-only: reload the workspace.',
      inputSchema: z.object({ view: z.enum(views).optional() }),
      annotations: READ_ONLY,
      _meta: { ui: appOnly },
    },
    async ({ view }) => payload(view ?? 'overview', await store.load()),
  );

  registerAppTool(
    server,
    'fk_save_section',
    {
      title: 'Save section (view)',
      description: 'View-only: save edits the founder made in the UI to one section of the workspace.',
      inputSchema: z.object({
        section: z.enum(['company', 'runway', 'capTable', 'metrics', 'pipeline']),
        data: z.record(z.string(), z.unknown()).optional().describe('Fields to set; a list given here replaces the whole list.'),
        rows: z
          .array(
            z.object({
              op: z.enum(['insert', 'update', 'delete']),
              list: z.enum(ROW_LIST_NAMES as [string, ...string[]]),
              id: z.string().min(1).max(60).optional(),
              base: z.record(z.string(), z.unknown()).optional(),
              row: z.record(z.string(), z.unknown()).optional(),
              at: z.number().int().min(0).max(100_000).optional(),
            }),
          )
          .max(1000)
          .optional()
          .describe('Row-level changes to holders, safes, hires, raises or oneOffs, each with the row it was based on.'),
        base: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('The value each field in `data` had when the view loaded it (null for not set). Lets the save merge with changes to other fields or rows.'),
        view: z.enum(views).optional(),
        expectedRevision: revisionField,
        delta: deltaField,
      }),
      annotations: OVERWRITE,
      _meta: { ui: appOnly },
    },
    async ({ section, data, rows, base, view, expectedRevision, delta }) => {
      const parsed = sectionSchemas[section as SaveSection].safeParse(data ?? {});
      if (!parsed.success) return fail(`Invalid ${section} data: ${describeIssue(parsed.error.issues[0])}`);
      const patch = defined(parsed.data as Record<string, unknown>);
      const changes = parseRowChanges(section, rows ?? []);
      if (typeof changes === 'string') return fail(`Invalid ${section} rows: ${changes}`);
      // A save can be merged when everything it touches says what it was based on: rows
      // with their `base`, and every field in `data` named in `base`. Otherwise (an older
      // view, what-if Keep) the section must be unchanged since the view loaded it.
      const hasFields = Object.keys(patch).length > 0;
      const fieldBases = hasFields && coversFields(patch, base) ? base : undefined;
      const mergeable = (changes.length > 0 || hasFields) && (!hasFields || fieldBases !== undefined);
      let merged = false;
      let adopted = false;
      const out = await guarded(section, expectedRevision, mergeable, (w, verified) => {
        if (fieldBases && !verified) checkFieldBases(w, section, patch, fieldBases);
        if (section === 'pipeline') {
          const p = patch as { target?: number | null; roundName?: string };
          if (p.target !== undefined) w.pipeline.target = p.target && p.target > 0 ? p.target : null;
          if (p.roundName !== undefined) w.pipeline.roundName = p.roundName;
        } else if (section === 'metrics') {
          // An emptied field arrives as null: back to "not entered".
          patchMetrics(w.metrics, patch);
        } else {
          const target = w[section as Exclude<SaveSection, 'pipeline' | 'metrics'>] as Record<string, unknown>;
          Object.assign(target, patch);
        }
        applyRowChanges(w, section, changes, { checkBases: !verified });
        merged = mergeable && expectedRevision !== undefined && !verified;
        adopted = adoptSample(w);
      });
      if ('refused' in out) return out.refused;
      // The pipeline section holds every investor, but this save only sets its target and
      // round name. With a verified revision, those two fields are all the view needs; a
      // merged save sends the whole section, so the other window's changes show too.
      const reply = adoption(
        adopted,
        merged ? `Saved. Merged with changes made elsewhere to the ${SECTION_LABELS[section]}.` : 'Saved.',
        section === 'pipeline' && expectedRevision && !merged
          ? { sections: [], patches: { pipeline: { target: out.ws.pipeline.target, roundName: out.ws.pipeline.roundName } } }
          : { sections: [section] },
        merged ? { merged: true } : {},
      );
      if (!delta) return payload(view ?? 'overview', out.ws, reply.note, reply.extra);
      return changes_(view ?? 'overview', out.ws, reply.touched, reply.note, reply.extra);
    },
  );

  registerAppTool(
    server,
    'fk_save_investor',
    {
      title: 'Save investor (view)',
      description: 'View-only: add or update an investor from the pipeline board.',
      inputSchema: z.object({
        ...investorShape,
        base: z
          .record(z.string(), z.unknown())
          .nullable()
          .optional()
          .describe('The investor as the view had it before this edit (null for a new one). Lets the save merge with changes to other investors.'),
        expectedRevision: revisionField,
        delta: deltaField,
      }),
      annotations: UPSERT,
      _meta: { ui: appOnly },
    },
    async ({ expectedRevision, delta, base, ...args }) => {
      let saved: Investor | undefined;
      let merged = false;
      let current = false;
      let adopted = false;
      const out = await guarded('pipeline', expectedRevision, base !== undefined, (w, verified) => {
        current = verified;
        // With `base`, a save that cannot show the pipeline is current (stale or no
        // revision) is checked against that one investor instead.
        if (!verified && base !== undefined) {
          checkInvestorBase(w, args, base);
          merged = expectedRevision !== undefined;
        }
        saved = upsertInvestor(w, args);
        adopted = adoptSample(w);
      });
      if ('refused' in out) return out.refused;
      // One investor is enough only when the view's copy of the pipeline was verified
      // current; otherwise send the whole section so nothing stale survives the merge.
      const reply = adoption(
        adopted,
        merged ? 'Saved. Merged with changes made elsewhere to the fundraising pipeline.' : 'Saved.',
        current && saved ? { sections: [], investors: [saved] } : { sections: ['pipeline'] },
        { focusInvestor: saved?.id, ...(merged ? { merged: true } : {}) },
      );
      if (!delta) return payload('pipeline', out.ws, reply.note, reply.extra);
      return changes_('pipeline', out.ws, reply.touched, reply.note, reply.extra);
    },
  );

  registerAppTool(
    server,
    'fk_import_holders',
    {
      title: 'Import shareholders (view)',
      description:
        'View-only: import shareholders from a CSV (`csv`), a whole cap table from an Open Cap Table Format package (`ocf`), or a round-trip cap table CSV (`capTableCsv`, or a `csv` whose header is the exported one: type, id, name, kind, shares, holder, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound). CSV: a name column and a shares column (Carta stockholder exports work); the optional third column is a role: founder, investor, employee, advisor or other. A round-trip CSV replaces the shareholders and option grants exactly (ids, strike, exercised, afterRound and vesting), refuses unknown columns and bad numbers with the line number, and writes nothing on error. OCF: the JSON files of the package; replaces the shareholders (with preferred terms), options (option grants come in with their holders and strike prices), pool, SAFEs and convertible notes, keeps a modelled priced round, and refuses a package whose records do not add up.',
      inputSchema: z.object({
        csv: z.string().min(1).max(1_000_000).optional(),
        capTableCsv: z.string().min(1).max(1_000_000).optional().describe('A round-trip cap table CSV, as export_cap_table_csv writes it.'),
        ocf: z
          .object({
            files: z
              .array(z.object({ name: z.string().max(200).optional(), text: z.string().min(1).max(OCF_MAX_FILE) }))
              .min(1)
              .max(50),
          })
          .optional()
          .describe('An OCF package: the text of each JSON file (manifest, stakeholders, stock classes, stock plans, transactions).'),
        mode: z.enum(['replace', 'append']).default('replace'),
        expectedRevision: revisionField,
        delta: deltaField,
      }),
      annotations: IMPORT,
      _meta: { ui: appOnly },
    },
    async ({ csv, capTableCsv, ocf, mode, expectedRevision, delta }) => {
      if (ocf !== undefined && (csv !== undefined || capTableCsv !== undefined)) return fail('Send either csv or ocf.');
      if (csv !== undefined && capTableCsv !== undefined) return fail('Send either csv or capTableCsv.');
      if (ocf === undefined && csv === undefined && capTableCsv === undefined) return fail('Send either csv or ocf.');
      const roundTripText = capTableCsv ?? (csv !== undefined && isCapTableCsv(csv) ? csv : undefined);
      if (roundTripText !== undefined) {
        if (mode === 'append') return fail('A cap table CSV import replaces the shareholders and option grants; it cannot be appended.');
        const parsed = parseCapTableCsv(roundTripText);
        if (!parsed.ok) return fail(['Could not import that CSV:', ...parsed.errors].join('\n'), { import: { errors: parsed.errors } });
        let adopted = false;
        let lost: string[] = [];
        const out = await guarded('capTable', expectedRevision, false, (w) => {
          lost = [];
          for (const h of w.capTable.holders ?? []) {
            const what: string[] = [];
            if (h.preferred) what.push('preferred terms');
            if (typeof h.proRataPct === 'number' && h.proRataPct > 0) what.push(`pro rata ${h.proRataPct}%`);
            if (what.length > 0) lost.push(`${h.name} (${what.join(', ')})`);
          }
          adopted = adoptSample(w);
          w.capTable = { ...w.capTable, holders: parsed.holders };
          if (parsed.optionGrants.length > 0) w.capTable.optionGrants = parsed.optionGrants;
          else delete w.capTable.optionGrants;
        });
        if ('refused' in out) return out.refused;
        const nh = parsed.holders.length;
        const ng = parsed.optionGrants.length;
        const lines = [`Imported ${nh} shareholder${nh === 1 ? '' : 's'} and ${ng} option grant${ng === 1 ? '' : 's'} from CSV.`];
        if (lost.length > 0) lines.push(`Preferred terms and pro rata rights are not in this CSV and were cleared from: ${lost.join('; ')}.`);
        if (adopted) lines.push(ADOPTED_NOTE);
        const reply = adoption(adopted, '', { sections: ['capTable'] }, { import: { holders: nh, optionGrants: ng, errors: [], cleared: lost } });
        return delta ? changes_('captable', out.ws, reply.touched, lines.join('\n\n'), reply.extra) : payload('captable', out.ws, lines.join('\n\n'), reply.extra);
      }
      if (ocf) {
        if (mode === 'append') return fail('An OCF import replaces the cap table; it cannot be appended.');
        const size = ocf.files.reduce((n, f) => n + f.text.length, 0);
        if (size > OCF_MAX_TOTAL) return fail('That OCF package is larger than 20 MB.');
        const result = importOcf(ocf.files);
        if (!result.ok || !result.capTable) return fail(describeOcfImport(result), { import: { errors: result.errors } });
        const imported = result.capTable;
        let adopted = false;
        let renamed = false;
        const out = await guarded('capTable', expectedRevision, false, (w) => {
          const currency = w.company.currency || 'USD';
          if (result.currency && result.currency.toUpperCase() !== currency.toUpperCase()) {
            throw new RowChangeError(
              `the package is in ${result.currency} and this workspace is in ${currency}. Change the company currency to ${result.currency} first (ask the assistant, or set it in the company profile), then import again.`,
            );
          }
          adopted = adoptSample(w);
          w.capTable = { ...w.capTable, ...imported };
          if (result.issuer && (w.company.name === SAMPLE_COMPANY_NAME || w.company.name === emptyWorkspace().company.name)) {
            w.company.name = result.issuer.slice(0, 80);
            renamed = true;
          }
        });
        if ('refused' in out) return out.refused;
        const note = `Imported from OCF.\n\n${describeOcfImport(result)}${renamed ? `\n\nThe company is now named ${result.issuer}.` : ''}${adopted ? `\n\n${ADOPTED_NOTE}` : ''}`;
        const touched: Touched = { sections: renamed ? ['capTable', 'company'] : ['capTable'] };
        const reply = adoption(adopted, '', touched, { import: { excluded: result.excluded, notes: result.notes, totals: result.totals } });
        return delta ? changes_('captable', out.ws, reply.touched, note, reply.extra) : payload('captable', out.ws, note, reply.extra);
      }
      const parsed = parseHoldersCsv(csv!);
      if (parsed.holders.length === 0) {
        return fail(['Could not import that CSV:', ...parsed.errors].join('\n'));
      }
      let adopted = false;
      const ws = await store.update((w) => {
        const existing = w.capTable.holders ?? [];
        w.capTable.holders = mode === 'append' ? [...existing, ...parsed.holders] : parsed.holders;
        adopted = adoptSample(w);
      });
      const count = parsed.holders.length;
      const lines = [`Imported ${count} shareholder${count === 1 ? '' : 's'}${mode === 'append' ? ' (appended)' : ''}.`];
      if (parsed.errors.length) lines.push(`Rows skipped:\n- ${parsed.errors.join('\n- ')}`);
      if (parsed.warnings.length) lines.push(`Notes:\n- ${parsed.warnings.join('\n- ')}`);
      if (adopted) lines.push(ADOPTED_NOTE);
      const reply = adoption(adopted, '', { sections: ['capTable'] }, { import: { warnings: parsed.warnings, errors: parsed.errors } });
      return delta
        ? changes_('captable', ws, reply.touched, lines.join('\n\n'), reply.extra)
        : payload('captable', ws, lines.join('\n\n'), reply.extra);
    },
  );
}

/** Validates the `rows` of fk_save_section: the change list, or a message naming the bad entry. */
function parseRowChanges(section: Section, rows: ReadonlyArray<Record<string, unknown>>): RowChange[] | string {
  const out: RowChange[] = [];
  for (const [i, raw] of rows.entries()) {
    const r = raw as { op: RowChange['op']; list: keyof typeof ROW_LISTS; id?: string; base?: Record<string, unknown>; row?: Record<string, unknown>; at?: number };
    const where = `rows.${i}`;
    if (ROW_LISTS[r.list] !== section) return `${where}.list: ${r.list} belongs to the ${ROW_LISTS[r.list]} section`;
    let row: Record<string, unknown> | undefined;
    if (r.op !== 'delete') {
      const parsed = rowSchemas[r.list].safeParse(r.row ?? {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return `${[where, 'row', ...(issue?.path ?? []).map(String)].join('.')}: ${issue?.message ?? 'invalid row'}`;
      }
      row = defined(parsed.data as Record<string, unknown>);
    }
    if (r.op === 'insert') {
      const id = typeof row!.id === 'string' && row!.id ? row!.id : undefined;
      if (!id) return `${where}.row.id: a new row needs an id`;
      out.push({ op: 'insert', list: r.list, row: row!, ...(r.at !== undefined ? { at: r.at } : {}) });
      continue;
    }
    if (!r.id) return `${where}.id: required for ${r.op}`;
    if (!r.base) return `${where}.base: required for ${r.op} (the row before the edit)`;
    out.push(r.op === 'update' ? { op: 'update', list: r.list, id: r.id, base: r.base, row: row! } : { op: 'delete', list: r.list, id: r.id, base: r.base });
  }
  return out;
}
