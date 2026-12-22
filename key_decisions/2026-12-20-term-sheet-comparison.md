# 2026-12-20: compare term sheets (the answer to "an accurate calculator in a crowded, free category")

Status: decided by agent `r5-founder` (round 5), implemented on branch `r5/r5-founder`. **The owner may overturn any
of them.** Log: `logs/2026-12-20-term-sheets.md`. Rules and checks: `docs/ACCURACY.md`, "Term sheet comparison".

## The question

The independent audit of 2026-12-17 scored FounderKit 6 / 4 / 3 / 4 / 6 / 5 and called it "an accurate calculator in
a crowded, free category". The brief: find the one or two things that make it clearly better than a spreadsheet,
Carta's and Pulley's free tools, 1984 Ventures' calculator or asking a chatbot, for a pre-seed or seed founder, and
build them.

## Evidence (free sources, 2026-12-19)

- Hacker News (Algolia API): "Show HN: Startup funding simulator" (fundingsimulator.com, 654 points, 161 comments,
  2024) is the largest founder-dilution thread. Its feature requests: "illustrate the effect of investor liquidation
  preferences during an exit. A graph of sale price vs your take would be really helpful for this since it's
  nonlinear"; "Enable multiple branches to show different simulations"; "Should add liquidation preferences and
  allow sales below the last priced round"; "how much employees would get". Its repository
  (zaknaj/funding-simulator, 330 stars) has had no push since January 2024 and has no liquidation preferences.
- HN comments on valuations: "the valuations are meaningless without understanding all the other undisclosed terms
  ... (eg. liquidation preference, participating preferred, etc)" (item 9722967); "$12m at $40m post-money with a 3x
  participating preferred? Literally all we know..." (9274474); "When a good startup compares two funding offers, it
  does not automatically pick the one that gives the highest valuation" (498329). Stories on the option pool shuffle
  (most of them the Venture Hacks article) were posted to HN seven times, 2007 to 2023.
- Competitors (`gh search`, READMEs, 2026-12-19): no open-source tool found that compares term sheets on the
  founder's own cap table with an exact crossover. MAASAI-Labs/safe-cap-table-mcp (1 star) has `compare_scenarios`
  for ownership and price only, no exit. prefstack (0 stars) has side-by-side term sheets in an investor mode
  (payout, MOIC, IRR at a few exits), no crossover, no counter-offer, not in a chat. 1984vc/cap-table (149 stars) has
  no waterfall. Hemrock's Excel tool (51 stars) has a waterfall in a spreadsheet. Carta's and Pulley's pages
  could not be read by script (403 / JavaScript only); not compared.
- A chatbot asked the question can do each step but not reliably all of them (pool shuffle, SAFE conversion, the
  waterfall with conversion choices, then a root search); FounderKit's numbers are checked against an independent
  waterfall on random cap tables.

## Decisions

1. **Build a term sheet comparison ("negotiation mode") first**, of the four candidate directions. It is the moment
   with the most money at stake (the night the offers arrive), the one a spreadsheet does worst (two waterfalls and
   their crossing), and it reuses the engine that is already checked (cap table, notes, pro rata, waterfall).
   *Not taken now*: a dilution forecast with ranges (the later-rounds path already answers the point question;
   ranges are guesses about future rounds, not terms on the table); an investor-update or board-deck export (a
   format, not an answer; competitors and templates abound); a standalone "what am I signing" explainer (folded in:
   "what each term costs" gives each term's cost in the founder's own numbers).
2. **What is compared**: the money terms (pre-money or post-money, amount, pool after the round, preference multiple,
   participation and its cap, seniority). Governance terms, anti-dilution, dividends and redemption are not modelled
   and are said not to be. The sale is just after the offer's round by default; `afterLaterRounds` (a Sale menu in the view) follows each
   offer with the saved later rounds and compares the sale after the last of them (added the same night, once the
   single-round version was checked).
3. **Crossovers are found exactly, not sampled**: payouts are piecewise linear in the sale price, so the difference
   is split until each piece is linear and its zero is interpolated; the linear tail is solved from the slopes. A
   grid would miss crossings between points and be off by up to a grid step.
4. **The second differentiator is the counter-offer**: the pre-money at which the weaker offer would pay the founder
   as much as the best at one sale price (default: the tabled sale nearest 2x the largest post-money; the founder or
   the model can set it). It is the number a founder takes back to the investor. When no valuation can close the gap
   (a non-participating preference below its conversion point), it says so: that is itself the negotiating point
   ("drop the 2x", not "raise the price"). The same is solved for the other lever, the preference multiple at the
   offer's own pre-money (on the sample: $396M pre-money, or at most 0.31x instead of 2x).
5. **"What each term costs" uses one fixed order** (pre-money, amount, pool, multiple, participation, seniority,
   pay-to-play) and says that another order can split the difference differently; the steps always add up to the
   total.
6. **Offers are saved in the workspace** (`capTable.offers`, at most four, a whole list like later rounds), so a
   founder can come back to them, and **never put in read-only links**: a founder may not be free to share an
   investor's terms. A hand-made link that carries them has them dropped on open.
7. **A 14th tool, `compare_term_sheets`**, rather than another field on `cap_table_modeler`: a model asked "which
   term sheet is better" finds it by name and description. It accepts holders, SAFEs and notes in the same call, a
   post-money quote (stored as the pre-money), `exits`, `focus` (founders, a holder, a SAFE, a note, or the option
   holders) and `matchAt`.
8. **The chart plots the difference against the first offer**, not the two payouts: on the sample, an $8.8M gap near a
   $20M sale is invisible on a payout chart that runs to $1B.

## What would change these

- A founder interview where the comparison does not match a lawyer's or Carta's numbers (the interview kit's
  question works as is: "compare your two term sheets; do the numbers match?").
- Founders asking for different later rounds per offer (an investor who would lead the A, say): today every offer
  is followed by the same saved later rounds.

## Addendum, 2026-12-23 (round 22): pay-to-play and the round-20/21 note terms

1. **An offer takes `payToPlay`** (the same object as `PricedRound.payToPlay`, decided in
   `key_decisions/2026-12-22-pay-to-play.md`): omitted = none. The offer's round carries it into the cap table's own
   pay-to-play, so the existing engine does the work: existing preferred holders in scope not in `participating`
   whose series is priced down convert to common (or `convertTo`, a lesser series), keeping their shares and losing
   their preference (or part of it); a participant keeps its preferred and buys its full pro rata share.
   *Alternative*: apply the saved round's provision to every offer. Rejected: an offer replaces the saved round's
   terms (as its liquidation terms do), and two offers usually differ in whether they carry the provision at all.
   "Use as the round" in the view copies the offer's provision onto the round.
2. **What the comparison shows for it**: the offer's line in words (`payToPlayText`), the holders converted or
   admitted (`OfferOutcome.payToPlay`), a "Pay-to-play" row side by side and a `payToPlay` step in "What each term
   costs" (last in the fixed order), insights ("Pay-to-play: under P2P, Seed fund (Seed) converts to common:
   preference $3M → $0, ownership 25%"), and through the existing waterfall and crossovers the difference in
   preferences, proceeds and ranges. `afterLaterRounds` carries a conversion into the later rounds.
3. **The round-20/21 note terms were not missing, but were invisible**: anti-dilution (in the later rounds),
   MFN and annual compounding are the cap table's notes, so every offer already converted them through
   `computeCapTable` / `computeRoundPath` (the offer's round is the note's conversion round; `closeDate` is kept).
   The outcome now carries the anti-dilution rounds (`OfferOutcome.antiDilution`) and the insights state each:
   "Anti-dilution: under High, Series A is priced below Angel note's conversion price ...", "MFN: under High,
   Early's note converts at ... on the better terms of Later ...", "Annual compounding: under High, ...".
4. **Checks**: `code/test/offers.paytoplay.test.ts` (16), `code/test/offers.notes.test.ts` (11), view, schema,
   store and e2e. Rules: `docs/ACCURACY.md`, "Term sheet comparison".
