/**
 * Financials CSV export (2026-12-26, round 38): one read-only download for the founder's numbers — the
 * runway table, the cap table and option vesting, each on its own or as one CSV with a section per kind.
 *
 * No new math: every number comes from the tool that already reports it.
 * - `runway`: the runway_table rows (`runwayTable` + `runwayTableMonthRows`, with option exercise cash in cash
 *   today as in runway_simulator and runway_table): month, cash (the month's starting cash), revenue, costs,
 *   netBurn, endCash. One row per shown month (default 12, at most the horizon).
 * - `cap_table`: exactly `exportCapTableCsv`'s text (the export_cap_table_csv rows and column order), reused
 *   rather than rebuilt.
 * - `vesting`: every option grant of `vestingSchedule` (no grant filter) month by month: grantId, holder, month
 *   (the vesting month: the cliff, then each month), date (YYYY-MM-DD), shares, vested, unvested. A grant
 *   without vesting (not time-based) has one row with month and date blank and all its shares vested.
 * - `all`: the three sections in that order, each headed by a `# kind` line, separated by one blank line.
 *
 * Cells are quoted RFC 4180 style through `csvQuoteCell` (the same quoting as export_cap_table_csv), line
 * endings are LF with a final newline (as export_cap_table_csv), numbers are plain (no currency symbols or
 * thousands separators) and dates are ISO (YYYY-MM-DD; the runway month 1 label is YYYY-MM). Pure: the input
 * is not mutated.
 */
import { CAPTABLE_CSV_COLUMNS, csvQuoteCell, exportCapTableCsv, type CapTableCsvSource } from './captable-csv';
import { vestingSchedule, type CapTableInput, type VestingScheduleGrant } from './captable';
import { runwayTable, runwayTableMonthRows, runwayWithOptionCash, type RunwayInput, type RunwayTableMonthRow } from './runway';

export const FINANCIALS_CSV_KINDS = ['runway', 'cap_table', 'vesting', 'all'] as const;
export type FinancialsCsvKind = (typeof FINANCIALS_CSV_KINDS)[number];
/** The kinds that make up a section; `all` is the three of them in order. */
export type FinancialsCsvSectionKind = Exclude<FinancialsCsvKind, 'all'>;
export const FINANCIALS_CSV_SECTION_KINDS: readonly FinancialsCsvSectionKind[] = ['runway', 'cap_table', 'vesting'];

/** The runway CSV header: month, cash at the start of the month, revenue, costs, net burn, ending cash. */
export const RUNWAY_CSV_COLUMNS = ['month', 'cash', 'revenue', 'costs', 'netBurn', 'endCash'] as const;
/** The vesting CSV header: one row per grant and vesting month. */
export const VESTING_CSV_COLUMNS = ['grantId', 'holder', 'month', 'date', 'shares', 'vested', 'unvested'] as const;

/** A workspace-like object (`{ company, runway, capTable }`) or the parts of one. */
export interface FinancialsCsvSource {
  company?: { name?: string; currency?: string };
  runway?: RunwayInput;
  capTable?: CapTableInput;
}

export interface FinancialsCsvOptions {
  kind: FinancialsCsvKind;
  /** YYYY-MM-DD the export is as of: the file name, and vesting is measured to it. Default today (local). */
  asOf?: string;
  /** YYYY-MM month 1 of the runway table. Default the current month (local), as runway_table. */
  month?: string;
  /** Runway months shown. Default 12 (runwayTable's default), capped at the plan's horizonMonths. */
  months?: number;
}

/** One kind's part of the export. */
export interface FinancialsCsvSection {
  kind: FinancialsCsvSectionKind;
  columns: string[];
  /** Data rows, not counting the header row. */
  rows: number;
  /** True when the section has nothing to write (no runway numbers, no holders or grants, no option grants). */
  empty: boolean;
}

export interface FinancialsCsvExport {
  kind: FinancialsCsvKind;
  asOf: string;
  month: string;
  fileName: string;
  /** The CSV text ('' when `empty`); LF line endings and a final newline, as export_cap_table_csv. */
  csv: string;
  /** Data rows in the CSV (for `all`, the three sections added up); the header rows and `# kind` lines are not counted. */
  rows: number;
  /** The column names in order (for `all`, those of the three sections without repeats, in first-seen order). */
  columns: string[];
  /** True when the requested kind has nothing to export. */
  empty: boolean;
  sections: FinancialsCsvSection[];
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** Today in the local timezone, as FounderKit dates everything (code/src/captable.ts, captable-csv.ts). */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

const monthLocal = (): string => todayLocal().slice(0, 7);

const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

/** A plain number: no currency symbol, no thousands separator ('' for a non-number). */
const plain = (n: unknown): string => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '');

interface BuiltSection {
  kind: FinancialsCsvSectionKind;
  columns: string[];
  lines: string[];
  rows: number;
  empty: boolean;
  csv: string;
}

function runwaySection(source: FinancialsCsvSource, month: string, asOf: string, months?: number): BuiltSection {
  const merged: RunwayInput = { ...(source.runway ?? {}) } as RunwayInput;
  merged.startMonth = month;
  if (typeof source.company?.currency === 'string') merged.currency = source.company.currency;
  // The same plan runway_table builds: the saved plan, month 1 labelled `month`, with the option exercise
  // cash from the cap table in cash today (runwayWithOptionCash, no separate math).
  const plan = runwayWithOptionCash(merged, { ...(source.capTable ?? {}), asOf });
  const table = runwayTable(plan, { months });
  const empty = table.simulation.status === 'not-started';
  if (empty) return { kind: 'runway', columns: [...RUNWAY_CSV_COLUMNS], lines: [], rows: 0, empty: true, csv: '' };
  const shown: RunwayTableMonthRow[] = runwayTableMonthRows(table);
  const lines = [
    RUNWAY_CSV_COLUMNS.join(','),
    ...shown.map((m) => [String(m.month), plain(m.startCash), plain(m.revenue), plain(m.costs), plain(m.netBurn), plain(m.endCash)].join(',')),
  ];
  return { kind: 'runway', columns: [...RUNWAY_CSV_COLUMNS], lines, rows: shown.length, empty: false, csv: `${lines.join('\n')}\n` };
}

function capTableSection(source: FinancialsCsvSource, asOf: string): BuiltSection {
  const capSource = source as CapTableCsvSource;
  const e = exportCapTableCsv(capSource, { asOf });
  const lines = e.text.endsWith('\n') ? e.text.slice(0, -1).split('\n') : e.text.split('\n');
  const empty = e.counts.holders === 0 && e.counts.optionGrants === 0;
  return { kind: 'cap_table', columns: [...CAPTABLE_CSV_COLUMNS], lines, rows: lines.length - 1, empty, csv: e.text };
}

/** Every grant's vesting month by month: month is the vesting month number (the cliff, then each month). */
export function vestingCsvRows(grants: readonly VestingScheduleGrant[]): string[][] {
  const out: string[][] = [];
  for (const g of grants) {
    const id = csvQuoteCell(String(g.id ?? ''));
    const holder = csvQuoteCell(String(g.holder ?? ''));
    const shares = plain(g.shares);
    if (g.schedule.length === 0) {
      // Not time-based (no vesting period): one row, no month or date, all its shares vested.
      out.push([id, holder, '', '', shares, plain(g.vestedAtAsOf), plain(g.unvestedAtAsOf)]);
      continue;
    }
    const start = Math.max(1, g.cliffMonths ?? 0);
    for (const [i, ev] of g.schedule.entries()) {
      out.push([id, holder, String(start + i), csvQuoteCell(ev.date), shares, plain(ev.vested), plain(g.shares - ev.vested)]);
    }
  }
  return out;
}

function vestingSection(source: FinancialsCsvSource, asOf: string): BuiltSection {
  const schedule = vestingSchedule(source.capTable ?? null, { asOf });
  const rows = vestingCsvRows(schedule.grants);
  if (schedule.grants.length === 0) {
    return { kind: 'vesting', columns: [...VESTING_CSV_COLUMNS], lines: [], rows: 0, empty: true, csv: '' };
  }
  const lines = [VESTING_CSV_COLUMNS.join(','), ...rows.map((r) => r.join(','))];
  return { kind: 'vesting', columns: [...VESTING_CSV_COLUMNS], lines, rows: rows.length, empty: false, csv: `${lines.join('\n')}\n` };
}

/**
 * The founder's numbers as CSV: `runway`, `cap_table`, `vesting` or `all` (one CSV with a `# runway`, `# cap_table`
 * and `# vesting` section separated by a blank line). Throws a clear Error for any other `kind`. Once the
 * requested kind has nothing to export (no runway numbers, no shareholders or option grants, no option grants),
 * `empty` is true and `csv` is ''. Read-only and pure.
 */
export function exportFinancialsCsv(source: FinancialsCsvSource, options: FinancialsCsvOptions): FinancialsCsvExport {
  const kind = options?.kind as unknown;
  if (typeof kind !== 'string' || !(FINANCIALS_CSV_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`kind must be one of ${FINANCIALS_CSV_KINDS.join(', ')}; got ${JSON.stringify(kind)}.`);
  }
  const k = kind as FinancialsCsvKind;
  const asOf = typeof options.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.asOf) ? options.asOf : todayLocal();
  const month = typeof options.month === 'string' && /^\d{4}-\d{2}$/.test(options.month) ? options.month : monthLocal();
  const src: FinancialsCsvSource = source ?? {};
  const name = typeof src.company?.name === 'string' && src.company.name.trim() ? src.company.name.trim() : 'Company';
  const base = `${slug(name)}-${asOf}`;

  const want = k === 'all' ? FINANCIALS_CSV_SECTION_KINDS : [k];
  const built = new Map<FinancialsCsvSectionKind, BuiltSection>();
  for (const sk of want) {
    built.set(
      sk,
      sk === 'runway'
        ? runwaySection(src, month, asOf, options.months)
        : sk === 'cap_table'
          ? capTableSection(src, asOf)
          : vestingSection(src, asOf),
    );
  }
  const sections: FinancialsCsvSection[] = want.map((sk) => {
    const b = built.get(sk)!;
    return { kind: sk, columns: [...b.columns], rows: b.rows, empty: b.empty };
  });
  const fileName =
    k === 'all' ? `${base}.financials.csv` : k === 'cap_table' ? `${base}.cap-table.csv` : `${base}.${k}.csv`;

  const empty = sections.every((s) => s.empty);
  if (empty) {
    return { kind: k, asOf, month, fileName, csv: '', rows: 0, columns: [], empty: true, sections };
  }

  if (k !== 'all') {
    const b = built.get(k)!;
    return {
      kind: k,
      asOf,
      month,
      fileName,
      csv: b.csv,
      rows: b.rows,
      columns: [...b.columns],
      empty: false,
      sections,
    };
  }

  // One CSV: each section under its `# kind` line, sections separated by one blank line (LF, final newline).
  const blocks = FINANCIALS_CSV_SECTION_KINDS.map((sk) => {
    const b = built.get(sk)!;
    const body = b.empty ? b.columns.join(',') : b.lines.join('\n');
    return `# ${sk}\n${body}`;
  });
  const seen = new Set<string>();
  const columns: string[] = [];
  for (const sk of FINANCIALS_CSV_SECTION_KINDS) {
    for (const c of built.get(sk)!.columns) {
      if (!seen.has(c)) {
        seen.add(c);
        columns.push(c);
      }
    }
  }
  return {
    kind: 'all',
    asOf,
    month,
    fileName,
    csv: `${blocks.join('\n\n')}\n`,
    rows: sections.reduce((n, s) => n + s.rows, 0),
    columns,
    empty: false,
    sections,
  };
}

/** A one-paragraph description of an export: the file, the sections and the row counts. */
export function describeFinancialsCsv(e: FinancialsCsvExport): string {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const rowsOf = (k: FinancialsCsvSectionKind): number => e.sections.find((s) => s.kind === k)?.rows ?? 0;
  if (e.kind === 'all') {
    return `Financials CSV ${e.fileName} (as of ${e.asOf}): three sections in one CSV, divided by a blank line and a "# kind" line — # runway (${plural(rowsOf('runway'), 'month')}, month 1 = ${e.month}), # cap_table (${plural(rowsOf('cap_table'), 'row')}) and # vesting (${plural(rowsOf('vesting'), 'row')}, measured at ${e.asOf}). ${plural(e.rows, 'data row')} in all.`;
  }
  if (e.kind === 'runway') {
    return `Runway CSV ${e.fileName}: ${plural(rowsOf('runway'), 'month')} (month, cash, revenue, costs, netBurn, endCash), month 1 = ${e.month}, the same row numbers as runway_table.`;
  }
  if (e.kind === 'cap_table') {
    return `Cap table CSV ${e.fileName}: ${plural(rowsOf('cap_table'), 'row')} (holder rows then optionGrant rows), the same rows as export_cap_table_csv.`;
  }
  return `Vesting CSV ${e.fileName}: ${plural(rowsOf('vesting'), 'row')} (one per option grant and vesting month: grantId, holder, month, date, shares, vested, unvested), measured at ${e.asOf}, from the same vestingSchedule as vesting_schedule.`;
}
