# 2026-12-27, round 40: adversarial QA of the round-39 engine and HTTP changes

Branch `r40/founder-qa-round39`, worktree `.claude/worktrees/r40-founder-qa-round39` from `main` `4f017b7`,
cache copy `~/.cache/vibe-r13/r40/founder-qa-round39`.

## What was asked

Audit the round-39 changes adversarially and fix real bugs with failing-first tests: the 1,000 ratio ceiling
(everywhere? honest messages? small ratios?), `cofounder_split` (zero/negative weights, one founder, many
founders, remainder exactness, vesting cliff/month edges), stale `.tmp` cleanup in the save lock (live lock's
tmp? crash recovery?), the new `backend/src/http.ts` Origin/Host checks and timeouts, and the unique-holder-id
fix in the cap table. Run `npm run check:pack`.

## Real bugs found and fixed

### 1. Later rounds after the unique-holder-id fix (`code/src/captable.ts`, `code/src/rounds.ts`)

`computeCapTable` gives every holder a unique id (a repeated id, or one that collides with a row id the cap
table creates itself — `new-investors`, `option-pool`, `options-granted` — becomes `holder:<id>`).
`carryForward` (the dilution path) looked each carried row back up in the raw holder list, keyed by the id the
raw row was sent with:

- a **repeated id** found the last holder sent with it, so in the next round the first holder took the last
  holder's pro-rata right and preferred terms, and the renamed holder was not found at all (losing its terms
  and pro-rata right). Founders-only, hand-checked: Alice (`h1`, no pro-rata), Bob (`h1`, 100%), Flo (none);
  Seed $3M pre / $1M; Series A $12M pre / $3M. Correct: Bob alone buys 333,333.33 Series A shares (100% of his
  group's claim, 6.6667% after), nothing for Alice, 20/20/20/6.6667/13.3333/6.6667/13.3333. Before the fix
  Alice bought 250,000 shares (5%) and Bob nothing, and at a $30M exit Alice got $7.6M and Bob $5.6M instead of
  $6M each and the pro-rata rows the other way round.
- a **reserved-id holder** (a saved workspace can hold one: the store's `withRowIds` does not reserve these
  ids, and `cap_table_modeler` keeps the row id it is given) was never found: its pro-rata right ended after the
  first round and its preferred terms were dropped in the next one. Bob (`id: 'new-investors'`, 1M shares,
  Seed 1x participating $2M, 100% pro-rata) + Flo 1M; Seed $3M/$1M; Series A $12M/$3M: at $30M Bob got $6M
  instead of $10.4M and Flo $5.6M instead of $8.4M.

Fix: new exported `resolveHolders(rawHolders)` in `captable.ts` (the positive-share rows with their unique id),
used by `capTable()` and by `carryForward` to key the raw holders, so the lookup uses the same ids as the rows.
`resolveHolders` also drives the default pro-rata group. Test:
`code/test/rounds.dup-ids-qa.test.ts` (3 tests: duplicate ids Series A stage, exit equality at $30M,
reserved-id holder; each fails on the old code). A 600-table random sweep (duplicate/reserved ids vs distinct
ids) gave 0 mismatches in the Series A stage and the exit payouts.

### 2. Windows rename retry could outlive the save fence (`backend/src/store.ts`)

The round-39 fence checks the lock and the 250 ms margin before the rename starts. On Windows `renameReplacing`
retries a replace held open by another process (reader, antivirus) for up to 10 s — the same as the lock's stale
time — and the fence was not checked between retries: a save whose rename started before the stale time could
keep retrying after another process had taken the lock over and saved, then rename over the newer save. Fix:
`RenameRetryHooks.beforeRetry` is called before each retry's backoff sleep, and `Store.write()` passes the
fence (throwing `LockLost` when it fails), so a retried save stops while its lock is still safely inside the
stale time. Tests in `backend/test/lock.litter.test.ts` (2 new: `renameReplacing` stops at the failing fence;
a `Store` save on a simulated win32 whose rename keeps meeting a reader stops with `LockLost`, keeps the
workspace, leaves no lock/temp, and the next save works). Both fail on the old `store.ts` (the store test
retried the full 10 s and returned `WorkspaceNotWritable`).

### 3. `cofounder_split` honesty and totals (`code/src/cofounder-split.ts`, `backend/src/summaries.ts`)

- A cofounder whose weighted points are positive but under 0.01% of the total (e.g. score 0.00008 against 10
  and 5) got `percentage: 0`, `basisPoints: 0` and the warning **"gets 0%: no points from the weighted
  factors"**, contradicting the table's Points column (0.0001). It now says `their points are positive, but
  their share is under 0.01% and rounds to 0.00%.` (a cofounder with really no points keeps the old message).
- A positive weight of 1e-9 (allowed: 0 to 1000) printed `commitment 0%` in the Factor weights line and
  `has weight 0` in the unscored-factor warning. Now `<0.01%` and `<0.000001`.
- `totalPoints` was `round(rawTotal, 4)` while each cofounder's `points` is `round(rawPoints, 4)`: with
  fractional points the table's Points column did not add up to its Total row (three cofounders at 0.33333:
  rows 0.3333 x 3 = 0.9999, Total 1). `totalPoints` is now the sum of the rounded points (0.9999), matching the
  doc ("Sum of the cofounders' weighted points, 4 decimals"). Shares are still computed from the exact raw
  points.
- Tests: `code/test/cofounder-split.qa.test.ts` (6) and `backend/test/cofounder-split.qa.test.ts` (3); 6 of the
  9 fail on the old code (the two invariant tests and the "really no points" message pass, as they should).

## Checked and found sound (probes, not committed)

- **1,000 ratio ceiling** (`code/src/format.ts` + every call site): boundaries read `1000%` / `1000.00x` /
  `1000x` at exactly 1,000 and `over 1,000%` / `over 1,000x` / `over 1,000 mo` / `below -1,000...` just past
  it; 999.96% rounds to `1000%`, not "over"; valid small ratios are unchanged (0.5% -> `0.5%`, 0.04x -> `0.04x`,
  0.5 mo -> `0.5 mo`); tiny positives still round to `0%`, `0x`, `0.0 mo` as documented in round 39 (not a long
  number). A grep of every percentage / `x` / month output in `code/src`, `backend/src/summaries.ts` and
  `frontend/src` found no uncapped ratio left: liquidation multiples and participation caps are normalised to
  0-10 / 0-20 (schema, store repair and OCF import all clamp), runway months are bounded by the 120-month
  horizon, ownership points by 100, offer counter-offer multiples by the offer's own 0-10 multiple, the
  cofounder share by 100. `fmtProgressPct` is uncapped only for negative values, which pipeline inputs (clamped
  at 0 on repair) cannot reach. No change.
- **Stale `.tmp` cleanup** (`backend/src/store.ts`): never removes a live save's fresh temp — same-process pid
  and a real child process (`spawn`ed `sleep`) both kept, because cleanup only runs under the lock and checks
  the pid (same boot) or the 10-minute mtime; a dead same-boot pid's temp is removed on the next save,
  including the save that takes over its dead lock; a foreign-boot temp and an old-format temp wait for the age
  rule; a real child killed mid-save (dead pid lock + temp) is recovered on the next save with no lock, temp or
  lost data. Lookalike names and directories are untouched; a cleanup failure never fails the save. No change
  beyond fix 2.
- **`backend/src/http.ts`**: live raw-socket probes: foreign Host and Host with userinfo (`localhost:3333@evil.com`)
  403; `Origin: http://localhost.evil.com`, `http://127.0.0.1.evil.com`, `null`, `file://`, two Origin headers 403
  before any tool runs; local / `--allowed-hosts` origins (scheme/port/path/case normalised) allowed with
  `Access-Control-Allow-Origin` reflecting only the serialised origin; preflights guarded (foreign Host or
  Origin 403, allowed origin 204 with reflected request headers); `/health` GET/HEAD only, foreign Host 403,
  HTTP/1.0 without Host 403; unknown path 404; `OPTIONS` on an unknown path 204. Timeouts (30 s headers / 120 s
  request / 5 s check) are set on the server and covered by the existing 408 tests; `positiveMs` rejects
  non-positive / non-finite values. No real bug found; see limits below for two low-risk notes.
- **Cofounder remainder and vesting edges**: 5,000 random splits (2-12 cofounders, fractional scores and
  weights, random cliffs and periods, Jan 31 start): `basisPoints` sum 10000 and percentages 100 exactly, last
  month `totalVestedPct` 100, monotonic schedule, one row per month, negative weights / zero total / one
  founder / 13 founders refused; cliff 0/1/48/119/120, total 1/48/120, Feb 29 and Jan 31 starts (clamped,
  full vest back on Feb 29) all behave; 10:10, 9:1, 85:15 (warns), 99.9:0.1 handled. After fix 3 the same sweep
  gave 0 points-sum mismatches (2,485 before).

## Limits and notes (not changed)

- `Host: localhost#@evil.com` and `Origin: http://evil.com@localhost` pass the SDK's `validateHostHeader` /
  `validateOriginHeader` (each parses a URL and reads its hostname; `#` starts a fragment, `user@` is userinfo).
  A browser cannot send either shape as Host or Origin for a remote page (Host comes from the URL, Origin is
  `scheme://host[:port]` with no userinfo, and opaque origins are `null`, refused), and a non-browser client can
  omit Origin anyway, so the guard is not weakened in practice; pinning these would mean not using the SDK's
  validators.
- Same-boot detection is `boot:<epoch seconds>` on macOS/Windows/Linux-without-/proc: two machines on a shared
  drive whose boots fall within the 2 s tolerance would treat each other's pid as local (pre-existing for the
  lock; the new temp cleanup uses the same test). Linux containers use boot id + pid namespace, so they stay
  apart. A shared-drive clock more than 10 minutes behind can make the age rule remove a healthy save's temp
  (that save then fails its rename with an error and writes nothing) — documented in round 39.
- `createFounderKitHttpServer({ headersTimeoutMs, requestTimeoutMs })` with `headersTimeoutMs >
  requestTimeoutMs` throws Node's own `ERR_OUT_OF_RANGE` from `createServer` rather than a message naming the
  options; the CLI only uses the defaults (30 s <= 120 s).
- Tiny positive ratios still print `0x` / `0.0 mo` (documented round-39 choice); `fmtPct(1000)` is `1000%`
  while `fmtProgressPct(1000)` is `1,000%` (comma).

## Gates (cache copy `~/.cache/vibe-r13/r40/founder-qa-round39`, Node 24.22.0, nice -n 19)

- `npm run typecheck`: clean (code, backend, frontend), exit 0.
- Full `npx vitest run --maxWorkers=4`: **156 files passed, 2277 passed, 1 skipped (2278), 0 failed**, exit 0
  (31.3 s; main before this branch: 153 files / 2263 passed / 1 skipped; +3 files, +14 tests).
- Targeted: new QA files + cofounder/core/rounds/lock/store suites all green (before fixes: the new tests failed
  as described above).
- `npm run build`: exit 0 — frontend `dist/app.html` 741.80 kB / 215.47 kB gzip; backend `dist/index.js` 2.3 MB,
  UI bundle copied.
- `npm run demo:build`: exit 0 (`app.html` 741,806 bytes; `host.js` 1,388,508).
- `npm run check:pack`: exit 0 — `founderkit-mcp-0.1.0.tgz` 5 files, 717.6 kB packed, 3.2 MB unpacked, no
  runtime dependencies; `--version` 0.1.0; `/health` 200 `{ ok: true, version: "0.1.0" }`; `initialize` ok;
  `tools/list` 37 tools; `founder_dashboard` answered; SIGTERM stopped exit 0.

## Docs

- `CHANGELOG.md` (QA round 40 fixes), `docs/ARCHITECTURE.md` (fence re-checked on Windows retries), `STATUS.md`
  top row, this log. No tool, schema, view, tool count (37) or demo change.
