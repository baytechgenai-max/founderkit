# 2026-12-11 — Tool annotations and strict model inputs

Status: **Accepted (2026-12-11, owner).** Implemented in `backend/src/tools/annotations.ts`
and `backend/src/tools/schemas.ts`.

Decision: keep the strict reading, `destructiveHint: true` on every writer. Nothing changes
in code. Revisit only if a host's confirmation prompts make everyday edits feel heavy.

## Context

The tool surface audit found that 9 of 13 tools had no annotations. MCP fills missing
hints with the most cautious defaults (`destructiveHint: true`, `openWorldHint: true`,
`idempotentHint: false`), so hosts were told every write tool reaches the open world.
FounderKit only touches one local JSON file.

The audit also found that unknown fields were silently dropped. For real data that is
dangerous: `{ "valuationCap": 36000000 }` instead of `cap` saved an **uncapped** SAFE,
`discount` instead of `discountPct` dropped the discount, and `monthlyBurn` changed
nothing while the model reported success.

## Decisions

### 1. Every tool declares all four hints, from one module

| Group | Tools | readOnly | destructive | idempotent | openWorld |
|---|---|---|---|---|---|
| READ_ONLY | `founder_dashboard`, `fk_get_state` | true | – | – | false |
| OVERWRITE | `runway_simulator`, `cap_table_modeler`, `saas_metrics_scorecard`, `fundraising_pipeline`, `set_company_profile`, `fk_save_section` | false | true | true | false |
| UPSERT | `upsert_investor`, `fk_save_investor` | false | true | false (timestamps) | false |
| DELETE | `remove_investor`, `reset_workspace` | false | true | true | false |
| IMPORT | `fk_import_holders` | false | true | false (append repeats) | false |

**Open question for the owner:** `destructiveHint` follows the spec literally ("false =
only additive updates"). Overwriting a saved number or replacing a saved list is not
additive, so all writers are marked destructive. That matches the previous implicit
default, so host behaviour does not change today. The looser reading would mark the
field-patching tools `destructiveHint: false` and keep `true` for `reset_workspace`,
`remove_investor` and list replacement only. Choose the looser reading if a host starts
asking for confirmation on destructive tools and that makes everyday edits feel heavy.

### 2. Model-facing inputs are strict; the view's save path is lenient

- Model tools use `z.strictObject` at the top level and for nested items (holders, safes,
  round, hires, raises, oneOffs). The JSON Schema now has `additionalProperties: false`,
  and an unknown key fails with `Unknown field valuationCap. Valid fields: id, investor,
  amount, kind, cap, discountPct.` The model can correct itself in one retry.
- `fk_save_section` keeps lenient schemas. The view is first-party code, and a field
  added there during UI work must not break saving.
- Its error now names the path (`holders.0.shares: …`) instead of only the message.

### 3. Descriptions say that lists replace

`runway_simulator` and `cap_table_modeler` said "omitted fields keep their saved values"
but did not say that `hires`, `raises`, `oneOffs`, `holders` and `safes` replace the
saved list. A model adding "one more hire" with a one-item list deleted the others. The
descriptions now say so.

### 4. Text fallback knows when there is no view

When the client's capabilities are known (stdio, stateful HTTP) and do not include the
`io.modelcontextprotocol/ui` extension, the summary no longer says "The founder is looking
at the interactive view". It asks the model to put the numbers in its reply. Stateless
HTTP never sees the capabilities, so it keeps the view wording (HTTP clients are usually
MCP Apps hosts). Threading per-request capabilities (protocol 2026-07-28 envelope) through
`payload` is a follow-up. Done 2026-12-20: `uiSupportFor()` reads the request's envelope first,
counts a 2026-07-28 request without capabilities as no view, and leaves the 2025-era stateless
case (no envelope, no initialize) on the view wording.
