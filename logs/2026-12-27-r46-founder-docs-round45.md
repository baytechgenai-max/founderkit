# 2026-12-27, round 46: docs check after the round-45 merges (08e9403 QA, a106930 docs round 44, 5716af4 coordinator STATUS patch)

Branch `r46/founder-docs-round45` (worktree `.claude/worktrees/r46-fk-docs-round45`) from `main` `5716af4`.
Cache copy `~/.cache/vibe-r13/r46-fk-docs` for the gates. Node 24.22.0, npm 11.19.1, `nice -n 19`.
Docs only: no code, test, view, workflow or manifest change.

## What was asked

Verify the round-45 merged tree and the numbers now in STATUS.md, docs/ARCHITECTURE.md, docs/LAUNCH.md, README.md,
CHANGELOG.md and docs/ACCURACY.md after the round-45 merges; check the coordinator's STATUS build numbers (`5716af4`,
itself the commit named in the Snapshot); check the CI record; check internal consistency (monotonic test counts and
build sizes, commit shas exist, log links exist).

## Checked against main 5716af4 (and the round-44 base e789c16)

- **Snapshot rows (coordinator patch `5716af4`) vs the merged tree.** Verified independently in the cache copy
  (`git archive 5716af4`, `node_modules` and `frontend/node_modules` symlinked to the main checkout, whose `code/`
  is the same tree):
  - Build: frontend `dist/app.html` **767.69 kB / 222.77 kB gzip**, **767,692** bytes; `demo:build` app.html
    767,692 bytes, `host.js` **1,399,186** bytes; backend `dist/index.js` 2.3 MB. Matches.
  - Packaging: `npm run check:pack` — 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`,
    `package.json`), **729.9 kB packed**, 3.2 MB unpacked, no dependencies, 37 tools, `/health` 200
    `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` -> "FounderKit: Lumen Labs (sample)", SIGTERM exit 0.
    Matches.
  - Tests: `npx vitest run --maxWorkers=4` — **161 files, 2,352 passed, 1 skipped (2,353)**, clean, 23.67 s.
    Matches. `code/test/rounds.path-refs-qa.test.ts` alone: 32 passed.
  - Environments: `npm run typecheck` clean; `npm run build`, `npm run demo:build`, `npm run check:pack` as
    above; `demo:check` **86 passed, 0 failed** (cache copy of `check.mjs` patched to the cached Playwright Chromium
    `executablePath`, run under `lockf -t 0 /tmp/headless-browser.lock` with `PLAYWRIGHT_CORE` from
    `~/.cache/vibe-r18/check/node_modules/playwright-core`; exit 0). Matches.
- **"the round-44 base `e789c16` builds the same 767,692 bytes" (Snapshot Build row) was wrong.** Rebuilt `e789c16`
  the same way — `git archive e789c16` in its own cache copy with `node_modules/@founderkit/core -> ../../code`
  resolving to *its own* `code/` (a plain `node_modules` symlink to the main checkout resolves `../../code` to
  main's `code/`, which is how a `5716af4` build gets its own tree but an `e789c16` build does not): `e789c16`
  gives **766.93 kB / 222.46 kB gzip** (766,930 bytes) and `host.js` **1,398,388** bytes — the same numbers the
  round-45 QA and docs branches reported, and what `~/.cache/vibe-r13/r45-founder-qa/frontend/dist/app.html` and
  `~/.cache/vibe-r13/r45-founder-docs/frontend/dist/app.html` hold. So the +762 bytes (and +798 in `host.js`) come
  from the round-45 `rounds.ts` change in `08e9403` (`rounds.ts` is bundled into the view), not from the
  coordinator's cache setup. The Build row, the round-45 QA entry, the Last updated line and the new entry above it
  now say this.
- **Round-45 QA entry** still said "Not merged or pushed" and reported the QA branch's pre-change build
  (766.93 kB / 222.46 kB gzip, `host.js` 1,398,388, `demo:check` not run). Now records merged in `08e9403` (with
  the docs commit `a106930` and the coordinator STATUS build numbers `5716af4` on top), the merged-tree build,
  `host.js` 1,399,186, `demo:check` 86/86 on the merged tree and CI run 52065496827.
- **Last updated header** named only CI at `e789c16` (run 52057224513). Now records the round-45 merged tree's CI
  run 52065496827 (`5716af4`, success, 5m41s, 8 of 8 jobs) and the `e789c16` 766,930-byte build.
- **Snapshot Tests row** led with the round-45 QA branch cache copy on `e789c16`; now leads with the round-45 merged
  tree `5716af4` (cache copy, 161 files / 2,352 passed / 1 skipped) and adds the run's per-OS counts: macOS
  2,353 passed; Linux Node 20/22 2,352 passed + 1 skipped; Windows Node 22 and Windows Node 24 2,348 passed +
  5 skipped.
- **Snapshot Environments row** CI history stopped at run 52042854384 (`4343b33`) and said "last all-green run on
  main is 52042854384"; now lists run 52057224513 (`e789c16`, 4m13s) and run 52065496827 (`5716af4`, 5m41s) and
  says the last all-green run on main is 52065496827.
- **Snapshot Not verified row and Next queue item 10** CI history now include run 52065496827 (`5716af4`).
- **docs/LAUNCH.md** publish checklist verify line still had the round-44 merged tree (`e789c16`, 2,346 passed,
  run 52057224513); now the round-45 merged tree `5716af4` (161 files, 2,352 passed, 1 skipped locally; run
  52065496827 all green with per-OS counts) and the run before it.
- **docs/ARCHITECTURE.md** already said "about 768 kB (223 kB gzipped, 2026-12-27 build; `app.html` 767,692
  bytes)" — matches.
- **docs/ACCURACY.md, README.md, CHANGELOG.md** round-45 text matches `code/src/rounds.ts` and the QA log
  (`logs/2026-12-27-r45-founder-qa-round44.md`): seller follows holder and earlier-sale renames; grant pinned to
  the sent id (`grant:round-1`); carried pro-rata purchase found by its creation take; `rounds.path-refs-qa.test.ts`
  32 tests. No change.
- **Consistency checks**: Tests history is monotonic (2,352 > 2,346 > 2,342 > 2,336 > 2,316 > 2,299 > 2,263 > 2,051 >
  713...); Build sizes monotonic (767.69 > 766.93 > 765.35 > 764.13 > 761.54 > 760.66 > 741.75 > 734.92 > 463.16 ...
  > 332.64 kB); Packaging (729.9 > 729.2 > 728.0 > 725.2 > 724.5 > 717.2 > 706.0 > 402.1 kB); commits `08e9403`,
  `a106930`, `5716af4`, `e789c16`, `e825935`, `1de80a2`, `6122eeb`, `4343b33`, `ebb6edf`, `d93ee65`, `9efdd25`,
  `80049d3`, `ffdb2ce`, `4f017b7` all `git cat-file -t` -> commit; every relative link in STATUS.md, README.md,
  docs/LAUNCH.md, docs/ARCHITECTURE.md, docs/ACCURACY.md, CHANGELOG.md and docs/DEMO.md resolves to a file
  (docs/ARCHITECTURE.md's `../key_decisions/...` link resolves from `docs/`). `Before:` chains readable, no doubled
  words.
- **Docs tests**: none read README prose, STATUS, ACCURACY or CHANGELOG (unchanged from round 45).

## CI record (`gh run list` / `gh run view`, `baytechgenai-max/founderkit`, token from `gh auth token -u baytechgenai-max`)

| run | head | started (UTC) | duration | result |
|---|---|---|---|---|
| 52065496827 | 5716af4 (STATUS: round-45 merged build measured 767.69 kB ...) | 2026-12-27T05:54:50Z | 5m41s | **success — all 8 jobs** |
| 52057224513 | e789c16 (CI: the 413 test sends just past the cap and stops) | 2026-12-27T04:32:14Z | 4m13s | success — all 8 jobs |
| 52052320034 | 6122eeb (STATUS: round-44 merged Snapshot numbers) | 2026-12-27T03:44:12Z | 3m46s | failure — `verify (windows, Node 24)` only |

- **52065496827 (5716af4)**: all 8 jobs success — `verify (macos-15-intel)` Tests **2,353 passed (2,353)**;
  `verify (Node 20, ubuntu)` and `verify (Node 22, ubuntu)` **2,352 passed | 1 skipped (2,353)** (lock and store
  tests 43 passed | 1 skipped (44)); `verify (windows-latest)` (Node 22) and `verify (windows, Node 24)` **2,348
  passed | 5 skipped (2,353)**; `http.e2e.test.ts` 17 tests green on all five; quickstart, `mcp-app-check` and
  `pack and HTTP from the tarball` green.

## Gates (cache copy `~/.cache/vibe-r13/r46-fk-docs`, Node 24.22.0, npm 11.19.1, nice 19)

- `npm run typecheck`: exit 0, clean (code, backend, frontend).
- `npm run build`: exit 0 — frontend `dist/app.html` **767.69 kB / 222.77 kB gzip** (767,692 bytes); backend
  `dist/index.js` 2.3 MB; UI bundle copied to `backend/dist/app.html` (767,692 bytes).
- `npm run demo:build`: exit 0 — app.html 767,692 bytes, host.js 1,399,186 bytes.
- `npm run check:pack`: exit 0 — 5 files, **729.9 kB packed**, 3.2 MB unpacked, 37 tools, `/health` 200,
  `founder_dashboard` over HTTP, SIGTERM exit 0.
- `npx vitest run --maxWorkers=4`: **161 files, 2,352 passed, 1 skipped (2,353)**, 23.67 s, clean.
- `demo:check` (patched cache copy of `check.mjs` to the cached Playwright Chromium, `PLAYWRIGHT_CORE`, `lockf -t 0
  /tmp/headless-browser.lock`): **86 passed, 0 failed**, exit 0. The committed `check.mjs` still launches channel
  `chrome`.
- Rebuild of `e789c16` in `~/.cache/vibe-r13/r46-fk-e789` (own `node_modules` with `@founderkit/core -> ../../code`):
  `dist/app.html` **766.93 kB / 222.46 kB gzip** (766,930 bytes), `demo:build` app.html 766,930, host.js 1,398,388.

## Not done / left

- Docs only: no source, test, view, workflow or manifest change. Not merged or pushed.
- Not verified: a live host run, npm registry, Windows `check:git`.
