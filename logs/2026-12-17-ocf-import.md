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

## Audit fixes (lead's request, same branch)

1. **Sample-merge hazard.** `cap_table_modeler`, `runway_simulator` and `saas_metrics_scorecard` with `save: false`
   cloned the saved workspace; on the untouched sample that filled every field the call did not give from the sample
   (holders given, options not: the sample's 600,000 options showed up). Now the what-if base is what a save would
   start from (`withoutSample` in `backend/src/server.ts`, shared with `fromModel`) and the note says the sample's
   numbers are not used. Three stdio tests; two failed on the old code. The web demo seeds its visitor copy as
   `isSample: false`, so its canned what-ifs still explore Lumen Labs (new demo check "a first visitor's what-if").
2. **mcp-app-check** (`node <TripCanvas>/scripts/app-check.mjs --render -- node backend/dist/index.js`, from the /tmp
   copy with a throwaway `FOUNDERKIT_HOME`). Before: 36 passed, 3 warnings. After: 38 passed, 1 warning.
   - `upsert_investor.lastContact` / `nextStepBy` (and the view's `fk_save_investor`) get `.max(10)`; a stdio test
     walks every tool's input schema and fails on any string or list without a bound (it failed on the old code with
     those four paths).
   - The view shows an error result (`frontend/src/ui/tool-result.ts`, unit-tested) in the status line.
   - Left: `remove_investor` refuses the generated `{}` call ("Pass an investor id or name."), which is correct.
   - Note: the first "before" run used the default home and created `~/.founderkit` (born during that run, no earlier
     file existed); it was removed right after, and later runs used a temp home.
3. **Display tests under load.** `rounds.display` and `waterfall.review.agreement` are CPU-bound sweeps (hundreds of
   full renders), not waits, so there is no event to wait on; they now carry an explicit 120 s bound. On main a601eaa
   the same test took 6.4 s and 8.6 s at load about 80 (vitest default: 5 s).

Gate after: `npm run verify` green, 587 tests / 45 files; view 391.62 kB / 113.00 kB gzip; web demo check 23/23.
