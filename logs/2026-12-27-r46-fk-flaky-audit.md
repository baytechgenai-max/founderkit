# Round 46 — FounderKit wall-clock / timezone / date-dependent test audit

Date: 2026-12-27. Branch `r46/flaky-audit` (worktree `.claude/worktrees/r46-fk-flaky-audit`, base local main
`5716af4`). Not pushed. Test-only changes: no product code changed.

## What was checked

- Every test under `code/test`, `backend/test` and `frontend/test` (161 files) searched for `new Date()`,
  `Date.now()`, `toISOString()`, `toLocaleDateString` / `toLocaleTimeString` / `toLocaleString`, `Intl.*`,
  local `getFullYear` / `getMonth` / `getDate` reads, `vi.waitFor`, `setTimeout` / `setInterval`, `sleep`, and
  elapsed-time assertions. Source files were read where a test calls a function that defaults a date to the
  real clock (`todayLocal` in the exports, `isoDate` / `currentMonth` in `backend/src/store.ts`,
  `vestingSchedule`'s default `asOf`, `cofounderSplit`'s `options.today`).
- The whole suite was run under `Pacific/Kiritimati` (UTC+14) and `Pacific/Honolulu` (UTC-10, a different
  local calendar date from UTC when run: 2026-12-26 vs 2026-12-27), and the edited files under
  `Pacific/Auckland` (UTC+13, NZDT) and `UTC` too. Before the fix, `Pacific/Kiritimati` failed one test
  (`Pacific/Auckland` too); every other run was green. After the fix the full suite was rerun under
  `Pacific/Kiritimati`: 161 files, 2,352 passed, 1 skipped.
- Previous-round fixes were re-read and left alone: `backend/test/lock.clock.test.ts` (1.5 s stale time),
  `backend/test/lock.litter.test.ts` (fence timing), the 3 s ECONNRESET grace in `http.server.test.ts` and
  `http.e2e.test.ts`, and the CPU-time budgets in `frontend/test/perf.test.ts`.

## Hazard found and fixed

**A UTC-noon fixture moved the sample's local dates a day east of UTC+12** —
`backend/test/summaries.test.ts:14`.

`sampleWorkspace(now)` turns the sample's relative pipeline dates into local calendar dates with `isoDate`
(`backend/src/store.ts:108-111`), and the snapshot expects "1 overdue next step: Dev Kapoor (2026-12-08)". The
test passed `NOW = new Date('2026-12-11T12:00:00Z')`: at UTC+12 and east that instant is already 2026-12-12
locally, so the dates shift one day and the overdue date becomes 2026-12-09.

Reproduced before the fix: `TZ=Pacific/Kiritimati npx vitest run` → 1 failed | 2351 passed | 1 skipped;
`backend/test/summaries.test.ts` diff showed `- 2026-12-08` / `+ 2026-12-09`. At `TZ=Pacific/Auckland`
the same one test failed (`summaries.test.ts:34`). Now `NOW = new Date(2026, 11, 11, 12, 0, 0)` (local noon:
the same calendar date at every offset), with a comment. The edited test files pass under
`Pacific/Kiritimati`, `Pacific/Auckland`, `Pacific/Honolulu` and `UTC`.

## Hazards found and fixed (tight deadlines)

- `code/test/vesting-schedule.test.ts:203` — the default-`asOf` test called `vestingSchedule(cap)` and then read
  the real clock a second time to build the expected day string; a run crossing local midnight between the two
  reads fails. The clock is now frozen with `vi.useFakeTimers()` / `vi.setSystemTime(new Date(2026, 11, 24, 12))`
  for the duration of that test (12:00 local is the same date in every zone), and restored in `finally`.
- `frontend/test/founder-split-panel.test.ts:373,398` and `frontend/test/term-sheet-panel.test.ts:186,211` —
  four `vi.waitFor(...)` calls used Vitest's 1000 ms default timeout. The clipboard promise resolves on a
  microtask, so they pass normally, but a loaded machine holding the event loop past 1 s would fail them. They
  now pass `{ timeout: 10_000 }` (a hang guard, not a speed budget).

## Judged false positives / left alone

- `backend/test/server.e2e.test.ts:520` — `past = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)`
  is a UTC date; in western zones during the hours where the local date trails UTC, `past` equals the server's
  local today, so the new investor is not actually flagged overdue. It is not a flake: the assertion is on the
  whole reply, and the sample's own overdue step (Dev Kapoor) is always in it. The assertion is weaker than it
  looks outside UTC, but changing it is not a flakiness fix; left unchanged and noted.
- `backend/test/server.e2e.test.ts:1932,2061,2185,3033` — `monthPlus(n)` computes the expected month from the
  local clock in the test process; the server computes `currentMonth()` from the same local clock in its own
  process. The two can differ only if the run crosses a local month boundary in the few milliseconds between
  the server's call and the assertion (each helper is evaluated next to the call it checks). Negligible; left.
- `backend/test/summary.test.ts:56,137` and `backend/test/update-export.test.ts:62,116,199,318` —
  `isoDate()` read in the test and compared with a value the in-process server computed a few ms earlier
  (`today`, `previousPeriod` of the sample update). Same ms-wide local-midnight window (month boundary for
  `previousPeriod`); negligible; left. `backend/test/financials-csv.test.ts:309` passes `asOf: isoDate()` into
  the tool and only checks structure/regexes — safe.
- `backend/test/readonly.test.ts:131` (`ageFiles`, Date.now() − 1 day), `backend/test/store.test.ts:412-428,496-502,653-670`
  and `backend/test/lock.clock.test.ts` / `lock.litter.test.ts` — ages use monotonic time or a 24 h offset
  against files the test itself stamped; the assertions are lower bounds or exact-day comparisons with no
  wall-clock ceiling. Passed at load averages 90–100+.
- `backend/test/lock.litter.test.ts:191-202` (stale 2000 ms, save at 1050 ms: 750 ms of budget left) and
  `:268-303` (stale 1000 ms, fence margin 100 ms, ~810 ms of backoff with a 140 ms allowance): the tightest
  remaining lock timings; the first has a 750 ms budget for a pure in-process write, the second was hardened
  in round 41/42 and passed under this round's load. Left as previously accepted.
- `backend/test/http.server.test.ts:84` / `backend/test/http.e2e.test.ts:144` (3 s grace on EPIPE/ECONNRESET
  for the 413 reply; round 44 fix) and `http.e2e.test.ts:418` (15 s SIGTERM exit guard): a slow reply or exit
  needs seconds, not milliseconds; left.
- `frontend/test/perf.test.ts:166-167` — the one `Date.now()` loop is a 100 ms cap on spinning to measure the
  CPU clock's step, not an assertion; the render budgets are CPU-time based and were tuned for macos-15-intel
  in round 45. Left.
- `frontend/src/main.ts:2278-2296` (`demoWorkspace`, demo mode only) builds dates from `Date.now()` for the
  static web demo; no unit test asserts on them, and `demo:check` / the browser checks only look for the
  gallery/panels.
- `code/test/extremes.prop.test.ts:169` and the other property tests use fixed dates (including 2028-02-29 and
  month ends) with explicit UTC day arithmetic; they passed in all four zones.

## Gates (cache copy `~/.cache/vibe-r13/r46-fk-flaky-audit`, Node 24.22.0, `nice -n 19`)

Load average on the shared machine was 89–98 (1 min) during the gates.

- `npm run typecheck`: exit 0.
- `npx vitest run --maxWorkers=4`: **161 files passed, 2,352 passed, 1 skipped** (2,353 total) in 64.19 s
  (vitest exit 0). The skipped test is the pre-existing Linux-only `/proc` test in `store.test.ts`.
- Time-zone runs: before the fix, `TZ=Pacific/Kiritimati npx vitest run --maxWorkers=4` was **1 failed |
  2,351 passed | 1 skipped** (`summaries.test.ts` only), and `TZ=Pacific/Honolulu` was 161 files / 2,352
  passed / 1 skipped (local date 2026-12-26). After the fix, `TZ=Pacific/Kiritimati npx vitest run
  --maxWorkers=4` is **161 files passed, 2,352 passed, 1 skipped** (60.61 s, exit 0), and the four edited
  test files (51 tests) pass under `Pacific/Auckland`, `Pacific/Honolulu` and `UTC` as well.

## Left open

- The two ms-wide local-midnight races above (`summary.test.ts`, `update-export.test.ts`) and the month
  rollover in the four `server.e2e.test.ts` `monthPlus` blocks are real in principle and were judged too
  unlikely to justify restructuring those tests; a fake clock cannot be injected into the spawned stdio
  server without a product hook.
- `backend/test/server.e2e.test.ts:520`'s overdue assertion could be tightened to look for "Deadline Test" in
  the overdue list; not done (behaviour/test scope of this audit).
- Product code that reads the local clock (`todayLocal` helpers in `code/src/*`, `isoDate` / `currentMonth` in
  `backend/src/store.ts`) treats dates as local calendar dates everywhere; the audit found no UTC/local mix
  that a test or the product depends on.
