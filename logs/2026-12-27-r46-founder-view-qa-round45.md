# QA round 46 — FounderKit view and browser demo adversarial QA (round-45 tree)

Date: 2026-12-27. Branch `r46/founder-view-qa` (worktree `.claude/worktrees/r46-founder-view-qa`, base local main
`5716af4`). Not pushed.

Scope: the FounderKit view (`frontend/`) and the browser demo (`infra/web-demo/`) only. `code/src/rounds.ts` and its
tests were left untouched (another agent's area); no engine math changed.

## What was checked

- Read `frontend/src/main.ts` (state, `accept`, the click / change handlers, `offerAction`, `applyOcf`, `readOcf`,
  `render`), the views and panels (`ui/views/captable.ts`, `offers.ts`, `update.ts`, `runway.ts`, `metrics.ts`,
  `pipeline.ts`, `overview.ts`, `ui/term-sheet.ts`, `ui/cap-table-audit.ts`, `ui/investor-returns.ts`,
  `ui/founder-split.ts`), the pure helpers (`ui/bounds.ts`, `ui/sync.ts`, `ui/share-rounding.ts`, `ui/config.ts`,
  `ui/ocf.ts`, `ui/components.ts`, `ui/field-errors.ts`), `frontend/src/style.css`, the engine the view calls
  (`code/src/` pure functions; read only), `backend/src/tools/view.ts`, `backend/src/tools/schemas.ts` and the
  repair rules in `backend/src/store.ts` (`repairWorkspace` / `repairRound` / `canonicalField`), and the web demo
  (`infra/web-demo/build.mjs`, `host.js`, `check.mjs`).
- Browser probes with the cached Playwright Chromium (a local copy of `infra/web-demo/check.mjs` with an
  `executablePath` and the probe scripts live in `~/.cache/vibe-r13/r46-view-probes/`, not in the repository), run
  one at a time under `/tmp/headless-browser.lock` against the built demo in the cache copy, at 1280x900 and
  390x844, light and dark: sample mode (`app.html?demo#<view>`) and own-company mode (`/?mode=own`, workspace seeded
  in `localStorage`), with a guarded init script so a reload really reloads from storage.
- Scenarios: exit waterfall (0, negative, huge and $1T exits, dissolution, option exercise cash, notes before the
  round with and without an exit date, annual compounding, MFN, past maturity); compare term sheets (focus menu,
  counter-offers, "Use as the round", with/without pay-to-play); convertible notes (interest, caps, anti-dilution,
  maturity); option grants (vesting, exercising, strikes, the grants table and its Total row); secondary sales and
  their Total row; pro-rata and pay-to-play display; OCF export then import round trip on the sample company;
  investor update ("Record as sent" confirmation); CSV import (replace confirmation); own-company flows; numbers
  formatting (zero, negative, huge, rounding, clamping); 390 px and 1280 px layout in light and dark; keyboard Tab
  order and focus ring; localStorage save and reload; empty states; error messages.

## Bugs found and fixed

All fixes are in `frontend/`; each has a test that fails on main and passes after the fix.

1. **"Use as the round" silently lost the term sheet's option pool when the round had a pool top-up.**
   `frontend/src/main.ts` `offerAction` copied the offer's `targetPoolPct` onto the current round but kept
   `round.poolTopUp`. A round with both cannot be modelled: the cap table showed the error banner "Give either
   poolTopUp or targetPoolPct, not both." and the store's repair cleared `targetPoolPct` to 0 on the next read, so
   the offer's pool was gone. Fixed with `roundFromOffer` (`frontend/src/ui/views/offers.ts:258`), used by
   `main.ts:639-647`, which drops `poolTopUp` when it sets the offer's `targetPoolPct` (and clears "not saved yet"
   notes under the round fields). Probe A: pool top-up 500,000 / pool after 0% -> after the click pool after 10%,
   top-up 0, no banner, stored round `{name:'Seed', investor:'Offer A', preMoney:15000000, investment:5000000,
   targetPoolPct:10}`.
2. **The compare "Compare for" menu left out SAFE and note holders, exercised option grant holders, and
   "Options granted" when the company had option grants only.** A comparison focused on one of them showed
   "Founders" in the dropdown while the tables showed that holder (probe B: options `["Founders","F"]` for a
   company with only option grants). A focus given as a holder id matched no option either. Fixed in
   `frontend/src/ui/views/offers.ts:199-224`: the people list is holders, SAFE investors, note investors, grant
   holders with exercised shares and "Options granted" (when grants or the granted total is positive), and a focus
   the menu cannot list is shown as the comparison's own `focusLabel`. Probe C2: options
   `["Founders","Founder","Sam","Options granted"]`, choosing "Options granted" gives a $50,000,000 match at a
   $90M sale and the "no offer pays Options granted anything" insight.
3. **Confirm-twice states survived view switches and other actions.** "Record as sent" (`pendingRecord` in
   `ui/views/update.ts`), CSV replace (`pendingReplace`) and "Start empty" (`pendingReset` in `main.ts`) were armed
   by one click and disarmed only by another click on the same button: switching tabs and coming back, or clicking
   somewhere else, left the button armed with no visible sign, so the next single click recorded / replaced / wiped
   (probe C: Record as sent -> tab switch -> back shows "Click again to record as sent" -> one click recorded, stored
   `sent: 1`). `resetUpdateConfirm()` is now exported from `frontend/src/ui/views/update.ts:64`, and `main.ts`
   clears all three on any other click (`main.ts:1698-1700`), any change (`main.ts:1896-1897`), a view switch
   (`main.ts:1051-1053`) and a new result from the assistant (`main.ts:328-332`). Probe R2: armed -> switch to
   Overview -> back -> first click re-arms (holders unchanged), second click imports (`Imported: 2 shareholders
   now.`); probe C2: one click after a tab switch no longer records.
4. **A partly filled priced round was reported "Saved" and then silently lost.** The store keeps no round without a
   positive pre-money and investment (`canonicalField` maps an unpriced round to null; `repairWorkspace` drops it),
   so typing a round name or a pre-money first sent `capTable.round` with a zero amount, the view said "Saved", and
   the next cap table save or a reload showed an empty round (probe F: name "Series Seed" typed, status "Saved",
   stored `{name:'Series Seed', preMoney:0, investment:0}`; after editing the pool field the name was "" and the
   stored round null; reload: ""). Editing a priced round back to 0 left the server without the round while the
   view kept showing it. Fixed with the new `frontend/src/ui/round-draft.ts` (`roundIsPriced`, `planRoundEdit`,
   `withPendingRound`, the two messages) and a `pendingRound` in `main.ts` (`main.ts:165`, `404-413`, `2227-2247`):
   an unpriced round is held on screen only (status "Priced round not saved yet: enter both a pre-money valuation
   and a new investment.", inline "Not saved yet: ..."), put back after the view's own saves and view switches,
   saved whole once both amounts are positive, cleared on the server (`{ round: null }`, status "Priced round
   cleared: ... Your terms stay on this screen.") when a priced round loses an amount, and dropped when the
   assistant sends new numbers. The Priced round caption now says so (`ui/views/captable.ts:530`). Probe F2/F3:
   name kept across another save; completing both amounts saves the whole round and reload shows
   `{name:'Series Seed', preMoney:12000000, investment:3000000}`; zeroing the investment clears the stored round
   while the terms stay on screen; refilling saves the full round again.
5. **The Option grants Total row was one column to the right.** `totalRow` got an extra leading empty cell for the
   row-header column (11 cells for 10 columns), so the totals read: options under Strike, vested under Unvested,
   exercised under Unexercised, unexercised under Cash to company, cash under Shares after. Fixed in
   `frontend/src/ui/views/captable.ts:365` (Options 1,250,000 / Vested 1,250,000 / Unvested 0 / Exercised 400,000 /
   Unexercised 850,000 / Cash $40K now sit under their own headings). Existing flat-text tests had not noticed
   because empty cells vanish.
6. **The Secondary sales Total row was one column to the right.** Same cause: shares total under "Price", proceeds
   total under "Seller after". Fixed in `frontend/src/ui/views/captable.ts:296` (shares under Shares sold, proceeds
   under Proceeds).
7. **Clamped numbers showed 13-digit bounds.** "Exit value is limited to 0 to 1000000000000; saved 1000000000000."
   and "Cash in bank today is limited to -1000000000000 to 1000000000000; saved 1000000000000." New
   `clampMessages` in `frontend/src/ui/bounds.ts:89`, wired at `main.ts:2090`: money bounds read compact money
   ("$0 to $1T", "-$1T to $1T", "$1 to $1T", other currencies with their symbol), while percent, multiple and month
   bounds stay plain ("0 to 20", "0 to 100", "-100 to 500").
8. **The OCF currency blocker told a host with no assistant to "ask the assistant".** `ui/ocf.ts` said "Change the
   company currency to USD first (ask the assistant)" even when `canAsk === false` (own-company mode: there is no
   assistant). `ocfBlocker` / `ocfPreviewHtml` take `canAsk` (`frontend/src/ui/ocf.ts:10-24`), and `main.ts`
   passes `hostCanAsk()` (`main.ts:918-921`, `1287`, `1624`): with no assistant the message reads "Change the company
   currency to USD first, then choose the files again."

## Verified good (no bug found)

- Exit waterfall: a $1T exit renders every holder, the takes and the $1T total; a negative exit clamps to 0 with the
  new money message; a negative cash in bank (-500) is kept and the Runway tile says "0.0 months, cash runs out";
  dissolution, option exercise cash and taxes/debt notes read correctly; notes before the round with and without an
  exit date, annual compounding, MFN and past maturity displayed as modelled.
- Compare term sheets: adding offers by keyboard, counter-offer match-at, pay-to-play with and without, the
  "no offer pays X anything" insight, and the focus menu's names all agreed with the tables.
- Option grants and vesting: per-grant rows, exercised shares, cash to company, at-round-price values and the vesting
  note; the Total row now lines up (bug 5).
- Pro-rata and pay-to-play columns, secondary sales rows and the Total row (bug 6).
- OCF export then import back on the sample company: the downloaded package imports to the same 3 shareholder rows
  (8,100,000 shares), 600,000 granted options, 2 SAFEs ($1.5M), 0 notes and a 400,000 unissued pool; status
  "Imported the cap table from OCF: 3 shareholder rows, 600,000 options, 2 SAFEs, 0 notes (demo, not saved)."
- Investor update, CSV import (arm / confirm / disarm, 2 shareholders imported), notes fields and selects saved and
  survived a reload in own-company mode; keyboard Tab reaches the controls and Enter adds an investor.
- Empty states on every view and layout; localStorage save/reload in sample and own-company mode; all panel tables
  (term sheet, cap table audit, investor returns, founder split) have a cell count per row that matches their
  header; the 390 px cap table with every editor open has no page overflow and no row scrolls sideways.
- Layout and colour scheme (probe 5): the 6 views (overview, runway, captable, update, metrics, pipeline) at
  1280x900 and 390x844, light and dark — 24 of 24 renders with no horizontal overflow (document scrollWidth equals
  the viewport) and no element past the right edge; light page rgb(255,255,255) on rgb(22,24,29), dark
  rgb(21,23,28) on rgb(236,238,242) (page wrapper: rgb(244,245,247) light, rgb(17,19,23) dark, 4 of 4 no overflow).
  Keyboard (probe 5): 40 Tab stops on the sample cap table across 28 distinct controls; every focused control
  matched `:focus-visible` with a 2px solid outline (0 without a ring).

## Tests

13 new tests (2 new files):

- `frontend/test/round-draft.test.ts` (new, 5 tests): `roundIsPriced`, `planRoundEdit` (unpriced -> pending, priced
  -> save, priced to unpriced -> clear, unpriced before and after -> pending), `withPendingRound` (put back, never
  over a priced round, copy, input not mutated), the two messages.
- `frontend/test/clamp-message.test.ts` (new, 1 test): exit, cash, later pre-money $1, EUR, seniority, pool after,
  gross margin, revenue growth.
- `frontend/test/offers.display.test.ts` (+2): `roundFromOffer` keeps the round name, close date and pro rata,
  takes the offer's terms and drops a pool top-up; the focus menu lists SAFE and note holders, exercised option
  holders and option grants, and names a focus it cannot list.
- `frontend/test/option-exercise.display.test.ts` (+1): the Option grants Total row sits under the same columns as
  the grant rows.
- `frontend/test/secondary.display.test.ts` (+1): the Secondary sales Total row sits under the same columns.
- `frontend/test/update.display.test.ts` (+2): `resetUpdateConfirm` disarms "Record as sent" (one click after that
  never records); two clicks in a row still record.
- `frontend/test/ocf.preview.test.ts` (+1): no "ask the assistant" when `canAsk` is false.

## Gates on the cache copy (`~/.cache/vibe-r13/r46-founder-view-qa`, Node 24.22.0, npm 11.19.1, `nice -n 19`)

- `npm run typecheck`: clean (exit 0).
- `npx vitest run --maxWorkers=4`: **163 test files passed, 2,365 passed, 1 skipped (2,366)**, 30.92 s.
  (Main at `5716af4`: 161 files, 2,352 passed, 1 skipped; +2 files, +13 tests.)
- `npm run build`: `dist/app.html` **770.09 kB, gzip 223.59 kB, 770,096 bytes**; copied to `backend/dist/app.html`
  (770,096 bytes).
- `npm run demo:build`: ok — `app.html` 770,096 bytes, `host.js` 1,399,777 bytes, `index.html` 9,527 bytes,
  `demo.css` 6,613 bytes.
- `npm run check:pack`: PACK HTTP OK — `founderkit-mcp@0.1.0`, 5 files, 731.1 kB packed, 3.2 MB unpacked, 37
  tools, `/health` and `founder_dashboard` answered over HTTP from the unpacked bundle.
- `npm run demo:check` (cached Chromium, patched local copy, under `lockf /tmp/headless-browser.lock`): **86
  passed, 0 failed** (66 screenshots). Three attempts returned 75 (lock held by another agent) before it ran.

## Left open (not fixed, not bugs I could confirm)

- The vesting note says "only the N vested unexercised options are paid a spread in the exit" while
  `optionsVestedUnexercised` also counts zero-strike grants that are paid as common stock; the backend summaries
  say "can be exercised or paid a spread". The wording is pinned by `frontend/test/vesting.display.test.ts:47`, so
  it was left alone.
- `strikeGrants` in `ui/views/captable.ts` is unused dead code.
- Only STATUS.md, CHANGELOG.md and this log changed; README and the docs were not touched.
