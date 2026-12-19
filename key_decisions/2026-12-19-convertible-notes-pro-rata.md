# Convertible notes and pro rata rights: how they convert and allocate

Date: 2026-12-19. Status: **decided by Claude for the owner, pending owner review** (round 4, branch `r4/founder`).

## Context

The 2026-12-17 hexagon review listed convertible notes and pro rata rights as "not modelled". Many seed companies
have a bridge note or an angel note, and most priced rounds give earlier investors pro rata. A note is not a SAFE:
it is a loan with interest and a maturity date, and its forms vary far more than YC's safe. There is no single
public standard form to check against the way the YC safe was checked. Each choice below is therefore stated in
the view, the tool description, `docs/ACCURACY.md` and the code (`ConvertibleNote`, `ProRataTake` in
`code/src/captable.ts`).

## Decisions: convertible notes

1. **Interest is simple, Actual/365 Fixed**: `principal x annual rate x days / 365`, from the note's issue date to
   the round's close date (`round.closeDate`). Leap years count 366 days over 365. Compounding, 30/360 and
   Actual/360 are not modelled (OCF imports of such notes list them as not imported, with the reason).
   - *Alternatives*: compounding monthly or yearly (some notes do; OCF's own sample notes compound); 30/360.
     Rejected for now: simple interest is the convention this round was asked to model, and how common each
     convention is across real notes was not surveyed. Every other convention gives a different number, so one is
     modelled and the others are refused rather than approximated. Compounding is the first candidate to add.
   - Without an issue date or a close date no interest is counted, and a warning names the missing date. The note
     still converts, on its principal. A close date before the issue date accrues 0, with a warning.
2. **The valuation cap is a pre-money cap** with the same denominator as a YC pre-money safe:
   `cap / (shares before the round + the round's pool increase)`. Other SAFEs and notes are not in the
   denominator, so notes do not dilute each other or pre-money SAFEs; the pool increase is in it, so it does not
   dilute the note.
   - *Alternative*: leave the pool increase out (some notes define "fully diluted capitalization" before the
     financing without it). That gives the note fewer shares. Not offered as a switch yet; it is listed in
     ACCURACY.md as the main way a real note can differ, and the OCF import says so when a package states its own
     capitalization definition.
   - This choice is what makes the second-engine check possible: @1984vc/cap-table has no notes, so each note goes
     in as a pre-money safe of principal + interest, and the two engines agree to 1 part in 10^9 on 200 scenarios.
3. **A note converts at the lowest of its cap price, its discount price and the round price** (the most shares),
   on principal plus accrued interest. Same rule and tie order as a SAFE.
4. **Notes and SAFEs**: post-money SAFEs count the notes' conversion shares in their Company Capitalization (the YC
   post-money safe's "Converting Securities" names "convertible promissory notes"; read in the form on
   2026-12-19). The round's pre-money covers the notes' shares, so they dilute existing holders, not the new
   investor (as for SAFEs).
5. **After the round** a converted note is the round's preferred on the amount converted (principal + interest), at
   its own price per share; one converting at the round price joins the round's series. Same as Safe Preferred
   Stock.
6. **Maturity**: a round closing after the maturity date gets a warning, never a refusal. The note is still shown
   converting in the round, with interest to the close date, "as if extended". We do not invent a default maturity
   conversion (at a set price, or repayment): that is in each note's own terms.
7. **Before any priced round** a note does not convert. In a sale it is debt: repaid its principal ahead of every
   SAFE and share (the YC safe ranks itself junior to convertible notes that are not converted). Interest and any
   repayment premium ("exit multiple") are not counted, and a warning says so.

## Decisions: pro rata rights

1. **Pro rata share = the holder's shares over the Company Capitalization just before the round**: issued shares,
   granted options, the unissued pool and the SAFEs and notes converting in that round; not the round's new shares
   or its pool increase. This is the YC post-money safe's Company Capitalization, which YC's Pro Rata Side Letter
   uses ("the number of shares of Capital Stock issued from the conversion of all of the Investor's Safes ... to
   the Company Capitalization"; read 2026-12-19).
   - *Alternative*: the NVCA investors' rights agreement is commonly read as excluding the unissued pool, which gives
     a slightly larger share. Not checked (nvca.org refused automated access on 2026-12-15); listed in ACCURACY.md.
2. **Take-up**: `proRataPct` (0 to 100) is the share of the right a holder uses. It buys
   `take-up x share x round investment` at the round price.
3. **Out of the round, not on top of it**: the round's price, size and pool are unchanged; the new investors buy
   the rest. Rights that add up to more than the round (only possible when every share has 100% take-up and
   nothing is left) are cut back in proportion, with a warning.
   - *Not YC's way* (added after QA, 2026-12-19): YC's SAFE User Guide puts pro rata **on top of** the new
     investors' stake (its first-page example, "Safe Pro Rata Allocation %", grows the round from 25% to 29.41%).
     Out of the round is FounderKit's choice; ACCURACY.md says so. Open for the owner (QA owner item 3).
4. **Who has a right, and when**:
   - shareholders (`holders[].proRataPct`): in the priced round and every later round, on all the rows of their
     group (their earlier pro rata purchases count too);
   - a round's investors (`round.proRataPct`, `laterRounds[].proRataPct`): in the rounds after it;
   - a SAFE or note (`proRataPct`): in the round it converts in, on its conversion shares; the right ends there (the
     YC side letter "shall automatically terminate upon ... the initial closing of the Equity Financing"). YC's side
     letter is for post-money SAFEs only (User Guide p. 14); using the same rule for pre-money SAFEs and notes is
     FounderKit's choice (added after QA, 2026-12-19).
5. **Purchases are the round's series** (same preference and price as the new investors), shown as their own rows
   ("Angel (pro rata, Seed)") and in a "Who buys the round" table.

## Not decided here / not modelled

- MFN, anti-dilution, a note's own maturity conversion terms, exit multiples, compounding or other day counts,
  notes or SAFEs issued between priced rounds, super pro rata, pay-to-play.

## Checks

`code/test/captable.notes.test.ts`: 9 hand-computed cases with the arithmetic in comments (incl. a note + post-money
SAFE + pool top-up case that solves to a 1.50 price, and three pro rata cases) and 200 @1984vc/cap-table scenarios;
12 of 13 fail on the code before this change. Store, e2e, view and OCF tests: see the log
`logs/2026-12-19-r4-notes-prorata.md`.
