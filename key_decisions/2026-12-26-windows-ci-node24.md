# Decision: Windows CI gets its own job on Node 24; Windows file replaces retry

Date: 2026-12-26 (round 39). Branch `r39/founder-windows-ci`.

## Context

- Windows was already in CI through the `os` job's matrix on Node 22 (added 2026-12-20, kept by
  round 32), and passed on 2026-12-23 (run 51335522006's Windows leg; `npm ci` + `npm run verify`).
  STATUS.md's "Next queue" item 10 still listed Windows as unverified, and nothing ran Windows on
  Node 24, the Node the release workflow (`.github/workflows/release.yml`) and the dev machines use.
  The sibling repos' `windows-latest` jobs (DeepSeek Harness plugin; Baton's git-install matrix) run
  Node 24.
- Audit of the Windows-sensitive code (path separators, shell quoting, home dir, signals, file
  locks): paths go through `node:path` or the platform path module, `setup` quotes for cmd/PowerShell
  and launches npx through `cmd /c` on Windows, `homeDir` reads `USERPROFILE`, the store's lock
  creation treats EPERM/EACCES/EBUSY as contention and its save rename retries those codes for up to
  10 s. Two gaps were left:
  - `setup --write`'s `writeAtomic` renamed its temp file over the host's config with one
    `fs.renameSync`; on Windows a watching editor (VS Code on `.vscode/mcp.json`), antivirus or the
    indexer holding the file open makes that fail with EPERM/EACCES/EBUSY.
  - `store.ts`'s `keepCorrupt` moved an unparseable workspace aside with a single `fs.rename`, so a
    reader holding the corrupt file open on Windows reported it as "the folder is not writable".
  - `infra/git-install-check.mjs` picked `npm.cmd`/`npx.cmd` on Windows but listed installed files
    with POSIX `find` (Windows has no such tool) and expected only the POSIX `codex ... -- npx ...`
    line, not the `cmd /c npx ... serve` line `setup` prints on Windows.

## Decision

- Add a dedicated `windows` job in `.github/workflows/ci.yml`: `windows-latest`, Node 24, `npm ci`,
  then `npm run typecheck`, `npm run build`, `npm test` and `npm run demo:build` as separate steps
  (the whole `verify` gate, one step per gate so a Windows failure is easy to read), `timeout-minutes:
  20`, no `continue-on-error`. The `os` matrix stays as it is, so Windows is covered on Node 22 and
  Node 24 and macOS keeps its Intel runner on Node 22.
- `renameSyncReplacing` in `backend/src/setup-write.ts` retries EPERM/EACCES/EBUSY on Windows for up
  to 10 s (10, 20, 40, ... ms backoff) with a blocking `Atomics.wait` sleep, exactly matching the
  save's `renameReplacing`; `writeAtomic` uses it. `keepCorrupt` uses `renameReplacing`.
  `renameReplacing` now takes injectable hooks (rename, sleep, clock, retry window) so the retry
  logic is tested on any OS.
- `infra/git-install-check.mjs` walks the installed folder in JS (`filesUnder`) instead of calling
  `find`, parses double-quoted words too, and accepts the Windows printed line.
- `backend/test/ci-workflow.test.ts` gains two tests for the `windows` job; new
  `backend/test/windows-portability.test.ts` covers both retry helpers, the non-Windows plain
  rename, a non-contention code, the give-up window, the real-fs replace and `homeDir` on win32.

## Considered and left out

- **Replacing the `os` matrix's Windows entry with the new job**: keeps Node 22 Windows coverage
  that passed on 2026-12-23; public-repo Actions are free, and the two jobs run in parallel.
- **Running `npm run verify` as one step in the new job**: it is the same set of commands, but
  separate steps show each gate's time and failure in the log; the workflow test holds the set equal
  to `scripts.verify`.
- **Adding `check:git` (the npx-from-git install) to the Windows job**: it needs network and a full
  cold install; it is not in CI on any OS. Its Windows path is fixed here but unrun.
- **Changing signal handling**: the HTTP server listens for SIGINT and SIGTERM; Ctrl+C on Windows
  delivers SIGINT and `child.kill()` terminates the test servers there, so nothing was needed.
