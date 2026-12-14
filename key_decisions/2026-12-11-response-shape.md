# 2026-12-11 — Section revisions and compact replies for the view

Status: **implemented** for the view-only tools (decisions 1 to 3). Decision 4:
**Accepted (2026-12-11, owner)**.

Decision (4): option A, leave model-tool replies as they are. Decide on trimming after a
live-host check shows what real hosts forward to the model and which declare MCP Apps
support. That check is still pending.

## Context

Two problems from the 2026-12-11 engine and UI streams:

1. **Lost updates.** The what-if "Keep" button saves the whole changed section. A save
   made between the what-if and Keep (another chat, another window, a hand edit of
   `workspace.json`) was silently overwritten. The same is true of every list edit in
   the view (holders, SAFEs, hires, raises, one-offs), which sends the whole list, and of
   a pipeline stage change made on a stale board.
2. **Response size.** Every tool result carried the whole workspace in
   `structuredContent`. On a large workspace (200 shareholders, 12 SAFEs, 60-month plan,
   300 investors with notes; 165 KB compact JSON) that was about **166 KB per call**,
   including each field the founder commits in the view.

## Decisions

### 1. A content-hash revision per section

Every result carries `revisions: { company, runway, capTable, metrics, pipeline }`. Each
value is a 16-character base64url SHA-256 of the section's **repaired** form (what
`load()` returns), so:

- a hand edit of the file changes it (a counter stored in the file would miss that);
- the value in a save's result equals what the next load computes (A/B: hashing the
  unrepaired object fails 5 store tests);
- identical content gives an identical revision, which is the right answer for a
  lost-update check, because nothing would be lost.

Per section, not per workspace: a chat that adds an investor must not block the founder
from editing the runway. Cost: 0.24 ms mean, 0.32 ms p95 on the large workspace.

A what-if result carries the **saved** workspace's revisions, not the draft's, so Keep is
checked against what was saved when the scenario was made.

### 2. `expectedRevision` on the view's save tools (optional)

`fk_save_section` and `fk_save_investor` accept `expectedRevision`: the revision of the
section the edit was based on. The check runs inside the store's write queue
(`Store.update(mutate, { expect })`), so nothing can be written between the check and
the save. A mismatch writes nothing and returns `isError` with a plain sentence ("The
runway changed somewhere else (another chat, another window or an edit to the workspace
file) after this view loaded it, so this edit was not saved.") plus
`structuredContent.conflict: { section, expected, actual }`. When the field is omitted,
the tools behave exactly as before.

`fk_save_investor` is checked against the whole pipeline revision. That refuses a stage
change after any investor changed elsewhere, but the view reloads straight away, so the
second attempt works. Without the check, a stale card could also put back an old investor
name, because the view sends `name` with every stage change.

`fk_import_holders` takes no revision: replace mode replaces the list by intent, and
append mode appends on the server.

Model-facing tools take no revision. They patch the fields the model names, and a model
cannot reliably round-trip a hash.

### 3. `delta: true`: compact replies for the view's own saves

The three view save tools accept `delta: true`. The reply then has no `workspace`; it
carries `revisions` and
`delta: { isSample, updatedAt, sections?, patches?, investors? }`:

- `sections`: whole sections the save touched; the view replaces its copy;
- `patches` / `investors`: narrower forms, sent **only when `expectedRevision` matched**,
  because only then is the view's copy of the rest of the section known to be current
  (the pipeline target and round name; the one investor a stage change touched).

The view (`frontend/src/ui/sync.ts`) merges the delta. A section it did not touch whose
revision moved means something changed elsewhere, so the view reloads it with
`fk_get_state`. The text content for the model is unchanged. `fk_get_state` and every
model-facing tool still return the whole workspace, because a new view instance needs
all of it to draw any tab.

View-side rules that make this safe:

- calls go out **one at a time**, each with the latest known revision, so two quick edits
  of one section do not refuse each other;
- a superseded reply updates only the revisions of what it touched; only the latest reply
  is merged, so a queued edit is never overwritten on screen;
- a stale section keeps its old revision until the reload lands, so an edit already queued
  for it is refused instead of being applied over the change;
- a per-section epoch drops an edit made on a copy that was replaced (by a reload or a
  result from the chat) before it was sent, and the founder is told.

Backward compatibility: an old view (a host-cached bundle) sends neither field and gets
the old full replies. A new view on an old server gets no `revisions`, sends no
`expectedRevision`, and merges full replies as before.

Measured over stdio on the large workspace (bytes of the JSON-RPC line):

| Call | Before | After |
|---|---|---|
| `fk_save_section` runway field | 165,746 | 4,770 (−97%) |
| `fk_save_section` capTable holders (200 rows) | 165,962 | 15,905 (−90%) |
| `fk_save_section` pipeline target | 165,869 | 1,178 (−99%) |
| `fk_save_investor` stage | 165,893 | 1,634 (−99%) |
| `fk_import_holders` append | 166,078 | 16,021 (−90%) |
| model tools, `fk_get_state` | 165,733–167,132 | +160 (revisions) |

### 4. Proposed: trimming model-facing results

The model-facing tools still return about 166 KB on this workspace. Whether that costs
model context depends on the host: the MCP Apps convention is that `structuredContent` is
for the view and `content` (our text summary, 0.5 to 1.9 KB here) is for the model, but
some clients forward `structuredContent` to the model.

Options:

- **A. Leave as is (current).** Correct everywhere; large on big workspaces.
- **B. Omit `workspace` when the client declared no MCP Apps support** (`uiSupport() ===
  'no'`), keeping `view`, `revisions` and the sections that view shows. This is safe only
  if every host that renders views declares the capability. A host that renders without
  declaring it would get an empty view, so this needs a check against live Claude,
  ChatGPT and VS Code first.
- **C. Move the workspace to `_meta`**, which some hosts pass only to the view. This
  depends on host behaviour that the MCP Apps spec does not pin down, so it also needs a
  live check.
- **D. Let the view fetch its state on mount** (`fk_get_state`) and return only the
  touched section from model tools. Adds a round trip before the first paint, and hosts
  that do not allow view-initiated calls would show nothing.

Recommendation: **A now, B after a live-host check** shows which hosts declare the
capability. Measure first: what a real host forwards to the model is the number that
matters.

## Not done

- No `expectedRevision` on model-facing tools (see decision 2).
- Revisions cover sections, not single rows. Two windows editing different holders in the
  same cap table conflict, and the second is refused and reloaded rather than merged.
  (Update, loop 3: list rows now merge row by row; see [row-merge](2026-12-11-row-merge.md).)
