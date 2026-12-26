# 2026-12-26, round 38: SAFE and note scenarios (`safe_scenarios`)

Branch `r38/fk-safe-scenarios` (worktree `.claude/worktrees/r38-fk-safe-scenarios`) from `main` `d438cd3`.

## What was asked

Add a read-only MCP tool `safe_scenarios` (code/src + backend/src/tools + server.ts): for one SAFE or convertible
note on the saved cap table (select by id or index; if none named, the first SAFE, else the first note), or for a
hypothetical given inline (type safe post-money / safe pre-money / note, amount, cap, discount, interest), show its
conversion across 5 to 10 next-round pre-money valuations the caller gives (default 5 points around the cap:
0.5x, 0.75x, 1x, 1.5x, 2x of the cap; caller can pass `preMoneys`, 1 to 10 values, each positive): per valuation
the price per share implied by the round's pre-money, conversion price for the instrument (cap price, discount
price, lower of the two; post-money SAFE: cap / post-money-FD), converted shares, ownership % after conversion
(fully diluted, using the existing round model on the saved cap table where possible; no new math), and whether
the cap or the discount binds. Plain-text table plus `structuredContent { instrument, scenarios: [{ preMoney,
pricePerShare, conversionPrice, shares, ownershipPct, binding }], notes }`. Bad inputs give clear errors.
Read-only. Tests: a post-money SAFE at 0.5x/1x/2x cap against the existing conversion functions; a note with
interest; discount vs cap binds; SAFE vs note selection; invalid preMoneys; empty cap table message. Docs: README
tool table + counts, STATUS, CHANGELOG, ACCURACY, log, readonly test.

## What landed

### Core (`code/src/safe-scenarios.ts`, re-exported from `@founderkit/core`)

- `safeScenarios(capTable, { id?, index?, hypothetical?, preMoneys?, investment?, closeDate?, currency? })` ->
  `{ instrument, scenarios, notes }`, `MAX_SAFE_SCENARIO_PREMONEYS = 10`, `SAFE_SCENARIO_CAP_MULTIPLES = [0.5,
  0.75, 1, 1.5, 2]`. No conversion math of its own: each valuation is a priced round on the saved cap table run
  through `computeCapTable` (as `roundScenarios` does: the saved round replaced, later rounds and offers left out)
  and the scenario takes the result's `pricePerShare` and the chosen SAFE's `safeConversions` / note's
  `noteConversions` entry (`price`, `shares`, `pctAfter`, `basis` -> `binding`: `cap`, `discount` or `round`).
- Instrument: a saved SAFE or note by `id` (saved id, or list default `safe-N` / `note-N`) or 0-based `index` in
  the list of SAFEs (amount > 0) then notes (principal > 0); default the first SAFE, else the first note; a SAFE
  and a note sharing an id are refused (pass index). Or `hypothetical: { type, amount, cap?, discountPct?,
  interestRatePct?, issueDate?, maturityDate? }` (`type` `safe post-money`, `safe pre-money` or `note`), appended to
  the matching list alongside any saved SAFEs and notes (nothing saved). Hypothetical checks: amount > 0, cap >= 0
  (0 = uncapped), discountPct 0 to 90, interestRatePct 0 to 100 (note only), real dates 1970 to 2100, maturity not
  before issue.
- The round at each pre-money: the saved round's investment, option pool top-up / target, liquidation, pay-to-play
  and close date with `preMoney` replaced when `investment` is omitted and a saved round exists (so at the saved
  pre-money the scenario reproduces `computeCapTable` on the saved cap table); a plain round with `investment`
  (given) and no pool top-up when `investment` is given; with neither, a negligible investment (`preMoney * 1e-12`)
  so the round price and conversion are the cap table right after conversion with no new money. `closeDate` (or a
  saved round's close date) is where a note's interest accrues; `closeDate` overrides.
- `preMoneys`: 1 to 10 positive finite numbers (at most 1e15), validated with clear messages; default 0.5x, 0.75x,
  1x, 1.5x, 2x the instrument's cap (an uncapped instrument with no `preMoneys` throws a message saying so).
- Empty cap table -> `{ instrument: null, scenarios: [], notes: [message] }`; holders but no SAFE or note -> its
  message; pre-money that cannot be priced -> a clear Error (`Cannot price a round at ... pre-money: ...`).
- `notes`: the round assumption (saved round terms reused / explicit investment plain round / no new money), the
  hypothetical note, note interest and converting amount (or that dates are missing), past maturity, MFN applied,
  what `binding` means, later rounds/offers left out.

### Text and tool (`backend/src/summaries.ts`, `backend/src/tools/schemas.ts`, `backend/src/tools/captable.ts`)

- `safeScenariosReport(ws, opts)` -> `{ instrument, scenarios, notes, lines }`: heading `SAFE scenarios: <investor>
  — <post-money SAFE | pre-money SAFE | convertible note>, <amount> at a cap of <cap>... (USD; planning model, not
  legal advice):`, an aligned table (`Pre-money  Price/share  Conversion price  Shares  Ownership  Binding`), and
  `- note` lines; the empty / no-instrument message alone. Bad inputs throw and the tool returns `fail(...)`.
- `safeScenariosSchema = modelInput({ id, index, type, amount, cap, discountPct, interestRatePct, issueDate,
  maturityDate, preMoneys, investment, closeDate })`: all optional, strict (no `save`), superRefine for the
  combinations (type needs amount; hypothetical fields need type; no saved + hypothetical mix; id or index not
  both; note-only interest; maturity not before issue).
- Read-only tool `safe_scenarios` (`READ_ONLY`, `_meta.ui` the cap table view, no view change): `store.load()`,
  `safeScenariosReport`, `payload('captable', ws, lines, { rawText: true, instrument, scenarios, notes })`.
  Nothing is written; no `server.ts` change was needed.

### Docs

- `README.md` (Cap table feature row, Things to say, `safe_scenarios` tools-table row, cap table narrative),
  `CHANGELOG.md`, `STATUS.md` (top line), `docs/ACCURACY.md` (last reviewed line, "SAFE and note scenarios" table
  row, independent checks bullet), `docs/LAUNCH.md` (34 tools: 30 for the model, 4 view-only),
  `infra/app-check.calls.json` (an entry for the new model-facing UI tool).

## Tests

- `code/test/safe-scenarios.test.ts` (32): post-money SAFE at 0.5x / 1x / 2x cap (hand-worked, and identical to
  `computeCapTable` at each pre-money), default 5 valuations, sample at $24M pre equals the saved round model; a
  pre-money SAFE; a 20% discount binding at $6M / $12M pre vs the cap at $25M; a $500,000 note at 10% simple from
  2025-01-01 to 2026-01-01 ($50,000 interest, $550,000 converts; closeDate override; no dates no interest; past
  maturity note); selection by default / index / id / list default ids and the selection errors; hypothetical
  post-money, pre-money and note (with interest, alongside a saved SAFE) each equal to the model; explicit
  investment plain round; later rounds left out; validation (pre-moneys, investment, closeDate, uncapped,
  hypothetical terms), empty / no-instrument messages, unpriceable pre-money, EUR notes, input not mutated.
- `backend/test/safe-scenarios.test.ts` (15): schema (empty object, all fields, unknown fields naming the 12 valid
  fields, pre-moneys, instrument fields, combinations, JSON schema no required and descriptions); report on the
  bundled sample (Cedar at 5 default valuations; Harbor by index, discount then cap binds); selection and
  hypothetical note over report; explicit investment; maturity note; EUR; empty and no-instrument messages; thrown
  selection / pre-money / uncapped errors.
- `backend/test/server.e2e.test.ts` (+4; tool list 34 with `safe_scenarios: [true, false, true]`): sample default
  (text + structured + nothing saved); index / id / hypothetical note with interest (nothing saved); empty and
  no-instrument messages; bad arguments as errors (nothing saved).
- Updated: `backend/test/readonly.test.ts` (the new read-only tool, called bare), `backend/test/http.e2e.test.ts`
  (34), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r38-fk-safe-scenarios` (a copy of the worktree with `node_modules` copied from the round 37 cache copy).

- Typecheck clean (code, backend, frontend). Targeted before the full run: `code/test/safe-scenarios.test.ts` (32
  passed), `backend/test/safe-scenarios.test.ts` (15 passed), `backend/test/readonly.test.ts` +
  `backend/test/app-check-calls.test.ts` + `backend/test/http.e2e.test.ts` (passed), `backend/test/server.e2e.test.ts`
  (156 tests, 4 new; the new describe 4 passed).
- Full `npm run verify`: `heavy.sh founder` paused the job while the shared 1-minute load was over 120 and its
  SIGSTOP of the whole process group made spawned-process tests hit their timeouts (and a first run stopped at the
  background time limit before tests ran); the final full run was done directly at `nice -n 19` with load low:
  **136 files, 1960 passed, 1 skipped, 2 failed (1963)**. Both failures were unrelated existing heavy random sweeps
  hitting the 600s test timeout under load (`code/test/ocf-export.test.ts` 300-workspace round trip,
  `code/test/offers.test.ts` 120 cap tables x 2 offers); rerun together directly they pass: **2 files, 38 passed**.
  So every test passes on this branch (1960 + 2 rerun = 1962 passed, 1 skipped).
- `npm run build` ok (frontend, backend, UI bundle copied) and `npm run demo:build` ok.
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as rounds 33-37).
- Not merged or pushed.

## Not done / left

- No frontend change; the tool opens the existing cap table view (`_meta.ui`, `rawText: true`) like
  `cap_table_audit` and `term_sheet_draft`.
- A hypothetical is added alongside any saved SAFEs and notes (not in place of them); it is not saved.
- With no saved priced round and no `investment`, each valuation shows the conversion with no new money (the
  cap table right after conversion); a hypothetical note's interest is 0 without dates. Both are in the notes.
