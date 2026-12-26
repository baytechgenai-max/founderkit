# 2026-12-27, round 41: adversarial QA of the round-40 Founder split panel, holder lookup, Windows retry fence and cofounder_split honesty

Branch `r41/founder-qa-round40` (worktree `.claude/worktrees/r41-founder-qa-round40`) from `main` `1ffac51`.
Cache copy `~/.cache/vibe-r13/r41/founder-qa-round40`, Node 24.22.0, `nice -n 19`.

## What was asked

Audit the round-40 changes adversarially and fix real bugs with failing-first tests: the Founder split panel
(`frontend/src/ui/founder-split.ts`, `cofounderSplitMarkdown` in `code/src/cofounder-split.ts`, the
`structuredContent.markdown`), the later-round holder lookup (`resolveHolders` in `code/src/captable.ts` /
`code/src/rounds.ts`), the Windows rename retry fence (`renameReplacing` / `Store.write`), and the `cofounder_split`
honesty changes. Hostile inputs to the Markdown (Markdown/HTML characters, long names, unicode, empty warnings),
the view's strict payload validation (missing/extra fields, wrong types, stale results), repeated holder ids and
reserved ids across several rounds, and the error messages. Gates: typecheck, `npm test`, and since the view changed,
`demo:build` + `demo:check`.

## Real bugs found and fixed

### 1. A valid `cofounder_split` result was rejected by the view when `totalPoints` rounds to 0 (`frontend/src/ui/founder-split.ts`)

Round 40 made `totalPoints` the sum of the cofounders' points as rounded to 4 decimals. Scores are any number from
0 to 10, so a real split can have positive points that all round to 0: scores 0.00001 and 0.00002 give 0.0001 and
0.0002 raw points, `points: [0, 0]`, `totalPoints: 0`, and shares 33.33% / 66.67% (the shares come from the exact
points). The view required `totalPoints > 0` and threw the result away: no Founder split panel, and an existing panel
was cleared. A 3,000-split fuzz (random cofounders, fractional and tiny scores and weights, every cliff/period edge)
found **31 valid results the view rejected, every one for `totalPoints === 0`**.

Fix: `totalPoints` must be `>= 0` and equal the sum of the cofounders' points (rounded to 4 decimals), so the Total
row equals the Points column as round 40 promised; a total that is not the rows' sum (`totalPoints: 2131`, or `0`
against rows summing to 2130) is still rejected, and the same fuzz now rejects none. Also tightened in the same
strict read: a factor's `weightPct` must be its own share of the total weight (`round(weight / totalWeight * 100, 2)`,
so 25 of 100 cannot read 25.04%), and vesting / schedule dates must be real calendar dates (`dayNumber`, so
`2026-02-30` or `2026-13-01` is refused like `yesterday`). Tests: `frontend/test/founder-split-panel.test.ts` (the
tiny-points split is drawn with Total points 0 and shares 33.33% / 66.67%; the new malformed cases).

### 2. Tiny positive factor weights still read 0 in the Markdown and the panel (`code/src/cofounder-split.ts`, `frontend/src/ui/founder-split.ts`, `backend/src/summaries.ts`)

Round 40 made the plain-text report print a positive weight whose share rounds to 0.00% as `<0.01%` and the
unscored-factor warning print a weight below 6 decimals as `<0.000001`. The Markdown document written the same round
(`cofounderSplitMarkdown`, i.e. `structuredContent.markdown`, Copy Markdown and Download .md) and the panel's factor
weights list still printed the weight as 0 and its share as 0%: weight `1e-9` against `1000` gave
`| Commitment | 0 | 0% |` in the Markdown and `Commitment weight 0 · 0% of the total weight` in the panel, against
`commitment <0.01%` and "has weight <0.000001" in the text. The panel and the Markdown now use the same two helpers
as the report (`fmtFactorWeight`, `fmtFactorWeightPct` in core): `<0.000001` and `<0.01%` for a positive weight
(`| Commitment | <0.000001 | <0.01% |`, `weight <0.000001 · <0.01% of the total weight`); ordinary weights print as
before (whole numbers grouped, fractions to 6 decimals without trailing zeros). Tests:
`code/test/cofounder-split.markdown-qa.test.ts` (4) and `frontend/test/founder-split-panel.test.ts` (the tiny-weight
case now expects `<0.01%`, plus weight `1e-9`).

### 3. Newlines and tabs in a name or title split the text report's table (`code/src/cofounder-split.ts`)

A name is validated by `trim()` and length only, so `"Ana\nBen"` was accepted. The Markdown and the panel showed it
on one line, but the aligned text table (what the model reads) broke the row over two lines and the warnings were
split too (and `"Ana Ben"` vs `"Ana\nBen"` were treated as different names in one output while looking the same in
the others). Names and titles are now single-line text in `cofounderSplit` itself: runs of whitespace (newlines,
tabs, repeated spaces) collapse to one space before the length and duplicate checks, so the text report, the
Markdown, the panel and the warnings all show the same name. Tests:
`code/test/cofounder-split.markdown-qa.test.ts` (3) and `backend/test/cofounder-split.qa.test.ts` (1).

### 4. The Windows retry fence ran before the backoff sleep, so the sleep ate the fence's margin (`backend/src/store.ts`)

The round-40 fence calls `renameReplacing`'s `beforeRetry` before each retry's backoff sleep. The fence promises the
next rename starts at least `margin` before the lock's stale time (250 ms at the default 10 s stale time, a tenth of
it for a short test lock), and the backoff sleep grows to 250 ms — the whole margin. A fence passing at `t` could be
followed by a 250 ms sleep and a rename starting at the stale boundary, while a waiter could take the lock over:
e.g. with a 1,000 ms stale time and a reader holding the file, the retries at 0, 10, 30, 70, 150, 310, 560 and 810 ms
passed the fence at 810 ms (810 + 100 < 1,000), slept 250 ms, and started a rename at about 1,060 ms — 60 ms after
the lock was stale.

Fix: `beforeRetry` is called after the sleep, immediately before the next attempt, so the fence check and the rename
it guards are back to back. The same run now makes its last attempt at ~810 ms and stops with `LockLost` after the
250 ms sleep, before a retry at ~1,060 ms.
Tests in `backend/test/lock.litter.test.ts`: the hook-order test (attempt, sleep, fence, attempt, ...), the
Store-level test (a rename never starts within the fence margin of the stale time: every attempt starts before
`staleMs - margin` with a 50 ms allowance for the gap between the fence check and the rename; fails on the old
order with an attempt at ~1,060 ms), and the round-40
`renameReplacing` test updated to the new order (waits `[10, 20]`).

### 5. Holder, SAFE, note and secondary ids that collide with the dilution path's own row ids (`code/src/rounds.ts`)

Round 40 renamed a holder (or SAFE, note, sale) whose id is one `computeCapTable` creates itself (`options-granted`,
`option-pool`, `new-investors`) with its list prefix (`holder:<id>`). The dilution path creates more row ids of its
own — `round-<n>` for each round's investors (`round-1` the priced round, up to `round-5`) and `pro-rata:...` for a
pro-rata purchase carried into the next round — and those were not reserved. A founder with id `round-1` (a row id a
model or a saved workspace can hold) shared its id with the Seed investor in the stages:

- `pathRows` (the cap table view's "Later rounds" table) keeps one row per id, so the founder's row was overwritten
  by the new investor's (% after Seed 20% instead of 40%) and the Seed investor's row lost its Seed percent;
- `round_forecast` shows an earlier round's investor by id (`round-<n>`), so in forecast round 2 the founder's row
  was renamed to the round-1 investor's name and the investor appeared twice (`Cedar 33.33%` and `Cedar (Round 1)
  16.67%`, no founder at all);
- a SAFE whose id is `round-1` did the same once it converted; a founder whose id is `pro-rata:f1:1` did the same
  against Ana's Seed pro-rata row `pro-rata:f1:1`.

Fix: at the start of a path (`runPath`), a holder, SAFE, note or secondary sale whose id is a path round id
(`round-1`..`round-5`) or starts with `pro-rata:` gets its list's prefix (`holder:`, `safe:`, `note:`,
`secondary:`), as `computeCapTable` does for its own ids; a table with none of these ids is untouched. A 400-table
random sweep of 4-round paths with hostile ids (duplicates, reserved ids, `round-1`, `round-2`, `pro-rata:h1`,
`holder:h1`, ...) against the same tables with distinct ids: 0 ownership or payout mismatches and 0 duplicate stage
ids (165 tables had duplicate stage ids before the fix). Tests: `code/test/rounds.path-ids-qa.test.ts` (6).

## Checked and found sound (probes, not committed)

- **Markdown escaping**: 3,000 splits with hostile names and titles (`<b>`, `<script>`, `*`, `_`, `[`, `]`, `~`,
  `#`, `` ` ``, `\`, `|`, `&`, quotes, entities, emoji, CJK, combining marks, 80-character names, tabs, newlines,
  bidi controls) parsed as GFM tables: every table row has its header's column count, no raw HTML, no unescaped
  pipe or emphasis; the Markdown and the text report are deterministic and do not mutate the result.
- **View payload**: a 3,000-split valid-payload fuzz (12 cofounders, 1-month to 120-month vesting, cliff 0..120,
  `1970-01-01` to `2100-12-31` starts, 1e-12 weights, weights 1000) is accepted 100% after fix 1; 5,000 random
  nested junk values all return null without throwing; 400 single-field mutations accepted only in-range values
  (a title, a score, a markdown string) and rejected every out-of-range, wrong-type, bad-date and bad-total case.
  Lifetime rules unchanged: a valid result replaces, any other structured result clears, a text-only result is
  ignored, the view's own saves keep it.
- **Holder lookup across rounds**: the 400-table sweep above (duplicate ids, reserved ids, repeated across 4 rounds,
  preferred terms, pro-rata groups, pay-to-play and secondary sales left out of the sweep, covered by the existing
  suites) gives the same later stages and exit payouts as distinct ids after the round-40 fix.
- **Error messages**: `cofounderSplit`'s messages name the field and the value (verified across the new name/title
  whitespace cases); the tool schema's messages unchanged; `LockLost` from the fence is unchanged and the temp file
  and lock are cleaned up on the failed save.

## Limits and notes (not changed)

- Copy Markdown / Download .md, the panel's escaping and the 390 px layout are unchanged; `demo:check` covers them.
- A secondary sale or a pay-to-play `participating` list that names a holder by an id the cap table renamed
  (reserved ids since round 39, path ids since round 41) does not resolve that id; naming the holder or the new id
  works. Pre-existing for the reserved ids.
- `frontend/scripts/browser-check.mjs` was not run (the shared browser lock and its Chrome channel); the new
  `<0.01%` / `<0.000001` text only shows for weights below 0.01% of the total, which its routes and long-text cases
  do not use.

## Gates

- `npm run typecheck`: clean (`tsc -p code`, `tsc -p backend`, `tsc -p frontend`), exit 0.
- `npm test` (vitest): **159 files, 2316 passed, 0 failed, 0 skipped** (main before this branch: 157 files; +2 files,
  +17 tests: `code/test/rounds.path-ids-qa.test.ts` 6, `code/test/cofounder-split.markdown-qa.test.ts` 7,
  `backend/test/cofounder-split.qa.test.ts` +1, `frontend/test/founder-split-panel.test.ts` +1,
  `backend/test/lock.litter.test.ts` +2). The new and updated tests fail on `main`'s code (see each section above).
- `npm run build`: exit 0 — frontend `dist/app.html` 761.54 kB / 220.85 kB gzip; backend `dist/index.js` 2.3 MB, UI
  bundle copied to `backend/dist/app.html`.
- `npm run demo:build`: exit 0 — `app.html` 761,549 bytes, `host.js` 1,392,681 bytes.
- `demo:check` (cache copy of `check.mjs` with `executablePath` of the cached Playwright Chromium, `PLAYWRIGHT_CORE`
  the cache package, under `lockf /tmp/headless-browser.lock`): **86 passed, 0 failed** (the founder split panel at
  1280 px with Copy Markdown, and `?foundersplit` at 390 px, still pass).

## Docs

- `CHANGELOG.md` (QA round 41 fixes), `docs/ARCHITECTURE.md` (the fence is checked after the retry's backoff
  sleep), `docs/ACCURACY.md` (new Last reviewed line), `README.md` (names single-line; tiny weights `<0.01%` /
  `<0.000001` in the panel and Markdown), `STATUS.md` top row, this log. No tool, schema, tool count (37) or demo
  change.
