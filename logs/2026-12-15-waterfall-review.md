# 2026-12-15 — Independent review of the exit waterfall

Agent founder-review, branch `review/waterfall` (from `fix/liquidation-prefs` at 81e939d), 00:29 to about 01:10 HKT.
Load average 50 to 80 (other sessions).

## Done

- Wrote down how the waterfall should work from the terms (review, "How the payout should work"), then a separate
  brute-force calculator (`code/test/review/indep-waterfall.ts`), before reading `waterfall.ts`.
- Fetched the YC documents page, the post-money safe forms (cap only, discount only, MFN only) and the user guide
  with curl; the web was reachable this time.
- Compared: 11 hand-picked scenarios, YC Examples 1 and 2 (questions 3 and 4), a stacked-preferred case, a seeded
  sweep of 800 random cap tables x 6 exits including every breakpoint +- $1. All agree to $0.05.
- One disagreement on the way (participating preferred in a safe's Liquidity Capitalization): my first draft was
  wrong; the engine follows the safe's "in lieu of" wording.
- Fixed R1 (cubic solve; 1,000 preferred holders took ~30 s, breakpoints did not finish), R2 (SAFE seniority before
  a round), R3 (discount-only SAFE warning), R8 (participation cap warnings). Each with a regression test that fails
  on 81e939d (R1: 23 s CPU against a 1 s bound; the breakpoint case killed after 2 minutes unfinished).
- Old engine vs the R1 change on 9,000 random cases: payouts, breakpoints and the stable flag identical.
- Text/view agreement test over 120 random cap tables.
- Updated the author's brute-force reference in `waterfall.prop.test.ts` for R2 (its SAFEs sat at seniority 0).
- `docs/ACCURACY.md`: new rows (participating preferred in the Liquidity Capitalization, where the safe sits),
  limits (stacked seniority, discount-only, breakpoint budget and non-single switches, exact ties), the review as an
  independent check. CHANGELOG line. Decision record `key_decisions/2026-12-15-waterfall-review.md`.

## Gate

`npm run verify`: typecheck clean; **482 tests, 38 files, all passing** (452 / 35 before: +19 comparison, +10
regressions, +1 agreement); view 342.87 kB / 96.88 kB gzip; demo build ok. `npm run demo:check` 16/16 locally.

## Mistake

Around 01:10 I stopped a runaway test of the old code with `pkill -f vitest`, which can hit other sessions' test
runs. Told the lead. From now on only PIDs I started.

## Not done

- Not deployed: the live demo still runs the author's build (R3 reachable there). Redeploy after merge.
- R7 (view and text pick different breakpoints to list) and R12 (cubic when the walk circles) left open.
