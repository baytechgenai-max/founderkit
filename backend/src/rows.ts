/**
 * Row-level saves: two windows editing different rows of one list are merged, the same
 * row edited in both is refused.
 *
 * Section revisions (`store.ts`) refuse a save whenever anything in the section changed
 * since the view loaded it. That is right for a whole-list save, which would overwrite
 * every row. A row-level save instead says, for each row it touches, what the row was
 * before the edit (`base`) and what it should be now. Inside the store's write queue,
 * each change is checked against the row on disk:
 *
 * - `update`: the row must still exist and equal `base`; it is replaced by `row`.
 * - `delete`: if the row still exists it must equal `base`; it is removed. A row already
 *   removed elsewhere is not an error (both sides wanted it gone).
 * - `insert`: the row's id must not exist yet (re-sending the same row is a no-op); it is
 *   inserted at `at`, clamped to the list.
 *
 * Rows are compared in the form the store saves them (`repairRow`), so key order, empty
 * labels and the like never make two equal rows look different. Any failed check throws
 * `RowConflict`, which rejects the whole update: nothing is written.
 *
 * Investors are saved one at a time already (`fk_save_investor`); `checkInvestorBase`
 * applies the same rule to them.
 *
 * Fields (`cash`, `optionsGranted`, the priced round, the pipeline target, ...) follow the
 * same rule one level up: a field save may carry `base`, the value each field had when
 * the view loaded it. `checkFieldBases` compares each against the saved value (in saved
 * form, `canonicalField`) and throws `FieldConflict` on the first difference. A list or
 * the priced round sent as a field is compared as one value.
 */
import type { Investor } from '@founderkit/core';
import { ROW_LISTS, canonicalField, repairInvestor, repairRow, type RowList, type Section, type Workspace } from './store';

export type RowChange =
  | { op: 'insert'; list: RowList; row: Record<string, unknown>; at?: number }
  | { op: 'update'; list: RowList; id: string; base: Record<string, unknown>; row: Record<string, unknown> }
  | { op: 'delete'; list: RowList; id: string; base: Record<string, unknown> };

/** The most rows each list may hold (the same limits as a whole-list save in `schemas.ts`). */
export const ROW_LIMITS: Record<RowList, number> = { holders: 1000, safes: 100, hires: 200, raises: 50, oneOffs: 100 };

const NOUNS: Record<RowList | 'investors', string> = {
  holders: 'shareholder',
  safes: 'SAFE',
  hires: 'planned hire',
  raises: 'planned raise',
  oneOffs: 'one-off cost',
  investors: 'investor',
};

const LABEL_KEYS: Record<RowList | 'investors', string> = {
  holders: 'name',
  safes: 'investor',
  hires: 'title',
  raises: 'label',
  oneOffs: 'label',
  investors: 'name',
};

/** A row-level save touched a row that changed (or appeared, or went away) since the view loaded it. */
export class RowConflict extends Error {
  constructor(
    readonly section: Section,
    readonly list: RowList | 'investors',
    readonly id: string,
    readonly reason: 'changed' | 'removed' | 'exists',
    label: string,
  ) {
    const what = `The ${NOUNS[list]}${label ? ` "${label}"` : ''}`;
    const how = reason === 'removed' ? 'was removed' : reason === 'exists' ? 'was added' : 'was changed';
    super(
      `${what} ${how} somewhere else (another chat, another window or an edit to the workspace file) after this view loaded it, so this edit was not saved.`,
    );
    this.name = 'RowConflict';
  }
}

/** A row-level save that is not valid on its own terms (wrong list for the section, too many rows). */
export class RowChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RowChangeError';
  }
}

const labelOf = (list: RowList | 'investors', row: Record<string, unknown> | undefined): string => {
  const v = row?.[LABEL_KEYS[list]];
  return typeof v === 'string' ? v.trim().slice(0, 80) : '';
};

const canonical = (list: RowList, row: unknown, id: string): string =>
  JSON.stringify(repairRow(list, { ...(row as Record<string, unknown>), id }));

function rowsOf(ws: Workspace, list: RowList): Array<Record<string, unknown>> {
  const owner = ws[ROW_LISTS[list]] as unknown as Record<string, unknown>;
  if (!Array.isArray(owner[list])) owner[list] = [];
  return owner[list] as Array<Record<string, unknown>>;
}

/**
 * Applies row changes to `ws` in order. `checkBases: false` skips the base checks: only
 * for a save whose section revision matched, where the view's copy is known to be current.
 */
export function applyRowChanges(ws: Workspace, section: Section, changes: readonly RowChange[], { checkBases }: { checkBases: boolean }): void {
  for (const change of changes) {
    if (ROW_LISTS[change.list] !== section) {
      throw new RowChangeError(`${change.list} rows belong to the ${ROW_LISTS[change.list]} section, not ${section}.`);
    }
    const rows = rowsOf(ws, change.list);
    if (change.op === 'insert') {
      const id = String(change.row.id ?? '');
      const at = rows.findIndex((r) => r.id === id);
      if (at >= 0) {
        if (canonical(change.list, rows[at], id) === canonical(change.list, change.row, id)) continue;
        throw new RowConflict(section, change.list, id, 'exists', labelOf(change.list, rows[at]));
      }
      if (rows.length >= ROW_LIMITS[change.list]) {
        throw new RowChangeError(`The ${change.list} list is limited to ${ROW_LIMITS[change.list]} rows.`);
      }
      const index = Math.min(rows.length, Math.max(0, Math.round(change.at ?? rows.length)));
      rows.splice(index, 0, { ...change.row, id });
      continue;
    }
    const at = rows.findIndex((r) => r.id === change.id);
    if (change.op === 'delete') {
      if (at < 0) continue;
      if (checkBases && canonical(change.list, rows[at], change.id) !== canonical(change.list, change.base, change.id)) {
        throw new RowConflict(section, change.list, change.id, 'changed', labelOf(change.list, rows[at]));
      }
      rows.splice(at, 1);
      continue;
    }
    if (at < 0) throw new RowConflict(section, change.list, change.id, 'removed', labelOf(change.list, change.base));
    if (checkBases && canonical(change.list, rows[at], change.id) !== canonical(change.list, change.base, change.id)) {
      throw new RowConflict(section, change.list, change.id, 'changed', labelOf(change.list, rows[at]));
    }
    rows[at] = { ...change.row, id: change.id };
  }
}

/**
 * The investor fields the founder edits. Dates the server stamps (`createdAt`,
 * `updatedAt`, and `lastContact`, which a stage change sets to today) are left out, so
 * the view's copy of an investor it just saved still matches the saved one.
 */
const INVESTOR_FIELDS = ['name', 'firm', 'stage', 'checkSize', 'nextStep', 'nextStepBy', 'notes', 'intro'] as const;

const investorKey = (input: unknown): string => {
  const inv = repairInvestor(input);
  if (!inv) return 'null';
  return JSON.stringify(INVESTOR_FIELDS.map((k) => inv[k] ?? null));
};

/**
 * Checks one investor save against the investor it was based on, for a save whose
 * pipeline revision is stale. `base: null` means a new investor: none with that id or
 * name may exist yet. Throws `RowConflict`.
 */
export function checkInvestorBase(ws: Workspace, args: { id?: string; name: string }, base: Record<string, unknown> | null): void {
  const list = ws.pipeline.investors;
  const wanted = args.name.trim().toLowerCase();
  const byName = (i: Investor): boolean => i.name.trim().toLowerCase() === wanted;
  if (base === null) {
    const found = list.find((i) => (args.id !== undefined && i.id === args.id) || byName(i));
    if (found) throw new RowConflict('pipeline', 'investors', found.id, 'exists', found.name);
    return;
  }
  const id = args.id ?? (typeof base.id === 'string' ? base.id : undefined);
  const current = id !== undefined ? list.find((i) => i.id === id) : list.find(byName);
  if (!current) throw new RowConflict('pipeline', 'investors', id ?? '', 'removed', labelOf('investors', base));
  if (investorKey(current) !== investorKey(base)) throw new RowConflict('pipeline', 'investors', current.id, 'changed', current.name);
}

// ---------------------------------------------------------------------------
// Field-level saves
// ---------------------------------------------------------------------------

/** Words for the fields a founder edits, used in conflict messages ("The cash in bank was changed..."). */
const FIELD_LABELS: Record<string, string> = {
  'company.name': 'company name',
  'company.currency': 'currency',
  'company.stage': 'company stage',
  'runway.cash': 'cash in bank',
  'runway.monthlyRevenue': 'monthly revenue',
  'runway.revenueGrowthPct': 'revenue growth',
  'runway.grossMarginPct': 'gross margin',
  'runway.monthlyPayroll': 'monthly payroll',
  'runway.monthlyOpex': 'monthly operating expenses',
  'runway.opexGrowthPct': 'opex growth',
  'runway.horizonMonths': 'projection horizon',
  'runway.hires': 'list of planned hires',
  'runway.raises': 'list of planned raises',
  'runway.oneOffs': 'list of one-off costs',
  'capTable.holders': 'list of shareholders',
  'capTable.safes': 'list of SAFEs',
  'capTable.notes': 'list of convertible notes',
  'capTable.secondaries': 'list of secondary sales',
  'capTable.optionGrants': 'list of option grants',
  'capTable.optionsGranted': 'options granted',
  'capTable.optionPoolAvailable': 'unissued option pool',
  'capTable.round': 'priced round',
  'capTable.laterRounds': 'list of later rounds',
  'capTable.offers': 'list of term sheets',
  'metrics.mrr': 'MRR',
  'metrics.newMrr': 'new MRR',
  'metrics.expansionMrr': 'expansion MRR',
  'metrics.churnedMrr': 'churned MRR',
  'metrics.contractionMrr': 'contraction MRR',
  'metrics.customers': 'customer count',
  'metrics.newCustomers': 'new customers',
  'metrics.salesMarketingSpend': 'sales and marketing spend',
  'metrics.grossMarginPct': 'gross margin',
  'metrics.netBurn': 'net burn',
  'pipeline.target': 'round target',
  'pipeline.roundName': 'round name',
};

export const fieldLabel = (section: Section, field: string): string => FIELD_LABELS[`${section}.${field}`] ?? field;

/** A field-level save touched a field that changed since the view loaded it. */
export class FieldConflict extends Error {
  readonly reason = 'changed' as const;
  constructor(
    readonly section: Section,
    readonly field: string,
  ) {
    super(
      `The ${fieldLabel(section, field)} was changed somewhere else (another chat, another window or an edit to the workspace file) after this view loaded it, so this edit was not saved.`,
    );
    this.name = 'FieldConflict';
  }
}

/** True when `base` names every field of `patch`: the save can be checked field by field. */
export function coversFields(patch: Record<string, unknown>, base: Record<string, unknown> | undefined): boolean {
  if (!base) return false;
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every((k) => Object.prototype.hasOwnProperty.call(base, k));
}

/**
 * Checks a field-level save whose section revision is stale (or was not sent): every
 * field in `patch` must still hold the value in `base`. Fields only in `base` are
 * ignored. Throws `FieldConflict` naming the first field that changed. Run it before
 * the patch is applied.
 */
export function checkFieldBases(ws: Workspace, section: Section, patch: Record<string, unknown>, base: Record<string, unknown>): void {
  const saved = ws[section] as unknown as Record<string, unknown>;
  for (const field of Object.keys(patch)) {
    if (canonicalField(section, field, saved[field]) !== canonicalField(section, field, base[field])) {
      throw new FieldConflict(section, field);
    }
  }
}
