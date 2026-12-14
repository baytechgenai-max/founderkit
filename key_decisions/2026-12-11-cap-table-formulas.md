# 2026-12-11 — Cap table formulas: pre-money SAFEs and share rounding

Status: **Accepted (2026-12-11, owner).**

Decision: Part 1 is approved as implemented: the pool top-up counts in the pre-money
Company Capitalization, and the SAFEs themselves do not. Part 2 is option B: rounding
happens in display only, never in the engine. Confirm against the YC pre-money safe text
before launch (a launch-checklist item in `docs/LAUNCH.md`).

## Context

The real-data pass (`code/test/realdata.test.ts`) checks the engine against closed-form
reference calculations written independently of `code/src` (`code/test/fixtures/reference.ts`).
The post-money SAFE path matched to below 1e-8 shares. The pre-money SAFE path used a
denominator that differs from the standard document.

## 1. Pre-money SAFE cap price includes the round's pool top-up (implemented)

The YC pre-money safe (the 2013–2018 form) defines Company Capitalization as all issued
shares, options and convertibles, **excluding** SAFEs and notes, **plus** the shares
"reserved and available for future grant under any equity incentive or similar plan …
and/or any equity incentive or similar plan to be created or increased in connection
with the Equity Financing". The pool top-up is in the denominator, so pre-money SAFE
holders are not diluted by it. The YC post-money safe deliberately removed this, which
is one of the main differences between the two forms.

FounderKit priced pre-money SAFEs at `cap / (capitalization before any SAFE converts)`,
ignoring the top-up.

- Change: `code/src/captable.ts` now uses `cap / (sPre + topUp)` for pre-money SAFEs. With
  no priced round, or no pool target, there is no top-up and nothing changes.
- Effect on a realistic example (10M fully diluted, $500K at an $8M pre-money cap,
  Series A $10M on $40M pre with a 12% post-round pool): the SAFE converts into 676,692
  shares instead of 625,000, about 0.34% of the company moved from existing holders to
  the SAFE holder.
- Caveat: the sandbox had no network access, so the clause was checked from knowledge
  of the document, not against a downloaded copy. **The owner should confirm it against
  the YC pre-money safe text before publishing.** Reverting is one line (the ternary in
  the SAFE price loop) plus the regression test in `realdata.test.ts`.
- Not modelled either way: "Promised Options" (post-money safe), side letters, MFN.

Docs still describing the old rule (outside the engine stream's edit scope):
`README.md` ("Pre-money SAFEs are priced against the capitalization before any SAFE
converts") and the help text in `frontend/src/ui/views/captable.ts:35` (founder-ui was
told). Suggested wording: "…before any SAFE converts, plus any option pool top-up for the
round, so they do not dilute each other and are not diluted by the top-up."

## 2. Fractional shares and unrounded prices (open)

The engine keeps shares fractional and the round price unrounded. Real closings:

- round the Series A price per share, usually down to 4 decimal places ($3.3103 here,
  not $3.31034483…);
- issue whole shares, rounding each conversion **down** (the YC safe says fractional
  shares are paid in cash or rounded down);
- then derive the investor's shares from `investment / rounded price`.

On the real-data example the difference is under one share per row and under $1 of value
per holder, which is far below the precision of a planning model. It is still visible
when a founder compares FounderKit with a lawyer's pro forma line by line.

Options:

| Option | Pro | Con |
|---|---|---|
| A. Keep fractional (today) | Exact algebra; sums to 100% exactly; simple tests | Will not match a closing pro forma digit for digit |
| B. Round in display only (whole shares, 4-dp price) | Looks like a real cap table; math unchanged | Rows may not sum to the displayed total |
| C. Round in the engine (YC rounding rules) | Matches pro formas | Totals stop being exact; more rules to document; small drift between views |

Recommendation: **B**. Show whole shares and a 4-decimal price, keep the math exact, and
add one line under the table: "Shares shown rounded; closing documents round each
conversion down."

## Outcome (2026-12-11)

- The owner approved Part 1 and option B. The engine is unchanged.
- The view already showed whole shares (`fmtNum`) and a 4-decimal price. The SAFE table's note
  now adds: "Shares are shown as whole shares and prices to 4 decimals; the math is not
  rounded, and closing documents round each conversion down." A test in
  `frontend/test/ui.test.ts` pins it. README "How the model works" says the same.
- Still open before launch: confirm the clause against the YC pre-money safe text (it was
  checked from memory, offline). `docs/LAUNCH.md` lists it, and the README says so.

## Check against YC's text (2026-12-15)

The pre-money rule was checked against YC's "Post-Money Safe User Guide" (the SAFE User Guide PDF linked from
ycombinator.com/documents). Its table comparing the original safe with the post-money safe lists the option pool
increase as included and safes and notes as excluded from the original safe's Company Capitalization, and its
Example 2 prices a pre-money safe at "Pre-Money Valuation Cap / (Pre-Financing Fully Diluted Shares + Option Pool
Increase)". That is the implemented rule. Both of the guide's worked examples are tests (`code/test/yc-guide.test.ts`);
the old rule fails 3 of the 6. The original pre-money safe form is no longer on YC's documents page and was not read.

