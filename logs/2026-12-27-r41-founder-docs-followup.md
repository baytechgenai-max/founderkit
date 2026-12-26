# 2026-12-27, round 41: docs follow-up after the round-40 merges — Windows CI green, round-40 numbers, Founder split panel and QA round-40 fixes

Branch `r41/founder-docs-followup` (worktree `.claude/worktrees/r41-founder-docs-followup`) from `main` `1ffac51`
(2026-12-27). Cache copy `~/.cache/vibe-r13/r41/founder-docs-followup` for the gates.

## What was asked

Docs only: (1) record that the Windows CI jobs now pass on GitHub (the round-39 SIGTERM fix 4f017b7 and the
round-40 docs commit 1ffac51 both succeeded); (2) bring the numbers in STATUS / README up to the round-40 merged
tree (tools 37, vitest 157 files / 2,298 passed / 1 skipped, demo:check 86/86, check:pack 37 tools); (3) account
for the Founder split panel and the QA round-40 fixes in README, docs/LAUNCH.md, docs/ACCURACY.md and CHANGELOG;
(4) mark the Next-queue "Still unverified" items that are now verified.

## Windows CI (gh run list, baytechgenai-max/founderkit)

`GH_TOKEN=$(gh auth token -u baytechgenai-max) gh run list -R baytechgenai-max/founderkit --limit 25`:

| run | head | started (UTC) | duration | result |
|---|---|---|---|---|
| 52006718866 | 1ffac51 (Docs QA round 40) | 2026-12-26T20:49:39Z | 9m51s | **success** — all 8 jobs |
| 51992024393 | 4f017b7 (Windows CI: SIGTERM exit test expects the signal on win32) | 2026-12-26T18:45:55Z | 7m59s | **success** — all 8 jobs |
| 51988337692 | 4051e75 (Round 39 merge fix: HTTP server tests expect 37 tools) | 2026-12-26T18:15:34Z | 4m38s | failure — `verify (windows, Node 24)` and `verify (windows-latest)` both failed |

In both successful runs the jobs `verify (windows, Node 24)` and `verify (windows-latest)` (Node 22, the `os` matrix)
concluded `success`, as did `verify (Node 20, ubuntu)`, `verify (Node 22, ubuntu)`, `verify (macos-15-intel)`,
`quickstart`, `pack` and `mcp-app-check`. `main` is at 1ffac51; 52006718866 is its last green run (all 8 jobs).

Before this round STATUS Snapshot's Environments row said "a green run after the fix was not seen from here", the
"Not verified" row listed Windows on Node 24 after the fix, and Next-queue item 10 listed it as still unverified.

## What changed

### STATUS.md

- **New top row** for round 41: Windows CI green (runs above), the round-40 merged numbers, the doc changes below,
  and the gates run this round.
- **Snapshot** (old values kept under "Before:"):
  - Tests: **2298 passing, 1 skipped, 157 files locally** (tools 37; `check.mjs` 86 checks; `demo:check` 86/86;
    2263 / 153 before the round-40 merges: +1 file / +21 tests from the Founder split panel, +3 files / +14 tests
    from QA round 40).
  - Build: view **760.66 kB / 220.49 kB gzip**, server bundle 2.3 MB, `demo:build` app.html 760,668 bytes,
    host.js 1,392,011 bytes (was 741.75 / 215.37, app.html 741,759, host.js 1,388,065).
  - Packaging: 5 files, **724.5 kB packed**, 3.2 MB unpacked, 37 tools (was 717.2 kB).
  - Environments: `npm run verify` 157 files / 2298 passed / 1 skipped; `check:pack` pass (37 tools, 5 files,
    724.5 kB); web demo check 86/86. The CI paragraph now says the `windows` job's first run (4051e75, run
    51988337692) failed both Windows jobs on the SIGTERM exit test, fixed in 4f017b7, and is green since: runs
    51992024393 (4f017b7) and 52006718866 (1ffac51); the last green run on main replaces the old "last green
    macOS run".
  - Not verified: Windows on Node 24/22 in CI removed (noted as green since 2026-12-26); `npm run check:git` on
    Windows and the rest stay.
- **Next queue**: item 6 pack size 724.5 kB; item 10 — Windows in CI struck as verified (runs 51992024393 and
  52006718866, both Windows jobs green); `npm run check:git` on Windows and a founder's own spreadsheet remain.
- **Verify it**: `npm run verify` now says all 2299 tests (1 skipped).

### README.md

The Founder split panel was already documented by the round-40 view branch (Cap table view row, the
`cofounder_split` tools row, the cofounder explanation and the two "Things to say" questions). This round accounts
for the QA round-40 fixes in it:

- `cofounder_split` row: `points` are rounded to 4 decimals and `totalPoints` is the sum of those rounded points
  (the Points column adds up; shares use the exact points); the 0% warning says the share rounds to 0.00% when the
  points are positive under 0.01%, and "no points" only when there are none.
- Cofounder explanation: the same Points-total rule (text, Markdown and Founder split panel), the tiny positive
  weight display (`<0.01%` share of total weight, `<0.000001` for the weight), the 0% warning wording, and that
  shares are computed from the exact weighted points before that rounding.
- Later-rounds limit: holder row ids are made unique on the way in (the first row keeps its id; a later row
  repeating it, or a row whose id collides with a row id the cap table creates such as `new-investors`, gets
  `holder:<id>`), so two holders sent with one id stay two holders and keep their own preferences and pro-rata
  rights in every later round (QA round 40's `resolveHolders` fix).

### docs/LAUNCH.md

- Show HN draft A: new bullet for the cofounder equity split and the Founder split panel (shares to two decimals,
  factor weights, monthly vesting schedule, Copy Markdown / Download .md).
- X thread item 3 and the directory listing name the cofounder equity split with vesting and the Founder split
  panel.
- Publish checklist: `npm run verify` green ticked with the 2026-12-27 numbers (157 files, 2,298 passed, 1 skipped)
  and the green CI run 52006718866 on Linux, macOS and Windows (the Windows Node 22 and Node 24 jobs included).

### docs/ACCURACY.md

- New Last reviewed line for the QA round-40 engine fixes: `resolveHolders` in the dilution path and the
  `cofounder_split` totals / tiny-share warning / tiny-weight display.
- Dilution path: the Starting point row says carried rows are matched by the unique row id `resolveHolders` gives
  them, so duplicate and reserved holder ids keep their own terms, pro-rata right and group in every later round
  and the exit; new Independent-checks bullet (by hand: repeated `h1` and reserved `new-investors`, plus the
  600-table probe sweep, 0 mismatches; `code/test/rounds.dup-ids-qa.test.ts`, 3 tests, fail on the old code).
- Cofounder equity split row: `points` rounded to 4 decimals, `totalPoints` = sum of the returned points, the
  `<0.01%` / `<0.000001` weight display, the two 0% warnings, and the QA tests (`code/test/cofounder-split.qa.test.ts`
  6, `backend/test/cofounder-split.qa.test.ts` 3).

### CHANGELOG.md

- The QA round-40 `cofounder_split` bullet now says the fixed Points total shows in the text, the Markdown and the
  Founder split panel. The QA round-40 fixes and the Founder split panel entries were already present from round 40
  and were read against the code and the demo check (86 checks; `markdown` in `structuredContent`; strict panel
  payload). No new user-visible change.

### docs/ARCHITECTURE.md

- View size: "about 761 kB (220 kB gzipped, 2026-12-27 build)" (was 742 / 215).

## Checked and unchanged

- Tool count 37 (33 model + 4 view-only) — `check:pack` logged `tools/list -> 37 tools`; `npm run verify` green.
- README's `cofounder_split` row, warnings and `structuredContent` keys against `backend/src/tools/cofounder.ts`
  and `code/src/cofounder-split.ts` (after QA round 40: `points`, `totalPoints`, `warnings`, `markdown`).
- docs/DEMO.md (`86 checks`), docs/UI_LAYER.md (founder-split panel and `?foundersplit` route) and the CHANGELOG
  Founder split panel entry: already updated by round 40, consistent with the merged build and check.mjs (86).
- The round-40 top rows in STATUS and the round-40 logs stay as written (history); the new top row supersedes the
  "green re-run not seen" remarks.

## Gates

On the cache copy `~/.cache/vibe-r13/r41/founder-docs-followup` (worktree + the repo `node_modules` symlinked),
Node 24.22.0, npm 11.19.1, `nice -n 19`:

- `npm run verify`: **exit 0**. Typecheck clean (code, backend, frontend); vitest **157 files, 2298 passed,
  1 skipped (2299)**; frontend build `dist/app.html` **760.66 kB / 220.49 kB gzip** (Vite 8.4.1); backend bundle
  `dist/index.js` 2.3 MB; `demo:build` ok (app.html 760,668 bytes, host.js 1,392,011 bytes).
- `npm run check:pack`: **exit 0** — `founderkit-mcp-0.1.0.tgz`, 5 files, **724.5 kB packed, 3.2 MB unpacked**, no
  dependencies; `--version` 0.1.0; `/health` 200 `{"ok":true,"version":"0.1.0"}`; `initialize` founderkit 0.1.0
  (protocol 2025-06-18); `tools/list` **37 tools**; `tools/call founder_dashboard` -> "FounderKit: Lumen Labs
  (sample)"; SIGTERM stopped, exit 0.
- `npm run demo:check`: **86 passed, 0 failed, exit 0** (2026-12-27). A cache copy of `infra/web-demo/check.mjs`
  was patched to launch the cached Playwright Chromium with `executablePath` (no channel `chrome` on this machine),
  run under `lockf /tmp/headless-browser.lock` with `PLAYWRIGHT_CORE` set to the cache playwright-core package;
  the committed `check.mjs` still launches channel `chrome`.
- Not run: `check:git`, `check:dsh`, `check:app`, `quickstart-check.mjs` (network / Chrome channel `chrome`).

## Not done / left

- Docs only: no source, test, view, workflow or manifest change.
- The live web demo at https://founderkit-a48.pages.dev/ was not redeployed (outward-facing; owner action).
- Still unverified as before: `npm run check:git` on Windows, a founder's own spreadsheet, axe-core, a Docker
  rebuild, a live host run, the npm registry checks in LAUNCH.
- Not merged or pushed.
