# 2026-12-24, round 35: month-by-month runway table (`runway_table`)

Branch `r35/fk-runway-table` (worktree `.claude/worktrees/r35-fk-runway-table`) from `main` `b62579c`.

## What was asked

Add a read-only MCP tool `runway_table` taking the same plan fields as `runway_simulator` (optional, omitted fields
keep the saved values; save never written) and optional `months` (how many months to show, default 12, max the
horizon): for each month 1..N its number, label (`YYYY-MM`), starting cash, revenue, payroll (including hires), opex,
one-offs, raises, net burn and ending cash; plus the totals row and the month the cash runs out (if any). Use the same
simulation as the simulator (reuse its per-month series). Text: a compact aligned table (first N months) plus the
summary lines; `structuredContent`: `{ months: [{ month, label, startCash, revenue, costs, netBurn, endCash }],
cashOutMonth, runwayMonths }`. Keep tool counts in sync (server.e2e / http counts, read-only annotation). Tests:
hand-checked first months of the sample plan (cash decreases by net burn), a hire month changes payroll from that
month, `months`, cash-out month, validation. Docs + log.

## What landed

### Core (`code/src/runway.ts`, re-exported from `@founderkit/core`)

- `simulateRunway` already returned a per-month series (`months`: revenue, grossProfit, payroll, opex, oneOffs, raised,
  netBurn, cashEnd), so its output is unchanged. New `runwayTable(raw, { months? })` wraps it (no separate math):
  - `simulation`: the `RunwayResult` from `simulateRunway` (status, runwayMonths, cashOutMonth, insights).
  - `months`: the first `shownMonths` rows as `RunwayTableRow` = the simulator's month plus `startCash` (month 1:
    `r2(input.cash)` including option exercise cash; month m: month m-1's `cashEnd`).
  - `shownMonths`: `months` (default 12) clamped to `1..horizonMonths`.
  - `totals`: one `RunwayTableTotals` row over the whole horizon — `startCash` (the plan's cash), summed `revenue`,
    `grossProfit`, `payroll`, `opex`, `oneOffs`, `raised` (`totalRaised`), `netBurn` = `cash + totalRaised - endCash`
    (exact to the cent, like `compareRunwayPlans`'s `totalBurn`, since summing rounded monthly net burns drifts by a
    cent on growing plans) and `endCash`.
- Types `RunwayTableRow`, `RunwayTableTotals`, `RunwayTableResult`.

### Schema and tool (`backend/src/tools/schemas.ts`, `backend/src/tools/runway.ts`)

- `runwayTableSchema = modelInput({ ...runwayShape, months })`: every runway simulator field optional, plus `months`
  (integer 1..120, default 12, capped at the horizon); unknown fields refused naming the valid fields (`save`
  included, as on the other read-only tools); bad values name the field.
- Read-only tool `runway_table` (`READ_ONLY`, `_meta.ui` the runway view, no view change): uses `whatIfBase()` like
  `compare_runway_plans` (so on the bundled sample, omitted fields start blank — no sample numbers leak into a
  what-if), merges the given fields over `draft.runway` (omitted fields keep the saved values; `hires`, `raises` and
  `oneOffs` replace the saved lists), and returns `payload('runway', saved, report.lines.join('\n'), { months,
  cashOutMonth, runwayMonths })`. Nothing is written.

### Text (`backend/src/summaries.ts`)

- Extracted `runwayPlanFromPatch(ws, patch, month, asOf)` (saved plan + patch, `startMonth` = current month, company
  currency, option exercise cash via `runwayWithOptionCash`); `runwayCompareReport` now uses it (unchanged output).
- `runwayTableReport(ws, patch, { months?, month?, asOf? })` → `{ months, cashOutMonth, runwayMonths, lines }`:
  - structured `months` rows: `{ month, label, startCash, revenue, costs, netBurn, endCash }`, where `costs` =
    payroll + opex + one-offs + cost of revenue (`revenue - grossProfit`), so `costs - revenue = netBurn` to the cent.
  - heading `Runway table (USD; planning model, month 1 = 2026-12):`; an aligned table with columns `Month`, `Label`,
    `Start cash`, `Revenue`, `Payroll`, `Opex`, `One-offs`, `Raised`, `Net burn`, `End cash` for the first N months
    and a `Total` row over the whole horizon (money formatted with `fmtMoney`, as in the other tables).
  - summary lines: `Runway: 13.3 months, default dead. Cash $1.45M, net burn $111K/month.`; `- Cash runs out in month 14
    (2028-01).` when it does; the simulator's insights; `- Gross margin 82%: cost of revenue (revenue less gross profit)
    is in net burn, not in the payroll, opex and one-off columns.` when gross margin is below 100%; `- Showing months
    1-12 of the 36-month horizon; the Total row covers all 36 months (pass months to see more).` when the horizon is
    longer than the months shown; `- months 50 is more than the 24-month horizon; showing all 24 months.` when clamped.
  - `not-started` (no numbers): `Runway table: not set up yet.` and the insight, no table; structured months are zero
    rows.

### Docs

- `README.md` (feature table runway row, things to say, tools table row, runway limits), `STATUS.md` (top line),
  `CHANGELOG.md`, `docs/ACCURACY.md` (last reviewed, monthly-table formula row, independent checks, test list),
  `docs/LAUNCH.md` (30 tools: 26 for the model, 4 view-only — also catching up from 28), `infra/app-check.calls.json`
  (an entry for the new model-facing UI tool).

## Tests

- `code/test/runway-table.test.ts` (19, hand-computed on the sample plan and the base plan):
  - Sample plan (`cash 1,450,000`, revenue 42,000 growing 9%, 82% margin, payroll 118,000, opex 27,000 growing 1%,
    hires month 3 $16K and month 5 $13K, one-off month 2 $18K, 36 months from 2026-12):
    - month 1: start 1,450,000, revenue 42,000, gross profit 34,440, payroll 118,000, opex 27,000, one-offs 0,
      raised 0, net burn 110,560, end 1,339,440.
    - month 2: revenue 45,780, gross profit 37,539.60, opex 27,270, one-off 18,000, net burn 125,730.40, end
      1,213,709.60.
    - month 3: payroll 134,000, revenue 49,900.20, gross profit 40,918.16, opex 27,542.70, net burn 120,624.54, end
      1,093,085.06.
    - month 4 payroll 134,000; month 5 payroll 147,000 and stays there.
    - every month starts with the month before's ending cash and ends at start + raised - net burn (within a cent);
      net burn = payroll + opex + one-offs - gross profit.
    - cash out in month 14 (2028-01), runway 13.31 months, month 13 ends above zero and month 14 below; the
      simulation equals `simulateRunway`.
    - totals over the whole 36 months: revenue 9,917,238.34, gross profit 8,132,135.46, payroll 5,208,000, opex
      1,163,075.70, one-offs 18,000, raised 0, net burn -1,743,059.73, end 3,193,059.73 (the plan makes cash later).
  - `months`: default 12, horizon 5 gives 5, first N, 100 capped at the horizon, at least 1.
  - Base plan ($600K at $60K/month): $540K after month 1, $0 after month 10, -$60K after month 11, out in month 11,
    10.0 months, total burn 1,440,000, end -840,000; a $10K hire from month 3 changes payroll from month 3 (50K ->
    60K), 8.86 months, out in month 9; a $300K raise in month 6 (15.0 months, out in month 16, total burn unchanged);
    a one-off; option exercise cash ($10K: start 1,040,000, 10.4 months); negative net burn (profitable plan);
    labels without a start month; blank plan; input not mutated.
- `backend/test/runway-table.test.ts` (18): schema (accepts every simulator field plus `months` 1..120; `months` 0 /
  121 / 1.5 / '12' / null refused naming the field; bad plan values name the field; `save` and other unknown fields
  refused with the valid field list; JSON schema descriptions and bounds); report text on the sample (heading, aligned
  header, rows 1, 2, 3 and 5, 12 rows, totals row, runway line, cash-out line, insights, gross margin note, showing
  note); structured months (month 1 `{ costs: 152,560, netBurn: 110,560, endCash: 1,339,440 }`, month 2
  `{ costs: 171,510.4, netBurn: 125,730.4, endCash: 1,213,709.6 }`, costs - revenue = netBurn); months 3 and 50;
  omitted fields keep saved values and a hire override replaces saved hires; base plan; raise; option exercise cash;
  not-started; EUR currency; profitable plan.
- `backend/test/server.e2e.test.ts` (+3; tool list 30 with `runway_table: [true, false, true]`): untouched sample
  partial plan starts blank and full sample plan gives the hand-checked months (file byte for byte the same); saved
  values kept, `months` and a hire override, nothing saved; bad plan values / months / unknown fields / `save` refused.
- Updated: `backend/test/http.e2e.test.ts` (30), `backend/test/readonly.test.ts` (the new read-only tool, called with
  `months: 6` and a hire), `infra/app-check.calls.json`.

## Gates

Run in `~/.cache/vibe-r13/r35-fk-runway-table` (a copy of the worktree with `node_modules` copied from the round 34
cache copy), via `sh ~/.cache/vibe-r13/heavy.sh founder npm run verify`.

- `npm run verify`: exit 0. Typecheck clean (code, backend, frontend); **127 files, 1749 passed, 1 skipped (1750)**
  (37 new focused tests + 3 e2e added; the rest existing, all green); frontend and backend builds ok; `demo:build` ok.
- Targeted on the branch before the full run: `code/test/runway-table.test.ts` + `backend/test/runway-table.test.ts`
  (37 passed), `backend/test/readonly.test.ts` + `backend/test/app-check-calls.test.ts` +
  `backend/test/http.e2e.test.ts` (19 passed), `backend/test/server.e2e.test.ts` (142 passed, 3 new).
- `npm run demo:check` was not re-run: the tool is read-only and no view changed (as round 33).
- Not merged or pushed.

## Not done / left

- `runway_table` has no `save` field: like the other read-only tools, passing `save` is refused as an unknown field.
  Nothing is saved.
- Like `compare_runway_plans`, it uses `whatIfBase()`: on the bundled sample, omitted fields start blank (a partial
  plan on a fresh install does not pick up the sample's hires, one-offs or opex growth). On a saved workspace, omitted
  fields keep the saved values.
- The text table shows compact money (`fmtMoney`, e.g. `$1.34M`, `$45.8K`), like the other tables; the structured
  months and the core rows keep the cent-level numbers.
- The totals row covers the whole horizon, not only the months shown; the text says so when the horizon is longer.
- No frontend change; the tool opens the existing Runway view through `_meta.ui`.
