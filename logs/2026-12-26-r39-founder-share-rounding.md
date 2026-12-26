# 2026-12-26, round 39: the view's share rounding follows the workspace state

Branch `r39/founder-share-rounding` (worktree `.claude/worktrees/founder-share-rounding`) from `main` `f5e7890`.

## What was asked

STATUS "Next queue" item 11 leftovers (view side):

1. the view's share-rounding message runs only on a DOM event — make it react to state
   changes, with tests;
2. `apportion()` is unused by the view — use it in the share display so rounding is
   consistent (or explain in the log if not applicable).

No backend tools were changed.

## What landed

### `frontend/src/ui/share-rounding.ts` (new)

- `roundWorkspaceShares(workspace)` returns `{ workspace, notes }`: a copy of the
  workspace with every share count a whole share from 0 to 10^13 (the rule the tools'
  schemas, the store's repair and a typed edit already apply) and one note per count that
  changed. It covers every share count in a workspace: holders' shares, `optionsGranted`,
  `optionPoolAvailable`, option grants' `shares` and `exercised` (a 0 exercise is dropped,
  as the store's repair and the editor do), secondary sales' `shares`, the round's
  `poolTopUp.shares` and each later round's `poolTopUp.shares` (a top-up that rounds to 0
  is removed, as entering 0 clears it in the view). Other numbers (prices, valuations,
  percentages) are untouched; the workspace handed in is never mutated; when nothing
  changed the same object comes back and `notes` is empty (the result is a fixed point).
- Each note has `selector` (the input's selector as `selectorOf()` in `main.ts` builds
  it), `label` ("Ada's shares", "Options already granted", "Pool top-up shares, later
  round 1", …), `from`, `to` and `message`. Non-finite or non-number values are left as
  they are (the server never sends them).
- `shareRoundingText(from, to)` is the message a typed edit has shown since optimize call
  9: "Shares are whole numbers; saved 3.", "Shares are limited to 0 to 10000000000000;
  saved 10000000000000." (over the bound) or "Can't be negative; saved 0.".
- `shareRoundingStatus(notes)` is the one-line status for a state change: "Share counts
  are whole numbers: Maya (CEO)'s shares 4500000.5 → 4500001; Options already granted
  600000.4 → 600000.".
- `wholeShareCount(n)` is the rounding used by the typed path too.

### `frontend/src/main.ts`

- `accept()` now runs `roundWorkspaceShares()` on every state it applies (a host
  `toolresult`, `fk_get_state`, a compact delta merged into the copy, a demo state, an
  imported state): the rounded workspace replaces the copy on screen, each note goes into
  the field-message map under the field's selector (painted after the render, linked with
  `aria-describedby`, note kind so not `aria-invalid`), and the status line and live region
  say the rounding for a host result. For the view's own save replies the note becomes the
  returned message (so `send()` shows it instead of "Saved"), keeping `dropFieldMessages()`
  ordering (old messages cleared first, the new notes kept).
- The DOM `change` handler now builds its message with the same helpers: a row's `shares`
  field uses `wholeShareCount()` and `shareRoundingText()`, and the four whole-share fields
  (`capTable.optionsGranted`, `capTable.optionPoolAvailable`, `round.poolTopUp.shares`,
  `later.poolTopUp.shares`) use `shareRoundingText()` for the note and the inline message.
  A typed fraction and a state change therefore show the same text; the other whole-number
  bounds (liquidation seniority, months) keep their own messages.
- Demo `?fractional`: loads the sample through the same `accept()` path with the first
  holder at 4,500,000.5 shares and 600,000.4 options granted, so the state path can be
  seen and driven in a browser.

### `frontend/test/share-rounding.test.ts` (new, 7 tests)

State path over all share positions (values, dropped 0 exercise/top-up, untouched prices
and valuations, input not mutated, note labels and messages); negative and over-bound
counts; pool top-up rounding to 0; whole workspace fixed point (same object, no notes);
every note's selector matches an input the cap table view renders (and the view shows the
whole count after, the fraction before), including the option-grant editor variant; typed
`clampTo` path and state path give the same message for 1.5, 0.4, 1e14 and -2; status line
for one and several notes.

### `frontend/scripts/browser-check.mjs`

New `shareRounding` suite (3 checks): a typed fraction in a shareholder's Shares field in
the demo build rounds to 4500001, shows "Shares are whole numbers; saved 4500001." under
the row and names it in the status; `?fractional` rounds the arriving state (4,500,000.5 →
4,500,001; 600,000.4 → 600,000) and puts the note in the status line and under the field.

### Docs

- `docs/UI_LAYER.md`: `ui/share-rounding.ts` in the shared helpers; the validation bullet
  says share rounding follows the workspace state; the browser-check list names share
  rounding and `?fractional`.
- `CHANGELOG.md`: one entry under 0.1.0.
- `frontend/src/ui/views/captable.ts`: the call-12 comment names `apportion()` as the
  rejected whole-column rounding.
- `STATUS.md`: top entry, a dated section under the optimize loop, and item 11 updated.

## `apportion()`: why it stays unused by the view

This is not applicable given the 2026-12-13 review (optimize call 12), which is still the
decision in force:

- Call 6 had the view round each ownership column as a whole with `apportion()` (largest
  remainder), so every column added up to 100.0%. The review found that the view then
  showed figures the model's text never saw: three equal founders read 33.4%, 33.3% and
  33.3% on screen and 33.3% each in the text, and 126 of 1,500 seeded workspaces disagreed
  on at least one holder. Largest remainder also breaks ties by row order, so equal stakes
  looked unequal.
- Call 12 replaced it: each ownership figure is rounded on its own
  (`fmtStakePct`, the same figure the text summary gives the model), the table ends with
  an exact Total row (100%), and a note says the rows are rounded on their own and can add
  up to 99.9% or 100.1%. Apportioning the model's text as well was explicitly rejected: it
  would put a display adjustment into numbers the model treats as fact.
- The behaviour is pinned by tests: `frontend/test/review.1213.display.test.ts` (three
  equal founders show 33.3% each in the view and the text, Total 100%, plus 600 seeded
  workspaces agreeing) and `frontend/test/edges.display.test.ts` (33.3% × 3 and 100%).
  Using `apportion()` in the ownership or exit ownership column, the SAFE/notes ownership
  column or the term-sheet panel's ownership table would reopen that finding and disagree
  with the assistant's text and the draft term sheet's Markdown.
- `apportion()` stays exported and tested in `@founderkit/core`
  (`code/test/extremes.prop.test.ts`). Nothing in the view sums rounded parts that should
  be apportioned: every ownership column is per-row rounded with an exact Total row.

If the owner later wants whole-column rounding, the change belongs with the text summary
first (so the model and the view agree), not only in the view.

## Tests

- New: `frontend/test/share-rounding.test.ts`, 7 tests: the state path over all share
  positions, bounds, top-up rounding to 0, the whole-workspace fixed point, each note's
  selector matching a rendered input (the view shows 1001 after, 1000.5 before), typed and
  state paths giving the same message, and the status line.
- Frontend suite: **33 files, 264 tests passed** (cache copy under
  `~/.cache/vibe-r13/r39-founder-share-rounding/`).
- Full `vitest run` through the shared heavy queue: **137 of 139 files, 2009 tests passed,
  1 skipped** in 786 s. The two failures were wall-clock timeouts (`Test timed out in
  600000ms`) in the two heaviest seeded sweeps, `code/test/offers.test.ts` and
  `code/test/ocf-export.test.ts`, whose process group was SIGSTOPped while the machine load
  was over 120 (the queue pauses jobs there), and four vitest workers timed out starting
  under the same load (`Failed to start forks worker`). Both files pass on a direct rerun
  (nice 19, not paused): **2 files, 38 tests passed in 27 s**. Neither touches the view code
  changed here. All `code/`, `backend/` and `frontend/` tests therefore pass.
- Typecheck: clean for `code/`, `backend/` and `frontend/` (strict).
- Build (`npm run build`): green — view **`frontend/dist/app.html` 737.82 kB / 214.46 kB
  gzip** (`vite build`, 681 ms), backend **`backend/dist/index.js` 2.3 mb**, the UI bundle
  copied to `backend/dist/app.html`.
- Browser check (headless Chrome for Testing 1259, under `lockf
  /tmp/headless-browser.lock`, queue slot): **48 passed, 0 failed** (was 45 checks; +3
  share rounding checks), no uncaught page errors.
- `npm run demo:build`: green — `infra/web-demo/dist/` written (`index.html` 9.5 kB,
  `host.js` 1,369,649 B, `app.html` 737,829 B, `demo.css`, `favicon.svg`, `_headers`). Run
  directly at nice 19 after the queue had held it several minutes at load 120+ (the script
  itself takes 0.24 s).
- `npm run verify` as one queued command returned 1 only because of the two load-paused
  timeouts above (it stopped before `demo:build`); every step is green run separately:
  typecheck, vitest (all files, the two timed-out sweeps rerun green), `npm run build` and
  `npm run demo:build`.

## Anything the lead must know

- No backend tool, schema, store or server change; the tool count is still 36 and
  `server.e2e.test.ts` / `http.e2e.test.ts` are untouched.
- Files: `frontend/src/ui/share-rounding.ts` (new), `frontend/src/main.ts` (`accept()`,
  the `change` handler's rows branch and whole-share fields, demo `?fractional`),
  `frontend/test/share-rounding.test.ts` (new), `frontend/scripts/browser-check.mjs`
  (`shareRounding` suite), `frontend/src/ui/views/captable.ts` (comment), `docs/UI_LAYER.md`,
  `CHANGELOG.md`, `STATUS.md`, this log. `main.ts` is the likely merge point with any
  other round-39 view work.
- The browser check on this machine needs
  `--chrome "$HOME/Library/Caches/ms-playwright/chromium-1259/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"`
  (the default `/Applications/Google Chrome.app` is absent); it ran under `lockf
  /tmp/headless-browser.lock` with `--port 9593`.
- `apportion()` was left out of the ownership columns on purpose (call 12, review
  2026-12-13; see above). If the owner wants it, the text summary has to change first.
