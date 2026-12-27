# 2026-12-27, round 43: docs brought to the round-42 QA merged tree (7d807cd, ebb6edf); Windows CI green again

Branch `r43/founder-docs-round42` (worktree `.claude/worktrees/r43-founder-docs-round42`) from `main` `ebb6edf`
(2026-12-27; its parent `7d807cd` is the round-42 QA merge of `ebc430b` with `ffdb2ce`). Cache copy
`~/.cache/vibe-r13/r43-founder-docs` for the gates. Node 24.22.0, npm 11.19.1, `nice -n 19`.

## What was asked

Docs only, no code changes: after the round-42 merge (QA branch `r42/founder-qa-round41` + docs branch
`r42/founder-docs-round41` were written in parallel), bring README, docs/ACCURACY.md, docs/ARCHITECTURE.md,
docs/LAUNCH.md, docs/DEMO.md, CHANGELOG.md and STATUS.md in line with the merged tree: 161 files, 2,336 passed,
1 skipped (2,337); app.html 764.13 kB / 221.67 kB gzip (764,137 bytes); host.js 1,395,497 bytes; check:pack
re-run after the merge; CI record for main `ebb6edf` (run 52030659000, and `ffdb2ce` fixing the Windows Node 24
`http.e2e` ECONNRESET flake); STATUS "Last updated" header and the top QA / docs / Snapshot entries made
coherent.

## Checked against main ebb6edf

- **Stale figures found (presented as current)**: docs/LAUNCH.md publish checklist line 74 (round-41 tree:
  159 files, 2,316 tests; CI red on the Windows Node 24 job at 80049d3) and STATUS.md: Packaging row (725.2 kB at
  80049d3), Environments row leading clause and CI paragraph (last all-green 1ffac51, red `windows` job),
  Not verified row (Windows CI red since b72f152), Next queue item 10 (red at 80049d3), Verify it comment
  ("all 2,316 tests" → 2,337 collected), and the "Last updated" header (named only the round-42 docs branch).
  The round-42 QA entry still ended "Not merged or pushed".
- **Already right in the merged tree**: README.md (no test/build figures; points to CI), docs/ACCURACY.md
  (the round-42 "Last reviewed" line already describes `reservePathRowIds` and its reference remapping,
  `code/test/rounds.path-refs-qa.test.ts` 16 tests), docs/ARCHITECTURE.md ("about 764 kB (222 kB gzipped,
  2026-12-27 build)"), docs/DEMO.md ("86 checks in headless Chrome"), CHANGELOG.md (QA round-42 fixes listed;
  docs-only rounds carry no changelog entry — unchanged, no user-visible change), STATUS Snapshot Tests / Build
  rows (161 files, 2,336 passed, 1 skipped; 764.13 kB / 221.67 kB gzip, 764,137 / 1,395,497 bytes).
- **Tools / docs tests**: 37 tools (`check:pack`); no docs test guards README, STATUS or ACCURACY (grep of
  `backend/test`, `code/test`, `frontend/test`, `infra`: references are comments only; `infra/quickstart-check.mjs`
  reads README's quickstart blocks only).
- **Snapshot numbers on this machine** (cache copy, no `.git`): typecheck clean; `npm run build` app.html
  **764.13 kB / 221.67 kB gzip** (764,137 bytes), server bundle 2.3 MB; `npm run demo:build` app.html 764,137
  bytes, host.js 1,395,497 bytes; vitest **161 files, 2,336 passed, 1 skipped (2,337)** (the 1 skip is
  `backend/test/install.test.ts`'s git-checkout test without `.git`; CI macOS passes all 2,337).

## CI record (`gh run list` / `gh run view`, `baytechgenai-max/founderkit`)

`GH_TOKEN=$(gh auth token -u baytechgenai-max)`:

| run | head | started (UTC) | duration | result |
|---|---|---|---|---|
| 52030659000 | ebb6edf (Docs round 42) | 2026-12-27T00:20:03Z | 2m40s | **success — all 8 jobs** |
| 52024564811 | ffdb2ce (CI: http.e2e raw helper tolerates the 413 reset) | 2026-12-26T23:24:51Z | 4m54s | **success — all 8 jobs** |
| 52023280439 | 80049d3 (CI: lock.clock test 1.5 s stale time) | 2026-12-26T23:13:30Z | 4m35s | failure — 7 of 8 jobs; `verify (windows, Node 24)` fails (413 `read ECONNRESET`) |

- **ffdb2ce, run 52024564811**: `verify (windows, Node 24)` green on `backend/test/http.e2e.test.ts` (17 tests,
  3,675 ms) and the whole suite (159 files, **2,311 passed + 5 skipped** (2,316)); `verify (windows-latest)`
  Node 22 the same; Linux Node 20/22 2,315 passed + 1 skipped; macOS 2,316 passed. The fix makes the raw helper
  of the 413 body test tolerate the connection reset like `http.server.test.ts`.
- **ebb6edf, run 52030659000** (round-42 QA merged tree, 161 files): `verify (Node 20, ubuntu)` and
  `verify (Node 22, ubuntu)` **2,336 passed + 1 skipped (2,337)**; `verify (macos-15-intel)` **2,337 passed**
  (0 skipped); `verify (windows-latest)` (Node 22) and `verify (windows, Node 24)` **2,332 passed + 5 skipped
  (2,337)**, `http.e2e.test.ts` 17 tests passed on both; `quickstart (README, fresh runner)`,
  `mcp-app-check (ubuntu)` and `pack and HTTP from the tarball (ubuntu, Node 20)` success.
- **The Windows Node 24 `windows` job is green again on main** (since ffdb2ce); the last all-green run on main
  is run 52030659000 (ebb6edf). The merge commit `7d807cd` had no run of its own (pushed with `ebb6edf`).

## What changed

### docs/LAUNCH.md

- Publish checklist `npm run verify` item: round-42 merged tree — 161 files, 2,336 passed, 1 skipped locally
  (the git-checkout test in a cache copy without `.git`); CI run 52030659000 on ebb6edf all green (macOS 2,337
  passed; Linux Node 20/22 2,336 passed + 1 skipped; Windows Node 22 and Node 24 2,332 passed + 5 skipped); the
  Windows Node 24 job, red on b72f152 and 80049d3, is green since ffdb2ce fixed the 413 `read ECONNRESET` flake.

### STATUS.md

- New top entry for round 43 (what was checked, the CI record, the doc fixes, the gates).
- Round-42 QA entry: "Not merged or pushed" → merged in `7d807cd` and pushed, CI run 52030659000 green (8 of 8
  jobs, Windows Node 24 included).
- Round-42 docs entry: noted at its end that its Snapshot numbers were the round-41 tree before the QA merge
  and the Snapshot is now at the round-42 QA merged tree (round-43 entry).
- "Last updated" header: round 43 (`r43/founder-docs-round42`: round-42 QA merged tree numbers, CI green at
  ebb6edf); Before: round 42 docs branch and round-42 QA branch, round 41 QA, then the old history.
- Snapshot Tests: leading value now `ebb6edf`, cache copy in round 43, CI run 52030659000 per OS, all 8 jobs
  green (+2 files / +20 tests over 159 / 2,316); old values kept under "Before:".
- Snapshot Packaging: `ebb6edf`, cache copy in round 43 — 5 files, **727.3 kB packed**, 3.2 MB unpacked, 37
  tools, HTTP from the tarball OK; 80049d3 (725.2 kB) and earlier kept under "Before:".
- Snapshot Environments: leading clause now main `ebb6edf`, round 43 re-ran typecheck, build, demo:build, full
  vitest and check:pack (727.3 kB pass); CI paragraph extended with ffdb2ce (run 52024564811) and ebb6edf (run
  52030659000): all 8 jobs green, per-OS test totals at ebb6edf, last all-green run 52030659000.
- Snapshot Not verified: the Windows CI sentence now says the Node 24 `windows` job was red from b72f152 to
  80049d3 (lock.clock 300 ms fence → 80049d3; http.e2e 413 ECONNRESET → ffdb2ce) and green since run
  52024564811 (ffdb2ce) and run 52030659000 (ebb6edf), Windows Node 22 included.
- Next queue item 10: the red `windows` note now records the ffdb2ce fix and the two green runs.
- Verify it: "all 2,337 tests (2,336 passed + 1 skipped in a cache copy without .git; macOS in CI: all 2,337
  pass)".

### Unchanged

- README.md, docs/ACCURACY.md, docs/ARCHITECTURE.md, docs/DEMO.md, CHANGELOG.md: already in line with the
  merged tree (checked, no stale current-state figures). No code, test, view, workflow or manifest change.

## Gates

On the cache copy `~/.cache/vibe-r13/r43-founder-docs` (worktree rsynced without `node_modules`, `.git`,
`.claude`; the repo's `node_modules` symlinked), Node 24.22.0, npm 11.19.1, `nice -n 19`:

- `npm run typecheck`: **exit 0**, clean (code, backend, frontend).
- `npm run build`: **exit 0** — frontend `dist/app.html` **764.13 kB / 221.67 kB gzip** (764,137 bytes);
  backend `dist/index.js` 2.3 MB; UI bundle copied to `backend/dist/app.html` (764,137 bytes).
- `npm run demo:build`: **exit 0** — app.html 764,137 bytes, host.js 1,395,497 bytes.
- `npx vitest run`: **161 test files passed (161); 2,336 passed, 1 skipped (2,337)**; 24.50 s.
- `npm run check:pack`: **exit 0** — 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`,
  `package.json`), **727.3 kB packed**, 3.2 MB unpacked, no dependencies; `--version` 0.1.0; `/health` 200
  `{"ok":true,"version":"0.1.0"}`; `initialize` founderkit 0.1.0 (protocol 2025-06-18); `tools/list` **37
  tools**; `founder_dashboard` -> "FounderKit: Lumen Labs (sample)"; SIGTERM stopped, exit 0.
- Not run: `demo:check` (86/86 in QA round 42 on this tree; view build unchanged by this docs round; the
  committed `check.mjs` launches channel `chrome`, which is not installed here), `check:git`, `check:dsh`,
  `check:app`, `quickstart-check.mjs`.

## Not done / left

- Docs only: no source, test, view, workflow or manifest change.
- Not merged or pushed.
