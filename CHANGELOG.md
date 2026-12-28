# Changelog

All notable changes are listed here. Versions follow semantic versioning.

## 0.1.0 (unreleased)

- **View startup race (slow hosts)** (round 49, 2026-12-28): the view's 1.5 s fallback reload (`fk_get_state`, for hosts
  that re-mount a view without replaying the tool result) could overwrite a tool result that arrived while that reload
  was in flight: on a slow or loaded host the view switched back to the Overview after the model had opened a view
  (runway, cap table, ...). The fallback reply is now ignored when the state is already set (`frontend/src/main.ts`);
  `backend/scripts/view-e2e.mjs` holds the fallback reply until after the model's result and checks the view stays put.
- **Workspace file recovery, empty-label repair and file safety** (round 49, 2026-12-28): a workspace file saved
  with a leading UTF-8 BOM (an editor such as Windows Notepad saves one) is accepted — `parseWorkspaceFile` and the
  store's `Store.read` strip it before reading the JSON, so a BOM-prefixed export imports (`import_workspace` and the
  web demo's Import) and a BOM-prefixed `workspace.json` loads its rows instead of being kept as corrupt; the bytes
  on disk stay as they are until the next save, and a BOM with nothing after it is an empty file. CRLF line endings
  were already fine. `repairWorkspace` now leaves out a shareholder with an empty name, a SAFE or convertible note
  with an empty investor (the tool schemas require at least one character, so such a row could never be saved back;
  an option grant row being filled in keeps its empty holder, as the view saves it) — `import_workspace` lists them
  in its `Left out:` lines. No change to the file format, the tool list or the maths. New tests: an exported file cut
  off at every offset, a `workspace.json` cut off at interesting points (the sample is shown, the file is untouched,
  and the next save keeps it as `workspace.json.corrupt-*`), older or wrong-typed sections and unknown top-level
  keys, a save whose rename fails leaving the old `workspace.json` byte for byte the same with no temp file or lock,
  and a leftover `.tmp` file from a crashed save cleaned by the next `import_workspace` save. Browser checks: the
  Grant planner at 390 px (the panel fits, no two controls or blocks overlap, every control stays inside the
  viewport, both tables in named focusable scroll regions) and keyboard-only Enter on Add and on a row's remove
  button (`browser-check.mjs`); a cut-off workspace file refused with plain text and no stack in the view, and the
  Grant planner at 390 px inside the real host (`view-e2e.mjs`); a cut-off file refused, a BOM-prefixed file and a
  blank-name row imported, and the exported file importing back (`infra/web-demo/check.mjs`).
- **Security hardening of the exporters, templates, file loaders and OCF/zip parsing** (round 49, 2026-12-28):
  - **CSV formula injection**: `export_cap_table_csv` and `export_financials_csv` write a cell that starts with `=`,
    `+`, `-`, `@`, a tab or a CR with a leading single quote and always in double quotes (`"'=SUM(A1)"`), so a
    spreadsheet shows it as text instead of running it; `parseCapTableCsv` and `parseHoldersCsv` take that one quote
    off a quoted guarded cell again, so a hostile name round-trips exactly and the guard never changes data.
  - **Markdown injection**: `export_investor_update` (format `markdown`) now escapes Markdown punctuation
    (`` \ ` * _ [ ] | ~ # ``) as `term_sheet_draft` does, so `[text](url)` and `![img](url)` in a company name,
    highlight, goal, ask, follow-up or signoff stay text. The HTML exports were already fully escaped (and are
    covered by hostile-text tests now).
  - **Prototype-key lookups**: input used as a key into a plain object table is looked up on own keys only. Before, a
    holders CSV role of `constructor` became the `Object` function as the holder kind; a Profit and Loss row labelled
    `constructor` wrote a bogus field into the month; a spreadsheet column named `constructor` was read as a data
    column; a subscription with status `constructor` counted as active MRR and an interval of `constructor` gave
    NaN; a stock plan type or holder kind of `constructor` was read from `Object.prototype`; an OCF `object_type`,
    `file_type` or `plan_security_type` of `constructor` was accepted instead of refused as unknown.
  - **OCF import (DoS and cycles)**: a transfer loop (A -> B, B -> A via `resulting_security_ids`) made the
    `successorOf` chain cyclic and the option-pool replay loop forever — a successor link that would close a cycle
    is now refused with an error. A package is capped at 50 files, 25,000 records in all and 100 stock class splits;
    OCF Numeric values over 330 characters are refused (a 100,000-digit quantity reached `BigInt`); untrusted text
    echoed in error messages is cut to 60 characters; the option pool is replayed in linear time (was plans x
    securities, quadratic) and transactions are indexed once instead of scanned per reissuance.
  - **Zip reader**: refuses an entry whose path is absolute or has a `..` segment, refuses two entries with the same
    file name and skips symbolic links; keeps its 500-entry, 10 MB per file, 20 MB total, no-ZIP64, no-encryption,
    size and CRC checks (the 20 MB and 10 MB limits are checked on declared sizes before inflating).
  - **Workspace file limits**: `parseWorkspaceFile` enforces its 5,000,000-character limit itself (before parsing);
    the store's `repairWorkspace` caps holders at 1,000, SAFEs at 100, hires at 200, raises at 50, one-offs at 100
    and investors at 1,000 (the tools' limits; notes, grants, later rounds, offers, secondaries and sent updates
    were already capped), so a hostile workspace file cannot flood the views or exporters, and `import_workspace`'s
    `Left out` lines report the rows cut.
  - **Tests**: `code/test/security-hardening.test.ts` (28) and `backend/test/security-hardening.test.ts` (5).
    Docs: README (Cap table CSV, Financials CSV, Workspace file, `export_investor_update`) and docs/ACCURACY.md.

- **Workspace file export and import (`export_workspace`, `import_workspace`)** (round 48, 2026-12-28): the whole
  workspace as one portable JSON file — the file an install keeps at `~/.founderkit/workspace.json` and the one the
  web demo's Export downloads (`founderkit-<company>-<date>.json`). `export_workspace` (read-only) attaches it as
  `application/json` (two-space indented, a final newline: the bytes the store writes) and lists what it holds
  (`structuredContent.workspaceExport`: `fileName`, `bytes`, `counts`, `isSample`): company profile, runway plan
  (hires, raises, one-offs), cap table (holders with preferred terms and pro rata, option grants with vesting, pool,
  SAFEs, notes, the priced round, later rounds, term-sheet offers, secondaries), metrics, pipeline and investor
  updates (draft and sent) — everything `export_ocf` and the CSV exports leave out. `import_workspace` takes the
  file's text as `json`: strict on the file (not JSON, not an object, a `version` other than 1, none of
  company/runway/capTable/metrics, or a section that is not a JSON object is refused with the reason and nothing
  changes), then made whole by the store's own `repairWorkspace` (the repair an install runs on a hand-edited or
  older file); rows it cannot read (a shareholder with no name, a SAFE with no investor, a sent update with no
  figures) are left out and listed per list. Without `save` it previews what would replace the saved workspace (the
  company, what the file holds, what the saved workspace holds, the sections that differ); `save: true` replaces the
  whole saved workspace. Export → import round-trips every section exactly. Core in `code/src/workspace-file.ts`
  (`exportWorkspaceFile`, `parseWorkspaceFile`, `workspaceFileCounts`, `describeWorkspaceFileCounts`,
  `workspaceFileName`), schemas and tools in `backend/src/tools/workspace.ts`; tool count 39 -> 41 (37 for the model,
  4 view-only); `infra/app-check.calls.json` +2.
- **Grant planner panel in the cap table view** (round 48): a `Grant planner` disclosure on the cap table view
  (collapsed until it has rows) where a founder plans option grants for planned hires without leaving the view:
  per-hire name, shares or a percent of fully diluted shares, strike, vesting months and cliff, grant date, and
  before or after the priced round, with plan-level defaults (date vesting is measured at, grant date, vesting
  months 48, cliff 12, strike = the saved round price per share). The plan updates as you type and shows four
  tiles, the grants table (shares, percent of fully diluted before and after the plan, strike, vesting with the
  cliff date, vested and unvested at the as-of date), the unissued option pool before and after with the
  warnings, and the cap table effect (each changed holder's shares and ownership before and after). Every number
  comes from `planOptionGrants` in `@founderkit/core` (the same maths as `equity_grant_planner`; no separate
  math); blank, incomplete or invalid rows are skipped with a plain message under the row and a plan-level
  problem is shown as text. **Add N planned grants to my option grants** saves the plan through
  `fk_save_section`: the grants are appended to the saved option grants with their resolved strike, vesting and
  after-round setting, a saved plain `optionsGranted` total is carried as a grant named `Options granted`
  (`optionsGranted` becomes 0), and `optionPoolAvailable` falls by the planned shares granted before the round,
  so the saved cap table gives the plan's after state; the applied rows are cleared and unfinished ones stay
  (`frontend/src/ui/grant-planner.ts`, `frontend/src/ui/views/captable.ts`). An `equity_grant_planner` result
  from the assistant seeds the panel with its plan (to adjust in place) and opens it; any other result leaves
  the founder's draft alone. Demo `?grantplan` loads a sample plan. Keyboard and focus kept on every row control,
  named controls and scroll regions at 390 px, live announcement of the plan summary; `frontend/scripts/browser-check.mjs`
  gains `?grantplan` audit/responsive routes and a `grantPlanner` suite; tests in
  `frontend/test/grant-planner-panel.test.ts` (20), `code/test/grant-plan.test.ts` (+4, apply invariant) and
  `backend/test/equity-grant-planner.test.ts` (+1, result fields the view seeds from).

- **QA round 48 fixes** (merged-tree QA of the 41-tool server and the round-48 view and tools; two real bugs):
  - `remove_investor` no longer writes for a removal that removes nothing: a name or id that matches no investor
    returned "No investor matched. Nothing was removed." after `store.update` had already written the workspace, so
    on a fresh install it saved the sample to disk and every miss bumped `updatedAt`. The match now runs inside the
    update and a miss throws before anything is written (`backend/src/tools/pipeline.ts`); the message and the
    reply for a real removal are unchanged (found by the new fuzz test, which compares the workspace file before
    and after every refused call).
  - A workspace file (or a hand-edited `workspace.json`) could carry company and round text longer than any tool
    accepts (a 5,000-character company name, a 50-character currency): `repairWorkspace` kept it, and it reached
    every header, summary, view and the export file name. The repair now cuts them to the schema lengths (company
    name 80, currency 5, stage 40, pipeline round name 80, priced-round name and investor 80, an investor's firm 80,
    next step 200, notes 2,000 and intro 120, a hire title or one-off label 80), as it already did for holder and
    investor names (`backend/src/store.ts`; README updated; test in `backend/test/store.test.ts`).
  - An unknown field on a tool with no fields says "This tool takes no fields." instead of "Valid fields: ."
    (`backend/src/tools/schemas.ts`; `export_workspace` is the only such tool).
  - The workspace file's `Left out:` line now says a row "could not be read (or is beyond the limit saved in one
    file)", because the store's repair also caps lists (100 convertible notes, 200 sent updates, ...), and those
    rows were reported as invalid (`backend/src/tools/workspace.ts`; README updated).
  - `backend/test/mcp-fuzz.test.ts` (12 tests): every one of the 41 tools through a real MCP client with
    malformed arguments — each top-level parameter replaced with null, empty/primitive/array/object values, NaN,
    ±Infinity, ±1e20, prototype keys and values, `__proto__`/`constructor`/`toString`, missing required fields,
    unknown fields, 100,000-character strings, control characters and lone surrogates, 2,000-element arrays — plus
    every nested path of 15 row/object tools, non-object arguments, hostile `import_workspace` documents (not
    JSON, arrays, wrong versions, `1e999`, 50,000-deep arrays and objects, prototype keys in sections, 300
    holders, control characters, the 5,000,000-character limit), `fk_save_section` / `fk_save_investor` /
    `fk_import_holders` hostile data and row operations, `starter_scenarios` ids (case/whitespace/zero-width/
    control/`toString`), `fk_get_state` views and `equity_grant_planner` edges. Each call must resolve to a clean
    refusal or a valid result: no thrown exception text, stack frame, source path or scratch-home path in a
    refusal, no non-finite numbers in `structuredContent`, no prototype pollution, no unhandled rejection, and the
    workspace file still valid JSON (and byte for byte the same after a refusal).
  - `frontend/scripts/browser-check.mjs`: five more Grant planner checks (the disclosure's name and keyboard
    toggle; Tab order through every control of a planned hire, its remove button and the next row; a zero-share
    row's message linked by `aria-describedby` and left out of the plan; a bad default as a `role=alert` banner
    that clears; 1280 px layout with two named focusable scroll regions) — 60 -> 65 checks.
  - `backend/scripts/view-e2e.mjs`: eight more checks over the real MCP host — an `equity_grant_planner` result
    seeds and opens the Grant planner, its table shows the tool's own total, **Add to my option grants** saves the
    grants and the pool's after state through `fk_save_section` (the saved `optionPoolAvailable` equals the plan's
    `pool.after`), the saved grants carry their strike, vesting and after-round setting, the applied rows clear
    and the panel stays open; `export_workspace` attaches the workspace JSON, a preview writes nothing, and
    `save: true` restores every section — 14 -> 22 checks.

- **QA round 47 fixes** (merged-tree QA of `starter_scenarios` and `equity_grant_planner`):
  - What-if Keep (`frontend/src/ui/whatif.ts`, `frontend/src/ui/sync.ts`) now sends `delta: false`, and
    `withSyncArgs` keeps a caller's own `delta`, so the reply is the whole saved workspace. Before, the
    compact reply (only the saved section) was merged into the view's draft workspace, which for a starter
    scenario is a blank example company: after Keep, every other view (Runway, Metrics, Pipeline and the
    header company name) showed the blank example numbers until a reload (the server had saved correctly).
  - `equity_grant_planner`: with a saved round whose option pool top-up is a fixed `poolTopUp: { shares }`,
    shares granted before the round beyond the unissued pool (`optionPoolAvailable`) are not covered by a
    bigger top-up and add to fully diluted shares before the round; the warning now names the fixed top-up
    and those shares (before, it said a pool target topped the pool up again, which holds only for a percent
    target: `targetPoolPct` or `poolTopUp.percentOfPost`). The pool numbers keep their documented definitions.
  - Docs: the round-47 and round-46 entries in `CHANGELOG.md` and the two round-47 `Last reviewed` lines in
    `docs/ACCURACY.md` ran together on one line — split; `backend/src/server.ts` registers the starter and
    view tools on separate lines; `starter_scenarios`' description and comment, the CHANGELOG and STATUS no
    longer say the saved workspace is not read (it is loaded for its section revisions, which Keep checks
    against; no saved number is used); `docs/UI_LAYER.md` documents Keep's `delta: false`.
  - Tests: `frontend/test/actions.test.ts` (Keep sends `delta: false`), `frontend/test/sync.test.ts` (+1),
    `code/test/grant-plan.test.ts` (+2, 21), `backend/test/equity-grant-planner.test.ts` (+1, 14),
    `backend/test/server.e2e.test.ts` (+1: `delta: false` returns the whole saved workspace).
- **Starter scenarios** (`starter_scenarios`, 2026-12-28, round 47): six named, ready-to-run what-if scenarios a
  founder can load in one call to see what FounderKit does, with no setup — `seed-round` (a $6M seed at $24M pre
  with a 10% option pool top-up, a converting post-money SAFE and two founders), `safe-conversion` (two post-money
  SAFEs in a $4M seed at $12M pre: the $500K at an $8M cap binds at its cap, the $1M at a $12M cap with a 20%
  discount at its discount), `two-round-path` (a $4M seed at $16M pre then a $10M Series A at $40M pre),
  `hire-two-engineers` (two senior engineers at $16K a month from months 2 and 4; 11.0 months of runway against 14.2
  without them), `bridge-raise` (one hire and a $1.5M bridge in month 4), and `saas-scorecard` (one month of $50K
  MRR, growth, churn and CAC numbers). No `id` lists them by name (what each shows, the question it answers, what to
  try); an `id` loads that scenario as an unsaved what-if draft and opens its view (cap table, runway or metrics),
  where Keep saves that section and Discard drops it. Each scenario is one complete workspace section for an example
  company (USD); every number shown is computed by the existing models (`computeCapTable`, `computeRoundPath`,
  `simulateRunway`, `computeMetrics`), on a blank workspace holding only that section, so no saved or sample number
  is mixed in. Nothing is saved and no saved number is used (the saved workspace is loaded only for its section
  revisions, which Keep checks against); unknown ids are an error naming the ids.
- **Equity grant planner (`equity_grant_planner`)** (round 47): a read-only MCP tool that plans option grants for
  planned hires or a grant plan against the saved cap table: 1 to 50 grants, each as whole shares or as a percent
  of fully diluted shares before the plan (converted to whole shares by rounding), with optional strike, vesting
  (defaults: 48 months with a 12-month cliff from `asOf`; `totalMonths: 0` = no vesting; per-grant overrides) and
  `afterRound`. Each grant is added to the saved option grants and priced through the same cap table model as
  `cap_table_modeler` (`computeCapTable` / `capTableDiff`; no separate math) and the same monthly vesting as
  `vesting_schedule` (`vestingSchedule`; no separate math). Shares granted before the saved round come out of the
  unissued option pool (a shortfall floors the pool at 0 and adds shares, diluting existing holders; a saved plain
  `optionsGranted` total is carried beside the plan; an `afterRound` grant comes out of the post-round pool), and
  the strike defaults to the grant's, else the plan's, else the saved round's price per share, else 0. The report
  gives each grant's shares and percent of fully diluted before and after, its vesting and month-by-month schedule,
  the option pool before and after (shares used, shortfall) and the cap table effect (changed rows, added rows and
  the fully diluted totals) as text and `structuredContent`. Core in `code/src/grant-plan.ts` (`planOptionGrants`),
  schema `equityGrantPlanSchema`, report `equityGrantPlanReport`, tool in `backend/src/tools/grants.ts`; tool
  count 38 -> 39 (with `starter_scenarios`).
- **QA round 46 fixes** (the dilution path's with/without pay-to-play comparison claim groups, carried purchase
  identity, and carried group ids):
  - `computeRoundPath`: a participant's comparison purchase now follows its own pro-rata claim group (the holder's
    `proRataGroup`, else its row id; a converted SAFE/note, buyer or exercised row is its own group; a carried
    purchase its creation group) and only a holder claim in that group is added. Before, the group was guessed from
    the outcome's id: a participant whose group is a label other than its id lost its comparison purchase (20% / $2M
    instead of 28.33% / $2,208,333.33 for a 50% right), and another claim whose group equalled the outcome's id
    (another holder's group, a SAFE id) was read as its own.
  - `computeRoundPath`: a carried pro-rata purchase is matched in the comparison run only by its creation take (its
    round, group and claim kind), no longer by a shared id and name first. When a holder's claim made no purchase in
    the run without pay-to-play, a SAFE claim that then took the group carried the same row id under the same
    investor name, and the outcome read the SAFE's purchase (5% / $500,000 instead of the row being absent).
  - `computeRoundPath` / `round_forecast`: a later round's `payToPlay.participating` naming a carried pro-rata
    purchase by its group's old id (`pro-rata:<old group>:<round>`, or the bumped
    `pro-rata:pro-rata:<old group>:<round>`) now follows the renamed group (`holder:`, `safe:`, `note:`,
    `secondary:` or an orphan's `group:`). Before, renaming a holder, SAFE, note or buyer whose id was the group
    — or an orphan path-id group — changed the carried row's id and the reference missed it, so the purchase
    converted instead of participating.
- **Test robustness (round 46)** (test-only; no product change): `backend/test/summaries.test.ts` builds its sample
  from a local noon instead of a UTC noon, so the snapshot's local calendar dates no longer move a day at UTC+12
  and east (`TZ=Pacific/Kiritimati` failed it before); `code/test/vesting-schedule.test.ts`'s default-`asOf` test
  freezes the clock instead of reading the real clock twice; the four `vi.waitFor` clipboard checks in
  `frontend/test/founder-split-panel.test.ts` and `frontend/test/term-sheet-panel.test.ts` get a 10 s timeout
  instead of Vitest's 1 s default.
- **QA round 46 view and browser demo fixes** (the term sheet's "Use as the round", the compare focus menu, the
  confirm-twice buttons, a partly filled priced round, two totals rows, clamp messages and the OCF currency note):
  - "Use as the round" (`roundFromOffer` in `frontend/src/ui/views/offers.ts`) now drops the round's pool top-up
    when it applies the offer's pool-after percent. A round with both a top-up and a target percent cannot be
    modelled: the view showed "Give either poolTopUp or targetPoolPct, not both." and the store's repair cleared
    the offer's pool to 0.
  - The compare "Compare for" menu lists SAFE and note holders, option grant holders with exercised shares and
    "Options granted" when the company has option grants (it listed holders only before, so a comparison focused on
    one of them showed "Founders" in the dropdown), and a focus the menu cannot list is shown as the comparison's
    own label.
  - "Record as sent", CSV replace and "Start empty" confirmations no longer survive a view switch, another click
    or an edit with no visible armed state: any other click, change, view switch or new result from the assistant
    disarms them.
  - A partly filled priced round (a pre-money or investment entered without the other) is kept on screen as a
    pending round instead of being sent as `capTable.round`, which the store drops (an unpriced round is no round:
    the view said "Saved" and the round vanished on the next save or reload). It is saved whole once both amounts
    are positive; a priced round edited down to no amount is cleared on the server while its terms stay on screen
    (`frontend/src/ui/round-draft.ts`, `pendingRound` in `frontend/src/main.ts`).
  - The Option grants Total row and the Secondary sales Total row had one cell too many and sat one column to the
    right (options under Strike, cash under Shares after, proceeds under Seller after); both totals now sit under
    their own headings.
  - Clamped numbers read "$0 to $1T" / "-$1T to $1T" (compact money for money bounds) instead of "0 to
    1000000000000"; percent, multiple and month bounds are unchanged.
  - The OCF import currency blocker no longer says "(ask the assistant)" on a host with no assistant.
- **QA round 45 fixes** (the dilution path's sale seller renames, exercised grant row ids, and the with/without
  pay-to-play comparison for carried pro-rata purchases): (the dilution path's sale seller renames, exercised grant row ids, and the with/without
  pay-to-play comparison for carried pro-rata purchases):
  - `computeRoundPath`: a secondary sale's `seller` now follows only the renames of holders and of earlier sales. A
    string equal to a renamed later sale's old id (or the sale's own) is not a buyer at that lookup; when it named a
    holder by name, the path used to throw `no holder with id or name "secondary:pro-rata:x"` where `computeCapTable`
    sold the holder's shares.
  - `computeRoundPath` / `round_forecast`: a grant keeps the id `computeCapTable` gives the input as sent
    (`grant:round-1` when a holder held `round-1`). Renaming that holder used to free `round-1`, so the grant kept
    it and its exercised row became `exercise:round-1` instead of `exercise:grant:round-1`: a sale naming the
    exercised row threw, and a pro-rata group naming it failed to join it in a later round.
  - `computeRoundPath`: a carried pro-rata purchase is found in the no-pay-to-play comparison run by the take that
    made it (its creation round, group and claim kind) instead of by a unique name. A purchase that exists only
    with pay-to-play used to read another row of the same name, two purchases sharing a name reported
    `preferenceAfterWithout` 0 instead of their own preference, and a carried purchase that participates in a later
    round left its own pro-rata right out of `pctAfterWithout` / `preferenceAfterWithout`.
- **QA round 44 fixes** (the dilution path's pay-to-play comparison ids, outcome row matching, and the cap table's
  generated pro-rata and exercised-option row ids):
  - `computeRoundPath`: the with/without-pay-to-play comparison run now reserves the same row ids as the main run
    (before, it stripped `payToPlay` first, so a fresh id that avoided a `participating` string in the main run did
    not in the comparison run: the comparison's lookups missed the row and `preferenceAfterWithout` fell to 0, and
    `finalWithoutPayToPlay`'s ids disagreed with `final`'s).
  - `computeRoundPath`: an outcome row is matched in the comparison result by id and name, else by a unique name
    (before, a pro-rata purchase carried as `pro-rata:<group>:<round>` could share an id with another group's new
    `pro-rata:<group>` row in the run without pay-to-play, and the comparison read that row's ownership and
    preference — e.g. 4.69% for Kestrel's carried purchase instead of 4.44%).
  - `reservePathRowIds` now simulates the `pro-rata:<group>` and `option:exercise:<grant>` row ids the cap table
    creates before a secondary buyer's id, so a sale sent with a raw id like `pro-rata:gA` gets the same bumped id
    (`secondary:pro-rata:gA`) computeCapTable gives it; a resale naming the raw id is rejected by the path too, as
    by `computeCapTable` (before, the path renamed the buyer and resolved the resale).
- **QA round 43 fixes** (the dilution path's secondary-buyer references and fresh-id collisions, and the
  `safe_scenarios` description):
  - `computeRoundPath` / `round_forecast`: a later round's `payToPlay.participating` naming a renamed secondary
    buyer now makes that buyer participate, and a holder's `proRataGroup` naming the buyer's old id joins the
    buyer's group in a later round. Before, the buyer converted (or the path's Seed investor row took the
    participating seat) and the pro-rata group split from the buyer.
  - A fresh id now avoids every string `computeCapTable` compares with a row id: holder and buyer names (before, a
    sale naming a holder `holder:round-1` by name sold the holder whose id `round-1` was renamed to that id),
    other holders' `proRataGroup` (two groups merged, or a group merged with a converted SAFE), and unmatched
    `participating`, `seller` and `noteProtections[].id` strings (the reference bound to the renamed row). A
    `proRataGroup` that is a path row id but names no row (e.g. `round-1`) is renamed (`group:round-1`) so it
    cannot join the path's own investor row in a later round. A reference written as a fresh id that named nobody
    in `computeCapTable` (a resale from `secondary:round-1` when the holder is `round-2`) no longer resolves.
  - `safe_scenarios`: the tool description opened "across 5 to 10 next-round pre-money valuations"; it now says 1
    to 10, matching the `preMoneys` schema and the README/ACCURACY text (`backend/test/server.e2e.test.ts` checks
    the description against the schema bounds).
- **QA round 42 fixes** (references to the dilution path's reserved ids, and a shadowed holder):
  - `computeRoundPath` / `round_forecast`: a holder, SAFE, note or secondary sale whose id is one the path creates
    itself (`round-1`..`round-5`, `pro-rata:...`) is now given a fresh id that no other row uses (`holder:round-1`,
    else `holder:round-1#2`, ...) and every reference to it is remapped: a secondary sale's `seller`,
    `payToPlay.participating` (the priced round and later rounds), a holder's `proRataGroup` and
    `noteProtections[].id`. Before, a sale from a renamed holder threw "no holder with id or name", a
    `participating` holder silently converted instead of participating, a pro-rata group split, and a holder that
    already had the id `holder:round-1` was shadowed by a holder `round-1` renamed to `holder:round-1` (a sale or
    participation went to the wrong holder). A secondary sale id with surrounding spaces is trimmed before the
    reserved-id check, as the cap table trims it.
  - `backend/test/lock.clock.test.ts`: comment only (the takeover test keeps its 1.5 s stale time from round 41).
- **QA round 41 fixes** (the Founder split panel's validation and weight wording, the dilution path's reserved ids,
  and the Windows retry fence):
  - The Founder split panel no longer rejects a valid `cofounder_split` result whose points all round to 0 at 4
    decimals (tiny positive scores: shares 33.33% / 66.67%, `totalPoints: 0`); `totalPoints` must now equal the
    sum of the cofounders' points (the Total row equals the Points column), each factor's `weightPct` must be its
    own share of the total weight, and vesting and schedule dates must be real calendar dates.
  - The Markdown document and the panel's factor weights now read a tiny positive weight as `<0.000001` and its
    share as `<0.01%`, matching the text report (round 40); names and titles collapse runs of whitespace
    (newlines, tabs) to one space in every output, so a name with a line break cannot split the text report's
    table.
  - `computeRoundPath` / `round_forecast`: a holder, SAFE, note or secondary sale whose id is one the dilution path
    creates itself (`round-1`..`round-5`, or starting `pro-rata:`) is renamed (`holder:`, `safe:`, `note:`,
    `secondary:`) as `computeCapTable` does for its own row ids. Before, a founder with id `round-1` shared the
    stage id with the round's investor: the cap table view's Later rounds table merged the two rows, and
    `round_forecast` showed the founder under the investor's name.
  - On Windows the lock fence is checked after each rename retry's backoff sleep, just before the next attempt
    (round 40 checked it before the sleep): the sleep grows to 250 ms, the fence's margin, so a retry could start
    a rename at the stale time; it now stops with `LockLost` at least the margin before it.
- **QA round 40 fixes** (no tool or UI change):
  - The dilution path (`computeRoundPath`) looks each carried row back up by the unique holder id
    `computeCapTable` gave it (new shared `resolveHolders`), instead of the id the raw holder was sent with. After
    round 39's unique ids, a repeated holder id found the last holder sent with it (the first holder took the
    other's pro-rata right and preferred terms in later rounds and in the exit after them) and a holder whose id
    collides with a reserved row id (`new-investors`, `option-pool`, `options-granted`) was not found at all
    (losing its preferred terms and pro-rata right from the second round on). Same table, same later rounds and
    exit payouts as with distinct ids.
  - The save fence is checked again before every Windows rename retry (`renameReplacing`'s `beforeRetry`): a
    Windows replace retried for up to 10 s while a reader holds the file open could outlive the lock's 10 s stale
    time and rename over a newer save; it now stops with `LockLost`.
  - `cofounder_split`: a cofounder whose weighted points are positive but round below 0.01% is warned that their
    share rounds to 0.00% (it said "no points from the weighted factors"); a positive factor weight too small for
    the display reads `<0.01%` / `<0.000001` instead of 0; and `totalPoints` (and the table's Total row) is the
    sum of the rounded cofounder `points`, so the Points column adds up (in the text, the Markdown and the
    Founder split panel).
- **Founder split panel in the cap table view**: when the assistant calls `cofounder_split` (round 39), the cap
  table view now shows the result at the top as a **Founder split** panel: tiles (cofounders, total points,
  vesting months with the cliff, fully vested date); the split table with each cofounder's title, weighted factor
  scores, points and share (always two decimals, total 100.00%; the table scrolls sideways inside its own box on
  a phone); the factor weights with each weight's share of the total; the shared vesting terms and dates; the
  monthly vesting schedule (cumulative % of the company vested per cofounder, one row per month, also scrolls
  sideways); the warnings; and the whole split as Markdown in a copyable block with **Copy Markdown** (clipboard
  API, with a select + execCommand fallback) and **Download .md**. New `cofounderSplitMarkdown(result)` in
  `@founderkit/core` writes that Markdown (split table, factor weights, vesting, monthly schedule and warnings;
  names, titles and warnings escaped) and `cofounder_split`'s `structuredContent` now carries it as `markdown`
  (the plain-text report for the model is unchanged; the tool count stays 37). New
  `frontend/src/ui/founder-split.ts` validates the payload strictly (`founderSplitFromPayload` /
  `founderSplitAfterResult`): shares must sum to 100 (basis points to 10000), the weights to 100%, and the
  schedule must match the vesting period month for month and name for name, its totals the sum of the rounded
  cofounder values; a malformed payload never reaches the panel, a text-only result is ignored, any other
  structured result clears the panel, and the view's own saves keep it; `UiContext.founderSplit` carries it.
  Every value is escaped (no `innerHTML`). The demo has a canned question and `app.html?demo&foundersplit`; the
  demo check runs the question, Copy Markdown and the panel at 390 px (86 checks).
- **HTTP transport hardening** (`backend/src/http.ts`; `backend/src/index.ts` is now a thin CLI wrapper): the
  server checks `Host` and `Origin` before every path (so `/health` and CORS preflights are guarded too) and
  sends CORS headers only to allowed origins, reflecting the request's own origin instead of any `Origin`. A
  request with a foreign `Origin` gets `403` and no CORS headers (browsers on `localhost`, `127.0.0.1`, `[::1]`
  and any `--allowed-hosts` hostname work; non-browser clients send no `Origin`). `--allowed-hosts` accepts
  hostnames with or without scheme, port or path and is case-insensitive; `*` is not a wildcard. Explicit
  timeouts: headers 30 s, whole request 120 s (`408`), checked every 5 s; bodies over 4 MiB get `413` with
  `connection: close`. `/health` answers only `GET`/`HEAD` (`405` otherwise). `--port 0` logs the port the OS
  bound, an invalid `--port` and a port already in use exit 1 with a plain message instead of a stack trace, and
  `SIGINT`/`SIGTERM` closes idle keep-alive sockets at once and force-closes anything still open after 3 s.
  Stateless sessions (no `Mcp-Session-Id`, `GET`/`DELETE` on `/mcp` are `405`) and error codes (400 parse,
  400 `-32600`, 405 method, 406 Accept, 413 body, 415 Content-Type, 403 host/origin) are covered by new tests.
- **QA round 39 fixes** (no tool or UI change): `computeCapTable` now makes holder ids unique (the first keeps
  its id, a repeated one becomes `holder:<id>`), so a what-if that sends two holders with one id no longer merges
  their pro-rata claims or shares row ids; a holder id that collides with `options-granted`, `option-pool` or
  `new-investors` is prefixed too. `monthName` no longer throws on a non-YYYY-MM string, and `readFinancials` and
  `readSubscriptions` refuse an unreadable `month` / `currentMonth` with an error instead of throwing or looping
  forever (`month: 'garbage'` ran the month loop until out of memory). `ocfNumeric` and the OCF export write
  whole share counts from 1e21 up with every digit instead of `1e+22` (which OCF 1.2.1 refuses).
- **Crashed saves leave no temp files behind, and the save fence is tighter**: a save that died between writing
  its temp file and renaming it used to leave `workspace.json.<pid>.<id>.tmp` for ever (litter; the workspace was
  never touched). Each save now removes such leftovers under the lock before writing: one from this boot whose
  pid no longer runs, or any older than 10 minutes (temp files now record the boot, as the lock does, so a pid
  from another machine or a shared drive is not trusted). A save whose lock is within 250 ms of the 10 s stale
  time is refused (`LockLost`) instead of renaming where another process could take the lock over; and the lock
  is checked before an unreadable workspace file is moved aside, so a newer save is never moved to a backup.
- **Cofounder equity split** (new read-only tool `cofounder_split`; `cofounderSplit` in `@founderkit/core`):
  split founder equity among 2 to 12 cofounders from weighted factor scores. Each cofounder gives `scores` 0 to
  10 on `role`, `commitment`, `idea` and `capital` (a factor left out counts as 0), and `factorWeights` sets how
  much each factor counts as relative weights (e.g. `{ role: 40, commitment: 35, idea: 25 }`); omitted, every
  factor someone scored above 0 weighs 1, and a factor left out of `factorWeights` weighs 0. Points are the sum
  of (weight x score); each share is rounded to 0.01% by largest remainder (`apportion`, ties to the earlier
  cofounder) so the percentages add up to exactly 100 (`basisPoints` sum to 10000). Shared vesting (`startDate`
  default today, `cliffMonths` default 12, `totalMonths` default 48) gives the cliff date, the first vest date,
  the fully vested date and a monthly schedule of each cofounder's cumulative vested percent of the company.
  Warnings cover a 0% cofounder, a 50/50 split or exact 50% stake, a stake of 85% or more, a stake under 5%, a
  weighted factor nobody scored, scored factors given no weight, a missing score, no cliff, a cliff equal to the
  period and a period under 12 months. Text: a split table, factor weights, vesting terms, the monthly table and
  the warnings; `structuredContent` is `{ cofounders, totalPoints, factorWeights, vesting, schedule, warnings }`.
  Reads nothing from the saved workspace and changes nothing (read-only, no `save` field); no view change.
- **Share rounding in the view follows the workspace state** (`frontend/src/ui/share-rounding.ts`): share counts
  are whole numbers from 0 to 10^13, and the view used to round only a fraction typed in a share field. A workspace
  that arrives with a fractional share count (a host result from an older server, a hand-made result, the demo
  `?fractional` state) is now rounded on arrival — holders, options granted, unissued pool, option grants and
  their exercises, secondary sales, a round's and later rounds' pool top-up shares — with the same message under
  each field and the rounded counts in the status line ("Share counts are whole numbers: … 2.5 → 3."). A typed
  fraction and a state change use the same message. The ownership percentages stay rounded per row to match the
  assistant's summary (`apportion()` is still not used by the view; call 12, review 2026-12-13). No tool or
  server change.
- **Frontend view QA hardening** (accessibility, long text, empty states, themes, rounding display): 80-character
  names with no spaces (company, holder, investor, SAFE, round, offer) wrap instead of widening the page
  (`overflow-wrap: anywhere` inherited from `#app`, `min-width: 0` on the header title and pipeline columns,
  overview cards single-column at 360 px and below), and the secondary sale and option grant editors get the
  wrapping row layout the notes editor has. The term sheet comparison chart axis names the payout difference
  instead of a mislabelled "sale price from -$… to +$…"; metric grades on the overview card carry their grade word
  (`(great)`), so colour never carries it alone; a tiny real founder stake reads "<0.1%" on the overview as on
  the cap table. The empty cap table keeps its editor open and focused after its first shareholder, and opens it
  when no holder has shares; closing the cap table audit returns focus to the cap table tab; the overview's
  "Nothing entered yet" banner now shows only when nothing has been entered anywhere it reports on (payroll,
  hires, SAFEs, notes, grants, the pool, a round, later rounds, offers, secondaries, a pipeline target or round
  name, a non-MRR metric or an update all count). New `frontend/test/accessibility.display.test.ts` (named
  controls, scoped tables with captions, focusable named scroll boxes, labelled SVGs, unique ids, resolving ARIA
  references, heading order, roving tabs, no negative zero, light/dark CSS token parity, no hard-coded colour)
  and `frontend/test/overview.display.test.ts`; the browser check adds the update view, the three cap-table
  panels, the what-if banner and the empty workspace to its responsive/a11y/axe sweeps, plus a long-text suite.
- **SAFE and note scenarios** (new read-only tool `safe_scenarios`; `safeScenarios` in `@founderkit/core`): what
  one SAFE or convertible note converts to at 1 to 10 next-round pre-money valuations (default 0.5x, 0.75x, 1x,
  1.5x and 2x its valuation cap). Pick a saved SAFE or note by `id` or 0-based `index` (SAFEs first, then notes;
  with neither, the first SAFE, else the first note), or give a hypothetical inline with `type` (`safe post-money`,
  `safe pre-money` or `note`) and `amount`, plus `cap`, `discountPct`, `interestRatePct`, `issueDate` and
  `maturityDate` as they apply; a hypothetical is added alongside any saved SAFEs and notes. No new math: each
  valuation is a priced round on the saved cap table run through `computeCapTable`, with the saved round's
  investment, option pool terms and close date reused unless `investment` / `closeDate` is given (with no round at
  all, the conversion is shown with no new money); later rounds and offers are left out. Per valuation:
  `pricePerShare` (pre-money / pre-round fully diluted shares), `conversionPrice` (the model's conversion price:
  lower of the cap price, discount price and round price), `shares`, `ownershipPct` (fully diluted after the
  round) and `binding` (`cap`, `discount` or `round`). Text: a heading, an aligned table and notes on the round,
  the note's interest and maturity and what binding means; `structuredContent` is `{ instrument, scenarios,
  notes }`. Empty cap table or no SAFE or note gives a clear message; bad inputs return an error. Read-only (no
  `save` field); no view change.
- **Cap table audit panel in the cap table view**: when the host hands the view a `cap_table_audit` result, the cap
  table view shows a **Cap table audit** panel at the top — the counts (errors, warnings, info) as tiles, the
  findings grouped by severity (errors, warnings, info) with each message, code and the holder or field it
  concerns, and a "No problems found" clean state (or that the cap table is empty). **Close** hides it
  (`audit-dismiss` shell action) and any other assistant result clears it, like the draft term sheet panel; the
  view's own saves keep it and a text-only result is ignored. `structuredContent` now also carries `empty`
  (`true` when the cap table has nothing to audit). Demo: a canned "Audit my cap table…" question and
  `app.html?demo&audit`.
- **Financials CSV export** (new read-only tool `export_financials_csv`; `exportFinancialsCsv` in
  `@founderkit/core`): one CSV download for the founder's numbers, `kind` required: `runway` (the `runway_table`
  rows under `month,cash,revenue,costs,netBurn,endCash`, month 1..N default 12, at most the horizon; option
  exercise cash in cash today), `cap_table` (exactly the `export_cap_table_csv` text and column order, reused),
  `vesting` (every option grant of `vestingSchedule` month by month under `grantId,holder,month,date,shares,vested,unvested`;
  a grant without vesting has one row with all shares vested) or `all` (one CSV with a `# runway`, `# cap_table`
  and `# vesting` section separated by a blank line). Optional `asOf` (YYYY-MM-DD, default today: file name and
  the vesting date) and `months` (1 to 120, runway rows shown). RFC 4180 quoting (the same helper as the cap
  table CSV), LF line endings with a final newline, plain numbers, ISO dates. Text: a short note, the CSV text
  and the CSV attached as a `text/csv` file named `<company>-<as of>.<kind>.csv`; `structuredContent` is
  `{ kind, rows, columns, csv }` (`rows` the data row count, `columns` the column names; for `all` the three
  sections added up and the columns without repeats). A bad `kind` is a clear error; an empty workspace (nothing
  saved for the requested kind) returns a short message per kind instead of a CSV. Read-only; no view change.
- **Hiring plan** (new read-only tool `hiring_plan`; `hiringPlan` in `@founderkit/core`): a month-by-month hiring
  plan on top of the saved runway plan and what it does to runway. Takes `hires` (0 to 20, each `{ role, salary,
  start }`: role or title, fully loaded monthly salary, and a start month 1 to 24 months from now or a `YYYY-MM`
  date in that window), optional `months` (1 to 36, default 18, overriding the saved horizon) and an optional `raise`
  (`{ amount, month? }`, a planned fundraise, month defaults to 1). The hires are added on top of the saved hires
  and the raise to the saved raises; the same `simulateRunway` as `runway_simulator` (no separate model) with
  option exercise cash from the cap table in cash today. Each month reports headcount (these hires on payroll),
  added monthly payroll, total monthly costs (payroll, opex and one-offs plus cost of revenue), net burn and ending
  cash; the summary gives the cash-out month and runway months with the hires, the same without the hires (the
  raise still applies to both) and the runway difference in months, and the totals give the payroll added over the
  whole horizon. Plain-text aligned table plus summary lines; `structuredContent` is `{ months, summary, totals }`.
  Invalid salaries, start months (including a `YYYY-MM` date before the current month or more than 24 months away),
  months or raises return a clear error. Read-only; nothing is saved.
- **Investor returns panel in the cap table view**: when the assistant calls `investor_returns` (round 35), the
  cap table view now shows the result at the top as an **Investor returns at exit** panel: a compact table with each
  investor's holder name and kind, the invested amount, the proceeds and multiple at every exit price, and its best
  and worst exit (multiple and price); then the totals rows (investors total with summed invested, proceeds and
  multiple; founders and common with no invested amount or multiple; all holders with the total proceeds at each
  price), a one-line best/worst exit summary and the notes. The table scrolls sideways inside its own box on a phone
  (390 px), and every colour comes from the light/dark tokens. New `frontend/src/ui/investor-returns.ts` validates
  the payload strictly (`investorReturnsFromPayload` / `investorReturnsAfterResult`): arrays must match the exit
  prices, numbers must be finite and in range, investor kinds must be known; a malformed payload never reaches the
  panel, a text-only result (no `structuredContent`) is ignored, any other structured result clears the panel, and
  the view's own saves keep it; `UiContext.investorReturns` carries it. Every value is escaped (no `innerHTML`). The
  demo has a canned question ("If we sell for $5M, $10M or $25M, what does each investor make on their money?") and
  `app.html?demo&investorreturns`; the demo check runs the question and checks the panel at 390 px (84 checks after the round-38 merge; 82 on the branch).
- **Cap table audit** (new read-only tool `cap_table_audit`; `auditCapTable` in `@founderkit/core`): a health
  check of the saved cap table that lists the problems a founder should fix before an investor sees it, each
  with a severity (`error`, `warning` or `info`), a code, a short message and the holder or field it concerns.
  Checks: holders with zero, negative or invalid shares; duplicate holder names (info); `optionsGranted` not
  matching the sum of the option grants; the model's fully diluted total and ownership percentages against the
  sum of its rows (percentages only when the model's own numbers disagree; differences of 0.05 points or less are
  display rounding); a priced round whose post-money, price per share, new investor shares or new-investor and
  pro-rata rows do not reconcile, or whose pool does not reach its percent target (a target the existing pool
  already exceeds is a warning); option grants whose strike is above the round price (warning), grants already
  fully vested (info), and exercised shares that are a separate row from a holder of the same name in the
  holdings list (warning); SAFEs and notes whose valuation cap is below the current pre-money (info), a valuation
  cap and discount both set (info), and a note whose maturity date has passed (warning); and an unissued option
  pool below 1% of fully diluted shares (warning). A cap table the model cannot price is a `model_error` error
  and the raw checks still run. Optional `asOf` (YYYY-MM-DD, default today) for note maturity and option vesting.
  Text: findings grouped by severity with a one-line summary ("2 errors, 1 warning, 3 info — fix the errors
  before sharing"), "No problems found" when clean, and a clear message on an empty cap table.
  `structuredContent` is `{ ok, empty, counts: { error, warning, info }, findings }`; `ok` is true when there are
  no errors and `empty` is true when the cap table has nothing to audit. Read-only (no `save` field); the cap table
  view shows the result in the Cap table audit panel.
- **Draft term sheet panel in the cap table view**: when the assistant calls `term_sheet_draft`, the cap table view
  shows the draft at the top — the round numbers (round, investor, amount, pre-money, price per share, post-money,
  new shares, fully diluted shares before and after, option pool after), the ownership table before and after with a
  Total row, the key terms with their plain-English notes (from `termSheetKeyTermNotes`, the same function that
  writes the Markdown), any modeler warnings, and the whole Markdown in a read-only block with **Copy Markdown**
  (clipboard API, falling back to select + `execCommand`; copies `structuredContent.markdown` exactly) and
  **Download .md** (saved through the host or from the page). A text-only result (no `structuredContent`) is
  ignored and a malformed payload never reaches the panel; any other model result clears it and the view's own
  saves keep it. The web demo has a canned "Draft a term sheet…" question and `app.html?demo&termsheet`; the demo
  check covers the panel and its Copy Markdown button and the panel at 390 px. Tests:
  `frontend/test/term-sheet-panel.test.ts` (10), `code/test/term-sheet.test.ts` (+2 for the shared key-term notes),
  `backend/test/server.e2e.test.ts` (the result carries the workspace and opens the captable view).
- **Draft term sheet** (new read-only tool `term_sheet_draft`; `buildTermSheetDraft` in `@founderkit/core`): a
  Markdown draft term sheet for the next priced round, to hand to a lawyer, plus the computed numbers. Takes the
  `cap_table_modeler` round inputs (`preMoney`, `investment`, `poolTopUp` `{ shares }` or `{ percentOfPost }` or
  `targetPoolPct`, `liquidation`, `proRataPct`, `payToPlay`, `investor`, `roundName`, `closeDate`) and the stated
  terms `antiDilution` (`broad-based` default, `narrow-based`, `full-ratchet` or `none`) and `boardSeats`
  (`{ total, investor, founder?, independent? }`). The draft has a header (company name from the saved profile, a
  `[DATE]` placeholder), the round (amount, pre-money, price per share, post-money, fully diluted shares before and
  after, new shares, option pool top-up), the ownership table before and after the round (every holder, options,
  converting SAFEs and notes, the unissued option pool, pro-rata purchases and the new investor) from
  `computeCapTable` (no separate math: the round replaces any saved priced round, SAFEs and notes convert as in the
  modeler), and a key terms section with one-line plain-English explanations and the current value of liquidation
  preference, option pool, anti-dilution, board seats, pro rata and pay-to-play, ending with a "not legal advice"
  line. Anti-dilution and board seats are stated terms only (the model applies anti-dilution to convertible notes,
  not to the round's preferred stock, and does not model board seats); the draft says so. User-supplied names are
  Markdown-escaped; bad inputs or a round that cannot be priced return an error. Text is the Markdown draft itself
  (`structuredContent` adds `company`, `round`, `ownership`, `terms`, `warnings`, `markdown`). Read-only; the cap
  table view shows the draft as a panel.
- **Investor returns across exit prices** (new read-only tool `investor_returns`; `investorReturns` in
  `@founderkit/core`): what each investor makes at 1 to 20 sale prices, built on `exitScenarios` (the exit waterfall;
  no separate math). Takes `exitPrices` (1 to 20 positive finite numbers) and optional `exitDate`. Investors are
  anyone who put money in: preferred holders, SAFE holders (Purchase Amount), note holders (principal, not
  interest), the round investor and pro-rata buyers. For each: `invested`, `proceeds` at each price, `multiples`
  (proceeds / invested, rounded to 2 decimals) at each price, and the best and worst multiple across the range with
  the price where each occurs (`bestMultiple`, `bestAt`, `worstMultiple`, `worstAt`). Common stock, founders,
  advisors, employees, option grants (a strike is an exercise cost) and any investor row with 0 invested are summed
  in a separate "Founders and common" total with no invested amount and no multiple. Text: a table (investor,
  invested, one column per exit price with the proceeds and multiple in parentheses, then the founders-and-common
  row), notes and a one-line best/worst summary; `structuredContent` is `{ exitPrices, investors: [{ holder, kind,
  invested, proceeds: [...], multiples: [...], bestMultiple, bestAt, worstMultiple, worstAt }], common: { label,
  holders, proceeds: [...] } }`. Read-only; no view change.
- **Month-by-month runway table** (new read-only tool `runway_table`; `runwayTable` in `@founderkit/core`): the
  same simulation as `runway_simulator` as a month-by-month series. It takes the simulator's plan fields (all
  optional: omitted fields keep the saved values; `hires`, `raises` and `oneOffs` replace the saved lists; nothing is
  saved and there is no `save` field) plus optional `months` (how many months to show, default 12, capped at the
  horizon). For each month 1..N: number, label (`YYYY-MM`), starting cash, revenue, payroll (including hires from
  their start month), opex, one-offs, raises, net burn and ending cash, plus a totals row over the whole horizon and
  the month the cash runs out (if any). Text: a compact aligned table with the summary lines (runway months and
  status, cash-out month, insights, and a note on cost of revenue when gross margin is below 100%);
  `structuredContent` is `{ months: [{ month, label, startCash, revenue, costs, netBurn, endCash }], cashOutMonth,
  runwayMonths }`, where `costs` is payroll + opex + one-offs + cost of revenue (so `costs - revenue = netBurn`). The
  cash in the bank includes the cash from option exercises on the cap table. On the bundled sample, omitted fields
  start blank, as in `runway_simulator`'s what-ifs.
- **Export the investor update as a file** (new read-only tool `export_investor_update`; `exportInvestorUpdate` in
  `@founderkit/core`; the investor update view's "Download investor update (HTML)" and "Download investor update
  (Markdown)" buttons): writes this month's investor update as one self-contained HTML file (inline CSS, no
  scripts, no external requests, print-friendly A4 `@page` and `@media print` rules) or a Markdown file. It holds
  the company name, the month, the key numbers with the change since the last update recorded as sent (rows with
  nothing entered left out, as in the email text), what became of last update's goals and asks that have a status,
  the highlights, lowlights, goals for next month and asks from the saved draft (an empty section says "None added
  yet."), the signoff, and a footer with the date. Every number and word comes from `buildInvestorUpdate`, the same
  builder as `investor_update` and the update view, so the files match the draft; the coaching flags are left out.
  HTML text is escaped (`escapeHtml`) and Markdown escapes `& < >` (and `|` in table cells), so a `<script>` in a
  company or highlight name is text; no link or external URL is made. The tool attaches the file as a `text/html`
  (default) or `text/markdown` resource, opens the investor update view, and takes optional `format`
  (`html`/`markdown`), `month` (YYYY-MM, default the month of `asOf`) and `asOf` (YYYY-MM-DD, default today).
- **Cap table what-if diff** (new read-only tool `cap_table_diff`; `capTableDiff` in `@founderkit/core`): compares
  the saved cap table with a what-if given the same fields as `cap_table_modeler` (`round`, `holders`, `safes`,
  `notes`, `optionGrants`, `secondaries`, `optionsGranted`, `optionPoolAvailable`, `laterRounds`, `exitDate`,
  `exitValue`, `dissolution`; there is no `save` field and nothing is saved). Omitted fields keep the saved values,
  `holders`, `safes`, `notes`, `optionGrants` and `secondaries` replace the saved lists, and `round` replaces the
  saved round (`null` removes it), exactly as the modeler's what-if; both sides run through `computeCapTable` (no
  separate math). Rows are matched by id first, then by name (trimmed, case-insensitive): each matched holder gets
  `beforeShares`, `afterShares`, `beforePct`, `afterPct` and the change (`deltaShares`, `deltaPct` in percentage
  points); holders only in the after state are `added`, only in the before state `removed` (a what-if round's new
  investor with a different name is a different holder from the saved round's); `totals` gives
  `fullyDilutedBefore`, `fullyDilutedAfter` and `newSharesIssued` (the net change). Text: a compact aligned table
  of the holders whose shares or ownership changed (before, after, delta), lines for added and removed holders and
  the totals, and a note when a what-if round replaces the saved one; `structuredContent` is `{ before, after,
  holders, added, removed, totals }`. Validation errors name the field (`round.preMoney`, `holders.0.shares`,
  `exitDate`, ...). Read-only; no view change.
- **Compare two runway plans** (new read-only tool `compare_runway_plans`; `compareRunwayPlans` in
  `@founderkit/core`): takes `a` (Plan A) and `b` (Plan B), two runway plans with the runway simulator's fields
  (`cash`, `monthlyRevenue`, `revenueGrowthPct`, `grossMarginPct`, `monthlyPayroll`, `monthlyOpex`, `opexGrowthPct`,
  `hires`, `raises`, `oneOffs`, `horizonMonths`), each field optional: omitted fields keep the saved values and
  `hires`, `raises` and `oneOffs` replace the saved lists, exactly as `runway_simulator` does; nothing is saved (on
  the bundled sample, omitted fields start blank as in the simulator's what-ifs). Both plans run through the
  existing `simulateRunway` with the option exercise cash from the cap table in cash today. For each side it returns
  runway months, the cash-out month and label, cash at the horizon (`endCash`), status and `defaultAlive`, total
  raised, total burn over the horizon (monthly net burn summed, excluding fundraises) and the first month it turns
  cash-flow positive (`breakevenMonth` / `cashFlowPositiveMonth`, null if never); `diff` is B minus A for each figure
  (null when only one side has a value; 0 when both are null) plus `lastsLonger` (`a`, `b` or `tie`). Text: a compact
  Plan A / Plan B table and the difference line; `structuredContent` is `{ a, b, diff }`. Validation errors name the
  side (`Plan A: ...` / `Plan B: ...`). Read-only; no view change.
- **Option vesting schedule** (new read-only tool `vesting_schedule`; `vestingSchedule` in `@founderkit/core`):
  each option grant's vesting dates and vested/unvested shares at a date, reusing `vestedShares` and `addMonths`
  (no vesting math of its own). Optional `grant` (a holder name or id, or a grant id; default every grant) and
  optional `asOf` (YYYY-MM-DD, default today). For each grant: grant date, total months, cliff, shares, strike
  price, exercised shares, `vestedAtAsOf`, `unvestedAtAsOf` and `schedule: [{ date, vested }]` — the cliff date
  (or month 1 without a cliff) then each monthly vesting date through the end of the period, with cumulative
  vested shares (whole shares, the same floor as the cap table). A grant without vesting dates is reported as not
  time-based (all shares vested, empty schedule). Text: a small table per grant (date, vested, unvested, exercised,
  % vested), the vested and unvested shares and percent at `asOf`, and notes before the cliff or before the grant
  date; a schedule longer than 60 dates is tabled at its milestones (structuredContent keeps every month);
  `structuredContent` is `{ asOf, grants: [{ holder, id, grantDate, totalMonths, cliffMonths, shares,
  strikePrice, exercised, vestedAtAsOf, unvestedAtAsOf, schedule }] }`. Says so when there are no grants or none
  matches. Reads the saved cap table and changes nothing.
- **CI: a Windows job on Node 24** (`.github/workflows/ci.yml`): a new `windows` job runs on `windows-latest` with
  Node 24 (the Node the release workflow and the dev machines run, as the sibling repos' windows-latest jobs do)
  and runs the whole gate as separate steps: `npm ci`, `npm run typecheck`, `npm run build`, `npm test` and
  `npm run demo:build`. The `os` matrix keeps Windows on Node 22. `setup --write` now retries replacing a host's
  config file on Windows when another process holds it open (EPERM/EACCES/EBUSY, as the workspace save already
  did), a corrupt workspace is moved aside through that retry, and `infra/git-install-check.mjs` no longer calls
  POSIX `find` or expects only the POSIX printed server line. Guarded by `backend/test/ci-workflow.test.ts` and
  `backend/test/windows-portability.test.ts`.
- **CI: the macOS job runs on an Intel runner** (`.github/workflows/ci.yml`): the `os` job's macOS entry is now
  `macos-15-intel` (GitHub's standard Intel macOS runner, free for public repositories) instead of `macos-latest`
  (a macOS arm64 image). On 2026-12-23 every macOS job on main was cancelled at 15m01s before a runner was
  acquired (GitHub's arm64 macOS pool was out of capacity; the job ran 0 steps), while the same job passed in
  1m45s every time it got a runner. The job still runs the whole `npm run verify` on macOS and Windows (no test
  removed or skipped) and now has the same 20-minute ceiling as the Linux verify job.
  `backend/test/ci-workflow.test.ts` guards the configuration.
- **Multi-round forecast** (new read-only tool `round_forecast`; `roundForecast` in `@founderkit/core`): where
  ownership goes across 1 to 5 future priced rounds, applied in order to the saved cap table with the same
  priced-round model as `cap_table_modeler` (`rounds`: each `{ preMoney, raise, poolPct?, investor? }`, `raise` new
  money, `poolPct` 0 to 30 of post-money fully diluted). Each round is priced on the fully diluted shares the round
  before it leaves (SAFEs and notes convert in the first round; a saved round and saved later rounds are replaced;
  offers and secondary sales are left out), so price per share compounds. Each round reports pre-money, raise,
  post-money, price per share, new shares, and every holder's ownership before and after that round (existing
  holders, converted SAFEs and notes, options, the unissued pool, earlier rounds' investors and that round's new
  investor), plus the founders' total dilution from today to the last round. Text: a table of each round's terms,
  a table of every holder by round (Today and after each round) and the founders' dilution line;
  `structuredContent.rounds` is `[{ preMoney, raise, postMoney, pricePerShare, newShares, holders: [{ holder,
  before, after }] }]`. A single round matches `round_scenarios`.
- **Printable one-page company summary (HTML)** (new read-only tool `export_summary`; `exportSummaryHtml` in
  `@founderkit/core`; the overview view's "Download company summary (HTML)" button): writes one self-contained
  HTML file (inline CSS, no scripts, no external requests; opens in any browser or prints to PDF) with the company
  name; the cap table ownership table (holder, shares, % fully diluted, after the last modelled round); the option
  pool (granted, unissued, total); the latest round (amount, pre-money, post-money, price per share); runway
  (months, cash-out date, default alive or dead, cash and net burn) when runway numbers are entered; the key
  metrics that are filled in (MRR, growth, customers, burn multiple, round committed and the graded SaaS metrics);
  and a footer with the date. Every figure comes from the same functions as the views and text summaries
  (`computeCapTable` / `computeRoundPath`, `simulateRunway` with option exercise cash, `updateFigures` /
  `updateRows`, `computeMetrics`), so the numbers match; all text is HTML-escaped (no XSS from company, holder or
  round names); empty sections say so in words. `<style>` is print-friendly (A4 `@page`, `@media print`, no breaks
  inside sections or table rows). The tool attaches the file as a `text/html` resource and opens the overview
  view; `asOf` (YYYY-MM-DD) defaults to today.
- **Round scenarios across valuations** (new read-only tool `round_scenarios`; `roundScenarios` in `@founderkit/core`):
  takes `raise` (the new money, more than 0), `preMoneys` (1 to 20 positive finite pre-money valuations), optional
  `poolPct` (unissued option pool after the round as a percent of post-money fully diluted, 0 to 30) and optional
  `investor` (the new money's name, default "New investor"), and prices the same priced round as `cap_table_modeler`
  at each valuation on the saved cap table (SAFEs and notes convert in it; a saved priced round is replaced for the
  scenarios; later rounds, offers and secondary sales are left out). For each pre-money: `pricePerShare`
  (pre-money / fully diluted shares before the round), `newShares` (every share the round issues: raise / price),
  `postMoney`, and the ownership before and after the round for every existing holder, the new investor and the
  unissued pool. Text: an aligned table of valuations by key holder, the new investor and the pool, the ownership
  before the round and the new investor's percent at each valuation. `structuredContent.scenarios`:
  `[{ preMoney, postMoney, pricePerShare, newShares, holders: [{ holder, before, after }] }]`. Validates raise,
  pre-moneys, poolPct and investor with clear errors; changes nothing.
- **Cap table CSV export and round-trip import** (`export_cap_table_csv`, `import_cap_table_csv`,
  `fk_import_holders`, the cap table view and the web demo): export the shareholders and option grants as CSV under
  one fixed header and column order (`type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound`):
  a `holder` row per shareholder (id, name, kind, shares) and an `optionGrant` row per grant (id, holder, kind,
  shares, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound), with RFC 4180 quoting for names
  containing commas, quotes, newlines or edge spaces. `import_cap_table_csv` (preview first; `save: true`
  replaces), `fk_import_holders` (`capTableCsv`, or a `csv` with the exported header) and the view's CSV box read
  the same CSV back to the same holders and option grants with their ids; CRLF, a UTF-8 BOM, blank lines, the known
  columns in another order and omitted optional columns are accepted. Unknown, duplicate or missing headers, a bad
  number, kind, date, type or vesting combination, `exercised` above `shares`, duplicate ids and too many rows are
  refused with the line number (`Line N: ...`) and nothing is saved. The CSV does not carry preferred terms or pro
  rata rights (the reply names replaced holders that had them) or SAFEs, notes, the pool or rounds: OCF remains the
  whole-cap-table format. The cap table view gets "Download cap table CSV" beside "Download OCF package".
- **Option pool top-up before a priced round** (`cap_table_modeler`, the cap table view, the store): the priced
  round (and each later round) takes `poolTopUp`: `{ shares: N }` (N new unallocated option shares created
  immediately before the round closes) or `{ percentOfPost: P }` (size the new pool so the unissued pool after
  the round is P%, 0 to 50, of post-money fully diluted; the older `targetPoolPct` is the same percent rule).
  The new pool shares are issued pre-money, so existing holders (founders and earlier investors) bear the
  dilution; the new investors' ownership and the price per share are unchanged. The pool shows as the unissued
  option pool row (shares before and after, % of post-round fully diluted), in the summary text (fully diluted,
  pool %) and the view, and in the exit waterfall it is the same unissued pool as before (not a payable class).
  Validation: non-negative, one form only, percent at most 50, not together with a non-zero `targetPoolPct`;
  absent or zero leaves every number unchanged.
- **Exit scenarios across sale prices** (new read-only tool `exit_scenarios`; `exitScenarios` in `@founderkit/core`):
  takes `exitPrices` (1 to 20 positive finite numbers) and splits the saved cap table at each price through the same
  liquidation waterfall as `cap_table_modeler` — preferred/common split, participation and seniority, SAFEs before or
  after a priced round, convertible notes repaid as debt (principal plus interest accrued to `exitDate` when given),
  option grants paid their spread on vested unexercised options only (out of the money, nothing) with the strike cash
  to the company, exercised shares as common. For each price it returns the total paid to holders and each holder's
  proceeds, plus the multiple of invested capital where there is one (proceeds over preferred, SAFE, note or round
  money — a note's principal, not its interest — or over the strike paid to exercise an in-the-money option; common
  stock has none). Text: an aligned table of exit prices by holder and a second table of multiples, with notes on
  strike cash, note debt and vesting. `structuredContent.scenarios`: `[{ exitPrice, total, holders: [{ holder,
  proceeds, kind, invested?, multiple? }], strikeCash, stable }]`. Validates the prices with clear errors; changes
  nothing.
- **Option vesting** (`cap_table_modeler`, the cap table view, OCF export/import): option grants take `grantDate`,
  `totalMonths` (monthly vesting, 1/totalMonths a month) and `cliffMonths` (nothing vests before the cliff; the
  first cliffMonths all vest on the cliff date). Vesting is measured at the priced round's `closeDate`, else the
  exit date, else today (the cap table's as-of date); vested shares round down to whole shares. Vested and
  unvested are shown per grant (the table, the summary text, `OptionGrantOutcome.vested` / `unvested` /
  `vestedUnexercised` / `vesting`, and the result's `optionsVested`, `optionsUnvested`,
  `optionsVestedUnexercised`, `vestingAsOf`). Exercising more than the vested shares is refused with a clear
  message; the unvested part is not exercisable and is not paid a spread at an exit (the exit waterfall pays only
  the vested unexercised options, strike-0 grants included). A vesting grant carried into later rounds keeps its
  original schedule. Grants without `totalMonths` are fully vested, exactly as before. OCF: a vesting grant is
  exported dated its grant date with a monthly `vestings` schedule and imported back (`grantDate`, `totalMonths`,
  `cliffMonths`). Expiry, early exercise and tax are not modelled.
- **Option exercise cash carried into the runway and the exit; grants after a round's close**
  (`cap_table_modeler`, `runway_simulator`, `investor_update`, the cap table and runway views):
  - The cash the company receives from option exercises (`exercised x strikePrice`) is added to the cash in the
    bank today on the Runway view (and the overview and investor update), so runway months, cash-out month and the
    raise needed are computed from it; the runway says how much of the cash came from exercises.
  - The exit waterfall reports the company's option proceeds: `optionCash` already paid at exercise plus
    `strikeCash` withheld from in-the-money options at the exit = `companyProceeds` (the same exercised or not when
    in the money; after later rounds the exercise cash from the priced round is still included). Payouts plus
    `strikeCash` still equal the exit value. In a dissolution the exercise cash already received is part of the
    amount left to distribute (if not spent), so `companyProceeds` is the strike withheld at the wind-down only
    (QA round 29).
  - Option grants take `afterRound: true`: granted after the priced round's close out of the post-round pool — not
    in the round's pre-money (price, SAFE/note conversions, pool top-up unchanged), the unissued pool falls by the
    grant, the fully diluted total after the round is unchanged; refused when the grant exceeds the pool.
  - QA round 29 fixes: the Runway view's scenarios table counted the exercise cash twice (its Base case showed
    $1.08M for $1M + $40,000); the option grant editor's "After round" select was refused as a non-number; the
    tool descriptions name `afterRound` and the exercise cash, and the OCF export says an after-round grant is
    written as granted before the round.
- **Convertible note debt before a priced round: accrued interest** (`cap_table_modeler` with `exitValue` and
  `exitDate`; the cap table view's Exit date field): before a priced round a note is debt, now repaid its principal
  plus interest accrued to the exit date (Actual/365 Fixed, simple or the note's annual compounding), ahead of every
  SAFE and share, in a sale and in a dissolution. The interest is part of the cap table (the notes table and the
  summary show the days and interest) and of the exit split (pro rata to principal + interest if the exit is short);
  after a priced round the exit date does not matter (the notes have converted on interest to the round's close
  date). An exit date after the maturity date warns; an exit date before the issue date or no issue date accrues
  nothing; a date outside 1970-01-01 to 2100-12-31 is refused. Without an exit date the debt is the principal only,
  as before. View-only, like the exit value: nothing is saved. The exit text and the view label a pre-round note's
  take as debt (not a preference), and the cap table summary states the accrued interest and the debt.
  as before. View-only, like the exit value: nothing is saved.
- **OCF option grants round trip** (round 27): the export writes each grant for its whole shares at its strike and
  any exercised shares as an OCF exercise of the grant (`TX_EQUITY_COMPENSATION_EXERCISE`) into common stock issued
  from the plan at the strike; the import reads each outstanding option grant with its holder and exercise price
  into `optionGrants` (RSUs at strike 0; a package with no struck grant comes back as the plain total). Exporting
  after an exercise and importing it back now keeps the exit spread of the unexercised options, before and after a
  priced round. `exitPayoutFn` takes `dissolution` (the payout curve matches the dissolution waterfall); the cap
  table view's exit note says when every struck grant is fully exercised instead of "Ignores option strike prices".
  Defaults leave every existing number unchanged.
- **Option grants and exercise** (`cap_table_modeler`, `compare_term_sheets`, the cap table view and the web demo):
  the cap table takes `optionGrants`: each grant a holder, shares, strike price and any shares exercised (vesting is
  not modelled). When listed the grants are the granted options (their sum replaces `optionsGranted`). Exercising
  moves the exercised shares from Options granted to a new common row for the holder and pays
  `exercised x strikePrice` cash to the company: issued shares rise (the other holders' share of the issued stock
  falls), fully diluted ownership is unchanged (granted options were already counted). In the exit waterfall an
  unexercised option is paid its spread (common price less strike) when in the money and nothing when out of the
  money (left out of the common split); the strike on the in-the-money options is cash to the company
  (`strikeCash`), so payouts plus strike cash equal the exit value. Grants carry their strikes into the later
  rounds; exercised shares are common stock. The view shows an Option grants table and editor and the exit's
  Options take and strike note; the assistant's text gives the cash, issued vs fully diluted ownership and the
  in-the-money value or loss at the round price. OCF export writes one OPTION grant per grant entered at its
  strike and the exercised shares as common stock issued from the plan at the strike, with notes. Defaults leave every existing number
  unchanged.
- **Dissolution Event** (`cap_table_modeler` with `exitValue` and `dissolution: true`; the cap table view's Event
  select): splits the amount left when the company shuts down. Before any priced round each SAFE holder is paid its
  Purchase Amount back and never converts (YC post-money safe, section 1(c) "Dissolution Event"; user guide Q&A
  A.5), on par with preferred stock, junior to convertible notes as debt, senior to common, pro rata if the money is
  short; preferred stock, notes and common are split as in a sale, and after a priced round the split equals a
  sale's. The view labels the SAFE "Purchase Amount back", shows the dissolution note and filters the discount-only
  sale warning; the assistant's text reads "Dissolution at $X". View-only, like the exit value: nothing is saved.
  Defaults leave every existing number unchanged.

First published release. Not tagged or dated yet: it is published once the GitHub organization and the npm name
are settled (launch checklist in `docs/LAUNCH.md`). Everything that was listed as Unreleased on 2026-12-11 is part
of it.

- **Compare term sheets: pay-to-play, and the notes' round-20/21 terms** (`compare_term_sheets`, the cap table
  view and the web demo): each offer takes `payToPlay` (the round 21 provision): existing preferred holders priced
  down who do not participate convert to common or a lesser series (`convertTo`), participants keep their
  preference and buy their full pro rata share. The comparison shows the provision in words, each holder it
  converts or admits, a pay-to-play step in "what each term costs" (last in the fixed order) and the difference in
  ownership, preferences, sale proceeds and best-offer ranges; after the later rounds the conversion carries into
  them. The saved round's own provision is replaced by the offer's, as its liquidation terms are (omitted = none).
  A convertible note's anti-dilution (after the later rounds), MFN and annual compounding already applied to every
  offer through the cap table; the comparison now states each in its insights. Defaults leave every existing
- **Secondary sales** (`cap_table_modeler`, the cap table view and the assistant's text): the cap table can list
  `secondaries`: an existing holder sells shares to a buyer at a price per share (`pricePerShare`, or
  `atRoundPrice: true` for the round's price). The sale is modelled when the priced round closes (or today
  without a round): the money goes to the seller and none to the company; total shares, the round price, SAFE
  and note conversions, pool top-up, pro rata, anti-dilution and pay-to-play do not change. The buyer is a new
  holder row holding the seller's class: common stock, or the same preferred series with the money invested
  moved in proportion (total preferences unchanged). The view shows a Secondary sales table (seller, buyer,
  class, shares, price, proceeds, seller before -> after, buyer after), the buyer's row in ownership and the
  exit waterfall, and an editor; the assistant's text gives the proceeds and the seller's ownership before and
  after; the buyer and the seller's remaining shares carry into later rounds. Defaults leave every existing
  number unchanged.
- **Annual compounding on convertible notes** (`cap_table_modeler`, the cap table view and the web demo's note
  editor): `compounding: "simple"` (default) or `"annual"`. Annual compounds once for each full 365 days
  (Actual/365) and adds simple interest for the days left over: `principal x (1 + rate)^years x (1 + rate x rest /
  365)`. The view, the assistant's text and an insight state what compounding adds over simple interest; the note's
  preference is on the larger amount. OCF import reads `COMPOUNDING` with an `ANNUAL` accrual period as annual
  compounding (other periods are still listed as not imported), and export writes it back. Defaults leave every
  existing number unchanged.
- **Pay-to-play in a down round** (`cap_table_modeler`, the cap table view and the assistant's text): the priced
  round or a later round can carry `payToPlay`: existing preferred holders not in `participating` whose series is
  priced below their own price per share (`invested / shares`) convert to common stock, or to a defined lesser
  series (`convertTo: { name, multiple, ... }`): same shares, preference lost or reduced. Participating holders
  keep their preferred and buy their full pro rata share of the round. `appliesTo` limits the provision to named
  series. The dilution path, the view and the assistant's text show each holder's choice, the round's total
  preferences, founders' and existing holders' ownership with and against the same round without the provision,
  and the exit waterfall with "vs" without pay-to-play. Defaults leave every existing number unchanged.
- **Versioned UI preference key and dev replacement warnings**: layout and density are stored under
  `founderkit.ui.v2`; the unversioned key from older builds is migrated on first load and a key from a newer
  or unknown version is left unread with a notice in the status line. Registering a view, profile, toolbar
  item or non-reserved action id twice logs one dev-only warning naming the id and the replaced entry.
- **Anti-dilution and MFN on convertible notes** (`cap_table_modeler`, the cap table view and the web demo's note
  editor): a note can carry `antiDilution`: `none` (default), `broad-based` or `narrow-based` weighted average, or
  `full-ratchet`; if a later priced round prices below the note's conversion price, the conversion price falls by
  the industry formula (broad-based A = fully diluted pre-round capitalization including the option pool and all
  outstanding convertibles; narrow-based A = issued shares only) and the extra shares dilute existing holders, not
  the new investor. The dilution path, the view and the assistant's text show the new conversion price and
  shares, the difference against no anti-dilution, and founders' and existing holders' ownership with and without.
  `mfn: true` makes a note convert at the lowest price of any later note in the list (the lowest cap, the highest
  discount), and says when it changes nothing. OCF import/export carry a note's MFN flag; anti-dilution is listed
  as not carried. Defaults leave every existing number unchanged.
- **SaaS metrics from Polar** (`import_subscriptions` with `source: "polar"`, the Runway view's billing import menu, and
  the web demo's own-company mode): Polar's dashboard subscriptions export (Sales, Subscriptions, Export CSV; layout from
  Polar's open-source exporter) is read at its Net Amount, without tax and after the discount in force; Amount alone
  (tax included for tax-inclusive prices) and currencies without hundredths are refused, rows have no id and are named
  by line, a paused subscription stops at its current period end.
- **SaaS metrics from RevenueCat** (`import_subscriptions` with `source: "revenuecat"`, the Runway view's billing import menu,
  and the web demo's own-company mode): RevenueCat's documented Scheduled Data Exports Transactions feed (one row per
  transaction, named `store_transaction_id` + `renewal_number`, price `price_in_purchased_currency` from `start_time` to
  `effective_end_time`, normalised by `product_duration`); trials, one-time purchases, promotional, sandbox, family-shared,
  invalid and free rows are left out; missing `product_duration` or `effective_end_time`, several currencies and two
  versions of one transaction are refused.
- **SaaS metrics from Recurly** (`import_subscriptions` with `source: "recurly"`, the Runway view's billing import menu,
  and the web demo's own-company mode): Recurly's Subscriptions export (Analytics > Exports, version 7; columns from the
  documented table and the official export schema workbook) is read at `total_recurring_amount` (unit_amount x quantity +
  add_on_amount, in the currency's main unit), before coupon discounts (the export has no coupon column, so list prices
  must be chosen); the billing interval is read from the current billing period (calendar months or whole days), tax
  inclusive, ramp-priced and shipping rows are refused, canceled counts until `expires_at`, paused stops at `paused_at`,
  and `auto_renew` FALSE stops at `expires_at`.
- **SaaS metrics from Paddle and Lemon Squeezy** (`import_subscriptions` with `source`, the Runway view's "Import from
  your billing system" menu, and the web demo's own-company mode): Paddle's Subscriptions report (amounts without tax,
  after discounts) and a Lemon Squeezy subscriptions CSV (cents, before tax; totals that include tax are refused) go
  through the same MRR engine as Stripe; `import_stripe` stays as an alias.
- **SaaS metrics from Stripe** (`import_stripe`, the Runway view's "Import from Stripe", and the web demo's
  own-company mode): a Stripe Dashboard Subscriptions CSV export fills the scorecard's MRR, new, expansion,
  contraction and churned MRR, customers and new customers, computed month by month (UTC) as Stripe defines MRR
  (active and past_due, normalised to a month; trials, free, incomplete, paused and canceled excluded; per customer),
  with ARPA, logo churn and 12-month net revenue retention in the preview. Previews first, lists what it left out and
  why; refuses several currencies, coupons whose discount the export does not show (unless list prices are chosen),
  quantities whose unit price is unclear, and anything it cannot read one way.
- **Exit waterfall: a participation cap at or below the preference pays as non-participating.** Such a series can
  never participate (the cap counts the preference), but it was counted in a SAFE's Liquidity Capitalization in a
  sale before a priced round, which paid the SAFE more than the same series written as non-participating ($39.6M
  instead of $22M in the case the OCF round trip found). The split, the conversion choice and the grouping into
  series now use the terms as they pay; the cap table keeps the terms as written, with a warning.
- **Export the cap table as OCF** (`export_ocf`, the cap table view's "Download OCF package", and "Download the
  cap table as OCF" in the web demo's own-company mode): an Open Cap Table Format 1.2.1 package (manifest with MD5s,
  stakeholders, stock classes, stock plan, transactions) of shareholders, preferred terms, options and pool, SAFEs and
  notes, valid against the official schemas; importing it back gives the same cap table, ownership and exit split.
  What OCF cannot hold (pro rata rights, a note's maturity, uncapped participation, the modelled rounds) and every
  required field FounderKit does not record are listed in the export and in its manifest. An OCF import now keeps a
  participation cap at or below the preference as written (participating, capped there) instead of reading it as
  non-participating.
- **Protocol revision 2026-07-28 (stateless HTTP)**: the text for the model follows the capabilities each request
  declares in its `_meta` envelope, so a host that does not render the view gets the numbers-in-your-reply wording
  on that request; without an envelope the `initialize` capabilities decide, as before.
- **Import monthly financials** (`import_financials`, and Runway's "Import from your accounting tool"): cash,
  revenue and costs (and MRR) from a QuickBooks Online or Xero Profit and Loss and Balance Sheet exported to CSV, or
  a month-by-row CSV; a preview of every change first, what was not imported and why, refusals instead of guesses
  (amounts that read two ways, year totals, totals that do not add up to net income). A gross margin from cost of
  sales is kept to two decimals (the cents go into the other costs, so the burn is still costs minus revenue).
  Called with no files, `import_financials` opens Runway at its import panel, in sight, with the focus on the file
  input, for the founder to choose the files there.
- **Web demo**: a click on a button that drives the view before the view has loaded is held, said on screen, and
  done once it is ready (it used to do nothing, or be undone by the first dashboard).
- **Runway simulator**: fractional runway, cash-out month, default alive or dead, breakeven, an inline editor for
  planned hires, fundraises and one-off costs, four what-if scenarios, a monthly detail table and a cash chart that
  turns dashed once the projection depends on new funding.
- **Cap table**: post-money and pre-money SAFEs with caps and discounts, a priced round with an option pool
  top-up, founder dilution, per-share price and an exit sanity check. A fixed-point solve keeps SAFEs, pool and
  round price consistent. Shareholders can be imported from a CSV (name / shares, optional role), including Carta
  stockholder exports ("Stockholder Name" or "Stakeholder Name"), with line-numbered errors for rows that cannot be
  read.
- **Import from the Open Cap Table Format** (2026-12-17): the cap table view reads an OCF package (`.ocf.zip` or its
  JSON files), replays its transaction log and shows what will be imported (shareholders with preferred terms,
  options, pool, SAFEs), what is left out with its size (warrants, notes, SARs) and what was assumed, before it
  replaces the cap table. Packages whose records do not add up are refused with every problem listed.
  `fk_import_holders` takes `ocf` next to `csv`. Mapping and limits in `docs/ACCURACY.md`.
- **Convertible notes and pro rata rights** (2026-12-19): notes (principal, simple interest Actual/365 to the round's
  close date, pre-money cap, discount, maturity date with a warning when the round closes later) convert in the
  priced round next to SAFEs and the pool top-up; before a round a note is debt in a sale. Holders, SAFEs, notes and
  round investors can have pro rata rights (a take-up %), bought out of each round and shown in "Who buys the
  round". OCF import brings in simple-interest notes. Rules: `key_decisions/2026-12-19-convertible-notes-pro-rata.md`.
- **Investor update** (2026-12-20, round 6): a 15th tool, `investor_update`, a sixth view and an `investor-update`
  prompt. The monthly update to investors: every number from the workspace (cash, net burn, runway and cash-out
  month, MRR and growth, customers, burn multiple, the round's commitments) with the change since the last update
  recorded as sent, what investors will notice (a cash-out month that moved earlier or appeared, MRR that fell),
  highlights, lowlights and asks written by the assistant from the conversation, the email text, and a record of
  every update sent (`updates` in the workspace, never in read-only links). Checks: `docs/ACCURACY.md`.
- **What became of last month's goals and asks** (2026-12-20, round 6b): the update takes goals for next month; the
  next update lists the last one's goals and asks, the assistant says what became of each from the conversation
  (`follow_up`: done, partly, not done, dropped, with a note in the founder's words), and only those go into the email
  ("Goals from our November 2026 update"); open ones are flagged. Shown in the view, the tool's text and the web demo.
- **`npm run demo`** (2026-12-20): builds and serves the web demo on 127.0.0.1, so the quick start ends with something
  to look at. At phone width the demo brings the changed view into sight after a question and offers a button to
  the reply.
- **Tool annotations** (2026-12-20): every hint written out and pinned per tool; `founder_dashboard` and
  `fk_get_state` marked read-only and not destructive. A proposal to mark only data-removing tools destructive
  waits for the owner (`key_decisions/2026-12-20-tool-annotations-revisited.md`).
- **Compare term sheets** (2026-12-20): a 14th tool, `compare_term_sheets`, and a section of the cap table view.
  Two to four offers for the next round, each on the saved cap table: ownership, price, the effective pre-money
  (less the option pool top-up), payouts by sale price through each offer's preferences, the exact crossovers, the
  best offer by range of sale prices, the cost of each term one at a time, and a counter-offer at a chosen sale price
  (the pre-money, or the preference multiple, that would make the weaker offer as good). Offers are saved in the workspace (`capTable.offers`) and never put in read-only links. Rules and
  checks: `docs/ACCURACY.md`, `key_decisions/2026-12-20-term-sheet-comparison.md`.
- **What-ifs never borrow sample numbers** (2026-12-17): a `save: false` call on the untouched sample workspace starts
  from blank numbers plus the ones given, as a save does, instead of filling the rest in from the sample company.
- **Error results are shown** (2026-12-17): a failed tool call the host passes to the view now appears in the status
  line instead of leaving the last numbers on screen; `upsert_investor` date strings have a length limit.
- **Read-only links** (2026-12-17): "Share a read-only link" in the view puts the runway, cap table and metrics (never
  the investor pipeline) in a link's `#` part; the browser demo opens it as an in-memory copy that saves nothing and
  leaves the reader's own demo workspace alone. No server stores or sees the numbers.
- **Later rounds** (2026-12-17): up to four priced rounds after the first (`laterRounds` on `cap_table_modeler`, an
  editor and a dilution path table in the view), each starting from the cap table the round before it left; the
  exit waterfall is split after the last round, every series keeping its own preference. Checked by hand, against a
  closed form, and against @1984vc/cap-table (an independent engine) on 510 later rounds.
- **SaaS metrics scorecard**: eight graded metrics with formulas and benchmarks, plus ARR, CAC, ARPA and LTV as ungraded context.
- **Fundraising pipeline**: seven-stage board, committed versus target, weighted coverage, follow-up nudges for
  stale conversations and overdue next-step deadlines, add and update investors from chat or the board.
- **MCP App view**: single self-contained HTML, light and dark themes, phone width, `ui://` resource, app-only
  save tools, model-context updates after edits, and an `?autoplay` demo mode for recording the 15-second pitch.
- **Pluggable UI layer**: views and layouts register themselves in `frontend/src/ui/`; two layouts ship
  (`classic` tabs and `briefing` summaries). `?ui=` / `?density=` override the remembered preference; keyboard
  arrow navigation, focus/caret retention across saves, and a contributor guide (`docs/UI_LAYER.md`).
- **Server**: stdio and Streamable HTTP transports (the HTTP transport serves both the 2024-2025 and 2026-07-28
  protocol eras), a single JSON workspace with atomic writes, sample company on first run, three MCP prompts,
  text-only fallback for hosts without MCP Apps support.
- **Tooling**: test suites for the core math, the workspace store and an end-to-end stdio flow, a browser
  self-test host, Docker image and compose file, devcontainer, GitHub Actions CI.

### Added before release

- **Your first edit adopts the sample**: editing the sample company in the view (a field, what-if Keep, an
  investor or a CSV import) makes it your workspace in place. Every number is kept, the bundled company name
  becomes "My company", and neither the banner nor the assistant calls it sample data any more. Numbers given to
  the assistant still replace the sample, as before. `fk_save_section`, `fk_save_investor` and
  `fk_import_holders` reply with `adopted: true` when this happens.
- **SAFEs above half the company**: when SAFEs convert into more than 50% of the company, the cap table view and
  the assistant's summary show a warning (usually a typo, such as an extra zero). The terms are still priced,
  never refused.
- The SAFE table says that shares and prices are rounded for display only (whole shares, 4-decimal price) and
  that closing documents round each conversion down.
- **One-pager layout**: every section's summary on one page, with print styles; pick it from the new layout
  menu or with `?ui=one-pager`.
- **Concurrent-edit protection**: an edit in the view is refused, and nothing is written, when that section was
  saved somewhere else after the view loaded it (another chat, another window or a hand edit of the workspace
  file). The view says so and loads the saved numbers instead of silently overwriting them.
  `fk_save_section` and `fk_save_investor` take an optional `expectedRevision`, and every tool result carries
  `revisions`.
- **Row-level merge**: two windows editing *different* rows of one list (shareholders, SAFEs, hires, raises,
  one-off costs, investors) now both save; the second reply shows the merged list. Editing the *same* row in
  both is still refused, naming the row ("The shareholder "Ada" was changed somewhere else..."). Whole-list
  saves are still checked per section. Every list row now has a stable `id`; older workspace files
  get them on load (the same on every load) and keep them from the next save. `fk_save_section` takes `rows`
  and `fk_save_investor` takes `base`; saves that send whole lists work as before.
- **Field-level merge**: a single-field edit in the view (cash, a metric, options granted, the priced round, the
  pipeline target) now saves even when another window or chat changed *something else* in that section
  meanwhile, and the reply shows both. An edit to a field that changed elsewhere is refused and names it ("The
  cash in bank was changed somewhere else..."). `fk_save_section` takes `base`, the value each field had before
  the edit; without it a save is checked per section as before. The priced round counts as one field.
- **Smaller save replies**: the view's own saves (`delta: true`) return only the sections they changed, so a
  field edit on a large workspace (200 shareholders, 300 investors) replies with about 1 to 16 KB instead of
  about 166 KB. Model-facing tools are unchanged. Older views and servers keep working with full replies.
- **Inline field errors**: every refused value, clamped number and server rejection is shown under the field and
  linked to it with `aria-describedby`; errors also mark the field `aria-invalid`.
- **What-if Keep / Discard**: the what-if banner offers "Keep these numbers" (saves the scenario's section, and
  is refused if that section was saved elsewhere since the scenario was made) and "Discard what-if". Try it in
  the demo with `?whatif`.
- **View action registry**: a view can register its own actions and toolbar buttons (`registerAction`,
  `registerToolbarItem` in `frontend/src/ui/actions.ts`) without editing `main.ts`; built-in action ids are
  reserved, and a failing action shows an error instead of breaking the view.

- **Clear a metric back to blank**: emptying an entered metric input in the view (new or churned MRR, customers,
  new customers, sales and marketing spend, net burn) sets it back to "Not entered", and the metrics that need it
  show "No data" again. The assistant can do the same by passing `null` for any metric input except MRR
  (`saas_metrics_scorecard`); gross margin then returns to its 80% default. A `null` written into the workspace
  file by hand also reads as not entered (it used to become 0).

### Fixed before release

- **Exit payouts follow liquidation preferences** (2026-12-15): the exit split was pro rata, which overstated what
  founders and employees get in a small exit (a $6M sale of a company with a $3M 1x Series A showed founders $4M;
  they get $2.67M). It is now a liquidation waterfall: per series a preference multiple (default 1x),
  non-participating (default) or participating with an optional cap, and seniority (default pari passu); each series
  takes the greater of its preference or its as-converted share, decided series by series until no series would
  change its choice. SAFEs converting in a round get the round's terms on their purchase amount (YC Safe Preferred
  Stock); SAFEs in a sale before any round follow the YC Liquidity Event rules (YC's Example 1 questions 3 and 4
  are tests). The view's exit table shows how each holder is paid and the exit value above which each series
  converts; the round has fields for the terms; `cap_table_modeler` takes `exitValue` (not saved) and earlier
  preferred on a shareholder (`preferred: { invested, multiple, participating, participationCap, seniority, series }`).
  Workspace files without these terms load unchanged and get the standard terms. Sources in `docs/ACCURACY.md`.
  After an independent review the same night (`reviews/2026-12-15-waterfall-review.md`): cap tables with hundreds of
  separately entered preferred holders no longer take seconds to minutes (the solve was cubic, and every cap-table
  summary computed breakpoints); SAFEs in a sale before a round sit on par with the preferred whatever seniority
  number a lone series was given; a discount-only SAFE in a sale before a round gets a warning that it can take more
  than its money back.

- **Text answers on hosts without MCP Apps**: runway status reads "default dead" instead of "(default-dead)", a
  profitable plan says "cash-flow positive by $14K/month" instead of "net burn -$14K/month", a flat burn no
  longer "peaks at" the same number, a cap table with no round or SAFEs says "Founders hold 100%" instead of
  "go from 100% to 100% (0% dilution)", holders that round to 0% are left out of the top list, "1 investors" is
  "1 investor", an empty pipeline names its target, long follow-up lists end "and 167 more." instead of ", ....",
  and SaaS metrics are split into plain values and a graded line.
- **Two chats at once**: every chat starts its own FounderKit server, and two of them saving to one workspace at
  the same moment could overwrite each other's change (three processes making 25 saves each kept 27 of 75), and
  two conflicting view saves could both pass the "changed somewhere else" check. Saves now take a lock file next
  to the workspace (`workspace.json.lock`); a lock left by a crashed process is taken over. A failed write no
  longer leaves a temporary file behind. The lock names the boot it was written in, not the host name, which on
  macOS follows the network: after a crash and a network change the next save no longer waits up to 10 s.
- **Runway `requiredRaise`**: the "needs about $X of new cash" figure could be $1 short (about 0.4% of growing
  plans), so a plan funded with exactly that amount still said cash runs out. Cash-out is now judged to the cent,
  like every figure the runway reports.
- **CSV share counts**: "1,5" no longer imports as 15, "12 34" as 1234, "0x10" as 16, or "1.234,5" as 1.
  Separators must form real thousands groups (1,000,000, 1 000 000 or 10,00,000); anything else is refused with
  the line number.
- **Follow-up nudges**: a hand-edited date without zero padding ("2026-1-5") was read in the machine's time zone, so
  whether an investor showed as stale depended on where the server ran, and an overdue check compared text, so
  "2026-9-5" was never before "2026-10-01". Dates are now read as calendar days everywhere, and an unreadable
  deadline is no longer reported as overdue.
- **CSV banners**: a first line such as "# Exported from Carta, 2026-12-01" was split at its comma and taken as the
  header, so every real row failed. `#` lines before the first row are now skipped; a later row such as
  "#1 Fund,500" is still data.
- **Number display**: tiny negatives no longer print "-0%", "-0", "-0.0 mo" or "-0.00x"; $9,999.60 reads "$10K"
  like $10,000; amounts past the trillions read "$1,250T" instead of "$1250T", and absurd ones (past 10^18, from
  runaway growth over 120 months) read "over $1,000,000T" instead of an exponent like "$4.4e+41". Percentages and
  ratios past 10^18 read "over 10¹⁸%"; an exponent such as "4.6e+40%" was once cut to "4.586224706467439e+4%".
- **Amounts in cents**: sums of cents are not exact in binary, and three figures read the leftover. A first-month
  company (all of its MRR new this month) entering cents was graded "MoM growth 678287486224433152% (great)" and
  "Monthly revenue churn 3009363325222912% (poor)" in about 1 in 5 random cases; it now has no start MRR, so no
  growth, churn or NRR. Flat MRR in cents showed a burn multiple like "36650387592533336x" in about 1 in 3 cases;
  it is now "poor" with no number. A company whose revenue covered its costs to the cent read "not at breakeven
  yet" in about 1 in 10 cases while showing a net burn of $0; it is now "profitable". A round committed in full,
  in cents, read "weighted pipeline covers 100%" and "does not cover the target yet" in about 1 in 7 cases; it now
  covers its target.
- **Wording**: an empty pipeline says "Most rounds take 50 to 100 investor conversations" (it said "seed rounds"
  for a Series A too), and "$1M committed of the $8M target" replaces "of a $8M target".
- **Metrics nobody entered are not graded**: with only MRR entered, the scorecard graded "Monthly revenue churn 0%
  (great)", "MoM growth 0% (poor)" and "NRR 100% (good)" from blank fields. A metric whose inputs were never
  entered now shows "No data", gets no grade and says which input it needs; the blank inputs show as empty fields
  ("Not entered") instead of 0, and an entered 0 is still a value. New and churned MRR are both needed for
  growth, churn, NRR, quick ratio, burn multiple and magic number; expansion and contraction count as 0 when
  blank. The assistant's summary lists what to ask for, says when LTV or CAC payback rests on the default 80%
  gross margin, and lists grades that have no number (a quick ratio with no churn, a burn with flat MRR).
- **CSV headers**: "Stakeholder Name" and "Stakeholder" are read as the holder column, like "Stockholder Name".
- **CSV delimiters and European numbers**: a semicolon-separated file (Excel's CSV where the comma is the decimal
  mark) was split on commas, so "Lin;7,175,132" imported a holder "Lin;7" with 175 shares and no error. Semicolon
  and tab files are now read by their delimiter. "10.000" (ten thousand in Germany) was imported as 10 shares, and
  "12.500" as 13 with only a warning. A share count that reads two ways is now refused with its line number and
  both readings; "1.234.567" and "1'234'567" are read as whole numbers. A quote that never closes is reported
  with its line and the lines it swallowed, instead of "at the end of the CSV".
- **Cap table display**: each ownership and exit figure is rounded on its own, the same figure the assistant's
  summary gives, and each table ends with an exact Total row (100%). Equal founders read 33.3% each, never 33.4%
  next to 33.3%. A small real stake shows "<0.1%"
  instead of "0%", a share price below 0.0001 shows "under USD 0.0001" instead of "USD 0.0000", and fractional
  share counts no longer give a price like "USD 1e+23". A cap table with an option pool but no holder with shares
  is refused with "needs at least one holder with shares" instead of showing "Option pool 100%" and an exit that
  pays no one.
- **Ratio display**: metrics and other ratios from nonsense inputs (a sub-cent CAC against trillions) printed long
  but correct numbers such as "Magic number 1199999999999987.75x" or "MoM growth 10000009536652.3%". Percentages,
  multiples and payback now share pipeline coverage's ceiling: past 1,000 they read "over 1,000%", "over 1,000x" or
  "over 1,000 mo" (and "below -1,000..." below 1,000). This covers the metrics scorecard and overview, the investor
  update (growth, burn multiple, points and percent changes), the company summary, exit and investor-returns
  multiples, subscription NRR and the round price step. Computed values and grades are unchanged.
- **Pipeline coverage**: 99.6% of the target read "covers 100%" next to "does not cover the target yet"; it now
  reads 99%. A target of a few cents printed "Infinity%" or "7.07e+21%"; past 1,000% it now reads "over 1,000%".
- **Whole share counts**: a fractional share count (0.001 shares) was accepted, and a round on it was priced at
  "over USD 10¹⁸" a share. The tools now refuse one with "holders.0.shares: Use a whole number of shares (0 or
  more).", the view rounds it to a whole share and says so, and a fraction in a hand-edited file is rounded on
  load. CSV import skips a row whose shares round to 0 (with a note) and refuses one above 10,000,000,000,000,
  quoting the cell with what it reads as ("1e20" reads as 100,000,000,000,000,000,000).
- **Targets below one unit**: a pipeline target of $0.004 or $0.40 read "of the $0 target"; it now reads
  "of the <$0.01 target" or "of the $0.40 target", and so do committed amounts that small. In yen, won and other
  currencies without cents it reads "<¥1", not "¥0.40".
- **Two chats on a shared or synced folder**: a lock's age was read from its file time, which a network drive or a
  VM stamps with another clock. A clock 10 s ahead broke every live lock, so two saves could overwrite each other;
  a clock behind left a crashed machine's lock blocking saves. Ages are now measured on this machine's clocks, and
  a save whose lock was taken over (held past 10 s) is refused instead of overwriting the newer save.
- **CSV delimiter from several rows**: the delimiter was read from the first row only, so a comma file whose header
  or first row had an unquoted ";" or tab ("Name,Shares,Notes; internal") was split on it and every row failed.
  It is now chosen from up to 50 rows: a recognised header row decides, then the delimiter that splits every row
  with a steady number of fields. A file two delimiters read equally well is refused with its line ("Line 3: can't
  tell whether this file is separated by commas or semicolons...") instead of being guessed.
- **Currency codes**: "usd" or " eur" from the assistant display as "$" and "€", like "USD" and "EUR".
- **Read-only workspace folder**: a save there failed with "EACCES: permission denied, open
  '.../workspace.json.lock'", which reads like a lock problem, and a first run there, or a damaged workspace file
  there, failed every tool. A save now says "Not saved: FounderKit cannot write to <folder> (the folder is not
  writable, EACCES)..." (or that the disk is full), and reads show the sample without saving it, leaving any
  existing file as it is.
- **Smaller view**: the view file is about 7 KB smaller (2 KB gzipped), from build settings only.
- **Package**: `founderkit-mcp` no longer declares the MCP SDKs and zod as runtime dependencies. The server is one
  bundled file, so they were never used at runtime, but `npm install` fetched them anyway and an offline install
  of the tarball failed.
- **Pipeline saves on older files**: an investor without an `id` in a hand-edited or older workspace got a new
  random id on every load, so the pipeline's revision changed on each read and every pipeline edit from the
  view was refused as "changed somewhere else" until another tool rewrote the file. Missing ids are now derived
  from the row and stable across loads.
- **Cap table solve**: SAFE-heavy terms that do have a price (for example one uncapped SAFE at 99.5% of the
  pre-money) were refused as "cannot be priced consistently", because the solve stopped after 5,000 steps with a
  fixed 1e-7-share tolerance. It now uses a relative stop rule with an error bound and detects divergence early.
  Realistic cap tables are unchanged.
- **Exit split**: `exitPayouts` returned NaN or Infinity for a non-finite exit value; it now pays 0.
- **Runway insights**: a plan that is profitable today but burns again later (say a large hire in month 3) no
  longer says only "Runway is not the constraint"; it adds when the burn returns, how large it gets and the cash
  left at the end of the horizon.
- **Cap table**: pre-money SAFEs now include the round's option pool top-up in their cap price denominator, as the
  YC pre-money safe does, so the top-up no longer dilutes them. Example: $500K at an $8M pre-money cap ahead of a
  Series A with a 12% post-round pool now converts into 676,692 shares instead of 625,000. Cap tables without a
  priced round or a pool target are unchanged. (Approved by the owner on 2026-12-11; still to be confirmed against
  the YC pre-money safe text before launch.)
- **Tools**: misspelled or unknown fields are rejected with a list of valid fields instead of being dropped
  silently (a `valuationCap` typo used to save an uncapped SAFE). Save errors from the view name the failing
  field, tool descriptions say that lists replace the saved list, and every tool declares its read-only,
  destructive, idempotent and open-world hints.
- Hosts without MCP Apps support are asked to answer in text instead of being told a view is on screen.
- **View interactions**: committing a field by clicking a tab, a button or the next field now works on the first
  click, and Tab moves on after an edit. Clearing a number keeps the old value and says why instead of saving 0;
  numbers are clamped to the server's limits. A save response no longer pulls you back to another tab.
- **Accessibility**: view switches and repeated messages are announced, tabs and panels carry tab semantics,
  every row control names its row, tables have captions and row headers, metric formulas are in a disclosure
  instead of hover-only, and control borders meet 3:1 contrast.
- Focus lands on the new row after Add and on a sensible neighbour after Delete; the last row deletion can be
  undone, and "Start empty" asks for a second click before clearing everything.
- Enter adds an investor, and a half-typed investor survives re-renders.
- The sample banner no longer calls saved edits a playground; it says that the first edit makes the sample your
  workspace.
- One view that fails to render no longer blanks the whole screen.
- The Docker build context excludes local workspaces and host `node_modules`.
- The SAFE editor and the option pool note now explain caps and pool dilution correctly for both post-money and
  pre-money SAFEs.
- Cap table: impossible SAFE and round combinations (for example an uncapped SAFE larger than the pre-money) are
  rejected with an explanation instead of returning overflowing share counts and "0% owned" rows.
- Runway: one-off cash events count as activity, breakeven requires actual revenue, and the optimistic and
  pessimistic scenarios no longer invert for negative growth.
- "Today" and the first projected month use the machine's local calendar date, not UTC.
- Adding investors or naming the company no longer discards the sample; founder-added investors and the chosen
  name survive when real financial numbers replace it.
- Hand-edited workspaces with wrong-typed nested sections are repaired instead of breaking tools and views.
- Money formatting carries into the next unit ($1M rather than $1000K).
- The metrics summary and the scorecard agree on when the scorecard has no data.
- The view escapes values in the runway event editors.
- Stored UI preferences are type-checked; a stale or hostile localStorage value falls back to defaults instead of
  preventing the view from rendering.
- Edits keep focus and the caret instead of dropping them to the page; saves no longer rebuild the view just to
  show "Saving".
- Overview cards are reachable and operable from the keyboard.
- Light-theme grade tones meet WCAG AA at body size.
- CSV import asks before replacing an existing cap table, keeps the chosen mode and draft across re-renders, and
  reports skipped rows and notes.
- Draft (what-if) scenarios are read-only: field edits, add/delete rows, CSV import, adding investors and stage
  changes are refused instead of mutating local state.
- Frontend view-layer tests: config precedence and hostile stored values, render contracts, escaping, empty
  states, briefs and both layouts.
- Two concurrent loads that find a corrupt workspace no longer fail one of them; the losing request reuses the
  healed file and corrupt-file backups get unique names.
