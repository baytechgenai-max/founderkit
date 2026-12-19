# 2026-12-20: compare term sheets and counter-offers (round 5, branch `r5/r5-founder`)

Agent `r5-founder`, no sub-agents. Brief: `.lead/ROUND5.md` and the lead's prompt ("answer the audit's critique with
evidence: the 1 to 2 things that make FounderKit clearly better than a spreadsheet, Carta's and Pulley's free tools,
1984vc's calculator or asking a chatbot, and build them"). Built and tested from an APFS copy under
`~/.cache/vibe-r5/r5-founder` (esbuild hangs under `~/Documents`), heavy steps under `nice -n 10`, one Chrome at a
time with its own temp profile. Nothing pushed or deployed. Decision record:
`key_decisions/2026-12-20-term-sheet-comparison.md`.

## Research (about 25 minutes, free sources only)

- **Hacker News** via the Algolia API (`hn.algolia.com/api/v1/search`, `items/<id>`), queries "two term sheets",
  "comparing term sheets", "term sheet dilution", "liquidation preference explained", "cap table dilution
  calculator", "option pool shuffle", "safe dilution", "which term sheet", "higher valuation", "participating
  preferred", "Ask HN term sheet", "dirty term sheet", "pro rata seed", "two offers valuation".
  - The largest founder-dilution thread: "Show HN: Startup funding simulator" (item 39120647, 654 points, 161
    comments, January 2024). Requests in it: "illustrate the effect of investor liquidation preferences during an
    exit. A graph of sale price vs your take would be really helpful for this since it's nonlinear"; "Enable multiple
    branches to show different simulations ... share it via a link"; "Should add liquidation preferences and allow
    sales below the last priced round"; "I'd also love to see how much employees would get". Its code
    (zaknaj/funding-simulator, 330 stars) was last pushed 2024-01-26 and its README is a placeholder.
  - On valuation versus terms: items 9722967 ("valuations are meaningless without understanding all the other
    undisclosed terms ... liquidation preference, participating preferred"), 9274474 ("$12m at $40m post-money with
    a 3x participating preferred? Literally all we know..."), 498329 ("When a good startup compares two funding
    offers, it does not automatically pick the one that gives the highest valuation").
  - Option pool shuffle: seven stories 2007 to 2023 (most of them the Venture Hacks article).
- **Competitors** (`gh search repos` and READMEs as `baytechgenai-max`, 2026-12-19): term sheet comparison 0 to 13
  stars (a 2011 calculator, a Notion template); MAASAI-Labs/safe-cap-table-mcp (1 star, an MCP server):
  `compare_scenarios` returns ownership and price per share with deltas, no exit; sandiipyaadav/prefstack (0 stars):
  side-by-side term sheets in an investor mode (payout, MOIC, IRR at a few exits), no crossover, no counter-offer;
  bhupendra05/exitsim (1 star) a CLI waterfall; tdavidson/cap-table-tool (Hemrock, 51 stars, Excel and Sheets); 1984vc/cap-table (149 stars) no waterfall. Pulley's and Carta's tool pages answered with a JavaScript shell or
  403 to `curl`; not compared (said in the record).
- **The Venture Hacks article** (venturehacks.com/option-pool-shuffle, read 2026-12-20): its two worked examples
  ($6M and $7M effective) became tests.

Conclusion: the strongest gap, with the most money at stake for a seed founder, is comparing offers on the founder's
own cap table through the preferences, with the exact sale price where one offer overtakes the other. The second is
the number to take back to the investor: the pre-money that would make the weaker offer as good. A dilution forecast
with ranges and an investor-update export were weighed and not built (record, decision 1).

## What changed (commits on `r5/r5-founder`, from a1fd73d)

| Commit | What |
|---|---|
| 55bf6e3 | `code/src/offers.ts`: `compareOffers`. Each offer as the round on today's cap table; effective pre-money; payouts by sale price; crossovers from a piecewise-linear split (no sampling gaps) and the linear tail; best offer by range; what each term costs, one at a time. `exitPayoutFn` in `waterfall.ts` (one model, many exit values) |
| 286acca | `compare_term_sheets` (the 14th tool): offers saved in `capTable.offers` (store repairs and bounds them), a post-money quote stored as pre-money, holders/SAFEs/notes in the same call, `exits`, `focus`, `save: false`; text for the model (`compareLines`); read-only links drop offers (also from a hand-made link); the cap table text names saved offers |
| e6306e3 | Cap table view: "Compare term sheets": editor (2 to 4 offers, "Use as the round"), side-by-side table, chart, payouts by sale price, the cost of each term, a focus menu |
| ea7cc1f | Web demo: a canned term sheet question; the chart plots the difference against the first offer (a payout chart to $1B hid an $8.8M gap); `check.mjs` clicks away from the window's edge (below) |
| d37aedc | The random sweep reads each offer as the round itself, so a broken `offerRound` fails it |
| 47d738c | Counter-offers (`matchAt`): the pre-money at which a weaker offer, other terms unchanged, pays the focus holder as much as the best; or "no valuation can". Best-offer ranges also change where two offers start or stop paying the same (a lead ending in a tie had been reported as a tie throughout). Option holders in the focus menu |
| e3932b2 | Speed: no breakpoint search for term steps and counter-offers; payouts remembered per exit value |
| 1463f99, b7771a3 | Docs (ACCURACY, README, CHANGELOG, LAUNCH, STATUS, this log, the record); the demo check asserts the counter-offer |

## Checks

| Check | Result |
|---|---|
| Closed forms (`code/test/offers.test.ts`) | Acme ($20M pre, 15% pool, 2x participating) against Beta ($16M, 10%, 1x): $1.625 a share, $16.25M effective; payouts `13/17 (x - 10M)` and `x - 5M` / `139/189 x`; crossover `$10M x 13 x 189 / 94` = $261,382,978.72; counter-offer at $50M `5M/s - 5M` = $67.9M; Beta against Beta 2x: lead to $37.8M (`$10M x 189 / 50`), then a tie, and no pre-money can close it |
| Venture Hacks examples | 20% pool: $1.00, $6M effective; 10%: $1.17, $7M |
| Independent waterfall, 120 random cap tables x 2 offers | all tabled payouts (10^-6 of the sale), 53 crossovers (independent grid + bisection, 10^-5), 3 probes per best-offer range, 57 counter-offers (the reference pays the target at the solved pre-money; 0.1% lower pays less) |
| Mutations | interpolating crossovers at piece midpoints fails the sweep; dropping the offer's liquidation terms in `offerRound` fails 6 tests, the sweep among them |
| New tests fail on a1fd73d | yes, every one: the engine and display files cannot load; the store and link tests fail (offers kept / not dropped); the 4 stdio e2e tests fail (no such tool) |
| Text and view | the assistant's payout rows and sale-range sentence match the view on 60 random cap tables |

## Gate (Node 20.19, load 56 to 113 during the runs)

| Step | Result |
|---|---|
| `npm run verify` | green, **662 tests / 51 files** (a1fd73d: 630 / 49); view **438.55 kB / 126.21 kB gzip** (+25.58 / +7.73) |
| Web demo check | **27/27** (was 25: + the term sheet question with crossover, counter-offer and chart; + two offers added in the view at 390 px) |
| `browser-check.mjs` | **45/45** |
| `view-e2e.mjs` | **14/14** |
| `mcp-app-check --render --allow-destructive` (throwaway `FOUNDERKIT_HOME`) | **41 passed, 1 warning** (was 38 / 1; the same expected `remove_investor {}` warning); without the flag 16 passed, 10 skipped |
| Screenshots looked at | the comparison at 1000 px light and 390 px dark: no sideways scroll; tables scroll in their boxes; the difference chart shows the gap, its peak and the crossover |

### The web demo check's lost clicks (found today, not caused by this branch)

On this machine today the check failed its two OCF steps on a1fd73d too (23/25 there). A probe found that a mouse
click on the OCF summary, at y 832 of the 900 px window, never reached the view (no pointerdown in its document),
while Enter on the same element worked and the same click after scrolling the target to the middle worked. `tap()`
now scrolls a target that is within 100 px of the window's top or bottom to the middle, and resends a click the
view's element did not receive within 3 s (at most 3 times; a click that arrived is never repeated). With that:
27/27, three times.

## Speed (CPU time, p50 of 15, load about 60)

| Comparison | CPU |
|---|---|
| Sample (3 holders, 2 SAFEs), 2 offers | 21 ms |
| Sample, 3 offers | 43 ms |
| 200 holders, 12 SAFEs, 2 offers | 54 ms |
| 200 holders, 12 SAFEs, 3 offers | 232 ms (735 ms before e3932b2) |

## Hexagon: before (the 12-17 independent audit) and after (this agent's judgement)

| Axis | Before | After | Evidence |
|---|---|---|---|
| 1. Best product | 6 | 7.5 | No free or open-source tool found compares offers on the founder's own cap table (SAFEs, notes, pool, pro rata) through the preferences with the exact crossover and a counter-offer; the nearest (prefstack, safe-cap-table-mcp) stop at payouts at a few exits or at ownership. Every new number is checked against an independent engine. Not higher: no founder has used it; governance terms and later rounds are out of the comparison |
| 2. Fit to the user | 4 | 5 | The pre-seed founder's moment ("two term sheets arrived; which one?") is one sentence or one tool call; the demo has it as a canned question. Setup (clone, build, config) is unchanged, which is most of the gap |
| 3. Product-market fit | 3 | 3 | No users, nothing public. Demand evidence is stronger (the 654-point thread asked for exactly this graph), but that is not fit |
| 4. Technical innovation | 4 | 6 | Exact crossovers of two waterfalls by a piecewise-linear split (not sampling) and an inverse solve for the matching pre-money, both checked against a brute-force engine written separately; in an MCP App with a text fallback |
| 5. Performance | 6 | 6 | 21 ms for the sample's comparison; 232 ms for 3 offers on 200 holders and 12 SAFEs; +7.7 kB gzip |
| 6. Solves a real problem | 5 | 6.5 | The choice between term sheets is the largest money decision at seed; on the sample, a $30M-pre 2x participating offer pays the founders less than a $24M-pre clean one at every sale from $7.5M to $461M, and would need a $396M pre-money to match at $72M: valuation barely makes up for a participating preference. A spreadsheet or a chatbot rarely shows that. Not confirmed by users |

## Left, and why

- **Not merged, not deployed.** The lead merges; the public demo still runs the 12-15 build.
- **Not run in a live host** (Claude, ChatGPT, VS Code), as before.
- **One round at a time**: offers are not carried through `laterRounds`; governance terms are not compared.
- **Counter-offers move the pre-money only**; matching by changing the multiple or participation is shown in the
  term steps, not solved for.
- **No user has checked the comparison** against a lawyer's or Carta's numbers. The interview kit's question works
  as is.
