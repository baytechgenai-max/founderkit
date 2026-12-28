# Accuracy: every formula, where it comes from, and how it is checked

FounderKit is a planning tool. This page lists each number it computes, the source of the formula, the checks that
compare it with something written independently of the code, and what it leaves out. "Checked" means the source was
read for this page; "not checked" means the formula is a common convention that was not compared with a primary
source. Nothing here is legal, tax or investment advice.

Last reviewed: 2026-12-28 (round 49: workspace file recovery — `parseWorkspaceFile` and the store's `Store.read` strip a leading UTF-8 BOM (as Windows Notepad saves) before reading JSON, so a BOM-prefixed export imports and a BOM-prefixed `workspace.json` loads its rows instead of being kept as corrupt (the bytes on disk stay until the next save); `repairWorkspace` leaves out a shareholder with an empty name, a SAFE or convertible note with an empty investor (the tool schemas require at least one character; an option grant row being filled in keeps its empty holder, as the view saves it) and lists them in the import's `Left out:` lines. No math changed. Code: `code/src/workspace-file.ts`, `backend/src/store.ts`, `infra/web-demo/host.js`.)

Last reviewed: 2026-12-28 (round 49 security hardening — exporters, templates, file loaders, zip/OCF parsing: CSV exports guard formula-leading cells (``= + - @``, tab, CR) with a leading single quote and the cap table and holders CSV readers undo it; `export_investor_update` Markdown escapes Markdown punctuation as `term-sheet.ts` does; input used as a table key in the CSV, financials, subscriptions and OCF loaders is looked up on own keys only; OCF import caps a package at 50 files, 25,000 records and 100 stock class splits, refuses `successorOf` cycles (a transfer loop used to hang it), Numeric values over 330 characters and echoes of long untrusted text cut to 60 characters, and replays the option pool in linear time; the zip reader refuses absolute and `../` entry names and duplicate file names and skips symlinks; `parseWorkspaceFile` enforces its 5,000,000-character limit; the workspace repair caps every list at the tools' limits. Tests: `code/test/security-hardening.test.ts` (28) and `backend/test/security-hardening.test.ts` (5). No formula or number changed.)

Last reviewed: 2026-12-28 (round 48: the cap table view's **Grant planner** panel runs `planOptionGrants` directly for its live plan (no separate math; defaults 48 months / 12-month cliff, blank as-of measured at today, blank strike = the saved round price per share else 0) and **Add … to my option grants** saves the plan's grants (resolved shares, strike, `grantDate`/`totalMonths`/`cliffMonths`, `afterRound`) into the saved `optionGrants`, carrying a saved plain `optionsGranted` total with no individual grants as one grant named `Options granted` at strike 0 (`optionsGranted` set to 0) and lowering `optionPoolAvailable` by the planned shares granted before the saved round (every planned share with no priced round, floored at 0), so the saved cap table gives the plan's after side (same fully diluted total, unissued pool and ownership as `plan.after`; `code/test/grant-plan.test.ts`). The panel's draft rows are view-only (not in the workspace JSON) and are seeded from an `equity_grant_planner` result via its `asOf` and each grant's `holder`/`shares`/`requestedPct`/`strikePrice`/`afterRound`/`totalMonths`/`cliffMonths`/`grantDate`. Code: `frontend/src/ui/grant-planner.ts`.)

Last reviewed: 2026-12-28 (round 48: workspace file — `exportWorkspaceFile`, `parseWorkspaceFile`, `export_workspace` and `import_workspace` write and read the whole workspace as one JSON file: the file an install keeps at `~/.founderkit/workspace.json` (two-space indented JSON ending in a newline — the same text `Store.write` writes) and the one the web demo's Export downloads (`founderkit-<company>-<date>.json`; the company name as a file-name part is lowercased Latin letters and digits, runs of anything else as one dash, no dash at either end, at most 40 characters, `company` when nothing is left). No new math: the file is the workspace object as stored and the counts are list lengths. An import is checked first — not JSON, not an object, a `version` other than 1, none of company/runway/capTable/metrics, or a section that is not an object is refused and nothing changes — then made whole by the store's own `repairWorkspace` (the same repair `Store.read` runs on a hand-edited or older file, so clamps, date drops and defaults are its rules), and rows it cannot read are left out and listed by list. Code: `code/src/workspace-file.ts`, `backend/src/tools/workspace.ts`.)
Last reviewed: 2026-12-28 (round 47 QA: equity grant planner — with a fixed `round.poolTopUp` `{ shares }`, shares granted before the round beyond the unissued pool (`optionPoolAvailable`) are not covered by a bigger top-up: they add to fully diluted shares before the round and dilute, and the warning now names the fixed top-up and those shares (before, it said a pool target topped the pool up again, which holds only for a percent target). What-if Keep asks for the whole saved workspace (`delta: false`) so keeping a starter scenario no longer leaves the other views blank. Code: `code/src/grant-plan.ts`, `frontend/src/ui/whatif.ts`, `frontend/src/ui/sync.ts`.)
Last reviewed: 2026-12-28 (round 47: equity grant planner — `planOptionGrants` / `equity_grant_planner` adds planned option grants (1 to 50; `shares` or `pct` of the saved cap table's fully diluted shares before the plan, rounded to whole shares 0.5 up; optional strikePrice, grantDate, totalMonths 0 to 600 with 0 = no vesting, cliffMonths, kind, afterRound) to the saved option grants and runs `capTableDiff` (no cap table math of its own), with the unissued pool lowered by the shares granted before the saved round and `afterRound` grants out of the post-round pool as in `computeCapTable`; a saved plain `optionsGranted` total with no grants is carried as one grant without vesting at strike 0; vesting comes from `vestingSchedule` at `asOf` (no separate vesting math; defaults 48 months and a 12-month cliff from `asOf`); pool `shortfall` = max(0, used - before); percentages are shares / fully diluted before and after, 4 decimals; strike defaults to the grant's, else the plan's, else the saved round's price per share, else 0. Code: `code/src/grant-plan.ts`.)
Last reviewed: 2026-12-28 (round 47: starter scenarios — `starterScenarios` / `starter_scenarios` are six named what-if scenarios of plain workspace-section data (a cap table, runway plan or metrics month for an example company, USD), listed by name or loaded as an unsaved what-if draft into their view. No math of its own: every number shown is computed by the existing models (`computeCapTable`, `computeRoundPath`, `simulateRunway`, `computeMetrics`) on a blank workspace holding the scenario's one section, so no saved or sample number mixes in; nothing is saved. Code: `code/src/starter-scenarios.ts`, `backend/src/tools/starter.ts`.)
Last reviewed: 2026-12-27 (round 46: the dilution path's with/without pay-to-play comparison reads a participant's pro-rata claim group from the holder (its `proRataGroup`, else its row id; a converted SAFE/note, buyer or exercised row is its own group; a carried purchase its creation group) and adds only that group's holder-claim take, so a labelled group keeps its comparison purchase and another claim sharing the id is not read; a carried pro-rata purchase is matched in the comparison run only by its creation take (group and claim kind), never by a shared id and name; and a later round's `payToPlay.participating` naming a carried purchase by its group's old id (`pro-rata:<old group>:<round>`) follows the renamed group (`holder:`, `safe:`, `note:`, `secondary:` or `group:`). Code: `code/src/rounds.ts`.)
Last reviewed: 2026-12-27 (round 45: the dilution path's secondary sale `seller` follows only holder and earlier-sale renames, a grant keeps the id `computeCapTable` gives it as sent so its exercised row (`exercise:grant:<id>`) does not drift when a renamed path id is freed, and the with/without pay-to-play comparison finds a carried pro-rata purchase by the take that made it — creation round, group and claim kind — and includes a carried participant's own pro-rata purchase in the comparison. Code: `code/src/rounds.ts`.)
Last reviewed: 2026-12-27 (round 44: the dilution path's with/without pay-to-play comparison reserves the same row ids as the main run and matches an outcome row by id and name, else by a unique name, and `reservePathRowIds` simulates the `pro-rata:<group>` and `option:exercise:<grant>` row ids the cap table creates before a secondary buyer's id. Code: `code/src/rounds.ts`.)
Last reviewed: 2026-12-27 (round 43: the dilution path's fresh ids avoid every string compared with row ids — holder and buyer names, pro-rata groups, and `participating` / `seller` / `noteProtections` ids — a holder's `proRataGroup` that is a path row id but names no row becomes `group:<id>`, and a renamed secondary buyer is remapped in a later round's `payToPlay.participating` and in a holder's `proRataGroup`; `safe_scenarios`' description says 1 to 10 pre-money valuations, matching its schema. Code: `code/src/rounds.ts`, `backend/src/tools/captable.ts`.)
Last reviewed: 2026-12-27 (round 42: the dilution path gives a renamed holder/SAFE/note/secondary row (id `round-1`..`round-5` or `pro-rata:...`) a fresh id no other row uses and remaps every reference to it — secondary sale `seller`, `payToPlay.participating`, `proRataGroup`, `noteProtections[].id` — so a sale, participation or pro-rata group names the same row as with ordinary ids and a holder that already had the prefixed id is not shadowed.)
Last reviewed: 2026-12-27 (round 41: `cofounderSplit` treats names and titles as single-line text (runs of whitespace collapse to one space, ends trimmed) before the length and duplicate checks; `totalPoints` is the sum of the rounded `points` and can be 0 for tiny positive scores, while the shares still come from the exact points; `cofounderSplitMarkdown` and the Founder split panel print a positive factor weight too small to show as `<0.000001` and its share `<0.01%`, as the text report does. The view validates `totalPoints` = the sum of the cofounders' points, each factor's `weightPct` = its share of the total weight, and real calendar dates. `computeRoundPath` / `roundForecast` prefix holder, SAFE, note and secondary ids that collide with the path's own row ids (`round-1`..`round-5`, `pro-rata:...`). Code: `code/src/cofounder-split.ts`, `code/src/rounds.ts`, `frontend/src/ui/founder-split.ts`.)
Last reviewed: 2026-12-27 (round 40 QA fixes: the dilution path matches each carried row back to its holder by the unique row id `computeCapTable` gives it (shared `resolveHolders`: the first row of a repeated id keeps it; a later duplicate, or one that collides with `new-investors`, `option-pool` or `options-granted`, becomes `holder:<id>`), so a duplicate or reserved holder id keeps its own preferred terms and pro-rata right in every later round and in the exit after them; `cofounder_split` `points` are 4-decimal weighted sums and `totalPoints` is the sum of the returned `points` (shares still use the exact raw points), so the Points column adds up; a cofounder with positive points under 0.01% is warned that their share rounds to 0.00% (no points keeps "no points from the weighted factors"); and a positive factor weight too small for the display reads `<0.01%` (share of total weight) or `<0.000001` (weight). Code: `code/src/captable.ts`, `code/src/rounds.ts`, `code/src/cofounder-split.ts`, `backend/src/summaries.ts`.)
Last reviewed: 2026-12-27 (round 40: the cap table view's founder split panel renders the `cofounder_split` result: each cofounder's share (two decimals), the factor weights, the vesting terms and cliff date, the monthly vesting schedule and the warnings come straight from `cofounderSplit` (the panel only formats them; no new math), and the Markdown behind Copy Markdown / Download .md is `cofounderSplitMarkdown` of the same result, so the panel and the document say the same thing. Code: `frontend/src/ui/founder-split.ts`, `code/src/cofounder-split.ts`.)
Last reviewed: 2026-12-26 (round 39: cofounder equity split — `cofounderSplit` / `cofounder_split` computes straight from the given cofounders, scores and weights (it reads nothing from the saved workspace): points = sum of (factor weight x score), a missing score counted as 0; weights default to 1 for the factors someone scored above 0 and a factor left out of `factorWeights` weighs 0. Shares are `points / total points` rounded to 0.01% by largest remainder (`apportion` in `code/src/format.ts`: floors, then the largest remainders get the leftover hundredths first, ties to the earlier cofounder), so basis points sum to exactly 10000 and no share moves by more than 0.01 from its exact value. Vesting is shared: nothing vests before the cliff month, at the cliff month `cliffMonths / totalMonths` vests, then `1 / totalMonths` each month through `totalMonths`; dates use `addMonths` (month-end clamping); schedule `vestedPct` = share x vested fraction to 4 decimals and `totalVestedPct` is the sum of those rounded values. Code: `code/src/cofounder-split.ts`.)
Last reviewed: 2026-12-26 (round 38: SAFE and note scenarios — `safeScenarios` / `safe_scenarios` run `computeCapTable` once per next-round pre-money valuation on the saved cap table (the saved round's investment, option pool terms and close date reused unless `investment` / `closeDate` is given; with no round, a negligible investment gives the cap table right after conversion with no new money), so there is no conversion math of its own: each scenario's `pricePerShare` is the round price, and `conversionPrice`, `shares`, `ownershipPct` and `binding` are the chosen SAFE's or note's `safeConversions` / `noteConversions` `price`, `shares`, `pctAfter` and `basis`. Default valuations are 0.5x, 0.75x, 1x, 1.5x and 2x the cap; a hypothetical is appended to the saved list, not saved. Code: `code/src/safe-scenarios.ts`.)
Last reviewed: 2026-12-26 (round 38: financials CSV export — `exportFinancialsCsv` / `export_financials_csv` writes the runway table, the cap table and option vesting as CSV, alone or as one file with three `# kind` sections; no new math: the runway rows come from `runwayTable` + `runwayTableMonthRows` on the same plan `runway_table` builds (`runwayWithOptionCash` puts option exercise cash in cash today), the cap table section is `exportCapTableCsv`'s own text, and the vesting rows are `vestingSchedule` (the cliff month then each vesting month; a grant without vesting has one row with all shares vested); numbers are plain, dates ISO, quoting RFC 4180 and line endings LF as export_cap_table_csv; read-only, nothing saved). Code: `code/src/financials-csv.ts`.
Last reviewed: 2026-12-26 (round 38: hiring plan — `hiringPlan` / `hiring_plan` reuses `simulateRunway` month by month (no separate model): the planned hires (0 to 20; role, fully loaded monthly salary, start month 1-24 from now or a `YYYY-MM` date resolved against month 1) are added on top of the saved hires and an optional planned raise on top of the saved raises; `headcount` and `addedPayroll` count these hires only, from their start month; total monthly costs are payroll (including all hires) + opex + one-offs + cost of revenue, so `costs - revenue = netBurn`; the comparison is the same plan without the new hires (the raise applies to both), runway difference = with minus without; `totals.addedPayroll` is the sum of the monthly added payroll over the horizon. Read-only; invalid salaries, start months, months or raises throw a clear error.) Code: `code/src/runway.ts`.
Last reviewed: 2026-12-26 (round 38: the cap table view's investor returns panel renders the `investor_returns` result: each investor's invested, proceeds and multiple at each exit price, best and worst exit, and three totals rows; the per-row figures come straight from `investorReturns` and the panel's only arithmetic is summing those rows for the investors total and adding the common row for all holders, with the total multiple = summed proceeds / summed invested; no new model math. Code: `frontend/src/ui/investor-returns.ts`.)
Last reviewed: 2026-12-24 (round 37: cap table audit — `auditCapTable` / `cap_table_audit` is a read-only health check of the saved cap table; every number it compares comes from `computeCapTable` (no separate math): holders with zero/negative/invalid shares, duplicate names, `optionsGranted` vs the grants, the model's totals and percentages (only when the model's own numbers disagree; 0.05 points or less is display rounding), round reconciliation and the pool target, option strike/vesting/exercise, SAFE and note caps, discounts and maturity, and an unissued pool below 1% of fully diluted; `ok` means no errors. Code: `code/src/cap-table-audit.ts`.)
Last reviewed: 2026-12-24 (round 36: draft term sheet — `buildTermSheetDraft` / `term_sheet_draft` builds the Markdown draft and the structured numbers from `computeCapTable` on the saved cap table (no separate math): the round replaces any saved priced round, SAFEs and notes convert as in the modeler, and later rounds, offers and secondary sales are left out; anti-dilution and board seats are stated terms only (the model does not apply anti-dilution to the round's preferred stock or model board seats); user-supplied names are Markdown-escaped. Code: `code/src/term-sheet.ts`.)
Last reviewed: 2026-12-24 (round 37: the cap table view's draft term sheet panel renders the `term_sheet_draft` result's structured numbers and key-term notes; the notes come from `termSheetKeyTermNotes`, the same function that writes the Markdown, and the panel adds no math of its own. Round 36: draft term sheet — `buildTermSheetDraft` / `term_sheet_draft` builds the Markdown draft and the structured numbers from `computeCapTable` on the saved cap table (no separate math): the round replaces any saved priced round, SAFEs and notes convert as in the modeler, and later rounds, offers and secondary sales are left out; anti-dilution and board seats are stated terms only (the model does not apply anti-dilution to the round's preferred stock or model board seats); user-supplied names are Markdown-escaped. Code: `code/src/term-sheet.ts`, `frontend/src/ui/term-sheet.ts`.)
Last reviewed: 2026-12-24 (round 35: investor returns — `investorReturns` / `investor_returns` runs `exitScenarios` at 1 to 20 sale prices (no separate math) and picks out the investors: anyone with invested > 0 and not an option grant (preferred stock, a SAFE's Purchase Amount, a note's principal, the round investment, a pro-rata purchase). Per investor: invested, proceeds and the multiple (proceeds / invested, rounded to 2 decimals) at each price, and the best and worst multiple with the price where each occurs. Common stock, founders, advisors, employees, option grants (a strike is an exercise cost) and any investor row with 0 invested are summed in "Founders and common" (no invested amount, no multiple). Code: `code/src/waterfall.ts`.)
Last reviewed: 2026-12-24 (round 35: month-by-month runway table — `runwayTable` / `runway_table` reuses `simulateRunway` month by month (no separate model): each month's starting cash is the month before's ending cash (month 1's is the plan's cash including option exercise cash), and the totals row is the sum of the monthly figures over the whole horizon, with total net burn as cash + total raised - ending cash so it matches the reported cash to the cent; `structuredContent` months carry `costs` = payroll + opex + one-offs + cost of revenue, so `costs - revenue = netBurn`; read-only, nothing saved.)
Last reviewed: 2026-12-24 (round 34: investor update export — `exportInvestorUpdate`, `export_investor_update` and the investor update view's "Download investor update (HTML)" / "(Markdown)" buttons; no new math: every number and word comes from `buildInvestorUpdate`, the same builder as `investor_update` and the view; HTML text is escaped, Markdown escapes `& < >`; inline CSS only, no scripts or external requests). Code: `code/src/update-export.ts`.
Last reviewed: 2026-12-24 (round 34: cap table what-if diff — `capTableDiff` / `cap_table_diff` compares the saved cap table with a `cap_table_modeler` what-if request, both sides through `computeCapTable` (no separate math); rows are matched by id, then by name (positional slot ids such as `new-investors` and `holder-N` by name only), and the result reports each matched holder's shares and ownership before and after with the change (`deltaShares`, `deltaPct` in percentage points), the holders added and removed, and the totals (fully diluted shares before and after, net new shares issued); nothing is saved. No new formula: every figure is a row of `computeCapTable`.)
Last reviewed: 2026-12-24 (round 33: runway plan comparison — `compareRunwayPlans` / `compare_runway_plans` runs `simulateRunway` on each plan (no separate model) and reports runway months, cash-out month, cash at the horizon, default alive/dead, total raised, total burn (cash + total raised - cash at horizon), the first cash-flow-positive month (operating breakeven, one-offs excluded), the B minus A difference and which plan lasts longer; validation errors name Plan A / Plan B; read-only. No new formula: every figure comes from `simulateRunway`.)
Last reviewed: 2026-12-24 (round 33: option vesting schedule — `vestingSchedule` / `vesting_schedule` reuses `vestedShares` and `addMonths` at each monthly vesting date (the cliff, then each month) and at `asOf`, so it has no vesting math of its own; grant parsing and validation are shared with `computeCapTable` through `parseOptionGrants`; a grant without `totalMonths` is not time-based; a schedule over 60 dates is tabled at milestones in the text while `structuredContent` keeps every month). Code: `code/src/captable.ts`.
Last reviewed: 2026-12-24 (round 32: multi-round forecast — `roundForecast` / `round_forecast` chains `computeRoundPath` / `computeCapTable` over 1 to 5 future priced rounds, each on the cap table the round before it leaves, so each price per share is the pre-money over the post-round fully diluted shares; each round may size the option pool to `poolPct` 0 to 30 of post-money fully diluted; it reports each round's terms, every holder's ownership before and after, and the founders' total dilution from today to the last round; no round math of its own). Code: `code/src/rounds.ts`.
Last reviewed: 2026-12-23 (round 31: printable one-page company summary — `exportSummaryHtml`, `export_summary` and the overview view's "Download company summary (HTML)"; no new math: the ownership and option pool rows come from `computeCapTable` (or `computeRoundPath`'s final cap table when later rounds are modelled), the latest round from the same result, runway from `simulateRunway` with option exercise cash, the key metrics from `updateFigures` / `updateRows` and `computeMetrics`; all text is HTML-escaped; inline CSS only, no scripts or external requests). Code: `code/src/summary-html.ts`.
Last reviewed: 2026-12-23 (round 31: round scenarios — `roundScenarios` / `round_scenarios` price the same priced round as `computeCapTable` at 1 to 20 pre-money valuations for one raise (optional `poolPct`, 0 to 30, of post-money fully diluted, and `investor` name), with no round math of their own: price per share, new shares, post-money and each row's ownership before and after; round 30: option pool top-up before a priced round — `round.poolTopUp` `{ shares }` (new unissued option shares) or `{ percentOfPost }` (pool sized to that percent of post-money fully diluted, 0 to 50), issued pre-money; the new shares are the same unissued pool row as `targetPoolPct` and the exit waterfall is unchanged; round 29: option vesting — `grantDate`, `totalMonths` monthly vesting and `cliffMonths`; the unvested part is not exercisable and is not paid at an exit; OCF `vestings` export/import; expiry, early exercise and tax are not modelled; round 27: OCF option grants round trip — the export writes each grant whole at its strike with any exercise as a `TX_EQUITY_COMPENSATION_EXERCISE` and the import restores the grants, so the exit spread survives; `exitPayoutFn` takes `dissolution`; the exit note when every struck grant is exercised; before a priced round a convertible note is debt repaid its principal plus interest accrued to the exit date, `exitDate`; earlier the same day: the Dissolution Event, a SAFE before a priced round paid its Purchase Amount back and never converts; pay-to-play on a term sheet, and the notes' anti-dilution, MFN and annual compounding in the comparison; 2026-12-22: MFN and anti-dilution on convertible notes; 2026-12-21: a participation cap at or below the preference pays as non-participating, in the split and in a SAFE's Liquidity Capitalization; 2026-12-20: the term sheet comparison added; 2026-12-19: convertible notes and pro rata rights; earlier: later rounds, the second-engine check and the OCF import on 2026-12-17). Code: `code/src/` (pure functions, no dependencies).
Last reviewed: 2026-12-23 (round 30: cap table CSV export and round-trip import — `export_cap_table_csv`, `import_cap_table_csv`, `fk_import_holders` with `capTableCsv`, the view's Download cap table CSV; strict line-numbered checks, nothing written on error; preferred terms and pro rata are not carried; round 29: option vesting — `grantDate`, `totalMonths` monthly vesting and `cliffMonths`; the unvested part is not exercisable and is not paid at an exit; OCF `vestings` export/import; expiry, early exercise and tax are not modelled; round 27: OCF option grants round trip — the export writes each grant whole at its strike with any exercise as a `TX_EQUITY_COMPENSATION_EXERCISE` and the import restores the grants, so the exit spread survives; `exitPayoutFn` takes `dissolution`; the exit note when every struck grant is exercised; before a priced round a convertible note is debt repaid its principal plus interest accrued to the exit date, `exitDate`; earlier the same day: the Dissolution Event, a SAFE before a priced round paid its Purchase Amount back and never converts; pay-to-play on a term sheet, and the notes' anti-dilution, MFN and annual compounding in the comparison; 2026-12-22: MFN and anti-dilution on convertible notes; 2026-12-21: a participation cap at or below the preference pays as non-participating, in the split and in a SAFE's Liquidity Capitalization; 2026-12-20: the term sheet comparison added; 2026-12-19: convertible notes and pro rata rights; earlier: later rounds, the second-engine check and the OCF import on 2026-12-17). Code: `code/src/` (pure functions, no dependencies).
Last reviewed: 2026-12-23 (round 30: option pool top-up before a priced round — `round.poolTopUp` `{ shares }` (new unissued option shares) or `{ percentOfPost }` (pool sized to that percent of post-money fully diluted, 0 to 50), issued pre-money; the new shares are the same unissued pool row as `targetPoolPct` and the exit waterfall is unchanged; round 29: option vesting — `grantDate`, `totalMonths` monthly vesting and `cliffMonths`; the unvested part is not exercisable and is not paid at an exit; OCF `vestings` export/import; expiry, early exercise and tax are not modelled; round 27: OCF option grants round trip — the export writes each grant whole at its strike with any exercise as a `TX_EQUITY_COMPENSATION_EXERCISE` and the import restores the grants, so the exit spread survives; `exitPayoutFn` takes `dissolution`; the exit note when every struck grant is exercised; before a priced round a convertible note is debt repaid its principal plus interest accrued to the exit date, `exitDate`; earlier the same day: the Dissolution Event, a SAFE before a priced round paid its Purchase Amount back and never converts; pay-to-play on a term sheet, and the notes' anti-dilution, MFN and annual compounding in the comparison; 2026-12-22: MFN and anti-dilution on convertible notes; 2026-12-21: a participation cap at or below the preference pays as non-participating, in the split and in a SAFE's Liquidity Capitalization; 2026-12-20: the term sheet comparison added; 2026-12-19: convertible notes and pro rata rights; earlier: later rounds, the second-engine check and the OCF import on 2026-12-17). Code: `code/src/` (pure functions, no dependencies).
Last reviewed: 2026-12-23 (round 30: exit scenarios — `exitScenarios` / `exit_scenarios` reuse the exit waterfall at 1 to 20 sale prices and report the multiple of invested capital: invested is the preferred, SAFE, note or round money (a note's principal, not its interest), or the strike of an in-the-money option grant; common stock has none; round 29: option vesting — `grantDate`, `totalMonths` monthly vesting and `cliffMonths`; the unvested part is not exercisable and is not paid at an exit; OCF `vestings` export/import; expiry, early exercise and tax are not modelled; round 27: OCF option grants round trip — the export writes each grant whole at its strike with any exercise as a `TX_EQUITY_COMPENSATION_EXERCISE` and the import restores the grants, so the exit spread survives; `exitPayoutFn` takes `dissolution`; the exit note when every struck grant is exercised; before a priced round a convertible note is debt repaid its principal plus interest accrued to the exit date, `exitDate`; earlier the same day: the Dissolution Event, a SAFE before a priced round paid its Purchase Amount back and never converts; pay-to-play on a term sheet, and the notes' anti-dilution, MFN and annual compounding in the comparison; 2026-12-22: MFN and anti-dilution on convertible notes; 2026-12-21: a participation cap at or below the preference pays as non-participating, in the split and in a SAFE's Liquidity Capitalization; 2026-12-20: the term sheet comparison added; 2026-12-19: convertible notes and pro rata rights; earlier: later rounds, the second-engine check and the OCF import on 2026-12-17). Code: `code/src/` (pure functions, no dependencies).

## Sources read for this page

| Source | What it settles | How it was checked |
|---|---|---|
| Y Combinator, post-money safe forms ("Valuation Cap only" and "Discount only", US), linked from ycombinator.com/documents | Definitions of Company Capitalization, Safe Price, Discount Price, Converting Securities, Unissued Option Pool, Promised Options | Downloaded 2026-12-15, definitions read in the text |
| Y Combinator, "Post-Money Safe User Guide" (SAFE User Guide PDF on the same page) | How the original (pre-money) safe differs (its comparison table), and two worked examples with full cap tables (Appendix II) | Downloaded 2026-12-15; both examples are now tests (`code/test/yc-guide.test.ts`) |
| Y Combinator, post-money safe forms, re-read for the exit waterfall | "Liquidity Event" (the greater of the Cash-Out Amount or the Conversion Amount), "Liquidation Priority" (works like standard non-participating preferred: on par with other safes and preferred, senior to common), "Liquidity Capitalization" (only securities taking the as-converted payout, no unissued pool), "Safe Preferred Stock" (the round's preferences, seniority and liquidation multiple, priced at the Safe Price) | Downloaded again 2026-12-15 from the same page and read in the text |
| Y Combinator, "Post-Money Safe User Guide", re-read for the exit waterfall | Q&A A.3 and A.6 (a safe in a sale), B.1 and B.2 (Safe Preferred Stock's liquidation amount is the Purchase Amount), Appendix II Example 1 questions 3 and 4 (a $10M and a $3M sale before a priced round, with numbers), and the version 1.2 note (a 2x Standard Preferred makes the Safe Preferred 2x too) | Downloaded again 2026-12-15; questions 3 and 4 are now tests (`code/test/waterfall.test.ts`) |
| Y Combinator, post-money safe (Valuation Cap only, US) and "Post-Money Safe User Guide", re-read for the Dissolution Event | Safe section 1(c) "Dissolution Event": the Investor is entitled to "receive a portion of Proceeds equal to the Cash-Out Amount" (the Purchase Amount, section 1(b)); section 1(d) "Liquidation Priority": junior to outstanding indebtedness and convertible notes, on par with other Safes and Preferred Stock, senior to common, pro rata if the Proceeds are short; definitions of "Dissolution Event", "Cash-Out Amount" and "Proceeds". Guide Q&A A.5: "If the company shuts down and goes out of business (a 'Dissolution Event'), the safe holder is entitled to receive its Purchase Amount back"; A.6: junior to indebtedness (including convertible notes), on par with other safes and preferred, senior to common | Downloaded again 2026-12-23 from ycombinator.com/documents and read in the text (the .docx and the guide PDF) |
| Brad Feld and Jason Mendelson, "Term Sheet: Liquidation Preference", Feld Thoughts, January 4, 2005 | The preference multiple; full, capped and no participation (a 3x cap includes the 1x preference); stacked versus pari passu series; holders take the preference or the as-converted amount, at their election, not both | Read 2026-12-15 |
| Amended certificate of incorporation, Exhibit 3.2 to an S-1 filed on SEC EDGAR, November 2021 (accession 0001104659-21-133777) | Charter wording for one series: the greater of the preference or "such amount per share as would have been payable had all shares of Series A Preferred Stock been converted into Common Stock" (the choice is made for the whole series), and ratable sharing when the money does not cover the preference | Read 2026-12-15 (one company's charter, used as an example of the standard wording) |
| @1984vc/cap-table 0.4.0 (npm, MIT), the engine behind 1984 Ventures' free cap table worksheet | A second, independently written implementation of the YC safe conversion and a priced round with a pool target; its README says to chain rounds by starting each from the shares the last one left | Run 2026-12-17 with its rounding turned off; 250 scenarios and 510 later rounds are now a test (`code/test/ref-1984vc.test.ts`) |
| Open Cap Table Coalition, Open Cap Format (OCF), tag v1.2.1 (commit 44e46814), github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF | The JSON schemas of an OCF package (manifest, stakeholders, stock classes, stock plans, transactions), the meaning of each field the import reads (seniority: a higher number is paid first; split, reissuance and balance-security conventions), the two tutorials | Downloaded 2026-12-17; the schemas are vendored unchanged and every fixture is validated against them (`code/test/ocf/schema.ts`) |
| Open Cap Table Coalition, OCF-Tools (commit ac2dfef7), the coalition's rules project | How the records of a package fit together: transactions on the same day, balance and resulting securities, and how a stock plan's pool is counted (reserve, grants drawn once per security, explicit returns) | Read 2026-12-17 (README and docs/stock-plans.md); two of its sample packages are now tests |
| Y Combinator, post-money safe (Valuation Cap only) and Pro Rata Side Letter (US), re-read for notes and pro rata | "Converting Securities" names "convertible promissory notes" (so a post-money safe counts a note's shares in its Company Capitalization); Liquidation Priority puts the safe "junior to ... convertible promissory notes" not converted; the side letter's pro rata right is to Standard Preferred "in the Equity Financing", its share is the safe's conversion shares over the Company Capitalization, and it ends at the initial closing | Downloaded 2026-12-19 from ycombinator.com/documents and read in the text |
| Nivi, "The Option Pool Shuffle", Venture Hacks, April 10, 2007 (venturehacks.com/option-pool-shuffle) | The effective pre-money: a pool counted in the pre-money lowers it by the pool's value. Its example: $2M on $8M pre, 6M shares, a pool of 20% of the post-money gives $1.00 a share and a $6M effective valuation; a 10% pool gives $7M and $1.17 | Read 2026-12-20; both examples are now tests (`code/test/offers.test.ts`) |
| Paul Graham, "Default Alive or Default Dead?", October 2015 | The default alive / default dead question | Read 2026-12-15 |
| David Sacks, "The Burn Multiple", April 23, 2020 | Burn multiple = net burn / net new ARR | Read 2026-12-15 (the formula is in the text; the grading table is an image and was not read) |
| Stripe, "Analytics" (Billing analytics), docs.stripe.com/billing/subscriptions/analytics | MRR (active and past_due, normalised to a month; trials, free plans, metered prices and tax excluded; canceled and unpaid are churn), MRR growth, active subscribers, churned revenue, revenue retention cohorts, discounts settings | Read 2026-12-21 (the page's Markdown form); its MRR example is a test |
| Stripe, "How subscriptions work", docs.stripe.com/billing/subscriptions/overview | The subscription statuses (trialing, active, past_due, canceled, unpaid, incomplete, incomplete_expired, paused) | Read 2026-12-21 |
| Paddle, "Subscriptions reports", developer.paddle.com/build/reports/subscriptions.md and "Reports", /build/reports.md | The subscriptions report's columns (documented one by one, snake_case, mirroring the API), its statuses (active, canceled, past_due, paused, trialing), `subscription_last_billed_cycle_amount` ("excluding tax and net of discounts", a decimal in the major unit), billing interval and frequency, the dates; the CSV is UTF-8 with a comma; the report shows the current state only | Read 2026-12-22 (the pages' Markdown form) |
| Lemon Squeezy, "Exporting Orders", docs.lemonsqueezy.com/help/orders/exporting-orders | The only CSV export the docs describe is of orders (amounts in USD cents, `total` includes tax); no subscriptions export layout is published | Read 2026-12-22 |
| Lemon Squeezy, API reference: Subscriptions, Subscription invoices, Subscription items, Prices (docs.lemonsqueezy.com/api/...) | Subscription statuses (on_trial, active, paused, past_due, unpaid, cancelled, expired), `ends_at`, `updated_at`, `trial_ends_at` (null unless on trial); the invoice's `subtotal`, `discount_total`, `tax`, `tax_inclusive`, `currency` in cents; the price's `renewal_interval_unit` and `renewal_interval_quantity`, `unit_price`; the quantity on the subscription item | Read 2026-12-22 |
| Lemon Squeezy, "Subscriptions" (help) and "Migration" (docs.lemonsqueezy.com/help/products/subscriptions, /migration) | What each status means ("cancelled": valid until the end of the period; "paused": collection paused; "unpaid": all retries failed); an existing subscription keeps its price until its plan is changed; Lemon Squeezy stops processing on 31 March 2027 and told merchants to export "customers, orders, and subscriptions" without a layout | Read 2026-12-22 |
| Polar, "Subscriptions" (polar.sh/docs/features/subscriptions/introduction#export-subscriptions), "Orders & subscriptions" (/docs/concepts/orders-and-subscriptions), "Managing subscriptions" (/docs/features/subscriptions/manage#pause-and-resume), "Tax-inclusive pricing" (/docs/features/tax-inclusive-pricing), "Discounts" (/docs/features/discounts) | The dashboard's Export CSV (Sales, Subscriptions, actions menu, pick the columns; dashboard only); the statuses and that incomplete_expired and unpaid are ended; a pause takes effect at current_period_end; tax behaviour "Location based" (the default) is inclusive outside the US, Canada and India; discounts run once, for some months or forever | Read 2026-12-22 (the live pages and the same files in the repository) |
| Polar, open source: github.com/polarsource/polar at commit d9e4dc7834db8134657c89412c21662fdb8391ad (2026-12-21): `server/polar/subscription/export.py`, `server/polar/models/subscription.py`, `server/polar/models/subscription_product_price.py`, `clients/apps/web/src/components/Subscriptions/ExportSubscriptionsModal.tsx` | The export's headings, default columns and formats (amount = stored cents / 100; ISO dates in the chosen zone; "3 months"; no id); Amount is after the discount and includes inclusive tax, Net Amount is "the recurring amount net of inclusive tax"; a metered price adds 0 to the amount; seats are included | Read 2026-12-22 |
| Recurly, "Subscriptions - export", docs.recurly.com/recurly-subscriptions/docs/subscriptions-exports | The Subscriptions export's columns one by one: uuid, account_code, email, plan_code, state, auto_renew, currency, quantity, unit_amount, add_on_amount, total_recurring_amount (= unit_amount x quantity + add_on_amount), current_period_started_at / current_period_ends_at, trial_started_at / trial_ends_at, billing cycles, activated_at / canceled_at / expires_at, paused_at, shipping_amount_in_cents (in cents; example 500), pricing_model, current_ramp_id, tax_inclusive, subscription_api_id, ...; state example "pending, active, canceled, expired"; filters (All, Live, Renewing, Trial, Canceled, Past Due, Future, Expired, Paused); Export On (Activated, Modified, Created) and Time range; version 7 changelog | Read 2026-12-22 (page HTML; its screenshot shows the v7 export dialog) |
| Recurly, "complete export schema" workbook (Google Sheets, linked from the exports pages) | The Subscriptions_v7 sheet's exact column order and data types (incl. ship_address_*, created_at, subscription_api_id, gateway_code, price_segment_id / price_segment_code); README data types (numeric 0.00 / 1000.001; timestamps 2023-01-01 03:00:58.000000 MST); Coupon_Redemptions_v2 (discount, discount_percent, total_discount, timeframe, subscription_id); Subscriptions_History_v7 (version_plan_interval_unit / length; version_shipping_amount 5 vs shipping_amount_in_cents 500) | Downloaded 2026-12-22 (xlsx, 32 sheets) |
| Recurly, API v3 OpenAPI spec (recurly.com/developers/api/spec/v2021-02-25.yaml) | Subscription.state enum (active, canceled, expired, failed, future, paused); Plan.interval_unit enum (days, months) and interval_length; Subscription.subtotal "Estimated total, before tax", tax_inclusive, current_period_started_at / ends_at; `GET /export_dates` and `GET /export_dates/{export_date}/export_files` (presigned links, MD5) | Downloaded 2026-12-22 |
| Recurly, "Data exports" and "Automated exports", docs.recurly.com/recurly-subscriptions/docs/export-overview and /automated-exports | Exports run from Analytics > Exports (all plans) or the API; exports use the site time zone; ZIP is the default; Automated Exports (API retrieval) is an add-on, nightly full snapshots, presigned URLs | Read 2026-12-22 |
| Recurly, "Subscription dashboard", "Pause subscription", "Expire/cancel subscription", docs.recurly.com/recurly-subscriptions/docs/subscription-dashboard, /pause-subscription, /expire-subscription | What each state means: future (not invoiced), active (paying or in trial), canceled (will expire at end of term, still active until then), expired (churned); pauses take effect at the next billing date, no invoices during a pause | Read 2026-12-22 |
| Recurly, "Coupons redemption - export" and "Adjustments - coupons - export", docs.recurly.com/recurly-subscriptions/docs/coupons-redemption, /adjustments-coupons | A coupon redemptions export exists (discount, discount_percent, total_discount, timeframe, subscription_id) but only appears with Multiple Coupons Per Account enabled; discounts are invoice adjustments, not a Subscriptions export column | Read 2026-12-22 |
| Recurly, "Monthly recurring revenue" (dashboard), docs.recurly.com/recurly-subscriptions/docs/monthly-recurring-revenue | Recurly's own MRR: invoiced recurring charges with start and end dates; taxes, usage, one-time charges excluded; coupon discounts and failed-invoice recurring charges are optional per site analytics setting; multi-currency converted daily | Read 2026-12-22 |
| Recurly, "Decimal pricing" and "Currencies", docs.recurly.com/recurly-subscriptions/docs/decimal-pricing, /currencies | Decimal prices exist on items/add-ons (not the Subscriptions export); 141 currencies, no conversion by Recurly | Read 2026-12-22 |

Not checked (pages refused automated access or moved): David Skok's SaaS metrics articles (LTV : CAC, CAC payback),
the Social Capital quick ratio article, Scale Venture Partners' magic number page, and the NVCA model certificate of
incorporation (nvca.org answered with a Cloudflare challenge on 2026-12-15). Those rows say "not checked" below.

## Cap table (`code/src/captable.ts`)

Shares before the round: `S = issued shares + granted options + unissued pool`.

| Number | Formula in FounderKit | Source | Status |
|---|---|---|---|
| Post-money SAFE cap price | `cap / Company Capitalization`, where Company Capitalization = issued shares + granted options + unissued pool before the round + the shares of every converting SAFE (pre- and post-money). The pool increase for the round is excluded | YC post-money safe, "Safe Price" and "Company Capitalization" | Checked against the form text and Example 1 |
| Pre-money SAFE cap price | `cap / (S + pool increase for the round)`. No SAFE's shares are in the denominator | YC user guide, comparison table ("Original Safe": option pool increase included; safes and notes excluded) and Example 2 ("Safe Price = Pre-Money Valuation Cap / (Pre-Financing Fully Diluted Shares + Option Pool Increase)") | Checked against the guide and Example 2. The original pre-money safe form itself is no longer on YC's documents page and was not read |
| Discount price | `round price x (1 - discount)` | YC discount-only safe: "Discount Price" = lowest Standard Preferred price x Discount Rate, where Discount Rate = 100% minus the discount | Checked |
| Which price a SAFE converts at | The lowest of cap price, discount price and round price (the most shares) | YC cap-only safe: "the greater of" the shares at the round price or at the Safe Price. YC no longer publishes a cap-and-discount form; FounderKit applies the same "most shares" rule to all three prices | Checked for cap-only and discount-only; the combined case is FounderKit's extension |
| Round price | `pre-money / (S + SAFE shares + pool increase)` | YC user guide, Examples 1 and 2 ("pre-money valuation / (total fully diluted shares post safe conversion + option pool increase)") | Checked |
| Pool increase | Shares added so the unissued pool is the target % of the post-round fully diluted count: `target x post-round total - unissued pool` | YC user guide, Examples 1 and 2 (target available pool of 10% post-closing) | Checked |
| Pool top-up (`round.poolTopUp`) | `{ shares: N }`: `topUp = N` new unissued option shares created immediately before the round closes; `{ percentOfPost: P }`: the same solve as `targetPoolPct` with `P/100` (`topUp = max(0, P/100 x post-round fully diluted - unissued pool)`). Either way `topUp` is in `preFD = S + SAFE shares + note shares + topUp` (round price `pre-money / preFD`; new investor shares `investment / price` = `investment / (pre-money + investment)` of post-money either way) and the unissued pool after the round is `unissued pool + topUp`. Validation: non-negative, one form only, `percentOfPost` 0 to 50; refused together with a non-zero `targetPoolPct`. The new shares are the same unissued pool row: counted in fully diluted ownership and the pool %, and in the exit waterfall the unissued pool is not a payable class (unchanged) | Pool created or increased before the financing comes out of the pre-money (YC user guide Example 2 puts the pool increase in the pre-money fully diluted shares; Nivi, "The Option Pool Shuffle", for the effective pre-money). A fixed share count is the same arithmetic with N given | Hand-computed (`code/test/captable.pooltopup.test.ts`): Founder 6M + Seed 2M, $3M at $12M pre. `{ shares: 1,000,000 }`: preFD 9M, price $1.3333, new shares 2.25M, total 11.25M, Founder 53.33%, Seed 17.78%, pool 8.89%, new investor 20%. `{ percentOfPost: 10 }`: preFD 9,142,857.14, top-up 1,142,857.14, price $1.3125, total 11,428,571.43, Founder 52.5%, Seed 17.5%, pool 10%, new investor 20%. The percent form matches `targetPoolPct` exactly |
| New investor shares | `investment / round price` | Same examples | Checked |
| Ownership % | `shares / total`, before and after the round, each row rounded on its own; the Total row is exact | FounderKit display rule (`key_decisions/2026-12-12-optimize-calls.md`, call 12) | Own convention |
| Exit payouts | The liquidation waterfall below | See "Exit waterfall" | Checked; see that section |

The solve is a fixed-point iteration, because SAFE shares, the pool increase and the round price depend on each
other. It stops when a step is under one part in 10^12 of the capitalization with an error bound, and refuses terms
that cannot be priced (SAFEs that would need more than the round gives them).

### Independent checks

- **YC's own worked examples** (`code/test/yc-guide.test.ts`, 6 tests): Example 1 (two post-money safes) and
  Example 2 (a pre-money safe next to a post-money safe), $5M Series A at $15M pre with a 10% pool. FounderKit gives
  YC's share counts (588,235 and 1,176,470 in Example 1; within 12 shares of 615,763 and 2 of 1,179,529 in Example
  2), YC's prices ($1.1144, $1.1115, $0.3248) and YC's ownership to 0.01 points. The small share differences come from
  YC rounding the pool increase up to 1,695,000 / 1,700,000 shares and the price to 4 decimals, as a closing does;
  FounderKit keeps the math exact. Replacing the pre-money rule with the old one (no pool increase) fails 3 of the 6.
- **Closed-form reference** (`code/test/realdata.test.ts` with `code/test/fixtures/reference.ts`): a Series A cap
  table with two post-money SAFEs and a pool top-up, computed by closed-form algebra in a file that imports nothing
  from the engine. It matches to the share and the cent. This check found the pre-money pool bug on 2026-12-11.
- **A second engine** (`code/test/ref-1984vc.test.ts`, fixture `code/test/fixtures/ref-1984vc.json`): 250 seeded cap
  tables (post-money and pre-money SAFEs with caps and discounts, uncapped discount SAFEs, a pool target from 0 to
  15%) run through @1984vc/cap-table, written by other people with a different solver, with its closing rounding
  turned off. FounderKit agrees to 1 part in 10^9 on the round price, every SAFE's shares and price, the new
  investors' shares, the pool top-up, the total and founder ownership, and on which price each SAFE converts at.
  Switching FounderKit back to the old pre-money rule fails it (scenario 6: a $2.4274 round price against $2.4231).
  The library is not a dependency; `fixtures/gen-ref-1984vc.mjs` regenerates the file byte for byte.
- **Properties** (`captable.prop.test.ts`, `captable.safes.prop.test.ts`, `extremes.prop.test.ts`, seeded): ownership
  sums to 100%, exit payouts sum to the exit, mixed pre/post-money SAFEs, cap 0, discount-only and uncapped SAFEs.
  The exit waterfall has its own checks below.

### Limits

- **Promised Options** (post-money safe) have no separate field: enter them as granted options.
- **No rounding to closing documents.** Shares and the price are exact; the view shows whole shares and a 4-decimal
  price and says the math is not rounded. A lawyer's pro forma can differ by a share per row.
- **Not modelled**: MFN-only safes and a pre-money that excludes the SAFEs or the pool by negotiation (the YC guide's
  footnote 1 case). A SAFE in a Liquidity Event (a sale) and in a Dissolution Event are modelled in the exit waterfall
  below. Convertible notes and pro rata rights have their own sections below. Rounds after the priced round are the
  dilution path below.

## Convertible notes (`code/src/captable.ts`, `ConvertibleNote`)

A note is a loan that converts in the next priced round. Note forms vary much more than YC's safe and there is no
single public standard to check against, so each rule below is FounderKit's stated reading
(`key_decisions/2026-12-19-convertible-notes-pro-rata.md`); check your note's own terms.

| Number | Formula in FounderKit | Source | Status |
|---|---|---|---|
| Interest | From the issue date to the round's close date, or before a priced round to the exit date (`exitDate`, 2026-12-23), Actual/365 Fixed (actual calendar days, so a leap year counts 366/365). **Simple** (default): `principal x rate x days / 365`. **Annual** (`compounding: 'annual'`): each full 365 days compounds once and the days left over add simple interest: `principal x (1 + rate)^years x (1 + rate x rest / 365)`, `years = floor(days/365)`, `rest = days - 365 x years` (so the same as simple up to a year: 500,000 at 8% over 730 days is 83,200 against 80,000) | Convention; OCF's `DayCountType` ACTUAL_365 with `CompoundingType` SIMPLE or COMPOUNDING and `interest_accrual_period` DAILY or ANNUAL name the same terms | Own convention; annual compounding is **FounderKit's reading** of "compounds annually" and was not checked against a primary note form. Without both dates no interest is counted, with a warning |
| What converts | Principal + interest | Convention | Own convention |
| Cap price | `cap / (S + pool increase for the round)`: a pre-money cap with the same denominator as a YC pre-money safe; other SAFEs and notes are not in it | Same rule as the pre-money safe row above (YC user guide) | Checked for the safe; **applying it to notes is FounderKit's choice**. A note whose "fully diluted capitalization" leaves out the pool increase gives fewer shares |
| Discount price, which price | `round price x (1 - discount)`; the lowest of cap, discount and round price | As for a SAFE | As for a SAFE |
| MFN (`mfn: true`) | The lowest conversion price of any LATER note in the list: the lowest cap and the highest discount among notes issued after it (by `issueDate`; when either date is missing, notes listed after it), then the same lowest-of rule (cap, discount, round price). A warning says when it changes nothing (no later note, or no later note with a lower cap or higher discount) | Common note term ("most-favoured-nation"); no single standard form was read | **FounderKit's reading**: only notes in the same list, only the price terms (cap, discount), not pro rata or other terms; notes in the list are taken as issued before the next priced round |
| Anti-dilution (`antiDilution`) | At a LATER priced round (`laterRounds`) priced below the note's conversion price: `none` (default) leaves the shares; `broad-based` / `narrow-based` weighted average: `CP' = CP x (A + B) / (A + C)`; `full-ratchet`: `CP' = the round price`. **Broad-based A** = the fully diluted pre-round capitalization: every holder's shares, granted options, the unissued pool after its top-up, and every SAFE and note converting in that round. **Narrow-based A** = issued shares only (every holder's shares; no granted options, no unissued pool, no top-up, no convertibles). **B** = round investment / CP; **C** = round investment / round price. Shares become `amount / CP'`; the extra shares sit in the round's pre-money, so they dilute existing holders, not the new investor, and the round price is solved again with them; the note's preference stays on principal + interest | Industry formulas (broad-based and narrow-based weighted average, full ratchet), as commonly written in preferred stock charters and note forms; no primary form was re-read for this page (the web was not reachable from this machine) | **FounderKit's reading, not checked against a primary source.** The conversion round itself can never price below the note's conversion price: the note converts at the lowest of cap, discount and round price, so a down round at conversion is already captured. Anti-dilution for a round's other preferred shares and for SAFEs is not modelled |
| Next to SAFEs | A post-money SAFE's Company Capitalization includes the notes' conversion shares | YC post-money safe, "Converting Securities" ("convertible promissory notes and other convertible debt instruments") | Checked |
| Round price | `pre-money / (S + SAFE shares + note shares + pool increase)`: notes dilute existing holders, not the new investor | As for SAFEs (YC user guide examples) | Checked for SAFEs; same rule |
| After the round | The round's preferred on principal + interest, at the note's own price | As for Safe Preferred Stock | Own convention for notes |
| Maturity | A round closing after the maturity date is warned about; the note is still shown converting, as if extended | Not a formula: what a note does at maturity is in its own terms | Stated as an assumption, never a default conversion |
| Sale or dissolution before a round | Debt: repaid its principal plus interest accrued to the exit date (`exitDate`, with the note's own compounding), ahead of every SAFE and share; principal only when no exit date is given; a repayment premium is not counted. Pro rata to each note's principal + interest if the exit is short; the exit split labels the note's take debt, not a preference (round 28 QA) | YC safe, Liquidation Priority (junior to unconverted convertible notes) | Ranking checked; the amount (principal + interest to the exit date) is FounderKit's reading of a loan's accrued debt (2026-12-23, round 27; before that, principal only). The exit date is a query, not saved |

### Independent checks

- **By hand** (`code/test/captable.notes.test.ts`, arithmetic in the comments): 365 and 184 days of interest; a
  leap year; impossible dates; a note at its cap (540,000 converting at 0.50 = 1,080,000 shares, round price
  12M / 11.08M); a note at its discount (`N = A x 10^7 / (9,600,000 - A)` = 567,011.86 shares); **a note, a
  post-money SAFE and a 10% pool solved together** (pool increase 666,666.67, note 1,400,000 shares at 0.75, SAFE
  1,266,666.67, price 1.50, founders 48%); past maturity and missing dates; a sale before the round (3M: note 1M,
  SAFE 500K, founders 1.5M).
- **A second engine**: @1984vc/cap-table has no notes, so `fixtures/gen-ref-1984vc-notes.mjs` enters each note as a
  pre-money safe of principal + interest (interest computed there from the calendar dates). 200 seeded scenarios,
  1 to 3 notes each, 142 with SAFEs beside them, all three conversion prices represented (201 cap, 154 discount, 15
  round): FounderKit agrees to 1 part in 10^9 on what converts, every note's and SAFE's shares and price, the round
  price, the pool increase and the totals. This checks the conversion and the interaction with SAFEs and the pool,
  not the interest convention itself (the hand cases do). The generator reproduces the file byte for byte.
- 12 of the 13 tests in that file fail on the code before 2026-12-19 (the 13th checks the fixture's coverage).
- **Anti-dilution and MFN** (`code/test/captable.antidilution.test.ts`, arithmetic in the comments): the base case
  (founders 9M, options 1M, pool 1M, note 500,000 at a 0.50 cap over 11M shares = 1,000,000 shares; Seed 12M/3M at
  1.00; Series A 3M/1M, below 0.50): full ratchet CP 5/28 = 0.1786, 2,800,000 shares (+1,800,000), total 22.4M,
  founders 40.2% against 45%, existing holders 62.5% against 70%; broad-based A = 15,000,000, CP 25/59 = 0.4237,
  1,180,000 shares (+180,000), total 20.24M, founders 44.5% against 45%, existing 69.2% against 70%; narrow-based
  A = 13,000,000, CP 22/53 = 0.4151, 1,204,545.45 shares, total 20,272,727.27; an up round leaves all four types
  equal; a second down round above the adjusted price does not adjust again. MFN: a later note's lower cap (10M to
  4.5M: 450,000 to 1,000,000 shares) and higher discount (25%: 415,385 to 562,500 shares), the "changes nothing"
  cases, list order without dates, and no effect without the flag. Validation: unknown type, non-boolean mfn, bad
  protections. All 15 fail on the code before 2026-12-22.
- **Annual compounding** (`code/test/captable.compounding.test.ts`, arithmetic in the comments): 500,000 at 8%
  over 730 days is 83,200 (500,000 x 1.08^2 - 500,000) against 80,000 simple; a 366-day leap year is 40,118.36
  (40,000 + 500,000 x 1.08 x 0.08 / 365) against 40,109.59 simple; 731 days is 83,327.82; up to one year the
  two are equal; zero rate and missing dates accrue nothing. In a cap table (founders 9M, round 10M pre / 2M,
  note at the round price): simple converts 580,000 into 554,140.13 shares at 1.046667 (4.8333%); annual converts
  583,200 into 557,386.80 at 1.046311 (4.86%), and the note's preference is on 583,200. All 10 fail on the code
  before 2026-12-22.
- **Debt before a round with an exit date** (`code/test/captable.note-debt.test.ts`, arithmetic in the comments,
  2026-12-23): $1,000,000 at 10% from 2025-01-01 to the exit date 2026-01-01 (365 days) accrues $100,000, so the
  debt is $1,100,000 in a sale and a dissolution ($8M: note $1.1M, founders $6.9M; $600K: the note takes all);
  without an exit date the debt is $1,000,000; a leap year is 366 days ($100,273.97); annual compounding over 730
  days is $583,200 against $580,000 simple, and 731 days (a leap day) is $583,327.82; two notes with different
  rates share a short exit pro rata to principal + interest ($620K of $775K: $220,000 and $400,000); an exit date
  before the issue date or no issue date accrues nothing; debt is paid before a SAFE ($8M dissolution: note
  $1.1M, SAFE $500,000, founders $6.4M; sale: SAFE converts for $690,000, founders $6.21M); after a priced round
  the exit date is ignored (note converts on interest to the close date: 972,000 shares, total 12,465,000, the
  same payouts through the later rounds); an exit date after maturity warns and still accrues; a date outside
  1970-01-01 to 2100-12-31 is refused. The text (`backend/test/dissolution.test.ts`), the tool over stdio
  (`backend/test/server.e2e.test.ts`) and the view (`frontend/test/notes.display.test.ts`) show the same numbers.
- **Note debt QA** (`code/test/captable.note-debt-qa.test.ts`, 2026-12-23, round 28): re-derived by hand: a
  $500,000 note at 8% (debt $540,000) with a $1M post-money SAFE at a $10M cap and 8M founders' shares, in a sale
  ($5M: note $540,000, SAFE $1M, founders $3.46M; $10M: founders $8.46M; the SAFE converts above $10.54M: $20M pays
  it $1.946M and the founders $17.514M; a dissolution pays it its $1M Purchase Amount back, founders $18.46M);
  with preferred stock ($2M for 2M shares, seniority 1) and a SAFE, a $1M dissolution pays the note $540,000 and
  splits $460,000 pari passu ($306,666.67 / $153,333.33), $3M pays the note $540,000 then $1.64M / $820K, and $5M
  leaves $1.46M for the founders; two notes (annual 10% for 730 days: $302,500; 0%: $500,000) share $620K pro rata
  ($233,707.17 / $386,292.83); annual compounding within a year equals simple and 731 days is $125,481.24 on
  $100,000 at 12%; a same-day exit and an exit before the issue date accrue nothing (the latter warns); a non-date
  is read as no exit date, like a round close date; with a round and later rounds the exit date changes nothing; a
  seeded sweep of 150 random cap tables (notes, SAFEs, preferred; sale and dissolution) pays each note
  min(exit, total debt) pro rata to its amount and nothing junior before the debt is covered. The text and the view
  call a pre-round note's take "debt" (not "preference"), and the cap table summary states the accrued interest
  and the debt.

### Limits

- Compounding other than annual once per full 365 days (daily, monthly, quarterly), 30/360 or Actual/360 day
  counts, several rates over time, a rate with an end date, exit multiples, a note's own maturity conversion
  terms, notes issued between priced rounds. Interest paid in cash is imported from OCF as 0% (the note converts
  its principal), with a note.
- Anti-dilution is modelled for notes only, at later priced rounds, on the conversion price of the note's shares.
  A round's other preferred shares, SAFEs, and the note's own conversion round are not adjusted. One adjustment per
  round per note; the adjusted price carries into the next round. MFN reads the notes in the list only (not SAFEs
  or later priced rounds' terms) and price terms only. OCF imports a note's `conversion_mfn` as `mfn: true`;
  anti-dilution has no OCF field and is not imported.
- OCF `compounding_type` COMPOUNDING is imported as annual compounding only with `interest_accrual_period` ANNUAL
  (FounderKit's reading: compounds once per full 365 days). COMPOUNDING with DAILY, MONTHLY, QUARTERLY or
  SEMI_ANNUAL is listed as not imported, and so is SIMPLE with an accrual period other than DAILY (a simple note
  that adds its interest once a year is not daily, and the close date is not known at import). A note whose
  interest converts and whose terms leave out the compounding type, day count or accrual period (all required in
  OCF) is also listed as not imported, not read as simple Actual/365.
- Refused (QA 2026-12-19): note and round dates outside 1970-01-01 to 2100-12-31 (a typo'd year gave a $100K note
  two thirds of the company), a maturity date before the issue date, and from the model a principal or SAFE amount
  of 0 (the view keeps 0 on a row it has just added). Notes that convert into more than half of the company get a
  warning, as SAFEs do.

## Pro rata rights (`ProRataTake`)

| Rule | In FounderKit | Source | Status |
|---|---|---|---|
| Pro rata share | Holder's shares / Company Capitalization just before the round (issued shares, options, unissued pool, converting SAFEs and notes; not the round's new shares or pool increase) | YC Pro Rata Side Letter (the safe's conversion shares over the Company Capitalization) | Checked for a SAFE's side letter; **the same denominator for shareholders and round investors is FounderKit's choice**. An NVCA investors' rights agreement is commonly read as leaving out the unissued pool (a slightly larger share); not checked, nvca.org refused automated access |
| What it buys | `take-up % x share x round investment`, at the round price, in the round's series | Definition of a pro rata purchase | Own convention |
| Round size | Unchanged: pro rata comes out of the round, the new investors buy the rest | **FounderKit's choice. YC's SAFE User Guide does it the other way**: its pro rata worked example (first page, "Safe Pro Rata Allocation % = Series A New Investors % / (100% − Safes with Pro Rata %) − Series A New Investors %") puts pro rata **on top of** the new investors' stake, so the round grows (25% to 29.41% in its example). With "the lead wants 25%", FounderKit gives the lead less than 25% and the YC guide gives the lead 25% and a bigger round | Own convention, not YC's; rights over the round are cut back in proportion, with a warning. To model the YC way, raise the round's investment by the pro rata amounts |
| Who, when | Shareholders: the priced round and every later round, on all their rows; a round's investors: later rounds; a SAFE or note: the round it converts in only | YC Pro Rata Side Letter (right in the Equity Financing, ends at its initial closing). **It is for post-money SAFEs only** ("can only be used with forms of the safe that have a Post-Money Valuation Cap", SAFE User Guide p. 14) | Checked for post-money SAFEs. **Applying the same rule to pre-money SAFEs and to notes is FounderKit's choice**, not checked against a source; the rest is FounderKit's model |
| Ids | A holder, a SAFE and a note may share an id (ids are unique within each list); claims are kept apart by list, and a SAFE's or note's row gets its list's prefix (`safe:1`) where a holder uses the id | Bug fix (QA 2026-12-19, B1): before, one claim took the other's place and a SAFE inherited a shareholder's right into later rounds | Regression test through `cap_table_modeler` |

### Independent checks

- **By hand** (`code/test/captable.notes.test.ts`): an angel with 20% takes 1M of a 5M round at 2.00 and keeps 20%,
  with the exit split of the round's series 1:4; a seed fund takes half its pro rata in a Series A (founders 27/47.5,
  seed 8.5/47.5); a SAFE's side letter in its conversion round and none after; every holder at 100% leaves the new
  investors exactly 0.
- No second engine: @1984vc/cap-table rejects pro rata side letters ("not yet represented").

## Dilution path: later rounds (`code/src/rounds.ts`)

"How much will we own after the seed and the Series A?" The priced round is the cap table above; each later round
(up to four) is the same model applied to the cap table the round before it left.

| Rule | In FounderKit | Source | Status |
|---|---|---|---|
| Starting point | Every holder keeps its shares; the SAFEs that converted and the round's investors become preferred holders (money invested, the round's liquidation terms, series named after the round); granted options stay granted; the unissued pool after the round is the next round's starting pool. A carried row is matched back to its holder by the unique row id `computeCapTable` gave it (`resolveHolders`: its own id, or `holder-N` without one; the first row of a repeated id keeps it, and a later duplicate or one that collides with `new-investors`, `option-pool` or `options-granted` becomes `holder:<id>`), so a duplicate or reserved holder id keeps its own preferred terms, pro-rata right and group in every later round and in the exit after them. At the start of a path (`runPath`), a holder, SAFE, note or secondary sale whose id is a row id the path creates itself (`round-1`..`round-5`, or starting `pro-rata:`) gets a fresh id no other row, holder or buyer name, pro-rata group or reference string uses (its list's prefix `holder:`, `safe:`, `note:`, `secondary:`, else `#2`, ...), and references to it — a secondary sale's `seller`, `payToPlay.participating` (the priced round and later rounds), a holder's `proRataGroup`, `noteProtections[].id` — are remapped to the fresh id (in a later round an old `round-<n>` keeps naming the path's own investor row too; a holder's `proRataGroup` that is a path row id but names no row becomes `group:<id>`), so no row shares an id with a round's investor or a carried pro-rata row in the stages, the Later rounds table or `round_forecast`. A secondary buyer's id is checked against the `pro-rata:<group>` and `option:exercise:<grant>` row ids the cap table creates before it, so it is bumped as `computeCapTable` bumps it; the with/without pay-to-play comparison keeps the main run's row ids and finds a carried pro-rata purchase in the comparison run by the take that made it in its creation round (same group and claim kind), or no row when the comparison run makes no such take, and includes a carried participant's own pro-rata purchase; a secondary sale's `seller` follows only holder and earlier-sale renames, and a grant keeps the id `computeCapTable` gives the input as sent so its exercised row keeps that id; a participant's comparison purchase follows the holder's own claim group (holder claims only) and a carried purchase is found in the comparison run only by its creation take, never by a shared id and name; and a later round's `participating` naming a carried purchase by its group's old id follows the renamed group (QA rounds 44-46) | Standard carry-forward of a closed round; @1984vc/cap-table's README ("use its final shares as the opening snapshot for a later round") | Checked against that engine; duplicate and reserved holder ids hand-checked (QA round 40, `code/test/rounds.dup-ids-qa.test.ts`); path row ids (`round-1`, `round-2`, `pro-rata:...`) by a 400-table sweep against distinct ids (QA round 41, `code/test/rounds.path-ids-qa.test.ts`, 0 mismatches); path-id references, renamed secondary buyers and fresh-id collisions hand-checked and by a 4,487-table sweep against ordinary ids (QA round 42/43, `code/test/rounds.path-refs-qa.test.ts`, 0 mismatches); comparison ids, outcome row matching and generated pro-rata / exercised-option ids before a secondary buyer by a 20,000-table sweep against ordinary ids (QA round 44, `code/test/rounds.path-refs-qa.test.ts`, 0 mismatches); round-45 fixes by a 60,000-table sweep with exit waterfalls and `round_forecast`, after an 80,000-table sweep, and by targeted probes (QA round 45, `code/test/rounds.path-refs-qa.test.ts`, 0 mismatches); round-46 fixes by three 25,000-table sweeps — hostile ids against ordinary-id mirrors with a group-relabel check, plain-id comparisons against the stripped-pay-to-play path with fractional take-up, and path stage 1 / the no-pay-to-play path against `computeCapTable` — and by targeted probes (QA round 46, `code/test/rounds.path-refs-qa.test.ts`, 0 mismatches) |
| Price, pool top-up, new shares | As in the priced round with no SAFEs: `price = pre-money / (shares before + pool increase)`, pool increase so the unissued pool is the target % after the round | Same as the priced round (YC user guide examples) | Checked: closed form and the second engine |
| Exit after the last round | The waterfall over every series: each earlier round keeps its own preference and price per share, so a SAFE that converted at its cap is its own series | Same waterfall rules | Hand-computed for one path |
| Anti-dilution | A converted note with `antiDilution` set: if a later round prices below its conversion price, its conversion price falls (broad-based or narrow-based weighted average, or full ratchet; section above) and its extra shares are added before the new money, with the round price solved again. The dilution path shows each adjustment, the same round without it, and founders' and existing holders' ownership with and without | Industry formulas (above) | Hand-computed (`code/test/captable.antidilution.test.ts`); not against a second engine |
| Down round | Priced below the round before: said in a warning (notes with anti-dilution are adjusted; notes without say their shares do not change) | Definition | Definition |

### Independent checks

- **By hand** (`code/test/rounds.test.ts`): founders 8M, 1M options, 1M pool; Seed $2M at $8M pre (10% pool), Series A
  $10M at $30M pre (15% pool). Pool top-ups 285,714.29 and 1,607,142.86 shares, prices $0.7778 and $2.0741, founders
  80% → 62.22% → 41.48%, the Series A 25%. A sale after the A: at $10M the two 1x preferences share it 1:5 and common
  gets nothing; at $30M the A keeps its $10M, the Seed converts and founders get $13.83M (56/81 of $20M); at $100M
  everyone converts. The A converts above $34M.
- **Closed form**: 300 random paths (SAFEs in the first round, one to four later rounds) against a reference that
  imports nothing from the engine (`inc = (t k F - U) / (1 - t k)`), every stage and holder to 1 part in 10^9; every
  stage's ownership adds to 100%.
- **Second engine**: 510 later rounds after the 250 scenarios above, chained in @1984vc/cap-table: prices, pool
  top-ups, new shares, totals and founder ownership agree to 1 part in 10^9.
- **Text and view agree**: the assistant's "Dilution path" line and the view's table, holder by holder, on random
  cap tables (`frontend/test/rounds.display.test.ts`).
- **Duplicate and reserved holder ids** (`code/test/rounds.dup-ids-qa.test.ts`, 3 tests, QA round 40; each fails on
  the old code): by hand — Alice and Bob both sent as `h1` (Alice no pro-rata, Bob 100%), Flo none, Seed $3M/$1M then
  Series A $12M/$3M: Bob alone buys 333,333.33 Series A shares (Alice buys nothing), and at a $30M exit each of the
  three founders gets $6M; a holder whose id is the reserved row id `new-investors` (1M shares, Seed 1x participating
  $2M, 100% pro-rata) plus Flo 1M: at a $30M exit the holder gets $10.4M and Flo $8.4M. Same later rounds and exit
  payouts as the same table with distinct ids. A probe sweep of 600 random tables (duplicate and reserved ids against
  distinct ids) gave 0 mismatches.
- **Ids the dilution path creates itself** (`code/test/rounds.path-ids-qa.test.ts`, 6 tests, QA round 41; fail on the
  old code): a founder with id `round-1` in the Seed round's path shared the stage row id with the Seed investor —
  the Later rounds table (`pathRows`) overwrote the founder's row (20% instead of 40% after Seed) and
  `round_forecast` showed the founder under the round-1 investor's name; the same for a SAFE, note or secondary
  sale with id `round-1` once converted, and a founder with id `pro-rata:f1:1` against a carried pro-rata row. With
  the ids prefixed (`holder:round-1`, ...) a 400-table random sweep of four-round paths with hostile ids (duplicates,
  reserved ids, `round-1`, `round-2`, `pro-rata:h1`, `holder:h1`, ...) gives 0 ownership or payout mismatches against
  the same tables with distinct ids and 0 duplicate stage ids (165 tables had duplicate stage ids before the fix).
- **Reserved path ids and references** (`code/test/rounds.path-refs-qa.test.ts`, 16 tests, QA round 42; 14 fail on
  the round-41 code): a holder, SAFE, note or secondary sale whose id is one the path creates itself (`round-1`..
  `round-5`, `pro-rata:...`) is renamed to a fresh id, and a secondary sale's `seller`, `payToPlay.participating`, a
  holder's `proRataGroup` and `noteProtections[].id` that named the old id are remapped to the new one (in a later
  round an old `round-<n>` keeps naming the path's investor row too, as both rows shared the id before round 41).
  Same stages, sales, pro-rata takes and pay-to-play outcomes as the same table with ordinary ids; a holder that
  already had the prefixed id (`holder:round-1` next to `round-1`) keeps it and is not shadowed; a sale id with
  surrounding spaces is trimmed before the check. Probes: a 593-table hostile-id sweep (holders, SAFEs, notes,
  secondary sales, pro-rata groups, priced-round participating) against plain ids gave 0 mismatches and 0 duplicate
  stage ids; a 400-table sweep with duplicate raw ids gave 0 mismatches.
- **Renamed path ids: secondary buyers and fresh-id collisions** (`code/test/rounds.path-refs-qa.test.ts`, 22 tests,
  QA round 43 added 6 and corrected 1; all 7 fail on the round-42 code): a later round's `payToPlay.participating`
  naming a renamed secondary buyer now makes that buyer participate, and a holder's `proRataGroup` naming its old id
  joins the buyer's group in a later round (on the round-42 code the buyer converted, or the path's Seed investor
  row took the participating seat, and the group split). A fresh id now avoids every string `computeCapTable`
  compares with a row id: holder and buyer names (on the round-42 code a sale naming a holder `holder:round-1` by
  name sold the renamed row), other holders' `proRataGroup` (two groups merged, or a group merged with a converted
  SAFE), and unmatched `participating`, `seller` and `noteProtections[].id` strings (the reference bound to the
  renamed row). A `proRataGroup` that is a path row id but names no row (`round-1`) becomes `group:round-1`, so it
  cannot join the path's Seed investor row in a later round. A reference written as a fresh id that names nobody in
  `computeCapTable` (a resale from `secondary:round-1` when the holder is `round-2`) no longer resolves. Probes on
  the fixed code: a 4,487-table seeded hostile-id sweep (6 seeds; holders with preferred terms and pro-rata rights,
  SAFEs, notes, note protections, secondary sales and chained resales, pro-rata groups, priced and later-round
  pay-to-play) against ordinary-id mirrors gave 0 mismatches and 0 duplicate stage ids; 27 five-round
  `round_forecast` id combinations, 32 uppercase/whitespace variants, invalid later rounds before a valid round, and
  ids `round-5`/`round-6` (the last valid round and one past the path) checked. `safe_scenarios`' description now
  reads "across 1 to 10 next-round pre-money valuations", matching the `preMoneys` schema bounds (asserted against
  the schema in `backend/test/server.e2e.test.ts`).
- **Comparison-run ids, outcome row matching and generated pro-rata ids** (`code/test/rounds.path-refs-qa.test.ts`,
  26 tests, QA round 44 added 4; 3 fail on the round-43 code): the no-pay-to-play comparison run reserves the same
  row ids as the main run, so a fresh id that avoids an unmatched `payToPlay.participating` string keeps one id in
  both (on the round-43 code the comparison's id lookups missed the row, `preferenceAfterWithout` fell to 0 and
  `finalWithoutPayToPlay`'s ids disagreed with `final`'s); an outcome row is matched in the comparison result by id
  and name, else by a unique name, because a pro-rata purchase carried as `pro-rata:<group>:<round>` can share an id
  with a group whose id is `<group>:<round>`'s new `pro-rata:<group>` row in the run without pay-to-play (on the
  round-43 code the comparison read that row's ownership, 4.69% instead of 4.44%); and `reservePathRowIds`
  simulates the `pro-rata:<group>` and `option:exercise:<grant>` row ids the cap table creates before a secondary
  buyer's id, so a sale sent with raw id `pro-rata:gA` is bumped to `secondary:pro-rata:gA` and a resale naming the
  raw id is rejected as `computeCapTable` rejects it (on the round-43 code the path resolved it). Probes on the
  fixed code: a seeded hostile-id differential sweep (holders with preferred terms and pro-rata rights, SAFEs,
  notes, note protections, secondary sales and chained resales, pro-rata groups, priced and later-round pay-to-play,
  invalid later rounds, up to five rounds; compared on stages, sales, pro-rata takes, pay-to-play outcomes and
  comparisons, anti-dilution, exit waterfall and `pathRows`) 20,000 tables in four modes (10 seeds x 500 each), 0 mismatches and 0
  duplicate ids (the round-43 code failed 45 of 4,600 tables in two of the modes); 565 five-round `round_forecast`
  comparisons 0 mismatches; targeted probes for holder names equal to fresh ids (case, surrounding spaces, `#2`),
  groups equal to row ids or holder names, `group:round-1` against a real `group:...` id, secondary ids differing
  by case or trimmed spaces, chained resales through renamed buyers, note protections on a renamed holder or note,
  renamed SAFE conversions, a `round-5`/`round-6` boundary and invalid later rounds.
- **Sale seller renames, exercised grant ids and comparison lineage** (`code/test/rounds.path-refs-qa.test.ts`,
  32 tests, QA round 45 added 6; all 6 fail on the round-44 code): a secondary sale's `seller` follows only the
  renames of holders and of earlier sales — a string equal to a renamed later (or its own) sale's old id names no
  buyer at that lookup, and when it named a holder by name the path now sells that holder instead of throwing
  `no holder with id or name "secondary:pro-rata:x"`; a grant keeps the id `computeCapTable` gives the input as sent
  (`grant:round-1` when a holder held `round-1`), so renaming the holder does not free `round-1` for the grant and
  its exercised row stays `exercise:grant:round-1` — a sale naming that row resolves to it and a pro-rata group
  naming it joins its shares in a later round; the with/without pay-to-play comparison finds a carried pro-rata
  purchase in the comparison run by the take that made it (creation round, group and claim kind), so a purchase that
  exists only with pay-to-play reads no other row of the same name (two holders named Alice: 10% / $600,000 copied
  instead of the row being absent), two purchases sharing a name (two SAFEs named Kestrel) each read their own
  preference (preference 0 instead of $333,333.33 on the round-44 code), and a carried purchase that participates in
  a later round is compared with its own carried pro-rata right (100%: 30% / $1.5M with and without; 50%: 21.67%
  and $916,666.67 against 13.33% and $708,333.33; the round-44 code gave 10% / $1M and 5.45% / $500k). Probes on the
  fixed code: a hostile-id differential sweep with duplicate ids and hostile-shaped names against ordinary-id
  mirrors, compared on stages, rows, sales, pro-rata takes, pay-to-play outcomes and with/without comparisons,
  anti-dilution, exit classes, exit waterfall at $5M and $50M, `finalWithoutPayToPlay`, `optionCash`, and
  `round_forecast` in 1 to 5 rounds, up to five rounds and invalid later rounds — 60,000 tables on the fixed code in
  four modes (30 seeds x 500 each) with 0 mismatches, 0 duplicate ids and 0 forecast mismatches, after an earlier
  80,000-table run of the same four modes (40 seeds x 500 each, 0 mismatches); on the round-44 code the corrected
  sweep failed 10 tables of 22,800 with the seller-remap throw (the comparison and grant bugs are not reachable by
  hostile-vs-mirror comparison because ordinary-id tables share them); a no-rename parity check of the first stage
  against `computeCapTable` ids included (9,400 tables, 0 mismatches); targeted probes for participating by a
  fresh-id-shaped
  literal, an old `round-<n>` id, a unique name or a duplicate name, a non-participant (founder, SAFE id, path id,
  unknown string), empty versus absent `payToPlay`, a released path id for a grant, a secondary id `pro-rata:gA` or
  an exercised grant id with a resale naming the raw or bumped id, and a five-round path with invalid rounds.

- **Comparison claim groups, carried purchase identity and carried group ids** (`code/test/rounds.path-refs-qa.test.ts`,
  37 tests, QA round 46 added 5; all 5 fail on the round-45 code): a participant whose `proRataGroup` is a label other
  than its id is compared with its own group's purchase (on the round-45 code its comparison left the take out: 20% /
  $2M instead of 28.33% / $2,208,333.33 for a 50% right: 36.67% / $2,416,666.67 against 28.33% / $2,208,333.33); a
  claim whose group happens to equal the participant's id (another holder's group, a SAFE id) is not read for it (on
  the round-45 code another holder's group `h1` gave 26.67% / $2,333,333.33 instead of the same 18.89% /
  $2,138,888.89 as when its group is an ordinary label); a later round's `participating` naming a carried purchase
  by its group's old id
  follows a renamed group — an orphan `round-1` (`group:round-1`), a renamed holder's default group (`holder:round-1`)
  or a renamed SAFE (`safe:round-1`) (on the round-45 code the literal `pro-rata:round-1:1` named nobody and the
  purchase converted at 5% instead of participating at 21.67% / $916,666.67); and a carried purchase's comparison row
  is found only by its creation take, so a SAFE claim that takes the group in the comparison under the same carried
  id and investor name is not read for a purchase that exists only with pay-to-play (on the round-45 code 5% /
  $500,000 instead of the row being absent: 29.17% and preference 0). Probes on the fixed code: a 25,000-table
  hostile-id differential sweep (prefixed/path ids, duplicate raw ids and hostile-shaped names; holders, SAFEs,
  notes, note protections, option grants with exercises, secondary sales and chained resales, pro-rata groups
  including SAFE, note and exercised-row ids, priced and later-round pay-to-play, up to four later rounds; hostile
  against ordinary-id mirrors, plus a group-relabel check — every private/label group renamed to a fresh label must
  leave every number unchanged; stages, rows, sales, pro-rata takes, pay-to-play outcomes and comparisons,
  anti-dilution, exit classes and waterfall at $3M/$15M/$60M, `pathRows`, `round_forecast` in 2 rounds) 0 mismatches,
  0 duplicate ids; a 25,000-table plain-id sweep comparing with/without-pay-to-play values against the path with
  pay-to-play stripped (fractional take-up and shares, SAFE/note-id groups, matching holder and SAFE names) 0
  mismatches; a 25,000-table path-vs-`computeCapTable` sweep (hostile stage 1 by names and numbers, plain stage 1
  exactly including ids, plain `finalWithoutPayToPlay` against the stripped path exactly) 0 mismatches. Targeted
  probes also checked holder default groups from renamed ids and renamed SAFE ids.

### Limits

- **Anti-dilution is modelled for convertible notes that have it only** (see the convertible notes section). A
  down round still warns that the round's other preferred shares are not adjusted. Secondary sales are modelled
  at the priced round's close (next section); secondary sales between later rounds and new SAFEs or notes between
  rounds are not modelled. Pro rata rights are modelled (section above).
- **Pay-to-play** (`PricedRound.payToPlay`, on the priced round or a later round) is modelled per existing
  preferred holder: a holder not in `participating` whose series is priced below its own price per share
  (`invested / shares`) converts to common stock, or to a lesser series on the terms given (`convertTo`), keeping
  its shares and losing its preference (or part of it); a participant keeps its preferred and buys its full pro
  rata share of the round. The conversion changes no share count, so the round price is unchanged. Not modelled:
  pay-to-play for unconverted SAFEs or notes, a participation amount other than the full pro rata share, and
  other rights lost on conversion. A holder that does not participate but has its own `proRataPct` still buys that
  share: it is a separate pro-rata row, left out of the holder's outcome, and the dilution path's with/against
  comparison leaves it out on both sides (ownership is unchanged by a conversion: 25% against 25%). A term-sheet
  offer carries the same provision (`offers[i].payToPlay`; see the term-sheet comparison below). Decisions:
  `key_decisions/2026-12-22-pay-to-play.md`.
- **Later rounds start after the priced round.** With only SAFEs and no priced round, set the priced round first.
- **Series names and terms**: each later round's terms apply to its own investors only. Holders entered by hand with
  preferred terms keep them.

## Secondary sales (`CapTableInput.secondaries`)

"Founders sell 1,000,000 shares to a new investor at the Series A price: what do they get, and who owns what
after?" A secondary sale moves existing shares from a holder to a buyer at a price per share. It is modelled when
the priced round closes, or today when no round is modelled.

| Rule | In FounderKit | Source | Status |
|---|---|---|---|
| What moves | `shares` of the seller's holding go to a new buyer row (id = the sale's id). No new shares are issued and the company receives none of the money: the round price, SAFE and note conversions, pool top-up, pro rata, anti-dilution, pay-to-play and the totals are unchanged from the same cap table without the sale | A transfer of existing shares; standard secondary sale | Definition; hand-computed (`code/test/captable.secondary.test.ts`) |
| Price | `pricePerShare` the buyer pays, or `atRoundPrice: true` for the modelled round's price per share; proceeds = `shares x price` to the seller | Agreed price | Definition |
| Class and preference | The buyer holds the seller's class: common stock; or preferred of the same series and terms with `invested x shares sold / shares held` moved to the buyer and the rest kept by the seller, so total preference (`multiple x invested`) is unchanged. Pro rata rights do not transfer | Technical reading: a direct secondary transfers the shares; transfer restrictions and rights of first refusal are not modelled | FounderKit's reading; hand-computed |
| Timing | At the priced round's close (or today). The seller's pro rata in that round is on the shares it held entering it; later rounds start from the post-sale table, with the buyer and the seller's remaining shares and preference carried forward. A pay-to-play conversion comes first: the buyer holds the class the seller has after it (common, or the lesser series), and the pay-to-play outcome for a holder that also sells states its shares, ownership and preference after the sale (so it agrees with the ownership rows and the dilution path's with/against pay-to-play) | Same transfer of existing shares | Hand-computed for one path and for a holder converted, participating or converted to a lesser series that sells (`captable.secondary.test.ts`) |
| Founder ownership | `founderPctAfter` (and `founderDilutionPct`) counts the founder's shares after the sale; a founder that sells or buys moves the founder stake | Definition | Hand-computed |

### Independent checks

- **By hand** (`code/test/captable.secondary.test.ts`, 18 tests): Founders 6M common, Seed 3M preferred (3M
  invested, 1.00), Series A 4M pre / 2M at 4/9 (total 13.5M). Founders sell 1M at the round price: 1M x 4/9 =
  444,444.44; Founders 5M (37.037%), buyer 1M (7.4074%); total preferences 5M unchanged; at a 20M exit Founders
  7.41M and the buyer 1.48M. A fixed-price sale with no round (Founders 8M at $2.00 for 1M -> $2M; 80% -> 70%,
  buyer 10%; at an 8M exit Founders 5.25M, buyer 0.75M, Seed 2M). Seed sells 1M preferred at $0.50: buyer gets
  invested 1M of the Seed series, Seed keeps 2M invested 2M; at a 6M exit Seed fund 2M, buyer 1M, Series A 2M,
  Founders 1M. Pro rata on the pre-sale shares; a pay-to-play conversion leaves the buyer common; a buyer sold
  on; a buyer and a scaled preference carried into a Series B (9M pre / 3M: Founders 27.78%, buyer 5.56%; at a
  15M exit Seed fund 2M, buyer 1M, Founders 4.8M, A 3.6M, B 3.6M). A holder converted (to common or a 0.5x shadow
  series) or participating in pay-to-play that also sells shares: its outcome states the shares, preference and
  ownership left after the sale (e.g. 2M of 13.5M = 14.81%, preference $3M → $1M as Shadow; converted to common,
  $3M → $0; participating, $3M → $2.67M and 25.93% including its 1.5M pro-rata shares), and the path compares with
  and without pay-to-play on that same post-sale holding (25.9% against 20.4% with its own 50% pro-rata right).
- **Round numbers unchanged**: the same cap table with SAFEs and a pool top-up gives the same price, total,
  pool top-up, SAFE shares and new investor shares with and without the sale (`captable.secondary.test.ts`).

### Limits

- **Not modelled**: transfer restrictions and rights of first refusal, merging a buyer into an existing holder's
  row (the buyer is always its own row), capital gains and other tax, sales between later rounds (only at the
  priced round's close or today), and secondary sales in term-sheet comparison (`offers.ts` leaves them out).
  Decisions: `key_decisions/2026-12-23-secondary-sale.md`.

## Option grants and exercise (`CapTableInput.optionGrants`)

"Alice has 1,000,000 options at $0.10 and exercised 400,000: what did the company receive, who is diluted, what
does everyone get in a sale, and what happens to the rest in the next round?" An option grant is `shares`
options to buy common stock at `strikePrice` a share, with `exercised` shares already exercised and optional
vesting (`grantDate`, `totalMonths` monthly vesting, `cliffMonths`). The exercise is modelled when the priced
round closes, or today when no round is modelled. Expiry, early exercise and tax are not modelled.

| Rule | In FounderKit | Source | Status |
|---|---|---|---|
| Granted options | When `optionGrants` is listed, the granted total is the sum of the grants (`optionsGranted` is ignored, with a warning when a non-zero total differs). Granted options count in the fully diluted total `S = issued + granted + unissued pool`, as they always did: granting dilutes the existing holders | Standard fully diluted capitalization; YC post-money safe "Company Capitalization" counts "all options ... outstanding" | Definition; checked against YC's capitalization in the SAFE tests |
| Exercise | `exercised` shares move from Options granted to a new common row for the holder (id `exercise:<grant id>`, kind `employee` unless set). The company receives `exercised x strikePrice` cash. Issued shares rise by `exercised` (the other holders' share of the issued stock becomes `issuedBefore / (issuedBefore + exercised)`); the fully diluted total and every holder's fully diluted ownership are unchanged, because the shares were already counted as granted options | Option mechanics: an option is the right to buy shares at the exercise price; exercising issues the shares and pays the exercise price to the company. No stock plan or option agreement was re-read for this page | **FounderKit's reading**; hand-computed (`code/test/captable.option-exercise.test.ts`). The company's cash (`optionCash`, `cashPaid`) is carried into the Runway view's cash in the bank and into the exit's company proceeds (see "Exercise cash in runway and exit") |
| Vesting (`grantDate`, `totalMonths`, `cliffMonths`) | With `totalMonths` set (1 to 600), the grant vests **monthly**: 1/totalMonths of its shares each month from `grantDate`. Nothing vests before `cliffMonths` months (0 to totalMonths, default 0); the first cliffMonths all vest on the cliff date (month `cliffMonths` after `grantDate`; months are calendar months with the day clamped to month end). Vested shares are **rounded down to whole shares**: `floor(shares x vestedMonths / totalMonths)` (at totalMonths, all shares). Vesting is measured at **one date**: the priced round's `closeDate` when it has one, else `exitDate`, else `CapTableInput.asOf` (today in the app); with no date a vesting grant is treated as fully vested with a warning. The unvested part is **not exercisable** (an `exercised` above the vested shares is refused: "cannot exercise X options; only Y are vested on DATE (...)") and is **not paid at an exit**; granted options (vested and unvested) still count fully diluted from the start, as before. `OptionGrantOutcome.vested`, `unvested`, `vestedUnexercised` and `vesting` (`grantDate`, `totalMonths`, `cliffMonths`, `asOf`, `vestedMonths`), and the result's `optionsVested`, `optionsUnvested`, `optionsVestedUnexercised` and `vestingAsOf`; the grant table, the text and the exit text show them. A grant without `totalMonths` is fully vested (`vested = shares`, `vesting` null), exactly as before | Standard employee option vesting: a four-year monthly schedule with a one-year cliff and whole-share rounding (OCF's cumulative round-down). No stock plan or option agreement was re-read for this page | **FounderKit's reading**; hand-computed (`code/test/captable.vesting.test.ts`): 1M, 48 months, 12-month cliff: 0 vested at 11 months, 250,000 at 12, 270,833 at 13, 979,166 at 47, 1M at 48; month-end clamping (granted Jan 31: month 1 is Feb 28) |
| Timing | At the priced round's close (or today): the round price, SAFE and note conversions, pool top-up, pro rata, anti-dilution and pay-to-play are unchanged (the fully diluted total is the same either way). A holder with the same name as a shareholder gets its own common row, with a warning | As for secondary sales | Hand-computed; a same-name holder tested |
| Value at the round price | `valueAtRoundPrice = exercised x round price`; `gainAtRoundPrice = value - cashPaid`; `inTheMoney = strike < round price`. An exercise when the strike is above the round price is reported as a loss | Definition | Hand-computed |
| Exit waterfall: unexercised options | An unexercised grant with a strike is an exit class (`strike`) over its **vested unexercised** shares (`vested - exercised`; a grant without vesting: all unexercised shares), paid its **spread** `shares x (common price - strike)` when in the money, and nothing when out of the money. Out-of-the-money options are left out of the common split (so common is not diluted by an option no one would exercise). The strike on the in-the-money options is cash to the company: `ExitWaterfall.strikeCash`. **Payouts plus `strikeCash` equal the exit value** (where no common stock exists and every option is out of the money, the rest is left `unallocated`: payouts plus strike cash plus unallocated equal the exit value). **Unvested options are not paid a spread at an exit** (they are not exercisable); a strike-0 vesting grant is paid as common on its vested unexercised shares only | Standard "options in the money are exercised, out of the money are not": the exit value is the price the buyer pays for the equity, and an option holder's share is the spread, the strike going to the company | **FounderKit's reading**; hand-computed. The alternative (adding the strike to the pot, payouts summing to the exit) pays option holders more than the spread and takes it from common; rejected |
| Solving the common price | `left = p x (units + pure common + in-the-money option shares)` after preferences and participation caps. Options are taken in strike order, each only while the price after including it stays above its strike (an option that would not gain by exercising is out of the money, and so is every dearer one). With no pure common, the cheapest option sets the price (`left / shares`) | Standard water-fill; the stability test is "an option holder exercises only if the price after the exercise is above the strike" | FounderKit's reading; hand-computed and in a seeded sweep |
| Exercised shares | Common stock: paid the common price (having paid the strike), carried as an ordinary common holder row into the later rounds | Definition | Hand-computed; a later-round path tested |
| Strike 0, plain total | A grant at strike 0, and the plain `optionsGranted` total (no grants listed), are paid as common stock with no strike cash: exactly the old treatment (`takes: 'common'`) | — | Every existing waterfall test unchanged |
| Later rounds | Unexercised options carry their strikes into the next round (`optionGrants` with the unexercised shares); the exit after the last round pays their spread. A **vesting** grant also carries its schedule and `vestingPriorExercised` (the shares exercised so far): the carried grant's vested shares are `floor((carried shares + prior exercised) x vestedMonths / totalMonths) - prior exercised`, so it stays on the original grant's dates (each round measured at its own `closeDate`). Each grant carries its `afterRound` flag: a grant made after the priced round's close is a granted option before the first later round (in its pre-money), out of the pool the round before it left | As `optionsGranted` always carried | Hand-computed (Seed at 12 months, Series A at 24 and 36: 400,000 and 650,000 vested of the carried 900,000 / 750,000, with 100,000 exercised in Seed) |
| Grants after a round's close (`afterRound`) | `afterRound: true` = the grant was made after the priced round closes, **out of the post-round pool**: the shares are not in the round's pre-money (`grantedBefore` = grants without it), so the round price, SAFE and note conversions, pool top-up, pro rata and anti-dilution are those without the grant; after the round the unissued pool falls by the grant (`available + topUp - afterGranted`; refused when the grant exceeds the pool the round leaves) and the granted options rise by the same amount, so the fully diluted total after the round is unchanged (pool shares become options) and existing holders are not diluted until a later round. The "Options granted" row shows sharesBefore = `grantedBefore` (0 for these grants) and sharesAfter = all unexercised options; an exercised after-close grant issues common shares and pays the company as any grant. With no priced round the flag changes nothing (a grant today) | A grant made after a financing comes out of the pool the financing left, not the pre-money; the effective date is the round's close (the cap table has no grant dates, as it has no round close date) | Hand-computed (`code/test/captable.exercise-cash.test.ts`) |

| OCF export | One `OPTION` grant per grant entered for the whole grant at its strike; the exercised shares as an OCF exercise of the grant (`TX_EQUITY_COMPENSATION_EXERCISE`) resulting in common stock issued from the stock plan (`stock_plan_id`) at the strike price, so the importer's pool (the plan's reserve less what names it) comes back the same. A **vesting** grant: the issuance is dated the grant date and `vestings` lists each monthly vesting date and its whole shares (cumulative round-down, the last entry taking the remainder); the import reads a monthly `vestings` schedule and the issuance date back into `grantDate`, `totalMonths` and `cliffMonths`, and for a grant with exercised shares restates the whole grant with `exercised` so the original schedule survives. Notes say what is assumed (one grant per grant entered; expiry not recorded; vesting written as `vestings`) and what is not carried (exercise dates, dated the as-of date; a grant marked `afterRound` is written as granted before the round, since OCF 1.2.1 has no field for the grant's effective date — QA round 29). A grant at strike 0 comes back as grants when any grant has a strike or vesting (otherwise the plain total) | OCF `vestings` (`{date, amount}`), `date` and `exercise_price` on `TX_EQUITY_COMPENSATION_ISSUANCE`; `TX_EQUITY_COMPENSATION_EXERCISE` (`resulting_security_ids`); `TX_STOCK_ISSUANCE` (and `stock_plan_id`) for the shares | Checked against the vendored OCF 1.2.1 schemas (the export tests validate every file); `code/test/ocf-vesting.test.ts` |

| OCF import (vesting) | A grant whose `vestings` is one entry a month from the first vesting date to the last (all dates = the issuance date + month n), adding up to the whole quantity: imported with monthly vesting from the issuance date, `totalMonths` = first vesting month + entries - 1, `cliffMonths` = the first vesting month when it is 2 or more (month 1 reads as no cliff: they vest alike). Anything else (annual entries, dates not monthly, amounts not adding up) is imported without vesting with a note | OCF 1.2.1 `vestings` is a materialized list, not terms; the reconstruction is FounderKit's | `code/test/ocf-vesting.test.ts`: 48/12 cliff (37 entries: 250,000 then 20,833 a month and a 20,834 remainder), cliff 24, no cliff, a partial exercise (whole grant + 250,000 exercised), a strike-0 grant, a non-monthly schedule |

### Independent checks

- **By hand** (`code/test/captable.option-exercise.test.ts`, arithmetic in the comments): Founders 8M, pool 1M,
  Alice 1M options at $0.10, 400,000 exercised: $40,000 cash, issued 8M -> 8.4M (the other holders' share of the
  issued stock 95.2%), fully diluted Founders 80%, Alice 4%, options 6%, pool 10%; at a $10M exit p = 10/9,
  Founders 8,888,888.89, Alice's common 444,444.44, Alice's options 606,666.67 (the spread), strike cash $60,000
  (payouts 9.94M + 60,000 = $10M). Zero exercise; all exercised (no options left, no strike cash); strike $2.00
  above a $10M exit's $1.25 price (paid nothing, Founders take $10M) and above an $8M pre / $2M seed's $0.8889
  price (exercising 500,000 paid $1M for $444,444.44, a loss of $555,555.56); in the money at a seed price of
  7/9 ($311,111.11 value, $271,111.11 gain; the round price, pool top-up, total and ownership unchanged without
  the exercise); Seed then Series A (price 7/3, total 15M, Founders 53.3333%, Alice 2.6667%, options 4%;
  at a $50M exit p = 350/96, Founders 29,166,666.67, Alice's options 2,127,500, strike cash $60,000); next to a
  1x preferred series (preference paid first, then the spread; $22M exit where it converts); a dissolution; a
  strike-0 grant paid as common; grants replacing `optionsGranted`; refusals; a founder-kind grant.
- **Seeded sweep** (60 random cap tables with 1-3 grants, random strikes, half with a priced round, 5 exits
  each): payouts plus strike cash equal the exit; every in-the-money option pays exactly `shares x (p - strike)`
  at the one common price and every out-of-the-money option pays nothing; strike cash is the strike on the
  in-the-money options; when the in-the-money set is the same with and without the exercise, Founders' payout is
  unchanged, the holder's payout less the cash paid equals its option row without the exercise, and the company's
  strike cash falls by the cash already paid; out of the money, exercising dilutes the other holders.
- **OCF export and round trip**: the OPTION grant for the whole 1,000,000 at `exercise_price` 0.1, the exercise of
  400,000 resulting in the common issuance at 0.1 from the plan, the stock plan reserve (granted + pool) and common
  authorized (issued + granted + pool), the counts and the notes (assumed, not carried) are asserted in
  `code/test/captable.option-exercise.test.ts` and `code/test/ocf-option-qa.test.ts`.
  `code/test/ocf-option-roundtrip.test.ts` (12 tests) checks export -> import -> `computeCapTable` ->
  `exitPayouts`/`exitPayoutFn` give the same numbers: after a partial exercise; after a Seed round ($8M pre / $2M,
  10% pool) and a later Series A; with no exercise; an older package without the exercise transaction; a grant
  holder who is also a shareholder (one OCF stakeholder, so the exercised shares merge into that holder: same
  totals and exit, rows regrouped); and grants read from the tutorial, Acme and seed-to-a packages, strike-0-only
  packages, missing/clamped/refused strikes and the 200-grant bound.
- **Text, tool, view**: the exit line ("Alice (options) $607K (options)") and strike note
  (`backend/test/server.e2e.test.ts`), the view's Option grants table, editor, ownership and exit rows
  (`frontend/test/option-exercise.display.test.ts`), the tool's refusals and the view save
  (`backend/test/option-exercise.test.ts`, e2e), and one browser check in `infra/web-demo/check.mjs`.

### Exercise cash in runway and exit (2026-12-23, round 28)

The exercise payments are carried into the company's cash and the exit proceeds:

- **Runway** (`code/src/runway.ts`): `RunwayInput.cashFromExercises` (set by `runwayWithOptionCash(ws.runway,
  ws.capTable)` = `optionExerciseCash(ws.capTable)`, the same total as `CapTableResult.optionCash`) is added to the
  cash in the bank today (`NormalizedRunwayInput.cash = cash + cashFromExercises`), so runway months, cash-out
  month, breakeven, the raise needed and the investor update's cash and runway are computed from it. An insight
  says how much of the cash came from exercises. The Runway view's "Cash in bank today" field stays the founder's
  number and a note shows the exercise part added to it. Without exercised options the plan is unchanged.
  `runwayScenarios` (the scenarios table) normalizes the plan once: its Base case is the plan itself, the exercise
  cash counted once (QA round 29 fixed it being added twice, which showed $1.08M for $1M + $40,000).
- **Exit** (`code/src/waterfall.ts`): `ExitWaterfall.optionCash` is the cash the company already received from
  exercises before the exit, and `ExitWaterfall.companyProceeds = optionCash + strikeCash` is **the exit proceeds
  the company receives from options** in a sale (the strike on in-the-money options withheld at the exit plus what
  the exercises already paid). In the money, `companyProceeds` is the same exercised or not: the strike is paid
  once, at the exercise or at the exit. After later rounds `RoundPath.optionCash` sums the path's exercise cash
  and is passed to `exitWaterfall(..., { optionCash })` (the final result's own `optionCash` is 0: no new
  exercise in the later rounds). `companyProceeds` is not part of the payouts; payouts plus `strikeCash` still
  equal the exit value. The text and the view's exit note name the company proceeds and its two parts.
  **In a dissolution** the company is distributing its cash (the amount left to distribute is the exit value):
  the exercise cash already received is in that pot if not spent, so counting it again as proceeds would double
  count it. `companyProceeds` is then `strikeCash` only, and the text and view say the option exercises already
  paid $X to the company (part of the company's cash, the amount left to distribute, if not spent), not extra
  proceeds of the exit (QA round 29; before the fix the text called $40,000 paid earlier "not in the payouts").
- **Tools** (`backend/src/tools/captable.ts`, `runway.ts`): the `cap_table_modeler` description names `afterRound` and the
  exercise cash carried into the runway and the exit's company proceeds (including the dissolution reading); the
  `runway_simulator` description says the cash in the bank includes the cash from option exercises on the cap table
  (QA round 29).
- **Hand-computed** (`code/test/captable.exercise-cash.test.ts`): Founders 8M, pool 1M, Alice 1M at $0.10, 400,000
  exercised: $40,000 cash, 10.0 -> 10.4 months on $1M cash and $100K/month burn (cash-out month 11); $10M exit
  `optionCash` $40,000 + `strikeCash` $60,000 = `companyProceeds` $100,000, the same as with no exercise ($0 +
  $100,000) and all exercised ($100,000 + $0); a $2.00 strike above the exit price: $800,000 exercise cash, no
  strike cash at the exit; after Seed and Series A the exit after Series A carries the $40,000 paid in Seed;
  after-round grant: Seed $1M at $9M pre, price $1.00, total 10M, pool 1M -> 800,000, Founders 80% after (a
  before-round grant gives price 9/9.2, total 10.2M, Founders 78.26%), 200,000 options 2% fully diluted, at a
  $20M exit spread $414,782.61 and strike cash $20,000; exercised 100,000 of 200,000 at $0.50: $50,000 cash,
  issued 8.1M, fully diluted unchanged; refused above the post-round pool; a non-boolean `afterRound` refused;
  no round: unchanged; carried into Series A's pre-money (total 10M, price $2.00). QA round 29: the same $40,000
  example in a dissolution with $1M left to distribute (p = 1/9, strike cash $60,000 withheld, payouts $940,000)
  has `optionCash` $40,000 and `companyProceeds` $60,000 (the sale at the same value: $100,000); with $1.5M left
  and a $2M Seed preference the options are out of the money: strike cash 0, `companyProceeds` 0. The scenarios
  need $1M + $40,000 at $100K payroll and $10K MRR growing 5% at an 80% margin: 11.6 months and -$1.79M lowest
  cash in the Base row, the same as the tiles (11.2 months and -$1.83M without the exercise cash).
  `backend/test/exercise-cash.test.ts`: schema, store repair, the exit text's company proceeds lines (sale and
  dissolution), the runway summary (10.4 vs 10.0 months) and the investor update numbers.

### Limits

- **Expiry, early exercise (83(b)), ISO/NSO tax and withholding are not modelled**; an option is exercised in full
  or in part as entered, up to its vested shares.
- **Vesting is monthly from the grant date and measured at one date** (the round closeDate, else the exit date,
  else `asOf`/today): the whole grant vests 1/totalMonths a month (no daily proration, no back-loading or
  milestone vesting, no acceleration on a change of control), vested shares round down to whole shares, and a
  cliff of 0 and 1 month vest the same. A pause in employment (termination, leave) is not modelled: the schedule
  runs to the end of the period.
- **Unvested options are not paid at an exit** (the exit pays the spread on the vested unexercised options only):
  no acceleration or repurchase right is modelled at the sale.
- **The company's cash from exercises is carried into the runway's cash today and the exit's company proceeds,
  and no further**: it is not added to the exit value pot (payouts plus `strikeCash` still equal the exit value),
  not to a later round's pre-money, and not netted out of the runway (if the founder's "cash in bank today"
  already includes the exercise receipts, the exercise cash is counted twice: enter the cash without it). In a
  dissolution the exercise cash is part of the company's cash being distributed (the amount left to distribute),
  so it is not counted again as exit proceeds; the strike withheld at the wind-down is withheld from the option
  holders' spread, not distributed.
- **The exit value is the price paid for the equity**: the strike on in-the-money options is withheld from the
  option holder's share and paid to the company, so payouts plus `strikeCash` equal the exit value. If a buyer
  pays an enterprise value including the company's cash, the numbers differ by that cash.
- **Out-of-the-money options are left out of the common split** (not exercised). Where including an option would
  push the common price below its strike, it is treated as not exercised (it would not gain); a very large
  option grant can therefore be worth nothing at an exit even though the price without it is above its strike.
- **Grants are the granted options**: entering `optionGrants` replaces `optionsGranted`. A mix ("some options
  with a strike, plus a plain total without one") is not modelled; enter every grant.
- **Options after a priced round**: a grant marked `afterRound: true` is made after the priced round's close out
  of the post-round pool (see "Grants after a round's close"); a grant without it is part of the pre-round fully
  diluted count. Options granted after a later round's close (not just after the first priced round) have no
  separate date: enter them as `afterRound: true` too (they are in the next later round's pre-money), or model
  them as holders.
- **Term-sheet comparison** applies the saved grants to every offer as entered (the exit spread is priced in
  each offer's waterfall); options granted out of an offer's pool top-up are not granted to holders.
- **OCF import** (round 27, round 29 for vesting) reads each outstanding option grant with its holder and strike
  price into `optionGrants` (the options still outstanding: exercised shares are already shareholder rows, so the
  grant's exercise is not re-applied and the exercise cash is not shown); a package with no struck grant and no
  vesting comes back as the plain total (`optionsGranted`). The export's placeholder grant (no `optionGrants`)
  still has `exercise_price` 0. Monthly `vestings` schedules are imported and exported (see the OCF rows above);
  expiry is not (expiration_date is always null).
  Decisions: `key_decisions/2026-12-23-option-grants-and-exercise.md`,
  `key_decisions/2026-12-23-option-vesting.md`.

## Term sheet comparison (`code/src/offers.ts`)

"We have two term sheets: which is better for us?" Two to four offers for the next priced round, each modelled as
that round on today's cap table (same holders, options, pool, SAFEs, notes, pro rata rights; the saved round keeps
its name and close date). Everything per offer is the cap table and the waterfall above; what is new is listed here.

| Number | In FounderKit | Source | Status |
|---|---|---|---|
| Ownership, price, post-money per offer | `computeCapTable` with the offer as the round | Cap table section | Checked there (YC examples, second engine) |
| Effective pre-money | Pre-money less the pool top-up's value at the round price (`poolTopUp x price`) | Venture Hacks, "The Option Pool Shuffle" | Checked: its two examples, and a closed form (`post x (1 - pool%) - investment` with no pool before) |
| Payout by sale price | The exit waterfall after the round, under each offer's liquidation terms; SAFEs and notes converting in the round get the offer's terms on their own amounts | Exit waterfall section; YC's Safe Preferred Stock | Checked: closed forms, and the independent waterfall on random cap tables |
| Crossovers | Sale prices where one offer starts to pay the focus holder more than another. Each payout is a continuous, piecewise-linear function of the sale price; the difference of two is split into pieces until each is linear (checked at two inner points), so the zero inside a piece is exact; above 4x the largest preference, conversion breakpoint or post-money both are linear and a crossing there is solved from the slopes | Follows from the waterfall rules | Checked: a closed form, and an independent search on random cap tables |
| Best offer by range | Between two consecutive crossovers or tie boundaries (where two offers start or stop paying the same) no pair changes order, so one probe per range decides it | Same | Checked: three probes per range against the independent waterfall |
| What each term costs | From the first offer to each other one, change one term at a time in this order: pre-money, amount, pool, preference multiple, participation (with its cap), seniority, pay-to-play; each step is the change in the focus holder's ownership and payout | A decomposition, not a source: the steps add up to the whole difference by construction; with another order the split between steps can differ (said in the text and the view) | Checked: the steps add up (to 10^-9), one step by hand (including the pay-to-play step) |
| Pay-to-play per offer (`offers[i].payToPlay`, 2026-12-23) | The offer's round carries the provision through the cap table's own pay-to-play: an existing preferred holder in scope not in `participating` whose series is priced below its own price per share converts to common (or `convertTo`, a lesser series) keeping its shares and losing its preference (or part of it); a participant keeps its preferred and buys its full pro rata share. Shares and round price do not move; preferences, the waterfall and (for a participant) ownership do. `afterLaterRounds` carries the conversion into the later rounds | Pay-to-play section (`key_decisions/2026-12-22-pay-to-play.md`) | Checked: `code/test/offers.paytoplay.test.ts`, by hand: conversion to common (total preferences $5M → $2M; founders get x - 5M against 2/3 (x - 2M) below $8M, x/2 above; P2P leads $2M–$12M), participation (Seed 33.3% and $3.67M preference, new investors 16.7%), a 0.5x shadow series (preference $1.5M; founders 2/3 (x - 2M) from $6.5M to $7.5M, x/2 above), `appliesTo`, after the Series A (preferences $11M against $8M; the path engine's waterfall agrees) |
| Later rounds' own pay-to-play (`afterLaterRounds`) | Each saved later round's pay-to-play provision, the same for every offer, applied by the path engine to the offer's round followed by the later rounds. `OfferOutcome.laterPayToPlay` carries each such round's outcomes with and without the provision, and the insights state them: `Pay-to-play after <round>: under <offer>, ...` (holder outcomes, total preferences and founders, with vs without) | Pay-to-play section; the offer's own `payToPlay` replaces only the saved priced round's provision | Checked: `code/test/offers.paytoplay.test.ts`, by hand: Series A 8M pre / 2M with `payToPlay: {}` after each offer — Seed fund converts to common; preferences $4M against $7M; founders 40% against 40% under A (6M pre / 2M) and 38.1% under B (5M pre / 2M); the insight sentence; not applied or stated without `afterLaterRounds` |
| Notes' anti-dilution, MFN and annual compounding (2026-12-23) | The cap table's notes, applied to every offer: the offer's round is the note's conversion round (lowest of cap, discount and the offer's round price; MFN on a later note's better cap or discount; annual compounding to the saved round's close date); with `afterLaterRounds` the offer's round is the seed a converted note's anti-dilution is carried into (a later round below its conversion price lowers it) | Convertible notes section; MFN and anti-dilution (`key_decisions/2026-12-22-convertible-anti-dilution-mfn.md`); annual compounding (`key_decisions/2026-12-22-note-annual-compounding.md`) | Checked: `code/test/offers.notes.test.ts`, by hand: full ratchet in the Series A (High: $1.00 → $0.5357, 3.7333M shares, founders 44.64% against 50.51% without; Low: $0.80 → $0.48, 4.1667M, 40% against 44.44%; $13.21M against $12M at a $30M sale); MFN (Early on Later's $10M cap at $1.00, founders 75.76% against 78.51% without; no effect at the $0.80 round price); annual compounding ($1.21M against $1.20M simple, founders 85.41% against 85.46%) |
| After the later rounds (`afterLaterRounds`) | Each offer's round followed by the saved later rounds (the dilution path engine); the sale, its default prices (from the last round's post-money), crossovers, ranges, term steps and counter-offers are all after the last round, where every series keeps its own preference | Dilution path section | Checked: a seed and Series A case by hand (founders own 13/22 of the as-converted shares after Acme and the A; the crossover moves to `10M x fA / (fA - fB)`, $385M), and on 25 random cap tables the payouts equal the path engine's waterfall |
| Counter-offer | For each offer that is not the best at one sale price (`matchAt`; default the tabled sale nearest 2x the largest post-money), the pre-money at which it, other terms unchanged, pays the focus holder as much as the best one: bisection from its own pre-money up (doubling to a bracket, then halving to 10^-9). The focus payout rises with the pre-money (the same money buys fewer shares; the preference is a multiple of the money). When no pre-money up to $10^12 is enough (the preference takes that sale first, whatever the price), it says so. The other lever: the highest preference multiple at which the offer, at its own pre-money, pays as much (bisection on 0 to its multiple; shown rounded down to 0.01x, a ceiling to ask for), or "even none is not enough" | Follows from the waterfall rules | Checked: closed forms for both levers, the impossible case, and on random cap tables the independent waterfall at the solved pre-money (it pays the target; 0.1% lower pays less) and at the solved multiple (it pays the target; 0.1% higher pays less) |

### Independent checks

- **By hand** (`code/test/offers.test.ts`): two founders (10M shares). Acme: $5M at $20M pre, 15% pool, 2x
  participating: $1.625 a share, $3.75M pool top-up, $16.25M effective, founders 65%, and founders get
  `13/17 (x - $10M)` of a sale `x`. Beta: $5M at $16M pre, 10% pool, 1x: founders 139/210, Beta converts above
  $18.9M, founders get `x - $5M` below that and `139/189 x` above. The crossover is `$10M x 13 x 189 / 94` =
  $261,382,978.72; nobody pays the founders anything below $5M; Beta leads between. Counter-offer at a $50M sale:
  Acme would need `5M / s - 5M` pre-money with `s = 0.85 (1 - (139/189 x 50) / 40)`, $67.9M, or, at $20M, a
  participating preference of at most `(50M - 139/189 x 50M x 17/13) / 5M` = 0.38x. Beta against Beta at
  2x non-participating: Beta leads from $5M to $37.8M (`$10M x 189 / 50`), then they pay the same; no pre-money can
  close that gap below the conversion point (the preference comes first).
- **Venture Hacks examples**: $8M pre, $2M, 6M shares: a 20% pool gives $1.00 and $6M effective; 10% gives $7/6
  ($1.17) and $7M. The pool is the only term that differs, worth 10 points of ownership.
- **Independent waterfall** (`code/test/review/indep-waterfall.ts`, written for the 2026-12-15 review without the
  engine's code): 120 random cap tables (the review's generator: founders, earlier preferred series with random
  terms, SAFEs) with two random offers each. Every tabled payout agrees to 10^-6 of the sale price; an independent
  crossover search (1,500 geometric grid points and a bisection on the reference) finds the same crossovers, 53 of
  them, to 10^-5; the engine's own payouts at each crossover agree; three probes in each best-offer range agree on
  the leader (or the tie); every counter-offer pre-money (57 of them) pays the target in the reference and a 0.1%
  lower pre-money pays less; every counter-offer multiple (18) pays the target and a 0.1% higher one pays less. The reference reads each offer as the round itself (not through the engine's `offerRound`); breaking that
  function, or interpolating crossovers at piece midpoints, fails the sweep.
- **Text and view agree** (`frontend/test/offers.display.test.ts`): the assistant's payout rows and sale-range
  sentence and the view's tables on 60 random cap tables (a third of the offers with a pay-to-play provision),
  and the pay-to-play row, editor, term step and insights by hand.
- **Round-20/21 terms in the comparison** (`code/test/offers.paytoplay.test.ts`, `code/test/offers.notes.test.ts`):
  16 hand-computed pay-to-play cases and 11 note cases (anti-dilution, MFN, annual compounding), 27 of them failing
  on the code before this change; backend schema, store and e2e (`compare_term_sheets` over stdio: ownership,
  preferences, payout rows, the pay-to-play term step, the saved provision).

### Limits

- **The sale is just after the offer's round, or after the saved later rounds** (`afterLaterRounds`); the later
  rounds are the same for every offer (as saved), and the offer's investors have no pro rata in them.
- **The terms modelled are the money terms**: pre-money, amount, pool, preference multiple, participation and its
  cap, seniority, pay-to-play (conversion to common or a lesser series, full pro rata participation). A note's
  anti-dilution, MFN and annual compounding are the cap table's and apply to every offer, stated in the insights.
  Board seats, protective provisions, the new preferred's own anti-dilution, redemption, dividends, drag-along and
  the investors' own pro rata in later rounds are not compared.
- **An offer's pay-to-play replaces the saved round's**, as its liquidation terms do: omitted means none. A
  provision with participation by an amount other than the full pro rata share, or other rights lost on
  conversion, is not modelled (see the pay-to-play limits above). A saved later round's own provision is kept
  (it is the same for every offer) and applied when `afterLaterRounds` is set; the insights state it.
- **The cost of each term depends on the order** of the steps (fixed, stated); the total does not.
- **Counter-offers move one term at a time**: the pre-money, or the preference multiple. A pool size or a
  participation cap that would match is not solved for (dropping participation or matching the other offer's pool
  is in the term steps).
- Term sheets are saved in the workspace file and never put in a read-only link (a founder may not be free to share an investor's terms).

## Investor update (`code/src/update.ts`)

"Draft this month's investor update." The numbers come from the engines above, for the current calendar month;
the words (highlights, lowlights, goals for next month, asks) come from the founder through the assistant and are
never computed. Each update the founder records as sent keeps its numbers, its text, its goals and its asks
(`updates.sent` in the workspace, the last 36), and the next update is compared with the most recent one.

**What became of last time's goals and asks** (round 6b). The next draft lists the most recent sent update's goals,
then its asks, numbered as sent (Goal 1, Ask 1). What became of each is the founder's to say: the assistant passes
`follow_up: [{ kind, number, status, note }]` from the conversation (`done`, `partly`, `not-done`, `dropped`; for an
ask they read "answered", "partly answered", "no answer yet", "no longer needed"), merged item by item; `open`
clears one, `[]` clears all. FounderKit computes nothing here: it keeps the item's text exactly as sent, puts only
items with a status into the email ("Goals from our November 2026 update:", "Asks from ..."), and flags open ones
under "what investors will notice" ("1 goal from your November 2026 update has no status yet: ...") so a promise
is not dropped silently. A follow-up for an item that does not exist, or with an unknown status, is ignored (and
refused by the tool's schema). Updates recorded before round 6b have no goals or asks, so there is nothing to follow
up.

| Number | In FounderKit | Source | Status |
|---|---|---|---|
| Cash, net burn | The runway plan's cash and month-1 net burn (operating, without one-off costs): the same figures as the runway view | Runway section | Checked there; by hand here |
| Runway, cash-out month | The runway plan with month 1 = this month; the cash-out month is the calendar month in which the balance goes below zero (`cashOutLabel`) | Runway section | Checked: by hand (12.5 months, December 2027 from December 2026) and 300 seeded flat plans against the closed form `start + floor(cash / burn)` |
| Change in runway | The change in the **cash-out month**, in whole months (`monthsBetween`), not in months of runway: a month later, one month less of runway with the same cash-out month is on plan | Our choice: the date is what investors compare from one update to the next | Checked: by hand (February 2028 to December 2027 is 2 months earlier), "same cash-out month", a cash-out that appears or goes away, and the 300-plan sweep |
| MRR, MoM growth, customers, burn multiple | MRR and customers as entered; growth and burn multiple from the metrics engine, or left out when their inputs were not entered | SaaS metrics section | Checked: by hand (net new MRR 5,000 on a start of 50,000 is 10%; 60,000 / (5,000 x 12) = 1.0x) |
| Round | Committed cheques (pipeline stage "committed") of the target, as in the pipeline view | Pipeline section | Checked by hand |
| Change | Now minus the last update; money also as a percent of the last update's value (one decimal, left out when that was 0); growth in percentage points; a lower burn multiple is good. Money is not compared across a currency change | Arithmetic | Checked by hand (-150,000 is -10.7% of 1,400,000; +4,400 is +11.7% of 37,600) |
| What investors will notice | A cash-out month earlier (or later) than in the last update; a cash-out that appeared (or went away); MRR lower than in the last update; a goal or ask of the last update with no status yet; under 6 months of runway; more than 45 days since the last update; a currency change | Our choice of what an investor reading two updates in a row checks first | Checked by hand, each one |

### Independent checks

- **By hand** (`code/test/update.test.ts`): cash 1,250,000 at a burn of 100,000 from December 2026 runs 12.5 months
  and runs out in month 13, December 2027; against an update with 1,400,000, a burn of 90,000 and a cash-out in
  February 2028: cash -$150K (-10.7%), burn +$10K (+11.1%), 2 months earlier, +$300K committed, 35 days since
  2026-11-15. The whole email text is pinned.
- **Independent closed form**: 300 seeded flat plans (no revenue, constant burn), two months up to 3 apart: the
  cash-out month is `start + floor(cash / burn)`, runway `cash / burn`, and the shift and its flag match, computed
  without the engine's helpers.
- **The view and the assistant agree**: on 40 seeded workspaces the email text in the view is the text the
  assistant reads (`frontend/test/update.display.test.ts`).
- **End to end over stdio** (`backend/test/server.e2e.test.ts`): draft, record, then 200,000 less cash at the same
  burn reads "-$200K, -16.0%" and "2 months earlier". Goals and asks recorded, then listed as open, answered one
  call at a time, cleared one at a time and all at once, and an item that does not exist refused.

### Limits

- The numbers are this month's plan and inputs, not the books: cash and burn are what the founder entered in the
  runway view. If the founder has not updated them, the update repeats last month's.
- The baseline is the most recent recorded update for a different period: a period is never compared with itself. Recording a second update for the same period replaces the first (and says so); an update with no words (no highlights, lowlights, goals or asks) is refused, so an empty update never becomes the baseline (stranger QA, round 6e). An update sent but not recorded is not known to FounderKit.
- The sample company's update from last month is fictional; it is dropped when the founder makes the sample their
  own workspace.
- The text is plain and in English; the assistant can restyle it, but every number should stay as FounderKit has it.

## Exit waterfall (`code/src/waterfall.ts`)

Until 2026-12-15 FounderKit split every exit pro rata, which overstated what founders and employees get in a small
exit. The split now follows the liquidation preferences. Defaults are the standard terms: 1x, non-participating,
every series pari passu.

| Rule | In FounderKit | Source | Status |
|---|---|---|---|
| Preference | `multiple x money invested`, per series; multiple default 1 (0 to 10) | Feld and Mendelson (multiple of the original purchase price) | Checked |
| Order of payment | Higher `seniority` is paid in full first; equal seniority shares pro rata to the preferences (pari passu); default all 0 | Feld and Mendelson (stacked or pari passu); the EDGAR charter (ratable sharing when short) | Checked |
| Non-participating | The series takes the greater of its preference or what it gets as converted to common | YC safe ("greater of", "standard non-participating Preferred Stock"); Feld and Mendelson; the EDGAR charter | Checked |
| Participating | Preference, then a pro rata share of the rest with common, as converted | Feld and Mendelson (full participation) | Checked |
| Participation cap | Stops at `cap x money invested` in total, preference included; above that the series converts when converting pays more | Feld and Mendelson (a 3x cap is the 1x preference plus 2x more; converting is at the holder's election) | Checked |
| Participation cap at or below the preference multiple (2026-12-21) | Pays exactly as non-participating: the preference or conversion, whichever pays more, and no as-converted share, so a SAFE's Liquidity Capitalization leaves the series out while it takes its preference. The terms stay as written in the cap table, with a warning ("it pays as non-participating"); the split, the conversion choice and the grouping into series use the paying terms (`payingTerms`) | The cap counts the preference (Feld and Mendelson; the NVCA model charter's capped alternative caps the aggregate of the preference and participation), so nothing is left to participate in; YC post-money safe, "Liquidity Capitalization" third bullet (securities paid a liquidation preference "in lieu of" the as-converted payment are left out) | Checked by hand (`code/test/waterfall.capped-participation.test.ts`) and by a property test: 300 seeded workspaces, about 9,600 sale prices, every holder paid the same in both forms. Until 2026-12-21 the series was counted in the Liquidity Capitalization and a SAFE was paid more (below) |
| Who decides | One decision per series ("had all shares of the series been converted"); holders of one series with the same terms and price are one series; SAFEs that convert at the same price are one series, and a SAFE that converts at the round price joins the round's series; before any round each SAFE decides on its own (it is a contract, not stock) | The EDGAR charter wording; YC user guide B.1 (each safe price is its own series, Series A-1, A-2) | Checked |
| Several series converting | Start with none converting; walk the series from the lowest conversion threshold (preference per share, or cap per share) up and flip the first that gains by changing its choice; repeat until none gains | FounderKit's method. For pari passu non-participating series it converts them in order of threshold and never undoes a conversion | Own method, checked against a brute force over every combination (below) |
| SAFE converted in the round | Safe Preferred Stock with the round's multiple, participation and seniority, on the SAFE's purchase amount (its per-share preference is the Safe Price) | YC safe "Safe Preferred Stock"; user guide B.1, B.2 and the version 1.2 note | Checked |
| SAFE in a sale before any priced round | The greater of its Purchase Amount or its Conversion Amount: shares = amount / (cap / Liquidity Capitalization), where the Liquidity Capitalization counts common, granted options, converting preferred, participating preferred (whose cap, if any, is above its preference) and converting safes, and leaves out the unissued pool and preferred that takes only its preference (non-participating, or capped at or below its preference); senior to common | YC post-money safe, "Liquidity Event", "Liquidation Priority", "Liquidity Capitalization"; user guide Example 1 and Example 2 questions 3 and 4 | Checked for post-money safes, and for a pre-money safe next to a post-money one against Example 2 (review 2026-12-15). Pre-money safes leave every safe out of their capitalization (the guide's Example 2 does this; the original pre-money safe form itself was not read) |
| Participating preferred in the Liquidity Capitalization | Counted: it takes its preference *and* an as-converted share, and the safe leaves out only securities paid a preference "in lieu of" the as-converted payment. Not counted when its cap is at or below its preference (2026-12-21): it never takes an as-converted share | YC post-money safe, "Liquidity Capitalization" third bullet | Reading, not settled by an example (review 2026-12-15, R4) |
| Where the safe's Cash-Out Amount sits | On par with the most junior preferred series. With one level of preferred (any seniority number) that is on par with all preferred, as the safe says. Until review R2 (2026-12-15) safes sat at seniority 0, so a lone preferred series entered as seniority 1 was paid ahead of them | YC post-money safe 1(d)(ii): "On par with payments for other Safes and/or Preferred Stock" | Checked for one level of preferred. With stacked preferred the safe does not say which level: see limits |
| Uncapped SAFE before a round | Takes its Purchase Amount (the Cash-Out Amount) | YC safe, "Cash-Out Amount" | Checked for an MFN-only safe (its Liquidity Price is the sale price, so converting pays the same). A discount-only safe can take more: the cap table shows a warning with the range (see limits) |
| Dissolution Event (2026-12-23) | `exitWaterfall` / `exitPayouts` with `{ dissolution: true }` (`cap_table_modeler` `exitValue` + `dissolution: true`; the view's Event select). Before any priced round each SAFE takes its Purchase Amount (the Cash-Out Amount) **only** and never converts, whatever the cap or discount would pay in a sale; on par with preferred (the same seniority as in a sale), junior to notes as debt, senior to common, pro rata if the Proceeds are short. Preferred stock, notes and common are split as in a sale (a charter's deemed liquidation); a note before a round is repaid its principal plus interest accrued to `exitDate` (principal only without one). After a priced round the SAFEs are already Safe Preferred Stock, so a dissolution is the same split as a sale. The view labels the SAFE "Purchase Amount back" and a pre-round note's take "Debt", and filters the discount-only sale warning; the text says "Dissolution at $X", labels the SAFE "(Purchase Amount back)", labels a pre-round note "(debt)", leaves that sale warning out too (QA round 25) and names convertible notes as debt when there is no SAFE | YC post-money safe, section 1(c) "Dissolution Event" and 1(d) "Liquidation Priority"; user guide Q&A A.5 and A.6 | Checked against the form and guide text; hand-computed (`code/test/waterfall.dissolution.test.ts`, `code/test/captable.note-debt.test.ts`, `backend/test/dissolution.test.ts`, `frontend/test/dissolution.display.test.ts`): YC Example 1 at a $10M dissolution pays $200,000 and $800,000 against $500,000 and $1,000,000 in a sale; the same split as a sale after a round; a note's accrued interest is debt paid first |
| Breakpoint | The exit value above which a series converts, found by bisection on the exit value (60 steps) for the 12 series with the largest preferences, within a fixed amount of work (3 million series evaluations per waterfall; past it the rest are left out) | Own method | Checked by a property test (the choice changes across each breakpoint). Not always a single switch: see limits |
| Exit scenarios (2026-12-23) | `exitScenarios(result, exitPrices)` runs `exitWaterfall` with `breakpoints: false` at each price (1 to 20 positive finite numbers, validated; no split of its own) and groups the payouts by holder name (two grants to one person are added up). `total` is the sum of the payouts = the exit price less the in-the-money options' strike cash (also reported); `holders[].invested` is the preferred, SAFE, note or round money (a note's principal, its interest being a return) or `shares x strike` for an in-the-money option grant (nothing for an out-of-the-money option: it is not exercised), and `multiple = proceeds / invested` only when `invested > 0` | Multiple of invested capital: proceeds over capital put in (MOIC); for options, the spread over the exercise cost | Own convention; proceeds and strike cash reuse the waterfall's checked numbers (`code/test/exit-scenarios.test.ts`, hand-computed at $2M, $5M and $20M with a SAFE, a note, a vesting option grant and a priced round) |
| Investor returns (2026-12-24) | `investorReturns(result, exitPrices, opts?)` calls `exitScenarios` (the exit waterfall; no split of its own) and classifies each holder name once: an investor is a non-option holder with invested > 0 (preferred stock, SAFE Purchase Amount, note principal, round or pro-rata money); everyone else — common stock, founders, advisors, employees, option grants (their strike is an exercise cost, not an investment) and investor rows with 0 invested — is summed in `common` ("Founders and common") with no invested amount. Per investor: `invested`, `proceeds` at each price, `multiples` = proceeds / invested rounded to 2 decimals, `bestMultiple` / `bestAt` and `worstMultiple` / `worstAt` (the first price on a tie); prices validated by `exitScenarios` (1 to 20 positive finite numbers) | Multiple of invested capital (proceeds over capital put in), rounded to 2 decimals | Own convention; reuses the exit scenarios' checked numbers (`code/test/investor-returns.test.ts`, hand-computed on the sample company at $5M / $10M / $25M / $50M and a pre-round SAFE and note at $2M / $5M / $20M) |
| Round scenarios (2026-12-23) | `roundScenarios(capTable, { raise, preMoneys, poolPct?, investor? })` runs `computeCapTable` once per pre-money with the scenario's priced round (`preMoney`, `investment: raise`, `targetPoolPct: poolPct` when given) on the cap table before the round (a saved `round` is replaced; later rounds, offers and secondaries are left out; no round math of its own). Each scenario reports `pricePerShare`, `postMoney`, `newShares` (= `CapTableResult.newInvestorShares`, raise / price), and `holders: [{ holder, before, after }]` from the result rows' `pctBefore` / `pctAfter` (the new investor last, named `investor`; the unissued pool always present, 0% when none). Validation: raise > 0, 1 to 20 positive finite pre-moneys, poolPct 0 to 30, non-empty investor | As the priced round (YC user guide examples, second engine) | Checked by reuse of the priced round; hand-computed on the sample company (`code/test/round-scenarios.test.ts`) at $24M, $36M and $48M pre with a $6M raise (SAFEs at cap: price 2.2527 / 3.3791 / 4.5055, new investor 20% / 14.3% / 11.1%, founders diluted 49.5% / 38.5% to 33.8% / 26.3% at $24M), poolPct 10 (the saved Series A: 30.7% / 23.9%, pool 10%), and $12M pre where Harbor's 20% discount binds |
| SAFE and note scenarios (2026-12-26) | `safeScenarios(capTable, { id?, index?, hypothetical?, preMoneys?, investment?, closeDate?, currency? })` runs `computeCapTable` once per pre-money valuation on the saved cap table (the saved round replaced by the scenario's pre-money; later rounds and offers left out; no conversion math of its own). The round keeps the saved round's investment, option pool top-up / target and close date unless `investment` is given (a plain round with no pool top-up), and with no saved round and no investment passes a negligible investment so the round price and conversion are those of the pre-money fully diluted cap table right after conversion (no new money). The instrument is a saved SAFE or note chosen by `id` or 0-based `index` in the list of SAFEs (amount > 0) then notes (principal > 0), default the first SAFE else the first note, or a hypothetical (`type` `safe post-money` / `safe pre-money` / `note`, `amount`, `cap?`, `discountPct?`, `interestRatePct?`, `issueDate?`, `maturityDate?`) appended to the matching list. Each scenario is `{ preMoney, pricePerShare, conversionPrice, shares, ownershipPct, binding }` from the result's `pricePerShare` and the instrument's `safeConversions` / `noteConversions` entry (`price`, `shares`, `pctAfter`, `basis` = cap / discount / round, the model's tie order cap, discount, round). Default `preMoneys` = 0.5x, 0.75x, 1x, 1.5x, 2x the cap (an uncapped instrument needs `preMoneys`). Validation: 1 to 10 positive finite pre-moneys (at most 1e15), `investment` > 0, real dates 1970 to 2100, index a whole number in range, id matching one saved row, hypothetical amount > 0, cap >= 0, discountPct 0 to 90, interestRatePct 0 to 100, maturity not before issue, no mix of saved and hypothetical | As the priced round and SAFE / note conversion (`computeCapTable`) | Checked by reuse; hand-computed in `code/test/safe-scenarios.test.ts`: with 9,000,000 founder shares and a $500,000 post-money SAFE at an $8M cap, $8M pre (1x) gives company capitalization 9.6M, cap price 0.833333, 600,000 shares and 3.5714% after a $6M round; $16M pre (2x) cap price 0.833333, 600,000 shares, 4.5455%; $4M pre (0.5x) the round binds (price 0.388889, 1,285,714.29 shares, 5%); a 20% discount binds at $6M and $12M pre (0.422222 and 0.955556) and the cap at $25M (1.222222); a $500,000 note at 10% from 2025-01-01 to 2026-01-01 accrues $50,000 and converts $550,000 (cap price 1.111111 at $20M pre, 495,000 shares, 4.7393%); each scenario equals `computeCapTable` at the same pre-money; validation and empty-cap-table messages |
| Cofounder equity split (2026-12-26) | `cofounderSplit({ cofounders, factorWeights?, vesting? }, { today? })` (2 to 12 cofounders, each scored 0 to 10 on `role`, `commitment`, `idea`, `capital`; missing = 0) computes weighted points = sum of (factor weight x score) with relative `factorWeights` (omitted: 1 for each factor someone scored above 0; explicit: a factor left out weighs 0). Names and titles are single-line text: runs of whitespace (newlines, tabs, repeated spaces) collapse to one space and the ends are trimmed before the length and duplicate checks. Each cofounder's `points` is rounded to 4 decimals and `totalPoints` is the sum of those rounded points, so a table's Points column adds up to its Total row (shares use the exact raw points); a positive factor weight too small for the display reads `<0.01%` as its share of the total weight or `<0.000001` when the weight itself rounds to 0 at 6 decimals, in the text report, the Markdown and the Founder split panel (`fmtFactorWeight` / `fmtFactorWeightPct`). Shares are `points / total points x 100` rounded to 0.01% by largest remainder (`apportion`, 2 decimals; ties to the earlier cofounder): the largest fractional remainders take the leftover hundredths first, so `basisPoints` are integers summing to exactly 10000. A cofounder with 0 basis points is warned that their points are positive but their share is under 0.01% and rounds to 0.00% when their raw points are positive, else that they have no points from the weighted factors. Vesting (shared): `cliffMonths` 0 to 120 (default 12), `totalMonths` 1 to 120 (default 48, at least `cliffMonths`), `startDate` (default today); `cliffDate` = `addMonths(startDate, cliffMonths)` (null when 0), `firstVestDate` = `addMonths(startDate, max(1, cliffMonths))`, `fullyVestedDate` = `addMonths(startDate, totalMonths)`; month m has `vestedMonths` = 0 before the cliff else min(m, totalMonths) and `vestedFraction` = vestedMonths / totalMonths | Own weighted-score convention (like a points-based equity calculator), not an industry standard; the 12-month cliff and 48-month period are the common default | Checked by hand (`code/test/cofounder-split.test.ts`): scores 9/10/8, 7/8/6, 5/6/4 on weights 40/35/25 give 910 + 710 + 510 = 2130 points -> 42.7230% / 33.3333% / 23.9437% -> 42.72% / 33.33% / 23.95% (Cy takes the leftover hundredth); three equal cofounders give 33.34% / 33.33% / 33.33% (first takes it); seven equal give four at 14.29% and three at 14.28%; 1 vs 2 gives 33.33% / 66.67%. A 48-month grant with a 12-month cliff starting 2026-01-01: 0% in months 1-11, 25% (10.68% + 8.3325% + 5.9875%) at 2027-01-01, 27.0834% at month 13, 50% at month 24, 100% at 2030-01-01; no cliff starting 2026-01-31: first vest 2026-02-28 (clamped), 1/24 each month. QA round 40 (`code/test/cofounder-split.qa.test.ts`, 6; `backend/test/cofounder-split.qa.test.ts`, 3): three cofounders at 0.33333 give rows 0.3333 and total 0.9999 (not 1); a positive 1e-9 weight reads `<0.01%` / `<0.000001`; a positive share under 0.01% is told it rounds to 0.00%. QA round 41 (`code/test/cofounder-split.markdown-qa.test.ts`, 7; `backend/test/cofounder-split.qa.test.ts` +1; `frontend/test/founder-split-panel.test.ts` +1): weight 1e-9 reads `| Commitment | <0.000001 | <0.01% |` in the Markdown and `weight <0.000001 · <0.01% of the total weight` in the panel; a name or title with a newline or tab shows as one space in every output; the view accepts `totalPoints: 0` when every point rounds to 0 (scores 0.00001 and 0.00002: shares 33.33% / 66.67%) and rejects a `totalPoints` that is not the rows' sum, a `weightPct` that is not the factor's own share, and impossible dates (`2026-02-30`) |
| Equity grant planner (2026-12-28) | `planOptionGrants(saved, { grants, vesting?, strikePrice?, asOf? }, { today? })` adds 1 to 50 planned option grants (name; whole `shares` above 0 or `pct` of the saved cap table's fully diluted shares before the plan, converted to whole shares by rounding 0.5 up; optional `strikePrice`, `grantDate`, `totalMonths` 0 to 600 with 0 = no vesting, `cliffMonths`, `kind`, `afterRound`; a plan-level `vesting` sets defaults of 48 months and a 12-month cliff from `asOf`) to the saved option grants and runs `capTableDiff` (before: the saved cap table at `asOf`; after: the same cap table with the combined grants and `optionPoolAvailable` lowered by the shares granted before the saved round; an `afterRound` grant with a saved round comes out of the post-round pool, as in `computeCapTable`), so every share count and ownership percent is `computeCapTable`'s (no cap table math of its own). A saved plain `optionsGranted` total with no `optionGrants` is carried as one grant without vesting at strike 0 so the plan does not drop it from fully diluted shares. Pool: `before` / `after` are the modelled unissued pool row (after the saved round and its top-up), `used` the planned shares, `shortfall` = max(0, used - before); the fully diluted increase is `capTableDiff`'s `newSharesIssued` (the shortfall, the extra top-up when a saved round sizes the pool to a percent of post-money and the plan uses pool shares before it, or — with a fixed `round.poolTopUp` `{ shares }` that does not grow for the plan — the shares granted before the round beyond `optionPoolAvailable`, which count before the round and dilute; the warning names the fixed top-up and those shares, and `shortfall` stays `max(0, used - before)` against the modelled pool row, so it is 0 when the fixed top-up alone covers the planned shares). Vesting: `vestingSchedule` on the planned grants at `asOf` (same `vestedShares`: 1/totalMonths a month from `grantDate`, nothing before the cliff, the cliff months vest on the cliff date, rounded down; no vesting math of its own). Strike: the grant's, else the plan's, else the saved round's price per share, else 0 (does not change shares or ownership). Percentages are shares / fully diluted before and after (`computeCapTable(...).totalAfter`), 4 decimals. `pct` is converted against the fully diluted count before the plan, so a pool-funded grant keeps its percent after; one that exceeds the pool shows a smaller `pctAfter`. | Own model, the same as `cap_table_modeler` (`computeCapTable` / `capTableDiff`) and `vesting_schedule` (`vestingSchedule`) | Hand-checked cap tables in `code/test/grant-plan.test.ts` (21 tests: pct to shares and rounding, a covered pool, shortfall, no pool, carried `optionsGranted`, saved round price strike, `afterRound` and its post-round pool error, a fixed `poolTopUp` with shares beyond the pre-round pool and a percent target that tops the pool up again, vesting / no vesting / cliff / overrides, id collisions, immutability, every error path) and compared directly with `computeCapTable` and `vestingSchedule`; backend schema and report in `backend/test/equity-grant-planner.test.ts` (14). A planning model, not legal or tax advice |
| Starter scenarios (2026-12-28) | `starterScenarios()` / `starter_scenarios` lists six named scenarios (`seed-round`, `safe-conversion`, `two-round-path`, `hire-two-engineers`, `bridge-raise`, `saas-scorecard`) of plain workspace-section data (one cap table, runway plan or metrics month; USD, an example company) and loads one as an unsaved what-if draft in its view (`draft: true`, the saved workspace's `revisions`, `scenario`; a blank workspace holding only that section). No math of its own: every number shown comes from the existing models — `computeCapTable`, `computeRoundPath` (later rounds), `simulateRunway`, `computeMetrics` — and nothing is saved | As the section's own model | Checked by reuse; hand-computed in `code/test/starter-scenarios.test.ts`: seed-round (price 24M / 10,636,190.48 = 2.2564, new investor 20%, pool 10%, Angel SAFE at its $8M cap 606,666.67 shares = 4.563%, founders 60.2%), safe-conversion (price 0.9444, Angel cap price 0.7265 = 4.0625%, Bridge 20% discount 0.7556 = 7.8125%, founders 53.125%), two-round-path ($1.5556 a share then $3.0247, founders 54.4% after Series A), hire-two-engineers (11.0 months with the hires against 14.2 without), bridge-raise (default alive with the bridge, 4.8 months without), saas-scorecard (growth 11.1% good, NRR 76.4% poor, magic number 1.71x great) || Multi-round forecast (2026-12-24) | `roundForecast(capTable, { rounds })` builds the forecast's `PricedRound` list (`preMoney`, `investment: raise`, `targetPoolPct: poolPct` when given, `investor`; the first round keeps a saved `closeDate`) and runs `computeRoundPath` once (no round math of its own): the first round on the cap table before any priced round, each later round on the cap table the round before leaves, so price per share is that round's pre-money over the post-round fully diluted shares. A saved `round` and saved `laterRounds` are replaced; offers and secondaries are left out. Each round reports `preMoney`, `raise`, `postMoney`, `pricePerShare`, `newShares` (= `CapTableResult.newInvestorShares`), and `holders: [{ holder, before, after }]` from the result rows' `pctBefore` / `pctAfter` (each round's new investor last, named `investor`, default "New investor" for one round and "Round N investor" for several; earlier rounds' investors keep their names; the unissued pool always present, 0% when none). Founders' total dilution: `founderPctBefore` from the first result and `founderPctAfter` from the last; relative dilution `1 - after / before`, points `before - after`. Validation: 1 to 5 rounds, each an object with positive finite `preMoney` and `raise`, `poolPct` 0 to 30, non-empty `investor` | As the priced round and later rounds (`computeRoundPath`) | Checked by reuse; hand-computed on the sample company (`code/test/round-forecast.test.ts`): $6M at $24M pre then $10M at $40M pre gives price 2.2527 then 3.0037 (on 13,317,073.17 post-round-1 shares), new shares 2,663,414.63 then 3,329,268.29, Maya 33.8% then 27.0%, Jonas 26.3% then 21.0%, founders 87.9% to 48.1% (down 39.9 points, 45.3% diluted); `poolPct: 10` then $10M at $50M pre gives pool 10% then 8.3%; a single round equals `round_scenarios` and `computeCapTable`; five rounds compound 1.25x shares each |
| Option vesting schedule (2026-12-24) | `vestingSchedule(capTable, { grant?, asOf? })` lists each grant's vesting dates (from the cliff, or month 1 without a cliff, through `totalMonths`) with the cumulative vested shares from `vestedShares` at each date (`addMonths(grantDate, m)`), and the vested/unvested shares at `asOf` (default today); no vesting math of its own. `grant` matches a grant id, a holder name, or a holder row id (by that holder's name), case-insensitively. A grant without `totalMonths` is not time-based: null dates, all shares vested, empty schedule. Validation reuses the cap table's grant parsing (`parseOptionGrants`) and checks `asOf` (a real date, 1970 to 2100) | As the cap table's vesting (`vestedShares`) | Checked by reuse and hand-computed (`code/test/vesting-schedule.test.ts`): a 48-month grant with a 12-month cliff granted 2025-01-01 (1,000,000 shares) has 37 vesting dates (months 12 to 48): 250,000 at the cliff, 270,833 at month 13, 500,000 at month 24, 750,000 at month 36, 979,166 at month 47 and 1,000,000 at month 48; at 13 months (2026-02-01) 270,833 vested and 729,167 unvested; before the cliff (2025-12-31) and before the grant date (2024-12-31) 0 vested; cliff 0 starts at month 1 with month-end clamping (2025-01-31 to 2025-02-28); cliff = period vests all on the last date |
| Cap table what-if diff (2026-12-24) | `capTableDiff(saved, whatIf)` runs `computeCapTable` twice — the saved cap table as it stands, and the same cap table with `whatIf` overlaid (omitted fields keep saved values; `holders`, `safes`, `notes`, `optionGrants` and `secondaries` replace saved lists; `round` replaces the saved round, `null` removes it; `asOf` and `exitDate` are measurement dates for both sides) — so it has no cap table math of its own. `before` / `after` are `{ fullyDilutedShares, roundName, holders: [{ holder, shares, pct }] }` from the result rows' `sharesAfter` / `pctAfter` and `totalAfter`. Rows are matched by id where the names agree, then by name (trimmed, case-insensitive, first unmatched row), then by id for a renamed holder's own id; positional slot ids (`new-investors`, `holder-N`, `safe-N`, `note-N`, `secondary-N`) match by name only, so a what-if round's new investor is not paired with the saved round's. `holders` is `[{ holder, beforeShares, afterShares, beforePct, afterPct, deltaShares, deltaPct }]` (delta = after minus before; `deltaPct` in percentage points; differences under 1e-9 read as 0); `added` / `removed` are `[{ holder, shares, pct }]`; `totals` is `{ fullyDilutedBefore, fullyDilutedAfter, newSharesIssued }` | As the cap table (`computeCapTable`) | Checked by reuse; hand-computed on the sample company (`code/test/cap-table-diff.test.ts`): saved Series A vs Series B $12M at $40M pre, 10% pool (postFD 14,648,083.62 to 15,321,558.73; Maya 30.7207% to 29.3704%, -1.3504 points; pool +67,347.51 shares; Acme Ventures added 23.0769%, Lead investor removed 20%; new shares issued +673,475.11); nothing changes with no fields or the same round (zero deltas); Advisors dropped and New Angel added; `round: null` removes the saved investor; option exercise adds the holder's common row; secondary sale adds the buyer; validation |


### Independent checks

- **Hand-computed waterfalls** (`code/test/waterfall.test.ts`, 23 tests): one 1x non-participating series below its
  preference, between the preference and the breakpoint, at it and above it; two series at different prices (the
  cheaper one converts first at $14M, the other at $32M), pari passu and stacked; 2x non-participating; 1x
  participating with a 3x cap (cap binds at $27M, converts above $36M); uncapped participating; SAFE preferred in a
  round at its purchase amount, also with a 2x round. Every expected number is worked out in a comment from the
  terms alone. Run against the 0.1 engine (commit 3c1cb0d), 20 of the 23 fail: 16 on the numbers (founders get $4M
  instead of $2.67M at a $6M sale, for example) and 4 because the waterfall function did not exist. The 3 that pass
  are the large exits where everyone converts, where the old split was already right.
- **YC's own numbers**: Example 1 questions 3 and 4 of the user guide. At $10M both safes convert: FounderKit pays
  $500,000 and $1,000,000 against YC's $500,026 and $1,000,053 (YC multiplies 561,764 and 1,123,529 shares by a
  price rounded to $0.8901; FounderKit gives the same share counts and $0.89005). At $3M neither converts: $200,000 and
  $800,000, and the $2M left is shared by the 9,550,000 common and option shares, as the guide says.
- **Independent review, 2026-12-15** (`code/test/waterfall.review.test.ts`, `reviews/2026-12-15-waterfall-review.md`):
  a third calculator written from the terms before reading the engine (`code/test/review/indep-waterfall.ts`: every
  combination of choices, keep those where no series gains alone, water-filling for caps). It agrees with the engine
  to a few cents on 11 hand-picked cap tables (several series at different prices and multiples, a series exactly at
  its breakpoint, a binding participation cap, two caps binding in turn, exits below the total preference, a stacked
  junior series wiped out, SAFEs of every kind converting in a 1x and in a 2x participating round, sales before a
  round with post-money, pre-money, mixed and uncapped safes), on YC Example 2 questions 3 and 4, and on a seeded
  sweep of 800 random cap tables with 6 exits each, including every reported breakpoint plus and minus $1. The
  review's first draft disagreed on one reading (participating preferred in the Liquidity Capitalization, R4); the
  engine's reading is the one the safe's wording supports. The text the assistant gets and the view's table agree
  holder by holder on 120 random cap tables (`frontend/test/waterfall.review.agreement.test.ts`).
- **Brute force** (`code/test/waterfall.prop.test.ts`, seeded, 200 random cap tables with preferred holders, SAFEs of
  every kind, rounds with random terms, about 2,000 exit values): a second implementation written separately in the
  test (it finds the common price by bisection instead of water-filling) tries every combination of series
  converting or not and keeps those where no series gains by changing its choice alone. FounderKit's split must be one
  of them. Also: payouts sum to the exit, are never negative, never fall as the exit grows (one exception, below), are
  pro rata once every series has converted, and each breakpoint is where the choice changes.
- **Cap at or below the preference** (`code/test/waterfall.capped-participation.test.ts`, 2026-12-21): the repro by
  hand at four sale prices in both forms, and 300 seeded workspaces (1 to 3 series, one row of a series sometimes
  written the other way, caps equal to, below and far below the multiple, other series with any terms, SAFEs of both
  kinds, options, a pool, a priced round half the time, with the round's own terms capped low too) compared at about
  9,600 sale prices: every holder's payout, how it is paid and the common price are the same in both forms. Against
  the engine before the fix, 655 of those (workspace, sale price) pairs in 89 of the 300 workspaces differed, by up
  to $99M. The two reference calculators above (the review's and the brute force) count a participating series in
  the Liquidity Capitalization only when its cap is above its preference since the same day; with the old rule, 24
  of the review sweep's 7,884 comparisons disagreed with the fixed engine, all of this kind.
- **Dissolution Event** (`code/test/waterfall.dissolution.test.ts`, 20 tests, 4 of them failing before the option
  existed; arithmetic in the comments): YC Example 1 at a $10M dissolution ($200,000 and $800,000, the $9M left
  shared by 9,250,000 founder and 300,000 option shares; $500,000 pays $100,000 and $400,000 pro rata; $3M pays the
  same as a sale); a SAFE next to preferred stock before a round at $15M (dissolution: SAFE $1M, Seed converts on the
  $14M left for $2.8M, founders $11.2M; sale: SAFE converts for $1.5M, Seed $2.7M, founders $10.8M), $4M, $2.5M
  pari passu and a participating Seed; a note as debt repaid first ($8M: note $1M, SAFE $500,000, founders $6.5M
  against $700,000 for the SAFE in a sale; $1.2M and $600K short); a 2x preferred series; after a priced round the
  dissolution equals the sale at $2M, $10M and $40M, with pay-to-play and a secondary sale, and after a later
  Series B; only notes and only common; negative, non-finite and $1e15 exits; a discount-only SAFE gets its
  Purchase Amount at any exit. The text (`backend/test/dissolution.test.ts`, 8 tests), the tool over stdio
  (`backend/test/server.e2e.test.ts`, 3 tests) and the view (`frontend/test/dissolution.display.test.ts`, 7 tests,
  including 40 random cap tables x 2 exits where the text's payouts and labels equal the view's table) are checked
  against the same numbers. Independent QA (2026-12-23, round 25, `logs/2026-12-23-r25-fk-qa-dissolution.md`): a
  brute-force dissolution reference written from section 1(c)/(d) agreed on 300 random cap tables x 8 exits (2,400
  cases) and the post-round split equaled the sale on 257 random cap tables with rounds, later rounds, secondary
  sales, pay-to-play and notes x 10 exits.
- **Exit scenarios** (`code/test/exit-scenarios.test.ts`, 12 tests, hand-computed; `backend/test/exit-scenarios.test.ts`,
  10 tests; `backend/test/server.e2e.test.ts`, 3 tests over stdio): a pre-round sale with a $1M post-money SAFE at a
  $10M cap, a $500,000 note at 10% simple from 2025-01-01 to `exitDate` 2026-01-01 ($50,000 interest) and a 1,000,000
  option grant at $0.10 with 48-month monthly vesting and a 12-month cliff (250,000 vested, 750,000 unvested) at $2M
  (Alice $450,000, SAFE $1M, note $550,000, option $0 out of the money), $5M (Alice $3,345,454.55, option $79,545.45,
  strike cash $25,000, total $4,975,000) and $20M (SAFE converts for 10% = $1,945,000, Alice $16,974,545.45, option
  $505,454.55 on the 250,000 vested shares only, total $19,975,000); multiples 1x / 1.1x for the SAFE and note, 3.18x
  and 20.22x for the in-the-money option over its $25,000 strike cost, none for common stock or an out-of-the-money
  option. A priced round (Founders 8M, 1M options, Series A $3M at $9M pre) at $2M, $6M and $20M matches
  `waterfall.test.ts` ($2M preference, $3M + $2,666,666.67 / $333,333.33, then 25% / 8/12 / 1/12). Two grants to one
  holder add up; a dissolution passes through; validation (empty, 21 prices, 0, negative, NaN, Infinity, non-number).
- **Investor returns** (`code/test/investor-returns.test.ts`, 21 tests, hand-computed; `backend/test/investor-returns.test.ts`,
  18 tests; `backend/test/server.e2e.test.ts`, 4 tests over stdio): the sample company after its Series A — Cedar Angels
  $500K invested: $333,333.33 (0.67x) at $5M, $500,000 (1x) at $10M, $1,233,824.93 (2.47x) at $25M, $2,525,372.66
  (5.05x) at $50M; Harbor Capital $1M: 0.67x / 1x / 1.65x / 3.37x; Lead investor $6M: 0.67x / 1x / 1x / 1.85x;
  founders and common $0 / $2.5M / $16.1M / $33M (investors plus common equal the exit price at every price). A
  pre-round $1M post-money SAFE at a $10M cap and $500,000 note at 10% to 2026-01-01: 1x -> 1.95x and 1.1x flat; the
  in-the-money option grant stays in the common total. Zero-invested rows (an investor row with common shares only,
  preferred invested 0, a strike-0 option) go to common and never divide by zero.
- **Round scenarios** (`code/test/round-scenarios.test.ts`, 13 tests, hand-computed; `backend/test/round-scenarios.test.ts`,
  14 tests; `backend/test/server.e2e.test.ts`, 4 tests over stdio): the sample company (Maya 4.5M, Jonas 3.5M,
  Advisors 0.1M, 600,000 options granted, 400,000 pool, Cedar Angels $500K post-money SAFE at an $8M cap, Harbor
  Capital $1M post-money SAFE at a $12M cap with a 20% discount) raising $6M: pre-money fully diluted 10,653,658.54
  (Cedar 665,853.66 + Harbor 887,804.88 at cap), price 2.2527 / 3.3791 / 4.5055 and new shares 2,663,414.63 /
  1,775,609.76 / 1,331,707.32 at $24M / $36M / $48M pre, new investor 20% / 14.3% / 11.1%, Maya 33.8% / 36.2% / 37.5%
  and Jonas 26.3% / 28.2% / 29.2% against 49.5% / 38.5% before; `poolPct: 10` at $24M gives the saved Series A
  (price 2.0480, 2,929,616.72 new shares, Maya 30.7%, pool 10%, new investor still 20%); `poolPct: 0` equals
  leaving it out; `poolPct: 30` is accepted; at $12M pre Harbor converts at its discount (price 1.0989, Harbor
  6.9444%); a cap table with no pool shows a 0% pool; each scenario equals `computeCapTable` with the same round;
  validation (raise 0 / negative / NaN / Infinity / non-number, empty / 21 / 0 / negative pre-moneys, poolPct -1 /
  31, empty investor).
- **SAFE and note scenarios** (`code/test/safe-scenarios.test.ts`, 32 tests, hand-computed; `backend/test/safe-scenarios.test.ts`,
  15 tests; `backend/test/server.e2e.test.ts`, 4 tests over stdio): a $500,000 post-money SAFE at an $8M cap with
  9,000,000 founder shares at 0.5x / 1x / 2x the cap: $4M pre the round price binds (0.388889, 1,285,714.29
  shares, 5%), $8M pre the cap binds (company capitalization 9.6M, 0.833333, 600,000 shares, 3.5714%), $16M pre
  the cap binds (0.833333, 600,000 shares, 4.5455%), each identical to `computeCapTable`; the default five
  valuations are 0.5x, 0.75x, 1x, 1.5x, 2x the cap; a pre-money SAFE converts at cap / pre-money fully diluted
  (562,500 shares at $16M vs 600,000 at $8M where the round binds); a 20% discount binds at $6M and $12M pre and
  the cap at $25M; a $500,000 note at 10% simple from 2025-01-01 to 2026-01-01 has $50,000 interest, $550,000
  converts, 495,000 shares and 4.7393% at $20M pre (cap price 1.111111); `closeDate` overrides the interest date,
  missing dates count none, past maturity is noted; selecting the first SAFE, the note by index or id, the list
  default ids, and the clash / missing id / index-out-of-range errors; hypothetical post-money, pre-money and note
  with interest (added alongside saved SAFEs); an explicit investment gives a plain round with no pool top-up;
  the sample at $24M pre matches `computeCapTable` (price 2.0480, Cedar 665,853.66 shares = 4.5457%, Harbor's 20%
  discount binds at $6M and $12M pre and the cap at $24M); validation (pre-moneys empty / 11 / 0 / negative / NaN /
  Infinity / non-number, uncapped instrument with no pre-moneys, investment 0, bad dates and selection, bad
  hypothetical terms) and the empty / no-instrument messages; nothing saved.
- **Starter scenarios** (`code/test/starter-scenarios.test.ts`, 9 tests, hand-computed; `backend/test/starter-scenarios.test.ts`,
  7 tests; `backend/test/server.e2e.test.ts`, 4 tests over stdio): a six-scenario list with unique ids and the three
  asked-for examples (a seed round, hiring two engineers, a SAFE converting); every scenario computed by its model:
  `seed-round` ($6M at $24M pre, 10% pool, $500K post-money SAFE at an $8M cap: price 2.2564, 2,659,047.62 new shares
  = 20%, pool 10%, Angel SAFE 606,666.67 shares at $0.8242 = 4.563%, Alex 33.85%, Sam 26.33%); `safe-conversion`
  ($4M at $12M pre: price 0.9444, Angel SAFE at its cap 688,235.29 shares = 4.0625%, Bridge SAFE at its 20% discount
  1,323,529.41 shares = 7.8125%, founders 26.5625% each); `two-round-path` (seed $1.5556 then Series A $3.0247 a
  share, Alex 30.25%, Sam 24.20%, Seed lead 15.56%, pool 10%, founders 100% -> 70% -> 54.4%); `hire-two-engineers`
  (month-1 net burn $121,400; 10.97 months, cash out in month 11 / 2027-10, against 14.15 months without the hires);
  `bridge-raise` (net burn $126,000; default alive, breakeven 2028-04, $1.5M raised, against 4.8 months without the
  bridge); `saas-scorecard` (growth 11.1% good, payback good, quick ratio good, magic number 1.71x great, burn
  multiple ok, revenue churn 4.9% ok, NRR 76.4% poor); id lookup trims and ignores case and returns fresh copies;
  the list text and the load note; schema (only `id`, no `save` field, empty / blank / overlong id refused); over
  stdio: list changes nothing, each scenario loads as a draft in its own view with the saved revisions and no sample
  or saved number (the file is byte for byte the same), Keep (`fk_save_section` with the draft's revisions) saves the
  section for the cap table, runway and metrics scenarios, and an unknown id or unknown field is an error.
- **Multi-round forecast** (`code/test/round-forecast.test.ts`, 20 tests, hand-computed; `backend/test/round-forecast.test.ts`,
  14 tests; `backend/test/server.e2e.test.ts`, 4 tests over stdio): the sample company with $6M at $24M pre then
  $10M at $40M pre: round 1 price 2.2527, 2,663,414.63 new shares, post-round shares 13,317,073.17; round 2 price
  3.0037 (40,000,000 / 13,317,073.17), 3,329,268.29 new shares, total 16,646,341.46; Maya 33.8% then 27.0%, Jonas
  26.3% then 21.0%, Cedar 5% then 4%, Harbor 6.7% then 5.3%, pool 3% then 2.4%, round 1 investor 20% then 16%,
  round 2 investor 20%; each round sums to 100%; founders 87.9% today to 48.1% after round 2 (down 39.9 points,
  45.3% of their stake). `poolPct: 10` in round 1 gives the saved Series A (price 2.0480, 2,929,616.72 new shares,
  pool 10%) and round 2 at $50M pre compounds on 14,648,083.62 shares (price 3.4134, pool 8.3%); `poolPct: 0`
  equals omitting it; five rounds compound 1.25x shares each; a down round prices and warns; a single round matches
  `round_scenarios` (and `computeCapTable`) in every number and holder, plus its `raise`; validation (empty / 6 rounds, non-object, preMoney and raise 0 /
  negative / NaN / Infinity / non-number, poolPct -1 / 31, empty investor).
- **Runway plan comparison** (`code/test/runway-compare.test.ts`, 12 tests, hand-computed; `backend/test/compare-runway.test.ts`,
  15 tests; `backend/test/server.e2e.test.ts`, 3 tests over stdio): $600K in the bank at $60K/month = 10.0 months, out in
  month 11 (2027-10 from 2026-12), -$840K at month 24, total burn $1.44M; a $10K/month hire from month 1 = 8.57 months,
  out in month 9 (2027-08), total burn $1.68M; the same hire from month 3 = 8.86 months; a $300K raise in month 6 =
  15.0 months, out in month 16 (2028-03), total burn unchanged; identical plans show zero difference on every figure
  with `lastsLonger: 'tie'`; $30K revenue growing 20% against $50K costs breaks even in month 4 (default alive, cash-flow
  positive 2027-03, endCash $1,087,415.07, total burn -$587,415.07); already profitable in month 1 (total burn -$840K);
  a beyond-horizon plan beats a dead one with null differences; a blank plan is not set up; differing horizons; option
  exercise cash ($10,000: 10.17 months); omitted fields keep the saved values and `hires` replaces the saved list;
  validation (missing side, bad values, unknown fields inside a plan and at the top level) names Plan A / Plan B;
  nothing saved (the file is byte for byte the same) and on the sample partial plans start blank.
- **Month-by-month runway table** (`code/test/runway-table.test.ts`, 19 tests, hand-computed; `backend/test/runway-table.test.ts`,
  18 tests; `backend/test/server.e2e.test.ts`, 3 tests over stdio): the sample plan month 1 ($1.45M start, $42K revenue,
  $34,440 gross profit, $118K payroll, $27K opex, $110,560 net burn, $1,339,440 end), month 2 ($18K one-off, $45,780
  revenue, $37,539.60 gross profit, $27,270 opex, $125,730.40 net burn, $1,213,709.60 end), month 3 (senior engineer:
  payroll $134K, net burn $120,624.54, end $1,093,085.06), month 5 (account executive: payroll $147K), each month
  starting with the month before's ending cash and ending at start + raised - net burn; cash out in month 14 (2028-01),
  13.31 months, cash turns positive again later (ending cash $3,193,059.73 at month 36, total net burn -$1,743,059.73);
  totals over the whole horizon not only the months shown; months default 12, first N, capped at the horizon, at least
  1; the base plan ($600K at $60K/month: $540K after month 1, $0 after month 10, -$60K after month 11, out in month 11,
  10.0 months, -$840K at month 24, total burn $1.44M); a $10K hire from month 3 (payroll $50K -> $60K, 8.86 months, out
  in month 9); a $300K raise in month 6 (15.0 months, out in month 16, total burn unchanged); a one-off; option
  exercise cash ($10K: 10.17 months); a profitable plan (negative net burn); blank plan; structured `costs` = payroll +
  opex + one-offs + cost of revenue (month 1 $152,560, so costs - revenue = netBurn); text table, totals row, summary
  lines, gross margin note and months notes; validation (bad plan values, months 0 / 121 / 1.5 / string, unknown
  fields, `save` refused naming the valid fields); nothing saved (the file is byte for byte the same) and on the
  sample partial plans start blank.
- **Hiring plan** (`code/test/hiring-plan.test.ts`, 26 tests, hand-computed; `backend/test/hiring-plan.test.ts`, 18 tests; `backend/test/server.e2e.test.ts`, 3 tests over stdio): the $600K base plan ($540K after month 1, $480K after month 2; a $10K hire from month 3: $410K at month 3, $0 after month 10, -$10K at month 9, out in month 9, 8.86 vs 10.0 months, -1.14, $160K added; two hires: out in month 9, 8.2 months, -1.8, $304K added; a $300K raise in month 6: 15.0 vs 13.14 months, -1.86; `months` 6: 6 rows, $200K at month 6, cash does not run out; a late hire adds nothing); the sample plan (no hires 13.31 months, out in month 14; a $20K hire from month 4 on top of the saved hires: payroll $154K, costs $191,608.55, net burn $137,217.33, end $955,867.74, out in month 12, 11.29 vs 13.31 months, -2.02, $300K added); saved hires, YYYY-MM starts (before the current month and past month 24 refused), the raise in both plans, blank plan, EUR, months truncation, text table and summary lines, `structuredContent` `{ months, summary, totals }`, and nothing saved (the file is byte for byte the same, also on the bundled sample).
- **Option vesting schedule** (`code/test/vesting-schedule.test.ts`, 15 tests, hand-computed; `backend/test/vesting-schedule.test.ts`, 14 tests; `backend/test/server.e2e.test.ts`, 4 tests over stdio): the 48-month grant with a 12-month cliff above at 13 months (270,833 vested, 729,167 unvested, 37 vesting dates from 2026-01-01 to 2029-01-01, the cliff row 250,000 and the 13-month row 270,833), at 48 months (1,000,000 vested), before the cliff (0 vested), on the cliff date (250,000), and before the grant date (0 vested); no cliff starts at month 1 with month-end clamping (10,000 over 12 months from 2025-01-31: 833 on 2025-02-28, 1,666 on 2025-03-31, 10,000 on 2026-01-31); a cliff equal to the period has one vesting date (24,000 on 2027-01-01); a 72-month schedule has 61 monthly dates; a grant without vesting dates is not time-based (null dates, all shares vested, empty schedule); filtering by holder name, holder row id or grant id; validation (asOf not a date or out of range, blank grant, bad grant terms). The numbers equal `computeCapTable` / `vestedShares` at the same dates.
- **Cap table what-if diff** (`code/test/cap-table-diff.test.ts`, 18 tests, hand-computed; `backend/test/cap-table-diff.test.ts`,
  14 tests; `backend/test/server.e2e.test.ts`, 3 tests over stdio): the sample company saved after its Series A
  (fully diluted 14,648,083.62) against Series B $12M at $40M pre, 10% pool: postFD 15,321,558.73 (0.87 postFD =
  1.3 x 10,253,658.54), price 3.3939, new shares 3,535,744.32; Maya 30.7207% to 29.3704% (-1.3504 points), Jonas
  23.8939% to 22.8436%, Advisors -0.0300, options -0.1800, Cedar -0.1998, Harbor -0.2664, pool +67,347.51 shares at
  10%; Acme Ventures (Series B) added at 23.0769%, Lead investor (Series A) removed at 20%; totals 14,648,083.62 to
  15,321,558.73 and +673,475.11 new shares issued; no fields and the saved round repeated both give zero deltas and
  no added or removed holders; holders resent without ids or reordered match by name; Advisors dropped and New Angel
  (250,000) added (postFD 14,898,954.70, Maya 30.2035%, +250,871.08); `round: null` removes the saved investor
  (postFD 10,653,658.54, Maya 42.2390%); a changed investor name with the same positional row id is removed and
  added; an option exercise adds a common row for the holder and lowers Options granted with fully diluted
  unchanged; a secondary sale adds the buyer; `asOf` is applied to both sides; an uncomputable what-if becomes one
  line; validation errors name the field and `save` is refused as an unknown field.
- **Migration** (`backend/test/migration.liquidation.test.ts`): a workspace file written by 0.1 loads to the same cap
  table and the same section revisions that 0.1 computes, and gets the standard terms.

### Limits

- **Option grants with a strike are paid their spread (see "Option grants and exercise"); the plain `optionsGranted`
  total has no strike and is paid as common shares. Taxes, debt, deal costs, escrow and earn-outs are ignored.**
- **In a Dissolution Event the amount entered is the Proceeds legally available for distribution**: creditors other
  than convertible notes (bank debt, trade payables, taxes), wind-down costs and escrow are not modelled; before a
  priced round a note is repaid its principal plus interest accrued to the exit date (`exitDate`; principal only
  without one), as in a sale before a round. The safe form gives the SAFE its Cash-Out
  Amount only, never the Conversion Amount, so a SAFE is paid its Purchase Amount even where converting would pay
  more; an original pre-money safe's dissolution clause was not read (the same rule is assumed). Whether a
  charter's preferred stock actually takes its preference or converts on a dissolution is a question for the
  charter; FounderKit applies the sale's waterfall to it.
- **Declared but unpaid dividends, anti-dilution adjustments and other conversion-ratio changes are not modelled.**
  Preferred converts one to one.
- **One choice per series.** Charters word it per series; FounderKit groups holders into a series by name, terms and
  price per share. Two holders entered with slightly different prices are two series.
- **Before a priced round, a safe's Liquidity Capitalization can make common step down** as the exit grows: when a
  second capped safe (or a preferred holder) switches from its preference to converting, the safes already converting
  keep their fixed fraction of a larger pool, and common pays for it. Example: in the user guide's cap table, just
  below an $8M sale common gets $6.84M, just above it $6.80M. This follows the safe's definitions; FounderKit shows
  it rather than smoothing it.
- **A participation cap just above the preference counts the whole series in a safe's Liquidity Capitalization.** A
  series that takes any as-converted money is counted with all its shares (the safe leaves out only securities paid a
  preference "in lieu of" the as-converted payment), even when its cap lets it take only a sliver. So where the cap
  binds, a SAFE converting before a round can be paid much more than with the cap at the preference: in the repro
  below ($500M sale, 3x preference), the SAFE gets $22M with a cap of 2.5x, 3x, 3.5x or 5x, but $39.6M with 3.0001x
  (the series takes $13,000 of participation) and $39.1M with 3.01x. This is FounderKit's reading of the safe's text
  (review R4), not settled by an example; a lawyer may count such a series in part or not at all.
- **A cap below the preference multiple is read as no participation.** Read literally, the NVCA model charter's
  capped alternative would then cap the preference itself (the holder gets the cap or the as-converted amount,
  whichever is more). FounderKit lifts such a cap to the preference, pays the series as non-participating, and warns
  in the cap table; enter the cap you mean as a lower preference multiple if the charter really cuts the preference.
- **No stable choice in rare cases.** With safes outstanding next to earlier preferred stock and no new priced round,
  the series' choices can depend on each other in a circle (a safe's conversion lowers the preferred holder's share
  and the other way round). FounderKit then tries every combination for a stable one; if there is none, it shows the
  split where each series converts if it gains, in order, and the view and the assistant say that no choice is stable
  and a lawyer's waterfall may differ. In a 48,000-exit random run during development this happened 4 times, all of
  this kind.
- **Safes in a sale before a round sit with the most junior preferred series.** The safe says "on par with ... Preferred
  Stock"; when preferred series are stacked (different seniority numbers) it does not say which level, and a lawyer
  has to decide. FounderKit's choice puts the safes last among the preferred, so it never pays them ahead of a
  senior series. The choice moves money among the preferred and the safes; common is touched only when it changes
  who converts.
- **A discount-only safe in a sale before a round** is shown taking its Purchase Amount, and the cap table warns that
  it can take up to the amount divided by its discount rate ($400K at 20% off: up to $500K). Its Conversion Amount is
  shares at "the fair market value of the Common Stock ... determined by reference to the purchase price" times the
  discount rate. If that value is the per-share price after the safe's own shares, the safe takes exactly amount /
  discount rate in any sale large enough, and the formula has no answer in smaller ones; if it is the price before
  them, it takes less. The safe does not say which, so FounderKit does not pick one (review 2026-12-15, R3).
- **Breakpoints** are computed for the 12 series with the largest preferences, within a fixed amount of work; others
  show none. A cap table with hundreds of separately entered preferred holders gets few or none (the split itself is
  still computed in full).
- **A breakpoint is usually, not always, a single switch.** With capped safes next to earlier preferred stock and no
  new round, a series can convert just above its breakpoint and go back to its preference higher up (2 of 60,900
  checks in the review's random run, both of this kind). The text says "converts above $X" for the lowest switch.
- **Exact ties.** At an exit where a series gets the same either way, FounderKit keeps its preference. Before a round
  this can matter to others: in the user guide's Example 1 at exactly $8M, Investor B is indifferent, and Investor A
  gets $360,000 if B takes its money back or $400,000 if B converts. Only at that exact value.

## Runway (`code/src/runway.ts`)

| Number | Formula | Source | Status |
|---|---|---|---|
| Revenue in month m | `revenue x (1 + growth)^(m-1)` | Standard compounding | Own model |
| Other costs in month m | `opex x (1 + opex growth)^(m-1)` | Standard compounding | Own model |
| Payroll | Today's payroll plus each hire's monthly cost from its start month | Own model | Own model |
| Net burn | `payroll + other costs - revenue x gross margin + one-off costs` | Own model | Own model |
| Cash | `cash at start + money raised - net burn`, month by month; `cash` at start includes `cashFromExercises` (option exercise cash from the cap table, set by `runwayWithOptionCash`) | Own model | Own model; the exercise part hand-computed (`code/test/captable.exercise-cash.test.ts`: $1M + $40,000 at $100K/month burn = 10.4 months) |
| Runway (months) | Months until cash falls below zero to the cent, with the last month counted as a fraction (`cash available / that month's burn`) | Own model | Own model |
| Default alive / dead | Alive if operating costs are covered (to the cent) before the cash runs out, within the horizon | Paul Graham, "Default Alive or Default Dead?" (2015) | The question is PG's; see limits |
| Raise needed for N months | The lowest cash point over N months, as a positive amount (rounded up to a whole unit) | Own model | Own model |
| Scenarios | Optimistic: growth x 1.5; pessimistic: growth x 0.5 (reversed for negative growth); lean | Own convention | Own convention |
| Plan comparison (2026-12-24) | `compareRunwayPlans(a, b)` runs `simulateRunway` on each plan (no separate model) and reports per side `horizonMonths`, `runwayMonths`, `cashOutMonth` / `cashOutLabel`, `endCash`, `status` and `defaultAlive` (true for default-alive or profitable, false for default-dead, null otherwise), `totalRaised`, `totalBurn` (= cash + totalRaised - endCash: monthly net burn summed, excluding fundraises; negative when the plan generates cash), `breakevenMonth` / `breakevenLabel` / `cashFlowPositiveMonth` (first month operating burn, excluding one-offs, is zero or negative with revenue). `diff` is B minus A (0 when both sides are null, null when only one is) and `lastsLonger` (`a`, `b` or `tie`; a not-started plan does not win) | Same runway model as `runway_simulator` | Checked by hand (`code/test/runway-compare.test.ts`: $600K at $60K/month = 10.0 months, out in month 11; a $10K hire from month 1 = 8.57 months, out in month 9; a $300K raise in month 6 = 15.0 months, out in month 16; breakeven in month 4 on $30K revenue growing 20% against $50K costs) |
| Monthly table (2026-12-24) | `runwayTable(plan, { months? })` runs `simulateRunway` (no separate model) and gives the first `months` months (default 12, capped at the horizon) as `{ month, label, startCash, revenue, grossProfit, payroll, opex, oneOffs, raised, netBurn, endCash }` where `startCash` is the month before's ending cash (month 1: the plan's cash including `cashFromExercises`), plus one totals row over the whole horizon (`startCash`, summed revenue / gross profit / payroll / opex / one-offs, `raised`, `netBurn` = cash + total raised - ending cash, `endCash`) and the simulation's `cashOutMonth` / `runwayMonths`. `runway_table`'s `structuredContent` months are `{ month, label, startCash, revenue, costs, netBurn, endCash }` with `costs` = payroll + opex + one-offs + (revenue - gross profit), so `costs - revenue = netBurn` to the cent | Same runway model as `runway_simulator` | Checked by hand (`code/test/runway-table.test.ts`: sample plan month 1 $1.45M - $110,560 = $1,339,440, month 2 with the $18K one-off ends $1,213,709.60, month 3 payroll $134K, month 5 $147K; out in month 14, 13.31 months; $600K at $60K/month: $0 after month 10, out in month 11; a $10K hire from month 3: 8.86 months) |
| Hiring plan (2026-12-26) | `hiringPlan(plan, { hires?, months?, raise? })` runs `simulateRunway` twice (no separate model): once with the new hires appended to the saved hires and the optional raise appended to the saved raises (the plan), once with the same raise and no new hires (the baseline). `months` 1 to 36 (default 18) overrides the horizon. Each month: `{ month, label, headcount, addedPayroll, costs, netBurn, endCash }` where `headcount` is the new hires with start <= month, `addedPayroll` their summed salary, `costs` = payroll + opex + one-offs + (revenue - gross profit), `netBurn` and `endCash` from the simulation. `summary`: `{ cashOutMonth, cashOutLabel, runwayMonths, baselineCashOutMonth, baselineCashOutLabel, baselineRunwayMonths, runwayDifferenceMonths }` with difference = with minus baseline (0 when both are null, null when only one is). `totals`: `{ addedPayroll, monthlyAddedPayroll, hires }`; `addedPayroll` is summed over the horizon, `monthlyAddedPayroll` is the last month's. A `YYYY-MM` start resolves to `month = target - month 1 + 1` (1 to 24; before month 1 or past month 24 is an error) | Same runway model as `runway_simulator`; the plan/baseline comparison is like `compareRunwayPlans` | Checked by hand (`code/test/hiring-plan.test.ts`: $600K at $60K/month, one $10K hire from month 3 -> $70K from month 3, out in month 9, 8.86 vs 10.0 months; two hires $8K from month 2 and $12K from month 5 -> out in month 9, 8.2 months, $304K added; a $300K raise in month 6 applies to both) |

### Independent checks

- `code/test/realdata.test.ts`: an 18-month plan with hires, one-off costs and a raise matches a closed-form reference
  (geometric series for revenue and costs) every month, to the cent; without the raise it runs out in month 12 and
  the raise needed is the shortfall.
- Properties and fuzz (`money.prop.test.ts`, `fuzz.runway-metrics-pipeline.test.ts`, `runway.edge.test.ts`): a plan
  funded with the raise needed no longer runs out and one dollar less does; a dollar more in the bank lowers the ask by
  a dollar; a longer target never needs less; the same answer when every amount is scaled; burn that returns after
  breakeven is reported.
- Plan comparison (`code/test/runway-compare.test.ts`, 12 tests, hand-computed): the base plan, a hire, a raise, identical
  plans (all differences 0), breakeven month 4, a profitable plan, a beyond-horizon plan, differing horizons and a blank
  plan; `totalBurn` equals cash plus total raised less `endCash` to the cent.
- Monthly table (`code/test/runway-table.test.ts`, 19 tests, hand-computed): the sample plan's first months to the cent,
  each month starts with the cash the month before ended with and ends at start + raised - net burn (to the cent),
  every month's net burn is payroll + opex + one-offs - gross profit, the totals row over the whole 36-month horizon
  equals `simulateRunway`'s ending cash (total net burn -$1,743,059.73, ending cash $3,193,059.73), the cash-out
  month 14 (13.31 months), the months parameter (default 12, capped at the horizon, at least 1), hires from their
  start month, a raise, a one-off, option exercise cash, negative net burn, labels without a start month and a blank
  plan.

- Hiring plan (`code/test/hiring-plan.test.ts`, 26 tests, hand-computed): no hires equals `simulateRunway` of the saved plan
  (10.0 months, out in month 11); one $10K hire from month 3 adds payroll from month 3 only ($480K -> $410K), out
  in month 9, 8.86 months, -1.14; two hires ($8K from month 2, $12K from month 5) -> 8.2 months, added payroll
  $304K; saved hires stay and are kept in the baseline; a $300K raise in month 6 applies to both (15.0 vs 13.14
  months, -1.86); `months` 6 truncates and a later hire adds nothing; $600K at $60K/month reaches exactly $0 after
  month 10; `costs - revenue = netBurn` with revenue, margin and a one-off; validation of salary, start, role,
  months and raise; no mutation.

### Limits

- **Not the same question as Paul Graham's.** His version assumes expenses stay constant and revenue keeps growing at
  the recent rate. FounderKit uses the plan you enter: hires, cost growth, one-off costs and raises. With no hires,
  0% cost growth and no one-offs, it is his question.
- Growth is a constant monthly rate; no seasonality, churn of revenue, taxes, debt, interest or working capital
  (cash comes in the month revenue is earned).
- Gross margin defaults to 100% in the engine if never given; the view's sample sets it.

## SaaS metrics (`code/src/metrics.ts`)

Inputs are this month's figures. Start MRR = `MRR - (new + expansion - churned - contraction)`. A metric whose inputs
were never entered shows "No data" and no grade (blank is not 0). Gross margin defaults to 80% when blank, and the
text says when LTV or payback rests on that default.

| Metric | Formula | Grades (great / good / ok, else poor) | Source | Status |
|---|---|---|---|---|
| ARR | `MRR x 12` | none | Standard | Standard definition |
| MoM growth | `net new MRR / start MRR` | 15% / 8% / 4% | Common rule of thumb | Not checked |
| Burn multiple | `net burn / net new ARR`, with net new ARR = net new MRR x 12 for the month | 1x / 1.5x / 2.5x (lower is better); shrinking MRR while burning is poor | David Sacks (2020) | Formula checked. His grading table is an image and was not read; his text calls 2x "reasonable for an early-stage startup" and 3x or more a sign of trouble. FounderKit's cut points are its own |
| LTV | `ARPA x gross margin / monthly revenue churn` | none | Common SaaS convention | Not checked |
| LTV : CAC | `LTV / CAC` | 5x / 3x / 1.5x | "3x or more" is the common bar (attributed to David Skok) | Not checked |
| CAC | `sales and marketing spend / new customers` | none | Common convention | Not checked |
| CAC payback | `CAC / (ARPA x gross margin)` months | 6 / 12 / 18 months (lower is better) | Common convention (Skok) | Not checked |
| ARPA | `MRR / customers` | none | Standard | Standard definition |
| Quick ratio | `(new + expansion MRR) / (churned + contraction MRR)` | 4x / 2x / 1x; no losses at all is great | Mamoon Hamid, Social Capital | Not checked |
| Monthly revenue churn | `(churned + contraction MRR) / start MRR` | 1% / 2.5% / 5% (lower is better) | Common rule of thumb | Not checked |
| Net revenue retention (annualized) | `(1 + (expansion - churned - contraction) / start MRR)^12` | 120% / 100% / 85% | FounderKit annualizes one month by compounding | Own convention |
| Magic number | `net new ARR / sales and marketing spend`, same month | 1 / 0.75 / 0.5 | Scale Venture Partners (quarterly form) | Not checked |

### Independent checks

- Hand-worked values and edge cases (`code/test/core.test.ts`, "metrics").
- Amounts in cents (`money.prop.test.ts`): a first-month company has no growth, churn or NRR (it once read
  "678287486224433152%"); flat MRR has no burn multiple; a company covering its costs to the cent is profitable.
- A property checks that a metric marked "No data" has no value and no grade, and that full input reports nothing
  missing (`money.prop.test.ts`).

### Limits

- **One month is noisy.** Growth, churn, NRR and the magic number from a single month swing a lot. Investors usually
  use a quarter or a trailing average, and cohort-based NRR over 12 months, not one month compounded.
- **Magic number** is usually quarterly with the previous quarter's spend; FounderKit uses one month and the same
  month's spend.
- **LTV** with very low churn is very large (1 / churn); a cap or a discount rate is not applied. On screen the
  LTV:CAC ratio and payback are shown capped at "over 1,000x" / "over 1,000 mo" (the value itself is uncapped).
- The grade cut points are rules of thumb that vary by stage, price point and market. They are shown as context, not
  targets.

## Fundraising pipeline (`code/src/pipeline.ts`)

| Number | Formula | Source | Status |
|---|---|---|---|
| Committed | Sum of cheques at stage "committed" | Definition | Definition |
| Weighted pipeline | Sum of `cheque x stage odds`: target 2%, contacted 5%, meeting 15%, diligence 35%, term sheet 70%, committed 100%, passed 0% | FounderKit's own rough odds | Own assumption, no source |
| Coverage | `weighted / target`, never shown as 100% short of the target, "over 1,000%" past that | Own convention | Own convention |
| Stale | An active conversation (contacted to term sheet) with no touch in 10+ calendar days, or no readable last-contact date | Own convention | Own convention |
| Overdue | A next-step date before today | Definition | Definition |

Stale and overdue are checked against a calendar-day reference across month ends, leap days and DST changes
(`extremes.prop.test.ts`). The stage odds are guesses meant to rank effort, not a forecast.

## Number display (`code/src/format.ts`)

Money is rounded for display only ("$1.45M", "<$0.01", "<¥1" for zero-decimal currencies); values past 10^18 read
"over ..." instead of an exponent. Percentages, multiples and payback share pipeline coverage's ceiling: past 1,000
(or below -1,000) they read "over 1,000%" / "over 1,000x" / "over 1,000 mo" (and "below -1,000..."), so a sub-cent
CAC against trillions never prints "1199999999999987.75x". That covers the metrics scorecard and overview, the
investor update, the company summary, exit and investor-returns multiples, the round price step and subscription
NRR; the computed values and grades are unchanged. Stored and model-facing numbers are not rounded. Covered by
`money.prop.test.ts` and the display suites.

## Import from the Open Cap Table Format (`code/src/ocf.ts`)

OCF is the open standard for cap table exports (Open Cap Table Coalition). A package does not store who owns what;
it stores a transaction log. The import replays it and maps the result onto FounderKit's cap table, and refuses
rather than guesses when the records do not fit together.

| OCF | FounderKit | Rule |
|---|---|---|
| `TX_STOCK_ISSUANCE` net of later transactions | One shareholder row per stakeholder and stock class (the class name is added to the name when a stakeholder holds two) | Exact decimal arithmetic (OCF numbers have up to 10 decimals); a fractional holding is rounded to the nearest share, with a note |
| Cancellation, repurchase (with or without a balance security), transfer, retraction, reissuance, consolidation, conversion, option exercise and RSU release | Applied | A balance or resulting security must hold exactly what the transaction leaves or moves, or the import is refused |
| `TX_STOCK_CLASS_SPLIT` | Applied through the reissued certificates that name it (OCF's pattern) | Each reissue must be old x ratio; a pre-split certificate that was not reissued refuses the import. Options on a split class that were not reissued are imported as recorded, with a note giving the split-adjusted count |
| Preferred class: `liquidation_preference_multiple` | `preferred.multiple` | Missing: 1x, with a note |
| Preferred class: `participation_cap_multiple` | Above the multiple: participating, capped there (total, preference included). At or below it (2026-12-21): participating, capped there, as written, with a note: it takes its preference and no share of the rest, which pays the same as non-participating; 0: non-participating. Missing: non-participating, with a note | OCF has no participation flag, so uncapped participation cannot be read. Before 2026-12-21 a cap at or below the multiple was read as non-participating, "which pays the same"; the export's round trip found that FounderKit's waterfall did not pay the same where a SAFE converts in a sale before a priced round. The waterfall was fixed the same day (round 13), so the note is true again; the terms stay as written so an export gives back what was entered |
| Preferred class: `seniority` | Ranks 0, 1, 2... in the same order (higher is paid first, equal is pari passu) | |
| Preferred class: ratio conversion right, and `TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT` | Shares counted as converted (shares x ratio) | No conversion right: 1:1, with a note. A conversion that is not a share ratio (custom, valuation based...) refuses the import |
| Money paid for preferred | `preferred.invested` = shares x the issuance's `share_price` | So SAFE shares carry their conversion price, as YC's Safe Preferred Stock does |
| `TX_EQUITY_COMPENSATION_ISSUANCE` OPTION / OPTION_ISO / OPTION_NSO / RSU, net of exercises and cancellations (2026-12-23, round 27) | `optionGrants`: one grant per outstanding option grant with its holder, the options still outstanding and its `exercise_price` as `strikePrice`; RSUs are grants at strike 0; `optionsGranted` is the sum (or the plain total when no grant has a strike price) | Shares exercised under a grant are issued stock in the package (shareholder rows), so a grant is only the options left: the exercise is not counted twice, and the exit pays the unexercised options their spread at the strike (the round trip keeps the exit payouts). When no option grant has a strike price (the export's placeholder for a plain total, or strike-0 grants only) the options come back as the plain `optionsGranted` total, as before, with a note: strike-0 options pay as common stock. A missing `exercise_price` is strike 0 with a note; a negative, non-numeric or non-Monetary one refuses the import; above 1 trillion it is clamped, with a note; more than 200 grants refuse it. RSUs are counted with options (both fully diluted), with a note. Tested on the tutorial, Acme, seed-to-a and `code/test/ocf-option-roundtrip.test.ts` |
| Stock plans | `optionPoolAvailable` = reserve (the last pool adjustment replaces it) - grants and plan stock issued, once per security - explicit `TX_STOCK_PLAN_RETURN_TO_POOL` | OCF-Tools' rule. A plan over its reserve counts 0, with a note; grants naming a plan the package lacks leave the pool unknown (saved as 0) |
| `TX_CONVERTIBLE_ISSUANCE` with `convertible_type` SAFE and a SAFE conversion mechanism | A SAFE: outstanding amount, `conversion_valuation_cap`, `conversion_discount` (0.2 = 20%), `conversion_timing` PRE_MONEY / POST_MONEY | No timing: post-money, with a note. Triggers that disagree on the terms refuse the import. MFN: imported with its own terms, with a note |
| `TX_CONVERTIBLE_ISSUANCE` with `convertible_type` NOTE and a CONVERTIBLE_NOTE_CONVERSION mechanism (2026-12-19) | A note: outstanding amount as principal, the one `interest_rates` entry's `rate` and `accrual_start_date` (as the issue date), `conversion_valuation_cap`, `conversion_discount` | Imported only when interest is on ACTUAL_365 with one rate and no `accrual_end_date`: SIMPLE with a DAILY accrual period, or COMPOUNDING with an ANNUAL accrual period (imported as `compounding: 'annual'`); otherwise listed as not imported with the reason. `interest_payout` CASH: 0% interest (converts on principal), with a note. A stated `capitalization_definition`, an `exit_multiple` and `pro_rata` are said in notes, not used; `conversion_mfn: true` is imported as `mfn: true` (a note says so). **OCF 1.2.1 has no maturity date field**: imported notes have none, and a note says so. Tested on the seed-to-a package and five variants of its note |
| Stakeholder `current_relationships` | Kind: FOUNDER first, then INVESTOR, employee types, advisor types, else other | |

**Listed as not imported, with their size** (never dropped silently): warrants, convertible notes whose
interest FounderKit does not model (above), other convertibles, stock appreciation rights, and a "SAFE" whose
conversion terms are a note's. **Listed to check
by hand**: shares a transaction moves to a security the package does not contain (the OCF options tutorial and the
OCF-Tools Acme sample both do this: the exercised shares are issued under another id, or not at all). Nothing is
added for them; if they were issued under another id, they are already counted there.
**Read and not used**: vesting transactions (`TX_VESTING_START`, `TX_VESTING_EVENT`, acceleration: option
vesting is read from each grant's own `vestings` schedule and issuance date), other vesting terms objects,
authorized shares, legends, valuations, financings, documents.

**Refused** (nothing is saved, every problem is listed): a file that is not JSON or not OCF, a manifest naming a file
that was not chosen, OCF 2.x, a record pointing at a stakeholder, class or security that is not in the package, a
security id issued twice, a transaction dated before its security or on one already removed, removing more than is
left, quantities that do not add up, an unknown transaction type, more than one currency (or a currency other than
the workspace's), a preferred conversion that is not a share ratio, bounds of the tools (1,000 rows, 100 SAFEs), and
the package bounds (round 49): more than 50 files, more than 25,000 records in all (stakeholders, classes, plans and
transactions), more than 100 stock class splits, a `successorOf` link that would form a cycle, a Numeric longer than
330 characters (every finite double fits), and `object_type`, `file_type` or `plan_security_type` values that are
only names on `Object.prototype` (`constructor`, `__proto__`: unknown, not read as a record). The `.ocf.zip` reader
refuses entries with an absolute path or `..` segment and two entries with the same file name, skips symbolic links
and already refuses more than 500 entries, a declared file over 10 MB, more than 20 MB in all, encrypted entries,
ZIP64 and a size or CRC mismatch (inflating stops at the declared size).

### Independent checks

- **The official schema.** The 188 OCF 1.2.1 schema files are vendored unchanged; a small draft-07 validator written
  for the tests passes all 13 official sample files (as OCF's own CI does) and rejects broken ones. Every package the
  import tests read is validated first. `code/test/ocf.test.ts`
- **Official and coalition samples, expectations by hand.** The tutorial packages (Aperture Science, as JSON and as the
  published `.ocf.zip`); OCF-Tools' "Acme Holdings Limited" (transfers, partial cancellations, repurchases, a
  retraction, a preferred-to-ordinary conversion, reissuances, a 2-for-1 split, four exercises): every holder and class
  reconciles to a ledger worked out in the test's comments. OCF-Tools' pool sample gives the pool its rules give.
  The official `samples/` folder (one record of every type, pointing at ids that do not exist) is refused.
- **SAFEs convert as before.** YC's safe user guide Example 2 written as OCF imports to the same SAFEs, and converts to
  the guide's 615,763 and 1,179,529 shares and $1.1115, identical to the same SAFEs typed by hand.
- **Round trip.** 200 seeded FounderKit cap tables (common and preferred with terms, options, pool, SAFEs) are
  written as OCF by an independent writer in the test (with cancellations, balances and returns to pool, shuffled),
  validated against the schema, imported, and come back equal.
- **One test per refusal**, and each "listed, not imported" path. `fk_import_holders` with `ocf` over stdio, and the
  web demo with the official `.ocf.zip` (preview, then replace).

### Limits

- No real export from Carta, Pulley or another system was available to test against; the samples are the coalition's
  own and two written for the tests. Exporters differ in what they fill in; a package that uses fields the import does
  not read (an anti-dilution formula, a valuation-based conversion) is refused or noted, not interpreted.
- OCF cannot say "participating without a cap"; such stock imports as non-participating (said in a note), and the
  export lists it as not carried. Fix it in the cap table after the import.
- Option split adjustments and expiry are not modelled; an option grant's `exercise_price` is imported as its strike price (round 27) and a monthly `vestings` schedule as `grantDate`/`totalMonths`/`cliffMonths` (round 29), and a SAFE's MFN side letter is imported as `mfn: true`; anti-dilution has no OCF field and is not imported. OCF's `pro_rata` on a convertible is read and not used (its unit is not defined); set pro rata % by hand.
- Manifest checksums are not verified (the official samples carry placeholder values).

## Printable company summary (`code/src/summary-html.ts`, 2026-12-23, round 31)

`export_summary`, the overview view's "Download company summary (HTML)" button and the web demo write one
self-contained HTML file (`<company>-summary-<as of>.html`, inline CSS, no scripts, no external requests, no
links; opens in any browser and prints to A4 with `@page { size: A4 }` and `@media print` page-break rules: no
break inside a section, table row or the footer, headings kept with their content). No new formula is introduced:
every figure is the same computed value the views and the text summaries show.

| Section | Numbers shown | Same source as |
|---|---|---|
| Ownership table | Holder, kind, shares, % fully diluted (`pctAfter`, `fmtStakePct` so a real stake that rounds away reads "<0.1%"), after the last modelled round; the total row is the sum of the rows (shares) and the exact sum of the percentages | `computeCapTable` rows (the cap table view and `capTableLines`); `computeRoundPath`'s final cap table and last stage when `laterRounds` are set |
| Option pool | Options granted (unexercised, the `options-granted` row's `sharesAfter`), options exercised (common stock), unissued option pool (the `option-pool` row's `sharesAfter`, which includes a `poolTopUp`), and the total of the first and last, each as shares and % of `totalAfter` | the same rows |
| Latest round | Round name, amount (`postMoney - preMoney`), pre-money, post-money, price per share (`fmtSharePrice`) | the priced round (or the last later round when later rounds are modelled) |
| Runway | Runway months (`runwayMonths.toFixed(1)`, or `<horizon>+ months`), cash-out month (`cashOutLabel`, shown as "January 2028 (2028-01)"), status in words (default dead / default alive / profitable / not at breakeven yet / no recurring burn yet / not set up), cash in bank, net burn, breakeven when there is one. Not entered yet (status `not-started`) says so instead of showing zeroes | `simulateRunway` on `runwayWithOptionCash(runway, capTable)`, with month 1 = `asOf`'s month (the runway view and `runwayLines`) |
| Key metrics | Only the filled-in ones: MRR, MoM MRR growth, customers, burn multiple, round committed (the update's key numbers), then ARR, LTV : CAC, CAC payback, quick ratio, monthly revenue churn, net revenue retention, magic number, CAC, ARPA and LTV with their grades; metrics with no data are left out, never shown as "No data" | `updateFigures` / `updateRows` and `computeMetrics` (the update and metrics views; `metricsLines`) |
| Footer | `Generated by FounderKit on <as of>` | the `asOf` option (default today, local time) |

**Escaping and safety**: every piece of text (company name and stage in `<title>`, `<h1>` and the subtitle; holder,
round and investor names; metric labels and values) goes through `escapeHtml` (`& < > " '` to numeric entities),
so a name such as `<script>alert(1)</script>` or `<img src=x onerror=...>` is text, never markup. The document
has no `<script>`, `<link>`, `<img>`, `<iframe>`, `src=`, `href=`, `url(...)`, `@import`, event-handler attribute or
`http(s)://` URL. Empty sections (no holders, no pool, no round, no runway numbers, no metrics) say so in words.

**Tests**: `code/test/summary-html.test.ts` (sample company figures checked by hand and against `computeCapTable` /
`computeMetrics` / `simulateRunway`; a holder `<script>` and company `<img>` escaped; no external URLs or scripts;
inline A4 print CSS; empty, partial, default-alive, profitable, no-burn, later-round and option-exercise cases; cap
table error shown in words); `backend/test/summary.test.ts` (the tool over MCP: attached `text/html` resource,
structured counts, the same figures as `summarize('overview', ...)`, `asOf` default, validation, empty workspace,
read-only); `frontend/test/summary-export.display.test.ts` (the overview button, the notes after a download, the
file from the view state).

## Investor update export (`code/src/update-export.ts`, 2026-12-24, round 34)

`export_investor_update`, the investor update view's "Download investor update (HTML)" and "Download investor
update (Markdown)" buttons, and the web demo write the monthly investor update as a file
(`<company>-investor-update-<month>.html` or `.md`). No new formula or wording is introduced: the whole file is
built from `buildInvestorUpdate` (the same function `investor_update`, the update view and `updateLines` use), so
the numbers and the founder's words are exactly what the draft shows.

| Section | What is shown | Same source as |
|---|---|---|
| Header | Company name, "Investor update · <period>", "As of <as of>" | `ws.company.name` and the update's `period` (the draft's period label or the month's label) |
| Key numbers | Figure, Now, the last update's figure and the change (or just Figure and Now when no earlier update is recorded); rows with nothing entered (growth, customers, burn multiple) are left out, as in the email text; "Change since our <period> update." or "No earlier update is recorded, so there is nothing to compare with yet." | `updateRows` inside `buildInvestorUpdate` (`now`, `before`, `change`) |
| Follow-ups | "Goals from our <period> update" and "Asks from our <period> update": the previous update's goals and asks that have a status, one line each ("Hire an AE by January: done. Sarah starts January 4."); omitted when none has a status | `followUp` and `followUpLine` inside `buildInvestorUpdate` |
| Highlights, Lowlights, Goals for next month, Asks | The founder's words from the saved draft, one bullet each; an empty section says "None added yet." | `buildInvestorUpdate`'s cleaned `highlights`, `lowlights`, `goals`, `asks` |
| Signoff | "Thank you," and the founder's signoff, or the company name | `buildInvestorUpdate`'s `signoff` |
| Footer | `Generated by FounderKit on <as of>` and "Planning model, not legal or tax advice." | the `asOf` option (default today, local time) |

The coaching flags ("what investors will notice") are left out: they are notes for the founder, not part of the
update sent to investors. `asOf` defaults to today and `month` to the month of `asOf` (YYYY-MM; the update's
period label follows the month unless the draft sets a period).

**Escaping and safety**: HTML goes through the same `escapeHtml` as the company summary (`& < > " '` to numeric
entities) on the company name, period, numbers, follow-up lines, words and signoff; the document has no
`<script>`, `<link>`, `<img>`, `<iframe>`, `src=`, `href=`, `url(...)`, `@import`, event-handler attribute or
`http(s)://` URL, and its inline `<style>` is A4 `@page` with `@media print` page-break rules. Markdown escapes
`& < >` and Markdown punctuation (`` \ ` * _ [ ] | ~ # ``, round 49: `[text](url)` and `![img](url)` stay text), so a
`<script>` in a name or highlight is text (`&lt;script&gt;`), and a URL in the founder's words stays plain text: no
link or image is made. Empty sections and an empty workspace are handled in words,
never `NaN` or `undefined`.

**Tests**: `code/test/update-export.test.ts` (the sample company's numbers hand-checked and compared with
`buildInvestorUpdate` / the email text, HTML and Markdown; `<script>` and markup in the company name, highlight,
ask and signoff escaped; no external URLs or scripts; inline A4 print CSS; empty sections and an empty workspace;
follow-ups; `asOf`/`month` defaults; `describeInvestorUpdateExport`); `backend/test/update-export.test.ts` (the tool
over MCP: attached `text/html` / `text/markdown` resource, structured counts, the same numbers as
`investor_update` for the sample and a saved draft, validation, escaping, empty workspace, read-only);
`frontend/test/update-export.display.test.ts` (the two buttons, the notes after a download, the file from the view
state).

## Draft term sheet (`code/src/term-sheet.ts`, 2026-12-24, round 36)

`term_sheet_draft` builds a Markdown draft term sheet for the next priced round and the structured numbers behind
it. It introduces no formula of its own: the round is priced by `computeCapTable` (the same priced-round model as
`cap_table_modeler`, `round_scenarios` and `compare_term_sheets`), applied to the saved cap table with the round
the founder gave. The round replaces any saved priced round; later rounds, offers and secondary sales are left
out, as in `round_scenarios` and `compare_term_sheets`. SAFEs and convertible notes on the cap table convert in
the round exactly as they do in the modeler (post-money and pre-money caps and discounts, note interest to the
round's `closeDate` or the saved round's), and the ownership table is the modeler's rows (holders, secondary
buyers, options granted, converting SAFEs and notes, the unissued option pool, pro-rata purchases and the new
investor), plus an empty pool row when the cap table has no pool.

| Section | What is shown | Same source as |
|---|---|---|
| Header | Company name from the saved profile, `[DATE]` placeholder, "Draft for discussion purposes only — confidential" | `ws.company.name`; `TERM_SHEET_DATE_PLACEHOLDER` |
| The round | Round name, investor, amount, pre-money, price per share, post-money, fully diluted shares before and after, new shares, option pool top-up | `computeCapTable`'s `preMoney`, `pricePerShare`, `postMoney`, `totalBefore`, `totalAfter`, `newInvestorShares`, `poolTopUp`; the pool row's `sharesAfter` / `pctAfter` |
| Ownership | Each row's holder, shares before/after and % before/after, plus a Total row | `CapTableResult.rows` (`sharesBefore`, `pctBefore`, `sharesAfter`, `pctAfter`) |
| Key terms | Liquidation preference (normalised multiple, participation, cap, seniority), option pool, anti-dilution, board seats, pro rata, pay-to-play: one plain-English line and the current value of each | `normalizeTerms`, `offerTermsText`, `payToPlayTermsText`, the round input's `antiDilution` (default broad-based) and `boardSeats`, and the pool top-up |
| Notes | Saved round replaced; anti-dilution and board seats stated only; modeler warnings | `ws.capTable.round`, `CapTableResult.warnings` (the founder-tracking note is left out) |

**Stated terms, not modelled**: the cap table model applies anti-dilution to convertible notes, not to the round's
preferred stock, and does not model board seats. `antiDilution` (broad-based default, narrow-based, full ratchet or
none) and `boardSeats` (`total`, `investor`, optional `founder` / `independent`; founder and independent are filled
from the total when one is omitted, and the seats must add up) are written into the key terms only and do not
change the ownership numbers; the draft says so.

**Escaping**: company, round, investor and holder names are collapsed to one line, `& < >` become entities, and
Markdown punctuation (backslash, backtick, `*`, `_`, `[`, `]`, `|`, `~`, `#`) is backslash-escaped, so a company name such as `Acme *Labs* [Inc.]`
renders literally and no raw HTML reaches a Markdown renderer. The structured numbers stay raw.

**Tests**: `code/test/term-sheet.test.ts` (the sample company's round and ownership hand-checked and compared
with `computeCapTable`; SAFEs and a note converting; pool top-up by shares and percent; liquidation, anti-dilution,
board seats, pro rata and pay-to-play; Markdown escaping; currency; warnings; invalid inputs; input not mutated);
`backend/test/term-sheet.test.ts` (schema, the report on the sample workspace, escaping, errors);
`backend/test/server.e2e.test.ts` (over stdio on the sample and on a saved profile with a SAFE, errors, nothing
saved). Round 37: the cap table view's draft panel (`frontend/src/ui/term-sheet.ts`, tested in
`frontend/test/term-sheet-panel.test.ts`) shows the same structured numbers and key-term notes (from
`termSheetKeyTermNotes`, shared with the Markdown) and copies `structuredContent.markdown` exactly; it computes
nothing of its own.

## Cap table audit (`code/src/cap-table-audit.ts`, 2026-12-24, round 37)

`cap_table_audit` is a read-only health check of the saved cap table. It computes no cap table math of its own:
every number it compares comes from `computeCapTable` on the saved cap table (with `asOf` for option vesting),
and the raw checks read only the fields the workspace stores. Findings are sorted errors, warnings, info; `ok`
is true when there are no errors; `counts` is `{ error, warning, info }`; each finding is `{ severity, code,
message, holder?, field? }`. Text: findings grouped by severity as `[code] message` with a one-line summary
(`2 errors, 1 warning, 3 info — fix the errors before sharing`), `No problems found` when there are none, and a
clear message on an empty cap table.

| Check (code) | Severity | What it compares | Source |
|---|---|---|---|
| Zero, negative or invalid holder shares (`holder_zero_shares`, `holder_negative_shares`, `holder_invalid_shares`) | error | Each saved holder row's `shares` against 0 (the model leaves a row with 0 or less out) | raw `holders` |
| Duplicate holder names (`duplicate_holder_name`) | info | Holder names trimmed and lower-cased: two or more rows with the same name | raw `holders` |
| `optionsGranted` vs the grants (`options_total_mismatch`) | error | `optionsGranted` against the sum of the listed `optionGrants` shares (the model ignores `optionsGranted` while grants are listed) | raw fields |
| Total shares vs rows (`total_shares_mismatch`) | error | `CapTableResult.totalBefore` / `totalAfter` against the sum of the rows' `sharesBefore` / `sharesAfter` (within 1 part in 10^12, at least 1e-6 shares) | `computeCapTable` |
| Ownership percentages (`ownership_pct_sum`) | error | Sum of the rows' `pctBefore` / `pctAfter` against 100%, only when it is more than 0.05 percentage points away (display rounding is never a finding) | `computeCapTable` |
| Saved round the model ignores (`round_invalid`) | error | `round.preMoney` and `round.investment` above 0 | raw `round` |
| Round numbers (`round_reconciliation`) | error | post-money = pre-money + investment; price per share = pre-money / (totalAfter − newInvestorShares); newInvestorShares = investment / price; newInvestorShares / totalAfter = investment / post-money; new-investor + pro-rata rows = newInvestorShares; `poolTopUp.shares` applied; with a percent target, the pool after the round within 0.05 points of the target when a top-up was applied | `computeCapTable` |
| Pool target not reached (`round_pool_target_unmet`) | warning | A round target (`targetPoolPct` or `poolTopUp.percentOfPost`) above 0, no top-up added because the existing pool is already larger, and the pool after the round above the target | `computeCapTable` |
| Option strike above the round price (`option_strike_above_round`) | warning | Each grant's `strikePrice` against `pricePerShare` when a priced round exists | `computeCapTable` |
| Grant fully vested (`option_fully_vested`) | info | Vested shares at the vesting date (the round's `closeDate`, else `asOf`) equal the grant's shares (a grant without vesting is fully vested) | `computeCapTable` |
| Exercised shares not merged (`option_exercise_not_in_holdings`) | warning | A grant with `exercised` above 0 whose holder name (trimmed, case-insensitive) matches a holder row with shares; the model adds the exercised shares as a separate common row | raw `optionGrants`, `holders` |
| Cap below the pre-money (`cap_below_premoney`) | info | A SAFE's or note's valuation `cap` above 0 and below the saved round's `preMoney` (post-money SAFE, pre-money SAFE and note are labelled in the message) | raw `safes`, `notes`, `round` |
| Cap and discount both set (`cap_and_discount_both_set`) | info | A SAFE or note with `cap` above 0 and `discountPct` above 0; the message says which gave the lower price from the model's conversion basis when the model computed | raw `safes`, `notes`; `safeConversions` / `noteConversions` |
| Note matured (`note_matured`) | warning | A note's `maturityDate` before `asOf` (default today), or before the saved round's `closeDate` | raw `notes`, `round` |
| Pool below the floor (`pool_below_floor`) | warning | The unissued option pool (`optionPoolAvailable`, after the round when there is one) as a percent of fully diluted shares below `POOL_FLOOR_PCT` (1%) | `computeCapTable` rows |
| Model cannot price (`model_error`) | error | `computeCapTable` threw (e.g. SAFEs converting into 95% or more, an exercise above the vested shares, a note maturing before it was issued); the raw checks still run | `computeCapTable` |

**Not checked**: the workspace stores no separate issued-share total, so "total shares vs the sum of holders" is
not a stored-field comparison; the total-vs-sum checks are `optionsGranted` against the sum of the grants and the
model's total against the sum of its rows. 409A valuations, board seats, option expiry, early exercise and tax are
not modelled or kept, so nothing checks them.

**Tests**: `code/test/cap-table-audit.test.ts` (clean fixture and hand-checked round numbers; empty; every check
fires on a fixture that breaks it and stays quiet on the clean one; severities, counts and ordering; `asOf` for
maturity and vesting; currency; input not mutated; tampered results for the model's totals, percentages and round
reconciliation); `backend/test/cap-table-audit.test.ts` (schema, report text and structured findings agreeing,
sample, clean, empty, dirty 2/1/3 fixture, warnings-only and info-only `ok`, currency, bad `asOf`);
`backend/test/server.e2e.test.ts` (over stdio: the sample, a saved clean cap table, an empty workspace, a
zero-share error, bad arguments, nothing saved); `backend/test/readonly.test.ts` and
`infra/app-check.calls.json` include the tool.

## Export to the Open Cap Table Format (`code/src/ocf-export.ts`, 2026-12-21)

The reverse of the import: `export_ocf`, the cap table view's "Download OCF package" and the web demo's "Download the
cap table as OCF" write an OCF 1.2.1 package (`Manifest.ocf.json`, `Stakeholders.ocf.json`, `StockClasses.ocf.json`,
`StockPlans.ocf.json` when there are options or a pool, `Transactions.ocf.json`), zipped as `<company>-<as of>.ocf.zip`
(stored entries, the manifest first). The manifest lists every file with its real MD5. OCF records history, so the
cap table as it stands is written as issuances on the as-of date (today, local time).

| FounderKit | OCF | Rule |
|---|---|---|
| A shareholder row | A stakeholder (`legal_name` = the row's name; `current_relationships` from its kind; `stakeholder_type` INSTITUTION for investors, else INDIVIDUAL) and a `TX_STOCK_ISSUANCE` | One stakeholder per row, so names come back unchanged; rows with no shares are listed, not written |
| Common stock | Class `Common Stock`, `share_price` 0 | FounderKit does not record what common holders paid: said in the notes |
| Preferred terms | One PREFERRED class per series and terms (same series name, case-insensitive, and the same normalised terms, as the cap table groups them); a row with no series name is its own class, named after the holder | `liquidation_preference_multiple`; `participation_cap_multiple` as entered; `seniority` renumbered 1, 2, ... in FounderKit's order (common 0); a 1:1 RATIO_CONVERSION into common |
| Money paid for preferred | `quantity` x `share_price`, exact | One issuance at invested / shares when that price has at most 10 decimals; otherwise the last share is its own certificate at the price that makes the total exact (said in the notes). The importer then reads the same money to the cent |
| Options granted, unissued pool | One stock plan reserving granted + pool. With `optionGrants` (2026-12-23, round 27): one OPTION grant per grant entered for the **whole grant** at its `exercise_price`, and any exercised shares as a common `TX_STOCK_ISSUANCE` from the plan (`stock_plan_id`) at the strike **named by a `TX_EQUITY_COMPENSATION_EXERCISE` of the grant** (`resulting_security_ids`); the exercise and a non-vesting grant are dated the as-of date (notes say so, and that exercise dates are not recorded). A **vesting** grant (round 29): the issuance is dated its `grantDate` and carries `vestings`: one entry per monthly vesting date, whole shares by cumulative round-down, the last taking the remainder (a 48-month grant with a 12-month cliff: 37 entries, 250,000 on the cliff date then 20,833 a month and 20,834 last); the import reads it back. Without grants: one OPTION grant of the total to a placeholder stakeholder "Option holders (all grants)", `exercise_price` 0, no expiration. Expiration (`expiration_date`) is always null: expiry is not modelled | With grants, OCF holds the grant as entered (the whole grant, its exercise and the stock issued on it; the v1 grant shape's `vestings` is a materialized list, so the terms come back as monthly dates that add up to the grant); without, FounderKit records the total, not the grants: said in the notes. OCF-Tools' pool rule gives back the same pool: the grant carries the plan charge and the stock issued on exercise carries it from the grant |
| SAFE | `TX_CONVERTIBLE_ISSUANCE` SAFE, SAFE_CONVERSION: cap, discount (20% = 0.2), PRE_MONEY / POST_MONEY, MFN false | |
| Convertible note | `TX_CONVERTIBLE_ISSUANCE` NOTE, CONVERTIBLE_NOTE_CONVERSION: one `interest_rates` entry from the issue date, ACTUAL_365, DEFERRED payout, cap, discount, `conversion_mfn: true` when `mfn` is set, COMPOUNDING with ANNUAL accrual when `compounding: 'annual'` (else SIMPLE with DAILY accrual); dated the issue date | A rate with no issue date (FounderKit counts no interest) is not written, and said. Anti-dilution has no OCF field: listed as not carried and only in the note's comments |
| Company | Issuer `legal_name`, `formation_date`, `country_of_formation` | Both required by OCF, not recorded by FounderKit: given to the tool or the view's two optional fields, or written as the as-of date and US and said |

**Not carried** (listed in the export, in the tool's reply and in the manifest's `comments`; some also in the
record's own `comments`): pro rata rights (stock has no field; a convertible's `pro_rata` has no defined unit), rows
grouped as one holder for pro rata, a note's maturity date (OCF 1.2.1 has none), a note's anti-dilution terms (no
OCF field), participation without a cap, the
modelled priced round, later rounds and term sheets (plans, not issued stock), valuations (FounderKit records no
409A), the dates of option exercises (dated the as-of date), and seniority numbers other than 0, 1, 2... (OCF keeps the order; every import, FounderKit's included, numbers
them again from 0, so a modelled round's seniority compared with them is flagged).

**Tests** (`code/test/ocf-export.test.ts`, no network: the 188 vendored official schemas):

- Every file of every export passes the official schemas: the sample company, 40 random workspaces with and without
  what OCF cannot hold. MD5 against RFC 1321 and `node:crypto` on 0 to 300 bytes; the zip writer against the
  importer's zip reader.
- **Round trip**: the sample company and 300 seeded random workspaces (common and preferred rows, several series with
  shared and own terms, capped participation, seniorities from -1 to 4, prices that are and are not 10-decimal
  prices, options, pools, SAFEs of both kinds, notes with interest, a priced round in about 60%) are exported, imported
  with FounderKit's own importer and compared: holders, kinds, shares, money paid, normalised terms, options, pool,
  SAFEs, notes; then every ownership row before and after the round, the exit claims and the waterfall payouts at ten
  sale prices, exactly. With what OCF cannot hold added (80 workspaces), each item is listed and the rest still
  matches. The same through the `.ocf.zip`.
- `export_ocf` over stdio: the zip attached as an embedded resource, valid, imports back; `format: files`; read-only.
- The web demo: own-company mode's button and the view's button both download the same package (checked in
  `infra/web-demo/check.mjs`, no request leaves the page).

**Found by the round trip**: a preferred series that participates with a cap at or below its preference (which takes
its preference and no share of the rest) and the same series non-participating were paid differently by the waterfall
where a SAFE converts in a sale before a priced round (8M common shares; a 10M-share series that paid $130M, 3x
preference, cap 2.5x; a $1M post-money SAFE at a $5M cap; a $500M sale: $39.6M to the SAFE against $22M). The
capped form counted the series' 10M shares in the SAFE's Liquidity Capitalization although they took no share of the
money left. **Settled on 2026-12-21 (round 13): $22M is right**, and the two forms now pay the same (see "Participation
cap at or below the preference multiple" in the exit waterfall's rules; hand arithmetic in
`code/test/waterfall.capped-participation.test.ts` and `logs/2026-12-21-r13-waterfall.md`). The import keeps such a
cap as written (participating, capped there), which is lossless and now pays the same as non-participating; reading
it as non-participating would also round-trip every payout (checked on the 300 workspaces), but not the terms.

### Limits

- No receiving system (Carta, Pulley, a law firm's) has read one of these packages; only the official schemas and
  FounderKit's own importer have.
- The placeholders above (formation date and country unless given, `share_price` 0 for common, `exercise_price` 0 and
  one grant for all options, votes 1 per share, authorized = issued) are correct only by accident; the export says so.

## Cap table CSV (`code/src/captable-csv.ts`, 2026-12-23)

The round-trip holders CSV: `export_cap_table_csv` (and the cap table view's "Download cap table CSV", the web
demo's "Download the cap table as CSV" button) writes the header
`type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound`, then a
`holder` row per shareholder (id, name, kind, shares) and an `optionGrant` row per option grant (id, holder, kind,
shares, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound). `import_cap_table_csv` and
`fk_import_holders` (`capTableCsv`, or a `csv` with that header) read it back.

| Rule | Detail |
|---|---|
| Quoting | A cell containing a comma, double quote, CR, LF or leading/trailing space is quoted and its quotes doubled (RFC 4180). Names, holders, ids, dates and kinds go through it; numbers are plain decimals. A cell starting with `=`, `+`, `-`, `@`, tab or CR is guarded (round 49) with a leading single quote and always in double quotes (`"'=SUM(A1)"`) so a spreadsheet shows it as text; `parseCapTableCsv` and `parseHoldersCsv` take that one quote off a quoted guarded cell again, so a round trip keeps the exact name. |
| Order | Holders in saved order, then option grants in saved order. Ids are written and read back as given, so a round trip keeps the same rows. The file is `<company>-<as of>.cap-table.csv`. |
| Values | Holder `kind` blank = `other` (the store's default); option grant `kind` blank = not set (`employee` when the common row is created); `exercised` 0 or blank = not set; `totalMonths` / `cliffMonths` 0 or blank = not set; `afterRound` blank or `false` = not set. |
| Accepted on import | A UTF-8 BOM, CRLF or LF line endings, blank lines anywhere (trailing ones included), the known columns in any order, optional columns omitted, quoted or unquoted cells. |
| Refused, nothing written | An empty file, an unknown column name, a duplicate column, a missing `type` or `shares` column, a row with more fields than the header, a type other than `holder` / `optionGrant`, a holder row setting a grant column, an optionGrant row setting `name`, a missing name or holder, a name over 80 characters, an id over 60 characters, a duplicate id (per row type), a bad kind, shares not a whole number from 0 to 10^13 (grants above 0), `strikePrice` not a number from 0 to 10^12, `exercised` above `shares`, a `grantDate` that is not a real date from 1970-01-01 to 2100-12-31, `totalMonths` or `cliffMonths` not a whole number 0 to 600, a positive `cliffMonths` with no `totalMonths` or above it, `totalMonths` with no `grantDate`, `afterRound` other than true/false, more than 1,000 holders or 200 option grants. Every error is `Line N: ...`, and no row is returned. |
| Scope | Replaces `holders` and `optionGrants` only. SAFEs, notes, `optionsGranted`, `optionPoolAvailable`, the round, later rounds, secondaries and offers are untouched. **Not carried**: a holder's preferred terms and pro rata right (`preferred`, `proRataPct`), and the other cap table lists; the import text names any replaced holders that had them. OCF carries preferred terms (not pro rata). |

**Tests**: `code/test/captable-csv.test.ts` (16: exact export, quoting of commas/quotes/newlines/spaces, round trip
of holders and grants with ids/exercised/afterRound/vesting, CRLF+BOM, reordered and minimal headers, header-only,
line-numbered refusals for every rule above, limits, unterminated quote, `isCapTableCsv`);
`backend/test/captable-csv.test.ts` (3: through the `Store`, the sample, removing grants);
`backend/test/server.e2e.test.ts` (4: `export_cap_table_csv` over stdio, read-only with the attached CSV;
`import_cap_table_csv` refusals write nothing; preview then save round-trips with CRLF+BOM; `fk_import_holders`
with `capTableCsv` or a detected `csv`, naming cleared preferred terms); `frontend/test/captable-csv.display.test.ts`
(2: the view's button and text, export and parse from the view).

**Limits**: the CSV is a FounderKit round-trip format, not a Carta, Pulley or spreadsheet export layout; it holds no
preferred terms, pro rata rights, SAFEs, notes, pool, rounds or offers (use OCF for the whole cap table, remembering
OCF carries no pro rata right), and no receiving system other than FounderKit has read one.

## Financials CSV (`code/src/financials-csv.ts`, 2026-12-26)

One read-only CSV download for the founder's numbers, `kind` required: `runway`, `cap_table`, `vesting` or `all` (the
three sections in one CSV). No new math; each section reuses the function that already reports those numbers:

| Kind | Rows | Source (reused) | Header |
|---|---|---|---|
| `runway` | The first N months of the saved plan (default 12, at most `horizonMonths`; optional `months`), month 1 labelled with the current month; option exercise cash included in cash today as in `runway_table` | `runwayWithOptionCash` -> `runwayTable` -> `runwayTableMonthRows` (same as `runway_table`) | `month,cash,revenue,costs,netBurn,endCash` (`cash` is the month's starting cash; `costs` includes cost of revenue, so costs − revenue = netBurn) |
| `cap_table` | A `holder` row per shareholder, then an `optionGrant` row per option grant, saved order; file `<company>-<as of>.cap-table.csv` | `exportCapTableCsv` text, byte for byte (same as `export_cap_table_csv`) | `type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound` |
| `vesting` | Every option grant month by month (no `grant` filter): from the cliff month (or month 1 without a cliff) through the end of the period, one row per vesting date; a grant without a vesting period has one row with `month` and `date` blank and all shares vested | `vestingSchedule` with `asOf` (default today), same as `vesting_schedule` | `grantId,holder,month,date,shares,vested,unvested` |
| `all` | The three sections in order under `# runway`, `# cap_table`, `# vesting` lines, separated by one blank line; an empty section keeps its header row only | The three above | Union of the three, without repeats (structuredContent `columns`) |

| Rule | Detail |
|---|---|
| Format | RFC 4180 quoting through the same helper as the cap table CSV (comma, quote, CR, LF, leading/trailing space; quotes doubled; a formula-leading cell gets the same leading-quote guard, round 49); LF line endings with one final newline; numbers plain (no currency symbols or thousands separators); dates ISO `YYYY-MM-DD`. |
| Counts | `rows` is the data row count (headers and `# kind` lines not counted; for `all` the three sections added up). `columns` is the column names in order. |
| Empty | Nothing saved for the requested kind (`runway`: status `not-started`; `cap_table`: no holders and no option grants; `vesting`: no option grants; `all`: all three) returns a short message, with `{ kind, rows: 0, columns: [], csv: '', empty: true }`, not a CSV. In `all`, one empty section is written header-only. |
| Refused | A `kind` other than the four (schema enum; the core function throws a clear Error too), unknown fields, a non-calendar or out-of-range `asOf` (1970-01-01 to 2100-12-31), `months` outside 1 to 120. |
| Bundled sample | Like `export_cap_table_csv`, the sample workspace exports with a note that it is the bundled sample, not the founder's numbers. (Unlike `runway_table`, the export does not blank the sample: it exports what is saved, the same as the other exports.) |

**Tests**: `code/test/financials-csv.test.ts` (14: hand-checked runway rows and month-for-month agreement with
`runwayTableMonthRows`, option exercise cash and cost of revenue, months cap and default, cap table equal to
`exportCapTableCsv` and quoted names, vesting rows against `vestingSchedule` and a non-time-based grant, `all` three
sections and blank-line separators, an empty section header-only, empty flags, bad kinds, quoting of commas/quotes/
newlines/spaces, purity and defaults, descriptions); `backend/test/financials-csv.test.ts` (9: schema, runway table vs
`runway_table`, cap table vs `export_cap_table_csv`, vesting vs `vesting_schedule`, `all`, bad kind, empty workspace
per kind, sample note and view); `backend/test/server.e2e.test.ts` (2 over stdio).

**Limits**: no new numbers or formulas; the runway rows match `runway_table`'s saved plan with no field overrides
(use `runway_table` for a what-if), and an `all` CSV is not an import format: `import_cap_table_csv` skips the `# kind`
lines as comments and then refuses the runway header (`month,...`) as unknown columns. Import the `cap_table` kind
(identical to `export_cap_table_csv`).

## Import monthly financials from an accounting export (`code/src/financials.ts`)

What it reads, and where the layouts come from:

- **QuickBooks Online** Profit and Loss and Balance Sheet, "Export to CSV": title rows (report name, company, date
  range), a header row (blank or "Distribution account", then one column per month and a "Total" column, or one
  "Total" column for one month), account rows and the section totals Intuit's report API names: "Total Income",
  "Total Cost of Goods Sold", "Gross Profit", "Total Expenses", "Net Operating Income", "Total Other Income",
  "Total Other Expenses", "Net Income"; on the Balance Sheet "Total Bank Accounts". Amounts as QuickBooks writes them:
  "41,250.00", "$45,000.00", "-$30,480.50". The footer ("Accrual Basis ...") is ignored.
- **Xero** Profit and Loss and Balance Sheet (exported, saved as CSV): sections and totals as in Xero's accounting API
  examples (XeroAPI/Xero-OpenAPI, `xero_accounting.yaml`, the ProfitAndLoss and BalanceSheet report rows): "Trading
  Income" or "Income", "Cost of Sales", "Gross Profit", "Operating Expenses", "Net Profit", and on the Balance Sheet a
  "Bank" section with "Total Bank". Column headings as in those examples: "Jan-20" style months on the Profit and Loss,
  newest first, and month-end dates ("30 Apr 2019") on the Balance Sheet; plain amounts ("-1850.00").
- **A month-by-row CSV**: a Month (or Period, Date) column and any of Cash, Revenue, Costs (or Expenses), MRR.

The fixtures in `code/test/fixtures/financials/` are synthetic files in those shapes (fictional companies, made-up
numbers); no real export was available to compare with, so the layouts rest on the vendors' published field names
and examples above, not on a founder's file. Not checked: QuickBooks Desktop, Xero's own CSV variants by region,
FreshBooks, Wave, Sage.

How it maps (the month used is the latest with revenue and costs, unless one is chosen):

- cash = the bank accounts' total from the Balance Sheet for that month (none: cash is not changed, and it says so);
- monthly revenue = total income; other income (interest, gains) is not revenue: listed as not imported, with amounts;
- costs = cost of sales + expenses; other expenses are listed as not imported. The runway's burn is
  payroll + other costs - revenue x gross margin, so payroll is set to 0 (salaries are inside the expenses) and the
  cost of sales becomes the gross margin, (revenue - cost of sales) / revenue, with the expenses as "other monthly
  costs"; a single "costs" figure goes in whole with the gross margin at 100%. The margin is kept to two decimals
  (90.06%, not 90.0606...); the cost of sales it implies can differ from the report's by a few cents per $1,000 of
  revenue, and that difference comes off the other costs. Either way this month's burn is costs - revenue, to the
  cent (checked by hand on each fixture);
- MRR only from an MRR column (an accounting P&L has no MRR).

Refused, never guessed, with the line: an amount that reads two ways ("1.234" when nothing in the file shows the
decimal mark; the founder can choose the mark), a file that mixes a decimal point and a decimal comma, a report that
is one total over several months, two columns for one month, a date that reads as two months (1/2/2026), a Profit
and Loss whose totals do not add up to its net income (a section that was not recognised), two files that disagree
on a month, negative revenue or costs. Flagged: depreciation and amortisation inside the expenses (not cash), a month
still in progress, a month in the future. Amounts are read with the cap table import's tokenizer and number rules
(`code/src/csv.ts`: `readCsvRows`, `parseAmount`): thousands groups ("1,234,567.89", "1 234 567,89", "1.234.567",
"1'234.50"), a decimal comma, parentheses and minus signs for negatives, currency signs and codes, kept to the cent.

### Independent checks

`code/test/financials.test.ts`: every figure against hand sums of the fixtures (written out in the test), and the
runway that follows (QuickBooks: burn 30,600.50, 662,340.75 / 30,600.50 = 21.64 months; Xero: burn 9,235.40, 24.28
months). `backend/test/server.e2e.test.ts`: preview then save over stdio. `infra/web-demo/check.mjs`: the import in
the own-company demo, in a browser.

## SaaS metrics from a subscriptions export

Stripe (round 17, 2026-12-21), then Paddle, Lemon Squeezy, Polar and Recurly (round 19, 2026-12-22), then RevenueCat
(round 21, 2026-12-22). One engine
(`code/src/subscriptions.ts`: the months, the movements, net revenue retention, the scorecard plan) and one profile
per source (`code/src/subscription-profiles.ts`: headings, statuses, amounts), so the MRR rules are the same code for
all six where the sources' statuses mean the same thing. This section describes Stripe, then Paddle, Lemon
Squeezy, Polar, Recurly and RevenueCat, then what is common.

### Stripe

What it reads. Stripe's documentation names the Dashboard's subscription export but does not publish its column
layout, so the importer assumes none: it matches clearly named columns by heading, in any order, with or without a
"(UTC)" suffix, and refuses a file that lacks a required one. Required: a subscription id (`id`), `Customer ID`,
`Status`, `Amount`, `Interval`, and `Created (UTC)` or `Start (UTC)`. Read when present: `Quantity`,
`Interval Count`, `Currency`, `Trial End (UTC)`, `Canceled At (UTC)`, `Ended At (UTC)`,
`Current Period Start (UTC)`, `Coupon`, `Usage Type`. Every other column is listed as not used. `Amount` is in the
currency's main unit (49.00, as the Dashboard shows prices); a cents column from the API (`unit_amount`) is refused.
Dates are read as UTC (2026-01-15, 2026-01-15 10:23, ISO times with an offset, Unix seconds); "1/2/2026" is refused.
The fixtures in `code/test/fixtures/stripe/` are synthetic files with those headings; no real export was available to
compare with.

The MRR rules follow Stripe's own definitions (https://docs.stripe.com/billing/subscriptions/analytics.md, sections
"Monthly Recurring Revenue (MRR)", "MRR growth", "Active subscribers", "Churned revenue", "Revenue retention";
statuses from https://docs.stripe.com/billing/subscriptions/overview.md, read 2026-12-21):

- **MRR** is the monthly value of `active` and `past_due` subscriptions: Amount x Quantity (when Amount is per unit)
  normalised to a month: monthly / interval count, yearly / 12, weekly x 52 / 12, daily x 365 / 12 (Stripe documents
  the year rule, its example being 100 x $100/month + 50 x $600/year = $12,500, a test; the week and day factors are
  FounderKit's). Each subscription's monthly value is rounded to the cent once, so all sums are exact.
- **Months** are UTC calendar months, measured at each month's end (00:00 UTC on the 1st of the next month). A
  subscription counts from its start, or from the end of its trial, to the moment it ended. Stripe's analytics charts
  use the account's time zone (its prebuilt reports use UTC), so its monthly totals can differ near a month's edge.
- **Excluded**: `trialing` (trials are not MRR), `incomplete` and `incomplete_expired` (never paid), `paused` (a trial
  ended without a payment method), free prices (amount 0), metered prices (`Usage Type` metered), a subscription that
  ended before its trial did. Tax is not in a price. All are listed as not imported, with the subscription ids.
- **Churn**: `canceled` stops counting at `Ended At` (or `Canceled At` when there is no `Ended At`; a canceled row with
  neither is refused). `unpaid` is churn in Stripe; the export does not say when it became unpaid, so it stops at
  `Current Period Start` (the period whose invoice is unpaid), and the preview says so; without that column it is
  refused.
- **Movements are per customer** (one customer with several subscriptions counts once, as in Stripe's "active
  subscribers"): between two month ends, a customer going from 0 to some MRR is new (or reactivation, if they paid at an
  earlier month end), up is expansion, down is contraction, to 0 is churn. So MRR at a month's end = MRR at the month
  before + new + reactivation + expansion - contraction - churned, to the cent (a property test, 200 random exports).
  An upgrade made by replacing a subscription (cancel and create) is expansion; adding a second subscription is too.
- **Saved into the scorecard** for the picked month (default: the latest complete month): MRR, new MRR (new plus
  reactivation: the scorecard has no reactivation field, and MRR must still add up), expansion, contraction, churned
  MRR, customers (paying at the month's end) and new customers (first-time only: reactivated customers were not
  acquired by that month's spend). The preview and the tool's text also give ARPA (MRR / customers), logo churn
  (customers churned / customers at the start) and **net revenue retention over 12 months**: the customers paying at the
  end of the month 12 months earlier, their MRR now over their MRR then (expansion counts, new customers do not). It is
  given only when the export reaches back 12 months; it is not saved (the scorecard's NRR is the month's rate
  annualised).
- **Discounts**: the export shows which coupon a subscription has, not how much it takes off, so MRR after discounts
  cannot be computed. A counted subscription with a coupon is refused unless the founder chooses list prices
  (`coupons: "list-price"`): MRR before discounts, stated in the preview. Stripe subtracts permanent coupons by default,
  so its MRR can be lower.

Refused, never guessed, with the line: several currencies (exchange rates are not modelled; export one currency at a
time), a currency other than the workspace's, quantities above 1 unless it is said whether Amount is per unit or the
total (`amountIs`), a coupon (above), an unknown status, one subscription on two rows, an unreadable date, amount,
interval or quantity, a missing Customer ID, a month in the future or before the first paying subscription.

### Paddle Billing (the Subscriptions report)

What it reads. Unlike Stripe's export, Paddle documents this report: https://developer.paddle.com/build/reports/subscriptions.md
lists every column (snake_case, mirroring the API; read 2026-12-22), and https://developer.paddle.com/build/reports.md says
the CSV is UTF-8 with a comma delimiter. Required: `subscription_id`, `customer_id`, `subscription_status`,
`subscription_last_billed_cycle_amount`, `subscription_billing_interval`, `subscription_billing_frequency`, and
`subscription_created_at` or `subscription_started_at` (the docs: use started_at for when a subscription began;
created_at can be later, and years apart for an imported subscription). Read when present:
`subscription_last_billed_currency_code`, `subscription_trial_ended_at`, `subscription_canceled_at`,
`subscription_ends_at`, `subscription_paused_at`, `subscription_has_recurring_discount`. The title-case spelling
("Subscription ID") is read too. The `_in_balance_currency` columns are not used (they are in the payout currency, not the
billing currency) and are listed as not used. The fixtures are synthetic files with these headings; no real report was
available to compare with.

- **Amount.** `subscription_last_billed_cycle_amount` is what the last paid cycle billed, "excluding tax and net of
  discounts", "a decimal amount in the major unit of the currency", for the whole cycle: the quantity is already in it
  (no `amountIs` question; giving `amountIs` is refused). Tax is therefore not in it. Discounts are already out of it, so
  there is no coupon refusal: MRR is after discounts, as Stripe computes it. A subscription with a recurring discount
  in force (`subscription_has_recurring_discount`) is counted and named in a warning. A discount that applied to the last
  cycle only cannot be told apart in the report. The amount "excludes proration, one-off charges, and card verification
  charges", and "may be negative" after a prorated downgrade: a negative amount is refused.
- **Interval.** `subscription_billing_interval` x `subscription_billing_frequency` (month and 3 is quarterly); both are
  empty when the cadence is not an exact multiple of a day, week, month or year: that row is refused (its monthly value
  cannot be worked out).
- **Statuses.** `active` and `past_due` count (Paddle: past_due "has an overdue payment"). `trialing` is left out (for a
  trial the last billed cycle is the trial charge). `canceled` stops at `subscription_ends_at` (the cancellation
  timestamp once it takes effect), else `subscription_canceled_at`; neither is refused. `paused` stops at
  `subscription_paused_at`, else `subscription_ends_at`; neither is refused (a paused subscription is not billed, so it is
  not MRR; Stripe's own `paused` is a different thing, a trial that ended without a payment method). A subscription
  scheduled to cancel or pause is still `active` in the report ("keeps its current status until a scheduled change takes
  effect") and counts. An empty amount on a canceled or paused row means it never billed and it is left out and listed; on
  an active or past_due row it is refused.
- **Start.** `subscription_started_at` (else `created_at`), or the end of the trial, whichever is later.
- **Limits.** "Subscriptions reports are updated daily and show each subscription's current state": a subscription that was
  paused and resumed shows no pause, a plan changed since the last billed cycle is carried back in time, and a report that
  was filtered (by status, or by created date: "if you don't pass this filter, the report includes every subscription
  ever created") misses churn or customers; the preview warns when no canceled subscription is in it.

### Lemon Squeezy

What it reads. Lemon Squeezy's public documentation describes a CSV export for orders only
(https://docs.lemonsqueezy.com/help/orders/exporting-orders: amounts in USD cents, `total` includes tax); its migration
page tells merchants to export "customers, orders, and subscriptions" without a layout (read 2026-12-22). So, as for
Stripe, the importer needs clearly named columns, taken from the documented API objects: the Subscription object
(https://docs.lemonsqueezy.com/api/subscriptions), the Subscription invoice's amounts
(.../api/subscription-invoices) and the Price's renewal interval (.../api/prices). Required: `id`, `customer_id` (or
`user_email`, case folded), `status`, `created_at`, `renewal_interval_unit`, and the amount: `subtotal` (cents, for the
cycle, before tax) or `unit_price` (cents, per unit, times `quantity`). Read when present: `renewal_interval_quantity`,
`currency`, `ends_at`, `updated_at`, `first_paid_at`, `trial_ends_at`, `discount_total`, `quantity`, `tax_inclusive`,
`is_usage_based`, `test_mode`. Every other column is listed as not used.

- **Amounts are cents, before tax.** Lemon Squeezy is the merchant of record: totals include VAT or sales tax. A file whose
  only amount column is a total (`total`, `total_usd`, `amount`, `price`) is refused with that reason; `tax_inclusive` true
  is refused (the subtotal then includes tax); an amount written as 49.00 in a cents column is refused. MRR is without tax.
- **Statuses** (from the API reference and the help page). `active` and `past_due` count; `on_trial` is left out;
  `cancelled` is the customer's cancellation with the subscription "still technically active and valid" until `ends_at`,
  so it counts until `ends_at` (the same as Stripe counting a subscription scheduled to cancel until the period ends);
  `expired` stops at `ends_at`; either without `ends_at` is refused. `paused` and `unpaid` pay nothing and are not MRR, but
  the export has no date for when they began: they stop at `updated_at`, and the preview says so (without `updated_at`
  they are refused). Test-mode subscriptions and usage-based ones (`is_usage_based`) are left out and listed.
- **Discounts.** `discount_total` above 0 is refused unless list prices are chosen (`coupons: "list-price"`): the export
  does not say whether the discount recurs; `subtotal` is before discounts.
- **Trials.** `trial_ends_at` is null unless the subscription is on trial, so a subscription that began with a free trial
  would count from `created_at`. An optional `first_paid_at` column (the first paid invoice's date) counts it from its
  first payment; without it the preview says the first month is brought forward.
- **Currency.** `currency` is the invoice currency; several are refused as for Stripe. Lemon Squeezy processes in USD and
  displays a store currency; `subtotal_usd` is not read.
- **Wind-down.** Lemon Squeezy stopped accepting new stores on 16 November 2026 and stops processing on 31 March 2027
  (its migration page): the import is for a founder who wants the history in the scorecard while moving.

### Polar (the dashboard's subscriptions export)

What it reads. Polar documents a subscriptions CSV export in the dashboard ("Open Sales -> Subscriptions, then choose
Export CSV from the actions menu in the toolbar. Pick the columns and download the file"; dashboard only, not the CLI or
MCP server: https://polar.sh/docs/features/subscriptions/introduction#export-subscriptions, read 2026-12-22). The docs do
not list the columns; Polar is open source, and the exporter is `server/polar/subscription/export.py` in
github.com/polarsource/polar (read at commit d9e4dc7834db, 2026-12-21). Its headings: `Email`, `Started At`, `Product`,
`Amount`, `Currency`, `Status`, `Billing Interval` (the default columns), and on request `Customer Name`, `Billing Name`,
`Billing Country`, `Net Amount`, `Discount`, `Seats`, `Current Period Start`, `Current Period End`,
`Cancels At Period End`, `Canceled At`, `Ends At`, `Ended At`, `Cancellation Reason`, `Trial Start`, `Trial End`.
Amounts are the stored cents divided by 100 ("50.0"); dates are ISO 8601 in the time zone chosen in the dialog, with its
offset; the interval is "month", or "3 months" when the count is above 1; Python's csv writer (comma, CRLF). There is no
subscription id. Required: `Email`, `Status`, `Net Amount`, `Currency`, `Billing Interval`, `Started At`. Read when
present: `Trial End`, `Canceled At`, `Ends At`, `Ended At`, `Current Period Start`, `Current Period End`, `Discount`.
The fixtures in `code/test/fixtures/polar/` are written the way the exporter writes (same writer, same formats, newest
first), in UTC and in UTC+08:00; no real export was available to compare with.

- **Net Amount, not Amount.** `Amount` is the subscription's recurring amount after the discount in force
  (`Subscription.update_amount_and_currency`) and, for a tax-inclusive price, includes the tax; `Net Amount` is "the
  recurring amount net of inclusive tax" (`Subscription.update_net_amount_from`). Polar's default tax behaviour, "Location
  based", is inclusive for every country but the United States, Canada and India, and the file does not say which rows
  those are, so a file with `Amount` and no `Net Amount` is refused with that reason (the dashboard's default columns
  hit this: tick Net Amount). For a tax-inclusive price, Net Amount is derived from the tax share of the last charge.
- **Customers** are the `Email` (case folded): Polar keeps one email per customer in an organization. Rows have no id, so
  messages name them by line, and a row identical in every cell to another (the start is written to the microsecond)
  is refused as the same subscription twice.
- **Statuses** (https://polar.sh/docs/concepts/orders-and-subscriptions). `active` and `past_due` count. `trialing`,
  `trial_ended` (the trial ended without a payment method), `incomplete` and `incomplete_expired` are left out.
  `canceled` ("Ended, including after payment retries run out") and `unpaid` (the docs: "treat ... unpaid as ended") stop
  at `Ended At`, else `Ends At`, else `Canceled At`; with none of them they are refused. A subscription scheduled to
  cancel is `active` until it ends and counts until then. `paused` stops at `Current Period End`: "Setting
  pause_at_period_end keeps the subscription active ... until current_period_end. Then it moves to paused", and a paused
  subscription's period does not move on; without that column it is refused.
- **Amounts are the whole cycle.** Seats are included (a seat price is the per-seat price times the seats), and the
  interval count divides ("3 months"). A metered price adds 0 to the amount, so, as in Stripe's MRR, usage is not
  counted and a usage-only subscription (Net Amount 0) is left out with free plans.
- **Discounts.** The amount is already after the discount in force (MRR after discounts, as Stripe computes it). With a
  `Discount` column the preview says how many have one; the export does not say whether it runs once, for some months
  or forever, so today's amount is used in every month.
- **Currency.** Polar charges each customer in their local currency when a product has prices in several, and the export
  has no currency filter: several currencies are refused, with the advice to split the file by its `Currency` column or
  convert. Currencies without hundredths (JPY, KRW and the other ISO 4217 zero-decimal ones Polar lists) are refused: the
  exporter divides every stored amount by 100 and the docs do not say whether those are stored in whole units.
- **Trials.** Without `Trial End` a subscription that began with a trial counts from `Started At`; the preview says so.
- **Limits.** The export is today's state: a plan, seat or discount change on the same subscription is carried back in
  time, a pause that was resumed does not show, and a subscription canceled after payment retries ran out counts until
  it ended (Polar retries for about three weeks after the failed renewal). FounderKit reads a file the founder downloads
  in their own browser; it never asks for a Polar token. The same layout comes from the private
  `GET /v1/subscriptions/export` endpoint the dashboard calls, which is not in Polar's public API reference.

### Recurly (the Subscriptions export)

What it reads. Recurly documents this export column by column (https://docs.recurly.com/recurly-subscriptions/docs/subscriptions-exports,
version 7, read 2026-12-22) and in the "complete export schema" workbook the page links to (`Subscriptions_v7`). The
founder generates it in the admin console under Analytics > Exports (Subscriptions, version 7, Subscription Status All,
Export On Activated, Time range All Time), downloads a ZIP and unzips the CSV; the same files are served by the API
(`GET /export_dates`, then `GET /export_dates/{export_date}/export_files`, documented as the Automated Exports
add-on). Required: `uuid`, `account_code` (or `email`), `state`, `total_recurring_amount`, `currency`,
`current_period_started_at` and `current_period_ends_at`, `activated_at` (or `created_at`), `tax_inclusive`,
`pricing_model`. Read when present: `auto_renew`, `quantity`, `trial_ends_at`, `canceled_at`, `expires_at`, `paused_at`,
`shipping_amount_in_cents`. Every other column (plan, unit_amount, add_on_amount, billing cycles, terms, ship_address_*,
…) is listed as not used. The fixture is synthetic and follows the workbook's column order; no real export was
available to compare with.

- **Amount.** `total_recurring_amount` = `unit_amount` x `quantity` + `add_on_amount`, a number in the currency's
  main unit: the documented example is `unit_amount` 99 + `add_on_amount` 15 = `total_recurring_amount` 114, with
  shipping separately in cents (`shipping_amount_in_cents` 500; the History export writes `version_shipping_amount` 5).
  MRR reads `total_recurring_amount` only; a file with only `unit_amount` / `add_on_amount` is refused (quantity and
  add-ons would be lost). `quantity` is already in it (no `amountIs` question). A non-zero `shipping_amount_in_cents`
  is refused: `total_recurring_amount` does not include shipping and whether it recurs each cycle is not documented.
  `tax_inclusive` TRUE means the amount includes tax and the export has no tax amount, so the row is refused; an empty
  `tax_inclusive` is refused too (FALSE is read as tax-exclusive, as Recurly's own MRR excludes taxes).
- **Discounts.** The Subscriptions export has **no coupon or discount column**: `total_recurring_amount` is before
  coupons (discounts are invoice adjustments; Coupon Redemptions is a separate export that the docs say appears only
  when "Multiple Coupons Per Account" is enabled). FounderKit therefore cannot see or refuse discounts row by row:
  a Recurly import is refused unless the founder chooses list prices (`coupons: "list-price"`), and then every
  subscription is counted at its list price with a warning (MRR before discounts).
- **Interval.** There is no billing-interval column (Recurly plans bill every N days or N months: API `Plan.interval_unit`
  is days or months). The interval is read from the current billing period, `current_period_started_at` to
  `current_period_ends_at`: at the same local time of day and ending k calendar months after the start (same day of the
  month, or the start on the 31st clamped to the last day of a shorter month) it is k months; otherwise the whole
  number of days it spans. Differing times of day, missing dates, or an end on or before the start are refused. A
  day-based plan whose period happens to end on the same day of the month (e.g. every 31 days from the 15th) reads as
  monthly (about 2% off); that is the documented limit of a date-derived interval. A subscription in trial has the
  trial as its current period (`trial_ends_at` after `current_period_started_at`): it is left out (not paying yet), so
  its trial length is never read as the billing interval; a trial that converted counts from `trial_ends_at`.
- **Statuses.** The docs do not agree on the vocabulary: the Subscriptions export page's `state` example lists
  `pending, active, canceled, expired`; the Churned export page adds the deprecated `modified, converted`; the History
  export lists `active, canceled, paused, expired`; the API enum is `active, canceled, expired, failed, future, paused`.
  Read: `active` counts (past-due is not a state; the export filter is on the invoice); `pending` and `future` are left
  out (start date not arrived, nothing invoiced); `canceled` (set to expire at the end of the current term, still
  active until then) stops counting at `expires_at`; `expired` stops at `expires_at`; `paused` stops at `paused_at`
  (Recurly pauses at the next billing date and generates no invoices during a pause; a resumption later is not shown,
  like other sources); an `active` row with `auto_renew` FALSE ("configured to expire at the end of the current term")
  stops at `expires_at`. A canceled or expired row without `expires_at`, a paused row without `paused_at`, and an
  active non-renewing row without `expires_at` are refused. Any other state (`failed`, the deprecated `modified` /
  `converted`, an unknown word) is refused.
- **Ramp pricing.** `pricing_model` ramp is refused: the export carries only the current ramp interval's amount
  (`current_ramp_id`) and earlier months were billed at other prices the export does not show. `fixed` is required; an
  empty `pricing_model` is refused.
- **Dates.** The export stamps timestamps in the site time zone with its abbreviation ("2009-12-04 00:46:59 PST",
  "2023-01-01 03:00:58.000000 MST"). UTC, GMT and the unambiguous US zone abbreviations (PST, PDT, MST, MDT, EST, EDT,
  AKST, AKDT, HST) are converted to UTC; any other abbreviation (CST, IST, BST, …) reads as two places and is refused,
  with the README's advice to set the site time zone to UTC before exporting.

### RevenueCat (the Transactions feed of Scheduled Data Exports)

What it reads. RevenueCat documents the Scheduled Data Exports feeds (https://www.revenuecat.com/docs/integrations/
scheduled-data-exports: S3, GCS, Azure or email, CSV or Parquet, columns chosen from a catalog) and the Transactions
feed column by column (https://www.revenuecat.com/docs/integrations/scheduled-data-exports/transactions: every
header, type, example, nullable; UTC times "2023-01-01 08:27:06"). The same page publishes RevenueCat's own Active
Subscriptions and MRR queries, which these rules follow.
- **A ledger, not a snapshot.** One row is one transaction: `store_transaction_id` + `renewal_number` (Stripe reuses
  `store_transaction_id` across renewals, the docs say to treat the pair as unique). The customer is
  `rc_original_app_user_id`. A transaction counts from `start_time` to `effective_end_time` ("single reference point of
  a Customer's expiration and entitlement revocation; inclusive of each store's logic for refunds, grace periods"),
  counted through its end instant so a renewal at the same instant takes over: at each month end the customer's
  active transactions are summed, so a renewal at the same price is no movement, a first one is new MRR and a last one
  ending is churn.
- **Amount.** `price_in_purchased_currency` (RevenueCat: the revenue generated by the transaction after full and
  partial refunds) in `purchased_currency`; `price_in_usd`, `purchase_price_in_purchased_currency` and
  `purchase_price_in_usd` are refused as the amount.
- **Interval.** `product_duration` (ISO 8601 standard duration: `P1D`, `P1W`, `P1M`, `P3M`, `P6M`, `P1Y`, ...), read
  with the engine's normalisation (month 1, year 1/12, week 12/52, day 12/365, as in Stripe's MRR). RevenueCat's
  sample query uses 4 weeks per month and, for intro offers (`is_in_intro_offer_period`), the actual period length;
  here a weekly product is 12/52 per week and an intro offer uses `product_duration` (stated in the preview). An empty
  `product_duration` is refused.
- **Left out:** free trials (`is_trial_period` true), one-time purchases (`is_auto_renewable` false), `promotional`
  store, sandbox, `FAMILY_SHARED` ownership, invalid transactions (`end_time` on or before `start_time`, Google's way
  of invalidating), and price 0.
- **Refused:** an empty `effective_end_time`, several currencies (the feed has no currency filter: split by
  `purchased_currency`), a currency other than the workspace, two rows with the same `store_transaction_id` +
  `renewal_number` (two versions of one transaction; the docs say to keep the latest `updated_at` when combining
  deliveries), missing required columns, bad dates.

### What is the same, and what differs

| | Stripe | Paddle | Lemon Squeezy | Polar | Recurly | RevenueCat |
|---|---|---|---|---|---|---|
|---|---|---|---|---|---|
| Layout | not published: named columns required | published, read as documented | not published for subscriptions: columns named as in the API | dashboard export documented; columns from its open-source exporter; no id | published (docs table + `Subscriptions_v7` workbook), read as documented |
| Amount | main unit, per unit or total (`amountIs`) | main unit, whole cycle, ex tax, net of discounts | cents, `subtotal` whole cycle or `unit_price` per unit, ex tax | main unit, `Net Amount`, whole cycle (seats included), ex tax, net of discounts | `total_recurring_amount` (unit_amount x quantity + add_on_amount), main unit, ex tax, before discounts |
| Tax | not in the price | excluded by definition | totals include tax: refused; subtotal read | `Amount` may include tax: refused without `Net Amount` | `tax_inclusive` TRUE or empty: refused |
| Discounts | coupon: refused unless `list-price` | already net (warning when one is in force) | `discount_total`: refused unless `list-price` | already net (warning when `Discount` is set) | no column at all: always refused unless `list-price` |
| Interval | `Interval` x `Interval Count` | interval x frequency | `renewal_interval_unit` x quantity | `Billing Interval` ("3 months" carries the count) | read from the current billing period (calendar months or whole days) |
| Counts | active, past_due | active, past_due | active, past_due, and cancelled until `ends_at` | active, past_due | active, canceled until `expires_at`, non-renewing until `expires_at` |
| Left out | trialing, incomplete, paused, free, metered | trialing, never billed, free | on_trial, test mode, usage-based, free | trialing, trial_ended, incomplete, free or usage-only | pending/future, in trial, free |
| Stops | canceled: ended / canceled at; unpaid: period start (stated) | canceled: ends / canceled at; paused: paused at | cancelled, expired: `ends_at`; paused, unpaid: `updated_at` (stated) | canceled, unpaid: ended / ends / canceled at; paused: current period end | canceled, expired, auto_renew FALSE: `expires_at`; paused: `paused_at` |
| Several currencies, workspace currency, unknown status, duplicates, bad dates | refused | refused | refused | refused (duplicates: identical rows); also zero-decimal currencies | refused | refused (two versions of one transaction) |
| RevenueCat row | | | | | | one transaction: `store_transaction_id` + `renewal_number`; `price_in_purchased_currency`, `product_duration` (P1M, P1Y, P1W, ...); counts to `effective_end_time`; no status column |

The months, the movements (new, reactivation, expansion, contraction, churn, per customer), ARPA, logo churn, 12-month
net revenue retention and the fields saved into the scorecard are the same for all six.

### Limits

- **Prices changed in place.** The export has each subscription's price today (Paddle: what its last cycle charged; Lemon Squeezy: its invoice subtotal; Polar: its Net Amount; Recurly: its total_recurring_amount). A plan changed on the same
  subscription counts at today's price from its start, so that change is not seen as expansion or contraction, and the
  months before it carry today's price. Every preview says so. The latest month is right; earlier months
  are as right as the export allows.
- **An active-only export** has no churn in it. When there is no canceled subscription at all the preview asks for an
  export with All statuses.
- A customer who started and left between two month ends never shows (MRR is measured at month ends, as a monthly
  report is). Multi-item subscriptions (one row per item) are refused as duplicates. FX adjustments are not modelled.

### Independent checks

`code/test/subscriptions.vendors.test.ts`: a Paddle report and a Lemon Squeezy export of 15 rows each, worked out month
by month by hand in the test (intervals and frequencies, a trial, scheduled cancellation, pause, cancelled until
`ends_at`, unpaid, a second subscription as expansion, a reactivation, test-mode and usage-based rows), the MRR
roll-forward as a property on 200 random exports per vendor, every refusal, and a round trip into `computeMetrics`.
`code/test/subscriptions.polar.test.ts`: a Polar export of 18 rows written as Polar's exporter writes it, worked out
month by month by hand (Jan 500, Feb 590, Mar 675, Apr 640, May 660, Jun 717: a tax-inclusive yearly price read without
its VAT, seats, "3 months" and "2 weeks", a trial, a scheduled cancellation, a pause at period end, unpaid, a
reactivation, a discount, trialing / trial_ended / incomplete_expired / usage-only rows), the same file in UTC+08:00 with
an end that falls in another month locally, every refusal, a round trip into `computeMetrics`, and the roll-forward
property on 200 random exports (time-zone offsets, microseconds, interval counts, tax-inclusive Amount columns).
`code/test/subscriptions.recurly.test.ts`: a 17-row Recurly Subscriptions v7 export (the workbook's 60 columns) worked
out month by month by hand in the test (canceled until `expires_at`, trial, yearly, quarterly, 10-day interval, paused
at `paused_at`, expired, `auto_renew` FALSE until `expires_at`, add-on expansion, reactivation, pending and free rows),
the interval read from period dates (month-end clamping and a 30-day period), zone abbreviations (PST/PDT/MDT, CST
refused), every refusal, the roll-forward property on 200 random exports, and a round trip into `computeMetrics`.
`code/test/subscriptions.revenuecat.test.ts`: a 28-row Transactions feed (the documented columns) worked out month by
month by hand in the test (renewals at the same instant, an annual `P1Y`, a refunded period, trial then paid,
weekly `P1W`, a Stripe store reusing `store_transaction_id`, and the left-out rows), ISO 8601 durations, every
refusal, a round trip into `computeMetrics`, and the roll-forward property on 200 random exports.
`code/test/stripe.test.ts`: six months of a hand-built export worked out by hand in the test (monthly, yearly, a
trial, cancellations, an upgrade and a downgrade by replacement, a past_due, a reactivation, a trialing, an
incomplete and a canceled-in-trial subscription), Stripe's own $12,500 example, interval normalisation, 12-month NRR
(75% by hand), every refusal, a round trip into `computeMetrics`, and the roll-forward property on 200 random exports.
`backend/test/server.e2e.test.ts`: preview, save, scorecard and investor update over stdio. `infra/web-demo/check.mjs`:
the import in the own-company demo, in a browser.

## What would raise confidence further

- A founder's real cap table and a lawyer's closing pro forma for the same round, compared line by line.
- A real OCF export from Carta, Pulley or another member system, imported and compared with that system's own cap table.
- Reading the primary sources marked "not checked" above, and the original pre-money safe form text.
- Comparing the exit waterfall with a lawyer's or Carta's waterfall for a real cap table with several series.
- Reading the NVCA model certificate of incorporation (not reachable by script on 2026-12-15).
