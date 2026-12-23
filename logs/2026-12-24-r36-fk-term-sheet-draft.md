# 2026-12-24, round 36: draft term sheet for the next priced round (`term_sheet_draft`)

Branch `r36/fk-term-sheet-draft` (worktree `.claude/worktrees/r36-fk-term-sheet-draft`) from `main` `70047c9`.

## What was asked

Add a read-only MCP tool `term_sheet_draft` (backend/src + server.ts) that takes the round inputs the cap table
modeler already accepts (amount, pre-money valuation, option pool top-up, liquidation preference multiple and type
participating / non-participating, anti-dilution, board seats, pro rata, pay-to-play) and builds a Markdown draft
term sheet for the founder to hand to a lawyer: a header (company name from the saved profile, date placeholder),
the round (amount, pre-money, price per share, post-money, fully diluted shares), the resulting ownership table
(each holder before/after, new investor, pool — reuse the existing cap table round model), and a key terms section
with one-line plain-English explanations of each term and its current value, plus a "not legal advice" line. Also
return `structuredContent` with the computed numbers. No new math: reuse the existing modeler. Bad inputs -> clear
error text (`isError`). Tests: the draft contains the round numbers and the ownership table matching the modeler's
output; a SAFE / note on the cap table converts as the modeler does; invalid inputs error; Markdown escaping of a
company name with Markdown characters. Docs (README tool table + tool counts everywhere asserted, STATUS, CHANGELOG,
ACCURACY if new numbers, log).

## What landed

### Core (`code/src/term-sheet.ts`, re-exported from `@founderkit/core`)

- `buildTermSheetDraft(ws, input, { asOf? })` with types `TermSheetRoundInput`, `TermSheetWorkspace`,
  `TermSheetDraft`, `TermSheetOwnershipRow`, `TermSheetRoundNumbers`, `TermSheetKeyTerms`, `BoardSeats`,
  `BoardSeatsInput`, and `TERM_SHEET_DATE_PLACEHOLDER = '[DATE]'`; `normalizeBoardSeats` fills omitted founder /
  independent seats from the total and checks the seats add up.
- No cap table math of its own: builds the `PricedRound` from the inputs (the same fields as `cap_table_modeler`'s
  round) and calls `computeCapTable` on the saved cap table with the round replacing any saved priced round; later
  rounds, offers and secondary sales are stripped, as in `round_scenarios` / `compare_term_sheets`; the saved
  round's `closeDate` is kept when the input gives none; `asOf` is passed for option vesting. SAFEs and notes
  convert exactly as the modeler does.
- `round`: `{ name, investor, preMoney, investment, postMoney, pricePerShare, newShares, fullyDilutedSharesBefore,
  fullyDilutedSharesAfter, poolTopUp, poolAfter, poolPctAfter }` from the result (`newShares` =
  `newInvestorShares`; pool figures from the pool row).
- `ownership`: the result rows `{ holder, kind, sharesBefore, pctBefore, sharesAfter, pctAfter }` (holders, secondary
  buyers, options granted, converting SAFEs and notes, the unissued pool, pro-rata purchases and the new investor),
  with an empty pool row inserted before the new investor when the cap table has no pool.
- `terms`: `liquidation` (normalised multiple / participating / participationCap / seniority plus
  `offerTermsText`), `optionPool` (top-up shares, percent of post or resulting percent, text), `antiDilution`
  (`type`, label, `modelled: false`; default `broad-based`), `boardSeats` (normalised or null), `proRataPct` (or
  null), `payToPlay` (or null) and `payToPlayText`. Anti-dilution and board seats are stated terms only: the model
  applies anti-dilution to convertible notes, not to the round's preferred stock, and does not model board seats;
  the draft says so in the Notes.
- Markdown: header (`# Term Sheet — <company>`, `**Company:**`, `**Date:** [DATE]`, draft status), `## The round`
  table, `## Ownership` table with a Total row, the converting SAFEs / notes line, `## Key terms` with one line
  per term (name — current value — plain-English explanation), Notes (saved round replaced; stated terms; modeler
  warnings minus the founder-tracking note) and the "not legal advice" line. User-supplied names (company, round,
  investor, holder, pay-to-play names) collapse whitespace, turn `& < >` into entities and backslash-escape
  Markdown punctuation (`\ ` ` * _ [ ] | ~ #`); structured values stay raw.

### Schema and tool (`backend/src/tools/schemas.ts`, `backend/src/tools/captable.ts`, `backend/src/server.ts`)

- `boardSeatsField`: `{ total (1..20, int), investor (0..20, int), founder?, independent? }` strict; checks
  investor <= total and that founder + investor + independent add up (filling the omitted one from the total).
- `termSheetDraftSchema = strictWithHint({...}).superRefine(...)`: `preMoney` and `investment` required (more than 0,
  up to 1e15); `poolTopUp` (the modeler's `{ shares }` / `{ percentOfPost }`, not both) or `targetPoolPct` (0..50,
  not both); `liquidation` (`termsObj`); `antiDilution` enum; `boardSeats`; `proRataPct` 0..100; `payToPlay`
  (modeler shape); `investor`; `roundName`; `closeDate` (calendar date 1970..2100). No `save` field; unknown fields
  refused naming the valid fields.
- Read-only tool `term_sheet_draft` (`READ_ONLY`, `_meta.ui` the cap table view, no view change): `store.load()`,
  `termSheetDraftReport(ws, fields, { asOf: isoDate() })`, returns `payload('captable', ws, draft.markdown, { rawText:
  true, company, round, ownership, terms, warnings, markdown })`. A thrown modeler / validation error becomes
  `fail('Term sheet draft: cannot be computed (...).')` (`isError`); schema errors are errors as on other tools.
- `backend/src/server.ts`: `payload` accepts `extra.rawText: true`, which makes `note` the whole text (not note +
  the view summary) and leaves `rawText` out of `structuredContent`. Used only by `term_sheet_draft`.
- `backend/src/summaries.ts`: `termSheetDraftReport(ws, input, { asOf? })` wraps `buildTermSheetDraft` with the
  workspace's company and cap table.

### Docs

- `README.md` (Cap table feature row, Things to say, `term_sheet_draft` tools-table row, cap table narrative),
  `CHANGELOG.md`, `STATUS.md` (top line), `docs/ACCURACY.md` (last reviewed line, "Draft term sheet" section with
  sources / escaping / tests), `docs/LAUNCH.md` (32 tools: 28 for the model, 4 view-only — catching up the count
  from 30), `infra/app-check.calls.json` (an entry for the new model-facing UI tool).

## Tests

- `code/test/term-sheet.test.ts` (22):
  - sample company, $6M at $24M pre, 10% pool, Lead investor: price 2.04804948, post 30M, new shares 2,929,616.72,
    fully diluted 9,100,000 → 14,648,083.62, pool top-up 1,064,808.36 (pool 10%); rows equal `computeCapTable`'s
    rows (Maya 30.7207%, Jonas 23.8939%, Advisors 0.6827%, options 4.0961%, Cedar 4.5457%, Harbor 6.0609%, pool
    10%, Lead investor (Series A) 20%); Markdown heading, `[DATE]`, round table, ownership rows, Total row, SAFE
    line, all key-term lines and "not legal advice"; structured terms.
  - without a pool top-up: price 2.25274725, postFD 13,317,073.17, pool stays 400,000 (3.0037%), saved round's 10%
    target not inherited; SAFEs Cedar 665,853.66 (5%) and Harbor 887,804.88 (6.6667%); poolTopUp shares 500,000;
    targetPoolPct 10 equals poolTopUp percentOfPost 10.
  - note: Ann 8M, Bo 2M, $1M at 10% from 2026-01-01 to closeDate 2027-01-01 → price 1.89, post 25M, note 582,010.58
    (4.4%), new shares 2,645,502.65, postFD 13,227,513.23, Ann 60.48%, Bo 15.12%, Lead 20%; without a closeDate the
    note converts on principal only (price 1.90); closeDate falls back to the saved round's.
  - replaces the saved round and leaves out later rounds, offers and secondaries; existing holder pro rata (Ann
    250,000 shares, 10%) matches the modeler.
  - liquidation (1x non-participating, 2x participating capped at 3x, uncapped, seniority, 0x no preference);
    anti-dilution (broad-based default, narrow-based, full-ratchet, none; stated only, numbers unchanged); board
    seats (fill from total, both given, invalid seats); pro rata (none, 50%, 0%, 100%); pay-to-play (none and a
    down-round conversion that matches `computeCapTable`).
  - Markdown escaping of company / round / investor / holder names (`Acme *Labs* [Inc.] <b> & Co | #1`); EUR
    currency; warnings (founder-tracking note left out); invalid inputs (empty cap table, bad preMoney /
    investment / antiDilution / boardSeats / proRataPct / poolTopUp, both pool fields, pool too large, SAFEs at
    95%+); input not mutated.
- `backend/test/term-sheet.test.ts` (10): schema accepts minimal and full inputs; requires preMoney and investment;
  `save` and `amount` refused naming the valid fields; bad values name the field (pool, liquidation, antiDilution,
  boardSeats, proRataPct, payToPlay, investor, roundName, closeDate); JSON schema descriptions / bounds / required;
  report on the sample workspace (heading, numbers, ownership rows, terms, replaced-round note); escaping a saved
  profile name; clear errors for an empty cap table / bad preMoney / pool too large.
- `backend/test/server.e2e.test.ts` (+3; tool list 32 with `term_sheet_draft: [true, false, true]`): sample draft
  text + structured numbers, nothing saved; saved profile name escaped and a post-money SAFE (Northwind Angels
  1,111,111.11 shares, 8%; price 1.8; postFD 13,888,888.89) with the saved round name, nothing saved; bad arguments
  and an empty cap table are errors, nothing saved.
- Updated: `backend/test/http.e2e.test.ts` (32), `backend/test/readonly.test.ts` (the new read-only tool, called
  with `preMoney` and `investment`; required fields checked), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r36-fk-term-sheet-draft` (a copy of the worktree with `node_modules` copied from the
round 35 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **131 files, 1827 passed, 1 skipped (1828)**
  (35 new tests: 22 core + 10 backend + 3 e2e; the rest existing, all green); frontend and backend builds ok;
  `demo:build` ok.
- Targeted before the full run: `code/test/term-sheet.test.ts` (22 passed), `backend/test/term-sheet.test.ts` (10
  passed), `backend/test/readonly.test.ts` + `backend/test/app-check-calls.test.ts` + `backend/test/http.e2e.test.ts`
  (19 passed), `backend/test/server.e2e.test.ts` (149 passed, 3 new).
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as rounds 33–35).
- Not merged or pushed.

## Not done / left

- Anti-dilution and board seats are stated in the draft only: the cap table model applies anti-dilution to
  convertible notes (not the round's preferred stock) and does not model board seats, so they do not change the
  ownership numbers; the draft's Notes say so.
- Like `round_scenarios` and `compare_term_sheets`, the round replaces any saved priced round; later rounds, offers
  and secondary sales are left out, and the saved round's pool target is not inherited (omitted `poolTopUp` /
  `targetPoolPct` = no top-up).
- The date is a `[DATE]` placeholder, as asked; no `asOf` or date argument fills it.
- No frontend change; the tool opens the existing cap table view through `_meta.ui`.
