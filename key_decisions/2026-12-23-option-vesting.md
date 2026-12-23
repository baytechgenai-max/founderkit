# Option vesting

Date: 2026-12-23. Status: **decided by Claude for the owner, pending owner review** (round 29, branch
`r29/fk-vesting`).

## Context

Round 26 QA and the round-28 log listed vesting as not modelled: an option grant was `shares` at a strike with
`exercised` shares, all of them exercisable and all unexercised ones paid a spread at an exit. A founder with a
grant table ("Alice has 1M options at $0.10, 4-year vest, 1-year cliff, granted 2025-01-01") could not see how
many options are vested today or at the round's close, and the cap table let an exercise exceed the vested shares
and paid unvested options at a sale.

## Decisions

1. **Fields on `OptionGrant`**: `grantDate` (YYYY-MM-DD, the vesting start), `totalMonths` (1 to 600; monthly
   vesting, 1/totalMonths of the grant each month) and `cliffMonths` (0 to totalMonths, default 0). A grant without
   `totalMonths` is fully vested, exactly as before. `cliffMonths` needs `totalMonths`; `totalMonths` needs a real
   `grantDate` (1970-01-01 to 2100-12-31).
2. **The formula** (`vestedShares` in `code/src/captable.ts`): calendar months from `grantDate` to the vesting
   date (the day clamped to month end); nothing before `cliffMonths`; at the cliff the first `cliffMonths` all vest;
   after it one month a month, capped at `totalMonths`; vested shares are `floor(shares x vestedMonths /
   totalMonths)` (whole shares, cumulative round-down; all shares at `totalMonths`). A cliff of 0 and 1 month vest
   the same.
3. **One vesting date**: the priced round's `closeDate` when it has one, else `exitDate`, else
   `CapTableInput.asOf` (today in the app: the view, the summaries, the tool). With no date at all a vesting grant
   is treated as fully vested and a warning says so (older callers and stored files without a date do not break).
4. **The unvested part is not exercisable**: `exercised` above the vested shares is refused with a sentence naming
   the vested shares, the date and the schedule. `optionExerciseCash` (lenient) counts only the vested exercised
   shares.
5. **The unvested part is not paid at an exit**: the exit class of a grant is its vested unexercised shares
   (`vested - exercised`); the waterfall pays the spread on those only, and a strike-0 vesting grant takes the
   common price on them only. Granted options (vested and unvested) still count in the fully diluted total.
6. **Later rounds**: a carried grant keeps its schedule and the shares exercised so far
   (`vestingPriorExercised`): vested = `floor((carried shares + prior exercised) x vestedMonths / totalMonths) -
   prior exercised`, so it stays on the original grant's dates at each round's close.
7. **Shown**: `OptionGrantOutcome.vested`, `unvested`, `vestedUnexercised`, `vesting` (`grantDate`, `totalMonths`,
   `cliffMonths`, `asOf`, `vestedMonths`, `priorExercised`); `CapTableResult.optionsVested`, `optionsUnvested`,
   `optionsVestedUnexercised`, `vestingAsOf`; the view's grant table (Vested, Unvested columns, the schedule beside
   the holder, a vesting note) and editor (Granted, Vesting months, Cliff months); the summary and exit text.
8. **OCF**: a vesting grant is exported as a `TX_EQUITY_COMPENSATION_ISSUANCE` dated `grantDate` with `vestings`
   (one entry per monthly vesting date, whole shares, remainder in the last); the import reads a monthly `vestings`
   schedule and the issuance date back into `grantDate`/`totalMonths`/`cliffMonths`, and for an exercised grant
   restates the whole grant with `exercised` so the schedule survives.

## Left out (stated in docs/ACCURACY.md)

- **Expiry**: `expiration_date` is always null; a grant never expires, at an exit or on exercise.
- **Early exercise** (83(b) election, exercisable before vesting) and any repurchase right.
- **Tax**: ISO/NSO, withholding, AMT, 409A; also notice periods and a change-of-control acceleration.
- **Time off / termination**: the schedule runs regardless of employment status.
- Daily pro-rating, back-loaded or milestone vesting, and vesting measured separately at several dates in one cap
  table (one date per cap table).
