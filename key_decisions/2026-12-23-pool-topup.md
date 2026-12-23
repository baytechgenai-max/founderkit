# Decision: option pool top-up before a priced round (`round.poolTopUp`)

Date: 2026-12-23 (round 30). Branch `r30/fk-pool-topup`.

## Context

The priced round already had `targetPoolPct`: the unissued option pool is topped up so it is that percent of the
post-round fully diluted cap table (YC's "target available pool of 10% post-closing"). Founders and term sheets also
speak of a fixed number of new pool shares ("create 500,000 options in the pool before the Series A closes"), and
both are the same pre-money pool shuffle: the new shares are issued before the new money, so existing holders bear
the dilution and the new investor's ownership and price per share are what the round's terms give.

## Decision

- `PricedRound.poolTopUp?: { shares?: number; percentOfPost?: number }` on the priced round and each later round.
  - `{ shares: N }`: N new unallocated option shares created immediately before the round closes.
  - `{ percentOfPost: P }`: the unissued pool after the round is P% of post-money fully diluted (same rule as
    `targetPoolPct`; P from 0 to 50). An existing unissued pool counts toward the target.
- Either form adds to the unissued pool (`optionPoolTopUp` shares, `available + topUp`) and enters the pre-money
  fully diluted count (`preFD = S + SAFE shares + note shares + topUp`), so the round price is `pre-money / preFD`
  and the new investor's share is `investment / (pre-money + investment)` either way. Pre-money SAFE and note cap
  denominators include the top-up; post-money SAFEs do not (existing rules).
- The new shares are the same unissued pool row as before (`kind: 'pool'`, `pctAfter` of post-round fully diluted)
  and `CapTableResult.poolTopUp` is the number of new shares. In the exit waterfall the unissued pool is not a
  payable exit class; the new shares take exactly that treatment, unchanged.
- Validation: one form only (not both, not neither), shares a finite number 0 or more, percent 0 to 50, and not
  together with a non-zero `targetPoolPct` (the older field stays for saved files and term sheets). Absent or zero
  leaves every number unchanged.
- Schema (strict for the model, lenient for the view), store repair (keeps the valid form, clamps percent to 50,
  drops junk), summary text and the view editor carry it.

## Left out

- `compare_term_sheets` offers keep `targetPoolPct`.
- OCF export does not write the modelled round (as before).
