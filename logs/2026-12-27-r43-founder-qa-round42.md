# QA round 43 — FounderKit adversarial QA of the round-42 path-id change

Date: 2026-12-27. Branch `r43/founder-qa-round42` (worktree `.claude/worktrees/r43-founder-qa-round42`,
base local main `ebb6edf`, round-42 engine commit `ebc430b`). Not pushed.

## What was checked

- Read the `ebc430b` diff (`code/src/rounds.ts` `reservePathRowIds`), its new tests
  (`code/test/rounds.path-refs-qa.test.ts`, `frontend/test/founder-split.fuzz-qa.test.ts`) and the code it
  depends on (`code/src/captable.ts`: `resolveHolders`, `uniqueId`, `taken` order, pro-rata claims, secondary
  seller lookup, pay-to-play matching, `noteProtections`; `rounds.ts`: `carryForward`, `stageHolders`,
  `computeRoundPath`, `roundForecast`).
- Seeded differential sweep: random tables with hostile ids (`round-1`..`round-6`, `round-0`, `round-10`,
  `pro-rata:...`, `holder:round-1`, `holder:holder:round-1`, `safe:round-1`, `note:round-1`,
  `secondary:round-1`, `secondary:round-1#2`, `ROUND-1`, `holder:h0`, `safe:s0`, `note:n0`, `secondary:b0`,
  `pro-rata:b0`, `round-1:1`, ...) mapped one-to-one onto holders (common and preferred, with pro-rata pcts and
  `proRataGroup`), SAFEs (post/pre, cap/discount, pro-rata), notes (anti-dilution, pro-rata), note protections,
  secondary sales and chained resales, priced-round and later-round `payToPlay.participating`, 1 to 3 later
  rounds, compared by name with the same table under ordinary ids: stage ownership, secondary sales, pay-to-play
  actions, pro-rata takes (name, shares, amount, continues), anti-dilution adjustments, unique stage ids and
  unique `pathRows` ids. 6 seeds x 800 tables: **4,487 tables compared, 0 mismatches, 0 duplicate stage ids**.
  (On the round-42 code the same sweep failed 4-5 tables per seed: later-round participating naming a renamed
  secondary buyer; a holder group naming a renamed secondary buyer; a fresh id colliding with a group.)
- `round_forecast`: 27 five-round id combinations (holder / SAFE / note ids hostile or ordinary) gave identical
  holders, before/after percentages and warnings; 0 mismatches. `roundForecast` strips secondaries, so buyer ids
  do not arise there.
- Targeted probes: chained resales through renamed buyer ids (3 levels; `round-1..4`, `pro-rata:a..d`, mixed;
  sale naming both a renamed seller and a renamed buyer id; duplicate raw ids match `computeCapTable`); uppercase
  and whitespace variants (`ROUND-1`, `Round-1`, ` round-1`, `round-1 `, `round-1\t`, `round- 1`, `pro-rata:x `,
  ` pro-rata:x`) on holder, SAFE, note and secondary ids (32 cases, no path collision, same as ordinary ids);
  invalid later rounds before a valid round (the invalid one does not consume a round number); ids `round-5`
  (renamed) and `round-6` (not a path id, kept; the fifth valid later round is never run); note/Safe ids
  `pro-rata:...`, `holder:round-1`, `holder:holder:round-1`; note protections; SAFE and note conversions;
  exit and pay-to-play with renamed rows.
- `backend/src/tools/captable.ts` `safe_scenarios` description vs `preMoneys` schema (1 to 10).

## Bugs found and fixed (all with failing-first tests)

7 tests in `code/test/rounds.path-refs-qa.test.ts` fail on main's round-42 `rounds.ts` (6 new round-43 tests
and 1 round-42 test corrected); after the fix all 22 tests in the file pass.

1. **Later-round `payToPlay.participating` naming a renamed secondary buyer** was not remapped
   (`participatingRenames` left out `secondaryRenames`): the buyer converted instead of participating, and when
   the sale id was `round-1` the path's Seed investor row took the participating seat and bought pro rata.
   Fixed: `participatingRenames` includes secondary buyers (with the documented old `round-<n>` keeping the
   path investor row too).
2. **A holder's `proRataGroup` naming a renamed secondary buyer's old id** was not remapped (`groupRenames` left
   out `secondaryRenames`): in the next round the holder's group split from the buyer, changing the pro-rata
   take. Fixed: group remaps include secondary buyers.
3. **A fresh id could equal a holder's or buyer's name**: a holder named `holder:round-1` next to a holder id
   `round-1` (renamed to `holder:round-1`) was shadowed in a secondary sale's seller lookup (by id before name),
   so the sale sold the renamed holder instead of the named holder; likewise a buyer id `round-1` could take the
   name `secondary:round-1` of another holder. Fixed: fresh ids avoid trimmed, case-insensitive holder and buyer
   names.
4. **A fresh id could equal another holder's `proRataGroup`**: two groups merged in later rounds, or a group
   named `safe:round-1` merged with a renamed SAFE's converted row (pro-rata takes changed in Seed and later).
   Fixed: fresh ids avoid every holder's `proRataGroup`.
5. **A fresh id could equal an unmatched reference string** (`participating`, seller, `noteProtections[].id`):
   in `computeCapTable` those strings name nobody (a warning, or a thrown error for seller and protection); in
   the path they bound to the renamed row (it participated; a sale from a nonexistent seller sold; a protection
   for a nonexistent holder passed). Fixed: fresh ids avoid those strings. Consequently a reference written as
   the fresh id that named nobody in `computeCapTable` no longer resolves; the round-42 test case that wrote a
   resale seller as `secondary:round-1` (holder `round-2`, sale id `round-1`) now names the buyer by its old id
   `round-1` and asserts both `computeCapTable` and `computeRoundPath` reject the fresh-id spelling. An old id
   equal to the row's own id stays exempt (duplicate-id cases keep their id).
6. **A holder `proRataGroup` that is a path row id but names no row** (e.g. `round-1` with no holder `round-1`)
   merged with the path's own Seed investor row (carried with id `round-1`) in the next round, so the Seed
   investor became the group's pro-rata taker instead of the holder. Fixed: such groups get a fresh
   `group:<id>` name (avoiding existing ids, fresh ids and groups); `anyRename` counts this change.
- **`safe_scenarios` description** (`backend/src/tools/captable.ts`): opened "across 5 to 10 next-round
  pre-money valuations" while the schema, README, CHANGELOG and ACCURACY allow 1 to 10. Now "across 1 to 10";
  `backend/test/server.e2e.test.ts` asserts the description against the `preMoneys` schema `minItems`/`maxItems`
  (1 and 10) and that "5 to 10" is gone.

Files changed: `code/src/rounds.ts`, `code/test/rounds.path-refs-qa.test.ts`,
`backend/src/tools/captable.ts`, `backend/test/server.e2e.test.ts`, `README.md`, `docs/ACCURACY.md`,
`CHANGELOG.md`, `STATUS.md`, this log.

## Gates (cache copy `~/.cache/vibe-r13/r43-founder-qa`, Node 24.22.0, nice 19)

- Build first: `npm run build` — frontend `dist/app.html` **764.13 kB / 221.67 kB gzip**, backend
  `dist/index.js` 2.3 MB, UI bundle copied; `npm run demo:build` ok — app.html 764,137 bytes, host.js 1,395,497
  bytes (same as main; no frontend code changed). `demo:check` not run (no frontend change).
- `npm run typecheck` — clean (code, backend, frontend).
- Baseline on main before changes: `npm test` — **161 files, 2,336 passed, 1 skipped (2,337)**.
- After changes: `npm test` (default workers, first run under load average 20-40) — 161 files, 2,338 passed,
  1 skipped, 4 timing-sensitive lock tests failed (`lock.clock.test.ts` x1, `lock.litter.test.ts` x3,
  `LockLost`/fence timing; load average 20-40, suite took 474 s); those two files alone: 19/19 passed; full
  suite `npm test -- --maxWorkers=4`: **161 files, 2,342 passed, 1 skipped (2,343)** (+6 tests, same files;
  lock tests green). The round-42 tree passes the same lock tests (baseline run); the failures are machine load,
  not the diff.
- New tests against main's round-42 `rounds.ts` (copied into the cache copy): **7 failed, 15 passed (22)**.
- `backend/test/server.e2e.test.ts -t "annotates every tool accurately"`: 1 passed (description vs schema
  bounds).
- Leak scan: the brief's added-line scan (user home paths, the local user name and old handles) over
  `git diff main` plus this log — blank (no match).
- Not verified: live host run, CI on GitHub, npm registry.

## Left open (pre-existing, not changed)

- `reservePathRowIds` does not simulate the pro-rata / option-exercise ids `computeCapTable` creates before
  secondary buyers, so a secondary sale whose raw id is a **generated** pro-rata id (`pro-rata:<group>` with an
  active claim of that group) can still map a later resale to the wrong buyer in the rare case the fresh name is
  bumped to `#2` by another row. Documented in the round-42 comment; very narrow (needs a sale id equal to a
  generated pro-rata row id plus a colliding row).
- Round 42's `payToPlay.participating` keeps an old `round-<n>` naming the path's own investor row in later
  rounds as well as the renamed row (documented behavior; kept).
- The two lock test files flake under load averages above 20 (pre-existing timing tests; pass alone and in the
  4-worker full run).
