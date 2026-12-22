# 2026-12-22, round 20: anti-dilution and MFN on convertible notes

Branch `r20/convert-terms` from main `e77cfe3`. Decision record:
`key_decisions/2026-12-22-convertible-anti-dilution-mfn.md`. Rules in `docs/ACCURACY.md` (convertible notes and
dilution path sections).

## What was asked

STATUS.md said the notes model left out "compounding, other day counts, exit multiples, maturity terms, MFN", and
a review noted anti-dilution was not modelled. Add (1) anti-dilution on a note's conversion price when a later
priced round prices below it: `none` (default), broad-based weighted average, narrow-based weighted average, full
ratchet, with the conversion price and shares, the difference against no anti-dilution and the dilution to existing
holders in the existing outputs; (2) MFN: a note converts at the lowest price (lowest cap / highest discount) of
any later note in the list, and says when it changes nothing. Defaults must keep every existing number.

## Where anti-dilution applies

A note converts in the priced round (`round`) at the lowest of its cap price, its discount price and the round
price, so that round can never price below its conversion price: a down round at conversion is already captured by
converting at the round price. Anti-dilution is therefore applied at a **later priced round** (`laterRounds`) priced
below the note's conversion price. `NoteProtection` carries the conversion price from round to round (not saved).

## Formulas (and what enters A)

- Full ratchet: `CP' = round price`.
- Weighted average (broad-based and narrow-based): `CP' = CP x (A + B) / (A + C)`, `B = investment / CP`,
  `C = investment / round price`.
  - Broad-based A = the fully diluted pre-round capitalization: every holder's shares, granted options, the
    unissued pool after its top-up, and every SAFE and note converting in the round.
  - Narrow-based A = issued shares only: every holder's shares (including earlier conversions); no granted
    options, no unissued pool, no top-up, no convertibles.
- Note shares become `amount / CP'`; the extra shares sit in the round's pre-money, so the round price is solved
  again with them and they dilute existing holders, not the new investor. The note's preference stays on its
  principal + interest. One adjustment per round per note; the adjusted price carries forward.

## MFN

`mfn: true`: lowest cap and highest discount among notes issued after it (`issueDate`; without both dates, listed
after it), then the same lowest-of rule. `NoteConversion.mfnApplied` / `mfnFrom` say whether and from which note;
an insight compares the note's price and shares with its own terms (solved with its MFN off); a warning says when
MFN changes nothing (no later note, or no better term).

## What changed

- `code/src/captable.ts`: `AntiDilution`, `ANTI_DILUTION_TYPES`, `NoteProtection`, `AntiDilutionAdjustment`;
  `ConvertibleNote.antiDilution` / `.mfn`; `CapTableInput.noteProtections`; `CapTableResult.antiDilution` /
  `.noteProtections`; `NoteConversion.antiDilution` / `.mfn` / `.mfnApplied` / `.mfnFrom`; fixed-point solve with
  the protected notes; MFN terms and counterfactual insight; validation errors.
- `code/src/rounds.ts`: `AntiDilutionRound`, `RoundPath.antiDilution`; `carryForward` carries protections;
  `computeRoundPath` runs the path with and without anti-dilution and reports price, shares, note ownership,
  founders and existing holders with vs without; down-round warning updated (notes with it are adjusted; the
  round's other preferred shares are not); notes without anti-dilution say their shares do not change.
- `backend/src/store.ts`: `repairNote` stores `antiDilution` only when not `none` and valid, `mfn` only when true.
- `backend/src/tools/schemas.ts`, `backend/src/tools/captable.ts`: enum and boolean fields, descriptions.
- `frontend/src/ui/views/captable.ts`, `frontend/src/main.ts`, `frontend/src/style.css`: anti-dilution and MFN
  selects per note, an Anti-dilution column in the notes table, an Anti-dilution section under Later rounds
  (conversion price before → after, shares before → after + extra, note ownership with vs without, and per round
  price, total shares, founders and existing holders with vs without).
- `code/src/ocf.ts`, `code/src/ocf-export.ts`: note `conversion_mfn` imported as `mfn: true`; exported when set;
  anti-dilution listed as not carried (comments only).
- Docs: README (cap table row, example, tool row, notes bullet, later-rounds bullet, Not modelled list), ACCURACY,
  CHANGELOG, decision record.

## Tests

- `code/test/captable.antidilution.test.ts` (15): base case hand-computed in comments: founders 9M, options 1M,
  pool 1M; note 500,000 at a 5.5M cap over 11M shares = 0.50, 1,000,000 shares; Seed 12M/3M at 1.00 (total 15M);
  Series A 3M/1M (0.20 without anti-dilution).
  - none: 0.20, 1,000,000 shares, 5%, founders 45%, existing 70%.
  - full ratchet: CP 5/28 = 0.1786, 2,800,000 shares (+1,800,000), total 22.4M, note 12.5%, founders 40.2% vs 45%,
    existing 62.5% vs 70%.
  - broad-based: A = 15M, CP 25/59 = 0.4237, 1,180,000 shares (+180,000), total 20.24M, founders 44.5% vs 45%,
    existing 69.2% vs 70%.
  - narrow-based: A = 13M, CP 22/53 = 0.4151, 1,204,545.45 shares, total 20,272,727.27, existing 69.1% vs 70%.
  - up round: all four types identical, no adjustments; a second down round above the adjusted price does not
    adjust again; ordering none < broad < narrow < full ratchet.
  - MFN: lower cap (450,000 → 1,000,000 shares), higher discount (415,385 → 562,500 shares), changes-nothing
    cases, list order without dates, no effect without the flag.
  - validation: unknown type, non-boolean mfn, bad protections (no holder, bad type, zero price/amount).
  All 15 fail on the code before this change.
- `backend/test/notes.store.test.ts` (+2): defaults not stored, valid values kept, invalid dropped, canonical
  saved form, engine uses the repaired note.
- `backend/test/notes.antidilution.test.ts` (3): schemas accept the four types and mfn, refuse bad values naming
  the field; engine refuses what the store drops.
- `backend/test/server.e2e.test.ts` (+3): through `cap_table_modeler` over stdio: full ratchet in a later down
  round with the text, saved terms and structuredContent; refused bad type / mfn; MFN applied and "changes
  nothing".
- `frontend/test/notes.display.test.ts` (+4): the Anti-dilution section and "vs" numbers, the dilution path row
  with adjusted shares, the text summary, no section on an up round, editor selects, MFN markers.
- `code/test/ocf-export.test.ts` (+1): `conversion_mfn` round trip, anti-dilution in comments and notCarried.

## Gates

Scratch copy under `~/.cache/vibe-r13/r20-convert-terms` (rsync of the worktree, node_modules copied), Node 24.22,
heavy steps through `heavy.sh founder`:

- `npm run verify` (typecheck, vitest, frontend and backend builds, web demo build): **exit 0**, 70 files,
  **1067 passed, 1 skipped (1068)**; view `app.html` 581.04 kB / 170.98 kB gzip; demo build 6 files.
  (1040 tests before this branch: 1039 passed, 1 skipped. STATUS's "759 tests" was round 13; the repo grew through rounds 13-19.)
- `npm run demo:check` (`lockf -t 600 /tmp/headless-browser.lock`, `PLAYWRIGHT_CORE` from
  `~/.cache/vibe-r18/check/node_modules/playwright-core`, through `heavy.sh founder`): **71 passed, 0 failed**, exit 0

## Not modelled / left for the owner

- Anti-dilution for a round's other preferred shares (the charter's own weighted-average clause), for SAFEs, and
  pay-to-play; MFN reads only the notes in the list and price terms (cap, discount). See ACCURACY.md limits.
- The OCF import reads a note's `conversion_mfn` as `mfn: true`; OCF has no anti-dilution field.
- No second engine: @1984vc/cap-table has no notes, so anti-dilution and MFN have hand-computed checks only.

