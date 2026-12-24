# 2026-12-24, round 37: the draft term sheet shows in the cap table view as a copyable panel

Branch `r37/fk-term-sheet-view` (worktree `.claude/worktrees/r37-fk-term-sheet-view`) from `main` `88516ab`.

## What was asked

Round 36 added `term_sheet_draft` (`code/src/term-sheet.ts`; `structuredContent`: company, round, ownership, terms,
warnings, markdown; the text output is the Markdown draft) and opened the cap table view, but the view had no panel
for it. Add a view section/panel that renders the draft when the host shows a `term_sheet_draft` result: the round
numbers, the ownership before/after table, the key terms with their plain-English notes, the warnings, and the full
Markdown in a copyable block with a "Copy Markdown" button (clipboard API with a select + `execCommand` fallback;
the copied text equals `structuredContent.markdown` exactly), plus a "Download .md" button through the view's
existing download helper. Follow the view's action/section architecture (ActionApi, action registry, theme tokens,
no innerHTML, text nodes only, escaping, light and dark, 390 px phone). A text-only result (no `structuredContent`)
must be ignored without breaking. Add a demo path so the browser demo shows the panel, and extend the view tests:
the panel renders the draft, the copy button copies the exact Markdown, a malformed payload is ignored, and the
existing sections still render. Docs: README view table, UI docs, STATUS, CHANGELOG, log; keep every existing test
green.

## What landed

### Core (`code/src/term-sheet.ts`, re-exported from `@founderkit/core`)

- New `termSheetKeyTermNotes(terms: TermSheetKeyTerms): TermSheetKeyTermNote[]` (`{ name, value, note }`): the six
  key terms in draft order with their plain-English notes. `buildTermSheetDraft` now writes the Markdown's
  `## Key terms` lines from it, and the view's panel calls the same function with the structured `terms`, so the
  panel and the document say the same thing without duplicating the wording in the frontend. The Markdown output is
  byte-identical; no new math, no schema or `structuredContent` change.

### View (`frontend/src/ui/term-sheet.ts`, `ui/types.ts`, `ui/views/captable.ts`, `main.ts`, `style.css`)

- `TermSheetDraftView` + `termSheetFromPayload(payload)` (strict: company, every round number finite, every
  ownership row, the terms object including anti-dilution type, board seats / pro rata / pay-to-play null-or-value,
  warnings as strings, non-empty markdown; anything else returns null and never throws) and
  `termSheetAfterResult(current, payload, fromView)` (a valid draft replaces, any other structured result clears, a
  text-only `undefined`/`null` payload is ignored, the view's own saves never touch it).
- `termSheetPanel(draft, currency)` draws the panel (`<section id='term-sheet-draft'>`) at the top of the cap table
  view: the round as tiles (round + investor, amount, pre-money, price per share, post-money, new shares, fully
  diluted before → after, option pool after with top-up), the ownership table before and after with the Total row
  (holder, kind, shares and % before/after), the key terms list (`name — value` and the note), the warnings (or
  "None from the cap table model."), and the Markdown in a read-only textarea whose value is exactly `markdown`
  (a leading newline is added so the HTML parser's newline-stripping leaves any Markdown unchanged). Everything is
  `esc()`-escaped; no `innerHTML`.
- Actions: `ts:copy` (registered through `registerAction`; reads `#ts-markdown`'s value, `navigator.clipboard.
  writeText`, falling back to `focus()` + `select()` + `document.execCommand('copy')`, with status "Copied the term
  sheet Markdown." or "The Markdown is selected: press Ctrl+C (Cmd+C on a Mac) to copy it.") and the shell action
  `export-term-sheet` in `main.ts` (`downloadTermSheet`: the exact Markdown as `text/markdown`, file name
  `<company>-term-sheet-draft.md`, through `app.downloadFile` when the host offers it and `saveFromPage` otherwise).
- `main.ts`: `termSheetDraft` state, set/cleared in `accept()` through `termSheetAfterResult` (before the workspace
  check, so a draft-only payload still opens the panel), passed to views as `UiContext.termSheet`; the view's own
  saves (`fromView`) keep it; demo `?termsheet` builds a draft from the sample with `buildTermSheetDraft` and feeds
  it through the same `accept()` path.
- `style.css`: `.ts-panel` (border, panel background, tiles on `--bg`), `.ts-terms`, `.ts-warnings`, `textarea.
  ts-markdown` (monospace, wraps, resizes), print hides the buttons; all colours from the existing light/dark
  tokens.

### Demo (`infra/web-demo/host.js`, `infra/web-demo/check.mjs`)

- A canned question ("Draft a term sheet for a $6M Series A at $24M pre with a 10% pool, 1x non-participating,
  broad-based anti-dilution, a 3-person board with 1 investor seat and full pro rata, for my lawyer to review.")
  calls `term_sheet_draft` on the real server in the page and says what the panel shows.
- `check.mjs`: the main browser context grants clipboard read/write; a new check runs that question, asserts the
  panel's round numbers, ownership rows, key terms with notes, warnings and Markdown, clicks **Copy Markdown** and
  reads the clipboard back (equal to the textarea's exact value); a second new check loads
  `app.html?demo&termsheet` at 390 px and asserts the panel fits with no horizontal scroll. Two existing `ask()`
  labels changed from `'Series A'` to `'Model a $6M Series A'` so the new prompt button is not a substring match.
- Demo check: **80 passed, 0 failed** (was 78).

### Docs

- `README.md` (first Cap table view row, the `term_sheet_draft` tool row, the "Draft term sheet" narrative bullet),
  `CHANGELOG.md`, `STATUS.md` (top line), `docs/UI_LAYER.md` (shared helpers; what `main.ts` owns),
  `docs/DEMO.md` (the canned question and `?termsheet`; check count 80), `docs/ACCURACY.md` (last reviewed; the
  draft panel reuses `termSheetKeyTermNotes` and adds no math).

## Tests

- `frontend/test/term-sheet-panel.test.ts` (10): the payload from a real `buildTermSheetDraft` parses; the panel
  renders the round numbers, every ownership row and the Total row, the six key terms with their notes, warnings and
  the Markdown (textarea value equals `markdown` exactly), plus Copy Markdown and Download .md; modeler warnings
  render and the existing cap table sections (Ownership, Priced round, Compare term sheets, OCF/CSV export, Exit
  waterfall, editors) still render with and without the panel; Copy Markdown writes `structuredContent.markdown`
  exactly through the clipboard API; no clipboard API, a refused `execCommand` and a rejected `writeText` fall back
  to select + `execCommand`; 25 malformed payloads, another tool's result and text-only results are ignored; the
  draft survives own saves and text-only results and clears on another model result; names, warnings and Markdown
  are escaped (no raw `<script>`, `<img>`, `</textarea>`; a leading-newline Markdown comes through exactly); file
  name slug; the panel appears only on the cap table view and every other view renders.
- `code/test/term-sheet.test.ts` (+2): `termSheetKeyTermNotes` lists the six terms in Markdown order and equals
  the Markdown's Key terms lines on the sample and on nine variants (defaults, pro rata 0 / 50 / 100, liquidation
  variants, narrow-based, board seats, pay-to-play common and lesser series); no top-up / no board seats / no pro
  rata / no pay-to-play wording.
- `backend/test/server.e2e.test.ts` (+2 assertions in the existing term sheet test): the result carries the saved
  workspace and `view: 'captable'` (what the panel relies on).
- Existing tests unchanged and green.

## Gates

Run in `~/.cache/vibe-r13/r37-fk-term-sheet-view` (a copy of the worktree with `node_modules` copied from the
round 36 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **132 files, 1839 passed, 1 skipped (1840)**
  (was 131 files, 1827 passed, 1 skipped; +12: 10 frontend + 2 core); frontend and backend builds ok;
  `demo:build` ok (view 711.70 kB, gzip 206.57 kB).
- `npm run demo:check`: **80 passed, 0 failed** (headless Chrome; the local `Google Chrome.app` binary was missing,
  so the cache copy of `check.mjs` was run with `executablePath` pointing at the installed Chrome for Testing and
  `PLAYWRIGHT_CORE` at an existing playwright-core; the committed `check.mjs` still launches channel `chrome`).
- Not merged or pushed.

## Not done / left

- The panel is a snapshot of the assistant's last `term_sheet_draft` call: editing the cap table afterwards keeps it
  on screen (the panel says to ask again to redraft) until another model result arrives.
- The panel is drawn on the cap table view only (where `_meta.ui` opens); the one-pager layout shows the cap
  table's brief, which does not mention the draft.
- No separate view-level "redraft" button: the founder asks the assistant again.
