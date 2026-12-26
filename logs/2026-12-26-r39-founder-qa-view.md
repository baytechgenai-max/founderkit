# 2026-12-26, round 39: frontend view QA hardening (accessibility, long text, empty states, themes, rounding display)

Branch `r39/founder-qa-view` (worktree `.claude/worktrees/founder-qa-view`) from `main` `f5e7890`.

## What was asked

Audit the frontend view — accessibility (labels, focus, keyboard), long text overflow, empty states, themes,
rounding display. Add view tests where missing; fix real issues. Do not touch backend tools or the share-rounding
code another agent owns. Gates for the area (typecheck, vitest, build, demo:build) from the worktree or its cache
copy, with exact numbers. Run any browser check from a cache copy under `lockf /tmp/headless-browser.lock`.

## Audit: what was wrong and what was checked

Audited `frontend/src` (views, panels, layouts, components, main.ts, style.css) and the browser check. The
round-by-round browser audit already covered contrast, control names, ids, ARIA references, heading order,
landmarks, responsive overflow on the sample company, tabs, click-swallow and field messages. This round looked
for what those did not: the longest names the schemas allow (80 characters, no spaces), the views and panels the
audits never visited, colour-only meaning, empty/partial data, focus after controls disappear, and rounding.

Real issues fixed:

1. **Long names widened the page.** An 80-character name with no spaces (company, holder, investor, SAFE, round,
   offer) is a single unbreakable word. The header `h1`, pipeline cards inside `.board` columns, `.card` /
   `.insights` items, tiles, banners, panels' paragraphs and headings (`Ownership after …`, `Rounds after …`,
   `1 active conversation with no touch …`), the footer status and field messages had no wrapping rule; a flex or
   grid item's automatic minimum is its longest word, so these pushed the page past 320/390 px. `#app` now
   inherits `overflow-wrap: anywhere`; header and `.col` get `min-width: 0`; overview cards stack at 360 px and
   below; the targeted rules stay as documentation.
2. **Secondary sale and option grant editors had no layout rules** (`.secondrow`, `.grantrow` were never styled
   when those editors were added): every field sat on its own line, desktop included, and a long holder name in
   the seller menu could widen the `.list.cap` scroll box (which has no tabindex). They now use the notes
   editor's wrapping flex row (field basis 130 px, 140 px on phones; controls full width, `min-width: 0`).
3. **The term sheet comparison chart axis was mislabelled.** The axis ends are sale prices ($0 to $500M) but the
   middle read `Sale price · from -$6.98M to +$7.06M` — those are the payout-difference bounds (the vertical
   axis). It now reads `Payout difference · -$6.98M to +$7.06M · vertical lines: crossovers`, matching the
   chart's `aria-label`.
4. **Colour alone carried the metric grade on the overview card.** Each graded metric now shows its grade word
   `(great)` … beside the value, as the Metrics view already does.
5. **A tiny real founder stake read "0%" on the overview** (the cap table already used `fmtStakePct`). It now
   reads `<0.1%` on both.
6. **"Nothing entered yet" was false once anything but cash/MRR/holders/investors was entered.** Payroll alone,
   a hire, a SAFE, a pool, a round (even a round name), a pipeline target or round name, a non-MRR metric, an
   update: all showed the banner. The banner now shows only when nothing has been entered anywhere the overview
   reports on.
7. **The empty cap table lost its editor and focus after the first shareholder.** The editor opens by attribute
   (not a click) on an empty cap table, so it had no entry in main.ts's `panels` map; adding the first
   shareholder re-rendered without the `open` attribute, collapsed the editor and hid the new row that
   `forceFocus` targeted. `addOrDeleteRow` now records `cap-editors` as open for holders and SAFEs; a cap table
   whose holders all have 0 shares (which cannot be priced) also opens it so the rows to fix are on screen.
8. **Closing the cap table audit dropped focus to the body** (the Close button goes away). The dismiss action
   now puts focus back on the active view's tab.

Checked and found sound (no change needed): every `<table>` has a caption and scoped `<th>`; every control has a
label or `aria-label`; every `.scroll` box is a named `tabindex=0` region; SVGs are labelled or hidden; tab row
roving tabindex and `aria-selected`; `aria-describedby`/`aria-labelledby` resolve; ids are unique; no scripts,
inline handlers or `javascript:`; escaping of names; light/dark token parity (same custom properties in the media
query and `data-theme='dark'`) and no hex colour outside the token blocks (one translucent black shadow);
resolveUiConfig and storage; keyboard (cards Enter/Space, tabs arrows/Home/End, Enter to add investor);
negative zero is already stripped in `toFixedSigned`/`fmtStakePct`; the term sheet panel's row percentages are
rounded on their own exactly as the Markdown table is (same core `fmtPct` rows and 100% total; left unchanged so
panel and document stay in agreement); investor-return multiples match the backend `fmtMultiple` helper.

## Changes

- `frontend/src/style.css`: inherited `overflow-wrap: anywhere` on `#app` plus targeted rules (header, cards,
  tiles, banners, columns, panels, footer, field messages, export previews); `min-width: 0` on header title and
  `.col`; `.cards` single column at ≤360 px; wrapping `.secondrow`/`.grantrow` rules; inset focus ring for
  focusable scroll boxes.
- `frontend/src/ui/views/offers.ts`: chart axis text.
- `frontend/src/ui/views/overview.ts`: grade words, `fmtStakePct`, `nothingEntered`.
- `frontend/src/ui/views/captable.ts`: `noHolderShares` opens the editor.
- `frontend/src/main.ts`: `panels.set('cap-editors', true)` in `addOrDeleteRow`; focus to the tab on
  `audit-dismiss`.
- `frontend/test/accessibility.display.test.ts` (new, 40 tests): named controls, buttons and links, scoped
  tables with captions, focusable named scroll boxes, labelled/hidden SVGs, details with leading summary,
  unique ids and ARIA references, heading order, no undefined/NaN/Infinity/negative zero, no scripts/handlers
  (6 views × sample/empty/long-names), classic/briefing/one-pager shells (tabs roving, one selected, panel
  labelled, layout controls, one `<main>`), error containment, light/dark token parity, no hard-coded colours.
  Includes a planted-defect self-test.
- `frontend/test/overview.display.test.ts` (new, 20 tests): the "Nothing entered yet" banner (17 ways something
  is entered), grade word, tiny stake.
- `frontend/test/offers.display.test.ts`: axis label assertions.
- `frontend/test/edges.display.test.ts`: editor open on the no-shares cap table, closed when priceable.
- `frontend/scripts/browser-check.mjs`: shared `AUDIT_ROUTES` for the responsive, a11y and axe sweeps adds the
  update view (classic/briefing), the draft term sheet, cap table audit and investor returns panels, the
  what-if banner and the empty overview/pipeline; new `longText` suite (80-character names at 320/390 px, light
  and dark; real add-shareholder and add-investor flows; planted company name and panel text); audit-dismiss
  focus check in `recentViews`.
- `docs/UI_LAYER.md`: accessibility, long-text and row-editor rules; browser check description; date.

## Gates (in `~/.cache/vibe-r13/r39-founder-qa-view`, Node 24.22)

- `npm run typecheck`: clean (code, backend, frontend).
- `npx vitest run` via `heavy.sh founder`: **144 files, 2111 passed, 1 skipped (2112)**, 79.49 s. New:
  `accessibility.display.test.ts` 40, `overview.display.test.ts` 20; `offers.display.test.ts` +2 assertions,
  `edges.display.test.ts` +2 assertions. Also run file by file while the queue was blocked: all 33 other
  frontend test files passed (the full run above includes `perf.test.ts`).
- `npm run build` via `heavy.sh founder`: ok — view `dist/app.html` **737.15 kB, gzip 214.02 kB**; backend
  `dist/index.js` 2.3 MB, UI bundle copied to `backend/dist/app.html`.
- `npm run demo:build` via `heavy.sh founder`: ok — `infra/web-demo/dist` (app.html 737,157 bytes, host.js
  1,369,649 bytes, index.html, demo.css, favicon.svg, _headers; leak scan passed).
- `frontend/scripts/browser-check.mjs` (built demo view, Playwright Chromium under
  `lockf /tmp/headless-browser.lock`, via `heavy.sh founder`): **50 passed, 0 failed**. That is the previous 45
  checks plus: responsive and the a11y audit now cover 16 routes × 2 themes (update view, the three cap-table
  panels, what-if, empty overview/pipeline, briefing update), and four new `longText` checks (first-shareholder
  editor stays open + focus; 80-character investor/holder/firm names at 320/390 px light and dark; planted
  80-character company names and panel text at 320 px; empty update at 390 px dark). axe-core was not
  available (`axe: skipped`).
- `npm run demo:check` was not run this round (Playwright demo suite; not needed for this change; the browser
  check above runs the built view directly).

## Files

`frontend/src/style.css`, `frontend/src/main.ts`, `frontend/src/ui/views/{captable,offers,overview}.ts`,
`frontend/test/{accessibility.display,overview.display,offers.display,edges.display}.test.ts`,
`frontend/scripts/browser-check.mjs`, `docs/UI_LAYER.md`, `STATUS.md`, `CHANGELOG.md`, this log.
