# 2026-12-17: import from the Open Cap Table Format (agent r3-founder)

Branch `hexagon3/ocf-import` (from main a601eaa). Brief: `.lead/HEXAGON.md` plus the task "import a real cap table in
one step, from OCF". Record: `key_decisions/2026-12-17-ocf-import.md`. Mapping, checks and limits: `docs/ACCURACY.md`.

## Sources

- `gh api repos/Open-Cap-Table-Coalition/Open-Cap-Format-OCF`: 198 stars, latest release v1.2.1 (2026-12-13), tag
  commit `44e46814da79e48708961b9fa1a019d68038a95b`. Tarball from codeload into `/tmp`, read as data only.
  Licence (LICENSE.md): JSON schemas may be copied unchanged with a `$comment` (each file already carries it); sample
  OCF JSON and code are Apache 2.0.
- `Open-Cap-Table-Coalition/OCF-Tools` at `ac2dfef726e386b08ea62ed08046ebc364633741` (same licence): the rules for
  how records fit together (same-day order, balance securities, pool counting) and two sample packages.
- Finding: the spec's own `samples/` folder is one record of every type, not a company (ids point at stakeholders and
  securities that do not exist, security ids repeat). The coherent packages are the two tutorials and OCF-Tools'
  `acme_holdings_limited`. Both tutorials and Acme record exercises whose resulting securities are not in the package.

## Work

1. `code/src/ocf.ts`: replay of the transaction log in exact decimals (BigInt scaled by 10^10), issuances first, then
   every other transaction by date; checks that balances, transfers, reissues (splits) and consolidations add up;
   mapping to holders (preferred terms from the class), options + RSUs, plan pools (OCF-Tools' rule), SAFEs.
   Three lists: errors (refuse), excluded (not modelled, or check by hand), notes (assumptions).
2. `code/src/zip.ts`: a dependency-free `.ocf.zip` reader (DecompressionStream, CRC-32, size limits).
3. `fk_import_holders` takes `ocf`; server re-runs the importer, refuses another currency or a stale cap table, keeps a
   modelled round, renames a still-default company after the issuer.
4. View: "Import a whole cap table (Open Cap Table Format)" in the cap table editors; preview (classes table, not
   imported, check by hand, assumptions), then "Replace cap table".
5. Tests: `code/test/ocf.test.ts` (61), a draft-07 validator over the vendored schemas (`code/test/ocf/schema.ts`),
   `frontend/test/ocf.preview.test.ts` (6), two stdio e2e tests, sync test lines, two web demo checks.

## Checks

- The schema validator passes all 13 official sample files (as OCF's CI does), the tutorials (except their
  placeholder manifest version), both FounderKit packages and 12 generated round-trip packages; it reports where
  Acme (written for 1.1.1-alpha) differs from 1.2.1.
- Expectations are written by hand from the records (ledgers in the test comments); none comes from running the
  importer.
- `npm run verify` from a `/tmp` copy: green, 581 tests / 44 files (+69 from 512); view 390.65 kB / 112.68 kB gzip
  (+36.8 kB / +12.6 kB). Under load averages of 100 to 580, two older display tests
  (`rounds.display`, `waterfall.review.agreement`, 5 s default timeout) timed out in two of four runs; they time out
  the same way on main a601eaa at that load (6.4 s and 8.6 s measured), and passed in the green runs.
- Web demo check (`infra/web-demo/check.mjs`, headless Chrome): 22/22, including the official tutorial `.ocf.zip`
  through the view's file picker, preview, then Replace. Screenshots of the preview and the result looked at.

## Not done

- No real export from Carta, Pulley or another member system was available. The importer refuses or notes what it
  does not read rather than guessing, but exporters' habits are untested.
- OCF cannot express uncapped participation; option split adjustments, vesting and MFN are not modelled.
- Nothing deployed; the public demo needs a redeploy from this branch to show the import.
