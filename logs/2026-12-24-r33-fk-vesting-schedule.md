# 2026-12-24, round 33: option vesting schedule

Branch `r33/fk-vesting-schedule` (worktree `.claude/worktrees/r33-fk-vesting-schedule`) from `main` `32055b4`.

## What was asked

Add a read-only MCP tool `vesting_schedule` for option grants (round 29 gave grants `grantDate`, `totalMonths` and
`cliffMonths`): optional `grant` (a holder name or id, or a grant id from the cap table; default all grants) and
optional `asOf` (YYYY-MM-DD, default today). For each grant show grant date, total months, cliff, shares, strike,
exercised, and a month-by-month (or milestone) vesting table: date, vested shares, unvested, exercised, and the
percent vested at `asOf`; a grant with no dates says it is not time-based. Text: a small table per grant;
`structuredContent`: `{ asOf, grants: [{ holder, id, grantDate, totalMonths, cliffMonths, shares, strikePrice,
exercised, vestedAtAsOf, unvestedAtAsOf, schedule: [{ date, vested }] }] }`. Reuse the existing vesting function
(do not reimplement). Tests: a 48-month grant with a 12-month cliff at 13 months and at 48 months (hand-computed),
before the cliff (0 vested), `asOf` before `grantDate`, no grants message, validation. Docs + log.

## What landed

### Core (`code/src/captable.ts`, re-exported from `@founderkit/core`)

- `vestingSchedule(input, { grant?, asOf? })`, with types `VestingEvent`, `VestingScheduleGrant`,
  `VestingSchedule`, `VestingScheduleOptions`. No vesting math of its own: `vestedAtAsOf` / `unvestedAtAsOf` come
  from `vestedShares` at `asOf`, and every schedule entry is `{ date: addMonths(grantDate, m), vested:
  vestedShares(shares, grant, date).vested }` for months `m` from `max(1, cliffMonths)` to `totalMonths` — the
  cliff date, then each monthly vesting date through the end of the period (37 dates for 48 months with a 12-month
  cliff; 48 with no cliff; 1 when the cliff equals the period). Cumulative vested shares round down to whole
  shares and reach all shares on the last date, exactly as the cap table computes them.
- A grant without `totalMonths` (or with `grantDate` alone) is **not time-based**: `grantDate`, `totalMonths` and
  `cliffMonths` are `null`, `vestedAtAsOf = shares`, `unvestedAtAsOf = 0` and `schedule` is `[]`. A 0-share row
  (a row being filled in) is not a grant, as in `computeCapTable`.
- `grant` matches a grant id, a holder name, or a holder row id (resolved to that holder's name), trimmed and
  case-insensitively; omitted = every grant in saved order. `asOf` is validated (real YYYY-MM-DD, 1970 to 2100;
  default today local), and a blank or non-string `grant` is refused. Read-only: the input is not mutated.
- **Refactor, no behaviour change**: the option-grant parsing and validation inside `capTable` was extracted into
  `parseOptionGrants(raw)`, now shared by `computeCapTable` and `vestingSchedule`, so both refuse the same bad
  grants with the same messages (`strikePrice must be 0 or more.`, `grantDate ... when totalMonths is set.`,
  `cliffMonths must be a whole number from 0 to totalMonths (N).`, `cannot exercise X options; the grant is for N
  shares.`, etc.).

### Tool (`backend/src/tools/captable.ts`, `backend/src/tools/schemas.ts`)

- New read-only tool `vesting_schedule` (`READ_ONLY`, `_meta.ui` the cap table view). Input: `grant`
  (`vestingGrantField`: non-empty, not blank, at most 80 characters) and `asOf` (`vestingAsOfField`: a real
  YYYY-MM-DD date from 1970 to 2100). Reads the saved cap table, computes `vestingScheduleReport`, returns
  `payload('captable', ws, text, { asOf, grants })` — nothing is saved. `asOf` defaults to today (`isoDate()`).

### Text (`backend/src/summaries.ts`)

- `vestingScheduleReport(ws, { grant?, asOf? })` → `{ asOf, grants, lines }`: a heading (`Vesting schedule as of
  DATE (USD; planning model, not legal advice):`), then per grant: `Holder — grant id:`; the terms line
  (`Granted 2025-01-01; 48-month monthly vesting with a 12-month cliff; 1,000,000 options at USD 0.1000 a share;
  100,000 exercised.`); the position line (`Vested at 2026-02-01: 270,833 of 1,000,000 (27.1%); unvested 729,167;
  exercised 100,000.`), with `— before the 12-month cliff (DATE)` or `— the as-of date is before the grant date
  (DATE)` when 0 is vested, and a note when exercised exceeds the vested shares at that date; and an aligned table
  `Date | Vested | Unvested | Exercised | % vested` over the monthly vesting dates. A non-time-based grant says
  `Not time-based (no vesting schedule): ...` and `All N are vested as of DATE (0 unvested).` and has no table. A
  schedule over 60 dates is tabled at its milestones (the cliff, each 12 months and the last date) with a line
  saying `structuredContent has every month`; `grants[].schedule` always has every month. A 0 strike reads
  `USD 0`. No grants: `Vesting schedule: no option grants on the saved cap table.`; no match: `Vesting schedule:
  no option grant matches "X" (use a holder name or id, or a grant id from the cap table).` Errors become one line
  (`Vesting schedule: cannot be computed (...).`).

### Docs

- `README.md` (feature table cap table row, tools table row, cap table section, and the stale "Not modelled" line
  that still said option vesting was not modelled), `STATUS.md` (top line), `CHANGELOG.md`,
  `docs/ACCURACY.md` (last reviewed, a table row and an independent-check bullet), `docs/LAUNCH.md` (26 tools: 22
  for the model, 4 view-only), `infra/app-check.calls.json` (an entry for the new model-facing UI tool).
- No view change: the tool is read-only and the cap table view is unchanged.

## Tests

- `code/test/vesting-schedule.test.ts` (15, hand-computed in the comments), on Alice 1,000,000 options at $0.10,
  48 months with a 12-month cliff, granted 2025-01-01, 100,000 exercised:
  - 37 vesting dates (months 12 to 48): cliff 2026-01-01 250,000; 2026-02-01 270,833 (270,833.33 floored);
    2026-03-01 291,666; 2026-04-01 312,500; 2026-07-01 375,000; 2027-01-01 500,000; 2028-01-01 750,000;
    2028-12-01 979,166; 2029-01-01 1,000,000; never falls; each equals `vestedShares` at that date.
  - at 13 months (2026-02-01): 270,833 vested, 729,167 unvested, 100,000 exercised (and at 2026-02-15); equals
    `computeCapTable` at the same date; at 48 months (2029-01-01) 1,000,000 vested and 0 unvested, still so in 2035;
    before the cliff (2025-12-31) 0 vested; on the cliff date 250,000; before the grant date (2024-12-31) 0 vested
    (also for a no-cliff grant).
  - no cliff: 10,000 over 12 months from 2025-01-31 (month ends clamped): 2025-02-28 833, 2025-03-31 1,666,
    2025-04-30 2,500, 2026-01-31 10,000; 2025-03-30 is still month 1 (833), 2025-02-27 is 0. Cliff = period: one
    date (2027-01-01, 24,000). 72-month grant with a 12-month cliff: 61 dates, 120,000 then 130,000 a month.
  - non-time-based grant (and a grantDate without totalMonths): null dates, all vested, empty schedule; 0-share
    rows skipped; default all grants in saved order; filters by holder name (case-insensitive, several grants),
    holder row id, grant id (trimmed, case-insensitive); default `asOf` = today; input not mutated.
  - validation: bad asOf (impossible date, month 13, 2025-1-1, 2200-01-01, 1969-12-31), blank / non-string grant,
    and invalid grant terms (totalMonths without grantDate, bad grantDate, totalMonths 4.5 / 601, cliff without
    totalMonths, cliff > totalMonths, strike -1, exercised > shares).
- `backend/test/vesting-schedule.test.ts` (14): the schema fields (optional grant / asOf, bounds, blank, dates out
  of range, unknown fields naming the valid ones); the heading, terms, position and aligned month-by-month table
  (header, separator, 37 rows, one width; 2026-01-01 250,000; 2026-02-01 270,833; 2027-01-01 500,000; 2028-12-01
  979,166; 2029-01-01 1,000,000); at 48 months; before the cliff and before the grant date (with notes and the
  exercised > vested note); no cliff / strike 0; non-time-based; all grants by default and the three filters; no
  grants / no match; a 72-month schedule tabled at its 6 milestones while structured keeps 61; EUR; the
  cannot-be-computed line; exact structured keys and values.
- `backend/test/server.e2e.test.ts` (+4; tool list 26 with `vesting_schedule: [true, false, true]`): the cap table
  saved through `cap_table_modeler`, `vesting_schedule` returns the hand-computed text and structured grants and
  leaves the file byte for byte the same; 48 months / before the cliff / before the grant date; filter by holder
  name, holder id and grant id with an exercised grant (measured at `asOf`, not the round's closeDate); no grants
  message, bad arguments refused and nothing saved.
- Updated: `backend/test/http.e2e.test.ts` (26), `backend/test/readonly.test.ts` (the new read-only tool, called
  bare), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r33-fk-vesting-schedule` (a copy of the worktree with `node_modules` copied from the
round 32 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **118 files, 1617 passed, 1 skipped
  (1618)** (29 new focused tests + 4 e2e added; the rest existing, all green); frontend and backend builds ok;
  `demo:build` ok.
- Targeted on the branch before the full run: `code/test/vesting-schedule.test.ts` + `backend/test/vesting-schedule.test.ts`
  (29 passed), `backend/test/server.e2e.test.ts` (133 passed, 4 new), `backend/test/readonly.test.ts`,
  `backend/test/app-check-calls.test.ts`, `backend/test/http.e2e.test.ts` (33 passed across the four), and the
  round 29 vesting / OCF vesting / exercise tests (179 passed with the e2e).
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as round 32).
- Not merged or pushed.

## Not done / left

- The schedule is the saved grants' own monthly vesting measured at `asOf`; it does not follow a carried later
  round's `closeDate` or `vestingPriorExercised` (the cap table tool remains the place that measures vesting at a
  round's close or exit). No expiry, early exercise, tax, acceleration or milestone vesting, as in round 29.
