# 2026-12-28, round 48 QA: malformed-input hardening of the 41-tool server, and fresh browser checks of the round-48 UI

Branch `r48/founder-hardening-qa` (worktree `.claude/worktrees/r48-founder-hardening-qa`) from local `main`
`86b22a8` (round 48 merged: `export_workspace` / `import_workspace`, `equity_grant_planner`,
`starter_scenarios`, the Grant planner panel). Node 20.19.4 for the single-file runs, heavy gates through
`heavy.sh founder`; browser runs under `heavy.sh founder lockf -t 600 /tmp/headless-browser.lock` with the cached
Playwright Chromium 1255 (`chrome.sh` wrapper adding `--use-mock-keychain --password-store=basic`) and axe-core
4.14.1 from a cache copy (all scratch files under `~/.cache/vibe-r14/r48-founder-hardening-qa/`, none in the
repository). No push, merge or publish by this branch.

## What was asked

Fuzz every one of the 41 MCP tools (37 model + 4 view-only) through a real MCP client with malformed arguments —
null, arrays, primitives, wrong types, unknown keys, missing required fields, oversized strings/arrays, prototype
keys, deeply nested JSON, bad dates, NaN/Infinity, unicode/control characters — for every parameter where feasible,
paying special attention to the round-48 tools and the view-only tools. Every call must return a clean MCP error or
a valid result: never a thrown exception, stack trace, unhandled rejection, hang, file path leak or silent
corruption. Then fresh Playwright E2E / visual / a11y checks on the merged tree (`demo:check`,
`frontend/scripts/browser-check.mjs`, `backend/scripts/view-e2e.mjs`), especially the new Grant planner panel and the
workspace import flow; docs claims; fix real bugs failing-first.

## What was probed

### The matrix (`backend/test/mcp-fuzz.test.ts`, new, 12 tests)

- **Every tool, every top-level parameter** (all 41 tools from `tools/list`, the tool's own input schema walked):
  each property replaced in turn with `null`, `undefined` (removed), `[]`, `{}`, `0`, `-1`, `1e20`, `-1e20`, `NaN`,
  `Infinity`, `true`, `false`, `''`, a wrong-type string, `'__proto__'`, `'constructor'`, `'toString'` — 3,959 calls.
  Also `{}` (missing required fields), an unknown top-level key, a JSON `__proto__` payload, a 100,000-character
  string, control characters + a lone surrogate, a 2,000-element array, a mixed array and prototype-keyed objects
  for every string/array/object parameter, plus `null`/array/string/number/boolean as the whole arguments object for
  eight representative tools.
- **Every nested path** of 15 row/object tools (`cap_table_modeler`, `compare_term_sheets`, `cap_table_diff`,
  `term_sheet_draft`, `cofounder_split`, `equity_grant_planner`, `round_forecast`, `hiring_plan`,
  `round_scenarios`, `safe_scenarios`, `vesting_schedule`, `saas_metrics_scorecard`, `investor_update`,
  `import_financials`, `fk_save_section`, `fk_save_investor`, `fk_import_holders` with plain CSV, round-trip CSV
  and a real OCF package): the schema tree walked to each leaf and each object/array node (depth ≤ 6), hostile
  values chosen for the JSON type (bad calendar dates, `1e300`, `-Infinity`, enums with `__proto__`, prototype-keyed
  objects, arrays of nulls) — 3,489 calls.
- **The round-48 tools, hostile payloads**: `import_workspace` with empty/whitespace/null/array/number/string text,
  invalid JSON, trailing commas, 50,000-deep arrays and objects, `version` 2 / `"1"` / `null`, no sections, sections
  as null/array/string/number/boolean, `__proto__` at the top and inside sections, `constructor.prototype`,
  `isSample: "true"`, `1e999` (JSON gives `Infinity`) in every numeric field, 300 holders, bad row types, control
  characters and lone surrogates, unicode and RTL names and extra keys — each with `save` false and true; then every tool called again on the imported workspace, and `export_workspace` → `import_workspace`
  round-tripped between two fresh workspaces. (A scratch probe also imported a 4.7 MB valid file, the largest
  under the 5,000,000-character limit.) `equity_grant_planner` across 35 edge plans (50/51 grants, empty,
  both/neither of `shares`/`pct`, `pct` 1e-300/100/100.000001, `shares` 1e13/1e13+1/fraction/negative/0, strike
  1e12, vesting 0/600/601, cliff > period, bad dates, `asOf` 1970/2100/before the grant, after-round, unicode,
  control characters, 80/81/empty names, null grants, unknown field). `starter_scenarios` with every real id and 20
  hostile ids (empty, whitespace/newline, `SEED-ROUND`, padded, zero-width, control, RTL, `toString`, `__proto__`,
  `constructor`, 60/61 characters, `<script>`, `; drop table`). `fk_get_state` with every view and odd views;
  `export_workspace` with `{}`, null, arrays, strings, numbers.
- **The view-only save tools**: `fk_save_section` with `data`/`rows`/`base`/`section`/`expectedRevision`/`view`
  hostile values, wrong list for the section, prototype-keyed rows and lists, inserts without ids, `at` 99,999/-1/
  1.5, duplicate ids in one call, delete/update of missing rows, 1,001 rows, `offers`, and metrics/pipeline edge
  data; `fk_save_investor` with missing/number/5,000-character names, bad stage/date, prototype-keyed input, a
  `base` of the wrong type or a mismatched one, 2,001-character notes, NaN cheque, null id, update by id and by a
  missing id; `fk_import_holders` with empty/header-only/bad-number/control/unicode/3,000-row/1,000,001-character
  CSV, prototype names, append of a round-trip CSV, garbage/empty/deep/prototype/array/null OCF files, a 201-char
  file name, invalid UTF-16, a valid package with a stale revision, and both-or-neither of csv/capTableCsv/ocf.
- **Invariants checked after every call**: the call resolves (result or a clean protocol refusal); a refusal's text
  has no stack frame (`at …`), no `file:line:column`, no `node_modules`, no source path, no exception class name,
  no `/Users`, `/home`, `/var/folders` or `AppData` path and no scratch-home path; the result is JSON-serializable;
  `structuredContent` has no `NaN`/`Infinity`/functions/symbols/circular references; a refused call leaves
  `workspace.json` byte for byte the same (and does not create it); after any call the file, if present, is valid
  JSON with `version: 1`; `Object.prototype` is never polluted; `process` reports no unhandled rejection or uncaught
  exception. A successful result may name the workspace file on purpose (`Workspace file: …`), so path checks apply
  to refusals only; refusal text may legitimately contain the words `undefined`/`NaN` when naming the bad argument
  ("expected number, received NaN"), so the garbage-token check on refusals excludes those two words.
- **Sizes and concurrency (scratch probe, not committed)**: a 930 kB workspace (1,000 holders) import preview/save,
  export and full dashboard stayed under 55 ms; valid imports up to the 5,000,000-character limit worked; 20
  interleaved calls (export, save, import preview, planner) all succeeded.

### Browsers (`demo:check`, `browser-check.mjs`, `view-e2e.mjs`)

- `frontend/scripts/browser-check.mjs` with `--axe` (axe-core 4.14.1): the built demo view across all 18 audit
  routes in light and dark (contrast/control-boundary/aria/heading audit and axe serious+critical), responsive
  320/390/768, long text, keyboard and the grant planner suite. New checks added for the Grant planner (see below).
- `backend/scripts/view-e2e.mjs`: the built view inside the SDK AppBridge host, the real server over stdio — the
  normal save, rapid saves, lost-update refusals and merges, the pipeline reply, what-if Keep/Discard, and new
  checks for the Grant planner's **Add to my option grants** save path and the workspace file import (see below).
- `infra/web-demo/check.mjs` (demo:check): the web demo's own export → delete → import round trip and its refusal
  of a file that is not a workspace (already covered; passed unchanged).

## What broke, and what changed

1. **Real bug: `remove_investor` wrote the workspace before deciding it had nothing to remove**
   (`backend/src/tools/pipeline.ts`). An id or exact name that matched no investor returned
   `No investor matched. Nothing was removed.` **after** `store.update` had already written `workspace.json`: on a
   fresh install a miss saved the bundled sample to disk (creating the folder and file a read should not), and every
   miss rewrote the file and bumped `updatedAt` — for a refusal that says nothing was removed. Found by the fuzz
   matrix's "a refusal leaves the file byte for byte the same" invariant (`remove_investor [id=…]` on every unmatched
   value). The match now runs inside the update and a miss throws a local sentinel before anything is written;
   catching it returns the same refusal, and a real removal returns the same `Removed N investor(s).` as before.
   Tests: `backend/test/mcp-fuzz.test.ts` ("a refused remove_investor removes nothing, creates nothing and writes
   nothing": no file on a fresh home, unchanged bytes when the workspace is already saved) and the matrix.
2. **A workspace file could carry text longer than any tool accepts** (`backend/src/store.ts`). `repairWorkspace`
   kept a 5,000-character company name, a 50-character currency and a 200-character stage, which the tool schemas
   cap at 80/5/40; the value reached every header, text summary, view and the export file name (`workspaceFileSlug`
   cut only the name part). The same gap had an investor's firm/next step/notes/intro, a hire/one-off title and the
   pipeline and priced-round names. The repair now cuts them to the schema lengths, as it already did for holder
   and investor names; a whole workspace travels in every result, so this also bounds a hand-edited file's payload.
   Test: `backend/test/store.test.ts` ("clamps the company name, currency, stage and round name to the lengths the
   tools accept", extended with the row text). README's repair sentence, CHANGELOG and STATUS updated.
3. **`export_workspace` (the only tool with no fields) answered an unknown key with `Valid fields: .`**
   (`backend/src/tools/schemas.ts`): now `Unknown field anything. This tool takes no fields.` Pinned in
   `backend/test/mcp-fuzz.test.ts`.
4. **The workspace file's `Left out:` line called beyond-limit rows invalid** (`backend/src/tools/workspace.ts`):
   the store's repair also caps lists (100 notes, 200 sent updates, the later-round/offer/grant maxima), and those
   rows were reported as "not valid". The line now says a row "could not be read (or is beyond the limit saved in one
   file)"; README's example and the seven expectations in `backend/test/workspace-backup.test.ts` updated.
5. **New browser coverage for the round-48 UI** (no product change):
   - `frontend/scripts/browser-check.mjs` (+5 checks, 60 -> 65): the Grant planner disclosure has a name and toggles
     from the keyboard; Tab walks name, grant-as, amount, strike, vesting, cliff, date, granted, the remove button and
     the next row in order; a zero-share row shows "Shares must be a whole number from 1 …", is linked to its row by
     `aria-describedby` and is left out of the plan with the status saying so; a cliff longer than the vesting period
     is a `role=alert` banner naming both numbers, and the plan returns when it is fixed; at 1280 px the panel fits
     and its two tables are named focusable scroll regions.
   - The first runs of the new checks caught bugs in the checks themselves, not the view, all fixed: a date input
     holds several tab stops of its own (month, day, year), so the Tab-order check collapses repeated ids; the
     bad-default check read the banner with `getElementById('grant-planner .gp-banner')` (always null) and expected
     a cliff of 999 to reach the "longer than the vesting period" message when 999 is rejected earlier by the 0-600
     range (now 60 and `querySelector`); in `view-e2e.mjs` the new checks wrapped their body in an extra IIFE
     without `return` (the harness `inView` helper returns the body's value), a pool-line regex was over-escaped,
     and a focus-after-apply assertion was dropped: the harness clicks programmatically inside a frame that does
     not hold document focus, and the view deliberately does not take focus from the chat box then
     (`if (restoreTo && document.hasFocus())` in `main.ts`); the demo check, where the view is the top document,
     covers that focus.
   - `backend/scripts/view-e2e.mjs` (+8 checks, 14 -> 22): an `equity_grant_planner` result seeds and opens the
     Grant planner; its table shows the tool's own total; **Add 2 planned grants to my option grants** sends
     `fk_save_section` with both grants and sets `optionPoolAvailable` to the plan's `pool.after` (the saved grants
     carry the plan's strike, 24-month/6-month vesting and grant date); the applied rows clear, focus lands on Add and
     the panel stays open with the saved note; `export_workspace` attaches the workspace JSON; an import preview
     writes nothing; `save: true` restores every section (company name back in the view header, holders, grants,
     runway, investors).

### Checked and found fine (no change)

- All 41 tools under the full matrix: unknown fields on model tools are refused with the valid field list; the four
  view-only tools tolerate unknown fields by design; `starter_scenarios` matches an id after trimming and
  lowercasing by design ("trimmed, case-insensitive"); non-object `arguments` are refused by the SDK before the
  tool runs (a protocol-level `Invalid tools/call request`, no stack, no path).
- `import_workspace` on hostile files: every refusal is `Nothing was imported or changed.` plus a plain reason; the
  saved workspace is untouched; valid files with `1e999`, prototype keys, control characters and 300 holders import
  and every later tool answers with finite numbers and clean text; export → import round-trips.
- `fk_save_section` / `fk_save_investor` / `fk_import_holders` refusals all write nothing and leave the file valid;
  prototype keys never reach the saved workspace; `Object.prototype` stays clean.
- The Grant planner's keyboard order, focus retention, message linking, `role=alert` banner and scroll regions at
  390 and 1280 px; the Import flow's preview/save through the real host; no page errors.
- axe-core 4.14.1 found no serious or critical violations on the 18 audit routes in light and dark: the only
  findings are 32 moderate `region` ones (content in the page body that is not inside a landmark), which predate
  round 48 and are not a regression; the check (serious and critical only) passes, and the JSON report lists them.

## Docs claims

- README: 41 tool rows accounted for (37 model tools across the table + the 4 view-only sentence), the workspace
  file section and the repair sentence match the code after the changes.
- `docs/LAUNCH.md`: 41 tools (37 for the model, 4 view-only), 5 prompts — correct; no change.
- `docs/ACCURACY.md`: the round-48 lines for the Grant planner panel and the workspace file match; no math changed
  this round.
- CHANGELOG, STATUS updated (entry, Snapshot numbers); this log added.

## Gates (final tree, worktree; heavy runs through `heavy.sh founder`)

- `npm run verify` (typecheck + vitest + build + demo:build): typecheck clean (code, backend, frontend);
  vitest **171 files, 2,500 passed, 0 skipped** (round-48 merged tree: 170 / 2,487; +1 file, +13 tests: the new
  `backend/test/mcp-fuzz.test.ts` 12 tests and one store test); frontend `dist/app.html` **805,171 bytes
  (805.17 kB / 233.57 kB gzip)**; backend `dist/index.js` 2,480,106 bytes (2.4 MB); `demo:build` ok (`host.js`
  1,440,318 bytes, `app.html` 805,171 bytes). Exit 0.
- `npm run check:pack`: passed — 5 files, **752.6 kB packed**, 3.3 MB unpacked, **41 tools** over HTTP, `/health`
  200 `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` answered, SIGTERM exit 0.
- `npm run demo:check` (built web demo, cached Playwright Chromium 1255 from a patched cache copy of `check.mjs`
  placed in `infra/web-demo/` for the run and removed afterwards, under the shared headless lock): **86/86 passed,
  0 failed**.
- `frontend/scripts/browser-check.mjs --axe` (built view, cached Chromium 1255, axe-core 4.14.1 from a cache copy,
  under the shared headless lock): **65/65 passed, 0 failed** (60 before; +5 Grant planner checks; the filtered
  `--only grantPlanner` run is 13/13); the a11y audit passes in light and dark; axe: no serious or critical
  violations (32 moderate `region` findings only, see above).
- `backend/scripts/view-e2e.mjs` (built view in the SDK AppBridge host, real server over stdio, cached Chromium):
  **22/22 passed, 0 failed** (14 before; +8 round-48 checks).

Not run: `npm run check:app` (downloads `mcp-app-check` from GitHub; network unavailable), `npm run check:git`, a
Docker rebuild, any live MCP host, and a screen reader (axe-core and Chrome's accessibility tree stand in).

The browser gates waited about an hour for the machine-wide headless lock, which a long sibling job
(`/tmp/e2e-wave15.sh`, a skydive e2e batch) held from 16:46; nothing in this branch held it while idle.
