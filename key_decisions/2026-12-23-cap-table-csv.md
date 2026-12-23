# Cap table CSV export and round-trip import

Date: 2026-12-23. Status: **decided by Claude for the owner, pending owner review** (round 30, branch
`r30/fk-csv`).

## Context

FounderKit already imported a plain holders CSV (a name and a shares count, forgiving, rows skipped with a
warning) and exported/imported the whole cap table as OCF. A founder could not get a spreadsheet-friendly file of
the cap table's shareholders and option grants back out, or paste one back in, and the plain CSV import lost option
grants, ids, strike prices, exercised shares and vesting.

## Decisions

1. **One holders CSV with a fixed header and column order** (`code/src/captable-csv.ts`):
   `type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound`. A `holder`
   row carries id, name, kind, shares; an `optionGrant` row carries id, holder, kind, shares, strikePrice, exercised,
   grantDate, totalMonths, cliffMonths and afterRound. The columns named in the brief (`id/name`, `kind`, `shares`,
   and for grants `holder`, `shares`, `strikePrice`, `exercised`, `kind`, `grantDate`, `totalMonths`,
   `cliffMonths`) are all there in one stable order; `type` makes each row unambiguous (a grant has a `holder`, a
   shareholder a `name`), and `id` + `afterRound` let a round trip keep saved ids and the after-round flag.
2. **Round trip first**: holders in saved order then option grants in saved order; ids preserved; absent option
   grant `kind`, `exercised` 0, absent vesting and `afterRound` false written blank (exercised 0) and read back as
   absent, so the imported rows equal the exported rows; a holder's blank kind reads `other` (the store default).
3. **Quoting**: RFC 4180 — a cell with a comma, double quote, CR/LF or leading/trailing whitespace is quoted and
   quotes doubled. UTF-8 output, `\n` line endings; import accepts CRLF and a BOM, blank/trailing lines, the known
   columns in another order and optional columns omitted.
4. **Strict import, all-or-nothing**: unknown, duplicate or missing headers, bad numbers, kinds, types, dates or
   vesting combinations, ids too long or duplicated, too many fields, more than 1,000 holders or 200 grants are
   refused as `Line N: ...`; on any error the parser returns no rows and the tools write nothing. Bounds mirror the
   model schemas (`shares` 0..10^13, grant shares above 0, `strikePrice` 0..10^12, vesting months 0..600, dates
   1970-01-01 to 2100-12-31).
5. **Wiring like OCF**: `export_cap_table_csv` (read-only model tool, attaches `<company>-<date>.cap-table.csv`) and
   `import_cap_table_csv` (preview unless `save: true`, like `import_financials`) in
   `backend/src/tools/captable-csv.ts`; `fk_import_holders` takes `capTableCsv` or a `csv` whose header is this
   format and replaces holders and option grants (never appends); the view gets **Download cap table CSV** beside
   the OCF download and its **Import from CSV** box detects the format; the web demo's own-company mode gets the
   same CSV button.
6. **Scope**: the CSV replaces `holders` and `optionGrants` only and does not carry preferred terms, pro rata
   rights, SAFEs, notes, the pool, rounds, later rounds, secondaries or offers. When saved holders with preferred
   terms or a pro rata right are replaced, the reply says they were cleared; OCF remains the whole-cap-table format
   (it carries preferred terms, not pro rata).

## Tests

`code/test/captable-csv.test.ts` (16), `backend/test/captable-csv.test.ts` (3),
`backend/test/server.e2e.test.ts` (4 new), `frontend/test/captable-csv.display.test.ts` (2).
