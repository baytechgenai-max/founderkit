# 2026-12-23, round 28: option exercise cash in runway and exit; grants after a round's close

Branch `r28/fk-exercise-cash` (worktree `.claude/worktrees/r28-fk-exercise-cash`) from `main` `d25957d`.
Rules in `.lead/ROUND20.md`.

## What was asked

Close the two gaps in `logs/2026-12-23-r26-fk-qa-option.md` "Left out": option exercise cash was reported
(`optionCash`, `cashPaid`) but not carried into the company's cash / runway or the exit proceeds; and option grants
made after a priced round's close were not modelled (a grant was always counted before the round). Add tests for
both, update docs and this log, run `npm run verify` and the demo check from the cache copy
`~/.cache/vibe-r13/r28-fk-exercise`.

## Exercise cash in the runway (company cash)

- Core `code/src/captable.ts`: `optionExerciseCash(input)` sums `exercised x strikePrice` over the valid grants
  (`CapTableResult.optionCash`) without pricing the cap table; lenient like `computeCapTable` (0-share row ignored,
  exercised capped at shares, strike at 1e12; an invalid row is left out).
- Core `code/src/runway.ts`: `RunwayInput.cashFromExercises?: number` (added to `cash` in the bank today in
  `normalizeRunwayInput`, so `input.cash` includes it and every figure — runway months, cash-out month, breakeven,
  `requiredRaise`, endCash, minCash — is computed from it); an insight says how much of the cash came from exercises
  ("Cash in the bank includes $40K from option exercises (exercised x strike) on the cap table."). New helper
  `runwayWithOptionCash(plan, capTable)` returns the plan with `cashFromExercises` set; unchanged (same object) when
  no options are exercised.
- Wired into every workspace-level simulation: `backend/src/summaries.ts` `runwayLines` (and `requiredRaise`),
  `code/src/update.ts` `updateFigures` (`UpdateWorkspace.capTable?`, so the investor update's cash and runway use
  the same cash), `frontend/src/main.ts` model context, `frontend/src/ui/views/overview.ts`, and
  `frontend/src/ui/views/runway.ts` (render and brief). The Runway view's "Cash in bank today" field stays the
  founder's number and a note says: cash in the bank includes $X from option exercises (entered + exercises),
  runway is computed from the total.

## Exercise cash in the exit proceeds the company receives

- Core `code/src/waterfall.ts`: `ExitWaterfall.optionCash` (cash already received from exercises before the exit,
  default `CapTableResult.optionCash`, overridable with `ExitOptions.optionCash`) and
  `ExitWaterfall.companyProceeds = optionCash + strikeCash` — the exit proceeds the company receives from options
  (what the exercises already paid plus the strike withheld from the in-the-money options at the exit). Not part of
  the payouts: payouts plus `strikeCash` still equal the exit value. In the money `companyProceeds` is the same
  exercised or not (the strike is paid once — at the exercise or at the exit).
- Core `code/src/rounds.ts`: `RoundPath.optionCash` is the exercise cash across the path (the exercise happens in
  the priced round; `final.optionCash` is 0 after a later round). `backend/src/summaries.ts` `exitLines` and the
  view's `exitWaterfall` calls pass `{ optionCash: path.optionCash }`.
- Text (`backend/src/summaries.ts` `exitLines`): a line "Cash the company receives from options by this exit: $100K
  ($40K from option exercises already paid, $60K withheld from the in-the-money options at this exit); exercise
  payments add to the company's cash in the Runway view." View (`frontend/src/ui/views/captable.ts`): the exit note
  ends with the company proceeds and its two parts when above 0 (also when every grant with a strike is exercised
  and no options are left in the exit), and the Option grants note says the cash is carried into Runway and the
  exit.

## Options granted after a round's close (`afterRound`)

`OptionGrant.afterRound?: boolean` (default false) is the effective date: `true` = granted after the priced round
closes, out of the post-round pool. With a priced round:
- the shares are not in the round's pre-money (`grantedBefore` = grants without it), so the round price, SAFE and
  note conversions, pool top-up, pro rata and anti-dilution are those without the grant;
- the unissued pool after the round falls by the grant (`available + topUp - afterGranted`), the granted options
  rise by the same amount, so the fully diluted total after the round is unchanged (pool shares become options) and
  existing holders are not diluted until a later round;
- refused when the grant exceeds the pool the round leaves ("Option grants made after Seed closed total 200,000
  shares, more than the 100,000 unissued pool the round leaves..."), and for a non-boolean `afterRound`;
- an exercised after-close grant issues common shares and pays the company as any grant (fully diluted unchanged);
  the "Options granted" row shows `sharesBefore = grantedBefore` and `sharesAfter` = all unexercised;
- with no priced round the flag changes nothing (a grant today); carried into the later-round path, the grant is a
  granted option before the first later round (in its pre-money), out of the pool the round before left.
- `OptionGrantOutcome.afterRound`, an insight for such grants, schema (`afterRound` on strict and lenient grant
  rows), store (`repairGrant` keeps it only when true), view (the grants table marks "after the round"; editor
  select "After round": Before the round / After the round closes; `patchGrant`), and the option-grants table
  note. Still not modelled: options granted after a *later* round's close (there is no per-grant date beyond the
  first round); ACCURACY says so.

## Tests (written first; new tests fail on the code before this branch)

- `code/test/captable.exercise-cash.test.ts` (17, hand-computed in the header): `optionExerciseCash` matches
  `optionCash` and is lenient; runway: $1M + $40,000 at $100K/month burn = 10.4 months vs 10.0 (cash-out month 11),
  insight, unchanged plan without exercises and no mutation, exercise cash only = `no-burn`, first month's cash;
  exit: `optionCash` $40,000 + `strikeCash` $60,000 = `companyProceeds` $100,000, payouts + strikeCash = $10M, the
  same $100,000 exercised / part / not at all (in the money), $2.00 strike above the exit price ($800,000 exercise
  cash, 0 strike cash), after Seed and Series A `path.optionCash` $40,000 and the exit after Series A carries it
  ($100,000; $60,000 without passing the path's cash); after-round grant: Seed $1M at $9M pre, price $1.00, total
  10M, pool 1M -> 800,000, Founders 80% (a before-round grant: price 9/9.2, total 10.2M, Founders 78.26%), 200,000
  options 2%, $20M exit spread $414,782.61 and strike cash $20,000 (Seed converts: price 20/9.2), exercised
  100,000 of 200,000 at $0.50: $50,000 cash, issued 8.1M, fully diluted unchanged, pool 800,000, options row
  100,000; refused above the post-round pool (and allowed at exactly the pool: pool 0); non-boolean refused; no
  round: unchanged; carried into Series A's pre-money (total 10M, price $2.00, total 12.5M, Founders 64%).
- `backend/test/exercise-cash.test.ts` (5): schema accepts/refuses `afterRound`; store keeps it only when true and
  `canonicalField` writes it; `exitLines` company proceeds line (exercised and not); `summarize` runway 10.4 vs
  10.0 months and the exercise insight; `updateFigures` cash $1.04M, runway 10.4, cash-out 2027-10.

## Gates

Ran directly at `nice -n 19` in the cache copy `~/.cache/vibe-r13/r28-fk-exercise` (Node 24.22; the shared
`heavy.sh founder` queue starts only under load 80 and load was 88-100).

- `npm run verify`: **pass** (exit 0): typecheck of code, backend and frontend clean; vitest **93 files, 1335 passed, 1 skipped (1336)** (main `d25957d`: 91 files, 1313 passed, 1 skipped (1314); this branch adds 2 files and 22 tests: 17 core in `code/test/captable.exercise-cash.test.ts`, 5 backend in `backend/test/exercise-cash.test.ts`); frontend build (app.html 641.34 kB) and backend build ok; web demo built (infra/web-demo/dist, 6 files). Log `/tmp/r28-fk-verify.log`.

- `npm run demo:check` (the scratch-only `check.r28.mjs` copied from round 26's, which adds `--use-mock-keychain --password-store=basic` to Chrome's launch; `lockf -t 900 /tmp/headless-browser.lock`, `PLAYWRIGHT_CORE=~/.cache/vibe-r18/check/node_modules/playwright-core`): **pass, 75 passed, 0 failed** (exit 0). Log `/tmp/r28-fk-demo.log`, screenshots `/tmp/r28-fk-shots`. No new browser check: the sample workspace has no `optionGrants`, and the new view pieces (runway note, exit company proceeds, after-round select) are covered by the core and backend tests, not a browser check; the demo numbers are unchanged.

## Left out

- The exercise cash is not added to the exit value pot (payouts plus `strikeCash` still equal the exit value) or
  to a later round's pre-money, and it is not netted out of the runway: if the founder's "cash in bank today"
  already includes the exercise receipts it is counted twice (noted in ACCURACY).
- Options granted after a later round's close, vesting, expiry, early exercise and tax remain not modelled.
- OCF export/import are unchanged: `afterRound` is not in OCF (an OCF export of an after-round grant writes it as
  granted before the round, as the export's notes say for what is not carried); exercise dates are still the
  as-of date.
