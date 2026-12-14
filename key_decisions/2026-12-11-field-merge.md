# 2026-12-11 — Field-level merge for single-field edits

Status: **implemented** (loop 4). It extends [row-merge](2026-12-11-row-merge.md), which did the same for list
rows, and [response-shape](2026-12-11-response-shape.md), which added per-section revisions.

## Problem

After loop 3, list rows merged but single fields did not. Say one window adds a hire and the other then changes
cash. The second save was refused as "the runway changed somewhere else" and that window reloaded, although the
two edits never touched the same value. The same happened to the priced round, `optionsGranted`, every metric
and the pipeline target (the pipeline section also holds every investor, so an investor added in chat
blocked a target edit in the view).

## Decision

1. **A field save can carry `base`.** `fk_save_section { section, data, base }`. `base` holds the value each field
   in `data` had when the view loaded it, with `null` for "not set". The view reads it with
   `fieldBases(sectionBefore, data)` (`frontend/src/ui/sync.ts`) before applying the edit to its copy.
2. **When the save is checked field by field.** Only when `base` names *every* field in `data` (`coversFields`).
   A save with a field missing from `base` falls back to the per-section check. So do older views, what-if
   Keep and `ActionApi.save()` from registered actions, which send no `base`.
3. **The rule** (`checkFieldBases` in `backend/src/rows.ts`, inside the store's write queue, before the patch is
   applied). It runs like the row rule:
   - **The revision matches.** No check is needed.
   - **The revision is stale, or none was sent.** Each field in `data` must still equal its `base`. The values
     are compared in saved form with `canonicalField(section, field, value)` in `store.ts`, which runs the value
     through the same repair as a load. So clamping, defaults, key order inside the round, and `null` versus
     absent don't count as changes.
   - **Any difference** throws `FieldConflict`. Nothing is written. The tool returns
     `conflict: { section, field, reason: 'changed' }` and a sentence that names the field in words ("The cash in
     bank was changed somewhere else ...").
   - **A save that merged** replies `merged: true` with the whole section. This also covers the pipeline, whose
     verified target save otherwise sends only a `{ target, roundName }` patch.
4. **Rows and fields together.** A save with both `rows` and `data` is mergeable when both carry their bases.
   Both checks run, and either one can refuse.
5. **View bookkeeping.** `isRowLevel()` became `isSelfChecked()`. A field save with full bases made on a
   replaced copy still goes out, without `expectedRevision`, and the server checks the field. Before, such an
   edit was dropped with "replaced by newer saved numbers". After a merged reply, other queued saves are
   either checked the same way or dropped, as before.

## Options considered

- **Per-field revisions in every result.** One hash per field would make replies larger and add a second
  revision scheme to keep in step. Sending the old value costs a few bytes per save, and the comparison happens
  on the server in one canonical form. Rejected, for the same reason as per-row revisions.
- **Treat the priced round as five fields** (`preMoney`, `investment`, `targetPoolPct`, `name`, `investor`).
  Two windows could then edit the pre-money and the investment at once. But a round only exists when both are
  set, and the repair turns a half-filled round into `null`, so merging its parts could save a round that
  neither window saw. Not done: **the round is one value**, and two edits to it conflict.
- **Last writer wins for fields.** That is simpler, but it silently loses the first window's cash figure, which
  is exactly the lost update the revisions were added to prevent. Rejected.

## Compatibility

- A caller that sends no `base` gets the loop 2 and loop 3 behaviour unchanged. The existing e2e test "still
  refuses a stale save that sends a whole list or a field" passes unmodified.
- A `base` key that is not in `data` is ignored.

## Not covered

- Field-level merge *inside* a list row (two windows editing a holder's name and shares) is still a conflict.
  The owner asked for that in loop 3.
- `ActionApi.save(section, data, note)` from registered actions sends no `base`. Adding an optional `base`
  parameter would be backward compatible; it was left out because no registered action edits a single field
  today.
- The real browser path is unrun. `backend/scripts/view-e2e.mjs` step 3 was rewritten for the new behaviour (a
  same-field refusal, then a cash edit merged with an opex change made elsewhere), but the run is blocked, as in
  loops 2 and 3.

## Evidence

- `backend/test/rows.test.ts`, "field-level merge" (5 tests):
  - cash merged with a hire added elsewhere, and a cash edit on an old cash value refused with the file
    byte-identical;
  - the round and the pipeline target, each merged with another change and refused against a stale base;
  - saved-form comparison (absent metric equals `null`, clamping, round key order, a round without a price
    equals no round);
  - `coversFields`;
  - three serialized saves on one revision (two cash edits and one opex edit): the second cash edit is
    refused.
- `backend/test/server.e2e.test.ts`, "field-level saves" (4 tests over stdio):
  - the merged reply and its text;
  - the refusal sentence and `conflict` shape, with nothing written;
  - the round merged with a holder edit, and the pipeline target merged with an investor added in chat (whole
    pipeline in the reply, no patch);
  - partial `base` and no `base` keep the per-section refusal, and `base` without a revision is checked by
    field.
- `frontend/test/sync.test.ts`, "field-level saves" (4 tests): `fieldBases` copies, `null` for unset fields,
  `isSelfChecked` rules, unverified sending, and the merged section in `mergeDelta`.
