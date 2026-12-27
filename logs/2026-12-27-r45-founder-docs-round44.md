# 2026-12-27, round 45: docs check after the round-44 merges (e825935 QA, 1de80a2 docs, 6122eeb STATUS patch, e789c16 HTTP 413 test fix)

Branch `r45/founder-docs-round44` (worktree `.claude/worktrees/r45-founder-docs-round44`) from `main` `e789c16`.
Cache copy `~/.cache/vibe-r13/r45-founder-docs` for the gates. Node 24.22.0, npm 11.19.1, `nice -n 19`.
Docs only: no code, test, view, workflow or manifest change.

## What was asked

Verify README, docs/ACCURACY.md, docs/ARCHITECTURE.md, docs/LAUNCH.md, CHANGELOG.md and STATUS.md after the
round-44 merges; check the coordinator's hand-patched Snapshot rows (Tests, Build, Packaging, Environments) and
the `Before:` chains; check the CI record (run 52052320034 on `6122eeb`, run 52057224513 on `e789c16`) and that
the round-44 behaviour (pay-to-play comparison ids, outcome row matching, generated pro-rata/exercise ids) is
described accurately.

## Checked against main e789c16

- **Snapshot rows (coordinator patch `6122eeb`) vs the merged tree.** Verified independently in the cache copy:
  - Build: frontend `dist/app.html` **766.93 kB / 222.46 kB gzip**, **766,930** bytes; `demo:build` app.html
    766,930 bytes, `host.js` **1,398,388** bytes; backend `dist/index.js` 2.3 MB. Matches.
  - Packaging: `npm run check:pack` — 5 files, **729.2 kB packed**, 3.2 MB unpacked, no dependencies, 37 tools,
    `/health` 200 `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` -> "FounderKit: Lumen Labs (sample)",
    SIGTERM exit 0. Matches.
  - Tests: `npx vitest run --maxWorkers=4` — **161 files, 2,346 passed, 1 skipped (2,347)**, clean. Matches.
  - Environments: `npm run typecheck` clean; `npm run build`, `npm run demo:build`, `npm run check:pack` as
    above; `demo:check` **86/86** (cache copy of `check.mjs` patched to the cached Playwright Chromium
    `executablePath`, run under `/tmp/headless-browser.lock` with `PLAYWRIGHT_CORE` 1.65.2 from a cache copy;
    exit 0). Matches.
  - The `Before:` chains in all four rows (and the Not verified row) were checked: no missing `Before:`, no
    doubled words; each entry's numbers agree with the one before (2,346 -> 2,342 -> 2,336 -> 2,316; 766.93 ->
    765.35 -> 764.13 -> 761.54; 729.2 -> 728.0 -> 725.2; app.html / host.js bytes rise consistently).
- **Round-44 QA entry** still said "Not merged or pushed" and reported the QA branch's pre-change build
  (`app.html` 765.35 kB / 222.00 kB gzip) with `demo:check` not run "(no frontend change)". As in round 43,
  `code/src/rounds.ts` is bundled into the view, so that build was the pre-change baseline. The entry now records
  merged in `e825935` (with the docs commit `1de80a2` on top of it), the merged-tree build (766.93 kB / 222.46 kB gzip, app.html
  766,930, host.js 1,398,388, why), `demo:check` 86/86 on the merged tree, and the CI runs.
- **"Last updated" header** still described round 43 and the round-43 Snapshot; now records round 44 (QA + docs),
  the round-44 merged tree (`e825935`, `1de80a2`, `6122eeb`, `e789c16`), 161 files / 2,346 passed / 1 skipped,
  766.93 kB view, 729.2 kB pack, CI green at `e789c16` (run 52057224513, 8 of 8 jobs), the red run on `6122eeb`,
  and the previous green run 52042854384 at `4343b33`.
- **Snapshot Tests / Environments / Not verified / Next queue item 10 CI history** did not include round 44.
  Updated to: Windows Node 24 green on `ebb6edf` (52030659000) and `4343b33` (52042854384); red once on `6122eeb`
  (52052320034, the `windows` Node 24 job only, `backend/test/http.e2e.test.ts`'s 5 MB body 413 test,
  `Error: read ECONNRESET`, 1 failed / 2,341 passed / 5 skipped, the other 7 jobs green, Windows Node 22
  included; 3m46s); fixed in `e789c16`; green on run 52057224513 (`e789c16`, success, 4m13s, 8 of 8 jobs:
  macOS 2,347 passed, Linux Node 20/22 2,346 passed + 1 skipped, Windows Node 22 and Windows Node 24 2,342
  passed + 5 skipped, `http.e2e.test.ts` 17 tests). "Last all-green run on main" is now 52057224513 (`e789c16`).
  The Tests and Environments first entries now name the round-44 merged tree `e789c16`.
- **docs/ARCHITECTURE.md** was stale: "about 765 kB (222 kB gzipped, 2026-12-27 build)" -> **767 kB** (222 kB
  gzipped; app.html 766,930 bytes).
- **docs/LAUNCH.md** publish checklist verify line still had the round-43 QA merged tree (`4343b33`, 2,342
  passed, run 52042854384); brought to the round-44 merged tree `e789c16` (2,346 passed, 1 skipped locally;
  CI run 52057224513 all green, 8 of 8 jobs with per-OS counts; Windows Node 24 green on ebb6edf/4343b33, red
  once on 6122eeb on the 413 test's `read ECONNRESET`, fixed in e789c16).
- **README / docs/ACCURACY.md round-44 behaviour.** ACCURACY's "Last reviewed" round-44 line and its
  "Comparison-run ids, outcome row matching and generated pro-rata ids" bullet (26 tests, 4 added, 3 fail on the
  round-43 code, 20,000-table sweep, 565 `round_forecast` comparisons, targeted probes) match `code/src/rounds.ts`
  (reserve ids before stripping `payToPlay`; `outcomeRow` by id and name else the one row of that name; `taken`
  includes the priced round's `pro-rata:<group>` takes and exercised grants' `option:exercise:<grant>` ids before
  secondary buyers) and the new tests (`code/test/rounds.path-refs-qa.test.ts` 26 tests). README's later-rounds
  paragraph had the behaviour but simplified the comparison to "keeps the same row ids and matches each outcome
  row by name"; tightened to "reserves the same fresh ids and matches each outcome row by id and name, else by
  its unique name, when a carried pro-rata id changes", matching ACCURACY and the code (the final generated
  pro-rata ids may still differ between the runs). The secondary-sale id text (`pro-rata:<group>`,
  `option:exercise:<grant>`, `pro-rata:gA` bumped) matches the code.
- **CHANGELOG.md**: "QA round 44 fixes" entry present and accurate; docs-only rounds carry no entry (unchanged).
- **Docs tests**: none found (`backend/test/ci-workflow.test.ts` reads `.github/workflows/ci.yml` only;
  `infra/quickstart-check.mjs --list` reads README's quickstart blocks — `npm install`, `npm run build`,
  `npm start -- --http`). No test reads README's prose, STATUS, ACCURACY or CHANGELOG.

## CI record (`gh run list` / `gh run view`, `baytechgenai-max/founderkit`, token from `gh auth token -u baytechgenai-max`)

| run | head | started (UTC) | duration | result |
|---|---|---|---|---|
| 52057224513 | e789c16 (CI: the 413 test sends just past the cap and stops) | 2026-12-27T04:32:14Z | 4m13s | **success — all 8 jobs** |
| 52052320034 | 6122eeb (STATUS: round-44 merged Snapshot numbers) | 2026-12-27T03:44:12Z | 3m46s | failure — 7 of 8 jobs; `verify (windows, Node 24)` failed |
| 52042854384 | 4343b33 (round-43 merged tree) | 2026-12-27T02:13:17Z | 3m30s | success — all 8 jobs |
| 52030659000 | ebb6edf (round-42 QA merged tree) | 2026-12-27T00:20:03Z | 2m40s | success — all 8 jobs |

- **52052320034 (6122eeb)**: `verify (windows, Node 24)` failed "Run npm test" — `backend/test/http.e2e.test.ts`
  (17 tests) 1 failed: "answers bad JSON with 400 -32700, a missing Content-Type with 415 and a 5 MB body with
  413", `Error: read ECONNRESET`; 161 files (160 passed), **1 failed | 2,341 passed | 5 skipped (2,347)**. The
  other 7 jobs passed: macOS 2,347 passed; Linux Node 20/22 2,346 passed + 1 skipped; Windows Node 22
  (`windows-latest`) 2,342 passed + 5 skipped; quickstart, mcp-app-check and pack green.
- **52057224513 (e789c16)**: all 8 jobs success — `verify (macos-15-intel)` **2,347 passed**; `verify (Node 20,
  ubuntu)` and `verify (Node 22, ubuntu)` **2,346 passed + 1 skipped** (43 passed + 1 skipped in the Linux lock
  and store tests); `verify (windows-latest)` (Node 22) and `verify (windows, Node 24)` **2,342 passed + 5
  skipped**, `http.e2e.test.ts` green (17 tests, 4,430 ms); quickstart, mcp-app-check and pack green.

## Gates (cache copy `~/.cache/vibe-r13/r45-founder-docs`, Node 24.22.0, npm 11.19.1, nice 19)

- `node infra/quickstart-check.mjs --list`: `npm install`, `npm run build`, `[server] npm start -- --http`.
- `npm run typecheck`: **exit 0**, clean (code, backend, frontend).
- `npm run build`: **exit 0** — frontend `dist/app.html` **766.93 kB / 222.46 kB gzip** (766,930 bytes);
  backend `dist/index.js` 2.3 MB; UI bundle copied to `backend/dist/app.html` (766,930 bytes).
- `npm run demo:build`: **exit 0** — app.html 766,930 bytes, host.js 1,398,388 bytes.
- `npm run check:pack`: **exit 0** — 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`,
  `package.json`), **729.2 kB packed**, 3.2 MB unpacked, no dependencies; `--version` 0.1.0; `/health` 200;
  `tools/list` **37 tools**; `founder_dashboard` -> "FounderKit: Lumen Labs (sample)"; SIGTERM exit 0.
- `npx vitest run --maxWorkers=4`: **161 files, 2,346 passed, 1 skipped (2,347)**, 27.6 s, clean.
- `demo:check` (patched cache copy of `check.mjs` to the cached Playwright Chromium, `PLAYWRIGHT_CORE` 1.65.2,
  `lockf -t 0 /tmp/headless-browser.lock`): **86 passed, 0 failed**, exit 0. The committed `check.mjs` still
  launches channel `chrome`.

## Not done / left

- Docs only: no source, test, view, workflow or manifest change. Not merged or pushed.
- Not verified: a live host run, npm registry, Windows `check:git`.
- Pre-existing, unchanged: the `finalWithoutPayToPlay` generated `pro-rata:` ids can differ from `final`'s when
  pay-to-play changes which takes exist (row names and values agree); the two lock test files flake under heavy
  load.
