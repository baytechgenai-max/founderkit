# 2026-12-24, round 34: cap table what-if diff (`cap_table_diff`)

Branch `r34/fk-cap-table-diff` (worktree `.claude/worktrees/r34-fk-cap-table-diff`) from `main` `13a6ea8`.

## What was asked

Add a read-only MCP tool `cap_table_diff` taking a `cap_table_modeler` request (the same fields as the modeler's
what-if inputs: round, safes, notes, optionGrants, secondaries, exitValue...; `save` is never written) and comparing
the saved cap table against the result of that request: per holder (matched by id, then name) shares and ownership %
before and after, the change (delta shares, delta %), holders added and removed, and totals (fully diluted shares
before/after, new shares issued). Text: a compact table of the holders that changed (before, after, delta) plus a
line for added/removed and totals; `structuredContent`: `{ before, after, holders: [{ holder, beforeShares,
afterShares, beforePct, afterPct, deltaShares, deltaPct }], added, removed, totals }`. Reuse the existing modeler
(`computeCapTable`) for the after state — no separate math. Tests: a what-if priced round changes founders and adds
the investor (hand-computed on the sample company), a request that changes nothing shows zero deltas, a
removed/added holder is listed, validation errors name the field. Docs + log.

## What landed

### Core (`code/src/captable.ts`, re-exported from `@founderkit/core`)

- `capTableDiff(saved, whatIf)` with types `CapTableDiff`, `CapTableDiffSide`, `CapTableDiffSideHolder`,
  `CapTableDiffHolder`, `CapTableDiffChange`, `CapTableDiffTotals`, `CapTableDiffRequest`. No cap table math of its
  own: the before side is `computeCapTable` on the saved cap table as it stands (after its saved round, if any) and
  the after side is `computeCapTable` on the saved cap table with `whatIf` overlaid, exactly as the modeler's
  what-if: omitted fields keep saved values, `holders`, `safes`, `notes`, `optionGrants` and `secondaries` replace
  the saved lists, `round` replaces the saved round (`null` removes it). `exitValue` and `dissolution` are accepted
  for parity and do not change ownership; `asOf` and `exitDate` are measurement dates (option vesting, note debt
  before a round) and apply to both sides. Nothing is saved and `saved` is not mutated.
- Matching: by id where the names agree, then by name (trimmed, case-insensitive, first unmatched row), then by id
  for a renamed holder's own id. Positional slot ids (`new-investors`, `holder-N`, `safe-N`, `note-N`,
  `secondary-N`) match by name only, so a what-if round's new investor is a different holder from the saved round's
  (removed + added) and holders resent without ids match by name rather than by position. `holders` keeps before
  order; a renamed holder is listed under its after name. Unmatched after rows are `added`; unmatched before rows
  are `removed`. Deltas are after minus before (`deltaPct` in percentage points); floating-point noise under 1e-9
  reads as 0, so a what-if that changes nothing gives exact zero deltas. `before` / `after` are
  `{ fullyDilutedShares, roundName, holders: [{ holder, shares, pct }] }` from the result rows' `sharesAfter` /
  `pctAfter` and `totalAfter`. `totals` is `{ fullyDilutedBefore, fullyDilutedAfter, newSharesIssued }` (net).

### Schema and tool (`backend/src/tools/schemas.ts`, `backend/src/tools/captable.ts`)

- Extracted the modeler's `exitValue`, `dissolution` and `exitDate` fields into shared `exitValueField`,
  `dissolutionField`, `exitDateField` (same descriptions and error messages; `cap_table_modeler` now uses them).
- `capTableDiffSchema = modelInput({ ...capTableShape, exitValue, dissolution, exitDate })`: the modeler's fields
  without `save`; unknown fields are refused naming the valid ones (`save` included, like the other read-only
  tools), and bad values name the field (`round.preMoney`, `holders.0.shares`, `safes.0.amount`,
  `optionGrants.0.strikePrice`, `exitValue`, `exitDate`, ...).
- Read-only tool `cap_table_diff` (`READ_ONLY`, `_meta.ui` the cap table view, no view change): reads the saved
  workspace with `store.load()`, computes `capTableDiffReport`, returns `payload('captable', ws, report.lines,
  { before, after, holders, added, removed, totals })`. Nothing is written.

### Text (`backend/src/summaries.ts`)

- `capTableDiffReport(ws, whatIf, { asOf })` → `{ ...diff, lines }`: heading `Cap table what-if diff: saved cap
  table vs what-if (USD; planning model, not legal advice):`; a note when a what-if round replaces the saved round
  (the after column is that round on the cap table before any priced round, as in `cap_table_modeler`); an aligned
  table of the holders whose shares or ownership changed — columns `Holder`, `Shares before`, `Shares after`,
  `Δ shares`, `% before`, `% after`, `Δ %` (`+673,475` / `-100,000` / `0`; `-1.4 pts` / `+0.5 pts` / `0 pts`);
  `- Added: ...` / `- Removed: ...` lines (`Name 2,929,617 shares (20%)`) when non-empty; and `- Totals: fully
  diluted shares 14,648,084 before → 15,321,559 after; new shares issued +673,475.` When nothing changed:
  `No holder's ownership changes: the what-if gives the same cap table as the saved one.` (no table). Errors become
  one line (`Cap table diff: cannot be computed (...).`) with an empty diff.

### Docs

- `README.md` (feature table cap table row, things to say, tools table row, cap table section), `STATUS.md` (top
  line), `CHANGELOG.md`, `docs/ACCURACY.md` (last reviewed, table row, independent-check bullet), `docs/LAUNCH.md`
  (28 tools: 24 for the model, 4 view-only — also catching up the count from rounds 33), `infra/app-check.calls.json`
  (an entry for the new model-facing UI tool).

## Tests

- `code/test/cap-table-diff.test.ts` (18, hand-computed in the comments, on the sample company saved after its
  Series A: fully diluted 14,648,083.62):
  - what-if Series B $12M at $40M pre, 10% pool, Acme Ventures: postFD 15,321,558.73 (0.87 postFD = 1.3 x
    10,253,658.54), pool 1,532,155.87, price 3.3939, new shares 3,535,744.32; Maya 30.7207% → 29.3704% (-1.3504
    points), Jonas -1.0503, Advisors -0.0300, options -0.1800, Cedar -0.1998, Harbor -0.2664, pool +67,347.51
    shares at 10%; Acme Ventures (Series B) added 23.0769%, Lead investor (Series A) removed 20%; totals
    14,648,083.62 → 15,321,558.73, new shares issued +673,475.11; agrees with `computeCapTable` on both sides; input
    not mutated.
  - nothing changes: `{}` gives 8 matched holders with exact zero deltas, no added/removed, `after` equals
    `before`; repeating the saved round exactly matches the investor (no added/removed); holders resent without ids
    or reordered match by name with zero deltas.
  - removed/added: Advisors dropped and New Angel (250,000) added (postFD 14,898,954.70, pool 1,489,895.47, Maya
    30.2035%, New Angel 1.6780%, +250,871.08); `round: null` removes the saved investor (postFD 10,653,658.54, Maya
    42.2390%); `safes: []` removes Cedar and Harbor (postFD 12,428,571.43, Maya 36.2069%); a renamed holder keeping
    its own id is matched by id under its new name; a changed investor name with the same positional row id is
    removed and added; option exercise adds the holder's common row (0.6827%) and lowers Options granted by
    100,000 shares and 0.6827 points with fully diluted unchanged; a secondary sale adds the buyer (3.4134%) and
    moves 500,000 shares from Maya; `exitValue`, `dissolution` and `laterRounds` do not change ownership; `asOf` is
    applied to both sides (exercise refused before the cliff on the saved side too); empty cap table and an
    oversized secondary sale throw.
- `backend/test/cap-table-diff.test.ts` (14): the schema (accepts every cap table field plus exitValue, dissolution
  and exitDate, `round: null`; `save` refused naming the valid fields; bad values naming the field); the report
  text (heading, replaced-round note, aligned table of the 7 changed holders, added/removed and totals lines, one
  width); the structured diff keys and hand numbers; nothing changes; Advisors dropped / New Angel added;
  `round: null`; a cap table with no saved round (no note, Maya 42.2390% → 29.3704%, before 10,653,658.54, after
  15,321,558.73); a what-if that cannot be computed (one line, empty diff); empty cap table; `asOf` on both sides.
- `backend/test/server.e2e.test.ts` (+3; tool list 28 with `cap_table_diff: [true, false, true]`): the untouched
  sample vs Series B (text, structured before/after/holders/added/removed/totals, file byte for byte the same);
  saved through `cap_table_modeler`, `{}` shows zero deltas, then Advisors dropped / New Angel added with the saved
  values kept, nothing saved; bad arguments naming the field (and `save`), and an empty cap table saying it cannot
  be computed.
- Updated: `backend/test/http.e2e.test.ts` (28), `backend/test/readonly.test.ts` (the new read-only tool, called
  bare), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r34-fk-cap-table-diff` (a copy of the worktree with `node_modules` copied from the
round 33 cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **122 files, 1682 passed, 1 skipped
  (1683)** (35 new focused tests + 3 e2e added; the rest existing, all green); frontend and backend builds ok;
  `demo:build` ok.
- Targeted on the branch before the full run: `code/test/cap-table-diff.test.ts` + `backend/test/cap-table-diff.test.ts`
  (32 passed), `backend/test/readonly.test.ts`, `backend/test/app-check-calls.test.ts` (9 more), `server.e2e.test.ts`
  (139 passed, 3 new), `http.e2e.test.ts` (10 passed).
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as round 33).
- Not merged or pushed.

## Not done / left

- `cap_table_diff` has no `save` field: like the other read-only tools (`round_scenarios`, `round_forecast`,
  `vesting_schedule`, `compare_runway_plans`), passing `save` is refused as an unknown field. Nothing is saved.
- The what-if round replaces the saved round (the modeler's semantics), so comparing a future round *after* the
  saved round is not what this tool shows; the text says so when a saved round is replaced. `laterRounds` is
  accepted but `computeCapTable` ignores it (it is not in the diff).
- On the bundled sample the saved cap table is the sample's (after its Series A), as with `round_scenarios` and
  `round_forecast`; on an empty cap table the diff says it cannot be computed rather than failing.
- No frontend change; the tool opens the existing Cap table view through `_meta.ui`.
