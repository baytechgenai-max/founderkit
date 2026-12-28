# 2026-12-28, round 47: equity grant planner (`equity_grant_planner`)

Branch `r47/equity-grant-planner` (worktree `.claude/worktrees/r47-equity-grant-planner`) from local `main` `4a1afc0`;
merged `main` (`d45ba13`, `starter_scenarios`) before finishing. Cache copy `~/.cache/vibe-r14/r47-grant-planner`
for the gates (a copy of the worktree with the main checkout's `node_modules` entries linked and `@founderkit/core`
linked to its own `code/`). Node 24.22, further runs at nice 19.

## What was asked

Add an equity grant planner to FounderKit: a read-only MCP tool that plans option grants for planned hires / a
grant plan — what each grant is worth in shares (or as a % of fully diluted), what the plan costs the option pool
and what it does to the saved cap table — using the same cap-table model as `cap_table_modeler` and the same
vesting as `vesting_schedule` (no separate math). Follow the repo's conventions: tool registration in
`backend/src/tools/*.ts`, zod schema, text + `structuredContent`, vitest tests under `code/test` and
`backend/test`, README tool row, docs/ACCURACY.md "Last reviewed", CHANGELOG, STATUS and a log.

## What landed

### Core (`code/src/grant-plan.ts`, re-exported from `@founderkit/core`)

- `planOptionGrants(saved, { grants, vesting?, strikePrice?, asOf? }, { today? })` -> `{ asOf, currency, before,
  after, holders, added, removed, totals, pool, grants, totalShares, pctOfFullyDiluted, pctAfter, warnings }`.
  Pure, read-only (`saved` is not mutated); no cap table or vesting math of its own:
  - The saved cap table as it stands at `asOf` (with `currency`) is computed once with `computeCapTable` for the
    fully diluted total before the plan (`totalAfter`) and the round price (`pricePerShare`).
  - Each planned grant (1 to `MAX_PLAN_GRANTS` = 50; unique name 1 to 80 chars, whitespace collapsed, ends
    trimmed) is `{ name, shares? | pct?, strikePrice?, grantDate?, totalMonths?, cliffMonths?, kind?,
    afterRound? }`. `pct` (more than 0 to 100) is a percent of the saved cap table's fully diluted shares before
    the plan, converted to whole shares by `Math.round`; a pct that rounds to 0 shares, or a share count above
    10^13, is refused. `shares` is a whole number 1 to 10^13. Exactly one of `shares` and `pct`.
  - Vesting: plan-level `vesting { grantDate?, totalMonths?, cliffMonths? }` (defaults: grant date `asOf`,
    `totalMonths` 48 (0 to 600; 0 = no vesting), `cliffMonths` 12 (0 to 600) or 0 when `totalMonths` is 0); a
    grant can override each. A grant with `totalMonths: 0` has no cliff unless it asks for one itself (a
    plan-level cliff does not apply to it). Cliff > total, or a cliff on `totalMonths: 0`, is refused.
  - Planned grants are built as `OptionGrant`s with ids `plan-1`.. (made unique against the saved grant ids) and
    added to the saved `optionGrants`; a saved plain `optionsGranted` total with no `optionGrants` is carried as
    one grant without vesting at strike 0 (`options-granted-carried`) so the plan does not drop it.
  - Pool: `optionPoolAvailable` falls by the planned shares granted before the saved round (`afterRound` grants
    with a saved round are taken from the post-round pool by `computeCapTable` itself; with no saved round an
    `afterRound` grant is a grant today and lowers the pool).
  - Strike: the grant's `strikePrice`, else the plan's, else the saved priced round's `pricePerShare`, else 0.
  - `capTableDiff(savedInput, { optionGrants: combined, optionPoolAvailable, asOf })` produces `before`, `after`,
    `holders`, `added`, `removed`, `totals` (the same shape as `cap_table_diff`): every ownership number is
    `computeCapTable`'s. `pool.before` / `pool.after` are the modelled `Option pool (unissued)` row on each side,
    `used` the planned shares, `shortfall = max(0, used - before)`, `sufficient = shortfall === 0`, `pctUsed` (of
    the pool before, 2 decimals, null when the pool is 0), `pctBefore` / `pctAfter` (of fully diluted, 2 decimals).
    `newSharesIssued` is `capTableDiff`'s fully diluted change (the shortfall, or the saved round's extra top-up
    when it sizes the pool to a percent of post-money).
  - Vesting outcomes come from `vestingSchedule({ holders, optionGrants: plannedGrants }, { asOf })`: `grantDate`,
    `totalMonths`, `cliffMonths`, `cliffDate` (`addMonths(grantDate, cliffMonths)` when a cliff applies),
    `vestedAtAsOf`, `unvestedAtAsOf` and the month-by-month `schedule`; `totalMonths: 0` gives null dates, all
    shares vested, `schedule: []`.
  - Percentages: `pctOfFullyDiluted` = shares / fully diluted before x 100 and `pctAfter` = shares / fully diluted
    after x 100, both 4 decimals; `requestedPct` keeps the `pct` input (null when shares was given).
  - Warnings (deterministic order): a carried plain `optionsGranted` total; no unissued pool (all planned shares
    add to fully diluted shares); a shortfall (grants more than the pool before the plan, fully diluted change
    stated); a fully diluted rise when the pool covers the plan (a saved round's percent pool target tops the pool
    up again); `afterRound` with no saved priced round.
  - `code/test/grant-plan.test.ts`: 19 hand-checked tests (pct to shares and rounding; a covered pool 2,000,000 ->
    1,700,000 with no dilution; a shortfall 100,000 pool / 150,000 grant -> 9,100,000 -> 9,150,000 (+50,000);
    no pool; carried `optionsGranted`; saved round strike default and plan/grant strikes; `afterRound` out of a
    2,000,000 post-round pool and its error over the pool; vesting defaults, no vesting, no cliff, mid-cliff,
    plan-level defaults; whitespace names and id collision; equal to `computeCapTable` / `vestingSchedule`;
    immutability; every error path).

### Backend

- `backend/src/tools/schemas.ts`: `equityGrantPlanSchema = modelInput({ grants, vesting?, strikePrice?, asOf? })`
  (strict objects; bounds in the JSON schema: grants 1..50, name 80, shares 1..1e13, pct >0..100, strike
  0..1e12, months 0..600, dates YYYY-MM-DD 1970..2100); superRefines: `shares` xor `pct` per grant, grant
  cliff/total with the plan-level defaults, plan cliff/total. No save field.
- `backend/src/summaries.ts`: `equityGrantPlanReport(ws, input, opts)` -> `{ ...result, lines }`. Text: heading
  (`Equity grant plan: 3 planned grants (USD; planning model, not legal or tax advice):`), the saved cap table
  line (round name, fully diluted before, as-of), the grants table (Holder, Shares, % FD before, % FD after,
  Strike, Vesting with the cliff date and grant date, Vested, Unvested; Total row), the Option pool lines (before
  and after with percents; shares used and whether the pool covers the plan or the shortfall), the Cap table
  effect (changed rows with shares and % before/after and deltas; added and removed rows; fully diluted totals),
  a Notes line and the Warnings.
- `backend/src/tools/grants.ts`: `registerGrantTools` -> `equity_grant_planner` (title "Equity grant planner for
  planned hires", `READ_ONLY`, `_meta.ui` the cap table view, no view change). Handler: `store.load()`,
  `equityGrantPlanReport(ws, {...}, { today: isoDate() })`, `payload('captable', ws, lines, { rawText: true,
  ...rest })`, errors -> `fail`.
- `backend/src/server.ts`: registers `registerGrantTools` beside `registerStarterTools`.
- Tests: `backend/test/equity-grant-planner.test.ts` (13: schema valid/invalid and unknown fields; report text
  and structured fields on a 10,000,000-share cap table; shortfall text; saved round with `afterRound`; no
  vesting and a custom schedule; carried optionsGranted; errors), `backend/test/server.e2e.test.ts` (+2 stdio e2e:
  a covered plan saving nothing; a shortfall, unknown field, missing shares/pct and an empty cap table),
  `backend/test/readonly.test.ts` (the new read-only tool called with `['grants']`), `infra/app-check.calls.json`
  (+1 entry). Tool count 39 after merging `main` (`d45ba13`, `starter_scenarios`): `server.e2e.test.ts` (with
  `equity_grant_planner: [true, false, true]`), `http.e2e.test.ts`, `http.server.test.ts`, `docs/LAUNCH.md`.

## Docs

- `README.md`: Cap table feature row, two Things to say questions, Tools table row for `equity_grant_planner`, and
  a limits paragraph (pct base and rounding, pool cost and shortfall, afterRound, carried optionsGranted, strike
  default, what is not modelled).
- `docs/ACCURACY.md`: round-47 Last reviewed line and table row (formula, own model, hand-checked numbers).
- `docs/LAUNCH.md`: tool count to 39 (35 for the model, 4 view-only) / HTTP 39 tools.
- `CHANGELOG.md`: 0.1.0 bullet.
- `STATUS.md`: top entry.
- This log.

## Gates (merged tree, cache copy `~/.cache/vibe-r14/r47-grant-planner`)

- `npm run verify` through `heavy.sh founder`: typecheck clean (code, backend, frontend); vitest **167 files,
  2,424 passed, 1 skipped (2,425)**, exit 0; `npm run build` ok (frontend `dist/app.html` **770,096 bytes /
  770.09 kB / 223.59 kB gzip**, unchanged from `main` — no frontend change; backend `dist/index.js` 2.4 MB);
  `npm run demo:build` ok (`host.js` **1,429,555 bytes**, `app.html` 770,096 bytes).
- Targeted runs before the full gate: `code/test/grant-plan.test.ts` 19 passed; `backend/test/equity-grant-planner.test.ts`
  13 passed; `server.e2e.test.ts`, `readonly.test.ts`, `app-check-calls.test.ts` and the new tests together 211
  passed; `http.e2e.test.ts` + `http.server.test.ts` 66 passed.
- `npm run demo:check` (browser, under `heavy.sh founder lockf -t 600 /tmp/headless-browser.lock`; cache copy of
  `check.mjs` patched to the cached Playwright Chromium 1255 binary with `--use-mock-keychain
  --password-store=basic`, `PLAYWRIGHT_CORE` from `~/.cache/vibe-r18/check/node_modules/playwright-core`):
  **86/86 passed, 0 failed**.
- `npm run check:pack`: **passed** — 5 files, **739.4 kB packed**, 3.2 MB unpacked, **39 tools** over HTTP,
  `/health` 200 `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` answered, SIGTERM exit 0.
- Not pushed or merged by this branch.

## Limits / not done

- A planning model, not legal or tax advice: no 409A valuation, tax, option expiry, early exercise, performance
  vesting or board approval; later rounds, term sheets and secondary sales are not modelled (the saved priced
  round and its pool top-up apply as they stand).
- `pct` is measured on the fully diluted shares before the plan (pool included), so a pool-funded grant keeps its
  percent after the plan; one that exceeds the pool shows a smaller `pctAfter`.
- No view panel: the result comes back as text and `structuredContent` in the cap table view (the existing views
  draw nothing for it).
