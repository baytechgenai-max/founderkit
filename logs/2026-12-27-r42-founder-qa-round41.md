# 2026-12-27, round 42: adversarial QA of the round-41 FounderKit changes on main

Branch `r42/founder-qa-round41` (worktree `.claude/worktrees/r42-founder-qa-round41`) from `main` `80049d3`.
Cache copy `~/.cache/vibe-r13/r42-founder-qa`, Node 24.22.0, `nice -n 19`.

## What was asked

Re-check the five round-41 fixes (tiny `totalPoints` in the Founder split view, `fmtFactorWeight` /
`fmtFactorWeightPct`, single-line names, reserved path ids in `rounds.ts`, the Windows retry fence after the backoff
sleep) and probe neighbouring cases; fuzz the view (`frontend/src/ui/founder-split.ts`) against valid and malformed
core results; make sure the round-41 `lock.clock.test.ts` change (1.5 s stale time) is robust and documented. Gates
in the cache copy: typecheck, `npm test`, `npm run build`, `npm run demo:build`, `demo:check` (patched Chromium,
under `lockf`).

## Real bugs found and fixed

### 1. Renaming a path-reserved id broke every reference to that row, and could shadow another row (`code/src/rounds.ts`)

Round 41 renamed a holder, SAFE, note or secondary sale whose id is one the dilution path creates itself
(`round-1`..`round-5`, `pro-rata:...`) to `holder:<id>` / `safe:<id>` / `note:<id>` / `secondary:<id>`, at the start
of the path, and left every reference as sent. Found by probing references and ids that collide only after prefixing:

- **Secondary sale seller**: a sale whose `seller` is the renamed holder's id threw `Secondary sale 1: no holder with
  id or name "round-1"` (and with a holder `pro-rata:x`, `round-2`, ...), where the same table with an ordinary id
  sold that holder's shares. A sale whose *buyer* id was `round-1` and a later sale whose seller named that buyer
  threw the same way (`id: 'round-1'` is the buyer row id; it was renamed to `secondary:round-1`).
- **`payToPlay.participating`**: a priced round listing the renamed holder silently stopped matching it (Alice, an
  investor with 1M preferred shares at $2, id `round-1`, listed as participating in a down Seed at $1: she converted
  to common instead of participating and buying her pro-rata share; only the warning in `results[0].warnings` said
  `no existing preferred holder in scope has that id`).
- **`proRataGroup`**: a holder whose group is a renamed holder's id (two founders buying pro rata as one claim)
  split off into a separate claim.
- **`noteProtections[].id`**: an input protection naming a renamed holder id no longer matched.
- **Shadowing after prefixing** ("ids that collide only after prefixing"): a holder `round-1` renamed to
  `holder:round-1` while another holder already had id `holder:round-1`. `resolveHolders` then moved the other
  holder to `holder:holder:round-1`, so a secondary sale seller `holder:round-1` — or `participating:
  ['holder:round-1']` — silently hit the *first* holder instead of the one it named (Alice sold Bob's shares; Alice
  participated instead of Bob). Same with a holder duplicated as `round-1` twice (`holder:round-1` is the second).
- **Secondary sale id with surrounding spaces**: `captable.ts` trims a sale's id (`' round-1 '` → `round-1`), so a
  sale id `' round-1 '` slipped past the untrimmed check and its buyer took the Seed investor's stage id `round-1`.
- **Round number of later rounds**: the keep-both rule below used the array index, not the place among valid rounds
  (`laterRoundsOf` skips invalid rounds and stops at 4).

Fix: `reservePathRowIds` now gives a renamed row a **fresh id** (`holder:round-1`, else `holder:round-1#2`, ...)
that no other row in the input uses, so a row that already had the prefixed id never changes and no row shifts.
It simulates the ids `computeCapTable` assigns the rows as sent (holders via `resolveHolders`, SAFEs, grants, notes,
then secondary buyers in its order), then remaps every reference from an old id to its new one: a secondary sale's
`seller` (holders, then earlier buyers), `payToPlay.participating` in the priced round (holders) and in later rounds
(holders, converted SAFEs and notes), a holder's `proRataGroup`, and `noteProtections[].id`. In a later round, an
old `round-<n>` id that also names the path's own investor row (it exists by then) keeps naming that row too, as
before round 41 when both rows shared the id. A secondary sale id is detected after the cap table's trim and
60-character cut, and a renamed row whose old effective id was already its prefixed form (`secondary:round-1`
because a holder held `round-1`) keeps that id unless another row took it.

Tests: `code/test/rounds.path-refs-qa.test.ts` (16 tests; 14 fail on `main`'s `rounds.ts` and 16 pass on this
branch; the note anti-dilution and `round_forecast` cases are guards that already passed). Covered: seller `round-1`/`round-4`/`round-5`/
`pro-rata:x`; a chained resale from a buyer id `round-1`/`round-2`; a sale id `' round-1 '`; priced-round
`participating`; a later round's `participating` `round-1` (holder and Seed investor both participate); shadowing
(sale and pay-to-play); `proRataGroup`; note anti-dilution with note id `round-1`; `round_forecast` with holder
`round-1`/`round-5`, SAFE `round-2` and note `round-3` over 5 rounds; two sales with the same id `round-1`; two
holders with the same id `round-1`; the input is not mutated.

### 2. The round-41 `lock.clock.test.ts` change: stale comment, rest documented (`backend/test/lock.clock.test.ts`)

The 1.5 s stale time is sound and robust: the fence margin is `min(250 ms, staleMs / 10)` (150 ms at 1.5 s), so the
takeover save has 1,350 ms from creating its lock to passing its fence (270 ms at 300 ms, which CI run 52021282831
exceeded on a loaded Windows runner), and the test still waits on the store's own monotonic clock (takes ~1.5 s, no
fixed sleep). Only the inline comment still said "300 ms old"; it now explains the margin and the budget. No code
change in `store.ts` or the test logic.

## Checked and found sound (probes and committed tests)

- **Round-41 fix 1 (view `totalPoints` / weights / dates)**: a seeded 600-split fuzz (`frontend/test/
  founder-split.fuzz-qa.test.ts`, valid results only) accepts every core result with the core's numbers; 48
  single-field corruptions (total not the rows' sum, share not the weight's share, weight 0 / negative / NaN /
  Infinity / string, unknown or repeated factor, basis points not summing to 10,000, percentage disagreeing with
  basis points, `2026-02-30`, `2026-02-29`, `2026-13-01`, `2030-04-31`, cliff date with no cliff, bad schedule
  month / length / total / name / bounds, empty markdown, non-text warnings) all return null; 510 junk payloads
  return null without throwing. A separate 5,000-split scratch fuzz also accepted all valid results.
- **Round-41 fix 2/3 (tiny weights, single-line names)**: weights 1e-300, 5e-324, 1e-9, 1e-7 and 999.999999999
  print consistently in the report, Markdown and panel; names and titles with tabs, CRLF, repeated spaces,
  ideographic spaces, CJK and emoji collapse before the length and duplicate checks; `Ana\tBen` and `Ana  Ben`
  are one duplicate name. Negative, NaN, infinite, non-numeric weights and scores are refused by the core (and the
  Zod schema refuses NaN/negative before the core).
- **Round-41 fix 4 (Windows retry fence)**: `beforeRetry` runs after the backoff sleep, right before the next
  attempt; `Store.write` passes the fence (`monoNow() - acquired + margin >= staleMs` → `LockLost`), so every
  retry starts at least the margin before the stale time. `backend/test/lock.litter.test.ts` and
  `lock.clock.test.ts` pass.
- **Round-41 fix 5 (reserved path ids), ownership side**: a 593-table seeded fuzz of hostile ids across holders,
  SAFEs, notes, secondary sales, `proRataGroup` and priced-round pay-to-play participating against the same tables
  with plain ids: 0 ownership/payout/sale/pro-rata/pay-to-play mismatches, 0 duplicate stage ids, 0 throws. A
  400-table fuzz with duplicate raw ids (references by the cap table's effective ids): 0 mismatches. `round-1`..
  `round-5` and `pro-rata:` are all reserved; a table with none is untouched.
- **View**: no new bug in the cofounder split payload validation beyond the round-41 fixes; the fuzz test above is
  added as a regression guard.

## Limits and notes (not changed)

- A secondary sale or `payToPlay.participating` that names a holder by an id the **cap table** renamed (`new-investors`,
  `option-pool`, `options-granted` → `holder:<id>`) still does not resolve that id (pre-existing since round 39);
  only the path's own reserved ids are remapped here.
- In a later round, an old `pro-rata:...` holder id listed in `payToPlay.participating` is remapped to the holder
  only (whether a path pro-rata row with that id exists depends on the groups' claims and is not known at reserve
  time); `round-<n>` ids keep naming the path's investor row too.
- A secondary sale id that is exactly a generated pro-rata row id (`pro-rata:<group>` taken before sales) is not
  simulated when computing old effective ids (comment in `reservePathRowIds`).

## Gates

- `npm run typecheck`: clean (`tsc -p code`, `tsc -p backend`, `tsc -p frontend`), exit 0.
- `npm test` (vitest): **161 files, 2336 passed, 1 skipped (2337), 0 failed** (main before this branch: 159 files,
  2315 passed, 1 skipped / 2316; +2 files, +21 tests: `code/test/rounds.path-refs-qa.test.ts` 16,
  `frontend/test/founder-split.fuzz-qa.test.ts` 5).
- `npm run build`: exit 0 — frontend `dist/app.html` 764.13 kB / 221.67 kB gzip; backend `dist/index.js` 2.3 MB, UI
  bundle copied to `backend/dist/app.html`.
- `npm run demo:build`: exit 0 — `app.html` 764,137 bytes, `host.js` 1,395,497 bytes.
- `demo:check` (cache copy of `check.mjs` with `executablePath` of the cached Playwright Chromium, `PLAYWRIGHT_CORE`
  the cache package, under `lockf /tmp/headless-browser.lock`): **86 passed, 0 failed**, exit 0.

## Docs

- `CHANGELOG.md` (QA round 42 fixes), `STATUS.md` top row, `docs/ACCURACY.md` (Last reviewed line and an Independent
  checks bullet for the path-id references), `docs/ARCHITECTURE.md` (view size 764 kB / 222 kB gzip), this log. No
  tool, schema, tool count (37), view or demo change.
