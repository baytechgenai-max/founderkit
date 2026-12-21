# 2026-12-21, round 17: SaaS metrics from a Stripe subscriptions export

Branch `r17/stripe-import` from main 8f9a0e1. The SaaS scorecard (MRR, growth, churn, NRR, ARPA, ...) needed the
founder to type its numbers; most SaaS founders bill through Stripe. Now a Stripe Dashboard Subscriptions CSV export
fills them.

## The column layout

Stripe's public docs name the Dashboard export but do not publish its columns (read 2026-12-21:
docs.stripe.com/billing/subscriptions/analytics.md, overview.md, import-subscriptions-toolkit.md, which is the
migration *import* template, a different layout; llms.txt has no export page). So, as the brief allowed, the
importer is built around clearly named required columns matched by heading, in any order, "(UTC)" suffix optional:
`id`, `Customer ID`, `Status`, `Amount`, `Interval`, `Created (UTC)` or `Start (UTC)`; optional `Quantity`,
`Interval Count`, `Currency`, `Trial End (UTC)`, `Canceled At (UTC)`, `Ended At (UTC)`, `Current Period Start (UTC)`,
`Coupon`, `Usage Type`. A file without one is refused with the list and where to export it. The MRR rules are cited
from Stripe's analytics page in `code/src/stripe.ts` and docs/ACCURACY.md.

## Design: a tool of its own, `import_stripe`

Not `import_financials` with `source: "stripe"`: different input (one subscriptions export plus `amountIs` and
`coupons`, which mean nothing for a P&L), different result (seven scorecard fields from a history, not one month of a
report). One schema for both would carry options valid for one source only. Same annotations as `import_financials`
(OVERWRITE: readOnly false, destructive true, idempotent true, openWorld false); no other tool's annotations changed.
Same flow: no `csv` opens the Runway view at its "Import from Stripe" panel; without `save` a preview; `save: true`
writes the metrics (view `metrics`).

## The rules (docs/ACCURACY.md, "SaaS metrics from a Stripe subscriptions export")

- MRR = active + past_due, Amount x Quantity normalised to a month (year / 12, week x 52 / 12, day x 365 / 12,
  / interval count), cents per subscription, so sums are exact. UTC months measured at each month's end.
- Excluded and listed: trialing, incomplete, incomplete_expired, paused, free, metered, ended-before-paying.
- canceled stops at Ended At (else Canceled At; neither: refused); unpaid stops at Current Period Start (stated).
- Movements per customer between month ends: new, reactivation, expansion, contraction, churn. New MRR saved =
  new + reactivation (the scorecard has no reactivation field); new customers = first-time only.
- 12-month NRR: the cohort paying 12 months earlier, MRR now / then. Shown, not saved (the scorecard's NRR field is
  the month's rate annualised).
- Refused: several currencies, a currency other than the workspace's, quantities above 1 without `amountIs`, coupons
  without `coupons: "list-price"` (the export does not show the discount), duplicates, unknown statuses, unreadable
  dates / amounts / intervals.
- Limit stated in every preview: prices changed in place on the same subscription carry today's price back in time.

## View and demo

Runway view: `details[data-keep='stripe']` right after the accounting import: file input, two selects (Amount per
unit or total; coupons refuse or list price), and a preview built with createElement / textContent
(`frontend/src/ui/stripe.ts`, no innerHTML; the model is pure and tested, the renderer tested on a fake document with
a hostile subscription id). Metrics view: one line pointing to it. Web demo own-company mode: "Import from Stripe"
button (import_stripe with no csv) next to the accounting import; demo check imports the fixtures.

## Tests

- `code/test/stripe.test.ts` (19): six months worked by hand (monthly, yearly, trial, cancel, upgrade and downgrade by
  replacement, past_due, reactivation, trialing, incomplete, canceled in trial), Stripe's $12,500 example, interval
  normalisation, NRR 75% by hand, refusals (multi-currency, workspace currency, quantity, coupon, missing / cents
  columns, bad rows, decimal comma, no paying subs, months out of range), dates, round trip into computeMetrics, and
  the roll-forward property (MRR = previous + new + reactivation + expansion - contraction - churn, and = the direct sum
  of paying subscriptions, to the cent) on 200 seeded random exports.
- `backend/test/server.e2e.test.ts` (+4): preview, save, scorecard growth 35.7% and the investor update's MRR, refusals
  change nothing, no csv opens the panel, workspace currency mismatch. Tool count 17 -> 18 in server / http / extremes
  tests; annotation table; extremes sweep and read-only test call import_stripe.
- `frontend/test/stripe.preview.test.ts` (4).
- All runs with HOME, XDG_*, APPDATA and FOUNDERKIT_HOME under ~/.cache/vibe-r14/r17-stripe; worktree copied to
  ~/.cache/vibe-r17/stripe-import for `npm ci`.

## Gates

- `npm run verify`: typecheck, 922 passing and 1 skipped in 64 files (baseline 896), build, demo build.
- `npm run check:app` (strict, --render): 70 passed, 0 warnings, 0 failed; 14 of 18 tools called (4 app-only),
  including import_stripe with an inline export (preview), and the view drew its result.
- `node infra/web-demo/check.mjs` (18:43, load 37, no other headless Chrome): 67 of 67 checks pass, including the new
  own-company Stripe import (refused multi-currency file with no save button; preview with MRR $610.00 and 7
  customers; saved into the workspace's metrics).
