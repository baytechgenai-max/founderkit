# 2026-12-28, round 48: grant planner panel in the cap table view (interactive view workflow)

Branch `r48/founder-interactive` (worktree `.claude/worktrees/r48-founder-interactive`) from local `main`
`9628eff`; merged `main` (`40a0098`, `r48/founder-export-import`: `export_workspace`, `import_workspace`) before
finishing (conflicts only in CHANGELOG.md and docs/ACCURACY.md: both entries kept). No push or merge by this branch.
Scratch work under `~/.cache/vibe-r14/r48-interactive/`; heavy runs through `heavy.sh founder` (browser runs under
`lockf -t 600 /tmp/headless-browser.lock` with the cached Playwright Chromium 1255 and
`--use-mock-keychain --password-store=basic`).

## What was asked

One high-value interactive workflow the views lacked, end to end: an interactive plan for option grants in the
Cap table view (shares / pct per hire, vesting, pool cost) backed by the same maths as `equity_grant_planner`
(round 47 QA noted the tool had no view panel). Follow the UI contract (accessible names, keyboard and focus,
390 px and desktop, empty and error states as text, registration through the action registry), failing-first tests,
browser verification, docs.

## What landed

### `frontend/src/ui/grant-planner.ts` (new)

- **Draft state** (view-only, module-level, not in the workspace JSON): rows `{ id, name, mode: 'shares' | 'pct',
  shares, pct, strike, months, cliff, date, afterRound }` and plan defaults (`asOf`, `grantDate`, `months` 48,
  `cliff` 12, `strike` blank = the saved round price per share else 0). `newGrantPlannerState`,
  `getGrantPlannerState`, `setGrantPlannerState`, `resetGrantPlanner`, `addGrantRow`.
- **`evaluateGrantPlan(ws, state, today)`** (cached by its inputs): validates each row in plain words (blank rows are
  not errors; an incomplete or invalid row says what is missing and is not counted), validates the defaults, builds
  the `planOptionGrants` input from the ready rows and calls `planOptionGrants` from `@founderkit/core` — the same
  function the tool runs, no separate math. Core errors become `error` text; an empty saved cap table and
  `grants[i]` in a core message are rewritten to the view's words ("Your saved cap table has no shares yet…",
  "Planned hire 1 (Engineer)…"). `summary` is one sentence for the status line and screen readers.
- **`grantsForCapTable(ws, plan)`** / `grantPlanSaveData`: the plan's grants as core modelled them (outcome shares,
  strike, `grantDate`/`totalMonths`/`cliffMonths`, `afterRound`), after the saved grants; a saved plain
  `optionsGranted` total with no individual grants is carried as one grant named `Options granted` at strike 0 and
  `optionsGranted` becomes 0; `optionPoolAvailable` falls by the planned shares granted before the saved round
  (every planned share with no priced round), floored at 0. The saved cap table then gives the plan's after side.
- **`seedGrantPlannerFromResult(payload)`**: reads an `equity_grant_planner` result strictly (`asOf` and each
  grant's `holder`, `shares`, `requestedPct`, `strikePrice`, `afterRound`, `totalMonths`, `cliffMonths`,
  `grantDate`) and rebuilds the rows (first grant's vesting as the defaults; each grant's resolved strike and
  differing vesting / date as its own overrides) so the panel shows the same numbers; any other payload returns
  false and leaves the founder's draft alone.
- **`renderGrantPlanner(ws, state, today)`** / `grantPlannerPanel(s)`: a `<details class='detail gp-panel'
  id='grant-planner' data-keep='grant-planner'>` (opens when it has rows; closed by default), plan defaults
  (`gp-asof`, `gp-grant-date`, `gp-months`, `gp-cliff`, `gp-strike`), the rows (`.grantrow`: name, Grant as,
  Shares / % of fully diluted, Strike, Vesting months, Cliff months, Grant date, Granted, remove button; every
  control an explicit `aria-label` with "planned hire N" and its own id so focus and caret survive the re-render),
  a message under each unready row (`aria-describedby`), the results (four tiles, the grants table with a total
  row, the option pool lines and warnings, the cap table effect table, each table in a named focusable `.scroll`
  region), **Add N planned grants to my option grants** (hidden with a note over `MAX_OPTION_GRANTS`), and the
  empty / error states as text.
- **Actions** (registered through `ui/actions.ts`): `gp:add` (adds a blank row, focuses its name field),
  `gp:remove` (removes the row, focuses the next remove button or Add), `gp:edit` (change on a row control or a
  default; writes the draft and announces `preview.summary` through `setStatus`), `gp:apply` (`mutates: true`, so
  the standard what-if refusal applies): saves `fk_save_section { section: 'capTable', data, view: 'captable' }`
  through `ActionApi.callTool` (the same guarded path as a field edit); on success removes the applied rows,
  focuses `#gp-add` and re-renders, leaving unfinished rows in place; a failed save keeps every row; demo mode
  applies locally and says "(demo, not saved)".

### Wiring

- `frontend/src/ui/views/captable.ts`: `grantPlannerPanel(s)` rendered after the assistant's panels in all three
  return branches of the cap table view.
- `frontend/src/main.ts`: imports the module; in `accept()`, `!fromView && seedGrantPlannerFromResult(p)` opens
  the panel (`panels.set('grant-planner', true)`); demo route `?grantplan` seeds a two-hire sample plan
  (0.25% senior engineer; 150,000-share designer over 24 months, cliff 6).
- `frontend/src/style.css`: `.gp-panel`, `.gp-tile` sizes, `.gp-list`, `.gp-msg` / `.gp-bad`, `.gp-table`
  (min-width 700), `.gp-effect` (560), `.gp-notes` / `.gp-warn`, `.gp-actions`; print hides the action and Add
  button.
- `frontend/scripts/browser-check.mjs`: `--use-mock-keychain --password-store=basic` on its Chrome launch;
  `?grantplan` added to `AUDIT_ROUTES` (responsive 320/390/768 light + dark, built-in a11y audit) and to the
  long-text sweep; new `grantPlanner` suite (8 checks: seeded plan and tables, 390 px fit, a typed edit committed
  on Tab updates the plan / keeps focus on the next field / announces the summary, a row without a name is
  skipped, Add and remove with focus, demo Apply clears the applied row and keeps the unfinished one).

### Tests (failing first)

- `frontend/test/grant-planner-panel.test.ts` (20): numbers equal `planOptionGrants` directly (pct + shares with
  per-hire strike / vesting, blank as-of = today, plan strike, grant date, after-round, no vesting, 0.25% =
  36,620 and 186,620 total, +266,600 FD), skipped rows with messages (blank / missing name / missing amount /
  fraction / zero / pct 150 / cliff > period), plan-level errors, empty cap table wording, pct-rounds-to-0 naming
  "Planned hire 1 (Engineer)", markup (disclosure, ids, labels, escaping of a `<script>` name, caption, scroll
  region, warnings, apply button), row messages and error banner, the cap table view rendering the planner and a
  seeded plan, `gp:add`, `gp:edit` (rows + defaults + summary), `gp:remove`, `gp:apply` (saved data, carried plain
  total, saved cap table equals the plan's after side, unfinished row kept), demo apply, failed save keeps rows,
  what-if refusal, nothing-to-add, `grantsForCapTable` with listed grants and an after-round grant,
  `seedGrantPlannerFromResult` round-trip on another today, no-vesting plan, and non-plan payloads ignored.
- `code/test/grant-plan.test.ts` (+4, now 25): what the view's Save writes gives the plan's after side under
  `computeCapTable` — no round; a plain `optionsGranted` total carried as a grant with a 10% pool top-up; a fixed
  pool top-up with an after-round grant; saved individual grants with plan ids kept clear.
- `backend/test/equity-grant-planner.test.ts` (+1, now 15): the `equity_grant_planner` report carries the exact
  fields the view's seeding reads after a JSON round trip (`asOf`, `holder`, `shares`, `requestedPct`,
  `strikePrice`, `afterRound`, `totalMonths`, `cliffMonths`, `grantDate`).

## Docs

- `docs/UI_LAYER.md`: shared-helpers entry, a new "The grant planner panel" section (state, actions, apply, seeding,
  markup), `main.ts` owns (draft seeding / `?grantplan`), checking-a-change routes and the `grantPlanner` suite,
  known limits (view-only draft, no per-hire `kind`, no reordering).
- `README.md`: Cap table view row, a Things-to-say line, the accuracy note under the tools (what Add saves and
  why the saved cap table matches the plan).
- `docs/ACCURACY.md`: a round-48 "Last reviewed" line.
- `docs/DEMO.md`: the panel and `app.html?demo&grantplan`.
- `docs/LAUNCH.md`: a bullet in the demo script.
- `CHANGELOG.md`, `STATUS.md` (this run), this log.

## Gates (merged tree `6fcd10c` = `859a14e` + `main` `40a0098`)

- `npm run verify` through `heavy.sh founder`: typecheck clean (code, backend, frontend); vitest **170 files,
  2,487 passed, 0 skipped** (pre-merge tree with only this branch: 168 files, 2,455 passed); frontend build
  `dist/app.html` **805,171 bytes / 805.17 kB / 233.57 kB gzip** (before this branch: 770,105 bytes / 223.60 kB
  gzip), backend `dist/index.js` 2.4 MB; `demo:build` ok (`host.js` **1,439,904 bytes**, `app.html` 805,171).
- `npm run demo:check` (cached Playwright Chromium 1255 under `heavy.sh founder lockf`, cache copy of `check.mjs`
  with `executablePath` + `--use-mock-keychain --password-store=basic`, `PLAYWRIGHT_CORE` 1.65.2 from
  `~/.cache/vibe-r18/check`): **86 passed, 0 failed**, exit 0.
- `npm run check:pack`: **passed** — 5 files, **752.3 kB packed**, 3.3 MB unpacked, **41 tools** over HTTP,
  `/health` 200, `founder_dashboard` answered, SIGTERM exit 0.
- `frontend/scripts/browser-check.mjs` (built demo, cached Chromium, under `lockf`): **60 passed, 0 failed**,
  exit 0 (includes 8 new `grantPlanner` checks and the `?grantplan` route in the responsive / a11y audit and the
  long-text sweep).
- `backend/scripts/view-e2e.mjs` (real server over stdio, `--chrome` wrapper adding the mock-keychain flags):
  **14 passed, 0 failed**, exit 0.

## Limits / not done

- The planner draft is view-only and in memory: a reload (or a new window) starts empty, it is not in the
  workspace JSON or a read-only link, and a new `equity_grant_planner` result replaces the rows.
- The planner models the saved priced round and its pool top-up as they stand (core's model): no later rounds,
  term sheets, secondary sales, 409A valuation, tax, expiry, early exercise or performance vesting; not legal or
  tax advice. Per-hire `kind` is not in the editor (planned grants are saved as `employee`); rows cannot be
  reordered.
- Applying a plan through the view (`gp:apply`) uses the guarded whole-section save (`expectedRevision`): a
  conflict reloads the saved numbers and keeps the rows for a retry; it was checked in unit tests and through the
  demo build, not over a live MCP host.
- The committed `infra/web-demo/check.mjs` still launches `channel: 'chrome'` (not installed here); `demo:check`
  was run from a patched cache copy pointed at the cached Playwright Chromium.
