# 2026-12-27, round 42: docs and STATUS completeness after round 41 (dd66a37, b72f152, 80049d3); CI record at b72f152 and 80049d3

Branch `r42/founder-docs-round41` (worktree `.claude/worktrees/r42-founder-docs-round41`) from `main` `80049d3`
(2026-12-27). Cache copy `~/.cache/vibe-r13/r42-founder-docs` for the gates. Node 24.22.0, npm 11.19.1,
`nice -n 19`.

## What was asked

Docs only, no code changes: read README.md, docs/ACCURACY.md, docs/ARCHITECTURE.md, docs/LAUNCH.md, STATUS.md and
CHANGELOG.md and check every number and statement against the code and current main — test counts (round-41 QA
159 files, 2,316 passed; docs follow-up 157 / 2,298 for round 40: make the snapshot wording coherent), app.html
size (761.54 kB round-41 QA build), tools 37, the CI record (Windows Node 24: b72f152 failed on
`lock.clock.test.ts`, fixed in 80049d3; record the actual GitHub runs for 80049d3), the five QA round-41 fixes,
the lock.clock note, clean the merged ACCURACY "Last reviewed" run-on line, STATUS duplicates and the "Last
updated" header.

## Checked against main 80049d3

- **Test files**: 159 (`find code/test backend/test frontend/test -name '*.test.ts'`). Total tests **2,316**
  (round 40: 157 files, 2,299 tests; +2 files / +17 tests from QA round 41: `code/test/rounds.path-ids-qa.test.ts`
  6, `code/test/cofounder-split.markdown-qa.test.ts` 7, `backend/test/cofounder-split.qa.test.ts` +1,
  `frontend/test/founder-split-panel.test.ts` +1, `backend/test/lock.litter.test.ts` +2; 80049d3 changed one test
  in `backend/test/lock.clock.test.ts`, no new test).
- **Why "1 skipped" vs "0 skipped"**: the only skips in the suite are `backend/test/install.test.ts`'s
  git-checkout test (`ctx.skip()` when `git check-attr` fails — i.e. a cache copy rsynced without `.git`),
  `backend/test/store.test.ts`'s no-`/proc` test (`it.runIf(!existsSync('/proc/self/ns/pid'))` — skipped on Linux,
  runs on macOS and Windows), and on Windows `setup.test.ts` and `server.e2e.test.ts`'s read-only folder test.
  CI at 80049d3 confirms: macOS 2,316 passed (0 skipped); Linux Node 20/22 2,315 passed + 1 skipped; Windows
  Node 22 2,311 passed + 5 skipped. So the round-40/41 docs "1 skipped" was the cache copy without `.git`, not
  a macOS skip; both wordings are now explained in one place in STATUS.
- **app.html / build** (measured this round in the cache copy at 80049d3): frontend `dist/app.html` **761.54 kB
  / 220.85 kB gzip**, 761,549 bytes; backend bundle 2.3 MB; `demo:build` app.html 761,549 bytes, host.js
  1,392,681 bytes. Matches the QA round-41 log.
- **Pack**: `npm pack --dry-run -w backend` and `npm run check:pack`: 5 files, **725.2 kB packed**, 3.2 MB
  unpacked, no dependencies, 37 tools (`tools/list -> 37 tools`), `/health` 200, `founder_dashboard` over HTTP,
  SIGTERM exit 0. Was 724.5 kB at the round-40 build.
- **Tools / demo**: 37 tools (33 model + 4 view-only; `check:pack`), `check.mjs` 86 checks, `demo:check` 86/86
  (QA round 41 on dd66a37; 80049d3 changes one test file only). No docs test exists (`grep` of backend/test,
  code/test, frontend/test for README / STATUS / ACCURACY / CHANGELOG shows comments only).
- **QA round-41 fixes** against `code/src/cofounder-split.ts` (`collapseWhitespace`, `fmtFactorWeight`,
  `fmtFactorWeightPct`), `frontend/src/ui/founder-split.ts` (`totalPoints >= 0` = sum of points, `weightPct` =
  factor's own share, `isIsoDate` via `dayNumber`), `code/src/rounds.ts` (`PATH_ROUND_IDS` `round-1`..`round-5`,
  `isPathRowId` `pro-rata:...`, `reservePathRowIds` prefixes `holder:` / `safe:` / `note:` / `secondary:`) and
  docs/ARCHITECTURE.md (fence after the retry's backoff sleep). README, CHANGELOG and ARCHITECTURE carried them;
  ACCURACY's dilute-path row and cofounder row and README's later-rounds limit did not mention the path row ids.
- **STATUS**: no duplicated sections or top entries from the rebase (8 `##` sections, each once; the round-41 QA
  row and the round-41 docs-followup row once each, lines 3-4 before this round). The "Last updated" header was
  still at 2026-12-23 (round 28). Snapshot was at the round-40 merges (157 files / 2,298, 760.66 kB, 724.5 kB);
  the CI paragraph and Not verified row still said Windows CI green on Node 24 since 1ffac51.
- **docs/ACCURACY.md line 8**: the round-41 line and the round-40 QA-fixes paragraph had been joined into one
  run-on "Last reviewed" line with two "Code:" lists.
- **docs/LAUNCH.md**: publish checklist still had 157 files / 2,298 and the green-CI sentence.
- **docs/ARCHITECTURE.md**: view size "about 761 kB (220 kB gzipped)"; fence wording already right.

## CI record (`gh run list` / `gh run view`, `baytechgenai-max/founderkit`)

`GH_TOKEN=$(gh auth token -u baytechgenai-max)`:

| run | head | started (UTC) | duration | result |
|---|---|---|---|---|
| 52023280439 | 80049d3 (CI: lock.clock takeover test uses a 1.5 s stale time) | 2026-12-26T23:13:30Z | 4m35s | **failure** — 7 of 8 jobs pass; `verify (windows, Node 24)` fails |
| 52021282831 | b72f152 (Docs round 41) | 2026-12-26T22:55:59Z | 3m54s | **failure** — 7 of 8 jobs pass; `verify (windows, Node 24)` fails |
| 52006718866 | 1ffac51 (Docs QA round 40) | 2026-12-26T20:49:39Z | 9m51s | success — all 8 jobs (last all-green run on main) |

- **b72f152, run 52021282831**: `verify (windows, Node 24)` failed `backend/test/lock.clock.test.ts` > "refuses
  the write of a holder whose lock was taken over while it ran, so the newer save is kept" (300 ms stale time
  crossed the fence on Windows Node 24). 1 failed, 2,310 passed, 5 skipped. `verify (windows-latest)` (Node 22)
  and the other 6 jobs passed. Fixed in 80049d3 (1.5 s stale time).
- **80049d3, run 52023280439**: the lock.clock test passed; `verify (windows, Node 24)` failed
  `backend/test/http.e2e.test.ts` > "answers bad JSON with 400 -32700, a missing Content-Type with 415 and a
  5 MB body with 413" with `Error: read ECONNRESET` (1 failed, 2,310 passed, 5 skipped). The test's `raw()`
  helper writes the 5 MB body and reads the reply; the server answers 413 and closes the connection
  (`connection: close`), and on Windows Node 24 the reset can reach the client before the reply is read (it
  passes on Windows Node 22 and on Linux/macOS). The other 7 jobs passed (`verify (Node 20, ubuntu)` and
  `verify (Node 22, ubuntu)` 2,315 passed + 1 skipped; `verify (macos-15-intel)` 2,316 passed;
  `verify (windows-latest)` Node 22 2,311 passed + 5 skipped; quickstart, pack, mcp-app-check success).
- **main is red on the `windows` (Node 24) job since b72f152**; the last all-green run on main is 1ffac51.

## What changed

### docs/ACCURACY.md

- Split the merged line 8 into `Last reviewed: 2026-12-27 (round 41: ...). Code: code/src/cofounder-split.ts,
  code/src/rounds.ts, frontend/src/ui/founder-split.ts.)` and a separate `Last reviewed: 2026-12-27 (round 40 QA
  fixes: ...). Code: code/src/captable.ts, code/src/rounds.ts, code/src/cofounder-split.ts,
  backend/src/summaries.ts.)`, before the round-40 view line.
- Dilution path Starting point row: added the path row ids (`round-1`..`round-5`, `pro-rata:...`) given their
  list's prefix (`holder:`, `safe:`, `note:`, `secondary:`), and QA round 41 in the Status column.
- Independent checks: new bullet **Ids the dilution path creates itself** (`code/test/rounds.path-ids-qa.test.ts`,
  6 tests; founder id `round-1` overwrote / renamed rows; 400-table sweep, 0 mismatches, 165 tables had duplicate
  stage ids before the fix).
- Cofounder equity split row: names and titles single-line text; a tiny positive weight reads `<0.01%` /
  `<0.000001` in the text, the Markdown and the panel (`fmtFactorWeight` / `fmtFactorWeightPct`); QA round 41
  tests (markdown-qa 7, backend +1, panel +1) and the view's `totalPoints: 0` / `weightPct` / real-date rules.

### README.md

- Later-rounds limit: a holder, SAFE, note or secondary sale whose id is one the dilution path creates itself
  (`round-1`..`round-5`, or starting `pro-rata:`) gets its list's prefix, so it keeps its own row in later
  rounds, the view's Later rounds table and `round_forecast`. (The rest of the round-41 QA wording — single-line
  names, `<0.01%` / `<0.000001>` weights, `totalPoints` — was already there.)

### docs/ARCHITECTURE.md

- View resource size: `761.54 kB (220.85 kB gzipped, 761,549 bytes, 2026-12-27 build)`.

### docs/LAUNCH.md

- Publish checklist `npm run verify` item: 159 files, 2,316 tests; macOS 2,316 passed with a git checkout, 1
  skipped only in a cache copy without `.git`; last all-green CI run 52006718866 (1ffac51); on 80049d3 Linux,
  macOS and Windows Node 22 pass while the Windows Node 24 `windows` job is red on the 413 test.

### STATUS.md

- New top row for round 42 (what was checked, the CI record, the doc changes, gates).
- Snapshot: Tests **159 files, 2,316 tests** (CI at 80049d3 per OS, the skip reasons, QA round 41 0 skipped,
  +2 files / +17 tests over 2,299); Build **761.54 kB / 220.85 kB gzip**, app.html 761,549 bytes, host.js
  1,392,681 bytes; Packaging **725.2 kB packed**, 37 tools, check:pack pass; Environments rewritten for main
  80049d3 with the CI paragraph (b72f152 lock.clock failure, 80049d3 http.e2e 413 failure, 7 of 8 jobs passing,
  last all-green run 1ffac51, per-OS test totals). Old values kept under "Before:".
- Not verified row: the Windows CI sentence now says the Node 24 `windows` job is red on main since b72f152 and
  Windows Node 22 passes on 80049d3.
- Next queue item 10: appended the two failures on main after the verified runs.
- Verify it: "all 2,316 tests (macOS: all pass; 1 skipped in a cache copy without .git)".
- "Last updated" header: 2026-12-27, round 42 (before: round 41 QA, round 40, then the old history).

### CHANGELOG.md

- Unchanged: the QA round-41 fixes are already listed by dd66a37 and read correctly against the code; this round
  has no user-visible change.

## Gates

On the cache copy `~/.cache/vibe-r13/r42-founder-docs` (worktree rsynced without `node_modules`, `.git`,
`.claude`; the repo's `node_modules` symlinked), Node 24.22.0, npm 11.19.1, `nice -n 19`:

- `npm run typecheck`: **exit 0**, clean (code, backend, frontend).
- `npm run build`: **exit 0** — frontend `dist/app.html` **761.54 kB / 220.85 kB gzip** (761,549 bytes);
  backend `dist/index.js` 2.3 MB (2,424,266 bytes); UI bundle copied to `backend/dist/app.html`.
- `npm run demo:build`: **exit 0** — app.html 761,549 bytes, host.js 1,392,681 bytes.
- `npm pack --dry-run -w backend`: 5 files, **725.2 kB packed**, 3.2 MB unpacked.
- `npm run check:pack`: **exit 0** — 5 files, 725.2 kB; `--version` 0.1.0; `/health` 200 `{"ok":true,
  "version":"0.1.0"}`; `initialize` founderkit 0.1.0 (protocol 2025-06-18); `tools/list` **37 tools**;
  `founder_dashboard` -> "FounderKit: Lumen Labs (sample)"; SIGTERM exit 0.
- Not run: full vitest (docs only, no code or test changed; no docs test exists), `demo:check` (unchanged
  build; 86/86 in QA round 41), `check:git`, `check:dsh`, `check:app`, `quickstart-check.mjs`.

## Not done / left

- Docs only: no source, test, view, workflow or manifest change.
- **Open on main**: the `windows` (Node 24) CI job is red at 80049d3 on `backend/test/http.e2e.test.ts`'s 5 MB
  body 413 test (`read ECONNRESET`): the test writes the body before reading the 413 reply, and the server
  closes the connection after the 413; a test-side fix (e.g. handling an early reset, or sending the body in a
  way that reads the response) belongs to a code round, not this docs round. Until then the last all-green run on
  main is 1ffac51 (run 52006718866).
- Not merged or pushed.
