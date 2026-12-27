# QA round 44 — FounderKit adversarial QA of the round-43 path-id changes

Date: 2026-12-27. Branch `r44/founder-qa-round43` (worktree `.claude/worktrees/r44-founder-qa-round43`,
base local main `4343b33`, round-43 engine commit `d93ee65`). Not pushed.

## What was checked

- Read `git log --oneline -6`, `git show d93ee65` (`code/src/rounds.ts` `reservePathRowIds`, `runPath`, the
  pay-to-play comparison in `computeRoundPath`, its tests `code/test/rounds.path-refs-qa.test.ts`, the round-43
  log), and the code the path depends on (`code/src/captable.ts`: `resolveHolders`, the order row ids are minted
  — holders, SAFEs, grants, notes, pro-rata takes, option exercises, secondary buyers — `uniqueId`, claims and
  takers, the pay-to-play participant matching, the secondary seller lookup and `noteProtections`).
- Seeded differential sweep: random tables with hostile ids (`round-1`..`round-6`, `round-0`, `round-10`,
  `pro-rata:x`, `pro-rata:a`, `pro-rata:gA`, `holder:round-1`, `holder:round-2`, `safe:round-1`, `note:round-1`,
  `secondary:round-1`, `secondary:round-1#2`, `group:round-1`, `group:round-1#2`, `ROUND-1`, `Round-2`,
  `round-1:1`, `exercise:round-1`, `holder:holder:round-1`, `secondary:round-1:2`, `round-3#2`, `round-5`,
  `holder:round-5`, ...) and adversarial names (`holder:round-1`, `secondary:round-1`, `group:round-1`, ...),
  mapped to holders (common/preferred, pro-rata pcts, `proRataGroup` by entity id or hostile literal), SAFEs,
  notes (anti-dilution, pro-rata), note protections, secondary sales and chained resales, priced-round and
  1-4 later-round `payToPlay.participating` (holder / SAFE / note / secondary buyer refs, path investor ids,
  fresh-id-shaped literals), optional invalid later rounds, compared with the same table under ordinary ids on:
  `computeCapTable` rows/sales/pro-rata/pay-to-play/anti-dilution/note conversions/exit; `computeRoundPath`
  stages, sales, pro-rata takes, pay-to-play outcomes and their with/without comparisons (incl.
  `pctAfterWithout`, `preferenceAfterWithout`), anti-dilution adjustments and comparisons, exit waterfall per
  round, `pathRows`, `final`, `optionCash`; plus unique stage / `pathRows` / result ids.
- On the round-43 code (main `d93ee65`): the sweep failed 45 of 4,600 tables in two modes (31 of 3,000 with
  invalid later rounds; 14 of 1,600 default). After the fixes: **20,000 tables** in four modes (10 seeds x 500
  each: default; invalid later rounds; five rounds; invalid + five) — **0 mismatches, 0 duplicate ids**.
- `round_forecast`: 565 hostile-vs-ordinary comparisons across 1 to 5 forecast rounds (pool targets, investors),
  holders/before/after, prices, founder dilution and warnings: 0 mismatches.
- Targeted probes (all pass): a holder named exactly like another's renamed fresh id (`holder:round-1`,
  `HOLDER:ROUND-1`, ` holder:round-1 `, `holder:round-1#2` with two renamed holders); a buyer named
  `group:round-1` next to an orphan group `round-1`; a `proRataGroup` equal to a holder name; holder ids
  differing only by case or surrounding spaces (`round-1`, `ROUND-1`, `round-1`, `round-1 `); secondary ids
  after trimming (`round-1`, ` round-1 `, `round-1\t`, with resales through `secondary:round-1#2`); a later
  round's `participating` naming a renamed secondary buyer with old id `round-1`, naming it twice, or naming the
  fresh id; a pro-rata group with seller + buyer + holder; raw `noteProtections` on a renamed holder and a
  renamed note's anti-dilution; a renamed holder with a converting SAFE; orphan group `round-1` with no row, with
  a SAFE id `round-1`, with another holder's `group:round-1` id and literal group; `round-5` holder /
  `round-6` holder / `round-5` participating in R5; invalid later rounds before a valid one; exercised option
  ids (`option:exercise:<grant>`) colliding with a secondary buyer id.

## Bugs found and fixed (all with failing-first tests)

3 tests in `code/test/rounds.path-refs-qa.test.ts` fail on main's round-43 `rounds.ts`; after the fixes all 26
tests in the file pass (22 earlier + 4 new).

1. **The with/without-pay-to-play comparison run gave a renamed row different ids from the main run.**
   `runPath` called `reservePathRowIds(payToPlay ? raw : withoutPayToPlay(raw))`, so the fresh id avoided a
   `payToPlay.participating` string in the main run but not in the comparison run (pay-to-play stripped). A
   holder id `round-1` with `participating: ["holder:round-1"]` (which names nobody in `computeCapTable`) was
   `holder:round-1#2` in the main run and `holder:round-1` in the comparison: the comparison's lookups by id
   (`res.rows.find(x => x.id === o.id)`, `res.exit.find(...)`) missed the row, so the reported
   `preferenceAfterWithout` was 0 instead of $2,000,000 (plain mirror: $2,000,000) and `finalWithoutPayToPlay`
   listed Alice as `holder:round-1` while `final` had `holder:round-1#2`. Fixed: reserve the ids on the input as
   sent, then strip pay-to-play for the comparison (`runPath`).
2. **An outcome row in the comparison was matched by id alone, so it could read another row.** With
   pay-to-play, a pro-rata purchase is carried as `pro-rata:<group>:<round>`; a group whose id is
   `<group>:<round>` (e.g. holder `s1:2` next to SAFE `s1`) takes as its new `pro-rata:<group>` row that same id
   in the run without pay-to-play, and a take the main run made can push another take to `pro-rata:pro-rata:...`.
   Outcomes were looked up by id only: Kestrel's carried R2 purchase in R3 read 4.6875% / $140,625 (H's R3 take)
   against 4.4444% / $0 with ordinary ids, and a carried R3 take in R4 read `preferenceAfterWithout` 0 against
   $843,087.84. Fixed: `outcomeRow` matches by id and name, else the one row of that name; the exit is looked up
   with the matched row's id and name; a participant's take falls back to the matched row's id for its group.
3. **`reservePathRowIds` did not simulate the `pro-rata:<group>` and `option:exercise:<grant>` row ids that
   `computeCapTable` creates before a secondary buyer's id.** A sale sent with id `pro-rata:gA` while a group `gA`
   takes pro-rata is bumped by `computeCapTable` to `secondary:pro-rata:gA`, so a resale naming `pro-rata:gA`
   names nobody and throws; the path assumed the buyer's old id was `pro-rata:gA`, renamed it to
   `secondary:pro-rata:gA` and resolved the resale (path returned a result where `computeCapTable` throws
   `Secondary sale 2: no holder with id or name "pro-rata:gA"`). Fixed: `taken` now includes the priced round's
   pro-rata take ids (claims in captable order — holders with preferred terms and `appliesTo`/`participating`,
   SAFEs, notes — with `takePct > 0`, numbered with `uniqueId`) and the exercised grants' option ids, before the
   secondary buyer ids. (The exercised-option ids are parity hardening; the fourth new test locks the parity and
   passes on the old code too.)

Files changed: `code/src/rounds.ts`, `code/test/rounds.path-refs-qa.test.ts`, `README.md`,
`docs/ACCURACY.md`, `CHANGELOG.md`, `STATUS.md`, this log.

## Gates (cache copy `~/.cache/vibe-r13/r44-founder-qa`, Node 24.22.0, nice 19)

- Build first: `npm run typecheck` clean (code, backend, frontend); `npm run build` — frontend `dist/app.html`
  **765.35 kB / 222.00 kB gzip** (765,355 bytes), backend `dist/index.js` 2.3 MB, UI bundle copied; `npm run
  demo:build` ok — app.html 765,355 bytes (same as main; no frontend code changed, so `demo:check` not run).
- New tests against main's round-43 `rounds.ts` (cache copy): **3 failed, 23 passed (26)**.
- Full suite `npm test -- --maxWorkers=4`: first run at load average 23-37 — 161 files, 2,345 passed, 1 failed
  (`lock.litter.test.ts` timing test), 1 skipped (2,347); clean re-run — **161 files, 2,346 passed, 1 skipped
  (2,347)** (baseline on main: 161 files, 2,342 passed, 1 skipped; +4 new tests, same files).
- Lock timing flake under load (pre-existing timing tests, not the diff): first 4-worker run at load average
  23-37 had 1 failed (`lock.litter.test.ts`: "on Windows a retried save never starts a rename once its lock is
  inside the fence margin of the stale time", 1,416 ms) and 2,345 passed + 1 skipped of 2,347; the two lock
  files alone (`backend/test/lock.litter.test.ts`, `backend/test/lock.clock.test.ts`): **19 passed (19)**.
- Leak scan: the brief's added-line scan (home paths, local user name, old handle, email pattern) over
  `git diff main...HEAD`: blank.
- Not verified: live host run, CI on GitHub, npm registry.

## Left open (pre-existing, not changed)

- `finalWithoutPayToPlay` can list a carried pro-rata row under a different generated id than `final` when
  pay-to-play changes which takes exist (the takes differ, so `uniqueId` numbering or the presence of a row
  differs): row names and values agree; only the generated `pro-rata:` ids differ. This is inherent to running
  the cap table without the provision, not a bug in the comparison numbers.
- `payToPlay.participating` in a later round keeps an old `round-<n>` naming the path's investor row as well as
  the renamed row (documented behaviour since round 42; kept, mirrored in the sweep).
- A carried pro-rata row that is listed in a later round's `participating` and whose id drifted between the main
  and comparison runs has its purchase matched by `group` (id) first; only when nothing matches does it fall
  back to the matched row's id. Not hit by the 20,000-table sweep.
- The two lock test files flake under heavy load (pre-existing timing tests; pass alone).
