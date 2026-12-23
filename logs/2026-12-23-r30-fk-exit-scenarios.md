# 2026-12-23, round 30: exit scenarios — proceeds per holder across several exit prices

Branch `r30/fk-exit-scenarios` (worktree `.claude/worktrees/r30-fk-exit-scenarios`) from `main` `9fa31d1`.

## What was asked

Add a library function and a new MCP tool that take `exitPrices` (array of positive numbers, 1 to 20 entries)
and, for each price, return total proceeds and each holder's proceeds (preferred/common split where relevant,
notes, SAFEs, option strikes and vesting-aware payouts — reusing the existing exit waterfall, not reimplementing
it), plus the multiple of invested capital where meaningful. Text summary: a compact aligned table. Structured
output: `{ scenarios: [{ exitPrice, total, holders: [{ holder, proceeds, kind? }] }] }`. Validation: non-empty,
positive finite numbers, max 20, clear errors. Tests: hand-computed numbers for a small cap table with SAFE, note
and option grants (vested/unvested) at 3 exit prices, validation errors, a tool round trip through the server.
Docs: README tools table, STATUS, CHANGELOG, ACCURACY, this log.

## What landed

### Core (`code/src/waterfall.ts`, re-exported from `code/src/captable.ts` / `@founderkit/core`)

- `exitScenarios(result, exitPrices, opts?: { dissolution? })` and `MAX_EXIT_PRICES = 20`, types
  `ExitScenario` and `ExitScenarioHolder`.
- Each price calls `exitWaterfall(result, price, { breakpoints: false })` (the existing split; no math of its own).
  For each price: `exitPrice`, `total` (sum of the payouts = the exit price less the in-the-money options' strike
  cash), `holders: [{ holder, proceeds, kind, invested?, multiple? }]`, `strikeCash`, `stable`.
- Payouts are grouped by holder name (two grants to one person add up; `kind` is the largest payout's kind).
  `invested` is the preferred, SAFE, note or round money — a note's principal (interest is a return on it) — or
  `shares x strike` for an in-the-money option grant (an out-of-the-money option is not exercised, so nothing);
  common stock has none. `multiple = proceeds / invested` only when `invested > 0`.
- Validation in core too: empty list, more than 20, or any price not a positive finite number throws with the
  index and what was wrong.

### Tool (`backend/src/tools/captable.ts`, `backend/src/tools/schemas.ts`)

- New read-only tool `exit_scenarios` (annotations `READ_ONLY`, `_meta.ui` the cap table view):
  `exitPrices` (1 to 20 positive finite numbers, `exitPricesField` in schemas, bounded and described) and optional
  `exitDate` (YYYY-MM-DD: accrues note interest and measures option vesting at the exit date when the round has
  no `closeDate`). Reads the saved cap table, computes `computeRoundPath` (later rounds, `asOf: today`), and returns
  `payload('captable', ws, table, { scenarios })` — nothing is saved.

### Text (`backend/src/summaries.ts`)

- `exitScenarioReport(ws, exitPrices, { exitDate?, asOf? })` → `{ scenarios, lines }`: a heading, an aligned table
  of exit prices by holder (up to 8 holder columns; the rest summed as "Others"; all holders in `scenarios`), a
  second aligned table of the multiple of invested capital (holders with a multiple only; `–` where out of the
  money), and notes on the strike cash to the company, unstable conversion choices, pre-round note debt (with the
  exit date or that interest is not counted without one) and option vesting. Errors become a single line
  ("Exit scenarios: cannot be computed (...)").

### Docs

- `README.md` (tools table row for `exit_scenarios`, exit payout section), `STATUS.md` (top line),
  `CHANGELOG.md`, `docs/ACCURACY.md` (last reviewed, a row in the Exit waterfall table and an independent-check
  bullet), `docs/LAUNCH.md` (20 tools: 16 for the model, 4 view-only), `infra/app-check.calls.json` (an entry so
  the app-check calls test and `check:app` cover the new tool).
- No view change: the tool is read-only and the cap table view's single-exit waterfall is unchanged.

## Tests

- `code/test/exit-scenarios.test.ts` (12, hand-computed in the comments):
  - pre-round cap table: Alice 8M common, Northwind Angels $1M post-money SAFE at a $10M cap, Bridge Fund $500K
    note at 10% from 2025-01-01, Carol 1M options at $0.10 with 48-month vesting and a 12-month cliff, exit date
    2026-01-01 (250,000 vested / 750,000 unvested). $2M: Alice $450,000, SAFE $1M (1x), note $550,000 (1.1x),
    option $0 out of the money (no multiple). $5M: Alice $3,345,454.55, option $79,545.45 (3.18x on the $25,000
    strike), SAFE $1M, note $550,000, total $4,975,000 + $25,000 strike cash. $20M: SAFE converts for
    $1,945,000 (1.95x), Alice $16,974,545.45, option $505,454.55 on 250,000 vested shares only (20.22x), total
    $19,975,000 + $25,000. Without an exit date: principal only.
  - priced round (Founders 8M, 1M options, Series A $3M at $9M pre): $2M / $6M / $20M match `waterfall.test.ts`.
  - two grants to one holder add up (invested $50,000, 3.62x); dissolution passes through; validation errors.
- `backend/test/exit-scenarios.test.ts` (10): `exitPricesField` accepts 1 to 20 and refuses empty, 21, 0, negative,
  NaN, Infinity, over 1e15, non-numbers and unknown fields with the path and message; the text table (rows,
  alignment, multiple table, strike/debt/vesting notes, currency), structured scenarios, no-date and empty cap
  table messages.
- `backend/test/server.e2e.test.ts` (+3, and the tool list now 20 with `exit_scenarios: [true, false, true]`):
  `cap_table_modeler` saves the cap table, `exit_scenarios` returns the hand-computed structured scenarios and
  text and leaves the file byte for byte the same; bad prices and dates are refused; an empty cap table says it
  cannot be computed.
- Updated: `backend/test/server.e2e.test.ts` (tool count 20, annotations), `backend/test/http.e2e.test.ts` (20),
  `backend/test/readonly.test.ts` (the new read-only tool is called with its `exitPrices` and still writes
  nothing), `infra/app-check.calls.json`.

## Gates

- In `~/.cache/vibe-r13/r30-fk-exit-scenarios` (copy of the worktree with the main checkout's `node_modules`),
  direct at `nice -n 19` (the heavy queue waits for load under 80; load was 265-354): `npm run typecheck` clean;
  `npm run build` and `npm run demo:build` ok; `npx vitest run` — **102 files, 1432 passed, 1 skipped (1433)**.
- Targeted: `code/test/exit-scenarios.test.ts` (12), `backend/test/exit-scenarios.test.ts` (10),
  `backend/test/readonly.test.ts` (7), `backend/test/server.e2e.test.ts` + `backend/test/http.e2e.test.ts`
  (127), `backend/test/app-check-calls.test.ts` (2).

## Not done / left

- The cap table view does not draw the multi-price scenarios (the tool is read-only; the view keeps its single
  exit value). A future round could show `structuredContent.scenarios` there.
- Multiples use the note's principal, not principal + interest; preferred, SAFE and round money as invested;
  an option's exercise cost only when in the money. Common stock has no invested capital and no multiple.
- Not merged or pushed (the lead merges).
