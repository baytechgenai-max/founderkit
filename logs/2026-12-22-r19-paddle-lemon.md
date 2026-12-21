# 2026-12-22, round 19: SaaS metrics from Paddle and Lemon Squeezy subscriptions exports

Branch `r19/paddle-lemon` from main 90edba6. Founders who bill through a merchant of record can now fill the SaaS
scorecard from their Paddle (Billing) or Lemon Squeezy subscriptions export, on the Stripe MRR engine from round 17.

## What the public docs say (read 2026-12-22)

- **Paddle Billing: documented.** https://developer.paddle.com/build/reports/subscriptions.md lists every column of
  the Subscriptions report (snake_case, "mirror fields in the Paddle API"); https://developer.paddle.com/build/reports.md:
  CSV, UTF-8, comma. Statuses: active, canceled, past_due, paused, trialing. Price: `subscription_last_billed_cycle_amount`,
  "excluding tax and net of discounts", a decimal in the major unit, in `subscription_last_billed_currency_code`; interval
  and frequency in `subscription_billing_interval` / `subscription_billing_frequency` (both empty when the cadence is not
  an exact multiple); dates `subscription_started_at`, `_created_at`, `_trial_ended_at`, `_paused_at`, `_canceled_at`,
  `_ends_at`. The report is the current state only and "includes every subscription ever created" unless filtered.
- **Lemon Squeezy: not documented for subscriptions.** The only CSV export in the docs is orders
  (https://docs.lemonsqueezy.com/help/orders/exporting-orders: USD cents, `total` includes tax). The migration page tells
  merchants to export "customers, orders, and subscriptions" with no layout, and says Lemon Squeezy stopped new sign-ups
  on 16 Nov 2026 and stops processing on 31 Mar 2027. The API objects are documented: statuses on_trial, active, paused,
  past_due, unpaid, cancelled (valid until `ends_at`), expired; invoice `subtotal` / `discount_total` / `tax_inclusive` /
  `currency` in cents; price `renewal_interval_unit` / `renewal_interval_quantity`. So, as for Stripe, the importer
  requires clearly named columns (the API's names) and refuses what it cannot read one way.

## Design: one tool with `source`, `import_stripe` kept as an alias

Chosen: `import_subscriptions { source: stripe | paddle | lemonsqueezy, csv?, month?, coupons?, decimal?, save?, amountIs? }`.
The three sources are the same request (one subscriptions file in) with the same answer (seven scorecard fields, the same
preview and save flow, the same view), and one MRR engine; three tools would triple the tool list the model reads to
choose by a word it can take as an argument, and would drift apart. The options that mean something for one source only
(`amountIs`: Stripe asks whether Amount is per unit) are refused for the others by the reader, with the reason.
`import_stripe` is registered next to it with its old schema and the same handler, so existing callers see the same text
and `structuredContent.stripe` (the preview now also appears under `subscriptions`; with no csv it opens the view with
`open: 'subscriptions', source: 'stripe'`). Annotations: all OVERWRITE (readOnly false, destructive true, idempotent true,
openWorld false), identical to `import_stripe` and `import_financials`; no other tool's annotations changed. 18 -> 19 tools.

Code: `code/src/subscriptions.ts` is the old `stripe.ts` generalised (the months, movements, NRR, plan, description are
unchanged code); `code/src/subscription-profiles.ts` has one `SubscriptionProfile` each (headings, statuses and what they
mean for MRR, cents or main unit, whole cycle or per unit, tax and discount rules, notes); `code/src/stripe.ts` keeps the
Stripe names. Stripe's tests pass unchanged (all 19 in `stripe.test.ts`).

## The rules per source (docs/ACCURACY.md has them in full)

| | Stripe | Paddle | Lemon Squeezy |
|---|---|---|---|
| Counts | active, past_due | active, past_due | active, past_due, cancelled until `ends_at` |
| Left out | trialing, incomplete, paused, free, metered | trialing, never billed, free | on_trial, test mode, usage-based, free |
| Stops | canceled: ended / canceled at; unpaid: period start | canceled: ends / canceled at; paused: paused at | cancelled, expired: ends_at; paused, unpaid: updated_at |
| Amount | main unit; `amountIs` | whole cycle, ex tax, net of discounts | cents, `subtotal` (cycle) or `unit_price` x quantity, before tax |
| Tax | n/a | excluded by the report | totals including tax refused; `tax_inclusive` refused |
| Discount | coupon refused unless `list-price` | already net; warning | `discount_total` refused unless `list-price` |

Differences stated in every preview: Paddle's report shows today's state only (a pause that was resumed, a plan changed
since the last cycle); Lemon Squeezy has no pause or unpaid date, so those stop at `updated_at` (a warning says how many);
a free trial counts from `created_at` unless a `first_paid_at` column is given.

## View and demo

Runway view: `details[data-keep='subscriptions']` "Import from your billing system": a source select (Stripe, Paddle,
Lemon Squeezy, built from one list, option elements), a help line per source set as text, the file chooser, and the two
options that apply (Quantity above 1 shows for Stripe only; Coupons and discounts is hidden for Paddle). Changing the
source clears the preview; the preview is the same DOM-and-textContent renderer (`frontend/src/ui/subscriptions.ts`, no
innerHTML) with the vendor's name. `import_subscriptions` with no csv opens the panel with that source chosen. Web demo,
own-company mode: three buttons (Stripe, Paddle, Lemon Squeezy), each opening the panel with its source; the demo check
imports a fixture for each.

## Tests

- `code/test/subscriptions.vendors.test.ts` (20): a Paddle report and a Lemon Squeezy export, 15 rows each, worked by
  hand month by month in the test (Paddle: Jan 500, Feb 590, Mar 640, Apr 605, May 625, Jun 717; Lemon Squeezy: Jan 500,
  Feb 590, Mar 655, Apr 575, May 595, Jun 570), including quarterly and every-2-weeks intervals, scheduled cancellation,
  pause, cancelled until `ends_at`, unpaid, a reactivation, a second subscription as expansion, test-mode and usage-based
  rows, `unit_price` x quantity, email as customer, `first_paid_at`; the roll-forward property (MRR = previous + new +
  reactivation + expansion - contraction - churned, to the cent, and = the sum of the paying subscriptions) on 200
  random exports per vendor; the refusals (wrong layout, tax-including totals, cents written as decimals, tax-inclusive
  invoices, discounts, `amountIs`, several currencies, workspace currency, unknown status, negative amount, empty
  interval, missing end dates, duplicates, bad dates); round trips into `computeMetrics`.
- `backend/test/server.e2e.test.ts` (+4): Paddle preview then save, Lemon Squeezy preview then save with the scorecard's
  growth and churn, refusals change nothing, no csv opens the view with the source, `import_stripe` and
  `import_subscriptions` with `stripe` answer the same. Tool count 18 -> 19 in server / http / extremes tests, the
  annotation table, the read-only test and the extremes sweep.
- `frontend/test/subscriptions.preview.test.ts` (5): the three previews, the menu, the escaping test.
- All runs with HOME, XDG_* , APPDATA and FOUNDERKIT_HOME under ~/.cache/vibe-r19; the real ~/.founderkit is never read.

## Gates

Run by the lead in a scratch copy, through the heavy-work queue:

- `npm run verify`: typecheck clean; 65 test files, 958 pass, 1 skip; build and demo build clean. A first run had one `setup.test.ts` subprocess test killed by its timeout while the job was paused for machine load; the file alone then passed 103 of 103 in 8.7 s.
- `npm run check:app`: 74 passed, 0 warnings, 0 failed (--strict); 15 of 19 tools called, 4 are app-only.
- `npm run demo:check`: 69 of 69 checks pass, no page errors, including the Paddle import panel preview and save.
