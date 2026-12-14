# 2026-12-15 — Liquidation preferences in the exit split

Status: **Decided by Claude for the owner (2026-12-15), pending owner review.** Treated as a bug fix under D7: the
exit split gave wrong numbers for small exits, and a wrong number is what costs FounderKit trust.

## Context

`exitPayouts` split every exit pro rata over the post-round shares. That is right only when every preferred holder
converts (a large exit). In a small exit it overstated common: a $6M sale of a company with a $3M 1x Series A
showed founders $4M; they get $2.67M. `docs/ACCURACY.md` listed it as the main limit, and the YC guide itself says a
safe works like non-participating preferred in a sale.

## Decisions

1. **Terms per series, standard defaults.** `round.liquidation` and `holder.preferred` take `multiple` (default 1),
   `participating` (default false), `participationCap` (total including the preference, as Feld and Mendelson
   describe it) and `seniority` (higher is paid first, equal is pari passu, default 0). Missing keys are not written
   back, so a 0.1 file repairs to the same JSON and keeps its section revisions (tested against revisions computed
   by the 0.1 code). No schema version bump.
2. **SAFEs follow the YC text, not a guess.** In a round: Safe Preferred Stock with the round's terms on the SAFE's
   own purchase amount (one series per safe price; a SAFE at the round price joins the round's series). Before any
   round: the greater of the Purchase Amount or the Conversion Amount at cap / Liquidity Capitalization (no unissued
   pool, only securities taking the as-converted payout). Uncapped SAFEs before a round take their Purchase Amount.
3. **Conversion decided per series, by the walk.** Start with no series converting; flip the lowest-threshold series
   that gains by changing its choice; repeat until none gains. If the walk circles, try every combination (up to 12
   series) for a stable one; if none exists, use the convert-only walk and say so (`stable: false`, shown in the view
   and the text). Alternatives: per-holder decisions (not what charters say); always the convert-only walk (can
   leave a series that would rather take its preference); brute force always (2^n, too slow for big tables).
4. **Show the YC Liquidity Capitalization step as it is.** Before a round, when a second safe starts converting,
   common steps down (the safes already converting keep a fixed fraction of a larger pool). That is the contract's
   arithmetic; smoothing it would be a FounderKit invention. Documented with a worked example and a test.
5. **Earlier preferred is entered on a shareholder through the assistant, not in the view.** The view keeps four
   round fields (multiple, participation, cap, seniority); holder rows keep name, kind and shares, and a row edit
   keeps the holder's preferred terms. Keeps the view change small; a per-holder editor can come later.
6. **Breakpoints by bisection** for the 12 series with the largest preferences (each costs about 60 solves).

## Open for the owner

- Whether to add a per-shareholder preferred editor in the view.
- Seniority of safes before a round when preferred series are stacked: FounderKit puts them at 0; the safe only says
  "on par with ... Preferred Stock".
- Discount-only safes in a sale before a round are shown taking their money back; their discounted conversion is
  not modelled.
