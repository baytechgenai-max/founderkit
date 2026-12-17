# Later rounds: the dilution path (2026-12-17)

**Status:** decided by Claude (agent hx-founder) during the hexagon push; owner review pending.

## Question

FounderKit modelled SAFEs and one priced round. The question founders ask most about a cap table is the next
step after that: "how much will we own after the seed and the Series A?", and what a sale pays then. Until today
the answer was "enter the closed round's share counts by hand and model the next one", which nobody does in a chat.

## Decision

1. `capTable.laterRounds`: up to four priced rounds after `round`, each `{ name, investor, preMoney, investment,
   targetPoolPct, liquidation }` (the same shape as `round`). Stored only when non-empty, so workspace files without
   it repair to the same JSON and keep their revisions. In field-level merges it is one field, like `round`.
2. Each later round is `computeCapTable` applied to the cap table the round before it left (`code/src/rounds.ts`):
   holders keep their shares; converted SAFEs and the round's investors become preferred holders with the money
   they paid, the round's liquidation terms and a series named after the round; granted options stay granted; the
   unissued pool after the round is the next starting pool. No new formula: the priced-round model already covers a
   round without SAFEs, so every later-round number rests on code that is already checked against YC's examples.
3. A sale is split after the last round (text and view), with every series keeping its own price and preference.
4. Later rounds need the priced round. Without it they are kept, flagged and not applied (a SAFE-only cap table has
   no round for them to follow).
5. Not modelled, and said so in the view, the docs and ACCURACY.md: pro rata rights, anti-dilution, secondary sales,
   new SAFEs between rounds. A down round gets a warning.
6. The view's "+ Add a later round" starts from 3x the last post-money, selling 20%, with a 10% pool and the next
   series name, because a round with a zero valuation is not a round and would not be saved.

## Why not the alternatives

- **A general multi-round ledger** (every round with its own SAFEs, notes, pro rata): far more surface for errors,
  and a system of record is what Carta and Capfolder are. FounderKit is a planning tool.
- **Projection presets** ("20% dilution per round"): fast to build, but a number a founder cannot tie to a term
  sheet. Terms per round keep every number traceable.

## Checks

By hand, closed form (300 random paths), a second engine (@1984vc/cap-table, 510 later rounds, 1 part in 10^9), and
the text and view agreeing. Details in `docs/ACCURACY.md`, "Dilution path".
