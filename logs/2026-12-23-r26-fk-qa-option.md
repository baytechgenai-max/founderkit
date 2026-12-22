# 2026-12-23, round 26: independent QA of FounderKit option grants and exercise

Branch `r26/fk-qa-option`, worktree `.claude/worktrees/r26-fk-qa-option`, from `main` `b31a196`.
Scope: the round-25 option grants and exercise (`3c15c67..b31a196`; record
`key_decisions/2026-12-23-option-grants-and-exercise.md`, log `logs/2026-12-23-r25-option-exercise.md`, the
`docs/ACCURACY.md` option rows). Rules in `.lead/ROUND20.md`.

## What was checked independently

Recomputed by hand from the documented model (an option is the right to buy common stock at the strike; the
grants are the granted options, counted in the fully diluted total from the start; an exercise moves shares from
Options granted to a new common row `exercise:<grant id>` and pays `exercised x strike` to the company, so issued
shares rise and fully diluted ownership does not change; the exit pays an unexercised grant its spread
`shares x (common price - strike)` when in the money and nothing when out of the money, the strike being cash to
the company: payouts plus `strikeCash` equal the exit value).

- **Hand computations** (all agree with the engine):
  - Base case: Founders 8M, pool 1M, Alice 1M at $0.10, 400,000 exercised: $40,000 cash, issued 8M -> 8.4M,
    FD Founders 80% / Alice 4% / options 6% / pool 10%; $10M exit p = 10/9, Founders 8,888,888.89, Alice common
    444,444.44, Alice options 606,666.67, strike cash $60,000; $10M = payouts + strike cash. Zero exercise; all
    exercised (no options, no strike cash); strike above the exit ($2.00 at a $1.25 price: 0; at $25M: 777,777.78
    and $2M strike cash); strike above the round price (500,000 at $2.00, Seed $8M/$2M: loss $555,555.56; the
    round numbers unchanged without the exercise); in the money at the round price (7/9; gain $271,111.11);
    Seed then Series A (price 7/3, total 15M; $50M exit p = 350/96, strike cash $60,000); preferred first, then
    the spread; strike-0 grant and plain `optionsGranted` identical at every exit probed; grants replace
    `optionsGranted` with a warning.
  - **Strike exactly at the common price** (new test): Founders 8M, Alice 1M at $1.00, exit $9M: p without her
    1.125, with her 9M/9M = $1.00, not above the strike -> out of the money, paid 0, Founders take $9M; at $9.1M
    she is in the money (p = 9.1/9, spread $11,111.11, strike cash $1M).
  - **Unallocated guard** (new test; the guard `f9d7d04` had no test): only equity Pref 6M shares invested
    $2.5M (1x non-participating) + Alice 2M options at $0.30, exit $3M: converting would give Pref
    6M x 0.375 = $2.25M < $2.5M, so Pref takes its preference; left $0.5M for 2M options is $0.25 < $0.30 ->
    out of the money, paid 0; no common holder: p 0, unallocated $0.5M, 2.5M + 0 + 0.5M = $3M. With strike
    $0.10 the option is paid 300,000 and $200,000 strike cash, nothing unallocated. Without options Pref
    converts and takes $3M.
  - **Exercise next to a SAFE** (new test): Founders 8M, post-money SAFE $1M at $10M cap, Alice 1M at $0.10,
    400,000 exercised: total 9M -> 10M after the SAFE's 1M shares; $5M exit: SAFE takes its $1M preference
    (converted 1M x 0.50 = $500K), p = 4/9: Founders 3,555,555.56, Alice common 177,777.78, options 206,666.67,
    strike cash $60,000; $20M exit: SAFE converts 2M, p = 2, Founders 16M, Alice common 800K, options 1.14M,
    strike cash $60,000; both sum to the exit.
  - **Pay-to-play** (new test): Founders 6M, Seed 3M preferred at $1.00, Alice 1M at $0.10 (400,000 exercised),
    Series A $4M pre / $2M with pay-to-play {}: price 0.40, total 15M, Seed converts; $4M exit p = 0.20:
    Founders 1.2M, Seed 600K, Alice common 80K, options 60K, strike cash $60K, Series A $2M. Plain
    `optionsGranted` gives the same price, total and pay-to-play outcome.
  - **Secondary sale** (new test): Early sells 500,000 to Buyer at $1.00; issued 9M -> 9.4M (the sold shares are
    still issued); $12M exit p = 1.2: Founders 9.6M, Early 600K, Buyer 600K, Alice common 480K, options 660K,
    strike cash $60K.
  - **Convertible note** (new test): $500K note at 8% from 2025-01-01 to 2026-01-01 (interest $40,000, amount
    $540,000) at a $5M cap, Seed $10M pre / $2.5M: price 1.002808, total 12,465,000, 972,000 note shares; the
    same with `optionsGranted` 1,000,000; $15M exit sums with $60,000 strike cash.
  - **Anti-dilution** (new test): broad-based weighted average (Founders 4M, 500,000 options, pool 500,000,
    note $300K at 10% $5M cap, Seed $8M/$2M, Series A $3M/$1.5M): A = 6,662,500, conversion price 1 ->
    0.813684344; prices, totals and the adjustment identical to `optionsGranted` 500,000; $20M exit sums with
    $30,000 strike cash.
  - **Dissolution** (new test): Founders 8M, Seed 2M preferred bought for $2M, Alice 1M at $0.10 (400,000
    exercised), $3M left: Seed takes $2M preference, p = 1/9, Founders 888,888.89, Alice common 44,444.44,
    options 6,666.67, strike cash $60,000; sums to $3M, nothing unallocated.
  - **Two grants to one holder** (new test): 1M at $0.10 (400,000 exercised) and 500,000 at $0.50 (100,000
    exercised): $90,000 cash, 1M outstanding, two rows; $10M exit p = 20/19, both grants in the money (spread
    571,578.95 and 221,052.63), strike cash $260,000.
  - **Ids** (new test): holder id `exercise:g1` -> the exercise row becomes `option:exercise:g1`; duplicate grant
    ids -> `g` and `grant:g`; a grant id equal to a holder id -> `grant:g1`, carried with its exercise row
    through Seed and Series A; the exit after Series A keeps the grant's strike and sums to $50M.
- **Independent fuzz of the waterfall** (a brute-force check over the engine's own inputs, sharing no code with
  `waterfall.ts`): 4,000 seeded random cap tables (0-2 preferred series, multiples 1-3, participation and caps,
  seniority 0-1, optional common, 0-2 grants with strikes 0 to 20, pool) x 10 exits ($0 to $200M) x sale and
  dissolution = **69,720 cases, 0 mismatches**: payouts + strikeCash + unallocated = exit; no negative payout;
  every in-the-money option pays `shares x (p - strike)` at the one common price with p > strike; every
  out-of-the-money option pays 0; strikeCash = the strike on the in-the-money options. 50 cases had unallocated
  money (the guard held: p 0, nothing paid to the option).
  Note: 1,020 cases had an option out of the money by the rule although the final price without it was above its
  strike (a grant too large to exercise: including it would push the price to or below its strike) — the
  documented reading (ACCURACY "Solving the common price"), paid 0 as stated.
- **`exitPayoutFn` vs the waterfall** (the term-sheet comparison's payout curve): 1,500 random cap tables x 5
  exits, sales only: 6,770 comparisons. On main **229 mismatches**, all options out of the money by the rule
  that the curve still paid (found via the divergence below); after the fix **0**.
- **OCF export and round trip**: schema-validated every file of the new tests; export -> `importOcf` with a
  partial and a full exercise and with two grants to one holder: the same holders, shares, options total and
  unissued pool; counts and `describeOcfExport` agree with what the package holds.
- **Extremes and refusals**: negative shares ignored (as holder rows are); NaN, Infinity and string shares
  ignored; missing, negative and non-finite strikes refused; huge strike clamped to 1e12; exercised above shares
  refused, exercised within 1e-9 of shares clamped; huge shares (1e15) accepted by the core (the schema caps at
  1e13; store repair rounds); NaN and Infinity exits pay 0; a $1e15 exit with a 1e15 grant sums exactly.
- **Store, tools, view, text**: round 25's store/schema/e2e/view tests re-run; `compareLines` and `summarize`
  with a grant show the spread rule and the out-of-the-money insight (Founders $7.11M at a $10M sale, $9.85M at
  $20M); the view's loss case (strike $2.00 above the Seed price 8/9: `$444K gain -$556K`, exit `Bob (options)
  4.4% Options $0`, note without an amount) added as a test; the demo check exercises the editor, table and exit.

## Divergences found and fixed

1. **`exitPayoutFn` overpaid an option the waterfall leaves out** (`b091199`). The curve used by
   `compare_term_sheets` paid `shares x (common price - strike)` whenever the final price was above the strike,
   not the waterfall's in-the-money set: Founders 8M, Alice 5M options at $1.00, exit $10M: waterfall pays
   Founders $10M and Alice 0 (including her: 10M/13M = 0.769 < $1.00); the curve paid Alice 5M x (1.25 - 1.00) =
   $1.25M, so the payouts summed to $11.25M and the comparison's payouts/crossovers for that holder were wrong.
   It now uses the evaluation's in-the-money set as `exitWaterfall` does. Test: the excluded grant at $10M and
   $20M, the curve equal to the waterfall at 9 exits, the at-the-money strike, and a `compareOffers` case whose
   founders payouts equal the waterfall.
2. **OCF export: the exercised shares did not name the stock plan, and the counts were off** (`df2711d`).
   - The exercised `TX_STOCK_ISSUANCE` had no `stock_plan_id`, so FounderKit's own importer (the plan's reserve
     less what names it) gave a pool of 1.4M instead of 1M and a total of 10.4M instead of 10M for Founders 8M,
     pool 1M, Alice 1M at $0.10 with 400,000 exercised — contradicting the export's own rule and the view's
     "Importing it back here gives the same cap table". The issuance now carries `stock_plan_id` (OCF: "Stock
     issued from a plan"); the round trip returns the same cap table (pool 1M, total 10M).
   - `counts.stockIssuances` left out the exercised issuance (1 instead of 2; `describeOcfExport` and the view's
     OCF summary said "1 stock issuance"); `counts.optionGrants` counted a grant when every option had been
     exercised and no OPTION grant was written. Both now count what the package holds.
   - `granted` is the sum of the rounded grant shares when grants are listed (it was the rounded sum), so the
     plan reserve and the OPTION quantities always agree.
   - Notes and docs (ACCURACY, README, CHANGELOG) said "one OPTION grant per holder"; the export writes one per
     grant entered (two grants to one holder are two grants at their own strikes). ACCURACY also states the
     unallocated guard on the exit row.
   Tests: `code/test/ocf-option-qa.test.ts` (round trip after an exercise, all exercised, two grants to one
   holder, counts, validation of every file); the round-25 OCF test updated.
3. **The same-name-holder warning fired on a holder's second grant** (`ef5de97`). It compared with every row in
   `eff`, including the earlier exercise rows, so a second grant to Alice warned that it was "a separate common
   row from the holder already on the table with that name" (there was no such shareholder). It now compares
   with the shareholders only; a shareholder of that name still gets the warning. Test: two grants to Alice
   (no warning, cash $90,000, exit $10M p = 20/19, strike cash $260,000) and a shareholder named Alice (warns).
4. **Missing regression coverage for the riskiest edges** (`b091199`, `49c6287`): the unallocated guard (no test
   in `f9d7d04`; the new test fails without the guard), the at-the-money strike, the curve equal to the
   waterfall, SAFE / note / pay-to-play / secondary / anti-dilution / dissolution interactions, grant and
   exercise ids that collide with holders and across rounds, the term-sheet curve on an offer with a grant, the
   exercise at a loss in the view.

## Gates

Load averages were 37-66, so the shared `heavy.sh founder` queue was used; gates ran in the cache copy
`~/.cache/vibe-r13/r26-fk-qa-option` (Node 24.22), built from the worktree at `ef5de97`.

- `npm run verify`: **pass** (exit 0): typecheck of code, backend and frontend clean; vitest **90 files, 1297
  passed, 1 skipped (1298)** (main `b31a196`: 88 files, 1281 passed, 1 skipped (1282); this branch adds 2 files
  and 16 tests: 12 in `code/test/captable.option-qa.test.ts`, 3 in `code/test/ocf-option-qa.test.ts`, 1 in
  `frontend/test/option-exercise.display.test.ts`); frontend build (app.html 636.35 kB) and backend build ok; web
  demo built (infra/web-demo/dist, 6 files). Log `/tmp/r26-fk-qa-verify2.log`.
- `npm run demo:check` (scratch-only `check.r26.mjs`, which adds `--use-mock-keychain --password-store=basic` to
  Chrome's launch; `lockf /tmp/headless-browser.lock`, `PLAYWRIGHT_CORE=~/.cache/vibe-r18/check/node_modules/playwright-core`):
  **pass, 75 passed, 0 failed** (exit 0), including the two option checks. Log `/tmp/r26-fk-qa-demo.log`,
  screenshots `/tmp/r26-fk-qa-shots`.
- The demo numbers are unchanged (the sample workspace has no `optionGrants`).

## Left out

- The same as round 25 (vesting, expiry, early exercise, tax; exercise cash not carried into runway or the exit;
  options after a round's close; OCF import without strikes). Not re-opened.
- OCF import still reads the unexercised grants as the plain total with no strike (documented in ACCURACY), so
  a round trip after an exercise keeps the cap table (holders, shares, options total, pool) but not the exit
  spread of the unexercised options.
- `exitPayoutFn` has no dissolution mode (it never had; term-sheet comparison is a sale).
- The view's exit note says "Ignores option strike prices" when every grant with a strike is fully exercised
  (no options remain in the exit): left as the plain wording.
