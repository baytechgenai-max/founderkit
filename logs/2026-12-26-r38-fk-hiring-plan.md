# 2026-12-26, round 38: hiring plan and runway impact (`hiring_plan`)

Branch `r38/fk-hiring-plan` (worktree `.claude/worktrees/r38-fk-hiring-plan`) from `main` `d438cd3`.

## What was asked

Add a read-only MCP tool `hiring_plan` (code/src + backend/src/tools + server.ts): takes a list of planned hires
(1 to 20: role/title, monthly salary, start month as 1-24 months from now or a YYYY-MM date) and optional months
(1-36, default 18), optional raise (amount + month, optional), and applies them to the saved runway plan:
month-by-month headcount, added monthly payroll, total monthly costs, cash, net burn (reuse simulateRunway / the
runway simulator — no new model), plus a summary: the month cash hits zero with the plan, runway months, and the
same without the hires (difference in runway months), and totals: total payroll added over the horizon. Plain-text
table + structuredContent. Existing `hires` in runway_simulator: reuse its shape and math. Invalid inputs -> clear
error. Tests: no hires -> runway equals the saved runway; one hire in month 3 -> payroll appears from month 3,
runway shorter; two hires; a raise; months horizon truncation; invalid salary/start month errors; zero cash reached.
Docs: README tool table + counts everywhere asserted, STATUS, CHANGELOG, ACCURACY, log.

## What landed

### Core (`code/src/runway.ts`, already re-exported from `@founderkit/core`)

- `hiringPlan(raw, { hires?, months?, raise? })` wraps `simulateRunway` twice (no separate math):
  - the plan: `{ ...raw, hires: [...savedHires, ...newHires], raises: raise ? [...savedRaises, raise] : savedRaises, horizonMonths: months }`;
    the baseline: `{ ...raw, raises, horizonMonths: months }` (same plan minus the new hires; saved hires and the
    raise stay, so the difference isolates the hires).
  - `resolveHireStart(start, startMonth, label)`: a whole month 1..24 (1 = the current month), or a `YYYY-MM` date
    resolved against the plan's month 1 (`target - month 1 + 1`, 1..24). Before the current month, more than 24
    months away, or not `YYYY-MM` -> clear Error naming the hire.
  - Validation: 0 to 20 hires (empty allowed: the no-hires case equals the saved plan), role non-blank <= 80 chars,
    salary finite > 0 <= 1e12, start as above; `months` whole 1..36 (default 18); `raise.amount` finite > 0,
    `raise.month` whole 1..24 (default 1). All errors name the hire (`Hire 2 (Designer): ...`) or field.
  - Rows: `{ month, label, headcount, addedPayroll, costs, netBurn, endCash }`; `headcount` / `addedPayroll` count
    the new hires with `start <= month`; `costs` = payroll (including all hires) + opex + one-offs + (revenue -
    gross profit), rounded to the cent like `runway_table`'s structured costs; `netBurn` / `endCash` from the
    simulation.
  - `summary`: `{ cashOutMonth, cashOutLabel, runwayMonths, baselineCashOutMonth, baselineCashOutLabel,
    baselineRunwayMonths, runwayDifferenceMonths }`, difference = with minus baseline (0 when both are null and
    have the same "not set up" status; null when only one side has a runway or one is blank and the other not).
  - `totals`: `{ addedPayroll, monthlyAddedPayroll, hires }` — sum of monthly added payroll over the horizon, the
    last month's added payroll, and the number of hires.
  - Types `HiringPlanHire`, `HiringPlanRaise`, `HiringPlanOptions`, `ResolvedHiringPlanHire`, `HiringPlanMonth`,
    `HiringPlanSummary`, `HiringPlanTotals`, `HiringPlanResult`; constants `HIRING_PLAN_MAX_HIRES`,
    `HIRING_PLAN_MAX_START_MONTH`, `HIRING_PLAN_DEFAULT_MONTHS`, `HIRING_PLAN_MAX_MONTHS`.
  - Existing `Hire` (`{ month, title?, monthlyCost }`) is reused: each planned hire becomes a `Hire` with
    `title = role`, `monthlyCost = salary`, `month = resolved start`, and the `raise` becomes a `CashEvent`.

### Schema and tool (`backend/src/tools/schemas.ts`, `backend/src/tools/runway.ts`)

- `hiringPlanSchema = modelInput({ hires, months, raise })`, no required fields (so `{}` works like the other
  read-only tools and the no-hires test); nested hire `{ role, salary, start }` and `raise` are strict objects
  listing their valid fields; `start` is a union of a whole 1..24 and a `YYYY-MM` string (max 7, regex); role,
  salary, months 1..36, raise amount > 0 and raise month 1..24 validated at the schema; `save` and unknown fields
  refused naming the valid fields (`hires, months, raise`).
- Read-only tool `hiring_plan` (`READ_ONLY`, `_meta.ui` the runway view, no view change) in `registerRunwayTools`:
  loads the saved plan with `store.load()` (the bundled sample on a fresh install, as `cap_table_audit` does — the
  tool takes no plan fields to mix with sample numbers), calls `hiringPlanReport(ws, { hires, months, raise }, {
  month: currentMonth(), asOf: isoDate() })`, returns `payload('runway', ws, lines.join('\n'), { months, summary,
  totals })`; errors go through `fail(message, { error: message })`. Nothing is written. No `server.ts` change
  was needed (`registerRunwayTools` is already wired).

### Text (`backend/src/summaries.ts`)

- `hiringPlanReport(ws, input, { month?, asOf? })` -> `{ months, summary, totals, lines }`, built on
  `runwayPlanFromPatch(ws, {}, month, asOf)` (so month 1 = the current month, company currency, option exercise
  cash from the cap table in cash today).
  - Heading `Hiring plan (USD; planning model, month 1 = 2026-12, 18-month horizon):`; a line per hire
    (`- Engineer: $10K/month from month 3 (2027-02).`); an aligned table (`Month, Label, Headcount,
    Added payroll, Total costs, Net burn, Cash`) for every month of the horizon and a `Total` row.
  - Summary: `- With the 1 hire: cash runs out in month 9 (2027-08); runway 8.9 months.`,
    `- Without the hires (same plan): ...`, `- Runway difference: -1.1 months (shorter with the hires).` (or
    "longer", "no change", "not comparable"), `- Total payroll added over the 18-month horizon: $160K (1 hire;
    $10K/month by the last month).`, plus notes for a hire starting after the horizon, the raise (in both plans),
    gross margin below 100% (cost of revenue is in total costs), and the simulator's insights minus the repeated
    cash-out line. No hires: `- Saved runway plan (no hires added): ...` and `- No hires: the runway is unchanged.`
    Blank plan: `Hiring plan: not set up yet.`

### Docs

- `README.md` (Runway feature row, Things to say, `hiring_plan` tools-table row, runway limits paragraph),
  `STATUS.md` (top line), `CHANGELOG.md`, `docs/ACCURACY.md` (last reviewed line, formula table row, independent
  checks, test list), `docs/LAUNCH.md` (34 tools: 30 for the model, 4 view-only), `infra/app-check.calls.json`.

## Tests

- `code/test/hiring-plan.test.ts` (26, hand-checked on the $600K / $60K-a-month base plan):
  - no hires equals the saved plan (10.0 months, out in month 11, difference 0, totals 0); explicit empty list same.
  - one $10K hire in month 3: months 1-2 burn $60K, month 3 $70K ($480K -> $410K), month 9 -$10K; out in month 9,
    8.86 months, -1.14; $160K added over 18 months; equals `simulateRunway` with the hire appended.
  - two hires ($8K from month 2, $12K from month 5): month 5 costs $80K / end $256K, month 8 $16K, month 9 -$64K;
    out in month 9, 8.2 months, -1.8, $304K added.
  - saved hires stay and are the baseline: a saved $5K hire from month 1 + a new $10K hire from month 3: month 1
    $65K, month 3 $75K; baseline 9.23 months; added payroll counts the new hire only.
  - raise $300K in month 6 applies to both: no hires 15.0 months (out in month 16); with the $10K hire 13.14 vs
    15.0, -1.86; raise month defaults to 1.
  - `months` 6: 6 rows, overriding the saved 24-month horizon, $200K at month 6, cash does not run out (nulls,
    difference 0); a hire after the horizon adds nothing; `months` 36 gives 36 rows.
  - zero cash reached: $600K at $60K/month ends month 10 at exactly $0 and runs out in month 11; a $10K hire from
    month 1: month 8 $40K, out in month 9, 8.57 months.
  - YYYY-MM starts (2026-12 -> 1, 2027-02 -> 3, 2028-11 -> 24) equal their number, and refusals (before the current
    month, 25 months away, malformed, missing start month, 0 / 25 / 1.5).
  - `costs - revenue = netBurn` with revenue at 80% margin and a one-off; blank plan; invalid salary / role /
    list / months / raise messages; input not mutated.
- `backend/test/hiring-plan.test.ts` (18): schema (accepts `{}`, 0-20 hires, number and YYYY-MM starts, months
  1..36, raise; bad salary / start / role / start date / 21 hires / unknown nested fields refused naming the
  field; bad months / raise refused; `save` refused naming `hires, months, raise`; JSON schema bounds and
  descriptions); text and structured output on the $600K base plan (no hires, one hire, two hires, raise, YYYY-MM
  start, months 6 with a late hire); the sample plan (no hires 13.31 months out in month 14; a $20K hire from
  month 4 on top of the saved hires: row 4 costs $191,608.55, net burn $137,217.33, end $955,867.74; out in month
  12, 11.29 vs 13.31, -2.02, $300K added; saved hires still 2); blank workspace (not set up; a hire with no cash out
  in month 1); saved hires; EUR; core errors through the report.
- `backend/test/server.e2e.test.ts` (+3; tool list 34 with `hiring_plan: [true, false, true]`): untouched sample
  (no hires equals the saved runway 13.31 months, 18 rows; a new $20K hire from month 4 gives 11.29 months,
  out in month 12, nothing saved); saved base plan (no hires 10.0 months; YYYY-MM start; the raise in both plans;
  months 6 truncation; nothing saved); invalid salary / start / past / far / 21 hires / months / raise / unknown
  fields / `save` refused, nothing saved.
- Updated: `backend/test/readonly.test.ts` (the new read-only tool, called with one hire and months 6),
  `backend/test/http.e2e.test.ts` (34), `infra/app-check.calls.json` (a hire list, months and a raise).

## Gates

Run in `~/.cache/vibe-r13/r38-fk-hiring-plan` (a copy of the worktree with `node_modules` copied from the round
37 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- Typecheck clean: `tsc -p code/tsconfig.json`, `tsc -p backend/tsconfig.json` and `tsc -p frontend/tsconfig.json` exit 0.
- Targeted tests, all green: `code/test/hiring-plan.test.ts` + `backend/test/hiring-plan.test.ts` (44 passed; 26 core
  + 18 backend), `backend/test/readonly.test.ts` + `backend/test/app-check-calls.test.ts` + `backend/test/http.e2e.test.ts`
  (19 passed), full `backend/test/server.e2e.test.ts` (155 passed, including the 3 new tests).
- Full `npm run verify`: attempted both through `heavy.sh founder` (queued, but the shared machine's 1-minute load
  stayed at 140-186, so the queue never opened) and directly at nice 19; in the direct run unrelated timing-sensitive
  tests timed out under the load (`backend/test/setup.test.ts` entry point, `code/test/waterfall.review.test.ts`
  800-cap-table fuzz) and the run was stopped after 30 minutes. Nothing in the new code or the touched tests failed.
  Prior round (37): 133 files, 1899 passed, 1 skipped; with the 2 new test files and 47 new tests the expected total is
  135 files, 1946 passed, 1 skipped (1947). Frontend/backend builds and `demo:build` were not re-run separately.
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as rounds 33–37).
- Not merged or pushed.

## Not done / left

- `hires` allows 0 to 20 (an empty or omitted list is the saved runway plan alone, which the "no hires" test asks
  for); saved hires on the runway plan stay and are part of both the plan and the baseline.
- The baseline ("without the hires") is the same plan minus the new hires; a `raise`, if given, applies to both
  sides, so `runwayDifferenceMonths` is the hires' effect alone. `raise` is one planned fundraise (cash in), the
  simulator's `raises` event, not a pay raise.
- `headcount` counts these planned hires on payroll, not the company's existing staff (the runway plan does not
  store a headcount).
- The tool reads the saved plan as it is, including the bundled sample on a fresh install (it takes no plan
  fields, so there is no sample/real mixing as in the what-if tools).
- Text money is compact (`fmtMoney`, e.g. `$153K`, `$1.34M`); structured months keep the cent-level numbers.
- A start month is bounded to 1..24 months from now in both forms (a whole number or a `YYYY-MM` date); a hire
  starting after the `months` horizon is allowed and adds nothing inside it (the text says so).
- No frontend change; the tool opens the existing Runway view through `_meta.ui`.
