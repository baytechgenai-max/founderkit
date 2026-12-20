# 2026-12-20, round 10: the import button's race, and the rounded gross margin

A stranger's QA of the live demo (`?mode=own`) found two problems (branch `r10/founder`).

## 1. "Import from QuickBooks, Xero or a CSV" did nothing early, and later did half the job

- Clicked about 0.45 s after load (3 of 3, at 390 and 1280 px) it did nothing: the page's buttons are on screen
  before the view has loaded, and a tool result sent then was lost or replaced by the first dashboard.
- Clicked about 1.4 s after load it opened the Runway tab, but the import section stayed closed, the focus stayed on
  the page, and at 390 px the section's heading sat at y=1361, below a 900 px screen. The button's `data-import`
  was never read: it opened Runway like the "Cash, revenue and monthly costs" button.

Fixed:

- **A click before the view is ready is held, said, and done once it is ready.** A small first script in
  `index.html` holds a click on any button that drives the view or the page's state (`HELD` in
  `infra/web-demo/build.mjs`: the own-company steps, Save, Export, Delete, the "Try asking" questions, Reset and the
  two mode buttons) until `body[data-ready]`. The button shows "(opening...)" and `aria-busy`; a status at the top of
  the screen says "Loading the view. What you chose opens as soon as it is ready." `host.js` does the held click
  right after the first dashboard, so the dashboard cannot undo it.
- **`import_financials` with no files opens the import panel.** It used to be an error ("Nothing to import"). Now it
  changes nothing and returns the Runway view with `open: 'financials'`; the text tells the model the founder can
  choose the files there. This is also the right move for an assistant in a chat, which often cannot read files on
  the founder's computer. The demo's import button calls it.
- **The view opens the panel, scrolls it into sight and focuses its file input.** A result with `open` opens that
  `details[data-keep]` panel, scrolls it to the top (again after each resize of the frame for 1.5 s: the host resizes
  the frame to the new height after the render, and a frame that was shorter lost its own scroll with that), and
  focuses `#fin-file` when the frame has the focus (or as soon as it gets it, within 1.5 s: the host's focus reaches
  the frame's process just after the result can). The host focuses the frame before the call; the view never pulls
  the focus out of a chat box it was not given.

## 2. The gross margin field showed 90.06060606060606

`financialsPlan` stored (revenue - cost of sales) / revenue x 100 unrounded. It is now kept to two decimals. To keep
the import's promise (this month's burn is costs minus revenue, to the cent), the cost of sales the rounded margin
implies goes into the other costs: on the Xero fixture 89.01% implies 3,121.16 instead of 3,120.00, so other
costs are 34,514.24 instead of 34,515.40, and the burn is still the report's net loss, 9,235.40 (runway 24.28 months,
unchanged). The preview's "why" says so when the two differ. User-typed percentages are not rounded.

## Tests that fail on the old code

- `code/test/financials.test.ts`: the 90.06% case (33,000 revenue, 3,280 cost of sales: other costs 39,999.80, burn
  10,280.00, runway 29.18 months from 300,000) and the Xero fixture's 89.01% / 34,514.24 (burn 9,235.40 and runway
  24.28 as before).
- `backend/test/server.e2e.test.ts`: `import_financials` with no files opens the panel and changes nothing.
- `infra/web-demo/check.mjs`: the import button clicked at 0.4 s (app.html held back 2 s so the click lands before the
  view is ready on any machine) at 1280 px, and at 1.4 s at 390 px: the section open and its heading on screen, and (at 1.4 s) the
  focus on its file input; and the 90.06% margin imported through the view, stored and shown as 90.06.

## Gates

- `npm run verify` (nice 19): 748/748 tests, 55 files; view 493.23 kB / 143.69 kB gzip.
- `npm run demo:check` on the new build: 64/64. On the old build (main, 9317b0c) with the new check: 61/64, the three
  new cases fail (0.4 s: nothing held, the view still on Overview; 1.4 s at 390 px: section closed, heading at y=1361,
  focus on the page; the margin stored and shown in the field as 90.0606...).
- The round 9 step "the import panel opens" now reports instead of throwing: on main it threw twice in a row on this
  loaded machine (the summary click did not open the panel), which hid every check after it.

## Not asserted

The held click (0.4 s) is done by the page after the view is ready, outside the visitor's click. The page hands the
focus to the view's frame and, run alone (a probe with one page, also with a second browser open), the file input
was focused every time (4 of 4). Inside the full demo check the frame never received the focus after a click done
that way (3 of 3, also in a separate browser), so that case asserts the section opens in sight with the page's focus
on the frame, and reports the frame's focus without requiring it. The direct click (1.4 s) asserts the focus.
