# 2026-12-26, round 39: QA hardening of backend tools and engine math

Branch `r39/founder-qa-tools` (worktree `.claude/worktrees/founder-qa-tools`) from `main` `f5e7890`.

## What was asked

Adversarially audit backend tools and engine math: odd inputs (negative numbers, huge numbers, zero, missing
fields, invalid dates, duplicate ids) and invariants (cap table sums to 100%, SAFE conversion math, OCF
balancing, runway, option vesting). Fix real bugs with regression tests that fail on the old code. Do not touch
the tools other agents own (`dilution_simulator`, `cofounder_split`), the ratio cap, lock/.tmp cleanup, share
rounding or CI workflows.

## What was checked and found sound (adversarial probes, not committed)

- 3,000 seeded cap tables (preferred terms, caps, participation, pro-rata, SAFEs, notes with interest/MFN/anti-
  dilution, pool top-ups, grants with vesting, secondaries, duplicate ids across lists, extreme amounts): rows
  sum to `totalBefore`/`totalAfter` and percentages to 100, no non-finite numbers, positive prices, SAFE/note
  conversion prices equal amount / shares, exercised <= vested.
- 2,252 exit waterfalls (sale and dissolution, grants, SAFEs, notes, preferred, secondaries): payouts +
  strike cash + unclaimed equal the exit price at 1 to 1e10, no negative payout.
- 1,396 multi-round paths (later rounds, anti-dilution, pay-to-play): every stage and result sums to 100% and
  the stage total.
- 1,500 runway plans, 5,000 vesting schedules (month-end and leap-day grants, cliffs, 600 months, 1e13 shares),
  20,000 metric inputs, 1,500 OCF export/import round trips (totals, issued shares, options outstanding), 800
  audit / round-scenario / forecast tables on odd inputs: no invariant broken, no NaN/Infinity.
- 780 calls of the round 33-38 tools' report functions (`runway_table`, `compare_runway_plans`, `hiring_plan`,
  `round_scenarios`, `round_forecast`, `exit_scenarios`, `investor_returns`, `vesting_schedule`, `cap_table_diff`,
  `term_sheet_draft`, `cap_table_audit`, `safe_scenarios`, `export_financials_csv`) over 60 extreme workspaces
  from `backend/test/fixtures/extreme-workspaces.ts`: no garbage tokens in the text and only clear domain errors
  thrown (the sweep in `extremes.e2e.test.ts` predates these tools).
- `vestedShares` / `vestingSchedule`: schedule starts at the cliff (or month 1), dates are `addMonths(grantDate,
  m)`, vested is monotonic, all shares vest at `totalMonths`, 0 before the cliff and before the grant.

## Bugs found and fixed

### 1. Duplicate holder ids merged pro-rata claims (`code/src/captable.ts`)

A saved workspace is deduplicated by the store (`withRowIds`), but a what-if (`cap_table_modeler` with
`save: false`, `cap_table_diff`, `compare_term_sheets`, or any direct `computeCapTable` caller) reaches the model
without that pass. Two holder rows sent with one id were one pro-rata group (both defaulted `proRataGroup` to the
id), so their shares joined one claim: a holder with no pro-rata right took another's. Hand-checked case: Alice
500,000 shares with 100% pro-rata, Bob 500,000 without, both `id: 'h1'`; Seed $8M pre / $2M. Correct: price $8,
Alice's claim 500,000 / 1,000,000 x $2M = $1M = 125,000 shares, the new investor the other $1M = 125,000 shares,
total 1,250,000. Before the fix Bob's shares joined Alice's claim: $2M = 250,000 shares, the new investor got
nothing, and both holder rows (and their exit classes) had id `h1`.

Fixed as SAFE and note ids already are: the first holder keeps its id, a repeated id gets `holder:<id>` (then
`holder:<id>#n`), a row with no group of its own is keyed by its unique id, and a holder id that collides with a
reserved row id (`options-granted`, `option-pool`, `new-investors`) is prefixed. Test:
`code/test/captable.dup-ids-qa.test.ts` (2 tests: the hand-computed case incl. exit payouts at $20M and unique row
/ pro-rata / exit ids; positional ids and the reserved-id collision).

### 2. An unreadable `month` option threw or looped forever (`code/src/financials.ts`, `code/src/subscriptions.ts`)

`monthName` indexed `MONTHS[Number(mm) - 1]` unchecked, so anything but a real YYYY-MM month threw a `TypeError`
("Cannot read properties of undefined (reading 'replace')"). `readFinancials` with `month: '2026-13'` or
`'garbage'` threw instead of returning an error (the tool schema validates `month`, but the core readers are
exported and documented as shared with the view). `readSubscriptions` compared the text month against its
`for (m = first; m <= pick; m = addMonths(m, 1))` loop: `month: 'garbage'` with no `currentMonth` never ended
(it filled `months` until the process ran out of memory; observed as a worker OOM) and `month: '2026-13'`
returned `ok: true` with `month: '2026-13'` and a picked month it never computed.

Fixed: `monthName` returns a non-month as given; `readFinancials` and `readSubscriptions` check `month` and
`currentMonth` (real YYYY-MM, or absent/empty) before use and return one error line, changing nothing for valid
months. Test: `code/test/financials.subscriptions.month-qa.test.ts` (3 tests: `monthName`; `readFinancials` with
'2026-13', 'garbage', '2026-1', 202612 and `currentMonth`, plus the missing-month message and a valid import;
`readSubscriptionExport` with 'garbage', '2026-13', '2026-1' and `currentMonth: 'july'`, plus a valid Stripe
import).

### 3. Huge share counts written invalid in OCF (`code/src/ocf-export.ts`)

`ocfNumeric` passed numbers through `String()`, so whole numbers from 1e21 up came out as `1e+21` / `1e+22`
(1e300 as `1e+3` after the trailing-zero trim), which OCF 1.2.1's Numeric pattern (`^[+-]?[0-9]+(\.[0-9]{1,10})?$`)
refuses; `parseOcfNumeric` returned null on the export's own output. The export also wrote share quantities, the
plan reserve, the class authorization and the vesting amounts with `String(...)`: a hand-edited workspace file
can hold 1e22 shares (the store's repair does not cap the share count), and its package was then invalid.

Fixed: `ocfNumeric` writes whole numbers from 1e21 up with every digit (BigInt is exact for a whole double;
negative tiny values still round to `"0"`), and a small `ocfWhole` helper is used for the quantities, reserve,
authorization and vesting amounts. Below 1e21 the output is unchanged. Test:
`code/test/ocf-export.huge-qa.test.ts` (2 tests: `ocfNumeric` round trip through `parseOcfNumeric` for 1e21 to
1e300 and -1e22, unchanged small values; `exportOcf` of a 1e22-share founder, a 1e22 grant (1e21 exercised, 12-
month vesting) and a 1e22 pool: every quantity and vesting amount parses, the plan reserves 2e22 and the common
class authorizes 3e22).

## What changed

- `code/src/captable.ts`: unique holder ids and default pro-rata groups (`takenIds` / `uniqueHolderId`).
- `code/src/financials.ts`: `monthName` guard, `MONTH_ARG`, `month` / `currentMonth` checks in `readFinancials`.
- `code/src/subscriptions.ts`: `month` / `currentMonth` checks in `readSubscriptions` (all sources).
- `code/src/ocf-export.ts`: `ocfNumeric` for exponent-form whole numbers; `ocfWhole` for quantities, reserves
  and authorizations.
- New tests: `code/test/captable.dup-ids-qa.test.ts`, `code/test/financials.subscriptions.month-qa.test.ts`,
  `code/test/ocf-export.huge-qa.test.ts` (7 tests).
- `CHANGELOG.md`, `STATUS.md`, this log.

No tool, input schema, summary text, view, README, `docs/LAUNCH.md`, tool count (36) or demo change; no new
files in the bundle.

## Gates

Run in `~/.cache/vibe-r13/r39-founder-qa-tools` (a copy of the worktree, `node_modules` copied from the main
checkout) via `sh ~/.cache/vibe-r13/heavy.sh founder /tmp/r39qa-gate.sh`:

- `npm run typecheck`: clean (code, backend, frontend), rc=0.
- `npx vitest run`: **145 files passed, 2058 passed | 1 skipped (2059)**, rc=0 (the 3 new files are 7 of the
  2058). The job paused once while the shared 1-minute load was over 120 and resumed at 97.
- `npm run build`: ok (view dist/app.html 736.32 kB / 213.85 kB gzip; backend dist/index.js 2.3 MB; UI bundle
  copied), rc=0.
- `npm run demo:build`: ok (index.html 9,527 B; app.html 736,322 B; host.js 1,371,021 B), rc=0.
- Targeted before the full run (direct, nice 19): the 3 new test files (7 passed); the existing core tests for
  cap tables, rounds, offers, term sheet, exits, runway and properties (18 files, 310 passed); financials,
  CSV and subscriptions (9 files, 128 passed); OCF import/export/QA/vesting (6 files, 111 passed); backend
  report and store tests for the cap table, runway, hiring, SAFE scenarios, CSV and rows (9 files, 156
  passed). Each new test was also run against the old source to confirm it fails there (the `'garbage'`
  subscription case ran the worker out of memory - the hang).

## Not done / left

- Tool schemas already refused an invalid `month` and capped share counts at 1e13; these fixes harden the
  exported core functions and the OCF export for their direct callers (the view, a what-if, a hand-edited file).
- The store still does not cap a hand-edited share count at 1e13 (lenient repair, as before); the OCF export now
  writes such counts validly rather than refusing them.
- Not merged or pushed.
