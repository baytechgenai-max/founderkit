# 2026-12-15 — Liquidation preferences in the exit split

Agent founder-prefs, branch `fix/liquidation-prefs` (from main at 3c1cb0d), 23:40 to about 00:40 HKT. Load average
90 to 230 the whole time (other sessions). Local commits only; nothing pushed or deployed.

## Why

`docs/ACCURACY.md` listed "Exit payouts ignore liquidation preferences" as the main limit. The split was pro rata,
which is only right when every preferred holder converts. In a small exit it overstated common: a $6M sale of a
company with a $3M 1x Series A showed founders $4M instead of $2.67M. For a tool whose weak point is trust, a bug.

## Sources read (all downloaded or fetched 2026-12-15)

- YC post-money safe, valuation cap only and discount only (US), from ycombinator.com/documents: sections 1(b)
  Liquidity Event, 1(d) Liquidation Priority, definitions of Liquidity Capitalization, Liquidity Price, Safe
  Preferred Stock, Cash-Out Amount, Conversion Amount.
- YC Post-Money Safe User Guide (PDF, same page): Q&A A.3, A.5, A.6, B.1, B.2; Appendix II Example 1 questions 3
  and 4 ($10M and $3M sales before a priced round); the version 1.2 change note on the liquidation multiple.
- Brad Feld and Jason Mendelson, "Term Sheet: Liquidation Preference", Feld Thoughts, 2005-01-04: multiples,
  full / capped / no participation (the cap includes the preference), stacked versus pari passu, conversion at the
  holder's election.
- One amended certificate of incorporation on SEC EDGAR (Exhibit 3.2 to an S-1, accession 0001104659-21-133777):
  the per-series "greater of ... had all shares of Series A Preferred Stock been converted" wording and ratable
  sharing when the money is short.
- Not read: the NVCA model certificate of incorporation (nvca.org returned a Cloudflare challenge to curl). Marked
  "not checked" in `docs/ACCURACY.md`.

## What changed

- `code/src/waterfall.ts` (new): the waterfall. Preferences by seniority (pari passu within a rank), the rest pro
  rata to as-converted shares with participation caps (water-filling), and each series' convert-or-not choice by a
  walk from the lowest threshold up until no series gains by changing. If the walk circles: every combination for
  up to 12 series; if none is stable, the convert-only walk with `stable: false`. Breakpoints by bisection.
- `code/src/captable.ts`: `LiquidationTerms`, `PreferredTerms`, `holder.preferred`, `round.liquidation`; the result
  carries `exit` (who has which claim). `exitPayouts` keeps its signature and now returns `takes` and `preference`
  too; `exitWaterfall` gives the series, breakpoints and the common price.
- `backend/src/store.ts`: repairs the new optional terms, writing back only keys that were given. `schemas.ts`:
  strict model schemas for the terms (a misspelled `multiplier` is refused). `cap_table_modeler`: `exitValue`
  (not saved) puts the waterfall first in the text and in the view's exit field. `summaries.ts`: one line on
  preferences (total, terms, the exit value below which common gets less than pro rata).
- View (`frontend/src/ui/views/captable.ts`, `main.ts`, `bounds.ts`): the exit table gains a "Takes" column; a note
  gives the preferences and each series' breakpoint; the round gets four fields (multiple, participation select,
  cap when participating, seniority). Holder rows keep their preferred terms through row edits.

## Tests (gate `npm run verify`: 452 tests / 35 files, typecheck clean, both builds and the demo build)

- `code/test/waterfall.test.ts` (23): hand-computed waterfalls with the arithmetic in comments: one series below,
  between, at and above its breakpoint; two series at different prices, pari passu and stacked; 2x; participating
  with a 3x cap and uncapped; SAFE preferred in a round (1x and 2x); YC Example 1 questions 3 and 4; the
  Liquidity Capitalization step; an uncapped safe before a round; the 0.1 split side by side.
- Run against the 0.1 engine (a copy of commit 3c1cb0d's `code/` with this test file): **20 of 23 fail**, 16 on the
  numbers and 4 because `exitWaterfall` did not exist; the 3 that pass are large exits where everyone converts.
- `code/test/waterfall.prop.test.ts` (3, seeded): a second implementation in the test (price by bisection, every
  combination of conversions, keep the stable ones). On 200 random cap tables and about 2,000 exits the engine's
  split is always one of the reference's stable outcomes; payouts sum to the exit, are never negative, never fall
  as the exit grows (except the Liquidity Capitalization step below), are pro rata above every breakpoint, and each
  breakpoint is where the choice flips.
- `backend/test/migration.liquidation.test.ts` (5): a 0.1 workspace file (`backend/test/fixtures/workspace-0.1.json`)
  loads to the same cap table and the same section revisions that the 0.1 code computes (computed by running the
  0.1 store on the file), and gets the standard terms; terms round-trip, bad values are clamped or dropped, a row
  save keeps them.
- `frontend/test/waterfall.display.test.ts` (4), one stdio e2e test (exitValue, the text, a refused typo, a view
  rename keeping preferred terms), and two updated expectations (the sample summary's new line, the exit table's
  new column).
- Browser: `npm run demo:check` **16/16** (2 new: Series A takes its $6M preference at a $20M sale; switching to
  participating saves and shows "Preference + share"); `frontend/scripts/browser-check.mjs` **45/45** on the new
  build. Screenshot reviewed: the exit section reads cleanly at 1280 px.

## Found on the way

- The first property run failed on monotonicity. Cause: before a priced round, a post-money safe owns a fixed
  fraction of a Liquidity Capitalization that counts only what converts, so when another safe (or a preferred
  holder) switches to converting, the converting safes keep their fraction of a larger pool and common pays. In the
  guide's own cap table, common gets $6.84M just below an $8M sale and $6.80M just above. This is the contract's
  arithmetic; documented with a test.
- With safes next to earlier preferred stock and no new round, no choice may be stable (each one's conversion
  changes the other's best choice). 4 of 48,000 random exits in a development run, all of this kind. Flagged in the
  result, the view and the text rather than shown as settled.
- The view's bundle grew 9.1 kB (3.1 kB gzip) to 341.75 kB, mostly the waterfall engine.

## Not done / open

- Per-shareholder preferred editor in the view (terms for earlier preferred go through the assistant).
- Discount-only safes in a sale before a round take their money back; the discounted conversion is not modelled.
- Not deployed: the lead deploys the rebuilt demo (`infra/web-demo/dist/`).
EOF
cd <worktree> && npx vitest run code/test/waterfall.test.ts backend/test/summaries.test.ts 2>&1 | tail -3