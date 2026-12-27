# QA round 45 — FounderKit adversarial QA of the round-44 path-id changes

Date: 2026-12-27. Branch `r45/founder-qa-round44` (worktree `.claude/worktrees/r45-founder-qa-round44`,
base local main `e789c16`, round-44 engine commit `e825935`). Not pushed.

## What was checked

- Read `git log --oneline -8`, `git show e825935` (`code/src/rounds.ts` `runPath`, `outcomeRow` / `pctAfterIn` /
  `prefIn` and the `pro-rata:<group>` / `option:exercise:<grant>` simulation in `reservePathRowIds`), the round-44
  log and tests, and the cap table code the path relies on (`code/src/captable.ts`: `resolveHolders`, the order row
  ids are minted — holders, SAFEs, grants, notes, pro-rata takes, exercised option rows, secondary buyers — the
  claims map and `takers` order, pay-to-play participant matching, secondary seller lookup by id then name, the
  exercised option row id `exercise:<grant id>`, `carryForward` in `rounds.ts`, exit class names).
- Seeded differential sweep (hostile ids vs the same table with ordinary ids): random tables (holders with
  preferred terms, pro-rata rights and groups; SAFEs; notes with anti-dilution; exercised and unexercised option
  grants; secondary sales and chained resales; priced-round and later-round pay-to-play; up to five rounds; invalid
  later rounds; duplicate raw ids within each list; hostile-shaped names) with ids from a hostile pool (`round-1`..
  `round-6`, `round-0`, `pro-rata:x`, `pro-rata:gA`, `pro-rata:round-1`, `pro-rata:pro-rata:s1`, `holder:round-1`,
  `round-1:1`, `exercise:round-1`, `exercise:g1`, `option:exercise:round-1`, `secondary:round-1`,
  `secondary:round-1#2`, `group:round-1`, `grant-1`, `ROUND-1`, `Round-2`, ...). Compared on stages (names, shares,
  pct), per-round rows (ids excluded, values only), secondary sales, pro-rata takes (name, shares, amount, take-up),
  pay-to-play outcomes and with/without comparisons (`pctAfterWithout`, `preferenceAfterWithout`, totals, founder
  and existing ownership), anti-dilution adjustments and comparisons, exit classes, exit waterfall payouts at $5M
  and $50M, `final`, `finalWithoutPayToPlay`, `optionCash`; plus unique stage / result / `pathRows` ids; and
  `round_forecast` in 1 to 5 rounds (pool targets) against its ordinary-id mirror.
- On main's round-44 code (`e789c16`), the sweep failed **10 tables of 22,800** (default 9 of 16,800; invalid later
  rounds 1 of 3,000; five rounds 0 of 3,000) — every one the same throw, `Secondary sale 1: no holder with id or
  name "secondary:pro-rata:s1"`, from bug 1 below; 0 value mismatches. Bugs 2-4 are shared with ordinary-id tables
  (the mirror gives the same wrong number), so they were found by targeted probes, not by the differential.
- After the fixes: **60,000 tables** in four modes (30 seeds x 500 each: default; five rounds; invalid later rounds
  + forecast; five rounds + invalid + forecast) — **0 mismatches, 0 duplicate ids, 0 forecast mismatches**; an
  earlier 80,000-table run of the same four modes (40 seeds x 500, after fixes 1-2 and before the lineage /
  participant-take / waterfall changes) also gave 0. A no-rename parity check (entity ids outside the path row id
  space, including secondary ids shaped like `exercise:g1`, `option:exercise:g1`, `exercise:grant-1` and
  `round-1:1`) compared the first stage, ids and warnings included, with `computeCapTable(raw)`: **9,400 tables,
  0 mismatches**, input never mutated.
- Targeted probes (all checked): pay-to-play `participating` written as a fresh-id-shaped literal (`holder:round-1`),
  an old `round-<n>` id, a unique name and a duplicate name (outcome lookup by name: no unique match gave
  `preferenceAfterWithout` 0); `payToPlay` absent vs present with empty `participating` (same stages and
  `finalWithoutPayToPlay` rows/ids as `final`, comparison equals the outcome numbers); participating listing a
  non-participant (founder without preferred, SAFE id in the priced round, path id, unknown string); participating
  listing a renamed row and its old id; five-round paths with invalid rounds interleaved and `round-5` refs; a
  holder renamed from `round-1` next to a grant `round-1`; a secondary sale sent as `pro-rata:gA` or with an
  exercised grant id, a resale naming the raw or bumped id; a holder, SAFE or note named like a generated row id;
  claim order holder groups vs SAFE / note ids sharing a group; a carried pro-rata purchase participating in a
  later round (comparison for the participant row).

## Bugs found and fixed (all with failing-first tests)

6 new tests in `code/test/rounds.path-refs-qa.test.ts` (26 -> 32); all 6 fail on main's round-44 `code/src/rounds.ts`
and pass after the fixes.

1. **A secondary sale's `seller` followed the renames of the sale itself and of later sales.** `sellerRenames` was
   built from `holderRenames` plus every renamed sale's old id, but `computeCapTable` looks a seller up by id among
   holders, exercised option rows and buyers of EARLIER sales only. A holder named `pro-rata:x` (or `pro-rata:s1`)
   with a sale sent as id `pro-rata:x` had its earlier sale's seller remapped to that sale's fresh id
   (`secondary:pro-rata:x`), which named nobody at that lookup: the path threw `no holder with id or name
   "secondary:pro-rata:x"` where `computeCapTable` sold the holder's shares. Fixed: only holder renames and renames
   of earlier sales apply to a sale's seller.
2. **A renamed path id freed it for a grant, so the exercised option row id drifted from `computeCapTable`'s.**
   With holder `round-1` renamed to `holder:round-1`, a grant sent as `round-1` was `grant:round-1` as sent (its
   exercised row `exercise:grant:round-1`) but kept `round-1` in the reserved run (exercised row
   `exercise:round-1`). A sale naming `exercise:grant:round-1` threw where `computeCapTable` resolved the exercised
   row; a sale sent with `exercise:grant:round-1` was not bumped; and a pro-rata group naming the exercised row did
   not join its shares in a later round (R2 pro-rata takes and `Emp`'s ownership differed from the ordinary-id
   table: 11.83% against 12.17% for the R2 investor). Fixed: `reservePathRowIds` pins each grant to the id
   `computeCapTable` gives the input as sent (`grant:round-1`), so the reserved run mints the same grant and
   exercised row ids as the as-sent table.
3. **The comparison run matched an outcome row by id and name, else by a unique name, which bound the wrong row or
   none.** (a) Two investors named Alice, only one participating (proRataPct 0): the carried Seed purchase that
   exists only with pay-to-play has the same name as the other Alice's purchase, so the comparison read the other
   purchase (10% / $600,000 instead of the row being absent, i.e. its own `pctAfter` and preference 0 as in the
   round-44 Kestrel case). (b) Two SAFEs named Kestrel, one id bumped by the participation (`pro-rata:pro-rata:s1`
   with pay-to-play, `pro-rata:s1` without): both carried purchases share a name, so `named.length` was 2 and
   `preferenceAfterWithout` fell to 0 instead of $333,333.33. Fixed: `outcomeRow` finds a carried pro-rata purchase
   in the comparison results by the take that made it — its creation round, group and claim kind — and returns no
   row when the comparison run makes no such take; every other row keeps its id in both runs.
4. **A carried pro-rata purchase participating in a later round was compared without its own pro-rata right.**
   `pctAfterIn` / `prefIn` looked up the comparison take by the outcome id (or the matched row id), but a carried
   purchase's claim group is its creation group (`a1`), not its row id (`pro-rata:a1:1`), so the comparison left out
   the purchase the carried row makes with its carried `proRataPct`: 10% / $1M instead of 30% / $1.5M for a 100%
   right, and 5.45% / $500k instead of 13.33% / $708,333.33 for a 50% right. Fixed: the comparison take is taken
   from the carried purchase's own group (holder claims only; a SAFE or note purchase ends its right).

Files changed: `code/src/rounds.ts`, `code/test/rounds.path-refs-qa.test.ts`, `README.md`, `docs/ACCURACY.md`,
`CHANGELOG.md`, `STATUS.md`, this log.

## Gates (cache copy `~/.cache/vibe-r13/r45-founder-qa`, Node 24.22.0, nice 19)

- Build first: `npm run typecheck` clean (code, backend, frontend); `npm run build` — frontend `dist/app.html`
  **766.93 kB / 222.46 kB gzip** (766,930 bytes), backend `dist/index.js` 2.3 MB; `npm run demo:build` ok —
  app.html 766,930 bytes, host.js 1,398,388 bytes (no frontend code changed, so `demo:check` not run).
- New tests against main's round-44 `rounds.ts` (before the fixes): **6 failed, 26 passed (32)** for the file;
  with the fixes **32 passed**; the rounds, pay-to-play, secondary and option suites (8 files) **113 passed**.
- Full suite `npm test -- --maxWorkers=4`: **161 files, 2,352 passed, 1 skipped (2,353)** (baseline on main: 161
  files, 2,346 passed, 1 skipped; +6 new tests, same files; no flake this run, load average 6-10).
- Leak scan: the brief's added-line scan over `git diff main...HEAD` — blank.
- Not verified: live host run, CI on GitHub, npm registry.

## Left open (pre-existing, not changed)

- A participant holder whose `proRataGroup` is an explicit group different from its id still has the comparison
  run's take for that group left out of `pctAfterWithout` (its own row is found; the take is only added when the
  group is the row id or a carried purchase's creation group). Same in the ordinary-id table.
- `finalWithoutPayToPlay` can list a carried pro-rata row under a different generated id than `final` when
  pay-to-play changes which takes exist (from round 44; the takes differ).
- A holder whose default group is a renamed path id takes as `pro-rata:holder:round-1` (raw table:
  `pro-rata:round-1`), so a later round's `participating` written against the raw carried purchase id
  `pro-rata:round-1:1` names nobody in the path (pre-existing since round 42; not hit by the sweeps).
- `payToPlay.participating` in a later round keeps an old `round-<n>` naming the path's investor row as well as
  the renamed row (documented behaviour since round 42).
