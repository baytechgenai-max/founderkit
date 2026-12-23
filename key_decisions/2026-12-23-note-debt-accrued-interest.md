# Convertible note debt before a priced round: principal plus interest accrued to the exit date

Date: 2026-12-23. Status: **decided by Claude for the owner, pending owner review** (round 27, branch
`r27/fk-convertible-note`). Amends decision 7 of `key_decisions/2026-12-19-convertible-notes-pro-rata.md`.

## Context

Round 4 modelled a convertible note before any priced round as debt repaid its principal ahead of every SAFE and
share, with interest "not counted" — a stated simplification. A note is a loan: its outstanding balance is principal
plus accrued interest, and a sale or a dissolution pays creditors that balance (the YC post-money safe ranks itself
"junior to outstanding indebtedness and convertible notes", section 1(d)(i)). The round-23 Dissolution Event made
the question concrete: what does a note holder get in a wind-down with $X left?

## Decisions

1. **The debt is principal + interest accrued to the exit date.** A new optional `exitDate` (YYYY-MM-DD) on
   `CapTableInput` (a query, like `exitValue`, never saved): before a priced round, `noteInterest(principal, rate,
   issueDate, exitDate, compounding)` accrues on the note's own terms (Actual/365 Fixed; simple, or annual
   compounding once per full 365 days — the same function the round conversion uses). The exit class for the note
   is its `amount` (principal + interest), paid as a preference ahead of every SAFE and share, pro rata to each
   note's amount if the exit is short.
   - *Alternatives*: keep principal only (rejected: understates a lender's claim, and the brief for this round asks
     for principal + accrued interest); accrue to "today" when no date is given (rejected: the core is pure and
     deterministic, and a result that changes with the wall clock cannot be tested or reproduced).
   - Without `exitDate` the debt is the principal only, exactly as before (every existing number unchanged), and the
     text says interest is not counted without an exit date.
2. **The exit date is ignored after a priced round.** There the note has converted on interest accrued to the
   round's `closeDate` and is preferred stock; the split is the same with or without an exit date.
3. **The same rule in a sale and in a dissolution.** Both treat a pre-round note as debt; `exitDate` flows through
   `cap_table_modeler`, `exitLines`, `summarize`, the view's Exit date field (view-only state, like the exit value)
   and the view's exit waterfall.
4. **Edges.** An exit date before the issue date, or no issue date, accrues nothing (with a warning when a date is
   set and the issue date is missing). An exit date after `maturityDate` warns, and the note is still repaid with
   interest to the exit date "as if extended" (the same reading as a round after maturity). A date outside
   1970-01-01 to 2100-12-31 is refused, as note and round dates are. A repayment premium ("exit multiple") is still
   not modelled.

## Not decided here

- What a note does at maturity on its own (repayment, a set-price conversion, an extension) — unchanged.
- A note issued between priced rounds, cash-paid interest, day counts other than Actual/365 — unchanged.
- OCF: `exitDate` is a query, not part of the workspace, so the export is unchanged.
