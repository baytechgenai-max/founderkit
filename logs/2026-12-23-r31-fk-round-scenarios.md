# 2026-12-23, round 31: round scenarios — what a new round does to your ownership at several valuations

Branch `r31/fk-round-scenarios` (worktree `.claude/worktrees/r31-fk-round-scenarios`) from `main` `06cea38`.

## What was asked

Add a core function and a read-only MCP tool `round_scenarios` taking `raise` (new money) and `preMoneys`
(1 to 20 positive pre-money valuations), optional `poolPct` (option pool target as % of post-money, 0 to 30) and
optional `investor` holder name for the new money. For each pre-money: price per share (pre-money / fully diluted
pre-money shares, consistent with the existing round model), new investor shares, post-money, and the ownership
table after the round (each existing holder's % before and after, new investor %, unissued pool %), reusing the
existing priced-round calculation. Text: an aligned table (valuations as rows, key holders + new investor + pool as
columns) and the new investor's %. `structuredContent`: `{ scenarios: [{ preMoney, postMoney, pricePerShare,
newShares, holders: [{ holder, before, after }] }] }`. Validation: raise > 0, preMoneys positive finite, poolPct
bounds, clear errors. Tests: hand-computed numbers on the sample company at 3 valuations (founders diluted,
investor %, price/share), poolPct variant, validation, absent options unchanged. Docs + log.

## What landed

### Core (`code/src/captable.ts`, re-exported from `@founderkit/core`)

- `roundScenarios(input, { raise, preMoneys, poolPct?, investor? })`, `MAX_ROUND_SCENARIOS = 20`,
  `MAX_ROUND_SCENARIO_POOL_PCT = 30`, and types `RoundScenario`, `RoundScenarioHolder`, `RoundScenarioOptions`.
- No round math of its own: for each pre-money it calls `computeCapTable` with the scenario's `PricedRound`
  (`preMoney`, `investment: raise`, `targetPoolPct: poolPct` when given, `name: 'New round'`, `investor`, and the
  saved round's `closeDate` when it has one) on the cap table before the round. A saved `round` is replaced;
  `laterRounds`, `offers` and `secondaries` are left out; the input is not mutated.
- Each scenario: `preMoney`, `postMoney`, `pricePerShare` (pre-money / fully diluted shares before the round),
  `newShares` (`CapTableResult.newInvestorShares` = raise / price, every share the round issues), and `holders`
  from the result rows (`pctBefore` / `pctAfter`), in row order: existing holders, options granted, SAFEs and notes
  converting, the unissued pool (always present as `"Option pool (unissued)"`, 0% when the cap table has none),
  pro rata purchases, and last the new investor (named `investor`, default `"New investor"`).
- Validation in core: `raise` positive finite number; `preMoneys` an array of 1 to 20 positive finite numbers;
  `poolPct` a number 0 to 30; `investor` a non-empty string when given — each with a sentence naming the field
  (and index for `preMoneys`).

### Tool (`backend/src/tools/captable.ts`, `backend/src/tools/schemas.ts`)

- New read-only tool `round_scenarios` (`READ_ONLY`, `_meta.ui` the cap table view): `raise` (`roundRaiseField`),
  `preMoneys` (`preMoneysField`, 1 to 20), optional `poolPct` (`roundPoolPctField`, 0 to 30) and optional
  `investor` (`roundInvestorField`, 1 to 80 characters). Reads the saved cap table, computes
  `roundScenarioReport`, returns `payload('captable', ws, text, { scenarios })` — nothing is saved.

### Text (`backend/src/summaries.ts`)

- `roundScenarioReport(ws, opts)` → `{ scenarios, lines }`: a heading, an aligned table of pre-money, post-money,
  price/share, new shares and ownership after the round by key holder (up to 8 by after %, the rest summed as
  "Others"), the new investor and the unissued pool; a "Before the round" line (holders with a non-zero stake
  before); the new investor's percent at each valuation; a pool target note when `poolPct` is given; a note when a
  saved priced round is replaced and when later rounds are left out. Errors become one line
  ("Round scenarios: cannot be computed (...)").

### Docs

- `README.md` (feature table, tools table row, cap table section), `STATUS.md` (top line), `CHANGELOG.md`,
  `docs/ACCURACY.md` (last reviewed, a row in the pricing table and an independent-check bullet),
  `docs/LAUNCH.md` (21 tools: 17 for the model, 4 view-only), `infra/app-check.calls.json` (an entry so
  `check:app` and the app-check calls test cover the new tool).
- No view change: the tool is read-only and the cap table view is unchanged.

## Tests

- `code/test/round-scenarios.test.ts` (13, hand-computed in the comments), on the bundled sample company
  (Maya 4.5M, Jonas 3.5M, Advisors 0.1M; 600,000 options granted, 400,000 pool; Cedar Angels $500K post-money SAFE
  at an $8M cap; Harbor Capital $1M post-money SAFE at a $12M cap with a 20% discount; a saved Series A $6M at
  $24M pre with a 10% pool):
  - $6M raise at $24M / $36M / $48M pre: pre-money fully diluted 10,653,658.54 (both SAFEs at cap: Cedar
    665,853.66, Harbor 887,804.88); price 2.25274725 / 3.37912088 / 4.50549451; new shares 2,663,414.63 /
    1,775,609.76 / 1,331,707.32; post-money $30M / $42M / $54M; new investor 20% / 14.2857% / 11.1111%; Maya
    33.7912% / 36.2049% / 37.5458% and Jonas 26.2821% / 28.1593% / 29.2023% against 49.4505% / 38.4615% before;
    Cedar 5% / 5.3571% / 5.5556%, Harbor 6.6667% / 7.1429% / 7.4074%, options 4.5055%, pool 3.0037%; the table sums
    to 100%; new investor last, pool present.
  - `poolPct: 10` at $24M: pool top-up 1,064,808.23, pre-money fully diluted 11,718,466.53, price 2.04804948, new
    shares 2,929,616.72, post-round 14,648,083.31; Maya 30.7207%, Jonas 23.8939%, pool 10%, new investor still 20%
    (the saved Series A's numbers); `poolPct: 0` equals omitting it; `poolPct: 30` accepted.
  - `investor: '  Acme Ventures '` names the new money; default "New investor".
  - Absent options unchanged: each scenario equals `computeCapTable` with the same round (price, post-money, new
    shares and every row's before/after); the saved round's 10% pool target is not inherited.
  - $12M pre: Harbor converts at its 20% discount (price 1.0989011, Harbor 6.9444%, Cedar 4.1667%, new investor
    33.3333%); a cap table with no pool shows a 0% pool entry.
  - Validation: raise 0 / -5 / NaN / Infinity / non-number / missing; preMoneys empty / 21 / 0 / negative / NaN /
    Infinity / non-number; poolPct -1 / 31 / NaN / non-number; investor empty / blank / non-string.
- `backend/test/round-scenarios.test.ts` (14): the schema fields (bounds, optional fields, unknown field refused),
  the aligned table (rows, widths, before line, new investor line, pool and saved-round notes, EUR, empty cap
  table, later-rounds note), the "Others" column for more than 8 holders and the structured scenarios.
- `backend/test/server.e2e.test.ts` (+4; the tool list is 21 with `round_scenarios: [true, false, true]`): the
  sample cap table saved through `cap_table_modeler`, `round_scenarios` returns the hand-computed text and
  structured scenarios and leaves the file byte for byte the same; `poolPct` and `investor`; bad arguments refused;
  an empty cap table says it cannot be computed.
- Updated: `backend/test/http.e2e.test.ts` (21), `backend/test/readonly.test.ts` (the new read-only tool with its
  required `raise` and `preMoneys`), `infra/app-check.calls.json`.

## Gates

Run direct at `nice -n 19` in `~/.cache/vibe-r13/r31-fk-round-scenarios` (a copy of the worktree with
`node_modules` from the main checkout); the shared heavy queue did not start for 20+ minutes at load 86-200.

- `npm run typecheck`: exit 0 (code, backend, frontend).
- Full vitest run: 107 files, 1487 passed, 1 skipped (1488), exit 0 (26 new focused tests + 4 e2e added; the rest
  existing, all green).
- `npm run build` (frontend + backend): exit 0.
- `npm run demo:build`: exit 0. `npm run demo:check` (headless Chrome) was not re-run: the tool is read-only and
  no view changed.
- Not merged or pushed.
