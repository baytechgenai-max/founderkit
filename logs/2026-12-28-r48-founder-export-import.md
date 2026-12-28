# 2026-12-28, round 48: workspace file export and import (`export_workspace`, `import_workspace`)

Branch `r48/founder-export-import` (worktree `.claude/worktrees/r48-founder-export-import`) from local `main`
`9628eff` (39 tools: 35 model + 4 view-only). Cache copy `~/.cache/vibe-r14/r48-export-import` for the gates (a copy
of the worktree with the main checkout's `node_modules` entries linked and `@founderkit/core` linked to its own
`code/`). Node 24.22, further runs at nice 19.

## What was asked

Cross-format export/import round-trips (JSON/Markdown/CSV/HTML) — user-visible depth. Survey the export/import
matrix, pick the highest-value gap that completes a round-trip (or a missing format the docs promise), implement it
with the repo's conventions (zod schema, report text, tool registration, core in `code/src`, strict validation,
read-only unless the import tools save), failing-first tests proving the round-trip and clean refusals, update every
tool-count assertion (39 -> N), docs and a log.

## The gap chosen, and why

Survey of the matrix before this round:

- Cap table: `export_ocf` + `fk_import_holders` (`ocf`) and `export_cap_table_csv` + `import_cap_table_csv` (CSV
  round trip) — but the OCF import is view-only, and both leave things out (OCF: pro rata rights, note maturity
  dates, uncapped participation, the modelled rounds; CSV: preferred terms, pro rata, SAFEs, notes, pool, round).
- Runway / vesting: `export_financials_csv` (`runway` | `cap_table` | `vesting` | `all`) is read-only, with no
  import of its own; `import_financials` / `import_subscriptions` / `import_stripe` read accounting and billing
  exports, not FounderKit's own files.
- Presentation: `export_summary` (HTML) and `export_investor_update` (HTML | Markdown) are read-only documents, not
  data.
- **Whole workspace: nothing.** The web demo's Export downloads the workspace file (`~/.founderkit/workspace.json`'s
  exact format) and its Import reads one back, and the README promises "export the workspace file to keep a copy (it
  is the same file an install keeps, so you can move to your AI chat later)" — but the MCP server had no tool to
  export or restore it. A founder on the browser demo could not bring their company into the chat; a chat user
  could not back up everything (profile, runway rows, metrics, pipeline, investor updates draft and sent) before
  `reset_workspace` (which deletes everything), nor move to another machine except by hand-copying the file.

So this round adds **`export_workspace` + `import_workspace`**: the whole workspace as one portable JSON file, the
same format the store writes and the web demo exports, so demo -> chat, chat -> backup -> chat and machine ->
machine all round-trip through the model (works in terminal hosts with no view too). It is the only export that
carries everything (company stage, hires/raises/one-offs, preferred terms, pro rata, grants with vesting, pool,
SAFEs, notes, the round, later rounds, offers, secondaries, metrics, pipeline, sent updates and the update draft).

## What landed

### Core (`code/src/workspace-file.ts`, re-exported from `@founderkit/core`)

- `WORKSPACE_FILE_VERSION = 1`, `MAX_WORKSPACE_CHARS = 5_000_000` (the web demo refuses files over 5 MB).
- `workspaceFileSlug(name)` / `workspaceFileName(companyName, asOf)` -> `founderkit-<slug>-<YYYY-MM-DD>.json`, the
  same name the web demo's Export uses: lowercase Latin letters and digits, runs of anything else as one dash, no
  dash at either end, at most 40 characters, `company` when nothing is left.
- `exportWorkspaceFile(ws, { asOf })` -> `{ fileName, text, bytes, counts }`. `text` is
  `${JSON.stringify(ws, null, 2)}\n` — the bytes `Store.write` writes to `workspace.json`; `bytes` is its UTF-8
  length; `counts` are the row counts (holders, optionGrants, safes, notes, hires, raises, oneOffs, investors,
  sentUpdates). Pure: reads `ws`, never changes it.
- `describeWorkspaceFileCounts(counts)` -> "2 shareholders, 1 option grant, 1 SAFE, 1 convertible note, 1 hire,
  1 raise, 2 one-off costs, 1 investor, 1 sent update" (zero lists left out; "no rows yet" when all are 0).
- `parseWorkspaceFile(text)` -> `{ ok: true, file } | { ok: false, errors }`, never throws. Refuses, listing every
  problem: an empty text ("The workspace file is empty."), not JSON ("That is not valid JSON: ..."), JSON that is
  not an object, a `version` other than 1 ("This workspace file has version 2; this FounderKit reads version 1."),
  an object with none of `company`, `runway`, `capTable` or `metrics`, and any of `company`, `runway`, `capTable`,
  `metrics`, `pipeline`, `updates` that is not a JSON object (naming the type found). Accepts a missing version,
  extra top-level keys (older/newer files) and a file with only one data section.
- `code/test/workspace-file.test.ts`: 13 tests (file name and slug edge cases; the bytes equal the store's format;
  UTF-8 byte count; round trip export -> parse; counts and words; every refusal and the order of the checks).

### Backend

- `backend/src/tools/workspace.ts`: `registerWorkspaceTools` ->
  - `export_workspace` (title "Export the workspace file (backup)", `READ_ONLY`, `_meta.ui` the overview view,
    `modelInput({})`): `store.load()`, `exportWorkspaceFile(ws, { asOf: isoDate() })`, note (with the sample caveat
    when the bundled sample is saved), `payload('overview', ws, note, { workspaceExport: { fileName, bytes, counts,
    isSample } })`, the JSON attached as a `file:///<name>` resource with mimeType `application/json`.
  - `import_workspace` (title "Import a workspace file (restore a backup)", `OVERWRITE`, `_meta.ui` the overview
    view): `workspaceImportSchema = modelInput({ json: string 1..5,000,000, save?: boolean })`. `parseWorkspaceFile`
    first: on errors `fail('Nothing was imported or changed.\n' + errors, { workspaceImport: { ok: false, errors } })`
    and nothing is written. A file that passes goes through the store's own `repairWorkspace` (the repair
    `Store.read` runs on a hand-edited or older file); `droppedRows(file, repaired)` counts, per list, rows the
    repair could not read (a shareholder with no name, a SAFE/note with no investor, a sent update with no figures
    or date, a hire/raise that is not an object...), and each is listed: `Left out: 1 of 3 shareholder rows in the
    file were not valid and were left out.` Without `save`: preview (`Preview, nothing saved yet.` / what the file
    holds / what the saved workspace holds and whether it is already the same / the sections that differ (company
    profile, runway, cap table, SaaS metrics, pipeline, investor updates) / rows left out / the next call). With
    `save: true`: `store.update` replaces the whole workspace (the store still keeps an unreadable `workspace.json`
    aside as `workspace.json.corrupt-<time>-<pid>-<n>` before writing, and sets `updatedAt` to the save's time).
    A file exported from the bundled sample is saved as the sample and the note says the next chat save replaces it.
    `structuredContent.workspaceImport`: `{ preview, ok, company, currency, stage, isSample, counts, current:
    { company, currency, isSample, counts }, dropped, changed, changedSections }`.
- `backend/src/server.ts`: registers `registerWorkspaceTools` beside `registerStarterTools`.
- Tests: `backend/test/workspace-backup.test.ts` (17: schemas and unknown field; export is byte-for-byte the
  store's `workspace.json` and read-only; the sample export writes nothing; export -> import round trip into a
  different workspace restores every section and the section revisions, preview writes nothing; "already the
  same"; a hand-made file with no version/pipeline gets the defaults; invalid rows are left out, listed and counted;
  a sample file is saved as the sample; six refusal cases leave the workspace byte for byte the same; schema
  refusals; `droppedRows`; an unreadable `workspace.json` is kept aside), `backend/test/server.e2e.test.ts` (+2
  stdio e2e: full export -> reset -> preview -> save round trip with the same section revisions; refusals and
  unknown field), `backend/test/readonly.test.ts` (`export_workspace` picked up by the read-only sweep),
  `backend/test/http.e2e.test.ts` + `backend/test/http.server.test.ts` (39 -> 41), `infra/app-check.calls.json`
  (+2: `export_workspace: {}`, `import_workspace: { json: ..., save: false }`).

## Docs

- `README.md`: intro sentence (paste the web demo's file to the assistant and ask it to import the workspace file),
  Overview row, two Things to say bullets, tools table rows for `export_workspace` and `import_workspace`, a new
  "Workspace file (backup and restore)" section (file name, bytes, what it holds, strict checks, repair, rows left
  out, preview vs save, structuredContent, what the other exports leave out), and a limits bullet.
- `docs/ACCURACY.md`: round-48 Last reviewed line.
- `docs/DEMO.md`: the Export/Import paragraph now names the chat tools.
- `docs/LAUNCH.md`: tool count 39 -> 41 (37 for the model, 4 view-only) / HTTP 41 tools.
- `CHANGELOG.md`: 0.1.0 bullet. `STATUS.md`: top entry. This log.

## Gates (merged tree, cache copy `~/.cache/vibe-r14/r48-export-import`)

- `npm run verify` through `heavy.sh founder`: typecheck clean (code, backend, frontend); vitest **169 files,
  2,461 passed, 1 skipped (2,462)** (main: 167 files, 2,429 passed, 1 skipped; +2 files, +32 tests), exit 0;
  `npm run build` ok (frontend `dist/app.html` **770,105 bytes / 770.10 kB / 223.60 kB gzip**, unchanged from main —
  no frontend change; backend `dist/index.js` 2,489,174 bytes / 2.4 MB); `npm run demo:build` ok (`host.js`
  1,439,904 bytes, `app.html` 770,105 bytes).
- `npm run demo:check` (browser, under `heavy.sh founder lockf -t 600 /tmp/headless-browser.lock`; cache copy of
  `check.mjs` patched to the cached Playwright Chromium 1255 binary with `--use-mock-keychain
  --password-store=basic`, `PLAYWRIGHT_CORE` from `~/.cache/vibe-r18/check/node_modules/playwright-core`):
  **86/86 passed, 0 failed**.
- `npm run check:pack`: **passed** — 5 files, **742.8 kB packed**, 3.3 MB unpacked, **41 tools** over HTTP,
  `/health` 200 `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` answered, SIGTERM exit 0.
- Not pushed or merged by this branch.

## Limits / not done

- The import replaces the whole workspace (no merge mode); without `save: true` it only previews. `updatedAt`
  becomes the import save's time.
- The file is validated at the top level (version, data sections present, section types) and then repaired the way
  an install reads a hand-edited file: values are clamped/defaulted by `repairWorkspace` (not refused), and rows
  that cannot be read at all are left out and listed; it does not list every clamped field.
- No view button of its own: `export_workspace` attaches the file (the host saves it), `import_workspace` takes
  the file's text; the web demo keeps its own Export/Import buttons (same format).
- Not in scope: an OCF import tool for the model (`import_ocf`), a Markdown/JSON form of `export_summary`, and a
  financials-CSV import.
