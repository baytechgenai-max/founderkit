/**
 * Import monthly numbers from an accounting tool's export: cash, revenue and costs for the runway, MRR for
 * the metrics, so a founder does not retype them every month.
 *
 * Three shapes are read (docs/ACCURACY.md, "Financials import", says where each layout comes from):
 * - an accounting report exported to CSV: a QuickBooks Online or Xero Profit and Loss (revenue, cost of
 *   sales, operating expenses, other income and expenses, net income) or Balance Sheet (cash: the bank
 *   accounts' total), with one column per month or one total column for one month;
 * - a month-by-row CSV: a month column and any of cash, revenue, costs and MRR.
 *
 * Nothing is guessed. Rows and columns that are not used are listed with the reason; an amount that reads two
 * ways ("1.234" with no other amount showing the decimal mark), a report that covers several months in one
 * column, or a Profit and Loss whose totals do not add up to its net income (a section that was not
 * recognised) is refused with the line. The amounts use the cap table import's tokenizer and number rules
 * (`./csv`): thousands groups, a decimal comma, parentheses and minus signs for negatives, currency signs.
 */
import { decimalEvidence, parseAmount, readCsvRows, type CsvDelimiter, type CsvLine, type DecimalMark } from './csv';
import { fmtMoney } from './format';
import type { RunwayInput } from './runway';
import type { MetricsInput } from './metrics';

export type FinancialsKind = 'profit-and-loss' | 'balance-sheet' | 'monthly';
export type FinancialsSource = 'QuickBooks Online' | 'Xero' | 'accounting tool' | 'spreadsheet';

/** One calendar month's figures, as read. A figure that is absent was not in the file (never 0 by default). */
export interface FinancialMonth {
  /** YYYY-MM. */
  month: string;
  /** Cash in the bank at the end of the month. */
  cash?: number;
  revenue?: number;
  costOfSales?: number;
  operatingExpenses?: number;
  /** All costs, when the file gives one figure (a month-by-row CSV). */
  costs?: number;
  otherIncome?: number;
  otherExpenses?: number;
  netIncome?: number;
  mrr?: number;
  /** Depreciation and amortisation inside the expenses: costs that are not cash. */
  nonCash?: number;
}

export interface FinancialsFile {
  name: string;
  kind: FinancialsKind | null;
  source: FinancialsSource | null;
  months: FinancialMonth[];
  errors: string[];
  warnings: string[];
  /** What was in the file and is not imported, with the reason. */
  notImported: string[];
}

export interface FinancialsImport {
  ok: boolean;
  files: FinancialsFile[];
  /** Every month read, merged across the files, oldest first. */
  months: FinancialMonth[];
  /** The month whose figures are used. */
  month: string | null;
  picked: FinancialMonth | null;
  errors: string[];
  warnings: string[];
  notImported: string[];
}

export interface FinancialsOptions {
  /** Use this month (YYYY-MM) instead of the latest one. */
  month?: string;
  /** The files' decimal mark when it is known; otherwise each file shows it, or an amount that reads two ways is refused. */
  decimal?: DecimalMark;
  /** This calendar month (YYYY-MM): a month still in progress is flagged. */
  currentMonth?: string;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const ym = (y: number, m: number): string => `${y}-${String(m).padStart(2, '0')}`;
const year = (s: string): number => (s.length === 2 ? 2000 + Number(s) : Number(s));
const monthIndex = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** Long form for messages: "Dec 2026". Anything that is not a YYYY-MM month is returned as given (never throws). */
export function monthName(m: string): string {
  const [y, mm] = String(m).split('-');
  const i = Number(mm);
  if (!Number.isInteger(i) || i < 1 || i > 12) return String(m);
  return `${MONTHS[i - 1]!.replace(/^./, (c) => c.toUpperCase())} ${y}`;
}

/** A calendar month YYYY-MM (`opts.month`, `opts.currentMonth`); '' or undefined means not given. */
const MONTH_ARG = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * A column heading or cell as one calendar month: "Jan 2026", "January 2026", "Jan-26" (Xero), "2026-01",
 * "01/2026", "31 Jan 2026" and "Jan 31, 2026" (a balance sheet's date), "1/31/2026" or "31/1/2026" when the
 * day tells which is the month. "1/2/2026" reads two ways and is refused.
 */
export function readMonth(raw: string): string | null | { ambiguous: string } {
  const s = raw.trim().replace(/^(?:as of|as at|at)\s+/i, '').replace(/\s+/g, ' ');
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(s);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? ym(Number(m[1]), Number(m[2])) : null;
  m = /^(\d{1,2})[/.](\d{4})$/.exec(s);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? ym(Number(m[2]), Number(m[1])) : null;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b >= 1 && b <= 12) return ym(Number(m[3]), b);
    if (b > 12 && a >= 1 && a <= 12) return ym(Number(m[3]), a);
    if (a === b && a >= 1 && a <= 12) return ym(Number(m[3]), a);
    return a >= 1 && a <= 12 && b >= 1 && b <= 12 ? { ambiguous: s } : null;
  }
  m = new RegExp(`^(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+)?(${MONTH_NAMES})\\.?(?:\\s+(\\d{1,2})(?:st|nd|rd|th)?,?)?[\\s,'-]+('?\\d{2}|\\d{4})$`, 'i').exec(s);
  if (m) return ym(year(m[4]!.replace("'", '')), monthIndex(m[2]!));
  return null;
}

const squash = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Profit and Loss rows FounderKit reads, by their label (QuickBooks Online and Xero wordings). */
const PL_ROWS: Record<string, keyof FinancialMonth> = {
  'total income': 'revenue',
  'total revenue': 'revenue',
  'total revenues': 'revenue',
  'total trading income': 'revenue',
  'total sales': 'revenue',
  'total operating revenue': 'revenue',
  'total cost of goods sold': 'costOfSales',
  'total cost of sales': 'costOfSales',
  'total less cost of sales': 'costOfSales',
  'total cogs': 'costOfSales',
  'total direct costs': 'costOfSales',
  'total expenses': 'operatingExpenses',
  'total operating expenses': 'operatingExpenses',
  'total less operating expenses': 'operatingExpenses',
  'total overheads': 'operatingExpenses',
  'total other income': 'otherIncome',
  'total plus other income': 'otherIncome',
  'total non-operating income': 'otherIncome',
  'total other expenses': 'otherExpenses',
  'total other expense': 'otherExpenses',
  'total less other expenses': 'otherExpenses',
  'total non-operating expenses': 'otherExpenses',
  'net income': 'netIncome',
  'net income (loss)': 'netIncome',
  'net profit': 'netIncome',
  'net profit (loss)': 'netIncome',
  'net loss': 'netIncome',
  'net earnings': 'netIncome',
};
/** Balance Sheet rows that are the cash in the bank. */
const CASH_ROWS = new Set(['total bank accounts', 'total bank', 'total cash and cash equivalents', 'total cash', 'total cash and bank', 'total cash at bank']);
/** Account rows that are costs but not cash. */
const NON_CASH = /depreciation|amorti[sz]ation/i;

/** A lookup in a plain object table by text from the file: own keys only, never `Object.prototype` members. */
const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);

/** Month-by-row CSV headers. */
const GENERIC: Record<string, 'month' | 'cash' | 'revenue' | 'costs' | 'mrr'> = {
  month: 'month',
  period: 'month',
  date: 'month',
  cash: 'cash',
  'cash balance': 'cash',
  'cash in bank': 'cash',
  'bank balance': 'cash',
  'closing cash': 'cash',
  'ending cash': 'cash',
  revenue: 'revenue',
  'total revenue': 'revenue',
  income: 'revenue',
  sales: 'revenue',
  costs: 'costs',
  'total costs': 'costs',
  expenses: 'costs',
  'total expenses': 'costs',
  spend: 'costs',
  mrr: 'mrr',
  'monthly recurring revenue': 'mrr',
};
/** Month-by-row headers that look importable but are not what they seem. */
const GENERIC_REFUSED: Record<string, string> = {
  burn: 'net burn is costs minus revenue; give revenue and costs as two columns instead',
  'net burn': 'net burn is costs minus revenue; give revenue and costs as two columns instead',
  'gross burn': 'gross burn is not split from other costs; name the column "costs" if it is all your monthly costs',
  arr: 'ARR is not MRR; give MRR (ARR / 12) in an "MRR" column',
  profit: 'profit is revenue minus costs; give revenue and costs as two columns instead',
};

const r2 = (v: number): number => Math.round(v * 100) / 100;

interface Header {
  index: number;
  /** Month columns: cell index to YYYY-MM. */
  months: Map<number, string>;
  generic: Map<number, string> | null;
  score: number;
}

function findHeader(rows: CsvLine[]): Header | null {
  for (let i = 0; i < Math.min(rows.length, 40); i += 1) {
    const cells = rows[i]!.cells;
    const generic = new Map<number, string>();
    cells.forEach((c, k) => {
      const h = squash(c);
      if (own(GENERIC, h) || own(GENERIC_REFUSED, h)) generic.set(k, h);
    });
    const hasMonthCol = [...generic.values()].some((h) => own(GENERIC, h) === 'month');
    if (hasMonthCol && [...generic.values()].some((h) => own(GENERIC, h) && own(GENERIC, h) !== 'month')) {
      return { index: i, months: new Map(), generic, score: generic.size };
    }
    const months = new Map<number, string>();
    let total = false;
    cells.forEach((c, k) => {
      if (k === 0) return;
      const read = readMonth(c);
      if (typeof read === 'string') months.set(k, read);
      if (/^total$/i.test(c.trim())) total = true;
    });
    const first = squash(cells[0] ?? '');
    const labelled = first === '' || /^(?:distribution )?accounts?$|^account name$/.test(first);
    if (labelled && (months.size > 0 || total) && cells.length >= 2) {
      return { index: i, months, generic: null, score: months.size + (total ? 1 : 0) };
    }
  }
  return null;
}

/** The delimiter whose read finds a header with the most recognised cells (a comma when none does). */
function chooseDelimiter(text: string): { delimiter: CsvDelimiter; rows: CsvLine[]; header: Header | null; error: string | null } {
  let best: { delimiter: CsvDelimiter; rows: CsvLine[]; header: Header | null; error: string | null } | null = null;
  for (const d of [',', ';', '\t'] as CsvDelimiter[]) {
    const { rows, error } = readCsvRows(text, d);
    const header = findHeader(rows);
    if (!best || (header && (!best.header || header.score > best.header.score))) best = { delimiter: d, rows, header, error };
  }
  return best!;
}

/** The single month a report's title names: "December 2026", "December 1-31, 2026", "As of December 31, 2026". */
function titleMonth(title: string): { month: string } | { error: string } | null {
  const text = title.replace(/\s+/g, ' ');
  if (/\b(?:year|quarter|\d+ months?)\s+(?:ended|ending)\b/i.test(text)) return { error: 'its title covers more than one month' };
  const re = new RegExp(`\\b(${MONTH_NAMES})\\.?\\b`, 'gi');
  const names = [...text.matchAll(re)].map((m) => monthIndex(m[1]!));
  const years = [...text.matchAll(/\b(\d{4})\b/g)].map((m) => Number(m[1]));
  if (names.length === 0 || years.length === 0) return null;
  if (new Set(names).size > 1 || new Set(years).size > 1) return { error: `its title ("${title.trim()}") covers more than one month` };
  return { month: ym(years[0]!, names[0]!) };
}

function emptyFile(name: string): FinancialsFile {
  return { name, kind: null, source: null, months: [], errors: [], warnings: [], notImported: [] };
}

/** The file's decimal mark from every amount in it, unless given; a file that uses both is refused. */
function fileDecimal(rows: CsvLine[], from: number, skip: (col: number) => boolean, given: DecimalMark | undefined): { mark: DecimalMark | null; error: string | null } {
  if (given) return { mark: given, error: null };
  const seen = new Map<DecimalMark, string>();
  for (const row of rows.slice(from)) {
    row.cells.forEach((c, k) => {
      if (skip(k)) return;
      const e = decimalEvidence(c);
      if (e && !seen.has(e)) seen.set(e, `line ${row.line} ("${c.trim()}")`);
    });
  }
  if (seen.size > 1) {
    return { mark: null, error: `The file writes amounts with a decimal point (${seen.get('.')}) and with a decimal comma (${seen.get(',')}), so nothing was imported from it. Export it again with one number format.` };
  }
  return { mark: [...seen.keys()][0] ?? null, error: null };
}

function readReport(name: string, rows: CsvLine[], header: Header, delimiter: CsvDelimiter, opts: FinancialsOptions): FinancialsFile {
  const out = emptyFile(name);
  const title = rows.slice(0, header.index).map((r) => r.cells.filter((c) => c.trim()).join(' ')).join(' \n ');
  const body = rows.slice(header.index + 1);
  const labels = body.map((r) => squash(r.cells[0] ?? ''));
  const all = `${title}\n${labels.join('\n')}\n${squash(rows[header.index]!.cells[0] ?? '')}`.toLowerCase();
  if (/profit\s*(?:and|&)\s*loss|income statement|\bp&l\b/.test(all)) out.kind = 'profit-and-loss';
  else if (/balance sheet/.test(all)) out.kind = 'balance-sheet';
  else if (labels.some((l) => CASH_ROWS.has(l))) out.kind = 'balance-sheet';
  else if (labels.some((l) => own(PL_ROWS, l) !== undefined)) out.kind = 'profit-and-loss';
  out.source =
    /\bnet profit\b|^total bank$|trading income|less operating expenses|less cost of sales|plus other income/m.test(all) ? 'Xero'
    : /\bnet income\b|net operating income|total bank accounts|distribution account|accrual basis|cash basis/m.test(all) ? 'QuickBooks Online'
    : 'accounting tool';
  if (!out.kind) {
    out.errors.push(`${name}: this is not a Profit and Loss or a Balance Sheet FounderKit can read (no "Total Income", "Net Income", "Total Bank Accounts" or "Total Bank" row), so nothing was imported from it.`);
    return out;
  }

  // Columns: one per month, or one total column for the single month the title names.
  const columns = new Map(header.months);
  const head = rows[header.index]!.cells;
  head.forEach((c, k) => {
    if (k === 0 || columns.has(k) || !c.trim()) return;
    if (/^total$/i.test(c.trim())) {
      if (header.months.size > 0) out.notImported.push(`${name}: the "Total" column (the sum of the months, not a month of its own).`);
      return;
    }
    const read = readMonth(c);
    out.notImported.push(
      typeof read === 'object' && read ? `${name}: column "${c.trim()}": the date reads as two different months (day/month or month/day).` : `${name}: column "${c.trim()}": not one calendar month (export the report with one column per month).`,
    );
  });
  if (columns.size === 0) {
    const totalCol = head.findIndex((c, k) => k > 0 && /^total$/i.test(c.trim()));
    const valueCol = totalCol > 0 ? totalCol : head.length === 2 ? 1 : -1;
    const t = titleMonth(title);
    if (valueCol < 0 || !t || 'error' in t) {
      const why = t && 'error' in t ? t.error : 'it has no column for a month and its title names no single month';
      out.errors.push(`${name}: ${why}, so nothing was imported from it. Export the report with one column per month${out.kind === 'profit-and-loss' ? ' ("Display columns by: Months" in QuickBooks, the months as periods in Xero)' : ''}.`);
      return out;
    }
    columns.set(valueCol, t.month);
  }
  const dup = new Set<string>();
  for (const m of columns.values()) {
    if (dup.has(m)) {
      out.errors.push(`${name}: two columns are ${monthName(m)}, so nothing was imported from it.`);
      return out;
    }
    dup.add(m);
  }

  const dec = fileDecimal(rows, header.index + 1, (k) => k === 0, opts.decimal);
  if (dec.error) {
    out.errors.push(`${name}: ${dec.error}`);
    return out;
  }
  const byMonth = new Map<string, FinancialMonth>([...columns.values()].map((m) => [m, { month: m }]));
  const seenField = new Map<string, number>();
  for (const row of body) {
    const label = squash(row.cells[0] ?? '');
    if (!label) continue;
    const field: keyof FinancialMonth | undefined = out.kind === 'balance-sheet' ? (CASH_ROWS.has(label) ? 'cash' : undefined) : own(PL_ROWS, label);
    const nonCash = out.kind === 'profit-and-loss' && !label.startsWith('total') && NON_CASH.test(label);
    if (!field && !nonCash) continue;
    if (field) {
      const before = seenField.get(field);
      if (before !== undefined) {
        out.errors.push(`${name}: line ${row.line} is a second "${row.cells[0]!.trim()}" row (line ${before} was the first), so nothing was imported from it.`);
        return out;
      }
      seenField.set(field, row.line);
    }
    for (const [k, m] of columns) {
      const read = parseAmount(row.cells[k] ?? '', dec.mark, delimiter);
      if (read === null) continue;
      if ('error' in read) {
        out.errors.push(`${name}: line ${row.line}, "${row.cells[0]!.trim()}" for ${monthName(m)}: ${read.error}. Nothing was imported from this file.`);
        return out;
      }
      const target = byMonth.get(m)!;
      if (field) (target as unknown as Record<string, number>)[field] = r2(read.value);
      else target.nonCash = r2((target.nonCash ?? 0) + read.value);
    }
  }
  if (out.kind === 'balance-sheet') {
    if (!seenField.has('cash')) {
      out.errors.push(`${name}: a Balance Sheet without a "Total Bank Accounts" (QuickBooks) or "Total Bank" (Xero) row, so the cash was not found and nothing was imported from it.`);
      return out;
    }
    out.notImported.push(`${name}: everything but the bank accounts' total (other assets, liabilities and equity are not used).`);
  } else {
    if (!seenField.has('revenue') && !seenField.has('operatingExpenses') && !seenField.has('costOfSales')) {
      out.errors.push(`${name}: a Profit and Loss without a "Total Income" or "Total Expenses" row, so nothing was imported from it.`);
      return out;
    }
    if (!seenField.has('netIncome')) out.warnings.push(`${name}: no "Net Income" or "Net Profit" row to check the totals against.`);
  }

  for (const fm of byMonth.values()) {
    if (out.kind === 'profit-and-loss') {
      if (fm.netIncome !== undefined) {
        const sum = (fm.revenue ?? 0) - (fm.costOfSales ?? 0) - (fm.operatingExpenses ?? 0) + (fm.otherIncome ?? 0) - (fm.otherExpenses ?? 0);
        if (Math.abs(sum - fm.netIncome) > 0.015) {
          out.errors.push(
            `${name}: for ${monthName(fm.month)} the totals read (income ${fmtPlain(fm.revenue)}, cost of sales ${fmtPlain(fm.costOfSales)}, expenses ${fmtPlain(fm.operatingExpenses)}, other income ${fmtPlain(fm.otherIncome)}, other expenses ${fmtPlain(fm.otherExpenses)}) come to ${fmtPlain(r2(sum))}, not the report's net income of ${fmtPlain(fm.netIncome)}: it has a section FounderKit does not recognise, so nothing was imported from it.`,
          );
          return out;
        }
      }
      if ((fm.otherIncome ?? 0) !== 0 || (fm.otherExpenses ?? 0) !== 0) {
        out.notImported.push(`${name}, ${monthName(fm.month)}: other income ${fmtPlain(fm.otherIncome ?? 0)} and other expenses ${fmtPlain(fm.otherExpenses ?? 0)} (interest, gains, taxes: not part of monthly revenue or costs; add a recurring one as a cost, a one-off under one-off costs).`);
      }
    }
    if (Object.keys(fm).length > 1) out.months.push(fm);
  }
  out.months.sort((a, b) => a.month.localeCompare(b.month));
  return out;
}

const fmtPlain = (n: number | undefined): string => (n === undefined ? 'none' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

function readMonthly(name: string, rows: CsvLine[], header: Header, delimiter: CsvDelimiter, opts: FinancialsOptions): FinancialsFile {
  const out = emptyFile(name);
  out.kind = 'monthly';
  out.source = 'spreadsheet';
  const map = header.generic!;
  const cols = new Map<number, 'month' | 'cash' | 'revenue' | 'costs' | 'mrr'>();
  const used = new Set<string>();
  rows[header.index]!.cells.forEach((c, k) => {
    const h = squash(c);
    if (!h) return;
    const f = map.has(k) ? own(GENERIC, h) : undefined;
    const refused = own(GENERIC_REFUSED, h);
    if (refused) out.notImported.push(`${name}: column "${c.trim()}": ${refused}.`);
    else if (!f) out.notImported.push(`${name}: column "${c.trim()}": not a column FounderKit imports (month, cash, revenue, costs, MRR).`);
    else if (used.has(f)) out.notImported.push(`${name}: column "${c.trim()}": a second ${f} column; the first one is used.`);
    else {
      used.add(f);
      cols.set(k, f);
    }
  });
  const monthCol = [...cols].find(([, f]) => f === 'month')![0];
  const dec = fileDecimal(rows, header.index + 1, (k) => k === monthCol || !cols.has(k), opts.decimal);
  if (dec.error) {
    out.errors.push(`${name}: ${dec.error}`);
    return out;
  }
  const seen = new Map<string, number>();
  for (const row of rows.slice(header.index + 1)) {
    if (row.cells.every((c) => !c.trim())) continue;
    const rawMonth = (row.cells[monthCol] ?? '').trim();
    const m = readMonth(rawMonth);
    if (typeof m !== 'string') {
      out.errors.push(`${name}: line ${row.line}: "${rawMonth}" is ${m ? 'a date that reads as two different months (day/month or month/day)' : 'not a month (write 2026-12 or Dec 2026)'}. Nothing was imported from this file.`);
      return out;
    }
    if (seen.has(m)) {
      out.errors.push(`${name}: line ${row.line}: ${monthName(m)} is also on line ${seen.get(m)}. Nothing was imported from this file.`);
      return out;
    }
    seen.set(m, row.line);
    const fm: FinancialMonth = { month: m };
    for (const [k, f] of cols) {
      if (f === 'month') continue;
      const read = parseAmount(row.cells[k] ?? '', dec.mark, delimiter);
      if (read === null) continue;
      if ('error' in read) {
        out.errors.push(`${name}: line ${row.line}, ${f} for ${monthName(m)}: ${read.error}. Nothing was imported from this file.`);
        return out;
      }
      fm[f] = r2(read.value);
    }
    if (Object.keys(fm).length > 1) out.months.push(fm);
  }
  if (out.months.length === 0) out.errors.push(`${name}: no month has any figures.`);
  out.months.sort((a, b) => a.month.localeCompare(b.month));
  return out;
}

/** Reads one CSV file of any of the supported shapes. */
export function readFinancialsCsv(text: string, name = 'the CSV', opts: FinancialsOptions = {}): FinancialsFile {
  if (!text.trim()) return { ...emptyFile(name), errors: [`${name} is empty.`] };
  const { delimiter, rows, header, error } = chooseDelimiter(text);
  if (error) return { ...emptyFile(name), errors: [`${name}: ${error}`] };
  if (!header) {
    return {
      ...emptyFile(name),
      errors: [
        `${name}: no header row FounderKit recognises: a QuickBooks Online or Xero Profit and Loss or Balance Sheet with months (or "Total") as column headings, or a table with a "Month" column and "Cash", "Revenue", "Costs" or "MRR" columns. Nothing was imported from it.`,
      ],
    };
  }
  return header.generic ? readMonthly(name, rows, header, delimiter, opts) : readReport(name, rows, header, delimiter, opts);
}

const FIELDS: Array<{ key: keyof FinancialMonth; label: string }> = [
  { key: 'cash', label: 'cash' },
  { key: 'revenue', label: 'revenue' },
  { key: 'costOfSales', label: 'cost of sales' },
  { key: 'operatingExpenses', label: 'expenses' },
  { key: 'costs', label: 'costs' },
  { key: 'otherIncome', label: 'other income' },
  { key: 'otherExpenses', label: 'other expenses' },
  { key: 'netIncome', label: 'net income' },
  { key: 'mrr', label: 'MRR' },
  { key: 'nonCash', label: 'depreciation' },
];

/** Reads one or more exports (a Profit and Loss with its Balance Sheet, say) and picks the month to use. */
export function readFinancials(files: Array<{ name?: string; text: string }>, opts: FinancialsOptions = {}): FinancialsImport {
  const read = files.map((f, i) => readFinancialsCsv(f.text, f.name || (files.length > 1 ? `file ${i + 1}` : 'the CSV'), opts));
  const result: FinancialsImport = {
    ok: false,
    files: read,
    months: [],
    month: null,
    picked: null,
    errors: read.flatMap((f) => f.errors),
    warnings: read.flatMap((f) => f.warnings),
    notImported: read.flatMap((f) => f.notImported),
  };
  // An unreadable month is refused with a sentence, not read into monthName (it threw) (QA round 39).
  if (opts.month !== undefined && opts.month !== null && opts.month !== '' && (typeof opts.month !== 'string' || !MONTH_ARG.test(opts.month))) {
    result.errors.push(`month "${String(opts.month)}" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.`);
    return result;
  }
  if (opts.currentMonth !== undefined && opts.currentMonth !== null && (typeof opts.currentMonth !== 'string' || !MONTH_ARG.test(opts.currentMonth))) {
    result.errors.push(`currentMonth "${String(opts.currentMonth)}" is not a YYYY-MM month (e.g. 2026-12); nothing was imported.`);
    return result;
  }
  if (result.errors.length) return result;

  // Merge by month; two files that disagree on a figure are refused.
  const merged = new Map<string, FinancialMonth>();
  const from = new Map<string, string>();
  for (const f of read) {
    for (const fm of f.months) {
      const target = merged.get(fm.month) ?? { month: fm.month };
      merged.set(fm.month, target);
      for (const { key, label } of FIELDS) {
        const v = fm[key] as number | undefined;
        if (v === undefined) continue;
        const had = target[key] as number | undefined;
        if (had !== undefined && Math.abs(had - v) > 0.005) {
          result.errors.push(`${f.name} and ${from.get(`${fm.month}:${key}`)} give different ${label} for ${monthName(fm.month)} (${fmtPlain(v)} and ${fmtPlain(had)}), so nothing was imported.`);
          return result;
        }
        (target as unknown as Record<string, number>)[key] = v;
        from.set(`${fm.month}:${key}`, f.name);
      }
    }
  }
  result.months = [...merged.values()].sort((a, b) => a.month.localeCompare(b.month));
  if (result.months.length === 0) {
    result.errors.push('No month with figures was found.');
    return result;
  }

  const hasFlow = (m: FinancialMonth): boolean => m.revenue !== undefined || m.costs !== undefined || m.operatingExpenses !== undefined || m.costOfSales !== undefined;
  let pick: FinancialMonth | undefined;
  if (opts.month) {
    pick = merged.get(opts.month);
    if (!pick) {
      result.errors.push(`${monthName(opts.month)} is not in ${files.length > 1 ? 'these files' : 'this file'}: it has ${result.months.map((m) => monthName(m.month)).join(', ')}.`);
      return result;
    }
  } else {
    const flows = result.months.filter(hasFlow);
    pick = (flows.length ? flows : result.months)[(flows.length ? flows : result.months).length - 1]!;
  }
  result.month = pick.month;
  result.picked = pick;
  const latest = result.months[result.months.length - 1]!;
  if (!opts.month && latest.month !== pick.month) {
    result.warnings.push(`Revenue and costs are from ${monthName(pick.month)}, the latest month that has them; ${monthName(latest.month)} has only ${latest.cash !== undefined ? 'cash' : 'some figures'}, which ${latest.cash !== undefined ? 'is' : 'are'} not used with another month's revenue and costs.`);
  }
  if (pick.cash === undefined) {
    const lastCash = [...result.months].reverse().find((m) => m.cash !== undefined);
    result.notImported.push(
      lastCash
        ? `Cash: none for ${monthName(pick.month)} (the latest is ${monthName(lastCash.month)}), so cash is not changed. Export the Balance Sheet for ${monthName(pick.month)}.`
        : `Cash: a Profit and Loss has no bank balance, so cash is not changed. Add the Balance Sheet export to import it.`,
    );
  }
  if (opts.currentMonth && pick.month === opts.currentMonth) {
    result.warnings.push(`${monthName(pick.month)} is this month and may not be finished: its revenue and costs may be partial.`);
  }
  if (opts.currentMonth && pick.month > opts.currentMonth) {
    result.warnings.push(`${monthName(pick.month)} is in the future: check that these are actual figures, not a budget.`);
  }
  if ((pick.nonCash ?? 0) > 0) {
    result.warnings.push(`The expenses include ${fmtPlain(pick.nonCash)} of depreciation or amortisation, which is not cash: the imported costs are higher than the cash that leaves the bank by that much.`);
  }
  if (pick.revenue !== undefined && pick.revenue < 0) result.errors.push(`Revenue for ${monthName(pick.month)} is negative (${fmtPlain(pick.revenue)}); nothing was imported.`);
  const costs = totalCosts(pick);
  if (costs !== undefined && costs < 0) result.errors.push(`Costs for ${monthName(pick.month)} are negative (${fmtPlain(costs)}); nothing was imported.`);
  if (pick.mrr !== undefined && pick.mrr < 0) result.errors.push(`MRR for ${monthName(pick.month)} is negative; nothing was imported.`);
  result.ok = result.errors.length === 0;
  return result;
}

/** All monthly costs of a month: cost of sales plus expenses, or the one costs figure. */
export function totalCosts(m: FinancialMonth): number | undefined {
  if (m.costs !== undefined) return m.costs;
  if (m.costOfSales === undefined && m.operatingExpenses === undefined) return undefined;
  return r2((m.costOfSales ?? 0) + (m.operatingExpenses ?? 0));
}

export interface FinancialsChange {
  section: 'runway' | 'metrics';
  field: string;
  label: string;
  from: number | null;
  to: number;
  /** Why a field the file does not name changes too (payroll, gross margin). */
  why?: string;
}

export interface FinancialsPlan {
  /** Fields to set, by section. */
  runway: Partial<Pick<RunwayInput, 'cash' | 'monthlyRevenue' | 'monthlyOpex' | 'monthlyPayroll' | 'grossMarginPct'>>;
  metrics: Partial<Pick<MetricsInput, 'mrr'>>;
  /** What changes, before and after (fields already at the imported value are left out). */
  changes: FinancialsChange[];
}

/**
 * What an import changes in a workspace. The runway's burn is payroll + other costs - revenue x gross margin,
 * so all the month's costs go in as "other monthly costs" with payroll set to 0 (the export's expenses
 * already include salaries; keeping the typed payroll would count it twice). Cost of sales, when the report
 * has it, becomes the gross margin ((revenue - cost of sales) / revenue) and is left out of the costs, so it
 * still grows with revenue; otherwise the gross margin is set to 100% because the costs already include it.
 * The margin is a percentage with two decimals. Either way this month's burn is costs - revenue, to the cent.
 */
export function financialsPlan(imp: FinancialsImport, ws: { runway: RunwayInput; metrics: MetricsInput }): FinancialsPlan {
  const plan: FinancialsPlan = { runway: {}, metrics: {}, changes: [] };
  const p = imp.picked;
  if (!imp.ok || !p) return plan;
  const set = (section: 'runway' | 'metrics', field: string, label: string, to: number, why?: string): void => {
    const target = section === 'runway' ? (plan.runway as Record<string, number>) : (plan.metrics as Record<string, number>);
    target[field] = to;
    const raw = (section === 'runway' ? ws.runway : ws.metrics) as unknown as Record<string, unknown>;
    const before = typeof raw[field] === 'number' && Number.isFinite(raw[field]) ? (raw[field] as number) : null;
    const shown = before === null && field === 'grossMarginPct' ? 100 : before === null && field === 'monthlyPayroll' ? 0 : before;
    if (shown === null || Math.abs(shown - to) > 1e-9) plan.changes.push({ section, field, label, from: shown, to, ...(why ? { why } : {}) });
  };
  if (p.cash !== undefined) set('runway', 'cash', 'Cash in bank today', p.cash);
  if (p.revenue !== undefined) set('runway', 'monthlyRevenue', 'Monthly revenue (all sources)', p.revenue);
  const costs = totalCosts(p);
  if (costs !== undefined) {
    const cos = p.costs === undefined ? (p.costOfSales ?? 0) : 0;
    const rev = p.revenue ?? 0;
    if (cos > 0 && rev > 0 && cos <= rev) {
      // The margin is kept to two decimals (90.06%, not 90.06060606...). The cost of sales that margin
      // implies can then differ from the report's by a few cents per $1,000 of revenue; that difference goes
      // into the other costs, so this month's burn is still costs - revenue, to the cent.
      const margin = r2(((rev - cos) / rev) * 100);
      const implied = r2((rev * (100 - margin)) / 100);
      set('runway', 'grossMarginPct', 'Gross margin', margin, `from cost of sales: (${fmtPlain(rev)} - ${fmtPlain(cos)}) / ${fmtPlain(rev)}`);
      set(
        'runway',
        'monthlyOpex',
        'Other monthly costs',
        r2(costs - implied),
        implied === r2(cos)
          ? 'expenses, without the cost of sales (that is in the gross margin)'
          : `expenses, without the cost of sales at the rounded margin (${fmtPlain(implied)}, not ${fmtPlain(cos)}), so the burn is still costs - revenue`,
      );
    } else {
      set('runway', 'grossMarginPct', 'Gross margin', 100, cos > 0 ? 'the cost of sales is in the monthly costs' : 'the monthly costs already include any cost of sales');
      set('runway', 'monthlyOpex', 'Other monthly costs', costs, cos > 0 ? 'expenses plus cost of sales' : undefined);
    }
    set('runway', 'monthlyPayroll', 'Fully loaded monthly payroll', 0, 'salaries are part of the imported costs; kept, they would be counted twice');
  }
  if (p.mrr !== undefined) set('metrics', 'mrr', 'MRR', p.mrr);
  return plan;
}

/** The plan in plain lines, for the assistant's text and the view's preview. */
export function describeFinancialsPlan(imp: FinancialsImport, plan: FinancialsPlan, currency = 'USD'): string[] {
  if (!imp.ok) return [];
  const sources = [...new Set(imp.files.map((f) => `${f.source} ${f.kind === 'balance-sheet' ? 'Balance Sheet' : f.kind === 'profit-and-loss' ? 'Profit and Loss' : 'monthly CSV'}`))].join(' and ');
  const lines = [`Read ${sources}: ${imp.months.length} month${imp.months.length === 1 ? '' : 's'} (${monthName(imp.months[0]!.month)} to ${monthName(imp.months[imp.months.length - 1]!.month)}); using ${monthName(imp.month!)}.`];
  const show = (c: FinancialsChange, v: number | null): string => (v === null ? 'not set' : c.field === 'grossMarginPct' ? `${Number(v.toFixed(2))}%` : fmtMoney(v, currency));
  for (const c of plan.changes) lines.push(`${c.label}: ${show(c, c.from)} -> ${show(c, c.to)}${c.why ? ` (${c.why})` : ''}`);
  if (plan.changes.length === 0) lines.push('Nothing changes: the workspace already has these numbers.');
  return lines;
}
