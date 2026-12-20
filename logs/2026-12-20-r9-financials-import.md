# 2026-12-20, round 9: monthly numbers from the accounting export

An independent auditor named the most valuable next step: founders in own-company mode (the browser demo with
`?mode=own`, or an install) retype cash, revenue and costs every month. They can now import them from their
accounting tool's export instead (branch `r9/founder-csv`).

## What landed

- **Core** `code/src/financials.ts` (`readFinancials`, `readFinancialsCsv`, `financialsPlan`,
  `describeFinancialsPlan`, `readMonth`): reads a QuickBooks Online Profit and Loss and Balance Sheet CSV, a Xero
  Profit and Loss and Balance Sheet CSV, and a month-by-row CSV (month, cash, revenue, costs, MRR); merges a P&L
  with its Balance Sheet by month; picks the latest month with revenue and costs (or the one asked for); maps it onto
  the runway (cash, revenue, costs) and MRR. The amounts go through the cap table import's tokenizer and number
  rules, now shared from `code/src/csv.ts` (`readCsvRows`, `parseAmount`, `decimalEvidence`): thousands groups,
  decimal commas (the file's decimal mark is read from its unambiguous amounts, or chosen), parentheses and minus
  signs, currency signs and codes. Layout sources, mapping, refusals and flags: `docs/ACCURACY.md`, "Import monthly
  financials from an accounting export".
- **Mapping that keeps the burn exact.** The runway's burn is payroll + other costs - revenue x gross margin, and an
  accounting export has one cost figure that already includes salaries. So payroll is set to 0 (said, with the
  reason), the cost of sales becomes the gross margin, and the expenses become "other monthly costs": this month's
  burn is exactly costs minus revenue. Other income and other expenses are listed as not imported, with amounts.
- **Never guesses.** Refused with the line and the fix: an amount that reads two ways ("1.234" with nothing else
  showing the decimal mark), mixed decimal marks, a report that is one total over a year, two columns for a month,
  a date that reads as two months, a P&L whose totals do not add up to its net income, two files that disagree, negative
  revenue or costs. Flagged: depreciation in the expenses (not cash), the month in progress, a future month, cash
  missing for the month used.
- **Tool** `import_financials` (16th tool, 12th for the model, OVERWRITE annotations): previews by default (each change
  before and after, what is left out and why), `save: true` saves; `decimal` and `month` options.
- **View**: Runway has "Import from your accounting tool (QuickBooks, Xero or a CSV)", built like the cap table's
  CSV and OCF imports: choose files, a decimal-mark choice, a preview table (now / after import / why), "Save these
  numbers" or Cancel. Saving goes through `import_financials`, so the server reads the files again.
- **Demo**: the own-company steps say "Or import them" with a button to Runway; `demo:check` imports the QuickBooks
  fixtures in own-company mode (a year total refused first, preview, save, localStorage, runway 21.6 months).
- **Fixtures** `code/test/fixtures/financials/`: synthetic files in each vendor's shape, fictional companies.

## Research limits

No web search was available. Layouts come from Xero's published OpenAPI examples (XeroAPI/Xero-OpenAPI,
`xero_accounting.yaml`: Balance Sheet "Bank" / "Total Bank" with month-end date headings, P&L month headings like
"Jan-20", "Gross Profit", "Net Profit") and from QuickBooks Online's documented report rows (Intuit report API:
"Total Income", "Total Cost of Goods Sold", "Total Expenses", "Net Operating Income", "Net Income", "Total Bank
Accounts") with the CSV export framing as QuickBooks writes it (title rows, "Distribution account" header, "Total"
column, "Accrual Basis" footer). Not compared with a real founder's export; QuickBooks Desktop, FreshBooks, Wave and
Sage are not covered.

## Gates

`npm run verify` 746/746 (55 files, Node 24.22), `demo:check` 61/61, browser-check 45/45, view-e2e 14/14. The 25 new tests in `code/test/financials.test.ts` and `backend/test/server.e2e.test.ts`, and `frontend/test/financials.preview.test.ts`, fail on main. In the first demo check run the summary was clicked while the Runway view was still re-rendering and the panel came back closed; the check now waits for the view to settle (and asserts the panel stays open through the preview).
