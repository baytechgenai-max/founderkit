# 2026-12-24, round 32: multi-round forecast — where your ownership goes across several future rounds

Branch `r32/fk-round-forecast` (worktree `.claude/worktrees/r32-fk-round-forecast`) from `main` `17563b2`.

## What was asked

Add a core function and a read-only MCP tool `round_forecast` taking `rounds`: an ordered list of 1 to 5 future
priced rounds, each `{ preMoney, raise, poolPct? (0-30), investor? }` (same semantics as `round_scenarios`: `raise`
is new money, `poolPct` is the option pool target as % of post-money). Apply them in order to the saved cap table
with the existing priced-round model (reuse it, do not reimplement), each round's price per share built on the fully
diluted shares after the previous one. Return for each round: `preMoney`, `raise`, `postMoney`, `pricePerShare`, new
shares, and ownership % of every holder (and the pool and the new investors) after that round, plus the founders'
total dilution from today to the last round. Text: one aligned table per round or one table with the holders as
rows and rounds as columns, and the total dilution; `structuredContent`: `{ rounds: [{ preMoney, raise, postMoney,
pricePerShare, newShares, holders: [{ holder, before, after }] }] }`. Validation: 1-5 rounds, positive finite
numbers, clear errors. Tests: hand-computed numbers on the sample company for two rounds (price/share compounds on
post-round shares, ownership adds up to 100%), a single round matches `round_scenarios`, poolPct variant, validation
errors. Docs + log.

## What landed

### Core (`code/src/rounds.ts`, re-exported from `@founderkit/core`)

- `roundForecast(input, { rounds })`, `MAX_ROUND_FORECAST_ROUNDS = 5`, `MAX_ROUND_FORECAST_POOL_PCT` (= 30), and
  types `RoundForecastRoundInput`, `RoundForecastOptions`, `RoundForecastHolder`, `RoundForecastRound`,
  `RoundForecast`.
- No round math of its own: it builds the forecast's `PricedRound` list (`preMoney`, `investment: raise`,
  `targetPoolPct: poolPct` when given, `investor`, name `Round N`, and the saved round's `closeDate` on the first
  round) and runs `computeRoundPath` once. The first round is on the cap table before any priced round (SAFEs and
  notes convert in it); each later round is carried forward by the existing path, so its price per share is its
  pre-money over the fully diluted shares the round before it leaves. A saved `round` and saved `laterRounds` are
  replaced; offers and secondary sales are left out; the input is not mutated.
- Each round: `preMoney`, `raise`, `postMoney`, `pricePerShare`, `newShares`
  (`CapTableResult.newInvestorShares`), and `holders` from the result rows' `pctBefore` / `pctAfter`, in row order:
  existing holders, options granted, SAFEs and notes converting, the unissued pool (always present, 0% when none),
  pro rata purchases, earlier rounds' investors, and last this round's new investor. A round's new investor is
  named `investor` (default `New investor` for a single round, `Round N investor` for several); earlier rounds'
  investors keep their name through later rounds (carried rows with id `round-<n>`).
- Founders' total dilution: `founderPctBefore` (first result), `founderPctAfter` (last result),
  `founderDilutionPct` (`1 - after / before`, percent of their stake) and `founderDilutionPoints`
  (`before - after`); `warnings` from the path (down rounds, etc.).
- Validation in core: `rounds` an array of 1 to 5 objects; each object with `preMoney` and `raise` positive finite
  numbers, optional `poolPct` 0 to 30, optional non-empty `investor` — each error names `rounds[i]` and the field.

### Tool (`backend/src/tools/captable.ts`, `backend/src/tools/schemas.ts`)

- New read-only tool `round_forecast` (`READ_ONLY`, `_meta.ui` the cap table view), input `rounds` (`roundForecastRoundsField`,
  each round `roundForecastRoundField`: `preMoney`, `raise`, `poolPct` reused from `round_scenarios`, `investor` with
  the per-round default wording; strict objects with unknown-field hints). Reads the saved cap table, computes
  `roundForecastReport`, returns `payload('captable', ws, text, { rounds })` — nothing is saved.

### Text (`backend/src/summaries.ts`)

- `roundForecastReport(ws, { rounds })` → `{ rounds, lines }`: a heading; an aligned table of each round's terms
  (`Round`, `Pre-money`, `Raise`, `Post-money`, `Price/share`, `New shares`); `Ownership after each round (% fully
  diluted):` an aligned table with every holder as a row and `Today`, `Round 1`, ... as columns (`—` where a holder
  is not on the table yet, ownership summed by holder name); a founders' dilution line (`87.9% today → 48.1% after
  Round 2 (down 39.9 points, 45.3% of their stake diluted)`); option pool target notes when `poolPct` is given;
  notes when a saved priced round or saved later rounds are replaced; the path's warnings. Errors become one line
  (`Round forecast: cannot be computed (...)`).

### Docs

- `README.md` (feature table, tools table row, cap table section), `STATUS.md` (top line), `CHANGELOG.md`,
  `docs/ACCURACY.md` (last reviewed, a pricing table row and an independent-check bullet), `docs/LAUNCH.md`
  (25 tools: 21 for the model, 4 view-only), `infra/app-check.calls.json` (an entry so `check:app` and the
  app-check calls test cover the new tool).
- No view change: the tool is read-only and the cap table view is unchanged.

## Tests

- `code/test/round-forecast.test.ts` (20, hand-computed in the comments), on the bundled sample company (Maya 4.5M,
  Jonas 3.5M, Advisors 0.1M; 600,000 options granted, 400,000 pool; Cedar Angels $500K post-money SAFE at an $8M
  cap; Harbor Capital $1M post-money SAFE at a $12M cap with a 20% discount; a saved Series A $6M at $24M pre with
  a 10% pool):
  - $6M at $24M pre then $10M at $40M pre: round 1 price 2.25274725, new shares 2,663,414.63, post $30M,
    post-round shares 13,317,073.17; round 2 price 40M / 13,317,073.17 = 3.003663, new shares 3,329,268.29, post
    $50M, total 16,646,341.46; Maya 33.7912% then 27.0330%, Jonas 26.2821% then 21.0256%, Advisors 0.7509% then
    0.6007%, options 4.5055% then 3.6044%, pool 3.0037% then 2.4029%, Cedar 5% then 4%, Harbor 6.6667% then
    5.3333%, round 1 investor 20% then 16%, round 2 investor 20%; each round's before and after sum to 100%;
    founders 87.9121% today to 48.0586% (down 39.8535 points, 45.3333% of their stake diluted).
  - `poolPct: 10` in round 1 then $10M at $50M pre: round 1 price 2.04804948, new shares 2,929,616.72, post-round
    shares 14,648,083.62, pool 10%, Maya 30.7207%, Jonas 23.8939%; round 2 price 3.41341579, new shares
    2,929,616.72, total 17,577,700.35, Maya 25.6006%, Jonas 19.9116%, pool 8.3333%, round 1 investor 16.6667%,
    round 2 investor 16.6667%.
  - `poolPct: 0` equals omitting it; `poolPct: 30` accepted; a cap table with no pool shows 0% pool (plain Alice:
    $1M at $4M then $1M at $5M: Alice 80% then 66.6667%, pool 0%, Round 1 / Round 2 investor 16.6667% each).
  - A single round equals `round_scenarios` (with and without `poolPct` and `investor`) and `computeCapTable`; the
    saved round's 10% pool target is not inherited; the input is not mutated; saved later rounds and offers are
    replaced/left out; five rounds compound 1.25x shares each (Alice 32.768% after 5, 67.232% diluted); a down
    round prices and warns; default names `New investor` / `Round N investor`; `investor` trimmed; an empty cap
    table throws.
  - Validation: empty / non-array / 6 rounds; non-object round; preMoney and raise 0 / negative / NaN / Infinity /
    non-number / missing; poolPct -1 / 31 / NaN / non-number; investor empty / blank / non-number — each naming
    `rounds[i]` and the field.
- `backend/test/round-forecast.test.ts` (14): the schema fields (1 to 5 rounds, bounds, optional fields, unknown
  fields at top level and inside a round with the valid-field hint), the aligned terms table, the holders-by-round
  table (Today and rounds as columns), widths, the founders' dilution line, the saved-round note, the `poolPct`
  variant and default names, a single round with no saved round, EUR, empty cap table, saved later rounds and
  `poolPct: 0`.
- `backend/test/server.e2e.test.ts` (+4; the tool list is 25 with `round_forecast: [true, false, true]`): the
  sample cap table saved through `cap_table_modeler`, `round_forecast` returns the hand-computed text and
  structured rounds and leaves the file byte for byte the same; a single round matches `round_scenarios` and the
  `poolPct`/`investor` round; bad arguments refused; an empty cap table says it cannot be computed.
- Updated: `backend/test/http.e2e.test.ts` (25), `backend/test/readonly.test.ts` (the new read-only tool with its
  required `rounds`), `infra/app-check.calls.json`.

## Gates

Run direct at `nice -n 19` in `~/.cache/vibe-r13/r32-fk-round-forecast` (a copy of the worktree with
`node_modules` from the main checkout).

- `npm run typecheck`: exit 0 (code, backend, frontend).
- Full vitest run: 115 files, 1580 passed, 1 skipped (1581), exit 0 (34 new focused tests + 4 e2e added; the rest
  existing, all green).
- `npm run build` (frontend + backend): exit 0.
- `npm run demo:build`: exit 0. `npm run demo:check` was not re-run: the tool is read-only and no view changed.
- Not merged or pushed.
