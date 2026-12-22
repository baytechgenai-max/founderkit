# Pay-to-play in a down round

Date: 2026-12-22. Status: **decided by Claude for the owner, pending owner review** (round 21, branch
`r21/paytoplay`).

## Context

A priced round's financing documents can include a pay-to-play provision (usual in a down round): an existing
preferred holder that does not put money into the round loses its preference (its preferred converts to common, or
to a lesser series). `README.md` listed pay-to-play as not modelled. The cap table already had pro rata purchases
(`ProRataTake`), the exit waterfall and the dilution path, so the choice is a per-holder input on the round.

## Decisions

1. **A provision is a field on the priced round**: `PricedRound.payToPlay` (on the first priced round `round` and on
   any of the `laterRounds`), the same object in both:
   - `participating?: string[]` — holder ids that participate. They keep their preferred and buy their **full pro
     rata share of the round** (the same rule as `proRataPct: 100`; bought out of the round's investment at the round
     price, the new investors buy the rest). Held to be what "participates" means in pay-to-play: buying its pro rata
     share of the financing.
   - `appliesTo?: string[]` — series names (case-insensitive) the provision covers; omitted or empty = every
     existing preferred holder (every holder with `preferred` terms on the table at that round, including preferred
     that converted SAFEs and notes became in an earlier round).
   - `convertTo?: 'common' | PayToPlayLesserSeries` — what a non-participating holder's preferred becomes:
     `'common'` (default: no preference) or a lesser series (`name`, and the standard liquidation terms `multiple`,
     `participating`, `participationCap`, `seniority`; the preference is `multiple x` the holder's original money
     invested, e.g. `{ name: 'Shadow', multiple: 0.5 }`).
   - *Alternative*: a per-holder flag on `Holder`. Rejected: it would have to say which round it applies to, and a
     holder can participate in one round and not the next; the round is where the financing's terms live.
2. **Who converts**: an in-scope holder not in `participating` **whose series is priced down** — the round price is
   below the holder's own price per share (`invested / shares`, the same price `seriesKey` uses). If the round
   price is at or above it, the holder is in scope but unchanged (an insight says so; a warning says the provision
   converted nobody). This keeps an up round from forcing a conversion.
   - *Alternative*: convert on any round with the provision, down or not. Rejected: a pay-to-play term is a
     down-round remedy; converting on an up round would surprise.
3. **Shares do not move on a conversion**: the holder keeps its shares, so ownership, the round price, the pool
   top-up and the new investors' shares are unchanged. What changes is the exit waterfall: the converted holder's
   shares are common (no preference, paid pro rata with founders) or the lesser series (smaller preference,
   junior seniority as given), and the preference it gave up is no longer counted. A participant does get new
   shares (its pro-rata purchase, at the round price), so its ownership rises and the other holders and the new
   investors are diluted slightly more than without the provision.
4. **Carried through later rounds**: the conversion is permanent — a holder converted in round N is common (or the
   lesser series) in round N+1 onward (`carryForward` reads `CapTableResult.payToPlay`). A participant's pro-rata
   shares are carried as an ordinary pro-rata row of the round (round series).
5. **What the outputs show**:
   - `CapTableResult.payToPlay`: one `PayToPlayOutcome` per in-scope holder (`action`: `participated` /
     `converted` / `unchanged`, `convertedTo`, `shares`, `pctAfter`, `preferenceBefore` / `preferenceAfter`,
     `preferredAfter`), plus insights per holder and warnings (unknown participating id, no holder in scope,
     nobody converted, provision on an up round).
   - `RoundPath.payToPlay`: each round (the priced round included) where a holder converted or participated, with
     the same round **without** the provision: total preferences, founders' and existing holders' ownership, and
     each holder's ownership and preference vs without; `RoundPath.finalWithoutPayToPlay` is the cap table after
     the last round with no pay-to-play. The view shows the tables and the exit waterfall's payout "vs without
     pay-to-play"; the assistant's text states each conversion and the with/against figures.
6. **Not modelled**: which round's price counts as "the prior round" (the down test is the holder's own price per
   share); pay-to-play for SAFEs or notes that have not converted; participation by an amount other than the full
   pro rata share; a holder's other rights lost on conversion (board seat, information rights); pay-to-play in
   term-sheet comparison (`offers.ts`).
7. **Defaults**: `payToPlay` omitted (or `undefined`) leaves every number unchanged; `{}` means the provision is in
   force and nobody participates. The demo and every existing test are unchanged.

## Storage, tools

- Store (`repairPayToPlay`): kept only when present and an object; ids deduplicated and trimmed; an empty `{}` is
  kept (nobody participates); lesser terms go through `repairTerms`; an older file repairs to the same JSON and
  keeps its revisions.
- Schemas: `payToPlay` on `round` and on each `laterRounds` entry; the engine also refuses a non-object provision,
  a non-list `participating` / `appliesTo`, and bad lesser terms.

## Checks

`code/test/captable.paytoplay.test.ts`: 12 hand-computed tests (conversion to common, participation, 0.5x shadow
series, series filter, up round, validation, and the path with vs without, a further round, and pay-to-play on the
priced round itself), all failing on the code before this change. Plus schema, store, e2e and view tests (`logs/2026-12-22-r21-paytoplay.md`).
