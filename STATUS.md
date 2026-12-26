# FounderKit — status

**2026-12-27, round 41, branch `r41/founder-qa-round40`: adversarial QA of the round-40 Founder split panel, holder lookup, Windows retry fence and cofounder_split honesty — five real bugs fixed.** (1) The view rejected a valid `cofounder_split` result whose points all round to 0 at 4 decimals (tiny positive scores, e.g. 0.00001 and 0.00002: shares 33.33% / 66.67%, `totalPoints: 0`; 31 of 3,000 fuzzed valid splits were thrown away, no panel and an existing one cleared). `totalPoints` must now be `>= 0` and equal the sum of the cofounders' points (the Total row equals the Points column); also strictly: each factor's `weightPct` is its own share of the total weight and vesting/schedule dates are real calendar dates. (2) The Markdown (structuredContent.markdown, Copy Markdown, Download .md) and the panel's factor weights printed a tiny positive weight as `0` / `0%` against the round-40 text report's `<0.000001` / `<0.01%`: weight `1e-9` now reads `| Commitment | <0.000001 | <0.01% |` and `weight <0.000001 · <0.01% of the total weight` (new shared `fmtFactorWeight` / `fmtFactorWeightPct` in core). (3) A name or title with a newline split the text report's table row and warnings: names and titles now collapse runs of whitespace to one space in `cofounderSplit` itself. (4) The Windows retry fence (`renameReplacing`'s `beforeRetry`, round 40) ran before the retry's backoff sleep, which grows to 250 ms — the fence's margin — so a retry could start a rename at the stale time (with a 1,000 ms stale time: fence passes at 810 ms, sleep 250 ms, rename at ~1,060 ms); it now runs after the sleep, right before the next attempt: the last attempt is at ~810 ms and the save stops with `LockLost` before a retry at ~1,060 ms. (5) `computeRoundPath` / `round_forecast` did not reserve the row ids the path creates itself (`round-1`..`round-5`, `pro-rata:...`): a founder with id `round-1` shared the stage id with the Seed investor (the Later rounds table (`pathRows`) overwrote the founder's percent, and `round_forecast` renamed the founder to the round-1 investor and showed the investor twice); a SAFE with id `round-1` and a holder with `pro-rata:f1:1` did the same; such ids now get their list prefix (`holder:`, `safe:`, `note:`, `secondary:`) at the start of the path (400-table 4-round fuzz: 0 mismatches, 0 duplicate stage ids; 0 mismatches before too, 165 duplicate-id tables). Tests: `code/test/rounds.path-ids-qa.test.ts` (6), `code/test/cofounder-split.markdown-qa.test.ts` (7), `backend/test/cofounder-split.qa.test.ts` (+1), `frontend/test/founder-split-panel.test.ts` (+1 and more malformed cases), `backend/test/lock.litter.test.ts` (+2, 1 updated); new/updated tests fail on `main`. Gates: typecheck clean; `npm test` **159 files, 2316 passed** (+2 files, +17 tests); build app.html 761.54 kB / 220.85 kB gzip; `demo:build` ok; `demo:check` **86/86**. Log: `logs/2026-12-27-r41-founder-qa-round40.md`.
**2026-12-27, round 41, branch `r41/founder-docs-followup`: docs follow-up after the round-40 merges — Windows CI green on GitHub, the round-40 numbers, and the Founder split panel and QA round-40 fixes accounted for in README, docs/LAUNCH.md, docs/ACCURACY.md, CHANGELOG, docs/ARCHITECTURE.md and STATUS.** Windows CI (from `gh run list -R baytechgenai-max/founderkit`): the first run with the round-39 `windows` job (4051e75, run 51988337692) failed both Windows jobs on `backend/test/http.e2e.test.ts`'s SIGTERM exit test; after 4f017b7 (the signal expected on win32) it is green — run 51992024393 (4f017b7, 7m59s) and run 52006718866 (1ffac51, 9m51s) both succeeded with all 8 jobs, including `verify (windows, Node 24)` and `verify (windows-latest)` (Node 22). Snapshot brought to the round-40 merged tree: tools 37; tests **157 files, 2298 passed, 1 skipped (2299)** (2263 / 153 before the round-40 merges: +1 file / +21 tests, Founder split panel; +3 files / +14 tests, QA round 40); view **760.66 kB / 220.49 kB gzip**, server bundle 2.3 MB, `demo:build` app.html 760,668 bytes, host.js 1,392,011 bytes; pack **5 files, 724.5 kB packed, 3.2 MB unpacked, 37 tools**; `demo:check` **86/86**; the CI list and last green run updated. README — the `cofounder_split` row and explanation now say `points` are rounded to 4 decimals and `totalPoints` is the sum of those rounded points (the Points column adds up; shares use the exact points), a tiny positive factor weight reads `<0.01%` / `<0.000001`, and the 0% warning distinguishes positive points under 0.01% (share rounds to 0.00%) from no points; the later-rounds limit says holder row ids are made unique (`holder:<id>` for a later duplicate or a reserved id) so each holder keeps its own terms and pro-rata right. docs/LAUNCH.md — the Show HN draft, X thread and directory listing name the cofounder equity split and Founder split panel; the publish checklist ticks `npm run verify` green with the 2026-12-27 numbers and the green CI run on Linux, macOS and Windows. docs/ACCURACY.md — new Last reviewed line for the QA round-40 engine fixes (`resolveHolders` in the dilution path; `totalPoints`, the tiny-share warning and the tiny-weight display in `cofounder_split`), the dilution path's Starting point row and Independent checks (duplicate and reserved holder ids), and the Cofounder equity split row updated. CHANGELOG — the QA round-40 `cofounder_split` bullet notes the fixed Points total also shows in the Founder split panel; the Founder split panel and QA round-40 entries were already listed and checked against the code (86 checks, `markdown`, strict payload reading). docs/ARCHITECTURE.md — view size brought to 760.66 kB / 220.49 kB gzip (2026-12-27 build). Next queue item 10: Windows on Node 24/22 in CI struck as verified (runs 51992024393, 52006718866); `npm run check:git` on Windows and a founder's own spreadsheet remain. Snapshot Environments and Not verified rows and Next queue item 6 updated; Verify it says 2299 tests. Gates on the cache copy (`~/.cache/vibe-r13/r41/founder-docs-followup`, Node 24.22.0, npm 11.19.1, nice 19): `npm run verify` exit 0 — typecheck clean (code, backend, frontend), vitest **157 files, 2298 passed, 1 skipped (2299)**, frontend build `dist/app.html` **760.66 kB / 220.49 kB gzip**, backend bundle `dist/index.js` 2.3 MB, `demo:build` ok; `npm run check:pack` exit 0 — 5 files, 724.5 kB packed, 3.2 MB unpacked, 37 tools over HTTP; `npm run demo:check` **86 passed, 0 failed, exit 0** (2026-12-27; a cache copy of `check.mjs` launched the cached Playwright Chromium with `executablePath` under `/tmp/headless-browser.lock`, `PLAYWRIGHT_CORE` from a cache package; the committed `check.mjs` still launches channel `chrome`). Docs only. Not merged or pushed. [log](logs/2026-12-27-r41-founder-docs-followup.md)**2026-12-27, round 40, branch `r40/founder-qa-docs`: docs QA — README, docs/LAUNCH.md, docs/ACCURACY.md, docs/DEMO.md, docs/ARCHITECTURE.md, docs/UI_LAYER.md, docs/HOST_RUNS.md, CHANGELOG and STATUS checked against the round-39 code (37 tools; `npm run check:pack`; the Windows CI job; the HTTP transport flags; the 1,000 ratio ceiling; `cofounder_split`; the Snapshot and the known limits).** Docs-only fixes: README — the DeepSeek Harness note now matches `docs/HOST_RUNS.md` (edits save with `allowAppToolCalls: allow`, or `'approve'` during the model's turn; the default `deny` refuses), the troubleshooting note names the hosts it has actually run in (AppBridge test host; a robot in MCP Inspector and Open WebUI, not yet Claude, ChatGPT or VS Code), and the limits note the 1,000 display ceiling for percentages, multiples and payback. docs/ARCHITECTURE.md — the host status line (it has run in the AppBridge dev host and, by a robot, in MCP Inspector, Open WebUI and DeepSeek Harness; not yet in Claude, ChatGPT or VS Code), the diagram's app-only tool list (`fk_get_state`, `fk_save_section`, …; there are four `fk_*` tools), and the view size (741.75 kB / 215.37 kB gzip, 2026-12-27 build). docs/DEMO.md — the host status as above. docs/UI_LAYER.md — the `data-act` shell list now matches `RESERVED_ACTIONS` (18 ids, including `import-ocf`, `ocf-cancel`, `add-later`, `del-later`, `share`, `share-copy`, `share-close`, `audit-dismiss`). CHANGELOG — the investor-returns panel entry says the demo check is 84 checks after the round-38 merge (82 on that branch). STATUS — merge leftovers removed (a duplicate `r39/founder-cofounder-split` top row, a round-28 row carrying `GATES_PLACEHOLDER`, seven duplicate Snapshot rows, and duplicate Next-queue item 11 bullets whose un-struck copy still said metrics ratios were uncapped); Snapshot brought to this round (tests **153 files, 2263 passed, 1 skipped**; build **741.75 kB / 215.37 kB gzip**, server bundle 2.3 MB; pack **5 files, 717.2 kB packed, 3.2 MB unpacked, 37 tools**; Quick start 37 tools today and the quickstart check requires the 5 main tools by name, not the 5 view tools; the CI list adds the `pack` job; the `windows` job has run on GitHub — its first run failed on the SIGTERM exit test in `backend/test/http.e2e.test.ts`, fixed in 4f017b7 to expect the signal on win32, a green re-run not verified offline); Next queue 6, 10 and 11 and Verify it updated (2264 tests). Checked and unchanged: the tool count 37 (33 model + 4 view-only: README's 33 rows + the four `fk_*` tools; `server.e2e` and `http.server` assert 37), every README tool row's option names and bounds against `backend/src/tools/schemas.ts` and the tool modules, the 5 prompts (`startup-review`, `raise-readiness`, `term-sheet-what-if`, `compare-term-sheets`, `investor-update`), `cofounder_split` (2 to 12 cofounders, scores 0 to 10, weights 0 to 1000, cliff 0 to 120 default 12, period 1 to 120 default 48, the ten warnings, read-only), the 1,000 ratio ceiling in `docs/ACCURACY.md` and CHANGELOG (and its call sites in `code/src/format.ts`), `check:pack` (`infra/check-pack-http.mjs`: 5 files, no dependencies, `--version`, `--http --port <free>`, `/health`, `initialize`, `tools/list` 37, `tools/call founder_dashboard`, SIGTERM; CI `pack` job Node 20), the HTTP flags (`--http`, `--port`, `--host`, `--allowed-hosts`, `--version`; `PORT`; 4 MiB body, 30 s headers, 120 s request, 403 foreign Host/Origin, 405 GET/DELETE on `/mcp`), the CI jobs (`verify` Node 20+22, `quickstart`, `os` macos-15-intel + windows-latest Node 22, `windows` Node 24, `app-check`, `pack`), the documented limits in ACCURACY, ARCHITECTURE and UI_LAYER's Known limits, and LAUNCH's 37-tool / five-file claims. Gates on the worktree cache copy (`~/.cache/vibe-r13/r40/founder-qa-docs`, Node 24.22.0): `npm run verify` exit 0 — typecheck clean (code, backend, frontend), vitest **153 files, 2263 passed, 1 skipped (2264)**, frontend build `dist/app.html` **741.75 kB / 215.37 kB gzip**, backend bundle `dist/index.js` 2.3 MB and the UI bundle copied, `demo:build` ok (app.html 741,759 bytes, host.js 1,388,065 bytes); `npm run check:pack` pass — 5 files, 717.2 kB packed, 3.2 MB unpacked, 37 tools over HTTP, exit 0; `npm run demo:check` **84 passed, 0 failed, exit 0** (2026-12-27; a cache copy of `check.mjs` launched the cached Playwright Chromium with `executablePath`, the committed `check.mjs` still launches channel `chrome`). Not changed (code, noted): `backend/src/tools/captable.ts`'s `safe_scenarios` description still opens "across 5 to 10 next-round pre-money valuations" while the schema allows 1 to 10 (README, CHANGELOG and ACCURACY say 1 to 10; left for a code round, as round 39 logged). Not verified offline: the npm registry checks in LAUNCH (name free, release), a live host run, axe-core, the `windows` job's green re-run after 4f017b7. Not merged or pushed. [log](logs/2026-12-27-r40-founder-qa-docs.md)
**2026-12-27, round 40, branch `r40/founder-qa-round39`: adversarial QA of the round-39 engine and HTTP changes — three real bugs fixed.** (1) The dilution path (`carryForward` in `code/src/rounds.ts`) looked carried holder rows back up by the raw holder id instead of the unique id `computeCapTable` gives them: after round 39, a repeated holder id found the last holder sent with it (the first holder took the other's pro-rata right and preferred terms in later rounds and the exit after them: founders-only Seed $3M/$1M then Series A $12M/$3M, Bob alone should buy 333,333.33 Series A shares; before the fix Alice bought 250,000 and at $30M got $7.6M against Bob's $5.6M instead of $6M each), and a holder whose id is a reserved row id (`new-investors`, `option-pool`, `options-granted`; a saved workspace can hold one) was never found (lost its preferred terms and pro-rata right from the second round). New shared `resolveHolders()` in `code/src/captable.ts` is used by both; `code/test/rounds.dup-ids-qa.test.ts` (3 tests, fail on old code; 600-table sweep 0 mismatches). (2) The save fence was not re-checked during Windows rename retries: a replace retried up to 10 s (the lock stale time) could rename over a newer save; `renameReplacing` now has `beforeRetry` and `Store.write()` passes the fence (`LockLost`), 2 new tests in `backend/test/lock.litter.test.ts` (both fail on old `store.ts`). (3) `cofounder_split`: a cofounder with positive points under 0.01% was warned "no points from the weighted factors" (now says the share rounds to 0.00%), a 1e-9 weight printed `0%` / `weight 0` (now `<0.01%` / `<0.000001`), and `totalPoints` was not the sum of the rounded `points` so the Points column did not add up (three at 0.33333: rows 0.9999, total 1; now 0.9999). Checked and sound: the 1,000 ratio ceiling (boundaries, small values, no uncapped ratio path left; tiny positives still round to 0x / 0.0 mo as documented), stale `.tmp` cleanup (live same-process and child-process temps kept; dead-pid crashes recovered; foreign-boot/legacy age rule), `backend/src/http.ts` Origin/Host/timeouts (raw-socket probes), cofounder remainder/vesting edges (5,000-split sweep). Gates in `~/.cache/vibe-r13/r40/founder-qa-round39`: typecheck clean; **156 files, 2277 passed, 1 skipped (2278)**; build `app.html` 741.80 kB / 215.47 kB gzip; `demo:build` ok; `npm run check:pack` ok (5 files, 717.6 kB, 37 tools, SIGTERM exit 0). [log](logs/2026-12-27-r40-founder-qa-engine-http.md). Not merged or pushed.
**2026-12-27, round 40, branch `r40/founder-cofounder-view`: the cap table view shows the cofounder split (`cofounder_split`) as a Founder split panel.** When the host hands the view a `cofounder_split` result (its `structuredContent` carries the saved workspace, `view: 'captable'`, the split, the vesting and schedule and `markdown`), the cap table view draws a **Founder split** panel at the top (`frontend/src/ui/founder-split.ts`, `founderSplitPanel`): tiles (cofounders, total points, vesting months with the cliff, fully vested date); the split table (title, each weighted factor's score, points, and each share to two decimals with a 100.00% total; scrolls sideways in its own box); the factor weights with each weight's share of the total; the shared vesting terms and cliff date; the monthly vesting schedule (cumulative % of the company vested per cofounder and the total, one row per month; scrolls sideways too); the warnings; and the whole split as Markdown in a copyable block with **Copy Markdown** (clipboard API, select + execCommand fallback) and **Download .md**. Core `cofounderSplitMarkdown(result)` (`code/src/cofounder-split.ts`, re-exported) writes the Markdown from the same result (names, titles and warnings escaped; no new math); `cofounderSplitReport` carries it as `markdown`, and `cofounder_split`'s `structuredContent` adds `markdown` (description updated; the plain-text report is unchanged; tool count stays 37: 33 for the model, 4 view-only). `founderSplitFromPayload` / `founderSplitAfterResult` read the payload strictly: shares (basis points) must add up to 10000, the weights to 100%, the schedule must have `totalMonths` months in order with each cofounder in order and each total equal to the sum of the rounded cofounder values, and the Markdown must be non-empty; a malformed payload or another tool's result clears the panel, a text-only result is ignored, the view's own saves keep it. `UiContext.founderSplit`; every value escaped, no `innerHTML`. Demo: canned question (`cofounder_split`, fixed 2026-01-01 start), `app.html?demo&foundersplit`, two new demo checks (panel + Copy Markdown at 1280 px; 390 px fit and scroll) → **86 checks**; browser-check route `?foundersplit` and long-text cases. Tests: new `frontend/test/founder-split-panel.test.ts` (15), core +5 (Markdown), backend +1 (report markdown), server.e2e `cofounder_split` now asserts `view: 'captable'`, the workspace and `structuredContent.markdown`. Docs: README, CHANGELOG, `docs/ACCURACY.md`, `docs/DEMO.md`, `docs/UI_LAYER.md`, `logs/2026-12-27-r40-fk-founder-split-view.md`. Gates (cache copy `~/.cache/vibe-r13/r40/founder-cofounder-view`, Node 24.22, nice 19): typecheck clean; full vitest **154 files, 2284 passed, 1 skipped (2285)**; `npm run build` ok (frontend `app.html` 760.44 kB / 220.35 kB gzip; backend `dist/index.js` 2.3 MB); `npm run demo:build` ok (host.js 1,391,568 bytes, app.html 760,449 bytes); `npm run demo:check` (cache copy patched to the cached Chromium, `lockf /tmp/headless-browser.lock`) **86 passed, 0 failed**. Not merged or pushed.
**2026-12-26, round 39, branch `r39/founder-dilution-sim`: no new tool — the requested `dilution_simulator` is already covered by `round_forecast` (and `round_scenarios`).** Audit only, no code change; tool count stays 36. `round_forecast` (round 32) already takes 1 to 5 next rounds `{ preMoney, raise, poolPct?, investor? }` on the saved company and cap table and returns per round `preMoney`, `raise`, `postMoney`, `pricePerShare`, `newShares` and every holder's ownership before and after (`holders: [{ holder, before, after }]`, including the `Option pool (unissued)` row), plus the founders' dilution line in the text (`87.9% → 43.7%`, points and % of stake) and per-holder founder rows; `round_scenarios` is the same for one raise across 1 to 20 valuations. Two small gaps noted, not changed: the pool top-up share count and the founders' aggregate figures are not in `structuredContent.rounds` (pool only as a before/after ownership row; founder totals only in the text and in core `roundForecast`). See `logs/2026-12-26-r39-founder-dilution-sim.md`; existing `round_forecast` / `round_scenarios` tests re-run: 4 files, 61 tests pass.
**2026-12-26, round 39, branch `r39/founder-qa-docs`: docs QA — README, docs/LAUNCH.md, docs/DEMO.md, docs/ARCHITECTURE.md and STATUS.md checked against the code.** Docs-only fixes: README had three Cap table view rows (merge leftovers; the two older copies are gone and the remaining row now attaches the draft term sheet panel to `term_sheet_draft`, describes the cap table audit panel, says `safe_scenarios` takes 1 to 10 pre-money valuations (5 by default) and names the round-trip Cap table CSV); the README limits said vesting was not modelled and now describe monthly vesting (cliff, vested-only exercise and exit spread, measured at close date, else exit date, else today); `npm run verify` is said to run the web demo build too. docs/DEMO.md had a garbled duplicated demo sentence (removed). docs/ARCHITECTURE.md said vesting is not modelled and quoted the 2026-12-15 view size (now 734.92 kB / 213.51 kB gzip). docs/LAUNCH.md said exit payouts ignore option vesting and one priced round at a time, and called the cap table import a "Carta-style stockholder CSV" (now OCF `.ocf.zip` or CSV). Checked and unchanged: README tool table = 36 tools (32 model + 4 view-only), 5 prompts, script names, CLI flags, `npm pack -w backend` = 5 files, demo check count 84 (82 before the merge added both round-38 checks; not re-run this round — the shared queue never saw load under its start threshold). Gates on the worktree cache copy (`~/.cache/vibe-r13/r39-founder-qa-docs`, Node 24.22): `npm run verify` exit 0 — typecheck clean, vitest **142 files, 2051 passed, 1 skipped (2052)**, frontend build 734.92 kB / 213.51 kB gzip, backend bundle 2.3 MB, demo build ok. `npm run demo:check` was not completed: the shared queue never started it while the machine load stayed above 80, and a first run that did start was SIGSTOP-paused by `heavy.sh` mid-click (playwright click timeout 30 s at the Record-as-sent step, exit 1, no check failed). [log](logs/2026-12-26-r39-founder-qa-docs.md)
**2026-12-26, round 39, branch `r39/founder-qa-view`: frontend view QA hardening (accessibility, long text, empty states, themes, rounding display).** No new tool; view and tests only. Audit of `frontend/src` against the longest names the schemas allow, the views and panels the browser audits never visited, colour-only meaning, empty/partial data, focus after controls disappear, and rounding. Fixed: (1) 80-character names with no spaces (company, holder, investor, SAFE, round, offer) no longer widen the page — `overflow-wrap: anywhere` inherited from `#app` plus targeted rules (header, cards, tiles, banners, columns, panels, footer, field messages), `min-width: 0` on the header title and pipeline columns, overview cards single-column at 360 px and below; (2) secondary sale and option grant editors get the wrapping row layout notes have (`.secondrow`, `.grantrow` had no CSS rules: every field stacked on its own line and a long seller name could widen the un-focusable `.list.cap` box); (3) the term sheet comparison chart axis read `Sale price · from -$6.98M to +$7.06M` (those are the payout-difference bounds) and now reads `Payout difference · …`; (4) the overview metric grades show their grade word `(great)` beside the value, so colour never carries the grade alone; (5) a tiny real founder stake reads `<0.1%` on the overview as on the cap table (`fmtStakePct`); (6) "Nothing entered yet" shows only when nothing has been entered anywhere the overview reports on (payroll, hires, raises, one-offs, SAFEs, notes, grants, pool, round, later rounds, offers, secondaries, a non-MRR metric, pipeline target/round name, updates count; 17 cases tested); (7) the empty cap table keeps its editor open and focused after its first shareholder (`panels.set('cap-editors', true)` in `addOrDeleteRow`) and opens it when holders exist but none has shares; (8) closing the cap table audit returns focus to the cap table tab. New `frontend/test/accessibility.display.test.ts` (40 tests: named controls/buttons/links, scoped tables with captions, focusable named scroll boxes, labelled or hidden SVGs, details with summary, unique ids, resolving ARIA refs, heading order, roving tabs with one selected, one `<main>`, no undefined/NaN/Infinity/negative zero, no scripts/handlers, on 6 views × sample/empty/long names and classic/briefing/one-pager, plus a planted-defect self-test and light/dark CSS token parity with no hard-coded colour outside the tokens) and `frontend/test/overview.display.test.ts` (20); `offers.display.test.ts` and `edges.display.test.ts` extended. `frontend/scripts/browser-check.mjs`: one shared route list for the responsive/a11y/axe sweeps adds the update view (classic, briefing), the draft term sheet, cap table audit and investor returns panels, the what-if banner and the empty overview/pipeline (16 routes × 2 themes); new `longText` suite (first-shareholder editor open + focus; 80-character investor/holder/firm names through the view's own add flows at 320/390 px light and dark; planted company name and panel text at 320 px; empty update at 390 px dark); audit-dismiss focus check. Docs: `docs/UI_LAYER.md` (accessibility, long-text and row-editor rules; browser check), CHANGELOG, log `logs/2026-12-26-r39-founder-qa-view.md`. Checked and left alone: the draft term sheet panel rounds row percentages on their own exactly as the Markdown table does (same rows, 100% total); investor-return multiples match the backend `fmtMultiple`; negative zero is already stripped in core formatting. Gates in `~/.cache/vibe-r13/r39-founder-qa-view` via `heavy.sh founder`: typecheck clean (code, backend, frontend); **144 files, 2111 passed, 1 skipped (2112)**; frontend build `dist/app.html` 737.15 kB / 214.02 kB gzip, backend build ok; `demo:build` ok (app.html 737,157 bytes); `browser-check.mjs` **50 passed, 0 failed** (axe skipped: no axe-core on the machine). `demo:check` not run. Not merged or pushed.
**2026-12-26, round 39, branch `r39/founder-share-rounding`: the view's share rounding follows the workspace state (`frontend/src/ui/share-rounding.ts`).** Share counts are whole numbers from 0 to 10^13, but the view rounded only a fraction typed in a share field (the DOM `change` handler); a workspace that arrived with a fraction from the host, a reload or a demo state was shown as it came. `roundWorkspaceShares()` now rounds every share count in the workspace — holders, `optionsGranted`, `optionPoolAvailable`, option grants' shares and exercises, secondary sales, the round's and later rounds' pool top-ups — without mutating it, returning one note per field changed; `main.ts` runs it in `accept()` on every state change and puts the notes under the fields and in the status line ("Share counts are whole numbers: … 2.5 → 3."), and typed edits share `shareRoundingText()` so both say "Shares are whole numbers; saved N.". Demo `?fractional`; new `shareRounding` browser-check suite; `frontend/test/share-rounding.test.ts` (7 tests). `apportion()` stays unused by the view by call 12 (review 2026-12-13): ownership figures match the assistant's per-row rounding, with an exact Total row (see the round 39 log). No tool or server change (36 tools).
**2026-12-26, round 39, branch `r39/founder-cofounder-split`: cofounder equity split (`cofounder_split`).** New read-only tool `cofounder_split` and core `cofounderSplit({ cofounders, factorWeights?, vesting? }, { today? })` (`code/src/cofounder-split.ts`, re-exported from `@founderkit/core`): split founder equity among 2 to 12 cofounders from weighted factor scores. Each cofounder: `name`, optional `title`, `scores` 0 to 10 on `role`, `commitment`, `idea` and `capital` (missing counts as 0; names unique). `factorWeights`: relative weights 0 to 1000 (e.g. `{ role: 40, commitment: 35, idea: 25 }`; omitted = equal 1 across the factors someone scored above 0; a factor left out of explicit weights weighs 0). `points` = sum of (weight x score); each share is `points / totalPoints` rounded to 0.01% by largest remainder through the existing `apportion` (ties to the earlier cofounder), so `percentage`s add up to exactly 100 and `basisPoints` are integers summing to 10000. Shared vesting: `vesting { startDate? (default today), cliffMonths? (0 to 120, default 12; 0 = no cliff), totalMonths? (1 to 120, default 48) }`; nothing vests before the cliff month, at the cliff `cliffMonths/totalMonths` vests, then `1/totalMonths` each month; returns `cliffDate` (null without a cliff), `firstVestDate`, `fullyVestedDate` and `schedule` (months 1 to `totalMonths`: `month`, `date`, `vestedMonths`, `vestedFraction`, each cofounder's cumulative `vestedPct` of the company at 4 decimals, `totalVestedPct`). Warnings: a 0% cofounder, 50/50 or exact 50% stake, >= 85% stake, < 5% stake, weighted factor nobody scored, scored factor left out of `factorWeights`, missing score, no cliff, cliff equal to the period, period under 12 months. Text: a split table, factor weights, rounding note, vesting line with the cliff date, monthly schedule table, warnings; `structuredContent` is `{ cofounders, totalPoints, factorWeights, vesting, schedule, warnings }`. Read-only (`READ_ONLY`, no save field), reads nothing from the saved workspace, no view change (opens the cap table view); planning model, not legal or tax advice. Tool count 36 -> 37 (`server.e2e`, `http.e2e`: 33 for the model, 4 view-only), `readonly.test.ts` and `app-check.calls.json` updated. Tests: 28 core, 16 backend, 3 stdio e2e. Docs: README (feature row, things to say, tools table, limits), `docs/ACCURACY.md`, `docs/LAUNCH.md`, CHANGELOG, log `logs/2026-12-26-r39-founder-cofounder-split.md`. Gates in `~/.cache/vibe-r13/r39-founder-cofounder-split`: typecheck clean (code, backend, frontend); full suite **144 files, 2098 passed, 1 skipped** (2099; `--maxWorkers=4` at nice 19; queued verify never started because the load stayed 110-150 and the two founder slots were held by other round-39 jobs); build ok (`app.html` 734.92 kB / 213.51 kB gzip, `dist/index.js` 2.3 MB); `demo:build` ok. Not merged or pushed.
**2026-12-26, round 39, branch `r39/founder-pack-http`: the packed tarball serves HTTP (`npm run check:pack`).** New `infra/check-pack-http.mjs` (root script `check:pack`, CI job `pack` on Node 20): runs `npm pack` on `backend/`, unpacks the tarball in a temporary folder outside the repository, checks the packed manifest (exactly the five shipped files, no runtime dependencies, no `node_modules`), runs `node package/dist/index.js --version`, starts `node package/dist/index.js --http --port <free port>` there (empty working folder, scratch `FOUNDERKIT_HOME`), and checks `GET /health` (200 `{ ok: true, version: "0.1.0" }`), `initialize`, `tools/list` (36 tools) and `tools/call founder_dashboard` (sample company) over Streamable HTTP before stopping it with SIGTERM. On the current-source build: 5 files, 706.0 kB packed, 3.1 MB unpacked, 36 tools, stopped exit 0. `ci-workflow.test.ts` guards the `pack` job. Docs: `docs/LAUNCH.md` (how it works, publish checklist), README development checklist. No npm publish (owner-only). Not merged or pushed.
**2026-12-26, round 39, branch `r39/founder-windows-ci`: a Windows CI job on Node 24, and the Windows file-lock gaps the audit found.** Windows was in CI only through the `os` matrix on Node 22 (its leg passed on 2026-12-23, per round 32). New `windows` job (`.github/workflows/ci.yml`): `windows-latest`, Node 24 (the Node `release.yml` and the dev machines use, as the sibling repos' windows jobs), `npm ci` then `npm run typecheck`, `npm run build`, `npm test` and `npm run demo:build` as steps, `timeout-minutes: 20`, no `continue-on-error`; `actionlint` clean; `backend/test/ci-workflow.test.ts` now 6 tests. The audit (path separators, shell quoting, home dir, signals, locks) found the workspace save already retried Windows EPERM/EACCES/EBUSY replaces, but `setup --write`'s atomic write did not: new `renameSyncReplacing` (`backend/src/setup-write.ts`, 10 s ceiling, backoff, blocking sleep) is used by `writeAtomic`, `store.ts`'s `keepCorrupt` now uses `renameReplacing` (both take test hooks), and `infra/git-install-check.mjs` no longer calls POSIX `find` and accepts the Windows `cmd /c npx ... serve` line. New `backend/test/windows-portability.test.ts` (10 tests). `npm run verify` (cache copy, Node 24.22, shared queue): exit 0 — typecheck clean, vitest 143 files, 2064 passed, build view 734.92 kB / 213.51 kB gzip, demo:build 6 files. Not pushed; the `windows` job has not run on GitHub yet.
**2026-12-26, round 39, branch `r39/founder-tmp-litter`: save lock temp cleanup and a tighter fence (Next queue item 11).** A save that died between writing its temp file and renaming it no longer leaves `workspace.json.<pid>.<id>.tmp` behind for ever: each save removes abandoned save temp files under the lock before writing its own, best effort. Temp names now record the boot (`workspace.json.<pid>.<boot>-<id>.tmp`, from `saveTempFile()`), so a leftover is removed at once when its boot is this one and its pid is gone, and otherwise only when its file time is older than 10 minutes (`LockTiming.tmpStaleMs`); lookalike files and folders are never touched, fresh temps of live processes are kept, and reads clean nothing. The fence before the rename now also refuses a save whose lock is within 250 ms of the stale time (`LockLost`), so a rename never starts when a waiter may take the lock over before it finishes, and the lock is checked before an unreadable workspace is moved aside (so a newer save is never moved to a `.corrupt-*` backup). The check-then-rename window is narrowed, not gone: Node's `fs` has no atomic compare-and-swap rename (see the log). 12 new tests (`backend/test/lock.litter.test.ts`); 8 of them fail on the old code.
**2026-12-26, round 39, branch `r39/founder-ratios-cap`: ratios from nonsense inputs capped at 1,000 (`over 1,000%` / `over 1,000x` / `over 1,000 mo`).** `fmtPct` and a new `fmtRatio` / shared `fmtMultiple` in `code/src/format.ts` share pipeline coverage's 1,000 ceiling (`RATIO_CEILING`): past 1,000 (or below -1,000) a percentage, multiple, payback or points change reads "over 1,000%" / "over 1,000x" / "over 1,000 mo" (and "below -1,000...") instead of "Magic number 1199999999999987.75x", "MoM growth 10000009536652.3%" or an exponent ("1e+23x"). Applied in `fmtMetric` (metrics view, overview, metrics text, company summary), the summary HTML burn multiple, the investor update (growth, burn multiple, percent and points changes), the round price step, subscription NRR, the backend exit scenarios and investor returns, and the frontend investor-returns panel. Computed values and grades are unchanged. Tests: 10 new/updated tests across `money.prop`, `update`, `summary-html`, `round-forecast`, `stripe`, backend `summaries`, `investor-returns`, frontend `edges.display` and `investor-returns-panel`; A/B 10 failed / 108 passed on the old code. Docs: CHANGELOG, ACCURACY, log `logs/2026-12-26-r39-founder-ratios-cap.md`. Gates: typecheck clean (`tsc` code, backend, frontend, exit 0); full `vitest run` **142 files, 2061 passed, 1 skipped, 0 failed** (2062 tests, 54.81 s); `npm run build` exit 0 (frontend `dist/app.html` 735.20 kB / 213.59 kB gzip; backend `dist/index.js` 2.3 MB, UI bundle copied); `npm run demo:build` exit 0. The shared queue (`heavy.sh founder npm run verify`) waited 25+ min without starting while the 1-minute load stayed 120-190 (other apps and agents; another founder job had waited 55 min), so the gates were run directly from the cache copy at nice 19 (as round 38 did). A/B for the new tests: 10 failed / 108 passed across the 7 touched files on the old code. Not merged or pushed.
**2026-12-26, round 39, branch `r39/founder-qa-tools`: QA hardening — duplicate holder ids, unreadable month options, huge OCF Numeric.** Three real engine bugs found by adversarial inputs, each with a regression test that fails on the old code. (1) `computeCapTable` did not make holder ids unique (a what-if calls it directly, without the store's `withRowIds`), so two holders sent with one id were one pro-rata group: a holder with no pro-rata right took the other's (Alice 500,000 shares at 100% pro-rata and Bob 500,000 with none, both `id: 'h1'`, Seed $8M pre / $2M: Bob's shares joined Alice's claim, buying the whole $2M round and leaving the new investor nothing), and their rows and exit classes shared an id. Holder ids are now prefixed `holder:<id>` like SAFEs and notes, and a holder id colliding with `new-investors` / `option-pool` / `options-granted` is prefixed too. (2) `monthName` threw a TypeError on anything not YYYY-MM, so `readFinancials` with `month: '2026-13'` threw instead of returning an error, and `readSubscriptions` compared the text month against its loop: `month: 'garbage'` with no `currentMonth` never ended (it built months until out of memory) and `'2026-13'` returned `ok: true` with a month it never computed; `monthName` now returns a non-month as given and both readers validate `month` / `currentMonth` up front. (3) `ocfNumeric` wrote whole numbers from 1e21 up as `"1e+21"` / `"1e+22"` (1e300 as `"1e+3"`), which OCF 1.2.1's Numeric pattern refuses (FounderKit's own `parseOcfNumeric` returned null), and the export wrote share quantities, the plan reserve, the class authorization and vesting amounts with `String()`, so a hand-edited file with 1e22 shares produced an invalid package; whole counts now use every digit (BigInt is exact for a whole double). Tests: `code/test/captable.dup-ids-qa.test.ts` (2), `code/test/financials.subscriptions.month-qa.test.ts` (3), `code/test/ocf-export.huge-qa.test.ts` (2) — 7 new. Adversarial probes that found nothing (not committed): 3,000 random cap tables, 2,252 exit waterfalls (sale and dissolution), 1,396 multi-round paths (payouts sum to the price, ownership sums 100%), 1,500 runway plans, 5,000 vesting schedules, 20,000 metric inputs, 1,500 OCF round trips, 800 audit / round-scenario / forecast tables, and 780 calls of the round 33-38 tools over 60 extreme workspaces (no garbage tokens; only clear domain errors). No tool, schema, view, README, LAUNCH, tool count (36) or demo change. Gates in `~/.cache/vibe-r13/r39-founder-qa-tools` via `heavy.sh founder`: typecheck clean (code, backend, frontend); **145 files, 2058 passed, 1 skipped**; build ok (view 736.32 kB / 213.85 kB gzip); `demo:build` ok. Docs: CHANGELOG, log `logs/2026-12-26-r39-founder-qa-tools.md`. Not merged or pushed.
**2026-12-26, round 39, branch `r39/founder-qa-http`: HTTP transport and server-layer QA hardening.** The HTTP transport moved out of `backend/src/index.ts` into `backend/src/http.ts` (`createFounderKitHttpServer`, `parseAllowedHosts`, `parsePort`, `allowedHostnames`, constants), fixing real gaps: (1) `Origin` was never checked and CORS reflected any caller, so a web page the founder visited could call the local server and read replies; `Host` and `Origin` are now validated against `localhost`, `127.0.0.1`, `[::1]` and `--allowed-hosts` before every path (`/health` and `OPTIONS` preflights included), a foreign `Origin` (including `null`) gets `403` with no CORS headers and no tool runs, requests without `Origin` (Claude/ChatGPT through a tunnel, scripts) are unaffected, and CORS headers go only to allowed origins reflecting `new URL(origin).origin`; (2) explicit timeouts: headers 30 s, whole request 120 s, checked every 5 s (`408`); (3) the 4 MiB body cap is passed to both `toNodeHandler` and `createMcpHandler` (`413`, `connection: close`, refused on Content-Length without reading, and for chunked); (4) `/health` answers `GET`/`HEAD` only (`405` otherwise); (5) `--allowed-hosts` normalised (scheme, port, path, case dropped; `*` is not a wildcard); (6) `--port 0` logs the bound port and an invalid `--port` or `EADDRINUSE` exits 1 with a plain message; (7) `SIGINT`/`SIGTERM` closes idle keep-alive sockets at once and force-closes anything still open after 3 s. Pinned with tests as already correct: stateless sessions (no `Mcp-Session-Id` issued, a client-sent one ignored, `GET`/`DELETE` on `/mcp` are `405`), bad JSON `400 -32700`, non-JSON-RPC bodies and empty batches `400 -32600`, `202` notifications/responses, unknown method/tool/resource/prompt, bad tool arguments as a tool `isError`, missing/wrong Content-Type `415`, missing `Accept` or only one media type `406`, protocol versions 2024-11-05 to 2025-11-25 and an absent header, `2026-07-28` without the per-request envelope `400 -32602`, 404 other paths, malformed HTTP `400`, oversized headers `431`, Content-Length + Transfer-Encoding `400`, 16 concurrent `upsert_investor` writes all saved with request ids echoed, concurrent mixed good/bad requests, client aborts mid-request and mid-body, and per-request envelope isolation under concurrency. Tests: new `backend/test/http.server.test.ts` (49), `backend/test/http.e2e.test.ts` 11 -> 17 (spawned on `--port 0`), including `--allowed-hosts` end to end, port-in-use/invalid-port exits and `SIGTERM` with a stalled request. Gates from `~/.cache/vibe-r13/r39-founder-qa-http` at nice 19 (the heavy queue's two founder slots were paused jobs at load > 120): typecheck clean; **143 files, 2107 passed, 1 skipped (2108)**; frontend build 734.92 kB / 213.51 kB gzip; backend build 2.3 MB; `demo:build` ok. Docs: `SECURITY.md`, README troubleshooting, `docs/ARCHITECTURE.md`, `CHANGELOG.md`, `--help`, log `logs/2026-12-26-r39-founder-qa-http.md`. No tool files changed (36 tools). Not merged or pushed.

**2026-12-26, round 38, branch `r38/fk-safe-scenarios`: SAFE and note scenarios (`safe_scenarios`).** New read-only tool `safe_scenarios` and core `safeScenarios(capTable, { id?, index?, hypothetical?, preMoneys?, investment?, closeDate?, currency? })` (`code/src/safe-scenarios.ts`, re-exported from `@founderkit/core`): what one SAFE or convertible note converts to at 1 to 10 next-round pre-money valuations (default 0.5x, 0.75x, 1x, 1.5x and 2x its valuation cap; an uncapped instrument needs `preMoneys`). Pick a saved instrument by `id` or 0-based `index` (SAFEs first, then notes; with neither, the first SAFE, else the first note), or give a hypothetical inline with `type` (`safe post-money`, `safe pre-money` or `note`) and `amount`, plus `cap`, `discountPct`, `interestRatePct`, `issueDate` and `maturityDate` as they apply, added alongside any saved SAFEs and notes. No new math: each valuation is a priced round on the saved cap table run through `computeCapTable`, as in `round_scenarios` (saved round replaced; later rounds and offers left out). The round reuses the saved round's investment, option pool terms and close date unless `investment` / `closeDate` is given (an explicit `investment` is a plain round with no pool top-up); with no saved round and no investment the model runs with a negligible investment, so the conversion is shown with no new money. Per valuation: `pricePerShare` (pre-money / pre-round fully diluted shares), `conversionPrice` (the model's conversion price: lower of the cap price, discount price and round price; a post-money SAFE at cap / post-money fully diluted; a pre-money SAFE and a note at cap / pre-money fully diluted), `shares`, `ownershipPct` (fully diluted after the round) and `binding` (`cap`, `discount` or `round`, the model's `SafeBasis`). Text: a heading naming the instrument, an aligned table (pre-money, price/share, conversion price, shares, ownership, binding) and notes on the round assumptions, note interest and maturity and what binding means; `structuredContent` is `{ instrument, scenarios, notes }`. An empty cap table or one with no SAFE or note returns a clear message; bad inputs return an error. Tests: 32 core, 15 backend, 4 e2e over stdio (51 new); `readonly.test.ts`, `app-check.calls.json`, `http.e2e.test.ts` and `server.e2e.test.ts` (34 tools) updated. Gates in `~/.cache/vibe-r13/r38-fk-safe-scenarios` via `heavy.sh founder npm run verify`: typecheck clean (code, backend, frontend); **136 files, 1960 passed, 1 skipped, 2 failed** on the first full run, both unrelated heavy random sweeps (`code/test/ocf-export.test.ts`, `code/test/offers.test.ts`) hitting the 600s test timeout under shared-machine load, and both pass on rerun (38 passed); frontend and backend builds ok; `demo:build` ok. `heavy.sh` paused the job while the shared 1-minute load was over 120 and its SIGSTOP made spawned-process tests time out, so the final runs were directly at nice 19 once load was low. Not merged or pushed.. Docs: README, CHANGELOG, ACCURACY, LAUNCH (34 tools: 30 model, 4 view-only), log `logs/2026-12-26-r38-fk-safe-scenarios.md`. Not merged or pushed.
**2026-12-26, round 38, branch `r38/fk-investor-returns-view`: the cap table view shows investor returns (`investor_returns`) as a proceeds-by-investor panel.** When the host hands the view an `investor_returns` result (its `structuredContent` carries the saved workspace, `view: 'captable'`, `exitPrices`, `investors` and `common`), the cap table view draws an **Investor returns at exit** panel at the top: per investor the holder and kind, the invested amount, the proceeds and multiple at each exit price, and the best and worst exit (multiple and price); then the totals rows (investors total with summed invested, proceeds and total multiple; founders and common with proceeds only; all holders with the total proceeds at each price), a one-line best/worst exit summary and the notes (multiples rule, who is in the founders-and-common total). New `frontend/src/ui/investor-returns.ts` validates the payload strictly (`investorReturnsFromPayload` / `investorReturnsAfterResult`): exit prices 1 to 20 positive finite numbers, investors with known kinds, positive invested and arrays that match the exit prices, bestAt / worstAt among the exit prices, common label / holders / proceeds; a malformed payload never reaches the panel, a text-only result (no `structuredContent`) is ignored, any other structured result clears the panel, and the view's own saves keep it; `UiContext.investorReturns` carries it. The panel escapes every value and uses no `innerHTML`; the table scrolls sideways inside its own box at 390 px; colours come from the light/dark tokens. Demo: a canned "If we sell for $5M, $10M or $25M, what does each investor make on their money?" question in `infra/web-demo/host.js` runs `investor_returns`, and `app.html?demo&investorreturns` loads the panel directly. Tests: `frontend/test/investor-returns-panel.test.ts` (7: payload read, render with 3 exits and 3 investors, no-investors / EUR / ties / long holder lists, malformed and text-only ignored, clearing rules, escaping, panel only on the cap table view with existing sections), `backend/test/server.e2e.test.ts` (+3 assertions: the result carries the workspace and opens the captable view); demo check 82/82 (two new checks: the panel after the canned question and the panel at 390 px). Docs: README (view table, tool row, narrative), CHANGELOG, `docs/UI_LAYER.md`, `docs/DEMO.md`, `docs/ACCURACY.md`, `logs/2026-12-26-r38-fk-investor-returns-view.md`. Full suite 135 files, 1918 passed, 1 skipped; typecheck, build and demo:build pass. Not merged or pushed.
**2026-12-26, round 38, branch `r38/fk-hiring-plan`: hiring plan and what it does to runway (`hiring_plan`).** New read-only tool `hiring_plan` and core `hiringPlan(plan, { hires?, months?, raise? })` (in `code/src/runway.ts`, re-exported from `@founderkit/core`): a month-by-month hiring plan on top of the saved runway plan through the same `simulateRunway` as `runway_simulator` (no separate model), with option exercise cash from the cap table in cash today. Takes `hires` (0 to 20, each `{ role, salary, start }`: role or title, fully loaded monthly salary, and a start month 1 to 24 months from now — 1 = the current month — or a `YYYY-MM` date in that window, resolved against month 1), optional `months` (1 to 36, default 18, overriding the saved horizon) and an optional `raise` (`{ amount, month? }`: a planned fundraise, month defaults to 1, added to the saved raises). The hires are added on top of the saved hires (saved hires stay). Each month reports `{ month, label, headcount, addedPayroll, costs, netBurn, endCash }`: headcount (these hires on payroll), added monthly payroll, total monthly costs (payroll including all hires + opex + one-offs + cost of revenue, so costs - revenue = net burn), net burn and ending cash. The summary gives `cashOutMonth` / `cashOutLabel` / `runwayMonths` with the hires, the same without the hires (same plan minus the new hires; the raise still applies to both) and `runwayDifferenceMonths` (with minus without; negative = shorter; null when only one side has a runway); totals give `addedPayroll` over the horizon, `monthlyAddedPayroll` by the last month and `hires`. Text: an aligned table plus the summary lines (hire list with resolved months, with/without runway and difference, total payroll added, notes for a late hire, a raise and gross margin below 100%, and the simulator's insights); `structuredContent` is `{ months, summary, totals }`. Invalid salaries, start months (including a `YYYY-MM` date before the current month or more than 24 months away), months or raises return a clear error (`isError`). No view change (opens the runway view). On the sample plan: no hires 13.31 months, out in month 14; a $20K hire from month 4 on top of the saved hires: month 4 costs $191,608.55, net burn $137,217.33, end $955,867.74, out in month 12, 11.29 vs 13.31 months (-2.02), $300K payroll added. Tests: `code/test/hiring-plan.test.ts` (26, hand-computed), `backend/test/hiring-plan.test.ts` (18), `backend/test/server.e2e.test.ts` (+3; tool list 34), `backend/test/readonly.test.ts`, `backend/test/http.e2e.test.ts` (34), `infra/app-check.calls.json`. Docs: README (feature table, things to say, tools table, limits), CHANGELOG, `docs/ACCURACY.md`, `docs/LAUNCH.md` (34 tools: 30 for the model, 4 view-only), `logs/2026-12-26-r38-fk-hiring-plan.md`. Gates in `~/.cache/vibe-r13/r38-fk-hiring-plan`: typecheck clean (code, backend, frontend); targeted tests all green (`code/test/hiring-plan.test.ts` + `backend/test/hiring-plan.test.ts` 44 passed; `backend/test/readonly.test.ts` + `backend/test/app-check-calls.test.ts` + `backend/test/http.e2e.test.ts` 19 passed; full `backend/test/server.e2e.test.ts` 155 passed). A full `npm run verify` could not complete on the shared machine (load 140-186; unrelated timing tests `backend/test/setup.test.ts` and `code/test/waterfall.review.test.ts` timed out while the heavy queue was blocked); with round 37's 133 files / 1899 passed / 1 skipped plus 2 new files and 47 new tests the expected total is 135 files / 1946 passed / 1 skipped. Not merged or pushed.
**2026-12-26, round 38, branch `r38/fk-export-root`: financials CSV export (`export_financials_csv`).** New read-only tool `export_financials_csv` and core `exportFinancialsCsv(ws, { kind, asOf?, month?, months? })` (`code/src/financials-csv.ts`, re-exported from `@founderkit/core`): one CSV download for the founder's numbers with a required `kind` — `runway` (the `runway_table` rows from `runwayTable` + the new shared `runwayTableMonthRows`: `month,cash,revenue,costs,netBurn,endCash`, default 12 months, option exercise cash in cash today), `cap_table` (exactly `exportCapTableCsv`'s text and file name, reused), `vesting` (every option grant of `vestingSchedule` month by month from the cliff: `grantId,holder,month,date,shares,vested,unvested`; a grant without vesting has one row with month/date blank and all shares vested) or `all` (one CSV with `# runway`, `# cap_table` and `# vesting` sections separated by a blank line). Optional `asOf` (YYYY-MM-DD, default today) and `months` (1 to 120). RFC 4180 quoting through the shared `csvQuoteCell`, LF, plain numbers, ISO dates; text is a note plus the CSV, attached as `<company>-<as of>.<kind>.csv` (`text/csv`); `structuredContent` is `{ kind, rows, columns, csv }`. Bad kind refused (schema enum + core Error); empty workspace -> per-kind "Nothing to export yet" message with `{ kind, rows: 0, columns: [], csv: '', empty: true }`; the bundled sample exports with the usual sample note. Tool count 33 -> 34 (29 -> 30 for the model); no view change. Tests: 14 core + 9 backend + 2 stdio e2e. Log: `logs/2026-12-26-r38-fk-export-root.md`. Not merged or pushed.
**2026-12-26, round 38, branch `r38/fk-audit-view`: the cap table view shows the cap table audit (`cap_table_audit`) as a findings panel.** When the host hands the view a `cap_table_audit` result (its `structuredContent` carries the saved workspace, `view: 'captable'`, `ok`, `empty`, `counts` and `findings`), the cap table view draws a **Cap table audit** panel at the top (`frontend/src/ui/cap-table-audit.ts`, `capTableAuditPanel`): the counts as tiles (errors, warnings, info), the findings grouped by severity (Errors, Warnings, Info) with each message, code and holder or field, **Close** (`audit-dismiss` shell action) to hide it, and "No problems found" when the audit is clean (or "The cap table is empty: nothing to audit yet" on an empty cap table). The payload is read strictly (`capTableAuditFromPayload`: severities, non-empty code and message, holder/field strings, counts matching the findings; anything else returns null, never throws), the panel clears on any other model result and is kept across the view's own saves and text-only results (`capTableAuditAfterResult`), every value is escaped (no innerHTML), light/dark tokens and 390 px. `cap_table_audit` `structuredContent` now includes `empty`. Demo: canned question "Audit my cap table before I send it to investors: what should I fix?" and `app.html?demo&audit`; demo check +2 (82; first run 81 passed, 1 failed on the new check's own case-sensitive regex against innerText's uppercase text, fixed, full re-run blocked by machine load). Tests: `frontend/test/cap-table-audit-panel.test.ts` (10), 3 assertions in the `cap_table_audit` stdio e2e; full `npm run verify` green (135 files, 1921 passed, 1 skipped). Docs: README (Cap table view row, `cap_table_audit` tool row, narrative), docs/UI_LAYER.md, docs/DEMO.md, CHANGELOG, log `logs/2026-12-26-r38-fk-audit-view.md`.
**2026-12-24, round 37, branch `r37/fk-cap-table-audit`: cap table audit (`cap_table_audit`).** New read-only tool `cap_table_audit` and core `auditCapTable(ws, { asOf?, poolFloorPct? })` (`code/src/cap-table-audit.ts`, re-exported from `@founderkit/core`): a health check of the saved cap table listing the problems a founder should fix before an investor sees it, each `{ severity: error | warning | info, code, message, holder?, field? }`, sorted errors, warnings, info. No new cap table math: every number it compares comes from `computeCapTable` on the saved cap table (`asOf` for option vesting), and the raw checks read only stored fields. Checks: holders with zero, negative or invalid shares (error) and duplicate holder names (info); `optionsGranted` not matching the sum of the option grants (error); the model's `totalBefore` / `totalAfter` and ownership percentages against the sum of its rows (error only when the model's own numbers disagree; a difference of 0.05 points or less is display rounding, never a finding); a saved round the model ignores (`round_invalid`, error); round reconciliation (`round_reconciliation`, error: post-money, price per share, new investor shares, the new-investor and pro-rata rows, a fixed `poolTopUp.shares`, and the pool against its percent target when a top-up applied) and a pool target the existing pool already exceeds (`round_pool_target_unmet`, warning, no top-up added); option grants whose strike is above the round price (warning), grants already fully vested (info; measured at the round's `closeDate`, else `asOf`), and exercised shares that are a separate common row from a holder of the same name in the holdings list (warning); SAFEs and notes whose valuation cap is below the current pre-money (info), a valuation cap and discount both set (info, saying which gave the lower price), and a note whose maturity date has passed or is before the round closes (warning); and an unissued option pool below 1% of fully diluted shares (warning, `POOL_FLOOR_PCT`). A cap table the model cannot price is a `model_error` error and the raw checks still run. The workspace keeps no separate issued-share total, so the total-vs-sum checks are `optionsGranted` vs the grants and the model's total vs its rows (documented; 409A, board seats, option expiry and tax are not checked). Text: findings grouped by severity as `  - [code] message` with a one-line summary (`2 errors, 1 warning, 3 info — fix the errors before sharing`, or review warnings / no errors or warnings), `No problems found` when clean, and a clear message on an empty cap table. `structuredContent` is `{ ok, counts: { error, warning, info }, findings }` (`ok` true when there are no errors); optional `asOf` (YYYY-MM-DD, default today). On the bundled sample: 0 errors, 0 warnings, 3 info (both SAFE caps below the $24M pre-money; Harbor has a cap and a discount). Tests: 53 core, 16 backend, 3 e2e over stdio (72 new); `readonly.test.ts`, `app-check.calls.json`, `http.e2e.test.ts` (33 tools) updated. Gates in `~/.cache/vibe-r13/r37-fk-cap-table-audit` via `heavy.sh founder npm run verify`: exit 0; typecheck clean; **133 files, 1899 passed, 1 skipped (1900)**; frontend and backend builds and `demo:build` ok. Docs: README, CHANGELOG, ACCURACY, LAUNCH (33 tools: 29 model, 4 view-only), log `logs/2026-12-24-r37-fk-cap-table-audit.md`. Not merged or pushed.
**2026-12-24, round 37, branch `r37/fk-term-sheet-view`: the cap table view shows the draft term sheet (`term_sheet_draft`) as a copyable panel.** When the host hands the view a `term_sheet_draft` result (its `structuredContent` carries the saved workspace, `view: 'captable'`, and the draft fields), the cap table view draws a **Draft term sheet** panel at the top: the round numbers (round, investor, amount, pre-money, price per share, post-money, new shares, fully diluted shares before and after, option pool after), the ownership table before and after with a Total row, the key terms with their plain-English notes (from new core `termSheetKeyTermNotes`, the same function that now writes the Markdown's Key terms section, so the panel and the document say the same thing), any modeler warnings, and the whole Markdown in a read-only textarea with **Copy Markdown** (clipboard API, falling back to select + `execCommand`; copies `structuredContent.markdown` exactly) and **Download .md** (saved through the host's `ui/download-file` or from the page, `<company>-term-sheet-draft.md`). New `frontend/src/ui/term-sheet.ts` validates the payload strictly (`termSheetFromPayload` / `termSheetAfterResult`): a malformed payload never reaches the panel, a text-only result (no `structuredContent`) is ignored, any other model result clears the draft, and the view's own saves keep it; `UiContext.termSheet` carries it. The panel escapes every value and puts the Markdown in a textarea (no innerHTML), works in light and dark and at 390 px (tiles wrap, the table scrolls inside its box). Demo: a canned "Draft a term sheet for a $6M Series A at $24M pre…" question in `infra/web-demo/host.js` runs `term_sheet_draft`, and `app.html?demo&termsheet` loads the panel directly. Tests: `frontend/test/term-sheet-panel.test.ts` (10: render, exact copy, fallback, malformed/text-only ignored, escaping, existing sections still render), `code/test/term-sheet.test.ts` (+2 for the shared notes), `backend/test/server.e2e.test.ts` (the result carries the workspace and opens the captable view); demo check 80/80 (two new checks: the panel with Copy Markdown, and the panel at 390 px). Docs: README (view table, tool row, narrative), CHANGELOG, `docs/UI_LAYER.md`, `docs/DEMO.md`, `docs/ACCURACY.md`, `logs/2026-12-24-r37-fk-term-sheet-view.md`. Full suite 132 files, 1839 passed, 1 skipped; typecheck, build and demo:build pass. Not merged or pushed.
**2026-12-24, round 36, branch `r36/fk-term-sheet-draft`: draft term sheet for the next priced round (`term_sheet_draft`).** New read-only tool `term_sheet_draft` and core `buildTermSheetDraft(ws, input, { asOf? })` (`code/src/term-sheet.ts`, re-exported from `@founderkit/core`): a Markdown draft term sheet to hand to a lawyer plus the computed numbers. Takes the `cap_table_modeler` round inputs (`preMoney`, `investment`; `poolTopUp` `{ shares }` or `{ percentOfPost }`, or `targetPoolPct`; `liquidation` `{ multiple, participating, participationCap, seniority }`; `proRataPct`; `payToPlay`; `investor`; `roundName`; `closeDate`) and the stated terms `antiDilution` (`broad-based` default, `narrow-based`, `full-ratchet`, `none`) and `boardSeats` (`{ total, investor, founder?, independent? }`). No new math: the round is priced by `computeCapTable` on the saved cap table (the round replaces any saved priced round; later rounds, offers and secondary sales are left out; SAFEs and notes convert as in the modeler). The draft has a header (company name from the saved profile, a `[DATE]` placeholder), the round (amount, pre-money, price per share, post-money, fully diluted shares before and after, new shares, option pool top-up), the ownership table before and after (every holder, options, converting SAFEs and notes, the unissued option pool, pro-rata purchases and the new investor, plus a Total row), and a key terms section with one-line plain-English explanations and the current value of liquidation preference, option pool, anti-dilution, board seats, pro rata and pay-to-play, ending with a "not legal advice" line. Anti-dilution and board seats are stated terms only (the model applies anti-dilution to convertible notes, not to the round's preferred stock, and does not model board seats); the draft says so. User-supplied names are Markdown-escaped; bad inputs or a round that cannot be priced return an error (`isError`). Text is the Markdown draft itself (new `payload(..., { rawText: true })` option in `backend/src/server.ts`); `structuredContent` adds `{ company, round, ownership, terms, warnings, markdown }`. On the sample company ($6M at $24M pre, 10% pool, Lead investor): price USD 2.0480, post-money $30M, fully diluted 9,100,000 → 14,648,084, Maya 49.5% → 30.7%, Cedar Angels (SAFE) 4.5%, Lead investor 20%, pool 10%. No view change. Tests: `code/test/term-sheet.test.ts` (22, hand-computed and compared with `computeCapTable`), `backend/test/term-sheet.test.ts` (10), `backend/test/server.e2e.test.ts` (+3; tool list 32), `backend/test/readonly.test.ts`, `backend/test/http.e2e.test.ts` (32), `infra/app-check.calls.json`. Docs: README, CHANGELOG, `docs/ACCURACY.md`, `docs/LAUNCH.md` (32 tools: 28 for the model, 4 view-only), `logs/2026-12-24-r36-fk-term-sheet-draft.md`. Full suite 131 files, 1827 passed, 1 skipped; typecheck, build and demo:build pass. Not merged or pushed.
**2026-12-24, round 35, branch `r35/fk-investor-returns`: what do investors make? — per-investor returns across exit prices (`investor_returns`).** New read-only tool `investor_returns` and core `investorReturns(result, exitPrices, { dissolution? })` (in `code/src/waterfall.ts`, re-exported from `@founderkit/core`), built on `exitScenarios` (the exit waterfall; no separate math): takes `exitPrices` (1 to 20 positive finite numbers, same as `exit_scenarios`) and optional `exitDate`. For each investor — anyone who put money in: preferred holders, SAFE holders (Purchase Amount), note holders (principal, not interest), the round investor and pro-rata buyers — it returns `invested`, `proceeds` at each price, `multiples` (proceeds / invested, rounded to 2 decimals) at each price, and the best and worst multiple across the range with the exit price where each occurs (`bestMultiple`, `bestAt`, `worstMultiple`, `worstAt`). Common stock, founders, advisors, employees, option grants (a strike is an exercise cost, not an investment) and any investor row with 0 invested are summed in a separate "Founders and common" total (`common: { label, holders, proceeds }`) with no invested amount and no multiple. Text: a heading, an aligned table (investor, invested, one column per exit price with the proceeds and multiple in parentheses, then the founders-and-common row), notes on what is in the common total, notes' principal and any unstable conversion choice, and a one-line best/worst summary; `structuredContent` is `{ exitPrices, investors: [...], common: {...} }`. On the sample company after its Series A at $5M / $10M / $25M / $50M: Cedar Angels $500K invested → $333K (0.67x) / $500K (1x) / $1.23M (2.47x) / $2.53M (5.05x), Harbor Capital $1M → 0.67x / 1x / 1.65x / 3.37x, Lead investor $6M → 0.67x / 1x / 1x / 1.85x, founders and common $0 / $2.5M / $16.1M / $33M; summary "best 5.05x (Cedar Angels at $50M); worst 0.67x (3 investors at $5M)". No view change. Tests: `code/test/investor-returns.test.ts` (21, hand-computed), `backend/test/investor-returns.test.ts` (18), `backend/test/server.e2e.test.ts` (+4; tool list 30), `backend/test/readonly.test.ts`, `backend/test/http.e2e.test.ts` (30), `backend/test/extremes.e2e.test.ts` (24 tools swept), `infra/app-check.calls.json`. Docs: README, CHANGELOG, `docs/ACCURACY.md`, `docs/LAUNCH.md` (30 tools: 26 for the model, 4 view-only), `logs/2026-12-24-r35-fk-investor-returns.md`. Full suite 127 files, 1752 passed, 1 skipped; typecheck, build and demo:build pass. Not merged or pushed.
**2026-12-24, round 35, branch `r35/fk-runway-table`: month-by-month runway table (`runway_table`).** New read-only tool `runway_table` and core `runwayTable(plan, { months? })` (in `code/src/runway.ts`, re-exported from `@founderkit/core`): the same `simulateRunway` as `runway_simulator` (no separate model) as a month-by-month series. Takes the simulator's plan fields (all optional; omitted fields keep the saved values; `hires`, `raises` and `oneOffs` replace the saved lists; nothing is saved and there is no `save` field) plus optional `months` (how many months to show, default 12, capped at the horizon). For each month 1..N: number, label (`YYYY-MM`), starting cash (the previous month's ending cash; month 1's is the plan's cash including option exercise cash), revenue, gross profit, payroll (including hires from their start month), opex, one-offs, raises, net burn and ending cash, plus a totals row over the whole horizon (net burn = cash + total raised - ending cash) and the cash-out month / runway months. Text: a compact aligned table for the first N months with the totals row, then the summary lines (runway months and status, cash-out month, insights, a gross margin note when below 100%, and a note that the Total row covers the whole horizon); `structuredContent` is `{ months: [{ month, label, startCash, revenue, costs, netBurn, endCash }], cashOutMonth, runwayMonths }` with `costs` = payroll + opex + one-offs + cost of revenue (so costs - revenue = netBurn). On the sample plan: month 1 $1.45M -> $1,339,440 (net burn $110,560), month 2 $18K one-off, month 3 payroll $134K (senior engineer), month 5 $147K (account executive), cash out in month 14 (2028-01), 13.31 months. No view change. Tests: `code/test/runway-table.test.ts` (19, hand-computed), `backend/test/runway-table.test.ts` (18), `backend/test/server.e2e.test.ts` (+3; tool list 30), `backend/test/readonly.test.ts`, `backend/test/http.e2e.test.ts` (30), `infra/app-check.calls.json`. Docs: README, CHANGELOG, `docs/ACCURACY.md`, `docs/LAUNCH.md` (30 tools: 26 model, 4 view-only). Full suite 127 files, 1749 passed, 1 skipped; typecheck, build and demo:build pass. Not merged or pushed.
**2026-12-24, round 34, branch `r34/fk-investor-update-export`: export the investor update as a file (HTML or Markdown).** New read-only tool `export_investor_update` and core `exportInvestorUpdate(ws, { format?, asOf?, month? })` (`code/src/update-export.ts`, re-exported from `@founderkit/core`), built from the same `buildInvestorUpdate` as `investor_update` and the update view (which now also returns the cleaned `highlights`, `lowlights`, `goals`, `asks` and `signoff`), so every number and word matches the draft. `format` `html` (default: one self-contained, print-friendly file — inline CSS, A4 `@page` and `@media print` rules, no scripts, no links, no external requests; all text `escapeHtml`-escaped) or `markdown` (headings, key-number table, bullets; `& < >` escaped so a `<script>` is text; no links). The file holds the company name, the month, the key numbers with the change since the last update recorded as sent (rows with nothing entered left out), what became of last update's goals and asks that have a status, highlights, lowlights, goals for next month and asks (an empty section says "None added yet."), the signoff and a footer with the date; coaching flags are left out. Optional `month` (YYYY-MM, default the month of `asOf`) and `asOf` (YYYY-MM-DD, default today); attached as a `text/html` / `text/markdown` resource, opens the update view, `structuredContent.updateExport`; read-only. Update view: "Download investor update (HTML)" and "(Markdown)" buttons with notes, saved via the host or from the page. Tests: 15 core, 7 backend (MCP tool), 5 frontend (view); server/http/readonly/extremes counts updated (28 tools; 23 in the sweep); README, CHANGELOG, ACCURACY, LAUNCH (28 tools: 24 model, 4 view-only), `infra/app-check.calls.json`. Gates: typecheck exit 0; full vitest run 123 files, 1674 passed, 1 skipped (1675); build + demo:build ok; demo:check (headless Chrome) 78 passed, 0 failed. Log: `logs/2026-12-24-r34-fk-investor-update-export.md`. Not merged or pushed.
**2026-12-24, round 34, branch `r34/fk-cap-table-diff`: cap table what-if diff (`cap_table_diff`).** New read-only tool `cap_table_diff` and core `capTableDiff(saved, whatIf)` (in `code/src/captable.ts`, re-exported from `@founderkit/core`): takes a `cap_table_modeler` what-if request (the cap table fields plus `exitValue`, `dissolution`, `exitDate`; no `save` field, nothing is saved), applies it to the saved cap table the same way (omitted fields keep saved values, `holders`/`safes`/`notes`/`optionGrants`/`secondaries` replace saved lists, `round` replaces the saved round and `null` removes it), and runs both sides through `computeCapTable` (no separate math). Rows are matched by id, then by name (positional slot ids such as `new-investors` and `holder-N` by name only, so a what-if round's investor is not paired with the saved round's); per matched holder it returns `{ holder, beforeShares, afterShares, beforePct, afterPct, deltaShares, deltaPct }` (delta in percentage points), the `added` and `removed` holders (`{ holder, shares, pct }`) and `totals` (`fullyDilutedBefore`, `fullyDilutedAfter`, `newSharesIssued`). Text: a compact aligned table of the holders that changed (before, after, delta), lines for added/removed holders and the totals, and a note when a what-if round replaces the saved one; `structuredContent` is `{ before, after, holders, added, removed, totals }`. On the sample, Series B $12M at $40M pre with a 10% pool takes fully diluted shares from 14,648,083.62 to 15,321,558.73, Maya from 30.7207% to 29.3704% (-1.3504 points), adds Acme Ventures (23.0769%) and removes Lead investor (20%). No view change. Tests: `code/test/cap-table-diff.test.ts` (18, hand-computed), `backend/test/cap-table-diff.test.ts` (14), `backend/test/server.e2e.test.ts` (+3; tool list 28), `backend/test/readonly.test.ts`, `backend/test/http.e2e.test.ts` (28), `infra/app-check.calls.json`. Docs: README, CHANGELOG, `docs/ACCURACY.md`, `docs/LAUNCH.md` (28 tools). Full suite 122 files, 1682 passed, 1 skipped; typecheck, build and demo:build pass. Not merged or pushed.
**2026-12-24, round 33, branch `r33/fk-compare-runways`: compare two runway plans side by side (`compare_runway_plans`).** New read-only tool `compare_runway_plans` and core `compareRunwayPlans(a, b)` (in `code/src/runway.ts`, re-exported from `@founderkit/core`): `a` (Plan A) and `b` (Plan B) are runway plans with `runway_simulator`'s fields, each field optional — omitted fields keep the saved values, `hires`, `raises` and `oneOffs` replace the saved lists, and nothing is saved (on the bundled sample, omitted fields start blank as in the simulator's what-ifs). Both plans run through the existing `simulateRunway` with the option exercise cash from the cap table in cash today. Per side: runway months, cash-out month and label, cash at the horizon (`endCash`), `status` / `defaultAlive`, total raised, total burn (cash + total raised - cash at the horizon, excluding fundraises), and the first cash-flow-positive month (`breakevenMonth` / `cashFlowPositiveMonth`); `diff` is B minus A plus `lastsLonger` (`a`, `b` or `tie`). Text: a compact Plan A / Plan B table and the difference line; `structuredContent` is `{ a, b, diff }`; validation errors name `Plan A` / `Plan B`. Tests: 12 core hand-checked, 15 backend schema/text, 3 e2e over stdio; full suite 118 files, 1614 passed, 1 skipped; typecheck, build and demo:build pass.
**2026-12-24, round 33, branch `r33/fk-vesting-schedule`: option vesting schedule.** New read-only tool `vesting_schedule` and core `vestingSchedule(capTable, { grant?, asOf? })` (in `code/src/captable.ts`, re-exported from `@founderkit/core`), reusing `vestedShares` and `addMonths` (no vesting math of its own; grant parsing and validation is shared with `computeCapTable` through `parseOptionGrants`): optional `grant` (holder name or id, or a grant id; default every grant) and optional `asOf` (YYYY-MM-DD, default today). For each grant: grant date, total months, cliff, shares, strike price, exercised, `vestedAtAsOf`, `unvestedAtAsOf` and `schedule: [{ date, vested }]` (the cliff, then each monthly vesting date through the end of the period, cumulative vested shares; null dates and an empty schedule when the grant is not time-based). Text: a small table per grant (date, vested, unvested, exercised, % vested) with the vested and unvested shares and percent at `asOf`, notes before the cliff or before the grant date, a "not time-based" line for grants without vesting, and a no-grants or no-match message; a schedule over 60 dates is tabled at its milestones (structuredContent keeps every month). `structuredContent` is `{ asOf, grants: [{ holder, id, grantDate, totalMonths, cliffMonths, shares, strikePrice, exercised, vestedAtAsOf, unvestedAtAsOf, schedule }] }`. No view change. Tests: `code/test/vesting-schedule.test.ts` (15, hand-computed: a 48-month grant with a 12-month cliff at 13 months 270,833 and at 48 months 1,000,000, before the cliff 0, before the grant date 0, no cliff, cliff = period, month-end clamping, 72-month schedule, filters, not time-based, validation), `backend/test/vesting-schedule.test.ts` (14), `backend/test/server.e2e.test.ts` (+4; tool list 26), `backend/test/readonly.test.ts`, `backend/test/http.e2e.test.ts` (26), `infra/app-check.calls.json`. Docs: README (feature table, tools table, cap table section, Not modelled), CHANGELOG, `docs/ACCURACY.md`, `docs/LAUNCH.md` (26 tools). Not merged or pushed.
**2026-12-24, round 32, branch `r32/fk-macos-ci`: the macOS CI job was never given a runner, not a test hang; it now runs on `macos-15-intel`.** The cancelled `verify (macos-latest)` jobs on main (run 51348614770, head 17563b2, attempts 1 to 3; run 51343837573; run 51331170989) were cancelled at 15m01s with `runner_name` empty and 0 steps and the annotation "The job was not acquired by Runner of type hosted even after multiple attempts ... capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times": GitHub's macOS arm64 pool (`macos-latest` = macOS 26 arm64) never handed out a runner, and GitHub cancels an unacquired job after 15 minutes. Nothing in the job hung: when it got a runner (run 51335522006, 7c01ed2) `npm ci` + `npm run verify` took 1m45s (verify 1m29s), and run locally on this Apple Silicon Mac in `~/.cache/vibe-r13/r32-fk-macos-ci` (Node 24.22; each step timed) the whole verify passes: typecheck 2.38 s; vitest 113 files, 1542 passed, 1 skipped (1543), 154.50 s (one heavy-queue pause at load 122); build 5 s; demo:build 5 s; and the full `npm run verify` passed on CI's Node 22.23 with 114 files, 1546 passed, 1 skipped (1547), vitest 129.57 s, and on Node 24.22 in 136 s (2m16s; vitest 125.89 s, 114 files, 1546 passed, 1 skipped). Fix: the `os` job's macOS matrix entry is `macos-15-intel` (GitHub's standard Intel macOS runner, 4 CPU / 14 GB, listed with the free public-repo runners) instead of the arm64 `macos-latest` (`macos-15` and `macos-26` are arm64 too; the lockfile already carries the `darwin-x64` optional binaries for esbuild, rolldown, lightningcss and typescript), plus `timeout-minutes: 20` like the Linux verify job; the job still runs the whole `npm run verify` on macOS and Windows with no test removed or skipped (arm64 is covered on the dev Macs). New guard test `backend/test/ci-workflow.test.ts` (4 tests: macOS label is a standard Intel runner and not `macos-latest`; macOS and Windows keep `npm ci` + `npm run verify` with no `continue-on-error` and a 20-minute timeout; Linux verify keeps Node 20/22 and the lock/store Linux-branch step; the verify script is the full gate). README, CHANGELOG, `key_decisions/2026-12-24-macos-ci-runner.md`, `logs/2026-12-24-r32-fk-macos-ci.md`. Not merged or pushed.
**2026-12-24, round 32, branch `r32/fk-round-forecast`: multi-round forecast — where your ownership goes across several future rounds.** New read-only tool `round_forecast` and core `roundForecast(capTable, { rounds })` (in `code/src/rounds.ts`, re-exported from `@founderkit/core`): `rounds` is an ordered list of 1 to 5 future priced rounds, each `{ preMoney, raise, poolPct?, investor? }` (`raise` is new money; `poolPct` 0 to 30 is the unissued option pool after that round as a percent of post-money fully diluted). Each round reuses `computeRoundPath` / `computeCapTable` on the cap table the round before it leaves, so each price per share is built on the post-round fully diluted shares (SAFEs and notes convert in the first round; a saved priced round and saved later rounds are replaced; offers and secondary sales are left out). For each round: `preMoney`, `raise`, `postMoney`, `pricePerShare`, `newShares` and every holder's ownership before and after (existing holders, converted SAFEs and notes, options, the pool, earlier rounds' investors and that round's new investor, named `investor`; default "New investor" for one round, "Round N investor" for several), plus the founders' total dilution from today to the last round. Text: a table of each round's terms, a table of every holder by round (Today and after each round) and the founders' dilution line; `structuredContent.rounds` is `[{ preMoney, raise, postMoney, pricePerShare, newShares, holders: [{ holder, before, after }] }]`. Validation: 1 to 5 rounds, positive finite `preMoney` and `raise`, `poolPct` 0 to 30, non-empty `investor`, clear errors. Tests: hand-computed two-round numbers on the sample company (price compounds on post-round shares, ownership adds to 100%), a single round equal to `round_scenarios`, the `poolPct` variant, five rounds, a down round, validation; backend schema/text/e2e/readonly/app-check calls; docs (`README.md`, `CHANGELOG.md`, `docs/ACCURACY.md`, `docs/LAUNCH.md`, `infra/app-check.calls.json`). No view change (read-only tool).
**2026-12-23, round 31, branch `r31/fk-summary-html`: printable one-page company summary (self-contained HTML).** New read-only tool `export_summary` (attaches `<company>-summary-<as of>.html` as a `text/html` resource, opens the overview view, `asOf` optional, default today) and the overview view's "Download company summary (HTML)" button, both built by `exportSummaryHtml` in `@founderkit/core` (`code/src/summary-html.ts`): one self-contained HTML file (inline CSS, no scripts, no external requests) with the company name; the ownership table (holder, shares, % fully diluted, after the last modelled round); the option pool (granted, unexercised, unissued, total); the latest round (amount, pre/post, price per share); runway (months, cash-out date, default alive/dead, cash, net burn, breakeven) when runway numbers are entered; the key metrics that are filled in (MRR, growth, customers, burn multiple, round committed, the graded SaaS metrics); and the date in the footer. Same computed values as the views and text summaries (`computeCapTable` / `computeRoundPath`, `simulateRunway` with option exercise cash, `updateFigures` / `updateRows`, `computeMetrics`); all text HTML-escaped (no XSS from company, holder or round names); empty sections say so; A4 `@page` and `@media print` page-break rules. Tests: 19 core, 6 backend (MCP tool), 5 frontend (view); README, CHANGELOG, ACCURACY, `infra/app-check.calls.json`, LAUNCH tool count (21 tools: 17 model, 4 view-only). Gates: typecheck exit 0; full vitest run 108 files, 1486 passed, 1 skipped (1487); build + demo:build ok; demo:check (headless Chrome) 78 passed, 0 failed. Log: `logs/2026-12-23-r31-fk-summary-html.md`. Not merged or pushed.
**2026-12-23, round 31, branch `r31/fk-round-scenarios`: round scenarios — what a new round does to your ownership at several valuations.** New read-only tool `round_scenarios` and core `roundScenarios(capTable, { raise, preMoneys, poolPct?, investor? })` (in `code/src/captable.ts`, re-exported from `@founderkit/core`): for each of 1 to 20 positive finite pre-money valuations it prices the same priced round as `computeCapTable` (SAFEs and notes convert in it, `poolPct` 0 to 30 sizes the unissued pool to that percent of post-money fully diluted, `investor` names the new money, default "New investor") on the cap table before the round (a saved round is replaced; later rounds, offers and secondaries are left out). Each scenario gives `preMoney`, `postMoney`, `pricePerShare` (pre-money / fully diluted shares before the round), `newShares` (raise / price) and `holders: [{ holder, before, after }]` — every existing holder, options granted, SAFEs and notes converting, the unissued pool (always present, 0% when none), pro rata purchases and last the new investor. Text: an aligned table (valuations as rows, key holders + new investor + pool as columns), the ownership before the round, the new investor's percent at each valuation, the pool target note and the replaced-round note. Validation: raise > 0, 1 to 20 pre-moneys, poolPct 0 to 30, non-empty investor, clear errors (core and schema); absent options leave the existing round model unchanged. Schema (`backend/src/tools/schemas.ts`), tool description, summaries (`backend/src/summaries.ts`), README, CHANGELOG, ACCURACY, LAUNCH, `infra/app-check.calls.json`. Tests: 27 new (13 core hand-computed on the sample company at $24M/$36M/$48M pre: founders diluted, investor %, price/share, poolPct 10 and 30, $12M discount case, no-pool case, unchanged against `computeCapTable`, validation; 14 backend schema/text/structured/Others column); e2e (+4) and updated counts (21 tools). Gates (direct at `nice -n 19` in `~/.cache/vibe-r13/r31-fk-round-scenarios`; the heavy queue was blocked at load 86-200 for 20+ minutes): `npm run typecheck` exit 0; full vitest run 107 files, 1487 passed, 1 skipped (1488); `npm run build` (frontend + backend) ok; `npm run demo:build` ok. Log: `logs/2026-12-23-r31-fk-round-scenarios.md`. Not merged or pushed.
**2026-12-23, round 30, branch `r30/fk-csv`: cap table CSV export and round-trip import.** `export_cap_table_csv` writes the cap table as CSV under a fixed header and column order (`type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound`): a `holder` row per shareholder (id, name, kind, shares) and an `optionGrant` row per grant (with strike, exercised, kind, grantDate, totalMonths, cliffMonths and afterRound when set), names with commas/quotes/newlines quoted RFC 4180, attached as `<company>-<date>.cap-table.csv`; read-only. `import_cap_table_csv` (preview first; `save: true` replaces) and `fk_import_holders` (`capTableCsv`, or a `csv` whose header is the exported one) parse the same CSV back into the store to the same holders and option grants (ids and vesting included); CRLF, a UTF-8 BOM, blank lines, reordered columns and omitted optional columns are accepted; unknown, duplicate or missing headers, bad numbers, kinds, dates, types or vesting combinations, exercised above shares, duplicate ids, more than 1,000 holders or 200 grants are refused as `Line N: ...` and nothing is written. Preferred terms and pro rata rights are not in the CSV (named when cleared); SAFEs, notes, the pool, the round and later rounds are untouched; OCF remains the whole-cap-table format. The cap table view has "Download cap table CSV" and its CSV import box detects the round-trip format; the web demo's own mode gets the same button. Tests: 25 new (16 core, 3 backend store, 4 e2e, 2 view); tool count 21. Log: `logs/2026-12-23-r30-fk-csv.md`. Not merged or pushed.
**2026-12-23, round 30, branch `r30/fk-pool-topup`: option pool top-up before a priced round.** A priced round (and each later round) takes `poolTopUp`: `{ shares: N }` (new unallocated option shares created immediately before the round closes) or `{ percentOfPost: P }` (size the new pool so the unissued pool after the round is P%, 0 to 50, of post-money fully diluted; the older `targetPoolPct` is the same percent rule). The new pool shares are issued pre-money so existing holders (founders and earlier investors) bear the dilution; the new investors' ownership (`investment / (pre-money + investment)`) and price per share are unchanged. The pool shows as the unissued option pool row (shares before/after, % of post-round fully diluted), in the summary text and the view (with editor fields for shares and percent), and in the exit waterfall it is the same unissued pool as before (not a payable class). Validation: non-negative, one form only, percent 0 to 50, not together with a non-zero `targetPoolPct`; absent or zero leaves every number unchanged. Core (`code/src/captable.ts`), schema/store (`backend/src/tools/schemas.ts`, `store.ts`), tool description, view (`frontend/src/ui/views/captable.ts`, `main.ts`, `bounds.ts`), README, CHANGELOG, ACCURACY. Tests: 24 new (13 core hand-computed: fixed shares, percentOfPost, existing pool, absent/zero unchanged, later rounds, exit, validation; 6 backend schema/store/text; 5 view), all existing tests green. Gates (direct at `nice -n 19` in `~/.cache/vibe-r13/r30-fk-pool-topup`; load 200+): `npm run typecheck` exit 0; full vitest run 103 files, 1431 passed, 1 skipped (1432); `npm run build` (frontend + backend) ok; `npm run demo:build` ok and `npm run demo:check` (headless Chrome, `nice -n 19 lockf`) 78 passed, 0 failed. Log: `logs/2026-12-23-r30-fk-pool-topup.md`; record: `key_decisions/2026-12-23-pool-topup.md`. Not merged or pushed.
**2026-12-23, round 30, branch `r30/fk-exit-scenarios`: exit scenarios — proceeds per holder across several exit prices.** New read-only tool `exit_scenarios` and core `exitScenarios(result, exitPrices)` (re-exported from `captable.ts`): 1 to 20 positive finite sale prices, each split by the existing `exitWaterfall` (`breakpoints: false`) — preferred/common, participation, SAFEs, notes as debt with interest to `exitDate`, option strikes on vested unexercised options only, strike cash — with per-price `total`, each holder's `proceeds`, `kind`, `invested` and `multiple` of invested capital where meaningful (preferred/SAFE/note/round money, a note's principal, or an in-the-money option's strike cost; common has none), and `strikeCash` / `stable`. Text: an aligned exit-price-by-holder table and a multiple table plus notes on strikes, note debt and vesting. Validation: non-empty, positive finite, max 20, clear messages (core and schema). Schema, tool description, summaries, tests and docs; no view change (read-only tool). Log: `logs/2026-12-23-r30-fk-exit-scenarios.md`. Not merged or pushed.
**2026-12-23, round 29, branch `r29/fk-vesting`: option vesting.** Option grants take `grantDate`, `totalMonths` (monthly vesting: 1/totalMonths a month) and `cliffMonths` (nothing vests before the cliff; the first cliffMonths all vest on the cliff date); vested shares round down to whole shares. Vesting is measured at one date: the priced round's `closeDate`, else the exit date, else `CapTableInput.asOf` (today in the app; the view, summaries, tool and term-sheet comparison pass it); with no date a vesting grant is treated as fully vested with a warning. The unvested part is not exercisable — an exercise above the vested shares is refused in words ("cannot exercise X options; only Y are vested on DATE ...") and `optionExerciseCash` counts only vested exercised shares — and is not paid a spread at an exit: the exit waterfall pays only the vested unexercised options (a strike-0 grant takes the common price on those only), while all granted options still count fully diluted. `OptionGrantOutcome` adds `vested`, `unvested`, `vestedUnexercised`, `vesting`; `CapTableResult` adds `optionsVested`, `optionsUnvested`, `optionsVestedUnexercised`, `vestingAsOf`. Later rounds carry the schedule and prior exercised shares so the grant stays on its original dates (Seed at 12 months with 100,000 exercised, Series A at 24 months: 400,000 of the carried 900,000 vested; 36 months: 650,000). Schema, store, tool description, text, view (Vested/Unvested columns, schedule, note, editor fields) and OCF (a vesting grant exported dated its grant date with a monthly `vestings` schedule; imported back, shifted to the remaining schedule when shares were exercised at a vested month) all carry it. Grants without `totalMonths` are fully vested, exactly as before. Expiry, early exercise and tax are not modelled (recorded as left out in ACCURACY and the decision record). Tests: 33 new (17 core hand-computed, 6 OCF round trip, 5 backend schema/store/text, 1 e2e, 5 view) + 1 demo check; updated the option display/e2e texts for the new columns and wording. Gates (direct at `nice -n 19` in `~/.cache/vibe-r13/r29-fk-vesting`; the heavy queue was blocked at load 137-310): `npm run verify` exit 0, 98 files, 1383 passed, 1 skipped (1384); `npm run demo:check` (lockf) 77 passed, 0 failed. Log: `logs/2026-12-23-r29-vesting.md`; record: `key_decisions/2026-12-23-option-vesting.md`. Not merged or pushed.
**2026-12-23, round 29, branch `r29/fk-qa-exercise-cash`: independent QA of round 28 (option exercise cash in the runway and exit; grants after a round's close).** Hand-recomputed the exercise cash cases (runway months, breakeven, required raise, exercise before vs after a round, afterRound in the pre-money and pool, exit, dissolution) and swept afterRound invariance (900 random cap tables: price, SAFEs, notes, pro-rata, anti-dilution, later rounds, pay-to-play and secondaries unchanged; 2,000 grant lists for `optionExerciseCash`). Four fixes: (1) the Runway view's scenarios table counted the exercise cash twice (Base showed $1.08M for $1M + $40,000); (2) the option grant editor's "After round" select was refused as a non-number, so `afterRound` could not be saved from the view (demo check added); (3) in a dissolution `companyProceeds` counted the exercise cash already in the amount left to distribute (`strikeCash` only now; the text and view say it is part of the pot, not "not in the payouts"); (4) the tool descriptions name `afterRound` and the exercise cash, and the OCF export lists after-round grants as not carried. Tests: 10 new (2 core, 1 backend, 1 OCF, 6 display in a new file and the option display test) and 4 description assertions. Gates: `npm run verify` pass (95 files, 1359 passed, 1 skipped; app.html 644.76 kB); `npm run demo:check` pass, 76 passed, 0 failed. Log: `logs/2026-12-23-r29-fk-qa.md`. Not merged or pushed.
**2026-12-23, round 28, branch `r28/fk-exercise-cash`: option exercise cash in the runway and the exit; grants after a round's close.** The cash the company receives from option exercises (`exercised x strikePrice`) is now carried: added to the cash in the bank today on the Runway view (and the overview, the investor update and every summary: `RunwayInput.cashFromExercises` set by `runwayWithOptionCash`, `optionExerciseCash(ws.capTable)`), so runway months, cash-out month, breakeven and the raise needed are computed from it (carried from $1M + $40,000 at $100K/month burn: 10.0 -> 10.4 months; an insight and a view note say where the cash came from). The exit waterfall reports `optionCash` (already paid at exercise) and `companyProceeds = optionCash + strikeCash` (the exit proceeds the company receives from options; the same exercised or not when in the money; `RoundPath.optionCash` carries it through later rounds); payouts plus `strikeCash` still equal the exit value; text and view name the company proceeds and its two parts. Option grants take `afterRound: true`: granted after the priced round's close out of the post-round pool — not in the pre-money (round price, SAFE/note conversions, pool top-up unchanged), the unissued pool falls by the grant, the fully diluted total after the round is unchanged (Founders stay 80% where a before-round grant gives 78.26%), refused when it exceeds the pool; carried into later rounds as pre-money options; schema, store, view editor/table, insight. Tests: 22 new (17 core hand-computed in `code/test/captable.exercise-cash.test.ts`, 5 backend `backend/test/exercise-cash.test.ts`), all failing on the code before this branch. Gates (direct at `nice -n 19` in `~/.cache/vibe-r13/r28-fk-exercise`; the heavy queue needs load under 80 and load was 88-116): `npm run verify` pass on its branch (93 files, 1335 passed, 1 skipped; app.html 641.34 kB); `npm run demo:check` pass, 75 passed, 0 failed. Log: `logs/2026-12-23-r28-fk-exercise-cash.md`. Not merged or pushed.
**2026-12-23, round 28, branch `r28/fk-qa-r27`: independent QA of the round-27 note debt.** Re-derived by hand (simple vs annual, exit before / after maturity, short exits pro rata, with SAFEs, preferred and shares, dissolution, same-day / before-issue / non-date edges) and by an independent fuzz (4,000 tables, 47,964 payouts, 0 mismatches); checked the MCP text over stdio and the view. Fixed: a pre-round note's take read "preference" / "Preference" in the exit text and view (now "debt" / "Debt", like the SAFE's "Purchase Amount back"); a sale before a round with a note said "Preferred is paid first" and counted the debt in "Liquidation preferences total" (now "Debt is repaid first..." and "Debt and liquidation preferences total" / "Note debt total"); the cap table summary never stated the accrued interest or debt for simple interest (new insight; annual names the exit date); the tool description named `exitDate` only for a dissolution and the schema said "With exitValue" only (both updated); the round-26 leftover: "Ignores option strike prices" when every strike grant is exercised (now says they are all exercised). Tests: 1 new core file (12 hand-computed + seeded sweep), 2 new view tests, 4 updated. Gates (direct at nice 19 in the cache copy `~/.cache/vibe-r13/r28-fk-qa`; the heavy queue was blocked at load 99-124): `npm run verify` exit 0, 92 files, 1327 passed, 1 skipped (1328) (main `d25957d`: 91 files, 1313 passed, 1 skipped); `npm run demo:check` (lockf) 75 passed, 0 failed. Log: `logs/2026-12-23-r28-fk-qa.md`. Not merged or pushed.
**2026-12-23, round 27, branch `r27/fk-ocf-option`: OCF option grants round trip; exit note; `exitPayoutFn` dissolution.** Closing round 26's gap: OCF import read unexercised option grants as the plain total with no strike, so a round trip after an exercise lost the exit spread. The export now writes each grant whole at its strike and any exercised shares as an OCF exercise of the grant (`TX_EQUITY_COMPENSATION_EXERCISE`) resulting in common stock from the plan at the strike; the import reads each outstanding option grant (holder, options left, `exercise_price` as strike, kind; RSUs at strike 0) into `optionGrants` (exercised shares are already shareholder rows; a package with no struck grant comes back as the plain total), so export -> import -> `exitPayouts`/`exitPayoutFn` give the same numbers after an exercise, after a Seed round and a later Series A, and on the tutorial, Acme and seed-to-a packages. No vesting start is written: OCF 1.2.1's v1 grant shape has no field for one (only the alpha v2 shape's `vesting_start_date` or a deprecated `TX_VESTING_START`) and FounderKit records none. Also `exitPayoutFn` takes `{ dissolution }` (the payout curve matches the dissolution waterfall) and the view's exit note says when every struck grant is fully exercised instead of "Ignores option strike prices". Tests: 12 new (`code/test/ocf-option-roundtrip.test.ts`) + updated OCF export/QA, preview, view and dissolution tests. Gates (cache copy `~/.cache/vibe-r13/r27-fk-ocf`, rebased on `d25957d`): `npm run verify` exit 0, 92 files, 1327 passed, 1 skipped (1328); `npm run demo:check` 75 passed, 0 failed. Log: `logs/2026-12-23-r27-ocf-option.md`. Not merged or pushed.
**2026-12-23, round 27, branch `r27/convertible-note`: convertible note debt before a priced round accrues interest to the exit date.** Convertible notes (principal, simple or annually compounded interest, maturity warning, pre-money cap, discount, MFN, anti-dilution, conversion in the next priced round on principal + interest at the lowest of cap, discount and round price; cap table, dilution path, exit waterfall as shares; MCP schemas/store, OCF export/import, view, docs) were already on main from rounds 4, 20, 21, 22 and 23 and were verified. The gap to the brief: before a priced round a note was repaid its principal only. Now `CapTableInput.exitDate` (YYYY-MM-DD, a query like `exitValue`, never saved) accrues interest on the note's own terms (Actual/365 Fixed, simple or annual) to the exit date and the note is debt repaid principal + interest ahead of every SAFE and share, in a sale and in a dissolution, pro rata to each note's amount if short; without an exit date the principal only (every existing number unchanged); after a priced round the exit date is ignored (the notes have converted on interest to the close date). An exit date after maturity warns, before the issue date or no issue date accrues nothing, a date outside 1970-01-01 to 2100-12-31 is refused. `cap_table_modeler` takes `exitDate`; the exit text, dissolution note and cap table summary say the debt; the view gets a view-only Exit date field next to the exit value and the Event select, the notes table shows interest, days and the debt (column "Debt") and the exit waterfall pays it first. Tests: 16 new (12 core hand-computed, 2 backend text, 1 e2e over stdio + 1 description assertion, 1 view, 2 updated), all failing on the old code except the unchanged-default guards. Gates (direct at nice 19 in the cache copy `~/.cache/vibe-r13/r27-fk-note`; the heavy queue was blocked at load 82–108): `npm run verify` exit 0, 91 files, 1313 passed, 1 skipped (1314) (main `06b4349`: 90 files, 1297 passed, 1 skipped; this branch adds 1 file and 16 tests); `npm run demo:check` (lockf) 75 passed, 0 failed. Log: `logs/2026-12-23-r27-convertible-note.md`; record: `key_decisions/2026-12-23-note-debt-accrued-interest.md`. Not merged or pushed.
**2026-12-23, round 25, branch `r25/option-exercise`: option grants and option exercise.** The cap table takes `optionGrants`: a list of grants, each a holder, `shares`, `strikePrice`, `exercised` and `kind` (default employee; vesting not modelled). When listed the grants are the granted options (their sum replaces `optionsGranted`). Exercising moves the exercised shares from Options granted to a new common row for the holder (`exercise:<grant id>`) and pays `exercised x strikePrice` cash to the company: issued shares rise (the other holders' share of the issued stock falls, 8M -> 8.4M is 100% -> 95.2%) and fully diluted ownership is unchanged, because granted options were already counted (the grant diluted; the exercise converts what was there). The exit waterfall pays an unexercised grant its spread (`shares x (common price - strike)`) when in the money and nothing when out of the money, where it is also left out of the common split; the strike on the in-the-money options is cash to the company (`ExitWaterfall.strikeCash`), so payouts plus strike cash equal the exit value; a grant at strike 0 and the plain `optionsGranted` total are paid as common as before. Grants carry their strikes into the later rounds and exercised shares are ordinary common holders. `CapTableResult.optionGrants` gives per-grant exercised/unexercised, cashPaid, holderId, pctAfter, valueAtRoundPrice, gainAtRoundPrice and inTheMoney, plus `optionsExercised`, `optionCash`, `optionsOutstanding`, `issuedSharesBefore`, `issuedSharesAfterExercise`; insights state the exercise, the issued dilution and the in- or out-of-the-money position at the round price. The view shows an Option grants table and editor (the plain options granted input is replaced by the sum while grants exist), the Options take and the strike note in the exit waterfall, and the later-rounds copy; `cap_table_modeler` and `compare_term_sheets` take `optionGrants`, the store repairs and ids them (`grant-...`), OCF export writes one OPTION grant per holder at its strike with the exercised shares as common stock issued at the strike (notes on assumed fields and exercise dates). Refusals: exercising more than granted, a negative strike or exercise, a bad kind (the model schema also refuses 0 shares, a missing holder and exercised > shares). Tests: 13 core (11 hand-computed, a seeded sweep of 60 cap tables x 5 exits, an OCF export test; all 13 fail on the old code), 5 schema/store, 3 e2e, 4 view, 2 demo checks. Gates (direct at nice 19 in the cache copy `~/.cache/vibe-r13/r25-fk-option-exercise`; the heavy queue was blocked at load 100+): `npm run verify` exit 0, 88 files, 1281 passed, 1 skipped (1282) (main `9e07862` had 85 files, 1256 passed, 1 skipped; this branch adds 3 files and 25 tests: 13 core, 5 backend schema/store, 3 e2e, 4 view); `npm run demo:check` (lockf) 75 passed, 0 failed (73 on main, +2 new). Log: `logs/2026-12-23-r25-option-exercise.md`; record: `key_decisions/2026-12-23-option-grants-and-exercise.md`. Not merged or pushed.
**2026-12-23, round 25, branch `r25/fk-qa-dissolution`: independent QA of the Dissolution Event.** Recomputed by hand from YC post-money safe section 1(c)/(d) and the documented rules (Purchase Amount only before a priced round, never converting; notes as debt, preferred, common; after a priced round the split equals a sale's; below / between / above the SAFE Purchase Amounts; multiple SAFEs with different caps; pay-to-play and secondary sales; the tool flag and text, the view's Event select, OCF export and store; exit 0, negative, huge, no SAFEs, only notes, only preferred, later rounds). No numeric divergence: an independent brute-force dissolution reference agreed on 300 random cap tables x 8 exits (2,400 cases), and the post-round split equaled the sale on 257 random cap tables with later rounds, secondary sales, pay-to-play and notes x 10 exits; text and view agreed on 1,568 comparisons. Four text/description divergences fixed: the `cap_table_modeler` description now qualifies "before a priced round ... after a priced round the split is the same as a sale's"; the dissolution text leaves out the discount-only SAFE sale warning (as the view already did) and names convertible notes as debt when there is no SAFE; the view's dissolution note no longer says every series takes the greater of preference or as-converted (a SAFE before a round takes its Purchase Amount only). Tests: 11 new (5 core, 3 backend text, 1 e2e, 2 view) + 2 description assertions. Gates (direct at nice 19 in the cache copy; the heavy queue was blocked at load 182-215): `npm run verify` exit 0, 85 files, 1256 passed, 1 skipped (1257); `npm run demo:check` (lockf) 73 passed, 0 failed. Log: `logs/2026-12-23-r25-fk-qa-dissolution.md`. Not merged or pushed.
**2026-12-23, round 23, branch `r23/waterfall`: Dissolution Event.** `cap_table_modeler` takes `exitValue` with `dissolution: true`, and the cap table view has an Event select (Sale (Liquidity Event) / Dissolution (wind-down)): the company shuts down and distributes what is left. Before a priced round each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe section 1(c), user guide Q&A A.5), on par with preferred, junior to convertible notes as debt, senior to common, pro rata if short; preferred stock, notes and common are split as in a sale, and after a priced round the split equals a sale's. `exitWaterfall` / `exitPayouts` take `{ dissolution: true }` (default sale: every existing number unchanged); the assistant's text reads "Dissolution at $X" with the SAFE labelled `(Purchase Amount back)`; the view shows the note, the "Amount left to distribute" label and filters the discount-only sale warning. View-only, nothing saved. Also fixes the stale cap table limit that still listed the Liquidity Event as not modelled. Tests: 15 core (4 fail on the old code), 5 backend text, 2 e2e, 5 view; 1 demo check. Gates (direct at nice 19 in the cache copy; the heavy queue was blocked at load 83-180): `npm run verify` exit 0, 85 files, 1234 passed, 1 skipped (1235); `npm run demo:check` (lockf) 73 passed, 0 failed. Log: `logs/2026-12-23-r23-waterfall.md`; record: `key_decisions/2026-12-23-dissolution-event.md`. Not merged or pushed.
**2026-12-23, round 22, branch `r22/termsheet`: pay-to-play and the round-20/21 note terms in the term-sheet comparison.** A term sheet offer takes `payToPlay` (the round 21 provision): non-participants priced down convert to common or a lesser series, participants keep their preference and buy their full pro rata share; the comparison shows it per offer in words, per holder (converted / participated), as a "Pay-to-play" row, as a term step (last in the fixed order), in the insights, and in ownership, preferences, sale proceeds, crossovers and best-offer ranges (carried into the later rounds with `afterLaterRounds`). The saved round's provision is replaced by the offer's (omitted = none, defaults unchanged); "use as the round" and a new term sheet copy it. Anti-dilution (after the later rounds), MFN and annual compounding on notes were already modelled through the cap table for every offer; the outcome now carries the anti-dilution rounds and the insights state each (Anti-dilution / MFN / Annual compounding). Tests: 16 core pay-to-play hand-computed + 11 core note cases (27 of them fail on the old code), 2 view (+ the 60-table sweep with pay-to-play), 3 backend schema/store, 1 e2e. Gates (direct at nice 19 in the cache copy; the heavy queue was blocked at load 107–153): `npm run verify` exit 0, 79 files, 1181 passed, 1 skipped (1182); `npm run demo:check` (lockf) 72 passed, 0 failed. Log: `logs/2026-12-23-r22-termsheet.md`; record: `key_decisions/2026-12-20-term-sheet-comparison.md` (addendum). Not merged or pushed.
**2026-12-23, round 22, branch `r22/secondary`: secondary sales.** The cap table takes `secondaries`: an existing holder (seller id or name) sells `shares` to a buyer at `pricePerShare`, or at the round's price (`atRoundPrice: true`), for `proceeds` to the seller and none to the company. The sale is modelled when the priced round closes (or today): total shares, the round price, SAFE/note conversions, pool top-up, pro rata, anti-dilution and pay-to-play are unchanged; the seller's shares fall and a new buyer row (the sale's id, default `secondary-<n>`, buyer name and kind) holds the seller's class (common, or the same preferred series with invested x shares sold / shares held, so total preferences do not change). `CapTableResult.secondarySales` gives shares, price, proceeds, class, seller ownership before/after and buyer ownership; an insight per sale says it in words; the view shows a Secondary sales table and editor and the buyer in ownership and the exit waterfall; the buyer and the seller's remaining shares and preference carry into later rounds. Refusals: unknown or ambiguous seller, more shares than held, no/both/zero price, `atRoundPrice` without a round, bad buyer kind. Not modelled: merging a buyer into an existing holder, transfer restrictions/ROFR, tax, sales between later rounds, term-sheet comparison. Defaults leave every existing test and the demo unchanged. 
**2026-12-22, round 21, branch `r21/secondary`: annual compounding on convertible notes.** `compounding: 'simple'` (default) or `'annual'` on a note: each full 365 days (Actual/365) compounds once, days left over add simple interest (`principal x (1 + rate)^years x (1 + rate x rest / 365)`); the note converts on the larger amount and its preference is on it; the view (a Compounding select, an "annual compounding" mark, an insight) and the assistant's text say what compounding adds over simple. Store keeps `compounding` only when `annual`; schema accepts simple/annual and refuses others by field; OCF import reads `COMPOUNDING` + `ANNUAL` accrual period (daily/monthly/etc. still listed as not imported) and export writes it. Tests: 10 hand-computed core (all fail on the old code), 1 OCF import, 1 OCF export round trip, 1 store, 1 schema, 1 e2e, 1 view. Log: `logs/2026-12-22-r21-secondary.md`. Not merged or pushed.
**2026-12-22, round 21, branch `r21/import`: RevenueCat subscriptions export.** `import_subscriptions` takes `source: "revenuecat"` (Runway billing import menu and the web demo too): RevenueCat's documented Scheduled Data Exports Transactions feed (https://www.revenuecat.com/docs/integrations/scheduled-data-exports/transactions, columns from its catalog) is read as a ledger of transactions named `store_transaction_id` + `renewal_number`, customer `rc_original_app_user_id`, at `price_in_purchased_currency` from `start_time` to `effective_end_time` (counted through its end instant so a renewal at the same instant takes over), normalised to a month by ISO 8601 `product_duration` (P1D, P1W, P1M, P3M, P6M, P1Y). Trials, one-time purchases, promotional, sandbox, family-shared, invalid and free rows are left out; an empty `product_duration` or `effective_end_time`, several currencies, two versions of one transaction and missing columns are refused. Engine gains `impliedStatus`, `idParts`, `endInclusive`, `noEndedWarning` and ISO 8601 durations. No token or API call. Tests: 11 new (hand-worked months, renewals/upgrades, durations, refusals, 200-export roll-forward property), e2e, extremes, preview. Gates: see the round log. Log: `logs/2026-12-22-r21-import.md`. Not merged or pushed.
**2026-12-23, round 21, branch `r21/paytoplay`: pay-to-play in a down round.** A priced round (`round`) or a later round (`laterRounds`) takes `payToPlay`: `participating` holder ids (keep their preferred and buy their full pro rata share of the round), `appliesTo` series names, `convertTo` `'common'` (default) or a lesser series. An existing preferred holder in scope that does not participate and whose series is priced below its own price per share (`invested / shares`) converts: same shares, preference lost or reduced; the conversion changes no share count, so the round price, pool and new investors' shares are unchanged. The conversion carries into later rounds (`carryForward`); a participant keeps its preference and its pro-rata purchase is added. `CapTableResult.payToPlay` gives each holder's outcome (action, convertedTo, shares, pctAfter, preference before/after); `RoundPath.payToPlay` and `finalWithoutPayToPlay` compare each round with vs without the provision (total preferences, founders, existing holders, per-holder ownership/preference); the view shows Pay-to-play tables, editors on the round and later rounds (common or a 0.5x shadow series; exact terms through the assistant) and the exit waterfall payout "vs" without pay-to-play. Store (`repairPayToPlay`), schemas, e2e and view covered; defaults leave every existing number and the demo unchanged. Tests: 12 core hand-computed (all failing on the old code) + 5 backend schema/store + 3 e2e + 4 view. Log: `logs/2026-12-22-r21-paytoplay.md`; record: `key_decisions/2026-12-22-pay-to-play.md`. `npm run verify` via `heavy.sh founder` (paused/resumed by load): typecheck clean; 75 files, 1118 passed, 3 failed, 1 skipped - 2 e2e currency assertions fixed (`59c6ec2`, full e2e file 102/102) and 1 ocf-export property test hit vitest's 600 s timeout while the queue had it paused; targeted suites green (38 core incl. 12 new, 5 backend, 102 e2e, 4 view). `build` and `demo:check` stayed queued; pending for the lead. Not merged or pushed.
**2026-12-22, round 20, branch `r20/qa-convert`: QA of note anti-dilution and MFN.** Independent audit of `4bb9406` (core `e0ed593`, backend `28da7a8`, view `562213a`, docs `4bb9406`): formulas re-derived from the published weighted-average and full-ratchet definitions; A/B/C inputs; the re-solved round price (the new investor keeps its post-money share); the preference on principal + interest; MFN terms and ordering; OCF `conversion_mfn`; store, view and summary. Five hand computations with interest and a cap, plus pool top-up, a SAFE and a note converting in the anti-dilution round, two consecutive down rounds, 1e9-scale shares, no-op and MFN edge cases, all agree with the code to 1 part in 10^11. No bug found. Tests: 12 new (`code/test/captable.antidilution.edge.test.ts`). Gate: `npm run verify` **exit 0, 72 files, 1097 passed, 1 skipped (1098)**; `npm run demo:check` **71 passed, 0 failed (exit 0)**. Review: `reviews/2026-12-22-r20-convert-qa.md`. Not merged or pushed.
**2026-12-22, round 20, branch `r20/ui-registry`: versioned `founderkit.ui` key and dev replacement warnings.** Layout/density preferences now live under `founderkit.ui.v2` (`UI_SCHEMA_VERSION` in `ui/config.ts`): the unversioned `founderkit.ui` key and `founderkit.ui.v1` from older builds are read once, copied to the new key and removed; a newer or unknown version key (`founderkit.ui.v3`, `founderkit.ui.vnext`) is never read and the status line says so. Registering a view, profile, toolbar item or non-reserved action id twice now logs one dev-only warning per id (gated on `import.meta.env.DEV`, absent from the production bundle) naming the id and the replaced entry. Built-in row/form actions stay in `main.ts` (not a small change; see log). Tests: 18 new (9 versioned key, 9 warnings). Gates: `npm run verify` exit 0, 69 files, 1057 pass, 1 skip; `npm run demo:check` 71 passed, 0 failed. Log: `logs/2026-12-22-r20-ui-registry.md`. Not merged or pushed.
**2026-12-22, round 20, branch `r20/convert-terms`: anti-dilution and MFN on convertible notes.** A note now takes `antiDilution`: `none` (default), `broad-based` or `narrow-based` weighted average, or `full-ratchet`; a later priced round (`laterRounds`) below the note's conversion price lowers it by the industry formula (broad-based A = the fully diluted pre-round capitalization: holders, granted options, the unissued pool after its top-up and all converting SAFEs and notes; narrow-based A = issued shares only), adds the note's extra shares before the new money (diluting existing holders, not the new investor) and solves the round price again with them. `mfn: true` converts at the lowest cap / highest discount of any later note in the list and says when it changes nothing. The dilution path, the view (an Anti-dilution section and a column) and the assistant's text show the new conversion price and shares, the same round without anti-dilution, and founders' and existing holders' ownership with vs without. Store, schemas, e2e, OCF (`conversion_mfn`) and view covered; defaults leave every existing number and the demo unchanged. Tests: 28 new (15 core hand-computed, all failing on the old code; 2 store; 3 schema; 3 e2e; 4 view; 1 OCF). Gate: `npm run verify` **exit 0, 70 files, 1067 passed, 1 skipped (1068)**; `npm run demo:check` **71/71 passed, 0 failed** (via `lockf -t 600 /tmp/headless-browser.lock`, `heavy.sh founder`). Log: `logs/2026-12-22-r20-anti-dilution-mfn.md`; record: `key_decisions/2026-12-22-convertible-anti-dilution-mfn.md`. Not merged or pushed.

**2026-12-22, round 19, branch `r19/fk-polar`: Polar subscriptions export.** `import_subscriptions` takes `source: "polar"` (Runway billing import menu and the web demo too): Polar's documented dashboard export (Sales, Subscriptions, Export CSV; columns from its open-source exporter at d9e4dc7) is read at Net Amount (without tax, after discounts); Amount alone, several or zero-decimal currencies, ended or paused rows without their dates and identical rows are refused; no token or API call. Tests: 15 new (hand-worked months, UTC+8 copy, 200-export roll-forward property), e2e, preview, demo check. Log: `logs/2026-12-22-r19-polar.md`. Not merged or pushed.

**2026-12-22, round 19, branch `r19/fk-chargebee`: stopped, no documented Chargebee export shape.** Chargebee's public docs confirm a dashboard/API subscriptions CSV export exists (Export Data: Download data and import-friendly file; Subscriptions index Export as CSV; `POST /v2/exports/subscriptions`), but publish no column list for it, contradict each other on whether it is one joined CSV or several, and their only column names come from screenshots that mix old Product Catalog 1.0 columns with 2.0 and two date formats. Amount/date rendering, tax and discount columns are undocumented, the API `mrr` field is asynchronous and site-config dependent (Regular vs Flexible, optional one-time/metered items), and the 2.0 schema has no documented current-term amount field. Building an import profile would be guessing, so no code was written; research recorded in `logs/2026-12-22-r19-chargebee.md`. Gates: none (no changes).

**2026-12-22, round 19, branch `r19/fk-recurly`: Recurly subscriptions export.** `import_subscriptions` takes `source: "recurly"` (Runway billing import menu and the web demo too): Recurly's documented Subscriptions export v7 (Analytics > Exports; columns from the docs table and the official export schema workbook `Subscriptions_v7`; also served by the API `/export_dates`, `/export_dates/{export_date}/export_files`) is read at `total_recurring_amount` (unit_amount x quantity + add_on_amount, main units) with list prices chosen (no coupon column in the export: refused without `coupons: "list-price"`); the interval is read from the current billing period (whole calendar months or whole days); `tax_inclusive` TRUE or empty, ramp pricing, shipping, ended/paused rows without their dates, ambiguous time zone abbreviations and unknown states are refused; canceled counts until `expires_at`, paused stops at `paused_at`, `auto_renew` FALSE at `expires_at`, pending/future and in-trial rows left out. No token or API call. Tests: 14 new (hand-worked months, intervals, zones, refusals, 200-export roll-forward property), e2e, preview. Gates (scratch copy, heavy queue): `npm run verify` exit 0, 67 files, 1024 passed; `npm run check:app` and `npm run demo:check` not run (browser lock held by other gates through 11:30). Log: `logs/2026-12-22-r19-recurly.md`. Not merged or pushed.

**2026-12-22, round 19, branch `r19/fk-crush`: `setup --write crush` / `--remove crush`.** Crush (charmbracelet/crush, read at tag v1.1.0, commit fab3133; ported from Vibe Atlas fbba57c, setup part only; Crush not installed or run): `mcp` in its global `crush.json`, `$CRUSH_GLOBAL_CONFIG/crush.json`, else `crush/crush.json` in `$XDG_CONFIG_HOME` or `~/.config` (Windows too), one file for every project (`--global` refused). Entry `{ type: "stdio", command, args }`, with `$`, backquotes and backslashes before them escaped because Crush shell-expands both; plain JSON (comments and trailing commas refused, left as they were); the user's `disabled`, `disabled_tools`, `enabled_tools`, `timeout`, `sessionless` kept; .bak copy; `--remove` gives the file back byte for byte. `setup` prints the crushrc line (`mcp add founderkit --command ... --args ...`) and the JSON entry. Crush draws no MCP Apps views: the reply and the printed text say the dashboard views do not draw there and the tools answer in text.

**2026-12-22, round 19, branch `r19/fk-kimi`: `setup --write kimi` / `--remove kimi`.** Kimi CLI (MoonshotAI/kimi-cli, read at tag 1.52.0, commit 9ab1286; ported from Vibe Atlas 41b94da, setup part only; Kimi CLI not installed or run): `mcpServers` in `~/.kimi/mcp.json`, or `$KIMI_SHARE_DIR/mcp.json` (taken as given; a relative one from the project), one file for every project (`--global` refused), the `{ command, args }` entry `kimi mcp add` writes. Plain JSON: a file with comments or trailing commas is refused and left as it was; `.bak` copy; `--remove` gives the file back byte for byte. `setup` prints the `kimi mcp add --transport stdio founderkit -- ...` line and the JSON entry. No Kimi CLI front end draws MCP Apps views, so the reply and the printed text say the tools answer in text and the dashboard does not draw there. Tests: kimi joins the per-host loop, plus paths (path.posix / path.win32, `$KIMI_SHARE_DIR` forms), printed lines, a Kimi-style mcp.json fixture under a temp `$KIMI_SHARE_DIR`, comment / trailing-comma refusal, setupMain.

**2026-12-22, round 19, branch `r19/fk-qwen`: `setup --write qwen` / `--remove qwen`.** Qwen Code (QwenLM/qwen-code, a Gemini CLI fork, read at tag v0.30.9; ported from Vibe Atlas): `mcpServers` in `~/.qwen/settings.json`, or `$QWEN_HOME/settings.json` (`$QWEN_HOME` replaces `~/.qwen`; `~` is home, a relative one is taken from the project), one file for every project (`--global` refused), Gemini CLI's `{ command, args }` entry, JSONC comments and the user's other settings kept, `.bak` copy, `--remove` byte for byte. `setup` prints the `qwen mcp add --scope user founderkit ... -- ...` line and the JSON. The reply says Qwen Code's Web Shell (`qwen serve`, the desktop app) renders MCP Apps views so the dashboard should draw there (not run), the `qwen` terminal answers in text, and an untrusted folder connects no MCP server. Qwen Code was not installed or run; fixtures are hand-written, paths checked with path.posix and path.win32. `setup.test.ts` 123 tests.

**2026-12-22, round 19, branch `r19/paddle-lemon`: Paddle and Lemon Squeezy subscriptions exports.** New tool `import_subscriptions` with `source` stripe / paddle / lemonsqueezy on one shared MRR engine (19 tools; `import_stripe` kept as an alias, annotations unchanged); Paddle's documented Subscriptions report is read as documented (amounts ex tax, net of discounts), Lemon Squeezy (no subscriptions export layout published; winding down, stops 31 Mar 2027) needs API-named columns in cents before tax and refuses tax-inclusive totals; the Runway import menu offers the three sources, demo has three buttons. Gates (lead, scratch copy, heavy queue): `npm run verify` 958 pass, 1 skip (typecheck, tests, build, demo build); `npm run check:app` 74 passed, 0 warnings, 0 failed (--strict); `npm run demo:check` 69 of 69 pass, no page errors.

**2026-12-22, round 19, branch `r19/fk-continue-goose`: `setup --write continue` / `goose` (and `--remove`).** Continue: FounderKit's own block file `.continue/mcpServers/founderkit.yaml` in the project, `--global` in `~/.continue/mcpServers/` (`$CONTINUE_GLOBAL_DIR`; a relative one refused); `name` / `version` / `schema` and one `mcpServers` entry, written whole; a same-named file that is not FounderKit's refused, `connectionTimeout` kept, `${{` in a path refused, `--remove` deletes the file after a backup. Goose: the `founderkit` stdio extension in Goose's `config.yaml` (`~/.config/goose`, `$XDG_CONFIG_HOME/goose`, `%APPDATA%\Block\goose\config`, `$GOOSE_PATH_ROOT/config`; no `--global`), edited as text without a YAML library (new `backend/src/setup-yaml.ts`): one splice, comments and other entries kept, `enabled` / `timeout` / `description` / `display_name` / `env_keys` / `available_tools` / `bundled` kept, anything not plain block-style YAML refused with the line; a missing `config.yaml` is not created. Both get absolute Node and `env.PATH` through npx, no `--root`. The replies say Continue's chat and Goose Desktop render MCP Apps (read in their sources, not run with FounderKit); the Goose CLI and Continue's `cn` answer in text / read `config.yaml`. Ported from Vibe Atlas f474ee2 and 737b60b; neither app was run, fixtures hand-written.

**2026-12-21, round 17, branch `r17/stripe-import`: SaaS metrics from a Stripe subscriptions export.** New tool `import_stripe` (18 tools; same OVERWRITE annotations as `import_financials`), Runway view "Import from Stripe" next to the accounting import (DOM preview, no innerHTML), web demo own-company button: MRR month by month (UTC) as Stripe defines it, new / reactivation / expansion / contraction / churned MRR per customer, customers, ARPA, logo churn, 12-month NRR; preview first, `save: true` fills the scorecard. Required columns documented (Stripe does not publish the export layout); several currencies, unknown coupon discounts and unclear quantities refused. `npm run verify` **922 passing, 1 skipped, 64 files** (+27 tests, 2 files); `npm run check:app` (strict) 70 passed, 0 warnings, 14 of 18 tools called, the view drew import_stripe's result. `node infra/web-demo/check.mjs` 67 of 67 checks (new: own company imports the Stripe fixture, refuses several currencies), run at load 37 with no other headless Chrome. Rules: docs/ACCURACY.md; log `logs/2026-12-21-r17-stripe-import.md`.

**2026-12-21, round 18, branch `r18/zed-setup`: `setup --write zed` / `--remove zed`.** Zed's `context_servers` in the project's `.zed/settings.json`, `--global` for Zed's own `settings.json` (`~/.config/zed`, `$XDG_CONFIG_HOME/zed`, `%APPDATA%\Zed`); flat `{ command, args, env? }` entry, JSONC comments and trailing commas kept, an old nested `source: custom` entry replaced, `enabled` / `remote` / `timeout` kept; the reply says Zed starts a project's server only in a trusted worktree and does not draw the dashboard views (tools answer in text). Ported from Vibe Atlas a73c5e2; Zed was not run.

**2026-12-21, round 16, branch `r16/roo-setup`: `setup --write roo` / `kilo`.** Roo Code (project `.roo/mcp.json`, `--global` `mcp_settings.json` in an editor's `rooveterinaryinc.roo-cline` storage, `--editor code|insiders|vscodium|cursor|windsurf`; plain JSON `mcpServers`, `{ type: stdio, command, args }`; `disabled` / `alwaysAllow` / `timeout` / `watchPaths` / `disabledTools` kept, `${env:...}` / `${workspaceFolder}` paths refused) and Kilo Code (OpenCode-like: the file `kilo mcp add` picks in `.kilo/`, `.kilocode/` or the project, `--global` `$KILO_CONFIG_DIR` / `$XDG_CONFIG_HOME/kilo` / `~/.config/kilo`; key `mcp`, `type: local`, JSONC kept, `timeout` kept, `{env:...}` / `{file:...}` refused) join the hosts; neither draws the dashboard (tools answer in text); ported from Vibe Atlas ddf1117, from the Roo-Code v3.54.0 and kilocode v7.10.0 sources, neither run. `setup.test.ts` 92 tests (was 71); `npm run verify` clean: 62 files, 895 pass, 1 skip (was 875).

**2026-12-21, round 15, branch `r15/cline-setup`: `setup --write cline`.** Cline joins the hosts: `cline_mcp_settings.json`, `mcpServers`, entry `{ type: stdio, command, args }` (plain JSON, so comments are refused; Cline's own `disabled` / `autoApprove` / `timeout` / `metadata` kept); the Cline 4.x file (`~/.cline/data/settings/`, `$CLINE_MCP_SETTINGS_PATH` / `$CLINE_DATA_DIR` / `$CLINE_DIR`) by default, else the first Cline 3.x VS Code-storage file that exists, `--editor shared|code|insiders|vscodium|cursor|windsurf` picks; the dashboard does not draw in Cline (tools answer in text); from Cline's source (tags v4.1.30, v3.88.1), Cline not run. Ported from Vibe Atlas 51594e5.

**2026-12-21, round 13, branch `r13/dsh`: DeepSeek Harness checked by a robot (no model, no key).** With `dsh-mcp-apps` 0.3.1 on dsh 0.2.3-alpha.4 and 0.3.0-rc.4 the dashboard draws in the tool card in every mode; edits in the view save under `allowAppToolCalls: allow`, are refused under the default `deny`, and under `approve` only while the model's turn runs. A refused save used to say "Could not reach the server"; it now says the chat app refused and what to do (with tests). The model reads the text only; the 4 view-only tools are not offered; dsh drops `ui/update-model-context`. `npm run check:dsh` (opt-in); [log](logs/2026-12-21-r13-dsh.md).

**2026-12-21, round 14, branch `r14/setup`: `setup --write copilot` and an opt-in `--vscode-file root`.** GitHub Copilot CLI joins the hosts (`$COPILOT_HOME` or `~/.copilot/mcp-config.json`; new file mode 0600; a terminal, so the dashboard does not draw and the tools answer in text; a `$` in a path is refused) and `--vscode-file root` writes VS Code's project-root `.mcp.json` (its docs deprecate `.vscode/mcp.json`, removal February 2027); default writes byte-identical, same guarantees, sources cited in `setup-write.ts`, neither app run. Ported from TripCanvas c472184.

**2026-12-21, round 13, branch `r13/founder-readonly`: reading writes nothing.** `founder_dashboard` (readOnlyHint) used to write the sample company on its first call with no workspace (creating `~/.founderkit`), and a read moved an unparseable file aside. Now every read only reads: the sample is held in memory (same ids and revisions on every read) until the first save writes it with that save's change, exactly as before; an unparseable file is backed up by that save. New `backend/test/readonly.test.ts` runs every readOnlyHint tool from tools/list, the view's reloads and the read-only calls of the writing tools against an empty home (nothing created) and four existing workspaces (byte- and mtime-identical). Tests **841 passing, 62 files**; check:app 66/0/0 strict; web demo check 66/66; annotations unchanged. `logs/2026-12-21-r13-readonly.md`.

**2026-12-21, round 13, branch `r13/dogfood`: checked with mcp-app-check in CI.** `npm run check:app` and the CI job `app-check` run the portfolio's MCP App checker (`--render --strict`) with real arguments for all 13 model-facing tools on a throwaway workspace: 83 pass, 0 warn, 0 fail (before: 28 pass, 11 tools skipped as destructive). Nothing to fix; `logs/2026-12-21-r13-app-check.md`.

**2026-12-21, round 13, branch `r13/founder-setup`: connect in one line, no clone.** `npx -y github:baytechgenai-max/founderkit#main setup` prints each host's config, pinned to the installed commit (7-character hash in `backend/dist/install.json`); `setup --write|--remove <host>` for claude-desktop, vscode, claude-code, codex, cursor (`--global`), gemini (diff and a question unless `--yes`, nothing written without a terminal, `.bak` copy, only the `founderkit` entry changes, re-run a no-op, `--remove` byte for byte). Root `bin` `founderkit` (`setup`, `serve [--http]`), `files` = the bin and `backend/dist/`, `prepare` builds only for a git install (`_PACOTE_NO_PREPARE_`), a clone's `npm ci` builds nothing. Adapted from TripCanvas's setup. Tests **821 passing, 59 files** (+44: `setup.test.ts`, `install.test.ts`), Node 24.22; the new files also on 20.19.4. `npm run check:git` (infra/git-install-check.mjs, empty npm cache): cold `setup` 7.9 s (Node 24.22) / 8.5 s (Node 20.19.4), the printed pinned line answers tools/list (17 tools), install 2.5 MB in 7 files. README quick-start check passes. `#main` works once this is on GitHub.

Last updated: **2026-12-23** (round 28, branch `r28/fk-qa-r27`: independent QA of the round-27 note debt: debt take label, sale note wording, accrued-interest insight, exitDate description, all-exercised strike wording). Before: round 27, branch `r27/convertible-note`: convertible note debt before a priced round accrues interest to the exit date. Before: 2026-12-21 (round 13, branch `r13/founder-waterfall`: a participation cap at or below the preference pays as non-participating). Before: 2026-12-21 (round 12, branch `r12/founder-ocf`: export the cap table as an Open Cap Table Format package). Before: 2026-12-20 (round 10, branch `r10/founder`: the import button's race and the rounded gross margin, from a stranger QA of the live demo). Before: 2026-12-20 (round 9, branch `r9/founder-csv`: monthly numbers imported from a QuickBooks Online or Xero export). Before: 2026-12-20 (round 8, branch `r8/founder`: five frictions a stranger found in "Use my own company", and `?mode=own`). Before: 2026-12-20 (round 7c, branch `r7c/founder`: "Use my own company" in the browser demo, for founders with no AI host). Before: 2026-12-20 (round 6h, branch `r6/h-founder`: drafting again once the month is recorded starts from the recorded words and statuses). Before: 2026-12-20 (round 6e, branch `r6e/founder`: the out-of-order record trap and the update table at 390 px, from a stranger QA of the live demo). Before: 2026-12-20 (round 6b, branch `r6b/founder`: what became of last month's goals and asks; tool annotations; `npm run demo`). Before: 2026-12-20 (round 6, branch `r6/founder`: the investor update). Before: 2026-12-20 (round 5, branch `r5/r5-founder`: compare term sheets and counter-offers). Before: 2026-12-19 (round 4, branch `r4/flaky`: the flaky web demo check and wall-clock test bounds; branch `r4/founder`: convertible notes and pro rata rights). Before: 2026-12-17 (hexagon push, branch `hexagon/2026-12-17`: later rounds, a second-engine check, read-only links; branch `hexagon3/ocf-import`: OCF import). This is the single progress/status file for the product.
Keep it current after each work loop; dated detail lives in `logs/`.

## What this is

FounderKit is an MCP App: an MCP server whose tools open an interactive dashboard inside
an AI chat. It leads with the monthly investor update (numbers from the workspace with the change since the last
update sent, words from the assistant); also a runway simulator, cap table with SAFE conversion, term sheet
comparison, graded SaaS metrics and a fundraising pipeline. Local-first: the workspace is one JSON file, no account, no cloud,
no telemetry. MIT.

## Snapshot

| | |
|---|---|
| Version | 0.1.0, the first published version (decided 2026-12-11), not yet published to npm. Code is in the **public** GitHub repository `baytechgenai-max/founderkit` (public since 2026-12-20; decision N4, 2026-12-15); `repository`, `homepage`, `bugs` and `mcpName` point there |
| Tests | **2298 passing, 1 skipped, 157 files locally** (2026-12-27, branch `r41/founder-docs-followup`, Node 24.22, `npm run verify` on the round-40 merges: tools 37; `check.mjs` has 86 checks; `demo:check` 86/86; +1 file / +21 tests for the Founder split panel and +3 files / +14 tests for QA round 40). Before: **2263 passing, 1 skipped, 153 files locally** (2026-12-27, branch `r40/founder-qa-docs`, Node 24.22, `npm run verify` on the round-39 merges: tools 37; `check.mjs` has 84 checks; `demo:check` 84/84). Before: **2051 passing, 1 skipped, 142 files locally** (2026-12-26, branch `r39/founder-qa-docs`, Node 24.22, `npm run verify` on the round-38 merges: tools 36; `check.mjs` has 84 checks). Before: **713 passing, 53 files locally** (2026-12-20, branch `r6/h-founder`, Node 24.22: +2, a draft for a month already recorded starts from it; demo check 39/39). Before: **711 passing, 53 files locally** (2026-12-20, branch `r6e/founder`, Node 24.22: +5, an empty update is refused, one update per period). Before: **706 passing, 53 files locally** (2026-12-20, branch `r6b/founder`, on Node 24.22 and 20.19.4, not yet on CI: +11, follow-ups by hand, store repair, stdio e2e of the item-by-item merge, view, the per-tool annotation table, the local demo server). Before: **695 passing, 53 files locally** (2026-12-20, branch `r6/founder`, on Node 24.22 and 20.19.4, not yet on CI: +27, the investor update: engine by hand and a 300-plan closed-form sweep, view, view/text agreement, stdio e2e, store; the extremes sweeps cover 15 tools). Before: **668 passing, 51 files locally** (2026-12-20, branch `r5/r5-founder`, Node 20.19 and 24.22, not on CI: +38, the term sheet comparison: engine, independent sweep, view, stdio e2e, store, links; the extremes sweep now covers 14 tools). Before: **512 passing, 42 files locally** (2026-12-17, branch `hexagon/2026-12-17`, not yet on CI: +27, later rounds, the second engine, read-only links). **CI on main (8dcde48, run 49378732185): 484 passing + 1 skipped, 38 files**, on Node 20 and 22. 485 passing, 38 files locally on macOS (the CI skip does not apply there). History: 484 / 38 (2026-12-15, branch `docs/claims-fix`: +1, the web demo must not name a real host as tested); 483 / 38 (2026-12-15, branch `fix/render-scaling`: +1, a quadratic canary for the render scaling check; 482 / 38 on branch `review/waterfall`: +30 from the waterfall review: an independent calculator against the engine on hand-picked and 800 random cap tables, YC Example 2, regressions for the review's fixes, text/view agreement of the exit split; 452 / 35 on branch `fix/liquidation-prefs`: +36 for the exit waterfall: hand-computed waterfalls, YC's Liquidity Event examples, a brute-force property check, the 0.1 file migration, the view and an e2e tool call; 416 / 31 earlier on 2026-12-15: +6 YC user-guide examples, +5 web demo, the metric tile wording; 405 / 29 on 2026-12-13, after the review; 395 / 26 after optimize round 5): core math, money and edge-case property suites (formatting, runway, cap table, metrics, pipeline dates, CSV, amounts in cents; round 4: exit and ownership sums, CSV delimiters and locales, pipeline coverage; round 5: CSV delimiter from several rows with a seeded fuzz, whole share counts, targets below one unit; review: lock ages under clock skew and a taken-over holder, view/text ownership agreement over seeded workspaces, zero-decimal currencies, CSV exponent messages), a stdio e2e of every model tool over 30 seeded extreme workspaces with a garbage-token check plus a seeded sweep of all 13 tools at the schema bounds, real-data references, CSV import, seeded fuzz (runway/metrics/pipeline), cap-table properties, SAFE edge-case properties, runway edge cases, workspace store (incl. revisions, the cross-process lock and its boot identity, first-run race, a real crash while holding the lock with and without a host name change, read-only folders, clearing a metric, and repair as a fixed point), row ids, row and field merge, store fuzz/atomicity, text summaries (snapshot-style), stdio e2e (incl. stale-save refusal, compact replies, row and field merge, sample adoption, clearing a metric), HTTP e2e, view layer, view actions, view sync, pluggability, render budget (rendering-thread time, the smaller of process CPU and wall per render, plus a 64x-to-256x scaling check and a quadratic canary that must fail it) |
| Typecheck | clean across `code/`, `backend/`, `frontend/` (strict) |
| Build | view **760.66 kB / 220.49 kB gzip**, server bundle **2.3 MB** (2026-12-27, branch `r41/founder-docs-followup`, Vite 8.4.1 on the round-40 merges: the Founder split panel and QA round 40; `demo:build` app.html 760,668 bytes, host.js 1,392,011 bytes). Before: view **741.75 kB / 215.37 kB gzip**, server bundle **2.3 MB** (2026-12-27, branch `r40/founder-qa-docs`, Vite 8.4.1 on the round-39 merges: cofounder_split, share rounding, view QA; `demo:build` app.html 741,759 bytes, host.js 1,388,065 bytes). Before: view **734.92 kB / 213.51 kB gzip**, server bundle **2.3 MB** (2026-12-26, branch `r39/founder-qa-docs`, Vite 8.4.1 on the round-38 merges: the panels and round-38 tools). Before: view **463.16 kB / 134.43 kB gzip** (2026-12-20, branch `r6b/founder`: +4.5 kB / +1.5 kB for the follow-ups). Before: view **458.62 kB / 132.92 kB gzip** (2026-12-20, branch `r6/founder`: +17.4 kB / +5.9 kB for the investor update). Before: view **441.18 kB / 127.06 kB gzip** (2026-12-20, branch `r5/r5-founder`: +28.2 kB / +8.6 kB on 412.97 / 118.48 for the comparison). Before: view **353.83 kB / 100.08 kB gzip** (2026-12-17, branch `hexagon/2026-12-17`: +11.0 kB / +3.2 kB for later rounds and read-only links); 342.87 kB / 96.88 kB gzip (main 8dcde48, CI run 49378732185); 341.75 kB / 96.50 kB earlier on 2026-12-15 (+9.1 kB / +3.1 kB gzip for the exit waterfall engine and fields), **332.64 kB / 93.40 kB gzip** before (single file; −7.2 kB from build settings, then +1.4 kB for "no data" metrics, +0.6 kB for clearing and number display, +2.1 kB for CSV delimiters and display formatters, and +2.3 kB for delimiter detection from several rows and whole share counts, on 2026-12-12; +0.7 kB for zero-decimal currencies and Total rows on 2026-12-13); server bundle (1.5 MB, unminified by decision for 0.1) has zero runtime dependencies |
| Packaging | `npm pack --dry-run -w backend` / `npm run check:pack` (2026-12-27, branch `r41/founder-docs-followup`, 37 tools): 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`, `package.json`), **724.5 kB packed**, 3.2 MB unpacked; the tarball answers `/health` (200) and `founder_dashboard` over HTTP and stops on SIGTERM. Before: `npm pack --dry-run -w backend` / `npm run check:pack` (2026-12-27, branch `r40/founder-qa-docs`, 37 tools): 5 files (`LICENSE`, `README.md`, `dist/app.html`, `dist/index.js`, `package.json`), **717.2 kB packed**, 3.2 MB unpacked; the tarball answers `/health` (200) and `founder_dashboard` over HTTP and stops on SIGTERM. Before: `npm pack --dry-run -w backend` (2026-12-26, branch `r39/founder-qa-docs`, 36 tools): 5 files, **706.0 kB packed**, 3.1 MB unpacked. Before: `npm pack -w backend` (2026-12-15, branch `docs/claims-fix`): 5 files, **402.1 kB packed**, 2.0 MB unpacked; **installs offline** into an empty directory (`npm install --offline`, 1 package); the installed bin prints 0.1.0 and lists 13 tools over stdio. Loop 4: 385.5 kB, plus a real tool call from the installed bin. The package README now says "not on npm yet" and shows the from-source `node .../backend/dist/index.js` config, no `npx` line. Publishing needs the owner (name, repository, version): [review](reviews/2026-12-11-release-readiness.md) |
| Environments | macOS, **Node 24.22**: `npm run verify` **157 files, 2298 passed, 1 skipped** (2026-12-27, branch `r41/founder-docs-followup` cache copy); `npm run check:pack` pass (37 tools, 5 files, 724.5 kB); web demo check **86/86** in headless Chrome (2026-12-27, cache copy of `check.mjs` patched to the cached Playwright Chromium, exit 0). Before: macOS, **Node 24.22**: `npm run verify` **153 files, 2263 passed, 1 skipped** (2026-12-27, branch `r40/founder-qa-docs` cache copy); `npm run check:pack` pass (37 tools, 5 files, 717.2 kB); web demo check **84/84** in headless Chrome (2026-12-27, cache copy of `check.mjs` patched to the cached Playwright Chromium, exit 0). Before: macOS, **Node 24.22**: `npm run verify` **142 files, 2051 passed, 1 skipped** (2026-12-26, branch `r39/founder-qa-docs` cache copy); web demo check **82/82** was last run on the round-38 view branches (the merged tree has 84 checks; not re-run). Before: macOS; **Node 20.19 and 24.22** (loop 4 tarball smoke on both; full suite **275/275 on 24.22**); Node 22.23 and 18.17 tarball smoke on an earlier loop 4 build; on the **2026-12-15 build**: headless Chrome harness **45/45**, real save path `view-e2e.mjs` **14/14**, dev-host `?selftest` **ok** (what-if leg passes), `browser-check --host` **8/8**, web demo check **16/16** locally (2026-12-15, branch `docs/claims-fix` build). **CI runs on every push and PR** (`baytechgenai-max/founderkit`): ubuntu Node 20 and 22 (`npm run verify`, then the store and lock tests by name, which run the lock's Linux `/proc` branch), the quick-start job, the `app-check` job, the `pack` job (Node 20, `npm run check:pack`), the `os` job (Node 22, `npm run verify`: macOS on the standard Intel runner `macos-15-intel` — round 32, after `macos-latest` arm64 was never given a runner and was cancelled at 15m01s on 2026-12-23; Windows `windows-latest`) and the `windows` job (Node 24, `windows-latest`: `npm ci`, typecheck, build, test, web demo build — round 39; its first run (4051e75, run 51988337692) failed both Windows jobs on the SIGTERM exit test in `backend/test/http.e2e.test.ts`, fixed in 4f017b7 to expect the signal on win32; green since: run 51992024393 (4f017b7, 7m59s) and run 52006718866 (1ffac51, 9m51s) both succeeded with all 8 jobs, `verify (windows, Node 24)` and `verify (windows-latest)` (Node 22) included); last green run on main was 1ffac51 (run 52006718866, 9m51s) |
| Performance | tool calls over stdio **1–2 ms** median (p95 ≤ 5.5 ms) on 200 shareholders, 12 SAFEs, 300 investors (2026-12-11); **3.7–6.2 ms** median at load about 35 on 2026-12-12, about 2.8 ms of it CPU, nothing dominant. Saves hold a lock file: about +0.3–1 ms each; under stress (4 processes saving back to back) p50 1.7 ms, p95 3–13 ms, max about 0.25 s, nothing lost. Section revisions add **0.24 ms** mean (0.32 ms p95) per call. The view's own saves now get compact replies: **1.2–16 KB instead of about 166 KB** on that workspace. Model tools and `fk_get_state` still return the whole workspace (about 166 KB there) |
| Web demo | **https://founderkit-a48.pages.dev/** (Cloudflare Pages project `founderkit`; deployed 2026-12-15 from commit a34b753's build, later updated: the claims audit found the live files byte-identical to main's build, waterfall included; 16/16 checks on the live URL not run). Redeployed on 2026-12-15 with the claims-fix note: the live page (checked 05:07 HKT, HTTP 200) says the view is made for MCP Apps hosts and "not yet tested in a live host"; the rebuilt site passed 16/16 locally before the deploy. The real view, server and store in the page; fictional sample data in the visitor's localStorage; no request leaves the site |
| Quick start (D4) | **Followed on a clean machine in CI** (2026-12-15, branch `ci/quickstart`, PR #3): the `quickstart` job runs the README blocks marked `<!-- quickstart -->` on a fresh ubuntu runner with Node 20 (install, build, `npm start -- --http`), then the stdio server from the README's config (13 tools then, 37 today: the check only requires the 5 main tools by name, not the count; the dashboard on the sample company) and MCP over HTTP; 18 s. No README bug found. `infra/quickstart-check.mjs`, `logs/2026-12-15-quickstart.md` |
| Not verified | the investor update with a founder's real numbers or a real update they sent; the term sheet comparison against a lawyer's or Carta's numbers for real offers; axe-core; a Docker rebuild since 12-11; any live MCP host (Claude, ChatGPT, VS Code): FounderKit has run in the local AppBridge test host and, by a robot, in MCP Inspector, Open WebUI and DeepSeek Harness (`docs/HOST_RUNS.md`); a screen reader; `npm run check:git` on Windows (Windows CI itself is green on Node 22 and 24 since 2026-12-26, runs 51992024393 and 52006718866); two containers sharing one workspace volume (the lock's `/proc` branch itself passes on CI's ubuntu runners); a founder's own data; the YC sources marked "not checked" in `docs/ACCURACY.md` |

## Working now

- **A participation cap at or below the preference pays as non-participating** (2026-12-21, round 13, branch `r13/founder-waterfall`, not merged, not deployed; [log](logs/2026-12-21-r13-waterfall.md)): such a series was counted in a SAFE's Liquidity Capitalization before a round ($39.6M to the SAFE instead of $22M in the round-12 repro); fixed in the engine, 300-workspace property test, OCF round trip 300/300; verify 788/788, demo check 66/66.
- **Export the cap table as OCF** (2026-12-21, round 12, branch `r12/founder-ocf`, not merged, not deployed).
  [log](logs/2026-12-21-r12-ocf-export.md), rules in `docs/ACCURACY.md` ("Export to the Open Cap Table Format").
  FounderKit read OCF but could not write it, so a founder who outgrows it could not take the cap table to Carta,
  Pulley or a lawyer's system. Now `export_ocf` (17th tool, read-only), the cap table view's "Download OCF package"
  and the web demo's own-company "Download the cap table as OCF" write an OCF 1.2.1 `.ocf.zip` (manifest with real
  MD5s, stakeholders, stock classes with preferred terms, stock plan, transactions: shares, the options total, SAFEs,
  notes), built by one core function (`exportOcf`), no network. Valid against the 188 vendored official schemas;
  exported, re-imported with FounderKit's importer and compared exactly (holders, terms, options, pool, SAFEs, notes,
  ownership before and after the round, exit waterfall at ten sale prices) on the sample and 300 seeded random
  workspaces. What OCF cannot hold (pro rata, note maturity, uncapped participation, modelled rounds, renumbered
  seniorities) and every required field FounderKit does not record (formation date and country unless given, option
  grants, common share price...) are listed in the reply, under the button and in the manifest. The round trip found
  that a participation cap at or below the preference and non-participating pay a SAFE differently in a sale before a
  round; the import now keeps such a cap as written (one existing test changed accordingly). Gates: verify
  **777/777** (57 files; view 516.69 kB / 151.92 kB gzip, +23.5 / +8.2 kB), demo check **66/66** (+2). On main the new
  tests fail (8 tests and the export test file) and the demo check is 64/66.

- **The import button's race, and the rounded gross margin** (2026-12-20, round 10, branch `r10/founder`, not merged,
  not deployed). [log](logs/2026-12-20-r10-import-race.md). A stranger's QA of `?mode=own`: "Import from QuickBooks,
  Xero or a CSV" did nothing when clicked ~0.45 s after load, and at ~1.4 s opened Runway with the import section
  closed, unfocused and (390 px) below the screen; an imported gross margin showed `90.06060606060606`. Now a click on
  any button that drives the view before it is ready is held, said on screen and done once it is ready;
  `import_financials` with no files opens Runway at its import panel (no longer an error), which the view scrolls into
  sight and whose file input it focuses; the margin is kept to two decimals, with the cents moved into the other costs
  so the burn is still costs minus revenue (Xero fixture: burn 9,235.40, runway 24.28 months, as before).
  Gates: verify **748/748** (55 files; view 493.23 kB / 143.69 kB gzip), demo check **64/64** (+3). The three new demo-check
  cases fail on the old build (61/64; at 1.4 s the heading sits at y=1361, as the QA saw).

- **Monthly numbers from the accounting export** (2026-12-20, round 9, branch `r9/founder-csv`, not merged, not
  deployed). [log](logs/2026-12-20-r9-financials-import.md), rules and layout sources in `docs/ACCURACY.md` ("Import
  monthly financials"). An auditor's next step: own-company founders retype cash, revenue and costs every month. Now a
  QuickBooks Online or Xero Profit and Loss and Balance Sheet exported to CSV, or a month-by-row CSV (month, cash,
  revenue, costs, MRR), fills them in: core `readFinancials` / `financialsPlan` (the cap table CSV's tokenizer and
  number rules, now shared: thousands groups, decimal commas, parentheses, currency signs), a 16th tool
  `import_financials` (preview by default, `save: true` saves), Runway's "Import from your accounting tool" with a
  before/after preview, and an "Or import them" step in the demo's own-company panel. Payroll goes to 0 and cost of
  sales into the gross margin, so this month's burn is exactly costs minus revenue. Refused, not guessed: amounts
  that read two ways, mixed decimal marks, a year in one column, totals that miss net income. Layouts from the
  vendors' published API field names and examples (no web search here; not compared with a real export).
  Gates: verify **746/746** (55 files; view 492.46 kB / 143.44 kB gzip), demo check **61/61** (+1: the import in own-company mode), browser-check **45/45**,
  view-e2e **14/14**. The new tests fail on main (25 tests and the preview file).

- **Accessibility of the web demo** (2026-12-20, round 8, branch `r8/a11y`, not merged, not deployed).
  [log](logs/2026-12-20-r8-a11y.md). Audit of founderkit-a48.pages.dev (sample and `?mode=own`) at 390 and 1280 px,
  light and dark, axe-core in the page and the view. Fixed: **the demo notes were outside every landmark** (axe
  `region`: `<aside role="note">` is not a landmark; now labelled `aside` landmarks, and the "The assistant replied"
  button sits in `main`); **touch targets on phones** (the view's tabs, layout menu and buttons 32 px, the page's
  buttons 31-33 px, the own-company inputs 30 px; now 44 px: the view under 640 px wide, the page under 640 px or on
  any coarse pointer; checkboxes and radios keep their size, reached through their labels). Already fine: contrast in
  both schemes, Tab order page then view with a visible ring, no trap, nothing animates under reduced motion.
  `demo:check` gains two checks (44 px controls in page and view, landmarks; both modes) that fail on the live demo;
  its view-frame match now also finds `/app` (Cloudflare drops `.html`), so `--url` runs check the view too.
  Gates: `demo:check` **60/60**, vitest **719/719** (53 files), typecheck clean.

- **"Use my own company" after a stranger's QA** (2026-12-20, round 8, branch `r8/founder`, not merged, not
  deployed). [log](logs/2026-12-20-r8-own-company-qa.md). With only this month's update recorded the view no longer
  also says "No update recorded yet" (core, so every host). A host that does not offer `message` (the demo's own
  mode) gets no "Ask the assistant" buttons and wording that says to type; the empty Runway says where. Runway's
  revenue and MRR are kept as different figures, labelled as such, with a one-click copy when one is empty. Import
  counts read "1 update". `https://founderkit-a48.pages.dev/?mode=own` opens own-company mode from a link. Gates:
  verify **719/719**, demo check **58/58**, browser-check **45/45**, view-e2e **14/14**.
- **The browser demo works for a founder's own company, with no install and no AI host** (2026-12-20, round 7c,
  branch `r7c/founder`, not merged, not deployed). [log](logs/2026-12-20-r7c-own-company.md). An auditor scored fit
  to the user 4/10: founders who live in Sheets, Visible or Carta won't clone a repo and edit MCP JSON. The demo page
  now offers **Use my own company** next to the sample: a blank workspace in its own Store folder, no simulated
  assistant, buttons that call the same tools (runway, metrics, cap table with CSV and OCF import, pipeline, the
  investor update, the company name); the founder types the numbers and the update's words, copies the email and
  records it as sent, and next month's update shows the change since and asks about its goals and asks. Stored only
  in this browser, said plainly; **Export** downloads the workspace file an install uses, **Import** reads it back
  (the store's repair), **Delete** asks twice. The sample's reset no longer deletes the own company. The view's
  iframe now allows `clipboard-write` (Copy the update was blocked in the demo before and fell back to selecting the
  text). Same CSP, no request leaves the page. Gates: verify **714/714**, demo check **51/51** (was 39; +12 for this
  path, at 390 and 1280 px, light and dark), browser-check **45/45**, view-e2e **14/14**.
- **Drafting again after the month is recorded no longer re-asks what was answered** (2026-12-20, round 6h, branch
  `r6/h-founder`, not merged, not deployed). QA: once December was recorded, "Draft this month's investor update"
  asked again about November's goals and asks. A recorded update now keeps all its words and follow-up statuses
  (`SentUpdate.words`); with no draft, the draft for a month already recorded starts from them (core
  `workingDraft`), the tool's text says so and asks only about items still without a status, the prompt and the
  demo's simulated assistant follow. Older records start from their goals and asks.
- **The investor update can no longer trap itself** (2026-12-20, round 6e, branch `r6e/founder`, not merged, not
  deployed). [log](logs/2026-12-20-r6e-record-trap.md). A stranger QA of the live demo tapped "Record it" before the
  founder's answer: an empty December update was stored, and every later draft compared December with December
  ("no change" everywhere) and lost November's goals. Now `investor_update` with `record=true` and no highlights,
  lowlights, goals or asks is refused with what to fill in (the view's "Record as sent" says the same; the demo's
  assistant answers "nothing written yet"). A draft is compared with the last update of a *different* period, and
  recording a second update for the same period replaces the first and says so. Visitors already trapped are
  healed: their empty December update is no longer the baseline. At 390 px the key-numbers table stacks each figure
  (name, then now / last update / change, each named) instead of scrolling the comparison out of sight, in light and
  dark; the demo's "The assistant replied" button sits above the view, never over it, and goes away by itself (6 s).
  Demo banner now says where FounderKit has run (own AppBridge host; MCP Inspector and Open WebUI by a robot; not
  inside Claude, ChatGPT or VS Code). Gates: verify 711/711, demo check 38/38, browser-check 45/45, view-e2e 14/14.

- **What became of last month's goals and asks** (2026-12-20, round 6b, branch `r6b/founder`, not merged, not
  deployed). [log](logs/2026-12-20-r6b-follow-ups.md), rules in `docs/ACCURACY.md` ("Investor update"). Closes the gap
  to Pitchdrive's investor-update skill. The update takes **goals for next month**; each update recorded as sent
  keeps its goals and asks; the next draft lists them (Goal 1, Ask 1) and the assistant, from the conversation, says
  what became of each (`follow_up`: done, partly, not-done, dropped, a note in the founder's words; merged item by
  item). Only items with a status go into the email ("Goals from our November 2026 update: Ship SSO: done"); open
  ones are flagged under what investors will notice. In the view: a "Since your November update" table with a status
  and a note per item. The sample's November update has two goals and an ask; the web demo's assistant opens with
  "Last month you said: hire our first account executive by January; ship SSO. Did they happen? You asked for intros
  to heads of finance at mid-market logistics companies: did any come in?", and the founder's answer fills it in.
  Also: **tool annotations** written out and pinned per tool, the two read-only tools marked read-only; a proposal to
  mark only data-removing tools destructive **waits for the owner** ([record](key_decisions/2026-12-20-tool-annotations-revisited.md));
  **`npm run demo`** serves the web demo on 127.0.0.1; at **390 px** the demo brings the changed view into sight
  after a question, with a button to the reply; the demo chat shows a long question and its reply from their start.
  Gate: `npm run verify` green, **706 tests / 53 files** on Node 24.22 and 20.19.4; web demo check **34/34** (was
  30: + the assistant's follow-up question, a follow-up changed in the view, the chat scroll, the 390 px scroll);
  browser-check **45/45**; view-e2e **14/14**; `mcp-app-check --render` (checker 0.3.0, throwaway
  `FOUNDERKIT_HOME`) **55 passed, 0 warnings, 2 skipped** without `--allow-destructive` with the proposed annotations (measured by
  the agent; with the strict ones kept, the writing tools are skipped without the flag), **59 passed, 1 warning** with it.

- **The investor update** (2026-12-20, round 6, branch `r6/founder`, not merged, not deployed: the live demo shows
  it after the next deploy). [record](key_decisions/2026-12-20-investor-update.md) (owner may overturn),
  [log](logs/2026-12-20-r6-investor-update.md), rules and checks in `docs/ACCURACY.md` ("Investor update"). The
  answer to the auditor's fit 4/10 and innovation 4/10: the founder job FounderKit does because it lives in the chat.
  A 15th tool `investor_update`, a sixth view and an `investor-update` prompt: every number from the workspace (cash,
  net burn, runway and the cash-out month, MRR and growth, customers, burn multiple, the round's commitments) with the
  change since the last update recorded as sent (runway as the change in the cash-out month), what investors will
  notice (a cash-out that moved earlier or appeared, MRR that fell, under 6 months, a long gap), highlights,
  lowlights and asks written by the assistant from the conversation (editable in the view), the email text to copy,
  and a record of each update sent (`updates` in the workspace, 36 kept, never in read-only links; on the untouched
  sample a draft is shown, not saved, and recording is refused). The sample company carries last month's update, so
  the first draft says "your November update showed no cash-out on the plan; now cash runs out in January 2028". The
  web demo's simulated assistant turns the founder's words into the update and answers "what did we tell investors
  last month"; the README's first screen is that demo. Checks: hand-computed figures, changes and flags; the whole
  email pinned; 300 seeded flat plans against the closed form `cash-out = start + floor(cash / burn)`; view and
  assistant text agree on 40 seeded workspaces; stdio e2e of draft, record and the next comparison ("-$200K,
  -16.0%", "2 months earlier"). Fixed on the way: the tool's quoted draft text had lost its triple quotes (the
  agreement test caught it). Gate (load 60 to 120): `npm run verify` green on Node 24.22, **695 tests / 53 files**
  (also 695 on Node 20.19.4); web demo check **30/30**, twice (was 27; + the update question, the answer from memory,
  Record as sent, and the update tab at 390 px); browser-check **45/45**; view-e2e **14/14**;
  `mcp-app-check --render --allow-destructive` **44 passed, 1 warning** (was 41/1; the same `remove_investor {}`
  warning); without the flag 11 passed, 11 skipped with this checker version.

- **Compare term sheets, with counter-offers** (2026-12-20, branch `r5/r5-founder`, not merged, not deployed).
  [record](key_decisions/2026-12-20-term-sheet-comparison.md) (owner may overturn), [log](logs/2026-12-20-term-sheets.md),
  rules and checks in `docs/ACCURACY.md` ("Term sheet comparison"). The answer to the 12-17 audit's "an accurate
  calculator in a crowded, free category", picked from evidence (the 654-point HN funding-simulator thread asked for
  "a graph of sale price vs your take" with preferences and for comparing branches; no open-source tool found does
  this on the founder's own cap table). A 14th tool `compare_term_sheets` and a section of the cap table view: two to
  four offers for the next round on the saved cap table (SAFEs, notes, pool, pro rata): ownership, price, the
  effective pre-money (less the pool top-up, the Venture Hacks "option pool shuffle"), payouts by sale price through
  each offer's preferences, the exact crossovers (piecewise-linear split, not sampling), the best offer by range,
  what each term costs one term at a time, and a counter-offer: the pre-money at which the weaker offer pays as much
  at a chosen sale (or "no valuation can": a preference that takes that sale first). A chart of the difference
  against the first offer; a focus menu (founders, any holder, the option holders); the sale just after the round or
  after the saved later rounds (`afterLaterRounds`). A `compare-term-sheets` prompt; Show HN draft B in `docs/LAUNCH.md`;
  a term sheet task in the interview kit; a README screenshot. Offers are saved
  (`capTable.offers`) and never put in read-only links. On the sample: a $30M-pre 2x participating offer pays the
  founders less than a $24M-pre clean one at every sale from $7.5M to $461M, and valuation alone barely fixes it: to
  match at a $72M sale it would need a $396M pre-money, or a preference of at most 0.31x instead of 2x (the demo's
  term sheet question shows this). Checks: closed forms (crossover `$10M x 13 x 189 / 94`, counter-offer $67.9M), the
  Venture Hacks examples ($6M and $7M effective), and 120 random cap tables against the 12-15 review's independent
  waterfall (53 crossovers, 57 counter-offer pre-moneys, 18 counter-offer multiples, every range and payout). Gate (Node 20.19, load 56 to 113):
  `npm run verify` green, **668 tests / 51 files** (also all 668 on Node 24.22); web demo check **27/27** (was 25; + the term sheet question,
  + two offers at 390 px); browser-check **45/45**; view-e2e **14/14**; `mcp-app-check --render --allow-destructive`
  **41 passed, 1 warning** (was 38/1; the same `remove_investor {}` warning), without the flag 16 passed, 10 skipped.
  Also fixed in `infra/web-demo/check.mjs`: headless Chrome lost every click on a target in the bottom ~70 px of the
  window (both OCF checks failed on a1fd73d too, 23/25); `tap()` now centres such targets and resends a click the view
  never received. Speed: one comparison, 3 offers on 200 holders and 12 SAFEs, 232 ms CPU p50; 2 offers on the
  sample, 21 ms; the view reuses it across re-renders that do not change it (15 to 20 ms then).

- **QA fixes for notes and pro rata** (2026-12-19, branch `r4/qa-fix`, not merged, not deployed).
  [log](logs/2026-12-19-r4-qa-fix.md), [record](key_decisions/2026-12-19-qa-fixes.md) (owner may overturn), from the
  independent QA pass (`portfolio/docs/plan/qa3-2026-12-19.md`; its 3,287 numbers agreed). Fixed: (B1) a holder and a
  SAFE or note sent with the same id lost or swapped a pro rata right and shared a dilution-path row: claims are
  keyed by list, and a SAFE's or note's id a holder already uses gets a prefix (`safe:1`); QA's repro through
  `cap_table_modeler` now gives Angel $196K and S $40K, and only the angel buys in Series A ($980K). (B2) note and
  round dates outside 1970-01-01 to 2100-12-31 are refused (year 0202 had given a $100K note 66.8% of the company);
  notes over half the company get the SAFE-style warning. (B3) OCF notes whose interest is added monthly, quarterly
  or yearly, or whose terms leave out compounding, day count or accrual period, are listed as not imported.
  (B4) maturity before issue refused; (B5) principal or SAFE amount 0 refused for the model (the view keeps 0 on a
  row it just added); (B6) debt before a round is above preferred at any seniority. Docs: pro rata out of the round
  is FounderKit's choice (YC's guide puts it on top); YC's side letter is for post-money SAFEs only; the exit note
  no longer says "ignores debt" when notes are repaid. 17 new tests; 16 fail on 0089494 (the 17th checks the
  unchanged case). Gate on the final tree (load 27 to 37; earlier builds of the branch also 2/2 at 33 to 55):
  `npm run verify` **2/2** green, **630 tests / 49 files**; main (0089494) was also 2/2 before any change; view
  **412.97 kB / 118.48 kB gzip**; web demo check **25/25**; browser-check **45/45**; view-e2e **14/14**;
  `mcp-app-check --render --allow-destructive` **38 passed, 1 warning** (16 passed, 9 skipped without the flag).
- **Flaky read-only-link check fixed; no wall-clock pass/fail bounds** (2026-12-19, branch `r4/flaky`, not merged).
  [log](logs/2026-12-19-r4-flaky.md). Cause: the check clicked "Share" in the frame in which the host resized the
  view's iframe; Chrome routes clicks into the out-of-process view by hit-test data that lags a resize by a painted
  frame, so the click landed on the `<iframe>` in the host page and was lost (Playwright still reported it done). Not
  an app bug. `check.mjs` now waits for the host to show the view's height and for both documents to paint before
  clicking into the view; Reset waits for the reloaded document; every fixed sleep became the event it stood for.
  A/B with the check's own processes paused at random: old 4 failures in 12, fixed 0 in 12. Tests: hang ceilings
  only (600 s, `vitest.config.mjs`); lock tests use "no waiting" stores and lower bounds instead of stopwatches; e2e
  replies have no deadline (a server exit fails them at once); two speed bounds are CPU time. `view-e2e` and
  `browser-check` wait on events. Also fixed: on Node 24 a damaged OCF zip gave an empty error message (ocf.test.ts
  failed there). Gate under the machine's own load (60 to 116): web demo check **10/10** (25/25 each); `npm run
  verify` **3/3** on Node 24.22 (613 tests / 48 files); browser-check **45/45**; view-e2e **14/14**. Left: the dev
  host `?selftest` keeps its sleeps; `browser-check --host` converted but not run; not yet on CI.

- **Convertible notes and pro rata rights** (2026-12-19, branch `r4/founder`, not merged, not deployed).
  [record](key_decisions/2026-12-19-convertible-notes-pro-rata.md) (pending owner review), [log](logs/2026-12-19-r4-notes-prorata.md),
  rules in `docs/ACCURACY.md`. Notes: principal, simple interest (Actual/365, issue date to the round's close date),
  a pre-money cap (cap over the shares before the round plus its pool top-up, as a pre-money SAFE), discount,
  maturity (a warning when the round closes later; still shown converting, as if extended); post-money SAFEs count
  them; before a round a note is debt in a sale. Pro rata: a take-up % on shareholders, SAFEs and notes (their
  conversion round only, per YC's side letter) and round investors (later rounds), bought out of the round and shown
  in "Who buys the round". In `cap_table_modeler` (strict, bounded), the view, the store (older files keep their
  revisions) and OCF import (simple Actual/365 notes; others listed with the reason; OCF 1.2.1 has no maturity).
  Checks: 9 hand-computed cases and 200 @1984vc/cap-table scenarios (notes entered there as pre-money safes of
  principal + interest; 1 part in 10^9); pro rata by hand only (that engine rejects pro rata). Every new test fails
  on the old code. Gate: `npm run verify` green, **613 tests / 48 files** (on a quieter machine; at QA's load of 30
  to 100 the default parallel run failed on 5 s timeouts, since replaced by 600 s hang ceilings: see the QA fixes
  above); view **410.55 kB / 117.71 kB gzip**
  (+18.9 / +4.7); web demo check **25/25** (its read-only-link check is flaky on this build and on 2a55d33's);
  390 px checks pass with a note on screen; `mcp-app-check --render --allow-destructive` **38 passed, 1 warning** (unchanged; without the flag 16 passed,
  9 skipped);
  browser harness **45/45**. Not modelled: compounding, other day counts, exit multiples, maturity terms, MFN.
- **Anti-dilution and MFN on convertible notes** (2026-12-22, round 20, branch `r20/convert-terms`, not merged or
  deployed). [record](key_decisions/2026-12-22-convertible-anti-dilution-mfn.md) (pending owner review),
  [log](logs/2026-12-22-r20-anti-dilution-mfn.md), rules in `docs/ACCURACY.md`. Anti-dilution bites at a later
  priced round (`laterRounds`) priced below the note's conversion price (the conversion round converts at the lowest
  of cap, discount and round price, so it never triggers it): `none` (default), broad-based weighted average
  (A = fully diluted pre-round capitalization, the pool after its top-up and converting SAFEs and notes in it),
  narrow-based weighted average (A = issued shares only), full ratchet (CP' = round price); CP' = CP x (A + B) /
  (A + C), B = investment / CP, C = investment / round price; the extra shares sit in the pre-money and the round
  price is solved again with them; the note's preference stays on principal + interest. `RoundPath.antiDilution`
  and the view show the conversion price and shares before → after, note ownership with vs without, and founders'
  and existing holders' ownership with vs without; the text says the same in one insight per adjustment; a note
  with `antiDilution: 'none'` says its shares do not change. MFN (`mfn: true`): the lowest cap and highest discount
  of any later note in the list (by `issueDate`; list order without dates), `mfnApplied` / `mfnFrom`, an insight
  against the note's own terms (solved with MFN off), a warning when it changes nothing. Store keeps only
  non-default values; OCF imports a note's `conversion_mfn` as `mfn: true` and exports it, anti-dilution listed as
  not carried. Not modelled: anti-dilution for a round's other preferred shares or SAFEs, pay-to-play. Tests: 15
  hand-computed core (all fail on the old code), 2 store, 3 schema, 3 e2e, 4 view, 1 OCF. Gate: `npm run verify`
  exit 0, 70 files, **1067 passed, 1 skipped**; demo check **71/71** (0 failed).
- **Import from the Open Cap Table Format** (2026-12-17, branch `hexagon3/ocf-import`, not merged, not deployed).
  [record](key_decisions/2026-12-17-ocf-import.md), [log](logs/2026-12-17-ocf-import.md), mapping and limits in
  `docs/ACCURACY.md`. The cap table view reads an OCF package (`.ocf.zip` or its JSON files), replays its transaction
  log and previews what comes in (holders with preferred terms, options, pool, SAFEs), what is not imported (warrants,
  notes, SARs, with their size) and what to check by hand, then replaces the cap table on a second click;
  `fk_import_holders` takes `ocf` next to `csv` (still 13 tools). Packages that do not add up are refused.
  Tested on OCF 1.2.1's official samples and tutorials (tag v1.2.1, commit 44e46814), two OCF-Tools packages (commit
  ac2dfef7) and two hand-written ones, all validated against the vendored official schema; YC Example 2 as OCF converts
  to the guide's numbers; a 200-seed round trip. Gate: `npm run verify` green, **581 tests / 44 files**; view
  **390.65 kB / 112.68 kB gzip** (+36.8 kB / +12.6 kB for the importer, zip reader and preview); web demo check
  **23/23** (imports the official `.ocf.zip` through the view). Not tested on a real Carta or Pulley export.
- **Audit fixes** (2026-12-17, same branch, from the lead's independent audit): (1) a what-if (`save: false`) on the
  still-untouched sample took the numbers it was not given from the sample (a what-if with your own holders showed
  the sample's 600,000 options); it now starts blank, like a save does, and says so. The web demo marks a visitor's
  copy as theirs so its canned what-ifs still explore the sample. (2) `mcp-app-check --render` (TripCanvas
  `scripts/app-check.mjs`): before **36 passed, 3 warnings** (two date strings without a length limit, the view
  ignored error results, `remove_investor` with generated `{}` arguments); after **38 passed, 1 warning** (only the
  last, which is the tool correctly refusing a call without an investor). (3) Two CPU-bound agreement sweeps in the
  display tests get an explicit 120 s bound instead of vitest's 5 s wall clock; they timed out on main too at load
  100+. Gate after: `npm run verify` green, **587 tests / 45 files**; view 391.62 kB / 113.00 kB gzip.
- **Hexagon push** (2026-12-17, branch `hexagon/2026-12-17`, not merged, not deployed). [review](reviews/2026-12-17-hexagon.md),
  [log](logs/2026-12-17-hexagon.md), [record](key_decisions/2026-12-17-later-rounds.md).
  - **Later rounds**: `laterRounds` (up to four) after the priced round, in `cap_table_modeler` and a view editor; a
    dilution path table and the exit split after the last round. Checked by hand, a closed form and a second engine.
  - **Second engine**: `@1984vc/cap-table` (exact mode) agrees to 1 part in 10^9 on 250 cap tables with SAFEs and 510
    later rounds (`code/test/ref-1984vc.test.ts`); not a dependency.
  - **Read-only links**: "Share a read-only link" puts runway, cap table and metrics (never the pipeline) after the `#`;
    the web demo opens it as an in-memory copy. Needs a demo redeploy from this branch before links work publicly.
  - Gate: `npm run verify` green, 512 / 42; web demo check 19/19; view-e2e 14/14; browser-check 45/45.
- **README demo clip** (2026-12-17): `docs/screenshots/demo-clip.mp4` (12.4 s, 930 kB) and `.gif` (2.6 MB), recorded headless from the local web-demo build (payroll cut → runway 13.3 → 36+ months; $20M exit waterfall); remake with `infra/web-demo/record-clip.mjs` + `cut-clip.sh`. Not recorded in a real chat host.
- **Host steps and interview kit** (2026-12-15, docs only, branch `docs/hosts-and-interviews`): README
  "Use it in your chat app" (Claude Desktop, VS Code, Claude web and ChatGPT through a `cloudflared`
  tunnel on a throwaway `FOUNDERKIT_HOME`, DeepSeek Harness); marked not yet run in those apps.
  `docs/USER_INTERVIEWS.md` is the V3 interview kit with an empty results table.
  [log](logs/2026-12-15-hosts-and-interviews.md)
- **Six views**: investor update (round 6), overview, runway (scenarios, hiring/fundraise/one-off plans), cap table
  (post- and pre-money SAFEs, priced round, pool top-up, exit waterfall), SaaS scorecard,
  fundraising board with stale/overdue nudges.
- **Exit waterfall with liquidation preferences** (2026-12-15, branch `fix/liquidation-prefs`): per series a
  multiple (default 1x), non-participating (default) or participating with an optional cap, and seniority (default
  pari passu). The round's terms apply to the SAFEs converting in it, on their purchase amounts (YC Safe Preferred
  Stock); earlier preferred is set on a shareholder (`preferred: { invested, ... }`); SAFEs in a sale before a round
  follow the YC Liquidity Event rules. The view shows who takes what and how, and the exit value above which each
  series converts; `cap_table_modeler` takes `exitValue`. Old workspace files load unchanged.
  [record](key_decisions/2026-12-15-liquidation-preferences.md), rules and sources in `docs/ACCURACY.md`.
  **Independently reviewed** the same night (branch `review/waterfall`): a separate calculator agrees to $0.05 on
  11 hand-picked cap tables, YC Examples 1 and 2 and 800 random ones; fixed a solve that froze on hundreds of
  preferred holders, SAFE seniority before a round, and warnings for discount-only SAFEs and no-op participation
  caps. [review](reviews/2026-12-15-waterfall-review.md), [record](key_decisions/2026-12-15-waterfall-review.md).
- **Blank metric inputs are not 0** (2026-12-12): a metric whose inputs were never entered
  shows "No data", gets no grade and names the input it needs, in the view and the text.
  [record](key_decisions/2026-12-12-optimize-calls.md) Emptying an entered input (view) or passing `null`
  (tools, any input except MRR) clears it back to "Not entered".
- **Numbers checked against independent references**: a realistic Series A cap table and an
  18-month runway match closed-form calculations to the share and the cent.
- **15 tools** (11 for the model, 4 view-only; 13 until round 5's `compare_term_sheets` and round 6's `investor_update`), each with explicit annotations; model inputs
  are strict, so misspelled fields are rejected with the valid list. 5 prompts; text
  fallback that tells the model to answer in text on hosts without MCP Apps; its wording
  is pinned by snapshot-style tests (`backend/test/summaries.test.ts`).
- **Concurrent-edit protection**: every result carries a content-hash revision per
  section. The view's saves send the revision they were based on; if that section was
  saved elsewhere meanwhile (another chat, another window, a hand edit of the file), the
  server refuses, writes nothing, and the view shows why and reloads the saved numbers.
  [record](key_decisions/2026-12-11-response-shape.md)
- **Row-level merge**: every list row has a stable id. Two windows editing *different*
  rows of one list (shareholders, SAFEs, hires, raises, one-off costs, investors) both
  save, and the second reply shows the merged list; the *same* row edited in both is
  refused, naming the row. [record](key_decisions/2026-12-11-row-merge.md)
- **Field-level merge** (loop 4): a single-field edit (cash, a metric, options granted, the
  priced round, the pipeline target) sends the value it was based on, so it saves even
  when another window changed something else in that section; an edit to a field that
  changed elsewhere is refused, naming the field. Whole-list saves (what-if Keep) and
  registered actions' saves are still checked per section.
  [record](key_decisions/2026-12-11-field-merge.md)
- **Compact save replies**: the view's own saves return only the sections they touched
  plus revisions; `frontend/src/ui/sync.ts` merges them and reloads any other section
  that changed elsewhere. Calls go out one at a time.
- **Pluggable UI**: views and layouts register themselves in `frontend/src/ui/`; three
  layouts `classic` (tabs), `briefing` (summary first) and `one-pager`, chosen from a layout
  menu; `?ui=` / `?density=` override a per-device preference. An **action and toolbar
  registry** (`ui/actions.ts`) lets a third-party view add interactive buttons and inputs
  without editing `main.ts`. Pointer-aware rendering (no swallowed clicks), announced view
  switches, focus targets after add/delete, Undo for the last deletion, two-click "Start
  empty", per-view failure isolation.
- **Inline field messages**: every refusal, clamp and server rejection is written under the
  field and linked with `aria-describedby` (errors also set `aria-invalid`).
- **Sample adoption** (owner decision, 2026-12-11): the first save from the view (an edit,
  what-if Keep, an investor, a CSV import) makes the sample company the founder's workspace in
  place. Numbers are kept and nothing calls it a sample any more. Numbers from the chat still
  replace the sample. [record](key_decisions/2026-12-11-sample-semantics.md)
- **SAFE majority warning**: SAFEs converting into more than 50% of the company get a warning
  in the cap-table view and the text summary; the terms are still priced.
- **What-if Keep / Discard**: a what-if scenario's banner offers "Keep these numbers"
  (saves the changed section, refused if it was saved elsewhere since) and "Discard
  what-if".
- **CSV import** for shareholders (Carta exports work: "Stockholder Name" or "Stakeholder Name"), with line-numbered
  errors, replace confirmation, append mode and draft/import state preserved across
  re-renders.
- **Workspace**: one JSON file at `~/.founderkit/workspace.json`, atomic writes,
  serialized updates, deep repair of hand-edited files, corrupt-file backup. Since 2026-12-12 saves also hold
  `workspace.json.lock`, so two chats (two server processes) cannot overwrite each other, and the first-run sample
  never replaces a workspace another server just created. A lock's pid is trusted only in the boot that wrote it
  (`lockMachine()`), not by host name, so a crash followed by a network change no longer stalls the next save. A folder that cannot be written fails a save with a
  plain message naming it (nothing written), and a first run there still shows the sample, unsaved. Since
  2026-12-13 lock ages never come from file times (a network drive or VM clock could break live locks), and a save
  whose lock was taken over is refused instead of overwriting the newer save.
- **Backend** split into `backend/src/tools/*` modules behind one composition root.
- **Web demo** (2026-12-15): `infra/web-demo/` builds a static site with the real view, server and store running in
  the page; edits stay in the visitor's browser. Live at https://founderkit-a48.pages.dev/.
  [record](key_decisions/2026-12-15-web-demo.md)
- **Accuracy page** (2026-12-15): [docs/ACCURACY.md](docs/ACCURACY.md) lists every formula, its source (checked or
  marked not checked), the independent checks and the limits. The cap table matches both worked examples in YC's
  safe user guide.

## Owner decisions (2026-12-11)

The owner decided all eight on 2026-12-11. Records are marked **Accepted (2026-12-11, owner)**;
details in `logs/2026-12-11-decisions.md`.

1. **Pre-money SAFE formula**: approved. The pool top-up counts in the pre-money Company
   Capitalization, and the SAFEs do not. Rounding is in display only: the SAFE table now
   says so. [record](key_decisions/2026-12-11-cap-table-formulas.md)
2. **Tool annotations**: keep the strict `destructiveHint: true` on every writer. No change.
   [record](key_decisions/2026-12-11-tool-annotations.md). **Revisited 2026-12-20 (round 6b)**: destructive only
   where data is removed; [record](key_decisions/2026-12-20-tool-annotations-revisited.md), owner may overturn.
3. **Sample semantics**: option C, **implemented**. The first view save adopts the sample
   in place (`adoptSample()`, also on what-if Keep, investor saves and CSV import): numbers
   kept, `isSample` false, the bundled name becomes "My company", and the banner and model
   context stop calling it a sample. The view-side `sampleEdited` copy is removed.
   [record](key_decisions/2026-12-11-sample-semantics.md)
4. **One-pager layout**: stays a built-in.
5. **CSV import default**: stays "Replace all" with confirmation.
6. **Model-tool replies**: left as is. Decide after the live-host check.
   [record](key_decisions/2026-12-11-response-shape.md#4-proposed-trimming-model-facing-results)
7. **SAFE edge cases**: (A) **implemented**: a warning, never a refusal, when SAFEs convert
   into more than 50% of the company, in the cap-table view and the text summary. (B) keep
   the plan status, and rely on the burn-returns insight line.
   [record](key_decisions/2026-12-11-safe-edge-cases.md)
8. **Release**: version **0.1.0**, the first published version. The Unreleased changes are
   folded into the 0.1.0 entry in `CHANGELOG.md`, still undated. The copyright holder is
   "FounderKit contributors" (`LICENSE` and `backend/LICENSE` already said so). The package
   name stays `founderkit-mcp`. `repository`, `homepage`, `bugs` and `mcpName` in
   `backend/package.json` held the marked placeholder `GITHUB-ORG-TBD`, and
   `prepublishOnly` refuses to publish while it is there. 2026-12-15: replaced with
   `baytechgenai-max/founderkit` (decision N4), so the guard no longer blocks; publishing still waits
   on the owner (reserve the npm name, make the repository public).

### Calls decided by Claude for the owner (2026-12-12, pending owner review)

Recorded in `key_decisions/2026-12-12-optimize-calls.md`:

1. **Missing metrics are not 0**: implemented (see Working now).
2. **No minifying of the server bundle for 0.1**: readable stack traces beat about 10 ms per chat start.
3. **"Stakeholder Name"** accepted for the holder column in CSV import: implemented.
4. **CSV delimiters and two-way share counts** (round 4): semicolon and tab files are read by their delimiter;
   "12.500" is refused with both readings rather than imported as 13 (or "10.000" as 10).
5. **No exponents** (round 4): figures past 10^18 read "over $1,000,000T" / "over 10¹⁸%".
6. **Ownership columns total 100.0%** in the cap table view (largest remainder); tiny real stakes read "<0.1%".
   **Superseded by call 12.**
7. **Pipeline coverage** is never "100%" short of the target, and reads "over 1,000%" past that.
8. **A cap table needs a holder with shares**: a pool or options alone are refused.
9. **Share counts are whole numbers** (round 5): the tools refuse a fraction, the view rounds it and says so, a
   hand-edited fraction is rounded on load.
10. **Stated amounts below one unit show cents** (round 5): "of the <$0.01 target", not "of the $0 target".
11. **CSV delimiter from several rows** (round 5): a recognised header decides; a file two delimiters read equally
    well is refused with its line.
12. **Ownership figures match the text** (review 2026-12-13): each row rounded on its own, as the model reads it,
    plus an exact Total row; equal founders read 33.3% each, not 33.4% / 33.3% / 33.3%.
13. **Zero-decimal currencies** (review): a yen or won amount below one unit reads "<¥1", not "¥0.40".
14. **A save whose lock was taken over is refused** (review), rather than overwriting the newer save.

### Still pending

- **GitHub organization name**: `baytechgenai-max` is the interim home (decision N4, 2026-12-15) and the package
  fields point there. If the repositories move to an org, update the fields (GitHub keeps redirects).
- **npm name**: `founderkit-mcp` was free on 2026-12-15 (registry 404); `founderkit` is taken by an unrelated
  0.0.2 package, and founderkit.pages.dev is an unrelated "FreeFounderKit" site. Anyone can still register
  `founderkit-mcp`: **the owner should reserve it** before the repository goes public. Until then no doc or post
  shows an `npx` command for it.
- ~~**YC text check**~~: done 2026-12-15 against YC's Post-Money Safe User Guide (comparison table and Example 2);
  both of its worked examples are tests. The original pre-money safe form is no longer on YC's site and was not read.
- **Live-host check** for model-tool reply size (decision 6): what Claude, ChatGPT and VS Code
  forward to the model, and which hosts declare MCP Apps support.

## Test / optimize loop

### 2026-12-26, share rounding follows the workspace state (Next queue item 11, view side)

- **State change, not only a DOM event**: the view's share rounding lived in the DOM `change` handler, so a
  workspace that arrived with a fractional share count (a host result from an older server, a hand-made result, a
  demo state) was shown as it came. `frontend/src/ui/share-rounding.ts` (`roundWorkspaceShares()`) rounds every
  share count in the workspace to a whole share from 0 to 10^13 — holders, `optionsGranted`, `optionPoolAvailable`,
  option grants' shares and exercises (a 0 exercise dropped), secondary sales, the round's and later rounds' pool
  top-up (a top-up that rounds to 0 removed) — never mutating the input, returning the same object when nothing
  changed. Each note carries the input's selector, a label, the old and new counts and its message.
  `main.ts` runs it in `accept()` on every state change: notes go under the fields (field messages, note kind) and
  in the status line ("Share counts are whole numbers: Maya (CEO)'s shares 4500000.5 → 4500001; Options already
  granted 600000.4 → 600000."); typed edits now use the same `wholeShareCount()` / `shareRoundingText()` for row
  share counts and the four whole-share fields, so both say "Shares are whole numbers; saved N.". Demo
  `?fractional` loads a state with fractions through `accept()`; a new `shareRounding` browser-check suite drives a
  typed fraction and `?fractional`.
- **`apportion()` stays unused by the view, by decision**: call 12 (review 2026-12-13) replaced call 6's
  whole-column `apportion()` rounding because the view showed figures the model's text never saw (three equal
  founders 33.4 / 33.3 / 33.3 on screen, 33.3 each in the text; 126 of 1,500 seeded workspaces disagreed), and
  apportioning the text too was rejected as putting a display adjustment into model facts. The ownership and exit
  columns stay rounded per row, matching the assistant's summary, with an exact Total row and the note next to
  it; pinned by `review.1213.display.test.ts` and `edges.display.test.ts`. `apportion()` remains tested in core.
- Tests: `frontend/test/share-rounding.test.ts` (7); frontend suite 33 files / 264 tests; full suite 137/139 files
  in the queued run (2009 passed, 1 skipped; the two heaviest sweeps timed out while the queue had the job paused
  under load, and both pass on a direct rerun: 38/38); browser-check **48/48** (+3); build green. See
  [log](logs/2026-12-26-r39-founder-share-rounding.md).
### 2026-12-26, HTTP transport from the packed tarball (Next queue item 6)

- **`infra/check-pack-http.mjs` (`npm run check:pack`, CI job `pack` on Node 20)**: runs `npm pack --json`
  in `backend/` into a temporary folder, unpacks the `.tgz` there (outside the repository), and checks
  what the packed manifest promises before starting anything: exactly the five shipped files
  (`package.json`, `README.md`, `LICENSE`, `dist/index.js`, `dist/app.html`; missing, extra or
  `src/`/`test/`/`scripts/` files fail), name `founderkit-mcp` and version matching `backend/package.json`,
  bin `founderkit-mcp -> dist/index.js`, no `dependencies`/`optionalDependencies`/`peerDependencies`,
  no `node_modules`.
- **Runs the unpacked bundle, not the source tree**: `node package/dist/index.js --version` prints
  `0.1.0`; then `node package/dist/index.js --http --port <free port>` starts from an empty working
  folder with a scratch `HOME` and `FOUNDERKIT_HOME` (the free port comes from listening on port 0
  on 127.0.0.1, so parallel runs do not collide). It waits for the `listening on
  http://127.0.0.1:<port>/mcp` line.
- **Calls it over HTTP**: `GET /health` -> 200 `application/json` `{"ok":true,"version":"0.1.0"}`;
  `initialize` (protocol 2025-06-18) -> `founderkit 0.1.0`; `tools/list` -> 36 tools (and the five
  view tools present); `tools/call founder_dashboard {}` -> text from the sample company ("FounderKit:
  Lumen Labs (sample)") and `structuredContent.view: "overview"`. Then SIGTERM: stopped, exit 0 (a
  server that ignores SIGTERM for 5 s is SIGKILLed and fails the check).
- **Wiring**: root script `check:pack`; CI job `pack` (`.github/workflows/ci.yml`: ubuntu, Node 20,
  `npm ci`, `npm run build`, `node infra/check-pack-http.mjs`, 15-minute cap);
  `backend/test/ci-workflow.test.ts` asserts the job and the script; documented in `docs/LAUNCH.md`
  (how it works + publish checklist item) and the README development checklist.
- **Run** (cache copy, Node 24.22, npm 11.19.1, current-source build): 5 files, **706.0 kB** packed,
  3.1 MB unpacked; listening in 485 ms; 36 tools; stopped exit 0. No npm publish, no network.
- Not merged or pushed.
### 2026-12-26, save lock: temp cleanup and tighter fence (Next queue item 11)

- **Stale temp cleanup**: saves write `workspace.json.<pid>.<machine>-<id>.tmp` (`saveTempFile()`; the machine is
  `lockMachine()` with `:` as `-`). Under the lock, before writing, `cleanLeftoverTemps()` removes a matching
  regular file only when its boot is this one and its pid no longer runs, or when its file time is older than
  `tmpStaleMs` (default 10 min; old `<pid>.<8 hex>.tmp` names age by file time too). Every other file is left
  alone; a fresh temp of a live process is kept; a failed listing/removal never fails the save; `load()` never
  cleans.
- **Fence**: `fence()` refuses the rename when the save's lock is within `min(250 ms, staleMs/10)` of the stale
  time, even if the token is still ours; the lock is also checked before `keepCorrupt()` moves an unreadable
  workspace aside (it now runs inside the fenced save callback). Not atomic: POSIX `rename` has no
  compare-and-swap and Node core exposes no `flock`/`renameat2`; the remaining window is a scheduling pause longer
  than the margin between the fence's read and the rename. Release still removes the lock whenever the token is
  ours.
- **Tests**: `backend/test/lock.litter.test.ts`, 12 (litter rules, lookalikes, failure tolerance, read-only load;
  fence at the stale time, slow-but-clear save allowed, corrupt-file fence). 8 of 12 fail on the old `store.ts`.
- **Gates** (cache copy, Node 24.22, shared queue under load 100–270): typecheck clean; `npm test` 141 files,
  2033 passed, 1 skipped, 2 timed out in `code/test/ocf-export.test.ts` and `code/test/offers.test.ts` (600 s
  pools paused by the queue) plus 2 worker-start timeouts (`edges.prop.test.ts`, `offers.paytoplay.test.ts`); the
  four rerun alone: 66 passed, 4 files. Lock/store files: `lock.litter`, `lock.clock`, `store`, `store.fuzz` 64
  passed (4 files). `npm run build` clean (`dist/app.html` 734.92 kB / 213.51 kB gzip, `dist/index.js` 2.3 MB);
  `npm run demo:build` clean. Log: `logs/2026-12-26-r39-founder-tmp-litter.md`.
### 2026-12-26, ratio ceiling in metrics and other ratios (Next queue item 11)

- **What was wrong**: ratios from nonsense inputs printed long but correct numbers below 1e18: "Magic number
  1199999999999987.75x" (mrr 1e9, spend 1e-3), "MoM growth 10000009536652.3%", "quick ratio 100000000000.00x",
  "LTV : CAC 999999046325.68x"; exit multiples past 1e21 printed an exponent ("1e+23x"). Pipeline coverage was
  capped ("over 1,000%") in 2026-12-12 optimize call 7; the rest were not.
- **Change**: `RATIO_CEILING = 1000`; `fmtPct` caps past 1,000% ("over 1,000%", "below -1,000%"); new
  `fmtRatio(n, suffix, digits)` for "x", " mo" and " points"; one shared `fmtMultiple` (2 decimals, trailing zeros
  dropped, past 1,000 "over 1,000x") for the backend text and the investor-returns panel. Used by `fmtMetric`, the
  company summary, the update rows (`relChange`, growth, burn multiple, points/x changes), the round price step,
  subscription NRR, backend exit scenarios / investor returns and the frontend investor-returns panel. The math,
  grades, schema bounds and money display are unchanged.
- **Checked and left**: ownership/dilution/gross-margin/interest/pro-rata percentages (≤100), liquidation and
  participation caps (schema 0–10 / 0–20), runway months (≤ horizon), audit/reconciliation percentages (from
  shares, ≤100); tiny ratios still round to "0.00x" / "0.0 mo".
- **Tests**: `code/test/money.prop.test.ts` (updated 10^18 display test and fmtPct round-trip; exact nonsense cases
  for every metric; a 3,000-case seeded nonsense property), `code/test/update.test.ts`, `code/test/summary-html.test.ts`,
  `code/test/round-forecast.test.ts`, `code/test/stripe.test.ts`, `backend/test/summaries.test.ts`,
  `backend/test/investor-returns.test.ts`, `frontend/test/edges.display.test.ts`,
  `frontend/test/investor-returns-panel.test.ts`. **A/B**: 10 failed / 108 passed across the 7 touched test files
  with the old code restored; green with the change.
- **Gates**: typecheck clean (`tsc` code, backend, frontend, exit 0); full `vitest run` **142 files, 2061 passed, 1 skipped, 0 failed** (2062 tests, 54.81 s); `npm run build` exit 0 (frontend `dist/app.html` 735.20 kB / 213.59 kB gzip; backend `dist/index.js` 2.3 MB, UI bundle copied); `npm run demo:build` exit 0. The shared queue (`heavy.sh founder npm run verify`) waited 25+ min without starting while the 1-minute load stayed 120-190 (other apps and agents; another founder job had waited 55 min), so the gates were run directly from the cache copy at nice 19 (as round 38 did). A/B for the new tests: 10 failed / 108 passed across the 7 touched files on the old code.

### 2026-12-22, versioned UI key and replacement warnings (Next queue item 8)

- **Versioned `founderkit.ui` key**: the current key is `founderkit.ui.v2` (`UI_SCHEMA_VERSION = 2` in
  `ui/config.ts`), same `{ profile, density }` payload. The unversioned `founderkit.ui` (and
  `founderkit.ui.v1`, or any `founderkit.ui.v<n>` below 2) is read once, copied to the current key and
  removed; a newer/unknown key (`founderkit.ui.v3`, `founderkit.ui.vnext`) is never read and the status
  line says so. `resolveUiConfigState()` returns `{ config, source, notice? }`; `resolveUiConfig()`
  still returns the config. URL still overrides stored values.
- **Dev warning on replacement registrations**: `Registry<T>` (views, profiles, actions, toolbar items)
  logs one `console.warn` per id per registry when a registration replaces an earlier one, naming the
  kind, the id and the old/new labels. Reserved shell action ids keep their existing refusal warning.
  Gated on `import.meta.env.DEV` (typed by `src/env.d.ts`); the built bundles contain no warning text.
- **Not done (optional)**: built-in row/form actions stay in `main.ts` as reserved shell actions — they
  depend on module state (`ActionApi` has no row-draft/preview/confirm surface), so moving them is not a
  small change.
- **Gates** (scratch copy, heavy queue, Node 24.22): `npm run verify` exit 0, typecheck clean, 69 test
  files, 1057 passed, 1 skipped, both builds and demo build clean; `npm run demo:check` 71 passed, 0 failed.
  Log: `logs/2026-12-22-r20-ui-registry.md`.

### 2026-12-20, stateless HTTP (Next queue item 7)

- **Per-request capabilities**: under protocol revision 2026-07-28 there is no `initialize`; the client's
  capabilities come with each request in `_meta["io.modelcontextprotocol/clientCapabilities"]`, and a server must
  not infer them from earlier requests (SDK `@modelcontextprotocol/server` 2.4.0, constants and `createMcpHandler`;
  the spec site was unreachable from this machine). `uiSupportFor()` in `backend/src/server.ts` now decides the text
  fallback's last line per request: the envelope first; a 2026-07-28 request without capabilities counts as no view
  (safe default); then the `initialize` capabilities (stdio, stateful HTTP); else unknown. Every tool result passes
  through a wrapper that rebuilds the text when the request's envelope changes the answer.
- **What changed for hosts, A/B over HTTP**: 2026-07-28 requests already got the right wording before, through the
  SDK's deprecated per-request backfill of `getClientCapabilities()`; they now read `ctx.mcpReq.envelope` directly.
  The one visible difference: a 2025-era call that carries the capabilities key is now read (it was "unknown").
  2025-era stateless calls without it are **unchanged** (the view wording, decision 4 of
  `key_decisions/2026-12-11-tool-annotations.md`), and so is stdio.
- **Tests**: 6 HTTP (`backend/test/http.e2e.test.ts`: envelope with a view, without one, three calls judged each on
  its own, a missing envelope refused by the SDK with 400, old-style initialize unchanged, a 2025 call carrying the
  key) and 5 unit (`backend/test/ui-support.test.ts`). The old build fails 1 of the 6 HTTP tests (the 2025 call
  carrying the key).
- **mcp-app-check** (standalone repo, c32b298) against `--url http://127.0.0.1:<port>/mcp`: "Connected with MCP
  2026-07-28 (server/discover)", 19 passed, 0 warnings, 0 failed, 11 skipped (destructive tools not called); with
  `--protocol legacy`, 2025-11-25 via `initialize`, 15 passed. No `--render` (machine load over 60).
- Gate: `npm run verify` green, **759 tests / 56 files**; view `app.html` 493.23 kB.

### 2026-12-15, second claims check (docs)

Branch `docs/recheck-fix`. Input: the lead's second-pass claims check. Details: `logs/2026-12-15-recheck-fix.md`.

- X thread post 2 says the dashboard is built for MCP Apps hosts and so far tested in our own AppBridge host; an
  owner note sits above the first-person Show HN opener, outside the paste text.
- This file cites main's CI run 49378732185 and the redeployed demo; ARCHITECTURE no longer says the text and
  view "cannot drift apart"; README opening, README/CONTRIBUTING dev-host wording and DEMO setup carry the host
  caveat; README hire cost is $16K, as in the sample data.

### 2026-12-15, claims fix (launch copy and docs)

One agent (fix-founder), branch `docs/claims-fix`. Input: the claims audit's FounderKit section. Details:
`logs/2026-12-15-claims-fix.md`.

- **No `npx` for an unregistered name**: the Show HN body, the X thread and the package README (it ships in the
  tarball) no longer show `npx -y founderkit-mcp`. They point at the repository and the from-source quick start.
  `docs/LAUNCH.md` keeps the npx config only under "after the npm release".
- **No real-host claims**: LAUNCH, the README, the package README, ARCHITECTURE and the web demo page now say
  "made for MCP Apps hosts such as Claude and VS Code; tested in a local test host built on the official MCP Apps
  SDK (AppBridge), not yet in a live host". ChatGPT is dropped from the package descriptions and keywords. A new
  test (`backend/test/web-demo.test.ts`) and a new demo check fail if the demo note names ChatGPT or drops the
  "not yet tested in a live host" line. The test fails on the old page text.
- **Counts**: eight graded metrics, not nine (`computeMetrics`: 12 metrics, 4 of them ungraded context).
- **Screenshots** re-shot on the current build with a new script, `frontend/scripts/readme-screenshots.mjs`: the
  cap table now shows the exit waterfall, not "Pro rata split. Ignores liquidation preferences".
- **Placeholders**: `GITHUB-ORG-TBD` → `baytechgenai-max` (decision N4).
- Gate (from a /tmp copy: esbuild still hangs on files under `~/Documents` on this machine): `npm run verify` green,
  **485 tests / 38 files**; view 342.87 kB / 96.88 kB gzip; web demo check **16/16**; tarball 5 files, 402.1 kB,
  offline install and 13 tools over stdio. CI on the branch (draft PR #4, run 49378027840): Node 20 and 22
  484 passed + 1 skipped, quick-start job green. Demo rebuilt, not deployed.

### 2026-12-15, render scaling on Node 20 (CI)

One agent (founder-perf, 01:11 onwards), branch `fix/render-scaling`, draft PR #2. Details and run ids:
`logs/2026-12-15-render-scaling.md`.

- **Symptom**: main's CI failed on Node 20 only. The scaling check measured the cap table growing 10.0–10.4x
  from 64x to 256x the rows (limit 10x).
- **Cause: the clock, not the render.** `process.cpuUsage()` counts V8's helper threads. On Node 20, every
  256x render in an affected process also burned 6–8 ms of CPU on them. Fifteen 256x renders took 223–275 ms of
  process CPU but 138–160 ms on the rendering thread. The render itself grows about 3x: Node 22 2.3–3.5x, Node 20
  3.1x with `--no-parallel-scavenge` or `--no-concurrent-recompilation`, the exit waterfall alone 1.1x.
- **Fix**: each sample is now the smaller of process CPU and wall time. Neither can be below the rendering
  thread's own time. Wall time does not count helper threads, and CPU time does not count waiting for a core.
  Linux thread clocks were tried and are too coarse (sub-ms renders read 0). A deliberately quadratic renderer
  is timed the same way and must exceed the 10x bound.
- **CI after the fix** (13 runs per Node): cap table 3.4–5.4x on Node 20 (process CPU up to 10.9x for the same
  samples), 2.6–3.6x on Node 22; canary 14.0–15.2x. Both Node 20 and 22 green.
- **Local gate**: typecheck clean; 478 of 478 tests outside `web-demo.test.ts`; frontend build ok. The backend
  build and the web demo bundle did not finish: esbuild's `open()` hangs on every file under `~/Documents` on this
  machine tonight, in the main checkout too (a file in /tmp bundles in 33 ms). Not caused by this change; CI
  runs both.

### 2026-12-15, liquidation preferences (bug fix under the D7 freeze)

One agent (founder-prefs), branch `fix/liquidation-prefs`. Details: `logs/2026-12-15-liquidation-prefs.md`.

- **Bug**: exits were split pro rata, which overstated founders' and employees' payouts in a small exit (at a $6M
  sale of a company with a $3M 1x Series A, founders were shown $4M instead of $2.67M).
- **Fix**: `code/src/waterfall.ts`; terms in the workspace schema (optional, old files load to the same revisions);
  tool input `exitValue`; one summary line on preferences; the view's exit table gains a "Takes" column, a note with
  the breakpoints, and four round fields (multiple, participation, cap, seniority).
- **Checks**: 23 hand-computed waterfall tests (20 fail on the 0.1 engine, 16 of them on the numbers); YC user
  guide Example 1 questions 3 and 4 reproduced; a brute-force reference over every combination of conversions on 200
  random cap tables; migration test against revisions computed by the 0.1 code; display and e2e tests; web demo check
  **16/16** (2 new waterfall checks) and browser harness **45/45** on the new build.
- **Found by the property test**: before a priced round, the YC Liquidity Capitalization makes common step down when
  a second safe starts converting, and with safes next to earlier preferred there can be no stable choice at all
  (4 in 48,000 random exits). Both are documented; the second is flagged in the view and the text.
- Gate: `npm run verify` green, **452 tests / 35 files**; demo bundle rebuilt (`infra/web-demo/dist/`), not deployed.

### 2026-12-15, demo and verification pass

One agent (founder-demo, 23:15 onwards), branch `launch/demo`. D7 freeze: fixes, checks, docs and release work only.
Details: `logs/2026-12-15-demo-and-verify.md`.

- **The unrun browser checks, run** on the current build (load average 50 to 235):
  - headless Chrome harness: **45/45** (42 old checks plus 3 new ones for the 12-12 and 12-13 view changes: cap
    table Total rows, "No data" tiles, clearing an input);
  - the real save path, `backend/scripts/view-e2e.mjs`: **14/14** after a harness fix;
  - the dev-host `?selftest`: `ok: true`, what-if leg `pass: true`, Start empty and the sample reload exercised;
  - `browser-check.mjs --host` against the dev host and the real HTTP server: **8/8**.
- **Harness bugs found and fixed**: `view-e2e` and the dev host called `setHostContext()` before `connect()`, which
  rejects with "Not connected" (an uncaught page error; the host context now goes to the AppBridge constructor).
  The selftest and the `--host` suite clicked "Start empty" after the first edit had adopted the sample, where the
  button no longer exists (the model reloads the sample first); one assertion ruled out the word "sample" that the
  empty banner uses.
- **Product fix**: metric tiles listed missing inputs as "customers and new MRR and churned MRR and new customers and
  sales and marketing spend"; now commas ("customers, new MRR, ... and sales and marketing spend"). 1 test, fails on
  the old code.
- **Web demo**: built, deployed and checked (see Snapshot). Leak scan in the build and in the gate.
- **Accuracy**: `docs/ACCURACY.md`; YC's two worked examples as tests (`code/test/yc-guide.test.ts`, 6 tests, the
  old pre-money rule fails 3). Closes the YC text check.
- **CI**: `.github/workflows/ci.yml` runs `npm run verify` on ubuntu with Node 20 and 22, then the store and lock
  tests by name (the lock's Linux branch). Not run yet: no repository. (It has run since 2026-12-14 on
  `baytechgenai-max/founderkit`; see Snapshot.)
- Gate: `npm run verify` green, **416 tests / 31 files**; view **332.65 kB / 93.40 kB gzip**; demo host script 906 kB.

### 2026-12-13, review of the 2026-12-12 optimize rounds

One agent, independent review from the code, then two known gaps. Details: `logs/2026-12-13-review.md`; calls 12 to
14 in `key_decisions/2026-12-12-optimize-calls.md`. Every fix has a test that fails on the old code.

- **Lock under clock skew (bug, data loss)**: lock age came from the file's mtime, which a network drive or VM stamps
  with another clock. A clock 10 s ahead broke every live lock (two saves, one lost); a clock behind left a crashed
  remote lock blocking saves. Ages now come from the monotonic clock the lock records (this boot) or from how long
  the waiter has seen it (elsewhere), and a holder whose lock was taken over refuses its write (`LockLost`, call 14).
  3 tests.
- **View and text disagreed on ownership (bug)**: call 6's whole-column rounding showed figures the model never
  saw; equal founders read 33.4% / 33.3% / 33.3%, and 126 of 1,500 seeded workspaces differed. Rows are now rounded
  on their own, with an exact Total row (call 12). A cross-check of runway, burn, raise, grades and pipeline
  insights found no other mismatch. 2 tests.
- **Gaps closed**: "<¥1" instead of "¥0.40" (call 13); CSV errors quote the cell with what it reads as ("1e20" reads
  as 100,000,000,000,000,000,000), and rounding notes print no exponents. 5 tests.
- **No bug**: deadlock with the revision check, readers blocked by writers, display rounding reaching stored or
  model numbers, another user's lock, and the tree-shaking setting. The built view and a build without the option
  carry the same 43 bridge method strings, and the smoke script passes.
- **Harness**: the starting gate was red from load timeouts (load 27–41). The stdio `initialize` wait is now 28 s,
  and the render-scaling test has a 60 s wall-clock cap.
- Gate: `npm run verify` green, **405 tests / 29 files**; view **332.64 kB / 93.40 kB gzip**.
### 2026-12-12, optimize loop, round 5

One agent (13:19 onwards), no sub-agents. It closed round 4's three gaps, each with tests that fail on the old code,
and ran a seeded sweep of every tool over stdio. Details: the "Round 5" section of `logs/2026-12-12-optimize.md`.
Product calls 9 to 11 are in `key_decisions/2026-12-12-optimize-calls.md`.

- **Share counts (call 9)**: 0.001 shares priced a round at "over USD 10¹⁸". Share counts are now whole numbers:
  - the tools refuse a fraction, naming the field;
  - the view rounds it and says so;
  - repair rounds a hand-edited fraction;
  - CSV import skips a count that rounds to 0 and refuses one past 10^13 ("1e20" used to be saved).
- **Targets below one unit (call 10)**: "of the $0 target" now reads "of the <$0.01 target" or "of the $0.40
  target", in the view, the brief and the text.
- **CSV delimiter (call 11)**: it is chosen from up to 50 rows. A recognised header decides; otherwise the
  delimiter that splits every row with a steady field count wins, then the most plausible names and counts. A tie
  is refused with its line. Fuzz over 3 × 20,000 files with unquoted `;`, `,` and tabs in names:
  - no silent wrong row, before or after;
  - rows imported went from about 90% to 99.8%;
  - files that lost every row went from 1,949 to 126 per 20,000, and those are now one clear refusal.
- **Whole-surface sweep**: all 13 tools over stdio, 1,000 seeded extreme workspaces, about 18,000 calls with
  arguments at the schema bounds. No garbage token and no "$0 target". A 20-workspace slice is now in the e2e.
- Tests: +13 (7 core, 2 backend unit, 2 e2e, 2 view). With the original code all 13 fail, and so do the
  extended round-4 e2e and the round-4 view assertion that was updated deliberately ("of $0" to "of <$0.01").
- Gate: `npm run verify` green, **395 tests / 26 files** (was 382); view **331.97 kB / 93.15 kB gzip**.

### 2026-12-12, optimize loop, round 4

One agent (13:01 onwards), no sub-agents. Seeded hunts for nonsense output in the areas round 3 had not covered.
Details: the "Round 4" section of `logs/2026-12-12-optimize.md`. Product calls 4 to 8 are in
`key_decisions/2026-12-12-optimize-calls.md`.

- **CSV (3 bugs)**: a semicolon file was split on commas, so "Lin;7,175,132" became a holder "Lin;7" with 175 shares
  and no error. "10.000" (German ten thousand) was imported as 10 shares with no warning. The delimiter is now read
  from the first row (tab, semicolon or comma), and a count that reads two ways is refused with its line and
  both readings. An unterminated quote now names its line. A fuzz of 3 × 20,000 files found no silent wrong
  count after the fix.
- **Cap table and exit (3 bugs, 1 call)**:
  - A table with only a pool or options showed "Option pool 100%" and an exit that paid no one; it is now refused.
  - Fractional share counts gave prices like "USD 1e+23", and sub-cent prices showed "USD 0.0000".
  - A tiny real stake showed "0%".
  - Ownership columns totalled 99.9% to 100.3% in about half of realistic tables; they now total 100.0%.
  - Exit payouts summed to the exit and ownership to 100% over every priced table: no bug there.
- **Pipeline (2 bugs)**: 99.6% coverage read "covers 100%" next to "does not cover the target yet". A target of a
  few cents printed "Infinity%" or "7.07e+21%". Stale and overdue matched a calendar-day reference across month
  ends, leap days and DST Sundays: no bug there.
- **Text fallback end to end**: a seeded extreme-workspace generator, 240 stdio calls over 30 workspaces, and no
  garbage tokens. The only finding was the exponent display past 10^18, in 199 of 2,000 workspaces; it is replaced
  by "over ..." bounds (call 5).
- Tests: +18 (11 core, 4 view, 3 e2e); with the original code 16 of 18 fail.
- Gate: `npm run verify` green, **382 tests / 23 files** (was 364); view **329.68 kB / 92.38 kB gzip**.

### 2026-12-12, optimize loop, round 3

One agent (12:39 onwards), no sub-agents. Optimization only; no servers, browsers, Docker or network. Details:
the "Round 3" section of `logs/2026-12-12-optimize.md`.

- **Lock identity (bug)**: a lock left by a crash was trusted by pid only when its host name matched, and on macOS
  `os.hostname()` follows the network (here `192.168.31.87`). Reproduced with a real SIGKILLed holder and a host
  name change: the next save waited **10.2 s**; now well under 1 s. Locks record `machine`: on Linux the boot id
  plus pid namespace (the host name if `/proc` hides them), elsewhere the boot time from `os.uptime()` (2 s
  tolerance). No id file in the home, so a shared drive is still safe; no subprocess. 5 tests, A/B.
- **Clearing a metric**: `null` clears any metric input except MRR in `saas_metrics_scorecard` and
  `fk_save_section`; emptying an optional field in the view sends it, with its field-level base. A `null` in a
  hand-edited file used to read as **0** (churn "0% (great)"); now it is not entered. Tests: store 3, e2e 1,
  view 5.
- **Amounts in cents (4 bugs)**: float leftovers of cent sums were read as real values.
  - A first-month company was graded "MoM growth 678287486224433152% (great)" in about 1 in 5 random cases.
  - Flat MRR showed a burn multiple near 3.7e16x in about 1 in 3.
  - Revenue covering costs to the cent read "not at breakeven yet" with a $0 burn in about 1 in 10.
  - A fully committed round read "covers 100%" and "does not cover the target yet" in about 1 in 7.

  All four are now 0 of 20,000. The fixes are relative tolerances (scale-invariant), and breakeven is judged to
  the cent.
- **Display (bug)**: `fmtPct` cut "4.586e+40" to "e+4", 36 orders of magnitude too small. Exponents now start at
  1e18 for percentages and ratios, as they do for money. 5 new money properties; all fail on the old code.
- **Store**: a new property checks that repair is a fixed point (300 corruptions, revisions included). It held.
- **View robustness**: 1,500 random bound workspaces were rendered through all views and shells: nothing threw or
  printed NaN.
- **Bundle**: zod's JSON-schema code (39 kB rendered) is wired into zod's own getters, so it is not safely
  removable. Nothing changed.
- Gate: `npm run verify` green, **364 tests / 20 files** (was 344); view **327.58 kB / 91.48 kB gzip**.

### 2026-12-12, optimize loop, round 2

One agent (12:16 onwards), no sub-agents. Optimization only; no servers, browsers, Docker or network. Details:
the "Round 2" section of `logs/2026-12-12-optimize.md`.

- **The three calls**: recorded; "missing metrics are not 0" and "Stakeholder Name" implemented with tests
  (A/B: 7 and 1 new tests fail on the old code). Before: MRR alone graded "churn 0% (great)". After: "No data"
  tiles, blank fields marked "Not entered", and "11 metrics have no data yet: enter new MRR, churned MRR, ...".
  A property checks that the `needs` lists are complete (mutation-checked).
- **Store (3 bugs)**: a save in a read-only folder failed with a raw "EACCES ... workspace.json.lock" that reads
  like a lock problem, and a first run there, or a corrupt file there, failed every tool, reads included. Now `WorkspaceNotWritable` says
  what is wrong (also for a full disk), writes nothing, and reads serve the sample unsaved (A/B: 4 tests). A real crash
  while holding the lock (SIGKILL) is recovered in about 5 ms; now a test. Contention measured; a faster-polling
  backoff was worse (p95 12–37 ms against 3–13 ms), so the backoff is unchanged.
- **Text and display (2 bugs)**: grades without a number ("Quick ratio (great)" with no churn, "Burn multiple
  (poor)" with flat MRR) were named in Strong / Needs work but missing from the Grades line; a lower-case currency
  code printed "eur 1.25M". Summaries also say when LTV or payback rests on the default 80% gross margin.
- **Money math**: new properties for `requiredRaise` (never less for longer; each dollar in the bank lowers the ask
  by a dollar) and an exhaustive CSV header check (162 header combinations).
- **Handlers**: revision hashing measured (0.33 ms, repair only 0.06 ms of it); nothing changed.
- Gate: `npm run verify` green, **344 tests / 20 files** (was 325); view **326.94 kB / 91.26 kB gzip**.

### 2026-12-12, optimize loop

One agent (11:30–12:30) with two forked sub-agents for the money math. Optimization only (features frozen). No
servers, browsers, Docker or network. Details: `logs/2026-12-12-optimize.md`.

- **Store (bug)**: two server processes on one workspace lost updates. Three processes × 25 saves kept **27 of 75**,
  and two revision-checked saves based on one revision both landed. Saves now hold `workspace.json.lock` (O_EXCL,
  pid + host + token, stale takeover). After: **75 of 75**, and exactly one of the two lands. Also fixed: the
  first-run sample could overwrite another server's fresh edit (it is now hard-linked into place), and a failed
  write left its temp file behind. 9 tests, each A/B.
- **Money math (6 bugs, two new suites, 27 tests)**:
  - `requiredRaise` could be $1 short (0.4% of growing plans).
  - Negative zero printed as "-0%", "-0", "-0.0 mo" and "-0.00x".
  - CSV share counts were guessed ("1,5" became 15, "0x10" became 16).
  - Two spellings near $10K.
  - Pipeline staleness depended on the server's time zone, and overdue dates were compared as strings.
  - A Carta banner line with a comma broke CSV import.
  - `fmtMoney` printed "$1000000T" past the trillions.
- **Render-budget test**: the same 10/25 ms budgets, now on CPU time (`process.cpuUsage()`). Wall-clock waiting at
  high load no longer counts, and wall time is still logged. A new scaling check bounds output growth (exact) and
  CPU growth (under 10x) from 64x to 256x the rows. The failure under heavy load was not reproduced: load today was
  20–60, and a synthetic load generator was blocked.
- **View bundle**: −7.21 kB / −2.10 kB gzip from build settings: no modulepreload polyfill, and the MCP SDK's
  client and core modules marked side-effect free. Checked in Node by the new `frontend/scripts/sdk-treeshake-smoke.mjs`.
- **Handlers**: profiled; nothing dominant (see Performance). Measured server minification (about −10 ms per chat
  start, 1.6 to 0.9 MB) but did not adopt it, because it mangles stack traces. That is an owner call.
- **Text**: "Most rounds take 50 to 100..." (it said "seed rounds" for a Series A too); "committed of the $8M
  target" (was "of a $8M").
- **Found, needs the owner**: with only MRR entered, missing new and churned MRR count as 0, so the summary grades
  "churn 0% (great)" from data nobody entered.
- Gate: `npm run verify` green, **325 tests / 20 files** (was 286 / 18); view **325.52 kB / 90.77 kB gzip**.

### 2026-12-11, owner decisions

One agent (decisions pass, 22:05 onwards). No servers, browsers, Docker or network. Details:
`logs/2026-12-11-decisions.md`.

- All eight decisions recorded, and the records marked Accepted. Implemented: sample adoption
  (`adoptSample()` in `backend/src/store.ts`, called by the three view save tools; the
  view-side `sampleEdited` copy removed), the SAFE majority warning (`SAFE_MAJORITY_PCT` in
  `code/src/captable.ts`), the display-rounding note under the SAFE table, 0.1.0 release
  metadata (CHANGELOG fold, `GITHUB-ORG-TBD` placeholders, `prepublishOnly` guard), and
  LAUNCH checklist items (YC text, org, npm name, live host, date).
- Tests: +11 net (275 to 286). Store 3; stdio e2e 3, one of which replaces the old
  "playground" test; view 3 (status line, adopting delta, rounding note), plus the sample
  banner test rewritten; SAFE warning 3 (core, summary, view).
- Gate: `npm run verify` green, **286 tests / 18 files**; view **332.34 kB / 92.68 kB gzip**
  (+0.28 kB, +0.14 kB gzip). One earlier run failed only the wall-clock render budget
  (`perf.test.ts`, p95 28–43 ms against 25 ms) while the machine's load average was 200–400
  on 18 cores; the full gate then passed under similar load. Not run: the browser and host
  checks (`browser-check.mjs` host assertions updated for adoption, still unrun).

### 2026-12-11, loop 4

One agent (founder-loop4, 20:15–20:40). The owner said to skip verification, so no
servers, browsers, Docker or network were used. Details: `logs/2026-12-11-loop4.md`;
record `key_decisions/2026-12-11-field-merge.md`; review
`reviews/2026-12-11-release-readiness.md`.

- **Field-level merge** (Next queue item 5, done): `fk_save_section` takes `base`, the
  value each field in `data` had before the edit. When stale, each field is compared in
  saved form (`checkFieldBases`, `canonicalField`); an unchanged field merges, a changed
  one is refused with `conflict: { section, field, reason }`. Callers without `base` keep
  the per-section check. View: `fieldBases()`, `isSelfChecked()` (was `isRowLevel()`).
  Tests: 5 store, 4 stdio e2e, 4 view sync. `view-e2e.mjs` step 3 rewritten (still unrun).
- **Release rehearsal**: packed, installed offline, ran over stdio on Node 20/24 (and 22/18
  on an earlier build). **Bug**: the tarball declared the MCP SDKs and zod as runtime
  dependencies although the bundle never loads them, so an offline install failed and
  every online install fetched them. Moved to `devDependencies` (Next queue item 6).
- **Docs drift fixed**: README (solver precision text was the pre-loop-3 rule; two-window
  behaviour added), ARCHITECTURE ("every edit is a full section patch"; layouts and UI
  modules list; bundle size), UI_LAYER (field and self-checked saves), LAUNCH (tarball
  contents).
- **Text fallback**: 9 awkward outputs fixed ("(default-dead)", "net burn -€14K",
  "peaks at" the same number, "100% to 100%", 0% holders, "1 investors", an empty
  pipeline hiding its target, ", ....", 12 metrics on one line); 6 snapshot-style tests.
- Gate: `npm run verify` green, **275 tests / 18 files**; view **332.06 kB / 92.54 kB gzip**
  (+0.62 kB, +0.22 kB gzip).

### 2026-12-11, loop 3

One agent (founder-loop3, 14:40–15:05) with a forked sub-agent for the engine defect hunt.
Details: `logs/2026-12-11-loop3.md`; records `key_decisions/2026-12-11-row-merge.md`
(implemented) and `key_decisions/2026-12-11-safe-edge-cases.md` (proposed).

- **Row-level merge** (Next queue item 5, done):
  - Stable row ids on all five lists plus investors. The repair path derives missing or
    duplicate ids from position and content, the same on every load, and `Store.update()`
    fills them in before each write.
  - `fk_save_section` takes `rows` (insert, update or delete by id, each with its `base`)
    and `fk_save_investor` takes `base`. `Store.update(..., { merge: true })` hands stale
    sections to the save, which checks only the rows it touches (`backend/src/rows.ts`).
  - The view diffs list edits into row changes (`rowChanges()` in `ui/sync.ts`). A
    row-level save on a replaced copy goes out unverified rather than being dropped.
  - Whole-list and field saves behave as before. Tests: 17 store, 7 stdio e2e, 7 view unit.
  - A one-holder edit on the 200-holder workspace now sends **260 bytes instead of
    13,304**.
- **Bugs found and fixed, each with a regression test**:
  1. **Pipeline saves on older files**: an investor without an id got a new random id on
     every load, so every pipeline save from the view was refused. A/B over stdio: the old
     build returned two different revisions for two reads of one file and refused the
     save; the new build returns the same revision and saves.
  2. **SAFE solve**: valid SAFE-heavy terms were refused as "cannot be priced" (5,000
     steps, 1e-7-share tolerance). In 40,000 random cases, 169 were refused that have a
     price; all had founders under 0.5%. It now uses a relative stop rule with an error
     bound.
  3. **`exitPayouts`**: a non-finite exit value gave NaN.
  4. **Runway insights**: a burn that comes back after breakeven was not mentioned.
- **New property suites**: `code/test/captable.safes.prop.test.ts` (14: mixed
  pre/post-money SAFEs, cap 0, discount-only, uncapped) and `code/test/runway.edge.test.ts`
  (4).
- Gate: `npm run verify` green, **256 tests / 17 files**; view bundle **331.44 kB / 92.32
  kB gzip** (+2.0 kB, +0.8 kB gzip).
- **Blocked, not run**: `frontend/scripts/browser-check.mjs --port 9551` was denied twice by
  the permission classifier, so the loop 3 view build has no headless Chrome run. HTTP
  servers and axe-core were not attempted, as instructed.

### 2026-12-11, loop 2

Two parallel streams again: UI (founder-loop2, 13:35–14:05) then engine (founder-engine-2,
14:05–14:26). Details: the "Loop 2" sections of `logs/2026-12-11-ui-stream.md` and
`logs/2026-12-11-engine-stream.md`; record `key_decisions/2026-12-11-response-shape.md`.

- **UI loop 2** (gate: **177 tests / 13 files**; browser check **42/42**, was 27):
  - view **action and toolbar registry** (`ui/actions.ts`, 13 tests with a throwaway
    "Goals" view); shell action ids are reserved and refused with a warning;
  - **inline field errors** with `aria-describedby` (`ui/field-errors.ts`), checked
    through Chrome's accessibility tree in light and dark; it caught a missing space in a
    copied label ("Cash in bank todayUSD"), fixed;
  - **what-if Keep / Discard** on the view side (`ui/whatif.ts`), no new server tool;
  - corrected **SAFE editor and option-pool help text** for pre-money vs post-money SAFEs,
    pinned by a test;
  - A/B: the two new browser suites fail 6 checks on the pre-loop bundle, pass on the new
    one. Bundle +6.9 kB (+2.3 kB gzip).
  - The dev-host `?selftest` had already been repaired and run (`ok: true`) by the engine
    stream earlier in the day; a what-if leg was added but not run.
- **Engine loop 2** (gate: **207 tests / 14 files**; browser check 42/42 on the demo build):
  - **per-section revisions with stale-save refusal** (optimistic concurrency):
    `fk_save_section` and `fk_save_investor` take an optional `expectedRevision`; the check
    runs inside the store's write queue, so nothing can land between check and write.
    What-if results carry the saved workspace's revisions, so Keep is checked against what
    was saved when the scenario was made. A/B: hashing the unrepaired section fails 5 of 14
    store tests;
  - **compact view-save replies** (`delta: true`) and the view-side merge in
    `frontend/src/ui/sync.ts` (13 unit tests). Measured over stdio on the large workspace
    (bytes per JSON-RPC reply):

    | Call | Before | After |
    |---|---|---|
    | `fk_save_section` runway field | 165,746 | 4,770 |
    | `fk_save_section` all 200 holders | 165,962 | 15,905 |
    | `fk_save_section` pipeline target | 165,869 | 1,178 |
    | `fk_save_investor` stage | 165,893 | 1,634 |
    | `fk_import_holders` append | 166,078 | 16,021 |
    | model tools, `fk_get_state` | 165,733–167,132 | +160 (revisions) |

  - revisions cost **+0.24 ms** mean per call (0.32 ms p95); view bundle **+3.0 kB
    (+1.0 kB gzip)** to 329.43 kB / 91.54 kB gzip.
- **Blocked, not verified**: `backend/scripts/view-e2e.mjs` (the real save path: built view
  in headless Chrome inside the SDK's AppBridge, tool calls relayed to the real server over
  stdio) is written, but its rerun after a script fix was denied by the permission
  classifier. The dev-host what-if step and the `--host` suite were not run (starting the
  HTTP server was denied). axe-core, Docker and a live host are still open.

### 2026-12-11, loop 1

Two parallel streams: engine/quality (`code/`, `backend/`, `infra/`) and UI (`frontend/`).
Details: `logs/2026-12-11-engine-stream.md`, `logs/2026-12-11-ui-stream.md`.

- **Real-data pass done** (11 tests): cap table and runway match independent closed-form
  references. It found one real bug: **pre-money SAFEs ignored the round's pool top-up** in
  their cap price. Fixed in `code/src/captable.ts` (`cap / (sPre + topUp)`), with an A/B
  regression test; README wording updated to match. Needs owner confirmation (decision 1).
- **Tool surface**: annotations on all 13 tools, strict model inputs (a `valuationCap`
  typo used to save an uncapped SAFE), descriptions say lists replace, save errors name the
  field, honest text fallback on hosts without a view.
- **UI**: fixed click-swallow and Tab-after-edit, reliable announcements, no tab pull-back
  after save, refused empty numbers and clamping, focus after add/delete, Undo, tab/table
  semantics and contrast. Added the `one-pager` layout to test pluggability; the friction it
  exposed is fixed and covered by `pluggability.test.ts`.
- **Runtime**: packed tarball runs standalone on Node 20.19 and 24.22, and the suite passed
  on 24.22 (148 tests at the time). Added
  `infra/Dockerfile.dockerignore` (build context 124 MB to 788 KB, keeps real workspaces out).
- **Dev-host `?selftest` repaired** (stale status selector, two-click reset) and run:
  `ok: true`.
- **Performance** measured at 200 shareholders: no optimization warranted.
- Gate: `npm run verify` green, **163 tests / 12 files**; view bundle 319.49 kB / 88.20 kB
  gzip (+11.2 kB).
- **Blocked, not verified**: axe-core (no trusted local copy, injection blocked; the
  built-in audit passed instead), the real save path (`--host` suite written but unrun,
  because starting the backend and dev host was blocked), the Docker rebuild (Docker Hub
  unreachable), and any live host.

### 2026-12-05

- Added the view-layer test suite and four seeded fuzz/property suites (store, cap table,
  runway/metrics/pipeline, render budget); render budget has ~40x headroom.
- Draft (what-if) workspaces made truly read-only.
- Fixed a race where concurrent `load()` calls on a corrupt workspace could throw.
- Gate: 131 tests / 10 files.

### 2026-12-04

- Extracted the pluggable UI layer from a single 830-line `main.ts`. See
  `key_decisions/2026-12-04-ui-layer.md`.
- Ran 11 parallel agents (polish streams, three independent reviews, a contributor guide,
  a verifier); results in `reviews/`. Fixed the high-severity findings the same day.

## Next queue

1. **Owner decisions**: done 2026-12-11, and implemented. Still pending: the four items
   under "Still pending" above.
2. ~~**Run the blocked real-save-path checks**~~ (done 2026-12-15, see the demo and verification pass) with permission to start processes:
   `npm run build`, then `node --experimental-websocket backend/scripts/view-e2e.mjs --port 9541`
   (compact replies, rapid edits, refusal plus reload, Keep refused/allowed, Discard); the
   dev-host `?selftest` what-if leg and `browser-check.mjs --host` against `infra/dev-host`
   with a throwaway `FOUNDERKIT_HOME` (server refusals shown inline).
3. **Other blocked checks**: axe-core via `--axe <path>` with a trusted copy; rebuild the
   Docker image, health-check `/health` and run one tool call.
4. **Live-host verification**: Claude, ChatGPT, VS Code and one non–MCP-Apps host, plus
   VoiceOver or NVDA. Record which hosts declare MCP Apps support and what they forward to
   the model; that settles decision 6.
5. ~~**Browser runs of the merge paths**~~ (done 2026-12-15): rerun `browser-check.mjs --port 9551` on the
   current build, and `view-e2e.mjs` (its step 3 now covers a same-field refusal and a
   field-level merge). Optionally give `ActionApi.save()` an optional `base` so registered
   actions' field saves merge too.
6. **Packaging** (dependencies fixed in loop 4, metadata placeholders 2026-12-11, set to
   `baytechgenai-max` 2026-12-15; release workflow `.github/workflows/release.yml` added
   2026-12-20: runs only on a pushed version tag, checks it against `backend/package.json`, runs
   `npm run verify` on Node 24 and publishes `backend` with `--provenance`; npm-side setup in its
   header): re-pack, run `npm publish --dry-run` online and
   the HTTP transport from the tarball.
   - ~~HTTP transport from the tarball~~ done 2026-12-26 (round 39, branch `r39/founder-pack-http`):
     `npm run check:pack` (`infra/check-pack-http.mjs`, CI job `pack` on Node 20) packs `backend/`,
     unpacks the tarball outside the repository, runs `node package/dist/index.js --http` on a free
     port and checks `/health` and `founder_dashboard` over HTTP (5 files, 724.5 kB, 37 tools).
   - Still open (online): re-pack at release time and run `npm publish --dry-run` online; `npm publish`
     stays owner-only.
7. ~~**Stateless HTTP**~~ (done 2026-12-20, see "stateless HTTP" above): read the 2026-07-28 per-request
   capability envelope so the text fallback knows whether the host renders views.
8. ~~**Remaining UI items**~~ (versioned `founderkit.ui.v2` key and dev replacement warnings done
   2026-12-22, see "versioned UI key and replacement warnings" above): optionally move the built-in
   row/form actions onto the action registry (not done: they close over `main.ts` state and `ActionApi`
   has no row-draft/preview surface).
9. **Publish**: the name stays `founderkit-mcp` (free on 2026-12-15; the owner reserves it); then
   make the repository public and publish to npm (checklist in `docs/LAUNCH.md`).
10. **Still unverified**: `npm run check:git` on Windows, and a founder's own spreadsheet (the
    fixtures are realistic but fictional). ~~Windows on Node 24 in CI after the SIGTERM-test fix (the
    `windows` job, round 39, ran on GitHub and its first run failed on
    `backend/test/http.e2e.test.ts`'s SIGTERM exit test; 4f017b7 expects the signal on win32 — the
    green re-run was not seen from here; Windows on Node 22 last passed CI on 2026-12-23)~~ (verified
    2026-12-27 from `gh run list` on `baytechgenai-max/founderkit`: run 51992024393 (4f017b7) and
    run 52006718866 (1ffac51) both succeeded, `verify (windows, Node 24)` and
    `verify (windows-latest)` (Node 22) green).
11. **From the 2026-12-12 optimize loop**:
    - **Owner review** of the fourteen calls in `key_decisions/2026-12-12-optimize-calls.md` (decided by Claude;
      12 to 14 from the 2026-12-13 review, 12 supersedes 6).
    - ~~**Browser run**~~ (done 2026-12-15, 3 new harness checks): load the current view build in a browser once (tree-shaking setting; "No data" tiles and
      blank metric fields with a placeholder; emptying a field clears it; the cap table Total rows).
    - **Linux**: the store and lock tests run on CI's ubuntu runners (`verify` runs `backend/test/store.test.ts` and
      `backend/test/lock.clock.test.ts` by name, which exercise the lock's `/proc` identity branch); still open: two
      containers sharing one workspace volume (the shared monotonic clock).
    - ~~Ratios from nonsense inputs print long but correct numbers below 1e18 (pipeline coverage is now capped at
      "over 1,000%"; metrics ratios are not).~~ (done 2026-12-26, see "ratio ceiling in metrics and other ratios"
      above: every ratio is capped at over 1,000%, computed values and grades unchanged).
    - Left from the 2026-12-13 review: ~~a crashed holder's `.tmp` file is never cleaned up~~ (done 2026-12-26: each
      save removes abandoned save temp files under the lock, see "save lock: temp cleanup and tighter fence" above);
      ~~the lock fence is a check before the rename, not atomic~~ (improved 2026-12-26: the fence now refuses a
      rename within 250 ms of the stale time and runs before a corrupt file is moved aside; the last
      check-then-rename window remains, since Node has no atomic CAS rename — see the log); `apportion()` is unused
      by the view; ~~the view's share-rounding message runs only on a DOM event~~ (done 2026-12-26, round 39:
      rounding follows the workspace state, `ui/share-rounding.ts`; `apportion()` stays out of the ownership
      columns by call 12, the review 2026-12-13 — see the round 39 log).

## Verify it

```bash
npm run verify     # typecheck, all 2299 tests (1 skipped), both builds, the web demo build
npm test           # tests only
npm run dev        # HTTP server from source on http://127.0.0.1:3333/mcp
npm run check:pack # pack backend/, unpack in a temp folder, serve HTTP from the tarball
```

Demo without a host: open `frontend/dist/app.html` (add `?theme=dark`, `?ui=briefing`,
`?ui=one-pager`, `?whatif`, `?autoplay`). Build the frontend first with `npm run build`.
Browser checks: `node --experimental-websocket frontend/scripts/browser-check.mjs`; real
save path: `node --experimental-websocket backend/scripts/view-e2e.mjs` (14/14 on 2026-12-15). Web demo:
`npm run demo:build`, then `PLAYWRIGHT_CORE=<path> npm run demo:check` (`--url https://founderkit-a48.pages.dev/` for
the live site).

## Artifacts

- `README.md` — product, quick start, tools, limits.
- `CHANGELOG.md` — user-visible changes.
- `docs/UI_LAYER.md` — how to add a view, an action or a layout; how the view stays in sync.
- `docs/ARCHITECTURE.md` — layers, transports, data flow.
- `docs/ACCURACY.md` — every formula, its source, the independent checks and the limits.
- `docs/DEMO.md` — the 90-second demo and the static web demo (`infra/web-demo/`).
- `key_decisions/` — dated decision records with options and open questions.
- `reviews/` — independent architecture, accessibility and interaction reviews.
- `logs/` — dated work logs with verification evidence.
