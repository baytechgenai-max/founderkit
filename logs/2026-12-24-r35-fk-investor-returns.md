# 2026-12-24, round 35: what do investors make? — per-investor returns across exit prices (`investor_returns`)

Branch `r35/fk-investor-returns` (worktree `.claude/worktrees/r35-fk-investor-returns`) from `main` `b62579c`.

## What was asked

`exit_scenarios` already gives proceeds per holder at 1 to 20 exit prices. Add a read-only MCP tool
`investor_returns` (backend tool, schemas, summaries; core in `code/src`) that takes `exitPrices` (1 to 20
positive numbers, same as `exit_scenarios`) and returns, per investor holder (preferred investors, SAFE holders,
note holders, round investors — anyone who put money in, using the invested amounts the cap table already tracks:
preferred invested, SAFE purchaseAmount, note principal, round amounts): the invested amount, proceeds at each
exit price (reuse `exitScenarios`), the multiple (proceeds / invested, rounded) at each price, and the best and
worst multiple across the range. Common shareholders and founders go in a separate "Founders and common" total
(no invested amount) and the text says so. Text: a table (investor, invested, a column per exit price with the
multiple in parentheses) and a one-line summary; structured output `{ exitPrices, investors: [{ holder, invested,
proceeds: [...], multiples: [...] }], common: {...} }`. Reuse the waterfall (no separate math). Tests: hand-computed
on the sample company, a SAFE/note investor included, zero-invested holders handled, validation errors. Docs + log.

## What landed

### Core (`code/src/waterfall.ts`, re-exported from `code/src/captable.ts` / `@founderkit/core`)

- `investorReturns(result, exitPrices, opts?: { dissolution? })`, types `InvestorReturn`, `CommonReturn`,
  `InvestorReturns` and `COMMON_LABEL` (`'Founders and common'`).
- Calls `exitScenarios(result, exitPrices, opts)` (the exit waterfall; no split or multiple math of its own).
  Holder names are classified once across all prices: an **investor** is a non-option holder with `invested > 0`
  from the exit scenarios (preferred stock's invested, a SAFE's Purchase Amount, a note's principal, the round
  investment, a pro-rata purchase) — whatever the holder's `kind`, so a founder holding preferred stock counts.
  Common stock, founders, advisors, employees, **option grants** (a strike is an exercise cost, not an
  investment; excluded even when in the money) and any investor row with 0 invested are summed in
  `common: { label, holders, proceeds }`, which has no invested amount and no multiple.
- Per investor: `holder`, `kind`, `invested`, `proceeds` (in the order of `exitPrices`), `multiples`
  (proceeds / invested, rounded to 2 decimals), `bestMultiple` / `bestAt` and `worstMultiple` / `worstAt`
  (computed from the exact multiples, rounded; the first price on a tie).
- Validation is `exitScenarios`' (empty list, more than 20, any price not a positive finite number, with the index
  and what was wrong).

### Tool (`backend/src/tools/captable.ts`, `backend/src/tools/schemas.ts`)

- New read-only tool `investor_returns` (annotations `READ_ONLY`, `_meta.ui` the cap table view), registered after
  `exit_scenarios`. Input `investorReturnsSchema`: `exitPrices` (`exitPricesField`, 1 to 20 positive finite numbers
  up to 1e15) and optional `exitDate` (now shared as `scenarioExitDateField`, also used by `exit_scenarios`; same
  description and validation as before). Reads the saved cap table, computes `computeRoundPath` (later rounds,
  `asOf: today`), and returns `payload('captable', ws, text, { exitPrices, investors, common })` — nothing is saved.

### Text (`backend/src/summaries.ts`)

- `investorReturnsReport(ws, exitPrices, { exitDate?, asOf? })` → `{ exitPrices, investors, common, lines }`.
  Heading ("Investor returns at N sale prices through the liquidation waterfall (USD; planning model, not legal
  advice):"), an aligned table (Investor | Invested | one column per exit price as `$1.23M (2.47x)`, then the
  `Founders and common` row with `–` invested and proceeds only), notes (multiples are proceeds / invested rounded
  to 2 decimals; who is in the common total and that it has no invested amount; a note's invested is its principal
  and interest is accrued only with an exit date; any unstable conversion choice), and a one-line summary:
  `Summary: best 5.05x (Cedar Angels at $50M); worst 0.67x (3 investors at $5M).` On an empty cap table it becomes
  a single "Investor returns: cannot be computed (...)" line.

### Docs

- `README.md` (Cap table row, "Things to say" bullet, `investor_returns` tools-table row, exit prose),
  `CHANGELOG.md`, `STATUS.md` top line, `docs/ACCURACY.md` (last-reviewed line, a row in the Exit waterfall table,
  an independent-check bullet), `docs/LAUNCH.md` (30 tools: 26 for the model, 4 view-only),
  `infra/app-check.calls.json` (`investor_returns`).
- No view change: the tool is read-only and opens the cap table view like `exit_scenarios`; the view's single-exit
  waterfall is unchanged.

## Tests

- `code/test/investor-returns.test.ts` (21, hand-computed in the comments):
  - the sample company after its Series A (C = 10,653,658.54 pre-money incl. both SAFEs at cap, 10% pool top-up
    1,064,808.36, price 2.04804948, Lead 20%): at $5M each investor takes 2/3 of its money (Cedar $333,333.33,
    Harbor $666,666.67, Lead $4M; 0.67x), common $0; at $10M each takes its 1x preference (common $2.5M over 8.7M
    shares); at $25M Lead $6M (1x), Cedar $1,233,824.93 (2.47x), Harbor $1,645,099.90 (1.65x), common $16,121,075.17;
    at $50M all convert: Cedar $2,525,372.66 (5.05x), Harbor $3,367,163.55 (3.37x), Lead $11,111,111.11 (1.85x),
    common $32,996,352.68; best/worst with their prices; investors + common = exit price at every price; price order
    kept; one price and ties; 20 prices accepted, 21 refused.
  - pre-round SAFE + note + vesting option grant (exit date 2026-01-01): Northwind Angels $1M invested → $1M (1x) /
    $1M (1x) / $1.945M (1.95x), best 1.95x at $20M, worst 1x at $2M; Bridge Fund $500K principal → $550K (1.1x) at
    all three prices; the in-the-money option holder stays in "Founders and common" (Alice + Carol (options):
    $450,000 / $3,425,000 / $17,480,000); without an exit date the note is 1x; a dissolution gives the SAFE 1x.
  - zero-invested holders: an investor row with common shares only, preferred invested 0 and a strike-0 option go
    to common; only Seed Fund is an investor (1x → 1.89x), no NaN or Infinity, totals add up; a founder holding
    preferred stock is an investor; a founders-only cap table has no investors.
  - validation errors (empty, 21, 0, negative, NaN, Infinity, string).
- `backend/test/investor-returns.test.ts` (18): `investorReturnsSchema` accepts 1 to 20 and an optional date and
  refuses empty, 21, 0, negative, NaN, Infinity, over 1e15, non-numbers, missing, unknown fields and bad dates
  (naming the field); the sample text (rows, alignment, common row and note, one-line summary, structured fields);
  the pre-round SAFE/note text and note-interest wording; edge cases (no investors, zero-invested, no common
  holders, 14 common holders named as first 12 + "and 2 more", empty cap table, EUR).
- `backend/test/server.e2e.test.ts` (+4, and the tool list is now 30 with `investor_returns: [true, false, true]`):
  the sample company over stdio (text, structuredContent, file byte for byte the same), the SAFE/note cap table
  (option holder in common, file unchanged), bad prices/dates/unknown field refused, empty cap table message.
- Updated: `backend/test/http.e2e.test.ts` (30), `backend/test/readonly.test.ts` (`investor_returns` called with
  `exitPrices` and still writes nothing), `backend/test/extremes.e2e.test.ts` (24 tools swept),
  `infra/app-check.calls.json`.

## Gates

- Cache copy `~/.cache/vibe-r13/r35-fk-investor-returns`: `npm run typecheck` exit 0; `npm run build` and
  `npm run demo:build` ok.
- Full `vitest run` (via `heavy.sh founder`): **127 files, 1752 passed, 1 skipped (1753)**.
- Targeted: `code/test/investor-returns.test.ts` (21), `backend/test/investor-returns.test.ts` (18),
  `backend/test/readonly.test.ts` + `backend/test/app-check-calls.test.ts` (9), `backend/test/server.e2e.test.ts`
  + `backend/test/http.e2e.test.ts` (153), `backend/test/extremes.e2e.test.ts` (5).

## Not done / left

- No view change (the cap table view keeps its single exit value; `exit_scenarios` and `investor_returns` are
  read-only tools).
- Multiples use a note's principal, not principal + interest; an option grant's strike is not treated as
  investment; founders and common have no invested amount and no multiple.
- Not merged or pushed (the lead merges).
