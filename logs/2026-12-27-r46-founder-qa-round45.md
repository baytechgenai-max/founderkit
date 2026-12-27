# QA round 46 — FounderKit adversarial QA of the round-45 comparison and reference fixes

Date: 2026-12-27. Branch `r46/founder-qa-round45` (worktree `.claude/worktrees/r46-founder-qa-round45`,
base local main `5716af4`, round-45 engine commit `08e9403`). Not pushed.

## What was checked

- Read `code/src/rounds.ts` (`reservePathRowIds`, `carryForward`, `runPath`, `computeRoundPath`'s comparison —
  `outcomeRow` / `takeGroupIn` / `pctAfterIn` / `prefIn` — and `pathRows`), the round-42–45 tests in
  `code/test/rounds.path-refs-qa.test.ts`, `rounds.path-ids-qa.test.ts`, `rounds.dup-ids-qa.test.ts`,
  `rounds.test.ts`, `round-forecast.test.ts`, the cap table code the path relies on (`code/src/captable.ts`:
  `resolveHolders`, row-id mint order — holders, SAFEs, grants, notes, round-0 pro-rata takes, exercised option
  rows, secondary buyers — the claims map and `takers` order, claim names, pay-to-play participant matching and
  outcome takes, secondary seller lookup by id then name), the round-45 log and its "Left open" list, and
  `docs/ACCURACY.md` / `README.md` on paths and pay-to-play.
- Three seeded differential sweeps of small generated tables:
  1. **Hostile ids against ordinary-id mirrors** (`sweep_hostile`): holders with preferred terms, pro-rata rights
     and groups (own id, another holder's id, a safe id, an exercised option row, a label), SAFEs, notes with
     anti-dilution, note protections, option grants with exercises, secondary sales and chained resales, priced and
     later-round pay-to-play (holders, SAFEs, notes, buyers, exercised rows, unknown strings), 0 to 4 later rounds;
     hostile raw ids from a pool (`round-1`..`round-5`, `pro-rata:x`, `pro-rata:gA`, `holder:round-1`,
     `safe:round-1`, `secondary:round-1`, `exercise:grant:round-1`, `grant:round-1`, `option:exercise:g1`, `h1`,
     `h2`, `ex1`, `pro-rata:sec1`, duplicates, empty and spaced sale ids), hostile-shaped names, references by id
     and by a unique name. Compared on stages, per-round rows, secondary sales, pro-rata takes, pay-to-play
     outcomes and with/without comparisons, anti-dilution, exit classes and waterfall at $3M/$15M/$60M,
     `optionCash`, `final`, `finalWithoutPayToPlay` (as a multiset), `pathRows`, and `round_forecast` in 2 rounds;
     plus unique stage / `pathRows` / final ids; plus a **group-relabel check** (every private self group and
     label group renamed to a fresh label must leave every number unchanged).
  2. **Plain-id comparison oracle** (`sweep_plain`): with ordinary ids (nothing renamed), `computeRoundPath(t)`
     against `computeRoundPath(stripPayToPlay(t))` — `finalWithoutPayToPlay` rows and every outcome's
     `pctAfterWithout` / `preferenceAfterWithout` recomputed from the stripped path's own rows, takes, exit
     classes and holder claim group (carried rows present only when the comparison makes the same creation take);
     fractional take-up (12.5%, 33.3333%, 0.0001%, 99.9999%) and fractional shares; groups equal to SAFE/note ids;
     holder names matching SAFE investors.
  3. **Path against `computeCapTable`** (`sweep_path_vs_captable`): hostile-id table stage 1 against
     `computeCapTable` on the same table as sent (names and numbers); plain-id table stage 1 against
     `computeCapTable` exactly (ids included); plain-id `finalWithoutPayToPlay` against
     `computeRoundPath(stripPayToPlay(t)).final` exactly (ids included).
- Final code: **30,000 tables in each sweep** — 25,000 seeds (1..25000) before the last carried-group change and
  5,000 seeds (30001..35000) after it — **0 mismatches, 0 duplicate stage/`pathRows`/final ids** (hostile: 2,249 +
  463 tables threw identically in both renders and were skipped; plain: 528 + 91 threw and were skipped; path-vs-cap:
  invalid tables skipped). On main's round-45 code: the hostile sweep failed **148 of 1,000** tables (the relabel
  check and comparison values: every one the custom-group bug) and the plain sweep failed **34 of 1,000**; the
  path-vs-cap sweep 0 of 1,000.
- Targeted probes (all checked): custom `proRataGroup` label; another holder's group equal to the participant's id;
  SAFE / note id equal to a holder's group (holder claim and SAFE claim sharing a group name; holder pro-rata 0% vs
  50%); carried purchase participating with custom group; carried purchase participating under an orphan group
  (`round-1`, `pro-rata:q`), a renamed holder's default group (`round-1` -> `holder:round-1`), a renamed SAFE
  (`safe:round-1`) and a group shared with a renamed SAFE (bumped `pro-rata:pro-rata:<group>`); carried SAFE
  purchase participating; SAFE claim taking the group in the comparison under the same carried id and investor
  name; holder and SAFE with the same name; 0% and fractional participation; duplicate take names across rounds
  and groups; multi-round carried rows with option exercises and secondary buyers.

## Bugs found and fixed (all with failing-first tests)

5 new tests in `code/test/rounds.path-refs-qa.test.ts` (32 -> 37); all 5 fail on main's round-45
`code/src/rounds.ts` and pass after the fixes. (In the round-45 log's "Left open", the participant-group item is
now fixed.)

1. **The comparison took the participant's claim group from the outcome's id, not the holder's `proRataGroup`.**
   `takeGroupIn` (`code/src/rounds.ts:819`, QA round 45) returned `o.id` when any comparison take had that group
   name, else the matched row's id. (a) A participant whose `proRataGroup` is a label other than its id (or
   another holder's id, or a SAFE id) was compared without its own group's purchase: a 50% right in R2 gave
   `pctAfterWithout` 20% / `preferenceAfterWithout` $2M instead of 28.33% / $2,208,333.33 (with pay-to-play:
   36.67% / $2,416,666.67). (b) A claim whose group happened to equal the outcome's id — another holder's group,
   or a SAFE id — was read as the participant's own: in the test table another holder's group `h1` gave 26.67% /
   $2,333,333.33 instead of 18.89% / $2,138,888.89. Fixed: `computeRoundPath` builds `holderGroup` from the
   reserved input's holders (`code/src/rounds.ts:714`), `takeGroupIn` (`:819`) reads a holder's group from it (or
   the carried purchase's creation group, else the row id), and `ownTake` (`:826`) adds only a holder claim
   (`continues`) in that group — never a SAFE's or note's claim that shares the group name. `pctAfterIn` (`:834`)
   and `prefIn` (`:841`) use `ownTake`.
2. **A carried purchase's comparison row accepted any row of the same id and name first.** `outcomeRow`
   (`code/src/rounds.ts:805`) returned `byId` before checking whether the outcome was a carried pro-rata purchase.
   When the holder's claim made no Seed purchase in the run without pay-to-play (pro-rata 0%), a SAFE claim that
   then took the same group (SAFE id = group) took the same row id (`pro-rata:g:1`) and, with the same investor
   name (`Kestrel`), the same name; the participant outcome read the SAFE's purchase: `pctAfterWithout` 5% /
   `preferenceAfterWithout` $500,000 instead of the row being absent (29.17% and preference 0, as when the SAFE is
   named `Kestrel2`). Fixed: a carried outcome is matched only by its creation take (round, group, claim kind) and
   that take's carried row; non-carried rows keep the id-and-name match.
3. **A later round's `participating` naming a carried purchase by its group's old id missed it after the group was
   renamed.** Renaming a holder (default group = its row id, e.g. `round-1` -> `holder:round-1`), a SAFE, note or
   buyer id, or an orphan path-id group (`round-1` -> `group:round-1`) changes the carried purchase's row id
   (`pro-rata:round-1:1` -> `pro-rata:holder:round-1:1` / `pro-rata:safe:round-1:1` /
   `pro-rata:group:round-1:1`, and the bumped `pro-rata:pro-rata:round-1:1` -> `pro-rata:pro-rata:safe:round-1:1`);
   the literal still named nobody, so the carried purchase converted (5% / $500,000) instead of participating
   (21.67% / $916,666.67 for the 50% holder; 8.33% / $583,333.33 for the SAFE's carried purchase). Fixed:
   `carriedGroupId` (`code/src/rounds.ts:524`) maps `pro-rata:<old group>:<round>` (and the bumped form) through
   `rowRenames` / `orphanGroupRenames` for rounds before the participating round.
4. **Cross-check of the rest of round 45**: the secondary-sale `seller` rule (holders and earlier sales only),
   the grant id pinning (exercised rows, multiple grants, grants colliding with holder/SAFE/sale ids) and the
   round-45 lineage matching were re-probed by the sweeps and targeted probes; no further bug was found in them.

Files changed: `code/src/rounds.ts` (3 fixes), `code/test/rounds.path-refs-qa.test.ts` (5 tests), `README.md`,
`docs/ACCURACY.md`, `CHANGELOG.md`, `STATUS.md`, this log.

## Gates (cache copy `~/.cache/vibe-r13/r46-founder-qa-round45`, Node 24.22.0, nice 19)

- `npm run typecheck` clean (code, backend, frontend).
- `npx vitest run code/test/rounds.path-refs-qa.test.ts`: **37 passed** (32 on main + 5 new); against main's
  round-45 `rounds.ts`: **5 failed, 32 passed (37)**.
- Full suite `npx vitest run --maxWorkers=4`: **161 files, 2,357 passed, 1 skipped (2,358)** (main baseline 2,352
  passed + 5 new tests; load average 140 during the run, no failures).
- `npm run build`: backend `dist/index.js` 2.3 MB; frontend `dist/app.html` **767.69 kB (767,692 bytes), 220.78 kB
  gzip (220,777 bytes)**; UI bundle copied to `backend/dist/app.html`.
- `npm run demo:build`: ok — `app.html` 767,692 bytes, `host.js` 1,399,186 bytes.
- `npm run check:pack`: **PACK HTTP OK** — tarball 5 files, 729.9 kB packed (3.2 MB unpacked), `/health` and
  `founder_dashboard` answered over HTTP from the unpacked `dist/index.js` (Node 24.22.0, npm 11.19.1).
- `npm run demo:check` (cached Playwright Chromium under `lockf -t 0 /tmp/headless-browser.lock`, patched cache
  copy, `PLAYWRIGHT_CORE` set): **86 of 86 checks pass, 0 fail**, exit 0 (run twice, same result).
- Leak scan over the added lines of `git diff main...HEAD` for personal paths, the account name and email
  addresses: blank.
- Not verified: live host run, CI on GitHub, npm registry. Machine load average stayed between about 80 and 260
  for the whole gate run (other jobs); the full suite, build and browser check ran with `nice -n 19` and all passed
  on the first attempt.

## Left open (pre-existing, not changed)

- `finalWithoutPayToPlay` can list a carried pro-rata row under a different generated id than `final` when
  pay-to-play changes which takes exist (documented since round 44; the takes differ).
- `payToPlay.participating` in a later round keeps an old `round-<n>` naming the path's investor row as well as
  the renamed row (documented behaviour since round 42).
- A `participating` literal equal to a row id that is both a renamed row's old id and a carried purchase id
  (`pro-rata:round-1:1`) resolves to the renamed row (by id), not the carried purchase; ambiguous as sent.
- The carried-id remap covers one bump (`pro-rata:pro-rata:<group>:<round>`); a third claim in one group cannot
  exist because row ids are unique within each list and claims merge per group.
