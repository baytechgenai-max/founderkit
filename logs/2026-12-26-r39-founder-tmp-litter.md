# 2026-12-26, round 39: save lock temp cleanup and tighter fence

Branch `r39/founder-tmp-litter` (worktree `.claude/worktrees/founder-tmp-litter`) from `main` `f5e7890`.

## What was asked

STATUS "Next queue" item 11 leftovers, lock side: a crashed holder's `.tmp` file was never cleaned up (litter,
no data loss), and the lock fence was a check before the rename, not atomic. Add cleanup of stale `.tmp` files
(safe: only when clearly abandoned, per the lock design) with tests; improve the fence if it can be done safely,
otherwise document why. No unrelated tools.

## What landed

### Temp cleanup (`backend/src/store.ts`)

- **Temp name records the boot**: a save now writes `workspace.json.<pid>.<machine>-<id>.tmp` through
  `saveTempFile(file, pid, machine, id)`, where `machine` is `lockMachine()` with `:` replaced by `-`
  (`boot-1734...` or `linux-<16 hex>`; fine on Windows). The lock already records the same value; a pid means
  nothing without the boot that wrote it.
- **`Store.cleanLeftoverTemps()`** runs under the lock, right after it is acquired and before this save writes its
  own temp file (so no live holder of this lock is writing one), and is best effort (a failed listing or removal
  never fails the save). It only looks at regular files whose name parses as a save temp file (the new format, or
  the older `<pid>.<8 hex>.tmp` without a boot); everything else in the folder is left alone. A file is removed
  only when clearly abandoned:
  - the name records a boot that `sameBoot` says is this one, and that pid no longer runs (`process.kill(pid, 0)`
    is ESRCH); or
  - its file time is older than `tmpStaleMs` (new `LockTiming.tmpStaleMs`, default `LOCK_TMP_STALE_MS` = 10 min):
    a save keeps its temp file for milliseconds (write, fence, rename), so a temp file untouched for ten minutes
    belongs to a hung or dead writer, another machine, or an older version whose name had no boot.
- A fresh temp file of a live process is kept (a slow holder whose lock was taken over may still be mid-write; its
  own fence or rename then fails and its `catch` removes the file). A pid from another boot is not trusted until
  the age rule; the age rule reads the file time, which a network drive stamps with its own clock: ahead leaves
  litter longer, behind can remove a temp file of a save stuck for minutes (that save's rename fails with an
  error, it writes nothing). Reads (`load()`) never clean anything.
- `setup-write.ts` has its own `writeAtomic` temp (`<file>.founderkit-<pid>.tmp`) for host config files; that is a
  one-off setup CLI, not the workspace lock, so it is left unchanged.

### Fence

- **Still not atomic, and cannot be in Node core**: `fs.rename` (POSIX `rename(2)`, Win32 `MoveFileEx`) is
  unconditional; there is no compare-and-swap rename in Node's `fs`, no `renameat2(RENAME_EXCHANGE/NOREPLACE)`
  binding, no `flock`/`fcntl` lock, and adding a native dependency was not warranted for a last-millisecond
  window. Any userspace "check lock, then rename" has a window between the two calls; a second lock file or a
  fence file has the same window plus new failure modes.
- **What was improved, safely**:
  - The fence now refuses to start a rename when the save's own lock is within `margin = min(250 ms, staleMs/10)`
    of the stale time (`fence()` in `locked()`), even if the token is still ours. A waiter may only take a lock
    over once it is older than the stale time, so a rename that starts at least `margin` earlier cannot be
    overtaken by a takeover. Before, a holder that was taken over between its check and its rename (or whose lock
    was already stale and not yet taken) could still write. A save still succeeds after half the stale time (it
    re-reads its token, as before); only the last 250 ms before 10 s is refused, with the existing `LockLost`
    error. The remaining window is a scheduling pause longer than the margin between the fence's read and the
    rename call.
  - The lock is now checked *before* an unreadable `workspace.json` is moved aside (`keepCorrupt`), as well as
    just before the rename. Before, a stale holder that had read a corrupt file could move a newer good
    workspace (written by the takeover holder) to a `.corrupt-*` backup before its fence refused the write;
    now that save is refused before anything is moved. `keepCorrupt` runs only inside the save's fenced callback
    (so a failed temp write no longer moves the corrupt file first).
- `stillHeld()` keeps its shortcut for release: in `finally` the lock is removed whenever the token is still
  ours, even past the stale time.

### Tests (`backend/test/lock.litter.test.ts`, 12 tests)

- Litter: a same-boot dead-pid temp is removed by the next save (workspace kept); removed in the same save that
  takes over a dead lock; a fresh live-pid temp is kept; an old temp (mtime > `tmpStaleMs`) is removed even with a
  live pid; a foreign-boot temp and an old-format (no boot) temp are kept fresh and removed old; every lookalike
  (`notes.tmp`, `workspace.json.tmp`, wrong pid / boot / id forms, directories) is left alone even when old; a
  cleanup failure (readdir spy) never fails the save; `load()` deletes nothing.
- Fence: a save whose lock reached the stale time is refused (`LockLost`) even when nobody took it over, leaves
  no temp or lock and the next save works; a slow save past half the stale time but clear of it still succeeds; a
  stale holder on a corrupt file no longer moves a newer save to a backup.
- Confirmed on the old `store.ts` (with `saveTempFile` added only so the file imports): 8 of the 12 fail (the 4
  that pass are the safe-keep cases).

## Gates

Cache copy `~/.cache/vibe-r13/r39-founder-tmp-litter`, Node 24.22, shared heavy queue (load 100–270, job
paused/resumed several times):

- `npm run typecheck` (all three packages): clean.
- Targeted: `lock.litter.test.ts` 12 passed; `lock.clock.test.ts`, `store.test.ts`, `store.fuzz.test.ts` 52
  passed (3 files); together 64 passed in 4 files.
- `npm test` (through the queue): 141 files, 2033 passed, 1 skipped, 2 failed. Both failures were 600 s timeouts
  in core property sweeps (`code/test/ocf-export.test.ts`, `code/test/offers.test.ts`) while the queue paused the
  job; 2 more files failed to start a worker (`code/test/edges.prop.test.ts`, `code/test/offers.paytoplay.test.ts`).
  Rerun of those four files alone: 66 passed, 4 files, 99 s. Nothing in `code/` changed.
- `npm run build`: clean (`frontend/dist/app.html` 734.92 kB / 213.51 kB gzip; `backend/dist/index.js` 2.3 MB).
- `npm run demo:build`: clean (`infra/web-demo/dist`: index.html, demo.css, favicon.svg, host.js, app.html,
  _headers).
- On the old `store.ts` (with `saveTempFile` added so the test file imports): `lock.litter.test.ts` 8 failed, 4
  passed.

## Not done / limits

- The fence race is narrowed, not eliminated (see above); no native CAS in Node core.
- Linux `/proc` and shared-volume lock branches are still untested here (unchanged; item 11 Linux row).
- `apportion()` unused by the view and the share-rounding message remain open (item 11, not lock side).
- `setup-write.ts` `writeAtomic` temp litter is untouched (not the workspace lock).
