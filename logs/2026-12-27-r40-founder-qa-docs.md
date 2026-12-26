# 2026-12-27, round 40: docs QA — README, LAUNCH, ACCURACY, DEMO, ARCHITECTURE, UI_LAYER, CHANGELOG and STATUS against the round-39 code

Branch `r40/founder-qa-docs` (worktree `.claude/worktrees/r40-founder-qa-docs`) from `main` `4f017b7`.

## What was asked

Compare README.md, docs/LAUNCH.md, docs/ACCURACY.md, docs/DEMO.md, docs/ARCHITECTURE.md, CHANGELOG.md and docs/* with
the code: the tool count (37), every tool name and option, the 1,000 ratio ceiling, `cofounder_split`, `check:pack`, the
Windows CI job, the HTTP transport flags, the Snapshot numbers and the "known limits". Fix stale or wrong statements
(docs only) and note what could not be verified.

## What was stale, and what changed

### README.md

- **DeepSeek Harness** (line 113) said edits in the view save "only with `allowAppToolCalls: allow`"; `docs/HOST_RUNS.md`
  shows `approve` also saves during the model's turn (and is refused when the agent is idle), while the default `deny`
  refuses. The sentence now says so (and agrees with the section further down, line 232).
- **Troubleshooting** "The view does not appear" said "FounderKit is not yet tested in a live host". It has run in the
  AppBridge test host and, by a robot, in MCP Inspector and Open WebUI (`docs/HOST_RUNS.md`); it has not been run in
  Claude, ChatGPT or VS Code. Reworded to say that.
- **Limits**: the 1,000 display ceiling for percentages, multiples and payback (round 39) was documented in
  `docs/ACCURACY.md` and the CHANGELOG but not in README's limits; one sentence added under Benchmarks.

### docs/ARCHITECTURE.md

- Opening line said FounderKit "has run only in the local dev host built on the official SDK's AppBridge, not yet in a
  live host". Now: the AppBridge dev host and, by a robot, MCP Inspector, Open WebUI and DeepSeek Harness; not yet in
  Claude, ChatGPT or VS Code.
- Diagram listed only two app-only tools (`fk_save_section`, `fk_save_investor`); there are four (the text below
  already said four). Now `fk_get_state, fk_save_section, …`.
- View size quoted the 2026-12-26 build (735 kB / 214 kB gzip); now about 742 kB / 215 kB gzip (2026-12-27 build:
  `dist/app.html` 741.75 kB, gzip 215.37 kB).

### docs/DEMO.md

- Setup note said FounderKit was "tested only in our own AppBridge host"; now the AppBridge host plus the robot runs
  in MCP Inspector, Open WebUI and DeepSeek Harness, not yet Claude, ChatGPT or VS Code.

### docs/UI_LAYER.md

- Constraints: the `data-act` shell action list omitted 8 of the 18 ids in `RESERVED_ACTIONS` (`ui/actions.ts`),
  including `audit-dismiss` added in round 39 and `share*`, `add-later`/`del-later`, `import-ocf`/`ocf-cancel`. The
  list now names all 18 and points at `RESERVED_ACTIONS`.

### CHANGELOG.md

- The investor-returns panel entry (round 38) said "the demo check runs the question and checks the panel at 390 px
  (82 checks)". On the merged tree `infra/web-demo/check.mjs` has 84 checks; now "(84 checks after the round-38 merge;
  82 on the branch)".

### STATUS.md

- **Merge leftovers removed**:
  - a second, shorter `r39/founder-cofounder-split` top row (duplicate of the fuller one above it, "Gates: see the
    log.");
  - a round-28 `r28/fk-exercise-cash` top row whose text ends `GATES_PLACEHOLDER` (the full row is two lines above);
  - seven stale duplicate Snapshot rows (older copies of Build, Packaging, Environments, Performance, Web demo, Quick
    start (D4) and Not verified that sat after the current rows — the older Build quoted 463.16 kB, the older
    Packaging 402.1 kB, the older Environments lacked the `windows` job, the older Quick start said "13 tools");
  - duplicate Next-queue item 11 bullets: the un-struck copy still said "metrics ratios are not" capped and that the
    view's share-rounding message runs only on a DOM event, both done in round 39; the Linux bullet said the store and
    lock tests were untested on Linux while CI's ubuntu runners run them by name.
- **Snapshot brought to this round** (with "Before:" kept):
  - Tests: **2263 passing, 1 skipped, 153 files locally** (was 2051 / 142), tools 37 (was 36), `demo:check` 84/84.
  - Build: view **741.75 kB / 215.37 kB gzip**, server bundle 2.3 MB, `demo:build` app.html 741,759 bytes, host.js
    1,388,065 bytes (was 734.92 / 213.51).
  - Packaging: **717.2 kB packed, 3.2 MB unpacked**, 37 tools, `check:pack` answers `/health` and `founder_dashboard`
    over HTTP (was 706.0 kB, 3.1 MB, 36 tools).
  - Environments: verify **153 files, 2263 passed, 1 skipped**; `check:pack` pass; web demo check **84/84**; CI list
    adds the `pack` job; the `windows` job has now run on GitHub: its first run failed on the SIGTERM exit test in
    `backend/test/http.e2e.test.ts`, fixed in 4f017b7 to expect the signal on win32 (a green re-run was not seen from
    here).
  - Not verified: the host list now names the robot runs; Windows on Node 24 after the SIGTERM-test fix (was "not yet
    run").
  - Quick start: 37 tools today, and the check requires the 5 main tools by name (`founder_dashboard`,
    `runway_simulator`, `cap_table_modeler`, `saas_metrics_scorecard`, `fundraising_pipeline`), not "the 5 view tools".
- **Next queue**: item 6 (717.2 kB, 37 tools); item 10 and item 11 as above; "Verify it" says 2264 tests (was 2061).
- New top row for this round.

## Checked and unchanged

- **Tool count and names**: 37 tools registered = 33 model-facing (README's tools table lists exactly these 33 in 31
  rows: 29 single-tool rows plus `upsert_investor`, `remove_investor` and `set_company_profile`, `reset_workspace`) + 4 view-only
  (`fk_get_state`, `fk_save_section`, `fk_save_investor`, `fk_import_holders`). `backend/test/server.e2e.test.ts` and
  `backend/test/http.server.test.ts` assert 37; `infra/check-pack-http.mjs` logged 37 over HTTP. 5 prompts.
- **Tool options and bounds**: every README tools-table row read against `backend/src/tools/schemas.ts` and the tool
  modules — `runway_simulator`/`runway_table`/`compare_runway_plans`/`hiring_plan` (hires 0–20, start 1–24 or
  YYYY-MM, months 1–36 default 18, raise month default 1), `cap_table_modeler` (poolTopUp `{shares}` or
  `{percentOfPost}` 0–50 or `targetPoolPct`, payToPlay, option vesting and exercise), `compare_term_sheets` (2–4
  offers, `matchAt`, `save: false`), `term_sheet_draft`, `exit_scenarios`/`investor_returns` (1–20 prices, `exitDate`),
  `round_scenarios` (1–20, poolPct 0–30), `round_forecast` (1–5, poolPct 0–30), `vesting_schedule`,
  `cofounder_split` (2–12, scores 0–10, weights 0–1000, cliff 0–120 default 12, period 1–120 default 48, the ten
  warnings), `cap_table_diff`, `cap_table_audit` (`asOf`, `ok`, `empty`), `safe_scenarios` (1–10 preMoneys, id/index
  or hypothetical), `export_financials_csv` (`kind` runway/cap_table/vesting/all, `asOf`, `months` default 12),
  `export_cap_table_csv` / `import_cap_table_csv` (1,000 holders, 200 grants, `totalMonths` 0–600), `export_summary`
  (`asOf`), `export_investor_update` (`format`, `month`, `asOf`), `export_ocf` (formationDate, country, subdivision,
  asOf, format), `import_financials`, `import_subscriptions` (6 sources) / `import_stripe`, `investor_update`,
  `saas_metrics_scorecard`, `fundraising_pipeline`, `upsert_investor`, `remove_investor`, `set_company_profile`,
  `reset_workspace`.
- **1,000 ratio ceiling**: `RATIO_CEILING = 1000` in `code/src/format.ts`; `fmtPct`/`fmtRatio`/`fmtMultiple` cap at
  "over 1,000…" / "below -1,000…", computed values and grades unchanged; ACCURACY's metrics Limits and Number display
  sections and the CHANGELOG "Ratio display" entry say the same.
- **`cofounder_split`**: `code/src/cofounder-split.ts` and `backend/src/tools/cofounder.ts` match the README row and
  the ACCURACY row (largest-remainder apportion to 0.01%, exactly 100%, shared vesting, warnings, read-only).
- **`check:pack`**: `infra/check-pack-http.mjs` matches LAUNCH and README: five required files, no dependencies, the
  version, `--http --port <free>`, `/health` 200, `initialize`, `tools/list`, `tools/call founder_dashboard` from the
  sample, SIGTERM stop; CI `pack` job on Node 20. Run: pass (below).
- **CI job list**: `.github/workflows/ci.yml` has `verify` (ubuntu Node 20, 22), `quickstart` (Node 20), `os`
  (`macos-15-intel` + `windows-latest`, Node 22), `windows` (Node 24: `npm ci`, typecheck, build, test, demo:build),
  `app-check` (Node 22), `pack` (Node 20) — as README's Development checklist says.
- **HTTP transport flags and guards**: `--http`, `--port` (0–65535, 0 = free port, `$PORT`), `--host` (default
  127.0.0.1), `--allowed-hosts` (comma-separated, normalized, no wildcard), `--version`/`-v`, `--help`/`-h`; 4 MiB
  body (413), 30 s headers, 120 s request (408), 403 foreign `Host`/`Origin`, 405 GET/DELETE on `/mcp`, `/health`
  GET/HEAD only — as README, ARCHITECTURE and SECURITY say.
- **Known limits**: ACCURACY's Limits sections, ARCHITECTURE's Deliberate limits and UI_LAYER's Known limits read
  against the code: vesting, option exercise, pay-to-play, secondary sales, notes (MFN, anti-dilution, annual
  compounding), term sheet comparison, investor update, runway, metrics, OCF import/export, CSV, subscriptions.
- **DEMO sample numbers** (13.3 months, 54.6%, 2.08x, $1M of $6M) match `backend/test/summaries.test.ts`; the
  `docs/screenshots/*`, links and anchors exist.

## Gates

Run on the cache copy `~/.cache/vibe-r13/r40/founder-qa-docs` (worktree + the repo `node_modules`), Node 24.22.0,
npm 11.19.1, nice 19:

- `npm run verify`: **exit 0**. Typecheck clean (code, backend, frontend); vitest **153 files, 2263 passed, 1 skipped
  (2264)**; frontend build `dist/app.html` **741.75 kB / 215.37 kB gzip** (Vite 8.4.1); backend bundle
  `dist/index.js` 2.3 MB and the UI bundle copied; `demo:build` ok (app.html 741,759 bytes, host.js 1,388,065 bytes).
- `npm run check:pack`: **exit 0** — `founderkit-mcp-0.1.0.tgz`, 5 files, **717.2 kB packed, 3.2 MB unpacked**,
  no dependencies, `--version` 0.1.0, `--http --port <free>` listening, `GET /health` -> 200
  `{"ok":true,"version":"0.1.0"}`, `initialize` -> founderkit 0.1.0 (protocol 2025-06-18), `tools/list` -> **37
  tools**, `tools/call founder_dashboard` -> "FounderKit: Lumen Labs (sample)", SIGTERM -> exit 0.
- `npm run demo:check`: **84 passed, 0 failed, exit 0** (2026-12-27). A cache copy of `infra/web-demo/check.mjs` was
  patched to launch the cached Playwright Chromium with `executablePath` (the machine has no channel `chrome`), and
  ran under `/tmp/headless-browser.lock` with `PLAYWRIGHT_CORE` from a cache copy of playwright-core 1.65.2; the
  committed `check.mjs` still launches channel `chrome`.
- Not run: `check:git`, `check:dsh`, `check:app`, `quickstart-check.mjs` (npm registry, dsh/pnpm installs, a GitHub
  package or Chrome channel `chrome`; not available offline here).

## Not done / left

- Docs only: no source, test, view, workflow or manifest change.
- `backend/src/tools/captable.ts`'s `safe_scenarios` description still opens "across 5 to 10 next-round pre-money
  valuations" while its schema allows 1 to 10 (README, CHANGELOG and ACCURACY say 1 to 10). Code text, left for a code
  round as round 39 logged.
- The `windows` job's green re-run after 4f017b7 was not verified (offline); the npm registry checks in LAUNCH (name
  free, publish) and a live host run are also unverified here.
- Not merged or pushed.
