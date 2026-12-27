# 2026-12-27, round 44: docs check after the round-43 merges (d93ee65 QA, 9efdd25 docs, 4343b33 coordinator Snapshot)

Branch `r44/founder-docs-round43` (worktree `.claude/worktrees/r44-founder-docs-round43`) from `main` `4343b33`.
Cache copy `~/.cache/vibe-r13/r44-founder-docs` for the gates. Node 24.22.0, npm 11.19.1, `nice -n 19`.
Docs only: no code, test, view, workflow or manifest change.

## What was asked

After the round-43 QA branch (`r43/founder-qa-round42`, `d93ee65`) and docs branch (`r43/founder-docs-round42`,
`9efdd25`) overlapped and the coordinator patched the Snapshot (`4343b33`), check README, docs/ACCURACY.md,
docs/ARCHITECTURE.md, docs/LAUNCH.md, CHANGELOG.md and STATUS.md for duplicated or contradictory statements and
for agreement with the merged build; record CI run 52042854384 on `4343b33`.

## Checked against main 4343b33

- **STATUS.md duplicated entries (merge overlap).** The round-42 QA entry and the round-42 docs entry each
  appeared **twice**: the originals from the QA/docs branches (line 4 "…Not merged or pushed."; line 5) and the
  updated copies the docs round-43 commit added (line 7 "…Merged in `7d807cd` and pushed; CI run 52030659000 on
  `ebb6edf` is green (8 of 8 jobs, Windows Node 24 included)."; line 8 with the Snapshot note). The two old
  copies were removed; the order is now round 43 QA, round 43 docs, round 42 QA (updated), round 42 docs (updated),
  round 41 QA, … — the newest-first convention. No other duplicate or glued entry was found except one
  pre-existing from round 41: the round-41 docs follow-up entry ended
  `[log](logs/2026-12-27-r41-founder-docs-followup.md)` directly followed by
  `**2026-12-27, round 40, branch r40/founder-qa-docs` on the same line; split onto its own line.
- **"Not merged or pushed" on the round-43 entries.** Both round-43 entries still ended so. QA round 43 now
  records "Merged in `d93ee65` and pushed; CI run 52042854384 on `4343b33` is green (8 of 8 jobs, Windows Node 24
  included: macOS 2,343 passed, Linux Node 20/22 2,342 passed + 1 skipped, Windows Node 22 and Windows Node 24
  2,338 passed + 5 skipped)". Docs round 43 now records "Merged in `9efdd25` (on top of the round-43 QA commit
  `d93ee65`)" and that its gates ran on `ebb6edf` before the QA merge.
- **Contradiction on the round-43 build size.** The round-43 QA entry reported `app.html` 764.13 kB / 221.67 kB
  gzip (its log says "Build first … same as main; no frontend code changed"), while the Snapshot (4343b33) and
  the merged build measure **765.35 kB / 222.00 kB gzip**. Cause: `code/src/rounds.ts` (changed by QA round 43)
  is bundled into the view through `@founderkit/core` (`frontend/src/ui/views/captable.ts`), so the QA branch's
  build was the pre-change baseline. The QA entry now says so and points at the merged numbers (app.html 765,355
  bytes, host.js 1,396,758 bytes); `demo:check` there is now "not run in QA round 43 (86/86 on the merged tree in
  the round-43 cache copy)".
- **Round-42 docs entry Snapshot pointer** said "the Snapshot is now at the round-42 QA merged tree (round 43
  entry above)"; now "round-43 QA merged tree (round 43 entries above)".
- **"Last updated" header** said "CI green at ebb6edf, run 52030659000"; now names the round-43 merges
  (d93ee65, 9efdd25, 4343b33) and "CI green at 4343b33, run 52042854384, 8 of 8 jobs; before the round-43 QA
  merge, run 52030659000 at ebb6edf".
- **Snapshot rows vs the merged build.** Verified independently in the cache copy: Build **765.35 kB / 222.00 kB
  gzip**, `frontend/dist/app.html` **765,355** bytes; `demo:build` app.html 765,355 bytes, `host.js`
  **1,396,758** bytes; `check:pack` 5 files, **728.0 kB packed**, 3.2 MB unpacked, 37 tools; the coordinator's
  merged vitest run (4 workers) **161 files, 2,342 passed, 1 skipped (2,343)** (a default-worker run at load 44
  flaked one `lock.litter` timing test, passed alone 16/16), matching the Snapshot's Tests, Build, Packaging and
  Environments rows. Added to the rows: main `4343b33`, CI run 52042854384 per OS, the round-44 re-run in the
  Environments row, and `demo:check` **86/86** (2026-12-27, round-43 merged tree, cache copy).
- **Snapshot / Not verified / Next queue item 10 CI records** updated from "last all-green run 52030659000
  (ebb6edf)" to include run 52042854384 (`4343b33`, round-43 QA merged tree, success, 3m30s, 8 of 8 jobs).
- **README** later-rounds paragraph: the fresh-id parenthetical said "avoiding existing ids, holder and buyer
  names and pro-rata groups"; QA round 43 also makes fresh ids avoid unmatched reference strings
  (`participating`, `seller`, `noteProtections[].id`), as ACCURACY and CHANGELOG say. Added "and reference
  strings". The rest of the round-43 text (fresh ids with the list's prefix, references following the fresh id,
  an orphan `proRataGroup` getting its own name) already matched `code/src/rounds.ts`.
- **docs/ACCURACY.md**: "Last reviewed" has the round-43 line at the top; the Starting point row and the
  "Renamed path ids: secondary buyers and fresh-id collisions" Independent checks bullet (22 tests, 6 added and
  1 corrected, 4,487-table sweep, `group:round-1`, `safe_scenarios` description) match the merged code and
  tests. Unchanged.
- **docs/LAUNCH.md**: publish checklist verify line still had the round-42 numbers (161 files, 2,336 passed;
  CI run 52030659000 on ebb6edf); brought to the round-43 QA merged tree `4343b33` (161 files, 2,342 passed,
  1 skipped locally; CI run 52042854384 — macOS 2,343 passed, Linux Node 20/22 2,342 passed + 1 skipped, Windows
  Node 22 and Node 24 2,338 passed + 5 skipped; Windows Node 24 green since ffdb2ce).
- **docs/ARCHITECTURE.md**: "about 765 kB (222 kB gzipped, 2026-12-27 build)" matches (4343b33). Unchanged.
- **CHANGELOG.md**: QA round-43 entry present and accurate; docs-only rounds carry no entry (unchanged).
- **Docs tests**: none found (`backend/test/ci-workflow.test.ts` reads `.github/workflows/ci.yml` only;
  `infra/quickstart-check.mjs` reads README's quickstart blocks — `--list` gives `npm install`, `npm run build`,
  `npm start -- --http`). No test reads README's prose, STATUS, ACCURACY or CHANGELOG.

## CI record (`gh run list` / `gh run view`, `baytechgenai-max/founderkit`)

`GH_TOKEN=$(gh auth token -u baytechgenai-max)`:

| run | head | started (UTC) | duration | result |
|---|---|---|---|---|
| 52042854384 | 4343b33 (STATUS: Snapshot … round-43 merged build) | 2026-12-27T02:13:17Z | 3m30s | **success — all 8 jobs** |
| 52030659000 | ebb6edf (Docs round 42) | 2026-12-27T00:20:03Z | 2m40s | success — all 8 jobs |

- **52042854384 (4343b33)**: `verify (macos-15-intel)` **2,343 passed** (161 files); `verify (Node 20, ubuntu)`
  and `verify (Node 22, ubuntu)` **2,342 passed + 1 skipped** (2,343); `verify (windows-latest)` (Node 22) and
  `verify (windows, Node 24)` **2,338 passed + 5 skipped** (2,343); `quickstart (README, fresh runner)`,
  `mcp-app-check (ubuntu)`, `pack and HTTP from the tarball (ubuntu, Node 20)` success. Linux lock and store
  tests by name: 43 passed + 1 skipped (44).

## Gates (cache copy `~/.cache/vibe-r13/r44-founder-docs`, Node 24.22.0, npm 11.19.1, nice 19)

- `node infra/quickstart-check.mjs --list`: prints `npm install`, `npm run build`, `npm start -- --http` (README
  quickstart blocks still parse).
- `npm run typecheck`: **exit 0**, clean (code, backend, frontend).
- `npm run build`: **exit 0** — frontend `dist/app.html` **765.35 kB / 222.00 kB gzip** (765,355 bytes);
  backend `dist/index.js` 2.3 MB; UI bundle copied to `backend/dist/app.html` (765,355 bytes).
- `npm run demo:build`: **exit 0** — app.html 765,355 bytes, host.js 1,396,758 bytes.
- `npm run check:pack`: **exit 0** — 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`,
  `package.json`), **728.0 kB packed**, 3.2 MB unpacked, no dependencies; `--version` 0.1.0; `/health` 200
  `{"ok":true,"version":"0.1.0"}`; `tools/list` **37 tools**; `founder_dashboard` → "FounderKit: Lumen Labs
  (sample)"; SIGTERM stopped, exit 0.
- `npx vitest run code/test/rounds.path-refs-qa.test.ts`: **22 passed (22)**.
- `npx vitest run backend/test/server.e2e.test.ts -t "annotates every tool accurately"`: **1 passed, 163 skipped
  (164)**.
- Full vitest not re-run this round (docs only): the coordinator's merged run on this tree is 161 files, 2,342
  passed, 1 skipped (`--maxWorkers=4`); CI run 52042854384 agrees per OS.

## Not done / left

- Docs only: no source, test, view, workflow or manifest change. Not merged or pushed.
- Not verified: a live host run, npm registry, Windows `check:git`.
