# 2026-12-15 — Independent review of the exit waterfall

Reviewer: agent founder-review, branch `review/waterfall` (from `fix/liquidation-prefs` at 81e939d), 00:29 to
about 01:15 HKT. Load average 50 to 80 from other sessions.

Scope: the liquidation-preference waterfall added the same night (`code/src/waterfall.ts`, its callers in
`code/src/captable.ts`, `backend/src/{summaries,store}.ts`, `backend/src/tools/{captable,schemas}.ts`, the cap table
view, `infra/web-demo/`), its tests and `docs/ACCURACY.md`. The author's log and decision record were read only
after the review's own model and calculator were written and compared.

## Verdict

The numbers are right. An independent calculator written from the terms, before reading the engine, agrees with it
to a few cents on every hand-picked scenario, both YC worked examples and a seeded random sweep. The one
disagreement during the review was a reading in the review's own first draft, and the engine's reading is the one
the safe's wording supports (R4). Three problems were found and fixed: a solve that could freeze the server and the
view on large cap tables (R1, high), SAFE seniority before a round (R2, medium) and a silent understatement for
discount-only SAFEs in a sale before a round (R3, medium, now flagged and documented). Gate green.

## How the payout should work (written before reading `waterfall.ts`)

- **Preference claims.** Each preferred series claims `multiple x money invested`. Claims are paid from the most
  senior level down; within a level, pro rata to the claims (pari passu). A junior level gets nothing until every
  senior level is paid in full.
- **Non-participating** (the standard 1x): the series takes the greater of its claim or what it would get converted
  to common. Choices interact (a conversion lowers the common price per share), so the answer is a set of choices
  where no series gains by switching alone. For pari passu non-participating series the series convert in order of
  preference per share.
- **Participating**: claim first, then a share of the rest with common, as converted. **Capped**: the total, claim
  included, stops at `cap x invested` (NVCA and Feld and Mendelson count the preference inside the cap); what a capped
  series cannot take goes to the others pro rata (water-filling). Above the point where converting pays more than
  the cap, it converts. Uncapped participating never converts.
- **Common and options**: granted options are paid as common, as if exercised with no strike price (FounderKit has
  no strike data; stated in the view and ACCURACY). The unissued pool is never paid.
- **SAFEs converting in a priced round** (YC post-money safe, "Safe Preferred Stock"): the series of the round's
  preferred with "identical rights, privileges, preferences, seniority, liquidation multiple", except that
  "price-based preferences (such as the per share liquidation amount ...) will be based on the Safe Price". So the
  multiple, participation, cap and seniority are the round's, and the preference is `multiple x purchase amount`.
  One sub-series per conversion price (guide B.1).
- **A sale before any priced round** (YC "Liquidity Event"): the greater of the Purchase Amount ("Cash-Out Amount")
  or the amount payable on `Purchase Amount / Liquidity Price` common shares ("Conversion Amount"), where
  Liquidity Price = Post-Money Valuation Cap / Liquidity Capitalization. The Liquidity Capitalization counts issued
  stock, options and converting securities, but not securities "receiving Cash-Out Amounts or similar liquidation
  preference payments in lieu of ... as-converted payments", and not the unissued pool. The Cash-Out Amount is "on
  par with payments for other Safes and/or Preferred Stock" and senior to common; the Conversion Amount is on par
  with common. A post-money safe that converts therefore owns `amount / cap` of everything paid as converted.

Sources fetched with curl on 2026-12-15: ycombinator.com/documents, the post-money safe forms (valuation cap only,
discount only, MFN only, US) and the Post-Money Safe User Guide PDF (Appendix II Examples 1 and 2, questions 3 and
4).

## Method

- `code/test/review/indep-waterfall.ts`: a calculator that shares no code with the engine. Brute force: every
  combination of conversion choices is split mechanically, and the answer is a combination where no series gains by
  switching alone (all of them are kept, to see ties). Its own hand checks are in `waterfall.review.test.ts`
  (breakpoint at $10M, a 2x cap binding from $14M to $20M, one series' conversion changing another's, YC Example 1).
- `code/test/review/compare.ts` builds the calculator's input from the cap table input itself; only share counts
  come from `computeCapTable` (the SAFE conversion math, reviewed and tested since 2026-12-11).
- `code/test/waterfall.review.test.ts`: 11 hand-picked scenarios at 7 to 10 exits each; YC Example 2 (a pre-money
  safe next to a post-money one) against the guide's numbers; a stacked-preferred case; and a seeded sweep of 800
  random cap tables (0 to 3 preferred series with one or two holders each, multiples 0 to 3x, participation with
  and without caps, seniority 0 to 2, 0 to 3 SAFEs of every kind, a round with random terms half the time) at 6
  exits each, including every breakpoint the engine reports plus and minus $1. Tolerance $0.05 per holder.
- `frontend/test/waterfall.review.agreement.test.ts`: the assistant's exit text and the view's exit table, holder by
  holder (amount and how paid), on 120 random cap tables at 3 exits.
- Before and after each engine change: the old and the new engine on 9,000 random cases (payouts, breakpoints and
  the stable flag identical for R1).

## Findings

| # | Severity | Finding | Status |
|---|---|---|---|
| R1 | High | The solve was cubic in the number of series, and breakpoints multiply it by about 1,700 solves. A preferred holder without a series name is its own series, and the schema allows 1,000 holders: 1,000 separately entered preferred holders took about 30 s for the payouts alone; 300 took about 1.5 s for the payouts and did not finish the breakpoints in 2 minutes. Every cap-table summary (so every tool reply that includes one) and every render of the cap table view computes breakpoints, so the stdio server and the view would freeze. | **Fixed** (a5a096d): one warm-start pass in threshold order before the walk (same answers as before on 9,000 random cases), and a counted work budget for breakpoints (3M series evaluations; largest preferences first; past it the rest are null, which the view and text already handle). 1,000 series: 0.14 s; 300 series with breakpoints: 0.2 s. Regression tests fail on the old code (CPU time 23 s against a 1 s bound; the breakpoint test does not finish). |
| R2 | Medium | Before any priced round a SAFE's Cash-Out Amount was put at seniority 0. A lone preferred series entered as seniority 1 (the schema allows 0 to 20) was then paid ahead of the SAFE, though the safe says "on par with payments for other Safes and/or Preferred Stock". Example: Seed $2M preference at seniority 1 and a $1M SAFE, $1.5M sale: Seed $1.5M, SAFE $0; should be $1M and $0.5M. | **Fixed** (a5a096d): SAFEs sit with the most junior preferred level (with one level, on par with all of it). Stacked preferred is a genuine gap in the safe's wording: documented in ACCURACY.md limits and `key_decisions/2026-12-15-waterfall-review.md`. Regression test fails on the old code. |
| R3 | Medium | A discount-only SAFE in a sale before a round is paid its Purchase Amount only. Its Liquidity Price is the sale's common price times the Discount Rate, so in a large sale it takes up to `amount / discount rate` (25% more at 20% off), and the extra was shown going to the other holders. ACCURACY.md listed it as a limit, but the view and the text said nothing. | **Mitigated** (a5a096d): a cap-table warning names the SAFE and the range ($400K at 20% off: up to $500K). Not modelled on purpose: whether the "fair market value of the Common Stock" is read before or after the safe's own shares changes the number, and the after-reading has no answer in smaller sales. Documented as an ambiguity. |
| R4 | Info | The review's first draft left participating preferred out of a post-money safe's Liquidity Capitalization; the engine counts it. 1,304 of 3,166 cases with a SAFE, preferred and participation and no round disagreed until the reading was settled. The safe leaves out only securities paid a preference "in lieu of" the as-converted payment; participating preferred gets both, so it stays in. Engine right. | **Documented** in ACCURACY.md (a reading, no worked example exists). |
| R5 | Low | Exact ties before a round move money between others. In YC Example 1 at exactly $8M, Investor B is indifferent; A gets $360,000 if B takes its money back (the engine's choice) and $400,000 if B converts. | **Documented** (ACCURACY.md limits). Only at that exact value. |
| R6 | Low | A breakpoint is not always a single switch: with capped SAFEs next to earlier preferred and no round, a series can convert just above its breakpoint and go back higher up. 2 of 60,900 checks. The text's "converts above $X" is then the lowest switch. | **Documented**. |
| R7 | Low | The view lists a breakpoint for every series ("converts above $X"), including those already converting at this exit; the assistant's text lists only those that have not converted. Same numbers, different selection. | Open (wording only). |
| R8 | Low | A participation cap below the preference multiple is read as "no participation" and shown as "participating capped at {multiple}x"; a cap given with `participating: false` is ignored. Both silently. | **Fixed**: both readings stay, and the cap table now warns ("a participation cap of 3x has no effect on non-participating preferred"; "... is not above the 2x preference ..."), in the view and the text. Tests in `waterfall.review.regressions.test.ts`. |
| R9 | Info | Payouts are not rounded to cents or whole shares inside the engine (shares are fractional, as documented since 0.1). Display rounds (`$2.67M`), the Total row is the exit, and against YC's whole-share examples FounderKit is within $30 ($500,000 against $500,026, because YC multiplies by a price rounded to $0.8901). No figure is shown to the cent. | No change needed. |
| R10 | Info | Migration: a 0.1 workspace file loads to the same JSON and section revisions (author's test re-run); unknown or out-of-range terms are clamped or dropped by `repairTerms`; the strict model schema refuses misspelled term keys; `exitValue` is 0 to 1e15, NaN and Infinity cannot arrive over JSON and the engine maps them to 0 anyway. | No problem found. |
| R11 | Info | Web demo: `npm run demo:check` 16/16 locally on this branch's build. The live demo (https://founderkit-a48.pages.dev/, 200, title "FounderKit demo: runway, cap table, SaaS metrics and fundraising in your AI chat") runs the author's build without R1 to R3. R3 is reachable in the demo (a discount-only SAFE with no round). | Redeploy after the lead merges; not deployed from this unmerged branch. |
| R12 | Low | The convert-only fallback and the cycle walk are still cubic when the walk circles (SAFEs next to hundreds of separately entered preferred holders, no round). Not reached in any random run. | Open, noted. |

## Shared assumptions the calculator cannot check

The calculator and the engine agree, so a wrong reading common to both would not show. These are the ones that
matter, each written down in ACCURACY.md: options paid as common with no strike price; preferred that takes its
preference is out of the Liquidity Capitalization (the guide says so for safes; for preferred stock it is the
natural reading of the same bullet); a pre-money safe's capitalization leaves out every safe (Example 2 does this;
the original pre-money safe form was not read); a series decides as one; no debt, fees, escrow or carve-outs; no
dividends or anti-dilution. Nothing here is checked against a lawyer's or Carta's waterfall for a real company,
which remains the best next check.

## Gate

`npm run verify` on the final commit: typecheck clean, 482 tests in 38 files passing, view 342.87 kB (96.88 kB gzip),
demo build ok; `npm run demo:check` 16/16 locally.
