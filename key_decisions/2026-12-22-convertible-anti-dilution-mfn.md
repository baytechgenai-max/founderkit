# Convertible notes: anti-dilution on the conversion price, and MFN

Date: 2026-12-22. Status: **decided by Claude for the owner, pending owner review** (round 20, branch
`r20/convert-terms`).

## Context

The 2026-12-19 notes model (`key_decisions/2026-12-19-convertible-notes-pro-rata.md`) listed anti-dilution and MFN
as not modelled, and the dilution path warned that a down round gave earlier investors no extra shares. These are
the two terms a founder and a seed investor most often argue about in a note: what happens if the next round is
down, and what happens if a later note gets better terms.

## Decisions: anti-dilution

1. **A note converts at the lowest of its cap price, its discount price and the round price** (decision 3 of
   2026-12-19). That round therefore can never price below the note's conversion price: a down round at conversion
   is already captured by converting at the round price. Anti-dilution is applied at a **later priced round**
   (`laterRounds`, i.e. the round after the one the note converts in) when that round's price per share is below
   the note's conversion price. It is carried from round to round by `NoteProtection` in `computeCapTable` and
   `carryForward` in `rounds.ts`; it is not saved on the workspace.
   - *Alternative*: apply anti-dilution at the conversion round against the note's cap price. That would give the
     note *fewer* shares than converting at the round price whenever weighted average prices the note above the
     round price, which is not protection; rejected.
2. **Four types**, on the note (`antiDilution`):
   - `none` (default): the note's shares do not change (today's numbers).
   - `broad-based` weighted average: `CP' = CP x (A + B) / (A + C)`, where
     - **A = the fully diluted pre-round capitalization** immediately before the round's new shares: every holder's
       shares (founders, investors, and SAFEs and notes that converted in earlier rounds), granted options, the
       unissued option pool **after its top-up for this round**, and every SAFE and note converting in the round.
       (In a later round all SAFEs and notes have converted, so A = every holder + granted options + unissued pool
       + pool top-up.) This is the task's stated broad-based definition: the option pool and all outstanding
       convertibles are in A.
     - **B = the round's investment / CP** (shares the round's money would buy at the old conversion price).
     - **C = the round's investment / the round price** (shares the round's money buys at the new price; the round's
       pro rata purchases come out of the same investment at the same price, so the consideration is the whole
       round investment).
   - `narrow-based` weighted average: the same formula with **A = issued shares only**: every holder's shares on an
     as-converted basis, including earlier conversions, **excluding** granted options, the unissued pool, the
     pool top-up and any outstanding convertibles.
   - `full-ratchet`: `CP' = the round price`.
3. **Shares and dilution**: the note's shares become `amount / CP'` (amount = principal + interest). The extra
   shares are issued **before the round's new money**, so they are in the round's pre-money and the round price is
   solved again with them: they dilute existing holders (founders, employees, earlier investors), not the new
   investor. The note's liquidation preference stays on the amount it converted (`principal + interest`); the extra
   shares are preferred of the same series.
4. **One adjustment per round per note; the adjusted price carries into the next round.** If a later round prices
   above the adjusted price, nothing more changes. The fixed-point solve in `computeCapTable` solves the round
   price, pool top-up, SAFE/note shares and the protected notes' conversion prices together (the extra shares
   raise the price, which changes the weighted-average price, and so on).
5. **What the outputs show**: `CapTableResult.antiDilution` holds each adjustment (conversion price before and
   after, shares before and after, extra shares, ownership after, and A, B, C for weighted average);
   `RoundPath.antiDilution` adds the same round **without** anti-dilution (price, total shares, the note's
   ownership, founders' ownership, and every existing holder's ownership), which the view shows as "vs" columns
   and the assistant's text states in one insight per adjustment. The dilution path stages and the final cap
   table (and so the exit split) use the adjusted shares. Notes with `antiDilution: 'none'` get an insight saying
   their shares do not change.
6. **Not modelled**: anti-dilution for a round's other preferred shares (the charter's own weighted-average
   clause), for SAFEs, pay-to-play, and anti-dilution in a sale before a priced round. A down round warning says
   the round's other preferred shares are not adjusted.

## Decisions: MFN

1. **`mfn: true` on a note** means it converts at the lowest conversion price of any **later note in the list**
   (all notes in the list convert in the priced round, before the next priced round): the **lowest cap** and the
   **highest discount** among the notes issued after it, then the same lowest-of rule (cap, discount, round
   price) as a SAFE. "Later" is decided by `issueDate` when both notes have one; when either date is missing,
   list order decides (a note listed after it). The terms applied are price terms only (cap, discount), not pro
   rata or other terms.
   - *Alternative*: compare effective conversion prices against later notes' actual conversion prices. That needs
     the same round price and cap denominator for every note (which they share), so the lowest cap and the
     highest discount give the same price; stating it in terms is clearer and matches "apply the lowest later
     note price/discount/cap".
2. **`NoteConversion` gains** `mfn`, `mfnApplied`, `mfnFrom` (ids of the later notes whose binding term was
   taken). When MFN applies, an insight gives the note's conversion price and shares with its own terms (solved
   with its MFN off) against the MFN price and shares. When it changes nothing — no later note in the list, or no
   later note with a lower cap or higher discount — a warning says so.
3. **Defaults**: `antiDilution` omitted = `none`; `mfn` omitted = false. Every existing test and the demo output
   are unchanged.

## Storage, tools and OCF

- Store (`repairNote`): `antiDilution` stored only when it is one of the four and not `none`; `mfn` stored only
  when `true`; an unknown type from a hand edit is dropped (the default). Older files repair to the same JSON and
  keep their revisions.
- Schemas: `antiDilution` is an enum of the four values; `mfn` is a boolean. The engine also refuses an unknown
  type, a non-boolean mfn, and a `noteProtection` with no holder, a bad type, or a non-positive amount/price.
- OCF import: `conversion_mfn: true` on a note is imported as `mfn: true` (said in the import's notes); OCF has no
  anti-dilution field. OCF export writes `conversion_mfn: true` when `mfn` is set, and lists anti-dilution as not
  carried (only in the note's comments).

## Checks

`code/test/captable.antidilution.test.ts`: 15 hand-computed tests, all failing on the code before this change —
full ratchet, broad-based and narrow-based weighted average on one company, the ordering of the four types, a
no-down-round case where all four types give the same numbers, a second down round above the adjusted price, MFN
by cap and by discount, the "changes nothing" cases, list order without dates, and validation. Plus schema, store,
e2e, view and OCF tests (see `logs/2026-12-22-r20-anti-dilution-mfn.md`).
