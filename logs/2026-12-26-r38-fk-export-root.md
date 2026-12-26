# 2026-12-26, round 38: export a founder's numbers as CSV (`export_financials_csv`)

Branch `r38/fk-export-root` (worktree `.claude/worktrees/r38-fk-export-root`) from `main` `d438cd3`.

## What was asked

Export a founder's numbers as CSV — runway table, cap table and vesting in one download. Add a read-only MCP tool
`export_financials_csv` (code/src + backend/src) with a required `kind`: `runway` (the runway_table rows: month,
cash, revenue, costs, net burn, end cash), `cap_table` (the same rows `export_cap_table_csv` exports — reuse it
rather than duplicate), `vesting` (every option grant's month-by-month vested/unvested shares — reuse
`vestingSchedule`), or `all` (one CSV with a section per kind, separated by a blank line and a `# kind` header
line). RFC 4180 quoting, CRLF or LF consistent with `export_cap_table_csv`, numbers plain (no currency symbols),
dates ISO. Returns the CSV text + `structuredContent { kind, rows, columns, csv }`. Bad kind -> clear error.
Read-only. Tests: each kind's CSV header and a sample row matches the underlying tool's numbers; quoting of a
company/holder name with commas and quotes; "all" has three sections; bad kind error; empty workspace message.
Docs: README tool table + counts everywhere asserted, STATUS, CHANGELOG, log.

## What landed

### Core (`code/src/financials-csv.ts`, re-exported from `@founderkit/core`)

- `exportFinancialsCsv(ws, { kind, asOf?, month?, months? })` -> `{ kind, asOf, month, fileName, csv, rows, columns,
  empty, sections }`, and `describeFinancialsCsv(e)` for the tool's note. No new math:
  - **`runway`**: the same plan `runway_table` builds (`runwayWithOptionCash` puts the option exercise cash from
    the cap table in cash today, month 1 labelled with the current month) through `runwayTable` and the new shared
    `runwayTableMonthRows` (moved out of `summaries.ts`, so `runway_table` and the export compute `costs` once).
    Header `month,cash,revenue,costs,netBurn,endCash`; `cash` is the month's starting cash; default 12 months,
    optional `months` 1..120 capped at `horizonMonths`. `not-started` -> empty.
  - **`cap_table`**: `exportCapTableCsv(ws, { asOf })`'s own text (header `type,id,name,kind,shares,holder,
    strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound`, holder rows then optionGrant rows) and the
    same file name `<company>-<as of>.cap-table.csv`; empty when no holders and no option grants.
  - **`vesting`**: `vestingSchedule(capTable, { asOf })` for every grant (no filter), one row per vesting month
    `grantId,holder,month,date,shares,vested,unvested`: `month` is the vesting month (the cliff, then each month),
    `date` the vesting date (ISO), `vested` cumulative, `unvested = shares - vested`. A grant without a vesting
    period gets one row with `month` and `date` blank and all its shares vested. Empty when no option grants.
  - **`all`**: the three sections in order, each headed `# runway`, `# cap_table`, `# vesting`, separated by one
    blank line, LF and one final newline. One empty section keeps its header row only; `empty` only when all three
    are empty. `rows` is the sum of the sections' data rows; `columns` the union of their columns (first-seen order).
- Quoting: `quoteCell` in `captable-csv.ts` is now exported as `csvQuoteCell` and reused for holder names, grant ids
  and dates, so every export quotes the same way (comma, quote, CR/LF, leading/trailing space; quotes doubled).
  Numbers are plain (`String(n)`) and dates ISO. A bad `kind` throws `kind must be one of runway, cap_table,
  vesting, all; got "nope".` (the schema enum refuses it first over MCP).
- `runwayTableMonthRows(table)` added to `code/src/runway.ts`; `runwayTableReport` in `backend/src/summaries.ts`
  now calls it (same numbers, no duplicated `costs` formula).

### Tool (`backend/src/tools/financials-csv.ts`, `backend/src/tools/schemas.ts`, `backend/src/server.ts`)

- `financialsCsvSchema = modelInput({ kind: enum(runway, cap_table, vesting, all) required, asOf?, months? })`
  (bounded asOf 1970..2100, months 1..120, closed input: unknown fields refused).
- Read-only tool `export_financials_csv` (`READ_ONLY`, `_meta.ui` the app, no view change): `store.load()`,
  `exportFinancialsCsv(ws, { kind, asOf: asOf ?? isoDate(), month: currentMonth(), months })`. Text: the note
  (with the bundled-sample note when `ws.isSample`) and the CSV text (`rawText: true`); the CSV is also attached as
  a `text/csv` resource named `<company>-<as of>.<kind>.csv` (`.financials.csv` for `all`). `structuredContent`
  adds `{ kind, rows, columns, csv }`. View by kind: `runway`, `captable` (cap_table, vesting), `overview` (all).
- Empty (nothing saved for the requested kind): a normal result (not an error) whose text is
  `financialsCsvEmptyMessage(kind)` — "Nothing to export yet: ..." naming the tab to fill — with
  `{ kind, rows: 0, columns: [], csv: '', empty: true }` and no attachment. A bad kind is a validation error naming
  `kind`.

### Docs

- `README.md` (Things to say, tools-table row, a new "Financials CSV" section, the narrative bullet), `STATUS.md`
  (top line), `CHANGELOG.md`, `docs/ACCURACY.md` (Last reviewed line + "Financials CSV" section: sources, rules,
  tests, limits), `docs/LAUNCH.md` (34 tools: 30 for the model, 4 view-only), `infra/app-check.calls.json` (an entry
  for the new model-facing UI tool).

## Tests

- `code/test/financials-csv.test.ts` (14): hand-checked runway rows (`1,600000,0,60000,60000,540000`; month 10
  `10,60000,0,60000,60000,0`), month-for-month agreement with `runwayTableMonthRows` on a growing plan with a 78%
  margin (cost of revenue in `costs`) and $25,000 option exercise cash, default 12 / `months` cap at the horizon,
  `not-started` and cash-only; cap table equal to `exportCapTableCsv` text and file name, quoting of
  `Ada, "The CEO" Lovelace` and `Northwind Ventures, LP`, empty and holder-only; vesting rows against
  `vestingSchedule` (37 months from the 12-month cliff: month 12 `2026-01-01` 250,000 vested / 750,000 unvested,
  month 13 270,833, month 48 `2029-01-01` all vested) plus a non-time-based grant (one row, month/date blank);
  `all` three sections under `# runway`, `# cap_table`, `# vesting` separated by blank lines, a section header-only
  when empty, empty only when all three are; bad kinds (7 values); quotes, newlines and edge spaces in names;
  no input mutation, defaults and a Workspace-shaped source; descriptions.
- `backend/test/financials-csv.test.ts` (9): schema (required `kind`, the four kinds, `asOf`/`months` bounds,
  unknown fields refused by name); over in-memory MCP on a saved workspace: runway rows equal `runway_table`'s
  `months` to the cent, attached resource and text, read-only, `months`; cap table equals `export_cap_table_csv`'s
  attached text and columns with quoted names; vesting equals `vesting_schedule`'s schedule; `all` sections and
  counts; bad kind / missing `kind` / unknown field as errors, nothing saved; empty workspace message per kind and
  the header-only empty sections in `all` when only runway is set; the sample note and the view by kind.
- `backend/test/server.e2e.test.ts` (+2 over stdio; tool list 34 with `export_financials_csv: [true, false, true]`):
  each kind matches `runway_table`, `export_cap_table_csv` and `vesting_schedule` and saves nothing; bad kind and
  the empty workspace message per kind.
- Updated: `backend/test/readonly.test.ts` (the new read-only tool with `{ kind: 'all' }`, required `['kind']`),
  `backend/test/http.e2e.test.ts` (34), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r38-fk-export-root` (a copy of the worktree with `node_modules` copied from the main
repo).

- Typecheck: clean (`tsc --noEmit` on code, backend and frontend).
- Full suite: **136 files, 1937 passed, 0 failed, 0 skipped** (`vitest run --maxWorkers=2` at nice 19). Note: the
  same run through `sh ~/.cache/vibe-r13/heavy.sh founder npm test` was paused repeatedly (load above 120 from a game
  running on the machine) and pushed two slow tests past vitest's 600 s timeout (`offers.test.ts` random sweep, the
  `setup.test.ts` entry point spawn); both passed standalone and in this full run.
- Targeted: `code/test/financials-csv.test.ts` (14), `backend/test/financials-csv.test.ts` (9),
  `backend/test/readonly.test.ts` (7), `backend/test/http.e2e.test.ts` (10), `backend/test/app-check-calls.test.ts`
  (2), `backend/test/server.e2e.test.ts` (154, 2 new).
- `npm run build` and `npm run demo:build` ok (view 711.70 kB, gzip 206.57 kB).
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as rounds 33–37).
- Not merged or pushed.

## Not done / left

- No new view button or export panel: the tool is called from chat and attaches the CSV; the existing "Download cap
  table CSV" in the cap table view is unchanged (its file is the `cap_table` kind byte for byte).
- `all` is not an import format: `import_cap_table_csv` skips the `# kind` lines as comments and then refuses the
  runway header as unknown columns; import the `cap_table` kind instead.
- Like `export_cap_table_csv`, the export writes what is saved, so on the bundled sample it exports the sample
  numbers with a note (unlike `runway_table`, which blanks the sample).
- The runway rows are the saved plan with no field overrides (use `runway_table` for a what-if); SAFEs, notes,
  preferred terms, the option pool and rounds are not part of any section (use OCF for the whole cap table).
