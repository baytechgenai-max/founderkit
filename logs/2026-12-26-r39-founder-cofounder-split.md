# 2026-12-26, round 39: cofounder equity split (`cofounder_split`)

Branch `r39/founder-cofounder-split`.

## What was asked

Add a new read-only MCP tool `cofounder_split`: split founder equity among cofounders from weight factors (role,
commitment, idea, ...) with vesting (cliff months, total months), returning each cofounder's percentage (sums to
exactly 100 with a deterministic remainder), a monthly vesting schedule and the cliff date, with warnings where
appropriate. First check the existing 36 tools for an equivalent: none is (the closest, `vesting_schedule`, is for
option grants on the saved cap table; `cap_table_modeler` takes holder shares, not factor weights). Follow the repo
conventions (schemas.ts, tool module, structuredContent + text, tests, README + docs/LAUNCH.md tool tables, tool
count 36 -> 37 in server.e2e.test.ts, http.e2e.test.ts and every other assertion), log it and update STATUS.

## What landed

### Core (`code/src/cofounder-split.ts`, re-exported from `@founderkit/core`)

- `cofounderSplit({ cofounders, factorWeights?, vesting? }, { today? })` -> `{ cofounders, totalPoints,
  factorWeights, vesting, schedule, warnings }`. Pure, read-only (input not mutated), no dependency on the
  workspace.
- Cofounders: 2 to 12 (`MIN_COFOUNDERS` / `MAX_COFOUNDERS`), unique names (case-insensitive), optional `title`
  (1 to 60 chars), `scores` on `role`, `commitment`, `idea`, `capital` each 0 to 10 (`MAX_COFOUNDER_SCORE`;
  fractions allowed; missing = 0).
- Weights: `factorWeights` relative 0 to 1000 (`MAX_FACTOR_WEIGHT`); omitted = equal weight 1 across the factors
  at least one cofounder scored above 0; explicit = a factor left out weighs 0. Points = sum of (weight x score).
- Shares: `points / totalPoints x 100`, rounded to 0.01% by largest remainder through the existing `apportion`
  (2 decimals: floors, then the largest fractional remainders get the leftover hundredths first, ties to the
  earlier cofounder). `basisPoints` are integers summing to exactly 10000; `percentage` = bp / 100.
- Vesting (shared): `startDate` (default `today` option, else local today), `cliffMonths` 0 to 120 (default 12),
  `totalMonths` 1 to 120 (default 48); cliff > total refused. `cliffDate` = addMonths(startDate, cliffMonths)
  (null when cliff 0), `firstVestDate` = addMonths(startDate, max(1, cliffMonths)), `fullyVestedDate` =
  addMonths(startDate, totalMonths). Months 1 to totalMonths: `vestedMonths` 0 before the cliff else
  min(month, totalMonths), `vestedFraction` (6 decimals), per cofounder `vestedPct` = share x fraction (4
  decimals), `totalVestedPct` = sum of the rounded cofounder values (adds up in the text table; 100 at the end).
- Warnings (strings, deterministic order): scoring (weighted factor nobody scored; scored factor left out of
  explicit factorWeights; cofounder missing a weighted factor's score), split (a 0% cofounder; 50/50 split or
  exact 50% stake; a stake >= 85% with others; a stake < 5%), vesting (no cliff; cliff equals the period; period
  under 12 months).
- Bad input throws an `Error` naming the field.
- `code/test/cofounder-split.test.ts`: 28 hand-computed tests (weighted 3-cofounder split 42.72 / 33.33 / 23.95
  from 910 / 710 / 510; equal 3 -> 33.34 / 33.33 / 33.33; equal 7 -> four 14.29 + three 14.28; 999:1; fractional
  weights; defaults/no cliff/month-end clamping; warnings; every error path; immutability).

### Backend

- `backend/src/tools/schemas.ts`: `cofounderSplitSchema = modelInput({ cofounders, factorWeights?, vesting? })`
  (strict nested objects; bounds in the JSON schema: cofounders 2..12, name 80, title 60, scores 0..10, weights
  0..1000, cliff/total 0..120 / 1..120, startDate YYYY-MM-DD 1970..2100) with superRefines: unique names, at
  least one positive weight, at least one score to divide, at least one positive weighted score, cliff <= total.
- `backend/src/summaries.ts`: `cofounderSplitReport(input, opts)` -> `{ ...result, lines }`. Text: heading
  (`Cofounder equity split (planning model, not legal or tax advice):`), split table (Cofounder, Title, each
  scored factor, Points, Share; Total row 100.00%), factor weights line, rounding note, vesting line with the
  cliff date, monthly schedule table (Month, Date, each cofounder, Total) and the Warnings list.
- `backend/src/tools/cofounder.ts`: `registerCofounderTools` -> `cofounder_split` (title "Cofounder equity split
  and vesting", `READ_ONLY`, `_meta.ui` the cap table view, no view change). Handler: `store.load()` (reads
  nothing from it), `cofounderSplitReport(..., { today: isoDate() })`, `payload('captable', ws, lines, {
  rawText: true, cofounders, totalPoints, factorWeights, vesting, schedule, warnings })`, errors -> `fail`.
- `backend/src/server.ts`: registers `registerCofounderTools`.
- Tests: `backend/test/cofounder-split.test.ts` (16: schema valid/invalid/JSON-schema bounds, report text,
  structured fields, defaults, warnings, errors); `backend/test/server.e2e.test.ts` (+3 stdio e2e; tool list
  36 -> 37, `cofounder_split: [true, false, true]`); `backend/test/http.e2e.test.ts` (37);
  `backend/test/readonly.test.ts` (cofounder_split in the read-only list, required `['cofounders']`);
  `infra/app-check.calls.json` (+1 entry).

## Docs

- `README.md`: Cap table feature row, Things to say (2 questions), Tools table row for `cofounder_split`, limits
  section (the model, rounding, shared vesting, what is not modelled).
- `docs/LAUNCH.md`: tool count 36 -> 37 (33 for the model, 4 view-only).
- `CHANGELOG.md`: 0.1.0 bullet.
- `docs/ACCURACY.md`: Last reviewed line and table row (formula, own convention, hand-checked numbers).
- `STATUS.md`: top entry.
- This log.

## Gates (cache copy `~/.cache/vibe-r13/r39-founder-cofounder-split`)

Filled in below after the final runs.
