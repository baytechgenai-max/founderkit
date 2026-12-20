# 2026-12-20: tool annotations revisited (destructive only where data is removed)

Status: **proposed, waiting for the owner.** Written by agent `r6b-founder` (round 6b) after an independent stranger QA.
It would change the decision the owner accepted on 2026-12-11 (`key_decisions/2026-12-11-tool-annotations.md`), so the
lead kept the strict reading in the code for now. What did land: every hint is written out and pinned per tool, and the
two read-only tools (`founder_dashboard`, `fk_get_state`) are marked read-only and not destructive (before,
`founder_dashboard` left destructiveHint at its default, true). To adopt the proposal: set `destructiveHint: false` in
`OVERWRITE` and `UPSERT` in `backend/src/tools/annotations.ts` and update the pins in `backend/test/server.e2e.test.ts`.

## Why

The 2026-12-11 decision kept the strict reading of the spec ("destructiveHint false = only additive updates") and
marked every writer destructive, to be revisited "if a host's confirmation prompts make everyday edits feel heavy".
The QA found the cost: `mcp-app-check` reported all ten model-facing tools as destructive, including
`runway_simulator`, whose usual call shows a view (and with `save: false` writes nothing). A host that confirms
destructive tools would ask every time a view opens, and the checker skips every destructive tool, so none of the
views were exercised by default. `founder_dashboard` was read-only but left `destructiveHint` to its default (true).

## Decision

| Group | Tools | readOnly | destructive | idempotent |
|---|---|---|---|---|
| READ_ONLY | `founder_dashboard`, `fk_get_state` | true | false | true |
| OVERWRITE | `runway_simulator`, `cap_table_modeler`, `compare_term_sheets`, `saas_metrics_scorecard`, `fundraising_pipeline`, `set_company_profile`, `fk_save_section` | false | false | true |
| UPSERT | `upsert_investor`, `fk_save_investor`, `investor_update` | false | false | false |
| DELETE | `remove_investor`, `reset_workspace` | false | true | true |
| IMPORT | `fk_import_holders` (its replace mode replaces the cap table) | false | true | false |

All tools: `openWorldHint: false`; all four hints written out. Pinned per tool in `backend/test/server.e2e.test.ts`.

## The trade-off

An OVERWRITE tool given a list (`hires`, `holders`, `safes`) replaces the saved list, so it can remove rows. The
founder asked for that list; the descriptions say lists replace; the view shows the result; and the strict
schemas refuse unknown fields. Annotations are per tool, not per call, so the alternative was confirming every
view. The undo for a wrong list is the founder's own numbers in the conversation, not FounderKit.
