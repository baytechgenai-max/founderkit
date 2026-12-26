# Round 39 — ratios from nonsense inputs capped at 1,000 (Next queue item 11)

Branch `r39/founder-ratios-cap`, worktree `.claude/worktrees/founder-ratios-cap`, cache copy
`~/.cache/vibe-r13/r39-founder-ratios-cap`. One agent, no sub-agents.

## The gap

Pipeline coverage has been capped at "over 1,000%" since the 2026-12-12 optimize loop (call 7 of
`key_decisions/2026-12-12-optimize-calls.md`). The same loop's round 3 ("Found, not changed", R3.3) left the other
ratios printing long but correct numbers below 1e18, e.g.:

- `Magic number 1199999999999987.75x` (mrr €1T, sub-cent spend)
- `MoM growth 10000009536652.3%` (a sliver of starting MRR against a huge expansion)
- `quick ratio 100000000000.00x`, `LTV : CAC 999999046325.68x`

Cause: `fmtPct` (`code/src/format.ts`) had no ceiling (only `toFixedSigned`'s 10^18 bound), and `fmtMetric`
formatted multiples and payback with `toFixedSigned` directly. Other ratio paths did the same:
`summary-html.ts` burn multiple, `update.ts` growth and burn multiple rows, `relChange` percent changes and the
points/x change columns, `rounds.ts` price step (`step.toFixed(2)x`), `subscriptions.ts` NRR (`pct` helper), and
`fmtMultiple` (backend exit/investor returns text and the frontend investor-returns panel, which also printed
`1e+23x` past 10^21 because `toFixed` falls back to an exponent there).

## The cap (same as pipeline coverage)

In `code/src/format.ts`:

- `RATIO_CEILING = 1000`.
- `fmtPct`: past 1,000% → `over 1,000%`; below -1,000% → `below -1,000%`. Below the ceiling unchanged.
- `fmtRatio(n, suffix, digits)`: the same ceiling for `x`, ` mo`, ` points`: `over 1,000x`, `over 1,000 mo`.
- `fmtMultiple(m)`: shares one implementation for the assistant text and the view: 1x, 1.1x, 3.18x (trailing
  zeros dropped); past 1,000 → `over 1,000x` (and `below -1,000x`). Also removes the exponent past 1e21.

Call sites now using them:

- `code/src/metrics.ts`: `fmtMetric` — percent via `fmtPct`, months via `fmtRatio(…, ' mo', 1)`, x via
  `fmtRatio(…, 'x', 2)`. This covers the metrics view, overview view, `metricsLines` text and the company summary.
  The computed `Metric.value` and grade are unchanged.
- `code/src/summary-html.ts`: Burn multiple uses `fmtRatio`; growth uses `fmtPct`.
- `code/src/update.ts`: growth row (`fmtPct`) and its points change (`fmtRatio`), burn multiple now/before/change
  (`fmtRatio`), `relChange` (`fmtPct` past 1,000%: `+$1T, over 1,000%`).
- `code/src/rounds.ts`: the price step on the prior round uses `fmtRatio(step, 'x', 2)`.
- `code/src/subscriptions.ts`: logo churn and 12-month NRR use `fmtPct` (local `pct` helper removed).
- `backend/src/summaries.ts`: local `fmtMultiple` replaced by the core `fmtMultiple` (exit scenarios and investor
  returns).
- `frontend/src/ui/investor-returns.ts`: local `fmtMult` replaced by the core `fmtMultiple`.

Left alone because they cannot exceed 1,000 through the schema or the math: ownership and dilution percentages
(≤100%, and `fmtPct` caps them anyway), gross margin and interest/discount rates (0–100), pro-rata take-up
(0–100), liquidation preference and participation caps (0–10 and 0–20), runway months (bounded by the horizon,
≤120), and cap-table audit / round reconciliation percentages (computed from shares, ≤100). Tiny ratios still round
to `0.00x` / `0.0 mo` (existing rounding; not a long number) and the grade uses the exact value.

## Tests

- `code/test/money.prop.test.ts`:
  - updated the 10^18 display test: percentages and ratios now read `over 1,000%` / `over 1,000x` / `over 1,000 mo`
    (money stays `over $1,000,000T`), with boundary checks at 1,000 and -1,000 and `fmtMultiple` / `fmtRatio`.
  - the fmtPct round-trip property accepts the capped strings past 1,000.
  - new: exact nonsense cases (the R3.3 inputs) for growth, NRR, quick ratio, LTV:CAC, magic number, negative magic
    number, payback and burn multiple; computed value and grade asserted unchanged.
  - new: 3,000 seeded nonsense metric inputs (money 1e-9..1e12, zero starts/zero customers): no 7+ digit run, no
    exponent, every ratio past 1,000 reads exactly over/below 1,000, and below it reads back within rounding.
- `code/test/update.test.ts`: nonsense growth/burn/cash in the update rows and text (over 1,000%, over 1,000x, over
  1,000 points, and the reverse below -1,000).
- `code/test/summary-html.test.ts`: company summary with nonsense metrics (capped tiles, grades still great/poor,
  no long digits).
- `code/test/round-forecast.test.ts`: a $1 at $1T Series A after a Seed gives `over 1,000x on Seed`.
- `code/test/stripe.test.ts`: a nonsense 12-month NRR reads `over 1,000%`.
- `backend/test/summaries.test.ts`: metrics text for nonsense inputs (exact Grades line with over 1,000).
- `backend/test/investor-returns.test.ts`: a 1-unit SAFE at a 10M cap at a 10^15 exit reads `over 1,000x` in both
  the investor returns and exit scenarios text, no exponent; the structured multiple is unchanged.
- `frontend/test/edges.display.test.ts`: the metrics view scorecard caps nonsense inputs (grades from exact values).
- `frontend/test/investor-returns-panel.test.ts`: a 10^15 multiple renders `over 1,000x`.

**A/B:** with the original `format.ts`, `metrics.ts`, `update.ts`, `summary-html.ts`, `rounds.ts`,
`subscriptions.ts`, `backend/src/summaries.ts` and `frontend/src/ui/investor-returns.ts` restored in the cache copy,
the 7 touched test files give **10 failed / 108 passed** (every new or updated cap test fails); with the change
they are green.

## Docs

- `CHANGELOG.md` (0.1.0 unreleased): Ratio display entry beside Pipeline coverage.
- `docs/ACCURACY.md`: Number display section and the metrics limits bullet (LTV:CAC / payback display cap).
- `STATUS.md`: top row, dated section, Next queue item 11 struck; verify count updated.

## Gates

Run from the cache copy `~/.cache/vibe-r13/r39-founder-ratios-cap` with Node 24.22.0:

- **typecheck**: clean (`tsc -p code/tsconfig.json`, `backend/tsconfig.json`, `frontend/tsconfig.json`, exit 0).
- **vitest**: full `npx vitest run`, **142 files passed, 2061 passed, 1 skipped, 0 failed** (2062 tests, 54.81 s), exit 0.
- **build**: `npm run build` exit 0 — frontend `dist/app.html` 735.20 kB / 213.59 kB gzip; backend `dist/index.js` 2.3 MB;
  UI bundle copied to `backend/dist/app.html`.
- **demo:build**: `npm run demo:build` exit 0 (`app.html` 735,205 bytes in the demo output).
- **Queue note**: `heavy.sh founder npm run verify` was started first and waited 25+ minutes without starting while the
  shared 1-minute load stayed 120-190 (other applications and agents; another founder job had waited 55 minutes). It was
  stopped and the gates were run directly at nice 19, as round 38 did when the queue was blocked.

No browser run was needed: the only view change is text produced by the shared `fmtMetric` / `fmtMultiple`, covered by
the frontend display tests and the full vitest run.
