# 2026-12-15 — Decisions from the exit waterfall review

Status: **Decided by Claude (agent founder-review) for the owner, pending owner review.** Context:
`reviews/2026-12-15-waterfall-review.md`.

1. **A SAFE's Cash-Out Amount before a round sits with the most junior preferred series.** The safe says "on par
   with payments for other Safes and/or Preferred Stock". With one level of preferred (the usual case, whatever
   number it was given) that is now exactly what happens; before, the SAFE sat at seniority 0 and a lone series
   entered as seniority 1 was paid ahead of it. With stacked preferred the safe does not say which level; the most
   junior one never pays a SAFE ahead of a senior series. Alternatives: the most senior level (favours the SAFE, not
   in the text either); asking the founder (a new field nobody knows how to fill). Supersedes "safes at 0" in
   `2026-12-15-liquidation-preferences.md`, open question 2.
2. **Discount-only SAFEs in a sale before a round: warn, do not model.** Their Liquidity Price is "the fair market
   value of the Common Stock ... determined by reference to the purchase price" times the discount rate. Read after
   the SAFE's own shares, the SAFE takes exactly amount / discount rate in a large sale and the formula has no answer
   in a small one; read before, it takes less. Picking one would show a precise number the contract does not give.
   The cap table now names the SAFE and the range (up to amount / discount rate).
3. **Breakpoints have a fixed work budget** (3 million series evaluations per waterfall, largest preferences first).
   Counted work, not time, so the answer is the same on a loaded machine. Past the budget a series shows no
   breakpoint, as series beyond the first 12 already did. The payouts themselves are always computed in full.
4. **Participation caps that do nothing get a warning** (a cap on non-participating preferred; a cap not above the
   preference). The readings stay as they were.
