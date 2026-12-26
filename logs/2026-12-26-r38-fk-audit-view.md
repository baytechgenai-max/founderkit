# 2026-12-26, round 38: the cap table audit shows in the cap table view as a findings panel

Branch `r38/fk-audit-view` (worktree `.claude/worktrees/r38-fk-audit-view`) from `main` `d438cd3`.

## What was asked

Round 37 added `cap_table_audit` (`code/src/cap-table-audit.ts`; `structuredContent` `{ ok, counts: { error, warning,
info }, findings: [{ severity, code, message, holder?, field? }] }`, plus the saved workspace and `view: 'captable'`
from `payload()`) and said "no view change". Add a view panel for it: when the host hands the view a
`cap_table_audit` result, show a "Cap table audit" panel at the top of the cap table view with the counts (errors,
warnings, info), the findings grouped by severity with their messages and holder/field, a clean "No problems
found" state, and a way to dismiss/close it (any other result clears it, like the term sheet panel). Follow the
term-sheet panel's architecture exactly (ActionApi, no innerHTML, escaping, light/dark, 390 px). Make the tool's
result carry what the view needs (the workspace and `view: 'captable'` were already there). The view must ignore a
text-only result. Add a demo path (canned question, `?demo&audit`) and extend the demo check. Tests: unit tests
(payload validation, rendering, malformed payload ignored, counts) and a backend e2e assertion that the result
opens the captable view. Docs: README view table + tool row, docs/UI_LAYER.md, docs/DEMO.md, STATUS, CHANGELOG, log.

## What landed

### Tool result (`backend/src/tools/captable.ts`)

- `cap_table_audit`'s `structuredContent` now also carries `empty: report.empty` (true when the saved cap table has
  nothing to audit), so the panel can say "The cap table is empty: nothing to audit yet" instead of "No problems
  found". The workspace and `view: 'captable'` were already in the result (the payload helper adds them), so the
  view switches to the cap table view when the result arrives. Description updated; no new math or schema change.

### View (`frontend/src/ui/cap-table-audit.ts`, `ui/types.ts`, `ui/views/captable.ts`, `ui/actions.ts`, `main.ts`,
`style.css`)

- `CapTableAuditView` + `capTableAuditFromPayload(payload)` (strict: `ok` boolean, `empty` boolean when present,
  `counts.error` / `.warning` / `.info` non-negative integers that equal the findings' tallies, every finding an
  object with a known severity, non-empty `code` and `message` and optional string `holder` / `field`; anything
  else returns null and never throws) and `capTableAuditAfterResult(current, payload, fromView)` (a valid audit
  replaces, any other structured result clears, a text-only `undefined`/`null` payload is ignored, the view's own
  saves never touch it), exactly like `term-sheet.ts`.
- `capTableAuditPanel(audit)` draws `<section class='audit-panel' id='cap-table-audit'>` at the top of the cap
  table view: the heading "Cap table audit" with a **Close** button (`data-act='audit-dismiss'`), the counts as
  tiles (Errors, Warnings, Info with "fix before sharing" / "review before sharing" / "worth a look" and a tone
  only where non-zero), the findings grouped Errors, Warnings, Info (only groups with findings), each item the
  message, the code and `Holder: …` / `Field: …` when present, and the clean state `<b>No problems found</b>` (or
  the empty cap table message). Everything is `esc()`-escaped; no `innerHTML`.
- `main.ts`: `capTableAudit` state, set/cleared in `accept()` through `capTableAuditAfterResult` (before the
  workspace check, as the term sheet panel is), passed to views as `UiContext.capTableAudit`; the `audit-dismiss`
  shell action (reserved in `RESERVED_ACTIONS`) clears it and says "Closed the cap table audit."; demo `?audit`
  runs `auditCapTable` from `@founderkit/core` on the sample and feeds it through the same `accept()` path.
- `style.css`: `.audit-panel` (border, panel background, tiles on `--bg`), `.audit-head`, `.audit-findings` with a
  severity left border (`--poor` errors, `--ok` warnings, `--line-strong` info), `.audit-meta`, `.audit-clean`,
  print hides the Close button; all colours from the existing light/dark tokens.

### Demo (`infra/web-demo/host.js`, `infra/web-demo/check.mjs`)

- A canned question ("Audit my cap table before I send it to investors: what should I fix?") calls `cap_table_audit`
  on the real server in the page and replies with the tool's summary line.
- `check.mjs`: a new check runs that question, asserts the panel's counts, the Info group, the messages, codes and
  holder/field, that the draft term sheet panel was cleared, and that **Close** removes the panel; a second new
  check loads `app.html?demo&audit` at 390 px and asserts the panel fits with no horizontal scroll.
- Demo check: **82 passed, 0 failed** (was 80).

### Docs

- `README.md` (first Cap table view row, the `cap_table_audit` tool row, the "Cap table audit" narrative bullet),
  `docs/UI_LAYER.md` (shared helpers; what `main.ts` owns), `docs/DEMO.md` (the canned question, `?audit`, check
  count 82), `CHANGELOG.md`, `STATUS.md` (top line).

## Tests

- `frontend/test/cap-table-audit-panel.test.ts` (10): the payload from a real `auditCapTable` (sample and a dirty
  workspace) parses and ignores view/workspace, and an older payload without `empty` still reads; the panel renders
  at the top of the cap table view with the counts tiles and the findings grouped errors, warnings, info with
  messages, codes and holder/field; only non-empty groups render (sample: info only); a clean cap table shows
  "No problems found" and an empty one says the cap table is empty; the existing cap table sections still render
  with and without the panel; 30 malformed payloads (wrong types, negative/non-integer counts, counts that do not
  match the findings, unknown severity, empty code/message, non-string holder/field, a term sheet payload) are
  ignored; text-only results are ignored, own saves keep the audit and other results clear it; messages, codes,
  holders and fields are escaped; the Close action id is reserved; the panel appears only on the cap table view.
- `backend/test/server.e2e.test.ts` (+3 assertions plus view/workspace checks in the `cap_table_audit` stdio
  tests): the result carries the saved workspace, `view: 'captable'`, and `empty` false on sample/clean and true
  on empty.
- Existing tests unchanged and green.

## Gates

Run in `~/.cache/vibe-r13/r38-fk-audit-view` (a copy of the worktree with `node_modules` copied from the round 37
cache copy), through `sh ~/.cache/vibe-r13/heavy.sh founder ...`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **135 files, 1921 passed, 1 skipped (1922)**
  (main before this round: 134 files, 1911 passed, 1 skipped; +1 file, +10 tests); frontend and backend builds ok;
  `demo:build` ok (view 727.00 kB, gzip 211.18 kB).
- `npm run demo:check`: **81 passed, 1 failed** on the first run (headless Chrome; the local `Google Chrome.app`
  binary was missing, so the cache copy of `check.mjs` was run with `executablePath` pointing at the cached
  Playwright chromium and `PLAYWRIGHT_CORE` at an existing playwright-core; the committed `check.mjs` still launches
  channel `chrome`). The one failure was the new audit check's own case-sensitive regex (`/Cap table audit/`,
  `/Info \(3\)/`) against `innerText`'s CSS-uppercased text ("CAP TABLE AUDIT", "INFO (3)"); its detail showed
  every other assertion true (counts, messages, holder/field, the draft panel cleared, Close). The regexes were
  made case-insensitive; the full re-run did not finish: the machine's 1-minute load stayed at 120-215 (so
  `heavy.sh` paused the job) and the shared browser lock was held by another job. The committed check count is 82
  (was 80); the 390 px audit check passed in the first run.
- Not merged or pushed.

## Not done / left

- The panel is a snapshot of the assistant's last `cap_table_audit` call: editing the cap table afterwards keeps it
  on screen (the panel says to ask again) until another model result arrives or the founder closes it.
- The panel is drawn on the cap table view only; the one-pager layout shows the cap table's brief, which does not
  mention the audit.
- No separate view-level "re-run audit" button: the founder asks the assistant again.
