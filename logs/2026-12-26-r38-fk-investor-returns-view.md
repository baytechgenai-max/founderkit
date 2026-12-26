# 2026-12-26, round 38: the cap table view shows investor returns as a proceeds-by-investor panel

Branch `r38/fk-investor-returns-view` (worktree `.claude/worktrees/r38-fk-investor-returns-view`) from `main` `d438cd3`.

## What was asked

Round 35 added `investor_returns` (`code/src/waterfall.ts`; `structuredContent`: exitPrices, investors: [{ holder,
kind, invested, proceeds, multiples, bestMultiple, bestAt, worstMultiple, worstAt }], common: { label, holders,
proceeds }) and opened the cap table view, but the view showed nothing for it. Add a panel/section in the view that
renders an `investor_returns` result: per investor the invested amount, the proceeds and the multiple at each exit
price, the best and worst exit, and the totals, as a compact table that scrolls horizontally on a phone (or a
per-investor card list at 390 px). Follow the view conventions and the term-sheet panel pattern (validation of the
payload, malformed ignored, text-only ignored, no innerHTML, escaping, light/dark, any other result clears it). Add
a demo path and extend the demo check. Tests: unit tests for payload validation and rendering (3 exits, investors),
malformed payload ignored; backend e2e assertion the result opens the cap table view. Docs: README view table,
`docs/UI_LAYER.md`, STATUS, CHANGELOG, log. Keep every existing test green.

## What landed

### View (`frontend/src/ui/investor-returns.ts`, `ui/types.ts`, `ui/views/captable.ts`, `main.ts`, `style.css`)

- `InvestorReturnsView` / `InvestorReturnRowView` and `investorReturnsFromPayload(payload)` (strict: exit prices 1
  to 20 positive finite numbers; investors array with non-empty holder, a known kind, invested > 0, proceeds and
  multiples arrays of the same length and in range, best/worst multiples non-negative with best >= worst and
  bestAt/worstAt among the exit prices; common label non-empty, holders strings, proceeds matching the exit prices;
  anything else returns null and never throws) and `investorReturnsAfterResult(current, payload, fromView)` (a
  valid result replaces the panel, any other structured result clears it, a text-only `undefined`/`null` payload is
  ignored, the view's own saves never touch it).
- `investorReturnsPanel(ir, currency)` draws `<section id='investor-returns'>` at the top of the cap table view
  (after the draft term sheet panel when both exist): **Investor returns at exit**, a compact table — Investor
  (holder + kind), Invested, one column per exit price (`Exit $5M` …) with the proceeds and the multiple, Best exit
  and Worst exit (multiple and price) — then the totals rows: **Investors total** (summed invested, summed proceeds
  and total multiple = summed proceeds / summed invested), **Founders and common** (proceeds only, no invested
  amount or multiple), **All holders** (total proceeds at each price); a one-line best/worst exit summary (same
  wording as the tool: "Best exit 2.47x (Cedar Angels at $25M). Worst exit 0.67x (3 investors at $5M).") and the
  notes (multiples rule; who is in the founders-and-common total, first 12 names + "and N more"; the total adds up
  to what the company pays out). No investor money in the cap table says so. The table sits in the view's `.scroll`
  box (`role='region'`, labelled, `tabindex='0'`), so it scrolls sideways inside its own box at 390 px. Every value
  is `esc()`-escaped; no `innerHTML`.
- `types.ts`: `UiContext.investorReturns?: InvestorReturnsView`. `captable.ts`: the panel renders on every cap table
  return path (empty, error, normal) below the term sheet panel.
- `main.ts`: `investorReturnsView` state, set/cleared in `accept()` through `investorReturnsAfterResult` (before the
  workspace check, so a result without a workspace still opens the panel), passed as `UiContext.investorReturns`;
  the view's own saves keep it; demo `?investorreturns` builds the sample company's returns with core
  `computeRoundPath` + `investorReturns` at $5M, $10M, $25M, $50M and feeds them through `accept()`.
- `style.css`: `.ir-panel` (border, panel background), `.ir-table` (compact cells, `min-width: 560px` so the table
  scrolls inside `.scroll` on a phone; the holder column wraps), `.ir-x` (the muted multiple beside the proceeds),
  `.ir-summary`, `.ir-notes`; all colours from the existing light/dark tokens.

### Demo (`infra/web-demo/host.js`, `infra/web-demo/check.mjs`)

- Canned question "If we sell for $5M, $10M or $25M, what does each investor make on their money?" calls
  `investor_returns` with those three prices on the real server in the page and says what the panel shows.
- `check.mjs`: after the draft term-sheet check, a new check runs that question and asserts the panel's three exit
  columns, all three investors' proceeds and multiples, best/worst cells, the totals rows, the best/worst summary,
  and that the term sheet panel above was cleared by the new result (screenshot `investor-returns-1280.png`). A
  second new check loads `app.html?demo&investorreturns` at 390 px and asserts the panel fits with no page
  horizontal scroll and its table scrolls inside its own `.scroll` box.
- Demo check: **82 passed, 0 failed** (was 80).

### Docs

- `README.md` (first Cap table view row, the `investor_returns` tool row, the "Investor returns" narrative bullet),
  `CHANGELOG.md`, `STATUS.md` (top line), `docs/UI_LAYER.md` (shared helpers; what `main.ts` owns),
  `docs/DEMO.md` (the canned question and `?investorreturns`; check count 82), `docs/ACCURACY.md` (last reviewed;
  the panel's only arithmetic is the totals rows; no new model math).

## Tests

- `frontend/test/investor-returns-panel.test.ts` (7): reads the `investor_returns` structuredContent built with
  core `investorReturns` for the sample company at 3 exits ($5M / $10M / $25M) and 3 investors; renders the panel
  with exact hand-checked rows (Cedar Angels $500K → $333K 0.67x / $500K 1x / $1.23M 2.47x, best 2.47x at $25M,
  worst 0.67x at $5M; Harbor Capital; Lead investor, best 1x at $10M on a tie), the header cells, the totals rows
  ($7.5M invested; $5M / $7.5M / $8.88M at 0.67x / 1x / 1.18x; common $0 / $2.5M / $16.1M; all holders $5M / $10M /
  $25M), the best/worst summary and the notes; no-investor cap table, EUR amounts, a two-way and three-way tie,
  14 common holders as first 12 + "and 2 more"; 39 malformed payloads, another tool's result and text-only results
  are ignored; clearing/keeping rules (`fromView`, text-only, another structured result, malformed result); 2 names,
  a common label and common holders are escaped (no raw `<script>`, `<img>`, `<b>`) and an injected kind is refused;
  the panel appears only on the cap table view, renders above "Priced round", and the existing cap table sections
  still render with and without it.
- `backend/test/server.e2e.test.ts` (+3 assertions in the existing `investor_returns` tests): the result carries
  the saved workspace and `view: 'captable'` (what the panel relies on).
- Existing tests unchanged and green.

## Gates

Run in `~/.cache/vibe-r13/r38-fk-investor-returns-view` (a copy of the worktree with `node_modules` copied from the
round 37 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder ...`.

- `npm run typecheck`: exit 0 (code, backend, frontend).
- Full `vitest run`: **135 files, 1918 passed, 1 skipped (1919)** (was 134 files, 1911 passed, 1 skipped; +7 from
  the new frontend file).
- `npm run build` and `npm run demo:build`: ok (view `app.html` 719.62 kB in the dist listing).
- Demo check: **82 passed, 0 failed** (headless Chrome; the local `Google Chrome.app` binary was missing, so a
  cache-only copy of `check.mjs` was run with `executablePath` pointing at the installed Chromium in the Playwright
  cache and `PLAYWRIGHT_CORE` at an existing playwright-core; the committed `check.mjs` still launches channel
  `chrome`). Screenshots checked at 390 px in light and dark: the table scrolls inside its box and the page fits.
- Not merged or pushed.

## Not done / left

- The panel is a snapshot of the assistant's last `investor_returns` call: editing the cap table afterwards keeps it
  on screen (the panel says to ask again) until another model result arrives.
- The totals rows are summed from the payload's rows in the view (no model math); they are display sums and may
  differ from the exit price by rounding when the underlying rows are rounded.
- The panel is drawn on the cap table view only (where `_meta.ui` opens); the one-pager layout's cap table brief
  does not mention it.
- The table scrolls horizontally at 390 px rather than switching to a card list.
