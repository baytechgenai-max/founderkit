# 2026-12-24, round 33: compare two runway plans side by side (`compare_runway_plans`)

Branch `r33/fk-compare-runways` (worktree `.claude/worktrees/r33-fk-compare-runways`) from `main` `32055b4`.

## What was asked

Add a read-only MCP tool `compare_runway_plans` taking `a` and `b`, two runway plans (the same fields as
`runway_simulator`'s inputs, each optional — omitted fields keep the saved values, as `runway_simulator` does; save is
never written). Plan both with the existing runway code and return per side: runway months, cash-out date, cash at the
horizon, whether default alive/dead, total raised, total burn, the month the plan first turns cash-flow positive (if it
does); plus the differences (B minus A) and which plan lasts longer. Text: a compact two-column table with the
difference line; `structuredContent`: `{ a: {...}, b: {...}, diff: {...} }`. Errors name the side (Plan A / Plan B).
No view change. Tests: base plan vs a plan with a hire or a raise (hand-checked runway months / cash-out), identical
plans show zero difference, one invalid side error, validation. Docs + log.

## What landed

### Core (`code/src/runway.ts`, re-exported from `@founderkit/core`)

- `compareRunwayPlans(a, b)` runs `simulateRunway` on each plan (no separate model) and returns `{ a, b, diff }` with
  types `RunwayPlanSummary`, `RunwayPlanDiff`, `RunwayComparison`.
- Per side (`RunwayPlanSummary`): `horizonMonths`, `runwayMonths`, `cashOutMonth`, `cashOutLabel`, `endCash`,
  `status`, `defaultAlive` (true for `default-alive` / `profitable`, false for `default-dead`, null otherwise),
  `totalRaised`, `totalBurn`, `breakevenMonth`, `breakevenLabel`, `cashFlowPositiveMonth` (same as `breakevenMonth`).
- `totalBurn` is the total net burn over the horizon excluding fundraises, computed as
  `cash + totalRaised - endCash` so it matches the reported cash to the cent (summing the rounded monthly net burns
  drifts by a cent on growing plans); negative when the plan generates cash.
- `diff` (B minus A): `runwayMonths`, `cashOutMonth`, `endCash`, `totalRaised`, `totalBurn`, `breakevenMonth`,
  `cashFlowPositiveMonth`, `lastsLonger` (`a` | `b` | `tie`). A difference is 0 when both sides are null (e.g. neither
  runs out) and null when only one side has a value. A plan that is `not-started` (no numbers) never wins
  `lastsLonger`; a plan with `runwayMonths: null` (lasts past the horizon) beats one with a finite runway.

### Schema and tool (`backend/src/tools/schemas.ts`, `backend/src/tools/runway.ts`)

- `runwayPlanSchema = strictWithHint(runwayShape)`: one side of the comparison, all runway simulator fields optional,
  unknown fields refused with the valid field list.
- `sideLabeled(schema, labels)`: wraps a zod input schema as a Standard JSON Schema so issues inside `a` / `b` read
  `Plan A: cash: ...` / `Plan B: monthlyPayroll: ...` (top-level issues keep their wording), with the zod JSON schema
  unchanged. `compareRunwayPlansSchema` is the strict top-level `{ a, b }` with labels `Plan A` / `Plan B`.
- Read-only tool `compare_runway_plans` (`READ_ONLY`, `_meta.ui` the runway view, no view change): reads the workspace
  with `whatIfBase()` (so like `runway_simulator`'s `save=false` it never takes a number from the bundled sample that
  was not given), builds each plan as `{ ...saved.runway, ...patch }` with `startMonth` the current month and currency
  the company's, adds option exercise cash with `runwayWithOptionCash`, and returns
  `payload('runway', ws, report.lines.join('\n'), { a, b, diff })`. Nothing is written. A report error names the side.

### Text (`backend/src/summaries.ts`)

- `runwayCompareReport(ws, a, b, { month, asOf })` → `{ a, b, diff, lines }`: heading
  `Runway plan comparison (USD; planning model):`; a horizon note when the plans differ; an aligned table with
  columns `Plan A` and `Plan B` and rows `Runway`, `Cash-out`, `Cash at horizon`, `Status`, `Total raised`,
  `Total burn`, `Cash-flow positive`; and one difference line
  `Difference (B - A): runway +5.0 months, cash-out +5 months, cash at horizon +$300K, total raised +$300K, total burn $0. Plan B lasts longer (15.0 months vs 10.0 months).`
  (cash-out / cash-flow-positive deltas are left out when neither side has that month).

### Docs and tests

- README (feature table, tools table, things to say, runway limits), `CHANGELOG.md`, `STATUS.md`, `docs/ACCURACY.md`
  (last-reviewed line, runway formula row, independent checks and test bullet), `docs/LAUNCH.md` (26 tools: 22 for the
  model), `infra/app-check.calls.json` (new entry).
- `code/test/runway-compare.test.ts` (12 tests, hand-computed): base $600K at $60K/month = 10.0 months, out in month
  11, -$840K at month 24, total burn $1.44M; a $10K/month hire from month 1 = 8.57 months, out in month 9, total burn
  $1.68M; the same hire from month 3 = 8.86 months; a $300K raise in month 6 = 15.0 months, out in month 16, total
  burn unchanged; identical plans zero difference; breakeven in month 4 ($30K revenue growing 20% vs $50K costs),
  default alive, endCash $1,087,415.07, total burn -$587,415.07; already profitable month 1; beyond-horizon and blank
  plans; differing horizons.
- `backend/test/compare-runway.test.ts` (15 tests): schema acceptance, missing / bad side values, unknown fields inside
  a plan and at the top level, every bad side reported at once, JSON schema descriptions; report text for the hire,
  raise, identical, breakeven, saved-values, option-exercise-cash, blank and beyond-horizon cases.
- `backend/test/server.e2e.test.ts` (3 new tests, 132 in the file): over stdio on the untouched sample (partial plans
  start blank; file byte for byte the same), with saved values (raise, identical, nothing saved), and invalid plans
  naming Plan A / Plan B. Tool count pinned at 26; `backend/test/readonly.test.ts` calls `compare_runway_plans`
  read-only and checks no folder/file is created or touched; `backend/test/http.e2e.test.ts` count 26.

## Test numbers (Node 24.22, cache copy `~/.cache/vibe-r13/r33-fk-compare-runways`)

- `npm run typecheck`: passed.
- `npm test` (full suite, via `heavy.sh founder`): **118 files passed, 1614 passed, 1 skipped (1615)**; wall 60.69 s
  (tests 256.03 s; an earlier run of the same suite took 45.03 s).
- `npm run build`: passed (backend 2.1mb, UI bundle copied).
- `npm run demo:build`: passed.
- Focused: `code/test/runway-compare.test.ts` + `backend/test/compare-runway.test.ts` 27 passed;
  `readonly.test.ts` + `app-check-calls.test.ts` + `http.e2e.test.ts` 19 passed; `server.e2e.test.ts` 132 passed.

## Caveats

- `compare_runway_plans` is a what-if: on the bundled sample, omitted fields start blank (the same rule as
  `runway_simulator` with `save: false`), so a partial plan on a fresh install does not pick up the sample's hires,
  one-offs or opex growth. On a saved workspace, omitted fields keep the saved values as asked.
- `totalBurn` excludes fundraises (they are not burn); a raise changes `totalRaised`, `endCash` and runway, not
  `totalBurn`. "Cash-flow positive" is the simulator's existing `breakevenMonth` (operating burn excluding one-offs
  zero or negative with revenue); both names are in the structured result.
- No frontend change; the tool opens the existing Runway view through `_meta.ui`.
