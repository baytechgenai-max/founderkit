# 2026-12-27, round 40: Founder split panel in the cap table view (`cofounder_split`)

Branch `r40/founder-cofounder-view` (worktree `.claude/worktrees/r40-founder-cofounder-view`) from `main` `4f017b7`.

## What was asked

FounderKit: the round-39 tool `cofounder_split` has no view. Add a small "Founder split" panel to the cap table
view that shows a cofounder split result: each founder's share (two decimals), factor weights, the vesting
schedule table, and Copy Markdown / Download .md like the other panels. First check whether the view already
shows it: `frontend/src` had no `cofounder` reference, so the panel was built. Follow the existing view patterns
(view-only tools, GF host bridge, innerHTML-free, tests in backend/test or frontend); update the view tool count
and snapshots/tests if any, the demo build and the docs; gate: typecheck, full vitest, build, demo:build,
demo:check.

## What landed

### Core (`code/src/cofounder-split.ts`)

- `cofounderSplitMarkdown(result)` -> a Markdown document of the same `cofounderSplit` result (no new math):
  the heading and notice, the split table (title, each weighted factor's score, points and share with two
  decimals; total 100.00%), the factor weights table (weight and share of the total), the vesting terms
  (start date, cliff and cliff date or none, period and fully vested date, the 1/total per month rule), the
  monthly vesting schedule (month, date, each cofounder's cumulative vested % of the company and the total; one
  row per month, the same `fmtPct(..., 4)` values as the text report), the warnings and the "planning model, not
  legal or tax advice" footer. Names, titles and warnings are Markdown-escaped (`& < >` as entities; `\ ` * _ [ ]
  | ~ #` backslash-escaped), deterministic, read-only.
- Tests: `code/test/cofounder-split.test.ts` +5 (weighted document, weights table, vesting + 48 schedule rows,
  no-cliff wording + warnings, escaping).

### Backend

- `backend/src/summaries.ts`: `cofounderSplitReport` adds `markdown: cofounderSplitMarkdown(res)` to
  `CofounderSplitReport`; the plain-text `lines` the model reads are unchanged.
- `backend/src/tools/cofounder.ts`: `structuredContent` adds `markdown: report.markdown`; the description says so
  and names the Founder split panel. Tool count stays 37 (33 for the model, 4 view-only); read-only unchanged.
- Tests: `backend/test/cofounder-split.test.ts` +1 (report markdown equals `cofounderSplitMarkdown` of the same
  split, warnings section, plain text still not Markdown); `backend/test/server.e2e.test.ts` cofounder_split now
  asserts `view: 'captable'`, the saved workspace and the Markdown (weighted split and the warning case).

### Frontend (`frontend/src/ui/founder-split.ts`, new)

- `FounderSplitView = CofounderSplitResult & { markdown }`; `founderSplitFromPayload(payload)` reads the result
  strictly: 2 to 12 cofounders with all four scores, title `string | null`, points, percentage and basisPoints
  agreeing (percentage x 100 = basisPoints) and basis points summing to 10000; factor weights non-empty, known
  factors with weight > 0 and weightPct summing to 100 (0.05 rounding); vesting dates YYYY-MM-DD, cliff 0..120,
  total 1..120, cliff <= total, `cliffDate` null exactly without a cliff; schedule length `totalMonths`, months
  1..n in order, cofounder names in order, vestedPct / totalVestedPct 0..100, total equal to the sum of the
  rounded cofounder values (0.001); warnings strings; markdown non-empty. Never throws.
- `founderSplitAfterResult(current, payload, fromView = false)`: valid result replaces, any other structured
  result clears, a text-only result is ignored, the view's own saves keep it (the same rules as the other panels).
- `founderSplitPanel(view)`: `<section class='fs-panel' id='founder-split'>` with the heading and note; tiles
  (Cofounders, Total points, Vesting months + cliff, Fully vested date); "Cofounder shares" table (title, each
  weighted factor's score, points, share with two decimals; total 100.00%) in a named, focusable `.scroll` box;
  "Factor weights" list (weight and share of the total weight); "Vesting" sentence (same wording as the text
  report); "Vesting schedule" table (Month, Date, each cofounder, Total) in its own `.scroll` box; "Warnings"
  list or "None."; "Markdown" with **Copy Markdown** (`fs:copy`) and **Download .md** (`export-founder-split`)
  and the read-only textarea `fs-markdown` holding exactly `markdown` (one leading newline stripped by the HTML
  parser). Every value is escaped; no `innerHTML`; ids `founder-split`, `fs-copy`, `fs-download`, `fs-markdown`.
- `founderSplitVestingText(vesting)`, `founderSplitFileName(company)` (`<company-slug>-founder-split.md`),
  `copyFounderSplitMarkdown(api)` registered as the `fs:copy` action (clipboard API, with select + execCommand
  fallback and "The Markdown is selected..." status when execCommand refuses).
- `frontend/src/ui/types.ts`: `UiContext.founderSplit`; `frontend/src/ui/views/captable.ts`: draws the panel
  under the other cap-table panels, above the saved numbers, in all three returns (empty, model error, normal).
- `frontend/src/main.ts`: `founderSplitView` state applied in `accept()` (same lifetime rules; the changed check
  also re-renders a result with no workspace), `uiContext().founderSplit`, `downloadFounderSplit()` through the
  host `downloadFile` capability with the page-save fallback (same as the term sheet), demo `?foundersplit`
  built with core `cofounderSplit` + `cofounderSplitMarkdown`.
- `frontend/src/style.css`: `.fs-panel` / `.fs-table` / `.fs-weights` / `.fs-vesting` / `.fs-warnings` /
  `textarea.fs-markdown`, tokens only (light/dark), tables scroll sideways inside `.scroll` at 390 px; print rule
  hides the Copy / Download buttons with the other panels.
- Tests: `frontend/test/founder-split-panel.test.ts` (15: strict reading, full render, the Markdown document,
  no-cliff + warnings, missing title / single factor, a tiny weight rounding to 0% and a zero-point cofounder,
  malformed payloads ignored, lifetime rules, Copy Markdown
  clipboard + fallbacks, missing textarea, escaping + textarea breakout, accessible tables / scroll boxes / ids
  / heading order, file name + vesting wording, only on the cap table view).

### Demo and browser check

- `infra/web-demo/host.js`: canned question "Split founder equity between the three of us: Ana (CEO) 9/10/8, Ben
  (CTO) 7/8/6 and Cy (Design) 5/6/4 ... role 40, commitment 35, idea 25; a 12-month cliff over 48 months from
  2026-01-01" -> `cofounder_split`.
- `infra/web-demo/check.mjs`: 1280 px check (panel text: shares with two decimals, weights, vesting terms,
  month 12 and month 48 rows; Copy Markdown status and clipboard equals the textarea; the investor returns panel
  above is cleared) and 390 px check (`?foundersplit`: page fits, the split table scrolls inside its own box, the
  Markdown stays inside the panel). 84 -> **86 checks**.
- `frontend/scripts/browser-check.mjs`: new audit route `['classic', '#captable', '&foundersplit',
  'captable-foundersplit']` and two long-text cases (cofounder name in the split table, factor label).

## Docs

- `README.md`: Cap table view row (Founder split panel), `cofounder_split` tools row (`markdown` in
  `structuredContent`, the panel and its parts), cap-table explanation (the panel, clearing, Markdown).
- `docs/ACCURACY.md`: new Last reviewed line (the panel formats `cofounderSplit`'s numbers; the Markdown is
  `cofounderSplitMarkdown` of the same result; no new math).
- `docs/DEMO.md`: cofounder split question, `app.html?demo&foundersplit`, demo check count 86.
- `docs/UI_LAYER.md`: `ui/founder-split.ts` in the shared modules, `founderSplitView` in what main.ts owns,
  four cap-table panel routes in the browser check.
- `CHANGELOG.md`: 0.1.0 bullet. `STATUS.md`: new top entry. This log.

## Gates (cache copy `~/.cache/vibe-r13/r40/founder-cofounder-view`, Node 24.22, `nice -n 19`)

- Typecheck: clean (`tsc -p code`, `tsc -p backend`, `tsc -p frontend`, exit 0).
- Full vitest (`npx vitest run --maxWorkers=4`): **154 files, 2284 passed, 1 skipped (2285)**, exit 0.
  Targeted first: `code/test/cofounder-split.test.ts`, `backend/test/cofounder-split.test.ts`,
  `frontend/test/founder-split-panel.test.ts` 64 passed before the last 0%-weight case; `server.e2e` cofounder_split 3 passed; readonly,
  app-check-calls, accessibility.display, actions, pluggability, ui: 113 passed.
- Build: `npm run build` ok — frontend `dist/app.html` 760.44 kB (220.35 kB gzip); backend `dist/index.js`
  2.3 MB, UI bundle copied to `backend/dist/app.html`.
- Demo build: `npm run demo:build` ok — host.js 1,391,568 bytes, app.html 760,449 bytes; leak scan passed.
- Demo check: **86 passed, 0 failed** (cache copy of `check.mjs` patched to `executablePath` of the cached
  Playwright Chromium, `PLAYWRIGHT_CORE` an existing cache package, run under `lockf /tmp/headless-browser.lock`;
  the committed `check.mjs` still launches `channel: 'chrome'`; rerun on the final build after the last
  validation tweak). New checks pass: the panel at 1280 px with Copy Markdown, and 390 px fit/scroll. Shots in
  `/tmp/r40-fs-shots` (`founder-split-1280.png`).
- Direct view QA (`app.html?demo&foundersplit` alone, cached Chromium under `lockf`, viewport 390 and 1280): the
  document width equals the viewport (390/390 and 1280/1280, no sideways page scroll); screenshots in
  `/tmp/r40-fs-shots/direct-390.png` and `direct-1280.png` show the tiles, split table (shares two decimals,
  total 100.00%), factor weights, vesting terms and schedule; at 390 px the split table and the schedule scroll
  sideways inside their own boxes.
- Not run: `frontend/scripts/browser-check.mjs` (the shared browser lock stayed held by other agents); its route
  and long-text cases are added and follow the existing pattern. Nothing was merged or pushed.
