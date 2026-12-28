# 2026-12-28, round 47: starter scenarios (`starter_scenarios`)

Branch `r47/starter-scenarios` (worktree `.claude/worktrees/r47-starter-scenarios`) from `main` `4a1afc0`.

## What was asked

Add "starter scenarios" to FounderKit: a small set of named, ready-to-run what-if scenarios a founder can load to
see what FounderKit does (a seed round at a set pre-money, hiring two engineers, a SAFE converting), each one a
pre-built what-if over the existing models (cap table / runway / round scenarios), listed by name and runnable with
one call. Follow the repo's conventions: tool registration in `backend/src/tools/*.ts` (with the view in mind),
zod schema, text + `structuredContent`, vitest tests, README tool row, `docs/ACCURACY.md`, `CHANGELOG`, `STATUS`,
and this log.

## What landed

### Core (`code/src/starter-scenarios.ts`, re-exported from `@founderkit/core`)

- `starterScenarios()` (all six, in list order, fresh copies), `starterScenario(id)` (trimmed, case-insensitive,
  fresh copy or `undefined`), `starterScenarioInfo(sc)` (the six public fields, no data), `STARTER_SCENARIO_IDS`,
  `STARTER_SCENARIO_SECTIONS` (`capTable`, `runway`, `metrics`), and the types `StarterScenario` (a discriminated
  union on `section`), `StarterScenarioBase`, `StarterScenarioInfo`.
- Each scenario is one complete workspace section of plain input data for an example company (USD), plus `name`,
  `summary`, `question` and `tryThis`: no maths of its own. The six:
  - `seed-round` — "Seed round at $24M pre" (cap table): Alex 4.5M and Sam 3.5M common, Advisors 0.1M, 600,000
    options granted, 400,000 pool, a $500K post-money SAFE at an $8M cap, a $6M seed at $24M pre with a 10% pool.
  - `safe-conversion` — "SAFE converting in a seed" (cap table): Alex and Sam 4.5M each, Angel SAFE $500K at an $8M
    cap and Bridge SAFE $1M at a $12M cap with a 20% discount, a $4M seed at $12M pre with a 10% pool (the Angel
    SAFE binds at its cap, the Bridge SAFE at its discount).
  - `two-round-path` — "Seed now, Series A later" (cap table): Alex 5M and Sam 4M, a $4M seed at $16M pre and a
    $10M Series A at $40M pre (`laterRounds`), a 10% pool at each round.
  - `hire-two-engineers` — "Hiring two engineers" (runway): $1.5M cash, $42K monthly revenue growing 6% a month,
    $130K payroll and $25K opex, two senior engineers at $16K a month from months 2 and 4.
  - `bridge-raise` — "Bridge round extends runway" (runway): $600K cash, $55K monthly revenue growing 10% a month,
    $140K payroll and $30K opex, one $13K a month hire in month 3 and a $1.5M bridge round in month 4.
  - `saas-scorecard` — "SaaS metrics scorecard" (metrics): $50K MRR, $6K new / $1.2K expansion / $1.8K churned /
    $400 contraction MRR, 120 customers, 12 new customers, $35K sales and marketing spend, 80% gross margin,
    $95K net burn.

### Backend (`backend/src/tools/starter.ts`, `backend/src/summaries.ts`, `backend/src/tools/schemas.ts`, `backend/src/server.ts`)

- `starter_scenarios` (`READ_ONLY`, `_meta.ui` the cap table view, no view change): with no `id` it lists the
  scenarios by name (`payload('overview', ws, lines, { rawText: true, scenarios })`) from `starterScenariosReport()`;
  with an `id` it looks it up with `starterScenario(id)` and loads it as an unsaved what-if draft:
  `draft = emptyWorkspace()` with the scenario's one section set, then
  `payload(view, draft, starterScenarioNote(sc), { draft: true, revisions: sectionRevisions(saved), scenario })`
  with the view from `starterScenarioView(section)` (`capTable` -> `captable`, `runway` -> `runway`, `metrics` ->
  `metrics`). The view's existing what-if banner shows Keep / Discard (`draft: true`), Keep saves that section with
  `fk_save_section` and the saved workspace's revisions the draft carries, Discard reloads the saved workspace.
- The draft is a blank example company holding only the scenario's section, so no saved or sample number mixes into
  what the scenario shows; the saved workspace is loaded only for its revisions and is never changed. Nothing is
  saved by the tool.
- An unknown `id` returns `fail(...)` naming the six ids; bad arguments are refused by the schema
  (`starterScenariosSchema = modelInput({ id })`, strict: only `id`, no `save` field; empty, blank or overlong id
  refused).
- Text: the list (count, then per scenario id, name, view, summary, question and what to try), or the scenario note
  (name and id, summary, question and what to try, that it is an example company shown as an unsaved what-if, Keep
  or discard) followed by `summarize(view, draft, ...)` — the same summary the view's text shows.
- `starterScenarioView`, `starterScenariosReport` and `starterScenarioNote` live in `backend/src/summaries.ts`;
  `registerStarterTools` is registered in `backend/src/server.ts`.

### Docs

- `README.md` (Overview row, Things to say, `starter_scenarios` tools-table row), `CHANGELOG.md`, `STATUS.md`,
  `docs/ACCURACY.md` (last reviewed line, "Starter scenarios" table row, tests bullet), `docs/LAUNCH.md` (38 tools:
  34 for the model, 4 visible only to the view), `infra/app-check.calls.json` (`starter_scenarios` entry with
  `id: "seed-round"`).

## Tests

- `code/test/starter-scenarios.test.ts` (9): six unique named scenarios covering the three asked-for examples and all
  three sections; id lookup trims and ignores case, returns fresh copies, unknown id `undefined`; info carries the
  six public fields only; every scenario computed by its model with hand-worked numbers: `seed-round` (price
  2.2564, 2,659,047.62 new shares = 20%, pool 10%, Angel SAFE at cap 606,666.67 shares = 4.563%, Alex 33.85%, Sam
  26.33%, no warnings), `safe-conversion` (price 0.9444, Angel cap 0.7265 = 4.0625%, Bridge 20% discount 0.7556 =
  7.8125%, founders 26.5625% each), `two-round-path` (seed $1.5556 then Series A $3.0247, Alex 30.25%, Sam 24.20%,
  Seed lead 15.56%, pool 10%, founders 100% -> 70% -> 54.4%), `hire-two-engineers` (month-1 net burn $121,400;
  10.97 months, cash out month 11 / 2027-10, against 14.15 months without the hires), `bridge-raise` (net burn
  $126,000; default alive, breakeven 2028-04, $1.5M raised, against 4.8 months / month 5 without the bridge), and
  `saas-scorecard` (growth 11.1% good, payback good, quick ratio good, magic number 1.71x great, burn multiple ok,
  revenue churn 4.9% ok, NRR 76.4% poor).
- `backend/test/starter-scenarios.test.ts` (7): schema (empty object and every id, id with spaces, empty / blank /
  overlong / non-string id, `save` and other unknown fields naming "Valid fields: id.", JSON schema only `id`, no
  required fields, description names the ids); the list text (6 scenarios, ids, names, views, question and try
  lines); `starterScenarioView` mapping; the load note (name and id, question, what to try, view, Keep or discard).
- `backend/test/server.e2e.test.ts` (+4, 168 tests): the full stdio server: list by name changes nothing; each of
  the six loads as a draft in its own view with the saved revisions and no sample or saved number (the file is byte
  for byte the same); Keep (`fk_save_section` with the draft's section, the revisions it carried and its view) saves
  the cap table, runway and metrics scenarios; an unknown id, unknown field and blank id are errors saving nothing.
- Updated: `backend/test/server.e2e.test.ts` tool list 38 with `starter_scenarios: [true, false, true]`,
  `backend/test/http.e2e.test.ts` and `backend/test/http.server.test.ts` tool counts 38, `backend/test/readonly.test.ts`
  (the new read-only tool is called bare by the list loop and in run mode; nothing on disk changes),
  `infra/app-check.calls.json`.

## Gates

- Full `npm run verify` through `heavy.sh founder` in `~/.cache/vibe-r14/r47-starter-scenarios` (a copy of the
  worktree with the main checkout's `node_modules` copied and `@founderkit/core` linked to its own `code/`):
  typecheck clean (code, backend, frontend); vitest **165 files, 2,388 passed, 1 skipped, 2 failed (2,391)**. Both
  failures were the HTTP timeout tests (`backend/test/http.e2e.test.ts` "exits cleanly on SIGTERM even when a
  stalled request holds a connection open" and `backend/test/http.server.test.ts` "closes a connection whose body
  never finishes, with 408") caught mid-test when `heavy.sh` paused the job at load 121 and resumed it at 99; rerun
  together directly at `nice -n 19`: **2 files, 66 passed**. Every test passes (2,390 passed, 1 skipped).
- After the full run the only code change was `STARTER_SCENARIO_IDS` from `SPECS.map(...)` to a literal array (a
  top-level call kept the scenario data in the frontend bundle; `app.html` had grown by 4.3 kB). Typecheck clean;
  the starter, app-check and read-only tests rerun (25 passed); full `npm test` rerun on the final tree: **165 files, 2,390 passed, 1 skipped (2,391)**, exit 0.
- `npm run build` ok: frontend `dist/app.html` **770,096 bytes / 770.09 kB / 223.59 kB gzip** (the same as `main`
  `4a1afc0`: the scenario data is no longer bundled); backend `dist/index.js` 2.3 MB; `npm run demo:build` ok
  (`host.js` 1,408,356 bytes, `app.html` 770,096 bytes).
- `npm run demo:check` (browser, under `/tmp/headless-browser.lock`; cache copy of `check.mjs` patched to the
  cached Playwright Chromium 1255 with `PLAYWRIGHT_CORE` pointing at a cached `playwright-core`): **86/86 passed**.
- `npm run check:pack`: **passed** — tarball 5 files, **732.9 kB packed**, 3.2 MB unpacked, **38 tools** over HTTP,
  `/health` 200, `founder_dashboard` answered, SIGTERM exit 0.
- Not pushed or merged.

## Not done / left

- No frontend change: loading a scenario reuses the existing what-if draft banner (`draft: true` on the cap table,
  runway or metrics view) and the existing Keep (`fk_save_section`) / Discard actions. The draft is a blank example
  company holding only the scenario's section, so while it is open the other views show blank numbers.
- Keep on the bundled sample adopts the sample and replaces that one section, as any what-if Keep does; the scenario
  never writes itself (read-only, no `save` field).
- The scenarios are fixed (six, USD, made-up founders); customizing them is editing the numbers in the view after
  loading, or asking the assistant for the saved workspace's own numbers.
