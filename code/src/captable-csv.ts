/**
 * Cap table CSV export and round-trip import (2026-12-23, round 30).
 *
 * `exportCapTableCsv` writes the holders CSV: one fixed header row and stable column order, then a `holder` row
 * per shareholder (id, name, kind, shares) and an `optionGrant` row per option grant (id, holder, kind, shares,
 * strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound). Names are quoted the standard CSV way
 * (commas, quotes, newlines, leading or trailing spaces). The CSV does not carry preferred terms, pro rata rights,
 * SAFEs, notes, the option pool, the priced round, later rounds or offers: use OCF (`exportOcf`) for the whole cap
 * table.
 *
 * `parseCapTableCsv` is the strict reverse: every column name must be one of the documented ones, every row must be
 * a valid `holder` or `optionGrant` row, and any problem is reported with its 1-based line number. On any error
 * nothing is returned (`ok: false`, empty lists) so a caller cannot save half a cap table. It forgives what is not
 * data: a UTF-8 BOM, CRLF line endings, blank lines (including trailing ones), the known columns in another order
 * and optional columns left out.
 *
 * Pure and dependency-free: the server tools, `fk_import_holders` and the view all use these functions.
 */
import {
  DATE_MAX,
  DATE_MIN,
  HOLDER_KINDS,
  MAX_OPTION_GRANTS,
  dayNumber,
  plausibleDate,
  type Holder,
  type HolderKind,
  type OptionGrant,
} from './captable';
import { guardCsvFormula, readCsvRows, unguardCsvFormula } from './csv';

/** The header row, in its stable order. Documented in README.md. */
export const CAPTABLE_CSV_COLUMNS = [
  'type',
  'id',
  'name',
  'kind',
  'shares',
  'holder',
  'strikePrice',
  'exercised',
  'grantDate',
  'totalMonths',
  'cliffMonths',
  'afterRound',
] as const;
export type CapTableCsvColumn = (typeof CAPTABLE_CSV_COLUMNS)[number];
export const CAPTABLE_CSV_HEADER = CAPTABLE_CSV_COLUMNS.join(',');

/** The bounds of one CSV import, the same as the tools' cap table limits. */
export const MAX_CAPTABLE_CSV_HOLDERS = 1000;
export const MAX_CAPTABLE_CSV_GRANTS = MAX_OPTION_GRANTS;
export const MAX_CAPTABLE_CSV_CHARS = 1_000_000;

const MAX_SHARES = 1e13;
const MAX_PRICE = 1e12;
const MAX_ID = 60;
const MAX_NAME = 80;

export interface CapTableCsvState {
  holders?: readonly Holder[];
  optionGrants?: readonly OptionGrant[];
}

/** A workspace-like object (`{ company, capTable }`) or the cap table state itself (`{ holders, optionGrants }`). */
export type CapTableCsvSource = { company?: { name?: string }; capTable?: CapTableCsvState } | CapTableCsvState;

export interface CapTableCsvExport {
  /** The CSV text: header, holders, option grants (empty rows included as none). */
  text: string;
  /** e.g. "acme-robotics-2026-12-23.cap-table.csv". */
  fileName: string;
  counts: { holders: number; optionGrants: number; shares: number; options: number };
}

export interface CapTableCsvImport {
  ok: boolean;
  /** 1-based line of every problem, e.g. `Line 3: shares "abc" is not a whole number.` Empty when ok. */
  errors: string[];
  holders: Holder[];
  optionGrants: OptionGrant[];
}

/**
 * A CSV cell: guarded against spreadsheet formula injection (`=`, `+`, `-`, `@`, tab or CR at the start get a
 * leading single quote, always in double quotes so the import can tell), and quoted when it contains a comma,
 * quote, CR or LF, or has leading or trailing white space. Shared with `exportFinancialsCsv` so every export
 * quotes the same way; `parseCapTableCsv` and `parseHoldersCsv` take the guard off again.
 */
export const csvQuoteCell = (value: string): string => {
  const guarded = guardCsvFormula(value);
  return guarded !== value || /^[\s]|[\s]$|[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
};
const quoteCell = csvQuoteCell;

const numberText = (n: unknown): string => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '0');

const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * The cap table as CSV: holders rows, then option grant rows, under the fixed header. Read-only and pure. An
 * absent holder kind is written `other`; an absent grant kind, exercised 0, afterRound false and absent vesting
 * cells are written blank (or 0 for exercised), so the CSV reads back to the same rows.
 */
export function exportCapTableCsv(source: CapTableCsvSource, options: { asOf?: string } = {}): CapTableCsvExport {
  const wrapped = 'capTable' in source && source.capTable !== undefined ? (source as { capTable: CapTableCsvState }) : null;
  const cap: CapTableCsvState = wrapped ? wrapped.capTable! : (source as CapTableCsvState);
  const holders = Array.isArray(cap.holders) ? cap.holders : [];
  const grants = Array.isArray(cap.optionGrants) ? cap.optionGrants : [];
  const asOf = options.asOf && dayNumber(options.asOf) !== null ? options.asOf : todayLocal();
  const name = wrapped && 'company' in source ? source.company?.name : undefined;
  const company = typeof name === 'string' && name.trim() ? name.trim() : 'Company';
  const lines: string[] = [CAPTABLE_CSV_HEADER];
  let shares = 0;
  let opts = 0;
  for (const h of holders) {
    const n = Number(h.shares) || 0;
    shares += n;
    lines.push(
      ['holder', quoteCell(String(h.id ?? '')), quoteCell(String(h.name ?? '')), quoteCell(h.kind ?? 'other'), numberText(n), '', '', '', '', '', '', ''].join(','),
    );
  }
  for (const g of grants) {
    const n = Number(g.shares) || 0;
    opts += n;
    lines.push(
      [
        'optionGrant',
        quoteCell(String(g.id ?? '')),
        '',
        quoteCell(g.kind ?? ''),
        numberText(n),
        quoteCell(String(g.holder ?? '')),
        numberText(g.strikePrice),
        numberText(g.exercised ?? 0),
        quoteCell(g.grantDate ?? ''),
        g.totalMonths ? numberText(g.totalMonths) : '',
        g.cliffMonths ? numberText(g.cliffMonths) : '',
        g.afterRound === true ? 'true' : '',
      ].join(','),
    );
  }
  return {
    text: `${lines.join('\n')}\n`,
    fileName: `${slug(company)}-${asOf}.cap-table.csv`,
    counts: { holders: holders.length, optionGrants: grants.length, shares, options: opts },
  };
}

/** A row of cells up to its last non-blank one (`Ann,100,,` has two fields). */
function trimTrailingBlank(cells: string[]): string[] {
  const out = [...cells];
  while (out.length > 0 && out[out.length - 1]!.trim() === '') out.pop();
  return out;
}

/** Whether `text` starts with the round-trip header (a `type` column, `shares`, and at least one grant column). */
export function isCapTableCsv(text: string): boolean {
  const { rows } = readCsvRows(text, ',');
  const header = rows.find((r) => r.cells.some((c) => c.trim() !== ''));
  if (!header) return false;
  const cols = new Set(header.cells.map((c) => c.trim().toLowerCase()));
  if (!cols.has('type') || !cols.has('shares')) return false;
  return ['holder', 'strikeprice', 'exercised', 'grantdate', 'totalmonths', 'cliffmonths', 'afterround'].some((c) => cols.has(c));
}

/**
 * Reads a holders CSV back into holders and option grants. Strict: unknown, duplicate or missing headers, a bad
 * number, date, kind, type or vesting combination, too many rows or too many fields all fail with the line number,
 * and then `ok` is false with empty lists (the caller saves nothing).
 */
export function parseCapTableCsv(text: string): CapTableCsvImport {
  const fail = (errors: string[]): CapTableCsvImport => ({ ok: false, errors, holders: [], optionGrants: [] });
  if (typeof text !== 'string') return fail(['Line 1: the CSV has no header row.']);
  const { rows, error } = readCsvRows(text, ',');
  if (error) return fail([error]);
  const content = rows.filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (content.length === 0) return fail(['Line 1: the CSV has no header row.']);

  const headerRow = content[0]!;
  const headerCells = trimTrailingBlank(headerRow.cells);
  const errors: string[] = [];
  const headerLine = headerRow.line;
  const columns = CAPTABLE_CSV_COLUMNS.join(', ');
  const at: Partial<Record<CapTableCsvColumn, number>> = {};
  for (const [i, raw] of headerCells.entries()) {
    const key = raw.trim().toLowerCase();
    if (key === '') {
      errors.push(`Line ${headerLine}: the header has an empty column name.`);
      continue;
    }
    const col = CAPTABLE_CSV_COLUMNS.find((c) => c.toLowerCase() === key);
    if (!col) {
      errors.push(`Line ${headerLine}: unknown column "${raw.trim()}". The columns are: ${columns}.`);
      continue;
    }
    if (at[col] !== undefined) {
      errors.push(`Line ${headerLine}: the column "${col}" appears twice.`);
      continue;
    }
    at[col] = i;
  }
  if (at.type === undefined) errors.push(`Line ${headerLine}: the header needs a "type" column (holder or optionGrant). The columns are: ${columns}.`);
  if (at.shares === undefined) errors.push(`Line ${headerLine}: the header needs a "shares" column. The columns are: ${columns}.`);
  if (errors.length > 0) return fail(errors);
  const headerWidth = headerCells.length;

  const holders: Holder[] = [];
  const optionGrants: OptionGrant[] = [];
  const holderIds = new Map<string, number>();
  const grantIds = new Map<string, number>();
  let stopped = false;

  for (const row of content.slice(1)) {
    if (stopped) break;
    const line = row.line;
    const rawCells = row.cells;
    const cells = trimTrailingBlank(rawCells);
    if (cells.length > headerWidth) {
      errors.push(`Line ${line}: the row has ${cells.length} fields; the header has ${headerWidth}.`);
      continue;
    }
    const cell = (col: CapTableCsvColumn): string => {
      const i = at[col];
      // The export's formula guard (`'` then `=`/`+`/`-`/`@`/tab/CR, quoted) comes off here.
      return i === undefined ? '' : unguardCsvFormula(rawCells[i] ?? '', row.quoted[i] === true);
    };
    const rowErrors: string[] = [];
    const bad = (message: string): void => void rowErrors.push(`Line ${line}: ${message}`);
    const rowType = cell('type').trim().toLowerCase();
    const isHolder = rowType === 'holder';
    const isGrant = rowType === 'optiongrant' || rowType === 'option_grant' || rowType === 'option grant';
    if (!isHolder && !isGrant) {
      errors.push(
        cell('type').trim() === ''
          ? `Line ${line}: the type is missing; use "holder" or "optionGrant".`
          : `Line ${line}: type "${cell('type').trim()}" is not "holder" or "optionGrant".`,
      );
      continue;
    }

    // A whole number from `min` to `max` (shares, exercised).
    const whole = (raw: string, what: string, min: number, max: number): number | null => {
      const s = raw.trim();
      if (s === '') {
        bad(`${what} is required.`);
        return null;
      }
      if (/^-\d+$/.test(s)) {
        bad(`${what} (${s}) cannot be negative.`);
        return null;
      }
      if (!/^\d+$/.test(s)) {
        bad(`${what} "${s}" is not a whole number.`);
        return null;
      }
      const n = Number(s);
      if (!Number.isSafeInteger(n) || n > max) {
        bad(`${what} (${s}) cannot be more than ${max.toLocaleString('en-US')}.`);
        return null;
      }
      if (n < min) {
        bad(`${what} (${s}) must be at least ${min}.`);
        return null;
      }
      return n;
    };
    // A whole number of months: blank = no vesting / no cliff; 0 to 600.
    const months = (raw: string, what: string): number | null => {
      const s = raw.trim();
      if (s === '') return null;
      if (!/^\d+$/.test(s) || Number(s) > 600) {
        bad(`${what} must be a whole number of months from 0 to 600.`);
        return null;
      }
      return Number(s);
    };
    const idOf = (raw: string, seen: Map<string, number>, what: string): string | undefined => {
      const id = raw.trim();
      if (id === '') return undefined;
      if (id.length > MAX_ID) {
        bad(`the id is longer than ${MAX_ID} characters.`);
        return undefined;
      }
      const first = seen.get(id);
      if (first !== undefined) {
        bad(`duplicate ${what} id "${id}" (first on line ${first}).`);
        return undefined;
      }
      seen.set(id, line);
      return id;
    };
    const kindOf = (raw: string): HolderKind | 'invalid' | undefined => {
      const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
      if (s === '') return undefined;
      if ((HOLDER_KINDS as readonly string[]).includes(s)) return s as HolderKind;
      bad(`kind "${raw.trim()}" is not one of ${HOLDER_KINDS.join(', ')}.`);
      return 'invalid';
    };

    if (isHolder) {
      const wrong = (['holder', 'strikePrice', 'exercised', 'grantDate', 'totalMonths', 'cliffMonths', 'afterRound'] as const).filter((c) => cell(c).trim() !== '');
      if (wrong.length > 0) bad(`a holder row cannot set ${wrong.join(', ')}.`);
      const id = idOf(cell('id'), holderIds, 'holder');
      const name = cell('name');
      if (name.trim() === '') bad('a holder needs a name.');
      else if (name.length > MAX_NAME) bad(`the name is longer than ${MAX_NAME} characters.`);
      const kind = kindOf(cell('kind'));
      const shares = whole(cell('shares'), 'shares', 0, MAX_SHARES);
      if (rowErrors.length === 0) {
        holders.push({ ...(id !== undefined ? { id } : {}), name, kind: kind === 'invalid' || kind === undefined ? 'other' : kind, shares: shares! });
        if (holders.length > MAX_CAPTABLE_CSV_HOLDERS) {
          errors.push(`Line ${line}: more than ${MAX_CAPTABLE_CSV_HOLDERS} holders; nothing was imported.`);
          stopped = true;
        }
      } else {
        errors.push(...rowErrors);
      }
      continue;
    }

    // An option grant row.
    if (cell('name').trim() !== '') bad("an optionGrant row cannot set name; put the holder's name in holder.");
    const id = idOf(cell('id'), grantIds, 'optionGrant');
    const holder = cell('holder');
    if (holder.trim() === '') bad('an optionGrant needs a holder.');
    else if (holder.length > MAX_NAME) bad(`the holder name is longer than ${MAX_NAME} characters.`);
    const kind = kindOf(cell('kind'));
    const shares = whole(cell('shares'), 'shares', 0, MAX_SHARES);
    if (shares === 0) bad('option grant shares must be more than 0.');
    const priceRaw = cell('strikePrice').trim();
    let strikePrice: number | null = null;
    if (priceRaw === '') bad('strikePrice is required for an optionGrant row.');
    else if (/^-\d*(?:\.\d+)?$/.test(priceRaw)) bad(`strikePrice "${priceRaw}" cannot be negative.`);
    else if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(priceRaw)) bad(`strikePrice "${priceRaw}" is not a number.`);
    else {
      const n = Number(priceRaw);
      if (!Number.isFinite(n)) bad(`strikePrice "${priceRaw}" is not a number.`);
      else if (n > MAX_PRICE) bad(`strikePrice "${priceRaw}" cannot be more than ${MAX_PRICE.toLocaleString('en-US')}.`);
      else strikePrice = n;
    }
    const exercisedRaw = cell('exercised').trim();
    let exercised: number | undefined;
    if (exercisedRaw !== '') {
      const n = whole(exercisedRaw, 'exercised', 0, MAX_SHARES);
      if (n !== null) {
        if (n > 0) exercised = n;
        if (shares !== null && n > shares) bad(`exercised (${n}) cannot be more than shares (${shares}).`);
      }
    }
    const grantDateRaw = cell('grantDate').trim();
    let grantDate: string | undefined;
    if (grantDateRaw !== '') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(grantDateRaw)) bad(`grantDate "${grantDateRaw}" is not a date in YYYY-MM-DD.`);
      else if (dayNumber(grantDateRaw) === null) bad(`grantDate "${grantDateRaw}" is not a calendar date.`);
      else if (!plausibleDate(grantDateRaw)) bad(`grantDate "${grantDateRaw}" is outside ${DATE_MIN} to ${DATE_MAX}.`);
      else grantDate = grantDateRaw;
    }
    const totalRead = months(cell('totalMonths'), 'totalMonths');
    const totalMonths = totalRead !== null && totalRead > 0 ? totalRead : undefined;
    const cliffRead = months(cell('cliffMonths'), 'cliffMonths');
    const cliffMonths = cliffRead !== null && cliffRead > 0 ? cliffRead : undefined;
    if (totalMonths !== undefined && grantDateRaw === '') bad('grantDate is needed when totalMonths is set (the vesting start).');
    if (cliffMonths !== undefined) {
      if (totalMonths === undefined) bad('cliffMonths needs totalMonths (the vesting period).');
      else if (cliffMonths > totalMonths) bad(`cliffMonths (${cliffMonths}) cannot be more than totalMonths (${totalMonths}).`);
    }
    let afterRound: true | undefined;
    const afterRaw = cell('afterRound').trim().toLowerCase();
    if (afterRaw === 'true') afterRound = true;
    else if (afterRaw !== '' && afterRaw !== 'false') bad(`afterRound "${cell('afterRound').trim()}" is not true or false.`);

    if (rowErrors.length === 0) {
      optionGrants.push({
        ...(id !== undefined ? { id } : {}),
        holder,
        shares: shares!,
        strikePrice: strikePrice!,
        ...(exercised !== undefined ? { exercised } : {}),
        ...(kind !== undefined && kind !== 'invalid' ? { kind } : {}),
        ...(afterRound ? { afterRound } : {}),
        ...(grantDate !== undefined ? { grantDate } : {}),
        ...(totalMonths !== undefined ? { totalMonths } : {}),
        ...(cliffMonths !== undefined ? { cliffMonths } : {}),
      });
      if (optionGrants.length > MAX_CAPTABLE_CSV_GRANTS) {
        errors.push(`Line ${line}: more than ${MAX_CAPTABLE_CSV_GRANTS} option grants; nothing was imported.`);
        stopped = true;
      }
    } else {
      errors.push(...rowErrors);
    }
  }

  if (errors.length > 0) return fail(errors);
  return { ok: true, errors: [], holders, optionGrants };
}
