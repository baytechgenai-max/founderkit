# Convertible notes: annual compounding

Date: 2026-12-22. Status: **decided by Claude for the owner, pending owner review** (round 21, branch
`r21/secondary`).

## Context

The notes model (2026-12-19) and its ACCURACY limits named "compounding interest and other day counts" as not
modelled, and the OCF import refused every note whose `compounding_type` was `COMPOUNDING` (the coalition's own
sample package uses one). Many real notes say interest "compounds annually".

## Decisions

1. **`compounding?: 'simple' | 'annual'` on a note**, default `'simple'` (omitted from saved files, so every
   existing number is unchanged).
2. **Annual compounding** means: Actual/365 from `issueDate` to the round's `closeDate`; each full 365 days
   compounds once, and the days left over add simple interest:
   `amount = principal x (1 + rate)^years x (1 + rate x rest / 365)` with `years = floor(days / 365)`,
   `rest = days - 365 x years`. Up to one 365-day year this equals simple interest; 500,000 at 8% over 730 days
   is 83,200 against 80,000.
   - *Alternative*: daily compounding `principal x (1 + rate/365)^days`. That turns "compounds annually" into
     a slightly higher number than most notes mean (it compounds every day), and OCF names the pairing
     explicitly (`CompoundingType` COMPOUNDING with `interest_accrual_period` ANNUAL), so annual-per-365-days
     was chosen. It is FounderKit's reading, not checked against a primary note form; other compounding periods
     are not modelled.
3. **The note converts on principal + compounded interest** at the same lowest of cap price, discount price and
   round price, and its liquidation preference is on that amount. An insight states the interest against simple
   interest when it differs; nothing is said up to one year (they are equal).
4. **OCF**: import `COMPOUNDING` with `interest_accrual_period: ANNUAL` as `compounding: 'annual'`; other
   accrual periods with COMPOUNDING stay listed as not imported; SIMPLE stays daily-only. Export writes
   `COMPOUNDING` + `ANNUAL` for an annual note and `SIMPLE` + `DAILY` otherwise.
5. **Validation**: an unknown `compounding` is refused by the engine (`compounding must be simple or annual`),
   dropped by the store, and refused by the schema naming the field.

## Not modelled

Daily / monthly compounding, 30/360 and Actual/360 day counts, exit multiples, a note's own maturity terms.
