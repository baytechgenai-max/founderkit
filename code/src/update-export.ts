/**
 * The monthly investor update as a file: Markdown, or one self-contained HTML file (inline CSS, no scripts,
 * no external requests, print-friendly). The owner can send it, open it in any browser or print it to PDF.
 *
 * Every number and word comes from `buildInvestorUpdate`, the same function the `investor_update` tool, the
 * update view and the text summary use, so the file says exactly what FounderKit drafts: the key numbers
 * with the change since the last update recorded as sent, what became of last update's goals and asks, the
 * highlights, lowlights, goals for next month and asks, and who signs it.
 *
 * Pure and dependency-free: the server's `export_investor_update` tool and the update view's
 * "Download investor update (HTML)" / "(Markdown)" buttons both call `exportInvestorUpdate`. All text is
 * escaped (`escapeHtml` in HTML; `& < >` in Markdown, so no raw HTML or script can slip through); the HTML
 * document has no `<script>`, no `<link>`, no `src`, no `href` and no `url(...)`.
 */
import { escapeHtml } from './summary-html';
import {
  buildInvestorUpdate,
  followUpLine,
  type FollowUpItem,
  type InvestorUpdate,
  type SentUpdate,
  type UpdateNarrative,
  type UpdateRow,
  type UpdateWorkspace,
} from './update';

/** The parts of a workspace the update export reads: the update workspace plus the saved draft and sent updates. */
export interface UpdateExportWorkspace extends UpdateWorkspace {
  updates?: { draft?: UpdateNarrative | null; sent?: SentUpdate[] } | null;
}

export type UpdateExportFormat = 'html' | 'markdown';

export interface UpdateExportOptions {
  /** html (default): one self-contained HTML file. markdown: a plain Markdown file. */
  format?: UpdateExportFormat;
  /** YYYY-MM-DD the update is dated (footer date and "today" for the comparison); default today (local time). */
  asOf?: string;
  /** YYYY-MM the update is for; default the month of `asOf`. */
  month?: string;
}

export interface UpdateExportCounts {
  /** Key-number rows in the file (rows with nothing entered are left out, as in the email text). */
  numbers: number;
  highlights: number;
  lowlights: number;
  goals: number;
  asks: number;
  /** Follow-up lines shown (the last update's goals and asks that have a status). */
  followUp: number;
}

export interface InvestorUpdateExport {
  /** Suggested file name: `<company slug>-investor-update-<month>.<html|md>`. */
  fileName: string;
  format: UpdateExportFormat;
  mimeType: 'text/html' | 'text/markdown';
  asOf: string;
  month: string;
  /** The update's period label, e.g. "December 2026". */
  period: string;
  /** The period of the update it is compared with, or null when none is recorded. */
  previousPeriod: string | null;
  /** The whole file (HTML or Markdown, per `format`). */
  content: string;
  /** Size of `content` in UTF-8 bytes. */
  bytes: number;
  counts: UpdateExportCounts;
}

/** Today in the local timezone, as FounderKit dates everything. */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Lowercase ASCII slug for the file name, as the company summary's file name. */
const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

/** Text on one line with runs of whitespace collapsed (for headings and single-line labels). */
const oneLine = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Text for Markdown: runs of whitespace collapse, `& < >` become entities (no raw HTML or script), and Markdown
 * punctuation that can change meaning (`\` `` ` `` `* _ [ ] | ~ #`) is backslash-escaped, so a highlight such as
 * `[click](url)` or `![pixel](url)` renders as text, not as a link or an image (as `term-sheet.ts` does).
 */
const mdText = (s: unknown): string =>
  oneLine(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_[\]|~#])/g, '\\$1');

/** A Markdown table cell: `mdText` (which already escapes pipes). */
const mdCell = (s: unknown): string => mdText(s);

const CSS = `
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; padding: 18px; background: #eef1f4; color: #17212b; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.page { max-width: 180mm; margin: 0 auto; background: #fff; padding: 22px 26px; border: 1px solid #d8dee5; border-radius: 6px; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; border-bottom: 2px solid #17212b; padding-bottom: 8px; margin-bottom: 12px; }
h1 { font-size: 22px; line-height: 1.2; margin: 0; overflow-wrap: anywhere; }
.sub { margin: 3px 0 0; color: #5b6773; font-size: 12px; }
.asof { margin: 0; color: #5b6773; font-size: 12px; white-space: nowrap; }
section { margin-top: 14px; break-inside: avoid; page-break-inside: avoid; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #5b6773; margin: 0 0 6px; break-after: avoid; page-break-after: avoid; }
.note { margin: 0 0 6px; color: #5b6773; font-size: 12px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 4px 8px; border-bottom: 1px solid #d8dee5; vertical-align: baseline; }
th:first-child, td:first-child { text-align: left; padding-left: 0; }
thead th { font-size: 11px; color: #5b6773; font-weight: 600; border-bottom: 1px solid #9aa6b2; }
tbody th { font-weight: 500; overflow-wrap: anywhere; }
tr { break-inside: avoid; page-break-inside: avoid; }
td.good { color: #166534; }
td.bad { color: #b42318; }
ul { margin: 0; padding-left: 20px; }
li { margin: 3px 0; overflow-wrap: anywhere; }
.muted { margin: 0; color: #5b6773; }
.signoff { margin: 22px 0 0; }
footer { display: flex; justify-content: space-between; gap: 10px; margin-top: 18px; padding-top: 6px; border-top: 1px solid #d8dee5; color: #5b6773; font-size: 11px; }
@media print {
  body { background: #fff; padding: 0; font-size: 10.5pt; }
  .page { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; }
  section, table, tr, ul, li, footer { break-inside: avoid; page-break-inside: avoid; }
  thead { display: table-header-group; }
  h1, h2 { break-after: avoid; page-break-after: avoid; }
  footer { break-before: avoid; page-break-before: avoid; }
}
`.trim();

/** The key-number rows that appear in the file: the email text leaves out rows with nothing entered. */
function visibleRows(u: InvestorUpdate): UpdateRow[] {
  return u.rows.filter((r) => {
    if (r.key === 'growth' && r.now === 'not entered') return false;
    if (r.key === 'customers' && r.now === 'not entered') return false;
    if (r.key === 'burnMultiple' && r.now === 'n/a') return false;
    return true;
  });
}

/** The last update's goals and asks that have a status, as the email text reports them. */
function followUps(u: InvestorUpdate): { goals: FollowUpItem[]; asks: FollowUpItem[] } {
  return {
    goals: u.followUp.filter((f) => f.kind === 'goal' && f.status !== null),
    asks: u.followUp.filter((f) => f.kind === 'ask' && f.status !== null),
  };
}

function numbersHtml(u: InvestorUpdate): string {
  const rows = visibleRows(u);
  const prev = u.previous;
  const note = prev
    ? `Change since our ${escapeHtml(prev.period)} update.`
    : 'No earlier update is recorded, so there is nothing to compare with yet.';
  const head = `<tr><th scope="col">Figure</th><th scope="col">Now</th>${prev ? `<th scope="col">${escapeHtml(prev.period)}</th><th scope="col">Change</th>` : ''}</tr>`;
  const body = rows
    .map((r) => {
      const tone = r.tone === 'good' ? ' class="good"' : r.tone === 'bad' ? ' class="bad"' : '';
      return `<tr><th scope="row">${escapeHtml(r.label)}</th><td>${escapeHtml(r.now)}</td>${
        prev ? `<td>${escapeHtml(r.before ?? 'not reported')}</td><td${tone}>${escapeHtml(r.change ?? '–')}</td>` : ''
      }</tr>`;
    })
    .join('');
  return `<section class="numbers">
    <h2>Key numbers</h2>
    <p class="note">${note}</p>
    <table>
      <thead>${head}</thead>
      <tbody>${body}</tbody>
    </table>
  </section>`;
}

function followUpHtml(u: InvestorUpdate): string {
  const prev = u.previous;
  if (!prev) return '';
  const { goals, asks } = followUps(u);
  const section = (title: string, items: FollowUpItem[]): string =>
    items.length
      ? `<section><h2>${escapeHtml(title)}</h2><ul>${items.map((f) => `<li>${escapeHtml(followUpLine(f))}</li>`).join('')}</ul></section>`
      : '';
  return (
    section(`Goals from our ${prev.period} update`, goals) + section(`Asks from our ${prev.period} update`, asks)
  );
}

function listHtml(title: string, items: string[]): string {
  const body = items.length
    ? `<ul>${items.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>`
    : '<p class="muted">None added yet.</p>';
  return `<section><h2>${escapeHtml(title)}</h2>${body}</section>`;
}

function htmlDocument(u: InvestorUpdate, company: string, asOf: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(company)} — Investor update, ${escapeHtml(u.period)}</title>
<style>
${CSS}
</style>
</head>
<body>
<main class="page">
  <header>
    <div>
      <h1>${escapeHtml(company)}</h1>
      <p class="sub">Investor update · ${escapeHtml(u.period)}</p>
    </div>
    <p class="asof">As of ${escapeHtml(asOf)}</p>
  </header>
  ${numbersHtml(u)}
  ${followUpHtml(u)}
  ${listHtml('Highlights', u.highlights)}
  ${listHtml('Lowlights', u.lowlights)}
  ${listHtml('Goals for next month', u.goals)}
  ${listHtml('Asks', u.asks)}
  <p class="signoff">Thank you,<br><strong>${escapeHtml(u.signoff)}</strong></p>
  <footer><span>Generated by FounderKit on ${escapeHtml(asOf)}</span><span>Planning model, not legal or tax advice.</span></footer>
</main>
</body>
</html>
`;
}

function markdownDocument(u: InvestorUpdate, company: string, asOf: string): string {
  const rows = visibleRows(u);
  const prev = u.previous;
  const lines: string[] = [
    `# ${mdText(company)} — Investor update, ${mdText(u.period)}`,
    '',
    `_As of ${mdText(asOf)}_`,
    '',
    '## Key numbers',
    '',
    prev
      ? `Change since our ${mdText(prev.period)} update.`
      : 'No earlier update is recorded, so there is nothing to compare with yet.',
    '',
  ];
  if (prev) {
    lines.push(`| Figure | Now | ${mdCell(prev.period)} | Change |`, '|---|---|---|---|');
    for (const r of rows) {
      lines.push(`| ${mdCell(r.label)} | ${mdCell(r.now)} | ${mdCell(r.before ?? 'not reported')} | ${mdCell(r.change ?? '–')} |`);
    }
  } else {
    lines.push('| Figure | Now |', '|---|---|');
    for (const r of rows) lines.push(`| ${mdCell(r.label)} | ${mdCell(r.now)} |`);
  }
  lines.push('');
  if (prev) {
    const { goals, asks } = followUps(u);
    if (goals.length) {
      lines.push(`## Goals from our ${mdText(prev.period)} update`, '', ...goals.map((f) => `- ${mdText(followUpLine(f))}`), '');
    }
    if (asks.length) {
      lines.push(`## Asks from our ${mdText(prev.period)} update`, '', ...asks.map((f) => `- ${mdText(followUpLine(f))}`), '');
    }
  }
  const section = (title: string, items: string[]): void => {
    lines.push(`## ${title}`, '', ...(items.length ? items.map((s) => `- ${mdText(s)}`) : ['None added yet.']), '');
  };
  section('Highlights', u.highlights);
  section('Lowlights', u.lowlights);
  section('Goals for next month', u.goals);
  section('Asks', u.asks);
  lines.push('Thank you,', `**${mdText(u.signoff)}**`, '', '---', '', `Generated by FounderKit on ${mdText(asOf)}. Planning model, not legal or tax advice.`, '');
  return lines.join('\n');
}

/** Builds the investor update file (HTML or Markdown) for a workspace. Pure and deterministic for a given date. */
export function exportInvestorUpdate(ws: UpdateExportWorkspace, options: UpdateExportOptions = {}): InvestorUpdateExport {
  const format: UpdateExportFormat = options.format === 'markdown' ? 'markdown' : 'html';
  const asOf = options.asOf && /^\d{4}-\d{2}-\d{2}$/.test(options.asOf) ? options.asOf : todayLocal();
  const month = options.month && /^\d{4}-\d{2}$/.test(options.month) ? options.month : asOf.slice(0, 7);
  const company = oneLine(ws.company?.name) || 'Our company';
  const u = buildInvestorUpdate(ws, {
    month,
    today: asOf,
    narrative: ws.updates?.draft ?? null,
    sent: ws.updates?.sent ?? [],
  });
  const content = format === 'html' ? htmlDocument(u, company, asOf) : markdownDocument(u, company, asOf);
  const { goals, asks } = followUps(u);
  const extension = format === 'html' ? 'html' : 'md';
  return {
    fileName: `${slug(company)}-investor-update-${month}.${extension}`,
    format,
    mimeType: format === 'html' ? 'text/html' : 'text/markdown',
    asOf,
    month,
    period: u.period,
    previousPeriod: u.previous ? u.previous.period : null,
    content,
    bytes: new TextEncoder().encode(content).length,
    counts: {
      numbers: visibleRows(u).length,
      highlights: u.highlights.length,
      lowlights: u.lowlights.length,
      goals: u.goals.length,
      asks: u.asks.length,
      followUp: goals.length + asks.length,
    },
  };
}

/** The note the assistant reads alongside the attached file (and the view's download confirmation). */
export function describeInvestorUpdateExport(e: InvestorUpdateExport): string {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const c = e.counts;
  const kind =
    e.format === 'html'
      ? 'one self-contained HTML file (inline CSS, no scripts, no external requests)'
      : 'one Markdown file (plain text, no scripts, no external requests)';
  const compare = e.previousPeriod
    ? ` with the change since the ${e.previousPeriod} update`
    : ' (no earlier update to compare with)';
  return [
    `Investor update ${e.fileName}, for ${e.period} (as of ${e.asOf}): ${kind}.`,
    `It holds ${plural(c.numbers, 'key number')}${compare}, ${plural(c.highlights, 'highlight')}, ${plural(c.lowlights, 'lowlight')}, ${plural(c.goals, 'goal')} and ${plural(c.asks, 'ask')}.`,
  ].join('\n');
}
