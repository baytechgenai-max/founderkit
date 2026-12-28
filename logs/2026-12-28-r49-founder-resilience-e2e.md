# 2026-12-28, round 49: resilience and UX E2E for the round-48 workflows

Branch `r49/founder-resilience-e2e` (worktree `.claude/worktrees/r49-founder-resilience-e2e`) from local `main`
`a2b04c5` (round-48 merged tree: 41 tools, 171 test files / 2,500 passed). Cache copy
`~/.cache/vibe-r14/r49-founder-resilience-e2e` for the gates (a copy of the worktree with the main checkout's
`node_modules` entries linked, `@founderkit/core` linked to its own `code/`, and a `git init` so `install.test.ts`'s
`check-attr` test runs instead of skipping). Node 20.19.4, heavy runs through `heavy.sh founder` at nice 19,
headless Chrome (Chromium 1255) under `lockf /tmp/headless-browser.lock` with `--use-mock-keychain
--password-store=basic` and a throwaway profile.

## What was asked

1. Corrupt / truncated / older-schema workspace file recovery tests and atomic write safety for
   `~/.founderkit/workspace.json` (`Store`, `repairWorkspace`) and `import_workspace` — add the missing tests, fix
   any bug found.
2. Interactive Playwright E2E + 390 px mobile + keyboard a11y for the round-48 workflows (Grant planner panel;
   workspace export/import flow), extending `frontend/scripts/browser-check.mjs`, `backend/scripts/view-e2e.mjs`
   and `infra/web-demo/check.mjs` where coverage was missing, and running `browser-check.mjs --axe`.
3. Docs claims check (README, `docs/UI_LAYER.md`, STATUS numbers vs reality).
4. Every real bug: failing-first test, then the smallest safe fix.
5. CHANGELOG, STATUS, this log.

## What was found and fixed (three real bugs)

1. **A workspace file saved with a UTF-8 BOM was refused / treated as corrupt** (`code/src/workspace-file.ts`,
   `backend/src/store.ts`, `infra/web-demo/host.js`). An editor such as Windows Notepad saves UTF-8 with a leading
   BOM (`\uFEFF`), and JSON.parse rejects it. `import_workspace` refused a BOM-prefixed export as "That is not valid
   JSON", the web demo's Import said "is not a JSON file", and an install reading a BOM-prefixed `workspace.json`
   showed the bundled sample and moved the founder's file aside as `workspace.json.corrupt-*` on the next save —
   while the repo's CSV, YAML and OCF importers all accept a BOM. Fix: strip a leading `U+FEFF` before parsing in
   `parseWorkspaceFile`, in `Store.read` (bytes on disk stay as they are until the next save writes the store's own
   text) and in the web demo's import handler. A BOM with nothing after it is "The workspace file is empty."; a
   BOM anywhere else is still not JSON. CRLF line endings already worked and are now pinned.
2. **Rows with an empty required label survived the repair** (`backend/src/store.ts`). `repairHolder`, `repairSafe`
   and `repairNote` only checked `typeof … === 'string'`, so a hand-edited or imported row `{ "name": "" }` (a
   shareholder), `{ "investor": "" }` (a SAFE) or `{ "investor": "" }` (a convertible note) was kept and saved —
   although the tool schemas require at least one character (`z.string().min(1)`) and the view's `fk_save_section`
   / row schemas refuse to save such a row back (the founder got a raw schema message on the next edit).
   `repairInvestor` already required a non-empty name. The three repairs now leave out an empty string, so
   `import_workspace` lists it in its `Left out:` lines and the saved workspace has no blank-labelled rows. An
   **option grant** row being filled in keeps its empty holder: the view saves such a row on purpose
   (`server.e2e.test.ts` "the view saves an option grant list, including a row being filled in" pins it), so
   `repairGrant` is unchanged.
3. **View startup race: the 1.5 s fallback reload could overwrite the model's tool result** (`frontend/src/main.ts`).
   For hosts that re-mount a view without replaying the tool result, the view calls `fk_get_state` 1.5 s after it
   connects if no state has arrived (`if (state) return;`). The reply was accepted unconditionally: when the model's
   first tool result arrived while that request was in flight (a slow or busy host — or a paused process), the late
   `fk_get_state` reply replaced the state and switched the view back to the Overview, losing the view the result
   opened. Found when `view-e2e.mjs` failed on a heavily loaded machine: `runway_simulator` arrived after the
   fallback fired, `fk_get_state` (`view: 'overview'`) landed after it, and the Runway cash field was gone. Fix:
   `if (!state) accept(res.structuredContent)` in the fallback's `.then`. `view-e2e.mjs` now reproduces the race
   deterministically: it holds the fallback reply 2.5 s so it lands after `runway_simulator`, and checks the view
   stays on Runway with its value.

## Tests added (failing first)

- `code/test/workspace-file.test.ts` (+2 tests, and 2 more version assertions in the existing one):
  - a file saved with a UTF-8 BOM (and CRLF) parses to the same object; a BOM alone (or a BOM and spaces) is empty;
    a BOM inside the text is still not JSON;
  - an exported file cut off at **every** offset that drops content is refused with exactly one plain sentence
    (`That is not valid JSON: …`, no stack, never throws); the full text minus only its final newline still parses;
  - a `version` of `null` or `true` is refused like any other non-1 version.
- `backend/test/store.test.ts` (+5 tests, 47 in the file):
  - a `workspace.json` saved with a UTF-8 BOM loads its rows (not the sample), is left byte for byte as it is on
    read, and the next save writes plain JSON with no corrupt backup;
  - a `workspace.json` cut off at 9 interesting offsets (0, 1, 2, 17, 25%, 50%, 75%, len-2, len-1) reads as the
    sample without touching the file, and the next save keeps the cut-off file as `workspace.json.corrupt-*` and
    writes a valid workspace (the full file minus its final newline loads normally);
  - a save whose rename fails (ENOSPC) leaves the old `workspace.json` byte for byte the same, with no `.tmp` or
    `.lock` behind, and the next save works;
  - older-schema top-level shapes (wrong-typed `runway` / `capTable` / `metrics` / `pipeline` / `updates`, a string
    `version`, unknown keys) repair without throwing and save as the current shape without the old keys;
  - empty-string row labels (holder name, SAFE investor, note investor) are left out, valid rows kept, and an
    option grant row being filled in keeps its empty holder.
- `backend/test/workspace-backup.test.ts` (17 -> 24 tests):
  - +3 refusal cases (`runway` as a string, `company: null`, `metrics: 5`) each refused with `save: true` leaving
    the saved workspace byte for byte the same;
  - an export cut off at 6 offsets is refused with `save: true` (`Nothing was imported or changed.` + reason, no
    stack) and leaves the saved workspace byte for byte the same;
  - a BOM + CRLF export previews without writing, then `save: true` restores every row and writes the file
    without a BOM;
  - rows with an empty name/investor (holders, SAFEs, notes) are listed in the preview's `Left out:` lines and
    counted in `structuredContent.workspaceImport.dropped`, and are not in the saved workspace;
  - a partial `.tmp` file left by a crashed save is untouched by a preview and removed by the next import save,
    which writes a whole valid file.

## Browser checks extended

- `frontend/scripts/browser-check.mjs` (+2 Grant planner checks, 65 -> 67):
  - at 390 px the panel fits, no two controls and no two blocks overlap (parent/child containment excluded), every
    control stays inside the viewport, and both tables are named focusable scroll regions (`role=region`,
    `tabindex=0`); a first run of this check caught the check itself counting `.gp-list` against its own rows;
  - keyboard only: Enter on the focused Add button adds a row and focuses its name field; Enter on that row's
    remove button removes it and moves focus to the next remove button.
- `backend/scripts/view-e2e.mjs` (+3 checks, 22 -> 25):
  - a cut-off workspace file sent through `import_workspace` with `save: true` is refused with plain text and no
    stack; the status line says "The last FounderKit call failed: Nothing was imported or changed. That is not
    valid JSON: …", the saved `workspace.json` is byte for byte the same and the view still shows the company;
  - the Grant planner at 390 px inside the real host (iframe set to 390 px): the panel fits, no controls or blocks
    overlap, every control is inside the viewport, both tables are named focusable regions; the iframe is
    restored to 960 px afterwards;
  - the startup race (see bug 3): the host holds the fallback `fk_get_state` reply 2.5 s and checks the view stays
    on the Runway view the model opened.
- `infra/web-demo/check.mjs` (+3 checks, 86 -> 89): a cut-off export is refused in plain words with no stack and
  nothing replaced; a BOM-prefixed file whose shareholder row has an empty name imports (the blank row left out by
  the shared repair); the exported file imports back afterwards.

## Docs claims

- README: the 41 tool rows (37 model tools across the table + the 4 view-only sentence) and the 5 prompts match the
  server; the workspace file section now says a leading UTF-8 BOM and CRLF line endings are accepted (and an
  install's `workspace.json` may have a BOM) and that an empty name or investor counts as none.
- `docs/UI_LAYER.md`: the grant planner and `view-e2e` paragraphs and numbers updated (browser check 67/67,
  `view-e2e` 25/25).
- `docs/ACCURACY.md`: round-49 "Last reviewed" line (no math changed).
- `docs/LAUNCH.md`: 41 tools (37 + 4), 5 prompts — still correct.

## Gates (scratch copy `~/.cache/vibe-r14/r49-founder-resilience-e2e`, Node 20.19.4)

- `npm run verify` (final tree, cache copy with a `git init` so `install.test.ts`'s `check-attr` test runs): typecheck
  clean (code, backend, frontend); vitest **171 files, 2,514 passed, 0 skipped** (round-48 merged tree: 171 files,
  2,500 passed; +14 tests, no new file); `npm run build` ok (frontend `dist/app.html` 805,176 bytes, Vite reports
  805.17 kB / 233.57 kB gzip; backend `dist/index.js` 2,490,357 bytes / 2.4 MB); `npm run demo:build` ok (`host.js`
  1,440,467 bytes, `app.html` 805,176 bytes). Exit 0.
- `npm run check:pack` (final build): passed — 5 files, **753.3 kB packed**, 3.3 MB unpacked, **41 tools** over HTTP,
  `/health` 200 `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` answered, SIGTERM exit 0.
- `frontend/scripts/browser-check.mjs --axe` (final build, axe-core 4.14.1 from a cache copy, cached Chromium 1255 via
  a scratch `--chrome` wrapper adding `--use-mock-keychain --password-store=basic`, under
  `lockf /tmp/headless-browser.lock`): **67 passed, 0 failed** (65 before; +2 Grant planner checks). axe: no serious
  or critical violations; 34 moderate `region` findings across 36 route×theme runs (the page `.banner` sits outside a
  landmark; pre-existing, not a regression).
- `backend/scripts/view-e2e.mjs` (final build, real server over stdio, same Chromium): **25 passed, 0 failed** (22
  before; +3 checks: the startup `fk_get_state` race, a cut-off workspace file, the Grant planner at 390 px in the
  host).
- `npm run demo:check` (final build; `check.mjs` patched only in a cache copy to point Playwright at the cached
  Chromium 1255 with the mock-keychain flags; `PLAYWRIGHT_CORE` from the cache): **89 passed, 0 failed** (86 before;
  +3 checks).
- Environment note: the shared machine was busy during the gates (Dota 2 at ~800% CPU and other round-49 agents'
  suites and browser jobs, which also queue on the same headless lock). Two earlier full `npm run verify` attempts on
  the same tree failed only in pre-existing wall-clock-sensitive tests — `lock.litter.test.ts`'s 200 ms lock
  stale-time fence, `store.test.ts`'s lock-age waits and `setup.test.ts`'s child-process spawn (94 s) — when
  `heavy.sh` paused the job at load > 120; the same files passed individually (`lock.litter.test.ts` 16/16,
  `store.test.ts` 47/47) and the final full run above passed cleanly. One `browser-check` run sat 4 minutes on a page
  at ~0% CPU (stopped and re-run; the re-run passed); one `view-e2e` run on the pre-fix build exposed the startup
  race (bug 3).
- Not pushed or merged by this branch.

## Limits / not done

- Not run: a live MCP host (Claude, ChatGPT, VS Code), a Docker rebuild, `npm run check:app` (downloads from
  GitHub), a screen reader (axe-core 4.14.1 and Chrome's accessibility tree stand in).
- Only Chrome (Chromium 1255 / `Google Chrome for Testing`) ran the browser checks; no Safari or Firefox pass.
- The store's own `workspace.json` with a `version` other than 1 still loads (repaired to version 1) — only
  `import_workspace` refuses another version. This is existing behaviour and was left as it is; a future-version
  file saved by a newer install would still be rewritten as version 1 by this one.
- `repairWorkspace` caps notes (100), option grants, later rounds, offers, secondaries and sent updates (36) but
  not holders (schema max 1,000), SAFEs (100), hires (200), raises (50) or one-offs (100): a hand-crafted file can
  keep more rows of those lists than a tool save accepts (`ROW_LIMITS` in `rows.ts`). Left for the parser
  hardening round; `import_workspace` is bounded by the 5,000,000-character file limit.
- Huge but finite numbers (e.g. `1e308` shares or SAFE amounts) survive the repair (only some fields clamp to
  1e12); probed: the tools still answer with clean text, `computeCapTable` refuses SAFE-heavy ones with its own
  sentence and the view catches core errors, so nothing crashed, but they are not clamped.
- Whitespace-only labels (`"   "`) are still accepted (they pass zod's `min(1)` on tool saves, so dropping them in
  the repair would lose a tool-saved row on reload); only the empty string is left out.
- The Grant planner draft is still view-only (unchanged from round 48).
