/**
 * Keeping the view's copy of the workspace in step with the saved one.
 *
 * Every tool result carries `revisions`: one content hash per workspace section. The
 * view uses them two ways:
 *
 * 1. **Lost-update check.** Saves send `expectedRevision` for the section they change.
 *    If that section was saved elsewhere since (another chat, another window, a hand
 *    edit of the file), the server refuses and writes nothing.
 * 2. **Compact replies.** The view's own saves ask for `delta: true` and get back only
 *    the sections they touched. `mergeDelta()` applies them; `staleSections()` names
 *    any other section whose revision moved, so the view reloads instead of showing
 *    old numbers next to new ones.
 *
 * 3. **Row-level saves.** List edits (holders, SAFEs, hires, raises, one-off costs) send
 *    only the rows they touch, each with the row as it was before the edit
 *    (`rowChanges()`); investor edits send the investor as it was (`base`). If the section
 *    changed elsewhere meanwhile, the server checks those rows instead of refusing the
 *    whole save: edits to different rows merge, an edit to a row that changed elsewhere
 *    is still refused. The reply then says `merged: true` and carries the whole section.
 * 4. **Field-level saves.** A field edit (cash, the priced round, the pipeline target...)
 *    sends `base`: the value each field had before the edit (`fieldBases()`). If the
 *    section changed elsewhere meanwhile, the server checks those fields instead, so a
 *    cash edit lands although another window added a hire, and a cash edit made on an
 *    old cash value is refused, naming the field.
 *
 * `SectionEpochs` covers the gap between an edit and its save. Saves are sent one at a
 * time, each with the latest revision; an edit made on a copy of a section that has
 * since been replaced (by a reload or new numbers from the chat) must not be sent with
 * the new revision, or it would overwrite what replaced it.
 *
 * Pure functions and plain data: unit-tested in Node (`frontend/test/sync.test.ts`).
 */
import type { Investor } from '@founderkit/core';
import type { Workspace } from './types';

export const SECTIONS = ['company', 'runway', 'capTable', 'metrics', 'pipeline'] as const;
export type Section = (typeof SECTIONS)[number];
export type Revisions = Partial<Record<Section, string>>;

/** The `delta` of a compact reply (see `backend/src/tools/view.ts`). */
export interface Delta {
  isSample?: boolean;
  updatedAt?: string;
  /** Whole sections: replace the view's copy. */
  sections?: Partial<Pick<Workspace, Section>>;
  /** Shallow merges into a section, sent only when the save's revision was verified. */
  patches?: Partial<Record<Section, Record<string, unknown>>>;
  /** Investors upserted by id, sent only when the pipeline revision was verified. */
  investors?: Investor[];
}

export const SECTION_LABELS: Record<Section, string> = {
  company: 'company profile',
  runway: 'runway',
  capTable: 'cap table',
  metrics: 'SaaS metrics',
  pipeline: 'fundraising pipeline',
};

export const isSection = (v: unknown): v is Section => typeof v === 'string' && (SECTIONS as readonly string[]).includes(v);

/** The editable lists whose rows carry stable ids. */
export const ROW_LISTS = ['holders', 'safes', 'hires', 'raises', 'oneOffs'] as const;
export type RowList = (typeof ROW_LISTS)[number];
export type Row = Record<string, unknown>;

/** One row-level change, as `fk_save_section` takes it in `rows`. */
export type RowChange =
  | { op: 'insert'; list: RowList; row: Row; at: number }
  | { op: 'update'; list: RowList; id: string; base: Row; row: Row }
  | { op: 'delete'; list: RowList; id: string; base: Row };

const ID_PREFIX: Record<RowList, string> = { holders: 'holder', safes: 'safe', hires: 'hire', raises: 'raise', oneOffs: 'cost' };

/** A fresh id for a row the view adds. */
export function newRowId(list: RowList): string {
  const c = globalThis.crypto as Crypto | undefined;
  const random = typeof c?.randomUUID === 'function' ? c.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `${ID_PREFIX[list]}-${random.slice(0, 12)}`;
}

/** Same row content, ignoring key order and keys that are undefined. */
function sameRow(a: Row, b: Row): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  return true;
}

const idOf = (row: Row): string | undefined => (typeof row.id === 'string' && row.id ? row.id : undefined);

/**
 * The row-level changes that turn `before` into `after`, matched by id. Returns null when
 * a row has no id or two rows share one (an older server's data): the caller then saves
 * the whole list, as before. Order changes among kept rows are not expressed (the view
 * never reorders rows).
 */
export function rowChanges(list: RowList, before: readonly Row[], after: readonly Row[]): RowChange[] | null {
  const old = new Map<string, Row>();
  for (const row of before) {
    const id = idOf(row);
    if (!id || old.has(id)) return null;
    old.set(id, row);
  }
  const seen = new Set<string>();
  const out: RowChange[] = [];
  after.forEach((row, at) => {
    const id = idOf(row);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const was = old.get(id);
    if (!was) out.push({ op: 'insert', list, row, at });
    else if (!sameRow(was, row)) out.push({ op: 'update', list, id, base: was, row });
  });
  if (seen.size !== after.length) return null;
  for (const [id, was] of old) if (!seen.has(id)) out.push({ op: 'delete', list, id, base: was });
  return out;
}

/**
 * Clearing an optional number field (`optionalField`, emptied by the founder): removes
 * `key` from the view's copy of the section and returns the field-level save that clears it
 * on the server (`data: { key: null }`, with its `base`), or null when it was already blank
 * and there is nothing to save.
 */
export function clearField(section: object, key: string): { data: Record<string, null>; base: Record<string, unknown> } | null {
  const target = section as Record<string, unknown>;
  const value = target[key];
  if (value === undefined || value === null) return null;
  const base = fieldBases(section, { [key]: true });
  delete target[key];
  return { data: { [key]: null }, base };
}

/**
 * The `base` of a field-level save: the value each field of `data` had in `before` (the
 * section as the edit saw it), copied, with `null` for a field that was not set. Read it
 * before the edit is applied to the view's copy.
 */
export function fieldBases(before: object, data: Record<string, unknown>): Record<string, unknown> {
  const src = before as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(data)) {
    const value = src[key];
    out[key] = value === undefined || value === null ? null : (JSON.parse(JSON.stringify(value)) as unknown);
  }
  return out;
}

/**
 * A save that names everything it was based on: rows (`rows`, each with its base), fields
 * (every key of `data` named in `base`), or an investor (`base`). The server checks those
 * itself, so such a save can still be sent after the view's copy of the section was
 * replaced, as long as it goes without the section revision (which would tell the server
 * to skip the checks). Any other save needs the section unchanged.
 */
export function isSelfChecked(tool: string, args: Record<string, unknown>): boolean {
  if (tool === 'fk_save_investor') return 'base' in args;
  if (tool !== 'fk_save_section') return false;
  const rows = Array.isArray(args.rows) ? args.rows.length : 0;
  const data = args.data && typeof args.data === 'object' ? Object.keys(args.data) : [];
  const base = args.base && typeof args.base === 'object' ? (args.base as Record<string, unknown>) : undefined;
  const fieldsCovered = data.every((k) => base !== undefined && Object.prototype.hasOwnProperty.call(base, k));
  return rows + data.length > 0 && fieldsCovered;
}

/** View-only tools that accept `delta: true` and `expectedRevision`. */
const COMPACT_TOOLS = new Set(['fk_save_section', 'fk_save_investor', 'fk_import_holders']);

/** The section whose revision guards a save, or undefined for calls without the check. */
export function guardedSection(tool: string, args: Record<string, unknown>): Section | undefined {
  if (tool === 'fk_save_section') return isSection(args.section) ? args.section : undefined;
  if (tool === 'fk_save_investor') return 'pipeline';
  // An OCF or round-trip CSV import replaces the cap table: it is checked against the copy it was made on.
  if (tool === 'fk_import_holders' && (args.ocf || args.capTableCsv)) return 'capTable';
  return undefined;
}

/**
 * The arguments to send: asks for a compact reply from the view's save tools (unless the
 * caller set its own `delta`, e.g. what-if Keep's `delta: false` for the whole saved
 * workspace), and adds the latest known revision of the guarded section unless the
 * caller set one (Keep sets the revision of the saved workspace the what-if was made from).
 */
export function withSyncArgs(
  tool: string,
  args: Record<string, unknown>,
  revisions: Revisions | undefined,
  options: { unverified?: boolean } = {},
): Record<string, unknown> {
  if (!COMPACT_TOOLS.has(tool)) return args;
  // A caller's own `delta` wins: what-if Keep asks for `delta: false` (the whole saved workspace).
  const out: Record<string, unknown> = { delta: true, ...args };
  // A self-checked save made on a copy that has since been replaced: let the server check its rows and fields.
  if (options.unverified) {
    delete out.expectedRevision;
    return out;
  }
  const section = guardedSection(tool, args);
  const rev = section ? revisions?.[section] : undefined;
  if (rev && out.expectedRevision === undefined) out.expectedRevision = rev;
  return out;
}

/** Sections the delta carries data for: their revisions in the reply describe the merged copy. */
export function touchedSections(delta: Delta): Section[] {
  const out = new Set<Section>();
  for (const key of Object.keys(delta.sections ?? {})) if (isSection(key)) out.add(key);
  for (const key of Object.keys(delta.patches ?? {})) if (isSection(key)) out.add(key);
  if (delta.investors?.length) out.add('pipeline');
  return [...out];
}

/** The workspace after a compact reply. Never mutates `ws`. */
export function mergeDelta(ws: Workspace, delta: Delta): Workspace {
  const next = { ...ws } as Workspace & Record<string, unknown>;
  if (typeof delta.isSample === 'boolean') next.isSample = delta.isSample;
  for (const [key, value] of Object.entries(delta.sections ?? {})) {
    if (isSection(key) && value && typeof value === 'object') (next as Record<string, unknown>)[key] = value;
  }
  for (const [key, patch] of Object.entries(delta.patches ?? {})) {
    if (!isSection(key) || !patch || typeof patch !== 'object') continue;
    (next as Record<string, unknown>)[key] = { ...(next[key] as unknown as Record<string, unknown>), ...patch };
  }
  if (delta.investors?.length) {
    const investors = [...next.pipeline.investors];
    for (const inv of delta.investors) {
      const i = investors.findIndex((x) => x.id === inv.id);
      if (i >= 0) investors[i] = inv;
      else investors.push(inv);
    }
    next.pipeline = { ...next.pipeline, investors };
  }
  return next;
}

/** Sections whose revision differs between two snapshots. Unknown on either side counts as unchanged. */
export function changedSections(before: Revisions | undefined, after: Revisions | undefined): Section[] {
  if (!before || !after) return [];
  return SECTIONS.filter((s) => before[s] !== undefined && after[s] !== undefined && before[s] !== after[s]);
}

/**
 * After a compact reply: the revisions to keep, and the sections that changed elsewhere.
 * Only the touched sections take the reply's revision. A stale section keeps its old
 * revision until the reload lands, so a save already queued for it is refused by the
 * server instead of overwriting what changed.
 */
export function absorbRevisions(
  known: Revisions | undefined,
  reply: Revisions | undefined,
  touched: readonly Section[],
): { revisions: Revisions | undefined; stale: Section[] } {
  if (!reply) return { revisions: known, stale: [] };
  const revisions: Revisions = { ...known };
  for (const s of touched) if (reply[s] !== undefined) revisions[s] = reply[s];
  const stale = SECTIONS.filter((s) => !touched.includes(s) && known?.[s] !== undefined && reply[s] !== undefined && known[s] !== reply[s]);
  return { revisions, stale };
}

/**
 * A counter per section, bumped whenever the view's copy of that section is replaced by
 * something other than its own save (a reload, a result from the chat). A save captures
 * the counter when the edit is made; if it moved before the save is sent, the edit was
 * made on a copy that no longer exists and is dropped.
 */
export class SectionEpochs {
  private readonly counts = new Map<Section, number>();

  get(section: Section): number {
    return this.counts.get(section) ?? 0;
  }

  bump(sections: readonly Section[]): void {
    for (const s of sections) this.counts.set(s, this.get(s) + 1);
  }
}
