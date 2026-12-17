# OCF test fixtures: sources and licences

These files are test data for the Open Cap Table Format importer (`code/src/ocf.ts`,
`code/test/ocf.test.ts`). They are not shipped in the app or the npm package.

## From the Open Cap Table Coalition

Copyright © 2022–2026 Open Cap Table Coalition (https://opencaptablecoalition.com).
This software or document includes material copied from or derived from the Open Cap
Format (OCF), https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF, and from
OCF-Tools, https://github.com/Open-Cap-Table-Coalition/OCF-Tools.

| Folder | Source | Version | Licence |
|---|---|---|---|
| `spec-1.2.1/schema/` | Open-Cap-Format-OCF `schema/` | tag `v1.2.1`, commit `44e46814da79e48708961b9fa1a019d68038a95b` | OCF Schema and Documentation License 1.0.1 (`LICENSE-OCF.md`). Copied unchanged; every file keeps its `$comment` naming the original file, as that licence asks |
| `spec-1.2.1/samples/` | Open-Cap-Format-OCF `samples/` | same | Sample OCF JSON are "Code Components" under that licence: Apache License 2.0 (`LICENSE-APACHE-2.0.txt`). Unchanged |
| `spec-1.2.1/tutorials/quickstart/`, `options/` | Open-Cap-Format-OCF `docs/tutorials/*/samples/` and the published `*.ocf.zip` | same | Apache License 2.0 (sample OCF files). Unchanged |
| `ocf-tools/acme_holdings_limited/` | OCF-Tools `sample_ocf_folders/acme_holdings_limited/` | commit `ac2dfef726e386b08ea62ed08046ebc364633741` (main, 2026-11-25) | Same licence file as the OCF repository (`LICENSE-OCF.md`); sample OCF JSON under Apache License 2.0. Unchanged |
| `ocf-tools/stockPlanPool/` | OCF-Tools `testing_scripts/stockPlanPool/` | same | Same. Unchanged |

Original files: https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/tree/v1.2.1
and https://github.com/Open-Cap-Table-Coalition/OCF-Tools/tree/ac2dfef726e386b08ea62ed08046ebc364633741.
Downloaded 2026-12-17 with `gh api` / `codeload.github.com` tarballs.

Some tests change a copy of these files in memory (to check a refusal); the files on disk are
not modified.

## Written for FounderKit

`founderkit/yc-example-2/` and `founderkit/seed-to-a/` were written for these tests by
`founderkit/gen-founderkit-ocf.py` (MIT, like the rest of FounderKit). They follow the OCF 1.2.1
schemas and pass them (`code/test/ocf/schema.ts`). The companies and people in them are fictional.
`yc-example-2` encodes Appendix II, Example 2 of Y Combinator's Post-Money Safe User Guide.
