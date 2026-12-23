# Decision: printable one-page company summary as one self-contained HTML file

Date: 2026-12-23 (round 31). Branch `r31/fk-summary-html`.

## Context

Founders need a one-page snapshot to print, send or bring to an investor meeting: who owns what, the option pool,
the latest round, how long the cash lasts and the key metrics. FounderKit already has the numbers in its views and
text summaries, and an OCF export for moving the cap table to another system. A separate HTML file that opens
anywhere (no server, no network) is the simplest printable output.

## Decision

- **Core** (`code/src/summary-html.ts`): `exportSummaryHtml(ws, { asOf?, startMonth? })` returns
  `{ fileName, asOf, html, bytes, roundName, counts }`; `describeSummaryExport(e)` is the note for the model.
  Pure and deterministic for a given as-of date; shared by the server tool and the view button.
- **One self-contained file**: inline `<style>` only, no `<script>`, `<link>`, `<img>`, `src`, `href`, `url(...)`,
  `@import` or external URL. `<title>`, `<meta charset>`, `<meta viewport>`. A4 `@page` and `@media print`
  page-break rules (sections, tables, rows and footer not split; headings kept with content; table header repeated).
  File name: `<company slug>-summary-<as of>.html`.
- **Same computed values as the views and summaries** (no new formula):
  - ownership rows and option pool: `computeCapTable` rows (or `computeRoundPath`'s final cap table and last stage
    when `laterRounds` are set); table sorted by fully diluted % after; total row = sum of rows (shares) and exact
    sum of percentages; `fmtStakePct` so a real stake that rounds away reads "<0.1%";
  - latest round: the priced round (or the last later round) — amount, pre-money, post-money, price per share;
  - runway: `simulateRunway` on `runwayWithOptionCash(runway, capTable)` with month 1 = `asOf`'s month, as the
    runway view and `runwayLines`; "not entered yet" / "no recurring burn yet" handled in words;
  - key metrics: only filled-in values — `updateFigures` / `updateRows` (MRR, MoM MRR growth, customers, burn
    multiple, round committed) and `computeMetrics` (the graded SaaS metrics), as the update and metrics views.
- **Escaping**: `escapeHtml` on every text (company, stage, holder, round, investor, metric labels and values):
  `& < > " '` to numeric entities; no user text enters the `<style>` block.
- **Tool** (`export_summary`, read-only, no required args, optional `asOf` YYYY-MM-DD): attaches the HTML as a
  `text/html` resource (`file:///<fileName>`), opens the overview view, returns `summaryExport` in
  structuredContent and a note (with the sample warning when the workspace is the bundled sample).
- **View**: the overview view has "Download company summary (HTML)" (`data-act='export-summary'`), built by the
  same `exportSummaryHtml`; `main.ts` hands the bytes to the host's `ui/download-file` when offered, else saves from
  the page (`text/html` Blob), and shows the notes under the button.

## Left out

- No PDF generation (the browser's print to PDF does it), no charts, no investor-update narrative, no share-link
  data, no web-demo-specific download check (the view button is exercised by the frontend test).
- The summary does not show later-round stages one by one; with `laterRounds` it shows ownership and the latest
  round after the last one.
