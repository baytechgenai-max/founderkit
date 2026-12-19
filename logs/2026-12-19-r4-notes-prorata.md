# 2026-12-19: convertible notes and pro rata rights (round 4, branch `r4/founder`)

One agent (builder T3), no sub-agents. Input: the hexagon review's "Still weak" list (convertible notes and pro rata
rights not modelled). Decisions: `key_decisions/2026-12-19-convertible-notes-pro-rata.md`. Rules and sources:
`docs/ACCURACY.md` ("Convertible notes", "Pro rata rights").

## What changed

- **Engine** (`code/src/captable.ts`, `rounds.ts`): `notes` (principal, simple interest Actual/365 from the issue
  date to `round.closeDate`, pre-money cap, discount, maturity date) convert in the priced round inside the same
  fixed-point solve as SAFEs and the pool top-up; post-money SAFEs count the notes' shares; before a round a note is
  debt in a sale, ahead of all stock. `noteInterest()` and `dayNumber()` are exported. Pro rata (`proRataPct` on
  holders, SAFEs, notes, the round and later rounds) is bought out of each round; `proRata[]` and `pro-rata` rows in
  the result, carried through the dilution path with stable ids (`pro-rata:<group>:<round>`).
- **Server**: strict, bounded tool inputs (notes max 100; dates must be real calendar dates, max 10 characters;
  percentages 0 to 100; discount 0 to 90). The store keeps the new keys only when set, so older files keep their
  revisions (the 0.1 file's pinned revisions still match). `notes: []` removes the list.
- **View**: a notes editor (date inputs; fields wrap on a phone), a note conversions table with interest and days
  and a past-maturity mark, "Who buys the round" with each pro rata purchase, pro rata % fields, the round's close
  date. Notes save as one list with a field base (like later rounds).
- **OCF import**: notes with one SIMPLE ACTUAL_365 rate and no end date are imported (principal, rate, accrual
  start as issue date, cap, discount; cash-paid interest as 0%); others are listed as not imported with the reason.
  OCF 1.2.1 has no maturity date: said in a note. The seed-to-a package's note now comes in (tests updated
  deliberately: 3 expectations about "note not imported" and the capTable shape gaining `notes: []`).

## Sources read today

- YC post-money safe (Valuation Cap only, US) and the Pro Rata Side Letter (US), downloaded from
  ycombinator.com/documents on 2026-12-19: "Converting Securities" names convertible promissory notes; Liquidation
  Priority ranks the safe junior to unconverted notes; the side letter's pro rata share is the safe's conversion
  shares over the Company Capitalization, in the Equity Financing, ending at its initial closing.
- OCF 1.2.1 `NoteConversionMechanism`, `InterestRate`, `DayCountType`, `CompoundingType` schemas (vendored).
- @1984vc/cap-table 0.4.0 `index.d.ts`: no notes, no interest, no maturity; pro rata side letters are rejected.

## Checks

- `code/test/captable.notes.test.ts`: 13 tests. 9 hand-computed cases with the arithmetic in comments (interest
  incl. a leap year; a note at its cap; at its discount; **note + post-money SAFE + 10% pool**, price 1.50; maturity
  and missing dates; a sale before the round; angel full pro rata; seed half pro rata in a Series A; a SAFE side
  letter; everyone at 100%), plus 200 @1984vc/cap-table scenarios (notes as pre-money safes of principal +
  interest; 1 part in 10^9; all three conversion prices; 142 with SAFEs). **12 of 13 fail on the old code** (the
  13th checks fixture coverage). `fixtures/gen-ref-1984vc-notes.mjs` regenerated the fixture byte for byte twice.
- Store (3), e2e over stdio (3 new + 1 extended), view (4), OCF (3 new/rewritten + 2 updated): **all 17 fail on the
  old code** (run against 2a55d33 in a /tmp export).
- Gate, from a fresh /tmp copy after the 10:00 reboot: `npm run verify` green, **613 tests / 48 files** (was 587 /
  45). Correction (QA, 2026-12-19): green at the load of that run; the QA pass at load 30 to 100 saw the default
  parallel run fail on 5 s timeouts (all tests pass one file at a time). Since 67ff67e the ceilings are 600 s and
  `logs/2026-12-19-r4-qa-fix.md` has 2/2 green runs at load 25 to 55; view **410.55 kB / 117.71 kB gzip** (2a55d33 rebuilt the same way: 391.62 / 113.00, so +18.9 kB / +4.7 kB).
- Web demo check: **25/25** twice in a row (2 new: a note typed into the editor shows $40K interest over 365 days and
  $540K converting at the cap, saved in localStorage; a note row wraps at 390 px). The read-only-link check failed
  in 2 of 5 runs of this build and 1 of 3 runs of 2a55d33's build (the share link input never appears within
  20 s after the later-round step; reproduced neither in isolation): a flaky check, not caused by this change.
- 390 px: "no horizontal scroll at 390 px", "the view alone fits 390 px on every tab" (with a note added on the cap
  table tab) and the note-row check all pass.
- `mcp-app-check --render` (TripCanvas `scripts/app-check.mjs`, its host bundled from `scripts/e2e/host.ts` with this
  repo's esbuild, throwaway `FOUNDERKIT_HOME`): **38 passed, 1 warning** (`remove_investor` with `{}`), the same
  findings line for line as 2a55d33.
- Headless Chrome harness `frontend/scripts/browser-check.mjs`: **45/45**.

## Not modelled (said in the view, README and ACCURACY.md)

Compounding interest, 30/360 and Actual/360, several rates or an end date, exit multiples (a note in a sale is
repaid principal only), MFN notes, what a note does at maturity, a cap that leaves out the pool increase, notes or
SAFEs between priced rounds, super pro rata, anti-dilution. Pro rata has no second engine (1984vc rejects it).

## Notes

- The Mac rebooted at about 10:00 HKT mid-run; /tmp copies were rebuilt and every gate above was run after it.
- Just before the reboot Chrome aborted at launch (SIGABRT) twice; after it, launches were normal.
- The first post-reboot web demo check failed the new note check only because its localStorage regex did not allow
  the stored JSON's spaces; the regexes now allow whitespace (the table showed the right numbers).
