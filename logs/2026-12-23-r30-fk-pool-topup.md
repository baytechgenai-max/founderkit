# 2026-12-23, round 30: option pool top-up before a priced round

Branch `r30/fk-pool-topup` (worktree `.claude/worktrees/r30-fk-pool-topup`) from `main` `9fa31d1`.

## What was asked

A priced round accepts `poolTopUp`: either `{ shares: N }` (new unallocated option shares created immediately before
the round closes) or `{ percentOfPost: P }` (size the new pool so the pool is P% of post-money fully diluted). The new
pool shares are issued pre-money so existing holders (founders and earlier investors) bear the dilution; new
investors' ownership and price per share are unchanged; the pool shows in the holders table, summary metrics (fully
diluted, pool %) and the exit waterfall (the same treatment as the existing unallocated pool). Validation:
non-negative, not both forms, cap on percent (0-50). When absent, numbers unchanged. Decided in
`key_decisions/2026-12-23-pool-topup.md`.

## What landed

### Core (`code/src/captable.ts`, `rounds.ts`)

- `PoolTopUp` (`{ shares?: number; percentOfPost?: number }`) on `PricedRound.poolTopUp` (so the priced round and
  every `laterRounds` entry take it). `MAX_POOL_TOP_UP_PCT = 50`.
- `normalizePoolTopUp`: absent/null is no top-up; must be an object with `shares` or `percentOfPost`, never both and
  never neither; shares a finite number 0 or more; percent a finite number 0 to 50; refused together with a non-zero
  `targetPoolPct`. Refusals name the field and the rule.
- `{ shares: N }`: `topUp = N` (constant in the fixed-point solve; `preFD` and the pre-money SAFE / note cap
  denominators include it). `{ percentOfPost: P }`: the existing percent rule (`topUp = max(0, P/100 x postFD -
  available)`), identical to `targetPoolPct`; an existing unissued pool counts toward the target.
- The new shares are part of the same unissued pool (`available + topUp`, row `option-pool`, kind `pool`,
  `sharesBefore = available`, `sharesAfter = available + topUp - afterRound grants`, `pctAfter` of post-round fully
  diluted); `CapTableResult.poolTopUp` is the number of new shares. The exit waterfall is unchanged: the unissued
  pool is not a payable exit class, so the new pool shares take exactly the treatment the existing unallocated pool
  does.
- Insight: the existing top-up line is kept; when `poolTopUp` is used it adds the new shares and the pool after the
  round as shares and % of post-round fully diluted. `targetPoolPct` output is byte-for-byte as before.

### MCP schema, store, text, view (`backend/src`, `frontend/src`)

- `poolTopUpField` on the priced round and `roundObj` (later rounds): strict for the model (whole shares 0 to
  1e13; percent 0 to 50; one form only; not with a non-zero `targetPoolPct`; unknown keys refused), lenient for the
  view. Tool description of `cap_table_modeler` mentions `round.poolTopUp`.
- Store `repairPoolTopUp`: keeps `{ shares }` (whole, 0 or more) or `{ percentOfPost }` (clamped 0 to 50), drops
  junk and non-objects; when present clears `targetPoolPct` to 0. Applied to the priced round and later rounds.
- View: the round editor has "Pool top-up shares" and "or pool top-up" (% of post-money) fields with a note, and
  later rounds have "Top-up shares" and "Top-up % of post"; entering a top-up clears `targetPoolPct` and entering
  `targetPoolPct` clears `poolTopUp`. Bounds mirror the schema (`round.poolTopUp.shares` whole 0 to 1e13,
  `round.poolTopUp.percentOfPost` 0 to 50, same for `later.*`). The pool row, summary tiles and exit table flow from
  the core result.

### Docs

- `docs/ACCURACY.md`: last-reviewed line; a "Pool top-up (`round.poolTopUp`)" row in the cap table table with the
  formulas, source and hand-computed check.
- `README.md` (cap table row, things to say, "How the model works" bullet, `cap_table_modeler` row), `CHANGELOG.md`,
  `STATUS.md`, `key_decisions/2026-12-23-pool-topup.md`.

## Tests (written first where the code was new; every new test fails on the old code)

- `code/test/captable.pooltopup.test.ts` (13, hand-computed in the comments): Founder 6M + Seed fund 2M preferred
  ($2M), Series A $3M at $12M pre:
  - `{ shares: 1,000,000 }`: preFD 9M, price $4/3, new shares 2.25M, total 11.25M; Founder 53.3333% (from 75%),
    Seed 17.7778% (from 25%), new investor 20% (unchanged), pool row 0 -> 1,000,000, 8.8889%; insight text.
  - existing pool 500k + 500k top-up -> pool 1,000,000.
  - exit at $15M: all convert, p = 15/10.25, Founder $8.78M, A fund $3.29M, Seed $2.93M, sums to $15M, pool not in
    the exit classes; same as the older `targetPoolPct`; $4M sale pays preferences pari passu, pool not paid.
  - `{ percentOfPost: 10 }`: preFD 9,142,857.142857, top-up 1,142,857.142857, price $1.3125, new shares
    2,285,714.285714, total 11,428,571.428571; Founder 52.5%, Seed 17.5%, new investor 20%, pool 10%; same as
    `targetPoolPct: 10`; existing pool 500k -> top-up only 642,857.142857; 50% cap accepted.
  - absent and zero (`{ shares: 0 }`, `{ percentOfPost: 0 }`): price $1.50, total 10M, Founder 60%, no pool row.
  - later round with `poolTopUp: { shares: 500_000 }`: Series B $6M at $24M pre -> preFD 11.75M, new shares
    2,937,500, total 14,687,500, pool 1.5M.
  - validation: negative shares, negative percent, percent > 50, both forms, neither, non-number, non-object, and
    `poolTopUp` with a non-zero `targetPoolPct`.
- `backend/test/pooltopup.test.ts` (6): schema accepts both forms on round and later rounds, refuses each invalid
  case naming the field, lenient view schema; store repair keeps/clamps/rounds/drops junk and clears
  `targetPoolPct`; summarize shows the pool row, percent and insight for both forms, absent unchanged; exitLines
  splits $15M as expected and never pays the pool.
- `frontend/test/pooltopup.display.test.ts` (5): pool row and percent for shares and percentOfPost, before/after
  ownership, exit payout and "diluted by the option pool top-up" note, editor fields and saved values, refusal
  banner for negative shares, absent form unchanged.

## Gates

- **`npm run typecheck`** in `~/.cache/vibe-r13/r30-fk-pool-topup` at `nice -n 19`: exit 0.
- **Full `vitest run`** (same copy, direct at `nice -n 19`; load 200+ so the heavy queue was not used): **103 files,
  1431 passed, 1 skipped (1432)**.
- **`npm run build`** (frontend single-file app + backend bundle): ok; **`npm run demo:build`** ok.
- **`npm run demo:check`** (same cache copy, `PLAYWRIGHT_CORE=~/.cache/vibe-r18/check/node_modules/playwright-core`, `nice -n 19 lockf -t 600 /tmp/headless-browser.lock`, headless): **78 passed, 0 failed**.
- Targeted before the full run: `code/test/captable.pooltopup.test.ts` (13), `backend/test/pooltopup.test.ts` (6),
  `frontend/test/pooltopup.display.test.ts` (5), plus `rounds`, `store`, `summaries`, `rounds.display`,
  `option-exercise.display`, `captable.secondary` (120 passed together).

## Not done / left

- `compare_term_sheets` offers keep `targetPoolPct` (the term sheet schema has no `poolTopUp`).
- OCF export still lists the modelled round as not carried (a round's pool top-up is not exported as transactions).
- Not merged or pushed (the lead merges).
