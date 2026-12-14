# 2026-12-11 — SAFE solve limits and other engine edge cases

Status: **Accepted (2026-12-11, owner).**

Decision: (A) option A2, implemented: a warning, never a refusal, when SAFEs convert into
more than 50% of the company. It shows as an insight line in the cap-table view and in the
text summary. (B) option B1: keep the plan status and rely on the burn-returns insight line.

The fixes below were implemented before the decision and needed none. This record does not reopen the pre-money pool top-up or the rounding
policy; those are in [cap-table-formulas](2026-12-11-cap-table-formulas.md).

Evidence comes from `code/test/captable.safes.prop.test.ts`, `code/test/runway.edge.test.ts`
and throwaway A/B scripts that ran the old and new `computeCapTable` side by side.

## Fixed (no decision needed)

### 1. The SAFE solve said "cannot be priced" for terms that have a price

`computeCapTable` solves SAFE shares, pool top-up and round price as a fixed point. The old
stop rule was a step under **1e-7 shares within 5,000 iterations**. The map contracts at a
rate equal to the share of the pre-money that round-priced SAFEs and the pool claim, so
SAFE-heavy terms need more than 5,000 steps. The error then claimed "the SAFEs would have to
own more than the round gives them", which is false.

- One uncapped SAFE at 99.5% of the pre-money has the closed form
  `price = (P − A) / shares`. The old engine threw; the new one matches the closed form to
  1e-9 (at a 99.9% ratio, to 2e-10).
- In a random batch of 40,000 SAFE-heavy cases, the old engine threw on **169 that have a
  price**. In every one of them, founders ended **below 0.5%** of the company (the largest
  was 0.46%), so no realistic cap table was affected.
- The suspected large-share-count problem (a 1e-7-share step is below one float step past
  about 1e9 shares) **did not reproduce on realistic terms**: 14,000 cases with 1e7 to 1e13
  shares priced on both the old and the new engine, because the iteration lands on an exact
  float fixed point. The problem only appears together with slow convergence (one case at
  1.4e12 shares ended with an 18-share step).

New stop rule (`code/src/captable.ts`): the step must be under 1e-12 of the capitalization,
and either the remaining error (step × rate / (1 − rate)) is under 1e-14 of it, or the steps
have stopped shrinking (float noise). There are at most 50,000 iterations. A divergence is
detected early: the shares pass a million times the company, or 200 large steps in a row
fail to shrink. Realistic cases give results within float noise of the old ones, and all
existing tests pass unchanged. Timing with 100 SAFEs: clearly unsolvable terms now throw in
**0.2–4 ms** (the old engine took 9–15 ms). Terms at the edge of solvability (SAFEs at
99.99% of the pre-money and beyond) take **34–57 ms** before they are refused (old: 5–10 ms).
A 200,000-iteration first draft took 230 ms there.

### 2. Exit payouts were NaN for a non-finite exit value

`exitPayouts(result, NaN)` returned NaN for every row (`Math.max(0, NaN)` is NaN), and
`Infinity` gave Infinity. It now pays 0. The view validates the exit value, so this is
hardening and was not reachable from the UI.

### 3. A plan that breaks even and then burns again (insight only)

A plan with revenue of $100K and costs of $90K, plus a $50K/month hire in month 3, burns
$40K/month from month 3. The only insight it got was "Already profitable on an operating
basis. Runway is not the constraint." The peak burn line is suppressed when today's burn is
not positive. A default-alive plan (breakeven in M14, a $200K/month hire in M20) ended the
horizon at its lowest cash, $152K, about one month of burn. It still read only "Default
alive: breakeven arrives in M14…".

`runwayInsights` now adds one factual line for `profitable` and `default-alive` plans whose
operating burn comes back after breakeven: "Operating burn returns in M20 and reaches
$164K/month; $152K is left at the end of the 36-month horizon." The **status itself is
unchanged** (see question B).

## Open questions for the owner

### A. Warn when SAFEs take most of the company?

With fix 1, the engine now prices extreme terms that it used to refuse with a misleading
message, such as SAFEs converting into 70–76% of the company and founders below 0.5%.
These are mathematically valid but almost certainly data-entry mistakes, such as an amount
typed with an extra zero.

| Option | Effect |
|---|---|
| A1. No warning (today) | Numbers shown as computed; the founder sees the tiny founder stake |
| A2. Warning when SAFEs convert into more than 50% of the company (**recommended**) | One line in `warnings`, also in the model's summary; nothing refused |
| A3. Refuse above a threshold | Restores a refusal, but the old message was wrong and a threshold is arbitrary |

### B. What status should a plan have when its burn comes back?

Today the status is set from the first breakeven month only. If that month is month 1, the
status is `profitable`; if it is later, `default-alive`. Later months do not count, even when
planned costs bring the burn back and the cash is falling at the end of the horizon. Paul
Graham's "default alive" asks whether the company reaches profitability on its current
trajectory before the money runs out, and a plan that stops being profitable arguably fails
that test.

| Option | Effect |
|---|---|
| B1. Keep the status, add the insight (today, after fix 3) | No change to badges or to the model's one-line summary; the insight carries the caveat |
| B2. Base the status on the end of the horizon: `profitable` / `default-alive` only if operating burn is ≤ 0 in the last month, otherwise `beyond-horizon` | Badges never overstate; but `beyond-horizon`'s text ("never reaches breakeven") would then be wrong too and needs new wording |
| B3. New status `burn-returns` | Most precise; touches the view's badges, the summaries and the docs |

Recommendation: **B1 now**, revisit B2 if founders report the badge as misleading.

## Outcome (2026-12-11)

- **A2**: `computeCapTable` adds one entry to `warnings` when `safePctAfter` is above
  `SAFE_MAJORITY_PCT` (50, with a 1e-9 margin so an exact half, which can come out as
  50.0000000001, stays quiet): "SAFEs convert into 60% of the company, more than half. That
  is rare; check the SAFE amounts and caps for a typo (an extra zero, say)." The cap-table
  view lists warnings in its insight list as "Warning: ...", and the text summary as
  "- Warning: ...". Tests: `code/test/core.test.ts` (60% warns, exactly 50% and 40% do not,
  a SAFE-heavy priced round warns), `backend/test/summaries.test.ts` and
  `frontend/test/ui.test.ts`.
- **B1**: no change. The status is still set from the first breakeven month.
