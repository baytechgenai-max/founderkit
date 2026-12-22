# Secondary sales

Date: 2026-12-23. Status: **decided by Claude for the owner, pending owner review** (round 22, branch
`r22/secondary`).

## Context

`README.md` and `docs/ACCURACY.md` listed secondary sales as not modelled (an existing holder selling shares at
a price: the proceeds and the cap table after). A founder selling some shares in a financing round (a
secondary) is common and directly useful: FounderKit already modelled pro rata, pay-to-play, convertible notes
and the exit waterfall, and all of the cap table's numbers are solved from the share counts before any share
moves, so moving existing shares does not disturb them. Option exercise and a tender waterfall were the other items
listed; a secondary sale is the one with the clearest inputs and outputs.

## Decisions

1. **A list on the cap table**: `CapTableInput.secondaries?: SecondarySale[]`, each sale:
   - `seller`: a holder id, or a holder name (case-insensitive; a name matching two holders is refused, use the
     id). A buyer from an earlier sale can sell again (by its sale id).
   - `shares`: more than 0 and no more than the seller holds after the round. A sale of all its shares is
     allowed (the seller ends at 0 shares; the row stays).
   - `pricePerShare` or `atRoundPrice: true` (exactly one): the price per share the buyer pays, or the modelled
     round's price per share. `atRoundPrice` without a priced round is refused.
   - `buyer?: { name?, kind? }`: a new holder row. Default name "Secondary buyer", default kind `'investor'`.
     The buyer's row id is the sale's id (`id`, default `secondary-<n>`), unique across the table.
   - A row with 0 shares is ignored (the view saves a row while it is being filled in; the model schema requires
     more than 0).
2. **When**: the sale is modelled when the priced round closes, or today when no round is modelled. It moves
   shares between rows: no new shares are issued, the company receives none of the money, and the round price,
   SAFE and note conversions, pool top-up, pro rata, anti-dilution and pay-to-play are unchanged (total share
   count is the same before and after a transfer). The seller's pro rata in that round is on the shares it
   held entering the round; in later rounds it is on its remaining shares.
   - *Alternative*: the sale before the round. Rejected: the round's numbers are identical either way (totals
     do not change), and at the round's close the round price is known, so "at the round price" is exact and
     the pro rata of the round is on the pre-sale holding.
3. **The buyer holds the seller's class**:
   - common shares sold: the buyer holds common shares (no preference; no pro rata right);
   - preferred shares sold: the buyer holds preferred of the **same series and terms**, with the money invested
     moved in proportion: `invested x shares sold / shares held` (and the seller keeps the rest). What the
     preferred is `multiple x invested`, so a 0.5x or participating series keeps its terms and the total
     liquidation preference is unchanged. Pro rata rights do not transfer; the buyer has none.
   - *Alternative*: the buyer always gets common (a preferred holder's shares convert to common when sold).
     Rejected: a direct secondary of preferred shares transfers the preferred stock (subject to the charter's
     transfer restrictions, which FounderKit does not model); this also keeps total preference constant so the
     exit waterfall shows what the sale changes (ownership) and what it does not (preferences).
4. **What the outputs show**:
   - `CapTableResult.secondarySales`: per sale `id` (= buyer row id), seller id/name/kind, buyer id/name/kind,
     `shares`, `pricePerShare`, `atRoundPrice`, `proceeds`, `shareClass` (`'common' | 'preferred'`), `series`,
     `sellerSharesBefore` / `sellerSharesAfter`, `sellerPctBefore` / `sellerPctAfter` (after the round, before
     and after this sale), `buyerPctAfter`, the buyer's `preferred` terms (omitted for common) and the seller's
     `sellerPreferredAfter` (omitted when it holds none). An insight per sale names the class, shares, seller,
     buyer, price (the round price when `atRoundPrice`), proceeds, that the company receives nothing, and the
     seller's ownership before and after.
   - Rows: the seller's `sharesAfter` / `pctAfter` / `value` fall; the buyer is a new row with `sharesBefore: 0`
     and `pctAfter`; `founderPctAfter` and `founderDilutionPct` count the founder's remaining shares (a founder
     that sells, or a founder that buys, moves the founder stake). The exit waterfall replaces the seller's
     shares and preference with what it kept and adds the buyer's class. Total preferences, the round price and
     every other row are unchanged.
   - A buyer whose name equals a holder already on the table is kept as its own row (never merged) and a warning
     says so.
5. **Dilution path**: the buyer and the seller's remaining shares / scaled preference are carried into every
   later round as ordinary holders (`carryForward`); a buyer with no pro rata stays on the table and is diluted
   by later rounds. The buyer appears in the later stages' ownership rows (not in "Today").
6. **Validation** (refused with a sentence; `Secondary sale <n>: ...` messages name the sale number):
   unknown seller, an ambiguous name, too many shares (`X cannot sell N shares; it holds M shares after Round`),
   no price / both prices / a price of 0 or less, `atRoundPrice` without a round, an unknown holder kind.
7. **Not modelled**: a buyer that is merged into an existing holder's row (enter them as a buyer row of their
   own), transfer restrictions, rights of first refusal, a founder's tax (capital gains, 83(b), QSBS), sales
   between later rounds (only at the priced round's close / today), secondary sales in term-sheet comparison
   (`offers.ts` leaves them out), a sale that changes a stock agreement or vesting.
8. **Defaults**: `secondaries` omitted (or empty) leaves every number, insight and test unchanged; the sample
   workspace has none and the demo numbers are unchanged.

## Storage, tools

- Store (`repairSecondary`): whole shares (`shareCount`), one price (`atRoundPrice: true`, or a positive
  `pricePerShare`; `atRoundPrice` wins when both are in a hand edit), buyer name and kind when valid, junk rows
  dropped; kept only when there are some, so an older file repairs to the same JSON and keeps its revisions. A
  0-share row is kept (the view holds it while it is being filled in).
- Schemas: `secondaries` on `capTableShapeFor` (model and view): model rows need a seller, a whole number of
  shares above 0 and exactly one price; the view's row is lenient. `cap_table_modeler`'s description names
  secondary sales.

## Checks

`code/test/captable.secondary.test.ts`: 13 hand-computed tests (founder sale at the round price and its exit,
round/SAFE totals unchanged by the sale, a fixed-price sale with no round, a preferred sale, the buyer-name
warning, every refusal, selling all shares, a 0-share row, a buyer reselling, pro rata, pay-to-play plus a sale,
and the buyer and a scaled preference carried into a later round), all failing on the code before this change.
Plus schema/store tests (`backend/test/secondary.test.ts`), e2e through `cap_table_modeler` and `fk_save_section`
(`backend/test/server.e2e.test.ts`) and view tests (`frontend/test/secondary.display.test.ts`).
