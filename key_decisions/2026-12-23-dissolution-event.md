# Dissolution Event: a SAFE before a priced round is paid its Purchase Amount back

2026-12-23, round 23, branch `r23/waterfall`. Rules: `.lead/ROUND20.md`.

## What was asked

Pick the single most valuable, cleanly specified item still missing from the modelling, with a public standard to
check against. The brief listed the SAFE Liquidity Event / Dissolution Event cases, an option exercise, an exit
waterfall at a given exit price and a priced round with an option-pool top-up.

## What was already there

- The exit waterfall (liquidation preferences, participation, caps, seniority, breakpoints, SAFEs in a sale before
  a round) is modelled since 2026-12-15 (`code/src/waterfall.ts`).
- A priced round with an option-pool top-up, and the **Liquidity Event** case of a SAFE, are modelled (YC safe
  section 1(b); user guide Example 1 questions 3 and 4 are tests).
- The cap table's "Not modelled" note still said the Liquidity Event and Dissolution Event cases were missing: the
  Liquidity Event half was stale, the Dissolution Event half was true.

## Choice: the Dissolution Event

"If the company shuts down with $X left, who gets what?" A founder winding down asks it, it is a small, exact
change to the existing waterfall, and it has a primary source that was re-downloaded and read in the text today
(ycombinator.com/documents):

- YC post-money safe (Valuation Cap only, US), section 1(c) "Dissolution Event": the Investor is entitled "to
  receive a portion of Proceeds equal to the Cash-Out Amount" — the Purchase Amount (section 1(b)), not the
  greater of Purchase Amount or Conversion Amount that a Liquidity Event pays.
- Section 1(d) "Liquidation Priority": junior to outstanding indebtedness and convertible notes (not converted),
  on par with other Safes and Preferred Stock, senior to common; pro rata if the Proceeds are short.
- User guide Q&A A.5 and A.6: the same in words.

Option exercise was left out: it needs per-grant strike prices and a grant model the cap table does not have (the
r22 secondary-sales record says the same). The exit waterfall at a price and the pool top-up already exist.

## Model

- `exitWaterfall(result, exitValue, { dissolution: true })` and `exitPayouts(result, exitValue, { dissolution: true })`
  (`code/src/waterfall.ts`); `ExitWaterfall.dissolution` says which split it is. Default false (a sale): every
  existing number is unchanged.
- In a dissolution a SAFE before any priced round (`ExitClass.liquidity`, or an uncapped / discount-only SAFE with
  no shares) cannot convert: it takes its Purchase Amount preference only, at the same seniority as in a sale
  (on par with preferred), junior to notes as debt (already senior), senior to common, pro rata if short. It never
  appears in the conversion order, so no breakpoint and no fixed-point walk for it.
- Preferred stock, notes and common are split as in a sale (a charter's deemed liquidation; the safe has the
  priority of standard non-participating preferred). After a priced round the SAFEs are already Safe Preferred
  Stock and the notes converted, so a dissolution equals a sale at every exit value.
- Discount-only SAFE: in a sale before a round the cap table warns it can take up to amount / discount rate; in a
  dissolution it gets its Purchase Amount by the form's own words, so the view filters that warning.
- The amount entered is the Proceeds legally available for distribution: creditors other than convertible notes,
  taxes and wind-down costs are not modelled (stated in ACCURACY limits).

## Tool, view, text

- `cap_table_modeler`: `dissolution: z.boolean().optional()` next to `exitValue` (not saved). With `exitValue` the
  text reads `Dissolution at $X through the liquidation waterfall: ...` with the SAFE labelled `(Purchase Amount
  back)` and a Dissolution Event note; without `exitValue` it says to pass one. The result carries
  `dissolution: true` so the view switches mode; any other model result resets the view to a sale.
- Cap table view: a view-only **Event** select next to the exit value (Sale (Liquidity Event) / Dissolution
  (wind-down)), the field label "Amount left to distribute", a dissolution note, the "Purchase Amount back" takes
  label, the discount-only warning filtered, and a footer sentence. `UiContext.exitMode` (optional, default sale).
- No store, schema or OCF change: the dissolution is a question about the numbers, like the exit value.

## Tests (written first; 4 core tests failed on the old code)

- `code/test/waterfall.dissolution.test.ts` (15): hand-computed in the comments; YC Example 1 at $10M dissolution
  ($200,000 and $800,000 against $500,000 and $1,000,000 in a sale), $500,000 pro rata, $3M, $0; SAFE + preferred
  at $15M, $4M, $2.5M, participating; note as debt at $8M, $1.2M, $600K; 2x preferred; after a round equals a
  sale; discount-only SAFE; the options and flags.
- `backend/test/dissolution.test.ts` (5): the assistant text for each case, and the error prefix.
- `backend/test/server.e2e.test.ts` (2): `cap_table_modeler` over stdio, `dissolution: true` in the result, no
  save, non-boolean refused.
- `frontend/test/dissolution.display.test.ts` (5): sale vs dissolution table, short dissolution, discount-only
  warning, after a round, and a 40-table sweep where the text and view agree.
- `infra/web-demo/check.mjs`: one new browser check for the Event select.
