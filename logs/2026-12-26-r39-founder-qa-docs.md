# 2026-12-26, round 39: docs QA — README, LAUNCH, DEMO, ARCHITECTURE and STATUS checked against the code

Branch `r39/founder-qa-docs` (worktree `.claude/worktrees/founder-qa-docs`) from `main` `f5e7890`.

## What was asked

Verify README.md, docs/LAUNCH.md and STATUS.md (and the other docs they point at) against the actual code: tool
names and the count (36), script names, test counts, flags. Run the repo's check scripts, fix stale statements and
broken examples (docs/examples only), and report what was stale.

## What was stale, and what changed

### README.md

- **Three `Cap table` rows in the view table** (merge leftovers from the three round-38 view branches): the two older
  copies are removed; the remaining row kept the fullest text. It now also:
  - attaches the draft term sheet panel to `term_sheet_draft` (it was sitting inside the `cap_table_audit`
    parenthetical, describing the wrong panel) and gives `cap_table_audit` its own panel sentence (counts, findings
    by severity, Close, cleared by another result);
  - says `safe_scenarios` takes 1 to 10 next-round pre-money valuations (5 by default), not "5 to 10";
  - names the round-trip **Cap table CSV** export and import (the content of the dropped duplicate row).
- **"Option grants and exercise" bullet**: said "(vesting is not modelled)". Now describes vesting (`grantDate`,
  `totalMonths` monthly, `cliffMonths`, whole-share rounding, measured at the round's `closeDate`, else `exitDate`,
  else today; only vested shares exercisable and paid a spread at an exit; a grant without vesting dates is fully
  vested) as in `code/src/captable.ts` and `docs/ACCURACY.md`.
- **`cap_table_modeler` tool row**: adds pay-to-play (`payToPlay`) to the list of round terms.
- **Development checklist**: `npm run verify` also runs the web demo build.

### docs/DEMO.md

- A garbled duplicated sentence from the round-38 view merges ("The founder types the numbers ... notes, warnings
  and the Markdown, with Copy Markdown); `app.html?demo&termsheet` loads the same panel directly." and a second
  "The founder types ... copies the") is removed; the paragraph reads term sheet, audit, investor returns, then the
  own-company update flow.
- `demo:check` count: said **82 checks**; `infra/web-demo/check.mjs` has **84** (80 `check(` call sites, one inside
  the 5-vendor loop — paddle, lemonsqueezy, polar, recurly, revenuecat — which adds 4; the same arithmetic gives
  80 on the termsheet branch d438cd3, which round 38 logged as "was 80"). The two view branches each added 2 checks
  on their own copy and reported 82; after both were merged (aafbdc1 → 37e4ca4, HEAD) the count is 84. Updated to 84.

### docs/ARCHITECTURE.md

- Deliberate limits said "Taxes, vesting and expiry are not modelled"; vesting is modelled (monthly, cliff, vested-only
  exercise and exit spread) — now "Taxes, option expiry and early exercise are not modelled".
- View size quoted the 2026-12-15 build (about 343 kB / 97 kB gzip); now about 735 kB / 214 kB gzip (2026-12-26 build:
  `dist/app.html` 734.92 kB, gzip 213.51 kB).

### docs/LAUNCH.md

- Show HN draft A: "Cap tables import from a Carta-style stockholder CSV" → an Open Cap Table Format export
  (`.ocf.zip`, as Carta and Pulley write) or a CSV.
- First comment limits: "one priced round at a time, exit payouts ignore taxes and option vesting" → taxes, option
  expiry and early exercise are not modelled (vesting and later rounds are modelled).
- `npm run verify` comment: also the web demo build.

### STATUS.md

- New top row (this round); Snapshot rows brought current with "Before:" history kept: Tests (2051 passed, 1 skipped,
  142 files), Build (view 734.92 kB / 213.51 kB gzip, server bundle 2.3 MB), Packaging (`npm pack --dry-run -w
  backend`: 5 files, 706.0 kB packed, 3.1 MB unpacked), Environments (verify + demo check), Quick start (13 tools then,
  36 today).

## Checked and unchanged

- **Tool count and names**: 36 tools registered (32 offered to the model + 4 view-only `fk_get_state`,
  `fk_save_section`, `fk_save_investor`, `fk_import_holders`); README's tools table lists exactly the 32 model tools and
  the 4 view-only ones; 5 prompts (`startup-review`, `raise-readiness`, `term-sheet-what-if`, `compare-term-sheets`,
  `investor-update`) as the README and LAUNCH say. `backend/test/server.e2e.test.ts` asserts 36.
- **Recent tool schemas** against the README rows: `safe_scenarios` `preMoneys` 1 to 10; `hiring_plan` hires 0 to 20,
  months 1 to 36 default 18, raise; `runway_table` months default 12 capped at the horizon; `export_financials_csv`
  kind runway/cap_table/vesting/all, asOf, months default 12; `compare_term_sheets` 2 to 4 offers; `investor_returns`
  and `round_scenarios` 1 to 20 prices; `round_forecast` 1 to 5 rounds with poolPct 0 to 30.
- **Scripts and flags**: every `npm run` name in the docs exists in package.json; `setup --write/--remove`,
  `--global`, `--editor`, `--vscode-file root`, all 17 hosts, and the server flags `--http`, `--port`, `--host`,
  `--allowed-hosts`, `--version` (prints 0.1.0) exist.
- **LAUNCH claims**: `npm pack -w backend` is 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`,
  `package.json`); 36 tools / 32 + 4 / 5 prompts; `npx ... serve --http` handled by `bin/founderkit.mjs`;
  `reviews/2026-12-11-release-readiness.md` and `code/test/yc-guide.test.ts` exist.
- README quick-start blocks, links and anchors, the UI button names, layout names and `founderkit.ui.v2` key,
  troubleshooting flags, `docs/HOST_RUNS.md` and `docs/UI_LAYER.md` (names and paths).

## Gates

Run in `~/.cache/vibe-r13/r39-founder-qa-docs` (a copy of the worktree with the repo `node_modules` copied in),
Node 24.22, through `sh ~/.cache/vibe-r13/heavy.sh founder ...`:

- `npm run verify`: **exit 0**. Typecheck clean (code, backend, frontend); vitest **142 files, 2051 passed, 1 skipped
  (2052)**; frontend build `dist/app.html` **734.92 kB / 213.51 kB gzip**; backend bundle `dist/index.js` 2.3 MB and
  the UI bundle copied; `demo:build` ok (host.js 1,369,649 bytes, app.html 734,920 bytes).
- `npm run demo:check` (headless Chrome; a cache-only copy of `check.mjs` launched the Playwright Chromium with
  `executablePath`, as in round 38; the committed `check.mjs` still launches channel `chrome`): **not completed**.
  The first run started through `heavy.sh` and was SIGSTOP-paused when the 1-minute load crossed 120; while paused
  Playwright's 30 s click timeout on the update view's Record-as-sent button (`[data-act=upd:record]`) ran out and
  the script exited 1 (Playwright `TimeoutError`, no check reported failed). A second run waited in the queue for
  30 minutes while the machine load stayed 85-166 (its background time limit was reached before a slot opened), so
  the merged check list was not observed end to end this round. The view, server and demo were not changed by this
  round (docs only).
- `npm pack --dry-run -w backend`: 5 files, 706.0 kB packed, 3.1 MB unpacked.
- Not run: `npm run check:git`, `check:dsh`, `check:app`, `node infra/quickstart-check.mjs` (they need the npm
  registry, dsh/pnpm installs, a GitHub package or Chrome channel `chrome`, none available offline on this machine).

## Not done / left

- Docs only: no source, test, view, workflow or manifest change.
- `CHANGELOG.md` still records "vesting is not modelled" inside the older round-25 entry, as that entry's history;
  the round-29 entry adds vesting. Not rewritten.
- `backend/src/tools/captable.ts`'s `safe_scenarios` description says "across 5 to 10 next-round pre-money
  valuations" while its schema allows 1 to 10 (code text, left for a code round).
- Not merged or pushed.
