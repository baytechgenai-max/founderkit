# 2026-12-26, round 39: `dilution_simulator` request — already covered by `round_forecast` (no new tool)

Branch `r39/founder-dilution-sim` (worktree `.claude/worktrees/founder-dilution-sim`) from `main` `f5e7890`.

## What was asked

Add a new read-only tool `dilution_simulator`: given the company and cap table and one or more next rounds
(pre-money valuation, raise amount, option pool top-up %), return per-holder ownership before and after, price
per share, new shares, option pool top-up, and the effect on founders. Check the existing 36 tools first so the
new tool does not duplicate one; if an equivalent exists, report that instead.

## Finding: the equivalent exists — `round_forecast` (round 32, commit `32055b4`)

`round_forecast` in `backend/src/tools/captable.ts` (schema `roundForecastRoundsField` in
`backend/src/tools/schemas.ts`, core `roundForecast` in `code/src/rounds.ts`, text in `roundForecastReport` in
`backend/src/summaries.ts`) is the asked-for tool, point for point:

| Asked for in `dilution_simulator` | Existing tool |
|---|---|
| company + saved cap table | reads the saved workspace (`store.load()`); the company currency is used throughout; a saved priced round and saved later rounds are replaced, SAFEs and notes convert in round 1, offers and secondary sales are left out |
| one or more next rounds: pre-money, raise, option pool top-up % | `rounds`: 1 to 5 rounds, each `{ preMoney, raise, poolPct?, investor? }`; `poolPct` 0 to 30 is the unissued option pool after that round as a percent of post-money fully diluted (new pool shares issued pre-money) |
| per-holder ownership before / after | `rounds[].holders`: `{ holder, before, after }` for every row (holders, options granted, converting SAFEs and notes, pro rata buyers, earlier rounds' investors, the unissued pool row, and the round's new investor); the text is a "Today → Round 1 → Round 2" table by holder |
| price per share | `rounds[].pricePerShare` (pre-money / fully diluted shares entering the round, compounding round to round) |
| new shares | `rounds[].newShares` (the new investor's shares: raise / price per share; `postMoney` alongside) |
| pool top-up | input `poolPct`, and the unissued pool's ownership before/after is a row of `holders` (`"Option pool (unissued)"`) |
| effect on founders | per-holder rows (founders are rows like any holder) plus the text line `Founders: <before> today → <after> after Round N (down X points, Y% of their stake diluted)`; core `roundForecast` also computes `founderPctBefore`, `founderPctAfter`, `founderDilutionPct`, `founderDilutionPoints` |

`round_scenarios` (round 30, commit `3813eb7`) covers the sibling case: one raise across 1 to 20 pre-money
valuations (same fields per scenario: `preMoney`, `postMoney`, `pricePerShare`, `newShares`, `holders` before/after,
`poolPct`, `investor`). `cap_table_modeler` itself also models one priced round with `round.poolTopUp`
(`{ shares }` or `{ percentOfPost }`, 0 to 50) and `laterRounds`.

The 36-tool list was checked (README tool table, `docs/LAUNCH.md`, `backend/src/tools/*`): no tool is named
`dilution_simulator`, and nothing else covers this without overlapping `round_forecast`. Adding a new tool would
duplicate `round_forecast` and change the documented count (36) for no new capability, so no tool, schema, server
registration, view, README/LAUNCH table or count was changed. Tool count stays 36.

## Evidence (sample workspace, 2 rounds, pool top-ups)

Ran `roundForecastReport` on the bundled sample company with rounds
`[{ preMoney: 24,000,000, raise: 6,000,000, poolPct: 10, investor: 'Seed Ventures' }, { preMoney: 40,000,000,
raise: 10,000,000, poolPct: 8, investor: 'Growth Ventures' }]` from the cache copy (no worktree source changed):

```
Round forecast: 2 future rounds on the saved cap table (USD; planning model, not legal advice):
  Round    Pre-money  Raise  Post-money  Price/share  New shares
  Round 1       $24M    $6M        $30M   USD 2.0480   2,929,617
  Round 2       $40M   $10M        $50M   USD 2.7307   3,662,021
Ownership after each round (% fully diluted):
  Holder                  Today  Round 1  Round 2
  Maya (CEO)              49.5%    30.7%    24.6%
  Jonas (CTO)             38.5%    23.9%    19.1%
  Advisors                 1.1%     0.7%     0.5%
  Options granted          6.6%     4.1%     3.3%
  Cedar Angels               0%     4.5%     3.6%
  Harbor Capital             0%     6.1%     4.8%
  Option pool (unissued)   4.4%      10%       8%
  Seed Ventures              0%      20%      16%
  Growth Ventures             —        —      20%
- Founders: 87.9% today → 43.7% after Round 2 (down 44.2 points, 50.3% of their stake diluted).
- Option pool targets: Round 1 10%, Round 2 8% of post-money fully diluted; ...
```

`structuredContent` is `{ rounds: [{ preMoney, raise, postMoney, pricePerShare, newShares, holders: [{ holder,
before, after }] }] }` — the same per-round shape as above.

Tests run in the cache copy (Node 24.22): `backend/test/round-forecast.test.ts`,
`backend/test/round-scenarios.test.ts`, `code/test/round-forecast.test.ts`, `code/test/round-scenarios.test.ts`
— 4 files, 61 tests passed.

## Small gaps (reported, not changed)

Two requested outputs are present only partly or only in the text of `round_forecast`:

1. The option pool top-up share count (`poolTopUp` shares, and the pool's shares before/after) is not in
   `structuredContent`; only the pool's ownership % before/after is (as the `"Option pool (unissued)"` row).
2. The founders' aggregate (`founderPctBefore`, `founderPctAfter`, `founderDilutionPct`, `founderDilutionPoints`)
   is computed by core `roundForecast` and printed in the text, but `structuredContent` carries only `rounds`
   (founders appear in `holders` like any other holder).

If the lead wants those surfaced, it is an additive change to `roundForecast` / `roundForecastReport` and the
`round_forecast` tool description and docs — a follow-up, not a new tool.

## Nothing else changed

No source, schema, server, view, test-count, docs table or STATUS count changes. README and docs/LAUNCH.md
already list `round_forecast` and `round_scenarios`; the tool count stays 36.
