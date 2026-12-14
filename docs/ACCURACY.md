# Accuracy: every formula, where it comes from, and how it is checked

FounderKit is a planning tool. This page lists each number it computes, the source of the formula, the checks that
compare it with something written independently of the code, and what it leaves out. "Checked" means the source was
read for this page; "not checked" means the formula is a common convention that was not compared with a primary
source. Nothing here is legal, tax or investment advice.

Last reviewed: 2026-12-15. Code: `code/src/` (pure functions, no dependencies).

## Sources read for this page

| Source | What it settles | How it was checked |
|---|---|---|
| Y Combinator, post-money safe forms ("Valuation Cap only" and "Discount only", US), linked from ycombinator.com/documents | Definitions of Company Capitalization, Safe Price, Discount Price, Converting Securities, Unissued Option Pool, Promised Options | Downloaded 2026-12-15, definitions read in the text |
| Y Combinator, "Post-Money Safe User Guide" (SAFE User Guide PDF on the same page) | How the original (pre-money) safe differs (its comparison table), and two worked examples with full cap tables (Appendix II) | Downloaded 2026-12-15; both examples are now tests (`code/test/yc-guide.test.ts`) |
| Paul Graham, "Default Alive or Default Dead?", October 2015 | The default alive / default dead question | Read 2026-12-15 |
| David Sacks, "The Burn Multiple", April 23, 2020 | Burn multiple = net burn / net new ARR | Read 2026-12-15 (the formula is in the text; the grading table is an image and was not read) |

Not checked (pages refused automated access or moved): David Skok's SaaS metrics articles (LTV : CAC, CAC payback),
the Social Capital quick ratio article, Scale Venture Partners' magic number page. Those rows say "not checked" below.

## Cap table (`code/src/captable.ts`)

Shares before the round: `S = issued shares + granted options + unissued pool`.

| Number | Formula in FounderKit | Source | Status |
|---|---|---|---|
| Post-money SAFE cap price | `cap / Company Capitalization`, where Company Capitalization = issued shares + granted options + unissued pool before the round + the shares of every converting SAFE (pre- and post-money). The pool increase for the round is excluded | YC post-money safe, "Safe Price" and "Company Capitalization" | Checked against the form text and Example 1 |
| Pre-money SAFE cap price | `cap / (S + pool increase for the round)`. No SAFE's shares are in the denominator | YC user guide, comparison table ("Original Safe": option pool increase included; safes and notes excluded) and Example 2 ("Safe Price = Pre-Money Valuation Cap / (Pre-Financing Fully Diluted Shares + Option Pool Increase)") | Checked against the guide and Example 2. The original pre-money safe form itself is no longer on YC's documents page and was not read |
| Discount price | `round price x (1 - discount)` | YC discount-only safe: "Discount Price" = lowest Standard Preferred price x Discount Rate, where Discount Rate = 100% minus the discount | Checked |
| Which price a SAFE converts at | The lowest of cap price, discount price and round price (the most shares) | YC cap-only safe: "the greater of" the shares at the round price or at the Safe Price. YC no longer publishes a cap-and-discount form; FounderKit applies the same "most shares" rule to all three prices | Checked for cap-only and discount-only; the combined case is FounderKit's extension |
| Round price | `pre-money / (S + SAFE shares + pool increase)` | YC user guide, Examples 1 and 2 ("pre-money valuation / (total fully diluted shares post safe conversion + option pool increase)") | Checked |
| Pool increase | Shares added so the unissued pool is the target % of the post-round fully diluted count: `target x post-round total - unissued pool` | YC user guide, Examples 1 and 2 (target available pool of 10% post-closing) | Checked |
| New investor shares | `investment / round price` | Same examples | Checked |
| Ownership % | `shares / total`, before and after the round, each row rounded on its own; the Total row is exact | FounderKit display rule (`key_decisions/2026-12-12-optimize-calls.md`, call 12) | Own convention |
| Exit payouts | Each holder's share of the exit, pro rata over all shares after the round except the unissued pool | FounderKit simplification | See limits |

The solve is a fixed-point iteration, because SAFE shares, the pool increase and the round price depend on each
other. It stops when a step is under one part in 10^12 of the capitalization with an error bound, and refuses terms
that cannot be priced (SAFEs that would need more than the round gives them).

### Independent checks

- **YC's own worked examples** (`code/test/yc-guide.test.ts`, 6 tests): Example 1 (two post-money safes) and
  Example 2 (a pre-money safe next to a post-money safe), $5M Series A at $15M pre with a 10% pool. FounderKit gives
  YC's share counts (588,235 and 1,176,470 in Example 1; within 12 shares of 615,763 and 2 of 1,179,529 in Example
  2), YC's prices ($1.1144, $1.1115, $0.3248) and YC's ownership to 0.01 points. The small share differences come from
  YC rounding the pool increase up to 1,695,000 / 1,700,000 shares and the price to 4 decimals, as a closing does;
  FounderKit keeps the math exact. Replacing the pre-money rule with the old one (no pool increase) fails 3 of the 6.
- **Closed-form reference** (`code/test/realdata.test.ts` with `code/test/fixtures/reference.ts`): a Series A cap
  table with two post-money SAFEs and a pool top-up, computed by closed-form algebra in a file that imports nothing
  from the engine. It matches to the share and the cent. This check found the pre-money pool bug on 2026-12-11.
- **Properties** (`captable.prop.test.ts`, `captable.safes.prop.test.ts`, `extremes.prop.test.ts`, seeded): ownership
  sums to 100%, exit payouts sum to the exit, mixed pre/post-money SAFEs, cap 0, discount-only and uncapped SAFEs.

### Limits

- **Exit payouts ignore liquidation preferences.** The YC guide says a safe, and so the preferred it converts into,
  works like standard non-participating preferred stock in a sale: the holder takes the greater of its money back or
  its as-converted share. FounderKit splits every exit pro rata, which is right only when the exit is large enough
  that every preferred holder converts. For a small exit it overstates what common holders (founders, employees)
  get. Option strike prices and taxes are also ignored. The view says so under the table.
- **Promised Options** (post-money safe) have no separate field: enter them as granted options.
- **No rounding to closing documents.** Shares and the price are exact; the view shows whole shares and a 4-decimal
  price and says the math is not rounded. A lawyer's pro forma can differ by a share per row.
- **Not modelled**: convertible notes (interest, maturity), MFN-only safes, pro rata side letters (enter the pro rata
  money as part of the round), a pre-money that excludes the SAFEs or the pool by negotiation (the YC guide's footnote
  1 case), more than one priced round at a time, and the Liquidity Event and Dissolution Event cases of a safe.

## Runway (`code/src/runway.ts`)

| Number | Formula | Source | Status |
|---|---|---|---|
| Revenue in month m | `revenue x (1 + growth)^(m-1)` | Standard compounding | Own model |
| Other costs in month m | `opex x (1 + opex growth)^(m-1)` | Standard compounding | Own model |
| Payroll | Today's payroll plus each hire's monthly cost from its start month | Own model | Own model |
| Net burn | `payroll + other costs - revenue x gross margin + one-off costs` | Own model | Own model |
| Cash | `cash at start + money raised - net burn`, month by month | Own model | Own model |
| Runway (months) | Months until cash falls below zero to the cent, with the last month counted as a fraction (`cash available / that month's burn`) | Own model | Own model |
| Default alive / dead | Alive if operating costs are covered (to the cent) before the cash runs out, within the horizon | Paul Graham, "Default Alive or Default Dead?" (2015) | The question is PG's; see limits |
| Raise needed for N months | The lowest cash point over N months, as a positive amount (rounded up to a whole unit) | Own model | Own model |
| Scenarios | Optimistic: growth x 1.5; pessimistic: growth x 0.5 (reversed for negative growth); lean | Own convention | Own convention |

### Independent checks

- `code/test/realdata.test.ts`: an 18-month plan with hires, one-off costs and a raise matches a closed-form reference
  (geometric series for revenue and costs) every month, to the cent; without the raise it runs out in month 12 and
  the raise needed is the shortfall.
- Properties and fuzz (`money.prop.test.ts`, `fuzz.runway-metrics-pipeline.test.ts`, `runway.edge.test.ts`): a plan
  funded with the raise needed no longer runs out and one dollar less does; a dollar more in the bank lowers the ask by
  a dollar; a longer target never needs less; the same answer when every amount is scaled; burn that returns after
  breakeven is reported.

### Limits

- **Not the same question as Paul Graham's.** His version assumes expenses stay constant and revenue keeps growing at
  the recent rate. FounderKit uses the plan you enter: hires, cost growth, one-off costs and raises. With no hires,
  0% cost growth and no one-offs, it is his question.
- Growth is a constant monthly rate; no seasonality, churn of revenue, taxes, debt, interest or working capital
  (cash comes in the month revenue is earned).
- Gross margin defaults to 100% in the engine if never given; the view's sample sets it.

## SaaS metrics (`code/src/metrics.ts`)

Inputs are this month's figures. Start MRR = `MRR - (new + expansion - churned - contraction)`. A metric whose inputs
were never entered shows "No data" and no grade (blank is not 0). Gross margin defaults to 80% when blank, and the
text says when LTV or payback rests on that default.

| Metric | Formula | Grades (great / good / ok, else poor) | Source | Status |
|---|---|---|---|---|
| ARR | `MRR x 12` | none | Standard | Standard definition |
| MoM growth | `net new MRR / start MRR` | 15% / 8% / 4% | Common rule of thumb | Not checked |
| Burn multiple | `net burn / net new ARR`, with net new ARR = net new MRR x 12 for the month | 1x / 1.5x / 2.5x (lower is better); shrinking MRR while burning is poor | David Sacks (2020) | Formula checked. His grading table is an image and was not read; his text calls 2x "reasonable for an early-stage startup" and 3x or more a sign of trouble. FounderKit's cut points are its own |
| LTV | `ARPA x gross margin / monthly revenue churn` | none | Common SaaS convention | Not checked |
| LTV : CAC | `LTV / CAC` | 5x / 3x / 1.5x | "3x or more" is the common bar (attributed to David Skok) | Not checked |
| CAC | `sales and marketing spend / new customers` | none | Common convention | Not checked |
| CAC payback | `CAC / (ARPA x gross margin)` months | 6 / 12 / 18 months (lower is better) | Common convention (Skok) | Not checked |
| ARPA | `MRR / customers` | none | Standard | Standard definition |
| Quick ratio | `(new + expansion MRR) / (churned + contraction MRR)` | 4x / 2x / 1x; no losses at all is great | Mamoon Hamid, Social Capital | Not checked |
| Monthly revenue churn | `(churned + contraction MRR) / start MRR` | 1% / 2.5% / 5% (lower is better) | Common rule of thumb | Not checked |
| Net revenue retention (annualized) | `(1 + (expansion - churned - contraction) / start MRR)^12` | 120% / 100% / 85% | FounderKit annualizes one month by compounding | Own convention |
| Magic number | `net new ARR / sales and marketing spend`, same month | 1 / 0.75 / 0.5 | Scale Venture Partners (quarterly form) | Not checked |

### Independent checks

- Hand-worked values and edge cases (`code/test/core.test.ts`, "metrics").
- Amounts in cents (`money.prop.test.ts`): a first-month company has no growth, churn or NRR (it once read
  "678287486224433152%"); flat MRR has no burn multiple; a company covering its costs to the cent is profitable.
- A property checks that a metric marked "No data" has no value and no grade, and that full input reports nothing
  missing (`money.prop.test.ts`).

### Limits

- **One month is noisy.** Growth, churn, NRR and the magic number from a single month swing a lot. Investors usually
  use a quarter or a trailing average, and cohort-based NRR over 12 months, not one month compounded.
- **Magic number** is usually quarterly with the previous quarter's spend; FounderKit uses one month and the same
  month's spend.
- **LTV** with very low churn is very large (1 / churn); a cap or a discount rate is not applied.
- The grade cut points are rules of thumb that vary by stage, price point and market. They are shown as context, not
  targets.

## Fundraising pipeline (`code/src/pipeline.ts`)

| Number | Formula | Source | Status |
|---|---|---|---|
| Committed | Sum of cheques at stage "committed" | Definition | Definition |
| Weighted pipeline | Sum of `cheque x stage odds`: target 2%, contacted 5%, meeting 15%, diligence 35%, term sheet 70%, committed 100%, passed 0% | FounderKit's own rough odds | Own assumption, no source |
| Coverage | `weighted / target`, never shown as 100% short of the target, "over 1,000%" past that | Own convention | Own convention |
| Stale | An active conversation (contacted to term sheet) with no touch in 10+ calendar days, or no readable last-contact date | Own convention | Own convention |
| Overdue | A next-step date before today | Definition | Definition |

Stale and overdue are checked against a calendar-day reference across month ends, leap days and DST changes
(`extremes.prop.test.ts`). The stage odds are guesses meant to rank effort, not a forecast.

## Number display (`code/src/format.ts`)

Money is rounded for display only ("$1.45M", "<$0.01", "<¥1" for zero-decimal currencies); values past 10^18 read
"over ..." instead of an exponent. Stored and model-facing numbers are not rounded. Covered by `money.prop.test.ts`
and the display suites.

## What would raise confidence further

- A founder's real cap table and a lawyer's closing pro forma for the same round, compared line by line.
- Reading the primary sources marked "not checked" above, and the original pre-money safe form text.
- Modelling liquidation preferences in the exit split (a feature, frozen for 0.1 by decision D7).
