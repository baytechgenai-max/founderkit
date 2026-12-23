# 2026-12-23, round 27: convertible notes — accrued interest in the debt before a priced round

Branch `r27/fk-convertible-note` (worktree `.claude/worktrees/r27-fk-convertible-note`) from `main` `06b4349`.
Rules in `.lead/ROUND20.md`. Decision record: `key_decisions/2026-12-23-note-debt-accrued-interest.md`.

## What was asked

Add convertible notes as a funding instrument alongside SAFEs and priced rounds (principal, interest rate
compounding, maturity, valuation cap, discount; converting at the next priced round at the better of cap price and
discount price on the round's pre-money, accrued interest converting too; shown in the cap table, the dilution
path and exit waterfalls as shares, or in a dissolution repaid principal + accrued interest only; core + MCP
schema/store + OCF export/import + view + docs + tests + e2e).

## What already existed (rounds 4, 20, 21, 22, 23, 25)

Almost all of the brief was already on `main` and was verified rather than rebuilt:

- `ConvertibleNote` (`code/src/captable.ts`): principal, `interestRatePct`, `compounding: 'simple' | 'annual'`
  (Actual/365 Fixed), `issueDate`, `maturityDate` (a warning when the round closes later), pre-money `cap`,
  `discountPct`, `proRataPct`, `mfn`, `antiDilution`. Converts in the next priced round on principal + accrued
  interest at the lowest of cap price, discount price and round price; shown in the cap table, the dilution path
  (`computeRoundPath`), later rounds (anti-dilution), the term-sheet comparison and the exit waterfall as
  preferred shares (own series, or the round's series at the round price).
- MCP: `cap_table_modeler` and `compare_term_sheets` take `notes`; store repair and ids (`note-...`); OCF export
  and import (simple Actual/365, annual compounding, MFN; maturity not in OCF 1.2.1, listed as not carried);
  view notes editor/table with Compounding, Anti-dilution and MFN selects; docs, tests, e2e.
- The one place where the code differed from the brief: **before a priced round a note was repaid its principal
  only** ("interest and any repayment premium are not counted", a stated simplification from round 4), in both a
  sale and a Dissolution Event. The brief asks for "principal + accrued interest only".

## What this round changed

**Before a priced round a note is debt repaid its principal + interest accrued to the exit date.**

- Core (`code/src/captable.ts`): `CapTableInput.exitDate?: string` (YYYY-MM-DD; a query like `exitValue`, never
  saved). Without a round, `noteInterest(principal, rate, issueDate, exitDate, compounding)` accrues on the
  note's own terms (Actual/365 Fixed; simple, or annual compounding once per full 365 days — the same function
  the round uses); the note's exit class is its `amount` (principal + interest) at the debt seniority, so a sale
  or a dissolution repays principal + interest ahead of every SAFE and share, pro rata to each note's amount if
  short. Without `exitDate` the debt is the principal only (every existing number unchanged). With a round the
  exit date is ignored (the notes convert on interest to `closeDate`). Warnings: an exit date after
  `maturityDate` (still repaid with interest to the exit date, "as if extended", as for a round after maturity),
  an exit date before the issue date or no issue date (no interest); a date outside 1970-01-01 to 2100-12-31 is
  refused, as note and round dates are. `NoteConversion.interest` / `days` / `amount` carry the accrued figures
  before a round too; an annual-compounding insight says what compounding adds over simple.
- MCP (`backend/src/tools/captable.ts`, `summaries.ts`, `server.ts`): `cap_table_modeler` takes
  `exitDate` (ISO date, schema-validated; with `exitValue`). The exit text and the dissolution note say
  "principal plus interest accrued to <date> as debt" (or "interest is not counted without an exit date"); a sale
  before a round gets its own debt line; the cap table summary is computed with the exit date too; the view gets
  `exitDate` in `structuredContent`. Not saved (asserted on disk).
- View (`frontend/src/main.ts`, `ui/types.ts`, `ui/views/captable.ts`): an Exit date field next to the exit value
  and the Event select (view-only state like both; a model result's `exitDate` is shown, any other result clears
  it). With an exit date and no round the cap table is computed with it: the notes table shows interest, days and
  the debt (column "Debt" instead of "Converts"), the warning and exit note say "principal plus interest accrued
  to <date>", and the exit waterfall pays it first. After a priced round the date changes nothing.
- Docs: `docs/ACCURACY.md` (Interest, Sale or dissolution before a round, Dissolution Event rows, limits, a new
  hand-computed check paragraph), `README.md`, `CHANGELOG.md`, `key_decisions/2026-12-23-note-debt-accrued-interest.md`.
- OCF export/import, store and the SAFE-side code are unchanged (`exitDate` is a query, not workspace data).

## Tests added (16 new tests, 1 new file)

All new tests fail on the code before this branch except the unchanged-default guards.

- `code/test/captable.note-debt.test.ts` (12, hand-computed in comments): one year simple ($1M at 10% → $100,000
  interest, $1.1M debt in a sale and a dissolution; $600K short exit; $0); no exit date → principal only; leap year
  366 days ($100,273.97); annual compounding 730 days $583,200 against $580,000 simple, and 731 days (leap day)
  $583,327.82; two notes with different rates share a short exit pro rata ($620K of $775K → $220,000 / $400,000);
  exit date before issue date / no issue date; debt before a SAFE ($8M dissolution: note $1.1M, SAFE $500,000,
  founders $6.4M; sale: SAFE converts $690,000, founders $6.21M); after a priced round the exit date is ignored
  (972,000 shares, total 12,465,000, same payouts and later-round path); exit date after maturity warns; date
  outside range refused.
- `backend/test/dissolution.test.ts` (+2): exitDate text in a dissolution and a sale (and without it); a SAFE and
  a note with exitDate, and after a round the exit date changes nothing.
- `backend/test/server.e2e.test.ts` (+1, +1 description assertion): `cap_table_modeler` with `exitValue` +
  `dissolution` + `exitDate` over stdio: payouts, text, `structuredContent.exitDate`, not saved, sale line, no
  date, bad dates refused (`2026-02-30`, `0202-01-01`); the description names `plus interest accrued to exitDate
  when given`.
- `frontend/test/notes.display.test.ts` (+1, 2 updated): exit date field, notes table interest/days/Debt column,
  warning, exit payouts ($540K note, $9.46M founders), assistant text agrees; the no-date wording.
- `frontend/test/dissolution.display.test.ts` (1 updated): the no-date debt sentence.

## Gates

Load averages were 82–108, so the shared `heavy.sh founder` queue would not start (it starts only under load 80);
as the round brief allows, `npm run verify` ran directly at `nice -n 19` in the cache copy
`~/.cache/vibe-r13/r27-fk-note` (Node 24.22), noted here.

- `npm run verify`: **pass** (exit 0): typecheck of code, backend and frontend clean; vitest **91 files, 1313
  passed, 1 skipped (1314)** (main `06b4349`: 90 files, 1297 passed, 1 skipped (1298); this branch adds 1 file
  and 16 tests); frontend build (`dist/app.html` 638.09 kB / 185.93 kB gzip) and backend build (`dist/index.js`
  2.0 MB) ok; web demo built (`infra/web-demo/dist`, 6 files, `host.js` 1,184,711 bytes, `app.html` 638,097 bytes).
  Logs `/tmp/r27-fk-verify.log` (before the last view tweak) and `/tmp/r27-fk-verify2.log`.
- `npm run demo:check`: **pass, 75 passed, 0 failed** (exit 0), run from the cache copy against the verify #2 build
  with a scratch-only `infra/web-demo/check.r27.mjs` (a copy of `infra/web-demo/check.mjs` adding
  `--use-mock-keychain --password-store=basic` to Chrome's launch; not committed), headless Chrome under
  `lockf /tmp/headless-browser.lock` at nice -n 19, `PLAYWRIGHT_CORE=~/.cache/vibe-r18/check/node_modules/playwright-core`.
  Log `/tmp/r27-fk-demo.log`, screenshots `/tmp/r27-fk-shots` (29). The demo's sample workspace has a priced round
  and no notes, so its numbers are unchanged; the Exit date field is covered by the view tests
  (`frontend/test/notes.display.test.ts`) and the tool over stdio by the e2e test (`backend/test/server.e2e.test.ts`).

## Left out

- A note's own maturity terms (repayment, set-price conversion, extension), a repayment premium ("exit multiple"),
  cash-paid interest, day counts other than Actual/365, notes issued between priced rounds — unchanged.
- OCF has no maturity date field; `exitDate` is a query and is not exported.
- The demo's sample workspace has a priced round and no notes, so the demo numbers are unchanged.
