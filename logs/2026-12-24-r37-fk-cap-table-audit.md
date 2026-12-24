# 2026-12-24, round 37: cap table audit (`cap_table_audit`)

Branch `r37/fk-cap-table-audit` (worktree `.claude/worktrees/r37-fk-cap-table-audit`) from `main` `88516ab`.

## What was asked

Add a read-only MCP tool `cap_table_audit` (code/src + backend/src/tools + server.ts) that checks the saved cap
table (holders, option grants, SAFEs, notes, priced round) for problems a founder should fix before an investor
sees it, each with a severity (error / warning / info), a short message and the holder or field it concerns:
holders with zero or negative shares; total shares not matching the sum of holders; a priced round whose new
investor shares or pool do not reconcile with the pre/post money (if the existing model can tell); option grants
whose strike exceeds the current round price (warning), grants already fully vested, or exercised shares not
reflected in holdings; SAFEs / notes with a post-money cap below the current pre-money, a valuation cap and
discount both set (info), a note whose maturity date has passed (warning); a pool below a small floor of fully
diluted (warning); duplicate holder names (info); ownership percentages not summing to 100% after rounding (error
only if the model's own numbers disagree, never a rounding nit). Use the existing `computeCapTable` and helpers,
do not invent checks the data cannot support; leave out what the workspace does not keep and say so in the docs.
Output: plain-text list grouped by severity with a one-line summary ("2 errors, 1 warning, 3 info — fix the
errors before sharing"), plus `structuredContent { ok, counts, findings: [{ severity, code, message, holder?,
field? }] }`. Clean -> "No problems found" (`ok` true). Empty workspace -> clear message. Tests: clean sample
ok with no findings; each check fires on a fixture that breaks it and stays quiet on the clean one;
severity/counts; text and structuredContent agree; read-only. Docs: README tool table + counts, STATUS, CHANGELOG,
ACCURACY, log, readonly test list, app-check calls.

## What landed

### Core (`code/src/cap-table-audit.ts`, re-exported from `@founderkit/core`)

- `auditCapTable(ws, { asOf?, poolFloorPct? })` -> `{ ok, counts: { error, warning, info }, findings, empty }`;
  `ok` is true when there are no errors (warnings and info do not make it false, as in the importers' `ok`).
  Findings are sorted error, warning, info (stable within a severity); each is `{ severity, code, message,
  holder?, field? }`; messages name the holder when there is one. `asOf` defaults to today and is validated like
  `vestingSchedule` (invalid -> clear Error); everything else is reported as findings, never thrown.
- `isEmptyCapTable(capTable)`: no holder rows and no SAFEs, notes, option grants, `optionsGranted`, pool, round,
  later rounds or secondaries. A lone zero-share holder is not empty (it gets the zero-share error and the model
  error).
- Raw checks (stored fields only): `holder_zero_shares` / `holder_negative_shares` / `holder_invalid_shares`
  (error, holder, `shares`); `duplicate_holder_name` (info, trimmed case-insensitive, holder, `name`);
  `options_total_mismatch` (error, `optionsGranted` vs the sum of `optionGrants`, `optionsGranted`);
  `round_invalid` (error, `round.preMoney` / `round.investment` not above 0, which `computeCapTable` ignores);
  `option_exercise_not_in_holdings` (warning, `exercised` > 0 and a positive holder row of the same name: the
  model adds the exercised shares as a separate common row); `cap_below_premoney` (info, SAFE — post-money or
  pre-money — or note cap above 0 and below the saved round's `preMoney`, `cap`); `cap_and_discount_both_set`
  (info, `cap` and `discountPct` above 0 on a SAFE or note, with the model's conversion basis saying which gives
  the lower price when the model computed); `note_matured` (warning, `maturityDate` before `asOf`, or before
  the round's `closeDate`, `maturityDate`).
- Model checks from `computeCapTable({ ...capTable, currency, asOf })` (no separate math):
  - `auditModelTotals(result)` (exported): `total_shares_mismatch` (error, `totalBefore` / `totalAfter` vs the
    sum of the rows' `sharesBefore` / `sharesAfter`, tolerance 1e-12 relative / 1e-6 shares) and
    `ownership_pct_sum` (error, `pctBefore` / `pctAfter` sum vs 100% only when more than 0.05 percentage points
    away — `AUDIT_PCT_TOLERANCE`; display rounding is never a finding).
  - `auditRoundNumbers(result, round)` (exported): `round_reconciliation` (error: postMoney = preMoney +
    investment; price = preMoney / (totalAfter - newInvestorShares); newInvestorShares = investment / price;
    newInvestorShares / totalAfter = investment / postMoney; new-investor + pro-rata rows = newInvestorShares;
    fixed `poolTopUp.shares` applied; with a percent target, pool after the round within 0.05 points of the
    target when a top-up applied) and `round_pool_target_unmet` (warning, target above 0, no top-up because the
    existing pool is already larger, pool after above the target).
  - `option_strike_above_round` (warning, `strikePrice` above `pricePerShare`; equal is not above);
    `option_fully_vested` (info, vested equals shares at the vesting date — the round's `closeDate`, else
    `asOf`; a grant without vesting is fully vested); `pool_below_floor` (warning, unissued pool after the round
    when there is one, else today, below `POOL_FLOOR_PCT = 1`% of fully diluted; field `optionPoolAvailable`).
  - `model_error` (error, field `capTable`) when `computeCapTable` throws (e.g. SAFEs at 95%+, exercise above
    vested, note maturing before it was issued); the raw checks still run.
- Left out and documented: the workspace keeps no separate issued-share total (so the total-vs-sum checks are
  `optionsGranted` vs the grants and the model's total vs its rows); 409A valuations, board seats, option
  expiry/early exercise and tax are not kept or modelled.

### Text and tool (`backend/src/summaries.ts`, `backend/src/tools/schemas.ts`, `backend/src/tools/captable.ts`)

- `capTableAuditReport(ws, { asOf? })` -> `{ ...audit, lines }`: heading `Cap table audit (USD; planning model,
  not legal advice):`; groups `Errors (n):`, `Warnings (n):`, `Info (n):` (only non-empty) with
  `  - [code] message`; a one-line summary (`auditSummaryLine`: `2 errors, 1 warning, 3 info — fix the errors
  before sharing`, or `review the warning(s) before sharing`, or `no errors or warnings`); `No problems found`
  when clean; the empty-cap-table message; a bad `asOf` becomes one `audit_error` finding/line.
- `capTableAuditSchema = modelInput({ asOf: isoDate.optional() })`: no required fields, `save` and other
  unknown fields refused naming `asOf`; `asOf` is a calendar date 1970 to 2100.
- Read-only tool `cap_table_audit` (`READ_ONLY`, `_meta.ui` the cap table view, no view change): `store.load()`,
  `capTableAuditReport(ws, { asOf: asOf ?? isoDate() })`, returns `payload('captable', ws, lines.join('\n'), {
  rawText: true, ok, counts, findings })` — the text is the audit itself (no view summary appended), and
  `structuredContent` adds `ok`, `counts` and `findings`. Nothing is written; no `server.ts` change was needed
  (`rawText` was added in round 36).

### Docs

- `README.md` (Cap table feature row, Things to say, `cap_table_audit` tools-table row, cap table narrative),
  `CHANGELOG.md`, `STATUS.md` (top line), `docs/ACCURACY.md` (last reviewed line and "Cap table audit" section
  with every check, tolerance and what is not checked), `docs/LAUNCH.md` (33 tools: 29 for the model, 4
  view-only), `infra/app-check.calls.json` (an entry for the new model-facing UI tool).

## Tests

- `code/test/cap-table-audit.test.ts` (53):
  - clean fixture (6M + 4M, 1M pool, $2.5M at $10M pre: price 10M/11M, new shares 2,750,000, total 13,750,000,
    pool 7.2727%): ok true, counts 0, no findings; default `asOf`; hand-checked round numbers.
  - empty (`{ holders: [] }` -> empty true, ok true, no findings); `isEmptyCapTable` cases; a lone zero-share
    holder is not empty (zero-share error + model error).
  - every check fires on its fixture and is quiet on clean: zero / negative / invalid shares; duplicate names
    (case/space); `optionsGranted` mismatch (and quiet when matching or no grants); round invalid (pre-money,
    investment, both); pool target unmet (targetPoolPct and poolTopUp.percentOfPost; hand-checked 16.7% vs 10%,
    topUp 0), top-up met (topUp 1,090,909.09, pool 10%); `auditRoundNumbers` tampered post-money,
    newInvestorShares, pool pct and `poolTopUp.shares`; strike above round (USD 5.0000 vs USD 1.0000), equal and
    below quiet; fully vested (no vesting, and a 48-month/12-month-cliff grant at 12 months quiet and at 48
    months info); exercised not merged (holder with same name) vs a non-holder quiet; exercise above vested ->
    `model_error`; cap below pre-money for post-money SAFE, pre-money SAFE and note, equal/above quiet; cap and
    discount both set with the cap or the discount winning; cap-only/discount-only quiet; note matured before /
    on / after the date and before a later round close; maturity before issue -> model error; pool floor
    (0.5%, 0%, exactly 1% quiet, 2% quiet, post-round, top-up quiet, custom floor); `auditModelTotals` tampered
    totals and percentages (0.04 points quiet, 0.06 flagged); model errors (SAFE 95%+, raw checks still run);
    severity order and counts (2 errors, 1 warning, 3 info fixture), `asOf` changing the warning, ok true with
    warnings/info only; invalid `asOf`; EUR currency; input not mutated.
- `backend/test/cap-table-audit.test.ts` (16): schema (accepts `{}` and `asOf`; `save`/`poolFloorPct` refused
  naming `asOf`; bad `asOf` names the field; JSON schema no required, bounded `asOf` with its description);
  report on the bundled sample (3 info: Cedar and Harbor caps below the $24M pre-money, Harbor cap + discount;
  text and structured findings agree; nothing mutated); clean (`No problems found`); empty; dirty 2/1/3 fixture
  (Errors/Warnings/Info groups in order, each `[code] message`, summary line); `asOf` early; summary shapes;
  warnings-only and info-only ok; model error group; EUR; bad `asOf` -> one `audit_error`.
- `backend/test/server.e2e.test.ts` (+3; tool list 33 with `cap_table_audit: [true, false, true]`): sample
  (text + structured ok/counts/findings, nothing saved); clean saved cap table ("No problems found", ok true,
  nothing saved); empty workspace, a saved zero-share holder error, bad arguments (`save`, bad dates) as errors,
  nothing saved.
- Updated: `backend/test/readonly.test.ts` (the new read-only tool, called bare), `backend/test/http.e2e.test.ts`
  (33), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r37-fk-cap-table-audit` (a copy of the worktree with `node_modules` copied from the
round 36 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **133 files, 1899 passed, 1 skipped
  (1900)** (72 new tests: 53 core + 16 backend + 3 e2e; the rest existing, all green); frontend and backend
  builds ok; `demo:build` ok.
- Targeted before the full run: `code/test/cap-table-audit.test.ts` (53 passed), `backend/test/cap-table-audit.test.ts`
  (16 passed), `backend/test/readonly.test.ts` + `backend/test/app-check-calls.test.ts` +
  `backend/test/http.e2e.test.ts` (35 passed), `backend/test/server.e2e.test.ts` (152 passed, 3 new).
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as rounds 33–36).
- Not merged or pushed.

## Not done / left

- No separate issued-share total exists in the workspace, so there is no stored "total shares vs sum of
  holders" field check; the audit compares `optionsGranted` with the sum of the option grants and the model's
  totals and percentages with the sum of its rows. Documented in README and ACCURACY.
- Checks that need data the workspace does not keep are left out (and said so): 409A valuations, board seats,
  option expiry / early exercise, tax, a strike against a past round's price when no round is saved.
- `cap_below_premoney` is info: on the bundled sample both SAFE caps ($8M, $12M) are below the $24M pre-money,
  which is normal cap conversion; the sample therefore reports 3 info and no errors.
- No frontend change; the tool opens the existing cap table view through `_meta.ui`.
