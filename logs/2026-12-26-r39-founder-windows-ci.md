# 2026-12-26, round 39: a Windows CI job on Node 24, and the Windows file-lock gaps it led to

Branch `r39/founder-windows-ci` (worktree `.claude/worktrees/founder-windows-ci`) from `main` `f5e7890`.

## What was asked

STATUS.md "Next queue" item 10 said Windows was still unverified. Add a Windows job to `.github/workflows`
(mirroring the existing CI and the sibling repos' `windows-latest` jobs with Node 24) running typecheck + `npm test`
(and build if cheap); inspect the code for obvious Windows non-portability (path separators, shell command strings,
home dir, signals, file locks) and fix what is clearly wrong with tests. Windows cannot be run here: be careful the
job is correct, and note what stays unverified until the job runs.

## What was found first

- **CI already had a Windows job**, in the `os` matrix on Node 22 (`3f84a79`, 2026-12-20; kept by round 32's
  `macos-15-intel` change), running `npm ci` + `npm run verify`. The round 32 log records that the Windows leg
  passed on 2026-12-23 (run 51348614770's other jobs: "ubuntu Node 20/22, Windows, quick-start, app-check were
  assigned runners and passed", head 17563b2). `ci.yml` was identical in the worktree and the main checkout.
  What did not exist: a Windows job on **Node 24**, the Node `release.yml` and the dev machines use (and the one
  the sibling repos' `windows-latest` jobs use: DeepSeek Harness plugin's `windows` job; Baton's git-install
  matrix). STATUS.md's Next queue item 10, "Environments" and "Not verified" were stale about the Node 22 leg.
- **The Windows audit of the code** (`path`, shell quoting, home dir, signals, locks):
  - Path separators: `node:path` / the platform path module everywhere; `setup` uses `path.win32` for Windows
    config paths, `npx` cache parsing and PATH splitting (`;` vs `:`); `web-demo/serve.mjs` resolves static files
    with `path.sep`; `code/src/zip.ts` uses `/` (ZIP's own separator); tests build expected paths with `path.join`.
    `frontend/vite.config.ts`'s tree-shake regex uses `/` on module ids, which Vite normalizes to `/` on Windows.
  - Shell command strings: `setup` prints `cmd /c npx -y <spec> serve` on Windows (`.cmd` shims cannot be spawned
    without a shell), quotes arguments for cmd/PowerShell, and escapes Crush's Bash word; `infra/prepare.mjs`
    runs `npm.cmd` with `shell: true`; `package.json` scripts join commands with `&&` (cmd and POSIX both accept it).
  - Home dir: the store uses `os.homedir()` (`USERPROFILE` on Windows); `setup`'s `homeDir` reads `USERPROFILE` on
    win32 and `HOME` elsewhere; the tests set both.
  - Signals: `backend/src/index.ts` listens for SIGINT and SIGTERM; Ctrl+C on Windows sends SIGINT, and
    `child.kill()` in the e2e tests terminates the server there (Node ignores the signal name on Windows). No test
    asserts a graceful SIGTERM shutdown.
  - File locks: the store's lock creation already treated Windows EPERM/EACCES/EBUSY as contention (`c4547e6`) and
    the workspace save's rename already retried those codes (`fdb2fc7`, `a2c9032`).
  - **Two gaps, fixed**:
    1. `setup --write`'s `writeAtomic` replaced the host's config with one `fs.renameSync`. On Windows a watching
       editor (VS Code on `.vscode/mcp.json`), antivirus scan or the indexer holding the file open makes that fail
       with EPERM/EACCES/EBUSY, exactly the case the store retries.
    2. `store.ts`'s `keepCorrupt` moved an unparseable workspace aside with a single `fs.rename` (not the retry),
       so a reader holding the corrupt file open on Windows would report "the folder is not writable".
  - **`infra/git-install-check.mjs`** (not in CI on any OS; `npm run check:git`) already chose `npm.cmd`/`npx.cmd`
    on Windows but listed installed files with POSIX `find` (Windows has no such tool) and expected only the POSIX
    `codex ... -- npx ...` line, not the `cmd /c npx ... serve` line `setup` prints on Windows.

## What landed

- **`.github/workflows/ci.yml`**: new `windows` job — `windows-latest`, `actions/setup-node@v4` with
  `node-version: 24` and `cache: npm`, `timeout-minutes: 20`, no `continue-on-error`, steps `npm ci`,
  `npm run typecheck`, `npm run build`, `npm test`, `npm run demo:build` (the whole `verify` gate, one gate per
  step for a clear log). The `os` matrix is unchanged (`macos-15-intel` + `windows-latest` on Node 22, `npm run
  verify`), so Windows runs on Node 22 and Node 24. `actionlint` and `yaml.safe_load` both accept the file (5 jobs:
  `verify`, `quickstart`, `os`, `windows`, `app-check`).
- **`backend/test/ci-workflow.test.ts`** (+2 tests, 6 total): the `windows` job is a single job on `windows-latest`
  with Node 24 and `npm ci` (no matrix); its `run` steps are exactly `npm ci`, `npm run typecheck`, `npm run build`,
  `npm test`, `npm run demo:build`, the same set as `scripts.verify`, with no `continue-on-error` and a 20-minute
  ceiling.
- **`backend/src/setup-write.ts`**: `renameSyncReplacing(from, to, hooks)` — `fs.renameSync` retried on Windows
  for EPERM/EACCES/EBUSY, 10, 20, 40, ... ms backoff up to 10 s (matching the store's `renameReplacing`), with a
  blocking `Atomics.wait` sleep; injectable rename/sleep/clock/retry window for tests. `writeAtomic` uses it.
- **`backend/src/store.ts`**: `renameReplacing` now takes injectable hooks (rename, sleep, clock, retry window);
  `keepCorrupt` uses `renameReplacing`.
- **`infra/git-install-check.mjs`**: `filesUnder()` walks the installed folder in JS instead of calling `find`;
  `shellWords` also parses double-quoted words; the printed-line check accepts `cmd /c npx -y <spec> serve` on
  Windows (`node --check` clean). Not run on Windows or with network here.
- **`backend/test/windows-portability.test.ts`** (new, 10 tests): `renameReplacing` and `renameSyncReplacing` on
  win32 retry EPERM/EACCES/EBUSY with backoff and succeed; on linux/darwin they do not retry; ENOENT is not
  retried; both give up after the retry window and report the last error; `renameSyncReplacing` with the real fs
  replaces an existing file; `homeDir` reads `USERPROFILE` on win32 and `HOME` elsewhere, falling back to
  `os.homedir()`.
- **Docs**: `README.md` (Development checklist: Windows Node 22 in the `os` matrix and Node 24 in `windows`),
  `CHANGELOG.md`, `STATUS.md` (top line, Environments row, Not verified row, Next queue item 10),
  `key_decisions/2026-12-26-windows-ci-node24.md`, this log.

## Tests

- `npm run verify` from the cache copy (`~/.cache/vibe-r13/r39-founder-windows-ci`, rsync of the worktree with
  the main checkout's `node_modules`; Node 24.22.0; through the shared queue, one pause at load 129 resumed at 98):
  **exit 0**.
  - `npm run typecheck` (code, backend, frontend): clean, exit 0.
  - `npm test` (vitest 4.1.12): **143 files passed (143), 2064 tests passed (2064)**, 254.39 s. 12 of the 2064
    are new: 2 in `backend/test/ci-workflow.test.ts` and 10 in `backend/test/windows-portability.test.ts`; the
    rest were already on main. No test skipped in the summary.
  - `npm run build`: view `frontend/dist/app.html` **734.92 kB / 213.51 kB gzip** (vite 8.4.1, 558 ms);
    `backend/dist/index.js` 2.3 MB (93 ms), UI bundle copied to `backend/dist/app.html`.
  - `npm run demo:build`: wrote 6 files to `infra/web-demo/dist` (`index.html` 9527 B, `demo.css` 6613,
    `favicon.svg` 174, `host.js` 1370736, `app.html` 734920, `_headers` 433); leak scan clean.
- `actionlint .github/workflows/ci.yml`: exit 0. `yaml.safe_load`: 5 jobs (`verify`, `quickstart`, `os`,
  `windows`, `app-check`); `jobs.windows` as above.
- Single-file runs on the touched areas: `ci-workflow.test.ts` + `windows-portability.test.ts` +
  `install.test.ts` 21/21; `setup.test.ts` + `store.test.ts` 186/186; `store.fuzz.test.ts` +
  `lock.clock.test.ts` 11/11; `server.e2e.test.ts` + `http.e2e.test.ts` + `readonly.test.ts` 178/178.
- An earlier queued `npm run verify` during a load spike (load 120–160, two long queue pauses) failed 20
  CPU-heavy seeded/property tests with vitest's 600 s `Test timed out in 600000ms`, none with an assertion
  failure (the whole process group was SIGSTOPped while paused); the run above had no failures.

## What remains unverified until the job runs

- **The `windows` job itself has not run on GitHub** (nothing is pushed from this branch; the lead merges and
  pushes). Everything in it mirrors the Node 22 Windows leg that passed on 2026-12-23 (`npm ci` + `npm run verify`)
  and the sibling repos' Node 24 Windows jobs (`actions/setup-node@v4`, `node-version: 24`), and `package-lock.json`
  carries the `win32-x64` binaries for esbuild, rolldown, lightningcss and typescript; but its first run on Node 24
  on `windows-latest` is the real check. The render-budget test (`frontend/test/perf.test.ts`) already switches to
  wall-clock time on Windows's coarse CPU clock and passed on Node 22 Windows with the tighter budgets (10/25 ms
  before 2026-12-24), so it should hold.
- **The Windows-only branches of the new retry code** (`renameSyncReplacing` and `renameReplacing` taking
  EPERM/EACCES/EBUSY from the real OS, `keepCorrupt` retrying, `writeAtomic` retrying over a file another process
  holds open) are covered only through injected fakes and the real-fs happy path here; the job exercises the
  Windows defaults (and `backend/test/windows-portability.test.ts` runs on Windows, where `process.platform` is
  `win32` and the real-fs rename takes the plain path when nothing holds the file).
- **`npm run check:git` on Windows** (`infra/git-install-check.mjs`): needs network and a cold npx-from-git
  install; not run here on any OS, and not in CI.
- A founder's own spreadsheet (unchanged from Next queue item 10).
