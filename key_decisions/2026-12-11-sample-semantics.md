# 2026-12-11 — Sample semantics: what a view edit does to the sample workspace

Status: **Accepted (2026-12-11, owner)** and implemented.

Decision: option C. The first view save adopts the sample in place (server-side
`adoptSample()`), including what-if Keep: `isSample` flips to false, the numbers are kept,
and the banner and the model context stop calling it a sample. The view-side interim copy
is removed.

## Context

A first-run workspace is the bundled sample company (`isSample: true`). Two paths change
the data:

- **The model** calls a model-facing tool with numbers. These go through `fromModel`
  (`backend/src/server.ts`), which **retires the sample**: it swaps in an empty workspace,
  keeps investors and names the founder added, sets `isSample: false`, and reports
  "Sample data was replaced with the numbers provided."
- **The view** saves through `fk_save_section` / `fk_import_holders` / `fk_save_investor`
  (`backend/src/tools/view.ts`). These call `store.update` directly, so **`isSample` stays
  true** however much the founder types.

So a founder who types their real cash, burn and cap table into the view sees "Saved",
yet the banner still says "Sample company", the text summary the model reads still
starts with "NOTE: this is bundled SAMPLE data, not the real company", and the "Start
empty" button sits next to numbers they just entered. The interaction review ranked this
H3, the trust-breaking contradiction of the first run.

## Options

### A. Keep today's behaviour (edits keep `isSample`)

- Simple, no data migration, the sample stays a playground.
- Wrong for the founder who starts with the view instead of the chat: their real
  numbers are labelled fictional to the model, and the model is told to ask for real
  numbers it already has.

### B. First view edit retires the sample, exactly like `fromModel`

- Consistent: either path makes it "your workspace".
- `fromModel` **wipes** the sample before applying the change. Applied to a view edit,
  changing one field (say cash) would silently erase the rest of the sample cap table,
  metrics and plans that the founder was looking at. Destructive and surprising.

### C. First view edit **adopts** the sample in place (recommended)

- On the first successful view save while `isSample` is true: set `isSample: false`, keep
  every number as it is now (sample rows included), and rename the company only if it
  still has the sample name (to "My company"). Return a note: "This is now your workspace.
  Sample rows you have not changed are still there; delete what does not apply."
- No data is lost; the label stops lying; the model's summary drops the SAMPLE note.
- Cost: leftover sample rows (for example the sample's SOC 2 one-off or advisors) can
  survive into a real workspace. Mitigated by the note and the per-row Undo/delete.
- Server-side change, about 10 lines in `backend/src/tools/view.ts` (a shared
  `adopt(w)` helper applied in the three view-only save tools), plus a test.

### D. Ask once: "Make this my workspace?" on the first edit

- Explicit, but it is a modal-style interruption on the very first keystroke, and in a
  chat iframe a prompt the founder ignores leaves the same contradiction.

## Recommendation

**C, adopt in place, server-side.** It is the only option that is both truthful and
non-destructive. Keep `fromModel`'s replace behaviour for model-supplied numbers (those
arrive as a full picture; the sample really should go).

## What was implemented before the decision (view side, now removed)

The interim view-side copy was a session flag `sampleEdited` in `main.ts`, set after the
first view save on a sample workspace. It made the banner say "You are editing the sample
company. Edits are saved, but the assistant still treats this as sample data…" and the
model context say "SAMPLE data the founder has started editing in the view". Once the
server adopts the sample, that flag could never be true for long, so it was deleted rather
than left to retire itself: the flag, its two uses, `UiContext.sampleEdited` and its banner
branch are gone. Two parts of it stay: the banner no longer calls edits "a playground", and
"Start empty" still needs a second click.

## What is implemented (2026-12-11)

- **Server** (`backend/src/store.ts`): `adoptSample(w)` sets `isSample: false`, keeps every
  number and row, and renames the company to "My company" only if it still has the bundled
  name (a name the founder chose is kept). It returns whether it adopted. `ADOPTED_NOTE` is
  the sentence the reply adds.
- **Tools** (`backend/src/tools/view.ts`): `fk_save_section` (field, row and whole-section
  saves, so what-if Keep too), `fk_save_investor` and `fk_import_holders` call it inside
  `Store.update`, after the edit. A refused save (stale revision, row or field conflict)
  throws before the write, so it adopts nothing. An adopting reply carries `adopted: true`
  and "This is now your workspace: …" in its text. A compact reply (`delta: true`) also
  carries the company section. The rename changes that section's revision, and without it
  the view would take the rename for a change made elsewhere and reload.
- **Model-facing tools are unchanged.** `fromModel` still replaces the sample with the
  numbers given. `upsert_investor` and `set_company_profile` still keep the sample, as
  before. After adoption, the workspace is no longer a sample, so numbers from the chat
  update it in place.
- **View** (`frontend/`): `mergeDelta` already applied `delta.isSample`, so the banner
  disappears and `updateModelContext` drops "SAMPLE data" with no new code. The banner
  before the first edit now says "Your first edit here makes it your workspace and keeps
  these numbers; telling the assistant your real numbers replaces them. Or Start empty".
  The demo, which saves nothing, keeps the old text. After an adopting save, the status line
  says so (`adoptedStatus()` in `ui/components.ts`).
- **Tests**: store (`backend/test/store.test.ts`, 3: what changes and what is kept, a chosen
  name is kept, adoption inside `Store.update` with a refused update adopting nothing, and
  which section revisions move), stdio e2e (`backend/test/server.e2e.test.ts`, 3, replacing
  the old "playground" test: adopt on a field edit with every other number kept, the
  summary no longer saying SAMPLE and the next model call no longer replacing anything; a
  compact reply carrying the company section with a chosen name kept; adoption on what-if
  Keep, an investor save and a CSV import, and none on a refused save), view unit
  (`frontend/test/pluggability.test.ts`, 2: the banner and the status line;
  `frontend/test/sync.test.ts`, 1: an adopting delta flips `isSample`, renames, and marks
  nothing as changed elsewhere).

## Open questions (answered 2026-12-11)

1. Approve C? **Yes** (owner).
2. Should adoption rename "Lumen Labs (sample)" to "My company"? Implemented as option C
   describes it: rename only while the bundled name is unchanged. Not asked separately.
   Revisit if founders want the sample name kept.
3. Should leftover sample rows be flagged visually after adoption? Not done. The reply's
   note and per-row Undo/delete cover it, as option C proposed. A "from sample" tag
   remains a possible follow-up.
