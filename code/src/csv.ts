/**
 * CSV import for cap table shareholders.
 *
 * Accepts what people actually have: a spreadsheet export with name / shares
 * columns, or a Carta stockholder export with extra columns. The parser is
 * deliberately forgiving (BOM, CRLF, quoted fields with commas, "$1,000,000"
 * shares, blank lines, `#` comment lines) and reports every row it could not
 * use with its line number, rather than failing silently or dropping data.
 *
 * Wrong guesses are the dangerous kind of bug in a cap table, so the parser
 * never invents shares: a row without a readable number is an error, not a zero.
 */
import type { Holder, HolderKind } from './captable';

export interface HolderCsvImport {
  holders: Holder[];
  /** Rows that were rejected, with their 1-based line numbers. */
  errors: string[];
  /** Rows that were accepted with a caveat (rounded shares, unknown role, duplicate name). */
  warnings: string[];
}

// Carta says "stakeholder" as well as "stockholder" (its exports carry a "Stakeholder ID"
// column next to the name), so both spellings name the holder column. Matching is exact
// after trimming and lower-casing, so "Stakeholder ID" is never taken for the name.
const NAME_HEADERS = [
  'name',
  'stockholder',
  'stockholder name',
  'stakeholder',
  'stakeholder name',
  'shareholder',
  'shareholder name',
  'holder',
  'holder name',
];
const SHARES_HEADERS = ['shares', 'share count', 'number of shares', 'shares held', 'quantity', 'stock'];
const KIND_HEADERS = ['kind', 'role', 'holder kind', 'shareholder kind'];

const KIND_ALIASES: Record<string, HolderKind> = {
  founder: 'founder',
  'co-founder': 'founder',
  cofounder: 'founder',
  'co founder': 'founder',
  investor: 'investor',
  vc: 'investor',
  angel: 'investor',
  employee: 'employee',
  staff: 'employee',
  team: 'employee',
  advisor: 'advisor',
  adviser: 'advisor',
  board: 'advisor',
  other: 'other',
};

export const MAX_IMPORT_ROWS = 1000;
/** The share count bound of the tools' schemas. */
const MAX_SHARES = 1e13;

interface CsvRow {
  cells: string[];
  /** Which cells were written in double quotes. */
  quoted: boolean[];
  /** 1-based line the row starts on. */
  line: number;
}

export type CsvDelimiter = ',' | ';' | '\t';

const DELIMITERS: readonly CsvDelimiter[] = [',', ';', '\t'];
const DELIMITER_NAMES: Record<CsvDelimiter, string> = { ',': 'commas', ';': 'semicolons', '\t': 'tabs' };
/** Rows read to choose the delimiter. */
const SNIFF_ROWS = 50;

export interface DelimiterChoice {
  delimiter: CsvDelimiter;
  /** Set when two delimiters read the file equally well: the import is refused, with a line. */
  error: string | null;
}

/** Cells up to the last non-blank one: "Ann,100,," has two fields. */
const width = (row: CsvRow): number => {
  let n = row.cells.length;
  while (n > 0 && row.cells[n - 1]!.trim() === '') n -= 1;
  return n;
};

/**
 * The delimiter, from up to 50 rows with content (Excel writes `;` where the comma is the
 * decimal mark, and spreadsheets copy as tab-separated text). In order:
 *
 * 1. A header row that names a name and a shares column under exactly one delimiter decides.
 * 2. Otherwise the delimiter that splits every row; if several do, the one whose rows all have
 *    the same number of fields.
 * 3. If none splits every row, the one that splits the first row, when only one does; else
 *    the one that splits the most rows.
 * 4. A tie left after that goes to the delimiter with more rows that read as a name without
 *    another delimiter in it and a positive share count; a tie there is refused with the line.
 *
 * Round 4 read only the first row (a tab, else a semicolon, else a comma), so a comma file
 * whose first row had an unquoted `;` was split on semicolons.
 */
export function detectDelimiter(text: string): DelimiterChoice {
  const reads = DELIMITERS.map((d) => ({ d, rows: sampleRows(tokenize(text, d).rows) }));
  const pickOf = (d: CsvDelimiter): DelimiterChoice => ({ delimiter: d, error: null });
  type Read = (typeof reads)[number];

  const isHeader = (row: CsvRow | undefined): boolean => {
    const cells = (row?.cells ?? []).map(squash);
    return cells.some((c) => NAME_HEADERS.includes(c)) && cells.some((c) => SHARES_HEADERS.includes(c));
  };
  const byHeader = reads.filter((r) => isHeader(r.rows[0]));
  if (byHeader.length === 1) return pickOf(byHeader[0]!.d);

  const splitting = reads.filter((r) => r.rows.some((row) => width(row) >= 2));
  if (splitting.length === 0) return pickOf(','); // One column: the row errors say what is missing.
  if (splitting.length === 1) return pickOf(splitting[0]!.d);

  let tied: Read[];
  const all = splitting.filter((r) => r.rows.every((row) => width(row) >= 2));
  if (all.length === 1) return pickOf(all[0]!.d);
  if (all.length > 1) {
    const consistent = all.filter((r) => new Set(r.rows.map(width)).size === 1);
    if (consistent.length === 1) return pickOf(consistent[0]!.d);
    tied = consistent.length > 1 ? consistent : all;
  } else {
    const first = splitting.filter((r) => r.rows[0] && width(r.rows[0]) >= 2);
    if (first.length === 1) return pickOf(first[0]!.d);
    const count = (r: Read): number => r.rows.filter((row) => width(row) >= 2).length;
    const most = Math.max(...splitting.map(count));
    tied = splitting.filter((r) => count(r) === most);
    if (tied.length === 1) return pickOf(tied[0]!.d);
  }

  // A plausible row: a share count (one that reads two ways counts: its row gets its own
  // error), and a name that is quoted or shows no sign of a missed delimiter. A comma read of
  // a semicolon or tab file leaves one in the name ("Ann;1"); commas in names are common
  // ("Zoë, Inc."), so only a comma read counts a `;` or a tab, and only a semicolon read a tab.
  const STRAY: Record<CsvDelimiter, RegExp> = { ',': /[;\t"]/, ';': /[\t"]/, '\t': /"/ };
  const plausible = (r: Read): number =>
    r.rows.filter((row) => {
      const name = row.cells[0] ?? '';
      const shares = parseShares(row.cells[1] ?? '', r.d);
      return (
        width(row) >= 2 &&
        (row.quoted[0] || !STRAY[r.d].test(name)) &&
        !(!row.quoted[1] && (row.cells[1] ?? '').includes('"')) &&
        shares !== null &&
        (typeof shares === 'object' || shares > 0)
      );
    }).length;
  const best = Math.max(...tied.map(plausible));
  const winners = tied.filter((r) => plausible(r) === best);
  if (best > 0 && winners.length === 1) return pickOf(winners[0]!.d);

  // Refuse, naming the first line the tied delimiters both split.
  const lines = (r: Read): number[] => r.rows.filter((row) => width(row) >= 2).map((row) => row.line);
  const [a, b] = winners as [Read, Read];
  const inB = new Set(lines(b));
  const line = lines(a).find((l) => inB.has(l)) ?? Math.min(lines(a)[0] ?? 1, lines(b)[0] ?? 1);
  return {
    delimiter: a.d,
    error: `Line ${line}: can't tell whether this file is separated by ${DELIMITER_NAMES[a.d]} or ${DELIMITER_NAMES[b.d]}, so nothing was imported. Add a header row with "Name" and "Shares" columns, or put names that contain a comma, semicolon or tab in double quotes.`,
  };
}

/** Rows with content for delimiter detection: not blank, not only delimiters or quotes, not a `#` line. */
function sampleRows(rows: CsvRow[]): CsvRow[] {
  return rows
    .filter((row) => /[\p{L}\p{N}]/u.test(row.cells.join('')) && !(row.cells.length === 1 && row.cells[0]!.trim().startsWith('#')))
    .slice(0, SNIFF_ROWS);
}

/** The delimiter `detectDelimiter` chooses (when the file is ambiguous, the first of the tied ones). */
export function sniffDelimiter(text: string): CsvDelimiter {
  return detectDelimiter(text).delimiter;
}

/** Splits CSV text into rows. Handles quotes, escaped quotes, CRLF and newlines inside quoted fields. */
function tokenize(text: string, delimiter: CsvDelimiter = ','): { rows: CsvRow[]; error: string | null } {
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let quotedCells: boolean[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false;
  /** Text after a quoted field's closing quote (`"Ann";1` read on commas): not cleanly quoted. */
  let trailing = false;
  let line = 1;
  /** Line where the open quoted field started, for the error when it never closes. */
  let quoteLine = 1;
  let rowStartLine = 1;
  /** At the first character of a row (nothing of it read yet). */
  let atRowStart = true;
  /** A row with any non-blank cell has been read: comment banners end there. */
  let seenContent = false;

  // A tab delimiter is not white space to trim around a cell.
  const trimCell = (s: string): string => (delimiter === '\t' ? s.replace(/^ +| +$/g, '') : s.trim());
  const endField = (): void => {
    cells.push(quoted ? field : trimCell(field));
    quotedCells.push(quoted && !trailing);
    field = '';
    quoted = false;
    trailing = false;
  };
  const endRow = (): void => {
    endField();
    if (cells.some((cell) => cell.trim() !== '')) seenContent = true;
    rows.push({ cells, quoted: quotedCells, line: rowStartLine });
    cells = [];
    quotedCells = [];
    atRowStart = true;
  };

  for (let i = 0; i < text.length; i += 1) {
    // A `#` line before the first real row is a banner ("# Exported from Carta, 2026-12-01"):
    // skip it whole, so a comma or a quote in it cannot split it into cells or open a quoted
    // field. Later rows are data, even when a name starts with "#" ("#1 Fund,500").
    if (atRowStart && !seenContent) {
      let j = i;
      while (text[j] === ' ' || text[j] === '\t') j += 1;
      if (text[j] === '#') {
        while (j < text.length && text[j] !== '\n' && text[j] !== '\r') j += 1;
        i = j - 1;
        atRowStart = false;
        continue;
      }
    }
    atRowStart = false;
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line += 1;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      inQuotes = true;
      quoteLine = line;
      quoted = true;
      field = '';
    } else if (ch === delimiter) {
      endField();
    } else if (ch === '\n') {
      endRow();
      line += 1;
      rowStartLine = line;
    } else if (ch === '\r') {
      if (text[i + 1] !== '\n') {
        endRow();
        line += 1;
        rowStartLine = line;
      }
      // CRLF: the \n branch ends the row and advances the line once.
    } else {
      if (quoted && ch.trim() !== '') trailing = true;
      field += ch;
    }
  }
  if (inQuotes) {
    // Everything after the opening quote was swallowed into one field: say where, and that
    // nothing from that line on was read (the rows before it still are).
    const last = /\n$/.test(text) ? line - 1 : line;
    const lines = last > quoteLine ? `lines ${quoteLine} to ${last} were` : `line ${quoteLine} was`;
    return { rows, error: `Line ${quoteLine}: unterminated quoted field (a " that never closes), so ${lines} not imported.` };
  }
  if (field !== '' || cells.length > 0) endRow();
  return { rows, error: null };
}

const squash = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Thousands groups must be real groups: "1,000,000", "1 000 000" (any width of space) or
 * the Indian "10,00,000". Anything else with a separator ("1,5", "12 34") is refused rather
 * than read as 15 or 1234, and so are the hex, binary and octal literals Number() accepts.
 */
const PLAIN_NUMBER = /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const GROUPED_NUMBER = /^\+?(?:\d{1,3}(?:,\d{3})+|\d{1,3}(?:\s\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d*)?$/;
/** Groups no locale reads as a decimal: "1.234.567" (two or more dot groups) and Swiss "1'234'567". */
const OTHER_GROUPED = /^\+?(?:\d{1,3}(?:\.\d{3}){2,}|\d{1,3}(?:['’]\d{3})+(?:\.\d*)?)$/;
/**
 * One separator and three digits after it: "12.500" is 12,500 shares in Germany and 12.5 in
 * the US. Read as 12.5 it was rounded to 13 with only a warning, and "10.000" was read as 10
 * with none. A comma is the same question in a semicolon file, where it is the decimal mark;
 * in a comma or tab file a comma group is thousands ("1,500" from a US export).
 */
const AMBIGUOUS_DOT = /^\+?[1-9]\d{0,2}\.\d{3}$/;
const AMBIGUOUS_COMMA = /^\+?[1-9]\d{0,2},\d{3}$/;

type SharesRead = number | null | { ambiguous: string };

function parseShares(raw: string, delimiter: CsvDelimiter = ','): SharesRead {
  const cleaned = raw.trim().replace(/^[$€£¥₹]\s*/, '').replace(/\s*\$$/, '');
  if (cleaned === '') return null;
  if (AMBIGUOUS_DOT.test(cleaned) || (delimiter === ';' && AMBIGUOUS_COMMA.test(cleaned))) {
    return { ambiguous: cleaned.replace(/^\+/, '') };
  }
  let digits: string;
  if (PLAIN_NUMBER.test(cleaned)) digits = cleaned;
  else if (GROUPED_NUMBER.test(cleaned)) digits = cleaned.replace(/[,\s]/g, '');
  else if (OTHER_GROUPED.test(cleaned)) digits = cleaned.includes('.') && !/['’]/.test(cleaned) ? cleaned.replace(/\./g, '') : cleaned.replace(/['’]/g, '');
  else return null;
  const value = Number(digits);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * A share count read from a cell, in words a founder reads without decoding an exponent:
 * grouped digits ("100,000,000,000,000,000,000", "1,234.5"), "a 31-digit number" from 10^21,
 * and "under 0.000001" for a speck that `String()` would print as "1e-7".
 */
function readCount(n: number): string {
  if (n >= 1e21) return `a ${Math.floor(Math.log10(n)) + 1}-digit number`;
  if (n > 0 && n < 1e-6) return 'under 0.000001';
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

export function parseHoldersCsv(text: string, options: { maxRows?: number } = {}): HolderCsvImport {
  const maxRows = options.maxRows ?? MAX_IMPORT_ROWS;
  const result: HolderCsvImport = { holders: [], errors: [], warnings: [] };

  const source = text.replace(/^﻿/, '');
  const choice = detectDelimiter(source);
  if (choice.error) {
    result.errors.push(choice.error);
    return result;
  }
  const delimiter = choice.delimiter;
  const { rows, error } = tokenize(source, delimiter);
  if (error) result.errors.push(error);

  // Blank rows and `#` comment lines never reach the parser.
  const usable = rows.filter(
    (row) =>
      !row.cells.every((cell) => cell.trim() === '') &&
      !(row.cells.length === 1 && row.cells[0].startsWith('#')),
  );
  if (usable.length === 0) {
    if (result.errors.length === 0) result.errors.push('The CSV has no rows.');
    return result;
  }

  const header = usable[0]!.cells.map(squash);
  const find = (names: string[]): number => header.findIndex((h) => names.includes(h));
  const nameCol = find(NAME_HEADERS);
  const sharesCol = find(SHARES_HEADERS);
  const kindCol = find(KIND_HEADERS);
  const hasHeader = nameCol >= 0 && sharesCol >= 0;

  if (!hasHeader && nameCol >= 0 && sharesCol < 0) {
    result.errors.push('Found a name column but no shares column. Expected headers like "Name" and "Shares".');
    return result;
  }

  const body = hasHeader ? usable.slice(1) : usable;
  const nameIndex = hasHeader ? nameCol : 0;
  const sharesIndex = hasHeader ? sharesCol : 1;
  const kindIndex = hasHeader ? kindCol : 2;

  if (body.length === 0) {
    result.errors.push('The CSV has a header but no shareholder rows.');
    return result;
  }

  const seen = new Map<string, number>();
  for (const row of body) {
    const where = `Line ${row.line}`;
    if (result.holders.length >= maxRows) {
      result.errors.push(`Stopped at ${maxRows} shareholders; the rest of the file was not imported.`);
      break;
    }
    const name = unguardCsvFormula((row.cells[nameIndex] ?? '').trim(), row.quoted[nameIndex] === true);
    if (!name) {
      result.errors.push(`${where}: missing a name.`);
      continue;
    }
    if (name.length > 80) {
      result.errors.push(`${where}: the name is longer than 80 characters.`);
      continue;
    }
    const read = parseShares(row.cells[sharesIndex] ?? '', delimiter);
    if (read !== null && typeof read === 'object') {
      const [whole, part] = read.ambiguous.split(/[.,]/) as [string, string];
      result.errors.push(
        `${where}: "${name}" has an ambiguous share count ("${read.ambiguous}"): it could mean ${Number(`${whole}.${part}`)} or ${Number(`${whole}${part}`).toLocaleString('en-US')}. Write the whole number without separators, for example ${whole}${part}.`,
      );
      continue;
    }
    const shares = read;
    if (shares === null) {
      result.errors.push(`${where}: "${name}" has no readable share count ("${row.cells[sharesIndex] ?? ''}").`);
      continue;
    }
    if (shares > MAX_SHARES) {
      // The tools' schemas stop at 10^13 shares; an import went past them ("1e20" was saved).
      // The cell is quoted as typed, with what it reads as: "1e20" alone did not say why.
      result.errors.push(
        `${where}: "${name}" has too many shares: "${(row.cells[sharesIndex] ?? '').trim()}" reads as ${readCount(shares)}. The most a holder can have is 10,000,000,000,000 (10 trillion).`,
      );
      continue;
    }
    if (shares === 0) {
      result.warnings.push(`${where}: skipped "${name}" with 0 shares.`);
      continue;
    }
    let rounded = shares;
    if (!Number.isInteger(shares)) {
      rounded = Math.round(shares);
      // Below half a share is no share: kept, it read as a holder with 0 shares (call 9).
      if (rounded === 0) {
        result.warnings.push(`${where}: skipped "${name}" with ${readCount(shares)} shares, which rounds to 0.`);
        continue;
      }
      result.warnings.push(`${where}: rounded ${name}'s ${readCount(shares)} shares to ${readCount(rounded)}.`);
    }
    const key = name.toLowerCase();
    const firstLine = seen.get(key);
    if (firstLine !== undefined) {
      result.warnings.push(`${where}: "${name}" also appears on line ${firstLine}; both rows were kept.`);
    } else {
      seen.set(key, row.line);
    }
    let kind: HolderKind = 'other';
    const rawKind = unguardCsvFormula((row.cells[kindIndex] ?? '').trim(), row.quoted[kindIndex] === true);
    if (rawKind) {
      // Own keys only: a role named "constructor" or "__proto__" is an unknown role, not a member of Object.prototype.
      const role = squash(rawKind);
      const mapped = Object.prototype.hasOwnProperty.call(KIND_ALIASES, role) ? KIND_ALIASES[role] : undefined;
      if (mapped) kind = mapped;
      else result.warnings.push(`${where}: unknown role "${rawKind}", used "other".`);
    }
    result.holders.push({ name, kind, shares: rounded });
  }

  if (result.holders.length === 0 && result.errors.length === 0) {
    result.errors.push('No shareholders could be read from this CSV.');
  }
  return result;
}

// ---------------------------------------------------------------------------
// Shared with other imports (financials.ts): rows and money amounts
// ---------------------------------------------------------------------------

/** One row of a CSV file as `tokenize` reads it: the cells and the 1-based line it starts on. */
export interface CsvLine {
  cells: string[];
  /** Which cells were written in double quotes (the cap table CSV import uses it to undo the formula guard). */
  quoted: boolean[];
  line: number;
}

/** The characters a spreadsheet reads as the start of a formula (OWASP CSV injection: `=`, `+`, `-`, `@`, tab, CR). */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/**
 * A cell text made safe for a spreadsheet: one that starts with a formula lead gets a single quote in front
 * (spreadsheets then show it as text instead of running it). Paired with `unguardCsvFormula` on import.
 */
export function guardCsvFormula(value: string): string {
  return FORMULA_LEAD.test(value) ? `'${value}` : value;
}

/**
 * The reverse of `guardCsvFormula`: a quoted cell that is a single quote then a formula lead (what `csvQuoteCell`
 * writes) gives back the text. A quoted name that merely starts with an apostrophe is left as written.
 */
export function unguardCsvFormula(value: string, quoted = false): string {
  return quoted && value.length > 1 && value[0] === "'" && FORMULA_LEAD.test(value.slice(1)) ? value.slice(1) : value;
}

/** Reads CSV text into rows with the same tokenizer the cap table import uses (quotes, CRLF, `#` banners). */
export function readCsvRows(text: string, delimiter: CsvDelimiter): { rows: CsvLine[]; error: string | null } {
  const { rows, error } = tokenize(text.replace(/^\uFEFF/, ''), delimiter);
  return { rows: rows.map((r) => ({ cells: r.cells, quoted: r.quoted, line: r.line })), error };
}

/** The decimal mark of a money amount: "." (1,234.56) or "," (1.234,56). */
export type DecimalMark = '.' | ',';

/** What one cell says about the file's decimal mark, when it says anything. */
export function decimalEvidence(raw: string): DecimalMark | null {
  const s = stripMoney(raw);
  if (s === null) return null;
  const dot = s.lastIndexOf('.');
  const comma = s.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) return dot > comma ? '.' : ',';
  const one = dot >= 0 ? '.' : comma >= 0 ? ',' : null;
  if (!one) return null;
  const parts = s.split(one);
  // Several of the same mark are groups ("1.234.567"): that mark is not the decimal.
  if (parts.length > 2) return null;
  // One mark with exactly three digits after it ("1.234", "1,234") reads both ways: no evidence.
  return parts[1]!.replace(/\s/g, '').length === 3 ? null : one;
}

/** The cell without currency signs or codes, white space, plus signs or the sign of a negative: null if it is not a number shape. */
function stripMoney(raw: string): string | null {
  let s = raw.trim().replace(/[\u00a0\u202f]/g, ' ');
  if (s === '') return null;
  s = s.replace(/^\(|\)$/g, '').replace(/^[-\u2212+]|[-\u2212]$/g, '').trim();
  s = s.replace(/^(?:[A-Z]{3}|US\$|A\$|C\$|NZ\$|S\$|HK\$|R\$|[$€£¥₹])\s*/, '').replace(/\s*(?:[A-Z]{3}|[$€£¥₹]|kr)$/, '');
  s = s.replace(/^[-\u2212]/, '').trim();
  return /^[\d.,'’\s]+$/.test(s) && /\d/.test(s) ? s : null;
}

/** A money amount read from a cell: the value, blank (null), or why it cannot be read. */
export type AmountRead = { value: number } | null | { error: string };

/**
 * A money amount as accounting tools and spreadsheets export it: "$1,234.56", "(1,234.56)" and "-1,234.56"
 * for negatives, "1.234,56" and "1 234,56" where the comma is the decimal mark, "1'234.50" (Swiss), a
 * currency sign or code before or after. Thousands groups must be real groups (the cap table import's rules).
 * `decimal` is the file's decimal mark when it is known; a cell that reads two ways without it ("1.234" or
 * "1,234" in a semicolon file) is refused, never guessed. A comma group in a comma or tab file is thousands,
 * as in the cap table import.
 */
export function parseAmount(raw: string, decimal: DecimalMark | null, delimiter: CsvDelimiter = ','): AmountRead {
  const text = raw.trim();
  if (text === '' || /^[-\u2013\u2014]$/.test(text)) return null;
  const negative = /^\(.*\)$/.test(text) || /^[-\u2212]|[-\u2212]$/.test(text.replace(/^\(|\)$/g, '').trim()) || /^(?:[A-Z]{3}|[$€£¥₹])\s*[-\u2212]/.test(text);
  const s = stripMoney(text);
  if (s === null) return { error: `"${text}" is not an amount` };
  let mark = decimal;
  if (!mark) {
    const evidence = decimalEvidence(s);
    if (evidence) mark = evidence;
    else if (/^\d{1,3}[.,]\d{3}$/.test(s.replace(/\s/g, ''))) {
      const sep = s.includes('.') ? '.' : ',';
      if (sep === ',' && delimiter !== ';') mark = '.';
      else {
        const [whole, part] = s.split(sep) as [string, string];
        return { error: `"${text}" could mean ${whole}.${part} or ${whole}${part}: the file does not show which mark is the decimal. Choose the decimal mark and import again` };
      }
    } else mark = '.';
  }
  // In the dot convention the cap table rules apply as they are; a comma-decimal amount is swapped into it.
  let digits = mark === ',' ? s.replace(/[.,]/g, (c) => (c === ',' ? '.' : ',')) : s;
  digits = digits.replace(/\s+/g, ' ');
  let plain: string;
  if (PLAIN_NUMBER.test(digits)) plain = digits;
  else if (GROUPED_NUMBER.test(digits)) plain = digits.replace(/[,\s]/g, '');
  else if (/^\d{1,3}(?:['’]\d{3})+(?:\.\d*)?$/.test(digits)) plain = digits.replace(/['’]/g, '');
  else if (mark === '.' && /^\d{1,3}(?:\.\d{3}){2,}$/.test(digits)) plain = digits.replace(/\./g, '');
  else return { error: `"${text}" is not an amount with ${mark === ',' ? 'a decimal comma' : 'a decimal point'} and thousands groups` };
  const value = Number(plain);
  if (!Number.isFinite(value)) return { error: `"${text}" is not an amount` };
  return { value: negative && value !== 0 ? -value : value };
}
