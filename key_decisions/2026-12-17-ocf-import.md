# Import from the Open Cap Table Format (2026-12-17)

**Status:** decided by Claude (agent r3-founder) on branch `hexagon3/ocf-import`; owner review pending.

## Question

The hexagon review (`reviews/2026-12-17-hexagon.md`) left "import of real records" undone: founders keep their cap
table in Carta, Pulley or a similar system, and re-typing it into FounderKit is the step that stops them. It also said
"a wrong import is worse than none", because no real export was at hand to test against. Can FounderKit import a real
cap table in one step without guessing?

## Decision

1. **Import OCF, the open standard, not a vendor's CSV.** The Open Cap Table Coalition publishes the format, its JSON
   schemas (Apache 2.0 samples, a schema licence that allows unchanged copies with a `$comment`), tutorials with real
   packages, and a rules project (OCF-Tools) with coherent sample companies. That gives real files and independent
   rules to test against, which no vendor CSV does. Written against OCF 1.2.1 (tag v1.2.1, commit 44e46814); any 1.x
   package is read.
2. **Replay the transaction log; never infer.** Issuances are registered first (so the order of same-day records does
   not matter), then every other transaction is applied in date order. A balance or resulting security must hold
   exactly what the transaction leaves or moves. A split is applied only through the reissued certificates that name
   it, as OCF's pattern prescribes; a certificate left unreissued refuses the import.
3. **Three outcomes, nothing silent.** `errors` refuse the whole import (nothing saved). `excluded` lists outstanding
   things FounderKit does not model, with their size in shares or money: warrants, notes, SARs, and shares a
   transaction moves to a security the package lacks. `notes` say every assumption (1x when no multiple is given,
   non-participating when no cap is given, 1:1 conversion when none is given, RSUs counted with options).
4. **Participation from the cap.** OCF has no participation flag, only `participation_cap_multiple`. A cap above the
   multiple means capped participation; at or below it pays the same as non-participating; no cap is read as
   non-participating with a note. Uncapped participation cannot be expressed in OCF, so it cannot be imported.
5. **Pool by OCF-Tools' rule**: reserve (last adjustment wins) less grants and plan stock, once per security, plus
   explicit returns. Cancellations do not return shares by themselves; `default_cancellation_behavior` is not applied,
   because OCF-Tools does not apply it either and exporters record returns explicitly.
6. **Preview first, then replace.** The same pure function (`code/src/ocf.ts`) runs in the view (preview) and on the
   server (save). The view needs a second click on "Replace cap table" after showing the summary. The save is
   guarded by the cap table's revision, so a package previewed on an older copy is refused.
7. **One tool, a new argument.** `fk_import_holders` takes `ocf` (the package's JSON files) next to `csv`, so the tool
   count, the model-facing tools and the CSV path stay as they were. An OCF import replaces holders, options, pool and
   SAFEs; a modelled priced round and later rounds are kept. A still-default company name takes the issuer's name.
   Another currency than the workspace's is refused (the amounts would be read in the wrong unit).
8. **`.ocf.zip` without a dependency.** A 130-line reader (central directory, `DecompressionStream('deflate-raw')`,
   size and CRC-32 checks, entry and size limits). The spec asks exporters to bundle packages this way.

## Why not the alternatives

- **Carta's or Pulley's CSV cap table exports**: no sample files were available, the columns vary by report and are not
  documented publicly, and they flatten preferred terms. The existing CSV import already covers a plain holder list.
- **Import what can be read and skip the rest quietly**: that is the "wrong import" the review warned about.
- **A JSON Schema library (ajv) at runtime**: the server has zero runtime dependencies. The importer checks every field
  it reads; full schema validation runs in the tests, against the vendored official schemas.
- **A new view-only tool**: would change the tool list (13 tools, in docs and tests) for no gain.

## Evidence

`code/test/ocf.test.ts` (official samples and tutorials, OCF-Tools' Acme and pool packages, YC Example 2 as OCF, a
seed-to-A package, one test per refusal, a 200-seed round trip through the official schema),
`frontend/test/ocf.preview.test.ts`, `backend/test/server.e2e.test.ts` ("OCF import through fk_import_holders"), and the
web demo check with the official `.ocf.zip`. Sources and licences: `code/test/fixtures/ocf/NOTICE.md`.
